import { describe, expect, it } from 'vitest';
import {
  ARMOR_DEFLECT_MAX_LIFE_MS,
  ArmorDeflectFxPool,
  MAX_ARMOR_DEFLECT_CUES,
} from '../src/render/armorDeflectFx.ts';
import {
  AURA_COLLAPSE_LIFE_MS,
  AshlingAuraCollapsePool,
  AshlingShieldShatterPool,
  SHIELD_SHATTER_LIFE_MS,
} from '../src/render/ashlingVisuals.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import {
  DEFAULT_DAMAGE_AGGREGATOR_CONFIG,
  DenseDamageAggregator,
} from '../src/render/damageAggregator.ts';
import {
  ACID_SPIT_LIFE_MS,
  ENRAGE_IGNITION_LIFE_MS,
  HordeSpecialFxController,
  SPLIT_POD_LIFE_MS,
  VOLATILE_DETONATE_LIFE_MS,
} from '../src/render/hordeSpecialFx.ts';
import { DEFAULT_MERGE_WINDOW_MS, KillClusterer } from '../src/render/killCluster.ts';
import {
  HitRecoilController,
  KNOCKBACK_AFTERIMAGE_MAX_LIFE_MS,
  KnockbackAfterimagePool,
  MAX_KNOCKBACK_AFTERIMAGES,
  createHitRecoilOffsetScratch,
} from '../src/render/knockbackFeedback.ts';
import { ParticleBudgetPool } from '../src/render/particleBudget.ts';

const POISONED_ELAPSED_VALUES: readonly number[] = [
  Number.NaN,
  -10,
  -0.5,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
];

const POISONED_LIFE_VALUES: readonly number[] = [
  Number.NaN,
  0,
  -20,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
];

const POISONED_ACCUMULATOR_VALUES: readonly number[] = [
  Number.NaN,
  -5000,
  -0.5,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
];

interface MutableHordeMeta {
  active: boolean;
  elapsedMs: number;
  bright: boolean;
  impactBright?: boolean;
}

interface HordeFxInternals {
  readonly spitMeta: MutableHordeMeta[];
  readonly splitMeta: MutableHordeMeta[];
  readonly volatileMeta: MutableHordeMeta[];
  readonly enrageMeta: MutableHordeMeta[];
}

