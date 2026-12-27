(function () {
  'use strict';

  const S = window.VaultShared;
  const TILE = S.TILE;
  const TIER_META = S.TIER_META;

  const params = new URLSearchParams(window.location.search);
  const DEBUG_MODE = params.get('debug') === '1';

  // DOM references
  const hudEl = document.getElementById('hud');
  const stageEl = document.getElementById('stage');
  const mapCanvas = document.getElementById('mapCanvas');
  const ctx = mapCanvas.getContext('2d');
  const cornerQr = document.getElementById('cornerQr');
  const cornerQrCanvas = document.getElementById('cornerQrCanvas');
  const lobbyPanel = document.getElementById('lobbyPanel');
  const lobbyQrCanvas = document.getElementById('lobbyQrCanvas');
  const lobbyUrlBig = document.getElementById('lobbyUrlBig');
  const playerCards = document.getElementById('playerCards');
  const playerCountBadge = document.getElementById('playerCountBadge');
  const timerBadge = document.getElementById('timerBadge');
  const objectiveBar = document.getElementById('objectiveBar');
  const keysRow = document.getElementById('keysRow');
  const goldHudRow = document.getElementById('goldHudRow');
  const goldBarPill = document.getElementById('goldBarPill');
  const tvGoldMeterFill = document.getElementById('tvGoldMeterFill');
  const tvGoldPct = document.getElementById('tvGoldPct');
  const tvBanditCount = document.getElementById('tvBanditCount');
  const mazeHudRow = document.getElementById('mazeHudRow');
  const portalOvBadge = document.getElementById('portalOvBadge');
  const portalOverlay = document.getElementById('portalOverlay');
  const portalOvTitle = document.getElementById('portalOvTitle');
  const portalOvSub = document.getElementById('portalOvSub');
  const portalOvNum = document.getElementById('portalOvNum');
  const portalOvBar = document.getElementById('portalOvBar');
  const keyBossEl = document.getElementById('keyBoss');
  const keyIronEl = document.getElementById('keyIron');
  const keyDiamondEl = document.getElementById('keyDiamond');
  const keyBossCount = document.getElementById('keyBossCount');
  const keyIronCount = document.getElementById('keyIronCount');
  const keyDiamondCount = document.getElementById('keyDiamondCount');
  const joinUrlText = document.getElementById('joinUrlText');
  const soundBtn = document.getElementById('soundBtn');
  const restartBtn = document.getElementById('restartBtn');
  const resetDialog = document.getElementById('resetDialog');
  const resetDialogMsg = document.getElementById('resetDialogMsg');
  const resetConfirmBtn = document.getElementById('resetConfirmBtn');
  const resetKickAllBtn = document.getElementById('resetKickAllBtn');
  const bannerStack = document.getElementById('bannerStack');
  const endOverlay = document.getElementById('endOverlay');
  const endCard = endOverlay.querySelector('.end-card');
  const endBadge = document.getElementById('endBadge');
  const endTitle = document.getElementById('endTitle');
  const endSubtitle = document.getElementById('endSubtitle');
  const endTime = document.getElementById('endTime');
  const endStats = document.getElementById('endStats');
  const playAgainBtn = document.getElementById('playAgainBtn');
  const crateBadge = document.getElementById('crateBadge');
  const crateBadgeTime = document.getElementById('crateBadgeTime');
  const endRecord = document.getElementById('endRecord');
  const endLb = document.getElementById('endLb');
  const endLbTabs = document.getElementById('endLbTabs');
  const endLbList = document.getElementById('endLbList');
  const endLbYours = document.getElementById('endLbYours');
  const lobbyLbTabs = document.getElementById('lobbyLbTabs');
  const lobbyLbList = document.getElementById('lobbyLbList');

  document.querySelector('[data-key="boss"]').innerHTML = S.svgKey('#fbbf24', 16);
  document.querySelector('[data-key="iron"]').innerHTML = S.svgKey('#cbd5e1', 16);
  document.querySelector('[data-key="diamond"]').innerHTML = S.svgKey('#38bdf8', 16);
  document.getElementById('tvGoldIcon').innerHTML = S.svgGold('#fbbf24', 16);
  document.getElementById('tvBanditIcon').innerHTML = S.svgBandit('#fb7185', 16);

  // State
  let mapData = null;
  let latestState = null;
  let transport = null;
  let sfxEnabled = true;
  let audioCtx = null;
  let joinUrl = null;
  const layout = { tile: 0, w: 0, h: 0, dpr: 1, hudH: 90, qrRect: null };
  let staticLayer = null; // pre-rendered walls & floors
  const smooth = new Map(); // 'p1' / 'e12' -> {x, y, flipDir}
  let lastFrameAt = performance.now();

  // ---------- V5/V6 Sprites (with automatic fallback to flat tokens) ----------
  const SPRITE_BASE_URL = 'sprites/';
  const ENEMY_SPRITE_KEY = {
    minion: 'minion',
    boss: 'maze-boss',
    iron_giant: 'iron-giant',
    mega_boss: 'mega-boss',
    maze_guard: 'maze-guard',
    laser_boss_1: 'boss-laser-1',
    laser_boss_2: 'boss-laser-2',
    laser_boss_3: 'boss-laser-3',
  };
  const BANDIT_VARIANT_KEYS = ['bandit-1', 'bandit-2', 'bandit-3'];
  const spriteStore = new Map(); // key -> { img, meta, ready, failed }
  let spriteManifestLoaded = false;

  function resolveEnemySprite(e) {
    if (e.type === 'bandit') {
      if (e.stealing) {
        const goldSp = getSprite('bandit-gold');
        if (goldSp) return goldSp;
      }
      const n = BANDIT_VARIANT_KEYS.length;
      const baseIdx = ((Math.abs(Number(e.id) || 0)) % n + n) % n;
      for (let i = 0; i < n; i++) {
        const sp = getSprite(BANDIT_VARIANT_KEYS[(baseIdx + i) % n]);
        if (sp) return sp;
      }
      return null;
    }
    const spKey = ENEMY_SPRITE_KEY[e.type];
    return spKey ? getSprite(spKey) : null;
  }

  // Reusable scratch canvas for crisp hit-flash / wind-up tint without ctx.filter
  const flashCanvas = document.createElement('canvas');
  const flashCtx = flashCanvas.getContext('2d');

  function registerSprite(key, meta) {
    const img = new Image();
    const entry = { img, meta, ready: false, failed: false };
    img.decoding = 'async';
    img.addEventListener('load', () => {
      entry.ready = img.naturalWidth > 0 && img.naturalHeight > 0;
      entry.failed = !entry.ready;
    });
    img.addEventListener('error', () => {
      entry.ready = false;
      entry.failed = true;
    });
    img.src = SPRITE_BASE_URL + meta.file;
    spriteStore.set(key, entry);
  }

  function loadSpriteManifest() {
    fetch(`${SPRITE_BASE_URL}manifest.json`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (!data || !data.sprites) return;
        spriteManifestLoaded = true;
        for (const [key, meta] of Object.entries(data.sprites)) {
          if (meta && meta.file) registerSprite(key, meta);
        }
      })
      .catch(() => {
        // Silent fallback: token drawing stays active if sprites are unavailable
        spriteManifestLoaded = false;
      });
  }
  loadSpriteManifest();

  function getSprite(key) {
    const entry = spriteStore.get(key);
    if (!entry || !entry.ready || entry.failed) return null;
    if (!entry.img.complete || entry.img.naturalWidth === 0) return null;
    return entry;
  }

  // Soft elliptical drop shadow under feet (light from top-left -> subtle offset bottom-right)
  function drawSoftShadow(cx, footY, rx, ry) {
    const ox = cx + rx * 0.12;
    const oy = footY + ry * 0.08;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(1, ry / rx);
    const grad = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.56)');
    grad.addColorStop(0.62, 'rgba(0, 0, 0, 0.30)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Draw a sprite with feet anchored at (footX, footY), optional horizontal flip and solid tint overlay
  function drawSpriteAnchored(entry, footX, footY, drawH, flipH, tintColor, tintAlpha) {
    const { img, meta } = entry;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    const drawW = drawH * (nw / nh);
    const ax = meta.anchorX != null ? meta.anchorX : 0.5;
    const ay = meta.anchorY != null ? meta.anchorY : 0.95;

    let src = img;
    if (tintColor && tintAlpha > 0 && flashCtx) {
      if (flashCanvas.width !== nw || flashCanvas.height !== nh) {
        flashCanvas.width = nw;
        flashCanvas.height = nh;
      }
      flashCtx.globalCompositeOperation = 'source-over';
      flashCtx.globalAlpha = 1;
      flashCtx.clearRect(0, 0, nw, nh);
      flashCtx.drawImage(img, 0, 0);
      flashCtx.globalCompositeOperation = 'source-atop';
      flashCtx.globalAlpha = tintAlpha;
      flashCtx.fillStyle = tintColor;
      flashCtx.fillRect(0, 0, nw, nh);
      flashCtx.globalCompositeOperation = 'source-over';
      flashCtx.globalAlpha = 1;
      src = flashCanvas;
    }

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(footX, footY);
    if (flipH) ctx.scale(-1, 1);
    ctx.drawImage(src, -drawW * ax, -drawH * ay, drawW, drawH);
    ctx.restore();

    return { drawW, drawH, topY: footY - drawH * ay };
  }
  let leaderboard = null;     // latest { tabs, categories, lastRun } from the server
  let lobbyTab = 'all';
  let lobbyTabPinnedUntil = 0; // a click on a tab stops the lobby auto-rotation for a while
  let endTab = null;          // null = follow the finished run's player count

  // ---------- Sound ----------
  function playSfx(name) {
    if (!sfxEnabled) return;
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') return;
      const now = audioCtx.currentTime;
      const tone = (freq, dur, type = 'triangle', vol = 0.08, endFreq = null) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
        gain.gain.setValueAtTime(vol, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + dur);
      };
      if (name === 'swing') tone(320, 0.09, 'triangle', 0.06, 150);
      else if (name === 'bow') tone(520, 0.11, 'sine', 0.06, 260);
      else if (name === 'hit') tone(170, 0.08, 'square', 0.06, 95);
      else if (name === 'crate') tone(440, 0.14, 'triangle', 0.08, 660);
      else if (name === 'medkit') tone(523, 0.18, 'sine', 0.09, 784);
      else if (name === 'potion') tone(480, 0.2, 'triangle', 0.09, 880);
      else if (name === 'heal') tone(587, 0.22, 'sine', 0.1, 988);
      else if (name === 'potion_use') tone(392, 0.26, 'sawtooth', 0.08, 784);
      else if (name === 'key') tone(587, 0.12, 'sine', 0.09, 880);
      else if (name === 'unlock') tone(330, 0.25, 'triangle', 0.1, 660);
      else if (name === 'portal_start') tone(260, 0.38, 'sine', 0.11, 780);
      else if (name === 'portal_tick') tone(740, 0.09, 'sine', 0.08, 580);
      else if (name === 'portal_warp') tone(220, 0.5, 'triangle', 0.12, 990);
      else if (name === 'gold_warn') tone(280, 0.18, 'sawtooth', 0.08, 210);
      else if (name === 'player_hurt') tone(140, 0.14, 'sawtooth', 0.07, 70);
      else if (name === 'enemy_die') tone(210, 0.12, 'square', 0.06, 85);
      else if (name === 'boss_die') tone(260, 0.35, 'sawtooth', 0.1, 110);
      else if (name === 'respawn') tone(330, 0.2, 'sine', 0.08, 494);
      else if (name === 'drop') tone(280, 0.09, 'sine', 0.06, 190);
      else if (name === 'join') tone(440, 0.12, 'sine', 0.07, 554);
      else if (name === 'win') tone(523, 0.45, 'triangle', 0.12, 1046);
      else if (name === 'lose') tone(240, 0.45, 'sawtooth', 0.1, 90);
      else if (name === 'crate_spawn') tone(660, 0.16, 'sine', 0.07, 990);
    } catch (_) {}
  }

  window.addEventListener('pointerdown', () => {
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  }, { passive: true });

  soundBtn.addEventListener('click', () => {
    sfxEnabled = !sfxEnabled;
    soundBtn.textContent = sfxEnabled ? 'SFX ON' : 'SFX OFF';
  });

  // VQ1: RESET asks first (it can drop players), then starts a fresh run without restarting the server.
  // Offline players are dropped; connected phones stay in with fresh gear. "Kick everyone" frees every
  // slot and the phones that are really there rejoin by themselves. The leaderboard is kept.
  function sendRestart(opts = {}) {
    if (transport && transport.isOpen()) transport.send({ type: 'restart', dropOffline: true, ...opts });
  }
  function openResetDialog() {
    const players = (latestState && latestState.players) || [];
    const offline = players.filter((p) => !p.connected).map((p) => `P${p.id}`);
    const online = players.filter((p) => p.connected).map((p) => `P${p.id}`);
    const parts = [];
    if (!players.length) parts.push('Nobody is playing right now.');
    if (online.length) parts.push(`${online.join(', ')} stay${online.length === 1 ? 's' : ''} in with fresh gear back at the start.`);
    if (offline.length) parts.push(`${offline.join(', ')} ${offline.length === 1 ? 'is' : 'are'} offline and will be removed.`);
    parts.push('The fastest-wins board is kept.');
    resetDialogMsg.textContent = parts.join(' ');
    resetKickAllBtn.hidden = online.length === 0;
    if (!resetDialog.open) resetDialog.showModal();
  }
  restartBtn.addEventListener('click', openResetDialog);
  resetConfirmBtn.addEventListener('click', () => { sendRestart(); resetDialog.close(); });
  resetKickAllBtn.addEventListener('click', () => { sendRestart({ kickAll: true }); resetDialog.close(); });
  playAgainBtn.addEventListener('click', () => sendRestart());

  // ---------- Join URL + QR ----------
  function renderCornerQr() {
    if (!joinUrl || !window.VaultQR || !layout.qrRect) return;
    const size = layout.qrRect.qrSize;
    window.VaultQR.renderToCanvas(cornerQrCanvas, joinUrl, { ecc: 'M', quietZone: 3, sizePx: size });
    cornerQrCanvas.style.width = `${size}px`;
    cornerQrCanvas.style.height = `${size}px`;
  }

  function applyJoinUrl(url) {
    joinUrl = url;
    joinUrlText.textContent = url;
    lobbyUrlBig.textContent = url;
    if (window.VaultQR) {
      window.VaultQR.renderToCanvas(lobbyQrCanvas, url, { ecc: 'M', quietZone: 4, sizePx: 260 });
    }
    renderCornerQr();
  }

  fetch('api/info')
    .then((r) => r.json())
    .then((info) => {
      let url = info.joinUrl;
      if (!url) {
        const host = (info.lanIps && info.lanIps.length > 0) ? info.lanIps[0] : window.location.hostname;
        url = `http://${host}:${info.port || window.location.port || 8090}/`;
      }
      applyJoinUrl(url);
    })
    .catch(() => applyJoinUrl(`${window.location.origin}/`));

  // ---------- Layout: whole map fills the screen under a slim HUD ----------
  function computeLayout() {
    if (!mapData) return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const minHud = 76;
    const tile = Math.max(8, Math.floor(Math.min(W / mapData.width, (H - minHud) / mapData.height)));
    const w = tile * mapData.width;
    const h = tile * mapData.height;
    const hudH = Math.max(minHud, H - h);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    document.documentElement.style.setProperty('--hud-h', `${hudH}px`);
    mapCanvas.style.width = `${w}px`;
    mapCanvas.style.height = `${h}px`;
    mapCanvas.width = Math.round(w * dpr);
    mapCanvas.height = Math.round(h * dpr);
    Object.assign(layout, { tile, w, h, dpr, hudH });

    // The dark void corner (bottom-left) hosts the join QR during play
    let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
    for (let y = 0; y < mapData.height; y++) {
      for (let x = 0; x < mapData.width; x++) {
        if (mapData.grid[y * mapData.width + x] === TILE.VOID_BLOCK) {
          minX = Math.min(minX, x); minY = Math.min(minY, y);
          maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        }
      }
    }
    if (maxX >= 0) {
      // include the outer wall the void touches
      minX = Math.max(0, minX - 1);
      maxY = Math.min(mapData.height - 1, maxY + 1);
      const rx = minX * tile;
      const ry = minY * tile;
      const rw = (maxX - minX + 1) * tile;
      const rh = (maxY - minY + 1) * tile;
      const qrSize = Math.floor(Math.min(rw - 8, rh - 24));
      layout.qrRect = { x: rx, y: ry, w: rw, h: rh, qrSize };
      const offX = (stageEl.clientWidth - w) / 2;
      const offY = (stageEl.clientHeight - h) / 2;
      Object.assign(cornerQr.style, {
        left: `${offX + rx}px`, top: `${offY + ry}px`, width: `${rw}px`, height: `${rh}px`,
      });
      renderCornerQr();
    }
    buildStaticLayer();
  }
  window.addEventListener('resize', () => requestAnimationFrame(computeLayout));

  function tileAt(x, y) {
    if (!mapData || x < 0 || y < 0 || x >= mapData.width || y >= mapData.height) return TILE.WALL;
    return mapData.grid[y * mapData.width + x];
  }
  const isSolid = (t) => t === TILE.WALL || t === TILE.VOID_BLOCK;

  const FLOOR_COLORS = {
    [TILE.FLOOR_MAZE]: '#1f2838',
    [TILE.FLOOR_OPEN]: '#24333a',
    [TILE.FLOOR_BATTLE]: '#2f2340',
    [TILE.START]: '#164330',
    [TILE.VAULT]: '#1f2838',
    [TILE.LOCK_GATE]: '#1f2838',
    [TILE.IRON_FENCE]: '#24333a',
    [TILE.FLOOR_ARENA]: '#272019',
    [TILE.GOLD_PILE]: '#3a2b12',
    [TILE.FLOOR_LASER]: '#1d2733',
    [TILE.LEVER]: '#1d2733',
  };
  const floorColor = (t) => FLOOR_COLORS[t >= TILE.LASER ? TILE.FLOOR_LASER : t] || '#1f2838';

  // Look of the walls and grid lines per stage
  const STAGE_THEMES = {
    dungeon: { wall: '#05070a', grid: 'rgb(255 255 255 / 0.05)', edge: '#3b4a63' },
    gold_defence: { wall: '#0d0906', grid: 'rgb(251 191 36 / 0.055)', edge: '#7c623a' },
    laser_maze: { wall: '#08060d', grid: 'rgb(125 211 252 / 0.06)', edge: '#6b6f8f' },
  };

  function buildStaticLayer() {
    const ts = layout.tile;
    const theme = STAGE_THEMES[mapData.stage] || STAGE_THEMES.dungeon;
    const c = document.createElement('canvas');
    c.width = mapCanvas.width;
    c.height = mapCanvas.height;
    const g = c.getContext('2d');
    // VQ4: rebuild offscreen canvas on GPU restore
    c.addEventListener('contextrestored', () => { if (staticLayer === c) buildStaticLayer(); });
    g.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);

    for (let y = 0; y < mapData.height; y++) {
      for (let x = 0; x < mapData.width; x++) {
        const t = tileAt(x, y);
        const sx = x * ts;
        const sy = y * ts;
        if (t === TILE.VOID_BLOCK) {
          g.fillStyle = '#020305';
          g.fillRect(sx, sy, ts, ts);
          continue;
        }
        if (t === TILE.WALL) {
          g.fillStyle = theme.wall;
          g.fillRect(sx, sy, ts, ts);
          continue;
        }
        g.fillStyle = floorColor(t);
        g.fillRect(sx, sy, ts, ts);
        g.strokeStyle = theme.grid;
        g.lineWidth = 1;
        g.strokeRect(sx + 0.5, sy + 0.5, ts - 1, ts - 1);
      }
    }
    // Wall edges: a crisp light line wherever a wall meets floor
    g.strokeStyle = theme.edge;
    g.lineWidth = Math.max(1.5, ts * 0.05);
    g.beginPath();
    for (let y = 0; y < mapData.height; y++) {
      for (let x = 0; x < mapData.width; x++) {
        if (isSolid(tileAt(x, y))) continue;
        const sx = x * ts;
        const sy = y * ts;
        if (isSolid(tileAt(x, y - 1))) { g.moveTo(sx, sy); g.lineTo(sx + ts, sy); }
        if (isSolid(tileAt(x, y + 1))) { g.moveTo(sx, sy + ts); g.lineTo(sx + ts, sy + ts); }
        if (isSolid(tileAt(x - 1, y))) { g.moveTo(sx, sy); g.lineTo(sx, sy + ts); }
        if (isSolid(tileAt(x + 1, y))) { g.moveTo(sx + ts, sy); g.lineTo(sx + ts, sy + ts); }
      }
    }
    g.stroke();

    // Start pad (dungeon) or Gold Vault pedestal border (Gold Defence)
    if (mapData.stage === 'dungeon') {
      for (let y = 0; y < mapData.height; y++) {
        for (let x = 0; x < mapData.width; x++) {
          if (tileAt(x, y) !== TILE.START) continue;
          g.strokeStyle = 'rgb(52 211 153 / 0.55)';
          g.lineWidth = 2;
          g.strokeRect(x * ts + 3, y * ts + 3, ts - 6, ts - 6);
        }
      }
    } else if (mapData.goldPos) {
      const gp = mapData.goldPos;
      g.save();
      g.strokeStyle = 'rgb(251 191 36 / 0.45)';
      g.lineWidth = Math.max(2, ts * 0.07);
      g.strokeRect((gp.x - 1) * ts + 2, (gp.y - 1) * ts + 2, ts * 3 - 4, ts * 3 - 4);
      g.restore();
    }

    // Faint zone names
    const label = (text, x, y, color, size) => {
      g.save();
      g.font = `900 ${Math.round(ts * size)}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = color;
      g.fillText(text, x * ts, y * ts);
      g.restore();
    };
    if (mapData.stage === 'dungeon') {
      label('OPEN AREA', 13.5, 0.5, 'rgb(203 213 225 / 0.4)', 0.5);
      label('PLAIN BATTLE FIELD', 10.5, 26.5, 'rgb(216 180 254 / 0.55)', 0.5);
      label('MAZE', 36.5, 24.5, 'rgb(203 213 225 / 0.45)', 0.6);
      if (mapData.startPos) label('START', mapData.startPos.x + 0.5, mapData.startPos.y + 0.5, '#6ee7b7', 0.26);
    } else if (mapData.stage === 'gold_defence') {
      label('GOLD DEFENCE ARENA', 24, 0.5, 'rgb(251 191 36 / 0.55)', 0.52);
      label('PROTECT THE GOLD PILE', 24, 26.5, 'rgb(251 191 36 / 0.45)', 0.48);
    }
    for (const l of mapData.labels || []) label(l.text, l.x, l.y, 'rgb(186 230 253 / 0.5)', 0.5);
    staticLayer = c;
  }

  // ---------- Drawing ----------
  // Outlined text in the middle of some tiles, moved by dx, dy tiles
  function drawTag(ts, text, tiles, color, dx, dy) {
    if (!tiles || !tiles.length) return;
    const cx = tiles.reduce((a, t) => a + t.x, 0) / tiles.length;
    const cy = tiles.reduce((a, t) => a + t.y, 0) / tiles.length;
    ctx.save();
    ctx.font = `900 ${Math.round(ts * 0.3)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#05070a';
    ctx.strokeText(text, (cx + 0.5 + dx) * ts, (cy + 0.5 + dy) * ts);
    ctx.fillStyle = color;
    ctx.fillText(text, (cx + 0.5 + dx) * ts, (cy + 0.5 + dy) * ts);
    ctx.restore();
  }

  // Level 3: a laser fills its corridor from wall to wall, with an emitter on both sides.
  // On = red floor and thick glowing beams; off = dark emitters and a thin green dashed line.
  function drawLasers(maze, ts) {
    const now = performance.now();
    for (const laser of mapData.lasers || []) {
      const on = maze.lasers[laser.id].on;
      const first = laser.tiles[0];
      const last = laser.tiles[laser.tiles.length - 1];
      const upright = first.x === last.x;
      const ends = upright
        ? [{ x: first.x, y: first.y - 1 }, { x: last.x, y: last.y + 1 }]
        : [{ x: first.x - 1, y: first.y }, { x: last.x + 1, y: last.y }];
      const x0 = (first.x + (upright ? 0.5 : 0)) * ts;
      const y0 = (first.y + (upright ? 0 : 0.5)) * ts;
      const x1 = (last.x + (upright ? 0.5 : 1)) * ts;
      const y1 = (last.y + (upright ? 1 : 0.5)) * ts;
      const line = (off, width, color) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(x0 + (upright ? off : 0), y0 + (upright ? 0 : off));
        ctx.lineTo(x1 + (upright ? off : 0), y1 + (upright ? 0 : off));
        ctx.stroke();
      };
      ctx.save();
      if (on) {
        const pulse = 0.5 + 0.5 * Math.sin(now / 130 + laser.id);
        ctx.fillStyle = `rgb(239 68 68 / ${(0.24 + 0.12 * pulse).toFixed(2)})`;
        for (const t of laser.tiles) ctx.fillRect(t.x * ts, t.y * ts, ts, ts);
        ctx.shadowColor = '#ff2d2d';
        ctx.shadowBlur = ts * 0.5;
        for (const off of [-0.3, 0, 0.3]) {
          line(off * ts, ts * (0.15 + 0.03 * pulse), '#ef4444');
          line(off * ts, ts * 0.055, '#fff1f2');
        }
      } else {
        ctx.setLineDash([ts * 0.12, ts * 0.16]);
        line(0, Math.max(1.5, ts * 0.05), 'rgb(52 211 153 / 0.6)');
      }
      ctx.restore();
      const sp = getSprite('laser-emitter');
      ends.forEach((e, i) => {
        const ex = (e.x + 0.5) * ts;
        const ey = (e.y + 0.5) * ts;
        if (sp) drawSpriteAnchored(sp, ex, ey + ts * 0.42, ts * (sp.meta.tilesTall || 1), i === 1, on ? null : '#0b0e14', on ? 0 : 0.6);
        else {
          ctx.fillStyle = on ? '#ef4444' : '#334155';
          ctx.fillRect(ex - ts * 0.25, ey - ts * 0.25, ts * 0.5, ts * 0.5);
        }
      });
      drawTag(ts, `LASER ${laser.id + 1} ${on ? 'ON' : 'OFF'}`, laser.tiles, on ? '#fda4af' : '#6ee7b7', upright ? -1.6 : 0, upright ? 0 : -1);
    }
  }

  function drawLever(l, ts, wanted) {
    const cx = (l.x + 0.5) * ts;
    const cy = (l.y + 0.5) * ts;
    ctx.save();
    if (wanted || l.on) { // levers of the current quest glow until they are pulled
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 260);
      ctx.fillStyle = l.on ? 'rgb(52 211 153 / 0.2)' : `rgb(251 191 36 / ${(0.2 + 0.2 * pulse).toFixed(2)})`;
      ctx.strokeStyle = l.on ? '#34d399' : '#fbbf24';
      ctx.lineWidth = Math.max(2, ts * 0.06);
      ctx.beginPath();
      ctx.arc(cx, cy, ts * (l.on ? 0.5 : 0.5 + 0.08 * pulse), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    const sp = getSprite(l.on ? 'lever-on' : 'lever-off');
    if (sp) {
      drawSpriteAnchored(sp, cx, cy + ts * 0.4, ts * (sp.meta.tilesTall || 1), false, null, 0);
      return;
    }
    ctx.save();
    ctx.fillStyle = '#475569';
    ctx.fillRect(cx - ts * 0.3, cy + ts * 0.1, ts * 0.6, ts * 0.2);
    ctx.strokeStyle = l.on ? '#34d399' : '#ef4444';
    ctx.lineWidth = Math.max(3, ts * 0.12);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy + ts * 0.1);
    ctx.lineTo(cx + ts * (l.on ? 0.25 : -0.25), cy - ts * 0.3);
    ctx.stroke();
    ctx.restore();
  }

  function drawVillager(v, ts) {
    const cx = (v.x + 0.5) * ts;
    const footY = (v.y + 0.5) * ts + ts * 0.36;
    const sp = getSprite(`villager-${v.id}`);
    drawSoftShadow(cx, footY, ts * 0.42, ts * 0.18);
    if (sp) {
      const hop = Math.abs(Math.sin(performance.now() / 260 + v.id)) * ts * 0.1; // they are happy
      drawSpriteAnchored(sp, cx, footY - hop, ts * (sp.meta.tilesTall || 1.45), false, null, 0);
      return;
    }
    ctx.fillStyle = '#fcd34d';
    ctx.beginPath();
    ctx.arc(cx, footY - ts * 0.4, ts * 0.32, 0, Math.PI * 2);
    ctx.fill();
  }

  // Speech bubble above a villager; drawn last so nobody stands in front of it
  function drawSpeech(v, ts) {
    const size = Math.max(13, Math.round(ts * 0.44));
    ctx.save();
    ctx.font = `800 ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(v.text).width + ts * 0.6;
    const h = size * 1.8;
    const cx = Math.max(w / 2 + 4, Math.min(layout.w - w / 2 - 4, (v.x + 0.5) * ts));
    const bottom = (v.y - 0.75) * ts;
    ctx.fillStyle = '#fffbeb';
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(cx - w / 2, bottom - h, w, h, h * 0.35);
    ctx.stroke();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - ts * 0.16, bottom - 1);
    ctx.lineTo(cx, bottom + ts * 0.22);
    ctx.lineTo(cx + ts * 0.16, bottom - 1);
    ctx.fill();
    ctx.fillStyle = '#1c1917';
    ctx.fillText(v.text, cx, bottom - h / 2);
    ctx.restore();
  }

  function drawGates(state, ts) {
    const pulse = 0.6 + 0.4 * Math.sin(performance.now() / 300);
    for (const t of mapData.lockTiles || []) {
      const sx = t.x * ts;
      const sy = t.y * ts;
      if (!state.lockOpen) {
        ctx.fillStyle = '#3a1f0b';
        ctx.fillRect(sx, sy, ts, ts);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = Math.max(2, ts * 0.08);
        ctx.beginPath();
        for (let k = 0.2; k <= 0.85; k += 0.3) { ctx.moveTo(sx + ts * 0.1, sy + ts * k); ctx.lineTo(sx + ts * 0.9, sy + ts * k); }
        ctx.stroke();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.strokeRect(sx + 2, sy + 2, ts - 4, ts - 4);
      } else {
        ctx.fillStyle = '#1f2838';
        ctx.fillRect(sx, sy, ts, ts);
        ctx.strokeStyle = 'rgb(52 211 153 / 0.6)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 2;
        ctx.strokeRect(sx + 3, sy + 3, ts - 6, ts - 6);
        ctx.setLineDash([]);
      }
    }
    for (const t of mapData.ironFenceTiles || []) {
      const sx = t.x * ts;
      const sy = t.y * ts;
      if (!state.ironFenceOpen) {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(sx, sy, ts, ts);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = Math.max(2, ts * 0.09);
        ctx.beginPath();
        for (let k = 0.22; k <= 0.85; k += 0.28) { ctx.moveTo(sx + ts * k, sy + ts * 0.1); ctx.lineTo(sx + ts * k, sy + ts * 0.9); }
        ctx.stroke();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        ctx.strokeRect(sx + 2, sy + 2, ts - 4, ts - 4);
      } else {
        ctx.fillStyle = '#2f2340';
        ctx.fillRect(sx, sy, ts, ts);
        ctx.strokeStyle = 'rgb(52 211 153 / 0.6)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 2;
        ctx.strokeRect(sx + 3, sy + 3, ts - 6, ts - 6);
        ctx.setLineDash([]);
      }
    }
    // Gate labels
    const tag = (...args) => drawTag(ts, ...args);
    tag(state.lockOpen ? 'LOCK (OPEN)' : `LOCK ${state.teamKeys.boss}/3`, mapData.lockTiles, '#fbbf24', 0, 2.05);
    tag(state.ironFenceOpen ? 'IRON FENCE (OPEN)' : `IRON FENCE ${state.teamKeys.iron}/3`, mapData.ironFenceTiles, '#e2e8f0', -1.6, -1.7);

    // Diamond Vault (Stage 1 only)
    const v = mapData.vaultPos;
    if (v) {
      const vcx = (v.x + 0.5) * ts;
      const vcy = (v.y + 0.5) * ts;
      const vaultSp = getSprite(state.vaultOpen ? 'vault-open' : 'vault-closed');
      if (vaultSp) {
        const footY = vcy + ts * 0.34;
        const drawH = ts * (vaultSp.meta.tilesTall || 1.25);
        drawSoftShadow(vcx, footY, ts * 0.62, ts * 0.25);
        if ((state.teamKeys.diamond > 0 && !state.vaultOpen) || state.vaultOpen) {
          ctx.save();
          const glowR = ts * (0.95 + 0.12 * pulse);
          const grad = ctx.createRadialGradient(vcx, vcy, ts * 0.15, vcx, vcy, glowR);
          grad.addColorStop(0, 'rgba(56, 189, 248, 0.45)');
          grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(vcx, vcy, glowR, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        drawSpriteAnchored(vaultSp, vcx, footY, drawH, false, null, 0);
        tag('VAULT', [v], '#7dd3fc', 0, -0.92);
      } else {
        const sx = v.x * ts;
        const sy = v.y * ts;
        const pad = ts * 0.1;
        ctx.save();
        if (state.teamKeys.diamond > 0 && !state.vaultOpen) {
          ctx.shadowColor = '#38bdf8';
          ctx.shadowBlur = 18 * pulse;
        }
        ctx.fillStyle = state.vaultOpen ? '#0ea5e9' : '#0c4a6e';
        ctx.fillRect(sx + pad, sy + pad, ts - pad * 2, ts - pad * 2);
        ctx.restore();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = Math.max(2.5, ts * 0.07);
        ctx.strokeRect(sx + pad, sy + pad, ts - pad * 2, ts - pad * 2);
        ctx.beginPath();
        ctx.moveTo(sx + pad + 4, sy + pad + 4); ctx.lineTo(sx + ts - pad - 4, sy + ts - pad - 4);
        ctx.moveTo(sx + ts - pad - 4, sy + pad + 4); ctx.lineTo(sx + pad + 4, sy + ts - pad - 4);
        ctx.stroke();
        tag('VAULT', [v], '#7dd3fc', 0, -0.72);
      }
    }
  }

  // VQ6: Swirling arcane portal after Diamond Vault opens
  function drawPortal(portal, ts) {
    const cx = (portal.x + 0.5) * ts;
    const cy = (portal.y + 0.5) * ts;
    const t = performance.now() / 1000;
    const r = ts * (0.68 + 0.08 * Math.sin(t * 5));
    ctx.save();
    ctx.shadowColor = '#c084fc';
    ctx.shadowBlur = 22;
    const grad = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r);
    grad.addColorStop(0, '#f0f9ff');
    grad.addColorStop(0.35, '#38bdf8');
    grad.addColorStop(0.75, '#9333ea');
    grad.addColorStop(1, 'rgba(147,51,234,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Swirling arcs
    ctx.strokeStyle = '#f5d0fe';
    ctx.lineWidth = Math.max(2, ts * 0.07);
    for (let k = 0; k < 3; k++) {
      const a0 = t * 3.5 + (k * Math.PI * 2) / 3;
      ctx.beginPath();
      ctx.arc(cx, cy, r * (0.55 + k * 0.14), a0, a0 + Math.PI * 0.65);
      ctx.stroke();
    }

    // Label
    ctx.shadowBlur = 0;
    ctx.font = `900 ${Math.round(ts * 0.34)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#05070a';
    const labelText = portal.countdownSec != null ? `PORTAL ${portal.countdownSec}s` : 'ENTER PORTAL';
    ctx.strokeText(labelText, cx, cy - ts * 0.95);
    ctx.fillStyle = '#f5d0fe';
    ctx.fillText(labelText, cx, cy - ts * 0.95);
    ctx.restore();
  }

  // VQ6: Central Gold Pile + dynamic health bar + steal beams
  function drawGoldPile(gd, enemies, ts) {
    const cx = (gd.goldX + 0.5) * ts;
    const cy = (gd.goldY + 0.5) * ts;
    const frac = Math.max(0, Math.min(1, gd.goldHp / gd.goldMaxHp));
    const t = performance.now() / 1000;

    // Steal tethers to any bandit actively draining gold
    for (const e of enemies) {
      if (!e.stealing) continue;
      const es = smooth.get(`e${e.id}`) || { x: e.rx, y: e.ry };
      const ex = (es.x + 0.5) * ts;
      const ey = (es.y + 0.5) * ts;
      ctx.save();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.lineWidth = Math.max(2.5, ts * 0.09);
      ctx.setLineDash([ts * 0.18, ts * 0.14]);
      ctx.lineDashOffset = -t * ts * 2.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.restore();
    }

    // Glowing aura under the gold mound
    ctx.save();
    const glowR = ts * (1.25 + 0.1 * Math.sin(t * 4));
    const grad = ctx.createRadialGradient(cx, cy, ts * 0.2, cx, cy, glowR);
    grad.addColorStop(0, gd.banditsStealing > 0 ? 'rgba(244,63,94,0.45)' : 'rgba(251,191,36,0.42)');
    grad.addColorStop(1, 'rgba(251,191,36,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
    ctx.fill();

    // Gold mound (shrinks smoothly as gold is stolen)
    const scale = 0.35 + 0.65 * frac;
    if (frac > 0) {
      const bars = [
        [-0.55, 0.28, '#d97706'], [0.05, 0.32, '#f59e0b'], [0.55, 0.24, '#d97706'],
        [-0.32, -0.02, '#fbbf24'], [0.28, -0.02, '#f59e0b'],
        [0, -0.34, '#fde047'],
      ];
      for (const [ox, oy, col] of bars) {
        const bx = cx + ox * ts * scale;
        const by = cy + oy * ts * scale;
        const bw = ts * 0.56 * scale;
        const bh = ts * 0.30 * scale;
        ctx.fillStyle = col;
        ctx.strokeStyle = '#451a03';
        ctx.lineWidth = Math.max(1.5, ts * 0.05);
        ctx.beginPath();
        ctx.moveTo(bx - bw * 0.5, by + bh * 0.5);
        ctx.lineTo(bx - bw * 0.34, by - bh * 0.5);
        ctx.lineTo(bx + bw * 0.34, by - bh * 0.5);
        ctx.lineTo(bx + bw * 0.5, by + bh * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      // Sparkle glint
      const glintX = cx + Math.cos(t * 2.7) * ts * 0.45 * scale;
      const glintY = cy + Math.sin(t * 3.1) * ts * 0.35 * scale;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(glintX, glintY, Math.max(2, ts * 0.08), 0, Math.PI * 2);
      ctx.fill();
    }

    // Gold integrity bar floating above pile
    const barW = ts * 3.1;
    const barH = Math.max(8, ts * 0.24);
    const bx = cx - barW / 2;
    const by = cy - ts * 1.55;
    ctx.fillStyle = 'rgb(5 6 8 / 0.92)';
    ctx.fillRect(bx - 2, by - 2, barW + 4, barH + 4);
    ctx.fillStyle = gd.banditsStealing > 0 ? '#f43f5e' : '#fbbf24';
    ctx.fillRect(bx, by, barW * frac, barH);
    ctx.strokeStyle = gd.banditsStealing > 0 ? '#fda4af' : '#fef08a';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx - 1, by - 1, barW + 2, barH + 2);

    ctx.font = `900 ${Math.round(ts * 0.36)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#05070a';
    const caption = gd.banditsStealing > 0 ? `GOLD ${gd.goldPct}% — STEALING!` : `GOLD PILE ${gd.goldPct}%`;
    ctx.strokeText(caption, cx, by - 4);
    ctx.fillStyle = gd.banditsStealing > 0 ? '#fda4af' : '#fde047';
    ctx.fillText(caption, cx, by - 4);
    ctx.restore();
  }

  function drawCrate(x, y, ts) {
    const cx = (x + 0.5) * ts;
    const cy = (y + 0.5) * ts;
    const sp = getSprite('crate');
    if (sp) {
      const footY = cy + ts * 0.34;
      drawSoftShadow(cx, footY, ts * 0.44, ts * 0.19);
      drawSpriteAnchored(sp, cx, footY, ts * (sp.meta.tilesTall || 0.95), false, null, 0);
      return;
    }
    const s = ts * 0.62;
    ctx.fillStyle = '#92400e';
    ctx.fillRect(cx - s / 2, cy - s / 2, s, s);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = Math.max(2, ts * 0.05);
    ctx.strokeRect(cx - s / 2, cy - s / 2, s, s);
    ctx.strokeStyle = '#d97706';
    ctx.beginPath();
    ctx.moveTo(cx - s / 2, cy - s / 2); ctx.lineTo(cx + s / 2, cy + s / 2);
    ctx.moveTo(cx + s / 2, cy - s / 2); ctx.lineTo(cx - s / 2, cy + s / 2);
    ctx.stroke();
  }

  function drawDrop(d, ts) {
    const bob = Math.sin(performance.now() / 220) * ts * 0.05;
    const cx = (d.x + 0.5) * ts;
    const cy = (d.y + 0.5) * ts + bob;
    if (d.kind === 'key') {
      ctx.fillStyle = d.keyType === 'diamond' ? 'rgb(56 189 248 / 0.3)' : d.keyType === 'iron' ? 'rgb(226 232 240 / 0.28)' : 'rgb(251 191 36 / 0.32)';
      ctx.beginPath();
      ctx.arc(cx, cy, ts * 0.42, 0, Math.PI * 2);
      ctx.fill();
      S.drawKeyCanvas(ctx, d.keyType, cx, cy, ts * 0.36);
    } else {
      const tier = TIER_META[d.tier];
      const tColor = (tier && tier.color) || '#cbd5e1';
      const sp = getSprite(`item-${d.itemKind === 'armour' ? 'armor' : d.itemKind}-${d.tier}`);
      if (sp) {
        // Item picture on a soft light in its tier colour
        const y = (d.y + 0.5) * ts;
        const glow = ctx.createRadialGradient(cx, y, 0, cx, y, ts * 0.55);
        const lit = d.tier === 'netherite' ? '#a78bfa' : tColor;
        glow.addColorStop(0, `${lit}88`);
        glow.addColorStop(1, `${lit}00`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(cx, y, ts * 0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = lit;
        ctx.lineWidth = Math.max(1.5, ts * 0.045);
        ctx.beginPath();
        ctx.ellipse(cx, y + ts * 0.26, ts * 0.36, ts * 0.15, 0, 0, Math.PI * 2);
        ctx.stroke();
        drawSpriteAnchored(sp, cx, cy + ts * 0.3, ts * (sp.meta.tilesTall || 0.8) * 1.25, false, null, 0); // a bit bigger than life: readable from the sofa
        return;
      }
      ctx.fillStyle = 'rgb(15 23 42 / 0.9)';
      ctx.beginPath();
      ctx.arc(cx, cy, ts * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = tColor;
      ctx.lineWidth = 2;
      ctx.stroke();
      S.drawItemIconCanvas(ctx, d.itemKind, tColor, cx, cy, ts * 0.26);
    }
  }

  function drawPlayerToken(p, cx, cy, ts) {
    const r = ts * 0.41;
    ctx.save();
    if (p.invuln && Math.floor(performance.now() / 110) % 2 === 0) ctx.globalAlpha = 0.55;
    if (!p.connected) ctx.globalAlpha *= 0.65;

    ctx.fillStyle = 'rgb(0 0 0 / 0.45)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.8, r * 0.9, r * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();

    // Facing chevron
    const ang = Math.atan2(p.facingY, p.facingX);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * (r + ts * 0.17), cy + Math.sin(ang) * (r + ts * 0.17));
    ctx.lineTo(cx + Math.cos(ang + 0.5) * (r + ts * 0.04), cy + Math.sin(ang + 0.5) * (r + ts * 0.04));
    ctx.lineTo(cx + Math.cos(ang - 0.5) * (r + ts * 0.04), cy + Math.sin(ang - 0.5) * (r + ts * 0.04));
    ctx.closePath();
    ctx.fill();

    // VQ5: Active potion auras around the player token
    if (p.buffs && (p.buffs.speedSec > 0 || p.buffs.strengthSec > 0)) {
      const t = performance.now() / 1000;
      if (p.buffs.speedSec > 0) {
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = Math.max(2.5, ts * 0.07);
        ctx.setLineDash([ts * 0.18, ts * 0.12]);
        ctx.lineDashOffset = -t * ts * 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, r + ts * 0.14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      if (p.buffs.strengthSec > 0) {
        ctx.save();
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = Math.max(2.5, ts * 0.075);
        ctx.beginPath();
        ctx.arc(cx, cy, r + ts * (p.buffs.speedSec > 0 ? 0.22 : 0.14), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Thin slot-accent ring (tells P1..P8 apart together with the number)
    ctx.strokeStyle = p.accent || '#3b82f6';
    ctx.lineWidth = Math.max(2.5, ts * 0.06);
    ctx.beginPath();
    ctx.arc(cx, cy, r + ts * 0.05, 0, Math.PI * 2);
    ctx.stroke();

    // Body = armour colour
    ctx.fillStyle = p.hurtFlash ? '#ffffff' : (p.color || TIER_META.wooden.color);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = p.outline || '#f3e2c7';
    ctx.lineWidth = Math.max(1.5, ts * 0.035);
    ctx.stroke();

    // Big player number
    ctx.font = `900 ${Math.round(ts * 0.6)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, ts * 0.09);
    ctx.strokeStyle = '#05070a';
    ctx.strokeText(String(p.id), cx, cy + ts * 0.02);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(p.id), cx, cy + ts * 0.02);

    if (p.equipped && p.equipped.sword) {
      S.drawItemIconCanvas(ctx, 'sword', TIER_META[p.equipped.sword].color, cx + r * 0.95, cy - r * 0.7, ts * 0.17);
    }
    if (p.equipped && p.equipped.bow) {
      S.drawItemIconCanvas(ctx, 'bow', TIER_META[p.equipped.bow].color, cx - r * 0.95, cy - r * 0.7, ts * 0.17);
    }
    ctx.restore();
  }

  function drawPlayer(p, cx, cy, ts, sm) {
    const tier = p.armour || 'wooden';
    const sp = getSprite(`hero-${tier}`) || getSprite('hero-wooden');
    if (!sp) {
      drawPlayerToken(p, cx, cy, ts);
      return;
    }

    const footY = cy + ts * 0.36;
    const accent = p.accent || '#3b82f6';
    const now = performance.now();
    ctx.save();
    if (p.invuln && Math.floor(now / 110) % 2 === 0) ctx.globalAlpha = 0.55;
    if (!p.connected) ctx.globalAlpha *= 0.62;

    // 1. Soft elliptical drop shadow under feet
    drawSoftShadow(cx, footY, ts * 0.44, ts * 0.19);

    // 2. Active potion auras under/around feet (VQ5)
    if (p.buffs && (p.buffs.speedSec > 0 || p.buffs.strengthSec > 0)) {
      const t = now / 1000;
      if (p.buffs.speedSec > 0) {
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = Math.max(2.5, ts * 0.07);
        ctx.setLineDash([ts * 0.18, ts * 0.12]);
        ctx.lineDashOffset = -t * ts * 2.5;
        ctx.beginPath();
        ctx.ellipse(cx, footY, ts * 0.58, ts * 0.28, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      if (p.buffs.strengthSec > 0) {
        const extra = p.buffs.speedSec > 0 ? 0.1 : 0;
        ctx.save();
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = Math.max(2.5, ts * 0.075);
        ctx.shadowColor = '#f97316';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.ellipse(cx, footY, ts * (0.58 + extra), ts * (0.28 + extra * 0.48), 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Thin player-colour ring under the feet (P1 blue .. P8 white)
    const ringRx = ts * 0.44;
    const ringRy = ts * 0.21;
    ctx.save();
    ctx.fillStyle = accent;
    ctx.globalAlpha *= 0.16;
    ctx.beginPath();
    ctx.ellipse(cx, footY, ringRx, ringRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#05070a';
    ctx.lineWidth = Math.max(4, ts * 0.12);
    ctx.beginPath();
    ctx.ellipse(cx, footY, ringRx, ringRy, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2.2, ts * 0.07);
    ctx.beginPath();
    ctx.ellipse(cx, footY, ringRx, ringRy, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Subtle facing arrow on the ground ring
    const ang = Math.atan2(p.facingY, p.facingX);
    const fx = cx + Math.cos(ang) * (ringRx + ts * 0.13);
    const fy = footY + Math.sin(ang) * (ringRy + ts * 0.08);
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#05070a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(cx + Math.cos(ang + 0.35) * (ringRx + ts * 0.01), footY + Math.sin(ang + 0.35) * (ringRy + ts * 0.01));
    ctx.lineTo(cx + Math.cos(ang - 0.35) * (ringRx + ts * 0.01), footY + Math.sin(ang - 0.35) * (ringRy + ts * 0.01));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 4. Hero sprite (flipped horizontally by facing direction)
    let flipDir = (sm && sm.flipDir) || 1;
    if (p.facingX < -0.12) flipDir = -1;
    else if (p.facingX > 0.12) flipDir = 1;
    if (sm) sm.flipDir = flipDir;
    const defaultFacing = sp.meta.defaultFacing || 1;
    const flipH = flipDir !== defaultFacing;

    const drawH = ts * (sp.meta.tilesTall || 1.45);
    const { topY } = drawSpriteAnchored(sp, cx, footY, drawH, flipH, p.hurtFlash ? '#ffffff' : null, p.hurtFlash ? 0.8 : 0);

    // 5. Small crisp player number badge above the head
    const badgeR = Math.max(8, ts * 0.25);
    const badgeY = Math.max(badgeR + 3, topY - badgeR * 0.72);
    ctx.save();
    ctx.globalAlpha = p.connected ? 0.96 : 0.78;
    ctx.fillStyle = '#0b101b';
    ctx.beginPath();
    ctx.arc(cx, badgeY, badgeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2, ts * 0.065);
    ctx.stroke();

    ctx.font = `900 ${Math.max(10, Math.round(ts * 0.34))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#05070a';
    ctx.strokeText(String(p.id), cx, badgeY + 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(p.id), cx, badgeY + 0.5);

    if (!p.connected) {
      const offY = Math.min(layout.h - 8, footY + ringRy + 8);
      ctx.font = `900 ${Math.max(8, Math.round(ts * 0.22))}px system-ui, sans-serif`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#05070a';
      ctx.strokeText('OFFLINE', cx, offY);
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('OFFLINE', cx, offY);
    }
    ctx.restore();

    ctx.restore();
  }

  const isLaserBoss = (e) => e.type.startsWith('laser_boss_');

  function drawEnemyToken(e, cx, cy, ts) {
    ctx.save();
    const hurt = e.hurt;
    const tele = e.tele;
    let size = 0.5;
    if (e.type === 'minion') {
      const r = ts * 0.28;
      ctx.fillStyle = hurt ? '#ffffff' : tele ? '#fca5a5' : '#e11d48';
      ctx.beginPath();
      ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#050608';
      ctx.lineWidth = 2;
      ctx.stroke();
      size = 0.32;
    } else if (e.type === 'boss') {
      const outer = ts * 0.46;
      const inner = ts * 0.22;
      ctx.fillStyle = hurt ? '#ffffff' : tele ? '#fde68a' : '#f59e0b';
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const rad = i % 2 === 0 ? outer : inner;
        const a = (i * Math.PI) / 8;
        if (i === 0) ctx.moveTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
        else ctx.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#050608';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      size = 0.48;
    } else if (e.type === 'iron_giant') {
      const r = ts * 0.5;
      ctx.fillStyle = hurt ? '#ffffff' : tele ? '#e2e8f0' : '#475569';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = Math.max(3, ts * 0.08);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(cx - r * 0.42, cy - r * 0.16, r * 0.28, r * 0.22);
      ctx.fillRect(cx + r * 0.14, cy - r * 0.16, r * 0.28, r * 0.22);
      size = 0.52;
    } else if (e.type === 'bandit') {
      // VQ6: Hooded Bandit (gold halo when stealing, crimson outline when aggroed)
      const r = ts * 0.36;
      if (e.stealing) {
        ctx.fillStyle = 'rgba(251, 191, 36, 0.32)';
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.45, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = hurt ? '#ffffff' : tele ? '#fca5a5' : e.aggro ? '#b91c1c' : '#7f1d1d';
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 1.15);
      ctx.lineTo(cx + r * 0.95, cy - r * 0.25);
      ctx.lineTo(cx + r * 0.8, cy + r * 0.95);
      ctx.lineTo(cx - r * 0.8, cy + r * 0.95);
      ctx.lineTo(cx - r * 0.95, cy - r * 0.25);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = e.stealing ? '#fde047' : e.aggro ? '#fb7185' : '#f59e0b';
      ctx.lineWidth = Math.max(2, ts * 0.065);
      ctx.stroke();
      // Bandit eye mask + glowing eyes
      ctx.fillStyle = '#090d14';
      ctx.fillRect(cx - r * 0.62, cy - r * 0.22, r * 1.24, r * 0.36);
      ctx.fillStyle = e.aggro ? '#ff3b30' : '#fde047';
      ctx.fillRect(cx - r * 0.4, cy - r * 0.12, r * 0.22, r * 0.18);
      ctx.fillRect(cx + r * 0.18, cy - r * 0.12, r * 0.22, r * 0.18);
      size = 0.42;
    } else if (e.type === 'mega_boss') {
      const r = ts * 0.62;
      ctx.fillStyle = hurt ? '#ffffff' : tele ? '#f0abfc' : '#9333ea';
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 + Math.PI / 8;
        if (i === 0) ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        else ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = Math.max(3, ts * 0.08);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${Math.round(ts * 0.55)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('M', cx, cy + 1);
      size = 0.64;
    } else if (e.type === 'maze_guard' || isLaserBoss(e)) {
      const big = isLaserBoss(e);
      const r = ts * (big ? 0.62 : 0.36);
      ctx.fillStyle = hurt ? '#ffffff' : tele ? '#fca5a5' : { laser_boss_1: '#b45309', laser_boss_2: '#1d4ed8', laser_boss_3: '#7e22ce' }[e.type] || '#475569';
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = Math.max(2, ts * 0.07);
      ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
      size = big ? 0.66 : 0.42;
    }

    // Wind-up warning: a red ring closing in before the hit lands
    if (e.windup > 0) {
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = Math.max(3, ts * 0.08);
      ctx.beginPath();
      ctx.arc(cx, cy, ts * (size + 0.12), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * e.windup);
      ctx.stroke();
      ctx.font = `900 ${Math.round(ts * 0.4)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#05070a';
      ctx.strokeText('!', cx + ts * (size + 0.1), cy - ts * (size + 0.05));
      ctx.fillStyle = '#fca5a5';
      ctx.fillText('!', cx + ts * (size + 0.1), cy - ts * (size + 0.05));
    }

    // Health bar
    const barW = ts * (e.type === 'minion' ? 0.7 : e.type === 'mega_boss' || isLaserBoss(e) ? 1.4 : 0.95);
    const barH = Math.max(4, ts * (e.type === 'minion' ? 0.09 : 0.12));
    const bx = cx - barW / 2;
    const by = cy - ts * size - barH - 3;
    ctx.fillStyle = 'rgb(5 6 8 / 0.9)';
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    ctx.fillStyle = e.type === 'minion' ? '#ef4444' : '#f97316';
    ctx.fillRect(bx, by, barW * Math.max(0, e.hp / e.maxHp), barH);
    ctx.restore();
  }

  function drawEnemy(e, cx, cy, ts, sm) {
    const sp = resolveEnemySprite(e);
    if (!sp) {
      drawEnemyToken(e, cx, cy, ts);
      return;
    }

    ctx.save();
    const isMega = e.type === 'mega_boss' || isLaserBoss(e);
    const isGiant = e.type === 'iron_giant';
    const isBoss = e.type === 'boss';
    const isBandit = e.type === 'bandit';
    const footY = cy + ts * (isMega || isGiant ? 0.40 : 0.36);

    // 1. Soft elliptical drop shadow scaled to enemy weight
    const shadRx = ts * (isMega ? 0.92 : isGiant ? 0.72 : isBoss ? 0.58 : isBandit ? 0.44 : 0.42);
    const shadRy = shadRx * 0.42;
    drawSoftShadow(cx, footY, shadRx, shadRy);

    // 1b. Bandit state cues: golden halo when stealing gold, crimson ring when chasing a player
    if (isBandit && e.stealing) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 180 + (e.id || 0));
      const haloRx = shadRx + ts * (0.20 + 0.05 * pulse);
      const haloRy = haloRx * 0.46;
      ctx.save();
      ctx.fillStyle = `rgba(251, 191, 36, ${(0.22 + 0.14 * pulse).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(cx, footY, haloRx, haloRy, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = Math.max(2.5, ts * 0.07);
      ctx.shadowColor = '#fbbf24';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.ellipse(cx, footY, haloRx, haloRy, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (isBandit && e.aggro) {
      const aggroRx = shadRx + ts * 0.18;
      const aggroRy = aggroRx * 0.46;
      ctx.save();
      ctx.fillStyle = 'rgba(244, 63, 94, 0.22)';
      ctx.beginPath();
      ctx.ellipse(cx, footY, aggroRx, aggroRy, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fb7185';
      ctx.lineWidth = Math.max(2.5, ts * 0.075);
      ctx.shadowColor = '#f43f5e';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.ellipse(cx, footY, aggroRx, aggroRy, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Red wind-up danger ring on the ground before an enemy hits
    if (e.windup > 0) {
      const warnRx = shadRx + ts * 0.24;
      const warnRy = warnRx * 0.46;
      ctx.save();
      ctx.fillStyle = `rgba(239, 68, 68, ${(0.18 + 0.22 * e.windup).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(cx, footY, warnRx, warnRy, 0, 0, Math.PI * 2);
      ctx.fill();

      // Dark backing ring + bright red closing arc
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.32)';
      ctx.lineWidth = Math.max(3, ts * 0.085);
      ctx.beginPath();
      ctx.ellipse(cx, footY, warnRx, warnRy, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = Math.max(3.5, ts * 0.1);
      ctx.shadowColor = '#ef4444';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.ellipse(cx, footY, warnRx, warnRy, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * e.windup);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Enemy sprite (flipped horizontally by movement direction)
    const defaultFacing = sp.meta.defaultFacing || 1;
    const flipDir = (sm && sm.flipDir) || defaultFacing;
    const flipH = flipDir !== defaultFacing;
    const drawH = ts * (sp.meta.tilesTall || 1.4);

    let tintColor = null;
    let tintAlpha = 0;
    if (e.hurt) {
      tintColor = '#ffffff';
      tintAlpha = isLaserBoss(e) ? 0.35 : 0.8; // a whole team hits these: a full flash would hide their look
    } else if (e.windup > 0) {
      tintColor = '#ff3b30';
      tintAlpha = 0.14 + 0.22 * e.windup;
    }

    const { drawW, topY } = drawSpriteAnchored(sp, cx, footY, drawH, flipH, tintColor, tintAlpha);

    // Wind-up "!" warning badge beside top-right of enemy
    if (e.windup > 0) {
      const ex = cx + Math.max(drawW * 0.38, ts * 0.45);
      const ey = Math.max(ts * 0.45, topY + ts * 0.2);
      ctx.save();
      ctx.fillStyle = '#dc2626';
      ctx.strokeStyle = '#05070a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(8, ts * 0.24), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = `900 ${Math.max(11, Math.round(ts * 0.36))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fef2f2';
      ctx.fillText('!', ex, ey + 0.5);
      ctx.restore();
    }

    // 4. Health bar cleanly above the sprite's head (clamped inside canvas)
    const barW = ts * (isMega ? 1.65 : isGiant ? 1.32 : isBoss ? 1.12 : 0.82);
    const barH = Math.max(4, ts * (e.type === 'minion' ? 0.1 : 0.13));
    const bx = Math.max(3, Math.min(layout.w - barW - 3, cx - barW / 2));
    const by = Math.max(4, topY - barH - 5);
    ctx.fillStyle = 'rgb(5 6 8 / 0.92)';
    ctx.fillRect(bx - 1.5, by - 1.5, barW + 3, barH + 3);
    ctx.fillStyle = 'rgb(60 16 20 / 0.85)';
    ctx.fillRect(bx, by, barW, barH);
    ctx.fillStyle = e.type === 'minion' ? '#ef4444' : '#f97316';
    ctx.fillRect(bx, by, barW * Math.max(0, Math.min(1, e.hp / e.maxHp)), barH);
    ctx.restore();
  }

  function drawArrow(a, ts) {
    const cx = (a.x + 0.5) * ts;
    const cy = (a.y + 0.5) * ts;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.atan2(a.dy, a.dx));
    ctx.strokeStyle = 'rgb(255 255 255 / 0.35)';
    ctx.lineWidth = Math.max(2, ts * 0.05);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-ts * 0.7, 0);
    ctx.lineTo(-ts * 0.3, 0);
    ctx.stroke();
    ctx.strokeStyle = a.color || '#f8fafc';
    ctx.lineWidth = Math.max(3, ts * 0.08);
    ctx.beginPath();
    ctx.moveTo(-ts * 0.32, 0);
    ctx.lineTo(ts * 0.22, 0);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(ts * 0.36, 0);
    ctx.lineTo(ts * 0.16, -ts * 0.12);
    ctx.lineTo(ts * 0.16, ts * 0.12);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawEffect(fx, ts) {
    const cx = (fx.x + 0.5) * ts;
    const cy = (fx.y + 0.5) * ts;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - fx.p);
    if (fx.type === 'slash') {
      ctx.translate(cx, cy);
      ctx.rotate(Math.atan2(fx.dy, fx.dx));
      ctx.strokeStyle = fx.color || '#f8fafc';
      ctx.lineWidth = Math.max(4, ts * 0.11);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(-ts * 0.22, 0, ts * 0.56, -Math.PI * 0.38, Math.PI * 0.38);
      ctx.stroke();
    } else if (fx.type === 'burst') {
      ctx.strokeStyle = fx.color || '#fbbf24';
      ctx.lineWidth = Math.max(2.5, ts * 0.06);
      ctx.beginPath();
      ctx.arc(cx, cy, ts * (0.18 + fx.p * 0.55), 0, Math.PI * 2);
      ctx.stroke();
    } else if (fx.type === 'spawn') {
      // New supply crate: a gold ring that pops out plus 4 sparks
      ctx.strokeStyle = fx.color || '#fbbf24';
      ctx.lineWidth = Math.max(3, ts * 0.09);
      ctx.beginPath();
      ctx.arc(cx, cy, ts * (0.3 + fx.p * 0.9), 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#fde68a';
      for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + (k * Math.PI) / 2;
        const d = ts * (0.35 + fx.p * 0.8);
        ctx.fillRect(cx + Math.cos(a) * d - 3, cy + Math.sin(a) * d - 3, 6, 6);
      }
    } else if (fx.type === 'popup' && fx.text) {
      const rise = fx.p * ts * 0.5;
      ctx.font = `900 ${Math.max(12, Math.round(ts * 0.34))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = '#050608';
      ctx.lineWidth = 4;
      ctx.strokeText(fx.text, cx, cy - rise);
      ctx.fillStyle = fx.color || '#ffffff';
      ctx.fillText(fx.text, cx, cy - rise);
    }
    ctx.restore();
  }

  // Smooth the 20 Hz server positions for a 60 fps picture (also tracks horizontal facing)
  function smoothed(key, tx, ty, k) {
    let s = smooth.get(key);
    if (!s || Math.hypot(s.x - tx, s.y - ty) > 2.5) {
      s = { x: tx, y: ty, flipDir: (s && s.flipDir) || 0 };
      smooth.set(key, s);
    } else {
      const dx = tx - s.x;
      if (dx < -0.015) s.flipDir = -1;
      else if (dx > 0.015) s.flipDir = 1;
      s.x += dx * k;
      s.y += (ty - s.y) * k;
    }
    s.seen = true;
    return s;
  }

  function renderMap(dt) {
    if (!mapData || !staticLayer) return;
    const ts = layout.tile;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(staticLayer, 0, 0);
    ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
    const state = latestState;
    if (!state) return;

    drawGates(state, ts);
    if (state.laserMaze) drawLasers(state.laserMaze, ts);
    if (state.portal) drawPortal(state.portal, ts);
    for (const d of state.drops) drawDrop(d, ts);

    const k = 1 - Math.exp(-dt * 20);
    for (const s of smooth.values()) s.seen = false;
    // Update smoothed positions before Gold Pile so steal tethers align cleanly
    for (const e of state.enemies) smoothed(`e${e.id}`, e.rx, e.ry, k);
    for (const p of state.players) {
      if (p.alive) smoothed(`p${p.id}`, p.rx, p.ry, k);
    }
    if (state.goldDefence) drawGoldPile(state.goldDefence, state.enemies, ts);

    // 2.5D Y-sorted draw queue: crates, enemies, and players ordered back-to-front by feet Y
    const drawables = [];
    for (const c of state.crates) drawables.push({ kind: 'crate', sortY: c.y - 0.05, obj: c });
    if (state.laserMaze) {
      const now = state.laserMaze.lasers.find((l) => l.current);
      for (const l of state.laserMaze.levers) drawables.push({ kind: 'lever', sortY: l.y, obj: l, wanted: Boolean(now && now.id === l.quest) });
    }
    if (state.thanks) for (const v of state.thanks.villagers) drawables.push({ kind: 'villager', sortY: v.y, obj: v });
    for (const e of state.enemies) {
      const s = smooth.get(`e${e.id}`);
      const bossTie = (e.type === 'minion' || e.type === 'bandit') ? 0 : 0.01;
      drawables.push({ kind: 'enemy', sortY: s.y + bossTie, obj: e, sm: s });
    }
    for (const p of state.players) {
      if (!p.alive) continue;
      const s = smooth.get(`p${p.id}`);
      drawables.push({ kind: 'player', sortY: s.y + 0.02, obj: p, sm: s });
    }
    drawables.sort((a, b) => a.sortY - b.sortY);

    for (const item of drawables) {
      if (item.kind === 'crate') {
        drawCrate(item.obj.x, item.obj.y, ts);
      } else if (item.kind === 'lever') {
        drawLever(item.obj, ts, item.wanted);
      } else if (item.kind === 'villager') {
        drawVillager(item.obj, ts);
      } else if (item.kind === 'enemy') {
        drawEnemy(item.obj, (item.sm.x + 0.5) * ts, (item.sm.y + 0.5) * ts, ts, item.sm);
      } else {
        drawPlayer(item.obj, (item.sm.x + 0.5) * ts, (item.sm.y + 0.5) * ts, ts, item.sm);
      }
    }

    for (const [key, s] of smooth) if (!s.seen) smooth.delete(key);
    for (const a of state.arrows) drawArrow(a, ts);
    for (const fx of state.effects) drawEffect(fx, ts);
    if (state.thanks) for (const v of state.thanks.villagers) drawSpeech(v, ts);
  }

  // ---------- HUD ----------
  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function escapeHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function updatePlayerCards(players) {
    const key = players.map((p) => p.id).join(',');
    if (playerCards.dataset.key !== key) {
      playerCards.dataset.key = key;
      // VQ3: keep the top bar one row. 1-2 players: full cards; 3+: compact cards in two rows.
      playerCards.classList.toggle('compact', players.length > 2);
      playerCards.style.setProperty('--cols', String(Math.max(1, Math.ceil(players.length / 2))));
      playerCards.replaceChildren(...players.map((p) => {
        const el = document.createElement('div');
        el.className = 'pcard';
        el.dataset.id = String(p.id);
        el.innerHTML = `
          <div class="ptoken">${p.id}</div>
          <div class="prow"><span class="parmour"></span><span class="pbuffs"></span><span class="prev">${S.svgRevive('#34d399', 12)}<b></b></span><span class="pgear"></span></div>
          <div class="prow">${S.svgHeart('#fb7185', 14)}<div class="phearts"><i></i></div><span class="pnum"></span></div>`;
        return el;
      }));
    }
    for (const p of players) {
      const el = playerCards.querySelector(`.pcard[data-id="${p.id}"]`);
      if (!el) continue;
      const meta = TIER_META[p.armour] || TIER_META.wooden;
      el.style.setProperty('--armour', meta.color);
      el.style.setProperty('--outline', meta.outline || '#fff');
      el.style.setProperty('--accent', p.accent);
      el.style.setProperty('--armour-text', p.armour === 'netherite' ? '#d8c8f0' : meta.color);
      el.classList.toggle('down', !p.alive);
      el.classList.toggle('offline', !p.connected);
      el.querySelector('.parmour').textContent = `P${p.id} · ${meta.label.toUpperCase()}`;
      const buffsEl = el.querySelector('.pbuffs');
      const spdSec = (p.buffs && p.buffs.speedSec) || 0;
      const strSec = (p.buffs && p.buffs.strengthSec) || 0;
      const buffKey = `${spdSec}|${strSec}`;
      if (buffsEl.dataset.key !== buffKey) {
        buffsEl.dataset.key = buffKey;
        let bHtml = '';
        if (spdSec > 0) bHtml += `<span class="pbuff spd">SPD ${spdSec}s</span>`;
        if (strSec > 0) bHtml += `<span class="pbuff str">STR ${strSec}s</span>`;
        buffsEl.innerHTML = bHtml;
      }
      el.querySelector('.prev b').textContent = String(p.revivesLeft);
      el.querySelector('.phearts i').style.width = `${Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100))}%`;
      // A dropped phone: its slot is freed when the grace runs out (seconds left shown)
      el.querySelector('.pnum').textContent = !p.connected && p.graceSec != null ? `OFFLINE ${p.graceSec}s` : p.alive ? `${p.hp}/${p.maxHp}` : 'DOWN';
      const gearKey = `${p.equipped.sword}|${p.equipped.bow}`;
      const gearEl = el.querySelector('.pgear');
      if (gearEl.dataset.key !== gearKey) {
        gearEl.dataset.key = gearKey;
        const sw = p.equipped.sword;
        const bw = p.equipped.bow;
        gearEl.innerHTML = `
          <span class="${sw ? '' : 'empty'}" title="Sword">${S.svgSword(sw ? TIER_META[sw].color : '#64748b', 15)}</span>
          <span class="${bw ? '' : 'empty'}" title="Bow">${S.svgBow(bw ? TIER_META[bw].color : '#64748b', 15)}</span>`;
      }
    }
  }

  // ---------- Leaderboard ----------
  function renderLobbyBoard() {
    if (!leaderboard) return;
    lobbyLbTabs.innerHTML = S.leaderboardTabsHtml(lobbyTab, 'lobbyLbTab');
    lobbyLbList.setAttribute('aria-labelledby', `lobbyLbTab-${lobbyTab}`);
    lobbyLbList.innerHTML = S.leaderboardRowsHtml(leaderboard, lobbyTab);
  }

  function renderEndBoard(state) {
    const run = state.status === 'won' ? (state.lastRun || (leaderboard && leaderboard.lastRun)) : null;
    const lbRun = leaderboard && leaderboard.lastRun;
    const merged = run && lbRun && lbRun.date === run.date ? { ...run, ...lbRun } : run;
    endLb.classList.toggle('hidden', !leaderboard || state.status !== 'won');
    const record = Boolean(merged && merged.record);
    endRecord.classList.toggle('hidden', !record);
    if (record) {
      endRecord.textContent = merged.recordAll
        ? 'NEW RECORD! Fastest win ever'
        : `NEW RECORD! Fastest win with ${merged.players === 1 ? '1 player' : `${merged.players} players`}`;
    }
    if (!leaderboard || state.status !== 'won') return;
    const tab = endTab || (merged && merged.category) || (merged ? String(merged.players) : 'all');
    const highlightId = merged ? merged.entryId : null;
    const key = `${tab}|${highlightId}|${leaderboard.version}`;
    if (endLb.dataset.key === key) return;
    endLb.dataset.key = key;
    endLbTabs.innerHTML = S.leaderboardTabsHtml(tab, 'endLbTab');
    endLbList.setAttribute('aria-labelledby', `endLbTab-${tab}`);
    endLbList.innerHTML = S.leaderboardRowsHtml(leaderboard, tab, { highlightId });
    // The new run is outside the top 10 of this tab: show it under the list
    const rows = (leaderboard.tabs && leaderboard.tabs[tab]) || [];
    const shown = rows.some((e) => e.id === highlightId);
    const rank = merged ? (tab === 'all' ? merged.rankAll : tab === merged.category ? merged.rank : null) : null;
    endLbYours.classList.toggle('hidden', !merged || shown || !rank);
    if (merged && !shown && rank) {
      endLbYours.innerHTML = `Your run: <b>#${rank}</b> · ${S.formatRunTime(merged.timeMs)}`;
    }
  }

  S.bindTablist(lobbyLbTabs, (key) => {
    lobbyTab = key;
    lobbyTabPinnedUntil = Date.now() + 30000;
    renderLobbyBoard();
  });
  S.bindTablist(endLbTabs, (key) => {
    endTab = key;
    if (latestState) renderEndBoard(latestState);
  });
  // The lobby rotates through the tabs on its own (the TV usually has no mouse)
  setInterval(() => {
    if (!leaderboard || lobbyPanel.classList.contains('hidden') || Date.now() < lobbyTabPinnedUntil) return;
    const keys = S.LB_TABS.map((t) => t.key);
    // skip empty tabs unless all are empty
    for (let i = 1; i <= keys.length; i++) {
      const k = keys[(keys.indexOf(lobbyTab) + i) % keys.length];
      if ((leaderboard.tabs[k] || []).length || k === 'all') { lobbyTab = k; break; }
    }
    renderLobbyBoard();
  }, 7000);

  function updateCrateBadge(state) {
    const full = state.cratesOnMap >= state.maxCrates;
    crateBadge.classList.toggle('hidden', !state.runStarted || state.status !== 'playing');
    crateBadgeTime.textContent = full ? `FULL (${state.maxCrates})` : formatTime(state.nextCrateSec || 0).replace(/^0(?=\d:)/, '');
  }

  function popCrateBadge() {
    crateBadge.classList.remove('pop');
    void crateBadge.offsetWidth; // restart the animation
    crateBadge.classList.add('pop');
  }

  // Level 3 top bar: one pill per laser, then the boss with its health
  function mazeHudHtml(maze) {
    const bosses = `<div class="key-pill boss-count"><span>BOSSES</span><strong>${maze.bossesBeaten}/${maze.bossTotal}</strong></div>`;
    if (maze.bossPhase) {
      const b = maze.boss;
      const pct = b ? Math.ceil((b.hp / b.maxHp) * 100) : 0;
      return (b
        ? `<div class="gold-pill-tv boss-pill-tv"><span>${escapeHtml(b.name.toUpperCase())}</span><div class="gold-meter"><i style="width:${pct}%"></i></div></div>`
        : maze.bossInSec !== null ? `<div class="key-pill"><span>NEXT BOSS</span><strong>${maze.bossInSec}s</strong></div>` : '') + bosses;
    }
    return maze.lasers.map((l) => `<div class="key-pill laser-pill${l.on ? '' : ' complete'}${l.current ? ' now' : ''}">
      <span class="key-icon">${S.svgLaser(l.on ? '#f43f5e' : '#1f2937', 16)}</span><strong>${l.id + 1}</strong><span>${l.on ? 'ON' : 'OFF'}</span></div>`).join('') + bosses;
  }

  function updateHud(state) {
    const count = state.players.length;
    updateCrateBadge(state);
    const maxPlayers = state.maxPlayers || S.MAX_PLAYERS;
    playerCountBadge.textContent = `${count}/${maxPlayers} PLAYERS`;
    timerBadge.textContent = formatTime(state.elapsedSec || 0);
    objectiveBar.textContent = count === 0 ? `Scan the QR code to join (1–${maxPlayers} players)` : state.objective;

    // Stage 1 keys vs Stage 2 Gold Defence HUD
    const inGold = state.stage === 'gold_defence' && state.goldDefence;
    const maze = state.laserMaze;
    keysRow.classList.toggle('hidden', Boolean(inGold || maze));
    mazeHudRow.classList.toggle('hidden', !maze);
    goldHudRow.classList.toggle('hidden', !inGold);
    if (inGold) {
      tvGoldMeterFill.style.width = `${state.goldDefence.goldPct}%`;
      tvGoldPct.textContent = `${state.goldDefence.goldPct}%`;
      goldBarPill.classList.toggle('stealing', state.goldDefence.banditsStealing > 0);
      tvBanditCount.textContent = `${state.goldDefence.banditsAlive}/${state.goldDefence.banditsTotal}`;
    } else if (maze) {
      const html = mazeHudHtml(maze);
      if (mazeHudRow._lastHtml !== html) mazeHudRow.innerHTML = mazeHudRow._lastHtml = html;
    } else {
      keyBossCount.textContent = `${state.teamKeys.boss}/3`;
      keyIronCount.textContent = `${state.teamKeys.iron}/3`;
      keyDiamondCount.textContent = `${state.teamKeys.diamond}/1`;
      keyBossEl.classList.toggle('complete', state.lockOpen || state.teamKeys.boss >= 3);
      keyIronEl.classList.toggle('complete', state.ironFenceOpen || state.teamKeys.iron >= 3);
      keyDiamondEl.classList.toggle('complete', state.vaultOpen || state.teamKeys.diamond >= 1);
    }

    // VQ6: Portal 5 s countdown overlay on TV
    const portalCounting = Boolean(state.portal && state.portal.countdown !== null && state.status === 'playing');
    portalOverlay.classList.toggle('hidden', !portalCounting);
    if (portalCounting) {
      portalOvTitle.textContent = 'WARPING TO GOLD DEFENCE';
      portalOvSub.textContent = state.portal.triggeredBy
        ? `P${state.portal.triggeredBy} entered the portal — all players teleport together!`
        : 'All players teleport to the Gold Arena together!';
      portalOvNum.textContent = String(state.portal.countdownSec);
      const pct = Math.max(0, Math.min(100, (state.portal.countdown / (state.portal.duration || 5)) * 100));
      portalOvBar.style.width = `${pct}%`;
    }
    // The last seconds of the villagers' thanks use the same countdown card
    const leaving = Boolean(state.thanks && state.thanks.countdownSec <= 3 && state.status === 'playing');
    portalOvBadge.textContent = leaving ? 'NEXT LEVEL' : 'PORTAL ACTIVATED';
    if (leaving) {
      portalOverlay.classList.remove('hidden');
      portalOvTitle.textContent = 'ON TO THE LASER MAZE';
      portalOvSub.textContent = 'All players go together';
      portalOvNum.textContent = String(state.thanks.countdownSec);
      portalOvBar.style.width = `${Math.min(100, (state.thanks.countdown / 3) * 100)}%`;
    }
    updatePlayerCards(state.players);

    lobbyPanel.classList.toggle('hidden', count > 0);
    cornerQr.classList.toggle('hidden', count === 0);

    const bHtml = (state.banners || [])
      .map((b) => `<div class="banner-item" style="--banner-color:${b.color}">
        <div class="banner-title">${escapeHtml(b.text)}</div>
        ${b.subtext ? `<div class="banner-sub">${escapeHtml(b.subtext)}</div>` : ''}
      </div>`).join('');
    if (bannerStack._lastHtml !== bHtml) {
      bannerStack._lastHtml = bHtml;
      bannerStack.innerHTML = bHtml;
    }

    if (state.status === 'won' || state.status === 'lost') {
      endOverlay.classList.remove('hidden');
      const won = state.status === 'won';
      endCard.classList.toggle('lost', !won);
      endBadge.textContent = won ? 'ALL THREE BOSSES BEATEN' : state.lossReason === 'gold_stolen' ? 'GOLD STOLEN' : 'MISSION FAILED';
      endTitle.textContent = won ? 'VICTORY!' : 'GAME OVER';
      endSubtitle.textContent = won
        ? 'You saved the gold and cleared the laser maze!'
        : state.lossReason === 'gold_stolen'
          ? 'Bandits carried off the Gold Pile! Try again!'
          : 'All heroes ran out of revives. Try again!';
      endTime.textContent = won && state.lastRun ? `Time: ${S.formatRunTime(state.lastRun.timeMs)}` : `Time: ${formatTime(state.elapsedSec || 0)}`;
      renderEndBoard(state);
      const statsKey = state.status + ':' + state.players.map((p) => `${p.id}-${p.stats.kills}-${p.stats.cratesOpened}-${p.stats.deaths}`).join(',');
      if (endStats._lastKey !== statsKey) {
        endStats._lastKey = statsKey;
        endStats.innerHTML = state.players.map((p) => `
          <div class="stat-card" style="--stat-color:${p.accent}">
            <h4>P${p.id}</h4>
            <div>Kills: <b>${p.stats.kills}</b></div>
            <div>Crates: <b>${p.stats.cratesOpened}</b></div>
            <div>Deaths: <b>${p.stats.deaths}</b></div>
          </div>`).join('');
      }
    } else {
      endOverlay.classList.add('hidden');
      endTab = null;
    }
  }

  // ---------- Main loop ----------
  // VQ4: one bad frame must never stop the loop (that froze / blanked the TV until a refresh).
  // The next frame is requested first; an error is logged (at most every 5 s) and the canvas state reset.
  let lastFrameErrorAt = 0;
  function renderFrame(now) {
    requestAnimationFrame(renderFrame);
    const dt = Math.min(0.1, Math.max(0, (now - lastFrameAt) / 1000));
    lastFrameAt = now;
    try {
      renderMap(dt);
    } catch (err) {
      if (now - lastFrameErrorAt > 5000) { lastFrameErrorAt = now; console.error('TV frame error (skipped):', err); }
      try { if (ctx.reset) ctx.reset(); else ctx.setTransform(1, 0, 0, 1, 0, 0); } catch (_) {}
    }
    try { pollGamepads(); } catch (_) {}
  }
  // A lost GPU context blanks canvases (Chrome drops them for background/occluded tabs, display sleep,
  // GPU resets). The main canvas is redrawn every frame, but the pre-rendered walls/floors layer is
  // drawn once, so it came back empty and the map stayed black until a refresh. Rebuild on restore,
  // and every 3 s (and when the tab is shown again) check a wall pixel of the layer: transparent = lost.
  mapCanvas.addEventListener('contextrestored', () => computeLayout());
  function checkStaticLayer() {
    if (!staticLayer || !mapData || document.hidden) return;
    try {
      const g = staticLayer.getContext('2d');
      if (g.isContextLost && g.isContextLost()) return; // wait for contextrestored
      if (g.getImageData(0, 0, 1, 1).data[3] === 0) {
        console.warn('TV: map layer was lost, rebuilding');
        buildStaticLayer();
      }
    } catch (_) {}
  }
  setInterval(checkStaticLayer, 3000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkStaticLayer(); } });

  // "Reconnecting…" over the map instead of a frozen or blank screen
  const reconnectNote = document.getElementById('tvReconnect');
  function setReconnecting(on) { reconnectNote.classList.toggle('hidden', !on); }

  function connectTv() {
    clearTimeout(tvReconnectTimer);
    if (transport) transport.close();
    const t = S.createTransport({
      role: 'tv',
      debug: DEBUG_MODE,
      onMessage(msg) {
        if (t !== transport) return;
        tvLastMsgAt = Date.now();
        tvAttempt = 0;
        setReconnecting(false);
        if (msg.type === 'map') {
          if (mapData && mapData.mapVersion && msg.mapVersion === mapData.mapVersion) return;
          mapData = msg;
          smooth.clear();
          computeLayout();
        } else if (msg.type === 'state') {
          latestState = msg;
          updateHud(msg);
          if (msg.sfx && msg.sfx.length) for (const cue of msg.sfx) playSfx(cue);
          if (msg.sfx && msg.sfx.includes('crate_spawn')) popCrateBadge();
        } else if (msg.type === 'leaderboard') {
          leaderboard = { ...msg, version: (leaderboard ? leaderboard.version : 0) + 1 };
          renderLobbyBoard();
          if (latestState) renderEndBoard(latestState);
        } else if (msg.type === 'debugResult' && DEBUG_MODE) {
          window.__lastDebugResult = msg;
        }
      },
      onClose() {
        if (t !== transport) return;
        setReconnecting(true);
        scheduleTvReconnect();
      },
    });
    transport = t;
    tvLastMsgAt = Date.now();
  }
  // Reconnect with backoff (0.5 s → 8 s); reset once the server talks again
  let tvAttempt = 0;
  let tvReconnectTimer = null;
  function scheduleTvReconnect() {
    clearTimeout(tvReconnectTimer);
    const delay = Math.min(8000, 500 * 2 ** Math.min(tvAttempt, 4));
    tvAttempt++;
    tvReconnectTimer = setTimeout(connectTv, delay);
  }
  // Watchdog: the server sends state 20x a second; 6 s of silence = a dead connection, reconnect.
  let tvLastMsgAt = Date.now();
  setInterval(() => {
    // 6 s of silence while "open" = a half-open socket; 20 s with nothing at all = a stuck attempt.
    const silent = Date.now() - tvLastMsgAt;
    if ((silent > 6000 && transport && transport.isOpen()) || silent > 20000) { setReconnecting(true); tvLastMsgAt = Date.now(); connectTv(); }
  }, 2000);

  // ---------- Local controllers on the TV computer ----------
  // Each local controller (gamepad, keyboard) joins as its own player slot.
  function createLocalPlayer() {
    const entry = { transport: null, joined: false, seq: 0, dx: 0, dy: 0 };
    entry.transport = S.createTransport({
      role: 'player',
      onOpen() { entry.transport.send({ type: 'join' }); },
      onMessage(m) {
        if (m.type === 'kicked') { entry.joined = false; entry.transport.send({ type: 'join' }); return; }
        if (m.type === 'joined') {
          entry.joined = true;
          if (entry.dx || entry.dy) entry.transport.send({ type: 'input', dx: entry.dx, dy: entry.dy, seq: ++entry.seq });
        }
      },
      onClose() { entry.joined = false; entry.closed = true; },
    });
    entry.setVec = (dx, dy) => {
      const len = Math.hypot(dx, dy);
      const nx = len >= 0.15 ? +(dx / len).toFixed(3) : 0;
      const ny = len >= 0.15 ? +(dy / len).toFixed(3) : 0;
      if (nx === entry.dx && ny === entry.dy) return;
      if (nx && ny && Math.hypot(nx - entry.dx, ny - entry.dy) < 0.05) return;
      entry.dx = nx;
      entry.dy = ny;
      if (entry.joined && entry.transport.isOpen()) {
        entry.transport.send({ type: 'input', dx: nx, dy: ny, seq: ++entry.seq });
      }
    };
    entry.action = (type, extra) => {
      if (entry.joined && entry.transport.isOpen()) entry.transport.send({ type, ...(extra || {}) });
    };
    return entry;
  }

  // Keyboard (testing): arrows / WASD (8-way diagonals!), Space/J = attack, B/K = bow, Q = drop, 1/H = medkit, 2 = speed, 3 = strength
  const KEY_VECS = {
    ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
    ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  };
  let keyboardPlayer = null;
  const heldKeySet = new Set();
  function syncKeyboardDir() {
    let dx = 0, dy = 0;
    for (const code of heldKeySet) {
      const v = KEY_VECS[code];
      if (v) { dx += v[0]; dy += v[1]; }
    }
    if (keyboardPlayer) keyboardPlayer.setVec(dx, dy);
  }
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (resetDialog.open) return;
    const isGameKey = KEY_VECS[e.code] || ['Space', 'KeyJ', 'KeyB', 'KeyK', 'KeyQ', 'Digit1', 'Digit2', 'Digit3', 'KeyH'].includes(e.code);
    if (!isGameKey) return;
    e.preventDefault();
    if (!keyboardPlayer || keyboardPlayer.closed) keyboardPlayer = createLocalPlayer();
    if (e.repeat) return;
    if (KEY_VECS[e.code]) {
      heldKeySet.add(e.code);
      syncKeyboardDir();
    } else if (e.code === 'Space' || e.code === 'KeyJ') keyboardPlayer.action('attack');
    else if (e.code === 'KeyB' || e.code === 'KeyK') keyboardPlayer.action('bow');
    else if (e.code === 'KeyQ') keyboardPlayer.action('drop');
    else if (e.code === 'Digit1' || e.code === 'KeyH') keyboardPlayer.action('useItem', { item: 'medkit' });
    else if (e.code === 'Digit2') keyboardPlayer.action('useItem', { item: 'speed' });
    else if (e.code === 'Digit3') keyboardPlayer.action('useItem', { item: 'strength' });
  });
  window.addEventListener('keyup', (e) => {
    if (heldKeySet.delete(e.code)) syncKeyboardDir();
  });
  window.addEventListener('blur', () => {
    heldKeySet.clear();
    syncKeyboardDir();
  });

  // Gamepads: smooth 360° analog left stick (0.20 dead zone) or 8-way D-pad
  const gamepadClients = new Map();
  function pollGamepads() {
    if (!navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    if (!pads) return;
    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (!gp) continue;
      let entry = gamepadClients.get(gp.index);
      if (!entry || entry.closed) {
        if (gp.buttons.some((b) => b && b.pressed)) {
          entry = createLocalPlayer();
          entry.prevButtons = [];
          gamepadClients.set(gp.index, entry);
        }
        continue;
      }
      const pressed = (n) => Boolean(gp.buttons[n] && gp.buttons[n].pressed);
      let dx = (pressed(15) ? 1 : 0) - (pressed(14) ? 1 : 0);
      let dy = (pressed(13) ? 1 : 0) - (pressed(12) ? 1 : 0);
      if (dx === 0 && dy === 0) {
        const ax = gp.axes[0] || 0;
        const ay = gp.axes[1] || 0;
        if (Math.hypot(ax, ay) >= 0.2) { dx = ax; dy = ay; }
      }
      entry.setVec(dx, dy);
      const justPressed = (n) => pressed(n) && !entry.prevButtons[n];
      if (justPressed(0) || justPressed(2)) entry.action('attack');
      if (justPressed(1) || justPressed(5)) entry.action('bow');
      if (justPressed(3) || justPressed(4)) entry.action('drop');
      if (justPressed(6)) entry.action('useItem', { item: 'medkit' });
      if (justPressed(7)) entry.action('useItem', { item: 'strength' });
      entry.prevButtons = gp.buttons.map((b) => Boolean(b && b.pressed));
    }
  }

  // Debug hook exposed ONLY when ?debug=1 is in the URL
  if (DEBUG_MODE) {
    window.__GAME_DEBUG__ = {
      getState: () => latestState,
      getMap: () => mapData,
      getLayout: () => {
        const r = mapCanvas.getBoundingClientRect();
        return { ...layout, canvasRect: { x: r.x, y: r.y, w: r.width, h: r.height }, hudRect: hudEl.getBoundingClientRect().toJSON(), qrBox: cornerQr.getBoundingClientRect().toJSON() };
      },
      getLeaderboard: () => leaderboard,
      setLobbyTab: (k) => { lobbyTab = k; lobbyTabPinnedUntil = Date.now() + 60000; renderLobbyBoard(); },
      getTransportMode: () => (transport ? transport.getMode() : 'none'),
      // VQ4 tests: wipe the walls/floors layer like a lost GPU context does; break the next frames
      loseMapLayer: () => { const g = staticLayer.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, staticLayer.width, staticLayer.height); },
      breakFrames: (n = 3) => { const orig = renderMap; let left = n; renderMap = (dt) => { if (left-- > 0) throw new Error('injected bad frame'); renderMap = orig; return orig(dt); }; },
      isReconnecting: () => !reconnectNote.classList.contains('hidden'),
      getJoinUrl: () => joinUrl,
      getSpritesStatus: () => ({
        manifestLoaded: spriteManifestLoaded,
        sprites: Object.fromEntries([...spriteStore.entries()].map(([k, v]) => [k, { ready: v.ready, failed: v.failed, w: v.img.naturalWidth, h: v.img.naturalHeight }])),
      }),
      send: (cmd) => {
        if (transport && transport.isOpen()) transport.send({ type: 'debug', ...cmd });
      },
    };
  }

  connectTv();
  requestAnimationFrame(renderFrame);
})();
