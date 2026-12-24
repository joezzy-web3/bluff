import { network } from 'hardhat';

import { bindSecret, deriveSecret, packLocation } from '../lib/credential.js';
import { ask } from '../lib/prompt.js';
import { createTestnetFhevm, deployedVault, FEES, withRetry } from '../lib/testnet.js';

// Sends one withdrawal request. You type your REAL or DURESS phrase/PIN (hidden); nothing printed
// or sent says which one it was. Usage: npx hardhat run scripts/request.ts --network bscTestnet
// BLUFF_TO (default 0x...dEaD, for cancelled test runs), BLUFF_AMOUNT whole cUSDC (default 50),
// BLUFF_LAT / BLUFF_LON (default Lagos).

const to = (process.env.BLUFF_TO ?? '0x000000000000000000000000000000000000dEaD') as `0x${string}`;
const amount = BigInt(process.env.BLUFF_AMOUNT ?? '50') * 10n ** 6n;
const location = packLocation(Number(process.env.BLUFF_LAT ?? '6.4281'), Number(process.env.BLUFF_LON ?? '3.4219'));

const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const [owner] = await viem.getWalletClients();
const chainId = await publicClient.getChainId();
const vault = await viem.getContractAt('BluffVault', deployedVault(chainId));
if (await vault.read.hasPending())
  throw new Error('a request is already pending: release it or have guardians cancel it first');

const credential = await ask('Phrase or PIN (hidden): ', true);
const step = (text: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
step(`received ${String(credential.split(/\s+/u).filter(Boolean).length)} word(s); deriving the secret (Argon2id)...`);
const secret = await deriveSecret(credential, chainId, vault.address);
step('connecting to the Zama testnet relayer and checking its key on Sepolia...');
const fhevm = await createTestnetFhevm(publicClient);
step('encrypting amount, secret and location...');
const encrypt = (values: { type: 'euint64' | 'euint256'; value: bigint }[]) =>
  withRetry('encryption', () =>
    fhevm.encryptValues({ values, contractAddress: vault.address, userAddress: owner.account.address }),
  );
const money = await encrypt([
  { type: 'euint64', value: amount },
  { type: 'euint64', value: location },
]);
const [a, l] = money.encryptedValues;
// The PIN goes last: it is tied to the encrypted amount and location, so nobody can reuse a copy.
const pin = await encrypt([
  { type: 'euint256', value: bindSecret(secret, vault.address, 'send', to, { amount: a, location: l }) },
]);
step('sending the request transaction...');
const hash = await vault.write.request(
  [to, a, money.inputProof, pin.encryptedValues[0], pin.inputProof, l, money.inputProof],
  FEES,
);
await publicClient.waitForTransactionReceipt({ hash });
const releaseAt = await vault.read.releaseAt();
console.log(`request sent: ${hash}`);
console.log(`releases after ${new Date(Number(releaseAt) * 1000).toISOString()}`);
