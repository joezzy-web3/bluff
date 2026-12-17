import { network } from 'hardhat';

import { deriveSecret, generatePhrasePair, packNote, pinPairProblem, pinProblem } from '../lib/credential.js';
import { ask } from '../lib/prompt.js';
import { createTestnetFhevm, deployedVault, FEES } from '../lib/testnet.js';

// One-time setup of the deployed vault: generates the real and duress phrases, then sends the
// encrypted verifier, the encrypted ceilings X and P, and the encrypted SOS note.
// Usage: npx hardhat run scripts/setup.ts --network bscTestnet
// Ceilings in whole cUSDC (6 decimals): BLUFF_CAP_DAY (default 100), BLUFF_CAP_WINDOW (default 500).
// BLUFF_CREDENTIAL=pin lets you choose a 6-digit real PIN and duress PIN instead of generated phrases.

const DECIMALS = 10n ** 6n;
const capDay = BigInt(process.env.BLUFF_CAP_DAY ?? '100') * DECIMALS;
const capWindow = BigInt(process.env.BLUFF_CAP_WINDOW ?? '500') * DECIMALS;

const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const [owner] = await viem.getWalletClients();
const chainId = await publicClient.getChainId();
const vault = await viem.getContractAt('BluffVault', deployedVault(chainId));
const ownerAddress = owner.account.address;

if ((await vault.read.owner()).toLowerCase() !== ownerAddress.toLowerCase())
  throw new Error('signer is not the vault owner');
const fhevm = await createTestnetFhevm(publicClient);
const encrypt = (values: { type: string; value: bigint }[]) =>
  fhevm.encryptValues({ values, contractAddress: vault.address, userAddress: ownerAddress });

if (!(await vault.read.isSetup())) {
  let real: string;
  if (process.env.BLUFF_CREDENTIAL === 'pin') {
    // Each PIN is checked the moment it is typed, and each is confirmed, so a weak or matching
    // pair is refused before anything else is asked. Nothing is sent until both pass.
    const choose = async (label: string, check: (pin: string) => string | undefined) => {
      for (;;) {
        const pin = await ask(`Choose your ${label} PIN (6 digits, hidden): `, true);
        const problem = check(pin);
        if (problem !== undefined) {
          console.log(`Not accepted: ${problem}. Try again.`);
          continue;
        }
        if ((await ask(`Type the ${label} PIN again (hidden): `, true)) === pin) return pin;
        console.log(`The two ${label} PINs did not match. Try again.`);
      }
    };
    real = await choose('REAL', pinProblem);
    await choose('DURESS', (d) => pinPairProblem(real, d));
  } else {
    const pair = generatePhrasePair();
    real = pair.real;
    console.log('\nWrite these on paper now. They are shown once and stored nowhere.');
    console.log(`  REAL   : ${pair.real}`);
    console.log(`  DURESS : ${pair.duress}\n`);
    await ask('Press Enter once both are written down... ');
    console.clear();
  }

  const verifier = await deriveSecret(real, chainId, vault.address);
  const enc = await encrypt([
    { type: 'euint256', value: verifier },
    { type: 'euint64', value: capDay },
    { type: 'euint64', value: capWindow },
  ]);
  const [v, x, p] = enc.encryptedValues;
  const hash = await vault.write.setup([v, enc.inputProof, x, enc.inputProof, p, enc.inputProof], FEES);
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(
    `setup done (X = ${String(capDay / DECIMALS)} cUSDC/day, P = ${String(capWindow / DECIMALS)} cUSDC/30 days): ${hash}`,
  );
} else {
  console.log('setup already done');
}

if (!(await vault.read.noteSet())) {
  const text = await ask('SOS note for your alert contacts (max 128 characters, set once): ');
  const enc = await encrypt(packNote(text).map((value) => ({ type: 'euint256', value })));
  const handles = enc.encryptedValues as unknown as readonly [
    `0x${string}`,
    `0x${string}`,
    `0x${string}`,
    `0x${string}`,
  ];
  const proofs = [enc.inputProof, enc.inputProof, enc.inputProof, enc.inputProof] as const;
  const hash = await vault.write.setNote([handles, proofs], FEES);
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`note set: ${hash}`);
} else {
  console.log('note already set');
}
console.log('vault is armed:', await vault.read.isSetup(), await vault.read.noteSet());
