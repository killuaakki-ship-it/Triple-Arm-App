import type { Profile } from './rustplus.js';

type Fields = Record<string, unknown>;

export function text(value: unknown, maxLength: number) {
  if (typeof value !== 'string' || value.trim().length > maxLength) throw new Error('INVALID_TEXT');
  return value.trim();
}

export function whole(value: unknown, minimum: number, maximum: number) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^-?\d+$/.test(value))) {
    throw new Error('INVALID_NUMBER');
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) throw new Error('INVALID_NUMBER');
  return number;
}

export function parseRust(fields: Fields): Profile {
  const host = text(fields.host, 253);
  const playerId = text(fields.playerId, 17);
  if (!/^(?:[a-z0-9-]+\.)*[a-z0-9-]+$/i.test(host)) throw new Error('INVALID_RUST_HOST');
  if (!/^\d{17}$/.test(playerId)) throw new Error('INVALID_STEAM_ID');
  return {
    host, playerId,
    port: whole(fields.port, 1, 65535),
    playerToken: whole(fields.playerToken, -2147483648, 2147483647),
    alarmId: fields.alarmId === '' || fields.alarmId === undefined ? undefined : whole(fields.alarmId, 1, 4294967295),
    proxy: fields.proxy === true
  };
}

export function parseTelegram(fields: Fields) {
  const token = text(fields.token, 128);
  const chatId = text(fields.chatId ?? '', 21);
  if (!/^\d+:[\w-]+$/.test(token)) throw new Error('INVALID_TELEGRAM_TOKEN');
  if (chatId && !/^-?\d{1,20}$/.test(chatId)) throw new Error('INVALID_TELEGRAM_CHAT');
  return { token, chatId: chatId || undefined, commands: fields.commands === true || !chatId };
}


export function rustEntityId(value: unknown) {
  if (typeof value !== 'string' && !(typeof value === 'number' && Number.isSafeInteger(value))) throw new Error('INVALID_DEVICE_ID');
  const id = String(value);
  if (!/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 18446744073709551615n) throw new Error('INVALID_DEVICE_ID');
  return id;
}
