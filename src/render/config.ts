export interface AccessibilitySettings {
  readonly shakeEnabled: boolean;
  readonly shakeIntensity: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
}

export interface HitFlashConfig {
  readonly softDurationMs: number;
  readonly hardDurationMs: number;
  readonly armorMitigatedHardnessFloor: number;
  readonly maxAlpha: number;
  readonly nonFlashCueAlpha: number;
}

export interface HitstopConfig {
  readonly enabled: boolean;
  readonly scale: number;
  readonly minMs: number;
  readonly maxMs: number;
  readonly normalMs: number;
  readonly armoredMs: number;
  readonly critMs: number;
  readonly killMs: number;
  readonly bossKillMs: number;
  readonly normalCooldownMs: number;
  readonly priorityCooldownMs: number;
  readonly maxFrozenMsPerSec?: number | undefined;
}

export interface DamageNumberTierConfig {
  readonly fontSizePx: number;
  readonly risePx: number;
  readonly lifetimeMs: number;
  readonly popScaleStart: number;
  readonly popDurationMs: number;
}

export interface DamageNumbersConfig {
  readonly maxActive: number;
  readonly jitterX: number;
  readonly jitterY: number;
  readonly minSpacingX: number;
  readonly minSpacingY: number;
  readonly fadeOutStartRatio: number;
  readonly critBadge: string;
  readonly handoffEnabled: boolean;
  readonly normal: DamageNumberTierConfig;
  readonly armored: DamageNumberTierConfig;
  readonly crit: DamageNumberTierConfig;
}

export interface DamageNumberHandoffParams {
  readonly hitstopMs: number;
  readonly flashDurationMs: number;
  readonly flashEnabled: boolean;
  readonly isCrit: boolean;
  readonly armorMitigated: boolean;
  readonly handoffEnabled?: boolean | undefined;
}

export interface ScreenShakeConfig {
  readonly decayPerSec: number;
  readonly normalMaxOffsetPx: number;
  readonly heavyMaxOffsetPx: number;
  readonly maxRotationRad: number;
  readonly directionalBias: number;
  readonly heavyTraumaThreshold: number;
  readonly fireTrauma: number;
  readonly hitTrauma: number;
  readonly critTrauma: number;
  readonly killTrauma: number;
  readonly bossKillTrauma: number;
  readonly turretHitTrauma: number;
}

export interface ParticleBudgetConfig {
  readonly maxParticles: number;
  readonly muzzleSparksCount: number;
  readonly hitSparksNormal: number;
  readonly hitSparksArmored: number;
  readonly hitSparksCrit: number;
  readonly killRingLifetimeMs: number;
  readonly killShardsCount: number;
  readonly killShardsBossCount: number;
  readonly killShardsLifetimeMs: number;
  readonly overPenTrailLifetimeMs: number;
}

export interface FeelConfig {
  readonly hitFlash: HitFlashConfig;
  readonly hitstop: HitstopConfig;
  readonly damageNumbers: DamageNumbersConfig;
  readonly screenShake: ScreenShakeConfig;
  readonly particles: ParticleBudgetConfig;
}

export interface PartialFeelConfig {
  readonly hitFlash?: Partial<HitFlashConfig> | undefined;
  readonly hitstop?: Partial<HitstopConfig> | undefined;
  readonly damageNumbers?:
    | (Partial<Omit<DamageNumbersConfig, 'normal' | 'armored' | 'crit'>> & {
        readonly normal?: Partial<DamageNumberTierConfig> | undefined;
        readonly armored?: Partial<DamageNumberTierConfig> | undefined;
        readonly crit?: Partial<DamageNumberTierConfig> | undefined;
      })
    | undefined;
  readonly screenShake?: Partial<ScreenShakeConfig> | undefined;
  readonly particles?: Partial<ParticleBudgetConfig> | undefined;
}

export const DEFAULT_ACCESSIBILITY: AccessibilitySettings = {
  shakeEnabled: true,
  shakeIntensity: 1,
  flashEnabled: true,
  flashIntensity: 1,
};