interface MutableElapsedLifeSlot {
  active: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface ArmorDeflectInternals {
  readonly slots: MutableElapsedLifeSlot[];
}

interface KnockbackAfterimageInternals {
  readonly slots: MutableElapsedLifeSlot[];
}

interface HitRecoilInternals {
  readonly elapsedMss: Float64Array;
  readonly durationMss: Float64Array;
}

interface MutableParticleSlot {
  active: boolean;
  ageMs: number;
  lifetimeMs: number;
}

interface ParticleBudgetInternals {
  readonly slots: MutableParticleSlot[];
}

interface MutableAshlingSlot {
  active: boolean;
  elapsedMs: number;
}

interface AshlingPoolInternals {
  readonly slots: MutableAshlingSlot[];
}

interface DamageAggregatorInternals {
  elapsedWindowMs: number;
  recentCritLoad: number;
}

interface KillClusterInternals {
  pendingElapsedMs: number;
}

function makeDeflectInput(offsetX = 0) {
  return {
    x: 240 + offsetX,
    y: 420,
    impactAngle: -Math.PI * 0.5,
    hardness: 0.75,
    armorMitigatedRatio: 0.55,
  };
}

function makeKnockbackInput(offsetX = 0) {
  return {
    fromX: 260 + offsetX,
    fromY: 460,
    toX: 260 + offsetX,
    toY: 410,
    radius: 16,
  };
}

function makeKillSample(offsetX = 0) {
  return {
    x: 250 + offsetX,
    y: 380,
    radius: 16,
    kind: 'skitter',
    isBoss: false,
    overkillDamage: 24,
    angle: -Math.PI * 0.5,
  };
}

describe('R150-4 [P1]: Fixed FX pools expire poisoned elapsed/life slots cleanly with accurate active counts', () => {
  it('1. HordeSpecialFxController expires poisoned elapsedMs across all 4 pools (spit/split/volatile/enrage) on both dt>0 and dt=0', () => {
    const pools = [
      {
        name: 'spit',
        lifeMs: ACID_SPIT_LIFE_MS,
        trigger: (fx: HordeSpecialFxController, x: number) =>
          fx.triggerSpitterAttack(x, 220, x, 640, DEFAULT_ACCESSIBILITY),
        getMeta: (fx: HordeSpecialFxController) => (fx as unknown as HordeFxInternals).spitMeta,
        getCount: (fx: HordeSpecialFxController) => fx.getActiveSpitsView().length,
      },
      {
        name: 'split',
        lifeMs: SPLIT_POD_LIFE_MS,
        trigger: (fx: HordeSpecialFxController, x: number) =>
          fx.triggerSplitterRupture(x, 340, 18, DEFAULT_ACCESSIBILITY, 3),
        getMeta: (fx: HordeSpecialFxController) => (fx as unknown as HordeFxInternals).splitMeta,
        getCount: (fx: HordeSpecialFxController) => fx.getActiveSplitsView().length,
      },
      {
        name: 'volatile',
        lifeMs: VOLATILE_DETONATE_LIFE_MS,
        trigger: (fx: HordeSpecialFxController, x: number) =>
          fx.triggerVolatileDetonation(x, 360, 20, DEFAULT_ACCESSIBILITY, 10),
        getMeta: (fx: HordeSpecialFxController) =>
          (fx as unknown as HordeFxInternals).volatileMeta,
        getCount: (fx: HordeSpecialFxController) => fx.getActiveVolatileDetonationsView().length,
      },
      {
        name: 'enrage',
        lifeMs: ENRAGE_IGNITION_LIFE_MS,
        trigger: (fx: HordeSpecialFxController, x: number) =>
          fx.triggerEnrageIgnition(x, 380, 18, DEFAULT_ACCESSIBILITY),
        getMeta: (fx: HordeSpecialFxController) => (fx as unknown as HordeFxInternals).enrageMeta,
        getCount: (fx: HordeSpecialFxController) => fx.getActiveEnrageIgnitionsView().length,
      },
    ] as const;

    for (const pool of pools) {
      const badElapsedList = [...POISONED_ELAPSED_VALUES, pool.lifeMs, pool.lifeMs + 50];
      for (const badElapsed of badElapsedList) {
        for (const dt of [16, 0, -8, Number.NaN]) {
          const fx = new HordeSpecialFxController();
          pool.trigger(fx, 260);
          expect(fx.isActive(), `${pool.name} active before poison`).toBe(true);
          expect(pool.getCount(fx), `${pool.name} count before poison`).toBe(1);

          const activeMeta = pool.getMeta(fx).find((m) => m.active)!;
          activeMeta.elapsedMs = badElapsed;

          fx.update(dt, DEFAULT_ACCESSIBILITY);

          expect(
            pool.getCount(fx),
            `${pool.name} badElapsed=${badElapsed} dt=${dt} view empties`,
          ).toBe(0);
          expect(
            fx.isActive(),
            `${pool.name} badElapsed=${badElapsed} dt=${dt} isActive drops false`,
          ).toBe(false);
          if (pool.name === 'split') {
            expect(fx.getLastTriggeredSplitBurst()).toBeNull();
          }
          if (pool.name === 'spit') {
            expect(activeMeta.impactBright).toBe(false);
          }
        }
      }

      // Mixed healthy + poisoned: poisoned expires immediately while healthy finishes normally
      const fxMixed = new HordeSpecialFxController();
      pool.trigger(fxMixed, 220);
      pool.trigger(fxMixed, 300);
      expect(pool.getCount(fxMixed)).toBe(2);
      const metas = pool.getMeta(fxMixed).filter((m) => m.active);
      metas[0]!.elapsedMs = Number.NaN;

      fxMixed.update(0, DEFAULT_ACCESSIBILITY);
      expect(pool.getCount(fxMixed), `${pool.name} healthy survives dt=0`).toBe(1);
      expect(fxMixed.isActive()).toBe(true);

      fxMixed.update(pool.lifeMs, DEFAULT_ACCESSIBILITY);
      expect(pool.getCount(fxMixed), `${pool.name} healthy drains normally`).toBe(0);
      expect(fxMixed.isActive()).toBe(false);
    }
  });

  it('2. ArmorDeflectFxPool expires poisoned elapsedMs/lifeMs on dt>0 and dt<=0 without leaking count or capacity', () => {
    for (const badElapsed of [...POISONED_ELAPSED_VALUES, ARMOR_DEFLECT_MAX_LIFE_MS + 10]) {
      for (const dt of [16, 0, -5, Number.NaN]) {
        const pool = new ArmorDeflectFxPool();
        expect(pool.trigger(makeDeflectInput(0))).toBe(true);
        const slot = (pool as unknown as ArmorDeflectInternals).slots.find((s) => s.active)!;
        slot.elapsedMs = badElapsed;

        pool.update(dt);

        expect(pool.getActiveCount(), `armor badElapsed=${badElapsed} dt=${dt}`).toBe(0);
        expect(pool.isActive(), `armor isActive badElapsed=${badElapsed} dt=${dt}`).toBe(false);
        expect(pool.getActiveSnapshots().length).toBe(0);
      }
    }

    for (const badLife of POISONED_LIFE_VALUES) {
      for (const dt of [16, 0]) {
        const pool = new ArmorDeflectFxPool();
        expect(pool.trigger(makeDeflectInput(0))).toBe(true);
        const slot = (pool as unknown as ArmorDeflectInternals).slots.find((s) => s.active)!;
        slot.lifeMs = badLife;

        pool.update(dt);

        expect(pool.getActiveCount(), `armor badLife=${badLife} dt=${dt}`).toBe(0);
        expect(pool.isActive(), `armor isActive badLife=${badLife} dt=${dt}`).toBe(false);
      }
    }

    // Full-capacity poison sweep + healthy coexistence
    const pool = new ArmorDeflectFxPool();
    for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
      expect(pool.trigger(makeDeflectInput(i * 4))).toBe(true);
    }
    expect(pool.getActiveCount()).toBe(MAX_ARMOR_DEFLECT_CUES);
    const slots = (pool as unknown as ArmorDeflectInternals).slots;
    for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES - 1; i += 1) {
      slots[i]!.elapsedMs = i % 2 === 0 ? Number.NaN : -2;
    }

    pool.update(0);
    expect(pool.getActiveCount()).toBe(1);
    expect(pool.isActive()).toBe(true);

    pool.update(ARMOR_DEFLECT_MAX_LIFE_MS + 10);
    expect(pool.getActiveCount()).toBe(0);
    expect(pool.isActive()).toBe(false);
  });

