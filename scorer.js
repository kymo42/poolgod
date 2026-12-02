/**
 * PoolGod Shot Quality Scorer
 *
 * Analyses a buffered shot sample array and returns quality metrics.
 *
 * Each sample: { ax, ay, az (g), gx, gy, gz (deg/s), roll, pitch, yaw (degrees) }
 * Sample rate: 50Hz (20ms interval)
 *
 * Cue axis convention (as mounted on cue butt, USB-C facing back):
 *   X axis = cue long axis (forward/back along cue)
 *   Y axis = lateral (left/right deviation)
 *   Z axis = vertical (up/down deviation)
 *
 * Gyro convention for cue:
 *   GyrX = spin around cue axis (side/top spin tendency)
 *   GyrY = vertical wobble (up/down deviation)
 *   GyrZ = horizontal wobble (left/right deviation)
 */

const SAMPLE_HZ    = 50;
const SAMPLE_SECS  = 1.0 / SAMPLE_HZ;

// Gravity constant for velocity integration scaling
const G = 9.81;

/** Variance of an array */
function variance(arr) {
  if (arr.length === 0) return 0;
  const mean = arr.reduce((s, v) => s + v, 0) / arr.length;
  return arr.reduce((s, v) => s + (v - mean) ** 2, 0) / arr.length;
}

/** Root Mean Square of an array */
function rms(arr) {
  if (arr.length === 0) return 0;
  return Math.sqrt(arr.reduce((s, v) => s + v * v, 0) / arr.length);
}

/** Clamp value between 0 and 100 */
function pct(v) { return Math.max(0, Math.min(100, v)); }

/**
 * Analyse a shot using peak-velocity anchored double integration.
 * @param {Array} samples - Ring buffer of horizontal IMU samples
 * @param {number} peakRoll - Roll angle (deg) at shot moment
 * @returns {ShotResult}
 */
