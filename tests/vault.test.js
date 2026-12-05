import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { seal, unseal } from '../dist/server/vault.js';

test('vault authenticates ciphertext, key, and secret purpose', () => {
  const key = randomBytes(32).toString('hex');
  const value = '-12345678';
  const encrypted = seal(value, key, 'RUST_PLAYER_TOKEN');
  assert.equal(unseal(encrypted, key, 'RUST_PLAYER_TOKEN'), value);
  assert.notEqual(seal(value, key, 'RUST_PLAYER_TOKEN'), encrypted);
  assert.throws(() => unseal(encrypted, key, 'TELEGRAM_BOT_TOKEN'), /SECRET_DECRYPTION_FAILED/);
  assert.throws(() => unseal(encrypted, randomBytes(32).toString('hex'), 'RUST_PLAYER_TOKEN'), /SECRET_DECRYPTION_FAILED/);
  const changed = Buffer.from(encrypted, 'base64url');
  changed[28] ^= 1;
  assert.throws(() => unseal(changed.toString('base64url'), key, 'RUST_PLAYER_TOKEN'), /SECRET_DECRYPTION_FAILED/);
});
