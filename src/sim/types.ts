import type { AshlingEliteAffixId } from '../data/ashlingsExpansion.ts';
import type { AnyUpgradeCardDef, CardArchetype } from '../data/cardsExpansion.ts';
import type {
  CardRarity,
  FieldTuningDef,
  RecoilTier,
  TideDraftKind,
  TidebringerId,
  TurretDelivery,
} from '../data/types.ts';

export type { AshlingEliteAffixId } from '../data/ashlingsExpansion.ts';
export type {
  AnyUpgradeCardDef,
  CardArchetype,
} from '../data/cardsExpansion.ts';
export type {
  CardRarity,
  FieldTuningDef,
  RecoilTier,
  TideDraftKind,
  TidebringerId,
  TidebringerPhaseIndex,
  TurretDelivery,
} from '../data/types.ts';

export type BossTelegraphKind = 'heat_flare' | 'lunge_surge' | 'ranged_barrage' | null;
export type BossAbilityKind =
  | 'heat_flare'
  | 'lunge_surge'
  | 'summon'
  | 'ranged_barrage'
  | 'shield_tether'
  | 'charge_interrupt'
  | 'rule_override';
export type BossAbilityPhase = 'telegraph' | 'trigger';

export type AsherArchetype =
  | 'crawler'
  | 'sprinter'
  | 'armored'
  | 'splitter'
  | 'spitter'
  | 'warden';

export type SimPhase =
  | 'combat'
  | 'intermission'
  | 'upgrade'
  | 'boss_intro'
  | 'victory'
  | 'defeat';

export interface WorldBounds {
  readonly width: number;
  readonly height: number;
  readonly roadLeft: number;
  readonly roadRight: number;
  readonly defenseLineY: number;
}

export type ThrottleTier = 0 | 1 | 2 | 3;
export type ThrottleTierId = 'cool' | 'standard' | 'rapid' | 'overclock';

export interface ThrottleTierSpec {
  readonly tier: ThrottleTier;
  readonly id: ThrottleTierId;
  readonly label: string;
  readonly fireRateMult: number;
  readonly heatPerShotMult: number;
}

export interface SimInput {
  readonly aimX: number;
  readonly aimY: number;
  readonly holdFire?: boolean;
  readonly selectedCardIndex?: number | null;
  readonly throttleTier?: ThrottleTier | null;
  readonly throttleDelta?: number;
}

export type BladePhase = 'outbound' | 'hover' | 'return';

export interface TurretFeelSpec {
  readonly hitstopMs: number;
  readonly recoilTier: RecoilTier;
}

export interface TurretSpec {
  readonly id: string;
  readonly name: string;
  readonly fireRate: number;
  readonly damage: number;
  readonly critChance: number;
  readonly critMultiplier: number;
  readonly projectileSpeed: number;
  readonly projectileRadius: number;
  readonly spreadRad: number;
  readonly projectileCount: number;
  readonly pierce: number;
  readonly maxHeat: number;
  readonly heatPerShot: number;
  readonly coolRate: number;
  readonly overheatCoolRate: number;
  readonly overheatUnlockRatio: number;
  readonly delivery?: TurretDelivery;
  readonly knockback?: number;
  readonly heatSpreadRad?: number;
  readonly range?: number;
  readonly optimalRangeMax?: number;
  readonly farRangeDamageMult?: number;
  readonly pierceDamageRamp?: number;
  readonly pierceArmorShredRamp?: number;
  readonly fuseSec?: number;
  readonly blastRadius?: number;
  readonly returnDamageMult?: number;
  readonly burnDps?: number;
  readonly burnDurationSec?: number;
  readonly feel?: TurretFeelSpec;
}

export interface BulwarkAuraSpec {
  readonly radius: number;
  readonly damageReduction: number;
}

export interface EnrageSpec {
  readonly hpThresholdRatio: number;
  readonly speedMultiplier: number;
}

export interface AsherSpec {
  readonly id: string;
  readonly name: string;
  readonly archetype: AsherArchetype;
  readonly maxHp: number;
  readonly maxShield: number;
  readonly armor: number;
  readonly speed: number;
  readonly radius: number;
  readonly contactDamage: number;
  readonly reward: number;
  readonly isBoss?: boolean;
  readonly formIndex?: number;
  readonly tidebringerId?: TidebringerId;
  readonly hardness?: number;
  readonly unshieldedHardness?: number;
  readonly shieldBlocksPierce?: boolean;
  readonly shieldDamageReduction?: number;
  readonly kbResist?: number;
  readonly stopRange?: number;
  readonly escortAuraRadius?: number;
  readonly escortDamageReduction?: number;
  readonly shieldTetherReduction?: number;
  readonly shieldTetherMaxLinks?: number;
  readonly chargeInterruptThresholdRatio?: number;
  readonly splitIntoId?: string;
  readonly splitCount?: number;
  readonly attackCooldownSec?: number;
  readonly turretHeatOnHit?: number;
  readonly selfDestructOnAttack?: boolean;
  readonly bulwarkAura?: BulwarkAuraSpec;
  readonly enrage?: EnrageSpec;
  readonly eliteAffix?: AshlingEliteAffixId;
}

export interface TideSpawnGroup {
  readonly spec: AsherSpec;
  readonly count: number;
  readonly spawnIntervalTicks: number;
  readonly startDelayTicks?: number;
  readonly laneX?: readonly number[];
}

export interface TideConfig {
  readonly tide: number;
  readonly name: string;
  readonly isBossTide: boolean;
  readonly intermissionTicks: number;
  readonly groups: readonly TideSpawnGroup[];
}

export interface PendingSpawn {
  readonly spawnAtTick: number;
  readonly spec: AsherSpec;
  readonly laneX: number | null;
}

export interface TideState {
  tide: number;
  name: string;
  isBossTide: boolean;
  totalToSpawn: number;
  spawnedCount: number;
  killedInTide: number;
  breachedInTide: number;
  hullLossInTide?: number;
  intermissionTicksLeft: number;
  intermissionDurationTicks: number;
  pendingUpgradeAfterClear: boolean;
  tideTick: number;
  pendingSpawns: PendingSpawn[];
  bossWarningTicksLeft: number;
  bossWarningName: string;
  bossWarningEmitted: boolean;
  hasFiredInTide?: boolean;
}

export interface TurretState {
  x: number;
  y: number;
  aimAngle: number;
  spec: TurretSpec;
  fireCooldown: number;
  fireCooldownTier?: ThrottleTier;
  ceaseFireTicks?: number;
  heat: number;
  overheated: boolean;
  overheatExtraLockTicks: number;
  overheatCycleInitialLockSec?: number;
  overheatCycleLockCutUsedSec?: number;
  recoil: number;
  shotsFired: number;
  throttleTier: ThrottleTier;
  throttleLabel: string;
  inRedlineZone: boolean;
  redlineMinRatio: number;
  redlineMaxRatio: number;
  redlineDamageBonus: number;
}

