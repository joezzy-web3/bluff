// Bluff AI's decisions, with every outside call faked. Run: npm run test:bluff-ai
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { checkVault } from "../src/lib/bluffai/check.ts";

const VAULT = "0x4639000000000000000000000000000000007877";
const HOUR = 3600_000;

/** A world where the alarm is on, a transfer is pending for 24 h, and two family chats are listed. */
function world(over = {}) {
  const calls = { sent: [], approved: [], proposed: 0, claimed: new Set() };
  const start = 1_800_000_000_000;
  const deps = {
    view: async () => ({ hasPending: true, releaseAt: start / 1000 + 24 * 3600, aiIsGuardian: true, aiIsContact: true }),
    decrypt: async () => ({ raised: true, alert: { note: "Call the police.", latest: { lat: 6.43, lon: 3.42 } } }),
    stopState: async () => ({ openId: undefined, aiApproved: false }),
    approve: async (id) => void calls.approved.push(id),
    proposeStop: async () => void calls.proposed++,
    claimAlert: async (r) => (calls.claimed.has(r) ? false : (calls.claimed.add(r), true)),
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
    const { deps, calls } = world({ view: async () => ({ hasPending: true, releaseAt: 1, aiIsGuardian: false, aiIsContact: false }) });
    assert.deepEqual(await checkVault(VAULT, deps), { state: "not-watched" });
    assert.equal(calls.sent.length, 0);
  });

  void it("does nothing with no pending transfer", async () => {
    const { deps, calls } = world({ view: async () => ({ hasPending: false, aiIsGuardian: true, aiIsContact: true }) });
    assert.equal((await checkVault(VAULT, deps)).state, "idle");
    assert.equal(calls.sent.length, 0);
  });

  void it("stays silent when the real PIN was used", async () => {
    const { deps, calls } = world({ decrypt: async () => ({ raised: false }) });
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
      view: async () => ({ hasPending: true, releaseAt: 1_800_086_400, aiIsGuardian: false, aiIsContact: true }),
    });
    const out = await checkVault(VAULT, deps);
    assert.equal(out.alerted, 2);
    assert.equal(out.stop, undefined);
    assert.equal(calls.proposed + calls.approved.length, 0);
  });
});
