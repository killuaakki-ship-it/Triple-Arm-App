import type { Database } from './database.js';

const steamId = /^\d{17}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const kinds = new Set(['JOIN','LEAVE','DEATH','RESPAWN','ACTIVITY']);

export async function importPlayerLog(db: Database, rows: unknown[]) {
  if (!rows.length || rows.length > 5000) throw new Error('INVALID_PLAYER_LOG');
  const events = rows.map(value => {
    if (!value || typeof value !== 'object') throw new Error('INVALID_PLAYER_LOG');
    const event = value as Record<string, unknown>;
    if (typeof event.id !== 'string' || !uuid.test(event.id) || typeof event.steamId !== 'string' ||
        !steamId.test(event.steamId) || typeof event.type !== 'string' || !kinds.has(event.type) ||
        typeof event.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*Z$/.test(event.at) ||
        !Number.isFinite(Date.parse(event.at)) || typeof event.server !== 'string' || !event.server.trim()) {
      throw new Error('INVALID_PLAYER_LOG');
    }
    return { id:event.id, steamId:event.steamId, at:event.at, type:event.type,
      server:event.server.trim().slice(0,100),
      name: typeof event.name === 'string' ? event.name.slice(0,100) : null,
      killer: event.type === 'DEATH' && typeof event.killer === 'string' && steamId.test(event.killer) &&
        event.killer !== event.steamId ? event.killer : null,
      weapon: typeof event.weapon === 'string' ? event.weapon.slice(0,100) : null,
      detail: typeof event.detail === 'string' ? event.detail.slice(0,250) : null };
  });
  const result = await db.query<{ total:number }>(`
    WITH inserted AS (INSERT INTO rust_player_log(event_id,server_name,at,kind,player_id,player_name,killer_id,weapon,detail)
    SELECT (e->>'id')::uuid,e->>'server',(e->>'at')::timestamptz,e->>'type',e->>'steamId',
      e->>'name',e->>'killer',e->>'weapon',e->>'detail'
    FROM jsonb_array_elements($1::jsonb) e ON CONFLICT DO NOTHING RETURNING event_id)
    SELECT count(*)::int AS total FROM inserted`, [JSON.stringify(events)]);
  return { inserted:result.rows[0].total, total:events.length };
}

export async function playerLog(db: Database, tracker: string) {
  const { rows: [identity] } = await db.query<{ steam_id:string }>(
    'SELECT steam_id FROM steam_tracker WHERE id=$1', [tracker]);
  if (!identity) throw new Error('TRACKER_NOT_FOUND');
  const id = identity.steam_id;
  const { rows: [stats] } = await db.query<{ kills:number; deaths:number; records:number; last_join:Date|null; last_leave:Date|null }>(`
    SELECT count(*) FILTER (WHERE killer_id=$1)::int AS kills,
      count(*) FILTER (WHERE kind='DEATH' AND player_id=$1)::int AS deaths,
      count(*)::int AS records,
      max(at) FILTER (WHERE kind='JOIN' AND player_id=$1) AS last_join,
      max(at) FILTER (WHERE kind='LEAVE' AND player_id=$1) AS last_leave
    FROM rust_player_log WHERE player_id=$1 OR killer_id=$1`, [id]);
  const { rows: events } = await db.query(`
    SELECT at,server_name,CASE WHEN killer_id=$1 THEN 'KILL' ELSE kind END AS kind,player_name,weapon,detail
    FROM rust_player_log WHERE player_id=$1 OR killer_id=$1 ORDER BY at DESC,event_id LIMIT 250`, [id]);
  const { rows: teamEvents } = await db.query(`
    SELECT observed_at AS at,event_type,detail->>'name' AS name
    FROM game_event WHERE source='TEAM' AND entity_key=$1 ORDER BY id DESC LIMIT 100`, [id]);
  return { stats, events, teamEvents };
}

