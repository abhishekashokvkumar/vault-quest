'use strict';

// Phone clients for the scripts that need a running test server (live-bots.js, scene.js):
// Server-Sent Events + POST, like a phone behind a proxy.
const { GameEngine } = require('../lib/game');
const { PROFILES, botTurn, newBotState } = require('./bot-brain');

const post = (base, path, body) => fetch(`${base}${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}).then((r) => r.json());
const debug = (base, cmd) => post(base, '/api/debug?debug=1', cmd);
const getState = (base) => fetch(`${base}/api/debug?debug=1`).then((r) => r.json()).then((r) => r.state);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(base) {
  const phone = { id: null, cid: null };
  const res = await fetch(`${base}/es?role=player`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  await new Promise((resolve, reject) => {
    (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (!line.startsWith('data: ')) continue;
          const msg = JSON.parse(line.slice(6));
          if (msg.type === 'connected') {
            phone.cid = msg.cid;
            post(base, '/in', { cid: phone.cid, msg: { type: 'join' } }).catch(reject);
          } else if (msg.type === 'joined') { phone.id = msg.playerId; resolve(); }
        }
      }
    })().catch(reject);
  });
  phone.send = (msg) => post(base, '/in', { cid: phone.cid, msg }).catch(() => {});
  return phone;
}

// A copy of the game for the bots to look at: filled from the server's state, its actions go out as phone messages.
function makeMirror(phones) {
  const g = new GameEngine();
  const byId = new Map(phones.map((ph) => [ph.id, ph]));
  g.setPlayerInput = (id, dx, dy, seq) => byId.get(id).send({ type: 'input', dx, dy, seq });
  g.playerAttack = (id) => byId.get(id).send({ type: 'attack' });
  g.playerBow = (id) => byId.get(id).send({ type: 'bow' });
  g.playerUseItem = (id, item) => byId.get(id).send({ type: 'useItem', item });
  g.sync = (s) => {
    g.stage = s.stage;
    g.map = g.maps.get(s.stage);
    for (const k of ['mapVersion', 'status', 'lockOpen', 'ironFenceOpen', 'vaultOpen', 'teamKeys', 'portal', 'thanks']) g[k] = s[k];
    g.enemies = s.enemies.map((e) => ({ ...e, alive: true }));
    g.crates = s.crates.map((c) => ({ ...c, opened: false }));
    g.drops = s.drops.map((d) => ({ ...d, item: d.itemKind ? { kind: d.itemKind, tier: d.tier } : null }));
    g.maze = s.laserMaze ? { lasersOff: s.laserMaze.lasers.map((l) => !l.on), levers: s.laserMaze.levers } : null;
    g.players = new Map(s.players.map((p) => [p.id, {
      ...p,
      bowCd: 0,
      buffs: { speed: p.buffs.speedSec, strength: p.buffs.strengthSec },
      items: Object.entries(p.equipped).filter(([, tier]) => tier).map(([kind, tier]) => ({ id: `${p.id}${kind}`, kind, tier })),
    }]));
  };
  return g;
}

// Look at the game every 70 ms until stop(state) is true. In between the phones play like the "coordinated"
// bots of scripts/playtest.js, unless idle(state) says to stand still. Returns the last state.
async function play(base, phones, stop, { idle = () => false } = {}) {
  const g = makeMirror(phones);
  const brains = new Map(phones.map((ph) => [ph.id, newBotState()]));
  const paths = new Map();
  const began = Date.now();
  for (;;) {
    const state = await getState(base);
    g.sync(state);
    if (stop(state)) return state;
    if (state.status === 'playing' && !idle(state)) {
      const reachable = g._reachableTiles();
      for (const ph of phones) {
        const me = g.players.get(ph.id);
        if (me && me.alive) botTurn(g, me, PROFILES.coordinated, brains.get(ph.id), (Date.now() - began) / 50, reachable, paths);
      }
    }
    await sleep(70);
  }
}

module.exports = { connect, debug, getState, play, sleep };
