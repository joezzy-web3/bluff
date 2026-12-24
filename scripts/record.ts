import { randomInt } from 'node:crypto';
import fs from 'node:fs';

import { network } from 'hardhat';
import { formatEther, keccak256, parseAbi, parseEventLogs, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { deriveSecret, packLocation, packNote, pinPairProblem } from '../lib/credential.js';
import { type ProofRecord, tally } from '../lib/footprint.js';
import { countNeighbours, type Kind, runRecorder } from '../lib/recorder.js';
import { createTestnetFhevm, userDecrypt, withRetry } from '../lib/testnet.js';

// The running record behind the Verify page: `npm run record` adds pairs until there are
// BLUFF_PAIRS (default 5) of them. Safe to stop and run again; it picks up where it was.
// Signers come from the Hardhat keystore: BSC_TESTNET_PRIVATE_KEY, GUARDIAN_1_KEY, GUARDIAN_2_KEY.

const FILE = 'web/src/data/record.json';
const FACTORY = '0xaa7556b042745d81B62ECc1cb5D94c01887f5FD7';
const TOKEN = '0xbD875FBC6048461f703691793049Da082CeF9e78'; // Zama's cUSDC wrapper on BSC testnet
const NOBODY = '0x000000000000000000000000000000000000dEaD';
const UNIT = 10n ** 6n;
const NOTE = 'DEMO. I am being forced to send this. Call my brother, then the police.';
const PLACE = packLocation(48.85837, 2.29448); // made up: the Eiffel Tower

// The one alert contact of both demo vaults. Its key is public on purpose, so anyone can open the
// alarm on the Verify page. A contact can only read; it can't stop, approve or move anything.
const VIEWER = privateKeyToAccount(keccak256(toHex('bluff public demo viewer')));

const target = Number(process.env.BLUFF_PAIRS ?? '5');
if (!Number.isInteger(target) || target < 1 || target > 500) throw new Error('BLUFF_PAIRS must be 1 to 500');

const { viem } = await network.create('bscTestnet');
const publicClient = await viem.getPublicClient();
const [owner] = await viem.getWalletClients();
const { viem: guardianViem } = await network.create('bscTestnetGuardians');
const [g1, g2] = await guardianViem.getWalletClients();
const chainId = await publicClient.getChainId();
const vaultAt = (address: `0x${string}`) => viem.getContractAt('BluffVault', address);
// Each connection signs only for its own keys, so guardians act through theirs.
const vaultAsGuardian = (address: `0x${string}`) => guardianViem.getContractAt('BluffVault', address);
// Same tip floor as FEES, with a lower ceiling: accounts must hold gas x ceiling up front.
const FEES = { maxPriorityFeePerGas: 110_000_000n, maxFeePerGas: 500_000_000n } as const; // 0.11 / 0.5 gwei
const log = (text: string) => {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
};
const mined = async (label: string, hash: `0x${string}`) => {
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error(`${label} failed on-chain: ${hash}`);
  return receipt;
};

// Throwaway PINs for the two demo vaults, picked here so nobody types one they use elsewhere.
const PINS = '.cache/record-demo-pins.json'; // git-ignored
function demoPins(): Record<Kind, string> {
  if (fs.existsSync(PINS)) return JSON.parse(fs.readFileSync(PINS, 'utf8')) as Record<Kind, string>;
  if (record.vaults.real !== undefined || record.vaults.fake !== undefined)
    throw new Error(`${PINS} is missing, but the demo vaults were made with it. Run this on the same computer.`);
  const pick = () => String(randomInt(1_000_000)).padStart(6, '0');
  let pins = { real: pick(), fake: pick() };
  while (pinPairProblem(pins.real, pins.fake) !== undefined) pins = { real: pick(), fake: pick() };
  fs.mkdirSync('.cache', { recursive: true });
  fs.writeFileSync(PINS, JSON.stringify(pins), { mode: 0o600 });
  return pins;
}

const record = JSON.parse(fs.readFileSync(FILE, 'utf8')) as ProofRecord;
if (record.chainId !== chainId) throw new Error(`the record is for chain ${String(record.chainId)}`);
const save = (r: ProofRecord) => {
  fs.writeFileSync(`${FILE}.tmp`, `${JSON.stringify(r, null, 1)}\n`);
  fs.renameSync(`${FILE}.tmp`, FILE);
};
const pins = demoPins();

const signers = [
  ['owner', owner],
  ['Guardian 1', g1],
  ['Guardian 2', g2],
] as const;
const balances = () => Promise.all(signers.map(([, s]) => publicClient.getBalance({ address: s.account.address })));
const before = await balances();
signers.forEach(([name, s], i) => {
  console.log(`${name}: ${s.account.address}  ${formatEther(before[i] ?? 0n)} tBNB`);
});
// Rough gas each account needs for the pairs still to go (two sends, two proposals, two approvals each).
const left = BigInt(Math.max(0, target - record.pairs.length));
const gasNeeded = [
  left * 3_200_000n + (record.vaults.fake === undefined ? 20_000_000n : 0n),
  left * 600_000n,
  left * 1_000_000n,
];
const short = signers.flatMap(([name, s], i) => {
  const need = (gasNeeded[i] ?? 0n) * FEES.maxPriorityFeePerGas + 2_000_000n * FEES.maxFeePerGas;
  return (before[i] ?? 0n) < need ? [`${name} ${s.account.address} needs about ${formatEther(need)} tBNB`] : [];
});
if (short.length > 0) {
  console.log(`\nNot enough gas yet:\n  ${short.join('\n  ')}\nTop up, then run this again. Nothing was sent.`);
  process.exit(1);
}

log('connecting to Zama...');
const fhevm = await createTestnetFhevm(publicClient);
const encrypt = (vault: `0x${string}`, values: { type: string; value: bigint }[]) =>
  withRetry('encryption', () =>
    fhevm.encryptValues({ values, contractAddress: vault, userAddress: owner.account.address }),
  );

const erc20 = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);
const wrapper = parseAbi([
  'function wrap(address to, uint256 amount)',
  'function underlying() view returns (address)',
  'function confidentialBalanceOf(address) view returns (bytes32)',
]);