  it('3. KnockbackAfterimagePool expires poisoned elapsedMs/lifeMs on dt>0 and dt<=0 with accurate activeCount', () => {
    for (const badElapsed of [...POISONED_ELAPSED_VALUES, KNOCKBACK_AFTERIMAGE_MAX_LIFE_MS + 10]) {
      for (const dt of [16, 0, -5, Number.NaN]) {
        const pool = new KnockbackAfterimagePool();
        expect(pool.recordKnockback(makeKnockbackInput(0))).toBe(true);
        const slot = (pool as unknown as KnockbackAfterimageInternals).slots.find((s) => s.active)!;
        slot.elapsedMs = badElapsed;

        pool.update(dt);

        expect(pool.activeCount, `kb badElapsed=${badElapsed} dt=${dt}`).toBe(0);
        expect(pool.getActiveSnapshots().length).toBe(0);
      }
    }

    for (const badLife of POISONED_LIFE_VALUES) {
      for (const dt of [16, 0]) {
        const pool = new KnockbackAfterimagePool();
        expect(pool.recordKnockback(makeKnockbackInput(0))).toBe(true);
        const slot = (pool as unknown as KnockbackAfterimageInternals).slots.find((s) => s.active)!;
        slot.lifeMs = badLife;

        pool.update(dt);

        expect(pool.activeCount, `kb badLife=${badLife} dt=${dt}`).toBe(0);
        expect(pool.getActiveSnapshots().length).toBe(0);
      }
    }

    const pool = new KnockbackAfterimagePool();
    for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
      expect(pool.recordKnockback(makeKnockbackInput(i * 2))).toBe(true);
    }
    const slots = (pool as unknown as KnockbackAfterimageInternals).slots;
    for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES - 1; i += 1) {
      slots[i]!.lifeMs = i % 2 === 0 ? Number.NaN : 0;
    }

