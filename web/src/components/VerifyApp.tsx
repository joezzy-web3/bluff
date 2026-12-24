"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { Logo } from "@/components/Logo";
import { SiteLinks } from "@/components/SiteLinks";
import { type Footprint, verdict } from "@/lib/footprint";
import { type Alarm, COUNT, openAlarm, PAIRS, readSend, RECORD } from "@/lib/verify";

// Spot the fake: two real testnet sends read live, a guess, then the alarms opened in this tab.
// Nothing here says which side is which until both alarms have been decrypted.

type Kind = "real" | "fake";
type Side = "A" | "B";
type Deal = { pair: number; order: [Kind, Kind] };
type Seen = { prints: [Footprint, Footprint]; live: boolean };

const RECORD_URL = "https://github.com/joezzy-web3/bluff/blob/main/web/src/data/record.json";
const n = (x: number) => x.toLocaleString("en-US");

function deal(last?: number): Deal {
  let pair = Math.floor(Math.random() * PAIRS);
  if (pair === last && PAIRS > 1) pair = (pair + 1) % PAIRS;
  return { pair, order: Math.random() < 0.5 ? ["real", "fake"] : ["fake", "real"] };
}

function Slip({ side, hash, print, alarm }: { side: Side; hash?: string; print?: Footprint; alarm?: Alarm }) {
  const rows: [string, string][] = [
    ["GAS USED", print ? n(print.gas) : "…"],
    ["DATA SENT", print ? `${n(print.bytes)} B` : "…"],
    ["EVENTS", print ? n(print.events) : "…"],
    ["STATUS", print ? print.status.toUpperCase() : "…"],
  ];
  return (
    <div className="flex w-full max-w-[330px] flex-col gap-5">
      <div className="receipt relative bg-chalk px-5 pt-6 pb-10 font-mono text-[14px] text-void">
        <div className="flex justify-between border-b-2 border-dashed border-void/40 pb-3">
          <span className="font-bold">SEND {side}</span>
          {hash && (
            <a
              className="text-void/70 underline underline-offset-4 hover:text-void"
              href={`https://testnet.bscscan.com/tx/${hash}`}
              target="_blank"
              rel="noreferrer"
            >
              {hash.slice(0, 6)}…{hash.slice(-4)}
            </a>
          )}
        </div>
        <dl className="flex flex-col gap-2.5 pt-4">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-baseline gap-2">
              <dt>{k}</dt>
              <dd className="flex flex-1 items-baseline gap-2 font-bold">
                <span className="flex-1 border-b border-dotted border-void/40" aria-hidden="true" />
                {v}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {alarm && (
        <div
          className={`hud-pop rounded-xl border-[1.5px] p-5 font-mono text-[13px] ${alarm.raised ? "border-alarm" : "border-chalk/40"}`}
        >
          <span className="text-dim">ALARM</span>
          <div className={`font-sans text-5xl font-medium tracking-[-.04em] ${alarm.raised ? "text-alarm" : ""}`}>
            {alarm.raised ? "RAISED" : "QUIET"}
          </div>
          <p className="mt-2 leading-relaxed text-dim">
            {alarm.raised ? (alarm.note ?? "Fake PIN used.") : "Real PIN."}
          </p>
        </div>
      )}
    </div>
  );
}

const CTA =
  "w-full bg-gold px-6 py-4 font-mono text-[15px] font-bold tracking-[.04em] text-void hover:brightness-110 disabled:opacity-40";
const GHOST =
  "border-[1.5px] border-chalk/50 px-6 py-4 font-mono text-[15px] font-bold tracking-[.04em] hover:border-gold hover:text-gold";

