import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARMOR_DEFLECT_ASPHALT_HEX,
  ARMOR_DEFLECT_BACKING_HEX,
  ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
  ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX,
  ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX,
  ARMOR_DEFLECT_ELEVATED_ASPHALT_HEX,
  ARMOR_DEFLECT_MAX_LIFE_MS,
  ARMOR_DEFLECT_MIN_LIFE_MS,
  ARMOR_DEFLECT_REDLINE_FLASH_HEX,
  ARMOR_DEFLECT_REDLINE_STEADY_HEX,
  ARMOR_DEFLECT_STEEL_FLASH_HEX,
  ARMOR_DEFLECT_STEEL_STEADY_HEX,
  ARMOR_DEFLECT_THROTTLED_ALPHA_SCALE,
  ArmorDeflectFxPool,
  DEFAULT_ACCESSIBILITY,
  MAX_ARMOR_DEFLECT_CUES,
  resolveArmorDeflectFlash,
  type AccessibilitySettings,
  type ArmorDeflectClipBounds,
  type ArmorDeflectGraphicsLike,
  type ArmorDeflectTriggerInput,
} from '../src/render/index';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Contrast & Relative Luminance Helpers
// ---------------------------------------------------------------------------

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexRelLum(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------------------
// Recording Graphics Spies (WebGL with fillTriangle & Canvas2D without)
// ---------------------------------------------------------------------------

interface RecordedVertex {
  readonly x: number;
  readonly y: number;
}

interface RecordedShape {
  readonly kind: 'tri' | 'poly';
  readonly color: number;
  readonly alpha: number;
  readonly vertices: readonly RecordedVertex[];
}

class RecordingArmorGraphics implements ArmorDeflectGraphicsLike {
  public readonly shapes: RecordedShape[] = [];
  public fillStyleCalls = 0;
  public lineStyleCalls = 0;
  public fillRectCalls = 0;
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  public nonFiniteCalls = 0;
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  private curColor = 0xffffff;
  private curAlpha = 1;
  private curPath: RecordedVertex[] = [];

  constructor(mode: 'webgl' | 'canvas2d') {
    if (mode === 'webgl') {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        this.shapes.push({
          kind: 'tri',
          color: this.curColor,
          alpha: this.curAlpha,
          vertices: [
            { x: x0, y: y0 },
            { x: x1, y: y1 },
            { x: x2, y: y2 },
          ],
        });
        return this;
      };
    }
  }

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nonFiniteCalls += 1;
      }
    }
  }

  public reset(): void {
    this.shapes.length = 0;
    this.fillStyleCalls = 0;
    this.lineStyleCalls = 0;
    this.fillRectCalls = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.nonFiniteCalls = 0;
    this.curPath = [];
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.checkFinite(color, alpha);
    this.curColor = color;
    this.curAlpha = alpha;
    return this;
  }

  public lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.lineStyleCalls += 1;
    this.checkFinite(lineWidth, color, alpha);
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRectCalls += 1;
    this.checkFinite(x, y, w, h);
    return this;
  }

  public beginPath(): this {
    this.curPath = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push({ x, y });
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push({ x, y });
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.fillPathCalls += 1;
    this.shapes.push({
      kind: 'poly',
      color: this.curColor,
      alpha: this.curAlpha,
      vertices: this.curPath.slice(),
    });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

const HIGHWAY_BOUNDS: ArmorDeflectClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 820,
};

function makeAccessibility(
  flashEnabled: boolean,
  flashIntensity: number,
): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled,
    flashIntensity,
  };
}

function makeInput(overrides: Partial<ArmorDeflectTriggerInput> = {}): ArmorDeflectTriggerInput {
  return {
    x: 270,
    y: 420,
    impactAngle: -Math.PI * 0.5,
    hardness: 0.75,
    isCrit: false,
    isRedline: false,
    armorMitigatedRatio: 0.55,
    ...overrides,
  };
}

function assertAllVerticesInsideClip(
  shapes: readonly RecordedShape[],
  bounds: ArmorDeflectClipBounds,
  label: string,
): void {
  expect(shapes.length, `${label}: expected drawn shapes`).toBeGreaterThan(0);
  for (let i = 0; i < shapes.length; i += 1) {
    const shape = shapes[i]!;
    expect(shape.vertices.length, `${label} shape[${i}] vertex count`).toBeGreaterThanOrEqual(3);
    for (let v = 0; v < shape.vertices.length; v += 1) {
      const pt = shape.vertices[v]!;
      expect(Number.isFinite(pt.x), `${label} shape[${i}].v[${v}].x finite`).toBe(true);
      expect(Number.isFinite(pt.y), `${label} shape[${i}].v[${v}].y finite`).toBe(true);
      expect(pt.x, `${label} shape[${i}].v[${v}].x >= minX`).toBeGreaterThanOrEqual(bounds.minX);
      expect(pt.x, `${label} shape[${i}].v[${v}].x <= maxX`).toBeLessThanOrEqual(bounds.maxX);
      expect(pt.y, `${label} shape[${i}].v[${v}].y >= minY`).toBeGreaterThanOrEqual(bounds.minY);
      expect(pt.y, `${label} shape[${i}].v[${v}].y <= maxY`).toBeLessThanOrEqual(bounds.maxY);
    }
  }
}

// ---------------------------------------------------------------------------
// Test Suites
// ---------------------------------------------------------------------------

