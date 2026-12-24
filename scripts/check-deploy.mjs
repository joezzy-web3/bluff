// Proves the live contracts are exactly this repository's code: compares every instruction
// on-chain with what `npm run compile` produces here, and reads their fixed settings. Reads only; needs no key.
// Usage: npm run compile && npm run check:deploy
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createPublicClient, getAddress, http, isAddress } from 'viem';

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const at = json(process.env.BLUFF_CONTRACTS ?? 'web/src/data/contracts.json');
const RPC = process.env.BSC_TESTNET_RPC_URL ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const TOKEN = process.env.BLUFF_TOKEN ?? '0xbD875FBC6048461f703691793049Da082CeF9e78'; // Zama's cUSDC
const REGISTRY = process.env.BLUFF_REGISTRY ?? '0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43'; // Zama's wrapper registry
const client = createPublicClient({ transport: http(RPC, { retryCount: 3 }) });

const artifact = (name) => {
  const dir = `artifacts/contracts/${name}.sol`;
  if (!existsSync(dir)) throw new Error('run npm run compile first');
  return json(`${dir}/${readdirSync(dir).find((f) => f === `${name}.json`)}`);
};
/** The code with every constructor-set value blanked, and without the compiler's note at the end: a hash of
 * the build settings that never runs, and that differs between a deploy build and `npm run compile`. The
 * last two bytes give its length. */
const program = (code, { immutableReferences = {} }) => {
  let hex = code.slice(2).toLowerCase();
  for (const { start, length } of Object.values(immutableReferences).flat()) {
    hex = hex.slice(0, start * 2) + '0'.repeat(length * 2) + hex.slice((start + length) * 2);
  }
  const note = parseInt(hex.slice(-4), 16) + 2;
  return hex.slice(0, -2 * note);
};

let good = true;
const say = (ok, text) => {
  good &&= ok;
  console.log(`${ok ? '  ok  ' : 'WRONG '} ${text}`);
};
const same = async (name, address) => {
  if (!isAddress(address) || /^0x0+$/u.test(address)) return say(false, `${name}: no address yet`);
  const [code, a] = [await client.getCode({ address }), artifact(name)];
  if (!code) return say(false, `${name}: the network shows no contract at ${address}. Try again in a minute.`);
  const ok = program(code, a) === program(a.deployedBytecode, a);
  say(ok, `${name} at ${address} ${ok ? 'is' : 'is NOT'} this code`);
};
const read = (name, address, functionName) => client.readContract({ address, abi: artifact(name).abi, functionName });
const is = (value, wanted, text) => say(getAddress(value) === getAddress(wanted), text);

await same('BluffFactory', at.factory);
await same('BluffVault', await read('BluffFactory', at.factory, 'implementation'));
await same('TestFunds', at.testFunds);
await same('BluffPool', at.pool);
await same('TestPoolFunds', at.testPoolFunds);
is(await read('BluffFactory', at.factory, 'registry'), REGISTRY, "the factory checks tokens against Zama's registry");
is(await read('BluffPool', at.pool, 'token'), TOKEN, "the pool holds Zama's cUSDC");
console.log(good ? '\nEverything matches.' : '\nSomething does not match. Do not use these contracts yet.');
process.exitCode = good ? 0 : 1;
