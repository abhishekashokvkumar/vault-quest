'use strict';

// Single source of truth for game tuning & constants (Vault Quest v6).
// Player movement speed in tiles/sec (free 360° / 8-way normalised movement; VQ7).
const PLAYER_SPEED_TILES_PER_SEC = 4.0;
const PLAYER_RADIUS = 0.34; // circle collision radius in tiles (corridors are 2.0 tiles wide)

const TIERS = ['wooden', 'copper', 'iron', 'diamond', 'netherite'];

// `color` = the armour colour a player token takes when this is their best armour.
// `outline` = token outline (netherite is very dark, so it gets a light outline).
const TIER_META = {
  wooden:    { rank: 1, label: 'Wooden',    color: '#9a6434', outline: '#f3e2c7', swordDmg: 1, bowDmg: 0.5, armourReduction: 0.5 },
  copper:    { rank: 2, label: 'Copper',    color: '#ea7a2e', outline: '#ffe4cc', swordDmg: 2, bowDmg: 1.0, armourReduction: 0.5 },
  iron:      { rank: 3, label: 'Iron',      color: '#b8c2cc', outline: '#ffffff', swordDmg: 3, bowDmg: 2.0, armourReduction: 1.0 },
  diamond:   { rank: 4, label: 'Diamond',   color: '#22d3ee', outline: '#ecfeff', swordDmg: 4, bowDmg: 3.0, armourReduction: 1.5 },
  netherite: { rank: 5, label: 'Netherite', color: '#2b2233', outline: '#d8c8f0', swordDmg: 5, bowDmg: 4.0, armourReduction: 2.0 },
};

// VQ5: Crate loot odds (must sum to 1.0) and consumable effects.
// 20% medkit (+5 hearts, single tier), 10% speed potion (1.5x move speed, 30 s),
// 10% strength potion (1.5x damage, 30 s), 60% armour/weapon gear (45% sword, 45% armour, 10% bow).
const CRATE_LOOT_ODDS = {
  medkit: 0.20,
  speed: 0.10,
  strength: 0.10,
  gear: 0.60,
};

const CONSUMABLE_META = {
  medkit:   { kind: 'medkit',   label: 'Medkit',             short: 'MEDKIT',   color: '#22c55e', heal: 5 },
  speed:    { kind: 'speed',    label: 'Potion of Speed',    short: 'SPEED',    color: '#38bdf8', mult: 1.5, duration: 30 },
  strength: { kind: 'strength', label: 'Potion of Strength', short: 'STRENGTH', color: '#f97316', mult: 1.5, duration: 30 },
};

// Players are told apart by their number (P1-P8) and a thin slot-accent ring;
// the token's fill colour follows the armour (see TIER_META). Keep the accents in sync
// with SLOT_ACCENTS in public/shared.js. MAX_PLAYERS = PLAYER_SLOTS.length.
const PLAYER_SLOTS = [
  { id: 1, name: 'P1', accent: '#3b82f6', label: 'Blue ring' },
  { id: 2, name: 'P2', accent: '#f43f5e', label: 'Red ring' },
  { id: 3, name: 'P3', accent: '#22c55e', label: 'Green ring' },
  { id: 4, name: 'P4', accent: '#facc15', label: 'Yellow ring' },
  { id: 5, name: 'P5', accent: '#a855f7', label: 'Purple ring' },
  { id: 6, name: 'P6', accent: '#ec4899', label: 'Pink ring' },
  { id: 7, name: 'P7', accent: '#14b8a6', label: 'Teal ring' },
  { id: 8, name: 'P8', accent: '#f8fafc', label: 'White ring' },
];

