import type { PublicClient } from "viem";

import { VAULT_ABI } from "@/lib/vault";

export const CANCEL = 0;

export type StopState = {
  guardians: `0x${string}`[];
  /** The live cancel for the current transfer, if one is open. */
  open?: { id: bigint; approved: boolean[] };
};

/**
 * Finds the cancel proposal that belongs to the pending transfer. A proposal made for an earlier
 * transfer is stale; we check by simulating an approval from a guardian who hasn't approved yet.
 * Shared by the guardian page and Bluff AI.
 */
export async function readStopState(pc: PublicClient, vault: `0x${string}`): Promise<StopState> {
  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    pc.readContract({ address: vault, abi: VAULT_ABI, functionName, args } as never) as Promise<T>;
  const guardians = await read<`0x${string}`[]>("guardians");
  const count = await read<bigint>("proposalCount");
  const now = BigInt(Math.floor(Date.now() / 1000));
  for (let id = count - 1n; id >= 0n && id >= count - 6n; id--) {
    const [action, , , approvals, executed] = await read<[number, bigint, bigint, number, boolean, string]>("proposalInfo", [id]);
    if (action !== CANCEL || executed || approvals === 0) continue;
    const [, expiresAt] = await read<[bigint, bigint, number, boolean]>("proposalTimes", [id]);
    if (expiresAt <= now) continue;
    const approved = await Promise.all(guardians.map((g) => read<boolean>("approvedBy", [id, g])));
    const tester = guardians.find((_, i) => !approved[i]);
    if (!tester) continue;
    try {
      await pc.simulateContract({ address: vault, abi: VAULT_ABI, functionName: "approve", args: [id], account: tester });
    } catch {
      continue; // stale: made for an earlier transfer
    }
    return { guardians, open: { id, approved } };
  }
  return { guardians };
}

/** True until the first send or balance look. Nobody has a right to the alarm before that, and it can't be on. */
export async function untouched(pc: PublicClient, vault: `0x${string}`): Promise<boolean> {
  const read = (functionName: "lookCount" | "requestCount") =>
    pc.readContract({ address: vault, abi: VAULT_ABI, functionName });
  const [looks, requests] = await Promise.all([read("lookCount").catch(() => undefined), read("requestCount")]);
  return looks === 0n && requests === 1n; // requestCount starts at 1; older vaults have no lookCount
}
