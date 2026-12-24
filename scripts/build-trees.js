// City street trees -> one small binary, grouped by city chunk.
import { createReadStream, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { toLocal, CHUNK } from '../src/geo.js';

const conifer = /spruce|pine|cedar|fir\b|fir,|hemlock|juniper|larch|yew|cypress|redwood/i;
const chunks = new Map(); let n = 0, bad = 0;
const rl = createInterface({ input: createReadStream('data/raw/trees/trees.csv') }); let head = true;
for await (const line of rl) {
  if (head) { head = false; continue; }
  const g = line.match(/\[\[?(-79\.\d+), (4\d\.\d+)/); if (!g) { bad++; continue; }
  const before = line.slice(0, line.lastIndexOf(',"{'));
  const f = before.split(','); const dbh = Math.min(150, Math.max(2, +f[f.length - 3] || 10));
  const [x, y] = toLocal(+g[1], +g[2]);
  const cx = Math.floor(x / CHUNK), cy = Math.floor(y / CHUNK), k = `${cx}_${cy}`;
  if (!chunks.has(k)) chunks.set(k, []);
  chunks.get(k).push([Math.round(((x - cx * CHUNK) / CHUNK) * 65535), Math.round(((y - cy * CHUNK) / CHUNK) * 65535), dbh, conifer.test(before) ? 1 : 0]); n++;
}
const buf = Buffer.alloc(n * 6); const index = {}; let i = 0;
for (const [k, list] of chunks) {
  index[k] = [i, list.length];
  for (const [x, y, d, c] of list) { const o = i++ * 6; buf.writeUInt16LE(x, o); buf.writeUInt16LE(y, o + 2); buf[o + 4] = d; buf[o + 5] = c; }
}
writeFileSync('public/data/trees.bin', buf); writeFileSync('public/data/trees.json', JSON.stringify(index));
console.log({ trees: n, skipped: bad, chunks: chunks.size });
