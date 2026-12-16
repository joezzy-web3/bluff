import { network } from 'hardhat';
import { parseAbi } from 'viem';

import { deployedVault, FEES } from '../lib/testnet.js';

// Funds the vault with test money: mints USDCMock (public test mint), then wraps it into the
// confidential cUSDCMock straight to the vault, so the vault's balance is encrypted from the start.
// Usage: npx hardhat run scripts/fund.ts --network bscTestnet   (BLUFF_FUND, whole USDC, default 1000)

const USDC_MOCK = '0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc';
const erc20 = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
]);
const wrapper = parseAbi(['function wrap(address to, uint256 amount)', 'function underlying() view returns (address)']);

const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const [owner] = await viem.getWalletClients();
const vault = await viem.getContractAt('BluffVault', deployedVault(await publicClient.getChainId()));
const token = await vault.read.token();

const underlying = await publicClient.readContract({ address: token, abi: wrapper, functionName: 'underlying' });
if (underlying.toLowerCase() !== USDC_MOCK.toLowerCase()) throw new Error(`unexpected underlying ${underlying}`);
const decimals = await publicClient.readContract({ address: USDC_MOCK, abi: erc20, functionName: 'decimals' });
const amount = BigInt(process.env.BLUFF_FUND ?? '1000') * 10n ** BigInt(decimals);

const send = async (label: string, hash: `0x${string}`) => {
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`${label}: ${hash}`);
};
await send(
  'minted USDCMock',
  await owner.writeContract({
    ...FEES,
    address: USDC_MOCK,
    abi: erc20,
    functionName: 'mint',
    args: [owner.account.address, amount],
  }),
);
await send(
  'approved wrapper',
  await owner.writeContract({
    ...FEES,
    address: USDC_MOCK,
    abi: erc20,
    functionName: 'approve',
    args: [token, amount],
  }),
);
await send(
  `wrapped ${String(amount / 10n ** BigInt(decimals))} into the vault as cUSDC`,
  await owner.writeContract({
    ...FEES,
    address: token,
    abi: wrapper,
    functionName: 'wrap',
    args: [vault.address, amount],
  }),
);
console.log('vault funded:', vault.address);
