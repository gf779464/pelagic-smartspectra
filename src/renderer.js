'use strict';

/**
 * PELAGIC Renderer Entry Point — bundled by esbuild into `dist/renderer.bundle.js`.
 *
 * Connects:
 *   - SmartSpectraBridge (`@smartspectra/node-sdk/renderer` + `@smartspectra/node-sdk/messages`)
 *   - SignalEngine + MockSignalProvider (live vs. simulated biometric ingestion)
 *   - PelagicEngine (deep-sea bathyscaphe game physics & 5-signal mechanics)
 *   - CanvasRenderer (60 FPS bioluminescent rendering + live waveform strip)
 *   - HydrophoneAudio (procedural Web Audio underwater soundscape)
 */

const { SignalEngine, MockSignalProvider } = require('./signals/signalEngine');
const { SmartSpectraBridge } = require('./sdk/smartSpectraBridge');
const { PelagicEngine, SPECIES_CATALOG } = require('./game/pelagicEngine');
const { CanvasRenderer } = require('./ui/canvasRenderer');
const { HydrophoneAudio } = require('./audio/hydrophoneAudio');

const $ = (id) => document.getElementById(id);

const els = {
  canvas: $('pelagic-canvas'),
  brandDot: $('brand-dot'),
  pillMode: $('pill-mode'),
  pillSdk: $('pill-sdk'),
  btnMute: $('btn-mute'),
  btnPrivacyOpen: $('btn-privacy-open'),
  errorBanner: $('error-banner'),
  errorCode: $('error-code'),
  errorMessage: $('error-message'),
  btnErrorDismiss: $('btn-error-dismiss'),

  overlayConsent: $('overlay-consent'),
  overlayComplete: $('overlay-complete'),
  overlayPrivacy: $('overlay-privacy'),
  chkConsent: $('chk-consent'),
  chkTelemetry: $('chk-telemetry'),
  inputApiKey: $('input-api-key'),
  inputVideoFile: $('input-video-file'),
  nativeHint: $('native-runtime-hint'),
  btnLaunchLive: $('btn-launch-live'),
  btnLaunchSim: $('btn-launch-sim'),

  btnSkipCal: $('btn-skip-cal'),
  btnPingManual: $('btn-ping-manual'),
  btnExportNow: $('btn-export-now'),
  btnStopSession: $('btn-stop-session'),

  badgeFeedType: $('badge-feed-type'),
  btnToggleBlur: $('btn-toggle-blur'),
  cameraPreview: $('camera-preview'),
  cameraPrivacyVeil: $('camera-privacy-veil'),
  cameraPlaceholder: $('camera-placeholder'),
  validationHint: $('validation-hint'),
  packetsCounter: $('packets-counter'),

  valBr: $('val-br'),
  metaBr: $('meta-br'),
  valHr: $('val-hr'),
  metaHr: $('meta-hr'),
  valHrv: $('val-hrv'),
  metaHrv: $('meta-hrv'),
  valFace: $('val-face'),
  metaFace: $('meta-face'),
  valAcousticLabel: $('val-acoustic-label'),
  meterAcoustic: $('meter-acoustic'),

  simPanel: $('sim-panel'),
  simHr: $('sim-hr'),
  simHrOut: $('sim-hr-out'),
  simBr: $('sim-br'),
  simBrOut: $('sim-br-out'),
  simInhale: $('sim-inhale'),
  simExhale: $('sim-exhale'),
  simBlink: $('sim-blink'),
  simSmile: $('sim-smile'),
  simTalk: $('sim-talk'),
  simLowlight: $('sim-lowlight'),

  journalCount: $('journal-count'),
  speciesList: $('species-list'),

  summaryGrid: $('summary-grid'),
  keepsakePreview: $('keepsake-preview'),
  btnDownloadSvg: $('btn-download-svg'),
  btnDiveAgain: $('btn-dive-again'),
  btnPurgeSession: $('btn-purge-session'),
  btnPrivacyPurge: $('btn-privacy-purge'),
  btnPrivacyClose: $('btn-privacy-close'),
};

// Core singletons
const signalEngine = new SignalEngine();
const mockProvider = new MockSignalProvider();
const audio = new HydrophoneAudio();
const renderer = new CanvasRenderer(els.canvas);

let runningMode = 'idle'; // 'idle' | 'live' | 'simulated'
let lastFrameMs = performance.now();
let lastSimEmitMs = 0;
let lastHudMs = 0;
let latestKeepsakeSvg = '';
let activeVideoObjectUrl = null;

