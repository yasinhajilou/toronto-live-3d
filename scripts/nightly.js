// Nightly learning. Learns from the recordings, then tests the result on recent hours it did not learn
// from, against what the map uses now. It only replaces the current corrections if it is really better.
import { existsSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { loadNetwork } from '../server/feed.js';
import { learnFrom } from './learn.js';
import { readRecording, score, summary } from './score.js';

const DIR = process.env.RECORD_DIR || 'data/recordings', PROGRESS = process.env.PROGRESS_FILE || 'data/progress.json', LEARNED = process.env.LEARNED_FILE || 'server/data/learned.json';
export const NEEDED = 6; // recorded hours before learning is worth it

/** Hours to test on (spread over the latest day) and to learn from (as many different weekday hours as possible). */
export function split(files) {
  const recent = files.slice(-Math.min(24, Math.floor(files.length / 2))), n = Math.min(4, Math.max(1, Math.floor(files.length / 4))), test = Array.from({ length: n }, (_, i) => recent[Math.floor(((i + 0.5) * recent.length) / n)]), seen = {};
  const train = files.filter((f) => !test.includes(f)).reverse().map((f, i) => { const d = new Date(`${f.slice(0, 13)}:00:00Z`), slot = `${d.getDay()}-${d.getHours()}`; seen[slot] = (seen[slot] || 0) + 1; return [seen[slot], i, f]; }).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 36).map((x) => x[2]);
  return { test, train };
}
/** Better on average, and no worse for the typical vehicle. */
export const better = (next, now) => next.mean < now.mean * 0.997 && next.median <= now.median;

if (process.argv[1]?.endsWith('nightly.js')) {
  const net = loadNetwork(), hour = new Date().toISOString().slice(0, 13);
  const files = readdirSync(DIR).filter((f) => f.endsWith(`-schedule-${net.validUntil}.jsonl.gz`) && !f.startsWith(hour) && statSync(`${DIR}/${f}`).size > 9e5).sort();
  if (files.length < NEEDED) { console.log(JSON.stringify({ waiting: true, have: files.length, need: NEEDED })); process.exit(0); }
  const { test, train } = split(files), current = net.learned, got = learnFrom(net, train.map((f) => `${DIR}/${f}`)), errors = { none: [], now: [], next: [] };
  for (const f of test) { const snaps = readRecording([`${DIR}/${f}`]); if (snaps.length > 10) for (const [k, w] of [['none', null], ['now', current], ['next', got.weights]]) { net.learned = w; for (const e of score(net, snaps).errors) errors[k].push(e); } }
  const r = Object.fromEntries(Object.entries(errors).map(([k, e]) => [k, summary(e)])), accepted = r.next.n > 0 && better(r.next, r.now);
  if (accepted) { writeFileSync(`${LEARNED}.tmp`, JSON.stringify({ learnedFrom: `${got.updates} updates`, learnedAt: new Date().toISOString(), weights: got.weights }, null, 1) + '\n'); renameSync(`${LEARNED}.tmp`, LEARNED); }
  const used = accepted ? r.next : r.now, entry = { at: Date.now(), accepted, hours: files.length, comparisons: r.next.n, withoutLearning: r.none.median, before: r.now.median, candidate: r.next.median, inUse: used.median };
  const all = existsSync(PROGRESS) ? JSON.parse(readFileSync(PROGRESS)) : []; all.push(entry); writeFileSync(`${PROGRESS}.tmp`, JSON.stringify(all, null, 1) + '\n'); renameSync(`${PROGRESS}.tmp`, PROGRESS); console.log(JSON.stringify(entry));
}
