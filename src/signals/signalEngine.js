'use strict';

/**
 * SignalEngine — Unified physiological signal processor for PELAGIC.
 *
 * Consumes either:
 *   1. Real decoded protobuf payloads from `@smartspectra/node-sdk` (`decodeMetrics`), or
 *   2. Physically-modeled synthetic traces from `MockSignalProvider` (Simulation Mode).
 *
 * Design principles (aligned with Presage SmartSpectra model cards):
 *   - Honesty first: unstable or low-confidence readings are never fabricated.
 *     When `pulseRate.stable === false` or `confidence < 40`, acoustic hazards
 *     automatically yield so poor lighting never unfairly punishes the player.
 *   - Relative personal baseline: cardiac stealth compares live BPM against the
 *     player's own 10-second pre-dive baseline, never an arbitrary clinical threshold.
 *   - Rolling window normalization: breathing traces (`upperTrace` / `lowerTrace`)
 *     are smoothed and normalized via an adaptive sliding window so both gentle
 *     belly breathers and deep breathers have responsive buoyancy control.
 */

const EXPRESSION_NAMES = {
  0: 'UNSPECIFIED',
  1: 'ANGRY',
  2: 'CONTEMPT',
  3: 'DISGUST',
  4: 'FEAR',
  5: 'HAPPY',
  6: 'NEUTRAL',
  7: 'SAD',
  8: 'SURPRISE',
};

function tsToNumber(ts) {
  if (ts == null) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'bigint') return Number(ts);
  if (typeof ts.toNumber === 'function') return ts.toNumber();
  return Number(ts) || 0;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lastOf(arr) {
  return Array.isArray(arr) && arr.length > 0 ? arr[arr.length - 1] : null;
}

class RollingRange {
  constructor(capacity = 180) {
    this.capacity = capacity;
    this.values = [];
  }

  push(v) {
    if (!Number.isFinite(v)) return;
    this.values.push(v);
    if (this.values.length > this.capacity) {
      this.values.shift();
    }
  }

  normalize(v) {
    if (this.values.length < 8) return 0;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < this.values.length; i++) {
      const x = this.values[i];
      if (x < min) min = x;
      if (x > max) max = x;
    }
    const span = max - min;
    if (span < 1e-4) return 0;
    const mid = (max + min) * 0.5;
    return clamp(((v - mid) / (span * 0.5)), -1, 1);
  }

  reset() {
    this.values.length = 0;
  }
}

class SignalEngine {
  constructor() {
    this.breathRange = new RollingRange(210);
    this.lowerRange = new RollingRange(210);
    this.arterialRange = new RollingRange(120);
    this.reset();
  }

  reset() {
    this.mode = 'simulated'; // 'live' | 'simulated'
    this.breathRange.reset();
    this.lowerRange.reset();
    this.arterialRange.reset();

    // Rolling visual trace buffers (for HUD oscilloscope & keepsake etching)
    this.history = {
      breathing: [],     // { t, v } normalized -1..1
      abdomen: [],       // { t, v } normalized -1..1
      arterial: [],      // { t, v } normalized -1..1
      pulseRate: [],     // { t, v, stable }
      breathingRate: [], // { t, v, stable }
    };
    this.maxHistory = 160;
    this.diveLogTrace = []; // downsampled for keepsake SVG (max 240 points)
    this._lastLogTime = 0;

    // Personal pre-dive calibration state
    this.calibration = {
      active: false,
      startedAtMs: 0,
      durationMs: 10000,
      progress: 0,
      completed: false,
      pulseSamples: [],
      breathRateSamples: [],
      baselinePulse: null,
      baselineBreathRate: null,
    };

    // Edge-detection trackers
    this._prevBlinking = false;
    this._lastBlinkTimeMs = 0;
    this._blinkHoldCount = 0;
    this._prevBreathNorm = 0;
    this._breathSmooth = 0;
    this._breathSlope = 0;
    this._lastMetricsMs = 0;
    this._metricsPackets = 0;

    // Canonical state read by PelagicEngine and CanvasRenderer
    this.state = {
      mode: 'simulated',
      signalAlive: false,
      processingStatus: 'Idle',
      validationCode: 0,
      validationName: 'Ok',
      validationHint: 'Awaiting dive start',
      packetsReceived: 0,

      breathing: {
        rawUpper: 0,
        rawLower: 0,
        normalized: 0,       // -1 (deep exhale) .. +1 (full inhale)
        slope: 0,            // positive = inhaling, negative = exhaling
        diaphragmaticRatio: 0.5, // 0..1 higher = calmer belly engagement
        rate: null,          // breaths/min
        confidence: 0,
        stable: false,
        phase: 'neutral',    // 'inhale' | 'exhale' | 'neutral'
      },

      cardio: {
        pulseRate: null,     // BPM
        confidence: 0,
        stable: false,
        baselinePulse: null,
        deltaBpm: 0,         // live - personal baseline
        arterialRaw: 0,
        arterialNorm: 0,
        hrvRmssd: null,
        hrvStable: false,
        acousticSignature: 0.28, // 0 (silent) .. 1 (loud acoustic flare)
        stealthActive: true,
      },

      face: {
        blinking: false,
        blinkEdge: false,       // one-frame pulse on blink onset
        doubleBlinkEdge: false, // two blinks within 700 ms
        talking: false,
        talkingStable: false,
        smileConfidence: 0,     // 0..100
        dominantExpression: 'NEUTRAL',
        expressionStable: false,
        landmarksStable: false,
      },
    };
  }

