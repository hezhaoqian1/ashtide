import { describe, expect, it } from 'vitest';
import {
  BOSS_BAR_KILL_DRAIN_MS,
  BOSS_HP_TRAIL_DECAY_PER_SEC,
  BOSS_HP_TRAIL_HOLD_MS,
  BossPresentationController,
  PHASE_CALLOUT_DURATION_MS,
  PHASE_FLASH_DURATION_MS,
  PHASE_FLASH_MAX_ALPHA,
  SHATTERED_NOTCH_BURST_MS,
  type BossPendingSpawnInput,
  type BossPresentationInput,
  type BossSnapshot,
} from '../src/render/bossPresentation.ts';
import {
  computeFlareSkitterApproachRatio,
  computeKilnRamPreEnrageRatio,
  computeScorchHexerApproachRatio,
  computeSurgeEliteEffectiveSlowMult,
  drawAshWarderDetailOverlay,
  drawCinderBroodShieldHitFlash,
  drawCinderBroodShieldNonFlashCue,
  drawSlagAegisShieldHitFlash,
  drawSlagAegisShieldNonFlashCue,
  isAshWarderCriticalAuraUnstable,
  isBastionEliteShieldCracking,
  isCinderBroodPreSplitActive,
  isFissionEliteImminentSplit,
  isKilnRamVisualEnraged,
  isSlagAegisShieldCracking,
  isSurgeEliteRedZoneRushing,
  type AshlingVisualGraphicsLike,
  type AshlingVisualSnapshot,
  type BastionEliteShieldCrackSnapshot,
  type CinderBroodPreSplitSnapshot,
  type FissionEliteImminentSplitSnapshot,
  type FlareSkitterApproachSnapshot,
  type SurgeEliteRedZoneRushSnapshot,
} from '../src/render/ashlingVisuals.ts';
import { MAX_SAFE_VISUAL_TIME_MS } from '../src/render/config.ts';
import type { TurretClipBounds } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Strictly Typed Probes & Spy Graphics (erasableSyntaxOnly-clean)
// ---------------------------------------------------------------------------

interface BossControllerProbe {
  trackedBossId: number | null;
  hadAliveBoss: boolean;
  prevHpRatio: number;
  hpTrailRatio: number;
  hpTrailHoldMs: number;
  killDrainMsLeft: number;
  phaseFlashRemainingMs: number;
  phaseCalloutRemainingMs: number;
  phaseCalloutTextCache: string;
  shatteredNotchRatio: number | null;
  shatteredNotchRemainingMs: number;
}

