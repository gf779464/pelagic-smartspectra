#!/usr/bin/env node
/**
 * Verifies that `@smartspectra/node-sdk`, its native C ABI shim (`koffi`),
 * and the protobuf `decodeMetrics` pipeline load cleanly on this host.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sdk = require('@smartspectra/node-sdk');
const { Metrics, decodeMetrics } = require('@smartspectra/node-sdk/messages');

console.log('[verify:sdk] @smartspectra/node-sdk version:', sdk.SmartSpectraSDK.version);
console.log('[verify:sdk] breathingMetrics:', sdk.breathingMetrics);
console.log('[verify:sdk] cardioMetrics:', sdk.cardioMetrics);
console.log('[verify:sdk] faceMetrics:', sdk.faceMetrics);

// Smoke-test protobuf encode -> decode round-trip
const sample = Metrics.create({
  breathing: {
    rate: [{ value: 8.5, stable: true, confidence: 86, timestamp: 1000000 }],
    upperTrace: [{ value: 0.75, stable: true, timestamp: 1000000 }],
    lowerTrace: [{ value: 0.92, stable: true, timestamp: 1000000 }],
  },
  cardio: {
    pulseRate: [{ value: 64, stable: true, confidence: 90, timestamp: 1000000 }],
    arterialPressureTrace: [{ value: 0.35, stable: true, confidence: 90, timestamp: 1000000 }],
    hrv: [{ rmssd: 58, meanNn: 937, sdnn: 51, baevsky: 62, confidence: 88, stable: true, timestamp: 1000000 }],
  },
  face: {
    blinking: [{ detected: true, stable: true, timestamp: 1000000 }],
    talking: [{ detected: false, stable: true, timestamp: 1000000 }],
    expression: [{ stable: true, timestamp: 1000000, scores: [{ type: 5, confidence: 88 }] }],
  },
});

const bytes = Metrics.encode(sample).finish();
const decoded = decodeMetrics(bytes);
if (!decoded.breathing?.rate?.[0] || !decoded.cardio?.pulseRate?.[0] || !decoded.face?.blinking?.[0]) {
  throw new Error('Decoded protobuf missing expected fields');
}
console.log('[verify:sdk] Protobuf round-trip OK (HAPPY expression =', decoded.face.expression[0].scores[0].type + ')');
