import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  clamp,
  computeDamageNumberHandoffMs,
  normalizeAccessibility,
  normalizeFeelConfig,
  resolveHitFlashDurationMs,
  sanitizeCooldownDtMs,
} from './config';
import type { AccessibilitySettings, FeelConfig, PartialFeelConfig } from './config';
import type { RenderRoadBounds, RenderSimEvent, WeaponKind } from './contracts';
import { DamageNumberPool } from './damageNumbers';
import { HitFlashController } from './hitFlash';
import { HitstopController } from './hitstop';
import { PALETTE } from './palette';
import { ParticleBudgetPool } from './particleBudget';
import { ScreenShakeController } from './screenShake';
import type { MutableShakeSample, ShakeSample } from './screenShake';

export interface FeedbackPipelineOptions {
  readonly accessibility?: Partial<AccessibilitySettings> | undefined;
  readonly feelConfig?: PartialFeelConfig | undefined;
  readonly roadBounds?: RenderRoadBounds | null | undefined;
  readonly seed?: number | undefined;
}

export interface FeedbackStepResult {
  readonly frozen: boolean;
  readonly effectiveDtMs: number;
  readonly shakeOffset: ShakeSample;
}

export interface MutableFeedbackStepResult {
  frozen: boolean;
  effectiveDtMs: number;
  shakeOffset: ShakeSample;
}

export interface OverPenTrailSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly width: number;
  readonly alpha: number;
}

interface MutableOverPenTrailSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  alpha: number;
}

const OVERPEN_TRAIL_POOL_INITIAL_CAPACITY = 16;

const MAX_RECOIL_OFFSET_PX = 10;
const RECOIL_RETURN_PX_PER_SEC = 62;
const BOSS_SPAWN_TRAUMA = 0.62;
const MAX_NORMAL_TRAUMA_PER_SEC = 1.45;
const MAX_HEAVY_TRAUMA_PER_SEC = 1.2;
// WCAG 2.1 SC 2.3.1: minimum 340ms refractory spacing between bright muzzle flash emissions (<= 2.94 Hz < 3.0 Hz)
const MUZZLE_FLASH_COOLDOWN_MS = 340;
const HEAL_MUZZLE_COOLDOWN = 1;
const HEAL_NORMAL_BUDGET = 2;
const HEAL_HEAVY_BUDGET = 4;
const ZERO_SHAKE: ShakeSample = {
  offsetX: 0,
  offsetY: 0,
  rotationRad: 0,
};

const WEAPON_RECOIL_PX: Record<WeaponKind, number> = {
  heavy_cannon: 9,
  autocannon: 3,
  scattergun: 7,
  pierce_lance: 5,
  boomerang_blade: 4,
  incendiary_mortar: 6,
};

function isHeavyWeapon(weaponId: WeaponKind): boolean {
  return (
    weaponId === 'heavy_cannon' ||
    weaponId === 'scattergun' ||
    weaponId === 'pierce_lance' ||
    weaponId === 'incendiary_mortar'
  );
}

export class FeedbackPipeline {
  readonly hitFlash: HitFlashController;
  readonly hitstop: HitstopController;
  readonly damageNumbers: DamageNumberPool;
  readonly screenShake: ScreenShakeController;
  readonly particles: ParticleBudgetPool;

