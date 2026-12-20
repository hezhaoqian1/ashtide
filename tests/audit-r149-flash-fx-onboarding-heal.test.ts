import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  ONBOARDING_AIM_MOVE_THRESHOLD_PX,
  ONBOARDING_AIM_TIMEOUT_MS,
  ONBOARDING_CONFIRM_DONE_MS,
  ONBOARDING_CONFIRM_STEP_MS,
  ONBOARDING_NEW_TURRET_TIP_DURATION_MS,
  ONBOARDING_THERMAL_MANUAL_COOL_HOLD_MS,
  ONBOARDING_THERMAL_RESCUE_DURATION_MS,
  ONBOARDING_THROTTLE_TIMEOUT_MS,
  OnboardingFlowController,
} from '../src/game/onboardingFlow.ts';
import {
  computeScorchHexerSightPipGeometry,
  type MutableScorchHexerSightPipGeometry,
} from '../src/render/ashlingVisuals.ts';
import {
  BossDeathFxController,
  ScrapDebrisPool,
  type BossDeathRoadBounds,
} from '../src/render/bossDeathFx.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import {
  OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
  OVERHEAT_RECOVERY_DURATION_MS,
  OverheatRecoveryFxController,
  type OverheatRecoveryClipBounds,
  type OverheatRecoveryGraphicsLike,
} from '../src/render/overheatRecoveryFx.ts';
import {
  FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX,
  FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX,
  FIELD_REPAIR_EMPOWER_PULSE_HZ,
  drawFieldRepairEmpowerCue,
  drawTurretFieldRepairEmpowerCue,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';
import { ROAD_LEFT, ROAD_RIGHT, TURRET_X, TURRET_Y } from '../src/sim/constants.ts';

// ---------------------------------------------------------------------------
// Minimal Zero-Any Test Helpers
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface DirectSpyGfx extends GraphicsLike {
  nanCount: number;
  negZeroCount: number;
  strokePathCalls: number;
  rects: RecordedRect[];
  clear(): DirectSpyGfx;
}

function createDirectSpyGfx(): DirectSpyGfx {
  const rects: RecordedRect[] = [];
  let color = 0;
  let alpha = 1;
  const checkNums = (...nums: number[]): void => {
    for (let i = 0; i < nums.length; i += 1) {
      const v = nums[i]!;
      if (!Number.isFinite(v)) {
        gfx.nanCount += 1;
      }
      if (Object.is(v, -0)) {
        gfx.negZeroCount += 1;
      }
    }
  };
  const gfx: DirectSpyGfx = {
    nanCount: 0,
    negZeroCount: 0,
    strokePathCalls: 0,
    rects,
    clear() {
      rects.length = 0;
      gfx.nanCount = 0;
      gfx.negZeroCount = 0;
      gfx.strokePathCalls = 0;
      return gfx;
    },
    fillStyle(c: number, a = 1) {
      checkNums(c, a);
      color = c;
      alpha = a;
      return gfx;
    },
    lineStyle(w: number, c: number, a = 1) {
      checkNums(w, c, a);
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      checkNums(x, y, w, h, alpha);
      rects.push({ color, alpha, x, y, w, h });
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      checkNums(x0, y0, x1, y1, x2, y2, alpha);
      return gfx;
    },
    beginPath() {
      return gfx;
    },
    moveTo() {
      return gfx;
    },
    lineTo() {
      return gfx;
    },
    strokePath() {
      gfx.strokePathCalls += 1;
      return gfx;
    },
  };
  return gfx;
}

class SpyRecoveryGfx implements OverheatRecoveryGraphicsLike {
  public fillStyleCalls = 0;
  public shapeCalls = 0;
  public nonFiniteCalls = 0;
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  constructor(mode: 'webgl' | 'canvas2d') {
    if (mode === 'webgl') {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        if (
          !Number.isFinite(x0) ||
          !Number.isFinite(y0) ||
          !Number.isFinite(x1) ||
          !Number.isFinite(y1) ||
          !Number.isFinite(x2) ||
          !Number.isFinite(y2)
        ) {
          this.nonFiniteCalls += 1;
        }
        this.shapeCalls += 1;
        return this;
      };
    }
  }

  public fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteCalls += 1;
    }
    this.fillStyleCalls += 1;
    return this;
  }

  public beginPath(): this {
    return this;
  }

  public moveTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.nonFiniteCalls += 1;
    }
    return this;
  }

  public lineTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.nonFiniteCalls += 1;
    }
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.shapeCalls += 1;
    return this;
  }
}

