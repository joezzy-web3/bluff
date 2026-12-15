// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, euint256, externalEuint64, externalEuint256} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @notice The two ERC-7984 calls the vault needs.
interface IConfidentialToken {
    function confidentialBalanceOf(address account) external view returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}

/// @title Bluff vault, v0.2
/// @notice The credential decides only whether the alarm is raised; it never changes the payout.
/// v0.2 scope: setup, request, hold, release, latch, daily and rolling ceilings. Recovery and alerts come next.
contract BluffVault is ZamaBscConfig {
    uint64 public constant HOLD_NEW = 48 hours;
    uint64 public constant HOLD_SEASONED = 6 hours;
    uint64 public constant SEASONING = 7 days;

    IConfidentialToken public immutable token;
    address public immutable owner;
    address[] private _guardians;

    euint256 private _verifier; // contract-only: no account is ever granted access
    ebool private _latch; // guardians only: the owner never gets access
    euint64 private _pending;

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

    bool public isSetup;
    bool public hasPending;
    address public pendingTo;
    uint64 public releaseAt;
    mapping(address => uint64) public firstSeen;

    event Requested(address indexed to, uint64 releaseAt);
    event Released(address indexed to);

    error NotOwner();
    error NotSetup();
    error AlreadySetup();
    error PendingExists();
    error NothingPending();
    error TooEarly();
    error BadRecipient();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address token_, address owner_, address[] memory guardians_) {
        token = IConfidentialToken(token_);
        owner = owner_;
        _guardians = guardians_;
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
        isSetup = true;
    }

    /// @notice Same operations on both paths: the credential only feeds the latch.
    function request(
        address to,
        externalEuint64 encAmount,
        bytes calldata amountProof,
        externalEuint256 encSecret,
        bytes calldata secretProof
    ) external onlyOwner {
        if (!isSetup) revert NotSetup();
        if (hasPending) revert PendingExists();
        if (to == address(0) || to == address(this)) revert BadRecipient();

        _updateAlarm(encSecret, secretProof);
        _schedule(to);
        _reservePayout(encAmount, amountProof);
        emit Requested(to, releaseAt);
    }

    /// @dev The only place the credential is used: it feeds the latch, nothing else.
    function _updateAlarm(externalEuint256 encSecret, bytes calldata secretProof) private {
        ebool isReal = FHE.eq(FHE.fromExternal(encSecret, secretProof), _verifier);
        _latch = FHE.or(_latch, FHE.not(isReal));
        FHE.allowThis(_latch);
        for (uint256 i = 0; i < _guardians.length; i++) {
            FHE.allow(_latch, _guardians[i]);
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
        bool seasoned = seen != 0 && nowTs - seen >= SEASONING;
        if (seen == 0) firstSeen[to] = nowTs;
        releaseAt = nowTs + (seasoned ? HOLD_SEASONED : HOLD_NEW);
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
}
