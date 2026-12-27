'use strict';

const { MAP_W, MAP_H, BANDIT_TOTAL } = require('./config');

// Tile constants (shared with public/shared.js)
const TILE = {
  FLOOR_MAZE: 0,
  WALL: 1,
  FLOOR_OPEN: 2,
  FLOOR_BATTLE: 3,
  LOCK_GATE: 4,
  IRON_FENCE: 5,
  VAULT: 6,
  START: 7,
  VOID_BLOCK: 8,
  FLOOR_ARENA: 9,
  GOLD_PILE: 10,
  FLOOR_LASER: 11,
  LEVER: 12,
  LASER: 32, // 32 = laser 1, 33 = laser 2, ... Solid until that laser is switched off.
};

// Stage 1: The Dungeon map, hand-drawn after a paper sketch (48 x 27 tiles, fits a 16:9 TV).
// v3+: every corridor, maze path, the diagonal and both gates are 2 tiles wide (players can pass).
//   #  wall            X  dark void corner (the TV puts the join QR code there)
//   ,  open-area floor  .  floor (zone is worked out by flood fill below)  ;  battle-field floor
//   L  Lock gate (3 boss keys)      F  Iron Fence (3 iron keys)      V  Diamond Vault
//   S  Start   c  supply crate   m  minion   b  maze boss   g  iron giant   M  mega boss
const ASCII = [
  '################################################',
  '#,,,,,,,,,,,,,,,,,,,,,,,,,#c...V#.............c#',
  '#,,,,,,,,,,,,,m,,,,,,,,,c,#.....#..............#',
  '#,,,g,##,,,,,,,,,##,,g,,,,#..#######..#######..#',
  '#,,,,,##,,,##,,,,##,,,,,,,#.....#m.............#',
  '#,,,,,,,,,,##,,,,,,,,##,,,#.....#..............#',
  '#,,,,,,,,m,,,,,,,,,,,##,,,####..#######..b..#..#',
  '#,,,,,##,,,,,,,,,,,,,,,,,,#..#........#........#',
  '#,,,,,##,,,,,g,##,,,,,,,m,#..#........#........#',
  '#,c,,,,,,,,,,,,##,,,,,,,,,#..####..#..#######..#',
  '#,,,,,,,,,,,,,,,,,c,,,,,,,#.....#..#........#m.#',
  '#....##,,,,,,,,,,,,,,,,,,,#.....#..#c.......#..#',
  '###....##,,,,,,,,,,,##,,,,#..b..#..#######..#..#',
  '#;;##....##,,,,,,,,,##,,,,#..............#.....#',
  '#;;;;##....##,,,,,,,,,,,,,#............m.#.....#',
  '#;;;;;;FF....##,,,,,,,m,,,#..#######..#..####..#',
  '#;;m;;;;;FF....##,,,,,,,,,#.....#.....#.....#.c#',
  '#;;;;;;;;;;##....##,,,,,,,#.....#.....#.....#..#',
  '#;;;;;m;;;;;m##.m..##,,,,,####..#.....####..####',
  '#;;;;;;;;;;;;;;##....##,,,#.m#.....b.....#.....#',
  '#;c;;;;;;;M;;;;;;##....####..#..........c#.....#',
  '#XXXX;;;;;;;;;;;;####....##..####..####..####..#',
  '#XXXX;;;;;;;;m;;;####.....L........#...........#',
  '#XXXX;m;;;;;;;;;;####.....L...c....#.m.........#',
  '#XXXX;;;;;;;;;c;#####.....################...S.#',
  '#XXXX;;;;;;m;;;###########################.....#',
  '################################################',
];

