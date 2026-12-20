import { describe, expect, it } from 'vitest';
import {
  ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
  ArmorDeflectFxPool,
} from '../src/render/armorDeflectFx.ts';
import {
  ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS,
  ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS,
  AshlingAuraCollapsePool,
  AshlingShieldShatterPool,
} from '../src/render/ashlingVisuals.ts';
import {
  CANVAS_BRIGHT_COOLDOWN_MS,
  CanvasRenderer,
} from '../src/render/canvasRenderer.ts';
import { FeedbackPipeline, type MutableFeedbackStepResult } from '../src/render/feedbackPipeline.ts';
import { HitstopController } from '../src/render/hitstop.ts';
import {
  KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
  KnockbackAfterimagePool,
} from '../src/render/knockbackFeedback.ts';
import {
  OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
  OverheatRecoveryFxController,
} from '../src/render/overheatRecoveryFx.ts';

// ---------------------------------------------------------------------------
// Strictly Typed Internal Probes (zero `any`)
// ---------------------------------------------------------------------------

interface MutableSingleCooldown {
  brightCooldownMs: number;
}

type CanvasCooldownField =
  | '_globalBrightCooldownMs'
  | '_critSlashBrightCooldownMs'
  | '_normalBaselineBrightCooldownMs'
  | '_particleBrightCooldownMs'
  | '_muzzleFlashBrightCooldownMs';

type MutableCanvasCooldowns = Record<CanvasCooldownField, number>;

interface MutableHitstopInternals {
  freezeRemainingMs: number;
  activeFreezeElapsedMs: number;
  activeFreezeBaseMaxMs: number;
  activePriority: number;
  cooldownSinceFreezeEndMs: number;
  budgetRemainingMs: number;
}

function asCooldown(target: object): MutableSingleCooldown {
  return target as MutableSingleCooldown;
}

function asCanvasCooldowns(renderer: CanvasRenderer): MutableCanvasCooldowns {
  return renderer as unknown as MutableCanvasCooldowns;
}

function asHitstop(ctrl: HitstopController): MutableHitstopInternals {
  return ctrl as unknown as MutableHitstopInternals;
}

const CORRUPT_COOLDOWNS: readonly number[] = [
  Number.NaN,
  -10,
  -0.001,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
  9999,
  1e9,
];

const NONFINITE_OR_NEG: readonly number[] = [
  Number.NaN,
  -10,
  -0.01,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
];

const VALID_COOLDOWNS: readonly number[] = [0, 1, 170, 340];

// ===========================================================================
// R134-3 [P1]: Fail-Closed Non-Mutating Pool & Renderer Cooldown Getters
// ===========================================================================

