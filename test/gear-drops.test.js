'use strict';

// VQ11: better gear drops the old piece at once; others can take it; nobody is downgraded; no pick-up loop.
const test = require('node:test');
const assert = require('node:assert/strict');
const { GameEngine } = require('../lib/game');
const { floodFrom, idx } = require('../lib/map');

const give = (g, p, kind, tier) => g.runDebugAction({ action: 'giveGear', playerId: p.id, kind, tier });
const worn = (g, p) => { const e = g.getEquippedAndExtras(p).equipped; return Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v && v.tier])); };
const put = (p, x, y) => { p.rx = p.x = x; p.ry = p.y = y; };
const floor = (g) => g.drops.filter((d) => d.kind === 'item').map((d) => `${d.item.tier} ${d.item.kind}`).sort();

function setup(players = 2) {
  const g = new GameEngine();
  const ps = Array.from({ length: players }, () => g.joinPlayer(null).player);
  g.enemies = [];
  g.crates = [];
  g.nextCrateIn = 1e9;
  ps.forEach((p, i) => put(p, 42 + (i % 4), 22 + 2 * Math.floor(i / 4)));
  return { g, ps };
}

for (const kind of ['armour', 'sword', 'bow']) {
  test(`better ${kind}: the old one lies beside the player at once and somebody else can take it`, () => {
    const { g, ps: [a, b] } = setup();
    put(a, 30, 22); // far from b
    give(g, a, kind, 'diamond');
    assert.deepEqual(floor(g), []);
    give(g, a, kind, 'netherite');
    assert.equal(worn(g, a)[kind], 'netherite');
    assert.deepEqual(floor(g), [`diamond ${kind}`]);
    assert.ok(!a.items.some((it) => it.kind === kind && it.tier === 'diamond'), 'no longer in the bag');

    const d = g.drops[0];
    const dist = Math.hypot(d.x - a.rx, d.y - a.ry);
    assert.ok(dist > 0.5 && dist <= 1.5, `lands next to the player, got ${dist}`);
    assert.ok(g.isWalkable(d.x, d.y));

    // It stays until somebody takes it, and the owner does not take it back
    put(a, d.x, d.y);
    for (let i = 0; i < 200; i++) g.tick(0.05);
    assert.deepEqual(floor(g), [`diamond ${kind}`]);

    put(a, 42, 22);
    put(b, d.x, d.y);
    g.tick(0.05);
    assert.equal(worn(g, b)[kind], 'diamond');
    assert.deepEqual(floor(g), []);
  });
}

test('nobody picks up an equal or worse piece from the floor', () => {
  const { g, ps: [a, b] } = setup();
  give(g, a, 'sword', 'iron');
  give(g, a, 'sword', 'diamond');
  give(g, b, 'sword', 'iron');
  put(a, 42, 24);
  put(b, g.drops[0].x, g.drops[0].y);
  g.tick(0.05);
  assert.equal(worn(g, b).sword, 'iron');
  assert.deepEqual(floor(g), ['iron sword']);
});

test('eight players on one heap of gear: it settles, nothing is lost and nothing goes round in circles', () => {
  const { g, ps } = setup(8);
  for (const p of ps) put(p, 42, 22);
  const before = [];
  for (const kind of ['armour', 'sword', 'bow']) {
    for (const tier of ['copper', 'iron', 'diamond', 'netherite', 'iron', 'copper']) {
      g.drops.push({ id: g.nextEntityId++, x: 42, y: 22, kind: 'item', item: { id: g.nextEntityId++, kind, tier }, ignorePlayerId: null, ignoreTimer: 0 });
      before.push(`${tier} ${kind}`);
    }
  }
  const all = () => [...floor(g), ...ps.flatMap((p) => p.items.filter((it) => !(it.kind === 'armour' && it.tier === 'wooden')).map((it) => `${it.tier} ${it.kind}`))].sort();
  for (let i = 0; i < 100; i++) g.tick(0.05);
  assert.deepEqual(all(), before.sort());
  const settled = JSON.stringify([ps.map((p) => worn(g, p)), floor(g)]);
  for (let i = 0; i < 200; i++) g.tick(0.05);
  assert.equal(JSON.stringify([ps.map((p) => worn(g, p)), floor(g)]), settled);
});

test('the wooden armour everybody has does not litter the floor, a wooden sword does drop', () => {
  const { g, ps: [a] } = setup();
  give(g, a, 'armour', 'copper');
  assert.deepEqual(floor(g), []);
  assert.deepEqual(a.items.map((it) => it.tier), ['copper']);
  give(g, a, 'sword', 'wooden');
  give(g, a, 'sword', 'copper');
  assert.deepEqual(floor(g), ['wooden sword']);
});

test('a crate upgrade drops the old piece too; a worse crate find goes to the bag as before', () => {
  const { g, ps: [a] } = setup();
  const crate = (kind, tier) => {
    g._rollCrateLoot = () => ({ id: g.nextEntityId++, category: 'gear', kind, tier });
    g._openCrate(a, { id: g.nextEntityId++, x: 42, y: 22 });
  };
  crate('sword', 'iron');
  crate('sword', 'diamond');
  assert.deepEqual(floor(g), ['iron sword']);
  crate('sword', 'copper');
  assert.equal(worn(g, a).sword, 'diamond');
  assert.deepEqual(g.getEquippedAndExtras(a).extras.map((it) => it.tier), ['copper']);
});

test('wherever a player stands, on every map, the old piece lands on a free tile they can walk to', () => {
  for (const stage of ['dungeon', 'gold_defence', 'laser_maze']) {
    const { g, ps: [a] } = setup();
    if (stage !== 'dungeon') g.enterStage(stage);
    g.enemies = [];
    for (let y = 0; y < g.map.height; y++) {
      for (let x = 0; x < g.map.width; x++) {
        if (!g.isWalkable(x, y)) continue;
        put(a, x, y);
        g.drops = [];
        a.items = [];
        give(g, a, 'bow', 'iron');
        give(g, a, 'bow', 'diamond');
        const d = g.drops[0];
        const reach = floodFrom(g.map.grid, { x, y }, { lasersOff: g.maze && g.maze.lasersOff });
        assert.ok(reach[idx(d.x, d.y)] && g.isWalkable(d.x, d.y), `${stage} ${x},${y} -> ${d.x},${d.y}`);
        assert.ok(Math.hypot(d.x - x, d.y - y) <= 2.3, `${stage} ${x},${y} -> ${d.x},${d.y} is too far`);
      }
    }
  }
});
