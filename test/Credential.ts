import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { deriveSecret, generatePhrasePair, normalisePhrase, packNote, unpackNote } from '../lib/credential.js';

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
});
