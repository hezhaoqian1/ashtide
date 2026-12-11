import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import {
  ACID_SPIT_FLASH_BOLT_COLOR,
  ACID_SPIT_FLASH_CORE_COLOR,
  ACID_SPIT_NON_FLASH_BOLT_COLOR,
  ACID_SPIT_NON_FLASH_CORE_COLOR,
  ACID_SPIT_TRAVEL_MS,
  ENRAGE_IGNITION_FLASH_RING_COLOR,
  ENRAGE_IGNITION_FLASH_SPARK_COLOR,
  ENRAGE_IGNITION_LIFE_MS,
  ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
  ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR,
  HEAT_SPIT_FLASH_BOLT_COLOR,
  HEAT_SPIT_FLASH_CORE_COLOR,
  HEAT_SPIT_NON_FLASH_BOLT_COLOR,
  HEAT_SPIT_NON_FLASH_CORE_COLOR,
  HORDE_FX_ASPHALT_HEX,
  HordeSpecialFxController,
  SPLIT_POD_FLASH_FILAMENT_COLOR,
  SPLIT_POD_FLASH_RING_COLOR,
  SPLIT_POD_LIFE_MS,
  SPLIT_POD_NON_FLASH_FILAMENT_COLOR,
  SPLIT_POD_NON_FLASH_RING_COLOR,
  VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_FLASH_RING_COLOR,
  VOLATILE_DETONATE_LIFE_MS,
  VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
} from '../src/render/hordeSpecialFx.ts';
import { PALETTE } from '../src/render/palette.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';

type RgbTuple = readonly [number, number, number];

const R77_AUDIT_SURFACES = [
  0x181c23,
  HORDE_FX_ASPHALT_HEX, // 0x25282f
  0x333845,
  0x4e5460,
  0xbc8025,
] as const;

const ROAD_AND_HULL_SURFACES = [0x181c23, HORDE_FX_ASPHALT_HEX, 0x333845, 0x4e5460] as const;
const ROAD_AND_HAZARD_SURFACES = [0x181c23, HORDE_FX_ASPHALT_HEX, 0x333845, 0xbc8025] as const;

const IMPACT_START_MS = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms
const MIN_WCAG_CR = 3.0;

const COLOR_STROKE = Number.parseInt(PALETTE.damageNumber.stroke.slice(1), 16);
const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16);
const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16);
const COLOR_CRIT_SPARK_CORE = Number.parseInt(PALETTE.damageNumber.crit.slice(1), 16);

function makeA11y(pct: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: pct > 0,
    flashIntensity: pct / 100,
  };
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function boostSceneAlpha(raw: number): number {
  const a = Math.max(0, Math.min(1, raw));
  return a * (1.72 - 0.72 * a);
}

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedQuad {
  readonly orderStart: number;
  readonly orderEnd: number;
  readonly color: number;
  readonly alpha: number;
  readonly width: number;
  readonly length: number;
  readonly midX: number;
  readonly midY: number;
}

