/**
 * PoolGod overlay.js — OBS Browser Source Broadcast Overlay
 *
 * URL params:
 *   ?source=relay   (default) — receives from WebSocket relay (obs-server.js)
 *   ?source=ble               — direct Web Bluetooth connection
 *   ?layout=hud               — compact top-right HUD (default)
 *   ?layout=lowerthird        — full-width bottom banner
 *   ?autoconnect              — BLE mode only: show countdown before prompting
 *   ?room=<name>              — relay mode: isolated relay channel
 */

import { defaultRelayUrl } from './relay-url.js';

// ─── URL params ───────────────────────────────────────────────────────────────
const params      = new URLSearchParams(window.location.search);
const layout      = params.get('layout') || 'hud';
const source      = params.get('source') || 'relay';
const autoConnect = params.has('autoconnect');

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const hudEl          = document.getElementById('hud');
const lowerThirdEl   = document.getElementById('lower-third');
const connectCta     = document.getElementById('connect-cta');
const ctaSubEl       = document.getElementById('cta-sub');
const countdownEl    = document.getElementById('countdown');

const hudGrade       = document.getElementById('hud-grade');
const hudScore       = document.getElementById('hud-score');
const hudShotCount   = document.getElementById('hud-shot-count');
const hudPlayerBadge = document.getElementById('hud-player-badge');
const hudStraightBar = document.getElementById('hud-straight-bar');
const hudStraightVal = document.getElementById('hud-straight-val');
const hudSpinBar     = document.getElementById('hud-spin-bar');
const hudSpinVal     = document.getElementById('hud-spin-val');
const hudFollowBar   = document.getElementById('hud-follow-bar');
const hudFollowVal   = document.getElementById('hud-follow-val');
const hudLevelBar    = document.getElementById('hud-level-bar');
const hudLevelVal    = document.getElementById('hud-level-val');
const hudSpeedVal    = document.getElementById('hud-speed-val');
const hudPauseVal    = document.getElementById('hud-pause-val');
const hudRhythm      = document.getElementById('hud-rhythm');
const hudStayDown    = document.getElementById('hud-staydown');
const hudRingArc     = document.getElementById('hud-ring-arc');
const hudCard        = document.getElementById('hud-card');

const ltGrade        = document.getElementById('lt-grade');
const ltPlayerBadge  = document.getElementById('lt-player-badge');
const ltStraightBar  = document.getElementById('lt-straight-bar');
const ltStraightVal  = document.getElementById('lt-straight-val');
const ltSpeedVal     = document.getElementById('lt-speed-val');
const ltRhythmVal    = document.getElementById('lt-rhythm-val');
const ltShotCount    = document.getElementById('lt-shot-count');
const ltShotRing     = document.getElementById('lt-shot-ring');

// ─── Local state ──────────────────────────────────────────────────────────────
let shotCount = 0;
let dimTimer  = null;
let shotActiveTimer = null;

// ─── Layout ───────────────────────────────────────────────────────────────────
function applyLayout() {
  if (layout === 'lowerthird') {
    hudEl.style.display        = 'none';
    lowerThirdEl.style.display = 'flex';
  } else {
    hudEl.style.display        = 'flex';
    lowerThirdEl.style.display = 'none';
  }
}

// ─── Auto-dim (8s after last shot) ────────────────────────────────────────────
function resetDimTimer() {
  clearTimeout(dimTimer);
  hudEl.classList.remove('idling');
  lowerThirdEl.classList.remove('idling');
  dimTimer = setTimeout(() => {
    hudEl.classList.add('idling');
    lowerThirdEl.classList.add('idling');
  }, 8000);
}

// ─── Grade CSS class ──────────────────────────────────────────────────────────
function gradeClass(grade) {
  if (!grade) return '';
  if (grade.startsWith('A')) return 'grade-a';
  if (grade.startsWith('B')) return 'grade-b';
  if (grade.startsWith('C')) return 'grade-c';
  return 'grade-d';
}

// ─── Shot active flash ────────────────────────────────────────────────────────
function flashShotActive() {
  clearTimeout(shotActiveTimer);
  hudCard.classList.add('shot-active');
  shotActiveTimer = setTimeout(() => hudCard.classList.remove('shot-active'), 2500);
}

