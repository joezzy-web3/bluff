import { bscTestnet, sepolia } from "@fhevm/sdk/chains";
import { createFhevmClient, hasFhevmRuntimeConfig, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import type { PublicClient } from "viem";

import { sepoliaClient } from "@/lib/sepolia";

// BSC testnet shares Zama's testnet gateway. Its FHE public key is registered on Ethereum Sepolia,
// so the SDK checks the key it downloads against Sepolia before encrypting anything.

export type Fhevm = ReturnType<typeof createFhevmClient>;

let pending: Promise<Fhevm> | undefined;

/** One shared client per page. Starts the large key download the first time it's called. */
export function getFhevm(publicClient: PublicClient): Promise<Fhevm> {
  pending ??= (async () => {
    if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({ singleThread: true });
    const client = createFhevmClient({
      publicClient,
      chain: bscTestnet,
      options: { keyVerification: { chain: sepolia, client: sepoliaClient } },
    });
    await client.ready;
    for (let attempt = 1; ; attempt++) {
      try {
        await client.fetchFheEncryptionKeyBytes();
        return client;
      } catch (e) {
        if (attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 3000 * attempt));
      }
    }
  })().catch((e: unknown) => {
    pending = undefined; // let the next call try again
    throw e;
  });
  return pending;
}

/** Either client can decrypt; a decrypt-only one starts without the large key download. */
type Decryptor = Pick<Fhevm, "generateTransportKeyPair" | "signLegacyDecryptionPermit" | "decryptValues">;

type Signer = { account: { address: `0x${string}` }; signTypedData: (data: never) => Promise<`0x${string}`> };

type Permit = { transportKeyPair: unknown; signedPermit: unknown; expires: number };
const permits = new Map<string, Permit>();

/** One signature per wallet and contract for the whole tab session (the permit lasts a day). */
async function permitFor(fhevm: Decryptor, contractAddress: `0x${string}`, signer: Signer): Promise<Permit> {
  const key = `${signer.account.address.toLowerCase()}:${contractAddress.toLowerCase()}`;
  const cached = permits.get(key);
  if (cached && cached.expires > Date.now() + 60_000) return cached;
  const transportKeyPair = await fhevm.generateTransportKeyPair();
  const start = Math.floor(Date.now() / 1000) - 60;
  const durationSeconds = 24 * 3600;
  const signedPermit = await fhevm.signLegacyDecryptionPermit({
    contractAddresses: [contractAddress],
    startTimestamp: start,
    durationSeconds,
    signerAddress: signer.account.address,
    signer: signer as never,
    transportKeyPair,
  });
  const permit = { transportKeyPair, signedPermit, expires: (start + durationSeconds) * 1000 };
  permits.set(key, permit);
  return permit;
}

/**
 * Decrypts handles the signer has an ACL grant for. The wallet signs a gas-free permit once per
 * session; the relayer re-encrypts each value to a key that only lives in this browser tab.
 * A fresh grant takes a little while to reach Zama's gateway, so this retries patiently: no new try
 * after waitMs, and nothing runs past limitMs (one SDK request can otherwise wait an hour).
 */
export async function userDecrypt(
  fhevm: Decryptor,
  handles: `0x${string}`[],
  contractAddress: `0x${string}`,
  signer: Signer,
  { waitMs = 15_000, limitMs = 180_000 }: { waitMs?: number; limitMs?: number } = {},
) {
  const started = Date.now();
  const { transportKeyPair, signedPermit } = await permitFor(fhevm, contractAddress, signer);
  const deadline = Date.now() + waitMs;
  for (let attempt = 1; ; attempt++) {
    try {
      const values = await fhevm.decryptValues({
        encryptedValues: handles as never,
        contractAddress,
        transportKeyPair: transportKeyPair as never,
        signedPermit: signedPermit as never,
        options: { timeout: Math.max(1000, started + limitMs - Date.now()) },
      });
      return values.map((v) => v.value as unknown);
    } catch (e) {
      console.error(`[decrypt] attempt ${attempt} failed`, e);
      if (Date.now() >= deadline) throw e;
      await new Promise((r) => setTimeout(r, Math.min(3000 * attempt, 10_000)));
    }
  }
}
