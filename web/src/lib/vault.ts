import { parseAbi } from "viem";
import { bscTestnet } from "viem/chains";

import contracts from "@/data/contracts.json";

export const CHAIN = bscTestnet;

/** The testnet vault. Override with NEXT_PUBLIC_VAULT for your own deployment. */
export const VAULT = (process.env.NEXT_PUBLIC_VAULT ?? "0x8F7d542a0bA643f065078726DAee66b019640c49") as `0x${string}`;

/** BSC testnet refuses tips under 0.1 gwei; wallets sometimes estimate lower. An account must hold gas
 * times the ceiling before it can send, so the ceiling stays low too. */
export const FEES = { maxPriorityFeePerGas: 110_000_000n, maxFeePerGas: 500_000_000n } as const;

export const VAULT_ABI = parseAbi([
  "function owner() view returns (address)",
  "function isSetup() view returns (bool)", // vaults from before v0.7 only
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
  "function peek(bytes32 encSecret, bytes secretProof, bytes32 encLocation, bytes locationProof, address reader)",
  "function lookCount() view returns (uint64)",
  "function requestCount() view returns (uint64)",
  "function looksLeft() view returns (uint8)",
  "function createdAt() view returns (uint64)",
  "function proposedCaps(uint256 id) view returns (bytes32 capDay, bytes32 capWindow)",
  "function pendingForcedHandle() view returns (bytes32)",
  "function openCancel() view returns (uint256 id, bool open)",
  "function vetoedBy(uint256, address) view returns (bool)",
  "function veto(uint256 id)",
  "event Cancelled(address indexed to)",
  "event Swept(address indexed to)",
  "function recovery() view returns (address)",
  "event Peeked(bytes32 shown)",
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
  "error TooManyLooks()",
  "error ReplayedInput()",
  "error NothingPending()",
  "error TooEarly()",
]);

export const DECIMALS = 6;

/** The ERC-7984 wrapper (cUSDC). */
export const TOKEN_ABI = parseAbi([
  "function confidentialBalanceOf(address) view returns (bytes32)",
]);
export const REGISTRY_ABI = parseAbi(["function isConfidentialTokenValid(address) view returns (bool)"]);

/** Zama's official cUSDC wrapper on BSC testnet and the registry that lists it. */
export const TOKEN = "0xbD875FBC6048461f703691793049Da082CeF9e78" as const;
export const REGISTRY = "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43" as const;
/** Written by `npm run export:web` after a deploy. The factory makes and sets up each vault in one call. */
export const FACTORY = (process.env.NEXT_PUBLIC_FACTORY ?? contracts.factory) as `0x${string}`;
/** Testnet only: mints test USDC and wraps it into a vault with one signature. */
export const TEST_FUNDS = (process.env.NEXT_PUBLIC_TEST_FUNDS ?? contracts.testFunds) as `0x${string}`;
export const TEST_FUNDS_ABI = parseAbi(["function add(address wrapper, address to, uint256 amount)"]);
