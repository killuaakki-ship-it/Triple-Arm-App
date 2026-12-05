import type { Database } from './database.js';
import type { game } from './game.js';

type Sources = 'MAP_MARKER' | 'TEAM';
type Observed = { key: string; name: string; x?: number; y?: number; online?: boolean; alive?: boolean };
type Change = { type: string; entity: Observed };

export function markerObservations(markers: Awaited<ReturnType<ReturnType<typeof game>['markers']>>): Observed[] {
  const types: Record<number, string> = {
    3: 'Торговый автомат', 4: 'Chinook', 5: 'Cargo Ship', 6: 'Ящик', 8: 'Patrol Helicopter'
  };
  return markers.map(marker => ({
    key: `${marker.type}/${marker.id}`, name: marker.name || types[marker.type], x: marker.x, y: marker.y
  }));
}

function changes(source: Sources, before: Observed[], after: Observed[]): Change[] {
  const previous = new Map(before.map(item => [item.key, item]));
  const present = new Set(after.map(item => item.key));
  const list: Change[] = [];
  for (const entity of after) {
    const past = previous.get(entity.key);
    if (!past) list.push({ type: source === 'TEAM' ? 'TEAM_MEMBER_OBSERVED' : 'MARKER_APPEARED', entity });
    else if (source === 'TEAM') {
      if (past.online !== entity.online) list.push({ type: entity.online ? 'TEAM_MEMBER_ONLINE' : 'TEAM_MEMBER_OFFLINE', entity });
      if (past.alive !== entity.alive) list.push({ type: entity.alive ? 'TEAM_MEMBER_ALIVE' : 'TEAM_MEMBER_DEAD', entity });
    }
  }
  for (const entity of before) if (!present.has(entity.key)) {
    list.push({ type: source === 'TEAM' ? 'TEAM_MEMBER_REMOVED' : 'MARKER_DISAPPEARED', entity });
  }
  return list;
}

export async function saveObservation(db: Database, server: string, source: Sources, observed: Observed[]) {
  await db.transaction(async query => {
    const { rows } = await query<{ source: string }>(`
      INSERT INTO server_snapshot(server_id,source,snapshot) VALUES ($1,$2,$3)
      ON CONFLICT DO NOTHING RETURNING source`, [server, source, JSON.stringify(observed)]);
    if (rows.length) return;
    const { rows: [old] } = await query<{ snapshot: Observed[] }>(
      'SELECT snapshot FROM server_snapshot WHERE server_id=$1 AND source=$2 FOR UPDATE', [server, source]);
    const updates = changes(source, old.snapshot, observed).slice(0, 150);
    if (updates.length) {
      await query(`INSERT INTO game_event(server_id,source,event_type,entity_key,detail)
        SELECT $1,$2,item->>'type',item->'entity'->>'key',item->'entity'
        FROM jsonb_array_elements($3::jsonb) AS item`, [server, source, JSON.stringify(updates)]);
    }
    await query('UPDATE server_snapshot SET snapshot=$3 WHERE server_id=$1 AND source=$2',
      [server, source, JSON.stringify(observed)]);
  });
}

export async function serverEvents(db: Database, server: string) {
  const { rows } = await db.query(`
    SELECT id::text,source,event_type,detail,observed_at
    FROM game_event WHERE server_id=$1 ORDER BY id DESC LIMIT 100`, [server]);
  return rows;
}
