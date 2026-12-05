import type { Database } from './database.js';

type Alarm = { id: string; server_name: string; device_name: string; observed_at: Date; acknowledged_at?: Date };
type Job = {
  event_id: string; attempts: number; server_name: string; device_name: string; observed_at: Date; recipient: string | null;
};
type Delivery = { ok: boolean; retry: boolean; delay?: number; code?: string };
type Telegram = { token: string; chatId: string };
type AlarmRule = { deviceName: string; enabled: boolean; cooldown: number; telegram?: Telegram };

export async function recordAlarm(db: Database, monitorId: string, active: boolean, serverName: string, rule: AlarmRule) {
  return db.transaction(async query => {
    await query('INSERT INTO alarm_state(monitor_id) VALUES ($1) ON CONFLICT DO NOTHING', [monitorId]);
    const { rows: [state] } = await query<{ active: boolean }>(
      'SELECT active FROM alarm_state WHERE monitor_id=$1 FOR UPDATE', [monitorId]);
    if (state.active === active) return;
    await query('UPDATE alarm_state SET active=$2 WHERE monitor_id=$1', [monitorId, active]);
    if (!active || !rule.enabled) return;
    const { rows: [event] } = await query<{ id: string }>(`
      INSERT INTO alarm_event(monitor_id,server_name,device_name)
      SELECT $1,$2,$3 WHERE NOT EXISTS (
        SELECT 1 FROM alarm_event WHERE monitor_id=$1 AND observed_at > now()-$4::int*interval '1 second'
      ) RETURNING id::text`, [monitorId, serverName, rule.deviceName, rule.cooldown]);
    if (rule.telegram && event) {
      await query('INSERT INTO telegram_delivery(event_id,recipient) VALUES ($1,$2)', [event.id, rule.telegram.chatId]);
    }
  });
}

export async function sendTelegram(telegram: Telegram, text: string, transport = fetch): Promise<Delivery> {
  try {
    const response = await transport(`https://api.telegram.org/bot${telegram.token}/sendMessage`, {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: telegram.chatId, text }),
      signal: AbortSignal.timeout(8000)
    });
    const result = await response.json().catch(() => null) as {
      ok?: boolean; parameters?: { retry_after?: number };
    } | null;
    if (response.ok && result?.ok === true) return { ok: true, retry: false };
    const seconds = result?.parameters?.retry_after;
    return {
      ok: false,
      retry: response.status === 429 || response.status >= 500 || response.ok,
      code: `TELEGRAM_HTTP_${response.status}`,
      delay: typeof seconds === 'number' && Number.isSafeInteger(seconds) && seconds > 0
        ? Math.min(seconds, 86400) : 0
    };
  } catch {
    return { ok: false, retry: true, code: 'NETWORK_ERROR' };
  }
}

export async function deliverAlarm(db: Database, monitorId: string | string[], telegram: Telegram, transport = fetch) {
  const { rows: [job] } = await db.query<Job>(`
    WITH next_job AS (
      SELECT d.event_id FROM telegram_delivery d JOIN alarm_event e ON e.id=d.event_id
      WHERE d.status IN ('pending','sending') AND d.next_attempt <= now() AND e.monitor_id=ANY($1::text[])
      ORDER BY d.next_attempt LIMIT 1 FOR UPDATE OF d SKIP LOCKED
    )
    UPDATE telegram_delivery d SET status='sending', attempts=attempts+1,
      next_attempt=now()+interval '60 seconds'
    FROM next_job j JOIN alarm_event e ON e.id=j.event_id WHERE d.event_id=j.event_id
    RETURNING d.event_id::text,d.attempts,d.recipient,e.server_name,e.device_name,e.observed_at`, [Array.isArray(monitorId) ? monitorId : [monitorId]]);
  if (!job) return false;
  const result = job.recipient && job.recipient !== telegram.chatId
    ? { ok: false, retry: false, code: 'RECIPIENT_CHANGED' }
    : await sendTelegram(telegram,
      `🚨 RAID ALERT\n${job.server_name}\n${job.device_name}\n${new Date(job.observed_at).toISOString()}`, transport);
  const state = result.ok ? 'sent' : result.retry && job.attempts < 8 ? 'pending' : 'failed';
  await db.query(`
    UPDATE telegram_delivery SET status=$2,error_code=$3,
      sent_at=CASE WHEN $2='sent' THEN now() ELSE NULL END,
      next_attempt=now()+$4::int*interval '1 second'
    WHERE event_id=$1 AND attempts=$5`,
  [job.event_id, state, result.code ?? null, Math.max(2 ** Math.min(8, job.attempts), result.delay ?? 0), job.attempts]);
  return true;
}

export async function listAlarms(db: Database, monitorId: string | string[]) {
  const { rows } = await db.query<Alarm & { telegram_status: string | null; attempts: number | null }>(`
    SELECT e.id::text,e.server_name,e.device_name,e.observed_at,e.acknowledged_at,
      d.status AS telegram_status,d.attempts
    FROM alarm_event e LEFT JOIN telegram_delivery d ON d.event_id=e.id
    WHERE e.monitor_id=ANY($1::text[]) ORDER BY e.id DESC LIMIT 50`, [Array.isArray(monitorId) ? monitorId : [monitorId]]);
  return rows;
}

export async function acknowledgeAlarm(db: Database, monitorId: string | string[], eventId: string) {
  const { rows } = await db.query(
    'UPDATE alarm_event SET acknowledged_at=COALESCE(acknowledged_at, now()) WHERE id=$1 AND monitor_id=ANY($2::text[]) RETURNING id::text',
    [eventId, Array.isArray(monitorId) ? monitorId : [monitorId]]);
  return rows.length > 0;
}


