'use strict';

// VQ12: after the bandits the villagers say thanks, give diamond gear, and the match goes on to level 3.
const test = require('node:test');
const assert = require('node:assert/strict');
const cfg = require('../lib/config');
const { GameEngine } = require('../lib/game');

const tiers = (g, p) => { const e = g.getEquippedAndExtras(p).equipped; return [e.armour, e.sword, e.bow].map((i) => i && i.tier); };
function beatBandits(g, by) { for (const b of g.enemies.slice()) g._damageEnemy(b, 999, by); }

test('gifts: below diamond becomes diamond, diamond and netherite stay the very same piece, no clutter', () => {
  const g = new GameEngine();
  const [low, equal, above, bare] = Array.from({ length: 4 }, () => g.joinPlayer(null).player);
  g.enterGoldDefence();
  const set = (p, tier) => { p.items = ['armour', 'sword', 'bow'].map((kind) => ({ id: g.nextEntityId++, kind, tier })); };
  set(low, 'iron');
  low.items.push({ id: g.nextEntityId++, kind: 'sword', tier: 'copper' }); // an extra in the bag
  set(equal, 'diamond');
  set(above, 'netherite');
  above.items.pop(); // netherite armour and sword, but no bow
  bare.items = g._starterItems();
  const equalIds = equal.items.map((i) => i.id);
  const aboveIds = above.items.map((i) => i.id);

  beatBandits(g, low);
  assert.equal(g.status, 'playing', 'beating the bandits no longer ends the match');
  assert.deepEqual(tiers(g, low), ['diamond', 'diamond', 'diamond']);
  assert.equal(low.items.length, 3);
  assert.deepEqual(equal.items.map((i) => i.id), equalIds);
  assert.deepEqual(tiers(g, above), ['netherite', 'netherite', 'diamond']);
  assert.deepEqual(above.items.slice(0, 2).map((i) => i.id), aboveIds);
  assert.deepEqual(tiers(g, bare), ['diamond', 'diamond', 'diamond']);
  assert.equal(g.drops.length, 0);
});

test('villagers appear on free floor with a few words; then everybody goes on to level 3 with their gear', () => {
  const g = new GameEngine();
  const a = g.joinPlayer(null).player;
  const b = g.joinPlayer(null).player;
  g.enterGoldDefence();
  a.alive = false; // out of revives, still gets a gift and comes along
  a.hp = 0;
  // Somebody and a crate stand where two villagers would like to be
  Object.assign(b, { rx: g.map.goldPos.x, ry: g.map.goldPos.y - 3 });
  g.crates.push({ id: g.nextEntityId++, x: g.map.goldPos.x + 5, y: g.map.goldPos.y + 3, opened: false });
  beatBandits(g, b);

  const { thanks } = g.getTvSnapshot();
  assert.ok(thanks.villagers.length >= 3);
  for (const v of thanks.villagers) {
    assert.ok(g.isWalkable(v.x, v.y));
    assert.ok(Math.hypot(v.x - b.rx, v.y - b.ry) >= 1, 'not on top of a player');
    assert.ok(!g.crates.some((c) => c.x === v.x && c.y === v.y), 'not on a crate');
    assert.ok(v.text.length > 0 && v.text.length <= 30);
  }
  assert.equal(g.getPlayerHudSnapshot(b.id).thanks.countdownSec, cfg.VILLAGER_THANKS_SEC);

  const late = g.joinPlayer(null).player; // joins while the villagers are there
  assert.deepEqual(tiers(g, late), ['diamond', 'diamond', 'diamond']);

  for (let i = 0; i < cfg.VILLAGER_THANKS_SEC * 20 - 5; i++) g.tick(0.05);
  assert.equal(g.stage, 'gold_defence');
  for (let i = 0; i < 10; i++) g.tick(0.05);
  assert.equal(g.stage, 'laser_maze');
  assert.equal(g.getTvSnapshot().thanks, null);
  assert.equal(g.getMapInitPayload().stage, 'laser_maze');
  for (const p of [a, b, late]) {
    assert.ok(p.alive && p.hp === p.maxHp, `P${p.id} arrives healthy`);
    assert.deepEqual(tiers(g, p), ['diamond', 'diamond', 'diamond']);
  }
});

test('stolen gold still loses, and no villagers come', () => {
  const g = new GameEngine();
  g.joinPlayer(null);
  g.enterGoldDefence();
  g.goldHp = 0.01;
  Object.assign(g.enemies[0], { rx: g.map.goldPos.x, ry: g.map.goldPos.y });
  g.tick(0.05);
  assert.equal(g.lossReason, 'gold_stolen');
  assert.equal(g.thanks, null);
});
