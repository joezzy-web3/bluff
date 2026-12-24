import { connection, NextResponse } from "next/server";
import { isAddress } from "viem";

import { isBluffVault, publicClient } from "@/lib/bluffai/chain";
import { bluffAiReady } from "@/lib/bluffai/config";
import { familyMessage } from "@/lib/bluffai/invite";
import { store } from "@/lib/bluffai/store";
import { VAULT_ABI } from "@/lib/vault";

// How many people Bluff AI would tell, how many joined in the last days, and how many wait for a guardian.
// Only counts: guardians compare them with what their friend says.
export async function GET(req: Request) {
  await connection();
  const vault = new URL(req.url).searchParams.get("vault");
  if (!vault || !isAddress(vault) || !bluffAiReady() || !(await isBluffVault(vault))) return NextResponse.json({});
  const members = await store.members(vault);
  const held = members.filter((m) => m.held).length;
  return NextResponse.json({
    people: members.length - held,
    waiting: members.filter((m) => !m.held && m.from > Date.now()).length,
    held,
  });
}

// A guardian signs once (no gas) to see who is waiting for them, then confirms or removes each one.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    vault?: string;
    guardian?: string;
    issuedAt?: number;
    signature?: `0x${string}`;
    tag?: string;
    answer?: "confirm" | "remove";
  };
  const { vault, guardian, issuedAt, signature, tag, answer } = body;
  if (!vault || !isAddress(vault) || !guardian || !isAddress(guardian) || !signature || typeof issuedAt !== "number") {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  if (Math.abs(Date.now() - issuedAt) > 10 * 60_000) return NextResponse.json({ error: "expired" }, { status: 400 });
  if (!bluffAiReady() || !(await isBluffVault(vault))) return NextResponse.json({ error: "not a Bluff wallet" }, { status: 400 });
  const [isGuardian, valid] = await Promise.all([
    publicClient.readContract({ address: vault, abi: VAULT_ABI, functionName: "isGuardian", args: [guardian] }),
    publicClient.verifyMessage({ address: guardian, message: familyMessage(vault, issuedAt), signature }),
  ]);
  if (!isGuardian || !valid) return NextResponse.json({ error: "not a guardian" }, { status: 403 });

  if (tag && answer) {
    const held = (await store.members(vault)).some((m) => m.tag === tag && m.held);
    if (held) await (answer === "confirm" ? store.confirmMember(vault, tag) : store.removeMember(vault, tag));
  }
  const held = (await store.members(vault)).filter((m) => m.held);
  return NextResponse.json({ held: held.map((m) => ({ tag: m.tag, name: m.name ?? "" })) });
}
