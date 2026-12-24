// One round of the pool's helper, with every outside call passed in so it can be tested alone.
//
// It runs on a timer, never because somebody paid in. Every wallet with something to pass gets a collect,
// in a random order: which one the money was for never shows. The helper holds nothing, can't choose where
// money goes, and can be replaced by anyone calling collect themselves.

const HOUR = 3_600_000;
export const MOST_PER_ROUND = 12;
/** After this many rounds in a day it slows to one an hour, so a flood of tiny deposits can't empty its gas. */
export const QUICK_ROUNDS = 24;
export const FULL = 16; // the most notes one collect passes: worth doing at any time

export type Pace = { rounds: number; last: number };

export type RoundDeps = {
  vaults: () => Promise<string[]>;
  /** How many notes this wallet still has to pass, at most 16. */
  waiting: (vault: string) => Promise<number>;
  /** Sends one collect and answers when it's on its way. */
  collect: (vault: string, notes: number) => Promise<void>;
  /** Today's rounds so far, and when the last one was. */
  pace: () => Promise<Pace>;
  setPace: (pace: Pace) => Promise<unknown>;
  now: () => number;
  random: () => number; // 0 up to 1
};

export async function runRound(d: RoundDeps): Promise<{ sent: number; left: number }> {
  const behind = (
    await Promise.all((await d.vaults()).map(async (vault) => ({ vault, notes: await d.waiting(vault).catch(() => 0) })))
  ).filter((v) => v.notes > 0);
  const { rounds, last } = await d.pace();
  const full = behind.some((v) => v.notes >= FULL);
  if (behind.length === 0 || (rounds >= QUICK_ROUNDS && !full && d.now() - last < HOUR)) return { sent: 0, left: behind.length };
  await d.setPace({ rounds: rounds + 1, last: d.now() }); // first, so a round that fails still counts

  for (let i = behind.length - 1; i > 0; i--) {
    const j = Math.floor(d.random() * (i + 1));
    [behind[i], behind[j]] = [behind[j], behind[i]];
  }
  let sent = 0;
  for (const { vault, notes } of behind.slice(0, MOST_PER_ROUND)) {
    await d.collect(vault, notes);
    sent++;
  }
  return { sent, left: behind.length - sent };
}
