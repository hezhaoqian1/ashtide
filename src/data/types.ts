/**
 * Core data contracts for Ashtide (灰潮) — Systems Team (tide-sys).
 * Pure erasable TypeScript with zero runtime dependencies.
 * Designed for Vite standard tsconfig (moduleResolution: "bundler", strict: true)
 * and direct execution under Node 26+.
 */

export const ROAD_LENGTH = 1000;
export const HEAT_MAX = 100;

export const TURRET_IDS = [
  'ridgebreaker',
  'ashrain',
  'cinderlob',
  'mawbore',
  'ashlance',
  'tidereel',
] as const;
export type TurretId = (typeof TURRET_IDS)[number];

export const TURRET_DELIVERIES = [
  'pierce_slug',
  'rapid_stream',
  'delayed_mortar',
  'breach_scatter',
  'escalating_lance',
  'returning_blade',
] as const;
export type TurretDelivery = (typeof TURRET_DELIVERIES)[number];

export const RECOIL_TIERS = ['light', 'medium', 'heavy'] as const;
export type RecoilTier = (typeof RECOIL_TIERS)[number];

export interface TurretStats {
  /** Base damage per projectile, pellet, blade pass, or mortar detonation. */
  readonly damage: number;
  /** Automatic trigger rate (shots per second). */
  readonly fireRate: number;
  /** Projectiles launched per trigger pull. */
  readonly projectileCount: number;
  /** Travel speed along the highway (road units / sec). */
  readonly projectileSpeed: number;
  /** Number of enemies a single projectile can strike before terminating (1 = no extra pierce). */
  readonly pierce: number;
  /** Base angular spread in degrees (0 = dead-center line). */
  readonly spreadDeg: number;
  /** Additional spread in degrees linearly scaled up to HEAT_MAX. */
  readonly heatSpreadDeg: number;
  /** Heat added per shot (0..HEAT_MAX). */
  readonly heatPerShot: number;
  /** Passive cooling per second when not in overheat lock. */
  readonly coolPerSec: number;
  /** Forced silence window (sec) when heat reaches HEAT_MAX. */
  readonly overheatLockSec: number;
  /** Pushback along the highway (road units) on impact. */
  readonly knockback: number;
  /** Fraction (0..1) of enemy shield damage-reduction bypassed on hit. */
  readonly armorShred: number;
  /** Base critical strike probability (0..1). */
  readonly critChance: number;
  /** Critical strike damage multiplier (>= 1). */
  readonly critMultiplier: number;
  /** Maximum engagement reach along the highway (0..ROAD_LENGTH). */
  readonly range: number;
  /** Full-damage distance threshold (road units); equals range for weapons without falloff. */
  readonly optimalRangeMax: number;
  /** Damage multiplier linearly interpolated down to this value at max range (1 = no falloff). */
  readonly farRangeDamageMult: number;
  /** Incremental damage multiplier added per consecutive Ashling pierced (0 = no ramp). */
  readonly pierceDamageRamp: number;
  /** Incremental armor shred added per consecutive Ashling pierced, capped at 1 (0 = no ramp). */
  readonly pierceArmorShredRamp: number;
  /** Fixed fuse delay for delayed_mortar, or apex turnaround delay for returning_blade (0 otherwise). */
  readonly fuseSec: number;
  /** Blast radius for delayed_mortar, or blade cutting/flank-arc width for returning_blade (0 for narrow rays). */
  readonly blastRadius: number;
  /** Damage multiplier on the returning sweep of returning_blade (0 for non-returning weapons). */
  readonly returnDamageMult: number;
  /** Scorched-zone burn damage per second (0 if weapon leaves no burn zone). */
  readonly burnDps: number;
  /** Duration in seconds of lingering burn zone (0 if none). */
  readonly burnDurationSec: number;
}

export interface TurretHull {
  readonly maxHp: number;
  /** Hull repaired automatically upon clearing a tide. */
  readonly tideClearRepair: number;
}

export interface TurretFeel {
  /** Target hitstop freeze duration (ms), per DESIGN.md (30..60ms). */
  readonly hitstopMs: number;
  readonly recoilTier: RecoilTier;
}

