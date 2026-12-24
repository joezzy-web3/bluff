// Who checks a wallet and for how long, on a clock that jumps. Run: npm run test:bluff-ai
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decryptMs, RUN_MS, takeTurn } from "../src/lib/bluffai/turn.ts";

function desk() {
  const d = { time: 0, locked: false, queued: false, tries: 0, restUntil: 0 };
  d.t = {
    lock: async () => (d.locked ? false : (d.locked = true)),
    unlock: async () => void (d.locked = false),
    queue: async () => (d.queued ? false : (d.queued = true)),
    leaveQueue: async () => void (d.queued = false),
    tries: async () => d.tries,
    setTries: async (n) => void (d.tries = n),
    resting: async () => d.time < d.restUntil,
    rest: async (s) => void (d.restUntil = s ? d.time + s * 1000 : 0),
    sleep: async (ms) => {
      d.time += ms;
      d.onSleep?.();
    },
    now: () => d.time,
  };
  return d;
}

void describe("Checking turns", () => {
  void it("gives Zama four minutes and keeps time back for the messages", async () => {
    const d = desk();
    let left;
    await takeTurn(d.t, "timer", async (ms) => ((left = ms), "clear"));
    assert.equal(decryptMs(left), 240_000);
    assert.ok(RUN_MS - decryptMs(left) >= 45_000);
    assert.equal(d.locked, false);
  });

  void it("a send made during a check waits its turn, with the time that is left", async () => {
    const d = desk();
    d.locked = true;
    d.onSleep = () => d.time >= 60_000 && (d.locked = false);
    let left;
    assert.equal(await takeTurn(d.t, "ping", async (ms) => ((left = ms), "alarm")), "alarm");
    assert.equal(left, RUN_MS - 60_000);
    assert.equal(d.queued, false);
  });

  void it("only one waits; the timer never does; nobody waits past the point of use", async () => {
    const d = desk();
    d.locked = true;
    const never = async () => assert.fail("ran twice at once");
    assert.equal(await takeTurn(d.t, "timer", never), "busy");
    d.queued = true;
    assert.equal(await takeTurn(d.t, "ping", never), "busy");
    d.queued = false;
    assert.equal(await takeTurn(d.t, "ping", never), "busy");
    assert.ok(d.time < RUN_MS);
    assert.equal(d.queued, false);
  });

  void it("after twelve failures in a row the timer slows down, a new send doesn't, and a success ends it", async () => {
    const d = desk();
    const fails = async () => Promise.reject(new Error("Zama is down"));
    for (let i = 0; i < 12; i++) await assert.rejects(takeTurn(d.t, "timer", fails));
    assert.equal(await takeTurn(d.t, "timer", fails), "resting");
    assert.equal(await takeTurn(d.t, "ping", async () => "alarm"), "alarm");
    assert.deepEqual([d.tries, d.restUntil], [0, 0]);
    assert.equal(await takeTurn(d.t, "timer", async () => "clear"), "clear");
    for (let i = 0; i < 12; i++) await assert.rejects(takeTurn(d.t, "timer", fails));
    d.time += 20 * 60_000;
    await assert.rejects(takeTurn(d.t, "timer", fails)); // tried again
    assert.equal(d.locked, false);
  });
});
