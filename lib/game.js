'use strict';

const crypto = require('crypto');
const cfg = require('./config');
const { TILE, idx, inBounds, isTileWalkable } = require('./map');
const { STAGES, stageById, nextStage } = require('./stages');

const SQRT1_2 = Math.SQRT1_2;
const DIR_VECTORS = {
  up:           { dx: 0,        dy: -1 },
  down:         { dx: 0,        dy: 1 },
  left:         { dx: -1,       dy: 0 },
  right:        { dx: 1,        dy: 0 },
  'up-left':    { dx: -SQRT1_2, dy: -SQRT1_2 },
  'up-right':   { dx: SQRT1_2,  dy: -SQRT1_2 },
  'down-left':  { dx: -SQRT1_2, dy: SQRT1_2 },
  'down-right': { dx: SQRT1_2,  dy: SQRT1_2 },
};

const CARDINAL_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const EIGHT_DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

class GameEngine {
  constructor({ onWin = null } = {}) {
    this.onWin = onWin; // called once with the run summary when the match is won
    this.maps = new Map(STAGES.map((s) => [s.id, s.buildMap()])); // stage id -> map
    this.map = this.maps.get('dungeon');
    this.mapVersion = 1;
    this.nextEntityId = 1;
    this.players = new Map();     // slotId (1..MAX_PLAYERS) -> player object
    this.tokenToSlot = new Map(); // token -> slotId
    this.goldDist = null;
    this.resetWorld({ keepPlayers: false });
  }

  resetWorld({ keepPlayers = true } = {}) {
    this.tickCount = 0;
    this.stage = 'dungeon'; // an id from lib/stages.js
    this.map = this.maps.get('dungeon');
    this.mapVersion++;
    this.goldDist = null;

    // The run clock starts when the first player is in (not while the TV sits in the lobby).
    this.startedAt = keepPlayers && this.players.size > 0 ? Date.now() : null;
    this.endedAt = null;
    this.lastRun = null;
    this.lossReason = null; // null | 'all_down' | 'gold_stolen'
    this.nextCrateIn = cfg.CRATE_SPAWN_SECONDS;
    this.status = 'playing'; // 'playing' | 'won' | 'lost'
    this.lockOpen = false;
    this.ironFenceOpen = false;
    this.vaultOpen = false;
    this.portal = null;      // spawned when vault opens: { x, y, triggeredBy, countdown, duration, lastBeepSec }
    this.goldHp = cfg.GOLD_MAX_HP;
    this.goldMaxHp = cfg.GOLD_MAX_HP;
    this.goldWarnCd = 0;
    this.frozen = false;   // debug action 'freeze': the game stands still for a screenshot
    this.thanks = null;    // villagers after the gold stage: { countdown, duration, villagers }
    this.maze = null;      // level 3: { lasersOff, quests, levers, bossIndex, bossIn }
    this.teamKeys = { boss: 0, iron: 0, diamond: 0 };
    this.dungeonHpScale = 1;

    this.enemies = [];
    this.crates = [];
    this.drops = [];
    this.arrows = [];
    this.effects = [];
    this.banners = [];
    this.sfxQueue = [];

    if (!keepPlayers) {
      this.players.clear();
      this.tokenToSlot.clear();
    }

    this.dungeonHpScale = this._targetDungeonHpScale();

    // Spawn dungeon enemies
    for (const b of this.map.spawns.bosses) this._spawnEnemy('boss', b.x, b.y);
    for (const g of this.map.spawns.ironGiants) this._spawnEnemy('iron_giant', g.x, g.y);
    this._spawnEnemy('mega_boss', this.map.spawns.megaBoss.x, this.map.spawns.megaBoss.y);
    for (const m of this.map.spawns.mapMinions) this._spawnEnemy('minion', m.x, m.y);
    for (const m of this.map.spawns.battleMinions) this._spawnEnemy('minion', m.x, m.y);

    // Spawn supply crates
    for (const c of this.map.spawns.crates) {
      this.crates.push({ id: this.nextEntityId++, x: c.x, y: c.y, opened: false });
    }

    if (keepPlayers) {
      for (const p of this.players.values()) {
        this._resetPlayerForNewMatch(p);
      }
    }
  }

  _targetDungeonHpScale() {
    const n = Math.max(1, this.players.size);
    return +(1 + Math.max(0, n - 2) * cfg.DUNGEON_HP_SCALE_PER_EXTRA_PLAYER).toFixed(3);
  }

  // If more players join mid-dungeon, gently scale up living dungeon enemies (never bandits)
  _maybeScaleDungeonEnemies() {
    if (this.stage !== 'dungeon') return;
    const target = this._targetDungeonHpScale();
    if (target <= this.dungeonHpScale) return;
    const ratio = target / this.dungeonHpScale;
    this.dungeonHpScale = target;
    for (const e of this.enemies) {
      if (!e.alive || e.type === 'bandit') continue;
      e.maxHp = Math.round(e.baseMaxHp * target);
      e.hp = Math.min(e.maxHp, +(e.hp * ratio).toFixed(2));
    }
  }

  _enemyHpScale(type) {
    if (type === 'bandit') return 1;
    if (this.stage === 'laser_maze') {
      const n = this.players.size;
      return n <= 1 ? cfg.LASER_HP_SOLO : 1 + (n - 2) * cfg.LASER_HP_SCALE_PER_EXTRA_PLAYER;
    }
    return this.dungeonHpScale;
  }

  _spawnEnemy(type, x, y, extra = {}) {
    const def = cfg.ENEMY_TYPES[type];
    const scale = this._enemyHpScale(type);
    const maxHp = Math.round(def.maxHp * scale);
    this.enemies.push({
      id: this.nextEntityId++,
      type,
      x,
      y,
      rx: x,
      ry: y,
      homeX: x,
      homeY: y,
      baseMaxHp: def.maxHp,
      hp: maxHp,
      maxHp,
      damage: def.damage,
      speed: 1 / def.stepSeconds, // tiles per second
      radius: def.radius || 0.34,
      cleave: Boolean(def.cleave),
      windupTime: def.windup,
      windup: 0,
      windupTargetId: null,
      aggroRange: def.aggroRange,
      leashRange: def.leashRange,
      attackCooldown: def.attackCooldown,
      dropKey: def.dropKey,
      attackCd: 0.35 + Math.random() * 0.35,
      wanderCd: 1.4 + Math.random() * 2.0,
      wanderDx: 0,
      wanderDy: 0,
      wanderTimer: 0,
      hurtFlash: 0,
      telegraph: 0,
      alive: true,
      // Bandit AI state
      aiState: type === 'bandit' ? 'to_gold' : 'idle', // 'to_gold' | 'stealing' | 'aggro'
      aggroTargetId: null,
      aggroTimer: 0,
      stealing: false,
      pathCache: null,
      ...extra,
    });
    return this.enemies[this.enemies.length - 1];
  }

  _spawnCoordsForSlot(slotId) {
    // Level 3: come back at the start of the newest open zone; everything behind it is connected.
    const spawns = this.maze ? this.map.zones[this._mazeZone()].spawns : this.map.startSpawns;
    const sp = spawns[(slotId - 1) % spawns.length] || this.map.startPos;
    return { x: sp.x, y: sp.y };
  }

  _resetPlayerForNewMatch(p) {
    const sp = this._spawnCoordsForSlot(p.id);
    p.x = sp.x;
    p.y = sp.y;
    p.rx = sp.x;
    p.ry = sp.y;
    p.facingX = 0;
    p.facingY = -1;
    p.moveX = 0;
    p.moveY = 0;
    p.distAccum = 0;
    p.stepCount = 0;
    p.hp = cfg.PLAYER_MAX_HP;
    p.maxHp = cfg.PLAYER_MAX_HP;
    p.revivesLeft = cfg.PLAYER_MAX_REVIVES;
    p.alive = true;
    p.invulnTimer = cfg.PLAYER_RESPAWN_INVULN;
    p.meleeCd = 0;
    p.bowCd = 0;
    p.hurtFlash = 0;
    p.items = this._starterItems();
    p.consumables = { medkit: 0, speed: 0, strength: 0 };
    p.buffs = { speed: 0, strength: 0 };
    p.stats = { kills: 0, deaths: 0, cratesOpened: 0, damageDealt: 0 };
    p.toast = null;
  }

  // Wooden armour, or the stage's own gear for players who come back or join late
  _starterItems() {
    const gear = { armour: cfg.PLAYER_START_ARMOUR, ...stageById(this.stage).respawnGear };
    return Object.entries(gear).map(([kind, tier]) => ({ id: this.nextEntityId++, kind, tier }));
  }

  _armourTier(p) {
    const a = this.getEquippedAndExtras(p).equipped.armour;
    return a ? a.tier : cfg.PLAYER_START_ARMOUR;
  }

  _rank(item) {
    return item ? cfg.TIER_META[item.tier].rank : 0;
  }

  // Gear from a crate, the floor or the debug hook. A better piece is put on and the old one falls to the
  // floor beside the player (VQ11). An equal or worse one goes to the bag, for the DROP button.
  _giveItem(player, item, { verb = 'Equipped', extraVerb = 'Extra' } = {}) {
    const before = this.getEquippedAndExtras(player).equipped[item.kind];
    const label = `${cfg.TIER_META[item.tier].label} ${item.kind}`;
    const upgraded = this._rank(item) > this._rank(before);
    player.items.push(item);
    let text = upgraded ? `${verb} ${label}!` : `${extraVerb} ${label} (Drop for team)`;
    if (upgraded && before && this._dropOldGear(player, before)) {
      text = `${verb} ${label}! Old ${cfg.TIER_META[before.tier].label} ${before.kind} is on the floor`;
    }
    this._setPlayerToast(player, text);
    return { upgraded, label, text };
  }

  // Everybody starts and comes back with wooden armour, so nobody could ever use a dropped one.
  _isWorthDropping(item) {
    return !(item.kind === 'armour' && this._rank(item) <= cfg.TIER_META[cfg.PLAYER_START_ARMOUR].rank);
  }

  _dropOldGear(player, item) {
    player.items = player.items.filter((it) => it.id !== item.id);
    if (!this._isWorthDropping(item)) return false;
    const t = this._freeTileNear(player.rx, player.ry, { avoid: [{ x: player.rx, y: player.ry }] });
    this.drops.push({ id: this.nextEntityId++, x: t.x, y: t.y, kind: 'item', item, ignorePlayerId: null, ignoreTimer: 0 });
    const meta = cfg.TIER_META[item.tier];
    this._addEffect({ type: 'burst', x: t.x, y: t.y, color: meta.color, ttl: 0.45 });
    this._addEffect({ type: 'popup', x: t.x, y: t.y - 0.5, text: `${meta.label} ${item.kind}`, color: meta.color, ttl: 1.6 });
    this._queueSfx('drop');
    return true;
  }

  // The nearest free floor tile, found by walking: never in a wall or behind a closed gate.
  // With avoidPlayers also not where somebody stands (a drop may lie at another player's feet).
  _freeTileNear(x0, y0, { avoidPlayers = false, avoid = [] } = {}) {
    const start = { x: Math.round(x0), y: Math.round(y0) };
    const taken = new Set();
    const mark = (x, y) => taken.add(idx(Math.round(x), Math.round(y)));
    for (const d of this.drops) mark(d.x, d.y);
    for (const c of this.crates) if (!c.opened) mark(c.x, c.y);
    if (this.portal) mark(this.portal.x, this.portal.y);
    if (this.map.vaultPos) mark(this.map.vaultPos.x, this.map.vaultPos.y);
    if (this.maze) for (const l of this.maze.levers) mark(l.x, l.y);
    if (avoidPlayers) for (const p of this.players.values()) if (p.alive) mark(p.rx, p.ry);
    for (const t of avoid) mark(t.x, t.y);
    const seen = new Set([idx(start.x, start.y)]);
    const q = [start];
    for (let head = 0; head < q.length && head < 200; head++) {
      const t = q[head];
      if (!taken.has(idx(t.x, t.y))) return t;
      for (const [dx, dy] of CARDINAL_DIRS) {
        const x = t.x + dx, y = t.y + dy;
        if (!this.isWalkable(x, y) || seen.has(idx(x, y))) continue;
        seen.add(idx(x, y));
        q.push({ x, y });
      }
    }
    return start;
  }

  _giveConsumable(player, kind, count = 1) {
    const meta = cfg.CONSUMABLE_META[kind];
    if (!meta) return null;
    player.consumables[kind] = (player.consumables[kind] || 0) + count;
    let text;
    if (kind === 'medkit') text = `Found Medkit (+${meta.heal} ♥) — tap to heal!`;
    else if (kind === 'speed') text = `Found Speed Potion (1.5× speed, ${meta.duration}s)!`;
    else text = `Found Strength Potion (1.5× dmg, ${meta.duration}s)!`;
    this._setPlayerToast(player, text);
    return { label: meta.label, color: meta.color, text };
  }