// ─── Update overlay with shot result ─────────────────────────────────────────
function onShotResult(data, playerName) {
  shotCount++;
  resetDimTimer();

  const gc    = gradeClass(data.grade);
  const pName = playerName || 'Player';
  const level = data.levelScore ?? Math.max(0, Math.round(100 - Math.abs(data.impactRoll ?? 0) * 4));

  // HUD
  hudGrade.textContent         = data.grade ?? '—';
  hudGrade.className           = `hud-grade ${gc}`;
  hudScore.textContent         = data.overall ?? '—';
  hudShotCount.textContent     = `SHOT #${shotCount}`;
  hudPlayerBadge.textContent   = pName;
  hudPlayerBadge.classList.remove('hidden');

  hudStraightBar.style.width   = (data.straightness ?? 0) + '%';
  hudStraightVal.textContent   = data.straightness ?? '—';
  hudSpinBar.style.width       = (data.spinScore    ?? 0) + '%';
  hudSpinVal.textContent       = data.spinScore     ?? '—';
  hudFollowBar.style.width     = (data.followScore  ?? 0) + '%';
  hudFollowVal.textContent     = data.followScore   ?? '—';
  hudLevelBar.style.width      = level + '%';
  hudLevelVal.textContent      = level;
  hudSpeedVal.textContent      = data.speedKmh ?? '—';
  if (hudPauseVal) hudPauseVal.textContent = data.pauseTimeMs != null ? `${data.pauseTimeMs} ms` : '— ms';
  if (hudRhythm)   hudRhythm.textContent   = data.rhythmRatio ? `Rhythm ${data.rhythmRatio}` : 'Rhythm —';
  if (hudStayDown) hudStayDown.textContent = data.stayDownMs != null ? `Hold ${data.stayDownMs}ms` : 'Hold —ms';
  if (hudRingArc) {
    const scorePct = Math.max(0, Math.min(100, Number(data.overall) || 0));
    hudRingArc.style.strokeDashoffset = (238.76 * (1 - scorePct / 100)).toFixed(2);
    const ringColors = { 'grade-a': '#10b981', 'grade-b': '#38bdf8', 'grade-c': '#f59e0b', 'grade-d': '#f43f5e' };
    hudRingArc.style.stroke = ringColors[gc] || '#38bdf8';
  }

  flashShotActive();

  // Lower third
  ltGrade.textContent          = data.grade ?? '—';
  ltGrade.className            = `lt-stat-value ${gc}`;
  ltPlayerBadge.textContent    = pName;
  ltPlayerBadge.classList.remove('hidden');
  ltStraightBar.style.width    = (data.straightness ?? 0) + '%';
  ltStraightVal.textContent    = (data.straightness ?? '—') + '%';
  ltSpeedVal.textContent       = data.speedKmh ?? '—';
  if (ltRhythmVal) ltRhythmVal.textContent = data.rhythmRatio || '—';
  ltShotCount.textContent      = '#' + shotCount;

  // Web Animations API avoids forced synchronous layout reflow (offsetWidth)
  if (ltShotRing.animate) {
    ltShotRing.animate([
      { opacity: 0.9, transform: 'scale(1)' },
      { opacity: 0,   transform: 'scale(1.03)' }
    ], { duration: 750, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }
}

// ─── Shot-in-progress flash (relay mode) ─────────────────────────────────────
function onShotStart() {
  hudCard.classList.add('shot-active');
}

// ─── Connect CTA helpers ──────────────────────────────────────────────────────
let countdownInterval = null;

function showConnectCta(sub, countdown = false) {
  connectCta.classList.remove('hidden');
  document.body.classList.add('interactive');
  if (sub) ctaSubEl.textContent = sub;
  countdownEl.textContent = '';

  if (countdown && autoConnect) {
    let secs = 5;
    countdownEl.textContent = `Auto-connecting in ${secs}s`;
    countdownInterval = setInterval(() => {
      secs--;
      if (secs <= 0) {
        clearInterval(countdownInterval);
        countdownEl.textContent = 'Click anywhere to pair PoolGod…';
      } else {
        countdownEl.textContent = `Auto-connecting in ${secs}s`;
      }
    }, 1000);
  }
}

function hideConnectCta() {
  clearInterval(countdownInterval);
  connectCta.classList.add('hidden');
  document.body.classList.remove('interactive');
}

function showOverlay() {
  hudEl.classList.add('visible');
  lowerThirdEl.classList.add('visible');
  resetDimTimer();
}

function hideOverlay() {
  hudEl.classList.remove('visible');
  lowerThirdEl.classList.remove('visible');
}

// ─── RELAY MODE (WebSocket + BroadcastChannel Dual Transport) ─────────────────
const _seenMsgIds = new Set();

function handleRelayPayload(msg, replyFn) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.msgId) {
    if (_seenMsgIds.has(msg.msgId)) return;
    _seenMsgIds.add(msg.msgId);
    if (_seenMsgIds.size > 200) {
      const first = _seenMsgIds.values().next().value;
      _seenMsgIds.delete(first);
    }
  }
  if (msg.type === 'ping') {
    if (replyFn) replyFn(JSON.stringify({ type: 'pong', t0: msg.t0 }));
    return;
  }
  if (msg.type === 'shotStart') {
    hideConnectCta();
    showOverlay();
    onShotStart();
  } else if (msg.type === 'shot') {
    hideConnectCta();
    showOverlay();
    onShotResult(msg.data, msg.playerName);
  } else if (msg.type === 'stayDown') {
    if (hudStayDown && msg.stayDownMs != null) {
      hudStayDown.textContent = `Hold ${msg.stayDownMs}ms`;
    }
  } else if (msg.type === 'layoutConfig') {
    if (msg.scene === 'lowerthird') {
      hudEl.style.display = 'none';
      lowerThirdEl.style.display = 'flex';
    } else if (msg.scene) {
      hudEl.style.display = 'flex';
      lowerThirdEl.style.display = 'none';
    }
    if (msg.theme?.accent) {
      document.documentElement.style.setProperty('--cyan', msg.theme.accent);
    }
  }
}