    pool.update(0);
    expect(pool.activeCount).toBe(1);
    pool.update(KNOCKBACK_AFTERIMAGE_MAX_LIFE_MS + 10);
    expect(pool.activeCount).toBe(0);
  });

  it('4. HitRecoilController removes poisoned elapsedMss/durationMss entries cleanly on dt>0 and dt<=0', () => {
    const scratch = createHitRecoilOffsetScratch();

    for (const badElapsed of [...POISONED_ELAPSED_VALUES, 500]) {
      for (const dt of [16, 0, -5, Number.NaN]) {
        const ctrl = new HitRecoilController();
        expect(ctrl.trigger(101, -Math.PI * 0.5, 0.2, false, false)).toBe(true);
        const intern = ctrl as unknown as HitRecoilInternals;
        intern.elapsedMss[0] = badElapsed;

        ctrl.update(dt);

        expect(ctrl.activeCount, `recoil badElapsed=${badElapsed} dt=${dt}`).toBe(0);
        expect(ctrl.sampleInto(101, scratch).active).toBe(false);
      }
    }

    for (const badDur of POISONED_LIFE_VALUES) {
      for (const dt of [16, 0]) {
        const ctrl = new HitRecoilController();
        expect(ctrl.trigger(202, -Math.PI * 0.5, 0.2, true, false)).toBe(true);
        const intern = ctrl as unknown as HitRecoilInternals;
        intern.durationMss[0] = badDur;

        ctrl.update(dt);

        expect(ctrl.activeCount, `recoil badDur=${badDur} dt=${dt}`).toBe(0);
        expect(ctrl.sampleInto(202, scratch).active).toBe(false);
      }
    }

    // Dense swap integrity with mixed healthy & poisoned entries
    const ctrl = new HitRecoilController();
    expect(ctrl.trigger(1, -Math.PI * 0.5, 0.1, false, false)).toBe(true);
    expect(ctrl.trigger(2, -Math.PI * 0.5, 0.1, true, false)).toBe(true);
    expect(ctrl.trigger(3, -Math.PI * 0.5, 0.1, false, false)).toBe(true);
    const intern = ctrl as unknown as HitRecoilInternals;
    intern.elapsedMss[0] = Number.NaN;
    intern.durationMss[2] = -5;

    ctrl.update(0);
    expect(ctrl.activeCount).toBe(1);
    expect(ctrl.sampleInto(1, scratch).active).toBe(false);
    expect(ctrl.sampleInto(3, scratch).active).toBe(false);
    const healthy = ctrl.sampleInto(2, scratch);
    expect(healthy.active).toBe(true);
    expect(Number.isFinite(healthy.offsetY)).toBe(true);

    ctrl.update(200);
    expect(ctrl.activeCount).toBe(0);
    expect(ctrl.sampleInto(2, scratch).active).toBe(false);
  });

  it('5. ParticleBudgetPool expires poisoned ageMs/lifetimeMs slots on dt>0 and dt<=0 without mutating healthy particles on dt=0', () => {
    for (const badAge of [...POISONED_ELAPSED_VALUES, 5000]) {
      for (const dt of [16, 0, -4, Number.NaN]) {
        const pool = new ParticleBudgetPool({ maxParticles: 16 });
        pool.emitOverPenTrail(100, 300, 120, 260, 1);
        expect(pool.stats().activeCount).toBe(1);

        const slot = (pool as unknown as ParticleBudgetInternals).slots.find((s) => s.active)!;
        slot.ageMs = badAge;

        pool.update(dt);

        expect(pool.stats().activeCount, `particle badAge=${badAge} dt=${dt}`).toBe(0);
        expect(pool.getActive().length).toBe(0);
        expect(pool.getActiveView().length).toBe(0);
      }
    }

    for (const badLife of POISONED_LIFE_VALUES) {
      for (const dt of [16, 0]) {
        const pool = new ParticleBudgetPool({ maxParticles: 16 });
        pool.emitOverPenTrail(100, 300, 120, 260, 1);
        const slot = (pool as unknown as ParticleBudgetInternals).slots.find((s) => s.active)!;
        slot.lifetimeMs = badLife;

        pool.update(dt);

        expect(pool.stats().activeCount, `particle badLife=${badLife} dt=${dt}`).toBe(0);
        expect(pool.getActive().length).toBe(0);
        expect(pool.getActiveView().length).toBe(0);
      }
    }

    // Healthy particle remains untouched on dt=0 (same cached snapshot reference), while mixed poison expires cleanly
    const healthyPool = new ParticleBudgetPool({ maxParticles: 16 });
    healthyPool.emitOverPenTrail(100, 300, 120, 260, 1);
    const snapBefore = healthyPool.getActive();
    healthyPool.update(0);
    expect(healthyPool.stats().activeCount).toBe(1);
    expect(healthyPool.getActive()).toBe(snapBefore);

    healthyPool.emitOverPenTrail(140, 300, 160, 260, 1);
    expect(healthyPool.stats().activeCount).toBe(2);
    const activeSlots = (healthyPool as unknown as ParticleBudgetInternals).slots.filter(
      (s) => s.active,
    );
    activeSlots[0]!.ageMs = -0.5;

    healthyPool.update(16);
    expect(healthyPool.stats().activeCount).toBe(1);
    expect(healthyPool.getActive().length).toBe(1);

    healthyPool.update(500);
    expect(healthyPool.stats().activeCount).toBe(0);
  });

  it('6. AshlingShieldShatterPool and AshlingAuraCollapsePool expire poisoned elapsedMs on dt>0 and dt<=0', () => {
    for (const badElapsed of [...POISONED_ELAPSED_VALUES, SHIELD_SHATTER_LIFE_MS]) {
      for (const dt of [16, 0, -5, Number.NaN]) {
        const shatter = new AshlingShieldShatterPool();
        shatter.triggerShieldShatter(250, 320, 22, 'aegis');
        expect(shatter.isActive()).toBe(true);
        const slot = (shatter as unknown as AshlingPoolInternals).slots.find((s) => s.active)!;
        slot.elapsedMs = badElapsed;

        shatter.update(dt);

        expect(shatter.getActiveCount(), `shatter badElapsed=${badElapsed} dt=${dt}`).toBe(0);
        expect(shatter.isActive()).toBe(false);
        expect(shatter.getBrightActiveCount()).toBe(0);
      }
    }

    for (const badElapsed of [...POISONED_ELAPSED_VALUES, AURA_COLLAPSE_LIFE_MS]) {
      for (const dt of [16, 0, -5, Number.NaN]) {
        const aura = new AshlingAuraCollapsePool();
        aura.triggerAuraCollapse(250, 320, 68);
        expect(aura.isActive()).toBe(true);
        const slot = (aura as unknown as AshlingPoolInternals).slots.find((s) => s.active)!;
        slot.elapsedMs = badElapsed;

        aura.update(dt);

        expect(aura.getActiveCount(), `aura badElapsed=${badElapsed} dt=${dt}`).toBe(0);
        expect(aura.isActive()).toBe(false);
        expect(aura.getBrightActiveCount()).toBe(0);
      }
    }

    // Mixed healthy + poisoned coexistence in both Ashling pools
    const shatterMixed = new AshlingShieldShatterPool();
    shatterMixed.triggerShieldShatter(220, 320, 22, 'aegis');
    shatterMixed.triggerShieldShatter(300, 320, 22, 'brood');
    const shatterSlots = (shatterMixed as unknown as AshlingPoolInternals).slots.filter(
      (s) => s.active,
    );
    shatterSlots[0]!.elapsedMs = -1;
    shatterMixed.update(16);
    expect(shatterMixed.getActiveCount()).toBe(1);
    expect(shatterMixed.isActive()).toBe(true);
    shatterMixed.update(SHIELD_SHATTER_LIFE_MS);
    expect(shatterMixed.getActiveCount()).toBe(0);
    expect(shatterMixed.isActive()).toBe(false);

    const auraMixed = new AshlingAuraCollapsePool();
    auraMixed.triggerAuraCollapse(220, 320, 64);
    auraMixed.triggerAuraCollapse(300, 320, 64);
    const auraSlots = (auraMixed as unknown as AshlingPoolInternals).slots.filter((s) => s.active);
    auraSlots[0]!.elapsedMs = Number.NaN;
    auraMixed.update(0);
    expect(auraMixed.getActiveCount()).toBe(1);
    expect(auraMixed.isActive()).toBe(true);
    auraMixed.update(AURA_COLLAPSE_LIFE_MS);
    expect(auraMixed.getActiveCount()).toBe(0);
    expect(auraMixed.isActive()).toBe(false);
  });
});

