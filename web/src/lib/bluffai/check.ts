import type { Alert } from "./message";

// What Bluff AI does for one vault, with every outside call passed in so it can be tested alone.
// It never moves money: it can only tell family, confirm a Stop a human started and, late in the
// hold with nobody acting, start one itself.

export type VaultView = {
  aiIsGuardian: boolean;
  aiIsContact: boolean;
  /** No send and no balance look yet: the alarm can't be on, and nobody may read it. */
  untouched: boolean;
  /** The alarm's handle. Every send and every look makes a new one, so the same handle means nothing new. */
  latch: string;
  /** Set while a payment waits. */
  releaseAt?: number;
};

const CHANGE =
  "⚠️ Bluff: someone asked to replace a guardian of a wallet you watch. If it wasn't your friend, their key may be " +
  "stolen. Bluff AI has objected; a guardian should object too, on the Guardian page. That cancels it.\n" +
  "https://bluffvault.vercel.app/guardian?vault=";

/** `forced`: the latest payment used a wrong PIN. The alarm stays on after an incident; this doesn't. */
type Reading = { raised: boolean; forced: boolean; alert?: Omit<Alert, "vault" | "pending"> };

export type Deps = {
  view: () => Promise<VaultView>;
  decrypt: () => Promise<Reading>;
  /** What this handle said when it was decrypted before, if it was. */
  known: (latch: string) => Promise<{ raised: boolean; forced: boolean } | undefined>;
  remember: (latch: string, raised: boolean, forced: boolean) => Promise<unknown>;
  /** When this alarm was first seen. It lasts until a check finds the alarm off. */
  incident: () => Promise<number>;
  endIncident: () => Promise<unknown>;
  stopState: () => Promise<{ openId?: bigint; aiApproved: boolean }>;
  approve: (id: bigint) => Promise<void>;
  proposeStop: () => Promise<void>;
  /** Remember this vault for the 5-minute check. */
  watch: () => Promise<unknown>;
  /** True for one check at a time, and never again once this person has been told. */
  claim: (event: string, chatId: string) => Promise<boolean>;
  settle: (event: string, chatId: string, sent: boolean) => Promise<void>;
  /** Guardian replacements the owner's key asked for since the last check, and marking them as seen. */
  changes: () => Promise<{ ids: bigint[]; done: () => Promise<unknown> }>;
  veto: (id: bigint) => Promise<void>;
  /** True a few times a day: one vault must not drain the gas that protects every other. */
  budget: (kind: "object" | "stop") => Promise<boolean>;
  firstSeen: (releaseAt: number) => Promise<number | undefined>;
  /** Everyone on the family list, and when they start hearing about new alarms (ms). */
  members: () => Promise<{ chatId: string; from: number }[]>;
  write: (alert: Alert) => Promise<string>;
  send: (chatId: string, text: string) => Promise<boolean>;
  now: () => number;
  autoStopAt: number;
};

export type Outcome = {
  state: "not-watched" | "idle" | "clear" | "alarm";
  alerted?: number; // family chats reached this time
  stop?: "confirmed" | "started" | "waiting";
  vetoed?: number;
};

export async function checkVault(vault: `0x${string}`, d: Deps): Promise<Outcome> {
  const view = await d.view();
  if (!view.aiIsContact) return { state: "not-watched" };
  await d.watch(); // first, so a check that fails below is tried again
  try {
    const out = await checkAlarm(vault, view, d);
    const vetoed = await checkChanges(vault, view, d);
    return vetoed > 0 ? { ...out, vetoed } : out;
  } catch (e) {
    await checkChanges(vault, view, d).catch(() => 0); // Zama being slow must not hide a takeover
    throw e;
  }
}

/**
 * With a stolen key a thief can ask to replace a guardian, and wait. Bluff AI objects once, which restarts
 * the wait, and tells the family; one more guardian's objection kills it. An owner who really lost their
 * guardians still gets there, a little later.
 */
async function checkChanges(vault: `0x${string}`, view: VaultView, d: Deps): Promise<number> {
  if (!view.aiIsGuardian) return 0;
  const { ids, done } = await d.changes();
  for (const id of ids) {
    if (!(await d.budget("object"))) return 0; // not marked as seen: tomorrow's checks pick it up
    await d.veto(id);
    const heard = (await d.members()).filter((m) => m.from <= d.now());
    await Promise.all(heard.map((m) => d.send(m.chatId, CHANGE + vault)));
  }
  await done();
  return ids.length;
}

async function checkAlarm(vault: `0x${string}`, view: VaultView, d: Deps): Promise<Outcome> {
  if (view.untouched) return { state: "idle" };

  let said = await d.known(view.latch);
  let reading: Reading | undefined;
  if (said === undefined) {
    said = reading = await d.decrypt();
    await d.remember(view.latch, said.raised, said.forced);
    if (!said.raised) await d.endIncident();
  }
  if (!said.raised) return { state: "clear" };
  const out: Outcome = { state: "alarm" };
  // Only a forced payment counts: after an incident the owner's real ones must go through.
  const releaseAt = said.forced ? view.releaseAt : undefined;

  // 1. Tell each person once when the alarm goes off, and once more if a forced payment then waits. A
  //    message that didn't arrive is tried again at the next check. Someone who joined later isn't told
  //    about an alarm that was already on: whoever holds the owner's phone could add themselves.
  const since = await d.incident();
  const alarm = `alarm-${String(since)}`;
  const seen = releaseAt === undefined ? since : ((await d.firstSeen(releaseAt)) ?? d.now());
  const event = releaseAt === undefined ? alarm : String(releaseAt);
  const chats = (await d.members()).filter((m) => m.from <= seen).map((m) => m.chatId);
  const claimed = await Promise.all(chats.map((c) => d.claim(event, c)));
  const due = chats.filter((_, i) => claimed[i]);
  if (due.length > 0) {
    let text: string;
    try {
      reading ??= await d.decrypt();
      text = await d.write({ vault, pending: releaseAt !== undefined, ...reading.alert });
    } catch (e) {
      await Promise.all(due.map((c) => d.settle(event, c, false)));
      throw e;
    }
    const sent = await Promise.all(
      due.map(async (c) => {
        const ok = await d.send(c, text);
        await d.settle(event, c, ok);
        // Hearing about the payment covers the alarm too: no second message once it has left.
        if (ok && event !== alarm) await d.settle(alarm, c, true);
        return ok;
      }),
    );
    out.alerted = sent.filter(Boolean).length;
  }

  // 2. Help stop the transfer, if one waits and Bluff AI is one of the guardians.
  if (view.aiIsGuardian && releaseAt !== undefined) {
    const stop = await d.stopState();
    if (stop.openId !== undefined) {
      if (!stop.aiApproved && (await d.budget("stop"))) {
        await d.approve(stop.openId); // a human started it: confirm (2 of 3)
        out.stop = "confirmed";
      }
    } else if (d.autoStopAt > 0) {
      // Nobody has started a Stop. Late in the hold, Bluff AI starts one so a human can confirm.
      const nowS = d.now() / 1000;
      const total = releaseAt - seen / 1000;
      const elapsed = nowS - seen / 1000;
      if (total > 0 && elapsed >= d.autoStopAt * total && (await d.budget("stop"))) {
        await d.proposeStop();
        out.stop = "started";
      } else out.stop = "waiting";
    }
  }
  return out;
}
