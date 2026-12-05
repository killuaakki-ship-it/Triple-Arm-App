import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { embedded } from '../dist/server/database.js';
import { createBot } from '../dist/server/telegram.js';

test('Telegram private chat pairing code is one-use and command access is restricted', { timeout: 10000 }, async () => {
  const db = embedded('memory://');
  const stop = new AbortController();
  let runner;
  try {
    for (const file of ['003.sql','007.sql']) await db.migrate(await readFile(new URL('../database/' + file, import.meta.url), 'utf8'));
    const messages = [];
    let updates = [
      { update_id: 1, message: { date: Math.floor(Date.now()/1000), text: '/status', chat: { id: 912, type: 'private' } } },
      { update_id: 2, message: { date: Math.floor(Date.now()/1000), text: '/start', chat: { id: 234, type: 'private' } } }
    ];
    let code;
    const bot = createBot(db, { token: '1:fixture', commands: true }, async (url, request) => {
      if (String(url).endsWith('/getUpdates')) {
        await delay(20, undefined, { signal: request.signal });
        const data = updates;
        updates = [];
        return Response.json({ ok: true, result: data });
      }
      const post = JSON.parse(request.body);
      messages.push(post);
      code ||= post.text.match(/[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}/)?.[0];
      return Response.json({ ok: true });
    });
    runner = bot.poll(stop.signal, (_name, _args, send) => send('Authorized status'));
    for (let i = 0; i < 100 && !code; i++) await delay(20);
    assert.ok(code);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].chat_id, '234');
    assert.equal((await bot.state()).linked, false);
    assert.equal((await bot.link(code)).chatId, '234');
    assert.equal((await db.query('SELECT 1 FROM telegram_challenge')).rows.length, 0);
    updates = [
      { update_id: 3, message: { date: Math.floor(Date.now()/1000), text: '/status', chat: { id: 912, type: 'private' } } },
      { update_id: 4, message: { date: Math.floor(Date.now()/1000), text: '/status', chat: { id: 234, type: 'private' } } }
    ];
    for (let i = 0; i < 100 && messages.length < 2; i++) await delay(20);
    assert.deepEqual(messages.slice(1).map(item => [item.chat_id,item.text]), [['234','Authorized status']]);
    await delay(1050);
    await assert.rejects(bot.link(code), /INVALID_LINK_CODE/);
  } finally {
    stop.abort();
    await runner;
    await db.close();
  }
});


test('Telegram start link binds once to the private chat', { timeout: 10000 }, async () => {
  const db = embedded('memory://');
  const stop = new AbortController();
  let runner;
  try {
    for (const file of ['003.sql','007.sql']) await db.migrate(await readFile(new URL('../database/' + file, import.meta.url), 'utf8'));
    const updates = [];
    const sent = [];
    const bot = createBot(db, { token: '1:fixture', commands: true }, async (url, request) => {
      if (String(url).endsWith('/getMe')) return Response.json({ ok: true, result: { username: 'triple_test_bot', is_bot: true } });
      if (String(url).endsWith('/getUpdates')) {
        await delay(20, undefined, { signal: request.signal });
        return Response.json({ ok: true, result: updates.splice(0) });
      }
      sent.push(JSON.parse(request.body));
      return Response.json({ ok: true });
    });
    const created = await bot.startLink();
    const secret = new URL(created.url).searchParams.get('start');
    runner = bot.poll(stop.signal, async () => {});
    for (const [index,id] of [314,781].entries()) updates.push({ update_id:index+1, message:{
      date:Math.floor(Date.now()/1000), text:'/start ' + secret, chat:{ id,type:'private' }
    }});
    for(let i=0;i<100 && sent.length<2;i++) await delay(20);
    assert.equal((await bot.state()).chatId, '314');
    assert.equal(sent.length, 2);
    assert.match(sent[0].text, /привязан/);
    assert.match(sent[1].text, /использована или истекла/);
  } finally { stop.abort(); await runner; await db.close(); }
});
