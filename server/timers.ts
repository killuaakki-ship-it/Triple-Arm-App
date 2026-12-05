import type { Database } from './database.js';

export async function startTimer(db: Database, title: unknown, minutes: unknown) {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 80 ||
      typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
    throw new Error('INVALID_TIMER');
  }
  const { rows } = await db.query(`
    INSERT INTO timer(title,ends_at) VALUES ($1,now()+$2::int*interval '1 minute')
    RETURNING id::text,title,ends_at`, [title.trim(), minutes]);
  return rows[0];
}

export async function timers(db: Database) {
  const { rows } = await db.query<{ id: string; title: string; ends_at: string; completed_at: string | null }>(
    'SELECT id::text,title,ends_at,completed_at FROM timer WHERE cancelled_at IS NULL ORDER BY id DESC LIMIT 100');
  return rows;
}

export async function cancelTimer(db: Database, id: string) {
  const { rows } = await db.query(`UPDATE timer SET cancelled_at=now()
    WHERE id=$1 AND completed_at IS NULL AND cancelled_at IS NULL RETURNING id::text`, [id]);
  return rows.length > 0;
}

export async function finishTimers(db: Database) {
  const { rows } = await db.query<{ id: string; title: string; completed_at: string }>(`
    UPDATE timer SET completed_at=now()
    WHERE completed_at IS NULL AND cancelled_at IS NULL AND ends_at<=now()
    RETURNING id::text,title,completed_at`);
  return rows;
}