  setMode(mode) {
    this.mode = mode === 'live' ? 'live' : 'simulated';
    this.state.mode = this.mode;
  }

  setProcessingStatus(statusName) {
    this.state.processingStatus = statusName;
  }

  setValidationStatus(code, name, hint) {
    this.state.validationCode = code;
    this.state.validationName = name || 'Ok';
    this.state.validationHint = hint || '';
  }

  startCalibration(nowMs = Date.now(), durationMs = 10000) {
    this.calibration = {
      active: true,
      startedAtMs: nowMs,
      durationMs,
      progress: 0,
      completed: false,
      pulseSamples: [],
      breathRateSamples: [],
      baselinePulse: null,
      baselineBreathRate: null,
    };
  }

  skipCalibration(fallbackPulse = 68, fallbackBreathRate = 11) {
    this.calibration.active = false;
    this.calibration.progress = 1;
    this.calibration.completed = true;
    this.calibration.baselinePulse = this.calibration.baselinePulse ?? fallbackPulse;
    this.calibration.baselineBreathRate = this.calibration.baselineBreathRate ?? fallbackBreathRate;
    this.state.cardio.baselinePulse = this.calibration.baselinePulse;
  }

  /**
   * Consume one frame tick's transient edge triggers after the game engine reads them.
   */
  consumeEdges() {
    this.state.face.blinkEdge = false;
    this.state.face.doubleBlinkEdge = false;
  }

