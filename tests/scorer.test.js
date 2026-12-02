import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeShot, evaluatePracticeCoach, gradeFor, gradeClass, consistencyScore } from '../scorer.js';
import { MadgwickAHRS } from '../madgwick.js';
import { defaultRelayUrl } from '../relay-url.js';

function createMockSampleBuffer(length = 100, peakVelocityG = 1.5) {
  const samples = [];
  const now = Date.now();
  for (let i = 0; i < length; i++) {
    // Initial 25 samples static, then a smooth forward stroke and deceleration
    let ax = 0.0;
    if (i >= 25 && i <= 65) {
      const strokeT = (i - 25) / 40;
      ax = Math.sin(strokeT * Math.PI) * peakVelocityG;
    }
    samples.push({
      ax,
      ay: (Math.random() - 0.5) * 0.04,
      az: 0.98 + (Math.random() - 0.5) * 0.02,
      gx: (Math.random() - 0.5) * 1.5,
      gy: (Math.random() - 0.5) * 2.0,
      gz: (Math.random() - 0.5) * 1.8,
      roll: (Math.random() - 0.5) * 1.0,
      pitch: 0.0,
      yaw: 0.0,
      t: now + i * 20,
    });
  }
  return samples;
}

test('analyzeShot calculates valid shot kinematics and 3D traces', () => {
  const samples = createMockSampleBuffer(100, 2.0);
  const result = analyzeShot(samples, 0.5, 'balanced');

  assert.ok(result, 'Result should not be null for valid stroke');
  assert.ok(result.overall >= 0 && result.overall <= 100, 'Score should be between 0 and 100');
  assert.ok(typeof result.grade === 'string', 'Grade should be a string');
  assert.ok(result.speedMs > 0, 'Speed in m/s should be positive');
  assert.ok(result.speedKmh > 0, 'Speed in km/h should be positive');

  // Verify 3D trace arrays
  assert.ok(Array.isArray(result.tracePos), 'tracePos must be an array');
  assert.ok(Array.isArray(result.tracePosY), 'tracePosY must be an array');
  assert.ok(Array.isArray(result.tracePosZ), 'tracePosZ must be an array');
  assert.ok(Array.isArray(result.traceVel), 'traceVel must be an array');
  assert.ok(Array.isArray(result.traceRoll), 'traceRoll must be an array');

  assert.equal(result.tracePos.length, 100);
  assert.equal(result.tracePosY.length, 100);
  assert.equal(result.tracePosZ.length, 100);
  assert.equal(result.traceVel.length, 100);
  assert.equal(result.traceRoll.length, 100);
});

test('analyzeShot rejects gentle handling and noise below velocity threshold', () => {
  const samples = createMockSampleBuffer(100, 0.0); // stationary / pure noise
  const result = analyzeShot(samples, 0, 'balanced');
  assert.equal(result, null, 'Should return null for noise below threshold');
});

test('analyzeShot handles different focus modes including speed', () => {
  const samples = createMockSampleBuffer(100, 1.8);
  const balanced = analyzeShot(samples, 0, 'balanced');
  const straight = analyzeShot(samples, 0, 'straightness');
  const smooth = analyzeShot(samples, 0, 'smoothness');
  const follow = analyzeShot(samples, 0, 'follow');
  const speed = analyzeShot(samples, 0, 'speed');

  assert.ok(balanced && straight && smooth && follow && speed, 'All 5 focus modes should produce results');
  assert.ok(Array.isArray(speed.traceLateralMm), 'traceLateralMm must be an array');
  assert.ok(typeof speed.maxLateralDevMm === 'number', 'maxLateralDevMm must be a number');
  assert.ok(typeof speed.featherCount === 'number', 'featherCount must be a number');
  assert.ok(typeof speed.backswingStartIdx === 'number' && typeof speed.pauseStartIdx === 'number', 'phase indices must be exported');
});

test('MadgwickAHRS initFromAccel instantly aligns gravity and getGravityVector works', () => {
  const ahrs = new MadgwickAHRS(50, 0.1);
  // Simulate a cue tilted at 10 degrees roll
  const rad = (10 * Math.PI) / 180;
  ahrs.initFromAccel(0, Math.sin(rad), Math.cos(rad));
  const euler = ahrs.getEuler();
  assert.ok(Math.abs(euler.roll - 10) < 0.2, `Expected roll ~10°, got ${euler.roll}`);
  const grav = ahrs.getGravityVector();
  assert.ok(Math.abs(grav.gz - Math.cos(rad)) < 0.05);
});

test('gradeFor returns expected letter grades', () => {
  assert.equal(gradeFor(95), 'A+');
  assert.equal(gradeFor(88), 'A');
  assert.equal(gradeFor(84), 'A-');
  assert.equal(gradeFor(80), 'B+');
  assert.equal(gradeFor(75), 'B');
  assert.equal(gradeFor(70), 'B-');
  assert.equal(gradeFor(65), 'C+');
  assert.equal(gradeFor(60), 'C');
  assert.equal(gradeFor(52), 'D');
  assert.equal(gradeFor(30), 'F');
});

