import Link from "next/link";

import { PokerFace } from "@/components/PokerFace";

const VAULT = "0x1569177c6BE7815AFA204e5760C91eE603643F34";

const ROWS = [
  { data: "Which PIN you used", where: "Encrypted", who: "No one. Only the contract compares it." },
  { data: "The alarm", where: "Encrypted", who: "Your guardians and alert contacts. Never you." },
  { data: "SOS note, location", where: "Encrypted", who: "Alert contacts. Blank unless duress." },
  { data: "Amounts, balance, limits", where: "Encrypted", who: "You. The recipient sees only what they got." },
  { data: "Recipient, timing", where: "Public", who: "Anyone, by design. Same for both PINs." },
];

const STEPS = [
  { n: "01", title: "Set two PINs", body: "One real, one duress. Both look identical when you type them." },
  { n: "02", title: "Forced to send? Comply.", body: "Type the duress PIN. The payout is the same, capped by your daily limit and held before release." },
  { n: "03", title: "Your guardians get the signal", body: "Encrypted alarm, your SOS note and location. Only they can decrypt it." },
];

export default function Home() {
  return (
    <main>
      <section className="bg-[radial-gradient(70%_60%_at_72%_30%,rgba(240,185,11,.30),rgba(240,185,11,0)_70%)] px-6 pb-24">
        <div className="mx-auto max-w-[1200px]">
          <nav className="flex flex-wrap items-center justify-between gap-4 py-6">
            <span className="text-lg font-extrabold tracking-[.16em]">BLUFF</span>
            <div className="flex flex-wrap items-center gap-7 text-[15px] text-zinc-300">
              <a className="hidden hover:text-paper sm:inline" href="#how">How it works</a>
              <a className="hidden hover:text-paper sm:inline" href="#proof">Proof</a>
              <a className="hidden hover:text-paper sm:inline" href="#encrypted">What&apos;s encrypted</a>
              <a className="hidden hover:text-paper sm:inline" href="https://github.com/joezzy-web3/bluff">GitHub</a>
              <Link className="rounded-full bg-gold px-5 py-2.5 font-semibold text-ink hover:brightness-105" href="/app">
                Open app
              </Link>
            </div>
          </nav>
          <div className="flex flex-wrap items-center gap-12 pt-12">
            <div className="flex min-w-0 flex-[1_1_460px] flex-col gap-6">
              <span className="font-mono text-[13px] tracking-[.08em] text-gold">FHE VAULT · BNB CHAIN · ZAMA</span>
              <h1 className="text-[clamp(44px,6vw,76px)] font-extrabold leading-none tracking-[-.035em]">
                They can take your phone.
                <br />
                <span className="text-gold">Not your poker face.</span>
              </h1>
              <p className="max-w-[520px] text-[19px] leading-relaxed text-zinc-300">
                Bluff is a vault where the attacker can&apos;t tell you raised the alarm. Two PINs, same payout. Only your
                guardians see which one you used.
              </p>
              <div className="flex flex-wrap gap-3">
                <Link className="rounded-full bg-gold px-7 py-4 font-semibold text-ink hover:brightness-105" href="/app">
                  Launch on testnet
                </Link>
                <a className="rounded-full border border-white/25 px-7 py-4 font-semibold hover:bg-white/10" href="#proof">
                  See the proof
                </a>
              </div>
            </div>
            <div className="min-w-0 flex-[1_1_420px]">
              <PokerFace />
            </div>
          </div>
        </div>
      </section>

      <div className="bg-[linear-gradient(var(--color-ink)_0_48px,var(--color-mist)_48px)]">
        <div className="rounded-t-[var(--radius-sheet)] bg-paper text-ink">
          <section id="proof" className="px-6 py-[72px]">
            <div className="mx-auto flex max-w-[1200px] flex-col gap-9">
              <div className="flex max-w-[720px] flex-col gap-2.5">
                <span className="font-mono text-[13px] tracking-[.08em] text-gold-ink">PROVEN ON BSC TESTNET</span>
                <h2 className="text-[clamp(32px,4vw,48px)] font-extrabold leading-[1.05] tracking-[-.03em]">
                  Real PIN or duress PIN, the chain sees the same thing.
                </h2>
              </div>
              <div className="flex flex-wrap gap-4">
                <a href={`https://testnet.bscscan.com/address/${VAULT}`}
                  className="flex flex-[2_1_380px] flex-col gap-2 rounded-[28px] bg-ink p-7 text-paper">
                  <span className="text-sm text-soft">Gas used, duress vs real</span>
                  <span className="whitespace-nowrap text-[clamp(30px,3.4vw,44px)] font-extrabold tabular-nums tracking-[-.03em]">
                    1,502,359 <span className="text-gold">=</span> 1,502,359
                  </span>
                  <span className="font-mono text-[13px] text-gold">same calldata · same 52 events</span>
                </a>
                <div className="flex flex-[1_1_240px] flex-col justify-between gap-4 rounded-[28px] bg-mist p-7">
                  <span className="text-sm text-muted">Guardian decrypts</span>
                  <span className="text-[30px] font-extrabold tracking-[-.02em] text-alarm-ink">ALARM</span>
                  <span className="text-sm text-muted">only after the duress PIN</span>
                </div>
                <div className="flex flex-[1_1_240px] flex-col justify-between gap-4 rounded-[28px] bg-mist p-7">
                  <span className="text-sm text-muted">Replayed ciphertext</span>
                  <span className="text-[30px] font-extrabold tracking-[-.02em]">Refused</span>
                  <span className="font-mono text-[13px] text-muted">ReplayedInput</span>
                </div>
              </div>
            </div>
          </section>

          <section id="how" className="px-6 pb-[72px] pt-6">
            <div className="mx-auto flex max-w-[1200px] flex-wrap gap-12">
              <h2 className="flex-[1_1_300px] text-[clamp(32px,4vw,48px)] font-extrabold leading-[1.05] tracking-[-.03em]">
                How a bluff works
              </h2>
              <ol className="flex flex-[2_1_520px] flex-col">
                {STEPS.map((s) => (
                  <li key={s.n} className="flex gap-5 border-t border-line py-5 last:border-b">
                    <span className="pt-1 font-mono text-sm text-gold-ink">{s.n}</span>
                    <div>
                      <h3 className="mb-1.5 text-[21px] font-bold">{s.title}</h3>
                      <p className="leading-relaxed text-muted">{s.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </div>

        <section id="encrypted" className="px-6 py-[72px] text-ink">
          <div className="mx-auto flex max-w-[1200px] flex-col gap-7">
            <h2 className="text-[clamp(32px,4vw,48px)] font-extrabold leading-[1.05] tracking-[-.03em]">
              What stays encrypted, and who can decrypt it
            </h2>
            <div className="overflow-x-auto rounded-[28px] bg-paper px-6 py-2">
              <table className="w-full min-w-[640px] border-collapse text-[15px]">
                <thead>
                  <tr className="text-left text-[13px] text-muted">
                    <th className="py-4 font-semibold">Data</th>
                    <th className="py-4 font-semibold">On-chain</th>
                    <th className="py-4 font-semibold">Who can decrypt</th>
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map((r) => (
                    <tr key={r.data} className="border-t border-line">
                      <td className="py-4 font-semibold">{r.data}</td>
                      <td className="py-4">{r.where}</td>
                      <td className="py-4">{r.who}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>

      <footer className="px-6 py-10">
        <div className="mx-auto flex max-w-[1200px] flex-wrap justify-between gap-4 text-sm text-soft">
          <span>
            <span className="font-extrabold tracking-[.16em] text-paper">BLUFF</span> · built on Zama FHEVM · BNB Chain testnet
          </span>
          <span>
            by <a className="text-gold hover:text-paper" href="https://x.com/joezzyweb3">@joezzyweb3</a>
          </span>
        </div>
      </footer>
    </main>
  );
}
