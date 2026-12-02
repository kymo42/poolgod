/* Trainer GUI — ES module, BLE-wired + mock simulation */

import { connectPlayer, disconnectPlayer, clearPlayer, calibratePlayer, players, activePlayerId, setActivePlayer, setPlayerName } from './app.js';
import { evaluatePracticeCoach, PRACTICE_DRILLS } from './scorer.js';
import { defaultRelayUrl } from './relay-url.js';
import { dashboardLatency } from './latency.js';

// ─── Per-player mock/persisted shot store (up to 4 players) ──────────────────
const mockShots = [[], [], [], []];

// Defer localStorage serialization off the shot-publish critical path so
// JSON.stringify of up to 150 shots never blocks OBS relay send or UI paint.
const _saveTimers = new Map();
function savePlayerShots(pid = activePlayerId) {
  if (_saveTimers.has(pid)) clearTimeout(_saveTimers.get(pid));
  const flush = () => {
    _saveTimers.delete(pid);
    try {
      const all = getActiveShotsFor(pid).slice(0, 150);
      localStorage.setItem(`poolgod-shots-p${pid}`, JSON.stringify(all));
    } catch (_) {}
  };
  if (typeof requestIdleCallback === 'function') {
    _saveTimers.set(pid, setTimeout(() => requestIdleCallback(flush, { timeout: 500 }), 40));
  } else {
    _saveTimers.set(pid, setTimeout(flush, 50));
  }
}

function getActiveShotsFor(pid) {
  const real = players[pid - 1]?.shots || [];
  const mock = mockShots[pid - 1] || [];
  const byNum = new Map();
  [...mock, ...real].forEach(s => {
    if (s && s.num != null) byNum.set(s.num, s);
  });
  return [...byNum.values()].sort((a, b) => (b.num || 0) - (a.num || 0));
}

// Helper: get the shots array for the currently active player (real + mock/persisted)
function getActiveShots() {
  return getActiveShotsFor(activePlayerId);
}

// ─── Theme toggle ───
const themeBtn  = document.getElementById('btn-theme');
const themeIcon = document.getElementById('theme-icon');
const root      = document.documentElement;
const setTheme  = (t) => {
  root.dataset.theme = t;
  themeIcon.textContent = t === 'dark' ? 'light_mode' : 'dark_mode';
  localStorage.setItem('poolgod-theme', t);
};
setTheme(localStorage.getItem('poolgod-theme') || 'dark');
themeBtn.addEventListener('click', () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark'));

// ─── View tabs ───
const views = document.querySelectorAll('.view');
document.querySelectorAll('.view-tab').forEach(t => {
  t.addEventListener('click', () => {
    document.querySelectorAll('.view-tab').forEach(x => x.classList.remove('is-active'));
    t.classList.add('is-active');
    const v = t.dataset.view;
    views.forEach(x => x.classList.toggle('is-active', x.id === 'view-' + v));
    if (v === 'trace')    drawTraceCanvas();
    if (v === 'progress') { drawProgressCanvas(); renderGradeDist(true); updateProgressStats(); }
    if (v === 'history')  renderHistory();
    if (v === 'compare')  renderCompare();
  });
});

// ─── Player tabs (switch, double-click rename, & add up to 4 players) ────────
function savePlayerNames() {
  try {
    const names = players.map(p => p.name);
    localStorage.setItem('poolgod-player-names', JSON.stringify(names));
  } catch (_) {}
}

function bindPlayerTab(t) {
  t.addEventListener('click', () => {
    const pid = parseInt(t.dataset.player, 10);
    setActivePlayer(pid);
    document.querySelectorAll('.player-tab[data-player]').forEach(x => x.classList.remove('is-active'));
    t.classList.add('is-active');
    const nameEl = t.querySelector('.p-name');
    const hk = document.getElementById('history-kicker');
    if (hk && nameEl) hk.textContent = nameEl.textContent + ' · session';
    const inpName = document.getElementById('inp-player-name');
    if (inpName && nameEl) inpName.value = nameEl.textContent;
    const shots = getActiveShots();
    renderHsBars();
    if (shots.length > 0) applyShot(shots[0], false);
    updateSessionCount();
    const activeView = document.querySelector('.view-tab.is-active');
    if (activeView) {
      const v = activeView.dataset.view;
      if (v === 'trace')    drawTraceCanvas();
      if (v === 'history')  { resetHistory(); renderHistory(); }
      if (v === 'compare')  renderCompare();
      if (v === 'progress') { drawProgressCanvas(); renderGradeDist(true); updateProgressStats(); }
    }
  });

  t.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    const pid = parseInt(t.dataset.player, 10);
    const nameEl = t.querySelector('.p-name');
    const current = nameEl ? nameEl.textContent : `Player ${pid}`;
    const next = prompt(`Rename Player ${pid}:`, current);
    if (next && next.trim()) {
      const clean = next.trim().slice(0, 22);
      if (nameEl) nameEl.textContent = clean;
      setPlayerName(pid, clean);
      savePlayerNames();
      const hk = document.getElementById('history-kicker');
      if (hk && pid === activePlayerId) hk.textContent = clean + ' · session';
      const inpName = document.getElementById('inp-player-name');
      if (inpName && pid === activePlayerId) inpName.value = clean;
    }
  });
}

document.querySelectorAll('.player-tab[data-player]').forEach(bindPlayerTab);

const btnAddPlayer = document.getElementById('btn-add-player');
if (btnAddPlayer) {
  btnAddPlayer.addEventListener('click', () => {
    const existing = document.querySelectorAll('.player-tab[data-player]').length;
    if (existing >= 4) return;
    const nextId = existing + 1;
    const btn = document.createElement('button');
    btn.className = 'player-tab';
    btn.dataset.player = String(nextId);
    btn.title = 'Click to switch · Double-click to rename';
    btn.innerHTML = `
      <span class="dot"></span>
      <span class="p-name">${players[nextId - 1]?.name || 'Player ' + nextId}</span>
      <span class="p-meta mono">P${nextId}</span>
    `;
    btnAddPlayer.parentNode.insertBefore(btn, btnAddPlayer);
    bindPlayerTab(btn);
    if (nextId >= 4) btnAddPlayer.style.display = 'none';
    btn.click();
  });
}

// ─── Focus / Practice Drill select ───
const focusSelect = document.getElementById('focus-select');
let drillStreak = 0;
try {
  const savedFocus = localStorage.getItem('poolgod-focus');
  if (savedFocus && focusSelect && [...focusSelect.options].some(o => o.value === savedFocus)) {
    focusSelect.value = savedFocus;
  }
} catch (_) {}

function updateCoachIdleBanner() {
  const drill = focusSelect ? focusSelect.value : 'auto-coach';
  const meta = PRACTICE_DRILLS[drill] || PRACTICE_DRILLS['auto-coach'];
  const banner = document.getElementById('coach-banner');
  const lbl = document.getElementById('coach-drill-lbl');
  const metric = document.getElementById('coach-metric');
  const headline = document.getElementById('coach-headline');
  const tip = document.getElementById('coach-tip');
  const streakEl = document.getElementById('coach-streak');
  if (banner) banner.dataset.state = 'idle';
  if (lbl) lbl.textContent = meta.label;
  if (metric) metric.textContent = 'Ready';
  if (headline) headline.textContent = `Working on: ${meta.label}`;
  if (tip) tip.textContent = `Target: ${meta.target}`;
  if (streakEl) streakEl.textContent = `Streak: ${drillStreak}`;
}

if (focusSelect) {
  focusSelect.addEventListener('change', () => {
    const v = focusSelect.value;
    drillStreak = 0;
    try { localStorage.setItem('poolgod-focus', v); } catch (_) {}
    document.querySelectorAll('.metric-card').forEach(c => {
      c.classList.toggle('is-focus', c.dataset.metric === v);
    });
    updateCoachIdleBanner();
  });
  updateCoachIdleBanner();
}

// ─── Session timer ───
let sessionStart = Date.now();
const sessionTimerEl = document.getElementById('session-timer');
function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return [h, m, ss].map(n => String(n).padStart(2, '0')).join(':');
}
setInterval(() => {
  if (sessionTimerEl) sessionTimerEl.textContent = formatTime(Date.now() - sessionStart);
}, 1000);

// ─── Grade helpers ───
const GRADE_COLORS = {
  'A+': 'var(--grade-a)', 'A': 'var(--grade-a)', 'A-': 'var(--grade-a)',
  'B+': 'var(--grade-b)', 'B': 'var(--grade-b)', 'B-': 'var(--grade-b)',
  'C+': 'var(--grade-c)', 'C': 'var(--grade-c)',
  'D':  'var(--grade-d)',
  'F':  'var(--grade-f)',
};
function gradeColor(g) {
  if (!g) return 'var(--fg-faint)';
  if (g.startsWith('A')) return 'var(--grade-a)';
  if (g.startsWith('B')) return 'var(--grade-b)';
  if (g.startsWith('C')) return 'var(--grade-c)';
  if (g === 'D')         return 'var(--grade-d)';
  return 'var(--grade-f)';
}
function gradeHeroColor(g) {
  return GRADE_COLORS[g] || 'var(--accent)';
}
// For badge data-grade attribute — map plus/minus grades to base letter for CSS
function badgeGrade(g) {
  if (!g) return '';
  if (g === 'A+' || g === 'A-') return g;
  if (g === 'B+' || g === 'B-') return g;
  if (g === 'C+') return g;
  return g;
}

// ─── Mock data ───
const GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'D', 'F'];
function rand(min, max) { return Math.random() * (max - min) + min; }
function gradeFromScore(s) {
  if (s >= 93) return 'A+';
  if (s >= 87) return 'A';
  if (s >= 83) return 'A-';
  if (s >= 78) return 'B+';
  if (s >= 73) return 'B';
  if (s >= 68) return 'B-';
  if (s >= 63) return 'C+';
  if (s >= 57) return 'C';
  if (s >= 50) return 'D';
  return 'F';
}

const SUBS = {
  'A+': ['Perfect delivery — textbook stroke.', 'Flawless. Pause, line, follow-through locked.'],
  'A':  ['Strong delivery — clean follow-through.', 'Excellent stillness through impact.', 'Pause and tempo locked in.', 'Beautiful straight stroke.'],
  'A-': ['Very solid stroke — tiny roll at cue tip.', 'Clean delivery, slight inside roll.'],
  'B+': ['Good stroke — minor wobble at delivery.', 'Solid tempo, clean line overall.'],
  'B':  ['Solid stroke — slight inside roll on follow-through.', 'Good tempo, minor wobble at delivery.', 'Clean apart from late deceleration.'],
  'B-': ['Decent stroke — decelerated slightly early.', 'Okay line, follow-through a little short.'],
  'C+': ['Some lateral wobble during forward swing.', 'Pause was short — rushed transition.'],
  'C':  ['Some lateral wobble during forward swing.', 'Pause was short — rushed transition.', 'Cue not fully level at impact.'],
  'D':  ['Significant deviation off centreline.', 'Jumped up after striking.', 'Backstroke inconsistent.'],
  'F':  ['Lost line completely.', 'Stroke broke down at delivery.', 'Heavy wrist roll at impact.'],
};
function subFor(g) {
  const arr = SUBS[g] || SUBS['C'];
  return arr[Math.floor(Math.random() * arr.length)];
}