function initRelay() {
  showConnectCta('Waiting for relay…');

  // Zero-latency same-browser BroadcastChannel bus
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const bc = new BroadcastChannel('poolgod_relay');
      bc.onmessage = (ev) => {
        hideConnectCta();
        showOverlay();
        handleRelayPayload(ev.data, (pongStr) => {
          try { bc.postMessage(JSON.parse(pongStr)); } catch (_) {}
        });
      };
    } catch (_) {}
  }

  function connect() {
    const ws = new WebSocket(defaultRelayUrl());

    ws.onopen = () => {
      hideConnectCta();
      showOverlay();
    };

    ws.onmessage = ({ data: raw }) => {
      try {
        const msg = JSON.parse(raw);
        handleRelayPayload(msg, (pongStr) => {
          if (ws.readyState === 1) ws.send(pongStr);
        });
      } catch (_) {}
    };

    ws.onclose = () => {
      setTimeout(connect, 3000);
    };

    ws.onerror = () => ws.close();
  }

  connect();
}

// ─── BLE MODE ────────────────────────────────────────────────────────────────
async function initBle() {
  const { connectPlayer, players } = await import('./app.js');

  showConnectCta('Click to connect your PoolGod device', true);

  async function doConnect() {
    hideConnectCta();
    try {
      await connectPlayer(1);
    } catch (err) {
      showConnectCta('Connection failed — click to retry');
      console.error('PoolGod overlay BLE connect failed:', err);
    }
  }

  connectCta.addEventListener('click', doConnect);

  window.addEventListener('poolgod:connected', ({ detail: d }) => {
    if (d.playerId !== 1) return;
    hideConnectCta();
    showOverlay();
  });

  window.addEventListener('poolgod:disconnected', ({ detail: d }) => {
    if (d.playerId !== 1) return;
    hideOverlay();
    showConnectCta('Device disconnected — click to reconnect');
  });

  window.addEventListener('poolgod:shotStart', ({ detail: d }) => {
    if (d.playerId === 1) onShotStart();
  });

  window.addEventListener('poolgod:shotEnd', ({ detail: d }) => {
    if (d.playerId !== 1) return;
    const pName = players[0]?.name || 'Player 1';
    onShotResult(d.result, pName);
  });
}

// ─── Init ─────────────────────────────────────────────────────────────────────
applyLayout();
if (source === 'ble') {
  initBle();
} else {
  initRelay();
}
