// What an outside observer can measure about one send. Used by the recorder (npm run record) and by
// the Verify page; lib/footprint.ts and web/src/lib/footprint.ts are the same file, and a test
// keeps them equal.

import { keccak256, toHex } from 'viem';

export type Footprint = {
  status: string;
  /** Gas used, exactly as the chain reports it. */
  gas: number;
  /** Gas without the price of the calldata bytes. Zero bytes are cheaper than others, and ciphertext
   * is random, so two sends of any kind can differ by a few units there. */
  work: number;
  /** Calldata size in bytes. */
  bytes: number;
  /** Number of events. */
  events: number;
  /** Hash of every event in order: emitter (the vault's own address masked), name, topic count, data size. */
  shape: string;
};

type TxLike = { input: string };
type ReceiptLike = {
  status: string;
  gasUsed: bigint;
  to?: string | null;
  logs: readonly { address: string; topics: readonly string[]; data: string }[];
};

const ZERO_BYTE_GAS = 4;
const BYTE_GAS = 16;

export function footprint(tx: TxLike, receipt: ReceiptLike): Footprint {
  const bytes = tx.input.slice(2).match(/../gu) ?? [];
  const zeros = bytes.filter((b) => b === '00').length;
  const gas = Number(receipt.gasUsed);
  const vault = receipt.to?.toLowerCase();
  const shape = receipt.logs.map((l) => {
    const who = l.address.toLowerCase() === vault ? 'vault' : l.address.toLowerCase();
    return `${who}:${l.topics[0] ?? ''}:${String(l.topics.length)}:${String(l.data.length)}`;
  });
  return {
    status: receipt.status,
    gas,
    work: gas - zeros * ZERO_BYTE_GAS - (bytes.length - zeros) * BYTE_GAS,
    bytes: bytes.length,
    events: receipt.logs.length,
    shape: keccak256(toHex(shape.join(' '))).slice(0, 18),
  };
}

/** The fields on which two sends differ. Raw gas is left out: `work` is the part the vault controls. */
export function differences(a: Footprint, b: Footprint): (keyof Footprint)[] {
  return (['status', 'work', 'bytes', 'events', 'shape'] as const).filter((k) => a[k] !== b[k]);
}

export type RecordedSend = {
  hash: `0x${string}`;
  footprint: Footprint;
  /** Zama transactions ahead of this one in its block. */
  neighbours?: number;
};
export type Pair = { real: RecordedSend; fake: RecordedSend; first: 'real' | 'fake' };

/** Zama meters every app's work per block (HCULimit). The first transaction to use a block resets that
 * meter, and later ones skip the step, which saves exactly this much gas. */
const METER_RESET_GAS = 4;

/** `same`: no difference. `shared`: the only difference is the meter step, and the cheaper send is the
 * one with a neighbour ahead of it in the block. `different`: anything else. */
export function verdict(a: RecordedSend, b: RecordedSend): 'same' | 'shared' | 'different' {
  const diff = differences(a.footprint, b.footprint);
  if (diff.length === 0) return 'same';
  const [low, high] = a.footprint.work < b.footprint.work ? [a, b] : [b, a];
  const meterOnly =
    diff.length === 1 &&
    diff[0] === 'work' &&
    high.footprint.work - low.footprint.work === METER_RESET_GAS &&
    (low.neighbours ?? 0) > 0 &&
    high.neighbours === 0;
  return meterOnly ? 'shared' : 'different';
}

/** How many pairs got each verdict. */
export function tally(pairs: readonly Pair[]) {
  const count = { same: 0, shared: 0, different: 0 };
  for (const p of pairs) count[verdict(p.real, p.fake)]++;
  return count;
}

export type ProofRecord = {
  chainId: number;
  /** The factory that made both vaults. A new one starts a new record; git keeps the old one. */
  factory?: `0x${string}`;
  /** Two vaults, because an alarm stays on: one only ever gets the real PIN, the other the fake. */
  vaults: { real?: `0x${string}`; fake?: `0x${string}` };
  pairs: Pair[];
  /** A pair whose second send has not happened yet. */
  open?: { first: 'real' | 'fake'; real?: RecordedSend; fake?: RecordedSend };
  /** Sends that were mined but lost to a crash before they were saved. Shown, never hidden. */
  unrecorded: number;
  /** What the alert contact decrypted after the last run. */
  alarms?: { real: boolean; fake: boolean; checkedAt: string };
};
