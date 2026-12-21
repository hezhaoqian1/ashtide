import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  normalizeFeelConfig,
  resolveHitFlashDurationMs,
} from '../src/render/config.ts';
import { DamageNumberPool } from '../src/render/damageNumbers.ts';
import { HitFlashController } from '../src/render/hitFlash.ts';
import {
  KNOWN_BOSS_ABILITY_KINDS,
  createBossAbilityTelegraphScratch,
  resolveBossAbilityVisual,
} from '../src/render/tidebringerRegistry.ts';

// ---------------------------------------------------------------------------
// Typed Internal Probes (strict TS, `--erasableSyntaxOnly` clean)
// ---------------------------------------------------------------------------

interface MutableDamageNumberSlotProbe {
  active: boolean;
  ageMs: number;
  lifetimeMs: number;
  revealDelayMs: number;
  slashElapsedMs: number;
}

interface MutableDamageNumberPoolInternals {
  readonly slots: MutableDamageNumberSlotProbe[];
}

function asMutablePool(pool: DamageNumberPool): MutableDamageNumberPoolInternals {
  return pool as unknown as MutableDamageNumberPoolInternals;
}

interface MutableHitFlashEntryProbe {
  elapsedMs: number;
  durationMs: number;
  isHardHit: boolean;
  peakScale: number;
  suppressedStrobe: boolean;
}

interface MutableHitFlashInternals {
  readonly entries: Map<string, MutableHitFlashEntryProbe>;
  brightActiveCount: number;
}

function asMutableHitFlash(ctrl: HitFlashController): MutableHitFlashInternals {
  return ctrl as unknown as MutableHitFlashInternals;
}

// ===========================================================================
// R151-1A [P1]: config.ts upper bounds for hitFlash & damageNumbers
// ===========================================================================

