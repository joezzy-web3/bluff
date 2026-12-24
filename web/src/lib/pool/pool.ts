import { encodeAbiParameters, keccak256, parseAbi, type PublicClient } from "viem";

import contracts from "@/data/contracts.json";
import { isClone } from "@/lib/clone";
import { getFhevm } from "@/lib/fhe";
import { CHAIN, FEES } from "@/lib/vault";

// The funding pool: money goes in publicly, and nobody can tell which wallet it came out in.
export const POOL = (process.env.NEXT_PUBLIC_POOL ?? contracts.pool) as `0x${string}`;
const POOL_FUNDS = (process.env.NEXT_PUBLIC_POOL_FUNDS ?? contracts.testPoolFunds) as `0x${string}`;
export const poolOn = !/^0x0+$/u.test(POOL) && !/^0x0+$/u.test(POOL_FUNDS);

/** Everyone pays one of the same three amounts, so deposits look alike. */
export const POOL_AMOUNTS = [100, 500, 1000] as const;

export const POOL_ABI = parseAbi([
  "function collect(address vault)",
  "function nextFor(address vault) view returns (uint256 from, uint256 to)",
  "function note(uint256 id) view returns (address from, uint64 at, uint8 size, bytes32 key)",
  "error NothingNew()",
]);
const FUNDS_ABI = parseAbi(["function deposit(address pool, uint8 size, bytes32 encKey, bytes proof) returns (uint256)"]);

/** Names the wallet, and only counts for this depositor: the contract's noteKey. */
export const noteKey = (from: `0x${string}`, vault: `0x${string}`) =>
  BigInt(keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "address" }], [POOL, from, vault])));

/** A collect passes up to 16 notes; this leaves room for all of them. */
export const collectGas = (notes: number) => 1_200_000n + 260_000n * BigInt(notes);

type Wallet = { writeContract: (args: never) => Promise<`0x${string}`> };

/** Pays test money into the pool for a wallet nobody can see. One signature. */
export async function payIn(
  { pc, wallet, from, vault, size }: { pc: PublicClient; wallet: Wallet; from: `0x${string}`; vault: `0x${string}`; size: number },
  progress: (text: string) => void,
) {
  progress("Checking");
  // A deposit can't be taken back, so the receiver has to be a wallet that exists and can collect it.
  if (!(await isClone(pc, vault))) throw new Error("That isn't a Bluff wallet. Nothing was paid.");
  progress("Sealing");
  const fhevm = await getFhevm(pc);
  const enc = await fhevm.encryptValues({
    values: [{ type: "euint256", value: noteKey(from, vault) }],
    contractAddress: POOL,
    userAddress: POOL_FUNDS, // the helper is the one that hands it to the pool
  });
  progress("Confirm in your wallet");
  const hash = await wallet.writeContract({
    address: POOL_FUNDS,
    abi: FUNDS_ABI,
    functionName: "deposit",
    args: [POOL, size, enc.encryptedValues[0], enc.inputProof],
    account: from,
    chain: CHAIN,
    ...FEES,
  } as never);
  progress("Paying in");
  const receipt = await pc.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("Didn't go through. Try again.");
}

/** True when a deposit has waited over an hour, so the helper must be down and the owner may collect alone.
 * Not sooner: a collect from the owner right after a deposit would say whose it was. */
export async function overdue(pc: PublicClient, vault: `0x${string}`): Promise<boolean> {
  const [from, to] = await pc.readContract({ address: POOL, abi: POOL_ABI, functionName: "nextFor", args: [vault] });
  if (from === to) return false;
  const [, at] = await pc.readContract({ address: POOL, abi: POOL_ABI, functionName: "note", args: [from] });
  return Date.now() / 1000 - Number(at) > 3600;
}

/** Lets the helper collect for this wallet along with all the others. Said on opening it, not on paying in. */
export function joinPool(vault: string) {
  if (!poolOn) return;
  void fetch("/api/pool/join", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ vault }),
  }).catch(() => undefined);
}
