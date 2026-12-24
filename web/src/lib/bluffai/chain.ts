import "server-only";

import { bscTestnet as fheBscTestnet } from "@fhevm/sdk/chains";
import { createFhevmDecryptClient, hasFhevmRuntimeConfig, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import { BaseError, ContractFunctionRevertedError, createPublicClient, createWalletClient, formatEther, http, parseAbi, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { unpackLocation, unpackNote } from "@/lib/credential";
import { userDecrypt } from "@/lib/fhe";
import { CANCEL, ownerChanges, readStopState, untouched } from "@/lib/stop";
import { CHAIN, FACTORY, FEES, VAULT_ABI } from "@/lib/vault";

import { checkVault, type Deps } from "./check";
import { bluffAi } from "./config";
import { writeMessage } from "./message";
import { store } from "./store";
import { sendTelegram } from "./telegram";

const RPC = process.env.NEXT_PUBLIC_BSC_RPC_URL ?? "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const ZERO = /^0x0{64}$/u;

export const publicClient = createPublicClient({ chain: CHAIN, transport: http(RPC, { retryCount: 3 }) }) as PublicClient;

let fhevm: ReturnType<typeof createFhevmDecryptClient> | undefined;
/** Decrypt-only: the full client downloads the large encryption key as it starts, which takes too long here. */
async function getFhevm() {
  if (!fhevm) {
    if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({ singleThread: true });
    fhevm = createFhevmDecryptClient({ publicClient, chain: fheBscTestnet });
  }
  await fhevm.ready;
  return fhevm;
}

/** A phone that shares no location sends 0,0, which is not a place to send anyone. */
const place = (packed: unknown) => {
  const at = unpackLocation(BigInt(packed as bigint));
  return at && (at.lat !== 0 || at.lon !== 0) ? at : undefined;
};

const read = <T>(vault: `0x${string}`, functionName: string, args: readonly unknown[] = []) =>
  publicClient.readContract({ address: vault, abi: VAULT_ABI, functionName, args } as never) as Promise<T>;

/** More than a Stop needs, and a ceiling on what any one call can spend. */
const GAS_LIMIT = 1_500_000n;

const genuine = new Map<string, boolean>();
let implementation: `0x${string}` | undefined;
/**
 * True only for a vault our factory made: its code is exactly a clone of the factory's vault, and only
 * the factory can set one up. Anyone can post any address here, and a made-up contract could
 * otherwise claim Bluff AI as its guardian and burn the gas of every call it answers.
 */
export async function isBluffVault(vault: `0x${string}`): Promise<boolean> {
  const key = vault.toLowerCase();
  const known = genuine.get(key);
  if (known !== undefined) return known;
  if (/^0x0+$/u.test(FACTORY)) return false;
  implementation ??= await publicClient.readContract({
    address: FACTORY,
    abi: parseAbi(["function implementation() view returns (address)"]),
    functionName: "implementation",
  });
  const code = await publicClient.getCode({ address: vault });
  if (!code) return false; // not there yet: ask again next time
  const clone = `0x363d3d373d3d3d363d73${implementation.slice(2)}5af43d82803e903d91602b57fd5bf3`;
  const ok = code.toLowerCase() === clone.toLowerCase();
  if (genuine.size > 5000) genuine.clear();
  genuine.set(key, ok);
  return ok;
}

/** One check of one vault at a time, so a ping and the timer can't both act on the same alarm. */
export async function runCheck(vault: `0x${string}`): Promise<string> {
  if (!(await isBluffVault(vault))) {
    await store.unwatch(vault);
    return "not-watched";
  }
  if (!(await store.lock(vault))) return "busy";
  try {
    return (await checkVault(vault, liveDeps(vault))).state;
  } finally {
    await store.unlock(vault);
  }
}

/** A transaction that was mined but failed is a failure: the next check tries again. */
async function mined(hash: `0x${string}`) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("a guardian transaction failed");
  const left = await publicClient.getBalance({ address: receipt.from }).catch(() => undefined);
  if (left !== undefined && left < 10n * GAS_LIMIT * FEES.maxFeePerGas) {
    console.error(`[bluff-ai] LOW GAS: ${receipt.from} has ${formatEther(left)} left; top it up`);
  }
}

/** The real-world pieces for checkVault: this chain, Zama's relayer, the store, Telegram, the model. */
export function liveDeps(vault: `0x${string}`): Deps {
  const contact = privateKeyToAccount(bluffAi.contactKey!);
  const guardian = privateKeyToAccount(bluffAi.guardianKey!);
  const wallet = createWalletClient({ account: guardian, chain: CHAIN, transport: http(RPC) });
  const signer = { account: { address: contact.address }, signTypedData: (d: never) => contact.signTypedData(d) };

  return {
    async view() {
      const [fresh, latch, hasPending, releaseAt, aiIsGuardian, aiIsContact] = await Promise.all([
        untouched(publicClient, vault),
        read<string>(vault, "latchHandle"),
        read<boolean>(vault, "hasPending"),
        read<bigint>(vault, "releaseAt"),
        read<boolean>(vault, "isGuardian", [guardian.address]),
        read<boolean>(vault, "isContact", [contact.address]),
      ]);
      return { untouched: fresh, latch, releaseAt: hasPending ? Number(releaseAt) : undefined, aiIsGuardian, aiIsContact };
    },
    async decrypt() {
      const client = await getFhevm();
      const [latch, payment] = await Promise.all([
        read<`0x${string}`>(vault, "latchHandle"),
        read<`0x${string}`>(vault, "pendingForcedHandle"),
      ]);
      const [note, first, latest] = await read<readonly [readonly `0x${string}`[], `0x${string}`, `0x${string}`]>(
        vault,
        "alertHandles",
      );
      const extra = [...note, first, latest].some((h) => ZERO.test(h)) ? [] : [...note, first, latest];
      // Well inside the 60 s a check gets. If Zama isn't ready, this fails and the next check tries again.
      const values = await userDecrypt(client, [latch, payment, ...extra], vault, signer as never, { waitMs: 20_000, limitMs: 40_000 });
      const [raised, forced] = [values[0] === true, values[1] === true];
      if (!raised || values.length !== 8) return { raised, forced, alert: {} };
      return {
        raised,
        forced,
        alert: {
          note: unpackNote(values.slice(2, 6).map((v) => BigInt(v as bigint))) || undefined,
          first: place(values[6]),
          latest: place(values[7]),
        },
      };
    },
    async stopState() {
      const s = await readStopState(publicClient, vault);
      const i = s.guardians.findIndex((g) => g.toLowerCase() === guardian.address.toLowerCase());
      return { openId: s.open?.id, aiApproved: i >= 0 && Boolean(s.open?.approved[i]) };
    },
    async approve(id) {
      const hash = await wallet.writeContract({ address: vault, abi: VAULT_ABI, functionName: "approve", args: [id], gas: GAS_LIMIT, ...FEES });
      await mined(hash);
    },
    async proposeStop() {
      const hash = await wallet.writeContract({
        address: vault,
        abi: VAULT_ABI,
        functionName: "proposeAction",
        args: [CANCEL],
        gas: GAS_LIMIT,
        ...FEES,
      });
      await mined(hash);
    },
    watch: () => store.watch(vault),
    known: (latch) => store.known(vault, latch),
    remember: (latch, raised, forced) => store.remember(vault, latch, raised, forced),
    async changes() {
      const from = await store.cursor(vault);
      const count = await read<bigint>(vault, "proposalCount");
      const to = count > from + 40n ? from + 40n : count; // the rest at the next check
      const live = await Promise.all(
        (await ownerChanges(publicClient, vault, from, to)).map(async ({ id }) => {
          const call = { address: vault, abi: VAULT_ABI, functionName: "veto", args: [id], account: guardian } as const;
          try {
            await publicClient.simulateContract(call);
            return id;
          } catch (e) {
            if (e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionRevertedError)) return undefined; // over, or already done
            throw e; // a network problem: look again at the next check
          }
        }),
      );
      return { ids: live.filter((id) => id !== undefined), done: () => store.setCursor(vault, to) };
    },
    async veto(id) {
      const hash = await wallet.writeContract({ address: vault, abi: VAULT_ABI, functionName: "veto", args: [id], gas: GAS_LIMIT, ...FEES });
      await mined(hash);
    },
    incident: () => store.incident(vault),
    endIncident: () => store.endIncident(vault),
    claim: (event, chatId) => store.claimAlert(vault, event, chatId),
    settle: (event, chatId, sent) => store.settleAlert(vault, event, chatId, sent),
    firstSeen: (releaseAt) => store.firstSeen(vault, releaseAt),
    members: () => store.members(vault),
    budget: (kind) => store.budget(vault, kind, kind === "stop" ? 24 : 3),
    write: writeMessage,
    send: sendTelegram,
    now: () => Date.now(),
    autoStopAt: bluffAi.autoStopAt,
  };
}

/** The two public addresses users add to a vault. */
export function bluffAiAddresses() {
  return {
    guardian: bluffAi.guardianKey ? privateKeyToAccount(bluffAi.guardianKey).address : undefined,
    contact: bluffAi.contactKey ? privateKeyToAccount(bluffAi.contactKey).address : undefined,
  };
}
