import fs from 'node:fs';
import net from 'node:net';

import { bscTestnet, sepolia } from '@fhevm/sdk/chains';
import { createFhevmClient, hasFhevmRuntimeConfig, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { createPublicClient, fallback, http, type PublicClient } from 'viem';
import { sepolia as sepoliaChain } from 'viem/chains';

// Node gives each IPv6/IPv4 connection attempt 250 ms by default, which times out on slow or
// mobile links even when the server is up. Give each attempt 5 s instead.
net.setDefaultAutoSelectFamilyAttemptTimeout(5000);

/** BSC testnet refuses tips under 0.1 gwei and auto-estimates sometimes go lower. Pass to every write. */
export const FEES = { maxPriorityFeePerGas: 200_000_000n, maxFeePerGas: 2_000_000_000n } as const; // 0.2 / 2 gwei

/** Retries a network step a few times with backoff, saying what failed. */
export async function withRetry<T>(label: string, run: () => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (attempt >= attempts) throw e;
      console.log(
        `${label} failed (${(e as Error).message.split('\n')[0]}); retry ${String(attempt)}/${String(attempts - 1)} in ${String(5 * attempt)} s`,
      );
      await new Promise((r) => setTimeout(r, 5000 * attempt));
    }
  }
}

// BSC testnet shares Zama's testnet gateway; the FHE public key it uses is registered on Ethereum
// Sepolia, so the SDK checks the key it downloads against Sepolia's KMSGeneration contract.
// Public servers, tried in order: some networks can't reach one of them.
const SEPOLIA_RPCS = [
  ...(process.env.SEPOLIA_RPC_URL === undefined ? [] : [process.env.SEPOLIA_RPC_URL]),
  'https://ethereum-sepolia-rpc.publicnode.com',
  'https://sepolia.drpc.org',
  'https://1rpc.io/sepolia',
  'https://gateway.tenderly.co/public/sepolia',
];

// The FHE public key and CRS are large downloads. The first good download is cached under
// .cache/ (git-ignored) and reused; the SDK still verifies it against Sepolia on every run.
const CACHE = '.cache/fhe-key-bsc-testnet';

type KeyBytes = {
  publicKeyBytes: { id: string; bytes: Uint8Array };
  crsBytes: { id: string; capacity: number; bytes: Uint8Array };
  metadata: { relayerUrl: string; chainId: number };
};

function loadCachedKey(): KeyBytes | undefined {
  try {
    const meta = JSON.parse(fs.readFileSync(`${CACHE}/meta.json`, 'utf8')) as {
      publicKeyId: string;
      crsId: string;
      crsCapacity: number;
      metadata: KeyBytes['metadata'];
    };
    return {
      publicKeyBytes: { id: meta.publicKeyId, bytes: new Uint8Array(fs.readFileSync(`${CACHE}/public-key.bin`)) },
      crsBytes: {
        id: meta.crsId,
        capacity: meta.crsCapacity,
        bytes: new Uint8Array(fs.readFileSync(`${CACHE}/crs.bin`)),
      },
      metadata: meta.metadata,
    };
  } catch {
    return undefined;
  }
}

function saveKey(key: KeyBytes) {
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(`${CACHE}/public-key.bin`, key.publicKeyBytes.bytes);
  fs.writeFileSync(`${CACHE}/crs.bin`, key.crsBytes.bytes);
  const meta = {
    publicKeyId: key.publicKeyBytes.id,
    crsId: key.crsBytes.id,
    crsCapacity: key.crsBytes.capacity,
    metadata: key.metadata,
  };
  fs.writeFileSync(`${CACHE}/meta.json`, JSON.stringify(meta));
}

function buildClient(publicClient: PublicClient, fheEncryptionKey?: KeyBytes) {
  if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({ singleThread: true });
  const sepoliaClient = createPublicClient({
    chain: sepoliaChain,
    transport: fallback(SEPOLIA_RPCS.map((url) => http(url, { retryCount: 1 }))),
  });
  return createFhevmClient({
    publicClient,
    chain: bscTestnet,
    options: {
      keyVerification: { chain: sepolia, client: sepoliaClient },
      ...(fheEncryptionKey === undefined ? {} : { fheEncryptionKey: fheEncryptionKey as never }),
    },
  });
}

/** A Zama SDK client for BSC testnet: encryption goes through relayer.testnet.zama.org. */
export async function createTestnetFhevm(publicClient: PublicClient) {
  const cached = loadCachedKey();
  if (cached !== undefined) {
    try {
      const client = buildClient(publicClient, cached);
      await client.ready;
      await client.fetchFheEncryptionKeyBytes(); // verifies the cached key against Sepolia
      return client;
    } catch (e) {
      console.log(`cached FHE key rejected (${(e as Error).message.split('\n')[0]}); downloading again`);
      fs.rmSync(CACHE, { recursive: true, force: true });
    }
  }
  const client = buildClient(publicClient);
  await client.ready;
  for (let attempt = 1; ; attempt++) {
    try {
      saveKey((await client.fetchFheEncryptionKeyBytes()) as unknown as KeyBytes);
      return client;
    } catch (e) {
      if (attempt >= 5) throw e;
      console.log(
        `FHE key download failed (${(e as Error).message.split('\n')[0]}); retry ${String(attempt)}/4 in ${String(5 * attempt)} s`,
      );
      await new Promise((r) => setTimeout(r, 5000 * attempt));
    }
  }
}

/** The vault address Ignition recorded for this chain. */
export function deployedVault(chainId: number): `0x${string}` {
  const file = `ignition/deployments/chain-${String(chainId)}/deployed_addresses.json`;
  const deployed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, `0x${string}`>;
  const address = deployed['BluffVaultModule#BluffVault'];
  if (address === undefined) throw new Error(`no BluffVault in ${file}; deploy first`);
  return address;
}

type DecryptClient = Awaited<ReturnType<typeof createTestnetFhevm>>;
type Signer = { account: { address: `0x${string}` }; signTypedData: (data: never) => Promise<`0x${string}`> };

/** Decrypts one handle for `user` (who must hold an ACL grant), with a one-day signed permit. */
export async function userDecrypt(
  fhevm: DecryptClient,
  handle: `0x${string}`,
  contractAddress: `0x${string}`,
  user: Signer,
) {
  const transportKeyPair = await fhevm.generateTransportKeyPair();
  const signedPermit = await fhevm.signLegacyDecryptionPermit({
    contractAddresses: [contractAddress],
    startTimestamp: Math.floor(Date.now() / 1000) - 60,
    durationSeconds: 24 * 3600,
    signerAddress: user.account.address,
    signer: user as never,
    transportKeyPair,
  });
  const [value] = await withRetry('decryption', () =>
    fhevm.decryptValues({ encryptedValues: [handle], contractAddress, transportKeyPair, signedPermit }),
  );
  if (value === undefined) throw new Error('decryption returned nothing');
  return value.value;
}