// Stage 2 (VQ6): Gold Defence Arena (48 x 27 tiles).
//   #  wall    X  dark void corner (join QR code stays here)    .  arena floor
//   G  central Gold Pile (3x3 treasure hoard)    c  supply crate    B  bandit (20 total)
// Bandits breach from 4 outer approaches (NW, NE, W/SW, SE) toward the central Gold Pile.
// Players spawn in a protective ring around the Gold Pile. Every corridor is >= 2 tiles wide.
const GOLD_ASCII = [
  '################################################',
  '#B.B.B...##..........................##...B.B.B#',
  '#..B.B...##..........................##...B.B..#',
  '#........##........c........c........##........#',
  '#..............................................#',
  '#......................###.....................#',
  '#......................###.....................#',
  '#..............##..............##..............#',
  '#..............##..............##..............#',
  '#..............................................#',
  '#..............................................#',
  '#..............................................#',
  '#......##.............GGG..............##......#',
  '#..c...##.............GGG..............##...c..#',
  '#......##.............GGG..............##......#',
  '#..............................................#',
  '#B.B...........................................#',
  '#..B...........##..............##..............#',
  '#..............##..............##..............#',
  '#...B..........................................#',
  '#......................###.....................#',
  '#XXXX..................###.....................#',
  '#XXXX...B......................................#',
  '#XXXX..............c........c........##..B.B...#',
  '#XXXX................................##.B.B.B..#',
  '#XXXX................................##........#',
  '################################################',
];

// Stage 3: the laser maze (48 x 27 tiles).
//   #  wall    X  dark void corner (join QR code)    .  floor    S  start    c  supply crate
//   1 2 3  laser barrier    G  maze guard    l  lever    M  where the bosses appear
// The lasers cut the map into zones. The guards and levers of zone 1 switch off laser 1, and so on;
// the zone behind the last laser is the boss room. Moving a letter here is all it takes to change a quest.
const LASER_ASCII = [
  '################################################',
  '#............1..#..................l....#......#',
  '#............1..#.......................#....l.#',
  '#..G......G..#..#######..#############..####...#',
  '#..########..#..#c....#..#.....#.....#.....#...#',
  '#............#..#.....#..#.....#.....#.....#...#',
  '#......c.....#..#..#..#..#..#..#..#..####..#...#',
  '########.....#.....#........#.....#........#...#',
  '#............#.....#........#..c..#........#...#',
  '#..G.........#..#..#..####..#..#############...#',
  '#....#########.....#...l....#..................#',
  '#............#.....#........#...............c..#',
  '#............################22#################',
  '#..####......#l....#........#...#..............#',
  '#..####......#.....#........#...#..c.........c.#',
  '#............####..#..#..#..#...#..............#',
  '#.........G..#........#.G#......#....#....#....#',
  '#########....#........#..#....c.#..............#',
  '#............#..#######..####...#..............#',
  '#............#.....#........#...#........M.....#',
  '#####........#..c..#......G.#...#..............#',
  '#XXXX#.......#..####..####..#...#..............#',
  '#XXXX#.......#...........#......#....#....#....#',
  '#XXXX#..S....#...........#......3..............#',
  '#XXXX#.......#......G....#......3............c.#',
  '#XXXX#.......#l..........#......#..............#',
  '################################################',
];

function idx(x, y) {
  return y * MAP_W + x;
}

