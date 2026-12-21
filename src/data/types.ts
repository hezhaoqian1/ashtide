/**
 * Core data contracts for Ashtide (灰潮) — Systems Team (tide-sys).
 * Pure erasable TypeScript with zero runtime dependencies.
 * Designed for Vite standard tsconfig (moduleResolution: "bundler", strict: true)
 * and direct execution under Node 26+.
 */

export const ROAD_LENGTH = 1000;
export const HEAT_MAX = 100;
/** Half-width of the active spawn corridor along the highway lateral axis (y ∈ [-LANE_HALF_WIDTH, +LANE_HALF_WIDTH]). */
export const LANE_HALF_WIDTH = 95;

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
  /** Pushback on impact (1D balance sim treats as road units; live 60Hz src/sim applies directly in world-px without 0.75x scaling, i.e., 50 = 50px ≈ 66.7 road units). */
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
      /** Optional cap on heat vented per second via kills (prevents infinite cooling under dense hordes). */
      readonly maxHeatRefundPerSec?: number;
      /** Seconds shaved off active overheat lock upon kill (e.g. from burn/mortar kills). */
      readonly overheatLockCutSec: number;
      /** Optional cap on the fraction of initial overheat lock duration that kills can shave per overheat cycle (0..1, default 0.5). */
      readonly maxLockCutRatio?: number;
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
      /** Optional passive heat-per-shot multiplier (> 1) so disciplined hold-below-overheat players still pay a real thermal tax. */
      readonly heatPerShotMultiplier?: number;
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
      /** Optional tolerated hull-loss ratio of maxHp (0..0.25, default 0) that still qualifies as a clean/disciplined tide clear under dense hordes. */
      readonly cleanClearMaxHullLossRatio?: number;
      /** Reward for disciplined tide clear (total hull loss <= cleanClearMaxHullLossRatio, default 0): bonus armor shred for the next tide. */
      readonly cleanClearNextTideArmorShredBonus: number;
      /** Reward for disciplined tide clear (total hull loss <= cleanClearMaxHullLossRatio, default 0): bonus damage multiplier for the next tide. */
      readonly cleanClearNextTideDamageBonus: number;
      /** Reward for disciplined tide clear (total hull loss <= cleanClearMaxHullLossRatio, default 0): extra choice slots in the next draft. */
      readonly cleanClearExtraDraftChoices: number;
    }
  | {
      readonly kind: 'cold_bore_burst';
      /** Heat threshold (0..HEAT_MAX) below which shots receive the cold-bore bonus. */
      readonly coldThreshold: number;
      /** Damage multiplier when firing below coldThreshold (> 1). */
      readonly coldDamageMultiplier: number;
      /** Optional shield-only damage multiplier when firing below coldThreshold (in [1.0, 1.60], default 1.0). */
      readonly coldShieldDamageMultiplier?: number;
      /** Bonus armor shred added when firing below coldThreshold. */
      readonly coldArmorShredBonus: number;
      /** Optional integer bonus pierce added to non-mortar projectiles fired below coldThreshold (floored/clamped to [0, 1], default 0). */
      readonly coldPierceBonus?: number;
      /** Heat threshold above which shots suffer the hot-barrel penalty. */
      readonly hotThreshold: number;
      /** Damage multiplier when firing above hotThreshold (< 1). */
      readonly hotDamageMultiplier: number;
      /** Passive cooling rate multiplier (< 1) so maintaining cold-bore taps incurs genuine heat-economy cost. */
      readonly passiveCoolMultiplier: number;
    }
  | {
      readonly kind: 'charge_release_cadence';
      /** Fire rate multiplier (< 1 slows firing into heavy charge shots). */
      readonly fireRateMultiplier: number;
      /** Damage multiplier per charged shot (> 1). */
      readonly damageMultiplier: number;
      /** Bonus pierce added per charged shot. */
      readonly pierceBonus: number;
      /** Knockback multiplier per charged shot (> 1). */
      readonly knockbackMultiplier: number;
      /** Heat-per-shot multiplier (> 1). */
      readonly heatPerShotMultiplier: number;
    }
  | {
      readonly kind: 'alternating_salvo_polarity';
      /** Odd-shot damage multiplier (< 1, armor-cracking shot). */
      readonly oddDamageMultiplier: number;
      /** Odd-shot bonus armor shred (> 0). */
      readonly oddArmorShredBonus: number;
      /** Odd-shot knockback multiplier (e.g. 0 disables shove on breaker shot). */
      readonly oddKnockbackMultiplier: number;
      /** Even-shot damage multiplier (> 1, concussive follow-up). */
      readonly evenDamageMultiplier: number;
      /** Even-shot knockback multiplier (> 1, scales proportionally with each turret's native knockback). */
      readonly evenKnockbackMultiplier: number;
      /** Even-shot armor shred multiplier (e.g. 0 strips shred on shove shot). */
      readonly evenArmorShredMultiplier: number;
      /** Optional odd-shot shield-only damage multiplier ([1.0, 1.60], applied only to shield absorption so odd shots break shields even when base shred saturates 100%). */
      readonly oddShieldDamageMultiplier?: number;
    }
  | {
      readonly kind: 'corpse_shrapnel_burst';
      /** Blast radius around killed Ashling. */
      readonly radius: number;
      /** Fraction of the killed Ashling's max HP dealt as AoE shrapnel damage. */
      readonly maxHpDamageRatio: number;
      /** Armor shred applied by corpse shrapnel. */
      readonly armorShred: number;
      /** Target current-HP ratio threshold above which direct hits suffer opening penalty. */
      readonly healthyTargetThreshold: number;
      /** Direct damage multiplier against enemies above healthyTargetThreshold (< 1). */
      readonly healthyTargetDamageMultiplier: number;
    }
  | {
      readonly kind: 'impact_snare_anchor';
      /** Movement speed multiplier applied to snared enemies (< 1, e.g. 0.58 = 42% slow). */
      readonly slowSpeedMultiplier: number;
      /** Snare duration in seconds (refreshed on hit, non-stacking). */
      readonly durationSec: number;
      /** Global knockback multiplier (0 disables all knockback). */
      readonly knockbackMultiplier: number;
      /** Direct hit damage multiplier (< 1). */
      readonly directDamageMultiplier: number;
    }
  | {
      readonly kind: 'long_range_acceleration';
      /** Distance beyond which projectiles gain bonus damage and crit power. */
      readonly farThreshold: number;
      /** Damage multiplier beyond farThreshold (> 1). */
      readonly farDamageMultiplier: number;
      /** Bonus crit chance added beyond farThreshold. */
      readonly farCritChanceBonus: number;
      /** Distance closer than which projectiles suffer close-range penalty. */
      readonly nearThreshold: number;
      /** Damage multiplier inside nearThreshold (< 1). */
      readonly nearDamageMultiplier: number;
      /** Optional integer bonus pierce granted once per non-ricochet linear projectile on a hit beyond farThreshold (floored/clamped to [0, 2], default 0). */
      readonly farPierceBonus?: number;
    }
  | {
      readonly kind: 'regenerating_aegis_plate';
      /** Seconds without taking damage required to regenerate the single-hit aegis plate. */
      readonly rechargeSec: number;
      /** Permanent max hull HP multiplier (< 1, e.g. 0.70 = -30% max HP). */
      readonly maxHpMultiplier: number;
      /** Optional recharge time shaved (in seconds, clamped to [0, 1.5], default 0) on each enemy kill while the aegis plate is recharging. */
      readonly rechargeCutOnKillSec?: number;
      /** Optional minimum real-time recharge floor (in seconds, clamped to [1.5, rechargeSec], default 2.0 clamped to <= rechargeSec when rechargeCutOnKillSec > 0) so dense kills cannot trigger instant plate loops. */
      readonly minRechargeSec?: number;
      /** Optional turret heat refunded (clamped to [0, 40], default 0) when the aegis plate actively blocks an incoming attack (no-op when heat <= 0 or overheated). */
      readonly heatRefundOnBlock?: number;
    }
  | {
      readonly kind: 'hold_fire_field_repair';
      /** Continuous non-firing, non-overheated delay before field welding begins (sec). */
      readonly holdDelaySec: number;
      /** Hull HP repaired per second while actively holding fire. */
      readonly repairPerSec: number;
      /** Multiplier on automatic between-tide hull repair (0 disables between-tide heal). */
      readonly tideRepairMultiplier: number;
      /** Optional maximum HP repaired via active field welding within a single tide (caps close-range baiting sustain). */
      readonly maxRepairPerTide?: number;
      /** Optional post-hold empower window duration in seconds (clamped to [0, 2.0], default 0 = disabled) granted upon resuming main turret fire after a hold-fire pause that actually healed > 0 HP. */
      readonly postHoldEmpowerSec?: number;
      /** Optional direct damage multiplier during the post-hold empower window (clamped to [1.0, 1.35], default 1). */
      readonly postHoldDamageMultiplier?: number;
      /** Optional additive armor shred bonus during the post-hold empower window (clamped to [0, 0.25], default 0). */
      readonly postHoldArmorShredBonus?: number;
      /** Optional maximum empowered main-turret volleys per post-hold activation (integer clamped to [1, 6], defaults to 6 whenever postHoldEmpowerSec > 0). */
      readonly postHoldMaxVolleys?: number;
    }
  | {
      readonly kind: 'hit_triggered_counter_salvo';
      /** Number of free zero-heat counter shots fired at the attacker on taking hull damage. */
      readonly counterShots: number;
      /** Heat immediately vented when taking hull damage. */
      readonly heatRefundOnHit: number;
      /** Recoil stagger delay (sec) added to normal fire cooldown upon taking hull damage. */
      readonly fireStaggerSec: number;
      /** Internal cooldown (sec) between counter-salvo triggers so swarm bites cannot machine-gun zero-heat snipes. Required (> 0) by validateGameData; optional in TS only for synthetic unit-test fixtures. */
      readonly counterCooldownSec?: number;
      /** Optional damage multiplier in (0, 1] applied to each counter shot (default 1.0). */
      readonly counterDamageMultiplier?: number;
    }
  | {
      readonly kind: 'manual_vent_barrier';
      /** Minimum heat reached before pausing to qualify for a disciplined vent. */
      readonly minPeakHeat: number;
      /** Cool-down target heat threshold that completes the vent and awards barrier. */
      readonly coolTargetHeat: number;
      /** Temporary barrier HP gained on completing a disciplined manual vent (persists across tides, wiped on overheat). */
      readonly barrierGrant: number;
      /** Maximum temporary barrier pool allowed at once. */
      readonly maxBarrier: number;
      /** Self-inflicted hull burn damage whenever the player slips into overheat. */
      readonly overheatSelfDamage: number;
      /** Optional maximum number of barrier grants earned within a single tide (caps close-range baiting spam). */
      readonly maxGrantsPerTide?: number;
    }
  | {
      readonly kind: 'armor_break_salvage_surge';
      /** Extra armored Ashlings appended to each tide starting from minExtraTide. */
      readonly extraArmoredPerTide: number;
      /** Earliest tide number that receives extra armored Ashlings. */
      readonly minExtraTide: number;
      /** Corrosive pulse radius upon breaking any enemy shield. */
      readonly pulseRadius: number;
      /** Fraction of remaining shield stripped from nearby Ashlings by the pulse. */
      readonly nearbyShieldStripRatio: number;
      /** Hull HP salvaged upon breaking any enemy shield. */
      readonly hullHealOnBreak: number;
      /** Optional per-tide cap on total hull HP salvaged from shield breaks. */
      readonly maxHealPerTide?: number;
    }
  | {
      readonly kind: 'corridor_chokepoint_compression';
      /** Multiplier applied to corridor spawn half-width (< 1 compresses into a tight lane). */
      readonly spawnWidthMultiplier: number;
      /** Global Ashling HP and shield multiplier (> 1 trade-off). */
      readonly enemyHpMultiplier: number;
    }
  | {
      readonly kind: 'splitter_frenzy_harvest';
      /** Extra offspring spawned whenever a splitter Ashling dies. */
      readonly extraOffspringPerSplit: number;
      /** Extra splitter Ashlings appended per tide starting from minExtraTide. */
      readonly extraSplittersPerTide: number;
      /** Earliest tide number receiving extra splitters. */
      readonly minExtraTide: number;
      /** Crit chance bonus gained per offspring killed during the current tide. */
      readonly critChancePerOffspringKill: number;
      /** Crit damage multiplier bonus gained per offspring killed during the current tide. */
      readonly critMultPerOffspringKill: number;
      /** Maximum stacks per tide (resets each tide). */
      readonly maxStacksPerTide: number;
      /** Optional cooldown in seconds ((0, 60]; 0/undefined disabled) gating guaranteed-crit priming on killing an offspring enemy (Core Slice BJ R2). */
      readonly offspringKillCritPrimeCooldownSec?: number;
      /** Optional extra armor shred bonus ([0, 0.30]; 0/undefined disabled) granted to main-turret crits at max offspring stacks (Core Slice BJ R2). */
      readonly critArmorShredBonusAtMaxStacks?: number;
    }
  | {
      readonly kind: 'mutual_fragility_pact';
      /** Global Ashling HP and shield multiplier (< 1 makes all enemies fragile). */
      readonly enemyHpMultiplier: number;
      /** Global incoming hull damage multiplier (> 1 makes mistakes lethal). */
      readonly incomingDamageMultiplier: number;
      /** Global Ashling movement speed multiplier (> 1 raises pace). */
      readonly enemySpeedMultiplier: number;
      /** Optional non-overheated turret heat refunded per enemy kill (clamped to [0, 0.75], default 0 = disabled; capped at <= 0.75 heat/sec matching #807 Core Slice BE R2, NEVER unlocks or cuts overheat, skipped when #02 kill_heat_vent is active, blocked in #22/#26 Redline). */
      readonly killHeatRefund?: number;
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
  /** When true, card is only eligible if the turret has native burn or owns a burn-source card. */
  readonly requiresBurnSource?: boolean;
  /** When true, card is only eligible if the build has an active status/debuff source (burn, snare, slag, bleed, arc, or shred). */
  readonly requiresStatusSource?: boolean;
  /** Bidirectional card-ID exclusions (if either card is owned, neither may be drafted). */
  readonly conflictsWithCardIds?: readonly string[];
}

