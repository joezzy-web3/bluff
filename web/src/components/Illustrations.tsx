import { Bell, Check, Shield, User, X } from "lucide-react";

// Small scenes for the landing sections. Pure SVG and CSS, so they stay sharp and load instantly.

/* ---------- How it works ---------- */

function MiniPad({ label, dot }: { label: string; dot?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative flex w-[104px] flex-col items-center gap-2.5 rounded-2xl border border-white/20 bg-white/[.06] px-3 py-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,.2)] backdrop-blur-md">
        {dot && <span className="blink absolute top-2 right-2 size-1.5 rounded-full bg-alarm" aria-hidden="true" />}
        <div className="flex gap-1.5">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="pin-dot size-2 rounded-full bg-chalk" style={{ animationDelay: `${i * 0.28}s` }} />
          ))}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {Array.from({ length: 9 }, (_, i) => (
            <span key={i} className="size-4 rounded-md bg-chalk/10" />
          ))}
        </div>
      </div>
      <span className="font-mono text-[11px] tracking-[.08em] text-dim">{label}</span>
    </div>
  );
}

export function PinPairScene() {
  return (
    <div className="flex items-center justify-center gap-3 sm:gap-4" aria-hidden="true">
      <MiniPad label="REAL" />
      <span className="pb-6 font-sans text-3xl text-dim">=</span>
      <MiniPad label="FAKE" dot />
    </div>
  );
}

export function ForcedScene() {
  return (
    <div className="flex items-center justify-center gap-5" aria-hidden="true">
      <div className="flex w-[104px] flex-col items-center gap-2 rounded-2xl border border-white/20 bg-white/[.06] px-3 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,.2)] backdrop-blur-md">
        <span className="sent-pop grid size-8 place-items-center rounded-full bg-chalk text-void">
          <Check className="size-4" />
        </span>
        <span className="font-sans text-sm font-semibold">Sent</span>
        <span className="font-mono text-[10px] text-dim">50 cUSDC</span>
      </div>
      <div className="flex w-[130px] flex-col gap-3 font-mono text-[10px] tracking-[.06em]">
        <div className="flex flex-col gap-1.5">
          <span className="text-dim">DAILY LIMIT</span>
          <div className="h-2 overflow-hidden rounded-full bg-chalk/10">
            <div className="fill-limit h-full w-[70%] rounded-full bg-gold" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <svg width="26" height="26" viewBox="0 0 26 26" className="shrink-0">
            <circle cx="13" cy="13" r="11" fill="none" stroke="currentColor" strokeOpacity=".3" strokeWidth="2" />
            <circle
              cx="13"
              cy="13"
              r="11"
              fill="none"
              stroke="#f0b90b"
              strokeWidth="2"
              strokeDasharray="69"
              strokeDashoffset="20"
              strokeLinecap="round"
              transform="rotate(-90 13 13)"
              className="hold-clock"
            />
          </svg>
          <span className="text-dim">NEW ADDRESS WAITS 24 H</span>
        </div>
      </div>
    </div>
  );
}

