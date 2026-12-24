import { after, NextResponse } from "next/server";

import { collectForAll } from "@/lib/pool/helper";

export const maxDuration = 60;

// Someone paid in: collect for every wallet now instead of at the next timer. The call names nobody.
export async function POST() {
  after(() => collectForAll().catch((e: unknown) => console.error("[pool]", (e as Error).message)));
  return NextResponse.json({ ok: true }, { status: 202 });
}
