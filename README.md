# PoolGod — Open-Source Smart Cue Telemetry

> **Ultra-low-latency Bluetooth cue stroke analyser, training studio, and live OBS broadcast overlay for pool, snooker, and billiards.**  
> Powered by Seeed XIAO BLE nRF52840 Sense + Web Bluetooth + Cloudflare Workers.

**Live App:** [https://poolgod.fyi](https://poolgod.fyi) · **3D Print Files:** [MakerWorld](https://makerworld.com/en/models/3727553-poolgod-open-source-smart-pool-cue-telemetry#profileId-4286160) · **Write-Up:** [Cueism.com](https://cueism.com/posts/poolgod) · **License:** [MIT](LICENSE)

---

## Features

- **100 Hz BLE 5.0 2M PHY Firmware** — Atomic 12-byte I2C burst reads at 400 kHz, ±8g / ±1000 dps dynamic range (no clipping on break shots), 7.5 ms requested BLE connection interval, and 14-byte hardware-timestamped packets (`uint16_t hwMs`) for jitter-free integration.
- **Biomechanical Shot Analysis** — Instant-converging Madgwick AHRS orientation filter, ZUPT-anchored cue tip speed, lateral deviation trace in millimeters, backswing/pause/delivery/follow-through rhythm chronometer, pre-shot feathering count, wrist twist, and live post-shot stay-down tracking.
- **Trainer Studio (`index.html`)** — Multi-player tabs (up to 4 players), radial grade gauge, 6-axis biomechanical spider radar, interactive phase-shaded trace oscilloscope with hover inspection, hands-free Web Speech voice coaching, 0° table tare calibration, and CSV / JSON session export.
- **Broadcast Commentator Studio (`commentator.html`)** — Live 1920×1080 scene preview, drag-and-drop widget layout designer, brand-safe color theme picker with WCAG contrast checking, hotkeys, and one-click downloadable standalone **OBS Plugin (.zip)**.
- **Ultra-Low-Latency OBS Overlays (`overlay.html` & `poolgod-obs-overlay.html`)** — Broadcast-ready HUD, Lower-Third ticker, and floating modular widgets over `BroadcastChannel` (same-browser zero-config), local `TCP_NODELAY` WebSocket relay, or hosted Cloudflare Durable Object rooms (`?room=yourtable`).

---

## Project Structure

```text
poolgod/
├── poolgod_firmware/
│   └── poolgod_firmware.ino   ← Flash to Seeed XIAO BLE nRF52840 Sense
├── index.html                 ← Trainer Telemetry Studio
├── commentator.html           ← Broadcast Commentator Studio & OBS Plugin builder
├── overlay.html               ← Hosted OBS Browser Source overlay
├── poolgod-obs-overlay.html   ← Self-contained standalone OBS Plugin overlay (works over file://)
├── tokens.css                 ← Shared design tokens (Obsidian Dark + Studio Ivory Light)
├── trainer.css / trainer.js   ← Trainer UI, rAF cue scope, voice coach & persistence
├── commentator.css / .js      ← Broadcast scene editor & zip packager
├── overlay.css / overlay.js   ← Hosted OBS overlay controller
├── app.js                     ← Multi-player Web Bluetooth manager & adaptive shot detector
├── madgwick.js                ← Instant-align Madgwick AHRS quaternion filter
├── scorer.js                  ← ZUPT kinematics, phase detection & shot quality scorer
├── latency.js                 ← Stage-by-stage monotonic latency instrumentation
├── relay-url.js               ← Smart local / LAN / Cloudflare relay resolver
├── obs-server.js              ← Zero-deflate, TCP_NODELAY local WebSocket relay
├── trigger.js                 ← CLI test shot trigger for overlay development
├── Start_OBS_Relay.bat        ← One-click Windows launcher for local OBS relay
├── src/worker.js              ← Cloudflare Worker (static assets + Durable Object relay)
├── wrangler.jsonc             ← Cloudflare Workers deployment configuration
└── tests/                     ← node:test unit test suite
```

---

## Quick Start

### 1. Hardware & Firmware

**Bill of Materials (~$18 USD):**
- [Seeed Studio XIAO nRF52840 Sense](https://www.seeedstudio.com/Seeed-XIAO-BLE-Sense-nRF52840-p-5253.html) ([Wiki](https://wiki.seeedstudio.com/XIAO_BLE/)) — built-in LSM6DS3 6-axis IMU + BLE 5.0 + onboard LiPo charger
- Small 3.7 V 100–150 mAh LiPo battery + [3D-printed threaded cue-butt enclosure (MakerWorld — 3MF, STL & STEP)](https://makerworld.com/en/models/3727553-poolgod-open-source-smart-pool-cue-telemetry#profileId-4286160)

**Flash Steps (Arduino IDE):**
1. Install board package **Seeed nRF52 Boards** and library **Seeed Arduino LSM6DS3** via Library Manager.
2. Open [`poolgod_firmware/poolgod_firmware.ino`](poolgod_firmware/poolgod_firmware.ino).
3. Set `#define PLAYER_ID 1` (or `2` for a second cue — advertises as `PoolGod-1` / `PoolGod-2`).
4. Select **Seeed XIAO nRF52840 Sense**, pick your COM port, and click **Upload**.

**LED Indicators:**
- **Blue slow blink:** Advertising, ready to pair
- **Green solid:** BLE connected
- **Blue flash:** Active stroke armed
- **Red brief flash (non-blocking):** Shot captured

---

### 2. Run the Dashboard

#### Hosted
Open **[https://poolgod.fyi](https://poolgod.fyi)** in **Chrome** or **Edge** (Web Bluetooth requires HTTPS or `localhost`). Click **Connect**, select `PoolGod-1`, lay the cue flat on the table and tap **Tare 0°**, and start shooting!

#### Local Development
```bash
npm install
npm test
npx serve .
```
Open `http://localhost:3000` in Chrome or Edge.

---

### 3. OBS Broadcast Overlay

#### Option A — Cloud Relay (Zero Local Setup)
1. Open `https://poolgod.fyi/?room=mytable` in Chrome and connect your sensor.
2. In OBS, add a **Browser Source** (`1920×1080`):
   - HUD layout: `https://poolgod.fyi/overlay.html?layout=hud&room=mytable`
   - Lower-Third: `https://poolgod.fyi/overlay.html?layout=lowerthird&room=mytable`

#### Option B — Local Relay (Lowest Latency, Sub-Millisecond)
1. Start the local WebSocket relay (`TCP_NODELAY`, compression disabled):
   ```bash
   node obs-server.js
   ```
   *(Or double-click `Start_OBS_Relay.bat` on Windows.)*
2. Load the dashboard locally (`http://localhost:3000`) or pass `?relay=local` on HTTPS.
3. Add `http://localhost:3000/overlay.html?layout=hud` (or the standalone `poolgod-obs-overlay.html` from **Commentator Studio → Get OBS Plugin**) as a `1920×1080` Browser Source in OBS.

---

## Measuring Latency

Every stage of the pipeline is instrumented with monotonic `performance.now()` timers. Click the **Settings (⚙)** icon in the Trainer Dashboard or open DevTools Console and run:

```js
poolgod.report()    // Dashboard pipeline breakdown (BLE cadence, detect→publish, analyzeShot, relay RTT)
poolgodReport()     // Inside OBS Browser Source (Interact → Console)
```

---

## Self-Hosting on Cloudflare Workers

PoolGod deploys directly to Cloudflare Workers (Free tier works great — Static Assets + SQLite-backed Durable Object WebSocket relay):

```bash
npm install
npx wrangler login
npx wrangler deploy
```

To bind your own custom domain, add a `routes` block in `wrangler.jsonc` or attach a Custom Domain in the Cloudflare Workers dashboard.

---

## 3D Enclosure Dimensions

| Dimension | Spec |
| :--- | :--- |
| XIAO nRF52840 Sense PCB | 21 × 17.5 × 3.5 mm |
| Internal cavity (PCB + 150 mAh LiPo) | 24 × 20 × 35 mm |
| Outer diameter | ~30 mm cylinder (2 mm min wall) |
| USB-C cutout | 5 × 10 mm slot in snap-fit end cap |
| Cue butt mount | Rubber O-ring channel + friction collar |

---

## License

Released under the [MIT License](LICENSE).
