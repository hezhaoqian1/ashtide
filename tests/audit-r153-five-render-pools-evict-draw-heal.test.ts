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
  MAX_AURA_COLLAPSE_BURSTS,
  MAX_SHIELD_SHATTER_BURSTS,
  SHIELD_SHATTER_LIFE_MS,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import {
  ACID_SPIT_LIFE_MS,
  ENRAGE_IGNITION_LIFE_MS,
  HordeSpecialFxController,
  MAX_ACID_SPIT_BOLTS,
  MAX_ENRAGE_IGNITIONS,
  MAX_SPLIT_POD_BURSTS,
  MAX_VOLATILE_DETONATIONS,
  SPLIT_POD_LIFE_MS,
  VOLATILE_DETONATE_LIFE_MS,
} from '../src/render/hordeSpecialFx.ts';
import {
  HIT_RECOIL_CRIT_MS,
  HIT_RECOIL_NORMAL_MS,
  HitRecoilController,
  KNOCKBACK_AFTERIMAGE_MAX_LIFE_MS,
  KnockbackAfterimagePool,
  MAX_HIT_RECOIL_ENTRIES,
  MAX_KNOCKBACK_AFTERIMAGES,
  createHitRecoilOffsetScratch,
} from '../src/render/knockbackFeedback.ts';
import { ParticleBudgetPool } from '../src/render/particleBudget.ts';
import type { TurretClipBounds } from '../src/render/turretVisuals.ts';

const CLIP_BOUNDS: TurretClipBounds = {
  minX: 40,
  maxX: 500,
  minY: 60,
  maxY: 840,
};

const POISONED_ELAPSED_BASE: readonly number[] = [
  Number.NaN,
  -12,
  -0.5,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
];

const POISONED_LIFE_VALUES: readonly number[] = [
  Number.NaN,
  0,
  -15,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
];

const FLASH_FULL = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: true,
  flashIntensity: 1,
} as const;

const FLASH_OFF = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: false,
  flashIntensity: 0,
} as const;

interface RecordedPrimitive {
  readonly color: number;
  readonly alpha: number;
}

class RecordingFxGraphics implements AshlingVisualGraphicsLike {
  public readonly primitives: RecordedPrimitive[] = [];
  public fillStyleCalls = 0;
  public strokePathCalls = 0;
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  private curColor = 0;
  private curAlpha = 1;

