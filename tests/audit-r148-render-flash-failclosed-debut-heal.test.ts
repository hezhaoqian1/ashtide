import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import {
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_HOLD_MS,
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_PLATE_HEIGHT,
  ASHLING_DEBUT_TOTAL_MS,
  AshlingDebutBannerController,
} from '../src/render/ashlingDebut.ts';
import {
  drawElectricFilament,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { PALETTE } from '../src/render/palette.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';

const HIGHWAY_BOUNDS: ClipBoundsRect = {
  minX: 70,
  maxX: 470,
  minY: 120,
  maxY: 740,
};

const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16);
const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16);
const COLOR_CRIT_SPARK_CORE = Number.parseInt(PALETTE.damageNumber.crit.slice(1), 16);

// ---------------------------------------------------------------------------
// Recording Spies (strict typed, `--erasableSyntaxOnly` compliant)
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

interface RecordedStroke {
  readonly lineWidth: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly { readonly x: number; readonly y: number }[];
}

interface RecordedRect {
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class FilamentGraphicsSpy implements ProceduralGraphicsLike {
  readonly triangles: RecordedTriangle[] = [];
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  private checkFinite(...values: number[]): void {
    for (let i = 0; i < values.length; i += 1) {
      if (!Number.isFinite(values[i])) {
        this.nonFiniteArgs += 1;
      }
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.checkFinite(lineWidth, color, alpha);
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h, this.fillColor, this.fillAlpha);
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.checkFinite(x0, y0, x1, y1, x2, y2, this.fillColor, this.fillAlpha);
    this.triangles.push({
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

  moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    return this;
  }

  lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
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
}

class DamageGraphicsSpy {
  readonly triangles: RecordedTriangle[] = [];
  readonly strokes: RecordedStroke[] = [];
  readonly rects: RecordedRect[] = [];
  nonFiniteArgs = 0;

  fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private strokeWidth = 1;
  private strokeColor = 0xffffff;
  private strokeAlpha = 1;
  private pathPoints: Array<{ readonly x: number; readonly y: number }> = [];

  constructor(withFastTriangle: boolean) {
    if (withFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.recordFinite(x0, y0, x1, y1, x2, y2, this.fillColor, this.fillAlpha);
        this.triangles.push({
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

  private recordFinite(...values: number[]): void {
    for (let i = 0; i < values.length; i += 1) {
      if (!Number.isFinite(values[i])) {
        this.nonFiniteArgs += 1;
      }
    }
  }

  clear(): this {
    this.triangles.length = 0;
    this.strokes.length = 0;
    this.rects.length = 0;
    this.pathPoints.length = 0;
    return this;
  }

  setDepth(depth: number): this {
    this.recordFinite(depth);
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.recordFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.recordFinite(lineWidth, color, alpha);
    this.strokeWidth = lineWidth;
    this.strokeColor = color;
    this.strokeAlpha = alpha;
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.recordFinite(x, y, w, h, this.fillColor, this.fillAlpha);
    this.rects.push({
      color: this.fillColor,
      alpha: this.fillAlpha,
      x,
      y,
      w,
      h,
    });
    return this;
  }

  beginPath(): this {
    this.pathPoints = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    this.recordFinite(x, y);
    this.pathPoints.push({ x, y });
    return this;
  }

  lineTo(x: number, y: number): this {
    this.recordFinite(x, y);
    this.pathPoints.push({ x, y });
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.recordFinite(this.fillColor, this.fillAlpha);
    return this;
  }

  strokePath(): this {
    this.recordFinite(this.strokeWidth, this.strokeColor, this.strokeAlpha);
    this.strokes.push({
      lineWidth: this.strokeWidth,
      color: this.strokeColor,
      alpha: this.strokeAlpha,
      points: this.pathPoints.slice(),
    });
    return this;
  }

  destroy(): void {
    // no-op
  }
}

interface MockDamageSceneHandle {
  readonly scene: Phaser.Scene;
  readonly baseGfx: DamageGraphicsSpy;
  readonly critGfx: DamageGraphicsSpy;
  readonly getTextNonFiniteArgs: () => number;
}

function createMockDamageScene(withFastTriangle = true): MockDamageSceneHandle {
  const baseGfx = new DamageGraphicsSpy(withFastTriangle);
  const critGfx = new DamageGraphicsSpy(withFastTriangle);
  let gfxIndex = 0;
  let textNonFiniteArgs = 0;

  const checkTextNums = (...values: number[]): void => {
    for (let i = 0; i < values.length; i += 1) {
      if (!Number.isFinite(values[i])) {
        textNonFiniteArgs += 1;
      }
    }
  };

  const scene = {
    time: { now: 0 },
    add: {
      graphics: () => {
        const g = gfxIndex === 0 ? baseGfx : critGfx;
        gfxIndex += 1;
        return g;
      },
      text: () => {
        const metrics = { ascent: 20, descent: 6, fontSize: 26 };
        return {
          style: {
            resolution: 2,
            metrics,
            setStyle() {
              // no-op
            },
            getTextMetrics() {
              return metrics;
            },
          },
          setOrigin(x: number, y = x) {
            checkTextNums(x, y);
            return this;
          },
          setDepth(depth: number) {
            checkTextNums(depth);
            return this;
          },
          setVisible() {
            return this;
          },
          setPosition(x: number, y: number) {
            checkTextNums(x, y);
            return this;
          },
          setRotation(rad: number) {
            checkTextNums(rad);
            return this;
          },
          setScale(scale: number) {
            checkTextNums(scale);
            return this;
          },
          setAlpha(alpha: number) {
            checkTextNums(alpha);
            return this;
          },
          setResolution(res: number) {
            checkTextNums(res);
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

  return {
    scene,
    baseGfx,
    critGfx,
    getTextNonFiniteArgs: () => textNonFiniteArgs,
  };
}

function makeCritItem(id: number, overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id,
    text: '240',
    damage: 240,
    x: 270,
    y: 340,
    tier: 'crit',
    fontSizePx: 28,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.stroke,
    scale: 1,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: 720,
    targetId: 'boss-1',
    originX: 252,
    originY: 364,
    comboIndex: 0,
    boxWidth: 96,
    boxHeight: 54,
    tiltRad: -0.02,
    slashAlpha: 0.9,
    ...overrides,
  };
}

function makePendingSlash(
  id: number,
  overrides: Partial<PendingImpactSlash> = {},
): PendingImpactSlash {
  return {
    id,
    originX: 252,
    originY: 364,
    targetX: 270,
    targetY: 340,
    alpha: 0.9,
    ...overrides,
  };
}

interface DamageRendererInternals {
  drawCritImpactSlash(
    ox: number,
    oy: number,
    cx: number,
    cy: number,
    slashAlpha: number,
    flashIntensity?: number,
  ): void;
}

interface DebutControllerInternals {
  elapsedMs: number;
  active: boolean;
  activeIsEarlyTide: boolean;
}

// ---------------------------------------------------------------------------
// R148-2 [P2]: drawElectricFilament Flash-OFF 0 Hz strict static freeze
// ---------------------------------------------------------------------------

describe('[R148-2 · P2] drawElectricFilament Flash-OFF 0 Hz static freeze (no 2.5Hz polarity jump)', () => {
  const SAMPLE_TIMES_SEC = [0, 0.15, 0.4, 0.55, 0.8, 1.0, 1.35, 2.6] as const;

  function renderFilament(
    flashEnabled: boolean,
    flashIntensity: number,
    reducedMotion: boolean,
    timeSec: number,
  ): FilamentGraphicsSpy {
    const spy = new FilamentGraphicsSpy();
    drawElectricFilament(spy, {
      x1: 185,
      y1: 420,
      x2: 345,
      y2: 360,
      remainingRatio: 0.75,
      timeSec,
      seed: 47,
      flashEnabled,
      flashIntensity,
      reducedMotion,
      bounds: HIGHWAY_BOUNDS,
    });
    return spy;
  }

  it('freezes strictly at 0 Hz across all timeSec whenever effFlash <= 0 (flashEnabled=false, flashIntensity=0, or fail-closed invalid intensity)', () => {
    const referenceStatic = renderFilament(false, 0, true, 0);
    expect(referenceStatic.triangles.length).toBeGreaterThan(0);
    expect(referenceStatic.nonFiniteArgs).toBe(0);
    expect(referenceStatic.strokePathCalls).toBe(0);

    const flashOffCases: ReadonlyArray<{
      readonly label: string;
      readonly flashEnabled: boolean;
      readonly flashIntensity: number;
    }> = [
      { label: 'flashEnabled=false, intensity=1', flashEnabled: false, flashIntensity: 1 },
      { label: 'flashEnabled=false, intensity=0', flashEnabled: false, flashIntensity: 0 },
      { label: 'flashEnabled=true, intensity=0', flashEnabled: true, flashIntensity: 0 },
      { label: 'flashEnabled=true, intensity=-0.5', flashEnabled: true, flashIntensity: -0.5 },
      { label: 'flashEnabled=true, intensity=NaN', flashEnabled: true, flashIntensity: Number.NaN },
      {
        label: 'flashEnabled=true, intensity=+Infinity',
        flashEnabled: true,
        flashIntensity: Number.POSITIVE_INFINITY,
      },
      {
        label: 'flashEnabled=true, intensity=-Infinity',
        flashEnabled: true,
        flashIntensity: Number.NEGATIVE_INFINITY,
      },
      { label: 'flashEnabled=true, intensity=1e7', flashEnabled: true, flashIntensity: 1e7 },
      { label: 'flashEnabled=true, intensity=1e308', flashEnabled: true, flashIntensity: 1e308 },
    ];

    for (const c of flashOffCases) {
      const baseline = renderFilament(c.flashEnabled, c.flashIntensity, false, SAMPLE_TIMES_SEC[0]);
      expect(baseline.nonFiniteArgs, `${c.label} zero non-finite`).toBe(0);
      expect(baseline.strokePathCalls, `${c.label} zero strokePath`).toBe(0);
      expect(baseline.triangles, `${c.label} matches static reference`).toEqual(
        referenceStatic.triangles,
      );

      for (const t of SAMPLE_TIMES_SEC) {
        const frame = renderFilament(c.flashEnabled, c.flashIntensity, false, t);
        expect(frame.nonFiniteArgs, `${c.label} t=${t} zero non-finite`).toBe(0);
        expect(frame.strokePathCalls, `${c.label} t=${t} zero strokePath`).toBe(0);
        expect(
          frame.triangles,
          `${c.label} t=${t} must stay strictly 0 Hz static without 2.5Hz step jump`,
        ).toEqual(baseline.triangles);
      }
    }
  });

  it('preserves 2.5Hz crackle polarity alternation under Flash-ON (effFlash > 0 && !reducedMotion) and keeps reducedMotion 0 Hz', () => {
    // At t=0.0 -> floor(0 * 2.5) = 0 (even, phaseSign = +1); at t=0.45 -> floor(0.45 * 2.5) = 1 (odd, phaseSign = -1)
    for (const intensity of [0.5, 1.0] as const) {
      const evenFrame = renderFilament(true, intensity, false, 0.0);
      const oddFrame = renderFilament(true, intensity, false, 0.45);
      const nextEvenFrame = renderFilament(true, intensity, false, 0.8);

      expect(evenFrame.nonFiniteArgs).toBe(0);
      expect(oddFrame.nonFiniteArgs).toBe(0);
      expect(evenFrame.triangles.length).toBeGreaterThan(0);
      expect(evenFrame.triangles.length).toBe(oddFrame.triangles.length);
      expect(
        evenFrame.triangles,
        `Flash-ON intensity=${intensity} must keep 2.5Hz polarity toggle between t=0 and t=0.45`,
      ).not.toEqual(oddFrame.triangles);

      // Extract crackle polyline coordinates: t=0.0 and t=0.8 both have phaseSign=+1, while t=0.45 flips geometry
      const coordsOf = (tris: readonly RecordedTriangle[]) =>
        tris.map((tri) => [tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2]);
      expect(coordsOf(evenFrame.triangles)).toEqual(coordsOf(nextEvenFrame.triangles));
      expect(coordsOf(evenFrame.triangles)).not.toEqual(coordsOf(oddFrame.triangles));
    }

    // reducedMotion=true remains strictly 0 Hz even when Flash-ON
    const rmA = renderFilament(true, 1.0, true, 0.0);
    const rmB = renderFilament(true, 1.0, true, 0.45);
    const rmC = renderFilament(true, 1.0, true, 1.35);
    expect(rmA.triangles).toEqual(rmB.triangles);
    expect(rmA.triangles).toEqual(rmC.triangles);
  });
});

// ---------------------------------------------------------------------------
// R148-3 [P2]: PhaserDamageNumberRenderer oversized finite flashIntensity > 1e6 fail-closed
// ---------------------------------------------------------------------------

describe('[R148-3 · P2] PhaserDamageNumberRenderer.render() & drawCritImpactSlash() fail-closed > 1e6 flashIntensity', () => {
  interface RenderSnapshot {
    readonly baseTriangles: readonly RecordedTriangle[];
    readonly baseStrokes: readonly RecordedStroke[];
    readonly baseRects: readonly RecordedRect[];
    readonly critTriangles: readonly RecordedTriangle[];
    readonly critStrokes: readonly RecordedStroke[];
    readonly critRects: readonly RecordedRect[];
    readonly sparkCoreTriangles: readonly RecordedTriangle[];
    readonly sparkCoreStrokes: readonly RecordedStroke[];
    readonly totalNonFiniteArgs: number;
  }

  function runRenderCase(
    mode: 'pendingSlashes' | 'critItems',
    flashArg: { readonly kind: 'omitted' } | { readonly kind: 'value'; readonly value: number | undefined },
    withFastTriangle = true,
  ): RenderSnapshot {
    const mock = createMockDamageScene(withFastTriangle);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 8);
    const items: readonly DamageNumberItem[] = mode === 'critItems' ? [makeCritItem(1)] : [];
    const slashes: readonly PendingImpactSlash[] =
      mode === 'pendingSlashes' ? [makePendingSlash(1)] : [];

    if (flashArg.kind === 'omitted') {
      renderer.render(items, slashes);
    } else {
      renderer.render(items, slashes, flashArg.value);
    }

    const snapshot: RenderSnapshot = {
      baseTriangles: mock.baseGfx.triangles.slice(),
      baseStrokes: mock.baseGfx.strokes.slice(),
      baseRects: mock.baseGfx.rects.slice(),
      critTriangles: mock.critGfx.triangles.slice(),
      critStrokes: mock.critGfx.strokes.slice(),
      critRects: mock.critGfx.rects.slice(),
      sparkCoreTriangles: mock.baseGfx.triangles.filter((t) => t.color === COLOR_CRIT_SPARK_CORE),
      sparkCoreStrokes: mock.baseGfx.strokes.filter((s) => s.color === COLOR_CRIT_SPARK_CORE),
      totalNonFiniteArgs:
        mock.baseGfx.nonFiniteArgs + mock.critGfx.nonFiniteArgs + mock.getTextNonFiniteArgs(),
    };
    renderer.destroy();
    return snapshot;
  }

  it('fails closed to exact 0% Flash-OFF on oversized finite flashIntensity > 1e6 (render pendingSlashes & critItems, fast & fallback paths)', () => {
    const oversizedValues: ReadonlyArray<{ readonly label: string; readonly value: number }> = [
      { label: '1e6 + 1', value: 1e6 + 1 },
      { label: '1e7', value: 1e7 },
      { label: '1e12', value: 1e12 },
      { label: '1e308', value: 1e308 },
      { label: 'Number.MAX_VALUE', value: Number.MAX_VALUE },
    ];

    for (const mode of ['pendingSlashes', 'critItems'] as const) {
      for (const withFastTriangle of [true, false] as const) {
        const refOff = runRenderCase(mode, { kind: 'value', value: 0 }, withFastTriangle);
        const refOn = runRenderCase(mode, { kind: 'value', value: 1 }, withFastTriangle);

        if (withFastTriangle) {
          expect(refOff.sparkCoreTriangles).toHaveLength(0);
          expect(refOn.sparkCoreTriangles).toHaveLength(4);
        } else {
          expect(refOff.sparkCoreStrokes).toHaveLength(0);
          expect(refOn.sparkCoreStrokes).toHaveLength(2);
        }

        for (const { label, value } of oversizedValues) {
          const actual = runRenderCase(mode, { kind: 'value', value }, withFastTriangle);
          expect(actual.totalNonFiniteArgs, `${mode} fastTri=${withFastTriangle} ${label}`).toBe(0);
          expect(
            actual.sparkCoreTriangles,
            `${mode} fastTri=${withFastTriangle} ${label}: zero spark-core triangles`,
          ).toHaveLength(0);
          expect(
            actual.sparkCoreStrokes,
            `${mode} fastTri=${withFastTriangle} ${label}: zero spark-core strokes`,
          ).toHaveLength(0);
          expect(
            actual,
            `${mode} fastTri=${withFastTriangle} ${label}: exact 0% Flash-OFF parity`,
          ).toEqual(refOff);
        }
      }
    }
  });

  it('defense-in-depth: drawCritImpactSlash fails closed on > 1e6 while preserving inclusive 1e6 upper clamp and non-finite guards', () => {
    const mock = createMockDamageScene(true);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 4);
    const internals = renderer as unknown as DamageRendererInternals;

    for (const badFlash of [1e6 + 1, 1e7, 1e308, Number.MAX_VALUE, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5]) {
      mock.baseGfx.clear();
      internals.drawCritImpactSlash(252, 364, 270, 340, 0.9, badFlash);
      expect(mock.baseGfx.nonFiniteArgs, `badFlash=${badFlash} zero non-finite`).toBe(0);
      expect(
        mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD),
        `badFlash=${badFlash} preserves steady gold arm`,
      ).toBe(true);
      expect(
        mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_ACCENT),
        `badFlash=${badFlash} preserves steady accent arm`,
      ).toBe(true);
      expect(
        mock.baseGfx.triangles.filter((t) => t.color === COLOR_CRIT_SPARK_CORE),
        `badFlash=${badFlash} suppresses spark core`,
      ).toHaveLength(0);
    }

    // Valid [1.5, 4.0, 1e6] and default omitted still clamp cleanly to 1.0
    for (const validHigh of [undefined, 1.0, 1.5, 4.0, 1e6] as const) {
      mock.baseGfx.clear();
      internals.drawCritImpactSlash(252, 364, 270, 340, 0.9, validHigh);
      const cores = mock.baseGfx.triangles.filter((t) => t.color === COLOR_CRIT_SPARK_CORE);
      expect(cores, `validHigh=${validHigh} renders 4 spark-core triangles`).toHaveLength(4);
      for (const tri of cores) {
        expect(tri.alpha).toBeCloseTo(0.9, 9);
      }
    }

    renderer.destroy();
  });

  it('preserves full R100 contract: [NaN, ±Inf, -0.5] -> 0, [1.5, 4.0, 1e6] -> 1.0, 0.5 -> 0.5, omitted/undefined -> 1.0', () => {
    for (const mode of ['pendingSlashes', 'critItems'] as const) {
      const refOff = runRenderCase(mode, { kind: 'value', value: 0 }, true);
      const refOn = runRenderCase(mode, { kind: 'value', value: 1 }, true);

      for (const zeroLike of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5]) {
        expect(runRenderCase(mode, { kind: 'value', value: zeroLike }, true)).toEqual(refOff);
      }
      for (const clampedHigh of [1.5, 4.0, 1e6]) {
        expect(runRenderCase(mode, { kind: 'value', value: clampedHigh }, true)).toEqual(refOn);
      }
      expect(runRenderCase(mode, { kind: 'omitted' }, true)).toEqual(refOn);
      expect(runRenderCase(mode, { kind: 'value', value: undefined }, true)).toEqual(refOn);

      const half = runRenderCase(mode, { kind: 'value', value: 0.5 }, true);
      expect(half.sparkCoreTriangles).toHaveLength(4);
      for (const tri of half.sparkCoreTriangles) {
        expect(tri.alpha).toBeCloseTo(0.45, 9);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// R148-4 [P2]: AshlingDebutBannerController poisoned elapsedMs fail-closed self-heal
// ---------------------------------------------------------------------------

describe('[R148-4 · P2] AshlingDebutBannerController poisoned elapsedMs fail-closed self-heal', () => {
  const POISONED_ELAPSED_VALUES: ReadonlyArray<{ readonly label: string; readonly value: number }> = [
    { label: 'NaN', value: Number.NaN },
    { label: '-Infinity', value: Number.NEGATIVE_INFINITY },
    { label: '+Infinity', value: Number.POSITIVE_INFINITY },
    { label: '-1', value: -1 },
    { label: '-50', value: -50 },
    { label: '-1e9', value: -1e9 },
  ];

  it('update() immediately self-heals via dismiss() on poisoned elapsedMs across normal, zero, negative, NaN, and oversized dtMs (no 0.15-alpha ghost plate or banner starvation)', () => {
    const dtVariants = [16, 0, -16, Number.NaN, 1e7] as const;

    for (const { label, value } of POISONED_ELAPSED_VALUES) {
      for (const dt of dtVariants) {
        // Test both T6 expansion debut and T3 early-tide cue
        const expansionCtrl = new AshlingDebutBannerController();
        expect(expansionCtrl.onSpeciesEngaged(6, 'slag-aegis', false)).toBe(true);
        const expInternals = expansionCtrl as unknown as DebutControllerInternals;
        expInternals.elapsedMs = value;

        expansionCtrl.update(dt);
        const expView = expansionCtrl.getViewState();
        expect(expView.active, `expansion ${label} dt=${dt}: must dismiss`).toBe(false);
        expect(expView.alpha, `expansion ${label} dt=${dt}: alpha=0 (never 0.15 ghost)`).toBe(0);
        expect(expView.slideOffsetY, `expansion ${label} dt=${dt}: slideOffsetY=0`).toBe(0);
        expect(expView.plateY, `expansion ${label} dt=${dt}: plateY reset`).toBe(
          ASHLING_DEBUT_PLATE_BASE_Y,
        );
        expect(expView.plateHeight, `expansion ${label} dt=${dt}: plateHeight reset`).toBe(
          ASHLING_DEBUT_PLATE_HEIGHT,
        );
        expect(expInternals.elapsedMs, `expansion ${label} dt=${dt}: elapsedMs healed to 0`).toBe(0);

        const earlyCtrl = new AshlingDebutBannerController();
        expect(earlyCtrl.onEarlySpeciesEngaged(3, 'ember-spitter', false)).toBe(true);
        expect(earlyCtrl.isEarlyTideActive()).toBe(true);
        const earlyInternals = earlyCtrl as unknown as DebutControllerInternals;
        earlyInternals.elapsedMs = value;

        earlyCtrl.update(dt, { reducedMotion: true });
        expect(earlyCtrl.getViewState().active, `early ${label} dt=${dt}: must dismiss`).toBe(false);
        expect(earlyCtrl.getViewState().alpha, `early ${label} dt=${dt}: alpha=0`).toBe(0);
        expect(earlyCtrl.isEarlyTideActive(), `early ${label} dt=${dt}: early flag cleared`).toBe(
          false,
        );
        expect(earlyInternals.elapsedMs, `early ${label} dt=${dt}: elapsedMs healed to 0`).toBe(0);

        // Must no longer starve subsequent early-tide cues
        expect(
          earlyCtrl.onEarlySpeciesEngaged(3, 'fissure-husk', false),
          `early ${label} dt=${dt}: follow-up cue unblocked`,
        ).toBe(true);
        expect(earlyCtrl.getViewState().active).toBe(true);
        expect(earlyCtrl.getViewState().ashlingId).toBe('fissure-husk');
      }
    }
  });

  it('syncViewState() via setReducedMotion() immediately self-heals via dismiss() instead of clamping to 0.15-alpha ghost plate', () => {
    for (const { label, value } of POISONED_ELAPSED_VALUES) {
      const ctrl = new AshlingDebutBannerController();
      expect(ctrl.onSpeciesEngaged(6, 'slag-aegis', false)).toBe(true);
      const internals = ctrl as unknown as DebutControllerInternals;
      internals.elapsedMs = value;

      ctrl.setReducedMotion(true);
      const view = ctrl.getViewState();
      expect(view.active, `setReducedMotion ${label}: must dismiss`).toBe(false);
      expect(view.alpha, `setReducedMotion ${label}: alpha=0`).toBe(0);
      expect(view.slideOffsetY, `setReducedMotion ${label}: slideOffsetY=0`).toBe(0);
      expect(view.plateY, `setReducedMotion ${label}: plateY reset`).toBe(
        ASHLING_DEBUT_PLATE_BASE_Y,
      );
      expect(internals.elapsedMs, `setReducedMotion ${label}: elapsedMs healed to 0`).toBe(0);
    }
  });

  it('preemptEarlyTideBanner() refuses spurious requeue on poisoned elapsedMs and dismisses cleanly', () => {
    for (const { label, value } of POISONED_ELAPSED_VALUES) {
      const ctrl = new AshlingDebutBannerController();
      expect(ctrl.onEarlySpeciesEngaged(1, 'cinder-dart', false)).toBe(true);
      const internals = ctrl as unknown as DebutControllerInternals;
      internals.elapsedMs = value;

      const requeued = ctrl.preemptEarlyTideBanner();
      expect(requeued, `preempt ${label}: must NOT requeue corrupted clock`).toBeNull();
      expect(ctrl.getViewState().active, `preempt ${label}: active cleared`).toBe(false);
      expect(ctrl.getViewState().alpha, `preempt ${label}: alpha=0`).toBe(0);
      expect(ctrl.isEarlyTideActive(), `preempt ${label}: early flag cleared`).toBe(false);
      expect(internals.elapsedMs, `preempt ${label}: elapsedMs healed to 0`).toBe(0);

      // Species must stay marked shown (not deleted from shownAshlingIds by corrupted clock)
      expect(
        ctrl.onEarlySpeciesEngaged(1, 'cinder-dart', false),
        `preempt ${label}: cinder-dart must remain deduplicated`,
      ).toBe(false);
    }
  });

  it('preserves exact legitimate lifecycle parity for elapsedMs in [0, 3600) including fade-in, hold, fade-out tail (3598ms), expiry, and valid preemption', () => {
    const ctrl = new AshlingDebutBannerController();
    expect(ctrl.onEarlySpeciesEngaged(3, 'ember-spitter', false)).toBe(true);

    // t = 0ms -> exact initial fade-in state (alpha = 0.15, slideOffsetY = -6)
    expect(ctrl.getViewState().active).toBe(true);
    expect(ctrl.getViewState().alpha).toBeCloseTo(0.15, 9);
    expect(ctrl.getViewState().slideOffsetY).toBeCloseTo(-6, 9);

    // Mid-fade-in (80ms = half of 160ms): easeOutQuad(0.5) = 0.75
    ctrl.update(80);
    expect(ctrl.getViewState().alpha).toBeCloseTo(0.15 + 0.85 * 0.75, 9);
    expect(ctrl.getViewState().slideOffsetY).toBeCloseTo(-6 * 0.25, 9);

    // Hold window (200ms total): alpha = 1, slideOffsetY = 0
    ctrl.update(120);
    expect(ctrl.getViewState().alpha).toBe(1);
    expect(ctrl.getViewState().slideOffsetY).toBe(0);

    // Fade-out tail (3598ms of 3600ms, matching early-tide-danger-cues.test.ts:1373)
    ctrl.update(ASHLING_DEBUT_TOTAL_MS - 2 - 200);
    expect(ctrl.getViewState().active).toBe(true);
    expect(ctrl.getViewState().alpha).toBeGreaterThan(0);
    expect(ctrl.getViewState().alpha).toBeLessThanOrEqual(0.01);

    // Expiry at 3600ms
    ctrl.update(2);
    expect(ctrl.getViewState().active).toBe(false);
    expect(ctrl.getViewState().alpha).toBe(0);

    // Valid early preemption before half-hold (< 160 + 3060 * 0.5 = 1690ms) still requeues
    const earlyPreemptCtrl = new AshlingDebutBannerController();
    expect(earlyPreemptCtrl.onEarlySpeciesEngaged(1, 'cinder-dart', false)).toBe(true);
    earlyPreemptCtrl.update(500);
    expect(earlyPreemptCtrl.preemptEarlyTideBanner()).toBe('cinder-dart');
    expect(earlyPreemptCtrl.getViewState().active).toBe(false);
    expect(earlyPreemptCtrl.onEarlySpeciesEngaged(1, 'cinder-dart', false)).toBe(true);

    // Valid late preemption at/after half-hold (>= 1690ms) does NOT requeue
    earlyPreemptCtrl.update(ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS * 0.5);
    expect(earlyPreemptCtrl.preemptEarlyTideBanner()).toBeNull();
    expect(earlyPreemptCtrl.onEarlySpeciesEngaged(1, 'cinder-dart', false)).toBe(false);
  });
});
