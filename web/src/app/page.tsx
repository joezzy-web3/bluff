import Link from "next/link";

import { Hand } from "@/components/Hand";
import { SealedGrid } from "@/components/SealedGrid";
import { SiteLinks } from "@/components/SiteLinks";
import { ForcedScene, PinPairScene, ProofReceipts, SosScene } from "@/components/Illustrations";
import { Logo } from "@/components/Logo";
import record from "@/data/record.json";

const REPO = "https://github.com/joezzy-web3/bluff";
const EVIDENCE = `${REPO}/blob/main/docs/testnet-evidence.md`;
const VAULT = "0x8F7d542a0bA643f065078726DAee66b019640c49";

const SCENES = [<PinPairScene key="1" />, <ForcedScene key="2" />, <SosScene key="3" />];

const STEPS = [
  { n: "01", title: "Set two PINs", body: "A real one and a fake one. Typing either feels exactly the same." },
  {
    n: "02",
    title: "Forced to send? Use the fake one.",
    body: "The money goes, but only up to your daily limit, and new addresses wait a day.",
  },
  {
    n: "03",
    title: "Your people stop it",
    body: "They get your SOS note and location. Any two guardians can cancel the payment before it leaves.",
  },
];

function Hud({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-xl border-[1.5px] border-chalk/80 bg-void font-mono text-[13px] tracking-[.04em] ${className}`}
    >
      {children}
    </div>
  );
}

function AlarmBox({ className = "" }: { className?: string }) {
  return (
    <Hud className={`hud-pop w-[230px] px-[18px] py-3.5 [animation-delay:1.4s] ${className}`}>
      ALARMS RAISED:
      <div className="font-sans text-[58px] leading-[1.05] font-medium tracking-[-.04em]">
        1<span className="blink text-gold">_</span>
      </div>
      <div className="mt-1.5 mb-2 border-t-2 border-dashed border-chalk" />
      VISIBLE ON-CHAIN: 0
    </Hud>
  );
}

function SectionHead({ tag, title }: { tag: string; title: string }) {
  return (
    <div className="flex flex-col gap-4">
      <span className="font-mono text-sm tracking-[.08em] text-gold">{tag}</span>
      <h2 className="text-5xl leading-[.95] font-semibold tracking-[-.045em] sm:text-7xl">{title}</h2>
    </div>
  );
}

export default function Home() {
  return (
    <main className="relative overflow-x-clip">
      <div className="scan fixed inset-0 z-50" aria-hidden="true" />

      {/* Hero */}
      <section className="relative min-h-[900px] overflow-hidden px-6 lg:px-28">
        <div className="pixel-field hills absolute inset-x-0 bottom-0 h-[330px]" aria-hidden="true" />

        <nav className="relative z-20 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-8">
          <Logo />
          <div className="hidden gap-8 font-mono text-[14px] text-dim xl:flex">
            <a className="hover:text-gold" href="#how">
              How it works
            </a>
            <a className="hover:text-gold" href="#proof">
              Proof
            </a>
            <a className="hover:text-gold" href="#encrypted">
              Encryption
            </a>
            <a className="hover:text-gold" href={REPO}>
              GitHub
            </a>
          </div>
          <SiteLinks />
        </nav>

        <div className="relative z-10 flex max-w-[640px] flex-col gap-6 pt-8">
          <span className="font-mono text-sm tracking-[.08em] text-gold">A CRYPTO VAULT WITH A PANIC PIN</span>
          <h1 className="text-[76px] leading-[.86] font-semibold tracking-[-.055em] sm:text-[128px]">
            Hand them
            <br />a <span className="striped">bluff.</span>
          </h1>
          <div className="flex max-w-[560px] flex-col gap-2 font-mono text-base leading-relaxed">
            <p className="font-bold">Forced to send your crypto?</p>
            <p className="text-dim">
              Type your fake PIN. The transfer looks normal. Your trusted people get a silent SOS.
            </p>
          </div>
          <Link
            className="self-start bg-gold px-10 py-[18px] font-mono text-base font-bold tracking-[.04em] text-void hover:brightness-110"
            href="/app"
          >
            TRY IT ON TESTNET
          </Link>
        </div>

        {/* Desktop: the hand on the right with the HUD readout above it. */}
        <AlarmBox className="absolute top-[120px] right-28 z-20 hidden xl:block" />
        <div className="pointer-events-none absolute top-[290px] right-28 hidden h-[560px] w-[600px] origin-[50%_70%] scale-[.72] xl:block">
          <Hand className="pointer-events-auto h-full w-full [--spread:.62] [--tilt:.3]" />
        </div>

        {/* Phones and tablets: the hand under the text. */}
        <div className="relative z-10 mx-auto mt-6 h-[240px] w-full max-w-[600px] sm:h-[330px] xl:hidden">
          <div className="absolute top-0 left-1/2 h-[560px] w-[600px] -translate-x-1/2 origin-top scale-[.4] sm:scale-[.6]">
            <Hand className="h-full w-full [--spread:.5] [--tilt:.3]" />
          </div>
        </div>

        <Hud className="hud-pop absolute bottom-14 left-1/2 z-20 hidden -translate-x-1/2 px-3 py-2 whitespace-nowrap [animation-delay:1.6s] md:block xl:right-28 xl:left-auto xl:translate-x-0">
          EVERY CARD LOOKS THE SAME. THAT&apos;S THE POINT.
        </Hud>
      </section>

      {/* How it works */}
      <section id="how" className="px-6 py-28 lg:px-28">
        <SectionHead tag="HOW IT WORKS" title="Three moves." />
        <div className="relative mt-14">
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            <span className="drift-a absolute top-[10%] left-[5%] size-[340px] rounded-full bg-gold/15 blur-[110px]" />
            <span className="drift-c absolute top-[20%] left-[40%] size-[300px] rounded-full bg-teal/10 blur-[100px]" />
            <span className="drift-b absolute right-[5%] bottom-[5%] size-[340px] rounded-full bg-alarm/15 blur-[110px]" />
          </div>
          <div className="relative grid gap-5 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <div
                key={s.n}
                className="glass-card flex flex-col gap-5 rounded-[22px] p-7 font-mono text-[13px] tracking-[.04em]"
              >
                <div className="grid h-[170px] place-items-center rounded-2xl border border-white/10 bg-void/40">
                  {SCENES[i]}
                </div>
                <span className="text-gold">{s.n}/03</span>
                <span className="font-sans text-[28px] leading-tight font-semibold tracking-[-.03em]">{s.title}</span>
                <div className="border-t-2 border-dashed border-chalk/50" />
                <p className="leading-relaxed text-dim">{s.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Proof */}
      <section id="proof" className="px-6 py-28 lg:px-28">
        <SectionHead tag="PROVEN ON BSC TESTNET" title="Real PIN. Fake PIN. Same footprint." />
        <div className="mt-16 pb-8">
          <ProofReceipts />
        </div>
        <p className="mt-10 text-center font-mono text-sm text-dim">
          Same gas, same data, same events. Only guardians can see the alarm.{" "}
          <a className="text-gold underline-offset-4 hover:underline" href={EVIDENCE}>
            See the transactions →
          </a>
        </p>
        {record.pairs.length > 0 && (
          <div className="mt-8 flex justify-center">
            <Link
              className="bg-gold px-10 py-[18px] font-mono text-base font-bold tracking-[.04em] text-void hover:brightness-110"
              href="/verify"
            >
              SPOT THE FAKE YOURSELF
            </Link>
          </div>
        )}
      </section>

      {/* Encryption */}
      <section id="encrypted" className="px-6 py-28 lg:px-28">
        <SectionHead tag="WHAT STAYS ENCRYPTED" title="Who can read what." />
        <div className="mt-14">
          <SealedGrid />
        </div>
      </section>

      {/* Closing */}
      <section className="relative overflow-hidden px-6 pt-20 pb-64 lg:px-28">
        <div className="pixel-field hills absolute inset-x-0 bottom-0 h-[300px]" aria-hidden="true" />
        <div className="relative z-10 flex flex-col items-start gap-8">
          <h2 className="text-6xl leading-[1.12] font-semibold tracking-[-.055em] sm:text-[112px]">
            Keep your
            <br />
            <span className="striped">poker face.</span>
          </h2>
          <Link
            className="bg-gold px-10 py-[18px] font-mono text-base font-bold tracking-[.04em] text-void hover:brightness-110"
            href="/app"
          >
            TRY IT ON TESTNET
          </Link>
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-4 bg-felt px-6 py-6 font-mono text-[13px] lg:px-28">
        <span>BLUFF® · Zama FHE on BNB Chain testnet</span>
        <a className="hover:text-gold" href={`https://testnet.bscscan.com/address/${VAULT}`}>
          Vault {VAULT.slice(0, 6)}…{VAULT.slice(-4)}
        </a>
        <Link className="hover:text-gold" href="/verify">
          Spot the fake →
        </Link>
        <Link className="hover:text-gold" href="/guardian">
          Guardian watch →
        </Link>
        <a className="hover:text-gold" href="https://x.com/joezzyweb3">
          by @joezzyweb3
        </a>
      </footer>
    </main>
  );
}
