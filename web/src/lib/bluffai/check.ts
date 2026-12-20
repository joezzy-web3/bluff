import type { Alert } from "./message";

// What Bluff AI does for one vault, with every outside call passed in so it can be tested alone.
// It never moves money: it can only tell family, confirm a Stop a human started and, late in the
// hold with nobody acting, start one itself.

export type VaultView = { hasPending: boolean; releaseAt?: number; aiIsGuardian: boolean; aiIsContact: boolean };

export type Deps = {
  view: () => Promise<VaultView>;
  decrypt: () => Promise<{ raised: boolean; alert?: Omit<Alert, "vault"> }>;
  stopState: () => Promise<{ openId?: bigint; aiApproved: boolean }>;
  approve: (id: bigint) => Promise<void>;
  proposeStop: () => Promise<void>;
  claimAlert: (releaseAt: number) => Promise<boolean>;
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
  if (!view.hasPending || view.releaseAt === undefined) return { state: "idle" };

  const { raised, alert } = await d.decrypt();
  if (!raised) return { state: "clear" };
  const out: Outcome = { state: "alarm" };

  // 1. Tell family once per alarm, however many checks run.
  if (await d.claimAlert(view.releaseAt)) {
    const text = await d.write({ vault, ...alert });
    const chats = await d.chats();
    const sent = await Promise.all(chats.map((c) => d.send(c, text)));
    out.alerted = sent.filter(Boolean).length;
  }

  // 2. Help stop the transfer, if Bluff AI is one of the guardians.
  if (view.aiIsGuardian) {
    const stop = await d.stopState();
    if (stop.openId !== undefined) {
      if (!stop.aiApproved) {
        await d.approve(stop.openId); // a human started it: confirm (2 of 3)
        out.stop = "confirmed";
      }
    } else if (d.autoStopAt > 0) {
      // Nobody has started a Stop. Late in the hold, Bluff AI starts one so a human can confirm.
      const seen = (await d.firstSeen(view.releaseAt)) ?? d.now();
      const nowS = d.now() / 1000;
      const total = view.releaseAt - seen / 1000;
      const elapsed = nowS - seen / 1000;
      if (total > 0 && elapsed >= d.autoStopAt * total) {
        await d.proposeStop();
        out.stop = "started";
      } else out.stop = "waiting";
    }
  }
  return out;
}
