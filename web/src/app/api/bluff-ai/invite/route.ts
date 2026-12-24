import { NextResponse } from "next/server";
import { isAddress } from "viem";

import { isBluffVault, publicClient } from "@/lib/bluffai/chain";
import { bluffAi } from "@/lib/bluffai/config";
import { inviteMessage } from "@/lib/bluffai/invite";
import { store } from "@/lib/bluffai/store";
import { VAULT_ABI } from "@/lib/vault";

// The owner signs once (no gas) to get a Telegram invite link for their family. Only the vault's
// owner can make one. A link works for one day and five people.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { vault?: string; issuedAt?: number; signature?: `0x${string}` };
  const { vault, issuedAt, signature } = body;
  if (!vault || !isAddress(vault) || !signature || typeof issuedAt !== "number") {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  if (Math.abs(Date.now() - issuedAt) > 10 * 60_000) return NextResponse.json({ error: "expired" }, { status: 400 });
  if (!(await isBluffVault(vault))) return NextResponse.json({ error: "not a Bluff wallet" }, { status: 400 });
  const owner = (await publicClient.readContract({ address: vault, abi: VAULT_ABI, functionName: "owner" })) as `0x${string}`;
  const valid = await publicClient.verifyMessage({ address: owner, message: inviteMessage(vault, issuedAt), signature });
  if (!valid) return NextResponse.json({ error: "not the owner" }, { status: 403 });

  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const code = btoa(String.fromCharCode(...bytes)).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
  await store.saveInvite(code, vault);
  await store.watch(vault);
  return NextResponse.json({ link: `https://t.me/${bluffAi.telegramBot}?start=${code}` });
}