function inBounds(x, y) {
  return x >= 0 && x < MAP_W && y >= 0 && y < MAP_H;
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function buildMap() {
  if (ASCII.length !== MAP_H || ASCII.some((r) => r.length !== MAP_W)) {
    throw new Error(`Map ASCII must be ${MAP_W} x ${MAP_H}`);
  }
  const grid = new Uint8Array(MAP_W * MAP_H);
  const FLOOR_UNKNOWN = 255;
  let startPos = null;
  let vaultPos = null;
  let megaBoss = null;
  const lockTiles = [];
  const ironFenceTiles = [];
  const bosses = [];
  const ironGiants = [];
  const minions = [];
  const crates = [];

  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const ch = ASCII[y][x];
      let t = FLOOR_UNKNOWN;
      switch (ch) {
        case '#': t = TILE.WALL; break;
        case 'X': t = TILE.VOID_BLOCK; break;
        case ';': t = TILE.FLOOR_BATTLE; break;
        case 'L': t = TILE.LOCK_GATE; lockTiles.push({ x, y }); break;
        case 'F': t = TILE.IRON_FENCE; ironFenceTiles.push({ x, y }); break;
        case 'V': t = TILE.VAULT; vaultPos = { x, y }; break;
        case 'S': t = TILE.START; startPos = { x, y }; break;
        case 'c': crates.push({ x, y }); break;
        case 'm': minions.push({ x, y }); break;
        case 'b': bosses.push({ x, y }); break;
        case 'g': ironGiants.push({ x, y }); break;
        case 'M': megaBoss = { x, y }; break;
        default: break; // ',' and '.' floor
      }
      grid[idx(x, y)] = t;
    }
  }

  // Work out floor zones by flood fill with both gates closed:
  // reachable from Start = maze, reachable from the Mega Boss = battle field, the rest = open area.
  const passable = (t) => t !== TILE.WALL && t !== TILE.VOID_BLOCK && t !== TILE.LOCK_GATE && t !== TILE.IRON_FENCE;
  const flood = (from) => {
    const seen = new Uint8Array(MAP_W * MAP_H);
    const q = [from];
    seen[idx(from.x, from.y)] = 1;
    while (q.length) {
      const p = q.pop();
      for (const [dx, dy] of DIRS) {
        const nx = p.x + dx;
        const ny = p.y + dy;
        if (!inBounds(nx, ny) || seen[idx(nx, ny)] || !passable(grid[idx(nx, ny)])) continue;
        seen[idx(nx, ny)] = 1;
        q.push({ x: nx, y: ny });
      }
    }
    return seen;
  };
  const mazeSeen = flood(startPos);
  const battleSeen = flood(megaBoss);
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] !== FLOOR_UNKNOWN) continue;
    grid[i] = mazeSeen[i] ? TILE.FLOOR_MAZE : battleSeen[i] ? TILE.FLOOR_BATTLE : TILE.FLOOR_OPEN;
  }

  // Start pad: Start + the floor tiles around it (enemies never step on it)
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = startPos.x + dx;
      const y = startPos.y + dy;
      if (inBounds(x, y) && grid[idx(x, y)] === TILE.FLOOR_MAZE) grid[idx(x, y)] = TILE.START;
    }
  }
  // Spawn tiles for P1..P8: the 8 nearest walkable tiles to Start
  const startSpawns = [];
  {
    const seen = new Set([`${startPos.x},${startPos.y}`]);
    const q = [startPos];
    while (q.length && startSpawns.length < 8) { // one start tile per player slot (P1-P8)
      const p = q.shift();
      startSpawns.push(p);
      for (const [dx, dy] of DIRS) {
        const nx = p.x + dx;
        const ny = p.y + dy;
        const k = `${nx},${ny}`;
        if (seen.has(k) || !inBounds(nx, ny) || !passable(grid[idx(nx, ny)])) continue;
        seen.add(k);
        q.push({ x: nx, y: ny });
      }
    }
  }

  const mapMinions = [];
  const battleMinions = [];
  for (const m of minions) {
    if (grid[idx(m.x, m.y)] === TILE.FLOOR_BATTLE) battleMinions.push({ ...m, zone: 'battle' });
    else mapMinions.push({ ...m, zone: grid[idx(m.x, m.y)] === TILE.FLOOR_MAZE ? 'maze' : 'open' });
  }

  // Portal spawns in the Vault room once the Diamond Vault is opened
  const portalPos = { x: vaultPos.x - 2, y: vaultPos.y + 1 };

  return {
    id: 'dungeon',
    stage: 'dungeon',
    width: MAP_W,
    height: MAP_H,
    grid,
    startPos,
    startSpawns,
    vaultPos,
    portalPos,
    goldPos: null,
    goldTiles: [],
    lockTiles,
    ironFenceTiles,
    spawns: {
      bosses,
      ironGiants,
      megaBoss,
      mapMinions,
      battleMinions,
      bandits: [],
      crates,
    },
  };
}

function buildGoldMap() {
  if (GOLD_ASCII.length !== MAP_H || GOLD_ASCII.some((r) => r.length !== MAP_W)) {
    throw new Error(`Gold map ASCII must be ${MAP_W} x ${MAP_H}`);
  }
  const grid = new Uint8Array(MAP_W * MAP_H);
  const goldTiles = [];
  const bandits = [];
  const crates = [];

  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const ch = GOLD_ASCII[y][x];
      let t = TILE.FLOOR_ARENA;
      switch (ch) {
        case '#': t = TILE.WALL; break;
        case 'X': t = TILE.VOID_BLOCK; break;
        case 'G': t = TILE.GOLD_PILE; goldTiles.push({ x, y }); break;
        case 'B': bandits.push({ x, y }); break;
        case 'c': crates.push({ x, y }); break;
        default: break;
      }
      grid[idx(x, y)] = t;
    }
  }

  const goldPos = {
    x: Math.round(goldTiles.reduce((a, p) => a + p.x, 0) / goldTiles.length),
    y: Math.round(goldTiles.reduce((a, p) => a + p.y, 0) / goldTiles.length),
  };

  // 8 player spawn points in a defensive ring around the Gold Pile
  const ringOffsets = [
    [0, -3], [3, 0], [0, 3], [-3, 0],
    [3, -3], [3, 3], [-3, 3], [-3, -3],
  ];
  const startSpawns = ringOffsets.map(([ox, oy]) => ({ x: goldPos.x + ox, y: goldPos.y + oy }));

  return {
    id: 'gold_defence',
    stage: 'gold_defence',
    width: MAP_W,
    height: MAP_H,
    grid,
    startPos: startSpawns[0],
    startSpawns,
    vaultPos: null,
    portalPos: null,
    goldPos,
    goldTiles,
    lockTiles: [],
    ironFenceTiles: [],
    spawns: {
      bosses: [],
      ironGiants: [],
      megaBoss: null,
      mapMinions: [],
      battleMinions: [],
      bandits,
      crates,
    },
  };
}

