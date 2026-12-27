#!/usr/bin/env node
'use strict';

// Fresh leaderboard: moves leaderboard.json to a dated backup beside it and writes an empty one.
// Usage: node scripts/reset-leaderboard.js [data folder]     (default: $APP_DATA, else ./data)
// Stop the game server first: it keeps the results in memory and would write the old ones back at the next win.

const fs = require('node:fs');
const path = require('node:path');
const { Leaderboard, defaultDataDir } = require('../lib/leaderboard');

function resetLeaderboard(dir, now = new Date()) {
  const file = path.join(dir, 'leaderboard.json');
  let backup = null;
  if (fs.existsSync(file)) {
    const stamp = now.toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '-');
    backup = path.join(dir, `leaderboard-backup-${stamp}.json`);
    for (let n = 2; fs.existsSync(backup); n++) backup = path.join(dir, `leaderboard-backup-${stamp}-${n}.json`);
    fs.renameSync(file, backup);
  }
  new Leaderboard({ dir }).reset(); // creates the folder and the empty file
  return { file, backup };
}

module.exports = { resetLeaderboard };

if (require.main === module) {
  const { file, backup } = resetLeaderboard(process.argv[2] ? path.resolve(process.argv[2]) : defaultDataDir());
  console.log(backup ? `Old results moved to ${backup}` : 'There were no old results.');
  console.log(`Empty leaderboard: ${file}`);
}