  isWalkable(x, y) {
    return isTileWalkable(this.map.grid, Math.round(x), Math.round(y), {
      lockOpen: this.lockOpen,
      ironFenceOpen: this.ironFenceOpen,
      lasersOff: this.maze ? this.maze.lasersOff : null,
    });
  }

  _isSolidTile(tx, ty, avoidStart = false) {
    if (!this.isWalkable(tx, ty)) return true;
    if (avoidStart && this.map.grid[idx(tx, ty)] === TILE.START) return true;
    return false;
  }

  // VQ7: Authoritative circle-vs-tile-grid collision with smooth wall sliding & zero corner snagging.
  // Coordinates are in tile-center space: tile (tx, ty) occupies [tx - 0.5, tx + 0.5] x [ty - 0.5, ty + 0.5],
  // i.e. [tx, tx + 1] x [ty, ty + 1] in grid-corner space (gx = x + 0.5, gy = y + 0.5).
  _moveCircle(ent, vx, vy, dt, radius, { avoidStart = false } = {}) {
    const totalDx = vx * dt;
    const totalDy = vy * dt;
    const moveDist = Math.hypot(totalDx, totalDy);
    if (moveDist < 1e-9) return 0;

    const startX = ent.rx;
    const startY = ent.ry;
    const steps = Math.max(1, Math.ceil(moveDist / 0.18));
    const sdx = totalDx / steps;
    const sdy = totalDy / steps;

    let gx = ent.rx + 0.5;
    let gy = ent.ry + 0.5;

    for (let s = 0; s < steps; s++) {
      gx += sdx;
      gy += sdy;

      // Two-pass circle-vs-AABB resolution: resolve cardinal face overlaps BEFORE corner overlaps
      // so moving parallel along a wall never snags on internal seams between adjacent wall tiles.
      for (let pass = 0; pass < 2; pass++) {
        const minTx = Math.floor(gx - radius - 1e-4);
        const maxTx = Math.floor(gx + radius + 1e-4);
        const minTy = Math.floor(gy - radius - 1e-4);
        const maxTy = Math.floor(gy + radius + 1e-4);

        const faces = [];
        const corners = [];
        for (let ty = minTy; ty <= maxTy; ty++) {
          for (let tx = minTx; tx <= maxTx; tx++) {
            if (!this._isSolidTile(tx, ty, avoidStart)) continue;
            const isFace = (gx >= tx && gx <= tx + 1) || (gy >= ty && gy <= ty + 1);
            (isFace ? faces : corners).push(tx, ty);
          }
        }

        const resolveList = (arr) => {
          for (let i = 0; i < arr.length; i += 2) {
            const tx = arr[i];
            const ty = arr[i + 1];
            const cx = Math.max(tx, Math.min(tx + 1, gx));
            const cy = Math.max(ty, Math.min(ty + 1, gy));
            const dx = gx - cx;
            const dy = gy - cy;
            const dSq = dx * dx + dy * dy;
            if (dSq < radius * radius) {
              if (dSq > 1e-12) {
                const d = Math.sqrt(dSq);
                const push = radius - d;
                gx += (dx / d) * push;
                gy += (dy / d) * push;
              } else {
                // Center is inside solid tile: eject along shortest axis
                const left = gx - tx;
                const right = tx + 1 - gx;
                const top = gy - ty;
                const bottom = ty + 1 - gy;
                const m = Math.min(left, right, top, bottom);
                if (m === left) gx = tx - radius;
                else if (m === right) gx = tx + 1 + radius;
                else if (m === top) gy = ty - radius;
                else gy = ty + 1 + radius;
              }
            }
          }
        };

        resolveList(faces);
        resolveList(corners);
      }

      // World bounds safety clamp
      gx = Math.max(radius, Math.min(this.map.width - radius, gx));
      gy = Math.max(radius, Math.min(this.map.height - radius, gy));
    }

    ent.rx = gx - 0.5;
    ent.ry = gy - 0.5;
    ent.x = ent.rx;
    ent.y = ent.ry;
    return Math.hypot(ent.rx - startX, ent.ry - startY);
  }

  reclaimStaleSlots(now = Date.now()) {
    const freed = [];
    for (const [slotId, p] of this.players.entries()) {
      if (!p.connected && now - p.lastSeen > cfg.DISCONNECT_GRACE_MS) {
        this.tokenToSlot.delete(p.token);
        this.players.delete(slotId);
        freed.push(slotId);
      }
    }
    return freed;
  }

  _reclaimStaleSlots() {
    return this.reclaimStaleSlots();
  }

  resetGame({ dropOffline = true, kickAll = false } = {}) {
    const dropped = [];
    for (const [slotId, p] of this.players.entries()) {
      if (kickAll || (dropOffline && !p.connected)) {
        this.tokenToSlot.delete(p.token);
        this.players.delete(slotId);
        dropped.push(slotId);
      }
    }
    this.resetWorld({ keepPlayers: true });
    if (this.players.size === 0) this.startedAt = null;
    this._pushBanner('NEW GAME!', 'Fresh run: everyone back to the start', '#38bdf8', 2.5);
    return { dropped, kept: Array.from(this.players.keys()).sort((a, b) => a - b) };
  }

  joinPlayer(requestedToken) {
    this._reclaimStaleSlots();

    // 1. Reconnect existing slot by token
    if (requestedToken && this.tokenToSlot.has(requestedToken)) {
      const slotId = this.tokenToSlot.get(requestedToken);
      const p = this.players.get(slotId);
      if (p) {
        p.connected = true;
        p.lastSeen = Date.now();
        p.inputSeq = -1;
        p.moveX = 0;
        p.moveY = 0;
        return { ok: true, player: p, reconnected: true };
      }
    }

    // 2. Find lowest free slot 1..MAX_PLAYERS
    let freeSlot = null;
    for (const slotMeta of cfg.PLAYER_SLOTS) {
      if (!this.players.has(slotMeta.id)) {
        freeSlot = slotMeta;
        break;
      }
    }
    if (!freeSlot) {
      return { ok: false, reason: 'full' };
    }

    // If first player joins an empty finished game, auto-start fresh
    if (this.players.size === 0 && this.status !== 'playing') {
      this.resetWorld({ keepPlayers: false });
    }

    const token = crypto.randomBytes(12).toString('hex');
    const sp = this._spawnCoordsForSlot(freeSlot.id);
    const player = {
      id: freeSlot.id,
      name: freeSlot.name,
      accent: freeSlot.accent,
      token,
      connected: true,
      lastSeen: Date.now(),
      x: sp.x,
      y: sp.y,
      rx: sp.x,
      ry: sp.y,
      facingX: 0,
      facingY: -1,
      moveX: 0,
      moveY: 0,
      distAccum: 0,
      stepCount: 0,
      inputSeq: -1,
      hp: cfg.PLAYER_MAX_HP,
      maxHp: cfg.PLAYER_MAX_HP,
      revivesLeft: cfg.PLAYER_MAX_REVIVES,
      alive: true,
      invulnTimer: cfg.PLAYER_RESPAWN_INVULN,
      meleeCd: 0,
      bowCd: 0,
      hurtFlash: 0,
      items: this._starterItems(),
      consumables: { medkit: 0, speed: 0, strength: 0 },
      buffs: { speed: 0, strength: 0 },
      stats: { kills: 0, deaths: 0, cratesOpened: 0, damageDealt: 0 },
      toast: null,
    };

    this.players.set(freeSlot.id, player);
    this.tokenToSlot.set(token, freeSlot.id);
    if (this.thanks) this._giveVillagerGear(player); // the villagers are still here: a late friend gets it too
    this._maybeScaleDungeonEnemies();
    if (this.startedAt === null) {
      this.startedAt = Date.now();
      this.nextCrateIn = cfg.CRATE_SPAWN_SECONDS;
    }
    this._pushBanner(`${player.name} JOINED!`, this.stage === 'laser_maze' ? 'Straight into the laser maze!' : 'Wooden armour on: find crates to upgrade', cfg.TIER_META.wooden.color, 2.2);
    this._queueSfx('join');
    return { ok: true, player, reconnected: false };
  }

  disconnectPlayer(slotId) {
    const p = this.players.get(slotId);
    if (!p) return;
    p.connected = false;
    p.lastSeen = Date.now();
    p.moveX = 0;
    p.moveY = 0;
    p.inputSeq = -1;
  }

  leavePlayer(slotId) {
    const p = this.players.get(slotId);
    if (!p) return;
    this.tokenToSlot.delete(p.token);
    this.players.delete(slotId);
  }

  // VQ7: 8-way D-pad direction input ('up', 'up-right', ..., null) -> normalized continuous vector
  setPlayerDir(slotId, dir, seq) {
    const v = dir && DIR_VECTORS[dir] ? DIR_VECTORS[dir] : null;
    this.setPlayerInput(slotId, v ? v.dx : 0, v ? v.dy : 0, seq);
  }

  // VQ7: Smooth analog / 8-way continuous movement input (server normalizes so diagonals = exact same speed)
  setPlayerInput(slotId, dx, dy, seq) {
    const p = this.players.get(slotId);
    if (!p) return;
    if (typeof seq === 'number' && Number.isFinite(seq)) {
      if (seq <= p.inputSeq) return; // stale / out-of-order
      p.inputSeq = seq;
    }
    const ndx = Number(dx) || 0;
    const ndy = Number(dy) || 0;
    const len = Math.hypot(ndx, ndy);
    if (len < 0.15) {
      p.moveX = 0;
      p.moveY = 0;
      return;
    }
    p.moveX = ndx / len;
    p.moveY = ndy / len;
    if (p.alive && this.status === 'playing') {
      p.facingX = p.moveX;
      p.facingY = p.moveY;
    }
  }

  getEquippedAndExtras(player) {
    const best = { sword: null, armour: null, bow: null };
    for (const item of player.items) {
      const rank = cfg.TIER_META[item.tier].rank;
      const cur = best[item.kind];
      if (!cur || rank > cfg.TIER_META[cur.tier].rank) {
        best[item.kind] = item;
      }
    }
    const equippedIds = new Set(
      [best.sword, best.armour, best.bow].filter(Boolean).map((it) => it.id)
    );
    const extras = player.items.filter((it) => !equippedIds.has(it.id));
    return { equipped: best, extras };
  }

  _setPlayerToast(p, text) {
    p.toast = { text, ts: Date.now() };
  }

  _playerSpeed(p) {
    return cfg.PLAYER_SPEED_TILES_PER_SEC * (p.buffs.speed > 0 ? cfg.POTION_SPEED_MULT : 1);
  }

  _playerDamageMult(p) {
    return p.buffs.strength > 0 ? cfg.POTION_STRENGTH_MULT : 1;
  }

  // VQ5: Tap-to-use consumables (medkit, speed potion, strength potion)
  playerUseItem(slotId, itemKind) {
    if (this.status !== 'playing') return false;
    const p = this.players.get(slotId);
    if (!p || !p.alive) return false;
    const meta = cfg.CONSUMABLE_META[itemKind];
    if (!meta) return false;

    const count = p.consumables[itemKind] || 0;
    if (count <= 0) {
      this._setPlayerToast(p, `No ${meta.label} left`);
      return false;
    }

    if (itemKind === 'medkit') {
      if (p.hp >= p.maxHp) {
        this._setPlayerToast(p, 'Already at full health!');
        return false;
      }
      const before = p.hp;
      p.hp = Math.min(p.maxHp, +(p.hp + cfg.MEDKIT_HEAL).toFixed(2));
      const healed = +(p.hp - before).toFixed(2);
      p.consumables.medkit--;
      this._setPlayerToast(p, `Used Medkit (+${healed} ♥)`);
      this._addEffect({ type: 'burst', x: p.rx, y: p.ry, color: meta.color, ttl: 0.45 });
      this._addEffect({ type: 'popup', x: p.rx, y: p.ry - 0.45, text: `+${healed} HP`, color: '#4ade80', ttl: 0.95 });
      this._queueSfx('heal');
      return true;
    }

    if (itemKind === 'speed' || itemKind === 'strength') {
      // Guard against accidental double-tap within 3 s of activating
      if (p.buffs[itemKind] > cfg.POTION_DURATION_SEC - 3) {
        this._setPlayerToast(p, `${meta.label} already active!`);
        return false;
      }
      p.consumables[itemKind]--;
      p.buffs[itemKind] = cfg.POTION_DURATION_SEC;
      const multText = itemKind === 'speed' ? 'SPEED 1.5x!' : 'STRENGTH 1.5x!';
      this._setPlayerToast(p, `${meta.label} active (${cfg.POTION_DURATION_SEC}s)!`);
      this._addEffect({ type: 'burst', x: p.rx, y: p.ry, color: meta.color, ttl: 0.5 });
      this._addEffect({ type: 'popup', x: p.rx, y: p.ry - 0.5, text: multText, color: meta.color, ttl: 1.1 });
      this._queueSfx('potion_use');
      return true;
    }

    return false;
  }

