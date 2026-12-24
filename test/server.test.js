import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { createApp } from '../server.js';

const up = async (t, opts) => { const app = createApp({ dev: true, ...opts }); await new Promise(r => app.server.listen(0, '127.0.0.1', r)); t.after(() => { app.sockets.clients.forEach(c => c.terminate()); app.server.close(); }); return { ...app, at: `127.0.0.1:${app.server.address().port}` }; };
const dial = async (at, headers) => { const ws = new WebSocket(`ws://${at}/2027/live`, { headers }), got = [], waits = []; ws.on('message', m => { got.push(JSON.parse(m)); waits.forEach(w => w()); }); await new Promise((r, x) => { ws.on('open', r); ws.on('error', x); });
  return { ws, got, say: m => ws.send(JSON.stringify(m)), get: (type, skip = 0) => new Promise((r, x) => { const look = () => { const m = got.filter(g => g.t === type)[skip]; if (m) { clearTimeout(late); r(m); } }, late = setTimeout(() => x(new Error('never got ' + type)), 3000); waits.push(look); look(); }) }; };
const KEY = 'k'.repeat(32);

test('serves the slides, the remote and the QR code, and nothing outside the deck folder', async t => {
  const { at } = await up(t); const get = (p, h) => fetch(`http://${at}${p}`, { headers: h });
  const page = await get('/2027'); assert.equal(page.status, 200); assert.match(await page.text(), /const DECK = \[/); assert.equal((await get('/2027', { 'If-None-Match': page.headers.get('etag') })).status, 304);
  assert.match(await (await get('/2027/remote')).text(), /Enter the code/); assert.match(await (await get('/2027/qr/BCDF.svg')).text(), /^<svg/);
  const raw = p => new Promise(r => http.get({ host: '127.0.0.1', port: at.split(':')[1], path: p }, x => { x.resume(); r(x.statusCode); }));
  for (const p of ['/2027/../server.js', '/2027/%2e%2e/server.js', '/2027/..%5cserver.js', '/2027/media/../server.js', '/2027/nope', '/2027/%']) assert.equal(await raw(p), 404, p);
});

test('films come from the storage address when there is one', async t => {
  const { at } = await up(t, { mediaUrl: 'https://films.example/' }), r = await fetch(`http://${at}/2027`), html = await r.text();
  assert.match(html, /Object\.assign\(MEDIA, \{"url":"https:\/\/films\.example\/"/); assert.match(r.headers.get('content-security-policy'), /media-src 'self' https:\/\/films\.example/);
});

test('a phone joins with the code, drives the screen and sees where it is', async t => {
  const { at } = await up(t), screen = await dial(at); screen.say({ t: 'screen', key: KEY }); const { code } = await screen.get('room'); assert.match(code, /^[B-Z]{4}$/);
  screen.say({ t: 'deck', deck: ['One', 'Two'] }); screen.say({ t: 'state', state: { n: 1, of: 2 } });
  const phone = await dial(at); phone.say({ t: 'join', code: code.toLowerCase() }); const joined = await phone.get('in'); assert.equal(joined.here, true); assert.deepEqual(joined.deck, ['One', 'Two']); assert.equal(joined.state.n, 1);
  phone.say({ t: 'do', a: 'next', k: 'a1' }); assert.deepEqual(await screen.get('do'), { t: 'do', a: 'next', k: 'a1' });
  screen.say({ t: 'state', state: { n: 2, of: 2 } }); assert.equal((await phone.get('state')).state.n, 2);
});

test('the same screen gets its code back after a reload, and nobody else can take it', async t => {
  const { at } = await up(t), a = await dial(at); a.say({ t: 'screen', key: KEY }); const { code } = await a.get('room');
  const phone = await dial(at); phone.say({ t: 'join', code }); await phone.get('in'); a.ws.close(); await phone.get('away');
  const thief = await dial(at); thief.say({ t: 'screen', code, key: 'x'.repeat(32) }); assert.notEqual((await thief.get('room')).code, code);
  const again = await dial(at); again.say({ t: 'screen', code, key: KEY }); assert.equal((await again.get('room')).code, code); await phone.get('back');
});

test('wrong codes are refused and guessing is slowed down', async t => {
  const { at } = await up(t), p = await dial(at); p.say({ t: 'join', code: 'BBBB' }); assert.equal((await p.get('no')).why, 'code');
  for (let i = 0; i < 31; i++) p.say({ t: 'join', code: 'CCCC' }); await p.get('no', 31); assert.equal(p.got.filter(m => m.why === 'wait').length, 2);
});

test('other websites cannot open the connection', async t => {
  const { at } = await up(t); await assert.rejects(dial(at, { Origin: 'https://elsewhere.example' })); await dial(at, { Origin: `http://${at}` });
});
