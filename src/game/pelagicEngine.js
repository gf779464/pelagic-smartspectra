'use strict';

/**
 * PelagicEngine — 60 FPS deep-sea bathyscaphe physics, world & bio-interactive game engine.
 *
 * Five live Presage SmartSpectra signals drive the vessel directly:
 *   1. Breathing trace (chest + abdomen) -> Ballast buoyancy & hydrodynamic pitch
 *   2. Pulse rate vs. personal baseline + HRV + arterial trace -> Acoustic stealth signature
 *   3. Blinking -> Active Cyan Echo-Sonar ping (reveals caverns & hidden specimens)
 *   4. Talking -> Comms Hover Autopilot (pauses hazards & holds depth while speaking)
 *   5. Smile expression (or double-blink accessibility alt) -> Photonic Specimen Scanner
 */

const SPECIES_CATALOG = [
  {
    id: 'lanternfish',
    name: 'Lanternfish Shoal',
    latin: 'Myctophum punctatum',
    zone: 0,
    depthM: 480,
    x: 760,
    yFrac: 0.44,
    color: '#5ef2ff',
    accent: '#a7ffeb',
    shape: 'shoal',
    note: 'A shimmering chorus of photophores that parts only for unhurried breaths.',
  },
  {
    id: 'comb-jelly',
    name: 'Ghost Comb Jelly',
    latin: 'Beroe abyssicola',
    zone: 0,
    depthM: 940,
    x: 1520,
    yFrac: 0.56,
    color: '#c084fc',
    accent: '#67e8f9',
    shape: 'jelly',
    note: 'Diffracts your sonar ping into living rainbow cilia along the twilight shelf.',
  },
  {
    id: 'vent-nautilus',
    name: 'Vent Nautilus',
    latin: 'Allonautilus thermis',
    zone: 1,
    depthM: 1580,
    x: 2300,
    yFrac: 0.42,
    color: '#fbbf24',
    accent: '#fb7185',
    shape: 'nautilus',
    note: 'Rides warm mineral plumes with the exact spiral cadence of slow exhalations.',
  },
  {
    id: 'glass-octopus',
    name: 'Glass Octopus',
    latin: 'Vitreledonella richardi',
    zone: 1,
    depthM: 2260,
    x: 3100,
    yFrac: 0.58,
    color: '#38bdf8',
    accent: '#e0f2fe',
    shape: 'octopus',
    note: 'Nearly transparent unless your pulse settles into silent running.',
  },
  {
    id: 'vampire-squid',
    name: 'Vampire Squid',
    latin: 'Vampyroteuthis infernalis',
    zone: 2,
    depthM: 3120,
    x: 3920,
    yFrac: 0.46,
    color: '#f472b6',
    accent: '#67e8f9',
    shape: 'squid',
    note: 'Floats effortlessly in low-oxygen abyssal water by conserving every beat.',
  },
  {
    id: 'sea-angel',
    name: 'Abyssal Sea Angel',
    latin: 'Clione hadalis',
    zone: 2,
    depthM: 3780,
    x: 4680,
    yFrac: 0.50,
    color: '#6ee7b7',
    accent: '#fef08a',
    shape: 'angel',
    note: 'The guardian of the Hadal Sanctuary; appears brightest when breath and pulse align.',
  },
];

const ZONES = [
  {
    id: 0,
    name: 'Twilight Shelf',
    minDepth: 200,
    maxDepth: 1200,
    topColor: '#09203f',
    bottomColor: '#041226',
    ridgeColor: '#0b2948',
    accent: '#38bdf8',
  },
  {
    id: 1,
    name: 'Hydrothermal Rift',
    minDepth: 1200,
    maxDepth: 2600,
    topColor: '#061a2e',
    bottomColor: '#09101f',
    ridgeColor: '#132238',
    accent: '#f59e0b',
  },
  {
    id: 2,
    name: 'Hadal Sanctuary',
    minDepth: 2600,
    maxDepth: 4000,
    topColor: '#040814',
    bottomColor: '#010309',
    ridgeColor: '#091326',
    accent: '#2dd4bf',
  },
];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

