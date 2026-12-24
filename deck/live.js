// The screen's half of the phone remote. Presses arrive over a WebSocket and, when the phone and this computer can reach
// each other directly, over WebRTC as well. Whichever copy lands first is used and the other is ignored.
const Live = (() => {
  const BASE = '/2027', q = s => document.querySelector(s), small = matchMedia('(max-width:760px) and (pointer:coarse)').matches;
  const make = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html) n.innerHTML = html; return n; };
  const keep = { get: k => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { sessionStorage.setItem(k, v); } catch {} } };
  const key = keep.get('key') || [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
  const PHONE = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.500" y="2.750" width="11" height="18.500" rx="2.600"/><path d="M10.500 18.400h3"/></svg>';
  let ws, code = keep.get('code') || '', wait = 300, phones = 0, begin = null, panel, tool, hint, sent = '', hushed = false, asleep = 0;
  const peers = new Map(), done = [];
  keep.set('key', key);

  /* ---------- What the phone needs to know ---------- */
  function state() {
    if (begin) return { n: 0, of: DECK.length, up: 'start', sound };
    const d = DECK[at], open = d.node.classList.contains('open');
    const up = d.node.classList.contains('busy') ? 'load' : d.rows ? (d.phase < 2 ? 'answer' : 'next') : waiting() ? (d.film ? 'play' : 'show') : at < DECK.length - 1 ? 'next' : 'end';
    return { n: at + 1, of: DECK.length, up, can: !playBtn.disabled, on: playBtn.dataset.on === '1', sound, hush: hushed, pick: d.rows && open && !d.phase ? d.jobs.map(j => j[0]) : null };
  }
  const post = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  function tell(again) {
    const s = state(), text = JSON.stringify(s); if (text === sent && !again) return; sent = text;
    post({ t: 'state', state: s }); peers.forEach(p => { if (p.line && p.line.readyState === 'open') p.line.send(JSON.stringify({ t: 'state', state: s })); });
  }

  /* ---------- Presses ---------- */
  function act(m) {
    if (m.k) { if (done.includes(m.k)) return; done.push(m.k); if (done.length > 60) done.shift(); }
    if (begin) { if (m.a === 'next') start(); else if (m.a === 'go') start(m.n - 1); return; }
    if (m.a === 'next') next(); else if (m.a === 'back') prev(); else if (m.a === 'play') toggle(); else if (m.a === 'sound') mute();
    else if (m.a === 'go' && m.n >= 1 && m.n <= DECK.length) go(m.n - 1); else if (m.a === 'pick' && DECK[at].rows && m.n >= 0 && m.n < 4) pick(DECK[at], m.n);
    if (panel) close(); tell();
  }

  /* ---------- Connection ---------- */
  function dial() {
    clearTimeout(asleep); ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${BASE}/live`); const mine = ws;
    ws.onopen = () => { wait = 300; post({ t: 'screen', code, key }); };
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.t === 'room') { code = m.code; keep.set('code', code); post({ t: 'deck', deck: DECK.map(d => (d.rule ? `Rule #${d.rule}: ` : '') + (d.ask || d.say)) }); sent = ''; tell(); paint(); }
      else if (m.t === 'phones') { const more = m.n > phones; phones = m.n; if (more) keep.set('paired', '1'); paint(more); }
      else if (m.t === 'do') act(m);
      else if (m.t === 'rtc') rtc(m.from, m.data);
      else if (m.t === 'gone') { peers.get(m.id)?.pc.close(); peers.delete(m.id); }
    };
    ws.onclose = e => { if (mine !== ws || e.code === 4000) return; asleep = setTimeout(dial, wait * (.8 + Math.random() * .4)); wait = Math.min(wait * 1.8, 5000); };
  }
  async function rtc(id, data) {
    try {
      let p = peers.get(id);
      if (data.d) {
        p?.pc.close(); const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] }); peers.set(id, p = { pc });
        pc.onicecandidate = e => e.candidate && post({ t: 'rtc', to: id, data: { c: e.candidate } });
        pc.ondatachannel = e => { p.line = e.channel; e.channel.onmessage = x => { const m = JSON.parse(x.data); if (m.t === 'do') act(m); }; };
        await pc.setRemoteDescription(data.d); await pc.setLocalDescription(); post({ t: 'rtc', to: id, data: { d: pc.localDescription } });
        for (const c of p.early || []) await pc.addIceCandidate(c);
      } else if (data.c && p) { if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.c); else (p.early ||= []).push(data.c); }
    } catch {}      // no direct route: the WebSocket carries everything
  }

  /* ---------- Start screen, and the same panel over the slides ---------- */
  function show() {
    if (panel) return close();
    panel = make('section', begin ? 'lobby first' : 'lobby'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Phone remote');
    panel.innerHTML = small
      ? `<div class="here"><h2>It’s Over</h2><button class="big" data-go>${begin ? 'Watch it here' : 'Keep watching'}</button><a class="big quiet" href="${BASE}/remote">Make this phone the remote</a></div>`
      : `<div class="pair"><div class="tile"><img alt="QR code that opens the remote on your phone"><svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.800l4.600 4.600L19.200 7.600"/></svg></div>
         <div class="how"><h2></h2><p class="lead"></p><p class="code" aria-label="Code"></p><p class="at"></p></div></div>
         <button class="big" data-go></button>`;
    panel.addEventListener('click', e => { if (e.target.closest('[data-go]') || (e.target === panel && !begin) || (begin && phones && !small)) begin ? start() : close(); });
    document.body.append(panel); paint(); requestAnimationFrame(() => requestAnimationFrame(() => panel && panel.classList.add('on')));
  }
  function close() { const p = panel; if (!p) return; panel = null; p.classList.remove('on'); setTimeout(() => p.remove(), 600); }
  function start(n) { const b = begin; if (!b) return; begin = null; close(); b(n); tell(); awake(); }
  function paint(joined) {
    if (tool) { tool.dataset.on = phones ? 1 : 0; tool.setAttribute('aria-label', phones ? 'Phone remote, connected' : 'Phone remote'); }
    if (!panel || small) return;
    panel.classList.toggle('paired', phones > 0);
    const img = panel.querySelector('img'), src = `${BASE}/qr/${code}.svg`; if (code && !img.src.endsWith(src)) img.src = src;
    panel.querySelector('h2').textContent = phones ? 'Your phone is connected' : 'Your phone is the remote';
    panel.querySelector('.lead').textContent = phones ? (begin ? 'Click anywhere to begin with sound.' : 'Next, Back and the full slide list are in your hand.') : 'Scan to connect.';
    const c = panel.querySelector('.code'); if (c.dataset.code !== code) { c.dataset.code = code; c.replaceChildren(...[...code].map(x => { const n = make('span'); n.textContent = x; return n; })); }
    panel.querySelector('.at').textContent = `or enter this code at ${location.host}${BASE}/remote`;
    panel.querySelector('[data-go]').textContent = !begin ? 'Back to the slides' : phones ? 'Start' : 'Start without a phone';
    if (joined && !begin) setTimeout(() => panel && phones && close(), 1500);
  }

  /* ---------- Sound needs one click on this computer first ---------- */
  function hush(on) {
    if (on === hushed) return; hushed = on;
    if (on && !hint) { hint = make('p', 'hush'); hint.textContent = 'Click once for sound'; document.body.append(hint); }
    if (hint) requestAnimationFrame(() => hint.classList.toggle('on', hushed)); tell();
  }
  const awake = () => { if (!begin && document.visibilityState === 'visible') navigator.wakeLock?.request('screen').catch(() => {}); };
  document.addEventListener('visibilitychange', () => { awake(); if (document.visibilityState === 'visible' && (!ws || ws.readyState > 1)) { wait = 300; dial(); } });
  addEventListener('online', () => { if (!ws || ws.readyState > 1) dial(); });

  // While the start screen is up, the keyboard belongs to it
  addEventListener('keydown', e => {
    if (!panel || e.ctrlKey || e.metaKey || e.altKey) return;
    if (['Enter', ' ', 'ArrowRight', 'ArrowDown', 'PageDown', 'Escape'].includes(e.key)) { if (e.target.closest?.('a')) return; e.preventDefault(); if (!e.repeat) begin ? start() : close(); }
    e.stopImmediatePropagation();
  }, true);

  return {
    tell, hush, get open() { return !!panel; },
    // `ready` starts the slides. A link to a slide skips the start screen, and so does reloading a paired computer.
    boot(ready, linked) {
      tool = make('button', '', PHONE); tool.id = 'phone'; tool.onclick = show; q('#tools').prepend(tool); paint();
      if (linked) { ready(); awake(); } else { begin = ready; show(); }
      if (!small) dial();
    }
  };
})();
