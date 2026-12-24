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

/** The message that always works, with or without an AI. */
export function fallbackMessage(a: Alert): string {
  const lines = [
    "🚨 Bluff alert: someone you protect may be in danger right now.",
    "Their wallet just sent the silent alarm (the fake PIN was used).",
    a.pending ? "A payment is waiting. Their guardians can still stop it." : "No payment is waiting right now.",
  ];
  if (a.note) lines.push(`Their note: “${a.note}”`);
  const where = map(a.latest) ?? map(a.first);
  if (where) lines.push(`Last location: ${where}`);
  lines.push(
    "Don't call their phone: it could alert the person with them.",
    "Contact the police and their guardians.",
    `Proof: https://testnet.bscscan.com/address/${a.vault}`,
  );
  return lines.join("\n");
}

/**
 * Asks the configured model (NEAR AI Cloud by default, inside a TEE) to write a short, calm
 * message from the facts. Any failure or slow answer returns the fixed message instead.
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
        max_tokens: 300,
        messages: [
          {
            role: "system",
            content:
              "You write emergency alerts to family members. Rewrite the facts into a short, calm, clear message " +
              "(under 90 words). Keep every link exactly as given. Always say not to call the person's phone, and to " +
              "contact the police and their guardians. No greetings, no emojis except one 🚨 at the start, no guesses.",
          },
          { role: "user", content: fallback },
        ],
      }),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content?.trim();
    // The model must keep the proof link; otherwise trust the fixed message.
    return text && text.includes(a.vault) ? text.slice(0, 1200) : fallback;
  } catch {
    return fallback;
  }
}