function makeMockShot(n) {
  const score = Math.round(rand(55, 96));
  const straightness = Math.round(rand(62, 98));
  const speedMs = +rand(2.2, 5.4).toFixed(2);
  const speedKmh = +(speedMs * 3.6).toFixed(1);
  const impactRoll = +rand(-6, 6).toFixed(1);
  const deliveryDurationMs = Math.round(rand(110, 200));
  const backswingDurationMs = Math.round(deliveryDurationMs * rand(2.1, 3.3));
  const followDurationMs = Math.round(rand(80, 150));
  const pauseTimeMs = Math.round(rand(160, 520));
  const stayDownMs = Math.round(rand(350, 1750));
  const stayDownScore = Math.min(100, Math.round(stayDownMs / 15));
  const featherCount = Math.round(rand(2, 5));
  const rhythmRatio = `${(backswingDurationMs / deliveryDurationMs).toFixed(1)}:1`;

  const N = 100;
  const tracePos = [];
  const traceVel = [];
  const traceRoll = [];
  const traceLateralMm = [];
  let maxLateralDevMm = 0;
  const maxWobbleMm = ((100 - straightness) / 100) * 4.2;

  for (let i = 0; i < N; i++) {
    const t = i / N;
    tracePos.push(+(Math.sin(t * Math.PI) * 0.22 * (score / 100)).toFixed(4));
    traceVel.push(+(Math.sin(t * Math.PI) * speedMs * (1 - Math.abs(t - 0.52))).toFixed(3));
    traceRoll.push(+(impactRoll * Math.sin(t * Math.PI * 1.6) + (Math.random() - 0.5) * 0.6).toFixed(2));
  }
  for (let i = 0; i < 24; i++) {
    const u = i / 23;
    const dev = +(Math.sin(u * Math.PI * 2.2) * maxWobbleMm * u).toFixed(2);
    traceLateralMm.push(dev);
    if (Math.abs(dev) > maxLateralDevMm) maxLateralDevMm = +Math.abs(dev).toFixed(2);
  }

  return {
    num: n,
    overall: score,
    grade: gradeFromScore(score),
    speedMs,
    speedKmh,
    straightness,
    spinScore: Math.round(rand(68, 97)),
    followScore: Math.round(rand(58, 95)),
    pauseTimeMs,
    backstrokeCm: +rand(12, 24).toFixed(1),
    followThruCm: +rand(9, 20).toFixed(1),
    impactRoll,
    levelScore: Math.max(40, Math.round(100 - Math.abs(impactRoll) * 4)),
    stayDownMs,
    stayDownScore,
    deliveryDurationMs,
    backswingDurationMs,
    followDurationMs,
    rhythmRatio,
    featherCount,
    maxLateralDevMm,
    steerDir: maxLateralDevMm < 1.2 ? 'center' : (Math.random() < 0.5 ? 'left' : 'right'),
    elbowDropDeg: +rand(0.3, 3.4).toFixed(1),
    deliveryPitchDelta: +rand(-3.2, 3.2).toFixed(1),
    tipDeflectionX: +(impactRoll * 0.14).toFixed(1),
    tipDeflectionY: +rand(-2.2, 2.2).toFixed(1),
    timestamp: Date.now(),
    isMock: true,
    backswingStartIdx: 15,
    pauseStartIdx: 34,
    startDelivIdx: 44,
    impactIdx: 56,
    endFollowIdx: 66,
    tracePos,
    traceVel,
    traceRoll,
    traceLateralMm,
  };
}

// ─── Audio Chime & Hands-Free Voice Coaching ────────────────────────────────
let voiceCoachEnabled = localStorage.getItem('poolgod-voice') === 'true';
let soundFxEnabled    = localStorage.getItem('poolgod-sfx') !== 'false';
let _audioCtx         = null;

function renderCoachBanner(s, isNew = true) {
  const drill = focusSelect ? focusSelect.value : 'auto-coach';
  const coach = evaluatePracticeCoach(s, drill);
  if (!coach) return null;

  if (isNew) {
    drillStreak = coach.passed ? drillStreak + 1 : 0;
  }

  const banner   = document.getElementById('coach-banner');
  const icon     = document.getElementById('coach-icon');
  const lbl      = document.getElementById('coach-drill-lbl');
  const metric   = document.getElementById('coach-metric');
  const headline = document.getElementById('coach-headline');
  const tip      = document.getElementById('coach-tip');
  const streakEl = document.getElementById('coach-streak');

  if (banner)   banner.dataset.state = coach.passed ? 'pass' : 'fault';
  if (icon)     icon.textContent = coach.passed ? 'check_circle' : 'record_voice_over';
  if (lbl)      lbl.textContent = coach.drillLabel;
  if (metric)   metric.textContent = coach.metricText;
  if (headline) headline.textContent = coach.headline;
  if (tip)      tip.textContent = coach.tip;
  if (streakEl) streakEl.textContent = `Streak: ${drillStreak}`;

  return coach;
}

function playShotFeedback(s, coach = null) {
  if (soundFxEnabled && typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)) {
    try {
      if (!_audioCtx) _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (_audioCtx.state === 'suspended') _audioCtx.resume();
      const now = _audioCtx.currentTime;
      const isGood = coach ? coach.passed : s.overall >= 80;
      const freqs = isGood ? [523.25, 659.25, 783.99] : s.overall >= 65 ? [440, 554.37] : [330, 293.66];
      freqs.forEach((f, idx) => {
        const osc = _audioCtx.createOscillator();
        const gain = _audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + idx * 0.065);
        gain.gain.setValueAtTime(0.001, now + idx * 0.065);
        gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.065 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.065 + 0.24);
        osc.connect(gain);
        gain.connect(_audioCtx.destination);
        osc.start(now + idx * 0.065);
        osc.stop(now + idx * 0.065 + 0.25);
      });
    } catch (_) {}
  }

  if (voiceCoachEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const c = coach || evaluatePracticeCoach(s, focusSelect ? focusSelect.value : 'auto-coach');
      let spoken = c ? c.voicePrompt : `Grade ${s.grade}. Score ${s.overall}.`;
      if (c && c.passed && drillStreak >= 2) {
        spoken += ` ${drillStreak} in a row.`;
      }
      const utter = new SpeechSynthesisUtterance(spoken);
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch (_) {}
  }
}

// ─── Apply a shot result to the Live UI ───
let prevMetrics = null;
let currentViewShotIndex = 0; // 0 = newest, 1 = 1 shot ago, etc.

function applyShot(s, isNew = true) {
  if (!s) return;
  if (isNew) currentViewShotIndex = 0;

  const gradeBadge  = document.getElementById('grade-badge');
  const gradeScore  = document.getElementById('grade-score');
  const gradeSub    = document.getElementById('grade-sub');
  const ghSpeed     = document.getElementById('gh-speed');
  const ghPause     = document.getElementById('gh-pause');
  const ghLevel     = document.getElementById('gh-level');
  const twistVal    = document.getElementById('twist-val');
  const twistChip   = document.getElementById('twist-chip');
  const needle      = document.getElementById('twist-needle');
  const traceLine   = document.getElementById('trace-line');
  const traceChip   = document.getElementById('trace-dev-chip');
  const traceEndDot = document.getElementById('trace-end-dot');

  gradeBadge.dataset.grade = badgeGrade(s.grade);
  gradeBadge.textContent   = s.grade;
  gradeScore.textContent   = s.overall;
  gradeSub.textContent     = s.isMock ? subFor(s.grade) : gradeSubFromResult(s);

  // Hero side bar colour + radial score ring gauge (circumference = 2 * pi * 50 = 314.16)
  const heroColor = gradeHeroColor(s.grade);
  document.getElementById('grade-hero').style.setProperty('--gh-color', heroColor);
  const ringArc = document.getElementById('grade-ring-arc');
  if (ringArc) {
    const scorePct = Math.max(0, Math.min(100, Number(s.overall) || 0));
    ringArc.style.strokeDashoffset = (314.16 * (1 - scorePct / 100)).toFixed(2);
    ringArc.style.stroke = heroColor;
  }

  ghSpeed.textContent = s.speedMs != null ? s.speedMs.toFixed(1) : '—';
  ghPause.textContent = s.pauseTimeMs != null ? s.pauseTimeMs : '—';
  ghLevel.textContent = s.levelScore != null ? s.levelScore + '%' : '—';

  const roll = s.impactRoll || 0;
  const rollStr = (roll >= 0 ? '+' : '') + roll.toFixed(1);
  if (twistVal)  twistVal.textContent  = rollStr;
  if (twistChip) twistChip.textContent = rollStr + '°';
  if (needle) needle.setAttribute('transform', `rotate(${roll} 100 100)`);

  // Metric cards
  const straightness = s.straightness || 0;
  const smoothness   = s.followScore  || 0;
  const map = {
    speed:        { v: s.speedMs != null ? s.speedMs.toFixed(1) : '—', pct: Math.min(100, (s.speedMs || 0) / 8 * 100) },
    straightness: { v: straightness, pct: straightness },
    smoothness:   { v: smoothness,   pct: smoothness },
    staydown:     { v: s.stayDownMs != null ? s.stayDownMs : '—', pct: s.stayDownScore || 0 },
    pause:        { v: s.pauseTimeMs || 0, pct: Math.min(100, (s.pauseTimeMs || 0) / 600 * 100) },
    backstroke:   { v: s.backstrokeCm != null ? s.backstrokeCm.toFixed(1) : '—', pct: Math.min(100, (s.backstrokeCm || 0) / 28 * 100) },
    follow:       { v: s.followThruCm != null ? s.followThruCm.toFixed(1) : '—', pct: Math.min(100, (s.followThruCm || 0) / 24 * 100) },
  };

  Object.entries(map).forEach(([k, info]) => {
    const card = document.querySelector(`.metric-card[data-metric="${k}"]`);
    if (!card) return;
    card.querySelector('[data-val]').textContent = info.v;
    card.querySelector('.mc-bar-fill').style.width = info.pct + '%';
    card.querySelector('.mc-spark').textContent = Math.round(info.pct);

    // Trend vs previous
    if (prevMetrics) {
      const prev = prevMetrics[k];
      const curr = typeof info.v === 'string' ? parseFloat(info.v) : info.v;
      const trendEl = card.querySelector('.mc-trend');
      if (trendEl && prev != null && !isNaN(curr)) {
        const diff = curr - prev;
        if (Math.abs(diff) < 0.5) {
          trendEl.className = 'mc-trend neutral';
          trendEl.textContent = 'stable';
        } else if (diff > 0) {
          trendEl.className = 'mc-trend up';
          trendEl.innerHTML = '<span class="material-symbols-outlined">trending_up</span> +' + Math.abs(diff).toFixed(1);
        } else {
          trendEl.className = 'mc-trend dn';
          trendEl.innerHTML = '<span class="material-symbols-outlined">trending_down</span> −' + Math.abs(diff).toFixed(1);
        }
      }
    }
  });

  // Save prevMetrics for next trend calculation
  prevMetrics = {
    speed:        parseFloat(map.speed.v) || 0,
    straightness: straightness,
    smoothness:   smoothness,
    staydown:     s.stayDownMs || 0,
    pause:        s.pauseTimeMs || 0,
    backstroke:   parseFloat(map.backstroke.v) || 0,
    follow:       parseFloat(map.follow.v) || 0,
  };

  // Update cue orientation display
  updateCueDisplay(0, 0, roll);

  // True Lateral Deviation trace path (uses s.traceLateralMm when available)
  if (traceLine) {
    const center = 120;
    const scalePxPerMm = 25; // ±4mm maps to ±100px around x=120
    const latArr = Array.isArray(s.traceLateralMm) && s.traceLateralMm.length >= 2
      ? s.traceLateralMm
      : null;
    const pts = [];
    let endX = center;

    if (latArr) {
      const len = latArr.length;
      for (let i = 0; i < len; i++) {
        const u = i / (len - 1);
        const y = 355 - u * 345;
        const x = Math.max(12, Math.min(228, center + latArr[i] * scalePxPerMm));
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
        if (i === len - 1) endX = x;
      }
    } else {
      const amp = (100 - straightness) * 0.4;
      for (let y = 355; y >= 10; y -= 15) {
        const t = (355 - y) / 345;
        const x = center + Math.sin(t * Math.PI * 3 + (s.num || 1)) * amp;
        pts.push(`${x.toFixed(1)},${y}`);
        endX = x;
      }
    }
    traceLine.setAttribute('d', 'M' + pts.join(' L'));
    if (traceEndDot) traceEndDot.setAttribute('cx', endX.toFixed(1));
    if (traceChip) {
      const maxMm = s.maxLateralDevMm != null
        ? s.maxLateralDevMm
        : +(((100 - straightness) / 100) * 3.8).toFixed(1);
      traceChip.textContent = `±${Number(maxMm).toFixed(1)} mm`;
    }
  }

  renderHsBars();
  renderRhythmChronometer(s);
  renderRadarChart(s);
  renderTipStrikeTarget(s);
  updateNavButtons();
  const coach = renderCoachBanner(s, isNew);

  if (isNew) {
    showToast(s.grade);
    playShotFeedback(s, coach);
  }
}

// ─── Pro Telemetry: Stroke Rhythm Chronometer ──────────────────────────────
function renderRhythmChronometer(s) {
  const backTime   = document.getElementById('rb-back-time');
  const pauseTime  = document.getElementById('rb-pause-time');
  const delivTime  = document.getElementById('rb-deliv-time');
  const followTime = document.getElementById('rb-follow-time');
  const ratioVal   = document.getElementById('rb-ratio-val');
  const feathersEl = document.getElementById('rb-feathers');
  const segBack    = document.getElementById('rb-back');
  const segPause   = document.getElementById('rb-pause');
  const segDeliv   = document.getElementById('rb-deliv');
  const segFollow  = document.getElementById('rb-follow');

  if (!segBack) return;

  const bs = s.backswingDurationMs || (s.deliveryDurationMs ? Math.round(s.deliveryDurationMs * 2.6) : 420);
  const ps = s.pauseTimeMs || 200;
  const dl = s.deliveryDurationMs || 140;
  const ft = s.followDurationMs || 100;
  const total = bs + ps + dl + ft;

  if (backTime)   backTime.textContent   = `${bs} ms`;
  if (pauseTime)  pauseTime.textContent  = `${ps} ms`;
  if (delivTime)  delivTime.textContent  = `${dl} ms`;
  if (followTime) followTime.textContent = `${ft} ms`;
  if (ratioVal)   ratioVal.textContent   = `Ratio: ${s.rhythmRatio || (+(bs / Math.max(20, dl)).toFixed(1) + ':1')}`;
  if (feathersEl) feathersEl.textContent = `Feathers: ${s.featherCount != null ? s.featherCount : 3}`;

  if (segBack)   segBack.style.width   = `${Math.max(15, (bs / total) * 100)}%`;
  if (segPause)  segPause.style.width  = `${Math.max(15, (ps / total) * 100)}%`;
  if (segDeliv)  segDeliv.style.width  = `${Math.max(15, (dl / total) * 100)}%`;
  if (segFollow) segFollow.style.width = `${Math.max(12, (ft / total) * 100)}%`;
}

