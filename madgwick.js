/**
 * Madgwick AHRS Filter (IMU mode — accelerometer + gyroscope)
 *
 * Based on Sebastian Madgwick's 2010 PhD paper and MIT-licensed reference implementation.
 * Inputs:  Accelerometer (g), Gyroscope (rad/s)
 * Output:  Orientation quaternion { w, x, y, z } + Euler angles (degrees)
 *
 * @param {number} sampleFreq  - Sample frequency in Hz (default: 50)
 * @param {number} beta        - Filter gain. Higher = faster convergence, more noise.
 *                               0.033 is Madgwick's recommended default for 50Hz IMU.
 *                               Use 0.1 for faster initial convergence.
 */
export class MadgwickAHRS {
  constructor(sampleFreq = 50.0, beta = 0.1) {
    this.sampleFreq = sampleFreq;
    this.beta       = beta;
    this.reset();
  }

  /** Reset quaternion to identity (pointing straight up, no rotation) */
  reset() {
    this.q0 = 1.0;
    this.q1 = 0.0;
    this.q2 = 0.0;
    this.q3 = 0.0;
    this._initialized = false;
  }

  /**
   * Instant gravity alignment from the first stationary accelerometer reading.
   * Eliminates the 3-5 second convergence delay after BLE connect or tare.
   */
  initFromAccel(ax, ay, az) {
    const norm = Math.sqrt(ax * ax + ay * ay + az * az);
    if (norm < 0.1) return;
    const nx = ax / norm, ny = ay / norm, nz = az / norm;
    const roll  = Math.atan2(ny, nz);
    const pitch = Math.atan2(-nx, Math.sqrt(ny * ny + nz * nz));
    const cr = Math.cos(roll * 0.5),  sr = Math.sin(roll * 0.5);
    const cp = Math.cos(pitch * 0.5), sp = Math.sin(pitch * 0.5);
    this.q0 = cr * cp;
    this.q1 = sr * cp;
    this.q2 = cr * sp;
    this.q3 = -sr * sp;
    this._initialized = true;
  }

  /** Returns orientation as { w, x, y, z } quaternion */
  getQuaternion() {
    return { w: this.q0, x: this.q1, y: this.q2, z: this.q3 };
  }

  /**
   * Expected unit gravity vector { gx, gy, gz } in the sensor frame
   * derived from the current orientation quaternion.
   * Subtracting this from raw accelerometer (g) yields linear acceleration
   * immune to pitch/roll changes during delivery and follow-through.
   */
  getGravityVector() {
    const { q0, q1, q2, q3 } = this;
    return {
      gx: 2.0 * (q1 * q3 - q0 * q2),
      gy: 2.0 * (q0 * q1 + q2 * q3),
      gz: q0 * q0 - q1 * q1 - q2 * q2 + q3 * q3,
    };
  }

  /** Returns orientation as Euler angles in degrees { roll, pitch, yaw } */
  getEuler() {
    const { q0, q1, q2, q3 } = this;
    const roll  = Math.atan2(2.0 * (q0*q1 + q2*q3), 1.0 - 2.0 * (q1*q1 + q2*q2));
    const sinP  = 2.0 * (q0*q2 - q3*q1);
    const pitch = Math.asin(Math.max(-1.0, Math.min(1.0, sinP)));
    const yaw   = Math.atan2(2.0 * (q0*q3 + q1*q2), 1.0 - 2.0 * (q2*q2 + q3*q3));
    const RAD   = 180.0 / Math.PI;
    return { roll: roll * RAD, pitch: pitch * RAD, yaw: yaw * RAD };
  }

  /**
   * Update filter with new IMU sample.
   * @param {number} gx - Gyro X in rad/s
   * @param {number} gy - Gyro Y in rad/s
   * @param {number} gz - Gyro Z in rad/s
   * @param {number} ax - Accel X in g
   * @param {number} ay - Accel Y in g
   * @param {number} az - Accel Z in g
   * @param {number} [dtOverride] - Optional exact time delta in seconds (from hardware clock)
   */
  update(gx, gy, gz, ax, ay, az, dtOverride) {
    if (!this._initialized && !(ax === 0.0 && ay === 0.0 && az === 0.0)) {
      this.initFromAccel(ax, ay, az);
    }
    let { q0, q1, q2, q3 } = this;
    const beta = this.beta;
    const dt   = (typeof dtOverride === 'number' && dtOverride > 0.001 && dtOverride < 0.2)
      ? dtOverride
      : (1.0 / this.sampleFreq);

    // Rate of change from gyroscope (pure integration step)
    let qDot0 = 0.5 * (-q1*gx - q2*gy - q3*gz);
    let qDot1 = 0.5 * ( q0*gx + q2*gz - q3*gy);
    let qDot2 = 0.5 * ( q0*gy - q1*gz + q3*gx);
    let qDot3 = 0.5 * ( q0*gz + q1*gy - q2*gx);

    // Only apply accelerometer correction if measurement is valid
    if (!((ax === 0.0) && (ay === 0.0) && (az === 0.0))) {
      // Normalise accelerometer
      let recipNorm = 1.0 / Math.sqrt(ax*ax + ay*ay + az*az);
      ax *= recipNorm;
      ay *= recipNorm;
      az *= recipNorm;

      // Auxiliary variables
      const _2q0 = 2.0 * q0, _2q1 = 2.0 * q1, _2q2 = 2.0 * q2, _2q3 = 2.0 * q3;
      const _4q0 = 4.0 * q0, _4q1 = 4.0 * q1, _4q2 = 4.0 * q2;
      const _8q1 = 8.0 * q1, _8q2 = 8.0 * q2;
      const q0q0 = q0*q0, q1q1 = q1*q1, q2q2 = q2*q2, q3q3 = q3*q3;

      // Gradient descent corrective step (accelerometer → gravity objective)
      let s0 = _4q0*q2q2 + _2q2*ax + _4q0*q1q1 - _2q1*ay;
      let s1 = _4q1*q3q3 - _2q3*ax + 4.0*q0q0*q1 - _2q0*ay
             - _4q1 + _8q1*q1q1 + _8q1*q2q2 + _4q1*az;
      let s2 = 4.0*q0q0*q2 + _2q0*ax + _4q2*q3q3 - _2q3*ay
             - _4q2 + _8q2*q1q1 + _8q2*q2q2 + _4q2*az;
      let s3 = 4.0*q1q1*q3 - _2q1*ax + 4.0*q2q2*q3 - _2q2*ay;

      recipNorm = 1.0 / Math.sqrt(s0*s0 + s1*s1 + s2*s2 + s3*s3);
      s0 *= recipNorm; s1 *= recipNorm; s2 *= recipNorm; s3 *= recipNorm;

      // Apply feedback
      qDot0 -= beta * s0;
      qDot1 -= beta * s1;
      qDot2 -= beta * s2;
      qDot3 -= beta * s3;
    }

    // Integrate to yield quaternion
    q0 += qDot0 * dt;
    q1 += qDot1 * dt;
    q2 += qDot2 * dt;
    q3 += qDot3 * dt;

    // Re-normalise
    const recipNorm = 1.0 / Math.sqrt(q0*q0 + q1*q1 + q2*q2 + q3*q3);
    this.q0 = q0 * recipNorm;
    this.q1 = q1 * recipNorm;
    this.q2 = q2 * recipNorm;
    this.q3 = q3 * recipNorm;
  }
}
