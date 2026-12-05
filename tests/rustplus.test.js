import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import protobuf from 'protobufjs';
import { monitor } from '../dist/server/rustplus.js';

const schema = protobuf.parse(readFileSync(new URL('../server/rustplus.proto', import.meta.url), 'utf8')).root;
const Request = schema.lookupType('Request');
const Message = schema.lookupType('Message');
const profile = {
  host: '127.0.0.1', port: 28083, proxy: false, playerId: '76561198000000001',
  playerToken: -777, alarmId: 12
};
const info = { name: 'Integration fixture', players: 12, maxPlayers: 100, queuedPlayers: 0, wipeTime: 12345 };

function mockSocket(replies, requests) {
  return class extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    constructor(url) {
      super();
      assert.equal(url, 'ws://127.0.0.1:28083');
      queueMicrotask(() => {
        this.readyState = 1;
        this.dispatchEvent(new Event('open'));
      });
    }
    send(data) {
      const cmd = Request.decode(data);
      requests.push(cmd);
      const frame = Message.encode({ response: { seq: cmd.seq, ...replies.shift() } }).finish();
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: Uint8Array.from(frame).buffer })));
    }
    close() {
      this.readyState = 3;
      this.dispatchEvent(new Event('close'));
    }
  };
}

test('Rust+ reads a paired alarm without losing precision of a SteamID64', { timeout: 2000 }, async () => {
  const abort = new AbortController();
  const requests = [];
  const original = globalThis.WebSocket;
  globalThis.WebSocket = mockSocket([{ info }, { entityInfo: { type: 2, payload: { value: true } } }], requests);
  try {
    const readings = [];
    const states = [];
    await monitor(profile, (_, state) => states.push(state), async (active, server) => {
      readings.push([active, server.name]);
      abort.abort();
    }, abort.signal);
    assert.deepEqual(readings, [[true, info.name]]);
    assert.deepEqual(states, ['CONNECTING', 'CONNECTED']);
    assert.equal(requests[0].playerId.toString(), profile.playerId);
    assert.equal(requests[0].playerToken, profile.playerToken);
    assert.ok(requests[0].getInfo);
    assert.equal(String(requests[1].entityId), String(profile.alarmId));
  } finally {
    globalThis.WebSocket = original;
  }
});

test('Rust+ does not record a switch as an alarm', { timeout: 2000 }, async () => {
  const abort = new AbortController();
  const original = globalThis.WebSocket;
  globalThis.WebSocket = mockSocket([{ info }, { entityInfo: { type: 1, payload: { value: true } } }], []);
  try {
    const states = [];
    let readings = 0;
    await monitor(profile, (_, state) => {
      states.push(state);
      
    }, async () => { readings++; }, abort.signal, undefined, (_id, state) => {
      states.push(state);
      if (state === 'UNAVAILABLE') abort.abort();
    });
    assert.deepEqual(states, ['CONNECTING', 'CONNECTED', 'UNAVAILABLE']);
    assert.equal(readings, 0);
  } finally {
    globalThis.WebSocket = original;
  }
});