// All tiles reachable from one tile (4 directions), as a Uint8Array of 0/1.
function floodFrom(grid, from, opts = {}) {
  const seen = new Uint8Array(MAP_W * MAP_H);
  const q = [from.x, from.y];
  seen[idx(from.x, from.y)] = 1;
  for (let head = 0; head < q.length; head += 2) {
    for (const [dx, dy] of DIRS) {
      const nx = q[head] + dx, ny = q[head + 1] + dy;
      if (!inBounds(nx, ny) || seen[idx(nx, ny)] || !isTileWalkable(grid, nx, ny, opts)) continue;
      seen[idx(nx, ny)] = 1;
      q.push(nx, ny);
    }
  }
  return seen;
}

// The n nearest tiles around a point inside one zone: one spawn tile per player slot.
function spawnTilesAround(from, n, allowed) {
  const out = [];
  const seen = new Set([idx(from.x, from.y)]);
  const q = [from];
  while (q.length && out.length < n) {
    const p = q.shift();
    out.push({ x: p.x, y: p.y });
    for (const [dx, dy] of DIRS) {
      const x = p.x + dx, y = p.y + dy;
      if (!inBounds(x, y) || seen.has(idx(x, y)) || !allowed(x, y)) continue;
      seen.add(idx(x, y));
      q.push({ x, y });
    }
  }
  return out;
}

function buildLaserMap() {
  if (LASER_ASCII.length !== MAP_H || LASER_ASCII.some((r) => r.length !== MAP_W)) {
    throw new Error(`Laser map ASCII must be ${MAP_W} x ${MAP_H}`);
  }
  const grid = new Uint8Array(MAP_W * MAP_H);
  const lasers = []; // [{ id, tiles }]
  const found = { G: [], l: [], c: [], S: [], M: [] };
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const ch = LASER_ASCII[y][x];
      let t = TILE.FLOOR_LASER;
      if (ch === '#') t = TILE.WALL;
      else if (ch === 'X') t = TILE.VOID_BLOCK;
      else if (ch === 'l') t = TILE.LEVER;
      else if (ch >= '1' && ch <= '9') {
        const id = Number(ch) - 1;
        t = TILE.LASER + id;
        (lasers[id] = lasers[id] || { id, tiles: [] }).tiles.push({ x, y });
      }
      if (found[ch]) found[ch].push({ x, y });
      grid[idx(x, y)] = t;
    }
  }

  // Walk from the start through one laser after the other to find the zones, their quests and entrances.
  const startPos = found.S[0];
  const zones = [];
  let entry = startPos;
  let before = new Uint8Array(MAP_W * MAP_H);
  for (let z = 0; z <= lasers.length; z++) {
    const lasersOff = lasers.map((l) => l.id < z);
    const seen = floodFrom(grid, startPos, { lasersOff });
    if (z > 0) {
      // Entrance: floor right behind the laser that has just gone off
      const t = lasers[z - 1].tiles;
      const next = t.flatMap((p) => DIRS.map(([dx, dy]) => ({ x: p.x + dx, y: p.y + dy })))
        .find((p) => inBounds(p.x, p.y) && seen[idx(p.x, p.y)] && !before[idx(p.x, p.y)] && grid[idx(p.x, p.y)] < TILE.LASER);
      if (!next) throw new Error(`Laser map: nothing new behind laser ${z}`);
      entry = next;
    }
    const isNew = (p) => seen[idx(p.x, p.y)] && !before[idx(p.x, p.y)];
    const prev = before;
    zones.push({
      spawns: spawnTilesAround(entry, 8, (x, y) => seen[idx(x, y)] && !prev[idx(x, y)] && grid[idx(x, y)] === TILE.FLOOR_LASER),
      guards: found.G.filter(isNew),
      levers: found.l.filter(isNew),
    });
    before = seen;
  }

  return {
    id: 'laser_maze',
    stage: 'laser_maze',
    width: MAP_W,
    height: MAP_H,
    grid,
    startPos,
    startSpawns: zones[0].spawns,
    vaultPos: null,
    portalPos: null,
    goldPos: null,
    goldTiles: [],
    lockTiles: [],
    ironFenceTiles: [],
    lasers,
    zones,
    bossPos: found.M[0],
    labels: [ // faint names on the TV map: { text, x, y } in tiles
      { text: 'THE LASER MAZE', x: 24, y: 0.5 },
      { text: 'BOSS ROOM', x: found.M[0].x - 0.5, y: MAP_H - 0.5 },
    ],
    spawns: { crates: found.c },
  };
}