test('gradeClass maps grades to CSS classes', () => {
  assert.equal(gradeClass('A+'), 'grade-a');
  assert.equal(gradeClass('B'), 'grade-b');
  assert.equal(gradeClass('C-'), 'grade-c');
  assert.equal(gradeClass('F'), 'grade-d');
});

test('consistencyScore calculates variance over shot list', () => {
  const identicalShots = [
    { overall: 85 },
    { overall: 85 },
    { overall: 85 },
  ];
  assert.equal(consistencyScore(identicalShots), 100);

  const wildShots = [
    { overall: 20 },
    { overall: 95 },
    { overall: 40 },
  ];
  assert.ok(consistencyScore(wildShots) < 80);
});

test('MadgwickAHRS updates quaternion and calculates Euler angles', () => {
  const ahrs = new MadgwickAHRS(50, 0.1);
  ahrs.update(0, 0, 0, 0, 0, 1);
  const q = ahrs.getQuaternion();
  assert.ok(q && typeof q.w === 'number');

  const euler = ahrs.getEuler();
  assert.ok(euler && typeof euler.roll === 'number' && typeof euler.pitch === 'number' && typeof euler.yaw === 'number');
});

test('analyzeShot accurately scales durations for 100 Hz (v1.9) hardware-dt buffers', () => {
  const samples = [];
  const now = Date.now();
  for (let i = 0; i < 200; i++) {
    let ax = 0.0;
    if (i >= 50 && i <= 130) {
      const strokeT = (i - 50) / 80;
      ax = Math.sin(strokeT * Math.PI) * 1.8;
    }
    samples.push({
      ax, ay: 0.01, az: 0.99,
      gx: 0.5, gy: 0.5, gz: 0.5,
      roll: 0.2, pitch: 0, yaw: 0,
      dt: 0.01,
      t: now + i * 10,
    });
  }
  const res = analyzeShot(samples, 0.2, 'balanced');
  assert.ok(res, '100 Hz stroke should analyze cleanly');
  assert.equal(res.sampleHz, 100, 'Should detect 100 Hz effective sample rate');
  assert.ok(res.durationMs >= 1950 && res.durationMs <= 2050, `Expected ~2000ms buffer duration, got ${res.durationMs}`);
  assert.ok(res.deliveryDurationMs >= 100 && res.deliveryDurationMs <= 900, `Expected realistic delivery ms, got ${res.deliveryDurationMs}`);
});

test('defaultRelayUrl fallback', () => {
  const url = defaultRelayUrl();
  assert.equal(url, 'ws://localhost:8182');
});

test('analyzeShot detects dynamic shoulder/elbow pitch drop during delivery', () => {
  const samples = createMockSampleBuffer(100, 2.0);
  for (let i = 25; i < 100; i++) {
    samples[i].pitch = i <= 50 ? ((i - 25) / 25) * 3.5 : 3.5;
  }
  const res = analyzeShot(samples, 0, 'elbow-drop');
  assert.ok(res, 'Shot with pitch drop should analyze');
  assert.ok(res.elbowDropDeg >= 2.5, `Expected elbowDropDeg >= 2.5°, got ${res.elbowDropDeg}`);

  const coach = evaluatePracticeCoach(res, 'elbow-drop');
  assert.equal(coach.passed, false);
  assert.equal(coach.faultKey, 'elbow-drop');
  assert.match(coach.voicePrompt, /shoulder or elbow/i);
});

test('evaluatePracticeCoach catches all 8 major flaws and passes clean strokes', () => {
  const clean = {
    grade: 'A', overall: 92, elbowDropDeg: 0.5, stayDownMs: 1100,
    pauseTimeMs: 320, straightness: 94, steerDir: 'center', impactRoll: 0.6,
    followThruCm: 18, followScore: 90, rhythmRatio: '2.5:1', featherCount: 3,
  };
  assert.equal(evaluatePracticeCoach(clean, 'auto-coach').passed, true);

  assert.equal(evaluatePracticeCoach({ ...clean, elbowDropDeg: 3.1 }, 'auto-coach').faultKey, 'elbow-drop');
  assert.equal(evaluatePracticeCoach({ ...clean, stayDownMs: 350 }, 'auto-coach').faultKey, 'stay-down');
  assert.equal(evaluatePracticeCoach({ ...clean, pauseTimeMs: 70 }, 'auto-coach').faultKey, 'pause');
  assert.equal(evaluatePracticeCoach({ ...clean, straightness: 70, steerDir: 'right' }, 'auto-coach').faultKey, 'straightness');
  assert.match(evaluatePracticeCoach({ ...clean, straightness: 70, steerDir: 'right' }, 'straightness').voicePrompt, /Steered right/i);
  assert.equal(evaluatePracticeCoach({ ...clean, impactRoll: -4.5 }, 'auto-coach').faultKey, 'quiet-wrist');
  assert.equal(evaluatePracticeCoach({ ...clean, followThruCm: 6.5 }, 'auto-coach').faultKey, 'follow');
  assert.equal(evaluatePracticeCoach({ ...clean, rhythmRatio: '1.1:1' }, 'auto-coach').faultKey, 'rhythm');
  assert.equal(evaluatePracticeCoach({ ...clean, featherCount: 9 }, 'auto-coach').faultKey, 'feathers');
});