class PelagicEngine {
  constructor(options = {}) {
    this.width = options.width || 1120;
    this.height = options.height || 640;
    this.expeditionLength = 5150; // ~55s brisk dive from Twilight Shelf to Hadal Sanctuary arch
    this.onEvent = options.onEvent || (() => {});
    this.reset('expedition');
  }

  resize(width, height) {
    this.width = Math.max(640, width || 1120);
    this.height = Math.max(380, height || 640);
  }

  reset(gameMode = 'expedition') {
    this.gameMode = gameMode === 'zen' ? 'zen' : 'expedition'; // 'expedition' | 'zen'
    this.phase = 'idle'; // 'idle' | 'calibrating' | 'diving' | 'complete'
    this.elapsedSec = 0;
    this.worldX = 0;
    this.speed = 92; // px/sec forward cruise

    // Bathyscaphe state
    this.sub = {
      xScreen: 230,
      y: this.height * 0.5,
      vy: 0,
      pitch: 0,
      ballastLevel: 0.5, // 0..1 visual ballast air level
      hullIntegrity: 100, // 0..100 (never drops in zen mode)
      stealthTimeSec: 0,
      totalDiveSec: 0,
      commsPaused: false,
      commsPauseCooldown: 0,
      hitFlash: 0,
      scanTargetId: null,
      scanProgress: 0, // 0..1
      lastPingTime: -10,
      pingCooldown: 0.9,
      keyboardSteer: 0, // -1..1 accessibility/fallback keyboard control
      manualScanHold: false,
    };

    // World entities
    this.specimens = SPECIES_CATALOG.map((sp) => ({
      ...sp,
      y: sp.yFrac * this.height,
      baseY: sp.yFrac * this.height,
      revealedTimer: sp.zone === 0 ? 999 : 0, // Zone 2 & 3 shine brightest on sonar ping
      catalogued: false,
      captureAnim: 0,
      phaseOffset: Math.random() * Math.PI * 2,
    }));

    // Acoustic hydrophone sentinels (react ONLY to loud pulse signatures!)
    this.sentinels = [
      { id: 's1', x: 1120, yFrac: 0.52, patrolAmp: 75, speed: 0.9, radius: 130, alert: 0, phase: 0.4 },
      { id: 's2', x: 1920, yFrac: 0.44, patrolAmp: 95, speed: 1.15, radius: 145, alert: 0, phase: 1.7 },
      { id: 's3', x: 2720, yFrac: 0.58, patrolAmp: 90, speed: 1.2, radius: 150, alert: 0, phase: 2.9 },
      { id: 's4', x: 3520, yFrac: 0.46, patrolAmp: 105, speed: 1.3, radius: 155, alert: 0, phase: 0.9 },
      { id: 's5', x: 4320, yFrac: 0.54, patrolAmp: 110, speed: 1.35, radius: 160, alert: 0, phase: 4.1 },
    ];

    // Hydrothermal updraft vents in Zone 1 & 2
    this.vents = [
      { x: 2140, width: 110, strength: 68 },
      { x: 2920, width: 120, strength: 74 },
      { x: 3740, width: 115, strength: 64 },
    ];

    // Active expanding Echo-Sonar rings
    this.sonarWaves = [];

    // Particle systems (bubbles, plankton, capture sparks, acoustic hull rings)
    this.bubbles = [];
    this.sparks = [];
    this.acousticRings = [];
    this.plankton = Array.from({ length: 68 }, () => ({
      x: Math.random() * this.width,
      y: Math.random() * this.height,
      size: 1 + Math.random() * 2.4,
      alpha: 0.15 + Math.random() * 0.55,
      hue: 175 + Math.random() * 45,
      drift: 0.3 + Math.random() * 0.8,
    }));

    // Stats for Dive Summary & Keepsake
    this.stats = {
      pingsFired: 0,
      specimensCatalogued: 0,
      silentRunningPct: 100,
      maxDepthM: 200,
      commsPauses: 0,
      calmStreakSec: 0,
      bestCalmStreakSec: 0,
      score: 0,
    };

    this._lastAcousticRingSec = 0;
    this._wasCommsPaused = false;
  }

  startCalibration() {
    this.phase = 'calibrating';
    this.onEvent('phase', { phase: 'calibrating' });
  }