// lasersOff[i] = laser i+1 is off (its tiles are plain floor then)
function isTileWalkable(grid, x, y, { lockOpen = false, ironFenceOpen = false, lasersOff = null } = {}) {
  if (!inBounds(x, y)) return false;
  const t = grid[idx(x, y)];
  if (t === TILE.WALL || t === TILE.VOID_BLOCK) return false;
  if (t >= TILE.LASER) return Boolean(lasersOff && lasersOff[t - TILE.LASER]);
  if (t === TILE.LOCK_GATE && !lockOpen) return false;
  if (t === TILE.IRON_FENCE && !ironFenceOpen) return false;
  return true;
}

// Check 2-tile-wide corridors on a grid (every walkable tile sits in at least one 2x2 walkable block)
function checkTwoWide(grid, opts = { lockOpen: true, ironFenceOpen: true }) {
  const open = (x, y) => isTileWalkable(grid, x, y, opts);
  const narrow = [];
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      if (!open(x, y)) continue;
      const inBlock = [[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([ox, oy]) =>
        open(x + ox, y + oy) && open(x + ox + 1, y + oy) && open(x + ox, y + oy + 1) && open(x + ox + 1, y + oy + 1));
      if (!inBlock) narrow.push(`${x},${y}`);
    }
  }
  return narrow;
}

function validateGoldMap(goldData = buildGoldMap()) {
  const fail = (msg) => { throw new Error(`Gold map: ${msg}`); };
  if (goldData.width !== MAP_W || goldData.height !== MAP_H) fail('Size mismatch');
  if (goldData.goldTiles.length < 4) fail('Gold pile missing');
  if (goldData.spawns.bandits.length !== BANDIT_TOTAL) fail(`Expected ${BANDIT_TOTAL} bandits, got ${goldData.spawns.bandits.length}`);
  if (goldData.startSpawns.length < 8) fail('Need 8 player spawn tiles');

  // BFS from gold pile center
  const visited = new Uint8Array(MAP_W * MAP_H);
  const q = [goldData.goldPos.x, goldData.goldPos.y];
  visited[idx(goldData.goldPos.x, goldData.goldPos.y)] = 1;
  for (let head = 0; head < q.length; head += 2) {
    const cx = q[head], cy = q[head + 1];
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (!inBounds(nx, ny)) continue;
      const id = idx(nx, ny);
      if (visited[id] || !isTileWalkable(goldData.grid, nx, ny)) continue;
      visited[id] = 1;
      q.push(nx, ny);
    }
  }
  const has = (p) => visited[idx(p.x, p.y)] === 1;
  for (const s of goldData.startSpawns) if (!has(s)) fail(`Unreachable player spawn at ${s.x},${s.y}`);
  for (const b of goldData.spawns.bandits) if (!has(b)) fail(`Unreachable bandit spawn at ${b.x},${b.y}`);
  for (const c of goldData.spawns.crates) if (!has(c)) fail(`Unreachable crate at ${c.x},${c.y}`);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      if (isTileWalkable(goldData.grid, x, y) && !has({ x, y })) fail(`Unreachable floor at ${x},${y}`);
    }
  }
  const narrow = checkTwoWide(goldData.grid);
  if (narrow.length) fail(`1-tile-wide path at ${narrow.join(' ')}`);

  return {
    ok: true,
    banditCount: goldData.spawns.bandits.length,
    crateCount: goldData.spawns.crates.length,
    goldPos: goldData.goldPos,
  };
}

