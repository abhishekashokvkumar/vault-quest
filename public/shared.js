// Shared constants & emoji-free vector icon helpers for TV & Phone UI
(function (root) {
  'use strict';

  const TILE = {
    FLOOR_MAZE: 0,
    WALL: 1,
    FLOOR_OPEN: 2,
    FLOOR_BATTLE: 3,
    LOCK_GATE: 4,
    IRON_FENCE: 5,
    VAULT: 6,
    START: 7,
    VOID_BLOCK: 8,
    FLOOR_ARENA: 9,
    GOLD_PILE: 10,
    FLOOR_LASER: 11,
    LEVER: 12,
    LASER: 32, // 32 = laser 1, 33 = laser 2, ...
  };

  // Keep in sync with lib/config.js (colour = armour colour of a player's token)
  const TIER_META = {
    wooden:    { rank: 1, label: 'Wooden',    color: '#9a6434', outline: '#f3e2c7', swordDmg: 1, bowDmg: 0.5, armourReduction: 0.5 },
    copper:    { rank: 2, label: 'Copper',    color: '#ea7a2e', outline: '#ffe4cc', swordDmg: 2, bowDmg: 1.0, armourReduction: 0.5 },
    iron:      { rank: 3, label: 'Iron',      color: '#b8c2cc', outline: '#ffffff', swordDmg: 3, bowDmg: 2.0, armourReduction: 1.0 },
    diamond:   { rank: 4, label: 'Diamond',   color: '#22d3ee', outline: '#ecfeff', swordDmg: 4, bowDmg: 3.0, armourReduction: 1.5 },
    netherite: { rank: 5, label: 'Netherite', color: '#2b2233', outline: '#d8c8f0', swordDmg: 5, bowDmg: 4.0, armourReduction: 2.0 },
  };

  // Crisp inline SVG strings (zero emoji) for HUD badges
  function svgSword(color = '#cbd5e1', size = 20) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M19.5 4.5L15 5.5L8.5 12L12 15.5L18.5 9L19.5 4.5Z" fill="${color}" stroke="#0b0e14" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M7 11L13 17" stroke="#f8fafc" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M8.5 15.5L5 19" stroke="#b47b44" stroke-width="2.6" stroke-linecap="round"/>
    </svg>`;
  }

  function svgArmour(color = '#cbd5e1', size = 20) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3L4.5 6V11.8C4.5 16.4 7.7 20.1 12 21.5C16.3 20.1 19.5 16.4 19.5 11.8V6L12 3Z" fill="${color}" stroke="#0b0e14" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M12 5.5V18.8" stroke="rgba(11,14,20,0.35)" stroke-width="1.6"/>
    </svg>`;
  }

  function svgBow(color = '#cbd5e1', size = 20) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 18C12 18 18 12 18 6" stroke="${color}" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M6 18L18 6" stroke="#94a3b8" stroke-width="1.4" stroke-dasharray="2 2"/>
      <path d="M7 7L17 17" stroke="#f8fafc" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M14 17H17V14" stroke="#f8fafc" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  function svgKey(color = '#fbbf24', size = 20) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="8" cy="12" r="4.2" stroke="${color}" stroke-width="2.5"/>
      <path d="M12.2 12H20.5M17 12V15.5M20 12V14.8" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>
    </svg>`;
  }

  function svgHeart(fill = '#f43f5e', size = 16) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 20.5C12 20.5 4 15.2 4 9.2C4 6.5 6.1 4.5 8.6 4.5C10.2 4.5 11.4 5.3 12 6.5C12.6 5.3 13.8 4.5 15.4 4.5C17.9 4.5 20 6.5 20 9.2C20 15.2 12 20.5 12 20.5Z" fill="${fill}" stroke="#0b0e14" stroke-width="1.2"/>
    </svg>`;
  }

  function svgRevive(color = '#34d399', size = 16) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 4L14.6 9.4L20.5 10.2L16.2 14.3L17.3 20.2L12 17.3L6.7 20.2L7.8 14.3L3.5 10.2L9.4 9.4L12 4Z" fill="${color}" stroke="#0b0e14" stroke-width="1.2" stroke-linejoin="round"/>
    </svg>`;
  }

  function svgDrop(color = '#e2e8f0', size = 20) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 4V15M12 15L7.5 10.5M12 15L16.5 10.5" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M5 19H19" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>
    </svg>`;
  }

  function svgMedkit(color = '#22c55e', size = 20) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="6" width="18" height="14" rx="3" fill="${color}" stroke="#0b0e14" stroke-width="1.5"/>
      <path d="M9 6V4.5C9 3.7 9.7 3 10.5 3H13.5C14.3 3 15 3.7 15 4.5V6" stroke="#dcfce7" stroke-width="1.8"/>
      <path d="M12 9.5V16.5M8.5 13H15.5" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>
    </svg>`;
  }

  function svgSpeed(color = '#38bdf8', size = 20) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M9.5 3H14.5M10.5 3V7.5L5.5 16.5C4.8 17.8 5.7 19.5 7.2 19.5H16.8C18.3 19.5 19.2 17.8 18.5 16.5L13.5 7.5V3" stroke="#e0f2fe" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M7.2 14.5L16.8 14.5L18.1 17C18.5 17.9 17.9 19 16.8 19H7.2C6.1 19 5.5 17.9 5.9 17L7.2 14.5Z" fill="${color}"/>
      <path d="M12.5 9.5L10.3 13.5H12.7L11.5 17" stroke="#fef08a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  function svgStrength(color = '#f97316', size = 20) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M9.5 3H14.5M10.5 3V7.5L5.5 16.5C4.8 17.8 5.7 19.5 7.2 19.5H16.8C18.3 19.5 19.2 17.8 18.5 16.5L13.5 7.5V3" stroke="#ffedd5" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M7.2 14L16.8 14L18.1 17C18.5 17.9 17.9 19 16.8 19H7.2C6.1 19 5.5 17.9 5.9 17L7.2 14Z" fill="${color}"/>
      <path d="M12 10L14.2 13.2L12 16.4L9.8 13.2L12 10Z" fill="#fde047"/>
    </svg>`;
  }

  function svgGold(color = '#fbbf24', size = 18) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 17L6.5 12H12.5L15 17H4Z" fill="${color}" stroke="#0b0e14" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M10 17L12.5 12H18.5L21 17H10Z" fill="#f59e0b" stroke="#0b0e14" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M7 12L9.5 7H15.5L18 12H7Z" fill="#fde047" stroke="#0b0e14" stroke-width="1.4" stroke-linejoin="round"/>
    </svg>`;
  }

  function svgBandit(color = '#fb7185', size = 18) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3C7.5 3 4.5 6.4 4.5 11.2V17L12 21L19.5 17V11.2C19.5 6.4 16.5 3 12 3Z" fill="#7f1d1d" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/>
      <rect x="6.5" y="10.5" width="11" height="4" rx="1.5" fill="#0b0e14"/>
      <circle cx="9.6" cy="12.5" r="1.2" fill="#fde047"/>
      <circle cx="14.4" cy="12.5" r="1.2" fill="#fde047"/>
    </svg>`;
  }

  function svgLaser(color = '#f43f5e', size = 18) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="1.5" y="7" width="5" height="10" rx="1.5" fill="#475569" stroke="#0b0e14" stroke-width="1.2"/>
      <rect x="17.5" y="7" width="5" height="10" rx="1.5" fill="#475569" stroke="#0b0e14" stroke-width="1.2"/>
      <path d="M7 12H17" stroke="${color}" stroke-width="3.4" stroke-linecap="round"/>
    </svg>`;
  }

  // Canvas drawing helpers for items & entities (emoji-free, sofa-readable)
  function drawItemIconCanvas(ctx, kind, color, cx, cy, r) {
    ctx.save();
    ctx.translate(cx, cy);
    if (kind === 'sword') {
      ctx.rotate(-Math.PI / 4);
      ctx.fillStyle = color;
      ctx.strokeStyle = '#050608';
      ctx.lineWidth = Math.max(1.5, r * 0.14);
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.95);
      ctx.lineTo(r * 0.24, -r * 0.55);
      ctx.lineTo(r * 0.2, r * 0.35);
      ctx.lineTo(-r * 0.2, r * 0.35);
      ctx.lineTo(-r * 0.24, -r * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Crossguard
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(-r * 0.45, r * 0.26, r * 0.9, r * 0.18);
      // Grip
      ctx.fillStyle = '#92400e';
      ctx.fillRect(-r * 0.12, r * 0.44, r * 0.24, r * 0.42);
    } else if (kind === 'armour') {
      ctx.fillStyle = color;
      ctx.strokeStyle = '#050608';
      ctx.lineWidth = Math.max(1.5, r * 0.14);
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.85);
      ctx.lineTo(r * 0.72, -r * 0.52);
      ctx.lineTo(r * 0.68, r * 0.1);
      ctx.quadraticCurveTo(r * 0.55, r * 0.68, 0, r * 0.92);
      ctx.quadraticCurveTo(-r * 0.55, r * 0.68, -r * 0.68, r * 0.1);
      ctx.lineTo(-r * 0.72, -r * 0.52);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = Math.max(1, r * 0.1);
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.55);
      ctx.lineTo(0, r * 0.62);
      ctx.stroke();
    } else if (kind === 'bow') {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2.2, r * 0.24);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(-r * 0.15, 0, r * 0.72, -Math.PI * 0.42, Math.PI * 0.42);
      ctx.stroke();
      // String
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = Math.max(1.2, r * 0.1);
      ctx.beginPath();
      ctx.moveTo(r * 0.02, -r * 0.68);
      ctx.lineTo(r * 0.02, r * 0.68);
      ctx.stroke();
      // Arrow
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = Math.max(1.5, r * 0.12);
      ctx.beginPath();
      ctx.moveTo(-r * 0.55, 0);
      ctx.lineTo(r * 0.75, 0);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawKeyCanvas(ctx, keyType, cx, cy, r) {
    const color = keyType === 'diamond' ? '#38bdf8' : keyType === 'iron' ? '#e2e8f0' : '#fbbf24';
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = '#050608';
    ctx.lineWidth = Math.max(3, r * 0.34);
    ctx.lineCap = 'round';
    // Outline pass
    ctx.beginPath();
    ctx.arc(-r * 0.38, 0, r * 0.36, 0, Math.PI * 2);
    ctx.moveTo(-r * 0.02, 0);
    ctx.lineTo(r * 0.85, 0);
    ctx.moveTo(r * 0.48, 0);
    ctx.lineTo(r * 0.48, r * 0.35);
    ctx.moveTo(r * 0.78, 0);
    ctx.lineTo(r * 0.78, r * 0.28);
    ctx.stroke();

    // Inner bright key pass
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.8, r * 0.2);
    ctx.stroke();
    ctx.restore();
  }

  // Transparent WS -> SSE + POST fallback transport.
  // Tries relative WebSocket ('ws') first; if it fails to open within ~2s
  // (e.g. behind an HTTP-only canvas proxy), transparently falls back to
  // Server-Sent Events ('es') + HTTP POST ('in') using the same JSON messages.
  // VQ2: the fallback is only chosen when the server answers HTTP but not WebSocket. When the server is
  // simply down (restarting), the transport reports onClose() once and the page retries with backoff.
  // Every failure ends in exactly one onClose(); a transport is never reused after that.
  let preferSseFallback = false;

  // Is the server reachable over plain HTTP? (resolves true/false, never throws)
  function probeServer(timeoutMs = 2500) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, timeoutMs);
    return fetch(new URL('api/info', window.location.href).href, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => clearTimeout(timer));
  }

  function createTransport({ role = 'player', debug = false, token = null, onOpen, onMessage, onClose } = {}) {
    const qsParams = new URLSearchParams();
    qsParams.set('role', role);
    if (debug) qsParams.set('debug', '1');
    if (token) qsParams.set('token', token);
    const qs = '?' + qsParams.toString();

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = Object.assign(new URL('ws' + qs, window.location.href), { protocol: wsProto }).href;
    const esUrl = new URL('es' + qs, window.location.href).href;
    const inUrl = new URL('in', window.location.href).href;

    let closed = false;
    let closeReported = false;
    let mode = 'connecting'; // 'connecting' | 'ws' | 'sse' | 'closed'
    let ws = null;
    let es = null;
    let sseCid = null;
    let fallbackTimer = null;
    let inputThrottleTimer = null;
    let pendingInputMsg = null;
    let lastInputPostAt = 0;

    // POSTs are sent one after another so a press never overtakes its release
    // Report the end of this transport once and release everything (the caller reconnects)
    function fail() {
      if (closed || closeReported) return;
      closeReported = true;
      closed = true;
      mode = 'closed';
      clearTimeout(fallbackTimer);
      clearTimeout(inputThrottleTimer);
      if (ws) { const old = ws; ws = null; try { old.close(); } catch (_) {} }
      if (es) { const old = es; es = null; try { old.close(); } catch (_) {} }
      sseCid = null;
      if (onClose) onClose();
    }

    let postChain = Promise.resolve();
    function postSseMessage(obj) {
      if (!sseCid || closed) return;
      const body = JSON.stringify({ cid: sseCid, msg: obj });
      postChain = postChain.then(() => fetch(inUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      })).then((r) => {
        // 404 = the server no longer knows this session (it restarted): start over
        if (r && r.status === 404) fail();
      }).catch(() => {});
    }

    function startSse() {
      if (closed || es) return;
      mode = 'sse';
      sseCid = null;
      es = new EventSource(esUrl);

      es.addEventListener('message', (ev) => {
        if (closed) return;
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'connected' && msg.cid) {
          sseCid = msg.cid;
          if (onOpen) onOpen('sse');
          return;
        }
        if (onMessage) onMessage(msg);
      });

      // Any stream error (server down, restarted, proxy hiccup): don't rely on EventSource's own
      // silent retry (it may give up for good with CLOSED); report it and let the page reconnect.
      es.addEventListener('error', () => {
        if (closed) return;
        fail();
      });
    }

    function startWs() {
      let wsOpened = false;
      let switchedToSse = false;

      // WS didn't open: SSE fallback only if the server answers HTTP; if it's down, report a close.
      function switchToSse() {
        if (switchedToSse || closed) return;
        switchedToSse = true;
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
        if (ws) {
          const old = ws;
          ws = null;
          try { old.close(); } catch (_) {}
        }
        probeServer().then((up) => {
          if (closed) return;
          if (!up) { fail(); return; }
          preferSseFallback = true;
          startSse();
        });
      }

      try {
        ws = new WebSocket(wsUrl);
      } catch (_) {
        switchToSse();
        return;
      }

      fallbackTimer = setTimeout(() => {
        if (!wsOpened && !closed) switchToSse();
      }, 2000);

      ws.addEventListener('open', () => {
        if (switchedToSse || closed) return;
        wsOpened = true;
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
        mode = 'ws';
        if (onOpen) onOpen('ws');
      });

      ws.addEventListener('message', (ev) => {
        if (switchedToSse || closed) return;
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (onMessage) onMessage(msg);
      });

      ws.addEventListener('error', () => {
        if (!wsOpened) switchToSse();
      });

      ws.addEventListener('close', () => {
        if (closed || switchedToSse) return;
        if (!wsOpened) {
          switchToSse();
          return;
        }
        fail();
      });
    }

    if (preferSseFallback || typeof WebSocket === 'undefined') {
      startSse();
    } else {
      startWs();
    }

    return {
      getMode() { return mode; },
      isOpen() {
        if (closed) return false;
        if (mode === 'ws') return Boolean(ws && ws.readyState === WebSocket.OPEN);
        if (mode === 'sse') return Boolean(es && sseCid && es.readyState === EventSource.OPEN);
        return false;
      },
      send(obj) {
        if (closed) return;
        if (mode === 'ws') {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(obj));
          }
          return;
        }
        if (mode === 'sse' && sseCid) {
          // Coalesce rapid non-zero joystick inputs to ~25 Hz over HTTP POST;
          // stops (0,0) and all discrete actions send immediately.
          if (obj && obj.type === 'input' && (obj.dx !== 0 || obj.dy !== 0)) {
            const now = performance.now();
            if (now - lastInputPostAt >= 40) {
              lastInputPostAt = now;
              clearTimeout(inputThrottleTimer);
              inputThrottleTimer = null;
              pendingInputMsg = null;
              postSseMessage(obj);
            } else {
              pendingInputMsg = obj;
              if (!inputThrottleTimer) {
                inputThrottleTimer = setTimeout(() => {
                  inputThrottleTimer = null;
                  if (pendingInputMsg) {
                    const m = pendingInputMsg;
                    pendingInputMsg = null;
                    lastInputPostAt = performance.now();
                    postSseMessage(m);
                  }
                }, 40 - (now - lastInputPostAt));
              }
            }
          } else {
            if (obj && obj.type === 'input') {
              clearTimeout(inputThrottleTimer);
              inputThrottleTimer = null;
              pendingInputMsg = null;
            }
            postSseMessage(obj);
          }
        }
      },
      close() {
        closed = true;
        closeReported = true; // closed on purpose: no onClose()
        mode = 'closed';
        clearTimeout(fallbackTimer);
        clearTimeout(inputThrottleTimer);
        if (ws) { try { ws.close(); } catch (_) {} ws = null; }
        if (es) { try { es.close(); } catch (_) {} es = null; }
      },
    };
  }

  // ---------- Leaderboard (fastest wins), shared by the TV and the phone ----------
  // Keep in sync with PLAYER_SLOTS in lib/config.js (P1-P8)
  const SLOT_ACCENTS = { 1: '#3b82f6', 2: '#f43f5e', 3: '#22c55e', 4: '#facc15', 5: '#a855f7', 6: '#ec4899', 7: '#14b8a6', 8: '#f8fafc' };
  const MAX_PLAYERS = 8;
  const LB_TABS = [
    ...Array.from({ length: MAX_PLAYERS }, (_, i) => ({ key: String(i + 1), label: i === 0 ? '1 player' : `${i + 1} players`, short: `${i + 1}P` })),
    { key: 'all', label: 'All', short: 'ALL' },
  ];

  // 754321 ms -> "12:34.3"
  function formatRunTime(ms) {
    const total = Math.max(0, Math.round(ms / 100)) / 10;
    const m = Math.floor(total / 60);
    const s = total - m * 60;
    return `${m}:${s.toFixed(1).padStart(4, '0')}`;
  }

  function formatRunDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  function escapeHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Small armour-coloured tokens with the slot number and slot ring
  function slotTokensHtml(slots) {
    return (slots || []).map((s) => {
      const meta = TIER_META[s.armour] || TIER_META.wooden;
      return `<i class="lb-tok" title="P${s.id} · ${escapeHtml(meta.label)}" style="--c:${meta.color};--o:${meta.outline};--a:${SLOT_ACCENTS[s.id] || '#94a3b8'}">${s.id}</i>`;
    }).join('');
  }

  // Rows of one tab. data = the server's leaderboard payload; highlightId = the run just finished.
  function leaderboardRowsHtml(data, tab, { highlightId = null, limit = 10 } = {}) {
    const rows = (data && data.tabs && data.tabs[tab]) || [];
    if (!rows.length) {
      return `<li class="lb-empty">No wins yet${tab === 'all' ? '' : ` with ${tab === '1' ? '1 player' : `${tab} players`}`}. Be the first!</li>`;
    }
    return rows.slice(0, limit).map((e) => `
      <li class="lb-row${e.id === highlightId ? ' lb-new' : ''}${e.rank === 1 ? ' lb-first' : ''}">
        <span class="lb-rank">${e.rank}</span>
        <span class="lb-time">${formatRunTime(e.timeMs)}</span>
        <span class="lb-slots">${slotTokensHtml(e.slots)}</span>
        <span class="lb-date">${e.id === highlightId ? 'NEW' : escapeHtml(formatRunDate(e.date))}</span>
      </li>`).join('');
  }

  function leaderboardTabsHtml(active, idPrefix, { short = false } = {}) {
    return LB_TABS.map((t) => `<button type="button" role="tab" id="${idPrefix}-${t.key}" data-tab="${t.key}" aria-label="${t.label}" aria-selected="${t.key === active}" tabindex="${t.key === active ? 0 : -1}">${short ? t.short : t.label}</button>`).join('');
  }

  // Arrow-key navigation for a tablist (roving tabindex); onSelect(key) on change
  function bindTablist(listEl, onSelect) {
    listEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[role="tab"]');
      if (btn) onSelect(btn.dataset.tab, true);
    });
    listEl.addEventListener('keydown', (e) => {
      const keys = LB_TABS.map((t) => t.key);
      const cur = listEl.querySelector('[aria-selected="true"]');
      let i = keys.indexOf(cur ? cur.dataset.tab : 'all');
      if (e.key === 'ArrowRight') i = (i + 1) % keys.length;
      else if (e.key === 'ArrowLeft') i = (i - 1 + keys.length) % keys.length;
      else if (e.key === 'Home') i = 0;
      else if (e.key === 'End') i = keys.length - 1;
      else return;
      e.preventDefault();
      onSelect(keys[i], true);
      const next = listEl.querySelector(`[data-tab="${keys[i]}"]`);
      if (next) next.focus();
    });
  }

  root.VaultShared = {
    LB_TABS,
    SLOT_ACCENTS,
    MAX_PLAYERS,
    formatRunTime,
    formatRunDate,
    escapeHtml,
    slotTokensHtml,
    leaderboardRowsHtml,
    leaderboardTabsHtml,
    bindTablist,
    TILE,
    TIER_META,
    svgSword,
    svgArmour,
    svgBow,
    svgKey,
    svgHeart,
    svgRevive,
    svgDrop,
    svgMedkit,
    svgSpeed,
    svgStrength,
    svgGold,
    svgBandit,
    svgLaser,
    drawItemIconCanvas,
    drawKeyCanvas,
    createTransport,
  };
})(window);
