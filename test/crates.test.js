'use strict';

// v3: supply crates keep spawning every CRATE_SPAWN_SECONDS, capped at MAX_CRATES_ON_MAP.
const test = require('node:test');
const assert = require('node:assert/strict');
const cfg = require('../lib/config');
const { GameEngine } = require('../lib/game');
const { TILE, idx } = require('../lib/map');

function withConfig(over, fn) {
  const old = {};
  for (const k of Object.keys(over)) { old[k] = cfg[k]; cfg[k] = over[k]; }
  try { return fn(); } finally { Object.assign(cfg, old); }
}

const active = (g) => g.crates.filter((c) => !c.opened);

test('default spawn interval is 20 s with a cap of 20', () => {
  if (!process.env.CRATE_SPAWN_SECONDS) assert.equal(cfg.CRATE_SPAWN_SECONDS, 20);
  if (!process.env.MAX_CRATES_ON_MAP) assert.equal(cfg.MAX_CRATES_ON_MAP, 20);
});

test('no crates spawn before the run starts (lobby)', () => withConfig({ CRATE_SPAWN_SECONDS: 2 }, () => {
  const g = new GameEngine();
  const before = active(g).length;
  for (let i = 0; i < 200; i++) g.tick(0.05); // 10 s, nobody joined
  assert.equal(active(g).length, before);
  assert.equal(g.getTvSnapshot().runStarted, false);
}));

test('a crate spawns every CRATE_SPAWN_SECONDS on a free floor tile', () => withConfig({ CRATE_SPAWN_SECONDS: 2 }, () => {
  const g = new GameEngine();
  const p = g.joinPlayer(null).player;
  for (const e of g.enemies) e.alive = false; // keep the player safe
  const before = active(g).length;
  for (let i = 0; i < 39; i++) g.tick(0.05); // 1.95 s
  assert.equal(active(g).length, before, 'spawned too early');
  assert.ok(g.getTvSnapshot().nextCrateSec <= 1);
  g.tick(0.05); g.tick(0.05); // 2.05 s
  assert.equal(active(g).length, before + 2, '1 player: 2 crates per drop');
  for (let i = 0; i < 80; i++) g.tick(0.05); // +4 s -> 2 more drops
  assert.equal(active(g).length, before + 6);

  const fresh = g.crates.filter((c) => c.spawnedAt);
  const floors = new Set([TILE.FLOOR_MAZE, TILE.FLOOR_OPEN, TILE.FLOOR_BATTLE]);
  const seen = new Set();
  for (const c of fresh) {
    assert.ok(floors.has(g.map.grid[idx(c.x, c.y)]), `crate on a non-floor tile ${c.x},${c.y}`);
    assert.ok(!(c.x === p.x && c.y === p.y), 'crate on the player');
    assert.ok(!seen.has(`${c.x},${c.y}`), 'two crates on one tile');
    seen.add(`${c.x},${c.y}`);
  }
  // Before the Lock opens, new crates land in the maze (the part the team can reach)
  for (const c of fresh) assert.equal(g.map.grid[idx(c.x, c.y)], TILE.FLOOR_MAZE);
  assert.ok(g.effects.some((fx) => fx.type === 'spawn'), 'spawn pop effect');
}));

test('crates never spawn on an enemy', () => withConfig({ CRATE_SPAWN_SECONDS: 1, MAX_CRATES_ON_MAP: 500 }, () => {
  const g = new GameEngine();
  g.joinPlayer(null);
  for (let i = 0; i < 100; i++) {
    const c = g.spawnRandomCrate();
    assert.ok(c);
    assert.ok(!g.enemies.some((e) => e.alive && e.x === c.x && e.y === c.y));
  }
}));

test('MAX_CRATES_ON_MAP caps unopened crates', () => withConfig({ CRATE_SPAWN_SECONDS: 0.5, MAX_CRATES_ON_MAP: 14 }, () => {
  const g = new GameEngine();
  g.joinPlayer(null);
  for (const e of g.enemies) e.alive = false;
  for (let i = 0; i < 400; i++) g.tick(0.05); // 20 s = 40 spawn slots
  assert.equal(active(g).length, 14);
  const snap = g.getTvSnapshot();
  assert.equal(snap.cratesOnMap, 14);
  assert.equal(snap.maxCrates, 14);
}));

test('the timer restarts on a new run', () => withConfig({ CRATE_SPAWN_SECONDS: 3 }, () => {
  const g = new GameEngine();
  g.joinPlayer(null);
  for (let i = 0; i < 40; i++) g.tick(0.05);
  assert.ok(g.nextCrateIn < 1.1);
  g.resetWorld({ keepPlayers: true });
  assert.equal(g.nextCrateIn, 3);
}));

test('3 or more players get 3 crates per drop, 1-2 players get 2', () => withConfig({ CRATE_SPAWN_SECONDS: 2, MAX_CRATES_ON_MAP: 500 }, () => {
  for (const [n, per] of [[1, 2], [2, 2], [3, 3], [4, 3], [8, 3]]) {
    const g = new GameEngine();
    for (let i = 0; i < n; i++) g.joinPlayer(null);
    for (const e of g.enemies) e.alive = false;
    assert.equal(g.cratesPerSpawn(), per);
    const before = active(g).length;
    for (let i = 0; i < 41; i++) g.tick(0.05); // one drop
    assert.equal(active(g).length, before + per, `${n} players`);
  }
}));
