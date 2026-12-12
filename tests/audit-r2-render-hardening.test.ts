import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            R: 82,
            M: 77,
            V: 86,
            B: 66,
            Q: 81,
            E: 69,
            H: 72,
            ESC: 27,
            ENTER: 13,
            ONE: 49,
            TWO: 50,
            THREE: 51,
            FOUR: 52,
            FIVE: 53,
            SIX: 54,
            NUMPAD_ONE: 97,
            NUMPAD_TWO: 98,
            NUMPAD_THREE: 99,
            NUMPAD_FOUR: 100,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import {
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_PLATE_HEIGHT,
  ASHLING_FX_BRIGHT_COOLDOWN_MS,
  ASH_WARDER_FLASH_TEAL_HEX,
  AshlingAuraCollapsePool,
  AshlingDebutBannerController,
  AshlingShieldShatterPool,
  BossDeathFxController,
  BossPresentationController,
  ClimaxVictoryOutroController,
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  FeedbackPipeline,
  HORDE_BRIGHT_COOLDOWN_MS,
  HitFlashController,
  HitstopController,
  HordeSpecialFxController,
  KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
  KnockbackAfterimagePool,
  MAX_CONTINUOUS_SHAKE_MS,
  MAX_SAFE_COOLDOWN_DT_MS,
  ParticleBudgetPool,
  SHAKE_REFRACTORY_MS,
  SHIELD_SHATTER_FLASH_EDGE_COLOR,
  SHIELD_SHATTER_LIFE_MS,
  ScreenShakeController,
  computeHorizonHordeState,
  createBulwarkAuraToneScratch,
  createEnragedVisualToneScratch,
  createThrottleRedlineScratch,
  createVolatileCoreToneScratch,
  drawAshWarderBulwarkField,
  drawAshWarderDetailOverlay,
  drawAshlingDebutBannerPlate,
  drawBurnZone,
  drawClimaxTideRecede,
  drawClimaxVictoryCrest,
  drawDeliveryProjectile,
  drawFlareSkitterDetailOverlay,
  drawScorchHexerDetailOverlay,
  drawSlagAegisDetailOverlay,
  drawSlagAegisShieldHitFlash,
  drawSlagAegisShieldNonFlashCue,
  drawTurretBarrelProfile,
  fillBulwarkAuraVisualTone,
  fillClippedConvexPolyCanvas2D,
  fillClippedQuadCanvas2D,
  fillClippedStyledQuadCanvas2D,
  fillClippedTriangle,
  fillClippedTriangleCanvas2D,
  fillEnragedVisualTone,
  fillStarPolyFast,
  fillThickLineFast,
  fillVolatileCoreVisualTone,
  normalizeAccessibility,
  readOptionalTurretThrottle,
  resolveSafeIntensity01,
  resolveThrottleRedlineState,
  sanitizeCooldownDtMs,
  writeExpansionAshlingHullVerts,
} from '../src/render/index';
import { drawTurretAimPreview } from '../src/render/turretAimPreview';
import {
  CameraShakeController,
  MAX_CONTINUOUS_ACTIVE_MS,
} from '../src/game/cameraShake';
import {
  drawArcChainBolt,
  drawPainShackleTether,
  drawVacuumSlipstreamLane,
} from '../src/render/cardFaceVisuals';
import {
  AshtideScene,
  computeAsherBarLayout,
  type MutableAsherBarLayout,
} from '../src/game/AshtideScene';
import {
  computeBossVisualRadius,
  computeBossWalkInRenderY,
  computePartingVisualOffsetX,
} from '../src/render/bossPresentation';
import { OnboardingFlowController } from '../src/game/onboardingFlow';
import {
  drawOnboardingCue,
  drawTouchAimTether,
  drawTouchCoolPad,
} from '../src/game/onboardingTouchRenderer';

