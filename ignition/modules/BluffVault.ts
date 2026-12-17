import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// Deploys BluffVault. Every value comes from a parameters file, so no address is hard-coded.
// The deploying account must be the owner: setup() and setNote() are owner-only and run next.
export default buildModule('BluffVaultModule', (m) => {
  const token = m.getParameter<string>('token');
  const owner = m.getAccount(0);
  const guardians = m.getParameter<string[]>('guardians');
  const recovery = m.getParameter<string>('recovery');
  const holdNew = m.getParameter<bigint>('holdNew', 86_400n); // 24 h
  const holdSeasoned = m.getParameter<bigint>('holdSeasoned', 3_600n); // 1 h
  const seasoning = m.getParameter<bigint>('seasoning', 86_400n); // 1 day
  const contacts = m.getParameter<string[]>('contacts');
  // Zama's Confidential Token Wrappers Registry on BSC testnet. The vault refuses to deploy unless
  // it lists `token` as a valid wrapper, so a wrong address here fails loudly instead of silently.
  const registry = m.getParameter<string>('registry', '0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43');

  const vault = m.contract('BluffVault', [
    token,
    owner,
    guardians,
    recovery,
    holdNew,
    holdSeasoned,
    seasoning,
    contacts,
    registry,
  ]);
  return { vault };
});
