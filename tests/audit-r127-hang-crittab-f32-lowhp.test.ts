import { describe, expect, it } from 'vitest';
import type Phaser from 'phaser';
import {
  BossPresentationController,
  type BossPendingSpawnInput,
} from '../src/render/bossPresentation';
import type { DamageNumberItem } from '../src/render/damageNumbers';
import {
  LOW_HP_BRACKET_STEADY_COLOR,
  createLowHpWarningScratch,
  drawLowHpCornerBrackets,
  resolveLowHpWarningState,
  type LowHpWarningAccessibility,
  type LowHpWarningGraphicsLike,
  type LowHpWarningInput,
  type LowHpWarningState,
  type MutableLowHpWarningState,
} from '../src/render/lowHpWarning';
import { PALETTE } from '../src/render/palette';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers';
import {
  TELEGRAPH_BACKING_HEX,
  TELEGRAPH_DEFAULT_CLIP_BOUNDS,
  drawTelegraphCue,
  drawTelegraphCueBatch,
  type TelegraphClipBounds,
  type TelegraphCueSpec,
  type TelegraphGraphicsLike,
} from '../src/render/telegraphVisuals';

// ============================================================================
// Shared Deterministic Spies & WCAG Color Helpers
// ============================================================================

interface RecordedTri {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class TelegraphWebGLSpy implements TelegraphGraphicsLike {
  readonly triangles: RecordedTri[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteArgs += 1;
    }
    this.curColor = color;
    this.curAlpha = alpha;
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
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      this.nonFiniteArgs += 1;
    }
    this.triangles.push({
      color: this.curColor,
      alpha: this.curAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class TelegraphCanvas2DSpy implements TelegraphGraphicsLike {
  readonly polygons: Array<{ readonly color: number; readonly alpha: number; readonly pts: number[] }> = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  private curColor = 0;
  private curAlpha = 1;
  private curPts: number[] = [];

  fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteArgs += 1;
    }
    this.curColor = color;
    this.curAlpha = alpha;
    return this;
  }

  beginPath(): this {
    this.curPts = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.nonFiniteArgs += 1;
    }
    this.curPts.push(x, y);
    return this;
  }

  lineTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.nonFiniteArgs += 1;
    }
    this.curPts.push(x, y);
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.polygons.push({
      color: this.curColor,
      alpha: this.curAlpha,
      pts: this.curPts.slice(),
    });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

function hexToRgb(hex: string): RgbColor {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const n = Number.parseInt(clean, 16);
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}

function blendOver(bg: RgbColor, fg: RgbColor, alpha: number): RgbColor {
  const a = Math.max(0, Math.min(1, alpha));
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  };
}

