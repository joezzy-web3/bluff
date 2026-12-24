// The phone's place, with a faked browser. Run: npm run test:bluff-ai
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

let n = 0;
/** A fresh copy of the module and a phone that behaves as told. */
async function phone({ state = "granted", saved, slow = 0, fail, noQuery = false } = {}) {
  const box = new Map(saved ? [["bluff.place.v1", saved]] : []);
  const p = { state, slow, fail, asked: 0, at: { latitude: 6.4281, longitude: 3.4219 }, box };
  globalThis.window = { localStorage: { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) } };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      permissions: { query: async () => (noQuery ? Promise.reject(new Error("no")) : { state: p.state }) },
      geolocation: {
        getCurrentPosition: (ok, bad) => {
          p.asked++;
          setTimeout(() => (p.fail ? bad({ code: p.fail }) : ok({ coords: p.at })), p.slow);
        },
      },
    },
  });
  return { p, m: await import(`../src/lib/location.ts?${n++}`) };
}
const LAGOS = { lat: 6.4281, lon: 3.4219 };

void describe("Location in an alarm", () => {
  let real;
  beforeEach(() => void (real ??= Date.now));

  void it("sends the place when the phone answers in time", async () => {
    const { m } = await phone();
    assert.deepEqual(await m.locate(50), LAGOS);
  });

  void it("uses the place found when the wallet opened if the phone is slow at the send", async () => {
    const { p, m } = await phone();
    await m.warmLocation();
    p.slow = 300;
    assert.deepEqual(await m.locate(20), LAGOS);
  });

  void it("joins the search already running instead of starting over", async () => {
    const { p, m } = await phone({ slow: 40 });
    void m.warmLocation();
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(await m.locate(30), LAGOS);
    assert.equal(p.asked, 1);
  });

  void it("drops a place older than half an hour", async () => {
    const { p, m } = await phone();
    await m.warmLocation();
    p.fail = 3;
    Date.now = () => real() + 29 * 60_000;
    assert.deepEqual(await m.locate(20), LAGOS);
    Date.now = () => real() + 31 * 60_000;
    assert.equal(await m.locate(20), undefined);
    Date.now = real;
  });

  void it("never brings up the browser's question at a send, a look or on opening", async () => {
    for (const o of [{ state: "prompt" }, { state: "prompt", saved: "on" }, { state: "denied" }, { noQuery: true }]) {
      const { p, m } = await phone(o);
      await m.warmLocation();
      assert.equal(await m.locate(20), undefined);
      assert.equal(p.asked, 0);
    }
  });

  void it("asks from a tap in setup, and works afterwards in a wallet app that can't report its permission", async () => {
    const { p, m } = await phone({ noQuery: true });
    assert.equal(await m.locationStatus(), "off");
    assert.equal(await m.turnOnLocation(), "on");
    assert.equal(p.box.get("bluff.place.v1"), "on-unsure");
    assert.equal(await m.locationStatus(), "on");
    assert.deepEqual(await m.locate(50), LAGOS);
  });

  void it("says so when the phone refuses, or has no signal", async () => {
    const no = await phone({ state: "denied", fail: 1 });
    assert.equal(await no.m.turnOnLocation(), "blocked");
    assert.equal(await no.m.locationStatus(), "blocked");
    const weak = await phone({ fail: 2 });
    assert.equal(await weak.m.turnOnLocation(), "no-signal");
    assert.equal(await weak.m.locationStatus(), "on");
  });

  void it("sends nothing once the owner turns it off", async () => {
    const { p, m } = await phone();
    await m.warmLocation();
    m.turnOffLocation();
    assert.equal(await m.locate(50), undefined);
    assert.equal(p.asked, 1);
  });
});