export interface Asher {
  id: number;
  kind: string;
  name: string;
  archetype: AsherArchetype;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  armor: number;
  hardness: number;
  baseHardness?: number;
  unshieldedHardness?: number;
  shieldBlocksPierce?: boolean;
  speed: number;
  contactDamage: number;
  reward: number;
  isBoss: boolean;
  formIndex: number;
  hitFlashMs: number;
  entranceComplete?: boolean;
  tidebringerId?: TidebringerId;
  phaseTransitionTicks?: number;
  stopRange?: number;
  shieldDamageReduction?: number;
  kbResist?: number;
  escortAuraRadius?: number;
  escortDamageReduction?: number;
  pressureCooldownTicks?: number;
  telegraphKind?: BossTelegraphKind;
  telegraphTicksLeft?: number;
  telegraphTotalTicks?: number;
  telegraphDamageTaken?: number;
  telegraphShieldDamageTaken?: number;
  chargeInterruptThresholdRatio?: number;
  chargeInterruptStaggerTicks?: number;
  chargeInterruptPushbackPx?: number;
  surgeTicksLeft?: number;
  summonCooldownTicks?: number;
  summonedInPhaseCount?: number;
  summonerBossId?: number;
  phase1SummonTriggered?: boolean;
  shieldTetherReduction?: number;
  shieldTetherMaxLinks?: number;
  activeTetherCount?: number;
  splitIntoId?: string;
  splitCount?: number;
  rangedCooldownTicks?: number;
  rangedAttackIntervalTicks?: number;
  meleeAttackCooldownTicks?: number;
  meleeAttackIntervalTicks?: number;
  turretHeatOnHit?: number;
  selfDestructOnAttack?: boolean;
  bulwarkAura?: BulwarkAuraSpec;
  enrage?: EnrageSpec;
  enraged?: boolean;
  snareTicksLeft?: number;
  snareSpeedMult?: number;
  isOffspring?: boolean;
  offspringSpawnTick?: number;
  ruptureMarkTicksLeft?: number;
  ruptureBonusRatio?: number;
  emberChargeCount?: number;
  emberChargeTicksLeft?: number;
  emberLastAttachTick?: number;
  arcAnchorTicksLeft?: number;
  arcAnchorAttachedTick?: number;
  lastOverkillHitTick?: number;
  quenchSlowTicksLeft?: number;
  quenchSlowSpeedMult?: number;
  lastFuelAirHitTick?: number;
  lastPainShackleTransferTick?: number;
  lastPainShackleSourceTick?: number;
  stunTicksLeft?: number;
  lastStunAppliedTick?: number;
  lastStunWakeTick?: number;
  offscreenStaged?: boolean;
  eliteAffix?: AshlingEliteAffixId;
  slagBleedSlowTicksLeft?: number;
  slagBleedSlowSpeedMult?: number;
  scorchBurnTicksLeft?: number;
  scorchBurnDps?: number;
  scorchBurnArmorShred?: number;
  /** @deprecated Legacy snapshot field retained for backward compatibility; all scorch burns dedup against BurnZones. */
  scorchBurnFromZone?: boolean;
  shredResonanceTicksLeft?: number;
  shredResonanceReduction?: number;
  barrageCoreExposureHardnessDelta?: number;
  barrageCoreExposureShieldDrDelta?: number;
  barricadeSlowTicksLeft?: number;
  barricadeSlowSpeedMult?: number;
  isVolatileAshfall?: boolean;
  filamentSlowTicksLeft?: number;
  filamentSlowSpeedMult?: number;
  filamentLastHitTick?: number;
}

export interface Projectile {
  id: number;
  weaponId: string;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  baseDamage: number;
  isCrit: boolean;
  inRedline?: boolean;
  inLaw3Hot?: boolean;
  pierceLeft: number;
  piercedCount: number;
  /** Monotonic cross-bounce enemy pierces preserved across #28 guardrail wall-bounces (undefined unless > 0 at bounce; conditionally hashed). */
  totalPiercedCount?: number;
  bouncesLeft: number;
  bouncedCount: number;
  ricochetTargetId?: number;
  armorShredBonus?: number;
  armorShredMult?: number;
  /** Optional shield-only damage multiplier stamped by #07 cold_bore_burst when fired inside the cold band (only set when > 1; conditionally hashed). */
  coldBoreShieldDamageMult?: number;
  /** Baked #07 cold-bore joint direct damage multiplier stamped on cold-bore projectiles while #12/#28/#30/#32 hit-time boost cards are active (conditionally hashed when > 0). */
  coldBoreJointDirectMult?: number;
  /** Baked #07/#14/#49 empower armor shred bonus stamped when #19 max-stack crit armor shred is active so combined shred caps at MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS (conditionally hashed when > 0). */
  coldBoreArmorShredBaked?: number;
  /** Pending single-hit crit multiplier carried by #19 offspring-kill primed crit until consumed on first enemy hit (unset for natural crits & baseline; conditionally hashed when > 0). */
  offspringPrimedCritMult?: number;
  /** Optional shield-only damage multiplier stamped by #09 alternating_salvo_polarity on odd volleys (only set when > 1; conditionally hashed). */
  oddShieldDamageMult?: number;
  /** True once #12 long_range_acceleration farPierceBonus has been granted to this projectile (conditionally hashed only when true). */
  farPierceGranted?: boolean;
  /** Realized extra pierce already granted by #07 cold_bore_burst when 0 < realized < #12 farPierceBonus so far-zone adds only the remaining delta (conditionally hashed when > 0). */
  coldBoreRealizedPierceBonus?: number;
  /** True once this projectile has scored a qualifying far-zone hit while #12 + #33 defer farPierceBonus to terminal pierceLeft === 0 (conditionally hashed only when true). */
  farZoneHitQualified?: boolean;
  hitIds: number[];
  lifeTicks: number;
  delivery?: TurretDelivery;
  originX?: number;
  originY?: number;
  traveledDist?: number;
  maxRange?: number;
  falloffMaxRange?: number;
  optimalRangeMax?: number;
  farRangeDamageMult?: number;
  knockback?: number;
  pierceDamageRamp?: number;
  pierceArmorShredRamp?: number;
  targetX?: number;
  targetY?: number;
  fuseTicks?: number;
  fuseRemainingTicks?: number;
  mortarProgress?: number;
  blastRadius?: number;
  burnDps?: number;
  burnDurationTicks?: number;
  bladePhase?: BladePhase;
  hoverTicksLeft?: number;
  returnDamageMult?: number;
  returnFlankSign?: number;
  returnProgress?: number;
  returnTotalTicks?: number;
  returnStartX?: number;
  returnStartY?: number;
  bladeMaxPierce?: number;
  wallBouncesLeft?: number;
  hasWallBounced?: boolean;
  isShieldEmpowered?: boolean;
  isAegisForgeShot?: boolean;
  /** Snapshot of firing throttle tier >= 2 for #31 ballistics-casing-bypass (undefined outside #31). */
  isHighThrottleShot?: boolean;
  isDeployableShot?: boolean;
  isRicochetShot?: boolean;
  emberPlantsCount?: number;
  emberVolleyId?: number;
  /** Shot volley identifier (shotsFired+1) stamped while #43/#38/#44/#47 is active for single-volley caps & non-self-transfer. */
  volleyId?: number;
  /** Central turret aimAngle stamped on multi-pellet (count > 1) volleys while #47 twin_beam_filament is active (conditionally hashed). */
  volleyAimAngle?: number;
  /** True on non-center #01 split side beams when #43 pain-shackle is active so outer beams never sever existing shackles. */
  isSplitSideBeam?: boolean;
  furnaceBlastStacks?: number;
  furnaceBlastShotSeq?: number;
  furnaceOutboundMult?: number;
  vacuumHitIds?: number[];
  vacuumFirstHitX?: number;
  vacuumFirstHitY?: number;
  vacuumLaneSpawned?: boolean;
  gearshiftBonusCrit?: number;
  hasDetonatedSlagMine?: boolean;
  /** Count of #33 terminal-pierce kill refunds already used by this projectile (conditionally hashed when > 0). */
  terminalRefundsUsed?: number;
  /** Count of #33 terminal-pierce executions already triggered by this returning_blade projectile (conditionally hashed when > 0). */
  terminalExecutionsUsed?: number;
  /** Actual shot heat share paid per projectile when #32 choke_bore_sabot is active (conditionally hashed when > 0). */
  shotHeatPerProjectile?: number;
  /** Effective crit multiplier baked into `damage` at fire time when #27 kiln_draft_bellows is active (conditionally hashed when > 0). */
  critMultApplied?: number;
  /**
   * Offspring entity IDs spawned by lone non-native fission kills from this projectile
   * that are exempt from being hit by this same straight-line/hover pass (never copied into
   * #08 ricochet children, cleared on #43 guardrail bounce & in-place #08 ricochet, and
   * tick-guarded across tidereel hover->return). Conditionally allocated on lone-fission kill only.
   */
  fissionExemptIds?: number[];
  /**
   * Inclusive tick guard on returning_blade projectiles so a lone-fission kill during the
   * final hover ticks survives immediate hover->return (blocking dt=1..5 free-kill) and
   * clears cleanly once state.tick > fissionExemptUntilTick.
   */
  fissionExemptUntilTick?: number;
  /**
   * Per-ID inclusive expiry ticks aligned 1:1 with `fissionExemptIds` on returning_blade
   * projectiles so an older outbound/early-hover fission child is pruned on hover->return
   * even when a later final-hover kill appends a fresh child (4e913f8c #1).
   */
  fissionExemptUntilTicks?: number[];
  /** Transient intra-tick flag stamped immediately when stepProjectilesAndDamageBody retires a projectile before end-of-loop compaction. */
  consumed?: boolean;
}

export const MAX_DEPLOYABLES = 9;

export type DeployableKind =
  | 'shoulder_autocannon'
  | 'arc_pylon'
  | 'slag_mine_stake'
  | 'thermal_sink_tower'
  | 'weld_drone'
  | 'gravity_barricade';