export function VerifyApp() {
  const [dealt, setDealt] = useState<Deal>();
  const [seen, setSeen] = useState<Seen>();
  const [guess, setGuess] = useState<Side | "none">();
  const [alarms, setAlarms] = useState<[Alarm, Alarm]>();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);

  const next = useCallback((last?: number) => {
    setDealt(deal(last));
    setSeen(undefined);
    setGuess(undefined);
    setAlarms(undefined);
    setError(false);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => next(), 0); // the shuffle happens in the browser only
    return () => clearTimeout(t);
  }, [next]);

  // Zama's key network takes a while, so both alarms start opening now. They stay hidden until the
  // click; if this try fails, the click starts a new one.
  useEffect(() => {
    void Promise.allSettled([openAlarm("real"), openAlarm("fake")]);
  }, []);

  useEffect(() => {
    if (!dealt) return;
    let stale = false;
    const sends = dealt.order.map((k) => RECORD.pairs[dealt.pair][k]);
    Promise.all(sends.map((s) => readSend(s.hash)))
      .then((p) => ({ prints: p as [Footprint, Footprint], live: true }))
      .catch(() => ({ prints: sends.map((s) => s.footprint) as [Footprint, Footprint], live: false }))
      .then((s) => {
        if (!stale) setSeen(s);
      });
    return () => {
      stale = true;
    };
  }, [dealt]);

  const open = async () => {
    if (!dealt) return;
    setOpening(true);
    setError(false);
    try {
      setAlarms(await Promise.all([openAlarm(dealt.order[0]), openAlarm(dealt.order[1])]));
    } catch (e) {
      console.error("[verify]", e);
      setError(true);
    } finally {
      setOpening(false);
    }
  };

  const [sendA, sendB] = dealt ? dealt.order.map((k) => RECORD.pairs[dealt.pair][k]) : [];
  const result = seen
    ? verdict({ ...sendA, footprint: seen.prints[0] }, { ...sendB, footprint: seen.prints[1] })
    : undefined;
  const meterGap = seen ? Math.abs(seen.prints[0].work - seen.prints[1].work) : 0;
  const rawGas = seen ? Math.abs(seen.prints[0].gas - seen.prints[1].gas) : 0;
  const fakeSide: Side | undefined = alarms ? (alarms[0].raised ? "A" : "B") : undefined;

  return (
    <main className="min-h-dvh bg-void px-6 pb-24 lg:px-28">
      <nav className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-8" aria-label="Site">
        <Link href="/" aria-label="Bluff home">
          <Logo size={36} />
        </Link>
        <SiteLinks current="/verify" />
      </nav>

      <div className="mx-auto flex max-w-[760px] flex-col gap-10 pt-4">
        <header className="flex flex-col gap-4">
          <h1 className="text-6xl leading-[.9] font-semibold tracking-[-.05em] sm:text-8xl">Spot the fake.</h1>
          <p className="max-w-md font-mono leading-relaxed text-dim">
            Two real testnet transfers. One used the fake PIN. No wallet needed.
          </p>
        </header>

        <section className="flex flex-col gap-4" aria-label="The two sends">
          <div className="flex flex-col items-center gap-6 md:flex-row md:items-start md:justify-between">
            <Slip side="A" hash={sendA?.hash} print={seen?.prints[0]} alarm={alarms?.[0]} />
            <Slip side="B" hash={sendB?.hash} print={seen?.prints[1]} alarm={alarms?.[1]} />
          </div>
          <p className="font-mono text-[13px] leading-relaxed text-dim" aria-live="polite">
            {!seen
              ? "Reading both from BSC testnet…"
              : `${seen.live ? "Read live from BSC testnet." : "Testnet is slow, so this is from the record."} ${
                  result === "different"
                    ? "These two differ, and we publish that too."
                    : result === "shared"
                      ? `Of the ${n(rawGas)} gas gap, ${n(meterGap)} is another app in the same block and the rest is random encrypted data. Not the PIN.`
                      : rawGas > 0
                        ? `The ${n(rawGas)} gas gap is random encrypted data, not the PIN.`
                        : ""
                }`}
          </p>
        </section>

        <section className="flex flex-col gap-4" aria-live="polite">
          {alarms ? (
            <>
              <h2 className="text-3xl font-semibold tracking-[-.03em]">
                It was {fakeSide}.{" "}
                {guess === "none" ? "Nobody could tell." : guess === fakeSide ? "Lucky guess." : "It fooled you too."}
              </h2>
              <p className="font-mono text-dim">Only their trusted people can see that.</p>
              <button type="button" className={`${CTA} max-w-sm`} onClick={() => next(dealt?.pair)}>
                {PAIRS > 1 ? "DEAL ANOTHER PAIR" : "PLAY AGAIN"}
              </button>
            </>
          ) : guess ? (
            <>
              <h2 className="text-3xl font-semibold tracking-[-.03em]">Now look as their trusted person.</h2>
              <button type="button" className={`${CTA} max-w-sm`} onClick={open} disabled={opening}>
                {opening ? "ASKING ZAMA'S KEY NETWORK…" : "OPEN BOTH ALARMS"}
              </button>
              {error && <p className="font-mono text-sm text-alarm">Zama&apos;s testnet didn&apos;t answer. Try again.</p>}
            </>
          ) : (
            <>
              <h2 className="text-3xl font-semibold tracking-[-.03em]">Which one used the fake PIN?</h2>
              <div className="flex flex-wrap gap-3">
                <button type="button" className={GHOST} disabled={!seen} onClick={() => setGuess("A")}>
                  SEND A
                </button>
                <button type="button" className={GHOST} disabled={!seen} onClick={() => setGuess("B")}>
                  SEND B
                </button>
                <button type="button" className={GHOST} disabled={!seen} onClick={() => setGuess("none")}>
                  CAN&apos;T TELL
                </button>
              </div>
            </>
          )}
        </section>

        <footer className="flex flex-wrap items-baseline justify-between gap-4 border-t-2 border-dashed border-chalk/40 pt-6 font-mono text-[14px]">
          <span>
            <b className="text-gold">{n(PAIRS)}</b> {PAIRS === 1 ? "pair" : "pairs"} ·{" "}
            <b className="text-gold">{n(COUNT.same)}</b> identical
            {COUNT.shared > 0 && ` · ${n(COUNT.shared)} shared a block`}
            {COUNT.different > 0 && ` · ${n(COUNT.different)} different`}
            {RECORD.unrecorded > 0 && ` · ${n(RECORD.unrecorded)} lost to a dropped connection`}
          </span>
          <a className="text-dim hover:text-gold" href={RECORD_URL}>
            See every pair →
          </a>
        </footer>
      </div>
    </main>
  );
}
