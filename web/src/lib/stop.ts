import { BaseError, ContractFunctionRevertedError, type PublicClient } from "viem";

import { VAULT_ABI } from "@/lib/vault";

export const CANCEL = 0;

export type StopState = {
  guardians: `0x${string}`[];
  /** The live cancel for the current transfer, if one is open. */
  open?: { id: bigint; approved: boolean[] };
};

/**
 * Finds the cancel proposal that belongs to the pending transfer. The vault names it; for older vaults
 * we search, and check that it isn't stale by simulating an approval.
 * Shared by the guardian page and Bluff AI.
 */
export async function readStopState(pc: PublicClient, vault: `0x${string}`): Promise<StopState> {
  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    pc.readContract({ address: vault, abi: VAULT_ABI, functionName, args } as never) as Promise<T>;
  const guardians = await read<`0x${string}`[]>("guardians");
  const approvers = (id: bigint) => Promise.all(guardians.map((g) => read<boolean>("approvedBy", [id, g])));
  const live = await read<readonly [bigint, boolean]>("openCancel").catch(() => undefined);
  if (live) return live[1] ? { guardians, open: { id: live[0], approved: await approvers(live[0]) } } : { guardians };

  // Vaults from before v0.7 don't say which cancel is open.
  const count = await read<bigint>("proposalCount");
  const now = BigInt(Math.floor(Date.now() / 1000));
  for (let id = count - 1n; id >= 0n && id >= count - 6n; id--) {
    const [action, , , approvals, executed] = await read<[number, bigint, bigint, number, boolean, string]>("proposalInfo", [id]);
    if (action !== CANCEL || executed || approvals === 0) continue;
    const [, expiresAt] = await read<[bigint, bigint, number, boolean]>("proposalTimes", [id]);
    if (expiresAt <= now) continue;
    const approved = await approvers(id);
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

const REPLACE_GUARDIAN = 8;
export type GuardianChange = { id: bigint; newGuardian: `0x${string}`; vetoes: number };

/**
 * Guardian replacements the owner's key asked for on its own, in proposals `from` up to `to`. If the key
 * was stolen this is how a thief would take over, and two vetoes kill it.
 */
export async function ownerChanges(pc: PublicClient, vault: `0x${string}`, from: bigint, to: bigint): Promise<GuardianChange[]> {
  const read = <T>(functionName: string, args: readonly unknown[]) =>
    pc.readContract({ address: vault, abi: VAULT_ABI, functionName, args } as never) as Promise<T>;
  const ids = Array.from({ length: Number(to - from) }, (_, i) => from + BigInt(i));
  const found = await Promise.all(
    ids.map(async (id) => {
      const [[action, , , , executed, newGuardian], [, , vetoes, ownerTrack]] = await Promise.all([
        read<[number, bigint, bigint, number, boolean, `0x${string}`]>("proposalInfo", [id]),
        read<[bigint, bigint, number, boolean]>("proposalTimes", [id]),
      ]);
      return ownerTrack && action === REPLACE_GUARDIAN && !executed && vetoes < 2 ? { id, newGuardian, vetoes } : undefined;
    }),
  );
  return found.filter((c) => c !== undefined);
}

const SET_CAPS = 3;
export type LimitChange = { id: bigint; approvals: number; mine: boolean };

/** New limits waiting for a second guardian, for `me` to open and approve. */
export async function limitChanges(pc: PublicClient, vault: `0x${string}`, me: `0x${string}`, from: bigint, to: bigint): Promise<LimitChange[]> {
  const read = <T>(functionName: string, args: readonly unknown[]) =>
    pc.readContract({ address: vault, abi: VAULT_ABI, functionName, args } as never) as Promise<T>;
  const ids = Array.from({ length: Number(to - from) }, (_, i) => from + BigInt(i));
  const found = await Promise.all(
    ids.map(async (id) => {
      const [action, , , approvals, executed] = await read<[number, bigint, bigint, number, boolean, string]>("proposalInfo", [id]);
      if (action !== SET_CAPS || executed || approvals >= 2) return undefined;
      const mine = await read<boolean>("approvedBy", [id, me]);
      if (!mine) {
        // Old or replaced ones can't be approved any more.
        const call = { address: vault, abi: VAULT_ABI, functionName: "approve", args: [id], account: me } as const;
        if (!(await pc.simulateContract(call).then(() => true, () => false))) return undefined;
      }
      return { id, approvals, mine };
    }),
  );
  return found.filter((c) => c !== undefined);
}

export const SWEEP = 1;
export type MoveState = {
  recovery: `0x${string}`;
  /** A move that one guardian asked for and a second can still approve. */
  open?: { id: bigint; mine: boolean };
  /** When the newest finished move was asked for, in seconds. */
  movedAt?: number;
};

/**
 * Moving everything but the waiting payment to the recovery address, as guardian `me` sees it. If two
 * guardians asked at the same moment, each is shown the other's, so one more tap always finishes it.
 */
export async function readMoveState(pc: PublicClient, vault: `0x${string}`, me: `0x${string}`): Promise<MoveState> {
  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    pc.readContract({ address: vault, abi: VAULT_ABI, functionName, args } as never) as Promise<T>;
  const [recovery, guardians, count] = await Promise.all([
    read<`0x${string}`>("recovery"),
    read<`0x${string}`[]>("guardians"),
    read<bigint>("proposalCount"),
  ]);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const newest = Array.from({ length: Number(count > 30n ? 30n : count) }, (_, i) => count - 1n - BigInt(i));
  const moves = (
    await Promise.all(
      newest.map(async (id) => {
        const [action, , , , executed] = await read<[number, bigint, bigint, number, boolean, string]>("proposalInfo", [id]);
        if (action !== SWEEP) return undefined;
        const [created, expiresAt] = await read<[bigint, bigint, number, boolean]>("proposalTimes", [id]);
        return { id, executed, created, expired: expiresAt < now };
      }),
    )
  ).filter((m) => m !== undefined);

  const last = moves.find((m) => m.executed);
  let open: MoveState["open"];
  for (const { id, executed, expired } of moves) {
    if (executed || expired || (last && id < last.id)) continue;
    const approved = await Promise.all(guardians.map((g) => read<boolean>("approvedBy", [id, g])));
    const mine = guardians.some((g, i) => approved[i] && g.toLowerCase() === me.toLowerCase());
    if (mine && open) continue;
    // One asked for before a newer payment can't be approved any more.
    const account = mine ? guardians.find((_, i) => !approved[i]) : me;
    const call = { address: vault, abi: VAULT_ABI, functionName: "approve", args: [id], account } as const;
    const dead = await pc.simulateContract(call).then(
      () => false,
      (e: unknown) => e instanceof BaseError && Boolean(e.walk((x) => x instanceof ContractFunctionRevertedError)),
    );
    if (dead) continue;
    open = { id, mine };
    if (!mine) break;
  }
  return { recovery, open, movedAt: last && Number(last.created) };
}