/** Minimal structural card shape accepted by Draft Engine v2 (satisfied by both base UpgradeCardDef and ExpansionUpgradeCardDef). */
export interface DraftableCardDef {
  readonly id: string;
  readonly name: string;
  readonly category: CardCategory;
  readonly rarity: CardRarity;
  readonly tags: readonly string[];
  readonly ruleHook: {
    readonly targetRule: RuleTarget;
    readonly effects: readonly { readonly kind: string }[];
  };
  readonly draftPolicy: DraftPolicy;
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
  /** Original Chinese tide name (「潮」). */
  readonly label: string;
  readonly phase: TidePhase;
  readonly isEliteTide: boolean;
  /** Scalar applied to Ashling HP/shield on this tide to shape difficulty progression. */
  readonly hpScale: number;
  readonly groups: readonly TideSpawnGroup[];
}

export interface DraftRng {
  /** Returns deterministic float in [0, 1). */
  next(): number;
}

export type DraftCategoryBalanceMode = 'auto' | 'strict' | 'proportional';

export interface CardEligibilityContext {
  /** Explicit override for whether the build has an active burn source. When omitted, inferred from turret native burn and owned burn-source cards. */
  readonly hasBurnSource?: boolean;
  /** Explicit override for whether the build has an active negative-status source. When omitted, inferred from turret native burn and owned status-applying cards. */
  readonly hasStatusSource?: boolean;
  /** Optional external owned card IDs (in addition to positive entries in ownedStacks) used for bidirectional conflictsWithCardIds and burn-source inference. */
  readonly ownedCardIds?: ReadonlySet<string>;
  /** Optional full card catalog used to resolve reverse conflictsWithCardIds and burn sources when `cards` is a filtered subset. */
  readonly allCards?: readonly DraftableCardDef[];
  /** Optional custom predicate (e.g. meta unlock or implementation gate). */
  readonly canDraftCard?: (card: DraftableCardDef) => boolean;
}

