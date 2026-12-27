'use strict';

// Seeded Gold Defence bot benchmark for Vault Quest v6 (1, 2, 4, and 8 players).
// Uses deterministic mulberry32 seeds per (teamSize, skill, runIdx) so before/after
// balance comparisons run on the exact same bots, gear rolls, crate drops, and RNG.
// Usage: node scripts/gold-bench.js [runsPerCell]

const cfg = require('../lib/config');
const { GameEngine } = require('../lib/game');
const { idx, inBounds } = require('../lib/map');

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

const PROFILES = {
  sloppy: {
    crateDetour: 3.0,
    dodgeProb: 0.08,
    dodgeReactTicks: 6,
    fightSpacing: 0.25,
    healThreshold: 6,
    useItemProb: 0.12,
    attackProb: 0.65,
    focusGoldProb: 0.25,
    bowProb: 0.25,
  },
  average: {
    crateDetour: 9.0,
    dodgeProb: 0.48,
    dodgeReactTicks: 4,
    fightSpacing: 1.15,
    healThreshold: 13,
    useItemProb: 0.72,
    attackProb: 0.86,
    focusGoldProb: 0.70,
    bowProb: 0.70,
  },
  coordinated: {
    crateDetour: 15,
    dodgeProb: 0.84,
    dodgeReactTicks: 2,
    fightSpacing: 1.32,
    healThreshold: 14,
    useItemProb: 0.96,
    attackProb: 0.96,
    focusGoldProb: 0.95,
    bowProb: 0.92,
  },
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function withSeed(seed, fn) {
  const orig = Math.random;
  Math.random = mulberry32(seed);
  try {
    return fn();
  } finally {
    Math.random = orig;
  }
}

function bfsFrom(g, tx, ty) {
  const W = g.map.width, H = g.map.height;
  const dist = new Int16Array(W * H);
  dist.fill(-1);
  const rx = Math.round(tx), ry = Math.round(ty);
  if (!inBounds(rx, ry)) return dist;
  dist[idx(rx, ry)] = 0;
  const q = [rx, ry];
  for (let head = 0; head < q.length; head += 2) {
    const cx = q[head], cy = q[head + 1];
    const nd = dist[idx(cx, cy)] + 1;
    for (const [dx, dy] of DIRS4) {
      const nx = cx + dx, ny = cy + dy;
      if (!inBounds(nx, ny)) continue;
      const id = idx(nx, ny);
      if (dist[id] !== -1 || !g.isWalkable(nx, ny)) continue;
      dist[id] = nd;
      q.push(nx, ny);
    }
  }
  return dist;
}

function steerToTarget(g, p, tx, ty, cache) {
  const dx = tx - p.rx;
  const dy = ty - p.ry;
  const d = Math.hypot(dx, dy);
  if (d < 0.35) return [0, 0];
  if (g._hasLineOfSight(p.rx, p.ry, tx, ty)) return [dx / d, dy / d];

  const key = `${g.mapVersion}:${Math.round(tx)},${Math.round(ty)}`;
  let field = cache.get(key);
  if (!field) {
    field = bfsFrom(g, tx, ty);
    if (cache.size > 64) cache.clear();
    cache.set(key, field);
  }
  const px = Math.round(p.rx), py = Math.round(p.ry);
  let bestD = field[idx(px, py)];
  if (bestD < 0) bestD = 9999;
  let bx = px, by = py;
  for (const [ox, oy] of DIRS8) {
    const nx = px + ox, ny = py + oy;
    if (!inBounds(nx, ny)) continue;
    if (ox !== 0 && oy !== 0 && (!g.isWalkable(px + ox, py) || !g.isWalkable(px, py + oy))) continue;
    const nd = field[idx(nx, ny)];
    if (nd >= 0 && nd < bestD) {
      bestD = nd;
      bx = nx;
      by = ny;
    }
  }
  const wx = bx - p.rx, wy = by - p.ry;
  const wl = Math.hypot(wx, wy);
  return wl > 0.05 ? [wx / wl, wy / wl] : [0, 0];
}

function pickGoldGoal(g, p, prof) {
  const gp = g.map.goldPos;
  const eq = g.getEquippedAndExtras(p).equipped;
  const needCrate = (!eq.sword || p.hp < 12) && prof.crateDetour > 4;
  if (needCrate) {
    let bestC = null, bestD = 7;
    for (const c of g.crates) {
      if (c.opened) continue;
      const d = Math.hypot(c.x - p.rx, c.y - p.ry);
      if (d < bestD) { bestD = d; bestC = c; }
    }
    if (bestC) return { x: bestC.x, y: bestC.y, kind: 'move' };
  }

  const bandits = g.enemies.filter((e) => e.alive && e.type === 'bandit');
  if (!bandits.length) return { x: gp.x, y: gp.y, kind: 'move' };

  let target = null;
  let bestScore = Infinity;
  const focusGold = Math.random() < prof.focusGoldProb;
  for (const b of bandits) {
    const dPlayer = Math.hypot(b.rx - p.rx, b.ry - p.ry);
    const dGold = Math.hypot(b.rx - gp.x, b.ry - gp.y);
    let score = focusGold
      ? (b.stealing ? -20 : 0) + dGold * 1.4 + dPlayer * 0.5
      : dPlayer;
    if (prof === PROFILES.coordinated) score += ((b.id + p.id) % 3) * 0.8;
    if (score < bestScore) { bestScore = score; target = b; }
  }
  return { x: target.rx, y: target.ry, kind: 'fight', enemy: target };
}

function runGoldOnce(numPlayers, profileName, seed, { maxSeconds = 240 } = {}) {
  return withSeed(seed, () => {
    const prof = PROFILES[profileName];
    const g = new GameEngine();
    const players = [];
    for (let i = 0; i < numPlayers; i++) {
      const p = g.joinPlayer(null).player;
      const gearPool = profileName === 'sloppy'
        ? ['wooden', 'copper', 'copper']
        : profileName === 'average'
          ? ['copper', 'iron', 'iron', 'diamond']
          : ['iron', 'diamond', 'diamond', 'netherite'];
      const sw = gearPool[Math.floor(Math.random() * gearPool.length)];
      const ar = gearPool[Math.floor(Math.random() * gearPool.length)];
      g.runDebugAction({ action: 'giveGear', playerId: p.id, kind: 'sword', tier: sw });
      g.runDebugAction({ action: 'giveGear', playerId: p.id, kind: 'armour', tier: ar });
      if (Math.random() < 0.45) g.runDebugAction({ action: 'giveGear', playerId: p.id, kind: 'bow', tier: sw });
      if (profileName !== 'sloppy') {
        g.runDebugAction({ action: 'giveConsumable', playerId: p.id, kind: 'medkit', count: 1 });
        if (Math.random() < 0.5) g.runDebugAction({ action: 'giveConsumable', playerId: p.id, kind: 'strength', count: 1 });
        if (Math.random() < 0.5) g.runDebugAction({ action: 'giveConsumable', playerId: p.id, kind: 'speed', count: 1 });
      }
      p.revivesLeft = profileName === 'sloppy' ? 1 : 2;
      players.push(p);
    }
    g.enterGoldDefence();

    const bfsCache = new Map();
    const botState = new Map();
    for (const p of players) botState.set(p.id, { seq: 0, sawWindup: new Map() });
    const dt = 0.05;
    let totalTimeSec = 0;

    for (let t = 0; t < Math.round(maxSeconds / dt) && g.status === 'playing' && !g.thanks; t++) {
      totalTimeSec = t * dt;
      for (const p of players) {
        if (!p.alive) continue;
        const bs = botState.get(p.id);
        if (p.consumables.medkit > 0 && p.hp <= prof.healThreshold && Math.random() < prof.useItemProb * 0.25) {
          g.playerUseItem(p.id, 'medkit');
        }
        if (p.consumables.strength > 0 && p.buffs.strength <= 0 && Math.random() < prof.useItemProb * 0.2) {
          g.playerUseItem(p.id, 'strength');
        }
        if (p.consumables.speed > 0 && p.buffs.speed <= 0 && Math.random() < prof.useItemProb * 0.2) {
          g.playerUseItem(p.id, 'speed');
        }
        let dodgeThreat = null;
        for (const e of g.enemies) {
          if (!e.alive || e.windup <= 0) { bs.sawWindup.delete(e.id); continue; }
          if (Math.hypot(e.rx - p.rx, e.ry - p.ry) > cfg.ENEMY_MELEE_REACH + 0.5) continue;
          if (!bs.sawWindup.has(e.id)) bs.sawWindup.set(e.id, { firstTick: t, willDodge: Math.random() < prof.dodgeProb });
          const info = bs.sawWindup.get(e.id);
          if (info.willDodge && t - info.firstTick >= prof.dodgeReactTicks) { dodgeThreat = e; break; }
        }
        if (dodgeThreat) {
          const ax = p.rx - dodgeThreat.rx, ay = p.ry - dodgeThreat.ry;
          const al = Math.hypot(ax, ay) || 1;
          g.setPlayerInput(p.id, ax / al, ay / al, ++bs.seq);
          continue;
        }
        const goal = pickGoldGoal(g, p, prof);
        const meleeTarget = g.enemies.find((e) => e.alive && g.canMeleeReach(p.rx, p.ry, e.rx, e.ry));
        if (meleeTarget && Math.random() < prof.attackProb) g.playerAttack(p.id);
        else if (g.getEquippedAndExtras(p).equipped.bow && p.bowCd <= 0 && Math.random() < prof.bowProb * 0.4 && g._findBowTarget(p)) g.playerBow(p.id);
        if (goal.kind === 'fight' && goal.enemy && g.canMeleeReach(p.rx, p.ry, goal.enemy.rx, goal.enemy.ry)) {
          const d = Math.hypot(goal.enemy.rx - p.rx, goal.enemy.ry - p.ry);
          if (d < prof.fightSpacing) {
            const ax = p.rx - goal.enemy.rx, ay = p.ry - goal.enemy.ry;
            const al = Math.hypot(ax, ay) || 1;
            g.setPlayerInput(p.id, ax / al, ay / al, ++bs.seq);
            continue;
          }
          g.setPlayerInput(p.id, 0, 0, ++bs.seq);
          continue;
        }
        const [vx, vy] = steerToTarget(g, p, goal.x, goal.y, bfsCache);
        g.setPlayerInput(p.id, vx, vy, ++bs.seq);
      }
      g.tick(dt);
    }
    return {
      won: g.status === 'won' || Boolean(g.thanks), // since v6 round 2 the match goes on after the bandits
      lossReason: g.lossReason || (g.status === 'playing' && !g.thanks ? 'timeout' : null),
      timeSec: +totalTimeSec.toFixed(1),
      deaths: players.reduce((a, p) => a + p.stats.deaths, 0),
      goldLeft: +g.goldHp.toFixed(1),
    };
  });
}

const RUNS = Math.max(4, Number(process.argv[2]) || 24);
const SIZES = [1, 2, 4, 8];
const SKILLS = ['sloppy', 'average', 'coordinated'];

const b = cfg.ENEMY_TYPES.bandit;
console.log(`=== Gold Defence Seeded Benchmark (${RUNS} runs/cell, seeds 100001..${100000 + RUNS}) ===`);
console.log(`Bandit: HP=${b.maxHp}, dmg=${b.damage}, step=${b.stepSeconds}s (${(1/b.stepSeconds).toFixed(2)} t/s), windup=${b.windup}s, cd=${b.attackCooldown}s, drain=${cfg.BANDIT_GOLD_DRAIN_PER_SEC}/s, drainScale=${cfg.GOLD_DRAIN_SCALE_PER_EXTRA_PLAYER}/extraP`);
console.log('Team | Skill       | Win Rate | Avg Gold (wins) | Avg Gold (all) | Avg Len (all) | Avg Deaths | Losses');
console.log('-----+-------------+----------+-----------------+----------------+---------------+------------+------------------------');

for (const n of SIZES) {
  for (let si = 0; si < SKILLS.length; si++) {
    const sk = SKILLS[si];
    const res = [];
    for (let i = 0; i < RUNS; i++) {
      const seed = 100001 + n * 10000 + si * 1000 + i;
      res.push(runGoldOnce(n, sk, seed));
    }
    const wins = res.filter((r) => r.won);
    const winPct = Math.round((wins.length / RUNS) * 100) + '%';
    const avgGoldWin = wins.length ? (wins.reduce((a, r) => a + r.goldLeft, 0) / wins.length).toFixed(0) + '%' : '  - ';
    const avgGoldAll = (res.reduce((a, r) => a + r.goldLeft, 0) / RUNS).toFixed(0) + '%';
    const avgLen = (res.reduce((a, r) => a + r.timeSec, 0) / RUNS).toFixed(0) + 's';
    const avgDeaths = (res.reduce((a, r) => a + r.deaths, 0) / RUNS).toFixed(1);
    const losses = {};
    for (const r of res) if (!r.won) losses[r.lossReason] = (losses[r.lossReason] || 0) + 1;
    const lossStr = Object.entries(losses).map(([k, v]) => `${k}:${v}`).join(', ') || 'none';
    console.log(
      `${String(n + 'P').padEnd(4)} | ${sk.padEnd(11)} | ${winPct.padStart(8)} | ${avgGoldWin.padStart(15)} | ${avgGoldAll.padStart(14)} | ${avgLen.padStart(13)} | ${avgDeaths.padStart(10)} | ${lossStr}`
    );
  }
}