export interface TurretDef {
  readonly id: TurretId;
  /** Original Chinese name (e.g. 断脊). */
  readonly name: string;
  /** Short weapon archetype title (e.g. 重轨炮). */
  readonly subtitle: string;
  /** One-sentence mechanical personality explaining how this turret feels & plays differently. */
  readonly personality: string;
  readonly delivery: TurretDelivery;
  readonly stats: TurretStats;
  readonly hull: TurretHull;
  readonly feel: TurretFeel;
  readonly strengths: readonly string[];
  readonly weaknesses: readonly string[];
}

export const CARD_CATEGORIES = [
  'chassis',
  'ballistics',
  'survival',
  'tide',
] as const;
export type CardCategory = (typeof CARD_CATEGORIES)[number];

export const CARD_RARITIES = ['common', 'rare', 'relic'] as const;
export type CardRarity = (typeof CARD_RARITIES)[number];

export const RULE_TARGETS = [
  'fire_cadence',
  'heat_cycle',
  'projectile_trajectory',
  'impact_trigger',
  'damage_scaling_condition',
  'defense_response',
  'tide_economy',
] as const;
export type RuleTarget = (typeof RULE_TARGETS)[number];

export const RULE_TRIGGERS = [
  'on_fire',
  'on_hit',
  'on_kill',
  'on_overheat',
  'on_armor_break',
  'on_player_hit',
  'on_tide_start',
  'on_tide_clear',
  'passive_threshold',
] as const;
export type RuleTrigger = (typeof RULE_TRIGGERS)[number];

/**
 * Typed rule-mutating effects executed by the headless balance simulator and src/sim.
 * Deliberately contains NO unconditional flat-stat-only variants (anti-filler invariant).
 */
export type CardEffect =
  | {
      readonly kind: 'split_projectile';
      /** Multiplier applied to projectileCount per shot (e.g. 3 turns 1 slug into a 3-way fan). */
      readonly countMultiplier: number;
      /** Extra fan angle (deg) across split projectiles. */
      readonly spreadAddDeg: number;
      /** Per-projectile damage multiplier (e.g. 0.5 halves each individual hit). */
      readonly damageMultiplier: number;
      /** Pierce adjustment per projectile (e.g. -1, clamped to >= 1). */
      readonly pierceDelta: number;
      /** Scales stats.blastRadius on split shots: mortar blast radius and returning-blade cutting/arc width (e.g. 0.72). */
      readonly blastRadiusMultiplier: number;
    }
  | {
      readonly kind: 'kill_heat_vent';
      /** Heat immediately vented upon killing an Ashling. */
      readonly heatRefund: number;
      /** Seconds shaved off active overheat lock upon kill (e.g. from burn/mortar kills). */
      readonly overheatLockCutSec: number;
      /** Multiplier on passive cooling rate (< 1 slows idle cooling, forcing aggressive kills). */
      readonly passiveCoolMultiplier: number;
    }
  | {
      readonly kind: 'missing_hp_overdrive';
      /** Bonus fire rate multiplier per 10% missing hull HP (e.g. 0.11 = +11% per 10% missing). */
      readonly fireRatePer10PctMissing: number;
      /** Extra heat-per-shot multiplier per 10% missing hull HP (e.g. 0.06 = +6% heat cost per 10% missing). */
      readonly heatPerShotPer10PctMissing: number;
      /** Multiplier on between-tide automatic hull repair (e.g. 0.5 halves recovery). */
      readonly tideRepairMultiplier: number;
    }
  | {
      readonly kind: 'overheat_blast';
      /** Damage dealt by the thermal blast emitted when hitting HEAT_MAX. */
      readonly damage: number;
      /** Reach from the turret wall (road units) hit by the thermal blast. */
      readonly radius: number;
      /** Knockback applied to all Ashlings caught inside the thermal blast. */
      readonly knockback: number;
      /** Armor bypass fraction (0..1) of the thermal blast. */
      readonly armorShred: number;
      /** Additional seconds added to overheat lock duration after detonating. */
      readonly extraLockSec: number;
    }
  | {
      readonly kind: 'ricochet_on_hit';
      /** Maximum ricochet hops per projectile/fragment. */
      readonly bounces: number;
      /** Search distance along road for next bounce target. */
      readonly searchRadius: number;
      /** Damage multiplier applied to bounced hits (> 1 rewards banking / chaining). */
      readonly bouncedDamageMultiplier: number;
      /** Damage multiplier applied to the initial direct hit (< 1 creates single-target trade-off). */
      readonly directDamageMultiplier: number;
    }
  | {
      readonly kind: 'tide_rush_wager';
      /** Spawn tempo multiplier (> 1 compresses enemy arrival). */
      readonly spawnRateMultiplier: number;
      /** Ashling movement speed multiplier (> 1 raises urgency). */
      readonly enemySpeedMultiplier: number;
      /** Multiplier on damage taken if an Ashling breaches turret defense (> 1 punishes slips). */
      readonly breachDamageTakenMultiplier: number;
      /** Reward for zero-breach tide clear: bonus armor shred for the next tide. */
      readonly cleanClearNextTideArmorShredBonus: number;
      /** Reward for zero-breach tide clear: bonus damage multiplier for the next tide. */
      readonly cleanClearNextTideDamageBonus: number;
      /** Reward for zero-breach tide clear: extra choice slots in the next draft. */
      readonly cleanClearExtraDraftChoices: number;
    };

