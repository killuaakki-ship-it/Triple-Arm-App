import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { embedded } from '../dist/server/database.js';
import { importPlayerLog, playerLog } from '../dist/server/player-log.js';
import { gridSquare } from '../dist/server/grid.js';
import { addTracker } from '../dist/server/players.js';

test('grid uses the northwest origin and double-letter columns', () => {
  assert.equal(gridSquare(10,4990,5000), 'A0');
  assert.equal(gridSquare(4990,10,5000), 'AH33');
  assert.equal(gridSquare(-1,70,5000), null);
});

test('imported logs are idempotent and count kills independently from deaths', async () => {
  const db = embedded('memory://');
  try {
    for(const name of ['004.sql','005.sql','006.sql','008.sql']){
      await db.migrate(await readFile(new URL('../database/' + name, import.meta.url), 'utf8'));
    }
    const steam='76561198000000001';
    const other='76561198000000002';
    const { id } = await addTracker(db,{steam});
    const event=(n,type,steamId,killer=null)=>({id:'00000000-0000-0000-0000-00000000000'+n,
      at:'2026-11-17T12:00:0'+n+'Z',server:'Test Rust server', type, steamId, killer});
    const rows=[event(1,'JOIN',steam),event(2,'DEATH',other,steam),event(3,'DEATH',steam,other),event(4,'LEAVE',steam)];
    assert.equal((await importPlayerLog(db,rows)).inserted,4);
    assert.equal((await importPlayerLog(db,rows)).inserted,0);
    const log=await playerLog(db,id);
    assert.equal(log.stats.kills,1);
    assert.equal(log.stats.deaths,1);
    assert.ok(log.stats.last_join);
    assert.ok(log.stats.last_leave);
    assert.deepEqual(log.events.map(event=>event.kind),['LEAVE','DEATH','KILL','JOIN']);
  } finally { await db.close(); }
});
