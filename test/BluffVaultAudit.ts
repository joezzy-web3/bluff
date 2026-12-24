import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { bindSecret } from '../lib/credential.js';
import { createFixture, DAY, DURESS, HOUR, REAL } from './helpers/fixture.js';

// One test per finding from the v0.4 audits.
const CANCEL = 0;
const SWEEP = 1;
const RESET_LATCH = 2;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const HOLDS = [48n * HOUR, 6n * HOUR, 7n * DAY] as const;

void describe('BluffVault audit fixes (v0.5)', async function () {
  const f = await createFixture();
  const { fhevm, viem, owner, guardian, guardian2, guardian3, guardians, bob, rescue, mallory, contact, contact2 } = f;
  const {
    factory,
    makeVault,
    sealed,
    config,
    deployFunded,
    request,
    latchAsGuardian,
    pendingAmount,
    at,
    freshDay,
    wait,
    publicClient,
  } = f;
  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];
  const last = async (vault: Vault) => (await vault.read.proposalCount()) - 1n;

  function encFor(vault: Vault) {
    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    return {
      u64: (value: bigint) => fhevm.helpers.encryptUint64({ value, ...who }),
      u256: (value: bigint) => fhevm.helpers.encryptUint256({ value, ...who }),
    };
  }

  void it('[critical] a used secret or location ciphertext can never be submitted again', async function () {
    const { vault } = await deployFunded();
    const enc = encFor(vault);
    type Money = Awaited<ReturnType<typeof enc.u64>>;
    const pin = async (a: Money, loc: Money) => {
      const beside = { amount: a.externalEuint64, location: loc.externalEuint64 };
      return enc.u256(bindSecret(REAL, vault.address, 'send', bob.account.address, beside));
    };
    const a = await enc.u64(1n); // an amount may be reused; a PIN or a location may not
    const send = async (secret: Awaited<ReturnType<typeof pin>>, loc: Money) => {
      return vault.write.request([
        bob.account.address,
        a.externalEuint64,
        a.inputProof,
        secret.externalEuint256,
        secret.inputProof,
        loc.externalEuint64,
        loc.inputProof,
      ]);
    };
    const loc = await enc.u64(0n);
    const s = await pin(a, loc);
    await send(s, loc);
    await wait(48 * 3600);
    await vault.write.release();
    await assert.rejects(send(s, await enc.u64(0n)), /ReplayedInput/); // stolen key replays the real phrase
    await assert.rejects(send(await pin(a, loc), loc), /ReplayedInput/); // replayed location
    await assert.rejects(
      vault.write.proposeCredential([s.externalEuint256, s.externalEuint256, s.externalEuint256, s.inputProof]),
      /ReplayedInput/,
    );
    const fresh = await enc.u64(0n);
    await send(await pin(a, fresh), fresh); // fresh ciphertexts still work
    assert.equal(await latchAsGuardian(vault), false);
  });

  void it('[high] a cancelled long-hold request does not loosen P (auditor case: 600 - 500 - 1 = 99)', async function () {
    const { vault } = await deployFunded(10_000n, 1_000n, 600n, [7n * DAY, HOUR, DAY]);
    const d = await freshDay();
    await at(d + HOUR);
    await request(vault, bob.account.address, 1n, REAL);
    await at(d + 7n * DAY + HOUR);
    await vault.write.release(); // day 7: 1
    await at(d + 8n * DAY + HOUR);
    await request(vault, bob.account.address, 500n, REAL);
    await at(d + 8n * DAY + 2n * HOUR);
    await vault.write.release(); // day 8: 500
    await at(d + 33n * DAY + HOUR);
    await request(vault, mallory.account.address, 1n, REAL); // new recipient, releases on day 40
    await vault.write.proposeAction([CANCEL], { account: guardian.account });
    await vault.write.approve([await last(vault)], { account: guardian2.account });
    assert.equal(await vault.read.firstSeen([mallory.account.address]), 0n); // cancel forgets the recipient
    await request(vault, bob.account.address, 600n, REAL);
    assert.equal(await pendingAmount(vault), 99n);
  });

  void it('[high] cancel, sweep and reset go stale once a new request happens', async function () {
    for (const action of [RESET_LATCH, SWEEP, CANCEL]) {
      const { vault } = await deployFunded();
      await request(vault, bob.account.address, 10n, DURESS);
      if (action === CANCEL) {
        await vault.write.proposeAction([action], { account: guardian.account });
        await wait(48 * 3600);
        await vault.write.release();
        await request(vault, bob.account.address, 10n, REAL);
      } else {
        await vault.write.proposeAction([action], { account: guardian.account });
        await request(vault, bob.account.address, 0n, REAL).catch(() => undefined); // pending: refused
        await wait(48 * 3600);
        await vault.write.release();
        await request(vault, bob.account.address, 10n, REAL);
      }
      const id = await last(vault);
      await assert.rejects(vault.write.approve([id], { account: guardian2.account }), /StaleProposal/);
    }
  });

  void it('[high] guardian proposals expire after 14 days, even when already approved', async function () {
    const { vault } = await deployFunded();
    await vault.write.proposeRecovery([mallory.account.address], { account: guardian.account });
    const id = await last(vault);
    await vault.write.approve([id], { account: guardian2.account });
    const [created, expiresAt] = await vault.read.proposalTimes([id]);
    assert.equal(expiresAt - created, 14n * DAY);
    await wait(15 * 24 * 3600);
    await assert.rejects(vault.write.execute([id]), /ProposalExpired/);
    assert.equal((await vault.read.recovery()).toLowerCase(), rescue.account.address.toLowerCase());
  });

  void it('[high] two guardian vetoes kill an owner fallback for good', async function () {
    const { vault } = await deployFunded();
    await vault.write.proposeGuardianByOwner([2n, mallory.account.address]);
    const id = await last(vault);
    await vault.write.veto([id], { account: guardian.account });
    await vault.write.veto([id], { account: guardian2.account });
    await wait(31 * 24 * 3600);
    await assert.rejects(vault.write.execute([id]), /ProposalKilled/);
    await assert.rejects(vault.write.approve([id], { account: guardian3.account }), /ProposalKilled/);
    assert.equal(await vault.read.isGuardian([mallory.account.address]), false);
  });

  void it('[medium] contacts change by address, so two removals cannot hit the wrong person', async function () {
    const { vault } = await deployFunded(1000n, 1_000_000n, 10_000_000n, HOLDS, [
      contact.account.address,
      contact2.account.address,
    ]);
    for (const c of [contact, contact2]) {
      await vault.write.proposeContact([c.account.address, '0x0000000000000000000000000000000000000000'], {
        account: guardian.account,
      });
      await vault.write.approve([await last(vault)], { account: guardian2.account });
    }
    await wait(72 * 3600);
    await vault.write.execute([(await last(vault)) - 1n]);
    await vault.write.execute([await last(vault)]);
    assert.deepEqual(await vault.read.contacts(), []);
  });

  void it('[medium] contact list is re-checked at execution: the sixth contact is refused', async function () {
    const four = [
      contact.account.address,
      contact2.account.address,
      bob.account.address,
      '0x000000000000000000000000000000000000bEEF' as const,
    ];
    const { vault } = await deployFunded(1000n, 1_000_000n, 10_000_000n, HOLDS, four);
    for (const c of [mallory.account.address, DEAD] as const) {
      await vault.write.proposeContact(['0x0000000000000000000000000000000000000000', c], {
        account: guardian.account,
      });
      await vault.write.approve([await last(vault)], { account: guardian2.account });
    }
    await wait(72 * 3600);
    await vault.write.execute([(await last(vault)) - 1n]);
    await assert.rejects(vault.write.execute([await last(vault)]), /BadProposal/);
    assert.equal((await vault.read.contacts()).length, 5);
  });

  void it('[high] roles never overlap: owner, guardians and contacts stay distinct', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const g = guardians.map((x) => x.account.address);
    const deploy = (contactList: `0x${string}`[]) => makeVault(token.address, { contacts: contactList });
    for (const list of [[g[1]], [owner.account.address], [bob.account.address, bob.account.address]]) {
      await assert.rejects(deploy(list), /BadConfig/);
    }
    const { vault } = await deployFunded();
    const zero = '0x0000000000000000000000000000000000000000';
    const as = { account: guardian.account };
    await assert.rejects(vault.write.proposeOwner([contact.account.address], as), /BadProposal/);
    await assert.rejects(vault.write.proposeOwner([guardian2.account.address], as), /BadProposal/);
    await assert.rejects(vault.write.proposeContact([zero, guardian3.account.address], as), /BadProposal/);
    await assert.rejects(vault.write.proposeContact([zero, owner.account.address], as), /BadProposal/);
    await assert.rejects(vault.write.proposeGuardian([0n, contact.account.address], as), /BadProposal/);

    // Both valid when proposed; once mallory is owner, the contact proposal is refused at execution.
    await vault.write.proposeContact([zero, mallory.account.address], as);
    const addContact = await last(vault);
    await vault.write.approve([addContact], { account: guardian2.account });
    await vault.write.proposeOwner([mallory.account.address], as);
    const newOwner = await last(vault);
    await vault.write.approve([newOwner], { account: guardian2.account });
    await wait(72 * 3600);
    await vault.write.execute([newOwner]);
    await assert.rejects(vault.write.execute([addContact]), /BadProposal/);
  });

  void it('[medium] only the newest proposal of a kind can execute', async function () {
    const { vault } = await deployFunded();
    await vault.write.proposeRecovery([mallory.account.address], { account: guardian.account });
    const older = await last(vault);
    await vault.write.approve([older], { account: guardian2.account });
    await vault.write.proposeRecovery([contact2.account.address], { account: guardian.account });
    const newer = await last(vault);
    await vault.write.approve([newer], { account: guardian3.account });
    await wait(72 * 3600);
    await vault.write.execute([newer]);
    await assert.rejects(vault.write.execute([older]), /StaleProposal/);
    assert.equal((await vault.read.recovery()).toLowerCase(), contact2.account.address.toLowerCase());
  });

  void it('[medium] a contact or guardian added after duress can read the alarm at once', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, DURESS);
    const zero = '0x0000000000000000000000000000000000000000';
    await vault.write.proposeContact([zero, contact2.account.address], { account: guardian.account });
    const c = await last(vault);
    await vault.write.approve([c], { account: guardian2.account });
    await vault.write.proposeGuardian([2n, mallory.account.address], { account: guardian.account });
    const g = await last(vault);
    await vault.write.approve([g], { account: guardian2.account });
    await wait(72 * 3600);
    await vault.write.execute([c]); // before the guardian change bumps the epoch
    await vault.write.execute([g]);
    const latch = await vault.read.latchHandle();
    for (const who of [contact2.account.address, mallory.account.address]) {
      assert.equal(
        await fhevm.helpers.decryptBool({ ebool: latch, contractAddress: vault.address, userAddress: who }),
        true,
      );
    }
  });

  void it('[low] a vault is set up once, only by its factory, and the shared implementation has no owner', async function () {
    const { token, vault } = await deployFunded();
    const secrets = await sealed(vault.address, owner.account.address);
    const again = [{ ...config(token.address), owner: mallory.account.address }, secrets] as const;
    await assert.rejects(vault.write.initialize(again), /AlreadySetup/);
    await assert.rejects(vault.write.initialize(again, { account: mallory.account }), /AlreadySetup/);
    const impl = await viem.getContractAt('BluffVault', await factory.read.implementation());
    await assert.rejects(impl.write.initialize(again, { account: mallory.account }), /AlreadySetup/);
    await assert.rejects(impl.write.proposeOwnerResetLatch(), /NotOwner/);
  });

  void it('worst case: a full 31-day window then a 30-day gap stays under Zama FHE limits', async function () {
    const { vault } = await deployFunded(100_000n, 1_000n, 1_000_000n);
    await request(vault, bob.account.address, 1n, REAL);
    await wait(7 * 24 * 3600);
    await vault.write.release(); // bob is seasoned now
    const d = await freshDay();
    for (let day = 0n; day < 31n; day++) {
      await at(d + day * DAY + HOUR);
      await request(vault, bob.account.address, 1n, REAL);
      await at(d + day * DAY + 7n * HOUR);
      await vault.write.release();
    }
    await at(d + 60n * DAY + HOUR);
    const req = await request(vault, bob.account.address, 1n, DURESS);
    await at(d + 60n * DAY + 7n * HOUR);
    const rel = await publicClient.waitForTransactionReceipt({ hash: await vault.write.release() });
    for (const [name, tx] of [
      ['request', req],
      ['release', rel],
    ] as const) {
      const hcu = await fhevm.computeTransactionHCU(tx.transactionHash);
      console.log(`      worst-case ${name}: ${String(hcu.globalHCU)} HCU, depth ${String(hcu.maxHCUDepth)}`);
      assert.ok(hcu.globalHCU < 20_000_000 && hcu.maxHCUDepth < 5_000_000);
    }
  });

  void it('[round 2] a cancel goes stale once its payout is released, without reverting the approval path', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, REAL);
    await vault.write.proposeAction([CANCEL], { account: guardian.account });
    const id = await last(vault);
    await wait(48 * 3600);
    await vault.write.release();
    await assert.rejects(vault.write.approve([id], { account: guardian2.account }), /StaleProposal/);
  });

  void it('[round 2] an older hold proposal cannot run after a newer one', async function () {
    const { vault } = await deployFunded();
    await vault.write.proposeHolds([48n * HOUR, 6n * HOUR, 7n * DAY], { account: guardian.account });
    const older = await last(vault);
    await vault.write.approve([older], { account: guardian2.account });
    await vault.write.proposeHolds([24n * HOUR, HOUR, DAY], { account: guardian3.account });
    const newer = await last(vault);
    await vault.write.approve([newer], { account: guardian.account });
    await wait(72 * 3600);
    await vault.write.execute([newer]);
    await assert.rejects(vault.write.execute([older]), /StaleProposal/);
    assert.equal(await vault.read.holdNew(), 24n * HOUR);
  });

  void it('[round 2] a ciphertext encrypted for another user cannot be submitted by the owner', async function () {
    const { vault } = await deployFunded();
    const asMallory = { contractAddress: vault.address, userAddress: mallory.account.address };
    const asOwner = { contractAddress: vault.address, userAddress: owner.account.address };
    const s = await fhevm.helpers.encryptUint256({ value: REAL, ...asMallory });
    const a = await fhevm.helpers.encryptUint64({ value: 1n, ...asOwner });
    const l = await fhevm.helpers.encryptUint64({ value: 0n, ...asOwner });
    await assert.rejects(
      vault.write.request([
        bob.account.address,
        a.externalEuint64,
        a.inputProof,
        s.externalEuint256,
        s.inputProof,
        l.externalEuint64,
        l.inputProof,
      ]),
    );
  });

  void it('[round 3] the recovery address is never a role holder, the vault or the token', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const g = guardians.map((x) => x.account.address);
    const deploy = (recovery: `0x${string}`, contactList: `0x${string}`[] = []) =>
      makeVault(token.address, { recovery, contacts: contactList });
    for (const r of [owner.account.address, g[0], token.address]) await assert.rejects(deploy(r), /BadConfig/);
    await assert.rejects(deploy(contact.account.address, [contact.account.address]), /BadConfig/);

    const { vault } = await deployFunded();
    const as = { account: guardian.account };
    for (const r of [guardian2.account.address, owner.account.address, contact.account.address, vault.address]) {
      await assert.rejects(vault.write.proposeRecovery([r], as), /BadProposal/);
    }
    const zero = '0x0000000000000000000000000000000000000000';
    await assert.rejects(vault.write.proposeContact([zero, rescue.account.address], as), /BadProposal/);
    await assert.rejects(vault.write.proposeGuardian([0n, rescue.account.address], as), /BadProposal/);
    await assert.rejects(vault.write.proposeOwner([rescue.account.address], as), /BadProposal/);

    // Valid when proposed; once mallory is a guardian, mallory can no longer become the recovery address.
    await vault.write.proposeRecovery([mallory.account.address], as);
    const rec = await last(vault);
    await vault.write.approve([rec], { account: guardian2.account });
    await vault.write.proposeOwner([mallory.account.address], as);
    const own = await last(vault);
    await vault.write.approve([own], { account: guardian2.account });
    await wait(72 * 3600);
    await vault.write.execute([own]);
    await assert.rejects(vault.write.execute([rec]), /BadProposal/);
  });
});
