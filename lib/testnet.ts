import fs from 'node:fs';

import { bscTestnet, sepolia } from '@fhevm/sdk/chains';
import { createFhevmClient, hasFhevmRuntimeConfig, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { createPublicClient, http, type PublicClient } from 'viem';
import { sepolia as sepoliaChain } from 'viem/chains';

// BSC testnet shares Zama's testnet gateway; the FHE public key it uses is registered on Ethereum
// Sepolia, so the SDK checks the key it downloads against Sepolia's KMSGeneration contract.
const SEPOLIA_RPC = process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com';

/** A Zama SDK client for BSC testnet: encryption goes through relayer.testnet.zama.org. */
export async function createTestnetFhevm(publicClient: PublicClient) {
  if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({ singleThread: true });
  const sepoliaClient = createPublicClient({ chain: sepoliaChain, transport: http(SEPOLIA_RPC) });
  const client = createFhevmClient({
    publicClient,
    chain: bscTestnet,
    options: { keyVerification: { chain: sepolia, client: sepoliaClient } },
  });
  await client.ready;
  return client;
}

/** The vault address Ignition recorded for this chain. */
export function deployedVault(chainId: number): `0x${string}` {
  const file = `ignition/deployments/chain-${String(chainId)}/deployed_addresses.json`;
  const deployed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, `0x${string}`>;
  const address = deployed['BluffVaultModule#BluffVault'];
  if (address === undefined) throw new Error(`no BluffVault in ${file}; deploy first`);
  return address;
}
