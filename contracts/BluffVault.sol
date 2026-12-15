// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, euint256, externalEuint64, externalEuint256} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @notice The two ERC-7984 calls the vault needs.
interface IConfidentialToken {
    function confidentialBalanceOf(address account) external view returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}

/// @title Bluff vault, v0.4
/// @notice The credential decides only whether the alarm is raised; it never changes the payout.
/// v0.4 scope: core, ceilings, owner-chosen holds, guardian governance, alert contacts, SOS note,
/// location views and the owner's fallback paths.
contract BluffVault is ZamaBscConfig {
    // Bounds the owner chooses within. The hold is the alarm's window, so it has a floor.
    uint64 public constant MIN_HOLD_NEW = 24 hours;
    uint64 public constant MAX_HOLD_NEW = 7 days;
    uint64 public constant MIN_HOLD_SEASONED = 1 hours;
    uint64 public constant MIN_SEASONING = 1 days;
    uint64 public constant MAX_SEASONING = 90 days;
    uint64 public constant GOVERNANCE_DELAY = 72 hours;
    uint64 public constant OWNER_RESET_DELAY = 7 days;
    uint64 public constant OWNER_PLUS_ONE_DELAY = 14 days;
    uint64 public constant OWNER_ALONE_DELAY = 30 days;
    uint256 public constant MAX_CONTACTS = 5;
    uint256 public constant NOTE_WORDS = 4; // 4 x 32 characters

    IConfidentialToken public immutable token;
    address public owner;
    address public recovery; // the only destination a guardian sweep can reach
    address[] private _guardians; // exactly 3
    uint64 public guardianEpoch; // bumps when a guardian is replaced; older proposals go stale

    uint64 public holdNew;
    uint64 public holdSeasoned;
    uint64 public seasoning;

    euint256 private _verifier; // contract-only: no account is ever granted access
    ebool private _latch; // guardians only: the owner never gets access
    euint64 private _pending;

    // Alert views: zero outside duress, readable by alert contacts only.
    address[] private _contacts;
    euint256[4] private _note;
    euint256[4] private _noteView;
    euint64 private _firstLoc; // packed (lat + 90) * 1e5 << 32 | (lon + 180) * 1e5, fixed at first duress
    euint64 private _latestLoc; // follows later requests while the latch is set
    bool public noteLocked; // the note can be set only before the first request

    struct Bucket {
        uint64 day;
        euint64 total;
    }
    uint64 public constant WINDOW_DAYS = 31; // release day plus the previous 30
    Bucket[31] private _buckets; // ring of release-day totals, indexed by day % 31
    euint64 private _window; // running total of the buckets in the window ending at windowDay
    uint64 public windowDay;
    euint64 private _capDay; // X: ceiling per UTC day
    euint64 private _capWindow; // P: ceiling over any rolling 30 x 24 hours
    uint64 public pendingDay; // release day the pending payout is reserved on

    /// @dev Guardian actions. The first three are for after an incident and take effect at the
    /// second approval; the rest wait GOVERNANCE_DELAY so a coerced change cannot land quickly.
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
        uint64 epoch;
        uint64 readyAt;
        uint8 approvals;
        bool executed;
        bool ownerTrack; // owner fallback: runs on time alone, any single guardian can veto
        uint64 base; // owner track: delay counts from here; a veto moves it to the veto time
        address addr;
        uint64 n1;
        uint64 n2;
        uint64 n3;
        euint64 e1;
        euint64 e2;
        euint256 ev;
    }

    Proposal[] private _proposals;
    mapping(uint256 => mapping(address => bool)) public approvedBy;
    mapping(uint256 => mapping(address => bool)) public vetoedBy;

    bool public isSetup;
    bool public hasPending;
    address public pendingTo;
    uint64 public releaseAt;
    mapping(address => uint64) public firstSeen;

    event Requested(address indexed to, uint64 releaseAt);
    event Released(address indexed to);
    event Cancelled(address indexed to);
    event Swept(address indexed to);
    event Proposed(uint256 indexed id, Action action, address indexed proposer);
    event Approved(uint256 indexed id, address indexed guardian);
    event Executed(uint256 indexed id, Action action);
    event Vetoed(uint256 indexed id, address indexed guardian);

    error NotOwner();
    error NotSetup();
    error AlreadySetup();
    error PendingExists();
    error NothingPending();
    error TooEarly();
    error BadRecipient();
    error BadConfig();
    error NotGuardian();
    error BadProposal();
    error AlreadyApproved();
    error AlreadyExecuted();
    error NotReady();
    error StaleProposal();
    error AlreadyVetoed();
    error NoteLocked();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyGuardian() {
        if (!isGuardian(msg.sender)) revert NotGuardian();
        _;
    }

    constructor(
        address token_,
        address owner_,
        address[] memory guardians_,
        address recovery_,
        uint64 holdNew_,
        uint64 holdSeasoned_,
        uint64 seasoning_,
        address[] memory contacts_
    ) {
        if (token_ == address(0) || owner_ == address(0) || recovery_ == address(0)) revert BadConfig();
        if (guardians_.length != 3) revert BadConfig();
        for (uint256 i = 0; i < 3; i++) {
            address g = guardians_[i];
            if (g == address(0) || g == owner_) revert BadConfig();
            for (uint256 j = 0; j < i; j++) if (guardians_[j] == g) revert BadConfig();
        }
        _checkHolds(holdNew_, holdSeasoned_, seasoning_);
        if (contacts_.length > MAX_CONTACTS) revert BadConfig();
        for (uint256 i = 0; i < contacts_.length; i++) {
            address c = contacts_[i];
            if (c == address(0) || c == owner_) revert BadConfig();
            for (uint256 j = 0; j < i; j++) if (contacts_[j] == c) revert BadConfig();
        }
        _contacts = contacts_;
        token = IConfidentialToken(token_);
        owner = owner_;
        recovery = recovery_;
        _guardians = guardians_;
        holdNew = holdNew_;
        holdSeasoned = holdSeasoned_;
        seasoning = seasoning_;
    }

    function _checkHolds(uint64 holdNew_, uint64 holdSeasoned_, uint64 seasoning_) private pure {
        if (holdNew_ < MIN_HOLD_NEW || holdNew_ > MAX_HOLD_NEW) revert BadConfig();
        if (holdSeasoned_ < MIN_HOLD_SEASONED || holdSeasoned_ > holdNew_) revert BadConfig();
        if (seasoning_ < MIN_SEASONING || seasoning_ > MAX_SEASONING) revert BadConfig();
    }

    /// @notice One-time setup: the encrypted credential verifier and the two encrypted ceilings.
    function setup(
        externalEuint256 encVerifier,
        bytes calldata verifierProof,
        externalEuint64 encCapDay,
        bytes calldata capDayProof,
        externalEuint64 encCapWindow,
        bytes calldata capWindowProof
    ) external onlyOwner {
        if (isSetup) revert AlreadySetup();
        _verifier = FHE.fromExternal(encVerifier, verifierProof);
        FHE.allowThis(_verifier);
        _capDay = FHE.fromExternal(encCapDay, capDayProof);
        FHE.allowThis(_capDay);
        FHE.allow(_capDay, owner);
        _capWindow = FHE.fromExternal(encCapWindow, capWindowProof);
        FHE.allowThis(_capWindow);
        FHE.allow(_capWindow, owner);
        _window = FHE.asEuint64(0);
        FHE.allowThis(_window);
        _latch = FHE.asEbool(false);
        FHE.allowThis(_latch);
        _pending = FHE.asEuint64(0);
        FHE.allowThis(_pending);
        _firstLoc = FHE.asEuint64(0);
        FHE.allowThis(_firstLoc);
        for (uint256 i = 0; i < NOTE_WORDS; i++) {
            _note[i] = FHE.asEuint256(0);
            FHE.allowThis(_note[i]);
        }
        isSetup = true;
    }

    /// @notice The SOS note, 4 x 32 characters, encrypted. Settable only before the first request,
    /// so someone holding the phone later cannot rewrite it.
    function setNote(externalEuint256[4] calldata encWords, bytes[4] calldata proofs) external onlyOwner {
        if (!isSetup) revert NotSetup();
        if (noteLocked) revert NoteLocked();
        for (uint256 i = 0; i < NOTE_WORDS; i++) {
            _note[i] = FHE.fromExternal(encWords[i], proofs[i]);
            FHE.allowThis(_note[i]);
        }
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
        if (!isSetup) revert NotSetup();
        if (hasPending) revert PendingExists();
        if (to == address(0) || to == address(this)) revert BadRecipient();
        noteLocked = true;

        ebool firstDuress = _updateAlarm(encSecret, secretProof);
        _updateAlerts(firstDuress, encLocation, locationProof);
        _schedule(to);
        _reservePayout(encAmount, amountProof);
        emit Requested(to, releaseAt);
    }

    /// @dev The only place the credential is used: it feeds the latch, nothing else.
    /// Returns whether this request is the first duress since the last reset.
    function _updateAlarm(externalEuint256 encSecret, bytes calldata secretProof) private returns (ebool firstDuress) {
        ebool duress = FHE.not(FHE.eq(FHE.fromExternal(encSecret, secretProof), _verifier));
        firstDuress = FHE.and(duress, FHE.not(_latch));
        _latch = FHE.or(_latch, duress);
        FHE.allowThis(_latch);
        for (uint256 i = 0; i < _guardians.length; i++) {
            FHE.allow(_latch, _guardians[i]);
        }
    }

    /// @dev Alert views are zero unless the latch is set. The first duress location is never
    /// overwritten until recovery; the latest one follows later requests while latched.
    function _updateAlerts(ebool firstDuress, externalEuint64 encLocation, bytes calldata locationProof) private {
        euint64 location = FHE.fromExternal(encLocation, locationProof);
        _firstLoc = FHE.select(firstDuress, location, _firstLoc);
        _latestLoc = FHE.select(_latch, location, FHE.asEuint64(0));
        FHE.allowThis(_firstLoc);
        FHE.allowThis(_latestLoc);
        for (uint256 w = 0; w < NOTE_WORDS; w++) {
            _noteView[w] = FHE.select(_latch, _note[w], FHE.asEuint256(0));
            FHE.allowThis(_noteView[w]);
        }
        _grantAlertViews();
    }

    /// @dev Least privilege: contacts get the alarm, the note and both locations; guardians only the alarm.
    function _grantAlertViews() private {
        for (uint256 i = 0; i < _contacts.length; i++) {
            address c = _contacts[i];
            FHE.allow(_latch, c);
            FHE.allow(_firstLoc, c);
            FHE.allow(_latestLoc, c);
            for (uint256 w = 0; w < NOTE_WORDS; w++) FHE.allow(_noteView[w], c);
        }
    }

    /// @dev The payout never reads the credential. It is reserved on its release day.
    function _reservePayout(externalEuint64 encAmount, bytes calldata amountProof) private {
        uint64 day = _dayOf(releaseAt);
        _advance(day);
        euint64 amount = FHE.fromExternal(encAmount, amountProof);
        euint64 pay = FHE.min(FHE.min(amount, _remaining(day)), token.confidentialBalanceOf(address(this)));
        _addToBucket(day, pay);
        _pending = pay;
        pendingDay = day;
        FHE.allowThis(_pending);
        FHE.allow(_pending, owner);
    }

    function _schedule(address to) private {
        uint64 nowTs = uint64(block.timestamp);
        uint64 seen = firstSeen[to];
        bool seasoned = seen != 0 && nowTs - seen >= seasoning;
        if (seen == 0) firstSeen[to] = nowTs;
        releaseAt = nowTs + (seasoned ? holdSeasoned : holdNew);
        pendingTo = to;
        hasPending = true;
    }

    /// @notice Anyone can release once the hold is over. The payout is charged to the day it leaves.
    function release() external {
        if (!hasPending) revert NothingPending();
        if (block.timestamp < releaseAt) revert TooEarly();

        address to = pendingTo;
        euint64 amount = _pending;
        // 1-2: remove the reservation from its bucket (nothing has advanced since the request).
        _removeFromBucket(pendingDay, amount);
        // 3: move the window to the actual release day.
        uint64 day = _dayOf(block.timestamp);
        _advance(day);
        // 4: clamp to that day's remaining ceilings; any excess stays in the vault.
        euint64 finalAmount = FHE.min(amount, _remaining(day));
        // 5: charge the actual day.
        _addToBucket(day, finalAmount);
        // 6: transfer and clear.
        FHE.allowTransient(finalAmount, address(token));
        euint64 sent = token.confidentialTransfer(to, finalAmount);
        FHE.allow(sent, to);

        _pending = FHE.asEuint64(0);
        FHE.allowThis(_pending);
        hasPending = false;
        pendingTo = address(0);
        releaseAt = 0;
        pendingDay = 0;
        emit Released(to);
    }

    // ---------- limits: release-day buckets and a running window total ----------

    function _dayOf(uint256 timestamp) private pure returns (uint64) {
        return uint64(timestamp / 1 days);
    }

    /// @dev min(X minus the day's bucket, P minus the window), never below zero.
    function _remaining(uint64 day) private returns (euint64) {
        euint64 used = _bucketTotal(day);
        euint64 remDay = FHE.select(FHE.le(used, _capDay), FHE.sub(_capDay, used), FHE.asEuint64(0));
        euint64 remWindow = FHE.select(
            FHE.le(_window, _capWindow),
            FHE.sub(_capWindow, _window),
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

    /// @dev Touches the bucket only if its slot still holds that day and the day is still in the window.
    function _removeFromBucket(uint64 day, euint64 amount) private {
        Bucket storage b = _buckets[day % WINDOW_DAYS];
        if (b.day != day || day + WINDOW_DAYS - 1 < windowDay) return;
        b.total = FHE.sub(b.total, amount);
        FHE.allowThis(b.total);
        _window = FHE.sub(_window, amount);
        FHE.allowThis(_window);
    }

    /// @dev Moves the window end to `day`, subtracting buckets that fall out (summed pairwise).
    function _advance(uint64 day) private {
        uint64 last = windowDay;
        if (day <= last) return;
        windowDay = day;
        if (day - last >= WINDOW_DAYS) {
            _window = FHE.asEuint64(0);
            FHE.allowThis(_window);
            return;
        }
        uint64 k = day - last;
        euint64[] memory expiring = new euint64[](k);
        uint256 n = 0;
        for (uint64 e = last + 1 - WINDOW_DAYS; e <= day - WINDOW_DAYS; e++) {
            Bucket storage b = _buckets[e % WINDOW_DAYS];
            if (b.day == e) expiring[n++] = b.total;
        }
        if (n == 0) return;
        while (n > 1) {
            uint256 half = n / 2;
            for (uint256 i = 0; i < half; i++) expiring[i] = FHE.add(expiring[2 * i], expiring[2 * i + 1]);
            if (n % 2 == 1) expiring[half] = expiring[n - 1];
            n = (n + 1) / 2;
        }
        _window = FHE.sub(_window, expiring[0]);
        FHE.allowThis(_window);
    }

    // ---------- guardian governance: 2-of-3, plain and public (used after an incident) ----------

    /// @notice CancelPending, Sweep or ResetLatch: no parameters, effective at the second approval.
    function proposeAction(Action action) external onlyGuardian returns (uint256 id) {
        if (action != Action.CancelPending && action != Action.Sweep && action != Action.ResetLatch) {
            revert BadProposal();
        }
        id = _newProposal(action);
    }

    /// @notice New encrypted ceilings X and P, submitted by a guardian.
    function proposeCaps(
        externalEuint64 encCapDay,
        bytes calldata capDayProof,
        externalEuint64 encCapWindow,
        bytes calldata capWindowProof
    ) external onlyGuardian returns (uint256 id) {
        id = _newProposal(Action.SetCaps);
        Proposal storage p = _proposals[id];
        p.e1 = FHE.fromExternal(encCapDay, capDayProof);
        p.e2 = FHE.fromExternal(encCapWindow, capWindowProof);
        FHE.allowThis(p.e1);
        FHE.allowThis(p.e2);
    }

    function proposeHolds(uint64 holdNew_, uint64 holdSeasoned_, uint64 seasoning_)
        external
        onlyGuardian
        returns (uint256 id)
    {
        _checkHolds(holdNew_, holdSeasoned_, seasoning_);
        id = _newProposal(Action.SetHolds);
        Proposal storage p = _proposals[id];
        p.n1 = holdNew_;
        p.n2 = holdSeasoned_;
        p.n3 = seasoning_;
    }

    /// @notice Only the owner knows the new passphrase, so the owner proposes; guardians approve.
    function proposeCredential(externalEuint256 encVerifier, bytes calldata proof)
        external
        onlyOwner
        returns (uint256 id)
    {
        id = _newProposal(Action.RotateCredential);
        Proposal storage p = _proposals[id];
        p.ev = FHE.fromExternal(encVerifier, proof);
        FHE.allowThis(p.ev);
    }

    function proposeOwner(address newOwner) external onlyGuardian returns (uint256 id) {
        if (newOwner == address(0) || isGuardian(newOwner)) revert BadProposal();
        id = _newProposal(Action.RotateOwner);
        _proposals[id].addr = newOwner;
    }

    function proposeRecovery(address newRecovery) external onlyGuardian returns (uint256 id) {
        if (newRecovery == address(0) || newRecovery == address(this)) revert BadProposal();
        id = _newProposal(Action.SetRecovery);
        _proposals[id].addr = newRecovery;
    }

    function proposeGuardian(uint64 index, address newGuardian) external onlyGuardian returns (uint256 id) {
        if (index >= 3 || newGuardian == address(0) || newGuardian == owner || isGuardian(newGuardian)) {
            revert BadProposal();
        }
        id = _newProposal(Action.ReplaceGuardian);
        _proposals[id].n1 = index;
        _proposals[id].addr = newGuardian;
    }

    /// @notice index < count: replace (or remove with address 0); index == count: add.
    function proposeContact(uint64 index, address contact) external onlyGuardian returns (uint256 id) {
        uint256 count = _contacts.length;
        bool adding = index == count;
        if (index > count || (adding && (count == MAX_CONTACTS || contact == address(0)))) revert BadProposal();
        if (contact != address(0) && (contact == owner || isContact(contact))) revert BadProposal();
        id = _newProposal(Action.ChangeContact);
        _proposals[id].n1 = index;
        _proposals[id].addr = contact;
    }

    /// @notice Owner fallback when guardians are unreachable: the alarm resets after 7 days
    /// unless a guardian vetoes. Public on purpose; it only runs long after an incident.
    function proposeOwnerResetLatch() external onlyOwner returns (uint256 id) {
        id = _newProposal(Action.OwnerResetLatch);
        _proposals[id].ownerTrack = true;
        _proposals[id].base = uint64(block.timestamp);
    }

    /// @notice Owner fallback for lost guardians: 14 days with one guardian's approval, 30 days alone.
    function proposeGuardianByOwner(uint64 index, address newGuardian) external onlyOwner returns (uint256 id) {
        if (index >= 3 || newGuardian == address(0) || newGuardian == owner || isGuardian(newGuardian)) {
            revert BadProposal();
        }
        id = _newProposal(Action.ReplaceGuardian);
        Proposal storage p = _proposals[id];
        p.n1 = index;
        p.addr = newGuardian;
        p.ownerTrack = true;
        p.base = uint64(block.timestamp);
    }

    /// @notice Any guardian can veto an owner fallback once: the delay restarts from now.
    /// A second veto by the same guardian is refused, so recovery can be slowed, never blocked.
    function veto(uint256 id) external onlyGuardian {
        Proposal storage p = _live(id);
        if (!p.ownerTrack || approvedBy[id][msg.sender]) revert BadProposal();
        if (vetoedBy[id][msg.sender]) revert AlreadyVetoed();
        vetoedBy[id][msg.sender] = true;
        p.base = uint64(block.timestamp);
        emit Vetoed(id, msg.sender);
    }

    function approve(uint256 id) external onlyGuardian {
        Proposal storage p = _live(id);
        if (approvedBy[id][msg.sender]) revert AlreadyApproved();
        _approve(id, p);
    }

    /// @notice Anyone can execute once two guardians approved and any delay has passed.
    function execute(uint256 id) external {
        Proposal storage p = _live(id);
        if (!_isReady(p)) revert NotReady();
        p.executed = true;
        Action a = p.action;
        if (a == Action.CancelPending) _cancelPending();
        else if (a == Action.Sweep) _sweep();
        else if (a == Action.ResetLatch) _resetLatch();
        else if (a == Action.SetCaps) _setCaps(p.e1, p.e2);
        else if (a == Action.SetHolds) {
            holdNew = p.n1;
            holdSeasoned = p.n2;
            seasoning = p.n3;
        } else if (a == Action.RotateCredential) {
            _verifier = p.ev;
            FHE.allowThis(_verifier);
        } else if (a == Action.RotateOwner) _setOwner(p.addr);
        else if (a == Action.SetRecovery) recovery = p.addr;
        else if (a == Action.ChangeContact) _changeContact(p.n1, p.addr);
        else if (a == Action.OwnerResetLatch) _resetLatch();
        else {
            _guardians[p.n1] = p.addr;
            guardianEpoch++;
        }
        emit Executed(id, a);
    }

    function _newProposal(Action action) private returns (uint256 id) {
        id = _proposals.length;
        Proposal storage p = _proposals.push();
        p.action = action;
        p.epoch = guardianEpoch;
        emit Proposed(id, action, msg.sender);
        if (isGuardian(msg.sender)) _approve(id, p);
    }

    function _live(uint256 id) private view returns (Proposal storage p) {
        if (id >= _proposals.length) revert BadProposal();
        p = _proposals[id];
        if (p.executed) revert AlreadyExecuted();
        if (p.epoch != guardianEpoch) revert StaleProposal();
    }

    function _approve(uint256 id, Proposal storage p) private {
        approvedBy[id][msg.sender] = true;
        p.approvals++;
        emit Approved(id, msg.sender);
        if (p.approvals == 2) {
            bool immediate = p.action == Action.CancelPending ||
                p.action == Action.Sweep ||
                p.action == Action.ResetLatch ||
                p.action == Action.OwnerResetLatch;
            p.readyAt = uint64(block.timestamp) + (immediate ? 0 : GOVERNANCE_DELAY);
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

    /// @dev A removed contact keeps access to past views only, which are zero outside duress.
    function _changeContact(uint64 index, address contact) private {
        if (index == _contacts.length) {
            _contacts.push(contact);
        } else if (contact == address(0)) {
            _contacts[index] = _contacts[_contacts.length - 1];
            _contacts.pop();
        } else {
            _contacts[index] = contact;
        }
    }

    /// @dev Typo cancel: the payout never left, so it returns to available funds and its
    /// reservation is removed only if the bucket still holds that day (invariant C).
    function _cancelPending() private {
        if (!hasPending) revert NothingPending();
        _removeFromBucket(pendingDay, _pending);
        address to = pendingTo;
        _pending = FHE.asEuint64(0);
        FHE.allowThis(_pending);
        hasPending = false;
        pendingTo = address(0);
        releaseAt = 0;
        pendingDay = 0;
        emit Cancelled(to);
    }

    /// @dev Moves exactly balance minus pending to the committed recovery address (invariant D).
    function _sweep() private {
        euint64 sweepable = FHE.sub(token.confidentialBalanceOf(address(this)), _pending);
        FHE.allowTransient(sweepable, address(token));
        euint64 sent = token.confidentialTransfer(recovery, sweepable);
        FHE.allow(sent, recovery);
        emit Swept(recovery);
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
        _grantAlertViews();
    }

    /// @dev New ceilings apply to later requests; a pending payout can only be clamped down at release.
    function _setCaps(euint64 capDay, euint64 capWindow) private {
        _capDay = capDay;
        _capWindow = capWindow;
        FHE.allowThis(_capDay);
        FHE.allowThis(_capWindow);
        FHE.allow(_capDay, owner);
        FHE.allow(_capWindow, owner);
    }

    function _setOwner(address newOwner) private {
        owner = newOwner;
        FHE.allow(_capDay, newOwner);
        FHE.allow(_capWindow, newOwner);
        FHE.allow(_pending, newOwner);
    }

    function isGuardian(address account) public view returns (bool) {
        for (uint256 i = 0; i < _guardians.length; i++) {
            if (_guardians[i] == account) return true;
        }
        return false;
    }

    function proposalCount() external view returns (uint256) {
        return _proposals.length;
    }

    function proposalInfo(uint256 id)
        external
        view
        returns (Action action, uint64 epoch, uint64 readyAt, uint8 approvals, bool executed, address addr)
    {
        Proposal storage p = _proposals[id];
        return (p.action, p.epoch, p.readyAt, p.approvals, p.executed, p.addr);
    }

    /// @notice Ciphertext handles only; decrypting needs an ACL grant.
    function latchHandle() external view returns (ebool) {
        return _latch;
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

    function isContact(address account) public view returns (bool) {
        for (uint256 i = 0; i < _contacts.length; i++) {
            if (_contacts[i] == account) return true;
        }
        return false;
    }

    /// @notice Alert view handles for the contacts' watcher: 4 note words, first and latest location.
    function alertHandles() external view returns (euint256[4] memory note, euint64 firstLoc, euint64 latestLoc) {
        return (_noteView, _firstLoc, _latestLoc);
    }
}
