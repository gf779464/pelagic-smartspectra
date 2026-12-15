# PELAGIC

![PELAGIC — Pilot the Abyss With Your Breath, Heartbeat & Blink](./assets/pelagic-cover.png)

> **A hands-free deep-sea bathyscaphe game piloted entirely by your live breath, pulse, HRV, blinks, speech, and smile via the Presage SmartSpectra SDK.**

Built for the **[Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09)** (`Best Game or Interactive Experience` + `Best Accessibility or Wellbeing Use`).

### Demo

![PELAGIC Live Demo Highlights](./assets/pelagic-demo-preview.gif)

**[▶ Watch / Download Full 1080p Narrated Demo Video (MP4 — Release v1.0.0)](https://github.com/gf779464/pelagic-smartspectra/releases/download/v1.0.0/pelagic-demo-final.mp4)**

---

## Non-Medical Disclaimer

PELAGIC is an **interactive game and calm-pacing experience** built for entertainment and hands-free accessibility. It is **not a medical device** and does not perform diagnosis, screening, clinical monitoring, or treatment recommendations.

---

## How 5 Live SmartSpectra Signals Pilot the Bathyscaphe

| SmartSpectra Signal | Protobuf Field | Physical Submarine Mechanic |
| --- | --- | --- |
| **Breathing Waveform** | `breathing.upperTrace` + `breathing.lowerTrace` + `breathing.rate` | **Ballast Buoyancy Engine** — Inhaling fills the dorsal ballast tank to rise; exhaling vents ballast bubbles to descend smoothly through caverns. |
| **Pulse Rate, HRV & Arterial Wave** | `cardio.pulseRate` + `cardio.hrv` + `cardio.arterialPressureTrace` | **Acoustic Stealth (Silent Running)** — Staying near your own 10-second pre-dive baseline keeps your hull quiet so acoustic angler-drones glide past and shy deep-sea life approaches. |
| **Blink Detection** | `face.blinking` | **Cyan Echo-Sonar Ping** — A natural blink fires an expanding sonar ring that illuminates pitch-black Hadal caverns and hidden specimens. |
| **Talking Detection** | `face.talking` | **Comms Hover Autopilot** — Speaking aloud automatically engages a stasis field that holds depth and pauses hazards so conversation never interrupts a run. |
| **Facial Expression (or 2× Blink)** | `face.expression` (`HAPPY`) | **Photonic Specimen Scanner** — Holding a warm smile (or double-blinking in accessibility mode) scans nearby bioluminescent species into your Abyssal Field Journal. |

### Signal Honesty & Accessibility
- **Real Calibration & Confidence Gating**: Unstable or low-confidence pulse readings (`stable === false` or `confidence < 40`) never trigger false acoustic alerts — PELAGIC transparently enters **Grace Stealth** until camera lighting stabilizes.
- **Two Play Modes**: **Expedition Dive** (3 zones, 6 bioluminescent species, acoustic stealth) and **Zen Drift** (zero-fail calm wellbeing exploration).
- **Zero-Hand Play + Keyboard Fallback**: Play 100% hands-free with only a webcam, or use `↑`/`↓`, `Space` (Sonar), and `E` (Scan) at any time.
- **Breathing-Etched Dive Keepsake**: Export a local SVG abyssal dive chart etched directly from your breathing waveform and catalogued organisms.

---

## Prerequisites & Setup

- **Node.js** `>= 20` (tested on Node 26 / macOS Apple Silicon `darwin-arm64`; `@smartspectra/node-sdk` also supports `linux-x64`, `linux-arm64`, `win32-x64`)
- A free **Presage SmartSpectra API key** from [physiology.presagetech.com](https://physiology.presagetech.com/) (Challenge promo code `PRESAGEDEV26` unlocks 2 free months of SmartSpectra Premium for the first 250 redemptions)

### 1. Install Dependencies
```bash
npm install
```
*(If your npm version blocks postinstall scripts by default, run `npm rebuild esbuild koffi electron` or approve `esbuild`, `koffi`, `electron`.)*

### 2. Launch Live SmartSpectra Desktop App (Electron)
```bash
npm start
```
1. Review the **Explicit Camera Consent & Data Handling** screen and check the consent box.
2. Paste your SmartSpectra API key (held strictly in volatile RAM — never saved to disk).
3. Click **Start Live SmartSpectra Dive**.

### 3. Instant Simulation Mode (No API Key / No Webcam Required)
Want to test every game mechanic, acoustic stealth curve, low-light confidence gate, and SVG keepsake export immediately in your browser?
```bash
npm run sim
# Open http://127.0.0.1:4173 and click "Launch Simulation Mode"
```
Simulation Mode runs the exact same `SignalEngine` + `PelagicEngine` pipeline using synthetic protobuf-shaped SmartSpectra packets, clearly badged as **`SIMULATED SIGNALS`**.

### 4. Automated Tests & Headless SDK Verification
```bash
# Run unit tests (includes real protobuf encode/decode round-trip via @smartspectra/node-sdk/messages)
npm test

# Verify native @smartspectra/node-sdk + koffi load on host
npm run verify:sdk

# Optional: Run native SmartSpectra SDK headlessly against a recorded face video file
SMARTSPECTRA_API_KEY=your_key npm run verify:headless -- /path/to/face_video.mp4
```

---

## Consent and Data Handling Summary

- **Explicit Opt-In Consent**: The camera is never opened until the user reads the disclosure, checks the consent checkbox, and initiates a live dive. Clicking **End Dive & Release Camera** immediately stops the SDK and releases all `MediaStream` tracks.
- **On-Device Video Processing**: Raw camera frames remain in local memory inside the SmartSpectra C ABI runtime. PELAGIC never records, stores, or uploads video or audio.
- **No Persistent Biometric Storage**: Breathing traces, pulse baselines, and dive logs live strictly in RAM and can be wiped at any time via **Purge Session Data** or closing the window.
- **SDK Telemetry Disabled by Default**: `enableTelemetry: false` is enforced in `SmartSpectraSDK` construction unless the user explicitly checks the optional telemetry opt-in box.
- **SDK Authentication**: Live mode requires an online authenticated session with Presage servers over TLS (standard SmartSpectra SDK requirement). No third-party analytics or external AI services are used.
