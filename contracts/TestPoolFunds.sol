// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {externalEuint256} from "@fhevm/solidity/lib/FHE.sol";

import {BluffPool} from "./BluffPool.sol";

interface IMintable {
    function mint(address to, uint256 amount) external;
    function approve(address spender, uint256 amount) external returns (bool);
}

/// @title TestPoolFunds
/// @notice Testnet only: pays free test money into the pool with one signature instead of three (mint,
/// approve, deposit). Encrypt the key for the pool with this contract as the sender. It holds nothing
/// between calls and has no owner.
contract TestPoolFunds {
    function deposit(BluffPool pool, uint8 size, externalEuint256 encKey, bytes calldata proof) external returns (uint256) {
        IMintable usdc = IMintable(address(pool.underlying()));
        uint256 amount = size > 2 ? 0 : pool.amounts()[size] * 10 ** pool.token().decimals();
        usdc.mint(address(this), amount);
        usdc.approve(address(pool), amount);
        return pool.deposit(size, msg.sender, encKey, proof);
    }
}
