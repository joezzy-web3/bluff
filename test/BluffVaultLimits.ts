import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createFixture, DAY, DURESS, REAL } from './helpers/fixture.js';

void describe('BluffVault limits', async function () {
  const { fhevm, bob, deployFunded, request, pendingAsOwner, at, freshDay, seasonBob } = await createFixture();
  const HOUR = 3600n;

  void it('daily ceiling X caps what leaves on one UTC day, for both passphrases', async function () {
    const { vault } = await deployFunded(10_000n, 500n, 5_000n);
    await seasonBob(vault);
    const d = await freshDay();
    await at(d + 1n * HOUR);
    await request(vault, bob.account.address, 400n, REAL);
    assert.equal(await pendingAsOwner(vault), 400n);
    await at(d + 7n * HOUR);
    await vault.write.release();
    await at(d + 8n * HOUR);
    await request(vault, bob.account.address, 300n, DURESS);
    assert.equal(await pendingAsOwner(vault), 100n);
    await at(d + 14n * HOUR);
    await vault.write.release();
    await at(d + 15n * HOUR);
    await request(vault, bob.account.address, 50n, REAL);
    assert.equal(await pendingAsOwner(vault), 0n);
  });

  void it('up to 2X can leave across a UTC midnight boundary', async function () {
    const { vault } = await deployFunded(10_000n, 500n, 5_000n);
    await seasonBob(vault);
    const d = await freshDay();
    await at(d + 17n * HOUR);
    await request(vault, bob.account.address, 500n, REAL);
    assert.equal(await pendingAsOwner(vault), 500n);
    await at(d + 23n * HOUR);
    await vault.write.release();
    await at(d + 23n * HOUR + 60n);
    await request(vault, bob.account.address, 500n, REAL);
    assert.equal(await pendingAsOwner(vault), 500n);
  });

  void it('rolling ceiling P caps the 31-day window, then frees old days', async function () {
    const { vault } = await deployFunded(10_000n, 500n, 1_200n);
    await seasonBob(vault);
    const d = await freshDay(5n);
    for (const day of [0n, 1n]) {
      await at(d + day * DAY + HOUR);
      await request(vault, bob.account.address, 500n, REAL);
      await at(d + day * DAY + 7n * HOUR);
      await vault.write.release();
    }
    await at(d + 2n * DAY + HOUR);
    await request(vault, bob.account.address, 500n, REAL);
    assert.equal(await pendingAsOwner(vault), 199n); // 1,200 - 500 - 500 - 1 (seasoning)
    await at(d + 2n * DAY + 7n * HOUR);
    await vault.write.release();
    await at(d + 31n * DAY + HOUR);
    await request(vault, bob.account.address, 500n, REAL);
    assert.equal(await pendingAsOwner(vault), 500n); // day 0 has left the window
  });

  void it('a release more than 30 days late is charged to the day it actually leaves', async function () {
    const { vault } = await deployFunded(10_000n, 500n, 1_200n);
    await seasonBob(vault);
    const d = await freshDay();
    await at(d + HOUR);
    await request(vault, bob.account.address, 500n, REAL);
    await at(d + 40n * DAY + HOUR);
    await vault.write.release();
    await at(d + 40n * DAY + 2n * HOUR);
    await request(vault, bob.account.address, 500n, REAL);
    assert.equal(await pendingAsOwner(vault), 0n); // day 40 already used its X
    await at(d + 40n * DAY + 9n * HOUR);
    await vault.write.release();
    await at(d + 41n * DAY + HOUR);
    await request(vault, bob.account.address, 500n, REAL);
    assert.equal(await pendingAsOwner(vault), 500n);
  });

  void it('real and duress pay the same capped amount', async function () {
    const a = await deployFunded(10_000n, 500n, 5_000n);
    const b = await deployFunded(10_000n, 500n, 5_000n);
    await request(a.vault, bob.account.address, 800n, REAL);
    await request(b.vault, bob.account.address, 800n, DURESS);
    assert.equal(await pendingAsOwner(a.vault), 500n);
    assert.equal(await pendingAsOwner(b.vault), 500n);
  });

  void it('request stays far below Zama per-transaction FHE limits', async function () {
    const { vault } = await deployFunded(10_000n, 500n, 5_000n);
    await seasonBob(vault);
    const d = await freshDay(20n);
    await at(d + HOUR);
    const tx = await request(vault, bob.account.address, 100n, DURESS);
    const hcu = await fhevm.computeTransactionHCU(tx.transactionHash);
    const used = `${String(hcu.globalHCU)} HCU, depth ${String(hcu.maxHCUDepth)}`;
    console.log(`      request: ${used} (limits 20,000,000 and 5,000,000)`);
    assert.ok(hcu.globalHCU < 20_000_000);
    assert.ok(hcu.maxHCUDepth < 5_000_000);
  });
});
