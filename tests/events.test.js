import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { embedded } from '../dist/server/database.js';
import { saveObservation, serverEvents } from '../dist/server/events.js';

test('the server event log distinguishes observations from state transitions', async () => {
  const db = embedded('memory://');
  try {
    await db.migrate(await readFile(new URL('../database/004.sql', import.meta.url), 'utf8'));
    const cargo = { key: '5/7', name: 'Cargo Ship', x: 50, y: 20 };
    await saveObservation(db, 'server/1', 'MAP_MARKER', [cargo]);
    assert.deepEqual(await serverEvents(db, 'server/1'), []);
    await saveObservation(db, 'server/1', 'MAP_MARKER', []);
    await saveObservation(db, 'server/1', 'MAP_MARKER', []);
    assert.deepEqual((await serverEvents(db, 'server/1')).map(event => event.event_type), ['MARKER_DISAPPEARED']);
    const teammate = { key: 'steamid', name: 'Teammate', online: true, alive: true };
    await saveObservation(db, 'server/1', 'TEAM', [teammate]);
    await saveObservation(db, 'server/1', 'TEAM', [{ ...teammate, alive: false }]);
    assert.equal((await serverEvents(db, 'server/1'))[0].event_type, 'TEAM_MEMBER_DEAD');
    assert.deepEqual(await serverEvents(db, 'other-server/1'), []);
  } finally { await db.close(); }
});
