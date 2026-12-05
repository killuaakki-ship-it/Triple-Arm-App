import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { embedded } from '../dist/server/database.js';
import { addTracker } from '../dist/server/players.js';
import { playerExits } from '../dist/server/player-exits.js';

test('player exit alerts distinguish known departures from initial offline and hidden presence', async () => {
  const db=embedded('memory://');
  try {
    for(const file of ['004.sql','005.sql','006.sql','008.sql']){
      await db.migrate(await readFile(new URL('../database/'+file,import.meta.url),'utf8'));
    }
    const steam='76561198000000001';
    const {id}=await addTracker(db,{steam,alias:'Player'});
    const sample = status => db.query('INSERT INTO steam_observation(tracker,status) VALUES ($1,$2)',[id,status]);
    for(const status of ['OFFLINE','ONLINE','UNKNOWN','OFFLINE']) await sample(status);
    assert.deepEqual(await playerExits(db),[]);
    await sample('ONLINE'); await sample('OFFLINE');
    assert.equal((await playerExits(db))[0].source,'STEAM');
    await db.query("INSERT INTO game_event(server_id,source,event_type,entity_key,detail) VALUES ('test','TEAM','TEAM_MEMBER_OFFLINE',$1,'{}')",[steam]);
    assert.deepEqual(new Set((await playerExits(db)).map(item=>item.source)),new Set(['STEAM','RUST_TEAM']));
  } finally { await db.close(); }
});
