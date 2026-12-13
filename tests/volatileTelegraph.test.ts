import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  ASH_WARDER_FLASH_TEAL_HEX,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals.ts';
import {
  BULWARK_AURA_PULSE_HZ,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx.ts';
import type { TurretClipBounds } from '../src/render/turretVisuals.ts';
import {
  VOLATILE_AMBER_FLASH_HEX,
  VOLATILE_AMBER_STEADY_HEX,
  VOLATILE_BACKING_HEX,
  VOLATILE_BRACKET_END_SCALE,
  VOLATILE_BRACKET_START_SCALE,
  VOLATILE_DEFAULT_SPEED_PX_S,
  VOLATILE_EFF_SPEED_MIN_PX_S,
  VOLATILE_IMMINENT_FLASH_HEX,
  VOLATILE_IMMINENT_STEADY_HEX,
  VOLATILE_IMMINENT_URGENCY,
  VOLATILE_LANE_URGENCY_MIN,
  VOLATILE_LEAD_TIME_SEC,
  VOLATILE_SNARE_MIN,
  VOLATILE_SPEED_MAX_PX_S,
  VOLATILE_SPEED_MIN_PX_S,
  VOLATILE_TELEGRAPH_ASPHALT_HEX,
  VOLATILE_TELEGRAPH_PULSE_HZ,
  VOLATILE_TELEGRAPH_TOP_ENGAGE_Y,
  VOLATILE_WINDOW_MAX_PX,
  VOLATILE_WINDOW_MIN_PX,
  computeVolatileBreachTelegraph,
  createVolatileBreachTelegraphScratch,
  drawVolatileBreachTelegraph,
  resolveSafeFlash,
  type VolatileBreachTelegraphState,
  type VolatileTelegraphAsherLike,
} from '../src/render/volatileTelegraph.ts';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y } from '../src/sim/index.ts';

// ---- Color & WCAG Helpers (Float + 8-Bit) ----

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbChannelToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function rgbLuminance(rgb: RgbTuple): number {
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

function hexLuminance(hex: number): number {
  return rgbLuminance(unpackHex(hex));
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

function lerpHex(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = unpackHex(a);
  const [r2, g2, b2] = unpackHex(b);
  return (
    ((Math.round(r1 + (r2 - r1) * k) << 16) |
      (Math.round(g1 + (g2 - g1) * k) << 8) |
      Math.round(b1 + (b2 - b1) * k)) >>>
    0
  );
}

// ---- Standalone Recording Graphics (WebGL + Canvas2D) ----

interface RecordedVertex {
  readonly x: number;
  readonly y: number;
}

interface RecordedShape {
  readonly kind: 'tri' | 'path';
  readonly color: number;
  readonly alpha: number;
  readonly vertices: readonly RecordedVertex[];
}

class RecordingGraphics implements AshlingVisualGraphicsLike {
  public readonly shapes: RecordedShape[] = [];
  public fillStyleCalls = 0;
  public strokePathCalls = 0;
  public nonFiniteCount = 0;
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  private curColor = 0;
  private curAlpha = 1;
  private curPath: RecordedVertex[] = [];

  public constructor(mode: 'webgl' | 'canvas2d') {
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
        this.nonFiniteCount += 1;
      }
    }
  }

  public reset(): void {
    this.shapes.length = 0;
    this.fillStyleCalls = 0;
    this.strokePathCalls = 0;
    this.nonFiniteCount = 0;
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
    this.checkFinite(lineWidth, color, alpha);
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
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
    if (this.curPath.length > 0) {
      this.shapes.push({
        kind: 'path',
        color: this.curColor,
        alpha: this.curAlpha,
        vertices: [...this.curPath],
      });
    }
    this.curPath = [];
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    this.curPath = [];
    return this;
  }
}

const HIGHWAY_CLIP: TurretClipBounds = {
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: TOP_ENGAGE_Y,
  maxY: DEFENSE_LINE_Y,
};

const ROAD_SURFACES = [
  { label: '#1e2128', hex: 0x1e2128 },
  { label: '#25282f', hex: VOLATILE_TELEGRAPH_ASPHALT_HEX },
  { label: '#2c303a', hex: 0x2c303a },
  { label: '#333845', hex: 0x333845 },
] as const;

const FLASH_OFF: AccessibilitySettings = {
  shakeEnabled: false,
  shakeIntensity: 0,
  flashEnabled: false,
  flashIntensity: 0,
};

function makeVolatileAsher(
  overrides: Partial<VolatileTelegraphAsherLike> = {},
): VolatileTelegraphAsherLike {
  return {
    kind: 'flare-skitter',
    isBoss: false,
    selfDestructOnAttack: true,
    hp: 26,
    y: DEFENSE_LINE_Y - 120,
    radius: 12,
    speed: VOLATILE_DEFAULT_SPEED_PX_S,
    snareSpeedMult: 1,
    ...overrides,
  };
}

function assertAllShapesStrictlyClipped(
  shapes: readonly RecordedShape[],
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  label: string,
): void {
  expect(shapes.length, `${label}: expected drawn shapes`).toBeGreaterThan(0);
  for (let i = 0; i < shapes.length; i += 1) {
    const shape = shapes[i]!;
    for (let v = 0; v < shape.vertices.length; v += 1) {
      const pt = shape.vertices[v]!;
      expect(Number.isFinite(pt.x), `${label} shape[${i}].v[${v}].x finite`).toBe(true);
      expect(Number.isFinite(pt.y), `${label} shape[${i}].v[${v}].y finite`).toBe(true);
      expect(pt.x, `${label} shape[${i}].v[${v}].x >= minX`).toBeGreaterThanOrEqual(minX - 1e-9);
      expect(pt.x, `${label} shape[${i}].v[${v}].x <= maxX`).toBeLessThanOrEqual(maxX + 1e-9);
      expect(pt.y, `${label} shape[${i}].v[${v}].y >= minY`).toBeGreaterThanOrEqual(minY - 1e-9);
      expect(pt.y, `${label} shape[${i}].v[${v}].y <= maxY`).toBeLessThanOrEqual(maxY + 1e-9);
    }
  }
}

function computeShapesBBox(shapes: readonly RecordedShape[]): {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const s of shapes) {
    for (const v of s.vertices) {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
  }
  return { minX, maxX, minY, maxY };
}