// The laser maze: zones open one by one, everything is reachable, nothing leaks, corridors are 2 wide.
function validateLaserMap(m = buildLaserMap()) {
  const fail = (msg) => { throw new Error(`Laser map: ${msg}`); };
  if (!m.startPos || !m.bossPos) fail('Start or boss tile missing');
  if (!m.lasers.length) fail('No lasers');
  const all = m.lasers.map(() => true);
  for (let z = 0; z <= m.lasers.length; z++) {
    const lasersOff = m.lasers.map((l) => l.id < z);
    const seen = floodFrom(m.grid, m.startPos, { lasersOff });
    const zone = m.zones[z];
    if (zone.spawns.length < 8) fail(`Zone ${z + 1} has only ${zone.spawns.length} spawn tiles`);
    for (const p of [...zone.spawns, ...zone.guards, ...zone.levers]) {
      if (!seen[idx(p.x, p.y)]) fail(`Zone ${z + 1}: ${p.x},${p.y} not reachable`);
    }
    if (z < m.lasers.length) {
      if (!zone.guards.length && !zone.levers.length) fail(`Zone ${z + 1} has no quest`);
      if (m.lasers[z].tiles.length < 2) fail(`Laser ${z + 1} must be at least 2 tiles wide`);
      if (seen[idx(m.bossPos.x, m.bossPos.y)]) fail(`Boss room open before laser ${z + 1} is off`);
      for (const later of m.zones.slice(z + 1)) {
        for (const p of [...later.spawns, ...later.guards, ...later.levers]) {
          if (seen[idx(p.x, p.y)]) fail(`Leak: ${p.x},${p.y} reachable before laser ${z + 1} is off`);
        }
      }
    }
  }
  const seen = floodFrom(m.grid, m.startPos, { lasersOff: all });
  if (!seen[idx(m.bossPos.x, m.bossPos.y)]) fail('Boss room not reachable');
  for (const c of m.spawns.crates) if (!seen[idx(c.x, c.y)]) fail(`Unreachable crate at ${c.x},${c.y}`);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      if (isTileWalkable(m.grid, x, y, { lasersOff: all }) && !seen[idx(x, y)]) fail(`Unreachable floor at ${x},${y}`);
    }
  }
  const narrow = checkTwoWide(m.grid, { lasersOff: all });
  if (narrow.length) fail(`1-tile-wide path at ${narrow.join(' ')}`);
  return {
    ok: true,
    lasers: m.lasers.length,
    guards: m.zones.map((z) => z.guards.length),
    levers: m.zones.map((z) => z.levers.length),
  };
}