describe('R134-3 [P1]: Fail-closed non-mutating bright-cooldown getters & hasActiveBrightCooldown()', () => {
  it('1A. AshlingShieldShatterPool getters & hasActiveBrightCooldown fail closed [0, 340], stay strictly non-mutating, normalize -0, and block false cross-pool rising edges', () => {
    const pool = new AshlingShieldShatterPool();
    const intern = asCooldown(pool);

    for (const bad of CORRUPT_COOLDOWNS) {
      intern.brightCooldownMs = bad;

      expect(
        pool.getBrightCooldownRemainingMs(),
        `shatter getBrightCooldownRemainingMs(${String(bad)})`,
      ).toBe(ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS);
      expect(
        pool.getBrightCooldownMs(),
        `shatter getBrightCooldownMs(${String(bad)})`,
      ).toBe(ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS);
      expect(
        pool.hasActiveBrightCooldown(),
        `shatter hasActiveBrightCooldown(${String(bad)})`,
      ).toBe(true);
      // Strictly non-mutating: backing field untouched
      expect(
        Object.is(intern.brightCooldownMs, bad),
        `shatter getters must not mutate backing field for ${String(bad)}`,
      ).toBe(true);
    }

    // -0 returns +0 and hasActiveBrightCooldown() === false, without mutating backing field
    intern.brightCooldownMs = -0;
    expect(Object.is(pool.getBrightCooldownRemainingMs(), 0)).toBe(true);
    expect(Object.is(pool.getBrightCooldownMs(), 0)).toBe(true);
    expect(pool.hasActiveBrightCooldown()).toBe(false);
    expect(Object.is(intern.brightCooldownMs, -0)).toBe(true);

    // Valid [0, 340] values pass through cleanly
    for (const valid of VALID_COOLDOWNS) {
      intern.brightCooldownMs = valid;
      expect(pool.getBrightCooldownRemainingMs()).toBe(valid);
      expect(pool.getBrightCooldownMs()).toBe(valid);
      expect(pool.hasActiveBrightCooldown()).toBe(valid > 0);
    }

    // AshtideScene rising-edge check: corrupted pool healing dim MUST NOT appear as opened bright burst
    for (const bad of CORRUPT_COOLDOWNS) {
      const p = new AshlingShieldShatterPool();
      asCooldown(p).brightCooldownMs = bad;
      const wasBrightReady = p.getBrightCooldownRemainingMs() <= 0;
      p.triggerShieldShatter(270, 320, 24, 'aegis');
      const opened = wasBrightReady && p.getBrightCooldownRemainingMs() > 0;
      expect(wasBrightReady, `shatter bad=${String(bad)} must not report bright-ready`).toBe(false);
      expect(opened, `shatter bad=${String(bad)} must not falsely signal opened bright burst`).toBe(
        false,
      );
      expect(p.getBrightActiveCount(), `shatter bad=${String(bad)} spawns dim`).toBe(0);
      expect(p.getBrightCooldownRemainingMs()).toBe(ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS);
    }

    // Clean 0 and -0 still legitimately open bright burst on triggerShieldShatter
    for (const ready of [0, -0] as const) {
      const p = new AshlingShieldShatterPool();
      asCooldown(p).brightCooldownMs = ready;
      const wasBrightReady = p.getBrightCooldownRemainingMs() <= 0;
      p.triggerShieldShatter(270, 320, 24, 'aegis');
      const opened = wasBrightReady && p.getBrightCooldownRemainingMs() > 0;
      expect(opened, `shatter ready=${Object.is(ready, -0) ? '-0' : '0'} opens bright`).toBe(true);
      expect(p.getBrightActiveCount()).toBe(1);
    }
  });

  it('1B. AshlingAuraCollapsePool getters & hasActiveBrightCooldown fail closed [0, 340], stay strictly non-mutating, normalize -0, and block false cross-pool rising edges', () => {
    const pool = new AshlingAuraCollapsePool();
    const intern = asCooldown(pool);

    for (const bad of CORRUPT_COOLDOWNS) {
      intern.brightCooldownMs = bad;

      expect(
        pool.getBrightCooldownRemainingMs(),
        `collapse getBrightCooldownRemainingMs(${String(bad)})`,
      ).toBe(ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS);
      expect(
        pool.getBrightCooldownMs(),
        `collapse getBrightCooldownMs(${String(bad)})`,
      ).toBe(ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS);
      expect(
        pool.hasActiveBrightCooldown(),
        `collapse hasActiveBrightCooldown(${String(bad)})`,
      ).toBe(true);
      expect(
        Object.is(intern.brightCooldownMs, bad),
        `collapse getters must not mutate backing field for ${String(bad)}`,
      ).toBe(true);
    }

    intern.brightCooldownMs = -0;
    expect(Object.is(pool.getBrightCooldownRemainingMs(), 0)).toBe(true);
    expect(Object.is(pool.getBrightCooldownMs(), 0)).toBe(true);
    expect(pool.hasActiveBrightCooldown()).toBe(false);
    expect(Object.is(intern.brightCooldownMs, -0)).toBe(true);

    for (const valid of VALID_COOLDOWNS) {
      intern.brightCooldownMs = valid;
      expect(pool.getBrightCooldownRemainingMs()).toBe(valid);
      expect(pool.getBrightCooldownMs()).toBe(valid);
      expect(pool.hasActiveBrightCooldown()).toBe(valid > 0);
    }

    // AshtideScene rising-edge check on triggerAuraCollapse
    for (const bad of CORRUPT_COOLDOWNS) {
      const p = new AshlingAuraCollapsePool();
      asCooldown(p).brightCooldownMs = bad;
      const wasBrightReady = p.getBrightCooldownRemainingMs() <= 0;
      p.triggerAuraCollapse(270, 320, 96);
      const opened = wasBrightReady && p.getBrightCooldownRemainingMs() > 0;
      expect(wasBrightReady, `collapse bad=${String(bad)} must not report bright-ready`).toBe(false);
      expect(opened, `collapse bad=${String(bad)} must not falsely signal opened bright burst`).toBe(
        false,
      );
      expect(p.getBrightActiveCount(), `collapse bad=${String(bad)} spawns dim`).toBe(0);
      expect(p.getBrightCooldownRemainingMs()).toBe(ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS);
    }

    for (const ready of [0, -0] as const) {
      const p = new AshlingAuraCollapsePool();
      asCooldown(p).brightCooldownMs = ready;
      const wasBrightReady = p.getBrightCooldownRemainingMs() <= 0;
      p.triggerAuraCollapse(270, 320, 96);
      const opened = wasBrightReady && p.getBrightCooldownRemainingMs() > 0;
      expect(opened, `collapse ready=${Object.is(ready, -0) ? '-0' : '0'} opens bright`).toBe(true);
      expect(p.getBrightActiveCount()).toBe(1);
    }
  });

  it('1C. ArmorDeflectFxPool.getBrightCooldownRemainingMs() fails closed [0, 340], stays strictly non-mutating, normalizes -0, and blocks false cross-pool rising edges', () => {
    const pool = new ArmorDeflectFxPool();
    const intern = asCooldown(pool);

    for (const bad of CORRUPT_COOLDOWNS) {
      intern.brightCooldownMs = bad;
      expect(
        pool.getBrightCooldownRemainingMs(),
        `armorDeflect getBrightCooldownRemainingMs(${String(bad)})`,
      ).toBe(ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS);
      expect(
        Object.is(intern.brightCooldownMs, bad),
        `armorDeflect getter must not mutate backing field for ${String(bad)}`,
      ).toBe(true);
    }

    intern.brightCooldownMs = -0;
    expect(Object.is(pool.getBrightCooldownRemainingMs(), 0)).toBe(true);
    expect(Object.is(intern.brightCooldownMs, -0)).toBe(true);

    for (const valid of VALID_COOLDOWNS) {
      intern.brightCooldownMs = valid;
      expect(pool.getBrightCooldownRemainingMs()).toBe(valid);
    }

    // AshtideScene rising-edge check on trigger()
    for (const bad of CORRUPT_COOLDOWNS) {
      const p = new ArmorDeflectFxPool();
      asCooldown(p).brightCooldownMs = bad;
      const hadCd = p.getBrightCooldownRemainingMs() > 0;
      expect(
        p.trigger({
          x: 270,
          y: 340,
          impactAngle: -Math.PI / 2,
          hardness: 0.7,
          isCrit: false,
          isRedline: false,
          armorMitigatedRatio: 0.5,
        }),
      ).toBe(true);
      const opened = !hadCd && p.getBrightCooldownRemainingMs() > 0;
      expect(hadCd, `armorDeflect bad=${String(bad)} reports active cooldown`).toBe(true);
      expect(opened, `armorDeflect bad=${String(bad)} must not falsely open bright`).toBe(false);
      expect(p.getActiveSnapshots()[0]!.bright).toBe(false);
    }

    for (const ready of [0, -0] as const) {
      const p = new ArmorDeflectFxPool();
      asCooldown(p).brightCooldownMs = ready;
      const hadCd = p.getBrightCooldownRemainingMs() > 0;
      expect(
        p.trigger({
          x: 270,
          y: 340,
          impactAngle: -Math.PI / 2,
          hardness: 0.7,
          isCrit: false,
          isRedline: false,
          armorMitigatedRatio: 0.5,
        }),
      ).toBe(true);
      expect(!hadCd && p.getBrightCooldownRemainingMs() > 0).toBe(true);
      expect(p.getActiveSnapshots()[0]!.bright).toBe(true);
    }
  });

  it('1D. OverheatRecoveryFxController.getBrightCooldownRemainingMs() & hasActiveBrightCooldown() fail closed [0, 340], stay strictly non-mutating, and normalize -0', () => {
    const ctrl = new OverheatRecoveryFxController();
    const intern = asCooldown(ctrl);

    for (const bad of CORRUPT_COOLDOWNS) {
      intern.brightCooldownMs = bad;
      expect(
        ctrl.getBrightCooldownRemainingMs(),
        `overheat getBrightCooldownRemainingMs(${String(bad)})`,
      ).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
      expect(
        ctrl.hasActiveBrightCooldown(),
        `overheat hasActiveBrightCooldown(${String(bad)})`,
      ).toBe(true);
      expect(
        Object.is(intern.brightCooldownMs, bad),
        `overheat getter must not mutate backing field for ${String(bad)}`,
      ).toBe(true);
    }

    intern.brightCooldownMs = -0;
    expect(Object.is(ctrl.getBrightCooldownRemainingMs(), 0)).toBe(true);
    expect(ctrl.hasActiveBrightCooldown()).toBe(false);
    expect(Object.is(intern.brightCooldownMs, -0)).toBe(true);

    for (const valid of VALID_COOLDOWNS) {
      intern.brightCooldownMs = valid;
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(valid);
      expect(ctrl.hasActiveBrightCooldown()).toBe(valid > 0);
    }
  });

  it('1E. KnockbackAfterimagePool.brightCooldownRemainingMs fails closed [0, 340], stays strictly non-mutating, normalizes -0, and blocks false cross-pool rising edges', () => {
    const pool = new KnockbackAfterimagePool();
    const intern = asCooldown(pool);

    for (const bad of CORRUPT_COOLDOWNS) {
      intern.brightCooldownMs = bad;
      expect(
        pool.brightCooldownRemainingMs,
        `knockback brightCooldownRemainingMs(${String(bad)})`,
      ).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
      expect(
        Object.is(intern.brightCooldownMs, bad),
        `knockback getter must not mutate backing field for ${String(bad)}`,
      ).toBe(true);
    }

    intern.brightCooldownMs = -0;
    expect(Object.is(pool.brightCooldownRemainingMs, 0)).toBe(true);
    expect(Object.is(intern.brightCooldownMs, -0)).toBe(true);

    for (const valid of VALID_COOLDOWNS) {
      intern.brightCooldownMs = valid;
      expect(pool.brightCooldownRemainingMs).toBe(valid);
    }

    // AshtideScene rising-edge check on recordKnockback()
    for (const bad of CORRUPT_COOLDOWNS) {
      const p = new KnockbackAfterimagePool();
      asCooldown(p).brightCooldownMs = bad;
      const hadCd = p.brightCooldownRemainingMs > 0;
      expect(
        p.recordKnockback({
          fromX: 270,
          fromY: 420,
          toX: 270,
          toY: 380,
          radius: 16,
          tick: 12,
        }),
      ).toBe(true);
      const opened = !hadCd && p.brightCooldownRemainingMs > 0;
      expect(hadCd, `knockback bad=${String(bad)} reports active cooldown`).toBe(true);
      expect(opened, `knockback bad=${String(bad)} must not falsely open bright`).toBe(false);
      expect(p.getActiveSnapshots()[0]!.bright).toBe(false);
    }

    for (const ready of [0, -0] as const) {
      const p = new KnockbackAfterimagePool();
      asCooldown(p).brightCooldownMs = ready;
      const hadCd = p.brightCooldownRemainingMs > 0;
      expect(
        p.recordKnockback({
          fromX: 270,
          fromY: 420,
          toX: 270,
          toY: 380,
          radius: 16,
          tick: 12,
        }),
      ).toBe(true);
      expect(!hadCd && p.brightCooldownRemainingMs > 0).toBe(true);
      expect(p.getActiveSnapshots()[0]!.bright).toBe(true);
    }
  });

  it('1F. CanvasRenderer 5-channel bright-cooldown getters fail closed [0, 340], stay strictly non-mutating, isolate channels, and normalize -0', () => {
    const channelSpecs: ReadonlyArray<{
      readonly field: CanvasCooldownField;
      readonly read: (r: CanvasRenderer) => number;
    }> = [
      { field: '_globalBrightCooldownMs', read: (r) => r.globalBrightCooldownMs },
      { field: '_critSlashBrightCooldownMs', read: (r) => r.critSlashBrightCooldownMs },
      { field: '_normalBaselineBrightCooldownMs', read: (r) => r.normalBaselineBrightCooldownMs },
      { field: '_particleBrightCooldownMs', read: (r) => r.particleBrightCooldownMs },
      { field: '_muzzleFlashBrightCooldownMs', read: (r) => r.muzzleFlashBrightCooldownMs },
    ];

    for (const spec of channelSpecs) {
      const renderer = new CanvasRenderer();
      const intern = asCanvasCooldowns(renderer);

      for (const bad of CORRUPT_COOLDOWNS) {
        intern[spec.field] = bad;
        expect(
          spec.read(renderer),
          `CanvasRenderer.${spec.field} getter(${String(bad)})`,
        ).toBe(CANVAS_BRIGHT_COOLDOWN_MS);
        expect(
          Object.is(intern[spec.field], bad),
          `CanvasRenderer.${spec.field} getter must not mutate for ${String(bad)}`,
        ).toBe(true);

        // Other 4 channels remain untouched at +0
        for (const other of channelSpecs) {
          if (other.field !== spec.field) {
            expect(Object.is(other.read(renderer), 0)).toBe(true);
          }
        }
      }

      intern[spec.field] = -0;
      expect(Object.is(spec.read(renderer), 0), `${spec.field} -0 -> +0`).toBe(true);
      expect(Object.is(intern[spec.field], -0), `${spec.field} -0 non-mutating`).toBe(true);

      for (const valid of VALID_COOLDOWNS) {
        intern[spec.field] = valid;
        expect(spec.read(renderer)).toBe(valid);
      }
      intern[spec.field] = 0;
    }
  });
});