export interface DeployableEntity {
  readonly id: number;
  readonly kind: DeployableKind;
  x: number;
  y: number;
  radius: number;
  permanent: boolean;
  remainingTicks: number;
  maxTicks: number;
  actionCooldownTicks: number;
  relayCooldownTicks: number;
  hp: number;
  maxHp: number;
  createdAtTick: number;
  side: -1 | 0 | 1;
}

export interface BurnZone {
  id: number;
  x: number;
  y: number;
  radius: number;
  dps: number;
  armorShred?: number;
  remainingTicks: number;
  maxTicks: number;
  createdAtTick?: number;
  /** True when zone.dps already includes (1 + tuningDamageBonus) so #37 avoids tuningMult^2 double-scaling. */
  dpsIncludesTuning?: boolean;
}

export interface PainShackleLink {
  readonly id: number;
  readonly aId: number;
  readonly bId: number;
  remainingTicks: number;
  maxTicks: number;
  cooldownTicksLeft?: number;
  lastTransferVolleyId?: number;
}

export interface VacuumSlipstreamLane {
  readonly id: number; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number;
  readonly halfWidthPx: number; remainingTicks: number; readonly maxTicks: number; readonly createdAtTick: number;
}

export interface CinderletMine {
  readonly id: number; x: number; y: number; fuseTicksLeft: number; readonly maxFuseTicks: number;
  readonly blastRadiusPx: number; readonly damage: number; readonly armorShred: number; readonly createdAtTick: number;
}

export interface ElectricFilament {
  readonly id: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  remainingTicks: number;
  readonly maxTicks: number;
  pulseCooldownTicks: number;
  readonly createdAtTick: number;
}

export type UpgradeCategory = '炮体改造' | '弹道附加' | '生存' | '潮汐' | '野战整备';

/** Optional sim-contract fields accepted on `#19 splitter_frenzy_harvest` rule-hook effects (default undefined = zero behavior change). */
export interface SplitterHarvestOptionalEffectFields {
  /** Cooldown in seconds (>= 0; 0/undefined disabled) gating guaranteed-crit priming on killing any `isOffspring === true` enemy. */
  readonly offspringKillCritPrimeCooldownSec?: number;
  /** Extra armor shred bonus (clamped to [0, 0.30]) granted to main-turret crit hits while `offspringHarvestStacks >= offspringMaxStacksPerTide`. */
  readonly critArmorShredBonusAtMaxStacks?: number;
}

export interface CardModifiers {
  killOverheatCutSec: number;
  killOverheatMaxLockCutRatio: number;
  killHeatRefundMaxPerSec: number;
  killHeatRefundBudget: number;
  missingHpFireRatePer10Pct: number;
  missingHpHeatPer10Pct: number;
  tideRepairMultiplier: number;
  overheatBlastDamage: number;
  overheatBlastRadius: number;
  overheatBlastKnockback: number;
  overheatBlastArmorShred: number;
  overheatExtraLockSec: number;
  ricochetBounces: number;
  ricochetSearchRadius: number;
  ricochetBouncedDamageMult: number;
  ricochetDirectDamageMult: number;
  spawnRateMultiplier: number;
  enemySpeedMultiplier: number;
  breachDamageMultiplier: number;
  cleanClearMaxHullLossRatio: number;
  cleanClearArmorShredBonus: number;
  cleanClearDamageBonus: number;
  cleanClearExtraDraftChoices: number;
  activeTideArmorShredBonus: number;
  activeTideDamageBonus: number;
  pendingDraftChoicesCount: number;
  tuningDamageBonus: number;
  tuningFireRateBonus: number;
  tuningCoolRateBonus: number;
  baseArmorShred: number;
  coldBoreColdThreshold: number;
  coldBoreColdDamageMult: number;
  /** Optional shield-only damage multiplier for #07 cold_bore_burst when firing below coldThreshold (in [1.0, 1.60], unset/<=1 means disabled). */
  coldBoreColdShieldDamageMult?: number;
  coldBoreColdArmorShredBonus: number;
  /** Optional integer bonus pierce for #07 cold_bore_burst when firing below coldThreshold (clamped to [0, 1], unset/<=0 means disabled). */
  coldBorePierceBonus?: number;
  coldBoreHotThreshold: number;
  coldBoreHotDamageMult: number;
  corpseShrapnelRadius: number;
  corpseShrapnelMaxHpRatio: number;
  corpseShrapnelArmorShred: number;
  corpseHealthyThreshold: number;
  corpseHealthyDamageMult: number;
  fieldRepairHoldDelaySec: number;
  fieldRepairPerSec: number;
  fieldRepairHoldTicks: number;
  fieldRepairMaxPerTide: number;
  fieldRepairUsedInTide: number;
  /** Optional post-hold empower duration (sec, clamped to [0, 2.0], unset/<=0 means disabled) for #14 hold_fire_field_repair. */
  fieldRepairPostHoldEmpowerSec?: number;
  /** Optional post-hold empower direct damage multiplier (clamped to [1.0, 1.35], unset/<=1 means disabled) for #14 hold_fire_field_repair. */
  fieldRepairPostHoldDamageMult?: number;
  /** Optional post-hold empower additive armor shred bonus (clamped to [0, 0.25], unset/<=0 means disabled) for #14 hold_fire_field_repair. */
  fieldRepairPostHoldArmorShredBonus?: number;
  /** Optional cap on empowered main-turret volleys per #14 post-hold activation (integer in [1, 6], only set when postHoldEmpowerSec > 0; conditionally hashed when > 0). */
  fieldRepairPostHoldMaxVolleys?: number;
  /** Transient per-hold flag set true ONLY when #14 hold_fire_field_repair heals >= 1.5 HP (or barrier via #51) during voluntary ready-to-fire hold pause while empower is enabled (conditionally hashed when true). */
  fieldRepairRepairedDuringCurrentHold?: boolean;
  /** Remaining combat ticks of active #14 post-hold empower burst (in [1, 120] while active, cleared to undefined on expiry/depletion/overheat/tide reset; conditionally hashed when > 0). */
  fieldRepairPostHoldEmpowerTicksLeft?: number;
  /** Remaining empowered main-turret volleys in the current #14 post-hold activation (integer in [1, 6] while active, cleared to undefined on expiry/depletion/overheat/tide reset; conditionally hashed when > 0). */
  fieldRepairPostHoldVolleysLeft?: number;
  /** Transient voluntary ready-to-fire hold ticks for #14 post-hold empower gating (only set when > 0 and empower enabled; cleared on fire/cooldown/overheat/break/tide reset; conditionally hashed when > 0). */
  fieldRepairPostHoldReadyTicks?: number;
  /** Transient cumulative hull/barrier HP repaired during the current voluntary ready-to-fire hold past holdDelaySec (only set when > 0 and empower enabled; arms empower at >= 1.5 HP; conditionally hashed when > 0). */
  fieldRepairCurrentHoldRepairedHp?: number;
  enemyHpMultiplier: number;
  incomingDamageMultiplier: number;
  /** Optional non-overheated turret heat refunded per kill for #20 mutual_fragility_pact (clamped to [0, 0.75], unset/<=0 means disabled; capped at <= 0.75 heat/sec, never unlocks overheat, skipped when #02 is active, blocked in #22/#26 Redline; conditionally hashed when > 0). */
  mutualFragilityKillHeatRefund?: number;
  /** Sliding token-bucket heat refund used by #20 mutual_fragility_pact (decays by 0.75/60 per tick, cleared to undefined when <= 0 or on tide/phase reset; conditionally hashed when > 0). */
  mutualFragilityHeatRefundBudgetUsed?: number;
  hasAlternatingPolarity: boolean;
  oddDamageMult: number;
  /** Optional shield-only damage multiplier for #09 alternating_salvo_polarity odd volleys (in [1.0, 1.60], unset/<=1 means disabled). */
  oddShieldDamageMult?: number;
  oddArmorShredBonus: number;
  oddKnockbackMult: number;
  evenDamageMult: number;
  evenKnockbackMult: number;
  evenArmorShredMult: number;
  snareSlowSpeedMult: number;
  snareDurationSec: number;
  snareKnockbackMult: number;
  snareDirectDamageMult: number;
  longRangeFarThreshold: number;
  longRangeFarDamageMult: number;
  longRangeFarCritBonus: number;
  longRangeNearThreshold: number;
  longRangeNearDamageMult: number;
  /** Optional integer bonus pierce granted once per non-ricochet linear projectile on a hit beyond longRangeFarThreshold (in [0, 2], unset/<=0 means disabled). */
  longRangeFarPierceBonus?: number;
  spawnWidthMultiplier: number;
  aegisRechargeSec: number;
  aegisReady: boolean;
  aegisCooldownTicks: number;
  /** Optional recharge time shaved (sec, clamped to [0, 1.5], unset/<=0 means disabled) on each enemy kill while #13 aegis plate is recharging. */
  aegisRechargeCutOnKillSec?: number;
  /** Optional minimum real-time recharge floor (sec, clamped to [1.5, aegisRechargeSec], default 2.0 clamped to <= aegisRechargeSec when kill-cut is active) for #13 aegis plate. */
  aegisMinRechargeSec?: number;
  /** Optional turret heat refunded (clamped to [0, 40], unset/<=0 means disabled) when #13 aegis plate actively blocks an incoming attack. */
  aegisHeatRefundOnBlock?: number;
  /** Optional total kill-cut ticks already spent during the current #13 aegis recharge cycle (only set when > 0 while kill-cut is active; reset on recharge completion, damage reset, or tide start). */
  aegisKillCutUsedTicks?: number;
  /** Multiplicative permanent passive cooling penalty accumulated from cards that scale spec.coolRate by < 1 (e.g. #02/#07/#26/#54); undefined means 1. */
  permanentPassiveCoolPenaltyMult?: number;
  /** Multiplicative permanent per-shot damage scale accumulated from #08 charge_release_cadence (> 1, unset means 1; conditionally hashed when > 1). */
  chargeReleaseDamageMult?: number;
  maxHpMultiplier: number;
  /** Multiplicative permanent maxHeat scale accumulated from cards (e.g. #58 thermal_sink_tower_deploy 0.85x) so cooling_capacity tunings stay pick-order commutative; undefined means 1. */
  maxHeatMultiplier?: number;
  counterSalvoShots: number;
  counterSalvoHeatRefund: number;
  counterSalvoFireStaggerSec: number;
  counterSalvoDamageMult: number;
  counterSalvoCooldownSec: number;
  counterSalvoCooldownTicks: number;
  hasManualVentBarrier: boolean;
  ventBarrierMinPeakHeat: number;
  ventBarrierCoolTargetHeat: number;
  ventBarrierGrant: number;
  ventBarrierMax: number;
  ventBarrierOverheatSelfDamage: number;
  ventBarrierHp: number;
  ventBarrierArmed: boolean;
  ventBarrierMaxGrantsPerTide: number;
  ventBarrierGrantsInTide: number;
  salvageExtraArmoredPerTide: number;
  salvageMinExtraTide: number;
  salvagePulseRadius: number;
  salvageNearbyShieldStripRatio: number;
  salvageHullHealOnBreak: number;
  /** Per-tide cap on realized hull HP healed by #17 armor_break_salvage_surge (0 = uncapped). */
  salvageHullHealMaxPerTide: number;
  /** Realized hull HP healed by #17 armor_break_salvage_surge so far during the current tide. */
  salvageHullHealUsedInTide: number;
  splitterExtraOffspring: number;
  splitterExtraPerTide: number;
  splitterMinExtraTide: number;
  offspringCritChancePerKill: number;
  offspringCritMultPerKill: number;
  offspringMaxStacksPerTide: number;
  offspringHarvestStacks: number;
  /** Optional cooldown (sec, > 0) configured by #19 splitter_frenzy_harvest for offspring-kill guaranteed crit priming (conditionally hashed when > 0). */
  offspringKillCritPrimeCooldownSec?: number;
  /** Optional extra armor shred bonus (clamped [0, 0.30]) configured by #19 splitter_frenzy_harvest for main-turret crits at max stacks (conditionally hashed when > 0). */
  offspringMaxStacksCritArmorShredBonus?: number;
  /** Transient #19 guaranteed crit prime charge (max 1; cleared on volley fire, overheat, tide clear, or run reset; conditionally hashed when true). */
  offspringKillCritPrimed?: boolean;
  /** Remaining combat ticks on #19 offspring-kill guaranteed crit prime cooldown (cleared when <= 0, on overheat, tide clear, or run reset; conditionally hashed when > 0). */
  offspringKillCritPrimeCooldownTicks?: number;
}

