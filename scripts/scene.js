'use strict';

// Puts the game in one scene for a screenshot and keeps it there: starts its own test server with a
// temporary leaderboard, joins real phone connections, plays or sets up the scene with the debug hook and
// then freezes the game. Ctrl-C (or a SIGTERM) stops the server and deletes the temporary folder.
// Usage: node scripts/scene.js <scene> [--port N] [--players 1-8] [--hold minutes]
//   default: port $PORT or 21000, 6 players, 15 minutes
// When it prints READY, open http://127.0.0.1:<port>/tv at 1920x1080. An open TV page follows by itself.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { GameEngine } = require('../lib/game');
const { isTileWalkable } = require('../lib/map');
const { connect, debug, getState, play, sleep } = require('./phone-client');

const opt = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : Number(process.argv[i + 1]);
};
const port = opt('port', Number(process.env.PORT) || 21000);
const count = opt('players', 6);
const holdMin = opt('hold', 15);
const base = `http://127.0.0.1:${port}`;

let phones = [];
const act = async (action, args = {}) => {
  const res = await debug(base, { action, ...args });
  if (!res.ok) throw new Error(`${action}: ${res.error}`);
  return res;
};
const maps = new GameEngine().maps;
const place = async (spots) => {
  const { stage, laserMaze } = await getState(base);
  const lasersOff = laserMaze && laserMaze.lasers.map((l) => !l.on);
  for (const [i, ph] of phones.entries()) {
    if (!spots[i]) continue;
    const [x, y] = spots[i];
    if (!isTileWalkable(maps.get(stage).grid, Math.round(x), Math.round(y), { lasersOff })) throw new Error(`P${ph.id} would stand in a wall at ${x}, ${y}`);
    await act('teleport', { playerId: ph.id, x, y });
  }
};
const until = async (test) => {
  for (const end = Date.now() + 20000; ;) {
    const state = await getState(base);
    if (test(state)) return state;
    if (Date.now() > end) throw new Error(`Waited too long. The game says: ${state.objective}`);
    await sleep(50);
  }
};
const noBanner = (state) => !state.banners.length;
const quests = async (n) => { for (let i = 0; i < n; i++) await act('finishQuest'); };
const BOSS_ROOM = [[36, 17], [36, 22], [39, 15], [39, 24], [43, 16], [43, 23], [35, 19], [45, 19]];

// Boss n (0-2) is there; the ones before it have been beaten
async function bossArrives(n) {
  await act('enterLaserMaze');
  await quests(3);
  await place(BOSS_ROOM);
  for (let i = 0; ; i++) {
    await until((s) => s.laserMaze.boss && s.laserMaze.boss.number === i + 1);
    if (i === n) return;
    await act('beatBoss');
  }
}

// The team has fought it for a while: below 75% health, its red warning ring showing, no banner over the map
async function bossFight(n) {
  await bossArrives(n);
  let tries = 0;
  await play(base, phones, (s) => {
    if (s.status !== 'playing') throw new Error('The fight ended before the picture. Run it again.');
    const boss = s.enemies[0];
    if (!boss) throw new Error('The boss fell before the picture. Run it again, with fewer players.');
    return noBanner(s) && boss.hp < boss.maxHp * 0.75 && (boss.windup > 0.3 || tries++ > 60);
  });
}

const SCENES = {
  'gear-drop': ['three players have just found better gear, the old pieces lie beside them', async () => {
    await until((st) => noBanner(st) && st.players.every((p) => !p.invuln)); // still safe on the start tiles
    await place([[8, 10], [11, 10], [5, 10], [2, 11], [10, 11], [15, 11], [5, 12], [17, 11]]);
    const give = (i, kind, tier) => phones[i] && act('giveGear', { playerId: phones[i].id, kind, tier });
    const finds = [[0, 'armour', 'diamond', 'netherite'], [1, 'sword', 'iron', 'diamond'], [2, 'bow', 'copper', 'iron']];
    for (const [i, kind, old] of finds) await give(i, kind, old);
    for (const [i, kind, , better] of finds) await give(i, kind, better);
    await sleep(300);
  }],
  villagers: ['the bandits are beaten, three villagers thank the team', async () => {
    await act('enterGoldDefence');
    await place([[19, 11], [27, 11], [21, 17], [25, 17], [19, 13], [28, 13], [23, 17], [23, 19]]); // clear of the speech bubbles
    await act('saveGold');
    await until(noBanner);
  }],
  'laser-on': ['the maze with all three lasers on, the team in front of the first one', async () => {
    await act('enterLaserMaze');
    await until(noBanner);
    await place([[9, 1], [9, 2], [11, 4], [12, 5], [7, 1], [7, 2], [5, 1], [5, 2]]);
    await sleep(200);
  }],
  'laser-off': ['laser 1 is off and the team walks through, lasers 2 and 3 are on', async () => {
    await act('enterLaserMaze');
    await quests(1);
    await until(noBanner);
    await place([[15, 1], [14, 2], [15, 4], [14, 6], [9, 1], [9, 2], [7, 1], [7, 2]]);
    await sleep(200);
  }],
  lever: ['the second quest: one lever just pulled (green), two still to go', async () => {
    await act('enterLaserMaze');
    await quests(1);
    await until(noBanner);
    const levers = (await getState(base)).laserMaze.levers.filter((l) => l.quest === 1);
    const l = levers[0];
    await place([[l.x - 0.95, l.y], [l.x + 2, l.y + 1], [15, 4], [15, 6], [22, 7], [23, 7], [21, 2], [27, 1]]);
    await until((s) => s.laserMaze.levers.some((x) => x.on));
    await sleep(200);
  }],
  'boss-1': ['the fight against the Ruby Sentinel', () => bossFight(0)],
  'boss-2': ['the fight against the Storm Golem', () => bossFight(1)],
  'boss-3': ['the fight against the Prism King', () => bossFight(2)],
  win: ['the win screen, after a short match: only the last boss is fought', async () => {
    await bossFight(2);
    await act('beatBoss');
  }],
  'win-full': ['the win screen after a whole match played by the bots (about 5 minutes)', async () => {
    const end = await play(base, phones, (s) => s.status !== 'playing');
    if (end.status !== 'won') throw new Error('The bots lost this match. Run it again.');
  }],
};

const scene = SCENES[process.argv[2]];
if (!scene || port === 8090 || !(count >= 1 && count <= 8)) {
  if (port === 8090) console.error('Port 8090 is the live game. Choose another one.');
  console.error('Usage: node scripts/scene.js <scene> [--port N] [--players 1-8] [--hold minutes]\n');
  for (const [name, [text]] of Object.entries(SCENES)) console.error(`  ${name.padEnd(10)} ${text}`);
  process.exit(1);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-quest-scene-'));
const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', APP_DATA: dataDir },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  const done = () => { fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(code); };
  if (server.exitCode !== null) return done();
  server.on('exit', done);
  server.kill('SIGKILL');
}
server.on('exit', () => { if (!stopping) { console.error('The test server stopped. Is the port in use?'); stop(1); } });
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

(async () => {
  await new Promise((resolve) => server.stdout.on('data', (d) => { if (String(d).includes('running on')) resolve(); }));
  for (let i = 0; i < count; i++) phones.push(await connect(base));
  await scene[1]();
  await act('freeze');
  console.log(`READY ${process.argv[2]}: ${scene[0]}\n  ${base}/tv`);
  setTimeout(() => stop(0), holdMin * 60000);
})().catch((err) => { if (!stopping) { console.error(err.message); stop(1); } });