  startDive() {
    this.phase = 'diving';
    this.onEvent('phase', { phase: 'diving' });
  }

  setGameMode(mode) {
    this.gameMode = mode === 'zen' ? 'zen' : 'expedition';
  }

  setKeyboardSteer(dir) {
    this.sub.keyboardSteer = clamp(dir, -1, 1);
  }

  setManualScan(active) {
    this.sub.manualScanHold = Boolean(active);
  }

  triggerSonarPing() {
    if (this.phase !== 'diving' && this.phase !== 'calibrating') return false;
    if (this.elapsedSec - this.sub.lastPingTime < this.sub.pingCooldown) return false;
    this.sub.lastPingTime = this.elapsedSec;
    this.stats.pingsFired += 1;
    this.sonarWaves.push({
      x: this.sub.xScreen + 26,
      y: this.sub.y,
      radius: 14,
      maxRadius: Math.max(this.width, this.height) * 0.92,
      alpha: 1,
    });
    this.onEvent('sonarPing', { x: this.sub.xScreen, y: this.sub.y });
    return true;
  }

  /**
   * Procedural cavern ceiling & seabed height at any worldX (always leaves a
   * comfortable navigable channel — wider when breath is diaphragmatic/calm).
   */
  getCavernBounds(worldX) {
    const progress = clamp(worldX / this.expeditionLength, 0, 1);
    const marginTop =
      48 +
      progress * 26 +
      Math.sin(worldX * 0.0022) * 32 +
      Math.cos(worldX * 0.0053) * 18;
    const marginBot =
      52 +
      progress * 28 +
      Math.cos(worldX * 0.0026 + 1.1) * 34 +
      Math.sin(worldX * 0.0049) * 18;
    const top = clamp(marginTop, 28, this.height * 0.30);
    const bottom = clamp(this.height - marginBot, this.height * 0.70, this.height - 28);
    return { top, bottom };
  }

  getCurrentZone() {
    const prog = clamp(this.worldX / this.expeditionLength, 0, 1);
    if (prog < 0.34) return ZONES[0];
    if (prog < 0.68) return ZONES[1];
    return ZONES[2];
  }

  getCurrentDepthM() {
    const prog = clamp(this.worldX / this.expeditionLength, 0, 1);
    const verticalOffset = ((this.sub.y / this.height) - 0.5) * 180;
    return Math.round(clamp(200 + prog * 3700 + verticalOffset, 180, 4050));
  }