export interface ExpansionCardModifiers {
  hasGearshiftSurge: boolean;
  gearshiftTriggerCooldownTicks: number;
  gearshiftWindowDurationTicks: number;
  gearshiftMinShots: number;
  gearshiftMaxShots: number;
  gearshiftSurgeHeatMult: number;
  gearshiftSurgeDamageMult: number;
  gearshiftBonusCritChance: number;
  gearshiftStaleThresholdTicks: number;
  gearshiftStaleHeatMult: number;
  gearshiftCooldownTicks: number;
  gearshiftSurgeActive: boolean;
  /** Origin throttle tier shifted FROM when #21 surge triggers (-1 = none, 0..3 = active origin, 4 = flick-back stripped offensive dmg/crit while preserving 0.65x heat vent). */
  gearshiftSurgeOriginTier: number;
  /** True when the active #21 surge was initiated by a downshift (nextTier < prevTier); closes 2-step flick-back bypasses like 1->0->[1 shot]->2->1. */
  gearshiftSurgeStartedDownshift?: boolean;
  gearshiftSurgeWindowTicks: number;
  gearshiftSurgeExpireTicks: number;
  gearshiftSurgeShotsUsed: number;
  sameTierFiringTicks: number;
  gearshiftHoldReleaseTicks: number;
  hasRedlineGovernor: boolean;
  redlineGovHeatMult: number;
  redlineGovPierceBonus: number;
  redlineGovMortarBlastMult: number;
  redlineGovArmorShredBonus: number;
  redlineGovForcedOverheatRatio: number;
  redlineGovSubRedlineDamageMult: number;
  hasSkewerRupture: boolean;
  skewerFirstHitDamageMult: number;
  skewerPerPierceBonus: number;
  skewerMaxRampStacks: number;
  skewerTotalPierceRampHardCap: number;
  skewerRuptureIncomingBonus: number;
  skewerRuptureDurationTicks: number;
  guardrailMaxWallBounces: number;
  guardrailUnbankedDamageMult: number;
  guardrailBankedDamageMult: number;
  guardrailBankedPierceBonus: number;
  guardrailBankedArmorShredBonus: number;
  guardrailBankedRangeMult: number;
  hasOverkillConcussion: boolean;
  overkillDirectDamageMult: number;
  overkillTransferRatio: number;
  overkillRadiusRoadUnits: number;
  overkillConeHalfAngleDeg: number;
  overkillArmorShred: number;
  overkillKnockbackRoadUnits: number;
  overkillMaxBaseDamageMult: number;
  overkillMaxTriggersPerTick: number;
  overkillTriggersThisTick: number;
  overkillVolleyIds?: number[];
  hasEmberDetonator: boolean;
  emberDirectDamageMult: number;
  emberMaxChargesPerTarget: number;
  emberMaxGlobalCharges: number;
  emberChargeDurationTicks: number;
  emberAttachCooldownTicks: number;
  emberHoldFireDetonateTicks: number;
  emberFlatBlastDamage: number;
  emberBaseDamageScale: number;
  emberAutoOverloadDamageMult: number;
  emberBlastRadiusRoadUnits: number;
  emberArmorShred: number;
  emberBurnDurationTicks: number;
  emberBurnDps: number;
  emberHoldFireTicks: number;
  globalEmberChargeCount: number;
  /** Bounded (<=16 pairs = 32 ints) flat [volleyId, count] records capping multi-pellet ember plants per volley (zero-GC). */
  emberVolleyPlants: number[];
  hasArcConductor: boolean;
  arcDirectDamageMult: number;
  arcAnchorDurationTicks: number;
  arcMaxGlobalAnchors: number;
  arcChainRadiusRoadUnits: number;
  arcMaxHops: number;
  arcDamageRatio: number;
  arcArmorShred: number;
  arcDischargeCooldownDurationTicks: number;
  arcDischargeCooldownTicks: number;
  lastArcDischargeTick: number;
  hasAegisDischarge: boolean;
  aegisTideStartShield: number;
  aegisMinMaxBarrier: number;
  aegisHitsPerRefill: number;
  aegisShieldRefillAmount: number;
  aegisForgeCooldownResetTicks: number;
  aegisShieldCostPerTrigger: number;
  aegisDischargeIntervalTicks: number;
  aegisEmpoweredDamageMult: number;
  aegisUnempoweredDirectMult: number;
  aegisEmpoweredArmorShredBonus: number;
  aegisEmpoweredKnockbackRoadUnits: number;
  aegisUnshieldedIncomingMult: number;
  aegisHitCounter: number;
  aegisForgeCooldownTicks: number;
  aegisDischargeCooldownTicks: number;
  aegisEmpoweredWindowTicks: number;
  aegisEmpoweredMaxShots: number;
  aegisEmpoweredRemainingTicks: number;
  aegisEmpoweredShotsLeft: number;
  aegisMaxShieldForgedPerTide: number;
  aegisForgedInTide: number;
  hasShoulderAutocannon: boolean;
  shoulderFireIntervalTicks: number;
  shoulderTurretDamage: number;
  shoulderTurretArmorShred: number;
  shoulderTurretRangePx: number;
  shoulderMaxAmmoCharges: number;
  shoulderTideStartAmmoCharges: number;
  shoulderHeatPerCharge: number;
  shoulderMinBaseHeatFloorRatio: number;
  shoulderAmmoCharges: number;
  shoulderChargeHeatAccumulator: number;
  lastMainHitAsherId: number;
  lastMainHitTick: number;
  hasArcPylon: boolean;
  pylonHeatThreshold: number;
  pylonMinBaseHeatFloorRatio: number;
  pylonLifetimeTicks: number;
  pylonMaxActive: number;
  pylonPulseIntervalTicks: number;
  pylonPulseRadiusRoadUnits: number;
  pylonPulseMaxTargets: number;
  pylonPulseDamage: number;
  pylonPulseArmorShred: number;
  pylonRelayRadiusRoadUnits: number;
  pylonRelayMaxTargets: number;
  pylonRelayDamageRatio: number;
  pylonRelayArmorShred: number;
  pylonRelayCooldownDurationTicks: number;
  pylonGlobalRelayCooldownTicks: number;
  pylonDirectDamageMult: number;
  pylonHeatAccumulator: number;
  hasQuenchDischarge: boolean;
  quenchMinHeatRatio: number;
  quenchCooldownResetTicks: number;
  quenchCooldownTicks: number;
  quenchMinVentHeat: number;
  quenchMaxVentHeat: number;
  quenchRangeRoadUnits: number;
  quenchConeHalfAngleDeg: number;
  quenchBaseDamage: number;
  quenchDamagePerVentedHeat: number;
  quenchArmorShred: number;
  quenchSlowSpeedMult: number;
  quenchSlowDurationTicks: number;
  quenchCoolTierFireRateMult: number;
  quenchRecoveryDurationTicks: number;
  quenchRecoveryTicks: number;
  hasCasingBypass: boolean;
  casingBypassRatio: number;
  casingHeavyArmorShredBonus: number;
  casingUnshieldedDamageMult: number;
  casingSuppressShieldBreak: boolean;
  hasScorchFuelAir: boolean;
  fuelAirArmingGraceTicks: number;
  fuelAirBlastRadiusMult: number;
  fuelAirMaxBlastRadiusPx: number;
  fuelAirRemainingBurnRatio: number;
  fuelAirFlatBonusDamage: number;
  fuelAirMinDamageCap: number;
  fuelAirMaxBaseDamageCapMult: number;
  fuelAirArmorShred: number;
  fuelAirMaxDetonationsPerTick: number;
  fuelAirDetonationsThisTick: number;
  fuelAirHeatMult: number;
  fuelAirMortarBlastMult: number;
  hasPainShackle: boolean;
  shackleLinkTimeoutTicks: number;
  shackleLinkMaxDistRoadUnits: number;
  shackleDurationTicks: number;
  shackleMaxActiveLinks: number;
  shackleBreakDistRoadUnits: number;
  shackleTransferRatio: number;
  shackleBossTransferRatio: number;
  shackleMaxBaseDamageCapMult: number;
  shackleActiveHeatMult: number;
  shackleArmorShred: number;
  shackleDirectDamageMult: number;
  lastShackleTargetId: number;
  lastShackleHitTick: number;
  lastShackleVolleyId: number;
  /** Bounded 8-slot ring buffer of volleyIds that already consumed #01 splitInv restoration for #43 (at most 1 beam/volley; conditionally hashed when non-empty). */
  shackleSplitBoostVolleyIds?: number[];
  hasBulwarkSlam: boolean;
  bulwarkTideStartShield: number;
  bulwarkMinMaxBarrier: number;
  bulwarkAbsorbThreshold: number;
  bulwarkMinShatterAbsorb: number;
  bulwarkCooldownResetTicks: number;
  bulwarkCooldownTicks: number;
  bulwarkMaxCycleAbsorbCap: number;
  bulwarkSlamRadiusRoadUnits: number;
  bulwarkBaseDamage: number;
  bulwarkDamagePerAbsorbed: number;
  bulwarkArmorShred: number;
  bulwarkKnockbackRoadUnits: number;
  bulwarkKbResistBypassRatio: number;
  bulwarkNormalKnockbackMult: number;
  bulwarkDirectDamageMult: number;
  bulwarkAbsorbedAccum: number;
  bulwarkRebuiltInTide: number;
  bulwarkActiveVentDelayTicks?: number;
  bulwarkActiveVentBarrierCost?: number;
  bulwarkActiveVentMinBarrier?: number;
  bulwarkActiveVentTicks?: number;
  hasFurnaceOverpressure: boolean; furnaceStacks: number; furnaceHeatAccum: number; furnaceIdleTicks: number;
  furnaceOverpressureArmed: boolean; furnaceLastBlastShotSeq: number;
  furnaceHeatPerStack?: number; furnaceMaxStacks?: number; furnaceIdleResetTicks?: number;
  furnaceDirectDamageBonusPerStack?: number; furnaceBlastRadiusRoadUnits?: number;
  furnaceBlastDamagePerStack?: number; furnaceBlastDamageCap?: number;
  furnaceBlastArmorShred?: number; furnaceTier3SpreadAddDeg?: number;
  hasVacuumSlipstream: boolean;
  vacuumMinDistinctHits?: number; vacuumLaneDurationTicks?: number; vacuumLaneWidthRoadUnits?: number;
  vacuumMaxActiveLanes?: number; vacuumPullSpeedRoadUnitsPerSec?: number;
  vacuumBossInLaneDamageBonus?: number; vacuumKnockbackMult?: number;
  hasResonanceCrater: boolean; resonanceAnchorX: number; resonanceAnchorY: number; resonanceAnchorStacks: number;
  resonanceAnchorExpireTick: number; resonanceCooldownTicks: number; resonanceMatchedVolleyId: number;
  /** Bounded (<=16) flat zero-GC ring of volley IDs that already matched the #38 anchor. */
  resonanceMatchedVolleyIds: number[];
  resonancePendingVolleyId: number; resonancePendingX: number; resonancePendingY: number;
  resonanceAnchorRadiusRoadUnits?: number; resonanceAnchorDurationTicks?: number;
  resonanceRequiredStacks?: number; resonanceMaxStacksPerVolley?: number; resonanceCooldownResetTicks?: number;
  resonanceCraterRadiusRoadUnits?: number; resonanceDamageScalePerStack?: number; resonanceMaxDamageCap?: number;
  resonanceArmorShred?: number; resonanceKnockbackRoadUnits?: number; resonanceOffAnchorDamageMult?: number;
  hasCapacitorStrike: boolean; capacitorConvertedBaseCrit: number; capacitorChargeCount: number;
  capacitorCooldownTicks: number; capacitorLastVolleyId: number; capacitorVolleyHitsUsed: number;
  capacitorDecayTicks?: number;
  capacitorLastTargetId?: number;
  /** Bounded (<=8) flat zero-GC parallel table tracking per-volley hit budget for #44. */
  capacitorVolleyIds: number[]; capacitorVolleyHits: number[];
  capacitorHitsRequired?: number; capacitorMaxHitsPerVolley?: number; capacitorCooldownResetTicks?: number;
  capacitorChainRadiusRoadUnits?: number; capacitorMaxHops?: number; capacitorBaseDamage?: number;
  capacitorBaseDamageScale?: number; capacitorCritConversionScale?: number; capacitorDamageCap?: number;
  capacitorArmorShred?: number; capacitorStunDurationTicks?: number; capacitorStunImmunityTicks?: number;
  hasSlagMineStake: boolean; slagMineSpawnCooldownTicks: number; slagMineLastFireTick: number;
  slagMineSpawnIntervalTicks?: number; slagMineActiveFireSpanTicks?: number; slagMineArmingDelayTicks?: number;
  slagMineStakeLifetimeTicks?: number; slagMineMaxActiveStakes?: number; slagMineProximityTriggerRoadUnits?: number;
  slagMineProximityDamage?: number; slagMineProximityBlastRoadUnits?: number; slagMineProximityArmorShred?: number;
  slagMineEmpoweredDamage?: number; slagMineEmpoweredBlastRoadUnits?: number; slagMineEmpoweredArmorShred?: number;
  slagMineEmpoweredKnockbackRoadUnits?: number; slagMineBurnRadiusRoadUnits?: number;
  slagMineBurnDurationTicks?: number; slagMineBurnDps?: number; slagMineDirectDamageMult?: number;
  // Batch 3A optional fields (all undefined when unowned -> zero impact on baseline 20-card hashes)
  hasCryoInversion?: boolean; cryoHotPenaltyStartRatio?: number; cryoHotPenaltyPer10Pct?: number;
  cryoOverheatLockReductionRatio?: number; cryoRedlineFireRateMult?: number; cryoRedlineArmorShredBonus?: number;
  hasTerminalExecution?: boolean; terminalInitialPierceDelta?: number; terminalMaxStartingPierceLeft?: number; terminalDamageMult?: number;
  terminalGuaranteedCrit?: boolean; terminalKillPierceRefund?: number; terminalMaxRefundsPerProj?: number;
  hasClusterCinderlets?: boolean; cinderletCount?: number; cinderletCooldownResetTicks?: number;
  cinderletCooldownTicks?: number; cinderletScatterRadiusRoadUnits?: number; cinderletBlastRadiusRoadUnits?: number;
  cinderletArmingTicks?: number; cinderletFuseTicks?: number; cinderletFlatDamage?: number; cinderletBaseDamageScale?: number;
  cinderletDamageCap?: number; cinderletArmorShred?: number; cinderletMaxCritMultCap?: number;
  cinderletMaxGlobal?: number;
  hasTrenchBaffle?: boolean; trenchMeleeDamageMult?: number; trenchRangedDamageMult?: number;
  trenchSpikeRadiusRoadUnits?: number; trenchSpikeDamage?: number; trenchSpikeArmorShred?: number;
  trenchSpikeCooldownResetTicks?: number; trenchSpikeCooldownTicks?: number;
  hasWeldDroneBay?: boolean; weldDroneCount?: number; weldIntervalTicks?: number;
  weldTier0SpeedMult?: number; weldActiveFireSpanTicks?: number; weldBarrierGrant?: number;
  weldBarrierCap?: number; weldMaxBarrierPerTide?: number; weldHullRepairAmount?: number;
  weldMaxHullRepairPerTide?: number; weldCritChanceOverride?: number;
  weldTimerTicks?: number; weldLastFireTick?: number;
  weldBarrierGrantedInTide?: number; weldHullRepairedInTide?: number; weldPulseSeq?: number;
  // Batch 3B optional fields (all undefined when unowned -> zero impact on baseline 20-card hashes)
  hasSlagBleedCooler?: boolean; slagBleedDelayTicks?: number; slagBleedBandDepthRoadUnits?: number;
  slagBleedFiringCoolMult?: number; slagBleedVentingCoolMult?: number;
  slagBleedDpsPerCoolRate?: number; slagBleedMaxBandDps?: number; slagBleedArmorShred?: number;
  slagBleedSlowSpeedMult?: number; slagBleedCeaseTicks?: number; slagBleedActive?: boolean;
  slagBleedHeatRatio?: number; slagBleedCurrentDps?: number;
  hasChokeBoreSabot?: boolean; chokeBoreSpreadMult?: number;
  chokeBorePierceDamageBonusPerStack?: number; chokeBorePierceDamageMaxStacks?: number;
  chokeBoreFirstPierceHeatRefundRatio?: number;
  hasSlagContagion?: boolean; slagContagionRadiusRoadUnits?: number; slagContagionMaxTargets?: number;
  slagContagionBlightDamage?: number; slagContagionArmorShred?: number; slagContagionMaxBaseCapMult?: number;
  slagContagionMaxChainDepth?: number; slagContagionMaxTriggersPerTick?: number;
  slagContagionCleanTargetMult?: number; slagContagionTriggersThisTick?: number;
  slagContagionCooldownTicksLeft?: number;
  hasShredResonance?: boolean; shredResonanceMinHardness?: number; shredResonanceShredPerArc?: number;
  shredResonanceMaxArcs?: number; shredResonanceRadiusRoadUnits?: number; shredResonanceArcDamageRatio?: number;
  shredResonanceMaxBaseCapMult?: number; shredResonanceCooldownResetTicks?: number; shredResonanceCooldownTicks?: number;
  shredResonanceMitigationReduction?: number; shredResonanceDebuffTicks?: number; shredResonanceSoftTargetMult?: number;
  hasEmergencyBulkhead?: boolean; bulkheadInvulnDurationTicks?: number; bulkheadFireRateBoostMult?: number;
  bulkheadPostTriggerCoolMult?: number; bulkheadMinHullLossRatio?: number; bulkheadUsedThisTide?: boolean; bulkheadInvulnTicksLeft?: number;
  bulkheadCoolPenaltyActive?: boolean;
  // Batch 4B-1 staged optional fields (all undefined when unowned -> zero impact on baseline/Batch 1-3 hashes)
  hasVolatileAshfall?: boolean; volatileAshfallEveryNth?: number;
  volatileAshfallHpMult?: number; volatileAshfallSpeedMult?: number;
  volatileAshfallSafeDistRoadUnits?: number; volatileAshfallBlastRadiusRoadUnits?: number;
  volatileAshfallBlastDamage?: number; volatileAshfallBlastArmorShred?: number;
  volatileAshfallNearTurretDamage?: number; volatileAshfallSpawnCounter?: number;
  hasStormPylonSurge?: boolean; stormPylonExtraSpittersPerTide?: number;
  stormPylonMinExtraTide?: number; stormPylonSpitterRangeBonusRoadUnits?: number;
  stormPylonChainMaxHops?: number; stormPylonChainDamage?: number;
  stormPylonChainArmorShred?: number; stormPylonHeatVentOnKill?: number;
  stormPylonCooldownTicks?: number;
  hasThermalShieldCapacitor?: boolean; thermalShieldTideStart?: number;
  thermalShieldIntervalTicks?: number; thermalShieldPeriodicGrant?: number;
  thermalShieldCap?: number; thermalShieldLockCutPerShieldSec?: number;
  thermalShieldCancelThreshold?: number; thermalShieldCancelHeatRatio?: number;
  thermalShieldPassiveCoolMult?: number; thermalShieldTimerTicks?: number;
  thermalShieldMaxRegenPerTide?: number; thermalShieldRegenUsedInTide?: number;
  thermalShieldMaxCancelsPerTide?: number; thermalShieldCancelsUsedInTide?: number;
  thermalShieldLastFireTick?: number;
  // Batch 4B-2 staged optional fields (all undefined when unowned -> zero impact on baseline/Batch 1-3 hashes)
  hasThermalSinkTower?: boolean; thermalSinkHeatThresholdRatio?: number;
  thermalSinkCooldownResetTicks?: number; thermalSinkCooldownTicks?: number;
  thermalSinkDeployDistanceRoadUnits?: number; thermalSinkLifetimeTicks?: number;
  thermalSinkMaxActiveTowers?: number; thermalSinkBonusCoolPerSecPerTower?: number;
  thermalSinkAuraRadiusRoadUnits?: number; thermalSinkAuraDps?: number; thermalSinkAuraArmorShred?: number;
  hasGravityBarricadeRig?: boolean; gravityBarricadeEnemyVitalityMult?: number;
  gravityBarricadeMaxHp?: number; gravityBarricadeRadiusPx?: number;
  gravityBarricadeSlowRadiusRoadUnits?: number; gravityBarricadeSlowSpeedMult?: number;
  gravityBarricadePullSpeedPxPerSec?: number; gravityBarricadeBlastRadiusRoadUnits?: number;
  gravityBarricadeBlastDamage?: number; gravityBarricadeBlastArmorShred?: number;
  gravityBarricadeRebuildTicks?: number; gravityBarricadeLeftRebuildTicks?: number;
  gravityBarricadeRightRebuildTicks?: number;
  // Batch 4A staged optional fields (all undefined when unowned -> zero impact on baseline/Batch 1-3/4B hashes)
  hasKilnDraftBellows?: boolean; kilnDraftIntervalTicks?: number; kilnDraftDurationTicks?: number;
  kilnDraftForcedHeatPerSec?: number; kilnDraftEnemySpeedMult?: number;
  kilnDraftBurnDurationTicks?: number; kilnDraftBurnDps?: number; kilnDraftBurnArmorShred?: number;
  kilnDraftCritMultBonus?: number; kilnDraftCooldownTicks?: number; kilnDraftActiveTicks?: number;
  hasRailCorridorProtocol?: boolean; railCorridorLeftX?: number; railCorridorRightX?: number;
  railCorridorHalfJitterPx?: number; railCorridorYBandPx?: number;
  railCorridorMutualDr?: number; railCorridorSpawnParity?: number;
  hasShatterBreachCharge?: boolean; shatterBreachConeLengthRoadUnits?: number;
  shatterBreachConeHalfAngleDeg?: number; shatterBreachShieldDamageRatio?: number;
  shatterBreachMaxDamageCap?: number; shatterBreachArmorShred?: number;
  shatterBreachKnockbackRoadUnits?: number; shatterBreachShieldEfficiencyMult?: number;
  hasTwinBeamFilament?: boolean; filamentWindowTicks?: number;
  filamentMinDistRoadUnits?: number; filamentMaxDistRoadUnits?: number;
  filamentDurationTicks?: number; filamentMaxActive?: number;
  filamentPulseIntervalTicks?: number; filamentPulseDamage?: number;
  filamentArmorShred?: number; filamentSlowSpeedMult?: number;
  filamentSameSpotDamageMult?: number;
  filamentLastHitX?: number; filamentLastHitY?: number;
  filamentLastHitTick?: number; filamentLastVolleyId?: number; filamentLastVolleyPenalized?: boolean;
  /** Bounded (<=16 records = 80 numbers) flat stride-5 [volleyId, x, y, tick, anchorRank] FIFO pending queue for #47 (zero-GC). */
  filamentPendingVolleys?: number[];
  filamentPrevHitX?: number; filamentPrevHitY?: number; filamentPrevHitTick?: number;
  hasSlagPlateConverter?: boolean; slagPlateConversionMult?: number;
  slagPlateBarrierCapRatio?: number; slagPlateMaxBarrierPerTide?: number;
  slagPlateBarrierConvertedInTide?: number; slagPlateShieldCoolMult?: number;
  slagPlateTuningHealMult?: number;
  lastOfferedRuleCardIds: string[];
  consecutiveNoExpansionDrafts: number;
  poolCardIds: string[];
  emptyCardPool: boolean;
}

