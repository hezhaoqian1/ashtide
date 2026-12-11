import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import type { AccessibilitySettings } from '../src/render/config.ts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { HitFlashController } from '../src/render/hitFlash.ts';
import { HordeSpecialFxController } from '../src/render/hordeSpecialFx.ts';
import {
  DEFAULT_HORIZON_Y,
  DEFAULT_ROAD_LEFT,
  DEFAULT_ROAD_RIGHT,
  MAX_HORIZON_MUTED_EYE_GLOW_ALPHA,
  computeHorizonHordeState,
  type HorizonHordeInput,
} from '../src/render/hordeVisuals.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';
import {
  resolveThrottleRedlineState,
  type ThrottleRedlineInput,
} from '../src/render/throttleRedline.ts';
import {
  CLIMAX_OUTRO_DAWN_STEADY_HEX,
  ClimaxVictoryOutroController,
  drawClimaxTideRecede,
  drawClimaxVictoryCrest,
  type ClimaxVictoryOutroSnapshot,
  type VictoryOutroGraphicsLike,
} from '../src/render/victoryOutro.ts';

// ---------------------------------------------------------------------------
// Shared Constants & Spy Helpers
// ---------------------------------------------------------------------------

const COLOR_STROKE = Number.parseInt(PALETTE.damageNumber.stroke.slice(1), 16); // 0x0e1116
const COLOR_CRIT_PLATE_BG = Number.parseInt(PALETTE.damageNumber.critPlateBg.slice(1), 16); // 0x120d0a
const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16); // 0xffe066
const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16); // 0xff6b2b
const COLOR_CRIT_SPARK_CORE = Number.parseInt(PALETTE.damageNumber.crit.slice(1), 16);
const COLOR_ARMORED_TICK = Number.parseInt(PALETTE.damageNumber.armoredTick.slice(1), 16);
const COLOR_NORMAL_FILL = Number.parseInt(PALETTE.damageNumber.normal.slice(1), 16);

const NON_FINITE_VALUES: ReadonlyArray<{ readonly label: string; readonly value: number }> = [
  { label: 'NaN', value: Number.NaN },
  { label: '+Infinity', value: Number.POSITIVE_INFINITY },
  { label: '-Infinity', value: Number.NEGATIVE_INFINITY },
];

interface RecordedPrim {
  readonly order: number;
  readonly kind: 'tri' | 'rect' | 'fillPath' | 'stroke';
  readonly color: number;
  readonly alpha: number;
  readonly key: string;
}

class RecordingDamageGfx {
  readonly prims: RecordedPrim[] = [];
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  fillTriangle?: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => this;
  fillRect?: (x: number, y: number, w: number, h: number) => this;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private strokeWidth = 1;
  private strokeColor = 0xffffff;
  private strokeAlpha = 1;
  private pathPoints: Array<{ readonly x: number; readonly y: number }> = [];
  private seq = 0;

  constructor(withFastTriangle: boolean, withFillRect = true) {
    if (withFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.check(x0, y0, x1, y1, x2, y2, this.fillColor, this.fillAlpha);
        this.prims.push({
          order: this.seq++,
          kind: 'tri',
          color: this.fillColor,
          alpha: this.fillAlpha,
          key: [
            'tri',
            this.fillColor.toString(16),
            this.fillAlpha.toFixed(8),
            x0.toFixed(6),
            y0.toFixed(6),
            x1.toFixed(6),
            y1.toFixed(6),
            x2.toFixed(6),
            y2.toFixed(6),
          ].join('|'),
        });
        return this;
      };
    }
    if (withFillRect) {
      this.fillRect = (x, y, w, h) => {
        this.check(x, y, w, h, this.fillColor, this.fillAlpha);
        this.prims.push({
          order: this.seq++,
          kind: 'rect',
          color: this.fillColor,
          alpha: this.fillAlpha,
          key: [
            'rect',
            this.fillColor.toString(16),
            this.fillAlpha.toFixed(8),
            x.toFixed(6),
            y.toFixed(6),
            w.toFixed(6),
            h.toFixed(6),
          ].join('|'),
        });
        return this;
      };
    }
  }

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  clear(): this {
    this.prims.length = 0;
    this.pathPoints.length = 0;
    this.seq = 0;
    return this;
  }

  setDepth(depth: number): this {
    this.check(depth);
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.check(lineWidth, color, alpha);
    this.strokeWidth = lineWidth;
    this.strokeColor = color;
    this.strokeAlpha = alpha;
    return this;
  }

  beginPath(): this {
    this.pathPoints = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.pathPoints.push({ x, y });
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.pathPoints.push({ x, y });
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.check(this.fillColor, this.fillAlpha);
    const pts = this.pathPoints.map((p) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`).join(';');
    this.prims.push({
      order: this.seq++,
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      key: [
        'fillPath',
        this.fillColor.toString(16),
        this.fillAlpha.toFixed(8),
        pts,
      ].join('|'),
    });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.check(this.strokeWidth, this.strokeColor, this.strokeAlpha);
    const pts = this.pathPoints.map((p) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`).join(';');
    this.prims.push({
      order: this.seq++,
      kind: 'stroke',
      color: this.strokeColor,
      alpha: this.strokeAlpha,
      key: [
        'stroke',
        this.strokeWidth.toFixed(4),
        this.strokeColor.toString(16),
        this.strokeAlpha.toFixed(8),
        pts,
      ].join('|'),
    });
    return this;
  }

  destroy(): void {
    // no-op
  }
}

interface MockTextState {
  x: number;
  y: number;
  rotation: number;
  scale: number;
  alpha: number;
  visible: boolean;
  depth: number;
  text: string;
}

