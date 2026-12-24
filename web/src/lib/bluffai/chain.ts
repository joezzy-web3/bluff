import "server-only";

import { bscTestnet as fheBscTestnet } from "@fhevm/sdk/chains";
import { createFhevmDecryptClient, hasFhevmRuntimeConfig, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import { createPublicClient, createWalletClient, http, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { unpackLocation, unpackNote } from "@/lib/credential";
import { userDecrypt } from "@/lib/fhe";
import { CANCEL, readStopState } from "@/lib/stop";
import { CHAIN, FEES, VAULT_ABI } from "@/lib/vault";

import type { Deps } from "./check";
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

/** The real-world pieces for checkVault: this chain, Zama's relayer, the store, Telegram, the model. */
export function liveDeps(vault: `0x${string}`): Deps {
  const contact = privateKeyToAccount(bluffAi.contactKey!);
  const guardian = privateKeyToAccount(bluffAi.guardianKey!);
  const wallet = createWalletClient({ account: guardian, chain: CHAIN, transport: http(RPC) });
  const signer = { account: { address: contact.address }, signTypedData: (d: never) => contact.signTypedData(d) };

  return {
    async view() {
      const [hasPending, releaseAt, aiIsGuardian, aiIsContact] = await Promise.all([
        read<boolean>(vault, "hasPending"),
        read<bigint>(vault, "releaseAt"),
        read<boolean>(vault, "isGuardian", [guardian.address]),
        read<boolean>(vault, "isContact", [contact.address]),
      ]);
      return { hasPending, releaseAt: Number(releaseAt), aiIsGuardian, aiIsContact };
    },
    async decrypt() {
      const client = await getFhevm();
      const latch = await read<`0x${string}`>(vault, "latchHandle");
      if (ZERO.test(latch)) return { raised: false };
      const [note, first, latest] = await read<readonly [readonly `0x${string}`[], `0x${string}`, `0x${string}`]>(
        vault,
        "alertHandles",
      );
      const extra = [...note, first, latest].some((h) => ZERO.test(h)) ? [] : [...note, first, latest];
      // Well inside the 60 s a check gets. If Zama isn't ready, this fails and the next check tries again.
      const values = await userDecrypt(client, [latch, ...extra], vault, signer as never, { waitMs: 20_000, limitMs: 40_000 });
      if (values[0] !== true) return { raised: false };
      if (values.length !== 7) return { raised: true, alert: {} };
      return {
        raised: true,
        alert: {
          note: unpackNote(values.slice(1, 5).map((v) => BigInt(v as bigint))) || undefined,
          first: place(values[5]),
          latest: place(values[6]),
        },
      };
    },
    async stopState() {
      const s = await readStopState(publicClient, vault);
      const i = s.guardians.findIndex((g) => g.toLowerCase() === guardian.address.toLowerCase());
      return { openId: s.open?.id, aiApproved: i >= 0 && Boolean(s.open?.approved[i]) };
    },
    async approve(id) {
      const hash = await wallet.writeContract({ address: vault, abi: VAULT_ABI, functionName: "approve", args: [id], ...FEES });
      await publicClient.waitForTransactionReceipt({ hash });
    },
    async proposeStop() {
      const hash = await wallet.writeContract({
        address: vault,
        abi: VAULT_ABI,
        functionName: "proposeAction",
        args: [CANCEL],
        ...FEES,
      });
      await publicClient.waitForTransactionReceipt({ hash });
    },
    watch: () => store.watch(vault),
    claim: (releaseAt, chatId) => store.claimAlert(vault, releaseAt, chatId),
    settle: (releaseAt, chatId, sent) => store.settleAlert(vault, releaseAt, chatId, sent),
    firstSeen: (releaseAt) => store.firstSeen(vault, releaseAt),
    chats: () => store.chats(vault),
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
