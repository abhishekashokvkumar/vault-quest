'use strict';

// v3: nothing hits through walls or closed gates (sword, bow, enemies).
const test = require('node:test');
const assert = require('node:assert/strict');
const { GameEngine } = require('../lib/game');
const { TILE, idx } = require('../lib/map');

function setup() {
  const g = new GameEngine();
  const p = g.joinPlayer(null).player;
  for (const e of g.enemies) e.alive = false; // only the test boss is in play
  g.runDebugAction({ action: 'giveGear', playerId: p.id, kind: 'sword', tier: 'netherite' });
  g.runDebugAction({ action: 'giveGear', playerId: p.id, kind: 'bow', tier: 'netherite' });
  const boss = g.enemies.find((e) => e.type === 'boss');
  boss.alive = true;
  return { g, p, boss };
}

function place(ent, x, y) {
  Object.assign(ent, { x, y, fromX: x, fromY: y, rx: x, ry: y, moveT: 1 });
  if ('homeX' in ent) Object.assign(ent, { homeX: x, homeY: y, windup: 0 });
}

const floor = (g, x, y) => g.isWalkable(x, y) && g.map.grid[idx(x, y)] !== TILE.START;
const solid = (g, x, y) => !g.isWalkable(x, y);

// Floor | 1-tile wall | floor, in a straight horizontal line
function findWallGap(g) {
  for (let y = 1; y < g.map.height - 1; y++) {
    for (let x = 1; x < g.map.width - 2; x++) {
      if (g.map.grid[idx(x + 1, y)] === TILE.WALL && floor(g, x, y) && floor(g, x + 2, y)) return { ax: x, bx: x + 2, y };
    }
  }
  throw new Error('no 1-tile wall found');
}

// Two diagonal floor tiles whose two corner tiles are both walls
function findCornerCut(g) {
  for (let y = 1; y < g.map.height - 1; y++) {
    for (let x = 1; x < g.map.width - 1; x++) {
      if (floor(g, x, y) && floor(g, x + 1, y + 1) && solid(g, x + 1, y) && solid(g, x, y + 1)) return { x, y };
    }
  }
  return null;
}

// Keep an enemy on its tile without touching its attack state
function pin(ent, x, y) {
  Object.assign(ent, { x, y, fromX: x, fromY: y, rx: x, ry: y, moveT: 1 });
}

function swing(g, p) {
  p.meleeCd = 0;
  g.playerAttack(p.id);
}

test('sword cannot hit a boss on the other side of a 1-tile wall', () => {
  const { g, p, boss } = setup();
  const gap = findWallGap(g);
  place(p, gap.ax, gap.y);
  p.facingX = 1; p.facingY = 0;
  place(boss, gap.bx, gap.y);
  swing(g, p);
  assert.equal(boss.hp, boss.maxHp, 'boss took sword damage through the wall');

  // Control: next to the boss, the same swing hits
  place(p, gap.bx + 1, gap.y); // the tile right of the boss, if it is floor
  if (!floor(g, p.x, p.y)) place(p, gap.bx, gap.y + (floor(g, gap.bx, gap.y + 1) ? 1 : -1));
  swing(g, p);
  assert.ok(boss.hp < boss.maxHp, 'control: adjacent swing should hit');
});

test('no corner-cutting between two walls (sword, bow, enemy)', () => {
  const { g, p, boss } = setup();
  let c = findCornerCut(g);
  if (!c) {
    // The v3 map has 2-wide paths, so build such a corner in the open area of this engine's grid
    const x = 12, y = 6;
    g.map.grid[idx(x + 1, y)] = TILE.WALL;
    g.map.grid[idx(x, y + 1)] = TILE.WALL;
    c = findCornerCut(g);
  }
  assert.ok(c);
  place(p, c.x, c.y);
  p.invulnTimer = 0;
  place(boss, c.x + 1, c.y + 1);
  assert.equal(g.canMeleeReach(c.x, c.y, c.x + 1, c.y + 1), false);
  swing(g, p);
  assert.equal(boss.hp, boss.maxHp, 'sword cut the corner');
  assert.equal(g._findBowTarget(p), null, 'bow saw through the corner');
  for (let i = 0; i < 60; i++) { g.tick(0.05); p.invulnTimer = 0; pin(boss, c.x + 1, c.y + 1); }
  assert.equal(p.hp, p.maxHp, 'enemy hit through the corner');
});

test('bow cannot target or shoot a boss behind a 1-tile wall', () => {
  const { g, p, boss } = setup();
  const gap = findWallGap(g);
  place(p, gap.ax, gap.y);
  place(boss, gap.bx, gap.y);
  assert.equal(g._findBowTarget(p), null, 'auto-aim picked a target behind a wall');
  g.playerBow(p.id);
  assert.equal(g.arrows.length, 0, 'an arrow was fired');
  assert.equal(p.bowCd, 0, 'no cooldown is spent without a target');
  for (let i = 0; i < 40; i++) g.tick(0.05);
  assert.equal(boss.hp, boss.maxHp);
});

test('an arrow in flight breaks on a wall instead of hitting through it', () => {
  const { g, p, boss } = setup();
  const gap = findWallGap(g);
  place(p, gap.ax, gap.y);
  // force an arrow towards the boss across the wall (as if the boss just stepped behind it)
  place(boss, gap.bx, gap.y);
  g.arrows.push({ id: 999, ownerId: p.id, targetId: boss.id, x: p.x + 0.3, y: p.y, dx: 1, dy: 0, ttl: 1.5, dmg: 4, color: '#fff' });
  for (let i = 0; i < 30; i++) { g.tick(0.05); pin(boss, gap.bx, gap.y); }
  assert.equal(g.arrows.length, 0);
  assert.equal(boss.hp, boss.maxHp, 'arrow hit through the wall');
});

test('closed gates block the bow; it works once the gate is open', () => {
  const { g, p, boss } = setup();
  const lock = g.map.lockTiles[0];
  place(p, lock.x - 1, lock.y);
  place(boss, lock.x + 1, lock.y);
  assert.equal(g._findBowTarget(p), null);
  swing(g, p);
  assert.equal(boss.hp, boss.maxHp);
  g.openLockGate();
  assert.equal(g._findBowTarget(p), boss);
});

test('a boss behind a 1-tile wall cannot hit the player', () => {
  const { g, p, boss } = setup();
  const gap = findWallGap(g);
  place(p, gap.ax, gap.y);
  p.invulnTimer = 0;
  place(boss, gap.bx, gap.y);
  boss.attackCd = 0;
  for (let i = 0; i < 120; i++) { // 6 s
    g.tick(0.05);
    p.invulnTimer = 0;
    pin(boss, gap.bx, gap.y); // keep it on the far side of the wall
  }
  assert.equal(p.hp, p.maxHp, 'player took damage through a wall');
  assert.equal(p.revivesLeft, 3);

  // Control: the boss does hit when it is really next to the player
  const side = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [p.x + dx, p.y + dy]).find(([x, y]) => floor(g, x, y));
  place(boss, side[0], side[1]);
  for (let i = 0; i < 60; i++) { g.tick(0.05); p.invulnTimer = 0; pin(boss, side[0], side[1]); }
  assert.ok(p.hp < p.maxHp || p.revivesLeft < 3, 'control: adjacent boss should hit');
});

test('line of sight: clear across open floor, blocked by a wall', () => {
  const { g } = setup();
  const gap = findWallGap(g);
  assert.equal(g._hasLineOfSight(gap.ax, gap.y, gap.bx, gap.y), false);
  assert.equal(g._hasLineOfSight(gap.ax, gap.y, gap.ax, gap.y), true);
});
