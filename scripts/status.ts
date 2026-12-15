import fs from 'node:fs';
import { network } from 'hardhat';

// Prints the public state of the deployed BluffVault (reads only, sends nothing).
// Usage: npx hardhat run scripts/status.ts --network bscTestnet
const { viem, networkName } = await network.connect();
const chainId = await (await viem.getPublicClient()).getChainId();
const file = `ignition/deployments/chain-${String(chainId)}/deployed_addresses.json`;
const deployed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, `0x${string}`>;
const vault = await viem.getContractAt('BluffVault', deployed['BluffVaultModule#BluffVault']);

console.log(`network ${networkName} (${String(chainId)}), vault ${vault.address}`);
console.log('owner       ', await vault.read.owner());
console.log('token       ', await vault.read.token());
console.log('guardians   ', await vault.read.guardians());
console.log('contacts    ', await vault.read.contacts());
console.log('recovery    ', await vault.read.recovery());
const hours = (s: bigint) => `${String(Number(s) / 3600)} h`;
console.log(
  'holds       ',
  hours(await vault.read.holdNew()),
  '/',
  hours(await vault.read.holdSeasoned()),
  '/ seasoning',
  hours(await vault.read.seasoning()),
);
console.log('setup done  ', await vault.read.isSetup(), '| note set', await vault.read.noteSet());