  private currentAccessibility: AccessibilitySettings;
  private currentFeelConfig: FeelConfig;
  private currentRecoilOffset = 0;
  private _resetGeneration = 0;
  private muzzleFlashCooldownMs = 0;
  private normalTraumaBudgetUsed = 0;
  private heavyTraumaBudgetUsed = 0;
  private batchNormalTraumaAdded = 0;
  private batchNormalEventCount = 0;
  private batchHeavyTraumaAdded = 0;
  private batchHeavyEventCount = 0;
  private readonly killedInBatchScratch = new Set<string>();
  private readonly killedIdsArrayScratch: string[] = [];
  private readonly handoffInputScratch = {
    hitstopMs: 0,
    flashDurationMs: 0,
    flashEnabled: true,
    isCrit: false,
    armorMitigated: false,
    handoffEnabled: true,
  };
  private readonly damageSpawnScratch: {
    x: number;
    y: number;
    damage: number;
    isCrit: boolean;
    armorMitigated: boolean;
    targetId: string | undefined;
    entityX: number | undefined;
    entityY: number | undefined;
    entityRadius: number | undefined;
    revealDelayMs: number;
  } = {
    x: 0,
    y: 0,
    damage: 0,
    isCrit: false,
    armorMitigated: false,
    targetId: undefined,
    entityX: undefined,
    entityY: undefined,
    entityRadius: undefined,
    revealDelayMs: 0,
  };
  private readonly sparkOptionsScratch = {
    isCrit: false,
    armorMitigated: false,
  };
  private readonly killBurstOptionsScratch = {
    isBoss: false,
    overkillDamage: 0,
    color: '#ffffff',
  };
  private readonly hitstopStepScratch = {
    frozen: false,
    freezeRemainingMs: 0,
    effectiveDtMs: 0,
  };
  private readonly shakeScratch: MutableShakeSample = {
    offsetX: 0,
    offsetY: 0,
    rotationRad: 0,
  };
  private readonly stepResultScratch: MutableFeedbackStepResult = {
    frozen: false,
    effectiveDtMs: 0,
    shakeOffset: ZERO_SHAKE,
  };
  private readonly overPenTrailsScratch: OverPenTrailSegment[] = [];
  private readonly overPenTrailsPool: MutableOverPenTrailSegment[] = [];

  constructor(options: FeedbackPipelineOptions = {}) {
    this.currentAccessibility = normalizeAccessibility(
      options.accessibility,
      DEFAULT_ACCESSIBILITY,
    );
    this.currentFeelConfig = normalizeFeelConfig(options.feelConfig, DEFAULT_FEEL_CONFIG);

    const baseSeed = options.seed ?? 0x5a17c3d1;
    this.hitFlash = new HitFlashController(this.currentFeelConfig.hitFlash);
    this.hitstop = new HitstopController(this.currentFeelConfig.hitstop);
    this.damageNumbers = new DamageNumberPool(
      this.currentFeelConfig.damageNumbers,
      baseSeed,
      options.roadBounds ?? null,
    );
    this.screenShake = new ScreenShakeController(this.currentFeelConfig.screenShake);
    this.particles = new ParticleBudgetPool(
      this.currentFeelConfig.particles,
      (baseSeed ^ 0x9e3779b9) >>> 0,
    );
    for (let i = 0; i < OVERPEN_TRAIL_POOL_INITIAL_CAPACITY; i += 1) {
      this.overPenTrailsPool.push({
        x1: 0,
        y1: 0,
        x2: 0,
        y2: 0,
        width: 0,
        alpha: 0,
      });
    }
  }

  get accessibility(): AccessibilitySettings {
    return this.currentAccessibility;
  }

  get feelConfig(): FeelConfig {
    return this.currentFeelConfig;
  }

  get recoilOffset(): number {
    if (
      !Number.isFinite(this.currentRecoilOffset) ||
      this.currentRecoilOffset <= 0 ||
      this.currentRecoilOffset > MAX_RECOIL_OFFSET_PX
    ) {
      return 0;
    }
    return this.currentRecoilOffset;
  }

  get resetGeneration(): number {
    return this._resetGeneration;
  }

  get overPenTrails(): readonly OverPenTrailSegment[] {
    const activeParticles = this.particles.getActiveView();
    const out = this.overPenTrailsScratch;
    const pool = this.overPenTrailsPool;
    let outLen = 0;
    for (let i = 0; i < activeParticles.length; i += 1) {
      const p = activeParticles[i]!;
      if (p.kind !== 'overpen_trail') {
        continue;
      }
      let seg = pool[outLen];
      if (seg === undefined) {
        seg = {
          x1: p.x,
          y1: p.y,
          x2: p.x2,
          y2: p.y2,
          width: p.size,
          alpha: p.alpha,
        };
        pool[outLen] = seg;
      } else {
        seg.x1 = p.x;
        seg.y1 = p.y;
        seg.x2 = p.x2;
        seg.y2 = p.y2;
        seg.width = p.size;
        seg.alpha = p.alpha;
      }
      out[outLen] = seg;
      outLen += 1;
    }
    if (out.length !== outLen) {
      out.length = outLen;
    }
    return out;
  }