export function analyzeShot(samples, peakRoll = 0, focusMode = 'balanced') {
  if (!samples || samples.length < 20) return null;

  const n = samples.length;
  const defaultDt = 0.02; // 50 Hz fallback when samples omit per-frame dt

  // Precompute validated per-sample dt array once (zero repeated checks, 50Hz & 100Hz agnostic)
  const dtArr = new Float32Array(n);
  let totalSec = 0;
  for (let i = 0; i < n; i++) {
    const rawDt = samples[i].dt;
    const dt = (rawDt && rawDt > 0.002 && rawDt < 0.1) ? rawDt : defaultDt;
    dtArr[i] = dt;
    totalSec += dt;
  }
  const avgDt = totalSec / n;
  const effHz = 1.0 / avgDt;
  const sumDtMs = (fromIdx, toIdx) => {
    const a = Math.max(0, fromIdx);
    const b = Math.min(n - 1, toIdx);
    let s = 0;
    for (let i = a; i < b; i++) s += dtArr[i];
    return Math.round(s * 1000);
  };

  // ── 1. Find the static gravity baseline (zero-allocation single-pass search) ─
  const windowLen = Math.min(Math.max(5, Math.round(0.4 / avgDt)), Math.max(5, Math.floor(n * 0.3)));
  let bestStart = 0;
  let minVar = Infinity;
  const maxSearch = Math.max(0, n - windowLen);
  const step = Math.max(1, Math.floor(windowLen / 2));

  for (let i = 0; i <= maxSearch; i += step) {
    let sx = 0, sy = 0, sz = 0;
    for (let j = i; j < i + windowLen; j++) {
      const sp = samples[j];
      sx += sp.ax; sy += sp.ay; sz += sp.az;
    }
    const mx = sx / windowLen, my = sy / windowLen, mz = sz / windowLen;
    let vx = 0, vy = 0, vz = 0;
    for (let j = i; j < i + windowLen; j++) {
      const sp = samples[j];
      const dx = sp.ax - mx, dy = sp.ay - my, dz = sp.az - mz;
      vx += dx * dx; vy += dy * dy; vz += dz * dz;
    }
    const totVar = (vx + vy + vz) / windowLen;
    if (totVar < minVar) {
      minVar = totVar;
      bestStart = i;
    }
  }

  let bx = 0, by = 0, bz = 0;
  for (let j = bestStart; j < bestStart + windowLen; j++) {
    bx += samples[j].ax; by += samples[j].ay; bz += samples[j].az;
  }
  const axBaseline = bx / windowLen;
  const ayBaseline = by / windowLen;
  const azBaseline = bz / windowLen;

  // ── 2. Auto-detect stroke axis and double-integrate ─────────────────────────
  const bases = [axBaseline, ayBaseline, azBaseline];
  const keys  = ['ax', 'ay', 'az'];
  // Time-constant leak equivalent to 0.99 per 20 ms regardless of 50Hz / 100Hz cadence
  const leakRate = Math.pow(0.99, avgDt / 0.02);

  let bestAxis = 0, bestPeakV = 0;
  const velArrays = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];

  for (let a = 0; a < 3; a++) {
    let v = 0, peak = 0;
    const key = keys[a], base = bases[a];
    const arr = velArrays[a];
    for (let i = 0; i < n; i++) {
      const dt = dtArr[i];
      const da = samples[i][key] - base;
      v += da * G * dt;
      v *= leakRate;
      arr[i] = v;
      const av = Math.abs(v);
      if (av > peak) peak = av;
    }
    if (peak > bestPeakV) { bestPeakV = peak; bestAxis = a; }
  }

  // Build v_x and p_x from the winning axis, plus lateral (p_y) and vertical (p_z)
  const v_x = velArrays[bestAxis];
  const latAxis = (bestAxis + 1) % 3;
  const vertAxis = (bestAxis + 2) % 3;
  const v_y = velArrays[latAxis];
  const v_z = velArrays[vertAxis];

  const p_x = new Float32Array(n);
  const p_y = new Float32Array(n);
  const p_z = new Float32Array(n);
  let posX = 0, posY = 0, posZ = 0;
  for (let i = 0; i < n; i++) {
    const dt = dtArr[i];
    posX += v_x[i] * dt;
    posY += v_y[i] * dt;
    posZ += v_z[i] * dt;
    p_x[i] = posX;
    p_y[i] = posY;
    p_z[i] = posZ;
  }

  // Find the impact index (peak absolute velocity)
  let maxAbsVel = 0, impactIdx = 0;
  for (let i = 0; i < n; i++) {
    const av = Math.abs(v_x[i]);
    if (av > maxAbsVel) { maxAbsVel = av; impactIdx = i; }
  }

  // If the stroke produced negative velocity (sensor mounted tail-end first),
  // flip arrays so all downstream position maths stay consistent.
  const axisSign = v_x[impactIdx] < 0 ? -1 : 1;
  if (axisSign < 0) {
    for (let i = 0; i < n; i++) { v_x[i] = -v_x[i]; p_x[i] = -p_x[i]; }
  }

  // Abort if buffer has zero context
  if (impactIdx < 1 || impactIdx > n - 1) return null;

  // ── Find Start of Delivery & End of Follow-Through ────────────────────────
  // Scan backward up to 600 ms from impact until forward velocity is near zero
  const delivLookback = Math.max(15, Math.round(0.60 / avgDt));
  let startDelivIdx = impactIdx;
  for (let i = impactIdx; i >= Math.max(0, impactIdx - delivLookback); i--) {
    if (v_x[i] <= v_x[startDelivIdx]) {
      startDelivIdx = i;
    }
    if (v_x[i] < maxAbsVel * 0.10) {
      startDelivIdx = i;
      break;
    }
  }

  // Reject instantaneous shocks (e.g. floor bumps, object taps) that lack a forward delivery phase
  if (impactIdx - startDelivIdx < 2) return null;

  // Reject impacts that occurred while cue was upright (|pitch| >= 40°)
  if (Math.abs(samples[impactIdx].pitch || 0) >= 40) return null;

  // ── ZUPT-Anchored Forward Velocity Refinement ─────────────────────────────
  let zuptPeakVel = 0;
  for (let i = startDelivIdx + 1; i <= impactIdx; i++) {
    const da = (samples[i][keys[bestAxis]] - bases[bestAxis]) * axisSign;
    zuptPeakVel += da * G * dtArr[i];
  }
  const maxForwardVel = Math.max(maxAbsVel, zuptPeakVel * 0.85);

  // Abort if this looks like negligible noise (< 0.08 m/s)
  if (maxForwardVel < 0.08) return null;

  // ── 3. Physical Metrics ────────────────────────────────────────────────────
  const peakVelMs = maxForwardVel;
  const speedKmh  = Math.max(0, peakVelMs * 3.6);

  // End of follow-through: scan forward up to 200 ms post-impact
  const followLookahead = Math.max(8, Math.round(0.20 / avgDt));
  let endFollowIdx = impactIdx;
  for (let i = impactIdx; i < Math.min(n, impactIdx + followLookahead); i++) {
    endFollowIdx = i;
    if (v_x[i] < peakVelMs * 0.20) break;
  }

  const K_PENDULUM = 0.55;

  let backstrokeM = 0;
  const v_start = v_x[startDelivIdx];
  for (let i = startDelivIdx; i <= impactIdx; i++) {
    backstrokeM += Math.max(0, v_x[i] - v_start) * dtArr[i];
  }
  const rawBackstrokeCm = +(backstrokeM * K_PENDULUM * 100).toFixed(1);
  const backstrokeCm = Math.min(28.0, Math.max(4.0, rawBackstrokeCm));

  let followM = 0;
  const v_end = v_x[endFollowIdx];
  for (let i = impactIdx; i <= endFollowIdx; i++) {
    followM += Math.max(0, v_x[i] - v_end) * dtArr[i];
  }
  const rawFollowThruCm = +(followM * K_PENDULUM * 100).toFixed(1);
  const followThruCm = Math.min(22.0, Math.max(3.0, rawFollowThruCm));

  const deliveryPhase   = samples.slice(startDelivIdx, impactIdx + 1);
  const followThruPhase = samples.slice(impactIdx, endFollowIdx + 1);

  // ── Wrist Twist / Impact Roll (Relative to Delivery Start) ────────────────
  let rawRollDelta = (samples[impactIdx].roll || 0) - (samples[startDelivIdx].roll || 0);
  while (rawRollDelta > 180)  rawRollDelta -= 360;
  while (rawRollDelta < -180) rawRollDelta += 360;
  const impactRoll = +rawRollDelta.toFixed(1);

  // ── Dynamic Pitch Change During Delivery (Shoulder / Elbow Drop Detector) ─
  const pStart0 = Math.max(0, startDelivIdx - 1);
  const pStart1 = Math.min(n - 1, startDelivIdx + 1);
  let startPitchSum = 0, startPitchCnt = 0;
  for (let i = pStart0; i <= pStart1; i++) {
    startPitchSum += (samples[i].pitch || 0);
    startPitchCnt++;
  }
  const startPitch = startPitchCnt > 0 ? startPitchSum / startPitchCnt : (samples[startDelivIdx].pitch || 0);
  const impactPitch = samples[impactIdx].pitch || 0;
  const deliveryPitchDelta = +(impactPitch - startPitch).toFixed(1);
  let maxPitchExcursion = Math.abs(deliveryPitchDelta);
  for (let i = startDelivIdx; i <= impactIdx; i++) {
    const dev = Math.abs((samples[i].pitch || 0) - startPitch);
    if (dev > maxPitchExcursion) maxPitchExcursion = dev;
  }
  const elbowDropDeg   = +maxPitchExcursion.toFixed(1);
  const elbowDropScore = pct(100 - Math.max(0, elbowDropDeg - 0.6) * 18);

  // ── 4. Quality Metrics ─────────────────────────────────────────────────────
  const lateralRates = deliveryPhase.map(s => Math.sqrt(s.gy**2 + s.gz**2));
  const straightRms  = rms(lateralRates);
  const straightness = pct(100 - straightRms * 1.5);

  const spinRms  = rms(deliveryPhase.map(s => s.gx));
  const spinScore = pct(100 - spinRms * 0.8);

  const levelScore = pct(100 - Math.abs(impactRoll) * 4);

  // Follow-through Quality: Smoothness after impact (exact dt derivative)
  let followScore = 100;
  if (followThruPhase.length > 2) {
    let validJerks = 0;
    let jerkSqSum = 0;
    let prevMag = Math.sqrt(followThruPhase[0].ax**2 + followThruPhase[0].ay**2 + followThruPhase[0].az**2);
    for (let i = 1; i < followThruPhase.length; i++) {
      const sp = followThruPhase[i];
      const curMag = Math.sqrt(sp.ax**2 + sp.ay**2 + sp.az**2);
      const dt = dtArr[impactIdx + i] || avgDt;
      const j = Math.abs(curMag - prevMag) / dt;
      jerkSqSum += j * j;
      validJerks++;
      prevMag = curMag;
    }
    if (validJerks > 0) {
      const jerkRms = Math.sqrt(jerkSqSum / validJerks);
      followScore = pct(100 - jerkRms * 2.0);
    }
  }

  // ── 5. Stay-Down ──────────────────────────────────────────────────────────
  let stayDownSamples = 0;
  let stayDownEndIdx = endFollowIdx;
  for (let i = endFollowIdx; i < n; i++) {
    const s = samples[i];
    const angMov = Math.sqrt(s.gy ** 2 + s.gz ** 2);
    if (angMov > 35) break;
    stayDownSamples++;
    stayDownEndIdx = i;
  }
  const stayDownMs    = stayDownSamples > 0 ? Math.max(Math.round(avgDt * 1000), sumDtMs(endFollowIdx, stayDownEndIdx + 1)) : 0;
  const totalAvailable = Math.max(1, n - endFollowIdx);
  const stayDownScore = pct(Math.round((stayDownSamples / totalAvailable) * 100));

  // ── 6. Pause Duration & True Backswing / Feathering Detection ─────────────
  let pauseSamples = 0;
  let pauseStartIdx = startDelivIdx;
  const pauseLookback = Math.max(20, Math.round(0.70 / avgDt));
  const pauseSearchStart = Math.max(0, startDelivIdx - pauseLookback);
  for (let i = startDelivIdx; i >= pauseSearchStart; i--) {
    const s = samples[i];
    const strokeAccel = Math.sqrt((s.ax - axBaseline)**2 + (s.ay - ayBaseline)**2 + (s.az - azBaseline)**2);
    const gyroSpeed   = Math.sqrt(s.gx**2 + s.gy**2 + s.gz**2);
    const lowVel      = Math.abs(v_x[i]) < Math.max(0.25, peakVelMs * 0.30);
    if ((strokeAccel < 0.35 || lowVel) && gyroSpeed < 75) {
      pauseSamples++;
      pauseStartIdx = i;
    } else {
      if (i > pauseSearchStart) {
        const prevS = samples[i - 1];
        const prevAccel = Math.sqrt((prevS.ax - axBaseline)**2 + (prevS.ay - ayBaseline)**2 + (prevS.az - azBaseline)**2);
        if (prevAccel < 0.35) continue;
      }
      break;
    }
  }
  const pauseTimeMs = Math.min(800, pauseSamples > 0 ? Math.max(Math.round(avgDt * 1000), sumDtMs(pauseStartIdx, startDelivIdx + 1)) : 0);

  let backswingStartIdx = pauseStartIdx;
  const bsLookback = Math.max(30, Math.round(0.90 / avgDt));
  const bsSearchLimit = Math.max(0, pauseStartIdx - bsLookback);
  let foundBackswingMotion = false;
  for (let i = pauseStartIdx - 1; i >= bsSearchLimit; i--) {
    const s = samples[i];
    const da = (s[keys[bestAxis]] - bases[bestAxis]) * axisSign;
    if (v_x[i] < -0.03 || da < -0.08) {
      foundBackswingMotion = true;
      backswingStartIdx = i;
    } else if (foundBackswingMotion && v_x[i] >= 0 && da >= -0.02) {
      break;
    }
  }

  let featherCount = 0;
  let inFeatherLobe = false;
  const featherEnd = foundBackswingMotion ? backswingStartIdx : pauseStartIdx;
  for (let i = 1; i < featherEnd; i++) {
    const velMag = Math.abs(v_x[i]);
    if (!inFeatherLobe && velMag > 0.08) {
      inFeatherLobe = true;
    } else if (inFeatherLobe && (v_x[i] * v_x[i - 1] <= 0 || velMag < 0.03)) {
      featherCount++;
      inFeatherLobe = false;
    }
  }
  featherCount = Math.max(0, Math.round(featherCount / 2));

  // ── 7. Detailed Phase Timing & Biomechanical Telemetry ───────────────────
  const deliveryDurationMs  = Math.max(20, sumDtMs(startDelivIdx, impactIdx));
  const followDurationMs    = Math.max(20, sumDtMs(impactIdx, endFollowIdx));
  const measuredBsMs        = sumDtMs(backswingStartIdx, pauseStartIdx);
  const backswingDurationMs = (foundBackswingMotion && measuredBsMs >= 80)
    ? Math.min(950, measuredBsMs)
    : Math.max(120, Math.min(900, Math.round(deliveryDurationMs * 2.6)));
  const rhythmRatioVal      = +(backswingDurationMs / deliveryDurationMs).toFixed(1);
  const rhythmRatio         = `${rhythmRatioVal}:1`;

  // True Lateral Deviation Trace in mm (anchored at startDelivIdx)
  const latOrigin = p_y[startDelivIdx] || 0;
  const padFrames = Math.max(4, Math.round(0.10 / avgDt));
  const strokeSliceStart = Math.max(0, startDelivIdx - padFrames);
  const strokeSliceEnd   = Math.min(n - 1, endFollowIdx + padFrames);
  const traceLateralMm   = [];
  let maxLateralDevMm    = 0;
  let peakSignedLatMm    = 0;
  for (let i = strokeSliceStart; i <= strokeSliceEnd; i++) {
    const posDevMm  = (p_y[i] - latOrigin) * K_PENDULUM * 1000;
    const gyroDevMm = ((samples[i].gz || 0) * 0.035);
    const devMm     = +(posDevMm + gyroDevMm).toFixed(2);
    traceLateralMm.push(devMm);
    if (Math.abs(devMm) > maxLateralDevMm) {
      maxLateralDevMm = +Math.abs(devMm).toFixed(2);
      if (i >= startDelivIdx && i <= impactIdx) peakSignedLatMm = devMm;
    }
  }
  const steerDir = Math.abs(peakSignedLatMm) < 1.2 ? 'center' : (peakSignedLatMm > 0 ? 'right' : 'left');

  // Tip Deflection & Contact Offset (estimated from roll twist & gyro spin at impact)
  const tipDeflectionX = +((samples[impactIdx].gx || 0) * 0.04 + (rawRollDelta * 0.08)).toFixed(1);
  const tipDeflectionY = +((samples[impactIdx].pitch || 0) * 0.12).toFixed(1);
  const powerScore     = pct(Math.min(100, Math.round((peakVelMs / 4.2) * 100)));
  const pauseScore     = pct(Math.min(100, Math.round((pauseTimeMs / 350) * 100)));

  // ── 8. Overall Score (Weighted by Focus Mode) ──────────────────────────────
  const followDistScore = pct((followThruCm / 15) * 100);

  let overall = 0;
  if (focusMode === 'straightness') {
    overall = Math.round(straightness * 0.90 + followScore * 0.10);
  } else if (focusMode === 'smoothness') {
    overall = Math.round(followScore * 0.90 + straightness * 0.10);
  } else if (focusMode === 'follow') {
    overall = Math.round(followDistScore * 0.90 + straightness * 0.10);
  } else if (focusMode === 'speed') {
    overall = Math.round(powerScore * 0.70 + straightness * 0.20 + followScore * 0.10);
  } else if (focusMode === 'elbow-drop') {
    overall = Math.round(elbowDropScore * 0.80 + straightness * 0.20);
  } else if (focusMode === 'stay-down') {
    overall = Math.round(stayDownScore * 0.80 + straightness * 0.20);
  } else if (focusMode === 'pause') {
    overall = Math.round(pauseScore * 0.80 + straightness * 0.20);
  } else if (focusMode === 'quiet-wrist') {
    overall = Math.round(levelScore * 0.80 + straightness * 0.20);
  } else {
    overall = Math.round(
      straightness * 0.35 +
      spinScore    * 0.20 +
      followScore  * 0.20 +
      stayDownScore* 0.15 +
      levelScore   * 0.10
    );
  }

  const grade = gradeFor(overall);

  const radar = {
    power:        powerScore,
    straightness: Math.round(straightness),
    smoothness:   Math.round(followScore),
    pause:        pauseScore,
    follow:       pct(Math.min(100, Math.round((followThruCm / 18) * 100))),
    stayDown:     Math.round(stayDownScore)
  };

  return {
    straightness:        Math.round(straightness),
    speedMs:            +peakVelMs.toFixed(2),
    speedKmh:           +speedKmh.toFixed(1),
    levelScore:         Math.round(levelScore),
    spinScore:          Math.round(spinScore),
    followScore:        Math.round(followScore),
    backstrokeCm:       +backstrokeCm.toFixed(1),
    followThruCm:       +followThruCm.toFixed(1),
    pauseTimeMs,
    stayDownMs,
    stayDownScore:       Math.round(stayDownScore),
    deliveryDurationMs,
    followDurationMs,
    backswingDurationMs,
    rhythmRatio,
    featherCount,
    maxLateralDevMm,
    steerDir,
    deliveryPitchDelta,
    elbowDropDeg,
    elbowDropScore:     Math.round(elbowDropScore),
    tipDeflectionX,
    tipDeflectionY,
    powerScore,
    radar,
    impactRoll,
    overall,
    grade,
    durationMs:         Math.round(totalSec * 1000),
    sampleHz:           Math.round(effHz),
    timestamp:          Date.now(),
    samples:            n,
    impactIdx,
    startDelivIdx,
    endFollowIdx,
    pauseStartIdx,
    backswingStartIdx:  foundBackswingMotion ? backswingStartIdx : Math.max(0, pauseStartIdx - Math.round((backswingDurationMs / 1000) / avgDt)),
    tracePos:           Array.from(p_x),
    tracePosY:          Array.from(p_y),
    tracePosZ:          Array.from(p_z),
    traceVel:           Array.from(v_x),
    traceRoll:          samples.map(s => s.roll || 0),
    traceLateralMm,
  };
}

