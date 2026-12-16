import fs from 'node:fs';

import { bscTestnet } from '@fhevm/sdk/chains';
import { createFhevmClient, hasFhevmRuntimeConfig, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import type { PublicClient } from 'viem';

/** A Zama SDK client for BSC testnet: encryption goes through relayer.testnet.zama.org. */
export async function createTestnetFhevm(publicClient: PublicClient) {
  if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({ singleThread: true });
  const client = createFhevmClient({ publicClient, chain: bscTestnet });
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
