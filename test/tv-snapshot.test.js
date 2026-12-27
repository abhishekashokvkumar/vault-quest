'use strict';

// VQ4: the TV draws every snapshot. A long, chaotic 8-player run (moves, attacks, bows, drops, deaths,
// gear, keys, gates, a win, resets, drops and rejoins, crates every 0.5 s) must never produce a snapshot
// the TV can't draw: no NaN/undefined positions, unknown tiers, bad effect progress or empty health.
const test = require('node:test');
const assert = require('node:assert/strict');
const cfg = require('../lib/config');
const { GameEngine } = require('../lib/game');

function withConfig(over, fn) {
  const old = {};
  for (const k of Object.keys(over)) { old[k] = cfg[k]; cfg[k] = over[k]; }
  try { return fn(); } finally { Object.assign(cfg, old); }
}

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const tierOk = (t) => t === null || t === undefined || Boolean(cfg.TIER_META[t]);

function checkSnapshot(s, where) {
  const ctx = (m) => `${where}: ${m}`;
  assert.equal(s.type, 'state');
  for (const p of s.players) {
    for (const k of ['id', 'x', 'y', 'rx', 'ry', 'hp', 'maxHp', 'revivesLeft', 'facingX', 'facingY']) assert.ok(finite(p[k]), ctx(`player ${p.id} ${k}=${p[k]}`));
    assert.ok(p.maxHp > 0, ctx('maxHp > 0'));
    assert.ok(cfg.TIER_META[p.armour], ctx(`player armour ${p.armour}`));
    assert.ok(typeof p.color === 'string' && typeof p.accent === 'string', ctx('player colours'));
    assert.ok(tierOk(p.equipped.sword) && tierOk(p.equipped.bow) && tierOk(p.equipped.armour), ctx('equipped tiers'));
    assert.ok(p.stats && finite(p.stats.kills), ctx('stats'));
    assert.ok(p.consumables && finite(p.consumables.medkit) && finite(p.consumables.speed) && finite(p.consumables.strength), ctx('consumables'));
    assert.ok(p.buffs && finite(p.buffs.speedSec) && finite(p.buffs.strengthSec), ctx('buffs'));
    if (!p.connected) assert.ok(finite(p.graceSec), ctx('graceSec'));
  }
  if (s.portal) {
    assert.ok(finite(s.portal.x) && finite(s.portal.y), ctx('portal pos'));
  }
  if (s.goldDefence) {
    assert.ok(finite(s.goldDefence.goldHp) && finite(s.goldDefence.goldPct) && finite(s.goldDefence.banditsAlive), ctx('goldDefence'));
  }
  if (s.thanks) {
    assert.ok(finite(s.thanks.countdownSec), ctx('thanks'));
    for (const v of s.thanks.villagers) assert.ok(finite(v.x) && finite(v.y) && v.text, ctx('villager'));
  }
  if (s.laserMaze) {
    for (const l of s.laserMaze.lasers) assert.ok(typeof l.on === 'boolean' && finite(l.guardsLeft) && finite(l.leversLeft), ctx('laser'));
    for (const l of s.laserMaze.levers) assert.ok(finite(l.x) && finite(l.y), ctx('lever'));
    if (s.laserMaze.boss) assert.ok(s.laserMaze.boss.name && s.laserMaze.boss.hp > 0, ctx('boss'));
  }
  for (const e of s.enemies) {
    for (const k of ['x', 'y', 'rx', 'ry', 'hp', 'maxHp', 'windup']) assert.ok(finite(e[k]), ctx(`enemy ${e.id} ${k}=${e[k]}`));
    assert.ok(e.maxHp > 0 && e.windup >= 0 && e.windup <= 1, ctx('enemy hp/windup'));
  }
  for (const c of s.crates) assert.ok(finite(c.x) && finite(c.y), ctx('crate pos'));
  for (const d of s.drops) {
    assert.ok(finite(d.x) && finite(d.y), ctx('drop pos'));
    if (d.kind === 'key') assert.ok(['boss', 'iron', 'diamond'].includes(d.keyType), ctx(`key ${d.keyType}`));
    else assert.ok(cfg.TIER_META[d.tier] && ['sword', 'armour', 'bow'].includes(d.itemKind), ctx(`item ${d.itemKind}/${d.tier}`));
  }
  for (const a of s.arrows) for (const k of ['x', 'y', 'dx', 'dy']) assert.ok(finite(a[k]), ctx(`arrow ${k}`));
  for (const fx of s.effects) {
    assert.ok(finite(fx.x) && finite(fx.y), ctx(`effect ${fx.type} pos`));
    assert.ok(finite(fx.p) && fx.p >= 0 && fx.p <= 1, ctx(`effect ${fx.type} p=${fx.p}`));
  }
  assert.ok(finite(s.elapsedSec) && s.elapsedSec >= 0, ctx('elapsedSec'));
  assert.ok(finite(s.nextCrateSec), ctx('nextCrateSec'));
}

