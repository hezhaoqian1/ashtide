import { describe, expect, it } from 'vitest';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretDef } from '../src/data/types.ts';
import { drawTurretShowcaseModal } from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS,
  SHOWCASE_TURRET_X,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
  type ShowcaseRingView,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import { TURRET_VISUALS_ASPHALT_HEX, type GraphicsLike } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 Relative Luminance & Multi-Layer Compositing Helpers
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

const DARK_LANE_BG_HEX = 0x16181f;
const MID_LANE_BG_HEX = 0x1e222b;
const STACK_BACKGROUNDS: readonly number[] = [
  DARK_LANE_BG_HEX,
  MID_LANE_BG_HEX,
  TURRET_VISUALS_ASPHALT_HEX,
];
const THROTTLED_ALPHA_CEIL = 0.25 + 1e-6;
const TRIS_PER_RING = 24;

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

function blendFloat(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const f = blendFloat(fg, alpha, bg);
  return [Math.round(f[0]), Math.round(f[1]), Math.round(f[2])];
}

interface PaintLayer {
  readonly color: number;
  readonly alpha: number;
}

function compositeDeltaLum(
  layers: readonly PaintLayer[],
  bgHex: number,
): { readonly floatDL: number; readonly eightBitDL: number; readonly floatLum: number; readonly eightBitLum: number } {
  const bg = unpackHex(bgHex);
  const bgLum = relLum(bg);
  let curF: Rgb = bg;
  let cur8: Rgb = bg;
  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i]!;
    const fg = unpackHex(layer.color);
    curF = blendFloat(fg, layer.alpha, curF);
    cur8 = blend8Bit(fg, layer.alpha, cur8);
  }
  const floatLum = relLum(curF);
  const eightBitLum = relLum(cur8);
  return {
    floatDL: Math.abs(floatLum - bgLum),
    eightBitDL: Math.abs(eightBitLum - bgLum),
    floatLum,
    eightBitLum,
  };
}

// ---------------------------------------------------------------------------
// Strict Recording Graphics Spy for drawTurretShowcaseModal
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly color: number;
  readonly alpha: number;
}

function createStrictRecorder() {
  let curColor = 0;
  let curAlpha = 1;
  let nonFiniteArgs = 0;
  let invalidStyleArgs = 0;
  let forbiddenCalls = 0;
  const tris: RecordedTri[] = [];

  const checkNums = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) nonFiniteArgs += 1;
    }
  };

  const g: GraphicsLike = {
    fillStyle(color: number, alpha = 1) {
      checkNums(color, alpha);
      if (!Number.isInteger(color) || color < 0 || color > 0xffffff || alpha < 0 || alpha > 1) {
        invalidStyleArgs += 1;
      }
      curColor = color >>> 0;
      curAlpha = alpha;
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      checkNums(lineWidth, color, alpha);
      forbiddenCalls += 1;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      checkNums(x, y, w, h);
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      checkNums(x0, y0, x1, y1, x2, y2);
      tris.push({ color: curColor, alpha: curAlpha });
    },
    beginPath() {
      forbiddenCalls += 1;
    },
    moveTo(x: number, y: number) {
      checkNums(x, y);
      forbiddenCalls += 1;
    },
    lineTo(x: number, y: number) {
      checkNums(x, y);
      forbiddenCalls += 1;
    },
    strokePath() {
      forbiddenCalls += 1;
    },
  };

  return {
    g,
    tris,
    getNonFiniteArgs: () => nonFiniteArgs,
    getInvalidStyleArgs: () => invalidStyleArgs,
    getForbiddenCalls: () => forbiddenCalls,
  };
}

function makeShowcaseState(overrides: Partial<TurretShowcaseRenderState> = {}): TurretShowcaseRenderState {
  return {
    open: true,
    mode: 'preview',
    turretDef: TURRET_BY_ID.cinderlob,
    aimAngle: -Math.PI * 0.5,
    recoilPx: 0,
    heatRatio: 0.35,
    muzzleFlashAlpha: 0,
    elapsedMs: 320,
    dummies: [],
    projectiles: [],
    burnZones: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    statBars: [],
    deliveryBadgeText: '延时迫击',
    ...overrides,
  };
}

/**
 * Extracts rendered ring layers (one PaintLayer per drawn 12-gon ring) by comparing
 * a modal draw with `state.rings` against an identical baseline draw with `rings: []`.
 */
