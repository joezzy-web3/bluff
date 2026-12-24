// Who checks a wallet, and for how long. Zama can take minutes to open an alarm, so a check may run for
// most of the five minutes a function gets. One check at a time per wallet, at most one more waiting
// behind it, and a wallet whose alarm won't open is tried less often, so it can't use up the site's hours.

/** What one function run may take, in ms. The routes say the same in seconds. */
export const RUN_MS = 300_000;
/** Kept back from the decryption for what follows it: the messages, and a Stop on-chain. */
const AFTERWARDS_MS = 45_000;
export const decryptMs = (msLeft: number) => Math.min(240_000, msLeft - AFTERWARDS_MS);

const QUICK_TRIES = 12;
const REST_S = 20 * 60 - 30;

export type Turn = {
  lock: () => Promise<boolean>;
  unlock: () => Promise<unknown>;
  /** Takes the one place in the queue behind a running check. */
  queue: () => Promise<boolean>;
  leaveQueue: () => Promise<unknown>;
  tries: () => Promise<number>;
  setTries: (n: number) => Promise<unknown>;
  resting: () => Promise<boolean>;
  rest: (seconds: number) => Promise<unknown>;
  sleep: (ms: number) => Promise<unknown>;
  now: () => number;
};

/** `from`: the wallet just used ("ping"), which waits its turn, or the timer, which comes back anyway. */
export async function takeTurn(t: Turn, from: "ping" | "timer", run: (msLeft: number) => Promise<string>): Promise<string> {
  const end = t.now() + RUN_MS;
  if (from === "timer" && (await t.resting())) return "resting";
  if (!(await t.lock())) {
    if (from === "timer" || !(await t.queue())) return "busy";
    try {
      do {
        await t.sleep(5_000);
        if (decryptMs(end - t.now()) < 30_000) return "busy"; // too late to be useful: the timer is next
      } while (!(await t.lock()));
    } finally {
      await t.leaveQueue();
    }
  }
  try {
    const state = await run(end - t.now());
    if ((await t.tries()) > 0) await Promise.all([t.setTries(0), t.rest(0)]);
    return state;
  } catch (e) {
    const tries = (await t.tries()) + 1;
    await t.setTries(tries);
    if (tries >= QUICK_TRIES) await t.rest(REST_S);
    throw e;
  } finally {
    await t.unlock();
  }
}
