import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportWorker, importWorker, refreshWorker } from '../dist/server/worker-profile.js';

const passphrase = 'a long throwaway test password';
const id = '8ecb26c1-bbad-44c1-80cb-e7a93a4922fb';
const steamId = '76561198000000001';
const settings = {
  rust:{host:'',port:0,proxy:false,serverId:id,companionToken:'fixture-token',
    playerId:steamId,playerToken:-77,alarms:[]},
  alarm:{name:'Base',enabled:true,cooldown:30},telegram:{token:'123:test_value',chatId:'123456',commands:false}
};

test('offline export transfers the linked chat without exposing credentials', () => {
  const sealed = exportWorker(settings,passphrase);
  assert.ok(!sealed.includes('test_value'));
  assert.deepEqual(importWorker(sealed,passphrase),settings);
  assert.throws(()=>importWorker(sealed,'a different long test password'), /WORKER_DECRYPTION_FAILED/);
  const edited = sealed.slice(0,40) + (sealed[40] === 'A' ? 'B' : 'A') + sealed.slice(41);
  assert.throws(()=>importWorker(edited,passphrase), /WORKER_DECRYPTION_FAILED/);
  assert.throws(()=>exportWorker({...settings,telegram:{token:'123:test_value'}},passphrase),/WORKER_TELEGRAM_REQUIRED/);
});

test('offline worker syncs newly paired alarms without the desktop', async () => {
  const transport=async ()=>Response.json({payload:{servers:[
    {id,name:'Base',playerId:steamId,playerToken:-77,
      entityCategories:[{entities:[{entityId:'9007199254741735',type:2,name:'Garage'}]}]}
  ]}});
  const next=await refreshWorker(settings,transport);
  assert.deepEqual(next.rust.alarms,[{id:'9007199254741735',label:'Garage'}]);
  assert.equal(await refreshWorker(next,transport),next);
  await assert.rejects(refreshWorker(next,async ()=>new Response(null,{status:401})), /COMPANION_SESSION_EXPIRED/);
});
