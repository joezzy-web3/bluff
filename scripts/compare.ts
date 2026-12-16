import { network } from 'hardhat';
import { decodeFunctionData } from 'viem';

import { deployedVault } from '../lib/testnet.js';

// Compares two request transactions as an outside observer would, then checks that the first
// one's ciphertexts cannot be replayed. Reads only (the replay check is a simulation).
// Usage: BLUFF_TX_A=0x... BLUFF_TX_B=0x... npx hardhat run scripts/compare.ts --network bscTestnet

const hashes = [process.env.BLUFF_TX_A, process.env.BLUFF_TX_B] as `0x${string}`[];
if (hashes.some((h) => h === undefined)) throw new Error('set BLUFF_TX_A and BLUFF_TX_B');

const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const [owner] = await viem.getWalletClients();
const vault = await viem.getContractAt('BluffVault', deployedVault(await publicClient.getChainId()));

const observe = async (hash: `0x${string}`) => {
  const [tx, receipt] = await Promise.all([
    publicClient.getTransaction({ hash }),
    publicClient.getTransactionReceipt({ hash }),
  ]);
  const call = decodeFunctionData({ abi: vault.abi, data: tx.input });
  return {
    tx,
    call,
    row: {
      status: receipt.status,
      'gas used': receipt.gasUsed.toString(),
      'calldata bytes': String((tx.input.length - 2) / 2),
      'log count': String(receipt.logs.length),
      'log shape': receipt.logs
        .map((l) => `${l.address.slice(0, 6)}:${(l.topics[0] ?? '').slice(0, 10)}:${String(l.topics.length)}`)
        .join(' '),
    },
  };
};
const [A, B] = await Promise.all(hashes.map(observe));
const table: Record<string, { A: string; B: string; same: string }> = {};
for (const key of Object.keys(A.row) as (keyof typeof A.row)[]) {
  const a = String(A.row[key]);
  const b = String(B.row[key]);
  table[key] = {
    A: key === 'log shape' ? `${String(a.split(' ').length)} entries` : a,
    B: key === 'log shape' ? `${String(b.split(' ').length)} entries` : b,
    same: a === b ? 'yes' : 'NO',
  };
}
console.table(table);

if (await vault.read.hasPending()) {
  console.log('replay check skipped: a request is pending (PendingExists would fire first). Cancel it and run again.');
} else {
  try {
    await publicClient.simulateContract({
      address: vault.address,
      abi: vault.abi,
      functionName: 'request',
      args: A.call.args as never,
      account: owner.account,
    });
    console.log('REPLAY ACCEPTED: this should never happen');
  } catch (e) {
    const msg = (e as Error).message;
    console.log(
      msg.includes('ReplayedInput')
        ? 'replay of A refused: ReplayedInput'
        : `replay refused for another reason: ${msg.split('\n')[0]}`,
    );
  }
}