  setAccessibility(partial: Partial<AccessibilitySettings>): void {
    this.currentAccessibility = normalizeAccessibility(partial, this.currentAccessibility);
    if (
      !this.currentAccessibility.shakeEnabled ||
      this.currentAccessibility.reducedMotion === true ||
      this.currentAccessibility.shakeIntensity <= 0
    ) {
      this.screenShake.reset();
    }
    if (this.currentAccessibility.reducedMotion === true) {
      this.currentRecoilOffset = 0;
    }
  }

  setRoadBounds(bounds: RenderRoadBounds | null): void {
    this.damageNumbers.setBounds(bounds);
  }

  setFeelConfig(partial: PartialFeelConfig): void {
    this.currentFeelConfig = normalizeFeelConfig(partial, this.currentFeelConfig);
    this.hitFlash.setConfig(this.currentFeelConfig.hitFlash);
    this.hitstop.setConfig(this.currentFeelConfig.hitstop);
    this.damageNumbers.setConfig(this.currentFeelConfig.damageNumbers);
    this.screenShake.setConfig(this.currentFeelConfig.screenShake);
    this.particles.setConfig(this.currentFeelConfig.particles);
  }

  private sanitizeState(): number {
    let healMask = 0;

    if (!Number.isFinite(this.muzzleFlashCooldownMs) || this.muzzleFlashCooldownMs < 0) {
      this.muzzleFlashCooldownMs = MUZZLE_FLASH_COOLDOWN_MS;
      healMask |= HEAL_MUZZLE_COOLDOWN;
    } else if (this.muzzleFlashCooldownMs > MUZZLE_FLASH_COOLDOWN_MS) {
      this.muzzleFlashCooldownMs = MUZZLE_FLASH_COOLDOWN_MS;
    } else if (this.muzzleFlashCooldownMs === 0) {
      this.muzzleFlashCooldownMs = 0;
    }

    if (!Number.isFinite(this.normalTraumaBudgetUsed) || this.normalTraumaBudgetUsed < 0) {
      this.normalTraumaBudgetUsed = MAX_NORMAL_TRAUMA_PER_SEC;
      healMask |= HEAL_NORMAL_BUDGET;
    } else if (this.normalTraumaBudgetUsed > MAX_NORMAL_TRAUMA_PER_SEC) {
      this.normalTraumaBudgetUsed = MAX_NORMAL_TRAUMA_PER_SEC;
    } else if (this.normalTraumaBudgetUsed === 0) {
      this.normalTraumaBudgetUsed = 0;
    }

    if (!Number.isFinite(this.heavyTraumaBudgetUsed) || this.heavyTraumaBudgetUsed < 0) {
      this.heavyTraumaBudgetUsed = MAX_HEAVY_TRAUMA_PER_SEC;
      healMask |= HEAL_HEAVY_BUDGET;
    } else if (this.heavyTraumaBudgetUsed > MAX_HEAVY_TRAUMA_PER_SEC) {
      this.heavyTraumaBudgetUsed = MAX_HEAVY_TRAUMA_PER_SEC;
    } else if (this.heavyTraumaBudgetUsed === 0) {
      this.heavyTraumaBudgetUsed = 0;
    }

    if (
      !Number.isFinite(this.currentRecoilOffset) ||
      this.currentRecoilOffset <= 0 ||
      this.currentRecoilOffset > MAX_RECOIL_OFFSET_PX
    ) {
      this.currentRecoilOffset = 0;
    }

    return healMask;
  }