  /**
   * Ingest a decoded SmartSpectra Metrics protobuf object (camelCase fields from
   * `@smartspectra/node-sdk/messages#decodeMetrics` or compatible mock structure).
   */
  ingestSmartSpectraMetrics(metrics, timestampUs = Date.now() * 1000, nowMs = Date.now()) {
    if (!metrics || typeof metrics !== 'object') return this.state;

    this._metricsPackets += 1;
    this._lastMetricsMs = nowMs;
    this.state.packetsReceived = this._metricsPackets;
    this.state.signalAlive = true;

    const tSec = tsToNumber(timestampUs) / 1_000_000 || nowMs / 1000;

    // 1. BREATHING ----------------------------------------------------------
    const brObj = metrics.breathing || {};
    const upperSamples = brObj.upperTrace || brObj.upper_trace || [];
    const lowerSamples = brObj.lowerTrace || brObj.lower_trace || [];
    const brRateSamples = brObj.rate || [];

    const latestUpper = lastOf(upperSamples);
    const latestLower = lastOf(lowerSamples);
    const latestBrRate = lastOf(brRateSamples);

    if (latestBrRate && Number.isFinite(latestBrRate.value)) {
      const conf = Number.isFinite(latestBrRate.confidence) ? latestBrRate.confidence : 0;
      const stable = Boolean(latestBrRate.stable) || conf >= 45;
      this.state.breathing.rate = latestBrRate.value;
      this.state.breathing.confidence = conf;
      this.state.breathing.stable = stable;
      this._pushHistory(this.history.breathingRate, { t: tSec, v: latestBrRate.value, stable });

      if (this.calibration.active && stable) {
        this.calibration.breathRateSamples.push(latestBrRate.value);
      }
    }

    if (latestUpper && Number.isFinite(latestUpper.value)) {
      for (const s of upperSamples) {
        if (Number.isFinite(s.value)) this.breathRange.push(s.value);
      }
      const normUpper = this.breathRange.normalize(latestUpper.value);
      let normLower = normUpper;
      let diaphragmaticRatio = 0.5;

      if (latestLower && Number.isFinite(latestLower.value)) {
        for (const s of lowerSamples) {
          if (Number.isFinite(s.value)) this.lowerRange.push(s.value);
        }
        normLower = this.lowerRange.normalize(latestLower.value);
        const absU = Math.abs(normUpper) + 0.05;
        const absL = Math.abs(normLower) + 0.05;
        diaphragmaticRatio = clamp(absL / (absU + absL), 0.15, 0.9);
      }

      // Blend chest + abdomen gently (60% chest, 40% abdomen when available)
      const combined = latestLower ? normUpper * 0.6 + normLower * 0.4 : normUpper;
      this._breathSmooth = this._breathSmooth * 0.72 + combined * 0.28;
      this._breathSlope = clamp((this._breathSmooth - this._prevBreathNorm) * 14, -1, 1);
      this._prevBreathNorm = this._breathSmooth;

      this.state.breathing.rawUpper = latestUpper.value;
      this.state.breathing.rawLower = latestLower ? latestLower.value : latestUpper.value;
      this.state.breathing.normalized = this._breathSmooth;
      this.state.breathing.slope = this._breathSlope;
      this.state.breathing.diaphragmaticRatio = diaphragmaticRatio;
      this.state.breathing.phase =
        this._breathSlope > 0.06 ? 'inhale' : this._breathSlope < -0.06 ? 'exhale' : 'neutral';

      this._pushHistory(this.history.breathing, { t: tSec, v: this._breathSmooth });
      this._pushHistory(this.history.abdomen, { t: tSec, v: normLower });
    }

    // 2. CARDIO -------------------------------------------------------------
    const cardioObj = metrics.cardio || {};
    const pulseSamples = cardioObj.pulseRate || cardioObj.pulse_rate || [];
    const arterialSamples =
      cardioObj.arterialPressureTrace || cardioObj.arterial_pressure_trace || [];
    const hrvSamples = cardioObj.hrv || [];

    const latestPulse = lastOf(pulseSamples);
    if (latestPulse && Number.isFinite(latestPulse.value)) {
      const conf = Number.isFinite(latestPulse.confidence) ? latestPulse.confidence : 0;
      const stable = Boolean(latestPulse.stable) && conf >= 40;
      this.state.cardio.pulseRate = latestPulse.value;
      this.state.cardio.confidence = conf;
      this.state.cardio.stable = stable;
      this._pushHistory(this.history.pulseRate, { t: tSec, v: latestPulse.value, stable });

      if (this.calibration.active && stable) {
        this.calibration.pulseSamples.push(latestPulse.value);
      }
    }

    const latestArterial = lastOf(arterialSamples);
    if (latestArterial && Number.isFinite(latestArterial.value)) {
      for (const s of arterialSamples) {
        if (Number.isFinite(s.value)) this.arterialRange.push(s.value);
      }
      const artNorm = this.arterialRange.normalize(latestArterial.value);
      this.state.cardio.arterialRaw = latestArterial.value;
      this.state.cardio.arterialNorm = artNorm;
      this._pushHistory(this.history.arterial, { t: tSec, v: artNorm });
    }

    const latestHrv = lastOf(hrvSamples);
    if (latestHrv && Number.isFinite(latestHrv.rmssd)) {
      this.state.cardio.hrvRmssd = latestHrv.rmssd;
      this.state.cardio.hrvStable = Boolean(latestHrv.stable);
    }

    // Update calibration timer if active
    this._updateCalibration(nowMs);

    // Compute acoustic stealth signature HONESTLY:
    // If cardio is unstable / uncalibrated, never penalize the player — stay stealthy!
    if (this.state.cardio.stable && this.state.cardio.pulseRate != null) {
      const base = this.state.cardio.baselinePulse ?? this.state.cardio.pulseRate;
      const delta = this.state.cardio.pulseRate - base;
      this.state.cardio.deltaBpm = delta;

      // Also factor breathing calm bonus (slower breathing <= 10 BR/min dampens acoustic noise)
      const brCalmBonus =
        this.state.breathing.stable && this.state.breathing.rate != null
          ? clamp((12 - this.state.breathing.rate) * 0.025, -0.1, 0.16)
          : 0;

      // Also factor HRV bonus when available (higher RMSSD dampens acoustic signature)
      const hrvBonus =
        this.state.cardio.hrvStable && this.state.cardio.hrvRmssd != null
          ? clamp((this.state.cardio.hrvRmssd - 35) * 0.003, -0.05, 0.12)
          : 0;

      // Delta <= +2 BPM -> silent running (~0.18); +12 BPM -> full acoustic flare (~0.92)
      const rawSig = clamp(0.24 + delta * 0.055 - brCalmBonus - hrvBonus, 0.08, 1.0);
      this.state.cardio.acousticSignature =
        this.state.cardio.acousticSignature * 0.8 + rawSig * 0.2;
      this.state.cardio.stealthActive = this.state.cardio.acousticSignature < 0.45;
    } else {
      // Honest degraded fallback: hold calm stealth until a stable lock returns
      this.state.cardio.deltaBpm = 0;
      this.state.cardio.acousticSignature =
        this.state.cardio.acousticSignature * 0.9 + 0.22 * 0.1;
      this.state.cardio.stealthActive = true;
    }

    // 3. FACE (BLINKING, TALKING, EXPRESSIONS, LANDMARKS) -------------------
    const faceObj = metrics.face || {};
    const blinkSamples = faceObj.blinking || [];
    const talkSamples = faceObj.talking || [];
    const exprSamples = faceObj.expression || faceObj.expressions || [];
    const landmarkSamples = faceObj.landmarks || [];

    const latestBlink = lastOf(blinkSamples);
    if (latestBlink) {
      const detected = Boolean(latestBlink.detected);
      if (detected && !this._prevBlinking) {
        const dtBlink = nowMs - this._lastBlinkTimeMs;
        if (dtBlink > 260) {
          this.state.face.blinkEdge = true;
          if (dtBlink < 780) {
            this.state.face.doubleBlinkEdge = true;
          }
          this._lastBlinkTimeMs = nowMs;
        }
      }
      this._prevBlinking = detected;
      this.state.face.blinking = detected;
    }

    const latestTalk = lastOf(talkSamples);
    if (latestTalk) {
      this.state.face.talking = Boolean(latestTalk.detected);
      this.state.face.talkingStable = Boolean(latestTalk.stable);
    }

    const latestLandmarks = lastOf(landmarkSamples);
    if (latestLandmarks) {
      this.state.face.landmarksStable = Boolean(latestLandmarks.stable);
    }

    const latestExpr = lastOf(exprSamples);
    if (latestExpr) {
      this.state.face.expressionStable = Boolean(latestExpr.stable);
      const scores = latestExpr.scores || latestExpr.expressionScores || latestExpr.expression || [];
      let bestLabel = 'NEUTRAL';
      let bestConf = 0;
      let happyConf = 0;
      if (Array.isArray(scores)) {
        for (const sc of scores) {
          const label =
            typeof sc.type === 'string' && sc.type.length > 0
              ? sc.type.toUpperCase()
              : EXPRESSION_NAMES[Number(sc.type)] || 'NEUTRAL';
          const c = Number(sc.confidence) || 0;
          if (c > bestConf) {
            bestConf = c;
            bestLabel = label;
          }
          if (label === 'HAPPY' || sc.type === 5) {
            happyConf = c;
          }
        }
      }
      this.state.face.dominantExpression = bestLabel;
      this.state.face.smileConfidence = clamp(happyConf, 0, 100);
    }

    // Record compact dive-log trace every 350ms for the post-dive keepsake card
    if (nowMs - this._lastLogTime >= 350) {
      this._lastLogTime = nowMs;
      this.diveLogTrace.push({
        breath: Number(this.state.breathing.normalized.toFixed(3)),
        pulse: this.state.cardio.stable && this.state.cardio.pulseRate
          ? Math.round(this.state.cardio.pulseRate)
          : null,
        acoustic: Number(this.state.cardio.acousticSignature.toFixed(2)),
      });
      if (this.diveLogTrace.length > 260) {
        this.diveLogTrace.shift();
      }
    }

    return this.state;
  }

