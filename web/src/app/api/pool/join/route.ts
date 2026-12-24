import { NextResponse } from "next/server";
import { isAddress } from "viem";

import { isBluffVault } from "@/lib/bluffai/chain";
import { store } from "@/lib/bluffai/store";
import { helperReady } from "@/lib/pool/helper";

// The wallet says it exists when it's opened, so the helper collects for it along with every other. Real
// Bluff wallets only: each one on the list costs a collect for every deposit.
export async function POST(req: Request) {
  const { vault } = (await req.json().catch(() => ({}))) as { vault?: string };
  if (vault && isAddress(vault) && helperReady() && (await isBluffVault(vault))) await store.joinPool(vault);
  return NextResponse.json({ ok: true });
}