// ===========================================================================
// R134-5 [P2]: HitstopController Fail-Closed State Hardening
// ===========================================================================

describe('R134-5 [P2]: HitstopController fail-closed state hardening', () => {
  const makePipelineScratch = (): MutableFeedbackStepResult => ({
    frozen: false,
    effectiveDtMs: 0,
    shakeOffset: { offsetX: 0, offsetY: 0, rotationRad: 0 },
  });

  it('2A. clears non-finite/negative freezeRemainingMs (no NaN effectiveDtMs or permanent Infinity freeze), clamps huge finite > maxFreezeMs, normalizes -0, and keeps getters non-mutating', () => {
    // 1. Non-finite (NaN, ±Infinity) and negative -> getters return false / +0 (non-mutating), advance heals to 0 with finite effectiveDtMs
    for (const bad of NONFINITE_OR_NEG) {
      const ctrl = new HitstopController();
      const intern = asHitstop(ctrl);
      intern.freezeRemainingMs = bad;

      expect(ctrl.isFrozen, `getter isFrozen bad=${String(bad)}`).toBe(false);
      expect(Object.is(ctrl.remainingMs, 0), `getter remainingMs +0 bad=${String(bad)}`).toBe(true);
      expect(
        Object.is(intern.freezeRemainingMs, bad),
        `getters non-mutating bad=${String(bad)}`,
      ).toBe(true);

      const step = ctrl.advance(16);
      expect(step.frozen, `advance(16) unfrozen bad=${String(bad)}`).toBe(false);
      expect(Object.is(step.freezeRemainingMs, 0), `advance(16) rem=0 bad=${String(bad)}`).toBe(
        true,
      );
      expect(step.effectiveDtMs, `advance(16) effectiveDtMs=16 bad=${String(bad)}`).toBe(16);
      expect(Object.is(intern.freezeRemainingMs, 0), `healed to +0 bad=${String(bad)}`).toBe(true);
      expect(intern.activePriority).toBe(0);
      expect(intern.activeFreezeElapsedMs).toBe(0);

      // End-to-end FeedbackPipeline must never leak NaN effectiveDtMs or freeze forever
      const pipe = new FeedbackPipeline({ seed: 13451 });
      asHitstop(pipe.hitstop).freezeRemainingMs = bad;
      const pipeOut = makePipelineScratch();
      pipe.stepInto(16, pipeOut);
      expect(pipeOut.frozen, `pipeline frozen=false bad=${String(bad)}`).toBe(false);
      expect(pipeOut.effectiveDtMs, `pipeline effectiveDtMs=16 bad=${String(bad)}`).toBe(16);
      expect(Number.isFinite(pipeOut.shakeOffset.offsetX)).toBe(true);
      expect(Number.isFinite(pipeOut.shakeOffset.offsetY)).toBe(true);

      // Re-corrupt and verify trigger() heals cleanly and starts normal 32ms freeze
      const ctrlTrig = new HitstopController();
      asHitstop(ctrlTrig).freezeRemainingMs = bad;
      expect(ctrlTrig.trigger('normal'), `trigger recovers after bad=${String(bad)}`).toBe(true);
      expect(ctrlTrig.isFrozen).toBe(true);
      expect(ctrlTrig.remainingMs).toBe(32);
    }

    // 2. Finite > maxFreezeMs (500, 9999, 1e9) -> getters clamp to maxFreezeMs (60ms) non-mutating; advance unfreezes within 60ms
    for (const huge of [500, 9999, 1e9] as const) {
      const ctrl = new HitstopController();
      const intern = asHitstop(ctrl);
      intern.freezeRemainingMs = huge;

      expect(ctrl.isFrozen, `getter isFrozen huge=${huge}`).toBe(true);
      expect(ctrl.remainingMs, `getter remainingMs clamped to 60 huge=${huge}`).toBe(60);
      expect(intern.freezeRemainingMs, `getter non-mutating huge=${huge}`).toBe(huge);

      const s1 = ctrl.advance(16);
      expect(s1.frozen).toBe(true);
      expect(s1.freezeRemainingMs).toBe(44);
      expect(s1.effectiveDtMs).toBe(0);

      const s2 = ctrl.advance(50);
      expect(s2.frozen, `unfreezes cleanly within 60ms huge=${huge}`).toBe(false);
      expect(s2.freezeRemainingMs).toBe(0);
      expect(s2.effectiveDtMs).toBe(6);
    }

    // 3. Disabled or zero-scale controller reports 0 even if freezeRemainingMs is positive/huge
    for (const cfg of [{ enabled: false }, { scale: 0 }] as const) {
      const ctrl = new HitstopController(cfg);
      asHitstop(ctrl).freezeRemainingMs = 9999;
      expect(ctrl.isFrozen).toBe(false);
      expect(Object.is(ctrl.remainingMs, 0)).toBe(true);
      expect(asHitstop(ctrl).freezeRemainingMs).toBe(9999);
      const step = ctrl.advance(16);
      expect(step).toEqual({ frozen: false, freezeRemainingMs: 0, effectiveDtMs: 16 });
      expect(Object.is(asHitstop(ctrl).freezeRemainingMs, 0)).toBe(true);
    }

    // 4. Legitimate boss_kill > maxMs (bossKillMs=115 and durationOverrideMs=150) preserved; huge clamped to boss cap
    {
      const bossCtrl = new HitstopController({ bossKillMs: 115, maxMs: 60 });
      expect(bossCtrl.trigger('boss_kill')).toBe(true);
      expect(bossCtrl.remainingMs).toBe(115);
      asHitstop(bossCtrl).freezeRemainingMs = 9999;
      expect(bossCtrl.remainingMs).toBe(115);
      bossCtrl.advance(15);
      expect(bossCtrl.remainingMs).toBe(100);

      const ovCtrl = new HitstopController({ bossKillMs: 60, maxMs: 60 });
      expect(ovCtrl.trigger('boss_kill', 150)).toBe(true);
      expect(ovCtrl.remainingMs).toBe(150);
      asHitstop(ovCtrl).freezeRemainingMs = 9999;
      expect(ovCtrl.remainingMs).toBe(150);
    }

    // 5. -0 normalizes to +0 without mutating on getter read
    const negZero = new HitstopController();
    asHitstop(negZero).freezeRemainingMs = -0;
    expect(negZero.isFrozen).toBe(false);
    expect(Object.is(negZero.remainingMs, 0)).toBe(true);
    expect(Object.is(asHitstop(negZero).freezeRemainingMs, -0)).toBe(true);
    const zStep = negZero.advance(0);
    expect(Object.is(asHitstop(negZero).freezeRemainingMs, 0)).toBe(true);
    expect(Object.is(zStep.freezeRemainingMs, 0)).toBe(true);
    expect(Object.is(zStep.effectiveDtMs, 0)).toBe(true);
  });

  it('2B. fails closed on corrupted budgetRemainingMs (NaN/±Infinity/<0 -> 0 with no-refill heal tick; huge finite -> capacity; -0 -> +0; preserves +Infinity config)', () => {
    // Non-finite (including +Infinity on finite budget!) or negative -> 0 fail-closed
    for (const bad of NONFINITE_OR_NEG) {
      const ctrlTrig = new HitstopController();
      asHitstop(ctrlTrig).budgetRemainingMs = bad;
      expect(ctrlTrig.trigger('normal'), `normal blocked on bad budget=${String(bad)}`).toBe(false);
      expect(Object.is(asHitstop(ctrlTrig).budgetRemainingMs, 0)).toBe(true);
      expect(ctrlTrig.trigger('crit'), `crit blocked on bad budget=${String(bad)}`).toBe(false);

      // advance(1000) heals to 0 WITHOUT refilling on the heal tick
      const ctrlAdv = new HitstopController();
      asHitstop(ctrlAdv).budgetRemainingMs = bad;
      const healStep = ctrlAdv.advance(1000);
      expect(healStep).toEqual({ frozen: false, freezeRemainingMs: 0, effectiveDtMs: 1000 });
      expect(
        Object.is(asHitstop(ctrlAdv).budgetRemainingMs, 0),
        `budget=${String(bad)} must NOT refill on heal tick`,
      ).toBe(true);
      expect(ctrlAdv.trigger('crit'), `crit blocked right after heal tick bad=${String(bad)}`).toBe(
        false,
      );

      // Next advance(1000) refills naturally to 135ms capacity and restores triggers
      ctrlAdv.advance(1000);
      expect(asHitstop(ctrlAdv).budgetRemainingMs).toBe(135);
      expect(ctrlAdv.trigger('crit'), `crit recovered after refill bad=${String(bad)}`).toBe(true);
      expect(ctrlAdv.remainingMs).toBe(48);
    }

    // Finite > capacity (9999, 1e9) clamps to 135 before spending
    for (const huge of [9999, 1e9] as const) {
      const ctrl = new HitstopController();
      asHitstop(ctrl).budgetRemainingMs = huge;
      expect(ctrl.trigger('crit')).toBe(true);
      expect(asHitstop(ctrl).budgetRemainingMs, `clamped 135 - 48 = 87 for huge=${huge}`).toBe(
        135 - 48,
      );
    }

    // -0 normalizes to +0 and refills naturally
    const negZ = new HitstopController();
    asHitstop(negZ).budgetRemainingMs = -0;
    negZ.advance(0);
    expect(Object.is(asHitstop(negZ).budgetRemainingMs, 0)).toBe(true);
    expect(negZ.trigger('crit')).toBe(false);
    negZ.advance(1000);
    expect(negZ.trigger('crit')).toBe(true);

    // Explicit maxFrozenMsPerSec: +Infinity still works, heals NaN/-10/-Infinity fail-closed, and transitions cleanly via setConfig
    const infCtrl = new HitstopController({ maxFrozenMsPerSec: Number.POSITIVE_INFINITY });
    expect(infCtrl.trigger('crit')).toBe(true);
    expect(asHitstop(infCtrl).budgetRemainingMs).toBe(Number.POSITIVE_INFINITY);
    infCtrl.advance(100);

    asHitstop(infCtrl).budgetRemainingMs = Number.NaN;
    expect(infCtrl.trigger('crit')).toBe(false);
    expect(Object.is(asHitstop(infCtrl).budgetRemainingMs, 0)).toBe(true);
    infCtrl.advance(16);
    expect(asHitstop(infCtrl).budgetRemainingMs).toBe(Number.POSITIVE_INFINITY);
    expect(infCtrl.trigger('crit')).toBe(true);

    // Transitioning legitimate +Infinity config -> finite config clamps to finite capacity (not 0!)
    const transCtrl = new HitstopController({ maxFrozenMsPerSec: Number.POSITIVE_INFINITY });
    transCtrl.setConfig({ maxFrozenMsPerSec: 135 });
    expect(asHitstop(transCtrl).budgetRemainingMs).toBe(135);
    expect(transCtrl.trigger('crit')).toBe(true);
  });

  it('2C. fails closed on corrupted cooldownSinceFreezeEndMs (NaN/±Infinity/<0 -> 0 with no-advance heal tick; huge finite clamped to prevent ULP stall; -0 -> +0)', () => {
    for (const bad of NONFINITE_OR_NEG) {
      const ctrlTrig = new HitstopController();
      asHitstop(ctrlTrig).cooldownSinceFreezeEndMs = bad;
      expect(ctrlTrig.trigger('normal'), `normal blocked on bad cd=${String(bad)}`).toBe(false);
      expect(Object.is(asHitstop(ctrlTrig).cooldownSinceFreezeEndMs, 0)).toBe(true);
      expect(ctrlTrig.trigger('crit'), `crit blocked on bad cd=${String(bad)}`).toBe(false);

      // advance(200) heals to 0 WITHOUT advancing cooldown on the heal tick
      const ctrlAdv = new HitstopController();
      asHitstop(ctrlAdv).cooldownSinceFreezeEndMs = bad;
      const healStep = ctrlAdv.advance(200);
      expect(healStep).toEqual({ frozen: false, freezeRemainingMs: 0, effectiveDtMs: 200 });
      expect(
        Object.is(asHitstop(ctrlAdv).cooldownSinceFreezeEndMs, 0),
        `cd=${String(bad)} must NOT advance on heal tick`,
      ).toBe(true);
      expect(ctrlAdv.trigger('crit'), `crit blocked right after heal tick cd=${String(bad)}`).toBe(
        false,
      );

      // After +45ms: crit unlocks while normal still waits (< 90ms)
      ctrlAdv.advance(45);
      expect(ctrlAdv.trigger('normal'), `normal still waiting at 45ms cd=${String(bad)}`).toBe(
        false,
      );
      ctrlAdv.advance(45);
      expect(ctrlAdv.trigger('normal'), `normal unlocked at 90ms cd=${String(bad)}`).toBe(true);
      expect(ctrlAdv.remainingMs).toBe(32);
    }

    // Huge finite (1e9, 1e20, 1e308) clamps to safe finite ceiling <= 1e6 (zero ULP stall)
    for (const huge of [1e9, 1e20, 1e308] as const) {
      const ctrl = new HitstopController();
      asHitstop(ctrl).cooldownSinceFreezeEndMs = huge;
      ctrl.advance(16);
      expect(Number.isFinite(asHitstop(ctrl).cooldownSinceFreezeEndMs)).toBe(true);
      expect(asHitstop(ctrl).cooldownSinceFreezeEndMs).toBeLessThanOrEqual(1e6);
      expect(ctrl.trigger('normal')).toBe(true);
      expect(asHitstop(ctrl).cooldownSinceFreezeEndMs).toBe(0);
    }

    // -0 normalizes to +0 and advances naturally
    const negZ = new HitstopController();
    asHitstop(negZ).cooldownSinceFreezeEndMs = -0;
    negZ.advance(0);
    expect(Object.is(asHitstop(negZ).cooldownSinceFreezeEndMs, 0)).toBe(true);
    expect(negZ.trigger('normal')).toBe(false);
    negZ.advance(90);
    expect(negZ.trigger('normal')).toBe(true);
  });

  it('2D. hardens activeFreezeElapsedMs, activeFreezeBaseMaxMs, activePriority, setConfig, and zero-alloc advanceInto against extreme/invalid inputs', () => {
    // 1. Corrupted activeFreezeElapsedMs (-Infinity, -1000, NaN, +Infinity) during active freeze MUST NOT allow infinite or over-maxMs escalation
    for (const badElapsed of NONFINITE_OR_NEG) {
      const ctrl = new HitstopController();
      expect(ctrl.trigger('normal')).toBe(true); // 32ms
      asHitstop(ctrl).activeFreezeElapsedMs = badElapsed;

      expect(ctrl.trigger('kill'), `kill must not escalate past maxMs on elapsed=${String(badElapsed)}`).toBe(
        false,
      );
      expect(ctrl.remainingMs).toBeLessThanOrEqual(60);

      // setConfig tightening still works cleanly on corrupted elapsed
      ctrl.setConfig({ maxMs: 20 });
      expect(ctrl.remainingMs).toBeLessThanOrEqual(20);
    }

    // 2. Corrupted activeFreezeBaseMaxMs (NaN, +Infinity, 1e9) during boss_kill cannot bypass bounds
    for (const badBase of [Number.NaN, Number.POSITIVE_INFINITY, 1e9, -50] as const) {
      const ctrl = new HitstopController({ bossKillMs: 90, maxMs: 60 });
      expect(ctrl.trigger('boss_kill')).toBe(true);
      asHitstop(ctrl).activeFreezeBaseMaxMs = badBase;
      asHitstop(ctrl).freezeRemainingMs = 9999;

      expect(ctrl.remainingMs).toBeLessThanOrEqual(200);
      ctrl.setConfig({ scale: 1 });
      expect(ctrl.remainingMs).toBeLessThanOrEqual(200);
      expect(Number.isFinite(ctrl.remainingMs)).toBe(true);
    }

    // 3. Corrupted activePriority (-100, 0, NaN, 99, ±Infinity) during normal freeze cannot forge escalation or boss_kill maxMs privilege
    for (const badPrio of [-100, 0, Number.NaN, 99, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      const ctrl = new HitstopController({ bossKillMs: 115, maxMs: 60 });
      expect(ctrl.trigger('normal')).toBe(true); // 32ms
      asHitstop(ctrl).activePriority = badPrio;

      expect(ctrl.trigger('crit'), `crit blocked on badPrio=${String(badPrio)}`).toBe(false);
      asHitstop(ctrl).freezeRemainingMs = 9999;
      expect(ctrl.remainingMs, `non-boss maxMs cap enforced on badPrio=${String(badPrio)}`).toBe(60);
      ctrl.setConfig({ maxMs: 35 });
      expect(ctrl.remainingMs).toBeLessThanOrEqual(35);
    }

    // 4. Zero-GC advanceInto always returns caller scratch with valid finite effectiveDtMs in [0, safeDt]
    const ctrl = new HitstopController();
    const scratch = { frozen: true, freezeRemainingMs: 99, effectiveDtMs: 99 };
    for (const badDt of [
      Number.NaN,
      -16,
      -0,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      1e308,
    ] as const) {
      const res = ctrl.advanceInto(badDt, scratch);
      expect(res).toBe(scratch);
      expect(res.frozen).toBe(false);
      expect(Object.is(res.freezeRemainingMs, 0)).toBe(true);
      expect(Object.is(res.effectiveDtMs, 0)).toBe(true);
    }
  });
});