interface OverheatControllerInternals {
  slot: {
    active: boolean;
    elapsedMs: number;
  };
}

interface TimedPoolSlotInternals {
  elapsedMs: number;
  lifeMs: number;
  alpha: number;
}

interface ActiveMetaInternals {
  active: boolean;
}

interface ScrapPoolInternals {
  slots: TimedPoolSlotInternals[];
  meta: ActiveMetaInternals[];
}

interface BossDeathControllerInternals {
  sequenceRunning: boolean;
  sequenceElapsedMs: number;
  blastSlots: TimedPoolSlotInternals[];
  blastMeta: ActiveMetaInternals[];
  ringSlots: TimedPoolSlotInternals[];
  ringMeta: ActiveMetaInternals[];
  smokeSlots: TimedPoolSlotInternals[];
  smokeMeta: ActiveMetaInternals[];
  scrapPool: ScrapPoolInternals;
}

interface OnboardingControllerInternals {
  stepElapsedMs: number;
  aimMoveAccumPx: number;
  confirmText: string;
  confirmDurationMs: number;
  confirmRemainingMs: number;
  thermalRescueMode: 'none' | 'near_overheat' | 'overheat_lock';
  thermalRescueRemainingMs: number;
  manualCoolHoldMs: number;
  activeTurretTipId: string | null;
  turretTipRemainingMs: number;
}

const WORLD_CLIP_BOUNDS: TurretClipBounds = Object.freeze({
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: 66,
  maxY: 906,
});

const RECOVERY_CLIP_BOUNDS: OverheatRecoveryClipBounds = Object.freeze({
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: 74,
  maxY: 940,
});

const ROAD_BOUNDS: BossDeathRoadBounds = Object.freeze({
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
});

const POISONED_NON_FINITE_OR_NEG = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -1,
  -5000,
] as const;

// ---------------------------------------------------------------------------
// R149-4 (Render Part) [P2]: Turret Empower State 2 & Hexer Sight-Pip > 1e6
// ---------------------------------------------------------------------------

describe('[R149-4 · P2] turretVisuals drawFieldRepairEmpowerCue State 2 enforces > 1e6 fail-closed 0Hz steady state', () => {
  const peakTimeMs = 1000 / (4 * FIELD_REPAIR_EMPOWER_PULSE_HZ);
  const troughTimeMs = (3 * 1000) / (4 * FIELD_REPAIR_EMPOWER_PULSE_HZ);

  it('fails closed to exact 0Hz steady state for flashIntensity > 1e6 while preserving 2.5 -> 1 and NaN/±Inf/-0.5 -> 0 parity', () => {
    const gReduced = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(
        gReduced,
        TURRET_X,
        TURRET_Y,
        2.0,
        0,
        true,
        0,
        0,
        4,
        peakTimeMs,
        true,
        WORLD_CLIP_BOUNDS,
        1,
      ),
    ).toBe(2);

    const gPeakOne = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(
        gPeakOne,
        TURRET_X,
        TURRET_Y,
        2.0,
        0,
        true,
        0,
        0,
        4,
        peakTimeMs,
        false,
        WORLD_CLIP_BOUNDS,
        1,
      ),
    ).toBe(2);
    expect(gPeakOne.rects).not.toEqual(gReduced.rects);

    // Huge finite flashIntensity (> MAX_SAFE_TURRET_INTENSITY = 1e6) must fail closed to 0Hz steady state
    for (const hostileFi of [1e6 + 1, 1e9, 1e308, Number.MAX_VALUE] as const) {
      for (const tMs of [0, peakTimeMs, troughTimeMs] as const) {
        const gHostile = createDirectSpyGfx();
        const code = drawFieldRepairEmpowerCue(
          gHostile,
          TURRET_X,
          TURRET_Y,
          2.0,
          0,
          true,
          0,
          0,
          4,
          tMs,
          false,
          WORLD_CLIP_BOUNDS,
          hostileFi,
        );
        expect(code).toBe(2);
        expect(gHostile.nanCount).toBe(0);
        expect(gHostile.negZeroCount).toBe(0);
        expect(gHostile.strokePathCalls).toBe(0);
        expect(
          gHostile.rects,
          `flashIntensity=${String(hostileFi)} at t=${tMs} must match 0Hz steady state`,
        ).toEqual(gReduced.rects);
        const cyanRect = gHostile.rects.find((r) => r.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX);
        const goldRect = gHostile.rects.find((r) => r.color === FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX);
        expect(cyanRect?.alpha).toBeCloseTo(0.92, 6);
        expect(goldRect?.alpha).toBeCloseTo(0.93, 6);
      }

      // Scene adapter preserves the exact same fail-closed contract
      const gAdapter = createDirectSpyGfx();
      expect(
        drawTurretFieldRepairEmpowerCue(
          gAdapter,
          TURRET_X,
          TURRET_Y,
          {
            fieldRepairPostHoldEmpowerSec: 2.0,
            fieldRepairRepairedDuringCurrentHold: true,
            fieldRepairPostHoldMaxVolleys: 4,
          },
          peakTimeMs,
          false,
          WORLD_CLIP_BOUNDS,
          hostileFi,
        ),
      ).toBe(2);
      expect(gAdapter.rects).toEqual(gReduced.rects);
    }

    // Boundary <= 1e6 (2.5, 1e6) retains exact parity with flashIntensity = 1
    for (const validOver of [2.5, 1e6] as const) {
      const gOver = createDirectSpyGfx();
      expect(
        drawFieldRepairEmpowerCue(
          gOver,
          TURRET_X,
          TURRET_Y,
          2.0,
          0,
          true,
          0,
          0,
          4,
          peakTimeMs,
          false,
          WORLD_CLIP_BOUNDS,
          validOver,
        ),
      ).toBe(2);
      expect(gOver.rects).toEqual(gPeakOne.rects);
    }

    // Non-finite and <= 0 remain bit-exact 0Hz steady state
    for (const zeroFi of [0, -0, -0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      const gZero = createDirectSpyGfx();
      expect(
        drawFieldRepairEmpowerCue(
          gZero,
          TURRET_X,
          TURRET_Y,
          2.0,
          0,
          true,
          0,
          0,
          4,
          peakTimeMs,
          false,
          WORLD_CLIP_BOUNDS,
          zeroFi,
        ),
      ).toBe(2);
      expect(gZero.rects).toEqual(gReduced.rects);
    }
  });
});