  /**
   * Advance the world by `dt` seconds using the latest `SignalEngine.state`.
   */
  update(dt, bioState) {
    const safeDt = clamp(dt, 0.001, 0.05);
    this.elapsedSec += safeDt;

    // Ambient plankton drift always runs so even title/calibration feels alive
    this._updatePlankton(safeDt, this.phase === 'diving' && !this.sub.commsPaused ? this.speed : 24);
    this._updateSonarWaves(safeDt);
    this._updateParticles(safeDt);

    if (this.phase === 'idle' || this.phase === 'complete') {
      // Gentle idle hover
      this.sub.y = lerp(this.sub.y, this.height * 0.5 + Math.sin(this.elapsedSec * 1.3) * 10, safeDt * 3);
      this.sub.pitch = Math.sin(this.elapsedSec * 1.1) * 0.04;
      return;
    }

    const br = bioState.breathing;
    const cardio = bioState.cardio;
    const face = bioState.face;

    // Blink -> Echo-Sonar Ping (works in both calibration preview and active dive!)
    if (face.blinkEdge) {
      this.triggerSonarPing();
    }

    // Calibrating phase: let the submarine hover and preview breath buoyancy gently
    if (this.phase === 'calibrating') {
      const targetY = this.height * 0.5 - br.normalized * (this.height * 0.14);
      this.sub.y = lerp(this.sub.y, targetY, safeDt * 3.5);
      this.sub.pitch = clamp(-br.slope * 0.16, -0.22, 0.22);
      this.sub.ballastLevel = clamp(0.5 + br.normalized * 0.45, 0.05, 0.95);
      return;
    }

    // --- ACTIVE DIVE PHASE ---

    // 4. TALKING -> COMMS HOVER AUTOPILOT
    if (face.talking) {
      this.sub.commsPauseCooldown = 0.65;
    } else if (this.sub.commsPauseCooldown > 0) {
      this.sub.commsPauseCooldown = Math.max(0, this.sub.commsPauseCooldown - safeDt);
    }
    this.sub.commsPaused = this.sub.commsPauseCooldown > 0;

    if (this.sub.commsPaused) {
      if (!this._wasCommsPaused) {
        this._wasCommsPaused = true;
        this.stats.commsPauses += 1;
        this.onEvent('commsPause', { active: true });
      }
      // Hold gentle depth in stasis
      this.sub.vy *= Math.pow(0.08, safeDt);
      this.sub.pitch = lerp(this.sub.pitch, 0, safeDt * 5);
      return;
    } else if (this._wasCommsPaused) {
      this._wasCommsPaused = false;
      this.onEvent('commsPause', { active: false });
    }

    // Forward cruise speed: slightly calmer in stealth so scanning feels effortless
    const targetSpeed = this.gameMode === 'zen' ? 78 : cardio.stealthActive ? 94 : 106;
    this.speed = lerp(this.speed, targetSpeed, safeDt * 2);
    this.worldX += this.speed * safeDt;
    this.sub.totalDiveSec += safeDt;

    // 1. BREATHING -> BALLAST BUOYANCY ENGINE
    // Positive normalized breath / inhale -> rise (negative Y).
    // Negative normalized breath / exhale -> dive (positive Y).
    const breathInput = clamp(br.normalized * 0.72 + br.slope * 0.42, -1, 1);
    const combinedControl =
      Math.abs(this.sub.keyboardSteer) > 0.05
        ? this.sub.keyboardSteer
        : breathInput;

    // Desired vertical position + hydrodynamic inertia
    const bounds = this.getCavernBounds(this.worldX + this.sub.xScreen);
    const usableSpan = bounds.bottom - bounds.top - 72;
    const centerY = (bounds.top + bounds.bottom) * 0.5;
    const targetY = centerY - combinedControl * (usableSpan * 0.46);

    // Hydrothermal updraft vents add gentle buoyant lift when crossing
    let ventLift = 0;
    const subWorldX = this.worldX + this.sub.xScreen;
    for (const v of this.vents) {
      const dx = Math.abs(subWorldX - v.x);
      if (dx < v.width * 0.5) {
        const proximity = 1 - dx / (v.width * 0.5);
        ventLift -= v.strength * proximity;
        if (Math.random() < 0.35) {
          this.bubbles.push({
            x: v.x - this.worldX + (Math.random() - 0.5) * v.width * 0.6,
            y: this.height - 20,
            vx: -this.speed * 0.25 + (Math.random() - 0.5) * 12,
            vy: -(75 + Math.random() * 65),
            r: 2 + Math.random() * 3.5,
            alpha: 0.45,
            warm: true,
          });
        }
      }
    }

    const springForce = (targetY - this.sub.y) * 4.2;
    const damping = Math.pow(0.18, safeDt);
    this.sub.vy = (this.sub.vy + (springForce + ventLift) * safeDt) * damping;
    this.sub.y += this.sub.vy * safeDt;

    // Soft cavern bumper (never insta-kills; gently cushions off walls)
    const minSubY = bounds.top + 30;
    const maxSubY = bounds.bottom - 30;
    if (this.sub.y < minSubY) {
      this.sub.y = minSubY;
      this.sub.vy = Math.abs(this.sub.vy) * 0.25;
    } else if (this.sub.y > maxSubY) {
      this.sub.y = maxSubY;
      this.sub.vy = -Math.abs(this.sub.vy) * 0.25;
    }

    this.sub.pitch = clamp(this.sub.vy * 0.0022, -0.34, 0.34);
    this.sub.ballastLevel = clamp(0.5 + combinedControl * 0.45, 0.05, 0.95);

    // Emit ballast bubbles when exhaling / diving
    if (combinedControl < -0.15 && Math.random() < 0.45) {
      this.bubbles.push({
        x: this.sub.xScreen - 26 + (Math.random() - 0.5) * 8,
        y: this.sub.y - 6 + (Math.random() - 0.5) * 8,
        vx: -35 - Math.random() * 25,
        vy: -25 - Math.random() * 35,
        r: 1.8 + Math.random() * 2.8,
        alpha: 0.55,
        warm: false,
      });
    }

    // 2. PULSE + ARTERIAL WAVE -> ACOUSTIC STEALTH & SENTINEL INTERACTION
    if (cardio.stealthActive) {
      this.sub.stealthTimeSec += safeDt;
      this.stats.calmStreakSec += safeDt;
      if (this.stats.calmStreakSec > this.stats.bestCalmStreakSec) {
        this.stats.bestCalmStreakSec = this.stats.calmStreakSec;
      }
      // Slowly regenerate hull calm integrity when in Silent Running
      this.sub.hullIntegrity = Math.min(100, this.sub.hullIntegrity + safeDt * 1.8);
    } else {
      this.stats.calmStreakSec = 0;
    }

    this.stats.silentRunningPct = Math.round(
      clamp((this.sub.stealthTimeSec / Math.max(0.1, this.sub.totalDiveSec)) * 100, 0, 100)
    );

    // Emit hull acoustic pulse rings synchronized to arterial waveform peaks
    const pulseRingInterval = cardio.stealthActive ? 1.15 : 0.48;
    if (
      this.elapsedSec - this._lastAcousticRingSec >= pulseRingInterval &&
      (cardio.arterialNorm > 0.25 || this.elapsedSec - this._lastAcousticRingSec > 1.35)
    ) {
      this._lastAcousticRingSec = this.elapsedSec;
      const sig = cardio.acousticSignature;
      this.acousticRings.push({
        x: this.sub.xScreen,
        y: this.sub.y,
        radius: 26,
        maxRadius: 48 + sig * 155,
        alpha: cardio.stealthActive ? 0.28 : 0.65,
        stealth: cardio.stealthActive,
      });
      this.onEvent('heartbeatRing', { stealth: cardio.stealthActive, signature: sig });
    }

    if (this.sub.hitFlash > 0) {
      this.sub.hitFlash = Math.max(0, this.sub.hitFlash - safeDt * 2.4);
    }

    // Update acoustic sentinels
    const acousticDetectionRadius = 45 + cardio.acousticSignature * 175;
    for (const s of this.sentinels) {
      const screenX = s.x - this.worldX;
      s.screenX = screenX;
      s.y = s.yFrac * this.height + Math.sin(this.elapsedSec * s.speed + s.phase) * s.patrolAmp;

      const dx = screenX - this.sub.xScreen;
      const dy = s.y - this.sub.y;
      const dist = Math.hypot(dx, dy);

      // Sentinels ONLY lock on when your acoustic signature is loud AND within range!
      const detected = !cardio.stealthActive && dist < Math.max(s.radius, acousticDetectionRadius);
      s.alert = lerp(s.alert, detected ? 1 : 0, safeDt * 4.5);

      if (detected && this.gameMode === 'expedition' && dist < 115) {
        this.sub.hullIntegrity = Math.max(15, this.sub.hullIntegrity - safeDt * 18);
        this.sub.hitFlash = 0.85;
        // Gentle hydrophone acoustic pushback
        this.sub.vy += (dy > 0 ? -1 : 1) * 140 * safeDt;
      }
    }

    // 5. SPECIMENS & SMILE / DOUBLE-BLINK PHOTONIC SCANNER
    let activeTarget = null;
    const smileActive = face.smileConfidence >= 52 || this.sub.manualScanHold;

    for (const sp of this.specimens) {
      const screenX = sp.x - this.worldX;
      sp.screenX = screenX;
      // Gentle living bobbing; shy specimens drift closer when in Silent Running!
      const bob = Math.sin(this.elapsedSec * 1.4 + sp.phaseOffset) * 16;
      let targetSpY = sp.baseY + bob;
      const dx = screenX - this.sub.xScreen;
      if (!sp.catalogued && Math.abs(dx) < 300 && cardio.stealthActive) {
        targetSpY = lerp(targetSpY, this.sub.y, 0.35);
      }
      sp.y = lerp(sp.y, targetSpY, safeDt * 2.2);

      if (sp.revealedTimer > 0 && sp.zone > 0) {
        sp.revealedTimer = Math.max(0, sp.revealedTimer - safeDt);
      }
      if (sp.captureAnim > 0) {
        sp.captureAnim = Math.max(0, sp.captureAnim - safeDt * 1.4);
      }

      if (sp.catalogued) continue;

      const dist = Math.hypot(screenX - this.sub.xScreen, sp.y - this.sub.y);
      if (dist < 205) {
        sp.revealedTimer = Math.max(sp.revealedTimer, 2.5);
        activeTarget = sp;
      }
    }

    if (activeTarget) {
      this.sub.scanTargetId = activeTarget.id;
      // Scan charges fastest on Smile or Double-Blink, and still charges softly
      // in Silent Running proximity so hands-free / non-smiling players aren't blocked!
      const scanRate = smileActive
        ? 1.15
        : face.doubleBlinkEdge
          ? 2.8
          : cardio.stealthActive
            ? 0.42
            : 0.12;
      this.sub.scanProgress = clamp(this.sub.scanProgress + scanRate * safeDt, 0, 1);

      if (face.doubleBlinkEdge) {
        this.sub.scanProgress = Math.min(1, this.sub.scanProgress + 0.55);
      }

      if (this.sub.scanProgress >= 1) {
        activeTarget.catalogued = true;
        activeTarget.captureAnim = 1;
        this.sub.scanProgress = 0;
        this.sub.scanTargetId = null;
        this.stats.specimensCatalogued += 1;
        this.stats.score += 250 + Math.round(this.stats.silentRunningPct * 2);

        for (let i = 0; i < 26; i++) {
          const ang = (Math.PI * 2 * i) / 26 + Math.random() * 0.2;
          const spd = 40 + Math.random() * 95;
          this.sparks.push({
            x: activeTarget.screenX,
            y: activeTarget.y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            r: 2 + Math.random() * 3,
            color: i % 2 === 0 ? activeTarget.color : activeTarget.accent,
            alpha: 1,
          });
        }

        this.onEvent('specimenCatalogued', { specimen: activeTarget });
      }
    } else {
      this.sub.scanTargetId = null;
      this.sub.scanProgress = Math.max(0, this.sub.scanProgress - safeDt * 0.8);
    }

    // Track max depth
    const depthM = this.getCurrentDepthM();
    if (depthM > this.stats.maxDepthM) this.stats.maxDepthM = depthM;

    // Check expedition completion (or loop seamlessly in Zen Drift mode)
    if (this.worldX >= this.expeditionLength) {
      if (this.gameMode === 'zen') {
        this.worldX = 0;
        for (const sp of this.specimens) {
          if (sp.catalogued) sp.revealedTimer = 6;
        }
      } else {
        this.phase = 'complete';
        this.stats.score += Math.round(this.sub.hullIntegrity * 3 + this.stats.silentRunningPct * 4);
        this.onEvent('diveComplete', { stats: { ...this.stats } });
      }
    }
  }