function extractRenderedRingLayers(
  state: TurretShowcaseRenderState,
  opts: {
    readonly flashEnabled: boolean;
    readonly flashIntensity: number;
    readonly visualTimeMs: number;
    readonly showTurretSwitchers?: boolean;
    readonly reducedMotion?: boolean;
  },
): readonly PaintLayer[] {
  const baseRec = createStrictRecorder();
  const ringRec = createStrictRecorder();
  const baseState: TurretShowcaseRenderState = { ...state, rings: [] };
  drawTurretShowcaseModal(baseRec.g, baseState, opts);
  drawTurretShowcaseModal(ringRec.g, state, opts);

  expect(ringRec.getForbiddenCalls()).toBe(0);
  expect(ringRec.getNonFiniteArgs()).toBe(0);
  expect(ringRec.getInvalidStyleArgs()).toBe(0);

  const extraCount = ringRec.tris.length - baseRec.tris.length;
  expect(extraCount).toBeGreaterThanOrEqual(0);
  expect(extraCount % TRIS_PER_RING).toBe(0);
  if (extraCount === 0) return [];

  // Find the first index where the ring triangles are inserted into the draw stream
  let insertIdx = 0;
  while (
    insertIdx < baseRec.tris.length &&
    ringRec.tris[insertIdx]!.color === baseRec.tris[insertIdx]!.color &&
    ringRec.tris[insertIdx]!.alpha === baseRec.tris[insertIdx]!.alpha
  ) {
    insertIdx += 1;
  }

  const ringCount = extraCount / TRIS_PER_RING;
  const layers: PaintLayer[] = [];
  for (let r = 0; r < ringCount; r += 1) {
    const tri = ringRec.tris[insertIdx + r * TRIS_PER_RING]!;
    layers.push({ color: tri.color, alpha: tri.alpha });
  }
  return layers;
}

// ---------------------------------------------------------------------------
// Internal Test View Types for Cooldown / Clock Corruption Probing
// ---------------------------------------------------------------------------

interface ShowcaseDummyInternal {
  id: number;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  flashAlpha: number;
  hitBrightCooldownMs: number;
  alive: boolean;
}

interface ShowcaseInternals {
  muzzleFlashAlpha: number;
  muzzleBrightCooldownMs: number;
  hitBrightCooldownFloorMs: number;
  ringBrightCooldownMs: number;
  brightClockMs: number;
  brightOnsetTimesMs: Float64Array;
  hitBrightBurstThisStep: boolean;
  brightOnsetThisStep: boolean;
  dummies: ShowcaseDummyInternal[];
  canOpenShowcaseBrightOnset(): boolean;
  recordShowcaseBrightOnset(): void;
  fireShot(def: TurretDef, cues: ShowcaseAudioCue[]): void;
  applyHitToDummy(
    dummy: ShowcaseDummyInternal,
    rawDamage: number,
    armorShred: number,
    hitX: number,
    hitY: number,
    dirX: number,
    dirY: number,
    knockbackPx: number,
    isCrit: boolean,
    piercedCount: number,
    isBurn: boolean,
    cues: ShowcaseAudioCue[],
  ): void;
}

const CORRUPTED_COOLDOWNS = [
  Number.NaN,
  -50,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
  9999,
] as const;

// ---------------------------------------------------------------------------
// R131-1A [P1]: Stacked Throttled Blast Ring 1 / activeThrottledCount Normalization
// ---------------------------------------------------------------------------

