'use strict';

// VQ13: level 3. Lasers block and hurt, quests switch off the right one, nobody gets locked in or out,
// three bosses one after another, then the win.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cfg = require('../lib/config');
const { GameEngine } = require('../lib/game');
const { Leaderboard } = require('../lib/leaderboard');
const { buildLaserMap, validateLaserMap, floodFrom, idx } = require('../lib/map');

function start(players = 1, opts) {
  const g = new GameEngine(opts);
  const ps = Array.from({ length: players }, () => g.joinPlayer(null).player);
  g.runDebugAction({ action: 'enterLaserMaze' });
  g.nextCrateIn = 1e9;
  return { g, ps };
}
const put = (p, x, y) => { p.rx = p.x = x; p.ry = p.y = y; p.invulnTimer = 0; };
const run = (g, sec) => { for (let i = 0; i < Math.round(sec * 20); i++) g.tick(0.05); };
const lasersOn = (g) => g.getTvSnapshot().laserMaze.lasers.map((l) => l.on);
const zonesOpen = (g) => floodFrom(g.map.grid, g.map.startPos, { lasersOff: g.maze.lasersOff });

test('the map: zones open one by one, every floor tile is reachable, corridors are 2 wide', () => {
  const r = validateLaserMap();
  assert.equal(r.lasers, 3);
  assert.deepEqual(r.guards, [4, 0, 3, 0]);
  assert.deepEqual(r.levers, [0, 3, 2, 0]);
  // Some levers are far apart, so that a team can split up
  const far = buildLaserMap().zones.some(({ levers }) => levers.some((a) => levers.some((b) => Math.hypot(a.x - b.x, a.y - b.y) >= 20)));
  assert.ok(far);
});

test('a laser that is on blocks players, arrows and sight, and hurts whoever touches it', () => {
  const { g, ps: [p] } = start();
  g.enemies = [];
  g._checkQuests = () => {}; // keep laser 1 on although the guards are gone
  const [a, b] = g.map.lasers[0].tiles;
  assert.equal(g.isWalkable(a.x, a.y), false);
  assert.equal(g._hasLineOfSight(a.x - 2, a.y, a.x + 2, a.y), false);

  put(p, a.x - 2, (a.y + b.y) / 2);
  g.setPlayerInput(p.id, 1, 0, 1);
  let touches = 0, hp = p.hp;
  for (let i = 0; i < 60; i++) {
    g.tick(0.05);
    assert.ok(p.rx < a.x - 0.5, `went through at ${p.rx}`);
    if (p.hp < hp) { touches++; assert.equal(+(hp - p.hp).toFixed(2), cfg.LASER_DAMAGE); hp = p.hp; }
  }
  assert.ok(touches >= 2 && touches <= 4, `burns again and again, but not every tick: ${touches}`);
});

test('a laser that is off is plain floor: walk through, no damage', () => {
  const { g, ps: [p] } = start();
  g.runDebugAction({ action: 'finishQuest' });
  g.enemies = [];
  const [a, b] = g.map.lasers[0].tiles;
  put(p, a.x - 2, (a.y + b.y) / 2);
  g.setPlayerInput(p.id, 1, 0, 1);
  run(g, 0.75);
  assert.ok(p.rx > a.x + 0.5, `should be through, is at ${p.rx}`);
  assert.equal(p.hp, p.maxHp);
});

test('each quest switches off its own laser, and only when it is complete', () => {
  const { g, ps: [p] } = start();
  assert.deepEqual(lasersOn(g), [true, true, true]);
  assert.match(g.getObjectiveText(), /Laser 1: defeat 4 guards/);

  const guards = (q) => g.enemies.filter((e) => e.alive && e.quest === q);
  guards(0).slice(1).forEach((e) => g._damageEnemy(e, 999, p));
  assert.match(g.getObjectiveText(), /Laser 1: defeat 1 guard /);
  assert.deepEqual(lasersOn(g), [true, true, true]);
  guards(0).forEach((e) => g._damageEnemy(e, 999, p));
  assert.deepEqual(lasersOn(g), [false, true, true]);

  // Levers work by walking up to them
  const pull = (q, n) => g.maze.levers.filter((l) => l.quest === q && !l.on).slice(0, n).forEach((l) => { put(p, l.x, l.y); g.tick(0.05); });
  pull(1, 2);
  assert.match(g.getObjectiveText(), /Laser 2: pull 1 lever /);
  assert.deepEqual(lasersOn(g), [false, true, true]);
  pull(1, 1);
  assert.deepEqual(lasersOn(g), [false, false, true]);

  pull(2, 2);
  assert.deepEqual(lasersOn(g), [false, false, true], 'the guards of quest 3 still stand');
  guards(2).forEach((e) => g._damageEnemy(e, 999, p));
  assert.deepEqual(lasersOn(g), [false, false, false]);
});

