import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import protobuf from 'protobufjs';
import { WebSocketServer } from 'ws';
import { embedded } from '../dist/server/database.js';
import { startService } from '../dist/server/service.js';

const protocol = protobuf.parse(await readFile(new URL('../server/rustplus.proto', import.meta.url), 'utf8')).root;
const Request = protocol.lookupType('Request');
const Message = protocol.lookupType('Message');
const encode = event => Message.encode(Message.fromObject(event)).finish();

async function until(work, accept, limit = 7500) {
  const start = Date.now();
  let result;
  do {
    result = await work();
    if (accept(result)) return result;
    await delay(80);
  } while (Date.now() - start < limit);
  assert.fail('Condition not met. Last response: ' + JSON.stringify(result));
}

test('binary Rust+ alarm reaches HTTP history, Telegram delivery, and acknowledgment', { timeout: 20000 }, async () => {
  const simulator = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(simulator, 'listening');
  const seen = [];
  let active = false;
  let socket;
  simulator.on('connection', ws => {
    socket = ws;
    ws.on('message', data => {
      const query = Request.decode(data);
      const response = { seq: query.seq };
      if (query.getInfo) response.info = {
        name: 'Paired fixture', mapSize: 3500, wipeTime: 1, players: 20, maxPlayers: 100
      };
      if (query.getEntityInfo) response.entityInfo = { type: 2, payload: { value: active } };
      ws.send(encode({ response }));
    });
  });
  const service = await startService({
    db: embedded('memory://'), host: '127.0.0.1', port: 0, key: 'integration-key-with-more-than-32-characters',
    telegramTransport: async (_, request) => {
      seen.push(JSON.parse(request.body));
      return Response.json({ ok: true });
    }
  }, {
    rust: {
      host: '127.0.0.1', port: simulator.address().port, playerId: '76561198000000001',
      playerToken: -777, proxy: false, alarmId: 23
    },
    alarm: { name: 'North Base', enabled: true, cooldown: 0 },
    telegram: { token: '1:test', chatId: '9988', commands: false }
  });
  try {
    const call = (path, options = {}) => fetch('http://127.0.0.1:' + service.port + path, {
      ...options, headers: { Authorization: 'Bearer integration-key-with-more-than-32-characters' }
    }).then(res => res.json());
    await until(() => call('/dashboard'), data => data.status === 'CONNECTED' && data.alarmStatus['23'] === 'ARMED');
    active = true;
    for (let i = 0; i < 2; i++) socket.send(encode({
      broadcast: { entityChanged: { entityId: 23, payload: { value: true } } }
    }));
    const alarm = await until(() => call('/dashboard'), state => state.alarms[0]?.telegram_status === 'sent');
    assert.equal(alarm.alarms.length, 1);
    assert.equal(alarm.alarms[0].server_name, 'Paired fixture');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].chat_id, '9988');
    assert.match(seen[0].text, /North Base/);
    const id = alarm.alarms[0].id;
    assert.deepEqual(await call('/alarms/' + id + '/ack', { method: 'POST' }), { ok: true });
    assert.ok((await call('/dashboard')).alarms[0].acknowledged_at);
  } finally {
    await service.close();
    for (const client of simulator.clients) client.terminate();
    await new Promise(resolve => simulator.close(resolve));
  }
});