describe('R151-1A [P1]: config.ts upper bounds for hitFlash and damageNumbers', () => {
  it('1A-1. normalizeFeelConfig caps hitFlash durations to [1, 60_000] and damageNumbers tier/layout fields to bounded ranges while keeping lower bounds & valid values intact', () => {
    const extreme = normalizeFeelConfig({
      hitFlash: {
        softDurationMs: 1e308,
        hardDurationMs: 1e308,
      },
      damageNumbers: {
        jitterX: 1e308,
        jitterY: 50_000,
        minSpacingX: Number.MAX_VALUE,
        minSpacingY: 2500,
        normal: {
          lifetimeMs: 1e308,
          risePx: 1e308,
          popDurationMs: 1e308,
        },
        armored: {
          lifetimeMs: 999_999,
          risePx: 999_999,
          popDurationMs: 999_999,
        },
        crit: {
          lifetimeMs: Number.MAX_VALUE,
          risePx: 1001,
          popDurationMs: 10_001,
        },
      },
    });

    expect(extreme.hitFlash.softDurationMs).toBe(60_000);
    expect(extreme.hitFlash.hardDurationMs).toBe(60_000);

    expect(extreme.damageNumbers.jitterX).toBe(1000);
    expect(extreme.damageNumbers.jitterY).toBe(1000);
    expect(extreme.damageNumbers.minSpacingX).toBe(1000);
    expect(extreme.damageNumbers.minSpacingY).toBe(1000);

    for (const tier of ['normal', 'armored', 'crit'] as const) {
      expect(extreme.damageNumbers[tier].lifetimeMs, `${tier}.lifetimeMs`).toBe(60_000);
      expect(extreme.damageNumbers[tier].risePx, `${tier}.risePx`).toBe(1000);
      expect(extreme.damageNumbers[tier].popDurationMs, `${tier}.popDurationMs`).toBe(10_000);
    }

    // Inverted hardDurationMs > softDurationMs still clamps hard <= soft <= 60_000
    const inverted = normalizeFeelConfig({
      hitFlash: { softDurationMs: 45, hardDurationMs: 1e308 },
    });
    expect(inverted.hitFlash.softDurationMs).toBe(45);
    expect(inverted.hitFlash.hardDurationMs).toBe(45);

    // Lower bounds and exact upper boundaries stay intact
    const bounds = normalizeFeelConfig({
      hitFlash: { softDurationMs: 0, hardDurationMs: -50 },
      damageNumbers: {
        jitterX: -10,
        jitterY: 1000,
        minSpacingX: -1,
        minSpacingY: 0,
        normal: { lifetimeMs: 10, risePx: -5, popDurationMs: -20 },
        armored: { lifetimeMs: 60_000, risePx: 1000, popDurationMs: 10_000 },
        crit: { lifetimeMs: 50, risePx: 0, popDurationMs: 0 },
      },
    });
    expect(bounds.hitFlash.softDurationMs).toBe(1);
    expect(bounds.hitFlash.hardDurationMs).toBe(1);
    expect(bounds.damageNumbers.jitterX).toBe(0);
    expect(bounds.damageNumbers.jitterY).toBe(1000);
    expect(bounds.damageNumbers.minSpacingX).toBe(0);
    expect(bounds.damageNumbers.minSpacingY).toBe(0);
    expect(bounds.damageNumbers.normal.lifetimeMs).toBe(50);
    expect(bounds.damageNumbers.normal.risePx).toBe(0);
    expect(bounds.damageNumbers.normal.popDurationMs).toBe(0);
    expect(bounds.damageNumbers.armored.lifetimeMs).toBe(60_000);
    expect(bounds.damageNumbers.armored.risePx).toBe(1000);
    expect(bounds.damageNumbers.armored.popDurationMs).toBe(10_000);
    expect(bounds.damageNumbers.crit.lifetimeMs).toBe(50);
    expect(bounds.damageNumbers.crit.risePx).toBe(0);
    expect(bounds.damageNumbers.crit.popDurationMs).toBe(0);

    // Non-finite values fall back cleanly to defaults
    const nonFinite = normalizeFeelConfig({
      hitFlash: {
        softDurationMs: Number.NaN,
        hardDurationMs: Number.POSITIVE_INFINITY,
      },
      damageNumbers: {
        jitterX: Number.NaN,
        jitterY: Number.POSITIVE_INFINITY,
        minSpacingX: Number.NEGATIVE_INFINITY,
        minSpacingY: Number.NaN,
        normal: {
          lifetimeMs: Number.NaN,
          risePx: Number.POSITIVE_INFINITY,
          popDurationMs: Number.NEGATIVE_INFINITY,
        },
      },
    });
    expect(nonFinite.hitFlash.softDurationMs).toBe(DEFAULT_FEEL_CONFIG.hitFlash.softDurationMs);
    expect(nonFinite.hitFlash.hardDurationMs).toBe(DEFAULT_FEEL_CONFIG.hitFlash.hardDurationMs);
    expect(nonFinite.damageNumbers.jitterX).toBe(DEFAULT_FEEL_CONFIG.damageNumbers.jitterX);
    expect(nonFinite.damageNumbers.jitterY).toBe(DEFAULT_FEEL_CONFIG.damageNumbers.jitterY);
    expect(nonFinite.damageNumbers.minSpacingX).toBe(DEFAULT_FEEL_CONFIG.damageNumbers.minSpacingX);
    expect(nonFinite.damageNumbers.minSpacingY).toBe(DEFAULT_FEEL_CONFIG.damageNumbers.minSpacingY);
    expect(nonFinite.damageNumbers.normal.lifetimeMs).toBe(
      DEFAULT_FEEL_CONFIG.damageNumbers.normal.lifetimeMs,
    );
    expect(nonFinite.damageNumbers.normal.risePx).toBe(
      DEFAULT_FEEL_CONFIG.damageNumbers.normal.risePx,
    );
    expect(nonFinite.damageNumbers.normal.popDurationMs).toBe(
      DEFAULT_FEEL_CONFIG.damageNumbers.normal.popDurationMs,
    );
  });

  it('1A-2. resolveHitFlashDurationMs caps raw unnormalized softDurationMs/hardDurationMs to [1, 60_000]', () => {
    const rawHuge = {
      ...DEFAULT_FEEL_CONFIG.hitFlash,
      softDurationMs: 1e308,
      hardDurationMs: 1e308,
    };
    expect(resolveHitFlashDurationMs(0, false, rawHuge)).toBe(60_000);
    expect(resolveHitFlashDurationMs(1, true, rawHuge)).toBe(60_000);
    expect(resolveHitFlashDurationMs(0.5, false, rawHuge)).toBe(60_000);

    const rawMixed = {
      ...DEFAULT_FEEL_CONFIG.hitFlash,
      softDurationMs: 1e308,
      hardDurationMs: 32,
    };
    expect(resolveHitFlashDurationMs(0, false, rawMixed)).toBe(60_000);
    expect(resolveHitFlashDurationMs(1, false, rawMixed)).toBe(32);

    const rawLow = {
      ...DEFAULT_FEEL_CONFIG.hitFlash,
      softDurationMs: 0,
      hardDurationMs: -25,
    };
    expect(resolveHitFlashDurationMs(0, false, rawLow)).toBe(1);
    expect(resolveHitFlashDurationMs(1, true, rawLow)).toBe(1);
  });
});

