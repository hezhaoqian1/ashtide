import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  clamp,
  computeDamageNumberHandoffMs,
  normalizeAccessibility,
  normalizeFeelConfig,
  resolveHitFlashDurationMs,
  sanitizeDtMs,
} from './config';
import type { AccessibilitySettings, FeelConfig, PartialFeelConfig } from './config';
import type { RenderRoadBounds, RenderSimEvent, WeaponKind } from './contracts';
import { DamageNumberPool } from './damageNumbers';
import { HitFlashController } from './hitFlash';
import { HitstopController } from './hitstop';
import { PALETTE } from './palette';
import { ParticleBudgetPool } from './particleBudget';
import { ScreenShakeController } from './screenShake';
import type { ShakeSample } from './screenShake';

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

export interface OverPenTrailSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly width: number;
  readonly alpha: number;
}

const MAX_RECOIL_OFFSET_PX = 10;
const RECOIL_RETURN_PX_PER_SEC = 62;
const BOSS_SPAWN_TRAUMA = 0.62;
const MAX_NORMAL_TRAUMA_PER_SEC = 1.45;
const MAX_HEAVY_TRAUMA_PER_SEC = 1.2;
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
  private normalTraumaBudgetUsed = 0;
  private heavyTraumaBudgetUsed = 0;
  private readonly hitstopStepScratch = {
    frozen: false,
    freezeRemainingMs: 0,
    effectiveDtMs: 0,
  };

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
  }

  get accessibility(): AccessibilitySettings {
    return this.currentAccessibility;
  }

  get feelConfig(): FeelConfig {
    return this.currentFeelConfig;
  }

  get recoilOffset(): number {
    return this.currentRecoilOffset;
  }

  get overPenTrails(): readonly OverPenTrailSegment[] {
    const activeParticles = this.particles.getActive();
    const trails: OverPenTrailSegment[] = [];
    for (const p of activeParticles) {
      if (p.kind !== 'overpen_trail') {
        continue;
      }
      trails.push({
        x1: p.x,
        y1: p.y,
        x2: p.x2,
        y2: p.y2,
        width: p.size,
        alpha: p.alpha,
      });
    }
    return trails;
  }

  setAccessibility(partial: Partial<AccessibilitySettings>): void {
    this.currentAccessibility = normalizeAccessibility(partial, this.currentAccessibility);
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

  ingest(events: readonly RenderSimEvent[]): void {
    if (events.length === 0) {
      return;
    }

    const killedInBatch = new Set<string>();
    const shakeCfg = this.currentFeelConfig.screenShake;

    // Pass 1: resolve same-batch kills and escalated hitstop duration up front so damage numbers
    // synchronize their "停 → 亮 → 数字" handoff with the final freeze duration.
    for (const event of events) {
      if (event.type === 'kill') {
        killedInBatch.add(event.targetId);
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
    const flashVisible =
      this.currentAccessibility.flashEnabled && this.currentAccessibility.flashIntensity > 0;
    const MAX_BATCH_NORMAL_TRAUMA = 0.48;
    const MAX_BATCH_HEAVY_TRAUMA = 0.85;
    let batchNormalTraumaAdded = 0;
    let batchNormalEventCount = 0;
    let batchHeavyTraumaAdded = 0;
    let batchHeavyEventCount = 0;
    let batchMaxHeavyTrauma = 0;
    let batchHeavyDirX = 0;
    let batchHeavyDirY = 1;
    const considerHeavyTrauma = (amount: number, dirX: number, dirY: number): void => {
      if (Number.isFinite(amount) && amount > batchMaxHeavyTrauma) {
        batchMaxHeavyTrauma = amount;
        batchHeavyDirX = dirX;
        batchHeavyDirY = dirY;
      }
    };
    const pushNormalTrauma = (amount: number, dirX: number, dirY: number): void => {
      if (!Number.isFinite(amount) || amount <= 0) {
        return;
      }
      batchNormalEventCount += 1;
      const remainingSecBudget = Math.max(
        0,
        MAX_NORMAL_TRAUMA_PER_SEC - this.normalTraumaBudgetUsed,
      );
      const secBudgetFactor = remainingSecBudget / MAX_NORMAL_TRAUMA_PER_SEC;
      const attenuated = (amount / Math.sqrt(batchNormalEventCount)) * secBudgetFactor;
      const remainingBatchBudget = Math.max(0, MAX_BATCH_NORMAL_TRAUMA - batchNormalTraumaAdded);
      const applied = Math.min(attenuated, remainingBatchBudget, remainingSecBudget);
      if (applied > 0) {
        batchNormalTraumaAdded += applied;
        this.normalTraumaBudgetUsed = Math.min(
          MAX_NORMAL_TRAUMA_PER_SEC,
          this.normalTraumaBudgetUsed + applied,
        );
        this.screenShake.addTrauma(applied, dirX, dirY, false);
      }
    };
    const pushHeavyTrauma = (amount: number, dirX: number, dirY: number): void => {
      if (!Number.isFinite(amount) || amount <= 0) {
        return;
      }
      batchHeavyEventCount += 1;
      const remainingSecBudget = Math.max(
        0,
        MAX_HEAVY_TRAUMA_PER_SEC - this.heavyTraumaBudgetUsed,
      );
      const secBudgetFactor = remainingSecBudget / MAX_HEAVY_TRAUMA_PER_SEC;
      const attenuated = (amount / Math.sqrt(batchHeavyEventCount)) * secBudgetFactor;
      const remainingBatchBudget = Math.max(0, MAX_BATCH_HEAVY_TRAUMA - batchHeavyTraumaAdded);
      const applied = Math.min(attenuated, remainingBatchBudget, remainingSecBudget);
      if (applied > 0) {
        batchHeavyTraumaAdded += applied;
        this.heavyTraumaBudgetUsed = Math.min(
          MAX_HEAVY_TRAUMA_PER_SEC,
          this.heavyTraumaBudgetUsed + applied,
        );
        this.screenShake.addTrauma(applied, dirX, dirY, true);
      }
    };

    for (const event of events) {
      switch (event.type) {
        case 'fire': {
          const heavy = isHeavyWeapon(event.weaponId);
          const kick =
            event.recoil !== undefined && Number.isFinite(event.recoil) && event.recoil > 0
              ? event.recoil
              : WEAPON_RECOIL_PX[event.weaponId];
          this.currentRecoilOffset = clamp(
            Math.max(this.currentRecoilOffset, kick),
            0,
            MAX_RECOIL_OFFSET_PX,
          );
          if (flashVisible) {
            this.particles.emitMuzzleFlash(event.x, event.y, event.angle, heavy);
          }
          const fireTrauma = heavy ? shakeCfg.fireTrauma * 1.35 : shakeCfg.fireTrauma;
          pushNormalTrauma(fireTrauma, -Math.cos(event.angle), -Math.sin(event.angle));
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
          const revealDelayMs = computeDamageNumberHandoffMs({
            hitstopMs: activeHitstopMs,
            flashDurationMs,
            flashEnabled: flashVisible,
            isCrit: event.isCrit,
            armorMitigated: event.armorMitigated,
            handoffEnabled: this.currentFeelConfig.damageNumbers.handoffEnabled,
          });
          this.damageNumbers.spawn({
            x: event.x,
            y: event.y,
            damage: event.damage,
            isCrit: event.isCrit,
            armorMitigated: event.armorMitigated,
            targetId: event.targetId,
            entityX: event.entityX,
            entityY: event.entityY,
            entityRadius: event.entityRadius,
            revealDelayMs,
          });
          this.particles.emitHitSparks(event.x, event.y, event.angle, {
            isCrit: event.isCrit,
            armorMitigated: event.armorMitigated,
          });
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
          pushNormalTrauma(hitTrauma, Math.cos(event.angle), Math.sin(event.angle));
          break;
        }
        case 'kill': {
          this.hitFlash.clearTarget(event.targetId);
          const shardColor = PALETTE.enemies[event.kind].shell;
          this.particles.emitKillBurst(event.x, event.y, event.radius, event.angle, {
            isBoss: event.isBoss,
            color: shardColor,
          });
          const killTrauma = event.isBoss ? shakeCfg.bossKillTrauma : shakeCfg.killTrauma;
          if (event.isBoss) {
            considerHeavyTrauma(killTrauma, Math.cos(event.angle), Math.sin(event.angle));
          } else {
            pushNormalTrauma(killTrauma, Math.cos(event.angle), Math.sin(event.angle));
          }
          break;
        }
        case 'overheat': {
          this.particles.emitHitSparks(event.x, event.y, -Math.PI / 2, {
            isCrit: false,
            armorMitigated: false,
          });
          pushNormalTrauma(0.18, 0, 1);
          break;
        }
        case 'turret_hit': {
          this.particles.emitHitSparks(event.x, event.y, event.angle, {
            isCrit: false,
            armorMitigated: false,
          });
          considerHeavyTrauma(
            shakeCfg.turretHitTrauma,
            Math.cos(event.angle),
            Math.sin(event.angle),
          );
          break;
        }
        case 'boss_spawn': {
          considerHeavyTrauma(BOSS_SPAWN_TRAUMA, 0, 1);
          break;
        }
        case 'boss_phase_change': {
          considerHeavyTrauma(BOSS_SPAWN_TRAUMA * 0.85, 0, 1);
          break;
        }
        case 'boss_ability': {
          if (event.phase === 'trigger' && event.abilityKind !== 'summon') {
            pushNormalTrauma(0.32, 0, 1);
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
      pushHeavyTrauma(batchMaxHeavyTrauma, batchHeavyDirX, batchHeavyDirY);
    }

    for (const targetId of killedInBatch) {
      this.hitFlash.clearTarget(targetId);
    }
  }

  step(dtMs: number): FeedbackStepResult {
    const dt = sanitizeDtMs(dtMs);
    const hitstopStep = this.hitstop.advanceInto(dt, this.hitstopStepScratch);
    const effDt = hitstopStep.effectiveDtMs;
    const frozenDt = Math.max(0, dt - effDt);

    // Hit flash, normal-trauma leaky bucket, and damage-number reveal countdowns advance in real
    // time so 32ms armored flashes stay accurate, sustained combat trauma stays bounded, and
    // numbers emerge right as hitstop ends ("停 → 亮 → 数字").
    if (dt > 0) {
      this.hitFlash.update(dt);
      if (this.normalTraumaBudgetUsed > 0) {
        this.normalTraumaBudgetUsed = Math.max(
          0,
          this.normalTraumaBudgetUsed - (MAX_NORMAL_TRAUMA_PER_SEC * dt) / 1000,
        );
      }
      if (this.heavyTraumaBudgetUsed > 0) {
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
      : this.screenShake.sample(this.currentAccessibility);
    return {
      frozen: hitstopStep.frozen,
      effectiveDtMs: effDt,
      shakeOffset,
    };
  }

  reset(): void {
    this.hitFlash.reset();
    this.hitstop.reset();
    this.damageNumbers.clear();
    this.screenShake.reset();
    this.particles.clear();
    this.currentRecoilOffset = 0;
    this.normalTraumaBudgetUsed = 0;
    this.heavyTraumaBudgetUsed = 0;
  }
}