describe('R150-5 (Render Part) [P2]: Temporal accumulators self-heal on poisoned values in DenseDamageAggregator & KillClusterer', () => {
  it('7. DenseDamageAggregator.flush pre-sanitizes poisoned elapsedWindowMs so damage numbers neither stall nor bypass windowing', () => {
    const windowMs = DEFAULT_DAMAGE_AGGREGATOR_CONFIG.windowMs;
    const denseActiveCount = DEFAULT_DAMAGE_AGGREGATOR_CONFIG.denseActiveThreshold;

    for (const badWindow of POISONED_ACCUMULATOR_VALUES) {
      const agg = new DenseDamageAggregator();
      expect(
        agg.enqueue({
          x: 260,
          y: 380,
          damage: 42,
          isCrit: false,
          armorMitigated: false,
          revealDelayMs: 40,
        }),
      ).toBe(true);

      const intern = agg as unknown as DamageAggregatorInternals;
      intern.elapsedWindowMs = badWindow;

      // dt=0 heals poisoned accumulator to +0 without premature emit
      expect(agg.flush(0, denseActiveCount).length, `agg badWindow=${badWindow} dt=0`).toBe(0);
      expect(Object.is(agg.pendingElapsedMs, 0), `agg badWindow=${badWindow} healed to +0`).toBe(
        true,
      );

      // Re-poison and step partial dt (< windowMs): heals to 0 then accumulates cleanly
      intern.elapsedWindowMs = badWindow;
      expect(agg.flush(16, denseActiveCount).length, `agg badWindow=${badWindow} dt=16`).toBe(0);
      expect(agg.pendingElapsedMs, `agg badWindow=${badWindow} elapsed after dt=16`).toBe(16);

      // Advancing past windowMs flushes damage numbers cleanly instead of stalling forever
      const emitted = agg.flush(windowMs, denseActiveCount);
      expect(emitted.length, `agg badWindow=${badWindow} flushed after window`).toBe(1);
      expect(emitted[0]!.damage).toBe(42);
      expect(Object.is(agg.pendingElapsedMs, 0)).toBe(true);
    }

    // -0 normalizes to +0 cleanly
    const aggNegZero = new DenseDamageAggregator();
    aggNegZero.enqueue({ x: 260, y: 380, damage: 15, isCrit: false, armorMitigated: false });
    (aggNegZero as unknown as DamageAggregatorInternals).elapsedWindowMs = -0;
    expect(aggNegZero.flush(0, denseActiveCount).length).toBe(0);
    expect(Object.is(aggNegZero.pendingElapsedMs, 0)).toBe(true);
  });

  it('8. DenseDamageAggregator.flush and flushNow pre-sanitize poisoned recentCritLoad when activePopupCount > 0', () => {
    for (const badCritLoad of POISONED_ACCUMULATOR_VALUES) {
      // Idle flush(0, 3) heals poisoned recentCritLoad to +0
      const aggIdle = new DenseDamageAggregator();
      const internIdle = aggIdle as unknown as DamageAggregatorInternals;
      internIdle.recentCritLoad = badCritLoad;
      expect(aggIdle.flush(0, 3).length).toBe(0);
      expect(
        Object.is(internIdle.recentCritLoad, 0),
        `recentCritLoad bad=${badCritLoad} idle dt=0 healed to +0`,
      ).toBe(true);

      // Pending crit with activePopupCount=3: heals to 0 before window/emit so emitted crit raises load to 1
      const aggEmit = new DenseDamageAggregator();
      expect(
        aggEmit.enqueue({
          x: 260,
          y: 380,
          damage: 120,
          isCrit: true,
          armorMitigated: false,
        }),
      ).toBe(true);
      const internEmit = aggEmit as unknown as DamageAggregatorInternals;
      internEmit.recentCritLoad = badCritLoad;

      const emitted = aggEmit.flush(16, 3);
      expect(emitted.length, `recentCritLoad bad=${badCritLoad} crit emitted`).toBe(1);
      expect(emitted[0]!.damage).toBe(120);
      expect(internEmit.recentCritLoad, `recentCritLoad bad=${badCritLoad} cleanly updated`).toBe(
        1,
      );

      // flushNow also heals poisoned elapsedWindowMs and recentCritLoad
      const aggNow = new DenseDamageAggregator();
      expect(
        aggNow.enqueue({
          x: 260,
          y: 380,
          damage: 90,
          isCrit: true,
          armorMitigated: false,
          revealDelayMs: 50,
        }),
      ).toBe(true);
      const internNow = aggNow as unknown as DamageAggregatorInternals;
      internNow.elapsedWindowMs = badCritLoad;
      internNow.recentCritLoad = badCritLoad;

      const emittedNow = aggNow.flushNow(3);
      expect(emittedNow.length).toBe(1);
      expect(emittedNow[0]!.revealDelayMs).toBe(50);
      expect(internNow.recentCritLoad).toBe(1);
      expect(Object.is(aggNow.pendingElapsedMs, 0)).toBe(true);
    }
  });

  it('9. KillClusterer.flushReady pre-sanitizes poisoned pendingElapsedMs so kill-cluster FX never stall or prematurely flush', () => {
    for (const badElapsed of POISONED_ACCUMULATOR_VALUES) {
      const clusterer = new KillClusterer();
      clusterer.push(makeKillSample(0));
      clusterer.push(makeKillSample(12));
      expect(clusterer.pendingCount).toBe(2);

      const intern = clusterer as unknown as KillClusterInternals;
      intern.pendingElapsedMs = badElapsed;

      // dt=0 heals poisoned pendingElapsedMs to +0 without flushing prematurely
      expect(clusterer.flushReady(0).length, `cluster bad=${badElapsed} dt=0`).toBe(0);
      expect(Object.is(clusterer.windowElapsedMs, 0), `cluster bad=${badElapsed} healed to +0`).toBe(
        true,
      );
      expect(clusterer.pendingCount).toBe(2);

      // Re-poison and advance partial frame dt=16 (< mergeWindowMs): heals to 0 then accumulates 16ms
      intern.pendingElapsedMs = badElapsed;
      expect(clusterer.flushReady(16).length, `cluster bad=${badElapsed} dt=16`).toBe(0);
      expect(clusterer.windowElapsedMs, `cluster bad=${badElapsed} elapsed after dt=16`).toBe(16);

      // Advancing past mergeWindowMs flushes queued kills cleanly instead of stalling forever
      const clusters = clusterer.flushReady(DEFAULT_MERGE_WINDOW_MS);
      expect(clusters.length, `cluster bad=${badElapsed} flushed`).toBe(1);
      expect(clusters[0]!.count).toBe(2);
      expect(clusterer.pendingCount).toBe(0);
      expect(Object.is(clusterer.windowElapsedMs, 0)).toBe(true);
    }

    // -0 normalizes to +0 cleanly
    const clustererNegZero = new KillClusterer();
    clustererNegZero.push(makeKillSample(0));
    (clustererNegZero as unknown as KillClusterInternals).pendingElapsedMs = -0;
    expect(clustererNegZero.flushReady(0).length).toBe(0);
    expect(Object.is(clustererNegZero.windowElapsedMs, 0)).toBe(true);
  });
});
