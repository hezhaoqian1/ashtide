import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TURRET_DELIVERIES } from '../src/data/types.ts';
import {
  drawDeliveryProjectile,
  type DeliveryProjectilePassMode,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type ReturningBladePhase,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';

const DARK_BACKING_HEX = 0x0d1015;
const CHASSIS_DARK_HEX = 0x11151d;
const MORTAR_SHADOW_ALPHA = 0.42;

const HIGHWAY_CLIP: TurretClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 820,
};

const LAUNCH_CLIP: TurretClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 864,
};

const FLASH_TIERS = [
  { label: '0%', flashVisible: false, flashIntensity: 0 },
  { label: '50%', flashVisible: true, flashIntensity: 0.5 },
  { label: '100%', flashVisible: true, flashIntensity: 1.0 },
] as const;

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

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface RecordedStyleCall {
  readonly drawOrder: number;
  readonly color: number;
  readonly alpha: number;
}

type RecordedOp =
  | { readonly kind: 'fillStyle'; readonly color: number; readonly alpha: number }
  | {
      readonly kind: 'fillTriangle';
      readonly color: number;
      readonly alpha: number;
      readonly x0: number;
      readonly y0: number;
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
    }
  | {
      readonly kind: 'fillRect';
      readonly color: number;
      readonly alpha: number;
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };

class Pass2GraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly rects: RecordedRect[] = [];
  readonly styleCalls: RecordedStyleCall[] = [];
  readonly ops: RecordedOp[] = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private drawSeq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.styleCalls.push({ drawOrder: this.drawSeq, color, alpha });
    this.ops.push({ kind: 'fillStyle', color, alpha });
    return this;
  }

  lineStyle(_lineWidth: number, _color: number, _alpha = 1): this {
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      order: this.drawSeq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x,
      y,
      w,
      h,
    });
    this.ops.push({
      kind: 'fillRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      x,
      y,
      w,
      h,
    });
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
      order: this.drawSeq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    this.ops.push({
      kind: 'fillTriangle',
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

  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }

  assertClean(label: string): void {
    expect(this.strokePathCalls, `${label}: zero strokePath`).toBe(0);
    expect(this.forbiddenCalls, `${label}: zero forbidden WebGL calls`).toEqual([]);
    for (const tri of this.triangles) {
      for (const v of [tri.color, tri.alpha, tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2]) {
        expect(Number.isFinite(v), `${label}: finite triangle data`).toBe(true);
      }
    }
    for (const rect of this.rects) {
      for (const v of [rect.color, rect.alpha, rect.x, rect.y, rect.w, rect.h]) {
        expect(Number.isFinite(v), `${label}: finite rect data`).toBe(true);
      }
    }
  }

  assertNoOrphanFillStyles(label: string): void {
    const totalDraws = this.triangles.length + this.rects.length;
    for (let i = 0; i < this.styleCalls.length; i += 1) {
      const curr = this.styleCalls[i]!;
      const nextDrawOrder =
        i + 1 < this.styleCalls.length ? this.styleCalls[i + 1]!.drawOrder : totalDraws;
      expect(
        nextDrawOrder,
        `${label}: fillStyle#${i}(0x${curr.color.toString(16)}, ${curr.alpha}) must emit >= 1 primitive (orphan fillStyle detected)`,
      ).toBeGreaterThan(curr.drawOrder);
    }
  }
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function hexRelativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function isDarkBackingOrShadowTri(tri: RecordedTri): boolean {
  if (tri.color === DARK_BACKING_HEX) {
    return true;
  }
  if (tri.color === CHASSIS_DARK_HEX && Math.abs(tri.alpha - MORTAR_SHADOW_ALPHA) < 1e-6) {
    return true;
  }
  return false;
}

function stripTriOrder(tri: RecordedTri): Omit<RecordedTri, 'order'> {
  return {
    color: tri.color,
    alpha: tri.alpha,
    x0: tri.x0,
    y0: tri.y0,
    x1: tri.x1,
    y1: tri.y1,
    x2: tri.x2,
    y2: tri.y2,
  };
}

function stripRectOrder(rect: RecordedRect): Omit<RecordedRect, 'order'> {
  return {
    color: rect.color,
    alpha: rect.alpha,
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
  };
}

function triCanonicalKey(tri: Omit<RecordedTri, 'order'>): string {
  return [
    tri.color.toString(16),
    tri.alpha.toFixed(12),
    tri.x0.toFixed(10),
    tri.y0.toFixed(10),
    tri.x1.toFixed(10),
    tri.y1.toFixed(10),
    tri.x2.toFixed(10),
    tri.y2.toFixed(10),
  ].join('|');
}

function rectCanonicalKey(rect: Omit<RecordedRect, 'order'>): string {
  return [
    rect.color.toString(16),
    rect.alpha.toFixed(12),
    rect.x.toFixed(10),
    rect.y.toFixed(10),
    rect.w.toFixed(10),
    rect.h.toFixed(10),
  ].join('|');
}

function assertMultisetEqualTris(
  actual: readonly RecordedTri[],
  expected: readonly RecordedTri[],
  label: string,
): void {
  expect(actual.length, `${label}: triangle count match`).toBe(expected.length);
  const actualKeys = actual.map((t) => triCanonicalKey(stripTriOrder(t))).sort();
  const expectedKeys = expected.map((t) => triCanonicalKey(stripTriOrder(t))).sort();
  expect(actualKeys, `${label}: bit-identical triangle multiset`).toEqual(expectedKeys);
}

function assertMultisetEqualRects(
  actual: readonly RecordedRect[],
  expected: readonly RecordedRect[],
  label: string,
): void {
  expect(actual.length, `${label}: rect count match`).toBe(expected.length);
  const actualKeys = actual.map((r) => rectCanonicalKey(stripRectOrder(r))).sort();
  const expectedKeys = expected.map((r) => rectCanonicalKey(stripRectOrder(r))).sort();
  expect(actualKeys, `${label}: bit-identical rect multiset`).toEqual(expectedKeys);
}

function assertAllVertsInsideClip(
  tris: readonly RecordedTri[],
  clip: TurretClipBounds,
  label: string,
): void {
  for (const tri of tris) {
    for (const x of [tri.x0, tri.x1, tri.x2]) {
      expect(x, `${label}: x=${x} >= ${clip.minX}`).toBeGreaterThanOrEqual(clip.minX - 1e-6);
      expect(x, `${label}: x=${x} <= ${clip.maxX}`).toBeLessThanOrEqual(clip.maxX + 1e-6);
    }
    for (const y of [tri.y0, tri.y1, tri.y2]) {
      expect(y, `${label}: y=${y} >= ${clip.minY}`).toBeGreaterThanOrEqual(clip.minY - 1e-6);
      expect(y, `${label}: y=${y} <= ${clip.maxY}`).toBeLessThanOrEqual(clip.maxY + 1e-6);
    }
  }
}

interface ProjectileTestCase {
  readonly label: string;
  readonly proj: DeliveryProjectileSnapshot;
  readonly timeMs: number;
  readonly clipBounds?: TurretClipBounds;
  readonly reticleClipBounds?: TurretClipBounds;
}

function buildExhaustiveSingleProjectileMatrix(): readonly ProjectileTestCase[] {
  return [
    // 1. rapid_stream
    {
      label: 'rapid_stream base',
      proj: { x: 270, y: 440, vx: 0, vy: -820, radius: 5, delivery: 'rapid_stream' },
      timeMs: 120,
    },
    {
      label: 'rapid_stream redline+crit oblique',
      proj: {
        x: 245,
        y: 380,
        vx: 260,
        vy: -760,
        radius: 6,
        delivery: 'rapid_stream',
        inRedline: true,
        isCrit: true,
      },
      timeMs: 360,
    },
    // 2. pierce_slug
    {
      label: 'pierce_slug base',
      proj: { x: 270, y: 440, vx: 0, vy: -960, radius: 6, delivery: 'pierce_slug' },
      timeMs: 180,
    },
    {
      label: 'pierce_slug redline+crit oblique',
      proj: {
        x: 310,
        y: 410,
        vx: -340,
        vy: -880,
        radius: 7,
        delivery: 'pierce_slug',
        inRedline: true,
        isCrit: true,
      },
      timeMs: 410,
    },
    // 3. breach_scatter
    {
      label: 'breach_scatter base',
      proj: { x: 270, y: 520, vx: 0, vy: -700, radius: 5, delivery: 'breach_scatter' },
      timeMs: 220,
    },
    {
      label: 'breach_scatter redline+crit wide fan',
      proj: {
        x: 220,
        y: 500,
        vx: -280,
        vy: -640,
        radius: 8,
        delivery: 'breach_scatter',
        inRedline: true,
        isCrit: true,
      },
      timeMs: 540,
    },
    // 4. delayed_mortar
    {
      label: 'delayed_mortar early arc',
      proj: {
        x: 270,
        y: 620,
        vx: 0,
        vy: -420,
        radius: 7,
        delivery: 'delayed_mortar',
        targetX: 270,
        targetY: 320,
        blastRadius: 68,
        fuseProgress: 0.15,
      },
      timeMs: 250,
    },
    {
      label: 'delayed_mortar mid arc oblique with reticleClip',
      proj: {
        x: 230,
        y: 450,
        vx: 190,
        vy: -460,
        radius: 8,
        delivery: 'delayed_mortar',
        targetX: 310,
        targetY: 260,
        blastRadius: 72,
        fuseProgress: 0.5,
        inRedline: true,
        isCrit: true,
      },
      timeMs: 480,
      clipBounds: LAUNCH_CLIP,
      reticleClipBounds: HIGHWAY_CLIP,
    },
    {
      label: 'delayed_mortar late arc',
      proj: {
        x: 270,
        y: 265,
        vx: 0,
        vy: -240,
        radius: 7,
        delivery: 'delayed_mortar',
        targetX: 270,
        targetY: 240,
        blastRadius: 64,
        fuseProgress: 0.88,
      },
      timeMs: 710,
    },
    // 5. escalating_lance
    {
      label: 'escalating_lance pierce=0',
      proj: {
        x: 270,
        y: 440,
        vx: 0,
        vy: -920,
        radius: 5,
        delivery: 'escalating_lance',
        piercedCount: 0,
      },
      timeMs: 140,
    },
    {
      label: 'escalating_lance pierce=2 redline oblique',
      proj: {
        x: 250,
        y: 390,
        vx: 310,
        vy: -860,
        radius: 5,
        delivery: 'escalating_lance',
        piercedCount: 2,
        inRedline: true,
      },
      timeMs: 320,
    },
    {
      label: 'escalating_lance pierce=5 max escalation',
      proj: {
        x: 290,
        y: 330,
        vx: -210,
        vy: -900,
        radius: 6,
        delivery: 'escalating_lance',
        piercedCount: 5,
        inRedline: true,
        isCrit: true,
      },
      timeMs: 640,
    },
    // 6. returning_blade (all 3 phases)
    {
      label: 'returning_blade outbound',
      proj: {
        x: 270,
        y: 480,
        vx: 0,
        vy: -520,
        radius: 8,
        delivery: 'returning_blade',
        bladePhase: 'outbound',
      },
      timeMs: 190,
    },
    {
      label: 'returning_blade hover',
      proj: {
        x: 270,
        y: 290,
        vx: 0,
        vy: -10,
        radius: 9,
        delivery: 'returning_blade',
        bladePhase: 'hover',
        inRedline: true,
      },
      timeMs: 470,
    },
    {
      label: 'returning_blade return',
      proj: {
        x: 270,
        y: 540,
        vx: 90,
        vy: 560,
        radius: 9,
        delivery: 'returning_blade',
        bladePhase: 'return',
        inRedline: true,
        isCrit: true,
      },
      timeMs: 825,
    },
  ];
}

describe('R95-P1-6 Turret Visuals 2-Pass Delivery Projectiles Audit', () => {
  // -------------------------------------------------------------------------
  // 1. Default compatibility + 100% geometric equivalence + strict pass purity
  // -------------------------------------------------------------------------
  it('1. preserves bit-identical default/"both" output and splits all 6 deliveries (all variants/phases/flash tiers) cleanly into pure dark "backing" + zero-0x0d1015 "foreground" with 100% geometric equivalence', () => {
    const cases = buildExhaustiveSingleProjectileMatrix();

    for (const tc of cases) {
      for (const tier of FLASH_TIERS) {
        const ctx = `${tc.label} @flash=${tier.label}`;

        const gDefault = new Pass2GraphicsSpy();
        const gBoth = new Pass2GraphicsSpy();
        const gBk = new Pass2GraphicsSpy();
        const gFg = new Pass2GraphicsSpy();

        // Default (8 args) vs explicit 'both' (9th arg)
        drawDeliveryProjectile(
          gDefault,
          tc.proj,
          tier.flashVisible,
          tier.flashIntensity,
          tc.timeMs,
          tc.clipBounds,
          tc.reticleClipBounds,
          false,
        );
        const bothMode: DeliveryProjectilePassMode = 'both';
        const backingMode: DeliveryProjectilePassMode = 'backing';
        const foregroundMode: DeliveryProjectilePassMode = 'foreground';

        drawDeliveryProjectile(
          gBoth,
          tc.proj,
          tier.flashVisible,
          tier.flashIntensity,
          tc.timeMs,
          tc.clipBounds,
          tc.reticleClipBounds,
          false,
          bothMode,
        );
        drawDeliveryProjectile(
          gBk,
          tc.proj,
          tier.flashVisible,
          tier.flashIntensity,
          tc.timeMs,
          tc.clipBounds,
          tc.reticleClipBounds,
          false,
          backingMode,
        );
        drawDeliveryProjectile(
          gFg,
          tc.proj,
          tier.flashVisible,
          tier.flashIntensity,
          tc.timeMs,
          tc.clipBounds,
          tc.reticleClipBounds,
          false,
          foregroundMode,
        );

        gDefault.assertClean(`${ctx} default`);
        gBoth.assertClean(`${ctx} both`);
        gBk.assertClean(`${ctx} backing`);
        gFg.assertClean(`${ctx} foreground`);
        gDefault.assertNoOrphanFillStyles(`${ctx} default`);
        gBoth.assertNoOrphanFillStyles(`${ctx} both`);
        gBk.assertNoOrphanFillStyles(`${ctx} backing`);
        gFg.assertNoOrphanFillStyles(`${ctx} foreground`);

        // Invariant 1: omitted 9th arg === explicit 'both' bit-identically across every op
        expect(gBoth.ops, `${ctx}: explicit 'both' must match omitted 9th arg bit-identically`).toEqual(
          gDefault.ops,
        );

        // Non-empty split on both passes
        expect(gBk.triangles.length, `${ctx}: backing emits > 0 triangles`).toBeGreaterThan(0);
        expect(gFg.triangles.length, `${ctx}: foreground emits > 0 triangles`).toBeGreaterThan(0);

        // Backing purity: ONLY low-luminance dark backing / mortar drop shadow, ZERO bright foreground
        for (const tri of gBk.triangles) {
          expect(
            hexRelativeLuminance(tri.color),
            `${ctx}: backing color 0x${tri.color.toString(16)} must be ultra-dark (< 0.02 lum)`,
          ).toBeLessThan(0.02);
          expect(
            isDarkBackingOrShadowTri(tri),
            `${ctx}: backing tri color 0x${tri.color.toString(16)}@${tri.alpha} must be dark backing/shadow`,
          ).toBe(true);
        }

        // Foreground purity: ZERO 0x0d1015 dark backing leakage and ZERO mortar 0x11151d@0.42 drop-shadow leakage
        for (const tri of gFg.triangles) {
          expect(
            tri.color,
            `${ctx}: foreground must never emit 0x0d1015 dark backing`,
          ).not.toBe(DARK_BACKING_HEX);
          expect(
            isDarkBackingOrShadowTri(tri),
            `${ctx}: foreground must never emit dark backing or drop shadow`,
          ).toBe(false);
        }
        expect(
          gFg.triangles.some((t) => hexRelativeLuminance(t.color) >= 0.12),
          `${ctx}: foreground must contain luminous projectile geometry`,
        ).toBe(true);

        // Invariant 2: 'backing' + 'foreground' geometric union === 'both' bit-for-bit
        const combinedTris = [...gBk.triangles, ...gFg.triangles];
        const combinedRects = [...gBk.rects, ...gFg.rects];
        assertMultisetEqualTris(combinedTris, gBoth.triangles, `${ctx}: backing+fg tris vs both`);
        assertMultisetEqualRects(combinedRects, gBoth.rects, `${ctx}: backing+fg rects vs both`);

        // Stronger order-identity check for the 5 single-layer deliveries
        if (tc.proj.delivery !== 'delayed_mortar') {
          expect(
            combinedTris.map(stripTriOrder),
            `${ctx}: non-mortar backing+fg sequence must match 'both' in exact order`,
          ).toEqual(gBoth.triangles.map(stripTriOrder));
        } else {
          // For delayed_mortar, verify backing contains both reticle backing (0x0d1015@0.85), drop shadow (0x11151d@0.42), and shell casing (0x0d1015@1.0)
          expect(
            gBk.triangles.some((t) => t.color === DARK_BACKING_HEX && Math.abs(t.alpha - 0.85) < 1e-6),
            `${ctx}: mortar backing includes reticle 0x0d1015@0.85`,
          ).toBe(true);
          expect(
            gBk.triangles.some(
              (t) => t.color === CHASSIS_DARK_HEX && Math.abs(t.alpha - MORTAR_SHADOW_ALPHA) < 1e-6,
            ),
            `${ctx}: mortar backing includes ground drop-shadow 0x11151d@0.42`,
          ).toBe(true);
          expect(
            gBk.triangles.some((t) => t.color === DARK_BACKING_HEX && Math.abs(t.alpha - 1) < 1e-6),
            `${ctx}: mortar backing includes shell casing/fin 0x0d1015@1.0`,
          ).toBe(true);

          // Foreground preserves fin (0xd9cbb5) < bomb body (0x687382) < nose collar (0x11151d@1.0) < warhead cap
          const finOrder = gFg.triangles.find((t) => t.color === 0xd9cbb5)!.order;
          const bodyOrder = gFg.triangles.find((t) => t.color === 0x687382)!.order;
          const collarOrder = gFg.triangles.find(
            (t) => t.color === CHASSIS_DARK_HEX && Math.abs(t.alpha - 1) < 1e-6,
          )!.order;
          const lastFgOrder = gFg.triangles[gFg.triangles.length - 1]!.order;
          expect(finOrder).toBeLessThan(bodyOrder);
          expect(bodyOrder).toBeLessThan(collarOrder);
          expect(collarOrder).toBeLessThan(lastFgOrder);
        }
      }
    }
  });

  // -------------------------------------------------------------------------
  // 2. Pool-wide 2-Pass across dense overlapping salvos — zero cross-projectile slicing
  // -------------------------------------------------------------------------
  it('2. eliminates cross-projectile dark-backing slicing across dense overlapping salvos (5x breach_scatter, 2x escalating_lance, 2x returning_blade, delayed_mortar + pierce_slug, and full 6-delivery mix)', () => {
    interface PoolEntry {
      readonly proj: DeliveryProjectileSnapshot;
      readonly clipBounds?: TurretClipBounds;
      readonly reticleClipBounds?: TurretClipBounds;
    }

    const scenarios: readonly { readonly name: string; readonly entries: readonly PoolEntry[] }[] = [
      {
        name: '5 overlapping breach_scatter fan pellets',
        entries: [-2, -1, 0, 1, 2].map((lane) => ({
          proj: {
            x: 270 + lane * 4.5,
            y: 520 + Math.abs(lane) * 2.5,
            vx: lane * 95,
            vy: -680,
            radius: 5.5,
            delivery: 'breach_scatter',
            inRedline: lane === 0,
            isCrit: Math.abs(lane) === 1,
          },
          clipBounds: HIGHWAY_CLIP,
        })),
      },
      {
        name: '2 overlapping escalating_lance salvo spears',
        entries: [
          {
            proj: {
              x: 266,
              y: 420,
              vx: 25,
              vy: -900,
              radius: 5,
              delivery: 'escalating_lance',
              piercedCount: 0,
              inRedline: false,
            },
            clipBounds: HIGHWAY_CLIP,
          },
          {
            proj: {
              x: 274,
              y: 432,
              vx: -25,
              vy: -900,
              radius: 5,
              delivery: 'escalating_lance',
              piercedCount: 4,
              inRedline: true,
            },
            clipBounds: HIGHWAY_CLIP,
          },
        ],
      },
      {
        name: '2 overlapping returning_blade crossed blades (outbound + return)',
        entries: [
          {
            proj: {
              x: 264,
              y: 440,
              vx: 30,
              vy: -480,
              radius: 9,
              delivery: 'returning_blade',
              bladePhase: 'outbound',
            },
            clipBounds: HIGHWAY_CLIP,
          },
          {
            proj: {
              x: 276,
              y: 446,
              vx: -30,
              vy: 520,
              radius: 9,
              delivery: 'returning_blade',
              bladePhase: 'return',
              inRedline: true,
            },
            clipBounds: HIGHWAY_CLIP,
          },
        ],
      },
      {
        name: 'overlapping delayed_mortar + pierce_slug',
        entries: [
          {
            proj: {
              x: 270,
              y: 420,
              vx: 0,
              vy: -440,
              radius: 7.5,
              delivery: 'delayed_mortar',
              targetX: 270,
              targetY: 360,
              blastRadius: 68,
              fuseProgress: 0.55,
            },
            clipBounds: LAUNCH_CLIP,
            reticleClipBounds: HIGHWAY_CLIP,
          },
          {
            proj: {
              x: 272,
              y: 405,
              vx: 15,
              vy: -940,
              radius: 6.5,
              delivery: 'pierce_slug',
              inRedline: true,
              isCrit: true,
            },
            clipBounds: HIGHWAY_CLIP,
          },
        ],
      },
      {
        name: 'all 6 deliveries overlapping simultaneously',
        entries: TURRET_DELIVERIES.map((delivery, idx) => ({
          proj: {
            x: 265 + idx * 2,
            y: 440 - idx * 3,
            vx: (idx - 2.5) * 40,
            vy: -760,
            radius: 7,
            delivery,
            targetX: 270,
            targetY: 380,
            blastRadius: 64,
            fuseProgress: 0.5,
            piercedCount: 3,
            bladePhase: 'hover' as ReturningBladePhase,
            inRedline: idx % 2 === 0,
            isCrit: idx % 3 === 0,
          },
          clipBounds: LAUNCH_CLIP,
          reticleClipBounds: delivery === 'delayed_mortar' ? HIGHWAY_CLIP : undefined,
        })),
      },
    ];

    const timeMs = 340;
    for (const sc of scenarios) {
      // Legacy single-pass 'both': prove later projectile's dark backing slices earlier projectile's bright foreground
      const gLegacy = new Pass2GraphicsSpy();
      for (const entry of sc.entries) {
        drawDeliveryProjectile(
          gLegacy,
          entry.proj,
          true,
          1.0,
          timeMs,
          entry.clipBounds,
          entry.reticleClipBounds,
          false,
          'both',
        );
      }
      gLegacy.assertClean(`${sc.name} legacy`);
      const legacyBackingOrders = gLegacy.triangles
        .filter(isDarkBackingOrShadowTri)
        .map((t) => t.order);
      const legacyBrightFgOrders = gLegacy.triangles
        .filter((t) => !isDarkBackingOrShadowTri(t) && hexRelativeLuminance(t.color) >= 0.12)
        .map((t) => t.order);
      expect(
        Math.max(...legacyBackingOrders),
        `${sc.name}: legacy single-pass demonstrates cross-projectile dark backing cutting earlier bright foreground`,
      ).toBeGreaterThan(Math.min(...legacyBrightFgOrders));

      // Pool-wide 2-Pass: ALL 'backing' first, then ALL 'foreground'
      const gPool = new Pass2GraphicsSpy();
      for (const entry of sc.entries) {
        drawDeliveryProjectile(
          gPool,
          entry.proj,
          true,
          1.0,
          timeMs,
          entry.clipBounds,
          entry.reticleClipBounds,
          false,
          'backing',
        );
      }
      const backingEndOrder = gPool.triangles.length;
      for (const entry of sc.entries) {
        drawDeliveryProjectile(
          gPool,
          entry.proj,
          true,
          1.0,
          timeMs,
          entry.clipBounds,
          entry.reticleClipBounds,
          false,
          'foreground',
        );
      }
      gPool.assertClean(`${sc.name} pool-2pass`);
      gPool.assertNoOrphanFillStyles(`${sc.name} pool-2pass`);

      // Total geometric multiset matches legacy single-pass 100% bit-for-bit
      assertMultisetEqualTris(gPool.triangles, gLegacy.triangles, `${sc.name}: pool 2-pass vs legacy tris`);
      assertMultisetEqualRects(gPool.rects, gLegacy.rects, `${sc.name}: pool 2-pass vs legacy rects`);

      // Strict global 2-pass separation: EVERY dark backing / drop-shadow index < EVERY foreground index
      const poolDarkTris = gPool.triangles.filter(isDarkBackingOrShadowTri);
      const poolFgTris = gPool.triangles.filter((t) => !isDarkBackingOrShadowTri(t));
      expect(poolDarkTris.length, `${sc.name}: dark backing tris present`).toBe(backingEndOrder);
      expect(poolFgTris.length, `${sc.name}: foreground tris present`).toBeGreaterThan(0);

      const maxDarkOrder = Math.max(...poolDarkTris.map((t) => t.order));
      const minFgOrder = Math.min(...poolFgTris.map((t) => t.order));
      expect(
        maxDarkOrder,
        `${sc.name}: global 2-Pass max backing order (${maxDarkOrder}) must be < min foreground order (${minFgOrder})`,
      ).toBeLessThan(minFgOrder);
      expect(maxDarkOrder).toBe(backingEndOrder - 1);
      expect(minFgOrder).toBe(backingEndOrder);
    }

    // Explicit returning_blade scratch isolation test: blade A & B interleaved must match standalone blade A/B bit-for-bit
    const bladeA: DeliveryProjectileSnapshot = {
      x: 180,
      y: 360,
      vx: 0,
      vy: -420,
      radius: 8,
      delivery: 'returning_blade',
      bladePhase: 'outbound',
    };
    const bladeB: DeliveryProjectileSnapshot = {
      x: 360,
      y: 520,
      vx: 0,
      vy: 480,
      radius: 10,
      delivery: 'returning_blade',
      bladePhase: 'return',
    };
    const gSoloA = new Pass2GraphicsSpy();
    const gSoloB = new Pass2GraphicsSpy();
    drawDeliveryProjectile(gSoloA, bladeA, true, 1.0, 415, undefined, undefined, false, 'foreground');
    drawDeliveryProjectile(gSoloB, bladeB, true, 1.0, 415, undefined, undefined, false, 'foreground');

    const gInterleaved = new Pass2GraphicsSpy();
    drawDeliveryProjectile(gInterleaved, bladeA, true, 1.0, 415, undefined, undefined, false, 'backing');
    drawDeliveryProjectile(gInterleaved, bladeB, true, 1.0, 415, undefined, undefined, false, 'backing');
    const fgStart = gInterleaved.triangles.length;
    drawDeliveryProjectile(gInterleaved, bladeA, true, 1.0, 415, undefined, undefined, false, 'foreground');
    const fgMid = gInterleaved.triangles.length;
    drawDeliveryProjectile(gInterleaved, bladeB, true, 1.0, 415, undefined, undefined, false, 'foreground');

    expect(
      gInterleaved.triangles.slice(fgStart, fgMid).map(stripTriOrder),
      'interleaved bladeA foreground must match standalone bladeA (zero scratch contamination from bladeB)',
    ).toEqual(gSoloA.triangles.map(stripTriOrder));
    expect(
      gInterleaved.triangles.slice(fgMid).map(stripTriOrder),
      'interleaved bladeB foreground must match standalone bladeB',
    ).toEqual(gSoloB.triangles.map(stripTriOrder));
  });

  // -------------------------------------------------------------------------
  // 3. Clipping: zero orphan fillStyle when fully clipped + dual-clip mortar semantics
  // -------------------------------------------------------------------------
  it('3. emits zero orphan fillStyle when fully clipped, clips identically in 2-Pass, and preserves delayed_mortar reticleClipBounds vs clipBounds semantics', () => {
    const passModes: readonly DeliveryProjectilePassMode[] = ['both', 'backing', 'foreground'];

    // 3A. Completely out-of-bounds projectiles across all 6 deliveries & all 3 pass modes -> 0 tris & 0 fillStyle
    const offscreenPositions: readonly (readonly [string, number, number])[] = [
      ['far left', -220, 400],
      ['far right', 760, 400],
      ['above HUD', 270, -180],
      ['below defense line', 270, 1080],
    ];
    for (const delivery of TURRET_DELIVERIES) {
      const bladePhases: readonly ReturningBladePhase[] =
        delivery === 'returning_blade' ? ['outbound', 'hover', 'return'] : ['outbound'];
      for (const bladePhase of bladePhases) {
        for (const [posLabel, ox, oy] of offscreenPositions) {
          for (const passMode of passModes) {
            const g = new Pass2GraphicsSpy();
            drawDeliveryProjectile(
              g,
              {
                x: ox,
                y: oy,
                vx: 0,
                vy: -600,
                radius: 7,
                delivery,
                bladePhase,
                targetX: ox,
                targetY: oy,
                blastRadius: 60,
                fuseProgress: 0.5,
                piercedCount: 3,
                inRedline: true,
              },
              true,
              1.0,
              250,
              HIGHWAY_CLIP,
              delivery === 'delayed_mortar' ? HIGHWAY_CLIP : undefined,
              false,
              passMode,
            );
            const ctx = `offscreen ${delivery}/${bladePhase} ${posLabel} mode=${passMode}`;
            g.assertClean(ctx);
            expect(g.triangles.length, `${ctx}: 0 triangles`).toBe(0);
            expect(g.rects.length, `${ctx}: 0 rects`).toBe(0);
            expect(g.styleCalls.length, `${ctx}: 0 orphan fillStyle calls`).toBe(0);
          }
        }
      }
    }

    // 3B. Invalid / degenerate clipBounds -> 0 tris & 0 fillStyle across all modes
    for (const badClip of [
      { minX: 490, maxX: 50, minY: 74, maxY: 820 },
      { minX: 270, maxX: 270, minY: 74, maxY: 820 },
      { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 },
    ] satisfies readonly TurretClipBounds[]) {
      for (const passMode of passModes) {
        const g = new Pass2GraphicsSpy();
        drawDeliveryProjectile(
          g,
          { x: 270, y: 400, vx: 0, vy: -800, radius: 7, delivery: 'pierce_slug' },
          true,
          1.0,
          250,
          badClip,
          undefined,
          false,
          passMode,
        );
        expect(g.triangles.length).toBe(0);
        expect(g.styleCalls.length).toBe(0);
      }
    }

    // 3C. Edge-clipped equivalence across all 6 deliveries
    for (const delivery of TURRET_DELIVERIES) {
      const proj: DeliveryProjectileSnapshot = {
        x: 52,
        y: 78,
        vx: -180,
        vy: -640,
        radius: 8,
        delivery,
        targetX: 52,
        targetY: 78,
        blastRadius: 68,
        fuseProgress: 0.45,
        piercedCount: 4,
        bladePhase: 'return',
        inRedline: true,
        isCrit: true,
      };
      const gBoth = new Pass2GraphicsSpy();
      const gBk = new Pass2GraphicsSpy();
      const gFg = new Pass2GraphicsSpy();
      drawDeliveryProjectile(gBoth, proj, true, 1.0, 320, HIGHWAY_CLIP, HIGHWAY_CLIP, false, 'both');
      drawDeliveryProjectile(gBk, proj, true, 1.0, 320, HIGHWAY_CLIP, HIGHWAY_CLIP, false, 'backing');
      drawDeliveryProjectile(gFg, proj, true, 1.0, 320, HIGHWAY_CLIP, HIGHWAY_CLIP, false, 'foreground');

      gBoth.assertClean(`edge-clip ${delivery} both`);
      gBk.assertClean(`edge-clip ${delivery} backing`);
      gFg.assertClean(`edge-clip ${delivery} foreground`);
      gBoth.assertNoOrphanFillStyles(`edge-clip ${delivery} both`);
      gBk.assertNoOrphanFillStyles(`edge-clip ${delivery} backing`);
      gFg.assertNoOrphanFillStyles(`edge-clip ${delivery} foreground`);

      assertAllVertsInsideClip(gBoth.triangles, HIGHWAY_CLIP, `edge-clip ${delivery} both`);
      assertAllVertsInsideClip(gBk.triangles, HIGHWAY_CLIP, `edge-clip ${delivery} backing`);
      assertAllVertsInsideClip(gFg.triangles, HIGHWAY_CLIP, `edge-clip ${delivery} foreground`);
      assertMultisetEqualTris(
        [...gBk.triangles, ...gFg.triangles],
        gBoth.triangles,
        `edge-clip ${delivery} 2-pass vs both`,
      );
    }

    // 3D. delayed_mortar dual-clip: reticle strictly clipped to reticleClipBounds (y <= 820) while airborne shell emerges in clipBounds (y <= 864)
    const launchingMortar: DeliveryProjectileSnapshot = {
      x: 270,
      y: 838,
      vx: 0,
      vy: -360,
      radius: 8,
      delivery: 'delayed_mortar',
      targetX: 270,
      targetY: 805,
      blastRadius: 65,
      fuseProgress: 0.12,
    };
    const gMortarBoth = new Pass2GraphicsSpy();
    const gMortarBk = new Pass2GraphicsSpy();
    const gMortarFg = new Pass2GraphicsSpy();
    drawDeliveryProjectile(gMortarBoth, launchingMortar, true, 1.0, 220, LAUNCH_CLIP, HIGHWAY_CLIP, false, 'both');
    drawDeliveryProjectile(gMortarBk, launchingMortar, true, 1.0, 220, LAUNCH_CLIP, HIGHWAY_CLIP, false, 'backing');
    drawDeliveryProjectile(gMortarFg, launchingMortar, true, 1.0, 220, LAUNCH_CLIP, HIGHWAY_CLIP, false, 'foreground');

    gMortarBk.assertClean('dual-clip mortar backing');
    gMortarFg.assertClean('dual-clip mortar foreground');
    gMortarBk.assertNoOrphanFillStyles('dual-clip mortar backing');
    gMortarFg.assertNoOrphanFillStyles('dual-clip mortar foreground');
    assertMultisetEqualTris(
      [...gMortarBk.triangles, ...gMortarFg.triangles],
      gMortarBoth.triangles,
      'dual-clip mortar 2-pass vs both',
    );
    assertAllVertsInsideClip(gMortarBk.triangles, LAUNCH_CLIP, 'dual-clip mortar backing in LAUNCH_CLIP');
    assertAllVertsInsideClip(gMortarFg.triangles, LAUNCH_CLIP, 'dual-clip mortar fg in LAUNCH_CLIP');

    // Reticle backing (0x0d1015@0.85) stays strictly <= HIGHWAY_CLIP.maxY (820)
    const reticleBkTris = gMortarBk.triangles.filter(
      (t) => t.color === DARK_BACKING_HEX && Math.abs(t.alpha - 0.85) < 1e-6,
    );
    expect(reticleBkTris.length).toBeGreaterThan(0);
    assertAllVertsInsideClip(reticleBkTris, HIGHWAY_CLIP, 'dual-clip mortar reticle backing <= 820');

    // Shell backing (0x0d1015@1.0) & shell body (0x687382) visibly emerge into (820, 864]
    const shellBkTris = gMortarBk.triangles.filter(
      (t) => t.color === DARK_BACKING_HEX && Math.abs(t.alpha - 1) < 1e-6,
    );
    const shellBodyTris = gMortarFg.triangles.filter((t) => t.color === 0x687382);
    expect(shellBkTris.some((t) => Math.max(t.y0, t.y1, t.y2) > HIGHWAY_CLIP.maxY)).toBe(true);
    expect(shellBodyTris.some((t) => Math.max(t.y0, t.y1, t.y2) > HIGHWAY_CLIP.maxY)).toBe(true);

    // 3E. delayed_mortar with invalid reticleClipBounds skips reticle cleanly while drawing shell in all 3 modes
    const invalidReticleClip: TurretClipBounds = { minX: 400, maxX: 100, minY: 74, maxY: 820 };
    const gInvBoth = new Pass2GraphicsSpy();
    const gInvBk = new Pass2GraphicsSpy();
    const gInvFg = new Pass2GraphicsSpy();
    drawDeliveryProjectile(gInvBoth, launchingMortar, true, 1.0, 220, LAUNCH_CLIP, invalidReticleClip, false, 'both');
    drawDeliveryProjectile(gInvBk, launchingMortar, true, 1.0, 220, LAUNCH_CLIP, invalidReticleClip, false, 'backing');
    drawDeliveryProjectile(gInvFg, launchingMortar, true, 1.0, 220, LAUNCH_CLIP, invalidReticleClip, false, 'foreground');
    gInvBk.assertNoOrphanFillStyles('invalid-reticle mortar backing');
    gInvFg.assertNoOrphanFillStyles('invalid-reticle mortar foreground');
    expect(
      gInvBk.triangles.some((t) => t.color === DARK_BACKING_HEX && Math.abs(t.alpha - 0.85) < 1e-6),
      'invalid reticleClipBounds skips reticle backing',
    ).toBe(false);
    expect(gInvBk.triangles.length).toBeGreaterThan(0);
    expect(gInvFg.triangles.length).toBeGreaterThan(0);
    assertMultisetEqualTris(
      [...gInvBk.triangles, ...gInvFg.triangles],
      gInvBoth.triangles,
      'invalid-reticle mortar 2-pass vs both',
    );

    // 3F. delayed_mortar where reticle is completely clipped out while shell is visible -> 0 orphan reticle fillStyle
    const reticleOffscreenMortar: DeliveryProjectileSnapshot = {
      ...launchingMortar,
      targetX: -200,
      targetY: -200,
    };
    const gRetOffBk = new Pass2GraphicsSpy();
    const gRetOffFg = new Pass2GraphicsSpy();
    drawDeliveryProjectile(gRetOffBk, reticleOffscreenMortar, true, 1.0, 220, LAUNCH_CLIP, HIGHWAY_CLIP, false, 'backing');
    drawDeliveryProjectile(gRetOffFg, reticleOffscreenMortar, true, 1.0, 220, LAUNCH_CLIP, HIGHWAY_CLIP, false, 'foreground');
    gRetOffBk.assertNoOrphanFillStyles('reticle-offscreen mortar backing');
    gRetOffFg.assertNoOrphanFillStyles('reticle-offscreen mortar foreground');
    expect(gRetOffBk.triangles.some((t) => Math.abs(t.alpha - 0.85) < 1e-6)).toBe(false);

    // 3G. State restoration check: unclipped draw after clipped/offscreen draws must remain unclipped & bit-identical
    const unclippedProj: DeliveryProjectileSnapshot = {
      x: 20,
      y: 20,
      vx: 0,
      vy: -700,
      radius: 6,
      delivery: 'rapid_stream',
    };
    const gFresh = new Pass2GraphicsSpy();
    drawDeliveryProjectile(gFresh, unclippedProj, true, 1.0, 220);
    const gAfterClip = new Pass2GraphicsSpy();
    drawDeliveryProjectile(gAfterClip, unclippedProj, true, 1.0, 220, HIGHWAY_CLIP, undefined, false, 'backing');
    expect(gAfterClip.triangles.length).toBe(0);
    expect(gAfterClip.styleCalls.length).toBe(0);
    drawDeliveryProjectile(gAfterClip, unclippedProj, true, 1.0, 220);
    expect(gAfterClip.ops).toEqual(gFresh.ops);
  });

  // -------------------------------------------------------------------------
  // 4. reducedMotion invariance across all 3 pass modes + trig budget + hygiene
  // -------------------------------------------------------------------------
  it('4. honors reducedMotion=true bit-identically across all 6 deliveries & 3 pass modes, preserves returning_blade trig cache, and maintains zero-GC/code hygiene', () => {
    const timestamps = [0, 75, 420, 1999] as const;
    const passModes: readonly DeliveryProjectilePassMode[] = ['both', 'backing', 'foreground'];

    for (const delivery of TURRET_DELIVERIES) {
      const bladePhases: readonly ReturningBladePhase[] =
        delivery === 'returning_blade' ? ['outbound', 'hover', 'return'] : ['outbound'];
      for (const bladePhase of bladePhases) {
        const proj: DeliveryProjectileSnapshot = {
          x: 270,
          y: 440,
          vx: 0,
          vy: -420,
          radius: 8,
          delivery,
          bladePhase,
          targetX: 270,
          targetY: 280,
          blastRadius: 68,
          fuseProgress: 0.45,
          piercedCount: 2,
          inRedline: true,
        };
        for (const passMode of passModes) {
          const ref = new Pass2GraphicsSpy();
          drawDeliveryProjectile(ref, proj, true, 1.0, timestamps[0], undefined, undefined, true, passMode);
          ref.assertClean(`reducedMotion ${delivery}/${bladePhase} ${passMode} ref`);
          expect(ref.triangles.length).toBeGreaterThan(0);

          for (let ti = 1; ti < timestamps.length; ti += 1) {
            const cmp = new Pass2GraphicsSpy();
            drawDeliveryProjectile(
              cmp,
              proj,
              true,
              1.0,
              timestamps[ti]!,
              undefined,
              undefined,
              true,
              passMode,
            );
            cmp.assertClean(`reducedMotion ${delivery}/${bladePhase} ${passMode} t=${timestamps[ti]}`);
            expect(cmp.ops).toEqual(ref.ops);
          }
        }
      }
    }

    // Verify returning_blade 'both' mode keeps <= 24 cos+sin trig calls
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    try {
      for (const bladePhase of ['outbound', 'hover', 'return'] as readonly ReturningBladePhase[]) {
        cosSpy.mockClear();
        sinSpy.mockClear();
        const g = new Pass2GraphicsSpy();
        drawDeliveryProjectile(
          g,
          { x: 270, y: 440, vx: 0, vy: -420, radius: 9, delivery: 'returning_blade', bladePhase },
          true,
          1.0,
          310,
          undefined,
          undefined,
          false,
          'both',
        );
        expect(cosSpy.mock.calls.length + sinSpy.mock.calls.length).toBeLessThanOrEqual(24);
      }
    } finally {
      cosSpy.mockRestore();
      sinSpy.mockRestore();
    }

    // Source hygiene & zero-GC audit on src/render/turretVisuals.ts
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    expect(src.match(/\b[W\x77]ave\b|\x7aombie|\u50f5\u5c38|\u4e27\u5c38/g), 'zero banned terms').toBeNull();
    expect(
      src.match(/@ts-\x69gnore|@ts-\x65xpect-error|\x65slint-disable|console\.\x6cog|Math\.\x72andom/g),
      'zero forbidden pragmas/logging/RNG',
    ).toBeNull();
    expect(src.match(/:\s*\x61ny\b|\bas\s+\x61ny\b/g), 'zero unsafe casts').toBeNull();
    expect(src).toContain("export type DeliveryProjectilePassMode = 'both' | 'backing' | 'foreground';");
    expect(
      src.match(/\.\s*(strokePath|arc|fillCircle|strokeCircle|fillPath)\s*\(/g),
      'zero forbidden WebGL calls',
    ).toBeNull();
    const hotPath = src.slice(src.indexOf('export function drawDeliveryProjectile('));
    expect(hotPath).not.toMatch(/new\s+[A-Z]/);
    expect(hotPath).not.toMatch(/=>/);
  });
});
