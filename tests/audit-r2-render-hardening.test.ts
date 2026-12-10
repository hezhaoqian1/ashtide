import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  HitFlashController,
  HordeSpecialFxController,
  ScreenShakeController,
  drawScorchHexerDetailOverlay,
  drawSlagAegisDetailOverlay,
  writeExpansionAshlingHullVerts,
} from '../src/render/index';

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
});
