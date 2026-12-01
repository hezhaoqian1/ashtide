import type {
  FieldTuningDef,
  RecoilTier,
  TideDraftKind,
  TidebringerId,
  TurretDelivery,
  UpgradeCardDef,
} from '../data/types.ts';

export type {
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
  pierceLeft: number;
  piercedCount: number;
  bouncesLeft: number;
  bouncedCount: number;
  ricochetTargetId?: number;
  armorShredBonus?: number;
  armorShredMult?: number;
  hitIds: number[];
  lifeTicks: number;
  delivery?: TurretDelivery;
  originX?: number;
  originY?: number;
  traveledDist?: number;
  maxRange?: number;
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
}

export type UpgradeCategory = '炮体改造' | '弹道附加' | '生存' | '潮汐' | '野战整备';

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
  coldBoreColdArmorShredBonus: number;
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
  enemyHpMultiplier: number;
  incomingDamageMultiplier: number;
  hasAlternatingPolarity: boolean;
  oddDamageMult: number;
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
  spawnWidthMultiplier: number;
  aegisRechargeSec: number;
  aegisReady: boolean;
  aegisCooldownTicks: number;
  maxHpMultiplier: number;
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
  splitterExtraOffspring: number;
  splitterExtraPerTide: number;
  splitterMinExtraTide: number;
  offspringCritChancePerKill: number;
  offspringCritMultPerKill: number;
  offspringMaxStacksPerTide: number;
  offspringHarvestStacks: number;
}

export interface UpgradeChoiceView {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly summary: string;
  readonly kind?: TideDraftKind;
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
  | RunEndEvent;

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
  enableUpgrades: boolean;
  appliedUpgrades: string[];
  ownedTuningCounts: Record<string, number>;
  killHeatRefund: number;
  clearHealAmount: number;
  rewardMultiplier: number;
  cardMods: CardModifiers;
  upgradeChoices: readonly UpgradeChoiceView[];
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
  readonly startTide?: number;
  readonly tideProvider?: TideProvider;
  readonly upgradeCards?: readonly UpgradeCardDef[];
  readonly fieldTunings?: readonly FieldTuningDef[];
}
