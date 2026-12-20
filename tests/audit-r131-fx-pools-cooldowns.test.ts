import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  KnockbackAfterimagePool,
  KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
} from '../src/render/knockbackFeedback.ts';
import {
  OverheatRecoveryFxController,
  OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
} from '../src/render/overheatRecoveryFx.ts';
import {
  ACID_SPIT_TRAVEL_MS,
  HORDE_BRIGHT_COOLDOWN_MS,
  HordeSpecialFxController,
} from '../src/render/hordeSpecialFx.ts';

const FLASH_ON_A11Y: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: true,
  flashIntensity: 1,
  reducedMotion: false,
};

const NONFINITE_OR_NEG: readonly number[] = [
  Number.NaN,
  -10,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
];

const ALL_CORRUPT_VALUES: readonly number[] = [...NONFINITE_OR_NEG, 9999];

const INVALID_EXTERNAL_INPUTS: readonly number[] = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  0,
  -50,
];

type MutableKnockbackInternals = {
  brightCooldownMs: number;
  brightBurstTick: number;
  brightBurstState: boolean;
};

type MutableOverheatInternals = {
  brightCooldownMs: number;
};

type HordeCooldownKey =
  | 'globalBrightCooldownMs'
  | 'externalBrightCooldownMs'
  | 'spitBrightCdMs'
  | 'splitBrightCdMs'
  | 'volatileBrightCdMs'
  | 'enrageBrightCdMs';

const ALL_HORDE_CHANNELS: readonly HordeCooldownKey[] = [
  'globalBrightCooldownMs',
  'externalBrightCooldownMs',
  'spitBrightCdMs',
  'splitBrightCdMs',
  'volatileBrightCdMs',
  'enrageBrightCdMs',
];

type MutableHordeInternals = Record<HordeCooldownKey, number> & {
  globalBrightBurstClockMs: number;
};

function makeValidKnockback(tick?: number, offsetX = 0) {
  return {
    fromX: 270 + offsetX,
    fromY: 420,
    toX: 270 + offsetX,
    toY: 380,
    radius: 16,
    tick,
  };
}

function makeValidOverheatInput() {
  return {
    x: 270,
    y: 620,
    angle: -Math.PI * 0.5,
    barrelLength: 34,
    recoilTier: 'medium' as const,
  };
}

function setAllHordeChannels(fx: HordeSpecialFxController, value: number): void {
  const intern = fx as unknown as MutableHordeInternals;
  for (const key of ALL_HORDE_CHANNELS) {
    intern[key] = value;
  }
}

function expectAllHordeChannels(
  fx: HordeSpecialFxController,
  expected: number,
  label: string,
): void {
  const intern = fx as unknown as MutableHordeInternals;
  for (const key of ALL_HORDE_CHANNELS) {
    expect(intern[key], `${label} [${key}]`).toBe(expected);
    if (expected === 0) {
      expect(Object.is(intern[key], 0), `${label} [${key}] must be +0 (not -0)`).toBe(true);
    }
  }
}

