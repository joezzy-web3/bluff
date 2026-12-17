"use client";

import { Bell, Lock, Shield, User } from "lucide-react";
import { useEffect, useState } from "react";

// "Who can read what": liquid-glass envelopes over drifting light. Each one shows a line of live
// ciphertext; hovering (or tapping) decrypts it for the people who hold the key. The PIN never does.

type Holder = "you" | "guardians" | "contact";
type Item = { title: string; holders: Holder[]; plain?: string; as?: string; note?: string; glow: string };

const ITEMS: Item[] = [
  { title: "Which PIN you typed", holders: [], note: "Checked inside the encryption. No one holds this key.", glow: "#e5483c" },
  { title: "The alarm", holders: ["guardians", "contact"], plain: "RAISED", as: "as a guardian", glow: "#f0b90b" },
  {
    title: "SOS note and location",
    holders: ["contact"],
    plain: "“Call the police.” 6.428, 3.422",
    as: "as contact",
    glow: "#2dd4bf",
  },
  { title: "Balance, amounts, limits", holders: ["you"], plain: "1,000 cUSDC", as: "as you", glow: "#f2efe8" },
];

const HOLDER: Record<Holder, [string, React.ReactNode]> = {
  you: ["You", <User key="u" className="size-3.5" aria-hidden="true" />],
  guardians: ["Guardians", <Shield key="g" className="size-3.5" aria-hidden="true" />],
  contact: ["Alert contact", <Bell key="c" className="size-3.5" aria-hidden="true" />],
};

const GLYPHS = "0123456789abcdef";
const scramble = (n: number) => Array.from({ length: n }, () => GLYPHS[Math.floor(Math.random() * 16)]).join("");

function useCipher(length: number, running: boolean) {
  const [text, setText] = useState(() => "0".repeat(length));
  useEffect(() => {
    if (!running || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setText(scramble(length)), 90);
    return () => clearInterval(t);
  }, [length, running]);
  return text;
}

function Envelope({ delay, glow }: { delay: number; glow: string }) {
  return (
    <svg viewBox="0 0 160 112" className="sealed-env h-[104px] w-auto" style={{ animationDelay: `${delay}s` }} aria-hidden="true">
      {/* the letter that rises out, its lines blacked out */}
      <g className="sealed-letter" style={{ animationDelay: `${delay}s` }}>
        <rect x="22" y="30" width="116" height="74" rx="4" fill="#f2efe8" />
        <rect x="32" y="42" width="70" height="6" rx="2" fill="#05070d" />
        <rect x="32" y="54" width="92" height="6" rx="2" fill="#05070d" />
        <rect x="32" y="66" width="54" height="6" rx="2" fill="#05070d" />
      </g>
      <rect x="4" y="34" width="152" height="74" rx="8" fill="rgba(255,255,255,.07)" stroke="rgba(242,239,232,.55)" strokeWidth="1.6" />
      <path d="M6 106 L66 68 M154 106 L94 68" stroke="rgba(242,239,232,.25)" strokeWidth="1.6" fill="none" />
      <path
        d="M6 36 L80 80 L154 36"
        className="sealed-flap"
        style={{ animationDelay: `${delay}s` }}
        fill="rgba(30,34,46,.92)"
        stroke="rgba(242,239,232,.55)"
        strokeWidth="1.6"
      />
      <g className="sealed-seal" style={{ animationDelay: `${delay}s` }}>
        <circle cx="80" cy="76" r="15" fill={glow === "#f2efe8" ? "#e5483c" : glow} />
        <circle cx="80" cy="76" r="11" fill="none" stroke="#05070d" strokeOpacity=".3" strokeWidth="1.4" />
        <circle cx="80" cy="73" r="3.2" fill="#05070d" fillOpacity=".55" />
        <path d="M78.2 74.5 L81.8 74.5 L82.8 82 L77.2 82 Z" fill="#05070d" fillOpacity=".55" />
      </g>
    </svg>
  );
}

function SealedCard({ item, index }: { item: Item; index: number }) {
  const [open, setOpen] = useState(false);
  const readable = item.plain !== undefined;
  const cipher = useCipher(24, !(open && readable));
  return (
    <button
      type="button"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onClick={() => setOpen((o) => !o)}
      className="glass-card group relative flex flex-col gap-5 overflow-hidden rounded-[22px] p-6 text-left"
      aria-label={`${item.title}. ${readable ? `Readable by ${item.holders.map((h) => HOLDER[h][0]).join(" and ")}.` : "Readable by nobody."}`}
    >
      <span
        className="pointer-events-none absolute -top-16 -right-10 size-48 rounded-full opacity-30 blur-3xl transition-opacity duration-500 group-hover:opacity-60"
        style={{ background: item.glow }}
        aria-hidden="true"
      />
      <Envelope delay={index * 1.1} glow={item.glow} />
      <span className="relative font-sans text-2xl font-semibold tracking-[-.03em]">{item.title}</span>

      <span className="relative flex h-11 items-center justify-between gap-3 rounded-xl border border-chalk/15 bg-void/50 px-3.5 font-mono text-[13px]">
        {open && readable ? (
          <>
            <span className="decrypt-in truncate text-chalk">{item.plain}</span>
            <span className="shrink-0 text-[10px] tracking-[.08em] text-teal">{item.as?.toUpperCase()}</span>
          </>
        ) : (
          <>
            <span className="truncate text-gold/80">0x{cipher}</span>
            <span className="flex shrink-0 items-center gap-1 text-[10px] tracking-[.08em] text-dim">
              <Lock className="size-3" aria-hidden="true" />
              {readable ? (
                <>
                  <span className="pointer-coarse:hidden">HOVER TO DECRYPT</span>
                  <span className="hidden pointer-coarse:inline">TAP TO DECRYPT</span>
                </>
              ) : open ? (
                "NO KEY EXISTS"
              ) : (
                "SEALED"
              )}
            </span>
          </>
        )}
      </span>

      <span className="relative flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] tracking-[.08em] text-dim">KEY HOLDERS</span>
        {item.holders.length === 0 ? (
          <span className="glass-pill border-alarm/40 text-alarm">Nobody</span>
        ) : (
          item.holders.map((h) => (
            <span key={h} className="glass-pill">
              {HOLDER[h][1]}
              {HOLDER[h][0]}
            </span>
          ))
        )}
      </span>
      {item.note && <span className="relative font-mono text-xs text-dim">{item.note}</span>}
    </button>
  );
}

export function SealedGrid() {
  return (
    <div className="relative">
      {/* drifting light behind the glass */}
      <div className="pointer-events-none absolute inset-0 -z-0 overflow-hidden" aria-hidden="true">
        <span className="drift-a absolute top-[5%] left-[10%] size-[380px] rounded-full bg-gold/20 blur-[110px]" />
        <span className="drift-b absolute right-[8%] bottom-[0%] size-[420px] rounded-full bg-alarm/15 blur-[120px]" />
        <span className="drift-c absolute top-[40%] left-[45%] size-[300px] rounded-full bg-teal/15 blur-[100px]" />
      </div>
      <div className="relative grid gap-5 md:grid-cols-2">
        {ITEMS.map((item, i) => (
          <SealedCard key={item.title} item={item} index={i} />
        ))}
      </div>
    </div>
  );
}