const engine = new PelagicEngine({
  width: els.canvas.width,
  height: els.canvas.height,
  onEvent: (name, detail) => {
    if (name === 'sonarPing') {
      audio.playSonarPing();
    } else if (name === 'heartbeatRing') {
      audio.playHeartbeat(detail.stealth);
    } else if (name === 'specimenCatalogued') {
      audio.playSpecimenCapture();
      renderSpeciesJournal();
    } else if (name === 'commsPause') {
      audio.playCommsToggle(detail.active);
    } else if (name === 'diveComplete') {
      showDiveComplete();
    }
  },
});

const bridge = new SmartSpectraBridge({
  onMetrics: (decoded, timestampUs) => {
    signalEngine.ingestSmartSpectraMetrics(decoded, timestampUs, Date.now());
  },
  onProcessingStatus: (_status, label) => {
    signalEngine.setProcessingStatus(label);
    els.pillSdk.textContent = `SDK: ${label}`;
  },
  onValidationStatus: (code, name, hint) => {
    signalEngine.setValidationStatus(code, name, hint);
    els.validationHint.textContent = hint ? `${name} — ${hint}` : name;
    els.validationHint.classList.toggle('warn', code !== 0);
  },
  onStreamAvailable: (stream) => {
    els.cameraPreview.srcObject = stream;
    els.cameraPlaceholder.style.display = 'none';
    els.cameraPreview.play().catch(() => {});
  },
  onError: (code, message, retryable) => {
    showError(code, retryable ? `${message} (retryable)` : message);
  },
});

// UI Helpers -----------------------------------------------------------------
function showError(code, message) {
  els.errorCode.textContent = String(code || 'ERROR');
  els.errorMessage.textContent = message || 'An unexpected error occurred.';
  els.errorBanner.hidden = false;
}

function hideError() {
  els.errorBanner.hidden = true;
}

function getSelectedGameMode() {
  const checked = document.querySelector('input[name="game-mode"]:checked');
  return checked ? checked.value : 'expedition';
}

function renderSpeciesJournal() {
  const found = engine.specimens.filter((s) => s.catalogued).length;
  els.journalCount.textContent = `${found} / ${engine.specimens.length}`;
  els.speciesList.innerHTML = '';
  for (const sp of engine.specimens) {
    const li = document.createElement('li');
    li.className = sp.catalogued ? 'found' : '';
    const left = document.createElement('span');
    left.textContent = sp.catalogued ? `✓ ${sp.name}` : `○ ${sp.name}`;
    const right = document.createElement('small');
    right.textContent = `${sp.depthM}m`;
    li.appendChild(left);
    li.appendChild(right);
    els.speciesList.appendChild(li);
  }
}

