// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, euint256, externalEuint64, externalEuint256} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @notice The two ERC-7984 calls the vault needs.
interface IConfidentialToken {
    function confidentialBalanceOf(address account) external view returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}

/// @title Bluff vault, v0 core
/// @notice The credential decides only whether the alarm is raised; it never changes the payout.
/// v0 scope: setup, request, hold, release, latch. Limits, recovery and alert views come next.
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

    /// @notice One-time setup: stores the encrypted credential verifier.
    function setup(externalEuint256 encVerifier, bytes calldata proof) external onlyOwner {
        if (isSetup) revert AlreadySetup();
        _verifier = FHE.fromExternal(encVerifier, proof);
        FHE.allowThis(_verifier);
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
        _reservePayout(encAmount, amountProof);
        _schedule(to);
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

    /// @dev The payout never reads the credential.
    function _reservePayout(externalEuint64 encAmount, bytes calldata amountProof) private {
        euint64 amount = FHE.fromExternal(encAmount, amountProof);
        _pending = FHE.min(amount, token.confidentialBalanceOf(address(this)));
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

    /// @notice Anyone can release once the hold is over.
    function release() external {
        if (!hasPending) revert NothingPending();
        if (block.timestamp < releaseAt) revert TooEarly();

        address to = pendingTo;
        euint64 amount = _pending;
        FHE.allowTransient(amount, address(token));
        euint64 sent = token.confidentialTransfer(to, amount);
        FHE.allow(sent, to);

        _pending = FHE.asEuint64(0);
        FHE.allowThis(_pending);
        hasPending = false;
        pendingTo = address(0);
        releaseAt = 0;
        emit Released(to);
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