async function createVault(): Promise<`0x${string}`> {
  const factory = await viem.getContractAt('BluffFactory', FACTORY);
  // Guardian 3 and the recovery address are unused seats: their keys are never kept.
  const seat = () => privateKeyToAccount(generatePrivateKey()).address;
  const people = [g1.account.address, g2.account.address, seat()];
  const hash = await factory.write.create(
    [TOKEN, people, seat(), 86_400n, 3_600n, 7n * 86_400n, [VIEWER.address]],
    FEES,
  );
  const receipt = await mined('create', hash);
  const [made] = parseEventLogs({ abi: factory.abi, logs: receipt.logs, eventName: 'VaultCreated' });
  return made.args.vault;
}

async function setUp(address: `0x${string}`) {
  const vault = await vaultAt(address);
  if (!(await vault.read.isSetup())) {
    log('  setting its PIN and limits');
    const enc = await encrypt(address, [
      { type: 'euint256', value: await deriveSecret(pins.real, chainId, address) },
      { type: 'euint64', value: 100n * UNIT },
      { type: 'euint64', value: 500n * UNIT },
    ]);
    const [v, x, p] = enc.encryptedValues;
    await mined('setup', await vault.write.setup([v, enc.inputProof, x, enc.inputProof, p, enc.inputProof], FEES));
  }
  if (!(await vault.read.noteSet())) {
    log('  sealing its SOS note');
    const enc = await encrypt(
      address,
      packNote(NOTE).map((value) => ({ type: 'euint256', value })),
    );
    const handles = enc.encryptedValues as unknown as readonly [
      `0x${string}`,
      `0x${string}`,
      `0x${string}`,
      `0x${string}`,
    ];
    const proof = enc.inputProof;
    await mined('setNote', await vault.write.setNote([handles, [proof, proof, proof, proof]], FEES));
  }
  const held = await publicClient.readContract({
    address: TOKEN,
    abi: wrapper,
    functionName: 'confidentialBalanceOf',
    args: [address],
  });
  if (/^0x0+$/u.test(held)) {
    log('  adding 1,000 test cUSDC');
    const usdc = await publicClient.readContract({ address: TOKEN, abi: wrapper, functionName: 'underlying' });
    const amount = 1000n * UNIT;
    const me = owner.account.address;
    await mined(
      'mint',
      await owner.writeContract({ ...FEES, address: usdc, abi: erc20, functionName: 'mint', args: [me, amount] }),
    );
    await mined(
      'approve',
      await owner.writeContract({ ...FEES, address: usdc, abi: erc20, functionName: 'approve', args: [TOKEN, amount] }),
    );
    await mined(
      'wrap',
      await owner.writeContract({
        ...FEES,
        address: TOKEN,
        abi: wrapper,
        functionName: 'wrap',
        args: [address, amount],
      }),
    );
  }
}