/** Map a 0–100 score to a letter grade */
export function gradeFor(score) {
  if (score >= 93) return 'A+';
  if (score >= 87) return 'A';
  if (score >= 83) return 'A-';
  if (score >= 78) return 'B+';
  if (score >= 73) return 'B';
  if (score >= 68) return 'B-';
  if (score >= 63) return 'C+';
  if (score >= 57) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}

/** Grade → CSS class name for colour coding */
export function gradeClass(grade) {
  if (grade.startsWith('A')) return 'grade-a';
  if (grade.startsWith('B')) return 'grade-b';
  if (grade.startsWith('C')) return 'grade-c';
  return 'grade-d';
}

/**
 * Calculate consistency score from the last N shot results.
 * @param {Array<ShotResult>} shots
 * @returns {number} 0–100
 */
export function consistencyScore(shots) {
  if (shots.length < 2) return null;
  const scores = shots.map(s => s.overall);
  const v = variance(scores);
  return Math.round(pct(100 - v * 0.5));
}

/**
 * Practice Coach — evaluates a shot against 8 major biomechanical pool stroke flaws
 * and returns a short, actionable spoken prompt + visual tip for the chosen drill.
 *
 * Supported drillMode values:
 *   'auto-coach' | 'elbow-drop' | 'stay-down' | 'pause' | 'straightness' |
 *   'quiet-wrist' | 'follow' | 'rhythm' | 'feathers' | 'balanced' | 'smoothness' | 'speed'
 */
