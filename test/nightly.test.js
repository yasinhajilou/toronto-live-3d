import test from 'node:test';
import assert from 'node:assert/strict';
import { better, split } from '../scripts/nightly.js';
const names = (n) => Array.from({ length: n }, (_, i) => `${new Date(Date.UTC(2027, 0, 4, i)).toISOString().slice(0, 13)}Z-schedule-x.jsonl.gz`);
test('it is never tested on hours it learned from', () => { for (const n of [6, 24, 200]) { const { test: t, train } = split(names(n)); assert.ok(t.length >= 1 && train.length >= 4 && train.length <= 36); assert.ok(t.every((f) => f && !train.includes(f))); assert.equal(new Set(t).size, t.length); } });
test('with weeks of recordings it learns from different hours of the week', () => { const { train } = split(names(500)); assert.equal(new Set(train.map((f) => (Date.parse(`${f.slice(0, 13)}:00Z`) / 3.6e6) % 168)).size, 36); });
test('only a real improvement replaces what is in use', () => { const now = { mean: 100, median: 70 }; assert.ok(better({ mean: 97, median: 69 }, now)); assert.ok(!better({ mean: 99.9, median: 70 }, now)); assert.ok(!better({ mean: 97, median: 72 }, now)); });