// ===========================================================================
// R151-1B [P1]: DamageNumberPool revealDelayMs cap & poisoned-slot eviction
// ===========================================================================

describe('R151-1B [P1]: DamageNumberPool revealDelayMs cap and poisoned-slot eviction', () => {
  it('1B-1. spawn caps revealDelayMs to 60_000 so huge finite delays reveal & expire cleanly instead of stalling forever', () => {
    const pool = new DamageNumberPool(
      {
        handoffEnabled: true,
        normal: { lifetimeMs: 1e308, risePx: 1e308, popDurationMs: 1e308 },
      },
      20261511,
    );

    const item = pool.spawn({
      x: 270,
      y: 360,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      revealDelayMs: 1e308,
    });
    expect(item.lifetimeMs).toBe(60_000);
    expect(pool.getPendingCount()).toBe(1);
    expect(pool.getActiveCount()).toBe(0);

    const slot = asMutablePool(pool).slots.find((s) => s.active);
    expect(slot).toBeDefined();
    expect(slot?.revealDelayMs).toBe(60_000);

    // 59_999ms keeps it pending; +1ms reveals cleanly
    pool.advancePendingReveals(59_999);
    expect(pool.getPendingCount()).toBe(1);
    expect(pool.getActiveCount()).toBe(0);

    pool.advancePendingReveals(1);
    expect(pool.getPendingCount()).toBe(0);
    expect(pool.getActiveCount()).toBe(1);
    expect(pool.getActiveView().length).toBe(1);

    // Bounded lifetime expires cleanly on a single 60_000ms tick
    pool.update(60_000);
    expect(pool.getActiveCount()).toBe(0);
    expect(pool.getPendingCount()).toBe(0);
    expect(pool.getActiveView().length).toBe(0);
  });

  const POISON_SLOT_CASES: ReadonlyArray<{
    readonly label: string;
    readonly pendingInitially: boolean;
    readonly poison: (slot: MutableDamageNumberSlotProbe) => void;
  }> = [
    {
      label: 'revealDelayMs=NaN',
      pendingInitially: true,
      poison: (s) => {
        s.revealDelayMs = Number.NaN;
      },
    },
    {
      label: 'revealDelayMs=+Infinity',
      pendingInitially: true,
      poison: (s) => {
        s.revealDelayMs = Number.POSITIVE_INFINITY;
      },
    },
    {
      label: 'revealDelayMs=-Infinity',
      pendingInitially: true,
      poison: (s) => {
        s.revealDelayMs = Number.NEGATIVE_INFINITY;
      },
    },
    {
      label: 'revealDelayMs=-5',
      pendingInitially: false,
      poison: (s) => {
        s.revealDelayMs = -5;
      },
    },
    {
      label: 'revealDelayMs=1e308',
      pendingInitially: true,
      poison: (s) => {
        s.revealDelayMs = 1e308;
      },
    },
    {
      label: 'ageMs=NaN',
      pendingInitially: false,
      poison: (s) => {
        s.ageMs = Number.NaN;
      },
    },
    {
      label: 'ageMs=-10',
      pendingInitially: false,
      poison: (s) => {
        s.ageMs = -10;
      },
    },
    {
      label: 'ageMs=+Infinity',
      pendingInitially: false,
      poison: (s) => {
        s.ageMs = Number.POSITIVE_INFINITY;
      },
    },
    {
      label: 'lifetimeMs=NaN',
      pendingInitially: false,
      poison: (s) => {
        s.lifetimeMs = Number.NaN;
      },
    },
    {
      label: 'lifetimeMs=+Infinity',
      pendingInitially: false,
      poison: (s) => {
        s.lifetimeMs = Number.POSITIVE_INFINITY;
      },
    },
    {
      label: 'lifetimeMs=0',
      pendingInitially: false,
      poison: (s) => {
        s.lifetimeMs = 0;
      },
    },
    {
      label: 'lifetimeMs=-50',
      pendingInitially: false,
      poison: (s) => {
        s.lifetimeMs = -50;
      },
    },
    {
      label: 'ageMs>=lifetimeMs',
      pendingInitially: false,
      poison: (s) => {
        s.ageMs = s.lifetimeMs;
      },
    },
  ];

  it('1B-2. update() evicts poisoned active/pending slots on both dt=0 (and dt<0/NaN) and dt>0 while preserving healthy sibling slots', () => {
    for (const tc of POISON_SLOT_CASES) {
      for (const dt of [0, -16, Number.NaN, 16] as const) {
        const pool = new DamageNumberPool({ handoffEnabled: true, jitterX: 0, jitterY: 0 }, 20261512);
        pool.spawn({
          x: 220,
          y: 360,
          damage: 11,
          isCrit: false,
          armorMitigated: false,
          revealDelayMs: tc.pendingInitially ? 40 : 0,
        });
        pool.spawn({
          x: 300,
          y: 360,
          damage: 22,
          isCrit: false,
          armorMitigated: false,
          revealDelayMs: 0,
        });
        pool.spawn({
          x: 340,
          y: 360,
          damage: 33,
          isCrit: false,
          armorMitigated: false,
          revealDelayMs: 50,
        });

        const slots = asMutablePool(pool).slots;
        const poisonedSlot = slots[0]!;
        const healthyActive = slots[1]!;
        const healthyPending = slots[2]!;
        tc.poison(poisonedSlot);

        pool.update(dt);

        expect(poisonedSlot.active, `${tc.label} update(${dt}): poisoned slot evicted`).toBe(false);
        expect(healthyActive.active, `${tc.label} update(${dt}): healthy active preserved`).toBe(
          true,
        );
        expect(healthyPending.active, `${tc.label} update(${dt}): healthy pending preserved`).toBe(
          true,
        );
        expect(pool.getActiveCount(), `${tc.label} update(${dt}): activeCount === 1`).toBe(1);
        expect(pool.getPendingCount(), `${tc.label} update(${dt}): pendingCount === 1`).toBe(1);
        expect(pool.getActiveView().length, `${tc.label} update(${dt}): activeView len === 1`).toBe(
          1,
        );
        expect(pool.getActive().length, `${tc.label} update(${dt}): active snapshot len === 1`).toBe(
          1,
        );

        if (dt === 16) {
          expect(healthyActive.ageMs, `${tc.label} update(16): healthy age advanced`).toBe(16);
          expect(
            healthyPending.revealDelayMs,
            `${tc.label} update(16): healthy pending decremented`,
          ).toBe(34);
        } else {
          expect(healthyActive.ageMs, `${tc.label} update(${dt}): healthy age untouched`).toBe(0);
          expect(
            healthyPending.revealDelayMs,
            `${tc.label} update(${dt}): healthy pending untouched`,
          ).toBe(50);
        }
      }
    }
  });

  it('1B-3. advancePendingReveals() evicts poisoned slots on both dt=0 (incl. 1e308) and dt>0 while preserving healthy pending & active slots', () => {
    for (const tc of POISON_SLOT_CASES) {
      for (const dt of [0, -10, 1e308, 16] as const) {
        const pool = new DamageNumberPool({ handoffEnabled: true, jitterX: 0, jitterY: 0 }, 20261513);
        pool.spawn({
          x: 220,
          y: 360,
          damage: 11,
          isCrit: false,
          armorMitigated: false,
          revealDelayMs: tc.pendingInitially ? 40 : 0,
        });
        pool.spawn({
          x: 300,
          y: 360,
          damage: 22,
          isCrit: false,
          armorMitigated: false,
          revealDelayMs: 0,
        });
        pool.spawn({
          x: 340,
          y: 360,
          damage: 33,
          isCrit: false,
          armorMitigated: false,
          revealDelayMs: 50,
        });

        const slots = asMutablePool(pool).slots;
        const poisonedSlot = slots[0]!;
        const healthyActive = slots[1]!;
        const healthyPending = slots[2]!;
        tc.poison(poisonedSlot);

        pool.advancePendingReveals(dt);

        expect(
          poisonedSlot.active,
          `${tc.label} advancePendingReveals(${dt}): poisoned slot evicted`,
        ).toBe(false);
        expect(
          healthyActive.active,
          `${tc.label} advancePendingReveals(${dt}): healthy active preserved`,
        ).toBe(true);
        expect(
          healthyPending.active,
          `${tc.label} advancePendingReveals(${dt}): healthy pending preserved`,
        ).toBe(true);
        expect(
          pool.getActiveCount(),
          `${tc.label} advancePendingReveals(${dt}): activeCount === 1`,
        ).toBe(1);
        expect(
          pool.getPendingCount(),
          `${tc.label} advancePendingReveals(${dt}): pendingCount === 1`,
        ).toBe(1);

        if (dt === 16) {
          expect(
            healthyPending.revealDelayMs,
            `${tc.label} advancePendingReveals(16): healthy pending decremented`,
          ).toBe(34);
        } else {
          expect(
            healthyPending.revealDelayMs,
            `${tc.label} advancePendingReveals(${dt}): healthy pending untouched`,
          ).toBe(50);
        }
      }
    }
  });
});