export interface DraftOfferOptions<TCard extends DraftableCardDef = UpgradeCardDef> {
  readonly cards: readonly TCard[];
  readonly turretId: TurretId;
  readonly tideNumber: number;
  readonly ownedStacks: ReadonlyMap<string, number>;
  readonly ownedExclusiveGroups?: ReadonlySet<string>;
  readonly offerCount: number;
  readonly rng: DraftRng;
  /** Maximum allowed powerBudget spread (max - min) within a single offer when eligible pool allows. Default 2. */
  readonly maxBudgetSpread?: number;
  /** Explicit burn-source override for requiresBurnSource cards (auto-inferred when omitted). */
  readonly hasBurnSource?: boolean;
  /** Explicit status-source override for requiresStatusSource cards (auto-inferred when omitted). */
  readonly hasStatusSource?: boolean;
  /** Optional external owned card IDs used alongside ownedStacks for bidirectional conflictsWithCardIds. */
  readonly ownedCardIds?: ReadonlySet<string>;
  /** Optional full catalog for reverse conflict & burn-source resolution when `cards` is a subset. */
  readonly allCards?: readonly DraftableCardDef[];
  /** Optional custom eligibility gate (e.g. meta unlock or implemented-effect check). */
  readonly canDraftCard?: (card: TCard) => boolean;
  /** Soft anti-repeat set/list: recently offered card IDs are deprioritized when enough fresh alternatives exist. */
  readonly recentOfferedCardIds?: ReadonlySet<string> | readonly string[];
  /** Uniform dry-streak slot pity: when non-empty and viable, ensures 1 slot is drawn uniformly from these preferred IDs. */
  readonly preferredCardIds?: ReadonlySet<string> | readonly string[];
  /** Category diversity policy: 'auto' keeps bit-identical strict diversity on balanced pools and switches to proportional slot-deferred diversity on skewed pools (e.g. 40-card pool). */
  readonly categoryBalanceMode?: DraftCategoryBalanceMode;
}

