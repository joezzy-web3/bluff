import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createFixture, DAY, HOUR, REAL } from './helpers/fixture.js';

// v0.6: registry-checked token, equal first-request gas, owner-readable balance.
const CANCEL = 0;
const HOLDS = [48n * HOUR, 6n * HOUR, 7n * DAY] as const;
const ZERO = '0x0000000000000000000000000000000000000000';

void describe('BluffVault v0.6', async function () {
  const f = await createFixture();
  const { fhevm, viem, owner, guardian, guardian2, guardians, bob, rescue, mallory, contact } = f;
  const { deployFunded, request } = f;
  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];

  async function cancel(vault: Vault) {
    await vault.write.proposeAction([CANCEL], { account: guardian.account });
    const id = (await vault.read.proposalCount()) - 1n;
    await vault.write.approve([id], { account: guardian2.account });
    assert.equal(await vault.read.hasPending(), false);
  }

  void it('only accepts a token the wrapper registry lists as valid', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const registry = await viem.deployContract('MockWrapperRegistry');
    const deploy = (reg: `0x${string}`) =>
      viem.deployContract('BluffVault', [
        token.address,
        owner.account.address,
        guardians.map((g) => g.account.address),
        rescue.account.address,
        ...HOLDS,
        [contact.account.address],
        reg,
      ]);
    await assert.rejects(deploy(registry.address), /UnregisteredToken/); // not listed
    await registry.write.setValid([token.address, true]);
    const vault = await deploy(registry.address);
    assert.equal((await vault.read.registry()).toLowerCase(), registry.address.toLowerCase());
    await registry.write.setValid([token.address, false]); // revoked wrappers are refused too
    await assert.rejects(deploy(registry.address), /UnregisteredToken/);
    // A local dev chain (31337) has no registry, so zero is accepted only there.
    const local = await deploy(ZERO);
    assert.equal(await local.read.registry(), ZERO);
  });

  void it('the first request costs the same gas as later ones', async function () {
    const { vault } = await deployFunded();
    assert.equal(await vault.read.requestCount(), 1n);
    const first = await request(vault, bob.account.address, 5n, REAL);
    await cancel(vault);
    const second = await request(vault, bob.account.address, 5n, REAL);
    await cancel(vault);
    const third = await request(vault, bob.account.address, 5n, REAL);
    console.log(
      `      gas: first ${String(first.gasUsed)}, second ${String(second.gasUsed)}, third ${String(third.gasUsed)}`,
    );
    // Before v0.6 the first request paid ~102,500 more for six fresh storage slots.
    const diff = (a: bigint, b: bigint) => (a > b ? a - b : b - a);
    assert.ok(diff(first.gasUsed, second.gasUsed) < 1_000n, 'first and second request differ');
    assert.ok(diff(second.gasUsed, third.gasUsed) < 1_000n, 'second and third request differ');
    // Real vs duress is not compared here: this local stack stores cleartexts, so a duress write
    // of non-zero values costs more. On-chain every value is a fixed-size ciphertext; the testnet
    // run (docs/testnet-evidence.md, scripts/compare.ts) shows the two paths identical.
  });

  void it('lets the owner, and only the owner, read the vault balance', async function () {
    const { vault, token } = await deployFunded(750n);
    const handle = await token.read.confidentialBalanceOf([vault.address]);
    const read = (user: `0x${string}`) =>
      fhevm.helpers.decryptUint64({ euint64: handle, contractAddress: token.address, userAddress: user });
    await assert.rejects(read(owner.account.address)); // no grant yet
    await assert.rejects(vault.write.shareBalance({ account: mallory.account }), /NotOwner/);
    await vault.write.shareBalance();
    assert.equal(await read(owner.account.address), 750n);
    await assert.rejects(read(mallory.account.address)); // still nobody else
  });
});