// ─── Pro Telemetry: 6-Axis Biomechanical Spider Radar ─────────────────────
function renderRadarChart(s) {
  const polyCur = document.getElementById('radar-poly-cur');
  const polyAvg = document.getElementById('radar-poly-avg');
  if (!polyCur) return;

  const shots = getActiveShots();
  const cx = 140, cy = 125, maxR = 95;

  const angles = [
    -Math.PI / 2,
    -Math.PI / 6,
     Math.PI / 6,
     Math.PI / 2,
     5 * Math.PI / 6,
    -5 * Math.PI / 6
  ];

  const getPoints = (metrics) => {
    return angles.map((ang, i) => {
      const val = Math.max(10, Math.min(100, metrics[i] || 50));
      const r = (val / 100) * maxR;
      const x = cx + r * Math.cos(ang);
      const y = cy + r * Math.sin(ang);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
  };

  const r = s.radar || {
    straightness: s.straightness || 75,
    smoothness:   s.followScore || 75,
    follow:       Math.min(100, ((s.followThruCm || 12) / 18) * 100),
    stayDown:     s.stayDownScore || 70,
    pause:        Math.min(100, ((s.pauseTimeMs || 200) / 350) * 100),
    power:        Math.min(100, ((s.speedMs || 2.5) / 4.2) * 100)
  };

  const curMetrics = [
    r.straightness,
    r.smoothness,
    r.follow,
    r.stayDown,
    r.pause,
    r.power
  ];
  polyCur.setAttribute('points', getPoints(curMetrics));

  // Session average
  if (shots.length > 0) {
    const avg = [0, 0, 0, 0, 0, 0];
    shots.forEach(shot => {
      const sr = shot.radar || r;
      avg[0] += sr.straightness || shot.straightness || 70;
      avg[1] += sr.smoothness   || shot.followScore || 70;
      avg[2] += sr.follow       || 65;
      avg[3] += sr.stayDown     || shot.stayDownScore || 65;
      avg[4] += sr.pause        || 60;
      avg[5] += sr.power        || 60;
    });
    const avgMetrics = avg.map(v => v / shots.length);
    if (polyAvg) polyAvg.setAttribute('points', getPoints(avgMetrics));
  }
}

// ─── Pro Telemetry: Cue Tip Strike Zone & Deflection Target ───────────────
function renderTipStrikeTarget(s) {
  const contactG  = document.getElementById('tip-contact-point');
  const coordsTxt = document.getElementById('tip-coords');
  const chipEl    = document.getElementById('tip-offset-chip');
  if (!contactG) return;

  const xOffset = s.tipDeflectionX || 0;
  const yOffset = s.tipDeflectionY || 0;

  const svgX = 100 + Math.max(-45, Math.min(45, xOffset * 3.5));
  const svgY = 75  - Math.max(-45, Math.min(45, yOffset * 3.5));

  contactG.setAttribute('transform', `translate(${svgX.toFixed(1)} ${svgY.toFixed(1)})`);

  if (coordsTxt) {
    coordsTxt.textContent = `X: ${(xOffset >= 0 ? '+' : '') + xOffset.toFixed(1)}mm · Y: ${(yOffset >= 0 ? '+' : '') + yOffset.toFixed(1)}mm`;
  }

  if (chipEl) {
    let desc = 'Center';
    if (Math.abs(xOffset) < 0.8 && Math.abs(yOffset) < 0.8) desc = 'Center Tip';
    else {
      const vert = yOffset > 0.8 ? 'High' : yOffset < -0.8 ? 'Low' : '';
      const horz = xOffset > 0.8 ? 'Right' : xOffset < -0.8 ? 'Left' : '';
      desc = [vert, horz].filter(Boolean).join(' ') || 'Center';
    }
    chipEl.textContent = desc;
  }
}

function gradeSubFromResult(r) {
  // Generate a descriptive subtitle from real BLE result fields
  const parts = [];
  if (r.straightness >= 90) parts.push('Excellent line through delivery.');
  else if (r.straightness >= 75) parts.push('Good line — minor lateral wobble.');
  else parts.push('Significant lateral wobble detected.');
  if (r.followScore >= 85) parts.push('Very clean follow-through.');
  else if (r.followScore < 65) parts.push('Jerky follow-through — stay down longer.');
  if (r.stayDownMs != null && r.stayDownMs < 400) parts.push('Lifted out early — hold position until the white stops.');
  else if (r.stayDownMs != null && r.stayDownMs >= 1200) parts.push('Excellent stay-down discipline.');
  if (r.pauseTimeMs < 150) parts.push('Rushed pause — slow down at backstroke.');
  return parts.join(' ') || subFor(r.grade);
}

// Cached SVG/DOM refs for zero-lookup 60fps rAF cue orientation rendering
const _cueGroupEl = document.getElementById('cue-group');
const _pitchTxtEl = document.getElementById('cue-pitch-txt');
const _yawTxtEl   = document.getElementById('cue-yaw-txt');
const _rollTxtEl  = document.getElementById('cue-roll-txt');
const _liveDotEl  = document.querySelector('.chip.is-live .dot');
const _cueRateEl  = document.getElementById('cue-rate-lbl');
const _hdrLatEl   = document.getElementById('hdr-latency');

function updateCueDisplay(pitch, yaw, roll) {
  if (_cueGroupEl) _cueGroupEl.setAttribute('transform', `translate(160 100) rotate(${(pitch || 0).toFixed(1)})`);
  if (_pitchTxtEl) _pitchTxtEl.textContent = `PITCH ${(pitch || 0).toFixed(1)}°`;
  if (_yawTxtEl)   _yawTxtEl.textContent   = `YAW ${(yaw || 0).toFixed(1)}°`;
  if (_rollTxtEl)  _rollTxtEl.textContent  = `ROLL ${(roll || 0).toFixed(1)}°`;
}

// ─── Shot Navigation & History Inspection ───
function viewShotAtIndex(index) {
  const shots = getActiveShots();
  if (shots.length === 0) return;
  currentViewShotIndex = Math.max(0, Math.min(shots.length - 1, index));
  const shot = shots[currentViewShotIndex];
  applyShot(shot, false);
}

function updateNavButtons() {
  const shots = getActiveShots();
  const btnPrev = document.getElementById('btn-prev-shot');
  const btnNext = document.getElementById('btn-next-shot');
  const btnLive = document.getElementById('btn-live-shot');
  const kicker  = document.getElementById('grade-kicker');

  if (!btnPrev || !btnNext) return;

  if (shots.length === 0) {
    btnPrev.disabled = true;
    btnNext.disabled = true;
    if (btnLive) btnLive.style.display = 'none';
    if (kicker) kicker.textContent = 'Last shot · #0';
    return;
  }

  // Prev is older (higher index in newest-first array)
  btnPrev.disabled = (currentViewShotIndex >= shots.length - 1);
  // Next is newer (lower index)
  btnNext.disabled = (currentViewShotIndex <= 0);

  const curShot = shots[currentViewShotIndex];
  if (currentViewShotIndex === 0) {
    if (kicker) kicker.textContent = `Last shot · #${curShot.num}`;
    if (btnLive) btnLive.style.display = 'none';
  } else {
    if (kicker) kicker.textContent = `Shot #${curShot.num} · (${currentViewShotIndex} ago)`;
    if (btnLive) btnLive.style.display = 'inline-flex';
  }

  renderHsBars();
}

// Wire up navigation buttons
const btnPrevShot = document.getElementById('btn-prev-shot');
const btnNextShot = document.getElementById('btn-next-shot');
const btnLiveShot = document.getElementById('btn-live-shot');
if (btnPrevShot) btnPrevShot.addEventListener('click', () => viewShotAtIndex(currentViewShotIndex + 1));
if (btnNextShot) btnNextShot.addEventListener('click', () => viewShotAtIndex(currentViewShotIndex - 1));
if (btnLiveShot) btnLiveShot.addEventListener('click', () => viewShotAtIndex(0));

// ─── History strip bars ───
const hsBars = document.getElementById('hs-bars');
function renderHsBars() {
  if (!hsBars) return;
  hsBars.innerHTML = '';
  const shots = getActiveShots();
  if (shots.length === 0) return;
  const N = shots.length;
  // Shots is newest-first; show chronologically left-to-right (oldest -> newest)
  [...shots].reverse().forEach((s, chronoIdx) => {
    const b = document.createElement('div');
    b.className = 'hs-bar';
    const newestFirstIdx = N - 1 - chronoIdx;
    if (newestFirstIdx === currentViewShotIndex) b.classList.add('is-active');
    b.style.height = Math.max(10, s.overall) + '%';
    b.style.background = gradeColor(s.grade);
    b.title = `Shot #${s.num} · ${s.grade} · ${s.overall} (Click to inspect)`;
    b.addEventListener('click', () => {
      viewShotAtIndex(newestFirstIdx);
    });
    hsBars.appendChild(b);
  });
}

// ─── Session count ───
function updateSessionCount() {
  const el = document.getElementById('session-count');
  if (el) el.textContent = getActiveShots().length;
  updateNavButtons();
}

// ─── Toast ───
function showToast(g) {
  const t  = document.getElementById('shot-toast');
  const tg = document.getElementById('toast-grade');
  if (!t || !tg) return;
  tg.textContent = g;
  t.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { t.hidden = true; }, 2400);
}

// ─── Simulate shot button ───
const btnFire  = document.getElementById('btn-fire');
const btnClear = document.getElementById('btn-clear');

btnFire.addEventListener('click', () => {
  const pid   = activePlayerId;
  const shots = mockShots[pid - 1];
  const allShots = getActiveShots();
  const nextNum = allShots.length > 0 ? Math.max(...allShots.map(x => x.num || 0)) + 1 : 1;
  const s = makeMockShot(nextNum);
  shots.push(s);
  savePlayerShots(pid);
  applyShot(s);
  updateSessionCount();
  resetHistory();
  // Broadcast compact simulated shot over Relay + Local Bus so OBS overlays & Commentator update instantly
  relaySend({ type: 'shotStart', playerId: pid });
  relaySend({
    type:       'shot',
    playerId:   pid,
    playerName: players[pid - 1]?.name || `Player ${pid}`,
    data:       compactShotForRelay(s),
  });
});

btnClear.addEventListener('click', () => {
  const pid = activePlayerId;
  mockShots[pid - 1] = [];
  prevMetrics = null;
  currentViewShotIndex = 0;
  clearPlayer(pid);          // also clears players[pid-1].shots and emits poolgod:cleared
  try { localStorage.removeItem(`poolgod-shots-p${pid}`); } catch (_) {}
  updateSessionCount();
  renderHsBars();
  // Reset hero
  const gradeBadge = document.getElementById('grade-badge');
  if (gradeBadge) { gradeBadge.dataset.grade = ''; gradeBadge.textContent = '—'; }
  const gradeScore = document.getElementById('grade-score');
  if (gradeScore) gradeScore.textContent = '—';
  const gradeSub = document.getElementById('grade-sub');
  if (gradeSub) gradeSub.textContent = 'Session cleared. Simulate or connect.';
  resetHistory();
});

// ─── Connect / Disconnect button ───
const btnConn = document.getElementById('btn-conn');
btnConn.addEventListener('click', async () => {
  const pid = activePlayerId;
  const player = players[pid - 1];
  if (player.connected) {
    try { await disconnectPlayer(pid); } catch (e) { console.error(e); }
  } else {
    try {
      await connectPlayer(pid);
    } catch (e) {
      alert('Connection failed: ' + e.message);
    }
  }
});

// ─── BLE Events ───

// poolgod:connected
window.addEventListener('poolgod:connected', (e) => {
  const { playerId } = e.detail;
  if (playerId !== activePlayerId) return;
  const connDot  = document.getElementById('conn-dot');
  const connText = document.getElementById('conn-text');
  if (connDot)  connDot.classList.add('is-online');
  if (connText) connText.textContent = 'Connected';
  const connLabel = btnConn.querySelector('.btn-label');
  if (connLabel) connLabel.textContent = 'Disconnect'; else btnConn.textContent = 'Disconnect';
  btnConn.classList.add('is-connected');
  const tab = document.querySelector(`.player-tab[data-player="${playerId}"] .dot`);
  if (tab) tab.classList.add('is-online');
  // Initialise the shot state indicator
  setCueStateDisplay('idle', '● READY', 'var(--good)', 'oklch(0.62 0.13 155 / 0.06)');
});

// poolgod:disconnected
window.addEventListener('poolgod:disconnected', (e) => {
  const { playerId } = e.detail;
  if (playerId !== activePlayerId) return;
  const connDot  = document.getElementById('conn-dot');
  const connText = document.getElementById('conn-text');
  if (connDot)  connDot.classList.remove('is-online');
  if (connText) connText.textContent = 'Disconnected';
  const discLabel = btnConn.querySelector('.btn-label');
  if (discLabel) discLabel.textContent = 'Connect'; else btnConn.textContent = 'Connect';
  btnConn.classList.remove('is-connected');
  const tab = document.querySelector(`.player-tab[data-player="${playerId}"] .dot`);
  if (tab) tab.classList.remove('is-online');
  setCueStateDisplay('idle', '— CONNECT SENSOR —', 'var(--fg-muted)', 'transparent');
});

// poolgod:battery
window.addEventListener('poolgod:battery', (e) => {
  const { playerId, level } = e.detail;
  if (playerId !== activePlayerId) return;
  const battEl = document.getElementById('batt-pct');
  if (battEl) battEl.textContent = level + '%';
});

// ─── Cue state indicator helpers ─────────────────────────────────────────────
let _cueStateTimer = null;
function setCueStateDisplay(state, label, colorVar, bgFill) {
  const txt = document.getElementById('cue-state-txt');
  const bg  = document.getElementById('cue-state-bg');
  if (!txt) return;
  txt.textContent = label;
  txt.setAttribute('fill', colorVar);
  txt.setAttribute('font-size', state === 'detecting' ? '18' : '14');
  if (bg) bg.setAttribute('fill', bgFill);
  txt.setAttribute('data-state', state);
}

// poolgod:cueState — update shot-lifecycle indicator in the cue orientation card
window.addEventListener('poolgod:cueState', (e) => {
  if (e.detail.playerId !== activePlayerId) return;
  clearTimeout(_cueStateTimer);
  switch (e.detail.state) {
    case 'idle':
      setCueStateDisplay('idle', '● READY', 'var(--good)', 'oklch(0.62 0.13 155 / 0.06)');
      break;
    case 'upright':
      setCueStateDisplay('upright', '⏸ UPRIGHT', 'var(--fg-muted)', 'oklch(0.40 0.05 250 / 0.06)');
      break;
    case 'detecting':
      setCueStateDisplay('detecting', '⚡ SHOT!', 'var(--good)', 'oklch(0.62 0.13 155 / 0.18)');
      break;
    case 'analyzing':
      setCueStateDisplay('analyzing', '◌ ANALYSING…', 'var(--accent)', 'oklch(0.55 0.18 250 / 0.10)');
      break;
  }
});

// Compact wire payload for OBS overlays & Commentator Studio:
// Strips heavy 250-sample trace arrays (~10 KB -> ~550 B, ~94% smaller)
// to minimize JSON.stringify, WebSocket framing, and OBS parse latency.
function compactShotForRelay(s) {
  if (!s) return s;
  return {
    num: s.num,
    overall: s.overall,
    grade: s.grade,
    speedMs: s.speedMs,
    speedKmh: s.speedKmh,
    straightness: s.straightness,
    spinScore: s.spinScore,
    followScore: s.followScore,
    levelScore: s.levelScore,
    pauseTimeMs: s.pauseTimeMs,
    backstrokeCm: s.backstrokeCm,
    followThruCm: s.followThruCm,
    impactRoll: s.impactRoll,
    stayDownMs: s.stayDownMs,
    stayDownScore: s.stayDownScore,
    rhythmRatio: s.rhythmRatio,
    featherCount: s.featherCount,
    maxLateralDevMm: s.maxLateralDevMm,
    deliveryDurationMs: s.deliveryDurationMs,
    backswingDurationMs: s.backswingDurationMs,
    followDurationMs: s.followDurationMs,
    sampleHz: s.sampleHz,
    timestamp: s.timestamp,
  };
}

// poolgod:sample — coalesce 50/100 Hz BLE orientation updates into requestAnimationFrame
// so BLE notification callbacks return in < 0.05 ms without blocking shot detection.
let _rxPulseTimer = null;
let _pendingSample = null;
let _sampleRafId = 0;

function flushSampleFrame() {
  _sampleRafId = 0;
  const s = _pendingSample;
  if (!s) return;
  _pendingSample = null;
  updateCueDisplay(s.pitch || 0, s.yaw || 0, s.roll || 0);
  if (_cueRateEl && s.sampleHz) {
    _cueRateEl.textContent = `Live · ${s.sampleHz} Hz`;
  }
  if (_liveDotEl) {
    _liveDotEl.classList.add('is-rx');
    clearTimeout(_rxPulseTimer);
    _rxPulseTimer = setTimeout(() => _liveDotEl.classList.remove('is-rx'), 120);
  }
}

window.addEventListener('poolgod:sample', (e) => {
  if (e.detail.playerId !== activePlayerId) return;
  _pendingSample = e.detail;
  if (!_sampleRafId) _sampleRafId = requestAnimationFrame(flushSampleFrame);
});

// poolgod:shotEnd — relay FIRST (ultra-low latency), then paint dashboard, then idle-save
window.addEventListener('poolgod:shotEnd', (e) => {
  const { playerId, result } = e.detail;
  // 1. Broadcast compact payload immediately BEFORE local DOM repaints
  relaySend({
    type:       'shot',
    playerId,
    playerName: players[playerId - 1]?.name || `Player ${playerId}`,
    data:       compactShotForRelay(result),
  });
  // 2. Defer localStorage persistence off the critical frame
  savePlayerShots(playerId);
  if (playerId !== activePlayerId) return;
  // 3. Paint local dashboard
  applyShot(result, true);
  updateSessionCount();
  resetHistory();
});

// poolgod:stayDownLive — real-time stay down hold updates
window.addEventListener('poolgod:stayDownLive', (e) => {
  const { playerId, num, stayDownMs, stayDownScore } = e.detail;
  if (playerId !== activePlayerId) return;

  // Live update the metric card if currently viewing newest shot
  if (currentViewShotIndex === 0) {
    const card = document.querySelector('.metric-card[data-metric="staydown"]');
    if (card) {
      card.querySelector('[data-val]').textContent = stayDownMs;
      card.querySelector('.mc-bar-fill').style.width = stayDownScore + '%';
      card.querySelector('.mc-spark').textContent = stayDownScore;
    }
  }

  // Update in shots cache
  const shots = getActiveShots();
  const shot = shots.find(s => s.num === num);
  if (shot) {
    shot.stayDownMs = stayDownMs;
    shot.stayDownScore = stayDownScore;
    if (shot.radar) shot.radar.stayDown = stayDownScore;
  }
});

// poolgod:stayDownFinal — post-shot stay-down hold finalized
window.addEventListener('poolgod:stayDownFinal', (e) => {
  const { playerId, num, stayDownMs, stayDownScore } = e.detail;
  const shots = getActiveShotsFor(playerId);
  const shot = shots.find(s => s.num === num);
  if (shot) {
    shot.stayDownMs = stayDownMs;
    shot.stayDownScore = stayDownScore;
    if (shot.radar) shot.radar.stayDown = stayDownScore;
  }
  savePlayerShots(playerId);
  relaySend({ type: 'stayDown', playerId, stayDownMs, stayDownScore });
});

// poolgod:cleared
window.addEventListener('poolgod:cleared', (e) => {
  const { playerId } = e.detail;
  if (playerId !== activePlayerId) return;
  renderHsBars();
  updateSessionCount();
});

// ─── History view ───
let historyFilter = 'all';

function resetHistory() {
  const wrap = document.getElementById('history-table');
  if (wrap) delete wrap.dataset.rendered;
}

function gradeMatchesFilter(grade, filter) {
  if (filter === 'all') return true;
  if (filter === 'ab') return grade.startsWith('A') || grade.startsWith('B');
  if (filter === 'cf') return grade.startsWith('C') || grade === 'D' || grade === 'F';
  return true;
}

function renderHistory() {
  const wrap = document.getElementById('history-table');
  if (!wrap) return;
  wrap.innerHTML = '';

  const shots = getActiveShots();
  const filtered = shots.filter(s => gradeMatchesFilter(s.grade, historyFilter));

  if (filtered.length === 0) {
    wrap.innerHTML = `<div class="empty-state">
      <span class="material-symbols-outlined">sports_score</span>
      <span>No shots yet. Simulate one or connect your sensor.</span>
    </div>`;
    return;
  }

  filtered.forEach(s => {
    const r = document.createElement('div');
    r.className = 'ht-row';
    const rollStr = s.impactRoll != null ? ((s.impactRoll >= 0 ? '+' : '') + (+s.impactRoll).toFixed(1) + '°') : '—';
    const time = s.timestamp ? new Date(s.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
    r.innerHTML = `
      <div class="ht-num">#${String(s.num).padStart(2, '0')}</div>
      <div class="ht-grade" data-grade="${badgeGrade(s.grade)}">${s.grade}</div>
      <div>
        <div style="font-weight:600;font-size:14px">Shot ${s.num} · score ${s.overall}</div>
        <div class="ht-time">${time}</div>
      </div>
      <div class="ht-cell"><div class="k">Speed</div><div class="v">${s.speedMs != null ? (+s.speedMs).toFixed(1) + ' m/s' : '—'}</div></div>
      <div class="ht-cell"><div class="k">Straight</div><div class="v">${s.straightness != null ? s.straightness + '%' : '—'}</div></div>
      <div class="ht-cell"><div class="k">Smooth</div><div class="v">${s.followScore != null ? s.followScore + '%' : '—'}</div></div>
      <div class="ht-cell"><div class="k">Stay down</div><div class="v">${s.stayDownMs != null ? s.stayDownMs + ' ms' : '—'}</div></div>
      <div class="ht-cell"><div class="k">Pause</div><div class="v">${s.pauseTimeMs != null ? s.pauseTimeMs + ' ms' : '—'}</div></div>
      <div class="ht-cell"><div class="k">Twist</div><div class="v">${rollStr}</div></div>
    `;
    wrap.appendChild(r);
  });
}

// History filter seg buttons
document.querySelectorAll('#history-filter .seg-i').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#history-filter .seg-i').forEach(b => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    historyFilter = btn.dataset.filter || 'all';
    resetHistory();
    renderHistory();
  });
});

