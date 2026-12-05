import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { embedded } from '../dist/server/database.js';
import { addTracker, trackedPlayers, pollTracked } from '../dist/server/players.js';

test('SteamID alone tracks public activity and treats hidden presence as unknown', async () => {
  const db = embedded('memory://');
  try {
    for (const name of ['005.sql','006.sql']) await db.migrate(await readFile(new URL('../database/' + name, import.meta.url), 'utf8'));
    const steam = '76561198000000001';
    await addTracker(db, { steam, group: 'Test' });
    const signal = new AbortController().signal;
    const success = state => async url => {
      assert.equal(url, 'https://steamcommunity.com/profiles/' + steam + '?xml=1');
      return new Response('<profile><steamID64>' + steam + '</steamID64><steamID><![CDATA[TestNick]]></steamID>' + state + '</profile>');
    };
    await pollTracked(db, signal, success('<privacyState>public</privacyState><onlineState>in-game</onlineState><gameName>Rust</gameName>'));
    const [online] = await trackedPlayers(db);
    assert.equal(online.status, 'ONLINE');
    assert.equal(online.game, 'Rust');
    assert.equal(online.observed_name, 'TestNick');
    await pollTracked(db, signal, success('<privacyState>friendsonly</privacyState><onlineState>offline</onlineState>'));
    assert.equal((await trackedPlayers(db))[0].status, 'UNKNOWN');
    await pollTracked(db, signal, async () => new Response('', { status: 403 }));
    assert.equal((await trackedPlayers(db))[0].status, 'SOURCE_UNAVAILABLE');
  } finally { await db.close(); }
});