export interface DraftOfferResult<TCard extends DraftableCardDef = UpgradeCardDef> {
  readonly choices: readonly TCard[];
  readonly budgetSpread: number;
  readonly distinctCategories: number;
  readonly distinctRuleTargets: number;
}

export const TIDE_DRAFT_KINDS = ['rule_card', 'field_tuning'] as const;
export type TideDraftKind = (typeof TIDE_DRAFT_KINDS)[number];

/**
 * Cleared tide numbers (1..19) that reward a full rule-rewriting UpgradeCardDef 3-choice draft.
 * Includes Tide 1 (immediate build branching), every Tidebringer milestone (5, 10, 15),
 * and rhythmic intervals (3, 7, 9, 12, 14, 18) for 10 total rule cards per 20-tide run.
 * All remaining 9 cleared tides (2, 4, 6, 8, 11, 13, 16, 17, 19) offer a 3-choice FieldTuningDef draft.
 */
export const RULE_CARD_DRAFT_TIDES: readonly number[] = [1, 3, 5, 7, 9, 10, 12, 14, 15, 18];

export type FieldTuningEffect =
  | {
      readonly kind: 'barrel_damage';
      /** Additive base-damage ratio bonus (e.g. 0.04 = +4%). */
      readonly damageBonusRatio: number;
    }
  | {
      readonly kind: 'fire_cadence';
      /** Additive fire-rate ratio bonus (e.g. 0.045 = +4.5%). */
      readonly fireRateBonusRatio: number;
      /** Optional heat-per-shot multiplier (e.g. 0.97 = -3% heat/shot) so cadence tunings stay valuable on heat-limited turrets. */
      readonly heatPerShotMultiplier?: number;
    }
  | {
      readonly kind: 'cooling_capacity';
      /** Additive passive cooling ratio bonus (e.g. 0.03 = +3%). */
      readonly coolRateBonusRatio: number;
      /** Flat heat ceiling bonus added to HEAT_MAX (e.g. 2 -> 102). */
      readonly heatCapacityBonus: number;
    }
  | {
      readonly kind: 'hull_repair';
      /** Immediate emergency hull repair applied on pick (unaffected by tideRepairMultiplier). */
      readonly instantRepair: number;
    }
  | {
      readonly kind: 'hull_plating';
      /** Flat bonus added to base max hull HP (scaled by maxHpMultiplier); heals up to instantRepair (clamped to the realized max-HP gain). */
      readonly maxHpBonus: number;
      readonly instantRepair: number;
    }
  | {
      readonly kind: 'armor_penetration';
      /** Additive armor-shred bonus (clamped to 1.0). */
      readonly armorShredBonus: number;
    };