describe('M2-3 volatileTelegraph pure computation & rendering', () => {
  describe('1. computeVolatileBreachTelegraph state evaluation & zero-GC reuse', () => {
    it('stays inactive outside breach window and ramps urgency monotonically inside window with exact imminent >= 0.72 cutoff', () => {
      const scratch = createVolatileBreachTelegraphScratch();
      const defaultWindowPx = VOLATILE_DEFAULT_SPEED_PX_S * VOLATILE_LEAD_TIME_SEC; // 246.4 px
      expect(defaultWindowPx).toBeCloseTo(246.4, 5);

      // Outside window (> 246.4px away from defenseLineY): inactive
      for (const dist of [400, 300, 260, 246.41]) {
        const res = computeVolatileBreachTelegraph(
          makeVolatileAsher({ y: DEFENSE_LINE_Y - dist }),
          DEFENSE_LINE_Y,
          scratch,
        );
        expect(res).toBe(scratch);
        expect(res.active, `dist=${dist}`).toBe(false);
        expect(res.urgency).toBe(0);
        expect(res.imminent).toBe(false);
        expect(res.etaSec).toBe(0);
        expect(res.distToDefensePx).toBe(0);
      }

      // Inside window (246.4px down to 4px): strictly monotonic urgency, shrinking ETA, imminent at >= 0.72
      let prevUrgency = -1;
      let prevEta = Number.POSITIVE_INFINITY;
      let sawNonImminent = false;
      let sawImminent = false;

      for (let dist = 246; dist >= 4; dist -= 6) {
        const res = computeVolatileBreachTelegraph(
          makeVolatileAsher({ y: DEFENSE_LINE_Y - dist }),
          DEFENSE_LINE_Y,
          scratch,
        );
        expect(res).toBe(scratch);
        expect(res.active, `dist=${dist}`).toBe(true);
        expect(res.distToDefensePx).toBeCloseTo(dist, 6);
        expect(res.urgency).toBeGreaterThan(prevUrgency);
        expect(res.urgency).toBeGreaterThanOrEqual(0);
        expect(res.urgency).toBeLessThanOrEqual(1);
        expect(res.etaSec).toBeLessThan(prevEta);
        expect(res.etaSec).toBeCloseTo(dist / VOLATILE_DEFAULT_SPEED_PX_S, 6);

        if (res.urgency >= VOLATILE_IMMINENT_URGENCY) {
          expect(res.imminent, `dist=${dist} urgency=${res.urgency}`).toBe(true);
          sawImminent = true;
        } else {
          expect(res.imminent, `dist=${dist} urgency=${res.urgency}`).toBe(false);
          sawNonImminent = true;
        }
        prevUrgency = res.urgency;
        prevEta = res.etaSec;
      }

      expect(sawNonImminent).toBe(true);
      expect(sawImminent).toBe(true);

      // Exact boundary at urgency === 0.72 vs just below
      const exactImminentDist = defaultWindowPx * (1 - VOLATILE_IMMINENT_URGENCY);
      const justBelow = computeVolatileBreachTelegraph(
        makeVolatileAsher({ y: DEFENSE_LINE_Y - (exactImminentDist + 0.05) }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(justBelow.active).toBe(true);
      expect(justBelow.imminent).toBe(false);

      const atThreshold = computeVolatileBreachTelegraph(
        makeVolatileAsher({ y: DEFENSE_LINE_Y - (exactImminentDist - 1e-6) }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(atThreshold.active).toBe(true);
      expect(atThreshold.imminent).toBe(true);
      expect(atThreshold.etaSec).toBeCloseTo(0.616, 2);
    });

    it('accounts for speed clamping [20, 400], default 112, snareSpeedMult [0.15, 1], effSpeed >= 18, and window [180, 260]', () => {
      const scratch = createVolatileBreachTelegraphScratch();

      // Omitted or non-positive speed falls back to default 112 px/s
      const omitted = computeVolatileBreachTelegraph(
        makeVolatileAsher({ speed: undefined, snareSpeedMult: undefined, y: DEFENSE_LINE_Y - 112 }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(omitted.active).toBe(true);
      expect(omitted.etaSec).toBeCloseTo(1.0, 6);

      // Explicit speed === 0 (stationary / frozen unit) MUST fail closed (never reaches defense line)
      const zeroSpeed = computeVolatileBreachTelegraph(
        makeVolatileAsher({ speed: 0, y: DEFENSE_LINE_Y - 112 }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(zeroSpeed.active).toBe(false);
      expect(zeroSpeed.etaSec).toBe(0);

      // Snare 0.5x cuts effSpeed from 112 -> 56, shrinks windowPx to floor 180, doubles ETA
      const unsnaredAt200 = computeVolatileBreachTelegraph(
        makeVolatileAsher({ y: DEFENSE_LINE_Y - 200, snareSpeedMult: 1 }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(unsnaredAt200.active).toBe(true);
      expect(unsnaredAt200.etaSec).toBeCloseTo(200 / 112, 6);

      const snaredAt200 = computeVolatileBreachTelegraph(
        makeVolatileAsher({ y: DEFENSE_LINE_Y - 200, snareSpeedMult: 0.5 }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(snaredAt200.active).toBe(false); // 200 > clamped window floor 180

      const snaredAt150 = computeVolatileBreachTelegraph(
        makeVolatileAsher({ y: DEFENSE_LINE_Y - 150, snareSpeedMult: 0.5 }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(snaredAt150.active).toBe(true);
      expect(snaredAt150.etaSec).toBeCloseTo(150 / 56, 6);
      expect(snaredAt150.urgency).toBeCloseTo(1 - 150 / VOLATILE_WINDOW_MIN_PX, 6);

      // Extreme snare (below 0.15) clamps effSpeed to floor 18 px/s and windowPx to 180
      const heavySnare = computeVolatileBreachTelegraph(
        makeVolatileAsher({ speed: 112, snareSpeedMult: 0.01, y: DEFENSE_LINE_Y - 90 }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(heavySnare.active).toBe(true);
      expect(heavySnare.etaSec).toBeCloseTo(90 / VOLATILE_EFF_SPEED_MIN_PX_S, 6);
      expect(VOLATILE_SNARE_MIN * 112).toBeLessThan(VOLATILE_EFF_SPEED_MIN_PX_S);

      // Slow speed clamps baseSpeed >= 20
      const slow = computeVolatileBreachTelegraph(
        makeVolatileAsher({ speed: 5, snareSpeedMult: 1, y: DEFENSE_LINE_Y - 100 }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(slow.active).toBe(true);
      expect(slow.etaSec).toBeCloseTo(100 / VOLATILE_SPEED_MIN_PX_S, 6);

      // High speed clamps baseSpeed <= 400 and windowPx <= 260
      const fastOutside = computeVolatileBreachTelegraph(
        makeVolatileAsher({ speed: 900, y: DEFENSE_LINE_Y - (VOLATILE_WINDOW_MAX_PX + 1) }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(fastOutside.active).toBe(false);

      const fastInside = computeVolatileBreachTelegraph(
        makeVolatileAsher({ speed: 900, y: DEFENSE_LINE_Y - VOLATILE_WINDOW_MAX_PX }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(fastInside.active).toBe(true);
      expect(fastInside.etaSec).toBeCloseTo(VOLATILE_WINDOW_MAX_PX / VOLATILE_SPEED_MAX_PX_S, 6);
      expect(fastInside.urgency).toBeCloseTo(0, 6);
    });

    it('rejects Boss, dead, un-engaged (y < 74), past-line, phase-transitioning, and non-volatile units while remaining strictly read-only', () => {
      const scratch = createVolatileBreachTelegraphScratch();

      // Seed active state first so we verify clean reset on every rejection
      const active = computeVolatileBreachTelegraph(makeVolatileAsher(), DEFENSE_LINE_Y, scratch);
      expect(active.active).toBe(true);

      // Boss
      expect(
        computeVolatileBreachTelegraph(makeVolatileAsher({ isBoss: true }), DEFENSE_LINE_Y, scratch)
          .active,
      ).toBe(false);

      // Dead / invalid HP
      expect(
        computeVolatileBreachTelegraph(makeVolatileAsher({ hp: 0 }), DEFENSE_LINE_Y, scratch)
          .active,
      ).toBe(false);
      expect(
        computeVolatileBreachTelegraph(makeVolatileAsher({ hp: -10 }), DEFENSE_LINE_Y, scratch)
          .active,
      ).toBe(false);
      expect(
        computeVolatileBreachTelegraph(makeVolatileAsher({ hp: 1e12 + 1 }), DEFENSE_LINE_Y, scratch)
          .active,
      ).toBe(false);

      // Un-engaged (y < 74) — even when defenseLineY is close enough to be inside windowPx
      expect(
        computeVolatileBreachTelegraph(
          makeVolatileAsher({ y: VOLATILE_TELEGRAPH_TOP_ENGAGE_Y - 0.01 }),
          200,
          scratch,
        ).active,
      ).toBe(false);
      // Exactly at y === 74 with close defenseLineY activates cleanly
      expect(
        computeVolatileBreachTelegraph(
          makeVolatileAsher({ y: VOLATILE_TELEGRAPH_TOP_ENGAGE_Y }),
          200,
          scratch,
        ).active,
      ).toBe(true);

      // At or past defenseLineY
      expect(
        computeVolatileBreachTelegraph(
          makeVolatileAsher({ y: DEFENSE_LINE_Y }),
          DEFENSE_LINE_Y,
          scratch,
        ).active,
      ).toBe(false);
      expect(
        computeVolatileBreachTelegraph(
          makeVolatileAsher({ y: DEFENSE_LINE_Y + 8 }),
          DEFENSE_LINE_Y,
          scratch,
        ).active,
      ).toBe(false);

      // Phase transition ticks > 0
      expect(
        computeVolatileBreachTelegraph(
          makeVolatileAsher({ phaseTransitionTicks: 10 }),
          DEFENSE_LINE_Y,
          scratch,
        ).active,
      ).toBe(false);

      // Non-volatile kinds without selfDestructOnAttack
      for (const kind of [
        'ash-dragger',
        'cinder-dart',
        'slag-carapace',
        'ember-spitter',
        'scorch-hexer',
        'ash-warder',
        'slag-aegis',
      ]) {
        expect(
          computeVolatileBreachTelegraph(
            makeVolatileAsher({ kind, selfDestructOnAttack: false }),
            DEFENSE_LINE_Y,
            scratch,
          ).active,
          `kind=${kind}`,
        ).toBe(false);
      }

      // Activates via selfDestructOnAttack === true on custom kind OR kind === 'flare-skitter' alone
      expect(
        computeVolatileBreachTelegraph(
          makeVolatileAsher({ kind: 'custom-volatile', selfDestructOnAttack: true }),
          DEFENSE_LINE_Y,
          scratch,
        ).active,
      ).toBe(true);
      expect(
        computeVolatileBreachTelegraph(
          makeVolatileAsher({ kind: 'flare-skitter', selfDestructOnAttack: undefined }),
          DEFENSE_LINE_Y,
          scratch,
        ).active,
      ).toBe(true);

      // Strictly read-only on frozen input + in-place scratch reuse
      const frozen = Object.freeze(makeVolatileAsher({ y: DEFENSE_LINE_Y - 50 }));
      const outRef = computeVolatileBreachTelegraph(frozen, DEFENSE_LINE_Y, scratch);
      expect(outRef).toBe(scratch);
      expect(outRef.active).toBe(true);
      expect(outRef.imminent).toBe(true);
    });
  });

  describe('2. WebGL & Canvas2D parity, zero strokePath, geometry layering & strict clipping', () => {
    it('emits 0 strokePath on both WebGL and Canvas2D and strictly clips to clipBounds & defenseLineY (including Boss HP Bar 114 / Law Badge 134)', () => {
      const imminentState: VolatileBreachTelegraphState = {
        active: true,
        urgency: 0.88,
        imminent: true,
        etaSec: 0.26,
        distToDefensePx: 29.5,
      };

      const cases: ReadonlyArray<{
        readonly name: string;
        readonly cx: number;
        readonly cy: number;
        readonly defenseLineY: number;
        readonly bounds: TurretClipBounds;
      }> = [
        {
          name: 'left-edge',
          cx: ROAD_LEFT + 2,
          cy: 720,
          defenseLineY: DEFENSE_LINE_Y,
          bounds: HIGHWAY_CLIP,
        },
        {
          name: 'right-edge',
          cx: ROAD_RIGHT - 2,
          cy: 720,
          defenseLineY: DEFENSE_LINE_Y,
          bounds: HIGHWAY_CLIP,
        },
        {
          name: 'near-defense-line-with-larger-clipBounds-maxY',
          cx: 270,
          cy: DEFENSE_LINE_Y - 4,
          defenseLineY: DEFENSE_LINE_Y,
          bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: 960 },
        },
        {
          name: 'clipBounds-maxY-above-defense-line',
          cx: 270,
          cy: 745,
          defenseLineY: DEFENSE_LINE_Y,
          bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: 760 },
        },
        {
          name: 'boss-hp-bar-114',
          cx: 270,
          cy: 114,
          defenseLineY: 220,
          bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 114, maxY: DEFENSE_LINE_Y },
        },
        {
          name: 'boss-law-badge-134',
          cx: 270,
          cy: 134,
          defenseLineY: 240,
          bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 134, maxY: DEFENSE_LINE_Y },
        },
      ];

      for (const tc of cases) {
        const expectedMaxY = Math.min(tc.bounds.maxY, tc.defenseLineY);
        const webglGfx = new RecordingGraphics('webgl');
        const c2dGfx = new RecordingGraphics('canvas2d');

        drawVolatileBreachTelegraph(
          webglGfx,
          tc.cx,
          tc.cy,
          12,
          tc.defenseLineY,
          imminentState,
          250,
          tc.bounds,
          DEFAULT_ACCESSIBILITY,
        );
        drawVolatileBreachTelegraph(
          c2dGfx,
          tc.cx,
          tc.cy,
          12,
          tc.defenseLineY,
          imminentState,
          250,
          tc.bounds,
          DEFAULT_ACCESSIBILITY,
        );

        expect(webglGfx.strokePathCalls, `webgl/${tc.name} strokePath`).toBe(0);
        expect(c2dGfx.strokePathCalls, `canvas2d/${tc.name} strokePath`).toBe(0);
        expect(webglGfx.nonFiniteCount, `webgl/${tc.name} nonFinite`).toBe(0);
        expect(c2dGfx.nonFiniteCount, `canvas2d/${tc.name} nonFinite`).toBe(0);

        assertAllShapesStrictlyClipped(
          webglGfx.shapes,
          tc.bounds.minX,
          tc.bounds.maxX,
          tc.bounds.minY,
          expectedMaxY,
          `webgl/${tc.name}`,
        );
        assertAllShapesStrictlyClipped(
          c2dGfx.shapes,
          tc.bounds.minX,
          tc.bounds.maxX,
          tc.bounds.minY,
          expectedMaxY,
          `canvas2d/${tc.name}`,
        );

        // Dual-path bounding box parity between WebGL and Canvas2D
        const bbGl = computeShapesBBox(webglGfx.shapes);
        const bb2d = computeShapesBBox(c2dGfx.shapes);
        expect(bb2d.minX, `${tc.name} parity minX`).toBeCloseTo(bbGl.minX, 4);
        expect(bb2d.maxX, `${tc.name} parity maxX`).toBeCloseTo(bbGl.maxX, 4);
        expect(bb2d.minY, `${tc.name} parity minY`).toBeCloseTo(bbGl.minY, 4);
        expect(bb2d.maxY, `${tc.name} parity maxY`).toBeCloseTo(bbGl.maxY, 4);
      }

      // Completely outside bounds or clipBounds.minY >= defenseLineY emits 0 shapes
      for (const mode of ['webgl', 'canvas2d'] as const) {
        const gfx = new RecordingGraphics(mode);
        drawVolatileBreachTelegraph(
          gfx,
          ROAD_LEFT - 120,
          700,
          12,
          DEFENSE_LINE_Y,
          imminentState,
          250,
          HIGHWAY_CLIP,
          DEFAULT_ACCESSIBILITY,
        );
        expect(gfx.shapes.length, `${mode} outside-left`).toBe(0);
        drawVolatileBreachTelegraph(
          gfx,
          270,
          700,
          12,
          100,
          imminentState,
          250,
          { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 114, maxY: DEFENSE_LINE_Y },
          DEFAULT_ACCESSIBILITY,
        );
        expect(gfx.shapes.length, `${mode} minY>=defenseLineY`).toBe(0);
        expect(gfx.strokePathCalls).toBe(0);
      }
    });

    it('contracts 4-corner brackets monotonically (1.56r -> 1.04r), adds lane dashes & diamond at urgency >= 0.30, and adds imminent layer at >= 0.72', () => {
      expect(VOLATILE_BRACKET_START_SCALE).toBeCloseTo(1.56, 5);
      expect(VOLATILE_BRACKET_END_SCALE).toBeCloseTo(1.04, 5);

      const gfx = new RecordingGraphics('webgl');
      const cx = 270;
      const r = 12;

      const sampleLayerStats = (cy: number, urgency: number, imminent: boolean) => {
        gfx.reset();
        drawVolatileBreachTelegraph(
          gfx,
          cx,
          cy,
          r,
          DEFENSE_LINE_Y,
          {
            active: true,
            urgency,
            imminent,
            etaSec: (DEFENSE_LINE_Y - cy) / VOLATILE_DEFAULT_SPEED_PX_S,
            distToDefensePx: DEFENSE_LINE_Y - cy,
          },
          0,
          HIGHWAY_CLIP,
          FLASH_OFF,
        );
        const amberTris = gfx.shapes.filter((s) => s.color === VOLATILE_AMBER_STEADY_HEX);
        const imminentTris = gfx.shapes.filter((s) => s.color === VOLATILE_IMMINENT_STEADY_HEX);
        const backingTris = gfx.shapes.filter((s) => s.color === VOLATILE_BACKING_HEX);
        // First 16 amber tris are always the 4 corner brackets (4 corners * 2 wings * 2 tris)
        const bracketTris = amberTris.slice(0, 16);
        let sumDist = 0;
        let count = 0;
        for (const tri of bracketTris) {
          for (const v of tri.vertices) {
            sumDist += Math.hypot(v.x - cx, v.y - cy);
            count += 1;
          }
        }
        const laneTris = amberTris.slice(16);
        const minBackingAlpha = backingTris.reduce((acc, s) => Math.min(acc, s.alpha), 1);
        return {
          bracketMeanDist: sumDist / count,
          laneTriCount: laneTris.length,
          imminentTriCount: imminentTris.length,
          minBackingAlpha,
        };
      };

      const early = sampleLayerStats(600, 0.05, false);
      const belowLane = sampleLayerStats(640, VOLATILE_LANE_URGENCY_MIN - 0.01, false);
      const midLane = sampleLayerStats(680, 0.45, false);
      const closeLane = sampleLayerStats(751, VOLATILE_IMMINENT_URGENCY, true);

      // Backing alpha strictly >= 0.88
      expect(early.minBackingAlpha).toBeGreaterThanOrEqual(0.88);
      expect(midLane.minBackingAlpha).toBeGreaterThanOrEqual(0.88);
      expect(closeLane.minBackingAlpha).toBeGreaterThanOrEqual(0.88);

      // Brackets contract strictly monotonically as urgency climbs
      expect(early.bracketMeanDist).toBeGreaterThan(belowLane.bracketMeanDist);
      expect(belowLane.bracketMeanDist).toBeGreaterThan(midLane.bracketMeanDist);
      expect(midLane.bracketMeanDist).toBeGreaterThan(closeLane.bracketMeanDist);

      // Lane dashes (2~3 segments) + landing diamond appear ONLY when urgency >= 0.30
      expect(early.laneTriCount).toBe(0);
      expect(belowLane.laneTriCount).toBe(0);
      expect(midLane.laneTriCount).toBe(8); // 3 dashes (6 tris) + 1 defense-line diamond (2 tris)
      expect(closeLane.laneTriCount).toBe(6); // 2 dashes (4 tris) + 1 defense-line diamond (2 tris)

      // Imminent inner ring + twin forward arrows appear ONLY when imminent === true
      expect(early.imminentTriCount).toBe(0);
      expect(midLane.imminentTriCount).toBe(0);
      expect(closeLane.imminentTriCount).toBe(14); // 6-seg inner ring (12 tris) + twin arrows (2 tris)
    });
  });

  describe('3. WCAG 1.4.11 (>= 3.0:1 across 4 roads + 1x/2x aura), 6/8-tier monotonicity, Flash-OFF invariance & < 2.0 Hz pulse', () => {
    it('passes WCAG 1.4.11 (>= 3.0:1) over all 4 road surfaces + 0x/1x/2x ash-warder teal & bulwark cyan auras and guarantees 6-tier & 8-tier strict monotonicity', () => {
      const state: VolatileBreachTelegraphState = {
        active: true,
        urgency: 0.82,
        imminent: true,
        etaSec: 0.4,
        distToDefensePx: 44.4,
      };

      const sampleTones = (acc: AccessibilitySettings, timeMs = 300) => {
        const g = new RecordingGraphics('webgl');
        drawVolatileBreachTelegraph(g, 270, 740, 12, DEFENSE_LINE_Y, state, timeMs, HIGHWAY_CLIP, acc);
        let amber: { color: number; alpha: number } | null = null;
        let imminent: { color: number; alpha: number } | null = null;
        let minBackAlpha = 1;
        for (const s of g.shapes) {
          if (s.color === VOLATILE_BACKING_HEX) {
            minBackAlpha = Math.min(minBackAlpha, s.alpha);
            continue;
          }
          if (amber === null) {
            amber = { color: s.color, alpha: s.alpha };
          } else if (s.color !== amber.color || s.alpha !== amber.alpha) {
            imminent = { color: s.color, alpha: s.alpha };
          }
        }
        expect(amber).not.toBeNull();
        expect(imminent).not.toBeNull();
        expect(minBackAlpha).toBeGreaterThanOrEqual(0.88);
        return {
          amber: amber!,
          imminent: imminent!,
          minBackAlpha,
        };
      };

      // 6-tier strict monotonicity: 0% < 5% < 25% < 50% < 75% < 100%
      const tiers6: ReadonlyArray<{ readonly label: string; readonly t: number; readonly acc: AccessibilitySettings }> = [
        { label: '0%', t: 0, acc: FLASH_OFF },
        { label: '5%', t: 0.05, acc: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.05 } },
        { label: '25%', t: 0.25, acc: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 } },
        { label: '50%', t: 0.5, acc: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 } },
        { label: '75%', t: 0.75, acc: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.75 } },
        { label: '100%', t: 1.0, acc: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 } },
      ];

      const bkRgb = unpackHex(VOLATILE_BACKING_HEX);
      const auraPeakCyan = fillBulwarkAuraVisualTone(
        createBulwarkAuraToneScratch(),
        true,
        1.0,
        (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
      );

      let prevAmberRaw = -1;
      let prevAmberBlend = -1;
      let prevImmRaw = -1;
      let prevImmBlend = -1;

      for (const tier of tiers6) {
        const tones = sampleTones(tier.acc);
        const auraMatchCyan = fillBulwarkAuraVisualTone(
          createBulwarkAuraToneScratch(),
          tier.t > 0,
          tier.t,
          (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
        );
        const auraMatchTealRgb = unpackHex(
          tier.t > 0 ? lerpHex(0x2ea89a, ASH_WARDER_FLASH_TEAL_HEX, tier.t) : 0x2ea89a,
        );
        const auraMatchTealAlpha = 0.06 + 0.08 * tier.t;
        const auraPeakTealRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);

        for (const [layerLabel, tone] of [
          ['amber', tones.amber],
          ['imminent', tones.imminent],
        ] as const) {
          const fgRgb = unpackHex(tone.color);
          for (const surf of ROAD_SURFACES) {
            for (const auraCount of [0, 1, 2] as const) {
              // (a) Direct over road + 0x/1x/2x ash-warder teal aura at matching flash
              let bgTeal8 = unpackHex(surf.hex);
              let bgTealF = unpackHex(surf.hex);
              let bgCyan8 = unpackHex(surf.hex);
              let bgCyanF = unpackHex(surf.hex);
              let bgPeakTeal8 = unpackHex(surf.hex);
              let bgPeakCyan8 = unpackHex(surf.hex);

              for (let k = 0; k < auraCount; k += 1) {
                bgTeal8 = blend8Bit(auraMatchTealRgb, auraMatchTealAlpha, bgTeal8);
                bgTealF = blendFloat(auraMatchTealRgb, auraMatchTealAlpha, bgTealF);
                bgCyan8 = blend8Bit(unpackHex(auraMatchCyan.fillColor), auraMatchCyan.fillAlpha, bgCyan8);
                bgCyanF = blendFloat(unpackHex(auraMatchCyan.fillColor), auraMatchCyan.fillAlpha, bgCyanF);
                bgPeakTeal8 = blend8Bit(auraPeakTealRgb, 0.14, bgPeakTeal8);
                bgPeakCyan8 = blend8Bit(
                  unpackHex(auraPeakCyan.fillColor),
                  auraPeakCyan.fillAlpha,
                  bgPeakCyan8,
                );
              }

              const directTealCr8 = contrastRatio(
                rgbLuminance(blend8Bit(fgRgb, tone.alpha, bgTeal8)),
                rgbLuminance(bgTeal8),
              );
              const directTealCrF = contrastRatio(
                rgbLuminance(blendFloat(fgRgb, tone.alpha, bgTealF)),
                rgbLuminance(bgTealF),
              );
              const directCyanCr8 = contrastRatio(
                rgbLuminance(blend8Bit(fgRgb, tone.alpha, bgCyan8)),
                rgbLuminance(bgCyan8),
              );
              const directCyanCrF = contrastRatio(
                rgbLuminance(blendFloat(fgRgb, tone.alpha, bgCyanF)),
                rgbLuminance(bgCyanF),
              );

              expect(
                directTealCr8,
                `${tier.label} ${layerLabel} over ${surf.label} + ${auraCount}x warder-teal (8-bit)`,
              ).toBeGreaterThanOrEqual(3.0);
              expect(
                directTealCrF,
                `${tier.label} ${layerLabel} over ${surf.label} + ${auraCount}x warder-teal (float)`,
              ).toBeGreaterThanOrEqual(3.0);
              expect(
                directCyanCr8,
                `${tier.label} ${layerLabel} over ${surf.label} + ${auraCount}x bulwark-cyan (8-bit)`,
              ).toBeGreaterThanOrEqual(3.0);
              expect(
                directCyanCrF,
                `${tier.label} ${layerLabel} over ${surf.label} + ${auraCount}x bulwark-cyan (float)`,
              ).toBeGreaterThanOrEqual(3.0);

              // (b) Dark-backed (#0d1015) over 2x peak 100% aura
              const effBackTeal = blend8Bit(bkRgb, tones.minBackAlpha, bgPeakTeal8);
              const backedTealCr = contrastRatio(
                rgbLuminance(blend8Bit(fgRgb, tone.alpha, effBackTeal)),
                rgbLuminance(effBackTeal),
              );
              const effBackCyan = blend8Bit(bkRgb, tones.minBackAlpha, bgPeakCyan8);
              const backedCyanCr = contrastRatio(
                rgbLuminance(blend8Bit(fgRgb, tone.alpha, effBackCyan)),
                rgbLuminance(effBackCyan),
              );
              expect(
                backedTealCr,
                `${tier.label} ${layerLabel} dark-backed over ${surf.label} + ${auraCount}x peak warder-teal`,
              ).toBeGreaterThanOrEqual(3.0);
              expect(
                backedCyanCr,
                `${tier.label} ${layerLabel} dark-backed over ${surf.label} + ${auraCount}x peak bulwark-cyan`,
              ).toBeGreaterThanOrEqual(3.0);
            }
          }
        }

        // Strict 6-tier luminance monotonicity (raw + 8-bit blended over #25282f)
        const amberRaw = hexLuminance(tones.amber.color);
        const amberBlend = rgbLuminance(
          blend8Bit(unpackHex(tones.amber.color), tones.amber.alpha, unpackHex(VOLATILE_TELEGRAPH_ASPHALT_HEX)),
        );
        const immRaw = hexLuminance(tones.imminent.color);
        const immBlend = rgbLuminance(
          blend8Bit(
            unpackHex(tones.imminent.color),
            tones.imminent.alpha,
            unpackHex(VOLATILE_TELEGRAPH_ASPHALT_HEX),
          ),
        );

        expect(amberRaw, `6-tier ${tier.label} amber raw L`).toBeGreaterThan(prevAmberRaw);
        expect(amberBlend, `6-tier ${tier.label} amber blended L`).toBeGreaterThan(prevAmberBlend);
        expect(immRaw, `6-tier ${tier.label} imminent raw L`).toBeGreaterThan(prevImmRaw);
        expect(immBlend, `6-tier ${tier.label} imminent blended L`).toBeGreaterThan(prevImmBlend);

        prevAmberRaw = amberRaw;
        prevAmberBlend = amberBlend;
        prevImmRaw = immRaw;
        prevImmBlend = immBlend;
      }

      // [Audit R10 P2-3] Also verify minimum-alpha onset boundary (urgency = 0.0, Flash-OFF) across all 4 road surfaces + 2x matching & peak auras
      const onsetState: VolatileBreachTelegraphState = {
        active: true,
        urgency: 0,
        imminent: false,
        etaSec: 2.2,
        distToDefensePx: 246.4,
      };
      const gOnset = new RecordingGraphics('webgl');
      drawVolatileBreachTelegraph(gOnset, 270, 574, 12, DEFENSE_LINE_Y, onsetState, 300, HIGHWAY_CLIP, FLASH_OFF);
      const onsetFg = gOnset.shapes.find((s) => s.color !== VOLATILE_BACKING_HEX);
      const onsetBk = gOnset.shapes.find((s) => s.color === VOLATILE_BACKING_HEX);
      expect(onsetFg).toBeDefined();
      expect(onsetBk).toBeDefined();
      const onsetFgRgb = unpackHex(onsetFg!.color);
      const auraOffCyan = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 0);
      const auraOffTealRgb = unpackHex(0x2ea89a);
      for (const surf of ROAD_SURFACES) {
        let bgMatchCyan = unpackHex(surf.hex);
        let bgMatchTeal = unpackHex(surf.hex);
        let bgPeakCyan = unpackHex(surf.hex);
        for (let k = 0; k < 2; k += 1) {
          bgMatchCyan = blend8Bit(unpackHex(auraOffCyan.fillColor), auraOffCyan.fillAlpha, bgMatchCyan);
          bgMatchTeal = blend8Bit(auraOffTealRgb, 0.06, bgMatchTeal);
          bgPeakCyan = blend8Bit(unpackHex(auraPeakCyan.fillColor), auraPeakCyan.fillAlpha, bgPeakCyan);
        }
        const directMatchCyanCr = contrastRatio(
          rgbLuminance(blend8Bit(onsetFgRgb, onsetFg!.alpha, bgMatchCyan)),
          rgbLuminance(bgMatchCyan),
        );
        const directMatchTealCr = contrastRatio(
          rgbLuminance(blend8Bit(onsetFgRgb, onsetFg!.alpha, bgMatchTeal)),
          rgbLuminance(bgMatchTeal),
        );
        const effBack = blend8Bit(bkRgb, onsetBk!.alpha, bgPeakCyan);
        const backedPeakCr = contrastRatio(
          rgbLuminance(blend8Bit(onsetFgRgb, onsetFg!.alpha, effBack)),
          rgbLuminance(effBack),
        );
        expect(directMatchCyanCr, `urgency=0.0 Flash-OFF direct over ${surf.label} + 2x matching cyan`).toBeGreaterThanOrEqual(3.0);
        expect(directMatchTealCr, `urgency=0.0 Flash-OFF direct over ${surf.label} + 2x matching teal`).toBeGreaterThanOrEqual(3.0);
        expect(backedPeakCr, `urgency=0.0 Flash-OFF backed over ${surf.label} + 2x peak cyan`).toBeGreaterThanOrEqual(3.0);
      }

      // 8-tier monotonicity matching rangedTelegraph (OFF == 0% < 15% < 30% < 50% < 70% < 85% < 100%)
      const tiers8: readonly AccessibilitySettings[] = [
        { shakeEnabled: false, shakeIntensity: 0, flashEnabled: false, flashIntensity: 1.0 },
        { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.0 },
        { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.15 },
        { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.3 },
        { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.5 },
        { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.7 },
        { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.85 },
        { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 1.0 },
      ];
      let prev8Amber = -1;
      let prev8Imm = -1;
      for (let i = 0; i < tiers8.length; i += 1) {
        const t = sampleTones(tiers8[i]!);
        const aL = hexLuminance(t.amber.color);
        const iL = hexLuminance(t.imminent.color);
        if (i === 1) {
          expect(aL).toBe(prev8Amber);
          expect(iL).toBe(prev8Imm);
        } else if (i > 1) {
          expect(aL, `8-tier[${i}] amber strictly > prev`).toBeGreaterThan(prev8Amber);
          expect(iL, `8-tier[${i}] imminent strictly > prev`).toBeGreaterThan(prev8Imm);
        }
        prev8Amber = aL;
        prev8Imm = iL;
      }

      // Exact steady & peak hex constants
      const offTones = sampleTones(FLASH_OFF);
      expect(offTones.amber.color).toBe(VOLATILE_AMBER_STEADY_HEX);
      expect(offTones.imminent.color).toBe(VOLATILE_IMMINENT_STEADY_HEX);

      const fullTones = sampleTones(DEFAULT_ACCESSIBILITY);
      expect(fullTones.amber.color).toBe(VOLATILE_AMBER_FLASH_HEX);
      expect(fullTones.imminent.color).toBe(VOLATILE_IMMINENT_FLASH_HEX);
    });

    it('is 100% time-invariant across 20 timestamps in Flash-OFF on both WebGL and Canvas2D', () => {
      const state: VolatileBreachTelegraphState = {
        active: true,
        urgency: 0.85,
        imminent: true,
        etaSec: 0.33,
        distToDefensePx: 37,
      };

      const timestamps = Array.from({ length: 20 }, (_, i) => i * 97); // spans 0..1843ms (~3 full cycles)

      for (const mode of ['webgl', 'canvas2d'] as const) {
        const baselineGfx = new RecordingGraphics(mode);
        drawVolatileBreachTelegraph(
          baselineGfx,
          270,
          755,
          12,
          DEFENSE_LINE_Y,
          state,
          timestamps[0]!,
          HIGHWAY_CLIP,
          FLASH_OFF,
        );
        expect(baselineGfx.shapes.length).toBeGreaterThan(0);

        const probeGfx = new RecordingGraphics(mode);
        for (let i = 1; i < timestamps.length; i += 1) {
          probeGfx.reset();
          drawVolatileBreachTelegraph(
            probeGfx,
            270,
            755,
            12,
            DEFENSE_LINE_Y,
            state,
            timestamps[i]!,
            HIGHWAY_CLIP,
            FLASH_OFF,
          );
          expect(probeGfx.shapes, `${mode} Flash-OFF t=${timestamps[i]}ms`).toEqual(
            baselineGfx.shapes,
          );
        }
      }
    });

    it('maintains continuous Flash-ON pulse strictly below 2.0 Hz (1.6 Hz, WCAG 2.1 SC 2.3.1)', () => {
      expect(VOLATILE_TELEGRAPH_PULSE_HZ).toBeGreaterThan(0);
      expect(VOLATILE_TELEGRAPH_PULSE_HZ).toBeLessThan(2.0);

      const state: VolatileBreachTelegraphState = {
        active: true,
        urgency: 0.85,
        imminent: true,
        etaSec: 0.33,
        distToDefensePx: 37,
      };
      const gfx = new RecordingGraphics('webgl');
      const ringWidths: number[] = [];

      // Sample 2.5 seconds at 10ms resolution (1.6 Hz => exact 4 cycles in 2.5s)
      for (let ms = 0; ms <= 2500; ms += 10) {
        gfx.reset();
        drawVolatileBreachTelegraph(
          gfx,
          270,
          720,
          12,
          DEFENSE_LINE_Y,
          state,
          ms,
          HIGHWAY_CLIP,
          DEFAULT_ACCESSIBILITY,
        );
        const immShapes = gfx.shapes.filter((s) => s.color === VOLATILE_IMMINENT_FLASH_HEX);
        const bb = computeShapesBBox(immShapes);
        ringWidths.push(bb.maxX - bb.minX);
      }

      let peaks = 0;
      for (let i = 1; i < ringWidths.length - 1; i += 1) {
        if (ringWidths[i]! > ringWidths[i - 1]! && ringWidths[i]! >= ringWidths[i + 1]!) {
          peaks += 1;
        }
      }
      const measuredHz = peaks / 2.5;
      expect(measuredHz).toBeGreaterThan(0.5);
      expect(measuredHz).toBeLessThan(2.0);
      expect(measuredHz).toBeCloseTo(VOLATILE_TELEGRAPH_PULSE_HZ, 1);
    });
  });

  describe('4. Boundary & crash hardening (NaN / ±Infinity / ±1e308 fail-closed)', () => {
    const BAD_NUMBERS = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e308,
      -1e308,
      Number.MAX_VALUE,
      -Number.MAX_VALUE,
    ] as const;

    it('fails closed on every non-finite or ±1e308 input in computeVolatileBreachTelegraph with 0 exceptions', () => {
      const scratch = createVolatileBreachTelegraphScratch();

      expect(computeVolatileBreachTelegraph(null, DEFENSE_LINE_Y, scratch).active).toBe(false);
      expect(computeVolatileBreachTelegraph(undefined, DEFENSE_LINE_Y, scratch).active).toBe(false);

      for (const bad of BAD_NUMBERS) {
        expect(
          computeVolatileBreachTelegraph(makeVolatileAsher({ hp: bad }), DEFENSE_LINE_Y, scratch)
            .active,
          `hp=${String(bad)}`,
        ).toBe(false);
        expect(
          computeVolatileBreachTelegraph(makeVolatileAsher({ y: bad }), DEFENSE_LINE_Y, scratch)
            .active,
          `y=${String(bad)}`,
        ).toBe(false);
        expect(
          computeVolatileBreachTelegraph(makeVolatileAsher({ radius: bad }), DEFENSE_LINE_Y, scratch)
            .active,
          `radius=${String(bad)}`,
        ).toBe(false);
        expect(
          computeVolatileBreachTelegraph(makeVolatileAsher({ speed: bad }), DEFENSE_LINE_Y, scratch)
            .active,
          `speed=${String(bad)}`,
        ).toBe(false);
        expect(
          computeVolatileBreachTelegraph(
            makeVolatileAsher({ snareSpeedMult: bad }),
            DEFENSE_LINE_Y,
            scratch,
          ).active,
          `snareSpeedMult=${String(bad)}`,
        ).toBe(false);
        expect(
          computeVolatileBreachTelegraph(
            makeVolatileAsher({ phaseTransitionTicks: bad }),
            DEFENSE_LINE_Y,
            scratch,
          ).active,
          `phaseTransitionTicks=${String(bad)}`,
        ).toBe(false);
        expect(
          computeVolatileBreachTelegraph(makeVolatileAsher(), bad, scratch).active,
          `defenseLineY=${String(bad)}`,
        ).toBe(false);
        expect(
          computeVolatileBreachTelegraph(makeVolatileAsher(), DEFENSE_LINE_Y, scratch, bad).active,
          `topEngageY=${String(bad)}`,
        ).toBe(false);
      }
    });

    it('fails closed on bad coords/radius/defenseLineY/clipBounds/visualTimeMs/flashIntensity with 0 non-finite args and Flash-OFF equivalence', () => {
      const activeState: VolatileBreachTelegraphState = {
        active: true,
        urgency: 0.85,
        imminent: true,
        etaSec: 0.35,
        distToDefensePx: 39,
      };

      for (const mode of ['webgl', 'canvas2d'] as const) {
        const gfx = new RecordingGraphics(mode);

        // Bad geometry / bounds arguments -> 0 draw calls, 0 non-finite, 0 strokePath
        for (const bad of BAD_NUMBERS) {
          gfx.reset();
          drawVolatileBreachTelegraph(gfx, bad, 740, 12, DEFENSE_LINE_Y, activeState, 200, HIGHWAY_CLIP);
          drawVolatileBreachTelegraph(gfx, 270, bad, 12, DEFENSE_LINE_Y, activeState, 200, HIGHWAY_CLIP);
          drawVolatileBreachTelegraph(gfx, 270, 740, bad, DEFENSE_LINE_Y, activeState, 200, HIGHWAY_CLIP);
          drawVolatileBreachTelegraph(gfx, 270, 740, 12, bad, activeState, 200, HIGHWAY_CLIP);
          drawVolatileBreachTelegraph(gfx, 270, 740, 12, DEFENSE_LINE_Y, activeState, 200, {
            minX: bad,
            maxX: ROAD_RIGHT,
            minY: TOP_ENGAGE_Y,
            maxY: DEFENSE_LINE_Y,
          });
          drawVolatileBreachTelegraph(gfx, 270, 740, 12, DEFENSE_LINE_Y, activeState, 200, {
            minX: ROAD_LEFT,
            maxX: bad,
            minY: TOP_ENGAGE_Y,
            maxY: DEFENSE_LINE_Y,
          });
          drawVolatileBreachTelegraph(gfx, 270, 740, 12, DEFENSE_LINE_Y, activeState, 200, {
            minX: ROAD_LEFT,
            maxX: ROAD_RIGHT,
            minY: bad,
            maxY: DEFENSE_LINE_Y,
          });
          drawVolatileBreachTelegraph(gfx, 270, 740, 12, DEFENSE_LINE_Y, activeState, 200, {
            minX: ROAD_LEFT,
            maxX: ROAD_RIGHT,
            minY: TOP_ENGAGE_Y,
            maxY: bad,
          });
          expect(gfx.shapes.length, `${mode} bad=${String(bad)} emits 0`).toBe(0);
          expect(gfx.nonFiniteCount, `${mode} bad=${String(bad)} finite`).toBe(0);
          expect(gfx.strokePathCalls).toBe(0);
        }

        // Non-positive radius, inverted bounds, inactive state -> 0 draw calls
        gfx.reset();
        drawVolatileBreachTelegraph(gfx, 270, 740, 0, DEFENSE_LINE_Y, activeState, 200, HIGHWAY_CLIP);
        drawVolatileBreachTelegraph(gfx, 270, 740, -12, DEFENSE_LINE_Y, activeState, 200, HIGHWAY_CLIP);
        drawVolatileBreachTelegraph(gfx, 270, 740, 12, DEFENSE_LINE_Y, activeState, 200, {
          minX: ROAD_RIGHT,
          maxX: ROAD_LEFT,
          minY: TOP_ENGAGE_Y,
          maxY: DEFENSE_LINE_Y,
        });
        drawVolatileBreachTelegraph(gfx, 270, 740, 12, DEFENSE_LINE_Y, activeState, 200, {
          minX: ROAD_LEFT,
          maxX: ROAD_RIGHT,
          minY: DEFENSE_LINE_Y,
          maxY: TOP_ENGAGE_Y,
        });
        drawVolatileBreachTelegraph(
          gfx,
          270,
          740,
          12,
          DEFENSE_LINE_Y,
          { active: false, urgency: 1, imminent: true, etaSec: 0, distToDefensePx: 0 },
          200,
          HIGHWAY_CLIP,
        );
        expect(gfx.shapes.length).toBe(0);
        expect(gfx.nonFiniteCount).toBe(0);
        expect(gfx.strokePathCalls).toBe(0);

        // Bad visualTimeMs and bad urgency still render safely with 0 non-finite vertices
        for (const bad of BAD_NUMBERS) {
          gfx.reset();
          drawVolatileBreachTelegraph(
            gfx,
            270,
            740,
            12,
            DEFENSE_LINE_Y,
            activeState,
            bad,
            HIGHWAY_CLIP,
            DEFAULT_ACCESSIBILITY,
          );
          expect(gfx.shapes.length, `${mode} badTime=${String(bad)} renders steady`).toBeGreaterThan(0);
          expect(gfx.nonFiniteCount, `${mode} badTime=${String(bad)} nonFinite`).toBe(0);
          expect(gfx.strokePathCalls).toBe(0);
          assertAllShapesStrictlyClipped(
            gfx.shapes,
            HIGHWAY_CLIP.minX,
            HIGHWAY_CLIP.maxX,
            HIGHWAY_CLIP.minY,
            DEFENSE_LINE_Y,
            `${mode} badTime=${String(bad)}`,
          );

          gfx.reset();
          drawVolatileBreachTelegraph(
            gfx,
            270,
            740,
            12,
            DEFENSE_LINE_Y,
            { active: true, urgency: bad, imminent: true, etaSec: bad, distToDefensePx: bad },
            200,
            HIGHWAY_CLIP,
            DEFAULT_ACCESSIBILITY,
          );
          expect(gfx.shapes.length, `${mode} badUrgency=${String(bad)} renders safely`).toBeGreaterThan(0);
          expect(gfx.nonFiniteCount, `${mode} badUrgency=${String(bad)} nonFinite`).toBe(0);
          expect(gfx.strokePathCalls).toBe(0);
        }

        // Bad flashIntensity (NaN / ±Infinity / ±1e308 / negative / null accessibility)
        // must fail-closed call-for-call identical to Flash-OFF!
        const flashOffRef = new RecordingGraphics(mode);
        drawVolatileBreachTelegraph(
          flashOffRef,
          270,
          740,
          12,
          DEFENSE_LINE_Y,
          activeState,
          312,
          HIGHWAY_CLIP,
          FLASH_OFF,
        );
        expect(flashOffRef.shapes.length).toBeGreaterThan(0);

        for (const badFlash of [...BAD_NUMBERS, -0.5, 0]) {
          expect(
            resolveSafeFlash({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: badFlash }),
            `resolveSafeFlash(${String(badFlash)})`,
          ).toBe(0);
          gfx.reset();
          drawVolatileBreachTelegraph(
            gfx,
            270,
            740,
            12,
            DEFENSE_LINE_Y,
            activeState,
            312,
            HIGHWAY_CLIP,
            { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: badFlash },
          );
          expect(gfx.nonFiniteCount).toBe(0);
          expect(gfx.strokePathCalls).toBe(0);
          expect(gfx.shapes, `${mode} badFlash=${String(badFlash)} matches Flash-OFF`).toEqual(
            flashOffRef.shapes,
          );
        }

        expect(resolveSafeFlash(null)).toBe(0);
        expect(resolveSafeFlash(undefined)).toBe(0);
        gfx.reset();
        drawVolatileBreachTelegraph(
          gfx,
          270,
          740,
          12,
          DEFENSE_LINE_Y,
          activeState,
          312,
          HIGHWAY_CLIP,
          null as unknown as AccessibilitySettings,
        );
        expect(gfx.shapes, `${mode} null accessibility matches Flash-OFF`).toEqual(flashOffRef.shapes);
      }
    });

    it('[Audit R12 P1-1] aligns effective move speed & freeze gates with sim/engine.ts (quenchSlow, snareTicksLeft+kbResist, chargeInterruptStaggerTicks, lawNonBossSpeedMult, speed===0)', () => {
      const scratch = createVolatileBreachTelegraphScratch();

      // 1. #23 Quench frost slow (quenchSlowTicksLeft > 0, quenchSlowSpeedMult = 0.55):
      //    effSpeed = 112 * 0.55 = 61.6 px/s -> windowPx = clamp(61.6 * 2.2 = 135.52, 180, 260) = 180px.
      //    At y = 580 (dist = 240px > 180px), ETA = 3.90s -> MUST stay inactive!
      const quenchedFar = computeVolatileBreachTelegraph(
        makeVolatileAsher({
          y: DEFENSE_LINE_Y - 240,
          speed: 112,
          snareTicksLeft: 0,
          snareSpeedMult: 1,
          quenchSlowTicksLeft: 120,
          quenchSlowSpeedMult: 0.55,
          kbResist: 0,
        }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(quenchedFar.active, 'R12 P1-1(1): quench-slowed skitter at dist=240px must be inactive').toBe(false);

      const quenchedNear = computeVolatileBreachTelegraph(
        makeVolatileAsher({
          y: DEFENSE_LINE_Y - 123.2,
          speed: 112,
          snareTicksLeft: 0,
          snareSpeedMult: 1,
          quenchSlowTicksLeft: 60,
          quenchSlowSpeedMult: 0.55,
          kbResist: 0,
        }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(quenchedNear.active).toBe(true);
      expect(quenchedNear.etaSec, 'R12 P1-1(1): quench-slowed ETA = 123.2 / 61.6 = 2.0s').toBeCloseTo(2.0, 4);

      // 2. Expired snare (snareTicksLeft === 0 with stale snareSpeedMult = 0.5) MUST be ignored;
      //    active snare with kbResist = 0.6 mitigates slow: 1 - (1 - 0.5) * (1 - 0.3) = 0.65 -> effSpeed = 72.8
      const expiredSnare = computeVolatileBreachTelegraph(
        makeVolatileAsher({
          y: DEFENSE_LINE_Y - 224,
          speed: 112,
          snareTicksLeft: 0,
          snareSpeedMult: 0.5,
        }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(expiredSnare.active, 'R12 P1-1(2a): snareTicksLeft=0 ignores stale snareSpeedMult=0.5').toBe(true);
      expect(expiredSnare.etaSec).toBeCloseTo(2.0, 4);

      const kbResistedSnare = computeVolatileBreachTelegraph(
        makeVolatileAsher({
          y: DEFENSE_LINE_Y - 145.6,
          speed: 112,
          snareTicksLeft: 90,
          snareSpeedMult: 0.5,
          kbResist: 0.6,
        }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(kbResistedSnare.active).toBe(true);
      expect(kbResistedSnare.etaSec, 'R12 P1-1(2b): kbResist=0.6 mitigates 0.5x snare to 0.65x').toBeCloseTo(
        145.6 / (112 * 0.65),
        4,
      );

      // 3. chargeInterruptStaggerTicks > 0 freezes movement -> MUST stay inactive!
      const staggered = computeVolatileBreachTelegraph(
        makeVolatileAsher({
          y: DEFENSE_LINE_Y - 60,
          speed: 112,
          chargeInterruptStaggerTicks: 18,
        }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(staggered.active, 'R12 P1-1(3): chargeInterruptStaggerTicks > 0 freezes telegraph').toBe(false);

      // 4. Law 2 swarm_tempo_surge (lawNonBossSpeedMult = 2.0 & 2.5) expands window so full 2.2s lead time holds!
      const law2At380 = computeVolatileBreachTelegraph(
        makeVolatileAsher({ y: DEFENSE_LINE_Y - 380, speed: 112 }),
        DEFENSE_LINE_Y,
        scratch,
        TOP_ENGAGE_Y,
        2.0,
      );
      expect(law2At380.active, 'R12 P1-1(4): Law 2 2.0x surge activates at dist=380px (window=492.8px)').toBe(true);
      expect(law2At380.etaSec).toBeCloseTo(380 / 224, 4);

      const law25At560 = computeVolatileBreachTelegraph(
        makeVolatileAsher({ y: DEFENSE_LINE_Y - 560, speed: 112 }),
        DEFENSE_LINE_Y,
        scratch,
        TOP_ENGAGE_Y,
        2.5,
      );
      expect(law25At560.active, 'R12 P1-1(4): Law 2 2.5x surge activates at dist=560px (ETA=2.0s)').toBe(true);
      expect(law25At560.etaSec).toBeCloseTo(2.0, 4);

      // Extreme / non-finite law speed mult & stagger ticks fail closed
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 1e308]) {
        expect(
          computeVolatileBreachTelegraph(
            makeVolatileAsher({ y: DEFENSE_LINE_Y - 100 }),
            DEFENSE_LINE_Y,
            scratch,
            TOP_ENGAGE_Y,
            bad,
          ).active,
        ).toBe(false);
      }
    });

    it('[Audit R16-3 & R16-2] emits 0 orphan fillStyle calls when clipped empty and renders 100% isomorphic WebGL/Canvas2D output straddling maxX=1e6 at x=999_998', () => {
      const imminentState: VolatileBreachTelegraphState = {
        active: true,
        urgency: 0.85,
        imminent: true,
        etaSec: 0.3,
        distToDefensePx: 120,
      };
      const computeShapesArea = (shapes: readonly RecordedShape[]): number => {
        let total = 0;
        for (const s of shapes) {
          const verts = s.vertices;
          if (verts.length < 3) continue;
          const p0 = verts[0]!;
          let area2 = 0;
          for (let i = 1; i < verts.length - 1; i += 1) {
            const a = verts[i]!;
            const b = verts[i + 1]!;
            area2 += (a.x - p0.x) * (b.y - p0.y) - (a.y - p0.y) * (b.x - p0.x);
          }
          total += Math.abs(area2) * 0.5;
        }
        return total;
      };

      // [R16-3a] Coarse AABB overlaps clipBounds (cx=15, r=16, minX=50), yet every primitive clips empty:
      // MUST emit 0 shapes AND 0 orphan fillStyle() calls on both WebGL and Canvas2D.
      for (const mode of ['webgl', 'canvas2d'] as const) {
        const gfx = new RecordingGraphics(mode);
        drawVolatileBreachTelegraph(
          gfx,
          15,
          700,
          16,
          820,
          imminentState,
          0,
          { minX: 50, maxX: 490, minY: 74, maxY: 820 },
          DEFAULT_ACCESSIBILITY,
        );
        expect(gfx.shapes, `${mode} clipped-empty emits 0 shapes`).toHaveLength(0);
        expect(gfx.fillStyleCalls, `${mode} clipped-empty emits 0 orphan fillStyle calls`).toBe(0);
        expect(gfx.strokePathCalls).toBe(0);
        expect(gfx.nonFiniteCount).toBe(0);
      }

      // [R16-3b] Partial clip where only the defense-line landing diamond sits inside [795, 820]:
      // brackets & imminent passes clip empty -> only the 2 lane passes commit fillStyle (not 6).
      for (const mode of ['webgl', 'canvas2d'] as const) {
        const gfx = new RecordingGraphics(mode);
        drawVolatileBreachTelegraph(
          gfx,
          270,
          700,
          16,
          820,
          imminentState,
          0,
          { minX: 50, maxX: 490, minY: 795, maxY: 820 },
          DEFAULT_ACCESSIBILITY,
        );
        expect(gfx.shapes.length, `${mode} partial clip emits landing diamond`).toBeGreaterThan(0);
        expect(gfx.fillStyleCalls, `${mode} partial clip skips clipped-empty passes`).toBe(2);
        expect(gfx.strokePathCalls).toBe(0);
        expect(gfx.nonFiniteCount).toBe(0);
      }

      // [R16-2] High-coordinate boundary parity: clipBounds up to 1e6 with x=999_998 straddling maxX=1_000_000.
      // Shared Sutherland-Hodgman clipper guarantees 100% WebGL/Canvas2D isomorphism with zero half-quad tearing.
      const highBounds: TurretClipBounds = {
        minX: 999_900,
        maxX: 1_000_000,
        minY: 74,
        maxY: 820,
      };
      const wgHigh = new RecordingGraphics('webgl');
      const c2dHigh = new RecordingGraphics('canvas2d');
      drawVolatileBreachTelegraph(
        wgHigh,
        999_998,
        700,
        16,
        820,
        imminentState,
        0,
        highBounds,
        DEFAULT_ACCESSIBILITY,
      );
      drawVolatileBreachTelegraph(
        c2dHigh,
        999_998,
        700,
        16,
        820,
        imminentState,
        0,
        highBounds,
        DEFAULT_ACCESSIBILITY,
      );

      expect(wgHigh.shapes.length).toBeGreaterThan(0);
      expect(c2dHigh.shapes.length).toBeGreaterThan(0);
      expect(wgHigh.fillStyleCalls).toBe(6);
      expect(c2dHigh.fillStyleCalls).toBe(wgHigh.fillStyleCalls);
      expect(wgHigh.strokePathCalls).toBe(0);
      expect(c2dHigh.strokePathCalls).toBe(0);
      expect(wgHigh.nonFiniteCount).toBe(0);
      expect(c2dHigh.nonFiniteCount).toBe(0);

      for (const sh of [...wgHigh.shapes, ...c2dHigh.shapes]) {
        for (const v of sh.vertices) {
          expect(v.x).toBeGreaterThanOrEqual(highBounds.minX);
          expect(v.x).toBeLessThanOrEqual(highBounds.maxX);
          expect(v.y).toBeGreaterThanOrEqual(highBounds.minY);
          expect(v.y).toBeLessThanOrEqual(highBounds.maxY);
        }
      }

      const bbWg = computeShapesBBox(wgHigh.shapes);
      const bb2d = computeShapesBBox(c2dHigh.shapes);
      expect(bbWg.maxX).toBeCloseTo(1_000_000, 6);
      expect(bb2d.maxX).toBeCloseTo(1_000_000, 6);
      expect(bb2d.minX).toBeCloseTo(bbWg.minX, 4);
      expect(bb2d.minY).toBeCloseTo(bbWg.minY, 4);
      expect(bb2d.maxY).toBeCloseTo(bbWg.maxY, 4);

      expect(computeShapesArea(c2dHigh.shapes)).toBeCloseTo(computeShapesArea(wgHigh.shapes), 3);
      for (const hex of [VOLATILE_BACKING_HEX, VOLATILE_AMBER_FLASH_HEX, VOLATILE_IMMINENT_FLASH_HEX]) {
        const wgColorShapes = wgHigh.shapes.filter((s) => s.color === hex);
        const c2dColorShapes = c2dHigh.shapes.filter((s) => s.color === hex);
        expect(wgColorShapes.length, `wg layer 0x${hex.toString(16)}`).toBeGreaterThan(0);
        expect(c2dColorShapes.length, `c2d layer 0x${hex.toString(16)}`).toBeGreaterThan(0);
        expect(computeShapesArea(c2dColorShapes), `area parity 0x${hex.toString(16)}`).toBeCloseTo(
          computeShapesArea(wgColorShapes),
          3,
        );
      }

      // Beyond 1e6 bounds/coords still fail closed with 0 fillStyleCalls
      const wgOver = new RecordingGraphics('webgl');
      drawVolatileBreachTelegraph(
        wgOver,
        1_000_001,
        700,
        16,
        820,
        imminentState,
        0,
        highBounds,
        DEFAULT_ACCESSIBILITY,
      );
      drawVolatileBreachTelegraph(
        wgOver,
        999_998,
        700,
        16,
        820,
        imminentState,
        0,
        { ...highBounds, maxX: 1_000_001 },
        DEFAULT_ACCESSIBILITY,
      );
      expect(wgOver.shapes).toHaveLength(0);
      expect(wgOver.fillStyleCalls).toBe(0);
    });
  });

  describe('5. Static isolation & naming redline verification', () => {
    it('enforces zero Phaser/DOM/Canvas/nondeterministic APIs, zero strokePath, and zero forbidden wave/zombie terms', () => {
      const src = readFileSync(resolve(process.cwd(), 'src/render/volatileTelegraph.ts'), 'utf8');
      expect(src).not.toMatch(/\bphaser\b/i);
      expect(src).not.toMatch(/\bwindow\b/);
      expect(src).not.toMatch(/\bdocument\b/);
      expect(src).not.toMatch(/\b(?:HTML|Offscreen)?Canvas(?:RenderingContext2D|Element)?\b/);
      expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
      expect(src).not.toMatch(/\bDate\s*\.\s*now\b/);
      expect(src).not.toMatch(/\bperformance\s*\.\s*now\b/);
      expect(src).not.toMatch(/\.strokePath\s*\(/);
      expect(src).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i);
      expect(src).not.toMatch(
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
      );
    });
  });
});
