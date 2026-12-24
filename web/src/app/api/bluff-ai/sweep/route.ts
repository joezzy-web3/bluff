import { NextResponse } from "next/server";

import { liveDeps } from "@/lib/bluffai/chain";
import { checkVault } from "@/lib/bluffai/check";
import { bluffAi, bluffAiReady } from "@/lib/bluffai/config";
import { store } from "@/lib/bluffai/store";

export const maxDuration = 60;

// The backup: a timer (Cloudflare, with GitHub Actions behind it) calls this every few minutes in case the phone
// never pinged, for example because it was switched off right after the send.
export async function GET(req: Request) {
  if (!bluffAi.cronSecret || req.headers.get("authorization") !== `Bearer ${bluffAi.cronSecret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!bluffAiReady()) return NextResponse.json({ checked: 0 });
  const vaults = await store.watched();
  // Side by side, so one slow vault can't use up the others' time.
  const results = await Promise.all(
    vaults.map(async (v) => {
      try {
        return (await checkVault(v as `0x${string}`, liveDeps(v as `0x${string}`))).state;
      } catch (e) {
        console.error("[bluff-ai] sweep", v, (e as Error).message);
        return "failed";
      }
    }),
  );
  const failed = results.filter((r) => r === "failed").length;
  return NextResponse.json({ checked: vaults.length, failed });
}