describe('R131-7 [P2]: KnockbackAfterimagePool fail-closed brightCooldownMs self-heal (ceiling 340ms)', () => {
  it('1A. recordKnockback fails closed on NaN/-10/±Infinity/9999 (blocking same-tick brightBurstTick co-burst bypass), normalizes -0, and recovers after 340ms', () => {
    for (const badVal of ALL_CORRUPT_VALUES) {
      // Without tick
      const pNoTick = new KnockbackAfterimagePool();
      (pNoTick as unknown as MutableKnockbackInternals).brightCooldownMs = badVal;
      expect(pNoTick.recordKnockback(makeValidKnockback(undefined))).toBe(true);
      expect(
        pNoTick.getActiveSnapshots()[0]!.bright,
        `knockback no-tick bad=${badVal} must be dim`,
      ).toBe(false);
      expect(
        pNoTick.brightCooldownRemainingMs,
        `knockback no-tick bad=${badVal} healed to 340`,
      ).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);

      // Timed 340ms recovery restores bright eligibility
      pNoTick.tickBrightCooldown(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
      expect(Object.is(pNoTick.brightCooldownRemainingMs, 0)).toBe(true);
      expect(pNoTick.recordKnockback(makeValidKnockback(undefined, 10))).toBe(true);
      const snapsAfterRecover = pNoTick.getActiveSnapshots();
      expect(
        snapsAfterRecover[snapsAfterRecover.length - 1]!.bright,
        `knockback no-tick bad=${badVal} recovered after 340ms`,
      ).toBe(true);

      // Same-tick co-burst corruption bypass guard:
      // Tick 42 opens bright (setting brightBurstTick=42, brightBurstState=true), then brightCooldownMs is corrupted.
      const pCoBurst = new KnockbackAfterimagePool();
      expect(pCoBurst.recordKnockback(makeValidKnockback(42, 0))).toBe(true);
      expect(pCoBurst.getActiveSnapshots()[0]!.bright).toBe(true);

      const intern = pCoBurst as unknown as MutableKnockbackInternals;
      intern.brightCooldownMs = badVal;

      expect(pCoBurst.recordKnockback(makeValidKnockback(42, 20))).toBe(true);
      const snapSecond = pCoBurst.getActiveSnapshots().find((s) => s.fromX === 290)!;
      expect(
        snapSecond.bright,
        `knockback same-tick co-burst bad=${badVal} must NOT bypass to bright`,
      ).toBe(false);
      expect(
        pCoBurst.brightCooldownRemainingMs,
        `knockback same-tick co-burst bad=${badVal} healed to 340`,
      ).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
      expect(
        intern.brightBurstState,
        `knockback same-tick co-burst bad=${badVal} clears brightBurstState`,
      ).toBe(false);
    }

    // -0 normalizes cleanly and opens bright
    const pNegZero = new KnockbackAfterimagePool();
    (pNegZero as unknown as MutableKnockbackInternals).brightCooldownMs = -0;
    expect(pNegZero.recordKnockback(makeValidKnockback(5))).toBe(true);
    expect(pNegZero.getActiveSnapshots()[0]!.bright).toBe(true);
    expect(pNegZero.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
  });

  it('1B. tickBrightCooldown and update(0/dt, true) self-heal NaN/-10/±Infinity/9999, normalize -0 -> +0, and recover in 340ms', () => {
    for (const badVal of NONFINITE_OR_NEG) {
      const pTickZero = new KnockbackAfterimagePool();
      const internTZ = pTickZero as unknown as MutableKnockbackInternals;
      internTZ.brightCooldownMs = badVal;
      internTZ.brightBurstTick = 9;
      internTZ.brightBurstState = true;
      pTickZero.tickBrightCooldown(0);
      expect(pTickZero.brightCooldownRemainingMs, `tick(0) bad=${badVal}`).toBe(
        KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
      );
      expect(internTZ.brightBurstTick, `tick(0) bad=${badVal} clears brightBurstTick`).toBe(-1);

      const pTickDt = new KnockbackAfterimagePool();
      (pTickDt as unknown as MutableKnockbackInternals).brightCooldownMs = badVal;
      pTickDt.tickBrightCooldown(100);
      expect(pTickDt.brightCooldownRemainingMs, `tick(100) bad=${badVal} no-subtract heal`).toBe(
        KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
      );
      pTickDt.tickBrightCooldown(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
      expect(Object.is(pTickDt.brightCooldownRemainingMs, 0), `tick bad=${badVal} drained`).toBe(
        true,
      );

      const pUpdZero = new KnockbackAfterimagePool();
      const internUZ = pUpdZero as unknown as MutableKnockbackInternals;
      internUZ.brightCooldownMs = badVal;
      internUZ.brightBurstTick = 9;
      internUZ.brightBurstState = true;
      pUpdZero.update(0, true);
      expect(pUpdZero.brightCooldownRemainingMs, `update(0, true) bad=${badVal}`).toBe(
        KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
      );
      expect(internUZ.brightBurstTick, `update(0, true) bad=${badVal} clears brightBurstTick`).toBe(
        -1,
      );

      const pUpdDt = new KnockbackAfterimagePool();
      (pUpdDt as unknown as MutableKnockbackInternals).brightCooldownMs = badVal;
      pUpdDt.update(100, true);
      expect(pUpdDt.brightCooldownRemainingMs, `update(100, true) bad=${badVal} no-subtract`).toBe(
        KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
      );
      pUpdDt.update(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS, true);
      expect(Object.is(pUpdDt.brightCooldownRemainingMs, 0), `update bad=${badVal} drained`).toBe(
        true,
      );
    }

    // Over-ceiling 9999 clamps to 340 on dt=0 and drains to +0 in a single 340ms step
    const pCeilTick0 = new KnockbackAfterimagePool();
    (pCeilTick0 as unknown as MutableKnockbackInternals).brightCooldownMs = 9999;
    pCeilTick0.tickBrightCooldown(0);
    expect(pCeilTick0.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);

    const pCeilTick340 = new KnockbackAfterimagePool();
    (pCeilTick340 as unknown as MutableKnockbackInternals).brightCooldownMs = 9999;
    pCeilTick340.tickBrightCooldown(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
    expect(Object.is(pCeilTick340.brightCooldownRemainingMs, 0)).toBe(true);

    const pCeilUpd0 = new KnockbackAfterimagePool();
    (pCeilUpd0 as unknown as MutableKnockbackInternals).brightCooldownMs = 9999;
    pCeilUpd0.update(0, true);
    expect(pCeilUpd0.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);

    const pCeilUpd340 = new KnockbackAfterimagePool();
    (pCeilUpd340 as unknown as MutableKnockbackInternals).brightCooldownMs = 9999;
    pCeilUpd340.update(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS, true);
    expect(Object.is(pCeilUpd340.brightCooldownRemainingMs, 0)).toBe(true);

    // -0 normalizes to +0 on tickBrightCooldown(0) and update(0, true)
    const pNegZTick = new KnockbackAfterimagePool();
    (pNegZTick as unknown as MutableKnockbackInternals).brightCooldownMs = -0;
    pNegZTick.tickBrightCooldown(0);
    expect(Object.is(pNegZTick.brightCooldownRemainingMs, 0)).toBe(true);

    const pNegZUpd = new KnockbackAfterimagePool();
    (pNegZUpd as unknown as MutableKnockbackInternals).brightCooldownMs = -0;
    pNegZUpd.update(0, true);
    expect(Object.is(pNegZUpd.brightCooldownRemainingMs, 0)).toBe(true);
  });

  it('1C. notifyExternalBrightBurst and reset(true)/reset(false) self-heal corrupted state while preserving clean-0 and reset(false) contracts', () => {
    for (const badVal of ALL_CORRUPT_VALUES) {
      const pNotifyValid = new KnockbackAfterimagePool();
      const internNV = pNotifyValid as unknown as MutableKnockbackInternals;
      internNV.brightCooldownMs = badVal;
      internNV.brightBurstTick = 7;
      internNV.brightBurstState = true;
      pNotifyValid.notifyExternalBrightBurst(100);
      expect(pNotifyValid.brightCooldownRemainingMs, `notify(100) bad=${badVal}`).toBe(
        KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
      );
      expect(internNV.brightBurstTick).toBe(-1);

      const pNotifyBad = new KnockbackAfterimagePool();
      const internNB = pNotifyBad as unknown as MutableKnockbackInternals;
      internNB.brightCooldownMs = badVal;
      internNB.brightBurstTick = 7;
      internNB.brightBurstState = true;
      pNotifyBad.notifyExternalBrightBurst(Number.NaN);
      expect(pNotifyBad.brightCooldownRemainingMs, `notify(NaN) bad=${badVal}`).toBe(
        KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
      );
      expect(internNB.brightBurstTick).toBe(-1);

      const pResetTrue = new KnockbackAfterimagePool();
      (pResetTrue as unknown as MutableKnockbackInternals).brightCooldownMs = badVal;
      pResetTrue.reset(true);
      expect(pResetTrue.brightCooldownRemainingMs, `reset(true) bad=${badVal}`).toBe(
        KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
      );

      const pResetFalse = new KnockbackAfterimagePool();
      (pResetFalse as unknown as MutableKnockbackInternals).brightCooldownMs = badVal;
      pResetFalse.reset(false);
      expect(Object.is(pResetFalse.brightCooldownRemainingMs, 0), `reset(false) bad=${badVal}`).toBe(
        true,
      );
    }

    // -0 normalization on notifyExternalBrightBurst(NaN) and reset(true)
    const pNegZNotify = new KnockbackAfterimagePool();
    (pNegZNotify as unknown as MutableKnockbackInternals).brightCooldownMs = -0;
    pNegZNotify.notifyExternalBrightBurst(Number.NaN);
    expect(Object.is(pNegZNotify.brightCooldownRemainingMs, 0)).toBe(true);

    const pNegZReset = new KnockbackAfterimagePool();
    (pNegZReset as unknown as MutableKnockbackInternals).brightCooldownMs = -0;
    pNegZReset.reset(true);
    expect(Object.is(pNegZReset.brightCooldownRemainingMs, 0)).toBe(true);

    // Clean 0 + invalid inputs stays +0; valid [0, 340] preserved on reset(true); non-boolean 'true' resets to 0
    const pClean = new KnockbackAfterimagePool();
    for (const badIn of INVALID_EXTERNAL_INPUTS) {
      pClean.notifyExternalBrightBurst(badIn);
      expect(Object.is(pClean.brightCooldownRemainingMs, 0)).toBe(true);
    }
    pClean.notifyExternalBrightBurst(170);
    pClean.reset(true);
    expect(pClean.brightCooldownRemainingMs).toBe(170);
    pClean.reset('true' as unknown as boolean);
    expect(Object.is(pClean.brightCooldownRemainingMs, 0)).toBe(true);
  });
});

describe('R131-7 [P2]: OverheatRecoveryFxController fail-closed brightCooldownMs self-heal (ceiling 340ms)', () => {
  it('2A. trigger fails closed on NaN/-10/±Infinity/9999, normalizes -0, and recovers bright after 340ms', () => {
    for (const badVal of ALL_CORRUPT_VALUES) {
      const ctrl = new OverheatRecoveryFxController();
      (ctrl as unknown as MutableOverheatInternals).brightCooldownMs = badVal;
      expect(
        ctrl.hasActiveBrightCooldown(),
        `overheat hasActiveBrightCooldown bad=${badVal}`,
      ).toBe(true);

      expect(ctrl.trigger(makeValidOverheatInput())).toBe(true);
      expect(ctrl.getSnapshot()!.bright, `overheat trigger bad=${badVal} must be dim`).toBe(false);
      expect(
        ctrl.getBrightCooldownRemainingMs(),
        `overheat trigger bad=${badVal} healed to 340`,
      ).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);

      // Timed 340ms recovery restores bright eligibility
      ctrl.tickBrightCooldown(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
      expect(Object.is(ctrl.getBrightCooldownRemainingMs(), 0)).toBe(true);
      expect(ctrl.hasActiveBrightCooldown()).toBe(false);
      expect(ctrl.trigger(makeValidOverheatInput())).toBe(true);
      expect(ctrl.getSnapshot()!.bright, `overheat trigger bad=${badVal} recovered`).toBe(true);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    }

    // -0 normalizes cleanly and opens bright
    const ctrlNegZero = new OverheatRecoveryFxController();
    (ctrlNegZero as unknown as MutableOverheatInternals).brightCooldownMs = -0;
    expect(ctrlNegZero.hasActiveBrightCooldown()).toBe(false);
    expect(ctrlNegZero.trigger(makeValidOverheatInput())).toBe(true);
    expect(ctrlNegZero.getSnapshot()!.bright).toBe(true);
    expect(ctrlNegZero.getBrightCooldownRemainingMs()).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
  });

  it('2B. tickBrightCooldown and update(0/dt, true) self-heal NaN/-10/±Infinity/9999, normalize -0 -> +0, and recover in 340ms', () => {
    for (const badVal of NONFINITE_OR_NEG) {
      const cTick0 = new OverheatRecoveryFxController();
      (cTick0 as unknown as MutableOverheatInternals).brightCooldownMs = badVal;
      cTick0.tickBrightCooldown(0);
      expect(cTick0.getBrightCooldownRemainingMs(), `overheat tick(0) bad=${badVal}`).toBe(
        OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
      );

      const cTickDt = new OverheatRecoveryFxController();
      (cTickDt as unknown as MutableOverheatInternals).brightCooldownMs = badVal;
      cTickDt.tickBrightCooldown(100);
      expect(
        cTickDt.getBrightCooldownRemainingMs(),
        `overheat tick(100) bad=${badVal} no-subtract`,
      ).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
      cTickDt.tickBrightCooldown(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
      expect(Object.is(cTickDt.getBrightCooldownRemainingMs(), 0)).toBe(true);

      const cUpd0 = new OverheatRecoveryFxController();
      (cUpd0 as unknown as MutableOverheatInternals).brightCooldownMs = badVal;
      cUpd0.update(0, true);
      expect(cUpd0.getBrightCooldownRemainingMs(), `overheat update(0, true) bad=${badVal}`).toBe(
        OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
      );

      const cUpdDt = new OverheatRecoveryFxController();
      (cUpdDt as unknown as MutableOverheatInternals).brightCooldownMs = badVal;
      cUpdDt.update(100, true);
      expect(
        cUpdDt.getBrightCooldownRemainingMs(),
        `overheat update(100, true) bad=${badVal} no-subtract`,
      ).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
      cUpdDt.update(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS, true);
      expect(Object.is(cUpdDt.getBrightCooldownRemainingMs(), 0)).toBe(true);
    }

    // Over-ceiling 9999 clamps to 340 on dt=0 and drains to +0 in 340ms
    const cCeilTick0 = new OverheatRecoveryFxController();
    (cCeilTick0 as unknown as MutableOverheatInternals).brightCooldownMs = 9999;
    cCeilTick0.tickBrightCooldown(0);
    expect(cCeilTick0.getBrightCooldownRemainingMs()).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);

    const cCeilTick340 = new OverheatRecoveryFxController();
    (cCeilTick340 as unknown as MutableOverheatInternals).brightCooldownMs = 9999;
    cCeilTick340.tickBrightCooldown(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    expect(Object.is(cCeilTick340.getBrightCooldownRemainingMs(), 0)).toBe(true);

    const cCeilUpd0 = new OverheatRecoveryFxController();
    (cCeilUpd0 as unknown as MutableOverheatInternals).brightCooldownMs = 9999;
    cCeilUpd0.update(0, true);
    expect(cCeilUpd0.getBrightCooldownRemainingMs()).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);

    const cCeilUpd340 = new OverheatRecoveryFxController();
    (cCeilUpd340 as unknown as MutableOverheatInternals).brightCooldownMs = 9999;
    cCeilUpd340.update(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS, true);
    expect(Object.is(cCeilUpd340.getBrightCooldownRemainingMs(), 0)).toBe(true);

    // -0 normalizes to +0 on tickBrightCooldown(0) and update(0, true)
    const cNegZTick = new OverheatRecoveryFxController();
    (cNegZTick as unknown as MutableOverheatInternals).brightCooldownMs = -0;
    cNegZTick.tickBrightCooldown(0);
    expect(Object.is(cNegZTick.getBrightCooldownRemainingMs(), 0)).toBe(true);

    const cNegZUpd = new OverheatRecoveryFxController();
    (cNegZUpd as unknown as MutableOverheatInternals).brightCooldownMs = -0;
    cNegZUpd.update(0, true);
    expect(Object.is(cNegZUpd.getBrightCooldownRemainingMs(), 0)).toBe(true);
  });

  it('2C. notifyExternalBrightBurst and reset(true)/reset(false) self-heal corrupted state while preserving clean-0 and strict-boolean reset contracts', () => {
    for (const badVal of ALL_CORRUPT_VALUES) {
      const cNotifyValid = new OverheatRecoveryFxController();
      (cNotifyValid as unknown as MutableOverheatInternals).brightCooldownMs = badVal;
      cNotifyValid.notifyExternalBrightBurst(100);
      expect(cNotifyValid.getBrightCooldownRemainingMs(), `overheat notify(100) bad=${badVal}`).toBe(
        OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
      );

      const cNotifyBad = new OverheatRecoveryFxController();
      (cNotifyBad as unknown as MutableOverheatInternals).brightCooldownMs = badVal;
      cNotifyBad.notifyExternalBrightBurst(Number.NaN);
      expect(cNotifyBad.getBrightCooldownRemainingMs(), `overheat notify(NaN) bad=${badVal}`).toBe(
        OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
      );

      const cResetTrue = new OverheatRecoveryFxController();
      (cResetTrue as unknown as MutableOverheatInternals).brightCooldownMs = badVal;
      cResetTrue.reset(true);
      expect(cResetTrue.getBrightCooldownRemainingMs(), `overheat reset(true) bad=${badVal}`).toBe(
        OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
      );

      const cResetFalse = new OverheatRecoveryFxController();
      (cResetFalse as unknown as MutableOverheatInternals).brightCooldownMs = badVal;
      cResetFalse.reset(false);
      expect(
        Object.is(cResetFalse.getBrightCooldownRemainingMs(), 0),
        `overheat reset(false) bad=${badVal}`,
      ).toBe(true);
    }

    // -0 normalization on notifyExternalBrightBurst(NaN) and reset(true)
    const cNegZNotify = new OverheatRecoveryFxController();
    (cNegZNotify as unknown as MutableOverheatInternals).brightCooldownMs = -0;
    cNegZNotify.notifyExternalBrightBurst(Number.NaN);
    expect(Object.is(cNegZNotify.getBrightCooldownRemainingMs(), 0)).toBe(true);

    const cNegZReset = new OverheatRecoveryFxController();
    (cNegZReset as unknown as MutableOverheatInternals).brightCooldownMs = -0;
    cNegZReset.reset(true);
    expect(Object.is(cNegZReset.getBrightCooldownRemainingMs(), 0)).toBe(true);

    // Clean 0 + invalid inputs stays +0; valid [0, 340] preserved on reset(true); non-boolean 'true' resets to 0
    const cClean = new OverheatRecoveryFxController();
    for (const badIn of INVALID_EXTERNAL_INPUTS) {
      cClean.notifyExternalBrightBurst(badIn);
      expect(Object.is(cClean.getBrightCooldownRemainingMs(), 0)).toBe(true);
    }
    cClean.notifyExternalBrightBurst(170);
    cClean.reset(true);
    expect(cClean.getBrightCooldownRemainingMs()).toBe(170);
    cClean.reset('true' as unknown as boolean);
    expect(Object.is(cClean.getBrightCooldownRemainingMs(), 0)).toBe(true);
  });
});

describe('R131-7 [P2]: HordeSpecialFxController fail-closed 6-channel bright cooldown self-heal (ceiling 340ms)', () => {
  it('3A. all 4 triggers (spit/split/volatile/enrage) fail closed when global, external, or per-effect channel is NaN/-10/±Infinity/9999, block same-tick & impactBright corruption bypass, normalize -0, and recover in 340ms', () => {
    const effectSpecs: readonly {
      readonly name: string;
      readonly perEffectKey: HordeCooldownKey;
      readonly triggerAndReadBright: (fx: HordeSpecialFxController) => boolean;
    }[] = [
      {
        name: 'spit',
        perEffectKey: 'spitBrightCdMs',
        triggerAndReadBright: (fx) => {
          fx.triggerSpitterAttack(200, 180, 270, 620, FLASH_ON_A11Y, 'acid');
          const view = fx.getActiveSpitsView();
          return view[view.length - 1]!.bright;
        },
      },
      {
        name: 'split',
        perEffectKey: 'splitBrightCdMs',
        triggerAndReadBright: (fx) => {
          fx.triggerSplitterRupture(270, 340, 16, FLASH_ON_A11Y, 3);
          return fx.getLastTriggeredSplitBurst()!.bright;
        },
      },
      {
        name: 'volatile',
        perEffectKey: 'volatileBrightCdMs',
        triggerAndReadBright: (fx) => {
          fx.triggerVolatileDetonation(270, 380, 16, FLASH_ON_A11Y, 12);
          const view = fx.getActiveVolatileDetonationsView();
          return view[view.length - 1]!.bright;
        },
      },
      {
        name: 'enrage',
        perEffectKey: 'enrageBrightCdMs',
        triggerAndReadBright: (fx) => {
          fx.triggerEnrageIgnition(270, 360, 18, FLASH_ON_A11Y);
          const view = fx.getActiveEnrageIgnitionsView();
          return view[view.length - 1]!.bright;
        },
      },
    ];

    for (const spec of effectSpecs) {
      const relevantKeys: readonly HordeCooldownKey[] = [
        'globalBrightCooldownMs',
        'externalBrightCooldownMs',
        spec.perEffectKey,
      ];
      for (const channelKey of relevantKeys) {
        for (const badVal of ALL_CORRUPT_VALUES) {
          const fx = new HordeSpecialFxController();
          const intern = fx as unknown as MutableHordeInternals;
          intern[channelKey] = badVal;
          expect(
            fx.hasActiveBrightCooldown(),
            `${spec.name} ${channelKey}=${badVal} hasActiveBrightCooldown`,
          ).toBe(true);

          const bright = spec.triggerAndReadBright(fx);
          expect(bright, `${spec.name} ${channelKey}=${badVal} must be dim`).toBe(false);
          expect(intern[channelKey], `${spec.name} ${channelKey}=${badVal} healed to 340`).toBe(
            HORDE_BRIGHT_COOLDOWN_MS,
          );

          // Timed 340ms recovery restores bright eligibility
          fx.tickBrightCooldowns(HORDE_BRIGHT_COOLDOWN_MS);
          expect(Object.is(intern[channelKey], 0)).toBe(true);
          const brightAfter = spec.triggerAndReadBright(fx);
          expect(brightAfter, `${spec.name} ${channelKey}=${badVal} recovered after 340ms`).toBe(
            true,
          );
        }
      }
    }

    // Same-tick co-burst corruption bypass guard:
    // Spit opens bright at clockMs=0 (globalBrightBurstClockMs=0), then global/external is corrupted.
    for (const key of ['globalBrightCooldownMs', 'externalBrightCooldownMs'] as const) {
      for (const badVal of ALL_CORRUPT_VALUES) {
        const fx = new HordeSpecialFxController();
        fx.triggerSpitterAttack(200, 180, 270, 620, FLASH_ON_A11Y, 'acid');
        expect(fx.getActiveSpitsView()[0]!.bright).toBe(true);

        const intern = fx as unknown as MutableHordeInternals;
        intern[key] = badVal;

        fx.triggerVolatileDetonation(270, 380, 16, FLASH_ON_A11Y, 12);
        expect(
          fx.getActiveVolatileDetonationsView()[0]!.bright,
          `same-tick co-burst ${key}=${badVal} must NOT bypass to bright`,
        ).toBe(false);
        expect(intern[key], `same-tick co-burst ${key}=${badVal} healed to 340`).toBe(
          HORDE_BRIGHT_COOLDOWN_MS,
        );
      }
    }

    // impactBright fail-closed guard when externalBrightCooldownMs is corrupted while tickCooldowns=false
    for (const badVal of ALL_CORRUPT_VALUES) {
      const fx = new HordeSpecialFxController();
      fx.triggerSpitterAttack(200, 180, 270, 620, FLASH_ON_A11Y, 'acid');
      const intern = fx as unknown as MutableHordeInternals;
      intern.externalBrightCooldownMs = badVal;
      fx.update(ACID_SPIT_TRAVEL_MS * 0.9, FLASH_ON_A11Y, false);
      expect(
        fx.getActiveSpitsView()[0]!.impactBright,
        `impactBright external=${badVal} must be false`,
      ).toBe(false);
      expect(intern.externalBrightCooldownMs, `impactBright external=${badVal} healed`).toBe(
        HORDE_BRIGHT_COOLDOWN_MS,
      );
    }

    // -0 on all 6 channels normalizes cleanly and permits bright trigger
    const fxNegZ = new HordeSpecialFxController();
    setAllHordeChannels(fxNegZ, -0);
    expect(fxNegZ.hasActiveBrightCooldown()).toBe(false);
    fxNegZ.triggerVolatileDetonation(270, 380, 16, FLASH_ON_A11Y, 12);
    expect(fxNegZ.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);
    const internNegZ = fxNegZ as unknown as MutableHordeInternals;
    expect(internNegZ.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
    expect(internNegZ.volatileBrightCdMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
    expect(Object.is(internNegZ.externalBrightCooldownMs, 0)).toBe(true);
  });

  it('3B. tickBrightCooldowns and update(0/dt, a11y, true) self-heal all 6 channels across NaN/-10/±Infinity/9999, normalize -0 -> +0, and recover in 340ms', () => {
    for (const badVal of NONFINITE_OR_NEG) {
      const fxTick0 = new HordeSpecialFxController();
      setAllHordeChannels(fxTick0, badVal);
      fxTick0.tickBrightCooldowns(0);
      expectAllHordeChannels(fxTick0, HORDE_BRIGHT_COOLDOWN_MS, `tick(0) bad=${badVal}`);

      const fxTickDt = new HordeSpecialFxController();
      setAllHordeChannels(fxTickDt, badVal);
      fxTickDt.tickBrightCooldowns(100);
      expectAllHordeChannels(
        fxTickDt,
        HORDE_BRIGHT_COOLDOWN_MS,
        `tick(100) bad=${badVal} no-subtract`,
      );
      fxTickDt.tickBrightCooldowns(HORDE_BRIGHT_COOLDOWN_MS);
      expectAllHordeChannels(fxTickDt, 0, `tick bad=${badVal} drained`);

      const fxUpd0 = new HordeSpecialFxController();
      setAllHordeChannels(fxUpd0, badVal);
      fxUpd0.update(0, FLASH_ON_A11Y, true);
      expectAllHordeChannels(fxUpd0, HORDE_BRIGHT_COOLDOWN_MS, `update(0, true) bad=${badVal}`);

      const fxUpdDt = new HordeSpecialFxController();
      setAllHordeChannels(fxUpdDt, badVal);
      fxUpdDt.update(100, FLASH_ON_A11Y, true);
      expectAllHordeChannels(
        fxUpdDt,
        HORDE_BRIGHT_COOLDOWN_MS,
        `update(100, true) bad=${badVal} no-subtract`,
      );
      fxUpdDt.update(HORDE_BRIGHT_COOLDOWN_MS, FLASH_ON_A11Y, true);
      expectAllHordeChannels(fxUpdDt, 0, `update bad=${badVal} drained`);
    }

    // Over-ceiling 9999 clamps to 340 on dt=0 and drains all 6 channels to +0 in 340ms
    const fxCeilTick0 = new HordeSpecialFxController();
    setAllHordeChannels(fxCeilTick0, 9999);
    fxCeilTick0.tickBrightCooldowns(0);
    expectAllHordeChannels(fxCeilTick0, HORDE_BRIGHT_COOLDOWN_MS, 'tick(0) 9999');

    const fxCeilTick340 = new HordeSpecialFxController();
    setAllHordeChannels(fxCeilTick340, 9999);
    fxCeilTick340.tickBrightCooldowns(HORDE_BRIGHT_COOLDOWN_MS);
    expectAllHordeChannels(fxCeilTick340, 0, 'tick(340) 9999');

    const fxCeilUpd0 = new HordeSpecialFxController();
    setAllHordeChannels(fxCeilUpd0, 9999);
    fxCeilUpd0.update(0, FLASH_ON_A11Y, true);
    expectAllHordeChannels(fxCeilUpd0, HORDE_BRIGHT_COOLDOWN_MS, 'update(0, true) 9999');

    const fxCeilUpd340 = new HordeSpecialFxController();
    setAllHordeChannels(fxCeilUpd340, 9999);
    fxCeilUpd340.update(HORDE_BRIGHT_COOLDOWN_MS, FLASH_ON_A11Y, true);
    expectAllHordeChannels(fxCeilUpd340, 0, 'update(340, true) 9999');

    // -0 normalizes to +0 across all 6 channels
    const fxNegZTick = new HordeSpecialFxController();
    setAllHordeChannels(fxNegZTick, -0);
    fxNegZTick.tickBrightCooldowns(0);
    expectAllHordeChannels(fxNegZTick, 0, 'tick(0) -0');

    const fxNegZUpd = new HordeSpecialFxController();
    setAllHordeChannels(fxNegZUpd, -0);
    fxNegZUpd.update(0, FLASH_ON_A11Y, true);
    expectAllHordeChannels(fxNegZUpd, 0, 'update(0, true) -0');
  });

  it('3C. notifyExternalBrightBurst and reset(true)/reset(false) self-heal all 6 channels while preserving R76 clean-0/monotonic and R68 reset(false) contracts', () => {
    for (const badVal of ALL_CORRUPT_VALUES) {
      const fxNotifyValid = new HordeSpecialFxController();
      setAllHordeChannels(fxNotifyValid, badVal);
      fxNotifyValid.notifyExternalBrightBurst(100);
      expectAllHordeChannels(
        fxNotifyValid,
        HORDE_BRIGHT_COOLDOWN_MS,
        `horde notify(100) bad=${badVal}`,
      );

      const fxNotifyBad = new HordeSpecialFxController();
      setAllHordeChannels(fxNotifyBad, badVal);
      fxNotifyBad.notifyExternalBrightBurst(Number.NaN);
      expectAllHordeChannels(
        fxNotifyBad,
        HORDE_BRIGHT_COOLDOWN_MS,
        `horde notify(NaN) bad=${badVal}`,
      );

      const fxResetTrue = new HordeSpecialFxController();
      setAllHordeChannels(fxResetTrue, badVal);
      fxResetTrue.reset(true);
      expectAllHordeChannels(
        fxResetTrue,
        HORDE_BRIGHT_COOLDOWN_MS,
        `horde reset(true) bad=${badVal}`,
      );

      const fxResetFalse = new HordeSpecialFxController();
      setAllHordeChannels(fxResetFalse, badVal);
      fxResetFalse.reset(false);
      expectAllHordeChannels(fxResetFalse, 0, `horde reset(false) bad=${badVal}`);
      expect(fxResetFalse.hasActiveBrightCooldown()).toBe(false);
    }

    // -0 normalization across all 6 channels on notifyExternalBrightBurst(NaN) and reset(true)
    const fxNegZNotify = new HordeSpecialFxController();
    setAllHordeChannels(fxNegZNotify, -0);
    fxNegZNotify.notifyExternalBrightBurst(Number.NaN);
    expectAllHordeChannels(fxNegZNotify, 0, 'horde notify(NaN) -0');

    const fxNegZReset = new HordeSpecialFxController();
    setAllHordeChannels(fxNegZReset, -0);
    fxNegZReset.reset(true);
    expectAllHordeChannels(fxNegZReset, 0, 'horde reset(true) -0');

    // Clean 0 + invalid inputs stays +0 (R76 contract); valid [0, 340] preserved on reset(true); non-boolean 'true' resets to 0
    const fxClean = new HordeSpecialFxController();
    for (const badIn of INVALID_EXTERNAL_INPUTS) {
      fxClean.notifyExternalBrightBurst(badIn);
      expectAllHordeChannels(fxClean, 0, `horde clean notify(${badIn})`);
      expect(fxClean.hasActiveBrightCooldown()).toBe(false);
    }
    setAllHordeChannels(fxClean, 170);
    fxClean.reset(true);
    expectAllHordeChannels(fxClean, 170, 'horde reset(true) preserves 170');
    fxClean.reset('true' as unknown as boolean);
    expectAllHordeChannels(fxClean, 0, 'horde reset("true") fails closed to 0');
    expect(fxClean.hasActiveBrightCooldown()).toBe(false);
  });
});
