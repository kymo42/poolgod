/**
 * Tests for the latency work: relay URL resolution and the stage tracker.
 *
 * defaultRelayUrl() reads `location` at call time, so we swap a fake global
 * per test and restore it afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultRelayUrl } from '../relay-url.js';
import { LatencyTracker } from '../latency.js';

const LOCAL = 'ws://localhost:8182';

function withLocation(loc, fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'location');
  const prev = globalThis.location;
  if (loc === undefined) delete globalThis.location;
  else globalThis.location = loc;
  try { return fn(); }
  finally {
    if (had) globalThis.location = prev;
    else delete globalThis.location;
  }
}

const loc = (hostname, protocol = 'https:', search = '', host = hostname) =>
  ({ hostname, protocol, search, host });

test('relay: no location falls back to the local relay', () => {
  withLocation(undefined, () => assert.equal(defaultRelayUrl(), LOCAL));
});

test('relay: plain HTTP dev server uses the local relay', () => {
  withLocation(loc('localhost', 'http:', '', 'localhost:3000'),
    () => assert.equal(defaultRelayUrl(), LOCAL));
});

test('relay: 127.0.0.1 and private LAN hosts use the local relay', () => {
  for (const host of ['127.0.0.1', '192.168.1.50', '10.0.0.7', '172.16.4.9', 'box.localhost']) {
    withLocation(loc(host), () =>
      assert.equal(defaultRelayUrl(), LOCAL, `${host} should use the local relay`));
  }
});

test('relay: HTTPS on a public host uses the Cloudflare Durable Object', () => {
  withLocation(loc('poolgod.fyi'), () =>
    assert.equal(defaultRelayUrl(), 'wss://poolgod.fyi/relay?room=default'));
});

test('relay: room is carried through and URL-encoded', () => {
  withLocation(loc('poolgod.fyi', 'https:', '?room=table 3'), () =>
    assert.equal(defaultRelayUrl(), 'wss://poolgod.fyi/relay?room=table%203'));
});

test('relay: ?relay=local forces the local relay over HTTPS', () => {
  withLocation(loc('poolgod.fyi', 'https:', '?relay=local'), () =>
    assert.equal(defaultRelayUrl(), LOCAL));
});

test('relay: an explicit ?relay=<url> wins over everything', () => {
  withLocation(loc('poolgod.fyi', 'https:', '?relay=' + encodeURIComponent('ws://192.168.1.100:8182')), () =>
    assert.equal(defaultRelayUrl(), 'ws://192.168.1.100:8182'));
});

test('relay: HTTPS on a LAN IP still prefers the local relay', () => {
  // A venue box serving over TLS on the LAN should not round-trip via Cloudflare.
  withLocation(loc('192.168.1.100', 'https:'), () =>
    assert.equal(defaultRelayUrl(), LOCAL));
});

test('tracker: records min/mean/max/count per stage', () => {
  const lt = new LatencyTracker('t');
  lt.record('a', 10);
  lt.record('a', 20);
  lt.record('a', 30);
  const [row] = lt.summary();
  assert.equal(row.stage, 'a');
  assert.equal(row.count, 3);
  assert.equal(row.min, 10);
  assert.equal(row.max, 30);
  assert.equal(row.mean, 20);
  assert.equal(row.last, 30);
});

test('tracker: ignores non-finite and negative values', () => {
  const lt = new LatencyTracker('t');
  lt.record('a', NaN);
  lt.record('a', Infinity);
  lt.record('a', -5);
  assert.equal(lt.summary().length, 0);
});

test('tracker: summary sorts by mean descending', () => {
  const lt = new LatencyTracker('t');
  lt.record('slow', 100);
  lt.record('fast', 1);
  lt.record('mid', 50);
  assert.deepEqual(lt.summary().map(r => r.stage), ['slow', 'mid', 'fast']);
});

test('tracker: since() and stamp() measure a real elapsed span', () => {
  const lt = new LatencyTracker('t');
  const t0 = lt.stamp();
  const dt = lt.since(t0);
  assert.ok(dt >= 0, 'elapsed time must not be negative');
  assert.ok(dt < 1000, 'an empty span should be sub-millisecond-ish');
});

test('tracker: offsetFor converges to the smallest observed skew', () => {
  const lt = new LatencyTracker('t');
  const now = 1000;
  // First sample: 50 ms apparent skew (some of it real transit).
  assert.equal(lt.offsetFor('shot', now - 50, now), 50);
  // A later, faster message reveals a smaller fixed offset.
  assert.equal(lt.offsetFor('shot', now - 20, now), 20);
  // A slower message must not raise the floor.
  assert.equal(lt.offsetFor('shot', now - 80, now), 20);
});

test('tracker: transit is skew minus the calibrated baseline', () => {
  const lt = new LatencyTracker('t');
  // Say our clock runs 40 ms behind the dashboard's, so every message shows a
  // skew of (true transit + 40).
  // Message A arrives in 30 ms -> observed skew 70. First sample seeds the
  // baseline at 70, reporting 0 transit (this is the known optimistic bias).
  assert.equal(lt.offsetFor('shot', 0, 70), 70);
  // Message B arrives in 5 ms -> skew 45, a new low, so baseline drops to 45.
  assert.equal(lt.offsetFor('shot', 0, 45), 45);
  // Message C arrives in 25 ms -> skew 65. Baseline stays 45.
  const baseline = lt.offsetFor('shot', 0, 65);
  assert.equal(baseline, 45);
  // Reported transit for C is 65 - 45 = 20 ms (true 25, so 5 ms optimistic —
  // the residual is exactly the fastest transit seen so far).
  assert.equal(65 - baseline, 20);
});

test('tracker: reset clears stages and offsets', () => {
  const lt = new LatencyTracker('t');
  lt.record('a', 5);
  lt.offsetFor('shot', 0, 100);          // seeds baseline at skew 100
  lt.reset();
  assert.equal(lt.summary().length, 0);
  // Baselines are cleared too, so the next sample re-seeds rather than
  // reusing a stale offset.
  assert.equal(lt.offsetFor('shot', 0, 250), 250);
});

test('tracker: caps stored samples at MAX_SAMPLES', () => {
  const lt = new LatencyTracker('t');
  for (let i = 0; i < 600; i++) lt.record('a', i);
  assert.equal(lt.summary()[0].count, 500);
});
