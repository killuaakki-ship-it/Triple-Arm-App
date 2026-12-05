import { companionSocket } from './companion.js';
import { setTimeout as delay } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import protobuf from 'protobufjs';

const schema = protobuf.parse(readFileSync(new URL('../../server/rustplus.proto', import.meta.url), 'utf8'), {
  keepCase: true
}).root;
const request = schema.lookupType('Request');
const message = schema.lookupType('Message');

export type ServerInfo = { name: string; players: number; maxPlayers: number; queuedPlayers: number; wipeTime: number; mapSize?: number };
type Point = { x: number; y: number };
type Member = Point & { steamId: { toString(): string }; name: string; isOnline: boolean; isAlive: boolean };
export type Reply = {
  seq: number; error?: unknown; success?: unknown; info?: ServerInfo;
  time?: { time: number; sunrise: number; sunset: number };
  map?: { width: number; height: number; jpgImage: Uint8Array; oceanMargin: number; monuments: Array<Point & { token: string }> };
  mapMarkers?: { markers: Array<Point & { id: number; name: string; type: number }> };
  teamInfo?: { members: Member[]; leaderSteamId: { toString(): string } };
  teamChat?: { messages: Array<{ name: string; message: string; time: number }> };
  entityInfo?: { type: number; payload: { value?: boolean; items: Array<{ itemId: number; quantity: number; itemIsBlueprint: boolean }>; capacity?: number; hasProtection?: boolean; protectionExpiry?: number } };
};
export type QueryRust = (fields: object) => Promise<Reply>;
export type Profile = { host: string; port: number; playerId: string; playerToken: number; alarmId?: number | string; alarms?: Array<{ id: string; label: string }>; proxy: boolean; serverId?: string; companionToken?: string };