interface RecordedTri {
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
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class SpyAshlingGraphics implements AshlingVisualGraphicsLike {
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  readonly triangles: RecordedTri[] = [];
  readonly rects: RecordedRect[] = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.fillStyles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(x: number, y: number, width: number, height: number): this {
    this.rects.push({
      color: this.curColor,
      alpha: this.curAlpha,
      x,
      y,
      w: width,
      h: height,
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
      color: this.curColor,
      alpha: this.curAlpha,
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

  closePath(): this {
    return this;
  }

  fillPath(): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.fillStyles.length = 0;
    this.triangles.length = 0;
    this.rects.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

const ROAD_CLIP: TurretClipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };

function makeBoss(overrides: Partial<BossSnapshot> = {}): BossSnapshot {
  return {
    id: 101,
    name: '铁脊执潮者',
    x: 270,
    y: 260,
    radius: 30,
    hp: 1000,
    maxHp: 1000,
    shield: 0,
    maxShield: 0,
    formIndex: 1,
    tidebringerId: 'tidebringer-ironspine',
    entranceComplete: true,
    ...overrides,
  };
}

function makeBossInput(
  activeBoss: BossSnapshot | null,
  overrides: Partial<BossPresentationInput> = {},
): BossPresentationInput {
  return {
    tide: 5,
    tideTick: 300,
    pendingSpawns: [],
    activeBoss,
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
    ...overrides,
  };
}

function createTrapClip(): { readonly clip: TurretClipBounds; getReads: () => number } {
  let reads = 0;
  const clip: TurretClipBounds = {
    get minX(): number {
      reads += 1;
      return 50;
    },
    get maxX(): number {
      reads += 1;
      return 490;
    },
    get minY(): number {
      reads += 1;
      return 74;
    },
    get maxY(): number {
      reads += 1;
      return 820;
    },
  };
  return { clip, getReads: () => reads };
}

// ===========================================================================
// R140-3 [P1]: BossPresentationController Bounded & Finite Timer Self-Healing
// ===========================================================================

describe('[R140-3 · P1] BossPresentationController bounded timer decay & non-finite self-healing', () => {
  it('1A. heals NaN / -Infinity / +Infinity / negative timers to 0 even at dtMs=0 and dtMs=16 without leaking NaN into bar outputs', () => {
    const corruptValues = [
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      -10,
    ] as const;

    for (const bad of corruptValues) {
      for (const dtMs of [0, 16] as const) {
        const ctrl = new BossPresentationController();
        const probe = ctrl as unknown as BossControllerProbe;
        const boss = makeBoss({ hp: 1000, maxHp: 1000 });
        ctrl.update(makeBossInput(boss, { tideTick: 300 }), 16);

        // Take damage so hpTrailRatio > hpRatio (1.0 -> 0.6)
        const damagedBoss = makeBoss({ hp: 600, maxHp: 1000 });
        ctrl.update(makeBossInput(damagedBoss, { tideTick: 301 }), 16);
        expect(probe.hpTrailRatio).toBeCloseTo(1, 6);

        probe.phaseFlashRemainingMs = bad;
        probe.phaseCalloutRemainingMs = bad;
        probe.phaseCalloutTextCache = '二阶·重甲压境';
        probe.shatteredNotchRemainingMs = bad;
        probe.shatteredNotchRatio = 0.66;
        probe.hpTrailHoldMs = bad;

        const state = ctrl.update(makeBossInput(damagedBoss, { tideTick: 302 }), dtMs);

        expect(probe.phaseFlashRemainingMs, `phaseFlash bad=${bad} dt=${dtMs}`).toBe(0);
        expect(probe.phaseCalloutRemainingMs, `phaseCallout bad=${bad} dt=${dtMs}`).toBe(0);
        expect(probe.shatteredNotchRemainingMs, `shatteredNotch bad=${bad} dt=${dtMs}`).toBe(0);
        expect(probe.hpTrailHoldMs, `hpTrailHold bad=${bad} dt=${dtMs}`).toBe(0);

        expect(Number.isFinite(state.bar.phaseFlashAlpha)).toBe(true);
        expect(state.bar.phaseFlashAlpha).toBe(0);
        expect(state.bar.phaseBarFlashT).toBe(0);
        expect(state.bar.phaseCalloutAlpha).toBe(0);
        expect(state.bar.phaseCalloutText).toBe('');
        expect(state.bar.shatteredNotchAlpha).toBe(0);
        expect(Number.isFinite(state.bar.hpTrailRatio)).toBe(true);

        if (dtMs > 0) {
          // Since corrupt hold healed to 0, bone-white trail immediately decays instead of freezing
          expect(state.bar.hpTrailRatio, `trail decays immediately bad=${bad}`).toBeCloseTo(
            1 - BOSS_HP_TRAIL_DECAY_PER_SEC * (dtMs * 0.001),
            6,
          );
        } else {
          expect(state.bar.hpTrailRatio).toBeCloseTo(1, 6);
        }
      }
    }

    // Direct syncAccessibility() call while bar is visible also heals corrupt phase timers immediately
    const ctrl = new BossPresentationController();
    const probe = ctrl as unknown as BossControllerProbe;
    ctrl.update(makeBossInput(makeBoss(), { tideTick: 300 }), 16);
    for (const bad of corruptValues) {
      probe.phaseFlashRemainingMs = bad;
      probe.phaseCalloutRemainingMs = bad;
      probe.phaseCalloutTextCache = '测试横幅';
      probe.shatteredNotchRemainingMs = bad;

      const synced = ctrl.syncAccessibility({ flashEnabled: true, flashIntensity: 1 });
      expect(probe.phaseFlashRemainingMs, `syncA11y phaseFlash bad=${bad}`).toBe(0);
      expect(probe.phaseCalloutRemainingMs, `syncA11y phaseCallout bad=${bad}`).toBe(0);
      expect(probe.shatteredNotchRemainingMs, `syncA11y shatteredNotch bad=${bad}`).toBe(0);
      expect(synced.bar.phaseFlashAlpha).toBe(0);
      expect(synced.bar.phaseCalloutAlpha).toBe(0);
      expect(synced.bar.phaseCalloutText).toBe('');
      expect(synced.bar.shatteredNotchAlpha).toBe(0);
    }
  });

  it('1B. clamps over-cap finite timers (1e9 / maxMs+500) to SSOT upper bounds at dtMs=0 and decays them smoothly to 0 at dtMs=16', () => {
    for (const overCap of [1e9, 50_000] as const) {
      const ctrl = new BossPresentationController();
      const probe = ctrl as unknown as BossControllerProbe;
      const boss = makeBoss({ hp: 1000, maxHp: 1000 });
      ctrl.update(makeBossInput(boss, { tideTick: 300 }), 16);

      const damaged = makeBoss({ hp: 600, maxHp: 1000 });
      ctrl.update(makeBossInput(damaged, { tideTick: 301 }), 16);

      probe.phaseFlashRemainingMs = overCap;
      probe.phaseCalloutRemainingMs = overCap;
      probe.phaseCalloutTextCache = '二阶·铁脊裂甲';
      probe.shatteredNotchRemainingMs = overCap;
      probe.shatteredNotchRatio = 0.66;
      probe.hpTrailHoldMs = overCap;

      // dtMs=0 clamps to exact SSOT upper bounds without deducting
      const clampedState = ctrl.update(makeBossInput(damaged, { tideTick: 302 }), 0);
      expect(probe.phaseFlashRemainingMs).toBe(PHASE_FLASH_DURATION_MS);
      expect(probe.phaseCalloutRemainingMs).toBe(PHASE_CALLOUT_DURATION_MS);
      expect(probe.shatteredNotchRemainingMs).toBe(SHATTERED_NOTCH_BURST_MS);
      expect(probe.hpTrailHoldMs).toBe(BOSS_HP_TRAIL_HOLD_MS);
      expect(clampedState.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(clampedState.bar.phaseCalloutAlpha).toBeGreaterThan(0);
      expect(clampedState.bar.shatteredNotchAlpha).toBeCloseTo(1, 6);

      // Re-inject overCap and step dtMs=16: clamps to SSOT cap then deducts 16ms
      probe.phaseFlashRemainingMs = overCap;
      probe.phaseCalloutRemainingMs = overCap;
      probe.shatteredNotchRemainingMs = overCap;
      probe.hpTrailHoldMs = overCap;

      ctrl.update(makeBossInput(damaged, { tideTick: 303 }), 16);
      expect(probe.phaseFlashRemainingMs).toBe(PHASE_FLASH_DURATION_MS - 16);
      expect(probe.phaseCalloutRemainingMs).toBe(PHASE_CALLOUT_DURATION_MS - 16);
      expect(probe.shatteredNotchRemainingMs).toBe(SHATTERED_NOTCH_BURST_MS - 16);
      expect(probe.hpTrailHoldMs).toBe(BOSS_HP_TRAIL_HOLD_MS - 16);

      // Step 100 more 16ms frames (1600ms > 1400ms max): every timer & trail reaches 0 cleanly
      let lastState = ctrl.getState();
      for (let i = 0; i < 100; i += 1) {
        lastState = ctrl.update(makeBossInput(damaged, { tideTick: 304 + i }), 16);
      }
      expect(probe.phaseFlashRemainingMs).toBe(0);
      expect(probe.phaseCalloutRemainingMs).toBe(0);
      expect(probe.shatteredNotchRemainingMs).toBe(0);
      expect(probe.hpTrailHoldMs).toBe(0);
      expect(lastState.bar.phaseFlashAlpha).toBe(0);
      expect(lastState.bar.phaseCalloutAlpha).toBe(0);
      expect(lastState.bar.phaseCalloutText).toBe('');
      expect(lastState.bar.shatteredNotchAlpha).toBe(0);
      expect(lastState.bar.hpTrailRatio).toBeCloseTo(0.6, 6);
    }
  });

  it('1C. clamps over-cap killDrainMsLeft (1e9) and heals corrupt killDrainMsLeft (Infinity/NaN/-Infinity/-10) cleanly without sticking bar or blocking pending spawns', () => {
    // 1C-i: Over-cap finite killDrainMsLeft + residual phase timers clamp and drain cleanly to 0
    const ctrl = new BossPresentationController();
    const probe = ctrl as unknown as BossControllerProbe;
    ctrl.update(makeBossInput(makeBoss({ hp: 800, maxHp: 1000 }), { tideTick: 300 }), 16);
    // Boss defeated -> enters kill drain (hadAliveBoss transitions true -> false)
    ctrl.update(makeBossInput(null, { tideTick: 301 }), 16);
    expect(probe.killDrainMsLeft).toBe(BOSS_BAR_KILL_DRAIN_MS);

    probe.killDrainMsLeft = 1e9;
    probe.phaseFlashRemainingMs = 1e9;
    probe.phaseCalloutRemainingMs = 1e9;
    probe.shatteredNotchRemainingMs = 1e9;

    const dt0State = ctrl.update(makeBossInput(null, { tideTick: 302 }), 0);
    expect(probe.killDrainMsLeft).toBe(BOSS_BAR_KILL_DRAIN_MS);
    expect(probe.phaseFlashRemainingMs).toBe(PHASE_FLASH_DURATION_MS);
    expect(probe.phaseCalloutRemainingMs).toBe(PHASE_CALLOUT_DURATION_MS);
    expect(probe.shatteredNotchRemainingMs).toBe(SHATTERED_NOTCH_BURST_MS);
    expect(dt0State.bar.visible).toBe(true);
    expect(dt0State.bar.alpha).toBeCloseTo(1, 6);

    probe.killDrainMsLeft = 1e9;
    probe.phaseFlashRemainingMs = 1e9;
    probe.phaseCalloutRemainingMs = 1e9;
    probe.shatteredNotchRemainingMs = 1e9;

    const dt16State = ctrl.update(makeBossInput(null, { tideTick: 303 }), 16);
    expect(probe.killDrainMsLeft).toBe(BOSS_BAR_KILL_DRAIN_MS - 16);
    expect(probe.phaseFlashRemainingMs).toBe(PHASE_FLASH_DURATION_MS - 16);
    expect(probe.phaseCalloutRemainingMs).toBe(PHASE_CALLOUT_DURATION_MS - 16);
    expect(probe.shatteredNotchRemainingMs).toBe(SHATTERED_NOTCH_BURST_MS - 16);
    expect(dt16State.bar.visible).toBe(true);
    expect(dt16State.bar.alpha).toBeCloseTo((BOSS_BAR_KILL_DRAIN_MS - 16) / BOSS_BAR_KILL_DRAIN_MS, 6);

    // 22 more 16ms frames (352ms > 334ms remaining) completes drain & clears all timers
    let afterDrain = dt16State;
    for (let i = 0; i < 22; i += 1) {
      afterDrain = ctrl.update(makeBossInput(null, { tideTick: 304 + i }), 16);
    }
    expect(probe.killDrainMsLeft).toBe(0);
    expect(probe.trackedBossId).toBeNull();
    expect(probe.phaseFlashRemainingMs).toBe(0);
    expect(probe.phaseCalloutRemainingMs).toBe(0);
    expect(probe.shatteredNotchRemainingMs).toBe(0);
    expect(afterDrain.bar.visible).toBe(false);
    expect(afterDrain.bar.alpha).toBe(0);

    // 1C-ii: Non-finite / negative killDrainMsLeft heals immediately to 0 and unblocks upcoming pending spawn
    const pending: readonly BossPendingSpawnInput[] = [
      {
        spawnAtTick: 500,
        laneX: 270,
        spec: { isBoss: true, name: '织盾执潮者', tidebringerId: 'tidebringer-veilcaster' },
      },
    ];
    for (const bad of [Number.POSITIVE_INFINITY, Number.NaN, Number.NEGATIVE_INFINITY, -10] as const) {
      for (const dtMs of [0, 16] as const) {
        const c = new BossPresentationController();
        const p = c as unknown as BossControllerProbe;
        c.update(makeBossInput(makeBoss({ id: 202 }), { tideTick: 300 }), 16);
        c.update(makeBossInput(null, { tideTick: 301 }), 16);

        p.killDrainMsLeft = bad;
        p.phaseFlashRemainingMs = bad;
        p.phaseCalloutRemainingMs = bad;
        p.shatteredNotchRemainingMs = bad;
        p.hpTrailHoldMs = bad;

        const healed = c.update(
          makeBossInput(null, { tideTick: 302, pendingSpawns: pending }),
          dtMs,
        );
        expect(p.killDrainMsLeft, `killDrain bad=${bad} dt=${dtMs}`).toBe(0);
        expect(p.trackedBossId, `trackedBossId cleared bad=${bad} dt=${dtMs}`).toBeNull();
        expect(p.phaseFlashRemainingMs).toBe(0);
        expect(p.phaseCalloutRemainingMs).toBe(0);
        expect(p.shatteredNotchRemainingMs).toBe(0);
        expect(p.hpTrailHoldMs).toBe(0);
        expect(healed.bar.visible).toBe(false);
        expect(healed.bar.alpha).toBe(0);
        expect(healed.bar.displayName).toContain('织盾');
      }
    }
  });

  it('1D. preserves bit-exact frame-0 peaks for shiftedThisTick, consumeExplicitShift, damage hold rollover, and normal kill-drain', () => {
    // 1D-i: Snapshot-driven shift (shiftedThisTick) preserves exact frame-0 peak even with dtMs=16
    const ctrl1 = new BossPresentationController();
    const p1 = ctrl1 as unknown as BossControllerProbe;
    ctrl1.update(makeBossInput(makeBoss({ formIndex: 1, hp: 1000, maxHp: 1000 }), { tideTick: 300 }), 16);

    const shiftSnapState = ctrl1.update(
      makeBossInput(makeBoss({ formIndex: 2, hp: 600, maxHp: 1000 }), { tideTick: 301 }),
      16,
    );
    expect(shiftSnapState.bar.justShiftedPhase).toBe(true);
    expect(p1.phaseFlashRemainingMs).toBe(PHASE_FLASH_DURATION_MS);
    expect(p1.phaseCalloutRemainingMs).toBe(PHASE_CALLOUT_DURATION_MS);
    expect(p1.shatteredNotchRemainingMs).toBe(SHATTERED_NOTCH_BURST_MS);
    expect(shiftSnapState.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
    expect(shiftSnapState.bar.shatteredNotchAlpha).toBeCloseTo(1, 6);
    expect(p1.hpTrailHoldMs).toBe(BOSS_HP_TRAIL_HOLD_MS);

    // Frame 1 decays by exact dtMs=16
    ctrl1.update(makeBossInput(makeBoss({ formIndex: 2, hp: 600, maxHp: 1000 }), { tideTick: 302 }), 16);
    expect(p1.phaseFlashRemainingMs).toBe(PHASE_FLASH_DURATION_MS - 16);
    expect(p1.phaseCalloutRemainingMs).toBe(PHASE_CALLOUT_DURATION_MS - 16);
    expect(p1.shatteredNotchRemainingMs).toBe(SHATTERED_NOTCH_BURST_MS - 16);
    expect(p1.hpTrailHoldMs).toBe(BOSS_HP_TRAIL_HOLD_MS - 16);

    // 1D-ii: Explicit onPhaseChange() (consumeExplicitShift) preserves exact frame-0 peak on next update(dtMs=16)
    const ctrl2 = new BossPresentationController();
    const p2 = ctrl2 as unknown as BossControllerProbe;
    ctrl2.update(makeBossInput(makeBoss({ formIndex: 1, hp: 1000, maxHp: 1000 }), { tideTick: 300 }), 16);
    ctrl2.onPhaseChange(1, 2, { flashEnabled: true, flashIntensity: 1 }, 'tidebringer-ironspine', 101);
    const explicitState = ctrl2.update(
      makeBossInput(makeBoss({ formIndex: 2, hp: 650, maxHp: 1000 }), { tideTick: 301 }),
      16,
    );
    expect(explicitState.bar.justShiftedPhase).toBe(true);
    expect(p2.phaseFlashRemainingMs).toBe(PHASE_FLASH_DURATION_MS);
    expect(p2.phaseCalloutRemainingMs).toBe(PHASE_CALLOUT_DURATION_MS);
    expect(p2.shatteredNotchRemainingMs).toBe(SHATTERED_NOTCH_BURST_MS);

    ctrl2.update(
      makeBossInput(makeBoss({ formIndex: 2, hp: 650, maxHp: 1000 }), { tideTick: 302 }),
      16,
    );
    expect(p2.phaseFlashRemainingMs).toBe(PHASE_FLASH_DURATION_MS - 16);
    expect(p2.phaseCalloutRemainingMs).toBe(PHASE_CALLOUT_DURATION_MS - 16);
    expect(p2.shatteredNotchRemainingMs).toBe(SHATTERED_NOTCH_BURST_MS - 16);

    // 1D-iii: Normal damage hold rollover + normal kill-drain timing
    const ctrl3 = new BossPresentationController();
    const p3 = ctrl3 as unknown as BossControllerProbe;
    ctrl3.update(makeBossInput(makeBoss({ hp: 1000, maxHp: 1000 }), { tideTick: 300 }), 16);
    const hit0 = ctrl3.update(makeBossInput(makeBoss({ hp: 600, maxHp: 1000 }), { tideTick: 301 }), 16);
    expect(p3.hpTrailHoldMs).toBe(BOSS_HP_TRAIL_HOLD_MS);
    expect(hit0.bar.hpTrailRatio).toBeCloseTo(1, 6);

    // Hold 100ms (still holding)
    const hold100 = ctrl3.update(makeBossInput(makeBoss({ hp: 600, maxHp: 1000 }), { tideTick: 302 }), 100);
    expect(p3.hpTrailHoldMs).toBe(BOSS_HP_TRAIL_HOLD_MS - 100);
    expect(hold100.bar.hpTrailRatio).toBeCloseTo(1, 6);

    // Rollover with dt=80ms (60ms remaining hold -> 20ms decay)
    const rollover = ctrl3.update(makeBossInput(makeBoss({ hp: 600, maxHp: 1000 }), { tideTick: 303 }), 80);
    expect(p3.hpTrailHoldMs).toBe(0);
    expect(rollover.bar.hpTrailRatio).toBeCloseTo(1 - BOSS_HP_TRAIL_DECAY_PER_SEC * 0.02, 6);

    // Normal kill drain
    const killFrame0 = ctrl3.update(makeBossInput(null, { tideTick: 304 }), 16);
    expect(p3.killDrainMsLeft).toBe(BOSS_BAR_KILL_DRAIN_MS);
    expect(killFrame0.bar.visible).toBe(true);
    expect(killFrame0.bar.alpha).toBeCloseTo(1, 6);

    const killFrame1 = ctrl3.update(makeBossInput(null, { tideTick: 305 }), 100);
    expect(p3.killDrainMsLeft).toBe(BOSS_BAR_KILL_DRAIN_MS - 100);
    expect(killFrame1.bar.alpha).toBeCloseTo((BOSS_BAR_KILL_DRAIN_MS - 100) / BOSS_BAR_KILL_DRAIN_MS, 6);

    const killDone = ctrl3.update(makeBossInput(null, { tideTick: 306 }), 260);
    expect(p3.killDrainMsLeft).toBe(0);
    expect(killDone.bar.visible).toBe(false);
    expect(killDone.bar.alpha).toBe(0);
  });
});

// ===========================================================================
// @tide-core R159-7 [P2] + Sibling Guards in src/render/ashlingVisuals.ts
// ===========================================================================

describe('[@tide-core R159-7 · P2] Ash-Warder & sibling ashlingVisuals defensive entry guards', () => {
  const BAD_VALUES: readonly unknown[] = [null, undefined, 'bad', 42, true, false];
  const BAD_GRAPHICS: readonly unknown[] = [
    null,
    undefined,
    'bad',
    42,
    true,
    {},
    { fillTriangle() {} },
  ];

  const WARDER_HEALTHY: AshlingVisualSnapshot = {
    kind: 'ash-warder',
    shield: 48,
    maxShield: 48,
    hp: 100,
    maxHp: 100,
  };

  const WARDER_CRITICAL: AshlingVisualSnapshot = {
    kind: 'ash-warder',
    shield: 0,
    maxShield: 48,
    hp: 35,
    maxHp: 100,
  };

  it('2A. isAshWarderCriticalAuraUnstable fails closed on null/undefined/primitives while preserving exact healthy/critical semantics', () => {
    for (const bad of BAD_VALUES) {
      expect(
        () => isAshWarderCriticalAuraUnstable(bad as AshlingVisualSnapshot),
        `bad=${String(bad)}`,
      ).not.toThrow();
      expect(
        isAshWarderCriticalAuraUnstable(bad as AshlingVisualSnapshot),
        `bad=${String(bad)}`,
      ).toBe(false);
    }

    expect(isAshWarderCriticalAuraUnstable(WARDER_CRITICAL)).toBe(true);
    expect(isAshWarderCriticalAuraUnstable({ kind: 'ash-warder', shield: 0, hp: 40, maxHp: 100 })).toBe(true);
    expect(isAshWarderCriticalAuraUnstable(WARDER_HEALTHY)).toBe(false);
    expect(isAshWarderCriticalAuraUnstable({ kind: 'ash-warder', shield: 0, hp: 41, maxHp: 100 })).toBe(false);
    expect(isAshWarderCriticalAuraUnstable({ kind: 'ash-warder', shield: 0, hp: 0, maxHp: 100 })).toBe(false);
    expect(isAshWarderCriticalAuraUnstable({ kind: 'slag-aegis', shield: 0, hp: 20, maxHp: 100 })).toBe(false);
  });

  it('2B. drawAshWarderDetailOverlay fails closed before clipBounds on bad g, bad asher, out-of-bounds coords, and invalid r; preserves bit-exact healthy & critical rendering', () => {
    // Bad graphics -> 0 throws, 0 clipBounds reads
    for (const badG of BAD_GRAPHICS) {
      const trap = createTrapClip();
      expect(() =>
        drawAshWarderDetailOverlay(
          badG as AshlingVisualGraphicsLike,
          WARDER_HEALTHY,
          270,
          360,
          20,
          0,
          true,
          1,
          185,
          trap.clip,
        ),
      ).not.toThrow();
      expect(trap.getReads(), `badG=${String(badG)} must not read clipBounds`).toBe(0);
    }

    // Bad asher -> 0 throws, 0 clipBounds reads, 0 draws
    const spy = new SpyAshlingGraphics();
    for (const badAsher of BAD_VALUES) {
      spy.clear();
      const trap = createTrapClip();
      expect(() =>
        drawAshWarderDetailOverlay(
          spy,
          badAsher as AshlingVisualSnapshot,
          270,
          360,
          20,
          0,
          true,
          1,
          185,
          trap.clip,
        ),
      ).not.toThrow();
      expect(trap.getReads(), `badAsher=${String(badAsher)} must not read clipBounds`).toBe(0);
      expect(spy.fillStyles.length).toBe(0);
      expect(spy.triangles.length).toBe(0);
      expect(spy.rects.length).toBe(0);
    }

    // Out-of-bounds coords (|coord| > 1e6, non-finite) & invalid r (<= 0, > 1e4, non-finite) -> 0 clipBounds reads, 0 draws
    const badGeom: ReadonlyArray<readonly [number, number, number]> = [
      [1_000_001, 360, 20],
      [-1_000_001, 360, 20],
      [270, 1_000_001, 20],
      [270, -1_000_001, 20],
      [Number.NaN, 360, 20],
      [270, Number.POSITIVE_INFINITY, 20],
      [270, 360, 0],
      [270, 360, -5],
      [270, 360, 10_001],
      [270, 360, Number.NaN],
      [270, 360, Number.POSITIVE_INFINITY],
    ];
    for (const [cx, cy, r] of badGeom) {
      spy.clear();
      const trap = createTrapClip();
      drawAshWarderDetailOverlay(spy, WARDER_HEALTHY, cx, cy, r, 0, true, 1, 185, trap.clip);
      expect(trap.getReads(), `badGeom=[${cx},${cy},${r}] must not read clipBounds`).toBe(0);
      expect(spy.triangles.length + spy.rects.length + spy.fillStyles.length).toBe(0);
    }

    // Positive bit-exact regression: healthy (32 tris, 4 rects, 0 strokePath) vs critical (34 tris, 4 rects, 0x0d151d fracture void)
    const healthySpy = new SpyAshlingGraphics();
    drawAshWarderDetailOverlay(healthySpy, WARDER_HEALTHY, 270, 360, 20, 0, true, 1, 185, ROAD_CLIP);
    expect(healthySpy.strokePathCalls).toBe(0);
    expect(healthySpy.triangles.length).toBe(32);
    expect(healthySpy.rects.length).toBe(4);
    expect(healthySpy.triangles.some((t) => t.color === 0x0d151d)).toBe(false);
    for (const t of healthySpy.triangles) {
      expect(
        Number.isFinite(t.x0) &&
          Number.isFinite(t.y0) &&
          Number.isFinite(t.x1) &&
          Number.isFinite(t.y1) &&
          Number.isFinite(t.x2) &&
          Number.isFinite(t.y2) &&
          Number.isFinite(t.alpha),
      ).toBe(true);
    }

    const critSpy = new SpyAshlingGraphics();
    drawAshWarderDetailOverlay(critSpy, WARDER_CRITICAL, 270, 360, 20, 0, true, 1, 185, ROAD_CLIP);
    expect(critSpy.strokePathCalls).toBe(0);
    expect(critSpy.triangles.length).toBe(34);
    expect(critSpy.rects.length).toBe(4);
    expect(critSpy.triangles.filter((t) => t.color === 0x0d151d).length).toBe(2);

    // Flash-OFF time-invariance & non-finite visualTimeMs sanitization
    const steadyT0 = new SpyAshlingGraphics();
    const steadyT370 = new SpyAshlingGraphics();
    drawAshWarderDetailOverlay(steadyT0, WARDER_CRITICAL, 270, 360, 20, 0, false, 0, 0, ROAD_CLIP);
    drawAshWarderDetailOverlay(steadyT370, WARDER_CRITICAL, 270, 360, 20, 0, false, 0, 370, ROAD_CLIP);
    expect(steadyT370.triangles).toEqual(steadyT0.triangles);
    expect(steadyT370.rects).toEqual(steadyT0.rects);

    const flashT0 = new SpyAshlingGraphics();
    drawAshWarderDetailOverlay(flashT0, WARDER_CRITICAL, 270, 360, 20, 0, true, 1, 0, ROAD_CLIP);
    for (const badTime of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      MAX_SAFE_VISUAL_TIME_MS + 1,
      -(MAX_SAFE_VISUAL_TIME_MS + 1),
      1e16,
    ] as const) {
      const badTimeSpy = new SpyAshlingGraphics();
      drawAshWarderDetailOverlay(badTimeSpy, WARDER_CRITICAL, 270, 360, 20, 0, true, 1, badTime, ROAD_CLIP);
      expect(badTimeSpy.triangles, `visualTimeMs=${badTime}`).toEqual(flashT0.triangles);
      expect(badTimeSpy.rects, `visualTimeMs=${badTime}`).toEqual(flashT0.rects);
    }
  });

  it('2C. sibling shield-cue draw APIs fail closed before clipBounds on non-object / missing-fillStyle graphics while preserving normal draws', () => {
    for (const badG of BAD_GRAPHICS) {
      const trap = createTrapClip();
      const g = badG as AshlingVisualGraphicsLike;
      expect(drawSlagAegisShieldHitFlash(g, 270, 360, 20, 0.85, trap.clip)).toBe(false);
      expect(drawSlagAegisShieldNonFlashCue(g, 270, 360, 20, 0.85, trap.clip)).toBe(false);
      expect(drawCinderBroodShieldHitFlash(g, 270, 360, 16, 0.85, trap.clip)).toBe(false);
      expect(drawCinderBroodShieldNonFlashCue(g, 270, 360, 16, 0.85, trap.clip)).toBe(false);
      expect(trap.getReads(), `badG=${String(badG)} must not read clipBounds`).toBe(0);
    }

    const spy = new SpyAshlingGraphics();
    expect(drawSlagAegisShieldHitFlash(spy, 270, 360, 20, 0.85, ROAD_CLIP)).toBe(true);
    expect(spy.triangles.length).toBeGreaterThan(0);
    expect(spy.strokePathCalls).toBe(0);

    spy.clear();
    expect(drawSlagAegisShieldNonFlashCue(spy, 270, 360, 20, 0.85, ROAD_CLIP)).toBe(true);
    expect(spy.triangles.length).toBeGreaterThan(0);
    expect(spy.strokePathCalls).toBe(0);

    spy.clear();
    expect(drawCinderBroodShieldHitFlash(spy, 270, 360, 16, 0.85, ROAD_CLIP)).toBe(true);
    expect(spy.triangles.length).toBeGreaterThan(0);
    expect(spy.strokePathCalls).toBe(0);

    spy.clear();
    expect(drawCinderBroodShieldNonFlashCue(spy, 270, 360, 16, 0.85, ROAD_CLIP)).toBe(true);
    expect(spy.triangles.length).toBeGreaterThan(0);
    expect(spy.strokePathCalls).toBe(0);
  });

  it('2D. sibling ashling is*/compute* predicates fail closed on null/undefined/primitives while preserving exact valid behavior', () => {
    for (const bad of BAD_VALUES) {
      expect(isSlagAegisShieldCracking(bad as AshlingVisualSnapshot)).toBe(false);
      expect(computeScorchHexerApproachRatio(bad as AshlingVisualSnapshot)).toBe(0);
      expect(computeFlareSkitterApproachRatio(bad as FlareSkitterApproachSnapshot)).toBe(0);
      expect(isCinderBroodPreSplitActive(bad as CinderBroodPreSplitSnapshot)).toBe(false);
      expect(isKilnRamVisualEnraged(bad as AshlingVisualSnapshot)).toBe(false);
      expect(computeKilnRamPreEnrageRatio(bad as AshlingVisualSnapshot)).toBe(0);
      expect(isFissionEliteImminentSplit(bad as FissionEliteImminentSplitSnapshot)).toBe(false);
      expect(isBastionEliteShieldCracking(bad as BastionEliteShieldCrackSnapshot)).toBe(false);
      expect(Number.isNaN(computeSurgeEliteEffectiveSlowMult(bad as SurgeEliteRedZoneRushSnapshot))).toBe(true);
      expect(isSurgeEliteRedZoneRushing(bad as SurgeEliteRedZoneRushSnapshot)).toBe(false);
    }

    // Positive controls verifying zero behavioral drift on valid snapshots
    expect(
      isSlagAegisShieldCracking({ kind: 'slag-aegis', shield: 20, maxShield: 100 }),
    ).toBe(true);
    expect(
      computeScorchHexerApproachRatio({
        kind: 'scorch-hexer',
        shield: 0,
        maxShield: 0,
        hp: 90,
        maxHp: 100,
        y: 500,
        vy: 20,
        stopRange: 250,
      }),
    ).toBeGreaterThan(0);
    expect(
      computeFlareSkitterApproachRatio({
        kind: 'flare-skitter',
        hp: 50,
        y: 450,
        vy: 40,
      }),
    ).toBeGreaterThan(0);
    expect(
      isCinderBroodPreSplitActive({
        kind: 'cinder-brood',
        hp: 30,
        maxHp: 100,
      }),
    ).toBe(true);
    expect(
      isKilnRamVisualEnraged({
        kind: 'kiln-ram',
        hp: 40,
        maxHp: 100,
        enraged: true,
      }),
    ).toBe(true);
    expect(
      computeKilnRamPreEnrageRatio({
        kind: 'kiln-ram',
        shield: 0,
        maxShield: 0,
        hp: 58,
        maxHp: 100,
        enraged: false,
      }),
    ).toBeGreaterThan(0);
    expect(
      isFissionEliteImminentSplit({
        eliteAffix: 'fission',
        shield: 0,
        hp: 35,
        maxHp: 100,
      }),
    ).toBe(true);
    expect(
      isBastionEliteShieldCracking({
        kind: 'scorch-hexer',
        eliteAffix: 'bastion',
        shield: 20,
        maxShield: 100,
        hp: 80,
      }),
    ).toBe(true);
    expect(
      computeSurgeEliteEffectiveSlowMult({
        eliteAffix: 'surge',
        hp: 100,
        y: 300,
        vy: 30,
      }),
    ).toBe(1);
    expect(
      isSurgeEliteRedZoneRushing({
        eliteAffix: 'surge',
        hp: 100,
        y: 300,
        vy: 30,
      }),
    ).toBe(true);
  });
});
