import { connection, NextResponse } from "next/server";
import { isAddress } from "viem";

import { isBluffVault } from "@/lib/bluffai/chain";
import { bluffAiReady } from "@/lib/bluffai/config";
import { store } from "@/lib/bluffai/store";

// How many people Bluff AI would tell, and how many joined in the last days. Only counts: guardians
// compare them with what their friend says, and notice someone who shouldn't be there.
export async function GET(req: Request) {
  await connection();
  const vault = new URL(req.url).searchParams.get("vault");
  if (!vault || !isAddress(vault) || !bluffAiReady() || !(await isBluffVault(vault))) return NextResponse.json({});
  const members = await store.members(vault);
  return NextResponse.json({ people: members.length, waiting: members.filter((m) => m.from > Date.now()).length });
}
