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

  const vault = m.contract('BluffVault', [
    token,
    owner,
    guardians,
    recovery,
    holdNew,
    holdSeasoned,
    seasoning,
    contacts,
  ]);
  return { vault };
});