function createMockDamageScene(
  withFastTriangle = true,
  withFillRect = true,
): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingDamageGfx;
  readonly critGfx: RecordingDamageGfx;
  readonly textStates: MockTextState[];
  readonly getTextNonFiniteArgs: () => number;
} {
  const baseGfx = new RecordingDamageGfx(withFastTriangle, withFillRect);
  const critGfx = new RecordingDamageGfx(withFastTriangle, withFillRect);
  const textStates: MockTextState[] = [];
  let gfxIndex = 0;
  let textNonFiniteArgs = 0;

  const checkText = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) textNonFiniteArgs += 1;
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
      text: (_x: number, _y: number, initText: string) => {
        const metrics = { ascent: 20, descent: 6, fontSize: 26 };
        const state: MockTextState = {
          x: 0,
          y: 0,
          rotation: 0,
          scale: 1,
          alpha: 1,
          visible: true,
          depth: 0,
          text: initText,
        };
        textStates.push(state);
        return {
          style: {
            resolution: 2,
            metrics,
            setStyle() {},
            getTextMetrics() {
              return metrics;
            },
          },
          setOrigin(x: number, y = x) {
            checkText(x, y);
            return this;
          },
          setDepth(d: number) {
            checkText(d);
            state.depth = d;
            return this;
          },
          setVisible(v: boolean) {
            state.visible = v;
            return this;
          },
          setPosition(x: number, y: number) {
            checkText(x, y);
            state.x = x;
            state.y = y;
            return this;
          },
          setRotation(r: number) {
            checkText(r);
            state.rotation = r;
            return this;
          },
          setScale(s: number) {
            checkText(s);
            state.scale = s;
            return this;
          },
          setAlpha(a: number) {
            checkText(a);
            state.alpha = a;
            return this;
          },
          setResolution(res: number) {
            checkText(res);
            return this;
          },
          setStyle() {
            return this;
          },
          setText(t: string) {
            state.text = t;
            return this;
          },
          destroy() {},
        };
      },
    },
  } as unknown as Phaser.Scene;

  return { scene, baseGfx, critGfx, textStates, getTextNonFiniteArgs: () => textNonFiniteArgs };
}

function makeDamageItem(
  id: number,
  tier: DamageNumberItem['tier'],
  overrides: Partial<DamageNumberItem> = {},
): DamageNumberItem {
  const isCrit = tier === 'crit';
  const isArmored = tier === 'armored';
  return {
    id,
    text: isCrit ? '240' : isArmored ? '38' : '72',
    damage: isCrit ? 240 : isArmored ? 38 : 72,
    x: 270,
    y: 360,
    tier,
    fontSizePx: isCrit ? 28 : isArmored ? 22 : 26,
    color: isCrit
      ? PALETTE.damageNumber.crit
      : isArmored
        ? PALETTE.damageNumber.armored
        : PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    scale: 1,
    alpha: 1,
    ageMs: 12,
    lifetimeMs: 700,
    targetId: `e-${id}`,
    originX: 250,
    originY: 382,
    comboIndex: 0,
    boxWidth: 80,
    boxHeight: 40,
    tiltRad: -0.04,
    slashAlpha: isCrit ? 0.9 : 0,
    ...overrides,
  };
}

function makePendingSlash(id: number, overrides: Partial<PendingImpactSlash> = {}): PendingImpactSlash {
  return {
    id,
    originX: 245,
    originY: 390,
    targetX: 266,
    targetY: 366,
    alpha: 0.92,
    ...overrides,
  };
}

function isCritDarkColor(color: number): boolean {
  return color === COLOR_STROKE || color === COLOR_CRIT_PLATE_BG;
}

function assertCritGfxStrict2Pass(critGfx: RecordingDamageGfx, label: string): void {
  const darkPrims = critGfx.prims.filter((p) => isCritDarkColor(p.color));
  const brightPrims = critGfx.prims.filter((p) => !isCritDarkColor(p.color));

  expect(darkPrims.length, `${label}: critGfx dark backing count > 0`).toBeGreaterThan(0);
  expect(brightPrims.length, `${label}: critGfx bright foreground count > 0`).toBeGreaterThan(0);

  const firstBrightOrder = brightPrims[0]!.order;
  const lastDarkOrder = darkPrims[darkPrims.length - 1]!.order;
  const darkAfterBright = darkPrims.filter((p) => p.order > firstBrightOrder).length;

  expect(
    darkAfterBright,
    `${label}: critGfx darkAfterBright=${darkAfterBright} (lastDark=${lastDarkOrder}, firstBright=${firstBrightOrder})`,
  ).toBe(0);
  expect(lastDarkOrder, `${label}: critGfx strict Pass-1 < Pass-2 separation`).toBeLessThan(firstBrightOrder);
}

function assertBaseGfxStrict2Pass(baseGfx: RecordingDamageGfx, label: string): void {
  const darkPrims = baseGfx.prims.filter((p) => p.color === COLOR_STROKE);
  const brightPrims = baseGfx.prims.filter((p) => p.color !== COLOR_STROKE);

  expect(darkPrims.length, `${label}: baseGfx dark backing count > 0`).toBeGreaterThan(0);
  expect(brightPrims.length, `${label}: baseGfx bright foreground count > 0`).toBeGreaterThan(0);

  const firstBrightOrder = brightPrims[0]!.order;
  const lastDarkOrder = darkPrims[darkPrims.length - 1]!.order;
  const darkAfterBright = darkPrims.filter((p) => p.order > firstBrightOrder).length;

  expect(
    darkAfterBright,
    `${label}: baseGfx darkAfterBright=${darkAfterBright} (lastDark=${lastDarkOrder}, firstBright=${firstBrightOrder})`,
  ).toBe(0);
  expect(lastDarkOrder, `${label}: baseGfx strict Pass-1 < Pass-2 separation`).toBeLessThan(firstBrightOrder);
}

class RecordingOutroGfx implements VictoryOutroGraphicsLike {
  readonly ops: Array<{
    readonly kind: 'rect' | 'tri';
    readonly color: number;
    readonly alpha: number;
    readonly coords: readonly number[];
  }> = [];
  nonFiniteArgs = 0;
  private fillColor = 0;
  private fillAlpha = 1;

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.check(x, y, w, h, this.fillColor, this.fillAlpha);
    this.ops.push({ kind: 'rect', color: this.fillColor, alpha: this.fillAlpha, coords: [x, y, w, h] });
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.check(x0, y0, x1, y1, x2, y2, this.fillColor, this.fillAlpha);
    this.ops.push({
      kind: 'tri',
      color: this.fillColor,
      alpha: this.fillAlpha,
      coords: [x0, y0, x1, y1, x2, y2],
    });
    return this;
  }
}

// ---------------------------------------------------------------------------
// Item 1: R104-P1-2 [P1] — PhaserDamageNumberRenderer critGfx Pool-Level 2-Pass
// ---------------------------------------------------------------------------

