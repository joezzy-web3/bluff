import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { network } from 'hardhat';

void describe('TestFunds', async function () {
  const { viem } = await network.create();
  const [, vault] = await viem.getWalletClients();

  void it('mints, approves and wraps into the vault in one call, and keeps nothing', async function () {
    const wrapper = await viem.deployContract('MockWrapper');
    const usdc = await viem.getContractAt('MockUSDC', await wrapper.read.underlying());
    const funds = await viem.deployContract('TestFunds');
    for (const total of [500n, 1000n]) {
      await funds.write.add([wrapper.address, vault.account.address, 500n]);
      assert.equal(await wrapper.read.wrapped([vault.account.address]), total);
    }
    assert.equal(await usdc.read.balanceOf([funds.address]), 0n);
    assert.equal(await usdc.read.allowance([funds.address, wrapper.address]), 0n);
  });
});
