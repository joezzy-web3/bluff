import { createPublicClient, fallback, http } from "viem";
import { sepolia } from "viem/chains";

// Zama's testnet keys are registered on Ethereum Sepolia, so the SDK reads them there. Public
// servers, tried in order: some networks can't reach one of them.
const RPCS = [
  ...(process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL ? [process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL] : []),
  "https://ethereum-sepolia-rpc.publicnode.com",
  "https://sepolia.drpc.org",
  "https://1rpc.io/sepolia",
  "https://gateway.tenderly.co/public/sepolia",
];

export const sepoliaClient = createPublicClient({
  chain: sepolia,
  transport: fallback(RPCS.map((url) => http(url, { retryCount: 1 }))),
});
