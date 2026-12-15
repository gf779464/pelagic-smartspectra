#!/usr/bin/env node
/**
 * Headless SmartSpectra SDK verification script for recorded video files.
 *
 * Usage:
 *   SMARTSPECTRA_API_KEY=your_key npm run verify:headless -- /path/to/face_video.mp4
 *
 * Runs the real native `@smartspectra/node-sdk` with `enableTelemetry: false`,
 * feeds every decoded protobuf packet into PELAGIC's `SignalEngine` + `PelagicEngine`,
 * and prints a summary of real extracted signals.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const {
  SmartSpectraSDK,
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
signalEngine.skipCalibration(70, 12);

const game = new PelagicEngine();
game.startDive();

let packets = 0;

const sdk = new SmartSpectraSDK({
  apiKey,
  requestedMetrics: [...breathingMetrics, ...cardioMetrics, ...faceMetrics],
  enableAccumulatedOutput: false,
  enableTelemetry: false,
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
sdk.useFile(videoPath);
await sdk.start();
await sdk.waitUntilComplete(60000);
await sdk.stop();
await sdk.destroy();

console.log('[verify:headless] Completed!', {
  packets,
  breathingRate: signalEngine.state.breathing.rate,
  pulseRate: signalEngine.state.cardio.pulseRate,
  stealthPct: game.stats.silentRunningPct,
  sonarPings: game.stats.pingsFired,
  depthM: game.getCurrentDepthM(),
});