// ─── Compare view ───
const cmpA = document.getElementById('cmp-a');
const cmpB = document.getElementById('cmp-b');

function fillCompareSelects() {
  const shots = getActiveShots();
  [cmpA, cmpB].forEach((sel, idx) => {
    const prev = sel.value;
    sel.innerHTML = '';
    if (shots.length === 0) {
      sel.innerHTML = '<option>No shots yet</option>';
      return;
    }
    shots.forEach(s => {
      const o = document.createElement('option');
      o.value = s.num;
      o.textContent = `#${String(s.num).padStart(2, '0')} · ${s.grade} · ${s.overall}/100`;
      sel.appendChild(o);
    });
    // Default: A picks newest, B picks second newest
    sel.selectedIndex = idx === 0 ? 0 : Math.min(1, sel.options.length - 1);
  });
}

function drawCompareTable() {
  const shots = getActiveShots();
  const a = shots.find(s => s.num == cmpA.value) || shots[0];
  const b = shots.find(s => s.num == cmpB.value) || shots[shots.length - 1] || shots[0];
  if (!a || !b) return;

  const fields = [
    { k: 'overall',      label: 'Score',          unit: '/100', better: 'high' },
    { k: 'speedMs',      label: 'Cue speed',       unit: 'm/s',  better: 'high' },
    { k: 'straightness', label: 'Straightness',    unit: '%',    better: 'high' },
    { k: 'followScore',  label: 'Smoothness',      unit: '%',    better: 'high' },
    { k: 'stayDownMs',   label: 'Stay down',       unit: 'ms',   better: 'high' },
    { k: 'pauseTimeMs',  label: 'Pause',           unit: 'ms',   better: 'high' },
    { k: 'backstrokeCm', label: 'Backstroke',      unit: 'cm',   better: 'mid' },
    { k: 'followThruCm', label: 'Follow-through',  unit: 'cm',   better: 'high' },
    { k: 'impactRoll',   label: 'Wrist twist',     unit: '°',    better: 'low-abs' },
  ];

  const wrap = document.getElementById('compare-table');
  wrap.innerHTML = '';

  fields.forEach(f => {
    const va = a[f.k];
    const vb = b[f.k];
    if (va == null || vb == null) return;
    const da = f.better === 'low-abs' ? Math.abs(va) : va;
    const db = f.better === 'low-abs' ? Math.abs(vb) : vb;
    const better = f.better === 'low-abs'
      ? (da < db ? 'a' : da > db ? 'b' : 'tie')
      : (va > vb ? 'a' : va < vb ? 'b' : 'tie');
    const diff = vb - va;
    const fmt  = n => typeof n === 'number' ? (Number.isInteger(n) ? n : (+n).toFixed(1)) : n;

    const row = document.createElement('div');
    row.className = 'cmp-row';
    row.innerHTML = `
      <div class="cmp-cell ${better === 'a' ? 'is-better' : ''}">
        <span class="cmp-name">Shot A</span>
        <span class="cmp-val">${fmt(va)}<span style="font-size:14px;color:var(--fg-dim);font-weight:500">${f.unit}</span></span>
      </div>
      <div class="cmp-cell center">
        <span class="cmp-name">${f.label}</span>
        <span class="cmp-delta ${diff > 0 ? 'pos' : diff < 0 ? 'neg' : 'neu'}">
          ${diff === 0 ? '—' : (diff > 0 ? '+' : '') + fmt(diff)}
        </span>
      </div>
      <div class="cmp-cell right ${better === 'b' ? 'is-better' : ''}">
        <span class="cmp-name">Shot B</span>
        <span class="cmp-val">${fmt(vb)}<span style="font-size:14px;color:var(--fg-dim);font-weight:500">${f.unit}</span></span>
      </div>
    `;
    wrap.appendChild(row);
  });
}

