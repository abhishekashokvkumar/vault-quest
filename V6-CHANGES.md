# Vault Quest v6: changes

## Round 1: the gold stage

| Number (`lib/config.js`) | v5 | v6 | Change |
|---|---:|---:|---:|
| Bandit health (`ENEMY_TYPES.bandit.maxHp`) | 50 | 38 | -24% |
| Bandit damage per hit, before armour (`damage`) | 5 | 4 | -20% |
| Gold drained per second by one thief (`BANDIT_GOLD_DRAIN_PER_SEC`) | 1.55 | 1.20 | -23% |

Unchanged: 20 bandits, their speed, wind-up, cooldown and chase rules, and the larger drain for larger teams.

Same bots, same seeds, 200 games per cell (`node scripts/gold-bench.js 200`). Each cell is win rate, then the average gold left over all games:

| Players | Careless v5 | Careless v6 | Average v5 | Average v6 | Coordinated v5 | Coordinated v6 |
|---|---|---|---|---|---|---|
| 1 | 0%, 3% | 0%, 4% | 4%, 6% | 36%, 23% | 10%, 2% | 51%, 18% |
| 2 | 0%, 36% | 0%, 35% | 79%, 52% | 100%, 68% | 100%, 57% | 100%, 70% |
| 4 | 0%, 2% | 10%, 14% | 100%, 57% | 100%, 68% | 100%, 60% | 100%, 71% |
| 8 | 88%, 36% | 100%, 66% | 100%, 48% | 100%, 71% | 100%, 65% | 100%, 80% |

The bots start this stage with gear set by the script, not with what they earned in the first level.

Bandit sprites: `bandit-1`, `-2` and `-3` (each bandit keeps one look) and `bandit-gold` while it steals. Health bar, wind-up ring and badge, golden halo when stealing and red chase ring are kept. If a picture is missing, the old flat drawing is used.

Tests: `test/gold-defence.test.js` has the new health and damage. The gold drain check now compares with the configured drain exactly, not with a loose minimum.

New scripts: `scripts/gold-bench.js` (seeded gold stage benchmark) and `scripts/live-bots.js` (real phone connections that play a running test server, for screenshots).

## Round 2: gear drops, villagers, the laser maze

**Gear drops.** A better armour, sword or bow makes the old piece fall beside the player at once, on the nearest free floor tile they can walk to. From the floor only a better piece is picked up, so nobody takes their own old piece back. Drops stay until taken or until the stage ends. Wooden armour does not drop, because everybody has it already; a wooden sword or bow does. An equal or worse find in a crate still goes to the bag for the DROP button.

**Villagers.** The last bandit no longer ends the match. Three villagers thank the team for 8 seconds, everyone below diamond gets diamond armour, sword and bow, and then all go on to level 3. Fallen players get the gifts and come back too.

**Level 3, the laser maze.**

| Laser | Quest that switches it off |
|---|---|
| 1 | Defeat 4 guards |
| 2 | Pull 3 levers, far apart |
| 3 | Defeat 3 guards and pull 2 levers |

Levers are pulled by walking up to them. Behind laser 3 come the Ruby Sentinel, the Storm Golem and the Prism King, each 5 seconds after the last. A fallen player comes back in iron gear at the start of the newest open part of the map.

**New numbers** (`lib/config.js`; no number of the first two stages changed in this round):

| Number | Value |
|---|---:|
| Maze guard: health / damage | 34 / 4 |
| Ruby Sentinel: health / damage | 300 / 4.5 |
| Storm Golem: health / damage | 360 / 5 |
| Prism King: health / damage | 440 / 5.5 |
| Health in level 3 by team size (`LASER_HP_SOLO`, `LASER_HP_SCALE_PER_EXTRA_PLAYER`) | 1 player x0.65, 2 x1, 4 x1.9, 8 x3.7 |
| Laser: damage per touch / pause between burns | 2 / 0.8 s |
| Hearts for everyone after boss 1 and boss 2 | +10 |
| Villagers' thanks | 8 s |