export const PRACTICE_DRILLS = {
  'auto-coach':   { label: 'Auto-Coach (All Flaws)', target: 'Clean stroke across all 8 checks' },
  'elbow-drop':   { label: 'Shoulder / Elbow Drop',  target: 'Dynamic pitch change ≤ 1.8°' },
  'stay-down':    { label: 'Stay-Down Discipline',   target: 'Hold finish ≥ 800 ms' },
  'pause':        { label: 'Backswing Pause',        target: 'Transition pause ≥ 180 ms' },
  'straightness': { label: 'Straight Delivery',      target: 'Straightness ≥ 84% (no L/R steer)' },
  'quiet-wrist':  { label: 'Quiet Wrist (Roll)',     target: 'Impact roll within ±2.2°' },
  'follow':       { label: 'Full Follow-Through',    target: 'Follow-through ≥ 11 cm & smooth' },
  'rhythm':       { label: 'Slow-Back Rhythm',       target: 'Backswing:delivery ratio ≥ 1.8:1' },
  'feathers':     { label: 'Decisive Pre-Shot',      target: 'Practice strokes ≤ 6 feathers' },
  'balanced':     { label: 'Balanced',               target: 'All-around stroke quality' },
  'smoothness':   { label: 'Smoothness',             target: 'Jerk-free acceleration through impact' },
  'speed':        { label: 'Speed Control',          target: 'Consistent tip speed' },
};

