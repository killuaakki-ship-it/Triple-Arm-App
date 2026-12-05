import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { embedded } from '../dist/server/database.js';
import { addTracker } from '../dist/server/players.js';
import { deliverPlayerExits } from '../dist/server/exit-delivery.js';

test('linked chat receives a new player exit once and gets no archive replay', async () => {
  const db=embedded('memory://');
  try {
    for (const file of ['004.sql','005.sql','006.sql','008.sql','009.sql']) await db.migrate(await readFile(new URL('../database/'+file,import.meta.url),'utf8'));
    const { id }=await addTracker(db,{steam:'76561198000000001',alias:'Garage'});
    const chat={token:'1:test-only',chatId:'234'};
    const sent=[];
    const transport=async (_url,opts)=>{
      sent.push(JSON.parse(opts.body));
      return Response.json({ok:true});
    };
    const insert=status=>db.query('INSERT INTO steam_observation(tracker,status) VALUES($1,$2)',[id,status]);
    await insert('ONLINE'); await insert('OFFLINE');
    await deliverPlayerExits(db,chat,transport);
    assert.equal(sent.length,0);
    await insert('ONLINE'); await insert('OFFLINE');
    await deliverPlayerExits(db,chat,transport);
    assert.equal(sent.length,0);
    await db.query("INSERT INTO game_event(server_id,source,event_type,entity_key,detail) VALUES('test','TEAM','TEAM_MEMBER_OFFLINE',$1,'{}')",['76561198000000001']);
    await deliverPlayerExits(db,chat,transport);
    await deliverPlayerExits(db,chat,transport);
    assert.equal(sent.length,1);
    assert.equal(sent[0].chat_id,'234');
    assert.match(sent[0].text,/Garage.*Rust\+/);
  } finally {await db.close();}
});


