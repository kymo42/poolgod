# Contributing to PoolGod

Thank you for your interest in contributing to **PoolGod**! Whether you are improving the IMU firmware, refining biomechanical stroke scoring, designing new OBS broadcast overlays, or fixing bugs, pull requests are welcome.

## Local Development

1. Fork and clone the repository:
   ```bash
   git clone https://github.com/kymo42/poolgod.git
   cd poolgod
   npm install
   ```
2. Run the test suite:
   ```bash
   npm test
   ```
3. Serve the web dashboard locally (Web Bluetooth works on `http://localhost` in Chrome/Edge):
   ```bash
   npx serve .
   ```
4. (Optional) Start the local WebSocket relay for OBS overlay testing:
   ```bash
   node obs-server.js
   ```
   You can fire simulated shots at the relay with `node trigger.js` or click **Simulate shot** in the Trainer Dashboard or Commentator Studio.

## Guidelines

- Keep `poolgod-obs-overlay.html` **100% self-contained** (no ES module imports), because it is bundled into the downloadable OBS Plugin `.zip` and loaded over `file://` inside OBS Browser Sources.
- Keep `scorer.js` and `madgwick.js` pure and dependency-free so they run identically in Chrome and `node:test`.
- Add or update unit tests in `tests/` whenever changing signal processing, latency measurement, or relay URL resolution.
- Run `npm test` before opening a pull request.