export interface FieldTuningDef {
  readonly id: string;
  /** Original Chinese field-maintenance upgrade name. */
  readonly name: string;
  /** Concise single-line player-facing description of the concrete stat/hull gain. */
  readonly summary: string;
  /** Earliest next tide number on which this tuning may be offered (defaults to 1). */
  readonly minTide?: number;
  /** Optional per-run stack cap so minor maintenance picks never overpower rule-changing cards (undefined = unlimited). */
  readonly maxStacks?: number;
  readonly effect: FieldTuningEffect;
}

export interface FieldTuningOfferOptions {
  readonly tunings: readonly FieldTuningDef[];
  readonly offerCount: number;
  readonly rng: DraftRng;
  /** Upcoming tide number (e.g. clearedTide + 1) used to filter minTide-gated tunings. */
  readonly tideNumber?: number;
  /** Current turret hull HP; when >= maxHp, pure hull_repair tunings are filtered out to prevent dead slots. */
  readonly currentHp?: number;
  /** Current effective max turret hull HP. */
  readonly maxHp?: number;
  /** Current effective base armor shred (0..1); when >= 1, armor_penetration tunings are filtered out. */
  readonly currentArmorShred?: number;
  /** Optional per-tuning stack counts already taken this run; tunings at or above maxStacks are filtered out. */
  readonly ownedTuningCounts?: Readonly<Record<string, number>> | ReadonlyMap<string, number>;
}

