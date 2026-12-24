// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, ebool, euint64, euint256, externalEuint256} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IPoolToken {
    function underlying() external view returns (address);
    function decimals() external view returns (uint8);
    function wrap(address to, uint256 amount) external;
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}

interface IPoolRegistry {
    function isConfidentialTokenValid(address confidentialToken) external view returns (bool);
}

interface IPoolVault {
    function createdAt() external view returns (uint64);
}

interface IDecimals {
    function decimals() external view returns (uint8);
}

/// @title BluffPool
/// @notice Fills Bluff vaults without showing how much went into which one. Everyone pays the same few
/// round amounts into one pool, with the receiving vault encrypted. A collect compares the next notes
/// with a vault under encryption and sends it whatever is its own. From outside, a collect that brings
/// 1,000 and one that brings nothing look the same, and anyone can run one for any vault, any time.
///
/// Every vault passes every note exactly once, in order, so a note can't be paid twice and nothing about
/// it has to be rewritten. There is no owner, no fee and no way to pause it or take money out of it.
/// @dev The idea of matching notes to an encrypted receiver comes from Raycash's AsyncWrapper, described
/// on Zama's blog. The per-vault cursor and the depositor-bound key are Bluff's.
contract BluffPool is ZamaBscConfig {
    using SafeERC20 for IERC20;

    uint256 public constant BATCH = 16; // the most notes one collect passes

    struct Note {
        address from; // who paid it in: public, like every deposit
        uint64 at;
        uint8 size; // which of the three amounts
        euint256 key; // noteKey(from, vault), encrypted: only a match says which vault
    }

    IPoolToken public immutable token;
    IERC20 public immutable underlying;
    uint256 private immutable _unit;
    euint64[3] private _sizes; // the three amounts, encrypted once
    euint64 private _nothing;

    Note[] private _notes;
    mapping(address vault => uint256) private _passed; // index of the next note, plus one; zero before the first collect

    event Deposited(uint256 indexed id, address indexed from, uint256 amount);
    /// @dev Says how far a vault has got, never whether anything was its own.
    event Collected(address indexed vault, uint256 upTo);

    error UnregisteredToken();
    error BadAmount();
    error NothingNew();

    /// @param registry Zama's Confidential Token Wrappers Registry. Zero only on a local dev chain.
    constructor(IPoolToken token_, address registry) {
        if (registry == address(0)) {
            if (block.chainid != 31337) revert UnregisteredToken();
        } else if (!IPoolRegistry(registry).isConfidentialTokenValid(address(token_))) {
            revert UnregisteredToken();
        }
        token = token_;
        underlying = IERC20(token_.underlying());
        uint8 decimals = token_.decimals();
        if (IDecimals(address(underlying)).decimals() != decimals) revert UnregisteredToken(); // 1 for 1 only
        _unit = 10 ** decimals;
        for (uint256 i = 0; i < 3; i++) {
            _sizes[i] = FHE.asEuint64(uint64(amounts()[i] * _unit));
            FHE.allowThis(_sizes[i]);
        }
        _nothing = FHE.asEuint64(0);
        FHE.allowThis(_nothing);
    }

    /// @notice The amounts a deposit can have, in whole tokens. Few and round, so deposits look alike.
    function amounts() public pure returns (uint256[3] memory) {
        return [uint256(100), 500, 1000];
    }

    /// @notice What a depositor encrypts: it names the vault, and only counts for this depositor. A copied
    /// ciphertext in somebody else's deposit matches no vault, so it can't be used to test a guess.
    function noteKey(address from, address vault) public view returns (uint256) {
        return uint256(keccak256(abi.encode(address(this), from, vault)));
    }

    /// @notice Pays one of the three amounts in for a vault nobody can see. `size` is 0, 1 or 2. The caller
    /// pays; `from` is who the key was made for.
    function deposit(uint8 size, address from, externalEuint256 encKey, bytes calldata proof) external returns (uint256 id) {
        if (size > 2) revert BadAmount();
        uint256 amount = amounts()[size] * _unit;
        euint256 key = FHE.fromExternal(encKey, proof);
        FHE.allowThis(key);
        id = _notes.length;
        _notes.push(Note({from: from, at: uint64(block.timestamp), size: size, key: key}));
        emit Deposited(id, from, amount);
        underlying.safeTransferFrom(msg.sender, address(this), amount);
        underlying.forceApprove(address(token), amount);
        token.wrap(address(this), amount);
    }

    /// @notice Passes the next notes for `vault` and sends it the sum of its own, which may be zero. Anyone
    /// can call this for any vault, and the more often that happens for no reason, the less it says.
    function collect(address vault) external {
        (uint256 from, uint256 to) = nextFor(vault);
        if (from == to) revert NothingNew();
        _passed[vault] = to + 1;
        euint64 sum = _nothing;
        for (uint256 i = from; i < to; i++) {
            Note storage n = _notes[i];
            ebool mine = FHE.eq(n.key, noteKey(n.from, vault));
            sum = FHE.add(sum, FHE.select(mine, _sizes[n.size], _nothing));
        }
        emit Collected(vault, to);
        FHE.allowTransient(sum, address(token));
        token.confidentialTransfer(vault, sum);
    }

    /// @notice The notes the next collect for `vault` passes: `from` up to, not including, `to`. The first
    /// one starts at the first note paid in since the vault was made, because no earlier one can be its own.
    function nextFor(address vault) public view returns (uint256 from, uint256 to) {
        uint256 passed = _passed[vault];
        from = passed == 0 ? _firstSince(IPoolVault(vault).createdAt()) : passed - 1;
        to = from + BATCH;
        if (to > _notes.length) to = _notes.length;
    }

    function noteCount() external view returns (uint256) {
        return _notes.length;
    }

    function note(uint256 id) external view returns (address from, uint64 at, uint8 size, euint256 key) {
        Note storage n = _notes[id];
        return (n.from, n.at, n.size, n.key);
    }

    /// @dev Notes are in time order, so this halves the range until one is left.
    function _firstSince(uint64 time) private view returns (uint256 low) {
        uint256 high = _notes.length;
        while (low < high) {
            uint256 middle = (low + high) / 2;
            if (_notes[middle].at < time) low = middle + 1;
            else high = middle;
        }
    }
}
