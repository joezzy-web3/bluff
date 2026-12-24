// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {MockConfidentialToken} from "./MockConfidentialToken.sol";

/// @notice Test-only: a mintable token with six decimals, like Zama's test USDC.
contract MockUSDC6 is ERC20("USD Coin (test)", "USDC") {
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Test-only stand-in for Zama's wrapper: public money in, confidential balance out.
contract MockWrappedToken is MockConfidentialToken {
    MockUSDC6 public immutable underlying = new MockUSDC6();

    function decimals() external pure returns (uint8) {
        return 6;
    }

    function wrap(address to, uint256 amount) external {
        underlying.transferFrom(msg.sender, address(this), amount);
        _credit(to, FHE.asEuint64(uint64(amount)));
    }
}
