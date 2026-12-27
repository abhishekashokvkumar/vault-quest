'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Leaderboard } = require('../lib/leaderboard');
const { resetLeaderboard } = require('../scripts/reset-leaderboard');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vq-reset-'));
const backups = (dir) => fs.readdirSync(dir).filter((f) => f.startsWith('leaderboard-backup-')).sort();

test('the old leaderboard moves to a dated backup, unchanged, and an empty one starts', () => {
  const dir = tmp();
  new Leaderboard({ dir }).add({ timeMs: 200000, players: 2, slots: [], date: '2026-12-20T10:00:00Z' });
  const old = fs.readFileSync(path.join(dir, 'leaderboard.json'), 'utf8');
  const now = new Date('2026-12-24T19:30:00Z');

  const { backup } = resetLeaderboard(dir, now);
  assert.equal(path.basename(backup), 'leaderboard-backup-2026-12-24_19-30-00.json');
  assert.equal(fs.readFileSync(backup, 'utf8'), old);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'leaderboard.json'), 'utf8')).entries, []);
  assert.equal(new Leaderboard({ dir }).top('all').length, 0);

  // A second reset in the same second must not overwrite the first backup
  new Leaderboard({ dir }).add({ timeMs: 300000, players: 1, slots: [], date: '2026-12-24T19:31:00Z' });
  resetLeaderboard(dir, now);
  assert.equal(backups(dir).length, 2);
  assert.equal(fs.readFileSync(backup, 'utf8'), old);
});

test('the script itself works on the folder it is given, also when there is nothing yet', () => {
  const dir = path.join(tmp(), 'new');
  const run = () => execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'reset-leaderboard.js'), dir], { encoding: 'utf8' });
  assert.match(run(), /no old results/);
  assert.equal(new Leaderboard({ dir }).top('all').length, 0);
  assert.equal(backups(dir).length, 0);
  assert.match(run(), /Old results moved to/);
  assert.equal(backups(dir).length, 1);
});
