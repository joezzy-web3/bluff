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

type Reading = { raised: boolean; alert?: Omit<Alert, "vault" | "pending"> };

export type Deps = {
  view: () => Promise<VaultView>;
  decrypt: () => Promise<Reading>;
  /** What this handle said when it was decrypted before, if it was. */
  known: (latch: string) => Promise<boolean | undefined>;
  remember: (latch: string, raised: boolean) => Promise<unknown>;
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
  firstSeen: (releaseAt: number) => Promise<number | undefined>;
  chats: () => Promise<string[]>;
  write: (alert: Alert) => Promise<string>;
  send: (chatId: string, text: string) => Promise<boolean>;
  now: () => number;
  autoStopAt: number;
};

export type Outcome = {
  state: "not-watched" | "idle" | "clear" | "alarm";
  alerted?: number; // family chats reached this time
  stop?: "confirmed" | "started" | "waiting";
};

export async function checkVault(vault: `0x${string}`, d: Deps): Promise<Outcome> {
  const view = await d.view();
  if (!view.aiIsContact) return { state: "not-watched" };
  await d.watch(); // first, so a check that fails below is tried again
  if (view.untouched) return { state: "idle" };

  let raised = await d.known(view.latch);
  let reading: Reading | undefined;
  if (raised === undefined) {
    reading = await d.decrypt();
    raised = reading.raised;
    await d.remember(view.latch, raised);
    if (!raised) await d.endIncident();
  }
  if (!raised) return { state: "clear" };
  const out: Outcome = { state: "alarm" };
  const { releaseAt } = view;

  // 1. Tell each person once when the alarm goes off, and once more if a payment then waits. A
  //    message that didn't arrive is tried again at the next check, and someone who joins later is
  //    told too.
  const alarm = `alarm-${String(await d.incident())}`;
  const event = releaseAt === undefined ? alarm : String(releaseAt);
  const chats = await d.chats();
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
    const seen = (await d.firstSeen(releaseAt)) ?? d.now();
    const stop = await d.stopState();
    if (stop.openId !== undefined) {
      if (!stop.aiApproved) {
        await d.approve(stop.openId); // a human started it: confirm (2 of 3)
        out.stop = "confirmed";
      }
    } else if (d.autoStopAt > 0) {
      // Nobody has started a Stop. Late in the hold, Bluff AI starts one so a human can confirm.
      const nowS = d.now() / 1000;
      const total = releaseAt - seen / 1000;
      const elapsed = nowS - seen / 1000;
      if (total > 0 && elapsed >= d.autoStopAt * total) {
        await d.proposeStop();
        out.stop = "started";
      } else out.stop = "waiting";
    }
  }
  return out;
}