  private pushNormalTrauma(amount: number, dirX: number, dirY: number): void {
    this.sanitizeState();
    if (
      !this.currentAccessibility.shakeEnabled ||
      this.currentAccessibility.reducedMotion === true ||
      this.currentAccessibility.shakeIntensity <= 0 ||
      this.screenShake.refractoryRemainingMs > 0 ||
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      return;
    }
    if (!Number.isFinite(this.batchNormalTraumaAdded) || this.batchNormalTraumaAdded < 0) {
      this.batchNormalTraumaAdded = 0.48;
    }
    if (!Number.isFinite(this.batchNormalEventCount) || this.batchNormalEventCount < 0) {
      this.batchNormalEventCount = 0;
    }
    this.batchNormalEventCount += 1;
    const remainingSecBudget = Math.max(
      0,
      MAX_NORMAL_TRAUMA_PER_SEC - this.normalTraumaBudgetUsed,
    );
    const secBudgetFactor = remainingSecBudget / MAX_NORMAL_TRAUMA_PER_SEC;
    const attenuated = (amount / Math.sqrt(this.batchNormalEventCount)) * secBudgetFactor;
    const remainingBatchBudget = Math.max(0, 0.48 - this.batchNormalTraumaAdded);
    const applied = Math.min(attenuated, remainingBatchBudget, remainingSecBudget);
    if (applied > 0) {
      this.batchNormalTraumaAdded += applied;
      this.normalTraumaBudgetUsed = Math.min(
        MAX_NORMAL_TRAUMA_PER_SEC,
        this.normalTraumaBudgetUsed + applied,
      );
      this.screenShake.addTrauma(applied, dirX, dirY, false);
    }
  }

  private pushHeavyTrauma(amount: number, dirX: number, dirY: number): void {
    this.sanitizeState();
    if (
      !this.currentAccessibility.shakeEnabled ||
      this.currentAccessibility.reducedMotion === true ||
      this.currentAccessibility.shakeIntensity <= 0 ||
      this.screenShake.refractoryRemainingMs > 0 ||
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      return;
    }
    if (!Number.isFinite(this.batchHeavyTraumaAdded) || this.batchHeavyTraumaAdded < 0) {
      this.batchHeavyTraumaAdded = 0.85;
    }
    if (!Number.isFinite(this.batchHeavyEventCount) || this.batchHeavyEventCount < 0) {
      this.batchHeavyEventCount = 0;
    }
    this.batchHeavyEventCount += 1;
    const remainingSecBudget = Math.max(
      0,
      MAX_HEAVY_TRAUMA_PER_SEC - this.heavyTraumaBudgetUsed,
    );
    const secBudgetFactor = remainingSecBudget / MAX_HEAVY_TRAUMA_PER_SEC;
    const attenuated = (amount / Math.sqrt(this.batchHeavyEventCount)) * secBudgetFactor;
    const remainingBatchBudget = Math.max(0, 0.85 - this.batchHeavyTraumaAdded);
    const applied = Math.min(attenuated, remainingBatchBudget, remainingSecBudget);
    if (applied > 0) {
      this.batchHeavyTraumaAdded += applied;
      this.heavyTraumaBudgetUsed = Math.min(
        MAX_HEAVY_TRAUMA_PER_SEC,
        this.heavyTraumaBudgetUsed + applied,
      );
      this.screenShake.addTrauma(applied, dirX, dirY, true);
    }
  }

