'use strict';

// VQ5: Crate loot odds (20% medkit, 10% speed, 10% strength, 60% gear), medkit heal cap, potion timers & multipliers.
const test = require('node:test');
const assert = require('node:assert/strict');
const cfg = require('../lib/config');
const { GameEngine } = require('../lib/game');

test('crate loot odds match 20% medkit, 10% speed, 10% strength, 60% gear over 25,000 rolls', () => {
  const g = new GameEngine();
  const N = 25000;
  const counts = { medkit: 0, speed: 0, strength: 0, gear: 0 };
  for (let i = 0; i < N; i++) {
    const loot = g._rollCrateLoot();
    if (loot.category === 'consumable') {
      assert.equal(loot.tier, undefined, 'consumables have no tier');
      counts[loot.kind]++;
    } else {
      assert.equal(loot.category, 'gear');
      assert.ok(cfg.TIERS.includes(loot.tier));
      assert.ok(['sword', 'armour', 'bow'].includes(loot.kind));
      counts.gear++;
    }
  }
  const pct = (k) => counts[k] / N;
  assert.ok(Math.abs(pct('medkit') - 0.20) < 0.015, `medkit ${(pct('medkit') * 100).toFixed(2)}% expected ~20%`);
  assert.ok(Math.abs(pct('speed') - 0.10) < 0.012, `speed ${(pct('speed') * 100).toFixed(2)}% expected ~10%`);
  assert.ok(Math.abs(pct('strength') - 0.10) < 0.012, `strength ${(pct('strength') * 100).toFixed(2)}% expected ~10%`);
  assert.ok(Math.abs(pct('gear') - 0.60) < 0.015, `gear ${(pct('gear') * 100).toFixed(2)}% expected ~60%`);
});

test('medkit heals 5 hearts capped at maxHp and does not waste at full HP', () => {
  const g = new GameEngine();
  const p = g.joinPlayer(null).player;
  for (const e of g.enemies) e.alive = false;
  g.runDebugAction({ action: 'giveConsumable', playerId: p.id, kind: 'medkit', count: 3 });
  assert.equal(p.consumables.medkit, 3);

  // Full HP: using medkit refuses & keeps count
  assert.equal(g.playerUseItem(p.id, 'medkit'), false);
  assert.equal(p.consumables.medkit, 3);
  assert.equal(p.hp, cfg.PLAYER_MAX_HP);

  // Hurt to 10 HP: heals +5 -> 15 HP
  p.hp = 10;
  assert.equal(g.playerUseItem(p.id, 'medkit'), true);
  assert.equal(p.hp, 15);
  assert.equal(p.consumables.medkit, 2);

  // Hurt to 18 HP: heals +2 -> capped at 20 HP
  p.hp = 18;
  assert.equal(g.playerUseItem(p.id, 'medkit'), true);
  assert.equal(p.hp, cfg.PLAYER_MAX_HP);
  assert.equal(p.consumables.medkit, 1);
});

test('speed potion gives 1.5x move speed for 30 s then expires back to 1.0x', () => {
  const g = new GameEngine();
  const p = g.joinPlayer(null).player;
  for (const e of g.enemies) e.alive = false;
  // Place in wide open area (12, 6)
  g.openLockGate();
  p.rx = 12; p.ry = 6; p.x = 12; p.y = 6;
  g.runDebugAction({ action: 'giveConsumable', playerId: p.id, kind: 'speed', count: 2 });

  // Activate speed potion
  assert.equal(g.playerUseItem(p.id, 'speed'), true);
  assert.equal(p.consumables.speed, 1);
  assert.equal(p.buffs.speed, 30);

  // Immediate double-tap guard (does not waste second potion)
  assert.equal(g.playerUseItem(p.id, 'speed'), false);
  assert.equal(p.consumables.speed, 1);

  // Move right for 1.0 s -> should travel ~6.0 tiles (1.5x of 4.0)
  const startX = p.rx;
  g.setPlayerInput(p.id, 1, 0, 1);
  for (let i = 0; i < 20; i++) g.tick(0.05);
  const movedBoosted = p.rx - startX;
  assert.ok(Math.abs(movedBoosted - cfg.PLAYER_SPEED_TILES_PER_SEC * 1.5) < 0.08, `moved ${movedBoosted} expected 6.0`);
  assert.ok(p.buffs.speed > 28.5 && p.buffs.speed <= 29.1);

  // Stop and tick remaining 29.5 s -> potion expires
  g.setPlayerInput(p.id, 0, 0, 2);
  for (let i = 0; i < 600; i++) g.tick(0.05);
  assert.equal(p.buffs.speed, 0);

  // Move left for 1.0 s -> back to 4.0 tiles/s
  const beforeBack = p.rx;
  g.setPlayerInput(p.id, -1, 0, 3);
  for (let i = 0; i < 20; i++) g.tick(0.05);
  const movedNormal = beforeBack - p.rx;
  assert.ok(Math.abs(movedNormal - cfg.PLAYER_SPEED_TILES_PER_SEC) < 0.08, `moved ${movedNormal} expected 4.0`);
});

test('strength potion gives 1.5x melee and bow damage for 30 s then expires', () => {
  const g = new GameEngine();
  const p = g.joinPlayer(null).player;
  for (const e of g.enemies) e.alive = false;
  const giant = g.enemies.find((e) => e.type === 'iron_giant');
  giant.alive = true;
  giant.maxHp = 200;
  giant.hp = 200;
  g.openLockGate();
  p.rx = 12; p.ry = 6; p.x = 12; p.y = 6;
  giant.rx = 13; giant.ry = 6; giant.x = 13; giant.y = 6; giant.homeX = 13; giant.homeY = 6;

  g.runDebugAction({ action: 'giveGear', playerId: p.id, kind: 'sword', tier: 'diamond' }); // 4 dmg -> 6 with strength
  g.runDebugAction({ action: 'giveGear', playerId: p.id, kind: 'bow', tier: 'iron' });      // 2 dmg -> 3 with strength
  g.runDebugAction({ action: 'giveConsumable', playerId: p.id, kind: 'strength', count: 1 });

  // Normal melee hit: 4 dmg
  g.playerAttack(p.id);
  assert.equal(giant.hp, 196);

  // Activate strength potion: melee hit deals 6 dmg (4 * 1.5)
  assert.equal(g.playerUseItem(p.id, 'strength'), true);
  p.meleeCd = 0;
  g.playerAttack(p.id);
  assert.equal(giant.hp, 190);

  // Bow hit with strength: deals 3 dmg (2 * 1.5)
  p.bowCd = 0;
  g.playerBow(p.id);
  assert.equal(g.arrows.length, 1);
  assert.equal(g.arrows[0].dmg, 3);

  // Tick 30.5 s -> expires
  giant.alive = false;
  for (let i = 0; i < 610; i++) g.tick(0.05);
  assert.equal(p.buffs.strength, 0);
  giant.alive = true;
  giant.hp = 100;
  p.meleeCd = 0;
  g.playerAttack(p.id);
  assert.equal(giant.hp, 96);
});
