import "server-only";

import { bluffAi } from "./config";

export type Alert = {
  vault: `0x${string}`;
  /** A payment waits right now, so guardians can still stop it. */
  pending: boolean;
  note?: string;
  first?: { lat: number; lon: number };
  latest?: { lat: number; lon: number };
};

const map = (l?: { lat: number; lon: number }) =>
  l ? `https://www.google.com/maps/search/?api=1&query=${l.lat},${l.lon}` : undefined;

const opening = (pending: boolean) =>
  "Someone you protect may be in danger right now. Their wallet just sent the silent alarm (the fake PIN was used). " +
  (pending ? "A payment is waiting. Their guardians can still stop it." : "No payment is waiting right now.");

/** Everything someone acts on is fixed text: the note as written, the place, what to do, and the proof. */
function details(a: Alert): string {
  const lines: string[] = [];
  if (a.note) lines.push(`Their note: “${a.note}”`);
  const where = map(a.latest) ?? map(a.first);
  lines.push(where ? `Last location: ${where}` : "Location: their phone didn't share it.");
  lines.push(
    "Don't call their phone: it could alert the person with them.",
    "Contact the police and their guardians.",
    `Proof: https://testnet.bscscan.com/address/${a.vault}`,
  );
  return lines.join("\n");
}

/** The message that always works, with or without an AI. */
export const fallbackMessage = (a: Alert) => `🚨 Bluff alert: ${opening(a.pending)}\n${details(a)}`;

/** Short and plain, with nothing to tap, call or type. */
const usable = (text: string | undefined): text is string =>
  Boolean(text && text.length <= 320 && !/https?:|www\.|@|\+?\d{4,}|\bcall\b/iu.test(text));

/**
 * Asks the configured model (NEAR AI Cloud by default, inside a TEE) for a calm opening line. It never
 * sees the note, the place or the wallet, and never writes the instructions. Any failure, slow answer
 * or odd text falls back to the fixed opening.
 */
export async function writeMessage(a: Alert): Promise<string> {
  const fallback = fallbackMessage(a);
  if (!bluffAi.aiKey || !bluffAi.aiModel) return fallback;
  try {
    const res = await fetch(`${bluffAi.aiBaseUrl.replace(/\/$/u, "")}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bluffAi.aiKey}` },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        model: bluffAi.aiModel,
        temperature: 0.3,
        max_tokens: 120,
        messages: [
          {
            role: "system",
            content:
              "You write the opening of an emergency alert to family. Rewrite the facts into two or three short, calm, " +
              "clear sentences. Keep every fact. Add no advice, links, numbers, greetings, emojis or guesses.",
          },
          { role: "user", content: opening(a.pending) },
        ],
      }),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content?.trim();
    return usable(text) ? `🚨 Bluff alert: ${text}\n${details(a)}` : fallback;
  } catch {
    return fallback;
  }
}
