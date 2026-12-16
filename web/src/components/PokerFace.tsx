"use client";

import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";

// The hero: a poker-faced character peeking over a fan of identical cards.
// On load the cards fan open and shut a few times, then rest. Hovering spreads them and the
// eyes glance sideways. Every card back is identical, like real and duress PINs on-chain.

const CARDS = [
  { angle: -26, extra: -14 },
  { angle: -13, extra: -7 },
  { angle: 0, extra: 0 },
  { angle: 13, extra: 7 },
  { angle: 26, extra: 14 },
];

const EASE_OUT = [0.16, 1, 0.3, 1] as const;
const SPRING = { type: "spring", stiffness: 260, damping: 22 } as const;

function Card({ angle, extra, hover, introDone, reduce, onIntroDone }: {
  angle: number;
  extra: number;
  hover: boolean;
  introDone: boolean;
  reduce: boolean;
  onIntroDone?: () => void;
}) {
  const intro = {
    rotate: [0, angle, angle * 0.15, angle, angle * 0.55, angle],
    y: [10, 0, 0, 0, 0, 0],
    transition: { duration: 3.4, delay: 0.4, ease: EASE_OUT, times: [0, 0.22, 0.4, 0.62, 0.78, 1] },
  };
  const target = reduce
    ? { rotate: angle, y: 0 }
    : hover
      ? { rotate: angle + extra, y: -14, transition: SPRING }
      : introDone
        ? { rotate: angle, y: 0, transition: SPRING }
        : intro;

  return (
    <motion.div
      className="absolute bottom-[22px] left-1/2 -ml-14 h-[162px] w-28 rounded-xl border-2 border-gold bg-[#121214]"
      style={{
        transformOrigin: "50% 135%",
        backgroundImage: "repeating-linear-gradient(45deg, rgba(240,185,11,.16) 0 2px, transparent 2px 12px)",
      }}
      initial={reduce ? false : { rotate: 0, y: 10 }}
      animate={target}
      onAnimationComplete={onIntroDone}
    >
      <span className="flex h-full items-center justify-center text-2xl font-extrabold text-gold">B</span>
    </motion.div>
  );
}

function Eye({ cx, glance, reduce }: { cx: number; glance: boolean; reduce: boolean }) {
  return (
    <g transform={`translate(${cx} 222)`}>
      <ellipse rx="17" ry="12" fill="#f4f4f5" />
      <motion.circle cx={2} cy={1} r={6} fill="#0b0b0c" animate={{ x: glance ? 5 : 0 }} transition={SPRING} />
      {!reduce && (
        <motion.rect
          x={-18} y={-13} width={36} height={26} rx={12} fill="#2b2b30"
          style={{ originY: 0.5 }}
          initial={{ scaleY: 0 }}
          animate={{ scaleY: [0, 0, 1, 0] }}
          transition={{ duration: 0.35, times: [0, 0.3, 0.6, 1], repeat: Infinity, repeatDelay: 4.6, delay: 2 }}
        />
      )}
    </g>
  );
}

export function PokerFace() {
  const reduce = useReducedMotion() ?? false;
  const [hover, setHover] = useState(false);
  const [introDone, setIntroDone] = useState(false);

  return (
    <div
      className="relative mx-auto h-[480px] w-[420px] max-sm:[zoom:0.8]"
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <svg width="420" height="480" viewBox="0 0 420 480" className="absolute inset-0" role="img"
        aria-label="A poker-faced character peeking over a fan of identical cards">
        <path d="M70 480 C78 372 136 330 210 330 C284 330 342 372 350 480 Z" fill="#1c1c20" />
        <path d="M150 344 C170 332 250 332 270 344 L262 380 C240 368 180 368 158 380 Z" fill="#26262b" />
        <rect x="186" y="286" width="48" height="56" rx="20" fill="#2b2b30" />
        <circle cx="210" cy="214" r="92" fill="#2b2b30" />
        <path d="M120 196 C124 132 170 110 214 112 C262 114 300 140 302 196 C282 170 250 160 210 160 C170 160 140 172 120 196 Z" fill="#141416" />
        <path d="M116 184 C150 176 270 176 304 184 L300 196 C266 190 154 190 120 196 Z" fill="#f0b90b" />
        <Eye cx={174} glance={hover} reduce={reduce} />
        <Eye cx={246} glance={hover} reduce={reduce} />
        <path d="M158 200 L190 206" stroke="#0b0b0c" strokeWidth="5" strokeLinecap="round" />
        <path d="M230 206 L262 200" stroke="#0b0b0c" strokeWidth="5" strokeLinecap="round" />
      </svg>
      {CARDS.map((c, i) => (
        <Card key={c.angle} {...c} hover={hover} introDone={introDone} reduce={reduce}
          onIntroDone={i === CARDS.length - 1 && !introDone ? () => setIntroDone(true) : undefined} />
      ))}
      <svg width="420" height="80" viewBox="0 0 420 80" className="absolute -bottom-[14px] left-0" aria-hidden="true">
        <ellipse cx="172" cy="40" rx="34" ry="24" fill="#2b2b30" />
        <ellipse cx="248" cy="40" rx="34" ry="24" fill="#2b2b30" />
      </svg>
      <motion.span
        className="absolute left-1/2 top-1 w-[340px] -ml-[170px] whitespace-nowrap rounded-full bg-gold px-3 py-2 text-center text-[13px] font-semibold text-ink"
        initial={false}
        animate={{ opacity: hover ? 1 : 0, y: hover ? 0 : 6 }}
        transition={{ duration: 0.25, ease: EASE_OUT }}
        aria-hidden={!hover}
      >
        Every card looks the same. That&apos;s the point.
      </motion.span>
    </div>
  );
}
