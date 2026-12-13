import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID, TURRETS } from '../src/data/turrets.ts';
import {
  ARMORY_SHOWCASE_COLORS,
  drawArmoryLockedTurretPreviewBadge,
  drawArmoryOwnedBonusBadge,
  drawArmoryPreviewButton,
  drawArmoryUnlockPulse,
  drawSettlementMilestoneExtras,
  drawTurretShowcaseModal,
  type Rect,
  type SettlementMilestoneExtrasInput,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  ONBOARDING_PULSE_STEADY_ALPHA,
  OnboardingFlowController,
  type OnboardingViewState,
} from '../src/game/onboardingFlow.ts';
import {
  ONBOARDING_ROAD_HINT_RECT,
  ONBOARDING_TOUCH_COLORS,
  TOUCH_TETHER_DIAMOND_RADIUS,
  drawOnboardingCue,
  drawTouchAimTether,
  drawTouchCoolPad,
} from '../src/game/onboardingTouchRenderer.ts';
import {
  SHOWCASE_TURRET_X,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import { TURRET_VISUALS_ASPHALT_HEX, type GraphicsLike } from '../src/render/turretVisuals.ts';
import { WORLD_HEIGHT, WORLD_WIDTH } from '../src/sim/constants.ts';

// ---------------------------------------------------------------------------
// Color & Luminance Audit Helpers (Float + 8-Bit Compositing)
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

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

function blendFloat(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const fg = unpackHex(fgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const f = blendFloat(fgHex, alpha, bg);
  return [Math.round(f[0]), Math.round(f[1]), Math.round(f[2])];
}

function wcagContrastFromLum(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------------------
// Recording Spies (WebGL & Canvas2D)
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

function createStrictRecorder() {
  let curColor = 0;
  let curAlpha = 1;
  let order = 0;
  let nonFiniteArgs = 0;
  let negZeroArgs = 0;
  let invalidStyleArgs = 0;
  let forbiddenCalls = 0;
  let totalCalls = 0;

  const rects: RecordedRect[] = [];
  const tris: RecordedTri[] = [];

  const checkNums = (...vals: number[]): void => {
    for (const v of vals) {
      if (!Number.isFinite(v)) nonFiniteArgs += 1;
      if (Object.is(v, -0)) negZeroArgs += 1;
    }
  };

  const g: GraphicsLike = {
    fillStyle(color: number, alpha = 1) {
      totalCalls += 1;
      checkNums(color, alpha);
      if (!Number.isInteger(color) || color < 0 || color > 0xffffff || alpha < 0 || alpha > 1) {
        invalidStyleArgs += 1;
      }
      curColor = color >>> 0;
      curAlpha = alpha;
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      totalCalls += 1;
      checkNums(lineWidth, color, alpha);
      forbiddenCalls += 1;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      totalCalls += 1;
      checkNums(x, y, w, h);
      rects.push({ order: order++, x, y, w, h, color: curColor, alpha: curAlpha });
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      totalCalls += 1;
      checkNums(x0, y0, x1, y1, x2, y2);
      tris.push({ order: order++, x0, y0, x1, y1, x2, y2, color: curColor, alpha: curAlpha });
    },
    beginPath() {
      totalCalls += 1;
      forbiddenCalls += 1;
    },
    moveTo(x: number, y: number) {
      totalCalls += 1;
      checkNums(x, y);
      forbiddenCalls += 1;
    },
    lineTo(x: number, y: number) {
      totalCalls += 1;
      checkNums(x, y);
      forbiddenCalls += 1;
    },
    strokePath() {
      totalCalls += 1;
      forbiddenCalls += 1;
    },
  };

  return {
    g,
    rects,
    tris,
    getNonFiniteArgs: () => nonFiniteArgs,
    getNegZeroArgs: () => negZeroArgs,
    getInvalidStyleArgs: () => invalidStyleArgs,
    getForbiddenCalls: () => forbiddenCalls,
    getTotalCalls: () => totalCalls,
  };
}

function createCanvas2DRecorder() {
  let curColor = 0;
  let curAlpha = 1;
  let order = 0;
  let nonFiniteArgs = 0;
  let negZeroArgs = 0;
  let invalidStyleArgs = 0;
  let strokePathCalls = 0;
  let pathCalls = 0;

  const rects: RecordedRect[] = [];

  const checkNums = (...vals: number[]): void => {
    for (const v of vals) {
      if (!Number.isFinite(v)) nonFiniteArgs += 1;
      if (Object.is(v, -0)) negZeroArgs += 1;
    }
  };

  // Deliberately omits fillTriangle to mirror Canvas2D surfaces where fillTriangle is absent.
  const surface = {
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
      pathCalls += 1;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      checkNums(x, y, w, h);
      rects.push({ order: order++, x, y, w, h, color: curColor, alpha: curAlpha });
    },
    beginPath() {
      pathCalls += 1;
    },
    moveTo(x: number, y: number) {
      checkNums(x, y);
      pathCalls += 1;
    },
    lineTo(x: number, y: number) {
      checkNums(x, y);
      pathCalls += 1;
    },
    strokePath() {
      strokePathCalls += 1;
    },
  };

  return {
    g: surface as unknown as GraphicsLike,
    rects,
    getNonFiniteArgs: () => nonFiniteArgs,
    getNegZeroArgs: () => negZeroArgs,
    getInvalidStyleArgs: () => invalidStyleArgs,
    getStrokePathCalls: () => strokePathCalls,
    getPathCalls: () => pathCalls,
  };
}

function makeShowcaseState(overrides: Partial<TurretShowcaseRenderState> = {}): TurretShowcaseRenderState {
  return {
    open: true,
    mode: 'preview',
    turretDef: TURRET_BY_ID.ashrain,
    aimAngle: -Math.PI * 0.5,
    recoilPx: 0,
    heatRatio: 0.4,
    muzzleFlashAlpha: 0,
    elapsedMs: 300,
    dummies: [
      {
        id: 1,
        x: SHOWCASE_TURRET_X,
        y: 320,
        radius: 16,
        hpRatio: 0.7,
        shieldRatio: 0,
        flashAlpha: 0,
        alive: true,
        armored: false,
      },
    ],
    projectiles: [],
    burnZones: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    statBars: [],
    deliveryBadgeText: '高速弹幕',
    ...overrides,
  };
}

function diffAddedTris(
  baseline: readonly RecordedTri[],
  target: readonly RecordedTri[],
): RecordedTri[] {
  const baseKeys = new Set(
    baseline.map(
      (t) =>
        `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.x2.toFixed(2)},${t.y2.toFixed(2)},${t.color},${t.alpha.toFixed(5)}`,
    ),
  );
  const added: RecordedTri[] = [];
  for (const t of target) {
    const key = `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.x2.toFixed(2)},${t.y2.toFixed(2)},${t.color},${t.alpha.toFixed(5)}`;
    if (!baseKeys.has(key)) added.push(t);
  }
  return added;
}

// ---------------------------------------------------------------------------
// R124-2 [P1] + R124-4 [P1] + R120-2 [P1]: armoryShowcaseRenderer.ts
// ---------------------------------------------------------------------------

describe('R124-2 / R124-4 / R120-2: armoryShowcaseRenderer.ts audit regressions', () => {
  it('[R124-2] drawShowcaseDummies rim hit-flash: 101-step 0%..100% has 0 float drops & 0 8-bit drops over asphalt & dummy hulls while preserving R25-3 ΔL < 0.10 and 0% < 50% < 100%', () => {
    const surfaces: ReadonlyArray<readonly [string, Rgb]> = [
      ['#25282f asphalt', unpackHex(TURRET_VISUALS_ASPHALT_HEX)],
      ['#0b0e14 outline', unpackHex(0x0b0e14)],
      ['#68748a unarmored hull', unpackHex(0x68748a)],
      ['#728196 armored hull', unpackHex(0x728196)],
      ['#94a3b8 inner plate', unpackHex(0x94a3b8)],
    ];

    const baseState = makeShowcaseState();
    const hitAlphas = [0.02, 0.04, 0.06, 0.08, 0.1, 0.15, 0.22, 0.25, 0.4, 0.55, 0.75, 0.9, 1.0] as const;

    for (const hitAlpha of hitAlphas) {
      const hitState = makeShowcaseState({
        dummies: [{ ...baseState.dummies[0]!, flashAlpha: hitAlpha }],
      });

      const prevF = surfaces.map(() => -1);
      const prev8 = surfaces.map(() => -1);
      let lum0Asphalt = -1;
      let lum50Asphalt = -1;
      let lum100Asphalt = -1;

      for (let pct = 0; pct <= 100; pct += 1) {
        const eff = pct / 100;
        const baseRec = createStrictRecorder();
        const hitRec = createStrictRecorder();
        drawTurretShowcaseModal(baseRec.g, baseState, {
          flashEnabled: pct > 0,
          flashIntensity: eff,
          visualTimeMs: 200,
          showTurretSwitchers: false,
        });
        drawTurretShowcaseModal(hitRec.g, hitState, {
          flashEnabled: pct > 0,
          flashIntensity: eff,
          visualTimeMs: 200,
          showTurretSwitchers: false,
        });
        expect(hitRec.getForbiddenCalls()).toBe(0);
        expect(hitRec.getNonFiniteArgs()).toBe(0);
        expect(hitRec.getInvalidStyleArgs()).toBe(0);

        const delta = diffAddedTris(baseRec.tris, hitRec.tris);
        // Isolate rim ring tris (exclude the optional 0xfffbeb center hit-flash disk)
        const rimTris = delta.filter((t) => t.color !== 0xfffbeb);
        expect(rimTris.length, `hitAlpha=${hitAlpha} pct=${pct}% rim tris`).toBeGreaterThan(0);
        const rim = rimTris[0]!;

        for (let si = 0; si < surfaces.length; si += 1) {
          const [sName, bg] = surfaces[si]!;
          const lF = relLum(blendFloat(rim.color, rim.alpha, bg));
          const l8 = relLum(blend8Bit(rim.color, rim.alpha, bg));
          if (pct > 0) {
            expect(
              lF,
              `dummy rim float monotonic hitAlpha=${hitAlpha} over ${sName} @${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(prevF[si]! - 1e-12);
            expect(
              l8,
              `dummy rim 8-bit monotonic hitAlpha=${hitAlpha} over ${sName} @${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(prev8[si]! - 1e-12);
          }
          prevF[si] = lF;
          prev8[si] = l8;
        }

        const asphL8 = relLum(blend8Bit(rim.color, rim.alpha, surfaces[0]![1]));
        if (hitAlpha <= 0.25) {
          const asphBase = relLum(surfaces[0]![1]);
          expect(asphL8 - asphBase, `R25-3 ΔL < 0.10 at hitAlpha=${hitAlpha} pct=${pct}%`).toBeLessThan(0.1);
        }
        if (pct === 0) lum0Asphalt = asphL8;
        if (pct === 50) lum50Asphalt = asphL8;
        if (pct === 100) lum100Asphalt = asphL8;
      }

      expect(lum0Asphalt, `hitAlpha=${hitAlpha}: 0% < 50%`).toBeLessThan(lum50Asphalt);
      expect(lum50Asphalt, `hitAlpha=${hitAlpha}: 50% < 100%`).toBeLessThan(lum100Asphalt);
    }
  });

  it('[R124-2] drawShowcaseTurretAndMuzzle outer muzzle flash: 101-step 0%..100% has 0 float drops & 0 8-bit drops across muzzleFlashAlpha [0.10..1.00] over #25282f & lane surfaces while preserving R25-3', () => {
    const surfaces: ReadonlyArray<readonly [string, Rgb]> = [
      ['#25282f asphalt', unpackHex(TURRET_VISUALS_ASPHALT_HEX)],
      ['#1a1e26 shoulder', unpackHex(0x1a1e26)],
      ['#4b5563 centerline', unpackHex(0x4b5563)],
      ['#0d1015 dark backing', unpackHex(0x0d1015)],
      ['#68748a unarmored hull', unpackHex(0x68748a)],
      ['#728196 armored hull', unpackHex(0x728196)],
    ];

    const baseState = makeShowcaseState({ dummies: [], muzzleFlashAlpha: 0 });
    const muzzleAlphas = [0.03, 0.034, 0.06, 0.1, 0.15, 0.22, 0.25, 0.4, 0.5, 0.59, 0.85, 1.0] as const;

    for (const muzzleA of muzzleAlphas) {
      const muzzleState = makeShowcaseState({ dummies: [], muzzleFlashAlpha: muzzleA });

      const prevF = surfaces.map(() => -1);
      const prev8 = surfaces.map(() => -1);
      const prevCompF = surfaces.map(() => -1);
      const prevComp8 = surfaces.map(() => -1);
      let lum0Asphalt = -1;
      let lum50Asphalt = -1;
      let lum100Asphalt = -1;

      for (let pct = 0; pct <= 100; pct += 1) {
        const eff = pct / 100;
        const baseRec = createStrictRecorder();
        const muzzleRec = createStrictRecorder();
        drawTurretShowcaseModal(baseRec.g, baseState, {
          flashEnabled: pct > 0,
          flashIntensity: eff,
          visualTimeMs: 200,
          showTurretSwitchers: false,
        });
        drawTurretShowcaseModal(muzzleRec.g, muzzleState, {
          flashEnabled: pct > 0,
          flashIntensity: eff,
          visualTimeMs: 200,
          showTurretSwitchers: false,
        });
        expect(muzzleRec.getForbiddenCalls()).toBe(0);
        expect(muzzleRec.getNonFiniteArgs()).toBe(0);
        expect(muzzleRec.getInvalidStyleArgs()).toBe(0);

        const delta = diffAddedTris(baseRec.tris, muzzleRec.tris);
        expect(delta.length, `muzzleA=${muzzleA} pct=${pct}% muzzle tris`).toBeGreaterThanOrEqual(1);
        // First added muzzle triangle is always the outer plume; optional second is the inner core
        const outer = delta[0]!;
        const core = delta.length >= 2 ? delta[1]! : null;

        for (let si = 0; si < surfaces.length; si += 1) {
          const [sName, bg] = surfaces[si]!;
          const outF = blendFloat(outer.color, outer.alpha, bg);
          const out8 = blend8Bit(outer.color, outer.alpha, bg);
          const lF = relLum(outF);
          const l8 = relLum(out8);
          const compF = core ? blendFloat(core.color, core.alpha, outF) : outF;
          const comp8 = core ? blend8Bit(core.color, core.alpha, out8) : out8;
          const lCompF = relLum(compF);
          const lComp8 = relLum(comp8);
          if (pct > 0) {
            expect(
              lF,
              `muzzle outer float monotonic muzzleA=${muzzleA} over ${sName} @${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(prevF[si]! - 1e-12);
            expect(
              l8,
              `muzzle outer 8-bit monotonic muzzleA=${muzzleA} over ${sName} @${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(prev8[si]! - 1e-12);
            expect(
              lCompF,
              `muzzle core-over-outer float monotonic muzzleA=${muzzleA} over ${sName} @${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(prevCompF[si]! - 1e-12);
            expect(
              lComp8,
              `muzzle core-over-outer 8-bit monotonic muzzleA=${muzzleA} over ${sName} @${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(prevComp8[si]! - 1e-12);
          }
          prevF[si] = lF;
          prev8[si] = l8;
          prevCompF[si] = lCompF;
          prevComp8[si] = lComp8;
        }

        const asphL8 = relLum(blend8Bit(outer.color, outer.alpha, surfaces[0]![1]));
        if (muzzleA <= 0.25) {
          expect(asphL8 - relLum(surfaces[0]![1]), `R25-3 ΔL < 0.08 at muzzleA=${muzzleA} pct=${pct}%`).toBeLessThan(0.08);
        }
        if (pct === 0) lum0Asphalt = asphL8;
        if (pct === 50) lum50Asphalt = asphL8;
        if (pct === 100) lum100Asphalt = asphL8;
      }

      expect(lum0Asphalt, `muzzleA=${muzzleA}: 0% < 50%`).toBeLessThan(lum50Asphalt);
      expect(lum50Asphalt, `muzzleA=${muzzleA}: 50% < 100%`).toBeLessThan(lum100Asphalt);
    }
  });

  it('[R124-4] armoryShowcaseRenderer effectiveFlash rejects non-boolean flashEnabled & finite intensity > 1e6 (1e308 -> 0) while preserving NaN/+Infinity/2 -> 100% lock & visualTimeMs 1e308 phase safety', () => {
    const renderPreviewBtn = (enabled: boolean, intensity: number) => {
      const rec = createStrictRecorder();
      drawArmoryPreviewButton(rec.g, enabled, intensity);
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);
      expect(rec.getForbiddenCalls()).toBe(0);
      return rec.rects;
    };

    const btnOff = renderPreviewBtn(false, 1);
    const btnFull = renderPreviewBtn(true, 1);
    expect(btnOff).not.toEqual(btnFull);

    // Non-boolean truthy flashEnabled values must fail closed to 0 (identical to flashEnabled=false)
    for (const badEnabled of ['false', 'true', 1, {}, []] as const) {
      expect(
        renderPreviewBtn(badEnabled as unknown as boolean, 1),
        `drawArmoryPreviewButton rejects truthy ${String(badEnabled)}`,
      ).toEqual(btnOff);
    }

    // Extreme finite intensities > 1e6 fail closed to 0
    for (const hugeIntensity of [1e6 + 1, 1e9, 1e308, Number.MAX_VALUE] as const) {
      expect(
        renderPreviewBtn(true, hugeIntensity),
        `drawArmoryPreviewButton fails closed on intensity=${hugeIntensity}`,
      ).toEqual(btnOff);
    }

    // Existing locks strictly preserved: NaN, +Infinity, 2 -> 100%; -Infinity, -0.5 -> 0%
    expect(renderPreviewBtn(true, Number.NaN)).toEqual(btnFull);
    expect(renderPreviewBtn(true, Number.POSITIVE_INFINITY)).toEqual(btnFull);
    expect(renderPreviewBtn(true, 2)).toEqual(btnFull);
    expect(renderPreviewBtn(true, Number.NEGATIVE_INFINITY)).toEqual(btnOff);
    expect(renderPreviewBtn(true, -0.5)).toEqual(btnOff);

    // Same fail-closed & visualTimeMs=1e308 safety on drawSettlementMilestoneExtras
    const baseMilestone: SettlementMilestoneExtrasInput = {
      hasNewBest: false,
      hasAffordableUnlock: true,
      unlockProgressRatio: 1,
      showMilestoneBar: true,
      flashEnabled: false,
      flashIntensity: 1,
      visualTimeMs: 0,
    };
    const renderMilestone = (patch: Partial<SettlementMilestoneExtrasInput>) => {
      const rec = createStrictRecorder();
      drawSettlementMilestoneExtras(rec.g, { ...baseMilestone, ...patch });
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);
      return rec.rects;
    };
    const msOff = renderMilestone({ flashEnabled: false, flashIntensity: 1 });
    expect(renderMilestone({ flashEnabled: 'true' as unknown as boolean, flashIntensity: 1 })).toEqual(msOff);
    expect(renderMilestone({ flashEnabled: true, flashIntensity: 1e308 })).toEqual(msOff);
    expect(renderMilestone({ flashEnabled: true, flashIntensity: 1, visualTimeMs: 1e308 })).toEqual(
      renderMilestone({ flashEnabled: true, flashIntensity: 1, visualTimeMs: 0 }),
    );
    expect(renderMilestone({ flashEnabled: true, flashIntensity: 1, visualTimeMs: Number.MAX_VALUE })).toEqual(
      renderMilestone({ flashEnabled: true, flashIntensity: 1, visualTimeMs: 0 }),
    );

    // R2 P2-1: drawSettlementMilestoneExtras affordable border at pulse01=0 (reducedMotion=true) has 0 8-bit drops over #25282f & #161922
    const msBgs: ReadonlyArray<readonly [string, Rgb]> = [
      ['#25282f', unpackHex(TURRET_VISUALS_ASPHALT_HEX)],
      ['#161922', unpackHex(0x161922)],
    ];
    const prevMs8 = msBgs.map(() => -1);
    for (let pct = 0; pct <= 100; pct += 1) {
      const rects = renderMilestone({
        flashEnabled: pct > 0,
        flashIntensity: pct / 100,
        reducedMotion: true,
      });
      const borderRect = rects[rects.length - 1]!;
      for (let bi = 0; bi < msBgs.length; bi += 1) {
        const l8 = relLum(blend8Bit(borderRect.color, borderRect.alpha, msBgs[bi]![1]));
        if (pct > 0) {
          expect(l8, `milestone border 8-bit monotonic over ${msBgs[bi]![0]} @${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(
            prevMs8[bi]! - 1e-12,
          );
        }
        prevMs8[bi] = l8;
      }
    }

    // R2 P2-2: drawTurretShowcaseModal sanitizes state.elapsedMs = 1e308 to match elapsedMs = 0 (phase-safe)
    const recEl0 = createStrictRecorder();
    const recElHuge = createStrictRecorder();
    drawTurretShowcaseModal(recEl0.g, makeShowcaseState({ elapsedMs: 0 }), {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 0,
      showTurretSwitchers: false,
    });
    drawTurretShowcaseModal(recElHuge.g, makeShowcaseState({ elapsedMs: 1e308 }), {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 0,
      showTurretSwitchers: false,
    });
    expect(recElHuge.tris).toEqual(recEl0.tris);
    expect(recElHuge.rects).toEqual(recEl0.rects);

    // Same fail-closed on drawTurretShowcaseModal (unlock mode corners + dummy hit flash + visualTimeMs 1e308)
    const modalState = makeShowcaseState({
      mode: 'unlock',
      muzzleFlashAlpha: 0.9,
      dummies: [{ ...makeShowcaseState().dummies[0]!, flashAlpha: 0.9 }],
    });
    const renderModal = (flashEnabled: boolean, flashIntensity: number, visualTimeMs: number) => {
      const rec = createStrictRecorder();
      drawTurretShowcaseModal(rec.g, modalState, { flashEnabled, flashIntensity, visualTimeMs });
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);
      return { rects: rec.rects, tris: rec.tris };
    };
    const modalOff = renderModal(false, 1, 180);
    expect(renderModal('true' as unknown as boolean, 1, 180)).toEqual(modalOff);
    expect(renderModal(true, 1e308, 180)).toEqual(modalOff);
    expect(renderModal(true, 1, 1e308)).toEqual(renderModal(true, 1, 0));
    expect(renderModal(true, 1, Number.MAX_VALUE)).toEqual(renderModal(true, 1, 0));
  });

  it('[R120-2] drawShowcaseTurretAndMuzzle zeroes recoilPx when reducedMotion === true while preserving recoil displacement when reducedMotion is false', () => {
    for (const def of TURRETS) {
      const stateZeroRecoil = makeShowcaseState({
        turretDef: def,
        recoilPx: 0,
        muzzleFlashAlpha: 0.8,
        dummies: [],
      });
      const stateWithRecoil = makeShowcaseState({
        turretDef: def,
        recoilPx: 12,
        muzzleFlashAlpha: 0.8,
        dummies: [],
      });

      // Under reducedMotion === true, recoilPx=12 must emit byte-for-byte identical geometry to recoilPx=0
      const recRm0 = createStrictRecorder();
      const recRm12 = createStrictRecorder();
      drawTurretShowcaseModal(recRm0.g, stateZeroRecoil, {
        flashEnabled: true,
        flashIntensity: 1,
        visualTimeMs: 250,
        reducedMotion: true,
        showTurretSwitchers: false,
      });
      drawTurretShowcaseModal(recRm12.g, stateWithRecoil, {
        flashEnabled: true,
        flashIntensity: 1,
        visualTimeMs: 250,
        reducedMotion: true,
        showTurretSwitchers: false,
      });
      expect(recRm12.getNonFiniteArgs()).toBe(0);
      expect(recRm12.getForbiddenCalls()).toBe(0);
      expect(recRm12.rects, `${def.id}: reducedMotion suppresses rect recoil`).toEqual(recRm0.rects);
      expect(recRm12.tris, `${def.id}: reducedMotion suppresses tri barrel/muzzle recoil`).toEqual(recRm0.tris);

      // Control: reducedMotion === false still shifts barrel & muzzle geometry when recoilPx=12
      const recNorm0 = createStrictRecorder();
      const recNorm12 = createStrictRecorder();
      drawTurretShowcaseModal(recNorm0.g, stateZeroRecoil, {
        flashEnabled: true,
        flashIntensity: 1,
        visualTimeMs: 250,
        reducedMotion: false,
        showTurretSwitchers: false,
      });
      drawTurretShowcaseModal(recNorm12.g, stateWithRecoil, {
        flashEnabled: true,
        flashIntensity: 1,
        visualTimeMs: 250,
        reducedMotion: false,
        showTurretSwitchers: false,
      });
      expect(recNorm12.tris, `${def.id}: normal motion preserves recoil shift`).not.toEqual(recNorm0.tris);
    }
  });

  it('[R120-2] drawArmoryLockedTurretPreviewBadge & drawArmoryOwnedBonusBadge reject |coord| > 65_000 while keeping valid slots & drawArmoryUnlockPulse 1e308 lock intact', () => {
    const outOfRangeSlots: readonly Rect[] = [
      { x: 65_001, y: 190, w: 234, h: 68 },
      { x: -65_001, y: 190, w: 234, h: 68 },
      { x: 30, y: 65_001, w: 234, h: 68 },
      { x: 30, y: -65_001, w: 234, h: 68 },
      { x: 30, y: 190, w: 65_001, h: 68 },
      { x: 30, y: 190, w: 234, h: 65_001 },
      { x: 64_990, y: 190, w: 234, h: 68 }, // badgeX + badgeW > 65_000
      { x: 30, y: 64_990, w: 234, h: 68 }, // badgeY + badgeH > 65_000
      { x: 1e9, y: 190, w: 234, h: 68 },
      { x: 1e308, y: 190, w: 234, h: 68 },
    ];

    for (const badSlot of outOfRangeSlots) {
      const recLocked = createStrictRecorder();
      drawArmoryLockedTurretPreviewBadge(recLocked.g, badSlot);
      expect(
        recLocked.getTotalCalls(),
        `locked badge rejects ${JSON.stringify(badSlot)}`,
      ).toBe(0);

      const recOwned = createStrictRecorder();
      drawArmoryOwnedBonusBadge(recOwned.g, badSlot);
      expect(
        recOwned.getTotalCalls(),
        `owned badge rejects ${JSON.stringify(badSlot)}`,
      ).toBe(0);
    }

    // Valid slot inside bounds still draws all expected primitives cleanly
    const validSlot: Rect = { x: 30, y: 190, w: 234, h: 68 };
    const recValidLocked = createStrictRecorder();
    drawArmoryLockedTurretPreviewBadge(recValidLocked.g, validSlot);
    expect(recValidLocked.rects).toHaveLength(5);
    expect(recValidLocked.tris).toHaveLength(1);
    expect(recValidLocked.getNonFiniteArgs()).toBe(0);

    const recValidOwned = createStrictRecorder();
    drawArmoryOwnedBonusBadge(recValidOwned.g, validSlot);
    expect(recValidOwned.rects).toHaveLength(5);
    expect(recValidOwned.tris).toHaveLength(4);
    expect(recValidOwned.getNonFiniteArgs()).toBe(0);

    // Boundary slot where all emitted coordinates stay within [-65_000, 65_000] still draws
    const boundarySlot: Rect = { x: -65_000, y: 0, w: 234, h: 68 };
    const recBoundLocked = createStrictRecorder();
    drawArmoryLockedTurretPreviewBadge(recBoundLocked.g, boundarySlot);
    expect(recBoundLocked.rects).toHaveLength(5);
    expect(recBoundLocked.tris).toHaveLength(1);

    // Existing lock preserved: drawArmoryUnlockPulse remains untouched on edge 1e308 rect
    const recPulse = createStrictRecorder();
    drawArmoryUnlockPulse(recPulse.g, { x: 1e308, y: 10, w: 7.976931348623157e307, h: 40 }, 0.25, true, 1);
    expect(recPulse.getNonFiniteArgs()).toBe(0);
    expect(recPulse.getInvalidStyleArgs()).toBe(0);
    expect(recPulse.getForbiddenCalls()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// R124-4 [P1]: onboardingFlow.ts
// ---------------------------------------------------------------------------

describe('R124-4: onboardingFlow.ts getViewState time & flash fail-closed guards', () => {
  it('[R124-4] sanitizes visualTimeMs = 1e308 via sanitizeVisualTimeSec and fails closed on non-boolean flashEnabled & flashIntensity = 1e308 via resolveSafeIntensity01', () => {
    const ctrl = new OnboardingFlowController({ initialProgress: DEFAULT_ONBOARDING_PROGRESS });

    const baselineTime0 = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 0,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(baselineTime0.cueTarget).toBe('road_aim');
    expect(baselineTime0.aimGuideOffset).toBe(0);

    // Out-of-range visualTimeMs (> 1e12 ms) must fail closed to timeSec = 0 (phase-safe, matches visualTimeMs = 0)
    for (const hugeMs of [1e13, -1e13, 1e308, -1e308, Number.MAX_VALUE] as const) {
      const view = ctrl.getViewState({
        phase: 'combat',
        isTouchMode: true,
        visualTimeMs: hugeMs,
        flashEnabled: true,
        flashIntensity: 1,
      });
      expect(view.aimGuideOffset, `visualTimeMs=${hugeMs} aimGuideOffset`).toBe(0);
      expect(view.pulseAlpha, `visualTimeMs=${hugeMs} pulseAlpha`).toBe(baselineTime0.pulseAlpha);
      expect(Number.isFinite(view.pulseAlpha)).toBe(true);
    }

    // Strict boolean flashEnabled: truthy non-booleans must fail closed to 0 (steady floor, zero aimGuideOffset)
    const activeAt250 = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 250,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(activeAt250.aimGuideOffset).not.toBe(0);
    expect(activeAt250.pulseAlpha).toBeGreaterThan(ONBOARDING_PULSE_STEADY_ALPHA);

    // R2 P1-4: null / undefined / primitive input to getViewState fails closed without throwing
    for (const badInput of [null, undefined, 'bad', 42, true] as const) {
      expect(() =>
        ctrl.getViewState(badInput as unknown as Parameters<typeof ctrl.getViewState>[0]),
      ).not.toThrow();
      const v = ctrl.getViewState(badInput as unknown as Parameters<typeof ctrl.getViewState>[0]);
      expect(v.active, `getViewState(${String(badInput)}) active===false`).toBe(false);
      expect(v.pulseAlpha, `getViewState(${String(badInput)}) pulseAlpha===0`).toBe(0);
    }

    // reducedMotion: 'false' (non-boolean) must NOT suppress normal pulse
    const rmBadView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 250,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: 'false' as unknown as boolean,
    });
    expect(rmBadView.aimGuideOffset).not.toBe(0);

    for (const badEnabled of ['false', 'true', 1, {}, []] as const) {
      const view = ctrl.getViewState({
        phase: 'combat',
        isTouchMode: true,
        visualTimeMs: 250,
        flashEnabled: badEnabled as unknown as boolean,
        flashIntensity: 1,
      });
      expect(view.pulseAlpha, `flashEnabled=${String(badEnabled)} pulseAlpha`).toBe(ONBOARDING_PULSE_STEADY_ALPHA);
      expect(view.aimGuideOffset, `flashEnabled=${String(badEnabled)} aimGuideOffset`).toBe(0);
    }

    // Finite flashIntensity > 1e6 (including 1e308) must fail closed to 0
    for (const hugeIntensity of [1e6 + 1, 1e9, 1e308, Number.MAX_VALUE] as const) {
      const view = ctrl.getViewState({
        phase: 'combat',
        isTouchMode: true,
        visualTimeMs: 250,
        flashEnabled: true,
        flashIntensity: hugeIntensity,
      });
      expect(view.pulseAlpha, `flashIntensity=${hugeIntensity} pulseAlpha`).toBe(ONBOARDING_PULSE_STEADY_ALPHA);
      expect(view.aimGuideOffset, `flashIntensity=${hugeIntensity} aimGuideOffset`).toBe(0);
    }

    // Control: gentle finite intensity 2 still clamps to 1 (identical to flashIntensity = 1)
    const clamped2 = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 250,
      flashEnabled: true,
      flashIntensity: 2,
    });
    expect(clamped2.pulseAlpha).toBe(activeAt250.pulseAlpha);
    expect(clamped2.aimGuideOffset).toBe(activeAt250.aimGuideOffset);
  });
});

// ---------------------------------------------------------------------------
// R124-4 [P1] + R120-3 [P1]: onboardingTouchRenderer.ts
// ---------------------------------------------------------------------------

describe('R124-4 / R120-3: onboardingTouchRenderer.ts audit regressions', () => {
  it('[R124-4] effectiveFlash fails closed on non-boolean flashEnabled & flashIntensity = 1e308 across drawOnboardingCue, drawTouchCoolPad, and drawTouchAimTether', () => {
    const aimView: OnboardingViewState = {
      active: true,
      bannerVisible: true,
      step: 'aim',
      cueTarget: 'road_aim',
      promptText: '移动瞄准 · 自动开火',
      stepTag: '1/3',
      confirmText: '',
      confirmAlpha: 0,
      pulseAlpha: 0.9,
      aimGuideOffset: 12,
    };
    const finger = { x: 270, y: 500, aimX: 270, aimY: 458 };

    const sampleCue = (flashEnabled: boolean, flashIntensity: number) => {
      const rec = createStrictRecorder();
      drawOnboardingCue(rec.g, { view: aimView, bossBarActive: false, flashEnabled, flashIntensity });
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);
      expect(rec.getForbiddenCalls()).toBe(0);
      return { rects: rec.rects, tris: rec.tris };
    };
    const sampleCoolPad = (flashEnabled: boolean, flashIntensity: number) => {
      const rec = createStrictRecorder();
      drawTouchCoolPad(rec.g, {
        active: true,
        overheated: false,
        heatRatio: 0.8,
        flashEnabled,
        flashIntensity,
      });
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);
      return rec.rects;
    };
    const sampleTether = (flashEnabled: boolean, flashIntensity: number) => {
      const rec = createStrictRecorder();
      drawTouchAimTether(rec.g, finger, flashEnabled, flashIntensity);
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);
      return { rects: rec.rects, tris: rec.tris };
    };

    const cueOff = sampleCue(false, 1);
    const cueFull = sampleCue(true, 1);
    expect(cueOff).not.toEqual(cueFull);

    const padOff = sampleCoolPad(false, 1);
    const padFull = sampleCoolPad(true, 1);
    expect(padOff).not.toEqual(padFull);

    const tetherOff = sampleTether(false, 1);
    const tetherFull = sampleTether(true, 1);
    expect(tetherOff).not.toEqual(tetherFull);

    // Non-boolean truthy flashEnabled must fail closed to flash-OFF
    for (const badEnabled of ['false', 'true', 1, {}, []] as const) {
      const coerced = badEnabled as unknown as boolean;
      expect(sampleCue(coerced, 1), `cue badEnabled=${String(badEnabled)}`).toEqual(cueOff);
      expect(sampleCoolPad(coerced, 1), `coolPad badEnabled=${String(badEnabled)}`).toEqual(padOff);
      expect(sampleTether(coerced, 1), `tether badEnabled=${String(badEnabled)}`).toEqual(tetherOff);
    }

    // Extreme finite flashIntensity > 1e6 (1e308) must fail closed to flash-OFF
    for (const hugeIntensity of [1e6 + 1, 1e9, 1e308, Number.MAX_VALUE] as const) {
      expect(sampleCue(true, hugeIntensity), `cue intensity=${hugeIntensity}`).toEqual(cueOff);
      expect(sampleCoolPad(true, hugeIntensity), `coolPad intensity=${hugeIntensity}`).toEqual(padOff);
      expect(sampleTether(true, hugeIntensity), `tether intensity=${hugeIntensity}`).toEqual(tetherOff);
    }

    // Control: gentle finite intensity 2 still clamps to 100%
    expect(sampleCue(true, 2)).toEqual(cueFull);
    expect(sampleCoolPad(true, 2)).toEqual(padFull);
    expect(sampleTether(true, 2)).toEqual(tetherFull);
  });

  it('[R124-4] drawOnboardingCue road-aim chevrons & road hint border: 101-step 0%..100% has 0 float drops & 0 8-bit drops over #25282f asphalt & #0d1015 while preserving 0% -> 0 and 100% -> 1', () => {
    const c = ONBOARDING_TOUCH_COLORS;
    const surfaces: ReadonlyArray<readonly [string, Rgb]> = [
      ['#25282f asphalt', unpackHex(TURRET_VISUALS_ASPHALT_HEX)],
      ['#0d1015 dark backing', unpackHex(c.touchTetherBacking)],
      ['#333845 lane dash', unpackHex(0x333845)],
      ['#685434 center dash', unpackHex(0x685434)],
    ];

    for (const pulseAlpha of [0, 0.25, 0.5, 0.75, 1] as const) {
      const view: OnboardingViewState = {
        active: true,
        bannerVisible: true,
        step: 'aim',
        cueTarget: 'road_aim',
        promptText: '移动瞄准 · 自动开火',
        stepTag: '1/3',
        confirmText: '',
        confirmAlpha: 0,
        pulseAlpha,
        aimGuideOffset: 0,
      };

      const prevChevF = surfaces.map(() => -1);
      const prevChev8 = surfaces.map(() => -1);
      const prevHintF = surfaces.map(() => -1);
      const prevHint8 = surfaces.map(() => -1);

      for (let pct = 0; pct <= 100; pct += 1) {
        const eff = pct / 100;
        const rec = createStrictRecorder();
        drawOnboardingCue(rec.g, {
          view,
          bossBarActive: false,
          flashEnabled: pct > 0,
          flashIntensity: eff,
          deferBanner: true,
          showRoadHint: true,
        });
        expect(rec.getForbiddenCalls()).toBe(0);
        expect(rec.getNonFiniteArgs()).toBe(0);
        expect(rec.getInvalidStyleArgs()).toBe(0);

        const fgChevrons = rec.tris.filter((t) => t.color !== c.touchTetherBacking);
        expect(fgChevrons).toHaveLength(2);
        const chev = fgChevrons[0]!;

        const hintBorders = rec.rects.filter(
          (r) =>
            r.color !== c.bannerFill &&
            r.x >= ONBOARDING_ROAD_HINT_RECT.x - 1e-6 &&
            r.y >= ONBOARDING_ROAD_HINT_RECT.y - 1e-6 &&
            r.x + r.w <= ONBOARDING_ROAD_HINT_RECT.x + ONBOARDING_ROAD_HINT_RECT.w + 1e-6 &&
            r.y + r.h <= ONBOARDING_ROAD_HINT_RECT.y + ONBOARDING_ROAD_HINT_RECT.h + 1e-6,
        );
        expect(hintBorders).toHaveLength(4);
        const hintB = hintBorders[0]!;

        // Exact 0% -> 0 and 100% (at pulse=1) -> 1 endpoints preserved
        if (pct === 0) {
          expect(chev.color).toBe(c.aimChevronSteady);
          expect(chev.alpha).toBeCloseTo(0.84, 6);
          expect(hintB.color).toBe(c.aimChevronSteady);
          expect(hintB.alpha).toBeCloseTo(0.95, 6);
        }
        if (pct === 100 && pulseAlpha === 1) {
          expect(chev.color).toBe(c.aimChevronFlash);
          expect(chev.alpha).toBeCloseTo(1, 6);
          expect(hintB.color).toBe(c.aimChevronFlash);
          expect(hintB.alpha).toBeCloseTo(1, 6);
        }

        for (let si = 0; si < surfaces.length; si += 1) {
          const [sName, bg] = surfaces[si]!;
          const cF = relLum(blendFloat(chev.color, chev.alpha, bg));
          const c8 = relLum(blend8Bit(chev.color, chev.alpha, bg));
          const hF = relLum(blendFloat(hintB.color, hintB.alpha, bg));
          const h8 = relLum(blend8Bit(hintB.color, hintB.alpha, bg));
          if (pct > 0) {
            expect(
              cF,
              `chevron float monotonic pulse=${pulseAlpha} over ${sName} @${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(prevChevF[si]! - 1e-12);
            expect(
              c8,
              `chevron 8-bit monotonic pulse=${pulseAlpha} over ${sName} @${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(prevChev8[si]! - 1e-12);
            expect(
              hF,
              `hintBorder float monotonic pulse=${pulseAlpha} over ${sName} @${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(prevHintF[si]! - 1e-12);
            expect(
              h8,
              `hintBorder 8-bit monotonic pulse=${pulseAlpha} over ${sName} @${pct - 1}%->${pct}%`,
            ).toBeGreaterThanOrEqual(prevHint8[si]! - 1e-12);
          }
          prevChevF[si] = cF;
          prevChev8[si] = c8;
          prevHintF[si] = hF;
          prevHint8[si] = h8;
        }
      }
    }
  });

  it('[R120-3] drawTouchAimTether renders safely on Canvas2D (no fillTriangle) with 0 throws, 0 strokePath, strict Painter order, in-viewport bounds, and WCAG >= 3.65:1', () => {
    const c = ONBOARDING_TOUCH_COLORS;
    const finger = { x: 270, y: 500, aimX: 270, aimY: 458 };
    const shortFinger = { x: 270, y: 500, aimX: 270, aimY: 500 };

    const renderC2D = (
      targetFinger: { readonly x: number; readonly y: number; readonly aimX: number; readonly aimY: number },
      flashEnabled: boolean,
      flashIntensity: number,
    ) => {
      const rec = createCanvas2DRecorder();
      expect(() => drawTouchAimTether(rec.g, targetFinger, flashEnabled, flashIntensity)).not.toThrow();
      expect(rec.getStrokePathCalls()).toBe(0);
      expect(rec.getPathCalls()).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getNegZeroArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);
      for (const r of rec.rects) {
        expect(r.w).toBeGreaterThan(0);
        expect(r.h).toBeGreaterThan(0);
        expect(r.x).toBeGreaterThanOrEqual(-1e-6);
        expect(r.y).toBeGreaterThanOrEqual(-1e-6);
        expect(r.x + r.w).toBeLessThanOrEqual(WORLD_WIDTH + 1e-6);
        expect(r.y + r.h).toBeLessThanOrEqual(WORLD_HEIGHT + 1e-6);
      }
      return rec;
    };

    // 1. Active drag with ticks: Pass-1 dark backing rects strictly before Pass-2 cyan foreground rects
    const off = renderC2D(finger, false, 1);
    const on50 = renderC2D(finger, true, 0.5);
    const on100 = renderC2D(finger, true, 1);

    const backRects = off.rects.filter((r) => r.color === c.touchTetherBacking);
    const fgRects = off.rects.filter((r) => r.color !== c.touchTetherBacking);
    expect(backRects.length).toBeGreaterThanOrEqual(4); // fallback diamond backing (>=1) + 3 dark 4x6 ticks
    expect(fgRects.length).toBeGreaterThanOrEqual(4); // fallback diamond fg (>=1) + 3 fg 2x4 ticks

    const maxBackOrder = Math.max(...backRects.map((r) => r.order));
    const minFgOrder = Math.min(...fgRects.map((r) => r.order));
    expect(maxBackOrder).toBeLessThan(minFgOrder);

    // Contact diamond fallback spans exact radius around fingertip (backR = r + 1.8 = 6.8, fg r = 5)
    const backDiamond = backRects.filter((r) => !(r.w === 4 && r.h === 6));
    const fgDiamond = fgRects.filter((r) => !(r.w === 2 && r.h === 4));
    expect(backDiamond.length).toBeGreaterThanOrEqual(1);
    expect(fgDiamond.length).toBeGreaterThanOrEqual(1);
    const backMinX = Math.min(...backDiamond.map((r) => r.x));
    const backMaxX = Math.max(...backDiamond.map((r) => r.x + r.w));
    const fgMinX = Math.min(...fgDiamond.map((r) => r.x));
    const fgMaxX = Math.max(...fgDiamond.map((r) => r.x + r.w));
    expect(backMinX).toBeCloseTo(finger.x - (TOUCH_TETHER_DIAMOND_RADIUS + 1.8), 6);
    expect(backMaxX).toBeCloseTo(finger.x + (TOUCH_TETHER_DIAMOND_RADIUS + 1.8), 6);
    expect(fgMinX).toBeCloseTo(finger.x - TOUCH_TETHER_DIAMOND_RADIUS, 6);
    expect(fgMaxX).toBeCloseTo(finger.x + TOUCH_TETHER_DIAMOND_RADIUS, 6);

    // WCAG 1.4.11 >= 3.65:1 over dark backing on #bc8025 hazard stripe & strict 0% <= 50% <= 100% monotonicity
    const hazardRgb = unpackHex(0xbc8025);
    const backComp = blendFloat(c.touchTetherBacking, backDiamond[0]!.alpha, hazardRgb);
    const fgComp0 = blendFloat(fgDiamond[0]!.color, fgDiamond[0]!.alpha, backComp);
    expect(wcagContrastFromLum(relLum(fgComp0), relLum(backComp))).toBeGreaterThanOrEqual(3.65);

    const fg50 = on50.rects.find((r) => r.color !== c.touchTetherBacking && !(r.w === 2 && r.h === 4))!;
    const fg100 = on100.rects.find((r) => r.color !== c.touchTetherBacking && !(r.w === 2 && r.h === 4))!;
    const l0 = relLum(fgComp0);
    const l50 = relLum(blendFloat(fg50.color, fg50.alpha, backComp));
    const l100 = relLum(blendFloat(fg100.color, fg100.alpha, backComp));
    expect(l0).toBeLessThan(l50);
    expect(l50).toBeLessThan(l100);

    // 2. Short zero-distance contact (no ticks) & extreme out-of-viewport coords still stay strictly inside 540x960
    const shortRec = renderC2D(shortFinger, false, 0);
    expect(shortRec.rects.filter((r) => r.color === c.touchTetherBacking).length).toBeGreaterThanOrEqual(1);
    expect(shortRec.rects.filter((r) => r.color !== c.touchTetherBacking).length).toBeGreaterThanOrEqual(1);

    renderC2D({ x: -120, y: -40, aimX: 700, aimY: 1200 }, true, 1);

    // 3. Guarded non-boolean / 1e308 also applies cleanly on Canvas2D fallback
    expect(renderC2D(finger, 'true' as unknown as boolean, 1).rects).toEqual(off.rects);
    expect(renderC2D(finger, true, 1e308).rects).toEqual(off.rects);
    expect(ARMORY_SHOWCASE_COLORS.laneAsphalt).toBe(TURRET_VISUALS_ASPHALT_HEX);
  });
});
