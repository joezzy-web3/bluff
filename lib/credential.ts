import { randomInt } from 'node:crypto';

import { wordlist } from '@scure/bip39/wordlists/english.js';
import { argon2id } from 'hash-wasm';

// Bluff credentials, as the spec defines them. Shared by the scripts and, later, the app.

export const PHRASE_WORDS = 6;

/** Six words sampled independently from the BIP-39 English list (about 66 bits). Not a BIP-39 mnemonic. */
export function generatePhrase(): string {
  return Array.from({ length: PHRASE_WORDS }, () => wordlist[randomInt(wordlist.length)]).join(' ');
}

/** A real phrase and a different duress phrase, in the same format. */
export function generatePhrasePair(): { real: string; duress: string } {
  const real = generatePhrase();
  let duress = generatePhrase();
  while (duress === real) duress = generatePhrase();
  return { real, duress };
}

/** Lowercase NFKD, single spaces, trimmed. */
export function normalisePhrase(phrase: string): string {
  return phrase.normalize('NFKD').toLowerCase().trim().split(/\s+/u).join(' ');
}

/** Argon2id v1.3 (64 MiB, 3 passes, parallelism 1), salt = "bluff-v1" ‖ chainId (32 bytes) ‖ vault (20 bytes). */
export async function deriveSecret(phrase: string, chainId: number, vault: `0x${string}`): Promise<bigint> {
  const tag = new TextEncoder().encode('bluff-v1');
  const chain = new Uint8Array(32);
  new DataView(chain.buffer).setBigUint64(24, BigInt(chainId));
  const address = Uint8Array.from(Buffer.from(vault.slice(2), 'hex'));
  if (address.length !== 20) throw new Error('vault address must be 20 bytes');
  const salt = new Uint8Array([...tag, ...chain, ...address]);
  const hex = await argon2id({
    password: normalisePhrase(phrase),
    salt,
    parallelism: 1,
    iterations: 3,
    memorySize: 64 * 1024, // KiB
    hashLength: 32,
    outputType: 'hex',
  });
  return BigInt(`0x${hex}`);
}

/** Packs an SOS note (at most 128 UTF-8 bytes) into four 32-byte words, padded with spaces. */
export function packNote(text: string): [bigint, bigint, bigint, bigint] {
  const raw = new TextEncoder().encode(text);
  if (raw.length > 128) throw new Error(`note is ${String(raw.length)} bytes; the limit is 128`);
  const bytes = new Uint8Array(128).fill(0x20);
  bytes.set(raw);
  const word = (w: number) => bytes.slice(w * 32, w * 32 + 32).reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
  return [word(0), word(1), word(2), word(3)];
}

/** Reverses packNote. */
export function unpackNote(words: readonly bigint[]): string {
  const bytes = words.flatMap((w) => Array.from({ length: 32 }, (_, i) => Number((w >> BigInt(8 * (31 - i))) & 0xffn)));
  return new TextDecoder().decode(new Uint8Array(bytes)).replace(/\0+$/u, '').trimEnd();
}