function renderCompare() {
  fillCompareSelects();
  if (getActiveShots().length >= 2) drawCompareTable();
}

cmpA.addEventListener('change', drawCompareTable);
cmpB.addEventListener('change', drawCompareTable);

// ─── Progress view ───
let currentProgressRange = '7'; // '7' | '30' | 'all'

function getFilteredProgressShots() {
  const shots = getActiveShots();
  if (currentProgressRange === 'all') return shots;
  const days = parseInt(currentProgressRange, 10) || 7;
  const cutoff = Date.now() - days * 86400 * 1000;
  return shots.filter(s => !s.timestamp || s.timestamp >= cutoff);
}

function updateProgressStats() {
  const shots = getFilteredProgressShots();
  const psTotal  = document.getElementById('ps-total');
  const psAvg    = document.getElementById('ps-avg');
  const psStreak = document.getElementById('ps-streak');
  const psBest   = document.getElementById('ps-best');

  if (psTotal)  psTotal.textContent  = shots.length;
  if (psAvg)    psAvg.textContent    = shots.length ? Math.round(shots.reduce((s, x) => s + x.overall, 0) / shots.length) : '—';
  if (psBest)   psBest.textContent   = shots.length ? Math.max(...shots.map(x => x.overall)) : '—';

  // Best A-grade streak (shots are newest-first, reverse for chronological)
  let streak = 0, best = 0;
  [...shots].reverse().forEach(s => {
    if (s.grade.startsWith('A')) { streak++; best = Math.max(best, streak); }
    else streak = 0;
  });
  if (psStreak) psStreak.textContent = best;

  // Personal records
  if (shots.length > 0) {
    const bestScore = shots.reduce((a, b) => a.overall > b.overall ? a : b);
    const prScore   = document.getElementById('pr-score');
    const prScoreD  = document.getElementById('pr-score-d');
    if (prScore)  prScore.textContent  = bestScore.overall;
    if (prScoreD) prScoreD.textContent = bestScore.timestamp ? new Date(bestScore.timestamp).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }) : '—';

    const bestStraight = shots.reduce((a, b) => (a.straightness || 0) > (b.straightness || 0) ? a : b);
    const prStraight   = document.getElementById('pr-straight');
    const prStraightD  = document.getElementById('pr-straight-d');
    if (prStraight)  prStraight.textContent  = (bestStraight.straightness || '—') + '%';
    if (prStraightD) prStraightD.textContent = bestStraight.timestamp ? new Date(bestStraight.timestamp).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }) : '—';

    const bestPause = shots.reduce((a, b) => (a.pauseTimeMs || 0) > (b.pauseTimeMs || 0) ? a : b);
    const prPause   = document.getElementById('pr-pause');
    const prPauseD  = document.getElementById('pr-pause-d');
    if (prPause)  prPause.textContent  = (bestPause.pauseTimeMs || '—') + ' ms';
    if (prPauseD) prPauseD.textContent = bestPause.timestamp ? new Date(bestPause.timestamp).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }) : '—';

    const bestSpeed = shots.reduce((a, b) => (a.speedMs || 0) > (b.speedMs || 0) ? a : b);
    const prSpeed   = document.getElementById('pr-speed');
    const prSpeedD  = document.getElementById('pr-speed-d');
    if (prSpeed)  prSpeed.textContent  = (bestSpeed.speedMs != null ? (+bestSpeed.speedMs).toFixed(1) : '—') + ' m/s';
    if (prSpeedD) prSpeedD.textContent = bestSpeed.timestamp ? new Date(bestSpeed.timestamp).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }) : '—';
  }
}

// Progress range buttons (filters shots by 7 days, 30 days, or all time)
document.querySelectorAll('#prog-range .seg-i').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#prog-range .seg-i').forEach(b => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    currentProgressRange = btn.dataset.range || 'all';
    updateProgressStats();
    drawProgressCanvas();
    renderGradeDist(true);
  });
});

// ─── CSS helper ───
function getCss(prop) {
  return getComputedStyle(document.body).getPropertyValue(prop).trim();
}

// ─── Trace canvas (Diagnostics view) ───
const traceShotSelect = document.getElementById('trace-shot-select');
const traceHoverReadout = document.getElementById('trace-hover-readout');
let _traceHoverRatio = null;
let _currentTraceShot = null;

function updateTraceShotSelect() {
  if (!traceShotSelect) return;
  const shots = getActiveShots();
  const currentVal = traceShotSelect.value;
  traceShotSelect.innerHTML = '';
  if (shots.length === 0) {
    traceShotSelect.innerHTML = '<option value="">No shots yet</option>';
    return;
  }
  shots.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s.num;
    opt.textContent = `Shot #${String(s.num).padStart(2, '0')} · ${s.grade} (${s.overall}/100)`;
    traceShotSelect.appendChild(opt);
  });
  if (currentVal && shots.some(s => String(s.num) === String(currentVal))) {
    traceShotSelect.value = currentVal;
  } else {
    traceShotSelect.selectedIndex = 0;
  }
}

if (traceShotSelect) {
  traceShotSelect.addEventListener('change', () => {
    drawTraceCanvas();
  });
}

function updateTraceAxisLabels(totalSec) {
  const axis = document.getElementById('trace-axis');
  if (!axis) return;
  const spans = axis.querySelectorAll('span');
  if (spans.length === 0) return;
  const maxS = Math.max(0.5, totalSec || 2.0);
  spans.forEach((sp, i) => {
    const t = (maxS * i) / (spans.length - 1 || 1);
    sp.textContent = t.toFixed(2) + 's';
  });
}

function drawTraceCanvas() {
  const cv = document.getElementById('trace-canvas');
  if (!cv) return;
  const dpr  = devicePixelRatio || 1;
  const rect = cv.getBoundingClientRect();
  cv.width   = rect.width  * dpr;
  cv.height  = rect.height * dpr;
  const ctx  = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width, H = rect.height;
  ctx.clearRect(0, 0, W, H);

  updateTraceShotSelect();

  const shots = getActiveShots();
  let selectedShot = null;
  if (traceShotSelect && traceShotSelect.value) {
    selectedShot = shots.find(s => String(s.num) === String(traceShotSelect.value));
  }
  if (!selectedShot && shots.length > 0) {
    selectedShot = shots[0];
  }
  _currentTraceShot = selectedShot;

  if (selectedShot && ((selectedShot.tracePos && selectedShot.tracePos.length > 0) || selectedShot.isMock)) {
    drawRealTraceCanvas(ctx, W, H, selectedShot, _traceHoverRatio);
  } else {
    updateTraceAxisLabels(2.0);
    drawMockTraceCanvas(ctx, W, H);
  }
}