export const DEFAULT_FEEL_CONFIG: FeelConfig = {
  hitFlash: {
    softDurationMs: 100,
    hardDurationMs: 32,
    armorMitigatedHardnessFloor: 0.85,
    maxAlpha: 0.94,
    nonFlashCueAlpha: 0.72,
  },
  hitstop: {
    enabled: true,
    scale: 1,
    minMs: 30,
    maxMs: 60,
    normalMs: 32,
    armoredMs: 30,
    critMs: 48,
    killMs: 56,
    bossKillMs: 60,
    normalCooldownMs: 90,
    priorityCooldownMs: 45,
    maxFrozenMsPerSec: 135,
  },
  damageNumbers: {
    maxActive: 64,
    jitterX: 18,
    jitterY: 10,
    minSpacingX: 36,
    minSpacingY: 26,
    fadeOutStartRatio: 0.71,
    critBadge: '',
    handoffEnabled: true,
    normal: {
      fontSizePx: 26,
      risePx: 44,
      lifetimeMs: 680,
      popScaleStart: 1.24,
      popDurationMs: 85,
    },
    armored: {
      fontSizePx: 20,
      risePx: 30,
      lifetimeMs: 540,
      popScaleStart: 1,
      popDurationMs: 0,
    },
    crit: {
      fontSizePx: 28,
      risePx: 44,
      lifetimeMs: 720,
      popScaleStart: 1.28,
      popDurationMs: 120,
    },
  },
  screenShake: {
    decayPerSec: 3.8,
    normalMaxOffsetPx: 5.0,
    heavyMaxOffsetPx: 6.5,
    maxRotationRad: 0.003,
    directionalBias: 0.45,
    heavyTraumaThreshold: 0.72,
    fireTrauma: 0,
    hitTrauma: 0,
    critTrauma: 0.34,
    killTrauma: 0.42,
    bossKillTrauma: 0.85,
    turretHitTrauma: 0.7,
  },
  particles: {
    maxParticles: 80,
    muzzleSparksCount: 2,
    hitSparksNormal: 3,
    hitSparksArmored: 2,
    hitSparksCrit: 4,
    killRingLifetimeMs: 160,
    killShardsCount: 5,
    killShardsBossCount: 6,
    killShardsLifetimeMs: 240,
    overPenTrailLifetimeMs: 110,
  },
};

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) {
    return min;
  }
  if (value <= min) {
    return min;
  }
  if (value >= max) {
    return max;
  }
  return value;
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function sanitizeDtMs(dtMs: number): number {
  if (!Number.isFinite(dtMs) || dtMs <= 0) {
    return 0;
  }
  return dtMs;
}

/** Upper bound for single-frame WCAG 2.1 SC 2.3.1 bright-flash cooldown advancement (prevents 1e308 bypass). */
export const MAX_SAFE_COOLDOWN_DT_MS = 1e6;

export function sanitizeCooldownDtMs(dtMs: number): number {
  if (!Number.isFinite(dtMs) || dtMs <= 0 || dtMs > MAX_SAFE_COOLDOWN_DT_MS) {
    return 0;
  }
  return dtMs;
}

/** Upper bound for periodic animation timestamps in ms (~31.7 years) before float64 trig phase collapse. */
export const MAX_SAFE_VISUAL_TIME_MS = 1e12;