function downloadSvg(svgMarkup) {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pelagic-dive-keepsake-${Date.now()}.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showDiveComplete() {
  latestKeepsakeSvg = engine.generateDiveKeepsakeSVG(
    signalEngine.diveLogTrace,
    signalEngine.state.cardio.baselinePulse
  );
  els.summaryGrid.innerHTML = `
    <div class="summary-box"><strong>${engine.stats.maxDepthM}m</strong><span>Max Depth</span></div>
    <div class="summary-box"><strong>${engine.stats.specimensCatalogued}/${engine.specimens.length}</strong><span>Specimens</span></div>
    <div class="summary-box"><strong>${engine.stats.silentRunningPct}%</strong><span>Silent Running</span></div>
    <div class="summary-box"><strong>${engine.stats.pingsFired}</strong><span>Sonar Pings</span></div>
  `;
  els.keepsakePreview.innerHTML = latestKeepsakeSvg;
  els.overlayComplete.hidden = false;
  els.btnSkipCal.hidden = true;
}

function updateModeChrome(mode) {
  els.pillMode.classList.remove('live', 'sim');
  els.badgeFeedType.classList.remove('is-live');

  if (mode === 'live') {
    els.pillMode.textContent = 'LIVE SMARTSPECTRA';
    els.pillMode.classList.add('live');
    els.badgeFeedType.textContent = 'LIVE WEBCAM';
    els.badgeFeedType.classList.add('is-live');
    els.simPanel.style.opacity = '0.45';
  } else if (mode === 'simulated') {
    els.pillMode.textContent = 'SIMULATED SIGNALS';
    els.pillMode.classList.add('sim');
    els.badgeFeedType.textContent = 'SIMULATED';
    els.cameraPlaceholder.style.display = 'flex';
    els.simPanel.style.opacity = '1';
  } else {
    els.pillMode.textContent = 'STANDBY';
    els.badgeFeedType.textContent = 'IDLE';
    els.cameraPlaceholder.style.display = 'flex';
  }
}

// Session Lifecycle ----------------------------------------------------------
async function launchLiveDive() {
  hideError();
  if (!els.chkConsent.checked) {
    showError('CONSENT', 'Please check the explicit camera consent box before starting live sensing.');
    return;
  }

  const apiKey = els.inputApiKey.value.trim();
  if (!apiKey) {
    showError('API_KEY', 'Paste your Presage SmartSpectra API key (or click Launch Simulation Mode to test without a key).');
    return;
  }

  audio.init();
  const mode = getSelectedGameMode();
  signalEngine.reset();
  signalEngine.setMode('live');
  engine.reset(mode);
  renderSpeciesJournal();

  try {
    let customStream = null;
    const pickedFile = els.inputVideoFile && els.inputVideoFile.files && els.inputVideoFile.files[0];
    if (pickedFile) {
      if (activeVideoObjectUrl) URL.revokeObjectURL(activeVideoObjectUrl);
      activeVideoObjectUrl = URL.createObjectURL(pickedFile);
      els.cameraPreview.srcObject = null;
      els.cameraPreview.src = activeVideoObjectUrl;
      els.cameraPreview.loop = true;
      els.cameraPreview.muted = true;
      await els.cameraPreview.play();
      els.cameraPlaceholder.style.display = 'none';
      const captureFn = els.cameraPreview.captureStream || els.cameraPreview.mozCaptureStream;
      if (!captureFn) {
        throw new Error('Video captureStream() is not supported in this runtime.');
      }
      customStream = captureFn.call(els.cameraPreview, 30);
    }

    await bridge.start({
      apiKey,
      enableTelemetry: els.chkTelemetry.checked,
      includeCardio: true,
      includeFace: true,
      mediaStream: customStream,
    });
    runningMode = 'live';
    updateModeChrome('live');
    if (pickedFile) {
      els.badgeFeedType.textContent = 'LIVE SDK · VIDEO';
    }
    els.overlayConsent.hidden = true;
    els.overlayComplete.hidden = true;
    els.btnSkipCal.hidden = false;
    signalEngine.startCalibration(Date.now(), 10000);
    engine.startCalibration();
  } catch (err) {
    showError(err.code || 'SDK_START', err.message);
  }
}

function launchSimulationDive() {
  hideError();
  audio.init();
  const mode = getSelectedGameMode();
  signalEngine.reset();
  signalEngine.setMode('simulated');
  mockProvider.reset();
  syncSimControlsToUi();

  engine.reset(mode);
  renderSpeciesJournal();

  runningMode = 'simulated';
  updateModeChrome('simulated');
  els.pillSdk.textContent = 'SDK: Simulated';
  els.overlayConsent.hidden = true;
  els.overlayComplete.hidden = true;
  els.btnSkipCal.hidden = false;

  signalEngine.startCalibration(Date.now(), 5000);
  engine.startCalibration();
}

async function stopAndRelease(purgeAll = false) {
  await bridge.stop();
  els.cameraPreview.pause();
  els.cameraPreview.srcObject = null;
  els.cameraPreview.removeAttribute('src');
  els.cameraPreview.load();
  if (activeVideoObjectUrl) {
    URL.revokeObjectURL(activeVideoObjectUrl);
    activeVideoObjectUrl = null;
  }
  runningMode = 'idle';
  updateModeChrome('idle');
  els.pillSdk.textContent = 'SDK: Idle';
  els.validationHint.textContent = purgeAll
    ? 'Session data purged from volatile memory · Camera released'
    : 'Camera released · Ready for next dive';
  els.validationHint.classList.remove('warn');
  els.btnSkipCal.hidden = true;

  if (purgeAll) {
    els.inputApiKey.value = '';
    latestKeepsakeSvg = '';
    signalEngine.reset();
    engine.reset(getSelectedGameMode());
    renderSpeciesJournal();
  } else {
    engine.phase = 'idle';
  }

  els.overlayComplete.hidden = true;
  els.overlayConsent.hidden = false;
}

// HUD Readout Sync -----------------------------------------------------------
function refreshHud() {
  const s = signalEngine.state;
  els.packetsCounter.textContent = `${s.packetsReceived} pkts`;

  if (s.breathing.rate != null) {
    els.valBr.textContent = s.breathing.rate.toFixed(1);
    els.metaBr.textContent = s.breathing.stable
      ? `Phase: ${s.breathing.phase} · Conf ${Math.round(s.breathing.confidence)}%`
      : `Warming up (${Math.round(s.breathing.confidence)}%)`;
  } else {
    els.valBr.textContent = '—';
    els.metaBr.textContent = `Phase: ${s.breathing.phase}`;
  }

  if (s.cardio.pulseRate != null && s.cardio.stable) {
    els.valHr.textContent = Math.round(s.cardio.pulseRate);
    const baseTxt = s.cardio.baselinePulse != null ? `${Math.round(s.cardio.baselinePulse)} BPM` : 'calibrating';
    els.metaHr.textContent = `Base: ${baseTxt} (Δ${s.cardio.deltaBpm >= 0 ? '+' : ''}${Math.round(s.cardio.deltaBpm)})`;
  } else if (s.cardio.pulseRate != null) {
    els.valHr.textContent = '···';
    els.metaHr.textContent = `Locking (${Math.round(s.cardio.confidence)}%) — Grace Stealth`;
  } else {
    els.valHr.textContent = '—';
    els.metaHr.textContent = 'Baseline: —';
  }

  if (s.cardio.hrvRmssd != null && s.cardio.hrvStable) {
    els.valHrv.textContent = Math.round(s.cardio.hrvRmssd);
    els.metaHrv.textContent = 'Stable HRV lock';
  } else {
    els.valHrv.textContent = '—';
    els.metaHrv.textContent = 'Warming up';
  }

  els.valFace.textContent = s.face.dominantExpression;
  els.metaFace.textContent = `Blink: ${s.face.blinking ? 'YES' : 'No'} · Talk: ${s.face.talking ? 'PAUSE' : 'No'}`;

  const sigPct = Math.round(s.cardio.acousticSignature * 100);
  els.meterAcoustic.style.width = `${sigPct}%`;
  els.meterAcoustic.classList.toggle('loud', !s.cardio.stealthActive);
  els.valAcousticLabel.textContent = !s.cardio.stable
    ? 'Grace Stealth (Warming)'
    : s.cardio.stealthActive
      ? 'Silent Running'
      : 'Acoustic Flare!';
}

// Simulator Control Binding --------------------------------------------------
function syncSimControlsToUi() {
  els.simHr.value = String(mockProvider.targetPulseBpm);
  els.simHrOut.textContent = String(mockProvider.targetPulseBpm);
  els.simBr.value = String(mockProvider.targetBreathRate);
  els.simBrOut.textContent = String(mockProvider.targetBreathRate);
  els.simSmile.classList.toggle('active', mockProvider.smiling);
  els.simTalk.classList.toggle('active', mockProvider.talking);
  els.simLowlight.classList.toggle('active', mockProvider.simulateLowLight);
}

els.simHr.addEventListener('input', () => {
  mockProvider.setPulseTarget(Number(els.simHr.value));
  els.simHrOut.textContent = els.simHr.value;
});

els.simBr.addEventListener('input', () => {
  mockProvider.setBreathRateTarget(Number(els.simBr.value));
  els.simBrOut.textContent = els.simBr.value;
});

const bindHoldBtn = (btn, bias) => {
  const start = () => {
    mockProvider.setManualBreath(bias, true);
    btn.classList.add('active');
  };
  const end = () => {
    mockProvider.setManualBreath(0, false);
    btn.classList.remove('active');
  };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointerleave', end);
};
bindHoldBtn(els.simInhale, 1);
bindHoldBtn(els.simExhale, -1);

els.simBlink.addEventListener('click', () => mockProvider.triggerBlink());
els.simSmile.addEventListener('click', () => {
  mockProvider.setSmiling(!mockProvider.smiling);
  els.simSmile.classList.toggle('active', mockProvider.smiling);
});
els.simTalk.addEventListener('click', () => {
  mockProvider.setTalking(!mockProvider.talking);
  els.simTalk.classList.toggle('active', mockProvider.talking);
});
els.simLowlight.addEventListener('click', () => {
  mockProvider.setLowLightTest(!mockProvider.simulateLowLight);
  els.simLowlight.classList.toggle('active', mockProvider.simulateLowLight);
});

// Keyboard Accessibility Fallback --------------------------------------------
const keysDown = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  keysDown.add(e.code);
  if (e.code === 'Space') {
    e.preventDefault();
    engine.triggerSonarPing();
  } else if (e.code === 'KeyE') {
    engine.setManualScan(true);
  }
  updateKeyboardSteer();
});