export const TIDEBRINGER_IDS = [
  'tidebringer-ironspine',
  'tidebringer-veilcaster',
  'tidebringer-breachfang',
  'tidebringer-ashencrown',
] as const;
export type TidebringerId = (typeof TIDEBRINGER_IDS)[number];

export const TIDEBRINGER_DEATH_TIERS = ['standard', 'climax'] as const;
export type TidebringerDeathTier = (typeof TIDEBRINGER_DEATH_TIERS)[number];

export type TidebringerPhaseIndex = 1 | 2 | 3;

export interface TidebringerShieldTetherDef {
  /** Incoming damage reduction (0..0.75] on the Tidebringer while at least one tethered escort is alive. */
  readonly bossDamageReduction: number;
  /** Maximum concurrent tethered escort links tracked in this phase (integer >= 1). */
  readonly maxLinks: number;
}

export interface TidebringerChargeInterruptDef {
  /** Fraction of effective maxHp in (0, 0.35] required to interrupt a telegraphed charge. */
  readonly damageThresholdRatio: number;
  /** Stagger halt duration in seconds upon successful interrupt (> 0). */
  readonly staggerSec: number;
  /** Pushback along the highway in road units upon successful interrupt (>= 0). */
  readonly pushbackRoadUnits: number;
  /** Optional instant turret cooling awarded on a successful interrupt while not overheated (0, 40]. */
  readonly counterplayTurretHeatCool?: number;
  /** Optional fraction of Boss maxShield shattered on a successful lunge_surge interrupt (0, 0.5]. */
  readonly backfireShieldRatio?: number;
}

