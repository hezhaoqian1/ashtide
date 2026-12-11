import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import type { AccessibilitySettings } from '../src/render/config.ts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { PALETTE } from '../src/render/palette.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
import { ScreenShakeController } from '../src/render/screenShake.ts';
import type { MutableShakeSample } from '../src/render/screenShake.ts';

const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16);
const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16);
const COLOR_CRIT_SPARK_CORE = Number.parseInt(PALETTE.damageNumber.crit.slice(1), 16);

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

class RecordingPhaserGraphics {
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
  readonly baseGfx: RecordingPhaserGraphics;
  readonly critGfx: RecordingPhaserGraphics;
  readonly getTextNonFiniteArgs: () => number;
}

function createMockDamageScene(withFastTriangle = true): MockDamageSceneHandle {
  const baseGfx = new RecordingPhaserGraphics(withFastTriangle);
  const critGfx = new RecordingPhaserGraphics(withFastTriangle);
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

function makePendingSlash(id: number, overrides: Partial<PendingImpactSlash> = {}): PendingImpactSlash {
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

describe('[R100-P1-3 · P1] ScreenShakeController.sample() fail-closed non-finite shakeIntensity sanitization', () => {
  function createActiveHeavyShake(): ScreenShakeController {
    const shake = new ScreenShakeController();
    shake.addTrauma(1.0, 0.8, 0.6, true);
    shake.update(16);
    expect(shake.trauma).toBeGreaterThan(0.8);
    expect(shake.isHeavyActive).toBe(true);
    return shake;
  }

  it('fails closed to exact {0, 0, 0} on NaN, +Infinity, -Infinity, -0.5, and 0 (both 1-arg and reused dirty out scratch)', () => {
    const shake = createActiveHeavyShake();

    // Non-vacuous positive control: valid shakeIntensity=1 produces non-zero offset and heavy rotation.
    const full = shake.sample({ ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1 });
    expect(Math.hypot(full.offsetX, full.offsetY)).toBeGreaterThan(1.0);
    expect(Math.abs(full.rotationRad)).toBeGreaterThan(0);

    const traumaBefore = shake.trauma;
    const activeBefore = shake.activeDurationMs;

    const failClosedValues: ReadonlyArray<{ readonly label: string; readonly value: number }> = [
      { label: 'NaN', value: Number.NaN },
      { label: '+Infinity', value: Number.POSITIVE_INFINITY },
      { label: '-Infinity', value: Number.NEGATIVE_INFINITY },
      { label: '-0.5', value: -0.5 },
      { label: '0', value: 0 },
    ];

    for (const { label, value } of failClosedValues) {
      const a11y: AccessibilitySettings = {
        ...DEFAULT_ACCESSIBILITY,
        shakeEnabled: true,
        shakeIntensity: value,
        reducedMotion: false,
      };

      const direct = shake.sample(a11y);
      expect(Object.is(direct.offsetX, 0), `${label} direct offsetX must be exact +0`).toBe(true);
      expect(Object.is(direct.offsetY, 0), `${label} direct offsetY must be exact +0`).toBe(true);
      expect(Object.is(direct.rotationRad, 0), `${label} direct rotationRad must be exact +0`).toBe(true);

      const dirtyScratch: MutableShakeSample = {
        offsetX: 5.25,
        offsetY: -4.75,
        rotationRad: 0.0028,
      };
      const returned = shake.sample(a11y, dirtyScratch);
      expect(returned, `${label} must return reused scratch reference`).toBe(dirtyScratch);
      expect(Object.is(dirtyScratch.offsetX, 0), `${label} scratch offsetX must be zeroed to +0`).toBe(true);
      expect(Object.is(dirtyScratch.offsetY, 0), `${label} scratch offsetY must be zeroed to +0`).toBe(true);
      expect(Object.is(dirtyScratch.rotationRad, 0), `${label} scratch rotationRad must be zeroed to +0`).toBe(
        true,
      );
    }

    // Sampling must remain pure (no internal trauma/duration side effects).
    expect(shake.trauma).toBe(traumaBefore);
    expect(shake.activeDurationMs).toBe(activeBefore);
    expect(shake.isHeavyActive).toBe(true);
  });

  it('preserves finite upper-bound clamping (> 1 -> 1.0), proportional (0, 1] scaling, and default accessibility', () => {
    const shake = createActiveHeavyShake();
    const defaultSample = shake.sample();
    const fullSample = shake.sample({
      ...DEFAULT_ACCESSIBILITY,
      shakeEnabled: true,
      shakeIntensity: 1.0,
    });
    expect(defaultSample).toEqual(fullSample);
    expect(Math.hypot(fullSample.offsetX, fullSample.offsetY)).toBeGreaterThan(1.0);
    expect(Math.abs(fullSample.rotationRad)).toBeGreaterThan(0);

    for (const highFinite of [1.5, 4.0] as const) {
      const clamped = shake.sample({
        ...DEFAULT_ACCESSIBILITY,
        shakeEnabled: true,
        shakeIntensity: highFinite,
      });
      expect(clamped).toEqual(fullSample);

      const out: MutableShakeSample = { offsetX: 99, offsetY: -99, rotationRad: 1 };
      const outRet = shake.sample(
        {
          ...DEFAULT_ACCESSIBILITY,
          shakeEnabled: true,
          shakeIntensity: highFinite,
        },
        out,
      );
      expect(outRet).toBe(out);
      expect(out).toEqual(fullSample);
    }

    const halfSample = shake.sample({
      ...DEFAULT_ACCESSIBILITY,
      shakeEnabled: true,
      shakeIntensity: 0.5,
    });
    expect(halfSample.offsetX).toBeCloseTo(fullSample.offsetX * 0.5, 9);
    expect(halfSample.offsetY).toBeCloseTo(fullSample.offsetY * 0.5, 9);
    expect(halfSample.rotationRad).toBeCloseTo(fullSample.rotationRad * 0.5, 9);
  });
});

describe('[R100-P1-3 · P1] PhaserDamageNumberRenderer.render() fail-closed non-finite flashIntensity sanitization', () => {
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

  it('fails closed to exact 0% Flash-OFF steady output with zero NaN draw calls on explicit NaN, +Infinity, -Infinity, and -0.5 (both pendingSlashes and critItems)', () => {
    for (const mode of ['pendingSlashes', 'critItems'] as const) {
      for (const withFastTriangle of [true, false] as const) {
        const refOff = runRenderCase(mode, { kind: 'value', value: 0 }, withFastTriangle);
        const refOn = runRenderCase(mode, { kind: 'value', value: 1 }, withFastTriangle);

        expect(refOff.totalNonFiniteArgs).toBe(0);
        expect(refOn.totalNonFiniteArgs).toBe(0);

        // Non-vacuous precondition: base slash arms render in Flash-OFF, spark core renders ONLY in Flash-ON.
        if (withFastTriangle) {
          expect(refOff.baseTriangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
          expect(refOff.baseTriangles.some((t) => t.color === COLOR_CRIT_ACCENT)).toBe(true);
          expect(refOff.sparkCoreTriangles.length).toBe(0);
          expect(refOn.sparkCoreTriangles.length).toBe(4);
          for (const tri of refOn.sparkCoreTriangles) {
            expect(tri.alpha).toBeCloseTo(0.9, 9);
          }
        } else {
          expect(refOff.baseStrokes.some((s) => s.color === COLOR_CRIT_GOLD)).toBe(true);
          expect(refOff.baseStrokes.some((s) => s.color === COLOR_CRIT_ACCENT)).toBe(true);
          expect(refOff.sparkCoreStrokes.length).toBe(0);
          expect(refOn.sparkCoreStrokes.length).toBe(2);
          for (const stroke of refOn.sparkCoreStrokes) {
            expect(stroke.alpha).toBeCloseTo(0.9, 9);
          }
        }

        const failClosedInputs: ReadonlyArray<{ readonly label: string; readonly value: number }> = [
          { label: 'NaN', value: Number.NaN },
          { label: '+Infinity', value: Number.POSITIVE_INFINITY },
          { label: '-Infinity', value: Number.NEGATIVE_INFINITY },
          { label: '-0.5', value: -0.5 },
        ];

        for (const { label, value } of failClosedInputs) {
          const actual = runRenderCase(mode, { kind: 'value', value }, withFastTriangle);
          expect(
            actual.totalNonFiniteArgs,
            `${mode} fastTri=${withFastTriangle} ${label}: zero non-finite draw args`,
          ).toBe(0);
          expect(
            actual.sparkCoreTriangles.length,
            `${mode} fastTri=${withFastTriangle} ${label}: zero spark-core triangles`,
          ).toBe(0);
          expect(
            actual.sparkCoreStrokes.length,
            `${mode} fastTri=${withFastTriangle} ${label}: zero spark-core strokes`,
          ).toBe(0);
          expect(
            actual,
            `${mode} fastTri=${withFastTriangle} ${label}: must match exact 0% Flash-OFF output`,
          ).toEqual(refOff);
        }
      }
    }
  });

  it('preserves default flashIntensity = 1 when omitted or undefined, clamps finite > 1 to 1.0, and scales (0, 1) linearly', () => {
    for (const mode of ['pendingSlashes', 'critItems'] as const) {
      const refOn = runRenderCase(mode, { kind: 'value', value: 1 }, true);
      expect(refOn.sparkCoreTriangles.length).toBe(4);
      expect(refOn.totalNonFiniteArgs).toBe(0);

      // Omitted 3rd arg & explicit undefined both take default parameter flashIntensity = 1.
      const omitted = runRenderCase(mode, { kind: 'omitted' }, true);
      const explicitUndefined = runRenderCase(mode, { kind: 'value', value: undefined }, true);
      expect(omitted).toEqual(refOn);
      expect(explicitUndefined).toEqual(refOn);

      // Finite > 1 clamps cleanly to 1.0 (zero alpha overflow > 1, zero non-finite calls).
      for (const highFinite of [1.5, 4.0] as const) {
        const clamped = runRenderCase(mode, { kind: 'value', value: highFinite }, true);
        expect(clamped.totalNonFiniteArgs).toBe(0);
        expect(clamped).toEqual(refOn);
        for (const tri of clamped.sparkCoreTriangles) {
          expect(tri.alpha).toBeLessThanOrEqual(1);
          expect(tri.alpha).toBeCloseTo(0.9, 9);
        }
      }

      // Mid-range 0.5 scales spark core alpha linearly to slashAlpha * 0.5.
      const half = runRenderCase(mode, { kind: 'value', value: 0.5 }, true);
      expect(half.totalNonFiniteArgs).toBe(0);
      expect(half.sparkCoreTriangles.length).toBe(4);
      for (const tri of half.sparkCoreTriangles) {
        expect(tri.alpha).toBeCloseTo(0.45, 9);
      }
    }
  });

  it('defense-in-depth: private drawCritImpactSlash also fails closed on non-finite flashIntensity', () => {
    const mock = createMockDamageScene(true);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 4);
    const internals = renderer as unknown as DamageRendererInternals;

    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5]) {
      mock.baseGfx.clear();
      internals.drawCritImpactSlash(252, 364, 270, 340, 0.9, badFlash);
      expect(mock.baseGfx.nonFiniteArgs).toBe(0);
      expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
      expect(mock.baseGfx.triangles.filter((t) => t.color === COLOR_CRIT_SPARK_CORE).length).toBe(0);
    }

    // Default omitted flashIntensity in drawCritImpactSlash remains 1.0
    mock.baseGfx.clear();
    internals.drawCritImpactSlash(252, 364, 270, 340, 0.9);
    expect(mock.baseGfx.nonFiniteArgs).toBe(0);
    expect(mock.baseGfx.triangles.filter((t) => t.color === COLOR_CRIT_SPARK_CORE).length).toBe(4);

    renderer.destroy();
  });
});