export interface UpgradeChoiceView {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly summary: string;
  readonly kind?: TideDraftKind;
  readonly archetype?: CardArchetype;
  readonly rarity?: CardRarity;
  readonly oneLiner?: string;
}

export interface RunSummary {
  readonly outcome: 'victory' | 'defeat';
  readonly finalTide: number;
  readonly kills: number;
  readonly score: number;
  readonly scrap: number;
  readonly elapsedMs: number;
}

export interface FireEvent {
  readonly type: 'fire';
  readonly tick: number;
  readonly weaponId: string;
  readonly muzzleX: number;
  readonly muzzleY: number;
  readonly angle: number;
  readonly heatRatio: number;
  readonly inRedline?: boolean;
  readonly inLaw3Hot?: boolean;
  readonly delivery?: TurretDelivery;
}

export interface HitEvent {
  readonly type: 'hit';
  readonly tick: number;
  readonly targetId: number;
  readonly x: number;
  readonly y: number;
  readonly damage: number;
  readonly isCrit: boolean;
  readonly shieldDamage: number;
  readonly hpDamage: number;
  readonly armorMitigated: number;
  readonly hardness: number;
  readonly piercedCount: number;
  readonly angle: number;
  readonly flashMs: number;
  readonly isCounterSalvo?: boolean;
  readonly bypassedShield?: boolean;
  readonly shieldBroken?: boolean;
}

