import { type ProofRecord, type RecordedSend, differences, footprint } from './footprint.js';

// The running record: sends the same kind of transfer with the real and the fake PIN, over and over,
// and writes down what an observer can measure. The chain, Zama and the file are passed in, so the
// tests run this exact loop on a local chain.

export type Kind = 'real' | 'fake';
type Hash = `0x${string}`;

export type RecorderDeps = {
  /** Creates, sets up and funds a vault, or finishes one that was interrupted. */
  prepare: (kind: Kind, existing: Hash | undefined, created: (vault: Hash) => void) => Promise<Hash>;
  hasPending: (vault: Hash) => Promise<boolean>;
  /** One request, typed with this kind's PIN. `sent` runs as soon as the hash is known. */
  send: (kind: Kind, vault: Hash) => Promise<Hash>;
  observe: (hash: Hash) => Promise<Parameters<typeof footprint>>;
  /** Two guardians stop the pending transfer, so the next one can be sent. */
  cancel: (vault: Hash) => Promise<void>;
  readAlarm: (vault: Hash) => Promise<boolean>;
  save: (record: ProofRecord) => void;
  log: (text: string) => void;
  coin?: () => boolean;
};

const other = (kind: Kind): Kind => (kind === 'real' ? 'fake' : 'real');

/** Every pair that differs, mismatches included in the published record. */
export function mismatches(record: ProofRecord): number {
  return record.pairs.filter((p) => differences(p.real.footprint, p.fake.footprint).length > 0).length;
}

export async function runRecorder(record: ProofRecord, target: number, deps: RecorderDeps): Promise<ProofRecord> {
  const { save, log } = deps;
  for (const kind of ['real', 'fake'] as const) {
    const existing = record.vaults[kind];
    const vault = await deps.prepare(kind, existing, (address) => {
      record.vaults[kind] = address;
      save(record);
    });
    // Left over from an interrupted run: stop it, and count it if its hash never reached the file.
    if (await deps.hasPending(vault)) {
      if (record.open?.[kind] === undefined) record.unrecorded++;
      log(`stopping a transfer left pending in the ${kind} vault`);
      await deps.cancel(vault);
      save(record);
    }
  }
  const vaultOf = (kind: Kind) => record.vaults[kind] as Hash;

  while (record.pairs.length < target) {
    record.open ??= { first: (deps.coin ?? (() => Math.random() < 0.5))() ? 'real' : 'fake' };
    const open = record.open;
    for (const kind of [open.first, other(open.first)]) {
      if (open[kind] !== undefined) continue;
      const hash = await deps.send(kind, vaultOf(kind));
      const sent: RecordedSend = { hash, footprint: footprint(...(await deps.observe(hash))) };
      open[kind] = sent;
      save(record);
      if (sent.footprint.status !== 'success') throw new Error(`the ${kind} send failed on-chain: ${hash}`);
      await deps.cancel(vaultOf(kind));
    }
    const { first, real, fake } = open;
    if (real === undefined || fake === undefined) throw new Error('pair incomplete');
    record.pairs.push({ first, real, fake });
    delete record.open;
    save(record);
    const diff = differences(real.footprint, fake.footprint);
    log(
      `pair ${String(record.pairs.length)}/${String(target)}: gas ${String(real.footprint.gas)} / ${String(fake.footprint.gas)}, ` +
        (diff.length === 0 ? 'no difference' : `DIFFERENT: ${diff.join(', ')}`),
    );
  }

  const [real, fake] = [await deps.readAlarm(vaultOf('real')), await deps.readAlarm(vaultOf('fake'))];
  record.alarms = { real, fake, checkedAt: new Date().toISOString() };
  save(record);
  return record;
}