test('a lever cannot be pulled through a wall', () => {
  const { g, ps: [p] } = start();
  g.enemies = [];
  g._checkQuests = () => {};
  const l = g.maze.levers.find((x) => x.x === 14 && x.y === 13);
  put(p, 12.6, 13); // other side of the wall, in the guard hall
  l.x = 13.5;       // even a lever within reach
  assert.ok(Math.hypot(l.x - p.rx, l.y - p.ry) <= cfg.LEVER_REACH);
  g.tick(0.05);
  assert.equal(l.on, false);
});

test('nobody is locked in or out: at every step a revive, a late join and a reconnect land in the open part', () => {
  for (let done = 0; done <= 3; done++) {
    const { g, ps } = start(7);
    for (let i = 0; i < done; i++) g.runDebugAction({ action: 'finishQuest' });
    g.enemies = [];
    const open = zonesOpen(g);
    const isOpen = (p) => open[idx(Math.round(p.rx), Math.round(p.ry))] === 1 && g.isWalkable(p.rx, p.ry);

    for (const p of ps) {
      const stay = { x: p.rx, y: p.ry };
      g.disconnectPlayer(p.id);
      const back = g.joinPlayer(p.token);
      assert.ok(back.reconnected);
      assert.deepEqual({ x: p.rx, y: p.ry }, stay, 'a reconnect keeps the place');
      assert.ok(isOpen(p));
      p.invulnTimer = 0;
      g._damagePlayer(p, 999);
      assert.ok(p.alive && isOpen(p), `step ${done}: P${p.id} revived at ${p.rx},${p.ry}`);
      assert.equal(g.getEquippedAndExtras(p).equipped.sword.tier, 'iron', 'not back with bare hands');
    }
    const late = g.joinPlayer(null).player;
    assert.ok(isOpen(late), `step ${done}: late join at ${late.rx},${late.ry}`);

    // The next thing to do is reachable from there
    const zone = g._mazeZone();
    const goals = zone < 3 ? [...g.map.zones[zone].guards, ...g.map.zones[zone].levers] : [g.map.bossPos];
    for (const t of goals) assert.equal(open[idx(t.x, t.y)], 1);
  }
});

test('three bosses with three looks come one after another; the last one down wins and records the whole match', () => {
  const lb = new Leaderboard({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'vq-l3-')) });
  const { g, ps: [p] } = start(1, { onWin: (r) => lb.add(r) });
  g.startedAt = Date.now() - 600000; // the match began with level 1, ten minutes ago
  p.invulnTimer = 1e9;
  const bosses = () => g.enemies.filter((e) => e.alive && cfg.LASER_BOSSES.includes(e.type));
  run(g, 10);
  assert.equal(bosses().length, 0, 'no boss before the last laser is off');
  for (let i = 0; i < 3; i++) g.runDebugAction({ action: 'finishQuest' });

  const seen = [];
  for (let i = 0; i < 3; i++) {
    assert.equal(bosses().length, 0);
    assert.match(g.getObjectiveText(), new RegExp(`Boss ${i + 1} of 3 comes in`));
    run(g, cfg.LASER_BOSS_PAUSE_SEC + 0.1);
    assert.equal(bosses().length, 1, 'exactly one boss at a time');
    const snap = g.getTvSnapshot().laserMaze;
    assert.equal(snap.boss.number, i + 1);
    assert.equal(snap.bossesBeaten, i);
    seen.push(bosses()[0].type);
    run(g, 3);
    assert.equal(bosses().length, 1);
    assert.equal(g.status, 'playing');
    g._damageEnemy(bosses()[0], 99999, p);
  }
  assert.equal(new Set(seen).size, 3);
  assert.equal(g.status, 'won');
  assert.equal(lb.top('1').length, 1);
  assert.ok(g.lastRun.timeMs >= 600000, 'the time counts from the first level');
});

test('a reset during level 3 starts again at the first level', () => {
  const { g } = start(2);
  g.resetGame();
  assert.equal(g.stage, 'dungeon');
  assert.equal(g.maze, null);
  for (const p of g.players.values()) assert.ok(g.isWalkable(p.rx, p.ry));
});

test('debug scenes: beatBoss brings the next boss, freeze stops the game until it is lifted or reset', () => {
  const { g, ps: [p] } = start();
  assert.equal(g.runDebugAction({ action: 'beatBoss' }).ok, false);
  for (let i = 0; i < 3; i++) g.runDebugAction({ action: 'finishQuest' });
  run(g, cfg.LASER_BOSS_PAUSE_SEC + 0.1);
  assert.equal(g.runDebugAction({ action: 'beatBoss' }).beaten, cfg.LASER_BOSSES[0]);
  g.runDebugAction({ action: 'freeze' });
  g.setPlayerInput(p.id, 1, 0);
  const at = [p.rx, p.ry];
  run(g, cfg.LASER_BOSS_PAUSE_SEC + 1);
  assert.deepEqual([p.rx, p.ry], at);
  assert.equal(g.maze.bossIndex, 0);
  g.runDebugAction({ action: 'freeze', on: false });
  run(g, cfg.LASER_BOSS_PAUSE_SEC + 0.1);
  assert.equal(g.maze.bossIndex, 1);
  g.runDebugAction({ action: 'freeze' });
  g.resetGame();
  assert.equal(g.frozen, false);
});
