'use strict';

// Headless bot playtest of whole matches (first level, gold stage, laser maze with its bosses) for 1, 2, 4 and
// 8 players and three skills: sloppy, average, coordinated. Seeded: the same seeds give the same bots, loot and
// luck. The cells run in worker threads. For the gold stage alone use scripts/gold-bench.js.
// Usage: node scripts/playtest.js [runsPerCell] [--level3]
// --level3 starts every team right in the laser maze with the villagers' gear, 1 revive each plus the rally ones.

const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { GameEngine } = require('../lib/game');

const { PROFILES, botTurn, newBotState } = require('./bot-brain');
const { mulberry32 } = require('./seed');

function runOneMatch(numPlayers, profileName, { maxSeconds = 1200, level3 = false } = {}) {
  const prof = PROFILES[profileName];
  const g = new GameEngine();
  const players = [];
  for (let i = 0; i < numPlayers; i++) players.push(g.joinPlayer(null).player);

  const bfsCache = new Map();
  const botState = new Map();
  for (const p of players) botState.set(p.id, newBotState());

  if (level3) {
    for (const p of players) p.revivesLeft = 1;
    g.runDebugAction({ action: 'enterLaserMaze' });
  }
  const stageStart = { [g.stage]: 0 }; // stage id -> second it began
  let totalTimeSec = 0;

  const dt = 0.05;
  const maxTicks = Math.round(maxSeconds / dt);
  let reachCacheTick = -999;
  let reachCache = null;

  for (let t = 0; t < maxTicks && g.status === 'playing'; t++) {
    const simSec = t * dt;
    totalTimeSec = simSec;

    if (stageStart[g.stage] === undefined) {
      stageStart[g.stage] = simSec;
      bfsCache.clear();
      reachCache = null;
    }
    if (g.maze && g.maze.bossIndex >= 0 && stageStart.bosses === undefined) stageStart.bosses = simSec;

    if (t - reachCacheTick >= 20 || !reachCache) {
      reachCache = g._reachableTiles();
      reachCacheTick = t;
    }

    for (const p of players) {
      if (!p.alive) continue;
      botTurn(g, p, prof, botState.get(p.id), t, reachCache, bfsCache);
    }

    g.tick(dt);
  }

  const reached = (id) => stageStart[id] !== undefined;
  const end = g.status === 'won' ? totalTimeSec : null;
  const length = (from, to) => (reached(from) && to != null ? to - stageStart[from] : null);
  return {
    won: g.status === 'won',
    lossReason: g.lossReason || (g.status === 'playing' ? 'timeout' : null),
    lostIn: g.status === 'won' ? null : reached('bosses') ? 'bosses' : g.stage,
    reached: { gold: reached('gold_defence'), maze: reached('laser_maze'), bosses: reached('bosses') },
    seconds: {
      dungeon: length('dungeon', stageStart.gold_defence),
      gold: length('gold_defence', stageStart.laser_maze),
      maze: length('laser_maze', stageStart.bosses),
      bosses: length('bosses', end),
      total: end,
    },
    deaths: players.reduce((acc, p) => acc + p.stats.deaths, 0),
    bossesBeaten: g.maze ? Math.max(0, g.maze.bossIndex + (g.status === 'won' ? 1 : 0)) : 0,
  };
}

function runCell({ n, skill, runs, seed, level3 }) {
  const res = [];
  for (let i = 0; i < runs; i++) {
    Math.random = mulberry32(seed + i);
    res.push(runOneMatch(n, skill, { level3 }));
  }
  return res;
}

if (!isMainThread) {
  parentPort.postMessage(runCell(workerData));
} else {
  const runs = Math.max(4, Number(process.argv[2]) || 40);
  const level3 = process.argv.includes('--level3');
  const cells = [];
  [1, 2, 4, 8].forEach((n) => Object.keys(PROFILES).forEach((skill, k) => cells.push({ n, skill, runs, level3, seed: 200000 + n * 10000 + k * 1000 })));
  const queue = cells.slice().reverse(); // the biggest teams take longest: start with them
  const lane = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      c.res = await new Promise((resolve, reject) => {
        const w = new Worker(__filename, { workerData: { n: c.n, skill: c.skill, runs: c.runs, seed: c.seed, level3 } });
        w.once('message', resolve);
        w.once('error', reject);
      });
    }
  };
  Promise.all(Array.from({ length: 8 }, lane)).then(() => {
    const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
    const sec = (cell, key) => { const v = avg(cell.res.map((r) => r.seconds[key]).filter((x) => x != null)); return v == null ? '-' : `${Math.round(v)}s`; };
    // Share of the teams that reached a stage and also finished it
    const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '-');
    console.log(`=== Vault Quest ${level3 ? 'level 3' : 'whole-match'} bot playtest: ${runs} runs per row ===`);
    console.log('Each stage: share of the teams that got there and finished it, average length when finished\n');
    console.log('Team | Skill       | First level | Gold stage  | Laser maze  | Three bosses | Whole match | Deaths | Lost in');
    console.log('-----+-------------+-------------+-------------+-------------+--------------+-------------+--------+--------');
    for (const c of cells) {
      const n = (key) => c.res.filter((r) => r.reached[key]).length;
      const won = c.res.filter((r) => r.won).length;
      const lost = {};
      for (const r of c.res) if (r.lostIn) { const k = `${r.lostIn}${r.lossReason === 'timeout' ? ' (time)' : r.lossReason === 'gold_stolen' ? ' (gold)' : ''}`; lost[k] = (lost[k] || 0) + 1; }
      const col = (a, b, key, w) => `${pct(a, b)} ${sec(c, key)}`.padStart(w);
      console.log([
        `${c.n}P`.padEnd(4), c.skill.padEnd(11),
        col(n('gold'), runs, 'dungeon', 11), col(n('maze'), n('gold'), 'gold', 11), col(n('bosses'), n('maze'), 'maze', 11),
        col(won, n('bosses'), 'bosses', 12), col(won, runs, 'total', 11),
        avg(c.res.map((r) => r.deaths)).toFixed(1).padStart(6),
        Object.entries(lost).map(([k, v]) => `${k} ${v}`).join(', ') || 'never',
      ].join(' | '));
    }
  });
}