  ingest(events: readonly RenderSimEvent[]): void {
    this.sanitizeState();
    if (events.length === 0) {
      return;
    }

    const killedInBatch = this.killedInBatchScratch;
    const killedIds = this.killedIdsArrayScratch;
    if (killedInBatch.size > 0) {
      killedInBatch.clear();
    }
    if (killedIds.length > 0) {
      killedIds.length = 0;
    }
    const shakeCfg = this.currentFeelConfig.screenShake;

    // Pass 1: resolve same-batch kills and escalated hitstop duration up front so damage numbers
    // synchronize their "停 → 亮 → 数字" handoff with the final freeze duration.
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i]!;
      if (event.type === 'kill') {
        if (!killedInBatch.has(event.targetId)) {
          killedInBatch.add(event.targetId);
          killedIds.push(event.targetId);
        }
        this.hitstop.trigger(event.isBoss ? 'boss_kill' : 'kill');
      } else if (event.type === 'hit') {
        const hitstopKind = event.isCrit
          ? 'crit'
          : event.armorMitigated
            ? 'armored'
            : 'normal';
        this.hitstop.trigger(hitstopKind);
      }
    }
    const activeHitstopMs = this.hitstop.remainingMs;
    const reducedMotion = this.currentAccessibility.reducedMotion === true;
    const flashVisible =
      !reducedMotion &&
      this.currentAccessibility.flashEnabled &&
      this.currentAccessibility.flashIntensity > 0;
    this.batchNormalTraumaAdded = 0;
    this.batchNormalEventCount = 0;
    this.batchHeavyTraumaAdded = 0;
    this.batchHeavyEventCount = 0;
    let batchMaxHeavyTrauma = 0;
    let batchHeavyDirX = 0;
    let batchHeavyDirY = 1;

    for (let i = 0; i < events.length; i += 1) {
      const event = events[i]!;
      switch (event.type) {
        case 'fire': {
          const heavy = isHeavyWeapon(event.weaponId);
          const kick =
            event.recoil !== undefined && Number.isFinite(event.recoil) && event.recoil > 0
              ? event.recoil
              : Object.prototype.hasOwnProperty.call(WEAPON_RECOIL_PX, event.weaponId)
                ? WEAPON_RECOIL_PX[event.weaponId]
                : WEAPON_RECOIL_PX.autocannon;
          if (!reducedMotion) {
            this.currentRecoilOffset = clamp(
              Math.max(this.currentRecoilOffset, kick),
              0,
              MAX_RECOIL_OFFSET_PX,
            );
          }
          const hitFlashAllowsBright =
            this.hitFlash.globalBrightCooldownRemainingMs <= 0 ||
            this.hitFlash.isBrightBurstActiveThisTick;
          if (flashVisible && this.muzzleFlashCooldownMs <= 0 && hitFlashAllowsBright) {
            this.particles.emitMuzzleFlash(event.x, event.y, event.angle, heavy);
            this.muzzleFlashCooldownMs = MUZZLE_FLASH_COOLDOWN_MS;
            this.hitFlash.notifyExternalBrightBurst(MUZZLE_FLASH_COOLDOWN_MS, true);
          }
          const fireTrauma = heavy ? shakeCfg.fireTrauma * 1.35 : shakeCfg.fireTrauma;
          this.pushNormalTrauma(fireTrauma, -Math.cos(event.angle), -Math.sin(event.angle));
          break;
        }
        case 'hit': {
          const killedThisBatch = killedInBatch.has(event.targetId);
          const flashDurationMs = killedThisBatch
            ? 0
            : resolveHitFlashDurationMs(
                event.hardness,
                event.armorMitigated,
                this.currentFeelConfig.hitFlash,
              );
          if (!killedThisBatch) {
            this.hitFlash.trigger(event.targetId, event.hardness, event.armorMitigated);
          }
          const handoffIn = this.handoffInputScratch;
          handoffIn.hitstopMs = activeHitstopMs;
          handoffIn.flashDurationMs = flashDurationMs;
          handoffIn.flashEnabled = flashVisible;
          handoffIn.isCrit = event.isCrit;
          handoffIn.armorMitigated = event.armorMitigated;
          handoffIn.handoffEnabled = this.currentFeelConfig.damageNumbers.handoffEnabled;
          const revealDelayMs = computeDamageNumberHandoffMs(handoffIn);

          const spawnIn = this.damageSpawnScratch;
          spawnIn.x = event.x;
          spawnIn.y = event.y;
          spawnIn.damage = event.damage;
          spawnIn.isCrit = event.isCrit;
          spawnIn.armorMitigated = event.armorMitigated;
          spawnIn.targetId = event.targetId;
          spawnIn.entityX = event.entityX;
          spawnIn.entityY = event.entityY;
          spawnIn.entityRadius = event.entityRadius;
          spawnIn.revealDelayMs = revealDelayMs;
          this.damageNumbers.spawn(spawnIn);

          const sparkOpts = this.sparkOptionsScratch;
          sparkOpts.isCrit = event.isCrit;
          sparkOpts.armorMitigated = event.armorMitigated;
          this.particles.emitHitSparks(event.x, event.y, event.angle, sparkOpts);
          if (Number.isFinite(event.piercedCount) && event.piercedCount > 0) {
            const trailLen = Math.min(132, 58 + event.piercedCount * 22);
            const x1 = event.x - Math.cos(event.angle) * trailLen;
            const y1 = event.y - Math.sin(event.angle) * trailLen;
            this.particles.emitOverPenTrail(x1, y1, event.x, event.y, event.piercedCount);
          }
          const hitTrauma = event.isCrit
            ? shakeCfg.critTrauma
            : event.armorMitigated
              ? shakeCfg.hitTrauma * 0.75
              : shakeCfg.hitTrauma;
          this.pushNormalTrauma(hitTrauma, Math.cos(event.angle), Math.sin(event.angle));
          break;
        }
        case 'kill': {
          this.hitFlash.clearTarget(event.targetId);
          const killOpts = this.killBurstOptionsScratch;
          killOpts.isBoss = event.isBoss;
          killOpts.color =
            PALETTE.enemies[event.kind]?.shell ??
            (event.isBoss ? PALETTE.enemies.boss.shell : PALETTE.enemies.crawler.shell);
          this.particles.emitKillBurst(event.x, event.y, event.radius, event.angle, killOpts);
          const killTrauma = event.isBoss ? shakeCfg.bossKillTrauma : shakeCfg.killTrauma;
          const dx = Math.cos(event.angle);
          const dy = Math.sin(event.angle);
          if (event.isBoss) {
            if (Number.isFinite(killTrauma) && killTrauma > batchMaxHeavyTrauma) {
              batchMaxHeavyTrauma = killTrauma;
              batchHeavyDirX = dx;
              batchHeavyDirY = dy;
            }
          } else {
            this.pushNormalTrauma(killTrauma, dx, dy);
          }
          break;
        }
        case 'overheat': {
          const sparkOpts = this.sparkOptionsScratch;
          sparkOpts.isCrit = false;
          sparkOpts.armorMitigated = false;
          this.particles.emitHitSparks(event.x, event.y, -Math.PI / 2, sparkOpts);
          this.pushNormalTrauma(0.18, 0, 1);
          break;
        }
        case 'turret_hit': {
          const sparkOpts = this.sparkOptionsScratch;
          sparkOpts.isCrit = false;
          sparkOpts.armorMitigated = false;
          this.particles.emitHitSparks(event.x, event.y, event.angle, sparkOpts);
          if (Number.isFinite(shakeCfg.turretHitTrauma) && shakeCfg.turretHitTrauma > batchMaxHeavyTrauma) {
            batchMaxHeavyTrauma = shakeCfg.turretHitTrauma;
            batchHeavyDirX = Math.cos(event.angle);
            batchHeavyDirY = Math.sin(event.angle);
          }
          break;
        }
        case 'boss_spawn': {
          if (Number.isFinite(BOSS_SPAWN_TRAUMA) && BOSS_SPAWN_TRAUMA > batchMaxHeavyTrauma) {
            batchMaxHeavyTrauma = BOSS_SPAWN_TRAUMA;
            batchHeavyDirX = 0;
            batchHeavyDirY = 1;
          }
          break;
        }
        case 'boss_phase_change': {
          const phaseTrauma = BOSS_SPAWN_TRAUMA * 0.85;
          if (Number.isFinite(phaseTrauma) && phaseTrauma > batchMaxHeavyTrauma) {
            batchMaxHeavyTrauma = phaseTrauma;
            batchHeavyDirX = 0;
            batchHeavyDirY = 1;
          }
          break;
        }
        case 'boss_ability': {
          const isNonCounterplayTetherBreak =
            event.abilityKind === 'shield_tether' &&
            !(Number.isFinite(event.value) && (event.value ?? 0) > 0) &&
            event.counterplayBreak !== true;
          const isCounterplayHeatFlareVent =
            event.abilityKind === 'heat_flare' &&
            event.counterplayBreak === true &&
            !(typeof event.value === 'number' && event.value > 0);
          if (
            event.phase === 'trigger' &&
            event.abilityKind !== 'summon' &&
            !isNonCounterplayTetherBreak &&
            !isCounterplayHeatFlareVent
          ) {
            this.pushNormalTrauma(0.32, 0, 1);
          }
          break;
        }
        case 'throttle_change':
        case 'tide_start':
        case 'tide_clear': {
          break;
        }
      }
    }

    if (batchMaxHeavyTrauma > 0) {
      this.pushHeavyTrauma(batchMaxHeavyTrauma, batchHeavyDirX, batchHeavyDirY);
    }

    for (let i = 0; i < killedIds.length; i += 1) {
      this.hitFlash.clearTarget(killedIds[i]!);
    }
    if (killedInBatch.size > 0) {
      killedInBatch.clear();
    }
    if (killedIds.length > 0) {
      killedIds.length = 0;
    }
  }

  /**
   * Zero-GC variant of `step(dtMs)` that writes step outputs into a caller-owned scratch record.
   */
  stepInto(dtMs: number, out: MutableFeedbackStepResult): FeedbackStepResult {
    const healMask = this.sanitizeState();
    const dt = sanitizeCooldownDtMs(dtMs);
    const hitstopStep = this.hitstop.advanceInto(dt, this.hitstopStepScratch);
    const effDt = hitstopStep.effectiveDtMs;
    const frozenDt = Math.max(0, dt - effDt);

    // Hit flash, normal-trauma leaky bucket, and damage-number reveal countdowns advance in real
    // time so 32ms armored flashes stay accurate, sustained combat trauma stays bounded, and
    // numbers emerge right as hitstop ends ("停 → 亮 → 数字").
    // Unified sanitizeCooldownDtMs (<= 1e6) guarantees dtMs = 1e308 cannot bypass the 340ms WCAG
    // muzzle-flash gate, trauma limiters, hitstop freeze, or prematurely reveal pending numbers.
    if (dt > 0) {
      this.hitFlash.update(dt);
      if ((healMask & HEAL_MUZZLE_COOLDOWN) === 0 && this.muzzleFlashCooldownMs > 0) {
        this.muzzleFlashCooldownMs = Math.max(0, this.muzzleFlashCooldownMs - dt);
      }
      if ((healMask & HEAL_NORMAL_BUDGET) === 0 && this.normalTraumaBudgetUsed > 0) {
        this.normalTraumaBudgetUsed = Math.max(
          0,
          this.normalTraumaBudgetUsed - (MAX_NORMAL_TRAUMA_PER_SEC * dt) / 1000,
        );
      }
      if ((healMask & HEAL_HEAVY_BUDGET) === 0 && this.heavyTraumaBudgetUsed > 0) {
        this.heavyTraumaBudgetUsed = Math.max(
          0,
          this.heavyTraumaBudgetUsed - (MAX_HEAVY_TRAUMA_PER_SEC * dt) / 1000,
        );
      }
    }
    if (frozenDt > 0) {
      this.damageNumbers.advancePendingReveals(frozenDt);
    }

    if (effDt > 0) {
      this.damageNumbers.update(effDt);
      this.particles.update(effDt);
      this.screenShake.update(effDt);
      this.currentRecoilOffset = Math.max(
        0,
        this.currentRecoilOffset - RECOIL_RETURN_PX_PER_SEC * (effDt / 1000),
      );
    }

    const shakeOffset = hitstopStep.frozen
      ? ZERO_SHAKE
      : this.screenShake.sample(this.currentAccessibility, this.shakeScratch);
    out.frozen = hitstopStep.frozen;
    out.effectiveDtMs = effDt;
    out.shakeOffset = shakeOffset;
    return out;
  }

  step(dtMs: number): FeedbackStepResult {
    return this.stepInto(dtMs, this.stepResultScratch);
  }

  reset(): void {
    this.hitFlash.reset();
    this.hitstop.reset();
    this.damageNumbers.clear();
    this.screenShake.reset();
    this.particles.clear();
    this.overPenTrailsScratch.length = 0;
    this.currentRecoilOffset = 0;
    this.muzzleFlashCooldownMs = 0;
    this.normalTraumaBudgetUsed = 0;
    this.heavyTraumaBudgetUsed = 0;
    if (this.killedInBatchScratch.size > 0) {
      this.killedInBatchScratch.clear();
    }
    this.killedIdsArrayScratch.length = 0;
    this.shakeScratch.offsetX = 0;
    this.shakeScratch.offsetY = 0;
    this.shakeScratch.rotationRad = 0;
    this.stepResultScratch.frozen = false;
    this.stepResultScratch.effectiveDtMs = 0;
    this.stepResultScratch.shakeOffset = ZERO_SHAKE;
    this._resetGeneration += 1;
  }
}