export interface KillEvent {
  readonly type: 'kill';
  readonly tick: number;
  readonly targetId: number;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly angle: number;
  readonly overkillDamage: number;
  readonly isCrit: boolean;
  readonly isBoss: boolean;
  readonly isSplit: boolean;
  readonly reward: number;
  readonly nearDeathHeat?: number;
}

export interface OverheatEvent {
  readonly type: 'overheat';
  readonly tick: number;
  readonly entered: boolean;
}

export interface ThrottleChangeEvent {
  readonly type: 'throttle_change';
  readonly tick: number;
  readonly tier: ThrottleTier;
  readonly prevTier: ThrottleTier;
}

export interface OverheatBlastEvent {
  readonly type: 'overheat_blast';
  readonly tick: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly hitCount: number;
}

export interface MortarDetonateEvent {
  readonly type: 'mortar_detonate';
  readonly tick: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly damage: number;
  readonly burnDurationTicks: number;
  readonly hitCount: number;
}

export interface TurretHitEvent {
  readonly type: 'turret_hit';
  readonly tick: number;
  readonly targetId: number;
  readonly damage: number;
  readonly remainingHp: number;
  readonly sourceX: number;
  readonly sourceY: number;
  readonly attackKind?: 'breach' | 'melee' | 'spit' | 'barrage';
  readonly isSelfBurn?: boolean;
  readonly blockedByAegis?: boolean;
  readonly appliedHeat?: number;
}

