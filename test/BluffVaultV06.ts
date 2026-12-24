import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createFixture, REAL } from './helpers/fixture.js';

// v0.6: equal first-request gas. (The registry check is tested in BluffFactory.ts.)
const CANCEL = 0;

void describe('BluffVault v0.6', async function () {
  const f = await createFixture();
  const { guardian, guardian2, bob } = f;
  const { deployFunded, request } = f;
  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];

  async function cancel(vault: Vault) {
    await vault.write.proposeAction([CANCEL], { account: guardian.account });
    const id = (await vault.read.proposalCount()) - 1n;
    await vault.write.approve([id], { account: guardian2.account });
    assert.equal(await vault.read.hasPending(), false);
  }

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
});
