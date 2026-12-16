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
