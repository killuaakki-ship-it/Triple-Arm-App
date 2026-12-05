import { createHash } from 'node:crypto';
import type { Database } from './database.js';
import { sendTelegram } from './alarms.js';
import { playerExits } from './player-exits.js';

type Destination = { token: string; chatId: string };
const labels: Record<string,string> = { RUST_TEAM:'стал офлайн на сервере по данным команды Rust+', SERVER_LOG:'вышел с Rust-сервера по журналу' };

export async function deliverPlayerExits(db: Database, chat: Destination, transport = fetch) {
  const id = createHash('sha256').update(chat.token.split(':')[0] + '/' + chat.chatId).digest('hex');
  const { rows: [subscription] } = await db.query<{started_at:Date}>(`
    INSERT INTO player_exit_subscription(recipient) VALUES ($1)
    ON CONFLICT (recipient) DO UPDATE SET recipient=EXCLUDED.recipient
    RETURNING started_at`, [id]);
  const start = new Date(subscription.started_at).getTime();
  const recent = await playerExits(db);
  const outgoing = recent.filter(event => {
    const stamp = new Date(event.at).getTime();
    return Object.hasOwn(labels,event.source) && stamp > start && stamp >= Date.now() - 15 * 60000;
  }).map(event => ({key:event.key, message:'Triple Arm · Трекер игроков\n' + event.name + ' — ' + labels[event.source]}));
  if (outgoing.length) {
    await db.query(`INSERT INTO player_exit_delivery(recipient,event_key,message)
      SELECT $1,e->>'key',e->>'message' FROM jsonb_array_elements($2::jsonb) e ON CONFLICT DO NOTHING`,
    [id,JSON.stringify(outgoing)]);
  }
  const { rows:[job] } = await db.query<{event_key:string;message:string;attempts:number}>(`
    WITH next AS (
      SELECT event_key FROM player_exit_delivery WHERE recipient=$1 AND state IN ('pending','sending')
      AND next_attempt<=now() ORDER BY next_attempt,event_key LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE player_exit_delivery d SET state='sending', attempts=attempts+1, next_attempt=now()+interval '60 seconds'
    FROM next WHERE d.recipient=$1 AND d.event_key=next.event_key
    RETURNING d.event_key,d.message,d.attempts`, [id]);
  if (!job) return;
  const result = await sendTelegram(chat,job.message,transport);
  const state = result.ok ? 'sent' : result.retry && job.attempts < 8 ? 'pending' : 'failed';
  await db.query(`UPDATE player_exit_delivery SET state=$3,next_attempt=now()+$4::int*interval '1 second'
    WHERE recipient=$1 AND event_key=$2 AND attempts=$5`,
  [id,job.event_key,state,Math.max(2**Math.min(8,job.attempts),result.delay??0),job.attempts]);
}

