'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const cfg = require('./lib/config');
const { SimpleWSServer } = require('./lib/ws');
const { GameEngine } = require('./lib/game');
const { Leaderboard } = require('./lib/leaderboard');

const PORT = Number(process.env.PORT) || 8090;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').trim();
const PUBLIC_DIR = path.join(__dirname, 'public');
const ROOT_INDEX = path.join(__dirname, 'index.html');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function isDockerBridgeIp(ip) {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts[0] === 172 && parts[1] >= 17 && parts[1] <= 31;
}

function isBridgeIface(name) {
  return /^(docker|br-|veth|virbr|cni|flannel|podman)/i.test(name);
}

function isPreferredLanIp(ip) {
  return ip.startsWith('192.168.') || ip.startsWith('10.');
}

// Return non-internal IPv4 addresses sorted so real LAN IPs (192.168.x / 10.x)
// come before other non-bridge IPs, and docker/bridge 172.17-172.31 are last.
function getLanAddresses(nets = os.networkInterfaces()) {
  const entries = [];
  for (const [ifaceName, list] of Object.entries(nets)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        const ip = info.address;
        const bridge = isBridgeIface(ifaceName) || isDockerBridgeIp(ip);
        let priority = 2;
        if (!bridge && isPreferredLanIp(ip)) priority = 0;
        else if (!bridge) priority = 1;
        else if (isPreferredLanIp(ip)) priority = 2;
        else priority = 3;
        entries.push({ ip, priority });
      }
    }
  }
  entries.sort((a, b) => a.priority - b.priority);
  const seen = new Set();
  const result = [];
  for (const e of entries) {
    if (!seen.has(e.ip)) {
      seen.add(e.ip);
      result.push(e.ip);
    }
  }
  return result;
}

function getJoinUrl() {
  if (PUBLIC_URL) {
    try {
      const u = new URL(PUBLIC_URL);
      return u.pathname === '/' && !u.search && !u.hash ? `${u.origin}/` : u.href;
    } catch (_) {
      return PUBLIC_URL;
    }
  }
  const lanIps = getLanAddresses();
  const host = lanIps[0] || 'localhost';
  return `http://${host}:${PORT}/`;
}

const leaderboard = new Leaderboard();
const game = new GameEngine({
  onWin(run) {
    const res = leaderboard.add(run);
    console.log(`Run recorded: ${run.players} player(s), ${(run.timeMs / 1000).toFixed(1)} s, rank #${res.rank}${res.record ? ' (NEW RECORD)' : ''}`);
    setImmediate(broadcastLeaderboard);
    return res;
  },
});

function leaderboardPayload() {
  return { type: 'leaderboard', ...leaderboard.snapshot(), lastRun: game.status === 'won' ? game.lastRun : null };
}

function broadcastLeaderboard() {
  const payload = JSON.stringify(leaderboardPayload());
  for (const client of tvClients) if (client.readyState === 1) client.send(payload);
  for (const [client, meta] of playerClients.entries()) {
    if (meta.slotId !== null && client.readyState === 1) client.send(payload);
  }
}

// Debug actions: leaderboard ones here, the rest go to the game engine.
function runDebugAction(cmd) {
  if (cmd && cmd.action === 'addFakeRun') {
    // A fake finished run for testing: {players: 1-MAX_PLAYERS, timeSec?, armours?: ['iron', ...]}
    const players = Math.min(cfg.MAX_PLAYERS, Math.max(1, Math.round(Number(cmd.players) || 1)));
    const timeSec = Number(cmd.timeSec) > 0 ? Number(cmd.timeSec) : 240 + Math.floor(Math.random() * 900);
    const armours = Array.isArray(cmd.armours) ? cmd.armours : [];
    const slots = Array.from({ length: players }, (_, i) => ({
      id: i + 1,
      armour: cfg.TIERS.includes(armours[i]) ? armours[i] : cfg.TIERS[Math.floor(Math.random() * cfg.TIERS.length)],
    }));
    const res = leaderboard.add({ timeMs: Math.round(timeSec * 1000), players, slots, date: cmd.date || new Date().toISOString(), fake: true });
    broadcastLeaderboard();
    return { ok: true, ...res };
  }
  if (cmd && cmd.action === 'resetLeaderboard') {
    leaderboard.reset();
    broadcastLeaderboard();
    return { ok: true, total: 0 };
  }
  if (cmd && cmd.action === 'getLeaderboard') {
    return { ok: true, ...leaderboard.snapshot(), file: leaderboard.file };
  }
  const res = game.runDebugAction(cmd);
  if (cmd && cmd.action === 'reset') broadcastLeaderboard();
  return res;
}
const tvClients = new Set();       // unified client handles
const playerClients = new Map();   // client -> { slotId, debug }
const sseClients = new Map();      // cid -> client handle

