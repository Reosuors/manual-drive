/* Manual drivetrain simulation: engine, clutch, gearbox, vehicle speed.
   Pure logic (no DOM/Three.js) so it can be unit-tested in Node.
   Conventions: clutch pedal 0 = fully up (engaged), 1 = fully down.
   Gear 0 = neutral, 1..5 forward, -1 reverse. Speed is signed m/s along
   the car's forward axis. slopeAccel is gravity along forward axis
   (positive = uphill, so it decelerates forward motion). */
(function (global) {
  'use strict';

  var RATIOS = { '-1': -3.4, '1': 3.6, '2': 2.1, '3': 1.4, '4': 1.0, '5': 0.78 };
  var FINAL_DRIVE = 4.1;
  var WHEEL_RADIUS = 0.33;      // m
  var MASS = 1400;              // kg
  var IDLE_RPM = 900;
  var REDLINE_RPM = 7000;
  var BITE_START = 0.65;        // pedal position where clutch starts to bite
  var BITE_FULL = 0.35;         // pedal position where clutch is fully engaged
  var MAX_CLUTCH_TORQUE = 380;  // Nm at full engagement
  var ENGINE_INERTIA = 0.25;    // kg m^2

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function Drivetrain(profile) {
    this.mass = profile ? profile.mass : MASS;
    this.power = profile ? profile.torque : 1;
    this.engineOn = false;
    this.rpm = 0;
    this.gear = 0;
    this.speed = 0;             // m/s, signed
    this.clutchPedal = 0;       // last seen pedal position
    this.stallTimer = 0;
    this.events = [];           // 'stall' | 'grind' | 'judder' (drained by game)
  }

  Drivetrain.prototype.totalRatio = function (gear) {
    var r = RATIOS[String(gear === undefined ? this.gear : gear)];
    return r ? r * FINAL_DRIVE : 0;
  };

  // 0 = fully disengaged, 1 = fully engaged, from pedal position.
  Drivetrain.prototype.engagement = function (pedal) {
    return clamp((BITE_START - pedal) / (BITE_START - BITE_FULL), 0, 1);
  };

  // Engine rpm that corresponds to current road speed in current gear.
  Drivetrain.prototype.drivelineRpm = function () {
    var ratio = this.totalRatio();
    if (!ratio) return 0;
    return this.speed / WHEEL_RADIUS * ratio * 60 / (2 * Math.PI);
  };

  // Road speed (m/s) at a given rpm in a given gear.
  Drivetrain.prototype.speedAtRpm = function (rpm, gear) {
    var ratio = this.totalRatio(gear);
    if (!ratio) return 0;
    return rpm * 2 * Math.PI / 60 * WHEEL_RADIUS / ratio;
  };

  Drivetrain.prototype.startEngine = function () {
    if (this.engineOn) return true;
    // Starter motor can crank in neutral, or in gear with clutch fully down.
    if (this.gear !== 0 && this.clutchPedal < 0.9) return false;
    this.engineOn = true;
    this.rpm = IDLE_RPM;
    this.stallTimer = 0;
    return true;
  };

  Drivetrain.prototype.stopEngine = function () {
    this.engineOn = false;
  };

  // Returns true if the gear was selected. Refuses (grind) without clutch.
  Drivetrain.prototype.selectGear = function (gear, clutchPedal) {
    if (gear === this.gear) return true;
    if (clutchPedal < 0.85) { this.events.push('grind'); return false; }
    // No reverse while rolling forwards, no 1st at speed (synchro protection).
    if (gear === -1 && this.speed > 1.0) { this.events.push('grind'); return false; }
    if (gear === 1 && this.speed > 8) { this.events.push('grind'); return false; }
    this.gear = gear;
    return true;
  };

  function engineTorque(rpm, throttle, governed) {
    // Full-throttle torque curve (Nm), roughly a strong petrol engine.
    var curve = rpm < 1200 ? 195 + (rpm - 600) * 0.09
      : rpm < 3000 ? 222 + (rpm - 1200) * 0.045
      : rpm < 4800 ? 303 + (rpm - 3000) * 0.01
      : rpm < 6500 ? 321 - (rpm - 4800) * 0.02
      : 287 - (rpm - 6500) * 0.06;
    var t = throttle * Math.max(curve, 40);
    if (governed && rpm < IDLE_RPM + 150) {
      // Idle governor: ECU adds air to hold idle when clutch is down/neutral.
      t += clamp((IDLE_RPM - rpm) * 0.35, 0, 140);
    }
    if (rpm > REDLINE_RPM + 200) t = 0; // rev limiter
    return t;
  }

  /* input: {throttle 0..1, brake 0..1, clutch 0..1, handbrake bool,
             slopeAccel m/s^2} */
  Drivetrain.prototype.step = function (dt, input) {
    dt = Math.min(dt, 0.05);
    var throttle = clamp(input.throttle || 0, 0, 1);
    var brake = clamp(input.brake || 0, 0, 1);
    var pedal = clamp(input.clutch || 0, 0, 1);
    var slope = input.slopeAccel || 0;
    this.clutchPedal = pedal;
    var engage = this.engagement(pedal);
    var inGear = this.gear !== 0;
    var ratio = this.totalRatio();

    // --- clutch transmitted torque (Nm at the crank) ---
    var clutchTorque = 0;
    if (inGear && engage > 0) {
      var capacity = MAX_CLUTCH_TORQUE * engage * engage;
      var slip = this.rpm - this.drivelineRpm();
      clutchTorque = clamp(slip * 0.75, -capacity, capacity);
    }

    // --- engine speed ---
    if (this.engineOn) {
      var governed = !inGear || engage < 0.85; // ECU anti-stall helps until clutch is nearly fully engaged
      var tEng = engineTorque(this.rpm, throttle, governed) * this.power;
      // Lugging: combustion gets weak/unstable well below idle under load.
      if (inGear && engage > 0.5 && this.rpm < 750) tEng *= Math.max(this.rpm, 0) / 750;
      var friction = 14 + this.rpm * 0.0045;
      var dRpm = (tEng - clutchTorque - friction) / ENGINE_INERTIA * 60 / (2 * Math.PI);
      this.rpm += dRpm * dt;
      if (this.rpm > 7600) this.rpm = 7600;

      // Stall detection.
      var lugging = inGear && engage > 0.6 && this.rpm < 650 && Math.abs(this.speed) < 6;
      this.stallTimer = lugging ? this.stallTimer + dt : 0;
      if (input.automatic && this.rpm < 760) {
        this.rpm = 760; this.stallTimer = 0;
      } else if (this.rpm < 420 && engage > 0.15 || this.rpm < 280 || this.stallTimer > 0.8) {
        this.engineOn = false;
        this.events.push('stall');
      } else if (lugging && this.stallTimer > 0.25) {
        this.events.push('judder');
      }
    } else {
      // Engine off: crank dragged by clutch if engaged in gear, else decays.
      if (inGear && engage > 0.3) {
        this.rpm += (this.drivelineRpm() - this.rpm) * Math.min(1, dt * 6 * engage);
      } else {
        this.rpm = Math.max(0, this.rpm - 2500 * dt);
      }
    }

    // --- vehicle longitudinal dynamics ---
    var driveForce = inGear ? clutchTorque * ratio * 0.85 / WHEEL_RADIUS : 0;
    var brakeForceMax = brake * 9000 + (input.handbrake ? 7000 : 0);
    var drag = 0.14 * Math.sign(this.speed) + 0.00045 * this.speed * Math.abs(this.speed);
    var netForce = driveForce - slope * this.mass - drag * this.mass;

    if (Math.abs(this.speed) < 0.04 && brakeForceMax > Math.abs(netForce)) {
      this.speed = 0; // brakes hold the car (e.g. hill hold)
    } else {
      var brakeForce = Math.sign(this.speed || netForce) *
        Math.min(brakeForceMax, Math.abs(netForce) + Math.abs(this.speed) * this.mass / Math.max(dt, 0.001));
      var accel = (netForce - (this.speed === 0 ? 0 : brakeForce)) / this.mass;
      var newSpeed = this.speed + accel * dt;
      // Brakes can stop the car but not reverse it.
      if (brakeForceMax > 0 && Math.sign(newSpeed) !== Math.sign(this.speed) &&
          Math.abs(netForce) < brakeForceMax) newSpeed = 0;
      this.speed = newSpeed;
    }
    if (Math.abs(this.speed) < 0.01 && Math.abs(netForce) < 60) this.speed = 0;

    return {
      rpm: this.rpm, speed: this.speed, gear: this.gear,
      engagement: engage, clutchTorque: clutchTorque, engineOn: this.engineOn
    };
  };

  Drivetrain.RATIOS = RATIOS;
  Drivetrain.IDLE_RPM = IDLE_RPM;
  Drivetrain.REDLINE_RPM = REDLINE_RPM;
  Drivetrain.BITE_START = BITE_START;
  Drivetrain.BITE_FULL = BITE_FULL;

  if (typeof module !== 'undefined' && module.exports) module.exports = Drivetrain;
  global.Drivetrain = Drivetrain;
})(typeof window !== 'undefined' ? window : globalThis);