export async function monitor(
  profile: Profile,
  onStatus: (info: ServerInfo | null, state: string) => void,
  onReading: (active: boolean, info: ServerInfo, alarmId: string) => Promise<void>,
  signal: AbortSignal,
  onSession?: (query: QueryRust | null) => void,
  onAlarm?: (id: string, state: string) => void
) {
  const relay = profile.serverId && profile.companionToken
    ? companionSocket(profile.serverId, profile.companionToken) : undefined;
  const url = relay?.url ?? `ws://${profile.host}:${profile.port}`;
  const alarms = profile.alarms?.map(alarm => alarm.id) ?? (profile.alarmId ? [String(profile.alarmId)] : []);
  let backoff = 1000;

  while (!signal.aborted) {
    let socket: WebSocket | undefined;
    const stop = () => socket?.close();
    try {
      onStatus(null, 'CONNECTING');
      socket = relay ? new WebSocket(url, relay.protocols) : new WebSocket(url);
      const connection = socket;
      connection.binaryType = 'arraybuffer';
      signal.addEventListener('abort', stop, { once: true });
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('HANDSHAKE_TIMEOUT')), 8000);
        const opened = () => finish();
        const failed = () => finish(new Error('SOCKET_CLOSED'));
        function finish(error?: Error) {
          clearTimeout(timer);
          connection.removeEventListener('open', opened);
          connection.removeEventListener('close', failed);
          connection.removeEventListener('error', failed);
          if (error) reject(error);
          else resolve();
        }
        connection.addEventListener('open', opened);
        connection.addEventListener('close', failed);
        connection.addEventListener('error', failed);
      });

      let seq = 0;
      let serverInfo: ServerInfo | undefined;
      const verified = new Set<string>();
      const broadcastRevision = new Map<string, number>();
      let dbQueue = Promise.resolve();
      function record(active: boolean, info: ServerInfo, id: string) {
        const action = dbQueue.then(() => onReading(active, info, id));
        dbQueue = action.catch(() => { connection.close(); });
        return action;
      }
      connection.addEventListener('message', (event: MessageEvent) => {
        if (!verified.size || !serverInfo || !(event.data instanceof ArrayBuffer) || event.data.byteLength > 131072) return;
        try {
          const decoded = message.decode(new Uint8Array(event.data)) as unknown as {
            broadcast?: { entityChanged?: { entityId: { toString(): string }; payload: { value?: boolean } } };
          };
          const alarm = decoded.broadcast?.entityChanged;
          const id = alarm?.entityId.toString();
          if (!alarm || !id || !verified.has(id)) return;
          broadcastRevision.set(id, (broadcastRevision.get(id) ?? 0) + 1);
          void record(alarm.payload.value === true, serverInfo, id).catch(() => {});
        } catch {
          // Unrecognized messages are excluded from the alarm stream.
        }
      });
      function query(fields: object) {
        return new Promise<Reply>((resolve, reject) => {
          if (connection.readyState !== WebSocket.OPEN) return reject(new Error('SOCKET_CLOSED'));
          const id = ++seq;
          const timeout = setTimeout(() => finish(new Error('REQUEST_TIMEOUT')), 'getMap' in fields ? 26000 : 9000);
          const closed = () => finish(new Error('SOCKET_CLOSED'));
          const receive = (event: MessageEvent) => {
            if (!(event.data instanceof ArrayBuffer) || event.data.byteLength > 24 * 1024 * 1024) return;
            try {
              const { response } = message.decode(new Uint8Array(event.data)) as unknown as { response?: Reply };
              if (response?.seq !== id) return;
              if (response.error) finish(new Error('REQUEST_REJECTED'));
              else finish(undefined, response);
            } catch {
              finish(new Error('INVALID_RESPONSE'));
            }
          };
          function finish(error?: Error, response?: Reply) {
            clearTimeout(timeout);
            connection.removeEventListener('message', receive);
            connection.removeEventListener('close', closed);
            if (error) reject(error);
            else resolve(response!);
          }
          connection.addEventListener('message', receive);
          connection.addEventListener('close', closed);
          try {
            const frame = request.fromObject({
              seq: id, playerId: profile.playerId, playerToken: profile.playerToken, ...fields
            });
            connection.send(Uint8Array.from(request.encode(frame).finish()));
          } catch {
            finish(new Error('SEND_FAILED'));
          }
        });
      }

      let external = Promise.resolve<unknown>(undefined);
      let outstanding = 0;
      onSession?.(fields => {
        if (outstanding >= 6) return Promise.reject(new Error('RUST_BUSY'));
        outstanding++;
        const next = external.then(() => query(fields)).finally(() => { outstanding--; });
        external = next.catch(() => {});
        return next;
      });
      while (!signal.aborted) {
        const { info } = await query({ getInfo: {} });
        if (!info) throw new Error('MISSING_SERVER_INFO');
        serverInfo = info;
        onStatus(info, 'CONNECTED');
        for (const id of alarms) {
          if (signal.aborted) break;
          const before = broadcastRevision.get(id);
          let current;
          try {
            current = (await query({ entityId: id, getEntityInfo: {} })).entityInfo;
            if (current?.type !== 2 || !current.payload) throw new Error('INVALID_SMART_ALARM');
          } catch {
            verified.delete(id);
            onAlarm?.(id, 'UNAVAILABLE');
            continue;
          }
          verified.add(id);
          onAlarm?.(id, current.payload.value === true ? 'ACTIVE' : 'ARMED');
          if (before === broadcastRevision.get(id)) await record(current.payload.value === true, info, id);
        }
        backoff = 1000;
        await delay(5000, undefined, { signal });
      }
    } catch (error) {
      if (signal.aborted) break;
      const reason = error instanceof Error && /^[A-Z_]+$/.test(error.message)
        ? error.message : 'MONITOR_ERROR';
      onStatus(null, reason);
    } finally {
      onSession?.(null);
      signal.removeEventListener('abort', stop);
      socket?.close();
    }
    await delay(backoff, undefined, { signal }).catch(() => {});
    backoff = Math.min(backoff * 2, 60000);
  }
}