function attachClient(client) {
  client.lastMsgAt = Date.now();
  client.pinged = false; // set once the client sends {type:'ping'}; only those get the silence timeout
  if (client.role === 'tv') {
    tvClients.add(client);
    client.send(JSON.stringify(game.getMapInitPayload()));
    client.send(JSON.stringify(game.getTvSnapshot()));
    client.send(JSON.stringify(leaderboardPayload()));
    return;
  }
  playerClients.set(client, { slotId: null, debug: client.debug });
}

// Unbind every phone connection that is bound to one of these slots and tell it why.
function unbindSlots(slotIds, type) {
  if (!slotIds.length) return;
  for (const [client, meta] of playerClients.entries()) {
    if (meta.slotId !== null && slotIds.includes(meta.slotId)) {
      meta.slotId = null;
      if (client.readyState === 1) client.send(JSON.stringify({ type }));
    }
  }
}

function sendFull(client) {
  client.send(JSON.stringify({ type: 'full', maxPlayers: cfg.MAX_PLAYERS, playerCount: game.players.size }));
}

function handleClientMessage(client, msg) {
  if (!msg || typeof msg !== 'object') return;
  client.lastMsgAt = Date.now();

  // Liveness check from phones and the TV (any message counts; the reply proves the server is alive)
  if (msg.type === 'ping') {
    client.pinged = true;
    client.send(JSON.stringify({ type: 'pong', t: msg.t || 0 }));
    return;
  }

  if (client.role === 'tv') {
    if (msg.type === 'restart') {
      // VQ1 RESET / PLAY AGAIN: drop offline players, fresh run for the connected ones, leaderboard kept.
      // kickAll: free every slot; connected phones get {type:'kicked'} and rejoin by themselves.
      const res = game.resetGame({ dropOffline: msg.dropOffline !== false, kickAll: Boolean(msg.kickAll) });
      unbindSlots(res.dropped, 'kicked');
      console.log(`Reset: dropped [${res.dropped.join(',')}], kept [${res.kept.join(',')}]${msg.kickAll ? ' (kick all)' : ''}`);
      client.send(JSON.stringify({ type: 'resetDone', ...res }));
      broadcastTv();
      broadcastAllPhones();
      broadcastLeaderboard();
    } else if (msg.type === 'debug' && client.debug) {
      const res = runDebugAction(msg);
      client.send(JSON.stringify({ type: 'debugResult', ...res }));
      broadcastTv();
      broadcastAllPhones();
    }
    return;
  }

  const meta = playerClients.get(client);
  if (!meta) return;

  if (msg.type === 'join') {
    const token = typeof msg.token === 'string' && msg.token ? msg.token : null;
    // Already bound to a live slot: a repeated join with the same token just re-confirms it;
    // a different/no token releases the old binding first so one connection never holds two slots.
    if (meta.slotId !== null) {
      const cur = game.players.get(meta.slotId);
      if (!(cur && token && cur.token === token)) {
        const old = meta.slotId;
        meta.slotId = null;
        if (cur && ![...playerClients.values()].some((m) => m.slotId === old)) game.disconnectPlayer(old);
      }
    }
    // Unknown / old token (e.g. after a server restart or after the grace ran out): a fresh slot, silently.
    const result = game.joinPlayer(token);
    if (!result.ok) {
      sendFull(client);
      return;
    }
    // The same slot open in another tab/phone (same token): the newest connection wins.
    for (const [other, m] of playerClients.entries()) {
      if (other !== client && m.slotId === result.player.id) {
        m.slotId = null;
        if (other.readyState === 1) other.send(JSON.stringify({ type: 'replaced' }));
      }
    }
    meta.slotId = result.player.id;
    client.send(JSON.stringify({
      type: 'joined',
      playerId: result.player.id,
      name: result.player.name,
      accent: result.player.accent,
      token: result.player.token,
      reconnected: result.reconnected,
      tierMeta: cfg.TIER_META,
    }));
    const hud = game.getPlayerHudSnapshot(meta.slotId);
    if (hud) client.send(JSON.stringify(hud));
    client.send(JSON.stringify(leaderboardPayload()));
    broadcastTv();
    return;
  }

  if (msg.type === 'debug' && meta.debug) {
    const res = runDebugAction(msg);
    client.send(JSON.stringify({ type: 'debugResult', ...res }));
    broadcastTv();
    broadcastAllPhones();
    return;
  }

  if (meta.slotId === null) return;

  if (msg.type === 'move') {
    // 4-way or 8-way D-pad direction string -> normalized vector
    game.setPlayerDir(meta.slotId, msg.dir || null, msg.seq);
    broadcastTv();
  } else if (msg.type === 'input') {
    // VQ7: smooth analog / 8-way continuous direction vector
    game.setPlayerInput(meta.slotId, msg.dx, msg.dy, msg.seq);
  } else if (msg.type === 'attack') {
    game.playerAttack(meta.slotId);
  } else if (msg.type === 'bow') {
    game.playerBow(meta.slotId);
  } else if (msg.type === 'drop') {
    game.playerDrop(meta.slotId);
  } else if (msg.type === 'useItem') {
    // VQ5: tap-to-use medkit / speed potion / strength potion
    game.playerUseItem(meta.slotId, msg.item);
    broadcastAllPhones();
  } else if (msg.type === 'leave') {
    game.leavePlayer(meta.slotId);
    meta.slotId = null;
    client.send(JSON.stringify({ type: 'left' }));
    broadcastTv();
  }
}

