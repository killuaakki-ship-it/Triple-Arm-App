import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withRustPresence } from '../dist/server/rust-presence.js';

test('private Steam profiles get only a verified and fresh Rust team status', () => {
  const players=[{steam_id:'1',status:'UNKNOWN'},{steam_id:'2',status:'UNKNOWN'},{steam_id:'3',status:'UNKNOWN'}];
  const at='2026-11-17T12:00:00Z';
  const snapshot={at,members:new Map([['1',true],['2',false]])};
  const list=withRustPresence(players,snapshot,Date.parse(at)+1000);
  assert.deepEqual(list.map(item=>item.rustPresence?.status ?? null),['ONLINE','OFFLINE',null]);
  assert.equal(list[0].status,'UNKNOWN');
  assert.ok(withRustPresence(players,snapshot,Date.parse(at)+60001).every(item=>item.rustPresence===null));
});