export interface TideStartEvent {
  readonly type: 'tide_start';
  readonly tick: number;
  readonly tide: number;
  readonly totalTides: number;
  readonly isBossTide: boolean;
}

export interface TideClearEvent {
  readonly type: 'tide_clear';
  readonly tick: number;
  readonly tide: number;
}

export interface BossWarningEvent {
  readonly type: 'boss_warning';
  readonly tick: number;
  readonly tide: number;
  readonly name: string;
  readonly leadTicks: number;
  readonly corridorCenterX: number;
  readonly corridorHalfWidth: number;
}

export interface BossSpawnEvent {
  readonly type: 'boss_spawn';
  readonly tick: number;
  readonly bossId: number;
  readonly name: string;
  readonly formIndex: number;
  readonly x: number;
  readonly y: number;
}

export interface BossPhaseChangeEvent {
  readonly type: 'boss_phase_change';
  readonly tick: number;
  readonly targetId: number;
  readonly kind: string;
  readonly name: string;
  readonly fromForm: number;
  readonly toForm: number;
  readonly phaseName: string;
  readonly shieldGranted: number;
}

export interface BossAbilityEvent {
  readonly type: 'boss_ability';
  readonly tick: number;
  readonly targetId: number;
  readonly kind: string;
  readonly abilityKind: BossAbilityKind;
  readonly phase: BossAbilityPhase;
  readonly x: number;
  readonly y: number;
  readonly value: number;
  /** Actual shield shattered by ranged_barrage interrupt backfire (omitted when 0). */
  readonly backfireShieldDamage?: number;
  /** Actual Boss HP drained by bare-core interrupt / furnace backfire (omitted when 0). */
  readonly backfireHpDamage?: number;
  /** True when a `shield_tether` full break (value=0) was caused by a genuine player counterplay kill of the final anchor. */
  readonly counterplayBreak?: boolean;
}

export interface UpgradeOfferedEvent {
  readonly type: 'upgrade_offered';
  readonly tick: number;
  readonly tide: number;
  readonly draftKind?: TideDraftKind;
  readonly choices: readonly UpgradeChoiceView[];
}

export interface UpgradePickedEvent {
  readonly type: 'upgrade_picked';
  readonly tick: number;
  readonly tide: number;
  readonly draftKind?: TideDraftKind;
  readonly cardId: string;
  readonly cardName: string;
  readonly choiceIndex: number;
}

export interface RunEndEvent {
  readonly type: 'run_end';
  readonly tick: number;
  readonly outcome: 'victory' | 'defeat';
  readonly finalTide: number;
  readonly kills: number;
  readonly score: number;
}

export interface GuardrailBounceEvent {
  readonly type: 'guardrail_bounce';
  readonly tick: number;
  readonly x: number;
  readonly y: number;
  readonly side: 'left' | 'right';
}

export interface OverkillBlastEvent {
  readonly type: 'overkill_blast';
  readonly tick: number;
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly damage: number;
  readonly hitCount: number;
  readonly angle?: number;
}

export interface EmberDetonateEvent {
  readonly type: 'ember_detonate';
  readonly tick: number;
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly charges: number;
  readonly damage: number;
  readonly hitCount: number;
  readonly eventSpan?: number;
}

export interface ArcChainEvent {
  readonly type: 'arc_chain';
  readonly tick: number;
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly damage: number;
  readonly viaPylon: boolean;
  readonly arcSource?: 'conductor' | 'shackle' | 'pylon' | 'capacitor' | 'shred_resonance' | 'storm_pylon';
  readonly shredRatio?: number;
}

