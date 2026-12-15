import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Metrics, decodeMetrics } = require('@smartspectra/node-sdk/messages');
const { SignalEngine, MockSignalProvider } = require('../src/signals/signalEngine');
const { PelagicEngine } = require('../src/game/pelagicEngine');

test('SignalEngine decodes real SmartSpectra Metrics protobuf round-trip accurately', () => {
  const engine = new SignalEngine();
  engine.setMode('live');
  engine.skipCalibration(66, 10);

  // Feed 15 packets so rolling range calibrates and detects inhale/exhale
  for (let i = 0; i < 15; i++) {
    const val = Math.sin(i * 0.4) * 10;
    const msg = Metrics.create({
      breathing: {
        rate: [{ value: 8.5, stable: true, confidence: 84, timestamp: 1_000_000 + i * 33_000 }],
        upperTrace: [{ value: val, stable: true, timestamp: 1_000_000 + i * 33_000 }],
        lowerTrace: [{ value: val * 1.1, stable: true, timestamp: 1_000_000 + i * 33_000 }],
      },
      cardio: {
        pulseRate: [{ value: 65, stable: true, confidence: 88, timestamp: 1_000_000 + i * 33_000 }],
        arterialPressureTrace: [{ value: Math.cos(i) * 4, stable: true, confidence: 88, timestamp: 1_000_000 + i * 33_000 }],
        hrv: [{ rmssd: 58, meanNn: 923, sdnn: 49, baevsky: 65, confidence: 86, stable: true, timestamp: 1_000_000 + i * 33_000 }],
      },
      face: {
        blinking: [{ detected: i === 10, stable: true, timestamp: 1_000_000 + i * 33_000 }],
        talking: [{ detected: false, stable: true, timestamp: 1_000_000 + i * 33_000 }],
        expression: [{ stable: true, timestamp: 1_000_000 + i * 33_000, scores: [{ type: 5, confidence: 92 }] }],
      },
    });
    const decoded = decodeMetrics(Metrics.encode(msg).finish());
    engine.ingestSmartSpectraMetrics(decoded, 1_000_000 + i * 33_000, 10_000 + i * 300);
    if (i === 10) {
      assert.equal(engine.state.face.blinkEdge, true, 'Blink onset should fire blinkEdge');
    }
    engine.consumeEdges();
  }

  assert.equal(engine.state.breathing.stable, true);
  assert.equal(engine.state.cardio.stable, true);
  assert.equal(engine.state.cardio.stealthActive, true);
  assert.equal(engine.state.face.dominantExpression, 'HAPPY');
  assert.ok(engine.state.face.smileConfidence >= 90);
});

test('Honest signal gating: unstable cardio NEVER penalizes player with acoustic flare', () => {
  const engine = new SignalEngine();
  engine.skipCalibration(65, 10);

  // Even if raw unstable BPM reads 118, low confidence / stable=false holds Grace Stealth
  for (let i = 0; i < 12; i++) {
    engine.ingestSmartSpectraMetrics(
      {
        cardio: {
          pulseRate: [{ value: 118, stable: false, confidence: 22, timestamp: i * 50_000 }],
        },
      },
      i * 50_000,
      1000 + i * 100
    );
  }
  assert.equal(engine.state.cardio.stable, false);
  assert.equal(engine.state.cardio.stealthActive, true);
  assert.ok(engine.state.cardio.acousticSignature < 0.45);
});

