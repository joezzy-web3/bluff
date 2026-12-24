// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {BluffVault} from "./BluffVault.sol";

/// @title BluffFactory
/// @notice Makes a Bluff vault and sets it up in one transaction: one signature, and a small one.
/// @dev Every vault is an EIP-1167 clone of one fixed implementation: no owner, no upgrades. Its
/// owner is the caller, and its token is checked against the registry fixed here.
contract BluffFactory {
    /// @notice Zama's Confidential Token Wrappers Registry. Zero only on a local dev chain.
    address public immutable registry;
    /// @notice The code every vault runs. Deployed here, never changed.
    address public immutable implementation;

    /// @notice One per vault, so a device can find its owner's vaults later.
    event VaultCreated(address indexed owner, address indexed vault);

    constructor(address registry_) {
        registry = registry_;
        implementation = address(new BluffVault());
    }

    /// @notice The address `owner` gets for `salt`. The secrets are encrypted for it beforehand, with
    /// this factory as the sender. The owner is part of the address, so a copied transaction makes a
    /// different vault, for which the secrets don't verify.
    function vaultOf(address owner, bytes32 salt) external view returns (address) {
        return Clones.predictDeterministicAddress(implementation, _salt(owner, salt));
    }

    /// @notice Creates and sets up a vault owned by the caller. `c.owner` and `c.registry` are ignored.
    function create(
        BluffVault.Config memory c,
        BluffVault.Sealed calldata s,
        bytes32 salt
    ) external returns (address vault) {
        c.owner = msg.sender;
        c.registry = registry;
        vault = Clones.cloneDeterministic(implementation, _salt(msg.sender, salt));
        BluffVault(vault).initialize(c, s);
        emit VaultCreated(msg.sender, vault);
    }

    function _salt(address owner, bytes32 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(owner, salt));
    }
}
