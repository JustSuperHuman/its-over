// One command puts everything you changed online: npm run update
//   1. runs the tests           3. deploys the site
//   2. uploads new films        4. checks the live page, then saves the change to GitHub
// Add a note if you like: npm run update -- "New slide about robots"
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url)), BUCKET = 'jsh-2027', SITE = 'https://justsuperhuman.com/2027', FILMS = `https://${BUCKET}.t3.tigrisfiles.io/`;
const note = process.argv.slice(2).filter(a => !a.startsWith('-')).join(' ') || 'Update the slides', dry = process.argv.includes('--dry-run');
const step = t => console.log('\n' + t);
const stop = t => { console.error('\n' + t); process.exit(1); };
function run(cmd, args, { quiet, may } = {}) {
  const r = spawnSync(cmd, args, { cwd: HERE, encoding: 'utf8', stdio: quiet ? 'pipe' : 'inherit' });
  if (r.status !== 0 && !may) stop(`${cmd} ${args[0]} did not finish.${quiet ? '\n' + (r.stderr || r.stdout || r.error || '') : ''}`);
  return r;
}

const tool = path.join(HERE, 'node_modules/tigris'), bin = JSON.parse(fs.readFileSync(path.join(tool, 'package.json'), 'utf8')).bin, tigris = path.join(tool, typeof bin === 'string' ? bin : bin.tigris || Object.values(bin)[0]);
const upload = f => new Promise(done => {
  const p = spawn(process.execPath, [tigris, 'cp', path.join('media', f), `t3://${BUCKET}/${next[f]}`, '--access', 'public', '--cache-control', 'public, max-age=31536000, immutable'], { cwd: HERE }); let said = '';
  p.stdout.on('data', d => { said += d; }); p.stderr.on('data', d => { said += d; }); p.on('close', c => { if (c) stop(`${f} did not upload.\n${said}`); console.log('Uploaded', f); done(); });
});

step('Testing');
run(process.execPath, ['--test'], { quiet: true }); console.log('All tests passed.');

step('Films and photos');
const dir = path.join(HERE, 'media'), list = path.join(HERE, 'media.json'), had = fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, 'utf8')) : {}, next = {};
const page = fs.readFileSync(path.join(HERE, 'deck/index.html'), 'utf8');
const wants = new Set([...[...page.matchAll(/film: '([\w-]+)'/g)].map(m => m[1] + '.mp4'), ...[...page.matchAll(/['"`]([\w-]+\.(?:webp|png|jpg|mp4))['"`]/g)].map(m => m[1])]);
const here = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
for (const f of here) { const ext = path.extname(f), sum = createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex').slice(0, 10); next[f] = `${f.slice(0, -ext.length)}.${sum}${ext}`; }
for (const f of Object.keys(had)) if (!next[f] && wants.has(f)) next[f] = had[f];      // already online, just not on this computer
const lost = [...wants].filter(f => !next[f]); if (lost.length) stop(`These files are used in the slides but missing from media/: ${lost.join(', ')}`);
const fresh = here.filter(f => had[f] !== next[f]);
const queue = dry ? [] : [...fresh];
await Promise.all(Array.from({ length: 5 }, async () => { for (let f; (f = queue.shift());) await upload(f); }));
if (!dry) fs.writeFileSync(list, JSON.stringify(Object.fromEntries(Object.entries(next).sort()), null, 2) + '\n');
console.log(fresh.length ? `${fresh.length} new or changed.` : 'Nothing new to upload.');
if (dry) { console.log('\nDry run: nothing was uploaded or deployed.'); process.exit(); }

step('Deploying');
run('fly', ['deploy', '--ha=false', '--yes']);

step('Checking the live page');
const same = createHash('sha1').update(page.slice(page.indexOf('const DECK = ['))).digest('hex');
const live = await (await fetch(SITE, { headers: { 'Cache-Control': 'no-cache' } })).text(), at = live.indexOf('const DECK = [');
if (at < 0 || createHash('sha1').update(live.slice(at)).digest('hex') !== same) stop(`${SITE} is not showing the new version yet. Wait a minute and look again.`);
for (const f of Object.values(next)) { const r = await fetch(FILMS + f, { method: 'HEAD' }); if (!r.ok) stop(`${f} did not load (${r.status}).`); }
await new Promise((ok, no) => {      // a pretend computer and a pretend phone, over the real connection
  const url = SITE.replace('https', 'wss') + '/live', screen = new WebSocket(url), late = setTimeout(() => no(new Error('timed out')), 15000); let phone;
  const fail = e => { clearTimeout(late); no(e); }; screen.on('error', fail);
  screen.on('open', () => screen.send(JSON.stringify({ t: 'screen', key: createHash('sha256').update(String(Math.random())).digest('hex') })));
  screen.on('message', raw => { const m = JSON.parse(raw);
    if (m.t === 'room') { phone = new WebSocket(url); phone.on('error', fail); phone.on('open', () => phone.send(JSON.stringify({ t: 'join', code: m.code }))); phone.on('message', r => { if (JSON.parse(r).t === 'in') phone.send(JSON.stringify({ t: 'do', a: 'next', k: 'check' })); }); }
    if (m.t === 'do' && m.a === 'next') { clearTimeout(late); screen.close(); phone.close(); ok(); } });
}).catch(e => stop(`The page is up, but the phone remote did not connect: ${e.message}`));
console.log('The slides, the films and the phone remote all work.');

if (fs.existsSync(path.join(HERE, '.git'))) {
  step('Saving to GitHub'); run('git', ['add', '-A'], { quiet: true });
  if (run('git', ['diff', '--cached', '--quiet'], { quiet: true, may: true }).status) { run('git', ['commit', '-m', note], { quiet: true }); run('git', ['push'], { quiet: true }); console.log('Saved.'); } else console.log('Already saved.');
}
console.log(`\nLive: ${SITE}`);