export function SosScene() {
  return (
    <div className="flex items-center justify-center gap-3 sm:gap-4" aria-hidden="true">
      <svg viewBox="0 0 120 120" className="size-[96px] shrink-0 overflow-hidden rounded-2xl sm:size-[116px] border border-white/15" aria-hidden="true">
        <defs>
          <radialGradient id="sos-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0" stopColor="#e5483c" stopOpacity=".35" />
            <stop offset="1" stopColor="#e5483c" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="sos-pin" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ff7a6e" />
            <stop offset="1" stopColor="#c7352a" />
          </linearGradient>
        </defs>
        <rect width="120" height="120" fill="#0d1018" />
        {/* city blocks */}
        <g fill="#161b26">
          <rect x="4" y="4" width="34" height="26" rx="3" />
          <rect x="48" y="2" width="30" height="30" rx="3" />
          <rect x="88" y="6" width="30" height="22" rx="3" />
          <rect x="2" y="44" width="28" height="34" rx="3" />
          <rect x="84" y="40" width="34" height="30" rx="3" />
          <rect x="6" y="90" width="40" height="28" rx="3" />
          <rect x="58" y="86" width="22" height="32" rx="3" />
          <rect x="90" y="82" width="28" height="36" rx="3" />
        </g>
        <rect x="38" y="44" width="30" height="24" rx="3" fill="#123a2d" opacity=".8" />
        {/* streets */}
        <g stroke="#232a38" strokeWidth="3" fill="none" strokeLinecap="round">
          <path d="M43 0 V120 M82 0 L86 120 M0 37 H120 M0 82 L120 76" />
        </g>
        {/* main roads */}
        <g stroke="#f0b90b" strokeOpacity=".45" strokeWidth="5" fill="none" strokeLinecap="round">
          <path d="M-5 108 C30 96 40 70 64 62 S104 46 126 20" />
        </g>
        {/* the route to the pin */}
        <path className="sos-route" d="M8 116 L43 100 L43 82 L64 70" stroke="#2dd4bf" strokeWidth="2" strokeDasharray="3 4" fill="none" strokeLinecap="round" />
        <circle cx="64" cy="70" r="26" fill="url(#sos-glow)" />
        <ellipse className="sos-ring" cx="64" cy="70" rx="12" ry="5" fill="none" stroke="#e5483c" strokeWidth="1.5" />
        <ellipse cx="64" cy="70" rx="5" ry="2" fill="#000" opacity=".5" />
        <g className="sos-drop">
          <path d="M64 70 C64 70 52 56 52 47 A12 12 0 0 1 76 47 C76 56 64 70 64 70 Z" fill="url(#sos-pin)" stroke="#05070d" strokeOpacity=".4" />
          <circle cx="64" cy="47" r="4.5" fill="#f2efe8" />
          <ellipse cx="59" cy="42" rx="3" ry="1.6" fill="#fff" opacity=".35" transform="rotate(-30 59 42)" />
        </g>
      </svg>
      <div className="sos-in flex w-[138px] flex-col gap-1.5 rounded-2xl sm:w-[150px] border border-white/20 bg-white/[.07] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,.2)] backdrop-blur-md">
        <span className="flex items-center gap-1.5 font-mono text-[10px] tracking-[.06em] text-alarm">
          <Bell className="size-3" /> SOS
        </span>
        <span className="text-xs leading-snug">&ldquo;Forced to pay. Call the police.&rdquo;</span>
        <span className="font-mono text-[10px] text-dim">6.428, 3.422 · just now</span>
      </div>
    </div>
  );
}

/* ---------- Proof: two receipts and the guardian's lens ---------- */

const RECEIPT = [
  ["GAS USED", "1,502,359"],
  ["DATA SENT", "1,284 B"],
  ["EVENTS", "52"],
  ["STATUS", "SUCCESS"],
] as const;

