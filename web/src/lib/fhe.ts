import { bscTestnet, sepolia } from "@fhevm/sdk/chains";
import { createFhevmClient, hasFhevmRuntimeConfig, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import { createPublicClient, http, type PublicClient } from "viem";
import { sepolia as sepoliaChain } from "viem/chains";

// BSC testnet shares Zama's testnet gateway. Its FHE public key is registered on Ethereum Sepolia,
// so the SDK checks the key it downloads against Sepolia before encrypting anything.
const SEPOLIA_RPC = process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";

export type Fhevm = ReturnType<typeof createFhevmClient>;

let pending: Promise<Fhevm> | undefined;

/** One shared client per page. Starts the large key download the first time it's called. */
export function getFhevm(publicClient: PublicClient): Promise<Fhevm> {
  pending ??= (async () => {
    if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({ singleThread: true });
    const sepoliaClient = createPublicClient({ chain: sepoliaChain, transport: http(SEPOLIA_RPC, { retryCount: 5 }) });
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

type Signer = { account: { address: `0x${string}` }; signTypedData: (data: never) => Promise<`0x${string}`> };

/**
 * Decrypts handles the signer has an ACL grant for. The wallet signs a one-day permit (no gas);
 * the relayer re-encrypts each value to a key that only lives in this browser tab.
 */
export async function userDecrypt(fhevm: Fhevm, handles: `0x${string}`[], contractAddress: `0x${string}`, signer: Signer) {
  const transportKeyPair = await fhevm.generateTransportKeyPair();
  const signedPermit = await fhevm.signLegacyDecryptionPermit({
    contractAddresses: [contractAddress],
    startTimestamp: Math.floor(Date.now() / 1000) - 60,
    durationSeconds: 24 * 3600,
    signerAddress: signer.account.address,
    signer: signer as never,
    transportKeyPair,
  });
  for (let attempt = 1; ; attempt++) {
    try {
      const values = await fhevm.decryptValues({
        encryptedValues: handles as never,
        contractAddress,
        transportKeyPair,
        signedPermit,
      });
      return values.map((v) => v.value as unknown);
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
}