// VQ8: Enemies retuned for free movement, medkits, and potions so sloppy teams lose and
// coordinated teams win with real effort.
// - stepSeconds = seconds per tile (move speed = 1 / stepSeconds tiles/sec; player is 4.0 tiles/sec, 6.0 w/ Speed).
// - windup = seconds between starting a hit (red ring shown) and landing; players can dodge out of reach.
// - cleave = true means the enemy hits ALL players inside melee reach when its wind-up lands (prevents mindless dogpiling).
// - bandit (VQ6, eased in VQ9): 38 HP (was 50), 4 damage before armour reduction (was 5), 20 bandits total.
//   Speed, wind-up and cooldown are unchanged from v5; the gold drain was eased too (BANDIT_GOLD_DRAIN_PER_SEC).
const ENEMY_TYPES = {
  minion: {
    type: 'minion', label: 'Minion', maxHp: 14, damage: 2.2,
    stepSeconds: 0.68, windup: 0.48, attackCooldown: 1.2,
    aggroRange: 5.5, leashRange: 10, radius: 0.30, cleave: false, dropKey: null,
  },
  boss: {
    type: 'boss', label: 'Maze Boss', maxHp: 36, damage: 3.2,
    stepSeconds: 0.80, windup: 0.60, attackCooldown: 1.35,
    aggroRange: 6.5, leashRange: 11, radius: 0.38, cleave: true, dropKey: 'boss',
  },
  iron_giant: {
    type: 'iron_giant', label: 'Iron Giant', maxHp: 95, damage: 5.0,
    stepSeconds: 0.96, windup: 0.74, attackCooldown: 1.5,
    aggroRange: 7.5, leashRange: 13, radius: 0.44, cleave: true, dropKey: 'iron',
  },
  mega_boss: {
    type: 'mega_boss', label: 'Mega Boss', maxHp: 195, damage: 7.0,
    stepSeconds: 1.08, windup: 0.84, attackCooldown: 1.6,
    aggroRange: 9.0, leashRange: 15, radius: 0.50, cleave: true, dropKey: 'diamond',
  },
  bandit: {
    type: 'bandit', label: 'Bandit', maxHp: 38, damage: 4,
    stepSeconds: 0.44, windup: 0.50, attackCooldown: 1.18,
    aggroRange: 7.0, leashRange: 11, radius: 0.32, cleave: false, dropKey: null,
  },
  // Level 3 (VQ13): guards for the quests, then three bosses one after another.
  maze_guard: {
    type: 'maze_guard', label: 'Maze Guard', maxHp: 34, damage: 4.0,
    stepSeconds: 0.56, windup: 0.55, attackCooldown: 1.3,
    aggroRange: 6.5, leashRange: 10, radius: 0.32, cleave: false, dropKey: null,
  },
  laser_boss_1: {
    type: 'laser_boss_1', label: 'Ruby Sentinel', maxHp: 300, damage: 4.5,
    stepSeconds: 0.80, windup: 0.80, attackCooldown: 1.5,
    aggroRange: 16, leashRange: 9.5, radius: 0.48, cleave: true, dropKey: null,
  },
  laser_boss_2: {
    type: 'laser_boss_2', label: 'Storm Golem', maxHp: 360, damage: 5.0,
    stepSeconds: 0.95, windup: 0.85, attackCooldown: 1.5,
    aggroRange: 16, leashRange: 9.5, radius: 0.50, cleave: true, dropKey: null,
  },
  laser_boss_3: {
    type: 'laser_boss_3', label: 'Prism King', maxHp: 440, damage: 5.5,
    stepSeconds: 0.75, windup: 0.80, attackCooldown: 1.4,
    aggroRange: 16, leashRange: 9.5, radius: 0.50, cleave: true, dropKey: null,
  },
};
const LASER_BOSSES = ['laser_boss_1', 'laser_boss_2', 'laser_boss_3'];

// Dungeon enemy HP scaling for larger teams (>2 players) so 4P/8P teams still face a real fight.
// Bandits are NOT HP-scaled; instead bandit gold drain scales with living team size so large
// teams still feel urgent pressure to stop stealing bandits.
const DUNGEON_HP_SCALE_PER_EXTRA_PLAYER = 0.20; // 1P/2P: 1.0x, 4P: 1.40x, 8P: 2.20x
const GOLD_DRAIN_SCALE_PER_EXTRA_PLAYER = 0.35; // 1P/2P: 1.0x, 4P: 1.70x, 8P: 3.10x
const LASER_HP_SCALE_PER_EXTRA_PLAYER = 0.45;   // level 3 guards and bosses, 2P: 1.0x, 4P: 1.90x, 8P: 3.70x
const LASER_HP_SOLO = 0.65;                     // the same for a player alone

