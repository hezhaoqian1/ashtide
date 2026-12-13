import type { AshlingEliteAffixId } from '../data/ashlingsExpansion';

export type { AshlingEliteAffixId } from '../data/ashlingsExpansion';

export type WeaponKind =
  | 'heavy_cannon'
  | 'autocannon'
  | 'scattergun'
  | 'pierce_lance'
  | 'boomerang_blade'
  | 'incendiary_mortar';

export type EnemyArchetype =
  | 'crawler'
  | 'rusher'
  | 'armored'
  | 'splitter'
  | 'spitter'
  | 'boss';

export type BattlePhase = 'combat' | 'upgrade' | 'boss_intro' | 'victory' | 'defeat';

export type RenderThrottleTier = 0 | 1 | 2 | 3;

export interface RenderRoadBounds {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly orientation?: 'vertical' | 'horizontal';
}

export interface RenderTurretSnapshot {
  readonly x: number;
  readonly y: number;
  readonly aimAngle: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly heat: number;
  readonly maxHeat: number;
  readonly overheated: boolean;
  readonly weaponId: WeaponKind;
  readonly throttleTier?: RenderThrottleTier;
  readonly throttleLabel?: string;
  readonly inRedlineZone?: boolean;
  readonly redlineMinRatio?: number;
  readonly redlineMaxRatio?: number;
  readonly redlineDamageBonus?: number;
}

export interface RenderEnemySnapshot {
  readonly id: string;
  readonly kind: EnemyArchetype;
  readonly species?: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield: number;
  readonly maxShield: number;
  readonly isBoss?: boolean;
  readonly hardness?: number;
  readonly formIndex?: number;
  readonly telegraphKind?: 'heat_flare' | 'lunge_surge' | 'ranged_barrage' | null;
  readonly telegraphProgress?: number;
  readonly surgeActive?: boolean;
  readonly escortAuraRadius?: number;
  readonly bulwarkAuraRadius?: number;
  readonly enraged?: boolean;
  readonly chargeRatio?: number;
  readonly stopRange?: number;
  readonly stunTicksLeft?: number;
  readonly selfDestructOnAttack?: boolean;
  readonly shieldBlocksPierce?: boolean;
  readonly phaseTransitionActive?: boolean;
  readonly entranceActive?: boolean;
  readonly summonerBossId?: string;
  readonly shieldTetherActive?: boolean;
  readonly shieldTetherCount?: number;
  readonly eliteAffix?: AshlingEliteAffixId;
}

export interface RenderProjectileSnapshot {
  readonly id: string;
  readonly weaponId: WeaponKind;
  readonly x: number;
  readonly y: number;
  readonly prevX: number;
  readonly prevY: number;
  readonly radius: number;
  readonly piercedCount: number;
  readonly isCrit?: boolean;
  readonly inRedline?: boolean;
}

export interface RenderWorldSnapshot {
  readonly tick: number;
  readonly elapsedMs: number;
  readonly width: number;
  readonly height: number;
  readonly defenseLineY?: number;
  readonly road: RenderRoadBounds;
  readonly phase: BattlePhase;
  readonly tide: number;
  readonly totalTides: number;
  readonly tideProgress: number;
  readonly kills: number;
  readonly turret: RenderTurretSnapshot;
  readonly enemies: readonly RenderEnemySnapshot[];
  readonly projectiles: readonly RenderProjectileSnapshot[];
  readonly bossWarningActive?: boolean;
  readonly bossWarningProgress?: number;
  readonly bossWarningName?: string;
  readonly bossCorridorCenterX?: number;
  readonly bossCorridorHalfWidth?: number;
}

export interface RenderFireEvent {
  readonly type: 'fire';
  readonly weaponId: WeaponKind;
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly recoil?: number;
  readonly isCrit?: boolean;
  readonly inRedline?: boolean;
}

