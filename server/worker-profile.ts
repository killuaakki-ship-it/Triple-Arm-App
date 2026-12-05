import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { companionSocket, syncCompanion } from './companion.js';
import { parseTelegram, rustEntityId, text, whole } from './settings.js';
import type { ServiceSettings } from './service.js';

const prefix = 'TRIPLE-ARM-1.';
const charset = /^[A-Za-z0-9_-]+$/;
const id64 = /^\d{17}$/;

function key(passphrase: string, salt: Buffer) {
  if (typeof passphrase !== 'string' || passphrase.length < 16 || passphrase.length > 256) {
    throw new Error('WORKER_PASSPHRASE_INVALID');
  }
  return scryptSync(passphrase, salt, 32);
}

function settings(value: unknown): ServiceSettings {
  if (!value || typeof value !== 'object') throw new Error('WORKER_PROFILE_INVALID');
  const record = value as Partial<ServiceSettings>;
  const rust = record.rust;
  const alarm = record.alarm;
  if (!rust || !id64.test(rust.playerId) || typeof rust.serverId !== 'string' ||
      typeof rust.companionToken !== 'string' || !alarm) throw new Error('WORKER_COMPANION_REQUIRED');
  companionSocket(rust.serverId, rust.companionToken);
  const alarms = (rust.alarms ?? (rust.alarmId ? [{id:String(rust.alarmId),label:alarm.name}] : [])).slice(0,100);
  return {
    rust: {
      host:'', port:0, proxy:false, serverId:rust.serverId, companionToken:rust.companionToken,
      playerId:rust.playerId, playerToken:whole(rust.playerToken,-2147483648,2147483647),
      alarms:alarms.map(item => ({id:rustEntityId(item.id),label:text(item.label,80)}))
    },
    alarm:{ name:text(alarm.name,80), enabled:alarm.enabled === true, cooldown:whole(alarm.cooldown,0,3600) },
    telegram:record.telegram ? parseTelegram({
      token:record.telegram.token, chatId:record.telegram.chatId, commands:record.telegram.commands === true
    }) : undefined
  };
}

export function exportWorker(value: ServiceSettings, passphrase: string) {
  const data = settings(value);
  if (!data.telegram?.chatId) throw new Error('WORKER_TELEGRAM_REQUIRED');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(passphrase,salt), iv);
  cipher.setAAD(Buffer.from(prefix));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]);
  return prefix + Buffer.concat([salt,iv,cipher.getAuthTag(),encrypted]).toString('base64url');
}

export function importWorker(file: string, passphrase: string) {
  const contents = file.trim();
  const encoded = contents.slice(prefix.length);
  if (!contents.startsWith(prefix) || encoded.length < 61 || encoded.length > 65536 || !charset.test(encoded)) {
    throw new Error('WORKER_PROFILE_INVALID');
  }
  const bytes = Buffer.from(encoded,'base64url');
  let decoded: string;
  try {
    const decipher = createDecipheriv('aes-256-gcm',key(passphrase,bytes.subarray(0,16)),bytes.subarray(16,28));
    decipher.setAAD(Buffer.from(prefix));
    decipher.setAuthTag(bytes.subarray(28,44));
    decoded = Buffer.concat([decipher.update(bytes.subarray(44)),decipher.final()]).toString('utf8');
  } catch { throw new Error('WORKER_DECRYPTION_FAILED'); }
  return settings(JSON.parse(decoded));
}

export async function refreshWorker(value: ServiceSettings, transport = fetch): Promise<ServiceSettings> {
  const rust = value.rust;
  if (!rust?.serverId || !rust.companionToken) return value;
  const cloud = await syncCompanion({steamId:rust.playerId,token:rust.companionToken},transport);
  const profile = cloud.profiles.find(item => item.id === rust.serverId);
  if (!profile) throw new Error('WORKER_SERVER_NOT_LISTED');
  // Retain the selection by ID when Facepunch adds or removes other servers.
  const next = settings({...value,rust:profile.rust});
  return JSON.stringify(next) === JSON.stringify(value) ? value : next;
}
