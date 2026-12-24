// Bluff AI's decisions, with every outside call faked. Run: npm run test:bluff-ai
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { checkVault } from "../src/lib/bluffai/check.ts";

const VAULT = "0x4639000000000000000000000000000000007877";
const HOUR = 3600_000;
const VIEW = { aiIsGuardian: true, aiIsContact: true, untouched: false, latch: "0x1" };

/** A world where the alarm is on, a transfer is pending for 24 h, and two family chats are listed. */
function world(over = {}) {
  const calls = { sent: [], approved: [], proposed: 0, watched: 0, claimed: new Set(), known: new Map(), vetoed: [], incident: undefined };
  const start = 1_800_000_000_000;
  const deps = {
    view: async () => ({ ...VIEW, releaseAt: start / 1000 + 24 * 3600 }),
    known: async (h) => calls.known.get(h),
    remember: async (h, raised, forced) => void calls.known.set(h, { raised, forced }),
    changes: async () => ({ ids: [], done: async () => undefined }),
    veto: async (id) => void calls.vetoed.push(id),
    incident: async () => (calls.incident ??= start),
    endIncident: async () => void (calls.incident = undefined),
    decrypt: async () => ({ raised: true, forced: true, alert: { note: "Call the police.", latest: { lat: 6.43, lon: 3.42 } } }),
    stopState: async () => ({ openId: undefined, aiApproved: false }),
    approve: async (id) => void calls.approved.push(id),
    proposeStop: async () => void calls.proposed++,
    watch: async () => void calls.watched++,
    claim: async (r, chat) => (calls.claimed.has(`${r}:${chat}`) ? false : (calls.claimed.add(`${r}:${chat}`), true)),
    settle: async (r, chat, sent) => void calls.claimed[sent ? "add" : "delete"](`${r}:${chat}`),
    firstSeen: async () => start,
    chats: async () => ["111", "222"],
    write: async (a) => `ALERT ${a.vault} ${a.note}`,
    send: async (chat, text) => (calls.sent.push([chat, text]), true),
    now: () => start + HOUR,
    autoStopAt: 0.75,
    ...over,
  };
  return { deps, calls };
}

