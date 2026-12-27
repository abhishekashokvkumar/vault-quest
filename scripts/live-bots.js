'use strict';

// Real phone clients (Server-Sent Events + POST, like a phone behind a proxy) that play a running
// test server, for screenshots and end-to-end checks. They think like the "coordinated" bots of
// scripts/playtest.js. The server's debug hook is used to read the state and to set up the scene.
// Usage: node scripts/live-bots.js <baseUrl> <players> [seconds] [--gold | --level3] [--wait]
//   without a stage they play the whole match from the first level
//   --wait: geared up, but the bots stand still until someone else starts the next stage (for timed screenshots)
const { connect, debug, play } = require('./phone-client');

const base = (process.argv[2] || 'http://127.0.0.1:21000').replace(/\/$/, '');
const count = Math.min(8, Math.max(1, Number(process.argv[3]) || 4));
const seconds = Number(process.argv[4]) || 60;
const gold = process.argv.includes('--gold');
const level3 = process.argv.includes('--level3');
const wait = process.argv.includes('--wait');
const TIERS = ['wooden', 'copper', 'iron', 'diamond', 'netherite'];

(async () => {
  const phones = [];
  for (let i = 0; i < count; i++) phones.push(await connect(base));
  if (gold) {
    for (const [i, p] of phones.entries()) {
      await debug(base, { action: 'giveGear', playerId: p.id, kind: 'armour', tier: TIERS[i % 5] });
      await debug(base, { action: 'giveGear', playerId: p.id, kind: 'sword', tier: TIERS[1 + (i % 3)] });
    }
  }
  if (!wait && (gold || level3)) await debug(base, { action: gold ? 'enterGoldDefence' : 'enterLaserMaze' });
  console.log(`${count} phone(s) joined as ${phones.map((p) => `P${p.id}`).join(', ')}`);

  const began = Date.now();
  let last = '';
  await play(base, phones, (state) => {
    const now = `${state.stage} ${state.status} | ${state.objective.replace(/\d+s/, 'some s')}`;
    if (now !== last) console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)}s ${last = now}`);
    return state.status !== 'playing' || Date.now() - began >= seconds * 1000;
  }, { idle: (state) => wait && state.stage === 'dungeon' });
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
