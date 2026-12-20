import { connection, NextResponse } from "next/server";

import { bluffAiAddresses } from "@/lib/bluffai/chain";
import { bluffAi, bluffAiReady } from "@/lib/bluffai/config";

// Public facts the app needs: whether Bluff AI is on, its two addresses, and the bot's name.
export async function GET() {
  await connection(); // read settings per request, not at build time
  const { guardian, contact } = bluffAiAddresses();
  return NextResponse.json({ enabled: bluffAiReady(), guardian, contact, bot: bluffAi.telegramBot });
}