function detachClient(client) {
  if (client.role === 'tv') {
    tvClients.delete(client);
    return;
  }
  const meta = playerClients.get(client);
  playerClients.delete(client);
  if (meta && meta.slotId !== null) {
    let stillConnected = false;
    for (const other of playerClients.values()) {
      if (other.slotId === meta.slotId) {
        stillConnected = true;
        break;
      }
    }
    if (!stillConnected) {
      game.disconnectPlayer(meta.slotId);
    }
  }
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > maxBytes) {
        req.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  // API: server info (preferred LAN IP / PUBLIC_URL + port for TV display)
  if (pathname === '/api/info') {
    const lanIps = getLanAddresses();
    const joinUrl = getJoinUrl();
    sendJson(res, 200, {
      port: PORT,
      lanIps,
      publicUrl: PUBLIC_URL || null,
      joinUrl,
      playerCount: game.players.size,
      maxPlayers: cfg.MAX_PLAYERS,
      status: game.status,
      speed: cfg.PLAYER_SPEED_TILES_PER_SEC,
    });
    return;
  }

  // API: leaderboard (read-only for everyone; reset only via the debug hook)
  if (pathname === '/api/leaderboard' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, ...leaderboardPayload() });
    return;
  }

  // Fallback transport: Server-Sent Events (server -> client)
  if (pathname === '/es' && req.method === 'GET') {
    const role = urlObj.searchParams.get('role') || 'player';
    const debugEnabled = urlObj.searchParams.get('debug') === '1';
    const cid = crypto.randomBytes(8).toString('hex');

    if (req.socket) req.socket.setNoDelay(true);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const client = {
      cid,
      role,
      // drop(): forget a silent client right away (half-open connection)
      drop() { cleanup(); try { res.destroy(); } catch (_) {} },
      debug: debugEnabled,
      transport: 'sse',
      readyState: 1,
      send(data) {
        if (this.readyState !== 1 || res.writableEnded || res.destroyed) {
          this.readyState = 3;
          return;
        }
        try {
          res.write(`data: ${data}\n\n`);
        } catch (_) {
          cleanup();
        }
      },
      close() {
        cleanup();
        try { res.end(); } catch (_) {}
      },
    };

    const pingTimer = setInterval(() => {
      if (client.readyState !== 1 || res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      try { res.write(': ping\n\n'); } catch (_) { cleanup(); }
    }, 20000);
    pingTimer.unref();

    let cleaned = false;
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      client.readyState = 3;
      clearInterval(pingTimer);
      sseClients.delete(cid);
      detachClient(client);
    }

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    sseClients.set(cid, client);
    // Tell client its SSE session ID first so it can POST to 'in'
    client.send(JSON.stringify({ type: 'connected', cid, transport: 'sse' }));
    attachClient(client);
    return;
  }

  // Fallback transport: HTTP POST (client -> server)
  if (pathname === '/in' && req.method === 'POST') {
    readJsonBody(req)
      .then((body) => {
        const cid = body.cid || urlObj.searchParams.get('cid');
        const client = cid ? sseClients.get(cid) : null;
        if (!client || client.readyState !== 1) {
          sendJson(res, 404, { ok: false, error: 'Unknown or closed session' });
          return;
        }
        const msg = body.msg && typeof body.msg === 'object' ? body.msg : body;
        handleClientMessage(client, msg);
        sendJson(res, 200, { ok: true });
      })
      .catch(() => {
        sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
      });
    return;
  }

  // API: Debug hook (STRICTLY behind ?debug=1 only)
  if (pathname === '/api/debug') {
    if (urlObj.searchParams.get('debug') !== '1') {
      sendJson(res, 403, { ok: false, error: 'Debug hook requires ?debug=1' });
      return;
    }
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, state: game.getTvSnapshot() });
      return;
    }
    if (req.method === 'POST') {
      readJsonBody(req)
        .then((cmd) => {
          const result = runDebugAction(cmd);
          broadcastTv();
          broadcastAllPhones();
          sendJson(res, result.ok ? 200 : 400, result);
        })
        .catch(() => {
          sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
        });
      return;
    }
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  // Routes
  if (pathname === '/' || pathname === '/phone') {
    serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
    return;
  }
  if (pathname === '/index.html') {
    serveFile(res, ROOT_INDEX);
    return;
  }
  if (pathname === '/tv' || pathname === '/tv.html') {
    serveFile(res, path.join(PUBLIC_DIR, 'tv.html'));
    return;
  }

  // Static files inside public/
  const safePath = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (fullPath.startsWith(PUBLIC_DIR) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    serveFile(res, fullPath);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

const wss = new SimpleWSServer(server, { path: '/ws' });

wss.on('connection', (ws, req) => {
  const urlObj = new URL(req.url, 'http://localhost');
  const role = urlObj.searchParams.get('role') || 'player';
  const debugEnabled = urlObj.searchParams.get('debug') === '1';

  const client = {
    cid: crypto.randomBytes(8).toString('hex'),
    role,
    debug: debugEnabled,
    transport: 'ws',
    get readyState() { return ws.readyState; },
    send(data) { ws.send(data); },
    close() { ws.close(); },
    drop() { ws.terminate(); },
  };

  attachClient(client);

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    handleClientMessage(client, msg);
  });

  ws.on('close', () => {
    detachClient(client);
  });
});

