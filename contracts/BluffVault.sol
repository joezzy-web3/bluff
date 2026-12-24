// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, ebool, euint64, euint256, externalEuint64, externalEuint256} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig, ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @dev Zama's Confidential Token Wrappers Registry: the official list of ERC-7984 wrappers.
interface IWrapperRegistry {
    function isConfidentialTokenValid(address confidentialToken) external view returns (bool);
}

/// @dev The two ERC-7984 calls the vault needs.
interface IConfidentialToken {
    function confidentialBalanceOf(address account) external view returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}

/// @title Bluff vault, v0.7
/// @notice A vault where the attacker can't tell you raised the alarm. Without the real credential a
/// request raises it, and can never pay out more than the pocket: the balance the fake one shows.
/// Looking at the balance with the fake one raises it too.
/// v0.5: audit fixes on v0.4 (single-use secret inputs, no request-time bucket reservation,
/// proposal expiry and binding, majority veto, address-based contacts, role separation).
/// v0.6: token must be an official Zama wrapper (registry check), first request costs the same
/// gas as any later one.
/// v0.7: vaults are small clones of one implementation, made and set up in one transaction by
/// BluffFactory; reading the balance takes a credential (peek), and the fake one shows a pocket.
contract BluffVault is ZamaBscConfig {
    // Bounds the owner chooses within. The hold is the alarm's window, so it has a floor.
    uint64 public constant MIN_HOLD_NEW = 24 hours;
    uint64 public constant MAX_HOLD_NEW = 7 days;
    uint64 public constant MIN_HOLD_SEASONED = 1 hours;
    uint64 public constant MIN_SEASONING = 1 days;
    uint64 public constant MAX_SEASONING = 90 days;
    uint64 public constant GOVERNANCE_DELAY = 72 hours;
    uint64 public constant PROPOSAL_TTL = 14 days; // guardian proposals expire if not executed
    uint64 public constant OWNER_RESET_DELAY = 7 days;
    uint64 public constant OWNER_PLUS_ONE_DELAY = 14 days;
    uint64 public constant OWNER_ALONE_DELAY = 30 days;
    uint64 public constant OWNER_LAPSE = 7 days; // an owner fallback not used this long after its wait is over
    uint256 public constant MAX_CONTACTS = 5;
    uint256 public constant NOTE_WORDS = 4; // 4 x 32 characters
    uint64 public constant WINDOW_DAYS = 31; // release day plus the previous 30

    /// @dev Only the factory that deployed the implementation can initialize a clone, and it does so
    /// in the same transaction that makes it.
    address private immutable _factory = msg.sender;
    /// @notice Balance looks allowed per UTC day. A wrong PIN at a look stays silent, so without a limit a
    /// stolen owner key could try every PIN until one answers twice the same.
    uint8 public constant MAX_LOOKS = 20;
    uint64 private constant JUNK_BOUND = 2 ** 28; // about 268 units of a 6-decimal token

    /// @notice Everything public a vault starts with.
    struct Config {
        address token;
        address owner;
        address[] guardians;
        address recovery;
        uint64 holdNew;
        uint64 holdSeasoned;
        uint64 seasoning;
        address[] contacts;
        address registry;
    }

    /// @notice Everything secret a vault starts with, encrypted under one proof.
    struct Sealed {
        externalEuint256 verifier; // the real credential
        externalEuint256 decoyVerifier; // the fake credential: only peek reads it
        externalEuint64 pocket; // the balance the fake credential shows
        externalEuint64 capDay;
        externalEuint64 capWindow;
        externalEuint256[4] note;
        bytes proof;
    }

    IConfidentialToken public token;
    address public registry; // Zama wrapper registry the token was checked against (zero on a local dev chain)
    address public owner;
    address public recovery; // the only destination a guardian sweep can reach
    address[] private _guardians; // exactly 3
    address[] private _contacts; // up to 5, never the owner or a guardian
    uint64 public createdAt; // Bluff AI trusts family who join on the first day more than later ones
    uint64 public guardianEpoch; // bumps when a guardian is replaced; every older proposal goes stale

    uint64 public holdNew;
    uint64 public holdSeasoned;
    uint64 public seasoning;

    euint256 private _verifier; // contract-only: no account is ever granted access
    euint256 private _decoyVerifier; // contract-only, like _verifier
    euint64 private _pocket; // contract-only: what peek answers to the fake credential
    ebool private _latch; // guardians and contacts only: the owner never gets access
    euint64 private _pending;
    /// @dev The pending request didn't use the real credential. Guardians and contacts read it, so after an
    /// incident they can still tell a real payment from a forced one while the alarm is on.
    ebool private _pendingForced;

    // Alert views: zero outside duress, readable by alert contacts only.
    euint256[4] private _note;
    euint256[4] private _noteView;
    euint64 private _firstLoc; // packed (lat + 90) * 1e5 << 32 | (lon + 180) * 1e5, fixed at first duress
    euint64 private _latestLoc; // follows later requests while the latch is set

    // Ceilings: release-day buckets and a running window total. Charged only when money leaves.
    struct Bucket {
        uint64 day;
        euint64 total;
    }
    Bucket[31] private _buckets; // ring of release-day totals, indexed by day % 31
    euint64 private _window; // running total of the buckets in the window ending at windowDay
    uint64 public windowDay;
    euint64 private _capDay; // X: ceiling per UTC day
    euint64 private _capWindow; // P: ceiling over any rolling 30 x 24 hours

    // Every secret-carrying input handle is single-use, so a public ciphertext cannot be replayed.
    mapping(bytes32 => bool) private _usedInput;

    uint64 private _lookDay;
    uint8 private _looks; // looks used on _lookDay, whatever credential they used
    uint64 public lookCount; // all looks ever: a new one makes an open alarm reset stale

    bool public hasPending;
    bool private _pendingRegistered; // the pending request created firstSeen[pendingTo]
    address public pendingTo;
    uint64 public releaseAt;
    uint64 public requestCount;
    mapping(address => uint64) public firstSeen;

    /// @dev Guardian actions. CancelPending, Sweep and ResetLatch run at the second approval and
    /// only if no request happened since they were proposed. The rest wait GOVERNANCE_DELAY.
    enum Action {
        CancelPending,
        Sweep,
        ResetLatch,
        SetCaps,
        SetHolds,
        RotateCredential,
        RotateOwner,
        SetRecovery,
        ReplaceGuardian,
        ChangeContact,
        OwnerResetLatch
    }

    struct Proposal {
        Action action;
        uint64 epoch; // guardianEpoch at creation
        uint64 nonce; // actionNonce[action] at creation: executing one proposal stales the rest of its kind
        uint64 created;
        uint64 readyAt;
        uint64 requestMark; // requestCount at creation, for actions bound to the current state
        uint64 lookMark; // lookCount at creation, for alarm resets
        uint8 approvals;
        uint8 vetoes;
        bool executed;
        bool ownerTrack; // owner fallback: runs on time alone; two guardian vetoes kill it
        uint64 base; // owner track: the delay counts from here; a veto moves it to the veto time
        address addr;
        address addr2;
        uint64 n1;
        uint64 n2;
        uint64 n3;
        euint64 e1;
        euint64 e2;
        euint256 ev;
        euint256 ev2;
    }

    Proposal[] private _proposals;
    uint256 private _ownerChangeId; // the owner's newest guardian change: older ones are void
    uint256 private _cancelId; // the newest cancel; one is open at a time
    uint64 private _cancelMark; // requestCount of the payment it belongs to
    mapping(uint256 => mapping(address => bool)) public approvedBy;
    mapping(uint256 => mapping(address => bool)) public vetoedBy;
    mapping(Action => uint64) public actionNonce;

    /// @dev Same event whatever credential was used. The handle opens only for the reader.
    event Peeked(euint64 shown);
    event Requested(address indexed to, uint64 releaseAt);
    event Released(address indexed to);
    event Cancelled(address indexed to);
    event Swept(address indexed to);
    event Proposed(uint256 indexed id, Action action, address indexed proposer);
    event Approved(uint256 indexed id, address indexed guardian);
    event Executed(uint256 indexed id, Action action);
    event Vetoed(uint256 indexed id, address indexed guardian);

    error NotOwner();
    error AlreadySetup();
    error PendingExists();
    error NothingPending();
    error TooEarly();
    error BadRecipient();
    error TooManyLooks();
    error BadConfig();
    error NotGuardian();
    error BadProposal();
    error AlreadyApproved();
    error AlreadyExecuted();
    error NotReady();
    error StaleProposal();
    error AlreadyVetoed();
    error ReplayedInput();
    error ProposalExpired();
    error ProposalKilled();
    error UnregisteredToken();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyGuardian() {
        if (!isGuardian(msg.sender)) revert NotGuardian();
        _;
    }

    /// @notice Sets up a fresh clone. Called once, by the factory, in the transaction that made it.
    function initialize(Config calldata c, Sealed calldata s) external {
        if (msg.sender != _factory || owner != address(0)) revert AlreadySetup();
        FHE.setCoprocessor(ZamaConfig.getBscCoprocessorConfig()); // a clone never ran the constructor
        _setRoles(c);
        _setSecrets(s);
    }

    function _setRoles(Config calldata c) private {
        if (c.token == address(0) || c.owner == address(0) || c.recovery == address(0)) revert BadConfig();
        if (c.guardians.length != 3 || c.contacts.length > MAX_CONTACTS) revert BadConfig();
        _checkHolds(c.holdNew, c.holdSeasoned, c.seasoning);
        // Only an official, unrevoked Zama wrapper can back a vault. A local dev chain has no
        // registry, so zero is accepted there and nowhere else.
        if (c.registry == address(0)) {
            if (block.chainid != 31337) revert UnregisteredToken();
        } else if (!IWrapperRegistry(c.registry).isConfidentialTokenValid(c.token)) {
            revert UnregisteredToken();
        }
        createdAt = uint64(block.timestamp);
        registry = c.registry;
        token = IConfidentialToken(c.token);
        owner = c.owner;
        recovery = c.recovery;
        holdNew = c.holdNew;
        holdSeasoned = c.holdSeasoned;
        seasoning = c.seasoning;
        // Roles never overlap: owner, guardians and contacts are distinct addresses.
        for (uint256 i = 0; i < 3; i++) {
            if (!_isFreeAddress(c.guardians[i])) revert BadConfig();
            _guardians.push(c.guardians[i]);
        }
        for (uint256 i = 0; i < c.contacts.length; i++) {
            if (!_isFreeAddress(c.contacts[i])) revert BadConfig();
            _contacts.push(c.contacts[i]);
        }
        if (!_isValidRecovery(c.recovery)) revert BadConfig();
    }

    function _checkHolds(uint64 holdNew_, uint64 holdSeasoned_, uint64 seasoning_) private pure {
        if (holdNew_ < MIN_HOLD_NEW || holdNew_ > MAX_HOLD_NEW) revert BadConfig();
        if (holdSeasoned_ < MIN_HOLD_SEASONED || holdSeasoned_ > holdNew_) revert BadConfig();
        if (seasoning_ < MIN_SEASONING || seasoning_ > MAX_SEASONING) revert BadConfig();
    }

    /// @dev True when `account` holds no role yet: not zero, the owner, a guardian, a contact or the recovery address.
    function _isFreeAddress(address account) private view returns (bool) {
        return
            account != address(0) &&
            account != owner &&
            account != recovery &&
            !isGuardian(account) &&
            !isContact(account);
    }

    /// @dev The recovery address is a separate cold destination: never a role holder, the vault or the token.
    function _isValidRecovery(address account) private view returns (bool) {
        return
            account != address(0) &&
            account != address(this) &&
            account != address(token) &&
            account != owner &&
            !isGuardian(account) &&
            !isContact(account);
    }

    /// @dev Marks an input handle as used. The write happens on every path, so it reveals nothing.
    function _consume(bytes32 handle) private {
        if (_usedInput[handle]) revert ReplayedInput();
        _usedInput[handle] = true;
    }

    /// @dev Opens a credential that was encrypted for one use only: the caller XORs it with `tag`, which
    /// names the action, its recipient or reader and the other ciphertexts beside it. One copied from a
    /// transaction that never landed can only repeat what the owner asked for; anywhere else it reads
    /// as a wrong credential.
    function _credential(externalEuint256 enc, bytes calldata proof, bytes32 tag) private returns (euint256) {
        _consume(externalEuint256.unwrap(enc));
        return FHE.xor(FHE.fromExternal(enc, proof), uint256(tag));
    }

    /// @dev The credentials, the pocket, the ceilings and the SOS note. The note is written here and
    /// nowhere else, so it can never be rewritten.
    function _setSecrets(Sealed calldata s) private {
        _verifier = FHE.fromExternal(s.verifier, s.proof);
        _decoyVerifier = FHE.fromExternal(s.decoyVerifier, s.proof);
        _pocket = FHE.fromExternal(s.pocket, s.proof);
        FHE.allowThis(_verifier);
        FHE.allowThis(_decoyVerifier);
        FHE.allowThis(_pocket);
        _setCaps(FHE.fromExternal(s.capDay, s.proof), FHE.fromExternal(s.capWindow, s.proof));
        for (uint256 i = 0; i < NOTE_WORDS; i++) {
            _note[i] = FHE.fromExternal(s.note[i], s.proof);
            FHE.allowThis(_note[i]);
        }
        // Pre-write every slot a request writes, so the first request costs the same gas as any
        // later one: a cheaper first request would mark it out on-chain.
        euint64 zero = FHE.asEuint64(0);
        FHE.allowThis(zero);
        _window = zero;
        _pending = zero;
        _firstLoc = zero;
        _latestLoc = zero;
        _latch = FHE.asEbool(false);
        FHE.allowThis(_latch);
        _pendingForced = _latch; // false, and already allowed: the first request costs the same as later ones
        euint256 blank = FHE.asEuint256(0);
        FHE.allowThis(blank);
        for (uint256 w = 0; w < NOTE_WORDS; w++) _noteView[w] = blank;
        requestCount = 1; // starts at 1 for the same reason; proposals compare it, never its value
    }

    /// @notice Shows a balance for a credential. The real one shows the vault's balance, the fake one
    /// shows the pocket, and anything else shows a new random amount every time, so trying a wrong
    /// PIN can't tell the other two apart. The fake credential also raises the alarm, before any money
    /// moves; a wrong one doesn't, because at home that is a typo. The same operations run for all
    /// three, and every look carries an encrypted location.
    /// @param encSecret The credential, bound to this look: see useTag.
    /// @param reader The only account that can decrypt the answer. The app passes a key made in the
    /// open tab and thrown away with it, so the owner's key keeps no right to past answers. That key can
    /// still ask again with a reader of its own, which is why the credential and the daily limit matter.
    function peek(
        externalEuint256 encSecret,
        bytes calldata secretProof,
        externalEuint64 encLocation,
        bytes calldata locationProof,
        address reader
    ) external onlyOwner {
        uint64 day = _dayOf(block.timestamp);
        if (_lookDay != day) (_lookDay, _looks) = (day, 0);
        if (_looks >= MAX_LOOKS) revert TooManyLooks();
        _looks++;
        lookCount++;
        euint256 secret = _credential(
            encSecret,
            secretProof,
            useTag("look", reader, 0, externalEuint64.unwrap(encLocation))
        );
        euint64 balance = token.confidentialBalanceOf(address(this));
        if (!FHE.isInitialized(balance)) balance = FHE.asEuint64(0);
        ebool forced = FHE.eq(secret, _decoyVerifier);
        // Never more than the vault holds: deposits are public, so a larger pocket would give itself away.
        euint64 shown = FHE.select(forced, FHE.min(_pocket, balance), FHE.randEuint64(JUNK_BOUND));
        shown = FHE.select(FHE.eq(secret, _verifier), balance, shown);
        FHE.allowThis(shown);
        FHE.allow(shown, reader);
        _updateAlerts(_updateAlarm(forced), encLocation, locationProof);
        emit Peeked(shown);
    }

    /// @notice Same operations on both paths: the credential only feeds the alarm and alert views.
    /// Every request carries an encrypted location, whichever passphrase is used.
    function request(
        address to,
        externalEuint64 encAmount,
        bytes calldata amountProof,
        externalEuint256 encSecret,
        bytes calldata secretProof,
        externalEuint64 encLocation,
        bytes calldata locationProof
    ) external onlyOwner {
        if (hasPending) revert PendingExists();
        if (to == address(0) || to == address(this) || to == address(token)) revert BadRecipient();
        requestCount++;

        _judge(
            useTag("send", to, externalEuint64.unwrap(encAmount), externalEuint64.unwrap(encLocation)),
            encSecret,
            secretProof
        );
        _updateAlerts(_updateAlarm(_pendingForced), encLocation, locationProof);
        _schedule(to);
        _reservePayout(encAmount, amountProof);
        emit Requested(to, releaseAt);
    }

    /// @dev The only place a request reads the credential.
    function _judge(bytes32 tag, externalEuint256 encSecret, bytes calldata proof) private {
        _pendingForced = FHE.not(FHE.eq(_credential(encSecret, proof, tag), _verifier));
        FHE.allowThis(_pendingForced);
    }

    /// @dev Raises the alarm if `duress`, and never lowers it. Returns whether this is the first duress
    /// since the last reset.
    function _updateAlarm(ebool duress) private returns (ebool firstDuress) {
        firstDuress = FHE.and(duress, FHE.not(_latch));
        _latch = FHE.or(_latch, duress);
        FHE.allowThis(_latch);
        for (uint256 i = 0; i < _guardians.length; i++) {
            FHE.allow(_latch, _guardians[i]);
            FHE.allow(_pendingForced, _guardians[i]);
        }
    }

    /// @dev Alert views are zero unless the latch is set. The first duress location is never
    /// overwritten until recovery; the latest one follows later requests while latched.
    function _updateAlerts(ebool firstDuress, externalEuint64 encLocation, bytes calldata locationProof) private {
        _consume(externalEuint64.unwrap(encLocation));
        euint64 location = FHE.fromExternal(encLocation, locationProof);
        _firstLoc = FHE.select(firstDuress, location, _firstLoc);
        _latestLoc = FHE.select(_latch, location, FHE.asEuint64(0));
        FHE.allowThis(_firstLoc);
        FHE.allowThis(_latestLoc);
        euint256 blank = FHE.asEuint256(0);
        for (uint256 w = 0; w < NOTE_WORDS; w++) {
            _noteView[w] = FHE.select(_latch, _note[w], blank);
            FHE.allowThis(_noteView[w]);
        }
        for (uint256 i = 0; i < _contacts.length; i++) _grantAlertViewsTo(_contacts[i]);
    }

    /// @dev Least privilege: contacts get the alarm, the note and both locations; guardians only the alarm.
    function _grantAlertViewsTo(address c) private {
        FHE.allow(_latch, c);
        FHE.allow(_pendingForced, c);
        if (FHE.isInitialized(_latestLoc)) {
            FHE.allow(_firstLoc, c);
            FHE.allow(_latestLoc, c);
            for (uint256 w = 0; w < NOTE_WORDS; w++) FHE.allow(_noteView[w], c);
        }
    }

    /// @dev A forced request is also held to the pocket, so nobody receives more than the fake credential
    /// shows. Everyone else gets a ceiling that never binds: same operations. The quote is priced against the release day's
    /// projected allowance, read-only: nothing is charged until money leaves (release), so a cancel
    /// has nothing to undo and the window never moves past today.
    function _reservePayout(externalEuint64 encAmount, bytes calldata amountProof) private {
        uint64 day = _dayOf(releaseAt);
        euint64 amount = FHE.fromExternal(encAmount, amountProof);
        euint64 allowance = _remaining(day, _windowAt(day));
        amount = FHE.min(FHE.min(amount, allowance), _pocketCeiling());
        _pending = FHE.min(amount, token.confidentialBalanceOf(address(this)));
        FHE.allowThis(_pending); // nobody else: the clamped amount would tell an attacker about the limits
    }

    function _schedule(address to) private {
        uint64 nowTs = uint64(block.timestamp);
        uint64 seen = firstSeen[to];
        bool seasoned = seen != 0 && nowTs - seen >= seasoning;
        _pendingRegistered = seen == 0;
        if (seen == 0) firstSeen[to] = nowTs;
        releaseAt = nowTs + (seasoned ? holdSeasoned : holdNew);
        pendingTo = to;
        hasPending = true;
    }

    /// @notice Anyone can release once the hold is over. The payout is clamped to the ceilings of the
    /// day it leaves and charged to that day. State is cleared before the token call.
    function release() external {
        if (!hasPending) revert NothingPending();
        if (block.timestamp < releaseAt) revert TooEarly();

        address to = pendingTo;
        euint64 amount = _pending;
        _clearPending();

        uint64 day = _dayOf(block.timestamp);
        _advance(day);
        euint64 finalAmount = FHE.min(amount, _remaining(day, _window)); // any excess stays in the vault
        finalAmount = FHE.min(finalAmount, _pocketCeiling()); // the pocket may have been replaced meanwhile
        _addToBucket(day, finalAmount);
        _lowerPocket(finalAmount);

        FHE.allowTransient(finalAmount, address(token));
        euint64 sent = token.confidentialTransfer(to, finalAmount);
        FHE.allow(sent, to);
        emit Released(to);
    }

    /// @dev The pocket for a forced payment, and no ceiling for a real one: same operations.
    function _pocketCeiling() private returns (euint64) {
        return FHE.select(_pendingForced, _pocket, FHE.asEuint64(type(uint64).max));
    }

    /// @dev A forced payment comes off the pocket too, so the fake credential shows a balance that went
    /// down by what left, as a real one would. A real payment takes off zero: same operations, new handle.
    function _lowerPocket(euint64 amount) private {
        _pocket = FHE.sub(_pocket, FHE.select(_pendingForced, amount, FHE.asEuint64(0))); // never more than it holds
        FHE.allowThis(_pocket);
    }

    function _clearPending() private {
        _pending = FHE.asEuint64(0);
        FHE.allowThis(_pending);
        hasPending = false;
        _pendingRegistered = false;
        pendingTo = address(0);
        releaseAt = 0;
    }

    // ---------- limits: release-day buckets and a running window total ----------

    function _dayOf(uint256 timestamp) private pure returns (uint64) {
        return uint64(timestamp / 1 days);
    }

    /// @dev min(X minus the day's bucket, P minus the window total `w`), never below zero.
    function _remaining(uint64 day, euint64 w) private returns (euint64) {
        euint64 used = _bucketTotal(day);
        euint64 remDay = FHE.select(FHE.le(used, _capDay), FHE.sub(_capDay, used), FHE.asEuint64(0));
        euint64 remWindow = FHE.select(
            FHE.le(w, _capWindow),
            FHE.sub(_capWindow, w),
            FHE.asEuint64(0)
        );
        return FHE.min(remDay, remWindow);
    }

    function _bucketTotal(uint64 day) private returns (euint64) {
        Bucket storage b = _buckets[day % WINDOW_DAYS];
        return b.day == day ? b.total : FHE.asEuint64(0);
    }

    function _addToBucket(uint64 day, euint64 amount) private {
        Bucket storage b = _buckets[day % WINDOW_DAYS];
        euint64 total = b.day == day ? FHE.add(b.total, amount) : amount;
        b.day = day;
        b.total = total;
        FHE.allowThis(total);
        _window = FHE.add(_window, amount);
        FHE.allowThis(_window);
    }

    /// @dev The window total as it will stand on `day`, without writing anything: buckets that fall
    /// out by then are summed pairwise (low FHE depth) and subtracted once.
    function _windowAt(uint64 day) private returns (euint64) {
        uint64 last = windowDay;
        if (day <= last) return _window;
        if (day - last >= WINDOW_DAYS) return FHE.asEuint64(0);
        euint64[] memory expiring = new euint64[](day - last);
        uint256 n = 0;
        for (uint64 e = last + 1 - WINDOW_DAYS; e <= day - WINDOW_DAYS; e++) {
            Bucket storage b = _buckets[e % WINDOW_DAYS];
            if (b.day == e) expiring[n++] = b.total;
        }
        if (n == 0) return _window;
        while (n > 1) {
            uint256 half = n / 2;
            for (uint256 i = 0; i < half; i++) expiring[i] = FHE.add(expiring[2 * i], expiring[2 * i + 1]);
            if (n % 2 == 1) expiring[half] = expiring[n - 1];
            n = (n + 1) / 2;
        }
        return FHE.sub(_window, expiring[0]);
    }

    /// @dev Moves the window end to `day`. Called only from release, with today's date.
    function _advance(uint64 day) private {
        if (day <= windowDay) return;
        _window = _windowAt(day);
        FHE.allowThis(_window);
        windowDay = day;
    }

    // ---------- guardian governance: 2-of-3, plain and public (used after an incident) ----------

    /// @notice CancelPending, Sweep or ResetLatch: bound to the current state. They run at the second
    /// approval, and only if no request happened in between, so an old approval can never fire later.
    function proposeAction(Action action) external onlyGuardian returns (uint256 id) {
        if (action != Action.CancelPending && action != Action.Sweep && action != Action.ResetLatch) {
            revert BadProposal();
        }
        if (action != Action.CancelPending) return _newProposal(action);
        // A payment has one open cancel. A guardian who asks for another approves that one, so two
        // guardians acting at once stop the payment, and nobody can bury the cancel under new ones.
        if (!hasPending) revert NothingPending();
        bool open;
        (id, open) = openCancel();
        if (open) {
            approve(id);
        } else {
            (_cancelId, _cancelMark) = (_proposals.length, requestCount);
            id = _newProposal(action);
        }
    }

    /// @notice The live cancel for the waiting payment, if there is one.
    function openCancel() public view returns (uint256 id, bool open) {
        id = _cancelId;
        if (!hasPending || _cancelMark != requestCount) return (id, false);
        Proposal storage p = _proposals[id];
        open = p.epoch == guardianEpoch && block.timestamp <= p.created + PROPOSAL_TTL;
    }

    /// @notice New encrypted ceilings X and P, submitted by a guardian.
    function proposeCaps(
        externalEuint64 encCapDay,
        bytes calldata capDayProof,
        externalEuint64 encCapWindow,
        bytes calldata capWindowProof
    ) external onlyGuardian returns (uint256 id) {
        euint64 capDay = FHE.fromExternal(encCapDay, capDayProof);
        euint64 capWindow = FHE.fromExternal(encCapWindow, capWindowProof);
        FHE.allowThis(capDay);
        FHE.allowThis(capWindow);
        id = _newProposal(Action.SetCaps);
        _proposals[id].e1 = capDay;
        _proposals[id].e2 = capWindow;
        // Guardians can open the numbers they are asked to approve.
        for (uint256 i = 0; i < _guardians.length; i++) {
            FHE.allow(capDay, _guardians[i]);
            FHE.allow(capWindow, _guardians[i]);
        }
    }

    function proposeHolds(
        uint64 holdNew_,
        uint64 holdSeasoned_,
        uint64 seasoning_
    ) external onlyGuardian returns (uint256 id) {
        _checkHolds(holdNew_, holdSeasoned_, seasoning_);
        id = _newProposal(Action.SetHolds);
        Proposal storage p = _proposals[id];
        p.n1 = holdNew_;
        p.n2 = holdSeasoned_;
        p.n3 = seasoning_;
    }

    /// @notice New real and fake credentials, and the pocket. Only the owner knows them, so the owner
    /// proposes; guardians approve after confirming with the owner off-chain.
    function proposeCredential(
        externalEuint256 encVerifier,
        externalEuint256 encDecoyVerifier,
        externalEuint64 encPocket,
        bytes calldata proof
    ) external onlyOwner returns (uint256 id) {
        _consume(externalEuint256.unwrap(encVerifier));
        _consume(externalEuint256.unwrap(encDecoyVerifier));
        euint256 verifier = FHE.fromExternal(encVerifier, proof);
        euint256 decoy = FHE.fromExternal(encDecoyVerifier, proof);
        euint64 pocket = FHE.fromExternal(encPocket, proof);
        FHE.allowThis(verifier);
        FHE.allowThis(decoy);
        FHE.allowThis(pocket);
        id = _newProposal(Action.RotateCredential);
        Proposal storage p = _proposals[id];
        p.ev = verifier;
        p.ev2 = decoy;
        p.e1 = pocket;
    }

    function proposeOwner(address newOwner) external onlyGuardian returns (uint256 id) {
        if (!_isFreeAddress(newOwner)) revert BadProposal();
        id = _newProposal(Action.RotateOwner);
        _proposals[id].addr = newOwner;
    }

    function proposeRecovery(address newRecovery) external onlyGuardian returns (uint256 id) {
        if (!_isValidRecovery(newRecovery)) revert BadProposal();
        id = _newProposal(Action.SetRecovery);
        _proposals[id].addr = newRecovery;
    }

    function proposeGuardian(uint64 index, address newGuardian) external onlyGuardian returns (uint256 id) {
        if (index >= 3 || !_isFreeAddress(newGuardian)) revert BadProposal();
        id = _newProposal(Action.ReplaceGuardian);
        _proposals[id].n1 = index;
        _proposals[id].addr = newGuardian;
    }

    /// @notice Contacts are named by address, never by position. Add: (0, new). Remove: (old, 0).
    /// Replace: (old, new). Everything is checked again when the change executes.
    function proposeContact(address oldContact, address newContact) external onlyGuardian returns (uint256 id) {
        _checkContactChange(oldContact, newContact);
        id = _newProposal(Action.ChangeContact);
        _proposals[id].addr = newContact;
        _proposals[id].addr2 = oldContact;
    }

    /// @notice Owner fallback when guardians are unreachable: the alarm resets after 7 days, unless
    /// a request or a look happens first or two guardians veto. Public on purpose; it runs long after an incident.
    function proposeOwnerResetLatch() external onlyOwner returns (uint256 id) {
        id = _newProposal(Action.OwnerResetLatch);
        _proposals[id].ownerTrack = true;
        _proposals[id].base = uint64(block.timestamp);
    }

    /// @notice Owner fallback for lost guardians: 14 days with one guardian's approval, 30 days alone.
    /// Two guardian vetoes kill it, so the key alone cannot take over while two guardians are honest.
    /// Only the newest one counts, so a thief can't stack them up.
    function proposeGuardianByOwner(uint64 index, address newGuardian) external onlyOwner returns (uint256 id) {
        if (index >= 3 || !_isFreeAddress(newGuardian)) revert BadProposal();
        id = _newProposal(Action.ReplaceGuardian);
        _ownerChangeId = id;
        Proposal storage p = _proposals[id];
        p.n1 = index;
        p.addr = newGuardian;
        p.ownerTrack = true;
        p.base = uint64(block.timestamp);
    }

    /// @notice A guardian vetoes an owner fallback once: the delay restarts from now.
    /// A second guardian's veto kills the proposal for good.
    function veto(uint256 id) external onlyGuardian {
        Proposal storage p = _live(id);
        if (!p.ownerTrack || approvedBy[id][msg.sender]) revert BadProposal();
        if (vetoedBy[id][msg.sender]) revert AlreadyVetoed();
        vetoedBy[id][msg.sender] = true;
        p.vetoes++;
        p.base = uint64(block.timestamp);
        emit Vetoed(id, msg.sender);
    }

    function approve(uint256 id) public onlyGuardian {
        Proposal storage p = _live(id);
        if (approvedBy[id][msg.sender] || vetoedBy[id][msg.sender]) revert AlreadyApproved();
        _approve(id, p);
    }

    /// @notice Anyone can execute a delayed proposal once it is ready.
    function execute(uint256 id) external {
        Proposal storage p = _live(id);
        if (!_isReady(p)) revert NotReady();
        // A new guardian voids an open cancel, so the owner's key can't bring one in while a payment waits.
        if (p.ownerTrack && p.action == Action.ReplaceGuardian && hasPending) revert PendingExists();
        _execute(id, p);
    }

    function _newProposal(Action action) private returns (uint256 id) {
        id = _proposals.length;
        Proposal storage p = _proposals.push();
        p.action = action;
        p.epoch = guardianEpoch;
        p.nonce = actionNonce[action];
        p.created = uint64(block.timestamp);
        p.requestMark = requestCount;
        p.lookMark = lookCount;
        emit Proposed(id, action, msg.sender);
        if (isGuardian(msg.sender)) _approve(id, p);
    }

    /// @dev Bound actions only make sense for the state they were proposed in.
    function _isBound(Action a) private pure returns (bool) {
        return a == Action.CancelPending || a == Action.Sweep || a == Action.ResetLatch || a == Action.OwnerResetLatch;
    }

    /// @dev Actions where only the newest proposal of the kind may execute.
    function _isNonced(Action a) private pure returns (bool) {
        return
            a == Action.SetCaps ||
            a == Action.SetHolds ||
            a == Action.RotateCredential ||
            a == Action.RotateOwner ||
            a == Action.SetRecovery;
    }

    function _live(uint256 id) private view returns (Proposal storage p) {
        if (id >= _proposals.length) revert BadProposal();
        p = _proposals[id];
        if (p.executed) revert AlreadyExecuted();
        if (p.ownerTrack && p.vetoes >= 2) revert ProposalKilled();
        if (p.epoch != guardianEpoch) revert StaleProposal();
        if (_isNonced(p.action) && p.nonce != actionNonce[p.action]) revert StaleProposal();
        if (_isBound(p.action) && p.requestMark != requestCount) revert StaleProposal();
        // A look may have raised the alarm again, so a reset goes stale. A cancel or a sweep doesn't: a
        // thief could otherwise keep looking to block the guardians.
        bool resets = p.action == Action.ResetLatch || p.action == Action.OwnerResetLatch;
        if (resets && p.lookMark != lookCount) revert StaleProposal();
        // A cancel belongs to one pending payout: once it is released or cancelled, the cancel is stale.
        if (p.action == Action.CancelPending && !hasPending) revert StaleProposal();
        if (p.ownerTrack) {
            bool change = p.action == Action.ReplaceGuardian;
            if (change && id != _ownerChangeId) revert StaleProposal();
            // It can't be kept ready for the worst moment.
            uint64 wait = change ? OWNER_ALONE_DELAY : OWNER_RESET_DELAY;
            if (block.timestamp > p.base + wait + OWNER_LAPSE) revert ProposalExpired();
        } else if (block.timestamp > p.created + PROPOSAL_TTL) revert ProposalExpired();
    }

    /// @dev Bound actions run inside the second approval, so an approval can never be held back
    /// and fired later. Everything else waits GOVERNANCE_DELAY and then anyone may execute.
    function _approve(uint256 id, Proposal storage p) private {
        approvedBy[id][msg.sender] = true;
        p.approvals++;
        emit Approved(id, msg.sender);
        if (p.approvals == 2) {
            if (_isBound(p.action)) {
                _execute(id, p);
            } else {
                p.readyAt = uint64(block.timestamp) + GOVERNANCE_DELAY;
            }
        }
    }

    function _isReady(Proposal storage p) private view returns (bool) {
        if (p.approvals >= 2 && block.timestamp >= p.readyAt) return true;
        if (!p.ownerTrack) return false;
        uint64 wait = p.action == Action.OwnerResetLatch
            ? OWNER_RESET_DELAY
            : (p.approvals >= 1 ? OWNER_PLUS_ONE_DELAY : OWNER_ALONE_DELAY);
        return block.timestamp >= p.base + wait;
    }

    /// @dev Every address-changing action is checked again here, against the state at execution.
    function _execute(uint256 id, Proposal storage p) private {
        p.executed = true;
        Action a = p.action;
        if (_isNonced(a)) actionNonce[a]++;
        if (a == Action.CancelPending) _cancelPending();
        else if (a == Action.Sweep) _sweep();
        else if (a == Action.ResetLatch || a == Action.OwnerResetLatch) _resetLatch();
        else if (a == Action.SetCaps) _setCaps(p.e1, p.e2);
        else if (a == Action.SetHolds) {
            holdNew = p.n1;
            holdSeasoned = p.n2;
            seasoning = p.n3;
        } else if (a == Action.RotateCredential) {
            _verifier = p.ev;
            _decoyVerifier = p.ev2;
            _pocket = p.e1;
        } else if (a == Action.RotateOwner) _setOwner(p.addr);
        else if (a == Action.SetRecovery) {
            if (!_isValidRecovery(p.addr)) revert BadProposal();
            recovery = p.addr;
        }
        else if (a == Action.ChangeContact) _changeContact(p.addr2, p.addr);
        else _replaceGuardian(p.n1, p.addr);
        emit Executed(id, a);
    }

    function _checkContactChange(address oldContact, address newContact) private view {
        if (oldContact == address(0) && newContact == address(0)) revert BadProposal();
        if (oldContact != address(0) && !isContact(oldContact)) revert BadProposal();
        if (newContact != address(0) && !_isFreeAddress(newContact)) revert BadProposal();
        if (oldContact == address(0) && _contacts.length >= MAX_CONTACTS) revert BadProposal();
    }

    /// @dev A removed contact keeps access to past views only, which are zero outside duress.
    /// A new contact is granted the current views straight away.
    function _changeContact(address oldContact, address newContact) private {
        _checkContactChange(oldContact, newContact);
        if (oldContact == address(0)) {
            _contacts.push(newContact);
        } else {
            uint256 i = 0;
            while (_contacts[i] != oldContact) i++;
            if (newContact == address(0)) {
                _contacts[i] = _contacts[_contacts.length - 1];
                _contacts.pop();
            } else {
                _contacts[i] = newContact;
            }
        }
        if (newContact != address(0)) _grantAlertViewsTo(newContact);
    }

    function _replaceGuardian(uint64 index, address newGuardian) private {
        if (!_isFreeAddress(newGuardian)) revert BadProposal();
        _guardians[index] = newGuardian;
        guardianEpoch++;
        FHE.allow(_latch, newGuardian);
        FHE.allow(_pendingForced, newGuardian);
    }

    /// @dev Typo cancel: the payout never left and was never charged, so nothing in the buckets
    /// changes. A recipient first seen by this request is forgotten again.
    function _cancelPending() private {
        if (!hasPending) revert NothingPending();
        address to = pendingTo;
        if (_pendingRegistered) delete firstSeen[to];
        _clearPending();
        emit Cancelled(to);
    }

    /// @dev Moves exactly balance minus pending to the committed recovery address.
    function _sweep() private {
        address to = recovery;
        euint64 sweepable = FHE.sub(token.confidentialBalanceOf(address(this)), _pending);
        FHE.allowTransient(sweepable, address(token));
        euint64 sent = token.confidentialTransfer(to, sweepable);
        FHE.allow(sent, to);
        emit Swept(to);
    }

    /// @dev Recovery resets the latch, both locations and the note views together.
    function _resetLatch() private {
        _latch = FHE.asEbool(false);
        FHE.allowThis(_latch);
        for (uint256 i = 0; i < _guardians.length; i++) {
            FHE.allow(_latch, _guardians[i]);
        }
        _firstLoc = FHE.asEuint64(0);
        _latestLoc = FHE.asEuint64(0);
        FHE.allowThis(_firstLoc);
        FHE.allowThis(_latestLoc);
        for (uint256 w = 0; w < NOTE_WORDS; w++) {
            _noteView[w] = FHE.asEuint256(0);
            FHE.allowThis(_noteView[w]);
        }
        for (uint256 i = 0; i < _contacts.length; i++) _grantAlertViewsTo(_contacts[i]);
    }

    /// @dev New ceilings apply to later requests; a pending payout can only be clamped down at release.
    function _setCaps(euint64 capDay, euint64 capWindow) private {
        _capDay = capDay;
        _capWindow = capWindow;
        FHE.allowThis(_capDay);
        FHE.allowThis(_capWindow);
    }

    function _setOwner(address newOwner) private {
        if (!_isFreeAddress(newOwner)) revert BadProposal();
        owner = newOwner;
    }

    // ---------- views ----------

    function isGuardian(address account) public view returns (bool) {
        for (uint256 i = 0; i < _guardians.length; i++) {
            if (_guardians[i] == account) return true;
        }
        return false;
    }

    function isContact(address account) public view returns (bool) {
        for (uint256 i = 0; i < _contacts.length; i++) {
            if (_contacts[i] == account) return true;
        }
        return false;
    }

    function proposalCount() external view returns (uint256) {
        return _proposals.length;
    }

    function proposalInfo(
        uint256 id
    ) external view returns (Action action, uint64 epoch, uint64 readyAt, uint8 approvals, bool executed, address addr) {
        Proposal storage p = _proposals[id];
        return (p.action, p.epoch, p.readyAt, p.approvals, p.executed, p.addr);
    }

    function proposalTimes(
        uint256 id
    ) external view returns (uint64 created, uint64 expiresAt, uint8 vetoes, bool ownerTrack) {
        Proposal storage p = _proposals[id];
        return (p.created, p.ownerTrack ? 0 : p.created + PROPOSAL_TTL, p.vetoes, p.ownerTrack);
    }

    /// @notice What a credential is XORed with before encryption: "send", the recipient and the encrypted
    /// amount, or "look", the reader and no amount. Both add the encrypted location.
    function useTag(string memory use, address who, bytes32 amount, bytes32 location) public view returns (bytes32) {
        return keccak256(abi.encode(use, address(this), who, amount, location));
    }

    /// @notice Balance looks left today (UTC).
    function looksLeft() external view returns (uint8) {
        return _lookDay == _dayOf(block.timestamp) ? MAX_LOOKS - _looks : MAX_LOOKS;
    }

    /// @notice The ceilings in a SetCaps proposal, for guardians to open before they approve.
    function proposedCaps(uint256 id) external view returns (euint64 capDay, euint64 capWindow) {
        if (_proposals[id].action != Action.SetCaps) revert BadProposal();
        return (_proposals[id].e1, _proposals[id].e2);
    }

    /// @notice Ciphertext handles only; decrypting needs an ACL grant.
    function latchHandle() external view returns (ebool) {
        return _latch;
    }

    /// @notice Whether the latest payment was forced. Guardians and contacts can open it.
    function pendingForcedHandle() external view returns (ebool) {
        return _pendingForced;
    }

    function pendingHandle() external view returns (euint64) {
        return _pending;
    }

    function guardians() external view returns (address[] memory) {
        return _guardians;
    }

    function contacts() external view returns (address[] memory) {
        return _contacts;
    }

    /// @notice Alert view handles for the contacts' watcher: 4 note words, first and latest location.
    function alertHandles() external view returns (euint256[4] memory note, euint64 firstLoc, euint64 latestLoc) {
        return (_noteView, _firstLoc, _latestLoc);
    }
}
