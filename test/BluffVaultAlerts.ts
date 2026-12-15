import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createFixture, DAY, DEFAULT_SOS, DURESS, LAGOS, noteText, packLocation, REAL } from './helpers/fixture.js';

const IKEJA = packLocation(6.6018, 3.3515);
const SOS = DEFAULT_SOS;
const RESET_LATCH = 2;

void describe('BluffVault alerts', async function () {
  const f = await createFixture();
  const { fhevm, owner, guardian, guardian2, guardian3, bob, mallory, contact, contact2 } = f;
  const { deployFunded, request, setNote, wait } = f;
  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];

  /** Everything an alert contact can decrypt, read as `who`. */
  async function contactView(vault: Vault, who: `0x${string}`) {
    const [note, firstLoc, latestLoc] = await vault.read.alertHandles();
    const ctx = { contractAddress: vault.address, userAddress: who };
    const words = await Promise.all(note.map((euint256) => fhevm.helpers.decryptUint256({ euint256, ...ctx })));
    return {
      alarm: await fhevm.helpers.decryptBool({ ebool: await vault.read.latchHandle(), ...ctx }),
      note: noteText(words),
      firstLoc: await fhevm.helpers.decryptUint64({ euint64: firstLoc, ...ctx }),
      latestLoc: await fhevm.helpers.decryptUint64({ euint64: latestLoc, ...ctx }),
    };
  }

  void it('duress: the contact reads the alarm, the SOS note and the location', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, DURESS, LAGOS);
    const v = await contactView(vault, contact.account.address);
    assert.deepEqual(v, { alarm: true, note: SOS, firstLoc: LAGOS, latestLoc: LAGOS });
  });

  void it('real request: every alert view stays zero', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, REAL, LAGOS);
    const v = await contactView(vault, contact.account.address);
    assert.deepEqual(v, { alarm: false, note: '', firstLoc: 0n, latestLoc: 0n });
  });

  void it('the first duress location is kept; the latest follows later requests', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, DURESS, LAGOS);
    await wait(48 * 3600);
    await vault.write.release();
    await request(vault, bob.account.address, 10n, REAL, IKEJA); // forced later, from elsewhere
    const v = await contactView(vault, contact.account.address);
    assert.equal(v.firstLoc, LAGOS);
    assert.equal(v.latestLoc, IKEJA);
  });

  void it('least privilege: guardians read only the alarm; the owner reads no alert view', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, DURESS, LAGOS);
    const [note, firstLoc] = await vault.read.alertHandles();
    for (const who of [guardian.account.address, owner.account.address]) {
      const ctx = { contractAddress: vault.address, userAddress: who };
      await assert.rejects(fhevm.helpers.decryptUint256({ euint256: note[0], ...ctx }));
      await assert.rejects(fhevm.helpers.decryptUint64({ euint64: firstLoc, ...ctx }));
    }
  });

  void it('the SOS note is set exactly once, and requests wait for it', async function () {
    const holds = [48n * 3600n, 6n * 3600n, 7n * DAY] as const;
    const { vault } = await deployFunded(1000n, 1_000_000n, 10_000_000n, holds, [contact.account.address], null);
    await assert.rejects(request(vault, bob.account.address, 10n, REAL), /NotSetup/);
    await setNote(vault, SOS);
    await assert.rejects(setNote(vault, 'Everything is fine, ignore the alarm.'), /NoteAlreadySet/);
    await request(vault, bob.account.address, 10n, REAL);
  });

  void it('recovery resets the alarm, the note views and both locations together', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, DURESS, LAGOS);
    await vault.write.proposeAction([RESET_LATCH], { account: guardian.account });
    const id = (await vault.read.proposalCount()) - 1n;
    await vault.write.approve([id], { account: guardian2.account }); // runs at the second approval
    const v = await contactView(vault, contact.account.address);
    assert.deepEqual(v, { alarm: false, note: '', firstLoc: 0n, latestLoc: 0n });
  });

  void it('contact changes need 2-of-3 and 72 hours; a removed contact gets no new views', async function () {
    const { vault } = await deployFunded();
    await assert.rejects(vault.write.proposeContact([contact.account.address, contact2.account.address])); // owner alone
    await vault.write.proposeContact([contact.account.address, contact2.account.address], {
      account: guardian.account,
    });
    const id = (await vault.read.proposalCount()) - 1n;
    await vault.write.approve([id], { account: guardian3.account });
    await assert.rejects(vault.write.execute([id]));
    await wait(72 * 3600);
    await vault.write.execute([id]);
    await request(vault, bob.account.address, 10n, DURESS, LAGOS);
    assert.equal((await contactView(vault, contact2.account.address)).alarm, true);
    await assert.rejects(contactView(vault, contact.account.address));
  });

  void it('owner fallback: the alarm resets after 7 days, and a guardian veto restarts the clock once', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, DURESS);
    await vault.write.proposeOwnerResetLatch();
    const id = (await vault.read.proposalCount()) - 1n;
    await wait(3 * 24 * 3600);
    await vault.write.veto([id], { account: guardian.account });
    await assert.rejects(vault.write.veto([id], { account: guardian.account })); // only once
    await wait(5 * 24 * 3600); // 8 days after the proposal, 5 after the veto
    await assert.rejects(vault.write.execute([id]));
    await wait(2 * 24 * 3600 + 60);
    await vault.write.execute([id]);
    assert.equal((await contactView(vault, contact.account.address)).alarm, false);
  });

  void it('owner fallback for lost guardians: 30 days alone, 14 days with one guardian', async function () {
    const alone = (await deployFunded()).vault;
    await alone.write.proposeGuardianByOwner([2n, mallory.account.address]);
    const a = (await alone.read.proposalCount()) - 1n;
    const helped = (await deployFunded()).vault;
    await helped.write.proposeGuardianByOwner([2n, mallory.account.address]);
    const h = (await helped.read.proposalCount()) - 1n;
    await helped.write.approve([h], { account: guardian.account });
    await wait(14 * 24 * 3600 + 60);
    await helped.write.execute([h]);
    assert.equal(await helped.read.isGuardian([mallory.account.address]), true);
    await assert.rejects(alone.write.execute([a]));
    await wait(16 * 24 * 3600);
    await alone.write.execute([a]);
    assert.equal(await alone.read.isGuardian([mallory.account.address]), true);
  });

  void it('five contacts: a request stays under Zama FHE limits; bad contact lists are refused', async function () {
    const five = [
      contact.account.address,
      contact2.account.address,
      bob.account.address,
      mallory.account.address,
      '0x000000000000000000000000000000000000bEEF' as const,
    ];
    const holds = [48n * 3600n, 6n * 3600n, 7n * DAY] as const;
    const { vault } = await deployFunded(1000n, 1_000_000n, 10_000_000n, holds, five);
    const tx = await request(vault, bob.account.address, 10n, DURESS);
    const hcu = await fhevm.computeTransactionHCU(tx.transactionHash);
    const used = `${String(hcu.globalHCU)} HCU, depth ${String(hcu.maxHCUDepth)}`;
    console.log(`      request with 5 contacts: ${used} (limits 20,000,000 and 5,000,000)`);
    assert.ok(hcu.globalHCU < 20_000_000);
    assert.ok(hcu.maxHCUDepth < 5_000_000);
    const six = [...five, guardian3.account.address];
    await assert.rejects(deployFunded(1000n, 1_000_000n, 10_000_000n, holds, six));
    await assert.rejects(deployFunded(1000n, 1_000_000n, 10_000_000n, holds, [five[0], five[0]]));
    await assert.rejects(deployFunded(1000n, 1_000_000n, 10_000_000n, holds, [owner.account.address]));
  });
});
