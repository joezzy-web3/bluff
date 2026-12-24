// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @notice Test-only stand-in for an ERC-7984 confidential token.
/// Same silent-zero rule as OpenZeppelin's ERC7984: an over-balance transfer moves 0.
contract MockConfidentialToken is ZamaBscConfig {
    mapping(address => euint64) private _balances;

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    function mint(address to, uint64 amount) external {
        _credit(to, FHE.asEuint64(amount));
    }

    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred) {
        require(FHE.isSenderAllowed(amount), "no access to amount");
        ebool ok = FHE.le(amount, _balances[msg.sender]);
        transferred = FHE.select(ok, amount, FHE.asEuint64(0));
        euint64 newFrom = FHE.sub(_balances[msg.sender], transferred);
        _balances[msg.sender] = newFrom;
        FHE.allowThis(newFrom);
        FHE.allow(newFrom, msg.sender);
        _credit(to, transferred);
        FHE.allow(transferred, msg.sender);
    }

    function _credit(address to, euint64 amount) internal {
        euint64 newTo = FHE.add(_balances[to], amount);
        _balances[to] = newTo;
        FHE.allowThis(newTo);
        FHE.allow(newTo, to);
        FHE.allowThis(amount);
        FHE.allow(amount, to);
    }
}
