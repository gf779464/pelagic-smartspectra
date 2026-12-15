'use strict';

/**
 * SmartSpectraBridge — Safe renderer-side lifecycle manager for `@smartspectra/node-sdk`.
 *
 * Works seamlessly in TWO environments:
 *   1. Electron Desktop App (with `@smartspectra/node-sdk/preload` attached):
 *      Connects to the native SmartSpectra C ABI shim via `window.__smartspectraBridge`,
 *      requests `[...breathingMetrics, ...cardioMetrics, ...faceMetrics]`, enforces
 *      `enableTelemetry: false` by default (explicit user opt-in only), acquires the
 *      front-facing webcam ONLY after explicit user consent, and decodes protobuf
 *      metric slices via `@smartspectra/node-sdk/messages#decodeMetrics`.
 *   2. Standalone Browser / No-Key Mode:
 *      Gracefully reports `isNativeAvailable() === false` so the UI offers the
 *      physically-modeled Simulation Mode without crashing.
 */

const {
  SmartSpectraSDK,
  ProcessingStatus,
  ValidationCode,
  breathingMetrics,
  cardioMetrics,
  faceMetrics,
} = require('@smartspectra/node-sdk/renderer');

const { decodeMetrics } = require('@smartspectra/node-sdk/messages');

const STATUS_NAMES = Object.fromEntries(
  Object.entries(ProcessingStatus || {}).map(([k, v]) => [v, k.replace(/^k/, '')])
);

const VALIDATION_NAMES = Object.fromEntries(
  Object.entries(ValidationCode || {}).map(([k, v]) => [v, k.replace(/^k/, '')])
);

class SmartSpectraBridge {
  constructor(callbacks = {}) {
    this.sdk = null;
    this.activeStream = null;
    this.callbacks = {
      onMetrics: callbacks.onMetrics || (() => {}),
      onProcessingStatus: callbacks.onProcessingStatus || (() => {}),
      onValidationStatus: callbacks.onValidationStatus || (() => {}),
      onStreamAvailable: callbacks.onStreamAvailable || (() => {}),
      onError: callbacks.onError || (() => {}),
    };
  }

  /**
   * True when running inside Electron with `@smartspectra/node-sdk/preload` wired up.
   */
  static isNativeAvailable() {
    return typeof window !== 'undefined' && Boolean(window.__smartspectraBridge);
  }

  /**
   * Start a live SmartSpectra measurement session.
   * Caller MUST verify explicit user consent before invoking this method.
   * Optionally accepts `mediaStream` (e.g., from a local video file's captureStream()
   * on desktop workstations without a built-in webcam) via `sdk.useMediaStream()`.
   */
  async start({
    apiKey,
    enableTelemetry = false,
    includeCardio = true,
    includeFace = true,
    mediaStream = null,
  }) {
    if (!SmartSpectraBridge.isNativeAvailable()) {
      throw new Error(
        'Native SmartSpectra bridge is only available inside the Electron desktop app. ' +
        'Run `npm start` for live sensing, or use Simulation Mode in your browser.'
      );
    }

    const trimmedKey = (apiKey || '').trim();
    if (!trimmedKey) {
      throw new Error(
        'Please enter your Presage SmartSpectra API key (from physiology.presagetech.com) ' +
        'or launch in Simulation Mode.'
      );
    }

    await this.stop();

    const requestedMetrics = [...breathingMetrics];
    if (includeCardio) requestedMetrics.push(...cardioMetrics);
    if (includeFace) requestedMetrics.push(...faceMetrics);

    this.sdk = new SmartSpectraSDK({
      apiKey: trimmedKey,
      requestedMetrics,
      enableAccumulatedOutput: false,
      enableTelemetry: Boolean(enableTelemetry),
    });

    if (mediaStream) {
      this.sdk.useMediaStream(mediaStream);
      this.activeStream = mediaStream;
    }

    this.sdk.on('processingStatus', (status) => {
      const label = STATUS_NAMES[status] || `Status(${status})`;
      this.callbacks.onProcessingStatus(status, label);
    });

    this.sdk.on('validationStatus', (code, timestampUs, hint) => {
      const name = VALIDATION_NAMES[code] || `Code(${code})`;
      this.callbacks.onValidationStatus(code, name, hint || '', timestampUs);
    });

    this.sdk.on('metrics', (buf, timestampUs) => {
      try {
        const decoded = decodeMetrics(buf);
        if (decoded && !(decoded instanceof Uint8Array)) {
          this.callbacks.onMetrics(decoded, timestampUs);
        }
      } catch (err) {
        this.callbacks.onError('DECODE', `Failed to decode metrics payload: ${err.message}`, true);
      }
    });

    this.sdk.on('error', (code, message, retryable) => {
      this.callbacks.onError(code, message, Boolean(retryable));
    });

    this.sdk.on('streamAvailable', (stream) => {
      this.activeStream = stream;
      this.callbacks.onStreamAvailable(stream);
    });

    await this.sdk.start();
  }

  async stop() {
    if (this.sdk) {
      try {
        await this.sdk.stop();
      } catch (_) {
        // Ignore stop errors during teardown
      }
      try {
        this.sdk.destroy();
      } catch (_) {
        // Already destroyed
      }
      this.sdk = null;
    }
    if (this.activeStream) {
      try {
        this.activeStream.getTracks().forEach((t) => t.stop());
      } catch (_) {
        // Ignore track release errors
      }
      this.activeStream = null;
    }
  }
}

module.exports = {
  SmartSpectraBridge,
  ProcessingStatus,
  ValidationCode,
  STATUS_NAMES,
  VALIDATION_NAMES,
};
