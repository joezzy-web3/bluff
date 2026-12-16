import { parseAbi } from "viem";
import { bscTestnet } from "viem/chains";

export const CHAIN = bscTestnet;

/** The testnet vault. Override with NEXT_PUBLIC_VAULT for your own deployment. */
export const VAULT = (process.env.NEXT_PUBLIC_VAULT ?? "0x1569177c6BE7815AFA204e5760C91eE603643F34") as `0x${string}`;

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