export interface ShieldDischargeEvent {
  readonly type: 'shield_discharge';
  readonly tick: number;
  readonly shieldSpent: number;
  readonly shieldRemaining: number;
}

export interface DeployableSpawnEvent {
  readonly type: 'deployable_spawn';
  readonly tick: number;
  readonly deployableId: number;
  readonly kind: DeployableKind;
  readonly x: number;
  readonly y: number;
}

export interface DeployableFireEvent {
  readonly type: 'deployable_fire';
  readonly tick: number;
  readonly deployableId: number;
  readonly kind: DeployableKind;
  readonly x: number;
  readonly y: number;
  readonly targetX: number;
  readonly targetY: number;
}

export interface QuenchConeEvent {
  readonly type: 'quench_cone';
  readonly tick: number;
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly rangePx: number;
  readonly halfAngleRad: number;
  readonly ventedHeat: number;
  readonly hitCount: number;
}

export interface FuelAirBlastEvent {
  readonly type: 'fuel_air_blast';
  readonly tick: number;
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly damage: number;
  readonly hitCount?: number;
  readonly eventSpan?: number;
}

export interface BulwarkSlamEvent {
  readonly type: 'bulwark_slam';
  readonly tick: number;
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly damage: number;
  readonly hitCount: number;
}

export interface FurnaceBlastEvent {
  readonly type: 'furnace_blast'; readonly tick: number; readonly x: number; readonly y: number;
  readonly radiusPx: number; readonly stacks: number; readonly damage: number; readonly hitCount: number;
  readonly eventSpan?: number;
}

export interface ResonanceCraterEvent {
  readonly type: 'resonance_crater'; readonly tick: number; readonly x: number; readonly y: number;
  readonly radiusPx: number; readonly damage: number; readonly hitCount: number; readonly eventSpan?: number;
}

export interface CapacitorStrikeEvent {
  readonly type: 'capacitor_strike'; readonly tick: number; readonly x: number; readonly y: number;
  readonly radiusPx: number; readonly damage: number; readonly hopCount: number; readonly stunnedCount: number;
}

export interface SlagMineDetonateEvent {
  readonly type: 'slag_mine_detonate'; readonly tick: number; readonly deployableId: number;
  readonly x: number; readonly y: number; readonly radiusPx: number; readonly damage: number;
  readonly empowered: boolean; readonly hitCount: number; readonly eventSpan?: number;
}

export interface CinderletDetonateEvent {
  readonly type: 'cinderlet_detonate'; readonly tick: number; readonly mineId: number;
  readonly x: number; readonly y: number; readonly radiusPx: number; readonly damage: number;
  readonly hitCount: number; readonly eventSpan?: number;
}

export interface TrenchSpikeEvent {
  readonly type: 'trench_spike'; readonly tick: number; readonly x: number; readonly y: number;
  readonly radiusPx: number; readonly damage: number; readonly hitCount: number; readonly eventSpan?: number;
}

export interface SlagContagionEvent {
  readonly type: 'slag_contagion'; readonly tick: number; readonly x: number; readonly y: number;
  readonly radiusPx: number; readonly damage: number; readonly targetCount: number; readonly chainDepth: number;
  readonly t0x?: number; readonly t0y?: number; readonly t1x?: number; readonly t1y?: number;
  readonly t2x?: number; readonly t2y?: number; readonly eventSpan?: number;
}

export interface EmergencyBulkheadEvent {
  readonly type: 'emergency_bulkhead'; readonly tick: number; readonly invulnTicks: number;
  readonly remainingHp: number;
}

export interface GravityBarricadeBlastEvent {
  readonly type: 'gravity_barricade_blast'; readonly tick: number; readonly deployableId: number;
  readonly side: -1 | 1; readonly x: number; readonly y: number; readonly radiusPx: number;
  readonly damage: number; readonly hitCount: number; readonly eventSpan?: number;
}

export interface VolatileAshfallBlastEvent {
  readonly type: 'volatile_ashfall_blast'; readonly tick: number; readonly targetId: number;
  readonly x: number; readonly y: number; readonly radiusPx: number;
  readonly damage: number; readonly hitCount: number; readonly hitTurret: boolean;
  readonly eventSpan?: number;
}

export interface ThermalShieldCapacitorEvent {
  readonly type: 'thermal_shield_capacitor'; readonly tick: number;
  readonly barrierConsumed: number; readonly cancelledOverheat: boolean;
  readonly lockCutSec: number; readonly resultingHeat: number;
}

export interface KilnDraftWindEvent {
  readonly type: 'kiln_draft_wind'; readonly tick: number;
  readonly active: boolean; readonly durationTicks: number;
}

export interface ShatterBreachConeEvent {
  readonly type: 'shatter_breach_cone'; readonly tick: number;
  readonly targetId: number; readonly x: number; readonly y: number;
  readonly dirAngle: number; readonly lengthPx: number; readonly halfAngleRad: number;
  readonly damage: number; readonly hitCount: number; readonly eventSpan?: number;
}

export interface FilamentSpawnEvent {
  readonly type: 'filament_spawn'; readonly tick: number;
  readonly filamentId: number; readonly x1: number; readonly y1: number;
  readonly x2: number; readonly y2: number; readonly durationTicks: number;
}

export type SimEvent =
  | FireEvent
  | HitEvent
  | KillEvent
  | OverheatEvent
  | ThrottleChangeEvent
  | OverheatBlastEvent
  | MortarDetonateEvent
  | TurretHitEvent
  | TideStartEvent
  | TideClearEvent
  | BossWarningEvent
  | BossSpawnEvent
  | BossPhaseChangeEvent
  | BossAbilityEvent
  | UpgradeOfferedEvent
  | UpgradePickedEvent
  | RunEndEvent
  | GuardrailBounceEvent
  | OverkillBlastEvent
  | EmberDetonateEvent
  | ArcChainEvent
  | ShieldDischargeEvent
  | DeployableSpawnEvent
  | DeployableFireEvent
  | QuenchConeEvent
  | FuelAirBlastEvent
  | BulwarkSlamEvent
  | FurnaceBlastEvent
  | ResonanceCraterEvent
  | CapacitorStrikeEvent
  | SlagMineDetonateEvent
  | CinderletDetonateEvent
  | TrenchSpikeEvent
  | SlagContagionEvent
  | EmergencyBulkheadEvent
  | GravityBarricadeBlastEvent
  | VolatileAshfallBlastEvent
  | ThermalShieldCapacitorEvent
  | KilnDraftWindEvent
  | ShatterBreachConeEvent
  | FilamentSpawnEvent;

export interface SimState {
  seed: number;
  rngState: number;
  tick: number;
  elapsedMs: number;
  phase: SimPhase;
  world: WorldBounds;
  hp: number;
  maxHp: number;
  tide: number;
  totalTides: number;
  tideProgress: number;
  tideState: TideState;
  scrap: number;
  score: number;
  kills: number;
  turret: TurretState;
  ashers: Asher[];
  projectiles: Projectile[];
  burnZones: BurnZone[];
  deployables: DeployableEntity[];
  painShackles?: PainShackleLink[];
  vacuumLanes?: VacuumSlipstreamLane[];
  cinderlets?: CinderletMine[];
  filaments?: ElectricFilament[];
  enableUpgrades: boolean;
  enableOnboardingT1Draft?: boolean;
  enableOnboardingT3Draft?: boolean;
  appliedUpgrades: string[];
  ownedTuningCounts: Record<string, number>;
  killHeatRefund: number;
  clearHealAmount: number;
  rewardMultiplier: number;
  cardMods: CardModifiers;
  expansionMods?: ExpansionCardModifiers;
  upgradeChoices: readonly UpgradeChoiceView[];
  recentOfferedCardIds?: string[];
  activeDraftKind: TideDraftKind | null;
  summary: RunSummary | null;
  nextEntityId: number;
  lastEvents: SimEvent[];
}

export type TideProvider = (tide: number) => TideConfig;

export interface CreateSimOptions {
  readonly turretSpec?: TurretSpec;
  readonly totalTides?: number;
  readonly maxHp?: number;
  readonly clearHealAmount?: number;
  readonly baseArmorShred?: number;
  readonly enableUpgrades?: boolean;
  readonly enableOnboardingT1Draft?: boolean;
  readonly enableOnboardingT3Draft?: boolean;
  readonly startTide?: number;
  readonly tideProvider?: TideProvider;
  readonly upgradeCards?: readonly AnyUpgradeCardDef[];
  readonly includeExpansionCards?: boolean;
  readonly fieldTunings?: readonly FieldTuningDef[];
}
