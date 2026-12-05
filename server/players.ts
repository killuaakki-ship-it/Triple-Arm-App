import type { Database } from './database.js';
import { text } from './settings.js';

type Observation = {
  status: 'ONLINE' | 'OFFLINE' | 'UNKNOWN' | 'SOURCE_UNAVAILABLE';
  name: string | null;
  game: string | null;
  avatar: string | null;
};
const unavailable: Observation = { status: 'SOURCE_UNAVAILABLE', name: null, game: null, avatar: null };
const valid = /^\d{17}$/;

export async function addTracker(db: Database, input: Record<string, unknown>) {
  const steam = text(input.steam, 17);
  if (!valid.test(steam)) throw new Error('INVALID_TRACKER');
  const { rows } = await db.query(`
    INSERT INTO steam_tracker(steam_id,alias,group_name,note)
    SELECT $1,$2,$3,$4 WHERE (SELECT count(*) FROM steam_tracker)<100 OR EXISTS (SELECT 1 FROM steam_tracker WHERE steam_id=$1)
    ON CONFLICT (steam_id) DO UPDATE SET alias=$2,group_name=$3,note=$4 RETURNING id::text`,
  [steam, text(input.alias ?? '',80) || null, text(input.group ?? '',80) || null, text(input.note ?? '',250) || null]);
  if (!rows.length) throw new Error('TRACKER_LIMIT');
  return rows[0];
}

export async function deleteTracker(db: Database, id: string) {
  return (await db.query('DELETE FROM steam_tracker WHERE id=$1 RETURNING id::text', [id])).rows.length > 0;
}

export async function trackedPlayers(db: Database) {
  const { rows } = await db.query<{
    id: string; steam_id: string; alias: string | null; group_name: string | null; note: string | null;
    status: Observation['status'] | null; observed_name: string | null; game: string | null;
    avatar: string | null; observed_at: Date | null; last_online: Date | null;
  }>(`
    SELECT t.id::text,t.steam_id,t.alias,t.group_name,t.note,o.status,o.observed_name,o.game,o.avatar,o.observed_at,
      (SELECT max(observed_at) FROM steam_observation WHERE tracker=t.id AND status='ONLINE') AS last_online
    FROM steam_tracker t LEFT JOIN LATERAL (
      SELECT status,observed_name,game,avatar,observed_at FROM steam_observation
      WHERE tracker=t.id ORDER BY id DESC LIMIT 1
    ) o ON true ORDER BY t.id DESC`);
  return rows.map(player => ({ ...player, status: player.observed_at && Date.now() - +new Date(player.observed_at) > 180000 &&
    ['ONLINE','OFFLINE'].includes(player.status ?? '') ? 'STALE' : player.status ?? 'UNKNOWN' }));
}

export async function playerObservations(db: Database, id: string) {
  return (await db.query(`SELECT status,observed_name,game,observed_at FROM steam_observation
    WHERE tracker=$1 ORDER BY id DESC LIMIT 120`, [id])).rows;
}

function field(xml: string, name: string) {
  const value = new RegExp('<' + name + '>([^]*?)</' + name + '>').exec(xml)?.[1]?.trim();
  if (!value || value.length > 2048) return null;
  const cdata = /^<!\[CDATA\[([^]*?)\]\]>$/.exec(value);
  if (cdata) return cdata[1].slice(0, 300);
  if (value.includes('<')) return null;
  return value.replace(/&(?:amp|quot|apos|lt|gt);/g, part => ({
    '&amp;': '&','&quot;': '"','&apos;': "'",'&lt;': '<','&gt;': '>'
  })[part] ?? part).slice(0, 300);
}

export async function steamPresence(id: string, transport = fetch, signal?: AbortSignal): Promise<Observation> {
  if (!valid.test(id)) throw new Error('INVALID_TRACKER');
  const response = await transport(`https://steamcommunity.com/profiles/${id}?xml=1`, {
    redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000)
  });
  if (!response.ok) return unavailable;
  const xml = await response.text();
  if (xml.length > 262144 || !/<profile>/i.test(xml) || field(xml, 'steamID64') !== id) return unavailable;
  const raw = field(xml, 'onlineState');
  const isPublic = field(xml, 'privacyState') === 'public';
  const status = !isPublic ? 'UNKNOWN' : raw === 'offline' ? 'OFFLINE' :
    raw === 'online' || raw === 'in-game' ? 'ONLINE' : 'UNKNOWN';
  const avatar = field(xml, 'avatarMedium');
  return {
    status, name: field(xml, 'steamID'),
    game: isPublic && raw === 'in-game' ? field(xml, 'gameName') : null,
    avatar: avatar && /^https:\/\/avatars\.(?:steamstatic\.com|(?:akamai|fastly|cloudflare)\.steamstatic\.com)\/[a-z0-9_.-]+$/i.test(avatar) ? avatar : null
  };
}

export async function pollTracked(db: Database, signal: AbortSignal, transport = fetch, cursor = 0, only?: string) {
  const trackers = (await trackedPlayers(db)).filter(tracker => !only || tracker.id === only);
  const start = cursor >= trackers.length ? 0 : cursor;
  const batch = trackers.slice(start, start + 5);
  for (const tracker of batch) {
    if (signal.aborted) return start;
    const latest = await steamPresence(tracker.steam_id, transport, signal).catch(() => unavailable);
    if (signal.aborted) return start;
    await db.query(`
      INSERT INTO steam_observation(tracker,status,observed_name,game,avatar)
      SELECT $1,$2,$3,$4,$5 WHERE EXISTS (SELECT 1 FROM steam_tracker WHERE id=$1)
      AND NOT EXISTS (
        SELECT 1 FROM (SELECT status,observed_name,game,avatar,observed_at FROM steam_observation WHERE tracker=$1
          ORDER BY id DESC LIMIT 1) AS recent WHERE status=$2 AND observed_name IS NOT DISTINCT FROM $3
          AND game IS NOT DISTINCT FROM $4 AND avatar IS NOT DISTINCT FROM $5
          AND observed_at > now()-interval '2 minutes'
      )`, [tracker.id, latest.status, latest.name ?? tracker.observed_name, latest.game, latest.avatar ?? tracker.avatar]);
  }
  return start + batch.length < trackers.length ? start + batch.length : 0;
}



