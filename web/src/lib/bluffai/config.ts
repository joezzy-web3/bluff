import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

// Bluff AI's settings, all from the server's environment (Vercel project settings). Nothing here
// ever reaches the browser. Missing optional pieces fall back gracefully; missing keys disable it.
export const bluffAi = {
  /** Guardian key: can confirm (and, late, start) a Stop. Never moves money. */
  guardianKey: process.env.BLUFF_AI_GUARDIAN_KEY as `0x${string}` | undefined,
  /** Alert-contact key: reads the alarm, the SOS note and the location. */
  contactKey: process.env.BLUFF_AI_CONTACT_KEY as `0x${string}` | undefined,
  /** Any OpenAI-compatible endpoint. Default: NEAR AI Cloud, private inference in a TEE. */
  aiBaseUrl: process.env.BLUFF_AI_MODEL_URL ?? "https://cloud-api.near.ai/v1",
  aiKey: process.env.BLUFF_AI_MODEL_KEY,
  /** The model id exactly as the provider lists it. Without one, the fixed message is sent. */
  aiModel: process.env.BLUFF_AI_MODEL,
  telegramToken: process.env.BLUFF_AI_TELEGRAM_TOKEN,
  telegramBot: process.env.NEXT_PUBLIC_BLUFF_AI_BOT ?? "BluffAIBot",
  /** Upstash Redis (REST). Without it, a per-instance memory store is used (fine for a demo). */
  storeUrl: process.env.UPSTASH_REDIS_REST_URL,
  storeToken: process.env.UPSTASH_REDIS_REST_TOKEN,
  /** Encrypts family chat IDs at rest (32 random bytes, base64). */
  storeKey: process.env.BLUFF_AI_STORE_KEY,
  /** Shared secret for the scheduled sweep (GitHub Actions) and Telegram's webhook. */
  cronSecret: process.env.BLUFF_AI_CRON_SECRET,
  webhookSecret: process.env.BLUFF_AI_WEBHOOK_SECRET,
  /** If no human has started a Stop by this share of the hold, Bluff AI starts one. 0 turns it off. */
  autoStopAt: Number(process.env.BLUFF_AI_AUTOSTOP_AT ?? "0.75"),
};

/** Off a developer's machine the shared store and its encryption key are required: without them two servers
 * could act on one alarm at once, and family chat IDs would be stored readable. */
export const bluffAiReady = () =>
  Boolean(
    bluffAi.guardianKey &&
      bluffAi.contactKey &&
      (process.env.NODE_ENV !== "production" || (bluffAi.storeUrl && bluffAi.storeToken && bluffAi.storeKey)),
  );

/** Compares a secret without leaking, through timing, how much of a guess was right. */
export function sameSecret(given: string | null, secret: string | undefined): boolean {
  if (!given || !secret) return false;
  const digest = (t: string) => createHash("sha256").update(t).digest();
  return timingSafeEqual(digest(given), digest(secret));
}
