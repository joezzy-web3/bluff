"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { PublicClient } from "viem";

import { line } from "@/components/walletUi";
import { payIn, POOL_AMOUNTS } from "@/lib/pool/pool";

type Wallet = { writeContract: (args: never) => Promise<`0x${string}`> };

/** Pays into the pool for `vault`, from whichever wallet is connected. */
export function usePayIn(pc?: PublicClient, wallet?: Wallet, from?: `0x${string}`) {
  const [size, setSize] = useState(1);
  const [progress, setProgress] = useState("");
  const pay = async (vault: `0x${string}`) => {
    if (!pc || !wallet || !from) return false;
    try {
      await payIn({ pc, wallet, from, vault, size }, setProgress);
      return true;
    } catch (e) {
      console.error("[pay in]", e);
      const msg = (e as Error).message.split("\n")[0] ?? "";
      toast.error(/rejected|denied/iu.test(msg) ? "Cancelled in wallet" : msg.slice(0, 140) || "Didn't go through");
      return false;
    } finally {
      setProgress("");
    }
  };
  return { size, setSize, progress, pay };
}

export function AmountPicker({ size, onPick, disabled }: { size: number; onPick: (size: number) => void; disabled?: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Amount">
      {POOL_AMOUNTS.map((amount, i) => (
        <button
          key={amount}
          type="button"
          aria-pressed={size === i}
          disabled={disabled}
          onClick={() => onPick(i)}
          className={`h-14 rounded-2xl border-[1.5px] text-lg font-semibold disabled:opacity-40 ${
            size === i ? "border-chalk bg-chalk text-void" : `${line} hover:border-chalk/40`
          }`}
        >
          {amount.toLocaleString("en-US")}
        </button>
      ))}
    </div>
  );
}
