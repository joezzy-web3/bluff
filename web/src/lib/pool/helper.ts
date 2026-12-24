import "server-only";

import { createWalletClient, formatEther, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { publicClient } from "@/lib/bluffai/chain";
import { bluffAi } from "@/lib/bluffai/config";
import { store } from "@/lib/bluffai/store";
import { CHAIN } from "@/lib/vault";

import { collectGas, POOL, POOL_ABI, poolOn } from "./pool";
import { runRound } from "./round";

const RPC = process.env.NEXT_PUBLIC_BSC_RPC_URL ?? "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
/** Pays the gas for everyone's collects and nothing else: its own key, so it can never use up Bluff AI's. */
const key = process.env.POOL_HELPER_KEY as `0x${string}` | undefined;
const PRICE = { maxPriorityFeePerGas: 110_000_000n, maxFeePerGas: 160_000_000n } as const;

export const helperReady = () =>
  Boolean(poolOn && key && (process.env.NODE_ENV !== "production" || (bluffAi.storeUrl && bluffAi.storeToken)));

/** One round at a time, called by the timer. With no new deposit it only reads. */
export async function collectForAll(): Promise<void> {
  if (!helperReady() || !(await store.lock("pool"))) return;
  try {
    const account = privateKeyToAccount(key!);
    const wallet = createWalletClient({ account, chain: CHAIN, transport: http(RPC) });
    let nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: "pending" });
    let funds = await publicClient.getBalance({ address: account.address });
    const hashes: `0x${string}`[] = [];
    const out = await runRound({
      vaults: () => store.poolVaults(),
      async waiting(vault) {
        const [from, to] = await publicClient.readContract({
          address: POOL,
          abi: POOL_ABI,
          functionName: "nextFor",
          args: [vault as `0x${string}`],
        });
        return Number(to - from);
      },
      async collect(vault, notes) {
        const gas = collectGas(notes);
        funds -= gas * PRICE.maxFeePerGas;
        if (funds < 0n) throw new Error(`LOW GAS: top up ${account.address}`);
        hashes.push(
          await wallet.writeContract({
            address: POOL,
            abi: POOL_ABI,
            functionName: "collect",
            args: [vault as `0x${string}`],
            gas,
            nonce: nonce++,
            ...PRICE,
          }),
        );
      },
      pace: () => store.poolPace(),
      setPace: (pace) => store.setPoolPace(pace),
      now: () => Date.now(),
      random: () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32,
    });
    await Promise.all(hashes.map((hash) => publicClient.waitForTransactionReceipt({ hash, timeout: 30_000 })));
    if (out.sent > 0) console.log(`[pool] ${out.sent} collects, ${out.left} left; ${formatEther(funds)} tBNB of gas`);
  } finally {
    await store.unlock("pool");
  }
}
