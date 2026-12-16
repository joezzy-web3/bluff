import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  deriveSecret,
  generatePhrasePair,
  normalisePhrase,
  packNote,
  pinPairProblem,
  pinProblem,
  unpackNote,
} from '../lib/credential.js';

const VAULT = '0x47e348a07BC2A0F7fdCacb135966637483d98683';

void describe('credential library', function () {
  void it('generates two different six-word phrases', function () {
    const { real, duress } = generatePhrasePair();
    assert.equal(real.split(' ').length, 6);
    assert.equal(duress.split(' ').length, 6);
    assert.notEqual(real, duress);
  });

  void it('derives a stable 256-bit secret bound to the phrase, chain and vault', async function () {
    const phrase = 'abandon ability able about above absent';
    const a = await deriveSecret(phrase, 97, VAULT);
    assert.equal(await deriveSecret('  ABANDON  ability able about above absent ', 97, VAULT), a);
    assert.notEqual(await deriveSecret(phrase, 56, VAULT), a);
    assert.notEqual(await deriveSecret('abandon ability able about above absurd', 97, VAULT), a);
    assert.ok(a > 0n && a < 2n ** 256n);
    assert.equal(normalisePhrase(' A  b '), 'a b');
  });

  void it('packs and unpacks a 128-byte SOS note', function () {
    const text = 'This is real. Call the police. Check my house first.';
    assert.equal(unpackNote(packNote(text)), text);
    assert.throws(() => packNote('x'.repeat(129)));
  });

  void it('accepts sensible 6-digit PINs and refuses weak or matching ones', async function () {
    assert.equal(pinProblem('482915'), undefined);
    for (const bad of ['12345', '1234567', '12a456', '111111', '123456', '654321'])
      assert.notEqual(pinProblem(bad), undefined);
    assert.equal(pinPairProblem('482915', '730264'), undefined);
    assert.match(pinPairProblem('482915', '482915') ?? '', /differ/);
    // A PIN derives through the same Argon2id path as a phrase.
    assert.notEqual(await deriveSecret('482915', 97, VAULT), await deriveSecret('730264', 97, VAULT));
  });
});
