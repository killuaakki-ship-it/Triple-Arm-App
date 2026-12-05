import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifySteam } from '../dist/server/steam.js';

test('Steam OpenID requires a verified signature, expected callback, and fresh nonce', async () => {
  const expected = 'http://127.0.0.1:9001/steam/callback?state=fixture';
  const now = Date.parse('2026-11-17T12:05:00Z');
  const claimed = 'https://steamcommunity.com/openid/id/76561198000000001';
  const query = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.op_endpoint': 'https://steamcommunity.com/openid/login',
    'openid.claimed_id': claimed,
    'openid.identity': claimed,
    'openid.return_to': expected,
    'openid.response_nonce': '2026-11-17T12:04:59Z-fixture',
    'openid.sig': 'signature-fixture',
    'openid.signed': 'op_endpoint,claimed_id,identity,return_to,response_nonce'
  });
  const transport = async (url, options) => {
    assert.equal(url, 'https://steamcommunity.com/openid/login');
    assert.equal(options.body.get('openid.mode'), 'check_authentication');
    assert.equal(options.redirect, 'error');
    return new Response('is_valid:true\n');
  };
  assert.equal(await verifySteam(query, expected, transport, now), '76561198000000001');
  await assert.rejects(verifySteam(query, expected + 'other', transport, now), /STEAM_INVALID_RESPONSE/);
  await assert.rejects(verifySteam(query, expected, transport, now + 600000), /STEAM_INVALID_RESPONSE/);
  await assert.rejects(verifySteam(query, expected, async () => new Response('is_valid:false'), now),
    /STEAM_SIGNATURE_REJECTED/);
});