test('a long chaotic 8-player run only produces drawable TV snapshots', () => withConfig({ CRATE_SPAWN_SECONDS: 0.5 }, () => {
  const g = new GameEngine();
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const dirs = ['up', 'down', 'left', 'right', 'up-right', 'up-left', 'down-right', 'down-left', null];
  const tiers = cfg.TIERS;
  const tokens = new Map();
  const join = () => { const r = g.joinPlayer(null); if (r.ok) tokens.set(r.player.id, r.player.token); };
  for (let i = 0; i < 8; i++) join();
  const seq = {};
  const stagesSeen = new Set();
  const TICKS = 20 * 60 * 6; // 6 minutes of game time at 20 Hz
  for (let t = 0; t < TICKS; t++) {
    for (const id of [...g.players.keys()]) {
      const r = rnd();
      if (r < 0.08) g.setPlayerDir(id, dirs[Math.floor(rnd() * dirs.length)], (seq[id] = (seq[id] || 0) + 1));
      else if (r < 0.12) g.playerAttack(id);
      else if (r < 0.14) g.playerBow(id);
      else if (r < 0.145) g.playerDrop(id);
      else if (r < 0.16) g.playerUseItem(id, ['medkit', 'speed', 'strength'][Math.floor(rnd() * 3)]);
    }
    if (t % 37 === 0) g.runDebugAction({ action: 'giveGear', playerId: 1 + Math.floor(rnd() * 8), kind: ['sword', 'armour', 'bow'][t % 3], tier: tiers[Math.floor(rnd() * tiers.length)] });
    if (t % 53 === 0) g.runDebugAction({ action: 'hurtPlayer', playerId: 1 + Math.floor(rnd() * 8), amount: 30 });
    if (t % 400 === 0) g.runDebugAction({ action: 'giveKeys' });
    if (t % 600 === 0) g.runDebugAction({ action: 'openLock' });
    if (t % 900 === 0) g.runDebugAction({ action: 'openIronFence' });
    if (t % 1100 === 0 && t > 0) g.runDebugAction({ action: 'openVault' });
    if (t % 1150 === 0 && t > 0) g.runDebugAction({ action: 'triggerPortal' });
    if (t % 1250 === 0 && t > 0) g.runDebugAction({ action: 'saveGold' });
    if (g.maze && t % 60 === 0) g.runDebugAction({ action: 'finishQuest' });
    if (g.maze) stagesSeen.add(g.maze.bossIndex);
    if (g.thanks) stagesSeen.add('thanks');
    if (t % 1700 === 0 && t > 0) g.runDebugAction({ action: 'winMatch', record: false });
    if (t % 211 === 0) { // a phone drops, and maybe comes back with its token
      const id = 1 + Math.floor(rnd() * 8);
      g.disconnectPlayer(id);
      if (rnd() < 0.5 && tokens.has(id)) g.joinPlayer(tokens.get(id));
    }
    if (t % 977 === 0) g.reclaimStaleSlots(Date.now() + cfg.DISCONNECT_GRACE_MS + 1);
    if (g.players.size < 8 && t % 97 === 0) join();
    if (t % 1500 === 0 && t > 0) g.resetGame({ kickAll: rnd() < 0.3 });
    if (t % 2500 === 0 && t > 0) g.resetWorld({ keepPlayers: true }); // the old PLAY AGAIN path
    g.tick(0.05);
    checkSnapshot(g.getTvSnapshot(), `tick ${t}`);
  }
  assert.ok(stagesSeen.has('thanks') && stagesSeen.has(0), `the run must pass through the later stages: ${[...stagesSeen]}`);
}));
