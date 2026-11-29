/**
 * PoolGod Firmware v1.9 — Ultra-Low-Latency BLE 5.0 2M PHY + 100 Hz Burst IMU
 * Smart Cue Sensor for Seeed XIAO BLE nRF52840 Sense
 *
 * BOARD:    Seeed nRF52 Boards → Seeed XIAO BLE Sense
 * LIBRARIES: "Seeed Arduino LSM6DS3" (Library Manager), Bluefruit.h (built-in)
 *
 * DUAL SENSOR SETUP:
 *   Change PLAYER_ID below for each cue (1 or 2).
 *   They will advertise as "PoolGod-1" and "PoolGod-2".
 *
 * BLE Service UUID:        19B10000-E8F2-537E-4F6C-D104768A1214
 * IMU Characteristic UUID: 19B10001-E8F2-537E-4F6C-D104768A1214
 *
 * v1.9 Latency Upgrades:
 *   - 400 kHz Fast-Mode I2C + single atomic 12-byte IMU burst read (2.5 ms → 0.35 ms)
 *   - 100 Hz (10 ms) drift-free BLE notification cadence matched to 104 Hz IMU ODR
 *   - BLE 5.0 2M PHY + BANDWIDTH_MAX + 7.5 ms min connection interval (halves radio air time)
 *   - ±8g / ±1000 dps range, non-blocking LED/ADC, 14-byte payload with uint16 hwMs
 */

#define PLAYER_ID  1   // Change to 2 for the Player 2 sensor
#if PLAYER_ID == 1
  #define DEVICE_NAME "PoolGod-1"
#else
  #define DEVICE_NAME "PoolGod-2"
#endif

#define SAMPLE_PERIOD_MS 10  // 100 Hz streaming (was 20 ms / 50 Hz)

#include <bluefruit.h>
#include "LSM6DS3.h"
#include "Wire.h"

// LSM6DS3 exact sensitivity constants for ±8g and ±1000 dps
static constexpr float ACCEL_G_PER_LSB   = 0.000244f; // 0.244 mg/LSB @ ±8g
static constexpr float GYRO_DPS_PER_LSB  = 0.035f;    // 35 mdps/LSB @ ±1000 dps

// ─── IMU ─────────────────────────────────────────────────────────────────────
LSM6DS3 imu(I2C_MODE, 0x6A);

// ─── LED helpers (active LOW on XIAO BLE Sense) ───────────────────────────────
static inline void xOn (int p) { digitalWrite(p, LOW);  }
static inline void xOff(int p) { digitalWrite(p, HIGH); }

// ─── BLE ─────────────────────────────────────────────────────────────────────
BLEService        poolgodService("19B10000-E8F2-537E-4F6C-D104768A1214");
BLECharacteristic imuChar   ("19B10001-E8F2-537E-4F6C-D104768A1214");
BLECharacteristic battCustom("19B10002-E8F2-537E-4F6C-D104768A1214");

void onConnect(uint16_t conn_handle) {
  xOn(LED_GREEN);
  BLEConnection* conn = Bluefruit.Connection(conn_handle);

  // ── Latency: request BLE 5.0 2M PHY + 7.5 ms connection interval ───────────
  // 2M PHY halves on-air packet time; conn_interval=6 (7.5 ms) ensures every
  // 10 ms IMU notification rides the very next BLE radio event.
  conn->requestPHY(BLE_GAP_PHY_2MBPS);
  conn->requestDataLengthUpdate();

  if (conn->requestConnectionParameter(6)) {
    if (Serial) {
      Serial.print("Requested conn interval 7.5 ms -> granted ");
      Serial.print(conn->getConnectionInterval() * 1.25f, 2);
      Serial.println(" ms");
    }
  } else if (Serial) {
    Serial.println("Conn interval request failed (using default)");
  }

  if (Serial) {
    char name[32]; conn->getPeerName(name, sizeof(name));
    Serial.print("Connected: "); Serial.println(name);
  }
}
void onDisconnect(uint16_t conn_handle, uint8_t reason) {
  (void)conn_handle; (void)reason;
  xOff(LED_GREEN);
  Serial.println("Disconnected — re-advertising");
  Bluefruit.Advertising.start(0);
}

// ─── Shot detection ───────────────────────────────────────────────────────────
enum ShotState { IDLE, ARMED, ACTIVE };
ShotState     shotState    = IDLE;
unsigned long shotStartMs  = 0;
unsigned long redLedOffMs  = 0;
const float SHOT_ARM = 1.4f, SHOT_ON = 1.8f, SHOT_OFF = 1.1f;
const unsigned long MAX_SHOT_MS = 2000;