  _updatePlankton(dt, forwardSpeed) {
    for (const p of this.plankton) {
      p.x -= (forwardSpeed * 0.35 + 14 * p.drift) * dt;
      p.y += Math.sin(this.elapsedSec * 0.8 + p.hue) * 6 * dt;
      if (p.x < -10) {
        p.x = this.width + 10;
        p.y = Math.random() * this.height;
      }
    }
  }

  _updateSonarWaves(dt) {
    for (let i = this.sonarWaves.length - 1; i >= 0; i--) {
      const w = this.sonarWaves[i];
      w.radius += 540 * dt;
      w.alpha = clamp(1 - w.radius / w.maxRadius, 0, 1);

      // Illuminate specimens as the sonar ring washes over them
      for (const sp of this.specimens) {
        const sx = sp.x - this.worldX;
        const dist = Math.hypot(sx - w.x, sp.y - w.y);
        if (Math.abs(dist - w.radius) < 42) {
          sp.revealedTimer = 7.5;
        }
      }

      if (w.radius >= w.maxRadius) {
        this.sonarWaves.splice(i, 1);
      }
    }
  }

  _updateParticles(dt) {
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.alpha -= 0.32 * dt;
      if (b.alpha <= 0 || b.y < -10) this.bubbles.splice(i, 1);
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= Math.pow(0.25, dt);
      s.vy *= Math.pow(0.25, dt);
      s.alpha -= 0.9 * dt;
      if (s.alpha <= 0) this.sparks.splice(i, 1);
    }