window.addEventListener('keyup', (e) => {
  keysDown.delete(e.code);
  if (e.code === 'KeyE') {
    engine.setManualScan(false);
  }
  updateKeyboardSteer();
});

function updateKeyboardSteer() {
  const up = keysDown.has('ArrowUp') || keysDown.has('KeyW');
  const down = keysDown.has('ArrowDown') || keysDown.has('KeyS');
  engine.setKeyboardSteer((up ? 1 : 0) - (down ? 1 : 0));
}

// Button Wiring --------------------------------------------------------------
els.btnLaunchLive.addEventListener('click', launchLiveDive);
els.btnLaunchSim.addEventListener('click', launchSimulationDive);
els.btnErrorDismiss.addEventListener('click', hideError);

els.btnSkipCal.addEventListener('click', () => {
  signalEngine.skipCalibration();
  engine.startDive();
  els.btnSkipCal.hidden = true;
});

els.btnPingManual.addEventListener('click', () => {
  audio.init();
  engine.triggerSonarPing();
});

els.btnExportNow.addEventListener('click', () => {
  const svg = engine.generateDiveKeepsakeSVG(
    signalEngine.diveLogTrace,
    signalEngine.state.cardio.baselinePulse
  );
  downloadSvg(svg);
});

els.btnDownloadSvg.addEventListener('click', () => {
  if (latestKeepsakeSvg) downloadSvg(latestKeepsakeSvg);
});

