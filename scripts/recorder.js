// Background recorder: saves every TTC update, learns from them each night and shows how it is doing at
// http://localhost:5181 (this computer only). Started and stopped with scripts/recorder-control.js.
// Recordings: one compressed file per hour in data/recordings, one line per update:
// { at, v: [[id, trip, time, line, pattern, metres, km/h, x, y, bearing, next arrivals]] }.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, watchFile, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Feed } from '../server/feed.js';
import { NEEDED } from './nightly.js';

const DIR = process.env.RECORD_DIR || 'data/recordings', PAUSED = process.env.PAUSE_FILE || 'data/recorder-paused', PROGRESS = process.env.PROGRESS_FILE || 'data/progress.json', PORT = Number(process.env.RECORDER_PORT) || 5181;
const MAX_BYTES = 5e9; // oldest recordings are removed beyond this
mkdirSync(DIR, { recursive: true });
const feed = new Feed(), started = Date.now(); let lastSave = 0, today = [0, ''], vehicles = 0, saveError = null, learning = null, lastLearn = null, awake = null;
const isPaused = () => existsSync(PAUSED), files = () => readdirSync(DIR).filter((f) => f.endsWith('.jsonl.gz')).sort();

feed.listeners.add(() => {
  const now = new Date(), v = [...feed.vehicles.values()].map((c) => [c.id, c.trip, c.t, c.s, c.p, c.d, c.v, c.x, c.y, c.b, feed.arrivalsFor(c)]);
  try { // each update is its own gzip member, so a power cut never damages what was saved before
    appendFileSync(`${DIR}/${now.toISOString().slice(0, 13)}Z-schedule-${feed.net.validUntil}.jsonl.gz`, gzipSync(JSON.stringify({ at: +(now / 1000).toFixed(1), v }) + '\n'));
    lastSave = Date.now(); vehicles = v.length; saveError = null; if (today[1] !== now.toDateString()) today = [0, now.toDateString()]; today[0]++;
  } catch (e) { saveError = e.message; console.error('save failed:', e.message); }
});

function apply() { // recording and keeping the Mac awake go together
  const on = !isPaused(); if (on === !!feed.run) return;
  if (on) { feed.start(); awake = spawn('/usr/bin/caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' }); awake.on('error', () => {}); } // -s: only while plugged in
  else { feed.stop(); awake?.kill(); awake = null; } console.log(new Date().toLocaleString(), on ? 'recording' : 'paused');
}
function learn() {
  if (learning) return; let out = '', err = ''; learning = Date.now(); const p = spawn('/usr/bin/nice', ['-n', '15', process.execPath, '--max-old-space-size=4096', 'scripts/nightly.js'], { stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d)); p.on('error', (e) => (err += e.message));
  p.on('close', (code) => { learning = null; let r = null; try { r = JSON.parse(out.trim().split('\n').pop()); } catch { /* reported below */ } lastLearn = { at: Date.now(), ...(code === 0 && r ? r : { failed: err.trim().split('\n').pop() || `exit ${code}` }) }; console.log(new Date().toLocaleString(), 'learning:', JSON.stringify(lastLearn)); });
}
const progress = () => { try { return JSON.parse(readFileSync(PROGRESS)); } catch { return []; } };
setInterval(() => {
  apply(); const last = Math.max(progress().at(-1)?.at ?? 0, lastLearn?.at ?? 0), age = (Date.now() - last) / 3.6e6, h = new Date().getHours();
  if (!isPaused() && ((h >= 3 && h < 6 && age > 20) || (age > 30 && Date.now() - started > 3.6e6))) learn(); // at night, or later if the Mac was asleep then
  let all = files().map((f) => [f, statSync(`${DIR}/${f}`).size]), size = all.reduce((s, f) => s + f[1], 0); while (size > MAX_BYTES && all.length > 1) { const [f, n] = all.shift(); rmSync(`${DIR}/${f}`); size -= n; }
}, 30000);
watchFile('server/data/trips.json', { interval: 30000 }, () => { console.log('schedule changed, restarting'); process.exit(0); }); // the background service starts it again

function status() {
  const list = files(), cover = {}; let bytes = 0; for (const f of list) { bytes += statSync(`${DIR}/${f}`).size; const d = new Date(`${f.slice(0, 13)}:00:00Z`), k = `${d.getDay()}-${d.getHours()}`; cover[k] = (cover[k] || 0) + 1; }
  const v = feed.net.validUntil, days = Math.ceil((new Date(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), 23, 59) - Date.now()) / 8.64e7), late = Date.now() - Math.max(lastSave, started) > 150000;
  return { state: isPaused() ? 'paused' : saveError || late ? 'problem' : 'recording', problem: saveError || feed.error || (late ? 'No new positions from the TTC for over 2 minutes' : null), lastSave, updatesToday: today[1] === new Date().toDateString() ? today[0] : 0, vehicles, hours: list.length, needed: NEEDED, bytes, cover, scheduleDays: days, learning: !!learning, lastLearn, progress: progress() };
}
const actions = {
  pause: () => { writeFileSync(PAUSED, ''); apply(); }, resume: () => { rmSync(PAUSED, { force: true }); apply(); }, learn,
  stop: () => spawn(process.execPath, ['scripts/recorder-control.js', 'stop'], { detached: true, stdio: 'ignore' }).unref(),
};
http.createServer((req, res) => {
  const send = (code, type, body) => res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-frame-options': 'DENY' }).end(body);
  if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return send(403, 'text/plain', 'Local use only');
  if (req.method === 'POST') { // the custom header stops other websites from pressing these buttons
    const name = req.url.slice(1); if (!Object.hasOwn(actions, name) || req.headers['x-recorder'] !== '1') return send(403, 'text/plain', 'Not allowed'); actions[name](); return send(200, 'application/json', JSON.stringify(status()));
  }
  if (req.url === '/status') return send(200, 'application/json', JSON.stringify(status()));
  if (req.url === '/') return send(200, 'text/html; charset=utf-8', readFileSync(new URL('recorder.html', import.meta.url))); return send(404, 'text/plain', 'Not found');
}).on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? 'Another recorder is already running.' : e.message); process.exit(1); })
  .listen(PORT, '127.0.0.1', () => { console.log(`Recorder status: http://localhost:${PORT}`); apply(); });