static void pack16(uint8_t* b, int slot, int16_t val) {
  b[slot*2] = val & 0xFF; b[slot*2+1] = (val >> 8) & 0xFF;
}
static void packU16(uint8_t* b, int slot, uint16_t val) {
  b[slot*2] = val & 0xFF; b[slot*2+1] = (val >> 8) & 0xFF;
}
static void updateShot(float mag, unsigned long now) {
  if (redLedOffMs != 0 && now >= redLedOffMs) {
    xOff(LED_RED);
    redLedOffMs = 0;
  }
  switch (shotState) {
    case IDLE:
      if (mag > SHOT_ARM) { shotState = ARMED; shotStartMs = now; } break;
    case ARMED:
      if (mag > SHOT_ON) { shotState = ACTIVE; xOn(LED_BLUE); if (Serial) Serial.println(">>> SHOT"); }
      else if (now - shotStartMs > 300) { shotState = IDLE; } break;
    case ACTIVE:
      if (mag < SHOT_OFF || now - shotStartMs > MAX_SHOT_MS) {
        shotState = IDLE; xOff(LED_BLUE);
        xOn(LED_RED); redLedOffMs = now + 80; // Non-blocking 80ms flash
      } break;
  }
}

// ─── Setup ────────────────────────────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  unsigned long t0 = millis();
  while (!Serial && millis() - t0 < 2500);
  Serial.println("\n=== PoolGod v1.8 ===");

  pinMode(LED_RED,   OUTPUT); xOff(LED_RED);
  pinMode(LED_GREEN, OUTPUT); xOff(LED_GREEN);
  pinMode(LED_BLUE,  OUTPUT); xOff(LED_BLUE);
  xOn(LED_RED); delay(150); xOff(LED_RED);
  xOn(LED_GREEN); delay(150); xOff(LED_GREEN);
  xOn(LED_BLUE); delay(150); xOff(LED_BLUE);
  Serial.println("LEDs OK");

  // IMU via Seeed library (handles all I2C init internally)
  // v1.8: ±8g and ±1000dps @ 104Hz prevents saturation during break/power shots
  imu.settings.accelRange      = 8;     // ±8g (scaled by 1000 -> ±8000 fits easily in int16)
  imu.settings.accelSampleRate = 104;   // 104Hz internal anti-aliased ODR
  imu.settings.gyroRange       = 1000;  // ±1000 dps (scaled by 10 -> ±10000 fits in int16)
  imu.settings.gyroSampleRate  = 104;

  if (imu.begin() != 0) {
    Serial.println("ERROR: IMU init failed");
    while (true) { xOn(LED_RED); delay(100); xOff(LED_RED); delay(100); }
  }
  // Switch I2C bus to 400 kHz Fast-Mode (cuts IMU burst read from ~2.5ms to ~0.35ms)
  Wire.setClock(400000);
  Serial.println("IMU OK  (400kHz I2C | 104Hz ODR | ±8g | ±1000dps)");

  // Bluefruit BLE — max peripheral bandwidth for low-latency 100 Hz notifications
  Bluefruit.configPrphBandwidth(BANDWIDTH_MAX);
  Bluefruit.begin();
  Bluefruit.setName(DEVICE_NAME);
  Bluefruit.setTxPower(4);
  Bluefruit.Periph.setConnectCallback(onConnect);
  Bluefruit.Periph.setDisconnectCallback(onDisconnect);

  poolgodService.begin();
  imuChar.setProperties(CHR_PROPS_READ | CHR_PROPS_NOTIFY);
  imuChar.setPermission(SECMODE_OPEN, SECMODE_NO_ACCESS);
  imuChar.setFixedLen(14); // 12 bytes IMU + 2 bytes uint16_t hardware timestamp (ms)
  imuChar.begin();

  battCustom.setProperties(CHR_PROPS_READ | CHR_PROPS_NOTIFY);
  battCustom.setPermission(SECMODE_OPEN, SECMODE_NO_ACCESS);
  battCustom.setFixedLen(1);
  battCustom.begin();
  
  uint8_t initB[1] = {100};
  battCustom.write(initB, 1);
  pinMode(VBAT_ENABLE, OUTPUT); digitalWrite(VBAT_ENABLE, HIGH); // Disable VBAT pin to save power until checked

  // Primary Advertising Packet (31 bytes max)
  Bluefruit.Advertising.addFlags(BLE_GAP_ADV_FLAGS_LE_ONLY_GENERAL_DISC_MODE);
  Bluefruit.Advertising.addTxPower();
  Bluefruit.Advertising.addService(poolgodService);
  Bluefruit.Advertising.addName();

  Bluefruit.Advertising.restartOnDisconnect(true);
  Bluefruit.Advertising.setInterval(32, 244);
  Bluefruit.Advertising.setFastTimeout(30);
  Bluefruit.Advertising.start(0);

  Serial.println("Advertising as 'PoolGod' — open Chrome and connect!");
}