els.btnDiveAgain.addEventListener('click', () => {
  els.overlayComplete.hidden = true;
  if (runningMode === 'live') {
    engine.reset(getSelectedGameMode());
    renderSpeciesJournal();
    signalEngine.startCalibration(Date.now(), 8000);
    engine.startCalibration();
    els.btnSkipCal.hidden = false;
  } else {
    launchSimulationDive();
  }
});

els.btnStopSession.addEventListener('click', () => stopAndRelease(false));
els.btnPurgeSession.addEventListener('click', () => stopAndRelease(true));
els.btnPrivacyPurge.addEventListener('click', () => {
  els.overlayPrivacy.hidden = true;
  stopAndRelease(true);
});

els.btnPrivacyOpen.addEventListener('click', () => {
  els.overlayPrivacy.hidden = false;
});
els.btnPrivacyClose.addEventListener('click', () => {
  els.overlayPrivacy.hidden = true;
});

els.btnMute.addEventListener('click', () => {
  audio.init();
  audio.setMuted(!audio.muted);
  els.btnMute.textContent = audio.muted ? '🔇 Muted' : '🔊 Sound';
});

let selfViewHidden = false;
els.btnToggleBlur.addEventListener('click', () => {
  selfViewHidden = !selfViewHidden;
  els.cameraPreview.classList.toggle('blurred', selfViewHidden);
  els.cameraPrivacyVeil.hidden = !selfViewHidden;
  els.btnToggleBlur.textContent = selfViewHidden ? '👁 Show Feed' : '🙈 Hide Face';
});

// Clean teardown when Electron window closes
window.addEventListener('beforeunload', () => {
  bridge.stop().catch(() => {});
});

// Startup Runtime Detection --------------------------------------------------
const isNative = SmartSpectraBridge.isNativeAvailable();
if (isNative) {
  els.nativeHint.textContent = '✓ Native SmartSpectra Electron bridge detected — Live Camera Mode ready.';
  els.nativeHint.style.color = '#5eead4';
} else {
  els.nativeHint.textContent = 'Running in standalone browser — use Simulation Mode here, or run `npm start` in Electron for live SmartSpectra webcam sensing.';
  els.nativeHint.style.color = '#fde68a';
}

renderSpeciesJournal();

// 60 FPS Animation Loop ------------------------------------------------------
function frameLoop(nowMs) {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;

  // Step mock provider at ~30 Hz when in Simulation Mode
  if (runningMode === 'simulated' && nowMs - lastSimEmitMs >= 33) {
    const simDt = lastSimEmitMs === 0 ? 0.033 : Math.min(0.1, (nowMs - lastSimEmitMs) / 1000);
    lastSimEmitMs = nowMs;
    const pkt = mockProvider.step(simDt);
    signalEngine.setValidationStatus(pkt.validation.code, pkt.validation.name, pkt.validation.hint);
    els.validationHint.textContent = `${pkt.validation.name} — ${pkt.validation.hint}`;
    els.validationHint.classList.toggle('warn', pkt.validation.code !== 0);
    signalEngine.ingestSmartSpectraMetrics(pkt.metrics, pkt.timestampUs, Date.now());
  }

  // Transition automatically from calibration -> active dive once baseline settles
  if (engine.phase === 'calibrating' && signalEngine.calibration.completed) {
    engine.startDive();
    els.btnSkipCal.hidden = true;
  }

  engine.update(dt, signalEngine.state);
  renderer.render(engine, signalEngine.state, signalEngine);
  signalEngine.consumeEdges();

  if (nowMs - lastHudMs >= 110) {
    lastHudMs = nowMs;
    refreshHud();
  }

  requestAnimationFrame(frameLoop);
}

requestAnimationFrame(frameLoop);
