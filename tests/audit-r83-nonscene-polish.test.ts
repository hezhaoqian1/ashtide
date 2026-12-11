import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { ASHLING_DEBUT_BY_TIDE } from '../src/data/ashlingsExpansion';
import {
  ASHLING_DEBUT_BACKDROP_HEX,
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_HOLD_MS,
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_TOTAL_MS,
  AshlingDebutBannerController,
  drawAshlingDebutBannerPlate,
  type AshlingDebutGraphicsLike,
} from '../src/render/ashlingDebut';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config';
import type { DamageNumberItem } from '../src/render/damageNumbers';
import { PALETTE } from '../src/render/palette';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers';
import {
  CLIMAX_OUTRO_BANNER_PLATE_HEX,
  CLIMAX_OUTRO_CREST_TRIM_FLASH_HEX,
  CLIMAX_OUTRO_CREST_TRIM_STEADY_HEX,
  CLIMAX_OUTRO_DAWN_FLASH_HEX,
  CLIMAX_OUTRO_DAWN_MOTE_COUNT,
  CLIMAX_OUTRO_DAWN_STEADY_HEX,
  CLIMAX_OUTRO_VEIL_BG_HEX,
  ClimaxVictoryOutroController,
  drawClimaxTideRecede,
  drawClimaxVictoryCrest,
  type VictoryOutroGraphicsLike,
} from '../src/render/victoryOutro';

// ---------------------------------------------------------------------------
// Shared color / luminance helpers (exact float + 8-bit sRGB compositing)
// ---------------------------------------------------------------------------

function srgbToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function hexLuminance(hex: number): number {
  return rgbLuminance((hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff);
}

function blendFloatLum(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  return rgbLuminance(fr * a + br * (1 - a), fg * a + bg * (1 - a), fb * a + bb * (1 - a));
}

function blend8BitLum(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  return rgbLuminance(
    Math.round(fr * a + br * (1 - a)),
    Math.round(fg * a + bg * (1 - a)),
    Math.round(fb * a + bb * (1 - a)),
  );
}

// ---------------------------------------------------------------------------
// Recording Graphics mocks
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class RecordingDebutGraphics implements AshlingDebutGraphicsLike {
  public curColor = 0;
  public curAlpha = 1;
  public rects: RecordedRect[] = [];
  public strokePathCalls = 0;

  public fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, width: number, height: number): this {
    this.rects.push({
      color: this.curColor,
      alpha: this.curAlpha,
      x,
      y,
      w: width,
      h: height,
    });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

interface RecordedOutroCall {
  readonly kind: 'rect' | 'tri';
  readonly color: number;
  readonly alpha: number;
  readonly coords: readonly number[];
}

class RecordingOutroGraphics implements VictoryOutroGraphicsLike {
  public curColor = 0;
  public curAlpha = 1;
  public calls: RecordedOutroCall[] = [];
  public strokePathCalls = 0;

  public fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, width: number, height: number): this {
    this.calls.push({
      kind: 'rect',
      color: this.curColor,
      alpha: this.curAlpha,
      coords: [x, y, width, height],
    });
    return this;
  }

  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.calls.push({
      kind: 'tri',
      color: this.curColor,
      alpha: this.curAlpha,
      coords: [x0, y0, x1, y1, x2, y2],
    });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

interface RecordedPhaserTri {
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

interface RecordedPhaserPathOp {
  readonly order: number;
  readonly kind: 'fill' | 'stroke';
  readonly color: number;
  readonly alpha: number;
  readonly width: number;
  readonly points: ReadonlyArray<readonly [number, number]>;
}

class RecordingPhaserGraphics {
  public fillColor = 0;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0;
  public lineAlpha = 1;
  public seq = 0;
  public triangles: RecordedPhaserTri[] = [];
  public pathOps: RecordedPhaserPathOp[] = [];
  public strokePathCalls = 0;
  private curPoints: Array<readonly [number, number]> = [];
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  constructor(webglFastPath: boolean) {
    if (webglFastPath) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.seq += 1;
        this.triangles.push({
          order: this.seq,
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
      };
    }
  }

  public setDepth(): this {
    return this;
  }

  public clear(): this {
    this.seq = 0;
    this.triangles.length = 0;
    this.pathOps.length = 0;
    this.strokePathCalls = 0;
    this.curPoints = [];
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color >>> 0;
    this.lineAlpha = alpha;
    return this;
  }

  public beginPath(): this {
    this.curPoints = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.curPoints.push([x, y]);
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.curPoints.push([x, y]);
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.seq += 1;
    this.pathOps.push({
      order: this.seq,
      kind: 'fill',
      color: this.fillColor,
      alpha: this.fillAlpha,
      width: 0,
      points: this.curPoints.slice(),
    });
    return this;
  }

  public strokePath(): this {
    this.seq += 1;
    this.strokePathCalls += 1;
    this.pathOps.push({
      order: this.seq,
      kind: 'stroke',
      color: this.lineColor,
      alpha: this.lineAlpha,
      width: this.lineWidth,
      points: this.curPoints.slice(),
    });
    return this;
  }

  public destroy(): void {}
}

class StubPhaserText {
  public style: { resolution: number; getTextMetrics: () => { ascent: number; descent: number; fontSize: number } } = {
    resolution: 1,
    getTextMetrics: () => ({ ascent: 18, descent: 6, fontSize: 24 }),
  };
  public frame = { source: { resolution: 1 } };

  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setVisible(): this {
    return this;
  }
  public setPosition(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setAlpha(): this {
    return this;
  }
  public setText(): this {
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public setShadow(): this {
    return this;
  }
  public setResolution(res: number): this {
    this.style.resolution = res;
    return this;
  }
  public destroy(): void {}
}

function createMockDamageScene(webglFastPath: boolean): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingPhaserGraphics;
  readonly critGfx: RecordingPhaserGraphics;
} {
  const baseGfx = new RecordingPhaserGraphics(webglFastPath);
  const critGfx = new RecordingPhaserGraphics(webglFastPath);
  let gfxCount = 0;

  const scene = {
    game: {
      config: { resolution: 1 },
      renderer: { type: webglFastPath ? 2 : 1 },
    },
    scale: {
      displayScale: { x: 1, y: 1 },
    },
    textures: {},
    add: {
      graphics: () => {
        const g = gfxCount === 0 ? baseGfx : critGfx;
        gfxCount += 1;
        return g;
      },
      text: () => new StubPhaserText(),
    },
  } as unknown as Phaser.Scene;

  return { scene, baseGfx, critGfx };
}

function makeCritItem(id: number, overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id,
    text: '148',
    damage: 148,
    tier: 'crit',
    x: 270,
    y: 340,
    originX: 252,
    originY: 360,
    ageMs: 40,
    lifetimeMs: 720,
    alpha: 1,
    scale: 1,
    fontSizePx: 28,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.stroke,
    targetId: null,
    comboIndex: 0,
    boxWidth: 80,
    boxHeight: 36,
    tiltRad: 0,
    slashAlpha: 0.9,
    ...overrides,
  };
}

// ===========================================================================
// 1. [R83-F5 · P1] src/render/ashlingDebut.ts
// ===========================================================================

describe('R83-F5 [P1]: ashlingDebut 1%-step monotonicity across all 6 expansion Ashlings & reducedMotion suppression', () => {
  const AUDIT_BACKGROUNDS = [
    ASHLING_DEBUT_BACKDROP_HEX, // 0x0c0f15
    0x07090d,
    0x181c23,
    0x25282f,
    0x333845,
  ] as const;

  it('guarantees zero raw, float, and 8-bit composited luminance inversions across all 101 steps (0%..100%) for all 6 Ashlings (including ASH_WARDER 0x38a89d->0x2dd4bf & FLARE_SKITTER 0xd99226->0xfbbf24) with exact endpoints and |ΔL(0%->1%)| < 0.03', () => {
    const debutEntries = Object.values(ASHLING_DEBUT_BY_TIDE);
    expect(debutEntries.length).toBe(6);

    for (const meta of debutEntries) {
      const ctrl = new AshlingDebutBannerController();
      expect(ctrl.onTideEntered(meta.debutTide, false)).toBe(true);
      ctrl.update(ASHLING_DEBUT_FADE_IN_MS); // full hold alpha = 1
      const view = ctrl.getViewState();
      expect(view.active).toBe(true);
      expect(view.alpha).toBeCloseTo(1, 6);

      const sampled: Array<{
        readonly pct: number;
        readonly color: number;
        readonly barAlpha: number;
        readonly borderAlpha: number;
      }> = [];

      for (let pct = 0; pct <= 100; pct += 1) {
        const f = pct / 100;
        const g = new RecordingDebutGraphics();
        drawAshlingDebutBannerPlate(g, view, 540, pct > 0, f);
        expect(g.strokePathCalls, `${meta.ashlingId} pct=${pct}: zero strokePath`).toBe(0);
        // [0]=backdrop, [1]=5px left bar, [2..4]=top/bottom borders + right cap
        expect(g.rects.length).toBe(5);
        const leftBar = g.rects[1]!;
        const topBorder = g.rects[2]!;
        expect(leftBar.color).toBe(topBorder.color);
        sampled.push({
          pct,
          color: leftBar.color,
          barAlpha: leftBar.alpha,
          borderAlpha: topBorder.alpha,
        });
      }

      // Exact 0% and 100% endpoints
      expect(sampled[0]!.color, `${meta.ashlingId}: exact 0% endpoint`).toBe(meta.steadyAccentHex);
      expect(sampled[100]!.color, `${meta.ashlingId}: exact 100% endpoint`).toBe(meta.accentHex);

      // |ΔL(0%->1%)| < 0.03 and |ΔL(99%->100%)| < 0.03
      expect(
        Math.abs(hexLuminance(sampled[1]!.color) - hexLuminance(sampled[0]!.color)),
        `${meta.ashlingId}: |ΔL(0%->1%)| < 0.03`,
      ).toBeLessThan(0.03);
      expect(
        Math.abs(hexLuminance(sampled[100]!.color) - hexLuminance(sampled[99]!.color)),
        `${meta.ashlingId}: |ΔL(99%->100%)| < 0.03`,
      ).toBeLessThan(0.03);

      // Strict monotonicity across all 101 steps: raw, float-composited, and 8-bit composited
      for (let pct = 1; pct <= 100; pct += 1) {
        const prev = sampled[pct - 1]!;
        const curr = sampled[pct]!;

        const prevRaw = hexLuminance(prev.color);
        const currRaw = hexLuminance(curr.color);
        expect(
          currRaw,
          `${meta.ashlingId} raw inversion at ${pct - 1}%->${pct}% (#${prev.color.toString(16)}->#${curr.color.toString(16)})`,
        ).toBeGreaterThanOrEqual(prevRaw - 1e-12);

        for (const bg of AUDIT_BACKGROUNDS) {
          expect(
            blendFloatLum(curr.color, curr.barAlpha, bg),
            `${meta.ashlingId} bar float inversion at ${pct - 1}%->${pct}% over #${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(blendFloatLum(prev.color, prev.barAlpha, bg) - 1e-12);

          expect(
            blend8BitLum(curr.color, curr.barAlpha, bg),
            `${meta.ashlingId} bar 8-bit inversion at ${pct - 1}%->${pct}% over #${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(blend8BitLum(prev.color, prev.barAlpha, bg) - 1e-12);

          expect(
            blendFloatLum(curr.color, curr.borderAlpha, bg),
            `${meta.ashlingId} border float inversion at ${pct - 1}%->${pct}% over #${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(blendFloatLum(prev.color, prev.borderAlpha, bg) - 1e-12);

          expect(
            blend8BitLum(curr.color, curr.borderAlpha, bg),
            `${meta.ashlingId} border 8-bit inversion at ${pct - 1}%->${pct}% over #${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(blend8BitLum(prev.color, prev.borderAlpha, bg) - 1e-12);
        }
      }
    }
  });

  it('supports backwards-compatible optional reducedMotion suppression (slideOffsetY=0 & effFlash=0) without breaking default slide behavior', () => {
    // 1. Default behavior (reducedMotion omitted): preserves -6 -> 0 -> -4 slide (never invades ASHLING_DEBUT_CLEAR_Y = 124)
    const defaultCtrl = new AshlingDebutBannerController();
    expect(defaultCtrl.onTideEntered(8, false)).toBe(true);
    expect(defaultCtrl.getViewState().slideOffsetY).toBeCloseTo(-6, 5);
    defaultCtrl.update(ASHLING_DEBUT_FADE_IN_MS);
    expect(defaultCtrl.getViewState().slideOffsetY).toBeCloseTo(0, 5);
    defaultCtrl.update(ASHLING_DEBUT_HOLD_MS + 190);
    expect(defaultCtrl.getViewState().slideOffsetY).toBeLessThan(-1);

    // 2. Controller reducedMotion === true: slideOffsetY === 0 across entire lifecycle (fade-in, hold, fade-out)
    const rmCtrl = new AshlingDebutBannerController();
    const baseRef = rmCtrl.getViewState();
    rmCtrl.setReducedMotion(true);
    expect(rmCtrl.onTideEntered(8, false)).toBe(true);
    expect(rmCtrl.getViewState()).toBe(baseRef);
    expect(rmCtrl.getViewState().slideOffsetY).toBe(0);
    expect(rmCtrl.getViewState().plateY).toBe(ASHLING_DEBUT_PLATE_BASE_Y);

    for (const dt of [40, 60, 60, 1000, ASHLING_DEBUT_HOLD_MS - 1000 + 190, 180]) {
      rmCtrl.update(dt, { reducedMotion: true });
      const st = rmCtrl.getViewState();
      expect(st).toBe(baseRef);
      if (st.active) {
        expect(st.slideOffsetY).toBe(0);
        expect(st.plateY).toBe(ASHLING_DEBUT_PLATE_BASE_Y);
      }
    }
    rmCtrl.update(ASHLING_DEBUT_TOTAL_MS, true);
    expect(rmCtrl.getViewState().active).toBe(false);

    // 3. drawAshlingDebutBannerPlate(..., true) clamps effFlash=0 and strips slideOffsetY even on an un-suppressed view
    const slidingCtrl = new AshlingDebutBannerController();
    expect(slidingCtrl.onTideEntered(8, false)).toBe(true);
    const slidingView = slidingCtrl.getViewState();
    expect(slidingView.slideOffsetY).toBeCloseTo(-6, 5);

    const gRm = new RecordingDebutGraphics();
    drawAshlingDebutBannerPlate(gRm, slidingView, 540, true, 1.0, true);
    expect(gRm.strokePathCalls).toBe(0);
    expect(gRm.rects.length).toBe(5);
    // Backdrop & left bar positioned at base Y (zero slide) and steady accent hex (effFlash = 0)
    expect(gRm.rects[0]!.y).toBe(ASHLING_DEBUT_PLATE_BASE_Y);
    expect(gRm.rects[1]!.y).toBe(ASHLING_DEBUT_PLATE_BASE_Y);
    expect(gRm.rects[1]!.color).toBe(slidingView.steadyAccentHex);
    expect(gRm.rects[1]!.alpha).toBeCloseTo(0.86 * slidingView.alpha, 6);
    expect(gRm.rects[2]!.color).toBe(slidingView.steadyAccentHex);
    expect(gRm.rects[2]!.alpha).toBeCloseTo(0.78 * slidingView.alpha, 6);
  });
});

// ===========================================================================
// 2. [R83-F6 · P2] src/render/victoryOutro.ts
// ===========================================================================

describe('R83-F6 [P2]: victoryOutro 1%-step monotonicity (crest + Act 2 banner/dawn) & Act 3 reducedMotion mote freeze', () => {
  const VO_BACKGROUNDS = [
    CLIMAX_OUTRO_VEIL_BG_HEX, // 0x07090d
    CLIMAX_OUTRO_BANNER_PLATE_HEX, // 0x0d1017
    0x161922,
    0x25282f,
    0x333845,
  ] as const;

  it('guarantees zero raw, float, and 8-bit composited luminance inversions across all 101 steps (0%..100%) in drawClimaxVictoryCrest & drawClimaxTideRecede with exact endpoints and |ΔL(0%->1%)| < 0.03', () => {
    // 2A. drawClimaxVictoryCrest over #07090d, #161922, #25282f
    const crestCallsByPct: RecordedOutroCall[][] = [];
    for (let pct = 0; pct <= 100; pct += 1) {
      const g = new RecordingOutroGraphics();
      drawClimaxVictoryCrest(g, {
        alpha: 1,
        visualTimeMs: 310,
        accessibility: {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
        },
      });
      expect(g.strokePathCalls).toBe(0);
      expect(g.calls.length).toBeGreaterThan(20);
      crestCallsByPct.push(g.calls);
    }

    // Exact 0% and 100% trim endpoints
    const crestTrimAt0 = crestCallsByPct[0]![0]!.color;
    const crestTrimAt100 = crestCallsByPct[100]![0]!.color;
    expect(crestTrimAt0).toBe(CLIMAX_OUTRO_CREST_TRIM_STEADY_HEX);
    expect(crestTrimAt100).toBe(CLIMAX_OUTRO_CREST_TRIM_FLASH_HEX);

    for (let pct = 1; pct <= 100; pct += 1) {
      const prevCalls = crestCallsByPct[pct - 1]!;
      const currCalls = crestCallsByPct[pct]!;
      expect(currCalls.length).toBe(prevCalls.length);

      for (let i = 0; i < currCalls.length; i += 1) {
        const pc = prevCalls[i]!;
        const cc = currCalls[i]!;
        expect(
          hexLuminance(cc.color),
          `crest call[${i}] raw inversion at ${pct - 1}%->${pct}% (#${pc.color.toString(16)}->#${cc.color.toString(16)})`,
        ).toBeGreaterThanOrEqual(hexLuminance(pc.color) - 1e-12);

        if (pct === 1 || pct === 100) {
          expect(Math.abs(hexLuminance(cc.color) - hexLuminance(pc.color))).toBeLessThan(0.03);
        }

        for (const bg of VO_BACKGROUNDS) {
          expect(
            blendFloatLum(cc.color, cc.alpha, bg),
            `crest call[${i}] float inversion at ${pct - 1}%->${pct}% over #${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(blendFloatLum(pc.color, pc.alpha, bg) - 1e-12);

          expect(
            blend8BitLum(cc.color, cc.alpha, bg),
            `crest call[${i}] 8-bit inversion at ${pct - 1}%->${pct}% over #${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(blend8BitLum(pc.color, pc.alpha, bg) - 1e-12);
        }
      }
    }

    // 2B. drawClimaxTideRecede Act 2 banner & dawn wash over #0d1017 & #07090d (t=2400ms, full banner hold)
    const act2CallsByPct: RecordedOutroCall[][] = [];
    const washColorsByPct: number[] = [];
    for (let pct = 0; pct <= 100; pct += 1) {
      const a11y = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: pct > 0,
        flashIntensity: pct / 100,
      };
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, a11y);
      const snap = ctrl.update(2400, a11y);
      washColorsByPct.push(snap.dawnWashColor);

      const g = new RecordingOutroGraphics();
      drawClimaxTideRecede(g, snap, a11y);
      expect(g.strokePathCalls).toBe(0);
      act2CallsByPct.push(g.calls);
    }

    expect(washColorsByPct[0]).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);
    expect(washColorsByPct[100]).toBe(CLIMAX_OUTRO_DAWN_FLASH_HEX);
    expect(Math.abs(hexLuminance(washColorsByPct[1]!) - hexLuminance(washColorsByPct[0]!))).toBeLessThan(0.03);

    for (let pct = 1; pct <= 100; pct += 1) {
      const prevCalls = act2CallsByPct[pct - 1]!;
      const currCalls = act2CallsByPct[pct]!;
      expect(currCalls.length).toBe(prevCalls.length);
      for (let i = 0; i < currCalls.length; i += 1) {
        const pc = prevCalls[i]!;
        const cc = currCalls[i]!;
        // Skip constant dark obsidian banner plate & receding ash curtain
        if (
          cc.color === CLIMAX_OUTRO_BANNER_PLATE_HEX ||
          cc.color === 0x161922 ||
          cc.color === 0x14171f ||
          cc.color === 0x2a2f3a ||
          cc.color === 0x1e222b
        ) {
          continue;
        }
        expect(
          hexLuminance(cc.color),
          `Act 2 call[${i}] raw inversion at ${pct - 1}%->${pct}% (#${pc.color.toString(16)}->#${cc.color.toString(16)})`,
        ).toBeGreaterThanOrEqual(hexLuminance(pc.color) - 1e-12);

        for (const bg of [CLIMAX_OUTRO_VEIL_BG_HEX, CLIMAX_OUTRO_BANNER_PLATE_HEX] as const) {
          expect(
            blendFloatLum(cc.color, cc.alpha, bg),
            `Act 2 call[${i}] float inversion at ${pct - 1}%->${pct}% over #${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(blendFloatLum(pc.color, pc.alpha, bg) - 1e-12);

          expect(
            blend8BitLum(cc.color, cc.alpha, bg),
            `Act 2 call[${i}] 8-bit inversion at ${pct - 1}%->${pct}% over #${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(blend8BitLum(pc.color, pc.alpha, bg) - 1e-12);
        }
      }
    }
  });

  it('freezes Act 3 mote drift and ambient/crest oscillations under optional reducedMotion while preserving default motion', () => {
    // 1. Default (reducedMotion omitted): Act 3 motes rise & drift across time
    const defaultCtrl = new ClimaxVictoryOutroController();
    defaultCtrl.start(true, DEFAULT_ACCESSIBILITY);
    defaultCtrl.update(3800, DEFAULT_ACCESSIBILITY);
    const defaultPos0 = defaultCtrl.getSnapshot().motes.map((m) => ({ x: m.x, y: m.y }));
    defaultCtrl.update(800, DEFAULT_ACCESSIBILITY);
    const defaultPos1 = defaultCtrl.getSnapshot().motes.map((m) => ({ x: m.x, y: m.y }));
    const movedCount = defaultPos0.filter(
      (p, idx) => Math.abs(p.y - defaultPos1[idx]!.y) > 1 || Math.abs(p.x - defaultPos1[idx]!.x) > 0.1,
    ).length;
    expect(movedCount).toBe(CLIMAX_OUTRO_DAWN_MOTE_COUNT);

    // 2. reducedMotion === true: Act 3 motes stay completely frozen across arbitrary elapsed times
    const rmA11y = { ...DEFAULT_ACCESSIBILITY, reducedMotion: true };
    const rmCtrl = new ClimaxVictoryOutroController();
    const baseSnap = rmCtrl.getSnapshot();
    const baseMoteRefs = baseSnap.motes.slice();

    rmCtrl.start(true, rmA11y);
    rmCtrl.update(3800, rmA11y); // Act 3 settled
    expect(rmCtrl.getSnapshot().act).toBe('settlement');
    expect(rmCtrl.getSnapshot().activeMoteCount).toBe(CLIMAX_OUTRO_DAWN_MOTE_COUNT);

    const frozenMotes0 = rmCtrl.getSnapshot().motes.map((m) => ({
      x: m.x,
      y: m.y,
      alpha: m.alpha,
      visible: m.visible,
    }));
    const frozenWash0 = rmCtrl.getSnapshot().dawnWashAlpha;
    const draw0 = new RecordingOutroGraphics();
    drawClimaxTideRecede(draw0, rmCtrl.getSnapshot(), rmA11y);

    // Advance by 600ms, 1500ms, 4000ms (including omitted-arg update preserving reducedMotion)
    for (const step of [
      { dt: 600, passA11y: true },
      { dt: 1500, passA11y: false },
      { dt: 4000, passA11y: true },
    ] as const) {
      const snap = step.passA11y ? rmCtrl.update(step.dt, rmA11y) : rmCtrl.update(step.dt);
      expect(snap).toBe(baseSnap);
      for (let i = 0; i < CLIMAX_OUTRO_DAWN_MOTE_COUNT; i += 1) {
        expect(snap.motes[i]).toBe(baseMoteRefs[i]);
        expect(snap.motes[i]!.x, `mote[${i}].x frozen`).toBe(frozenMotes0[i]!.x);
        expect(snap.motes[i]!.y, `mote[${i}].y frozen`).toBe(frozenMotes0[i]!.y);
        expect(snap.motes[i]!.alpha, `mote[${i}].alpha frozen`).toBe(frozenMotes0[i]!.alpha);
        expect(snap.motes[i]!.visible).toBe(frozenMotes0[i]!.visible);
      }
      expect(snap.dawnWashAlpha).toBe(frozenWash0);

      const drawN = new RecordingOutroGraphics();
      drawClimaxTideRecede(drawN, snap, rmA11y);
      expect(drawN.calls).toEqual(draw0.calls);

      // R2 P2-1: 2-arg drawClimaxTideRecede(g, snap) must honor frozen snapshot.dawnWashAlpha (zero 0.65/0.75Hz pulse leak)
      const draw2Arg = new RecordingOutroGraphics();
      drawClimaxTideRecede(draw2Arg, snap);
      expect(draw2Arg.calls).toEqual(draw0.calls);
    }

    // R2 P2-2: 3-arg reducedMotion override on a non-RM snapshot at a wrap-seam (!mote.visible) keeps all 18 motes rendered without blinking out
    const wrapCtrl = new ClimaxVictoryOutroController();
    wrapCtrl.start(true, DEFAULT_ACCESSIBILITY);
    const wrapSnap = wrapCtrl.update(11647.5, DEFAULT_ACCESSIBILITY);
    expect(wrapSnap.act).toBe('settlement');
    expect(wrapSnap.motes[0]!.visible).toBe(false);
    const drawWrapOverride = new RecordingOutroGraphics();
    drawClimaxTideRecede(drawWrapOverride, wrapSnap, rmA11y);
    expect(drawWrapOverride.calls).toEqual(draw0.calls);

    // 3. drawClimaxVictoryCrest halo pulse freezes under reducedMotion, while explicit reducedMotion:false overrides accessibility.reducedMotion:true
    const crestA = new RecordingOutroGraphics();
    const crestB = new RecordingOutroGraphics();
    drawClimaxVictoryCrest(crestA, { visualTimeMs: 0, accessibility: rmA11y });
    drawClimaxVictoryCrest(crestB, { visualTimeMs: 294, accessibility: rmA11y });
    expect(crestA.calls).toEqual(crestB.calls);

    const crestOverrideA = new RecordingOutroGraphics();
    const crestOverrideB = new RecordingOutroGraphics();
    drawClimaxVictoryCrest(crestOverrideA, { visualTimeMs: 0, reducedMotion: false, accessibility: rmA11y });
    drawClimaxVictoryCrest(crestOverrideB, { visualTimeMs: 294, reducedMotion: false, accessibility: rmA11y });
    expect(crestOverrideA.calls).not.toEqual(crestOverrideB.calls);

    // 4. Act 2 banner slideOffsetY also zeroes under reducedMotion
    const act2RmCtrl = new ClimaxVictoryOutroController();
    act2RmCtrl.start(true, rmA11y);
    const act2Snap = act2RmCtrl.update(1620, rmA11y);
    expect(act2Snap.act).toBe('tide_recede');
    expect(act2Snap.banner.slideOffsetY).toBe(0);

    // 5. reset() clears reducedMotion back to false
    rmCtrl.reset();
    rmCtrl.start(true);
    rmCtrl.update(3800);
    const yBefore = rmCtrl.getSnapshot().motes[0]!.y;
    rmCtrl.update(500);
    expect(rmCtrl.getSnapshot().motes[0]!.y).not.toBe(yBefore);
  });
});

// ===========================================================================
// 3. [R83-F7 · P2] src/render/phaserDamageNumbers.ts (drawCritBackdrop 2-Pass)
// ===========================================================================

describe('R83-F7 [P2]: PhaserDamageNumberRenderer drawCritBackdrop strict 2-Pass (all dark backings before all bright foregrounds)', () => {
  const COLOR_STROKE = Number.parseInt(PALETTE.damageNumber.stroke.slice(1), 16); // 0x0e1116
  const COLOR_CRIT_PLATE_BG = Number.parseInt(PALETTE.damageNumber.critPlateBg.slice(1), 16); // 0x120d0a
  const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16); // 0xffe066
  const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16); // 0xff6b2b

  it('paints ALL Pass-1 dark backings & plate fill strictly BEFORE ALL Pass-2 bright gold/orange foregrounds on WebGL with zero strokePath and exact geometry/color parity', () => {
    for (const cfg of [
      { flash: 0, scale: 1, alpha: 1, tiltRad: 0 },
      { flash: 0.5, scale: 1.2, alpha: 0.75, tiltRad: -0.08 },
      { flash: 1, scale: 1, alpha: 1, tiltRad: 0 },
    ] as const) {
      const { scene, baseGfx, critGfx } = createMockDamageScene(true);
      const renderer = new PhaserDamageNumberRenderer(scene, 4);
      const crit = makeCritItem(8301, {
        scale: cfg.scale,
        alpha: cfg.alpha,
        tiltRad: cfg.tiltRad,
      });
      renderer.render([crit], [], cfg.flash);

      expect(baseGfx.strokePathCalls).toBe(0);
      expect(critGfx.strokePathCalls).toBe(0);

      const tris = critGfx.triangles;
      // 6 plate contour + 6 plate fill + 2 TR gleam back + 2 BL gleam back + 2 tab back = 18 Pass-1 tris
      // 16 gold border + 2 energy bar + 2 TR gleam fg + 2 BL gleam fg + 2 tab fill + 2 tab gold top = 26 Pass-2 tris
      expect(tris.length).toBe(44);

      const pass1Tris = tris.filter(
        (t) => t.color === COLOR_STROKE || t.color === COLOR_CRIT_PLATE_BG,
      );
      const pass2Tris = tris.filter(
        (t) => t.color === COLOR_CRIT_GOLD || t.color === COLOR_CRIT_ACCENT,
      );

      expect(pass1Tris.length, 'exact Pass-1 triangle count (plate contour + fill + 2 gleam backs + tab back)').toBe(18);
      expect(pass2Tris.length, 'exact Pass-2 triangle count (gold border + energy bar + 2 gleam fgs + tab fill + tab gold top)').toBe(26);

      const maxPass1Order = Math.max(...pass1Tris.map((t) => t.order));
      const minPass2Order = Math.min(...pass2Tris.map((t) => t.order));
      expect(
        maxPass1Order,
        `strict 2-Pass violation (flash=${cfg.flash}): max Pass-1 dark backing order (${maxPass1Order}) MUST be < min Pass-2 bright foreground order (${minPass2Order})`,
      ).toBeLessThan(minPass2Order);

      // Verify all 3 formerly-late dark backings are now strictly in Pass 1:
      // 1. Gleam dark backings (0x0e1116 @ 0.88 * alpha): 4 triangles (2 TR + 2 BL)
      const gleamBackTris = pass1Tris.filter(
        (t) => t.color === COLOR_STROKE && Math.abs(t.alpha - 0.88 * cfg.alpha) < 1e-5,
      );
      expect(gleamBackTris.length).toBe(4);

      // 2. Plate outer dark contour (6 tris) + tab dark backing (2 tris) = 8 triangles @ 0.90 * alpha
      const contourBackTris = pass1Tris.filter(
        (t) => t.color === COLOR_STROKE && Math.abs(t.alpha - 0.9 * cfg.alpha) < 1e-5,
      );
      expect(contourBackTris.length).toBe(8);

      // 3. Plate obsidian fill = 6 triangles @ 0.72 * alpha
      const plateFillTris = pass1Tris.filter(
        (t) => t.color === COLOR_CRIT_PLATE_BG && Math.abs(t.alpha - 0.72 * cfg.alpha) < 1e-5,
      );
      expect(plateFillTris.length).toBe(6);

      // Verify Pass-2 foregrounds remain intact (gold border 16 + tab gold top 2 + TR gleam fg 2 = 20 gold tris; energy bar 2 + BL gleam fg 2 + tab fill 2 = 6 accent tris)
      expect(pass2Tris.filter((t) => t.color === COLOR_CRIT_GOLD).length).toBe(20);
      expect(pass2Tris.filter((t) => t.color === COLOR_CRIT_ACCENT).length).toBe(6);

      renderer.destroy();
    }
  });

  it('enforces strict 2-Pass ordering on Canvas2D fallback as well (all dark fills/backing strokes before all bright foregrounds)', () => {
    const { scene, critGfx } = createMockDamageScene(false);
    const renderer = new PhaserDamageNumberRenderer(scene, 4);
    renderer.render([makeCritItem(8302, { alpha: 1, scale: 1, tiltRad: 0 })], [], 1);

    const pass1Ops = critGfx.pathOps.filter(
      (op) => op.color === COLOR_STROKE || op.color === COLOR_CRIT_PLATE_BG,
    );
    const pass2Ops = critGfx.pathOps.filter(
      (op) => op.color === COLOR_CRIT_GOLD || op.color === COLOR_CRIT_ACCENT,
    );

    // Pass 1: plate contour fill + plate obsidian fill + 2 gleam backing strokes + tab dark contour fill = 5 ops
    expect(pass1Ops.length).toBe(5);
    // Pass 2: plate gold border stroke + energy bar fill + 2 gleam fg strokes + tab fill + tab gold top stroke = 6 ops
    expect(pass2Ops.length).toBe(6);

    const maxPass1Order = Math.max(...pass1Ops.map((op) => op.order));
    const minPass2Order = Math.min(...pass2Ops.map((op) => op.order));
    expect(maxPass1Order).toBeLessThan(minPass2Order);

    // Gold border stroke still traces the full 8-vertex chamfered plate
    const goldBorderOp = pass2Ops.find(
      (op) => op.kind === 'stroke' && op.color === COLOR_CRIT_GOLD && op.points.length === 8,
    );
    expect(goldBorderOp).toBeDefined();

    renderer.destroy();
  });

  it('keeps all 3 patched source files strictly compliant with project hygiene & zero-GC redlines', () => {
    const forbiddenTokenRe = new RegExp(
      '(?:^|[^a-z])w' + 'aves?(?:[^a-z]|$)|\\bz' + 'ombies?\\b|僵' + '尸|丧' + '尸',
      'i',
    );
    const targets = [
      'src/render/ashlingDebut.ts',
      'src/render/victoryOutro.ts',
      'src/render/phaserDamageNumbers.ts',
    ] as const;

    for (const rel of targets) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(src, `${rel}: zero forbidden tokens`).not.toMatch(forbiddenTokenRe);
      expect(src, `${rel}: zero TS any/@ts-/eslint-disable`).not.toMatch(
        /(?::\s*any\b|\bas\s+any\b|<any>\b)|@ts-|eslint-disable/,
      );
      expect(src, `${rel}: zero Math.random / console.log`).not.toMatch(
        /\bMath\s*\.\s*random\b|\bconsole\s*\.\s*log\b/,
      );
    }
  });
});
