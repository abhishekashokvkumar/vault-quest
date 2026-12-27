'use strict';

// VQ7: Free movement incl. 45° diagonals (normalised speed), wall sliding, no corner snagging.
const test = require('node:test');
const assert = require('node:assert/strict');
const cfg = require('../lib/config');
const { GameEngine } = require('../lib/game');
const { TILE, idx } = require('../lib/map');

function openSetup() {
  const g = new GameEngine();
  const p = g.joinPlayer(null).player;
  for (const e of g.enemies) e.alive = false;
  g.openLockGate();
  // Ensure a clean 7x7 open floor patch around (12, 6) for pure speed tests
  for (let y = 3; y <= 9; y++) {
    for (let x = 9; x <= 18; x++) g.map.grid[idx(x, y)] = TILE.FLOOR_OPEN;
  }
  p.rx = 12; p.ry = 5; p.x = 12; p.y = 5;
  return { g, p };
}

test('diagonal 45-degree movement has the exact same speed as cardinal movement (normalised)', () => {
  const { g, p } = openSetup();
  // 1. Cardinal East for 0.5 s
  const x0 = p.rx, y0 = p.ry;
  g.setPlayerDir(p.id, 'right', 1);
  for (let i = 0; i < 10; i++) g.tick(0.05);
  const cardinalDist = Math.hypot(p.rx - x0, p.ry - y0);

  // 2. Diagonal South-East (8-way D-pad) for 0.5 s
  p.rx = 12; p.ry = 5; p.x = 12; p.y = 5;
  g.setPlayerDir(p.id, 'down-right', 2);
  for (let i = 0; i < 10; i++) g.tick(0.05);
  const diagDist = Math.hypot(p.rx - 12, p.ry - 5);

  // 3. Unnormalised analog input (3, 3) -> server must normalise to unit vector!
  p.rx = 12; p.ry = 5; p.x = 12; p.y = 5;
  g.setPlayerInput(p.id, 3, 3, 3);
  for (let i = 0; i < 10; i++) g.tick(0.05);
  const analogDist = Math.hypot(p.rx - 12, p.ry - 5);

  const expected = cfg.PLAYER_SPEED_TILES_PER_SEC * 0.5;
  assert.ok(Math.abs(cardinalDist - expected) < 0.02, `cardinal ${cardinalDist} vs ${expected}`);
  assert.ok(Math.abs(diagDist - expected) < 0.02, `diag ${diagDist} vs ${expected}`);
  assert.ok(Math.abs(analogDist - expected) < 0.02, `analog ${analogDist} vs ${expected}`);
  // Check both x and y advanced equally for 45 deg
  assert.ok(Math.abs((p.rx - 12) - (p.ry - 5)) < 0.01);
});

test('pushing diagonally into a wall slides smoothly along the wall without stopping', () => {
  const { g, p } = openSetup();
  // Top border wall is row y = 0 (covers gy in [0, 1], so wall bottom edge is at y = 0.5 in entity space).
  // Place player just below row 0 at (12, 1.0) and push NE (up-right).
  p.rx = 12; p.ry = 1.0; p.x = 12; p.y = 1.0;
  g.setPlayerDir(p.id, 'up-right', 1);
  for (let i = 0; i < 20; i++) g.tick(0.05); // 1.0 s

  // Must slide East along the wall: dx = cos(45°) * 4.0 * 1.0 ≈ 2.828 tiles!
  const slidX = p.rx - 12;
  const expectedSlide = Math.SQRT1_2 * cfg.PLAYER_SPEED_TILES_PER_SEC * 1.0;
  assert.ok(Math.abs(slidX - expectedSlide) < 0.08, `slidX=${slidX}, expected ~${expectedSlide}`);
  // Must stay strictly outside the top wall (y >= 0.5 + PLAYER_RADIUS = 0.84)
  assert.ok(p.ry >= 0.5 + cfg.PLAYER_RADIUS - 0.01, `penetrated wall: ry=${p.ry}`);
});

test('walking straight parallel while hugging a multi-tile wall never snags on tile seams', () => {
  const { g, p } = openSetup();
  // Hug top border wall closely at (10, 0.84) and walk straight East for 1.5 s (6 tiles)
  const minY = 0.5 + cfg.PLAYER_RADIUS;
  p.rx = 10; p.ry = minY; p.x = 10; p.y = minY;
  g.setPlayerDir(p.id, 'right', 1);
  for (let i = 0; i < 30; i++) g.tick(0.05);
  const expected = 10 + cfg.PLAYER_SPEED_TILES_PER_SEC * 1.5;
  assert.ok(Math.abs(p.rx - expected) < 0.05, `snagged along wall: rx=${p.rx} vs ${expected}`);
});

test('cannot squeeze diagonally through a corner pinch between two touching walls', () => {
  const { g, p } = openSetup();
  // Create a 2-wall diagonal pinch: (14, 5) and (13, 6) are walls; (13, 5) and (14, 6) are floor
  g.map.grid[idx(14, 5)] = TILE.WALL;
  g.map.grid[idx(13, 6)] = TILE.WALL;
  p.rx = 13; p.ry = 5; p.x = 13; p.y = 5;
  g.setPlayerDir(p.id, 'down-right', 1);
  for (let i = 0; i < 40; i++) g.tick(0.05);
  assert.ok(p.rx < 13.5 && p.ry < 5.5, `squeezed through corner pinch to (${p.rx}, ${p.ry})`);
});