function srgbToLinear(c255: number): number {
  const c = c255 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relLum(rgb: RgbColor): number {
  return (
    0.2126 * srgbToLinear(rgb.r) +
    0.7152 * srgbToLinear(rgb.g) +
    0.0722 * srgbToLinear(rgb.b)
  );
}

function contrastRatio(a: RgbColor, b: RgbColor): number {
  const l1 = relLum(a);
  const l2 = relLum(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

interface BakedCritStrokeOp {
  readonly kind: 'strokeText' | 'fillText';
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly font: string;
  readonly fillStyle: string;
  readonly strokeStyle: string;
  readonly lineWidth: number;
  readonly lineCap: string;
  readonly lineJoin: string;
  readonly miterLimit: number;
}

function makeCritItem(overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id: 1,
    targetId: 'target-1',
    comboIndex: 0,
    boxWidth: 78,
    boxHeight: 36,
    text: '320',
    damage: 320,
    tier: 'crit',
    x: 270,
    y: 420,
    originX: 250,
    originY: 440,
    alpha: 1.0,
    scale: 1.0,
    tiltRad: 0,
    slashAlpha: 0,
    fontSizePx: 28,
    ageMs: 60,
    lifetimeMs: 560,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.critStroke,
    ...overrides,
  };
}

function createCritMockScene(withBakedCanvas: boolean): {
  readonly scene: Phaser.Scene;
  readonly bakedSizes: Array<{ w: number; h: number }>;
  readonly bakedOps: BakedCritStrokeOp[];
  readonly fallbackBadgeStyles: Array<Phaser.Types.GameObjects.Text.TextStyle>;
} {
  const bakedSizes: Array<{ w: number; h: number }> = [];
  const bakedOps: BakedCritStrokeOp[] = [];
  const fallbackBadgeStyles: Array<Phaser.Types.GameObjects.Text.TextStyle> = [];
  const textureKeys = new Set<string>();

  const makeNoopGfx = (): Record<string, unknown> => {
    const g: Record<string, unknown> = {
      setDepth: () => g,
      clear: () => g,
      fillStyle: () => g,
      lineStyle: () => g,
      fillRect: () => g,
      fillTriangle: () => g,
      beginPath: () => g,
      moveTo: () => g,
      lineTo: () => g,
      closePath: () => g,
      fillPath: () => g,
      destroy: () => {},
    };
    return g;
  };

  const textures = withBakedCanvas
    ? {
        exists: (key: string) => textureKeys.has(key),
        createCanvas: (key: string, w: number, h: number) => {
          textureKeys.add(key);
          bakedSizes.push({ w, h });
          const ctx: Record<string, unknown> = {
            font: '',
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            lineCap: 'butt',
            lineJoin: 'miter',
            miterLimit: 10,
            textAlign: '',
            textBaseline: '',
            clearRect() {},
            strokeText(text: string, x: number, y: number) {
              bakedOps.push({
                kind: 'strokeText',
                text,
                x,
                y,
                font: String(ctx.font),
                fillStyle: String(ctx.fillStyle),
                strokeStyle: String(ctx.strokeStyle),
                lineWidth: Number(ctx.lineWidth),
                lineCap: String(ctx.lineCap),
                lineJoin: String(ctx.lineJoin),
                miterLimit: Number(ctx.miterLimit),
              });
            },
            fillText(text: string, x: number, y: number) {
              bakedOps.push({
                kind: 'fillText',
                text,
                x,
                y,
                font: String(ctx.font),
                fillStyle: String(ctx.fillStyle),
                strokeStyle: String(ctx.strokeStyle),
                lineWidth: Number(ctx.lineWidth),
                lineCap: String(ctx.lineCap),
                lineJoin: String(ctx.lineJoin),
                miterLimit: Number(ctx.miterLimit),
              });
            },
          };
          return { getContext: () => ctx, refresh() {} };
        },
        remove: (key: string) => {
          textureKeys.delete(key);
        },
      }
    : undefined;

  const scene = {
    game: { renderer: { type: 2 } },
    textures,
    add: {
      graphics: () => makeNoopGfx(),
      image: () => {
        const obj: Record<string, unknown> = {
          setOrigin: () => obj,
          setDepth: () => obj,
          setVisible: () => obj,
          setPosition: () => obj,
          setRotation: () => obj,
          setScale: () => obj,
          setAlpha: () => obj,
          setTexture: () => obj,
          destroy: () => {},
        };
        return obj;
      },
      text: (_x: number, _y: number, label: string, style: Phaser.Types.GameObjects.Text.TextStyle) => {
        if (label === '暴击') {
          fallbackBadgeStyles.push({ ...style });
        }
        const obj: Record<string, unknown> = {
          style: {
            resolution: style.resolution ?? 1,
            metrics: { ascent: 18, descent: 4, fontSize: 22 },
            setStyle: () => obj,
          },
          frame: { source: { resolution: style.resolution ?? 1 } },
          getTextMetrics: () => ({ ascent: 18, descent: 4, fontSize: 22 }),
          setOrigin: () => obj,
          setDepth: () => obj,
          setVisible: () => obj,
          setPosition: () => obj,
          setRotation: () => obj,
          setScale: () => obj,
          setAlpha: () => obj,
          setStyle: () => obj,
          setText: () => obj,
          setResolution: () => obj,
          destroy: () => {},
        };
        return obj;
      },
    },
  } as unknown as Phaser.Scene;

  return { scene, bakedSizes, bakedOps, fallbackBadgeStyles };
}

// ============================================================================
// R127-2 [P1]: Cap Unbounded Finite .length Array-Like Loops (1e308 Freeze)
// ============================================================================

describe('R127-2 [P1]: Bounded array-like .length loop caps prevent 1e308 main-thread freeze', () => {
  it('2A. drawTelegraphCueBatch caps scan at <= 256 iterations and returns 0 in < 5ms for { length: 1e308 }', () => {
    const wg = new TelegraphWebGLSpy();
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;

    // 1. RED-safe Proxy trap: throws LOOP_CAP_EXCEEDED if index >= 256 is ever read
    let maxIdxRead = -1;
    const guardedSpecs = new Proxy(
      { length: 1e308 },
      {
        get(target, prop) {
          if (prop === 'length') return target.length;
          if (typeof prop === 'string') {
            const idx = Number(prop);
            if (Number.isInteger(idx)) {
              if (idx >= 256) {
                throw new Error('LOOP_CAP_EXCEEDED');
              }
              if (idx > maxIdxRead) maxIdxRead = idx;
            }
          }
          return undefined;
        },
      },
    ) as unknown as readonly TelegraphCueSpec[];

    expect(drawTelegraphCueBatch(wg, guardedSpecs, 1e308, bounds, true, 1, 0)).toBe(0);
    expect(maxIdxRead).toBe(255);
    expect(wg.triangles).toHaveLength(0);

    // 2. Raw { length: 1e308 } (only reached once Proxy proves cap <= 256): finishes in < 5ms
    const rawHuge = { length: 1e308 } as unknown as readonly TelegraphCueSpec[];
    // Warm up JIT once, then verify hot latency
    expect(drawTelegraphCueBatch(wg, rawHuge, 1e308, bounds, true, 1, 0)).toBe(0);
    const t0 = performance.now();
    const drawn = drawTelegraphCueBatch(wg, rawHuge, 1e308, bounds, true, 1, 0);
    const elapsedMs = performance.now() - t0;
    expect(drawn).toBe(0);
    expect(elapsedMs).toBeLessThan(5);

    // 3. Negative / fractional / zero lengths fail closed cleanly without reading entries
    const failClosedLengths = [-5, -1, 0, 0.5, Number.NaN, Number.POSITIVE_INFINITY];
    for (const badLen of failClosedLengths) {
      let reads = 0;
      const badSpecs = new Proxy(
        { length: badLen },
        {
          get(target, prop) {
            if (prop === 'length') return target.length;
            reads += 1;
            return undefined;
          },
        },
      ) as unknown as readonly TelegraphCueSpec[];
      expect(drawTelegraphCueBatch(wg, badSpecs, 10, bounds, true, 1, 0)).toBe(0);
      expect(reads).toBe(0);
    }

    // 4. Positive control: valid cues inside cap draw normally
    const validCue: TelegraphCueSpec = {
      kind: 'area_blast',
      x: 270,
      y: 420,
      radius: 28,
      progress: 0.4,
    };
    const wgPos = new TelegraphWebGLSpy();
    expect(drawTelegraphCueBatch(wgPos, [validCue], 1, bounds, true, 1, 100)).toBe(1);
    expect(wgPos.triangles.length).toBeGreaterThan(0);
  });

  it('2B. BossPresentationController caps both incoming & upcoming pendingSpawns scans at <= 4096 and completes in < 5ms for { length: 1e308 }', () => {
    const ctrl = new BossPresentationController();

    // 1. RED-safe Proxy trap: throws LOOP_CAP_EXCEEDED if index >= 4096 is ever read
    let lengthReads = 0;
    let maxIdxRead = -1;
    const guardedSpawns = new Proxy(
      { length: 1e308 },
      {
        get(target, prop) {
          if (prop === 'length') {
            lengthReads += 1;
            return target.length;
          }
          if (typeof prop === 'string') {
            const idx = Number(prop);
            if (Number.isInteger(idx)) {
              if (idx >= 4096) {
                throw new Error('LOOP_CAP_EXCEEDED');
              }
              if (idx > maxIdxRead) maxIdxRead = idx;
            }
          }
          return undefined;
        },
      },
    ) as unknown as readonly BossPendingSpawnInput[];

    const st = ctrl.update({
      pendingSpawns: guardedSpawns,
      tide: 5,
      tideTick: 0,
      activeBoss: null,
      roadLeft: 50,
      roadRight: 490,
    });
    expect(st.warning.warningActive).toBe(false);
    // Both findIncomingBossPendingSpawn AND findUpcomingBossPendingSpawn cache .length once each (2 total reads) and cap at 4096
    expect(lengthReads).toBe(2);
    expect(maxIdxRead).toBe(4095);

    // 2. Raw { length: 1e308 } (reached once Proxy proves cap <= 4096): completes in < 5ms
    const rawHuge = { length: 1e308 } as unknown as readonly BossPendingSpawnInput[];
    ctrl.update({
      pendingSpawns: rawHuge,
      tide: 5,
      tideTick: 0,
      activeBoss: null,
      roadLeft: 50,
      roadRight: 490,
    });
    const t0 = performance.now();
    const stRaw = ctrl.update({
      pendingSpawns: rawHuge,
      tide: 5,
      tideTick: 0,
      activeBoss: null,
      roadLeft: 50,
      roadRight: 490,
    });
    const elapsedMs = performance.now() - t0;
    expect(stRaw.warning.warningActive).toBe(false);
    expect(elapsedMs).toBeLessThan(5);

    // 3. Fractional length 0.5 does not scan index 0
    let fracReads = 0;
    const fracSpawns = new Proxy(
      { length: 0.5 },
      {
        get(target, prop) {
          if (prop === 'length') return target.length;
          fracReads += 1;
          return undefined;
        },
      },
    ) as unknown as readonly BossPendingSpawnInput[];
    ctrl.update({
      pendingSpawns: fracSpawns,
      tide: 5,
      tideTick: 0,
      activeBoss: null,
      roadLeft: 50,
      roadRight: 490,
    });
    expect(fracReads).toBe(0);

    // 4. Positive control: valid Boss pending spawn within cap still activates warning
    const ctrlPos = new BossPresentationController();
    const validSpawn: BossPendingSpawnInput = {
      spawnAtTick: 30,
      laneX: 270,
      spec: { isBoss: true, tidebringerId: 'ironspine', name: '铁脊碾城者' },
    };
    const stPos = ctrlPos.update({
      pendingSpawns: [validSpawn],
      tide: 5,
      tideTick: 10,
      activeBoss: null,
      roadLeft: 50,
      roadRight: 490,
    });
    expect(stPos.warning.warningActive).toBe(true);
  });
});

// ============================================================================
// R127-3 [P2]: Crit '暴击' Stroke Width Refinement & Integer Fallback Stroke
// ============================================================================

describe('R127-3 [P2]: Crit 暴击 glyph stroke refinement (1.6*res + round cap) & integer fallback strokeThickness=2', () => {
  it('3A. bakes Canvas2D 暴击 halo with lineCap=round, lineJoin=round, miterLimit=2, lineWidth=Math.max(1.6, 1.6*res) across res=1..4 with zero clipping and preserved WCAG halo contrast', () => {
    for (const res of [1, 2, 3, 4] as const) {
      const mock = createCritMockScene(true);
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 4, res, 1);
      try {
        renderer.render([makeCritItem()], [], 1, 16);

        expect(mock.bakedSizes).toHaveLength(1);
        const { w, h } = mock.bakedSizes[0]!;
        expect(w).toBe(34 * res);
        expect(h).toBe(16 * res);

        expect(mock.bakedOps).toHaveLength(2);
        const strokeOp = mock.bakedOps[0]!;
        const fillOp = mock.bakedOps[1]!;

        expect(strokeOp.kind).toBe('strokeText');
        expect(strokeOp.text).toBe('暴击');
        expect(strokeOp.lineCap, `res=${res}: lineCap must be round`).toBe('round');
        expect(strokeOp.lineJoin, `res=${res}: lineJoin must be round`).toBe('round');
        expect(strokeOp.miterLimit).toBe(2);
        expect(strokeOp.strokeStyle.toLowerCase()).toBe(PALETTE.damageNumber.crit.toLowerCase());
        expect(strokeOp.lineWidth, `res=${res}: refined 1.6*res stroke opens 暴 inner counters`).toBeCloseTo(
          Math.max(1.6, 1.6 * res),
          4,
        );

        expect(fillOp.kind).toBe('fillText');
        expect(fillOp.text).toBe('暴击');
        expect(fillOp.fillStyle.toLowerCase()).toBe(PALETTE.damageNumber.critPlateBg.toLowerCase());

        // Strict interior margin check inside 34*res x 16*res texture
        const halfGlyphW = 11 * res;
        const halfGlyphH = 5.5 * res;
        const outerHalfStroke = strokeOp.lineWidth * 0.5;
        expect(strokeOp.x - halfGlyphW - outerHalfStroke).toBeGreaterThan(0);
        expect(strokeOp.x + halfGlyphW + outerHalfStroke).toBeLessThan(w);
        expect(strokeOp.y - halfGlyphH - outerHalfStroke).toBeGreaterThan(0);
        expect(strokeOp.y + halfGlyphH + outerHalfStroke).toBeLessThan(h);
      } finally {
        renderer.destroy();
      }
    }

    // Verify peak-pixel WCAG composited halo contrast remains intact across full fade lifecycle
    const asphalt = hexToRgb(PALETTE.road.asphalt);
    const strokeRgb = hexToRgb(PALETTE.damageNumber.stroke);
    const tabRgb = hexToRgb(PALETTE.damageNumber.critAccent);
    const haloRgb = hexToRgb(PALETTE.damageNumber.crit);
    const inkRgb = hexToRgb(PALETTE.damageNumber.critPlateBg);

    const haloCrAt = (alpha: number): number => {
      const afterBacking = blendOver(asphalt, strokeRgb, 0.9 * alpha);
      const tabSurface = blendOver(afterBacking, tabRgb, 0.96 * alpha);
      const glyphHalo = blendOver(tabSurface, haloRgb, alpha);
      const glyphFill = blendOver(tabSurface, inkRgb, alpha);
      return contrastRatio(glyphFill, glyphHalo);
    };
    expect(haloCrAt(1.0)).toBeGreaterThanOrEqual(17.5);
    expect(haloCrAt(0.564)).toBeGreaterThanOrEqual(6.0);
    expect(haloCrAt(0.357)).toBeGreaterThanOrEqual(3.3);
    expect(haloCrAt(0.32)).toBeGreaterThanOrEqual(3.0);
  });

  it('3B. fallback Phaser Text 暴击 badge uses exact integer strokeThickness === 2 across res=1..4 (zero fractional GetTextSize height mismatch)', () => {
    for (const res of [1, 2, 3, 4] as const) {
      const mock = createCritMockScene(false);
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 4, res, 1);
      try {
        renderer.render([makeCritItem()], [], 1, 16);
        expect(mock.fallbackBadgeStyles).toHaveLength(1);
        const style = mock.fallbackBadgeStyles[0]!;
        expect(style.strokeThickness).toBe(2);
        expect(Number.isInteger(style.strokeThickness)).toBe(true);
        expect(String(style.stroke).toLowerCase()).toBe(PALETTE.damageNumber.crit.toLowerCase());
        expect(String(style.color).toLowerCase()).toBe(PALETTE.damageNumber.critPlateBg.toLowerCase());

        // Simulate Phaser 3.90 GetTextSize height = fontHeight + padding + strokeThickness:
        // integer strokeThickness guarantees exact integer canvasHeight === cutHeight across all integer resolutions
        const logicalH = 14 + 2 + (style.strokeThickness ?? 0);
        const canvasH = logicalH * res;
        expect(Number.isInteger(canvasH)).toBe(true);
        expect(Math.ceil(canvasH)).toBe(canvasH);
      } finally {
        renderer.destroy();
      }
    }
  });
});