// ===========================================================================
// R151-1C [P1]: HitFlashController duration cap & poisoned-entry eviction
// ===========================================================================

describe('R151-1C [P1]: HitFlashController normalized duration cap and poisoned-entry eviction', () => {
  it('1C-1. constructor & setConfig cap softDurationMs/hardDurationMs to <= 60_000 and entries expire cleanly', () => {
    const ctrl = new HitFlashController({ softDurationMs: 1e308, hardDurationMs: 1e308 });
    const d1 = ctrl.trigger('t-1', 0, false);
    expect(d1).toBe(60_000);
    expect(ctrl.getFlashState('t-1', DEFAULT_ACCESSIBILITY).durationMs).toBe(60_000);

    ctrl.update(60_000);
    expect(ctrl.activeCount).toBe(0);

    ctrl.setConfig({ softDurationMs: 999_999, hardDurationMs: 800_000 });
    const d2 = ctrl.trigger('t-2', 1, true);
    expect(d2).toBe(60_000);
    ctrl.update(60_000);
    expect(ctrl.activeCount).toBe(0);
  });

  const POISON_ENTRY_CASES: ReadonlyArray<{
    readonly label: string;
    readonly poison: (entry: MutableHitFlashEntryProbe) => void;
  }> = [
    {
      label: 'elapsedMs=NaN',
      poison: (e) => {
        e.elapsedMs = Number.NaN;
      },
    },
    {
      label: 'elapsedMs=-10',
      poison: (e) => {
        e.elapsedMs = -10;
      },
    },
    {
      label: 'elapsedMs=+Infinity',
      poison: (e) => {
        e.elapsedMs = Number.POSITIVE_INFINITY;
      },
    },
    {
      label: 'elapsedMs=-Infinity',
      poison: (e) => {
        e.elapsedMs = Number.NEGATIVE_INFINITY;
      },
    },
    {
      label: 'durationMs=NaN',
      poison: (e) => {
        e.durationMs = Number.NaN;
      },
    },
    {
      label: 'durationMs=0',
      poison: (e) => {
        e.durationMs = 0;
      },
    },
    {
      label: 'durationMs=-50',
      poison: (e) => {
        e.durationMs = -50;
      },
    },
    {
      label: 'durationMs=+Infinity',
      poison: (e) => {
        e.durationMs = Number.POSITIVE_INFINITY;
      },
    },
    {
      label: 'durationMs=1e308',
      poison: (e) => {
        e.durationMs = 1e308;
      },
    },
    {
      label: 'elapsedMs>=durationMs',
      poison: (e) => {
        e.elapsedMs = e.durationMs;
      },
    },
  ];

  it('1C-2. update() evicts poisoned entries on both dt=0 (and dt<0/NaN/1e308) and dt>0 while keeping healthy entries untouched and maintaining brightActiveCount', () => {
    for (const tc of POISON_ENTRY_CASES) {
      for (const dt of [0, -16, Number.NaN, 1e308, 16] as const) {
        const ctrl = new HitFlashController();
        ctrl.trigger('poisoned', 0, false);
        ctrl.trigger('healthy', 0, false);

        const intern = asMutableHitFlash(ctrl);
        const poisonedEntry = intern.entries.get('poisoned')!;
        const healthyEntry = intern.entries.get('healthy')!;
        expect(intern.brightActiveCount).toBe(2);

        tc.poison(poisonedEntry);

        ctrl.update(dt);

        expect(intern.entries.has('poisoned'), `${tc.label} update(${dt}): poisoned evicted`).toBe(
          false,
        );
        expect(intern.entries.has('healthy'), `${tc.label} update(${dt}): healthy preserved`).toBe(
          true,
        );
        expect(ctrl.activeCount, `${tc.label} update(${dt}): activeCount === 1`).toBe(1);
        expect(intern.brightActiveCount, `${tc.label} update(${dt}): brightActiveCount === 1`).toBe(
          1,
        );

        if (dt === 16) {
          expect(healthyEntry.elapsedMs, `${tc.label} update(16): healthy elapsed advanced`).toBe(
            16,
          );
        } else {
          expect(healthyEntry.elapsedMs, `${tc.label} update(${dt}): healthy elapsed untouched`).toBe(
            0,
          );
        }
      }
    }
  });

  it('1C-3. re-triggering a target with a poisoned existing entry never inherits NaN/Infinity durationMs and brightActiveCount recovers cleanly after saturating 8 poisoned bright entries', () => {
    const ctrl = new HitFlashController();
    for (let i = 0; i < 8; i += 1) {
      ctrl.trigger(`b-${i}`, 0, false);
    }
    const intern = asMutableHitFlash(ctrl);
    expect(intern.brightActiveCount).toBe(8);
    for (let i = 0; i < 8; i += 1) {
      intern.entries.get(`b-${i}`)!.elapsedMs = Number.NaN;
    }

    // Re-trigger on poisoned entry must NOT inherit NaN duration
    const retriggeredDur = ctrl.trigger('b-0', 0, false);
    expect(retriggeredDur).toBe(100);
    expect(Number.isFinite(retriggeredDur)).toBe(true);

    // Remaining 7 poisoned entries evict on update(0), restoring brightActiveCount cleanly
    ctrl.update(0);
    expect(ctrl.activeCount).toBe(1);
    expect(intern.brightActiveCount).toBe(1);

    // After 340ms cooldown + expiry, a fresh bright trigger succeeds cleanly
    ctrl.update(340);
    expect(ctrl.activeCount).toBe(0);
    expect(intern.brightActiveCount).toBe(0);
    ctrl.trigger('fresh', 0, false);
    const st = ctrl.getFlashState('fresh', DEFAULT_ACCESSIBILITY);
    expect(st.suppressedStrobe).toBe(false);
    expect(st.alpha).toBeGreaterThan(0.8);
  });
});