class RecordingPhaserGraphics {
  readonly triangles: RecordedTri[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  clear(): this {
    this.triangles.length = 0;
    this.strokePathCalls = 0;
    this.seq = 0;
    return this;
  }

  setDepth(): this {
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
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
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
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

  moveTo(): this {
    return this;
  }

  lineTo(): this {
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  destroy(): void {
    // no-op
  }
}

function groupThickSegmentQuads(tris: readonly RecordedTri[]): readonly RecordedQuad[] {
  expect(tris.length % 2, 'fillThickSegment emits exact triangle pairs').toBe(0);
  const quads: RecordedQuad[] = [];
  for (let i = 0; i < tris.length; i += 2) {
    const t0 = tris[i]!;
    const t1 = tris[i + 1]!;
    expect(t0.color).toBe(t1.color);
    expect(t0.alpha).toBeCloseTo(t1.alpha, 9);
    // fillThickSegment emits:
    // t0 = (x0+nx, y0+ny), (x1+nx, y1+ny), (x1-nx, y1-ny)
    // t1 = (x0+nx, y0+ny), (x1-nx, y1-ny), (x0-nx, y0-ny)
    const length = Math.hypot(t0.x1 - t0.x0, t0.y1 - t0.y0);
    const width = Math.hypot(t0.x2 - t0.x1, t0.y2 - t0.y1);
    const midX = (t0.x0 + t0.x2) * 0.5;
    const midY = (t0.y0 + t0.y2) * 0.5;
    quads.push({
      orderStart: t0.order,
      orderEnd: t1.order,
      color: t0.color,
      alpha: t0.alpha,
      width,
      length,
      midX,
      midY,
    });
  }
  return quads;
}

function createMockDamageScene(): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingPhaserGraphics;
  readonly critGfx: RecordingPhaserGraphics;
} {
  const baseGfx = new RecordingPhaserGraphics();
  const critGfx = new RecordingPhaserGraphics();
  let gfxIdx = 0;
  const scene = {
    time: { now: 0 },
    add: {
      graphics: () => {
        const g = gfxIdx === 0 ? baseGfx : critGfx;
        gfxIdx += 1;
        return g;
      },
      text: () => {
        const metrics = { ascent: 20, descent: 6, fontSize: 26 };
        const styleObj = {
          resolution: 2,
          metrics,
          setStyle() {
            // no-op
          },
          getTextMetrics() {
            return metrics;
          },
        };
        return {
          style: styleObj,
          setOrigin() {
            return this;
          },
          setDepth() {
            return this;
          },
          setVisible() {
            return this;
          },
          setPosition() {
            return this;
          },
          setRotation() {
            return this;
          },
          setScale() {
            return this;
          },
          setAlpha() {
            return this;
          },
          setResolution() {
            return this;
          },
          setStyle() {
            return this;
          },
          setText() {
            return this;
          },
          destroy() {
            // no-op
          },
        };
      },
    },
  } as unknown as Phaser.Scene;
  return { scene, baseGfx, critGfx };
}

function makeCritItem(id: number, overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id,
    text: '180',
    damage: 180,
    x: 270,
    y: 340,
    tier: 'crit',
    fontSizePx: 28,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.critStroke,
    scale: 1,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: 720,
    targetId: `target-${id}`,
    originX: 252,
    originY: 360,
    comboIndex: 0,
    boxWidth: 96,
    boxHeight: 54,
    tiltRad: 0,
    slashAlpha: 0.9,
    ...overrides,
  };
}

describe('R77 Audit Closure: [R77-F3] HordeSpecialFx 1% Monotonicity & [R77-F4] PhaserDamageNumberRenderer 2-Pass Slash', () => {
  it('1. [R77-F3 · P1] syncSplitSlot enforces zero raw, float, and 8-bit luminance inversions at EVERY 1% step (0..100%) across all elapsed times and all 5 audit surfaces with smooth 0%->1% delta, exact endpoints, and WCAG CR >= 3.0:1', () => {
    const elapsedFractions = [0, 0.25, 0.5, 0.75, 0.9] as const;
    const asphaltRgb = unpackHex(HORDE_FX_ASPHALT_HEX);
    const asphaltLum = rgbLum(asphaltRgb);

    for (const frac of elapsedFractions) {
      const dtMs = SPLIT_POD_LIFE_MS * frac;
      const samples: Array<{
        readonly ringColor: number;
        readonly filamentColor: number;
        readonly alpha: number;
        readonly coreAlpha: number;
      }> = [];

      for (let pct = 0; pct <= 100; pct += 1) {
        const a11y = makeA11y(pct);
        const fx = new HordeSpecialFxController();
        fx.triggerSplitterRupture(260, 340, 16, a11y, 3);
        if (dtMs > 0) {
          fx.update(dtMs, a11y);
        }
        const s = fx.getActiveSplitsView()[0]!;
        samples.push({
          ringColor: s.ringColor,
          filamentColor: s.filamentColor,
          alpha: s.alpha,
          coreAlpha: s.coreAlpha,
        });
      }

      // Raw color luminance strict monotonicity at every 1% step
      for (let pct = 1; pct <= 100; pct += 1) {
        const prev = samples[pct - 1]!;
        const cur = samples[pct]!;
        expect(
          rgbLum(unpackHex(cur.ringColor)),
          `split.ring raw lum @frac=${frac} ${pct - 1}%->${pct}% (0x${prev.ringColor.toString(16)}->0x${cur.ringColor.toString(16)})`,
        ).toBeGreaterThanOrEqual(rgbLum(unpackHex(prev.ringColor)) - 1e-12);
        expect(
          rgbLum(unpackHex(cur.filamentColor)),
          `split.filament raw lum @frac=${frac} ${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(rgbLum(unpackHex(prev.filamentColor)) - 1e-12);
      }

      // Blended float & 8-bit strict monotonicity at EVERY 1% step across all 5 surfaces (bare & scene-boosted)
      for (const bgHex of R77_AUDIT_SURFACES) {
        const bg = unpackHex(bgHex);
        for (const boosted of [false, true] as const) {
          for (let pct = 1; pct <= 100; pct += 1) {
            const prev = samples[pct - 1]!;
            const cur = samples[pct]!;
            const aPrev = boosted ? boostSceneAlpha(prev.alpha) : prev.alpha;
            const aCur = boosted ? boostSceneAlpha(cur.alpha) : cur.alpha;

            const lfPrev = rgbLum(blendFloat(unpackHex(prev.ringColor), aPrev, bg));
            const lfCur = rgbLum(blendFloat(unpackHex(cur.ringColor), aCur, bg));
            expect(
              lfCur,
              `split.ring float @frac=${frac} bg=#${bgHex.toString(16)} boosted=${boosted} ${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(lfPrev - 1e-12);

            const l8Prev = rgbLum(blend8Bit(unpackHex(prev.ringColor), aPrev, bg));
            const l8Cur = rgbLum(blend8Bit(unpackHex(cur.ringColor), aCur, bg));
            expect(
              l8Cur,
              `split.ring 8-bit @frac=${frac} bg=#${bgHex.toString(16)} boosted=${boosted} ${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(l8Prev - 1e-12);

            const ffPrev = rgbLum(blendFloat(unpackHex(prev.filamentColor), aPrev, bg));
            const ffCur = rgbLum(blendFloat(unpackHex(cur.filamentColor), aCur, bg));
            expect(
              ffCur,
              `split.filament float @frac=${frac} bg=#${bgHex.toString(16)} boosted=${boosted} ${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(ffPrev - 1e-12);

            const f8Prev = rgbLum(blend8Bit(unpackHex(prev.filamentColor), aPrev, bg));
            const f8Cur = rgbLum(blend8Bit(unpackHex(cur.filamentColor), aCur, bg));
            expect(
              f8Cur,
              `split.filament 8-bit @frac=${frac} bg=#${bgHex.toString(16)} boosted=${boosted} ${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(f8Prev - 1e-12);
          }

          // Smooth 0% -> 1% step delta: |ΔL| < 0.01
          const s0 = samples[0]!;
          const s1 = samples[1]!;
          const a0 = boosted ? boostSceneAlpha(s0.alpha) : s0.alpha;
          const a1 = boosted ? boostSceneAlpha(s1.alpha) : s1.alpha;
          const d01 = Math.abs(
            rgbLum(blendFloat(unpackHex(s1.ringColor), a1, bg)) -
              rgbLum(blendFloat(unpackHex(s0.ringColor), a0, bg)),
          );
          expect(
            d01,
            `split 0%->1% |ΔL|=${d01.toFixed(5)} @frac=${frac} bg=#${bgHex.toString(16)} boosted=${boosted}`,
          ).toBeLessThan(0.01);
        }
      }

      // Exact 0% and 100% color endpoints + non-binary 50% interpolation
      expect(samples[0]!.ringColor).toBe(SPLIT_POD_NON_FLASH_RING_COLOR);
      expect(samples[0]!.filamentColor).toBe(SPLIT_POD_NON_FLASH_FILAMENT_COLOR);
      expect(samples[0]!.coreAlpha).toBe(0);
      expect(samples[50]!.ringColor).not.toBe(SPLIT_POD_NON_FLASH_RING_COLOR);
      expect(samples[50]!.ringColor).not.toBe(SPLIT_POD_FLASH_RING_COLOR);
      expect(samples[50]!.filamentColor).not.toBe(SPLIT_POD_NON_FLASH_FILAMENT_COLOR);
      expect(samples[50]!.filamentColor).not.toBe(SPLIT_POD_FLASH_FILAMENT_COLOR);
      expect(samples[100]!.ringColor).toBe(SPLIT_POD_FLASH_RING_COLOR);
      expect(samples[100]!.filamentColor).toBe(SPLIT_POD_FLASH_FILAMENT_COLOR);

      if (frac === 0) {
        expect(samples[0]!.alpha).toBeCloseTo(0.72, 9);
        expect(samples[100]!.alpha).toBeCloseTo(0.96, 9);
        expect(samples[100]!.coreAlpha).toBeCloseTo(0.55, 9);
        for (let pct = 0; pct <= 100; pct += 1) {
          const s = samples[pct]!;
          const cr = contrastRatio(
            rgbLum(blendFloat(unpackHex(s.ringColor), s.alpha, asphaltRgb)),
            asphaltLum,
          );
          expect(cr, `split.ring onset @${pct}% WCAG CR >= 3.0`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        }
      }
    }

    // Mid-flight syncAccessibility produces bit-exact parity at 1% steps
    const fxLive = new HordeSpecialFxController();
    fxLive.triggerSplitterRupture(260, 340, 16, makeA11y(0), 3);
    fxLive.update(SPLIT_POD_LIFE_MS * 0.5, makeA11y(0));
    const bgHazard = unpackHex(0xbc8025);
    let prevLiveF = -1;
    let prevLive8 = -1;
    for (let pct = 0; pct <= 100; pct += 1) {
      fxLive.syncAccessibility(makeA11y(pct));
      const s = fxLive.getActiveSplitsView()[0]!;
      const lf = rgbLum(blendFloat(unpackHex(s.ringColor), s.alpha, bgHazard));
      const l8 = rgbLum(blend8Bit(unpackHex(s.ringColor), s.alpha, bgHazard));
      if (prevLiveF >= 0) {
        expect(lf, `syncAccessibility float @${pct}%`).toBeGreaterThanOrEqual(prevLiveF - 1e-12);
        expect(l8, `syncAccessibility 8-bit @${pct}%`).toBeGreaterThanOrEqual(prevLive8 - 1e-12);
      }
      prevLiveF = lf;
      prevLive8 = l8;
    }
  });

  it('2. [R77-F3 · P1] audits all other 3 HordeSpecialFx pools (acid/heat spit, volatile detonation, enrage ignition) at 1% fine steps (0..100%) for zero raw & float inversions, zero onset road 8-bit inversions, smooth 0%->1%, exact endpoints, and WCAG CR >= 3.0:1', () => {
    interface ChannelReading {
      readonly label: string;
      readonly color: number;
      readonly alpha: number;
      readonly onset: boolean;
      readonly onset8BitSurfaces: readonly number[];
    }

    const collectAllPools = (pct: number): readonly ChannelReading[] => {
      const a11y = makeA11y(pct);
      const out: ChannelReading[] = [];

      // Acid spit: onset (0ms), impact onset (171ms), mid-fade (250ms)
      for (const dt of [0, IMPACT_START_MS, 250] as const) {
        const fx = new HordeSpecialFxController();
        fx.triggerSpitterAttack(200, 180, 270, 820, a11y, 'acid');
        if (dt > 0) {
          fx.update(dt, a11y);
        }
        const b = fx.getActiveSpitsView()[0]!;
        out.push({
          label: `acid.trail@${dt}`,
          color: b.boltColor,
          alpha: b.trailAlpha,
          onset: dt === 0,
          onset8BitSurfaces: dt === 0 ? ROAD_AND_HULL_SURFACES : [],
        });
        if (dt === 0) {
          out.push({
            label: 'acid.muzzle@0',
            color: b.boltColor,
            alpha: b.muzzleAlpha,
            onset: true,
            onset8BitSurfaces: ROAD_AND_HULL_SURFACES,
          });
        }
        if (dt >= IMPACT_START_MS) {
          out.push({
            label: `acid.impact@${dt}`,
            color: b.boltColor,
            alpha: b.impactAlpha,
            onset: dt === IMPACT_START_MS,
            onset8BitSurfaces: dt === IMPACT_START_MS ? ROAD_AND_HULL_SURFACES : [],
          });
        }
      }

      // Heat spit: onset (0ms), impact onset (171ms), mid-fade (250ms)
      for (const dt of [0, IMPACT_START_MS, 250] as const) {
        const fx = new HordeSpecialFxController();
        fx.triggerSpitterAttack(200, 180, 270, 820, a11y, 'heat');
        if (dt > 0) {
          fx.update(dt, a11y);
        }
        const b = fx.getActiveSpitsView()[0]!;
        out.push({
          label: `heat.trail@${dt}`,
          color: b.boltColor,
          alpha: b.trailAlpha,
          onset: dt === 0,
          onset8BitSurfaces: dt === 0 ? R77_AUDIT_SURFACES : [],
        });
        if (dt === 0) {
          out.push({
            label: 'heat.muzzle@0',
            color: b.boltColor,
            alpha: b.muzzleAlpha,
            onset: true,
            onset8BitSurfaces: R77_AUDIT_SURFACES,
          });
        }
        if (dt >= IMPACT_START_MS) {
          out.push({
            label: `heat.impact@${dt}`,
            color: b.boltColor,
            alpha: b.impactAlpha,
            onset: dt === IMPACT_START_MS,
            onset8BitSurfaces: dt === IMPACT_START_MS ? R77_AUDIT_SURFACES : [],
          });
        }
      }

      // Volatile detonation: onset (0), mid (0.5), late (0.75)
      for (const frac of [0, 0.5, 0.75] as const) {
        const fx = new HordeSpecialFxController();
        fx.triggerVolatileDetonation(260, 380, 16, a11y, 12);
        if (frac > 0) {
          fx.update(VOLATILE_DETONATE_LIFE_MS * frac, a11y);
        }
        const v = fx.getActiveVolatileDetonationsView()[0]!;
        out.push({
          label: `volatile.ring@${frac}`,
          color: v.ringColor,
          alpha: v.alpha,
          onset: frac === 0,
          onset8BitSurfaces: frac === 0 ? R77_AUDIT_SURFACES : [],
        });
        out.push({
          label: `volatile.heatRing@${frac}`,
          color: v.heatRingColor,
          alpha: v.heatAlpha,
          onset: frac === 0,
          onset8BitSurfaces: frac === 0 ? ROAD_AND_HAZARD_SURFACES : [],
        });
        out.push({
          label: `volatile.shard@${frac}`,
          color: v.heatRingColor,
          alpha: v.alpha,
          onset: frac === 0,
          onset8BitSurfaces: frac === 0 ? ROAD_AND_HAZARD_SURFACES : [],
        });
      }

      // Enrage ignition: onset (0), mid (0.5), late (0.75)
      for (const frac of [0, 0.5, 0.75] as const) {
        const fx = new HordeSpecialFxController();
        fx.triggerEnrageIgnition(270, 360, 18, a11y);
        if (frac > 0) {
          fx.update(ENRAGE_IGNITION_LIFE_MS * frac, a11y);
        }
        const e = fx.getActiveEnrageIgnitionsView()[0]!;
        out.push({
          label: `enrage.ring@${frac}`,
          color: e.ringColor,
          alpha: e.alpha,
          onset: frac === 0,
          onset8BitSurfaces: frac === 0 ? R77_AUDIT_SURFACES : [],
        });
        out.push({
          label: `enrage.spark@${frac}`,
          color: e.sparkColor,
          alpha: e.alpha,
          onset: frac === 0,
          onset8BitSurfaces: frac === 0 ? ROAD_AND_HAZARD_SURFACES : [],
        });
      }

      return out;
    };

    const grid = Array.from({ length: 101 }, (_, pct) => collectAllPools(pct));
    const channelCount = grid[0]!.length;
    const asphaltRgb = unpackHex(HORDE_FX_ASPHALT_HEX);
    const asphaltLum = rgbLum(asphaltRgb);

    for (let c = 0; c < channelCount; c += 1) {
      const meta = grid[0]![c]!;

      // Raw color luminance strictly non-decreasing at EVERY 1% step (catches acid & volatile.heat color dips)
      for (let pct = 1; pct <= 100; pct += 1) {
        const prev = grid[pct - 1]![c]!;
        const cur = grid[pct]![c]!;
        expect(
          rgbLum(unpackHex(cur.color)),
          `${meta.label} raw color lum ${pct - 1}%->${pct}% (0x${prev.color.toString(16)}->0x${cur.color.toString(16)})`,
        ).toBeGreaterThanOrEqual(rgbLum(unpackHex(prev.color)) - 1e-12);
      }

      // Blended float luminance strictly non-decreasing across all 5 audit surfaces at EVERY 1% step
      for (const bgHex of R77_AUDIT_SURFACES) {
        const bg = unpackHex(bgHex);
        for (let pct = 1; pct <= 100; pct += 1) {
          const prev = grid[pct - 1]![c]!;
          const cur = grid[pct]![c]!;
          const lfPrev = rgbLum(blendFloat(unpackHex(prev.color), prev.alpha, bg));
          const lfCur = rgbLum(blendFloat(unpackHex(cur.color), cur.alpha, bg));
          expect(
            lfCur,
            `${meta.label} float lum bg=#${bgHex.toString(16)} ${pct - 1}%->${pct}%`,
          ).toBeGreaterThanOrEqual(lfPrev - 1e-12);
        }

        // Smooth 0% -> 1% step delta: |ΔL| < 0.01
        const s0 = grid[0]![c]!;
        const s1 = grid[1]![c]!;
        const d01 = Math.abs(
          rgbLum(blendFloat(unpackHex(s1.color), s1.alpha, bg)) -
            rgbLum(blendFloat(unpackHex(s0.color), s0.alpha, bg)),
        );
        expect(d01, `${meta.label} 0%->1% |ΔL|=${d01.toFixed(5)} bg=#${bgHex.toString(16)}`).toBeLessThan(0.01);
      }

      // Onset 8-bit strict monotonicity at EVERY 1% step across all surfaces without inverse-channel rounding
      if (meta.onset) {
        for (const bgHex of meta.onset8BitSurfaces) {
          const bg = unpackHex(bgHex);
          for (let pct = 1; pct <= 100; pct += 1) {
            const prev = grid[pct - 1]![c]!;
            const cur = grid[pct]![c]!;
            const l8Prev = rgbLum(blend8Bit(unpackHex(prev.color), prev.alpha, bg));
            const l8Cur = rgbLum(blend8Bit(unpackHex(cur.color), cur.alpha, bg));
            expect(
              l8Cur,
              `${meta.label} onset 8-bit bg=#${bgHex.toString(16)} ${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(l8Prev - 1e-12);
          }
        }

        // WCAG CR >= 3.0:1 over #25282f asphalt at every 1% step
        for (let pct = 0; pct <= 100; pct += 1) {
          const s = grid[pct]![c]!;
          const cr = contrastRatio(
            rgbLum(blendFloat(unpackHex(s.color), s.alpha, asphaltRgb)),
            asphaltLum,
          );
          expect(cr, `${meta.label} @${pct}% WCAG CR >= 3.0`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        }
      }
    }

    // Exact 0% and 100% color constants preserved untouched across acid/heat/volatile/enrage
    const off = makeA11y(0);
    const full = makeA11y(100);
    const fxOff = new HordeSpecialFxController();
    const fxFull = new HordeSpecialFxController();

    fxOff.triggerSpitterAttack(200, 180, 270, 820, off, 'acid');
    fxFull.triggerSpitterAttack(200, 180, 270, 820, full, 'acid');
    expect(fxOff.getActiveSpitsView()[0]!.boltColor).toBe(ACID_SPIT_NON_FLASH_BOLT_COLOR);
    expect(fxOff.getActiveSpitsView()[0]!.coreColor).toBe(ACID_SPIT_NON_FLASH_CORE_COLOR);
    expect(fxFull.getActiveSpitsView()[0]!.boltColor).toBe(ACID_SPIT_FLASH_BOLT_COLOR);
    expect(fxFull.getActiveSpitsView()[0]!.coreColor).toBe(ACID_SPIT_FLASH_CORE_COLOR);

    fxOff.reset();
    fxFull.reset();
    fxOff.triggerSpitterAttack(200, 180, 270, 820, off, 'heat');
    fxFull.triggerSpitterAttack(200, 180, 270, 820, full, 'heat');
    expect(fxOff.getActiveSpitsView()[0]!.boltColor).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
    expect(fxOff.getActiveSpitsView()[0]!.coreColor).toBe(HEAT_SPIT_NON_FLASH_CORE_COLOR);
    expect(fxFull.getActiveSpitsView()[0]!.boltColor).toBe(HEAT_SPIT_FLASH_BOLT_COLOR);
    expect(fxFull.getActiveSpitsView()[0]!.coreColor).toBe(HEAT_SPIT_FLASH_CORE_COLOR);

    fxOff.triggerVolatileDetonation(260, 380, 16, off, 12);
    fxFull.triggerVolatileDetonation(260, 380, 16, full, 12);
    expect(fxOff.getActiveVolatileDetonationsView()[0]!.ringColor).toBe(VOLATILE_DETONATE_NON_FLASH_RING_COLOR);
    expect(fxOff.getActiveVolatileDetonationsView()[0]!.heatRingColor).toBe(VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR);
    expect(fxFull.getActiveVolatileDetonationsView()[0]!.ringColor).toBe(VOLATILE_DETONATE_FLASH_RING_COLOR);
    expect(fxFull.getActiveVolatileDetonationsView()[0]!.heatRingColor).toBe(VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR);

    fxOff.triggerEnrageIgnition(270, 360, 18, off);
    fxFull.triggerEnrageIgnition(270, 360, 18, full);
    expect(fxOff.getActiveEnrageIgnitionsView()[0]!.ringColor).toBe(ENRAGE_IGNITION_NON_FLASH_RING_COLOR);
    expect(fxOff.getActiveEnrageIgnitionsView()[0]!.sparkColor).toBe(ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR);
    expect(fxFull.getActiveEnrageIgnitionsView()[0]!.ringColor).toBe(ENRAGE_IGNITION_FLASH_RING_COLOR);
    expect(fxFull.getActiveEnrageIgnitionsView()[0]!.sparkColor).toBe(ENRAGE_IGNITION_FLASH_SPARK_COLOR);
  });

  it('3. [R77-F4 · P1] PhaserDamageNumberRenderer drawCritImpactSlash enforces strict 2-Pass ordering (all COLOR_STROKE backings strictly before all bright foregrounds) for both gDist > 6 and gDist <= 6 across pendingSlashes & active crit items with zero strokePath and exact color/alpha/geometry parity', () => {
    const slashAlpha = 0.9;
    const ox = 252;
    const oy = 360;
    const farCx = 270;
    const farCy = 340;
    const farDist = Math.hypot(farCx - ox, farCy - oy);
    expect(farDist).toBeGreaterThan(6);
    const expectedLeadLen = Math.min(10, farDist * 0.38);
    const arm1Len = 2 * Math.hypot(10.8739, -7.1257);
    const arm2Len = 2 * Math.hypot(6.0582, 7.956);

    // 3A. gDist > 6 across both invocation paths (pendingSlashes & crit item drawCritBackdrop) and flash 0 / 0.5 / 1
    for (const mode of ['pendingSlash', 'critItem'] as const) {
      for (const flashIntensity of [0, 0.5, 1] as const) {
        const { scene, baseGfx, critGfx } = createMockDamageScene();
        const renderer = new PhaserDamageNumberRenderer(scene, 8);

        if (mode === 'pendingSlash') {
          const pending: PendingImpactSlash = {
            id: 7701,
            originX: ox,
            originY: oy,
            targetX: farCx,
            targetY: farCy,
            alpha: slashAlpha,
          };
          renderer.render([], [pending], flashIntensity);
        } else {
          const crit = makeCritItem(7702, {
            originX: ox,
            originY: oy,
            x: farCx,
            y: farCy,
            alpha: 1,
            slashAlpha,
          });
          renderer.render([crit], [], flashIntensity);
        }

        expect(baseGfx.strokePathCalls, `${mode} flash=${flashIntensity}: zero strokePath on baseGfx`).toBe(0);
        expect(critGfx.strokePathCalls, `${mode} flash=${flashIntensity}: zero strokePath on critGfx`).toBe(0);

        const quads = groupThickSegmentQuads(baseGfx.triangles);
        const backings = quads.filter((q) => q.color === COLOR_STROKE);
        const foregrounds = quads.filter((q) => q.color !== COLOR_STROKE);

        const expectedFgCount = flashIntensity > 0 ? 5 : 3;
        expect(backings, `${mode} gDist>6 flash=${flashIntensity}: exactly 3 dark backings`).toHaveLength(3);
        expect(foregrounds, `${mode} gDist>6 flash=${flashIntensity}: exact foreground count`).toHaveLength(expectedFgCount);

        const maxBackingOrder = Math.max(...backings.map((q) => q.orderEnd));
        const minForegroundOrder = Math.min(...foregrounds.map((q) => q.orderStart));
        expect(
          maxBackingOrder,
          `${mode} gDist>6 flash=${flashIntensity}: max(backingOrder)=${maxBackingOrder} MUST be < min(foregroundOrder)=${minForegroundOrder}`,
        ).toBeLessThan(minForegroundOrder);

        // Pass 1 exact widths, alphas, lengths: guide (3.8) -> arm1 (4.8) -> arm2 (4.4)
        expect(backings[0]!.width).toBeCloseTo(3.8, 4);
        expect(backings[0]!.length).toBeCloseTo(expectedLeadLen, 4);
        expect(backings[0]!.alpha).toBeCloseTo(slashAlpha * 0.88, 6);
        expect(backings[1]!.width).toBeCloseTo(4.8, 4);
        expect(backings[1]!.length).toBeCloseTo(arm1Len, 3);
        expect(backings[1]!.alpha).toBeCloseTo(slashAlpha * 0.88, 6);
        expect(backings[2]!.width).toBeCloseTo(4.4, 4);
        expect(backings[2]!.length).toBeCloseTo(arm2Len, 3);
        expect(backings[2]!.alpha).toBeCloseTo(slashAlpha * 0.88, 6);

        // Pass 2 exact colors, widths, alphas, lengths: guide -> arm1 gold -> arm2 accent -> optional 2 spark cores
        expect(foregrounds[0]!.color).toBe(COLOR_CRIT_ACCENT);
        expect(foregrounds[0]!.width).toBeCloseTo(1.8, 4);
        expect(foregrounds[0]!.length).toBeCloseTo(expectedLeadLen, 4);
        expect(foregrounds[0]!.alpha).toBeCloseTo(slashAlpha * 0.78, 6);
        expect(foregrounds[0]!.midX).toBeCloseTo(backings[0]!.midX, 4);
        expect(foregrounds[0]!.midY).toBeCloseTo(backings[0]!.midY, 4);

        expect(foregrounds[1]!.color).toBe(COLOR_CRIT_GOLD);
        expect(foregrounds[1]!.width).toBeCloseTo(2.8, 4);
        expect(foregrounds[1]!.length).toBeCloseTo(arm1Len, 3);
        expect(foregrounds[1]!.alpha).toBeCloseTo(slashAlpha * 0.85, 6);

        expect(foregrounds[2]!.color).toBe(COLOR_CRIT_ACCENT);
        expect(foregrounds[2]!.width).toBeCloseTo(2.4, 4);
        expect(foregrounds[2]!.length).toBeCloseTo(arm2Len, 3);
        expect(foregrounds[2]!.alpha).toBeCloseTo(slashAlpha * 0.82, 6);

        if (flashIntensity > 0) {
          expect(foregrounds[3]!.color).toBe(COLOR_CRIT_SPARK_CORE);
          expect(foregrounds[3]!.width).toBeCloseTo(1.3, 4);
          expect(foregrounds[3]!.length).toBeCloseTo(arm1Len * 0.85, 3);
          expect(foregrounds[3]!.alpha).toBeCloseTo(slashAlpha * flashIntensity, 6);

          expect(foregrounds[4]!.color).toBe(COLOR_CRIT_SPARK_CORE);
          expect(foregrounds[4]!.width).toBeCloseTo(1.3, 4);
          expect(foregrounds[4]!.length).toBeCloseTo(arm2Len * 0.85, 3);
          expect(foregrounds[4]!.alpha).toBeCloseTo(slashAlpha * flashIntensity, 6);
        }

        renderer.destroy();
      }
    }

    // 3B. gDist <= 6: exactly 2 dark backings strictly before 2 foregrounds (flash=0) or 4 foregrounds (flash=1)
    for (const flashIntensity of [0, 1] as const) {
      const { scene, baseGfx } = createMockDamageScene();
      const renderer = new PhaserDamageNumberRenderer(scene, 8);
      const nearPending: PendingImpactSlash = {
        id: 7710,
        originX: ox,
        originY: oy,
        targetX: ox + 2,
        targetY: oy - 2,
        alpha: slashAlpha,
      };
      renderer.render([], [nearPending], flashIntensity);

      expect(baseGfx.strokePathCalls).toBe(0);
      const quads = groupThickSegmentQuads(baseGfx.triangles);
      const backings = quads.filter((q) => q.color === COLOR_STROKE);
      const foregrounds = quads.filter((q) => q.color !== COLOR_STROKE);

      expect(backings, `gDist<=6 flash=${flashIntensity}: exactly 2 dark backings`).toHaveLength(2);
      expect(foregrounds, `gDist<=6 flash=${flashIntensity}: exact foreground count`).toHaveLength(
        flashIntensity > 0 ? 4 : 2,
      );
      expect(Math.max(...backings.map((q) => q.orderEnd))).toBeLessThan(
        Math.min(...foregrounds.map((q) => q.orderStart)),
      );
      expect(backings[0]!.width).toBeCloseTo(4.8, 4);
      expect(backings[1]!.width).toBeCloseTo(4.4, 4);
      expect(foregrounds[0]!.color).toBe(COLOR_CRIT_GOLD);
      expect(foregrounds[0]!.width).toBeCloseTo(2.8, 4);
      expect(foregrounds[1]!.color).toBe(COLOR_CRIT_ACCENT);
      expect(foregrounds[1]!.width).toBeCloseTo(2.4, 4);
      renderer.destroy();
    }

    // 3C. slashAlpha <= 0.01 emits zero slash geometry
    {
      const { scene, baseGfx } = createMockDamageScene();
      const renderer = new PhaserDamageNumberRenderer(scene, 8);
      renderer.render(
        [],
        [{ id: 7720, originX: ox, originY: oy, targetX: farCx, targetY: farCy, alpha: 0.01 }],
        1,
      );
      expect(baseGfx.triangles).toHaveLength(0);
      expect(baseGfx.strokePathCalls).toBe(0);
      renderer.destroy();
    }
  });
});