Damage is before armour, but armour does not help against lasers.

**Bots, whole match, 200 seeded runs per row** (`node scripts/playtest.js 200`, about 20 seconds). Each cell is the share of the teams that reached a stage and finished it, then the average length:

| Players | Skill | First level | Gold stage | Laser maze | Three bosses | Whole match |
|---|---|---|---|---|---|---|
| 1 | average | 67%, 180 s | 38%, 47 s | 100%, 68 s | 100%, 72 s | 26%, 364 s |
| 1 | coordinated | 100%, 161 s | 64%, 35 s | 100%, 68 s | 100%, 70 s | 64%, 331 s |
| 2 | average | 81%, 154 s | 93%, 40 s | 100%, 48 s | 100%, 60 s | 75%, 301 s |
| 2 | coordinated | 100%, 130 s | 100%, 31 s | 100%, 49 s | 100%, 61 s | 100%, 271 s |
| 4 | average | 99%, 147 s | 100%, 26 s | 100%, 47 s | 100%, 60 s | 99%, 280 s |
| 4 | coordinated | 100%, 136 s | 100%, 25 s | 100%, 48 s | 100%, 62 s | 100%, 271 s |
| 8 | average | 98%, 161 s | 100%, 22 s | 100%, 46 s | 100%, 61 s | 98%, 289 s |
| 8 | coordinated | 100%, 152 s | 100%, 22 s | 100%, 47 s | 100%, 64 s | 100%, 285 s |

Careless bots almost never get past the first level (0%, 1%, 3% and 3% with 1, 2, 4 and 8 players), and win the whole match in 0% to 3%. That level was not to be changed.

Level 3 alone, starting with the villagers' gear (`--level3`, 200 runs per row): average and coordinated teams win 99.5% to 100%. Careless teams win 6%, 62%, 70% and 93% with 1, 2, 4 and 8 players.

The bots know the map, so real players will need longer in the maze.

**Leaderboard.** `node scripts/reset-leaderboard.js [data folder]` moves the old file to `leaderboard-backup-<date>.json` beside it and starts an empty one. Stop the game server first: it keeps the results in memory and would write them back. Without a folder it uses `$APP_DATA`, else `./data`. It has only been run on temporary folders.

**Scenes for screenshots.** `node scripts/scene.js <scene> [--port N] [--players 1-8] [--hold minutes]` starts its own test server with a temporary leaderboard, puts the game in one scene, freezes it and prints `READY`. It never connects to a running game and refuses port 8090. Then open `/tv` at 1920x1080. The review page expects each picture as `r2-<scene>.png`, and the one of `win-full` as `r2-win.png`.

| Scene | What it shows | Ready after |
|---|---|---:|
| `gear-drop` | Three old pieces on the floor beside their players | 4 s |
| `villagers` | Three villagers thank the team | 6 s |
| `laser-on` | All three lasers on, a guard attacks | 6 s |
| `laser-off` | Laser 1 off, the team goes through | 6 s |
| `lever` | One lever pulled, two to go | 6 s |
| `boss-1`, `boss-2`, `boss-3` | Six bots in the fight, with the red warning ring | 12, 17, 24 s |
| `win` | Win screen after a shortcut: short time, almost no kills | 24 s |
| `win-full` | Win screen after a whole match played by the bots | about 5 min |

New debug actions for it: `freeze` (the game stands still; `{on: false}` or RESET lifts it) and `beatBoss`. The phone connections of the bots moved to `scripts/phone-client.js`, shared with `live-bots.js`.

**Code.** `lib/stages.js` lists the levels in order; the maze is a text map in `lib/map.js`, and its letters decide the lasers, guards and levers. The thinking part of the bots moved to `scripts/bot-brain.js`, so `scripts/live-bots.js` can play a whole match over the network. Since the match goes on after the bandits, the gold test now checks for the villagers there and for the win after the last boss.

