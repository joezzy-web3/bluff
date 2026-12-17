// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Test double for Zama's wrapper registry: answers isConfidentialTokenValid from a set.
contract MockWrapperRegistry {
    mapping(address => bool) public valid;

    function setValid(address token, bool ok) external {
        valid[token] = ok;
    }

    function isConfidentialTokenValid(address token) external view returns (bool) {
        return valid[token];
    }
}