// ─── Loop ─────────────────────────────────────────────────────────────────────
static inline int16_t clamp16(float v) {
  if (v >  32767.0f) return  32767;
  if (v < -32768.0f) return -32768;
  return (int16_t)v;
}

void loop() {
  static unsigned long blinkMs = 0;
  static bool blinkState = false;

  if (!Bluefruit.connected()) {
    if (millis() - blinkMs > 800) {
      blinkMs = millis(); blinkState = !blinkState;
      if (blinkState) xOn(LED_BLUE); else xOff(LED_BLUE);
    }
    return;
  }

  static unsigned long lastMs = 0;
  static unsigned long lastBattMs = 0;
  static bool battSampling = false;
  static uint32_t pktCount = 0;
  unsigned long now = millis();

  // Two-phase non-blocking Battery ADC read every 10 seconds (zero delay() jitter)
  if (!battSampling && now - lastBattMs > 10000) {
    lastBattMs = now;
    battSampling = true;
    digitalWrite(VBAT_ENABLE, LOW); // Enable VBAT resistor divider; read on next loop pass
  } else if (battSampling && now - lastBattMs >= 10) {
    battSampling = false;
    int raw = analogRead(PIN_VBAT);
    digitalWrite(VBAT_ENABLE, HIGH); // Disable divider to save power
    float vbat = (raw * 3.3f / 1024.0f) * (1510.0f / 510.0f);
    int pct = (int)((vbat - 3.4f) / 0.8f * 100.0f);
    if (pct > 100) pct = 100;
    if (pct < 0) pct = 0;
    uint8_t pb[1] = {(uint8_t)pct};
    battCustom.write(pb, 1);
    battCustom.notify(pb, 1);
  }

  if (now - lastMs < SAMPLE_PERIOD_MS) return;
  // Phase-locked drift-free scheduling (resync if stalled > 50 ms)
  if (now - lastMs > 50) lastMs = now;
  else lastMs += SAMPLE_PERIOD_MS;
  pktCount++;

  // Single atomic 12-byte I2C burst read starting at OUTX_L_G (0x22..0x2D):
  //   bytes 0..5 = Gyro  X, Y, Z (int16 LE)
  //   bytes 6..11 = Accel X, Y, Z (int16 LE)
  uint8_t raw[12];
  float ax, ay, az, gx, gy, gz;
  if (imu.readRegisterRegion(raw, LSM6DS3_ACC_GYRO_OUTX_L_G, 12) == IMU_SUCCESS) {
    int16_t rgx = (int16_t)((raw[1]  << 8) | raw[0]);
    int16_t rgy = (int16_t)((raw[3]  << 8) | raw[2]);
    int16_t rgz = (int16_t)((raw[5]  << 8) | raw[4]);
    int16_t rax = (int16_t)((raw[7]  << 8) | raw[6]);
    int16_t ray = (int16_t)((raw[9]  << 8) | raw[8]);
    int16_t raz = (int16_t)((raw[11] << 8) | raw[10]);
    gx = rgx * GYRO_DPS_PER_LSB;
    gy = rgy * GYRO_DPS_PER_LSB;
    gz = rgz * GYRO_DPS_PER_LSB;
    ax = rax * ACCEL_G_PER_LSB;
    ay = ray * ACCEL_G_PER_LSB;
    az = raz * ACCEL_G_PER_LSB;
  } else {
    ax = imu.readFloatAccelX();
    ay = imu.readFloatAccelY();
    az = imu.readFloatAccelZ();
    gx = imu.readFloatGyroX();
    gy = imu.readFloatGyroY();
    gz = imu.readFloatGyroZ();
  }

  float mag = sqrtf(ax*ax + ay*ay + az*az);
  updateShot(mag, now);

  // 14-byte BLE payload: 6x int16 IMU channels + 1x uint16 hardware timestamp (ms)
  uint8_t pkt[14];
  pack16 (pkt, 0, clamp16(ax * 1000.0f));
  pack16 (pkt, 1, clamp16(ay * 1000.0f));
  pack16 (pkt, 2, clamp16(az * 1000.0f));
  pack16 (pkt, 3, clamp16(gx * 10.0f));
  pack16 (pkt, 4, clamp16(gy * 10.0f));
  pack16 (pkt, 5, clamp16(gz * 10.0f));
  packU16(pkt, 6, (uint16_t)(now & 0xFFFF));
  imuChar.notify(pkt, 14);

  // Non-blocking Serial telemetry throttled to 10Hz so USB CDC never stalls BLE
  if (Serial && (pktCount % 10 == 0)) {
    const char* st = shotState==ACTIVE?"SHOT":shotState==ARMED?"armed":"idle";
    char b[128];
    snprintf(b, sizeof(b), "%.3f  %.3f  %.3f | %.1f  %.1f  %.1f | %.3f | %s",
             ax, ay, az, gx, gy, gz, mag, st);
    Serial.println(b);
  }
}