export type TidebringerRuleOverride =
  | {
      readonly kind: 'thermal_suppression';
      /** Original Chinese decree title displayed while active. */
      readonly label: string;
      /** Concise player-facing summary of the temporary rule change. */
      readonly summary: string;
      /** Multiplier on turret passive cooling rate in (0, 1) (e.g. 0.72 = -28% cooling). */
      readonly coolRateMultiplier: number;
    }
  | {
      readonly kind: 'swarm_tempo_surge';
      /** Original Chinese decree title displayed while active. */
      readonly label: string;
      /** Concise player-facing summary of the temporary rule change. */
      readonly summary: string;
      /** Global non-Tidebringer Ashling movement speed multiplier in (1, 2.5]. */
      readonly enemySpeedMultiplier: number;
      /** Non-stacking damage reduction in [0, 0.5] granted to non-Tidebringer Ashlings. */
      readonly escortDamageReduction: number;
    }
  | {
      readonly kind: 'redline_brinkmanship';
      /** Original Chinese decree title displayed while active. */
      readonly label: string;
      /** Concise player-facing summary of the temporary rule change. */
      readonly summary: string;
      /** Multiplier on turret heat generated per shot in (1, 2.5]. */
      readonly heatPerShotMultiplier: number;
      /** Heat ratio threshold in (0, 1) above which weapon/burn damage gains the hot bonus. */
      readonly heatThresholdRatio: number;
      /** Final damage bonus ratio in (0, 1.5] when turret heat >= heatThresholdRatio. */
      readonly hotDamageBonusRatio: number;
    };

export interface TidebringerPresentation {
  readonly id: TidebringerId;
  readonly tideNumber: number;
  readonly name: string;
  readonly subtitle: string;
  readonly formNames: readonly [string, string, string];
  readonly phaseThresholds: readonly [number, number];
  readonly deathTier: TidebringerDeathTier;
}

export interface TidebringerSummonDef {
  /** Must reference an existing AshlingDef.id in ASHLINGS. */
  readonly ashlingId: string;
  /** Escorts spawned immediately upon entering this phase (0 = none). */
  readonly onEnterCount: number;
  /** Escorts spawned on each periodic call during this phase (0 = none). */
  readonly periodicCount: number;
  /** Seconds between periodic summons (0 when periodicCount === 0). */
  readonly intervalSec: number;
  /** Hard cap on total escorts summoned during this phase (anti-stall / perf budget). */
  readonly maxTotalSummons: number;
  /** Symmetric lateral flank offset from Tidebringer center (road units, <= LANE_HALF_WIDTH). */
  readonly flankOffset: number;
}

/**
 * Typed oppression mechanics data contract shared by src/sim and tools/balance/sim.ts.
 */
export type TidebringerPressureDef =
  | {
      readonly kind: 'escort_bulwark';
      /** Aura radius in road units around the Tidebringer. */
      readonly auraRadius: number;
      /** Flat damage reduction (0..0.75) granted to nearby non-Tidebringer Ashlings. */
      readonly escortDamageReduction: number;
    }
  | {
      readonly kind: 'heat_flare';
      /** Seconds between thermal flare pulses. */
      readonly intervalSec: number;
      /** Visible charge-up telegraph window before the heat spike hits the turret. */
      readonly telegraphSec: number;
      /** Direct heat added to the turret gauge (0..HEAT_MAX). */
      readonly turretHeatAdd: number;
    }
  | {
      readonly kind: 'lunge_surge';
      /** Seconds between surge cycles. */
      readonly intervalSec: number;
      /** Brief brace telegraph (speed = 0) warning the player before lunging. */
      readonly telegraphSec: number;
      /** Active high-speed charge duration (sec). */
      readonly durationSec: number;
      /** Forward speed multiplier applied during active surge (> 1). */
      readonly speedMultiplier: number;
      /** Knockback resistance override during active surge (0..1). */
      readonly surgeKnockbackResist: number;
      /** Optional direct turret heat blast emitted if the lunge launches uninterrupted (0, 40]. */
      readonly launchTurretHeatAdd?: number;
    }
  | {
      readonly kind: 'ranged_barrage';
      /** Maximum road distance from defense wall at which the barrage fires (must satisfy 2D anti-soft-lock: ceil(hypot(range, LANE_HALF_WIDTH)) <= min turret range, and >= phase.stopRange when stopRange > 0). */
      readonly range: number;
      /** Seconds between barrages. */
      readonly intervalSec: number;
      /** Visible aim/charge telegraph before bolts launch (sec). */
      readonly telegraphSec: number;
      /** Bolts fired per barrage. */
      readonly projectileCount: number;
      /** Hull damage per bolt hitting the defense line. */
      readonly damagePerHit: number;
    };

