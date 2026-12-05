import { rustEntityId, whole } from './settings.js';

export const companionOrigin = 'https://companion-rust.facepunch.com';
export const callbackOrigin = 'https://app.playrust.com';
const account = /^\d{17}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
export type Session = { token: string; steamId: string };

export function loginUrl() {
  const url = new URL('/login-direct', companionOrigin);
  url.searchParams.set('returnUrl', callbackOrigin + '/');
  return url.href;
}

export function callbackCode(value: string) {
  const url = new URL(value);
  if (url.origin !== callbackOrigin || url.pathname !== '/') return;
  const code = new URLSearchParams(url.hash.slice(1)).get('code');
  if (code && /^[A-Za-z0-9._~+/=-]{8,4096}$/.test(code)) return code;
}

async function call(route: string, body: object, transport: typeof fetch) {
  return transport(companionOrigin + route, {
    method: 'POST', redirect: 'error',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000)
  });
}

export async function exchange(code: string, transport = fetch): Promise<Session> {
  const response = await call('/login/exchange', { code }, transport);
  if (!response.ok) throw new Error('COMPANION_LOGIN_FAILED');
  const { token, steamId } = record(await response.json());
  if (typeof token !== 'string' || !token || token.length > 8192 ||
      typeof steamId !== 'string' || !account.test(steamId)) throw new Error('COMPANION_LOGIN_FAILED');
  return { token, steamId };
}

function unsignedLong(value: unknown) {
  const input = record(value);
  if (typeof input.low === 'number' && typeof input.high === 'number') {
    return ((BigInt(input.high >>> 0) << 32n) | BigInt(input.low >>> 0)).toString();
  }
  return value;
}

export function decodeSync(payload: unknown, session: Session) {
  const doc = record(typeof payload === 'string' ? JSON.parse(payload) : payload);
  if (payload != null && !Array.isArray(doc.servers)) throw new Error('COMPANION_SYNC_FORMAT');
  const profiles = new Map<string, {
    id: string; label: string; devices: Array<{ id: string; label: string; type: number }>;
    rust: { host: string; port: number; proxy: boolean; playerId: string; playerToken: number; serverId: string; companionToken: string; alarmId?: string; alarms: Array<{id: string; label: string}> };
  }>();
  for (const item of (doc.servers as unknown[] | undefined ?? []).slice(0, 200)) {
    const data = record(item);
    if (typeof data.id !== 'string' || !uuid.test(data.id) || unsignedLong(data.playerId) !== session.steamId) continue;
    try {
      const id = data.id.toLowerCase();
      const label = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 100) : 'Rust+ ' + id.slice(0, 8);
      const devices = new Map<string, { id: string; label: string; type: number }>();
      const groups = Array.isArray(data.entityCategories) ? data.entityCategories : [];
      for (const group of groups) {
        const entries = record(group).entities;
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
          const fields = record(entry);
          try {
            const id = rustEntityId(unsignedLong(fields.entityId));
            const type = typeof fields.type === 'string' && /^(Switch|Alarm|StorageMonitor)$/i.test(fields.type)
              ? ['switch','alarm','storagemonitor'].indexOf(fields.type.toLowerCase()) + 1 : Number(fields.type);
            if (id && [1, 2, 3].includes(type)) devices.set(id, {
              id, type, label: typeof fields.name === 'string' && fields.name.trim() ? fields.name.trim().slice(0, 80) : '#' + id
            });
          } catch { /* Ignore incomplete devices. */ }
        }
      }
      const alarms = [...devices.values()].filter(device => device.type === 2).map(({ id, label }) => ({ id, label }));
      const alarmId = alarms[0]?.id;
      profiles.set(id, { id, label, devices: [...devices.values()], rust: {
        host: '', port: 0, proxy: false, serverId: id, companionToken: session.token,
        playerId: session.steamId, playerToken: whole(data.playerToken, -2147483648, 2147483647), alarmId, alarms
      } });
    } catch { /* The other paired servers are still usable. */ }
  }
  return { profiles: [...profiles.values()], active: typeof doc.currentServerId === 'string' ? doc.currentServerId.toLowerCase() : undefined };
}

export async function syncCompanion(session: Session, transport = fetch) {
  const response = await call('/api/syncData', { AuthToken: session.token }, transport);
  if (response.status === 204) return decodeSync(null, session);
  if (response.status === 401 || response.status === 403) throw new Error('COMPANION_SESSION_EXPIRED');
  if (!response.ok) throw new Error('COMPANION_SYNC_FAILED');
  return decodeSync(record(await response.json()).payload, session);
}

export function companionSocket(id: string, token: string) {
  if (!uuid.test(id) || !token || token.length > 8192) throw new Error('COMPANION_LOGIN_FAILED');
  return {
    url: 'wss://companion-rust.facepunch.com/socket/' + id,
    protocols: ['rustplus.auth.v1', Buffer.from(token, 'utf8').toString('base64url')]
  };
}



