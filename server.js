// Serves the slides and the phone remote, and passes each press from a phone to the screen it is paired with.
// Rooms live in memory, so run exactly one instance.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { renderSVG } from 'uqr';

const HERE = path.dirname(fileURLToPath(import.meta.url)), DECK = path.join(HERE, 'deck'), MEDIA = path.join(HERE, 'media');
const BASE = '/2027', LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';      // no vowels, so a code never spells a word
const FILMS = 'https://jsh-2027.t3.tigrisfiles.io/';      // used when there is no media folder here, as in a fresh copy of the repo
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.mp4': 'video/mp4' };
const PAGES = { '': 'index.html', '/': 'index.html', '/remote': 'remote.html', '/remote/': 'remote.html' };

export function createApp({ mediaUrl = process.env.MEDIA_URL || (fs.existsSync(MEDIA) ? '' : FILMS), dev = process.env.NODE_ENV !== 'production', now = Date.now } = {}) {
  /* ---------- Files ---------- */
  const cache = new Map();
  function asset(file) {
    const hit = cache.get(file); if (hit && !dev) return hit;
    let body = fs.readFileSync(file); const type = TYPES[path.extname(file)] || 'application/octet-stream';
    if (file === path.join(DECK, 'index.html')) {
      const list = path.join(HERE, 'media.json'), films = mediaUrl && fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, 'utf8')) : {};
      body = Buffer.from(body.toString().replace('/*MEDIA*/', `Object.assign(MEDIA, ${JSON.stringify({ url: mediaUrl || BASE + '/media/', files: films })});`));
    }
    // Scripts, styles and the font carry their fingerprint, so browsers keep them for good and still never run an old one
    if (file.endsWith('.html')) body = Buffer.from(body.toString().replace(/(?<==")\/2027\/((?:live\.(?:js|css))|fonts\/Inter\.woff2)(?=")|(?<=url\(")\/2027\/(fonts\/Inter\.woff2)/g, (m, a, b) => `${m}?v=${asset(path.join(DECK, a || b)).etag.slice(1, -1)}`));
    const text = /text|svg/.test(type), out = { type, body, etag: '"' + createHash('sha1').update(body).digest('base64url').slice(0, 16) + '"' };
    if (text) { out.br = brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: dev ? 4 : 11 } }); out.gzip = gzipSync(body); }
    cache.set(file, out); return out;
  }
  function send(req, res, file, page) {
    const a = asset(file), accept = String(req.headers['accept-encoding'] || ''), enc = a.br && /\bbr\b/.test(accept) ? 'br' : a.gzip && /\bgzip\b/.test(accept) ? 'gzip' : '';
    const h = { 'Content-Type': a.type, ETag: a.etag, Vary: 'Accept-Encoding', 'Cache-Control': !page && /[?&]v=/.test(req.url) ? 'public, max-age=31536000, immutable' : 'no-cache' };
    if (req.headers['if-none-match']?.replace(/^W\//, '') === a.etag) { res.writeHead(304, h); return res.end(); }
    const body = enc ? a[enc] : a.body; if (enc) h['Content-Encoding'] = enc; h['Content-Length'] = body.length;
    res.writeHead(200, h); res.end(req.method === 'HEAD' ? undefined : body);
  }
  function film(req, res, file) {      // only used on your own computer; the public site plays films from MEDIA_URL
    const size = fs.statSync(file).size, m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || ''), a = m ? +m[1] : 0, b = m && m[2] ? Math.min(+m[2], size - 1) : size - 1;
    if (a > b) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(m ? 206 : 200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, 'Cache-Control': 'no-cache', ...(m && { 'Content-Range': `bytes ${a}-${b}/${size}` }) });
    req.method === 'HEAD' ? res.end() : fs.createReadStream(file, { start: a, end: b }).on('error', () => res.destroy()).pipe(res);
  }
  const inside = (root, rest) => { const f = path.join(root, path.normalize(rest)); return f.startsWith(root + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile() ? f : null; };

  const server = http.createServer((req, res) => {
    let p; const url = new URL(req.url, 'http://x');
    try { p = decodeURIComponent(url.pathname); } catch { p = '/bad'; }
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin'); res.setHeader('X-Robots-Tag', 'noindex');
    const media = mediaUrl ? new URL(mediaUrl).origin : '';
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${media}; media-src 'self' ${media}; font-src 'self'; connect-src 'self' ws: wss:; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'self'`);
    if (p === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}'); }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    if (p === '/') { res.writeHead(302, { Location: BASE }); return res.end(); }
    if (p.startsWith(BASE)) {
      const rest = p.slice(BASE.length);
      if (rest in PAGES) return send(req, res, path.join(DECK, PAGES[rest]), true);
      const code = /^\/qr\/([A-Z]{4})\.svg$/.exec(rest);
      if (code) {
        const host = /^[\w.:-]+$/.test(req.headers.host || '') ? req.headers.host : 'justsuperhuman.com', scheme = /^https\b/.test(req.headers['x-forwarded-proto'] || '') ? 'https' : 'http';
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
        return res.end(renderSVG(`${scheme}://${host}${BASE}/remote?code=${code[1]}`, { border: 0, ecc: 'M' }));
      }
      if (rest.startsWith('/media/')) { const f = inside(MEDIA, rest.slice(7)); if (f) return film(req, res, f); }
      const f = rest.startsWith('/') && inside(DECK, rest.slice(1)); if (f) return send(req, res, f);
    }
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><meta name=viewport content="width=device-width"><title>Not here</title><body style="background:#000;color:#f5f5f7;font:600 24px Inter,system-ui;display:grid;place-items:center;height:100vh;margin:0"><a style="color:inherit" href="${BASE}">Go to the slideshow</a>`);
  });

  /* ---------- Rooms: one screen, up to eight phones ---------- */
  const rooms = new Map(), tries = new Map();
  const say = (ws, m) => { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
  const phones = r => say(r.screen, { t: 'phones', n: r.phones.size });
  const digest = s => createHash('sha256').update(String(s)).digest();
  const text = (v, max) => typeof v === 'string' && v.length <= max;
  function open(code, key) {
    if (text(key, 64) && key.length >= 16) {
      const old = typeof code === 'string' && /^[A-Z]{4}$/.test(code) && rooms.get(code);
      if (old && timingSafeEqual(old.key, digest(key))) return old;      // the same screen, back after a reload or a dropped connection
      if (!old && typeof code === 'string' && [...code].every(c => LETTERS.includes(c)) && code.length === 4) return make(code, key);
      let c; do c = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(c));
      return make(c, key);
    }
  }
  function make(code, key) { if (rooms.size >= 5000) return; const r = { code, key: digest(key), screen: null, phones: new Map(), seq: 0, state: null, deck: null, seen: now() }; rooms.set(code, r); return r; }
  function mayTry(ip, most) { const t = now(), a = (tries.get(ip) || []).filter(x => t - x < 60_000); a.push(t); tries.set(ip, a.slice(-most - 1)); return a.length <= most; }      // guessing a code takes far more than this

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    const origin = req.headers.origin; let same = false; try { same = !origin || new URL(origin).host === req.headers.host; } catch {}
    if (new URL(req.url, 'http://x').pathname !== BASE + '/live' || !same) return socket.destroy();
    socket.setNoDelay(true); sockets.handleUpgrade(req, socket, head, ws => serve(ws, String(req.headers['cf-connecting-ip'] || req.headers['fly-client-ip'] || req.socket.remoteAddress), 'via ' + (req.headers['fly-client-ip'] || req.socket.remoteAddress)));
  });

  function serve(ws, ip, via) {
    let room = null, id = 0, count = 0, since = now(); ws.alive = true; ws.on('pong', () => { ws.alive = true; }); ws.on('error', () => {});
    ws.on('message', raw => {
      const t = now(); if (t - since > 1000) { since = t; count = 0; } if (++count > 60) return ws.close(1008, 'Too fast');
      let m; try { m = JSON.parse(raw); } catch { return; } if (!m || typeof m !== 'object') return;
      if (m.t === 'ping') return say(ws, { t: 'pong', at: m.at });

      if (m.t === 'screen' && !room) {
        room = open(m.code, m.key); if (!room) return ws.close(1008, 'No room');
        if (room.screen && room.screen !== ws) room.screen.close(4000, 'Opened again'); room.screen = ws; id = -1; room.seen = t;
        say(ws, { t: 'room', code: room.code }); phones(room); room.phones.forEach((p, n) => { say(p, { t: 'back' }); say(ws, { t: 'phone', id: n }); }); return;
      }
      if (m.t === 'join' && !room) {
        const code = text(m.code, 8) ? m.code.toUpperCase() : ''; if (!mayTry(ip, 30) || !mayTry(via, 600)) return say(ws, { t: 'no', why: 'wait' });
        const r = rooms.get(code); if (!r) return say(ws, { t: 'no', why: 'code' }); if (r.phones.size >= 8) return say(ws, { t: 'no', why: 'full' });
        room = r; id = ++r.seq; r.phones.set(id, ws); tries.delete(ip);
        say(ws, { t: 'in', id, code, here: !!r.screen, deck: r.deck, state: r.state }); say(r.screen, { t: 'phone', id }); return phones(r);
      }
      if (!room) return;
      if (id === -1) {      // the screen
        room.seen = t;
        if (m.t === 'state' && m.state) { room.state = m.state; const s = JSON.stringify({ t: 'state', state: m.state }); room.phones.forEach(p => say(p, s)); }
        else if (m.t === 'deck' && Array.isArray(m.deck)) { room.deck = m.deck.slice(0, 300).map(x => String(x).slice(0, 200)); room.phones.forEach(p => say(p, { t: 'deck', deck: room.deck })); }
        else if (m.t === 'rtc') say(room.phones.get(m.to), { t: 'rtc', data: m.data });
      } else {              // a phone
        if (m.t === 'do' && text(m.a, 12)) say(room.screen, { t: 'do', a: m.a, n: Number.isInteger(m.n) ? m.n : undefined, k: text(m.k, 40) ? m.k : undefined });
        else if (m.t === 'rtc') say(room.screen, { t: 'rtc', from: id, data: m.data });
      }
    });
    ws.on('close', () => {
      if (!room) return;
      if (id === -1) { if (room.screen === ws) { room.screen = null; room.seen = now(); room.phones.forEach(p => say(p, { t: 'away' })); } }
      else { room.phones.delete(id); say(room.screen, { t: 'gone', id }); phones(room); }
    });
  }
  // Keep quiet connections open through proxies, drop dead ones, and forget rooms nobody came back to
  const beat = setInterval(() => {
    sockets.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; ws.ping(); });
    const t = now(); rooms.forEach((r, c) => { if (!r.screen && t - r.seen > 6 * 3600_000) { r.phones.forEach(p => p.close()); rooms.delete(c); } });
    tries.forEach((a, ip) => { if (t - a[a.length - 1] > 60_000) tries.delete(ip); });
  }, 20_000); beat.unref();
  server.on('close', () => clearInterval(beat));
  return { server, rooms, sockets };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server, sockets } = createApp(), port = +process.env.PORT || 2027;
  server.listen(port, () => console.log(`http://localhost:${port}${BASE}`));
  process.on('SIGTERM', () => { sockets.clients.forEach(ws => ws.close(1012)); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
}
