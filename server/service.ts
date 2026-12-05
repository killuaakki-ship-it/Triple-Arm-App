import { withRustPresence, type TeamPresence } from './rust-presence.js';
import { deliverPlayerExits } from './exit-delivery.js';
import { playerExits } from './player-exits.js';
import { importPlayerLog, playerLog } from './player-log.js';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { AddressInfo } from 'node:net';
import type { IncomingMessage } from 'node:http';
import type { Database } from './database.js';
import { monitor, type Profile, type QueryRust, type ServerInfo } from './rustplus.js';
import { acknowledgeAlarm, deliverAlarm, listAlarms, recordAlarm, sendTelegram } from './alarms.js';
import { game } from './game.js';
import { rustEntityId } from './settings.js';
import { createBot } from './telegram.js';
import { cancelTimer, finishTimers, startTimer, timers } from './timers.js';
import { markerObservations, saveObservation, serverEvents } from './events.js';
import { addTracker, deleteTracker, playerObservations, pollTracked, trackedPlayers } from './players.js';

export type Options = {
  db: Database;
  key: string;
  port: number;
  host: string;
  telegramTransport?: typeof fetch;
};

export type ServiceSettings = {
  rust?: Profile;
  alarm: { name: string; enabled: boolean; cooldown: number };
  telegram?: { token: string; chatId?: string; commands?: boolean };
};

