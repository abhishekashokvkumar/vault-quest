'use strict';

// How the test bots think. Used by scripts/playtest.js (many matches without a server) and
// scripts/live-bots.js (real phone clients on a running server).

const cfg = require('../lib/config');
const { idx, inBounds } = require('../lib/map');

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const PROFILES = {
  sloppy: {
    gearTargetRank: 1,       // rushes in without gearing up
    crateDetour: 3.0,        // only grabs crates right under their nose
    dodgeProb: 0.08,         // almost never steps out of red wind-up rings
    dodgeReactTicks: 6,      // slow reaction
    fightSpacing: 0.25,      // stands right inside enemy belly
    healThreshold: 6,        // forgets to heal until nearly dead
    useItemProb: 0.12,       // rarely remembers potions/medkits
    attackProb: 0.65,        // misses attack rhythm
    focusGoldProb: 0.25,     // often ignores stealing bandits
    bowProb: 0.25,
  },
  average: {
    gearTargetRank: 2,       // grabs crates (copper/iron) before pushing bosses
    crateDetour: 9.0,
    dodgeProb: 0.48,         // dodges about half of telegraphed hits
    dodgeReactTicks: 4,      // ~0.20 s human reaction time
    fightSpacing: 1.15,      // fights near sword tip
    healThreshold: 13,
    useItemProb: 0.72,
    attackProb: 0.86,
    focusGoldProb: 0.70,
    bowProb: 0.70,
  },
  coordinated: {
    gearTargetRank: 3,       // gears up to iron+ before pushing bosses
    crateDetour: 15,
    dodgeProb: 0.84,         // actively sidesteps red wind-up rings
    dodgeReactTicks: 2,      // ~0.10 s quick reaction
    fightSpacing: 1.32,      // disciplined melee edge spacing
    healThreshold: 14,
    useItemProb: 0.96,
    attackProb: 0.96,
    focusGoldProb: 0.95,
    bowProb: 0.92,
  },
};

// BFS distance field from a single target point (tx, ty)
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

// Walking distances to a target, cached until a gate or laser opens
function fieldTo(g, tx, ty, cache) {
  const key = `${g.mapVersion}:${g.lockOpen ? 1 : 0}${g.ironFenceOpen ? 1 : 0}${g.maze ? g._mazeZone() : ''}:${Math.round(tx)},${Math.round(ty)}`;
  let field = cache.get(key);
  if (!field) {
    field = bfsFrom(g, tx, ty);
    if (cache.size > 400) cache.clear();
    cache.set(key, field);
  }
  return field;
}

function walkDist(g, p, tx, ty, cache) {
  const d = fieldTo(g, tx, ty, cache)[idx(Math.round(p.rx), Math.round(p.ry))];
  return d < 0 ? Infinity : d;
}

// Is the straight line free for the whole body, not just for its centre?
function clearWalk(g, p, tx, ty) {
  const d = Math.hypot(tx - p.rx, ty - p.ry) || 1;
  const ox = (-(ty - p.ry) / d) * cfg.PLAYER_RADIUS, oy = ((tx - p.rx) / d) * cfg.PLAYER_RADIUS;
  return [0, 1, -1].every((k) => g._hasLineOfSight(p.rx + ox * k, p.ry + oy * k, tx + ox * k, ty + oy * k));
}