// BFS check that the map forces the 3-stage route from Start, plus Gold Defence arena check
function validateMap(mapData = buildMap()) {
  const bfs = (lockOpen, ironFenceOpen) => {
    const visited = new Uint8Array(MAP_W * MAP_H);
    const q = [mapData.startPos.x, mapData.startPos.y];
    visited[idx(mapData.startPos.x, mapData.startPos.y)] = 1;
    let head = 0;
    while (head < q.length) {
      const cx = q[head++];
      const cy = q[head++];
      for (const [dx, dy] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!inBounds(nx, ny)) continue;
        const id = idx(nx, ny);
        if (visited[id]) continue;
        if (!isTileWalkable(mapData.grid, nx, ny, { lockOpen, ironFenceOpen })) continue;
        visited[id] = 1;
        q.push(nx, ny);
      }
    }
    return visited;
  };

  const has = (vis, p) => vis[idx(p.x, p.y)] === 1;
  const near = (vis, tiles) => tiles.some(({ x, y }) =>
    DIRS.some(([dx, dy]) => inBounds(x + dx, y + dy) && vis[idx(x + dx, y + dy)] === 1)
  );
  const { spawns } = mapData;
  const fail = (msg) => { throw new Error(msg); };

  if (mapData.width !== MAP_W || mapData.height !== MAP_H) fail('Map size mismatch');
  if (spawns.bosses.length !== 3) fail(`Expected 3 maze bosses, got ${spawns.bosses.length}`);
  if (spawns.ironGiants.length < 2 || spawns.ironGiants.length > 3) fail('Expected 2-3 iron giants');
  if (!spawns.megaBoss) fail('Mega Boss missing');
  if (!mapData.lockTiles.length) fail('Lock missing');
  if (!mapData.ironFenceTiles.length) fail('Iron Fence missing');
  if (!mapData.vaultPos) fail('Vault missing');
  if (!mapData.portalPos || !isTileWalkable(mapData.grid, mapData.portalPos.x, mapData.portalPos.y)) fail('Portal tile invalid');
  if (mapData.startSpawns.length < 8) fail('Not enough spawn tiles around Start (one per player slot, P1-P8)');

  // Stage 1: before the Lock opens
  const s1 = bfs(false, false);
  spawns.bosses.forEach((b, i) => { if (!has(s1, b)) fail(`Stage 1 failed: Boss ${i + 1} not reachable from Start`); });
  if (!near(s1, mapData.lockTiles)) fail('Stage 1 failed: Lock gate not reachable from Start');
  if (!has(s1, mapData.vaultPos)) fail('Stage 1 failed: Diamond Vault not reachable inside maze');
  if (!has(s1, mapData.portalPos)) fail('Stage 1 failed: Portal tile not reachable inside maze');
  spawns.ironGiants.forEach((g, i) => { if (has(s1, g)) fail(`Stage 1 leak: Iron Giant ${i + 1} reachable BEFORE Lock opens`); });
  if (has(s1, spawns.megaBoss)) fail('Stage 1 leak: Mega Boss reachable BEFORE Lock opens');
  if (near(s1, mapData.ironFenceTiles)) fail('Stage 1 leak: Iron Fence reachable BEFORE Lock opens');

  // Stage 2: Lock open, Iron Fence closed
  const s2 = bfs(true, false);
  spawns.ironGiants.forEach((g, i) => { if (!has(s2, g)) fail(`Stage 2 failed: Iron Giant ${i + 1} not reachable after Lock opens`); });
  if (!near(s2, mapData.ironFenceTiles)) fail('Stage 2 failed: Iron Fence not reachable after Lock opens');
  if (has(s2, spawns.megaBoss)) fail('Stage 2 leak: Mega Boss reachable BEFORE Iron Fence opens');
  spawns.battleMinions.forEach((m, i) => { if (has(s2, m)) fail(`Stage 2 leak: battle minion ${i + 1} reachable BEFORE Iron Fence opens`); });

  // Stage 3: both gates open
  const s3 = bfs(true, true);
  if (!has(s3, spawns.megaBoss)) fail('Stage 3 failed: Mega Boss not reachable after Iron Fence opens');
  for (const list of [spawns.mapMinions, spawns.battleMinions, spawns.crates]) {
    for (const p of list) if (!has(s3, p)) fail(`Unreachable spawn at ${p.x},${p.y}`);
  }
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      if (isTileWalkable(mapData.grid, x, y, { lockOpen: true, ironFenceOpen: true }) && !has(s3, { x, y })) {
        fail(`Unreachable floor tile at ${x},${y}`);
      }
    }
  }

  const narrow = checkTwoWide(mapData.grid);
  if (narrow.length) fail(`1-tile-wide path at ${narrow.join(' ')}`);
  if (mapData.lockTiles.length < 2 || mapData.ironFenceTiles.length < 2) fail('Gates must be at least 2 tiles wide');

  const gold = validateGoldMap();
  const laser = validateLaserMap();

  return {
    ok: true,
    size: `${MAP_W}x${MAP_H}`,
    bossCount: spawns.bosses.length,
    ironGiantCount: spawns.ironGiants.length,
    mapMinionCount: spawns.mapMinions.length,
    battleMinionCount: spawns.battleMinions.length,
    crateCount: spawns.crates.length,
    goldBandits: gold.banditCount,
    goldCrates: gold.crateCount,
    lasers: laser.lasers,
    laserGuards: laser.guards,
    laserLevers: laser.levers,
  };
}

module.exports = {
  TILE,
  ASCII,
  GOLD_ASCII,
  LASER_ASCII,
  idx,
  inBounds,
  buildMap,
  buildGoldMap,
  buildLaserMap,
  floodFrom,
  isTileWalkable,
  validateMap,
  validateGoldMap,
  validateLaserMap,
};
