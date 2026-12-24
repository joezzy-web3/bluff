import { NextResponse } from "next/server";

import { publicClient } from "@/lib/bluffai/chain";
import { bluffAi, sameSecret } from "@/lib/bluffai/config";
import { handleMessage } from "@/lib/bluffai/join";
import { store } from "@/lib/bluffai/store";
import { sendTelegram } from "@/lib/bluffai/telegram";
import { VAULT_ABI } from "@/lib/vault";

type Update = { message?: { chat?: { id?: number }; from?: { first_name?: string }; text?: string } };

// Telegram calls this when someone taps Start on the bot, or a command. It signs each call with our secret token.
export async function POST(req: Request) {
  if (!sameSecret(req.headers.get("x-telegram-bot-api-secret-token"), bluffAi.webhookSecret)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const { message } = (await req.json().catch(() => ({}))) as Update;
  if (!message?.chat?.id) return NextResponse.json({ ok: true });
  const name = (message.from?.first_name ?? "").replace(/[^\p{L}\p{N} .'-]/gu, "").slice(0, 30);
  await handleMessage(String(message.chat.id), name, (message.text ?? "").trim(), {
    ...store,
    send: sendTelegram,
    createdAt: async (vault) =>
      Number(await publicClient.readContract({ address: vault as `0x${string}`, abi: VAULT_ABI, functionName: "createdAt" })) * 1000,
    newTag: () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join(""),
    now: () => Date.now(),
  });
  return NextResponse.json({ ok: true });
}