export interface TidebringerPhaseDef {
  /** Maps 1:1 to combat formIndex (1 | 2 | 3) and three-stage silhouette progression. */
  readonly phaseIndex: TidebringerPhaseIndex;
  /** Original Chinese phase title displayed on transition banner. */
  readonly name: string;
  /** HP ratio in (0, 1] triggering this phase (strictly descending; phase 1 MUST equal 1). */
  readonly hpThresholdRatio: number;
  /** Brief morph stagger halt upon entering this phase (sec; 0 for phase 1). */
  readonly transitionStaggerSec: number;
  /** Forward movement speed along the highway (live 60Hz src/sim applies directly in world-px/sec without 0.75x scaling, so speed=30 equals 30px/s = 40 road units/sec, unlike regular AshlingDef.speed which multiplies by 0.75). */
  readonly speed: number;
  /** Hold distance from defense wall in road units (0 = march to breach; must stay reachable in 2D). */
  readonly stopRange: number;
  /** Fresh shield granted upon entering this phase as a ratio of effective maxHp (>= 0). */
  readonly shieldGrantRatio: number;
  /** Incoming damage reduction while shield > 0 (0..0.9, bypassed by armorShred). */
  readonly shieldDamageReduction: number;
  /** Hit-flash hardness (0..1) defining carapace/flesh feedback in this phase. */
  readonly armorHardness: number;
  /** Knockback resistance (0..1) in this phase. */
  readonly knockbackResist: number;
  readonly summon?: TidebringerSummonDef;
  readonly pressure?: TidebringerPressureDef;
  readonly shieldTether?: TidebringerShieldTetherDef;
  readonly chargeInterrupt?: TidebringerChargeInterruptDef;
  readonly ruleOverride?: TidebringerRuleOverride;
}

export interface TidebringerDef {
  readonly id: TidebringerId;
  /** Original Chinese Tidebringer name (e.g. 铁脊执潮者). */
  readonly name: string;
  /** Concise epithet describing silhouette and theme. */
  readonly subtitle: string;
  /** Milestone elite tide number (5, 10, 15, or 20) where this Tidebringer enters. */
  readonly tideNumber: number;
  /** Presentation tier for defeat choreography ('standard' default; 'climax' reserved for Tide 20). */
  readonly deathTier?: TidebringerDeathTier;
  /** Seconds after tide start before entering the highway. */
  readonly spawnDelaySec: number;
  /** Unscaled base HP pool shared across all 3 phases (multiplied by tide.hpScale & enemyHpMult). */
  readonly baseHp: number;
  /** Base silhouette radius in road units; src/sim computes colossal world px via Math.max(44, Math.round(bodyRadius * 0.75 * 1.54)). */
  readonly bodyRadius: number;
  /** Defense line breach / melee strike damage. */
  readonly contactDamage: number;
  /** Melee strike cadence if holding at the defense line (sec). */
  readonly attackCooldownSec: number;
  /** Scrap reward granted upon kill. */
  readonly reward: number;
  /** Threat weight for tide budgeting. */
  readonly threatWeight: number;
  /** Strictly 3 combat phases in descending hpThresholdRatio order. */
  readonly phases: readonly [TidebringerPhaseDef, TidebringerPhaseDef, TidebringerPhaseDef];
}
