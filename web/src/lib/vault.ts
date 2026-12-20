import { parseAbi } from "viem";
import { bscTestnet } from "viem/chains";

export const CHAIN = bscTestnet;

/** The testnet vault. Override with NEXT_PUBLIC_VAULT for your own deployment. */
export const VAULT = (process.env.NEXT_PUBLIC_VAULT ?? "0x8F7d542a0bA643f065078726DAee66b019640c49") as `0x${string}`;

/** BSC testnet refuses tips under 0.1 gwei; wallets sometimes estimate lower. */
export const FEES = { maxPriorityFeePerGas: 200_000_000n, maxFeePerGas: 2_000_000_000n } as const;

export const VAULT_ABI = parseAbi([
  "function owner() view returns (address)",
  "function isSetup() view returns (bool)",
  "function noteSet() view returns (bool)",
  "function hasPending() view returns (bool)",
  "function pendingTo() view returns (address)",
  "function releaseAt() view returns (uint64)",
  "function request(address to, bytes32 encAmount, bytes amountProof, bytes32 encSecret, bytes secretProof, bytes32 encLocation, bytes locationProof)",
  "function release()",
  "function token() view returns (address)",
  "function registry() view returns (address)",
  "function firstSeen(address) view returns (uint64)",
  "function holdNew() view returns (uint64)",
  "function holdSeasoned() view returns (uint64)",
  "function seasoning() view returns (uint64)",
  "function shareBalance()",
  "function isGuardian(address) view returns (bool)",
  "function isContact(address) view returns (bool)",
  "function latchHandle() view returns (bytes32)",
  "function alertHandles() view returns (bytes32[4] note, bytes32 firstLoc, bytes32 latestLoc)",
  "function proposalCount() view returns (uint256)",
  "function proposalInfo(uint256 id) view returns (uint8 action, uint64 epoch, uint64 readyAt, uint8 approvals, bool executed, address addr)",
  "function proposalTimes(uint256 id) view returns (uint64 created, uint64 expiresAt, uint8 vetoes, bool ownerTrack)",
  "function approvedBy(uint256 id, address guardian) view returns (bool)",
  "function guardians() view returns (address[])",
  "error AlreadyExecuted()",
  "function proposeAction(uint8 action) returns (uint256 id)",
  "function approve(uint256 id)",
  "error NotGuardian()",
  "error BadProposal()",
  "error AlreadyApproved()",
  "error StaleProposal()",
  "error ProposalExpired()",
  "error ProposalKilled()",
  "error NotSetup()",
  "error PendingExists()",
  "error BadRecipient()",
  "error ReplayedInput()",
  "error NothingPending()",
  "error TooEarly()",
]);

export const DECIMALS = 6;

/** The ERC-7984 wrapper (cUSDC) and its public test ERC-20 (USDCMock, open mint on testnet). */
export const TOKEN_ABI = parseAbi([
  "function confidentialBalanceOf(address) view returns (bytes32)",
  "function underlying() view returns (address)",
  "function wrap(address to, uint256 amount)",
]);
export const ERC20_ABI = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
export const REGISTRY_ABI = parseAbi(["function isConfidentialTokenValid(address) view returns (bool)"]);

/** Zama's ACL on BSC testnet: who may decrypt which handle. */
export const ACL = "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36" as const;
export const ACL_ABI = parseAbi(["function persistAllowed(bytes32 handle, address account) view returns (bool)"]);

/** Zama's official cUSDC wrapper on BSC testnet and the registry that lists it. */
export const TOKEN = "0xbD875FBC6048461f703691793049Da082CeF9e78" as const;
export const REGISTRY = "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43" as const;
/** BluffFactory on BSC testnet: Create wallet makes each vault through it, with one small call. */
export const FACTORY = (process.env.NEXT_PUBLIC_FACTORY ?? "0xaa7556b042745d81B62ECc1cb5D94c01887f5FD7") as `0x${string}`;
