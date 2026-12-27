'use strict';

// VQ6: Portal -> 5 s countdown -> Gold Defence map, 20 bandits (50 HP, 5 dmg), steal drain, aggro/return, win & lose.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cfg = require('../lib/config');
const { GameEngine } = require('../lib/game');
const { Leaderboard } = require('../lib/leaderboard');

test('opening Diamond Vault spawns portal; one player triggers 5 s countdown -> all players warp to Gold Defence', () => {
  const g = new GameEngine();
  const p1 = g.joinPlayer(null).player;
  const p2 = g.joinPlayer(null).player;
  for (const e of g.enemies) e.alive = false;
  g.runDebugAction({ action: 'giveGear', playerId: p1.id, kind: 'sword', tier: 'diamond' });
  g.runDebugAction({ action: 'giveConsumable', playerId: p1.id, kind: 'medkit', count: 2 });
  p2.hp = 8; // injured before portal

  const vBefore = g.mapVersion;
  g.teamKeys.diamond = 1;
  g.openDiamondVault(p1);
  assert.equal(g.status, 'playing');
  assert.equal(g.stage, 'dungeon');
  assert.ok(g.portal, 'portal spawned');
  assert.equal(g.portal.countdown, null);

  // Move P1 into the portal (P2 stays far away at Start)
  g.runDebugAction({ action: 'teleport', playerId: p1.id, x: g.portal.x, y: g.portal.y });
  assert.equal(g.portal.triggeredBy, p1.id);
  assert.equal(g.portal.countdown, cfg.PORTAL_COUNTDOWN_SEC);

  // Tick 4.5 s -> still counting down in dungeon
  for (let i = 0; i < 90; i++) g.tick(0.05);
  assert.equal(g.stage, 'dungeon');
  assert.ok(g.portal.countdown > 0 && g.portal.countdown < 1);

  // Tick another 0.6 s -> warps ALL players to Gold Defence
  for (let i = 0; i < 12; i++) g.tick(0.05);
  assert.equal(g.stage, 'gold_defence');
  assert.ok(g.mapVersion > vBefore);
  assert.equal(g.portal, null);

  // Both players warped around the gold pile, kept gear & consumables, and living players healed
  assert.equal(g.getEquippedAndExtras(p1).equipped.sword.tier, 'diamond');
  assert.equal(p1.consumables.medkit, 2);
  assert.equal(p2.hp, cfg.PLAYER_MAX_HP);

  // Exactly 20 bandits, 38 HP, 4 base dmg (VQ9)
  const bandits = g.enemies.filter((e) => e.alive && e.type === 'bandit');
  assert.equal(bandits.length, 20);
  for (const b of bandits) {
    assert.equal(b.maxHp, cfg.ENEMY_TYPES.bandit.maxHp);
    assert.equal(b.hp, 38);
    assert.equal(b.damage, 4);
  }
});

test('bandit damage respects armour reduction (4 dmg base -> 3.5 wooden, 2.5 diamond, 2.0 netherite)', () => {
  const g = new GameEngine();
  const p = g.joinPlayer(null).player;
  g.enterGoldDefence();
  p.invulnTimer = 0;

  // Wooden armour (-0.5) -> 3.5 dmg
  g._damagePlayer(p, cfg.ENEMY_TYPES.bandit.damage);
  assert.equal(p.hp, 16.5);

  // Diamond armour (-1.5) -> 2.5 dmg
  p.hp = 20;
  g.runDebugAction({ action: 'giveGear', playerId: p.id, kind: 'armour', tier: 'diamond' });
  g._damagePlayer(p, cfg.ENEMY_TYPES.bandit.damage);
  assert.equal(p.hp, 17.5);

  // Netherite armour (-2.0) -> 2.0 dmg
  p.hp = 20;
  g.runDebugAction({ action: 'giveGear', playerId: p.id, kind: 'armour', tier: 'netherite' });
  g._damagePlayer(p, cfg.ENEMY_TYPES.bandit.damage);
  assert.equal(p.hp, 18);
});