module.exports = {
  MAP_W: 48,
  MAP_H: 27,
  TICK_HZ: 20,
  PLAYER_SPEED_TILES_PER_SEC,
  PLAYER_RADIUS,
  PLAYER_MAX_HP: 20,
  PLAYER_MAX_REVIVES: 3,
  PLAYER_START_ARMOUR: 'wooden', // everyone starts (and respawns) with wooden armour
  PLAYER_UNARMED_DMG: 0.5,
  PLAYER_MELEE_COOLDOWN: 0.36,
  PLAYER_MELEE_REACH: 1.55,      // continuous melee reach in tiles (blocked by walls/corners)
  ENEMY_MELEE_REACH: 1.35,       // enemy melee reach in tiles
  PLAYER_BOW_COOLDOWN: 0.55,
  PLAYER_BOW_RANGE: 3.5,         // auto-aim: nearest living enemy within this many tiles, with line of sight
  PLAYER_ARROW_SPEED: 10,        // tiles/sec (slow enough to see the arrow fly)
  PLAYER_RESPAWN_INVULN: 2.0,
  MIN_DAMAGE_TAKEN: 0.5,

  // VQ5: Crate loot & consumables
  CRATE_LOOT_ODDS,
  CONSUMABLE_META,
  MEDKIT_HEAL: CONSUMABLE_META.medkit.heal,
  POTION_SPEED_MULT: CONSUMABLE_META.speed.mult,
  POTION_STRENGTH_MULT: CONSUMABLE_META.strength.mult,
  POTION_DURATION_SEC: 30,

  // VQ6: Portal -> Gold Defence stage
  PORTAL_COUNTDOWN_SEC: Number(process.env.PORTAL_COUNTDOWN_SEC) > 0 ? Number(process.env.PORTAL_COUNTDOWN_SEC) : 5,
  PORTAL_TRIGGER_RADIUS: 0.95,
  BANDIT_TOTAL: 20,
  GOLD_MAX_HP: 100,              // Gold pile integrity (0 = bandits carried off the gold -> defeat)
  GOLD_STEAL_RADIUS: 2.35,       // Distance from gold center where a bandit can steal gold
  BANDIT_GOLD_DRAIN_PER_SEC: 1.20, // was 1.55 in v5 (VQ9). Base gold drained/sec per stealing bandit (scaled by living team size)
  BANDIT_AGGRO_DURATION: 6.0,    // Seconds a hit bandit chases its attacker before returning to the gold
  BANDIT_AGGRO_LEASH: 11.0,      // Max chase distance before returning to the gold

  // VQ12: the villagers' thanks after the gold stage
  VILLAGER_THANKS_SEC: Number(process.env.VILLAGER_THANKS_SEC) > 0 ? Number(process.env.VILLAGER_THANKS_SEC) : 8,
  VILLAGER_GIFT_TIER: 'diamond', // armour, sword and bow for everyone who has less

  // VQ13: level 3, the laser maze
  LASER_DAMAGE: 2,               // hearts per touch; armour does not help
  LASER_TOUCH_COOLDOWN: 0.8,     // seconds before the same player can be burnt again
  LASER_KNOCKBACK: 0.7,          // tiles a player is pushed away from the beam
  LEVER_REACH: 1.0,              // walk this close to a lever to pull it
  LASER_BOSSES,                  // one after another, in this order
  LASER_BOSS_PAUSE_SEC: 5,       // break before each boss
  LASER_BOSS_HEAL: 10,           // hearts for everyone when a boss falls and another one comes

  // VQ8: Balance scaling
  DUNGEON_HP_SCALE_PER_EXTRA_PLAYER,
  GOLD_DRAIN_SCALE_PER_EXTRA_PLAYER,
  LASER_HP_SCALE_PER_EXTRA_PLAYER,
  LASER_HP_SOLO,

  // Supply crates keep spawning on a random free floor tile (reachable areas first) every
  // CRATE_SPAWN_SECONDS once the run has started (default 20 s; env CRATE_SPAWN_SECONDS
  // overrides, e.g. 5 for testing). MAX_CRATES_ON_MAP caps unopened crates so a fast setting can't flood the map.
  CRATE_SPAWN_SECONDS: Number(process.env.CRATE_SPAWN_SECONDS) > 0 ? Number(process.env.CRATE_SPAWN_SECONDS) : 20,
  // Crates per drop: CRATES_PER_SPAWN with fewer than CRATES_MANY_PLAYERS players, else CRATES_PER_SPAWN_MANY.
  CRATES_PER_SPAWN: 2,
  CRATES_PER_SPAWN_MANY: 3,
  CRATES_MANY_PLAYERS: 3,
  MAX_CRATES_ON_MAP: Number(process.env.MAX_CRATES_ON_MAP) > 0 ? Number(process.env.MAX_CRATES_ON_MAP) : 20,
  LEADERBOARD_TOP: 10,      // rows per tab (1 … MAX_PLAYERS players, All)
  KEYS_FOR_LOCK: 3,
  KEYS_FOR_IRON_FENCE: 3,
  KEYS_FOR_VAULT: 1,
  // A dropped phone keeps its slot (and gear) for this long, then the slot is freed for someone else.
  // A phone that comes back later with its old token silently gets a fresh slot. Env override for tests.
  DISCONNECT_GRACE_MS: Number(process.env.DISCONNECT_GRACE_MS) > 0 ? Number(process.env.DISCONNECT_GRACE_MS) : 20 * 1000,
  // Liveness: phones/TVs send {type:'ping'} every few seconds; a client that pinged before and then
  // goes quiet this long is treated as dropped (a sleeping phone often leaves a half-open socket).
  CLIENT_SILENCE_MS: 15 * 1000,
  MAX_PLAYERS: PLAYER_SLOTS.length,
  TIERS,
  TIER_META,
  PLAYER_SLOTS,
  ENEMY_TYPES,
};
