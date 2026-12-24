import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { bindSecret } from '../lib/credential.js';
import { createFixture, DAY, DURESS, HOUR, REAL } from './helpers/fixture.js';

const CANCEL = 0;
const SWEEP = 1;
const RESET_LATCH = 2;
const NEW_REAL = 333333333333333333333333333333n;

void describe('BluffVault guardian governance', async function () {
  const f = await createFixture();
  const { fhevm, viem, owner, guardian, guardian2, guardian3, guardians, bob, rescue, mallory } = f;
  const { makeVault, deployFunded, request, latchAsGuardian, pendingAmount, at, freshDay, seasonBob, balanceOf, wait } =
    f;
  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];

  /** Guardian 1 proposes `action`, guardian 2 approves (bound actions run right then); returns the id. */
  async function twoOfThree(vault: Vault, action: number) {
    await vault.write.proposeAction([action], { account: guardian.account });
    const id = (await vault.read.proposalCount()) - 1n;
    await vault.write.approve([id], { account: guardian2.account });
    return id;
  }

  void it('owner-chosen holds are enforced, and unsafe settings are refused', async function () {
    const bad: [bigint, bigint, bigint][] = [
      [23n * HOUR, 6n * HOUR, 7n * DAY], // new-recipient hold under 24 h
      [48n * HOUR, 59n * 60n, 7n * DAY], // seasoned hold under 1 h
      [30n * HOUR, 31n * HOUR, 7n * DAY], // seasoned hold longer than new
      [48n * HOUR, 6n * HOUR, DAY - 1n], // seasoning under 1 day
    ];
    for (const holds of bad) await assert.rejects(deployFunded(1000n, 1_000_000n, 10_000_000n, holds));

    const { vault } = await deployFunded(1000n, 1_000_000n, 10_000_000n, [30n * HOUR, 2n * HOUR, 2n * DAY]);
    const d = await freshDay();
    await at(d);
    await request(vault, bob.account.address, 10n, REAL);
    await at(d + 30n * HOUR - 1n);
    await assert.rejects(vault.write.release());
    await at(d + 30n * HOUR);
    await vault.write.release();
  });

  void it('guardian list must be 3 distinct addresses, none of them the owner', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const g = guardians.map((x) => x.account.address);
    const deploy = (list: `0x${string}`[]) => makeVault(token.address, { guardians: list, contacts: [] });
    await deploy(g); // a valid list deploys
    for (const list of [g.slice(0, 2), [g[0], g[0], g[1]], [g[0], g[1], owner.account.address]]) {
      await assert.rejects(deploy(list), /BadConfig/);
    }
  });

  void it('one guardian alone cannot act; outsiders and double votes are refused; the second approval acts', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, DURESS);
    await vault.write.proposeAction([RESET_LATCH], { account: guardian.account });
    const id = (await vault.read.proposalCount()) - 1n;
    await assert.rejects(vault.write.execute([id]));
    await assert.rejects(vault.write.approve([id], { account: mallory.account }));
    await assert.rejects(vault.write.approve([id], { account: guardian.account }));
    await assert.rejects(vault.write.proposeAction([RESET_LATCH], { account: owner.account }));
    await vault.write.approve([id], { account: guardian3.account }); // runs at the second approval
    assert.equal(await latchAsGuardian(vault), false);
    await assert.rejects(vault.write.execute([id]), /AlreadyExecuted/);
  });

  void it('typo cancel returns the payout and restores the day allowance', async function () {
    const { token, vault } = await deployFunded(10_000n, 500n, 5_000n);
    await seasonBob(vault);
    const d = await freshDay();
    await at(d + HOUR);
    await request(vault, bob.account.address, 500n, REAL);
    await at(d + 2n * HOUR);
    await twoOfThree(vault, CANCEL);
    assert.equal(await vault.read.hasPending(), false);
    await at(d + 3n * HOUR);
    await request(vault, bob.account.address, 500n, REAL);
    assert.equal(await pendingAmount(vault), 500n); // same release day, full X again
    await at(d + 9n * HOUR);
    await vault.write.release();
    assert.equal(await balanceOf(token, bob.account.address), 501n); // 500 + 1 from seasoning
  });

  void it('sweep while a payout is pending: 1,000 held, 300 pending, 700 swept, 300 released', async function () {
    const { token, vault } = await deployFunded(1000n);
    await request(vault, bob.account.address, 300n, REAL);
    await twoOfThree(vault, SWEEP);
    assert.equal(await balanceOf(token, rescue.account.address), 700n);
    await wait(48 * 3600);
    await vault.write.release();
    assert.equal(await balanceOf(token, bob.account.address), 300n);
    await request(vault, bob.account.address, 1n, REAL);
    assert.equal(await pendingAmount(vault), 0n); // nothing left in the vault
  });

  void it('guardians reset the alarm after an incident', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, DURESS);
    assert.equal(await latchAsGuardian(vault), true);
    await twoOfThree(vault, RESET_LATCH);
    assert.equal(await latchAsGuardian(vault), false);
  });

  void it('new ceilings wait 72 hours, and a pending payout is clamped down at release', async function () {
    const { token, vault } = await deployFunded(10_000n);
    const d = await freshDay();
    const who = { contractAddress: vault.address, userAddress: guardian.account.address };
    const x = await fhevm.helpers.encryptUint64({ value: 100n, ...who });
    const p = await fhevm.helpers.encryptUint64({ value: 1_000n, ...who });
    await at(d);
    await vault.write.proposeCaps([x.externalEuint64, x.inputProof, p.externalEuint64, p.inputProof], {
      account: guardian.account,
    });
    const id = (await vault.read.proposalCount()) - 1n;
    await vault.write.approve([id], { account: guardian2.account });
    await at(d + 30n * HOUR);
    await request(vault, bob.account.address, 500n, REAL); // reserved under the old ceilings
    assert.equal(await pendingAmount(vault), 500n);
    await at(d + 72n * HOUR - 10n);
    await assert.rejects(vault.write.execute([id]));
    await at(d + 72n * HOUR + 1n);
    await vault.write.execute([id]);
    await at(d + 78n * HOUR + 1n);
    await vault.write.release();
    assert.equal(await balanceOf(token, bob.account.address), 100n); // clamped to the new X
  });

  void it('credential rotation: owner proposes, guardians approve, 72 hours later the old phrase is duress', async function () {
    const { vault } = await deployFunded();
    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const enc = await fhevm.client.encryptValues({
      values: [
        { type: 'euint256', value: NEW_REAL },
        { type: 'euint256', value: DURESS },
        { type: 'euint64', value: 5n },
      ],
      ...who,
    });
    const [v, d, p] = enc.encryptedValues as unknown as `0x${string}`[];
    await vault.write.proposeCredential([v, d, p, enc.inputProof as unknown as `0x${string}`]);
    const id = (await vault.read.proposalCount()) - 1n;
    assert.equal((await vault.read.proposalInfo([id]))[3], 0); // the owner's proposal is not a guardian vote
    await vault.write.approve([id], { account: guardian.account });
    await vault.write.approve([id], { account: guardian2.account });
    await wait(72 * 3600);
    await vault.write.execute([id]);
    await request(vault, bob.account.address, 10n, NEW_REAL);
    assert.equal(await latchAsGuardian(vault), false);
    await wait(48 * 3600);
    await vault.write.release();
    await request(vault, bob.account.address, 10n, REAL);
    assert.equal(await latchAsGuardian(vault), true);
  });

  void it('owner rotation moves request rights to the new key after 72 hours', async function () {
    const { vault } = await deployFunded();
    await vault.write.proposeOwner([mallory.account.address], { account: guardian.account });
    const id = (await vault.read.proposalCount()) - 1n;
    await vault.write.approve([id], { account: guardian3.account });
    await wait(72 * 3600);
    await vault.write.execute([id]);
    await assert.rejects(request(vault, bob.account.address, 10n, REAL)); // old owner key
    const who = { contractAddress: vault.address, userAddress: mallory.account.address };
    const a = await fhevm.helpers.encryptUint64({ value: 10n, ...who });
    const l = await fhevm.helpers.encryptUint64({ value: 0n, ...who });
    const s = await fhevm.helpers.encryptUint256({
      value: bindSecret(REAL, vault.address, 'send', bob.account.address, {
        amount: a.externalEuint64,
        location: l.externalEuint64,
      }),
      ...who,
    });
    await vault.write.request(
      [
        bob.account.address,
        a.externalEuint64,
        a.inputProof,
        s.externalEuint256,
        s.inputProof,
        l.externalEuint64,
        l.inputProof,
      ],
      { account: mallory.account },
    );
    assert.equal(await vault.read.hasPending(), true);
  });

  void it('guardian replacement makes older proposals stale and moves alarm access', async function () {
    const { vault } = await deployFunded();
    await vault.write.proposeAction([RESET_LATCH], { account: guardian.account });
    const older = (await vault.read.proposalCount()) - 1n;
    await vault.write.proposeGuardian([2n, mallory.account.address], { account: guardian.account });
    const id = (await vault.read.proposalCount()) - 1n;
    await vault.write.approve([id], { account: guardian2.account });
    await wait(72 * 3600);
    await vault.write.execute([id]);
    await assert.rejects(vault.write.approve([older], { account: guardian2.account })); // stale
    await assert.rejects(vault.write.proposeAction([SWEEP], { account: guardian3.account })); // removed
    await request(vault, bob.account.address, 10n, DURESS);
    const latch = await vault.read.latchHandle();
    const asNew = { ebool: latch, contractAddress: vault.address, userAddress: mallory.account.address };
    assert.equal(await fhevm.helpers.decryptBool(asNew), true);
    const asOld = { ebool: latch, contractAddress: vault.address, userAddress: guardian3.account.address };
    await assert.rejects(fhevm.helpers.decryptBool(asOld));
  });
});
