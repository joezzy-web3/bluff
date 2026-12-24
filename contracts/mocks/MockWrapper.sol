// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Test-only: a token anyone can mint, like Zama's test USDC.
contract MockUSDC is ERC20("USD Coin (test)", "USDC") {
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Test-only stand-in for the wrapper's deposit side: takes the token, credits `to`.
contract MockWrapper {
    MockUSDC public immutable underlying = new MockUSDC();
    mapping(address => uint256) public wrapped;

    function wrap(address to, uint256 amount) external {
        underlying.transferFrom(msg.sender, address(this), amount);
        wrapped[to] += amount;
    }
}