const started = record.pairs.length;
const run = runRecorder(record, target, {
  save,
  log,
  async prepare(kind, existing, created) {
    log(`${kind} vault: ${existing ?? 'creating'}`);
    const address = existing ?? (await createVault());
    if (existing === undefined) created(address);
    await setUp(address);
    return address;
  },
  hasPending: async (vault) => (await vaultAt(vault)).read.hasPending(),
  async send(kind, address) {
    const vault = await vaultAt(address);
    const enc = await encrypt(address, [
      { type: 'euint64', value: BigInt(randomInt(1, 101)) * UNIT }, // a different amount every time
      { type: 'euint256', value: await deriveSecret(pins[kind], chainId, address) },
      { type: 'euint64', value: PLACE },
    ]);
    const [a, s, l] = enc.encryptedValues;
    const hash = await vault.write.request([NOBODY, a, enc.inputProof, s, enc.inputProof, l, enc.inputProof], FEES);
    await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
    return hash;
  },
  observe: (hash) =>
    withRetry('reading the send', () =>
      Promise.all([publicClient.getTransaction({ hash }), publicClient.getTransactionReceipt({ hash })]),
    ),
  neighbours: (hash) => withRetry('reading the block', () => countNeighbours(publicClient, hash)),
  async cancel(address) {
    const vault = await vaultAsGuardian(address);
    // Reuse a proposal Guardian 1 already made for this same transfer, if a run stopped in between.
    const count = await vault.read.proposalCount();
    let approved = false;
    if (count > 0n) {
      try {
        await vault.simulate.approve([count - 1n], { account: g2.account.address });
        await mined('approve', await vault.write.approve([count - 1n], { account: g2.account, ...FEES }));
        approved = true;
      } catch {
        // none open: propose a new one below
      }
    }
    if (!approved) {
      await mined('propose', await vault.write.proposeAction([0], { account: g1.account, ...FEES }));
      const id = (await vault.read.proposalCount()) - 1n;
      await mined('approve', await vault.write.approve([id], { account: g2.account, ...FEES }));
    }
    if (await vault.read.hasPending()) throw new Error('the guardians did not stop the transfer');
  },
  async readAlarm(address) {
    const vault = await vaultAt(address);
    const viewer = {
      account: { address: VIEWER.address },
      signTypedData: (d: never) => VIEWER.signTypedData(d),
    };
    return (await userDecrypt(fhevm, await vault.read.latchHandle(), address, viewer)) === true;
  },
});
try {
  await run;
} catch (e) {
  const { shortMessage, details, message } = e as { shortMessage?: string; details?: string; message: string };
  console.log(`\nSTOPPED: ${details ?? shortMessage ?? message.split('\n')[0] ?? 'unknown error'}`);
  console.log(`${String(record.pairs.length)} pairs are saved. Run npm run record again to continue.`);
  process.exit(1);
}

const after = await balances();
const used = before.map((b, i) => b - (after[i] ?? 0n)).reduce((x, y) => x + y, 0n);
const count = tally(record.pairs);
console.log(
  `\n${String(record.pairs.length)} pairs: ${String(count.same)} identical, ${String(count.shared)} shared a block, ` +
    `${String(count.different)} different.`,
);
console.log(`Alarm in the real-PIN vault: ${record.alarms?.real === true ? 'RAISED (wrong!)' : 'quiet'}`);
console.log(`Alarm in the fake-PIN vault: ${record.alarms?.fake === true ? 'RAISED' : 'quiet (wrong!)'}`);
console.log(`Added ${String(record.pairs.length - started)} pairs; gas used in all: ${formatEther(used)} tBNB.`);
if (record.alarms?.real !== false || !record.alarms.fake) process.exitCode = 1;
