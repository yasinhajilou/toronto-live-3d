// Downloads the City of Toronto source data. `node scripts/fetch-data.js transit` fetches the schedule only.
import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, rmSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const API = 'https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/package_show?id=';
const JOBS = {
  transit: { id: 'merged-gtfs-ttc-routes-and-schedules', pick: (r) => r.format === 'ZIP', zip: 'data/raw/cg/g.zip', out: 'data/raw/cg/x' },
  buildings: { id: '3d-massing', pick: (r) => /^3DMassingMultipatch_\d{4}/.test(r.name), zip: 'data/raw/mp/m.zip', out: 'data/raw/mp/x' },
  trees: { id: 'street-tree-data', pick: (r) => r.name === 'Current Street Tree Data - 4326.csv', zip: 'data/raw/trees/trees.csv' },
};
const only = process.argv[2];
await Promise.all(Object.entries(JOBS).filter(([k]) => !only || k === only).map(async ([name, j]) => {
  const { result } = await (await fetch(API + j.id)).json();
  const r = result.resources.filter(j.pick).sort((a, b) => a.name.localeCompare(b.name)).pop(); if (!r) throw new Error(`No ${name} file found in ${j.id}`);
  mkdirSync(j.zip.slice(0, j.zip.lastIndexOf('/')), { recursive: true }); console.log(`${name}: ${r.name}`);
  const res = await fetch(r.url); if (!res.ok) throw new Error(`${name}: ${res.status}`); await pipeline(Readable.fromWeb(res.body), createWriteStream(j.zip));
  if (j.out) { if (existsSync(j.out)) rmSync(j.out, { recursive: true }); execFileSync('unzip', ['-oq', j.zip, '-d', j.out]); }
}));