  playerAttack(slotId) {
    if (this.status !== 'playing') return;
    const p = this.players.get(slotId);
    if (!p || !p.alive) return;

    const { equipped } = this.getEquippedAndExtras(p);

    // If player has a bow and NO sword, and no enemy is right next to them, shoot bow!
    if (!equipped.sword && equipped.bow && p.bowCd <= 0) {
      const adjacentEnemy = this.enemies.some(
        (e) => e.alive && this.canMeleeReach(p.rx, p.ry, e.rx, e.ry)
      );
      if (!adjacentEnemy && this._findBowTarget(p)) {
        this.playerBow(slotId);
        return;
      }
    }

    if (p.meleeCd > 0) return;
    p.meleeCd = cfg.PLAYER_MELEE_COOLDOWN;

    const baseDmg = equipped.sword
      ? cfg.TIER_META[equipped.sword.tier].swordDmg
      : cfg.PLAYER_UNARMED_DMG;
    const dmg = +(baseDmg * this._playerDamageMult(p)).toFixed(2);
    const slashColor = p.buffs.strength > 0
      ? '#fb923c'
      : equipped.sword
        ? cfg.TIER_META[equipped.sword.tier].color
        : '#e2e8f0';

    this._addEffect({
      type: 'slash',
      x: p.rx + p.facingX * 0.65,
      y: p.ry + p.facingY * 0.65,
      dx: p.facingX,
      dy: p.facingY,
      color: slashColor,
      ttl: 0.22,
    });
    this._queueSfx('swing');

    // Open any crate on or right in front of the player (with LOS)
    this._tryOpenNearbyCrates(p, 1.35);

    // Hit enemies within melee reach with clear line of sight (never through walls or two-wall corners)
    let hitAny = false;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (this.canMeleeReach(p.rx, p.ry, e.rx, e.ry)) {
        this._damageEnemy(e, dmg, p);
        hitAny = true;
      }
    }
    if (hitAny) this._queueSfx('hit');
  }

  // Melee reach between two points (works for integer tiles and continuous coordinates).
  // Blocks hits through walls, closed gates, and diagonal two-wall corners.
  canMeleeReach(ax, ay, bx, by, maxDist = cfg.PLAYER_MELEE_REACH) {
    const dist = Math.hypot(bx - ax, by - ay);
    if (dist > maxDist) return false;
    const atx = Math.round(ax), aty = Math.round(ay);
    const btx = Math.round(bx), bty = Math.round(by);
    if (!this.isWalkable(atx, aty) || !this.isWalkable(btx, bty)) return false;
    // Block diagonal corner-cutting between two touching solid tiles
    if (atx !== btx && aty !== bty) {
      const sdx = Math.sign(btx - atx);
      const sdy = Math.sign(bty - aty);
      if (!this.isWalkable(atx + sdx, aty) && !this.isWalkable(atx, aty + sdy)) return false;
    }
    return this._hasLineOfSight(ax, ay, bx, by);
  }

  // Line of sight between two points in tile-center space (supercover DDA).
  // Walls and closed gates block; a segment through an exact corner is blocked if both side tiles are solid.
  _hasLineOfSight(ax, ay, bx, by) {
    let x = ax + 0.5;
    let y = ay + 0.5;
    const ex = bx + 0.5;
    const ey = by + 0.5;
    let tx = Math.floor(x);
    let ty = Math.floor(y);
    const endX = Math.floor(ex);
    const endY = Math.floor(ey);
    const dx = ex - x;
    const dy = ey - y;
    const stepX = Math.sign(dx);
    const stepY = Math.sign(dy);
    const tDeltaX = stepX ? Math.abs(1 / dx) : Infinity;
    const tDeltaY = stepY ? Math.abs(1 / dy) : Infinity;
    let tMaxX = stepX > 0 ? (tx + 1 - x) / dx : stepX < 0 ? (x - tx) / -dx : Infinity;
    let tMaxY = stepY > 0 ? (ty + 1 - y) / dy : stepY < 0 ? (y - ty) / -dy : Infinity;
    if (!this.isWalkable(tx, ty)) return false;
    for (let guard = 0; (tx !== endX || ty !== endY) && guard < 256; guard++) {
      if (tMaxX > 1 && tMaxY > 1) break;
      if (Math.abs(tMaxX - tMaxY) < 1e-9) {
        if (!this.isWalkable(tx + stepX, ty) && !this.isWalkable(tx, ty + stepY)) return false;
        tx += stepX; ty += stepY; tMaxX += tDeltaX; tMaxY += tDeltaY;
      } else if (tMaxX < tMaxY) {
        tx += stepX; tMaxX += tDeltaX;
      } else {
        ty += stepY; tMaxY += tDeltaY;
      }
      if (!this.isWalkable(tx, ty)) return false;
    }
    return true;
  }

  _findBowTarget(p) {
    let best = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.rx - p.rx, e.ry - p.ry);
      if (d > cfg.PLAYER_BOW_RANGE + 0.01 || d >= bestD) continue;
      if (!this._hasLineOfSight(p.rx, p.ry, e.rx, e.ry)) continue;
      best = e;
      bestD = d;
    }
    return best;
  }

  playerBow(slotId) {
    if (this.status !== 'playing') return;
    const p = this.players.get(slotId);
    if (!p || !p.alive || p.bowCd > 0) return;

    const { equipped } = this.getEquippedAndExtras(p);
    if (!equipped.bow) {
      this._setPlayerToast(p, 'No bow equipped');
      return;
    }

    const target = this._findBowTarget(p);
    if (!target) {
      this._setPlayerToast(p, 'No target in range');
      this._addEffect({ type: 'popup', x: p.rx, y: p.ry - 0.5, text: 'no target', color: '#94a3b8', ttl: 0.7 });
      return;
    }

    p.bowCd = cfg.PLAYER_BOW_COOLDOWN;
    const meta = cfg.TIER_META[equipped.bow.tier];
    const ddx = target.rx - p.rx;
    const ddy = target.ry - p.ry;
    const len = Math.hypot(ddx, ddy) || 1;
    p.facingX = ddx / len;
    p.facingY = ddy / len;
    const dmg = +(meta.bowDmg * this._playerDamageMult(p)).toFixed(2);

    this.arrows.push({
      id: this.nextEntityId++,
      ownerId: p.id,
      targetId: target.id,
      x: p.rx + (ddx / len) * 0.3,
      y: p.ry + (ddy / len) * 0.3,
      dx: ddx / len,
      dy: ddy / len,
      ttl: 1.5,
      dmg,
      color: p.buffs.strength > 0 ? '#fb923c' : meta.color,
    });
    this._queueSfx('bow');
  }

  playerDrop(slotId) {
    if (this.status !== 'playing') return;
    const p = this.players.get(slotId);
    if (!p || !p.alive) return;

    const { equipped, extras } = this.getEquippedAndExtras(p);
    let toDrop = null;

    if (extras.length > 0) {
      extras.sort((a, b) => cfg.TIER_META[b.tier].rank - cfg.TIER_META[a.tier].rank);
      toDrop = extras[0];
    } else {
      toDrop = equipped.bow || equipped.sword || null;
    }

    if (!toDrop) {
      this._setPlayerToast(p, 'Nothing to drop');
      return;
    }

    p.items = p.items.filter((it) => it.id !== toDrop.id);
    this.drops.push({
      id: this.nextEntityId++,
      x: +p.rx.toFixed(2),
      y: +p.ry.toFixed(2),
      kind: 'item',
      item: toDrop,
      ignorePlayerId: p.id,
      ignoreTimer: 1.8,
    });
    const label = `${cfg.TIER_META[toDrop.tier].label} ${toDrop.kind}`;
    this._setPlayerToast(p, `Dropped ${label}`);
    this._addEffect({
      type: 'popup',
      x: p.rx,
      y: p.ry - 0.3,
      text: `-${label}`,
      color: cfg.TIER_META[toDrop.tier].color,
      ttl: 0.9,
    });
    this._queueSfx('drop');
  }

  // VQ5: 20% medkit, 10% speed potion, 10% strength potion, 60% gear (45% sword, 45% armour, 10% bow)
  _rollCrateLoot() {
    const odds = cfg.CRATE_LOOT_ODDS;
    const r = Math.random();
    if (r < odds.medkit) {
      return { id: this.nextEntityId++, category: 'consumable', kind: 'medkit' };
    }
    if (r < odds.medkit + odds.speed) {
      return { id: this.nextEntityId++, category: 'consumable', kind: 'speed' };
    }
    if (r < odds.medkit + odds.speed + odds.strength) {
      return { id: this.nextEntityId++, category: 'consumable', kind: 'strength' };
    }
    // Remaining 60%: existing weapon / armour loot (20% per tier; 45% sword, 45% armour, 10% bow)
    const tier = cfg.TIERS[Math.floor(Math.random() * cfg.TIERS.length)];
    const gr = Math.random();
    let kind;
    if (gr < 0.45) kind = 'sword';
    else if (gr < 0.90) kind = 'armour';
    else kind = 'bow';
    return { id: this.nextEntityId++, category: 'gear', kind, tier };
  }

  _openCrate(player, crate) {
    crate.opened = true;
    this.crates = this.crates.filter((c) => !c.opened);
    player.stats.cratesOpened++;

    const loot = this._rollCrateLoot();
    if (loot.category === 'consumable') {
      const { label, color } = this._giveConsumable(player, loot.kind, 1);
      this._addEffect({ type: 'burst', x: crate.x, y: crate.y, color, ttl: 0.5 });
      this._addEffect({ type: 'popup', x: crate.x, y: crate.y - 0.35, text: `+${label}`, color, ttl: 1.25 });
      this._queueSfx(loot.kind === 'medkit' ? 'medkit' : 'potion');
      return true;
    }

    const item = { id: loot.id, kind: loot.kind, tier: loot.tier };
    const { label } = this._giveItem(player, item);
    this._addEffect({ type: 'burst', x: crate.x, y: crate.y, color: cfg.TIER_META[item.tier].color, ttl: 0.45 });
    this._addEffect({ type: 'popup', x: crate.x, y: crate.y - 0.35, text: `+${label}`, color: cfg.TIER_META[item.tier].color, ttl: 1.15 });
    this._queueSfx('crate');
    return true;
  }

  _tryOpenNearbyCrates(player, radius = 0.78) {
    let opened = false;
    for (const c of this.crates.slice()) {
      if (c.opened) continue;
      if (Math.hypot(c.x - player.rx, c.y - player.ry) <= radius && this._hasLineOfSight(player.rx, player.ry, c.x, c.y)) {
        this._openCrate(player, c);
        opened = true;
      }
    }
    return opened;
  }

  _damageEnemy(enemy, amount, attacker) {
    if (!enemy.alive) return;
    enemy.hp = Math.max(0, +(enemy.hp - amount).toFixed(2));
    enemy.hurtFlash = 0.18;
    if (attacker) attacker.stats.damageDealt += amount;

    // VQ6: hitting a bandit interrupts gold stealing and makes it aggro on the attacker!
    if (enemy.type === 'bandit' && enemy.hp > 0 && attacker && attacker.alive) {
      enemy.aiState = 'aggro';
      enemy.aggroTargetId = attacker.id;
      enemy.aggroTimer = cfg.BANDIT_AGGRO_DURATION;
      enemy.stealing = false;
    }

    this._addEffect({
      type: 'popup',
      x: enemy.rx + (Math.random() - 0.5) * 0.3,
      y: enemy.ry - 0.4,
      text: `-${amount}`,
      color: '#fef08a',
      ttl: 0.65,
    });

    if (enemy.hp <= 0) {
      enemy.alive = false;
      enemy.stealing = false;
      if (attacker) attacker.stats.kills++;
      this._addEffect({
        type: 'burst',
        x: enemy.rx,
        y: enemy.ry,
        color: enemy.type === 'mega_boss' || cfg.LASER_BOSSES.includes(enemy.type) ? '#38bdf8' : enemy.type === 'boss' ? '#f59e0b' : enemy.type === 'bandit' ? '#fbbf24' : '#f43f5e',
        ttl: 0.55,
      });

      if (enemy.dropKey) {
        this.drops.push({
          id: this.nextEntityId++,
          x: +enemy.rx.toFixed(2),
          y: +enemy.ry.toFixed(2),
          kind: 'key',
          keyType: enemy.dropKey,
          ignorePlayerId: null,
          ignoreTimer: 0,
        });
        const keyNames = { boss: 'BOSS KEY', iron: 'IRON KEY', diamond: 'DIAMOND KEY' };
        const keyColors = { boss: '#fbbf24', iron: '#cbd5e1', diamond: '#38bdf8' };
        this._pushBanner(
          `${cfg.ENEMY_TYPES[enemy.type].label.toUpperCase()} DEFEATED!`,
          `Dropped ${keyNames[enemy.dropKey]}!`,
          keyColors[enemy.dropKey],
          3.0
        );
        this._queueSfx('boss_die');
      } else {
        this._queueSfx('enemy_die');
      }

      if (this.stage === 'gold_defence') this._checkGoldSaved();
      if (this.maze) this._onMazeEnemyDown(enemy);
    }
  }

  _damagePlayer(player, rawDamage, { ignoreArmour = false } = {}) {
    if (!player.alive || player.invulnTimer > 0 || this.status !== 'playing') return;
    const { equipped } = this.getEquippedAndExtras(player);
    const reduction = equipped.armour && !ignoreArmour
      ? cfg.TIER_META[equipped.armour.tier].armourReduction
      : 0;
    const finalDmg = Math.max(cfg.MIN_DAMAGE_TAKEN, +(rawDamage - reduction).toFixed(2));

    player.hp = Math.max(0, +(player.hp - finalDmg).toFixed(2));
    player.hurtFlash = 0.25;
    this._addEffect({
      type: 'popup',
      x: player.rx,
      y: player.ry - 0.45,
      text: `-${finalDmg}`,
      color: '#fb7185',
      ttl: 0.75,
    });
    this._queueSfx('player_hurt');

    if (player.hp <= 0) {
      player.stats.deaths++;
      if (player.revivesLeft > 0) {
        player.revivesLeft--;
        // Respawn at Start (or arena ring in Gold Defence) with NO loot or consumables
        player.items = this._starterItems();
        player.consumables = { medkit: 0, speed: 0, strength: 0 };
        player.buffs = { speed: 0, strength: 0 };
        const sp = this._spawnCoordsForSlot(player.id);
        player.x = sp.x;
        player.y = sp.y;
        player.rx = sp.x;
        player.ry = sp.y;
        player.hp = player.maxHp;
        player.invulnTimer = cfg.PLAYER_RESPAWN_INVULN;
        this._setPlayerToast(player, `Respawned! ${player.revivesLeft} revives left (${this.maze ? 'iron gear' : 'loot lost'})`);
        this._pushBanner(
          `${player.name} RESPAWNED`,
          `${player.revivesLeft} revives remaining — ${this.maze ? 'back with iron gear' : 'loot lost'}`,
          cfg.TIER_META.wooden.color,
          2.2
        );
        this._queueSfx('respawn');
      } else {
        player.alive = false;
        player.moveX = 0;
        player.moveY = 0;
        player.items = this._starterItems();
        player.consumables = { medkit: 0, speed: 0, strength: 0 };
        player.buffs = { speed: 0, strength: 0 };
        this._setPlayerToast(player, 'Out of revives!');
        this._pushBanner(`${player.name} IS DOWN!`, 'No revives remaining', '#f43f5e', 3.0);
        this._checkDefeat();
      }
    }
  }

  _checkDefeat() {
    if (this.players.size === 0 || this.status !== 'playing') return;
    const anyAlive = Array.from(this.players.values()).some((p) => p.alive);
    if (!anyAlive) {
      this.status = 'lost';
      this.lossReason = 'all_down';
      this.endedAt = Date.now();
      this._pushBanner('ALL PLAYERS DOWN', 'Better luck next run!', '#f43f5e', 8.0);
      this._queueSfx('lose');
    }
  }

  _triggerGoldStolenDefeat() {
    if (this.status !== 'playing') return;
    this.goldHp = 0;
    this.status = 'lost';
    this.lossReason = 'gold_stolen';
    this.endedAt = Date.now();
    this._pushBanner('THE GOLD WAS STOLEN!', 'Bandits carried off the treasure!', '#f43f5e', 8.0);
    this._queueSfx('lose');
  }

  _addEffect(fx) {
    this.effects.push({ id: this.nextEntityId++, maxTtl: fx.ttl, ...fx });
  }

  _pushBanner(text, subtext, color, ttl = 2.8) {
    this.banners.push({ id: this.nextEntityId++, text, subtext, color, ttl });
    if (this.banners.length > 3) this.banners.shift();
  }

  _queueSfx(name) {
    if (!this.sfxQueue.includes(name)) this.sfxQueue.push(name);
  }

  _tryUnlockGatesAndVault(player) {
    if (this.stage !== 'dungeon') return;

    // 1. Lock Gate (requires 3 Boss Keys)
    if (!this.lockOpen && this.teamKeys.boss >= cfg.KEYS_FOR_LOCK) {
      const nearLock = this.map.lockTiles.some((t) => Math.hypot(t.x - player.rx, t.y - player.ry) <= 1.9);
      if (nearLock) this.openLockGate();
    }

    // 2. Iron Fence Gate (requires 3 Iron Keys)
    if (!this.ironFenceOpen && this.teamKeys.iron >= cfg.KEYS_FOR_IRON_FENCE) {
      const nearFence = this.map.ironFenceTiles.some((t) => Math.hypot(t.x - player.rx, t.y - player.ry) <= 1.9);
      if (nearFence) this.openIronFenceGate();
    }

    // 3. Diamond Vault (requires Diamond Key -> spawns Portal to Gold Defence!)
    if (!this.vaultOpen && this.teamKeys.diamond >= cfg.KEYS_FOR_VAULT) {
      const distVault = Math.hypot(this.map.vaultPos.x - player.rx, this.map.vaultPos.y - player.ry);
      if (distVault <= 1.9) {
        this.openDiamondVault(player);
      }
    }

    // 4. Portal trigger: any 1 player walks into the portal -> 5s countdown -> Gold Defence!
    if (this.portal && this.portal.countdown === null) {
      const dPortal = Math.hypot(this.portal.x - player.rx, this.portal.y - player.ry);
      if (dPortal <= cfg.PORTAL_TRIGGER_RADIUS) {
        this.triggerPortal(player);
      }
    }
  }

  openLockGate() {
    if (this.lockOpen) return false;
    this.lockOpen = true;
    this._pushBanner('LOCK GATE OPENED!', 'Head up the diagonal path to find the 3 Iron Giants', '#fbbf24', 4.0);
    this._queueSfx('unlock');
    return true;
  }

  openIronFenceGate() {
    if (this.ironFenceOpen) return false;
    this.ironFenceOpen = true;
    this._pushBanner('IRON FENCE OPENED!', 'Enter the Plain Battle Field and defeat the Mega Boss!', '#cbd5e1', 4.0);
    this._queueSfx('unlock');
    return true;
  }

  getRunSummary() {
    const end = this.endedAt || Date.now();
    const timeMs = Math.max(0, end - (this.startedAt || end));
    const slots = Array.from(this.players.values())
      .sort((a, b) => a.id - b.id)
      .map((p) => ({ id: p.id, armour: this._armourTier(p) }));
    return {
      timeMs,
      players: slots.length,
      slots,
      date: new Date(end).toISOString(),
    };
  }

  // VQ6: Opening the Diamond Vault spawns the Portal instead of immediately ending the match.
  openDiamondVault(player = null) {
    if (this.vaultOpen || this.stage !== 'dungeon' || !this.map.portalPos) return false;
    this.vaultOpen = true;
    const pp = this.map.portalPos;
    this.portal = {
      x: pp.x,
      y: pp.y,
      triggeredBy: null,
      countdown: null,
      duration: cfg.PORTAL_COUNTDOWN_SEC,
      lastBeepSec: null,
    };
    const opener = player ? `${player.name} unlocked the Diamond Vault!` : 'Diamond Vault unlocked!';
    this._pushBanner('DIAMOND VAULT OPENED!', `${opener} Step into the Portal for Gold Defence!`, '#c084fc', 5.0);
    this._addEffect({ type: 'spawn', x: pp.x, y: pp.y, color: '#c084fc', ttl: 1.2 });
    this._queueSfx('unlock');
    return true;
  }

  triggerPortal(player = null) {
    if (!this.portal || this.portal.countdown !== null || this.stage !== 'dungeon') return false;
    this.portal.triggeredBy = player ? player.id : null;
    this.portal.countdown = cfg.PORTAL_COUNTDOWN_SEC;
    this.portal.duration = cfg.PORTAL_COUNTDOWN_SEC;
    this.portal.lastBeepSec = Math.ceil(this.portal.countdown);
    const who = player ? `${player.name} entered the Portal!` : 'Portal activated!';
    this._pushBanner('PORTAL ACTIVATED!', `${who} Warping everyone to Gold Defence in ${cfg.PORTAL_COUNTDOWN_SEC}s!`, '#c084fc', 4.5);
    this._queueSfx('portal_start');
    return true;
  }

  // Move the whole team to another stage (see lib/stages.js).
  enterStage(id) {
    const def = stageById(id);
    if (!def || this.stage === id) return false;
    this.stage = id;
    this.map = this.maps.get(id);
    this.mapVersion++;
    this.portal = null;
    this.thanks = null;
    this.maze = null;
    this.enemies = [];
    this.crates = [];
    this.drops = [];
    this.arrows = [];
    this.effects = [];
    this._setupStage(id);
    for (const c of this.map.spawns.crates) {
      this.crates.push({ id: this.nextEntityId++, x: c.x, y: c.y, opened: false });
    }

    // Living players keep all gear, consumables and buffs, heal to full HP and gain rally revives (max 3).
    // Fallen teammates come back too; anyone without a sword gets one.
    const rallyRevives = this.players.size <= 2 ? 2 : 1;
    for (const p of this.players.values()) {
      const sp = this._spawnCoordsForSlot(p.id);
      p.x = sp.x;
      p.y = sp.y;
      p.rx = sp.x;
      p.ry = sp.y;
      p.facingX = 0;
      p.facingY = -1;
      p.revivesLeft = p.alive ? Math.min(cfg.PLAYER_MAX_REVIVES, p.revivesLeft + rallyRevives) : rallyRevives;
      p.alive = true;
      p.hp = p.maxHp;
      p.invulnTimer = cfg.PLAYER_RESPAWN_INVULN;
      if (def.minSword && !this.getEquippedAndExtras(p).equipped.sword) {
        p.items.push({ id: this.nextEntityId++, kind: 'sword', tier: def.minSword });
      }
      this._setPlayerToast(p, def.toast);
    }

    this._pushBanner(...def.banner, 5.0);
    this._queueSfx('portal_warp');
    return true;
  }

  // What a stage puts on its map, besides crates
  _setupStage(id) {
    if (id === 'gold_defence') {
      this.goldHp = cfg.GOLD_MAX_HP;
      this.goldMaxHp = cfg.GOLD_MAX_HP;
      this.goldWarnCd = 0;
      this._buildGoldFlowField(); // distances to the Gold Pile
      for (const b of this.map.spawns.bandits) this._spawnEnemy('bandit', b.x, b.y);
    } else if (id === 'laser_maze') {
      this.maze = {
        lasersOff: this.map.lasers.map(() => false),
        // Quest i belongs to zone i and switches off laser i
        quests: this.map.lasers.map((l, i) => ({ guards: this.map.zones[i].guards.length, levers: this.map.zones[i].levers.length })),
        levers: this.map.zones.flatMap((z, i) => z.levers.map((l) => ({ id: this.nextEntityId++, quest: i, x: l.x, y: l.y, on: false }))),
        bossIndex: -1, // -1 = no boss yet, else the index in cfg.LASER_BOSSES
        bossIn: null,  // seconds until the next boss appears
      };
      this.map.zones.forEach((z, i) => {
        for (const g of z.guards) this._spawnEnemy('maze_guard', g.x, g.y, { quest: i });
      });
    }
  }

  // The current stage is done: on to the next one, or the match is won.
  _finishStage() {
    const next = nextStage(this.stage);
    if (next) return this.enterStage(next.id);
    return this._completeMatchVictory();
  }

  enterGoldDefence() {
    return this.enterStage('gold_defence');
  }

  // ---------- After the gold stage: the villagers' thanks (VQ12) ----------
  _checkGoldSaved() {
    if (this.status !== 'playing' || this.thanks || this.goldHp <= 0) return;
    if (this.enemies.some((e) => e.alive && e.type === 'bandit')) return;
    const { x, y } = this.map.goldPos;
    const villagers = [];
    [[-5, 3, 'You saved our gold!'], [0, -3, 'Thank you, heroes!'], [5, 3, 'Diamond gear for you all!']].forEach(([dx, dy, text], i) => {
      villagers.push({ id: i + 1, ...this._freeTileNear(x + dx, y + dy, { avoidPlayers: true, avoid: villagers }), text });
    });
    this.thanks = {
      countdown: cfg.VILLAGER_THANKS_SEC,
      duration: cfg.VILLAGER_THANKS_SEC,
      villagers,
    };
    for (const v of this.thanks.villagers) {
      this._addEffect({ type: 'spawn', x: v.x, y: v.y, color: '#fde68a', ttl: 1.0 });
    }
    for (const p of this.players.values()) this._giveVillagerGear(p);
    this._pushBanner('THE GOLD IS SAFE!', 'The villagers give everyone diamond gear', '#22d3ee', 5.0);
    this._queueSfx('unlock');
  }

  // Diamond armour, sword and bow. A piece that is already as good or better stays; replaced ones just disappear.
  _giveVillagerGear(player) {
    const gift = cfg.VILLAGER_GIFT_TIER;
    const rank = cfg.TIER_META[gift].rank;
    const got = [];
    for (const kind of ['armour', 'sword', 'bow']) {
      if (this._rank(this.getEquippedAndExtras(player).equipped[kind]) >= rank) continue;
      player.items = player.items.filter((it) => it.kind !== kind);
      player.items.push({ id: this.nextEntityId++, kind, tier: gift });
      got.push(kind);
    }
    this._setPlayerToast(player, got.length
      ? `The villagers thank you: ${cfg.TIER_META[gift].label.toLowerCase()} ${got.join(', ')}!`
      : 'The villagers thank you! Your gear is already as good as theirs');
    if (got.length && player.alive) {
      this._addEffect({ type: 'burst', x: player.rx, y: player.ry, color: cfg.TIER_META[gift].color, ttl: 0.6 });
      this._addEffect({ type: 'popup', x: player.rx, y: player.ry - 0.6, text: '+DIAMOND', color: cfg.TIER_META[gift].color, ttl: 1.6 });
    }
    return got;
  }

  // ---------- Level 3: the laser maze (VQ13) ----------
  // The newest open zone = the number of lasers that are off (they go off in order)
  _mazeZone() {
    const on = this.maze.lasersOff.indexOf(false);
    return on === -1 ? this.maze.lasersOff.length : on;
  }

  _questLeft(i) {
    return {
      guards: this.enemies.filter((e) => e.alive && e.quest === i).length,
      levers: this.maze.levers.filter((l) => l.quest === i && !l.on).length,
    };
  }

  _checkQuests() {
    for (let i = 0; i < this.maze.lasersOff.length; i++) {
      if (this.maze.lasersOff[i]) continue;
      const left = this._questLeft(i);
      if (left.guards || left.levers) return;
      this.maze.lasersOff[i] = true;
      for (const t of this.map.lasers[i].tiles) this._addEffect({ type: 'burst', x: t.x, y: t.y, color: '#34d399', ttl: 0.7 });
      this._queueSfx('unlock');
      if (this.maze.lasersOff.includes(false)) {
        this._pushBanner(`LASER ${i + 1} IS OFF!`, 'Go through to the next quest', '#34d399', 4.0);
      } else {
        this._pushBanner('THE LAST LASER IS OFF!', 'Three big bosses wait behind it', '#f43f5e', 4.0);
        this.maze.bossIn = cfg.LASER_BOSS_PAUSE_SEC;
      }
    }
  }

  _onMazeEnemyDown(enemy) {
    if (enemy.type === 'maze_guard') {
      this._checkQuests();
      return;
    }
    const i = cfg.LASER_BOSSES.indexOf(enemy.type);
    if (i === -1 || i !== this.maze.bossIndex) return;
    this._queueSfx('boss_die');
    if (i === cfg.LASER_BOSSES.length - 1) {
      this._finishStage();
      return;
    }
    this.maze.bossIn = cfg.LASER_BOSS_PAUSE_SEC;
    for (const p of this.players.values()) {
      if (p.alive) p.hp = Math.min(p.maxHp, p.hp + cfg.LASER_BOSS_HEAL);
    }
    this._pushBanner(`${cfg.ENEMY_TYPES[enemy.type].label.toUpperCase()} DEFEATED!`, 'Catch your breath: the next boss is coming', '#38bdf8', 4.0);
  }

  _pullLever(lever, player = null) {
    if (lever.on) return false;
    lever.on = true;
    const left = this._questLeft(lever.quest).levers;
    this._addEffect({ type: 'burst', x: lever.x, y: lever.y, color: '#34d399', ttl: 0.6 });
    this._addEffect({ type: 'popup', x: lever.x, y: lever.y - 0.7, text: left ? `${left} LEFT` : 'ALL PULLED!', color: '#a7f3d0', ttl: 1.4 });
    if (player) this._setPlayerToast(player, left ? `Lever pulled! ${left} left` : 'Last lever pulled!');
    this._queueSfx('key');
    this._checkQuests();
    return true;
  }

  // Per player and tick: pull levers in reach, burn on lasers that are on
  _tickPlayerInMaze(p, dt) {
    if (p.laserCd > 0) p.laserCd = Math.max(0, p.laserCd - dt);
    for (const l of this.maze.levers) {
      if (!l.on && Math.hypot(l.x - p.rx, l.y - p.ry) <= cfg.LEVER_REACH && this._hasLineOfSight(p.rx, p.ry, l.x, l.y)) this._pullLever(l, p);
    }
    if (p.laserCd > 0) return;
    for (const laser of this.map.lasers) {
      if (this.maze.lasersOff[laser.id]) continue;
      for (const t of laser.tiles) {
        const dx = p.rx - Math.max(t.x - 0.5, Math.min(t.x + 0.5, p.rx));
        const dy = p.ry - Math.max(t.y - 0.5, Math.min(t.y + 0.5, p.ry));
        const d = Math.hypot(dx, dy);
        if (d > cfg.PLAYER_RADIUS + 0.05) continue;
        p.laserCd = cfg.LASER_TOUCH_COOLDOWN;
        this._addEffect({ type: 'burst', x: p.rx, y: p.ry, color: '#ef4444', ttl: 0.35 });
        this._moveCircle(p, dx / (d || 1), dy / (d || 1), cfg.LASER_KNOCKBACK, cfg.PLAYER_RADIUS);
        this._damagePlayer(p, cfg.LASER_DAMAGE, { ignoreArmour: true });
        return;
      }
    }
  }

  _tickMazeBosses(dt) {
    if (this.maze.bossIn === null) return;
    this.maze.bossIn -= dt;
    if (this.maze.bossIn > 0) return;
    this.maze.bossIn = null;
    this.maze.bossIndex++;
    const type = cfg.LASER_BOSSES[this.maze.bossIndex];
    const { x, y } = this.map.bossPos;
    this._spawnEnemy(type, x, y);
    this._addEffect({ type: 'spawn', x, y, color: '#f43f5e', ttl: 1.2 });
    this._pushBanner(`BOSS ${this.maze.bossIndex + 1} OF ${cfg.LASER_BOSSES.length}: ${cfg.ENEMY_TYPES[type].label.toUpperCase()}!`, 'Step out of the red ring before it strikes', '#f43f5e', 4.0);
    this._queueSfx('portal_warp');
  }

  _buildGoldFlowField() {
    const { width, height, grid, goldTiles } = this.map;
    const dist = new Int16Array(width * height);
    dist.fill(-1);
    const q = [];
    for (const g of goldTiles) {
      dist[idx(g.x, g.y)] = 0;
      q.push(g.x, g.y);
    }
    for (let head = 0; head < q.length; head += 2) {
      const cx = q[head], cy = q[head + 1];
      const d = dist[idx(cx, cy)] + 1;
      for (const [dx, dy] of CARDINAL_DIRS) {
        const nx = cx + dx, ny = cy + dy;
        if (!inBounds(nx, ny)) continue;
        const id = idx(nx, ny);
        if (dist[id] !== -1 || !isTileWalkable(grid, nx, ny)) continue;
        dist[id] = d;
        q.push(nx, ny);
      }
    }
    this.goldDist = dist;
  }

  _completeMatchVictory({ record = true } = {}) {
    if (this.status === 'won') return false;
    this.status = 'won';
    this.endedAt = Date.now();
    if (this.startedAt === null) this.startedAt = this.endedAt;
    this.lastRun = this.getRunSummary();
    if (this.onWin && this.lastRun.players > 0 && record) {
      try {
        const res = this.onWin(this.lastRun);
        if (res && typeof res === 'object') Object.assign(this.lastRun, res);
      } catch (err) { console.error('onWin failed:', err); }
    }
    this._pushBanner('VICTORY!', 'All three bosses are beaten! Your team wins Vault Quest!', '#38bdf8', 10.0);
    this._queueSfx('win');
    return true;
  }

  // Debug actions (ONLY callable when server verifies ?debug=1)
  runDebugAction(cmd) {
    if (!cmd || typeof cmd !== 'object') return { ok: false, error: 'Invalid debug command' };
    switch (cmd.action) {
      case 'giveKeys': {
        if (typeof cmd.boss === 'number') this.teamKeys.boss = cmd.boss;
        if (typeof cmd.iron === 'number') this.teamKeys.iron = cmd.iron;
        if (typeof cmd.diamond === 'number') this.teamKeys.diamond = cmd.diamond;
        return { ok: true, teamKeys: { ...this.teamKeys } };
      }
      case 'teleport': {
        const p = this.players.get(Number(cmd.playerId));
        if (!p) return { ok: false, error: 'Player not found' };
        const x = Number(cmd.x);
        const y = Number(cmd.y);
        if (!inBounds(Math.round(x), Math.round(y))) return { ok: false, error: 'Out of bounds' };
        p.x = x; p.y = y; p.rx = x; p.ry = y;
        this._tryUnlockGatesAndVault(p);
        return { ok: true, x: p.x, y: p.y };
      }
      case 'openLock': {
        if (this.teamKeys.boss < cfg.KEYS_FOR_LOCK) this.teamKeys.boss = cfg.KEYS_FOR_LOCK;
        this.openLockGate();
        return { ok: true, lockOpen: this.lockOpen, teamKeys: { ...this.teamKeys } };
      }
      case 'openIronFence': {
        if (this.teamKeys.iron < cfg.KEYS_FOR_IRON_FENCE) this.teamKeys.iron = cfg.KEYS_FOR_IRON_FENCE;
        this.openIronFenceGate();
        return { ok: true, ironFenceOpen: this.ironFenceOpen, teamKeys: { ...this.teamKeys } };
      }
      case 'openVault': {
        if (this.teamKeys.diamond < cfg.KEYS_FOR_VAULT) this.teamKeys.diamond = cfg.KEYS_FOR_VAULT;
        const p = this.players.get(Number(cmd.playerId)) || Array.from(this.players.values())[0] || null;
        this.openDiamondVault(p);
        return { ok: true, vaultOpen: this.vaultOpen, portal: this.portal, status: this.status };
      }
      case 'triggerPortal': {
        if (!this.vaultOpen) this.openDiamondVault();
        const p = this.players.get(Number(cmd.playerId)) || Array.from(this.players.values())[0] || null;
        this.triggerPortal(p);
        return { ok: true, portal: this.portal };
      }
      case 'enterGoldDefence': {
        if (!this.vaultOpen) this.openDiamondVault();
        this.enterGoldDefence();
        return { ok: true, stage: this.stage, bandits: this.enemies.length };
      }
      case 'saveGold': { // beat all bandits: the villagers come
        this.enterGoldDefence();
        for (const e of this.enemies) if (e.type === 'bandit') e.alive = false;
        this._checkGoldSaved();
        return { ok: true, thanks: Boolean(this.thanks) };
      }
      case 'enterLaserMaze': {
        for (const p of this.players.values()) this._giveVillagerGear(p);
        this.enterStage('laser_maze');
        return { ok: true, stage: this.stage };
      }
      case 'finishQuest': { // do the current quest: its laser goes off
        if (!this.maze) return { ok: false, error: 'Not in the laser maze' };
        const zone = this._mazeZone();
        for (const e of this.enemies) if (e.quest === zone) e.alive = false;
        for (const l of this.maze.levers) if (l.quest === zone) l.on = true;
        this._checkQuests();
        return { ok: true, lasersOff: this.maze.lasersOff.slice() };
      }
      case 'beatBoss': { // the boss in the arena falls; the next one comes, or the team wins
        const boss = this.enemies.find((e) => e.alive && cfg.LASER_BOSSES.includes(e.type));
        if (!boss) return { ok: false, error: 'No boss in the arena' };
        this._damageEnemy(boss, boss.hp, null);
        return { ok: true, beaten: boss.type, status: this.status };
      }
      case 'freeze': { // stands still until {on: false} or a reset
        this.frozen = cmd.on !== false;
        return { ok: true, frozen: this.frozen };
      }
      case 'winMatch': {
        this.enterStage(STAGES[STAGES.length - 1].id);
        for (const e of this.enemies) e.alive = false;
        this._completeMatchVictory({ record: cmd.record !== false });
        return { ok: true, status: this.status, run: this.lastRun };
      }
      case 'loseGold': {
        if (this.stage !== 'gold_defence') this.enterGoldDefence();
        this._triggerGoldStolenDefeat();
        return { ok: true, status: this.status, lossReason: this.lossReason };
      }
      case 'giveGear': {
        const p = this.players.get(Number(cmd.playerId));
        if (!p) return { ok: false, error: 'Player not found' };
        const tier = cfg.TIERS.includes(cmd.tier) ? cmd.tier : 'diamond';
        const kind = ['sword', 'armour', 'bow'].includes(cmd.kind) ? cmd.kind : 'sword';
        const res = this._giveItem(p, { id: this.nextEntityId++, kind, tier });
        return { ok: true, toast: res.text, armour: this._armourTier(p), equipped: this.getEquippedAndExtras(p).equipped };
      }
      case 'giveConsumable': {
        const p = this.players.get(Number(cmd.playerId));
        if (!p) return { ok: false, error: 'Player not found' };
        const kind = ['medkit', 'speed', 'strength'].includes(cmd.kind) ? cmd.kind : 'medkit';
        const count = Math.max(1, Math.round(Number(cmd.count) || 1));
        const res = this._giveConsumable(p, kind, count);
        return { ok: true, toast: res.text, consumables: { ...p.consumables } };
      }
      case 'hurtPlayer': {
        const p = this.players.get(Number(cmd.playerId));
        if (!p) return { ok: false, error: 'Player not found' };
        p.invulnTimer = 0;
        this._damagePlayer(p, Number(cmd.amount) || 999);
        return { ok: true, hp: p.hp, revivesLeft: p.revivesLeft, armour: this._armourTier(p) };
      }
      case 'moveEnemy': {
        const e = this.enemies.find((en) => en.id === Number(cmd.enemyId) && en.alive);
        if (!e) return { ok: false, error: 'Enemy not found' };
        const x = Number(cmd.x);
        const y = Number(cmd.y);
        if (!this.isWalkable(x, y)) return { ok: false, error: 'Not walkable' };
        Object.assign(e, { x, y, rx: x, ry: y, homeX: x, homeY: y, windup: 0, pathCache: null });
        return { ok: true, id: e.id, x, y };
      }
      case 'spawnCrate': {
        const c = this.spawnRandomCrate();
        return c ? { ok: true, crate: { id: c.id, x: c.x, y: c.y } } : { ok: false, error: 'No free tile' };
      }
      case 'setElapsed': {
        const sec = Math.max(0, Number(cmd.seconds) || 0);
        this.startedAt = Date.now() - sec * 1000;
        return { ok: true, elapsedSec: sec };
      }
      case 'reset': {
        this.resetWorld({ keepPlayers: cmd.keepPlayers !== false });
        return { ok: true, status: this.status };
      }
      default:
        return { ok: false, error: `Unknown debug action: ${cmd.action}` };
    }
  }

  tick(dt) {
    this.tickCount++;
    this.sfxQueue = [];
    if (this.frozen) return;

    // Decay transient effects & banners
    for (let i = this.effects.length - 1; i >= 0; i--) {
      this.effects[i].ttl -= dt;
      if (this.effects[i].ttl <= 0) this.effects.splice(i, 1);
    }
    for (let i = this.banners.length - 1; i >= 0; i--) {
      this.banners[i].ttl -= dt;
      if (this.banners[i].ttl <= 0) this.banners.splice(i, 1);
    }
    for (const d of this.drops) {
      if (d.ignoreTimer > 0) d.ignoreTimer = Math.max(0, d.ignoreTimer - dt);
    }

    if (this.status !== 'playing') return;

    // 0. Supply crates keep spawning every CRATE_SPAWN_SECONDS once the run has started
    if (this.startedAt !== null) this._tickCrateSpawner(dt);

    // 0.5 Portal countdown (VQ6)
    if (this.stage === 'dungeon' && this.portal && this.portal.countdown !== null) {
      this.portal.countdown = Math.max(0, this.portal.countdown - dt);
      const secLeft = Math.ceil(this.portal.countdown);
      if (secLeft > 0 && secLeft !== this.portal.lastBeepSec) {
        this.portal.lastBeepSec = secLeft;
        this._queueSfx('portal_tick');
      }
      if (this.portal.countdown <= 0) {
        this._finishStage();
        return;
      }
    }

    // The villagers' thanks run out: everybody goes on together
    if (this.thanks) {
      this.thanks.countdown = Math.max(0, this.thanks.countdown - dt);
      if (this.thanks.countdown <= 0) {
        this._finishStage();
        return;
      }
    }
    if (this.maze) this._tickMazeBosses(dt);

    // 1. Update Players (free movement + buff timers + interactions)
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
      if (p.meleeCd > 0) p.meleeCd = Math.max(0, p.meleeCd - dt);
      if (p.bowCd > 0) p.bowCd = Math.max(0, p.bowCd - dt);
      if (p.hurtFlash > 0) p.hurtFlash = Math.max(0, p.hurtFlash - dt);
      if (p.buffs.speed > 0) p.buffs.speed = Math.max(0, p.buffs.speed - dt);
      if (p.buffs.strength > 0) p.buffs.strength = Math.max(0, p.buffs.strength - dt);

      if (p.moveX !== 0 || p.moveY !== 0) {
        const spd = this._playerSpeed(p);
        const moved = this._moveCircle(p, p.moveX * spd, p.moveY * spd, dt, cfg.PLAYER_RADIUS, { avoidStart: false });
        p.distAccum += moved;
        if (p.distAccum >= 1) {
          const whole = Math.floor(p.distAccum);
          p.stepCount = (p.stepCount || 0) + whole;
          p.distAccum -= whole;
        }
      }

      this._tryOpenNearbyCrates(p, 0.78);
      this._tryPickupDrops(p);
      this._tryUnlockGatesAndVault(p);
      if (this.maze) this._tickPlayerInMaze(p, dt);
    }

    // 2. Update Arrows
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.ttl -= dt;
      const target = this.enemies.find((e) => e.id === a.targetId);
      if (!target || !target.alive || a.ttl <= 0) {
        this._addEffect({ type: 'burst', x: a.x, y: a.y, color: a.color, ttl: 0.2 });
        this.arrows.splice(i, 1);
        continue;
      }
      const vx = target.rx - a.x;
      const vy = target.ry - a.y;
      const dist = Math.hypot(vx, vy);
      const step = cfg.PLAYER_ARROW_SPEED * dt;
      if (dist <= step + 0.35 && this._hasLineOfSight(a.x, a.y, target.rx, target.ry)) {
        const shooter = this.players.get(a.ownerId) || null;
        this._damageEnemy(target, a.dmg, shooter);
        this._queueSfx('hit');
        this.arrows.splice(i, 1);
        continue;
      }
      a.dx = vx / (dist || 1);
      a.dy = vy / (dist || 1);
      const nx = a.x + a.dx * step;
      const ny = a.y + a.dy * step;
      if (!this._hasLineOfSight(a.x, a.y, nx, ny)) {
        this._addEffect({ type: 'burst', x: a.x, y: a.y, color: '#94a3b8', ttl: 0.25 });
        this.arrows.splice(i, 1);
        continue;
      }
      a.x = nx;
      a.y = ny;
    }

    // 3. Update Enemies
    const livingPlayers = Array.from(this.players.values()).filter((p) => p.alive);
    if (this.stage === 'gold_defence') {
      this._tickBandits(dt, livingPlayers);
    } else if (livingPlayers.length > 0) {
      this._tickDungeonEnemies(dt, livingPlayers);
    }
  }

  // Short bounded reverse BFS to find the best next tile center when LOS is blocked
  _nextPathWaypoint(fromX, fromY, toX, toY, avoidStart = false) {
    const sx = Math.round(fromX), sy = Math.round(fromY);
    const gx = Math.round(toX), gy = Math.round(toY);
    if (sx === gx && sy === gy) return { x: toX, y: toY };
    if (!inBounds(gx, gy) || !inBounds(sx, sy)) return { x: toX, y: toY };

    const W = this.map.width;
    const H = this.map.height;
    const seen = new Uint8Array(W * H);
    const q = [gx, gy];
    seen[idx(gx, gy)] = 1;
    let found = false;
    let popped = 0;

    for (let head = 0; head < q.length && popped < 140; head += 2) {
      popped++;
      const cx = q[head], cy = q[head + 1];
      if (cx === sx && cy === sy) { found = true; break; }
      for (const [dx, dy] of CARDINAL_DIRS) {
        const nx = cx + dx, ny = cy + dy;
        if (!inBounds(nx, ny)) continue;
        const id = idx(nx, ny);
        if (seen[id] || this._isSolidTile(nx, ny, avoidStart)) continue;
        seen[id] = 1;
        if (nx === sx && ny === sy) {
          // cx, cy is the immediate next tile from (sx, sy) toward (gx, gy)!
          return { x: cx, y: cy };
        }
        q.push(nx, ny);
      }
    }
    // Level 3: no way through (a laser is on). The first level keeps its old straight line.
    return found || !this.maze ? { x: toX, y: toY } : null;
  }

  // Soft separation vector so enemies fan out instead of stacking on one pixel
  _separationVector(enemy) {
    let sx = 0, sy = 0;
    const minSep = enemy.radius * 2 + 0.1;
    for (const other of this.enemies) {
      if (other === enemy || !other.alive) continue;
      const dx = enemy.rx - other.rx;
      const dy = enemy.ry - other.ry;
      const d = Math.hypot(dx, dy);
      if (d > 0.001 && d < minSep) {
        const push = (minSep - d) / minSep;
        sx += (dx / d) * push;
        sy += (dy / d) * push;
      }
    }
    return { sx, sy };
  }

  _resolveEnemyWindup(e, dt, livingPlayers) {
    e.windup = Math.max(0, e.windup - dt);
    if (e.windup > 0) return true;
    e.attackCd = e.attackCooldown;
    e.telegraph = 0.15;
    if (e.cleave) {
      // Boss / Giant / Mega Boss cleave hits all players still inside melee reach!
      for (const p of livingPlayers) {
        if (this.canMeleeReach(e.rx, e.ry, p.rx, p.ry, cfg.ENEMY_MELEE_REACH + 0.12)) {
          this._damagePlayer(p, e.damage);
        }
      }
    } else {
      const tgt = this.players.get(e.windupTargetId);
      if (tgt && tgt.alive && this.canMeleeReach(e.rx, e.ry, tgt.rx, tgt.ry, cfg.ENEMY_MELEE_REACH + 0.1)) {
        this._damagePlayer(tgt, e.damage);
      }
    }
    e.windupTargetId = null;
    return true;
  }

  _steerEnemyToward(e, tx, ty, dt, { avoidStart = false, speedMult = 1 } = {}) {
    let aimX = tx;
    let aimY = ty;
    if (!this._hasLineOfSight(e.rx, e.ry, tx, ty)) {
      if (!e.pathCache || e.pathCache.ttl <= 0) {
        const wp = this._nextPathWaypoint(e.rx, e.ry, tx, ty, avoidStart) || { x: e.rx, y: e.ry };
        e.pathCache = { x: wp.x, y: wp.y, ttl: 0.25 };
      }
      aimX = e.pathCache.x;
      aimY = e.pathCache.y;
    } else {
      e.pathCache = null;
    }

    const dx = aimX - e.rx;
    const dy = aimY - e.ry;
    const d = Math.hypot(dx, dy);
    if (d < 0.05) return;
    let vx = dx / d;
    let vy = dy / d;
    const { sx, sy } = this._separationVector(e);
    vx += sx * 0.55;
    vy += sy * 0.55;
    const vLen = Math.hypot(vx, vy) || 1;
    const spd = e.speed * speedMult;
    this._moveCircle(e, (vx / vLen) * spd, (vy / vLen) * spd, dt, e.radius, { avoidStart });
  }

  _tickDungeonEnemies(dt, livingPlayers) {
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (e.hurtFlash > 0) e.hurtFlash = Math.max(0, e.hurtFlash - dt);
      if (e.attackCd > 0) e.attackCd = Math.max(0, e.attackCd - dt);
      if (e.telegraph > 0) e.telegraph = Math.max(0, e.telegraph - dt);
      if (e.pathCache) e.pathCache.ttl -= dt;

      if (e.windup > 0) {
        this._resolveEnemyWindup(e, dt, livingPlayers);
        continue;
      }

      // Nearest living player (not standing on Start safe pad)
      let nearest = null;
      let nearestDist = Infinity;
      for (const p of livingPlayers) {
        const d = Math.hypot(p.rx - e.rx, p.ry - e.ry);
        if (d < nearestDist) {
          nearestDist = d;
          nearest = p;
        }
      }
      if (nearestDist > 16) continue;

      // Melee attack if within reach and clear LOS
      if (nearest && nearestDist <= cfg.ENEMY_MELEE_REACH && this.canMeleeReach(e.rx, e.ry, nearest.rx, nearest.ry, cfg.ENEMY_MELEE_REACH)) {
        if (e.attackCd <= 0) {
          e.windup = e.windupTime;
          e.windupTargetId = nearest.id;
        }
        continue;
      }

      const homeDist = Math.hypot(e.rx - e.homeX, e.ry - e.homeY);
      const nearestOnStart = nearest && this.map.grid[idx(Math.round(nearest.rx), Math.round(nearest.ry))] === TILE.START;
      if (nearest && !nearestOnStart && nearestDist <= e.aggroRange && homeDist <= e.leashRange) {
        this._steerEnemyToward(e, nearest.rx, nearest.ry, dt, { avoidStart: true });
      } else if (homeDist > 1.8) {
        this._steerEnemyToward(e, e.homeX, e.homeY, dt, { avoidStart: true, speedMult: 0.85 });
      } else {
        // Gentle local patrol near home
        e.wanderCd -= dt;
        if (e.wanderTimer > 0) {
          e.wanderTimer -= dt;
          this._moveCircle(e, e.wanderDx * e.speed * 0.5, e.wanderDy * e.speed * 0.5, dt, e.radius, { avoidStart: true });
        } else if (e.wanderCd <= 0) {
          e.wanderCd = 1.8 + Math.random() * 2.2;
          const ang = Math.random() * Math.PI * 2;
          e.wanderDx = Math.cos(ang);
          e.wanderDy = Math.sin(ang);
          e.wanderTimer = 0.6 + Math.random() * 0.6;
        }
      }
    }
  }

  // VQ6: Bandit AI — march to Gold Pile, steal gold, aggro on attackers when hit, return to gold
  _tickBandits(dt, livingPlayers) {
    const goldPos = this.map.goldPos;
    let stealingCount = 0;
    let aliveCount = 0;
    if (this.goldWarnCd > 0) this.goldWarnCd = Math.max(0, this.goldWarnCd - dt);

    for (const e of this.enemies) {
      if (!e.alive || e.type !== 'bandit') continue;
      aliveCount++;
      if (e.hurtFlash > 0) e.hurtFlash = Math.max(0, e.hurtFlash - dt);
      if (e.attackCd > 0) e.attackCd = Math.max(0, e.attackCd - dt);
      if (e.telegraph > 0) e.telegraph = Math.max(0, e.telegraph - dt);
      if (e.pathCache) e.pathCache.ttl -= dt;

      if (e.windup > 0) {
        e.stealing = false;
        this._resolveEnemyWindup(e, dt, livingPlayers);
        continue;
      }

      if (e.aiState === 'aggro') {
        e.stealing = false;
        e.aggroTimer -= dt;
        const tgt = this.players.get(e.aggroTargetId);
        const distTgt = tgt && tgt.alive ? Math.hypot(tgt.rx - e.rx, tgt.ry - e.ry) : Infinity;
        if (!tgt || !tgt.alive || e.aggroTimer <= 0 || distTgt > cfg.BANDIT_AGGRO_LEASH) {
          e.aiState = 'to_gold';
          e.aggroTargetId = null;
          e.aggroTimer = 0;
        } else {
          if (distTgt <= cfg.ENEMY_MELEE_REACH && this.canMeleeReach(e.rx, e.ry, tgt.rx, tgt.ry, cfg.ENEMY_MELEE_REACH)) {
            if (e.attackCd <= 0) {
              e.windup = e.windupTime;
              e.windupTargetId = tgt.id;
            }
          } else {
            this._steerEnemyToward(e, tgt.rx, tgt.ry, dt, { avoidStart: false });
          }
          continue;
        }
      }

      // Heading to gold or actively stealing gold
      const dGold = Math.hypot(goldPos.x - e.rx, goldPos.y - e.ry);
      if (dGold <= cfg.GOLD_STEAL_RADIUS) {
        e.aiState = 'stealing';
        e.stealing = true;
        stealingCount++;
        // Gentle separation around the gold pile so bandits don't stack on top of each other
        const { sx, sy } = this._separationVector(e);
        if (Math.hypot(sx, sy) > 0.05) {
          this._moveCircle(e, sx * e.speed * 0.45, sy * e.speed * 0.45, dt, e.radius, { avoidStart: false });
        }
      } else {
        e.aiState = 'to_gold';
        e.stealing = false;
        this._steerBanditToGold(e, dt);
      }
    }

    if (stealingCount > 0 && this.status === 'playing') {
      const extraPlayers = Math.max(0, livingPlayers.length - 2);
      const drainScale = 1 + extraPlayers * (cfg.GOLD_DRAIN_SCALE_PER_EXTRA_PLAYER || 0);
      this.goldHp = Math.max(0, +(this.goldHp - stealingCount * cfg.BANDIT_GOLD_DRAIN_PER_SEC * drainScale * dt).toFixed(3));
      if (this.goldWarnCd <= 0) {
        this.goldWarnCd = 4.0;
        this._queueSfx('gold_warn');
      }
      if (this.goldHp <= 0) {
        this._triggerGoldStolenDefeat();
        return;
      }
    }

    if (aliveCount === 0) this._checkGoldSaved();
  }

  _steerBanditToGold(e, dt) {
    const goldPos = this.map.goldPos;
    let aimX = goldPos.x;
    let aimY = goldPos.y;

    if (!this._hasLineOfSight(e.rx, e.ry, goldPos.x, goldPos.y) && this.goldDist) {
      const tx = Math.round(e.rx);
      const ty = Math.round(e.ry);
      let bestD = this.goldDist[idx(tx, ty)];
      if (bestD < 0) bestD = 9999;
      let bx = tx, by = ty;
      for (const [dx, dy] of EIGHT_DIRS) {
        const nx = tx + dx, ny = ty + dy;
        if (!inBounds(nx, ny)) continue;
        if (dx !== 0 && dy !== 0 && (!this.isWalkable(tx + dx, ty) || !this.isWalkable(tx, ty + dy))) continue;
        const nd = this.goldDist[idx(nx, ny)];
        if (nd >= 0 && nd < bestD) {
          bestD = nd;
          bx = nx;
          by = ny;
        }
      }
      aimX = bx;
      aimY = by;
    }

    const dx = aimX - e.rx;
    const dy = aimY - e.ry;
    const d = Math.hypot(dx, dy);
    if (d < 0.05) return;
    let vx = dx / d;
    let vy = dy / d;
    const { sx, sy } = this._separationVector(e);
    vx += sx * 0.55;
    vy += sy * 0.55;
    const vLen = Math.hypot(vx, vy) || 1;
    this._moveCircle(e, (vx / vLen) * e.speed, (vy / vLen) * e.speed, dt, e.radius, { avoidStart: false });
  }

  // ---------- Crate spawner ----------
  _activeCrateCount() {
    let n = 0;
    for (const c of this.crates) if (!c.opened) n++;
    return n;
  }

  _tickCrateSpawner(dt) {
    this.nextCrateIn -= dt;
    if (this.nextCrateIn > 0) return;
    this.nextCrateIn += Math.max(1, cfg.CRATE_SPAWN_SECONDS);
    if (this.nextCrateIn <= 0) this.nextCrateIn = Math.max(1, cfg.CRATE_SPAWN_SECONDS);
    for (let i = this.cratesPerSpawn(); i > 0; i--) {
      if (this._activeCrateCount() >= cfg.MAX_CRATES_ON_MAP) return;
      this.spawnRandomCrate();
    }
  }

  // 2 crates per drop with 1-2 players, 3 with 3 or more.
  cratesPerSpawn() {
    return this.players.size >= cfg.CRATES_MANY_PLAYERS ? cfg.CRATES_PER_SPAWN_MANY : cfg.CRATES_PER_SPAWN;
  }

  _reachableTiles() {
    const { width, height } = this.map;
    const seen = new Uint8Array(width * height);
    const start = this.map.startPos;
    const q = [start.x, start.y];
    seen[idx(start.x, start.y)] = 1;
    for (let head = 0; head < q.length; head += 2) {
      const cx = q[head];
      const cy = q[head + 1];
      for (const [dx, dy] of CARDINAL_DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!inBounds(nx, ny) || seen[idx(nx, ny)] || !this.isWalkable(nx, ny)) continue;
        seen[idx(nx, ny)] = 1;
        q.push(nx, ny);
      }
    }
    return seen;
  }

  _pickCrateTile() {
    const FLOORS = new Set([TILE.FLOOR_MAZE, TILE.FLOOR_OPEN, TILE.FLOOR_BATTLE, TILE.FLOOR_ARENA, TILE.FLOOR_LASER]);
    const taken = new Set();
    const mark = (x, y) => taken.add(`${Math.round(x)},${Math.round(y)}`);
    for (const p of this.players.values()) mark(p.rx, p.ry);
    for (const e of this.enemies) if (e.alive) mark(e.rx, e.ry);
    for (const c of this.crates) if (!c.opened) mark(c.x, c.y);
    for (const d of this.drops) mark(d.x, d.y);
    if (this.portal) mark(this.portal.x, this.portal.y);

    const reach = this._reachableTiles();
    const near = [];
    const any = [];
    for (let y = 0; y < this.map.height; y++) {
      for (let x = 0; x < this.map.width; x++) {
        if (!FLOORS.has(this.map.grid[idx(x, y)]) || taken.has(`${x},${y}`)) continue;
        (reach[idx(x, y)] ? near : any).push({ x, y });
      }
    }
    const pool = near.length ? near : any;
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  }

  spawnRandomCrate() {
    const t = this._pickCrateTile();
    if (!t) return null;
    const crate = { id: this.nextEntityId++, x: t.x, y: t.y, opened: false, spawnedAt: Date.now() };
    this.crates.push(crate);
    this._addEffect({ type: 'spawn', x: t.x, y: t.y, color: '#fbbf24', ttl: 0.9 });
    this._addEffect({ type: 'popup', x: t.x, y: t.y - 0.4, text: 'NEW CRATE!', color: '#fde68a', ttl: 1.4 });
    this._queueSfx('crate_spawn');
    return crate;
  }

  _tryPickupDrops(player) {
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      if (d.ignorePlayerId === player.id && d.ignoreTimer > 0) continue;
      const dist = Math.hypot(d.x - player.rx, d.y - player.ry);
      const radius = d.kind === 'key' ? 1.35 : 0.85;
      if (dist > radius) continue;
      // Only a better piece is picked up, so nobody takes back what they have just replaced (VQ11)
      if (d.kind === 'item' && this._rank(d.item) <= this._rank(this.getEquippedAndExtras(player).equipped[d.item.kind])) continue;

      if (d.kind === 'key') {
        this.teamKeys[d.keyType]++;
        const names = { boss: 'Boss Key', iron: 'Iron Key', diamond: 'Diamond Key' };
        const colors = { boss: '#fbbf24', iron: '#cbd5e1', diamond: '#38bdf8' };
        this._setPlayerToast(player, `Collected ${names[d.keyType]}!`);
        this._addEffect({
          type: 'popup',
          x: d.x,
          y: d.y - 0.4,
          text: `+${names[d.keyType]}`,
          color: colors[d.keyType],
          ttl: 1.2,
        });
        if (d.keyType === 'boss' && this.teamKeys.boss >= cfg.KEYS_FOR_LOCK && !this.lockOpen) {
          this._pushBanner('3/3 BOSS KEYS!', 'Head to the Lock gate at bottom-left of the maze!', '#fbbf24', 4.0);
        } else if (d.keyType === 'iron' && this.teamKeys.iron >= cfg.KEYS_FOR_IRON_FENCE && !this.ironFenceOpen) {
          this._pushBanner('3/3 IRON KEYS!', 'Head to the Iron Fence to enter the Plain Battle Field!', '#cbd5e1', 4.0);
        } else if (d.keyType === 'diamond') {
          this._pushBanner('DIAMOND KEY COLLECTED!', 'Return to the Diamond Vault at the top of the maze!', '#38bdf8', 5.0);
        }
        this._queueSfx('key');
        this.drops.splice(i, 1);
      } else if (d.kind === 'item') {
        this.drops.splice(i, 1);
        const { label } = this._giveItem(player, d.item);
        this._addEffect({
          type: 'popup',
          x: d.x,
          y: d.y - 0.35,
          text: `+${label}`,
          color: cfg.TIER_META[d.item.tier].color,
          ttl: 0.9,
        });
        this._queueSfx('pickup');
      }
    }
  }

  getObjectiveText() {
    if (this.status === 'won') return 'ALL THREE BOSSES BEATEN — TEAM VICTORY!';
    if (this.status === 'lost') {
      return this.lossReason === 'gold_stolen'
        ? 'THE GOLD WAS STOLEN — PRESS RESET TO PLAY AGAIN'
        : 'ALL PLAYERS DOWN — PRESS RESET TO PLAY AGAIN';
    }
    if (this.thanks) return `The gold is safe! On to the laser maze in ${Math.ceil(this.thanks.countdown)}s…`;
    if (this.maze) return this._mazeObjective();
    if (this.stage === 'gold_defence') {
      const alive = this.enemies.filter((e) => e.alive && e.type === 'bandit').length;
      const pct = Math.ceil((this.goldHp / this.goldMaxHp) * 100);
      return `GOLD DEFENCE: Defeat ${alive}/${cfg.BANDIT_TOTAL} Bandits · Gold ${pct}%`;
    }
    if (this.portal) {
      if (this.portal.countdown !== null) {
        return `PORTAL ACTIVATED! Entering Gold Defence in ${Math.ceil(this.portal.countdown)}s…`;
      }
      return 'Diamond Vault opened! Walk into the Portal to enter Gold Defence!';
    }
    if (!this.lockOpen) {
      if (this.teamKeys.boss < cfg.KEYS_FOR_LOCK) {
        return `Defeat Maze Bosses for Boss Keys (${this.teamKeys.boss}/${cfg.KEYS_FOR_LOCK})`;
      }
      return '3/3 Boss Keys! Go to the Lock gate (bottom-left of maze)';
    }
    if (!this.ironFenceOpen) {
      if (this.teamKeys.iron < cfg.KEYS_FOR_IRON_FENCE) {
        return `Defeat Iron Giants in the Top-Left Open Area (${this.teamKeys.iron}/${cfg.KEYS_FOR_IRON_FENCE} Iron Keys)`;
      }
      return '3/3 Iron Keys! Open the Iron Fence on the diagonal path';
    }
    if (this.teamKeys.diamond < cfg.KEYS_FOR_VAULT) {
      return 'Slay the Mega Boss in the Plain Battle Field for the Diamond Key!';
    }
    return 'Bring the Diamond Key to the Diamond Vault (top of maze) to open the Portal!';
  }

  _mazeObjective() {
    const { lasersOff, bossIndex, bossIn } = this.maze;
    const zone = this._mazeZone();
    if (zone < lasersOff.length) {
      const left = this._questLeft(zone);
      const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
      const todo = [];
      if (left.guards) todo.push(`defeat ${count(left.guards, 'guard')}`);
      if (left.levers) todo.push(`pull ${count(left.levers, 'lever')}`);
      return `Laser ${zone + 1}: ${todo.join(' and ')} to switch it off`;
    }
    const total = cfg.LASER_BOSSES.length;
    if (bossIn !== null) return `Boss ${bossIndex + 2} of ${total} comes in ${Math.ceil(bossIn)}s: go to the boss room`;
    return `Boss ${bossIndex + 1} of ${total}: defeat the ${cfg.ENEMY_TYPES[cfg.LASER_BOSSES[bossIndex]].label}!`;
  }

  _thanksSnapshot(withVillagers) {
    if (!this.thanks) return null;
    const { countdown, duration, villagers } = this.thanks;
    return {
      countdown: +countdown.toFixed(2),
      countdownSec: Math.ceil(countdown),
      duration,
      ...(withVillagers ? { villagers } : {}),
    };
  }

  _mazeSnapshot(withLevers) {
    if (!this.maze) return null;
    const { lasersOff, quests, levers, bossIndex, bossIn } = this.maze;
    const zone = this._mazeZone();
    const boss = this.enemies.find((e) => e.alive && cfg.LASER_BOSSES.includes(e.type));
    return {
      lasers: quests.map((q, i) => {
        const left = this._questLeft(i);
        return { id: i, on: !lasersOff[i], current: i === zone, guards: q.guards, guardsLeft: left.guards, levers: q.levers, leversLeft: left.levers };
      }),
      bossPhase: zone === lasersOff.length,
      bossTotal: cfg.LASER_BOSSES.length,
      bossesBeaten: Math.max(0, bossIndex + (boss || bossIndex < 0 ? 0 : 1)),
      bossInSec: bossIn === null ? null : Math.ceil(bossIn),
      boss: boss ? { number: bossIndex + 1, name: cfg.ENEMY_TYPES[boss.type].label, hp: boss.hp, maxHp: boss.maxHp } : null,
      ...(withLevers ? { levers: levers.map(({ id, x, y, on, quest }) => ({ id, x, y, on, quest })) } : {}),
    };
  }

  getMapInitPayload() {
    return {
      type: 'map',
      mapVersion: this.mapVersion,
      stage: this.stage,
      mapId: this.map.id,
      width: this.map.width,
      height: this.map.height,
      speed: cfg.PLAYER_SPEED_TILES_PER_SEC,
      grid: Array.from(this.map.grid),
      startPos: this.map.startPos,
      vaultPos: this.map.vaultPos,
      goldPos: this.map.goldPos,
      goldTiles: this.map.goldTiles,
      lockTiles: this.map.lockTiles,
      ironFenceTiles: this.map.ironFenceTiles,
      lasers: this.map.lasers || [],
      labels: this.map.labels || [],
      tierMeta: cfg.TIER_META,
    };
  }

  _portalSnapshot() {
    if (!this.portal) return null;
    return {
      x: this.portal.x,
      y: this.portal.y,
      triggeredBy: this.portal.triggeredBy,
      countdown: this.portal.countdown !== null ? +this.portal.countdown.toFixed(2) : null,
      countdownSec: this.portal.countdown !== null ? Math.ceil(this.portal.countdown) : null,
      duration: this.portal.duration,
    };
  }

  _goldDefenceSnapshot() {
    if (this.stage !== 'gold_defence') return null;
    let banditsAlive = 0;
    let banditsStealing = 0;
    for (const e of this.enemies) {
      if (e.alive && e.type === 'bandit') {
        banditsAlive++;
        if (e.stealing) banditsStealing++;
      }
    }
    return {
      goldX: this.map.goldPos.x,
      goldY: this.map.goldPos.y,
      goldHp: +this.goldHp.toFixed(1),
      goldMaxHp: this.goldMaxHp,
      goldPct: Math.max(0, Math.min(100, Math.round((this.goldHp / this.goldMaxHp) * 100))),
      banditsTotal: cfg.BANDIT_TOTAL,
      banditsAlive,
      banditsDefeated: cfg.BANDIT_TOTAL - banditsAlive,
      banditsStealing,
    };
  }

  getTvSnapshot() {
    const playersArr = Array.from(this.players.values())
      .sort((a, b) => a.id - b.id)
      .map((p) => {
        const { equipped, extras } = this.getEquippedAndExtras(p);
        return {
          id: p.id,
          name: p.name,
          armour: this._armourTier(p),
          color: cfg.TIER_META[this._armourTier(p)].color,
          outline: cfg.TIER_META[this._armourTier(p)].outline,
          accent: p.accent,
          connected: p.connected,
          graceSec: p.connected ? null : Math.max(0, Math.ceil((cfg.DISCONNECT_GRACE_MS - (Date.now() - p.lastSeen)) / 1000)),
          x: +p.rx.toFixed(3),
          y: +p.ry.toFixed(3),
          rx: +p.rx.toFixed(3),
          ry: +p.ry.toFixed(3),
          facingX: +p.facingX.toFixed(3),
          facingY: +p.facingY.toFixed(3),
          steps: p.stepCount || 0,
          hp: p.hp,
          maxHp: p.maxHp,
          revivesLeft: p.revivesLeft,
          alive: p.alive,
          invuln: p.invulnTimer > 0,
          hurtFlash: p.hurtFlash > 0,
          equipped: {
            sword: equipped.sword ? equipped.sword.tier : null,
            armour: equipped.armour ? equipped.armour.tier : null,
            bow: equipped.bow ? equipped.bow.tier : null,
          },
          consumables: { ...p.consumables },
          buffs: {
            speedSec: p.buffs.speed > 0 ? Math.ceil(p.buffs.speed) : 0,
            strengthSec: p.buffs.strength > 0 ? Math.ceil(p.buffs.strength) : 0,
          },
          extrasCount: extras.length,
          stats: p.stats,
        };
      });

    const aliveEnemies = [];
    for (const e of this.enemies) {
      if (!e.alive) continue;
      aliveEnemies.push({
        id: e.id,
        type: e.type,
        x: +e.rx.toFixed(2),
        y: +e.ry.toFixed(2),
        rx: +e.rx.toFixed(2),
        ry: +e.ry.toFixed(2),
        hp: e.hp,
        maxHp: e.maxHp,
        hurt: e.hurtFlash > 0,
        tele: e.telegraph > 0 || e.windup > 0,
        windup: e.windup > 0 ? +(1 - e.windup / e.windupTime).toFixed(2) : 0,
        stealing: Boolean(e.stealing),
        aggro: e.type === 'bandit' && e.aiState === 'aggro',
      });
    }

    const activeCrates = [];
    for (const c of this.crates) {
      if (!c.opened) activeCrates.push({ id: c.id, x: c.x, y: c.y });
    }

    const dropsArr = this.drops.map((d) => ({
      id: d.id,
      x: d.x,
      y: d.y,
      kind: d.kind,
      keyType: d.keyType || null,
      itemKind: d.item ? d.item.kind : null,
      tier: d.item ? d.item.tier : null,
    }));

    return {
      type: 'state',
      tick: this.tickCount,
      mapVersion: this.mapVersion,
      stage: this.stage,
      maxPlayers: cfg.PLAYER_SLOTS.length,
      status: this.status,
      lossReason: this.lossReason,
      elapsedSec: this.startedAt === null ? 0 : Math.floor(((this.endedAt || Date.now()) - this.startedAt) / 1000),
      elapsedMs: this.startedAt === null ? 0 : (this.endedAt || Date.now()) - this.startedAt,
      runStarted: this.startedAt !== null,
      nextCrateSec: Math.max(0, Math.ceil(this.nextCrateIn)),
      crateEverySec: cfg.CRATE_SPAWN_SECONDS,
      cratesOnMap: this._activeCrateCount(),
      maxCrates: cfg.MAX_CRATES_ON_MAP,
      lastRun: this.lastRun,
      lockOpen: this.lockOpen,
      ironFenceOpen: this.ironFenceOpen,
      vaultOpen: this.vaultOpen,
      portal: this._portalSnapshot(),
      goldDefence: this._goldDefenceSnapshot(),
      thanks: this._thanksSnapshot(true),
      laserMaze: this._mazeSnapshot(true),
      teamKeys: this.teamKeys,
      objective: this.getObjectiveText(),
      players: playersArr,
      enemies: aliveEnemies,
      crates: activeCrates,
      drops: dropsArr,
      arrows: this.arrows.map((a) => ({
        id: a.id,
        ownerId: a.ownerId,
        x: +a.x.toFixed(2),
        y: +a.y.toFixed(2),
        dx: a.dx,
        dy: a.dy,
        color: a.color,
      })),
      effects: this.effects.map((fx) => ({
        type: fx.type,
        x: fx.x,
        y: fx.y,
        dx: fx.dx || 0,
        dy: fx.dy || 0,
        color: fx.color,
        text: fx.text || null,
        p: +(1 - fx.ttl / fx.maxTtl).toFixed(2),
      })),
      banners: this.banners.map((b) => ({ text: b.text, subtext: b.subtext, color: b.color })),
      sfx: this.sfxQueue,
    };
  }

  getPlayerHudSnapshot(slotId) {
    const p = this.players.get(slotId);
    if (!p) return null;
    const { equipped, extras } = this.getEquippedAndExtras(p);
    return {
      type: 'hud',
      status: this.status,
      lossReason: this.lossReason,
      stage: this.stage,
      playerId: p.id,
      name: p.name,
      armour: this._armourTier(p),
      color: cfg.TIER_META[this._armourTier(p)].color,
      outline: cfg.TIER_META[this._armourTier(p)].outline,
      accent: p.accent,
      armourLabel: cfg.TIER_META[this._armourTier(p)].label,
      hp: p.hp,
      maxHp: p.maxHp,
      revivesLeft: p.revivesLeft,
      alive: p.alive,
      x: +p.rx.toFixed(2),
      y: +p.ry.toFixed(2),
      lockOpen: this.lockOpen,
      ironFenceOpen: this.ironFenceOpen,
      vaultOpen: this.vaultOpen,
      portal: this._portalSnapshot(),
      goldDefence: this._goldDefenceSnapshot(),
      thanks: this._thanksSnapshot(false),
      laserMaze: this._mazeSnapshot(false),
      teamKeys: this.teamKeys,
      objective: this.getObjectiveText(),
      equipped: {
        sword: equipped.sword ? equipped.sword.tier : null,
        armour: equipped.armour ? equipped.armour.tier : null,
        bow: equipped.bow ? equipped.bow.tier : null,
      },
      consumables: { ...p.consumables },
      buffs: {
        speedSec: p.buffs.speed > 0 ? Math.ceil(p.buffs.speed) : 0,
        strengthSec: p.buffs.strength > 0 ? Math.ceil(p.buffs.strength) : 0,
      },
      extras: extras.map((it) => ({ kind: it.kind, tier: it.tier })),
      toast: p.toast,
    };
  }
}

module.exports = { GameEngine };