test('PelagicEngine: inhale climbs, exhale dives, blink pings sonar, talk pauses hazards', () => {
  const signals = new SignalEngine();
  const mock = new MockSignalProvider();
  const game = new PelagicEngine({ width: 1024, height: 580 });

  signals.skipCalibration(66, 8);
  game.startDive();

  // Warm up full breath cycle so rolling range spans [-12, +12]
  for (let i = 0; i < 160; i++) {
    const p = mock.step(0.05);
    signals.ingestSmartSpectraMetrics(p.metrics, p.timestampUs, 1000 + i * 50);
    game.update(0.033, signals.state);
    signals.consumeEdges();
  }

  // Hold exhale first -> bathyscaphe dives deep (large Y)
  mock.setManualBreath(-1, true);
  for (let i = 0; i < 50; i++) {
    const p = mock.step(0.04);
    signals.ingestSmartSpectraMetrics(p.metrics, p.timestampUs, 9500 + i * 40);
    game.update(0.033, signals.state);
    signals.consumeEdges();
  }
  const yAfterExhale = game.sub.y;

  // Hold inhale -> bathyscaphe should climb decisively (smaller Y)
  mock.setManualBreath(1, true);
  for (let i = 0; i < 50; i++) {
    const p = mock.step(0.04);
    signals.ingestSmartSpectraMetrics(p.metrics, p.timestampUs, 12000 + i * 40);
    game.update(0.033, signals.state);
    signals.consumeEdges();
  }
  const yAfterInhale = game.sub.y;
  assert.ok(yAfterInhale < yAfterExhale - 40, `Expected decisive climb on inhale (${yAfterInhale} < ${yAfterExhale})`);

  // Hold exhale again -> bathyscaphe dives decisively (larger Y)
  mock.setManualBreath(-1, true);
  for (let i = 0; i < 50; i++) {
    const p = mock.step(0.04);
    signals.ingestSmartSpectraMetrics(p.metrics, p.timestampUs, 15000 + i * 40);
    game.update(0.033, signals.state);
    signals.consumeEdges();
  }
  assert.ok(game.sub.y > yAfterInhale + 40, 'Expected decisive dive on exhale');

  // Trigger blink -> fires Echo-Sonar wave
  const pingsBefore = game.stats.pingsFired;
  mock.triggerBlink();
  const blinkPkt = mock.step(0.04);
  signals.ingestSmartSpectraMetrics(blinkPkt.metrics, blinkPkt.timestampUs, 15000);
  game.update(0.033, signals.state);
  signals.consumeEdges();
  assert.equal(game.stats.pingsFired, pingsBefore + 1);
  assert.ok(game.sonarWaves.length >= 1);

  // Enable talking -> engages Comms Hover Autopilot (worldX stops advancing)
  mock.setTalking(true);
  const talkPkt = mock.step(0.04);
  signals.ingestSmartSpectraMetrics(talkPkt.metrics, talkPkt.timestampUs, 16000);
  const worldXBeforeTalk = game.worldX;
  game.update(0.033, signals.state);
  assert.equal(game.sub.commsPaused, true);
  assert.equal(game.worldX, worldXBeforeTalk, 'World must pause during Comms Hover');
});

test('PelagicEngine: Zen Drift mode never reduces hull integrity & SVG keepsake exports cleanly', () => {
  const signals = new SignalEngine();
  const game = new PelagicEngine({ width: 1024, height: 580 });
  game.reset('zen');
  signals.skipCalibration(65, 8);
  game.startDive();

  // Force elevated pulse right next to sentinel #1
  game.worldX = game.sentinels[0].x - game.sub.xScreen;
  game.sub.y = game.sentinels[0].yFrac * game.height;
  for (let i = 0; i < 20; i++) {
    signals.ingestSmartSpectraMetrics(
      {
        cardio: {
          pulseRate: [{ value: 108, stable: true, confidence: 92, timestamp: i * 40_000 }],
        },
      },
      i * 40_000,
      2000 + i * 40
    );
    game.update(0.033, signals.state);
  }
  assert.equal(game.sub.hullIntegrity, 100, 'Zen Drift must remain zero-fail');

  const svg = game.generateDiveKeepsakeSVG(signals.diveLogTrace, 65);
  assert.ok(svg.startsWith('<?xml version="1.0"'));
  assert.ok(svg.includes('PELAGIC // ABYSSAL BIOMETRIC DIVE LOG'));
  assert.ok(svg.includes('not medical data'));
});