// ============================================================================
// R127-4 [P2]: Telegraph Float32 Sub-ULP Collapse & Overflow Guard
// ============================================================================

describe('R127-4 [P2]: Telegraph isCueStrictlyInsideClip 65536 ceiling & WebGL Float32 degeneracy/overflow guards', () => {
  it('4A. emits 0 orphan #0d1015 dark backing AND 0 degenerate foreground tris for y=999_999.975 length=0.05 and high-coord sub-ULP spans', () => {
    const subUlpCases: ReadonlyArray<{
      readonly label: string;
      readonly spec: TelegraphCueSpec;
      readonly clipBounds: TelegraphClipBounds;
    }> = [
      {
        label: 'exact audit repro: y=999_999.975, length=0.05 (f32 ULP=0.0625)',
        spec: { kind: 'lane_charge', x: 270, y: 999_999.975, width: 8, length: 0.05, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 999_900, maxY: 1_000_100 },
      },
      {
        label: 'y=524_287.99, length=0.04 (f32 ULP=0.0625 at 2^19)',
        spec: { kind: 'lane_charge', x: 270, y: 524_287.99, width: 8, length: 0.04, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 524_200, maxY: 524_400 },
      },
      {
        label: 'y=1_048_575.97, length=0.06 (f32 ULP=0.125 at 2^20)',
        spec: { kind: 'lane_charge', x: 270, y: 1_048_575.97, width: 8, length: 0.06, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 1_048_400, maxY: 1_048_700 },
      },
      {
        label: 'y=1_999_999.98, length=0.04 (f32 ULP=0.125 near 2e6)',
        spec: { kind: 'lane_charge', x: 270, y: 1_999_999.98, width: 8, length: 0.04, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 1_999_900, maxY: 2_000_100 },
      },
      {
        label: 'y=10_000_000, length=0.25 (f32 ULP=1.0 at 1e7)',
        spec: { kind: 'lane_charge', x: 270, y: 10_000_000, width: 8, length: 0.25, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 9_999_900, maxY: 10_000_100 },
      },
      {
        label: 'R2 clipped hole: y=999_999.975, length=1e12 clipped to maxY=1_000_000.025',
        spec: { kind: 'lane_charge', x: 270, y: 999_999.975, width: 8, length: 1e12, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 999_900, maxY: 1_000_000.025 },
      },
      {
        label: 'R2 1e11 ceiling: y=1e11-1, length=5 clipped to maxY=1e11-0.5 (sub-ULP 0.5px)',
        spec: { kind: 'lane_charge', x: 270, y: 1e11 - 1, width: 8, length: 5, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 1e11 - 100, maxY: 1e11 - 0.5 },
      },
    ];

    for (const tc of subUlpCases) {
      // Single-cue WebGL across all passModes ('both', 'backing', 'foreground')
      for (const passMode of ['both', 'backing', 'foreground'] as const) {
        const wg = new TelegraphWebGLSpy();
        const drawn = drawTelegraphCue(wg, tc.spec, {
          clipBounds: tc.clipBounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 166,
          passMode,
        });
        expect(drawn, `${tc.label} (${passMode}): WebGL must return false`).toBe(false);
        expect(wg.triangles, `${tc.label} (${passMode}): WebGL 0 orphan backing & 0 degenerate fg tris`).toHaveLength(0);
        expect(wg.fillStyleCalls, `${tc.label} (${passMode}): WebGL 0 fillStyle calls`).toBe(0);
        expect(wg.strokePathCalls).toBe(0);
        expect(wg.nonFiniteArgs).toBe(0);
      }

      // Batch WebGL API
      const wgBatch = new TelegraphWebGLSpy();
      const batchDrawn = drawTelegraphCueBatch(
        wgBatch,
        [tc.spec],
        1,
        tc.clipBounds,
        true,
        1,
        166,
        false,
      );
      expect(batchDrawn, `${tc.label}: WebGL batch drawnCount === 0`).toBe(0);
      expect(wgBatch.triangles, `${tc.label}: WebGL batch 0 tris`).toHaveLength(0);
      expect(wgBatch.fillStyleCalls, `${tc.label}: WebGL batch 0 fillStyle`).toBe(0);

      // Canvas2D maintains exact (bk > 0) === (fg > 0) parity
      const c2d = new TelegraphCanvas2DSpy();
      drawTelegraphCue(c2d, tc.spec, {
        clipBounds: tc.clipBounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });
      const c2dBk = c2d.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX).length;
      const c2dFg = c2d.polygons.length - c2dBk;
      expect(c2dBk > 0, `${tc.label}: Canvas2D exact backing/fg parity`).toBe(c2dFg > 0);
    }
  });

  it('4B. preserves visible high-coord cues above Float32 ULP and rejects Float32-overflowing x=1e39 / y=1e39 cues with zero Infinity vertices', () => {
    // Positive control: visible lane_charge at y=999_999.975 with length=2.0 (> ULP) emits full 2-Pass
    const wgVis = new TelegraphWebGLSpy();
    const visClip: TelegraphClipBounds = { minX: 50, maxX: 490, minY: 999_900, maxY: 1_000_100 };
    expect(
      drawTelegraphCue(
        wgVis,
        { kind: 'lane_charge', x: 270, y: 999_999.975, width: 8, length: 2.0, progress: 0.5 },
        { clipBounds: visClip, flashVisible: true, flashIntensity: 1, timeMs: 166 },
      ),
    ).toBe(true);
    expect(wgVis.triangles.some((t) => t.color === TELEGRAPH_BACKING_HEX)).toBe(true);
    expect(wgVis.triangles.some((t) => t.color !== TELEGRAPH_BACKING_HEX)).toBe(true);
    for (const tri of wgVis.triangles) {
      const fArea = Math.abs(
        (Math.fround(tri.x1) - Math.fround(tri.x0)) * (Math.fround(tri.y2) - Math.fround(tri.y0)) -
          (Math.fround(tri.y1) - Math.fround(tri.y0)) * (Math.fround(tri.x2) - Math.fround(tri.x0)),
      );
      expect(fArea).toBeGreaterThan(0);
    }

    // Float32 overflow cases (|vertex| = 1e39 > Float32 MAX 3.4028e38 -> Math.fround === Infinity)
    const f32OverflowCases: ReadonlyArray<{
      readonly label: string;
      readonly spec: TelegraphCueSpec;
      readonly clipBounds: TelegraphClipBounds;
    }> = [
      {
        label: 'area_blast at x=1e39 inside [0.5e39, 1.5e39]',
        spec: { kind: 'area_blast', x: 1e39, y: 400, radius: 1e38, progress: 0.5 },
        clipBounds: { minX: 0.5e39, maxX: 1.5e39, minY: 0, maxY: 960 },
      },
      {
        label: 'lane_charge at y=1e39 inside [0, 2e39]',
        spec: { kind: 'lane_charge', x: 270, y: 1e39, width: 100, length: 1e38, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 0, maxY: 2e39 },
      },
      {
        label: 'ranged_drop at x=1e39 inside [0.5e39, 1.5e39]',
        spec: { kind: 'ranged_drop', x: 1e39, y: 400, radius: 1e38, progress: 0.5 },
        clipBounds: { minX: 0.5e39, maxX: 1.5e39, minY: 0, maxY: 960 },
      },
    ];

    for (const tc of f32OverflowCases) {
      const wg = new TelegraphWebGLSpy();
      const drawnWg = drawTelegraphCue(wg, tc.spec, {
        clipBounds: tc.clipBounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });
      expect(drawnWg, `${tc.label}: WebGL rejects Float32-overflow vertices`).toBe(false);
      expect(wg.triangles, `${tc.label}: WebGL 0 tris`).toHaveLength(0);
      expect(wg.fillStyleCalls).toBe(0);

      const c2d = new TelegraphCanvas2DSpy();
      const drawnC2d = drawTelegraphCue(c2d, tc.spec, {
        clipBounds: tc.clipBounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });
      expect(drawnC2d, `${tc.label}: Canvas2D rejects Float32-overflow vertices`).toBe(false);
      expect(c2d.polygons, `${tc.label}: Canvas2D 0 polys`).toHaveLength(0);
    }
  });
});