export function evaluatePracticeCoach(s, drillMode = 'auto-coach') {
  if (!s) return null;
  const drill = PRACTICE_DRILLS[drillMode] ? drillMode : 'auto-coach';
  const drillLabel = PRACTICE_DRILLS[drill].label;

  const elbowDrop   = Number(s.elbowDropDeg ?? 0);
  const stayDownMs  = Number(s.stayDownMs ?? 0);
  const pauseMs     = Number(s.pauseTimeMs ?? 0);
  const straight    = Number(s.straightness ?? 100);
  const steerDir    = s.steerDir || 'center';
  const rollAbs     = Math.abs(Number(s.impactRoll ?? 0));
  const rollDir     = Number(s.impactRoll ?? 0) >= 0 ? 'clockwise' : 'counter-clockwise';
  const followCm    = Number(s.followThruCm ?? 0);
  const followScore = Number(s.followScore ?? 100);
  const ratioVal    = parseFloat(String(s.rhythmRatio || '2.4').split(':')[0]) || 2.4;
  const feathers    = Number(s.featherCount ?? 0);

  // Build normalized check objects (severity 0 = pass, >0 = fault intensity)
  const checks = {
    'elbow-drop': {
      key: 'elbow-drop',
      label: 'Shoulder / Elbow Drop',
      passed: elbowDrop <= 1.8,
      severity: elbowDrop > 1.8 ? (elbowDrop - 1.8) * 28 : 0,
      metricText: `${elbowDrop.toFixed(1)}° pitch dip`,
      headline: `Shoulder / elbow dropped ${elbowDrop.toFixed(1)}°`,
      tip: 'Keep your back shoulder and elbow pinned through contact — let only the forearm pendulum.',
      voicePrompt: `You dropped your shoulder or elbow ${elbowDrop.toFixed(1)} degrees. Keep your elbow pinned through the ball.`,
      passPrompt: `Level delivery, ${elbowDrop.toFixed(1)} degrees.`,
    },
    'stay-down': {
      key: 'stay-down',
      label: 'Stay-Down',
      passed: stayDownMs >= 800,
      severity: stayDownMs < 800 ? ((800 - stayDownMs) / 800) * 85 : 0,
      metricText: `${stayDownMs} ms hold`,
      headline: `Jumped up early (${stayDownMs} ms)`,
      tip: 'Freeze your head and cue tip after contact until the object ball reaches the pocket.',
      voicePrompt: `Popped up at ${stayDownMs} milliseconds. Stay down until the ball drops.`,
      passPrompt: `Solid stay-down, ${(stayDownMs / 1000).toFixed(1)} seconds.`,
    },
    'pause': {
      key: 'pause',
      label: 'Backswing Pause',
      passed: pauseMs >= 180,
      severity: pauseMs < 180 ? ((180 - pauseMs) / 180) * 80 : 0,
      metricText: `${pauseMs} ms pause`,
      headline: `Rushed transition (${pauseMs} ms pause)`,
      tip: 'Come to a distinct, calm stop at the back of your backswing before accelerating forward.',
      voicePrompt: `Rushed the transition, ${pauseMs} millisecond pause. Pause a beat at the back.`,
      passPrompt: `Calm pause, ${pauseMs} milliseconds.`,
    },
    'straightness': {
      key: 'straightness',
      label: 'Straight Delivery',
      passed: straight >= 84,
      severity: straight < 84 ? (84 - straight) * 2.4 : 0,
      metricText: `${straight}% straight`,
      headline: steerDir === 'center' ? `Lateral wobble (${straight}%)` : `Steered ${steerDir} through impact (${straight}%)`,
      tip: steerDir === 'center'
        ? 'Relax your grip hand and align your forearm directly under the cue line.'
        : `Your cue drifted ${steerDir} on delivery — loosen the grip and check your elbow alignment.`,
      voicePrompt: steerDir === 'center'
        ? `Cue wobbled off line, ${straight} percent straight. Relax your grip.`
        : `Steered ${steerDir} through impact. Loosen your grip hand.`,
      passPrompt: `Dead straight, ${straight} percent.`,
    },
    'quiet-wrist': {
      key: 'quiet-wrist',
      label: 'Quiet Wrist',
      passed: rollAbs <= 2.2,
      severity: rollAbs > 2.2 ? (rollAbs - 2.2) * 22 : 0,
      metricText: `${rollAbs.toFixed(1)}° roll`,
      headline: `Wrist twisted ${rollAbs.toFixed(1)}° ${rollDir}`,
      tip: 'Cradle the cue lightly in your fingers — avoid squeezing or turning your wrist at contact.',
      voicePrompt: `Wrist twisted ${rollAbs.toFixed(1)} degrees ${rollDir} at impact. Quiet the grip hand.`,
      passPrompt: `Quiet wrist, ${rollAbs.toFixed(1)} degrees roll.`,
    },
    'follow': {
      key: 'follow',
      label: 'Follow-Through',
      passed: followCm >= 11 && followScore >= 72,
      severity: (followCm < 11 ? (11 - followCm) * 7 : 0) + (followScore < 72 ? (72 - followScore) * 1.6 : 0),
      metricText: `${followCm.toFixed(1)} cm · ${followScore}% smooth`,
      headline: followCm < 11 ? `Short jab (${followCm.toFixed(1)} cm follow-through)` : `Decelerated at impact (${followScore}% smooth)`,
      tip: 'Accelerate smoothly through the cue ball and finish with your grip hand near your chest.',
      voicePrompt: followCm < 11
        ? `Short jab, ${Math.round(followCm)} centimeters. Follow through the cue ball.`
        : `Decelerated at impact. Accelerate smoothly through the ball.`,
      passPrompt: `Smooth follow-through, ${Math.round(followCm)} centimeters.`,
    },
    'rhythm': {
      key: 'rhythm',
      label: 'Stroke Rhythm',
      passed: ratioVal >= 1.8,
      severity: ratioVal < 1.8 ? (1.8 - ratioVal) * 45 : 0,
      metricText: `${s.rhythmRatio || '—'} ratio`,
      headline: `Backswing too fast (${s.rhythmRatio || '—'})`,
      tip: 'Draw the cue back slowly and deliberately — aim for a 2-to-1 or 3-to-1 slow-back, smooth-through tempo.',
      voicePrompt: `Backswing was too fast. Draw back slower than you deliver.`,
      passPrompt: `Great tempo, ${s.rhythmRatio}.`,
    },
    'feathers': {
      key: 'feathers',
      label: 'Pre-Shot Decisiveness',
      passed: feathers <= 6,
      severity: feathers > 6 ? (feathers - 6) * 18 : 0,
      metricText: `${feathers} feathers`,
      headline: `Over-feathering (${feathers} practice strokes)`,
      tip: 'Aim for 2 to 4 rhythmic warm-up strokes — too many feathers invite tension and second-guessing.',
      voicePrompt: `${feathers} practice strokes. Trust your line and pull the trigger sooner.`,
      passPrompt: `Decisive rhythm, ${feathers} feathers.`,
    },
  };

  // Single-flaw drill modes
  if (checks[drill]) {
    const c = checks[drill];
    return {
      drill,
      drillLabel,
      passed: c.passed,
      faultKey: c.passed ? null : c.key,
      headline: c.passed ? `Clean rep — ${c.label}` : c.headline,
      tip: c.passed ? PRACTICE_DRILLS[drill].target : c.tip,
      voicePrompt: c.passed ? c.passPrompt : c.voicePrompt,
      metricText: c.metricText,
      allFaults: Object.values(checks).filter(x => !x.passed).map(x => x.key),
    };
  }

  // Auto-Coach (and Balanced / Smoothness / Speed fallback): pick worst single fault
  const faults = Object.values(checks).filter(c => !c.passed).sort((a, b) => b.severity - a.severity);
  if (faults.length > 0) {
    const worst = faults[0];
    return {
      drill,
      drillLabel,
      passed: false,
      faultKey: worst.key,
      headline: worst.headline,
      tip: worst.tip,
      voicePrompt: worst.voicePrompt,
      metricText: worst.metricText,
      allFaults: faults.map(f => f.key),
    };
  }

  return {
    drill,
    drillLabel,
    passed: true,
    faultKey: null,
    headline: `Clean stroke — Grade ${s.grade} (${s.overall}/100)`,
    tip: 'All 8 biomechanical checks passed. Repeat that exact feel.',
    voicePrompt: `Clean stroke. Grade ${s.grade}.`,
    metricText: `${s.overall}/100`,
    allFaults: [],
  };
}
