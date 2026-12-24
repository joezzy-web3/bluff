// One round of the pool's helper, with every outside call passed in so it can be tested alone.
//
// When anyone pays in, every wallet that joined gets a collect, in a random order: which one the money was
// for never shows. The helper holds nothing, can't choose where money goes, and can be replaced by anyone
// calling collect themselves.

export type RoundDeps = {
  vaults: () => Promise<string[]>;
  /** How many notes this wallet still has to pass, at most 16. */
  waiting: (vault: string) => Promise<number>;
  /** Sends one collect and answers when it's on its way. */
  collect: (vault: string, notes: number) => Promise<void>;
  /** Collects left in today's gas budget. */
  budget: () => Promise<number>;
  spend: (count: number) => Promise<unknown>;
  random: () => number; // 0 up to 1
};

export const MOST_PER_ROUND = 12;

export async function runRound(d: RoundDeps): Promise<{ sent: number; left: number }> {
  const behind = (
    await Promise.all((await d.vaults()).map(async (vault) => ({ vault, notes: await d.waiting(vault).catch(() => 0) })))
  ).filter((v) => v.notes > 0);
  for (let i = behind.length - 1; i > 0; i--) {
    const j = Math.floor(d.random() * (i + 1));
    [behind[i], behind[j]] = [behind[j], behind[i]];
  }
  const now = behind.slice(0, Math.min(MOST_PER_ROUND, await d.budget()));
  let sent = 0;
  try {
    for (const { vault, notes } of now) {
      await d.collect(vault, notes);
      sent++;
    }
  } finally {
    if (sent > 0) await d.spend(sent);
  }
  return { sent, left: behind.length - sent };
}