describe('R104-P1-2 [P1]: PhaserDamageNumberRenderer critGfx pool-level strict 2-Pass', () => {
  it('draws ALL critGfx Pass-1 dark backings strictly BEFORE ALL Pass-2 bright foregrounds for 2, 3, and 5 concurrent crits across WebGL/Canvas2D-rect/Canvas2D-stroke x Flash 0/0.5/1 with bit-identical geometry and zero duplicate baseGfx slashes', () => {
    const allCrits: readonly DamageNumberItem[] = [
      makeDamageItem(101, 'crit', { text: '240', x: 210, y: 340, originX: 192, originY: 365, scale: 1.0, alpha: 0.96, tiltRad: -0.05, slashAlpha: 0.9 }),
      makeDamageItem(102, 'crit', { text: '385', x: 242, y: 352, originX: 224, originY: 378, scale: 1.12, alpha: 0.92, tiltRad: 0.04, slashAlpha: 0.85 }),
      makeDamageItem(103, 'crit', { text: '1280', x: 274, y: 336, originX: 256, originY: 362, scale: 0.95, alpha: 0.88, tiltRad: -0.02, slashAlpha: 0.82 }),
      makeDamageItem(104, 'crit', { text: '512', x: 306, y: 358, originX: 288, originY: 384, scale: 1.05, alpha: 0.9, tiltRad: 0.06, slashAlpha: 0.88 }),
      makeDamageItem(105, 'crit', { text: '999', x: 338, y: 346, originX: 320, originY: 372, scale: 1.18, alpha: 0.94, tiltRad: -0.03, slashAlpha: 0.91 }),
    ];
    const armored1 = makeDamageItem(201, 'armored', { x: 220, y: 390, alpha: 0.9 });
    const normal1 = makeDamageItem(202, 'normal', { x: 260, y: 396, ageMs: 14, alpha: 0.95 });
    const pendingSlash = makePendingSlash(203);

    const modes = [
      { label: 'WebGL', withFastTriangle: true, withFillRect: true },
      { label: 'Canvas2D-rect', withFastTriangle: false, withFillRect: true },
      { label: 'Canvas2D-stroke', withFastTriangle: false, withFillRect: false },
    ] as const;

    for (const critCount of [2, 3, 5] as const) {
      const crits = allCrits.slice(0, critCount);
      for (const mode of modes) {
        for (const flashIntensity of [0, 0.5, 1] as const) {
          const tag = `N=${critCount} ${mode.label} flash=${flashIntensity}`;
          const combined = createMockDamageScene(mode.withFastTriangle, mode.withFillRect);
          const renderer = new PhaserDamageNumberRenderer(combined.scene, 16);

          // Frame 1: open crit[0] bright slash early
          renderer.render([crits[0]!], [], flashIntensity, 0);
          // Frame 2 (+350ms): cooldown expired -> pendingSlash opens critSlashBrightCdMs (pendingSlashes loop runs first),
          // crit[0] keeps its surviving Frame-1 bright slash, crits[1..N-1] are gated by critSlashBrightCdMs,
          // plus armored + normal all render together!
          const frameItems: readonly DamageNumberItem[] = [armored1, normal1, ...crits];
          renderer.render(frameItems, [pendingSlash], flashIntensity, DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS + 10);

          expect(combined.critGfx.nonFiniteArgs, `${tag}: 0 non-finite critGfx args`).toBe(0);
          expect(combined.baseGfx.nonFiniteArgs, `${tag}: 0 non-finite baseGfx args`).toBe(0);
          expect(combined.getTextNonFiniteArgs(), `${tag}: 0 non-finite text args`).toBe(0);
          if (mode.withFastTriangle) {
            expect(combined.critGfx.strokePathCalls, `${tag}: 0 strokePath on critGfx WebGL`).toBe(0);
            expect(combined.baseGfx.strokePathCalls, `${tag}: 0 strokePath on baseGfx WebGL`).toBe(0);
          }

          // Strict 2-Pass on BOTH critGfx and baseGfx
          assertCritGfxStrict2Pass(combined.critGfx, tag);
          assertBaseGfxStrict2Pass(combined.baseGfx, tag);

          // Non-vacuous: all expected colors present on critGfx & baseGfx
          expect(combined.critGfx.prims.some((p) => p.color === COLOR_STROKE), `${tag}: crit stroke`).toBe(true);
          expect(combined.critGfx.prims.some((p) => p.color === COLOR_CRIT_PLATE_BG), `${tag}: crit plate bg`).toBe(true);
          expect(combined.critGfx.prims.some((p) => p.color === COLOR_CRIT_GOLD), `${tag}: crit gold`).toBe(true);
          expect(combined.critGfx.prims.some((p) => p.color === COLOR_CRIT_ACCENT), `${tag}: crit accent`).toBe(true);
          expect(combined.baseGfx.prims.some((p) => p.color === COLOR_ARMORED_TICK), `${tag}: armored tick`).toBe(true);
          expect(combined.baseGfx.prims.some((p) => p.color === COLOR_NORMAL_FILL), `${tag}: normal baseline`).toBe(true);
          if (flashIntensity > 0) {
            expect(combined.baseGfx.prims.some((p) => p.color === COLOR_CRIT_SPARK_CORE), `${tag}: spark core`).toBe(true);
          }

          // Bit-identical critGfx geometry multiset parity vs union of individual crit renders
          const expectedCritKeys: string[] = [];
          for (const crit of crits) {
            const single = createMockDamageScene(mode.withFastTriangle, mode.withFillRect);
            const sr = new PhaserDamageNumberRenderer(single.scene, 16);
            sr.render([crit], [], flashIntensity, 0);
            for (const p of single.critGfx.prims) expectedCritKeys.push(p.key);
            sr.destroy();
          }
          expectedCritKeys.sort();
          const actualCritKeys = combined.critGfx.prims.map((p) => p.key).sort();
          expect(actualCritKeys, `${tag}: bit-identical critGfx multiset`).toEqual(expectedCritKeys);

          // Zero duplicate baseGfx crit slash enqueueing:
          // On Frame 2, pendingSlash opens critSlashBrightCdMs (since pendingSlashes loop runs first),
          // while surviving crit[0] (already decided bright on Frame 1) also draws its slash;
          // crits[1..N-1] are new and blocked by critSlashBrightCdMs -> total slashes on baseGfx = pendingSlash + crit[0] (NOT doubled!).
          const expectedBaseKeys: string[] = [];
          for (const [items, slashes] of [
            [[], [pendingSlash]],
            [[armored1], []],
            [[normal1], []],
            [[crits[0]!], []],
          ] as ReadonlyArray<readonly [readonly DamageNumberItem[], readonly PendingImpactSlash[]]>) {
            const single = createMockDamageScene(mode.withFastTriangle, mode.withFillRect);
            const sr = new PhaserDamageNumberRenderer(single.scene, 16);
            sr.render(items, slashes, flashIntensity, 0);
            for (const p of single.baseGfx.prims) expectedBaseKeys.push(p.key);
            sr.destroy();
          }
          expectedBaseKeys.sort();
          const actualBaseKeys = combined.baseGfx.prims.map((p) => p.key).sort();
          expect(actualBaseKeys, `${tag}: bit-identical baseGfx multiset (zero duplicate crit slashes)`).toEqual(
            expectedBaseKeys,
          );

          // Visible crit badges count matches active critCount
          const visibleBadges = combined.textStates.filter((t) => t.text === '暴击' && t.visible);
          expect(visibleBadges.length, `${tag}: visible crit badges`).toBe(critCount);

          renderer.destroy();
        }
      }
    }
  });

  it('maintains critGfx & baseGfx darkAfterBright === 0 under TIER_OVERFLOW_ORDER, preserves cooldown order, supports direct drawCritBackdrop(pass) compatibility, and resets cleanly on clear()', () => {
    // Pool capacity=5 with 7 items (3 crits + 2 normals + 2 armored) triggers TIER_OVERFLOW_ORDER (crit -> normal -> armored)
    const mock = createMockDamageScene(true, true);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 5);

    const c1 = makeDamageItem(301, 'crit', { text: '310', x: 220, y: 340, originX: 200, originY: 362, slashAlpha: 0.9 });
    const c2 = makeDamageItem(302, 'crit', { text: '420', x: 265, y: 352, originX: 245, originY: 374, slashAlpha: 0.9 });
    const c3 = makeDamageItem(303, 'crit', { text: '530', x: 310, y: 344, originX: 290, originY: 366, slashAlpha: 0.9 });
    const n1 = makeDamageItem(304, 'normal', { x: 240, y: 392, ageMs: 10 });
    const n2 = makeDamageItem(305, 'normal', { x: 285, y: 396, ageMs: 12 });
    const a1 = makeDamageItem(306, 'armored', { x: 210, y: 410 });
    const a2 = makeDamageItem(307, 'armored', { x: 320, y: 412 });

    renderer.render([a1, a2, n1, n2, c1, c2, c3], [], 1, 0);

    expect(mock.critGfx.strokePathCalls).toBe(0);
    expect(mock.baseGfx.strokePathCalls).toBe(0);
    expect(mock.critGfx.nonFiniteArgs).toBe(0);
    expect(mock.baseGfx.nonFiniteArgs).toBe(0);
    assertCritGfxStrict2Pass(mock.critGfx, 'overflow-3crits');
    assertBaseGfxStrict2Pass(mock.baseGfx, 'overflow-3crits');

    // Only c1's slash + n1's normal baseline opened on frame 0 (c2, c3 blocked by critSlashBrightCdMs; n2 blocked by normalBaselineBrightCdMs)
    const singleC1 = createMockDamageScene(true, true);
    const rC1 = new PhaserDamageNumberRenderer(singleC1.scene, 5);
    rC1.render([c1], [], 1, 0);
    const singleN1 = createMockDamageScene(true, true);
    const rN1 = new PhaserDamageNumberRenderer(singleN1.scene, 5);
    rN1.render([n1], [], 1, 0);
    const expectedBaseOverflow = [
      ...singleC1.baseGfx.prims.map((p) => p.key),
      ...singleN1.baseGfx.prims.map((p) => p.key),
    ].sort();
    expect(mock.baseGfx.prims.map((p) => p.key).sort(), 'overflow baseGfx cooldown order & zero dup slash').toEqual(
      expectedBaseOverflow,
    );
    rC1.destroy();
    rN1.destroy();

    // All 3 crits rendered on critGfx (44 tris each -> 132 tris total: 54 dark + 78 bright)
    expect(mock.critGfx.prims.length).toBe(44 * 3);
    expect(mock.critGfx.prims.filter((p) => isCritDarkColor(p.color)).length).toBe(18 * 3);
    expect(mock.critGfx.prims.filter((p) => !isCritDarkColor(p.color)).length).toBe(26 * 3);

    // Direct drawCritBackdrop call with omitted pass ('both') vs 'backing' + 'foreground'
    renderer.clear();
    const internals = renderer as unknown as {
      critBadges: Array<{ visible: boolean }>;
      baseOpCount: number;
      drawCritBackdrop(
        item: DamageNumberItem,
        fontSizePx: number,
        cx: number,
        cy: number,
        scale: number,
        alpha: number,
        tiltRad: number,
        badgeSlot: unknown,
        outTextPos: { x: number; y: number },
        pass?: 'both' | 'backing' | 'foreground',
      ): void;
    };
    const outBoth = { x: 0, y: 0 };
    internals.drawCritBackdrop(c1, 28, c1.x, c1.y, 1, 1, c1.tiltRad, internals.critBadges[0], outBoth);
    const bothKeys = mock.critGfx.prims.map((p) => p.key).sort();
    expect(mock.critGfx.prims.length).toBe(44);
    expect(internals.baseOpCount).toBe(1);

    renderer.clear();
    const outSplit = { x: 0, y: 0 };
    internals.drawCritBackdrop(c1, 28, c1.x, c1.y, 1, 1, c1.tiltRad, internals.critBadges[0], outSplit, 'backing');
    expect(mock.critGfx.prims.length).toBe(18);
    expect(mock.critGfx.prims.every((p) => isCritDarkColor(p.color))).toBe(true);
    expect(internals.baseOpCount).toBe(1);

    internals.drawCritBackdrop(c1, 28, c1.x, c1.y, 1, 1, c1.tiltRad, internals.critBadges[0], outSplit, 'foreground');
    expect(mock.critGfx.prims.length).toBe(44);
    expect(internals.baseOpCount, 'foreground pass must NOT re-enqueue baseGfx slash').toBe(1);
    expect(mock.critGfx.prims.map((p) => p.key).sort()).toEqual(bothKeys);
    expect(outSplit).toEqual(outBoth);

    // clear() resets crit queue cleanly and subsequent multi-crit render stays strict 2-Pass
    renderer.clear();
    renderer.render([c1, c2], [], 0.5, 0);
    assertCritGfxStrict2Pass(mock.critGfx, 'post-clear-2crits');
    expect(mock.critGfx.prims.length).toBe(44 * 2);

    renderer.destroy();
  });
});

