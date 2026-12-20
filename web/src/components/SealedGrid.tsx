"use client";

import { useState } from "react";

// "Who can read what": four secrets dealt as cards. Each face says who holds that secret's key;
// the backs are Bluff cards on felt. Tap to flip. The PIN card's answer is Nobody.

type Card = { rank: string; suit: string; suitColor: string; title: string; holders: string[]; bg: string; fg: string };

const CARDS: Card[] = [
  { rank: "A", suit: "♠", suitColor: "#f6ead8", title: "Which PIN you typed", holders: ["Nobody"], bg: "#5b3b2a", fg: "#f6ead8" },
  {
    rank: "K",
    suit: "♥",
    suitColor: "#c0392b",
    title: "The alarm",
    holders: ["Guardians", "Alert contact", "Bluff AI"],
    bg: "#efe3c8",
    fg: "#2a1d10",
  },
  {
    rank: "Q",
    suit: "♦",
    suitColor: "#ffd88a",
    title: "SOS note and location",
    holders: ["Alert contact", "Bluff AI"],
    bg: "#d1281f",
    fg: "#fff6e6",
  },
  { rank: "J", suit: "♣", suitColor: "#eef3ff", title: "Balance, amounts, limits", holders: ["You"], bg: "#4d6aa8", fg: "#eef3ff" },
];

function DealtCard({ card, startOpen }: { card: Card; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <button
      type="button"
      onClick={() => setOpen((o) => !o)}
      aria-pressed={open}
      aria-label={open ? `${card.title}: key held by ${card.holders.join(", ")}` : `Face-down card: ${card.title}`}
      className="dealt group relative h-[360px] w-[250px] shrink-0 snap-center text-left sm:w-auto"
    >
      <span className={`dealt-inner absolute inset-0 ${open ? "" : "dealt-down"}`}>
        {/* face */}
        <span
          className="dealt-side flex flex-col p-5 shadow-[0_24px_50px_rgba(0,0,0,.5)]"
          style={{ background: card.bg, color: card.fg }}
        >
          <span className="flex flex-col font-card text-[26px] leading-none font-bold">
            {card.rank}
            <span className="text-[22px]" style={{ color: card.suitColor }}>
              {card.suit}
            </span>
          </span>
          <span className="mt-6 font-card text-[27px] leading-[1.05] font-bold tracking-[-.02em]">{card.title}</span>
          <span className="flex-1" />
          <span className="font-mono text-[11px] tracking-[.1em] opacity-75">KEY HOLDERS</span>
          <span className="mt-1.5 flex flex-col text-lg leading-snug font-semibold">
            {card.holders.map((h) => (
              <span key={h}>{h}</span>
            ))}
          </span>
        </span>
        {/* back */}
        <span className="dealt-side dealt-back border-[1.5px] border-chalk/15 bg-void-2 p-3.5">
          <span className="pixel-field grid size-full place-items-center rounded-[10px]">
            <span className="grid h-[120px] w-[86px] place-items-center rounded-[10px] bg-gold font-card text-[64px] font-bold text-void shadow-[0_10px_24px_rgba(0,0,0,.45)]">
              B
            </span>
          </span>
        </span>
      </span>
    </button>
  );
}

export function SealedGrid() {
  return (
    <div className="flex flex-col gap-10">
      <div className="-mx-6 flex snap-x snap-mandatory gap-5 overflow-x-auto px-6 pb-2 [perspective:1400px] sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-7 sm:overflow-visible sm:px-0 lg:grid-cols-4">
        {CARDS.map((c, i) => (
          <DealtCard key={c.title} card={c} startOpen={i === 0 || i === 2} />
        ))}
      </div>
      <div className="flex flex-wrap justify-between gap-3 font-mono text-[13px] text-dim">
        <span>Every secret is a card dealt face down. Tap one to flip it.</span>
        <span>Nobody, not even Bluff, can read the first card.</span>
      </div>
    </div>
  );
}
