"use client";

import { useState } from "react";
import { toast } from "sonner";

import { familyMessage } from "@/lib/bluffai/invite";

type Signer = { signMessage: (args: never) => Promise<`0x${string}`> };
const clockNow = () => Date.now();
type Held = { tag: string; name: string };

/** People who joined an empty family list. Whoever held the owner's phone could be one, so a guardian answers. */
export function FamilyWaiting({
  vault,
  guardian,
  signer,
  count,
  onChange,
}: {
  vault: `0x${string}`;
  guardian: `0x${string}`;
  signer?: Signer;
  count: number;
  onChange: () => void;
}) {
  const [pass, setPass] = useState<{ issuedAt: number; signature: `0x${string}` }>();
  const [held, setHeld] = useState<Held[]>();
  const [busy, setBusy] = useState(false);

  const ask = async (more: { tag?: string; answer?: "confirm" | "remove" } = {}) => {
    if (!signer) return;
    setBusy(true);
    try {
      let current = pass;
      if (!current || clockNow() - current.issuedAt > 9 * 60_000) {
        const issuedAt = clockNow();
        const signature = await signer.signMessage({ account: guardian, message: familyMessage(vault, issuedAt) } as never);
        current = { issuedAt, signature };
        setPass(current);
      }
      const res = await fetch("/api/bluff-ai/family", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vault, guardian, ...current, ...more }),
      });
      if (!res.ok) throw new Error("no answer");
      setHeld(((await res.json()) as { held: Held[] }).held);
      if (more.answer) onChange();
    } catch (e) {
      toast.error(/rejected|denied/iu.test((e as Error).message) ? "Cancelled in wallet" : "Couldn't do that. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const look = "border-[1.5px] px-4 py-2.5 font-bold disabled:opacity-40";
  return (
    <div className="flex flex-col gap-4 rounded-xl border-[1.5px] border-gold bg-void p-6 font-mono text-[13px] tracking-[.04em]">
      <span className="text-gold">WANTS TO JOIN THE FAMILY LIST</span>
      <p className="text-dim">Ask your friend in person before you say yes. They would hear about every alarm.</p>
      {held === undefined ? (
        <button type="button" onClick={() => void ask()} disabled={busy} className={`${look} self-start border-chalk/40 hover:border-chalk`}>
          SEE WHO ({count})
        </button>
      ) : (
        held.map((m) => (
          <div key={m.tag} className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-sans text-2xl font-medium">{m.name || "No name"}</span>
            <span className="flex gap-2">
              <button type="button" onClick={() => void ask({ tag: m.tag, answer: "confirm" })} disabled={busy} className={`${look} border-gold bg-gold text-void`}>
                CONFIRM
              </button>
              <button type="button" onClick={() => void ask({ tag: m.tag, answer: "remove" })} disabled={busy} className={`${look} border-alarm text-alarm`}>
                REMOVE
              </button>
            </span>
          </div>
        ))
      )}
    </div>
  );
}
