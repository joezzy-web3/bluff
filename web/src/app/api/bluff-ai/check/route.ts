import { after, NextResponse } from "next/server";
import { isAddress } from "viem";

import { liveDeps } from "@/lib/bluffai/chain";
import { checkVault } from "@/lib/bluffai/check";
import { bluffAiReady } from "@/lib/bluffai/config";

export const maxDuration = 60;

// The wallet pings this after every send, real or fake. The answer is always the same and comes
// back at once; the actual check runs afterwards, so nothing about the alarm leaks to the caller.
export async function POST(req: Request) {
  const { vault } = (await req.json().catch(() => ({}))) as { vault?: string };
  if (vault && isAddress(vault) && bluffAiReady()) {
    after(async () => {
      const started = Date.now();
      try {
        await checkVault(vault, liveDeps(vault));
        console.log(`[bluff-ai] check finished in ${Date.now() - started} ms`); // never the outcome
      } catch (e) {
        console.error("[bluff-ai] check failed", (e as Error).message);
      }
    });
  }
  return NextResponse.json({ ok: true }, { status: 202 });
}
