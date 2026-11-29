/**
 * latency.js — stage-by-stage timing for the PoolGod live cueing path.
 *
 * The pipeline we care about is:
 *
 *   IMU sample ──BLE──> app.js decode ──> stroke detect ──> analyzeShot
 *        └──> trainer.js relay send ──WebSocket──> overlay receive ──> OBS paint
 *
 * Nothing here is on a hot path: `sample()` only advances two integer
 * counters per BLE notification, and the mark/report helpers run once per
 * shot. Timing uses performance.now() (monotonic, sub-ms) rather than
 * Date.now() (wall clock, can jump).
 */

export const MAX_SAMPLES = 500;

const EMPTY = () => ({
  count: 0, last: 0, min: Infinity, max: -Infinity, total: 0,
});

export class LatencyTracker {
  constructor(name = 'latency') {
    this.name = name;
    /** @type {Map<string, ReturnType<typeof EMPTY>>} */
    this.stages = new Map();
    this.enabled = true;
    /** Monotonic clock, so a wall-clock adjustment can't corrupt a delta. */
    this._now = (typeof performance !== 'undefined' && performance.now)
      ? () => performance.now()
      : () => Date.now();
  }

  /** Record one observation (ms) under a named stage. */
  record(stage, ms) {
    if (!this.enabled || !Number.isFinite(ms) || ms < 0) return;
    let s = this.stages.get(stage);
    if (!s) { s = EMPTY(); this.stages.set(stage, s); }
    if (s.count >= MAX_SAMPLES) return;
    s.count++;
    s.last = ms;
    s.total += ms;
    if (ms < s.min) s.min = ms;
    if (ms > s.max) s.max = ms;
  }

  /** Timestamp for correlating two events: const t = lt.stamp(); lt.since(t) */
  stamp() { return this._now(); }

  /** Elapsed ms since a stamp() — used to measure a span you're inside of. */
  since(t0) { return this._now() - t0; }

  /**
   * Cross-machine clock correction. The dashboard and the OBS overlay are
   * separate browsers (often separate machines), so their clocks share no
   * epoch. We calibrate from the minimum observed skew (localNow - remoteTime):
   * each topic is emitted in order, so the smallest skew we ever see is the
   * closest any message has come to zero real transit time, and is the best
   * available estimate of the fixed clock offset.
   *
   * Returns the baseline skew. Transit is then `skew - baseline`:
   *
   *     transit = (localNow - remoteTime) - offsetFor(...)
   *
   * Consequence worth knowing: the reported value is 'transit above the
   * best-case message so far', so a very fast message reads ~0 and the first
   * few are the least reliable. Treat the steady-state figure as the number
   * that matters, not any single reading.
   */
  offsetFor(topic, remoteTime, localNow) {
    let o = this._offsets || (this._offsets = new Map());
    const skew = localNow - remoteTime;
    let st = o.get(topic);
    if (!st) { st = { offset: skew, samples: 0 }; o.set(topic, st); }
    if (st.samples < MAX_SAMPLES) {
      st.samples++;
      if (skew < st.offset) st.offset = skew;
    }
    return st.offset;
  }

  /** Per-stage summary sorted by how much latency the stage contributes. */
  summary() {
    const rows = [];
    let total = 0;
    for (const [stage, s] of this.stages) {
      if (!s.count) continue;
      rows.push({
        stage,
        count: s.count,
        last:  round(s.last),
        mean:  round(s.total / s.count),
        min:   round(s.min),
        max:   round(s.max),
      });
      total += s.total;
    }
    rows.sort((a, b) => b.mean - a.mean);
    return rows;
  }

  reset() { this.stages.clear(); if (this._offsets) this._offsets.clear(); }

  /**
   * Log a compact per-stage table. We log the tabular breakdown rather than a
   * single end-to-end number because the whole point is finding which stage
   * dominates.
   */
  report(label = this.name) {
    const rows = this.summary();
    if (!rows.length) { console.log(`[PoolGod ${label}] no measurements yet`); return rows; }
    console.log(`[PoolGod ${label}] stage timings (ms)`);
    for (const r of rows) {
      console.log(
        `  ${r.stage.padEnd(26)} n=${String(r.count).padStart(4)}` +
        `  last=${String(r.last).padStart(7)}  mean=${String(r.mean).padStart(7)}` +
        `  min=${String(r.min).padStart(7)}  max=${String(r.max).padStart(7)}`
      );
    }
    return rows;
  }
}

function round(n) { return Math.round(n * 10) / 10; }

/**
 * Shared instance used by the dashboard (imported by app.js and trainer.js).
 *
 * poolgod-obs-overlay.html keeps a deliberately separate inline copy of this
 * tracker (and of relay-url.js), because that file is also shipped as a
 * standalone .html inside the Commentator Plugin's OBS package and loaded via
 * file:// — where ES module imports are blocked. The copy here is the one
 * covered by tests/latency.test.js; keep the overlay's copy in step.
 */
export const dashboardLatency = new LatencyTracker('dashboard');

// Expose for manual poking from DevTools. Usage on the dashboard:
//   poolgod.report()
// Guarded because this module is also imported by the node:test suite, where
// `window` does not exist.
if (typeof window !== 'undefined') {
  window.poolgod = window.poolgod || {};
  window.poolgod.report = () => dashboardLatency.report('dashboard');
  window.poolgod.latency = dashboardLatency;
}
