import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { embedded } from '../dist/server/database.js';
import { recordAlarm, listAlarms, deliverAlarm, sendTelegram } from '../dist/server/alarms.js';
import { startService } from '../dist/server/service.js';

const rule = { deviceName: 'Base', enabled: true, cooldown: 0, telegram: { token: '1:test-token', chatId: '987' } };

test('local API starts before pairing and requires the application key', async () => {
  const key = randomBytes(32).toString('hex');
  const service = await startService({ db: embedded('memory://'), host: '127.0.0.1', port: 0, key }, {
    alarm: { name: 'Base', enabled: true, cooldown: 30 }
  });
  try {
    const address = 'http://127.0.0.1:' + service.port;
    assert.equal((await fetch(address + '/health')).status, 200);
    assert.equal((await fetch(address + '/dashboard')).status, 401);
    const headers = { Authorization: 'Bearer ' + key };
    const dashboard = await fetch(address + '/dashboard', { headers }).then(response => response.json());
    assert.equal(dashboard.status, 'PAIRING_REQUIRED');
    assert.deepEqual(dashboard.alarms, []);
    const team = await fetch(address + '/rustplus/team', { headers }).then(response => response.json());
    assert.equal(team.error, 'RUST_NOT_CONNECTED');
  } finally {
    await service.close();
  }
});

test('PostgreSQL persists alarm edges and delivers an outbox job after reopening', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'trip-sql-'));
  let db = embedded(folder);
  try {
    for (const file of ['001.sql', '002.sql']) {
      await db.migrate(await readFile(new URL('../database/' + file, import.meta.url), 'utf8'));
    }
    await Promise.all([recordAlarm(db, 'one', true, 'Server', rule), recordAlarm(db, 'one', true, 'Server', rule)]);
    assert.equal((await listAlarms(db, 'one')).length, 1);
    await db.close();
    db = embedded(folder);
    await recordAlarm(db, 'one', true, 'Server', rule);
    assert.equal((await listAlarms(db, 'one')).length, 1);
    const result = await deliverAlarm(db, 'one', rule.telegram, async (url, options) => {
      assert.equal(String(url), 'https://api.telegram.org/bot1:test-token/sendMessage');
      const body = JSON.parse(options.body);
      assert.equal(body.chat_id, rule.telegram.chatId);
      assert.match(body.text, /Base/);
      return Response.json({ ok: true });
    });
    assert.equal(result, true);
    assert.equal((await listAlarms(db, 'one'))[0].telegram_status, 'sent');
    await recordAlarm(db, 'one', false, 'Server', rule);
    await recordAlarm(db, 'one', true, 'Server', { ...rule, cooldown: 3600 });
    assert.equal((await listAlarms(db, 'one')).length, 1);
    await recordAlarm(db, 'one', false, 'Server', rule);
    await recordAlarm(db, 'one', true, 'Server', rule);
    assert.equal((await listAlarms(db, 'one')).length, 2);
    let sent = false;
    await deliverAlarm(db, 'one', { ...rule.telegram, chatId: '888' }, async () => {
      sent = true;
      return new Response();
    });
    assert.equal(sent, false);
    assert.equal((await listAlarms(db, 'one'))[0].telegram_status, 'failed');
  } finally {
    await db.close();
    await rm(folder, { recursive: true, force: true });
  }
});

test('Telegram honors retry-after and distinguishes permanent refusal', async () => {
  const transport = status => async () => Response.json({
    ok: false, parameters: { retry_after: 35 }
  }, { status });
  assert.deepEqual(await sendTelegram(rule.telegram, 'test', transport(429)), {
    ok: false, retry: true, code: 'TELEGRAM_HTTP_429', delay: 35
  });
  assert.equal((await sendTelegram(rule.telegram, 'test', transport(403))).retry, false);
});