void describe("Bluff AI", () => {
  void it("ignores vaults it doesn't watch", async () => {
    const { deps, calls } = world({ view: async () => ({ ...VIEW, releaseAt: 1, aiIsContact: false }) });
    assert.deepEqual(await checkVault(VAULT, deps), { state: "not-watched" });
    assert.equal(calls.sent.length + calls.watched, 0);
  });

  void it("does nothing for a wallet nobody has used yet", async () => {
    const { deps, calls } = world({ view: async () => ({ ...VIEW, untouched: true }) });
    assert.equal((await checkVault(VAULT, deps)).state, "idle");
    assert.equal(calls.sent.length, 0);
  });

  void it("stays silent when the real PIN was used", async () => {
    const { deps, calls } = world({ decrypt: async () => ({ raised: false, forced: false }) });
    assert.equal((await checkVault(VAULT, deps)).state, "clear");
    assert.equal(calls.sent.length, 0);
    assert.equal(calls.proposed, 0);
  });

  void it("messages every family chat once per alarm, with the note", async () => {
    const { deps, calls } = world();
    const first = await checkVault(VAULT, deps);
    assert.equal(first.alerted, 2);
    assert.match(calls.sent[0][1], /Call the police/u);
    const second = await checkVault(VAULT, deps); // the sweep runs again
    assert.equal(second.alerted, undefined);
    assert.equal(calls.sent.length, 2);
  });

  void it("tries again for whoever Telegram missed, without repeating to the rest", async () => {
    let down = true;
    const got = [];
    const { deps } = world({ send: async (chat) => (chat === "222" && down ? false : (got.push(chat), true)) });
    assert.equal((await checkVault(VAULT, deps)).alerted, 1);
    down = false;
    assert.equal((await checkVault(VAULT, deps)).alerted, 1);
    assert.equal((await checkVault(VAULT, deps)).alerted, undefined);
    assert.deepEqual(got, ["111", "222"]);
  });

  void it("tells someone who joins after the alarm went off", async () => {
    const list = [];
    const { deps, calls } = world({ chats: async () => [...list] });
    assert.equal((await checkVault(VAULT, deps)).alerted, undefined);
    list.push("333");
    assert.equal((await checkVault(VAULT, deps)).alerted, 1);
    assert.equal(calls.sent.length, 1);
  });

  void it("keeps watching a vault when the check itself fails", async () => {
    const { deps, calls } = world({ decrypt: () => Promise.reject(new Error("Zama is slow")) });
    await assert.rejects(checkVault(VAULT, deps), /slow/u);
    assert.equal(calls.watched, 1);
  });

  void it("confirms a Stop a human guardian started", async () => {
    const { deps, calls } = world({ stopState: async () => ({ openId: 7n, aiApproved: false }) });
    assert.equal((await checkVault(VAULT, deps)).stop, "confirmed");
    assert.deepEqual(calls.approved, [7n]);
  });

  void it("doesn't confirm twice", async () => {
    const { deps, calls } = world({ stopState: async () => ({ openId: 7n, aiApproved: true }) });
    assert.equal((await checkVault(VAULT, deps)).stop, undefined);
    assert.equal(calls.approved.length, 0);
  });

  void it("never starts a Stop early: it waits for a human", async () => {
    const { deps, calls } = world(); // 1 h into a 24 h hold
    assert.equal((await checkVault(VAULT, deps)).stop, "waiting");
    assert.equal(calls.proposed, 0);
  });

  void it("starts a Stop itself late in the hold if nobody acted", async () => {
    const start = 1_800_000_000_000;
    const { deps, calls } = world({ now: () => start + 19 * HOUR });
    assert.equal((await checkVault(VAULT, deps)).stop, "started");
    assert.equal(calls.proposed, 1);
  });

  void it("never starts one when the late Stop is switched off", async () => {
    const start = 1_800_000_000_000;
    const { deps, calls } = world({ now: () => start + 23 * HOUR, autoStopAt: 0 });
    assert.equal((await checkVault(VAULT, deps)).stop, undefined);
    assert.equal(calls.proposed, 0);
  });

  void it("only alerts family when it isn't a guardian", async () => {
    const { deps, calls } = world({
      view: async () => ({ ...VIEW, releaseAt: 1_800_086_400, aiIsGuardian: false }),
    });
    const out = await checkVault(VAULT, deps);
    assert.equal(out.alerted, 2);
    assert.equal(out.stop, undefined);
    assert.equal(calls.proposed + calls.approved.length, 0);
  });

  void it("alerts on a balance look, before any payment, and once more when a payment waits", async () => {
    let view = { ...VIEW, latch: "0xa" };
    const { deps, calls } = world({ view: async () => view, write: async (a) => (a.pending ? "PAYMENT" : "ALARM") });
    assert.deepEqual(await checkVault(VAULT, deps), { state: "alarm", alerted: 2 });
    view = { ...view, latch: "0xb" }; // made to look again: the same alarm, so no new message
    assert.equal((await checkVault(VAULT, deps)).alerted, undefined);
    view = { ...view, latch: "0xc", releaseAt: 1_800_086_400 }; // then made to pay
    assert.equal((await checkVault(VAULT, deps)).alerted, 2);
    view = { ...view, latch: "0xd", releaseAt: undefined }; // and it left
    assert.equal((await checkVault(VAULT, deps)).alerted, undefined);
    assert.deepEqual(calls.sent.map((s) => s[1]), ["ALARM", "ALARM", "PAYMENT", "PAYMENT"]);
  });

  void it("sends one message, not two, when the first sign is a payment that then leaves", async () => {
    let view = { ...VIEW, latch: "0xa", releaseAt: 1_800_086_400 };
    const { deps, calls } = world({ view: async () => view });
    await checkVault(VAULT, deps);
    view = { ...view, latch: "0xb", releaseAt: undefined };
    await checkVault(VAULT, deps);
    assert.equal(calls.sent.length, 2); // two people, one message each
  });

  void it("decrypts each alarm handle once, and alerts again after a reset", async () => {
    let view = { ...VIEW, latch: "0xa" };
    let [raised, times, t] = [true, 0, 1];
    const { deps, calls } = world({
      view: async () => view,
      decrypt: async () => (times++, { raised, forced: raised, alert: {} }),
      incident: async () => (calls.incident ??= t++),
    });
    for (let i = 0; i < 3; i++) await checkVault(VAULT, deps);
    assert.equal(times, 1);
    [view, raised] = [{ ...view, latch: "0xb" }, false]; // guardians reset it
    assert.equal((await checkVault(VAULT, deps)).state, "clear");
    [view, raised] = [{ ...view, latch: "0xc" }, true];
    assert.equal((await checkVault(VAULT, deps)).alerted, 2);
  });

  void it("after an incident, leaves the owner's real payments alone", async () => {
    const { deps, calls } = world({
      decrypt: async () => ({ raised: true, forced: false, alert: {} }),
      stopState: async () => ({ openId: 7n, aiApproved: false }), // one guardian tries to block it
      now: () => 1_800_000_000_000 + 23 * HOUR,
    });
    const out = await checkVault(VAULT, deps);
    assert.equal(out.stop, undefined);
    assert.equal(calls.approved.length + calls.proposed, 0);
    assert.equal(calls.claimed.has("1800086400:111"), false); // told about the alarm, not about this payment
  });

  void it("objects to a guardian change made with the owner's key alone, and tells the family once", async () => {
    let ids = [3n];
    for (const over of [{}, { view: async () => ({ ...VIEW, untouched: true }) }]) {
      ids = [3n];
      const { deps, calls } = world({
        decrypt: () => Promise.reject(new Error("Zama is slow")),
        changes: async () => ({ ids, done: async () => void (ids = []) }),
        ...over,
      });
      await checkVault(VAULT, deps).catch(() => undefined);
      await checkVault(VAULT, deps).catch(() => undefined);
      assert.deepEqual(calls.vetoed, [3n]);
      assert.equal(calls.sent.length, 2);
      assert.match(calls.sent[0][1], /replace a guardian/u);
    }
  });
});
