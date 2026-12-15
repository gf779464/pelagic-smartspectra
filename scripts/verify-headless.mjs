#!/usr/bin/env node
/**
 * Headless SmartSpectra SDK verification script for recorded video files.
 *
 * Usage:
 *   SMARTSPECTRA_API_KEY=your_key npm run verify:headless -- /path/to/face_video.mp4
 *
 * Runs the real native `@smartspectra/node-sdk` at real-time 30 fps (`interframeDelayMs: 33`)
 * with `enableTelemetry: false`, feeds every decoded protobuf packet into PELAGIC's
 * `SignalEngine` + `PelagicEngine`, and prints a summary of real extracted signals.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const {
  SmartSpectraSDK,
  ProcessingStatus,
  breathingMetrics,
  cardioMetrics,
  faceMetrics,
  decodeMetrics,
} = require('@smartspectra/node-sdk');
const { SignalEngine } = require('../src/signals/signalEngine');
const { PelagicEngine } = require('../src/game/pelagicEngine');

const videoPath = process.argv[2];
const apiKey = (process.env.SMARTSPECTRA_API_KEY || '').trim();

if (!videoPath || !fs.existsSync(videoPath)) {
  console.error('Usage: SMARTSPECTRA_API_KEY=<key> npm run verify:headless -- <path-to-video.mp4>');
  process.exit(1);
}
if (!apiKey) {
  console.error('Missing SMARTSPECTRA_API_KEY environment variable.');
  process.exit(1);
}

const signalEngine = new SignalEngine();
signalEngine.setMode('live');
signalEngine.skipCalibration(72, 11);

const game = new PelagicEngine();
game.startDive();

let packets = 0;
let finished = false;

const sdk = new SmartSpectraSDK({
  apiKey,
  requestedMetrics: [...breathingMetrics, ...cardioMetrics, ...faceMetrics],
  enableAccumulatedOutput: false,
  enableTelemetry: false,
});

async function finish() {
  if (finished) return;
  finished = true;
  try { await sdk.stopAsync(); } catch (_) { try { sdk.stop(); } catch (_) {} }
  try { await sdk.destroy(); } catch (_) {}
  console.log('[verify:headless] Completed!', {
    packets,
    breathingRate: signalEngine.state.breathing.rate,
    pulseRate: signalEngine.state.cardio.pulseRate,
    pulseConfidence: signalEngine.state.cardio.confidence,
    stealthPct: game.stats.silentRunningPct,
    sonarPings: game.stats.pingsFired,
    commsPauses: game.stats.commsPauses,
    depthM: game.getCurrentDepthM(),
  });
  process.exit(0);
}

sdk.on('processingStatus', (status) => {
  if (status === ProcessingStatus.kIdle && packets > 0) {
    finish();
  }
});

sdk.on('metrics', (buf, timestampUs) => {
  packets += 1;
  const decoded = decodeMetrics(buf);
  if (decoded && !Buffer.isBuffer(decoded)) {
    signalEngine.ingestSmartSpectraMetrics(decoded, timestampUs, Date.now());
    game.update(0.033, signalEngine.state);
    signalEngine.consumeEdges();
  }
});

sdk.on('error', (code, msg) => {
  console.error(`[verify:headless] SDK error ${code}: ${msg}`);
});

console.log(`[verify:headless] Running native SmartSpectra SDK on ${videoPath} (telemetry OFF)...`);
sdk.useFile(videoPath, { interframeDelayMs: 33 });
sdk.start();

setTimeout(() => finish(), 65000);