function drawRealTraceCanvas(ctx, W, H, shot, hoverRatio = null) {
  const pos  = shot.tracePos || [];
  const vel  = shot.traceVel || [];
  const roll = shot.traceRoll || [];
  const n    = Math.max(pos.length, vel.length, roll.length);
  if (n < 2) return;

  updateTraceAxisLabels((n - 1) * 0.02);

  // 0. Shaded Stroke Phase Regions (Backswing, Pause, Delivery, Follow)
  const idxToX = (idx) => Math.max(0, Math.min(W, (idx / (n - 1)) * W));
  const bsIdx  = shot.backswingStartIdx ?? Math.floor(n * 0.18);
  const psIdx  = shot.pauseStartIdx     ?? Math.floor(n * 0.42);
  const dlIdx  = shot.startDelivIdx     ?? Math.floor(n * 0.55);
  const impIdx = shot.impactIdx         ?? Math.floor(n * 0.70);
  const flIdx  = shot.endFollowIdx      ?? Math.min(n - 1, Math.floor(n * 0.85));

  const phases = [
    { start: bsIdx, end: psIdx, color: 'rgba(139, 92, 246, 0.07)', label: 'BACKSWING' },
    { start: psIdx, end: dlIdx, color: 'rgba(245, 158, 11, 0.09)', label: 'PAUSE' },
    { start: dlIdx, end: impIdx, color: 'rgba(59, 130, 246, 0.09)', label: 'DELIVERY' },
    { start: impIdx, end: flIdx, color: 'rgba(16, 185, 129, 0.08)', label: 'FOLLOW' },
  ];
  ctx.font = '600 9px JetBrains Mono, monospace';
  ctx.textAlign = 'left';
  phases.forEach(p => {
    if (p.end > p.start) {
      const x0 = idxToX(p.start);
      const x1 = idxToX(p.end);
      ctx.fillStyle = p.color;
      ctx.fillRect(x0, 0, x1 - x0, H);
      if (x1 - x0 > 38) {
        ctx.fillStyle = getCss('--fg-faint');
        ctx.fillText(p.label, x0 + 4, 12);
      }
    }
  });

  // Grid
  ctx.strokeStyle = getCss('--border-soft');
  ctx.lineWidth   = 1;
  for (let x = 0; x < W; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  // Zero / Center reference line (dashed)
  ctx.strokeStyle = getCss('--border-soft');
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, H / 2);
  ctx.lineTo(W, H / 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Normalise to canvas
  const maxPos  = Math.max(...pos.map(Math.abs), 0.01);
  const maxVel  = Math.max(...vel.map(Math.abs), 0.01);
  const maxRoll = Math.max(...roll.map(Math.abs), 1.0);

  // 1. Position trace (accent) — Cue position (m -> cm in readout)
  if (pos.length > 0) {
    ctx.strokeStyle = getCss('--accent');
    ctx.lineWidth   = 2;
    ctx.beginPath();
    pos.forEach((v, i) => {
      const x = (i / (pos.length - 1)) * W;
      const y = H / 2 - (v / maxPos) * (H * 0.38);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  // 2. Velocity trace (bad/red) — Velocity (m/s)
  if (vel.length > 0) {
    ctx.strokeStyle = getCss('--bad');
    ctx.lineWidth   = 2;
    ctx.beginPath();
    vel.forEach((v, i) => {
      const x = (i / (vel.length - 1)) * W;
      const y = H / 2 - (v / maxVel) * (H * 0.38);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  // 3. Roll trace (good/green) — Roll (°)
  if (roll.length > 0) {
    ctx.strokeStyle = getCss('--good');
    ctx.lineWidth   = 2;
    ctx.beginPath();
    roll.forEach((v, i) => {
      const x = (i / (roll.length - 1)) * W;
      const y = H / 2 - (v / maxRoll) * (H * 0.38);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  // 4. Impact vertical marker
  if (impIdx > 0 && impIdx < n) {
    const ix = idxToX(impIdx);
    ctx.save();
    ctx.strokeStyle = getCss('--warn');
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(ix, 0);
    ctx.lineTo(ix, H);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = getCss('--warn');
    ctx.font = '700 10px JetBrains Mono, monospace';
    ctx.textAlign = ix > W - 70 ? 'right' : 'left';
    ctx.fillText('⚡ IMPACT', ix + (ix > W - 70 ? -5 : 5), H - 8);
    ctx.restore();
  }

  // 5. Interactive hover crosshair
  if (hoverRatio != null && hoverRatio >= 0 && hoverRatio <= 1) {
    const hx = hoverRatio * W;
    ctx.save();
    ctx.strokeStyle = getCss('--fg-muted');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx, 0);
    ctx.lineTo(hx, H);
    ctx.stroke();
    ctx.restore();
  }
}

// Interactive mouse inspection on #trace-canvas
const traceCanvasEl = document.getElementById('trace-canvas');
if (traceCanvasEl) {
  traceCanvasEl.addEventListener('mousemove', (e) => {
    const rect = traceCanvasEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / (rect.width || 1)));
    _traceHoverRatio = ratio;
    drawTraceCanvas();

    if (traceHoverReadout && _currentTraceShot) {
      const pos  = _currentTraceShot.tracePos || [];
      const vel  = _currentTraceShot.traceVel || [];
      const roll = _currentTraceShot.traceRoll || [];
      const n    = Math.max(pos.length, vel.length, roll.length);
      if (n > 1) {
        const idx = Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1))));
        const tSec = (idx * 0.02).toFixed(2);
        const pCm  = pos[idx] != null ? (pos[idx] * 100).toFixed(1) : '—';
        const vMs  = vel[idx] != null ? (+vel[idx]).toFixed(2) : '—';
        const rDeg = roll[idx] != null ? (+roll[idx]).toFixed(1) : '—';

        const bsIdx  = _currentTraceShot.backswingStartIdx ?? Math.floor(n * 0.18);
        const psIdx  = _currentTraceShot.pauseStartIdx     ?? Math.floor(n * 0.42);
        const dlIdx  = _currentTraceShot.startDelivIdx     ?? Math.floor(n * 0.55);
        const impIdx = _currentTraceShot.impactIdx         ?? Math.floor(n * 0.70);
        const flIdx  = _currentTraceShot.endFollowIdx      ?? Math.min(n - 1, Math.floor(n * 0.85));
        let phase = 'Feather / Address';
        if (idx >= bsIdx && idx < psIdx) phase = 'Backswing';
        else if (idx >= psIdx && idx < dlIdx) phase = 'Pause';
        else if (idx >= dlIdx && idx < impIdx) phase = 'Delivery';
        else if (idx === impIdx) phase = '⚡ Impact';
        else if (idx > impIdx && idx <= flIdx) phase = 'Follow-Through';
        else if (idx > flIdx) phase = 'Stay-Down Hold';

        traceHoverReadout.textContent = `t=${tSec}s [${phase}] · Pos: ${pCm}cm · Vel: ${vMs}m/s · Roll: ${rDeg}°`;
      }
    }
  });

  traceCanvasEl.addEventListener('mouseleave', () => {
    _traceHoverRatio = null;
    drawTraceCanvas();
    if (traceHoverReadout) {
      traceHoverReadout.textContent = 'Hover over trace to inspect sample values';
    }
  });
}

function drawMockTraceCanvas(ctx, W, H) {
  // Grid
  ctx.strokeStyle = getCss('--border-soft');
  ctx.lineWidth   = 1;
  for (let x = 0; x < W; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  const series = [
    { color: getCss('--accent'), amp: 0.32, freq: 1.5, phase: 0 },
    { color: getCss('--bad'),    amp: 0.22, freq: 2.6, phase: 1.1 },
    { color: getCss('--good'),   amp: 0.14, freq: 1.0, phase: 0.4 },
  ];
  series.forEach(s => {
    ctx.strokeStyle = s.color;
    ctx.lineWidth   = 2;
    ctx.beginPath();
    for (let i = 0; i <= W; i++) {
      const t = i / W;
      const y = H / 2 + Math.sin(t * Math.PI * 2 * s.freq + s.phase) * H * s.amp
              + (Math.random() - 0.5) * 4;
      i === 0 ? ctx.moveTo(i, y) : ctx.lineTo(i, y);
    }
    ctx.stroke();
  });
}

// ─── Progress canvas ───
function drawProgressCanvas() {
  const cv = document.getElementById('prog-canvas');
  if (!cv) return;
  const dpr  = devicePixelRatio || 1;
  const rect = cv.getBoundingClientRect();
  cv.width   = rect.width  * dpr;
  cv.height  = rect.height * dpr;
  const ctx  = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width, H = rect.height;
  const padL = 36, padR = 12, padT = 12, padB = 28;
  const w = W - padL - padR;
  const h = H - padT - padB;
  ctx.clearRect(0, 0, W, H);

  // Y gridlines + labels
  ctx.strokeStyle = getCss('--border-soft');
  ctx.lineWidth   = 1;
  ctx.fillStyle   = getCss('--fg-dim');
  ctx.font        = '10px JetBrains Mono';
  ctx.textAlign   = 'right';
  for (let i = 0; i <= 4; i++) {
    const y = padT + (h * i / 4);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillText((100 - i * 25), padL - 6, y + 3);
  }

  const shots = getFilteredProgressShots();

  if (shots.length >= 2) {
    // Real data — newest-first, flip to chronological
    const chrono = [...shots].reverse();
    const N = chrono.length;
    const series = [
      { color: getCss('--accent'), key: 'overall' },
      { color: getCss('--good'),   key: 'straightness' },
      { color: getCss('--warn'),   key: 'followScore' },
    ];

    // X axis labels
    ctx.textAlign = 'center';
    ctx.fillStyle = getCss('--fg-dim');
    const labelStep = Math.max(1, Math.floor(N / 5));
    for (let i = 0; i < N; i += labelStep) {
      const x = padL + (w * i / (N - 1 || 1));
      ctx.fillText('#' + chrono[i].num, x, H - padB + 14);
    }

    series.forEach(s => {
      ctx.strokeStyle = s.color;
      ctx.lineWidth   = 2;
      ctx.beginPath();
      chrono.forEach((shot, i) => {
        const x = padL + (w * i / (N - 1 || 1));
        const v = shot[s.key] || 0;
        const y = padT + h - (v / 100) * h;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      });
      ctx.stroke();
    });
  } else {
    // Mock fallback
    ctx.textAlign = 'center';
    ctx.fillStyle = getCss('--fg-dim');
    for (let i = 0; i <= 5; i++) {
      const x   = padL + (w * i / 5);
      const day = ['30d', '24d', '18d', '12d', '6d', 'today'][i];
      ctx.fillText(day, x, H - padB + 14);
    }
    const mockSeries = [
      { color: getCss('--accent'), base: 80, amp: 8 },
      { color: getCss('--good'),   base: 86, amp: 6 },
      { color: getCss('--warn'),   base: 76, amp: 9 },
    ];
    const N = 30;
    mockSeries.forEach((s, idx) => {
      ctx.strokeStyle = s.color;
      ctx.lineWidth   = 2;
      ctx.beginPath();
      let prev = s.base;
      for (let i = 0; i < N; i++) {
        const x = padL + (w * i / (N - 1));
        const v = s.base + Math.sin(i * 0.4 + idx) * s.amp + (i / N) * 4 + (Math.random() - 0.5) * 1.5;
        prev = prev * 0.7 + v * 0.3;
        const y = padT + h - (prev / 100) * h;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    });
  }

  drawScatterCanvas();
}

// ─── Pro Telemetry: Power-Control Frontier Scatter Canvas ─────────────────
function drawScatterCanvas() {
  const cv = document.getElementById('scatter-canvas');
  if (!cv) return;
  const dpr  = devicePixelRatio || 1;
  const rect = cv.getBoundingClientRect();
  cv.width   = rect.width  * dpr;
  cv.height  = rect.height * dpr;
  const ctx  = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width, H = rect.height;
  ctx.clearRect(0, 0, W, H);

  const padL = 35, padR = 15, padT = 12, padB = 22;
  const w = W - padL - padR;
  const h = H - padT - padB;

  // Horizontal Grid lines & Y-axis labels
  ctx.strokeStyle = getCss('--border-soft');
  ctx.lineWidth   = 1;
  for (let i = 0; i <= 3; i++) {
    const y = padT + (h * i / 3);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillStyle = getCss('--fg-dim');
    ctx.font      = '9px var(--font-mono)';
    ctx.textAlign = 'right';
    ctx.fillText(`${100 - i * 25}%`, padL - 5, y + 3);
  }

  // X axis labels (Speed: 1 to 5 m/s)
  ctx.textAlign = 'center';
  for (let s = 1; s <= 5; s++) {
    const x = padL + ((s - 1) / 4) * w;
    ctx.fillText(`${s}m/s`, x, H - 4);
  }

  const shots = getFilteredProgressShots();
  if (shots.length === 0) {
    ctx.fillStyle = getCss('--fg-dim');
    ctx.textAlign = 'center';
    ctx.font      = '11px var(--font-mono)';
    ctx.fillText('Play shots to view power-to-accuracy curve', W / 2, H / 2);
    return;
  }

  // Plot scatter points
  shots.forEach(s => {
    const speed = Math.max(1, Math.min(5, s.speedMs || 2.5));
    const straight = Math.max(0, Math.min(100, s.straightness || 70));
    const x = padL + ((speed - 1) / 4) * w;
    const y = padT + h - (straight / 100) * h;

    ctx.fillStyle   = gradeColor(s.grade);
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fill();
  });
}

// ─── Grade distribution ───
function renderGradeDist(force = false) {
  const wrap = document.getElementById('grade-dist');
  if (!wrap) return;
  if (wrap.dataset.rendered && !force) return;
  wrap.dataset.rendered = '1';
  wrap.innerHTML = '';

  const shots = getFilteredProgressShots();
  let dist;

  if (shots.length > 0) {
    const counts = { 'A': 0, 'B': 0, 'C': 0, 'D': 0, 'F': 0 };
    shots.forEach(s => {
      const base = s.grade.charAt(0);
      if (base in counts) counts[base]++;
      else if (s.grade === 'F') counts['F']++;
    });
    dist = Object.entries(counts).map(([g, c]) => ({ g, pct: Math.round((c / shots.length) * 100) }));
  } else {
    dist = [
      { g: 'A', pct: 0 }, { g: 'B', pct: 0 },
      { g: 'C', pct: 0 }, { g: 'D', pct: 0 }, { g: 'F', pct: 0 },
    ];
  }

  dist.forEach(d => {
    const r = document.createElement('div');
    r.className = 'gd-row';
    r.innerHTML = `
      <div class="gd-letter" style="color:${gradeColor(d.g)}">${d.g}</div>
      <div class="gd-bar"><div class="gd-bar-fill" style="width:${d.pct}%;background:${gradeColor(d.g)}"></div></div>
      <div class="gd-pct">${d.pct}%</div>
    `;
    wrap.appendChild(r);
  });
}

// ─── Resize handler ───
window.addEventListener('resize', () => {
  if (document.getElementById('view-trace').classList.contains('is-active'))    drawTraceCanvas();
  if (document.getElementById('view-progress').classList.contains('is-active')) {
    drawProgressCanvas();
    drawScatterCanvas();
  }
});

// ═══════════════════════════════════════════════════════
// METRIC INFO POPOVER
// ═══════════════════════════════════════════════════════
const METRIC_INFO = {
  speed: {
    icon: 'speed',
    title: 'Cue Speed',
    body: 'Peak velocity of the cue tip at the exact moment of contact with the cue ball, measured by integrating accelerometer data (with zero-velocity update anchoring at the backstroke pause). Reflects the power applied to the shot and how efficiently energy was transferred through a clean delivery.',
    bad:  'Below 1.5 m/s may indicate a tentative, decelerating stroke',
    good: 'Varies by shot: control shots 1.5–3 m/s · power shots 4–8 m/s',
  },
  straightness: {
    icon: 'straighten',
    title: 'Straightness',
    body: 'Lateral angular and millimeter deviation of the cue during the delivery stroke, measured from the gyroscope and lateral accelerometer axes. A straight cue action is the single most important factor in potting — any side-to-side wobble throws the tip contact point offline before impact.',
    bad:  'Below 70% — significant wobble, tip contact will be inconsistent',
    good: '85%+ is excellent · 90%+ is tour-level precision',
  },
  smoothness: {
    icon: 'network_check',
    title: 'Smoothness',
    body: 'How clean the cue\'s deceleration is in the moments after impact. A player who "snatches" or arrests their stroke will produce a spike in jerk (rate of acceleration change) — this metric penalises that. Clean follow-through means the cue continues to decelerate naturally after contact.',
    bad:  'Below 65% — stroke is being stopped rather than completed',
    good: '80%+ is clean · 90%+ means very natural follow-through',
  },
  staydown: {
    icon: 'accessibility_new',
    title: 'Stay Down',
    body: 'Time from impact until the cue begins significant angular movement — i.e., how long you hold your shooting position before lifting out. Detected via the vertical and horizontal rotation axes of the gyroscope (threshold: 15°/s). Players who come up early can drag the cue off line mid-strike and disturb the bridge hand.',
    bad:  'Below 400 ms — lifting before the cue ball reaches the object ball',
    good: '1 000 ms+ is excellent · 1 500 ms+ shows full discipline',
  },
  pause: {
    icon: 'pause_circle',
    title: 'Pause Time',
    body: 'How long the cue rests completely stationary at the furthest point of the backstroke before the delivery begins. A deliberate pause allows the body to settle, confirms aim, and ensures the delivery is driven from rest rather than from a reversal of momentum — which reduces timing errors significantly.',
    bad:  'Below 150 ms — stroke is rushed, delivery starts before the body settles',
    good: '200–500 ms is the sweet spot for most shots',
  },
  backstroke: {
    icon: 'arrow_back',
    title: 'Backstroke',
    body: 'Physical distance the cue travels back from the address position to the furthest point of the backstroke, calculated from double-integrated accelerometer data. Backstroke length determines the power arc available and must be proportional to the shot\'s required speed. Inconsistent backstroke length is a common cause of variable potting.',
    bad:  'Below 10 cm limits power and follow-through potential',
    good: '15–22 cm for most shots · 25 cm+ for power shots',
  },
  follow: {
    icon: 'arrow_forward',
    title: 'Follow-Through',
    body: 'Distance the cue travels forward past the point of impact. Follow-through is a consequence, not a cause — if the cue decelerates before contact, follow-through will be short. A full follow-through is evidence the cue was still accelerating at impact. It also ensures the cue tip does not pull away from the ball prematurely on soft shots.',
    bad:  'Below 10 cm suggests deceleration into the ball',
    good: 'At least equal to backstroke distance · 15–25 cm typical',
  },
  level: {
    icon: 'straighten',
    title: 'Cue Level',
    body: 'Roll angle of the cue at the exact moment of contact (relative to your calibrated 0° baseline). A tilted cue shifts the tip contact point away from centre, imparting unintended side-spin (swerve) on the cue ball.',
    bad:  'Beyond ±8° will noticeably curve the cue ball',
    good: '±2° is excellent · ±5° is acceptable for most shots',
  },
  spin: {
    icon: 'rotate_right',
    title: 'Spin Control',
    body: 'Rotation of the cue around its own long axis during delivery — measured on the gyroscope\'s X axis. Any inadvertent roll of the wrist or forearm during the stroke rotates the tip contact point, transferring unwanted side-spin that the player has not consciously applied. This is the hardest fault to feel and one of the most damaging.',
    bad:  'Beyond ±5° will produce unintended side-spin on most shots',
    good: '±2° or less is excellent · ±3° is acceptable',
  },
};

// ─── Popover logic ───
const metricPop   = document.getElementById('metric-pop');
const mipTitle    = document.getElementById('mip-title');
const mipIcon     = document.getElementById('mip-icon');
const mipBody     = document.getElementById('mip-body');
const mipBad      = document.getElementById('mip-bad');
const mipGood     = document.getElementById('mip-good');
let   mipOpenBtn  = null;

function closeMip() {
  metricPop.hidden = true;
  if (mipOpenBtn) { mipOpenBtn.classList.remove('is-open'); mipOpenBtn = null; }
}

function openMip(btn, key) {
  const info = METRIC_INFO[key];
  if (!info) return;
  if (mipOpenBtn === btn) { closeMip(); return; }  // toggle off
  closeMip();
  mipOpenBtn = btn;
  btn.classList.add('is-open');
  mipIcon.textContent  = info.icon;
  mipTitle.textContent = info.title;
  mipBody.textContent  = info.body;
  mipBad.textContent   = info.bad;
  mipGood.textContent  = info.good;
  metricPop.hidden = false;

  // Position below the button, horizontally aligned, clamped to viewport
  const br  = btn.getBoundingClientRect();
  const pr  = metricPop.getBoundingClientRect();
  const vw  = window.innerWidth;
  let left  = br.left - 20;                          // arrow at ~24px from left edge
  let top   = br.bottom + 10;
  if (left + pr.width > vw - 12) left = vw - pr.width - 12;
  if (left < 8) left = 8;
  const arrowLeft = Math.max(10, br.left - left + br.width / 2 - 5);
  metricPop.style.left = left + 'px';
  metricPop.style.top  = top  + 'px';
  metricPop.querySelector('.mip-arrow').style.left = arrowLeft + 'px';
}

document.querySelectorAll('.mc-help[data-metric-key]').forEach(btn => {
  btn.addEventListener('click', (e) => { e.stopPropagation(); openMip(btn, btn.dataset.metricKey); });
});
document.getElementById('mip-close').addEventListener('click', closeMip);
document.addEventListener('click', (e) => {
  if (!metricPop.hidden && !metricPop.contains(e.target)) closeMip();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMip(); });

// ─── OBS relay & Zero-Config BroadcastChannel ─────────────────────────────────
// Forwards shot events from app.js to both the local BroadcastChannel('poolgod_relay')
// (instant zero-config cross-tab sync with Commentator & OBS Overlay tabs — $0 server cost)
// and optionally the WebSocket relay server (local ws://localhost:8182 or Cloudflare DO).
//
// Scalability & Hibernation Design:
//   - Solo visitors on HTTPS (poolgod.fyi) do NOT open a cloud Durable Object WebSocket
//     unless `?room=` or `?relay=` is in the URL, or the user enables "Cloud OBS Relay"
//     in Settings. Localhost/LAN dev servers still auto-connect to ws://localhost:8182.
//   - Cloud WebSockets never send 3s JS-waking JSON pings; instead they use zero-wake
//     `'hb'` auto-response frames every 45s so Cloudflare Durable Objects hibernate
//     between shots (0 GB-s idle cost) and only measure RTT on connect + right after shots.
let obsWs = null;
let _obsReconnectTimer = null;
const bcRelay = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('poolgod_relay') : null;
const _pings = new Set();
const _pageParams = new URLSearchParams(location.search);
let cloudRelayEnabled = (
  _pageParams.has('room') ||
  _pageParams.has('relay') ||
  localStorage.getItem('poolgod-cloud-relay') === 'true'
);

function getConfiguredRelayUrl() {
  const custom = localStorage.getItem('poolgod-relay-url');
  return (custom && custom.trim()) ? custom.trim() : defaultRelayUrl();
}

function isCloudRelayUrl(url) {
  return typeof url === 'string' && url.startsWith('wss://');
}

function shouldConnectWebSocket() {
  const url = getConfiguredRelayUrl();
  if (!isCloudRelayUrl(url)) return true; // Local/LAN ws:// relay has zero cloud cost
  return cloudRelayEnabled;
}

function updateRelayStatusChip(stateText) {
  const chip = document.getElementById('relay-status-chip');
  if (chip) chip.textContent = stateText;
}

function handleRelayIncoming(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'pong' && typeof msg.t0 === 'number') {
    const rtt = Math.max(0, Date.now() - msg.t0);
    _pings.delete(msg.t0);
    dashboardLatency.record('relay RTT (dash→relay→OBS→dash)', rtt);
    dashboardLatency.record('  └ implied one-way', rtt / 2);
    if (_hdrLatEl) _hdrLatEl.textContent = `${Math.round(rtt / 2)} ms`;
  }
}

if (bcRelay) {
  bcRelay.onmessage = (ev) => handleRelayIncoming(ev.data);
}

function onRelayMessage(ev) {
  if (ev.data === 'hb') return; // Zero-wake Cloudflare DO auto-response heartbeat
  let msg;
  try { msg = JSON.parse(ev.data); } catch (_) { return; }
  handleRelayIncoming(msg);
}

function disconnectOBS() {
  clearTimeout(_obsReconnectTimer);
  _obsReconnectTimer = null;
  if (obsWs) {
    try { obsWs.onclose = null; obsWs.onerror = null; obsWs.close(); } catch (_) {}
    obsWs = null;
  }
  updateRelayStatusChip('Local Bus Only');
}

function sendSingleWsPing() {
  if (obsWs?.readyState !== 1) return;
  const t0 = Date.now();
  if (_pings.size > 50) _pings.clear();
  _pings.add(t0);
  try { obsWs.send(JSON.stringify({ type: 'ping', t0, msgId: `ping-${t0}` })); } catch (_) {}
}

function connectOBS() {
  clearTimeout(_obsReconnectTimer);
  _obsReconnectTimer = null;
  if (obsWs) {
    try { obsWs.onclose = null; obsWs.onerror = null; obsWs.close(); } catch (_) {}
    obsWs = null;
  }
  if (!shouldConnectWebSocket()) {
    updateRelayStatusChip('Local Bus Only');
    return;
  }
  if (document.hidden) return; // Don't open/reconnect sockets while tab is hidden

  const url = getConfiguredRelayUrl();
  const isCloud = isCloudRelayUrl(url);
  const t0 = dashboardLatency.stamp();
  updateRelayStatusChip(isCloud ? 'Connecting Cloud…' : 'Connecting Local…');
  try {
    obsWs = new WebSocket(url);
    obsWs.onopen = () => {
      dashboardLatency.record('relay connect (trainer→relay)', dashboardLatency.since(t0));
      updateRelayStatusChip(isCloud ? 'Cloud Relay Live' : 'Local Relay Live');
      console.log(`[PoolGod] Relay connected: ${url}`);
      // Measure initial RTT once on connect (does not block DO hibernation afterwards)
      sendSingleWsPing();
    };
    obsWs.onmessage = onRelayMessage;
    obsWs.onerror = () => { /* gracefully ignore if local relay is off */ };
    obsWs.onclose = () => {
      obsWs = null;
      updateRelayStatusChip('Local Bus Only');
      if (shouldConnectWebSocket() && !document.hidden) {
        _obsReconnectTimer = setTimeout(connectOBS, 5000);
      }
    };
  } catch (_) {
    updateRelayStatusChip('Local Bus Only');
  }
}
connectOBS();

// Reconnect cleanly when tab returns to foreground (if relay is enabled)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && shouldConnectWebSocket() && !obsWs) {
    connectOBS();
  }
});

/** Send a relay message over both BroadcastChannel (instant local) and WebSocket. */
function relaySend(payload) {
  const msg = {
    ...payload,
    t0: Date.now(),
    msgId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  };
  let sent = false;
  if (bcRelay) {
    try { bcRelay.postMessage(msg); sent = true; } catch (_) {}
  }
  if (obsWs?.readyState === 1) {
    const t0 = dashboardLatency.stamp();
    obsWs.send(JSON.stringify(msg));
    dashboardLatency.record('relay send (stringify+ws)', dashboardLatency.since(t0));
    sent = true;
    // Piggyback a single RTT check right after a shot while the DO is already awake
    if (payload.type === 'shot') sendSingleWsPing();
  }
  return sent;
}

window.addEventListener('poolgod:shotStart', ({ detail: d }) => {
  relaySend({ type: 'shotStart', playerId: d.playerId });
});

// Note: poolgod:shotEnd relay broadcast now runs FIRST inside the primary shotEnd
// listener above (with compactShotForRelay) so WebSocket publish never waits for DOM paints.

window.addEventListener('poolgod:battery', ({ detail: d }) => {
  relaySend({ type: 'battery', data: d });
});

// Local BroadcastChannel RTT ping (zero server cost) every 5s when visible;
// Cloud WebSocket uses zero-wake `'hb'` auto-response every 45s so DO hibernates cleanly.
function pingLocalBus() {
  if (document.hidden || !bcRelay) return;
  const t0 = Date.now();
  if (_pings.size > 50) _pings.clear();
  _pings.add(t0);
  try { bcRelay.postMessage({ type: 'ping', t0, msgId: `lping-${t0}` }); } catch (_) {}
}
setInterval(pingLocalBus, 5000);

setInterval(() => {
  if (obsWs?.readyState !== 1) return;
  const url = getConfiguredRelayUrl();
  if (isCloudRelayUrl(url)) {
    // Handled at Cloudflare edge by setWebSocketAutoResponse('hb', 'hb') — ZERO DO wakeups!
    try { obsWs.send('hb'); } catch (_) {}
  } else if (!document.hidden) {
    sendSingleWsPing();
  }
}, 45000);

// Periodic console breakdown
setInterval(() => {
  const rows = dashboardLatency.summary();
  if (!rows.length) return;
  console.log('[PoolGod dashboard latency] ' +
    rows.map(r => `${r.stage.split(' (')[0]} mean=${r.mean}ms max=${r.max}ms`).join(' | '));
}, 10000);

// ─── CSV Session Export ───────────────────────────────────────────────────────
function exportSessionCsv() {
  const shots = getActiveShots();
  if (shots.length === 0) {
    alert('No shots in the current session to export.');
    return;
  }
  const pid = activePlayerId;
  const pName = players[pid - 1]?.name || `Player ${pid}`;
  const headers = [
    'Shot',
    'Player',
    'Timestamp',
    'Time',
    'Grade',
    'Score',
    'CueSpeed_ms',
    'CueSpeed_kmh',
    'Straightness_pct',
    'MaxLateralDev_mm',
    'Smoothness_pct',
    'StayDown_ms',
    'PauseTime_ms',
    'Backstroke_cm',
    'FollowThru_cm',
    'WristTwist_deg',
    'CueLevel_pct',
    'RhythmRatio',
    'FeatherCount'
  ];

  const rows = [...shots].reverse().map(s => {
    const dt = s.timestamp ? new Date(s.timestamp) : new Date();
    const timeStr = dt.toISOString();
    const localTime = dt.toLocaleTimeString();
    const speedMs = s.speedMs != null ? (+s.speedMs).toFixed(2) : '';
    const speedKmh = s.speedKmh != null ? (+s.speedKmh).toFixed(1) : (speedMs ? (speedMs * 3.6).toFixed(1) : '');
    const straight = s.straightness ?? '';
    const maxLatMm = s.maxLateralDevMm != null ? (+s.maxLateralDevMm).toFixed(2) : '';
    const smooth = s.followScore ?? '';
    const stayDown = s.stayDownMs ?? '';
    const pause = s.pauseTimeMs ?? '';
    const back = s.backstrokeCm ?? '';
    const follow = s.followThruCm ?? '';
    const twist = s.impactRoll != null ? (+s.impactRoll).toFixed(1) : '';
    const level = s.levelScore ?? '';
    const rhythm = s.rhythmRatio != null ? (+s.rhythmRatio).toFixed(2) : '';
    const feathers = s.featherCount ?? '';
    return [
      s.num,
      `"${pName}"`,
      timeStr,
      `"${localTime}"`,
      s.grade,
      s.overall,
      speedMs,
      speedKmh,
      straight,
      maxLatMm,
      smooth,
      stayDown,
      pause,
      back,
      follow,
      twist,
      level,
      rhythm,
      feathers
    ].join(',');
  });

  const csvContent = [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const dateStr = new Date().toISOString().slice(0, 10);
  a.download = `poolgod-session-p${pid}-${dateStr}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const btnExportTrace = document.getElementById('btn-export-trace');
if (btnExportTrace) btnExportTrace.addEventListener('click', exportSessionCsv);

const btnExportHistory = document.getElementById('btn-export-history');
if (btnExportHistory) btnExportHistory.addEventListener('click', exportSessionCsv);

// ─── Voice Coach, Calibration, Settings Modal & Session Persistence ──────────
const btnVoice       = document.getElementById('btn-voice');
const voiceIcon      = document.getElementById('voice-icon');
const btnCoachVoice  = document.getElementById('btn-coach-voice');
const coachVoiceIcon = document.getElementById('coach-voice-icon');
const coachVoiceLbl  = document.getElementById('coach-voice-lbl');
const chkVoiceCoach  = document.getElementById('chk-voice-coach');
const chkSoundFx     = document.getElementById('chk-sound-fx');

function syncAudioUi() {
  if (btnVoice) btnVoice.classList.toggle('is-active', voiceCoachEnabled);
  if (voiceIcon) voiceIcon.textContent = voiceCoachEnabled ? 'record_voice_over' : 'voice_over_off';
  if (btnCoachVoice) btnCoachVoice.classList.toggle('is-active', voiceCoachEnabled);
  if (coachVoiceIcon) coachVoiceIcon.textContent = voiceCoachEnabled ? 'volume_up' : 'volume_off';
  if (coachVoiceLbl) coachVoiceLbl.textContent = voiceCoachEnabled ? 'Voice: On' : 'Voice: Off';
  if (chkVoiceCoach) chkVoiceCoach.checked = voiceCoachEnabled;
  if (chkSoundFx) chkSoundFx.checked = soundFxEnabled;
}
syncAudioUi();

function toggleVoiceCoach() {
  voiceCoachEnabled = !voiceCoachEnabled;
  localStorage.setItem('poolgod-voice', String(voiceCoachEnabled));
  syncAudioUi();
  if (voiceCoachEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const drill = focusSelect ? focusSelect.value : 'auto-coach';
      const label = (PRACTICE_DRILLS[drill] || PRACTICE_DRILLS['auto-coach']).label;
      const u = new SpeechSynthesisUtterance(`Voice coach on. ${label}.`);
      u.rate = 1.05;
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }
}

if (btnVoice) btnVoice.addEventListener('click', toggleVoiceCoach);
if (btnCoachVoice) btnCoachVoice.addEventListener('click', toggleVoiceCoach);
if (chkVoiceCoach) {
  chkVoiceCoach.addEventListener('change', () => {
    voiceCoachEnabled = chkVoiceCoach.checked;
    localStorage.setItem('poolgod-voice', String(voiceCoachEnabled));
    syncAudioUi();
  });
}
if (chkSoundFx) {
  chkSoundFx.addEventListener('change', () => {
    soundFxEnabled = chkSoundFx.checked;
    localStorage.setItem('poolgod-sfx', String(soundFxEnabled));
    syncAudioUi();
  });
}

// Cue 0° Calibration
const btnCalibrateCue   = document.getElementById('btn-calibrate-cue');
const btnModalCalibrate = document.getElementById('btn-modal-calibrate');
const calOffsetReadout  = document.getElementById('cal-offset-readout');

function runCueCalibration() {
  const cal = calibratePlayer(activePlayerId);
  if (calOffsetReadout && cal) {
    calOffsetReadout.textContent = `Roll: ${cal.rollOffset.toFixed(1)}° · Pitch: ${cal.pitchOffset.toFixed(1)}°`;
  }
  if (btnCalibrateCue) {
    const prevText = btnCalibrateCue.textContent;
    btnCalibrateCue.textContent = 'Zeroed ✓';
    setTimeout(() => { btnCalibrateCue.textContent = prevText; }, 1400);
  }
}
if (btnCalibrateCue)   btnCalibrateCue.addEventListener('click', runCueCalibration);
if (btnModalCalibrate) btnModalCalibrate.addEventListener('click', runCueCalibration);

// Settings Modal
const settingsModal    = document.getElementById('settings-modal');
const btnSettings      = document.getElementById('btn-settings');
const btnSettingsClose = document.getElementById('btn-settings-close');
const inpPlayerName    = document.getElementById('inp-player-name');
const btnSavePlayerName = document.getElementById('btn-save-player-name');
const inpRelayUrl       = document.getElementById('inp-relay-url');
const btnReconnectRelay = document.getElementById('btn-relay-reconnect');
const btnLatencyReset   = document.getElementById('btn-latency-reset');
const chkCloudRelay     = document.getElementById('chk-cloud-relay');
const latencyTbody      = document.getElementById('latency-tbody');

function renderLatencyModalTable() {
  if (!latencyTbody) return;
  const rows = dashboardLatency.summary();
  if (!rows.length) {
    latencyTbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--fg-dim)">No samples recorded yet</td></tr>';
    return;
  }
  latencyTbody.innerHTML = rows.map(r => `
    <tr>
      <td>${r.stage}</td>
      <td>${r.count}</td>
      <td>${r.last} ms</td>
      <td>${r.mean} ms</td>
      <td>${r.min} ms</td>
      <td>${r.max} ms</td>
    </tr>
  `).join('');
}

function openSettingsModal() {
  if (!settingsModal) return;
  const p = players[activePlayerId - 1];
  if (inpPlayerName && p) inpPlayerName.value = p.name || `Player ${activePlayerId}`;
  if (inpRelayUrl) inpRelayUrl.value = localStorage.getItem('poolgod-relay-url') || '';
  if (chkCloudRelay) chkCloudRelay.checked = cloudRelayEnabled;
  if (calOffsetReadout && p) {
    calOffsetReadout.textContent = `Roll: ${(p.rollOffset || 0).toFixed(1)}° · Pitch: ${(p.pitchOffset || 0).toFixed(1)}°`;
  }
  renderLatencyModalTable();
  settingsModal.hidden = false;
}

if (btnSettings)      btnSettings.addEventListener('click', openSettingsModal);
if (btnSettingsClose) btnSettingsClose.addEventListener('click', () => { settingsModal.hidden = true; });
if (settingsModal) {
  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) settingsModal.hidden = true;
  });
}

if (chkCloudRelay) {
  chkCloudRelay.addEventListener('change', () => {
    cloudRelayEnabled = chkCloudRelay.checked;
    try { localStorage.setItem('poolgod-cloud-relay', String(cloudRelayEnabled)); } catch (_) {}
    if (cloudRelayEnabled) connectOBS();
    else disconnectOBS();
  });
}

if (btnLatencyReset) {
  btnLatencyReset.addEventListener('click', () => {
    dashboardLatency.reset();
    renderLatencyModalTable();
  });
}

if (btnSavePlayerName && inpPlayerName) {
  btnSavePlayerName.addEventListener('click', () => {
    const clean = inpPlayerName.value.trim().slice(0, 22);
    if (!clean) return;
    setPlayerName(activePlayerId, clean);
    savePlayerNames();
    const tab = document.querySelector(`.player-tab[data-player="${activePlayerId}"] .p-name`);
    if (tab) tab.textContent = clean;
    const hk = document.getElementById('history-kicker');
    if (hk) hk.textContent = clean + ' · session';
  });
}

if (btnReconnectRelay && inpRelayUrl) {
  btnReconnectRelay.addEventListener('click', () => {
    const val = inpRelayUrl.value.trim();
    if (val) {
      localStorage.setItem('poolgod-relay-url', val);
      if (isCloudRelayUrl(val)) {
        cloudRelayEnabled = true;
        if (chkCloudRelay) chkCloudRelay.checked = true;
        try { localStorage.setItem('poolgod-cloud-relay', 'true'); } catch (_) {}
      }
    } else {
      localStorage.removeItem('poolgod-relay-url');
    }
    connectOBS();
  });
}

// Full JSON Session Backup / Restore
const btnExportJson = document.getElementById('btn-export-json');
const inpImportJson = document.getElementById('inp-import-json');

if (btnExportJson) {
  btnExportJson.addEventListener('click', () => {
    const payload = {
      version: '1.8',
      exportedAt: new Date().toISOString(),
      playerNames: players.map(p => p.name),
      shotsByPlayer: {
        1: getActiveShotsFor(1),
        2: getActiveShotsFor(2),
        3: getActiveShotsFor(3),
        4: getActiveShotsFor(4),
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `poolgod-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
}

if (inpImportJson) {
  inpImportJson.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        if (Array.isArray(data.playerNames)) {
          data.playerNames.forEach((name, idx) => {
            if (name && idx < 4) setPlayerName(idx + 1, name);
          });
          savePlayerNames();
        }
        if (data.shotsByPlayer) {
          [1, 2, 3, 4].forEach(pid => {
            const list = data.shotsByPlayer[pid];
            if (Array.isArray(list)) {
              mockShots[pid - 1] = list;
              savePlayerShots(pid);
            }
          });
        }
        initPersistedData();
        if (settingsModal) settingsModal.hidden = true;
      } catch (err) {
        alert('Invalid PoolGod JSON backup file.');
      }
    };
    reader.readAsText(file);
  });
}

