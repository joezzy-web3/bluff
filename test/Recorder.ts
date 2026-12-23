import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { differences, type Footprint, type ProofRecord } from '../lib/footprint.js';
import { mismatches, type RecorderDeps, runRecorder } from '../lib/recorder.js';
import { createFixture, DURESS, REAL } from './helpers/fixture.js';

// The recorder's own loop on a local chain: one vault per PIN, stopped by two guardians each time.
void describe('Running record', async function () {
  const { deployFunded, request, publicClient, guardian, guardian2, bob, latchAsGuardian, viem } =
    await createFixture();
  const empty = (): ProofRecord => ({ chainId: 31337, vaults: {}, pairs: [], unrecorded: 0 });
  const at = (address: `0x${string}`) => viem.getContractAt('BluffVault', address);

  function deps(over: Partial<RecorderDeps> = {}): RecorderDeps {
    return {
      async prepare(_kind, existing, created) {
        if (existing !== undefined) return existing;
        const { vault } = await deployFunded();
        created(vault.address);
        return vault.address;
      },
      hasPending: async (v) => (await at(v)).read.hasPending(),
      async send(kind, v) {
        const amount = BigInt(1 + Math.floor(Math.random() * 90));
        const secret = kind === 'real' ? REAL : DURESS;
        return (await request(await at(v), bob.account.address, amount, secret)).transactionHash;
      },
      observe: (hash) =>
        Promise.all([publicClient.getTransaction({ hash }), publicClient.getTransactionReceipt({ hash })]),
      async cancel(v) {
        const vault = await at(v);
        await vault.write.proposeAction([0], { account: guardian.account });
        await vault.write.approve([(await vault.read.proposalCount()) - 1n], { account: guardian2.account });
      },
      readAlarm: async (v) => latchAsGuardian(await at(v)),
      save: () => undefined,
      log: () => undefined,
      ...over,
    };
  }

  void it('sees the same status, size and events for real and fake sends, from the very first one', async function () {
    const record = await runRecorder(empty(), 6, deps());
    assert.equal(record.pairs.length, 6);
    // Gas is left out here only: the local mock writes cleartext on-chain (CleartextDB), so an alarm
    // costs more storage there. On BSC testnet only handles exist, and the record compares gas too.
    for (const p of record.pairs) {
      const diff = differences(p.real.footprint, p.fake.footprint).filter((k) => k !== 'work');
      assert.deepEqual(diff, []);
    }
    assert.equal(record.alarms?.real, false);
    assert.equal(record.alarms.fake, true);
  });

  void it('picks up after a crash without losing or repeating a send', async function () {
    let saved = '';
    let sends = 0;
    const save = (r: ProofRecord) => (saved = JSON.stringify(r));
    const base = deps({ save });
    const dies = deps({
      save,
      cancel: async (v) => {
        if (++sends === 2) throw new Error('lost connection');
        await base.cancel(v);
      },
    });
    await assert.rejects(runRecorder(empty(), 2, dies), /lost connection/u);
    const resumed = await runRecorder(JSON.parse(saved) as ProofRecord, 2, base);
    assert.equal(resumed.pairs.length, 2);
    assert.equal(resumed.unrecorded, 0);
    assert.equal(new Set(resumed.pairs.flatMap((p) => [p.real.hash, p.fake.hash])).size, 4);
  });

  void it('counts a send that was mined but never saved', async function () {
    let saved = '';
    const base = deps({ save: (r) => (saved = JSON.stringify(r)) });
    const dies = { ...base, observe: () => Promise.reject(new Error('lost connection')) };
    await assert.rejects(runRecorder(empty(), 1, dies), /lost connection/u);
    const resumed = await runRecorder(JSON.parse(saved) as ProofRecord, 1, base);
    assert.equal(resumed.unrecorded, 1);
    assert.equal(resumed.pairs.length, 1);
  });

  void it('reports a pair that differs', function () {
    const a: Footprint = { status: 'success', gas: 100, work: 60, bytes: 10, events: 2, shape: 'x y' };
    assert.deepEqual(differences(a, { ...a, gas: 112 }), []); // random calldata only
    assert.deepEqual(differences(a, { ...a, work: 61, shape: 'x z' }), ['work', 'shape']);
    const send = (footprint: Footprint) => ({ hash: '0x' as const, footprint });
    const pair = { first: 'real' as const, real: send(a), fake: send({ ...a, events: 3 }) };
    assert.equal(mismatches({ ...empty(), pairs: [pair] }), 1);
  });

  void it('uses the same footprint code on the site', function () {
    assert.equal(readFileSync('web/src/lib/footprint.ts', 'utf8'), readFileSync('lib/footprint.ts', 'utf8'));
  });
});