// ============================================================================
// R127-7.1 [P2]: !Array.isArray(...) Guards in lowHpWarning.ts
// ============================================================================

describe('R127-7.1 [P2]: lowHpWarning fails closed on Array arguments without expando mutation', () => {
  const validInput: LowHpWarningInput = {
    hp: 15,
    maxHp: 100,
    phase: 'combat',
    visualTimeMs: 250,
  };
  const validA11y: LowHpWarningAccessibility = {
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
  };

  it('7.1A. resolveLowHpWarningState ignores Array `out` without mutating it with 14 expando properties', () => {
    const arrayOut: unknown[] = [];
    const result = resolveLowHpWarningState(
      validInput,
      validA11y,
      arrayOut as unknown as MutableLowHpWarningState,
    );

    expect(result).not.toBe(arrayOut);
    expect(result.active).toBe(true);
    expect(arrayOut.length).toBe(0);
    expect(Object.keys(arrayOut)).toHaveLength(0);
    expect('active' in arrayOut).toBe(false);
    expect('bracketAlpha' in arrayOut).toBe(false);
  });

  it('7.1B. resolveLowHpWarningState rejects Array `input` and Array `a11y` (including expando Arrays)', () => {
    // Empty and expando Array as `input` must fail closed (inactive)
    const expandoInput = Object.assign([], {
      hp: 15,
      maxHp: 100,
      phase: 'combat',
      visualTimeMs: 250,
    });
    for (const badInput of [[], expandoInput]) {
      const scratch = createLowHpWarningScratch();
      const st = resolveLowHpWarningState(
        badInput as unknown as LowHpWarningInput,
        validA11y,
        scratch,
      );
      expect(st.active).toBe(false);
      expect(st.bracketAlpha).toBe(0);
      expect(st.hpRatio).toBe(0);
    }

    // Empty and expando Array as `a11y` must fail closed to Flash-OFF steady (never leak bright flash)
    const expandoA11y = Object.assign([], {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    for (const badA11y of [[], expandoA11y]) {
      const scratch = createLowHpWarningScratch();
      const st = resolveLowHpWarningState(
        validInput,
        badA11y as unknown as LowHpWarningAccessibility,
        scratch,
      );
      expect(st.active).toBe(true);
      expect(st.bracketColor).toBe(LOW_HP_BRACKET_STEADY_COLOR);
      expect(st.pulse01).toBe(0);
      expect(st.cornerVignetteAlpha).toBe(0);
    }
  });

  it('7.1C. drawLowHpCornerBrackets rejects Array `g` and Array `state` (including expando Arrays) with 0 draw calls', () => {
    const activeState = resolveLowHpWarningState(validInput, validA11y, createLowHpWarningScratch());
    expect(activeState.active).toBe(true);

    let fillStyleCalls = 0;
    let fillRectCalls = 0;
    const validGfx: LowHpWarningGraphicsLike = {
      fillStyle() {
        fillStyleCalls += 1;
      },
      fillRect() {
        fillRectCalls += 1;
      },
    };

    // Array `g` (bare and with expando methods)
    let expandoCalls = 0;
    const expandoGfx = Object.assign([], {
      fillStyle() {
        expandoCalls += 1;
      },
      fillRect() {
        expandoCalls += 1;
      },
    });
    expect(drawLowHpCornerBrackets([] as unknown as LowHpWarningGraphicsLike, 540, 960, activeState)).toBe(false);
    expect(drawLowHpCornerBrackets(expandoGfx as unknown as LowHpWarningGraphicsLike, 540, 960, activeState)).toBe(
      false,
    );
    expect(expandoCalls).toBe(0);

    // Array `state` (bare and with expando active state properties)
    const expandoState = Object.assign([], activeState);
    expect(drawLowHpCornerBrackets(validGfx, 540, 960, [] as unknown as LowHpWarningState)).toBe(false);
    expect(drawLowHpCornerBrackets(validGfx, 540, 960, expandoState as unknown as LowHpWarningState)).toBe(false);
    expect(fillStyleCalls).toBe(0);
    expect(fillRectCalls).toBe(0);

    // Positive control: plain object `g` and plain object `state` render normally
    expect(drawLowHpCornerBrackets(validGfx, 540, 960, activeState)).toBe(true);
    expect(fillStyleCalls).toBeGreaterThan(0);
    expect(fillRectCalls).toBeGreaterThan(0);
  });
});
