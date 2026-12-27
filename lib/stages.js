'use strict';

const { buildMap, buildGoldMap, buildLaserMap } = require('./map');

// The levels of a match, in order. When a stage is done the engine goes to the next entry; after the last
// one the team wins. A new level is one more entry here plus its map; new rules go into the engine
// (GameEngine._setupStage for what is on the map, GameEngine.tick for what happens every tick).
//
//   buildMap      builds the map (see lib/map.js)
//   respawnGear   what a revived player, or one who joins late, starts with (default: only wooden armour)
//   minSword      a player who arrives without a sword gets this one
//   outro         'portal': a portal leads on; 'villagers': the villagers say thanks, then everybody moves on
//   toast, banner shown when the team arrives
const STAGES = [
  {
    id: 'dungeon',
    title: 'The Dungeon',
    buildMap,
    respawnGear: {},
    minSword: null,
    outro: 'portal',
  },
  {
    id: 'gold_defence',
    title: 'Gold Defence',
    buildMap: buildGoldMap,
    respawnGear: {},
    minSword: 'copper',
    outro: 'villagers',
    toast: 'GOLD DEFENCE! +1 Rally Revive — stop all 20 bandits!',
    banner: ['STAGE 2: GOLD DEFENCE!', 'Defeat all 20 Bandits before they steal the Gold Pile!', '#fbbf24'],
  },
  {
    id: 'laser_maze',
    title: 'The Laser Maze',
    buildMap: buildLaserMap,
    respawnGear: { armour: 'iron', sword: 'iron', bow: 'iron' },
    minSword: 'iron',
    outro: 'win',
    toast: 'LASER MAZE! Lasers hurt: do the quests to switch them off',
    banner: ['LEVEL 3: THE LASER MAZE!', 'Do the quests to switch the lasers off', '#f43f5e'],
  },
];

const stageIndex = (id) => STAGES.findIndex((s) => s.id === id);
const stageById = (id) => STAGES[stageIndex(id)] || null;
const nextStage = (id) => STAGES[stageIndex(id) + 1] || null;

module.exports = { STAGES, stageById, nextStage };
