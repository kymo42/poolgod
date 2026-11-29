/**
 * PoolGod app.js v2 — Dual-Player BLE Manager
 *
 * Manages two independent BLE connections (Player 1 and Player 2).
 * Each player has their own AHRS filter, shot state machine, and shot history.
 *
 * Dispatched events (on window)  — all include { playerId: 1|2 } in detail:
 *   poolgod:connected       — BLE connected
 *   poolgod:disconnected    — BLE disconnected / lost
 *   poolgod:sample          — 50 Hz IMU + orientation data
 *   poolgod:shotStart       — shot motion detected
 *   poolgod:shotEnd         — full shot analysis result ready
 *   poolgod:cleared         — player session cleared
 */

import { MadgwickAHRS } from './madgwick.js';
import { analyzeShot }  from './scorer.js';
import { dashboardLatency } from './latency.js';

// ─── Constants ────────────────────────────────────────────────────────────────
const SERVICE_UUID    = '19b10000-e8f2-537e-4f6c-d104768a1214';
const IMU_CHAR_UUID   = '19b10001-e8f2-537e-4f6c-d104768a1214';
const BATT_CHAR_UUID  = '19b10002-e8f2-537e-4f6c-d104768a1214';
const SAMPLE_HZ       = 50;
const DEG_TO_RAD      = Math.PI / 180;
const PRE_SAMPLES     = 100;  // 2.0 s before impact at 50 Hz
const POST_SAMPLES    = 150;  // 3.0 s after impact at 50 Hz (stay-down capture)
const BUFFER_SIZE     = PRE_SAMPLES + POST_SAMPLES;

// ─── Shot detection constants ─────────────────────────────────────────────────
// GRAVITY_ALPHA:      EWM α for tracking the gravity component on each axis.
//   α=0.01 at 50 Hz → ~2-second time constant.  The stroke (≈0.3 s) barely
//   moves the baseline (< 8 % drift), preserving the full stroke signal.
// STROKE_THRESH_G:    3-D gravity-subtracted magnitude threshold to arm detection.
//   Feathering / casual handling stays < 0.25 g; real deliveries exceed 0.30 g.
// STROKE_ARM_FRAMES:  Consecutive frames above threshold required before arming
//   (3 = 60 ms). Rejects vibration spikes and short feathering strokes.
// STROKE_DROP_RATIO:  Stroke complete when signal drops to this fraction of peak.
//   0.35 fires comfortably during natural deceleration after ball contact.
// STROKE_TIMEOUT_F:   Force completion after this many frames with hasPeaked=true,
//   preventing the state machine from locking up on unusual stroke profiles.
// CAPTURE_FRAMES:     Post-stroke delay before broadcasting the analysis.
//   Detection already waits for deceleration via STROKE_DROP_RATIO, so this is
//   pure added latency on the broadcast path. The ring buffer keeps capturing
//   the full 3 s POST_SAMPLES window afterwards regardless, so final metric
//   quality is unaffected — only the moment we publish moves earlier.
//   2 frames = 40 ms. Was 5 (100 ms).
const GRAVITY_ALPHA     = 0.01;
const STROKE_THRESH_G   = 0.18;
const STROKE_ARM_FRAMES = 2;
const STROKE_DROP_RATIO = 0.60; // 60% of peak triggers instant deceleration detection (~20-40ms post-impact)
const STROKE_TIMEOUT_F  = 20;   // 20 frames = 400ms max timeout
const CAPTURE_FRAMES    = 2;    // 2 frames = 40ms post-impact publish delay

