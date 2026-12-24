// Bluff AI's decisions, with every outside call faked. Run: npm run test:bluff-ai
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { checkVault } from "../src/lib/bluffai/check.ts";
import { MOST_PER_ROUND, QUICK_ROUNDS, runRound } from "../src/lib/pool/round.ts";
import { handleMessage, JOIN_WAIT } from "../src/lib/bluffai/join.ts";
import { memoryStore } from "../src/lib/bluffai/memory.ts";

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
    members: async () => ["111", "222"].map((chatId) => ({ chatId, from: 0 })),
    budget: async () => true,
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

  void it("never tells someone who joined after the alarm went off, or who is still waiting", async () => {
    const start = 1_800_000_000_000;
    const list = [{ chatId: "111", from: 0 }];
    const { deps, calls } = world({ members: async () => list });
    await checkVault(VAULT, deps);
    list.push({ chatId: "thief", from: start + 1 }); // joined with the owner's phone, just after
    list.push({ chatId: "later", from: start + 72 * HOUR });
    await checkVault(VAULT, { ...deps, now: () => start + 100 * HOUR });
    assert.deepEqual(calls.sent.map((x) => x[0]), ["111"]);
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

  void it("stops spending gas on a vault that asks too often, and picks it up another day", async () => {
    let [ids, seen] = [[3n, 4n], 0];
    const { deps, calls } = world({
      changes: async () => ({ ids, done: async () => void seen++ }),
      budget: async () => calls.vetoed.length < 1,
    });
    await checkVault(VAULT, deps);
    assert.deepEqual(calls.vetoed, [3n]);
    assert.equal(seen, 0);
  });
});

void describe("The family list", () => {
  const DAY = 24 * HOUR;
  function club(over = {}) {
    const [list, said, tags] = [[], [], new Map()];
    let n = 0;
    const d = {
      time: 1_800_000_000_000,
      places: 5,
      inviteVault: async (c) => (c === "goodcode" ? VAULT : null),
      takePlace: async () => d.places > 0 && d.places-- > 0,
      claimJoin: async () => true,
      createdAt: async () => 1_800_000_000_000 - 90 * DAY,
      members: async () => [...list],
      addChat: async (_, m) => void list.push(m),
      saveTag: async (t, v) => void tags.set(t, v),
      tagVault: async (t) => tags.get(t) ?? null,
      removeMember: async (_, t) => list.splice(0, list.length, ...list.filter((m) => m.tag !== t)).length > list.length,
      send: async (chat, text) => void said.push([chat, text]),
      newTag: () => `abcdef0${String(++n)}`,
      now: () => d.time,
      ...over,
    };
    return { d, list, said };
  }

  void it("trusts people who join on the wallet's first day", async () => {
    const { d, list, said } = club({ createdAt: async () => 1_800_000_000_000 - HOUR });
    await handleMessage("mum", "Mum", "/start goodcode", d);
    assert.equal(list[0].from, d.time);
    assert.doesNotMatch(said[0][1], /3 days/u);
  });

  void it("makes later ones wait three days, tells everyone else, and lets them remove a stranger", async () => {
    const { d, list, said } = club();
    list.push({ chatId: "mum", from: 0, tag: "aaaaaaaa" });
    await handleMessage("thief", "Mallory", "/start goodcode", d);
    assert.equal(list[1].from, d.time + JOIN_WAIT);
    const told = said.find(([chat]) => chat === "mum")[1];
    assert.match(told, /Mallory joined/u);
    await handleMessage("thief", "", "/remove_aaaaaaaa", d); // can't turn it round
    await handleMessage("nobody", "", `/remove_${list[1].tag}`, d);
    assert.equal(list.length, 2);
    await handleMessage("mum", "", told.match(/\/remove_\w+/u)[0], d);
    assert.deepEqual(list.map((m) => m.chatId), ["mum"]);
  });

  void it("holds the first person on an empty list for a guardian, once the first day is over", async () => {
    const { d, list, said } = club();
    await handleMessage("thief", "Mum", "/start goodcode", d);
    assert.equal(list[0].held, true);
    assert.ok(list[0].from > d.time + 1000 * DAY); // hears nothing until a guardian confirms
    assert.match(said[0][1], /guardians has to confirm/u);
    await handleMessage("friend", "Friend", "/start goodcode", d);
    assert.equal(list[1].held, true); // someone who is held can't vouch for the next one
    list.push({ chatId: "mum", from: 0, tag: "cccccccc" });
    await handleMessage("aunt", "Aunt", "/start goodcode", d);
    assert.equal(list[3].held, false);
    assert.equal(list[3].from, d.time + JOIN_WAIT);
  });

  void it("says the same thing whether or not an alarm is on, and refuses a used-up link", async () => {
    const { d, list, said } = club();
    await handleMessage("x", "", "/start oldcode1", d);
    assert.equal(list.length, 0);
    assert.match(said[0][1], /fresh invite/u);
  });

  void it("counts one person once, however often they tap Start", async () => {
    const { d, list, said } = club();
    for (let i = 0; i < 10; i++) await handleMessage("mum", "Mum", "/start goodcode", d);
    assert.equal(d.places, 4);
    assert.equal(list.length, 1);
    assert.match(said[9][1], /already on the list/u);
    const waits = list[0].from;
    d.time += HOUR;
    await handleMessage("mum", "Mum", "/start goodcode", d);
    assert.equal(list[0].from, waits);
    for (const who of ["a", "b", "c", "d", "e"]) await handleMessage(who, who, "/start goodcode", d);
    assert.equal(list.length, 5); // five people, and the sixth needs a new link
  });

  void it("counts one person once when the taps arrive together", async () => {
    const memory = memoryStore();
    const { d, list } = club({ claimJoin: async (v, c) => memory(["SET", `${v}:${c}`, "1", "NX", "EX", 30]) === "OK" });
    await Promise.all(Array.from({ length: 10 }, () => handleMessage("mum", "Mum", "/start goodcode", d)));
    assert.deepEqual([d.places, list.length], [4, 1]);
  });
});