function Receipt({ title }: { title: string }) {
  return (
    <div className="receipt relative w-[min(330px,calc(100vw-64px))] bg-chalk px-6 pt-6 pb-10 font-mono text-[14px] text-void">
      <div className="flex justify-between border-b-2 border-dashed border-void/40 pb-3">
        <span className="font-bold">{title}</span>
        <span className="text-void/60">BSC TESTNET</span>
      </div>
      <div className="flex flex-col gap-2.5 pt-4">
        {RECEIPT.map(([k, v]) => (
          <div key={k} className="flex items-baseline gap-2">
            <span>{k}</span>
            <span className="flex-1 border-b border-dotted border-void/40" />
            <span className="font-bold">{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ProofReceipts() {
  return (
    <div className="flex flex-col items-center justify-center gap-10 md:flex-row md:items-start md:gap-24">
      <div className="flex flex-col items-center gap-4">
        <Receipt title="REAL PIN" />
        <span className="font-mono text-xs tracking-[.08em] text-dim">WHAT EVERYONE SEES</span>
      </div>
      <div className="flex flex-col items-center gap-4">
        <div className="relative">
          <Receipt title="FAKE PIN" />
          {/* The guardian's lens: scans the receipt, finds nothing unusual, then lands on the alarm. */}
          <div className="lens-path absolute top-0 left-0 flex items-end" aria-hidden="true">
            <div className="lens relative grid size-[118px] place-items-center overflow-hidden rounded-full border-[5px] border-gold shadow-[0_16px_40px_rgba(0,0,0,.45)]">
              <span className="lens-glass absolute inset-0 bg-white/10 backdrop-blur-[1.5px]" />
              <span className="lens-dark absolute inset-0 bg-void" />
              <span className="absolute top-3 left-4 h-6 w-10 -rotate-[30deg] rounded-full border-t-2 border-white/60" />
              <span className="lens-alarm absolute flex flex-col items-center gap-0.5">
                <span className="font-sans text-lg font-semibold text-alarm">ALARM</span>
                <span className="font-mono text-[9px] tracking-[.08em] text-dim">GUARDIANS ONLY</span>
              </span>
            </div>
            <span className="mb-[-26px] -ml-4 h-14 w-4 -rotate-45 rounded-full bg-gold" />
          </div>
        </div>
        <span className="pt-20 font-mono text-xs tracking-[.08em] text-dim md:pt-0">WHAT YOUR GUARDIANS SEE</span>
      </div>
    </div>
  );
}

/* ---------- Who can read what: sealed envelopes ---------- */

type Holder = "you" | "guardians" | "contact" | "nobody";
const HOLDER: Record<Holder, [string, React.ReactNode]> = {
  you: ["You", <User key="u" className="size-3.5" />],
  guardians: ["Guardians", <Shield key="g" className="size-3.5" />],
  contact: ["Alert contact", <Bell key="c" className="size-3.5" />],
  nobody: ["Nobody", <X key="n" className="size-3.5" />],
};

export function Envelope({ title, holders, note }: { title: string; holders: Holder[]; note?: string }) {
  return (
    <div className="group flex flex-col gap-5 rounded-xl border-[1.5px] border-chalk/70 bg-void p-6">
      <svg viewBox="0 0 160 96" className="h-[96px] w-auto self-start" aria-hidden="true">
        <rect x="2" y="12" width="156" height="82" rx="6" fill="#0d1018" stroke="#f2efe8" strokeOpacity=".6" strokeWidth="2" />
        <path d="M4 94 L64 52 M156 94 L96 52" stroke="#f2efe8" strokeOpacity=".25" strokeWidth="2" fill="none" />
        <path
          d="M4 14 L80 62 L156 14"
          stroke="#f2efe8"
          strokeOpacity=".6"
          strokeWidth="2"
          fill="#151925"
          className="origin-[80px_14px] transition-transform duration-500 group-hover:-scale-y-100"
        />
        <circle cx="80" cy="60" r="15" fill="#e5483c" />
        <circle cx="80" cy="60" r="11" fill="none" stroke="#05070d" strokeOpacity=".3" strokeWidth="1.5" />
        <circle cx="80" cy="57" r="3.2" fill="#05070d" fillOpacity=".55" />
        <path d="M78.2 58.5 L81.8 58.5 L82.8 66 L77.2 66 Z" fill="#05070d" fillOpacity=".55" />
      </svg>
      <span className="font-sans text-2xl font-semibold tracking-[-.03em]">{title}</span>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] tracking-[.08em] text-dim">KEY HOLDERS</span>
        {holders.map((h) => (
          <span
            key={h}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-xs ${
              h === "nobody" ? "border-alarm/50 text-alarm" : "border-chalk/40"
            }`}
          >
            {HOLDER[h][1]}
            {HOLDER[h][0]}
          </span>
        ))}
      </div>
      {note && <span className="font-mono text-xs text-dim">{note}</span>}
    </div>
  );
}