export function sanitizeVisualTimeSec(timeMs: number | undefined): number {
  return timeMs !== undefined &&
    Number.isFinite(timeMs) &&
    Math.abs(timeMs) <= MAX_SAFE_VISUAL_TIME_MS
    ? timeMs * 0.001
    : 0;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function nonNegativeOr(value: number | undefined, fallback: number): number {
  const resolved = finiteOr(value, fallback);
  return resolved < 0 ? 0 : resolved;
}

function boundedNonNegativeOr(
  value: number | undefined,
  fallback: number,
  max: number,
): number {
  const resolved = nonNegativeOr(value, fallback);
  return resolved > max ? max : resolved;
}

export const MAX_DAMAGE_NUMBERS_ACTIVE = 512;
const MAX_PARTICLES_BUDGET = 4096;
const MAX_EVENT_PARTICLE_COUNT = 256;
const MAX_HITSTOP_DURATION_MS = 1000;
const MAX_HITSTOP_COOLDOWN_MS = 60_000;
const MAX_HITSTOP_FROZEN_MS_PER_SEC = 10_000;
const MAX_SCREEN_SHAKE_OFFSET_PX = 128;
const MAX_SCREEN_SHAKE_ROTATION_RAD = 1.0;
const MAX_SCREEN_SHAKE_DECAY_PER_SEC = 1000;
const MAX_HIT_FLASH_DURATION_MS = 60_000;
const MAX_DAMAGE_NUMBER_LIFETIME_MS = 60_000;
const MAX_DAMAGE_NUMBER_POP_DURATION_MS = 10_000;
const MAX_DAMAGE_NUMBER_OFFSET_PX = 1000;

function positiveIntOr(
  value: number | undefined,
  fallback: number,
  min = 1,
  max = Number.POSITIVE_INFINITY,
): number {
  const resolved = Math.floor(finiteOr(value, fallback));
  if (resolved < min) {
    return min;
  }
  return resolved > max ? max : resolved;
}

const MAX_SAFE_INTENSITY = 1e6;

export function resolveSafeIntensity01(enabled: boolean, raw: number): number {
  return enabled !== true || !Number.isFinite(raw) || raw <= 0 || raw > MAX_SAFE_INTENSITY
    ? 0
    : clamp01(raw);
}

function safeIntensity01(value: number): number {
  return resolveSafeIntensity01(true, value);
}

export function normalizeAccessibility(
  partial?: Partial<AccessibilitySettings>,
  base: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
): AccessibilitySettings {
  const baseShake = safeIntensity01(base.shakeIntensity);
  const baseFlash = safeIntensity01(base.flashIntensity);
  if (!partial) {
    return {
      shakeEnabled: base.shakeEnabled,
      shakeIntensity: baseShake,
      flashEnabled: base.flashEnabled,
      flashIntensity: baseFlash,
      ...(typeof base.reducedMotion === 'boolean' ? { reducedMotion: base.reducedMotion } : {}),
    };
  }
  const reducedMotion =
    typeof partial.reducedMotion === 'boolean'
      ? partial.reducedMotion
      : typeof base.reducedMotion === 'boolean'
        ? base.reducedMotion
        : undefined;
  return {
    shakeEnabled:
      typeof partial.shakeEnabled === 'boolean' ? partial.shakeEnabled : base.shakeEnabled,
    shakeIntensity:
      partial.shakeIntensity === undefined ? baseShake : safeIntensity01(partial.shakeIntensity),
    flashEnabled:
      typeof partial.flashEnabled === 'boolean' ? partial.flashEnabled : base.flashEnabled,
    flashIntensity:
      partial.flashIntensity === undefined ? baseFlash : safeIntensity01(partial.flashIntensity),
    ...(reducedMotion !== undefined ? { reducedMotion } : {}),
  };
}

function normalizeTierConfig(
  partial: Partial<DamageNumberTierConfig> | undefined,
  base: DamageNumberTierConfig,
): DamageNumberTierConfig {
  return {
    fontSizePx: Math.min(48, Math.max(8, Math.round(finiteOr(partial?.fontSizePx, base.fontSizePx)))),
    risePx: boundedNonNegativeOr(partial?.risePx, base.risePx, MAX_DAMAGE_NUMBER_OFFSET_PX),
    lifetimeMs: clamp(
      finiteOr(partial?.lifetimeMs, base.lifetimeMs),
      50,
      MAX_DAMAGE_NUMBER_LIFETIME_MS,
    ),
    popScaleStart: Math.min(2.5, Math.max(0.5, finiteOr(partial?.popScaleStart, base.popScaleStart))),
    popDurationMs: boundedNonNegativeOr(
      partial?.popDurationMs,
      base.popDurationMs,
      MAX_DAMAGE_NUMBER_POP_DURATION_MS,
    ),
  };
}

export function normalizeFeelConfig(
  partial?: PartialFeelConfig,
  base: FeelConfig = DEFAULT_FEEL_CONFIG,
): FeelConfig {
  const safePartial = partial != null && typeof partial === 'object' ? partial : undefined;
  const hf =
    safePartial?.hitFlash != null && typeof safePartial.hitFlash === 'object'
      ? safePartial.hitFlash
      : undefined;
  const hs =
    safePartial?.hitstop != null && typeof safePartial.hitstop === 'object'
      ? safePartial.hitstop
      : undefined;
  const dn =
    safePartial?.damageNumbers != null && typeof safePartial.damageNumbers === 'object'
      ? safePartial.damageNumbers
      : undefined;
  const ss =
    safePartial?.screenShake != null && typeof safePartial.screenShake === 'object'
      ? safePartial.screenShake
      : undefined;
  const pt =
    safePartial?.particles != null && typeof safePartial.particles === 'object'
      ? safePartial.particles
      : undefined;

  const softDurationMs = clamp(
    finiteOr(hf?.softDurationMs, base.hitFlash.softDurationMs),
    1,
    MAX_HIT_FLASH_DURATION_MS,
  );
  const hardDurationMs = Math.min(
    softDurationMs,
    clamp(
      finiteOr(hf?.hardDurationMs, base.hitFlash.hardDurationMs),
      1,
      MAX_HIT_FLASH_DURATION_MS,
    ),
  );
  const minMs = boundedNonNegativeOr(hs?.minMs, base.hitstop.minMs, MAX_HITSTOP_DURATION_MS);
  const maxMs = Math.max(
    minMs,
    boundedNonNegativeOr(hs?.maxMs, base.hitstop.maxMs, MAX_HITSTOP_DURATION_MS),
  );
  const baseHitstopScale = resolveSafeIntensity01(true, base.hitstop.scale);
  const baseMaxFrozenMsPerSec =
    base.hitstop.maxFrozenMsPerSec ?? DEFAULT_FEEL_CONFIG.hitstop.maxFrozenMsPerSec ?? 135;
  const maxFrozenMsPerSec =
    hs?.maxFrozenMsPerSec === Number.POSITIVE_INFINITY
      ? Number.POSITIVE_INFINITY
      : hs?.maxFrozenMsPerSec === undefined && baseMaxFrozenMsPerSec === Number.POSITIVE_INFINITY
        ? Number.POSITIVE_INFINITY
        : boundedNonNegativeOr(
            hs?.maxFrozenMsPerSec,
            baseMaxFrozenMsPerSec === Number.POSITIVE_INFINITY ? 135 : baseMaxFrozenMsPerSec,
            MAX_HITSTOP_FROZEN_MS_PER_SEC,
          );
  const normalMaxOffsetPx = boundedNonNegativeOr(
    ss?.normalMaxOffsetPx,
    base.screenShake.normalMaxOffsetPx,
    MAX_SCREEN_SHAKE_OFFSET_PX,
  );
  const heavyMaxOffsetPx = Math.max(
    normalMaxOffsetPx,
    boundedNonNegativeOr(
      ss?.heavyMaxOffsetPx,
      base.screenShake.heavyMaxOffsetPx,
      MAX_SCREEN_SHAKE_OFFSET_PX,
    ),
  );

  return {
    hitFlash: {
      softDurationMs,
      hardDurationMs,
      armorMitigatedHardnessFloor: clamp01(
        finiteOr(hf?.armorMitigatedHardnessFloor, base.hitFlash.armorMitigatedHardnessFloor),
      ),
      maxAlpha: clamp01(finiteOr(hf?.maxAlpha, base.hitFlash.maxAlpha)),
      nonFlashCueAlpha: clamp01(finiteOr(hf?.nonFlashCueAlpha, base.hitFlash.nonFlashCueAlpha)),
    },
    hitstop: {
      enabled: typeof hs?.enabled === 'boolean' ? hs.enabled : base.hitstop.enabled,
      scale: hs?.scale === undefined ? baseHitstopScale : resolveSafeIntensity01(true, hs.scale),
      minMs,
      maxMs,
      normalMs: boundedNonNegativeOr(hs?.normalMs, base.hitstop.normalMs, MAX_HITSTOP_DURATION_MS),
      armoredMs: boundedNonNegativeOr(
        hs?.armoredMs,
        base.hitstop.armoredMs,
        MAX_HITSTOP_DURATION_MS,
      ),
      critMs: boundedNonNegativeOr(hs?.critMs, base.hitstop.critMs, MAX_HITSTOP_DURATION_MS),
      killMs: boundedNonNegativeOr(hs?.killMs, base.hitstop.killMs, MAX_HITSTOP_DURATION_MS),
      bossKillMs: boundedNonNegativeOr(
        hs?.bossKillMs,
        base.hitstop.bossKillMs,
        MAX_HITSTOP_DURATION_MS,
      ),
      normalCooldownMs: boundedNonNegativeOr(
        hs?.normalCooldownMs,
        base.hitstop.normalCooldownMs,
        MAX_HITSTOP_COOLDOWN_MS,
      ),
      priorityCooldownMs: boundedNonNegativeOr(
        hs?.priorityCooldownMs,
        base.hitstop.priorityCooldownMs,
        MAX_HITSTOP_COOLDOWN_MS,
      ),
      maxFrozenMsPerSec,
    },
    damageNumbers: {
      maxActive: positiveIntOr(
        dn?.maxActive,
        base.damageNumbers.maxActive,
        1,
        MAX_DAMAGE_NUMBERS_ACTIVE,
      ),
      jitterX: boundedNonNegativeOr(
        dn?.jitterX,
        base.damageNumbers.jitterX,
        MAX_DAMAGE_NUMBER_OFFSET_PX,
      ),
      jitterY: boundedNonNegativeOr(
        dn?.jitterY,
        base.damageNumbers.jitterY,
        MAX_DAMAGE_NUMBER_OFFSET_PX,
      ),
      minSpacingX: boundedNonNegativeOr(
        dn?.minSpacingX,
        base.damageNumbers.minSpacingX,
        MAX_DAMAGE_NUMBER_OFFSET_PX,
      ),
      minSpacingY: boundedNonNegativeOr(
        dn?.minSpacingY,
        base.damageNumbers.minSpacingY,
        MAX_DAMAGE_NUMBER_OFFSET_PX,
      ),
      fadeOutStartRatio: clamp01(
        finiteOr(dn?.fadeOutStartRatio, base.damageNumbers.fadeOutStartRatio),
      ),
      critBadge: typeof dn?.critBadge === 'string' ? dn.critBadge : base.damageNumbers.critBadge,
      handoffEnabled:
        typeof dn?.handoffEnabled === 'boolean'
          ? dn.handoffEnabled
          : base.damageNumbers.handoffEnabled,
      normal: normalizeTierConfig(dn?.normal, base.damageNumbers.normal),
      armored: normalizeTierConfig(dn?.armored, base.damageNumbers.armored),
      crit: normalizeTierConfig(dn?.crit, base.damageNumbers.crit),
    },
    screenShake: {
      decayPerSec: boundedNonNegativeOr(
        ss?.decayPerSec,
        base.screenShake.decayPerSec,
        MAX_SCREEN_SHAKE_DECAY_PER_SEC,
      ),
      normalMaxOffsetPx,
      heavyMaxOffsetPx,
      maxRotationRad: boundedNonNegativeOr(
        ss?.maxRotationRad,
        base.screenShake.maxRotationRad,
        MAX_SCREEN_SHAKE_ROTATION_RAD,
      ),
      directionalBias: clamp01(finiteOr(ss?.directionalBias, base.screenShake.directionalBias)),
      heavyTraumaThreshold: clamp01(
        finiteOr(ss?.heavyTraumaThreshold, base.screenShake.heavyTraumaThreshold),
      ),
      fireTrauma: clamp01(finiteOr(ss?.fireTrauma, base.screenShake.fireTrauma)),
      hitTrauma: clamp01(finiteOr(ss?.hitTrauma, base.screenShake.hitTrauma)),
      critTrauma: clamp01(finiteOr(ss?.critTrauma, base.screenShake.critTrauma)),
      killTrauma: clamp01(finiteOr(ss?.killTrauma, base.screenShake.killTrauma)),
      bossKillTrauma: clamp01(finiteOr(ss?.bossKillTrauma, base.screenShake.bossKillTrauma)),
      turretHitTrauma: clamp01(finiteOr(ss?.turretHitTrauma, base.screenShake.turretHitTrauma)),
    },
    particles: {
      maxParticles: positiveIntOr(
        pt?.maxParticles,
        base.particles.maxParticles,
        1,
        MAX_PARTICLES_BUDGET,
      ),
      muzzleSparksCount: positiveIntOr(
        pt?.muzzleSparksCount,
        base.particles.muzzleSparksCount,
        0,
        MAX_EVENT_PARTICLE_COUNT,
      ),
      hitSparksNormal: positiveIntOr(
        pt?.hitSparksNormal,
        base.particles.hitSparksNormal,
        0,
        MAX_EVENT_PARTICLE_COUNT,
      ),
      hitSparksArmored: positiveIntOr(
        pt?.hitSparksArmored,
        base.particles.hitSparksArmored,
        0,
        MAX_EVENT_PARTICLE_COUNT,
      ),
      hitSparksCrit: positiveIntOr(
        pt?.hitSparksCrit,
        base.particles.hitSparksCrit,
        0,
        MAX_EVENT_PARTICLE_COUNT,
      ),
      killRingLifetimeMs: clamp(
        finiteOr(pt?.killRingLifetimeMs, base.particles.killRingLifetimeMs),
        16,
        60_000,
      ),
      killShardsCount: positiveIntOr(
        pt?.killShardsCount,
        base.particles.killShardsCount,
        0,
        MAX_EVENT_PARTICLE_COUNT,
      ),
      killShardsBossCount: positiveIntOr(
        pt?.killShardsBossCount,
        base.particles.killShardsBossCount,
        0,
        MAX_EVENT_PARTICLE_COUNT,
      ),
      killShardsLifetimeMs: clamp(
        finiteOr(pt?.killShardsLifetimeMs, base.particles.killShardsLifetimeMs),
        16,
        60_000,
      ),
      overPenTrailLifetimeMs: clamp(
        finiteOr(pt?.overPenTrailLifetimeMs, base.particles.overPenTrailLifetimeMs),
        16,
        60_000,
      ),
    },
  };
}

export function resolveHitFlashDurationMs(
  hardness: number,
  armorMitigated: boolean,
  config: FeelConfig | HitFlashConfig = DEFAULT_FEEL_CONFIG,
): number {
  const flashConfig = 'hitFlash' in config ? config.hitFlash : config;
  const softMs = Number.isFinite(flashConfig.softDurationMs)
    ? clamp(flashConfig.softDurationMs, 1, MAX_HIT_FLASH_DURATION_MS)
    : DEFAULT_FEEL_CONFIG.hitFlash.softDurationMs;
  const rawHardMs = Number.isFinite(flashConfig.hardDurationMs)
    ? clamp(flashConfig.hardDurationMs, 1, MAX_HIT_FLASH_DURATION_MS)
    : DEFAULT_FEEL_CONFIG.hitFlash.hardDurationMs;
  const hardMs = Math.min(softMs, rawHardMs);
  const floor = Number.isFinite(flashConfig.armorMitigatedHardnessFloor)
    ? clamp01(flashConfig.armorMitigatedHardnessFloor)
    : DEFAULT_FEEL_CONFIG.hitFlash.armorMitigatedHardnessFloor;
  const clampedHardness = clamp01(hardness);
  const effectiveHardness = armorMitigated ? Math.max(clampedHardness, floor) : clampedHardness;
  const raw = lerp(softMs, hardMs, effectiveHardness);
  return Math.max(1, Math.round(raw));
}

export function computeDamageNumberHandoffMs(params: DamageNumberHandoffParams): number {
  if (params.handoffEnabled === false) {
    return 0;
  }

  const safeHitstop =
    Number.isFinite(params.hitstopMs) && params.hitstopMs > 0 ? params.hitstopMs : 0;
  const safeFlash =
    params.flashEnabled && Number.isFinite(params.flashDurationMs) && params.flashDurationMs > 0
      ? params.flashDurationMs
      : 0;

  if (safeHitstop === 0 && safeFlash === 0) {
    return 0;
  }

  if (safeHitstop > 0) {
    // Synchronized "停 → 亮 → 数字" cadence: number bursts immediately after hitstop unlocks
    // and white flash hands off, hard-capped at 64ms so rapid combat stays crisp.
    const postFreezeMs = safeHitstop + (params.armorMitigated ? 2 : 4);
    const flashHandoverMs = params.armorMitigated
      ? safeFlash
      : Math.min(safeFlash * 0.45, safeHitstop + 12);
    return Math.round(Math.min(64, Math.max(postFreezeMs, flashHandoverMs)));
  }

  // Hitstop is in cooldown or disabled, but white flash is active: let flash land its peak beat first.
  const minFlashLead = Math.min(24, safeFlash);
  if (params.armorMitigated) {
    return Math.round(clamp(safeFlash, minFlashLead, 38));
  }
  const ratio = params.isCrit ? 0.48 : 0.42;
  const maxDelay = params.isCrit ? 44 : 40;
  return Math.round(clamp(safeFlash * ratio, minFlashLead, maxDelay));
}