void describe("The store on a developer's machine", () => {
  void it("lets go of a lock when its time is up, like the real one", () => {
    let time = 0;
    const run = memoryStore(() => time);
    const lock = () => run(["SET", "lock", "1", "NX", "EX", 65]);
    assert.equal(lock(), "OK");
    assert.equal(lock(), null);
    run(["SET", "lock", "1", "EX", 20]); // a finished check rests for 20 seconds
    time += 19_000;
    assert.equal(lock(), null);
    time += 1_000;
    assert.equal(lock(), "OK");
    time += 65_000;
    assert.equal(run(["GET", "lock"]), null);
    assert.equal(run(["DEL", "lock"]), 0);
  });

  void it("keeps values without an expiry, and never mistakes a value for one", () => {
    let time = 0;
    const run = memoryStore(() => time);
    run(["SET", "plain", "EX"]);
    run(["SADD", "set", "a", "b"]);
    run(["SREM", "set", "a"]);
    time += 10 ** 12;
    assert.equal(run(["GET", "plain"]), "EX");
    assert.deepEqual(run(["SMEMBERS", "set"]), ["b"]);
  });
});

void describe("The pool's helper", () => {
  function pool(count, over = {}) {
    const names = Array.from({ length: count }, (_, i) => `v${String(i)}`);
    const calls = { got: [], pace: { rounds: 0, last: 0 } };
    let seed = 7;
    const d = {
      time: 1_800_000_000_000,
      vaults: async () => names,
      waiting: async () => 1,
      collect: async (vault) => void calls.got.push(vault),
      pace: async () => calls.pace,
      setPace: async (p) => void (calls.pace = p),
      now: () => d.time,
      random: () => (seed = (seed * 48271) % 2147483647) / 2147483647,
      ...over,
    };
    return { d, calls, names };
  }

  void it("collects for every wallet, in a different order each time", async () => {
    const { d, calls, names } = pool(8);
    await runRound(d);
    const first = calls.got.splice(0);
    await runRound(d);
    assert.deepEqual([...first].sort(), names);
    assert.notDeepEqual(first, calls.got);
  });

  void it("does nothing when nobody paid in, and leaves the rest for the next round", async () => {
    const quiet = pool(5, { waiting: async () => 0 });
    assert.deepEqual(await runRound(quiet.d), { sent: 0, left: 0 });
    assert.equal(quiet.calls.pace.rounds, 0);
    const { d } = pool(20);
    assert.deepEqual(await runRound(d), { sent: MOST_PER_ROUND, left: 20 - MOST_PER_ROUND });
  });

  void it("slows to one round an hour under a flood, but never stops, and a full batch goes at once", async () => {
    const { d, calls } = pool(3);
    let sent = 0;
    for (let i = 0; i < 288; i++) {
      sent += (await runRound(d)).sent; // a day of deposits, one before every tick of the timer
      d.time += 5 * 60_000;
    }
    assert.ok(sent / 3 >= QUICK_ROUNDS + 20 && sent / 3 <= QUICK_ROUNDS + 24, String(sent / 3));
    calls.pace = { rounds: QUICK_ROUNDS, last: d.time };
    assert.equal((await runRound(d)).sent, 0);
    assert.equal((await runRound({ ...d, waiting: async () => 16 })).sent, 3);
  });

  void it("counts a round that failed, and skips a broken wallet", async () => {
    const bad = pool(5, { collect: async () => Promise.reject(new Error("LOW GAS")) });
    await assert.rejects(runRound(bad.d), /LOW GAS/u);
    assert.equal(bad.calls.pace.rounds, 1);
    const broken = pool(3, { waiting: async (v) => { if (v === "v1") throw new Error("gone"); return 1; } });
    assert.equal((await runRound(broken.d)).sent, 2);
  });
});
