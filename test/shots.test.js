import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keepShot, shotName } from '../src/shots.js';

test('shotName: the local time of the capture, sortable', () => {
  assert.equal(shotName(new Date(2026, 11, 18, 16, 0, 47, 120)), '2026-12-18_16-00-47-120.png');
});

test('keepShot: copies the print and keeps only the newest ones', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'shots-'));
  const src = path.join(dir, 'screen.png');
  const shots = path.join(dir, 'shots');
  for (let s = 0; s < 4; s++) {
    writeFileSync(src, `print ${s}`);
    keepShot(src, shots, 3, new Date(2026, 11, 18, 16, 0, s));
  }
  assert.deepEqual(readdirSync(shots), ['2026-12-18_16-00-01-000.png', '2026-12-18_16-00-02-000.png', '2026-12-18_16-00-03-000.png']);
  assert.equal(readFileSync(path.join(shots, '2026-12-18_16-00-03-000.png'), 'utf8'), 'print 3');
});
