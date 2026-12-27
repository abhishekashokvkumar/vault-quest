'use strict';

// VQ2 / 8 players / VQ1: slots, tokens, the drop grace and the TV reset.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cfg = require('../lib/config');
const { GameEngine } = require('../lib/game');
const { Leaderboard } = require('../lib/leaderboard');

test('8 player slots with distinct start tiles; the 9th join is full', () => {
  assert.equal(cfg.MAX_PLAYERS, 8);
  const g = new GameEngine();
  const ids = [];
  for (let i = 0; i < 8; i++) {
    const r = g.joinPlayer(null);
    assert.equal(r.ok, true);
    ids.push(r.player.id);
    assert.ok(g.isWalkable(r.player.x, r.player.y), `P${r.player.id} starts on floor`);
  }
  assert.deepEqual(ids, [1, 2, 3, 4, 5, 6, 7, 8]);
  const starts = new Set([...g.players.values()].map((p) => `${p.x},${p.y}`));
  assert.equal(starts.size, 8, 'every slot has its own start tile');
  assert.equal(g.joinPlayer(null).ok, false);
  assert.equal(g.getTvSnapshot().maxPlayers, 8);
});

test('an unknown or old token silently gets a fresh slot; a known one gets its slot back', () => {
  const g = new GameEngine();
  const a = g.joinPlayer('token-from-before-a-server-restart');
  assert.equal(a.ok, true);
  assert.equal(a.reconnected, false);
  assert.notEqual(a.player.token, 'token-from-before-a-server-restart');
  g.disconnectPlayer(a.player.id);
  const back = g.joinPlayer(a.player.token);
  assert.equal(back.reconnected, true);
  assert.equal(back.player.id, a.player.id);
});

test('a dropped player keeps the slot during the grace, then it is freed', () => {
  const g = new GameEngine();
  const a = g.joinPlayer(null);
  g.joinPlayer(null);
  g.disconnectPlayer(a.player.id);
  const t0 = g.players.get(a.player.id).lastSeen;
  assert.deepEqual(g.reclaimStaleSlots(t0 + cfg.DISCONNECT_GRACE_MS - 100), []);
  assert.ok(g.players.has(a.player.id));
  const snap = g.getTvSnapshot().players.find((p) => p.id === a.player.id);
  assert.equal(snap.connected, false);
  assert.ok(snap.graceSec > 0 && snap.graceSec <= cfg.DISCONNECT_GRACE_MS / 1000);
  assert.deepEqual(g.reclaimStaleSlots(t0 + cfg.DISCONNECT_GRACE_MS + 1), [a.player.id]);
  assert.equal(g.players.has(a.player.id), false);
  // coming back after the grace with the old token = a fresh slot (the lowest free one)
  const again = g.joinPlayer(a.player.token);
  assert.equal(again.reconnected, false);
  assert.equal(again.player.id, 1);
});

test('reset drops offline players, keeps connected ones fresh at the start; kickAll frees every slot', () => {
  const g = new GameEngine();
  const a = g.joinPlayer(null).player;
  const b = g.joinPlayer(null).player;
  const c = g.joinPlayer(null).player;
  g.disconnectPlayer(b.id);
  a.hp = 3; a.revivesLeft = 0; a.x += 1;
  g.teamKeys.boss = 2;
  const res = g.resetGame();
  assert.deepEqual(res.dropped, [b.id]);
  assert.deepEqual(res.kept, [a.id, c.id]);
  assert.equal(a.hp, cfg.PLAYER_MAX_HP);
  assert.equal(a.revivesLeft, cfg.PLAYER_MAX_REVIVES);
  assert.equal(g.teamKeys.boss, 0);
  assert.equal(g.status, 'playing');
  assert.ok(g.startedAt !== null, 'the run clock restarts with players in');
  const all = g.resetGame({ kickAll: true });
  assert.deepEqual(all.dropped.sort(), [a.id, c.id].sort());
  assert.equal(g.players.size, 0);
  assert.equal(g.startedAt, null, 'no players: the clock waits for the next join');
});

test('the leaderboard takes runs with up to 8 players and has tabs 1-8 + All', () => {
  const lb = new Leaderboard({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'vq-slots-')) });
  const slots = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, armour: 'diamond' }));
  const r = lb.add({ timeMs: 500000, players: 8, slots, date: new Date().toISOString() });
  assert.equal(r.record, true);
  const snap = lb.snapshot();
  assert.equal(snap.tabs['8'].length, 1);
  assert.equal(snap.tabs['8'][0].slots.length, 8);
  assert.throws(() => lb.add({ timeMs: 1, players: 9, slots: [] }));
});