// ─── Player State Factory ─────────────────────────────────────────────────────
function createPlayer(id) {
  return {
    id,
    name:       `Player ${id}`,
    device:     null,
    char:       null,
    // Ring buffer + shot state
    ringBuffer:           [],
    shotCaptureCountdown: 0,
    shots:                [],   // newest first
    // AHRS (Madgwick) for orientation display — not used for shot detection
    ahrs:       new MadgwickAHRS(SAMPLE_HZ, 0.1),
    sample:     { ax:0, ay:0, az:0, gx:0, gy:0, gz:0, mag:1 },
    orientation:{ roll:0, pitch:0, yaw:0 },
    quaternion: { w:1, x:0, y:0, z:0 },
    // ── 3-D gravity baselines (one per accelerometer axis) ──────────────────
    // Each tracks the DC gravity component on its axis via a slow EWM.
    // Subtracting all three from raw accel gives a pure stroke signal that is
    // non-zero along whichever axis the cue barrel happens to be mounted on.
    ax_gravity:        0,
    ay_gravity:        0,
    az_gravity:        0,
    // Stroke detection state
    hasPeaked:         false,
    peak_stroke:       0,       // highest 3-D stroke magnitude seen this stroke
    aboveThreshFrames: 0,       // consecutive frames above STROKE_THRESH_G
    strobeFrames:      0,       // total frames since hasPeaked (timeout guard)
    // Shot state for the UI indicator ('idle'|'detecting'|'analyzing')
    _shotState:        'idle',
    // Stored BLE notification handler (enables clean re-subscription on reconnect)
    _notifHandler:     null,
    _dbgCount:         0,
    // Latency reference point: monotonic stamp of the frame that armed detection
    detectedAt:        0,
    // Hardware timestamp, adaptive rate tracking & calibration tare offsets
    _lastHwMs:         null,
    _emaDt:            0.02,
    sampleHz:          50,
    rollOffset:        0,
    pitchOffset:       0,
  };
}

export const players = [ createPlayer(1), createPlayer(2), createPlayer(3), createPlayer(4) ];

// Which player tab is currently shown in the UI (1..4)
export let activePlayerId = 1;
export function setActivePlayer(id) { activePlayerId = id; }
export function setPlayerName(id, name) {
  if (players[id - 1]) {
    players[id - 1].name = name;
  }
}

/**
 * Tare/calibrate the active cue's roll and pitch offsets when resting level on the table.
 */
