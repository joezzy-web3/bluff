import { argon2id } from "hash-wasm";
import { encodeAbiParameters, keccak256, toHex } from "viem";

// The browser twin of lib/credential.ts in the repo root. The two must derive the same secret,
// or a PIN set up from the scripts would not match one typed here.

export const PIN_DIGITS = 6;

/** Lowercase NFKD, single spaces, trimmed. */
export function normalisePhrase(phrase: string): string {
  return phrase.normalize("NFKD").toLowerCase().trim().split(/\s+/u).join(" ");
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  return Uint8Array.from(clean.match(/../gu) ?? [], (b) => parseInt(b, 16));
}

/** Argon2id v1.3 (64 MiB, 3 passes, parallelism 1), salt = "bluff-v1" ‖ chainId (32 bytes) ‖ vault (20 bytes). */
export async function deriveSecret(phrase: string, chainId: number, vault: `0x${string}`): Promise<bigint> {
  const tag = new TextEncoder().encode("bluff-v1");
  const chain = new Uint8Array(32);
  new DataView(chain.buffer).setBigUint64(24, BigInt(chainId));
  const address = hexToBytes(vault);
  if (address.length !== 20) throw new Error("vault address must be 20 bytes");
  const hex = await argon2id({
    password: normalisePhrase(phrase),
    salt: new Uint8Array([...tag, ...chain, ...address]),
    parallelism: 1,
    iterations: 3,
    memorySize: 64 * 1024,
    hashLength: 32,
    outputType: "hex",
  });
  return BigInt(`0x${hex}`);
}

/** Ties a secret to one use, so a copy taken from a transaction that never landed is worthless anywhere
 * else: a "send" of one encrypted amount to one recipient, or a "look" by one reader (no amount), each
 * with one encrypted location. The vault undoes it with the same tag. */
export function bindSecret(
  secret: bigint,
  vault: `0x${string}`,
  use: "send" | "look",
  who: `0x${string}`,
  sealed: { amount?: `0x${string}`; location: `0x${string}` },
): bigint {
  const parts = ["string", "address", "address", "bytes32", "bytes32"].map((type) => ({ type }));
  const values = [use, vault, who, sealed.amount ?? toHex(0, { size: 32 }), sealed.location];
  return secret ^ BigInt(keccak256(encodeAbiParameters(parts, values)));
}

/** (lat + 90) * 1e5 << 32 | (lon + 180) * 1e5, the vault's euint64 location format. */
export function packLocation(lat: number, lon: number): bigint {
  return (BigInt(Math.round((lat + 90) * 1e5)) << 32n) | BigInt(Math.round((lon + 180) * 1e5));
}

/** The device location, or 0,0 after a short wait. Every request carries one either way. */
export function currentLocation(timeoutMs = 4000): Promise<bigint> {
  return new Promise((resolve) => {
    const fallback = () => resolve(packLocation(0, 0));
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return fallback();
    const timer = setTimeout(fallback, timeoutMs + 500);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(timer);
        resolve(packLocation(p.coords.latitude, p.coords.longitude));
      },
      () => {
        clearTimeout(timer);
        fallback();
      },
      { timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}

/** Reverses the vault's location packing. Returns undefined for an empty slot. */
export function unpackLocation(packed: bigint): { lat: number; lon: number } | undefined {
  if (packed === 0n) return undefined;
  const lat = Number(packed >> 32n) / 1e5 - 90;
  const lon = Number(packed & 0xffffffffn) / 1e5 - 180;
  return { lat, lon };
}

/** Reverses the SOS note packing: four 32-byte words, space padded. */
export function unpackNote(words: readonly bigint[]): string {
  const bytes = words.flatMap((w) => Array.from({ length: 32 }, (_, i) => Number((w >> BigInt(8 * (31 - i))) & 0xffn)));
  return new TextDecoder().decode(new Uint8Array(bytes)).replace(/\0+$/u, "").trim();
}

/** Returns why a PIN is weak, or undefined. Same rules as the setup script. */
export function pinProblem(pin: string): string | undefined {
  if (!new RegExp(`^\\d{${PIN_DIGITS}}$`, "u").test(pin)) return `a PIN is exactly ${PIN_DIGITS} digits`;
  if (/^(\d)\1+$/u.test(pin)) return "all digits are the same";
  const steps = [...pin].slice(1).map((d, i) => Number(d) - Number(pin[i]));
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return "digits run in sequence";
  return undefined;
}

/** Checks the duress PIN against the real one. */
export function duressProblem(real: string, duress: string): string | undefined {
  return pinProblem(duress) ?? (real === duress ? "it must differ from the real PIN" : undefined);
}

/** Packs up to 128 bytes of text into the vault's four 32-byte note words, space padded. */
export function packNote(text: string): [bigint, bigint, bigint, bigint] {
  const raw = new TextEncoder().encode(text);
  if (raw.length > 128) throw new Error(`note is ${raw.length} bytes; the limit is 128`);
  const bytes = new Uint8Array(128).fill(0x20);
  bytes.set(raw);
  const word = (w: number) => bytes.slice(w * 32, w * 32 + 32).reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
  return [word(0), word(1), word(2), word(3)];
}
