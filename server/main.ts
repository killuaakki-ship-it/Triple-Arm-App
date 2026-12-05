import { readFile } from 'node:fs/promises';
import { importWorker, refreshWorker } from './worker-profile.js';
import { postgres } from './database.js';
import { unseal } from './vault.js';
import { parseRust, parseTelegram, whole } from './settings.js';
import { startService } from './service.js';

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const key = required('TRIP_API_KEY');
if (!/^[!-~]{32,512}$/.test(key)) throw new Error('Invalid TRIP_API_KEY');
const profilePath = process.env.TRIP_WORKER_PROFILE;
const initial = profilePath
  ? importWorker(await readFile(profilePath,'utf8'), required('TRIP_WORKER_PASSPHRASE'))
  : (() => {
    const vaultKey = required('TRIP_VAULT_KEY');
    const rust = parseRust({
      host: required('RUST_HOST'), port: required('RUST_PORT'), playerId: required('RUST_PLAYER_ID'),
      playerToken: unseal(required('RUST_PLAYER_TOKEN_SEALED'), vaultKey, 'RUST_PLAYER_TOKEN'),
      alarmId: process.env.RUST_ALARM_ID, proxy: process.env.RUST_USE_PROXY === 'true'
    });
    const secret = process.env.TELEGRAM_BOT_TOKEN_SEALED;
    const telegram = secret || process.env.TELEGRAM_CHAT_ID ? parseTelegram({
      token: unseal(required('TELEGRAM_BOT_TOKEN_SEALED'), vaultKey, 'TELEGRAM_BOT_TOKEN'),
      chatId: process.env.TELEGRAM_CHAT_ID, commands: process.env.TELEGRAM_BOT_COMMANDS === 'true'
    }) : undefined;
    return { rust, telegram, alarm: {
      name: (process.env.RUST_ALARM_NAME || 'Smart Alarm').slice(0, 80),
      enabled: process.env.RUST_ALARM_ENABLED !== 'false',
      cooldown: whole(process.env.RUST_ALARM_COOLDOWN || '30', 0, 3600)
    }};
  })();
let configured = initial;
const service = await startService({
  db: postgres(required('DATABASE_URL')), key, port: 8787, host: process.env.TRIP_BIND || '127.0.0.1'
}, configured);
let syncing = false;
let shuttingDown = false;
let failure = '';
async function sync() {
  if (syncing || shuttingDown || !profilePath) return;
  syncing = true;
  try {
    const refreshed = await refreshWorker(configured);
    if (refreshed !== configured && !shuttingDown) {
      await service.apply(refreshed);
      configured = refreshed;
    }
    failure = '';
  } catch (error) {
    const code = error instanceof Error && /^[A-Z_0-9]+$/.test(error.message) ? error.message : 'WORKER_SYNC_FAILED';
    if (code !== failure) console.error(code);
    failure = code;
  } finally { syncing = false; }
}
const interval = setInterval(() => { void sync(); }, 60000);
interval.unref();
void sync();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { shuttingDown = true; clearInterval(interval); void service.close(); });
}


