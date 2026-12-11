import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  drawTurretShowcaseModal,
  type ShowcaseModalRenderOptions,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_LANE_RECT,
  SHOWCASE_TURRET_X,
  SHOWCASE_TURRET_Y,
  TurretShowcaseController,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import type { DeliveryProjectileSnapshot, GraphicsLike } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Strict Zero-Earcut / Zero-Orphan-Style Graphics Spy & Luminance Helpers
// ---------------------------------------------------------------------------

const DARK_BACKING_HEX = 0x0d1015;
const CASING_DARK_HEX = 0x0b0e14;
const CHASSIS_DARK_HEX = 0x11151d;
const MORTAR_SHADOW_ALPHA = 0.42;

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

class ShowcasePassSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly rects: RecordedRect[] = [];
  readonly styleCalls: RecordedStyleCall[] = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private drawSeq = 0;

  private check(...vals: number[]): void {
    for (const v of vals) {
      if (!Number.isFinite(v)) this.nonFiniteArgs += 1;
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.styleCalls.push({ drawOrder: this.drawSeq, color, alpha });
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.check(lineWidth, color, alpha);
    this.forbiddenCalls.push('lineStyle');
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.check(x, y, w, h);
    this.rects.push({
      order: this.drawSeq++,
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
    this.check(x0, y0, x1, y1, x2, y2);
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
    return this;
  }

  beginPath(): this {
    this.forbiddenCalls.push('beginPath');
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.forbiddenCalls.push('moveTo');
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.forbiddenCalls.push('lineTo');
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
    expect(this.nonFiniteArgs, `${label}: zero non-finite args`).toBe(0);
  }

  assertNoOrphanFillStyles(label: string): void {
    const totalDraws = this.triangles.length + this.rects.length;
    for (let i = 0; i < this.styleCalls.length; i += 1) {
      const curr = this.styleCalls[i]!;
      const nextDrawOrder =
        i + 1 < this.styleCalls.length ? this.styleCalls[i + 1]!.drawOrder : totalDraws;
      expect(
        nextDrawOrder,
        `${label}: fillStyle#${i}(0x${curr.color.toString(16)}, ${curr.alpha}) must emit >= 1 primitive`,
      ).toBeGreaterThan(curr.drawOrder);
    }
  }
}

function isMawboreDarkBackingTri(tri: RecordedTri): boolean {
  return tri.color === DARK_BACKING_HEX || hexRelativeLuminance(tri.color) < 0.02;
}

function isPass1BackingOrShadowTri(tri: RecordedTri): boolean {
  if (tri.color === DARK_BACKING_HEX || tri.color === CASING_DARK_HEX) {
    return true;
  }
  if (tri.color === CHASSIS_DARK_HEX && Math.abs(tri.alpha - MORTAR_SHADOW_ALPHA) < 1e-6) {
    return true;
  }
  return false;
}

function triCanonicalKey(tri: RecordedTri): string {
  return [
    tri.color.toString(16),
    tri.alpha.toFixed(10),
    tri.x0.toFixed(8),
    tri.y0.toFixed(8),
    tri.x1.toFixed(8),
    tri.y1.toFixed(8),
    tri.x2.toFixed(8),
    tri.y2.toFixed(8),
  ].join('|');
}

function rectCanonicalKey(rect: RecordedRect): string {
  return [
    rect.color.toString(16),
    rect.alpha.toFixed(10),
    rect.x.toFixed(8),
    rect.y.toFixed(8),
    rect.w.toFixed(8),
    rect.h.toFixed(8),
  ].join('|');
}

function makeShowcaseState(
  overrides: Partial<TurretShowcaseRenderState> = {},
): TurretShowcaseRenderState {
  return {
    open: true,
    mode: 'preview',
    turretDef: TURRET_BY_ID.mawbore,
    aimAngle: -Math.PI * 0.5,
    recoilPx: 0,
    heatRatio: 0.25,
    muzzleFlashAlpha: 0,
    elapsedMs: 240,
    dummies: [],
    projectiles: [],
    burnZones: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    statBars: [],
    deliveryBadgeText: '五霰爆散',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// R97-P2-1: Showcase Multi-Projectile Strict 2-Pass Ordering (No Dark Bite)
// ---------------------------------------------------------------------------

describe('R97-P2-1: drawTurretShowcaseModal renders multi-projectile volleys in strict 2-Pass order', () => {
  const BASE_OPTS: ShowcaseModalRenderOptions = {
    flashEnabled: true,
    flashIntensity: 1.0,
    visualTimeMs: 240,
    showTurretSwitchers: false,
  };

  function captureProjectilePrimitives(
    state: TurretShowcaseRenderState,
    opts: ShowcaseModalRenderOptions,
  ): {
    readonly spy: ShowcasePassSpy;
    readonly projTris: readonly RecordedTri[];
    readonly projRects: readonly RecordedRect[];
  } {
    const emptySpy = new ShowcasePassSpy();
    drawTurretShowcaseModal(emptySpy, { ...state, projectiles: [] }, opts);
    emptySpy.assertClean('empty-projectiles baseline');
    emptySpy.assertNoOrphanFillStyles('empty-projectiles baseline');

    const spy = new ShowcasePassSpy();
    drawTurretShowcaseModal(spy, state, opts);
    spy.assertClean('with-projectiles');
    spy.assertNoOrphanFillStyles('with-projectiles');

    // Rings & sparks are empty in test states, so all triangles emitted past baseline come exclusively from projectiles.
    const projTris = spy.triangles.slice(emptySpy.triangles.length);
    const baseRectCounts = new Map<string, number>();
    for (const r of emptySpy.rects) {
      const k = rectCanonicalKey(r);
      baseRectCounts.set(k, (baseRectCounts.get(k) ?? 0) + 1);
    }
    const projRects: RecordedRect[] = [];
    for (const r of spy.rects) {
      const k = rectCanonicalKey(r);
      const rem = baseRectCounts.get(k) ?? 0;
      if (rem > 0) {
        baseRectCounts.set(k, rem - 1);
      } else {
        projRects.push(r);
      }
    }

    return { spy, projTris, projRects };
  }

  it('emits ALL Pass-1 dark backing triangles (0x0d1015 / lum < 0.02) strictly before ANY Pass-2 bright foreground triangle for overlapping 5-pellet mawbore volleys across flash tiers and reducedMotion', () => {
    // 1. Live TurretShowcaseController mawbore 5-pellet volley right after firing
    const ctrl = new TurretShowcaseController();
    ctrl.open('mawbore', 'preview');
    let liveVolleyState: TurretShowcaseRenderState | null = null;
    for (let tick = 0; tick < 30; tick += 1) {
      const cues = ctrl.step(16);
      if (cues.some((c) => c.kind === 'fire')) {
        ctrl.step(16);
        const raw = ctrl.getRenderState();
        liveVolleyState = {
          ...raw,
          dummies: [],
          burnZones: [],
          rings: [],
          sparks: [],
          hitPopups: [],
          statBars: [],
        };
        break;
      }
    }
    expect(liveVolleyState).not.toBeNull();
    expect(liveVolleyState!.projectiles.length).toBeGreaterThanOrEqual(5);

    // 2. Synthetic tightly overlapping 5-pellet mawbore volley inside lane center
    const syntheticPellets: readonly DeliveryProjectileSnapshot[] = [
      { x: SHOWCASE_TURRET_X - 8, y: 420, vx: -120, vy: -620, radius: 5.5, delivery: 'breach_scatter', weaponId: 'mawbore', inRedline: true },
      { x: SHOWCASE_TURRET_X - 4, y: 418, vx: -60, vy: -635, radius: 5.5, delivery: 'breach_scatter', weaponId: 'mawbore', inRedline: true },
      { x: SHOWCASE_TURRET_X, y: 416, vx: 0, vy: -640, radius: 5.5, delivery: 'breach_scatter', weaponId: 'mawbore', inRedline: true },
      { x: SHOWCASE_TURRET_X + 4, y: 418, vx: 60, vy: -635, radius: 5.5, delivery: 'breach_scatter', weaponId: 'mawbore', inRedline: true },
      { x: SHOWCASE_TURRET_X + 8, y: 420, vx: 120, vy: -620, radius: 5.5, delivery: 'breach_scatter', weaponId: 'mawbore', inRedline: true },
    ];
    const syntheticState = makeShowcaseState({
      turretDef: TURRET_BY_ID.mawbore,
      projectiles: syntheticPellets,
    });

    const flashTiers = [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    const minX = SHOWCASE_LANE_RECT.x;
    const maxX = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w;
    const minY = SHOWCASE_LANE_RECT.y;
    const maxY = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h;

    for (const [sceneLabel, sceneState] of [
      ['live-mawbore-5pellet', liveVolleyState!],
      ['synthetic-mawbore-5pellet', syntheticState],
    ] as const) {
      for (const tier of flashTiers) {
        for (const reducedMotion of [false, true] as const) {
          const opts: ShowcaseModalRenderOptions = {
            ...BASE_OPTS,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
            reducedMotion,
          };
          const { projTris } = captureProjectilePrimitives(sceneState, opts);
          const darkTris = projTris.filter(isMawboreDarkBackingTri);
          const brightTris = projTris.filter((t) => !isMawboreDarkBackingTri(t));

          const label = `${sceneLabel} flash=${tier.label} reducedMotion=${reducedMotion}`;
          expect(darkTris.length, `${label}: Pass-1 dark backing count`).toBeGreaterThanOrEqual(5);
          expect(brightTris.length, `${label}: Pass-2 bright foreground count`).toBeGreaterThanOrEqual(5);

          const lastDarkOrder = darkTris[darkTris.length - 1]!.order;
          const firstBrightOrder = brightTris[0]!.order;
          const darkAfterBright = darkTris.filter((t) => t.order > firstBrightOrder).length;

          expect(
            darkAfterBright,
            `${label}: 0 dark backing triangles may draw after first bright foreground triangle (lastDark=${lastDarkOrder}, firstBright=${firstBrightOrder})`,
          ).toBe(0);
          expect(lastDarkOrder, `${label}: strict Pass-1 < Pass-2 separation`).toBeLessThan(
            firstBrightOrder,
          );

          // Every projectile triangle vertex remains clipped strictly inside SHOWCASE_LANE_RECT
          for (const tri of projTris) {
            for (const x of [tri.x0, tri.x1, tri.x2]) {
              expect(x).toBeGreaterThanOrEqual(minX - 1e-6);
              expect(x).toBeLessThanOrEqual(maxX + 1e-6);
            }
            for (const y of [tri.y0, tri.y1, tri.y2]) {
              expect(y).toBeGreaterThanOrEqual(minY - 1e-6);
              expect(y).toBeLessThanOrEqual(maxY + 1e-6);
            }
          }
        }
      }
    }
  });

  it('preserves bit-identical total geometry between single-projectile fast path ("both") and multi-projectile 2-pass ("backing" + "foreground") across all 6 deliveries and mixed invalid entries', () => {
    const validMulti: readonly DeliveryProjectileSnapshot[] = [
      { x: SHOWCASE_TURRET_X - 12, y: 410, vx: -40, vy: -680, radius: 4.5, delivery: 'rapid_stream', weaponId: 'ashrain', inRedline: true },
      { x: SHOWCASE_TURRET_X - 6, y: 405, vx: 0, vy: -860, radius: 6.5, delivery: 'pierce_slug', weaponId: 'ridgebreaker' },
      { x: SHOWCASE_TURRET_X, y: 412, vx: 20, vy: -640, radius: 5.5, delivery: 'breach_scatter', weaponId: 'mawbore' },
      { x: SHOWCASE_TURRET_X + 6, y: 400, vx: 0, vy: -1100, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', piercedCount: 2 },
      { x: SHOWCASE_TURRET_X + 10, y: 390, vx: 0, vy: -520, radius: 7, delivery: 'delayed_mortar', weaponId: 'cinderlob', targetX: SHOWCASE_TURRET_X, targetY: 340, blastRadius: 56, fuseProgress: 0.55 },
      { x: SHOWCASE_TURRET_X + 14, y: 395, vx: 0, vy: -560, radius: 14, delivery: 'returning_blade', weaponId: 'tidereel', bladePhase: 'return' },
    ];
    const invalidProjectile: DeliveryProjectileSnapshot = {
      x: SHOWCASE_LANE_RECT.x - 10,
      y: SHOWCASE_TURRET_Y - 80,
      vx: 0,
      vy: -600,
      radius: 5,
      delivery: 'breach_scatter',
      weaponId: 'mawbore',
    };

    for (const reducedMotion of [false, true] as const) {
      const opts: ShowcaseModalRenderOptions = { ...BASE_OPTS, reducedMotion };

      // Union of single-projectile fast-path ('both') renders
      const expectedTriKeys: string[] = [];
      const expectedRectKeys: string[] = [];
      for (const proj of validMulti) {
        const single = captureProjectilePrimitives(
          makeShowcaseState({ projectiles: [proj] }),
          opts,
        );
        expect(single.projTris.length).toBeGreaterThan(0);
        for (const t of single.projTris) expectedTriKeys.push(triCanonicalKey(t));
        for (const r of single.projRects) expectedRectKeys.push(rectCanonicalKey(r));
      }

      // Multi-projectile 2-pass render with an out-of-lane invalid entry interspersed
      const multi = captureProjectilePrimitives(
        makeShowcaseState({ projectiles: [validMulti[0]!, invalidProjectile, ...validMulti.slice(1)] }),
        opts,
      );
      const actualTriKeys = multi.projTris.map(triCanonicalKey).sort();
      const actualRectKeys = multi.projRects.map(rectCanonicalKey).sort();
      expectedTriKeys.sort();
      expectedRectKeys.sort();

      expect(actualTriKeys).toEqual(expectedTriKeys);
      expect(actualRectKeys).toEqual(expectedRectKeys);

      // Strict 2-Pass separation across all 6 deliveries combined
      const darkTris = multi.projTris.filter(isPass1BackingOrShadowTri);
      const brightTris = multi.projTris.filter((t) => !isPass1BackingOrShadowTri(t));
      expect(darkTris.length).toBeGreaterThanOrEqual(6);
      expect(brightTris.length).toBeGreaterThanOrEqual(6);
      expect(darkTris[darkTris.length - 1]!.order).toBeLessThan(brightTris[0]!.order);
    }
  });
});