export interface RenderHitEvent {
  readonly type: 'hit';
  readonly targetId: string;
  readonly x: number;
  readonly y: number;
  readonly damage: number;
  readonly isCrit: boolean;
  readonly shieldDamage: number;
  readonly hpDamage: number;
  readonly armorMitigated: boolean;
  readonly hardness: number;
  readonly piercedCount: number;
  readonly angle: number;
  readonly entityX?: number;
  readonly entityY?: number;
  readonly entityRadius?: number;
}

export interface RenderKillEvent {
  readonly type: 'kill';
  readonly targetId: string;
  readonly kind: EnemyArchetype;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly angle: number;
  readonly overkillDamage: number;
  readonly isBoss: boolean;
  readonly isSplit: boolean;
}

export interface RenderOverheatEvent {
  readonly type: 'overheat';
  readonly x: number;
  readonly y: number;
  readonly heat: number;
  readonly maxHeat: number;
}

export interface RenderThrottleChangeEvent {
  readonly type: 'throttle_change';
  readonly tier: RenderThrottleTier;
  readonly prevTier: RenderThrottleTier;
}

export interface RenderTurretHitEvent {
  readonly type: 'turret_hit';
  readonly x: number;
  readonly y: number;
  readonly damage: number;
  readonly angle: number;
  readonly hpRemaining: number;
}

export interface RenderTideStartEvent {
  readonly type: 'tide_start';
  readonly tide: number;
  readonly totalTides: number;
}

export interface RenderTideClearEvent {
  readonly type: 'tide_clear';
  readonly tide: number;
  readonly totalTides: number;
}

export interface RenderBossWarningEvent {
  readonly type: 'boss_warning';
  readonly tide: number;
  readonly name: string;
  readonly leadTicks: number;
  readonly corridorCenterX: number;
  readonly corridorHalfWidth: number;
}

export interface RenderBossSpawnEvent {
  readonly type: 'boss_spawn';
  readonly targetId: string;
  readonly x: number;
  readonly y: number;
  readonly tide: number;
}

export interface RenderBossPhaseChangeEvent {
  readonly type: 'boss_phase_change';
  readonly targetId: string;
  readonly kind: string;
  readonly name: string;
  readonly fromForm: number;
  readonly toForm: number;
  readonly phaseName: string;
  readonly shieldGranted: number;
}

export interface RenderBossAbilityEvent {
  readonly type: 'boss_ability';
  readonly targetId: string;
  readonly kind: string;
  readonly abilityKind:
    | 'heat_flare'
    | 'lunge_surge'
    | 'summon'
    | 'ranged_barrage'
    | 'shield_tether'
    | 'charge_interrupt'
    | 'rule_override';
  readonly phase: 'telegraph' | 'trigger';
  readonly x: number;
  readonly y: number;
  readonly value: number;
  readonly backfireShieldDamage?: number;
  /** Actual Boss HP drained by bare-core interrupt / furnace backfire (omitted when 0). */
  readonly backfireHpDamage?: number;
  readonly counterplayBreak?: boolean;
}

export type RenderSimEvent =
  | RenderFireEvent
  | RenderHitEvent
  | RenderKillEvent
  | RenderOverheatEvent
  | RenderThrottleChangeEvent
  | RenderTurretHitEvent
  | RenderTideStartEvent
  | RenderTideClearEvent
  | RenderBossWarningEvent
  | RenderBossSpawnEvent
  | RenderBossPhaseChangeEvent
  | RenderBossAbilityEvent;

export interface SimPresentationAdapter<TSimSnapshot, TSimEvent> {
  toRenderSnapshot(simSnapshot: TSimSnapshot): RenderWorldSnapshot;
  toRenderEvents(simEvents: readonly TSimEvent[], simSnapshot?: TSimSnapshot): RenderSimEvent[];
}

export function createIdentityAdapter(): SimPresentationAdapter<
  RenderWorldSnapshot,
  RenderSimEvent
> {
  return {
    toRenderSnapshot(simSnapshot: RenderWorldSnapshot): RenderWorldSnapshot {
      return simSnapshot;
    },
    toRenderEvents(simEvents: readonly RenderSimEvent[]): RenderSimEvent[] {
      return simEvents.slice();
    },
  };
}