describe('Audit R2 Render Hardening (P1-2, P1-4, P2-2)', () => {
  it('[R2-P1-2a] ScreenShakeController stays strictly finite after Number.MAX_VALUE and 1e18 dtMs updates', () => {
    const ctrl = new ScreenShakeController();
    ctrl.addTrauma(0.6, 0, 1, false);
    for (let i = 0; i < 30; i += 1) {
      ctrl.update(Number.MAX_VALUE);
    }
    ctrl.addTrauma(0.8, 0.3, -0.95, true);
    const sample1 = ctrl.sample(DEFAULT_ACCESSIBILITY);
    expect(Number.isFinite(sample1.offsetX)).toBe(true);
    expect(Number.isFinite(sample1.offsetY)).toBe(true);
    expect(Number.isFinite(sample1.rotationRad)).toBe(true);

    ctrl.update(1e18);
    ctrl.addTrauma(0.7, -0.5, 0.5, false);
    const sample2 = ctrl.sample(DEFAULT_ACCESSIBILITY);
    expect(Number.isFinite(sample2.offsetX)).toBe(true);
    expect(Number.isFinite(sample2.offsetY)).toBe(true);
    expect(Number.isFinite(sample2.rotationRad)).toBe(true);
  });

  it('[R2-P1-2b] HitFlashController keeps 340ms strobe gate active and prunes Maps after 1e18 and double Number.MAX_VALUE dtMs', () => {
    const ctrl = new HitFlashController();

    // Case 1: 1e18 ULP stall would previously make (clockMs + 16 === clockMs) => permanent isSameFrame bypass
    ctrl.update(1e18);
    ctrl.trigger('e1', 0.2, false);
    const sFirst = ctrl.getFlashState('e1', DEFAULT_ACCESSIBILITY);
    expect(sFirst.active).toBe(true);
    expect(sFirst.alpha).toBeGreaterThan(0.5);

    ctrl.update(16);
    ctrl.trigger('e1', 0.2, false);
    const sRepeat = ctrl.getFlashState('e1', DEFAULT_ACCESSIBILITY);
    expect(sRepeat.active).toBe(true);
    // Repeat within 16ms < 340ms MUST be suppressed (low alpha + nonFlashCueAlpha > 0)
    expect(sRepeat.alpha).toBeLessThan(0.45);
    expect(sRepeat.nonFlashCueAlpha).toBeGreaterThan(0);

    // Case 2: double Number.MAX_VALUE would previously overflow clockMs to Infinity => NaN comparison bypass
    ctrl.update(Number.MAX_VALUE);
    ctrl.update(Number.MAX_VALUE);
    ctrl.trigger('e2', 0.2, false);
    ctrl.update(32);
    ctrl.trigger('e2', 0.2, false);
    const sAfterMax = ctrl.getFlashState('e2', DEFAULT_ACCESSIBILITY);
    expect(sAfterMax.active).toBe(true);
    expect(sAfterMax.alpha).toBeLessThan(0.45);
    expect(sAfterMax.nonFlashCueAlpha).toBeGreaterThan(0);

    // Case 3: Corrupted >1e6 dtMs (1e18 / 1e308) must NOT bypass 340ms strobe gate, while valid
    // large idle steps (60_000 / 1e6) prune all Maps cleanly to 0 without leaking old target keys.
    for (let i = 0; i < 64; i += 1) {
      ctrl.trigger(`leak-${i}`, 0.2, false);
    }
    const internal = ctrl as unknown as {
      entries: Map<string, unknown>;
      lastTriggerMs: Map<string, number>;
      lastBrightFlashMs: Map<string, number>;
    };
    ctrl.update(1e18);
    expect(internal.lastBrightFlashMs.size).toBeGreaterThan(0);
    // Advance 16ms (next real frame < 340ms): single-target strobe gate MUST still suppress bright flash
    ctrl.update(16);
    ctrl.trigger('leak-0', 0.2, false);
    expect(ctrl.getFlashState('leak-0', DEFAULT_ACCESSIBILITY).alpha).toBeLessThan(0.45);

    ctrl.update(60_000);
    expect(internal.entries.size).toBe(0);
    expect(internal.lastTriggerMs.size).toBe(0);
    expect(internal.lastBrightFlashMs.size).toBe(0);
  });

  it('[Audit R3 P2-1a] HitFlashController preserves single-target and global 8-slot 340ms strobe gates across clockMs >= 1e9 rebase', () => {
    const ctrl = new HitFlashController();
    // Advance clockMs to 999_999_990 (10ms before the 1e9 rebase threshold)
    for (let i = 0; i < 16_666; i += 1) {
      ctrl.update(60_000);
    }
    ctrl.update(39_990);
    const internal = ctrl as unknown as { clockMs: number };
    expect(internal.clockMs).toBe(999_999_990);

    // Fill single-target ('e-rebase') + 7 peers = all 8 global bright slots right before rebase
    ctrl.trigger('e-rebase', 0.2, false);
    expect(ctrl.getFlashState('e-rebase', DEFAULT_ACCESSIBILITY).alpha).toBeGreaterThan(0.5);
    for (let i = 0; i < 7; i += 1) {
      ctrl.trigger(`g-${i}`, 0.2, false);
      expect(ctrl.getFlashState(`g-${i}`, DEFAULT_ACCESSIBILITY).alpha).toBeGreaterThan(0.5);
    }

    // Crossing 1e9 rebases clockMs -> 0 and shifts lastTriggerMs / lastBrightFlashMs / globalBrightTimes to -16
    ctrl.update(16);
    expect(internal.clockMs).toBe(0);

    // 16ms < 340ms: single-target repeat MUST stay suppressed
    ctrl.trigger('e-rebase', 0.2, false);
    const repeatAfterRebase = ctrl.getFlashState('e-rebase', DEFAULT_ACCESSIBILITY);
    expect(repeatAfterRebase.active).toBe(true);
    expect(repeatAfterRebase.alpha).toBeLessThan(0.45);
    expect(repeatAfterRebase.nonFlashCueAlpha).toBeGreaterThan(0);

    // 16ms < 340ms: 9th distinct target MUST still hit global 8-slot strobe saturation
    ctrl.trigger('g-overflow', 0.2, false);
    const globalAfterRebase = ctrl.getFlashState('g-overflow', DEFAULT_ACCESSIBILITY);
    expect(globalAfterRebase.active).toBe(true);
    expect(globalAfterRebase.alpha).toBeLessThan(0.45);
    expect(globalAfterRebase.nonFlashCueAlpha).toBeGreaterThan(0);

    // After 340ms post-rebase (356ms total), bright flash is re-enabled cleanly
    ctrl.update(340);
    ctrl.trigger('e-rebase', 0.2, false);
    expect(ctrl.getFlashState('e-rebase', DEFAULT_ACCESSIBILITY).alpha).toBeGreaterThan(0.5);
  });

  it('[R2-P1-2c] DamageNumberPool preserves target combo stacking and purges stale combo entries after double Number.MAX_VALUE dtMs', () => {
    const pool = new DamageNumberPool();
    pool.spawn({ x: 200, y: 300, damage: 45, isCrit: false, armorMitigated: false, targetId: 'old-target' });
    pool.update(Number.MAX_VALUE);
    pool.update(Number.MAX_VALUE);

    expect(pool.getActiveView().length).toBe(0);
    const internal = pool as unknown as { targetComboMap: Map<string, { count: number }> };
    expect(internal.targetComboMap.size).toBe(0);

    // Subsequent rapid hits on same targetId MUST still increment combo count cleanly
    pool.spawn({ x: 240, y: 340, damage: 50, isCrit: false, armorMitigated: false, targetId: 'boss-1' });
    pool.update(16);
    pool.spawn({ x: 240, y: 340, damage: 55, isCrit: false, armorMitigated: false, targetId: 'boss-1' });
    pool.update(16);
    pool.spawn({ x: 240, y: 340, damage: 60, isCrit: false, armorMitigated: false, targetId: 'boss-1' });

    expect(internal.targetComboMap.get('boss-1')?.count).toBe(3);
    for (const active of pool.getActiveView()) {
      expect(Number.isFinite(active.x)).toBe(true);
      expect(Number.isFinite(active.y)).toBe(true);
      expect(Number.isFinite(active.alpha)).toBe(true);
    }
  });

  it('[Audit R3 P2-1b] DamageNumberPool preserves targetComboMap stacking across clockMs >= 1e9 rebase and purges after window', () => {
    const pool = new DamageNumberPool();
    for (let i = 0; i < 16_666; i += 1) {
      pool.update(60_000);
    }
    pool.update(39_990);
    const internal = pool as unknown as {
      clockMs: number;
      targetComboMap: Map<string, { count: number; lastSpawnTimeMs: number }>;
    };
    expect(internal.clockMs).toBe(999_999_990);

    pool.spawn({ x: 240, y: 340, damage: 50, isCrit: false, armorMitigated: false, targetId: 'boss-rebase' });
    pool.update(16);
    expect(internal.clockMs).toBe(0);
    expect(internal.targetComboMap.get('boss-rebase')?.lastSpawnTimeMs).toBe(-16);

    pool.spawn({ x: 240, y: 340, damage: 55, isCrit: false, armorMitigated: false, targetId: 'boss-rebase' });
    expect(internal.targetComboMap.get('boss-rebase')?.count).toBe(2);

    // After > 520ms combo window, rebased entry prunes cleanly
    pool.update(600);
    expect(internal.targetComboMap.size).toBe(0);
  });

  it('[R2-P1-4] writeExpansionAshlingHullVerts guards non-finite coords/radius and undersized output buffers across all expansion kinds', () => {
    const bigBuf = new Float64Array(32);
    const small16 = new Float64Array(16);
    const small14 = new Float64Array(14);
    const small10 = new Float64Array(10);

    // Undersized buffer rejections
    expect(
      writeExpansionAshlingHullVerts(
        { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
        200,
        300,
        14,
        0,
        small16,
      ),
    ).toBe(0);
    expect(
      writeExpansionAshlingHullVerts(
        { kind: 'ash-warder', shield: 0, maxShield: 0 },
        200,
        300,
        14,
        0,
        small14,
      ),
    ).toBe(0);
    expect(
      writeExpansionAshlingHullVerts(
        { kind: 'slag-aegis', shield: 100, maxShield: 100 },
        200,
        300,
        18,
        0,
        small10,
      ),
    ).toBe(0);
    expect(
      writeExpansionAshlingHullVerts(
        { kind: 'slag-aegis', shield: 0, maxShield: 100 },
        200,
        300,
        18,
        0,
        small14,
      ),
    ).toBe(0);

    // Non-finite cx/cy/r, r <= 0, and overflow-prone huge finite cx/cy/r rejections
    const kinds = [
      { kind: 'flare-skitter', shield: 0, maxShield: 0 },
      { kind: 'ash-warder', shield: 0, maxShield: 0 },
      { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
      { kind: 'slag-aegis', shield: 50, maxShield: 100 },
      { kind: 'slag-aegis', shield: 0, maxShield: 100 },
    ] as const;
    for (const asher of kinds) {
      expect(writeExpansionAshlingHullVerts(asher, Number.NaN, 300, 16, 0, bigBuf)).toBe(0);
      expect(writeExpansionAshlingHullVerts(asher, 200, Number.POSITIVE_INFINITY, 16, 0, bigBuf)).toBe(0);
      expect(writeExpansionAshlingHullVerts(asher, 200, 300, 0, 0, bigBuf)).toBe(0);
      expect(writeExpansionAshlingHullVerts(asher, 200, 300, -5, 0, bigBuf)).toBe(0);
      // [Audit R3 P2-2] Huge finite r/cx/cy must NOT overflow vertices to ±Infinity
      expect(writeExpansionAshlingHullVerts(asher, 200, 300, 1e308, 0, bigBuf)).toBe(0);
      expect(writeExpansionAshlingHullVerts(asher, 1e308, 300, 16, 0, bigBuf)).toBe(0);
      expect(writeExpansionAshlingHullVerts(asher, 200, -1e308, 16, 0, bigBuf)).toBe(0);
    }

    // [Audit R3 P2-2] Huge finite stride on scorch-hexer & slag-aegis must clamp proportionally (no ±Infinity or hull explosion)
    for (const asher of kinds) {
      bigBuf.fill(Number.NaN);
      const count = writeExpansionAshlingHullVerts(asher, 200, 300, 16, 1e308, bigBuf);
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count * 2; i += 2) {
        expect(Number.isFinite(bigBuf[i])).toBe(true);
        expect(Number.isFinite(bigBuf[i + 1])).toBe(true);
        expect(Math.abs(bigBuf[i]! - 200)).toBeLessThanOrEqual(40);
        expect(Math.abs(bigBuf[i + 1]! - 300)).toBeLessThanOrEqual(40);
      }
    }

    // Valid calls still return exact vertex counts with all finite outputs
    expect(
      writeExpansionAshlingHullVerts(
        { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
        200,
        300,
        14,
        0,
        bigBuf,
      ),
    ).toBe(11);
    expect(
      writeExpansionAshlingHullVerts(
        { kind: 'slag-aegis', shield: 50, maxShield: 100 },
        200,
        300,
        18,
        0,
        bigBuf,
      ),
    ).toBe(6);
  });

  it('[R2-P2-2] HordeSpecialFxController fails closed to steady (0 flash) when flashIntensity is NaN', () => {
    const fxNan = new HordeSpecialFxController();
    const fxOff = new HordeSpecialFxController();
    const accNan = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.NaN };
    const accOff = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

    fxNan.triggerSplitterRupture(240, 360, 16, accNan, 3);
    fxOff.triggerSplitterRupture(240, 360, 16, accOff, 3);
    fxNan.update(16, accNan);
    fxOff.update(16, accOff);

    const viewNan = fxNan.getActiveSplitsView();
    const viewOff = fxOff.getActiveSplitsView();
    expect(viewNan.length).toBe(1);
    expect(viewOff.length).toBe(1);
    expect(viewNan[0]!.filamentColor).toBe(viewOff[0]!.filamentColor);
    expect(viewNan[0]!.ringColor).toBe(viewOff[0]!.ringColor);
    expect(viewNan[0]!.alpha).toBeCloseTo(viewOff[0]!.alpha, 6);
  });

  it('[Audit R3 Scope-1 P2-3] drawSlagAegisDetailOverlay & drawScorchHexerDetailOverlay proportionally clamp extreme finite stride', () => {
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const tris: Array<readonly number[]> = [];
    const mockG = {
      fillStyle: () => {},
      lineStyle: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      fillPath: () => {},
      strokePath: () => {},
      fillRect: (x: number, y: number, w: number, h: number) => {
        rects.push({ x, y, w, h });
      },
      fillTriangle: (
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        x3: number,
        y3: number,
      ) => {
        tris.push([x1, y1, x2, y2, x3, y3]);
      },
      fillCircle: () => {},
    };

    drawSlagAegisDetailOverlay(
      mockG,
      { kind: 'slag-aegis', shield: 80, maxShield: 100 },
      200,
      300,
      16,
      1e308,
      true,
      1,
      100,
    );
    drawScorchHexerDetailOverlay(
      mockG,
      { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
      200,
      300,
      16,
      1e308,
      0.5,
      true,
      1,
      100,
    );

    expect(rects.length).toBeGreaterThan(0);
    for (const rc of rects) {
      expect(Number.isFinite(rc.x)).toBe(true);
      expect(Number.isFinite(rc.y)).toBe(true);
      expect(Math.abs(rc.x - 200)).toBeLessThanOrEqual(60);
      expect(Math.abs(rc.y - 300)).toBeLessThanOrEqual(60);
    }
    for (const t of tris) {
      for (let i = 0; i < 6; i += 2) {
        expect(Number.isFinite(t[i])).toBe(true);
        expect(Number.isFinite(t[i + 1])).toBe(true);
        expect(Math.abs(t[i]! - 200)).toBeLessThanOrEqual(60);
        expect(Math.abs(t[i + 1]! - 300)).toBeLessThanOrEqual(60);
      }
    }
  });

  it('[Audit R4 P1-3] guards huge finite coords/radii (1e308) and ±Infinity clipBounds across all ashlingVisuals draw exports and turretVisuals clippers', () => {
    let drawCalls = 0;
    let nonFiniteCount = 0;
    const check = (...vals: number[]): void => {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i])) {
          nonFiniteCount += 1;
        }
      }
    };
    const mockG = {
      fillStyle: (c: number, a = 1) => check(c, a),
      lineStyle: (w: number, c: number, a = 1) => check(w, c, a),
      beginPath: () => {},
      moveTo: (x: number, y: number) => check(x, y),
      lineTo: (x: number, y: number) => check(x, y),
      closePath: () => {},
      fillPath: () => {
        drawCalls += 1;
      },
      strokePath: () => {
        drawCalls += 1;
      },
      fillRect: (x: number, y: number, w: number, h: number) => {
        drawCalls += 1;
        check(x, y, w, h);
      },
      fillTriangle: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => {
        drawCalls += 1;
        check(x0, y0, x1, y1, x2, y2);
      },
      fillCircle: (x: number, y: number, r: number) => {
        drawCalls += 1;
        check(x, y, r);
      },
    };
    const clip = { minX: 50, maxX: 490, minY: 74, maxY: 820 };

    // 1. All 5 ashlingVisuals draw exports with huge finite cx/cy/r (1e308)
    for (const [cx, cy, r] of [
      [1e308, 300, 16],
      [200, -1e308, 16],
      [200, 300, 1e308],
    ] as const) {
      for (const c of [undefined, clip] as const) {
        drawSlagAegisDetailOverlay(mockG, { kind: 'slag-aegis', shield: 80, maxShield: 100 }, cx, cy, r, 0, true, 1, 100, c);
        drawScorchHexerDetailOverlay(mockG, { kind: 'scorch-hexer', shield: 0, maxShield: 0 }, cx, cy, r, 0, 0.5, true, 1, 100, c);
        drawAshWarderBulwarkField(mockG, cx, cy, r, true, 1, 100, c);
        drawAshWarderDetailOverlay(mockG, { kind: 'ash-warder', shield: 0, maxShield: 0 }, cx, cy, r, 0, true, 1, 100, c);
        drawFlareSkitterDetailOverlay(mockG, cx, cy, r, true, 1, 100, c);
      }
    }
    expect(drawCalls, 'ashlingVisuals huge finite coords/radii emits 0 draws').toBe(0);
    expect(nonFiniteCount, 'ashlingVisuals huge finite coords/radii emits 0 non-finite').toBe(0);

    // 2. turretVisuals fillClippedTriangle, drawDeliveryProjectile & drawBurnZone with ±Infinity / 1e308 clipBounds or vertices
    const infClip = { minX: Number.NEGATIVE_INFINITY, maxX: Number.POSITIVE_INFINITY, minY: 74, maxY: 820 };
    const hugeClip = { minX: -1e308, maxX: 1e308, minY: 74, maxY: 820 };
    fillClippedTriangle(mockG, 100, 100, 200, 100, 150, 200, infClip.minX, infClip.maxX, infClip.minY, infClip.maxY);
    fillClippedTriangle(mockG, 1e308, 100, 200, 100, 150, 200, clip.minX, clip.maxX, clip.minY, clip.maxY);
    fillClippedTriangle(mockG, Number.NaN, 100, 200, 100, 150, 200, clip.minX, clip.maxX, clip.minY, clip.maxY);

    for (const badClip of [infClip, hugeClip]) {
      drawDeliveryProjectile(
        mockG,
        {
          delivery: 'pierce_slug',
          x: 270,
          y: 400,
          vx: 0,
          vy: -1200,
          radius: 5,
          isCrit: false,
          piercedCount: 0,
          bouncedCount: 0,
        },
        true,
        1,
        100,
        badClip,
      );
      drawBurnZone(
        mockG,
        { x: 270, y: 400, radius: 60, remainingTicks: 60, maxTicks: 120 },
        true,
        1,
        100,
        badClip,
      );
    }
    expect(drawCalls, 'turretVisuals invalid/huge clipBounds emits 0 draws').toBe(0);
    expect(nonFiniteCount, 'turretVisuals invalid/huge clipBounds emits 0 non-finite').toBe(0);

    // 3. [Audit R4 R2 P1-2] Entity-input 1e308 overflow guards (with & without clipBounds) + Canvas2D clippers + shield flash drawers
    for (const c of [undefined, clip] as const) {
      drawDeliveryProjectile(
        mockG,
        {
          delivery: 'pierce_slug',
          x: 1e308,
          y: 400,
          vx: 0,
          vy: -1200,
          radius: 1e308,
          isCrit: false,
          piercedCount: 0,
          bouncedCount: 0,
        },
        true,
        1,
        100,
        c,
      );
      drawBurnZone(
        mockG,
        { x: 270, y: 400, radius: 1.5e308, remainingTicks: 60, maxTicks: 120 },
        true,
        1,
        100,
        c,
      );
      drawSlagAegisShieldHitFlash(mockG, 1e308, 300, 16, 0.8, c);
      drawSlagAegisShieldHitFlash(mockG, 200, 300, 1e308, 0.8, c);
      drawSlagAegisShieldNonFlashCue(mockG, 1e308, 300, 16, 0.8, c);
      drawSlagAegisShieldNonFlashCue(mockG, 200, 300, 1e308, 0.8, c);
    }
    drawTurretBarrelProfile(mockG, 1e308, 400, -Math.PI / 2, 0, 'pierce_slug', 0.5, false, true, 1);

    const hugePoly = new Float64Array([-1e308, -1e308, 1e308, 1e308, 200, 200]);
    expect(fillClippedTriangleCanvas2D(mockG, -1e308, -1e308, 1e308, 1e308, 200, 200, 50, 490, 74, 820)).toBe(false);
    expect(fillClippedQuadCanvas2D(mockG, -1e308, -1e308, 1e308, -1e308, 1e308, 1e308, 200, 200, 50, 490, 74, 820)).toBe(false);
    expect(fillClippedStyledQuadCanvas2D(mockG, -1e308, -1e308, 1e308, -1e308, 1e308, 1e308, 200, 200, 50, 490, 74, 820, 0xffffff, 0.8, false)).toBe(false);
    expect(fillClippedConvexPolyCanvas2D(mockG, hugePoly, 3, clip)).toBe(false);

    expect(drawCalls, 'Audit R4 R2 P1-2 huge entity/vertex inputs emit 0 draws').toBe(0);
    expect(nonFiniteCount, 'Audit R4 R2 P1-2 huge entity/vertex inputs emit 0 non-finite').toBe(0);

    // 4. [Audit R4 R2 Scope-2 P1] HitFlashController & ScreenShakeController fail closed to 0 on +Infinity intensity
    const hf = new HitFlashController();
    hf.trigger('inf-target', 0.5, false);
    const hfState = hf.getFlashState('inf-target', {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: Number.POSITIVE_INFINITY,
    });
    expect(hfState.alpha, 'HitFlashController +Infinity flashIntensity fails closed to 0').toBe(0);

    const ss = new ScreenShakeController();
    ss.addTrauma(0.8, 0, 1, false);
    const ssSample = ss.sample({
      ...DEFAULT_ACCESSIBILITY,
      shakeEnabled: true,
      shakeIntensity: Number.POSITIVE_INFINITY,
    });
    expect(ssSample.offsetX, 'ScreenShakeController +Infinity shakeIntensity fails closed X').toBe(0);
    expect(ssSample.offsetY, 'ScreenShakeController +Infinity shakeIntensity fails closed Y').toBe(0);
  });

  it('[Audit R4 R3] fails closed on NaN/±Infinity flashIntensity in onboarding/hordeVisuals/bossPresentation/turretVisuals and guards ±1e308 coords/clipBounds in ashlingVisuals/hordeSpecialFx/knockbackFeedback', () => {
    const makeStyleRecorder = () => {
      const styles: Array<{ color: number; alpha: number }> = [];
      let fillStyleCalls = 0;
      let drawCalls = 0;
      let nonFiniteCount = 0;
      const check = (...vals: number[]) => {
        for (const v of vals) {
          if (!Number.isFinite(v)) nonFiniteCount += 1;
        }
      };
      const g = {
        fillStyle(color: number, alpha = 1) {
          check(color, alpha);
          fillStyleCalls += 1;
          styles.push({ color, alpha });
          return g;
        },
        lineStyle(w: number, color: number, alpha = 1) {
          check(w, color, alpha);
          return g;
        },
        fillRect(x: number, y: number, w: number, h: number) {
          check(x, y, w, h);
          drawCalls += 1;
          return g;
        },
        fillCircle(x: number, y: number, r: number) {
          check(x, y, r);
          drawCalls += 1;
          return g;
        },
        fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
          check(x0, y0, x1, y1, x2, y2);
          drawCalls += 1;
          return g;
        },
        beginPath() {
          return g;
        },
        moveTo(x: number, y: number) {
          check(x, y);
          return g;
        },
        lineTo(x: number, y: number) {
          check(x, y);
          return g;
        },
        closePath() {
          return g;
        },
        fillPath() {
          drawCalls += 1;
          return g;
        },
        strokePath() {
          drawCalls += 1;
          return g;
        },
      };
      return {
        g,
        styles,
        getFillStyleCalls: () => fillStyleCalls,
        getDrawCalls: () => drawCalls,
        getNonFiniteCount: () => nonFiniteCount,
      };
    };

    // 1. Scope1-P1-2: onboardingFlow + onboardingTouchRenderer fail closed on NaN / +Infinity (matching Flash-OFF)
    const flow = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });
    const viewOff = flow.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 333,
      flashEnabled: false,
      flashIntensity: 0,
    });
    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const viewBad = flow.getViewState({
        phase: 'combat',
        isTouchMode: true,
        visualTimeMs: 333,
        flashEnabled: true,
        flashIntensity: badFlash,
      });
      expect(viewBad.pulseAlpha, `onboardingFlow pulseAlpha bad=${String(badFlash)}`).toBe(
        viewOff.pulseAlpha,
      );
      expect(viewBad.aimGuideOffset, `onboardingFlow aimGuideOffset bad=${String(badFlash)}`).toBe(
        viewOff.aimGuideOffset,
      );

      const coolOff = makeStyleRecorder();
      drawTouchCoolPad(coolOff.g, {
        active: true,
        overheated: true,
        heatRatio: 0.9,
        flashEnabled: false,
        flashIntensity: 0,
      });
      const coolBad = makeStyleRecorder();
      drawTouchCoolPad(coolBad.g, {
        active: true,
        overheated: true,
        heatRatio: 0.9,
        flashEnabled: true,
        flashIntensity: badFlash,
      });
      expect(coolBad.styles, `drawTouchCoolPad bad=${String(badFlash)} matches Flash-OFF`).toEqual(
        coolOff.styles,
      );

      const cueOff = makeStyleRecorder();
      drawOnboardingCue(cueOff.g, {
        view: viewOff,
        bossBarActive: false,
        flashEnabled: false,
        flashIntensity: 0,
      });
      const cueBad = makeStyleRecorder();
      drawOnboardingCue(cueBad.g, {
        view: viewOff,
        bossBarActive: false,
        flashEnabled: true,
        flashIntensity: badFlash,
      });
      expect(cueBad.styles, `drawOnboardingCue bad=${String(badFlash)} matches Flash-OFF`).toEqual(
        cueOff.styles,
      );

      const tetherOff = makeStyleRecorder();
      drawTouchAimTether(tetherOff.g, { x: 240, y: 600, aimX: 240, aimY: 540 }, false, 0);
      const tetherBad = makeStyleRecorder();
      drawTouchAimTether(tetherBad.g, { x: 240, y: 600, aimX: 240, aimY: 540 }, true, badFlash);
      expect(
        tetherBad.styles,
        `drawTouchAimTether bad=${String(badFlash)} matches Flash-OFF`,
      ).toEqual(tetherOff.styles);
    }

    // 2. Scope1-P1-3: computeHorizonHordeState fails closed on NaN / ±Infinity
    const horizonOff = computeHorizonHordeState({
      remainingReserve: 40,
      farFieldActiveCount: 18,
      visualTimeMs: 400,
      roadLeft: 50,
      roadRight: 490,
      horizonY: 66,
      flashEnabled: false,
      flashIntensity: 0,
    });
    const offEyeAlphas = horizonOff.silhouettes
      .slice(0, horizonOff.silhouetteCount)
      .map((s) => s.eyeGlowAlpha);
    expect(horizonOff.silhouetteCount).toBeGreaterThan(0);
    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const horizonBad = computeHorizonHordeState({
        remainingReserve: 40,
        farFieldActiveCount: 18,
        visualTimeMs: 400,
        roadLeft: 50,
        roadRight: 490,
        horizonY: 66,
        flashEnabled: true,
        flashIntensity: badFlash,
      });
      const badEyeAlphas = horizonBad.silhouettes
        .slice(0, horizonBad.silhouetteCount)
        .map((s) => s.eyeGlowAlpha);
      expect(badEyeAlphas, `computeHorizonHordeState eyeGlowAlpha bad=${String(badFlash)}`).toEqual(
        offEyeAlphas,
      );
    }

    // 3. Scope1-P1-4: BossPresentationController fails closed on NaN / ±Infinity across update / syncAccessibility / onPhaseChange
    const bossWarnInput = {
      tide: 5,
      tideTick: 60,
      pendingSpawns: [
        {
          spawnAtTick: 120,
          laneX: 270,
          spec: { isBoss: true, name: '铁脊重械', tidebringerId: 'ironspine-warden' },
        },
      ],
      activeBoss: null,
      roadLeft: 50,
      roadRight: 490,
      visualTimeMs: 1000,
    };
    const bossActiveInput = {
      ...bossWarnInput,
      tideTick: 125,
      pendingSpawns: [],
      activeBoss: {
        id: 1,
        name: '铁脊重械',
        x: 270,
        y: 220,
        radius: 28.5,
        hp: 600,
        maxHp: 1000,
        shield: 0,
        maxShield: 0,
        formIndex: 1,
        tidebringerId: 'ironspine-warden',
      },
    };
    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const bp = new BossPresentationController();
      const badA11y = { flashEnabled: true, flashIntensity: badFlash };
      const stUpdate = bp.update(bossWarnInput, 16.67, badA11y);
      expect(stUpdate.warning.warningActive).toBe(true);
      expect(stUpdate.warning.edgeIsSteady, `bp.update steady bad=${String(badFlash)}`).toBe(true);

      const stSync = bp.syncAccessibility(badA11y);
      expect(stSync.warning.edgeIsSteady, `bp.syncAccessibility steady bad=${String(badFlash)}`).toBe(
        true,
      );

      bp.update(bossActiveInput, 16.67, badA11y);
      const barShift = bp.onPhaseChange(1, 2, badA11y, 'ironspine-warden');
      expect(barShift.phaseFlashIsSteady, `bp.onPhaseChange steady bad=${String(badFlash)}`).toBe(
        true,
      );
    }
    // Omitted flashIntensity still defaults cleanly to Flash-ON 1.0 when flashEnabled is undefined/true
    const bpDefault = new BossPresentationController();
    const stDefault = bpDefault.update(bossWarnInput, 16.67);
    expect(stDefault.warning.warningActive).toBe(true);
    expect(stDefault.warning.edgeIsSteady).toBe(false);

    // 4. Scope1-P2: turretVisuals effectiveFlash fails closed on NaN / +Infinity
    const clip = { minX: 50, maxX: 490, minY: 74, maxY: 820 };
    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const barrelOff = makeStyleRecorder();
      drawTurretBarrelProfile(barrelOff.g, 270, 810, -Math.PI / 2, 0, 'pierce_slug', 0.9, false, false, 0);
      const barrelBad = makeStyleRecorder();
      drawTurretBarrelProfile(barrelBad.g, 270, 810, -Math.PI / 2, 0, 'pierce_slug', 0.9, false, true, badFlash);
      expect(barrelBad.styles, `drawTurretBarrelProfile bad=${String(badFlash)}`).toEqual(
        barrelOff.styles,
      );

      const burnOff = makeStyleRecorder();
      drawBurnZone(burnOff.g, { x: 270, y: 400, radius: 36, remainingTicks: 60, maxTicks: 120 }, false, 0, 200, clip);
      const burnBad = makeStyleRecorder();
      drawBurnZone(burnBad.g, { x: 270, y: 400, radius: 36, remainingTicks: 60, maxTicks: 120 }, true, badFlash, 200, clip);
      expect(burnBad.styles, `drawBurnZone bad=${String(badFlash)}`).toEqual(burnOff.styles);
    }

    // 5. Scope1-P2: ashlingVisuals fillStarPolyFast / fillThickLineFast / pools reject ±1e308 inputs cleanly
    const ashRec = makeStyleRecorder();
    const hugeStarVerts = new Float64Array([-1e308, 0, 1e308, 0, 270, 400]);
    fillStarPolyFast(ashRec.g, 270, 400, hugeStarVerts, 3, clip);
    fillStarPolyFast(ashRec.g, 1e308, 400, new Float64Array([200, 300, 300, 300, 250, 400]), 3, clip);
    fillThickLineFast(ashRec.g, -1e308, 0, 1e308, 0, 4, 0xffffff, 0.8, clip);
    fillThickLineFast(ashRec.g, 200, 300, 250, 300, 1e308, 0xffffff, 0.8, clip);
    expect(ashRec.getDrawCalls(), 'ashlingVisuals ±1e308 fillStarPolyFast/fillThickLineFast 0 draws').toBe(0);
    expect(ashRec.getNonFiniteCount(), 'ashlingVisuals ±1e308 0 non-finite').toBe(0);

    const shatterPool = new AshlingShieldShatterPool();
    shatterPool.triggerShieldShatter(1e308, 300, 20);
    shatterPool.triggerShieldShatter(200, -1e308, 20);
    shatterPool.triggerShieldShatter(200, 300, 1e308);
    shatterPool.triggerShieldShatter(200, 300, Number.NaN);
    shatterPool.triggerShieldShatter(200, 300, 0);
    expect(shatterPool.isActive(), 'AshlingShieldShatterPool rejects ±1e308, NaN, and <= 0 radius').toBe(false);

    // Scope1-P2: BossPresentationController.syncAccessibility({ flashEnabled: false, flashIntensity: 1 })
    // preserves lastFlashIntensity = 1 so a subsequent onPhaseChange(1, 2, { flashEnabled: true }) stays Flash-ON,
    // while non-finite flashIntensity still fails closed to 0.
    const bpPreserve = new BossPresentationController();
    bpPreserve.update(bossActiveInput, 16.67, { flashEnabled: true, flashIntensity: 1 });
    bpPreserve.syncAccessibility({ flashEnabled: false, flashIntensity: 1 });
    const barAfterReenable = bpPreserve.onPhaseChange(
      1,
      2,
      { flashEnabled: true, flashIntensity: undefined as unknown as number },
      'ironspine-warden',
    );
    expect(
      barAfterReenable.phaseFlashIsSteady,
      'syncAccessibility(false, 1) preserves lastFlashIntensity=1 for subsequent flashEnabled=true',
    ).toBe(false);

    const collapsePool = new AshlingAuraCollapsePool();
    collapsePool.triggerAuraCollapse(1e308, 300, 80);
    collapsePool.triggerAuraCollapse(200, -1e308, 80);
    collapsePool.triggerAuraCollapse(200, 300, 1e308);
    expect(collapsePool.isActive(), 'AshlingAuraCollapsePool rejects ±1e308').toBe(false);

    // 6. Scope2-5: HordeSpecialFxController rejects ±1e308 coordinates/radii cleanly (prevents NaN lerp)
    const hfx = new HordeSpecialFxController();
    hfx.triggerSpitterAttack(-1e308, 0, 1e308, 0, DEFAULT_ACCESSIBILITY);
    hfx.triggerSplitterRupture(1e308, 300, 20, DEFAULT_ACCESSIBILITY);
    hfx.triggerSplitterRupture(200, 300, 1e308, DEFAULT_ACCESSIBILITY);
    hfx.triggerVolatileDetonation(-1e308, 300, 20, DEFAULT_ACCESSIBILITY, 10);
    hfx.triggerVolatileDetonation(200, 300, 1e308, DEFAULT_ACCESSIBILITY, 10);
    hfx.triggerEnrageIgnition(1e308, 300, 20, DEFAULT_ACCESSIBILITY);
    hfx.triggerEnrageIgnition(200, 300, 1e308, DEFAULT_ACCESSIBILITY);
    expect(hfx.isActive(), 'HordeSpecialFxController rejects ±1e308 coords/radii').toBe(false);

    // 7. Scope2-6: KnockbackAfterimagePool.render emits 0 fillStyle calls on ±1e308 clipBounds
    const kbPool = new KnockbackAfterimagePool();
    kbPool.recordKnockback({
      fromX: 250,
      fromY: 420,
      toX: 250,
      toY: 380,
      radius: 16,
      isBoss: false,
      isCrit: true,
      isRedline: true,
    });
    expect(kbPool.activeCount).toBe(1);
    const kbRec = makeStyleRecorder();
    kbPool.render(kbRec.g, { minX: -1e308, maxX: 1e308, minY: -1e308, maxY: 1e308 }, DEFAULT_ACCESSIBILITY);
    expect(kbRec.getFillStyleCalls(), 'KnockbackAfterimagePool huge clipBounds emits 0 fillStyle calls').toBe(0);
    expect(kbRec.getDrawCalls(), 'KnockbackAfterimagePool huge clipBounds emits 0 draws').toBe(0);
  });

  it('[Audit R6-1..R6-4] BossPresentation preserves lastFlashIntensity & guards visualTimeMs ±1e308 overflow; normalizeAccessibility & BossDeathFx fail closed on NaN/±Infinity', () => {
    // R6-1: BossPresentationController.update() & onPhaseChange() must NOT clobber lastFlashIntensity to 0 on Flash-OFF
    const bossActiveInput = {
      tide: 5,
      tideTick: 125,
      pendingSpawns: [],
      activeBoss: {
        id: 1,
        name: '铁脊重械',
        x: 270,
        y: 220,
        radius: 28.5,
        hp: 600,
        maxHp: 1000,
        shield: 0,
        maxShield: 0,
        formIndex: 1,
        tidebringerId: 'ironspine-warden',
      },
      roadLeft: 50,
      roadRight: 490,
      visualTimeMs: 1000,
    };
    const bp1 = new BossPresentationController();
    bp1.update(bossActiveInput, 16.67, { flashEnabled: false, flashIntensity: 1 });
    const barAfterUpdateOff = bp1.onPhaseChange(
      1,
      2,
      { flashEnabled: true, flashIntensity: undefined as unknown as number },
      'ironspine-warden',
    );
    expect(
      barAfterUpdateOff.phaseFlashIsSteady,
      'R6-1a: update(false, 1) must preserve lastFlashIntensity=1 for subsequent onPhaseChange(true)',
    ).toBe(false);

    const bp2 = new BossPresentationController();
    bp2.update(bossActiveInput, 16.67, { flashEnabled: true, flashIntensity: 1 });
    bp2.onPhaseChange(1, 2, { flashEnabled: false, flashIntensity: 1 }, 'ironspine-warden');
    const barAfterShiftOff = bp2.onPhaseChange(
      2,
      3,
      { flashEnabled: true, flashIntensity: undefined as unknown as number },
      'ironspine-warden',
    );
    expect(
      barAfterShiftOff.phaseFlashIsSteady,
      'R6-1b: onPhaseChange(false, 1) must preserve lastFlashIntensity=1 for subsequent onPhaseChange(true)',
    ).toBe(false);

    // R6-2: BossPresentationController.update() guards visualTimeMs delta overflow (1e308 - (-1e308) -> +Infinity)
    const bpOverflow = new BossPresentationController();
    const warnBase = {
      tide: 5,
      tideTick: 60,
      pendingSpawns: [
        {
          spawnAtTick: 120,
          laneX: 270,
          spec: { isBoss: true, name: '铁脊重械', tidebringerId: 'ironspine-warden' },
        },
      ],
      activeBoss: null,
      roadLeft: 50,
      roadRight: 490,
    };
    bpOverflow.update({ ...warnBase, visualTimeMs: -1e308 }, undefined, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    bpOverflow.update({ ...warnBase, visualTimeMs: 1e308 }, undefined, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    const stAfterOverflow = bpOverflow.update(warnBase, undefined, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(
      Number.isFinite(stAfterOverflow.warning.edgePulseAlpha),
      'R6-2: edgePulseAlpha stays finite after ±1e308 visualTimeMs delta',
    ).toBe(true);
    expect(
      Number.isFinite(stAfterOverflow.warning.chevronPhase),
      'R6-2: chevronPhase stays finite after ±1e308 visualTimeMs delta',
    ).toBe(true);

    // R6-4: normalizeAccessibility & BossDeathFxController fail closed to 0 on NaN / ±Infinity
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const n1 = normalizeAccessibility({
        shakeEnabled: true,
        shakeIntensity: bad,
        flashEnabled: true,
        flashIntensity: bad,
      });
      expect(n1.shakeIntensity, `R6-4a: normalizeAccessibility shake bad=${String(bad)}`).toBe(0);
      expect(n1.flashIntensity, `R6-4a: normalizeAccessibility flash bad=${String(bad)}`).toBe(0);

      const nBase = normalizeAccessibility(undefined, {
        shakeEnabled: true,
        shakeIntensity: bad,
        flashEnabled: true,
        flashIntensity: bad,
      });
      expect(nBase.shakeIntensity, `R6-4b: normalizeAccessibility base shake bad=${String(bad)}`).toBe(0);
      expect(nBase.flashIntensity, `R6-4b: normalizeAccessibility base flash bad=${String(bad)}`).toBe(0);

      const deathFx = new BossDeathFxController();
      const badAcc = {
        shakeEnabled: true,
        shakeIntensity: bad,
        flashEnabled: true,
        flashIntensity: bad,
      };
      deathFx.triggerBossDeath(
        270,
        380,
        44,
        { left: 50, right: 490, top: 74, bottom: 820 },
        42,
        badAcc,
      );
      const fb = deathFx.update(16, badAcc);
      expect(fb.coreGlowAlpha, `R6-4c: BossDeathFx coreGlowAlpha bad=${String(bad)}`).toBe(0);
      expect(fb.shakeImpulse, `R6-4c: BossDeathFx shakeImpulse bad=${String(bad)}`).toBe(0);
      const fbSync = deathFx.syncAccessibility(badAcc);
      expect(fbSync.coreGlowAlpha, `R6-4d: BossDeathFx syncAccessibility bad=${String(bad)}`).toBe(0);
    }
  });

  it('[Audit R8 P1-1] bounds extreme 1e308 coords/radius/roadBounds/timestamps and repeated 1e308 dtMs in BossDeathFxController', () => {
    // R8-P1-1a: BossDeathFxController.triggerBossDeath rejects/caps extreme 1e308 coords, visualRadius, and roadBounds
    const fxCoords = new BossDeathFxController();
    fxCoords.triggerBossDeath(
      1.5e308,
      1.7e308,
      1e308,
      { left: 50, right: 490, top: 74, bottom: 820 },
      77,
      DEFAULT_ACCESSIBILITY,
    );
    // Advance past stage 2 (triggerAtMs=265) where safeX + safeRadius*0.52 would overflow to +Infinity
    const fbCoords = fxCoords.update(300, DEFAULT_ACCESSIBILITY);
    expect(Number.isFinite(fbCoords.triggeredBlastX), 'R8-P1-1a: triggeredBlastX finite').toBe(true);
    expect(Number.isFinite(fbCoords.triggeredBlastY), 'R8-P1-1a: triggeredBlastY finite').toBe(true);
    expect(Number.isFinite(fbCoords.coreGlowX), 'R8-P1-1a: coreGlowX finite').toBe(true);
    expect(Number.isFinite(fbCoords.coreGlowY), 'R8-P1-1a: coreGlowY finite').toBe(true);
    for (const blast of fxCoords.getActiveExplosionsView()) {
      expect(Number.isFinite(blast.x), 'R8-P1-1a: blast.x finite').toBe(true);
      expect(Number.isFinite(blast.y), 'R8-P1-1a: blast.y finite').toBe(true);
    }
    for (const ring of fxCoords.getActiveRingsView()) {
      expect(Number.isFinite(ring.x), 'R8-P1-1a: ring.x finite').toBe(true);
      expect(Number.isFinite(ring.y), 'R8-P1-1a: ring.y finite').toBe(true);
    }

    // R8-P1-1b: BossDeathFxController.update() caps stage.triggerAtMs and saturates sequenceElapsedMs across repeated 1e308 dtMs
    const fxHugeTs = new BossDeathFxController();
    fxHugeTs.triggerBossDeath(
      270,
      380,
      40,
      { left: 50, right: 490, top: 74, bottom: 820 },
      78,
      DEFAULT_ACCESSIBILITY,
      { detonationTimestampsMs: [0, 1.5e308] },
    );
    fxHugeTs.update(1e308, DEFAULT_ACCESSIBILITY);
    const fbHugeTs = fxHugeTs.update(1e308, DEFAULT_ACCESSIBILITY);
    expect(
      Number.isFinite(fxHugeTs.getSequenceElapsedMs()),
      'R8-P1-1b: sequenceElapsedMs stays finite after repeated 1e308 updates',
    ).toBe(true);
    expect(
      fxHugeTs.isActive(),
      'R8-P1-1b: sequence completes cleanly even with huge detonationTimestampsMs',
    ).toBe(false);
    expect(Number.isFinite(fbHugeTs.coreGlowAlpha), 'R8-P1-1b: coreGlowAlpha finite').toBe(true);
  });

  it('[Audit R8 P1-2] guards (roadLeft + roadRight) * 0.5 overflow on 1e308 road bounds in BossPresentationController', () => {
    const bpRoad = new BossPresentationController();
    bpRoad.update(
      {
        tide: 1,
        tideTick: 0,
        pendingSpawns: [],
        activeBoss: null,
        roadLeft: 50,
        roadRight: 490,
        visualTimeMs: 0,
      },
      16,
    );
    const stRoad = bpRoad.update(
      {
        tide: 2,
        tideTick: 0,
        pendingSpawns: [],
        activeBoss: null,
        roadLeft: 1e308,
        roadRight: 1.5e308,
        visualTimeMs: 16,
      },
      16,
    );
    expect(
      Number.isFinite(stRoad.warning.corridorLaneX),
      'R8-P1-2: corridorLaneX stays finite on 1e308 roadLeft/roadRight',
    ).toBe(true);
    expect(
      stRoad.warning.corridorLaneX,
      'R8-P1-2: corridorLaneX falls back cleanly to default road center (270)',
    ).toBe(270);
  });

  it('[Audit R8 P2-2] uses finite Math.atan2 unit direction instead of (0, 0) in drawDeliveryProjectile when Math.hypot(vx, vy) overflows', () => {
    const recordTris = () => {
      const tris: number[][] = [];
      let nonFinite = 0;
      const g = {
        fillStyle: () => {},
        lineStyle: () => {},
        fillRect: (...args: number[]) => {
          for (const a of args) if (!Number.isFinite(a)) nonFinite += 1;
        },
        fillTriangle: (...args: number[]) => {
          for (const a of args) if (!Number.isFinite(a)) nonFinite += 1;
          tris.push(args);
        },
        fillCircle: (...args: number[]) => {
          for (const a of args) if (!Number.isFinite(a)) nonFinite += 1;
        },
        strokeCircle: () => {},
        fillEllipse: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        closePath: () => {},
        fillPath: () => {},
        strokePath: () => {},
      };
      return { g, tris, getNonFinite: () => nonFinite };
    };
    const recUnitDiag = recordTris();
    drawDeliveryProjectile(
      recUnitDiag.g as never,
      {
        x: 270,
        y: 500,
        vx: Math.SQRT1_2,
        vy: Math.SQRT1_2,
        radius: 5,
        delivery: 'rapid_stream',
      },
      true,
      1,
      1000,
    );
    const recOverflow = recordTris();
    drawDeliveryProjectile(
      recOverflow.g as never,
      {
        x: 270,
        y: 500,
        vx: 1.5e308,
        vy: 1.5e308,
        radius: 5,
        delivery: 'rapid_stream',
      },
      true,
      1,
      1000,
    );
    expect(recOverflow.getNonFinite(), 'R8-P2-2: zero non-finite args').toBe(0);
    expect(
      recOverflow.tris,
      'R8-P2-2: overflowing vx/vy=1.5e308 preserves exact Math.atan2 diagonal unit direction without collapsing to (0,0)',
    ).toEqual(recUnitDiag.tris);
  });

  it('[Audit R9 P1-1] bounds extreme 1e308 inputs in computePartingVisualOffsetX, computeBossVisualRadius, and computeBossWalkInRenderY', () => {
    const off1 = computePartingVisualOffsetX(Number.NaN, 200, false, Number.NaN, 1, 1e308, 1.5e308, 17);
    const off2 = computePartingVisualOffsetX(1.25e308, 200, false, 1.25e308, 1, 1e308, 1.5e308, 1e308);
    const off3 = computePartingVisualOffsetX(Number.NaN, 200, false, Number.NaN, 1, 1e308, 1.5e308, 1e308);
    expect(Number.isFinite(off1), `R9-P1-1a: off1 must be finite, got ${String(off1)}`).toBe(true);
    expect(Number.isFinite(off2), `R9-P1-1b: off2 must be finite, got ${String(off2)}`).toBe(true);
    expect(Number.isFinite(off3), `R9-P1-1c: off3 must be finite, got ${String(off3)}`).toBe(true);
    expect(Math.abs(off1)).toBeLessThanOrEqual(500);
    expect(Math.abs(off2)).toBeLessThanOrEqual(500);
    expect(Math.abs(off3)).toBeLessThanOrEqual(500);

    const visR = computeBossVisualRadius(1e308);
    expect(Number.isFinite(visR) && visR <= 1e4, `R9-P1-1d: computeBossVisualRadius(1e308) capped <= 1e4, got ${visR}`).toBe(true);

    const walkIn = computeBossWalkInRenderY(1e308, 1e308, 1e308);
    expect(Number.isFinite(walkIn.renderY) && Math.abs(walkIn.renderY) <= 1e6, `R9-P1-1e: renderY bounded <= 1e6, got ${walkIn.renderY}`).toBe(true);
    expect(walkIn.fullyInFrame, 'R9-P1-1f: extreme positive simY must not deadlock walkInWarning with fullyInFrame=false').toBe(true);
    expect(walkIn.entryProgress).toBe(1);
  });

  it('[Audit R9 P1-3] prevents ±1e308 roadWidth=Infinity collapse in computeHorizonHordeState', () => {
    const h = computeHorizonHordeState({
      remainingReserve: 80,
      farFieldActiveCount: 0,
      visualTimeMs: 0,
      roadLeft: -1e308,
      roadRight: 1e308,
      horizonY: 66,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(h.dustPuffCount).toBeGreaterThan(0);
    expect(h.silhouetteCount).toBeGreaterThan(0);
    const puffXs = new Set<number>();
    for (let i = 0; i < h.dustPuffCount; i += 1) {
      const p = h.dustPuffs[i]!;
      expect(Number.isFinite(p.x) && p.x >= 50 && p.x <= 490, `R9-P1-3: puff[${i}].x in [50,490], got ${p.x}`).toBe(true);
      puffXs.add(Math.round(p.x * 10));
    }
    expect(puffXs.size, 'R9-P1-3: dust puffs spread across road rather than collapsing to single x').toBeGreaterThan(3);
    const silXs = new Set<number>();
    for (let i = 0; i < h.silhouetteCount; i += 1) {
      const s = h.silhouettes[i]!;
      expect(Number.isFinite(s.x) && s.x >= 50 && s.x <= 490, `R9-P1-3: sil[${i}].x in [50,490], got ${s.x}`).toBe(true);
      silXs.add(Math.round(s.x * 10));
    }
    expect(silXs.size, 'R9-P1-3: silhouettes spread across road rather than collapsing to single x').toBeGreaterThan(5);
  });

  it('[Audit R9 P2-2] prevents corridorMidX overflow in DamageNumberPool.projectToCorridorFlankX', () => {
    const pool = new DamageNumberPool({ maxActive: 16 });
    pool.setBounds({ left: 0, right: 1.7e308, top: 74, bottom: 820 });
    pool.setCorridorExclusion(1e308, 1.5e308);
    pool.spawn({ x: 1.49e308, y: 300, damage: 42, isCrit: false, armorMitigated: false });
    const view = pool.getActiveView();
    expect(view.length).toBe(1);
    expect(
      Number.isFinite(view[0]!.x) && Math.abs(view[0]!.x) <= 1e6,
      'R9-P2-2: extreme 1e308 bounds/corridor stay finite and clamped within safe [-1e6, 1e6] coordinate space',
    ).toBe(true);

    // Within clamped coordinate space, right-side originX inside corridor projects strictly to right flank
    const poolFlank = new DamageNumberPool({ maxActive: 16 });
    poolFlank.setBounds({ left: 0, right: 900_000, top: 74, bottom: 820 });
    poolFlank.setCorridorExclusion(400_000, 800_000);
    poolFlank.spawn({ x: 790_000, y: 300, damage: 42, isCrit: false, armorMitigated: false });
    const flankView = poolFlank.getActiveView();
    expect(flankView.length).toBe(1);
    expect(
      flankView[0]!.x,
      'R9-P2-2: right-side originX=790_000 in [400_000, 800_000] corridor projects to right flank (>= 800_000)',
    ).toBeGreaterThanOrEqual(800_000);
  });

  describe('[Audit R11-B] P1/P2 Render Hardening Regression Suite', () => {
    function makeAuditGraphicsSpy() {
      const fills: Array<{ color: number; alpha: number }> = [];
      const rects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
      const tris: Array<{ coords: number[]; color: number; alpha: number }> = [];
      let currentColor = 0;
      let currentAlpha = 1;
      let nonFiniteCalls = 0;
      let totalDrawCalls = 0;
      const checkArgs = (args: number[]) => {
        for (const a of args) {
          if (!Number.isFinite(a)) nonFiniteCalls += 1;
        }
      };
      const g = {
        fillStyle: (color: number, alpha = 1) => {
          checkArgs([color, alpha]);
          currentColor = color;
          currentAlpha = alpha;
          fills.push({ color, alpha });
        },
        lineStyle: (w: number, color: number, alpha = 1) => {
          checkArgs([w, color, alpha]);
        },
        fillRect: (x: number, y: number, w: number, h: number) => {
          checkArgs([x, y, w, h]);
          totalDrawCalls += 1;
          rects.push({ x, y, w, h, color: currentColor, alpha: currentAlpha });
        },
        fillTriangle: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => {
          checkArgs([x0, y0, x1, y1, x2, y2]);
          totalDrawCalls += 1;
          tris.push({ coords: [x0, y0, x1, y1, x2, y2], color: currentColor, alpha: currentAlpha });
        },
        fillCircle: (x: number, y: number, r: number) => {
          checkArgs([x, y, r]);
          totalDrawCalls += 1;
        },
        strokeCircle: (x: number, y: number, r: number) => {
          checkArgs([x, y, r]);
          totalDrawCalls += 1;
        },
        fillEllipse: (x: number, y: number, w: number, h: number) => {
          checkArgs([x, y, w, h]);
          totalDrawCalls += 1;
        },
        beginPath: () => {},
        moveTo: (x: number, y: number) => {
          checkArgs([x, y]);
        },
        lineTo: (x: number, y: number) => {
          checkArgs([x, y]);
        },
        closePath: () => {},
        fillPath: () => {
          totalDrawCalls += 1;
        },
        strokePath: () => {
          totalDrawCalls += 1;
        },
        fillPoints: (pts: ReadonlyArray<{ x: number; y: number }>) => {
          for (const p of pts) checkArgs([p.x, p.y]);
          totalDrawCalls += 1;
        },
      };
      return {
        g,
        fills,
        rects,
        tris,
        getNonFiniteCalls: () => nonFiniteCalls,
        getTotalDrawCalls: () => totalDrawCalls,
      };
    }

    it('[R11-B P1-1] guards timeSec overflow, null/extreme coords, and invalid bounds in cardFaceVisuals', () => {
      const bounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };

      // 1. drawVacuumSlipstreamLane: timeSec = Number.MAX_VALUE must NOT overflow timeSec * 1.15 -> +Inf -> NaN
      const recZeroTime = makeAuditGraphicsSpy();
      const recMaxTime = makeAuditGraphicsSpy();
      drawVacuumSlipstreamLane(recZeroTime.g as never, {
        x0: 160,
        y0: 220,
        x1: 360,
        y1: 580,
        halfWidthPx: 28,
        remainingRatio: 0.9,
        timeSec: 0,
        flashEnabled: true,
        flashIntensity: 0.8,
      });
      drawVacuumSlipstreamLane(recMaxTime.g as never, {
        x0: 160,
        y0: 220,
        x1: 360,
        y1: 580,
        halfWidthPx: 28,
        remainingRatio: 0.9,
        timeSec: Number.MAX_VALUE,
        flashEnabled: true,
        flashIntensity: 0.8,
      });
      expect(recMaxTime.getTotalDrawCalls(), 'R11-B P1-1a: valid geometry still renders').toBeGreaterThan(0);
      expect(recMaxTime.getNonFiniteCalls(), 'R11-B P1-1a: zero non-finite vertices for timeSec=MAX_VALUE').toBe(0);
      expect(recMaxTime.tris, 'R11-B P1-1a: timeSec=MAX_VALUE matches safe fallback timeSec=0').toEqual(
        recZeroTime.tris,
      );

      // 2. Null g / null opts must not throw
      expect(() =>
        drawVacuumSlipstreamLane(null as never, {
          x0: 160,
          y0: 220,
          x1: 360,
          y1: 580,
          halfWidthPx: 24,
          flashEnabled: false,
          flashIntensity: 0,
        }),
      ).not.toThrow();
      expect(() => drawVacuumSlipstreamLane(makeAuditGraphicsSpy().g as never, null as never)).not.toThrow();
      expect(() =>
        drawPainShackleTether(null as never, 160, 220, 360, 580, 0.5, 0.2, {
          flashEnabled: false,
          flashIntensity: 0,
        }),
      ).not.toThrow();
      expect(() =>
        drawPainShackleTether(makeAuditGraphicsSpy().g as never, 160, 220, 360, 580, 0.5, 0.2, null as never),
      ).not.toThrow();

      // 3. Extreme ±1e308 coords, huge halfWidthPx, and >1e6 bounds fail closed with 0 draws & 0 NaNs
      const recBadLane = makeAuditGraphicsSpy();
      drawVacuumSlipstreamLane(recBadLane.g as never, {
        x0: -1e308,
        y0: 200,
        x1: 1e308,
        y1: 400,
        halfWidthPx: 24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      });
      drawVacuumSlipstreamLane(recBadLane.g as never, {
        x0: 160,
        y0: 200,
        x1: 360,
        y1: 400,
        halfWidthPx: 1e308,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      });
      drawVacuumSlipstreamLane(recBadLane.g as never, {
        x0: 160,
        y0: 200,
        x1: 360,
        y1: 400,
        halfWidthPx: 24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds: { minX: -1e308, maxX: 1e308, minY: 74, maxY: 820 },
      });
      expect(recBadLane.getTotalDrawCalls(), 'R11-B P1-1b: extreme lane inputs draw 0 ops').toBe(0);
      expect(recBadLane.getNonFiniteCalls(), 'R11-B P1-1b: extreme lane inputs emit 0 NaN').toBe(0);

      const recBadTether = makeAuditGraphicsSpy();
      drawPainShackleTether(recBadTether.g as never, -1e308, 200, 1e308, 400, 0.5, 0.2, {
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: bounds,
      });
      drawPainShackleTether(recBadTether.g as never, 160, 200, 360, 400, 0.5, 0.2, {
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: { minX: -1e308, maxX: 1e308, minY: 74, maxY: 820 },
      });
      expect(recBadTether.getTotalDrawCalls(), 'R11-B P1-1c: extreme tether inputs draw 0 ops').toBe(0);
      expect(recBadTether.getNonFiniteCalls(), 'R11-B P1-1c: extreme tether inputs emit 0 NaN').toBe(0);

      // 3b. drawArcChainBolt null/extreme coords and >1e6 clipBounds fail closed cleanly
      const recBadArc = makeAuditGraphicsSpy();
      expect(() =>
        drawArcChainBolt(null as never, 160, 200, 360, 400, {
          alpha: 0.9,
          seed: 1,
          viaPylon: false,
          flashEnabled: true,
          flashIntensity: 1,
        }),
      ).not.toThrow();
      expect(() => drawArcChainBolt(recBadArc.g as never, 160, 200, 360, 400, null as never)).not.toThrow();
      drawArcChainBolt(recBadArc.g as never, -1e308, 200, 1e308, 400, {
        alpha: 0.9,
        seed: 1,
        viaPylon: false,
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: bounds,
      });
      drawArcChainBolt(recBadArc.g as never, 160, 200, 360, 400, {
        alpha: 0.9,
        seed: 1,
        viaPylon: false,
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: { minX: -1e308, maxX: 1e308, minY: 74, maxY: 820 },
      });
      expect(recBadArc.getTotalDrawCalls(), 'R11-B P1-1c2: extreme arc inputs draw 0 ops').toBe(0);
      expect(recBadArc.getNonFiniteCalls(), 'R11-B P1-1c2: extreme arc inputs emit 0 NaN').toBe(0);

      // 4. Inverted finite bounds (<=1e6) preserve existing test contract (still clipped inside [50,490]x[74,820])
      const recInv = makeAuditGraphicsSpy();
      drawVacuumSlipstreamLane(recInv.g as never, {
        x0: 160,
        y0: 220,
        x1: 360,
        y1: 580,
        halfWidthPx: 24,
        flashEnabled: false,
        flashIntensity: 0,
        bounds: { minX: 490, maxX: 50, minY: 820, maxY: 74 },
      });
      expect(recInv.getTotalDrawCalls(), 'R11-B P1-1d: inverted finite bounds still render').toBeGreaterThan(0);
      expect(recInv.getNonFiniteCalls()).toBe(0);
    });

    it('[R11-B P1-2] guards null/non-finite/extreme inputs and narrow viewports in drawAshlingDebutBannerPlate', () => {
      const baseView = {
        active: true,
        alpha: 0.9,
        slideOffsetY: 0,
        ashlingId: 'slag-aegis',
        title: 'TEST',
        cue: 'CUE',
        accentHex: 0x67e8f9,
        steadyAccentHex: 0x5ea3cc,
        plateY: ASHLING_DEBUT_PLATE_BASE_Y,
        plateHeight: ASHLING_DEBUT_PLATE_HEIGHT,
      };

      // Null g / null view must not throw
      expect(() => drawAshlingDebutBannerPlate(null as never, baseView, 540, true, 1)).not.toThrow();
      expect(() =>
        drawAshlingDebutBannerPlate(makeAuditGraphicsSpy().g as never, null as never, 540, true, 1),
      ).not.toThrow();

      // Invalid alpha / plateY / plateHeight emit 0 draw calls
      const badViews = [
        { ...baseView, alpha: Number.NaN },
        { ...baseView, plateY: Number.NaN },
        { ...baseView, plateY: 1e308 },
        { ...baseView, plateHeight: Number.NaN },
        { ...baseView, plateHeight: 0 },
        { ...baseView, plateHeight: -10 },
        { ...baseView, plateHeight: 1e308 },
      ];
      for (const v of badViews) {
        const rec = makeAuditGraphicsSpy();
        drawAshlingDebutBannerPlate(rec.g as never, v, 540, true, 1);
        expect(rec.getTotalDrawCalls(), `R11-B P1-2a: bad view emits 0 rects`).toBe(0);
        expect(rec.getNonFiniteCalls()).toBe(0);
      }

      // Narrow viewports (100px, 150px, 4px) stay strictly inside [0, worldWidth]
      for (const narrowW of [100, 150, 4]) {
        const rec = makeAuditGraphicsSpy();
        drawAshlingDebutBannerPlate(rec.g as never, baseView, narrowW, false, 0);
        expect(rec.rects.length, `R11-B P1-2b: narrow width ${narrowW} renders`).toBeGreaterThanOrEqual(5);
        expect(rec.getNonFiniteCalls()).toBe(0);
        for (const r of rec.rects) {
          expect(r.x, `R11-B P1-2b: rx >= 0 for w=${narrowW}`).toBeGreaterThanOrEqual(0);
          expect(r.x + r.w, `R11-B P1-2b: rx+rw <= ${narrowW}`).toBeLessThanOrEqual(narrowW + 1e-6);
        }
      }

      // Invalid worldWidth (-50, 0, NaN, 1e308) falls back cleanly to 540
      for (const badW of [-50, 0, Number.NaN, 1e308]) {
        const rec = makeAuditGraphicsSpy();
        drawAshlingDebutBannerPlate(rec.g as never, baseView, badW, false, 0);
        expect(rec.rects.length).toBeGreaterThanOrEqual(5);
        expect(rec.getNonFiniteCalls()).toBe(0);
        for (const r of rec.rects) {
          expect(r.x).toBeGreaterThanOrEqual(0);
          expect(r.x + r.w).toBeLessThanOrEqual(540 + 1e-6);
        }
      }
    });

    it('[R11-B P1-3] fails closed on >1e6 flashIntensity/shakeIntensity (1e308/MAX_VALUE -> 0) across all 10 render modules while preserving 2.5 -> 1.0 clamp', () => {
      const extremes = [1e308, Number.MAX_VALUE] as const;

      for (const extreme of extremes) {
        // 1. config.ts: normalizeAccessibility
        const normExt = normalizeAccessibility({
          flashEnabled: true,
          flashIntensity: extreme,
          shakeEnabled: true,
          shakeIntensity: extreme,
        });
        expect(normExt.flashIntensity, `P1-3(1) config flash=${extreme}`).toBe(0);
        expect(normExt.shakeIntensity, `P1-3(1) config shake=${extreme}`).toBe(0);

        // 2. knockbackFeedback.ts: KnockbackAfterimagePool.render
        const kbPool = new KnockbackAfterimagePool();
        kbPool.recordKnockback({ fromX: 270, fromY: 400, toX: 270, toY: 380, radius: 14, isCrit: true });
        const kbClip = { minX: 50, maxX: 490, minY: 74, maxY: 820 };
        const kbOff = makeAuditGraphicsSpy();
        const kbExt = makeAuditGraphicsSpy();
        kbPool.render(kbOff.g as never, kbClip, { shakeEnabled: true, shakeIntensity: 1, flashEnabled: false, flashIntensity: 0 });
        kbPool.render(kbExt.g as never, kbClip, { shakeEnabled: true, shakeIntensity: 1, flashEnabled: true, flashIntensity: extreme });
        expect(kbExt.tris, `P1-3(2) knockbackFeedback flash=${extreme} equals Flash-OFF`).toEqual(kbOff.tris);

        // 3. hitFlash.ts: HitFlashController.getFlashState
        const hf = new HitFlashController();
        hf.trigger('target-1', 0.2, false);
        const hfExt = hf.getFlashState('target-1', {
          shakeEnabled: true,
          shakeIntensity: 1,
          flashEnabled: true,
          flashIntensity: extreme,
        });
        expect(hfExt.alpha, `P1-3(3) hitFlash alpha=${extreme}`).toBe(0);

        // 4. screenShake.ts: ScreenShakeController.sample
        const ss = new ScreenShakeController();
        ss.addTrauma(0.8, 0.5, 0.5, true);
        const ssExt = ss.sample({
          shakeEnabled: true,
          shakeIntensity: extreme,
          flashEnabled: true,
          flashIntensity: 1,
        });
        expect(ssExt.offsetX, `P1-3(4) screenShake offsetX=${extreme}`).toBe(0);
        expect(ssExt.offsetY, `P1-3(4) screenShake offsetY=${extreme}`).toBe(0);
        expect(ssExt.rotationRad, `P1-3(4) screenShake rotationRad=${extreme}`).toBe(0);

        // 5. throttleRedline.ts: flashIntensity & shakeIntensity
        const trExt = resolveThrottleRedlineState(
          {
            heatRatio: 0.96,
            overheated: false,
            visualTimeMs: 250,
            throttleTier: 3,
            shakeEnabled: true,
            shakeIntensity: extreme,
          },
          { flashEnabled: true, flashIntensity: extreme },
        );
        expect(trExt.redlineGlowAlpha, `P1-3(5) throttleRedline flash=${extreme}`).toBe(0);
        expect(trExt.turretJitterX, `P1-3(5) throttleRedline jitterX=${extreme}`).toBe(0);
        expect(trExt.turretJitterY, `P1-3(5) throttleRedline jitterY=${extreme}`).toBe(0);

        // 6. ashlingDebut.ts: drawAshlingDebutBannerPlate
        const debutCtrl = new AshlingDebutBannerController();
        debutCtrl.onTideEntered(2, false);
        debutCtrl.update(200);
        const debutOff = makeAuditGraphicsSpy();
        const debutExt = makeAuditGraphicsSpy();
        drawAshlingDebutBannerPlate(debutOff.g as never, debutCtrl.getViewState(), 540, false, 0);
        drawAshlingDebutBannerPlate(debutExt.g as never, debutCtrl.getViewState(), 540, true, extreme);
        expect(debutExt.rects, `P1-3(6) ashlingDebut flash=${extreme} equals Flash-OFF`).toEqual(debutOff.rects);

        // 7. ashlingVisuals.ts: drawFlareSkitterDetailOverlay
        const ashOff = makeAuditGraphicsSpy();
        const ashExt = makeAuditGraphicsSpy();
        drawFlareSkitterDetailOverlay(ashOff.g as never, 270, 360, 14, false, 0, 1000);
        drawFlareSkitterDetailOverlay(ashExt.g as never, 270, 360, 14, true, extreme, 1000);
        expect(ashExt.tris, `P1-3(7) ashlingVisuals flash=${extreme} equals Flash-OFF`).toEqual(ashOff.tris);
        expect(ashExt.fills, `P1-3(7) ashlingVisuals fills=${extreme} equals Flash-OFF`).toEqual(ashOff.fills);

        // 8. turretVisuals.ts: drawTurretBarrelProfile
        const turOff = makeAuditGraphicsSpy();
        const turExt = makeAuditGraphicsSpy();
        drawTurretBarrelProfile(turOff.g as never, 270, 820, -Math.PI / 2, 1, 'pierce_slug', 0.8, true, false, 0);
        drawTurretBarrelProfile(turExt.g as never, 270, 820, -Math.PI / 2, 1, 'pierce_slug', 0.8, true, true, extreme);
        expect(turExt.fills, `P1-3(8) turretVisuals flash=${extreme} equals Flash-OFF`).toEqual(turOff.fills);

        // 9. hordeSpecialFx.ts: resolveFlashIntensity (Controller) & resolveEffectiveFlash (fillBulwarkAuraVisualTone)
        const hfx = new HordeSpecialFxController();
        hfx.triggerVolatileDetonation(
          270,
          360,
          48,
          {
            shakeEnabled: true,
            shakeIntensity: 1,
            flashEnabled: true,
            flashIntensity: extreme,
          },
          0,
        );
        expect(
          hfx.getActiveVolatileDetonationsView()[0]!.coreAlpha,
          `P1-3(9a) hordeSpecialFx controller flash=${extreme}`,
        ).toBe(0);
        const auraOff = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 500);
        const auraExt = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), true, extreme, 500);
        expect(auraExt, `P1-3(9b) hordeSpecialFx tone flash=${extreme} equals Flash-OFF`).toEqual(auraOff);

        // 10. cardFaceVisuals.ts: drawVacuumSlipstreamLane
        const cfOff = makeAuditGraphicsSpy();
        const cfExt = makeAuditGraphicsSpy();
        const laneBase = { x0: 160, y0: 220, x1: 360, y1: 580, halfWidthPx: 24, remainingRatio: 0.9, timeSec: 0.25 };
        drawVacuumSlipstreamLane(cfOff.g as never, { ...laneBase, flashEnabled: false, flashIntensity: 0 });
        drawVacuumSlipstreamLane(cfExt.g as never, { ...laneBase, flashEnabled: true, flashIntensity: extreme });
        expect(cfExt.fills, `P1-3(10) cardFaceVisuals flash=${extreme} equals Flash-OFF`).toEqual(cfOff.fills);
      }

      // Mild out-of-range 2.5 MUST still clamp gently to 1.0 (preserving existing contract)
      const normMild = normalizeAccessibility({
        flashEnabled: true,
        flashIntensity: 2.5,
        shakeEnabled: true,
        shakeIntensity: 2.5,
      });
      expect(normMild.flashIntensity).toBe(1);
      expect(normMild.shakeIntensity).toBe(1);

      const hfMild = new HitFlashController();
      hfMild.trigger('target-mild', 0.2, false);
      const hf25 = hfMild.getFlashState('target-mild', {
        shakeEnabled: true,
        shakeIntensity: 1,
        flashEnabled: true,
        flashIntensity: 2.5,
      });
      const hf10 = hfMild.getFlashState('target-mild', DEFAULT_ACCESSIBILITY);
      expect(hf25.alpha).toBeCloseTo(hf10.alpha, 6);
    });

    it('[R11-B P2-1] rejects >1e6 coordinates and clamps extreme radius in ParticleBudgetPool', () => {
      const pool = new ParticleBudgetPool();

      // Reject >1e6 coords across emit entry points
      pool.emitKillBurst(1e308, 300, 20, 0);
      pool.emitKillBurst(270, -2e6, 20, 0);
      pool.emitOverPenTrail(-1e308, 300, 1e308, 300, 3);
      pool.emitMuzzleFlash(2e6, 400, 0);
      pool.emitHitSparks(270, -1e308, 0);
      expect(pool.getActive().length, 'R11-B P2-1a: extreme coords emit 0 particles').toBe(0);

      // Extreme radius=1e308 / Number.MAX_VALUE must clamp to [1, 1e4] without Infinity/NaN after update
      pool.emitKillBurst(270, 360, Number.MAX_VALUE, 0, { isBoss: true });
      pool.update(16);
      const active = pool.getActive();
      expect(active.length, 'R11-B P2-1b: valid center + huge radius emits finite burst').toBeGreaterThan(0);
      for (const p of active) {
        expect(Number.isFinite(p.x), 'p.x finite').toBe(true);
        expect(Number.isFinite(p.y), 'p.y finite').toBe(true);
        expect(Number.isFinite(p.size), 'p.size finite').toBe(true);
        expect(Number.isFinite(p.endSize), 'p.endSize finite').toBe(true);
        expect(Number.isFinite(p.length), 'p.length finite').toBe(true);
        expect(p.endSize).toBeLessThanOrEqual(1e4 * 2.6 + 1e-6);
      }
    });

    it('[R11-B P2-2] prevents clamp/lerpColor NaN black-collapse and fail-closes computeAsherBarLayout in AshtideScene', () => {
      // 1. clamp(NaN, 0, 1) -> 0 so lerpColor(..., NaN) stays steady warm amber (0xd99226), NEVER 0x000000
      const boltSpy = makeAuditGraphicsSpy();
      const fakeScene = {
        barrageBoltPool: [
          { active: true, sx: 270, sy: 220, tx: 270, ty: 420, elapsedMs: 60, lifeMs: 200 },
        ],
        barrageBoltScratchCap: 8,
        barrageBoltScratchTx: new Float64Array(8),
        barrageBoltScratchTy: new Float64Array(8),
        barrageBoltScratchHx: new Float64Array(8),
        barrageBoltScratchHy: new Float64Array(8),
        barrageBoltScratchFade: new Float64Array(8),
        getBossHudClipBounds: () => ({ minX: 50, maxX: 490, minY: 74, maxY: 906 }),
        fillStyleBatchScratch: { hasStyle: false, color: 0, alpha: 0 },
      };
      (
        AshtideScene.prototype as unknown as {
          drawBarrageBolts: (fx: unknown, flashVisible: boolean, flashIntensity: number) => void;
        }
      ).drawBarrageBolts.call(fakeScene, boltSpy.g, true, Number.NaN);
      expect(boltSpy.getNonFiniteCalls(), 'R11-B P2-2a: zero NaN args on NaN flashIntensity').toBe(0);
      expect(
        boltSpy.fills.some((f) => f.color === 0x000000),
        'R11-B P2-2a: lerpColor(0xd99226, 0xfbbf24, NaN) must NEVER collapse to 0x000000',
      ).toBe(false);
      expect(
        boltSpy.fills.some((f) => f.color === 0xd99226),
        'R11-B P2-2a: falls back cleanly to steady amber 0xd99226',
      ).toBe(true);

      // 2. computeAsherBarLayout fail-closes on non-finite / negative radius / extreme coords
      const scratch: MutableAsherBarLayout = {
        visible: true,
        barY: 999,
        shY: 990,
        topEdge: 989,
        flippedBelow: true,
      };
      const badCases: Array<readonly [number, number]> = [
        [Number.NaN, 14],
        [Number.POSITIVE_INFINITY, 14],
        [1e308, 14],
        [-2e6, 14],
        [300, Number.NaN],
        [300, -1],
        [300, 1e308],
        [300, 2e4],
      ];
      for (const [y, r] of badCases) {
        const res = computeAsherBarLayout(y, r, false, true, undefined, 8, 92);
        expect(res, `R11-B P2-2b: fresh fail-closed for y=${y}, r=${r}`).toEqual({
          visible: false,
          barY: 92,
          shY: null,
          topEdge: 92,
          flippedBelow: false,
        });
        const reused = computeAsherBarLayout(y, r, true, true, scratch, 8, 92);
        expect(reused).toBe(scratch);
        expect(reused).toEqual({
          visible: false,
          barY: 92,
          shY: null,
          topEdge: 92,
          flippedBelow: false,
        });
      }
    });

    it('[R11-B P2-3] guards null g, clipBounds, and accessibility in KnockbackAfterimagePool.render', () => {
      const pool = new KnockbackAfterimagePool();
      pool.recordKnockback({ fromX: 270, fromY: 400, toX: 270, toY: 380, radius: 14, isCrit: true });
      const clip = { minX: 50, maxX: 490, minY: 74, maxY: 820 };

      expect(() => pool.render(null as never, clip, DEFAULT_ACCESSIBILITY)).not.toThrow();
      expect(() => pool.render(undefined as never, clip, DEFAULT_ACCESSIBILITY)).not.toThrow();
      const recNullBounds = makeAuditGraphicsSpy();
      expect(() => pool.render(recNullBounds.g as never, null as never, DEFAULT_ACCESSIBILITY)).not.toThrow();
      expect(recNullBounds.getTotalDrawCalls()).toBe(0);

      const recNullAcc = makeAuditGraphicsSpy();
      const recFlashOff = makeAuditGraphicsSpy();
      expect(() => pool.render(recNullAcc.g as never, clip, null as never)).not.toThrow();
      pool.render(recFlashOff.g as never, clip, {
        shakeEnabled: true,
        shakeIntensity: 1,
        flashEnabled: false,
        flashIntensity: 0,
      });
      expect(recNullAcc.getNonFiniteCalls()).toBe(0);
      expect(recNullAcc.tris).toEqual(recFlashOff.tris);
    });
  });

  describe('[Audit R13] Pure Render Layer P1 Hardening Suite (R13-NEW-1, R13-NEW-2)', () => {
    function makeR13GraphicsSpy() {
      const fills: Array<{ color: number; alpha: number }> = [];
      const rects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
      const tris: Array<{ coords: number[]; color: number; alpha: number }> = [];
      let currentColor = 0;
      let currentAlpha = 1;
      let nonFiniteCalls = 0;
      const checkArgs = (args: number[]) => {
        for (const a of args) {
          if (!Number.isFinite(a)) nonFiniteCalls += 1;
        }
      };
      const g = {
        fillStyle: (color: number, alpha = 1) => {
          checkArgs([color, alpha]);
          currentColor = color;
          currentAlpha = alpha;
          fills.push({ color, alpha });
        },
        lineStyle: (w: number, color: number, alpha = 1) => {
          checkArgs([w, color, alpha]);
        },
        fillRect: (x: number, y: number, w: number, h: number) => {
          checkArgs([x, y, w, h]);
          rects.push({ x, y, w, h, color: currentColor, alpha: currentAlpha });
        },
        fillTriangle: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => {
          checkArgs([x0, y0, x1, y1, x2, y2]);
          tris.push({ coords: [x0, y0, x1, y1, x2, y2], color: currentColor, alpha: currentAlpha });
        },
        beginPath: () => {},
        moveTo: (x: number, y: number) => {
          checkArgs([x, y]);
        },
        lineTo: (x: number, y: number) => {
          checkArgs([x, y]);
        },
        closePath: () => {},
        fillPath: () => {},
        strokePath: () => {},
      };
      return { g, fills, rects, tris, getNonFiniteCalls: () => nonFiniteCalls };
    }

    it('[R13-NEW-1a] exports resolveSafeIntensity01 & sanitizeCooldownDtMs helpers with <= 1e6 circuit breaker and 2.5 -> 1.0 clamp', () => {
      expect(MAX_SAFE_COOLDOWN_DT_MS, 'MAX_SAFE_COOLDOWN_DT_MS === 1e6').toBe(1e6);

      expect(resolveSafeIntensity01(false, 1)).toBe(0);
      expect(resolveSafeIntensity01(true, 0)).toBe(0);
      expect(resolveSafeIntensity01(true, -0.5)).toBe(0);
      expect(resolveSafeIntensity01(true, Number.NaN)).toBe(0);
      expect(resolveSafeIntensity01(true, Number.POSITIVE_INFINITY)).toBe(0);
      expect(resolveSafeIntensity01(true, Number.NEGATIVE_INFINITY)).toBe(0);
      expect(resolveSafeIntensity01(true, 1e6 + 1)).toBe(0);
      expect(resolveSafeIntensity01(true, 1e308)).toBe(0);
      expect(resolveSafeIntensity01(true, Number.MAX_VALUE)).toBe(0);
      expect(resolveSafeIntensity01(true, 0.35)).toBeCloseTo(0.35, 6);
      expect(resolveSafeIntensity01(true, 1)).toBe(1);
      expect(resolveSafeIntensity01(true, 2.5)).toBe(1);
      expect(resolveSafeIntensity01(true, 1e6)).toBe(1);

      expect(sanitizeCooldownDtMs(Number.NaN)).toBe(0);
      expect(sanitizeCooldownDtMs(Number.POSITIVE_INFINITY)).toBe(0);
      expect(sanitizeCooldownDtMs(Number.NEGATIVE_INFINITY)).toBe(0);
      expect(sanitizeCooldownDtMs(0)).toBe(0);
      expect(sanitizeCooldownDtMs(-16)).toBe(0);
      expect(sanitizeCooldownDtMs(1e6 + 1)).toBe(0);
      expect(sanitizeCooldownDtMs(1e308)).toBe(0);
      expect(sanitizeCooldownDtMs(Number.MAX_VALUE)).toBe(0);
      expect(sanitizeCooldownDtMs(16)).toBe(16);
      expect(sanitizeCooldownDtMs(340)).toBe(340);
      expect(sanitizeCooldownDtMs(1e6)).toBe(1e6);
    });

    it('[R13-NEW-1b] enforces <= 1e6 circuit breaker, preserves 2.5 -> 1.0 clamp, and guards null accessibility in bossDeathFx, bossPresentation, victoryOutro, and hordeVisuals', () => {
      const extremes = [1e308, Number.MAX_VALUE] as const;
      const roadBounds = { left: 50, right: 490, top: 74, bottom: 820 };

      // 1. bossDeathFx.ts: eliminates Stage-0 Flash-OFF -> Frame-1 100% Flash-ON tearing & guards null accessibility
      for (const extreme of extremes) {
        const fx = new BossDeathFxController();
        const extA11y = {
          shakeEnabled: true,
          shakeIntensity: extreme,
          flashEnabled: true,
          flashIntensity: extreme,
        };
        fx.triggerBossDeath(270, 380, 44, roadBounds, 101, extA11y);
        // Stage 0 blast at trigger time must already be Flash-OFF
        expect(fx.getActiveExplosionsView()[0]!.flashAlpha, `bossDeathFx Stage0 flash=${extreme}`).toBe(0);

        // Frame 1 update must stay Flash-OFF & Shake-OFF (zero cross-frame tearing)
        const fb1 = fx.update(16, extA11y);
        expect(fb1.coreGlowAlpha, `bossDeathFx update(16) coreGlowAlpha flash=${extreme}`).toBe(0);
        expect(fb1.shakeImpulse, `bossDeathFx update(16) shakeImpulse shake=${extreme}`).toBe(0);
        expect(fx.getActiveExplosionsView()[0]!.flashAlpha, `bossDeathFx update(16) blast flash=${extreme}`).toBe(0);

        // syncAccessibility must stay Flash-OFF
        const fbSync = fx.syncAccessibility(extA11y);
        expect(fbSync.coreGlowAlpha, `bossDeathFx syncAccessibility coreGlowAlpha flash=${extreme}`).toBe(0);

        // Crossing Stage 1 (triggerAtMs=135) must also spawn detonation visuals Flash-OFF & Shake-OFF
        const fbStage1 = fx.update(150, extA11y);
        expect(fbStage1.coreGlowAlpha, `bossDeathFx Stage1 coreGlowAlpha flash=${extreme}`).toBe(0);
        expect(fbStage1.shakeImpulse, `bossDeathFx Stage1 shakeImpulse shake=${extreme}`).toBe(0);
        for (const blast of fx.getActiveExplosionsView()) {
          expect(blast.flashAlpha, `bossDeathFx Stage1 active blast flash=${extreme}`).toBe(0);
        }
      }

      // bossDeathFx null accessibility must NOT throw TypeError and must fail closed
      const fxNull = new BossDeathFxController();
      expect(() => fxNull.triggerBossDeath(270, 380, 44, roadBounds, 102, null as never)).not.toThrow();
      let fbNullUpdate: ReturnType<BossDeathFxController['update']> | undefined;
      expect(() => {
        fbNullUpdate = fxNull.update(16, null as never);
      }).not.toThrow();
      expect(fbNullUpdate!.coreGlowAlpha, 'bossDeathFx update(16, null) coreGlowAlpha').toBe(0);
      expect(fbNullUpdate!.shakeImpulse, 'bossDeathFx update(16, null) shakeImpulse').toBe(0);
      expect(() => {
        fbNullUpdate = fxNull.update(150, null as never);
      }).not.toThrow();
      expect(fbNullUpdate!.coreGlowAlpha, 'bossDeathFx update(150, null) coreGlowAlpha').toBe(0);
      expect(fbNullUpdate!.shakeImpulse, 'bossDeathFx update(150, null) shakeImpulse').toBe(0);
      let fbNullSync: ReturnType<BossDeathFxController['syncAccessibility']> | undefined;
      expect(() => {
        fbNullSync = fxNull.syncAccessibility(null as never);
      }).not.toThrow();
      expect(fbNullSync!.coreGlowAlpha, 'bossDeathFx syncAccessibility(null) coreGlowAlpha').toBe(0);

      // bossDeathFx mild 2.5 still clamps gently to 1.0
      const fxMild = new BossDeathFxController();
      const fxOne = new BossDeathFxController();
      const mildA11y = { shakeEnabled: true, shakeIntensity: 2.5, flashEnabled: true, flashIntensity: 2.5 };
      fxMild.triggerBossDeath(270, 380, 44, roadBounds, 103, mildA11y);
      fxOne.triggerBossDeath(270, 380, 44, roadBounds, 103, DEFAULT_ACCESSIBILITY);
      const fbMild = fxMild.update(16, mildA11y);
      const fbOne = fxOne.update(16, DEFAULT_ACCESSIBILITY);
      expect(fbMild.coreGlowAlpha, 'bossDeathFx mild 2.5 matches 1.0').toBeCloseTo(fbOne.coreGlowAlpha, 6);
      expect(fbMild.shakeImpulse, 'bossDeathFx mild shake 2.5 matches 1.0').toBeCloseTo(fbOne.shakeImpulse, 6);

      // 2. bossPresentation.ts: <= 1e6 circuit breaker, null accessibility guard, and mild 2.5 -> 1.0 clamp
      const bossWarnInput = {
        tide: 5,
        tideTick: 60,
        pendingSpawns: [
          {
            spawnAtTick: 120,
            laneX: 270,
            spec: { isBoss: true, name: '铁脊重械', tidebringerId: 'ironspine-warden' },
          },
        ],
        activeBoss: null,
        roadLeft: 50,
        roadRight: 490,
        visualTimeMs: 1000,
      };
      const bossActiveInput = {
        ...bossWarnInput,
        tideTick: 125,
        pendingSpawns: [],
        activeBoss: {
          id: 1,
          name: '铁脊重械',
          x: 270,
          y: 220,
          radius: 28.5,
          hp: 600,
          maxHp: 1000,
          shield: 0,
          maxShield: 0,
          formIndex: 1,
          tidebringerId: 'ironspine-warden',
        },
      };
      for (const extreme of extremes) {
        const bp = new BossPresentationController();
        const extA11y = { flashEnabled: true, flashIntensity: extreme };
        const stUpdate = bp.update(bossWarnInput, 16.67, extA11y);
        expect(stUpdate.warning.edgeIsSteady, `bossPresentation update flash=${extreme}`).toBe(true);
        const stSync = bp.syncAccessibility(extA11y);
        expect(stSync.warning.edgeIsSteady, `bossPresentation syncAccessibility flash=${extreme}`).toBe(true);
        bp.update(bossActiveInput, 16.67, extA11y);
        const barShift = bp.onPhaseChange(1, 2, extA11y, 'ironspine-warden');
        expect(barShift.phaseFlashIsSteady, `bossPresentation onPhaseChange flash=${extreme}`).toBe(true);
      }
      const bpNull = new BossPresentationController();
      expect(() => {
        const st = bpNull.update(bossWarnInput, 16.67, null as never);
        expect(st.warning.edgeIsSteady, 'bossPresentation update(null) fails closed').toBe(true);
      }).not.toThrow();
      expect(() => {
        const st = bpNull.syncAccessibility(null as never);
        expect(st.warning.edgeIsSteady, 'bossPresentation syncAccessibility(null) fails closed').toBe(true);
      }).not.toThrow();
      bpNull.update(bossActiveInput, 16.67, null as never);
      expect(() => {
        const bar = bpNull.onPhaseChange(1, 2, null as never, 'ironspine-warden');
        expect(bar.phaseFlashIsSteady, 'bossPresentation onPhaseChange(null) fails closed').toBe(true);
      }).not.toThrow();
      const bpMild = new BossPresentationController();
      const stMild = bpMild.update(bossWarnInput, 16.67, { flashEnabled: true, flashIntensity: 2.5 });
      expect(stMild.warning.edgeIsSteady, 'bossPresentation mild 2.5 stays Flash-ON').toBe(false);

      // 3. victoryOutro.ts: <= 1e6 circuit breaker, null accessibility guard, and mild 2.5 -> 1.0 clamp
      for (const extreme of extremes) {
        const vo = new ClimaxVictoryOutroController();
        vo.start(true);
        const snapExt = vo.update(2000, { flashEnabled: true, flashIntensity: extreme });
        expect(snapExt.flashFactor, `victoryOutro update flash=${extreme}`).toBe(0);

        const voOn = new ClimaxVictoryOutroController();
        voOn.start(true);
        const snapOn = voOn.update(2000, { flashEnabled: true, flashIntensity: 1 });
        const spyOff = makeR13GraphicsSpy();
        const spyExt = makeR13GraphicsSpy();
        drawClimaxTideRecede(spyOff.g, snapOn, { flashEnabled: false, flashIntensity: 0 });
        drawClimaxTideRecede(spyExt.g, snapOn, { flashEnabled: true, flashIntensity: extreme });
        expect(spyExt.fills, `drawClimaxTideRecede flash=${extreme} matches Flash-OFF`).toEqual(spyOff.fills);

        const crestOff = makeR13GraphicsSpy();
        const crestExt = makeR13GraphicsSpy();
        drawClimaxVictoryCrest(crestOff.g, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 400 });
        drawClimaxVictoryCrest(crestExt.g, { flashEnabled: true, flashIntensity: extreme, visualTimeMs: 400 });
        expect(crestExt.fills, `drawClimaxVictoryCrest flash=${extreme} matches Flash-OFF`).toEqual(crestOff.fills);
      }
      const voNull = new ClimaxVictoryOutroController();
      voNull.start(true);
      const snapNull = voNull.update(2000, null as never);
      expect(snapNull.flashFactor, 'victoryOutro update(null) fails closed to 0').toBe(0);
      const spyRecedeOff = makeR13GraphicsSpy();
      const spyRecedeNull = makeR13GraphicsSpy();
      const voRef = new ClimaxVictoryOutroController();
      voRef.start(true);
      const snapRefOn = voRef.update(2000, { flashEnabled: true, flashIntensity: 1 });
      drawClimaxTideRecede(spyRecedeOff.g, snapRefOn, { flashEnabled: false, flashIntensity: 0 });
      drawClimaxTideRecede(spyRecedeNull.g, snapRefOn, null as never);
      expect(spyRecedeNull.fills, 'drawClimaxTideRecede(null) matches Flash-OFF').toEqual(spyRecedeOff.fills);
      const spyCrestOff = makeR13GraphicsSpy();
      const spyCrestNull = makeR13GraphicsSpy();
      drawClimaxVictoryCrest(spyCrestOff.g, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 400 });
      drawClimaxVictoryCrest(spyCrestNull.g, { accessibility: null as never, visualTimeMs: 400 });
      expect(spyCrestNull.fills, 'drawClimaxVictoryCrest({ accessibility: null }) matches Flash-OFF').toEqual(
        spyCrestOff.fills,
      );
      const voMild = new ClimaxVictoryOutroController();
      voMild.start(true);
      expect(voMild.update(2000, { flashEnabled: true, flashIntensity: 2.5 }).flashFactor).toBe(1);

      // 4. hordeVisuals.ts: <= 1e6 circuit breaker, null input guard, and mild 2.5 -> 1.0 clamp
      const baseHorizon = {
        remainingReserve: 40,
        farFieldActiveCount: 18,
        visualTimeMs: 400,
        roadLeft: 50,
        roadRight: 490,
        horizonY: 66,
      };
      const horizonOff = computeHorizonHordeState({ ...baseHorizon, flashEnabled: false, flashIntensity: 0 });
      const offEyes = horizonOff.silhouettes.slice(0, horizonOff.silhouetteCount).map((s) => s.eyeGlowAlpha);
      for (const extreme of extremes) {
        const horizonExt = computeHorizonHordeState({ ...baseHorizon, flashEnabled: true, flashIntensity: extreme });
        const extEyes = horizonExt.silhouettes.slice(0, horizonExt.silhouetteCount).map((s) => s.eyeGlowAlpha);
        expect(extEyes, `computeHorizonHordeState flash=${extreme} matches Flash-OFF`).toEqual(offEyes);
      }
      expect(() => {
        const nullState = computeHorizonHordeState(null as never);
        expect(nullState.pressure, 'computeHorizonHordeState(null) pressure === 0').toBe(0);
        expect(nullState.silhouetteCount, 'computeHorizonHordeState(null) silhouetteCount === 0').toBe(0);
      }).not.toThrow();
      const horizonOne = computeHorizonHordeState({ ...baseHorizon, flashEnabled: true, flashIntensity: 1 });
      const horizonMild = computeHorizonHordeState({ ...baseHorizon, flashEnabled: true, flashIntensity: 2.5 });
      expect(
        horizonMild.silhouettes.slice(0, horizonMild.silhouetteCount).map((s) => s.eyeGlowAlpha),
        'computeHorizonHordeState mild 2.5 matches 1.0',
      ).toEqual(horizonOne.silhouettes.slice(0, horizonOne.silhouetteCount).map((s) => s.eyeGlowAlpha));
    });

    it('[R13-NEW-2] protects all 4 WCAG 2.1 SC 2.3.1 340ms bright-flash cooldown pools from dtMs = 1e308 / MAX_VALUE bypass and active-state wipe', () => {
      const hugeDts = [1e308, Number.MAX_VALUE] as const;

      // 1. KnockbackAfterimagePool (src/render/knockbackFeedback.ts)
      for (const hugeDt of hugeDts) {
        const kb = new KnockbackAfterimagePool();
        expect(
          kb.recordKnockback({
            fromX: 270,
            fromY: 420,
            toX: 270,
            toY: 380,
            radius: 16,
            isCrit: true,
            tick: 1,
          }),
        ).toBe(true);
        expect(kb.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
        expect(kb.activeCount).toBe(1);

        kb.tickBrightCooldown(hugeDt);
        expect(kb.brightCooldownRemainingMs, `Knockback tickBrightCooldown(${hugeDt}) preserves 340ms`).toBe(
          KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
        );

        kb.update(hugeDt);
        expect(kb.brightCooldownRemainingMs, `Knockback update(${hugeDt}) preserves 340ms`).toBe(
          KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
        );
        expect(kb.activeCount, `Knockback update(${hugeDt}) does not wipe active slot`).toBe(1);

        // Next knockback on a new tick MUST remain throttled (cooldown NOT bypassed)
        kb.recordKnockback({
          fromX: 260,
          fromY: 420,
          toX: 260,
          toY: 380,
          radius: 16,
          isCrit: true,
          tick: 2,
        });
        expect(kb.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);

        // Genuine 340ms drain still works cleanly
        kb.tickBrightCooldown(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
        expect(kb.brightCooldownRemainingMs).toBe(0);
      }

      // 2. HordeSpecialFxController (src/render/hordeSpecialFx.ts — all 4 sub-pools)
      for (const hugeDt of hugeDts) {
        const hfx = new HordeSpecialFxController();
        hfx.triggerSpitterAttack(270, 320, 270, 780, DEFAULT_ACCESSIBILITY);
        hfx.triggerSplitterRupture(270, 360, 18, DEFAULT_ACCESSIBILITY);
        hfx.triggerVolatileDetonation(270, 400, 48, DEFAULT_ACCESSIBILITY, 0);
        hfx.triggerEnrageIgnition(270, 440, 24, DEFAULT_ACCESSIBILITY);
        expect(hfx.getActiveSpitsView()[0]!.bright).toBe(true);
        expect(hfx.getActiveSplitsView()[0]!.bright).toBe(true);
        expect(hfx.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);
        expect(hfx.getActiveEnrageIgnitionsView()[0]!.bright).toBe(true);

        hfx.tickBrightCooldowns(hugeDt);
        hfx.update(hugeDt, DEFAULT_ACCESSIBILITY);

        // Active slots MUST NOT be wiped by extreme dtMs
        expect(hfx.isActive(), `HordeSpecialFx update(${hugeDt}) keeps active slots`).toBe(true);
        expect(hfx.getActiveSpitsView().length).toBe(1);
        expect(hfx.getActiveSplitsView().length).toBe(1);
        expect(hfx.getActiveVolatileDetonationsView().length).toBe(1);
        expect(hfx.getActiveEnrageIgnitionsView().length).toBe(1);

        // Second wave of triggers MUST still be throttled (bright === false) across all 4 sub-pools
        hfx.triggerSpitterAttack(250, 320, 250, 780, DEFAULT_ACCESSIBILITY);
        hfx.triggerSplitterRupture(250, 360, 18, DEFAULT_ACCESSIBILITY);
        hfx.triggerVolatileDetonation(250, 400, 48, DEFAULT_ACCESSIBILITY, 0);
        hfx.triggerEnrageIgnition(250, 440, 24, DEFAULT_ACCESSIBILITY);
        expect(
          hfx.getActiveSpitsView().filter((s) => s.bright).length,
          `HordeSpecialFx spit 2nd burst throttled after dt=${hugeDt}`,
        ).toBe(1);
        expect(
          hfx.getActiveSplitsView().filter((s) => s.bright).length,
          `HordeSpecialFx split 2nd burst throttled after dt=${hugeDt}`,
        ).toBe(1);
        expect(
          hfx.getActiveVolatileDetonationsView().filter((s) => s.bright).length,
          `HordeSpecialFx volatile 2nd burst throttled after dt=${hugeDt}`,
        ).toBe(1);
        expect(
          hfx.getActiveEnrageIgnitionsView().filter((s) => s.bright).length,
          `HordeSpecialFx enrage 2nd burst throttled after dt=${hugeDt}`,
        ).toBe(1);

        // Genuine 340ms drain re-enables bright on 3rd burst
        hfx.tickBrightCooldowns(HORDE_BRIGHT_COOLDOWN_MS);
        hfx.triggerVolatileDetonation(230, 400, 48, DEFAULT_ACCESSIBILITY, 0);
        expect(hfx.getActiveVolatileDetonationsView().filter((s) => s.bright).length).toBe(2);
      }

      // 3. AshlingShieldShatterPool (src/render/ashlingVisuals.ts)
      for (const hugeDt of hugeDts) {
        const shatter = new AshlingShieldShatterPool();
        shatter.triggerShieldShatter(270, 360, 18);
        expect(shatter.getActiveCount()).toBe(1);

        shatter.tickBrightCooldown(hugeDt);
        shatter.update(hugeDt);
        expect(shatter.getActiveCount(), `AshlingShieldShatterPool update(${hugeDt}) keeps active slot`).toBe(1);

        // Expire slot #1 without advancing cooldown so we can inspect slot #2 draw cleanly
        shatter.update(SHIELD_SHATTER_LIFE_MS, false);
        expect(shatter.getActiveCount()).toBe(0);

        // Slot #2 MUST still be throttled (main R68/R75 unbacked soft cue <= 0.13 alpha, zero dark backing)
        shatter.triggerShieldShatter(270, 360, 18);
        const throttledSpy = makeR13GraphicsSpy();
        shatter.draw(throttledSpy.g, true, 1);
        expect(
          throttledSpy.fills.some((f) => f.color === 0x0d1015),
          `AshlingShieldShatterPool 2nd burst after dt=${hugeDt} must NOT emit bright dark backing`,
        ).toBe(false);
        const maxThrottledAlpha = Math.max(...throttledSpy.fills.map((f) => f.alpha));
        expect(
          maxThrottledAlpha,
          `AshlingShieldShatterPool 2nd burst after dt=${hugeDt} stays <= 0.13 throttled cap`,
        ).toBeLessThanOrEqual(0.13 + 1e-6);

        // Genuine 340ms drain restores full bright flash (with 0x0d1015 dark backing & >= 0.84 edge) on slot #3
        shatter.update(SHIELD_SHATTER_LIFE_MS, false);
        shatter.tickBrightCooldown(ASHLING_FX_BRIGHT_COOLDOWN_MS);
        shatter.triggerShieldShatter(270, 360, 18);
        const brightSpy = makeR13GraphicsSpy();
        shatter.draw(brightSpy.g, true, 1);
        expect(brightSpy.fills.some((f) => f.color === 0x0d1015)).toBe(true);
        expect(brightSpy.fills.some((f) => f.color === SHIELD_SHATTER_FLASH_EDGE_COLOR && f.alpha >= 0.8)).toBe(true);
      }

      // 4. AshlingAuraCollapsePool (src/render/ashlingVisuals.ts)
      for (const hugeDt of hugeDts) {
        const collapse = new AshlingAuraCollapsePool();
        collapse.triggerAuraCollapse(270, 360, 96);
        expect(collapse.getActiveCount()).toBe(1);

        collapse.tickBrightCooldown(hugeDt);
        collapse.update(hugeDt);
        expect(collapse.getActiveCount(), `AshlingAuraCollapsePool update(${hugeDt}) keeps active slot`).toBe(1);

        // Expire slot #1 without advancing cooldown so we can inspect slot #2 draw cleanly
        collapse.update(300, false);
        expect(collapse.getActiveCount()).toBe(0);

        // Slot #2 MUST still be throttled (main R68/R75 unbacked soft cue <= 0.14 alpha, zero dark backing, zero bright flash teal)
        collapse.triggerAuraCollapse(270, 360, 96);
        const throttledSpy = makeR13GraphicsSpy();
        collapse.draw(throttledSpy.g, true, 1);
        expect(
          throttledSpy.fills.some((f) => f.color === 0x0d1015),
          `AshlingAuraCollapsePool 2nd burst after dt=${hugeDt} must NOT emit bright dark backing`,
        ).toBe(false);
        expect(
          throttledSpy.fills.some((f) => f.color === ASH_WARDER_FLASH_TEAL_HEX),
          `AshlingAuraCollapsePool 2nd burst after dt=${hugeDt} must NOT flash bright`,
        ).toBe(false);
        const maxThrottledAlpha = Math.max(...throttledSpy.fills.map((f) => f.alpha));
        expect(maxThrottledAlpha).toBeLessThanOrEqual(0.14 + 1e-6);

        // Genuine 340ms drain restores full bright flash (with 0x0d1015 dark backing & bright teal) on slot #3
        collapse.update(300, false);
        collapse.tickBrightCooldown(ASHLING_FX_BRIGHT_COOLDOWN_MS);
        collapse.triggerAuraCollapse(270, 360, 96);
        const brightSpy = makeR13GraphicsSpy();
        collapse.draw(brightSpy.g, true, 1);
        expect(brightSpy.fills.some((f) => f.color === 0x0d1015)).toBe(true);
        expect(brightSpy.fills.some((f) => f.color === ASH_WARDER_FLASH_TEAL_HEX)).toBe(true);
      }
    });
  });

  describe('Audit R14 Redline, Shake/Pipeline Cooldown, and Extreme Time Hardening (R14-1, R14-2, R14-3a)', () => {
    it('[R14-1] guards null input/accessibility, caps redlineDamageBonus against "红线 +Infinity%" overflow, and fails closed on |visualTimeMs| > 1e12 in throttleRedline', () => {
      const scratch = createThrottleRedlineScratch();
      const hotInput = {
        throttleTier: 3,
        heatRatio: 0.78,
        overheated: false,
        inRedlineZone: true,
        redlineMinRatio: 0.72,
        redlineMaxRatio: 0.88,
        redlineDamageBonus: 0.35,
        visualTimeMs: 250,
        switchFlashElapsedMs: 20,
        redlineEnterElapsedMs: 20,
      };

      // 1. null accessibility must not throw and must fail-closed to Flash-OFF steady state
      let nullA11yResult: ReturnType<typeof resolveThrottleRedlineState> | undefined;
      expect(() => {
        nullA11yResult = resolveThrottleRedlineState(
          hotInput,
          null as unknown as typeof DEFAULT_ACCESSIBILITY,
          scratch,
        );
      }).not.toThrow();
      expect(nullA11yResult?.redlineGlowAlpha).toBe(0);
      expect(nullA11yResult?.overdriveShimmerAlpha).toBe(0);
      expect(nullA11yResult?.switchFlashAlpha).toBe(0);
      expect(nullA11yResult?.redlineEnterFlashAlpha).toBe(0);
      expect(nullA11yResult?.redlineSteadyBorderAlpha).toBeGreaterThan(0);

      // 2. null input must not throw and must cleanly reset a previously populated scratch in-place
      let nullInputResult: ReturnType<typeof resolveThrottleRedlineState> | undefined;
      expect(() => {
        nullInputResult = resolveThrottleRedlineState(
          null as unknown as typeof hotInput,
          DEFAULT_ACCESSIBILITY,
          scratch,
        );
      }).not.toThrow();
      expect(nullInputResult).toBe(scratch);
      expect(scratch.hasSimThrottle).toBe(false);
      expect(scratch.zone).toBe('cool');
      expect(scratch.inRedlineZone).toBe(false);
      expect(scratch.redlineBadgeText).toBe('');
      expect(scratch.redlineGlowAlpha).toBe(0);
      expect(scratch.turretJitterX).toBe(0);
      expect(scratch.turretJitterY).toBe(0);

      // 3. Extreme redlineDamageBonus (1e307 / 1e308 / MAX_VALUE) must NEVER produce "红线 +Infinity%"
      for (const hugeBonus of [1e307, 1e308, Number.MAX_VALUE]) {
        const res = resolveThrottleRedlineState(
          { ...hotInput, redlineDamageBonus: hugeBonus },
          DEFAULT_ACCESSIBILITY,
        );
        expect(res.redlineDamageBonus).toBeLessThanOrEqual(100);
        expect(res.redlineBadgeText).toBe('红线 +10000%');
        expect(res.redlineBadgeText.includes('Infinity')).toBe(false);
        expect(res.redlineBadgeText.includes('NaN')).toBe(false);

        const opt = readOptionalTurretThrottle({
          throttleTier: 2,
          redlineDamageBonus: hugeBonus,
        });
        expect(opt?.redlineDamageBonus).toBeLessThanOrEqual(100);
      }

      // 4. |visualTimeMs| > 1e12 must fail-closed to steady phase (timeSec = 0)
      const dangerAt0 = resolveThrottleRedlineState(
        {
          throttleTier: 3,
          heatRatio: 0.94,
          overheated: false,
          inRedlineZone: false,
          redlineMinRatio: 0.72,
          redlineMaxRatio: 0.88,
          visualTimeMs: 0,
        },
        DEFAULT_ACCESSIBILITY,
      );
      for (const extremeTime of [1e12 + 1, 1e308, -1e308, Number.MAX_VALUE]) {
        const dangerExtreme = resolveThrottleRedlineState(
          {
            throttleTier: 3,
            heatRatio: 0.94,
            overheated: false,
            inRedlineZone: false,
            redlineMinRatio: 0.72,
            redlineMaxRatio: 0.88,
            visualTimeMs: extremeTime,
          },
          DEFAULT_ACCESSIBILITY,
        );
        expect(dangerExtreme.overdriveShimmerAlpha, `t=${extremeTime} shimmer parity`).toBe(
          dangerAt0.overdriveShimmerAlpha,
        );
        expect(dangerExtreme.dangerUrgentPulseAlpha, `t=${extremeTime} danger pulse parity`).toBe(
          dangerAt0.dangerUrgentPulseAlpha,
        );
        expect(dangerExtreme.turretJitterX, `t=${extremeTime} jitterX parity`).toBe(
          dangerAt0.turretJitterX,
        );
        expect(dangerExtreme.turretJitterY, `t=${extremeTime} jitterY parity`).toBe(
          dangerAt0.turretJitterY,
        );
      }
    });

    it('[R14-2] blocks dtMs = 1e308 / MAX_VALUE bypass of FeedbackPipeline 340ms muzzle flash gate and CameraShake / ScreenShake 180ms refractory rest windows', () => {
      const hugeDts = [1e6 + 1, 1e308, Number.MAX_VALUE] as const;

      // 1. FeedbackPipeline 340ms muzzle flash cooldown (WCAG 2.1 SC 2.3.1 < 3.0 Hz)
      for (const hugeDt of hugeDts) {
        const pipe = new FeedbackPipeline({
          accessibility: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 },
        });
        const fireEvent = {
          type: 'fire' as const,
          weaponId: 'heavy_cannon' as const,
          x: 270,
          y: 800,
          angle: -Math.PI / 2,
          recoil: 8,
        };
        pipe.ingest([fireEvent]);
        const initialMuzzles = pipe.particles
          .getActiveView()
          .filter((p) => p.kind === 'muzzle_flash').length;
        expect(initialMuzzles, 'first shot emits muzzle flash').toBeGreaterThan(0);

        // Huge dtMs fails closed (0ms) so it MUST NOT wipe 340ms muzzle cooldown;
        // then genuinely step 120ms (< 340ms) to expire the first burst while 220ms cooldown remains.
        pipe.step(hugeDt);
        pipe.step(120);
        expect(
          pipe.particles.getActiveView().filter((p) => p.kind === 'muzzle_flash').length,
          'first muzzle flash burst expires after 120ms',
        ).toBe(0);
        pipe.ingest([fireEvent]);
        const afterHugeMuzzles = pipe.particles
          .getActiveView()
          .filter((p) => p.kind === 'muzzle_flash').length;
        expect(
          afterHugeMuzzles,
          `FeedbackPipeline step(${hugeDt}) must NOT bypass 340ms muzzle flash cooldown`,
        ).toBe(0);

        // Genuine remaining 220ms drain (total 340ms) restores muzzle flash emission
        pipe.step(220);
        pipe.ingest([fireEvent]);
        const restoredMuzzles = pipe.particles
          .getActiveView()
          .filter((p) => p.kind === 'muzzle_flash').length;
        expect(restoredMuzzles, 'muzzle flash restores after genuine 340ms').toBeGreaterThan(0);
      }

      // 2. CameraShakeController 180ms mandatory anti-nausea refractory rest window
      for (const hugeDt of hugeDts) {
        const cam = new CameraShakeController();
        // Drive continuous active shaking past MAX_CONTINUOUS_ACTIVE_MS (420ms) to arm 180ms refractory rest
        let armed = false;
        for (let stepIdx = 0; stepIdx < 40; stepIdx += 1) {
          cam.trigger('crit_kill', -Math.PI / 2);
          const off = cam.sample(16, false);
          if (stepIdx * 16 > MAX_CONTINUOUS_ACTIVE_MS + 32 && off.x === 0 && off.y === 0) {
            armed = true;
            break;
          }
        }
        expect(armed, 'CameraShakeController armed 180ms refractory rest').toBe(true);

        // Huge dtMs MUST NOT wipe the 180ms refractory cooldown
        const duringHuge = cam.sample(hugeDt, false);
        expect(duringHuge.x).toBe(0);
        expect(duringHuge.y).toBe(0);

        // Immediate fresh heavy impulse + 16ms sample MUST STILL be suppressed inside refractory rest
        cam.trigger('overheat_blast', -Math.PI / 2);
        const afterHuge = cam.sample(16, false);
        expect(
          Math.hypot(afterHuge.x, afterHuge.y),
          `CameraShakeController sample(${hugeDt}) must NOT bypass 180ms refractory rest`,
        ).toBe(0);

        // Genuine 180ms calm elapsed restores shake response
        for (let i = 0; i < 12; i += 1) {
          cam.sample(16, false);
        }
        cam.trigger('overheat_blast', -Math.PI / 2);
        const restored = cam.sample(16, false);
        expect(Math.hypot(restored.x, restored.y)).toBeGreaterThan(0.5);
      }

      // 3. ScreenShakeController 180ms mandatory refractory rest window
      for (const hugeDt of hugeDts) {
        const shake = new ScreenShakeController();
        let elapsed = 0;
        while (elapsed < MAX_CONTINUOUS_SHAKE_MS + 32 && shake.refractoryRemainingMs <= 0) {
          shake.addTrauma(0.5, 0, -1, true);
          shake.update(20);
          elapsed += 20;
        }
        expect(shake.refractoryRemainingMs).toBeGreaterThan(100);
        const remBefore = shake.refractoryRemainingMs;

        // Huge dtMs MUST NOT wipe refractoryCooldownMs
        shake.update(hugeDt);
        expect(
          shake.refractoryRemainingMs,
          `ScreenShakeController update(${hugeDt}) must preserve refractoryRemainingMs`,
        ).toBe(remBefore);
        shake.addTrauma(0.9, 0, -1, true);
        expect(shake.trauma).toBe(0);
        const blocked = shake.sample(DEFAULT_ACCESSIBILITY);
        expect(blocked.offsetX).toBe(0);
        expect(blocked.offsetY).toBe(0);

        // Genuine SHAKE_REFRACTORY_MS (180ms) restores trauma acceptance
        shake.update(SHAKE_REFRACTORY_MS);
        expect(shake.refractoryRemainingMs).toBe(0);
        shake.addTrauma(0.8, 0, -1, true);
        expect(shake.trauma).toBeGreaterThan(0);
      }
    });

    it('[R14-3a] fails closed to steady phase (timeSec = 0) on |timeMs| > 1e12 across hordeSpecialFx tone helpers and ashlingVisuals Ash-Warder draw helpers', () => {
      const extremeTimes = [1e12 + 1, 1e308, -1e308, Number.MAX_VALUE] as const;

      // 1. fillBulwarkAuraVisualTone
      const bulwarkBase = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), true, 1, 0);
      const bulwarkScratch = createBulwarkAuraToneScratch();
      for (const t of extremeTimes) {
        const cur = fillBulwarkAuraVisualTone(bulwarkScratch, true, 1, t);
        expect(cur.rimAlpha, `bulwark rimAlpha t=${t}`).toBe(bulwarkBase.rimAlpha);
        expect(cur.fillAlpha, `bulwark fillAlpha t=${t}`).toBe(bulwarkBase.fillAlpha);
        expect(cur.memberRimAlpha, `bulwark memberRimAlpha t=${t}`).toBe(bulwarkBase.memberRimAlpha);
      }

      // 2. fillVolatileCoreVisualTone
      const volBase = fillVolatileCoreVisualTone(createVolatileCoreToneScratch(), true, 1, 0);
      const volScratch = createVolatileCoreToneScratch();
      for (const t of extremeTimes) {
        const cur = fillVolatileCoreVisualTone(volScratch, true, 1, t);
        expect(cur.outerAlpha, `volatile outerAlpha t=${t}`).toBe(volBase.outerAlpha);
        expect(cur.coreAlpha, `volatile coreAlpha t=${t}`).toBe(volBase.coreAlpha);
        expect(cur.pulseScale, `volatile pulseScale t=${t}`).toBe(volBase.pulseScale);
      }

      // 3. fillEnragedVisualTone
      const enragedBase = fillEnragedVisualTone(createEnragedVisualToneScratch(), true, 1, 0);
      const enragedScratch = createEnragedVisualToneScratch();
      for (const t of extremeTimes) {
        const cur = fillEnragedVisualTone(enragedScratch, true, 1, t);
        expect(cur.ventAlpha, `enraged ventAlpha t=${t}`).toBe(enragedBase.ventAlpha);
        expect(cur.wakeAlpha, `enraged wakeAlpha t=${t}`).toBe(enragedBase.wakeAlpha);
        expect(cur.rimAlpha, `enraged rimAlpha t=${t}`).toBe(enragedBase.rimAlpha);
      }

      // 4. drawAshWarderBulwarkField & drawAshWarderDetailOverlay
      const makeR14Spy = () => {
        const fills: Array<{ color: number; alpha: number }> = [];
        let curColor = 0;
        let curAlpha = 1;
        const g = {
          fillStyle(color: number, alpha = 1) {
            curColor = color;
            curAlpha = alpha;
            return g;
          },
          lineStyle() {
            return g;
          },
          fillRect() {
            fills.push({ color: curColor, alpha: curAlpha });
            return g;
          },
          fillTriangle() {
            fills.push({ color: curColor, alpha: curAlpha });
            return g;
          },
          beginPath() {
            return g;
          },
          moveTo() {
            return g;
          },
          lineTo() {
            return g;
          },
          closePath() {
            return g;
          },
          fillPath() {
            fills.push({ color: curColor, alpha: curAlpha });
            return g;
          },
          strokePath() {
            return g;
          },
        };
        return { g, fills };
      };
      const spyFieldBase = makeR14Spy();
      drawAshWarderBulwarkField(spyFieldBase.g, 270, 360, 96, true, 1, 0);
      const spyOverlayBase = makeR14Spy();
      const warderSnap = {
        id: 1,
        kind: 'ash-warder' as const,
        archetype: 'warden' as const,
        radius: 18,
        hp: 100,
        maxHp: 100,
        shield: 0,
        maxShield: 0,
        isBoss: false,
      };
      drawAshWarderDetailOverlay(spyOverlayBase.g, warderSnap, 270, 360, 18, 0, true, 1, 0);

      for (const t of extremeTimes) {
        const spyField = makeR14Spy();
        drawAshWarderBulwarkField(spyField.g, 270, 360, 96, true, 1, t);
        expect(spyField.fills, `drawAshWarderBulwarkField t=${t}`).toEqual(spyFieldBase.fills);

        const spyOverlay = makeR14Spy();
        drawAshWarderDetailOverlay(spyOverlay.g, warderSnap, 270, 360, 18, 0, true, 1, t);
        expect(spyOverlay.fills, `drawAshWarderDetailOverlay t=${t}`).toEqual(spyOverlayBase.fills);
      }
    });
  });

  describe('Audit R15 HitFlash/Hitstop Cooldown & AshlingVisuals Null Hardening (R15-2, R15-6)', () => {
    it('[R15-2] blocks dtMs = 1e6+1 / 1e308 / MAX_VALUE bypass of HitFlashController 340ms strobe gate and HitstopController 135ms/s freeze budget', () => {
      const hugeDts = [1e6 + 1, 1e18, 1e308, Number.MAX_VALUE] as const;

      // 1. HitFlashController: single-target and global 8-slot 340ms strobe gate survive huge dtMs
      for (const hugeDt of hugeDts) {
        const hf = new HitFlashController();
        hf.trigger('e1', 0.5, false);
        const first = hf.getFlashState('e1', DEFAULT_ACCESSIBILITY);
        expect(first.active).toBe(true);
        expect(first.alpha).toBeGreaterThan(0.5);

        // Corrupted hugeDt fails closed (0ms), then next real frame (+16ms < 340ms) MUST stay strobe-suppressed
        hf.update(hugeDt);
        hf.update(16);
        hf.trigger('e1', 0.5, false);
        const second = hf.getFlashState('e1', DEFAULT_ACCESSIBILITY);
        expect(second.active).toBe(true);
        expect(
          second.alpha,
          `HitFlashController update(${hugeDt}) must NOT bypass 340ms single-target strobe gate`,
        ).toBeLessThan(0.45);
        expect(second.nonFlashCueAlpha).toBeGreaterThan(0);

        // Genuine 340ms elapsed restores full bright flash
        hf.update(340);
        hf.trigger('e1', 0.5, false);
        const restored = hf.getFlashState('e1', DEFAULT_ACCESSIBILITY);
        expect(restored.alpha).toBeGreaterThan(0.5);
      }

      // 2. HitstopController: freeze remaining, 45/90ms refractory cooldown, and 135ms/s budget survive huge dtMs
      const scratch = { frozen: false, freezeRemainingMs: 0, effectiveDtMs: 0 };
      for (const hugeDt of hugeDts) {
        const hs = new HitstopController();
        const triggered = hs.trigger('kill');
        expect(triggered).toBe(true);
        const remBefore = hs.remainingMs;
        expect(remBefore).toBeGreaterThan(0);

        const step = hs.advanceInto(hugeDt, scratch);
        expect(
          step.frozen,
          `HitstopController advanceInto(${hugeDt}) must NOT wipe active freeze`,
        ).toBe(true);
        expect(step.freezeRemainingMs).toBe(remBefore);
        expect(step.effectiveDtMs).toBe(0);

        // After legitimate freeze expiry, hugeDt must NOT bypass 45ms/90ms post-freeze cooldown
        hs.advanceInto(remBefore, scratch);
        expect(hs.isFrozen).toBe(false);
        hs.advanceInto(hugeDt, scratch);
        expect(
          hs.trigger('normal'),
          `HitstopController advanceInto(${hugeDt}) must NOT bypass post-freeze refractory cooldown`,
        ).toBe(false);
      }

      // 3. [R15-2-REG] FeedbackPipeline.stepInto must NOT tear "停 → 亮 → 数字" handoff on dtMs = 1e308 / MAX_VALUE
      for (const hugeDt of hugeDts) {
        const pipe = new FeedbackPipeline();
        pipe.ingest([
          {
            type: 'hit',
            targetId: 'e-crit',
            x: 270,
            y: 400,
            damage: 80,
            shieldDamage: 0,
            hpDamage: 80,
            piercedCount: 0,
            angle: -Math.PI / 2,
            isCrit: true,
            hardness: 0.5,
            armorMitigated: false,
          },
        ]);
        expect(pipe.hitstop.isFrozen).toBe(true);
        expect(pipe.damageNumbers.getPendingCount()).toBe(1);
        expect(pipe.damageNumbers.getActiveCount()).toBe(0);

        const stepRes = pipe.step(hugeDt);
        expect(stepRes.frozen, `FeedbackPipeline step(${hugeDt}) stays frozen`).toBe(true);
        expect(stepRes.effectiveDtMs).toBe(0);
        expect(
          pipe.damageNumbers.getPendingCount(),
          `FeedbackPipeline step(${hugeDt}) must NOT prematurely reveal pending damage numbers during hitstop freeze`,
        ).toBe(1);
        expect(pipe.damageNumbers.getActiveCount()).toBe(0);
      }
    });

    it('[R15-6] fails closed without TypeError when g = null or clipBounds = null across all ashlingVisuals draw exports', () => {
      const makeSpy = () => {
        const g = {
          fillStyle() { return g; },
          lineStyle() { return g; },
          fillRect() { return g; },
          fillTriangle() { return g; },
          beginPath() { return g; },
          moveTo() { return g; },
          lineTo() { return g; },
          closePath() { return g; },
          fillPath() { return g; },
          strokePath() { return g; },
        };
        return g;
      };
      const spy = makeSpy();
      const nullG = null as unknown as typeof spy;
      const nullBounds = null as unknown as { minX: number; maxX: number; minY: number; maxY: number };
      const validBounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };
      const snap = {
        id: 1,
        kind: 'slag-aegis' as const,
        archetype: 'armored' as const,
        radius: 20,
        hp: 100,
        maxHp: 100,
        shield: 40,
        maxShield: 40,
        isBoss: false,
      };

      const shatterPool = new AshlingShieldShatterPool();
      shatterPool.triggerShieldShatter(270, 360, 20);
      const auraPool = new AshlingAuraCollapsePool();
      auraPool.triggerAuraCollapse(270, 360, 96);

      // clipBounds = null must fail-closed with zero throws
      expect(() => drawSlagAegisDetailOverlay(spy, snap, 270, 360, 20, 0, true, 1, 0, nullBounds)).not.toThrow();
      expect(() => drawSlagAegisShieldHitFlash(spy, 270, 360, 20, 0.8, nullBounds)).not.toThrow();
      expect(() => drawSlagAegisShieldNonFlashCue(spy, 270, 360, 20, 0.8, nullBounds)).not.toThrow();
      expect(() => drawScorchHexerDetailOverlay(spy, snap, 270, 360, 20, 0, 0.5, true, 1, 0, nullBounds)).not.toThrow();
      expect(() => shatterPool.draw(spy, true, 1, nullBounds)).not.toThrow();
      expect(() => drawAshWarderBulwarkField(spy, 270, 360, 96, true, 1, 0, nullBounds)).not.toThrow();
      expect(() => drawAshWarderDetailOverlay(spy, snap, 270, 360, 20, 0, true, 1, 0, nullBounds)).not.toThrow();
      expect(() => auraPool.draw(spy, true, 1, nullBounds)).not.toThrow();
      expect(() => drawFlareSkitterDetailOverlay(spy, 270, 360, 18, true, 1, 0, nullBounds)).not.toThrow();

      // g = null (and asher = null on SlagAegis) must fail-closed with zero throws
      expect(() => drawSlagAegisDetailOverlay(nullG, snap, 270, 360, 20, 0, true, 1, 0, validBounds)).not.toThrow();
      expect(() => drawSlagAegisDetailOverlay(spy, null as unknown as typeof snap, 270, 360, 20, 0, true, 1, 0, validBounds)).not.toThrow();
      expect(() => drawSlagAegisShieldHitFlash(nullG, 270, 360, 20, 0.8, validBounds)).not.toThrow();
      expect(() => drawSlagAegisShieldNonFlashCue(nullG, 270, 360, 20, 0.8, validBounds)).not.toThrow();
      expect(() => drawScorchHexerDetailOverlay(nullG, snap, 270, 360, 20, 0, 0.5, true, 1, 0, validBounds)).not.toThrow();
      expect(() => shatterPool.draw(nullG, true, 1, validBounds)).not.toThrow();
      expect(() => drawAshWarderBulwarkField(nullG, 270, 360, 96, true, 1, 0, validBounds)).not.toThrow();
      expect(() => drawAshWarderDetailOverlay(nullG, snap, 270, 360, 20, 0, true, 1, 0, validBounds)).not.toThrow();
      expect(() => auraPool.draw(nullG, true, 1, validBounds)).not.toThrow();
      expect(() => drawFlareSkitterDetailOverlay(nullG, 270, 360, 18, true, 1, 0, validBounds)).not.toThrow();
    });
  });

  describe('Audit R16 Clipper High-Coord Parity & Canvas2D Fallback (R16-1, R16-2)', () => {
    it('[R16-2] preserves WebGL & Canvas2D quad/triangle clipping parity when valid near-1e6 geometry straddles maxX = 1_000_000', () => {
      const tris: Array<[number, number, number, number, number, number]> = [];
      const wglG = {
        fillStyle() { return wglG; },
        lineStyle() { return wglG; },
        fillRect() { return wglG; },
        fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
          tris.push([x0, y0, x1, y1, x2, y2]);
          return wglG;
        },
        beginPath() { return wglG; },
        moveTo() { return wglG; },
        lineTo() { return wglG; },
        strokePath() { return wglG; },
      };

      const polys: Array<Array<[number, number]>> = [];
      let curPoly: Array<[number, number]> = [];
      const c2dG = {
        fillStyle() { return c2dG; },
        lineStyle() { return c2dG; },
        fillRect() { return c2dG; },
        beginPath() { curPoly = []; return c2dG; },
        moveTo(x: number, y: number) { curPoly.push([x, y]); return c2dG; },
        lineTo(x: number, y: number) { curPoly.push([x, y]); return c2dG; },
        closePath() { return c2dG; },
        fillPath() { polys.push(curPoly); return c2dG; },
        strokePath() { return c2dG; },
      };

      // Diamond centered at (999_998, 700) with right vertex x1 = 1_000_008 straddling maxX = 1_000_000
      fillClippedTriangle(wglG, 999_998, 690, 1_000_008, 700, 999_998, 710, 999_900, 1_000_000, 74, 820);
      expect(
        tris.length,
        'R16-2: fillClippedTriangle must clip (not drop) valid near-1e6 triangle straddling maxX=1e6',
      ).toBeGreaterThan(0);
      for (const [x0, y0, x1, y1, x2, y2] of tris) {
        for (const vx of [x0, x1, x2]) {
          expect(vx).toBeGreaterThanOrEqual(999_900);
          expect(vx).toBeLessThanOrEqual(1_000_000);
        }
        for (const vy of [y0, y1, y2]) {
          expect(vy).toBeGreaterThanOrEqual(74);
          expect(vy).toBeLessThanOrEqual(820);
        }
      }

      const drewCanvasQuad = fillClippedQuadCanvas2D(
        c2dG,
        999_998,
        690,
        1_000_008,
        700,
        999_998,
        710,
        999_988,
        700,
        999_900,
        1_000_000,
        74,
        820,
      );
      expect(
        drewCanvasQuad,
        'R16-2: fillClippedQuadCanvas2D must clip (not drop) valid near-1e6 quad straddling maxX=1e6',
      ).toBe(true);
      expect(polys.length).toBe(1);
      for (const [vx, vy] of polys[0]!) {
        expect(vx).toBeGreaterThanOrEqual(999_900);
        expect(vx).toBeLessThanOrEqual(1_000_000);
        expect(vy).toBeGreaterThanOrEqual(74);
        expect(vy).toBeLessThanOrEqual(820);
      }
    });
  });

  describe('Audit R17 Canvas2D Fallbacks, Near-1e6 Parity, Zero-Orphan fillStyle & Null Guards (R17-1..R17-4)', () => {
    function makeC2DAndWGLSpies() {
      let wglFillStyles = 0;
      let wglStrokePaths = 0;
      const wglTris: Array<[number, number, number, number, number, number]> = [];
      const wglRects: Array<[number, number, number, number]> = [];
      const wglG = {
        fillStyle() {
          wglFillStyles += 1;
          return wglG;
        },
        lineStyle() {
          return wglG;
        },
        fillRect(x: number, y: number, w: number, h: number) {
          wglRects.push([x, y, w, h]);
          return wglG;
        },
        fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
          wglTris.push([x0, y0, x1, y1, x2, y2]);
          return wglG;
        },
        beginPath() {
          return wglG;
        },
        moveTo() {
          return wglG;
        },
        lineTo() {
          return wglG;
        },
        strokePath() {
          wglStrokePaths += 1;
          return wglG;
        },
      };

      let c2dFillStyles = 0;
      let c2dStrokePaths = 0;
      const c2dPolys: Array<Array<[number, number]>> = [];
      const c2dRects: Array<[number, number, number, number]> = [];
      let curPoly: Array<[number, number]> = [];
      const c2dG = {
        fillStyle() {
          c2dFillStyles += 1;
          return c2dG;
        },
        lineStyle() {
          return c2dG;
        },
        fillRect(x: number, y: number, w: number, h: number) {
          c2dRects.push([x, y, w, h]);
          return c2dG;
        },
        beginPath() {
          curPoly = [];
          return c2dG;
        },
        moveTo(x: number, y: number) {
          curPoly.push([x, y]);
          return c2dG;
        },
        lineTo(x: number, y: number) {
          curPoly.push([x, y]);
          return c2dG;
        },
        closePath() {
          return c2dG;
        },
        fillPath() {
          c2dPolys.push(curPoly);
          return c2dG;
        },
        strokePath() {
          c2dStrokePaths += 1;
          return c2dG;
        },
      };

      return {
        wglG,
        c2dG,
        wglTris,
        wglRects,
        c2dPolys,
        c2dRects,
        getWglFillStyles: () => wglFillStyles,
        getWglStrokePaths: () => wglStrokePaths,
        getC2dFillStyles: () => c2dFillStyles,
        getC2dStrokePaths: () => c2dStrokePaths,
      };
    }

    it('[R17-1] renders all 6 turret barrel silhouettes on Canvas2D without TypeError and guards null/malformed g, proj, zone, and clipBounds in turretVisuals', () => {
      const deliveries = [
        'rapid_stream',
        'pierce_slug',
        'breach_scatter',
        'escalating_lance',
        'delayed_mortar',
        'returning_blade',
      ] as const;

      for (const delivery of deliveries) {
        const spies = makeC2DAndWGLSpies();
        expect(
          () =>
            drawTurretBarrelProfile(
              spies.c2dG as never,
              270,
              820,
              -Math.PI / 2,
              4,
              delivery,
              0.7,
              true,
              true,
              1,
            ),
          `R17-1: Canvas2D drawTurretBarrelProfile(${delivery}) must not throw`,
        ).not.toThrow();
        expect(
          spies.c2dPolys.length,
          `R17-1: Canvas2D drawTurretBarrelProfile(${delivery}) must emit polygons`,
        ).toBeGreaterThan(0);
        expect(spies.getC2dStrokePaths()).toBe(0);
      }

      const validProj = {
        x: 270,
        y: 420,
        vx: 0,
        vy: -500,
        radius: 6,
        delivery: 'delayed_mortar' as const,
        targetX: 270,
        targetY: 300,
        blastRadius: 68,
        fuseProgress: 0.5,
      };
      const validZone = { x: 270, y: 400, radius: 60, remainingTicks: 60, maxTicks: 120 };
      const malformedG = {} as never;
      const validSpies = makeC2DAndWGLSpies();

      expect(() =>
        drawTurretBarrelProfile(null as never, 270, 820, -Math.PI / 2, 0, 'escalating_lance', 0.5, false, true, 1),
      ).not.toThrow();
      expect(() =>
        drawTurretBarrelProfile(malformedG, 270, 820, -Math.PI / 2, 0, 'returning_blade', 0.5, false, true, 1),
      ).not.toThrow();
      expect(() => drawDeliveryProjectile(null as never, validProj, true, 1, 100)).not.toThrow();
      expect(() => drawDeliveryProjectile(malformedG, validProj, true, 1, 100)).not.toThrow();
      expect(() => drawDeliveryProjectile(validSpies.wglG as never, null as never, true, 1, 100)).not.toThrow();
      expect(() =>
        drawDeliveryProjectile(validSpies.wglG as never, validProj, true, 1, 100, null as never),
      ).not.toThrow();
      expect(() =>
        drawDeliveryProjectile(
          validSpies.wglG as never,
          validProj,
          true,
          1,
          100,
          { minX: 50, maxX: 490, minY: 74, maxY: 820 },
          null as never,
        ),
      ).not.toThrow();
      expect(() => drawBurnZone(null as never, validZone, true, 1, 100)).not.toThrow();
      expect(() => drawBurnZone(malformedG, validZone, true, 1, 100)).not.toThrow();
      expect(() => drawBurnZone(validSpies.wglG as never, null as never, true, 1, 100)).not.toThrow();
      expect(() =>
        drawBurnZone(validSpies.wglG as never, validZone, true, 1, 100, null as never),
      ).not.toThrow();
    });

    it('[R17-2] guards null g/verts and preserves near-1e6 straddling clipping parity in fillStarPolyFast and fillThickLineFast', () => {
      const starVerts = new Float64Array([
        999_990, 690,
        1_000_008, 700,
        999_990, 710,
        999_982, 700,
      ]);
      const nearClip = { minX: 999_900, maxX: 1_000_000, minY: 74, maxY: 820 };

      expect(() => fillStarPolyFast(null as never, 999_994, 700, starVerts, 4, nearClip)).not.toThrow();
      expect(() =>
        fillStarPolyFast(makeC2DAndWGLSpies().wglG as never, 270, 400, null as never, 4, nearClip),
      ).not.toThrow();
      expect(() =>
        fillThickLineFast(null as never, 999_990, 700, 1_000_008, 700, 4, 0xf59e0b, 0.9, nearClip),
      ).not.toThrow();

      const starSpies = makeC2DAndWGLSpies();
      fillStarPolyFast(starSpies.wglG, 999_994, 700, starVerts, 4, nearClip);
      fillStarPolyFast(starSpies.c2dG, 999_994, 700, starVerts, 4, nearClip);
      expect(
        starSpies.wglTris.length,
        'R17-2: WebGL fillStarPolyFast must clip (not drop) near-1e6 polygon straddling maxX=1e6',
      ).toBeGreaterThan(0);
      expect(
        starSpies.c2dPolys.length,
        'R17-2: Canvas2D fillStarPolyFast must clip (not drop) near-1e6 polygon straddling maxX=1e6',
      ).toBeGreaterThan(0);
      for (const [x0, y0, x1, y1, x2, y2] of starSpies.wglTris) {
        for (const vx of [x0, x1, x2]) {
          expect(vx).toBeGreaterThanOrEqual(nearClip.minX);
          expect(vx).toBeLessThanOrEqual(nearClip.maxX);
        }
        for (const vy of [y0, y1, y2]) {
          expect(vy).toBeGreaterThanOrEqual(nearClip.minY);
          expect(vy).toBeLessThanOrEqual(nearClip.maxY);
        }
      }
      for (const poly of starSpies.c2dPolys) {
        for (const [vx, vy] of poly) {
          expect(vx).toBeGreaterThanOrEqual(nearClip.minX);
          expect(vx).toBeLessThanOrEqual(nearClip.maxX);
          expect(vy).toBeGreaterThanOrEqual(nearClip.minY);
          expect(vy).toBeLessThanOrEqual(nearClip.maxY);
        }
      }

      const lineSpies = makeC2DAndWGLSpies();
      fillThickLineFast(lineSpies.wglG, 999_990, 700, 1_000_008, 700, 4, 0xf59e0b, 0.9, nearClip);
      fillThickLineFast(lineSpies.c2dG, 999_990, 700, 1_000_008, 700, 4, 0xf59e0b, 0.9, nearClip);
      expect(
        lineSpies.wglTris.length,
        'R17-2: WebGL fillThickLineFast must clip (not drop) near-1e6 line straddling maxX=1e6',
      ).toBeGreaterThan(0);
      expect(
        lineSpies.c2dPolys.length,
        'R17-2: Canvas2D fillThickLineFast must clip (not drop) near-1e6 line straddling maxX=1e6',
      ).toBeGreaterThan(0);
      for (const [x0, y0, x1, y1, x2, y2] of lineSpies.wglTris) {
        for (const vx of [x0, x1, x2]) {
          expect(vx).toBeGreaterThanOrEqual(nearClip.minX);
          expect(vx).toBeLessThanOrEqual(nearClip.maxX);
        }
        for (const vy of [y0, y1, y2]) {
          expect(vy).toBeGreaterThanOrEqual(nearClip.minY);
          expect(vy).toBeLessThanOrEqual(nearClip.maxY);
        }
      }
      for (const poly of lineSpies.c2dPolys) {
        for (const [vx, vy] of poly) {
          expect(vx).toBeGreaterThanOrEqual(nearClip.minX);
          expect(vx).toBeLessThanOrEqual(nearClip.maxX);
          expect(vy).toBeGreaterThanOrEqual(nearClip.minY);
          expect(vy).toBeLessThanOrEqual(nearClip.maxY);
        }
      }
    });

    it('[R17-3] emits 0 orphan fillStyle calls when clipped empty across fillThickLineFast, AshlingShieldShatterPool.draw, and drawAshWarderBulwarkField', () => {
      const clip = { minX: 50, maxX: 490, minY: 74, maxY: 820 };

      // 1. fillThickLineFast completely left of clipBounds
      const lineSpies = makeC2DAndWGLSpies();
      fillThickLineFast(lineSpies.wglG, 10, 400, 40, 400, 3, 0xf59e0b, 0.9, clip);
      fillThickLineFast(lineSpies.c2dG, 10, 400, 40, 400, 3, 0xf59e0b, 0.9, clip);
      expect(lineSpies.wglTris.length).toBe(0);
      expect(lineSpies.getWglFillStyles(), 'R17-3a: WebGL fillThickLineFast clipped-empty emits 0 fillStyle').toBe(0);
      expect(lineSpies.c2dPolys.length).toBe(0);
      expect(lineSpies.getC2dFillStyles(), 'R17-3a: Canvas2D fillThickLineFast clipped-empty emits 0 fillStyle').toBe(0);

      // 2. AshlingShieldShatterPool.draw with burst far left of minX=50
      const shatterPool = new AshlingShieldShatterPool();
      shatterPool.triggerShieldShatter(0, 400, 12);
      const shatterSpies = makeC2DAndWGLSpies();
      shatterPool.draw(shatterSpies.wglG, true, 1, clip);
      shatterPool.draw(shatterSpies.c2dG, true, 1, clip);
      expect(shatterSpies.wglTris.length).toBe(0);
      expect(
        shatterSpies.getWglFillStyles(),
        'R17-3b: WebGL AshlingShieldShatterPool off-edge burst emits 0 fillStyle',
      ).toBe(0);
      expect(shatterSpies.c2dPolys.length).toBe(0);
      expect(
        shatterSpies.getC2dFillStyles(),
        'R17-3b: Canvas2D AshlingShieldShatterPool off-edge burst emits 0 fillStyle',
      ).toBe(0);

      // 3. drawAshWarderBulwarkField corner miss (25, 49, r=32 => dist to (50,74) = 35.355 > maxReach = 35.2)
      const bulwarkMiss = makeC2DAndWGLSpies();
      drawAshWarderBulwarkField(bulwarkMiss.wglG, 25, 49, 32, true, 1, 500, clip);
      drawAshWarderBulwarkField(bulwarkMiss.c2dG, 25, 49, 32, true, 1, 500, clip);
      expect(bulwarkMiss.wglTris.length).toBe(0);
      expect(
        bulwarkMiss.getWglFillStyles(),
        'R17-3c: WebGL drawAshWarderBulwarkField corner miss emits 0 fillStyle',
      ).toBe(0);
      expect(bulwarkMiss.c2dPolys.length).toBe(0);
      expect(
        bulwarkMiss.getC2dFillStyles(),
        'R17-3c: Canvas2D drawAshWarderBulwarkField corner miss emits 0 fillStyle',
      ).toBe(0);

      // 4. drawAshWarderBulwarkField corner graze where circle enters clipBounds still renders clipped geometry
      const bulwarkHit = makeC2DAndWGLSpies();
      drawAshWarderBulwarkField(bulwarkHit.wglG, 25, 49, 44, true, 1, 500, clip);
      drawAshWarderBulwarkField(bulwarkHit.c2dG, 25, 49, 44, true, 1, 500, clip);
      expect(bulwarkHit.wglTris.length).toBeGreaterThan(0);
      expect(bulwarkHit.c2dPolys.length).toBeGreaterThan(0);
    });

    it('[R17-4] supports Canvas2D fallback, null/malformed guards, and zero-orphan clipped fillStyle in drawTurretAimPreview, drawClimaxTideRecede, and drawClimaxVictoryCrest', () => {
      const deliveries = [
        'rapid_stream',
        'pierce_slug',
        'breach_scatter',
        'escalating_lance',
        'delayed_mortar',
        'returning_blade',
      ] as const;

      for (const delivery of deliveries) {
        const spies = makeC2DAndWGLSpies();
        const input = {
          delivery,
          turretX: 270,
          turretY: 820,
          aimX: 270,
          aimY: 420,
          aimAngle: -Math.PI / 2,
          roadLeft: 50,
          roadRight: 490,
          topEngageY: 74,
          clipTopY: 114,
          defenseLineY: 820,
          heatRatio: 0.45,
          spreadRad: 0.08,
          heatSpreadRad: 0.04,
          range: 700,
          optimalRangeMax: 270,
          blastRadius: 68,
          shotsFired: 2,
          inRedline: false,
          overheated: false,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 320,
        };
        expect(
          () => drawTurretAimPreview(spies.c2dG as never, input),
          `R17-4: Canvas2D drawTurretAimPreview(${delivery}) must not throw`,
        ).not.toThrow();
        expect(
          spies.c2dPolys.length,
          `R17-4: Canvas2D drawTurretAimPreview(${delivery}) must emit polygons`,
        ).toBeGreaterThan(0);
        expect(spies.getC2dStrokePaths()).toBe(0);
      }

      // Clipped-empty aim preview (clipTopY >= defenseLineY) emits 0 primitives AND 0 orphan fillStyle
      const emptyAim = makeC2DAndWGLSpies();
      const emptyAimInput = {
        delivery: 'pierce_slug' as const,
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 360,
        aimAngle: -Math.PI / 2,
        roadLeft: 50,
        roadRight: 490,
        topEngageY: 74,
        clipTopY: 820,
        defenseLineY: 820,
        heatRatio: 0.2,
        spreadRad: 0.02,
        heatSpreadRad: 0.01,
        range: 700,
        optimalRangeMax: 270,
        blastRadius: 68,
        shotsFired: 0,
        inRedline: false,
        overheated: false,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 320,
      };
      drawTurretAimPreview(emptyAim.wglG as never, emptyAimInput);
      drawTurretAimPreview(emptyAim.c2dG as never, emptyAimInput);
      expect(emptyAim.wglTris.length).toBe(0);
      expect(emptyAim.getWglFillStyles(), 'R17-4: WebGL clipped-empty aim preview emits 0 fillStyle').toBe(0);
      expect(emptyAim.c2dPolys.length).toBe(0);
      expect(emptyAim.getC2dFillStyles(), 'R17-4: Canvas2D clipped-empty aim preview emits 0 fillStyle').toBe(0);

      // Non-empty clip rect where mortar preview at aimY=120 sits completely above clipTopY=700 must emit 0 orphan fillStyle
      const offMortar = makeC2DAndWGLSpies();
      const offMortarInput = {
        ...emptyAimInput,
        delivery: 'delayed_mortar' as const,
        aimY: 120,
        clipTopY: 700,
        defenseLineY: 820,
      };
      drawTurretAimPreview(offMortar.wglG as never, offMortarInput);
      drawTurretAimPreview(offMortar.c2dG as never, offMortarInput);
      expect(offMortar.wglTris.length).toBe(0);
      expect(offMortar.getWglFillStyles(), 'R17-4b: WebGL clipped-out mortar preview emits 0 fillStyle').toBe(0);
      expect(offMortar.c2dPolys.length).toBe(0);
      expect(offMortar.getC2dFillStyles(), 'R17-4b: Canvas2D clipped-out mortar preview emits 0 fillStyle').toBe(0);

      // Malformed / null guards on drawTurretAimPreview
      expect(() => drawTurretAimPreview({} as never, emptyAimInput)).not.toThrow();

      // Victory Outro: Canvas2D fallback + null/malformed guards
      const outroCtrl = new ClimaxVictoryOutroController();
      outroCtrl.start(true);
      const snap = outroCtrl.update(2000, DEFAULT_ACCESSIBILITY);

      const tideSpies = makeC2DAndWGLSpies();
      expect(
        () => drawClimaxTideRecede(tideSpies.c2dG as never, snap, DEFAULT_ACCESSIBILITY),
        'R17-4: Canvas2D drawClimaxTideRecede must not throw',
      ).not.toThrow();
      expect(tideSpies.c2dRects.length).toBeGreaterThan(0);
      expect(tideSpies.c2dPolys.length).toBeGreaterThan(0);
      expect(tideSpies.getC2dStrokePaths()).toBe(0);

      const crestSpies = makeC2DAndWGLSpies();
      expect(
        () => drawClimaxVictoryCrest(crestSpies.c2dG as never, { alpha: 1, scale: 1, flashEnabled: true, flashIntensity: 1 }),
        'R17-4: Canvas2D drawClimaxVictoryCrest must not throw',
      ).not.toThrow();
      expect(crestSpies.c2dPolys.length).toBeGreaterThan(0);
      expect(crestSpies.getC2dStrokePaths()).toBe(0);

      expect(() => drawClimaxTideRecede(null as never, snap, DEFAULT_ACCESSIBILITY)).not.toThrow();
      expect(() => drawClimaxTideRecede({} as never, snap, DEFAULT_ACCESSIBILITY)).not.toThrow();
      expect(() => drawClimaxTideRecede(tideSpies.wglG as never, null as never, DEFAULT_ACCESSIBILITY)).not.toThrow();
      expect(() => drawClimaxVictoryCrest(null as never, { alpha: 1 })).not.toThrow();
      expect(() => drawClimaxVictoryCrest({} as never, { alpha: 1 })).not.toThrow();
    });

    it('[R17-5] preserves lazy fillStyle across clipped returning_blade return-dash chevron (clipTopY=480 color + clipTopY=630 non-zero fillStyle)', () => {
      function makeColorTrackingSpies() {
        let wglCurColor = -1;
        let wglCurAlpha = -1;
        let wglFillStyleCalls = 0;
        const wglFillStyleColors: number[] = [];
        const wglTriColors: number[] = [];
        const wglG = {
          fillStyle(color: number, alpha = 1) {
            wglFillStyleCalls += 1;
            wglCurColor = color;
            wglCurAlpha = alpha;
            wglFillStyleColors.push(color);
            return wglG;
          },
          fillTriangle() {
            wglTriColors.push(wglCurColor);
            return wglG;
          },
        };

        let c2dCurColor = -1;
        let c2dCurAlpha = -1;
        let c2dFillStyleCalls = 0;
        const c2dFillStyleColors: number[] = [];
        const c2dPolyColors: number[] = [];
        const c2dG = {
          fillStyle(color: number, alpha = 1) {
            c2dFillStyleCalls += 1;
            c2dCurColor = color;
            c2dCurAlpha = alpha;
            c2dFillStyleColors.push(color);
            return c2dG;
          },
          beginPath() {
            return c2dG;
          },
          moveTo() {
            return c2dG;
          },
          lineTo() {
            return c2dG;
          },
          closePath() {
            return c2dG;
          },
          fillPath() {
            c2dPolyColors.push(c2dCurColor);
            return c2dG;
          },
        };

        return {
          wglG,
          c2dG,
          wglFillStyleColors,
          wglTriColors,
          c2dFillStyleColors,
          c2dPolyColors,
          getWglFillStyleCalls: () => wglFillStyleCalls,
          getWglCurAlpha: () => wglCurAlpha,
          getC2dFillStyleCalls: () => c2dFillStyleCalls,
          getC2dCurAlpha: () => c2dCurAlpha,
        };
      }

      const baseInput = {
        delivery: 'returning_blade' as const,
        turretX: 270,
        turretY: 820,
        aimX: 270,
        aimY: 120,
        aimAngle: -Math.PI / 2,
        roadLeft: 50,
        roadRight: 490,
        topEngageY: 74,
        defenseLineY: 820,
        heatRatio: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        range: 900,
        optimalRangeMax: 270,
        blastRadius: 26,
        shotsFired: 0,
        inRedline: false,
        overheated: false,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 0,
      };

      // Case 1: clipTopY = 480 — outbound dashes (k=0,1) emit cyan 0xc2ecff, return dashes i=0..3 + chevron clip empty,
      // then visible return dashes i=4..6 MUST commit and render with gold 0xfef08a (never stale cyan 0xc2ecff).
      const c480 = makeColorTrackingSpies();
      drawTurretAimPreview(c480.wglG as never, { ...baseInput, clipTopY: 480 });
      drawTurretAimPreview(c480.c2dG as never, { ...baseInput, clipTopY: 480 });
      expect(c480.wglTriColors.length).toBeGreaterThan(0);
      expect(c480.c2dPolyColors.length).toBeGreaterThan(0);
      expect(
        c480.wglFillStyleColors,
        'R17-5 clipTopY=480 WebGL must commit gold return color 0xfef08a after clipped chevron',
      ).toContain(0xfef08a);
      expect(
        c480.wglTriColors.filter((c) => c === 0xfef08a).length,
        'R17-5 clipTopY=480 WebGL visible return dashes i=4..6 must render in 0xfef08a',
      ).toBeGreaterThanOrEqual(6);
      expect(
        c480.c2dFillStyleColors,
        'R17-5 clipTopY=480 Canvas2D must commit gold return color 0xfef08a after clipped chevron',
      ).toContain(0xfef08a);
      expect(
        c480.c2dPolyColors.filter((c) => c === 0xfef08a).length,
        'R17-5 clipTopY=480 Canvas2D visible return dashes i=4..6 must render in 0xfef08a',
      ).toBeGreaterThanOrEqual(3);

      // Case 2: clipTopY = 630 — all outbound dashes & return i=0..3 + chevron clip empty,
      // then visible return dashes i=5,6 MUST commit exact 2-pass fillStyle (0x0d1015 backing + 0xfef08a gold, never unstyled -1).
      const c630 = makeColorTrackingSpies();
      drawTurretAimPreview(c630.wglG as never, { ...baseInput, clipTopY: 630 });
      drawTurretAimPreview(c630.c2dG as never, { ...baseInput, clipTopY: 630 });
      expect(c630.wglTriColors.length).toBeGreaterThan(0);
      expect(c630.c2dPolyColors.length).toBeGreaterThan(0);
      expect(
        c630.getWglFillStyleCalls(),
        'R17-5 clipTopY=630 WebGL must commit exact 2-pass fillStyle (backing + gold)',
      ).toBe(2);
      expect(
        c630.wglTriColors.every((c) => c === 0x0d1015 || c === 0xfef08a),
        'R17-5 clipTopY=630 WebGL every drawn return triangle must use 0x0d1015 backing or 0xfef08a (never unstyled -1)',
      ).toBe(true);
      expect(c630.wglTriColors.some((c) => c === 0xfef08a)).toBe(true);
      expect(
        c630.getC2dFillStyleCalls(),
        'R17-5 clipTopY=630 Canvas2D must commit exact 2-pass fillStyle (backing + gold)',
      ).toBe(2);
      expect(
        c630.c2dPolyColors.every((c) => c === 0x0d1015 || c === 0xfef08a),
        'R17-5 clipTopY=630 Canvas2D every drawn return polygon must use 0x0d1015 backing or 0xfef08a (never unstyled -1)',
      ).toBe(true);
      expect(c630.c2dPolyColors.some((c) => c === 0xfef08a)).toBe(true);
    });

    it('[R17-6] guards partial/poly-only Canvas2D Graphics in drawAshWarderBulwarkField, AshlingShieldShatterPool.draw, and fillClippedStyledQuadCanvas2D, and enforces sub-epsilon corner-graze clipping parity', () => {
      const clip = { minX: 50, maxX: 490, minY: 74, maxY: 820 };
      const shatter = new AshlingShieldShatterPool();
      shatter.triggerShieldShatter(270, 380, 20);
      const auraCollapse = new AshlingAuraCollapsePool();
      auraCollapse.triggerAuraCollapse(270, 380, 96);

      // 1. Partial Graphics `{ fillStyle() {} }` (missing beginPath/moveTo/lineTo/lineStyle/strokePath)
      //    must fail closed with 0 throws and 0 orphan fillStyle calls (clipped & unclipped).
      let partialFillStyles = 0;
      const partialG = {
        fillStyle() {
          partialFillStyles += 1;
          return partialG;
        },
      };
      expect(
        () => drawAshWarderBulwarkField(partialG as never, 270, 380, 96, true, 1, 0, clip),
        'R17-6: clipped drawAshWarderBulwarkField must not throw on partial { fillStyle }',
      ).not.toThrow();
      expect(
        () => drawAshWarderBulwarkField(partialG as never, 270, 380, 96, true, 1, 0),
        'R17-6: unclipped drawAshWarderBulwarkField must not throw on partial { fillStyle }',
      ).not.toThrow();
      expect(
        () => shatter.draw(partialG as never, true, 1, clip),
        'R17-6: clipped AshlingShieldShatterPool.draw must not throw on partial { fillStyle }',
      ).not.toThrow();
      expect(
        () => shatter.draw(partialG as never, true, 1),
        'R17-6: unclipped AshlingShieldShatterPool.draw must not throw on partial { fillStyle }',
      ).not.toThrow();
      expect(
        () => auraCollapse.draw(partialG as never, true, 1, clip),
        'R17-6: clipped AshlingAuraCollapsePool.draw must not throw on partial { fillStyle }',
      ).not.toThrow();
      expect(
        () => auraCollapse.draw(partialG as never, true, 1),
        'R17-6: unclipped AshlingAuraCollapsePool.draw must not throw on partial { fillStyle }',
      ).not.toThrow();
      expect(
        () =>
          fillClippedStyledQuadCanvas2D(
            partialG as never,
            100,
            100,
            140,
            100,
            140,
            140,
            100,
            140,
            50,
            490,
            74,
            820,
            0x38bdf8,
            0.8,
            false,
          ),
        'R17-6: fillClippedStyledQuadCanvas2D must not throw on partial { fillStyle }',
      ).not.toThrow();
      expect(
        partialFillStyles,
        'R17-6: partial { fillStyle } must emit 0 orphan fillStyle calls across all ring/bulwark/shatter draws',
      ).toBe(0);

      // 2. Minimal Canvas2D poly-only Graphics (no lineStyle, no strokePath, no fillTriangle)
      //    must render unclipped & clipped without TypeError.
      let polyFillStyles = 0;
      let polyFillPaths = 0;
      const polyOnlyC2D = {
        fillStyle() {
          polyFillStyles += 1;
          return polyOnlyC2D;
        },
        beginPath() {
          return polyOnlyC2D;
        },
        moveTo() {
          return polyOnlyC2D;
        },
        lineTo() {
          return polyOnlyC2D;
        },
        closePath() {
          return polyOnlyC2D;
        },
        fillPath() {
          polyFillPaths += 1;
          return polyOnlyC2D;
        },
      };
      expect(
        () => drawAshWarderBulwarkField(polyOnlyC2D as never, 270, 380, 96, true, 1, 0),
        'R17-6: unclipped drawAshWarderBulwarkField must not throw on poly-only Canvas2D Graphics',
      ).not.toThrow();
      expect(
        () => shatter.draw(polyOnlyC2D as never, true, 1),
        'R17-6: unclipped AshlingShieldShatterPool.draw must not throw on poly-only Canvas2D Graphics',
      ).not.toThrow();
      expect(
        () => auraCollapse.draw(polyOnlyC2D as never, true, 1),
        'R17-6: unclipped AshlingAuraCollapsePool.draw must not throw on poly-only Canvas2D Graphics',
      ).not.toThrow();
      expect(polyFillStyles).toBeGreaterThan(0);
      expect(polyFillPaths).toBeGreaterThan(0);

      // 2b. Clipped-empty AshlingAuraCollapsePool.draw must emit 0 orphan fillStyle on both WebGL & Canvas2D
      const offAura = new AshlingAuraCollapsePool();
      offAura.triggerAuraCollapse(-500, -500, 96);
      const offAuraSpies = makeC2DAndWGLSpies();
      offAura.draw(offAuraSpies.wglG as never, true, 1, clip);
      offAura.draw(offAuraSpies.c2dG as never, true, 1, clip);
      expect(offAuraSpies.getWglFillStyles(), 'R17-6: clipped-empty AshlingAuraCollapsePool WebGL emits 0 fillStyle').toBe(0);
      expect(offAuraSpies.getC2dFillStyles(), 'R17-6: clipped-empty AshlingAuraCollapsePool Canvas2D emits 0 fillStyle').toBe(0);

      // 3. Corner-grazing sub-epsilon-area parity: quad clipping to a tiny corner triangle of
      //    area2 = 0.5 * 1e-4 * 1e-4 = 5e-9 (<= 1e-6) must emit 0 fillStyle and 0 paths on Canvas2D,
      //    matching WebGL exactly.
      const grazeSpies = makeC2DAndWGLSpies();
      const eps = 1e-4;
      const emitted = fillClippedStyledQuadCanvas2D(
        grazeSpies.c2dG as never,
        50 - 10,
        74 + eps,
        50 + eps,
        74 - 10,
        50 - 20,
        74 - 20,
        50 - 30,
        74 - 5,
        50,
        490,
        74,
        820,
        0x38bdf8,
        0.8,
        false,
      );
      expect(
        emitted,
        'R17-6: fillClippedStyledQuadCanvas2D must reject sub-epsilon corner-grazing sliver (|area2| <= 1e-6)',
      ).toBe(false);
      expect(
        grazeSpies.getC2dFillStyles(),
        'R17-6: fillClippedStyledQuadCanvas2D must emit 0 orphan fillStyle on sub-epsilon corner sliver',
      ).toBe(0);
      expect(grazeSpies.c2dPolys.length).toBe(0);

      // Also verify drawAshWarderBulwarkField corner-grazing parity between WebGL and Canvas2D
      // Place center just outside top-left corner so outer hex ring grazes corner within ~1e-5px
      const ringGrazeSpies = makeC2DAndWGLSpies();
      const grazeR = 20;
      const grazeHalfDiag = (grazeR + 1.2) * Math.SQRT1_2;
      drawAshWarderBulwarkField(
        ringGrazeSpies.wglG as never,
        50 - grazeHalfDiag + 1e-5,
        74 - grazeHalfDiag + 1e-5,
        grazeR,
        true,
        1,
        0,
        clip,
      );
      drawAshWarderBulwarkField(
        ringGrazeSpies.c2dG as never,
        50 - grazeHalfDiag + 1e-5,
        74 - grazeHalfDiag + 1e-5,
        grazeR,
        true,
        1,
        0,
        clip,
      );
      expect(
        ringGrazeSpies.getC2dFillStyles(),
        'R17-6: corner-grazing drawAshWarderBulwarkField Canvas2D fillStyle count must match WebGL',
      ).toBe(ringGrazeSpies.getWglFillStyles());
    });
  });
});