// ─── Initialize Persisted Player Names & Session History ─────────────────────
function initPersistedData() {
  // 1. Restore saved player names (supports both array key and legacy per-player keys)
  try {
    const savedArr = JSON.parse(localStorage.getItem('poolgod-player-names') || 'null');
    [1, 2, 3, 4].forEach(id => {
      const legacy = localStorage.getItem(`poolgod-player-${id}-name`);
      const name = (Array.isArray(savedArr) && savedArr[id - 1]) || legacy;
      if (name) {
        setPlayerName(id, name);
        const tab = document.querySelector(`.player-tab[data-player="${id}"] .p-name`);
        if (tab) tab.textContent = name;
      }
    });
  } catch (_) {}

  // 2. Restore saved shots per player
  [1, 2, 3, 4].forEach(id => {
    try {
      const raw = localStorage.getItem(`poolgod-shots-p${id}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) mockShots[id - 1] = parsed;
      }
    } catch (_) {}
  });

  const currentTab = document.querySelector(`.player-tab[data-player="${activePlayerId}"] .p-name`);
  const hk = document.getElementById('history-kicker');
  if (hk && currentTab) hk.textContent = currentTab.textContent + ' · session';

  renderHsBars();
  updateSessionCount();
  renderGradeDist(true);
  const activeShots = getActiveShots();
  if (activeShots.length > 0) {
    applyShot(activeShots[0], false);
  }
}

// ─── Welcome / About PoolGod Pop-up ──────────────────────────────────────────
const welcomeModal    = document.getElementById('welcome-modal');
const btnAbout        = document.getElementById('btn-about');
const btnWelcomeClose = document.getElementById('btn-welcome-close');
const btnWelcomeOk    = document.getElementById('btn-welcome-ok');
const btnWelcomeDemo  = document.getElementById('btn-welcome-demo');

function openWelcomeModal() {
  if (welcomeModal) welcomeModal.hidden = false;
}
function closeWelcomeModal() {
  if (welcomeModal) welcomeModal.hidden = true;
  try { localStorage.setItem('poolgod-welcome-seen', '1'); } catch (_) {}
}

if (btnAbout)        btnAbout.addEventListener('click', openWelcomeModal);
if (btnWelcomeClose) btnWelcomeClose.addEventListener('click', closeWelcomeModal);
if (btnWelcomeOk)    btnWelcomeOk.addEventListener('click', closeWelcomeModal);
if (btnWelcomeDemo) {
  btnWelcomeDemo.addEventListener('click', () => {
    closeWelcomeModal();
    if (btnFire) btnFire.click();
  });
}
if (welcomeModal) {
  welcomeModal.addEventListener('click', (e) => {
    if (e.target === welcomeModal) closeWelcomeModal();
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && welcomeModal && !welcomeModal.hidden) {
    closeWelcomeModal();
  }
});

// ─── Init ───
initPersistedData();
try {
  if (!localStorage.getItem('poolgod-welcome-seen')) {
    openWelcomeModal();
  }
} catch (_) {}