export interface RuleHook {
  readonly targetRule: RuleTarget;
  readonly trigger: RuleTrigger;
  /** Exact rule changed, stated plainly in Chinese. */
  readonly ruleChangeSummary: string;
  /** How this card alters player aiming, heat, HP, or tide strategy. */
  readonly playstyleShift: string;
  /** Explicit constraint or downside that prevents this card from being a free auto-pick. */
  readonly tradeoffSummary: string;
  readonly effects: readonly CardEffect[];
}

export interface DraftPolicy {
  readonly minTide: number;
  readonly maxStacks: number;
  /** Relative power budget (1..10) used to balance 3-choice draft offers. */
  readonly powerBudget: number;
  readonly excludedTurrets?: readonly TurretId[];
  readonly exclusiveGroup?: string;
}

export interface UpgradeCardDef {
  readonly id: string;
  /** Original Chinese card name. */
  readonly name: string;
  readonly category: CardCategory;
  readonly rarity: CardRarity;
  readonly tags: readonly string[];
  readonly ruleHook: RuleHook;
  readonly draftPolicy: DraftPolicy;
}

export const ASHLING_ARCHETYPES = [
  'crawler',
  'sprinter',
  'armored',
  'splitter',
  'spitter',
] as const;
export type AshlingArchetype = (typeof ASHLING_ARCHETYPES)[number];

export interface AshlingDef {
  readonly id: string;
  /** Original Chinese Ashling name (敌人统称「灰者」). */
  readonly name: string;
  readonly archetype: AshlingArchetype;
  readonly hp: number;
  /** Protective carapace/shield pool; while > 0, incoming damage is reduced by shieldDamageReduction. */
  readonly shield: number;
  readonly shieldDamageReduction: number;
  /** Forward march speed along the highway (road units / sec). */
  readonly speed: number;
  /** Damage inflicted per attack against the turret hull. */
  readonly contactDamage: number;
  /** Stop distance from turret wall (0 = melee contact; > 0 = ranged spitter). */
  readonly attackRange: number;
  readonly attackCooldownSec: number;
  /** For splitter archetype: Ashling ID spawned on death. */
  readonly splitIntoId?: string;
  /** Number of offspring spawned on death. */
  readonly splitCount?: number;
  /** Hit-flash hardness (0..1): harder enemies flash shorter per DESIGN.md. */
  readonly armorHardness: number;
  /** Knockback resistance (0..1): 1 = immune to pushback. */
  readonly knockbackResist: number;
  /** Threat weight for tide budgeting. */
  readonly threatWeight: number;
}

export const TIDE_PHASES = ['onboarding', 'branching', 'endgame'] as const;
export type TidePhase = (typeof TIDE_PHASES)[number];

export interface TideSpawnGroup {
  readonly ashlingId: string;
  readonly count: number;
  readonly startDelaySec: number;
  readonly intervalSec: number;
}

export interface TideDef {
  readonly tideNumber: number;
  /** Original Chinese tide name (波次统称「潮」). */
  readonly label: string;
  readonly phase: TidePhase;
  readonly isEliteTide: boolean;
  /** Scalar applied to Ashling HP/shield on this tide to shape difficulty progression. */
  readonly hpScale: number;
  readonly groups: readonly TideSpawnGroup[];
}
