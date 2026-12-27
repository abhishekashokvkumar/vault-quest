'use strict';

// v3: leaderboard of fastest wins (persisted JSON, tabs 1/2/3/4/All, top 10, "New record!").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Leaderboard } = require('../lib/leaderboard');
const { GameEngine } = require('../lib/game');

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vq-lb-'));
const run = (players, sec) => ({
  timeMs: sec * 1000,
  players,
  slots: Array.from({ length: players }, (_, i) => ({ id: i + 1, armour: 'iron' })),
  date: new Date().toISOString(),
});

test('filters 1/2/3/4/All, top 10 by least time', () => {
  const lb = new Leaderboard({ dir: tmpDir() });
  for (let n = 1; n <= 4; n++) for (let k = 0; k < 13; k++) lb.add(run(n, 100 * n + k * 7));
  const snap = lb.snapshot();
  assert.deepEqual(snap.categories, ['1', '2', '3', '4', '5', '6', '7', '8', 'all']);
  for (let n = 1; n <= 4; n++) {
    const tab = snap.tabs[String(n)];
    assert.equal(tab.length, 10);
    assert.ok(tab.every((e) => e.players === n));
    assert.equal(tab[0].timeMs, 100 * n * 1000);
    assert.deepEqual(tab.map((e) => e.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (let i = 1; i < tab.length; i++) assert.ok(tab[i - 1].timeMs <= tab[i].timeMs);
  }
  const all = snap.tabs.all;
  assert.equal(all.length, 10);
  assert.equal(all[0].players, 1);
  for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].timeMs <= all[i].timeMs);
});

test('new record flag is per player count', () => {
  const lb = new Leaderboard({ dir: tmpDir() });
  assert.equal(lb.add(run(2, 500)).record, true);
  assert.equal(lb.add(run(2, 600)).record, false);
  const r = lb.add(run(2, 400));
  assert.equal(r.record, true);
  assert.equal(r.rank, 1);
  const solo = lb.add(run(1, 900)); // first 1-player run: a record in its category, not overall
  assert.equal(solo.record, true);
  assert.equal(solo.recordAll, false);
});

test('persists across a restart (atomic file, no temp files left)', () => {
  const dir = tmpDir();
  const a = new Leaderboard({ dir });
  a.add(run(3, 321));
  a.add(run(1, 123));
  const files = fs.readdirSync(dir);
  assert.deepEqual(files, ['leaderboard.json']);
  const b = new Leaderboard({ dir }); // "restart"
  assert.equal(b.entries.length, 2);
  assert.equal(b.top('3')[0].timeMs, 321000);
  assert.equal(b.top('all')[0].timeMs, 123000);
});

test('a broken file is moved aside and the board starts empty', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'leaderboard.json'), '{not json');
  const lb = new Leaderboard({ dir });
  assert.equal(lb.entries.length, 0);
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('leaderboard.json.bad-')));
});

test('reset empties the board', () => {
  const dir = tmpDir();
  const lb = new Leaderboard({ dir });
  lb.add(run(1, 10));
  lb.reset();
  assert.equal(new Leaderboard({ dir }).entries.length, 0);
});

test('a win records time from game start, players and armour', () => {
  const lb = new Leaderboard({ dir: tmpDir() });
  const g = new GameEngine({ onWin: (r) => lb.add(r) });
  const p1 = g.joinPlayer(null).player;
  g.joinPlayer(null);
  g.runDebugAction({ action: 'giveGear', playerId: p1.id, kind: 'armour', tier: 'diamond' });
  g.startedAt = Date.now() - 754000; // 12:34 into the run
  g.runDebugAction({ action: 'openVault' });
  assert.equal(g.status, 'playing'); // v4: vault spawns portal to Gold Defence
  g.runDebugAction({ action: 'winMatch' });
  assert.equal(g.status, 'won');
  const e = lb.top('2')[0];
  assert.ok(e && Math.abs(e.timeMs - 754000) < 2000);
  assert.equal(e.players, 2);
  assert.deepEqual(e.slots, [{ id: 1, armour: 'diamond' }, { id: 2, armour: 'wooden' }]);
  assert.equal(g.lastRun.record, true);
  assert.equal(g.lastRun.entryId, e.id);
});