export async function startService(options: Options, settings: ServiceSettings) {
  const { db } = options;
  try {
    for (const file of ['001.sql', '002.sql', '003.sql', '004.sql', '005.sql', '006.sql', '007.sql', '008.sql', '009.sql']) {
      await db.migrate(readFileSync(new URL(`../../database/${file}`, import.meta.url), 'utf8'));
    }
  } catch {
    await db.close().catch(() => {});
    throw new Error('DATABASE_INITIALIZATION_FAILED');
  }

  const digest = (value: string) => createHash('sha256').update(value).digest();
  const expected = digest(`Bearer ${options.key}`);
  let monitorIds: string[] = [];
  let lastTrackerRefresh = 0;
  let eventFeed: Record<string, { at:string; ok:boolean; count:number }> = {};
  let alarmStatus: Record<string,string> = {};
  let gameServerId: string | undefined;
  let teamPresence: TeamPresence | undefined;
  let stop = new AbortController();
  let tasks: Promise<unknown>[] = [];
  let status = 'PAIRING_REQUIRED';
  let info: ServerInfo | null = null;
  let checkedAt: string | null = null;
  let telegramTestAt = 0;
  let pending = Promise.resolve();
  let query: QueryRust | null = null;
  let bot: ReturnType<typeof createBot> | undefined;
  const rustGame = game(() => status === 'CONNECTED' ? query : null, () => info);

  async function runDeliveries(ids: string[], instance: ReturnType<typeof createBot>, signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        const telegram = await instance.recipient();
        if (telegram) await deliverAlarm(db, ids, telegram, options.telegramTransport);
      } catch {
        console.error('TELEGRAM_QUEUE_UNAVAILABLE');
      }
      await delay(2000, undefined, { signal }).catch(() => {});
    }
  }

  async function runExitDeliveries(instance: ReturnType<typeof createBot>, signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        const telegram = await instance.recipient();
        if (telegram) await deliverPlayerExits(db,telegram,options.telegramTransport);
      } catch { console.error('TELEGRAM_TRACKER_QUEUE_UNAVAILABLE'); }
      await delay(5000,undefined,{signal}).catch(() => {});
    }
  }

  async function runTracker(signal: AbortSignal) {
    let cursor = 0;
    while (!signal.aborted) {
      try { cursor = await pollTracked(db, signal, fetch, cursor) ?? 0; }
      catch { console.error('TRACKER_READ_FAILED'); }
      await delay(30000, undefined, { signal }).catch(() => {});
    }
  }

  async function runTimers(instance: ReturnType<typeof createBot> | undefined, signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        for (const item of await finishTimers(db)) {
          const telegram = await instance?.recipient();
          if (telegram) await sendTelegram(telegram, 'Таймер завершён · ' + item.title, options.telegramTransport);
        }
      } catch {
        console.error('TIMER_TICK_FAILED');
      }
      await delay(2000, undefined, { signal }).catch(() => {});
    }
  }

  async function reply(command: string, args: string, send: (text: string) => Promise<void>,
    photo: (jpeg: Uint8Array) => Promise<void>) {
    const formatClock = (hours: number) => {
      const minutes = Math.floor(hours * 60);
      return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
    };
    switch (command) {
      case '/start':
      case '/help':
        return send('Trip Rust Copilot\n/status /server /servers /map /team /online /time /pop /wipe /alarms /events /cargo /heli /devices /players /timer /timers /notifications /mute /unmute /unlink');
      case '/status':
        return send(status === 'CONNECTED' ? 'Подключён к Rust+ · ' + info?.name : 'Rust+ · ' + status);
      case '/server':
      case '/servers':
        return send(info ? `${info.name}\nИгроки ${info.players}/${info.maxPlayers} · очередь ${info.queuedPlayers}` : 'Нет подтверждённой информации о сервере.');
      case '/pop':
        return send(info ? `Игроки ${info.players}/${info.maxPlayers}` : 'Онлайн недоступен.');
      case '/wipe':
        return send(info?.wipeTime ? 'Последний вайп · ' + new Date(info.wipeTime * 1000).toISOString() : 'Время вайпа не предоставлено.');
      case '/team':
      case '/online': {
        const team = await rustGame.team();
        return send(team.members.filter(member => command === '/team' || member.isOnline)
          .map(member => `${member.isOnline ? '🟢' : '⚪'} ${member.name}`).join('\n') || 'Список пуст.');
      }
      case '/map':
        return photo((await rustGame.map()).jpgImage);
      case '/time': {
        const result = await rustGame.time();
        return send(`Сейчас ${formatClock(result.time)} · рассвет ${formatClock(result.sunrise)} · закат ${formatClock(result.sunset)}`);
      }
      case '/alarms':
      case '/raid': {
        const history = monitorIds.length ? await listAlarms(db, monitorIds) : [];
        return send((settings.rust?.alarmId ? settings.alarm.name : 'Smart Alarm не настроен.') + '\n' +
          history.slice(0, 5).map(event => `Тревога · ${new Date(event.observed_at).toISOString()}`).join('\n'));
      }
      case '/devices':
        return send(settings.rust?.alarmId ? `Smart Alarm · ${settings.rust.alarmId}` : 'Устройства не сохранены.');
      case '/events':
      case '/cargo':
      case '/heli': {
        const names: Record<number, string> = { 4: 'Chinook', 5: 'Cargo Ship', 6: 'Ящик', 8: 'Patrol Helicopter' };
        const markers = (await rustGame.markers()).filter(marker =>
          command === '/cargo' ? marker.type === 5 : command === '/heli' ? marker.type === 8 : Boolean(names[marker.type]));
        return send(markers.map(item => `${names[item.type]} · ${Math.round(item.x)}, ${Math.round(item.y)}`)
          .join('\n') || 'Rust+ не показывает соответствующий маркер.');
      }
      case '/players': {
        return send((await trackedPlayers(db)).slice(0, 15)
          .map(player => `${player.alias || player.observed_name || player.steam_id} · ${player.status}`)
          .join('\n') || 'Трекеров нет.');
      }
      case '/timer': {
        const match = args.match(/^(\d{1,5})\s+(.+)$/);
        if (!match) return send('/timer 10 Название');
        await startTimer(db, match[2], Number(match[1]));
        return send('Таймер сохранён · ' + match[1] + ' мин.');
      }
      case '/timers':
        return send((await timers(db)).filter(timer => !timer.completed_at).slice(0, 15)
          .map(timer => `${timer.title} · ${new Date(timer.ends_at).toISOString()}`).join('\n') || 'Активных таймеров нет.');
      case '/testalert':
        return send('Тест Telegram · Trip Rust Copilot.');
      case '/testcall':
        return send('Звонки в этой сборке недоступны.');
      case '/notifications':
      case '/settings': {
        const state = await bot?.state();
        return send(`Telegram · ${state?.muted ? 'приглушён' : 'включён'}\nТревоги · ${settings.alarm.enabled ? 'активны' : 'отключены'}`);
      }
      default:
        return send('Команда недоступна. Введи /help.');
    }
  }

  async function runServerEvents(serverId: string, signal: AbortSignal) {
    while (!signal.aborted) {
      await delay(18000, undefined, { signal }).catch(() => {});
      const previous = info;
      if (signal.aborted || !previous || status !== 'CONNECTED') continue;
      const revision = serverId + '/' + previous.wipeTime;
      try {
        const match = await rustGame.markers();
        if (!signal.aborted) { await saveObservation(db, revision, 'MAP_MARKER', markerObservations(match)); eventFeed.markers = { at:new Date().toISOString(), ok:true, count:match.length }; }
      } catch { eventFeed.markers = { at:new Date().toISOString(), ok:false, count:0 }; }
      try {
        const team = await rustGame.team();
        if (!signal.aborted) teamPresence = { at:new Date().toISOString(), members:new Map(team.members.map(member => [member.steamId,member.isOnline])) };
        if (!signal.aborted) await saveObservation(db, revision, 'TEAM', team.members.map(member => ({
          key: member.steamId, name: member.name, online: member.isOnline, alive: member.isAlive
        })));
        if(!signal.aborted) eventFeed.team = { at:new Date().toISOString(), ok:true, count:team.members.length };
      } catch { teamPresence = undefined; eventFeed.team = { at:new Date().toISOString(), ok:false, count:0 }; }
    }
  }

  function apply(next: ServiceSettings) {
    const transition = pending.then(async () => {
      stop.abort();
      await Promise.allSettled(tasks);
      tasks = [];
      stop = new AbortController();
      settings = next;
      info = null;
      query = null;
      rustGame.invalidate();
      checkedAt = null;
      monitorIds = [];
      alarmStatus = {}; eventFeed = {};
      gameServerId = undefined; teamPresence = undefined;
      status = next.rust ? 'CONNECTING' : 'PAIRING_REQUIRED';
      bot = next.telegram ? createBot(db, next.telegram, options.telegramTransport) : undefined;
      const signal = stop.signal;
      if (bot) tasks.push(runExitDeliveries(bot,signal));
      if (bot && next.telegram?.commands) tasks.push(bot.poll(signal, reply));
      tasks.push(runTimers(bot, signal), runTracker(signal));
      const rust = next.rust;
      if (!rust) return;
      const serverAddress = rust.serverId || `${rust.host}:${rust.port}`;
      const devices = rust.alarms ?? (rust.alarmId ? [{ id: String(rust.alarmId), label: next.alarm.name }] : []);
      const idFor = (id: string) => `${serverAddress}/${rust.playerId}/${id}`;
      monitorIds = devices.map(device => idFor(device.id));
      alarmStatus = Object.fromEntries(devices.map(device => [device.id, 'WAITING']));
      gameServerId = `${serverAddress}/${rust.playerId}`;
      tasks.push(runServerEvents(gameServerId, signal));
      tasks.push(monitor(rust, (server, state) => {
        status = state;
        info = server;
        checkedAt = new Date().toISOString();
      }, async (active, server, alarmId) => {
        await recordAlarm(db, idFor(alarmId), active, server.name, {
          deviceName: devices.find(device => device.id === alarmId)?.label || next.alarm.name, enabled: next.alarm.enabled, cooldown: next.alarm.cooldown, telegram: await bot?.recipient()
        }).catch(() => { throw new Error('DATABASE_WRITE_FAILED'); });
      }, signal, nextQuery => { query = nextQuery; }, (alarmId, state) => { alarmStatus[alarmId] = state; }));
      if (monitorIds.length && bot) tasks.push(runDeliveries(monitorIds, bot, signal));
    });
    pending = transition.catch(() => {});
    return transition;
  }

  async function body(req: IncomingMessage, limit = 1024) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new Error('REQUEST_TOO_LARGE');
      chunks.push(Buffer.from(chunk));
    }
    try {
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
    } catch {
      // Invalid input is returned as a typed client error.
    }
    throw new Error('INVALID_REQUEST');
  }

  const http = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const send = (code: number, body: unknown) => {
      res.statusCode = code;
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && req.url === '/health') {
      try {
        await db.query('SELECT 1');
        return send(200, { status: 'ok' });
      } catch {
        return send(503, { status: 'database_unavailable' });
      }
    }
    if (!timingSafeEqual(digest(req.headers.authorization || ''), expected)) {
      return send(401, { error: 'UNAUTHORIZED' });
    }
    try {
      if (req.method === 'GET' && req.url === '/dashboard') {
        const alarms = monitorIds.length ? await listAlarms(db, monitorIds) : [];
        return send(200, {
          status, info, checkedAt, alarms, playerExits: await playerExits(db), alarmStatus, monitoringEnabled: settings.alarm.enabled,
          alarmName: settings.rust?.alarmId ? settings.alarm.name : null,
          telegramConfigured: Boolean(settings.telegram), telegramLinked: Boolean((await bot?.state())?.linked)
        });
      }
      if (req.method === 'GET') {
        if (req.url === '/rustplus/team') return send(200, await rustGame.team());
        if (req.url === '/rustplus/time') return send(200, await rustGame.time());
        if (req.url === '/rustplus/markers') return send(200, await rustGame.markers());
        if (req.url === '/rustplus/chat') return send(200, await rustGame.chat());
        if (req.url === '/rustplus/map') {
          const { jpgImage, ...metadata } = await rustGame.map();
          return send(200, { ...metadata, image: Buffer.from(jpgImage).toString('base64') });
        }
      }
      if (req.method === 'POST' && req.url === '/rustplus/chat') {
        const { message } = await body(req);
        if (typeof message !== 'string' || !message.trim() || message.trim().length > 128) {
          return send(400, { error: 'INVALID_CHAT_MESSAGE' });
        }
        await rustGame.send(message.trim());
        return send(200, { ok: true });
      }
      const device = req.url?.match(/^\/rustplus\/devices\/([1-9]\d{0,19})$/);
      if (device) {
        const id = rustEntityId(device[1]);
        if (req.method === 'GET') return send(200, await rustGame.device(id));
        if (req.method === 'POST') {
          const { value } = await body(req);
          if (typeof value !== 'boolean') return send(400, { error: 'INVALID_SWITCH_VALUE' });
          return send(200, await rustGame.switchDevice(id, value));
        }
      }
      const ack = req.url?.match(/^\/alarms\/(\d{1,18})\/ack$/);
      if (req.method === 'POST' && ack) {
        const exists = monitorIds.length && await acknowledgeAlarm(db, monitorIds, ack[1]);
        return exists ? send(200, { ok: true }) : send(404, { error: 'ALARM_NOT_FOUND' });
      }
      if (req.method === 'GET' && req.url === '/events/status') return send(200, eventFeed);
      if (req.method === 'POST' && req.url === '/players/log') {
        const input = await body(req, 2 * 1024 * 1024);
        if (!Array.isArray(input.rows)) return send(400, { error: 'INVALID_PLAYER_LOG' });
        return send(200, await importPlayerLog(db, input.rows));
      }
      const profileLog = req.url?.match(/^\/players\/(\d{1,18})\/log$/);
      if (req.method === 'GET' && profileLog) return send(200, await playerLog(db, profileLog[1]));
      if (req.method === 'GET' && req.url === '/players/exits') return send(200, await playerExits(db));
      if (req.url === '/players') {
        if (req.method === 'GET') return send(200, withRustPresence(await trackedPlayers(db), status === 'CONNECTED' ? teamPresence : undefined));
        if (req.method === 'POST') {
          const created = await addTracker(db, await body(req));
          if (Date.now() - lastTrackerRefresh >= 2000 && typeof created.id === 'string') {
            lastTrackerRefresh = Date.now();
            await pollTracked(db, stop.signal, fetch, 0, created.id).catch(() => {});
          }
          return send(201, created);
        }
      }
      const playerPath = req.url?.match(/^\/players\/(\d{1,18})$/);
      if (playerPath) {
        if (req.method === 'GET') return send(200, await playerObservations(db, playerPath[1]));
        if (req.method === 'DELETE') return await deleteTracker(db, playerPath[1])
          ? send(200, { ok: true }) : send(404, { error: 'TRACKER_NOT_FOUND' });
      }
      if (req.method === 'GET' && req.url === '/events') {
        if (!gameServerId || !info) return send(409, { error: 'RUST_NOT_CONNECTED' });
        return send(200, await serverEvents(db, gameServerId + '/' + info.wipeTime));
      }
      if (req.method === 'GET' && req.url === '/timers') return send(200, await timers(db));
      if (req.method === 'POST' && req.url === '/timers') {
        const input = await body(req);
        return send(201, await startTimer(db, input.title, input.minutes));
      }
      const timerPath = req.url?.match(/^\/timers\/(\d{1,18})$/);
      if (req.method === 'DELETE' && timerPath) {
        return await cancelTimer(db, timerPath[1]) ? send(200, { ok: true }) : send(404, { error: 'TIMER_NOT_FOUND' });
      }
      if (req.method === 'POST' && req.url === '/telegram/link/start') {
        if (!bot || !settings.telegram?.commands) return send(409, { error: 'TELEGRAM_NOT_CONFIGURED' });
        return send(200, await bot.startLink());
      }
      if (req.method === 'POST' && req.url === '/telegram/link') {
        if (!bot || settings.telegram?.chatId || !settings.telegram?.commands) {
          return send(409, { error: 'TELEGRAM_NOT_CONFIGURED' });
        }
        const input = await body(req);
        if (typeof input.code !== 'string') return send(400, { error: 'INVALID_LINK_CODE' });
        const linked = await bot.link(input.code.trim());
        return send(200, { linked: linked.linked });
      }
      if (req.method === 'POST' && req.url === '/telegram/test') {
        if (!settings.telegram) return send(409, { error: 'TELEGRAM_NOT_CONFIGURED' });
        if (Date.now() - telegramTestAt < 10000) return send(429, { error: 'TEST_COOLDOWN' });
        telegramTestAt = Date.now();
        const telegram = await bot?.recipient(false);
        if (!telegram) return send(409, { error: 'TELEGRAM_LINK_REQUIRED' });
        const result = await sendTelegram(telegram, 'Trip Rust Copilot · тестовое уведомление', options.telegramTransport);
        return result.ok ? send(200, { ok: true }) : send(502, { error: result.code });
      }
      return send(404, { error: 'NOT_FOUND' });
    } catch (error) {
      const code = error instanceof Error && /^[A-Z_0-9]+$/.test(error.message) ? error.message : 'SERVICE_UNAVAILABLE';
      return send(code === 'INVALID_REQUEST' ? 400 : code === 'REQUEST_TOO_LARGE' ? 413 : 503, { error: code });
    }
  });
  try {
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(options.port, options.host, resolve);
    });
  } catch {
    await db.close();
    throw new Error('API_LISTEN_FAILED');
  }
  await apply(settings);
  return {
    port: (http.address() as AddressInfo).port,
    apply,
    deliveryRecipient: () => bot?.recipient(),
    async close() {
      http.close();
      http.closeAllConnections();
      await pending;
      stop.abort();
      await Promise.allSettled(tasks);
      await db.close();
    }
  };
}



