  _updateCalibration(nowMs) {
    if (!this.calibration.active) return;
    const elapsed = nowMs - this.calibration.startedAtMs;
    this.calibration.progress = clamp(elapsed / this.calibration.durationMs, 0, 1);

    if (elapsed >= this.calibration.durationMs) {
      this.calibration.active = false;
      this.calibration.completed = true;
      this.calibration.progress = 1;

      if (this.calibration.pulseSamples.length >= 3) {
        const sorted = [...this.calibration.pulseSamples].sort((a, b) => a - b);
        this.calibration.baselinePulse = sorted[Math.floor(sorted.length / 2)];
      } else if (this.state.cardio.pulseRate != null) {
        this.calibration.baselinePulse = this.state.cardio.pulseRate;
      } else {
        this.calibration.baselinePulse = 68;
      }

      if (this.calibration.breathRateSamples.length >= 2) {
        const avg =
          this.calibration.breathRateSamples.reduce((a, b) => a + b, 0) /
          this.calibration.breathRateSamples.length;
        this.calibration.baselineBreathRate = avg;
      } else {
        this.calibration.baselineBreathRate = 11;
      }

      this.state.cardio.baselinePulse = this.calibration.baselinePulse;
    }
  }

  _pushHistory(arr, pt) {
    arr.push(pt);
    if (arr.length > this.maxHistory) arr.shift();
  }
}