describe('[R149-4 · P2] ashlingVisuals computeScorchHexerSightPipGeometry enforces > 1e6 fail-closed 0Hz static pip', () => {
  it('collapses effFlash > 1e6 to 0Hz static geometry matching reducedMotion/effFlash=0 while preserving <= 1e6 pulse parity', () => {
    const out: MutableScorchHexerSightPipGeometry = {
      pipY: 0,
      pipRx: 0,
      pipRy: 0,
      bkRx: 0,
      bkRy: 0,
    };

    for (const isShielded of [false, true] as const) {
      for (const isSwarmLod of [false, true] as const) {
        const refStatic = {
          ...computeScorchHexerSightPipGeometry(500, 14, 0.8, 0, 156, false, isShielded, isSwarmLod, out),
        };
        const refReduced = {
          ...computeScorchHexerSightPipGeometry(500, 14, 0.8, 1, 156, true, isShielded, isSwarmLod, out),
        };
        const refPulseOne = {
          ...computeScorchHexerSightPipGeometry(500, 14, 0.8, 1, 156, false, isShielded, isSwarmLod, out),
        };
        expect(refStatic).toEqual(refReduced);
        expect(refPulseOne.pipRx).toBeGreaterThan(refStatic.pipRx);
        expect(refPulseOne.pipRy).toBeGreaterThan(refStatic.pipRy);

        // Huge finite effFlash (> MAX_SAFE_ASHLING_INTENSITY = 1e6) must fail closed to 0Hz static pip
        for (const hostileFlash of [1e6 + 1, 1e9, 1e308, Number.MAX_VALUE] as const) {
          for (const tMs of [0, 156, 312, 468] as const) {
            const got = {
              ...computeScorchHexerSightPipGeometry(
                500,
                14,
                0.8,
                hostileFlash,
                tMs,
                false,
                isShielded,
                isSwarmLod,
                out,
              ),
            };
            expect(
              got,
              `shielded=${String(isShielded)} lod=${String(isSwarmLod)} effFlash=${String(hostileFlash)} t=${tMs}`,
            ).toEqual(refStatic);
          }
        }

        // Valid over-1 values <= 1e6 still clamp cleanly to 1
        for (const validOver of [2.5, 1e6] as const) {
          const gotOver = {
            ...computeScorchHexerSightPipGeometry(
              500,
              14,
              0.8,
              validOver,
              156,
              false,
              isShielded,
              isSwarmLod,
              out,
            ),
          };
          expect(gotOver).toEqual(refPulseOne);
        }

        // Non-finite and <= 0 remain static
        for (const zeroFlash of [0, -0, -0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
          const gotZero = {
            ...computeScorchHexerSightPipGeometry(
              500,
              14,
              0.8,
              zeroFlash,
              156,
              false,
              isShielded,
              isSwarmLod,
              out,
            ),
          };
          expect(gotZero).toEqual(refStatic);
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// R149-5 [P2]: OverheatRecoveryFxController & BossDeathFxController Self-Heal
// ---------------------------------------------------------------------------

describe('[R149-5 · P2] OverheatRecoveryFxController fails closed and self-heals on poisoned slot.elapsedMs', () => {
  it('suppresses render/snapshot and deactivates poisoned active slots on update(16) and update(0) without locking at 100% alpha', () => {
    for (const poisonedElapsed of POISONED_NON_FINITE_OR_NEG) {
      for (const dtStep of [16, 0] as const) {
        const ctrl = new OverheatRecoveryFxController();
        expect(
          ctrl.trigger({
            x: 270,
            y: 860,
            angle: -Math.PI * 0.5,
            barrelLength: 34,
            recoilTier: 'medium',
          }),
        ).toBe(true);

        const internals = ctrl as unknown as OverheatControllerInternals;
        internals.slot.elapsedMs = poisonedElapsed;

        // Even before update(), render() must fail closed with 0 draws across WebGL & Canvas2D
        const webgl = new SpyRecoveryGfx('webgl');
        const canvas2d = new SpyRecoveryGfx('canvas2d');
        ctrl.render(webgl, RECOVERY_CLIP_BOUNDS, DEFAULT_ACCESSIBILITY);
        ctrl.render(canvas2d, RECOVERY_CLIP_BOUNDS, DEFAULT_ACCESSIBILITY);
        expect(
          webgl.fillStyleCalls + webgl.shapeCalls,
          `webgl render fail-closed for elapsedMs=${String(poisonedElapsed)}`,
        ).toBe(0);
        expect(
          canvas2d.fillStyleCalls + canvas2d.shapeCalls,
          `canvas2d render fail-closed for elapsedMs=${String(poisonedElapsed)}`,
        ).toBe(0);
        expect(ctrl.getSnapshot()).toBeNull();

        // update() must self-heal active -> false and elapsedMs -> 0 immediately
        ctrl.update(dtStep);
        expect(
          ctrl.isActive(),
          `isActive after update(${dtStep}) for elapsedMs=${String(poisonedElapsed)}`,
        ).toBe(false);
        expect(internals.slot.active).toBe(false);
        expect(internals.slot.elapsedMs).toBe(0);
        expect(ctrl.getSnapshot()).toBeNull();

        // Subsequent fresh trigger after cooldown runs clean 260ms lifecycle
        ctrl.update(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
        expect(
          ctrl.trigger({
            x: 270,
            y: 860,
            angle: -Math.PI * 0.5,
          }),
        ).toBe(true);
        const freshWebgl = new SpyRecoveryGfx('webgl');
        ctrl.render(freshWebgl, RECOVERY_CLIP_BOUNDS, DEFAULT_ACCESSIBILITY);
        expect(freshWebgl.shapeCalls).toBeGreaterThan(0);
        ctrl.update(OVERHEAT_RECOVERY_DURATION_MS);
        expect(ctrl.isActive()).toBe(false);
      }
    }
  });
});

describe('[R149-5 · P2] BossDeathFxController and ScrapDebrisPool self-heal poisoned sequenceElapsedMs and sub-pool timers', () => {
  it('pre-heals poisoned sequenceElapsedMs (NaN, ±Infinity, negative, > MAX_SEQUENCE_ELAPSED_MS) so sequenceRunning never deadlocks', () => {
    const poisonedElapsedCases = [
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      -500,
      -1e9,
      1e20,
    ] as const;

    for (const poisonedElapsed of poisonedElapsedCases) {
      const fx = new BossDeathFxController();
      fx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 0x4242);
      const internals = fx as unknown as BossDeathControllerInternals;
      internals.sequenceElapsedMs = poisonedElapsed;

      for (let step = 0; step < 220; step += 1) {
        const fb = fx.update(16, DEFAULT_ACCESSIBILITY);
        expect(Number.isFinite(fx.getSequenceElapsedMs())).toBe(true);
        expect(fx.getSequenceElapsedMs()).toBeGreaterThanOrEqual(0);
        expect(fx.getSequenceElapsedMs()).toBeLessThanOrEqual(1e12);
        expect(Number.isFinite(fb.coreGlowAlpha)).toBe(true);
        expect(Number.isFinite(fb.originCueAlpha)).toBe(true);
        if (!fx.isActive()) {
          break;
        }
      }

      expect(
        fx.isActive(),
        `sequence must complete cleanly for sequenceElapsedMs=${String(poisonedElapsed)}`,
      ).toBe(false);
      expect(internals.sequenceRunning).toBe(false);
      expect(fx.getActiveExplosionsView().length).toBe(0);
      expect(fx.getActiveRingsView().length).toBe(0);
      expect(fx.getActiveSmokeView().length).toBe(0);
      expect(fx.getActiveScrapView().length).toBe(0);
    }
  });

  it('expires poisoned blast, ring, smoke, and scrap slots (poisoned elapsedMs or lifeMs) on update without phantom persistence', () => {
    const poisonedLifeValues = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0,
      -100,
    ] as const;

    // 1. Poison elapsedMs across all 4 sub-pools simultaneously
    for (const badElapsed of POISONED_NON_FINITE_OR_NEG) {
      const fx = new BossDeathFxController();
      fx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 0x1337);
      const internals = fx as unknown as BossDeathControllerInternals;

      // Capture active counts before poisoning index 0 of each sub-pool
      const blastsBefore = fx.getActiveExplosionsView().length;
      const ringsBefore = fx.getActiveRingsView().length;
      const smokeBefore = fx.getActiveSmokeView().length;
      const scrapBefore = fx.getActiveScrapView().length;
      expect(blastsBefore).toBeGreaterThan(0);
      expect(ringsBefore).toBeGreaterThan(0);
      expect(smokeBefore).toBeGreaterThan(0);
      expect(scrapBefore).toBeGreaterThan(0);

      internals.blastSlots[0]!.elapsedMs = badElapsed;
      internals.ringSlots[0]!.elapsedMs = badElapsed;
      internals.smokeSlots[0]!.elapsedMs = badElapsed;
      internals.scrapPool.slots[0]!.elapsedMs = badElapsed;

      fx.update(16, DEFAULT_ACCESSIBILITY);

      // Poisoned index-0 slots must immediately expire
      expect(internals.blastMeta[0]!.active, `blast elapsedMs=${String(badElapsed)}`).toBe(false);
      expect(internals.ringMeta[0]!.active, `ring elapsedMs=${String(badElapsed)}`).toBe(false);
      expect(internals.smokeMeta[0]!.active, `smoke elapsedMs=${String(badElapsed)}`).toBe(false);
      expect(internals.scrapPool.meta[0]!.active, `scrap elapsedMs=${String(badElapsed)}`).toBe(false);

      // Entire sequence still drains cleanly to inactive
      for (let i = 0; i < 200 && fx.isActive(); i += 1) {
        fx.update(16, DEFAULT_ACCESSIBILITY);
      }
      expect(fx.isActive()).toBe(false);
      expect(fx.getActiveExplosionsView().length).toBe(0);
      expect(fx.getActiveRingsView().length).toBe(0);
      expect(fx.getActiveSmokeView().length).toBe(0);
      expect(fx.getActiveScrapView().length).toBe(0);
    }

    // 2. Poison lifeMs across all 4 sub-pools simultaneously
    for (const badLife of poisonedLifeValues) {
      const fx = new BossDeathFxController();
      fx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 0x2468);
      const internals = fx as unknown as BossDeathControllerInternals;

      internals.blastSlots[0]!.lifeMs = badLife;
      internals.ringSlots[0]!.lifeMs = badLife;
      internals.smokeSlots[0]!.lifeMs = badLife;
      internals.scrapPool.slots[0]!.lifeMs = badLife;

      fx.update(16, DEFAULT_ACCESSIBILITY);

      expect(internals.blastMeta[0]!.active, `blast lifeMs=${String(badLife)}`).toBe(false);
      expect(internals.ringMeta[0]!.active, `ring lifeMs=${String(badLife)}`).toBe(false);
      expect(internals.smokeMeta[0]!.active, `smoke lifeMs=${String(badLife)}`).toBe(false);
      expect(internals.scrapPool.meta[0]!.active, `scrap lifeMs=${String(badLife)}`).toBe(false);

      for (let i = 0; i < 200 && fx.isActive(); i += 1) {
        fx.update(16, DEFAULT_ACCESSIBILITY);
      }
      expect(fx.isActive()).toBe(false);
    }

    // 3. Direct ScrapDebrisPool multi-substep path (dt > 16ms) with poisoned slot never stalls
    const pool = new ScrapDebrisPool();
    const fxForSeed = new BossDeathFxController();
    fxForSeed.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 0x9999);
    const fxInternals = fxForSeed as unknown as BossDeathControllerInternals;
    fxInternals.scrapPool.slots[0]!.elapsedMs = -1e9;
    fxInternals.scrapPool.slots[1]!.lifeMs = Number.POSITIVE_INFINITY;
    fxInternals.scrapPool.slots[2]!.elapsedMs = Number.NaN;
    fxForSeed.update(100, DEFAULT_ACCESSIBILITY);
    expect(fxInternals.scrapPool.meta[0]!.active).toBe(false);
    expect(fxInternals.scrapPool.meta[1]!.active).toBe(false);
    expect(fxInternals.scrapPool.meta[2]!.active).toBe(false);
    expect(pool.getActiveCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// R149-6 [P2]: OnboardingFlowController Timer & Accumulator Self-Heal
// ---------------------------------------------------------------------------

describe('[R149-6 · P2] OnboardingFlowController self-heals poisoned countdowns and accumulators while preserving valid freeze invariants', () => {
  const combatViewInput = {
    phase: 'combat' as const,
    isTouchMode: false,
    visualTimeMs: 500,
    flashEnabled: true,
    flashIntensity: 1,
  };

  it('self-heals poisoned confirmRemainingMs, thermalRescueRemainingMs, and turretTipRemainingMs (non-finite/negative -> immediate clear; > max -> clamp)', () => {
    // 1. confirmRemainingMs: non-finite/negative -> computeConfirmAlpha() === 0 & cleared on step
    for (const badVal of POISONED_NON_FINITE_OR_NEG) {
      const ctrl = new OnboardingFlowController({
        initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      ctrl.recordCardPicked();
      const internals = ctrl as unknown as OnboardingControllerInternals;
      internals.confirmRemainingMs = badVal;

      // Guard computeConfirmAlpha() even before step()
      const preView = ctrl.getViewState(combatViewInput);
      expect(
        preView.confirmAlpha,
        `pre-step confirmAlpha for confirmRemainingMs=${String(badVal)}`,
      ).toBe(0);
      expect(preView.confirmText).toBe('');

      ctrl.step(16, 'combat');
      expect(internals.confirmRemainingMs).toBe(0);
      expect(internals.confirmText).toBe('');
      expect(ctrl.getViewState(combatViewInput).confirmAlpha).toBe(0);
    }

    // confirmRemainingMs > max clamps back to max duration before subtracting safeDt
    const overConfirmCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    overConfirmCtrl.recordCardPicked();
    const overConfirmInternals = overConfirmCtrl as unknown as OnboardingControllerInternals;
    overConfirmInternals.confirmRemainingMs = 1e9;
    overConfirmCtrl.step(100, 'combat');
    expect(overConfirmInternals.confirmRemainingMs).toBeLessThanOrEqual(
      ONBOARDING_CONFIRM_DONE_MS - 100,
    );
    overConfirmCtrl.step(ONBOARDING_CONFIRM_DONE_MS, 'combat');
    expect(overConfirmInternals.confirmRemainingMs).toBe(0);
    expect(overConfirmInternals.confirmText).toBe('');
    expect(overConfirmCtrl.getViewState(combatViewInput).confirmAlpha).toBe(0);

    // 2. thermalRescueRemainingMs: non-finite/negative -> immediate clear; > max -> clamp to 7500ms
    for (const badVal of POISONED_NON_FINITE_OR_NEG) {
      const ctrl = new OnboardingFlowController({
        initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      ctrl.recordCardPicked();
      ctrl.step(ONBOARDING_CONFIRM_DONE_MS + 50, 'combat');
      expect(ctrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(true);
      const internals = ctrl as unknown as OnboardingControllerInternals;
      internals.thermalRescueRemainingMs = badVal;

      expect(
        ctrl.isThermalRescueActive(),
        `pre-step isThermalRescueActive for ${String(badVal)}`,
      ).toBe(false);
      ctrl.step(16, 'combat');
      expect(internals.thermalRescueMode).toBe('none');
      expect(internals.thermalRescueRemainingMs).toBe(0);
      expect(ctrl.isThermalRescueActive()).toBe(false);
    }

    const overRescueCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    overRescueCtrl.recordCardPicked();
    overRescueCtrl.step(ONBOARDING_CONFIRM_DONE_MS + 50, 'combat');
    expect(overRescueCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(true);
    const overRescueInternals = overRescueCtrl as unknown as OnboardingControllerInternals;
    overRescueInternals.thermalRescueRemainingMs = 1e9;
    overRescueCtrl.step(100, 'combat');
    expect(overRescueInternals.thermalRescueRemainingMs).toBeLessThanOrEqual(
      ONBOARDING_THERMAL_RESCUE_DURATION_MS - 100,
    );
    overRescueCtrl.step(ONBOARDING_THERMAL_RESCUE_DURATION_MS, 'combat');
    expect(overRescueInternals.thermalRescueMode).toBe('none');
    expect(overRescueInternals.thermalRescueRemainingMs).toBe(0);
    expect(overRescueCtrl.isThermalRescueActive()).toBe(false);

    // 3. turretTipRemainingMs: non-finite/negative -> clearTurretTip(); > max -> clamp to 6500ms
    for (const badVal of POISONED_NON_FINITE_OR_NEG) {
      const ctrl = new OnboardingFlowController({
        initialProgress: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      expect(ctrl.triggerNewTurretTip('ridgebreaker')).toBe(true);
      const internals = ctrl as unknown as OnboardingControllerInternals;
      internals.turretTipRemainingMs = badVal;

      expect(
        ctrl.isNewTurretTipActive(),
        `pre-step isNewTurretTipActive for ${String(badVal)}`,
      ).toBe(false);
      ctrl.step(16, 'combat');
      expect(internals.activeTurretTipId).toBeNull();
      expect(internals.turretTipRemainingMs).toBe(0);
      expect(ctrl.isNewTurretTipActive()).toBe(false);
    }

    const overTipCtrl = new OnboardingFlowController({
      initialProgress: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    expect(overTipCtrl.triggerNewTurretTip('cinderlob')).toBe(true);
    const overTipInternals = overTipCtrl as unknown as OnboardingControllerInternals;
    overTipInternals.turretTipRemainingMs = 1e9;
    overTipCtrl.step(100, 'combat');
    expect(overTipInternals.turretTipRemainingMs).toBeLessThanOrEqual(
      ONBOARDING_NEW_TURRET_TIP_DURATION_MS - 100,
    );
    overTipCtrl.step(ONBOARDING_NEW_TURRET_TIP_DURATION_MS, 'combat');
    expect(overTipInternals.activeTurretTipId).toBeNull();
    expect(overTipInternals.turretTipRemainingMs).toBe(0);
    expect(overTipCtrl.isNewTurretTipActive()).toBe(false);
  });

  it('self-heals poisoned accumulators (stepElapsedMs, manualCoolHoldMs, aimMoveAccumPx) to 0 before accumulating', () => {
    for (const badAccum of POISONED_NON_FINITE_OR_NEG) {
      // 1. stepElapsedMs on Step 1 ('aim')
      const aimTimeoutCtrl = new OnboardingFlowController({
        initialProgress: DEFAULT_ONBOARDING_PROGRESS,
      });
      const aimInternals = aimTimeoutCtrl as unknown as OnboardingControllerInternals;
      aimInternals.stepElapsedMs = badAccum;
      expect(aimTimeoutCtrl.step(ONBOARDING_AIM_TIMEOUT_MS - 100, 'combat')).toBe(false);
      expect(aimTimeoutCtrl.getStep()).toBe('aim');
      expect(aimTimeoutCtrl.step(100, 'combat')).toBe(true);
      expect(aimTimeoutCtrl.getStep()).toBe('throttle_redline');

      // 2. stepElapsedMs on Step 2 ('throttle_redline')
      const throttleTimeoutCtrl = new OnboardingFlowController({
        initialProgress: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
      });
      const throttleInternals = throttleTimeoutCtrl as unknown as OnboardingControllerInternals;
      throttleInternals.stepElapsedMs = badAccum;
      expect(throttleTimeoutCtrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS - 100, 'combat')).toBe(false);
      expect(throttleTimeoutCtrl.getStep()).toBe('throttle_redline');
      expect(throttleTimeoutCtrl.step(100, 'combat')).toBe(true);
      expect(throttleTimeoutCtrl.getStep()).toBe('pick_card');

      // 3. manualCoolHoldMs
      const coolCtrl = new OnboardingFlowController({
        initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      coolCtrl.recordCardPicked();
      const coolInternals = coolCtrl as unknown as OnboardingControllerInternals;
      coolInternals.manualCoolHoldMs = badAccum;
      expect(coolCtrl.recordManualCoolHold(100, 0.8, false, 'combat')).toBe(false);
      expect(
        coolCtrl.recordManualCoolHold(
          ONBOARDING_THERMAL_MANUAL_COOL_HOLD_MS - 100,
          0.8,
          false,
          'combat',
        ),
      ).toBe(true);

      // 4. aimMoveAccumPx (both recordAimMove and recordHit paths)
      const moveCtrl = new OnboardingFlowController({
        initialProgress: DEFAULT_ONBOARDING_PROGRESS,
      });
      const moveInternals = moveCtrl as unknown as OnboardingControllerInternals;
      moveCtrl.recordAimMove(200, 400);
      moveInternals.aimMoveAccumPx = badAccum;
      // recordHit with poisoned aimMoveAccumPx must NOT falsely complete (even for +Infinity)
      expect(moveCtrl.recordHit(1)).toBeNull();
      expect(moveCtrl.getStep()).toBe('aim');
      // Moving < threshold does not complete yet; crossing threshold completes Step 1 cleanly
      moveInternals.aimMoveAccumPx = badAccum;
      expect(moveCtrl.recordAimMove(220, 400)).toBeNull();
      expect(moveCtrl.recordAimMove(220 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400)).toEqual({
        aimed: true,
      });
      expect(moveCtrl.getStep()).toBe('throttle_redline');
    }
  });

  it('preserves locked invariants: dtMs <= 0 / NaN keeps valid manualCoolHoldMs and bannerDeferred freezes valid confirmRemainingMs / stepElapsedMs', () => {
    // 1. Valid manualCoolHoldMs survives dtMs <= 0 and NaN
    const holdCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    holdCtrl.recordCardPicked();
    expect(holdCtrl.recordManualCoolHold(180, 0.8, false, 'combat')).toBe(false);
    expect(holdCtrl.recordManualCoolHold(0, 0.8, false, 'combat')).toBe(false);
    expect(holdCtrl.recordManualCoolHold(-16, 0.8, false, 'combat')).toBe(false);
    expect(holdCtrl.recordManualCoolHold(Number.NaN, 0.8, false, 'combat')).toBe(false);
    expect(holdCtrl.recordManualCoolHold(80, 0.8, false, 'combat')).toBe(true);

    // 2. Valid confirmRemainingMs and stepElapsedMs stay frozen while bannerDeferred === true
    const deferCtrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    deferCtrl.recordAimMove(200, 400);
    deferCtrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    expect(deferCtrl.recordHit(1)).toEqual({ aimed: true });
    expect(deferCtrl.step(1500, 'combat', true)).toBe(false);
    const frozenView = deferCtrl.getViewState(combatViewInput);
    expect(frozenView.confirmText).toBe('✓ 瞄准就绪');
    expect(frozenView.confirmAlpha).toBe(1);

    expect(deferCtrl.step(ONBOARDING_CONFIRM_STEP_MS - 100, 'combat', false)).toBe(false);
    expect(deferCtrl.getViewState(combatViewInput).confirmAlpha).toBeGreaterThan(0);
    expect(deferCtrl.step(100, 'combat', false)).toBe(false);
    expect(deferCtrl.getViewState(combatViewInput).confirmAlpha).toBe(0);

    // Step 2 still has full remaining timeout after deferral
    expect(
      deferCtrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS - ONBOARDING_CONFIRM_STEP_MS - 100, 'combat', false),
    ).toBe(false);
    expect(deferCtrl.getStep()).toBe('throttle_redline');
    expect(deferCtrl.step(100, 'combat', false)).toBe(true);
    expect(deferCtrl.getStep()).toBe('pick_card');
  });
});
