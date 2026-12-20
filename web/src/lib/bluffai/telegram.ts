import "server-only";

import { bluffAi } from "./config";

/** Sends one plain-text message. Returns false instead of throwing, so one bad chat never stops the rest. */
export async function sendTelegram(chatId: string, text: string): Promise<boolean> {
  if (!bluffAi.telegramToken) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${bluffAi.telegramToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
