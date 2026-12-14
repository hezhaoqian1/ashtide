import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASHLING_DEBUT_BACKDROP_HEX,
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_PLATE_MARGIN_X,
  AshlingDebutBannerController,
  drawAshlingDebutTextBackingStrips,
  type AshlingDebutBannerViewState,
  type AshlingDebutGraphicsLike,
} from '../src/render/ashlingDebut.ts';
import {
  ASH_WARDER_FLASH_TEAL_HEX,
  ASH_WARDER_STEADY_TEAL_HEX,
  AshlingShieldShatterPool,
  CINDER_BROOD_SHIELD_FLASH_HEX,
  CINDER_BROOD_SHIELD_STEADY_HEX,
  SHIELD_SHATTER_FLASH_EDGE_COLOR,
  SHIELD_SHATTER_LIFE_MS,
  SHIELD_SHATTER_RING_LIFE_MS,
  SHIELD_SHATTER_STEADY_EDGE_COLOR,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals.ts';
import {
  drawGravityBarricadeBlast,
  drawQuenchCryoCone,
  drawSlagContagionLinkBurst,
  drawThermalShieldCapacitorPulse,
  drawVacuumSlipstreamLane,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Color, Luminance & Compositing Helpers
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

function unpackHex(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relLum(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const fg = unpackHex(fgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const f = blendFloat(fgHex, alpha, bg);
  return [Math.round(f[0]), Math.round(f[1]), Math.round(f[2])];
}

function lerpHex(a: number, b: number, t: number): number {
  const c1 = unpackHex(a);
  const c2 = unpackHex(b);
  const r = Math.round(c1[0] + (c2[0] - c1[0]) * t);
  const g = Math.round(c1[1] + (c2[1] - c1[1]) * t);
  const bl = Math.round(c1[2] + (c2[2] - c1[2]) * t);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

const AUDIT_SURFACES_9: ReadonlyArray<readonly [string, Rgb]> = [
  ['#090c11', unpackHex(0x090c11)],
  ['#0d1015', unpackHex(0x0d1015)],
  ['#181c23', unpackHex(0x181c23)],
  ['#25282f', unpackHex(0x25282f)],
  ['#2f343e', unpackHex(0x2f343e)],
  ['#333845', unpackHex(0x333845)],
  ['#4e5460', unpackHex(0x4e5460)],
  ['#685434', unpackHex(0x685434)],
  ['#bc8025', unpackHex(0xbc8025)],
];

const ROAD_CLIP = { minX: 48, maxX: 492, minY: 74, maxY: 820 } as const;
const CARD_BOUNDS = { minX: 40, maxX: 500, minY: 60, maxY: 860 } as const;
const WORLD_WIDTH = 540;

function assert101StepZeroDrops(
  label: string,
  sampleAtPct: (pct: number) => { readonly color: number; readonly alpha: number },
  surfaces: ReadonlyArray<readonly [string, Rgb]> = AUDIT_SURFACES_9,
): void {
  const prevF = surfaces.map(() => -1);
  const prev8 = surfaces.map(() => -1);
  let prevRaw = -1;

  for (let pct = 0; pct <= 100; pct += 1) {
    const sample = sampleAtPct(pct);
    const rawL = relLum(unpackHex(sample.color));
    if (pct > 0) {
      expect(
        rawL,
        `${label} raw luminance ${pct - 1}%->${pct}%`,
      ).toBeGreaterThanOrEqual(prevRaw - 1e-12);
    }
    prevRaw = rawL;

    for (let si = 0; si < surfaces.length; si += 1) {
      const [sName, bg] = surfaces[si]!;
      const lF = relLum(blendFloat(sample.color, sample.alpha, bg));
      const l8 = relLum(blend8Bit(sample.color, sample.alpha, bg));
      if (pct > 0) {
        expect(
          lF,
          `${label} float monotonic over ${sName} @${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prevF[si]! - 1e-12);
        expect(
          l8,
          `${label} 8-bit monotonic over ${sName} @${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prev8[si]! - 1e-12);
      }
      prevF[si] = lF;
      prev8[si] = l8;
    }
  }
}

// ---------------------------------------------------------------------------
// Recording Spies (WebGL, Canvas2D, Debut Strip)
// ---------------------------------------------------------------------------

interface RecordedDraw {
  readonly kind: 'tri' | 'rect' | 'poly';
  readonly color: number;
  readonly alpha: number;
}

class SpyWebGLGraphics implements AshlingVisualGraphicsLike, ProceduralGraphicsLike {
  readonly draws: RecordedDraw[] = [];
  readonly styles: Array<{ readonly color: number; readonly alpha: number }> = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.styles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    this.draws.push({ kind: 'rect', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  fillTriangle(): this {
    this.draws.push({ kind: 'tri', color: this.curColor, alpha: this.curAlpha });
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
    this.draws.push({ kind: 'poly', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.draws.length = 0;
    this.styles.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

class SpyCanvas2DGraphics implements AshlingVisualGraphicsLike {
  readonly draws: RecordedDraw[] = [];
  readonly styles: Array<{ readonly color: number; readonly alpha: number }> = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.styles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    this.draws.push({ kind: 'rect', color: this.curColor, alpha: this.curAlpha });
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
    this.draws.push({ kind: 'poly', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.draws.length = 0;
    this.styles.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

class SpyDebutGraphics implements AshlingDebutGraphicsLike {
  readonly rects: RecordedRect[] = [];
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({ x, y, w, h, color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  clear(): void {
    this.rects.length = 0;
  }
}

// ---------------------------------------------------------------------------
// 1. R125-1 [P2]: AshlingShieldShatterPool aegis bright ring & shard edge
// ---------------------------------------------------------------------------

describe('[R125-1 · P2] AshlingShieldShatterPool aegis bright ring & shard bevel edge 0 float/8-bit drops across full ms = 0..299 lifecycle', () => {
  it('1.1 eliminates all float and 8-bit inversions across ms = 0..299 x 101 Flash steps x 9 surfaces (both direct and composited over Pass-0 0x0d1015 @ 0.86*fade) while preserving 0%/100% endpoints, WebGL/Canvas2D parity, and warder/brood behavior', () => {
    const wgl = new SpyWebGLGraphics();
    const c2d = new SpyCanvas2DGraphics();
    const sampleTimestamps = [0, 60, 120, 154, 169, 192, 210, 228, 250, 280] as const;

    for (const ms of sampleTimestamps) {
      const pool = new AshlingShieldShatterPool();
      pool.triggerShieldShatter(270, 360, 20, 'aegis');
      if (ms > 0) {
        pool.update(ms);
      }

      const ringFade = ms < SHIELD_SHATTER_RING_LIFE_MS ? Math.pow(1 - ms / SHIELD_SHATTER_RING_LIFE_MS, 1.15) : 0;
      const shardFade = Math.pow(1 - ms / SHIELD_SHATTER_LIFE_MS, 1.15);

      // Build both direct and Pass-0-backed surface arrays (float-backed and 8-bit-backed)
      const makeBackedSurfaces = (fade: number): ReadonlyArray<readonly [string, Rgb]> => {
        const list: Array<readonly [string, Rgb]> = [];
        for (const [name, bg] of AUDIT_SURFACES_9) {
          list.push([`direct:${name}`, bg]);
          list.push([`backedF:${name}`, blendFloat(0x0d1015, 0.86 * fade, bg)]);
          list.push([`backed8:${name}`, blend8Bit(0x0d1015, 0.86 * fade, bg)]);
        }
        return list;
      };

      if (ms < SHIELD_SHATTER_RING_LIFE_MS && 0.88 * ringFade > 0.02) {
        assert101StepZeroDrops(
          `shieldShatter.aegis.brightRing(ms=${ms})`,
          (pct) => {
            wgl.clear();
            pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
            expect(wgl.strokePathCalls).toBe(0);
            const ringDraw = wgl.draws.find((d) => d.color !== 0x0d1015)!;
            expect(ringDraw, `ring present at ms=${ms}, pct=${pct}`).toBeDefined();
            if (pct === 0) {
              expect(ringDraw.color).toBe(SHIELD_SHATTER_STEADY_EDGE_COLOR);
            } else if (pct === 100) {
              expect(ringDraw.color).toBe(SHIELD_SHATTER_FLASH_EDGE_COLOR);
            }
            return { color: ringDraw.color, alpha: ringDraw.alpha };
          },
          makeBackedSurfaces(ringFade),
        );
      }

      if (shardFade > 0.02) {
        assert101StepZeroDrops(
          `shieldShatter.aegis.brightEdge(ms=${ms})`,
          (pct) => {
            wgl.clear();
            pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
            expect(wgl.strokePathCalls).toBe(0);
            const edgeDraw = wgl.draws[wgl.draws.length - 1]!;
            expect(edgeDraw, `shard edge present at ms=${ms}, pct=${pct}`).toBeDefined();
            if (pct === 0) {
              expect(edgeDraw.color).toBe(SHIELD_SHATTER_STEADY_EDGE_COLOR);
            } else if (pct === 100) {
              expect(edgeDraw.color).toBe(SHIELD_SHATTER_FLASH_EDGE_COLOR);
            }
            return { color: edgeDraw.color, alpha: edgeDraw.alpha };
          },
          makeBackedSurfaces(shardFade),
        );
      }

      // WebGL & Canvas2D style parity on late fade timestamps
      wgl.clear();
      c2d.clear();
      pool.draw(wgl, true, 0.5, ROAD_CLIP);
      pool.draw(c2d, true, 0.5, ROAD_CLIP);
      expect(wgl.styles, `WebGL/Canvas2D style parity at ms=${ms}`).toEqual(c2d.styles);
    }

    // Preserve aegis SIX_FLASH_LEVELS contract at ms=0 (including effFlash=0.05) AND leave warder/brood untouched
    const aegis0 = new AshlingShieldShatterPool();
    aegis0.triggerShieldShatter(270, 360, 20, 'aegis');
    wgl.clear();
    aegis0.draw(wgl, true, 0.05, ROAD_CLIP);
    const aegisRing05 = wgl.draws.find((d) => d.color !== 0x0d1015)!;
    const aegisEdge05 = wgl.draws[wgl.draws.length - 1]!;
    expect(aegisRing05.color).toBe(lerpHex(SHIELD_SHATTER_STEADY_EDGE_COLOR, SHIELD_SHATTER_FLASH_EDGE_COLOR, 0.05));
    expect(aegisRing05.alpha).toBeCloseTo(0.885, 5);
    expect(aegisEdge05.alpha).toBeCloseTo(0.884, 5);

    const warderPool = new AshlingShieldShatterPool();
    warderPool.triggerShieldShatter(270, 360, 20, 'warder');
    wgl.clear();
    warderPool.draw(wgl, true, 0.05, ROAD_CLIP);
    const warderRing0 = wgl.draws.find((d) => d.color !== 0x0d1015)!;
    expect(warderRing0.color).toBe(lerpHex(ASH_WARDER_STEADY_TEAL_HEX, ASH_WARDER_FLASH_TEAL_HEX, 0.05));
    warderPool.update(154);
    wgl.clear();
    warderPool.draw(wgl, true, 0.05, ROAD_CLIP);
    const warderRingLate = wgl.draws.find((d) => d.color !== 0x0d1015)!;
    expect(warderRingLate.color).toBe(lerpHex(ASH_WARDER_STEADY_TEAL_HEX, 0x38d4bf, 0.05));

    const broodPool = new AshlingShieldShatterPool();
    broodPool.triggerShieldShatter(270, 360, 20, 'brood');
    broodPool.update(154);
    wgl.clear();
    broodPool.draw(wgl, true, 0.05, ROAD_CLIP);
    const broodRing = wgl.draws.find((d) => d.color !== 0x0d1015)!;
    expect(broodRing.color).toBe(lerpHex(CINDER_BROOD_SHIELD_STEADY_HEX, CINDER_BROOD_SHIELD_FLASH_HEX, 0.05));
  });
});

// ---------------------------------------------------------------------------
// 2. R125-2 [P2]: cardFaceVisuals 5 remaining dark ground washes
// ---------------------------------------------------------------------------

describe('[R125-2 · P2] cardFaceVisuals 5 remaining ground washes achieve 0 float & 0 8-bit luminance drops across 101 Flash steps x 9 surfaces x multiple progress values', () => {
  const PROGRESS_SAMPLES = [0, 1 / 21, 0.3, 0.7] as const;

  it('2.1 drawQuenchCryoCone 4-step cryo plume eliminates 8-bit inversions across all progress values while preserving strict 5-level Batch 2A alpha monotonicity', () => {
    const g = new SpyWebGLGraphics();
    for (const progress of PROGRESS_SAMPLES) {
      assert101StepZeroDrops(`drawQuenchCryoCone(p=${progress.toFixed(4)})`, (pct) => {
        g.clear();
        drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, progress, {
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
          clipBounds: CARD_BOUNDS,
          seed: 23,
        });
        expect(g.strokePathCalls).toBe(0);
        expect(g.draws.length).toBeGreaterThan(0);
        return g.draws[0]!;
      });
    }

    // Strict alpha monotonicity across Batch 2A 5 Flash levels (0%, 1%, 5%, 50%, 100%)
    const batch2aLevels: ReadonlyArray<readonly [boolean, number]> = [
      [false, 0],
      [true, 0.01],
      [true, 0.05],
      [true, 0.5],
      [true, 1.0],
    ];
    let prevAlpha = -1;
    for (const [fOn, fInt] of batch2aLevels) {
      g.clear();
      drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, 0.35, {
        flashEnabled: fOn,
        flashIntensity: fInt,
        clipBounds: CARD_BOUNDS,
        seed: 23,
      });
      const plumeAlpha = g.draws[0]!.alpha;
      expect(plumeAlpha).toBeGreaterThan(prevAlpha);
      prevAlpha = plumeAlpha;
    }
  });

  it('2.2 drawVacuumSlipstreamLane holds constant corridor (0.16*visFade) & channel (0.14*visFade) bed alpha across Flash for 0 float/8-bit inversions', () => {
    const g = new SpyWebGLGraphics();
    for (const rem of [1, 1 - 1 / 21, 0.7, 0.3] as const) {
      const visFade = 1 - (1 - rem) * (1 - rem);
      assert101StepZeroDrops(`drawVacuumSlipstreamLane.corridor(rem=${rem.toFixed(4)})`, (pct) => {
        g.clear();
        drawVacuumSlipstreamLane(g, {
          x0: 180,
          y0: 220,
          x1: 360,
          y1: 620,
          halfWidthPx: 26,
          remainingRatio: rem,
          timeSec: 0.3,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
          bounds: CARD_BOUNDS,
        });
        expect(g.strokePathCalls).toBe(0);
        expect(g.styles[0]!.alpha).toBeCloseTo(visFade * 0.16, 9);
        return g.styles[0]!;
      });

      assert101StepZeroDrops(`drawVacuumSlipstreamLane.channel(rem=${rem.toFixed(4)})`, (pct) => {
        g.clear();
        drawVacuumSlipstreamLane(g, {
          x0: 180,
          y0: 220,
          x1: 360,
          y1: 620,
          halfWidthPx: 26,
          remainingRatio: rem,
          timeSec: 0.3,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
          bounds: CARD_BOUNDS,
        });
        expect(g.styles[1]!.alpha).toBeCloseTo(visFade * 0.14, 9);
        return g.styles[1]!;
      });
    }
  });

  it('2.3 drawSlagContagionLinkBurst holds constant spore bed alpha (0.14*visFade) across Flash for 0 float/8-bit inversions', () => {
    const g = new SpyWebGLGraphics();
    for (const progress of PROGRESS_SAMPLES) {
      const visFade = 1 - progress * progress;
      assert101StepZeroDrops(`drawSlagContagionLinkBurst(p=${progress.toFixed(4)})`, (pct) => {
        g.clear();
        drawSlagContagionLinkBurst(g, {
          x: 270,
          y: 420,
          radiusPx: 110,
          progress,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
          seed: 45,
          bounds: CARD_BOUNDS,
        });
        expect(g.strokePathCalls).toBe(0);
        expect(g.draws[0]!.alpha).toBeCloseTo(visFade * 0.14, 9);
        return g.draws[0]!;
      });
    }
  });

  it('2.4 drawThermalShieldCapacitorPulse holds constant bed alpha (0.14/0.12*visFade) across Flash for both cancelledOverheat modes with 0 float/8-bit inversions', () => {
    const g = new SpyWebGLGraphics();
    for (const cancelled of [true, false] as const) {
      const baseAlpha = cancelled ? 0.14 : 0.12;
      for (const progress of PROGRESS_SAMPLES) {
        const visFade = 1 - progress * progress;
        assert101StepZeroDrops(
          `drawThermalShieldCapacitorPulse(cancelled=${cancelled},p=${progress.toFixed(4)})`,
          (pct) => {
            g.clear();
            drawThermalShieldCapacitorPulse(g, {
              x: 270,
              y: 780,
              radiusPx: 30,
              cancelledOverheat: cancelled,
              progress,
              flashEnabled: pct > 0,
              flashIntensity: pct / 100,
              bounds: CARD_BOUNDS,
            });
            expect(g.strokePathCalls).toBe(0);
            expect(g.draws[0]!.alpha).toBeCloseTo(visFade * baseAlpha, 9);
            return g.draws[0]!;
          },
        );
      }
    }
  });

  it('2.5 drawGravityBarricadeBlast holds constant shatter bed alpha (0.14*visFade) across Flash for 0 float/8-bit inversions', () => {
    const g = new SpyWebGLGraphics();
    for (const progress of PROGRESS_SAMPLES) {
      const visFade = 1 - progress * progress;
      assert101StepZeroDrops(`drawGravityBarricadeBlast(p=${progress.toFixed(4)})`, (pct) => {
        g.clear();
        drawGravityBarricadeBlast(g, {
          x: 160,
          y: 480,
          radiusPx: 88,
          side: -1,
          progress,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
          seed: 60,
          bounds: CARD_BOUNDS,
        });
        expect(g.strokePathCalls).toBe(0);
        expect(g.draws[0]!.alpha).toBeCloseTo(visFade * 0.14, 9);
        return g.draws[0]!;
      });
    }
  });
});

// ---------------------------------------------------------------------------
// 3. R125-3 [P2] + 04:50 16783 Debut Strip Guards, Whitespace & Tight-Fit
// ---------------------------------------------------------------------------

describe('[R125-3 · P2 & 04:50 16783] drawAshlingDebutTextBackingStrips runtime guards, whitespace-only no-op, and right-edge tight-fit polish', () => {
  function makeActiveView(): AshlingDebutBannerViewState {
    const ctrl = new AshlingDebutBannerController();
    expect(ctrl.onEarlySpeciesEngaged(1, 'cinder-dart', false, false)).toBe(true);
    ctrl.update(ASHLING_DEBUT_FADE_IN_MS);
    const view = ctrl.getViewState();
    expect(view.active).toBe(true);
    return view;
  }

  it('3.1 fails closed without throwing on malformed non-object/partial graphics and non-object/non-boolean-active view', () => {
    const view = makeActiveView();

    const badGraphicsList: readonly unknown[] = [
      null,
      undefined,
      'not-graphics',
      42,
      true,
      {},
      { fillStyle: () => undefined },
      { fillRect: () => undefined },
    ];
    for (const badG of badGraphicsList) {
      expect(
        () =>
          drawAshlingDebutTextBackingStrips(
            badG as unknown as AshlingDebutGraphicsLike,
            view,
            WORLD_WIDTH,
            1,
            false,
            130,
            180,
          ),
        `malformed g=${String(badG)} must not throw`,
      ).not.toThrow();
    }

    const g = new SpyDebutGraphics();
    const badViews: readonly unknown[] = [
      null,
      undefined,
      'view',
      123,
      true,
      { ...view, active: 'true' },
      { ...view, active: 1 },
      { ...view, active: {} },
    ];
    for (const badView of badViews) {
      g.clear();
      expect(
        () =>
          drawAshlingDebutTextBackingStrips(
            g,
            badView as unknown as AshlingDebutBannerViewState,
            WORLD_WIDTH,
            1,
            false,
            130,
            180,
          ),
        `malformed view=${String(badView)} must not throw`,
      ).not.toThrow();
      expect(g.rects, `malformed view=${String(badView)} emits 0 strips`).toHaveLength(0);
    }
  });

  it('3.2 emits 0 orphan backing strips for whitespace/zero-width/control-only title/cue (ASCII, NBSP, BOM, ZWSP/ZWNJ/ZWJ/WJ, Unicode spaces, C1 controls) without string allocation', () => {
    const view = makeActiveView();
    const g = new SpyDebutGraphics();

    for (const ws of [
      ' ',
      '   ',
      '\t\n  ',
      '\u3000\u3000',
      ' \u3000\t\r\n ',
      '\u00a0',
      '\ufeff',
      '\u200b',
      '\u200c\u200d\u2060',
      '\u1680\u2000\u2003\u200a\u2028\u2029\u202f\u205f',
      '\u007f\u0085\u009f',
      ' \u00a0\u200b\ufeff\u3000\t\r\n ',
    ] as const) {
      g.clear();
      drawAshlingDebutTextBackingStrips(
        g,
        { ...view, title: ws, cue: ws },
        WORLD_WIDTH,
        1,
        false,
        140,
        210,
      );
      expect(g.rects, `whitespace-only both=${JSON.stringify(ws)} emits 0 strips`).toHaveLength(0);

      g.clear();
      drawAshlingDebutTextBackingStrips(
        g,
        { ...view, cue: ws },
        WORLD_WIDTH,
        1,
        false,
        140,
        210,
      );
      expect(g.rects, `whitespace-only cue=${JSON.stringify(ws)} emits only 1 title strip`).toHaveLength(1);

      g.clear();
      drawAshlingDebutTextBackingStrips(
        g,
        { ...view, title: ws },
        WORLD_WIDTH,
        1,
        false,
        140,
        210,
      );
      expect(g.rects, `whitespace-only title=${JSON.stringify(ws)} emits only 1 cue strip`).toHaveLength(1);
    }

    // Zero-width formatters/controls embedded in visible text must not inflate strip width
    const gPlain = new SpyDebutGraphics();
    const gWithZw = new SpyDebutGraphics();
    drawAshlingDebutTextBackingStrips(gPlain, view, WORLD_WIDTH, 1, false, 0, 0);
    drawAshlingDebutTextBackingStrips(
      gWithZw,
      {
        ...view,
        title: `\ufeff${view.title}\u200b\u200d\u2060\u0085`,
        cue: `\u200b${view.cue}\ufeff\u007f`,
      },
      WORLD_WIDTH,
      1,
      false,
      0,
      0,
    );
    expect(gWithZw.rects).toEqual(gPlain.rects);

    // Zero-GC check: estimateDebutBannerTextWidth must scan char codes instead of allocating via .trim()
    const src = readFileSync(resolve(process.cwd(), 'src/render/ashlingDebut.ts'), 'utf8');
    const fnStart = src.indexOf('function estimateDebutBannerTextWidth');
    const fnEnd = src.indexOf('function lerpColorHex', fnStart);
    expect(fnStart).toBeGreaterThan(0);
    expect(fnEnd).toBeGreaterThan(fnStart);
    const fnBody = src.slice(fnStart, fnEnd);
    expect(fnBody.includes('.trim('), 'estimateDebutBannerTextWidth must remain zero-GC (no .trim())').toBe(false);
  });

  it('3.3 tightens 04:50 16783 right-edge overhang: prefers realistic Phaser measured widths (+8px pad), tightens CJK estimate fallback (13.5/10.8 + 8px), and falls back cleanly on small 64px mock stubs', () => {
    const view = makeActiveView();
    // view.title = '危险灰者 · 掠灰疾足' (8 CJK + 3 ASCII -> est = 8*13.5 + 3*8.5 = 133.5)
    // view.cue   = '高速突袭血薄无甲 · 抢先点杀防偷线' (15 CJK + 3 ASCII -> est = 15*10.8 + 3*7 = 183)
    const stripX = ASHLING_DEBUT_PLATE_MARGIN_X + 10; // 66 (text x=70 => 4px left pad)

    // 1. Realistic browser Phaser Text measured widths (e.g. 128px title, 182px cue):
    //    must fit tightly (+8px total => 4px left + 4px right, eliminating ~25-35px boxy overhang!)
    const gReal = new SpyDebutGraphics();
    drawAshlingDebutTextBackingStrips(gReal, view, WORLD_WIDTH, 1, false, 128, 182);
    expect(gReal.rects).toHaveLength(2);
    const realTitle = gReal.rects[0]!;
    const realCue = gReal.rects[1]!;
    expect(realTitle.color).toBe(ASHLING_DEBUT_BACKDROP_HEX);
    expect(realTitle.x).toBe(stripX);
    expect(realTitle.w).toBeCloseTo(128 + 8, 6);
    expect(realCue.w).toBeCloseTo(182 + 8, 6);
    // Symmetric 4px right margin past label right edge (70 + measuredWidth)
    expect(realTitle.x + realTitle.w - (70 + 128)).toBeCloseTo(4, 6);
    expect(realCue.x + realCue.w - (70 + 182)).toBeCloseTo(4, 6);

    // 2. Small Phaser MockText stub width (64px < est * 0.72): falls back to tightened CJK estimate + 8px
    const gStub = new SpyDebutGraphics();
    drawAshlingDebutTextBackingStrips(gStub, view, WORLD_WIDTH, 1, false, 64, 64);
    expect(gStub.rects).toHaveLength(2);
    expect(gStub.rects[0]!.w).toBeCloseTo(133.5 + 8, 6);
    expect(gStub.rects[1]!.w).toBeCloseTo(183 + 8, 6);

    // 3. Omitted measured widths (0, 0): identical to tightened CJK estimate + 8px
    const gZero = new SpyDebutGraphics();
    drawAshlingDebutTextBackingStrips(gZero, view, WORLD_WIDTH, 1, false, 0, 0);
    expect(gZero.rects).toEqual(gStub.rects);

    // 4. Wider measured widths (>= est): honors measured width + 8px without clipping glyphs
    const gWide = new SpyDebutGraphics();
    drawAshlingDebutTextBackingStrips(gWide, view, WORLD_WIDTH, 1, false, 152, 214);
    expect(gWide.rects).toHaveLength(2);
    expect(gWide.rects[0]!.w).toBeCloseTo(152 + 8, 6);
    expect(gWide.rects[1]!.w).toBeCloseTo(214 + 8, 6);
  });
});