/**
 * MockSignalProvider — Physically-modeled synthetic SmartSpectra stream.
 *
 * Allows testing every single game mechanic, accessibility control, and
 * unstable-signal safety path without an API key or webcam. Outputs the exact
 * same protobuf shape produced by `@smartspectra/node-sdk/messages#decodeMetrics`.
 */
class MockSignalProvider {
  constructor() {
    this.reset();
  }

  reset() {
    this.timeSec = 0;
    this.breathPhase = 0;
    this.targetBreathRate = 7.5;    // slow, calming breaths/min
    this.manualBreathBias = 0;      // -1 (exhale) .. +1 (inhale) from keyboard/slider
    this.manualBreathActive = false;
    this.targetPulseBpm = 66;
    this.currentPulseBpm = 66;
    this.targetHrvRmssd = 56;
    this.blinkTimer = 0;
    this.talking = false;
    this.smiling = false;
    this.simulateLowLight = false;  // tests honest confidence gating!
  }

  triggerBlink() {
    this.blinkTimer = 0.18;
  }

  setTalking(active) {
    this.talking = Boolean(active);
  }

  setSmiling(active) {
    this.smiling = Boolean(active);
  }

  setPulseTarget(bpm) {
    this.targetPulseBpm = clamp(Number(bpm) || 66, 48, 125);
  }

  setBreathRateTarget(br) {
    this.targetBreathRate = clamp(Number(br) || 8, 4, 24);
  }

  setManualBreath(bias, active) {
    this.manualBreathBias = clamp(bias, -1, 1);
    this.manualBreathActive = Boolean(active);
  }

  setLowLightTest(active) {
    this.simulateLowLight = Boolean(active);
  }

