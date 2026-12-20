// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BluffVault} from "./BluffVault.sol";

/// @title BluffFactory
/// @notice Makes Bluff vaults with one small call, so any wallet can sign it, email wallets
/// included. A direct deploy carries the vault's whole init code (~22.6 KB), which some
/// embedded wallets cannot show. The vault itself is unchanged.
/// @dev Two rules hold for every vault made here: its owner is the caller, so nobody can make a
/// vault in someone else's name; and its token is checked against the registry fixed at deploy.
contract BluffFactory {
    /// @notice Zama's Confidential Token Wrappers Registry. Zero only on a local dev chain.
    address public immutable registry;

    /// @notice One per vault, so a device can find its owner's vaults later.
    event VaultCreated(address indexed owner, address indexed vault);

    constructor(address registry_) {
        registry = registry_;
    }

    /// @notice Creates a vault owned by the caller. Every check of the vault's own constructor
    /// still applies (distinct roles, hold ranges, a registered token).
    function create(
        address token,
        address[] calldata guardians,
        address recovery,
        uint64 holdNew,
        uint64 holdSeasoned,
        uint64 seasoning,
        address[] calldata contacts
    ) external returns (address vault) {
        vault = address(
            new BluffVault(token, msg.sender, guardians, recovery, holdNew, holdSeasoned, seasoning, contacts, registry)
        );
        emit VaultCreated(msg.sender, vault);
    }
}