describe('ArmorDeflectFxPool', () => {
  describe('1. Pool capacity, oldest-slot eviction, lifecycle & zero-GC slot reuse', () => {
    it('caps active cues at MAX_ARMOR_DEFLECT_CUES (18), reuses expired slots, and evicts oldest slot when full', () => {
      expect(MAX_ARMOR_DEFLECT_CUES).toBe(18);
      const pool = new ArmorDeflectFxPool();
      expect(pool.isActive()).toBe(false);
      expect(pool.getActiveCount()).toBe(0);

      // Slot 0: earliest and aged (+40ms)
      expect(pool.trigger(makeInput({ x: 100, hardness: 0.2, armorMitigatedRatio: 0.1 }))).toBe(true);
      pool.update(40);

      // Fill slots 1..17 at elapsed=0
      for (let i = 1; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
        expect(pool.trigger(makeInput({ x: 100 + i }))).toBe(true);
      }
      expect(pool.isActive()).toBe(true);
      expect(pool.getActiveCount()).toBe(MAX_ARMOR_DEFLECT_CUES);

      // Next trigger at full capacity must evict oldest (x=100, elapsed=40)
      expect(pool.trigger(makeInput({ x: 400 }))).toBe(true);
      expect(pool.getActiveCount()).toBe(MAX_ARMOR_DEFLECT_CUES);
      let xs = new Set(pool.getActiveSnapshots().map((s) => s.x));
      expect(xs.has(100)).toBe(false);
      expect(xs.has(400)).toBe(true);
      expect(xs.has(101)).toBe(true);

      // Tie-break when remaining slots are all elapsed=0: evicts earliest seq (x=101)
      expect(pool.trigger(makeInput({ x: 401 }))).toBe(true);
      expect(pool.getActiveCount()).toBe(MAX_ARMOR_DEFLECT_CUES);
      xs = new Set(pool.getActiveSnapshots().map((s) => s.x));
      expect(xs.has(101)).toBe(false);
      expect(xs.has(401)).toBe(true);
      expect(xs.has(102)).toBe(true);

      // Sustained burst well beyond capacity stays strictly capped at 18
      for (let k = 0; k < 50; k += 1) {
        expect(pool.trigger(makeInput({ x: 200 + k }))).toBe(true);
        expect(pool.getActiveCount()).toBe(MAX_ARMOR_DEFLECT_CUES);
      }

      // Clear resets all slots and cooldown
      pool.clear();
      expect(pool.isActive()).toBe(false);
      expect(pool.getActiveCount()).toBe(0);
      expect(pool.getBrightCooldownRemainingMs()).toBe(0);
      expect(pool.getActiveSnapshots()).toEqual([]);
    });

    it('reuses pre-allocated slot objects with zero steady-state allocations across trigger/update/render churn', () => {
      const pool = new ArmorDeflectFxPool();
      const internalSlots = (pool as unknown as { slots: object[] }).slots;
      expect(internalSlots).toHaveLength(MAX_ARMOR_DEFLECT_CUES);
      const originalRefs = internalSlots.slice();

      // Zero-alloc noop spy for hot-path churn verification
      const zeroAllocGfx: ArmorDeflectGraphicsLike = {
        fillStyle: () => undefined,
        lineStyle: () => undefined,
        fillRect: () => undefined,
        fillTriangle: () => undefined,
        beginPath: () => undefined,
        moveTo: () => undefined,
        lineTo: () => undefined,
        closePath: () => undefined,
        fillPath: () => undefined,
        strokePath: () => undefined,
      };
      const zeroAllocCanvasGfx: ArmorDeflectGraphicsLike = {
        fillStyle: () => undefined,
        lineStyle: () => undefined,
        fillRect: () => undefined,
        beginPath: () => undefined,
        moveTo: () => undefined,
        lineTo: () => undefined,
        closePath: () => undefined,
        fillPath: () => undefined,
        strokePath: () => undefined,
      };

      const inputScratch: {
        x: number;
        y: number;
        impactAngle: number;
        hardness: number;
        isCrit: boolean;
        isRedline: boolean;
        armorMitigatedRatio: number;
      } = {
        x: 270,
        y: 400,
        impactAngle: -Math.PI * 0.5,
        hardness: 0.8,
        isCrit: false,
        isRedline: false,
        armorMitigatedRatio: 0.6,
      };

      for (let i = 0; i < 400; i += 1) {
        inputScratch.x = 120 + (i % 300);
        inputScratch.y = 180 + (i % 400);
        inputScratch.isCrit = i % 5 === 0;
        inputScratch.isRedline = i % 3 === 0;
        pool.trigger(inputScratch);
        pool.tickBrightCooldown(16);
        pool.update(16, false);
        pool.render(zeroAllocGfx, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        pool.render(zeroAllocCanvasGfx, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      }

      // Every single slot object reference is identical to construction time
      expect(internalSlots).toHaveLength(MAX_ARMOR_DEFLECT_CUES);
      for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
        expect(internalSlots[i]).toBe(originalRefs[i]);
      }
    });

    it('scales cue lifetime within [115, 165]ms by hardness/mitigation/isCrit and fades out monotonically', () => {
      const pool = new ArmorDeflectFxPool();

      pool.trigger(
        makeInput({ x: 150, hardness: 0, armorMitigatedRatio: 0, isCrit: false, isRedline: false }),
      );
      pool.trigger(
        makeInput({ x: 250, hardness: 0.8, armorMitigatedRatio: 0.5, isCrit: false, isRedline: false }),
      );
      pool.trigger(
        makeInput({ x: 350, hardness: 1.0, armorMitigatedRatio: 1.0, isCrit: true, isRedline: true }),
      );

      const snaps = pool.getActiveSnapshots();
      expect(snaps).toHaveLength(3);
      expect(snaps[0]!.lifeMs).toBe(ARMOR_DEFLECT_MIN_LIFE_MS);
      expect(snaps[1]!.lifeMs).toBeGreaterThan(snaps[0]!.lifeMs);
      expect(snaps[1]!.lifeMs).toBeLessThan(snaps[2]!.lifeMs);
      expect(snaps[2]!.lifeMs).toBe(ARMOR_DEFLECT_MAX_LIFE_MS);

      // Verify monotonic alpha decay on single cue
      pool.clear();
      pool.trigger(makeInput({ hardness: 0.5, armorMitigatedRatio: 0.4 }));
      const samplePeakAlpha = (): number => {
        const g = new RecordingArmorGraphics('webgl');
        pool.render(g, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        return g.shapes.reduce((m, s) => Math.max(m, s.alpha), 0);
      };
      const a0 = samplePeakAlpha();
      pool.update(35);
      const a1 = samplePeakAlpha();
      pool.update(35);
      const a2 = samplePeakAlpha();
      pool.update(35);
      const a3 = samplePeakAlpha();
      pool.update(100);
      const a4 = samplePeakAlpha();

      expect(a0).toBeGreaterThan(a1);
      expect(a1).toBeGreaterThan(a2);
      expect(a2).toBeGreaterThan(a3);
      expect(a3).toBeGreaterThan(0);
      expect(a4).toBe(0);
      expect(pool.isActive()).toBe(false);
    });
  });

  describe('2. WebGL & Canvas2D dual-path zero-strokePath, strict clipping, chevron/needle & crit differentiation', () => {
    it('emits 0 strokePath calls on both WebGL and Canvas2D with matching colors, alphas, and geometry layers', () => {
      const pool = new ArmorDeflectFxPool();

      // Light-armor 2-needle non-crit cue
      pool.trigger(
        makeInput({ hardness: 0.3, armorMitigatedRatio: 0.2, isCrit: false, isRedline: false }),
      );
      expect(pool.getActiveSnapshots()[0]!.needleCount).toBe(2);

      const wg2 = new RecordingArmorGraphics('webgl');
      const c2d2 = new RecordingArmorGraphics('canvas2d');
      pool.render(wg2, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      pool.render(c2d2, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

      // 2 chevron wings + 2 needles = 4 quads per pass * 2 passes (backing + steel) = 8 quads
      expect(c2d2.shapes).toHaveLength(8);
      expect(wg2.shapes).toHaveLength(16);
      expect(wg2.strokePathCalls).toBe(0);
      expect(c2d2.strokePathCalls).toBe(0);
      expect(wg2.lineStyleCalls).toBe(0);
      expect(c2d2.lineStyleCalls).toBe(0);
      expect(wg2.nonFiniteCalls).toBe(0);
      expect(c2d2.nonFiniteCalls).toBe(0);
      expect(c2d2.shapes.some((s) => s.color === ARMOR_DEFLECT_BACKING_HEX)).toBe(true);
      expect(c2d2.shapes.some((s) => s.color === ARMOR_DEFLECT_STEEL_FLASH_HEX)).toBe(true);
      expect(c2d2.shapes.some((s) => s.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX)).toBe(false);

      // Heavy-armor 3-needle crit cue adds the armor-piercing gold core needle
      pool.clear();
      pool.trigger(
        makeInput({ hardness: 0.9, armorMitigatedRatio: 0.7, isCrit: true, isRedline: false }),
      );
      expect(pool.getActiveSnapshots()[0]!.needleCount).toBe(3);

      const wgCrit = new RecordingArmorGraphics('webgl');
      const c2dCrit = new RecordingArmorGraphics('canvas2d');
      pool.render(wgCrit, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      pool.render(c2dCrit, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

      // Backing pass: 2 chev + 3 needles + 1 crit core = 6 quads
      // Steel pass: 2 chev + 3 needles = 5 quads
      // Crit gold core pass: 1 quad => Total 12 quads (24 WebGL tris)
      expect(c2dCrit.shapes).toHaveLength(12);
      expect(wgCrit.shapes).toHaveLength(24);
      expect(wgCrit.strokePathCalls).toBe(0);
      expect(c2dCrit.strokePathCalls).toBe(0);
      expect(c2dCrit.fillStyleCalls).toBe(3);
      expect(wgCrit.fillStyleCalls).toBe(3);
      expect(
        c2dCrit.shapes.filter((s) => s.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX),
      ).toHaveLength(1);
      expect(
        wgCrit.shapes.filter((s) => s.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX),
      ).toHaveLength(2);
    });

    it('orients glance chevron outward normal along impactAngle + PI and tangent needles within impactAngle ± [0.36, 0.48]*PI', () => {
      const pool = new ArmorDeflectFxPool();
      const impactAngle = -Math.PI * 0.5; // Projectile flying straight up (-Y); normal is straight down (+Y)
      const cx = 270;
      const cy = 420;
      pool.trigger(makeInput({ x: cx, y: cy, impactAngle, hardness: 0.9, isCrit: true }));

      const c2d = new RecordingArmorGraphics('canvas2d');
      pool.render(c2d, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

      const steelPolys = c2d.shapes.filter((s) => s.color === ARMOR_DEFLECT_STEEL_FLASH_HEX);
      // First 2 steel polys are the glance chevron wings; next 3 are the metallic ricochet needles
      expect(steelPolys).toHaveLength(5);

      // Glance chevron outer apex sits along impactAngle + PI (+Y, i.e., y > cy)
      const leftWing = steelPolys[0]!;
      const rightWing = steelPolys[1]!;
      const apexPt = leftWing.vertices[0]!;
      expect(apexPt.x).toBeCloseTo(cx, 5);
      expect(apexPt.y).toBeGreaterThan(cy);
      // Wings sweep symmetrically left and right along armor tangent (±X)
      const chevronXs = [...leftWing.vertices, ...rightWing.vertices].map((v) => v.x);
      expect(Math.min(...chevronXs)).toBeLessThan(cx - 5);
      expect(Math.max(...chevronXs)).toBeGreaterThan(cx + 5);

      // Each ricochet needle angle lies strictly within impactAngle ± [0.36, 0.48] * PI
      for (let n = 2; n < 5; n += 1) {
        const needle = steelPolys[n]!;
        const tail = needle.vertices[0]!;
        const tip = needle.vertices[2]!;
        const dirAngle = Math.atan2(tip.y - tail.y, tip.x - tail.x);
        let delta = Math.abs(dirAngle - impactAngle);
        while (delta > Math.PI) delta = Math.abs(delta - Math.PI * 2);
        expect(delta / Math.PI, `needle[${n - 2}] offset in PI`).toBeGreaterThanOrEqual(0.36);
        expect(delta / Math.PI, `needle[${n - 2}] offset in PI`).toBeLessThanOrEqual(0.48);
      }

      // Crit gold core needle punches straight along impactAngle (-Y, tip.y < tail.y)
      const critPoly = c2d.shapes.find((s) => s.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX)!;
      const critTail = critPoly.vertices[0]!;
      const critTip = critPoly.vertices[2]!;
      expect(critTip.x).toBeCloseTo(critTail.x, 5);
      expect(critTip.y).toBeLessThan(critTail.y);
    });

    it('strictly clips EVERY vertex inside clipBounds across all 4 highway edges and corners on WebGL and Canvas2D', () => {
      const pool = new ArmorDeflectFxPool();
      const edgePoints: ReadonlyArray<readonly [number, number, number]> = [
        [HIGHWAY_BOUNDS.minX + 2, 400, -Math.PI * 0.5], // left edge
        [HIGHWAY_BOUNDS.maxX - 2, 400, -Math.PI * 0.5], // right edge
        [270, HIGHWAY_BOUNDS.minY + 2, -Math.PI * 0.5], // top HUD edge
        [270, HIGHWAY_BOUNDS.maxY - 2, -Math.PI * 0.5], // bottom defense line
        [HIGHWAY_BOUNDS.minX + 1, HIGHWAY_BOUNDS.minY + 1, -Math.PI * 0.35], // top-left corner
        [HIGHWAY_BOUNDS.maxX - 1, HIGHWAY_BOUNDS.maxY - 1, -Math.PI * 0.65], // bottom-right corner
      ];

      for (const [x, y, angle] of edgePoints) {
        expect(
          pool.trigger(makeInput({ x, y, impactAngle: angle, hardness: 0.95, isCrit: true })),
        ).toBe(true);
      }
      // Advance mid-flight so needles stretch well past bounds before clipping
      pool.update(45);

      const wg = new RecordingArmorGraphics('webgl');
      const c2d = new RecordingArmorGraphics('canvas2d');
      pool.render(wg, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      pool.render(c2d, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

      expect(wg.strokePathCalls).toBe(0);
      expect(c2d.strokePathCalls).toBe(0);
      expect(wg.nonFiniteCalls).toBe(0);
      expect(c2d.nonFiniteCalls).toBe(0);
      assertAllVerticesInsideClip(wg.shapes, HIGHWAY_BOUNDS, 'WebGL edge clipping');
      assertAllVerticesInsideClip(c2d.shapes, HIGHWAY_BOUNDS, 'Canvas2D edge clipping');
    });
  });

  describe('3. WCAG 1.4.11 (>= 3.05:1 vs #25282f & #333845) & strict [B] luminance monotonicity', () => {
    const surfaces = [
      { label: '#25282f', hex: ARMOR_DEFLECT_ASPHALT_HEX },
      { label: '#333845', hex: ARMOR_DEFLECT_ELEVATED_ASPHALT_HEX },
    ] as const;

    const variants = [
      {
        label: 'cold-steel normal',
        input: makeInput({ isCrit: false, isRedline: false }),
        steadyHex: ARMOR_DEFLECT_STEEL_STEADY_HEX,
        flashHex: ARMOR_DEFLECT_STEEL_FLASH_HEX,
      },
      {
        label: 'redline titanium-steel',
        input: makeInput({ isCrit: false, isRedline: true }),
        steadyHex: ARMOR_DEFLECT_REDLINE_STEADY_HEX,
        flashHex: ARMOR_DEFLECT_REDLINE_FLASH_HEX,
      },
      {
        label: 'crit armor-piercing gold core',
        input: makeInput({ isCrit: true, isRedline: false }),
        steadyHex: ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX,
        flashHex: ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX,
      },
    ] as const;

    const flashLevels = [0, 0.25, 0.5, 0.75, 1.0] as const;

    for (const variant of variants) {
      it(`${variant.label}: meets WCAG >= 3.05:1 over #25282f & #333845 and strictly monotonic 0% <= 50% <= 100%`, () => {
        const pool = new ArmorDeflectFxPool();
        pool.trigger(variant.input);

        const rawLums: number[] = [];
        const blendedLumsBySurface = surfaces.map(() => [] as number[]);

        for (const level of flashLevels) {
          const wg = new RecordingArmorGraphics('webgl');
          const c2d = new RecordingArmorGraphics('canvas2d');
          const acc = makeAccessibility(true, level);
          pool.render(wg, HIGHWAY_BOUNDS, acc);
          pool.render(c2d, HIGHWAY_BOUNDS, acc);

          const targetShapeWg = variant.input.isCrit
            ? wg.shapes[wg.shapes.length - 1]!
            : wg.shapes.find((s) => s.color !== ARMOR_DEFLECT_BACKING_HEX)!;
          const targetShapeC2d = variant.input.isCrit
            ? c2d.shapes[c2d.shapes.length - 1]!
            : c2d.shapes.find((s) => s.color !== ARMOR_DEFLECT_BACKING_HEX)!;

          // WebGL and Canvas2D color & alpha parity
          expect(targetShapeC2d.color).toBe(targetShapeWg.color);
          expect(targetShapeC2d.alpha).toBeCloseTo(targetShapeWg.alpha, 8);

          if (level === 0) {
            expect(targetShapeWg.color).toBe(variant.steadyHex);
          } else if (level === 1) {
            expect(targetShapeWg.color).toBe(variant.flashHex);
          }

          rawLums.push(hexRelLum(targetShapeWg.color));

          surfaces.forEach((surface, sIdx) => {
            const rawCr = contrastRatioHex(targetShapeWg.color, 1, surface.hex);
            const blendedCr = contrastRatioHex(
              targetShapeWg.color,
              targetShapeWg.alpha,
              surface.hex,
            );
            expect(
              rawCr,
              `${variant.label} raw CR vs ${surface.label} at flash=${level}`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              blendedCr,
              `${variant.label} blended CR vs ${surface.label} at flash=${level}`,
            ).toBeGreaterThanOrEqual(3.05);

            blendedLumsBySurface[sIdx]!.push(
              hexRelLum(blendOverBg(targetShapeWg.color, targetShapeWg.alpha, surface.hex)),
            );
          });
        }

        // Strict monotonicity: 0% <= 25% <= 50% <= 75% <= 100% AND 100% > 0%
        for (let i = 1; i < flashLevels.length; i += 1) {
          expect(rawLums[i]!).toBeGreaterThanOrEqual(rawLums[i - 1]!);
          for (let sIdx = 0; sIdx < surfaces.length; sIdx += 1) {
            expect(blendedLumsBySurface[sIdx]![i]!).toBeGreaterThanOrEqual(
              blendedLumsBySurface[sIdx]![i - 1]!,
            );
          }
        }
        expect(rawLums[flashLevels.length - 1]!).toBeGreaterThan(rawLums[0]!);
        for (let sIdx = 0; sIdx < surfaces.length; sIdx += 1) {
          expect(blendedLumsBySurface[sIdx]![flashLevels.length - 1]!).toBeGreaterThan(
            blendedLumsBySurface[sIdx]![0]!,
          );
        }
      });
    }
  });

  describe('4. WCAG 2.1 SC 2.3.1 340ms bright-flash refractory cooldown & tickBrightCooldown', () => {
    it('arms 340ms cooldown on bright trigger, attenuates cooldown repeats <= 0.36x with ΔL < 0.09, and restores bright via tickBrightCooldown', () => {
      expect(ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS).toBe(340);
      expect(ARMOR_DEFLECT_THROTTLED_ALPHA_SCALE).toBeLessThanOrEqual(0.36);

      const pool = new ArmorDeflectFxPool();

      // 1st hit acquires bright=true and arms full 340ms cooldown
      expect(pool.trigger(makeInput({ isCrit: true }))).toBe(true);
      expect(pool.getActiveSnapshots()[0]!.bright).toBe(true);
      expect(pool.getBrightCooldownRemainingMs()).toBe(340);

      const wgBright = new RecordingArmorGraphics('webgl');
      pool.render(wgBright, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      const brightSteelAlpha = wgBright.shapes.find(
        (s) => s.color === ARMOR_DEFLECT_STEEL_FLASH_HEX,
      )!.alpha;
      const brightCritAlpha = wgBright.shapes.find(
        (s) => s.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX,
      )!.alpha;

      // Expire 1st cue while advancing only 200ms (< 340ms)
      pool.update(200);
      expect(pool.isActive()).toBe(false);
      expect(pool.getBrightCooldownRemainingMs()).toBe(140);

      // Rapid repeat inside 340ms window MUST have bright=false, steady color, <= 0.36x alpha, and ΔL < 0.09
      expect(pool.trigger(makeInput({ isCrit: true }))).toBe(true);
      expect(pool.getActiveSnapshots()[0]!.bright).toBe(false);

      const wgThrottled = new RecordingArmorGraphics('webgl');
      pool.render(wgThrottled, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      const throttledSteel = wgThrottled.shapes.find(
        (s) => s.color === ARMOR_DEFLECT_STEEL_STEADY_HEX,
      )!;
      expect(throttledSteel).toBeDefined();
      // R114-2: throttled (!bright) slots emit 0 dark backing and 0 crit gold core (single unbacked streak <= 0.10)
      expect(
        wgThrottled.shapes.some((s) => s.color === ARMOR_DEFLECT_BACKING_HEX),
      ).toBe(false);
      expect(
        wgThrottled.shapes.some((s) => s.color === ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX),
      ).toBe(false);
      expect(
        wgThrottled.shapes.some((s) => s.color === ARMOR_DEFLECT_STEEL_FLASH_HEX),
      ).toBe(false);
      expect(
        wgThrottled.shapes.some((s) => s.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX),
      ).toBe(false);

      expect(throttledSteel.alpha / brightSteelAlpha).toBeLessThanOrEqual(0.36);
      expect(throttledSteel.alpha).toBeLessThanOrEqual(ARMOR_DEFLECT_THROTTLED_ALPHA_SCALE + 1e-9);
      expect(brightCritAlpha).toBeGreaterThan(0);

      // WCAG 2.1 SC 2.3.1 general flash safety: blended ΔL < 0.09 against both #25282f and #333845
      for (const bgHex of [ARMOR_DEFLECT_ASPHALT_HEX, ARMOR_DEFLECT_ELEVATED_ASPHALT_HEX]) {
        const bgLum = hexRelLum(bgHex);
        for (const shape of wgThrottled.shapes) {
          const dL = Math.abs(hexRelLum(blendOverBg(shape.color, shape.alpha, bgHex)) - bgLum);
          expect(dL, `throttled shape ΔL vs #${bgHex.toString(16)}`).toBeLessThan(0.09);
        }
      }

      // update(dt, false) expires active slot WITHOUT advancing bright cooldown
      pool.update(200, false);
      expect(pool.isActive()).toBe(false);
      expect(pool.getBrightCooldownRemainingMs()).toBe(140);

      // Hitstop wall-clock tickBrightCooldown drains remaining 140ms even while pool is empty
      pool.tickBrightCooldown(100);
      expect(pool.getBrightCooldownRemainingMs()).toBe(40);
      pool.tickBrightCooldown(40);
      expect(pool.getBrightCooldownRemainingMs()).toBe(0);

      // Next hit regains bright=true and re-arms full 340ms cooldown
      expect(pool.trigger(makeInput({ isCrit: true }))).toBe(true);
      expect(pool.getActiveSnapshots()[0]!.bright).toBe(true);
      expect(pool.getBrightCooldownRemainingMs()).toBe(340);
    });
  });

  describe('5. Accessibility Flash-OFF stability, gentle 2.5 -> 1.0 clamp & full boundary fail-closed hardening', () => {
    const BAD_NUMBERS = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e308,
      -1e308,
      Number.MAX_VALUE,
      -Number.MAX_VALUE,
      1e6 + 1,
      -(1e6 + 1),
    ] as const;

    it('keeps Flash-OFF geometry and colors completely steady and matches invalid flashIntensity / null / undefined accessibility', () => {
      const pool = new ArmorDeflectFxPool();
      pool.trigger(makeInput({ hardness: 0.9, isCrit: true }));

      for (const mode of ['webgl', 'canvas2d'] as const) {
        const refFlashOff = new RecordingArmorGraphics(mode);
        pool.render(refFlashOff, HIGHWAY_BOUNDS, makeAccessibility(false, 1.0));
        expect(refFlashOff.shapes.length).toBeGreaterThan(0);

        const refFlashZero = new RecordingArmorGraphics(mode);
        pool.render(refFlashZero, HIGHWAY_BOUNDS, makeAccessibility(true, 0));
        expect(refFlashZero.shapes).toEqual(refFlashOff.shapes);

        // Flash-OFF vs Flash-ON has identical geometry (zero flash-induced geometric strobe)
        const refFlashOn = new RecordingArmorGraphics(mode);
        pool.render(refFlashOn, HIGHWAY_BOUNDS, makeAccessibility(true, 1.0));
        expect(refFlashOn.shapes.map((s) => s.vertices)).toEqual(
          refFlashOff.shapes.map((s) => s.vertices),
        );

        // Gentle clamp: 2.5 -> 1.0 matches flashIntensity = 1.0 bit-for-bit
        expect(resolveArmorDeflectFlash(makeAccessibility(true, 2.5))).toBe(1);
        const clampedHigh = new RecordingArmorGraphics(mode);
        pool.render(clampedHigh, HIGHWAY_BOUNDS, makeAccessibility(true, 2.5));
        expect(clampedHigh.shapes).toEqual(refFlashOn.shapes);

        // All invalid flashIntensity values fail closed to exact Flash-OFF output
        for (const badFlash of [
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          -0.5,
          0,
          1e6 + 1,
          1e308,
          -1e308,
          Number.MAX_VALUE,
        ]) {
          expect(resolveArmorDeflectFlash(makeAccessibility(true, badFlash))).toBe(0);
          const g = new RecordingArmorGraphics(mode);
          pool.render(g, HIGHWAY_BOUNDS, makeAccessibility(true, badFlash));
          expect(g.nonFiniteCalls).toBe(0);
          expect(g.strokePathCalls).toBe(0);
          expect(g.shapes).toEqual(refFlashOff.shapes);
        }

        // null / undefined accessibility degrade safely to exact Flash-OFF output
        expect(resolveArmorDeflectFlash(null)).toBe(0);
        expect(resolveArmorDeflectFlash(undefined)).toBe(0);
        const gNull = new RecordingArmorGraphics(mode);
        const gUndef = new RecordingArmorGraphics(mode);
        pool.render(gNull, HIGHWAY_BOUNDS, null);
        pool.render(gUndef, HIGHWAY_BOUNDS, undefined);
        expect(gNull.shapes).toEqual(refFlashOff.shapes);
        expect(gUndef.shapes).toEqual(refFlashOff.shapes);
      }
    });

    it('fails closed on null/undefined/non-finite/extreme inputs across trigger, tickBrightCooldown, update, and render', () => {
      const pool = new ArmorDeflectFxPool();

      // trigger rejects null / undefined
      expect(pool.trigger(null)).toBe(false);
      expect(pool.trigger(undefined)).toBe(false);

      // trigger rejects every bad number on x, y, impactAngle, hardness, armorMitigatedRatio
      for (const bad of BAD_NUMBERS) {
        expect(pool.trigger(makeInput({ x: bad })), `x=${String(bad)}`).toBe(false);
        expect(pool.trigger(makeInput({ y: bad })), `y=${String(bad)}`).toBe(false);
        expect(pool.trigger(makeInput({ impactAngle: bad })), `angle=${String(bad)}`).toBe(false);
        expect(pool.trigger(makeInput({ hardness: bad })), `hardness=${String(bad)}`).toBe(false);
        expect(
          pool.trigger(makeInput({ armorMitigatedRatio: bad })),
          `ratio=${String(bad)}`,
        ).toBe(false);
      }
      expect(pool.isActive()).toBe(false);
      expect(pool.getActiveCount()).toBe(0);
      expect(pool.getBrightCooldownRemainingMs()).toBe(0);

      // Valid cue then hostile dtMs in tickBrightCooldown & update must not corrupt state or bypass 340ms cooldown
      expect(pool.trigger(makeInput({ isCrit: true }))).toBe(true);
      for (const badDt of [...BAD_NUMBERS, 0, -16]) {
        pool.tickBrightCooldown(badDt);
        pool.update(badDt);
      }
      expect(pool.getActiveCount()).toBe(1);
      expect(pool.getBrightCooldownRemainingMs()).toBe(ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS);
      expect(pool.getActiveSnapshots()[0]!.elapsedMs).toBe(0);

      // render guards null/undefined graphics and null/degenerate/inverted/extreme clipBounds
      expect(() => pool.render(null as never, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY)).not.toThrow();
      expect(() =>
        pool.render(undefined as never, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY),
      ).not.toThrow();

      const badBoundsList: Array<ArmorDeflectClipBounds | null | undefined> = [
        null,
        undefined,
        { minX: 490, maxX: 50, minY: 74, maxY: 820 },
        { minX: 50, maxX: 50, minY: 74, maxY: 820 },
        { minX: 50, maxX: 490, minY: 820, maxY: 74 },
        { minX: 50, maxX: 490, minY: 74, maxY: 74 },
        { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 },
        { minX: 50, maxX: Number.POSITIVE_INFINITY, minY: 74, maxY: 820 },
        { minX: -1e308, maxX: 490, minY: 74, maxY: 820 },
        { minX: 50, maxX: Number.MAX_VALUE, minY: 74, maxY: 820 },
        { minX: 50, maxX: 1e6 + 5, minY: 74, maxY: 820 },
      ];

      for (const badBounds of badBoundsList) {
        const wg = new RecordingArmorGraphics('webgl');
        const c2d = new RecordingArmorGraphics('canvas2d');
        expect(() =>
          pool.render(wg, badBounds as ArmorDeflectClipBounds, DEFAULT_ACCESSIBILITY),
        ).not.toThrow();
        expect(() =>
          pool.render(c2d, badBounds as ArmorDeflectClipBounds, DEFAULT_ACCESSIBILITY),
        ).not.toThrow();
        expect(wg.shapes).toHaveLength(0);
        expect(wg.fillStyleCalls).toBe(0);
        expect(c2d.shapes).toHaveLength(0);
        expect(c2d.fillStyleCalls).toBe(0);
      }

      // Completely off-bounds cue emits 0 draw calls and 0 fillStyle calls
      pool.clear();
      expect(pool.trigger(makeInput({ x: -200, y: 400 }))).toBe(true);
      const wgOff = new RecordingArmorGraphics('webgl');
      const c2dOff = new RecordingArmorGraphics('canvas2d');
      pool.render(wgOff, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      pool.render(c2dOff, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(wgOff.shapes).toHaveLength(0);
      expect(wgOff.fillStyleCalls).toBe(0);
      expect(c2dOff.shapes).toHaveLength(0);
      expect(c2dOff.fillStyleCalls).toBe(0);

      // [R15-4a] Near-edge slot whose conservative AABB overlaps clipBounds (x=10, impactAngle=0)
      // yet every geometric primitive clips to 0 vertices MUST emit 0 shapes AND 0 fillStyle calls!
      pool.clear();
      expect(
        pool.trigger(
          makeInput({
            x: 10,
            y: 420,
            impactAngle: 0,
            hardness: 0.9,
            armorMitigatedRatio: 0.6,
            isCrit: true,
          }),
        ),
      ).toBe(true);
      const wgNear = new RecordingArmorGraphics('webgl');
      const c2dNear = new RecordingArmorGraphics('canvas2d');
      pool.render(wgNear, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      pool.render(c2dNear, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(wgNear.shapes).toHaveLength(0);
      expect(wgNear.fillStyleCalls).toBe(0);
      expect(c2dNear.shapes).toHaveLength(0);
      expect(c2dNear.fillStyleCalls).toBe(0);

      // [R15-4b] High-coordinate boundary parity: x=999_998 must NOT split-tear between WebGL & Canvas2D,
      // and valid x=999_000 renders identical visible coverage on both WebGL and Canvas2D.
      pool.clear();
      const nearCapBounds: ArmorDeflectClipBounds = {
        minX: 999_900,
        maxX: 1_000_000,
        minY: 0,
        maxY: 800,
      };
      const acceptedNear1e6 = pool.trigger(
        makeInput({
          x: 999_998,
          y: 420,
          impactAngle: -Math.PI * 0.5,
          hardness: 0.9,
          armorMitigatedRatio: 0.6,
          isCrit: true,
        }),
      );
      const wgCap = new RecordingArmorGraphics('webgl');
      const c2dCap = new RecordingArmorGraphics('canvas2d');
      pool.render(wgCap, nearCapBounds, DEFAULT_ACCESSIBILITY);
      pool.render(c2dCap, nearCapBounds, DEFAULT_ACCESSIBILITY);
      expect(acceptedNear1e6).toBe(false);
      expect(wgCap.shapes.length).toBe(0);
      expect(c2dCap.shapes.length).toBe(0);

      // Valid max-headroom coordinate x=999_000 straddling clipBounds maxX=999_002 produces
      // non-zero, identical clipped color/alpha layers and in-bounds vertices on both WebGL and Canvas2D.
      pool.clear();
      const straddleHighBounds: ArmorDeflectClipBounds = {
        minX: 998_900,
        maxX: 999_002,
        minY: 0,
        maxY: 800,
      };
      expect(
        pool.trigger(
          makeInput({
            x: 999_000,
            y: 420,
            impactAngle: -Math.PI * 0.5,
            hardness: 0.9,
            armorMitigatedRatio: 0.6,
            isCrit: true,
          }),
        ),
      ).toBe(true);
      const wgHigh = new RecordingArmorGraphics('webgl');
      const c2dHigh = new RecordingArmorGraphics('canvas2d');
      pool.render(wgHigh, straddleHighBounds, DEFAULT_ACCESSIBILITY);
      pool.render(c2dHigh, straddleHighBounds, DEFAULT_ACCESSIBILITY);
      expect(wgHigh.shapes.length).toBeGreaterThan(0);
      expect(c2dHigh.shapes.length).toBeGreaterThan(0);
      expect(wgHigh.fillStyleCalls).toBe(c2dHigh.fillStyleCalls);
      const wgHighColors = new Set(wgHigh.shapes.map((s) => s.color));
      const c2dHighColors = new Set(c2dHigh.shapes.map((s) => s.color));
      expect(wgHighColors).toEqual(c2dHighColors);
      expect(wgHighColors.has(ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX)).toBe(true);
      for (const sh of [...wgHigh.shapes, ...c2dHigh.shapes]) {
        for (const v of sh.vertices) {
          expect(v.x).toBeGreaterThanOrEqual(straddleHighBounds.minX);
          expect(v.x).toBeLessThanOrEqual(straddleHighBounds.maxX);
          expect(v.y).toBeGreaterThanOrEqual(straddleHighBounds.minY);
          expect(v.y).toBeLessThanOrEqual(straddleHighBounds.maxY);
        }
      }

      // [R16-5] Partial/malformed Graphics objects must fail-closed without TypeError,
      // and non-boolean flashEnabled ('false') must resolve to 0 (strict === true).
      expect(
        resolveArmorDeflectFlash({
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: 'false' as unknown as boolean,
          flashIntensity: 1,
        }),
      ).toBe(0);
      expect(resolveArmorDeflectFlash('bad' as unknown as AccessibilitySettings)).toBe(0);

      pool.clear();
      expect(pool.trigger(makeInput({ x: 270, y: 420 }))).toBe(true);
      expect(() =>
        pool.render(
          { closePath() {}, fillPath() {} } as unknown as ArmorDeflectGraphicsLike,
          HIGHWAY_BOUNDS,
          DEFAULT_ACCESSIBILITY,
        ),
      ).not.toThrow();
      expect(() =>
        pool.render(
          { fillStyle() {}, closePath() {}, fillPath() {} } as unknown as ArmorDeflectGraphicsLike,
          HIGHWAY_BOUNDS,
          DEFAULT_ACCESSIBILITY,
        ),
      ).not.toThrow();
    });
  });

  describe('6. Static isolation & repository redline verification', () => {
    it('contains zero Phaser/DOM/Canvas/nondeterministic calls, zero strokePath calls, and zero forbidden terminology', () => {
      const source = readFileSync(
        resolve(process.cwd(), 'src/render/armorDeflectFx.ts'),
        'utf8',
      );
      expect(source).not.toMatch(/\bphaser\b/i);
      expect(source).not.toMatch(/\bwindow\b/);
      expect(source).not.toMatch(/\bdocument\b/);
      expect(source).not.toMatch(/\b(?:HTML|Offscreen)?Canvas(?:RenderingContext2D|Element)?\b/);
      expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
      expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
      expect(source).not.toMatch(/\bperformance\s*\.\s*now\b/);
      expect(source).not.toMatch(/\bstrokePath\s*\(/);
      expect(source).not.toMatch(/\bnew\s+(?:Map|Set)\b/);
      expect(source).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i);
      expect(source).not.toMatch(
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
      );
    });
  });
});