describe('R131-1A [P1]: Armory Showcase stacked throttled blast ring luminance normalization', () => {
  it('keeps stacked throttled rings strictly |ΔL| <= 0.075 (< 0.09, float & 8-bit) over #16181f, #1e222b & #25282f during natural unmodified 60Hz auto-play across ALL 6 canonical turrets', () => {
    const scratch = createTurretShowcaseRenderScratch();
    const cues: ShowcaseAudioCue[] = [];
    const maxThrottledByTurret: Record<string, number> = {};

    for (const def of TURRETS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(def.id, 'preview');
      let maxThrottled = 0;
      let fullUnmodifiedStackedFrames = 0;

      for (let tick = 1; tick <= 625; tick += 1) {
        ctrl.stepInto(16, cues);
        const state = ctrl.fillRenderState(scratch);

        const throttledRings: ShowcaseRingView[] = [];
        let hasBrightRing = false;
        for (let i = 0; i < state.rings.length; i += 1) {
          const r = state.rings[i]!;
          if (r.alpha > THROTTLED_ALPHA_CEIL) {
            hasBrightRing = true;
          } else if (r.alpha > 0.01) {
            throttledRings.push(r);
          }
        }
        if (throttledRings.length > maxThrottled) {
          maxThrottled = throttledRings.length;
        }
        if (throttledRings.length === 0) continue;

        // When no bright ring is present, render the FULL unmodified state directly;
        // otherwise isolate the throttled subset so stacked throttled luminance is verified on EVERY frame.
        const renderTarget: TurretShowcaseRenderState = hasBrightRing
          ? { ...state, rings: throttledRings }
          : state;
        if (!hasBrightRing && throttledRings.length >= 2) {
          fullUnmodifiedStackedFrames += 1;
        }
        const layers100 = extractRenderedRingLayers(renderTarget, {
          flashEnabled: true,
          flashIntensity: 1,
          visualTimeMs: state.elapsedMs,
          showTurretSwitchers: false,
        });
        expect(layers100.length).toBeGreaterThanOrEqual(1);

        for (const bgHex of STACK_BACKGROUNDS) {
          const comp = compositeDeltaLum(layers100, bgHex);
          expect(
            comp.floatDL,
            `${def.id} tick=${tick} (throttled=${throttledRings.length}) float |ΔL| over 0x${bgHex.toString(16)} <= 0.075 (< 0.09)`,
          ).toBeLessThanOrEqual(0.075);
          expect(
            comp.eightBitDL,
            `${def.id} tick=${tick} (throttled=${throttledRings.length}) 8-bit |ΔL| over 0x${bgHex.toString(16)} <= 0.075 (< 0.09)`,
          ).toBeLessThanOrEqual(0.075);
        }

        // Also verify Flash-OFF & reducedMotion parity on multi-ring stacked frames
        if (throttledRings.length >= 2) {
          const layersOff = extractRenderedRingLayers(renderTarget, {
            flashEnabled: false,
            flashIntensity: 1,
            visualTimeMs: state.elapsedMs,
            showTurretSwitchers: false,
            reducedMotion: false,
          });
          const layersRm = extractRenderedRingLayers(renderTarget, {
            flashEnabled: true,
            flashIntensity: 1,
            visualTimeMs: state.elapsedMs,
            showTurretSwitchers: false,
            reducedMotion: true,
          });
          expect(layersRm).toEqual(layersOff);
          for (const bgHex of STACK_BACKGROUNDS) {
            const compOff = compositeDeltaLum(layersOff, bgHex);
            expect(compOff.floatDL).toBeLessThanOrEqual(0.070);
            expect(compOff.eightBitDL).toBeLessThanOrEqual(0.070);
          }
        }
      }

      maxThrottledByTurret[def.id] = maxThrottled;
      if (def.id === 'cinderlob' || def.id === 'ashlance') {
        expect(
          fullUnmodifiedStackedFrames,
          `${def.id} exercised unmodified full-state stacked throttled frames`,
        ).toBeGreaterThanOrEqual(1);
      }
    }

    // Non-vacuous proof that natural unmodified auto-play actually exercises stacked throttled rings
    expect(maxThrottledByTurret.cinderlob, 'cinderlob naturally stacks >= 4 throttled rings').toBeGreaterThanOrEqual(4);
    expect(maxThrottledByTurret.ashlance, 'ashlance naturally stacks >= 2 throttled rings').toBeGreaterThanOrEqual(2);
  });

  it('normalizes k = 2..14 overlapping throttled rings via 1 / activeThrottledCount (|ΔL| <= 0.070 < 0.09 float & 8-bit), stays IEEE-754 bit-identical for k = 1, and maintains 0 drops across 0%..100% Flash', () => {
    const canonicalRingColors = [0xfde047, 0x67b8e8, 0xf58458] as const;

    // 1. Single throttled ring (k = 1) is IEEE-754 bit-identical to unnormalized baseRa
    const singleState = makeShowcaseState({
      rings: [{ x: SHOWCASE_TURRET_X, y: 340, radius: 26, maxRadius: 48, alpha: 0.25, color: 0xfde047, lineWidth: 2.5 }],
    });
    const single100 = extractRenderedRingLayers(singleState, {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 200,
      showTurretSwitchers: false,
    });
    const singleOff = extractRenderedRingLayers(singleState, {
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 200,
      showTurretSwitchers: false,
    });
    const singleRm = extractRenderedRingLayers(singleState, {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 200,
      showTurretSwitchers: false,
      reducedMotion: true,
    });
    expect(single100).toHaveLength(1);
    expect(single100[0]!.alpha).toBe(0.25);
    expect(singleOff[0]!.alpha).toBe(0.25 * 0.55);
    expect(singleRm[0]!.alpha).toBe(0.25 * 0.55);

    // 2. Stacked k = 2..14 overlapping 0xfde047 @ 0.25 rings stay strictly |ΔL| <= 0.070 (< 0.09)
    // across #16181f, #1e222b, #25282f at Flash OFF, reducedMotion, 50%, and 100%, with all k rings drawn!
    const flashConfigs = [
      { label: 'flashOff', opts: { flashEnabled: false, flashIntensity: 1, visualTimeMs: 200, showTurretSwitchers: false, reducedMotion: false } },
      { label: 'reducedMotion', opts: { flashEnabled: true, flashIntensity: 1, visualTimeMs: 200, showTurretSwitchers: false, reducedMotion: true } },
      { label: 'flash50', opts: { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 200, showTurretSwitchers: false, reducedMotion: false } },
      { label: 'flash100', opts: { flashEnabled: true, flashIntensity: 1, visualTimeMs: 200, showTurretSwitchers: false, reducedMotion: false } },
    ] as const;

    for (let k = 2; k <= 14; k += 1) {
      const rings: ShowcaseRingView[] = Array.from({ length: k }, () => ({
        x: SHOWCASE_TURRET_X,
        y: 340,
        radius: 26,
        maxRadius: 48,
        alpha: 0.25,
        color: 0xfde047,
        lineWidth: 2.5,
      }));
      const state = makeShowcaseState({ rings });

      for (const { label, opts } of flashConfigs) {
        const layers = extractRenderedRingLayers(state, opts);
        expect(layers, `k=${k} (${label}) draws all ${k} normalized rings without vanishing`).toHaveLength(k);
        for (const bgHex of STACK_BACKGROUNDS) {
          const comp = compositeDeltaLum(layers, bgHex);
          expect(
            comp.floatDL,
            `k=${k} (${label}) float |ΔL| over 0x${bgHex.toString(16)} <= 0.070`,
          ).toBeLessThanOrEqual(0.070);
          expect(
            comp.eightBitDL,
            `k=${k} (${label}) 8-bit |ΔL| over 0x${bgHex.toString(16)} <= 0.070`,
          ).toBeLessThanOrEqual(0.070);
        }
      }
    }

    // 3. 101-step 0%..100% Flash monotonicity (0 float & 0 8-bit drops) for stacked k = 2, 6, 14
    const monotonicBgs = [0x0b0e14, DARK_LANE_BG_HEX, MID_LANE_BG_HEX, TURRET_VISUALS_ASPHALT_HEX] as const;
    for (const color of canonicalRingColors) {
      for (const k of [2, 6, 14] as const) {
        const rings: ShowcaseRingView[] = Array.from({ length: k }, () => ({
          x: SHOWCASE_TURRET_X,
          y: 340,
          radius: 26,
          maxRadius: 48,
          alpha: 0.25,
          color,
          lineWidth: 2.5,
        }));
        const state = makeShowcaseState({ rings });
        const prevF = monotonicBgs.map(() => -1);
        const prev8 = monotonicBgs.map(() => -1);
        let lum0 = -1;
        let lum50 = -1;
        let lum100 = -1;

        for (let pct = 0; pct <= 100; pct += 1) {
          const layers = extractRenderedRingLayers(state, {
            flashEnabled: pct > 0,
            flashIntensity: pct / 100,
            visualTimeMs: 200,
            showTurretSwitchers: false,
          });
          expect(layers).toHaveLength(k);

          for (let bi = 0; bi < monotonicBgs.length; bi += 1) {
            const bgHex = monotonicBgs[bi]!;
            const comp = compositeDeltaLum(layers, bgHex);
            if (bgHex === DARK_LANE_BG_HEX || bgHex === MID_LANE_BG_HEX || bgHex === TURRET_VISUALS_ASPHALT_HEX) {
              expect(comp.floatDL).toBeLessThanOrEqual(0.070);
              expect(comp.eightBitDL).toBeLessThanOrEqual(0.070);
            }
            if (pct > 0) {
              expect(
                comp.floatLum,
                `col=0x${color.toString(16)} k=${k} bg=0x${bgHex.toString(16)} @${pct - 1}%->${pct}% float monotonic`,
              ).toBeGreaterThanOrEqual(prevF[bi]! - 1e-12);
              expect(
                comp.eightBitLum,
                `col=0x${color.toString(16)} k=${k} bg=0x${bgHex.toString(16)} @${pct - 1}%->${pct}% 8-bit monotonic`,
              ).toBeGreaterThanOrEqual(prev8[bi]! - 1e-12);
            }
            prevF[bi] = comp.floatLum;
            prev8[bi] = comp.eightBitLum;
          }

          const darkComp = compositeDeltaLum(layers, DARK_LANE_BG_HEX);
          if (pct === 0) lum0 = darkComp.eightBitLum;
          if (pct === 50) lum50 = darkComp.eightBitLum;
          if (pct === 100) lum100 = darkComp.eightBitLum;
        }

        expect(lum0, `col=0x${color.toString(16)} k=${k}: 0% < 50%`).toBeLessThan(lum50);
        expect(lum50, `col=0x${color.toString(16)} k=${k}: 50% < 100%`).toBeLessThan(lum100);
      }
    }

    // 4. Edge-case isolation: unrenderable rings do NOT dilute valid rings; bright rings are NOT scaled;
    // near-threshold secondary throttled rings (alpha = 0.015) keep 0%..100% Flash strictly monotonic.
    const invalidMixedState = makeShowcaseState({
      rings: [
        { x: SHOWCASE_TURRET_X, y: 340, radius: 26, maxRadius: 48, alpha: 0.25, color: 0xfde047, lineWidth: 2.5 },
        { x: Number.NaN, y: 340, radius: 26, maxRadius: 48, alpha: 0.25, color: 0xfde047, lineWidth: 2.5 },
        { x: 10, y: 340, radius: 26, maxRadius: 48, alpha: 0.25, color: 0xfde047, lineWidth: 2.5 },
        { x: SHOWCASE_TURRET_X, y: 340, radius: 0, maxRadius: 48, alpha: 0.25, color: 0xfde047, lineWidth: 2.5 },
        { x: SHOWCASE_TURRET_X, y: 340, radius: 26, maxRadius: 48, alpha: 0.005, color: 0xfde047, lineWidth: 2.5 },
      ],
    });
    const invalidMixedLayers = extractRenderedRingLayers(invalidMixedState, {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 200,
      showTurretSwitchers: false,
    });
    expect(invalidMixedLayers).toHaveLength(1);
    expect(invalidMixedLayers[0]!.alpha).toBe(0.25);

    const brightAndThrottledState = makeShowcaseState({
      rings: [
        { x: SHOWCASE_TURRET_X, y: 340, radius: 26, maxRadius: 48, alpha: 0.9, color: 0xf58458, lineWidth: 3 },
        { x: SHOWCASE_TURRET_X, y: 340, radius: 22, maxRadius: 48, alpha: 0.25, color: 0xfde047, lineWidth: 2.5 },
        { x: SHOWCASE_TURRET_X, y: 340, radius: 18, maxRadius: 48, alpha: 0.25, color: 0xfde047, lineWidth: 2.5 },
      ],
    });
    const mixedLayers = extractRenderedRingLayers(brightAndThrottledState, {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 200,
      showTurretSwitchers: false,
    });
    expect(mixedLayers).toHaveLength(3);
    expect(mixedLayers[0]!.alpha).toBe(0.9);
    expect(mixedLayers[1]!.alpha).toBe(0.125);
    expect(mixedLayers[2]!.alpha).toBe(0.125);

    const nearThresholdState = makeShowcaseState({
      rings: [
        { x: SHOWCASE_TURRET_X, y: 340, radius: 26, maxRadius: 48, alpha: 0.25, color: 0xfde047, lineWidth: 2.5 },
        { x: SHOWCASE_TURRET_X, y: 340, radius: 26, maxRadius: 48, alpha: 0.015, color: 0xfde047, lineWidth: 2.5 },
      ],
    });
    let prevNearF = -1;
    let prevNear8 = -1;
    for (let pct = 0; pct <= 100; pct += 1) {
      const layers = extractRenderedRingLayers(nearThresholdState, {
        flashEnabled: pct > 0,
        flashIntensity: pct / 100,
        visualTimeMs: 200,
        showTurretSwitchers: false,
      });
      const comp = compositeDeltaLum(layers, DARK_LANE_BG_HEX);
      if (pct > 0) {
        expect(comp.floatLum, `near-threshold float monotonic @${pct}%`).toBeGreaterThanOrEqual(prevNearF - 1e-12);
        expect(comp.eightBitLum, `near-threshold 8-bit monotonic @${pct}%`).toBeGreaterThanOrEqual(prevNear8 - 1e-12);
      }
      prevNearF = comp.floatLum;
      prevNear8 = comp.eightBitLum;
    }
  });
});