function steerToTarget(g, p, tx, ty, cache) {
  const dx = tx - p.rx;
  const dy = ty - p.ry;
  const d = Math.hypot(dx, dy);
  if (d < 0.35) return [0, 0];
  if (d < 1.2 || clearWalk(g, p, tx, ty)) return [dx / d, dy / d];
  const field = fieldTo(g, tx, ty, cache);
  const px = Math.round(p.rx), py = Math.round(p.ry);
  let bestD = field[idx(px, py)];
  if (bestD < 0) bestD = 9999;
  let bx = px, by = py;
  const dirs8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (const [ox, oy] of dirs8) {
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
  const wx = bx - p.rx;
  const wy = by - p.ry;
  const wl = Math.hypot(wx, wy);
  return wl > 0.05 ? [wx / wl, wy / wl] : [0, 0];
}

function pickDungeonGoal(g, p, prof, reachable, cache) {
  const eq = g.getEquippedAndExtras(p).equipped;
  const swordRank = eq.sword ? cfg.TIER_META[eq.sword.tier].rank : 0;
  const armourRank = eq.armour ? cfg.TIER_META[eq.armour.tier].rank : 1;
  const needGear = swordRank < prof.gearTargetRank || armourRank < prof.gearTargetRank;

  // 1. Always pick up reachable key drops immediately
  let bestKey = null, bestKeyD = Infinity;
  for (const d of g.drops) {
    if (d.kind !== 'key') continue;
    if (!reachable[idx(Math.round(d.x), Math.round(d.y))]) continue;
    const dist = Math.hypot(d.x - p.rx, d.y - p.ry);
    if (dist < bestKeyD) { bestKeyD = dist; bestKey = d; }
  }
  if (bestKey) return { x: bestKey.x, y: bestKey.y, kind: 'move' };

  // 2. If vault open and portal active, head into portal
  if (g.portal && g.portal.countdown === null) {
    return { x: g.portal.x, y: g.portal.y, kind: 'move' };
  }

  // 3. Grab nearby crates (or actively seek crates if undergeared)
  let bestCrate = null, bestCrateD = Infinity;
  for (const c of g.crates) {
    if (c.opened || !reachable[idx(c.x, c.y)]) continue;
    const dist = walkDist(g, p, c.x, c.y, cache);
    const maxDetour = needGear ? prof.crateDetour * 2.2 : prof.crateDetour;
    if (dist < maxDetour && dist < bestCrateD) { bestCrateD = dist; bestCrate = c; }
  }
  if (bestCrate) return { x: bestCrate.x, y: bestCrate.y, kind: 'move' };

  // 4. Objective progression
  if (!g.lockOpen) {
    if (g.teamKeys.boss >= cfg.KEYS_FOR_LOCK) {
      const lt = g.map.lockTiles[0];
      return { x: lt.x + 1, y: lt.y, kind: 'move' };
    }
    const boss = nearestEnemyOfType(g, p, 'boss', reachable);
    if (boss) return { x: boss.rx, y: boss.ry, kind: 'fight', enemy: boss };
  } else if (!g.ironFenceOpen) {
    if (g.teamKeys.iron >= cfg.KEYS_FOR_IRON_FENCE) {
      const ft = g.map.ironFenceTiles[0];
      return { x: ft.x + 1, y: ft.y - 1, kind: 'move' };
    }
    const giant = nearestEnemyOfType(g, p, 'iron_giant', reachable);
    if (giant) return { x: giant.rx, y: giant.ry, kind: 'fight', enemy: giant };
  } else if (g.teamKeys.diamond < cfg.KEYS_FOR_VAULT) {
    const mega = nearestEnemyOfType(g, p, 'mega_boss', reachable);
    if (mega) return { x: mega.rx, y: mega.ry, kind: 'fight', enemy: mega };
  } else if (!g.vaultOpen) {
    return { x: g.map.vaultPos.x, y: g.map.vaultPos.y, kind: 'move' };
  }

  // Fallback: nearest living reachable enemy
  const any = nearestEnemyOfType(g, p, null, reachable);
  if (any) return { x: any.rx, y: any.ry, kind: 'fight', enemy: any };
  return { x: g.map.startPos.x, y: g.map.startPos.y, kind: 'move' };
}

function pickGoldGoal(g, p, prof) {
  const gp = g.map.goldPos;
  // Grab nearby crate if low gear or medkit needed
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
  // All beaten: gather round the gold, not on top of each other
  if (!bandits.length) return { x: gp.x + 3.4 * Math.cos(p.id * 0.785), y: gp.y + 1.8 * Math.sin(p.id * 0.785), kind: 'move' };

  // Prioritize stealing bandits or bandits closest to the gold pile
  let target = null;
  let bestScore = Infinity;
  const focusGold = Math.random() < prof.focusGoldProb;
  for (const b of bandits) {
    const dPlayer = Math.hypot(b.rx - p.rx, b.ry - p.ry);
    const dGold = Math.hypot(b.rx - gp.x, b.ry - gp.y);
    let score = focusGold
      ? (b.stealing ? -20 : 0) + dGold * 1.4 + dPlayer * 0.5
      : dPlayer;
    // Slight per-player spread so coordinated teams cover multiple stealing bandits
    if (prof === PROFILES.coordinated) score += ((b.id + p.id) % 3) * 0.8;
    if (score < bestScore) { bestScore = score; target = b; }
  }
  return { x: target.rx, y: target.ry, kind: 'fight', enemy: target };
}

// Level 3: walk to the levers (spread over the team), fight the quest's guards, then the bosses.
function pickMazeGoal(g, p, prof, reachable, cache) {
  const eq = g.getEquippedAndExtras(p).equipped;
  const boss = g.enemies.find((e) => e.alive && cfg.LASER_BOSSES.includes(e.type));
  const wantCrate = p.hp < 12 || !boss;
  if (wantCrate) {
    let best = null, bestD = prof.crateDetour;
    for (const c of g.crates) {
      if (c.opened || !reachable[idx(c.x, c.y)]) continue;
      const d = walkDist(g, p, c.x, c.y, cache);
      if (d < bestD) { bestD = d; best = c; }
    }
    if (best) return { x: best.x, y: best.y, kind: 'move' };
  }
  for (const d of g.drops) { // better gear on the floor nearby
    if (d.kind !== 'item' || !reachable[idx(Math.round(d.x), Math.round(d.y))]) continue;
    if (g._rank(d.item) > g._rank(eq[d.item.kind]) && walkDist(g, p, d.x, d.y, cache) < prof.crateDetour) return { x: d.x, y: d.y, kind: 'move' };
  }
  if (boss) return { x: boss.rx, y: boss.ry, kind: 'fight', enemy: boss };
  const zone = g._mazeZone();
  if (zone < g.maze.lasersOff.length) {
    const levers = g.maze.levers.filter((l) => l.quest === zone && !l.on);
    const guard = nearestEnemyOfType(g, p, 'maze_guard', reachable);
    if (levers.length && (!guard || p.id % 2 === 0 || g.players.size === 1)) {
      const l = levers[p.id % levers.length];
      return { x: l.x, y: l.y, kind: 'move' };
    }
    if (guard) return { x: guard.rx, y: guard.ry, kind: 'fight', enemy: guard };
  }
  const wait = g.map.zones[zone].spawns[(p.id - 1) % 8]; // wait for the boss just inside its room
  return { x: wait.x, y: wait.y, kind: 'move' };
}

function nearestEnemyOfType(g, p, type, reachable) {
  let best = null, bestD = Infinity;
  for (const e of g.enemies) {
    if (!e.alive) continue;
    if (type && e.type !== type) continue;
    if (reachable && !reachable[idx(Math.round(e.rx), Math.round(e.ry))]) continue;
    const d = Math.hypot(e.rx - p.rx, e.ry - p.ry);
    if (d < bestD) { bestD = d; best = e; }
  }
  return best;
}

const newBotState = () => ({ seq: 0, sawWindup: new Map() });

// One decision of one living player. t = time in ticks of 1/20 s.
function botTurn(g, p, prof, bs, t, reachable, bfsCache) {

  // 1. Consumables (medkit, potions)
  if (p.consumables.medkit > 0 && p.hp <= prof.healThreshold && Math.random() < prof.useItemProb * 0.25) {
    g.playerUseItem(p.id, 'medkit');
  }
  const nearBigThreat = g.enemies.some((e) =>
    e.alive && (e.type !== 'minion') && Math.hypot(e.rx - p.rx, e.ry - p.ry) < 8
  );
  if (nearBigThreat) {
    if (p.consumables.strength > 0 && p.buffs.strength <= 0 && Math.random() < prof.useItemProb * 0.2) {
      g.playerUseItem(p.id, 'strength');
    }
    if (p.consumables.speed > 0 && p.buffs.speed <= 0 && Math.random() < prof.useItemProb * 0.2) {
      g.playerUseItem(p.id, 'speed');
    }
  }

  // 2. Check if any nearby enemy is winding up a hit on us -> step away (dodge)
  let dodgeThreat = null;
  for (const e of g.enemies) {
    if (!e.alive || e.windup <= 0) { bs.sawWindup.delete(e.id); continue; }
    const dist = Math.hypot(e.rx - p.rx, e.ry - p.ry);
    if (dist > cfg.ENEMY_MELEE_REACH + 0.5) continue;
    if (!bs.sawWindup.has(e.id)) {
      bs.sawWindup.set(e.id, { firstTick: t, willDodge: Math.random() < prof.dodgeProb });
    }
    const info = bs.sawWindup.get(e.id);
    if (info.willDodge && t - info.firstTick >= prof.dodgeReactTicks) {
      dodgeThreat = e;
      break;
    }
  }

  if (dodgeThreat) {
    const ax = p.rx - dodgeThreat.rx;
    const ay = p.ry - dodgeThreat.ry;
    const al = Math.hypot(ax, ay) || 1;
    g.setPlayerInput(p.id, ax / al, ay / al, ++bs.seq);
    return;
  }

  // 3. Pick goal & steer
  const goal = g.stage === 'gold_defence' ? pickGoldGoal(g, p, prof)
    : g.maze ? pickMazeGoal(g, p, prof, reachable, bfsCache)
      : pickDungeonGoal(g, p, prof, reachable, bfsCache);

  // If an aggressive minion is blocking us right nearby, fight it
  let meleeTarget = null;
  for (const e of g.enemies) {
    if (!e.alive) continue;
    if (g.canMeleeReach(p.rx, p.ry, e.rx, e.ry)) { meleeTarget = e; break; }
  }

  if (meleeTarget && Math.random() < prof.attackProb) {
    g.playerAttack(p.id);
  } else if (g.getEquippedAndExtras(p).equipped.bow && p.bowCd <= 0 && Math.random() < prof.bowProb * 0.4) {
    if (g._findBowTarget(p)) g.playerBow(p.id);
  }

  // Hold comfortable sword spacing when already in melee reach of our fight target
  if (goal.kind === 'fight' && goal.enemy && g.canMeleeReach(p.rx, p.ry, goal.enemy.rx, goal.enemy.ry)) {
    const d = Math.hypot(goal.enemy.rx - p.rx, goal.enemy.ry - p.ry);
    if (d < prof.fightSpacing) {
      const ax = p.rx - goal.enemy.rx, ay = p.ry - goal.enemy.ry;
      const al = Math.hypot(ax, ay) || 1;
      g.setPlayerInput(p.id, ax / al, ay / al, ++bs.seq);
      return;
    }
    g.setPlayerInput(p.id, 0, 0, ++bs.seq);
    return;
  }

  const [vx, vy] = steerToTarget(g, p, goal.x, goal.y, bfsCache);
  g.setPlayerInput(p.id, vx, vy, ++bs.seq);
}

module.exports = { PROFILES, botTurn, newBotState };