// ===========================================================================
// R151-4 [P2]: resolveBossAbilityVisual strict flashEnabled & intensity guards
// ===========================================================================

describe('R151-4 [P2]: resolveBossAbilityVisual fail-closed guards with locked NaN->1 preservation', () => {
  it('4A. preserves locked Number.NaN -> 1, 2.5 -> 1, -0.5 -> 0, and exact 1e6 upper valid boundary', () => {
    const scratch = createBossAbilityTelegraphScratch();
    const steadyScratch = createBossAbilityTelegraphScratch();
    const flashScratch = createBossAbilityTelegraphScratch();

    for (const kind of [...KNOWN_BOSS_ABILITY_KINDS, 'future_unknown_ability']) {
      const steady = resolveBossAbilityVisual(kind, 0.5, 0.5, false, 1, steadyScratch);
      const fullFlash = resolveBossAbilityVisual(kind, 0.5, 0.5, true, 1, flashScratch);

      // CRITICAL LOCK: Number.NaN -> 1 when flashEnabled === true
      const nanRes = resolveBossAbilityVisual(kind, 0.5, 0.5, true, Number.NaN, scratch);
      expect(nanRes.isSteady, `${kind} NaN -> flash`).toBe(false);
      expect(nanRes.ringColor, `${kind} NaN ringColor`).toBe(fullFlash.ringColor);
      expect(nanRes.coreColor, `${kind} NaN coreColor`).toBe(fullFlash.coreColor);
      expect(nanRes.accentColor, `${kind} NaN accentColor`).toBe(fullFlash.accentColor);
      expect(nanRes.ringAlpha, `${kind} NaN ringAlpha`).toBe(fullFlash.ringAlpha);

      // Locked: 2.5 -> 1 and 1e6 -> 1
      for (const validHigh of [2.5, 9.4, 1e6] as const) {
        const hi = resolveBossAbilityVisual(kind, 0.5, 0.5, true, validHigh, scratch);
        expect(hi.isSteady, `${kind} ${validHigh} -> flash`).toBe(false);
        expect(hi.ringColor, `${kind} ${validHigh} ringColor`).toBe(fullFlash.ringColor);
        expect(hi.coreColor, `${kind} ${validHigh} coreColor`).toBe(fullFlash.coreColor);
        expect(hi.accentColor, `${kind} ${validHigh} accentColor`).toBe(fullFlash.accentColor);
      }

      // Locked: -0.5 -> 0 (steady)
      const neg = resolveBossAbilityVisual(kind, 0.5, 0.5, true, -0.5, scratch);
      expect(neg.isSteady, `${kind} -0.5 -> steady`).toBe(true);
      expect(neg.ringColor, `${kind} -0.5 ringColor`).toBe(steady.ringColor);
      expect(neg.coreColor, `${kind} -0.5 coreColor`).toBe(steady.coreColor);
      expect(neg.accentColor, `${kind} -0.5 accentColor`).toBe(steady.accentColor);
    }
  });

  it('4B. fails closed to steady (0) on non-boolean truthy flashEnabled, -Infinity, +Infinity, > 1e6, and non-number flashIntensity', () => {
    const scratch = createBossAbilityTelegraphScratch();
    const steadyRef = resolveBossAbilityVisual('overclock_nova', 0.5, 0.5, false, 1);

    // Non-boolean truthy flashEnabled MUST fail closed to 0 (even when flashIntensity is 1 or NaN)
    const badEnabledValues: readonly unknown[] = ['false', 'true', 1, {}, [], Symbol('on')];
    for (const badEnabled of badEnabledValues) {
      for (const intensity of [1, 0.5, Number.NaN] as const) {
        const res = resolveBossAbilityVisual(
          'overclock_nova',
          0.5,
          0.5,
          badEnabled as boolean,
          intensity,
          scratch,
        );
        expect(res.isSteady, `flashEnabled=${String(badEnabled)} intensity=${intensity} steady`).toBe(
          true,
        );
        expect(res.ringColor).toBe(steadyRef.ringColor);
        expect(res.coreColor).toBe(steadyRef.coreColor);
        expect(res.accentColor).toBe(steadyRef.accentColor);
        expect(res.ringAlpha).toBe(steadyRef.ringAlpha);
        expect(res.fillAlpha).toBe(steadyRef.fillAlpha);
        expect(res.accentAlpha).toBe(steadyRef.accentAlpha);
      }
    }

    // Extreme/infinite/non-number flashIntensity MUST fail closed to 0 when flashEnabled === true
    const failClosedIntensities: ReadonlyArray<readonly [string, unknown]> = [
      ['-Infinity', Number.NEGATIVE_INFINITY],
      ['+Infinity', Number.POSITIVE_INFINITY],
      ['1e6+1', 1e6 + 1],
      ['1e7', 1e7],
      ['1e308', 1e308],
      ['Number.MAX_VALUE', Number.MAX_VALUE],
      ['undefined', undefined],
      ['null', null],
      ['"1"', '1'],
    ];
    for (const [label, badIntensity] of failClosedIntensities) {
      for (const kind of ['lunge_surge', 'overclock_nova', 'future_unknown_ability'] as const) {
        const steady = resolveBossAbilityVisual(kind, 0.5, 0.5, false, 1);
        const res = resolveBossAbilityVisual(
          kind,
          0.5,
          0.5,
          true,
          badIntensity as number,
          scratch,
        );
        expect(res.isSteady, `${kind} intensity=${label} must fail closed steady`).toBe(true);
        expect(res.ringColor, `${kind} intensity=${label} ringColor`).toBe(steady.ringColor);
        expect(res.coreColor, `${kind} intensity=${label} coreColor`).toBe(steady.coreColor);
        expect(res.accentColor, `${kind} intensity=${label} accentColor`).toBe(steady.accentColor);
        expect(res.ringAlpha, `${kind} intensity=${label} ringAlpha`).toBe(steady.ringAlpha);
        expect(res.fillAlpha, `${kind} intensity=${label} fillAlpha`).toBe(steady.fillAlpha);
        expect(res.accentAlpha, `${kind} intensity=${label} accentAlpha`).toBe(steady.accentAlpha);
      }
    }
  });
});
