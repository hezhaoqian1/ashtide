import { describe, expect, it } from 'vitest';
import {
  AshlingAuraCollapsePool,
  AshlingShieldShatterPool,
  BossDeathFxController,
  BossPresentationController,
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  HitFlashController,
  HordeSpecialFxController,
  KnockbackAfterimagePool,
  ScreenShakeController,
  computeHorizonHordeState,
  drawAshWarderBulwarkField,
  drawAshWarderDetailOverlay,
  drawBurnZone,
  drawDeliveryProjectile,
  drawFlareSkitterDetailOverlay,
  drawScorchHexerDetailOverlay,
  drawSlagAegisDetailOverlay,
  drawSlagAegisShieldHitFlash,
  drawSlagAegisShieldNonFlashCue,
  drawTurretBarrelProfile,
  fillClippedConvexPolyCanvas2D,
  fillClippedQuadCanvas2D,
  fillClippedStyledQuadCanvas2D,
  fillClippedTriangle,
  fillClippedTriangleCanvas2D,
  fillStarPolyFast,
  fillThickLineFast,
  normalizeAccessibility,
  writeExpansionAshlingHullVerts,
} from '../src/render/index';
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

    // Case 3: Maps prune cleanly after huge dtMs without leaking old target keys
    for (let i = 0; i < 64; i += 1) {
      ctrl.trigger(`leak-${i}`, 0.2, false);
    }
    ctrl.update(1e18);
    const internal = ctrl as unknown as {
      entries: Map<string, unknown>;
      lastTriggerMs: Map<string, number>;
      lastBrightFlashMs: Map<string, number>;
    };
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

  it('[Audit R8 P2-2] falls back to (0, -1) instead of (0, 0) in drawDeliveryProjectile when Math.hypot(vx, vy) overflows', () => {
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
    const recFallback = recordTris();
    drawDeliveryProjectile(
      recFallback.g as never,
      {
        x: 270,
        y: 500,
        vx: 0,
        vy: -1,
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
      'R8-P2-2: overflowing vx/vy=1.5e308 matches canonical (0,-1) fallback geometry instead of collapsing to (0,0)',
    ).toEqual(recFallback.tris);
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
      view[0]!.x,
      'R9-P2-2: right-side originX=1.49e308 in [1e308, 1.5e308] corridor must project to right flank (>= 1.5e308), not left flank',
    ).toBeGreaterThanOrEqual(1.5e308);
  });
});
