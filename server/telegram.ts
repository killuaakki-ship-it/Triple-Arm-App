import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Database } from './database.js';
import { sendTelegram } from './alarms.js';

type Endpoint = { token: string; chatId?: string; commands?: boolean };
type Update = { update_id: number; message?: { date: number; text?: string; chat: { id: number; type: string } } };
type Command = (name: string, args: string, send: (text: string) => Promise<void>, photo: (jpeg: Uint8Array) => Promise<void>) => Promise<void>;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export async function telegramIdentity(token: string, transport = fetch) {
  const response = await transport(`https://api.telegram.org/bot${token}/getMe`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000)
  });
  const data = await response.json().catch(() => null) as { ok?: boolean; result?: { username?: string; is_bot?: boolean } } | null;
  const username = data?.result?.username;
  if (!response.ok || data?.ok !== true || data.result?.is_bot !== true ||
      typeof username !== 'string' || !/^[A-Za-z0-9_]{5,32}$/.test(username)) throw new Error('TELEGRAM_BOT_UNVERIFIED');
  return username;
}

export function createBot(db: Database, config: Endpoint, transport = fetch) {
  const botId = hash(config.token);
  let linkAttempt = 0;

  async function state() {
    const { rows: [row] } = await db.query<{ chat_id: string | null; muted: boolean }>(
      'SELECT chat_id, muted FROM telegram_link WHERE bot=$1', [botId]);
    const chatId = row?.chat_id || config.chatId;
    return { chatId, linked: Boolean(chatId), muted: row?.muted ?? false };
  }

  async function recipient(respectMute = true) {
    const { chatId, muted } = await state();
    return chatId && (!respectMute || !muted) ? { token: config.token, chatId } : undefined;
  }

  async function link(code: string) {
    if (Date.now() - linkAttempt < 1000) throw new Error('TEST_COOLDOWN');
    linkAttempt = Date.now();
    if (!/^\w{4}-\w{4}-\w{4}$/.test(code)) throw new Error('INVALID_LINK_CODE');
    await db.transaction(async query => {
      const { rows: [claim] } = await query<{ chat_id: string }>(`
        DELETE FROM telegram_challenge WHERE hashed_code=$1 AND bot=$2 AND expires_at > now()
        RETURNING chat_id`, [hash(code.toUpperCase()), botId]);
      if (!claim) throw new Error('INVALID_LINK_CODE');
      await query(`
        INSERT INTO telegram_link(bot,chat_id) VALUES ($1,$2)
        ON CONFLICT (bot) DO UPDATE SET chat_id=$2,muted=false`, [botId, claim.chat_id]);
      await query('DELETE FROM telegram_challenge WHERE bot=$1', [botId]);
    });
    return state();
  }

  async function startLink() {
    if (config.chatId) throw new Error('TELEGRAM_MANUAL_CHAT');
    const token = 'triple_' + randomBytes(18).toString('base64url');
    const username = await telegramIdentity(config.token, transport);
    await db.query(`INSERT INTO telegram_start_link(bot,hashed_code,expires_at)
      VALUES ($1,$2,now()+interval '10 minutes')
      ON CONFLICT (bot) DO UPDATE SET hashed_code=EXCLUDED.hashed_code,expires_at=EXCLUDED.expires_at`, [botId, hash(token)]);
    return { username, url: 'https://t.me/' + username + '?start=' + token };
  }

  async function claimStartLink(token: string, chatId: string) {
    return db.transaction(async query => {
      const { rows } = await query(`DELETE FROM telegram_start_link WHERE bot=$1 AND hashed_code=$2
        AND expires_at>now() RETURNING bot`, [botId, hash(token)]);
      if (!rows.length) return false;
      await query(`INSERT INTO telegram_link(bot,chat_id) VALUES ($1,$2)
        ON CONFLICT (bot) DO UPDATE SET chat_id=$2,muted=false`, [botId, chatId]);
      await query('DELETE FROM telegram_challenge WHERE bot=$1', [botId]);
      return true;
    });
  }

  async function setMute(muted: boolean) {
    await db.query(`INSERT INTO telegram_link(bot,muted) VALUES ($1,$2)
      ON CONFLICT (bot) DO UPDATE SET muted=$2`, [botId, muted]);
  }

  async function handle(update: Update, handleCommand: Command, start: number) {
    const incoming = update.message;
    if (!incoming?.text || incoming.date < start || !Number.isSafeInteger(incoming.chat.id)) return;
    const chatId = String(incoming.chat.id);
    const [raw, ...rest] = incoming.text.trim().split(/\s+/);
    const command = raw.toLowerCase().split('@')[0];
    if (!command.startsWith('/')) return;
    const send = async (text: string) => {
      await sendTelegram({ token: config.token, chatId }, text.slice(0, 3900), transport);
    };
    const photo = async (jpeg: Uint8Array) => {
      if (jpeg.byteLength > 9 * 1024 * 1024) throw new Error('MAP_TOO_LARGE');
      const data = new FormData();
      data.set('chat_id', chatId);
      data.set('photo', new Blob([Uint8Array.from(jpeg)], { type: 'image/jpeg' }), 'rust-map.jpg');
      const response = await transport(`https://api.telegram.org/bot${config.token}/sendPhoto`, {
        method: 'POST', body: data, redirect: 'error', signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Error('TELEGRAM_PHOTO_REJECTED');
    };
    if (command === '/start' && incoming.chat.type === 'private' && !config.chatId &&
        /^triple_[A-Za-z0-9_-]{24}$/.test(rest[0] ?? '')) {
      if (await claimStartLink(rest[0], chatId)) await send('Telegram привязан к Triple Arm. Тревоги будут приходить сюда.');
      else await send('Эта ссылка уже использована или истекла. Создай новую в Triple Arm.');
      return;
    }
    const current = await state();
    if (chatId !== current.chatId) {
      if (command !== '/start' || incoming.chat.type !== 'private' || config.chatId) return;
      const code = randomBytes(6).toString('hex').toUpperCase().match(/.{4}/g)!.join('-');
      await db.transaction(async query => {
        await query('DELETE FROM telegram_challenge WHERE expires_at <= now()');
        const { rows } = await query('SELECT 1 FROM telegram_challenge WHERE bot=$1 AND chat_id=$2', [botId, chatId]);
        if (rows.length) return;
        await query(`INSERT INTO telegram_challenge(hashed_code,bot,chat_id,expires_at)
          SELECT $1,$2,$3,now()+interval '10 minutes' WHERE
          (SELECT count(*) FROM telegram_challenge WHERE bot=$2) < 50
          ON CONFLICT DO NOTHING`, [hash(code), botId, chatId]);
      });
      const { rows } = await db.query('SELECT 1 FROM telegram_challenge WHERE hashed_code=$1', [hash(code)]);
      if (rows.length) await send(`Код привязки Trip Rust Copilot: ${code}\nВведи его в клиенте в течение 10 минут.`);
      return;
    }
    if (command === '/mute' || command === '/unmute') {
      const muted = command === '/mute';
      await setMute(muted);
      await send(muted ? 'Уведомления Telegram приостановлены.' : 'Уведомления Telegram включены.');
      return;
    }
    if (command === '/unlink') {
      if (config.chatId) { await send('ID чата задан вручную. Удали его в настройках Trip Rust Copilot.'); return; }
      await db.query('DELETE FROM telegram_link WHERE bot=$1', [botId]);
      await send('Чат отвязан.');
      return;
    }
    await handleCommand(command, rest.join(' '), send, photo).catch(async () => {
      await send('Данные для этой команды сейчас недоступны.');
    });
  }

  async function poll(signal: AbortSignal, handler: Command) {
    const start = Math.floor(Date.now() / 1000);
    let offset: number | undefined;
    while (!signal.aborted) {
      try {
        const response = await transport(`https://api.telegram.org/bot${config.token}/getUpdates`, {
          method: 'POST', redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ offset, timeout: 20, limit: 40, allowed_updates: ['message'] }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(27000)])
        });
        const payload = await response.json() as { ok?: boolean; result?: Update[] };
        if (!response.ok || !payload.ok || !Array.isArray(payload.result)) throw new Error('TELEGRAM_POLL_FAILED');
        for (const update of payload.result) {
          if (signal.aborted) break;
          if (!Number.isSafeInteger(update.update_id)) continue;
          await handle(update, handler, start);
          offset = update.update_id + 1;
        }
      } catch {
        if (signal.aborted) break;
        await delay(5000, undefined, { signal }).catch(() => {});
      }
    }
  }

  return { state, recipient, link, startLink, poll };
}


