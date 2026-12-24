import type { PublicClient } from 'viem';

import { differences, footprint, type ProofRecord, type RecordedSend, verdict } from './footprint.js';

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
  neighbours: (hash: Hash) => Promise<number>;
  /** Two guardians stop the pending transfer, so the next one can be sent. */
  cancel: (vault: Hash) => Promise<void>;
  readAlarm: (vault: Hash) => Promise<boolean>;
  save: (record: ProofRecord) => void;
  log: (text: string) => void;
  coin?: () => boolean;
};

const other = (kind: Kind): Kind => (kind === 'real' ? 'fake' : 'real');

/** Zama transactions ahead of `hash` in its block: they log from the same contracts as our send does. */
export async function countNeighbours(client: PublicClient, hash: Hash): Promise<number> {
  const mine = await client.getTransactionReceipt({ hash });
  const shared = new Set(mine.logs.map((l) => l.address.toLowerCase()).filter((a) => a !== mine.to?.toLowerCase()));
  const block = await client.getBlock({ blockNumber: mine.blockNumber });
  let count = 0;
  for (const earlier of block.transactions.slice(0, mine.transactionIndex)) {
    const receipt = await client.getTransactionReceipt({ hash: earlier });
    if (receipt.logs.some((l) => shared.has(l.address.toLowerCase()))) count++;
  }
  return count;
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

  // Sends recorded before neighbours were counted.
  for (const sent of record.pairs
    .flatMap((p) => [p.real, p.fake])
    .concat(record.open?.real ?? [], record.open?.fake ?? [])) {
    if (sent.neighbours !== undefined) continue;
    sent.neighbours = await deps.neighbours(sent.hash);
    save(record);
  }

  while (record.pairs.length < target) {
    record.open ??= { first: (deps.coin ?? (() => Math.random() < 0.5))() ? 'real' : 'fake' };
    const open = record.open;
    for (const kind of [open.first, other(open.first)]) {
      if (open[kind] !== undefined) continue;
      const hash = await deps.send(kind, vaultOf(kind));
      const sent: RecordedSend = { hash, footprint: footprint(...(await deps.observe(hash))) };
      open[kind] = sent;
      save(record);
      sent.neighbours = await deps.neighbours(hash);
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
        {
          same: 'no difference',
          shared: 'shared a block with another Zama app',
          different: `DIFFERENT: ${diff.join(', ')}`,
        }[verdict(real, fake)],
    );
  }

  const [real, fake] = [await deps.readAlarm(vaultOf('real')), await deps.readAlarm(vaultOf('fake'))];
  record.alarms = { real, fake, checkedAt: new Date().toISOString() };
  save(record);
  return record;
}
