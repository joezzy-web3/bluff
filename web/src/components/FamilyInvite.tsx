"use client";

import { useState } from "react";
import { toast } from "sonner";

import { inviteMessage } from "@/lib/bluffai/invite";

type Signer = { signMessage: (args: never) => Promise<`0x${string}`> };

const TEXT = "Watch over me on Bluff: tap Start, and you'll only hear from this bot if I'm ever forced to pay.";
const clockNow = () => Date.now();

/**
 * The Telegram invite, in two taps: the first signs for a link (no gas), the second shares it.
 * Phones only open the share sheet straight after a tap, and signing uses the first one up.
 */
export function useFamilyInvite(vault: `0x${string}` | undefined, owner: `0x${string}` | undefined, wallet?: Signer) {
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ vault: string; link: string }>();
  const link = made && made.vault === vault ? made.link : undefined;

  const sign = async () => {
    if (!vault || !owner || !wallet) return;
    setBusy(true);
    try {
      const issuedAt = clockNow();
      const signature = await wallet.signMessage({ account: owner, message: inviteMessage(vault, issuedAt) } as never);
      const res = await fetch("/api/bluff-ai/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vault, issuedAt, signature }),
      });
      if (!res.ok) throw new Error("no invite");
      setMade({ vault, link: ((await res.json()) as { link: string }).link });
    } catch (e) {
      const cancelled = /rejected|denied/iu.test((e as Error).message);
      toast.error(cancelled ? "Cancelled in wallet" : "Couldn't make an invite. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const share = async (url: string) => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text: TEXT, url });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return; // they closed the share sheet
      }
    }
    try {
      await navigator.clipboard.writeText(`${TEXT} ${url}`);
      toast.success("Invite copied. Send it to family.");
    } catch {
      toast.error("Couldn't copy");
    }
  };

  return {
    busy,
    ready: link !== undefined,
    press: () => void (link ? share(link) : sign()),
  };
}