// ---------------------------------------------------------------------------
// R131-1B [P1]: Fail-Closed Self-Heal for Muzzle, Hit Floor, Dummy & Bright Clock
// ---------------------------------------------------------------------------

describe('R131-1B [P1]: Fail-closed self-heal for muzzleBrightCooldownMs, hitBrightCooldownFloorMs, dummy.hitBrightCooldownMs, and brightClockMs/brightOnsetTimesMs', () => {
  it('self-heals corrupted muzzleBrightCooldownMs (NaN, -50, -Infinity, +Infinity, 9999): fails closed <= 0.25 on shot and recovers cleanly after 350ms', () => {
    const cues: ShowcaseAudioCue[] = [];

    for (const corrupted of CORRUPTED_COOLDOWNS) {
      // 0. Direct fireShot() pre-read guard (without decayControllerBrightCooldowns running first)
      const ctrlDirect = new TurretShowcaseController();
      ctrlDirect.open('ashrain', 'preview');
      const directInternals = ctrlDirect as unknown as ShowcaseInternals;
      directInternals.muzzleFlashAlpha = 0;
      directInternals.brightOnsetThisStep = false;
      directInternals.muzzleBrightCooldownMs = corrupted;
      cues.length = 0;
      directInternals.fireShot(TURRET_BY_ID.ashrain, cues);
      expect(
        directInternals.muzzleFlashAlpha,
        `direct fireShot with muzzleBrightCooldownMs=${String(corrupted)} fails closed <= 0.25`,
      ).toBeLessThanOrEqual(0.25);
      expect(
        directInternals.muzzleBrightCooldownMs,
        `direct fireShot heals muzzleBrightCooldownMs=${String(corrupted)} to ${SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS}ms`,
      ).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // 1. Corrupt immediately before the scheduled fire tick (tick 8 @ 128ms): must fail closed <= 0.25 & heal
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      for (let tick = 0; tick < 7; tick += 1) ctrl.stepInto(16, cues);
      internals.muzzleBrightCooldownMs = corrupted;

      ctrl.stepInto(16, cues);
      expect(cues.some((c) => c.kind === 'fire')).toBe(true);
      expect(
        ctrl.getRenderState().muzzleFlashAlpha,
        `muzzleBrightCooldownMs=${String(corrupted)} fails closed <= 0.25 on fire`,
      ).toBeLessThanOrEqual(0.25);
      expect(
        Number.isFinite(internals.muzzleBrightCooldownMs),
        `muzzleBrightCooldownMs=${String(corrupted)} heals to finite`,
      ).toBe(true);
      expect(internals.muzzleBrightCooldownMs).toBeGreaterThan(0);
      expect(internals.muzzleBrightCooldownMs).toBeLessThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // 2. Closed decay recovery from corrupted state: 300ms stays armed (> 0), 350ms reaches exact 0 (never wedged at NaN or > 350ms!)
      const ctrlDecay = new TurretShowcaseController();
      ctrlDecay.open('ashrain', 'preview');
      ctrlDecay.close();
      const decayInternals = ctrlDecay as unknown as ShowcaseInternals;
      decayInternals.muzzleBrightCooldownMs = corrupted;

      for (let i = 0; i < 6; i += 1) ctrlDecay.decayBrightCooldowns(50);
      expect(
        Number.isFinite(decayInternals.muzzleBrightCooldownMs),
        `closed decay heals muzzleBrightCooldownMs=${String(corrupted)}`,
      ).toBe(true);
      expect(
        decayInternals.muzzleBrightCooldownMs,
        `muzzleBrightCooldownMs=${String(corrupted)} stays armed at 300ms`,
      ).toBeGreaterThan(0);
      expect(decayInternals.muzzleBrightCooldownMs).toBeLessThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // Additional 50ms reaches 350ms total -> cleanly recovers to 0
      ctrlDecay.decayBrightCooldowns(50);
      expect(
        decayInternals.muzzleBrightCooldownMs,
        `muzzleBrightCooldownMs=${String(corrupted)} recovers to 0 at 350ms`,
      ).toBe(0);

      // Reopen and verify full-bright muzzle flash (1.0) is restored
      ctrlDecay.open('ashrain', 'preview');
      let peakMuzzle = 0;
      for (let tick = 0; tick < 12; tick += 1) {
        ctrlDecay.stepInto(16, cues);
        if (cues.some((c) => c.kind === 'fire')) {
          peakMuzzle = ctrlDecay.getRenderState().muzzleFlashAlpha;
          break;
        }
      }
      expect(peakMuzzle, `muzzleBrightCooldownMs=${String(corrupted)} restores full-bright shot after recovery`).toBe(1);
    }
  });

  it('self-heals corrupted hitBrightCooldownFloorMs (NaN, -50, -Infinity, +Infinity, 9999): fails closed <= 0.22 in applyHitToDummy and recovers cleanly after 350ms', () => {
    const cues: ShowcaseAudioCue[] = [];

    for (const corrupted of CORRUPTED_COOLDOWNS) {
      // 1. Direct applyHitToDummy with corrupted floor & healthy dummy
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      const dummy = internals.dummies[0]!;
      internals.muzzleFlashAlpha = 0;
      internals.hitBrightBurstThisStep = false;
      internals.brightOnsetThisStep = false;
      dummy.hitBrightCooldownMs = 0;
      dummy.flashAlpha = 0;
      internals.hitBrightCooldownFloorMs = corrupted;

      internals.applyHitToDummy(dummy, 10, 0, dummy.x, dummy.y, 0, -1, 0, false, 0, false, cues);
      expect(
        dummy.flashAlpha,
        `hitBrightCooldownFloorMs=${String(corrupted)} fails closed <= 0.22 in applyHitToDummy`,
      ).toBeLessThanOrEqual(0.22);
      expect(
        internals.hitBrightCooldownFloorMs,
        `hitBrightCooldownFloorMs=${String(corrupted)} heals to ${SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS}ms`,
      ).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // 2. Closed decay from corrupted hitBrightCooldownFloorMs: armed at 300ms, recovered to 0 at 350ms
      const ctrlDecay = new TurretShowcaseController();
      ctrlDecay.open('ashrain', 'preview');
      ctrlDecay.close();
      const decayInternals = ctrlDecay as unknown as ShowcaseInternals;
      decayInternals.hitBrightCooldownFloorMs = corrupted;

      for (let i = 0; i < 6; i += 1) ctrlDecay.decayBrightCooldowns(50);
      expect(Number.isFinite(decayInternals.hitBrightCooldownFloorMs)).toBe(true);
      expect(decayInternals.hitBrightCooldownFloorMs).toBeGreaterThan(0);
      expect(decayInternals.hitBrightCooldownFloorMs).toBeLessThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      ctrlDecay.decayBrightCooldowns(50);
      expect(decayInternals.hitBrightCooldownFloorMs).toBe(0);

      // Reopen & verify bright hit flash (1.0) is restored
      ctrlDecay.open('ashrain', 'preview');
      const recoveredDummy = decayInternals.dummies[0]!;
      decayInternals.applyHitToDummy(
        recoveredDummy, 10, 0, recoveredDummy.x, recoveredDummy.y, 0, -1, 0, false, 0, false, cues,
      );
      expect(recoveredDummy.flashAlpha).toBe(1);
    }
  });

  it('self-heals corrupted dummy.hitBrightCooldownMs (NaN, -50, -Infinity, +Infinity, 9999) in applyHitToDummy, stepDummies, and close()/open() propagation', () => {
    const cues: ShowcaseAudioCue[] = [];

    for (const corrupted of CORRUPTED_COOLDOWNS) {
      // 1. Direct applyHitToDummy fail-closed & self-heal to 350ms
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      const dummy = internals.dummies[0]!;
      internals.muzzleFlashAlpha = 0;
      internals.hitBrightCooldownFloorMs = 0;
      internals.hitBrightBurstThisStep = false;
      internals.brightOnsetThisStep = false;
      dummy.flashAlpha = 0;
      dummy.hitBrightCooldownMs = corrupted;

      internals.applyHitToDummy(dummy, 10, 0, dummy.x, dummy.y, 0, -1, 0, false, 0, false, cues);
      expect(
        dummy.flashAlpha,
        `dummy.hitBrightCooldownMs=${String(corrupted)} fails closed <= 0.22 in applyHitToDummy`,
      ).toBeLessThanOrEqual(0.22);
      expect(
        dummy.hitBrightCooldownMs,
        `dummy.hitBrightCooldownMs=${String(corrupted)} heals to ${SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS}ms`,
      ).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // 2. stepDummies self-heal on open simulation tick (never wedged at NaN or > 350ms)
      const ctrlStep = new TurretShowcaseController();
      ctrlStep.open('cinderlob', 'preview');
      const stepInternals = ctrlStep as unknown as ShowcaseInternals;
      const stepDummy = stepInternals.dummies[0]!;
      stepDummy.hitBrightCooldownMs = corrupted;

      ctrlStep.stepInto(16, cues);
      expect(
        Number.isFinite(stepDummy.hitBrightCooldownMs),
        `stepDummies heals dummy.hitBrightCooldownMs=${String(corrupted)} to finite`,
      ).toBe(true);
      expect(stepDummy.hitBrightCooldownMs).toBeGreaterThan(0);
      expect(stepDummy.hitBrightCooldownMs).toBeLessThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // Step 334ms more (remaining ticks before cinderlob mortar detonates at 620ms) -> cleanly decays to 0
      for (let i = 0; i < 7; i += 1) ctrlStep.stepInto(50, cues);
      expect(stepDummy.hitBrightCooldownMs).toBe(0);

      // 3. close()/open() propagation sanitizes corrupted dummy cooldown into hitBrightCooldownFloorMs
      const ctrlReopen = new TurretShowcaseController();
      ctrlReopen.open('ashrain', 'preview');
      const reopenInternals = ctrlReopen as unknown as ShowcaseInternals;
      reopenInternals.hitBrightCooldownFloorMs = 0;
      reopenInternals.dummies[0]!.hitBrightCooldownMs = corrupted;
      ctrlReopen.close();
      expect(
        reopenInternals.hitBrightCooldownFloorMs,
        `close() fails closed on corrupted dummy.hitBrightCooldownMs=${String(corrupted)}`,
      ).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      for (let i = 0; i < 7; i += 1) ctrlReopen.decayBrightCooldowns(50);
      expect(reopenInternals.hitBrightCooldownFloorMs).toBe(0);
    }
  });

  it('self-heals corrupted brightClockMs and brightOnsetTimesMs entries by failing closed and cleanly recovering after 1100ms', () => {
    const CORRUPTED_CLOCKS = [
      Number.NaN,
      -50,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      1e20,
    ] as const;

    for (const corruptedClock of CORRUPTED_CLOCKS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      internals.brightClockMs = corruptedClock;

      expect(
        internals.canOpenShowcaseBrightOnset(),
        `brightClockMs=${String(corruptedClock)} fails closed (false)`,
      ).toBe(false);
      expect(Number.isFinite(internals.brightClockMs)).toBe(true);
      expect(internals.brightClockMs).toBeGreaterThanOrEqual(0);

      // Close and advance 1150ms (> 1100ms span) -> cleanly recovers to true
      ctrl.close();
      for (let i = 0; i < 23; i += 1) ctrl.decayBrightCooldowns(50);
      expect(
        internals.canOpenShowcaseBrightOnset(),
        `brightClockMs=${String(corruptedClock)} recovers cleanly after 1150ms`,
      ).toBe(true);
    }

    const CORRUPTED_ONSETS = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      999_999,
      -999_999,
    ] as const;

    for (const corruptedOnset of CORRUPTED_ONSETS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      internals.brightClockMs = 500;
      internals.brightOnsetTimesMs.fill(corruptedOnset);

      expect(
        internals.canOpenShowcaseBrightOnset(),
        `brightOnsetTimesMs=${String(corruptedOnset)} fails closed (false)`,
      ).toBe(false);
      for (let i = 0; i < internals.brightOnsetTimesMs.length; i += 1) {
        expect(Number.isFinite(internals.brightOnsetTimesMs[i])).toBe(true);
        expect(internals.brightOnsetTimesMs[i]).toBeLessThanOrEqual(internals.brightClockMs);
      }

      // Close and advance 1150ms (> 1100ms span) -> cleanly recovers to true
      ctrl.close();
      for (let i = 0; i < 23; i += 1) ctrl.decayBrightCooldowns(50);
      expect(
        internals.canOpenShowcaseBrightOnset(),
        `brightOnsetTimesMs=${String(corruptedOnset)} recovers cleanly after 1150ms`,
      ).toBe(true);

      // Also verify recordShowcaseBrightOnset() leaves all slots finite when invoked on corrupted state
      internals.brightOnsetTimesMs.fill(corruptedOnset);
      internals.recordShowcaseBrightOnset();
      for (let i = 0; i < internals.brightOnsetTimesMs.length; i += 1) {
        expect(Number.isFinite(internals.brightOnsetTimesMs[i])).toBe(true);
      }
    }

    // Open-loop 60 x 50ms = 3000ms recovery test when ALL three cooldowns start poisoned with NaN
    const ctrlAllNan = new TurretShowcaseController();
    ctrlAllNan.open('ashrain', 'preview');
    const allNan = ctrlAllNan as unknown as ShowcaseInternals;
    const cues: ShowcaseAudioCue[] = [];
    allNan.muzzleBrightCooldownMs = Number.NaN;
    allNan.hitBrightCooldownFloorMs = Number.NaN;
    for (let i = 0; i < allNan.dummies.length; i += 1) {
      allNan.dummies[i]!.hitBrightCooldownMs = Number.NaN;
    }
    let sawBrightMuzzleAfterHeal = false;
    let sawBrightHitAfterHeal = false;
    for (let tick = 1; tick <= 60; tick += 1) {
      ctrlAllNan.stepInto(50, cues);
      const st = ctrlAllNan.getRenderState();
      if (st.muzzleFlashAlpha >= 0.99) sawBrightMuzzleAfterHeal = true;
      if (st.dummies.some((d) => d.flashAlpha >= 0.99)) sawBrightHitAfterHeal = true;
      expect(Number.isFinite(allNan.muzzleBrightCooldownMs)).toBe(true);
      expect(Number.isFinite(allNan.hitBrightCooldownFloorMs)).toBe(true);
      for (let i = 0; i < allNan.dummies.length; i += 1) {
        expect(Number.isFinite(allNan.dummies[i]!.hitBrightCooldownMs)).toBe(true);
      }
    }
    expect(sawBrightMuzzleAfterHeal, 'ashrain recovers full-bright muzzle within 3000ms after NaN poison').toBe(true);
    expect(sawBrightHitAfterHeal, 'ashrain recovers full-bright dummy hit within 3000ms after NaN poison').toBe(true);
  });
});
