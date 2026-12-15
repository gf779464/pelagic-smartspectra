'use strict';

/**
 * CanvasRenderer — High-craft 60 FPS deep-sea bioluminescent renderer for PELAGIC.
 */

const { ZONES } = require('../game/pelagicEngine');

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

class CanvasRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  render(engine, bioState, signalEngine) {
    const ctx = this.ctx;
    const W = engine.width;
    const H = engine.height;
    const zone = engine.getCurrentZone();
    const prog = clamp(engine.worldX / engine.expeditionLength, 0, 1);

    ctx.save();

    // 1. Deep-sea volumetric gradient
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, zone.topColor);
    bg.addColorStop(1, zone.bottomColor);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // 2. Fading twilight caustic rays (visible in Zone 0, fade out in Hadal zone)
    const rayAlpha = clamp(0.14 * (1 - prog * 1.45), 0, 0.14);
    if (rayAlpha > 0.005) {
      ctx.save();
      for (let i = 0; i < 6; i++) {
        const rx = ((i * 230 - engine.worldX * 0.12) % (W + 300) + (W + 300)) % (W + 300) - 150;
        const grad = ctx.createLinearGradient(rx, 0, rx + 90, H * 0.85);
        grad.addColorStop(0, `rgba(94, 242, 255, ${rayAlpha})`);
        grad.addColorStop(1, 'rgba(94, 242, 255, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(rx, 0);
        ctx.lineTo(rx + 68, 0);
        ctx.lineTo(rx + 175, H * 0.85);
        ctx.lineTo(rx + 55, H * 0.85);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // 3. Distant parallax abyssal ridge silhouette
    this._drawParallaxRidge(ctx, engine, W, H, zone);

    // 4. Hydrothermal vent plumes
    this._drawVents(ctx, engine, H);

    // 5. Bioluminescent plankton field
    const stealthBoost = bioState.cardio.stealthActive ? 1.35 : 0.7;
    for (const p of engine.plankton) {
      ctx.fillStyle = `hsla(${p.hue}, 92%, 74%, ${clamp(p.alpha * stealthBoost, 0.08, 0.85)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6. Cavern ceiling & seabed + Echo-Sonar illuminated cyan rim
    this._drawCavern(ctx, engine, W, H, zone);

    // 7. Sanctuary finish arch near end of expedition
    const archScreenX = engine.expeditionLength - engine.worldX + engine.sub.xScreen;
    if (archScreenX > -120 && archScreenX < W + 160) {
      this._drawSanctuaryArch(ctx, archScreenX, H, engine.elapsedSec);
    }

    // 8. Acoustic sentinels
    this._drawSentinels(ctx, engine, W);

    // 9. Bioluminescent specimens
    this._drawSpecimens(ctx, engine, W, bioState);

    // 10. Expanding Echo-Sonar waves (from Blink)
    for (const w of engine.sonarWaves) {
      ctx.save();
      ctx.strokeStyle = `rgba(94, 242, 255, ${w.alpha * 0.85})`;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(w.x, w.y, w.radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(167, 255, 235, ${w.alpha * 0.25})`;
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(w.x, w.y, Math.max(2, w.radius - 6), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 11. Acoustic hull pulse rings (from Cardio)
    for (const r of engine.acousticRings) {
      ctx.save();
      ctx.strokeStyle = r.stealth
        ? `rgba(45, 212, 191, ${r.alpha})`
        : `rgba(251, 113, 133, ${r.alpha})`;
      ctx.lineWidth = r.stealth ? 1.4 : 2.4;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 12. Bubbles & specimen capture sparks
    for (const b of engine.bubbles) {
      ctx.strokeStyle = b.warm
        ? `rgba(251, 191, 36, ${b.alpha})`
        : `rgba(186, 230, 253, ${b.alpha})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const s of engine.sparks) {
      ctx.fillStyle = s.color;
      ctx.globalAlpha = clamp(s.alpha, 0, 1);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 13. Bathyscaphe (DSV PELAGIC-1) + Scanner Beam + Comms Hover Shield
    this._drawBathyscaphe(ctx, engine, bioState);

    // 14. On-canvas Depth & Zone Progress Bar + Calibration / Comms banners
    this._drawCanvasOverlays(ctx, engine, bioState, signalEngine, W, H, zone, prog);

    ctx.restore();
  }

  _drawParallaxRidge(ctx, engine, W, H, zone) {
    ctx.save();
    ctx.fillStyle = zone.ridgeColor;
    ctx.globalAlpha = 0.48;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 28) {
      const wx = x + engine.worldX * 0.25;
      const y = H * 0.72 + Math.sin(wx * 0.004) * 42 + Math.cos(wx * 0.009) * 20;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawVents(ctx, engine, H) {
    for (const v of engine.vents) {
      const sx = v.x - engine.worldX;
      if (sx < -140 || sx > engine.width + 140) continue;

      const grad = ctx.createLinearGradient(sx, H, sx, H * 0.25);
      grad.addColorStop(0, 'rgba(245, 158, 11, 0.34)');
      grad.addColorStop(0.45, 'rgba(251, 146, 60, 0.12)');
      grad.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(sx - v.width * 0.5, H * 0.25, v.width, H * 0.75);

      // Chimney silhouette
      ctx.fillStyle = '#1c1917';
      ctx.beginPath();
      ctx.moveTo(sx - 28, H);
      ctx.lineTo(sx - 14, H - 54);
      ctx.lineTo(sx + 14, H - 54);
      ctx.lineTo(sx + 28, H);
      ctx.closePath();
      ctx.fill();

      // Magma glow at chimney mouth
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.ellipse(sx, H - 54, 12, 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawCavern(ctx, engine, W, H, zone) {
    const step = 20;
    const sonarBoost = engine.sonarWaves.reduce((acc, w) => Math.max(acc, w.alpha), 0);

    // Ceiling
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let x = 0; x <= W; x += step) {
      const { top } = engine.getCavernBounds(engine.worldX + x);
      ctx.lineTo(x, top);
    }
    ctx.lineTo(W, 0);
    ctx.closePath();
    ctx.fillStyle = '#030b17';
    ctx.fill();

    // Ceiling glowing sonar rim
    ctx.beginPath();
    for (let x = 0; x <= W; x += step) {
      const { top } = engine.getCavernBounds(engine.worldX + x);
      if (x === 0) ctx.moveTo(x, top);
      else ctx.lineTo(x, top);
    }
    ctx.strokeStyle = `rgba(56, 189, 248, ${0.22 + sonarBoost * 0.65})`;
    ctx.lineWidth = 1.5 + sonarBoost * 1.5;
    ctx.stroke();

    // Seabed
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += step) {
      const { bottom } = engine.getCavernBounds(engine.worldX + x);
      ctx.lineTo(x, bottom);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = '#020812';
    ctx.fill();

    // Seabed glowing sonar rim
    ctx.beginPath();
    for (let x = 0; x <= W; x += step) {
      const { bottom } = engine.getCavernBounds(engine.worldX + x);
      if (x === 0) ctx.moveTo(x, bottom);
      else ctx.lineTo(x, bottom);
    }
    ctx.strokeStyle = `rgba(45, 212, 191, ${0.22 + sonarBoost * 0.65})`;
    ctx.lineWidth = 1.5 + sonarBoost * 1.5;
    ctx.stroke();
  }

  _drawSanctuaryArch(ctx, sx, H, t) {
    ctx.save();
    const glow = 0.55 + Math.sin(t * 2.5) * 0.2;
    const grad = ctx.createRadialGradient(sx, H * 0.5, 20, sx, H * 0.5, 210);
    grad.addColorStop(0, `rgba(110, 231, 183, ${glow * 0.35})`);
    grad.addColorStop(1, 'rgba(110, 231, 183, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(sx, H * 0.5, 210, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = `rgba(110, 231, 183, ${glow})`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(sx, H * 0.5, 118, -Math.PI * 0.72, Math.PI * 0.72);
    ctx.stroke();

    ctx.fillStyle = '#a7f3d0';
    ctx.font = '600 12px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('HADAL SANCTUARY', sx, H * 0.5 - 132);
    ctx.restore();
  }

  _drawSentinels(ctx, engine, W) {
    for (const s of engine.sentinels) {
      const sx = s.x - engine.worldX;
      if (sx < -160 || sx > W + 160) continue;

      const alert = s.alert;
      ctx.save();
      ctx.translate(sx, s.y);

      // Hydrophone listening radius ring
      ctx.strokeStyle = alert > 0.25
        ? `rgba(251, 113, 133, ${0.22 + alert * 0.45})`
        : 'rgba(148, 163, 184, 0.14)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, s.radius * (0.78 + alert * 0.22), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Angler-drone silhouette
      ctx.fillStyle = alert > 0.3 ? '#3b1020' : '#0f2238';
      ctx.strokeStyle = alert > 0.3 ? '#fb7185' : '#64748b';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.ellipse(0, 0, 24, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Tail fin
      const wag = Math.sin(engine.elapsedSec * (3 + alert * 6) + s.phase) * 6;
      ctx.beginPath();
      ctx.moveTo(22, 0);
      ctx.lineTo(36, -10 + wag);
      ctx.lineTo(36, 10 + wag);
      ctx.closePath();
      ctx.fill();

      // Glowing lure lantern
      ctx.strokeStyle = alert > 0.3 ? '#fda4af' : '#94a3b8';
      ctx.beginPath();
      ctx.moveTo(-14, -10);
      ctx.quadraticCurveTo(-28, -28, -36, -12);
      ctx.stroke();

      ctx.fillStyle = alert > 0.3 ? '#fb7185' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(-36, -11, 4.5 + alert * 2.5, 0, Math.PI * 2);
      ctx.fill();

      // Label if alerted
      if (alert > 0.35) {
        ctx.fillStyle = '#fda4af';
        ctx.font = '700 10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('ACOUSTIC LOCK — SETTLE PULSE', 0, -28);
      }

      ctx.restore();
    }
  }

  _drawSpecimens(ctx, engine, W, bioState) {
    for (const sp of engine.specimens) {
      const sx = sp.x - engine.worldX;
      if (sx < -120 || sx > W + 120) continue;

      const vis = sp.catalogued
        ? 0.45
        : sp.zone === 0
          ? 0.95
          : clamp(0.18 + (sp.revealedTimer / 5.0) * 0.82, 0.18, 1);

      ctx.save();
      ctx.translate(sx, sp.y);
      ctx.globalAlpha = vis;

      // Soft bioluminescent aura
      const aura = ctx.createRadialGradient(0, 0, 4, 0, 0, 44);
      aura.addColorStop(0, sp.color + '66');
      aura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, 0, 44, 0, Math.PI * 2);
      ctx.fill();

      const t = engine.elapsedSec + sp.phaseOffset;

      // Procedural species art
      ctx.strokeStyle = sp.accent;
      ctx.fillStyle = sp.color;
      ctx.lineWidth = 2;

      if (sp.shape === 'shoal') {
        for (let i = 0; i < 6; i++) {
          const fx = Math.cos(i * 1.1 + t) * 18;
          const fy = Math.sin(i * 1.7 + t * 1.4) * 11;
          ctx.beginPath();
          ctx.ellipse(fx, fy, 7, 3, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (sp.shape === 'jelly') {
        ctx.beginPath();
        ctx.arc(0, -4, 15, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        for (let i = -2; i <= 2; i++) {
          ctx.beginPath();
          ctx.moveTo(i * 5, -2);
          ctx.quadraticCurveTo(i * 6 + Math.sin(t * 3 + i) * 5, 12, i * 4, 24);
          ctx.stroke();
        }
      } else if (sp.shape === 'nautilus') {
        ctx.beginPath();
        for (let a = 0; a < Math.PI * 4; a += 0.25) {
          const r = 2 + a * 1.5;
          const px = Math.cos(a) * r;
          const py = Math.sin(a) * r;
          if (a === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      } else if (sp.shape === 'octopus') {
        ctx.beginPath();
        ctx.arc(0, -6, 12, 0, Math.PI * 2);
        ctx.stroke();
        for (let i = -3; i <= 3; i++) {
          ctx.beginPath();
          ctx.moveTo(i * 3, 4);
          ctx.quadraticCurveTo(i * 7 + Math.cos(t * 2.5 + i) * 6, 16, i * 5, 25);
          ctx.stroke();
        }
      } else if (sp.shape === 'squid') {
        ctx.beginPath();
        ctx.moveTo(0, -18);
        ctx.lineTo(16, 10);
        ctx.quadraticCurveTo(0, 18, -16, 10);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        // Abyssal Sea Angel wings
        const flap = Math.sin(t * 3.6) * 8;
        ctx.beginPath();
        ctx.ellipse(0, 0, 6, 16, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(-14, flap * 0.4, 12, 6, -0.35, 0, Math.PI * 2);
        ctx.ellipse(14, flap * 0.4, 12, 6, 0.35, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Specimen reticle & label when revealed or scanning
      if (vis > 0.45) {
        ctx.fillStyle = sp.catalogued ? '#94a3b8' : '#e2e8f0';
        ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(sp.catalogued ? `✓ ${sp.name}` : sp.name, 0, -26);

        if (engine.sub.scanTargetId === sp.id && !sp.catalogued) {
          ctx.strokeStyle = '#67e8f9';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(0, 0, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * engine.sub.scanProgress);
          ctx.stroke();

          ctx.fillStyle = '#67e8f9';
          ctx.font = '700 10px ui-monospace, monospace';
          ctx.fillText(
            `SCANNING ${Math.round(engine.sub.scanProgress * 100)}% (SMILE / DOUBLE-BLINK)`,
            0,
            42
          );
        }
      }

      ctx.restore();
    }
  }

  _drawBathyscaphe(ctx, engine, bioState) {
    const sub = engine.sub;
    const stealth = bioState.cardio.stealthActive;

    // Draw photonic scanner cone if actively scanning a specimen
    if (sub.scanTargetId) {
      const target = engine.specimens.find((s) => s.id === sub.scanTargetId);
      if (target) {
        const tx = target.x - engine.worldX;
        const grad = ctx.createLinearGradient(sub.xScreen + 24, sub.y, tx, target.y);
        grad.addColorStop(0, 'rgba(103, 232, 249, 0.45)');
        grad.addColorStop(1, 'rgba(167, 243, 208, 0.08)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(sub.xScreen + 24, sub.y - 6);
        ctx.lineTo(tx, target.y - 26);
        ctx.lineTo(tx, target.y + 26);
        ctx.lineTo(sub.xScreen + 24, sub.y + 6);
        ctx.closePath();
        ctx.fill();
      }
    }

    ctx.save();
    ctx.translate(sub.xScreen, sub.y);
    ctx.rotate(sub.pitch);

    // Forward volumetric headlight beam
    const beam = ctx.createLinearGradient(26, 0, 260, 0);
    beam.addColorStop(0, stealth ? 'rgba(94, 242, 255, 0.24)' : 'rgba(251, 191, 36, 0.26)');
    beam.addColorStop(1, 'rgba(94, 242, 255, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(26, -7);
    ctx.lineTo(265, -72);
    ctx.lineTo(265, 72);
    ctx.lineTo(26, 7);
    ctx.closePath();
    ctx.fill();

    // Stern thruster blades
    const spin = Math.sin(engine.elapsedSec * 22) * 8;
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-36, -spin);
    ctx.lineTo(-36, spin);
    ctx.stroke();

    // Main bathyscaphe hull
    ctx.fillStyle = sub.hitFlash > 0.1 ? '#7f1d1d' : '#13263d';
    ctx.strokeStyle = stealth ? '#2dd4bf' : '#fb7185';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 32, 18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Dorsal ballast trim tank (visually rises/falls with your live breathing!)
    ctx.fillStyle = '#0b1829';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-14, -24, 24, 9, 4);
    ctx.fill();
    ctx.stroke();

    const fillW = Math.max(2, 20 * sub.ballastLevel);
    ctx.fillStyle = bioState.breathing.phase === 'inhale' ? '#67e8f9' : '#38bdf8';
    ctx.beginPath();
    ctx.roundRect(-12, -22, fillW, 5, 2);
    ctx.fill();

    // Acrylic bow observation dome
    const domeGrad = ctx.createRadialGradient(18, -3, 2, 16, 0, 14);
    domeGrad.addColorStop(0, '#e0f2fe');
    domeGrad.addColorStop(0.55, '#38bdf8');
    domeGrad.addColorStop(1, '#0369a1');
    ctx.fillStyle = domeGrad;
    ctx.beginPath();
    ctx.arc(16, 0, 10.5, -Math.PI * 0.55, Math.PI * 0.55);
    ctx.closePath();
    ctx.fill();

    // Heartbeat LED indicator on hull
    const ledGlow = clamp(0.4 + bioState.cardio.arterialNorm * 0.6, 0.25, 1);
    ctx.fillStyle = stealth
      ? `rgba(45, 212, 191, ${ledGlow})`
      : `rgba(251, 113, 133, ${ledGlow})`;
    ctx.beginPath();
    ctx.arc(-6, 2, 3.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Comms Hover Autopilot translucent shield (when talking detected)
    if (sub.commsPaused) {
      ctx.save();
      ctx.strokeStyle = 'rgba(103, 232, 249, 0.85)';
      ctx.fillStyle = 'rgba(14, 116, 144, 0.18)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(sub.xScreen, sub.y, 48, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#a5f3fc';
      ctx.font = '700 11px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('COMMS HOVER AUTOPILOT — VOICE DETECTED', sub.xScreen, sub.y - 58);
      ctx.restore();
    }
  }

  _drawCanvasOverlays(ctx, engine, bioState, signalEngine, W, H, zone, prog) {
    // Top subtle expedition telemetry ribbon inside canvas
    ctx.save();
    ctx.fillStyle = 'rgba(4, 12, 24, 0.65)';
    ctx.beginPath();
    ctx.roundRect(14, 12, W - 28, 34, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 12px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'left';
    const depthM = engine.getCurrentDepthM();
    ctx.fillText(
      `ZONE: ${zone.name.toUpperCase()}  |  DEPTH: ${depthM}m  |  SPECIMENS: ${engine.stats.specimensCatalogued}/${engine.specimens.length}`,
      26,
      33
    );

    // Acoustic status pill on right
    const cardio = bioState.cardio;
    const acousticText = !cardio.stable
      ? 'CARDIO LOCKING (GRACE STEALTH)'
      : cardio.stealthActive
        ? 'SILENT RUNNING ✓'
        : `ACOUSTIC FLARE (+${Math.round(cardio.deltaBpm)} BPM)`;
    ctx.textAlign = 'right';
    ctx.fillStyle = !cardio.stable
      ? '#94a3b8'
      : cardio.stealthActive
        ? '#5eead4'
        : '#fda4af';
    ctx.fillText(acousticText, W - 26, 33);

    // Expedition progress hairline
    ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
    ctx.fillRect(24, 42, W - 48, 3);
    ctx.fillStyle = zone.accent;
    ctx.fillRect(24, 42, (W - 48) * prog, 3);

    // Calibration overlay banner
    if (engine.phase === 'calibrating') {
      const pct = Math.round(signalEngine.calibration.progress * 100);
      ctx.fillStyle = 'rgba(3, 10, 22, 0.78)';
      ctx.beginPath();
      ctx.roundRect(W * 0.5 - 240, H * 0.5 - 110, 480, 124, 14);
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#67e8f9';
      ctx.font = '700 14px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`PRE-DIVE PERSONAL BASELINE CALIBRATION (${pct}%)`, W * 0.5, H * 0.5 - 78);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '400 13px ui-sans-serif, system-ui';
      ctx.fillText(
        'Take 2 calm breaths facing the camera. Acoustic stealth adapts to YOUR pulse.',
        W * 0.5,
        H * 0.5 - 50
      );

      // Progress bar
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.roundRect(W * 0.5 - 190, H * 0.5 - 26, 380, 10, 5);
      ctx.fill();
      ctx.fillStyle = '#2dd4bf';
      ctx.beginPath();
      ctx.roundRect(W * 0.5 - 190, H * 0.5 - 26, 380 * signalEngine.calibration.progress, 10, 5);
      ctx.fill();
    }

    // Bottom subtle live mini-oscilloscope (Breathing + Arterial Waveforms)
    this._drawMiniWave(ctx, signalEngine.history.breathing, 16, H - 56, 210, 42, '#38bdf8', 'BREATH TRACE');
    this._drawMiniWave(ctx, signalEngine.history.arterial, 238, H - 56, 210, 42, '#fb7185', 'ARTERIAL WAVE');

    ctx.restore();
  }

  _drawMiniWave(ctx, pts, x, y, w, h, color, label) {
    ctx.save();
    ctx.fillStyle = 'rgba(4, 12, 24, 0.72)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 9px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(label, x + 8, y + 12);

    if (pts && pts.length > 2) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const px = x + 6 + (i / (n - 1)) * (w - 12);
        const py = y + h * 0.62 - clamp(pts[i].v, -1, 1) * (h * 0.34);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

module.exports = { CanvasRenderer };
