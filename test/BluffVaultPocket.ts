import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseEventLogs } from 'viem';

import { bindSecret } from '../lib/credential.js';
import { createFixture, DAY, DURESS, LAGOS, POCKET, REAL } from './helpers/fixture.js';

// v0.7: reading the balance takes a credential, and the contract decides what to show for it.
const GUESS = 555555555555555555555555555555n;
const JUNK_BOUND = 2n ** 28n;

void describe('Pocket balance', async function () {
  const f = await createFixture();
  const { fhevm, viem, owner, guardian, mallory, contact, contact2, bob, publicClient } = f;
  const { deployFunded, makeVault, request, latchAsGuardian, wait, balanceOf, guardian2, pendingAmount } = f;
  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];
  const reader = contact2.account.address; // stands in for the open tab's throwaway key: no role on the vault

  async function sealLook(vault: Vault, secret: bigint, location: bigint, user: `0x${string}` = owner.account.address) {
    const who = { contractAddress: vault.address, userAddress: user };
    const l = await fhevm.helpers.encryptUint64({ value: location, ...who });
    const s = await fhevm.helpers.encryptUint256({
      value: bindSecret(secret, vault.address, 'look', reader, { location: l.externalEuint64 }),
      ...who,
    });
    return [s.externalEuint256, s.inputProof, l.externalEuint64, l.inputProof, reader] as const;
  }

  async function peek(vault: Vault, secret: bigint, location = LAGOS) {
    const input = await sealLook(vault, secret, location);
    const hash = await vault.write.peek(input);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    const [log] = parseEventLogs({ abi: vault.abi, logs: receipt.logs, eventName: 'Peeked' });
    return { receipt, handle: log.args.shown, input };
  }
  const read = (vault: Vault, handle: `0x${string}`, user: `0x${string}`) =>
    fhevm.helpers.decryptUint64({ euint64: handle, contractAddress: vault.address, userAddress: user });
  const shown = async (vault: Vault, secret: bigint) => read(vault, (await peek(vault, secret)).handle, reader);

  void it('real PIN shows the balance, fake PIN shows the pocket, every time', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    for (let i = 0; i < 2; i++) {
      assert.equal(await shown(vault, REAL), 5_000_000_000n);
      assert.equal(await shown(vault, DURESS), POCKET);
    }
  });

  void it('any other PIN shows a new random amount each time', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    const seen = new Set<bigint>();
    for (let i = 0; i < 5; i++) {
      const amount = await shown(vault, GUESS);
      assert.ok(amount < JUNK_BOUND);
      seen.add(amount);
    }
    assert.ok(seen.size >= 4, 'random amounts repeat');
    assert.ok(!seen.has(POCKET) && !seen.has(5_000_000_000n));
  });

  void it('looks the same on-chain for all three, alarm or not', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    const shape = async (secret: bigint) => {
      const { receipt } = await peek(vault, secret);
      const hcu = await fhevm.computeTransactionHCU(receipt.transactionHash);
      const events = receipt.logs.map(
        (l) => `${l.address}:${l.topics[0] ?? ''}:${String(l.topics.length)}:${String(l.data.length)}`,
      );
      return [hcu.globalHCU, hcu.maxHCUDepth, ...events];
    };
    const real = await shape(REAL);
    assert.deepEqual(await shape(DURESS), real);
    assert.deepEqual(await shape(GUESS), real);
    assert.deepEqual(await shape(REAL), real); // and once the alarm is on
  });

  void it('the fake PIN raises the alarm at a look, with the note and location; real and mistyped PINs do not', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    await peek(vault, REAL);
    assert.equal(await latchAsGuardian(vault), false);
    await peek(vault, GUESS);
    assert.equal(await latchAsGuardian(vault), false);
    const as = { contractAddress: vault.address, userAddress: contact.account.address };
    const note = async () => fhevm.helpers.decryptUint256({ euint256: (await vault.read.alertHandles())[0][0], ...as });
    const at = async (i: 1 | 2) =>
      fhevm.helpers.decryptUint64({ euint64: (await vault.read.alertHandles())[i], ...as });
    assert.equal(await note(), 0n);
    assert.equal(await at(1), 0n);

    await peek(vault, DURESS, 111n);
    assert.equal(await latchAsGuardian(vault), true);
    assert.notEqual(await note(), 0n);
    assert.equal(await at(1), 111n);
    await request(vault, bob.account.address, 1n, DURESS, 222n); // then they are made to pay
    assert.equal(await at(1), 111n, 'the first place is kept');
    assert.equal(await at(2), 222n);
    await assert.rejects(
      fhevm.helpers.decryptBool({ ...as, ebool: await vault.read.latchHandle(), userAddress: owner.account.address }),
    );
  });

  void it('a fake look never marks a waiting real payment as forced', async function () {
    const { vault, token } = await deployFunded(5_000_000_000n, 200_000_000n, 1_000_000_000n);
    await request(vault, bob.account.address, 180_000_000n, REAL);
    await peek(vault, DURESS);
    await wait(48 * 3600);
    await vault.write.release();
    assert.equal(await balanceOf(token, bob.account.address), 180_000_000n);
    assert.equal(await shown(vault, DURESS), POCKET);
  });

  void it('a look makes an open alarm reset stale, but can never block a cancel or a sweep', async function () {
    const [CANCEL, SWEEP, RESET] = [0, 1, 2];
    const g1 = { account: guardian.account };
    const g2 = { account: guardian2.account };
    const { vault } = await deployFunded(5_000_000_000n);
    await peek(vault, DURESS);
    await vault.write.proposeAction([RESET], g1);
    await peek(vault, DURESS); // forced again before the second approval
    await assert.rejects(vault.write.approve([0n], g2), /StaleProposal/);
    assert.equal(await latchAsGuardian(vault), true);

    await request(vault, bob.account.address, 1n, DURESS);
    for (const action of [CANCEL, SWEEP]) {
      await vault.write.proposeAction([action], g1);
      await peek(vault, REAL);
      await vault.write.approve([(await vault.read.proposalCount()) - 1n], g2);
    }
    assert.equal(await vault.read.hasPending(), false);
    assert.equal(await shown(vault, REAL), 0n);
    await vault.write.proposeAction([RESET], g1);
    await vault.write.approve([(await vault.read.proposalCount()) - 1n], g2);
    assert.equal(await latchAsGuardian(vault), false);
  });

  void it('only the throwaway reader can open the answer: not the owner, guardians, contacts or strangers', async function () {
    const { vault, token } = await deployFunded(5_000_000_000n);
    const { handle } = await peek(vault, REAL);
    for (const who of [owner, guardian, contact, mallory]) {
      await assert.rejects(read(vault, handle, who.account.address));
    }
    // The owner's key holds no right to the token balance itself either.
    const balance = await token.read.confidentialBalanceOf([vault.address]);
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: balance,
        contractAddress: token.address,
        userAddress: owner.account.address,
      }),
    );
  });

  void it("an old real-PIN ciphertext copied from the chain can't be used to look", async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    const { input } = await peek(vault, REAL);
    await assert.rejects(vault.write.peek(input), /ReplayedInput/);

    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const s = await fhevm.helpers.encryptUint256({ value: REAL, ...who });
    const a = await fhevm.helpers.encryptUint64({ value: 1n, ...who });
    const l = await fhevm.helpers.encryptUint64({ value: 0n, ...who });
    await vault.write.request([
      bob.account.address,
      a.externalEuint64,
      a.inputProof,
      s.externalEuint256,
      s.inputProof,
      l.externalEuint64,
      l.inputProof,
    ]);
    const mine = await sealLook(vault, GUESS, 0n); // the PIN from a send, dressed up with a new proof
    await assert.rejects(
      vault.write.peek([s.externalEuint256, s.inputProof, mine[2], mine[3], reader]),
      /ReplayedInput/,
    );
  });

  void it('only the owner can look, and an empty vault shows zero for both PINs', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const { vault } = await makeVault(token.address);
    assert.equal(await shown(vault, REAL), 0n);
    assert.equal(await shown(vault, DURESS), 0n);
    const args = await sealLook(vault, REAL, 0n, mallory.account.address);
    await assert.rejects(vault.write.peek(args, { account: mallory.account }), /NotOwner/);
  });

  const LIMITS = [200_000_000n, 1_000_000_000n] as const;
  const payOut = async (vault: Vault, amount: bigint, secret: bigint) => {
    await request(vault, bob.account.address, amount, secret);
    await wait(48 * 3600);
    return publicClient.waitForTransactionReceipt({ hash: await vault.write.release() });
  };

  void it('a fake-PIN send comes off the pocket once it leaves, and off the real balance too', async function () {
    const { vault, token } = await deployFunded(5_000_000_000n, ...LIMITS);
    await request(vault, bob.account.address, 50_000_000n, DURESS);
    assert.equal(await shown(vault, DURESS), POCKET); // still waiting, like a real balance
    await wait(48 * 3600);
    await vault.write.release();
    assert.equal(await balanceOf(token, bob.account.address), 50_000_000n);
    assert.equal(await shown(vault, DURESS), POCKET - 50_000_000n);
    assert.equal(await shown(vault, REAL), 4_950_000_000n);
    await payOut(vault, 20_000_000n, DURESS);
    assert.equal(await shown(vault, DURESS), POCKET - 70_000_000n);
  });

  void it('a real-PIN send leaves the pocket alone; a wrong-PIN send lowers it', async function () {
    const { vault } = await deployFunded(5_000_000_000n, ...LIMITS);
    await payOut(vault, 50_000_000n, REAL);
    assert.equal(await shown(vault, DURESS), POCKET);
    await payOut(vault, 30_000_000n, GUESS);
    assert.equal(await shown(vault, DURESS), POCKET - 30_000_000n);
    await payOut(vault, 30_000_000n, REAL); // the flag doesn't carry over to the next send
    assert.equal(await shown(vault, DURESS), POCKET - 30_000_000n);
  });

  void it('drops by what really left when the daily limit cuts the send', async function () {
    const { vault } = await deployFunded(5_000_000_000n, 60_000_000n, 1_000_000_000n);
    await payOut(vault, 100_000_000n, DURESS); // the daily limit lets 60 out
    assert.equal(await shown(vault, DURESS), POCKET - 60_000_000n);
  });

  void it('a fake or wrong PIN never pays out more than the pocket; the real PIN is not held to it', async function () {
    for (const secret of [DURESS, GUESS]) {
      const { vault, token } = await deployFunded(5_000_000_000n, ...LIMITS);
      await payOut(vault, 180_000_000n, secret);
      assert.equal(await balanceOf(token, bob.account.address), POCKET);
      assert.equal(await shown(vault, DURESS), 0n);
      await payOut(vault, 10_000_000n, secret); // an empty pocket pays nothing more
      assert.equal(await balanceOf(token, bob.account.address), POCKET);
      assert.equal(await shown(vault, REAL), 5_000_000_000n - POCKET);
      await payOut(vault, 180_000_000n, REAL);
      assert.equal(await balanceOf(token, bob.account.address), POCKET + 180_000_000n);
    }
  });

  void it('a send the guardians cancel leaves the pocket as it was', async function () {
    const { vault } = await deployFunded(5_000_000_000n, ...LIMITS);
    await request(vault, bob.account.address, 50_000_000n, DURESS);
    await vault.write.proposeAction([0], { account: guardian.account });
    await vault.write.approve([0n], { account: guardian2.account });
    assert.equal(await vault.read.hasPending(), false);
    assert.equal(await shown(vault, DURESS), POCKET);
  });

  void it('the payout looks the same on-chain for a real and a fake send', async function () {
    const run = async (secret: bigint) => {
      const { vault } = await deployFunded(5_000_000_000n, ...LIMITS);
      const r = await payOut(vault, 50_000_000n, secret);
      const hcu = await fhevm.computeTransactionHCU(r.transactionHash);
      console.log(`      release: ${String(r.gasUsed)} gas, ${String(hcu.globalHCU)} HCU`);
      return [hcu.globalHCU, hcu.maxHCUDepth, ...r.logs.map((l) => `${l.topics[0] ?? ''}:${String(l.data.length)}`)];
    };
    assert.deepEqual(await run(DURESS), await run(REAL));
  });

  /** A sealed send: the PIN is tied to its recipient, encrypted amount and encrypted location. */
  async function sealSend(vault: Vault, to: `0x${string}`, amount: bigint, secret: bigint) {
    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const a = await fhevm.helpers.encryptUint64({ value: amount, ...who });
    const l = await fhevm.helpers.encryptUint64({ value: LAGOS, ...who });
    const beside = { amount: a.externalEuint64, location: l.externalEuint64 };
    const s = await fhevm.helpers.encryptUint256({
      value: bindSecret(secret, vault.address, 'send', to, beside),
      ...who,
    });
    return {
      a: [a.externalEuint64, a.inputProof],
      s: [s.externalEuint256, s.inputProof],
      l: [l.externalEuint64, l.inputProof],
    } as const;
  }
  type Sealed = Awaited<ReturnType<typeof sealSend>>;
  const submit = (vault: Vault, to: `0x${string}`, a: Sealed['a'], s: Sealed['s'], l: Sealed['l']) =>
    vault.write.request([to, ...a, ...s, ...l]);
  const cancelBoth = async (vault: Vault) => {
    await vault.write.proposeAction([0], { account: guardian.account });
    await vault.write.proposeAction([0], { account: guardian2.account });
  };

  void it('[external H-1] a PIN copied from a waiting transaction only repeats what the owner meant', async function () {
    const { vault, token } = await deployFunded(5_000_000_000n, 200_000_000n, 1_000_000_000n);
    const [thief, friend] = [mallory.account.address, bob.account.address];
    const refused = async (to: `0x${string}`, a: Sealed['a'], s: Sealed['s'], l: Sealed['l']) => {
      await submit(vault, to, a, s, l);
      assert.equal(await pendingAmount(vault), POCKET); // read as a wrong PIN: capped...
      assert.equal(await latchAsGuardian(vault), true); // ...and loud
      await cancelBoth(vault);
    };
    const theirs = await sealSend(vault, thief, 180_000_000n, 0n);
    const look = await sealLook(vault, REAL, 0n);
    await refused(thief, theirs.a, [look[0], look[1]], theirs.l); // a look, spent as a send
    const one = await sealSend(vault, friend, 1n, REAL);
    await refused(thief, theirs.a, one.s, (await sealSend(vault, thief, 0n, 0n)).l); // a send to bob, pointed at the thief
    const two = await sealSend(vault, friend, 1n, REAL);
    await refused(friend, theirs.a, two.s, two.l); // the same recipient, with the thief's amount
    // A real-PIN look with the thief as the reader: a random amount, not the balance.
    const other = await sealLook(vault, REAL, 0n);
    const hash = await vault.write.peek([other[0], other[1], other[2], other[3], thief]);
    const { logs } = await publicClient.waitForTransactionReceipt({ hash });
    const [log] = parseEventLogs({ abi: vault.abi, logs, eventName: 'Peeked' });
    assert.ok((await read(vault, log.args.shown, thief)) < JUNK_BOUND);
    // Copied whole, it does exactly what the owner asked for.
    const same = await sealSend(vault, friend, 1n, REAL);
    await submit(vault, friend, same.a, same.s, same.l);
    assert.equal(await pendingAmount(vault), 1n);
    assert.equal(await balanceOf(token, thief).catch(() => 0n), 0n);
  });

  void it('[final POC-1b] a real-PIN send that reverted leaves nothing worth keeping', async function () {
    const { vault } = await deployFunded(5_000_000_000n, 1_000_000_000n, 10_000_000_000n);
    const friend = bob.account.address;
    await request(vault, friend, 1n, REAL);
    const second = await sealSend(vault, friend, 1n, REAL);
    await assert.rejects(submit(vault, friend, second.a, second.s, second.l), /PendingExists/);
    await wait(48 * 3600);
    await vault.write.release();
    const theirs = await sealSend(vault, friend, 900_000_000n, 0n);
    await submit(vault, friend, theirs.a, second.s, theirs.l);
    assert.equal(await pendingAmount(vault), POCKET);
    assert.equal(await latchAsGuardian(vault), true);
  });

  void it('[final POC-2] the fake PIN never shows more than the vault holds', async function () {
    const { vault, token } = await deployFunded(100_000_000n, 1_000_000_000n, 10_000_000_000n);
    assert.equal(await shown(vault, DURESS), 100_000_000n); // the pocket is 137.42
    await request(vault, bob.account.address, POCKET, DURESS);
    assert.equal(await pendingAmount(vault), 100_000_000n); // and all of what was shown arrives
    await token.write.mint([vault.address, 5_000_000_000n]);
    assert.equal(await shown(vault, DURESS), POCKET);
  });

  void it("[final POC-3] the owner's guardian change lapses, can't stack up, and never lands on a waiting payment", async function () {
    const own = await createFixture(); // it moves the clock by months
    const { vault } = await own.deployFunded(5_000_000_000n);
    const [{ guardian, guardian2, mallory, bob, wait, request }, day] = [own, 24 * 3600];
    const ask = () => vault.write.proposeGuardianByOwner([2n, mallory.account.address]);
    await ask();
    await vault.write.veto([0n], { account: guardian.account });
    await wait(200 * day);
    await assert.rejects(vault.write.execute([0n]), /ProposalExpired/);
    await ask();
    await ask();
    await wait(30 * day);
    await assert.rejects(vault.write.execute([1n]), /StaleProposal/); // only the newest counts
    await request(vault, bob.account.address, 1n, DURESS);
    await vault.write.proposeAction([0], { account: guardian2.account });
    await assert.rejects(vault.write.execute([2n]), /PendingExists/);
    assert.equal((await vault.read.openCancel())[1], true);
    await vault.write.proposeAction([0], { account: guardian.account });
    await vault.write.execute([2n]); // an owner who really lost a guardian still gets there
    assert.equal(await vault.read.isGuardian([mallory.account.address]), true);
  });

  void it('[final] each new owner request needs its own objections and starts its own 30 days', async function () {
    const own = await createFixture();
    const { vault } = await own.deployFunded();
    const day = 24 * 3600;
    const ask = () => vault.write.proposeGuardianByOwner([2n, own.mallory.account.address]);
    const object = async (id: bigint) => {
      for (const g of [own.guardian, own.guardian2]) await vault.write.veto([id], { account: g.account });
    };
    await ask();
    await own.wait(29 * day);
    await object(0n);
    await assert.rejects(vault.write.execute([0n]), /ProposalKilled/);
    await ask(); // allowed, but the days already waited count for nothing
    await own.wait(29 * day);
    await assert.rejects(vault.write.execute([1n]), /NotReady/);
    await object(1n);
    await own.wait(2 * day);
    await assert.rejects(vault.write.execute([1n]), /ProposalKilled/);
    assert.equal(await vault.read.isGuardian([own.mallory.account.address]), false);
  });

  void it('[external M-1] after an incident, guardians and contacts can tell a real payment from a forced one', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    const forced = async (user: `0x${string}`) =>
      fhevm.helpers.decryptBool({
        ebool: await vault.read.pendingForcedHandle(),
        contractAddress: vault.address,
        userAddress: user,
      });
    await request(vault, bob.account.address, 1n, DURESS);
    assert.equal(await forced(guardian.account.address), true);
    await vault.write.proposeAction([0], { account: guardian.account });
    await vault.write.proposeAction([0], { account: guardian2.account });
    await request(vault, bob.account.address, 1n, REAL);
    assert.equal(await latchAsGuardian(vault), true, 'the alarm stays on until guardians reset it');
    for (const who of [guardian, guardian2, contact]) assert.equal(await forced(who.account.address), false);
    for (const who of [owner, mallory, bob]) await assert.rejects(forced(who.account.address));
  });

  void it('[external M-2] guardians can open the limits they are asked to approve; nobody else can', async function () {
    const { vault } = await deployFunded();
    const as = { contractAddress: vault.address, userAddress: guardian.account.address };
    const day = await fhevm.helpers.encryptUint64({ value: 111n, ...as });
    const window = await fhevm.helpers.encryptUint64({ value: 222n, ...as });
    await vault.write.proposeCaps([day.externalEuint64, day.inputProof, window.externalEuint64, window.inputProof], {
      account: guardian.account,
    });
    const [d, w] = await vault.read.proposedCaps([0n]);
    assert.equal(await read(vault, d, guardian2.account.address), 111n);
    assert.equal(await read(vault, w, guardian2.account.address), 222n);
    for (const who of [owner, contact, mallory]) await assert.rejects(read(vault, d, who.account.address));
  });

  void it('[external L-2] a payment has one open cancel, so a second guardian always finishes it', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    await request(vault, bob.account.address, 1n, DURESS);
    await vault.write.proposeAction([0], { account: guardian.account });
    for (let i = 0; i < 6; i++) await vault.write.proposeAction([2], { account: guardian.account }); // spam
    await assert.rejects(vault.write.proposeAction([0], { account: guardian.account }), /AlreadyApproved/);
    assert.deepEqual(await vault.read.openCancel(), [0n, true]);
    await vault.write.proposeAction([0], { account: guardian2.account }); // didn't know one was open
    assert.equal(await vault.read.hasPending(), false);
    await request(vault, bob.account.address, 1n, DURESS);
    assert.equal((await vault.read.openCancel())[1], false); // the next payment starts clean
    await vault.write.proposeAction([0], { account: guardian2.account });
    assert.equal(await vault.read.hasPending(), true);
  });

  void it('[external] a pocket replaced while a forced payment waits still caps it', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const { vault } = await makeVault(token.address, {
      holds: [7n * DAY, 3600n, DAY],
      capDay: 200_000_000n,
      capWindow: 1_000_000_000n,
    });
    await token.write.mint([vault.address, 5_000_000_000n]);
    await request(vault, bob.account.address, 100_000_000n, DURESS);
    const enc = await fhevm.client.encryptValues({
      values: [
        { type: 'euint256', value: REAL },
        { type: 'euint256', value: DURESS },
        { type: 'euint64', value: 20_000_000n },
      ],
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    const [v, d, k] = enc.encryptedValues as unknown as `0x${string}`[];
    await vault.write.proposeCredential([v, d, k, enc.inputProof as unknown as `0x${string}`]);
    await vault.write.approve([0n], { account: guardian.account });
    await vault.write.approve([0n], { account: guardian2.account });
    await wait(72 * 3600);
    await vault.write.execute([0n]);
    assert.equal(await shown(vault, DURESS), 20_000_000n);
    await wait(4 * 24 * 3600);
    await vault.write.release();
    assert.equal(await balanceOf(token, bob.account.address), 20_000_000n);
    assert.equal(await shown(vault, DURESS), 0n);
  });

  void it('[audit] looks are limited per day, so a stolen key cannot try PINs in silence', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    // The attack: a wrong PIN shows a new amount each time, a right one repeats, and only the fake one alerts anybody.
    assert.notEqual(await shown(vault, GUESS), await shown(vault, GUESS));
    assert.equal(await shown(vault, DURESS), await shown(vault, DURESS));
    assert.equal(await vault.read.looksLeft(), 16);
    for (let i = 0; i < 16; i++) await peek(vault, REAL); // the right PIN counts too: the limit says nothing
    assert.equal(await vault.read.looksLeft(), 0);
    await assert.rejects(peek(vault, REAL), /TooManyLooks/);
    await wait(24 * 3600);
    assert.equal(await vault.read.looksLeft(), 20);
    assert.equal(await shown(vault, REAL), 5_000_000_000n);
  });

  void it('[audit] a send to the token contract, where money would be lost, is refused', async function () {
    const { vault, token } = await deployFunded();
    await assert.rejects(request(vault, token.address, 1n, REAL), /BadRecipient/);
  });

  /** Plays random sends on a fresh vault, checks each against a plain model of the rules, and returns what
   * an outsider sees at every step: the events and Zama's work for the request and for what follows. */
  async function play(seed: bigint, pick: (n: bigint) => bigint) {
    const capDay = 90_000_000n;
    await f.at(await f.freshDay());
    const { vault, token } = await deployFunded(700_000_000n, capDay, 1_000_000_000n);
    let [balance, pocket, paid] = [700_000_000n, POCKET, await balanceOf(token, bob.account.address).catch(() => 0n)];
    const random = (n: bigint) => (seed = (seed * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n) % n;
    const min = (...v: bigint[]) => v.reduce((x, y) => (x < y ? x : y));
    const spent = new Map<bigint, bigint>(); // what left on each UTC day
    const left = (day: bigint) => capDay - (spent.get(day) ?? 0n);
    const trace: string[] = [];
    const see = async (hash: `0x${string}`) => {
      const { logs } = await publicClient.waitForTransactionReceipt({ hash });
      const hcu = await fhevm.computeTransactionHCU(hash);
      const events = logs.map((l) => `${l.topics[0] ?? ''}/${String(l.data.length)}`).join();
      trace.push(`${String(hcu.globalHCU)} ${String(hcu.maxHCUDepth)} ${events}`);
    };
    for (let i = 0; i < 16; i++) {
      const secret = [REAL, DURESS, GUESS][Number(pick(random(3n)))];
      const amount = 1n + random(120_000_000n);
      await see((await request(vault, bob.account.address, amount, secret)).transactionHash);
      const day = (await vault.read.releaseAt()) / DAY;
      const quote = min(amount, left(day), balance, secret === REAL ? amount : pocket);
      assert.equal(await pendingAmount(vault), quote, `quote ${String(i)}`);
      await wait(48 * 3600);
      if (i % 4 === 3) {
        await vault.write.proposeAction([0], { account: guardian.account });
        await see(await vault.write.approve([(await vault.read.proposalCount()) - 1n], { account: guardian2.account }));
      } else {
        await see(await vault.write.release());
        const today = (await publicClient.getBlock()).timestamp / DAY;
        const out = min(quote, left(today));
        spent.set(today, (spent.get(today) ?? 0n) + out);
        [balance, paid] = [balance - out, paid + out];
        if (secret !== REAL) pocket -= out;
      }
      assert.equal(await balanceOf(token, bob.account.address), paid, `send ${String(i)}`);
      if (i % 4 === 0) {
        assert.equal(await shown(vault, REAL), balance);
        assert.equal(await shown(vault, DURESS), min(pocket, balance));
      }
    }
    return trace;
  }

  void it('[audit] random sends follow the rules, and the PINs and amounts never show on-chain', async function () {
    const mixed = await play(20261224n, (n) => n);
    const onlyReal = await play(77n, () => 0n);
    const onlyFake = await play(4242n, () => 1n);
    assert.deepEqual(onlyReal, mixed);
    assert.deepEqual(onlyFake, mixed);
  });

  void it('reports what a look costs', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    const { receipt } = await peek(vault, REAL);
    const hcu = await fhevm.computeTransactionHCU(receipt.transactionHash);
    console.log(`      peek: ${String(receipt.gasUsed)} gas, ${String(hcu.globalHCU)} HCU`);
    assert.ok(hcu.globalHCU < 20_000_000);
  });
});
