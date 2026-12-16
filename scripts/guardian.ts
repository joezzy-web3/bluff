import { network } from 'hardhat';

import { createTestnetFhevm, deployedVault, FEES, userDecrypt } from '../lib/testnet.js';

// Guardian actions for testnet runs, signed by Guardian 1 and Guardian 2.
// Usage: BLUFF_ACTION=alarm|cancel npx hardhat run scripts/guardian.ts --network bscTestnetGuardians
//   alarm  : Guardian 1 decrypts the encrypted alarm (only guardians and contacts can)
//   cancel : Guardian 1 proposes cancelling the pending payout, Guardian 2 approves (it runs at once)

const action = process.env.BLUFF_ACTION ?? 'alarm';
const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const [g1, g2] = await viem.getWalletClients();
const vault = await viem.getContractAt('BluffVault', deployedVault(await publicClient.getChainId()));
for (const g of [g1, g2]) {
  if (!(await vault.read.isGuardian([g.account.address]))) throw new Error(`${g.account.address} is not a guardian`);
}

if (action === 'alarm') {
  const fhevm = await createTestnetFhevm(publicClient);
  const alarm = await userDecrypt(fhevm, await vault.read.latchHandle(), vault.address, g1);
  console.log(alarm === true ? 'ALARM: duress was used' : 'no alarm');
} else if (action === 'cancel') {
  const wait = async (hash: `0x${string}`) => (await publicClient.waitForTransactionReceipt({ hash })).status;
  // Reuse an open cancel proposal if Guardian 1 already made one; otherwise propose.
  const count = await vault.read.proposalCount();
  let id = count - 1n;
  const open =
    count > 0n &&
    (await vault.read.proposalInfo([id]))[0] === 0 &&
    !(await vault.read.proposalInfo([id]))[4] &&
    (await vault.read.approvedBy([id, g1.account.address])) &&
    !(await vault.read.approvedBy([id, g2.account.address]));
  if (open) {
    console.log(`reusing open cancel proposal #${String(id)}`);
  } else {
    console.log('propose:', await wait(await vault.write.proposeAction([0], { account: g1.account, ...FEES })));
    id = (await vault.read.proposalCount()) - 1n;
  }
  console.log('approve:', await wait(await vault.write.approve([id], { account: g2.account, ...FEES })));
  console.log('pending now:', await vault.read.hasPending());
} else {
  throw new Error(`unknown BLUFF_ACTION ${action}`);
}
