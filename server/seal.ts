import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { seal } from './vault.js';

const context = process.argv[2];
if (!['RUST_PLAYER_TOKEN', 'TELEGRAM_BOT_TOKEN'].includes(context)) {
  throw new Error('Usage: node dist/server/seal.js RUST_PLAYER_TOKEN|TELEGRAM_BOT_TOKEN');
}
const key = process.env.TRIP_VAULT_KEY;
if (!key) throw new Error('Set TRIP_VAULT_KEY');
const mute = new Writable({ write(_chunk, _encoding, done) { done(); } });
const prompt = createInterface({ input: process.stdin, output: mute, terminal: Boolean(process.stdin.isTTY) });
process.stderr.write(`Enter ${context} (hidden): `);
try {
  const value = await prompt.question('');
  if (!value || value.length > 128) throw new Error('Invalid secret length');
  process.stdout.write(`\n${context}_SEALED=${seal(value, key, context)}\n`);
} finally {
  prompt.close();
}
