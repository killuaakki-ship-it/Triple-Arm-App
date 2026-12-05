import { gridCount, gridSquare } from './grid.js';
import type { QueryRust, Reply, ServerInfo } from './rustplus.js';

type MapData = NonNullable<Reply['map']>;

export function game(client: () => QueryRust | null, server: () => ServerInfo | null) {
  let loadedMap: { revision: string; data: MapData } | undefined;
  let loadingMap: { revision: string; pending: Promise<MapData> } | undefined;
  let lastSend = 0;
  let lastSwitch = 0;
  async function current(fields: object) {
    const query = client();
    if (!query) throw new Error('RUST_NOT_CONNECTED');
    const reply = await query(fields);
    if (client() !== query) throw new Error('RUST_CONNECTION_CHANGED');
    return reply;
  }

  async function map() {
    const active = server();
    if (!active?.mapSize) throw new Error('MAP_UNAVAILABLE');
    const revision = JSON.stringify([active.name, active.wipeTime, active.mapSize]);
    if (loadedMap?.revision === revision) return { ...loadedMap.data, mapSize: active.mapSize, gridCount: gridCount(active.mapSize), key: revision };
    if (loadingMap?.revision !== revision) {
      const pending = current({ getMap: {} }).then(reply => {
        const data = reply.map;
        if (!data || data.width < 1 || data.height < 1 || data.width > 12000 || data.height > 12000 ||
            data.jpgImage[0] !== 255 || data.jpgImage[1] !== 216 ||
            data.oceanMargin < 0 || data.oceanMargin * 2 >= Math.min(data.width, data.height)) {
          throw new Error('INVALID_MAP_IMAGE');
        }
        loadedMap = { revision, data };
        return data;
      });
      loadingMap = { revision, pending };
      void pending.finally(() => {
        if (loadingMap?.pending === pending) loadingMap = undefined;
      }).catch(() => {});
    }
    return { ...await loadingMap.pending, mapSize: active.mapSize, gridCount: gridCount(active.mapSize), key: revision };
  }

  async function team() {
    const { teamInfo } = await current({ getTeamInfo: {} });
    if (!teamInfo) throw new Error('TEAM_UNAVAILABLE');
    return {
      leader: teamInfo.leaderSteamId.toString(),
      members: teamInfo.members.map(member => ({ ...member, steamId: member.steamId.toString(), square: member.isOnline && member.isAlive ? gridSquare(member.x, member.y, server()?.mapSize ?? 0) : null }))
    };
  }

  async function markers() {
    const { mapMarkers } = await current({ getMapMarkers: {} });
    if (!mapMarkers) throw new Error('MAP_MARKERS_UNAVAILABLE');
    return mapMarkers.markers.filter(marker => [3, 4, 5, 6, 8].includes(marker.type)).slice(0, 3000);
  }

  async function time() {
    const reply = await current({ getTime: {} });
    if (!reply.time) throw new Error('GAME_TIME_UNAVAILABLE');
    const { time, sunrise, sunset } = reply.time;
    return { time, sunrise, sunset };
  }

  async function chat() {
    const { teamChat } = await current({ getTeamChat: {} });
    if (!teamChat) throw new Error('CHAT_UNAVAILABLE');
    return teamChat.messages.slice(-80).map(({ name, message, time }) => ({ name, message, time }));
  }

  async function send(text: string) {
    if (Date.now() - lastSend < 1500) throw new Error('ACTION_COOLDOWN');
    lastSend = Date.now();
    const result = await current({ sendTeamMessage: { message: text } });
    if (!result.success) throw new Error('CHAT_NOT_CONFIRMED');
  }

  async function device(id: number | string) {
    const { entityInfo } = await current({ entityId: id, getEntityInfo: {} });
    if (!entityInfo || ![1, 2, 3].includes(entityInfo.type)) throw new Error('DEVICE_UNAVAILABLE');
    const payload = entityInfo.payload;
    return {
      id, type: entityInfo.type, value: payload.value === true,
      items: entityInfo.type === 3 ? payload.items?.slice(0, 250) ?? [] : [],
      capacity: payload.capacity, protectionExpiry: payload.protectionExpiry, hasProtection: payload.hasProtection
    };
  }

  async function switchDevice(id: number | string, value: boolean) {
    if (Date.now() - lastSwitch < 900) throw new Error('ACTION_COOLDOWN');
    lastSwitch = Date.now();
    const target = await device(id);
    if (target.type !== 1) throw new Error('NOT_A_SMART_SWITCH');
    if (target.value === value) return target;
    const result = await current({ entityId: id, setEntityValue: { value } });
    if (!result.success) throw new Error('SWITCH_NOT_CONFIRMED');
    const confirmed = await device(id);
    if (confirmed.type !== 1 || confirmed.value !== value) throw new Error('SWITCH_NOT_CONFIRMED');
    return confirmed;
  }

  function invalidate() {
    loadedMap = undefined;
    loadingMap = undefined;
  }

  return { map, team, markers, time, chat, send, device, switchDevice, invalidate };
}



