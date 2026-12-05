import type { Database } from './database.js';

export async function playerExits(db: Database) {
  const { rows } = await db.query<{key:string;at:Date;source:string;name:string}>(`
    WITH samples AS (
      SELECT o.id,o.tracker,o.status,o.observed_at,o.observed_name,
        lag(o.status) OVER (PARTITION BY o.tracker ORDER BY o.id) AS previous
      FROM steam_observation o
    ), exits AS (
      SELECT 'steam-'||s.id::text AS key, s.observed_at AS at,'STEAM'::text AS source,
        COALESCE(t.alias,s.observed_name,t.steam_id) AS name
      FROM samples s JOIN steam_tracker t ON t.id=s.tracker
      WHERE s.status='OFFLINE' AND s.previous='ONLINE'
      UNION ALL
      SELECT 'team-'||e.id::text,e.observed_at,'RUST_TEAM',
        COALESCE(t.alias,e.detail->>'name',t.steam_id)
      FROM game_event e JOIN steam_tracker t ON t.steam_id=e.entity_key
      WHERE e.source='TEAM' AND e.event_type='TEAM_MEMBER_OFFLINE'
      UNION ALL
      SELECT 'log-'||e.event_id::text,e.at,'SERVER_LOG',
        COALESCE(t.alias,e.player_name,t.steam_id)
      FROM rust_player_log e JOIN steam_tracker t ON t.steam_id=e.player_id
      WHERE e.kind='LEAVE'
    )
    SELECT key,at,source,name FROM exits ORDER BY at DESC,key LIMIT 50`);
  return rows;
}

