import { after, NextResponse } from "next/server";

import { runCheck } from "@/lib/bluffai/chain";
import { bluffAi, bluffAiReady, sameSecret } from "@/lib/bluffai/config";
import { store } from "@/lib/bluffai/store";
import { collectForAll } from "@/lib/pool/helper";

export const maxDuration = 300;

// The backup: a timer (Cloudflare, with GitHub Actions behind it) calls this every few minutes in case the phone
// never pinged, for example because it was switched off right after the send.
export async function GET(req: Request) {
  if (!sameSecret(req.headers.get("authorization"), bluffAi.cronSecret && `Bearer ${bluffAi.cronSecret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  after(() => collectForAll().catch((e: unknown) => console.error("[pool]", (e as Error).message)));
  if (!bluffAiReady()) return NextResponse.json({ checking: 0 });
  const vaults = await store.watched();
  // Answers at once and checks afterwards: Zama can take minutes, longer than a timer waits for a reply.
  // Side by side, so one slow vault can't use up the others' time.
  after(() =>
    Promise.all(
      vaults.map((v) =>
        runCheck(v as `0x${string}`, "timer").catch((e: unknown) => console.error("[bluff-ai] sweep", v, (e as Error).message)),
      ),
    ),
  );
  return NextResponse.json({ checking: vaults.length });
}
