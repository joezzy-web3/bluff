import { bscTestnet as fheBscTestnet, sepolia } from "@fhevm/sdk/chains";
import { createFhevmClient, hasFhevmRuntimeConfig, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import { createPublicClient, http, keccak256, type PublicClient, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import record from "@/data/record.json";
import { unpackNote } from "@/lib/credential";
import { userDecrypt } from "@/lib/fhe";
import { footprint, type Footprint, type ProofRecord, tally } from "@/lib/footprint";
import { sepoliaClient } from "@/lib/sepolia";
import { CHAIN, VAULT_ABI } from "@/lib/vault";

/** Written by `npm run record`. The Verify page and its links appear once it holds a pair. */
export const RECORD = record as unknown as ProofRecord;
export const PAIRS = RECORD.pairs.length;
export const COUNT = tally(RECORD.pairs);

// The alert contact of the two demo vaults. This key is public on purpose, so anyone can open the
// alarm here. A contact can only read: it can't stop, approve or move anything.
const viewer = privateKeyToAccount(keccak256(toHex("bluff public demo viewer")));

const RPC = process.env.NEXT_PUBLIC_BSC_RPC_URL ?? "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const chain = createPublicClient({ chain: CHAIN, transport: http(RPC, { retryCount: 2 }) }) as PublicClient;

/** Reads one send from the chain, right now. */
export async function readSend(hash: `0x${string}`): Promise<Footprint> {
  const [tx, receipt] = await Promise.all([chain.getTransaction({ hash }), chain.getTransactionReceipt({ hash })]);
  return footprint(tx, receipt);
}

let fhevm: ReturnType<typeof createFhevmClient> | undefined;
/** Decrypting needs no FHE public key, so this page skips that large download. */
async function decryptor() {
  if (!fhevm) {
    if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({ singleThread: true });
    fhevm = createFhevmClient({
      publicClient: chain,
      chain: fheBscTestnet,
      options: { keyVerification: { chain: sepolia, client: sepoliaClient } },
    });
  }
  await fhevm.ready;
  return fhevm;
}

export type Alarm = { raised: boolean; note?: string };

const opened = new Map<"real" | "fake", Promise<Alarm>>();

/**
 * Opens a demo vault's alarm in this tab, once per visit: the page starts it early, and later calls
 * share the same result. A failed try is forgotten, so the next call starts over.
 */
export function openAlarm(kind: "real" | "fake"): Promise<Alarm> {
  let alarm = opened.get(kind);
  if (!alarm) {
    alarm = decryptAlarm(kind).catch((e: unknown) => {
      opened.delete(kind);
      throw e;
    });
    opened.set(kind, alarm);
  }
  return alarm;
}

/** Decrypts a demo vault's alarm the way its alert contact would. */
async function decryptAlarm(kind: "real" | "fake"): Promise<Alarm> {
  const vault = RECORD.vaults[kind]!;
  const [client, latch, [note]] = await Promise.all([
    decryptor(),
    chain.readContract({ address: vault, abi: VAULT_ABI, functionName: "latchHandle" }),
    chain.readContract({ address: vault, abi: VAULT_ABI, functionName: "alertHandles" }),
  ]);
  const signer = { account: { address: viewer.address }, signTypedData: (d: never) => viewer.signTypedData(d) };
  const values = await userDecrypt(client, [latch, ...note], vault, signer);
  if (values[0] !== true) return { raised: false };
  return { raised: true, note: unpackNote(values.slice(1).map((v) => BigInt(v as bigint))) || undefined };
}