  /**
   * Generate a realistic windowed SmartSpectra Metrics payload for `dtSec`.
   */
  step(dtSec) {
    this.timeSec += dtSec;
    const nowUs = Math.floor(Date.now() * 1000);

    // Smoothly approach target BPM with subtle respiratory sinus arrhythmia (RSA)
    const omegaBreath = (2 * Math.PI * this.targetBreathRate) / 60;
    if (this.manualBreathActive) {
      // Drive phase gently toward inhale (+pi/2) or exhale (-pi/2)
      const targetWave = this.manualBreathBias;
      const curWave = Math.sin(this.breathPhase);
      this.breathPhase += (targetWave - curWave) * dtSec * 2.8;
      this.breathPhase = clamp(this.breathPhase, -Math.PI * 0.5, Math.PI * 0.5);
    } else {
      this.breathPhase += omegaBreath * dtSec;
    }

    const breathWave = this.manualBreathActive
      ? clamp(this.manualBreathBias + Math.sin(this.timeSec * 2.1) * 0.03, -1.05, 1.05)
      : Math.sin(this.breathPhase);

    // Belly breathing slightly leads chest breathing in calm states
    const chestVal = breathWave * 12.0 + Math.sin(this.timeSec * 0.35) * 0.4;
    const abdomenVal = this.manualBreathActive
      ? breathWave * 14.5
      : Math.sin(this.breathPhase + 0.18) * 14.5;

    // RSA: heart rate rises slightly on inhale, falls on exhale
    const rsaOffset = breathWave * 2.4;
    this.currentPulseBpm += (this.targetPulseBpm + rsaOffset - this.currentPulseBpm) * Math.min(1, dtSec * 2.2);

    // Synthetic dicrotic-notch arterial pressure waveform synced to live BPM
    const heartFreq = this.currentPulseBpm / 60;
    const hPhase = (this.timeSec * heartFreq) % 1;
    const systolic = Math.exp(-Math.pow((hPhase - 0.18) / 0.08, 2));
    const dicrotic = 0.38 * Math.exp(-Math.pow((hPhase - 0.44) / 0.11, 2));
    const arterialVal = (systolic + dicrotic - 0.25) * 10.0;

    // Blink countdown
    let blinkDetected = false;
    if (this.blinkTimer > 0) {
      blinkDetected = true;
      this.blinkTimer = Math.max(0, this.blinkTimer - dtSec);
    }

    const lowLight = this.simulateLowLight;
    const cardioConf = lowLight ? 22 : 84 + Math.sin(this.timeSec * 0.5) * 6;
    const breathConf = lowLight ? 31 : 88 + Math.cos(this.timeSec * 0.4) * 5;

    return {
      validation: lowLight
        ? { code: 3, name: 'LowLight', hint: 'Simulated dim lighting — acoustic hazards yielded honestly' }
        : { code: 0, name: 'Ok', hint: 'Simulated SmartSpectra stream active' },
      metrics: {
        breathing: {
          rate: [
            {
              value: this.targetBreathRate + Math.sin(this.timeSec * 0.2) * 0.35,
              stable: !lowLight,
              confidence: breathConf,
              timestamp: nowUs,
            },
          ],
          upperTrace: [
            {
              value: chestVal,
              stable: !lowLight,
              timestamp: nowUs,
            },
          ],
          lowerTrace: [
            {
              value: abdomenVal,
              stable: !lowLight,
              timestamp: nowUs,
            },
          ],
        },
        cardio: {
          pulseRate: [
            {
              value: this.currentPulseBpm,
              stable: !lowLight,
              confidence: cardioConf,
              timestamp: nowUs,
            },
          ],
          arterialPressureTrace: [
            {
              value: arterialVal,
              stable: !lowLight,
              confidence: cardioConf,
              timestamp: nowUs,
            },
          ],
          hrv: [
            {
              rmssd: clamp(
                this.targetHrvRmssd - Math.max(0, this.currentPulseBpm - 72) * 0.9,
                16,
                95
              ),
              meanNn: 60000 / this.currentPulseBpm,
              sdnn: 48,
              baevsky: 85,
              confidence: cardioConf,
              stable: !lowLight,
              timestamp: nowUs,
            },
          ],
        },
        face: {
          blinking: [{ detected: blinkDetected, stable: !lowLight, timestamp: nowUs }],
          talking: [{ detected: this.talking, stable: !lowLight, timestamp: nowUs }],
          landmarks: [{ value: [], stable: !lowLight, reset: false, timestamp: nowUs }],
          expression: [
            {
              stable: !lowLight,
              timestamp: nowUs,
              scores: [
                { type: 5, confidence: this.smiling ? 89 : 8 },
                { type: 6, confidence: this.smiling ? 11 : 86 },
              ],
            },
          ],
        },
      },
      timestampUs: nowUs,
    };
  }
}

module.exports = {
  SignalEngine,
  MockSignalProvider,
  EXPRESSION_NAMES,
  tsToNumber,
};
