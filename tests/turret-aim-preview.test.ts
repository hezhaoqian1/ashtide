import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import {
  TURRET_AIM_PREVIEW_PULSE_HZ,
  TURRET_VISUALS_ASPHALT_HEX,
  drawBurnZone,
  drawDeliveryProjectile,
  drawTurretAimPreview,
  resolveBurnZoneVisualTone,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';

const ASPHALT_HEX = TURRET_VISUALS_ASPHALT_HEX; // 0x25282f
const CENTERLINE_HEX = 0x685434;
const BULWARK_2X_OFF_HEX = 0x33485a;
const BULWARK_2X_ON_HEX = 0x416674;
const UNBACKED_AUDIT_SURFACES = [
  { label: '#25282f', hex: ASPHALT_HEX },
  { label: '#685434', hex: CENTERLINE_HEX },
  { label: '#33485a', hex: BULWARK_2X_OFF_HEX },
  { label: '#416674', hex: BULWARK_2X_ON_HEX },
] as const;

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & Relative Luminance Helpers
// ---------------------------------------------------------------------------

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function blendedLuminance(fgHex: number, alpha: number, bgHex = ASPHALT_HEX): number {
  return relativeLuminance(blendOverBg(fgHex, alpha, bgHex));
}

function blendedContrastRatio(fgHex: number, alpha: number, bgHex = ASPHALT_HEX): number {
  return wcagContrastRatio(blendOverBg(fgHex, alpha, bgHex), bgHex);
}

function blendedContrastRatioFloat(fgHex: number, alpha: number, bgHex = ASPHALT_HEX): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = ((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a);
  const fg = ((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a);
  const fb = (fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a);
  const lFg =
    0.2126 * srgbChannelToLinear(fr) +
    0.7152 * srgbChannelToLinear(fg) +
    0.0722 * srgbChannelToLinear(fb);
  const lBg = relativeLuminance(bgHex);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy
// ---------------------------------------------------------------------------

interface RecordedTriangle {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class RecordingGraphics implements GraphicsLike {
  readonly triangles: RecordedTriangle[] = [];
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  private currentFillColor = 0xffffff;
  private currentFillAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.currentFillColor = color;
    this.currentFillAlpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }

  lineStyle(_lineWidth: number, _color: number, _alpha = 1): this {
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      color: this.currentFillColor,
      alpha: this.currentFillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(_x: number, _y: number): this {
    return this;
  }

  lineTo(_x: number, _y: number): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  arc(): this {
    this.forbiddenCalls.push('arc');
    return this;
  }

  fillCircle(): this {
    this.forbiddenCalls.push('fillCircle');
    return this;
  }

  strokeCircle(): this {
    this.forbiddenCalls.push('strokeCircle');
    return this;
  }

  fillRoundedRect(): this {
    this.forbiddenCalls.push('fillRoundedRect');
    return this;
  }

  strokeRoundedRect(): this {
    this.forbiddenCalls.push('strokeRoundedRect');
    return this;
  }

  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }

  assertAllFinite(): void {
    for (const t of this.triangles) {
      for (const v of [t.color, t.alpha, t.x0, t.y0, t.x1, t.y1, t.x2, t.y2]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  }

  bounds(): { minX: number; maxX: number; minY: number; maxY: number; width: number; height: number } {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const t of this.triangles) {
      for (const x of [t.x0, t.x1, t.x2]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      for (const y of [t.y0, t.y1, t.y2]) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    return {
      minX,
      maxX,
      minY,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }

  luminanceStats(bgHex = ASPHALT_HEX): { min: number; mean: number; max: number } {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    let sum = 0;
    for (const t of this.triangles) {
      const lum = blendedLuminance(t.color, t.alpha, bgHex);
      if (lum < min) min = lum;
      if (lum > max) max = lum;
      sum += lum;
    }
    return {
      min,
      mean: this.triangles.length > 0 ? sum / this.triangles.length : 0,
      max,
    };
  }
}

function makeInput(
  delivery: TurretDelivery,
  overrides: Partial<TurretAimPreviewInput> = {},
): TurretAimPreviewInput {
  const def =
    delivery === 'delayed_mortar'
      ? TURRET_BY_ID.cinderlob
      : delivery === 'breach_scatter'
        ? TURRET_BY_ID.mawbore
        : delivery === 'returning_blade'
          ? TURRET_BY_ID.tidereel
          : delivery === 'escalating_lance'
            ? TURRET_BY_ID.ashlance
            : delivery === 'pierce_slug'
              ? TURRET_BY_ID.ridgebreaker
              : TURRET_BY_ID.ashrain;

  const turretX = overrides.turretX ?? 270;
  const turretY = overrides.turretY ?? 820;
  const aimX = overrides.aimX ?? 270;
  const aimY = overrides.aimY ?? 420;
  const dx = aimX - turretX;
  const dy = aimY - turretY;
  const defaultAngle = Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : -Math.PI * 0.5;

  return {
    delivery,
    turretX,
    turretY,
    aimX,
    aimY,
    aimAngle: overrides.aimAngle ?? defaultAngle,
    roadLeft: 50,
    roadRight: 490,
    topEngageY: 74,
    defenseLineY: 820,
    heatRatio: 0.25,
    heatSpreadRad: (def.stats.heatSpreadDeg * Math.PI) / 360,
    range: def.stats.range,
    optimalRangeMax: def.stats.optimalRangeMax,
    blastRadius: def.stats.blastRadius,
    inRedline: false,
    overheated: false,
    flashVisible: true,
    flashIntensity: 1.0,
    timeMs: 250,
    ...overrides,
  };
}

describe('Turret Aim Preview & Reticle Feel Renderer', () => {
  it('contains zero forbidden earcut/circle/fillPath/strokePath calls or per-call allocations in source', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretAimPreview.ts'), 'utf8');
    const forbidden =
      /\.\s*(arc|fillCircle|strokeCircle|fillRoundedRect|strokeRoundedRect|fillPath|strokePath)\s*\(/g;
    expect(src.match(forbidden)).toBeNull();

    // Verify drawTurretAimPreview and internal render helpers allocate zero per-call arrays/objects
    const fnStart = src.indexOf('function drawDelayedMortarPreview');
    expect(fnStart).toBeGreaterThan(0);
    const hotPathSrc = src.slice(fnStart);
    expect(hotPathSrc.match(/new\s+[A-Z]/g)).toBeNull();
    expect(hotPathSrc.match(/=>/g)).toBeNull();
  });

  it('satisfies WCAG 1.4.11 (>= 3.0:1 over #25282f) and strict [B]-monotonicity (0% <= 50% <= 100%) for every drawn primitive across all 6 deliveries & states', () => {
    const stateMatrix = [
      { heatRatio: 0.1, inRedline: false, overheated: false },
      { heatRatio: 0.55, inRedline: false, overheated: false },
      { heatRatio: 0.8, inRedline: true, overheated: false },
      { heatRatio: 1.0, inRedline: false, overheated: true },
    ] as const;

    for (const delivery of TURRET_DELIVERIES) {
      for (const state of stateMatrix) {
        for (const timeMs of [0, 180, 360, 720]) {
          const g0 = new RecordingGraphics();
          const g50 = new RecordingGraphics();
          const g100 = new RecordingGraphics();

          drawTurretAimPreview(
            g0,
            makeInput(delivery, { ...state, flashVisible: false, flashIntensity: 0, timeMs }),
          );
          drawTurretAimPreview(
            g50,
            makeInput(delivery, { ...state, flashVisible: true, flashIntensity: 0.5, timeMs }),
          );
          drawTurretAimPreview(
            g100,
            makeInput(delivery, { ...state, flashVisible: true, flashIntensity: 1.0, timeMs }),
          );

          for (const g of [g0, g50, g100]) {
            expect(g.forbiddenCalls).toEqual([]);
            expect(g.strokePathCalls).toBe(0);
            expect(g.triangles.length).toBeGreaterThanOrEqual(4);
            g.assertAllFinite();

            // Every single drawn fillStyle & triangle MUST satisfy WCAG 1.4.11 (>= 3.05:1 float & 8-bit)
            // over asphalt #25282f, highway centerline #685434, 2x Bulwark OFF #33485a, and 2x Bulwark ON #416674.
            for (const surf of UNBACKED_AUDIT_SURFACES) {
              for (const fs of g.fillStyles) {
                expect(
                  blendedContrastRatioFloat(fs.color, fs.alpha, surf.hex),
                  `${delivery} fillStyle 0x${fs.color.toString(16)}@${fs.alpha} over ${surf.label} (float)`,
                ).toBeGreaterThanOrEqual(3.05);
                expect(
                  blendedContrastRatio(fs.color, fs.alpha, surf.hex),
                  `${delivery} fillStyle 0x${fs.color.toString(16)}@${fs.alpha} over ${surf.label} (8-bit)`,
                ).toBeGreaterThanOrEqual(3.05);
              }
              for (const tri of g.triangles) {
                expect(
                  blendedContrastRatioFloat(tri.color, tri.alpha, surf.hex),
                  `${delivery} tri 0x${tri.color.toString(16)}@${tri.alpha} over ${surf.label} (float)`,
                ).toBeGreaterThanOrEqual(3.05);
                expect(
                  blendedContrastRatio(tri.color, tri.alpha, surf.hex),
                  `${delivery} tri 0x${tri.color.toString(16)}@${tri.alpha} over ${surf.label} (8-bit)`,
                ).toBeGreaterThanOrEqual(3.05);
              }
            }
          }

          // Strict [B]-monotonicity: lum(0%) <= lum(50%) <= lum(100%)
          const s0 = g0.luminanceStats(ASPHALT_HEX);
          const s50 = g50.luminanceStats(ASPHALT_HEX);
          const s100 = g100.luminanceStats(ASPHALT_HEX);
          expect(s0.min).toBeLessThanOrEqual(s50.min + 1e-6);
          expect(s50.min).toBeLessThanOrEqual(s100.min + 1e-6);
          expect(s0.mean).toBeLessThanOrEqual(s50.mean + 1e-6);
          expect(s50.mean).toBeLessThanOrEqual(s100.mean + 1e-6);
          expect(s0.max).toBeLessThanOrEqual(s50.max + 1e-6);
          expect(s50.max).toBeLessThanOrEqual(s100.max + 1e-6);
        }
      }
    }
  });

  it('satisfies WCAG 1.4.11 (>= 3.05:1 float & 8-bit) over #685434, #33485a, and #416674 for all unbacked steady projectile wakes, mortar reticles & burn-zone rim/flecks', () => {
    const wakeCases = [
      {
        label: 'escalating_lance (piercedCount=0)',
        proj: { x: 270, y: 420, vx: 0, vy: -960, radius: 5, delivery: 'escalating_lance' as const, piercedCount: 0 },
      },
      {
        label: 'escalating_lance (piercedCount=2)',
        proj: { x: 270, y: 420, vx: 0, vy: -960, radius: 5, delivery: 'escalating_lance' as const, piercedCount: 2 },
      },
      {
        label: 'escalating_lance (piercedCount=5)',
        proj: { x: 270, y: 420, vx: 0, vy: -960, radius: 5, delivery: 'escalating_lance' as const, piercedCount: 5 },
      },
      {
        label: 'returning_blade (outbound)',
        proj: { x: 270, y: 420, vx: 0, vy: -420, radius: 10, delivery: 'returning_blade' as const, bladePhase: 'outbound' as const },
      },
      {
        label: 'returning_blade (hover)',
        proj: { x: 270, y: 420, vx: 0, vy: 0, radius: 10, delivery: 'returning_blade' as const, bladePhase: 'hover' as const },
      },
      {
        label: 'returning_blade (return)',
        proj: { x: 270, y: 420, vx: 0, vy: 420, radius: 10, delivery: 'returning_blade' as const, bladePhase: 'return' as const },
      },
      {
        label: 'breach_scatter (buckshot wake)',
        proj: { x: 270, y: 420, vx: 0, vy: -760, radius: 5, delivery: 'breach_scatter' as const },
      },
      {
        label: 'rapid_stream (normal)',
        proj: { x: 270, y: 420, vx: 0, vy: -880, radius: 4, delivery: 'rapid_stream' as const, inRedline: false },
      },
      {
        label: 'rapid_stream (redline)',
        proj: { x: 270, y: 420, vx: 0, vy: -880, radius: 4, delivery: 'rapid_stream' as const, inRedline: true },
      },
      {
        label: 'pierce_slug (molten wake)',
        proj: { x: 270, y: 420, vx: 0, vy: -920, radius: 6, delivery: 'pierce_slug' as const },
      },
      {
        label: 'delayed_mortar (reticles)',
        proj: {
          x: 270,
          y: 420,
          vx: 0,
          vy: -300,
          radius: 7,
          delivery: 'delayed_mortar' as const,
          targetX: 270,
          targetY: 340,
          blastRadius: 68,
          fuseProgress: 0.4,
        },
      },
    ] as const;

    // Documented opaque dark-backing / structural-outline / metallic-chassis hexes from src/render/turretVisuals.ts
    const STRUCTURAL_PROJECTILE_HEXES = new Set<number>([
      0x11151d,
      0x181c24,
      0x5d6775,
      0x7e8896,
      0x9aa4b2,
      0xb7a87a,
    ]);
    const ZERO_BACKING_DELIVERIES = new Set<TurretDelivery>([
      'rapid_stream',
      'breach_scatter',
      'escalating_lance',
    ]);

    for (const c of wakeCases) {
      const g = new RecordingGraphics();
      drawDeliveryProjectile(g, c.proj, false, 0, 250);
      expect(g.forbiddenCalls).toEqual([]);
      expect(g.strokePathCalls).toBe(0);
      expect(g.triangles.length).toBeGreaterThan(0);

      let checkedLuminousTris = 0;
      for (const tri of g.triangles) {
        if (STRUCTURAL_PROJECTILE_HEXES.has(tri.color)) {
          if (tri.color !== 0x11151d) {
            expect(tri.alpha).toBe(1);
          }
          continue;
        }
        checkedLuminousTris += 1;
        for (const surf of UNBACKED_AUDIT_SURFACES) {
          expect(
            blendedContrastRatioFloat(tri.color, tri.alpha, surf.hex),
            `${c.label} tri 0x${tri.color.toString(16)}@${tri.alpha} over ${surf.label} (float)`,
          ).toBeGreaterThanOrEqual(3.05);
          expect(
            blendedContrastRatio(tri.color, tri.alpha, surf.hex),
            `${c.label} tri 0x${tri.color.toString(16)}@${tri.alpha} over ${surf.label} (8-bit)`,
          ).toBeGreaterThanOrEqual(3.05);
        }
      }
      expect(checkedLuminousTris).toBeGreaterThan(0);
      if (ZERO_BACKING_DELIVERIES.has(c.proj.delivery)) {
        expect(checkedLuminousTris).toBe(g.triangles.length);
      }
    }

    // drawBurnZone actual rendered fillStyles & triangles (veins, outer/inner rims, orbiting sparks, rising flecks)
    const BURN_DARK_CHAR_HEXES = new Set<number>([0x141316, 0x221714]);
    for (const sampleTimeMs of [0, 320, 740, 1280]) {
      const burnTone = resolveBurnZoneVisualTone(100, 156, false, 0, sampleTimeMs);
      const gBurn = new RecordingGraphics();
      drawBurnZone(
        gBurn,
        { x: 270, y: 380, radius: 70, remainingTicks: 100, maxTicks: 156 },
        false,
        0,
        sampleTimeMs,
      );
      expect(gBurn.forbiddenCalls).toEqual([]);
      expect(gBurn.strokePathCalls).toBe(0);
      const luminousBurnStyles = gBurn.fillStyles.filter(
        (fs) =>
          !BURN_DARK_CHAR_HEXES.has(fs.color) &&
          !(fs.color === burnTone.rimColor && fs.alpha <= 0.14 + 1e-6),
      );
      expect(luminousBurnStyles.length).toBeGreaterThanOrEqual(21);
      for (const surf of UNBACKED_AUDIT_SURFACES) {
        expect(blendedContrastRatioFloat(burnTone.rimColor, burnTone.rimAlpha, surf.hex)).toBeGreaterThanOrEqual(3.05);
        expect(blendedContrastRatio(burnTone.rimColor, burnTone.rimAlpha, surf.hex)).toBeGreaterThanOrEqual(3.05);
        expect(blendedContrastRatioFloat(burnTone.fleckColor, burnTone.fleckAlpha, surf.hex)).toBeGreaterThanOrEqual(3.05);
        expect(blendedContrastRatio(burnTone.fleckColor, burnTone.fleckAlpha, surf.hex)).toBeGreaterThanOrEqual(3.05);
        for (const fs of luminousBurnStyles) {
          expect(
            blendedContrastRatioFloat(fs.color, fs.alpha, surf.hex),
            `burnZone t=${sampleTimeMs} fillStyle 0x${fs.color.toString(16)}@${fs.alpha.toFixed(4)} over ${surf.label} (float)`,
          ).toBeGreaterThanOrEqual(3.05);
          expect(
            blendedContrastRatio(fs.color, fs.alpha, surf.hex),
            `burnZone t=${sampleTimeMs} fillStyle 0x${fs.color.toString(16)}@${fs.alpha.toFixed(4)} over ${surf.label} (8-bit)`,
          ).toBeGreaterThanOrEqual(3.05);
        }
      }
    }
  });

  it('enforces pulse frequency <= 1.6 Hz and stays completely steady when flashVisible === false', () => {
    expect(TURRET_AIM_PREVIEW_PULSE_HZ).toBeGreaterThan(0);
    expect(TURRET_AIM_PREVIEW_PULSE_HZ).toBeLessThanOrEqual(1.6);

    for (const delivery of TURRET_DELIVERIES) {
      const gA = new RecordingGraphics();
      const gB = new RecordingGraphics();
      const gC = new RecordingGraphics();
      drawTurretAimPreview(gA, makeInput(delivery, { flashVisible: false, flashIntensity: 1.0, timeMs: 0 }));
      drawTurretAimPreview(gB, makeInput(delivery, { flashVisible: false, flashIntensity: 1.0, timeMs: 250 }));
      drawTurretAimPreview(gC, makeInput(delivery, { flashVisible: false, flashIntensity: 1.0, timeMs: 710 }));
      expect(gB.triangles).toEqual(gA.triangles);
      expect(gC.triangles).toEqual(gA.triangles);
    }
  });

  it('1. delayed_mortar (cinderlob): clamps landing preview to road + [topEngageY, defenseLineY - 12] + range and renders exact blastRadius dashed ring + drop cross', () => {
    const blastRadius = 70;
    const gCentered = new RecordingGraphics();
    drawTurretAimPreview(
      gCentered,
      makeInput('delayed_mortar', {
        aimX: 260,
        aimY: 360,
        blastRadius,
      }),
    );
    const bCentered = gCentered.bounds();
    expect(bCentered.minX).toBeCloseTo(260 - blastRadius - 4, 0);
    expect(bCentered.maxX).toBeCloseTo(260 + blastRadius + 4, 0);
    expect(bCentered.minY).toBeCloseTo(360 - blastRadius - 4, 0);

    // Clamping outside roadLeft, above topEngageY, and below defenseLineY - 24
    const gClampedTopLeft = new RecordingGraphics();
    drawTurretAimPreview(
      gClampedTopLeft,
      makeInput('delayed_mortar', {
        roadLeft: 50,
        roadRight: 490,
        topEngageY: 74,
        defenseLineY: 820,
        range: 920,
        aimX: -120,
        aimY: 10,
        blastRadius,
      }),
    );
    const bTL = gClampedTopLeft.bounds();
    // Center clamped to x=50, y=74; blast ring & ticks clipped cleanly inside [50, 490] x [74, 816]
    expect(bTL.minX).toBeGreaterThanOrEqual(50);
    expect(bTL.minX).toBeCloseTo(50, 0);
    expect(bTL.minY).toBeGreaterThanOrEqual(74);
    expect(bTL.minY).toBeCloseTo(74, 0);
    expect(bTL.maxX).toBeGreaterThanOrEqual(50 + blastRadius - 1);
    expect(bTL.maxX).toBeLessThanOrEqual(490);
    expect(bTL.maxY).toBeGreaterThanOrEqual(74 + blastRadius - 1);
    expect(bTL.maxY).toBeLessThanOrEqual(820 - 4);

    const gClampedBottom = new RecordingGraphics();
    drawTurretAimPreview(
      gClampedBottom,
      makeInput('delayed_mortar', {
        aimX: 600,
        aimY: 910,
        roadLeft: 50,
        roadRight: 490,
        topEngageY: 74,
        defenseLineY: 820,
        blastRadius,
      }),
    );
    const bBot = gClampedBottom.bounds();
    // Center clamped to x=490, y=808 (matching sim/engine.ts MORTAR_DEFENSE_LINE_MARGIN=12),
    // with blast ring, cardinal ticks & incoming arc tick clipped strictly inside [50, 490] x [74, 820 - 4]
    expect(bBot.minX).toBeGreaterThanOrEqual(50);
    expect(bBot.minX).toBeLessThanOrEqual(490 - blastRadius - 4);
    expect(bBot.minY).toBeLessThanOrEqual(808 - blastRadius + 2);
    expect(bBot.minY).toBeGreaterThanOrEqual(74);
    expect(bBot.maxX).toBeLessThanOrEqual(490);
    expect(bBot.maxX).toBeCloseTo(490, 0);
    expect(bBot.maxY).toBeLessThanOrEqual(820 - 4);
    // Drop center diamond remains anchored at exact landY = 808
    const botDiamondTris = gClampedBottom.triangles.filter((t) => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      return Math.hypot(cx - 490, cy - 808) <= 3.5;
    });
    expect(botDiamondTris.length).toBeGreaterThanOrEqual(1);

    // Clamping beyond turret range
    const gClampedRange = new RecordingGraphics();
    drawTurretAimPreview(
      gClampedRange,
      makeInput('delayed_mortar', {
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 100,
        range: 300,
        blastRadius: 50,
      }),
    );
    // Clamped center is at y = 820 - 300 = 520 -> top edge = 520 - 50 - 4 = 466
    expect(gClampedRange.bounds().minY).toBeCloseTo(466, 0);
  });

  it('2. breach_scatter (mawbore): draws twin spread-cone ticks + dashed optimalRangeMax (270) sweet-spot arc centered on turret within aim cone', () => {
    const optimalRangeMax = 270;
    const g = new RecordingGraphics();
    drawTurretAimPreview(
      g,
      makeInput('breach_scatter', {
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 500,
        aimAngle: -Math.PI * 0.5,
        optimalRangeMax,
        range: 760,
        heatRatio: 0,
      }),
    );
    expect(g.forbiddenCalls).toEqual([]);

    // Verify arc triangles sit cleanly at radial distance ~optimalRangeMax (270) from (270, 820)
    let sweetSpotArcVertices = 0;
    for (const tri of g.triangles) {
      const r0 = Math.hypot(tri.x0 - 270, tri.y0 - 820);
      const r1 = Math.hypot(tri.x1 - 270, tri.y1 - 820);
      const r2 = Math.hypot(tri.x2 - 270, tri.y2 - 820);
      const avgR = (r0 + r1 + r2) / 3;
      if (Math.abs(avgR - optimalRangeMax) <= 3.0) {
        sweetSpotArcVertices += 1;
      }
    }
    expect(sweetSpotArcVertices).toBeGreaterThanOrEqual(10);

    // Higher heat widens spread cone slightly
    const gHot = new RecordingGraphics();
    drawTurretAimPreview(
      gHot,
      makeInput('breach_scatter', {
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 500,
        aimAngle: -Math.PI * 0.5,
        optimalRangeMax,
        range: 760,
        heatRatio: 1.0,
      }),
    );
    expect(gHot.bounds().width).toBeGreaterThan(g.bounds().width + 4);
  });

  it('3. returning_blade (tidereel): draws clamped apex diamond bracket + curved 134% return flank indicator', () => {
    // Aiming right of center curves flank oppositely to aiming left of center
    const gRight = new RecordingGraphics();
    drawTurretAimPreview(
      gRight,
      makeInput('returning_blade', {
        turretX: 270,
        turretY: 820,
        aimX: 340,
        aimY: 260,
        blastRadius: 26,
      }),
    );
    const bRight = gRight.bounds();
    // Apex clamped at (340, 260) with 15px diamond bracket -> minY ~ 245, spans down toward turret
    expect(bRight.minY).toBeLessThan(250);
    expect(bRight.maxY).toBeGreaterThan(700);

    // Aiming past defenseLineY - 24 clamps apex Y cleanly to defenseLineY - 24
    const gClamped = new RecordingGraphics();
    drawTurretAimPreview(
      gClamped,
      makeInput('returning_blade', {
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 815,
        defenseLineY: 820,
        blastRadius: 26,
      }),
    );
    // Clamped apex y = 796, diamond top at ~781
    expect(gClamped.bounds().minY).toBeLessThanOrEqual(785);
    expect(gClamped.triangles.length).toBeGreaterThanOrEqual(20);
  });

  it('4. escalating_lance (ashlance): draws long segmented piercing rail ticks along aim axis and glows hotter gold in Redline', () => {
    const gNormal = new RecordingGraphics();
    const gRedline = new RecordingGraphics();

    drawTurretAimPreview(
      gNormal,
      makeInput('escalating_lance', {
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 300,
        inRedline: false,
      }),
    );
    drawTurretAimPreview(
      gRedline,
      makeInput('escalating_lance', {
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 300,
        inRedline: true,
      }),
    );

    // Long piercing rail spans nearly the entire engage lane vertically while staying sleek laterally
    const bNormal = gNormal.bounds();
    expect(bNormal.height).toBeGreaterThan(600);
    expect(bNormal.width).toBeLessThan(40);

    // Redline shifts hue to hotter gold (higher red channel & higher luminance)
    const redChannel = (hex: number): number => (hex >>> 16) & 0xff;
    const maxRedNormal = Math.max(...gNormal.triangles.map((t) => redChannel(t.color)));
    const maxRedRedline = Math.max(...gRedline.triangles.map((t) => redChannel(t.color)));
    expect(maxRedRedline).toBeGreaterThan(maxRedNormal);
    expect(gRedline.luminanceStats().mean).toBeGreaterThan(gNormal.luminanceStats().mean);

    // Trifurcate spreadRad fans twin flanking guide rails while leaving spreadRad=0 identical
    const gSpread = new RecordingGraphics();
    drawTurretAimPreview(
      gSpread,
      makeInput('escalating_lance', {
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 300,
        spreadRad: (15 * Math.PI) / 360,
      }),
    );
    expect(gSpread.forbiddenCalls).toEqual([]);
    expect(gSpread.bounds().width).toBeGreaterThan(bNormal.width + 60);
  });

  it('5. pierce_slug (ridgebreaker): draws heavy railgun twin bracket reticle + crisp forward knockback chevron tick', () => {
    const g = new RecordingGraphics();
    drawTurretAimPreview(
      g,
      makeInput('pierce_slug', {
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 420,
        aimAngle: -Math.PI * 0.5,
      }),
    );

    const b = g.bounds();
    // Twin brackets span laterally around cursor (270 +/- 13px) and forward chevron extends ahead (y < 420 - 15)
    expect(b.minX).toBeLessThanOrEqual(270 - 12);
    expect(b.maxX).toBeGreaterThanOrEqual(270 + 12);
    expect(b.minY).toBeLessThanOrEqual(420 - 17);
    expect(g.triangles.length).toBeGreaterThanOrEqual(18);

    // Trifurcate spreadRad adds twin flanking fan guide ticks widening preview beyond base brackets
    const gSpread = new RecordingGraphics();
    drawTurretAimPreview(
      gSpread,
      makeInput('pierce_slug', {
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 420,
        aimAngle: -Math.PI * 0.5,
        spreadRad: (15 * Math.PI) / 360,
      }),
    );
    expect(gSpread.forbiddenCalls).toEqual([]);
    expect(gSpread.bounds().width).toBeGreaterThan(b.width + 60);
  });

  it('6. rapid_stream (ashrain): twin bloom bracket ticks open smoothly with heatRatio * heatSpreadRad', () => {
    const gCold = new RecordingGraphics();
    const gWarm = new RecordingGraphics();
    const gHot = new RecordingGraphics();
    const gZeroSpread = new RecordingGraphics();

    drawTurretAimPreview(
      gCold,
      makeInput('rapid_stream', {
        aimX: 270,
        aimY: 360,
        heatRatio: 0,
        heatSpreadRad: 0.08,
      }),
    );
    drawTurretAimPreview(
      gWarm,
      makeInput('rapid_stream', {
        aimX: 270,
        aimY: 360,
        heatRatio: 0.5,
        heatSpreadRad: 0.08,
      }),
    );
    drawTurretAimPreview(
      gHot,
      makeInput('rapid_stream', {
        aimX: 270,
        aimY: 360,
        heatRatio: 1.0,
        heatSpreadRad: 0.08,
      }),
    );
    drawTurretAimPreview(
      gZeroSpread,
      makeInput('rapid_stream', {
        aimX: 270,
        aimY: 360,
        heatRatio: 1.0,
        heatSpreadRad: 0,
      }),
    );

    const wCold = gCold.bounds().width;
    const wWarm = gWarm.bounds().width;
    const wHot = gHot.bounds().width;
    const wZero = gZeroSpread.bounds().width;

    expect(wWarm).toBeGreaterThan(wCold + 8);
    expect(wHot).toBeGreaterThan(wWarm + 8);
    expect(wZero).toBeCloseTo(wCold, 5);
  });

  it('sanitizes NaN/Infinity/degenerate inputs safely across all 6 deliveries without drawing non-finite coordinates', () => {
    for (const delivery of TURRET_DELIVERIES) {
      const g = new RecordingGraphics();
      drawTurretAimPreview(g, {
        delivery,
        turretX: Number.NaN,
        turretY: Number.POSITIVE_INFINITY,
        aimX: Number.NEGATIVE_INFINITY,
        aimY: Number.NaN,
        aimAngle: Number.NaN,
        roadLeft: Number.NaN,
        roadRight: Number.NEGATIVE_INFINITY,
        topEngageY: Number.NaN,
        defenseLineY: Number.POSITIVE_INFINITY,
        heatRatio: Number.NaN,
        heatSpreadRad: Number.POSITIVE_INFINITY,
        range: -50,
        optimalRangeMax: Number.NaN,
        blastRadius: 0,
        inRedline: false,
        overheated: false,
        flashVisible: true,
        flashIntensity: Number.NaN,
        timeMs: Number.NaN,
      });

      expect(g.forbiddenCalls).toEqual([]);
      expect(g.triangles.length).toBeGreaterThanOrEqual(4);
      g.assertAllFinite();
    }
  });
});