export function calibratePlayer(id = activePlayerId) {
  const player = players[id - 1];
  if (!player) return null;
  const rawEuler = player.ahrs.getEuler();
  player.rollOffset  = rawEuler.roll  || 0;
  player.pitchOffset = rawEuler.pitch || 0;
  player.ax_gravity  = player.sample.ax || 0;
  player.ay_gravity  = player.sample.ay || 0;
  player.az_gravity  = player.sample.az || 0;
  emit('calibrated', {
    playerId: id,
    rollOffset:  +player.rollOffset.toFixed(1),
    pitchOffset: +player.pitchOffset.toFixed(1),
  });
  return { rollOffset: player.rollOffset, pitchOffset: player.pitchOffset };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function emit(name, detail) {
  window.dispatchEvent(new CustomEvent(`poolgod:${name}`, { detail }));
}

function decodePacket(dv) {
  return {
    ax:   dv.getInt16(0,  true) / 1000,
    ay:   dv.getInt16(2,  true) / 1000,
    az:   dv.getInt16(4,  true) / 1000,
    gx:   dv.getInt16(6,  true) / 10,
    gy:   dv.getInt16(8,  true) / 10,
    gz:   dv.getInt16(10, true) / 10,
    hwMs: dv.byteLength >= 14 ? dv.getUint16(12, true) : null,
  };
}

// ─── Per-Player Logic ─────────────────────────────────────────────────────────
function onNotification(player, event) {
  const s = decodePacket(event.target.value);

  // ── Latency instrumentation & exact sample dt calculation ─────────────────
  // This is the delivered transport cadence, so it captures the granted
  // connection interval AND any radio contention — not just the firmware's
  // 20 ms loop. If firmware v1.8+ provides a 16-bit hardware millisecond
  // timestamp (bytes 12-13), we derive exact sample dt from the MCU crystal!
  const _now = dashboardLatency.stamp();
  let dt = 1.0 / SAMPLE_HZ;
  if (player._lastPktAt) {
    const wallElapsedMs = _now - player._lastPktAt;
    dashboardLatency.record(`BLE pkt interval P${player.id} (firmware→browser)`, wallElapsedMs);
    dt = Math.max(0.005, Math.min(0.06, wallElapsedMs / 1000));
  }
  if (s.hwMs !== null) {
    if (player._lastHwMs !== null) {
      const hwDeltaMs = (s.hwMs - player._lastHwMs) & 0xFFFF;
      if (hwDeltaMs >= 4 && hwDeltaMs <= 80) {
        dt = hwDeltaMs / 1000;
      }
    }
    player._lastHwMs = s.hwMs;
  }
  player._lastPktAt = _now;
  s.dt = dt;
  // Track smoothed sample period so 50 Hz (v1.8) & 100 Hz (v1.9) auto-calibrate
  player._emaDt = player._emaDt * 0.9 + dt * 0.1;
  player.sampleHz = Math.round(1 / Math.max(0.005, player._emaDt));

  // ── Debug heartbeat — open Chrome DevTools → Console to verify data flow ──
  player._dbgCount = (player._dbgCount || 0) + 1;
  if (player._dbgCount % 100 === 1) {
    const sx = (s.ax - player.ax_gravity).toFixed(3);
    const sy = (s.ay - player.ay_gravity).toFixed(3);
    const sz = (s.az - player.az_gravity).toFixed(3);
    const mag = Math.sqrt(sx*sx + sy*sy + sz*sz).toFixed(3);
    console.log(
      `[PoolGod-${player.id}] 📡 pkt#${player._dbgCount}` +
      ` | stroke 3D=${mag}g (x=${sx} y=${sy} z=${sz}) dt=${(dt*1000).toFixed(1)}ms` +
      ` | state=${player._shotState} peaked=${player.hasPeaked} countdown=${player.shotCaptureCountdown}`
    );
  }

  player.ahrs.update(
    s.gx * DEG_TO_RAD, s.gy * DEG_TO_RAD, s.gz * DEG_TO_RAD,
    s.ax, s.ay, s.az, dt
  );

  Object.assign(player.sample, s);
  player.sample.mag  = Math.sqrt(s.ax**2 + s.ay**2 + s.az**2);
  const rawEuler     = player.ahrs.getEuler();
  player.orientation = {
    roll:  rawEuler.roll  - (player.rollOffset  || 0),
    pitch: rawEuler.pitch - (player.pitchOffset || 0),
    yaw:   rawEuler.yaw,
  };
  player.quaternion  = player.ahrs.getQuaternion();

  processRingBuffer(player);
  emit('sample', {
    ...player.sample,
    ...player.orientation,
    q: player.quaternion,
    playerId: player.id,
    sampleHz: player.sampleHz,
    shotActive: player.shotCaptureCountdown > 0,
  });
}

// ─── Shot state helper ────────────────────────────────────────────────────────
function setShotState(player, state) {
  if (state === player._shotState) return;
  player._shotState = state;
  emit('cueState', { playerId: player.id, state });
}

function processRingBuffer(player) {
  const { ax, ay, az, gx, gy, gz, dt } = player.sample;
  const { roll, pitch, yaw } = player.orientation;
  const sampleDt = dt || player._emaDt || 0.02;

  // Ring buffer accumulates ~5 s of samples regardless of 50 Hz or 100 Hz cadence.
  // Periodic splice avoids O(N) array shift on every single BLE packet.
  const targetBufLen = Math.min(600, Math.max(BUFFER_SIZE, Math.round(5.0 / Math.max(0.008, player._emaDt))));
  player.ringBuffer.push({ ax, ay, az, gx, gy, gz, roll, pitch, yaw, dt: sampleDt, t: Date.now() });
  if (player.ringBuffer.length > targetBufLen + 64) {
    player.ringBuffer.splice(0, player.ringBuffer.length - targetBufLen);
  }

  // ── 1. 3-D gravity baselines ──────────────────────────────────────────────────
  const α = player._dbgCount < 50 ? 0.5 : Math.min(0.02, GRAVITY_ALPHA * (sampleDt / 0.02));
  player.ax_gravity = player.ax_gravity * (1 - α) + ax * α;
  player.ay_gravity = player.ay_gravity * (1 - α) + ay * α;
  player.az_gravity = player.az_gravity * (1 - α) + az * α;

  // ── 2. 3-D stroke signal (gravity-subtracted, all axes) ───────────────────────
  const sX = ax - player.ax_gravity;
  const sY = ay - player.ay_gravity;
  const sZ = az - player.az_gravity;
  const strokeMag = Math.sqrt(sX*sX + sY*sY + sZ*sZ);

  // ── Live Stay-Down Tracking (continuous 1.5s post-impact hold monitoring) ───
  if (player.stayDownTracking) {
    const angMov = Math.sqrt(gy * gy + gz * gz);
    if (angMov < 45 && player.stayDownTracking.elapsedMs < 1500) {
      player.stayDownTracking.elapsedMs += sampleDt * 1000;
      const liveMs = Math.round(player.stayDownTracking.elapsedMs);
      const liveScore = Math.min(100, Math.round((liveMs / 1200) * 100));
      emit('stayDownLive', { playerId: player.id, num: player.stayDownTracking.num, stayDownMs: liveMs, stayDownScore: liveScore });
    } else {
      const finalMs = Math.round(player.stayDownTracking.elapsedMs);
      const finalScore = Math.min(100, Math.round((finalMs / 1200) * 100));
      emit('stayDownFinal', { playerId: player.id, num: player.stayDownTracking.num, stayDownMs: finalMs, stayDownScore: finalScore });
      player.stayDownTracking = null;
    }
  }

  // ── 3. Post-shot capture window ───────────────────────────────────────────────
  if (player.shotCaptureCountdown > 0) {
    player.shotCaptureCountdown--;
    if (player.shotCaptureCountdown === 0) {
      const _tAnalysis0 = dashboardLatency.stamp();
      const buffer = player.ringBuffer.length > targetBufLen
        ? player.ringBuffer.slice(player.ringBuffer.length - targetBufLen)
        : player.ringBuffer.slice();
      const focusSelect = document.getElementById('focus-select');
      const focusMode   = focusSelect ? focusSelect.value : 'balanced';
      const raw = analyzeShot(buffer, player.orientation.roll, focusMode);
      if (raw) {
        const result = {
          ...raw,
          speed:      raw.speedMs,
          cueLevel:   raw.levelScore,
          smoothness: raw.followScore,
          score:      raw.overall,
          duration:   raw.durationMs,
          timestamp:  Date.now(),
          num:        player.shots.length + 1,
        };
        player.shots.unshift(result);
        if (player.shots.length > 100) player.shots.pop();
        result.analysisMs = Math.round(dashboardLatency.since(_tAnalysis0) * 10) / 10;
        result.detectMs   = Math.round(dashboardLatency.since(player.detectedAt) * 10) / 10;
        dashboardLatency.record(`detect→publish P${player.id} (app.js)`, result.detectMs);
        dashboardLatency.record('  └ analyzeShot()',              result.analysisMs);
        emit('shotEnd', { playerId: player.id, result });
        // Start continuous live stay-down hold tracking (dt-accurate for 50Hz & 100Hz)
        player.stayDownTracking = { num: result.num, elapsedMs: raw.stayDownMs || 0 };
      } else {
        console.warn(`[PoolGod-${player.id}] ⚠️ Shot analysis yielded no result (buffer size: ${buffer.length})`);
      }
      player.hasPeaked       = false;
      player.peak_stroke     = 0;
      player.aboveThreshFrames = 0;
      player.strobeFrames    = 0;
      setShotState(player, 'idle');
    }
    return;
  }

  // ── 4. Orientation Gate (Horizontal Table Alignment) ─────────────────────────
  const isHorizontal = Math.abs(pitch) < 35;
  if (!isHorizontal && !player.hasPeaked) {
    player.aboveThreshFrames = 0;
    player.peak_stroke = 0;
    setShotState(player, 'upright');
    return;
  }
  if (isHorizontal && player._shotState === 'upright') {
    setShotState(player, 'idle');
  }

  // ── 5. Stroke detection (adaptive to 50 Hz / 100 Hz) ─────────────────────────
  const timeoutFrames = Math.max(STROKE_TIMEOUT_F, Math.round(0.40 / Math.max(0.008, player._emaDt)));
  if (!player.hasPeaked) {
    if (strokeMag > STROKE_THRESH_G) {
      player.aboveThreshFrames++;
      if (strokeMag > player.peak_stroke) player.peak_stroke = strokeMag;
      if (player.aboveThreshFrames >= STROKE_ARM_FRAMES) {
        player.hasPeaked    = true;
        player.strobeFrames = 0;
        player.detectedAt   = dashboardLatency.stamp();
        emit('shotStart', { playerId: player.id });
        setShotState(player, 'detecting');
      }
    } else {
      player.aboveThreshFrames = 0;
      player.peak_stroke      *= 0.90;
    }
  } else {
    player.strobeFrames++;
    if (strokeMag > player.peak_stroke) player.peak_stroke = strokeMag;

    const droppedEnough = strokeMag < player.peak_stroke * STROKE_DROP_RATIO;
    const timedOut      = player.strobeFrames >= timeoutFrames;

    if (droppedEnough || timedOut) {
      // At 100 Hz (10 ms), CAPTURE_FRAMES=2 publishes in just 20 ms post-impact!
      player.shotCaptureCountdown = CAPTURE_FRAMES;
      player.hasPeaked        = false;
      player.peak_stroke      = 0;
      player.aboveThreshFrames = 0;
      player.strobeFrames     = 0;
      setShotState(player, 'analyzing');
    }
  }
}

function onDisconnected(player) {
  player.connected  = false;
  player.shotActive = false;
  emit('disconnected', { playerId: player.id });

  // Auto-reconnect after 2 s
  setTimeout(async () => {
    if (!player.device) return;
    try {
      const server  = await player.device.gatt.connect();
      const service = await server.getPrimaryService(SERVICE_UUID);
      player.char   = await service.getCharacteristic(IMU_CHAR_UUID);
      await player.char.startNotifications();
      if (player._notifHandler) player.char.removeEventListener('characteristicvaluechanged', player._notifHandler);
      player._notifHandler = (e) => onNotification(player, e);
      player.char.addEventListener('characteristicvaluechanged', player._notifHandler);
      player.connected = true;
      emit('connected', { playerId: player.id, name: player.device.name });
    } catch (_) { /* Will need manual reconnect */ }
  }, 2000);
}

// ─── Public API ───────────────────────────────────────────────────────────────
export async function connectPlayer(id) {
  if (!navigator.bluetooth) throw new Error('Web Bluetooth not available. Use Chrome on desktop.');

  const player = players[id - 1];
  player.device = await navigator.bluetooth.requestDevice({
    filters: [{ name: 'PoolGod' }, { namePrefix: 'PoolGod' }],
    optionalServices: [SERVICE_UUID],
  });

  player.device.addEventListener('gattserverdisconnected', () => onDisconnected(player));

  const server  = await player.device.gatt.connect();
  const service = await server.getPrimaryService(SERVICE_UUID);
  player.char   = await service.getCharacteristic(IMU_CHAR_UUID);

  await player.char.startNotifications();
  // Remove any stale listener from a prior connection before adding a fresh one
  if (player._notifHandler) player.char.removeEventListener('characteristicvaluechanged', player._notifHandler);
  player._notifHandler = (e) => onNotification(player, e);
  player.char.addEventListener('characteristicvaluechanged', player._notifHandler);

  // ── Grab Custom Battery Characteristic directly from the primary PoolGod service! ──
  try {
    player.battChar = await service.getCharacteristic(BATT_CHAR_UUID);
    
    // Attempt initial read
    try {
      const bData = await player.battChar.readValue();
      emit('battery', { playerId: player.id, level: bData.getUint8(0) });
    } catch(e) { }
    
    await player.battChar.startNotifications();
    player.battChar.addEventListener('characteristicvaluechanged', (e) => {
      emit('battery', { playerId: player.id, level: e.target.value.getUint8(0) });
    });
  } catch(e) { console.log('No custom battery characteristic detected on this device runtime', e); }

  player.connected = true;
  player.ahrs.reset();
  // Full reset on connect — zeroing all three gravity baselines triggers the
  // fast-init path (first 50 packets α=0.5) so baselines settle in < 1 s.
  player.ringBuffer           = [];
  player.shotCaptureCountdown = 0;
  player.ax_gravity           = 0;
  player.ay_gravity           = 0;
  player.az_gravity           = 0;
  player.hasPeaked            = false;
  player.peak_stroke          = 0;
  player.aboveThreshFrames    = 0;
  player.strobeFrames         = 0;
  player._shotState           = 'idle';
  player._dbgCount            = 0;
  emit('connected', { playerId: player.id, name: player.device.name || 'PoolGod' });
}

export async function disconnectPlayer(id) {
  const player = players[id - 1];
  if (player.device?.gatt.connected) await player.device.gatt.disconnect();
  player.device = null;
  player.char   = null;
}

export function clearPlayer(id) {
  const player = players[id - 1];
  if (!player) return;
  player.shots      = [];
  player.ringBuffer = [];
  player.shotActive = false;
  player.ahrs.reset();
  emit('cleared', { playerId: id });
}
