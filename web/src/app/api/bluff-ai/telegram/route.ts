import { NextResponse } from "next/server";

import { bluffAi } from "@/lib/bluffai/config";
import { store } from "@/lib/bluffai/store";
import { sendTelegram } from "@/lib/bluffai/telegram";

type Update = { message?: { chat?: { id?: number }; text?: string } };

// Telegram calls this when someone taps Start on the bot. With a valid invite code, their chat
// joins that vault's family list. Telegram signs each call with our secret token.
export async function POST(req: Request) {
  if (!bluffAi.webhookSecret || req.headers.get("x-telegram-bot-api-secret-token") !== bluffAi.webhookSecret) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const update = (await req.json().catch(() => ({}))) as Update;
  const chatId = update.message?.chat?.id;
  const text = update.message?.text ?? "";
  if (!chatId) return NextResponse.json({ ok: true });

  const code = /^\/start\s+([\w-]{8,32})$/u.exec(text.trim())?.[1];
  const vault = code ? await store.inviteVault(code) : null;
  if (vault) {
    await store.addChat(vault, String(chatId));
    await sendTelegram(
      String(chatId),
      "You're on the list. Bluff AI will message you here only if your friend is ever forced to pay. " +
        "Keep this chat; you don't need to do anything else.",
    );
  } else {
    await sendTelegram(String(chatId), "This bot needs an invite link from a friend who uses Bluff.");
  }
  return NextResponse.json({ ok: true });
}