test('bandits steal gold; hitting a bandit triggers aggro then it returns to the gold', () => {
  const g = new GameEngine();
  const p = g.joinPlayer(null).player;
  g.enterGoldDefence();
  // Keep only 1 bandit to test clearly
  const bandit = g.enemies[0];
  for (let i = 1; i < g.enemies.length; i++) g.enemies[i].alive = false;

  const gp = g.map.goldPos;
  // Place bandit right next to gold pile -> should steal & drain goldHp
  bandit.rx = gp.x + 1; bandit.ry = gp.y; bandit.x = gp.x + 1; bandit.y = gp.y;
  // Put player away from gold so bandit isn't hit yet
  p.rx = gp.x + 6; p.ry = gp.y; p.x = gp.x + 6; p.y = gp.y;

  const goldBefore = g.goldHp;
  for (let i = 0; i < 20; i++) g.tick(0.05); // 1.0 s
  assert.equal(bandit.aiState, 'stealing');
  assert.equal(bandit.stealing, true);
  // One bandit, one second, one player: exactly the configured drain (one tick of slack)
  const drained = goldBefore - g.goldHp;
  assert.ok(Math.abs(drained - cfg.BANDIT_GOLD_DRAIN_PER_SEC) <= cfg.BANDIT_GOLD_DRAIN_PER_SEC * 0.05 + 0.02, `gold should drain ${cfg.BANDIT_GOLD_DRAIN_PER_SEC}/s, drained ${drained}`);

  // Player walks up and hits bandit -> bandit switches to aggro & stops stealing!
  p.rx = bandit.rx + 1; p.ry = bandit.ry; p.x = p.rx; p.y = p.ry;
  p.invulnTimer = 0;
  g.runDebugAction({ action: 'giveGear', playerId: p.id, kind: 'sword', tier: 'iron' });
  g.playerAttack(p.id);
  assert.equal(bandit.aiState, 'aggro');
  assert.equal(bandit.aggroTargetId, p.id);
  assert.equal(bandit.stealing, false);

  // Tick 1.5 s with player standing next to bandit -> bandit strikes player!
  const hpBefore = p.hp;
  for (let i = 0; i < 30; i++) g.tick(0.05);
  assert.ok(p.hp < hpBefore, 'aggroed bandit should attack player');

  // Move player far away (> leash) -> once any swing wind-up finishes, bandit drops aggro and returns to gold
  p.rx = gp.x + 15; p.ry = gp.y; p.x = p.rx; p.y = p.ry;
  for (let i = 0; i < 15; i++) g.tick(0.05);
  assert.ok(bandit.aiState === 'to_gold' || bandit.aiState === 'stealing', `expected bandit to return to gold, got ${bandit.aiState}`);
});

test('gold drained to 0 loses the match (gold_stolen); defeating all 20 bandits saves it, and the final win is recorded', () => {
  // 1. Lose when gold is stolen
  const g1 = new GameEngine();
  const p1 = g1.joinPlayer(null).player;
  g1.enterGoldDefence();
  const gp = g1.map.goldPos;
  p1.rx = 3; p1.ry = 3; p1.x = 3; p1.y = 3;
  // Place 5 bandits right on the gold pile -> 5 * 1.2 = 6.0 gold/s -> drains 100 in ~16.7 s
  for (let i = 0; i < 5; i++) {
    const b = g1.enemies[i];
    b.rx = gp.x + 0.5; b.ry = gp.y + (i - 2) * 0.4; b.x = b.rx; b.y = b.ry;
  }
  for (let i = 0; i < 400 && g1.status === 'playing'; i++) g1.tick(0.05);
  assert.equal(g1.status, 'lost');
  assert.equal(g1.lossReason, 'gold_stolen');
  assert.equal(g1.goldHp, 0);

  // 2. All 20 bandits defeated while gold remains -> thanks, level 3, and only the final win is recorded (VQ12)
  const lb = new Leaderboard({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'vq-gd-')) });
  const g2 = new GameEngine({ onWin: (r) => lb.add(r) });
  const p2 = g2.joinPlayer(null).player;
  g2.enterGoldDefence();
  g2.startedAt = Date.now() - 180000;
  for (const b of g2.enemies) {
    assert.equal(g2.thanks, null, 'not before the last bandit');
    g2._damageEnemy(b, 50, p2);
  }
  assert.ok(g2.thanks);
  assert.equal(g2.status, 'playing');
  assert.equal(lb.top('1').length, 0);
  assert.ok(g2.goldHp > 0);
  for (let i = 0; i < 20 * cfg.VILLAGER_THANKS_SEC + 5; i++) g2.tick(0.05);
  assert.equal(g2.stage, 'laser_maze');
  for (let i = 0; i < 3; i++) g2.runDebugAction({ action: 'finishQuest' });
  for (const type of cfg.LASER_BOSSES) {
    for (let i = 0; i < 20 * cfg.LASER_BOSS_PAUSE_SEC + 5; i++) g2.tick(0.05);
    const boss = g2.enemies.find((e) => e.alive);
    assert.equal(boss.type, type);
    g2._damageEnemy(boss, 9999, p2);
  }
  assert.equal(g2.status, 'won');
  assert.equal(lb.top('1').length, 1);
  assert.equal(g2.lastRun.record, true);
});