  public constructor(mode: 'webgl' | 'canvas2d') {
    if (mode === 'webgl') {
      this.fillTriangle = () => {
        this.primitives.push({ color: this.curColor, alpha: this.curAlpha });
        return this;
      };
    }
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(): this {
    this.primitives.push({ color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  public beginPath(): this {
    return this;
  }

  public moveTo(): this {
    return this;
  }

  public lineTo(): this {
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.primitives.push({ color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

interface MutableParticleSlot {
  active: boolean;
  id: number;
  priority: number;
  x: number;
  y: number;
  ageMs: number;
  lifetimeMs: number;
}

interface ParticlePoolInternals {
  readonly slots: MutableParticleSlot[];
  activeCount: number;
}

interface MutableAshlingShatterSlot {
  active: boolean;
  bright: boolean;
  x: number;
  y: number;
  elapsedMs: number;
}

interface MutableAshlingAuraSlot {
  active: boolean;
  bright: boolean;
  x: number;
  y: number;
  elapsedMs: number;
}

interface AshlingShatterInternals {
  readonly slots: MutableAshlingShatterSlot[];
  brightCooldownMs: number;
}

interface AshlingAuraInternals {
  readonly slots: MutableAshlingAuraSlot[];
  brightCooldownMs: number;
}

interface MutableArmorDeflectSlot {
  active: boolean;
  bright: boolean;
  x: number;
  y: number;
  elapsedMs: number;
  lifeMs: number;
}

interface ArmorDeflectInternals {
  readonly slots: MutableArmorDeflectSlot[];
  brightCooldownMs: number;
}

interface MutableKnockbackSlot {
  active: boolean;
  bright: boolean;
  isBoss: boolean;
  fromX: number;
  elapsedMs: number;
  lifeMs: number;
}

interface KnockbackInternals {
  readonly slots: MutableKnockbackSlot[];
  brightCooldownMs: number;
}

interface MutableHordeMeta {
  active: boolean;
  elapsedMs: number;
  bright: boolean;
  spawnSeq: number;
  impactBrightEvaluated?: boolean;
  impactBright?: boolean;
}

interface HordeSlotCoord {
  x?: number;
  sourceX?: number;
  alpha?: number;
  trailAlpha?: number;
  coreAlpha?: number;
  muzzleAlpha?: number;
  impactAlpha?: number;
  heatAlpha?: number;
  bright?: boolean;
  impactBright?: boolean;
}

interface HordeFxInternals {
  readonly spitMeta: MutableHordeMeta[];
  readonly spitSlots: HordeSlotCoord[];
  readonly splitMeta: MutableHordeMeta[];
  readonly splitSlots: HordeSlotCoord[];
  readonly volatileMeta: MutableHordeMeta[];
  readonly volatileSlots: HordeSlotCoord[];
  readonly enrageMeta: MutableHordeMeta[];
  readonly enrageSlots: HordeSlotCoord[];
  lastTriggeredSplitBurst: HordeSlotCoord | null;
  globalBrightCooldownMs: number;
  externalBrightCooldownMs: number;
  spitBrightCdMs: number;
  splitBrightCdMs: number;
  volatileBrightCdMs: number;
  enrageBrightCdMs: number;
}

interface HitRecoilInternals {
  readonly ids: Int32Array;
  readonly peakPxs: Float64Array;
  readonly peakSquashes: Float64Array;
  readonly elapsedMss: Float64Array;
  readonly durationMss: Float64Array;
  readonly count: number;
}

function makeDeflectInput(x: number, isCrit = false) {
  return {
    x,
    y: 380,
    impactAngle: -Math.PI * 0.5,
    hardness: 0.75,
    armorMitigatedRatio: 0.5,
    isCrit,
  };
}

function makeKnockbackInput(fromX: number, isBoss = false) {
  return {
    fromX,
    fromY: 460,
    toX: fromX,
    toY: 410,
    radius: 16,
    isBoss,
  };
}

describe('R153-2 [P1]: Five render FX pools guard eviction, resize, and direct draw/read against poisoned slots', () => {
  describe('1. ParticleBudgetPool', () => {
    it('1A. acquireSlot reclaims non-finite-priority & poisoned/expired slots immediately instead of returning null blackout or evicting healthy particles', () => {
      // Permanent null blackout reproduction when all active slots have priority = NaN / ±Infinity
      for (const badPriority of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const pool = new ParticleBudgetPool({ maxParticles: 4, muzzleSparksCount: 0 });
        for (let i = 0; i < 4; i += 1) {
          pool.emitOverPenTrail(100 + i * 10, 300, 120 + i * 10, 260, 1);
        }
        const intern = pool as unknown as ParticlePoolInternals;
        for (let i = 0; i < 4; i += 1) {
          intern.slots[i]!.priority = badPriority;
        }

        pool.emitMuzzleFlash(250, 350, 0, false);
        const reclaimed = intern.slots[0]!;
        expect(reclaimed.active, `badPriority=${badPriority} reclaimed slot 0`).toBe(true);
        expect(reclaimed.x, `badPriority=${badPriority} wrote new particle`).toBe(250);
        expect(reclaimed.priority, `badPriority=${badPriority} restored finite priority`).toBe(1);
        expect(pool.stats().evictedCount, `badPriority=${badPriority} no live eviction`).toBe(0);
        expect(pool.stats().activeCount, `badPriority=${badPriority} activeCount stays 4`).toBe(4);
      }

      // Poisoned high-priority slot must be reclaimed before evicting lower-priority healthy slots
      const poisonMutators: ReadonlyArray<{
        readonly label: string;
        readonly poison: (slot: MutableParticleSlot) => void;
      }> = [
        { label: 'ageMs=NaN', poison: (s) => { s.ageMs = Number.NaN; } },
        { label: 'ageMs=-5', poison: (s) => { s.ageMs = -5; } },
        { label: 'ageMs=Infinity', poison: (s) => { s.ageMs = Number.POSITIVE_INFINITY; } },
        { label: 'ageMs=lifetimeMs', poison: (s) => { s.ageMs = s.lifetimeMs; } },
        { label: 'lifetimeMs=0', poison: (s) => { s.lifetimeMs = 0; } },
        { label: 'lifetimeMs=NaN', poison: (s) => { s.lifetimeMs = Number.NaN; } },
        { label: 'lifetimeMs=Infinity', poison: (s) => { s.lifetimeMs = Number.POSITIVE_INFINITY; } },
        { label: 'priority=NaN', poison: (s) => { s.priority = Number.NaN; } },
      ];

      for (const mut of poisonMutators) {
        const pool = new ParticleBudgetPool({
          maxParticles: 4,
          muzzleSparksCount: 0,
          killShardsCount: 0,
        });
        pool.emitKillBurst(200, 300, 16, 0); // slot 0: priority 4
        pool.emitMuzzleFlash(110, 300, 0, false); // slot 1: priority 1
        pool.emitMuzzleFlash(120, 300, 0, false); // slot 2: priority 1
        pool.emitMuzzleFlash(130, 300, 0, false); // slot 3: priority 1
        const intern = pool as unknown as ParticlePoolInternals;
        mut.poison(intern.slots[0]!);

        pool.emitMuzzleFlash(333, 300, 0, false);

        expect(intern.slots[0]!.x, `${mut.label} reclaimed slot 0`).toBe(333);
        expect(intern.slots[1]!.x, `${mut.label} preserved healthy slot 1`).toBe(110);
        expect(intern.slots[2]!.x, `${mut.label} preserved healthy slot 2`).toBe(120);
        expect(intern.slots[3]!.x, `${mut.label} preserved healthy slot 3`).toBe(130);
        expect(pool.stats().evictedCount, `${mut.label} evictedCount=0`).toBe(0);
        expect(pool.stats().activeCount, `${mut.label} activeCount=4`).toBe(4);
      }
    });

    it('1B. setConfig filters poisoned/expired and non-finite-priority slots before sorting and shrinking/growing capacity', () => {
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly poison: (slot: MutableParticleSlot) => void;
      }> = [
        { label: 'ageMs=NaN', poison: (s) => { s.ageMs = Number.NaN; } },
        { label: 'ageMs=-1', poison: (s) => { s.ageMs = -1; } },
        { label: 'ageMs>=lifetimeMs', poison: (s) => { s.ageMs = s.lifetimeMs; } },
        { label: 'lifetimeMs=0', poison: (s) => { s.lifetimeMs = 0; } },
        { label: 'lifetimeMs=NaN', poison: (s) => { s.lifetimeMs = Number.NaN; } },
        { label: 'priority=NaN', poison: (s) => { s.priority = Number.NaN; } },
      ];

      for (const c of cases) {
        const pool = new ParticleBudgetPool({
          maxParticles: 4,
          muzzleSparksCount: 0,
          killShardsCount: 0,
        });
        pool.emitKillBurst(200, 300, 16, 0); // slot 0: priority 4
        pool.emitMuzzleFlash(111, 300, 0, false); // slot 1: priority 1
        pool.emitOverPenTrail(222, 300, 240, 260, 1); // slot 2: priority 3
        const intern = pool as unknown as ParticlePoolInternals;
        c.poison(intern.slots[0]!);

        // Shrink to 2: poisoned priority-4 slot must be dropped so BOTH healthy slots survive
        pool.setConfig({ maxParticles: 2 });

        expect(pool.stats().activeCount, `${c.label} shrink activeCount=2`).toBe(2);
        expect(pool.stats().evictedCount, `${c.label} shrink evictedCount=0`).toBe(0);
        const activeXs = pool.getActive().map((item) => item.x).sort((a, b) => a - b);
        expect(activeXs, `${c.label} kept both healthy slots`).toEqual([111, 222]);
        expect(pool.getActiveView().length, `${c.label} view length=2`).toBe(2);
      }
    });

    it('1C. getActive and getActiveView skip poisoned/expired slots directly without update() even when cachedSnapshot is warm', () => {
      for (const badAge of [...POISONED_ELAPSED_BASE, 1000]) {
        const pool = new ParticleBudgetPool({ maxParticles: 4, muzzleSparksCount: 0 });
        pool.emitMuzzleFlash(101, 300, 0, false);
        pool.emitMuzzleFlash(202, 300, 0, false);

        // Warm cachedSnapshot (snapshotDirty = false) and verify exact cached reference identity
        const warm1 = pool.getActive();
        const warm2 = pool.getActive();
        expect(warm1.length, `warm badAge=${badAge}`).toBe(2);
        expect(warm2, `healthy cached reference identity badAge=${badAge}`).toBe(warm1);

        const intern = pool as unknown as ParticlePoolInternals;
        intern.slots[0]!.ageMs = badAge;

        const snap = pool.getActive();
        expect(snap.length, `warm->poison snap badAge=${badAge}`).toBe(1);
        expect(snap[0]!.x, `warm->poison snap badAge=${badAge} healthy x`).toBe(202);

        const view = pool.getActiveView();
        expect(view.length, `view badAge=${badAge}`).toBe(1);
        expect(view[0]!.x, `view badAge=${badAge} healthy x`).toBe(202);

        // Once healed by update(0), subsequent healthy getActive() reads regain cached reference identity
        pool.update(0);
        const healed1 = pool.getActive();
        const healed2 = pool.getActive();
        expect(healed1.length, `healed badAge=${badAge}`).toBe(1);
        expect(healed2, `healed cached reference identity badAge=${badAge}`).toBe(healed1);
      }

      for (const badLife of POISONED_LIFE_VALUES) {
        const pool = new ParticleBudgetPool({ maxParticles: 4, muzzleSparksCount: 0 });
        pool.emitMuzzleFlash(101, 300, 0, false);
        pool.emitMuzzleFlash(202, 300, 0, false);

        const warm1 = pool.getActive();
        const warm2 = pool.getActive();
        expect(warm1.length, `warm badLife=${badLife}`).toBe(2);
        expect(warm2, `healthy cached reference identity badLife=${badLife}`).toBe(warm1);

        const intern = pool as unknown as ParticlePoolInternals;
        intern.slots[0]!.lifetimeMs = badLife;

        const snap = pool.getActive();
        expect(snap.length, `warm->poison snap badLife=${badLife}`).toBe(1);
        expect(snap[0]!.x, `warm->poison snap badLife=${badLife} healthy x`).toBe(202);
        expect(pool.getActiveView().length, `view badLife=${badLife}`).toBe(1);
      }
    });

    it('1D. update heals corrupted negative/non-finite activeCount while normalizing -0 to +0', () => {
      for (const badCount of [-3, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const pool = new ParticleBudgetPool({ maxParticles: 4, muzzleSparksCount: 0 });
        pool.emitMuzzleFlash(101, 300, 0, false);
        const intern = pool as unknown as ParticlePoolInternals;
        intern.activeCount = badCount;

        pool.update(0);
        expect(pool.stats().activeCount, `badCount=${badCount} healed to 1`).toBe(1);
      }

      const emptyPool = new ParticleBudgetPool({ maxParticles: 4, muzzleSparksCount: 0 });
      (emptyPool as unknown as ParticlePoolInternals).activeCount = -0;
      emptyPool.update(0);
      expect(Object.is(emptyPool.stats().activeCount, 0)).toBe(true);

      // Poisoned active slot must be deactivated (active=false, ageMs=0) by update(0)
      const poisonPool = new ParticleBudgetPool({ maxParticles: 4, muzzleSparksCount: 0 });
      poisonPool.emitMuzzleFlash(101, 300, 0, false);
      const pSlot = (poisonPool as unknown as ParticlePoolInternals).slots[0]!;
      pSlot.ageMs = Number.NaN;
      poisonPool.update(0);
      expect(pSlot.active).toBe(false);
      expect(pSlot.ageMs).toBe(0);
      expect(poisonPool.stats().activeCount).toBe(0);
    });
  });

  describe('2. AshlingShieldShatterPool', () => {
    it('2A. draw emits 0 peak-flash primitives for poisoned/expired slots and excludes poisoned throttled slots from activeThrottledCount', () => {
      const badList = [...POISONED_ELAPSED_BASE, SHIELD_SHATTER_LIFE_MS, SHIELD_SHATTER_LIFE_MS + 40];
      for (const mode of ['webgl', 'canvas2d'] as const) {
        for (const badElapsed of badList) {
          const pool = new AshlingShieldShatterPool();
          pool.triggerShieldShatter(250, 350, 22, 'aegis');
          const intern = pool as unknown as AshlingShatterInternals;
          intern.slots[0]!.elapsedMs = badElapsed;

          expect(pool.getBrightActiveCount(), `${mode} bad=${badElapsed} brightCount=0`).toBe(0);

          const g = new RecordingFxGraphics(mode);
          pool.draw(g, true, 1, CLIP_BOUNDS, 'both');
          expect(g.fillStyleCalls, `${mode} bad=${badElapsed} fillStyleCalls=0`).toBe(0);
          expect(g.primitives.length, `${mode} bad=${badElapsed} primitives=0`).toBe(0);
          expect(g.strokePathCalls).toBe(0);
        }
      }

      // Throttled alpha dilution check: 1 poisoned bright + 1 healthy throttled + 1 poisoned throttled
      // must draw identically to 1 healthy throttled alone (poisoned throttled must not dilute alpha by 1/2).
      const control = new AshlingShieldShatterPool();
      control.triggerShieldShatter(250, 350, 22, 'aegis'); // bright
      control.triggerShieldShatter(260, 360, 22, 'warder'); // throttled
      control.update(16);
      const controlIntern = control as unknown as AshlingShatterInternals;
      controlIntern.slots[0]!.active = false;
      const gCtrl = new RecordingFxGraphics('webgl');
      control.draw(gCtrl, true, 1, CLIP_BOUNDS, 'both');
      expect(gCtrl.primitives.length).toBeGreaterThan(0);

      for (const badElapsed of [Number.NaN, -10, SHIELD_SHATTER_LIFE_MS]) {
        const poisoned = new AshlingShieldShatterPool();
        poisoned.triggerShieldShatter(250, 350, 22, 'aegis'); // slot 0: bright
        poisoned.triggerShieldShatter(260, 360, 22, 'warder'); // slot 1: healthy throttled
        poisoned.triggerShieldShatter(270, 370, 22, 'warder'); // slot 2: poisoned throttled
        poisoned.update(16);
        const intern = poisoned as unknown as AshlingShatterInternals;
        intern.slots[0]!.elapsedMs = badElapsed;
        intern.slots[2]!.elapsedMs = badElapsed;

        const gTest = new RecordingFxGraphics('webgl');
        poisoned.draw(gTest, true, 1, CLIP_BOUNDS, 'both');
        expect(gTest.primitives, `shatter throttled parity bad=${badElapsed}`).toEqual(
          gCtrl.primitives,
        );
      }
    });

    it('2B. triggerShieldShatter immediately reclaims poisoned/expired bright or dim slot before evicting healthy slots', () => {
      const badList = [...POISONED_ELAPSED_BASE, SHIELD_SHATTER_LIFE_MS];
      for (const poisonIdx of [0, 4]) {
        for (const badElapsed of badList) {
          const pool = new AshlingShieldShatterPool();
          for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
            pool.triggerShieldShatter(100 + i * 20, 350, 22, 'aegis');
          }
          pool.update(16);
          const intern = pool as unknown as AshlingShatterInternals;
          intern.slots[poisonIdx]!.elapsedMs = badElapsed;

          pool.triggerShieldShatter(444, 350, 22, 'brood');

          expect(
            intern.slots[poisonIdx]!.x,
            `shatter idx=${poisonIdx} bad=${badElapsed} reclaimed`,
          ).toBe(444);
          expect(intern.slots[poisonIdx]!.elapsedMs).toBe(0);
          expect(pool.getActiveCount()).toBe(MAX_SHIELD_SHATTER_BURSTS);
          for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
            if (i !== poisonIdx) {
              expect(
                intern.slots[i]!.x,
                `shatter idx=${poisonIdx} bad=${badElapsed} kept healthy slot ${i}`,
              ).toBe(100 + i * 20);
            }
          }
        }
      }
    });
  });

  describe('3. AshlingAuraCollapsePool', () => {
    it('3A. draw emits 0 peak-flash primitives for poisoned/expired slots and excludes poisoned throttled slots from activeThrottledCount', () => {
      const badList = [...POISONED_ELAPSED_BASE, AURA_COLLAPSE_LIFE_MS, AURA_COLLAPSE_LIFE_MS + 40];
      for (const mode of ['webgl', 'canvas2d'] as const) {
        for (const badElapsed of badList) {
          const pool = new AshlingAuraCollapsePool();
          pool.triggerAuraCollapse(250, 350, 68);
          const intern = pool as unknown as AshlingAuraInternals;
          intern.slots[0]!.elapsedMs = badElapsed;

          expect(pool.getBrightActiveCount(), `${mode} aura bad=${badElapsed} brightCount=0`).toBe(
            0,
          );

          const g = new RecordingFxGraphics(mode);
          pool.draw(g, true, 1, CLIP_BOUNDS, 'both');
          expect(g.fillStyleCalls, `${mode} aura bad=${badElapsed} fillStyleCalls=0`).toBe(0);
          expect(g.primitives.length, `${mode} aura bad=${badElapsed} primitives=0`).toBe(0);
          expect(g.strokePathCalls).toBe(0);
        }
      }

      // Throttled alpha dilution check
      const control = new AshlingAuraCollapsePool();
      control.triggerAuraCollapse(250, 350, 68); // bright
      control.triggerAuraCollapse(260, 360, 68); // throttled
      control.update(16);
      const controlIntern = control as unknown as AshlingAuraInternals;
      controlIntern.slots[0]!.active = false;
      const gCtrl = new RecordingFxGraphics('webgl');
      control.draw(gCtrl, true, 1, CLIP_BOUNDS, 'both');
      expect(gCtrl.primitives.length).toBeGreaterThan(0);

      for (const badElapsed of [Number.NaN, -10, AURA_COLLAPSE_LIFE_MS]) {
        const poisoned = new AshlingAuraCollapsePool();
        poisoned.triggerAuraCollapse(250, 350, 68); // slot 0: bright
        poisoned.triggerAuraCollapse(260, 360, 68); // slot 1: healthy throttled
        poisoned.triggerAuraCollapse(270, 370, 68); // slot 2: poisoned throttled
        poisoned.update(16);
        const intern = poisoned as unknown as AshlingAuraInternals;
        intern.slots[0]!.elapsedMs = badElapsed;
        intern.slots[2]!.elapsedMs = badElapsed;

        const gTest = new RecordingFxGraphics('webgl');
        poisoned.draw(gTest, true, 1, CLIP_BOUNDS, 'both');
        expect(gTest.primitives, `aura throttled parity bad=${badElapsed}`).toEqual(
          gCtrl.primitives,
        );
      }
    });

    it('3B. triggerAuraCollapse immediately reclaims poisoned/expired bright or dim slot before evicting healthy slots', () => {
      const badList = [...POISONED_ELAPSED_BASE, AURA_COLLAPSE_LIFE_MS];
      for (const poisonIdx of [0, 3]) {
        for (const badElapsed of badList) {
          const pool = new AshlingAuraCollapsePool();
          for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
            pool.triggerAuraCollapse(120 + i * 25, 350, 64);
          }
          pool.update(16);
          const intern = pool as unknown as AshlingAuraInternals;
          intern.slots[poisonIdx]!.elapsedMs = badElapsed;

          pool.triggerAuraCollapse(455, 350, 64);

          expect(
            intern.slots[poisonIdx]!.x,
            `aura idx=${poisonIdx} bad=${badElapsed} reclaimed`,
          ).toBe(455);
          expect(intern.slots[poisonIdx]!.elapsedMs).toBe(0);
          expect(pool.getActiveCount()).toBe(MAX_AURA_COLLAPSE_BURSTS);
          for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
            if (i !== poisonIdx) {
              expect(
                intern.slots[i]!.x,
                `aura idx=${poisonIdx} bad=${badElapsed} kept healthy slot ${i}`,
              ).toBe(120 + i * 25);
            }
          }
        }
      }
    });
  });

  describe('4. ArmorDeflectFxPool', () => {
    it('4A. render emits 0 peak-flash primitives for poisoned elapsedMs/lifeMs and excludes poisoned throttled slots from throttledCount', () => {
      const badElapsedList = [...POISONED_ELAPSED_BASE, ARMOR_DEFLECT_MAX_LIFE_MS + 10];
      for (const mode of ['webgl', 'canvas2d'] as const) {
        for (const badElapsed of badElapsedList) {
          const pool = new ArmorDeflectFxPool();
          expect(pool.trigger(makeDeflectInput(250, true))).toBe(true);
          const intern = pool as unknown as ArmorDeflectInternals;
          intern.slots[0]!.elapsedMs = badElapsed;

          const g = new RecordingFxGraphics(mode);
          pool.render(g, CLIP_BOUNDS, FLASH_FULL);
          expect(g.fillStyleCalls, `${mode} armor badElapsed=${badElapsed} fillStyle=0`).toBe(0);
          expect(g.primitives.length, `${mode} armor badElapsed=${badElapsed} prims=0`).toBe(0);
          expect(pool.getActiveSnapshots().length).toBe(0);
        }

        for (const badLife of POISONED_LIFE_VALUES) {
          const pool = new ArmorDeflectFxPool();
          expect(pool.trigger(makeDeflectInput(250, true))).toBe(true);
          const intern = pool as unknown as ArmorDeflectInternals;
          intern.slots[0]!.lifeMs = badLife;

          const g = new RecordingFxGraphics(mode);
          pool.render(g, CLIP_BOUNDS, FLASH_FULL);
          expect(g.fillStyleCalls, `${mode} armor badLife=${badLife} fillStyle=0`).toBe(0);
          expect(g.primitives.length, `${mode} armor badLife=${badLife} prims=0`).toBe(0);
          expect(pool.getActiveSnapshots().length).toBe(0);
        }
      }

      // Throttled alpha dilution check
      const control = new ArmorDeflectFxPool();
      control.trigger(makeDeflectInput(250, true)); // bright
      control.trigger(makeDeflectInput(260, false)); // throttled
      control.update(16);
      (control as unknown as ArmorDeflectInternals).slots[0]!.active = false;
      const gCtrl = new RecordingFxGraphics('webgl');
      control.render(gCtrl, CLIP_BOUNDS, FLASH_FULL);
      expect(gCtrl.primitives.length).toBeGreaterThan(0);

      const poisonScenarios: ReadonlyArray<{
        readonly label: string;
        readonly apply: (s: MutableArmorDeflectSlot) => void;
      }> = [
        { label: 'elapsed=NaN', apply: (s) => { s.elapsedMs = Number.NaN; } },
        { label: 'elapsed=-5', apply: (s) => { s.elapsedMs = -5; } },
        { label: 'life=Infinity', apply: (s) => { s.lifeMs = Number.POSITIVE_INFINITY; } },
      ];
      for (const sc of poisonScenarios) {
        const poisoned = new ArmorDeflectFxPool();
        poisoned.trigger(makeDeflectInput(250, true)); // slot 0: bright
        poisoned.trigger(makeDeflectInput(260, false)); // slot 1: healthy throttled
        poisoned.trigger(makeDeflectInput(270, false)); // slot 2: poisoned throttled
        poisoned.update(16);
        const intern = poisoned as unknown as ArmorDeflectInternals;
        sc.apply(intern.slots[0]!);
        sc.apply(intern.slots[2]!);

        const gTest = new RecordingFxGraphics('webgl');
        poisoned.render(gTest, CLIP_BOUNDS, FLASH_FULL);
        expect(gTest.primitives, `armor throttled parity ${sc.label}`).toEqual(gCtrl.primitives);
      }
    });

    it('4B. trigger immediately reclaims poisoned/expired slot before oldest-slot eviction', () => {
      const poisonScenarios: ReadonlyArray<{
        readonly label: string;
        readonly apply: (s: MutableArmorDeflectSlot) => void;
      }> = [
        { label: 'elapsed=NaN', apply: (s) => { s.elapsedMs = Number.NaN; } },
        { label: 'elapsed=-5', apply: (s) => { s.elapsedMs = -5; } },
        { label: 'elapsed=Infinity', apply: (s) => { s.elapsedMs = Number.POSITIVE_INFINITY; } },
        { label: 'elapsed=lifeMs', apply: (s) => { s.elapsedMs = s.lifeMs; } },
        { label: 'life=NaN', apply: (s) => { s.lifeMs = Number.NaN; } },
        { label: 'life=0', apply: (s) => { s.lifeMs = 0; } },
        { label: 'life=Infinity', apply: (s) => { s.lifeMs = Number.POSITIVE_INFINITY; } },
      ];

      for (const sc of poisonScenarios) {
        const pool = new ArmorDeflectFxPool();
        for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
          expect(pool.trigger(makeDeflectInput(100 + i * 10))).toBe(true);
        }
        pool.update(16);
        const intern = pool as unknown as ArmorDeflectInternals;
        const poisonIdx = 10;
        sc.apply(intern.slots[poisonIdx]!);

        expect(pool.trigger(makeDeflectInput(477))).toBe(true);
        expect(intern.slots[poisonIdx]!.x, `armor ${sc.label} reclaimed idx 10`).toBe(477);
        expect(intern.slots[poisonIdx]!.elapsedMs).toBe(0);
        expect(pool.getActiveCount()).toBe(MAX_ARMOR_DEFLECT_CUES);
        expect(intern.slots[0]!.x, `armor ${sc.label} preserved oldest healthy slot 0`).toBe(100);
      }

      // Partial pool: single poisoned active slot is reclaimed without leaking activeCount
      const partial = new ArmorDeflectFxPool();
      partial.trigger(makeDeflectInput(200));
      (partial as unknown as ArmorDeflectInternals).slots[0]!.elapsedMs = Number.NaN;
      partial.trigger(makeDeflectInput(310));
      expect((partial as unknown as ArmorDeflectInternals).slots[0]!.x).toBe(310);
      expect(partial.getActiveCount()).toBe(1);
    });
  });

  describe('5. KnockbackAfterimagePool', () => {
    it('5A. render emits 0 peak-flash primitives for poisoned elapsedMs/lifeMs and excludes poisoned throttled slots from throttledCount', () => {
      const badElapsedList = [...POISONED_ELAPSED_BASE, KNOCKBACK_AFTERIMAGE_MAX_LIFE_MS + 10];
      for (const mode of ['webgl', 'canvas2d'] as const) {
        for (const badElapsed of badElapsedList) {
          const pool = new KnockbackAfterimagePool();
          expect(pool.recordKnockback(makeKnockbackInput(250))).toBe(true);
          const intern = pool as unknown as KnockbackInternals;
          intern.slots[0]!.elapsedMs = badElapsed;

          const g = new RecordingFxGraphics(mode);
          pool.render(g, CLIP_BOUNDS, FLASH_FULL);
          expect(g.fillStyleCalls, `${mode} kb badElapsed=${badElapsed} fillStyle=0`).toBe(0);
          expect(g.primitives.length, `${mode} kb badElapsed=${badElapsed} prims=0`).toBe(0);
          expect(pool.getActiveSnapshots().length).toBe(0);
        }

        for (const badLife of POISONED_LIFE_VALUES) {
          const pool = new KnockbackAfterimagePool();
          expect(pool.recordKnockback(makeKnockbackInput(250))).toBe(true);
          const intern = pool as unknown as KnockbackInternals;
          intern.slots[0]!.lifeMs = badLife;

          const g = new RecordingFxGraphics(mode);
          pool.render(g, CLIP_BOUNDS, FLASH_FULL);
          expect(g.fillStyleCalls, `${mode} kb badLife=${badLife} fillStyle=0`).toBe(0);
          expect(g.primitives.length, `${mode} kb badLife=${badLife} prims=0`).toBe(0);
          expect(pool.getActiveSnapshots().length).toBe(0);
        }
      }

      // Throttled alpha dilution check
      const control = new KnockbackAfterimagePool();
      control.recordKnockback(makeKnockbackInput(250)); // bright
      control.recordKnockback(makeKnockbackInput(270)); // throttled
      control.update(16);
      (control as unknown as KnockbackInternals).slots[0]!.active = false;
      const gCtrl = new RecordingFxGraphics('webgl');
      control.render(gCtrl, CLIP_BOUNDS, FLASH_FULL);
      expect(gCtrl.primitives.length).toBeGreaterThan(0);

      const poisonScenarios: ReadonlyArray<{
        readonly label: string;
        readonly apply: (s: MutableKnockbackSlot) => void;
      }> = [
        { label: 'elapsed=NaN', apply: (s) => { s.elapsedMs = Number.NaN; } },
        { label: 'elapsed=-5', apply: (s) => { s.elapsedMs = -5; } },
        { label: 'life=Infinity', apply: (s) => { s.lifeMs = Number.POSITIVE_INFINITY; } },
      ];
      for (const sc of poisonScenarios) {
        const poisoned = new KnockbackAfterimagePool();
        poisoned.recordKnockback(makeKnockbackInput(250)); // slot 0: bright
        poisoned.recordKnockback(makeKnockbackInput(270)); // slot 1: healthy throttled
        poisoned.recordKnockback(makeKnockbackInput(290)); // slot 2: poisoned throttled
        poisoned.update(16);
        const intern = poisoned as unknown as KnockbackInternals;
        sc.apply(intern.slots[0]!);
        sc.apply(intern.slots[2]!);

        const gTest = new RecordingFxGraphics('webgl');
        poisoned.render(gTest, CLIP_BOUNDS, FLASH_FULL);
        expect(gTest.primitives, `kb throttled parity ${sc.label}`).toEqual(gCtrl.primitives);
      }
    });

    it('5B. recordKnockback immediately reclaims poisoned/expired slot (even isBoss=true) before progress eviction', () => {
      const poisonScenarios: ReadonlyArray<{
        readonly label: string;
        readonly apply: (s: MutableKnockbackSlot) => void;
      }> = [
        { label: 'elapsed=NaN', apply: (s) => { s.elapsedMs = Number.NaN; } },
        { label: 'elapsed=-5', apply: (s) => { s.elapsedMs = -5; } },
        { label: 'elapsed=Infinity', apply: (s) => { s.elapsedMs = Number.POSITIVE_INFINITY; } },
        { label: 'elapsed=lifeMs', apply: (s) => { s.elapsedMs = s.lifeMs; } },
        { label: 'life=NaN', apply: (s) => { s.lifeMs = Number.NaN; } },
        { label: 'life=0', apply: (s) => { s.lifeMs = 0; } },
        { label: 'life=Infinity', apply: (s) => { s.lifeMs = Number.POSITIVE_INFINITY; } },
      ];

      for (const sc of poisonScenarios) {
        const pool = new KnockbackAfterimagePool();
        for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
          expect(pool.recordKnockback(makeKnockbackInput(100 + i * 5, i === 15))).toBe(true);
        }
        pool.update(16);
        const intern = pool as unknown as KnockbackInternals;
        const poisonIdx = 15;
        sc.apply(intern.slots[poisonIdx]!);

        expect(pool.recordKnockback(makeKnockbackInput(488))).toBe(true);
        expect(intern.slots[poisonIdx]!.fromX, `kb ${sc.label} reclaimed boss idx 15`).toBe(488);
        expect(intern.slots[poisonIdx]!.elapsedMs).toBe(0);
        expect(pool.activeCount).toBe(MAX_KNOCKBACK_AFTERIMAGES);
        expect(intern.slots[0]!.fromX, `kb ${sc.label} preserved healthy slot 0`).toBe(100);
      }

      // Partial pool: single poisoned active slot is reclaimed without leaking activeCount
      const partial = new KnockbackAfterimagePool();
      partial.recordKnockback(makeKnockbackInput(200));
      (partial as unknown as KnockbackInternals).slots[0]!.elapsedMs = Number.NaN;
      partial.recordKnockback(makeKnockbackInput(320));
      expect((partial as unknown as KnockbackInternals).slots[0]!.fromX).toBe(320);
      expect(partial.activeCount).toBe(1);
    });
  });

  describe('6. HordeSpecialFxController', () => {
    it('6A. acquireOldestPoolIndex immediately reclaims poisoned/expired bright or dim slot across all 4 pools before dim-vs-bright eviction', () => {
      const pools = [
        {
          name: 'spit',
          capacity: MAX_ACID_SPIT_BOLTS,
          lifeMs: ACID_SPIT_LIFE_MS,
          trigger: (fx: HordeSpecialFxController, x: number) =>
            fx.triggerSpitterAttack(x, 220, x, 620, FLASH_FULL),
          getMeta: (fx: HordeSpecialFxController) => (fx as unknown as HordeFxInternals).spitMeta,
          getCoord: (fx: HordeSpecialFxController, i: number) =>
            (fx as unknown as HordeFxInternals).spitSlots[i]!.sourceX!,
          getViewLen: (fx: HordeSpecialFxController) => fx.getActiveSpitsView().length,
        },
        {
          name: 'split',
          capacity: MAX_SPLIT_POD_BURSTS,
          lifeMs: SPLIT_POD_LIFE_MS,
          trigger: (fx: HordeSpecialFxController, x: number) =>
            fx.triggerSplitterRupture(x, 340, 18, FLASH_FULL, 3),
          getMeta: (fx: HordeSpecialFxController) => (fx as unknown as HordeFxInternals).splitMeta,
          getCoord: (fx: HordeSpecialFxController, i: number) =>
            (fx as unknown as HordeFxInternals).splitSlots[i]!.x!,
          getViewLen: (fx: HordeSpecialFxController) => fx.getActiveSplitsView().length,
        },
        {
          name: 'volatile',
          capacity: MAX_VOLATILE_DETONATIONS,
          lifeMs: VOLATILE_DETONATE_LIFE_MS,
          trigger: (fx: HordeSpecialFxController, x: number) =>
            fx.triggerVolatileDetonation(x, 360, 20, FLASH_FULL, 8),
          getMeta: (fx: HordeSpecialFxController) =>
            (fx as unknown as HordeFxInternals).volatileMeta,
          getCoord: (fx: HordeSpecialFxController, i: number) =>
            (fx as unknown as HordeFxInternals).volatileSlots[i]!.x!,
          getViewLen: (fx: HordeSpecialFxController) =>
            fx.getActiveVolatileDetonationsView().length,
        },
        {
          name: 'enrage',
          capacity: MAX_ENRAGE_IGNITIONS,
          lifeMs: ENRAGE_IGNITION_LIFE_MS,
          trigger: (fx: HordeSpecialFxController, x: number) =>
            fx.triggerEnrageIgnition(x, 380, 18, FLASH_FULL),
          getMeta: (fx: HordeSpecialFxController) => (fx as unknown as HordeFxInternals).enrageMeta,
          getCoord: (fx: HordeSpecialFxController, i: number) =>
            (fx as unknown as HordeFxInternals).enrageSlots[i]!.x!,
          getViewLen: (fx: HordeSpecialFxController) => fx.getActiveEnrageIgnitionsView().length,
        },
      ] as const;

      for (const pool of pools) {
        const badList = [...POISONED_ELAPSED_BASE, pool.lifeMs, pool.lifeMs + 30];

        // Case 1: Poisoned BRIGHT slot 0 vs healthy DIM slots 1..cap-1 with incoming DIM trigger
        for (const badElapsed of badList) {
          const fx = new HordeSpecialFxController();
          for (let i = 0; i < pool.capacity; i += 1) {
            pool.trigger(fx, 100 + i * 10);
          }
          fx.update(16, FLASH_FULL);
          const metas = pool.getMeta(fx);
          expect(metas[0]!.bright, `${pool.name} slot 0 bright`).toBe(true);
          metas[0]!.elapsedMs = badElapsed;

          pool.trigger(fx, 491);

          expect(
            pool.getCoord(fx, 0),
            `${pool.name} bad=${badElapsed} reclaimed poisoned bright slot 0`,
          ).toBe(491);
          expect(metas[0]!.elapsedMs).toBe(0);
          expect(pool.getViewLen(fx)).toBe(pool.capacity);
          for (let i = 1; i < pool.capacity; i += 1) {
            expect(
              pool.getCoord(fx, i),
              `${pool.name} bad=${badElapsed} kept healthy dim slot ${i}`,
            ).toBe(100 + i * 10);
          }
        }

        // Case 2: Poisoned DIM slot mid vs healthy bright slot 0 & healthy dim slots with incoming DIM trigger
        const midIdx = Math.floor(pool.capacity / 2);
        for (const badElapsed of [Number.NaN, -10, pool.lifeMs]) {
          const fx = new HordeSpecialFxController();
          for (let i = 0; i < pool.capacity; i += 1) {
            pool.trigger(fx, 100 + i * 10);
          }
          fx.update(16, FLASH_FULL);
          const metas = pool.getMeta(fx);
          metas[midIdx]!.elapsedMs = badElapsed;

          pool.trigger(fx, 492);

          expect(
            pool.getCoord(fx, midIdx),
            `${pool.name} bad=${badElapsed} reclaimed poisoned dim slot ${midIdx}`,
          ).toBe(492);
          expect(pool.getCoord(fx, 0), `${pool.name} preserved healthy bright slot 0`).toBe(100);
          expect(pool.getCoord(fx, 1), `${pool.name} preserved oldest healthy dim slot 1`).toBe(110);
        }

        // Case 3: All slots marked bright, slot 2 poisoned -> incoming DIM must reclaim slot 2 (NOT return -1 & drop!)
        const fxAllBright = new HordeSpecialFxController();
        for (let i = 0; i < pool.capacity; i += 1) {
          pool.trigger(fxAllBright, 100 + i * 10);
        }
        fxAllBright.update(16, FLASH_FULL);
        const allBrightMetas = pool.getMeta(fxAllBright);
        for (let i = 0; i < pool.capacity; i += 1) {
          allBrightMetas[i]!.bright = true;
        }
        allBrightMetas[2]!.elapsedMs = Number.NaN;

        pool.trigger(fxAllBright, 493);
        expect(
          pool.getCoord(fxAllBright, 2),
          `${pool.name} all-bright reclaimed poisoned slot 2`,
        ).toBe(493);
        expect(allBrightMetas[2]!.elapsedMs).toBe(0);
      }
    });

    it('6B. syncAccessibility deactivates & zeroes poisoned/expired slots in both FLASH_OFF->FLASH_FULL and FLASH_FULL->FLASH_OFF, and direct views/getLastTriggeredSplitBurst exclude poisoned slots before update()', () => {
      // Case 1 & Case 2: Both toggle directions deactivate poisoned slots, zero all alphas,
      // clear getLastTriggeredSplitBurst(), and remove them from all 4 views.
      const toggleDirections = [
        { label: 'FLASH_OFF->FLASH_FULL', initial: FLASH_OFF, next: FLASH_FULL },
        { label: 'FLASH_FULL->FLASH_OFF', initial: FLASH_FULL, next: FLASH_OFF },
      ] as const;

      for (const dir of toggleDirections) {
        const fx = new HordeSpecialFxController();
        fx.triggerSpitterAttack(200, 220, 200, 620, dir.initial);
        fx.triggerSplitterRupture(240, 340, 18, dir.initial, 3);
        fx.triggerVolatileDetonation(280, 360, 20, dir.initial, 8);
        fx.triggerEnrageIgnition(320, 380, 18, dir.initial);
        fx.update(180, dir.initial);

        const intern = fx as unknown as HordeFxInternals;
        intern.spitMeta[0]!.impactBrightEvaluated = true;
        intern.spitMeta[0]!.impactBright = true;
        intern.spitSlots[0]!.impactBright = true;
        expect(fx.getLastTriggeredSplitBurst(), `${dir.label} healthy last split`).not.toBeNull();

        intern.spitMeta[0]!.elapsedMs = Number.NaN;
        intern.splitMeta[0]!.elapsedMs = -10;
        intern.volatileMeta[0]!.elapsedMs = Number.POSITIVE_INFINITY;
        intern.enrageMeta[0]!.elapsedMs = ENRAGE_IGNITION_LIFE_MS;

        fx.syncAccessibility(dir.next);

        expect(intern.spitMeta[0]!.active, `${dir.label} spit deactivated`).toBe(false);
        expect(intern.spitMeta[0]!.elapsedMs, `${dir.label} spit elapsed reset`).toBe(0);
        expect(intern.spitMeta[0]!.bright, `${dir.label} spit bright cleared`).toBe(false);
        expect(intern.spitMeta[0]!.impactBrightEvaluated, `${dir.label} spit impactBrightEval cleared`).toBe(false);
        expect(intern.spitMeta[0]!.impactBright, `${dir.label} spit impactBright cleared`).toBe(false);
        expect(intern.spitSlots[0]!.bright, `${dir.label} spit slot bright cleared`).toBe(false);
        expect(intern.spitSlots[0]!.impactBright, `${dir.label} spit slot impactBright cleared`).toBe(false);
        expect(intern.spitSlots[0]!.trailAlpha, `${dir.label} spit trailAlpha=0`).toBe(0);
        expect(intern.spitSlots[0]!.coreAlpha, `${dir.label} spit coreAlpha=0`).toBe(0);
        expect(intern.spitSlots[0]!.muzzleAlpha, `${dir.label} spit muzzleAlpha=0`).toBe(0);
        expect(intern.spitSlots[0]!.impactAlpha, `${dir.label} spit impactAlpha=0`).toBe(0);

        expect(intern.splitMeta[0]!.active, `${dir.label} split deactivated`).toBe(false);
        expect(intern.splitMeta[0]!.elapsedMs, `${dir.label} split elapsed reset`).toBe(0);
        expect(intern.splitMeta[0]!.bright, `${dir.label} split bright cleared`).toBe(false);
        expect(intern.splitSlots[0]!.bright, `${dir.label} split slot bright cleared`).toBe(false);
        expect(intern.splitSlots[0]!.alpha, `${dir.label} split alpha=0`).toBe(0);
        expect(intern.splitSlots[0]!.coreAlpha, `${dir.label} split coreAlpha=0`).toBe(0);

        expect(intern.volatileMeta[0]!.active, `${dir.label} volatile deactivated`).toBe(false);
        expect(intern.volatileMeta[0]!.elapsedMs, `${dir.label} volatile elapsed reset`).toBe(0);
        expect(intern.volatileMeta[0]!.bright, `${dir.label} volatile bright cleared`).toBe(false);
        expect(intern.volatileSlots[0]!.bright, `${dir.label} volatile slot bright cleared`).toBe(false);
        expect(intern.volatileSlots[0]!.alpha, `${dir.label} volatile alpha=0`).toBe(0);
        expect(intern.volatileSlots[0]!.coreAlpha, `${dir.label} volatile coreAlpha=0`).toBe(0);
        expect(intern.volatileSlots[0]!.heatAlpha, `${dir.label} volatile heatAlpha=0`).toBe(0);

        expect(intern.enrageMeta[0]!.active, `${dir.label} enrage deactivated`).toBe(false);
        expect(intern.enrageMeta[0]!.elapsedMs, `${dir.label} enrage elapsed reset`).toBe(0);
        expect(intern.enrageMeta[0]!.bright, `${dir.label} enrage bright cleared`).toBe(false);
        expect(intern.enrageSlots[0]!.bright, `${dir.label} enrage slot bright cleared`).toBe(false);
        expect(intern.enrageSlots[0]!.alpha, `${dir.label} enrage alpha=0`).toBe(0);
        expect(intern.enrageSlots[0]!.coreAlpha, `${dir.label} enrage coreAlpha=0`).toBe(0);

        expect(fx.getActiveSpitsView().length, `${dir.label} spits view empty`).toBe(0);
        expect(fx.getActiveSplitsView().length, `${dir.label} splits view empty`).toBe(0);
        expect(fx.getActiveVolatileDetonationsView().length, `${dir.label} volatiles view empty`).toBe(0);
        expect(fx.getActiveEnrageIgnitionsView().length, `${dir.label} enrages view empty`).toBe(0);
        expect(fx.getLastTriggeredSplitBurst(), `${dir.label} lastTriggeredSplitBurst=null`).toBeNull();
        expect(intern.lastTriggeredSplitBurst, `${dir.label} internal lastTriggeredSplitBurst=null`).toBeNull();
        expect(fx.isActive(), `${dir.label} controller inactive`).toBe(false);
      }

      // Case 3: Direct getActive*View() & getLastTriggeredSplitBurst() before update()/syncAccessibility()
      // immediately exclude poisoned/expired slots while keeping isActive() true for subsequent update() cleanup.
      const fxDirect = new HordeSpecialFxController();
      fxDirect.triggerSpitterAttack(110, 220, 110, 620, FLASH_FULL);
      fxDirect.triggerSpitterAttack(220, 220, 220, 620, FLASH_FULL);
      fxDirect.triggerSplitterRupture(130, 340, 18, FLASH_FULL, 3);
      fxDirect.triggerSplitterRupture(240, 340, 18, FLASH_FULL, 3);
      fxDirect.triggerVolatileDetonation(150, 360, 20, FLASH_FULL, 8);
      fxDirect.triggerVolatileDetonation(260, 360, 20, FLASH_FULL, 8);
      fxDirect.triggerEnrageIgnition(170, 380, 18, FLASH_FULL);
      fxDirect.triggerEnrageIgnition(280, 380, 18, FLASH_FULL);

      const dIntern = fxDirect as unknown as HordeFxInternals;
      dIntern.spitMeta[0]!.elapsedMs = Number.NaN;
      dIntern.splitMeta[0]!.elapsedMs = -5;
      dIntern.volatileMeta[0]!.elapsedMs = Number.POSITIVE_INFINITY;
      dIntern.enrageMeta[0]!.elapsedMs = ENRAGE_IGNITION_LIFE_MS;

      const spitsView = fxDirect.getActiveSpitsView();
      expect(spitsView.length).toBe(1);
      expect(spitsView[0]!.sourceX).toBe(220);

      const splitsView = fxDirect.getActiveSplitsView();
      expect(splitsView.length).toBe(1);
      expect(splitsView[0]!.x).toBe(240);
      expect(fxDirect.getLastTriggeredSplitBurst()).toBe(splitsView[0]);

      const volatilesView = fxDirect.getActiveVolatileDetonationsView();
      expect(volatilesView.length).toBe(1);
      expect(volatilesView[0]!.x).toBe(260);

      const enragesView = fxDirect.getActiveEnrageIgnitionsView();
      expect(enragesView.length).toBe(1);
      expect(enragesView[0]!.x).toBe(280);

      // Poisoning the last-triggered split slot hides it from getLastTriggeredSplitBurst() & getActiveSplitsView()
      // while isActive() remains true until update() cleans up the poisoned meta slots.
      dIntern.splitMeta[1]!.elapsedMs = SPLIT_POD_LIFE_MS;
      expect(fxDirect.getLastTriggeredSplitBurst()).toBeNull();
      expect(fxDirect.getActiveSplitsView().length).toBe(0);
      expect(fxDirect.isActive()).toBe(true);

      // rebuild*View() on new trigger also filters out already-poisoned sibling slot
      const fxRebuild = new HordeSpecialFxController();
      fxRebuild.triggerSpitterAttack(101, 220, 101, 620, FLASH_FULL);
      (fxRebuild as unknown as HordeFxInternals).spitMeta[0]!.elapsedMs = Number.NaN;
      fxRebuild.triggerSpitterAttack(202, 220, 202, 620, FLASH_FULL);
      expect(fxRebuild.getActiveSpitsView().length).toBe(1);
      expect(fxRebuild.getActiveSpitsView()[0]!.sourceX).toBe(202);

      // Mixed poisoned + healthy slots during syncAccessibility(FLASH_OFF): poisoned slot 0 is
      // deactivated & zeroed while healthy slot 1 stays active and resyncs cleanly.
      const fxMixed = new HordeSpecialFxController();
      fxMixed.triggerSplitterRupture(140, 340, 18, FLASH_FULL, 3);
      fxMixed.triggerSplitterRupture(260, 340, 18, FLASH_FULL, 3);
      fxMixed.update(16, FLASH_FULL);
      const mIntern = fxMixed as unknown as HordeFxInternals;
      mIntern.splitMeta[0]!.elapsedMs = Number.NaN;
      fxMixed.syncAccessibility(FLASH_OFF);
      expect(mIntern.splitMeta[0]!.active).toBe(false);
      expect(mIntern.splitSlots[0]!.alpha).toBe(0);
      expect(mIntern.splitMeta[1]!.active).toBe(true);
      expect(fxMixed.getActiveSplitsView().length).toBe(1);
      expect(fxMixed.getActiveSplitsView()[0]!.x).toBe(260);
      expect(fxMixed.getLastTriggeredSplitBurst()).toBe(fxMixed.getActiveSplitsView()[0]);
      expect(fxMixed.isActive()).toBe(true);
    });
  });

  describe('7. HitRecoilController', () => {
    it('7A. trigger() cleanly overwrites existing poisoned/expired target instead of propagating NaN or pinning duration', () => {
      const badElapsedList = [...POISONED_ELAPSED_BASE, -500, HIT_RECOIL_NORMAL_MS, HIT_RECOIL_NORMAL_MS + 30];
      for (const badElapsed of badElapsedList) {
        const ctrl = new HitRecoilController();
        expect(ctrl.trigger(42, -Math.PI * 0.5, 0, false, false)).toBe(true);
        const intern = ctrl as unknown as HitRecoilInternals;
        intern.elapsedMss[0] = badElapsed;

        expect(ctrl.trigger(42, 0, 0, false, false)).toBe(true);
        expect(intern.elapsedMss[0], `recoil overwrite badElapsed=${badElapsed} elapsed=0`).toBe(0);
        expect(
          intern.durationMss[0],
          `recoil overwrite badElapsed=${badElapsed} duration=HIT_RECOIL_NORMAL_MS`,
        ).toBe(HIT_RECOIL_NORMAL_MS);
        expect(Number.isFinite(intern.peakPxs[0])).toBe(true);
        expect(Number.isFinite(intern.peakSquashes[0])).toBe(true);

        const out = createHitRecoilOffsetScratch();
        ctrl.sampleInto(42, out);
        expect(out.active, `recoil overwrite badElapsed=${badElapsed} sample active`).toBe(true);
        expect(Number.isFinite(out.offsetX)).toBe(true);
        expect(Number.isFinite(out.offsetY)).toBe(true);
        expect(Number.isFinite(out.squashX)).toBe(true);
        expect(Number.isFinite(out.squashY)).toBe(true);
      }

      for (const badDur of POISONED_LIFE_VALUES) {
        const ctrl = new HitRecoilController();
        expect(ctrl.trigger(42, -Math.PI * 0.5, 0, false, false)).toBe(true);
        const intern = ctrl as unknown as HitRecoilInternals;
        intern.durationMss[0] = badDur;

        expect(ctrl.trigger(42, 0, 0, true, false)).toBe(true);
        expect(intern.elapsedMss[0], `recoil overwrite badDur=${badDur} elapsed=0`).toBe(0);
        expect(
          intern.durationMss[0],
          `recoil overwrite badDur=${badDur} duration=HIT_RECOIL_CRIT_MS`,
        ).toBe(HIT_RECOIL_CRIT_MS);
        expect(Number.isFinite(intern.peakPxs[0])).toBe(true);
        expect(Number.isFinite(intern.peakSquashes[0])).toBe(true);

        const out = createHitRecoilOffsetScratch();
        ctrl.sampleInto(42, out);
        expect(out.active, `recoil overwrite badDur=${badDur} sample active`).toBe(true);
      }
    });

    it('7B. trigger() at full capacity immediately evicts poisoned/expired entry before oldest healthy entry', () => {
      const poisonScenarios: ReadonlyArray<{
        readonly label: string;
        readonly apply: (intern: HitRecoilInternals, idx: number) => void;
      }> = [
        { label: 'elapsed=NaN', apply: (itn, i) => { itn.elapsedMss[i] = Number.NaN; } },
        { label: 'elapsed=-10', apply: (itn, i) => { itn.elapsedMss[i] = -10; } },
        { label: 'elapsed=Infinity', apply: (itn, i) => { itn.elapsedMss[i] = Number.POSITIVE_INFINITY; } },
        { label: 'elapsed=durationMs', apply: (itn, i) => { itn.elapsedMss[i] = itn.durationMss[i]!; } },
        { label: 'dur=NaN', apply: (itn, i) => { itn.durationMss[i] = Number.NaN; } },
        { label: 'dur=0', apply: (itn, i) => { itn.durationMss[i] = 0; } },
        { label: 'dur=-5', apply: (itn, i) => { itn.durationMss[i] = -5; } },
        { label: 'dur=Infinity', apply: (itn, i) => { itn.durationMss[i] = Number.POSITIVE_INFINITY; } },
      ];

      const out = createHitRecoilOffsetScratch();
      for (const sc of poisonScenarios) {
        const ctrl = new HitRecoilController();
        // Trigger oldest healthy target id=1 first and advance it 32ms so it has highest healthy progress
        expect(ctrl.trigger(1, 0, 0, false, false)).toBe(true);
        ctrl.update(32);
        for (let id = 2; id <= MAX_HIT_RECOIL_ENTRIES; id += 1) {
          expect(ctrl.trigger(id, 0, 0, false, false)).toBe(true);
        }
        ctrl.update(16);

        const intern = ctrl as unknown as HitRecoilInternals;
        const poisonIdx = 50; // target id = 51
        const poisonedId = intern.ids[poisonIdx]!;
        sc.apply(intern, poisonIdx);

        expect(ctrl.trigger(999, 0, 0, false, false)).toBe(true);
        expect(ctrl.activeCount, `recoil evict ${sc.label} count`).toBe(MAX_HIT_RECOIL_ENTRIES);
        expect(
          Array.from(intern.ids.subarray(0, intern.count)).includes(poisonedId),
          `recoil evict ${sc.label} removed poisoned id=${poisonedId} from dense storage`,
        ).toBe(false);

        ctrl.sampleInto(poisonedId, out);
        expect(out.active, `recoil evict ${sc.label} evicted poisoned id=${poisonedId}`).toBe(false);

        ctrl.sampleInto(999, out);
        expect(out.active, `recoil evict ${sc.label} inserted id=999`).toBe(true);

        ctrl.sampleInto(1, out);
        expect(out.active, `recoil evict ${sc.label} preserved oldest healthy id=1`).toBe(true);
      }
    });

    it('7C. sampleInto() returns inactive neutral transform for poisoned/expired entries without update()', () => {
      const out = createHitRecoilOffsetScratch();
      const badElapsedList = [...POISONED_ELAPSED_BASE, HIT_RECOIL_NORMAL_MS, HIT_RECOIL_NORMAL_MS + 20];
      for (const badElapsed of badElapsedList) {
        const ctrl = new HitRecoilController();
        expect(ctrl.trigger(77, -Math.PI * 0.5, 0, false, false)).toBe(true);
        (ctrl as unknown as HitRecoilInternals).elapsedMss[0] = badElapsed;

        out.active = true;
        out.offsetX = 9;
        out.offsetY = -9;
        out.squashX = 2;
        out.squashY = 0.5;

        ctrl.sampleInto(77, out);
        expect(out, `sampleInto badElapsed=${badElapsed}`).toEqual({
          active: false,
          offsetX: 0,
          offsetY: 0,
          squashX: 1,
          squashY: 1,
        });
      }

      for (const badDur of POISONED_LIFE_VALUES) {
        const ctrl = new HitRecoilController();
        expect(ctrl.trigger(77, -Math.PI * 0.5, 0, false, false)).toBe(true);
        (ctrl as unknown as HitRecoilInternals).durationMss[0] = badDur;

        out.active = true;
        out.offsetX = 9;
        out.offsetY = -9;
        out.squashX = 2;
        out.squashY = 0.5;

        ctrl.sampleInto(77, out);
        expect(out, `sampleInto badDur=${badDur}`).toEqual({
          active: false,
          offsetX: 0,
          offsetY: 0,
          squashX: 1,
          squashY: 1,
        });
      }
    });
  });
});