    for (let i = this.acousticRings.length - 1; i >= 0; i--) {
      const r = this.acousticRings[i];
      r.radius += (r.stealth ? 85 : 165) * dt;
      r.alpha -= (r.stealth ? 0.35 : 0.72) * dt;
      if (r.alpha <= 0 || r.radius >= r.maxRadius) {
        this.acousticRings.splice(i, 1);
      }
    }
  }

  /**
   * Generate a self-contained SVG Abyssal Dive Keepsake etched directly from
   * the player's breathing trace, pulse coherence, and catalogued species.
   */
  generateDiveKeepsakeSVG(diveLogTrace = [], baselinePulse = null) {
    const W = 820;
    const H = 420;
    const pts = diveLogTrace.length > 2
      ? diveLogTrace
      : Array.from({ length: 64 }, (_, i) => ({
          breath: Math.sin(i * 0.25) * 0.6,
          pulse: baselinePulse || 68,
          acoustic: 0.22,
        }));

    const pathCoords = pts.map((p, idx) => {
      const x = 56 + (idx / Math.max(1, pts.length - 1)) * (W - 112);
      const y = 210 - p.breath * 86;
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');

    const catalogued = this.specimens.filter((s) => s.catalogued);
    const badges = catalogued.map((sp, i) => {
      const bx = 62 + i * 120;
      return `<g transform="translate(${bx}, 354)">
        <circle cx="8" cy="0" r="5" fill="${sp.color}" />
        <text x="19" y="4" fill="#cbd5e1" font-size="11" font-family="ui-sans-serif, system-ui">${sp.name}</text>
      </g>`;
    }).join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="abyss" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#07192f" />
      <stop offset="100%" stop-color="#020612" />
    </linearGradient>
    <linearGradient id="traceGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#38bdf8" />
      <stop offset="50%" stop-color="#2dd4bf" />
      <stop offset="100%" stop-color="#c084fc" />
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" rx="18" fill="url(#abyss)" />
  <rect x="16" y="16" width="${W - 32}" height="${H - 32}" rx="12" fill="none" stroke="#1e3a5f" stroke-width="1" />
  <text x="48" y="56" fill="#67e8f9" font-size="13" letter-spacing="3" font-family="ui-monospace, monospace">PELAGIC // ABYSSAL BIOMETRIC DIVE LOG</text>
  <text x="48" y="80" fill="#94a3b8" font-size="12" font-family="ui-sans-serif, system-ui">
    Max Depth: ${this.stats.maxDepthM} m  |  Silent Running: ${this.stats.silentRunningPct}%  |  Specimens: ${this.stats.specimensCatalogued}/${this.specimens.length}  |  Sonar Pings: ${this.stats.pingsFired}
  </text>
  <line x1="56" y1="210" x2="${W - 56}" y2="210" stroke="#16304c" stroke-dasharray="4 6" />
  <path d="${pathCoords}" fill="none" stroke="url(#traceGrad)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
  <text x="48" y="328" fill="#64748b" font-size="11" letter-spacing="1.5" font-family="ui-monospace, monospace">CATALOGUED BIOLUMINESCENT SPECIMENS</text>
  ${badges || '<text x="56" y="358" fill="#64748b" font-size="11" font-family="ui-sans-serif, system-ui">No specimens logged on this drift — blink to ping echo-sonar!</text>'}
  <text x="48" y="392" fill="#475569" font-size="10" font-family="ui-monospace, monospace">
    Generated locally on-device from Presage SmartSpectra breathing &amp; pulse signals. For interactive entertainment only — not medical data.
  </text>
</svg>`;
  }
}

module.exports = {
  PelagicEngine,
  SPECIES_CATALOG,
  ZONES,
};
