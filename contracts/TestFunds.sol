// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ITestUSDC {
    function mint(address to, uint256 amount) external;
    function approve(address spender, uint256 amount) external returns (bool);
}

interface IWrapper {
    function underlying() external view returns (address);
    function wrap(address to, uint256 amount) external;
}

/// @title TestFunds
/// @notice Testnet only: puts free test money in a vault with one signature instead of three (mint,
/// approve, wrap). It works because anyone can mint Zama's test USDC. It holds nothing between calls
/// and has no owner.
contract TestFunds {
    function add(address wrapper, address to, uint256 amount) external {
        ITestUSDC usdc = ITestUSDC(IWrapper(wrapper).underlying());
        usdc.mint(address(this), amount);
        usdc.approve(wrapper, amount);
        IWrapper(wrapper).wrap(to, amount);
    }
}
