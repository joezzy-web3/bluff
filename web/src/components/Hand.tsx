'use client';

import { useState, type CSSProperties } from 'react';

type Card = {
  rank: string;
  suit: string;
  suitColor: string;
  title: string;
  body: string;
  bg: string;
  fg: string;
  icon: React.ReactNode;
};

const stroke = {
  fill: 'none',
  stroke: '#1d1a14',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

export const CARDS: Card[] = [
  {
    rank: 'K',
    suit: '♠',
    suitColor: '#f6ead8',
    title: 'Capped',
    body: 'Only your daily limit can leave',
    bg: '#5b3b2a',
    fg: '#f6ead8',
    icon: <path d="M12 3v18M5 9h14M7 15h10" />,
  },
  {
    rank: 'Q',
    suit: '♥',
    suitColor: '#c0392b',
    title: '24 h hold',
    body: 'New addresses wait a day',
    bg: '#efe3c8',
    fg: '#2a1d10',
    icon: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  },
  {
    rank: 'A',
    suit: '♦',
    suitColor: '#ffd88a',
    title: 'Silent SOS',
    body: 'Your people get a note and your location',
    bg: '#d1281f',
    fg: '#fff6e6',
    icon: (
      <>
        <path d="M4 14l4-9 4 9 4-6 4 6" />
        <path d="M4 18h16" />
      </>
    ),
  },
  {
    rank: 'J',
    suit: '♣',
    suitColor: '#eef3ff',
    title: 'Looks the same',
    body: "Fake PIN or real, the chain can't tell",
    bg: '#4d6aa8',
    fg: '#eef3ff',
    icon: (
      <>
        <circle cx="8" cy="12" r="4" />
        <circle cx="16" cy="12" r="4" />
      </>
    ),
  },
  {
    rank: '7',
    suit: '♠',
    suitColor: '#21180a',
    title: 'Encrypted',
    body: 'Zama FHE on BNB Chain',
    bg: '#e2b93b',
    fg: '#21180a',
    icon: (
      <>
        <rect x="5" y="10" width="14" height="10" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
      </>
    ),
  },
];

// rotate, spread x, extra rotate on spread, lift, z
const POSE = [
  [-30, -330, -14, 0, 3],
  [-15, -170, -7, 0, 4],
  [0, 0, 0, -40, 10],
  [15, 170, 7, 0, 4],
  [30, 330, 14, 0, 3],
] as const;

function Corner({ card, flip }: { card: Card; flip?: boolean }) {
  return (
    <span
      className={`absolute flex items-center text-[30px] leading-none font-extrabold ${
        flip ? 'right-4 bottom-3 rotate-180 flex-col-reverse' : 'top-3 left-4 flex-col'
      }`}
      aria-hidden="true"
    >
      {card.rank}
      <span className="text-[26px]" style={{ color: card.suitColor }}>
        {card.suit}
      </span>
    </span>
  );
}

/** Five feature cards. They deal in and sit fanned; hover spreads them and the card under the cursor
 * comes forward to read. On phones, tap a card to bring it forward. */
export function Hand({ className = '' }: { className?: string }) {
  const [active, setActive] = useState<number | null>(null);
  return (
    <div
      className={`hand ${className}`}
      data-open={active !== null}
      role="group"
      aria-label="What Bluff does: capped, 24 hour hold, silent SOS, looks the same, encrypted"
    >
      {CARDS.map((card, i) => {
        const [r, x, e, lift, z] = POSE[i];
        const style = {
          '--r': `${r}deg`,
          '--x': `${x}px`,
          '--e': `${e}deg`,
          '--lift': `${lift}px`,
          '--delay': `${0.25 + i * 0.07}s`,
          zIndex: z,
        } as CSSProperties;
        return (
          <div
            key={card.title}
            className="card cursor-pointer"
            style={style}
            data-active={active === i}
            onClick={() => setActive((a) => (a === i ? null : i))}
          >
            <div className="card-face" style={{ background: card.bg, color: card.fg }}>
              <Corner card={card} />
              <Corner card={card} flip />
              <div className="mx-auto mt-11 flex size-[150px] items-center justify-center rounded-t-[75px] rounded-b-lg border-[3px] border-[#c9a14a] bg-white/80">
                <svg width="58" height="58" viewBox="0 0 24 24" aria-hidden="true" {...stroke}>
                  {card.icon}
                </svg>
              </div>
              <div className="flex flex-col gap-1.5 px-[18px] pt-3.5 text-center">
                <span className="text-[25px] font-extrabold tracking-[-.02em]">{card.title}</span>
                <span className="text-sm leading-snug opacity-85">{card.body}</span>
                {card.title === 'Encrypted' && (
                  <span
                    className="mt-1.5 flex items-center justify-center gap-2"
                    aria-label="Built with Zama on BNB Chain"
                  >
                    {/* Official marks from the Zama and BNB Chain brand kits. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/partners/zama-z-black.svg" alt="Zama" width={22} height={22} className="rounded-[5px]" />
                    <span className="text-xs opacity-60" aria-hidden="true">
                      ×
                    </span>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/partners/bnb-chain-symbol-black.svg" alt="BNB Chain" width={22} height={22} />
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