// ---------------------------------------------------------------------------
// Item 2: R104-P1-4 [P1] — 5 Non-Scene Render Modules Fail-Closed Sanitization
// ---------------------------------------------------------------------------

describe('R104-P1-4 [P1]: 5 non-scene render modules fail closed to 0 on explicit NaN / ±Infinity while preserving undefined -> 1', () => {
  it('1. HitFlashController fails closed on explicit non-finite hardness & flashIntensity while preserving undefined -> 1 and finite clamping', () => {
    const ctrl = new HitFlashController();

    // Positive control: finite high hardness (>= 0.6) marks hard hit and shortens duration
    const hardDur = ctrl.trigger('hard-ctrl', 0.9, false);
    expect(hardDur).toBeLessThan(50);
    expect(ctrl.getFlashState('hard-ctrl', DEFAULT_ACCESSIBILITY).isHardHit).toBe(true);
    expect(ctrl.getFlashState('hard-ctrl', DEFAULT_ACCESSIBILITY).alpha).toBeCloseTo(0.94, 6);

    // Non-finite hardness -> fail-closed 0 (soft 100ms duration, isHardHit === false)
    for (const { label, value } of NON_FINITE_VALUES) {
      ctrl.reset();
      const dur = ctrl.trigger('target', value, false);
      const state = ctrl.getFlashState('target', DEFAULT_ACCESSIBILITY);
      expect(dur, `hardness=${label} must resolve to soft 100ms`).toBe(100);
      expect(state.isHardHit, `hardness=${label} must NOT set isHardHit=true`).toBe(false);
    }

    // Non-finite accessibility.flashIntensity -> fail-closed 0 (alpha === 0, full steady nonFlashCueAlpha)
    ctrl.reset();
    ctrl.trigger('t1', 0.2, false);
    const refOff = ctrl.getFlashState('t1', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0 });
    const refOn = ctrl.getFlashState('t1', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 });
    expect(refOff.alpha).toBe(0);
    expect(refOff.nonFlashCueAlpha).toBeCloseTo(0.72, 6);
    expect(refOn.alpha).toBeCloseTo(0.94, 6);

    for (const { label, value } of NON_FINITE_VALUES) {
      const actual = ctrl.getFlashState('t1', {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: value,
      });
      expect(actual.alpha, `flashIntensity=${label} alpha === 0`).toBe(0);
      expect(actual.nonFlashCueAlpha, `flashIntensity=${label} matches Flash-OFF steady cue`).toBeCloseTo(
        refOff.nonFlashCueAlpha,
        9,
      );
    }

    // Omitted accessibility and explicit undefined flashIntensity preserve default = 1
    expect(ctrl.getFlashState('t1').alpha).toBeCloseTo(refOn.alpha, 9);
    const undefA11y = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: undefined as unknown as number,
    };
    expect(ctrl.getFlashState('t1', undefA11y).alpha).toBeCloseTo(refOn.alpha, 9);

    // Finite scaling, negative finite (-0.5 -> 0), & > 1 clamping preserved
    ctrl.reset();
    const negHardDur = ctrl.trigger('neg-hard', -0.5, false);
    expect(negHardDur, 'hardness=-0.5 clamps to 0 (soft 100ms)').toBe(100);
    expect(ctrl.getFlashState('neg-hard', DEFAULT_ACCESSIBILITY).isHardHit).toBe(false);
    ctrl.trigger('t1', 0.2, false);
    const negFlash = ctrl.getFlashState('t1', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: -0.5 });
    expect(negFlash.alpha, 'flashIntensity=-0.5 clamps to 0').toBe(0);
    expect(negFlash.nonFlashCueAlpha).toBeCloseTo(refOff.nonFlashCueAlpha, 9);
    const half = ctrl.getFlashState('t1', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });
    expect(half.alpha).toBeCloseTo(refOn.alpha * 0.5, 9);
    const clamped = ctrl.getFlashState('t1', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 2.5 });
    expect(clamped.alpha).toBeCloseTo(refOn.alpha, 9);
  });

  it('2. victoryOutro fails closed to 0 on explicit non-finite flashIntensity/flashFactor across controller, drawClimaxTideRecede, and drawClimaxVictoryCrest while preserving undefined -> 1', () => {
    const runCtrlAtAct2 = (a11y?: { flashEnabled?: boolean; flashIntensity?: number }): ClimaxVictoryOutroSnapshot => {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, a11y);
      return ctrl.update(1800, a11y);
    };

    const refOff = runCtrlAtAct2({ flashEnabled: true, flashIntensity: 0 });
    const refOn = runCtrlAtAct2({ flashEnabled: true, flashIntensity: 1 });
    const refOmitted = runCtrlAtAct2(undefined);
    const refUndefField = runCtrlAtAct2({ flashEnabled: true, flashIntensity: undefined });

    // Non-vacuous: Flash-ON dawn wash is strictly brighter than Flash-OFF steady wash
    expect(refOn.dawnWashAlpha).toBeGreaterThan(refOff.dawnWashAlpha + 0.1);
    expect(refOn.flashFactor).toBe(1);
    expect(refOff.flashFactor).toBe(0);
    expect(refOmitted.dawnWashAlpha).toBeCloseTo(refOn.dawnWashAlpha, 9);
    expect(refUndefField.dawnWashAlpha).toBeCloseTo(refOn.dawnWashAlpha, 9);

    for (const { label, value } of NON_FINITE_VALUES) {
      // A. Controller start + update with explicit non-finite flashIntensity
      const snap = runCtrlAtAct2({ flashEnabled: true, flashIntensity: value });
      expect(snap.flashFactor, `ctrl ${label}: flashFactor === 0`).toBe(0);
      expect(snap.flashIntensity, `ctrl ${label}: flashIntensity === 0`).toBe(0);
      expect(snap.dawnWashAlpha, `ctrl ${label}: steady dawnWashAlpha`).toBeCloseTo(refOff.dawnWashAlpha, 9);
      expect(snap.dawnWashColor, `ctrl ${label}: steady dawnWashColor`).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);

      // B. drawClimaxTideRecede with override { flashEnabled: true, flashIntensity: bad }
      const gOff = new RecordingOutroGfx();
      drawClimaxTideRecede(gOff, refOn, { flashEnabled: true, flashIntensity: 0 });
      const gBad = new RecordingOutroGfx();
      drawClimaxTideRecede(gBad, refOn, { flashEnabled: true, flashIntensity: value });
      expect(gBad.nonFiniteArgs, `tideRecede override ${label}: 0 non-finite args`).toBe(0);
      expect(gBad.ops, `tideRecede override ${label}: exact match with 0% steady`).toEqual(gOff.ops);

      // C. drawClimaxTideRecede with corrupted snapshot.flashFactor & snapshot.flashIntensity (1a: no override)
      const corruptedSnap: ClimaxVictoryOutroSnapshot = {
        ...refOn,
        flashFactor: value,
        flashIntensity: value,
      };
      const gCorruptNoOverride = new RecordingOutroGfx();
      drawClimaxTideRecede(gCorruptNoOverride, corruptedSnap);
      expect(gCorruptNoOverride.nonFiniteArgs, `tideRecede corrupt snap ${label}: 0 non-finite`).toBe(0);
      expect(
        gCorruptNoOverride.ops,
        `tideRecede corrupt snap ${label} (1a): exact 0% steady (including all 18 motes / 72 tris)`,
      ).toEqual(gOff.ops);

      const gCorruptEnableOnly = new RecordingOutroGfx();
      drawClimaxTideRecede(gCorruptEnableOnly, corruptedSnap, { flashEnabled: true });
      expect(gCorruptEnableOnly.nonFiniteArgs, `tideRecede corrupt+enable ${label}: 0 non-finite`).toBe(0);
      expect(gCorruptEnableOnly.ops, `tideRecede corrupt+enable ${label}: exact 0% steady`).toEqual(gOff.ops);

      // D. drawClimaxVictoryCrest with direct flashIntensity & nested accessibility.flashIntensity
      const gCrestOff = new RecordingOutroGfx();
      drawClimaxVictoryCrest(gCrestOff, { flashEnabled: true, flashIntensity: 0, visualTimeMs: 300 });
      const gCrestDirect = new RecordingOutroGfx();
      drawClimaxVictoryCrest(gCrestDirect, { flashEnabled: true, flashIntensity: value, visualTimeMs: 300 });
      const gCrestNested = new RecordingOutroGfx();
      drawClimaxVictoryCrest(gCrestNested, {
        accessibility: { flashEnabled: true, flashIntensity: value },
        visualTimeMs: 300,
      });
      expect(gCrestDirect.nonFiniteArgs, `crest direct ${label}: 0 non-finite`).toBe(0);
      expect(gCrestNested.nonFiniteArgs, `crest nested ${label}: 0 non-finite`).toBe(0);
      expect(gCrestDirect.ops, `crest direct ${label}: exact 0% steady`).toEqual(gCrestOff.ops);
      expect(gCrestNested.ops, `crest nested ${label}: exact 0% steady`).toEqual(gCrestOff.ops);
    }

    // Crest omitted / undefined preserves 100% default
    const gCrestOn = new RecordingOutroGfx();
    drawClimaxVictoryCrest(gCrestOn, { flashEnabled: true, flashIntensity: 1, visualTimeMs: 300 });
    const gCrestUndef = new RecordingOutroGfx();
    drawClimaxVictoryCrest(gCrestUndef, { flashEnabled: true, flashIntensity: undefined, visualTimeMs: 300 });
    expect(gCrestUndef.ops).toEqual(gCrestOn.ops);

    // Finite -0.5 -> 0, 0.5, & >1 clamping preserved
    const negCtrl = runCtrlAtAct2({ flashEnabled: true, flashIntensity: -0.5 });
    expect(negCtrl.flashFactor, 'victoryOutro ctrl flashIntensity=-0.5 clamps to 0').toBe(0);
    expect(negCtrl.flashIntensity).toBe(0);
    expect(negCtrl.dawnWashAlpha).toBeCloseTo(refOff.dawnWashAlpha, 9);
    expect(negCtrl.dawnWashColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);
    const gTideOffNegRef = new RecordingOutroGfx();
    drawClimaxTideRecede(gTideOffNegRef, refOn, { flashEnabled: true, flashIntensity: 0 });
    const gTideNeg = new RecordingOutroGfx();
    drawClimaxTideRecede(gTideNeg, refOn, { flashEnabled: true, flashIntensity: -0.5 });
    expect(gTideNeg.nonFiniteArgs).toBe(0);
    expect(gTideNeg.ops, 'tideRecede override flashIntensity=-0.5 clamps to exact 0% steady').toEqual(
      gTideOffNegRef.ops,
    );
    const gCrestOffNegRef = new RecordingOutroGfx();
    drawClimaxVictoryCrest(gCrestOffNegRef, { flashEnabled: true, flashIntensity: 0, visualTimeMs: 300 });
    const gCrestNegDirect = new RecordingOutroGfx();
    drawClimaxVictoryCrest(gCrestNegDirect, { flashEnabled: true, flashIntensity: -0.5, visualTimeMs: 300 });
    const gCrestNegNested = new RecordingOutroGfx();
    drawClimaxVictoryCrest(gCrestNegNested, {
      accessibility: { flashEnabled: true, flashIntensity: -0.5 },
      visualTimeMs: 300,
    });
    expect(gCrestNegDirect.ops, 'crest direct flashIntensity=-0.5 clamps to 0% steady').toEqual(gCrestOffNegRef.ops);
    expect(gCrestNegNested.ops, 'crest nested flashIntensity=-0.5 clamps to 0% steady').toEqual(gCrestOffNegRef.ops);

    const half = runCtrlAtAct2({ flashEnabled: true, flashIntensity: 0.5 });
    expect(half.dawnWashAlpha).toBeGreaterThan(refOff.dawnWashAlpha);
    expect(half.dawnWashAlpha).toBeLessThan(refOn.dawnWashAlpha);
    const high = runCtrlAtAct2({ flashEnabled: true, flashIntensity: 3.0 });
    expect(high.dawnWashAlpha).toBeCloseTo(refOn.dawnWashAlpha, 9);
  });

  it('2b. victoryOutro.drawClimaxTideRecede fails closed when ONLY snapshot.flashIntensity is non-finite (1b: flashFactor=1, no override)', () => {
    for (const elapsedMs of [1800, 3800] as const) {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, { flashEnabled: true, flashIntensity: 1 });
      const refOn = ctrl.update(elapsedMs, { flashEnabled: true, flashIntensity: 1 });

      const gOff = new RecordingOutroGfx();
      drawClimaxTideRecede(gOff, refOn, { flashEnabled: true, flashIntensity: 0 });
      const gOn = new RecordingOutroGfx();
      drawClimaxTideRecede(gOn, refOn);
      expect(gOn.ops, `t=${elapsedMs}ms non-vacuous: ON differs from OFF`).not.toEqual(gOff.ops);

      for (const { label, value } of NON_FINITE_VALUES) {
        const snapIntensityCorrupt: ClimaxVictoryOutroSnapshot = {
          ...refOn,
          flashFactor: 1,
          flashIntensity: value,
        };
        const gActual = new RecordingOutroGfx();
        drawClimaxTideRecede(gActual, snapIntensityCorrupt);
        expect(gActual.nonFiniteArgs, `1b t=${elapsedMs}ms ${label}: 0 non-finite args`).toBe(0);
        expect(
          gActual.ops,
          `1b t=${elapsedMs}ms flashFactor=1 & flashIntensity=${label} (no override) must match exact 0% steady`,
        ).toEqual(gOff.ops);
      }
    }
  });

  it('2c. victoryOutro.drawClimaxTideRecede fails closed when snapshot.flashFactor is non-finite with { flashEnabled: true } override (1c: flashIntensity=undefined & 1d: flashIntensity=1)', () => {
    for (const elapsedMs of [1800, 3800] as const) {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, { flashEnabled: true, flashIntensity: 1 });
      const refOn = ctrl.update(elapsedMs, { flashEnabled: true, flashIntensity: 1 });

      const gOff = new RecordingOutroGfx();
      drawClimaxTideRecede(gOff, refOn, { flashEnabled: true, flashIntensity: 0 });
      const gHalf = new RecordingOutroGfx();
      drawClimaxTideRecede(gHalf, refOn, { flashEnabled: true, flashIntensity: 0.5 });
      expect(gHalf.ops, `t=${elapsedMs}ms non-vacuous: 50% differs from 0%`).not.toEqual(gOff.ops);

      for (const { label, value } of NON_FINITE_VALUES) {
        // 1c: { ...refOn, flashFactor: bad, flashIntensity: undefined } + { flashEnabled: true }
        const snapUndefIntensity: ClimaxVictoryOutroSnapshot = {
          ...refOn,
          flashFactor: value,
          flashIntensity: undefined,
        };
        const g1c = new RecordingOutroGfx();
        drawClimaxTideRecede(g1c, snapUndefIntensity, { flashEnabled: true });
        expect(g1c.nonFiniteArgs, `1c t=${elapsedMs}ms ${label}: 0 non-finite args`).toBe(0);
        expect(
          g1c.ops,
          `1c t=${elapsedMs}ms flashFactor=${label} & flashIntensity=undefined + { flashEnabled: true } must match exact 0% steady`,
        ).toEqual(gOff.ops);

        // 1d: { ...refOn, flashFactor: bad } (keeps refOn.flashIntensity=1) + { flashEnabled: true }
        const snapFiniteIntensity: ClimaxVictoryOutroSnapshot = {
          ...refOn,
          flashFactor: value,
        };
        const g1d = new RecordingOutroGfx();
        drawClimaxTideRecede(g1d, snapFiniteIntensity, { flashEnabled: true });
        expect(g1d.nonFiniteArgs, `1d t=${elapsedMs}ms ${label}: 0 non-finite args`).toBe(0);
        expect(
          g1d.ops,
          `1d t=${elapsedMs}ms flashFactor=${label} & flashIntensity=1 + { flashEnabled: true } must match exact 0% steady`,
        ).toEqual(gOff.ops);

        // Explicit finite override { flashEnabled: true, flashIntensity: 0.5 } still overrides corrupted snapshot cleanly
        const gExplicitFinite = new RecordingOutroGfx();
        drawClimaxTideRecede(gExplicitFinite, snapUndefIntensity, { flashEnabled: true, flashIntensity: 0.5 });
        expect(gExplicitFinite.nonFiniteArgs, `explicit override t=${elapsedMs}ms ${label}: 0 non-finite`).toBe(0);
        expect(gExplicitFinite.ops).toEqual(gHalf.ops);
      }
    }
  });

  it('3. hordeVisuals.computeHorizonHordeState fails closed to muted eyeGlowAlpha on explicit non-finite flashIntensity while preserving undefined -> 1', () => {
    const makeHorizonInput = (flashIntensity: number): HorizonHordeInput => ({
      remainingReserve: 60,
      farFieldActiveCount: 25,
      visualTimeMs: 420,
      roadLeft: DEFAULT_ROAD_LEFT,
      roadRight: DEFAULT_ROAD_RIGHT,
      horizonY: DEFAULT_HORIZON_Y,
      flashEnabled: true,
      flashIntensity,
    });

    const refOff = computeHorizonHordeState(makeHorizonInput(0));
    const refOn = computeHorizonHordeState(makeHorizonInput(1));
    expect(refOff.silhouetteCount).toBeGreaterThan(5);
    const maxGlowOff = Math.max(...refOff.silhouettes.slice(0, refOff.silhouetteCount).map((s) => s.eyeGlowAlpha));
    const maxGlowOn = Math.max(...refOn.silhouettes.slice(0, refOn.silhouetteCount).map((s) => s.eyeGlowAlpha));
    expect(maxGlowOff).toBeLessThanOrEqual(MAX_HORIZON_MUTED_EYE_GLOW_ALPHA + 1e-9);
    expect(maxGlowOn).toBeGreaterThan(maxGlowOff + 0.15);

    for (const { label, value } of NON_FINITE_VALUES) {
      const actual = computeHorizonHordeState(makeHorizonInput(value));
      expect(actual.silhouetteCount).toBe(refOff.silhouetteCount);
      for (let i = 0; i < actual.silhouetteCount; i += 1) {
        expect(
          actual.silhouettes[i]!.eyeGlowAlpha,
          `horizon ${label} silhouette#${i} must fail closed to mutedEyeGlow`,
        ).toBeCloseTo(refOff.silhouettes[i]!.eyeGlowAlpha, 9);
      }
    }

    // Runtime undefined preserves default = 1
    const undefRes = computeHorizonHordeState(makeHorizonInput(undefined as unknown as number));
    for (let i = 0; i < undefRes.silhouetteCount; i += 1) {
      expect(undefRes.silhouettes[i]!.eyeGlowAlpha).toBeCloseTo(refOn.silhouettes[i]!.eyeGlowAlpha, 9);
    }

    // Finite -0.5 -> 0, 0.5, & > 1 clamping preserved
    const negHorizon = computeHorizonHordeState(makeHorizonInput(-0.5));
    expect(negHorizon.silhouetteCount).toBe(refOff.silhouetteCount);
    for (let i = 0; i < negHorizon.silhouetteCount; i += 1) {
      expect(
        negHorizon.silhouettes[i]!.eyeGlowAlpha,
        `horizon -0.5 silhouette#${i} clamps to mutedEyeGlow`,
      ).toBeCloseTo(refOff.silhouettes[i]!.eyeGlowAlpha, 9);
    }
    const half = computeHorizonHordeState(makeHorizonInput(0.5));
    const maxGlowHalf = Math.max(...half.silhouettes.slice(0, half.silhouetteCount).map((s) => s.eyeGlowAlpha));
    expect(maxGlowHalf).toBeGreaterThan(maxGlowOff);
    expect(maxGlowHalf).toBeLessThan(maxGlowOn);
    const clamped = computeHorizonHordeState(makeHorizonInput(2.5));
    for (let i = 0; i < clamped.silhouetteCount; i += 1) {
      expect(clamped.silhouettes[i]!.eyeGlowAlpha).toBeCloseTo(refOn.silhouettes[i]!.eyeGlowAlpha, 9);
    }
  });

  it('4. HordeSpecialFxController fails closed to 0% steady non-flash tone on explicit non-finite flashIntensity across all 4 FX channels while preserving undefined -> 1', () => {
    const runSnapshot = (a11y?: AccessibilitySettings) => {
      const fx = new HordeSpecialFxController();
      fx.triggerSpitterAttack(200, 200, 270, 760, a11y);
      fx.triggerSplitterRupture(240, 320, 16, a11y);
      fx.triggerVolatileDetonation(280, 340, 18, a11y, 12);
      fx.triggerEnrageIgnition(320, 360, 18, a11y);
      fx.update(16, a11y);
      return {
        bolt: { ...fx.getActiveSpitsView()[0]! },
        split: { ...fx.getActiveSplitsView()[0]! },
        volatile: { ...fx.getActiveVolatileDetonationsView()[0]! },
        enrage: { ...fx.getActiveEnrageIgnitionsView()[0]! },
      };
    };

    const refOff = runSnapshot({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0 });
    const refOn = runSnapshot({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 });
    const refOmitted = runSnapshot(undefined);
    const refUndef = runSnapshot({
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: undefined as unknown as number,
    });

    // Non-vacuous: Flash-ON produces distinct bright flash colors / non-zero coreAlpha vs Flash-OFF
    expect(refOff.split.coreAlpha).toBe(0);
    expect(refOn.split.coreAlpha).toBeGreaterThan(0.1);
    expect(refOff.volatile.coreAlpha).toBe(0);
    expect(refOn.volatile.coreAlpha).toBeGreaterThan(0.1);
    expect(refOff.enrage.coreAlpha).toBe(0);
    expect(refOn.enrage.coreAlpha).toBeGreaterThan(0.1);
    expect(refOn.bolt.boltColor).not.toBe(refOff.bolt.boltColor);

    // Omitted & explicit undefined preserve default = 1
    expect(refOmitted).toEqual(refOn);
    expect(refUndef).toEqual(refOn);

    // Explicit NaN / +Infinity / -Infinity fail closed to exact 0% Flash-OFF steady state
    for (const { label, value } of NON_FINITE_VALUES) {
      const actual = runSnapshot({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: value });
      expect(actual, `hordeSpecialFx ${label} must match exact 0% Flash-OFF`).toEqual(refOff);
    }

    // syncAccessibility() also fails closed on non-finite flashIntensity
    const fxSync = new HordeSpecialFxController();
    fxSync.triggerVolatileDetonation(270, 340, 18, DEFAULT_ACCESSIBILITY, 12);
    expect(fxSync.getActiveVolatileDetonationsView()[0]!.coreAlpha).toBeGreaterThan(0.1);
    for (const { label, value } of NON_FINITE_VALUES) {
      fxSync.syncAccessibility({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: value });
      expect(
        fxSync.getActiveVolatileDetonationsView()[0]!.coreAlpha,
        `syncAccessibility ${label}: coreAlpha === 0`,
      ).toBe(0);
    }

    // Finite -0.5 -> 0, 0.5, & > 1 clamping preserved
    const negFx = runSnapshot({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: -0.5 });
    expect(negFx, 'hordeSpecialFx flashIntensity=-0.5 clamps to exact 0% Flash-OFF').toEqual(refOff);
    fxSync.syncAccessibility({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: -0.5 });
    expect(fxSync.getActiveVolatileDetonationsView()[0]!.coreAlpha, 'syncAccessibility -0.5: coreAlpha === 0').toBe(0);
    const half = runSnapshot({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });
    expect(half.volatile.coreAlpha).toBeGreaterThan(0);
    expect(half.volatile.coreAlpha).toBeLessThan(refOn.volatile.coreAlpha);
    const high = runSnapshot({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 3.0 });
    expect(high).toEqual(refOn);
  });

  it('5. throttleRedline.resolveThrottleRedlineState fails closed to 0 jitter on explicit non-finite shakeIntensity while preserving undefined -> 1 and finite scaling', () => {
    const baseDangerInput: ThrottleRedlineInput = {
      heatRatio: 0.96,
      overheated: false,
      visualTimeMs: 317,
      throttleTier: 3,
      shakeEnabled: true,
      shakeIntensity: 1,
    };

    // Non-vacuous positive controls for danger jitter shake
    const dangerShakeOff = resolveThrottleRedlineState(
      { ...baseDangerInput, shakeIntensity: 0 },
      { flashEnabled: true, flashIntensity: 1 },
    );
    const dangerShakeOn = resolveThrottleRedlineState(
      { ...baseDangerInput, shakeIntensity: 1 },
      { flashEnabled: true, flashIntensity: 1 },
    );
    const dangerShakeOmitted = resolveThrottleRedlineState(
      { ...baseDangerInput, shakeIntensity: undefined },
      { flashEnabled: true, flashIntensity: 1 },
    );
    expect(dangerShakeOff.turretJitterX).toBe(0);
    expect(dangerShakeOff.turretJitterY).toBe(0);
    expect(Math.hypot(dangerShakeOn.turretJitterX, dangerShakeOn.turretJitterY)).toBeGreaterThan(0.5);
    expect(dangerShakeOmitted.turretJitterX).toBeCloseTo(dangerShakeOn.turretJitterX, 9);
    expect(dangerShakeOmitted.turretJitterY).toBeCloseTo(dangerShakeOn.turretJitterY, 9);

    for (const { label, value } of NON_FINITE_VALUES) {
      // Explicit non-finite shakeIntensity -> fail closed to exact 0 jitter
      const badShake = resolveThrottleRedlineState(
        { ...baseDangerInput, shakeEnabled: true, shakeIntensity: value },
        { flashEnabled: true, flashIntensity: 1 },
      );
      expect(badShake.turretJitterX, `throttleRedline shakeIntensity=${label} jitterX === 0`).toBe(0);
      expect(badShake.turretJitterY, `throttleRedline shakeIntensity=${label} jitterY === 0`).toBe(0);
    }

    // Finite -0.5 -> 0, 0.5, & > 1 clamping preserved for shakeIntensity
    const negShake = resolveThrottleRedlineState(
      { ...baseDangerInput, shakeIntensity: -0.5 },
      { flashEnabled: true, flashIntensity: 1 },
    );
    expect(negShake.turretJitterX, 'throttleRedline shakeIntensity=-0.5 clamps to 0').toBe(0);
    expect(negShake.turretJitterY, 'throttleRedline shakeIntensity=-0.5 clamps to 0').toBe(0);
    const halfShake = resolveThrottleRedlineState(
      { ...baseDangerInput, shakeIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 1 },
    );
    expect(halfShake.turretJitterX).toBeCloseTo(dangerShakeOn.turretJitterX * 0.5, 9);
    expect(halfShake.turretJitterY).toBeCloseTo(dangerShakeOn.turretJitterY * 0.5, 9);
    const highShake = resolveThrottleRedlineState(
      { ...baseDangerInput, shakeIntensity: 3.0 },
      { flashEnabled: true, flashIntensity: 1 },
    );
    expect(highShake.turretJitterX).toBeCloseTo(dangerShakeOn.turretJitterX, 9);
    expect(highShake.turretJitterY).toBeCloseTo(dangerShakeOn.turretJitterY, 9);
  });
});