let lastBroadcastMapVersion = game.mapVersion;

function broadcastTv() {
  if (tvClients.size === 0) return;
  if (game.mapVersion !== lastBroadcastMapVersion) {
    lastBroadcastMapVersion = game.mapVersion;
    const mapPayload = JSON.stringify(game.getMapInitPayload());
    for (const client of tvClients) {
      if (client.readyState === 1) client.send(mapPayload);
    }
  }
  const payload = JSON.stringify(game.getTvSnapshot());
  for (const client of tvClients) {
    if (client.readyState === 1) client.send(payload);
  }
}

function broadcastAllPhones() {
  for (const [client, meta] of playerClients.entries()) {
    if (meta.slotId === null || client.readyState !== 1) continue;
    const hud = game.getPlayerHudSnapshot(meta.slotId);
    if (hud) client.send(JSON.stringify(hud));
  }
}

// Once a second: free slots whose phone dropped more than DISCONNECT_GRACE_MS ago, and drop
// clients that used to ping but went silent (half-open sockets from sleeping phones / Wi-Fi drops).
const housekeeping = setInterval(() => {
  const now = Date.now();
  const silent = [];
  for (const c of tvClients) if (c.pinged && now - c.lastMsgAt > cfg.CLIENT_SILENCE_MS) silent.push(c);
  for (const c of playerClients.keys()) if (c.pinged && now - c.lastMsgAt > cfg.CLIENT_SILENCE_MS) silent.push(c);
  for (const c of silent) {
    console.log(`Dropping silent ${c.role} client ${c.cid} (${c.transport})`);
    try { c.drop(); } catch (_) {}
    detachClient(c);
  }
  const freed = game.reclaimStaleSlots(now);
  if (freed.length) {
    console.log(`Freed slot(s) ${freed.join(',')} after the ${cfg.DISCONNECT_GRACE_MS / 1000}s grace`);
    broadcastTv();
  }
}, 1000);
housekeeping.unref();

// Authoritative 20 Hz simulation loop
const TICK_MS = Math.round(1000 / cfg.TICK_HZ);
let lastTick = Date.now();
let hudCounter = 0;

const loop = setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;

  game.tick(dt);
  broadcastTv();

  // Send phone HUD updates at 10 Hz (every 2 ticks)
  hudCounter++;
  if (hudCounter % 2 === 0) {
    broadcastAllPhones();
  }
}, TICK_MS);

server.listen(PORT, HOST, () => {
  const joinUrl = getJoinUrl();
  console.log(`LAN Vault Game running on http://${HOST}:${PORT}`);
  console.log(`  TV screen:         http://localhost:${PORT}/tv`);
  console.log(`  Phone controllers: ${joinUrl}`);
});

process.on('SIGINT', () => {
  clearInterval(loop);
  clearInterval(housekeeping);
  for (const client of sseClients.values()) client.close();
  wss.close();
  server.close(() => process.exit(0));
});
