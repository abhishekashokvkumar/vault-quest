(function () {
  'use strict';

  const S = window.VaultShared;
  const TIER_META = S.TIER_META;
  const TOKEN_KEY = 'lanVaultToken';
  const SQRT1_2 = Math.SQRT1_2;

  // DOM refs
  const statusScreen = document.getElementById('statusScreen');
  const statusTitle = document.getElementById('statusTitle');
  const statusMsg = document.getElementById('statusMsg');
  const statusActions = document.getElementById('statusActions');
  const retryJoinBtn = document.getElementById('retryJoinBtn');

  const controllerApp = document.getElementById('controllerApp');
  const playerNumberBig = document.getElementById('playerNumberBig');
  const playerColorLabel = document.getElementById('playerColorLabel');
  const hpText = document.getElementById('hpText');
  const revivesText = document.getElementById('revivesText');
  const hpMeterFill = document.getElementById('hpMeterFill');
  const toastStrip = document.getElementById('toastStrip');
  const leaveBtn = document.getElementById('leaveBtn');

  const dungeonKeysStrip = document.getElementById('dungeonKeysStrip');
  const mazeStrip = document.getElementById('mazeStrip');
  const goldDefenceStrip = document.getElementById('goldDefenceStrip');
  const mkBoss = document.getElementById('mkBoss');
  const mkIron = document.getElementById('mkIron');
  const mkDiamond = document.getElementById('mkDiamond');
  const mkBossVal = document.getElementById('mkBossVal');
  const mkIronVal = document.getElementById('mkIronVal');
  const mkDiamondVal = document.getElementById('mkDiamondVal');
  const mkGold = document.getElementById('mkGold');
  const mkGoldVal = document.getElementById('mkGoldVal');
  const mkBanditsVal = document.getElementById('mkBanditsVal');

  const phonePortalBanner = document.getElementById('phonePortalBanner');
  const phonePortalText = document.getElementById('phonePortalText');
  const phonePortalBar = document.getElementById('phonePortalBar');

  const gearSword = document.getElementById('gearSword');
  const gearArmour = document.getElementById('gearArmour');
  const gearBow = document.getElementById('gearBow');

  // VQ5 consumables
  const useMedkitBtn = document.getElementById('useMedkitBtn');
  const medkitSub = document.getElementById('medkitSub');
  const medkitCount = document.getElementById('medkitCount');
  const useSpeedBtn = document.getElementById('useSpeedBtn');
  const speedSub = document.getElementById('speedSub');
  const speedCount = document.getElementById('speedCount');
  const speedBar = document.getElementById('speedBar');
  const useStrengthBtn = document.getElementById('useStrengthBtn');
  const strengthSub = document.getElementById('strengthSub');
  const strengthCount = document.getElementById('strengthCount');
  const strengthBar = document.getElementById('strengthBar');

  const dpad = document.getElementById('dpad');
  const joyBase = document.getElementById('joyBase');
  const joyKnob = document.getElementById('joyKnob');
  const padToggle = document.getElementById('padToggle');
  const armourToast = document.getElementById('armourToast');
  const PAD_MODE_KEY = 'lanVaultPadMode';
  const attackBtn = document.getElementById('attackBtn');
  const attackBtnSub = document.getElementById('attackBtnSub');
  const bowBtn = document.getElementById('bowBtn');
  const bowBtnSub = document.getElementById('bowBtnSub');
  const dropBtn = document.getElementById('dropBtn');
  const dropBtnSub = document.getElementById('dropBtnSub');

  const phoneEndBanner = document.getElementById('phoneEndBanner');
  const phoneEndTitle = document.getElementById('phoneEndTitle');
  const phoneEndSub = document.getElementById('phoneEndSub');
  const phoneEndRecord = document.getElementById('phoneEndRecord');
  const phoneEndLbBtn = document.getElementById('phoneEndLbBtn');
  const lbBtn = document.getElementById('lbBtn');
  const lbDialog = document.getElementById('lbDialog');
  const lbTabs = document.getElementById('lbTabs');
  const lbList = document.getElementById('lbList');

  // Inject crisp SVG icons
  document.getElementById('heartIconWrap').innerHTML = S.svgHeart('#fb7185', 16);
  document.getElementById('reviveIconWrap').innerHTML = S.svgRevive('#34d399', 16);
  document.querySelector('[data-k="boss"]').innerHTML = S.svgKey('#fbbf24', 15);
  document.querySelector('[data-k="iron"]').innerHTML = S.svgKey('#cbd5e1', 15);
  document.querySelector('[data-k="diamond"]').innerHTML = S.svgKey('#38bdf8', 15);
  document.getElementById('mkGoldIcon').innerHTML = S.svgGold('#fbbf24', 15);
  document.getElementById('mkBanditIcon').innerHTML = S.svgBandit('#fb7185', 15);
  document.getElementById('medkitIcon').innerHTML = S.svgMedkit('#22c55e', 20);
  document.getElementById('speedIcon').innerHTML = S.svgSpeed('#38bdf8', 20);
  document.getElementById('strengthIcon').innerHTML = S.svgStrength('#f97316', 20);
  document.getElementById('attackBtnIcon').innerHTML = S.svgSword('#ffffff', 28);
  document.getElementById('bowBtnIcon').innerHTML = S.svgBow('#ffffff', 22);
  document.getElementById('dropBtnIcon').innerHTML = S.svgDrop('#ffffff', 22);

  let transport = null;
  let joined = false;
  let lastMoveDx = 0;
  let lastMoveDy = 0;
  let moveSeq = 0;
  let activeToastTs = 0;
  let lastArmour = null;
  let armourToastTimer = null;
  let hasUserGestured = false;

  window.addEventListener('pointerdown', () => { hasUserGestured = true; }, { passive: true });

  function vibrate(ms) {
    if (!hasUserGestured) return;
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) {}
  }

  function showStatus(title, msg, showButtons, { retryLabel = 'TRY AGAIN' } = {}) {
    statusScreen.classList.remove('hidden');
    controllerApp.classList.add('hidden');
    statusTitle.textContent = title;
    statusMsg.textContent = msg;
    retryJoinBtn.textContent = retryLabel;
    statusActions.classList.toggle('hidden', !showButtons);
  }

  function getSavedToken() {
    try { return sessionStorage.getItem(TOKEN_KEY); } catch (_) { return null; }
  }
  function saveToken(token) {
    try { sessionStorage.setItem(TOKEN_KEY, token); } catch (_) {}
  }
  function clearToken() {
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (_) {}
  }
  try { localStorage.removeItem(TOKEN_KEY); } catch (_) {}

  // ---------- Connection manager (VQ2) ----------
  const PING_MS = 3000;
  const SILENCE_MS = 9000;
  const FULL_RETRY_MS = 5000;
  let attempt = 0;
  let reconnectTimer = null;
  let lastMsgAt = 0;
  let parked = false;
  let fullRetryTimer = null;

  function clearTimers() {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    clearTimeout(fullRetryTimer);
    fullRetryTimer = null;
  }

  function scheduleReconnect() {
    if (parked) return;
    clearTimeout(reconnectTimer);
    const delay = Math.min(8000, 500 * 2 ** Math.min(attempt, 4)) * (0.8 + Math.random() * 0.4);
    attempt++;
    const secs = Math.max(1, Math.round(delay / 1000));
    if (joined || attempt > 1) {
      showStatus('RECONNECTING…', `Lost the connection to the TV host. Trying again in ${secs} s (attempt ${attempt})…`, true, { retryLabel: 'RETRY NOW' });
    }
    joined = false;
    reconnectTimer = setTimeout(connect, delay);
  }

  function sendJoin() {
    if (transport && transport.isOpen()) transport.send({ type: 'join', token: getSavedToken() });
  }

  function connect() {
    clearTimers();
    parked = false;
    if (!joined) showStatus(attempt ? 'RECONNECTING…' : 'JOINING GAME…', 'Connecting to the TV host…', attempt > 0, { retryLabel: 'RETRY NOW' });
    if (transport) transport.close();
    joined = false;
    lastMsgAt = Date.now();

    const t = S.createTransport({
      role: 'player',
      onOpen() {
        if (t !== transport) return;
        lastMsgAt = Date.now();
        sendJoin();
      },
      onMessage(msg) {
        if (t !== transport) return;
        lastMsgAt = Date.now();
        if (msg.type === 'pong') return;

        if (msg.type === 'full') {
          joined = false;
          attempt = 0;
          const max = msg.maxPlayers || S.MAX_PLAYERS;
          showStatus(`GAME FULL (${max}/${max})`, `All ${max} player slots are taken. You're connected: you'll join automatically as soon as a slot opens (checking every few seconds), or watch on the TV.`, true);
          clearTimeout(fullRetryTimer);
          fullRetryTimer = setTimeout(sendJoin, FULL_RETRY_MS);
          return;
        }

        if (msg.type === 'joined') {
          joined = true;
          attempt = 0;
          clearTimers();
          saveToken(msg.token);
          document.documentElement.style.setProperty('--player-accent', msg.accent || '#3b82f6');
          playerNumberBig.textContent = msg.name;
          lastMoveDx = 0;
          lastMoveDy = 0;
          lastArmour = null;
          statusScreen.classList.add('hidden');
          controllerApp.classList.remove('hidden');
          vibrate(25);
          return;
        }

        if (msg.type === 'kicked') {
          joined = false;
          clearToken();
          showStatus('NEW GAME', 'The TV started a fresh game. Joining again…', false);
          sendJoin();
          return;
        }

        if (msg.type === 'replaced') {
          joined = false;
          parked = true;
          clearToken();
          showStatus('OPENED ELSEWHERE', 'This player is now controlled from another tab or phone.', true, { retryLabel: 'JOIN AS A NEW PLAYER' });
          return;
        }

        if (msg.type === 'left') {
          joined = false;
          parked = true;
          clearToken();
          showStatus('LEFT GAME', 'Your player slot is now free for someone else.', true, { retryLabel: 'JOIN AGAIN' });
          return;
        }

        if (msg.type === 'hud') {
          renderHud(msg);
        } else if (msg.type === 'leaderboard') {
          leaderboard = msg;
          renderLeaderboard();
        }
      },
      onClose() {
        if (t !== transport) return;
        transport = null;
        scheduleReconnect();
      },
    });
    transport = t;
  }

  setInterval(() => {
    if (!transport || parked) return;
    if (transport.isOpen()) transport.send({ type: 'ping', t: Date.now() });
    if (Date.now() - lastMsgAt > SILENCE_MS) {
      const old = transport;
      transport = null;
      old.close();
      scheduleReconnect();
    }
  }, PING_MS);

  function wakeUp() {
    if (document.hidden || parked) return;
    const healthy = transport && transport.isOpen() && Date.now() - lastMsgAt < 4000;
    if (healthy) {
      if (!joined) sendJoin();
      return;
    }
    attempt = 0;
    connect();
  }
  document.addEventListener('visibilitychange', wakeUp);
  window.addEventListener('online', wakeUp);
  window.addEventListener('pageshow', (e) => { if (e.persisted) wakeUp(); });

  retryJoinBtn.addEventListener('click', () => {
    if (parked) clearToken();
    parked = false;
    if (transport && transport.isOpen()) {
      sendJoin();
    } else {
      attempt = 0;
      connect();
    }
  });

  leaveBtn.addEventListener('click', () => {
    if (transport && transport.isOpen()) {
      transport.send({ type: 'leave' });
    }
  });

  function sendJson(obj) {
    if (transport && transport.isOpen() && joined) {
      transport.send(obj);
    }
  }

  // VQ7: Continuous / 8-way vector movement. Sends only when vector meaningfully changes.
  function setMoveVector(dx, dy) {
    const len = Math.hypot(dx, dy);
    let nx = 0, ny = 0;
    if (len >= 0.15) {
      nx = +(dx / len).toFixed(3);
      ny = +(dy / len).toFixed(3);
    }
    const wasStopped = lastMoveDx === 0 && lastMoveDy === 0;
    const nowStopped = nx === 0 && ny === 0;
    if (nowStopped && wasStopped) return;
    if (!nowStopped && !wasStopped && Math.hypot(nx - lastMoveDx, ny - lastMoveDy) < 0.06) return;

    lastMoveDx = nx;
    lastMoveDy = ny;
    if (!nowStopped && wasStopped) vibrate(8);
    sendJson({ type: 'input', dx: nx, dy: ny, seq: ++moveSeq });
    highlightVector(nx, ny);
  }

  function highlightVector(dx, dy) {
    const up = dy < -0.35;
    const down = dy > 0.35;
    const left = dx < -0.35;
    const right = dx > 0.35;
    for (const el of document.querySelectorAll('[data-dir]')) {
      const d = el.dataset.dir;
      el.classList.toggle('active',
        (d === 'up' && up) || (d === 'down' && down) || (d === 'left' && left) || (d === 'right' && right)
      );
    }
    for (const el of document.querySelectorAll('[data-diag]')) {
      const d = el.dataset.diag;
      el.classList.toggle('active',
        (d === 'up-left' && up && left) ||
        (d === 'up-right' && up && right) ||
        (d === 'down-left' && down && left) ||
        (d === 'down-right' && down && right)
      );
    }
  }

  // ---------- Fastest wins (TOP TIMES sheet) ----------
  let leaderboard = null;
  let lbTab = null;
  let lastStatus = null;

  function currentLbTab() {
    if (lbTab) return lbTab;
    const run = leaderboard && leaderboard.lastRun;
    return run ? String(run.players) : 'all';
  }

  function renderLeaderboard() {
    const tab = currentLbTab();
    lbTabs.innerHTML = S.leaderboardTabsHtml(tab, 'lbTab', { short: true });
    lbList.setAttribute('aria-labelledby', `lbTab-${tab}`);
    const run = leaderboard && leaderboard.lastRun;
    lbList.innerHTML = leaderboard
      ? S.leaderboardRowsHtml(leaderboard, tab, { highlightId: run ? run.entryId : null })
      : '<li class="lb-empty">Loading…</li>';
    const record = Boolean(run && run.record && lastStatus === 'won');
    phoneEndRecord.classList.toggle('hidden', !record);
    if (record) phoneEndRecord.textContent = `NEW RECORD! ${S.formatRunTime(run.timeMs)} · #1 with ${run.players === 1 ? '1 player' : `${run.players} players`}`;
  }

  function openLeaderboard() {
    renderLeaderboard();
    if (!lbDialog.open) lbDialog.showModal();
    fetch('api/leaderboard', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => { leaderboard = data; renderLeaderboard(); })
      .catch(() => {});
  }
  lbBtn.addEventListener('click', openLeaderboard);
  phoneEndLbBtn.addEventListener('click', openLeaderboard);
  S.bindTablist(lbTabs, (key) => { lbTab = key; renderLeaderboard(); });
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    lbDialog.addEventListener('click', (event) => {
      if (event.target !== lbDialog) return;
      const r = lbDialog.getBoundingClientRect();
      const inside = r.top <= event.clientY && event.clientY <= r.bottom && r.left <= event.clientX && event.clientX <= r.right;
      if (!inside) lbDialog.close();
    });
  }

  function showArmourToast(text) {
    armourToast.textContent = text;
    armourToast.classList.remove('hidden');
    clearTimeout(armourToastTimer);
    armourToastTimer = setTimeout(() => armourToast.classList.add('hidden'), 2200);
  }

  function renderHud(hud) {
    const armourMeta = TIER_META[hud.armour] || TIER_META.wooden;
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--player-color', armourMeta.color);
    rootStyle.setProperty('--player-outline', armourMeta.outline || '#ffffff');
    if (hud.accent) rootStyle.setProperty('--player-accent', hud.accent);
    playerColorLabel.textContent = `${armourMeta.label.toUpperCase()} ARMOUR`;
    if (lastArmour && hud.armour !== lastArmour) {
      const up = TIER_META[hud.armour].rank > TIER_META[lastArmour].rank;
      showArmourToast(up ? `Armour upgraded: ${armourMeta.label}` : `Armour: ${armourMeta.label}`);
    }
    lastArmour = hud.armour;
    hpText.textContent = `${hud.hp} / ${hud.maxHp}`;
    revivesText.textContent = String(hud.revivesLeft);
    hpMeterFill.style.width = `${Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100))}%`;

    // Stage 1 keys vs Stage 2 Gold Defence pills
    const inGold = hud.stage === 'gold_defence' && hud.goldDefence;
    const maze = hud.laserMaze;
    dungeonKeysStrip.classList.toggle('hidden', Boolean(inGold || maze));
    mazeStrip.classList.toggle('hidden', !maze);
    goldDefenceStrip.classList.toggle('hidden', !inGold);
    if (inGold) {
      mkGoldVal.textContent = `GOLD ${hud.goldDefence.goldPct}%`;
      mkGold.classList.toggle('danger', hud.goldDefence.banditsStealing > 0);
      mkBanditsVal.textContent = `${hud.goldDefence.banditsAlive}/${hud.goldDefence.banditsTotal}`;
    } else if (maze) {
      const html = maze.lasers.map((l) => `<div class="mini-key ${l.on ? 'laser-on' : 'done'}${l.current ? ' now' : ''}">${S.svgLaser(l.on ? '#f43f5e' : '#1f2937', 15)}<strong>${l.on ? 'ON' : 'OFF'}</strong></div>`).join('')
        + `<div class="mini-key${maze.bossPhase ? ' now' : ''}"><strong>BOSS ${maze.bossesBeaten}/${maze.bossTotal}</strong></div>`;
      if (mazeStrip._lastHtml !== html) mazeStrip.innerHTML = mazeStrip._lastHtml = html;
    } else {
      mkBossVal.textContent = `${hud.teamKeys.boss}/3`;
      mkIronVal.textContent = `${hud.teamKeys.iron}/3`;
      mkDiamondVal.textContent = `${hud.teamKeys.diamond}/1`;
      mkBoss.classList.toggle('done', hud.lockOpen || hud.teamKeys.boss >= 3);
      mkIron.classList.toggle('done', hud.ironFenceOpen || hud.teamKeys.iron >= 3);
      mkDiamond.classList.toggle('done', hud.vaultOpen || hud.teamKeys.diamond >= 1);
    }

    // VQ6: Portal 5s countdown banner
    const portalActive = Boolean(hud.portal && hud.portal.countdown !== null && hud.status === 'playing');
    phonePortalBanner.classList.toggle('hidden', !portalActive);
    if (portalActive) {
      phonePortalText.textContent = `PORTAL ACTIVATED — GOLD DEFENCE IN ${hud.portal.countdownSec}s!`;
      const pct = Math.max(0, Math.min(100, (hud.portal.countdown / (hud.portal.duration || 5)) * 100));
      phonePortalBar.style.width = `${pct}%`;
    } else if (hud.thanks && hud.thanks.countdownSec <= 3 && hud.status === 'playing') {
      phonePortalBanner.classList.remove('hidden');
      phonePortalText.textContent = `ON TO THE LASER MAZE IN ${hud.thanks.countdownSec}s!`;
      phonePortalBar.style.width = `${Math.min(100, (hud.thanks.countdown / 3) * 100)}%`;
    }

    // Gear cards
    const sw = hud.equipped.sword;
    const ar = hud.equipped.armour;
    const bw = hud.equipped.bow;

    const swMeta = sw ? TIER_META[sw] : null;
    const arMeta = ar ? TIER_META[ar] : null;
    const bwMeta = bw ? TIER_META[bw] : null;
    const strMult = (hud.buffs && hud.buffs.strengthSec > 0) ? 1.5 : 1;

    gearSword.querySelector('.g-icon').innerHTML = S.svgSword(swMeta ? swMeta.color : '#64748b', 20);
    const swDmg = +((swMeta ? swMeta.swordDmg : 0.5) * strMult).toFixed(2);
    gearSword.querySelector('.g-val').textContent = swMeta ? `${swMeta.label} · ${swDmg}` : `Fist · ${swDmg}`;
    gearSword.style.borderColor = swMeta ? swMeta.color : '';

    gearArmour.querySelector('.g-icon').innerHTML = S.svgArmour(arMeta ? arMeta.color : '#64748b', 20);
    gearArmour.querySelector('.g-val').textContent = arMeta ? `${arMeta.label} -${arMeta.armourReduction}` : 'None';
    gearArmour.style.borderColor = arMeta ? arMeta.color : '';

    gearBow.querySelector('.g-icon').innerHTML = S.svgBow(bwMeta ? bwMeta.color : '#64748b', 20);
    const bwDmg = bwMeta ? +(bwMeta.bowDmg * strMult).toFixed(2) : 0;
    gearBow.querySelector('.g-val').textContent = bwMeta ? `${bwMeta.label} · ${bwDmg}` : 'None';
    gearBow.style.borderColor = bwMeta ? bwMeta.color : '';

    // VQ5: Consumables & active potion timers
    const cons = hud.consumables || { medkit: 0, speed: 0, strength: 0 };
    const buffs = hud.buffs || { speedSec: 0, strengthSec: 0 };

    medkitCount.textContent = String(cons.medkit || 0);
    useMedkitBtn.classList.toggle('empty', !(cons.medkit > 0));
    useMedkitBtn.classList.toggle('need-heal', cons.medkit > 0 && hud.hp < hud.maxHp);
    medkitSub.textContent = cons.medkit > 0 && hud.hp < hud.maxHp ? '+5 ♥ TAP!' : '+5 ♥ HEAL';

    speedCount.textContent = String(cons.speed || 0);
    useSpeedBtn.classList.toggle('empty', !(cons.speed > 0) && !(buffs.speedSec > 0));
    useSpeedBtn.classList.toggle('active-buff', buffs.speedSec > 0);
    speedSub.textContent = buffs.speedSec > 0 ? `ACTIVE ${buffs.speedSec}s` : '1.5× · 30s';
    speedBar.style.width = buffs.speedSec > 0 ? `${Math.min(100, (buffs.speedSec / 30) * 100)}%` : '0%';

    strengthCount.textContent = String(cons.strength || 0);
    useStrengthBtn.classList.toggle('empty', !(cons.strength > 0) && !(buffs.strengthSec > 0));
    useStrengthBtn.classList.toggle('active-buff', buffs.strengthSec > 0);
    strengthSub.textContent = buffs.strengthSec > 0 ? `ACTIVE ${buffs.strengthSec}s` : '1.5× · 30s';
    strengthBar.style.width = buffs.strengthSec > 0 ? `${Math.min(100, (buffs.strengthSec / 30) * 100)}%` : '0%';

    // Action button labels
    attackBtnSub.textContent = swMeta ? `${swMeta.label.toUpperCase()} · ${swDmg} DMG` : `${swDmg} DMG`;
    bowBtn.classList.toggle('disabled', !bwMeta);
    bowBtnSub.textContent = bwMeta ? `AUTO-AIM · ${bwDmg} DMG` : 'NO BOW';
    const extrasCount = (hud.extras || []).length;
    dropBtnSub.textContent = extrasCount === 1 ? '1 EXTRA' : `${extrasCount} EXTRAS`;

    // Toast vs objective
    if (hud.toast && hud.toast.ts && Date.now() - hud.toast.ts < 3200) {
      if (hud.toast.ts !== activeToastTs) {
        activeToastTs = hud.toast.ts;
        vibrate(18);
      }
      toastStrip.textContent = hud.toast.text;
    } else {
      toastStrip.textContent = hud.objective;
    }

    // End game banner
    if (hud.status !== lastStatus) {
      lastStatus = hud.status;
      if (hud.status !== 'won') lbTab = null;
      renderLeaderboard();
    }
    if (hud.status === 'won' || hud.status === 'lost') {
      phoneEndBanner.classList.remove('hidden');
      if (hud.status === 'won') {
        phoneEndTitle.textContent = 'VICTORY!';
        phoneEndSub.textContent = 'All three bosses are beaten!';
      } else if (hud.lossReason === 'gold_stolen') {
        phoneEndTitle.textContent = 'GOLD STOLEN!';
        phoneEndSub.textContent = 'Bandits carried off the gold — press Reset on TV';
      } else {
        phoneEndTitle.textContent = 'GAME OVER';
        phoneEndSub.textContent = 'All heroes are down — press Reset on TV';
      }
    } else {
      phoneEndBanner.classList.add('hidden');
    }
  }

  // ========================================================
  // VQ7 Movement: 8-way D-pad (default) or 360° analog joystick
  // ========================================================

  // 8-way D-pad: supports both single-thumb 8-sector slide (45° wedges) AND multi-touch
  // pressing two cardinal arrows simultaneously!
  const dpadPointers = new Map(); // pointerId -> { dx, dy }
  const SECTOR_VECTORS = [
    [1, 0],           // E  (0°)
    [SQRT1_2, SQRT1_2],   // SE (45°)
    [0, 1],           // S  (90°)
    [-SQRT1_2, SQRT1_2],  // SW (135°)
    [-1, 0],          // W  (180°)
    [-SQRT1_2, -SQRT1_2], // NW (-135°)
    [0, -1],          // N  (-90°)
    [SQRT1_2, -SQRT1_2],  // NE (-45°)
  ];

  function sectorFromPoint(clientX, clientY) {
    const r = dpad.getBoundingClientRect();
    const dx = clientX - (r.left + r.width / 2);
    const dy = clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < r.width * 0.1) return null;
    const ang = Math.atan2(dy, dx); // -PI..PI
    const idx = Math.round(ang / (Math.PI / 4));
    const wrapped = ((idx % 8) + 8) % 8;
    return SECTOR_VECTORS[wrapped];
  }

  function flushDpad() {
    if (dpadPointers.size === 0) {
      setMoveVector(0, 0);
      return;
    }
    let sx = 0, sy = 0;
    for (const v of dpadPointers.values()) {
      sx += v[0];
      sy += v[1];
    }
    setMoveVector(sx, sy);
  }

  dpad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { dpad.setPointerCapture(e.pointerId); } catch (_) {}
    const v = sectorFromPoint(e.clientX, e.clientY);
    if (v) {
      dpadPointers.set(e.pointerId, v);
      flushDpad();
    }
  });
  dpad.addEventListener('pointermove', (e) => {
    if (!dpadPointers.has(e.pointerId)) return;
    e.preventDefault();
    const v = sectorFromPoint(e.clientX, e.clientY);
    if (v) {
      dpadPointers.set(e.pointerId, v);
      flushDpad();
    }
  });
  const endDpad = (e) => {
    if (!dpadPointers.has(e.pointerId)) return;
    dpadPointers.delete(e.pointerId);
    flushDpad();
  };
  dpad.addEventListener('pointerup', endDpad);
  dpad.addEventListener('pointercancel', endDpad);
  dpad.addEventListener('lostpointercapture', endDpad);

  // Smooth 360° analog Joystick (radial dead zone = 0.20, no 4-way snapping, no drift)
  const JOY_DEAD = 0.20;
  let joyPointerId = null;

  function updateJoystickFromPoint(clientX, clientY) {
    const rect = joyBase.getBoundingClientRect();
    const maxR = rect.width * 0.36;
    let dx = clientX - (rect.left + rect.width / 2);
    let dy = clientY - (rect.top + rect.height / 2);
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    const nx = dx / maxR;
    const ny = dy / maxR;
    if (Math.hypot(nx, ny) < JOY_DEAD) {
      setMoveVector(0, 0);
    } else {
      setMoveVector(nx, ny);
    }
  }

  function resetJoystick() {
    joyPointerId = null;
    joyKnob.style.transform = 'translate(-50%, -50%)';
    setMoveVector(0, 0);
  }

  joyBase.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (joyPointerId !== null) return;
    joyPointerId = e.pointerId;
    try { joyBase.setPointerCapture(e.pointerId); } catch (_) {}
    updateJoystickFromPoint(e.clientX, e.clientY);
  });
  joyBase.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joyPointerId) return;
    e.preventDefault();
    updateJoystickFromPoint(e.clientX, e.clientY);
  });
  const endJoy = (e) => { if (e.pointerId === joyPointerId) resetJoystick(); };
  joyBase.addEventListener('pointerup', endJoy);
  joyBase.addEventListener('pointercancel', endJoy);
  joyBase.addEventListener('lostpointercapture', endJoy);

  function applyPadMode(mode) {
    const joy = mode === 'joystick';
    dpad.classList.toggle('hidden', joy);
    joyBase.classList.toggle('hidden', !joy);
    padToggle.textContent = joy ? 'Use 8-way pad' : 'Use joystick (360°)';
    try { localStorage.setItem(PAD_MODE_KEY, joy ? 'joystick' : 'dpad'); } catch (_) {}
    dpadPointers.clear();
    resetJoystick();
  }
  padToggle.addEventListener('click', () => {
    applyPadMode(joyBase.classList.contains('hidden') ? 'joystick' : 'dpad');
  });
  let savedPadMode = 'dpad';
  try { savedPadMode = localStorage.getItem(PAD_MODE_KEY) || 'dpad'; } catch (_) {}
  applyPadMode(savedPadMode);

  // Never keep walking when the page is hidden or loses focus
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { dpadPointers.clear(); setMoveVector(0, 0); }
  });
  window.addEventListener('blur', () => {
    dpadPointers.clear();
    heldKeySet.clear();
    setMoveVector(0, 0);
  });

  // Action buttons (pointerdown for zero-latency touch feel)
  function bindButton(btn, payload) {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      btn.classList.add('pressed');
      vibrate(14);
      sendJson(payload);
    });
    const clear = () => btn.classList.remove('pressed');
    btn.addEventListener('pointerup', clear);
    btn.addEventListener('pointercancel', clear);
    btn.addEventListener('pointerleave', clear);
  }

  bindButton(attackBtn, { type: 'attack' });
  bindButton(bowBtn, { type: 'bow' });
  bindButton(dropBtn, { type: 'drop' });
  bindButton(useMedkitBtn, { type: 'useItem', item: 'medkit' });
  bindButton(useSpeedBtn, { type: 'useItem', item: 'speed' });
  bindButton(useStrengthBtn, { type: 'useItem', item: 'strength' });

  // Prevent iOS Safari pinch/double-tap zoom
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });

  // Keyboard fallback for desktop/laptop testing (supports 8-way diagonals + consumable hotkeys)
  const KEY_VECS = {
    ArrowUp: [0, -1], KeyW: [0, -1],
    ArrowDown: [0, 1], KeyS: [0, 1],
    ArrowLeft: [-1, 0], KeyA: [-1, 0],
    ArrowRight: [1, 0], KeyD: [1, 0],
  };
  const heldKeySet = new Set();
  function syncKeyboardMove() {
    let dx = 0, dy = 0;
    for (const code of heldKeySet) {
      const v = KEY_VECS[code];
      if (v) { dx += v[0]; dy += v[1]; }
    }
    setMoveVector(dx, dy);
  }
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (KEY_VECS[e.code]) {
      e.preventDefault();
      heldKeySet.add(e.code);
      syncKeyboardMove();
    } else if (e.code === 'Space' || e.code === 'KeyJ') {
      e.preventDefault();
      sendJson({ type: 'attack' });
    } else if (e.code === 'KeyB' || e.code === 'KeyK') {
      sendJson({ type: 'bow' });
    } else if (e.code === 'KeyQ' || e.code === 'KeyG') {
      sendJson({ type: 'drop' });
    } else if (e.code === 'Digit1' || e.code === 'KeyH') {
      sendJson({ type: 'useItem', item: 'medkit' });
    } else if (e.code === 'Digit2') {
      sendJson({ type: 'useItem', item: 'speed' });
    } else if (e.code === 'Digit3') {
      sendJson({ type: 'useItem', item: 'strength' });
    }
  });
  window.addEventListener('keyup', (e) => {
    if (!heldKeySet.has(e.code)) return;
    heldKeySet.delete(e.code);
    syncKeyboardMove();
  });

  connect();
})();
