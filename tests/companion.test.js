import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callbackCode, companionSocket, exchange, loginUrl, syncCompanion } from '../dist/server/companion.js';

const steamId = '76561198000000001';
const id = '8ecb26c1-bbad-44c1-80cb-e7a93a4922fb';
const auth = 'synthetic-session-token';
test('Rust+ uses the official browser return and read-only account sync', async () => {
  const start = new URL(loginUrl());
  assert.equal(start.origin, 'https://companion-rust.facepunch.com');
  assert.equal(start.pathname, '/login-direct');
  assert.equal(start.searchParams.get('returnUrl'), 'https://app.playrust.com/');
  assert.equal(callbackCode('https://app.playrust.com/#code=fixture-proof'), 'fixture-proof');
  assert.equal(callbackCode('https://example.org/#code=fixture-proof'), undefined);

  const session = await exchange('fixture-proof', async (url, request) => {
    assert.equal(url, 'https://companion-rust.facepunch.com/login/exchange');
    assert.equal(request.redirect, 'error');
    assert.deepEqual(JSON.parse(request.body), { code: 'fixture-proof' });
    return Response.json({ steamId, token: auth });
  });
  const sync = await syncCompanion(session, async (url, request) => {
    assert.equal(url, 'https://companion-rust.facepunch.com/api/syncData');
    assert.equal(request.method, 'POST');
    assert.deepEqual(JSON.parse(request.body), { AuthToken: auth });
    return Response.json({ payload: JSON.stringify({
      currentServerId: id,
      servers: [
        { id, playerId: steamId, playerToken: '-447', name: 'Test realm',
          entityCategories: [{ entities: [{ type: 2, name: 'Base', entityId: { high: 2097152, low: 743 } }] }] },
        { id, playerId: '76561198000000002', playerToken: '55', name: 'Wrong owner' }
      ]
    }) });
  });
  assert.equal(sync.profiles.length, 1);
  const profile = sync.profiles[0];
  assert.equal(profile.label, 'Test realm');
  assert.equal(profile.rust.playerToken, -447);
  assert.equal(profile.rust.alarmId, '9007199254741735');
  assert.equal(profile.devices[0].id, '9007199254741735');
  assert.deepEqual(companionSocket(profile.id, profile.rust.companionToken), {
    url: 'wss://companion-rust.facepunch.com/socket/' + id,
    protocols: ['rustplus.auth.v1', Buffer.from(auth).toString('base64url')]
  });
});

test('Rust+ differentiates an empty account and an expired session', async () => {
  const session = { steamId, token: auth };
  assert.deepEqual((await syncCompanion(session, async () => new Response(null, { status: 204 }))).profiles, []);
  await assert.rejects(syncCompanion(session, async () => new Response(null, { status: 401 })), /COMPANION_SESSION_EXPIRED/);
  await assert.rejects(syncCompanion(session, async () => Response.json({ payload: '{"old":true}' })), /COMPANION_SYNC_FORMAT/);
});
