/* PoolGod Commentator Plugin — interactions */
(() => {
  // ─── Theme (light/dark) ───
  const themeBtn = document.getElementById('btn-theme');
  const themeIcon = document.getElementById('theme-icon');
  const root = document.documentElement;
  const setTheme = (t) => {
    root.dataset.theme = t;
    themeIcon.textContent = t === 'dark' ? 'light_mode' : 'dark_mode';
    localStorage.setItem('poolgod-theme', t);
  };
  setTheme(localStorage.getItem('poolgod-theme') || 'dark');
  themeBtn.addEventListener('click', () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark'));

  // ─── Widget definitions ───
  const WIDGETS = [
    { id: 'grade',        name: 'Shot grade',     icon: 'workspace_premium', unit: '',     style: 'grade' },
    { id: 'speed',        name: 'Cue speed',      icon: 'speed',             unit: 'm/s',  style: 'value' },
    { id: 'straightness', name: 'Straightness',   icon: 'straighten',        unit: '%',    style: 'bar'   },
    { id: 'smoothness',   name: 'Smoothness',     icon: 'network_check',     unit: '%',    style: 'bar'   },
    { id: 'pause',        name: 'Pause time',     icon: 'pause_circle',      unit: 'ms',   style: 'value' },
    { id: 'backstroke',   name: 'Backstroke',     icon: 'arrow_back',        unit: 'cm',   style: 'value' },
    { id: 'follow',       name: 'Follow-through', icon: 'arrow_forward',     unit: 'cm',   style: 'value' },
    { id: 'twist',        name: 'Wrist twist',    icon: 'rotate_right',      unit: '°',    style: 'value' },
    { id: 'staydown',     name: 'Stay down',      icon: 'accessibility_new', unit: 'ms',   style: 'value' },
    { id: 'player',       name: 'Player name',    icon: 'badge',             unit: '',     style: 'name'  },
    { id: 'shotcount',    name: 'Shot count',     icon: 'tag',               unit: '',     style: 'value' },
  ];

  const DEFAULT_LAYOUTS = {
    break: {
      grade:        { on: true,  x: 0.04, y: 0.20 },
      speed:        { on: true,  x: 0.04, y: 0.44 },
      straightness: { on: true,  x: 0.04, y: 0.66 },
      smoothness:   { on: false, x: 0.04, y: 0.80 },
      pause:        { on: false, x: 0.78, y: 0.20 },
      backstroke:   { on: false, x: 0.78, y: 0.40 },
      follow:       { on: true,  x: 0.76, y: 0.06 },
      twist:        { on: false, x: 0.78, y: 0.56 },
      staydown:     { on: false, x: 0.78, y: 0.74 },
      player:       { on: true,  x: 0.04, y: 0.04 },
      shotcount:    { on: false, x: 0.84, y: 0.04 },
    },
    frame: {
      grade:        { on: true,  x: 0.85, y: 0.06 },
      speed:        { on: true,  x: 0.04, y: 0.06 },
      straightness: { on: false, x: 0.04, y: 0.30 },
      smoothness:   { on: false, x: 0.04, y: 0.50 },
      pause:        { on: false, x: 0.04, y: 0.70 },
      backstroke:   { on: false, x: 0.78, y: 0.50 },
      follow:       { on: false, x: 0.78, y: 0.70 },
      twist:        { on: false, x: 0.78, y: 0.30 },
      staydown:     { on: false, x: 0.78, y: 0.10 },
      player:       { on: true,  x: 0.04, y: 0.85 },
      shotcount:    { on: true,  x: 0.85, y: 0.85 },
    },
    closeup: {
      grade:        { on: true,  x: 0.42, y: 0.06 },
      speed:        { on: true,  x: 0.04, y: 0.30 },
      straightness: { on: true,  x: 0.04, y: 0.52 },
      smoothness:   { on: true,  x: 0.04, y: 0.74 },
      pause:        { on: true,  x: 0.78, y: 0.30 },
      backstroke:   { on: true,  x: 0.78, y: 0.52 },
      follow:       { on: true,  x: 0.78, y: 0.74 },
      twist:        { on: false, x: 0.42, y: 0.30 },
      staydown:     { on: false, x: 0.42, y: 0.50 },
      player:       { on: true,  x: 0.04, y: 0.06 },
      shotcount:    { on: true,  x: 0.85, y: 0.06 },
    },
    lowerthird: {
      grade:        { on: true,  x: 0.05, y: 0.85 },
      speed:        { on: true,  x: 0.18, y: 0.85 },
      straightness: { on: true,  x: 0.32, y: 0.85 },
      smoothness:   { on: false, x: 0.55, y: 0.85 },
      pause:        { on: false, x: 0.65, y: 0.85 },
      backstroke:   { on: false, x: 0.78, y: 0.85 },
      follow:       { on: true,  x: 0.55, y: 0.85 },
      twist:        { on: false, x: 0.78, y: 0.85 },
      staydown:     { on: false, x: 0.88, y: 0.85 },
      player:       { on: true,  x: 0.70, y: 0.85 },
      shotcount:    { on: false, x: 0.88, y: 0.85 },
    },
  };
  let layouts = JSON.parse(JSON.stringify(DEFAULT_LAYOUTS));
  let currentScene = 'break';
  let selectedId = null;

  // ─── Mock shot state ───
  let state = {
    grade: 'A', score: 87, speed: 4.6,
    straightness: 91, smoothness: 84,
    pause: 312, backstroke: 18.2, follow: 14.7, twist: -2.4,
    staydown: 920,
    player: 'A. Reynolds', shotcount: 14,
  };

  function rand(min, max) { return Math.random() * (max - min) + min; }
  function gradeFromScore(s) { return s >= 90 ? 'A' : s >= 80 ? 'B' : s >= 70 ? 'C' : s >= 60 ? 'D' : 'F'; }

  // ═══════════════════════════════════════════════════════
  // FEATURE 1 — Brand-safe colour theme picker
  // ═══════════════════════════════════════════════════════
  const THEME_PRESETS = {
    poolgod:    { accent: '#3b6cf5', bg: '#0f172a', fg: '#ffffff', opacity: 92 },
    ch9:     { accent: '#e02a2a', bg: '#1a1f2e', fg: '#ffffff', opacity: 92 },
    esports: { accent: '#9333ea', bg: '#0a0a14', fg: '#fafafa', opacity: 94 },
    snooker: { accent: '#16a34a', bg: '#062318', fg: '#ecfdf5', opacity: 90 },
    warmth:  { accent: '#f59e0b', bg: '#1c1917', fg: '#fafaf9', opacity: 92 },
    mono:    { accent: '#fafafa', bg: '#0a0a0a', fg: '#fafafa', opacity: 96 },
  };
  let widgetTheme = { ...THEME_PRESETS.poolgod };
  const stage = document.getElementById('widget-stage');

  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    const f = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const n = parseInt(f, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function relLum([r, g, b]) {
    const c = [r, g, b].map(v => {
      v = v / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrastRatio(a, b) {
    const la = relLum(hexToRgb(a)), lb = relLum(hexToRgb(b));
    const [hi, lo] = la > lb ? [la, lb] : [lb, la];
    return (hi + 0.05) / (lo + 0.05);
  }
  function applyWidgetTheme() {
    const [r, g, b] = hexToRgb(widgetTheme.bg);
    stage.style.setProperty('--sw-accent', widgetTheme.accent);
    stage.style.setProperty('--sw-bg', `${r}, ${g}, ${b}`);
    stage.style.setProperty('--sw-fg', widgetTheme.fg);
    stage.style.setProperty('--sw-opacity', (widgetTheme.opacity / 100).toFixed(2));
    // sync inputs
    document.getElementById('theme-accent').value = widgetTheme.accent;
    document.getElementById('theme-accent-hex').value = widgetTheme.accent;
    document.getElementById('theme-bg').value = widgetTheme.bg;
    document.getElementById('theme-bg-hex').value = widgetTheme.bg;
    document.getElementById('theme-fg').value = widgetTheme.fg;
    document.getElementById('theme-fg-hex').value = widgetTheme.fg;
    document.getElementById('theme-opacity').value = widgetTheme.opacity;
    document.getElementById('theme-opacity-disp').textContent = widgetTheme.opacity + '%';
    // contrast check (text vs surface)
    const cr = contrastRatio(widgetTheme.fg, widgetTheme.bg);
    const row = document.getElementById('contrast-row');
    const ico = row.querySelector('.material-symbols-outlined');
    document.getElementById('contrast-ratio').textContent = cr.toFixed(1) + ':1';
    let grade, cls;
    if (cr >= 7) { grade = 'AAA'; cls = ''; ico.textContent = 'check_circle'; }
    else if (cr >= 4.5) { grade = 'AA'; cls = ''; ico.textContent = 'check_circle'; }
    else if (cr >= 3) { grade = 'AA Large'; cls = 'is-warn'; ico.textContent = 'warning'; }
    else { grade = 'Fail'; cls = 'is-bad'; ico.textContent = 'error'; }
    document.getElementById('contrast-grade').textContent = grade;
    row.className = 'contrast-row ' + cls;
    // active preset highlight
    document.querySelectorAll('.tp').forEach(b => {
      const p = THEME_PRESETS[b.dataset.themeId];
      b.classList.toggle('is-active', p && p.accent === widgetTheme.accent && p.bg === widgetTheme.bg);
    });
  }
  document.querySelectorAll('.tp').forEach(b => {
    b.addEventListener('click', () => {
      widgetTheme = { ...THEME_PRESETS[b.dataset.themeId] };
      applyWidgetTheme();
    });
  });
  document.getElementById('btn-theme-reset').addEventListener('click', () => {
    widgetTheme = { ...THEME_PRESETS.poolgod };
    applyWidgetTheme();
  });
  function bindColor(colorId, hexId, key) {
    const c = document.getElementById(colorId);
    const h = document.getElementById(hexId);
    c.addEventListener('input', () => { widgetTheme[key] = c.value; applyWidgetTheme(); });
    h.addEventListener('change', () => {
      let v = h.value.trim();
      if (!v.startsWith('#')) v = '#' + v;
      if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) {
        widgetTheme[key] = v.length === 4
          ? '#' + v.slice(1).split('').map(c => c + c).join('')
          : v.toLowerCase();
        applyWidgetTheme();
      } else h.value = widgetTheme[key];
    });
  }
  bindColor('theme-accent', 'theme-accent-hex', 'accent');
  bindColor('theme-bg',     'theme-bg-hex',     'bg');
  bindColor('theme-fg',     'theme-fg-hex',     'fg');
  document.getElementById('theme-opacity').addEventListener('input', (e) => {
    widgetTheme.opacity = +e.target.value;
    applyWidgetTheme();
  });

  // ═══════════════════════════════════════════════════════
  // FEATURE 2 — Preset save/load for layouts
  // ═══════════════════════════════════════════════════════
  let presets = JSON.parse(localStorage.getItem('poolgod-presets') || 'null') || [
    { name: 'Frame opener', scene: 'break',      hk: 'Q' },
    { name: 'Tight pot',    scene: 'closeup',    hk: 'W' },
    { name: 'Score bug',    scene: 'lowerthird', hk: 'E' },
  ];
  // Seed default presets with current layouts/theme on first run
  presets.forEach(p => {
    if (!p.layouts) p.layouts = JSON.parse(JSON.stringify(DEFAULT_LAYOUTS));
    if (!p.theme) p.theme = { ...THEME_PRESETS.poolgod };
  });
  function savePresets() {
    localStorage.setItem('poolgod-presets', JSON.stringify(presets));
  }
  const presetList = document.getElementById('preset-list');
  function renderPresets() {
    presetList.innerHTML = '';
    if (!presets.length) {
      presetList.innerHTML = '<div class="preset-empty">No presets yet — click <strong>Save current</strong> to capture this layout.</div>';
      return;
    }
    presets.forEach((p, i) => {
      const row = document.createElement('div');
      row.className = 'preset';
      row.innerHTML = `
        <span class="pkbd mono">${p.hk || (i < 9 ? (i + 1) : '·')}</span>
        <input class="pname" value="${p.name.replace(/"/g, '&quot;')}" />
        <span class="pmeta">${p.scene}</span>
        <span style="display:flex;gap:2px">
          <button class="pbtn pbtn-recall" title="Recall (${p.hk || ''})"><span class="material-symbols-outlined">play_arrow</span></button>
          <button class="pbtn pbtn-update" title="Update with current"><span class="material-symbols-outlined">save</span></button>
          <button class="pbtn pbtn-del" title="Delete"><span class="material-symbols-outlined">delete</span></button>
        </span>
      `;
      row.querySelector('.pname').addEventListener('change', (e) => { p.name = e.target.value; savePresets(); });
      row.querySelector('.pbtn-recall').addEventListener('click', () => recallPreset(i));
      row.querySelector('.pbtn-update').addEventListener('click', () => {
        p.layouts = JSON.parse(JSON.stringify(layouts));
        p.theme = { ...widgetTheme };
        p.scene = currentScene;
        savePresets();
        flashMsg('Preset "' + p.name + '" updated');
      });
      row.querySelector('.pbtn-del').addEventListener('click', () => {
        presets.splice(i, 1); savePresets(); renderPresets();
      });
      presetList.appendChild(row);
    });
  }
  function recallPreset(i) {
    const p = presets[i]; if (!p) return;
    layouts = JSON.parse(JSON.stringify(p.layouts));
    widgetTheme = { ...p.theme };
    currentScene = p.scene;
    document.querySelectorAll('#scene-seg .seg-i').forEach(b => {
      b.classList.toggle('is-active', b.dataset.scene === currentScene);
    });
    applyWidgetTheme();
    renderWidgetList();
    renderStage();
    flashMsg('Recalled "' + p.name + '"');
  }
  document.getElementById('btn-preset-save').addEventListener('click', () => {
    const next = ['Q', 'W', 'E', 'R', 'T', 'Y', '·'][presets.length] || '·';
    presets.push({
      name: 'Preset ' + (presets.length + 1),
      scene: currentScene,
      hk: next,
      layouts: JSON.parse(JSON.stringify(layouts)),
      theme: { ...widgetTheme },
    });
    savePresets(); renderPresets();
  });

  // ═══════════════════════════════════════════════════════
  // FEATURE 3 — WebSocket relay (real + mock)
  // ═══════════════════════════════════════════════════════
  const pageRoom = new URLSearchParams(location.search).get('room') || 'default';
  const defaultRelayUrl = location.protocol === 'https:'
    ? `wss://${location.host}/relay?room=${encodeURIComponent(pageRoom)}`
    : 'ws://localhost:8182';

  let relay = {
    url: defaultRelayUrl,
    connected: false,
    mock: true,
    latency: 12,
    rate: 240,
    packets: 0,
    dropped: 0,
    startedAt: Date.now() - 14 * 60 * 1000 - 32 * 1000,
  };

  // ── Real WebSocket + BroadcastChannel Dual Transport ──
  let realWs = null;
  let localBus = null;
  const _seenMsgIds = new Set();

  function handleIncomingRelayMsg(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.msgId) {
      if (_seenMsgIds.has(msg.msgId)) return;
      _seenMsgIds.add(msg.msgId);
      if (_seenMsgIds.size > 200) _seenMsgIds.delete(_seenMsgIds.values().next().value);
    }
    if (msg.type === 'pong' && typeof msg.t0 === 'number') {
      const rtt = Math.max(0, Date.now() - msg.t0);
      relay.latency = Math.round(rtt / 2);
      return;
    }
    if (msg.type === 'ping' && typeof msg.t0 === 'number') {
      const pong = { type: 'pong', t0: msg.t0 };
      if (localBus) { try { localBus.postMessage(pong); } catch (_) {} }
      if (realWs && realWs.readyState === 1) { try { realWs.send(JSON.stringify(pong)); } catch (_) {} }
      return;
    }
    relay.packets++;
    if (msg.type === 'shot') {
      const r = msg.data || {};
      state.grade        = r.grade || state.grade;
      state.score        = r.overall ?? state.score;
      state.speed        = r.speedMs ?? state.speed;
      state.straightness = r.straightness ?? state.straightness;
      state.smoothness   = r.followScore ?? state.smoothness;
      state.pause        = r.pauseTimeMs ?? state.pause;
      state.backstroke   = r.backstrokeCm ?? state.backstroke;
      state.follow       = r.followThruCm ?? state.follow;
      state.twist        = r.impactRoll ?? 0;
      state.staydown     = r.stayDownMs  ?? state.staydown;
      state.player       = msg.playerName || state.player;
      state.shotcount    = (state.shotcount || 0) + 1;
      document.getElementById('cs-grade').textContent = state.grade;
      document.getElementById('cs-grade').dataset.grade = state.grade[0];
      document.getElementById('cs-score').textContent = state.score;
      document.getElementById('cs-shotn').textContent = state.shotcount;
      document.getElementById('cs-time').textContent = 'just now';
      renderStage(null);
      if (document.getElementById('ctl-flash').checked) {
        document.querySelectorAll('.sw').forEach(el => {
          el.classList.remove('is-flash');
          void el.offsetWidth;
          el.classList.add('is-flash');
        });
      }
      renderWidgetList();
    } else if (msg.type === 'stayDown') {
      state.staydown = msg.stayDownMs ?? state.staydown;
      renderStage(null);
      renderWidgetList();
    }
  }

  function broadcastFromCommentator(payload) {
    const msg = {
      ...payload,
      msgId: `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      t0: Date.now(),
    };
    _seenMsgIds.add(msg.msgId);
    if (localBus) {
      try { localBus.postMessage(msg); } catch (_) {}
    }
    if (realWs && realWs.readyState === 1) {
      try { realWs.send(JSON.stringify(msg)); } catch (_) {}
    }
  }

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      localBus = new BroadcastChannel('poolgod_relay');
      localBus.onmessage = (ev) => handleIncomingRelayMsg(ev.data);
    } catch (_) {}
  }

  function connectRelay() {
    if (relay.mock) return;  // mock mode: don't connect
    if (realWs) {
      realWs.onclose = null;
      realWs.onerror = null;
      realWs.close();
      realWs = null;
    }
    try {
      realWs = new WebSocket(relay.url);
    } catch (err) {
      relay.connected = false;
      applyRelayUI();
      return;
    }

    realWs.onopen = () => {
      relay.connected = true;
      relay.startedAt = Date.now();
      relay.packets = 0;
      applyRelayUI();
      flashMsg('Connected to ' + relay.url);
    };

    realWs.onmessage = ({ data: raw }) => {
      if (raw === 'hb') return;
      try {
        const msg = JSON.parse(raw);
        handleIncomingRelayMsg(msg);
      } catch (_) {}
    };

    realWs.onclose = () => {
      relay.connected = false;
      applyRelayUI();
      // Auto-reconnect only in live mode
      if (!relay.mock) {
        setTimeout(connectRelay, 3000);
      }
    };

    realWs.onerror = () => {
      if (realWs) realWs.close();
    };
  }

  function disconnectRelay() {
    if (realWs) {
      realWs.onclose = null;
      realWs.onerror = null;
      realWs.close();
      realWs = null;
    }
    relay.connected = false;
    applyRelayUI();
  }

  function applyRelayUI() {
    document.getElementById('relay-host').textContent = relay.url;
    document.getElementById('relay-rate').textContent = relay.connected ? (relay.mock ? relay.rate + ' Hz' : '— Hz') : 'offline';
    document.getElementById('relay-dot').classList.toggle('is-online', relay.connected);
    const pill = document.getElementById('btn-relay');
    pill.classList.toggle('is-disconnected', !relay.connected);
    document.getElementById('conn-relay').textContent = relay.url;
    document.getElementById('conn-latency').textContent = relay.connected ? relay.latency : '—';
    document.getElementById('conn-packets').textContent = relay.packets.toLocaleString();
    const tag = document.getElementById('conn-mode');
    tag.textContent = relay.connected ? (relay.mock ? 'Mock' : 'Live') : 'Offline';
    tag.classList.toggle('is-live', relay.connected && !relay.mock);
    document.getElementById('conn-icon').textContent = relay.connected ? 'link' : 'link_off';
    document.getElementById('conn-label').textContent = relay.connected ? 'Connected' : 'Disconnected';
    // popover
    document.getElementById('pop-url').value = relay.url;
    document.getElementById('pop-lat').textContent = relay.connected ? relay.latency : '—';
    document.getElementById('pop-rate').textContent = relay.connected && relay.mock ? relay.rate : '—';
    document.getElementById('pop-drop').textContent = relay.dropped;
    document.getElementById('pop-mock').checked = relay.mock;
    const popPill = document.getElementById('pop-pill');
    popPill.classList.toggle('is-disconnected', !relay.connected);
    popPill.querySelector('.dot').classList.toggle('is-online', relay.connected);
    document.getElementById('pop-state').textContent = relay.connected ? 'Connected' : 'Disconnected';
  }

  // 1-second tick: uptime display + hibernation-friendly keepalive
  let _hbTicks = 0;
  function sendCommentatorPing() {
    if (document.hidden) return;
    const t0 = Date.now();
    const msg = { type: 'ping', t0, msgId: `cping-${t0}` };
    _seenMsgIds.add(msg.msgId);
    if (!relay.mock && realWs && realWs.readyState === 1) {
      if (relay.url.startsWith('wss://')) {
        // Zero-wake Cloudflare DO auto-response heartbeat (preserves DO hibernation)
        try { realWs.send('hb'); } catch (_) {}
      } else {
        try { realWs.send(JSON.stringify(msg)); } catch (_) {}
      }
    } else if (localBus) {
      try { localBus.postMessage(msg); } catch (_) {}
    }
  }

  setInterval(() => {
    if (!relay.connected) return;
    _hbTicks++;
    if (relay.mock) {
      relay.packets += relay.rate;
      relay.latency = Math.round(1 + Math.random() * 2); // Local BroadcastChannel ~1-3 ms
    } else if (_hbTicks % 45 === 0) {
      sendCommentatorPing();
    }
    const sec = Math.floor((Date.now() - relay.startedAt) / 1000);
    const hh = String(Math.floor(sec / 3600)).padStart(2, '0');
    const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    document.getElementById('pop-uptime').textContent = `${hh}:${mm}:${ss}`;
    applyRelayUI();
  }, 1000);

  // Start mock mode connected by default (no WS needed)
  relay.connected = true;

  // Relay popover toggle
  const relayPop = document.getElementById('relay-pop');
  document.getElementById('btn-relay').addEventListener('click', (e) => {
    e.stopPropagation();
    relayPop.hidden = !relayPop.hidden;
  });
  document.addEventListener('click', (e) => {
    if (!relayPop.hidden && !relayPop.contains(e.target) && !document.getElementById('btn-relay').contains(e.target)) {
      relayPop.hidden = true;
    }
  });

  document.getElementById('pop-reconnect').addEventListener('click', () => {
    if (relay.mock) {
      // Mock reconnect
      relay.connected = false;
      applyRelayUI();
      setTimeout(() => {
        relay.connected = true;
        relay.startedAt = Date.now();
        relay.packets = 0;
        applyRelayUI();
        flashMsg('Reconnected to ' + relay.url);
      }, 700);
    } else {
      // Live reconnect
      disconnectRelay();
      setTimeout(() => {
        connectRelay();
      }, 700);
    }
  });

  document.getElementById('pop-apply').addEventListener('click', () => {
    const newUrl = document.getElementById('pop-url').value.trim();
    const newMock = document.getElementById('pop-mock').checked;
    const wasLive = !relay.mock;
    const isNowLive = !newMock;

    relay.url = newUrl;
    relay.mock = newMock;

    if (wasLive && !isNowLive) {
      // Switching from live to mock: close real WS
      disconnectRelay();
      relay.connected = true;
      relay.startedAt = Date.now();
      relay.packets = 0;
    } else if (!wasLive && isNowLive) {
      // Switching from mock to live: connect real WS
      relay.connected = false;
      connectRelay();
    } else if (isNowLive) {
      // URL changed while in live mode: reconnect
      disconnectRelay();
      connectRelay();
    }

    applyRelayUI();
    relayPop.hidden = true;
    flashMsg(relay.mock ? 'Switched to mock mode' : 'Connecting to ' + relay.url);
  });

  document.getElementById('btn-conn-toggle').addEventListener('click', () => {
    if (relay.mock) {
      relay.connected = !relay.connected;
      if (relay.connected) relay.startedAt = Date.now();
      applyRelayUI();
    } else {
      if (relay.connected) {
        disconnectRelay();
      } else {
        connectRelay();
      }
    }
  });

  // ═══════════════════════════════════════════════════════
  // FEATURE 4 — Hotkeys
  // ═══════════════════════════════════════════════════════
  const hotkeysModal = document.getElementById('hotkeys-modal');
  document.getElementById('btn-help').addEventListener('click', () => hotkeysModal.hidden = false);
  document.getElementById('btn-help-close').addEventListener('click', () => hotkeysModal.hidden = true);
  hotkeysModal.addEventListener('click', (e) => {
    if (e.target === hotkeysModal) hotkeysModal.hidden = true;
  });

  function flashMsg(text) {
    let toast = document.getElementById('poolgod-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'poolgod-toast';
      toast.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:var(--fg-strong);color:var(--bg);padding:10px 18px;border-radius:99px;font-size:13px;font-weight:500;z-index:200;box-shadow:var(--sh-3);transition:opacity .2s,transform .2s;opacity:0;pointer-events:none';
      document.body.appendChild(toast);
    }
    toast.textContent = text;
    toast.style.opacity = '1';
    toast.style.transform = 'translateX(-50%) translateY(0)';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(-50%) translateY(8px)';
    }, 1600);
  }

  document.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
    const k = e.key;
    if (k === 'Escape') {
      hotkeysModal.hidden = true;
      relayPop.hidden = true;
      return;
    }
    if (k === '?') { hotkeysModal.hidden = false; return; }
    if (k === 'f' || k === 'F') { e.preventDefault(); simulateShot(); return; }
    if (k === 'r' || k === 'R') {
      e.preventDefault();
      document.querySelectorAll('.sw').forEach(el => { el.classList.remove('is-flash'); void el.offsetWidth; el.classList.add('is-flash'); });
      return;
    }
    if (k === '1') { switchScene('break'); return; }
    if (k === '2') { switchScene('frame'); return; }
    if (k === '3') { switchScene('closeup'); return; }
    if (k === '4') { switchScene('lowerthird'); return; }
    if (k === 'p' || k === 'P') {
      const tabs = document.querySelectorAll('.player-tab[data-player]');
      const active = document.querySelector('.player-tab.is-active');
      const idx = [...tabs].indexOf(active);
      tabs[(idx + 1) % tabs.length].click();
      return;
    }
    if (k === 'a' || k === 'A') { document.getElementById('btn-all-on').click(); return; }
    if (k === 'x' || k === 'X') { document.getElementById('btn-all-off').click(); return; }
    if (k === 'g' || k === 'G') { document.getElementById('btn-grid').click(); return; }
    if (k === 's' || k === 'S') {
      if (e.metaKey || e.ctrlKey) { e.preventDefault(); document.getElementById('btn-preset-save').click(); return; }
      document.getElementById('btn-snap').click(); return;
    }
    if ((k === 'q' || k === 'Q') && !e.ctrlKey && !e.metaKey) { recallByHk('Q'); return; }
    if ((k === 'w' || k === 'W') && !e.ctrlKey && !e.metaKey) { recallByHk('W'); return; }
    if ((k === 'e' || k === 'E') && !e.ctrlKey && !e.metaKey) { recallByHk('E'); return; }
    if ((k === 'Backspace' || k === 'Delete') && selectedId) {
      e.preventDefault();
      layouts[currentScene][selectedId].on = false;
      selectedId = null;
      renderWidgetList(); renderStage();
      return;
    }
    if (selectedId && k.startsWith('Arrow')) {
      e.preventDefault();
      const step  = (e.shiftKey ? 10 : 1) / 1920;
      const stepY = (e.shiftKey ? 10 : 1) / 1080;
      const layout = layouts[currentScene][selectedId];
      if (k === 'ArrowLeft')  layout.x = Math.max(0, layout.x - step);
      if (k === 'ArrowRight') layout.x = Math.min(0.92, layout.x + step);
      if (k === 'ArrowUp')    layout.y = Math.max(0, layout.y - stepY);
      if (k === 'ArrowDown')  layout.y = Math.min(0.92, layout.y + stepY);
      if (currentScene === 'lowerthird') layout.y = 0.85;
      renderStage();
      reselect(selectedId);
    }
  });

  function recallByHk(hk) {
    const i = presets.findIndex(p => p.hk === hk);
    if (i >= 0) recallPreset(i);
  }
  function switchScene(s) {
    currentScene = s;
    document.querySelectorAll('#scene-seg .seg-i').forEach(b => b.classList.toggle('is-active', b.dataset.scene === s));
    selectedId = null;
    renderWidgetList(); renderStage();
  }
  function reselect(id) {
    const el = document.querySelector(`.sw[data-metric="${id}"]`);
    if (el) el.classList.add('is-selected');
  }

  // ─── Render widget list (left panel) ───
  const widgetList = document.getElementById('widget-list');
  function renderWidgetList() {
    widgetList.innerHTML = '';
    WIDGETS.forEach(w => {
      const layout = layouts[currentScene][w.id];
      const valDisplay = formatVal(w);
      const item = document.createElement('div');
      item.className = 'widget-item' + (layout.on ? ' is-on' : '');
      item.dataset.id = w.id;
      item.innerHTML = `
        <span class="grip"><span class="material-symbols-outlined">drag_indicator</span></span>
        <span class="wi-icon"><span class="material-symbols-outlined">${w.icon}</span></span>
        <span class="wi-name">${w.name}</span>
        <span class="wi-val">${valDisplay}</span>
        <label class="switch">
          <input type="checkbox" ${layout.on ? 'checked' : ''}>
          <span class="sw-track"><span class="sw-thumb"></span></span>
        </label>
      `;
      const cb = item.querySelector('input');
      cb.addEventListener('change', () => {
        layouts[currentScene][w.id].on = cb.checked;
        item.classList.toggle('is-on', cb.checked);
        renderStage();
      });
      widgetList.appendChild(item);
    });
  }

  function formatVal(w) {
    const v = state[w.id];
    if (w.id === 'grade') return state.grade;
    if (w.id === 'player') return v;
    if (w.id === 'shotcount') return '#' + v;
    if (w.id === 'twist') return (v >= 0 ? '+' : '') + Number(v).toFixed(1) + '°';
    if (w.id === 'staydown') return v + 'ms';
    if (w.id === 'speed') return Number(v).toFixed(1) + ' m/s';
    if (w.id === 'pause') return v + 'ms';
    if (w.unit === '%') return v + '%';
    if (w.unit === 'cm') return Number(v).toFixed(1) + 'cm';
    return v;
  }

  // ─── Render the OBS stage with widgets ───
  const sceneFrame = document.getElementById('scene-frame');
  const sceneName = document.getElementById('scene-name');
  const ltHelper = document.getElementById('lt-helper');
  const SCENE_NAMES = {
    break:      'Break · 1920×1080',
    frame:      'Frame play · 1920×1080',
    closeup:    'Close-up · 1920×1080',
    lowerthird: 'Lower-third · 1920×1080',
  };

  function renderStage(flashId) {
    stage.innerHTML = '';
    sceneFrame.classList.toggle('is-lt', currentScene === 'lowerthird');
    ltHelper.hidden = currentScene !== 'lowerthird';
    sceneName.textContent = SCENE_NAMES[currentScene];

    WIDGETS.forEach(w => {
      const layout = layouts[currentScene][w.id];
      if (!layout.on) return;
      const sw = buildSw(w, layout);
      if (flashId === w.id) sw.classList.add('is-flash');
      stage.appendChild(sw);
    });
    if (selectedId) reselect(selectedId);
    updateUrl();
  }

  function buildSw(w, layout) {
    const el = document.createElement('div');
    el.className = 'sw';
    el.dataset.metric = w.id;
    el.style.left = (layout.x * 100) + '%';
    el.style.top  = (layout.y * 100) + '%';

    if (w.id === 'grade') {
      el.dataset.grade = state.grade;
      el.innerHTML = `
        <div class="sw-icon-row"><span class="sw-icon"><span class="material-symbols-outlined">${w.icon}</span></span><span class="sw-label">Grade</span></div>
        <div class="sw-value"><span class="num">${state.grade}</span></div>
      `;
    } else if (w.id === 'player') {
      el.innerHTML = `
        <div class="sw-icon-row"><span class="sw-icon"><span class="material-symbols-outlined">${w.icon}</span></span><span class="sw-label">Player</span></div>
        <div class="sw-value"><span class="num" style="font-size:18px;letter-spacing:0;font-family:Inter">${state.player}</span></div>
      `;
    } else if (w.id === 'shotcount') {
      el.innerHTML = `
        <div class="sw-icon-row"><span class="sw-icon"><span class="material-symbols-outlined">${w.icon}</span></span><span class="sw-label">Shot</span></div>
        <div class="sw-value"><span class="num">#${state.shotcount}</span></div>
      `;
    } else if (w.style === 'bar') {
      const v = state[w.id];
      el.dataset.style = 'bar';
      el.innerHTML = `
        <div class="sw-icon-row"><span class="sw-icon"><span class="material-symbols-outlined">${w.icon}</span></span><span class="sw-label">${w.name}</span></div>
        <div class="sw-value"><span class="num">${v}</span><span class="unit">%</span></div>
        <div class="sw-bar"><div class="sw-bar-fill" style="width:${v}%"></div></div>
      `;
    } else {
      let display, unit = w.unit;
      const v = state[w.id];
      if (w.id === 'speed') display = Number(v).toFixed(1);
      else if (w.id === 'twist') { display = (v >= 0 ? '+' : '') + Number(v).toFixed(1); unit = '°'; }
      else if (w.unit === 'cm') display = Number(v).toFixed(1);
      else display = v;
      el.innerHTML = `
        <div class="sw-icon-row"><span class="sw-icon"><span class="material-symbols-outlined">${w.icon}</span></span><span class="sw-label">${w.name}</span></div>
        <div class="sw-value"><span class="num">${display}</span><span class="unit">${unit}</span></div>
      `;
    }
    el.innerHTML += `<div class="pin"><span class="material-symbols-outlined">push_pin</span></div>`;
    makeDraggable(el, w.id);
    return el;
  }

  function makeDraggable(el, id) {
    let startX, startY, origX, origY, frameRect, snap = false;
    const onMove = (e) => {
      const dx = (e.clientX - startX), dy = (e.clientY - startY);
      let nx = origX + dx / frameRect.width;
      let ny = origY + dy / frameRect.height;
      if (snap) { nx = Math.round(nx * 16) / 16; ny = Math.round(ny * 9) / 9; }
      nx = Math.max(0, Math.min(0.92, nx));
      ny = Math.max(0, Math.min(0.92, ny));
      if (currentScene === 'lowerthird') ny = 0.85;
      el.style.left = (nx * 100) + '%';
      el.style.top  = (ny * 100) + '%';
      layouts[currentScene][id].x = nx;
      layouts[currentScene][id].y = ny;
      coords.textContent = `x: ${Math.round(nx * 1920)}px , y: ${Math.round(ny * 1080)}px`;
    };
    const onUp = () => {
      el.classList.remove('is-dragging');
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      document.querySelectorAll('.sw').forEach(x => x.classList.remove('is-selected'));
      el.classList.add('is-selected', 'is-dragging');
      selectedId = id;
      startX = e.clientX; startY = e.clientY;
      origX = layouts[currentScene][id].x;
      origY = layouts[currentScene][id].y;
      frameRect = sceneFrame.getBoundingClientRect();
      snap = document.getElementById('btn-snap').classList.contains('is-active');
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  // ─── Scene switcher ───
  document.querySelectorAll('#scene-seg .seg-i').forEach(b => {
    b.addEventListener('click', () => {
      document.querySelectorAll('#scene-seg .seg-i').forEach(x => x.classList.remove('is-active'));
      b.classList.add('is-active');
      currentScene = b.dataset.scene;
      selectedId = null;
      renderWidgetList(); renderStage();
    });
  });

  document.getElementById('btn-all-on').addEventListener('click', () => {
    Object.values(layouts[currentScene]).forEach(l => l.on = true);
    renderWidgetList(); renderStage();
  });
  document.getElementById('btn-all-off').addEventListener('click', () => {
    Object.values(layouts[currentScene]).forEach(l => l.on = false);
    renderWidgetList(); renderStage();
  });
  document.getElementById('btn-reset').addEventListener('click', () => {
    layouts[currentScene] = JSON.parse(JSON.stringify(DEFAULT_LAYOUTS[currentScene]));
    renderWidgetList(); renderStage();
  });

  const gridEl = document.getElementById('scene-grid');
  document.getElementById('btn-grid').addEventListener('click', (e) => {
    gridEl.classList.toggle('is-on');
    e.currentTarget.classList.toggle('is-active');
  });
  document.getElementById('btn-snap').addEventListener('click', (e) => {
    e.currentTarget.classList.toggle('is-active');
  });

  const secs = document.getElementById('ctl-secs');
  const secsDisp = document.getElementById('hide-secs-disp');
  secs.addEventListener('input', () => secsDisp.textContent = secs.value);

  const coords = document.getElementById('scene-coords');

  document.querySelectorAll('.player-tab[data-player]').forEach(t => {
    t.addEventListener('click', () => {
      document.querySelectorAll('.player-tab').forEach(x => x.classList.remove('is-active'));
      t.classList.add('is-active');
      state.player = t.querySelector('.p-name').textContent;
      renderWidgetList(); renderStage();
    });
  });

  function simulateShot() {
    state.score       = Math.round(rand(60, 95));
    state.grade       = gradeFromScore(state.score);
    state.speed       = +rand(3.2, 5.4).toFixed(1);
    state.straightness = Math.round(rand(70, 96));
    state.smoothness  = Math.round(rand(65, 92));
    state.pause       = Math.round(rand(180, 480));
    state.backstroke  = +rand(14, 22).toFixed(1);
    state.follow      = +rand(10, 18).toFixed(1);
    state.twist       = +rand(-6, 6).toFixed(1);
    state.staydown    = Math.round(rand(250, 1800));
    state.shotcount  += 1;
    document.getElementById('cs-grade').dataset.grade = state.grade;
    document.getElementById('cs-grade').textContent = state.grade;
    document.getElementById('cs-score').textContent = state.score;
    document.getElementById('cs-shotn').textContent = state.shotcount;
    document.getElementById('cs-time').textContent = 'just now';
    renderWidgetList();
    renderStage();
    if (document.getElementById('ctl-flash').checked) {
      document.querySelectorAll('.sw').forEach(el => {
        el.classList.remove('is-flash'); void el.offsetWidth; el.classList.add('is-flash');
      });
    }
    broadcastFromCommentator({
      type: 'shot',
      playerId: 1,
      playerName: state.player,
      data: {
        grade: state.grade,
        overall: state.score,
        speedMs: state.speed,
        speedKmh: +(state.speed * 3.6).toFixed(1),
        straightness: state.straightness,
        followScore: state.smoothness,
        spinScore: Math.max(55, Math.round(100 - Math.abs(state.twist) * 5)),
        levelScore: Math.max(55, Math.round(100 - Math.abs(state.twist) * 4)),
        pauseTimeMs: state.pause,
        backstrokeCm: state.backstroke,
        followThruCm: state.follow,
        impactRoll: state.twist,
        stayDownMs: state.staydown,
      },
    });
  }
  document.getElementById('btn-fire').addEventListener('click', simulateShot);
  document.getElementById('btn-replay').addEventListener('click', () => {
    document.querySelectorAll('.sw').forEach(el => {
      el.classList.remove('is-flash'); void el.offsetWidth; el.classList.add('is-flash');
    });
  });

  const urlCode = document.getElementById('url-code');
  function updateUrl() {
    const enabled = WIDGETS.filter(w => layouts[currentScene][w.id].on).map(w => w.id).join(',');
    const themeQ = encodeURIComponent(widgetTheme.accent);
    const base = relay.url.startsWith('wss://')
      ? location.origin
      : relay.url.replace('ws://', 'http://').replace(':8182', ':3000').replace(/\/relay.*$/, '');
    // Carry the relay room over so the copied overlay URL joins the same channel
    let roomQ = '';
    try {
      const room = new URL(relay.url.replace(/^ws/, 'http')).searchParams.get('room');
      if (room && room !== 'default') roomQ = `&room=${encodeURIComponent(room)}`;
    } catch (_) {}
    urlCode.textContent = `${base}/overlay.html?scene=${currentScene}&p=1&w=${enabled || 'none'}&accent=${themeQ}${roomQ}`;
    clearTimeout(updateUrl._t);
    updateUrl._t = setTimeout(() => {
      broadcastFromCommentator({
        type: 'layoutConfig',
        scene: currentScene,
        layouts: layouts[currentScene],
        theme: widgetTheme,
        hideAfter: +(document.getElementById('ctl-secs')?.value || 6),
      });
    }, 60);
  }
  document.getElementById('btn-copy').addEventListener('click', (e) => {
    navigator.clipboard?.writeText(urlCode.textContent);
    const btn = e.currentTarget;
    const orig = btn.innerHTML;
    btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px">check</span>Copied';
    setTimeout(() => btn.innerHTML = orig, 1400);
  });

  // ─── Init ───
  applyWidgetTheme();
  renderPresets();
  renderWidgetList();
  renderStage();
  applyRelayUI();

  // ═══════════════════════════════════════════════════════
  // DOWNLOAD OBS PLUGIN PACKAGE
  // ═══════════════════════════════════════════════════════
  document.getElementById('btn-download-plugin').addEventListener('click', async () => {
    const btn = document.getElementById('btn-download-plugin');
    btn.disabled = true;
    btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px">hourglass_top</span> Building…';

    try {
      // 1) Fetch the self-contained overlay HTML
      const overlayResp = await fetch('./poolgod-obs-overlay.html');
      if (!overlayResp.ok) throw new Error('Could not fetch poolgod-obs-overlay.html');
      const overlayHtml = await overlayResp.text();

      // 2) Fetch the relay server
      const serverResp = await fetch('./obs-server.js');
      if (!serverResp.ok) throw new Error('Could not fetch obs-server.js');
      const serverJs = await serverResp.text();

      // 3) Generated text files
      const packageJson = JSON.stringify({
        name: 'poolgod-obs-relay',
        version: '1.0.0',
        description: 'PoolGod WebSocket relay for OBS Browser Source',
        main: 'obs-server.js',
        scripts: { start: 'node obs-server.js' },
        dependencies: { ws: '^8.16.0' },
      }, null, 2);

      const batScript =
`@echo off
echo PoolGod OBS Relay — starting...
cd /d "%~dp0relay"
where node >nul 2>&1 || (echo Node.js not found. Download from https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Installing dependencies...
  npm install
)
node obs-server.js
pause
`;

      const commandScript =
`#!/bin/bash
cd "$(dirname "$0")/relay"
if ! command -v node &>/dev/null; then
  echo "Node.js not found. Download from https://nodejs.org"
  read -p "Press Enter to exit..."
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "Installing dependencies..."
  npm install
fi
node obs-server.js
`;

      const readmeTxt =
`PoolGod OBS Plugin Package
=======================

CONTENTS
--------
  poolgod-obs-overlay.html   — Self-contained OBS Browser Source overlay
  relay/
    obs-server.js         — WebSocket relay server (bridges dashboard ↔ OBS)
    package.json          — Node.js dependencies
  Start Relay.bat         — Double-click to start relay on Windows
  start-relay.command     — Double-click to start relay on macOS

QUICK START
-----------

1. INSTALL NODE.JS (if you don't have it)
   Download from https://nodejs.org  (LTS version)

2. START THE RELAY
   Windows:  Double-click "Start Relay.bat"
   macOS:    Double-click "start-relay.command"
             (Right-click → Open if you see a security warning)
   Either:   Open a terminal in the relay/ folder and run: node obs-server.js

   Leave the relay window open while streaming.

3. ADD BROWSER SOURCE IN OBS
   - In OBS: Sources → + → Browser Source
   - Check "Local file" and browse to: poolgod-obs-overlay.html
     OR use URL: file:///path/to/poolgod-obs-overlay.html
   - Width: 1920, Height: 1080
   - Check "Shutdown source when not visible"
   - Click OK

4. CONFIGURE THE OVERLAY
   - Right-click the Browser Source → Interact
   - Enter your relay URL (default: ws://localhost:8182)
   - Choose layout: HUD / Lower Third / Widgets
   - Click Launch

5. CONNECT THE DASHBOARD
   - Open the PoolGod Trainer dashboard in Chrome
   - Connect your PoolGod device
   - The overlay updates automatically when shots are detected

RELAY URL
---------
Default: ws://localhost:8182

If the dashboard is running on a different machine on the same network,
replace "localhost" with that machine's IP address, e.g. ws://192.168.1.42:8182

SUPPORT
-------
https://github.com/antigravitylab/poolgod
`;

      // 4) Bundle into ZIP
      const zip = new JSZip();
      zip.file('poolgod-obs-overlay.html', overlayHtml);
      zip.file('relay/obs-server.js', serverJs);
      zip.file('relay/package.json', packageJson);
      zip.file('Start Relay.bat', batScript);
      zip.file('start-relay.command', commandScript);
      zip.file('README.txt', readmeTxt);

      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });

      // 5) Trigger download
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'poolgod-obs-plugin.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      flashMsg('poolgod-obs-plugin.zip downloaded ✓');
    } catch (err) {
      flashMsg('Download failed: ' + err.message);
      console.error('[PoolGod download]', err);
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px">download</span> Get OBS Plugin';
    }
  });

})();
