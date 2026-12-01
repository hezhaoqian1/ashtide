import type {
  BotPolicyName,
  TelemetryAsherSnapshot,
  TelemetryUpgradeChoice,
} from './types.ts';

export interface BotControllerState {
  lastThrottleTick: number;
  pendingTargetTier: number | null;
  lastHeatRatio: number;
  lastShotTick: number;
  lastShotTier: number;
  lastObservedTier: number;
  hadHeatFlarePrevTick: boolean;
  ventBarrierCycleActive: boolean;
  lastVentBarrierTick: number;
  ventBarrierGrantedTide: number;
  lastVentTide: number;
}

export interface BotAimDecision {
  readonly aimX: number;
  readonly aimY: number;
  readonly hasEngageable: boolean;
  /** True when the bot intentionally wants to pause auto-fire (via RMB). */
  readonly holdFire: boolean;
}

export interface BotThrottleInput {
  readonly tick: number;
  readonly tide?: number;
  readonly hitstopMs: number;
  readonly hp: number | null | undefined;
  readonly maxHp: number | null | undefined;
  readonly hasEngageable: boolean;
  readonly ashers: readonly TelemetryAsherSnapshot[];
  readonly turret: {
    readonly heat: number;
    readonly maxHeat: number;
    readonly overheated: boolean;
    readonly throttleTier: number;
    readonly inRedlineZone: boolean;
  } | null;
}

export interface BotThrottleDecision {
  readonly action: 'up' | 'down' | 'none';
  /** True when the bot intentionally wants to pause auto-fire (via RMB) to prevent overheat. */
  readonly holdFire: boolean;
  readonly safeCeiling: number;
}

export interface BotUpgradeContext {
  readonly hp: number | null | undefined;
  readonly maxHp: number | null | undefined;
  readonly tide: number;
  readonly appliedCardIds: readonly string[];
}

export interface BotPolicyRuntime {
  readonly CONSTANTS: {
    readonly TURRET_X: number;
    readonly TURRET_Y: number;
    readonly WORLD_WIDTH: number;
    readonly WORLD_HEIGHT: number;
    readonly ROAD_LEFT: number;
    readonly ROAD_RIGHT: number;
    readonly TOP_ENGAGE_Y: number;
    readonly BOSS_ENGAGE_Y: number;
    readonly MAX_AIM_Y: number;
  };
  readonly KNOWN_RULE_CARD_IDS: readonly string[];
  readonly KNOWN_TUNING_IDS: readonly string[];
  readonly KNOWN_ASHLING_IDS: readonly string[];
  readonly BASE_HEAT_PER_SHOT: Readonly<Record<string, number>>;
  readonly BASE_FIRE_RATE: Readonly<Record<string, number>>;
  readonly TIER_HEAT_MULT: readonly [number, number, number, number];
  readonly TIER_RATE_MULT: readonly [number, number, number, number];
  getPolicyVersion(policy: BotPolicyName): string;
  createControllerState(): BotControllerState;
  isEngageableAsher(a: TelemetryAsherSnapshot | null | undefined): boolean;
  estimateAsherWorldSpeed(
    a: TelemetryAsherSnapshot,
    appliedCardIds?: readonly string[],
    ashencrownForm?: number,
  ): number;
  computeEffectiveHeatPerShot(
    turretId: string,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    ashencrownForm?: number,
    currentHeatRatio?: number,
  ): number;
  computeSafeCeiling(
    turretId: string,
    currentTier: number,
    maxHeat: number,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    hasHeatFlareTelegraph: boolean,
    ashencrownForm?: number,
    flareMarginOverride?: number,
    currentHeatRatio?: number,
  ): number;
  decideAim(
    policy: BotPolicyName,
    turretId: string,
    ashers: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
  ): BotAimDecision;
  decideThrottleAction(
    policy: BotPolicyName,
    turretId: string,
    snapshot: BotThrottleInput,
    controller: BotControllerState,
    appliedCardIds: readonly string[],
  ): BotThrottleDecision;
  selectUpgradeChoiceIndex(
    policy: BotPolicyName,
    turretId: string,
    choices: readonly TelemetryUpgradeChoice[],
    context: BotUpgradeContext,
  ): number;
}

/**
 * Pure, self-contained bot policy runtime factory with ZERO external runtime imports
 * or outer-scope variable captures. Because its function body has no free variables,
 * `(${createBotPolicyRuntime.toString()})()` can be injected directly into
 * `browser-harness.ts` so headless Chrome and unit tests execute identical logic.
 */
export function createBotPolicyRuntime(): BotPolicyRuntime {
  const TURRET_X = 270;
  const TURRET_Y = 860;
  const WORLD_WIDTH = 540;
  const WORLD_HEIGHT = 960;
  const ROAD_LEFT = 50;
  const ROAD_RIGHT = 490;
  const TOP_ENGAGE_Y = 74;
  const BOSS_ENGAGE_Y = 148;
  const MAX_AIM_Y = 844;

  const BASE_HEAT_PER_SHOT: Readonly<Record<string, number>> = {
    ashrain: 3.36,
    ashlance: 12.0,
    tidereel: 14.2,
    mawbore: 16.2,
    ridgebreaker: 18.0,
    cinderlob: 22.5,
  };

  const BASE_FIRE_RATE: Readonly<Record<string, number>> = {
    ashrain: 8.9,
    ashlance: 2.55,
    tidereel: 1.68,
    mawbore: 1.6,
    ridgebreaker: 1.62,
    cinderlob: 1.16,
  };

  const TIER_HEAT_MULT: readonly [number, number, number, number] = [0.45, 1.0, 1.2, 1.9];
  const TIER_RATE_MULT: readonly [number, number, number, number] = [0.65, 1.0, 1.28, 1.55];

  const KNOWN_RULE_CARD_IDS: readonly string[] = [
    'ballistics-trifurcate-prism',
    'chassis-kill-vent',
    'survival-redline-adrenaline',
    'chassis-overheat-blast',
    'ballistics-ricochet-edge',
    'tide-blood-surge',
    'chassis-cold-bore-chamber',
    'chassis-charge-capacitor',
    'chassis-alternating-barrels',
    'ballistics-shrapnel-deathburst',
    'ballistics-gravity-tether',
    'ballistics-sniper-horizon',
    'survival-ablative-plates',
    'survival-recoil-bulwark',
    'survival-reactive-counterbarrage',
    'survival-emergency-purge-shield',
    'tide-armor-salvage-bounty',
    'tide-narrow-choke',
    'tide-split-harvest',
    'tide-glass-bounty',
    // Batch 1 expansion cards (3d91855)
    'chassis-gearshift-surge',
    'chassis-redline-governor',
    'ballistics-skewer-rupture',
    'ballistics-guardrail-bankshot',
    'ballistics-overkill-concussion',
    'ballistics-ember-detonator',
    'ballistics-arc-conductor',
    'survival-aegis-discharge',
    'chassis-shoulder-autocannon',
    'ballistics-arc-pylon-beacon',
  ];

  const KNOWN_TUNING_IDS: readonly string[] = [
    'tuning-barrel-rifling',
    'tuning-feed-servo',
    'tuning-cooling-fins',
    'tuning-hull-patch',
    'tuning-bulkhead-brace',
    'tuning-slag-coating',
  ];

  const KNOWN_ASHLING_IDS: readonly string[] = [
    'ash-dragger',
    'cinder-dart',
    'slag-carapace',
    'fissure-husk',
    'ember-spitter',
    'ash-mite',
    'slag-aegis',
    'scorch-hexer',
    'ash-warder',
    'flare-skitter',
    'cinder-brood',
    'kiln-ram',
  ];

  function clamp(value: number, min: number, max: number): number {
    if (value < min) {
      return min;
    }
    if (value > max) {
      return max;
    }
    return value;
  }

  function clampTier(tier: number): number {
    if (!Number.isFinite(tier)) {
      return 1;
    }
    const t = Math.trunc(tier);
    if (t <= 0) return 0;
    if (t >= 3) return 3;
    return t;
  }

  function getPolicyVersion(policy: BotPolicyName): string {
    return policy === 'dumb' ? 'dumb-v1' : 'tactical-v2';
  }

  function createControllerState(): BotControllerState {
    return {
      lastThrottleTick: -1000,
      pendingTargetTier: null,
      lastHeatRatio: -1,
      lastShotTick: -1000,
      lastShotTier: -1,
      lastObservedTier: 1,
      hadHeatFlarePrevTick: false,
      ventBarrierCycleActive: false,
      lastVentBarrierTick: -1000,
      ventBarrierGrantedTide: -1,
      lastVentTide: -1,
    };
  }

  function isEngageableAsher(a: TelemetryAsherSnapshot | null | undefined): boolean {
    if (a == null || !(a.hp > 0)) {
      return false;
    }
    if (a.invulnerable === true) {
      return false;
    }
    if (a.isBoss && a.simY < BOSS_ENGAGE_Y) {
      return false;
    }
    const radius = typeof a.radius === 'number' && Number.isFinite(a.radius) ? a.radius : 0;
    return a.simY + radius > TOP_ENGAGE_Y;
  }

  function isKilnRamEnraged(a: TelemetryAsherSnapshot): boolean {
    return a.kind === 'kiln-ram' && a.maxHp > 0 && a.hp / a.maxHp <= 0.5 + 1e-9;
  }

  function isExposedSlagAegis(a: TelemetryAsherSnapshot): boolean {
    return a.kind === 'slag-aegis' && !(a.shield > 0);
  }

  function blocksLinePierce(a: TelemetryAsherSnapshot): boolean {
    return a.kind === 'slag-aegis' && a.shield > 0;
  }

  function detectActiveAshencrownForm(ashers: readonly TelemetryAsherSnapshot[]): number {
    if (!Array.isArray(ashers)) {
      return 0;
    }
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i];
      if (
        a &&
        a.isBoss &&
        a.hp > 0 &&
        (a.simY >= BOSS_ENGAGE_Y || (Number.isFinite(a.formIndex) && a.formIndex >= 2)) &&
        (a.kind === 'tidebringer-ashencrown' ||
          (typeof a.name === 'string' && a.name.indexOf('终烬') >= 0))
      ) {
        return Number.isFinite(a.formIndex) && a.formIndex >= 1 ? Math.trunc(a.formIndex) : 1;
      }
    }
    return 0;
  }

  function estimateAsherWorldSpeed(
    a: TelemetryAsherSnapshot,
    appliedCardIds?: readonly string[],
    ashencrownForm = 0,
  ): number {
    let speed: number;
    if (a.isBoss) {
      speed = 28;
    } else {
      switch (a.kind) {
        case 'cinder-dart':
          speed = 93; // 124 * 0.75
          break;
        case 'ash-mite':
          speed = 69; // 92 * 0.75
          break;
        case 'ash-dragger':
          speed = 34.5; // 46 * 0.75
          break;
        case 'fissure-husk':
          speed = 37.5; // 50 * 0.75
          break;
        case 'slag-carapace':
          speed = 24; // 32 * 0.75
          break;
        case 'ember-spitter':
          speed = a.simY >= 325 ? 0 : 127.5; // 170 * 0.75, stopY = 820 - 660 * 0.75 = 325
          break;
        case 'slag-aegis':
          speed = 33; // 44 * 0.75
          break;
        case 'scorch-hexer':
          speed = a.simY >= 415 ? 0 : 43.5; // 58 * 0.75, stopY = 820 - 540 * 0.75 = 415
          break;
        case 'ash-warder':
          speed = 28.5; // 38 * 0.75
          break;
        case 'flare-skitter':
          speed = 84; // 112 * 0.75
          break;
        case 'cinder-brood':
          speed = 27; // 36 * 0.75
          break;
        case 'kiln-ram':
          speed = isKilnRamEnraged(a) ? 42.9 : 19.5; // 26 * 0.75 (2.2x enraged = 57.2 * 0.75 = 42.9)
          break;
        default:
          speed = 34.5;
          break;
      }
      if (Array.isArray(appliedCardIds)) {
        if (hasCard(appliedCardIds, 'tide-blood-surge')) {
          speed *= 1.02;
        }
        if (hasCard(appliedCardIds, 'tide-glass-bounty')) {
          speed *= 1.06;
        }
      }
      if (ashencrownForm === 2) {
        speed *= 1.15;
      }
    }
    if (
      Array.isArray(appliedCardIds) &&
      (hasCard(appliedCardIds, 'ballistics-gravity-tether') ||
        hasCard(appliedCardIds, 'ballistics-snare-anchor'))
    ) {
      speed *= 0.7;
    }
    return speed;
  }

  function countCard(appliedCardIds: readonly string[], cardId: string): number {
    let count = 0;
    for (let i = 0; i < appliedCardIds.length; i += 1) {
      if (appliedCardIds[i] === cardId) {
        count += 1;
      }
    }
    return count;
  }

  function hasCard(appliedCardIds: readonly string[], cardId: string): boolean {
    return countCard(appliedCardIds, cardId) > 0;
  }

  function computeEffectiveFireRate(
    turretId: string,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
  ): number {
    let fireRate = BASE_FIRE_RATE[turretId] ?? 2.0;
    if (hasCard(appliedCardIds, 'chassis-charge-capacitor')) {
      fireRate *= 0.6;
    }
    // [R30-2] #55 shoulder-autocannon applies 0.90x main turret fire rate (1e36192)
    if (hasCard(appliedCardIds, 'chassis-shoulder-autocannon')) {
      fireRate *= 0.9;
    }
    const feedServoStacks = countCard(appliedCardIds, 'tuning-feed-servo');
    if (feedServoStacks > 0) {
      fireRate *= 1 + 0.011 * feedServoStacks;
    }
    if (hasCard(appliedCardIds, 'survival-redline-adrenaline')) {
      const missingHpRatio =
        typeof hp === 'number' &&
        typeof maxHp === 'number' &&
        Number.isFinite(hp) &&
        Number.isFinite(maxHp) &&
        maxHp > 0
          ? clamp(1 - hp / maxHp, 0, 1)
          : 0;
      fireRate *= 1 + 1.6 * missingHpRatio;
    }
    return fireRate;
  }

  function computeEffectiveHeatPerShot(
    turretId: string,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    ashencrownForm = 0,
    currentHeatRatio = -1,
  ): number {
    let heatPerShot = BASE_HEAT_PER_SHOT[turretId] ?? 12.0;
    if (hasCard(appliedCardIds, 'chassis-charge-capacitor')) {
      heatPerShot *= 1.66;
    }
    if (hasCard(appliedCardIds, 'chassis-overheat-blast')) {
      heatPerShot *= 1.08;
    }
    // [R30-2] #55 shoulder-autocannon applies 1.15x main turret heat per shot (1e36192)
    if (hasCard(appliedCardIds, 'chassis-shoulder-autocannon')) {
      heatPerShot *= 1.15;
    }
    const feedServoStacks = countCard(appliedCardIds, 'tuning-feed-servo');
    if (feedServoStacks > 0) {
      heatPerShot *= Math.pow(0.995, feedServoStacks);
    }
    if (hasCard(appliedCardIds, 'survival-redline-adrenaline')) {
      const missingHpRatio =
        typeof hp === 'number' &&
        typeof maxHp === 'number' &&
        Number.isFinite(hp) &&
        Number.isFinite(maxHp) &&
        maxHp > 0
          ? clamp(1 - hp / maxHp, 0, 1)
          : 0;
      heatPerShot *= 1 + 0.58 * missingHpRatio;
    }
    // [R28-D1.2 / R29-D1-2] Ashencrown Phase 3 (redline_brinkmanship) multiplies shot & surcharge heat by 1.18x
    if (ashencrownForm === 3) {
      heatPerShot *= 1.18;
    }
    // [R30-2] #21 gearshift-surge imposes 1.30x heat when remaining in one tier > 2.2s (132 ticks)
    if (hasCard(appliedCardIds, 'chassis-gearshift-surge')) {
      heatPerShot *= 1.3;
    }
    // [R30-2] #22 redline-governor grants 0.76x shot heat (1e36192) ONLY when heatRatioBeforeShot >= 0.70
    // (leave un-discounted when currentHeatRatio < 0.70 or for upshift surcharges passed as -1)
    if (
      hasCard(appliedCardIds, 'chassis-redline-governor') &&
      currentHeatRatio >= 0.7 &&
      currentHeatRatio < 0.9
    ) {
      heatPerShot *= 0.76;
    }
    return heatPerShot;
  }

  function computeNextShotHeatRatio(
    turretId: string,
    tier: number,
    maxHeat: number,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    ashencrownForm = 0,
    currentHeatRatio = -1,
  ): number {
    const safeMaxHeat = Number.isFinite(maxHeat) && maxHeat > 0 ? maxHeat : 100;
    const effHeat = computeEffectiveHeatPerShot(
      turretId,
      appliedCardIds,
      hp,
      maxHp,
      ashencrownForm,
      currentHeatRatio,
    );
    const mult = TIER_HEAT_MULT[clampTier(tier)] ?? 1.0;
    return (effHeat * mult) / safeMaxHeat;
  }

  function computeSafeCeiling(
    turretId: string,
    currentTier: number,
    maxHeat: number,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    hasHeatFlareTelegraph: boolean,
    ashencrownForm = 0,
    flareMarginOverride?: number,
    currentHeatRatio = -1,
  ): number {
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const overheatLimit = hasRedlineGov ? 0.9 : 1.0;
    const maxCeiling = hasRedlineGov ? 0.87 : 0.89;
    const nextShot = computeNextShotHeatRatio(
      turretId,
      currentTier,
      maxHeat,
      appliedCardIds,
      hp,
      maxHp,
      ashencrownForm,
      currentHeatRatio,
    );
    const flareMargin =
      typeof flareMarginOverride === 'number' && Number.isFinite(flareMarginOverride)
        ? flareMarginOverride
        : hasHeatFlareTelegraph
          ? ashencrownForm === 1
            ? 0.1
            : 0.18
          : 0;
    const baseCeiling = Math.min(maxCeiling, overheatLimit - 0.015 - nextShot);
    return clamp(baseCeiling - flareMargin, 0.25, maxCeiling);
  }

  function findVeilcasterTetherAnchors(
    engageable: readonly TelemetryAsherSnapshot[],
  ): readonly TelemetryAsherSnapshot[] {
    let veilcaster: TelemetryAsherSnapshot | null = null;
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (
        a.isBoss &&
        (a.shieldTetherActive === true ||
          a.kind === 'tidebringer-veilcaster' ||
          (typeof a.name === 'string' && a.name.indexOf('灰幕') >= 0))
      ) {
        veilcaster = a;
        break;
      }
    }
    if (veilcaster === null || veilcaster.shieldTetherActive === false) {
      return [];
    }
    // Asher.formIndex is 1-based (1 | 2 | 3); only Phase 1 (formIndex === 1) or an explicit
    // shieldTetherActive === true signal has an active shield tether (Phase 2/3 summons also
    // carry summonerBossId === boss.id in tidebringer.ts without a shield tether).
    const tetherActive =
      veilcaster.shieldTetherActive === true || veilcaster.formIndex === 1;
    if (!tetherActive) {
      return [];
    }
    const explicitAnchors: TelemetryAsherSnapshot[] = [];
    const flankHusks: TelemetryAsherSnapshot[] = [];
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (a.isBoss) continue;
      if (
        a.summonerBossId !== undefined &&
        a.summonerBossId !== null &&
        a.summonerBossId === veilcaster.id
      ) {
        explicitAnchors.push(a);
      } else if (
        a.kind === 'fissure-husk' &&
        Math.abs(a.simY - veilcaster.simY) <= 110 &&
        Math.abs(a.simX - veilcaster.simX) <= 170
      ) {
        // [R25-1.1] Spatial guard: only treat fissure-husks flanking Veilcaster as fallback tether
        // anchors when upstream telemetry omits summonerBossId, preventing distant top-of-road
        // regular husks from stealing fire off Veilcaster.
        flankHusks.push(a);
      }
    }
    if (explicitAnchors.length > 0) {
      return explicitAnchors;
    }
    return flankHusks;
  }

  function clampPointAlongRay(
    dx: number,
    dy: number,
    desiredDist: number,
    minY: number,
    maxY: number,
  ): { readonly x: number; readonly y: number } {
    let maxT = desiredDist;
    if (dx < -1e-6) {
      maxT = Math.min(maxT, (ROAD_LEFT - TURRET_X) / dx);
    } else if (dx > 1e-6) {
      maxT = Math.min(maxT, (ROAD_RIGHT - TURRET_X) / dx);
    }
    if (dy < -1e-6) {
      maxT = Math.min(maxT, (minY - TURRET_Y) / dy);
    } else if (dy > 1e-6) {
      maxT = Math.min(maxT, (maxY - TURRET_Y) / dy);
    }
    const t = Math.max(24, maxT);
    return {
      x: clamp(TURRET_X + dx * t, ROAD_LEFT, ROAD_RIGHT),
      y: clamp(TURRET_Y + dy * t, minY, maxY),
    };
  }

  function pickNearestTarget(pool: readonly TelemetryAsherSnapshot[]): TelemetryAsherSnapshot {
    let best = pool[0]!;
    let bestDistSq = (best.simX - TURRET_X) ** 2 + (best.simY - TURRET_Y) ** 2;
    for (let i = 1; i < pool.length; i += 1) {
      const cand = pool[i]!;
      const distSq = (cand.simX - TURRET_X) ** 2 + (cand.simY - TURRET_Y) ** 2;
      if (
        distSq < bestDistSq - 1e-9 ||
        (Math.abs(distSq - bestDistSq) <= 1e-9 &&
          (cand.simY > best.simY || (cand.simY === best.simY && cand.id < best.id)))
      ) {
        best = cand;
        bestDistSq = distSq;
      }
    }
    return best;
  }

  function clampAimResult(
    x: number,
    y: number,
    hasEngageable: boolean,
    holdFire: boolean,
  ): BotAimDecision {
    return {
      aimX: clamp(Number.isFinite(x) ? x : TURRET_X, ROAD_LEFT, ROAD_RIGHT),
      aimY: clamp(Number.isFinite(y) ? y : 360, TOP_ENGAGE_Y, MAX_AIM_Y),
      hasEngageable,
      holdFire,
    };
  }

  function decideMawboreAim(engageable: readonly TelemetryAsherSnapshot[]): BotAimDecision {
    const inRange: TelemetryAsherSnapshot[] = [];
    let closest = engageable[0]!;
    let closestDist = Math.hypot(closest.simX - TURRET_X, closest.simY - TURRET_Y);
    let maxSimY = closest.simY;

    let hasPriorityRangedOrBoss = false;
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      const d = Math.hypot(a.simX - TURRET_X, a.simY - TURRET_Y);
      if (d <= 740) {
        inRange.push(a);
        if (
          a.kind === 'ember-spitter' ||
          a.kind === 'scorch-hexer' ||
          a.kind === 'ash-warder' ||
          a.kind === 'flare-skitter' ||
          a.isBoss
        ) {
          hasPriorityRangedOrBoss = true;
        }
      }
      if (d < closestDist - 1e-9 || (Math.abs(d - closestDist) <= 1e-9 && a.id < closest.id)) {
        closest = a;
        closestDist = d;
      }
      if (a.simY > maxSimY) {
        maxSimY = a.simY;
      }
    }

    if (inRange.length === 0) {
      return clampAimResult(closest.simX, closest.simY, true, true);
    }

    if (
      closestDist > 460 &&
      !hasPriorityRangedOrBoss &&
      closest.kind !== 'ember-spitter' &&
      !closest.isBoss &&
      maxSimY < 420
    ) {
      return clampAimResult(closest.simX, closest.simY, true, true);
    }

    let best = inRange[0]!;
    let bestScore = Number.NEGATIVE_INFINITY;
    const spreadConeRad = (14 * Math.PI) / 180;

    for (let i = 0; i < inRange.length; i += 1) {
      const a = inRange[i]!;
      const dist = Math.hypot(a.simX - TURRET_X, a.simY - TURRET_Y);
      const baseAngle = Math.atan2(a.simY - TURRET_Y, a.simX - TURRET_X);
      let score = (860 - dist) * 0.4;
      if (a.simY >= 640) {
        score += 1000 + (a.simY - 640) * 3;
      }
      if (dist <= 300) {
        score += 320 + (300 - dist) * 0.8;
      }
      if (a.kind === 'ember-spitter' || a.isBoss) {
        score += 120;
      } else if (a.kind === 'scorch-hexer') {
        score += 160;
      } else if (a.kind === 'flare-skitter') {
        score += 180;
      } else if (a.kind === 'ash-warder') {
        score += 150;
      } else if (a.kind === 'cinder-brood') {
        score += 90;
      } else if (isExposedSlagAegis(a)) {
        score += 140;
      } else if (isKilnRamEnraged(a)) {
        score += 160;
      }
      for (let j = 0; j < inRange.length; j += 1) {
        if (i === j) continue;
        const other = inRange[j]!;
        const otherDist = Math.hypot(other.simX - TURRET_X, other.simY - TURRET_Y);
        if (otherDist > 420) continue;
        const rawAngleDiff = Math.abs(
          Math.atan2(other.simY - TURRET_Y, other.simX - TURRET_X) - baseAngle,
        );
        const angleDiff = rawAngleDiff > Math.PI ? Math.PI * 2 - rawAngleDiff : rawAngleDiff;
        if (angleDiff <= spreadConeRad) {
          score += otherDist <= 300 ? 75 : 35;
        }
      }
      if (
        score > bestScore + 1e-9 ||
        (Math.abs(score - bestScore) <= 1e-9 &&
          (a.simY > best.simY || (a.simY === best.simY && a.id < best.id)))
      ) {
        best = a;
        bestScore = score;
      }
    }

    return clampAimResult(best.simX, best.simY, true, false);
  }

  function decideCinderlobAim(
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    ashencrownForm = 0,
  ): BotAimDecision {
    const BLAST_RADIUS = 70;
    const FUSE_SEC = 0.5;
    const activeAshencrownForm =
      ashencrownForm > 0 ? ashencrownForm : detectActiveAshencrownForm(engageable);
    const predX: number[] = [];
    const predY: number[] = [];
    const weights: number[] = [];

    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      const px = clamp(a.simX, ROAD_LEFT, ROAD_RIGHT);
      const py = clamp(
        a.simY + estimateAsherWorldSpeed(a, appliedCardIds, activeAshencrownForm) * FUSE_SEC,
        TOP_ENGAGE_Y,
        815,
      );
      predX.push(px);
      predY.push(py);

      let w = 1.0;
      if (a.simY >= 620 || py >= 660) {
        w += 2.5 + Math.max(0, py - 620) / 100;
      }
      if (a.kind === 'ember-spitter') {
        w += 1.2;
      } else if (a.kind === 'scorch-hexer') {
        w += 1.5;
      } else if (a.kind === 'ash-warder') {
        w += 1.4;
      } else if (a.kind === 'flare-skitter') {
        w += 1.3;
      } else if (a.kind === 'cinder-brood') {
        w += 1.1;
      } else if (a.kind === 'fissure-husk') {
        w += 1.0;
      } else if (a.kind === 'kiln-ram') {
        w += isKilnRamEnraged(a) ? 1.5 : 0.7;
      } else if (a.kind === 'slag-aegis') {
        w += isExposedSlagAegis(a) ? 1.1 : 0.6;
      } else if (a.kind === 'cinder-dart') {
        w += 0.35;
      }
      if (a.isBoss) {
        w += 1.5;
      }
      weights.push(w);
    }

    const candX: number[] = [];
    const candY: number[] = [];
    for (let i = 0; i < engageable.length; i += 1) {
      candX.push(predX[i]!);
      candY.push(predY[i]!);
    }
    // [C1-6] Keep pairwise midpoint cluster search active even in T4-T20 crowds (>24 ashers)
    // by selecting the top-16 highest-priority/closest candidates for O(16^2) midpoint checks.
    const pairIndices: number[] = [];
    if (engageable.length <= 20) {
      for (let i = 0; i < engageable.length; i += 1) {
        pairIndices.push(i);
      }
    } else {
      const ranked = engageable.map((_, idx) => idx);
      ranked.sort((ia, ib) => {
        const scoreDiff = weights[ib]! + predY[ib]! * 0.002 - (weights[ia]! + predY[ia]! * 0.002);
        if (Math.abs(scoreDiff) > 1e-9) return scoreDiff;
        return predY[ib]! - predY[ia]!;
      });
      const limit = Math.min(16, ranked.length);
      for (let k = 0; k < limit; k += 1) {
        pairIndices.push(ranked[k]!);
      }
    }
    for (let a = 0; a < pairIndices.length; a += 1) {
      const i = pairIndices[a]!;
      for (let b = a + 1; b < pairIndices.length; b += 1) {
        const j = pairIndices[b]!;
        const dx = predX[i]! - predX[j]!;
        const dy = predY[i]! - predY[j]!;
        if (dx * dx + dy * dy <= (BLAST_RADIUS * 2) ** 2) {
          candX.push((predX[i]! + predX[j]!) * 0.5);
          candY.push((predY[i]! + predY[j]!) * 0.5);
        }
      }
    }

    let bestX = candX[0]!;
    let bestY = candY[0]!;
    let bestScore = Number.NEGATIVE_INFINITY;
    const blastSq = BLAST_RADIUS * BLAST_RADIUS;

    for (let c = 0; c < candX.length; c += 1) {
      const cx = candX[c]!;
      const cy = candY[c]!;
      let score = 0;
      for (let i = 0; i < engageable.length; i += 1) {
        const dx = predX[i]! - cx;
        const dy = predY[i]! - cy;
        if (dx * dx + dy * dy <= blastSq + 1e-9) {
          score += weights[i]!;
        }
      }
      if (
        score > bestScore + 1e-9 ||
        (Math.abs(score - bestScore) <= 1e-9 && cy > bestY + 1e-9)
      ) {
        bestScore = score;
        bestX = cx;
        bestY = cy;
      }
    }

    return clampAimResult(bestX, bestY, true, false);
  }

  function decideTidereelAim(engageable: readonly TelemetryAsherSnapshot[]): BotAimDecision {
    const CORRIDOR_HALF_WIDTH = 28;
    const MAX_APEX_DIST = 880;
    let bestScore = Number.NEGATIVE_INFINITY;
    let bestDx = 0;
    let bestDy = -1;
    let bestMaxAlong = 300;
    let bestAnchor = engageable[0]!;

    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      const rx = a.simX - TURRET_X;
      const ry = a.simY - TURRET_Y;
      const len = Math.hypot(rx, ry);
      if (len <= 1e-6) {
        continue;
      }
      const dx = rx / len;
      const dy = ry / len;

      const aligned: Array<{ readonly asher: TelemetryAsherSnapshot; readonly along: number }> = [];
      for (let j = 0; j < engageable.length; j += 1) {
        const b = engageable[j]!;
        const vx = b.simX - TURRET_X;
        const vy = b.simY - TURRET_Y;
        const along = vx * dx + vy * dy;
        if (along <= 0 || along > MAX_APEX_DIST) {
          continue;
        }
        const perp = Math.abs(vx * dy - vy * dx);
        if (perp <= CORRIDOR_HALF_WIDTH) {
          aligned.push({ asher: b, along });
        }
      }
      aligned.sort((x, y) => x.along - y.along);

      let score = 0;
      let maxAlong = 0;
      const maxHits = Math.min(4, aligned.length);
      for (let k = 0; k < maxHits; k += 1) {
        const item = aligned[k]!;
        const b = item.asher;
        let w = 1.0;
        if (b.simY >= 640) {
          w += 4.0 + (b.simY - 640) / 50;
        }
        if (b.kind === 'ember-spitter') {
          w += 1.4;
        } else if (b.kind === 'scorch-hexer') {
          w += 1.8;
        } else if (b.kind === 'flare-skitter') {
          w += 1.6;
        } else if (b.kind === 'ash-warder') {
          w += 1.5;
        } else if (b.kind === 'cinder-brood') {
          w += 1.0;
        } else if (b.kind === 'slag-aegis') {
          w += isExposedSlagAegis(b) ? 1.2 : 0.9;
        } else if (b.kind === 'kiln-ram') {
          w += isKilnRamEnraged(b) ? 1.6 : 0.8;
        }
        if (b.isBoss) {
          w += 1.8;
        }
        if (b.kind === 'slag-carapace' || b.kind === 'fissure-husk') {
          w += 0.6;
        }
        score += w;
        if (item.along > maxAlong) {
          maxAlong = item.along;
        }
        // [R29-D1-3] Shielded slag-aegis (shieldBlocksPierce) intercepts returning_blade outbound pierce
        if (blocksLinePierce(b)) {
          break;
        }
      }
      if (maxAlong <= 0) {
        maxAlong = len;
      }

      if (
        score > bestScore + 1e-9 ||
        (Math.abs(score - bestScore) <= 1e-9 &&
          (a.simY > bestAnchor.simY || (a.simY === bestAnchor.simY && a.id < bestAnchor.id)))
      ) {
        bestScore = score;
        bestDx = dx;
        bestDy = dy;
        bestMaxAlong = maxAlong;
        bestAnchor = a;
      }
    }

    const apexDist = Math.min(MAX_APEX_DIST, bestMaxAlong + 32);
    const clamped = clampPointAlongRay(bestDx, bestDy, apexDist, TOP_ENGAGE_Y + 16, MAX_AIM_Y);
    return {
      aimX: clamped.x,
      aimY: clamped.y,
      hasEngageable: true,
      holdFire: false,
    };
  }

  function decidePiercingRayAim(
    turretId: string,
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
  ): BotAimDecision {
    const isLance = turretId === 'ashlance';
    const hasTrifurcate = hasCard(appliedCardIds, 'ballistics-trifurcate-prism');
    // [R30-4] Match live src/data/turrets.ts pierce (ridgebreaker=6, ashlance=6 total hits) and trifurcate (-1 pierce -> 5, 3-ray 23-deg fan)
    const maxHitsPerRay = Math.max(1, 6 - (hasTrifurcate ? 1 : 0));
    const fanHalfAngleRad = (11.5 * Math.PI) / 180;
    const fanCos = Math.cos(fanHalfAngleRad);
    const fanSin = Math.sin(fanHalfAngleRad);

    const scoreRay = (dx: number, dy: number): number => {
      const aligned: Array<{ readonly asher: TelemetryAsherSnapshot; readonly along: number }> = [];
      for (let j = 0; j < engageable.length; j += 1) {
        const b = engageable[j]!;
        const vx = b.simX - TURRET_X;
        const vy = b.simY - TURRET_Y;
        const along = vx * dx + vy * dy;
        if (along <= 0) {
          continue;
        }
        const perp = Math.abs(vx * dy - vy * dx);
        const hitCorridor = (Number.isFinite(b.radius) ? b.radius : 16) + 12;
        if (perp <= hitCorridor) {
          aligned.push({ asher: b, along });
        }
      }
      aligned.sort((x, y) => x.along - y.along);

      let rayScore = 0;
      const maxHits = Math.min(maxHitsPerRay, aligned.length);
      for (let k = 0; k < maxHits; k += 1) {
        const b = aligned[k]!.asher;
        const rampMult = isLance ? 1 + 0.21 * k : 1;
        let w = 1.0 * rampMult;
        if (b.simY >= 640) {
          w += 8.0 + (b.simY - 640) / 40;
        }
        if (b.kind === 'ember-spitter') {
          w += 2.4;
        } else if (b.kind === 'scorch-hexer') {
          w += 2.8;
        } else if (b.kind === 'ash-warder') {
          w += 2.4;
        } else if (b.kind === 'flare-skitter') {
          w += 2.2;
        } else if (b.kind === 'cinder-brood') {
          w += 1.4;
        } else if (b.kind === 'slag-aegis') {
          w += isExposedSlagAegis(b) ? 1.5 : 1.2;
        } else if (b.kind === 'kiln-ram') {
          w += isKilnRamEnraged(b) ? 2.2 : 1.0;
        }
        if (b.isBoss) {
          w += isLance ? (k >= 1 ? 4.2 : 2.4) : 2.6;
        }
        if (b.kind === 'slag-carapace') {
          w += 0.8;
        }
        rayScore += w;
        // [R29-D1-3] Shielded slag-aegis (shieldBlocksPierce) intercepts linear piercing rays
        if (blocksLinePierce(b)) {
          break;
        }
      }
      return rayScore;
    };

    let bestAnchor = engageable[0]!;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      const rx = a.simX - TURRET_X;
      const ry = a.simY - TURRET_Y;
      const len = Math.hypot(rx, ry);
      if (len <= 1e-6) {
        continue;
      }
      const dx = rx / len;
      const dy = ry / len;

      let score = scoreRay(dx, dy);
      if (hasTrifurcate) {
        const leftDx = dx * fanCos - dy * fanSin;
        const leftDy = dx * fanSin + dy * fanCos;
        const rightDx = dx * fanCos + dy * fanSin;
        const rightDy = -dx * fanSin + dy * fanCos;
        score = (score + scoreRay(leftDx, leftDy) + scoreRay(rightDx, rightDy)) * 0.44;
      }

      if (
        score > bestScore + 1e-9 ||
        (Math.abs(score - bestScore) <= 1e-9 &&
          (a.simY > bestAnchor.simY || (a.simY === bestAnchor.simY && a.id < bestAnchor.id)))
      ) {
        bestScore = score;
        bestAnchor = a;
      }
    }

    return clampAimResult(bestAnchor.simX, bestAnchor.simY, true, false);
  }

  function decideAshrainAim(
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
  ): BotAimDecision {
    // 1. Imminent defense-line threats always take top priority
    let emergency: TelemetryAsherSnapshot | null = null;
    let maxSimY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (a.simY > maxSimY) {
        maxSimY = a.simY;
      }
      const isUrgentSkitter = a.kind === 'flare-skitter' && a.simY >= 520;
      if (a.simY >= 640 || isUrgentSkitter) {
        const candUrgency = a.kind === 'flare-skitter' ? a.simY + 120 : a.simY;
        const emUrgency =
          emergency === null
            ? Number.NEGATIVE_INFINITY
            : emergency.kind === 'flare-skitter'
              ? emergency.simY + 120
              : emergency.simY;
        if (
          emergency === null ||
          candUrgency > emUrgency ||
          (candUrgency === emUrgency && a.id < emergency.id)
        ) {
          emergency = a;
        }
      }
    }
    if (emergency !== null) {
      return clampAimResult(emergency.simX, emergency.simY, true, false);
    }

    // 2. With ballistics-sniper-horizon and no emergency threat, prefer long-range targets (dist > 420)
    if (hasCard(appliedCardIds, 'ballistics-sniper-horizon') && maxSimY < 620) {
      const farPool: TelemetryAsherSnapshot[] = [];
      for (let i = 0; i < engageable.length; i += 1) {
        const a = engageable[i]!;
        const dist = Math.hypot(a.simX - TURRET_X, a.simY - TURRET_Y);
        if (dist > 420) {
          farPool.push(a);
        }
      }
      if (farPool.length > 0) {
        let bestFar = farPool[0]!;
        let bestFarScore = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < farPool.length; i += 1) {
          const a = farPool[i]!;
          let s = a.simY * 0.5;
          if (a.kind === 'scorch-hexer') s += 460;
          else if (a.kind === 'ember-spitter') s += 400;
          else if (a.kind === 'flare-skitter') s += 380;
          else if (a.kind === 'ash-warder') s += 340;
          else if (isKilnRamEnraged(a)) s += 300;
          else if (isExposedSlagAegis(a)) s += 260;
          else if (a.kind === 'cinder-brood') s += 220;
          if (a.isBoss) s += 250;
          if (
            s > bestFarScore + 1e-9 ||
            (Math.abs(s - bestFarScore) <= 1e-9 && a.id < bestFar.id)
          ) {
            bestFar = a;
            bestFarScore = s;
          }
        }
        return clampAimResult(bestFar.simX, bestFar.simY, true, false);
      }
    }

    // 3. Otherwise prioritize high-threat specials, then nearest engageable
    const highPrioritySpecials: TelemetryAsherSnapshot[] = [];
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (
        a.kind === 'scorch-hexer' ||
        a.kind === 'ember-spitter' ||
        a.kind === 'ash-warder' ||
        a.kind === 'flare-skitter' ||
        isExposedSlagAegis(a) ||
        isKilnRamEnraged(a)
      ) {
        highPrioritySpecials.push(a);
      }
    }
    const target =
      highPrioritySpecials.length > 0
        ? pickNearestTarget(highPrioritySpecials)
        : pickNearestTarget(engageable);
    return clampAimResult(target.simX, target.simY, true, false);
  }

  function decideAim(
    policy: BotPolicyName,
    turretId: string,
    ashers: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
  ): BotAimDecision {
    if (!Array.isArray(ashers) || ashers.length === 0) {
      return clampAimResult(TURRET_X, 360, false, false);
    }
    const engageable: TelemetryAsherSnapshot[] = [];
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i];
      if (isEngageableAsher(a)) {
        engageable.push(a!);
      }
    }
    if (engageable.length === 0) {
      return clampAimResult(TURRET_X, 360, false, false);
    }

    if (policy === 'dumb') {
      const nearest = pickNearestTarget(engageable);
      return clampAimResult(nearest.simX, nearest.simY, true, false);
    }

    // [C1-2] Break Tide 10 Veilcaster's -45% unshreddable shieldTether by snapping to flank anchors
    // unless an enemy is imminently breaching the defense line (simY >= 700).
    let hasImminentBreach = false;
    for (let i = 0; i < engageable.length; i += 1) {
      if (engageable[i]!.simY >= 700) {
        hasImminentBreach = true;
        break;
      }
    }
    if (!hasImminentBreach) {
      const tetherAnchors = findVeilcasterTetherAnchors(engageable);
      if (tetherAnchors.length > 0) {
        const anchor = pickNearestTarget(tetherAnchors);
        const anchorDist = Math.hypot(anchor.simX - TURRET_X, anchor.simY - TURRET_Y);
        if (turretId === 'cinderlob') {
          const leadY = clamp(
            anchor.simY + estimateAsherWorldSpeed(anchor, appliedCardIds) * 0.5,
            TOP_ENGAGE_Y,
            815,
          );
          return clampAimResult(anchor.simX, leadY, true, false);
        }
        if (turretId !== 'mawbore' || anchorDist <= 740) {
          return clampAimResult(anchor.simX, anchor.simY, true, false);
        }
      }

      // [R26-1.2] Focus-fire an engageable Boss telegraphing ranged_barrage or lunge_surge
      // to trigger charge_interrupt (canceling barrage/lunge and resetting cooldown).
      let interruptBoss: TelemetryAsherSnapshot | null = null;
      for (let i = 0; i < engageable.length; i += 1) {
        const a = engageable[i]!;
        if (
          a.isBoss &&
          a.shieldTetherActive !== true &&
          (a.telegraphKind === 'ranged_barrage' || a.telegraphKind === 'lunge_surge')
        ) {
          if (interruptBoss === null || a.simY > interruptBoss.simY) {
            interruptBoss = a;
          }
        }
      }
      if (interruptBoss !== null) {
        const bossDist = Math.hypot(interruptBoss.simX - TURRET_X, interruptBoss.simY - TURRET_Y);
        if (turretId === 'cinderlob') {
          const leadY = clamp(
            interruptBoss.simY + estimateAsherWorldSpeed(interruptBoss, appliedCardIds) * 0.5,
            TOP_ENGAGE_Y,
            815,
          );
          return clampAimResult(interruptBoss.simX, leadY, true, false);
        }
        if (turretId === 'tidereel') {
          const rx = interruptBoss.simX - TURRET_X;
          const ry = interruptBoss.simY - TURRET_Y;
          const len = Math.hypot(rx, ry);
          if (len > 1e-3) {
            const apexDist = Math.min(820, len + 32);
            const clamped = clampPointAlongRay(
              rx / len,
              ry / len,
              apexDist,
              TOP_ENGAGE_Y + 16,
              MAX_AIM_Y,
            );
            return { aimX: clamped.x, aimY: clamped.y, hasEngageable: true, holdFire: false };
          }
        }
        if (turretId !== 'mawbore' || bossDist <= 740) {
          return clampAimResult(interruptBoss.simX, interruptBoss.simY, true, false);
        }
      }
    }

    const rawAshencrownForm = detectActiveAshencrownForm(ashers);

    switch (turretId) {
      case 'mawbore':
        return decideMawboreAim(engageable);
      case 'cinderlob':
        return decideCinderlobAim(engageable, appliedCardIds, rawAshencrownForm);
      case 'tidereel':
        return decideTidereelAim(engageable);
      case 'ridgebreaker':
      case 'ashlance':
        return decidePiercingRayAim(turretId, engageable, appliedCardIds);
      case 'ashrain':
      default:
        return decideAshrainAim(engageable, appliedCardIds);
    }
  }

  function decideThrottleAction(
    policy: BotPolicyName,
    turretId: string,
    snapshot: BotThrottleInput,
    controller: BotControllerState,
    appliedCardIds: readonly string[],
  ): BotThrottleDecision {
    const turret = snapshot.turret;
    if (!turret || !(turret.maxHeat > 0)) {
      return { action: 'none', holdFire: false, safeCeiling: 0.89 };
    }

    const currentTier = clampTier(turret.throttleTier);
    const heatRatio = clamp(turret.heat / turret.maxHeat, 0, 1.5);
    const tick = Number.isFinite(snapshot.tick) ? snapshot.tick : 0;

    const ashencrownForm = detectActiveAshencrownForm(snapshot.ashers);
    let hasHeatFlareTelegraph = false;
    let hasHeavyHeatFlareTelegraph = false;
    if (Array.isArray(snapshot.ashers)) {
      for (let i = 0; i < snapshot.ashers.length; i += 1) {
        const a = snapshot.ashers[i];
        if (a && a.hp > 0 && a.telegraphKind === 'heat_flare') {
          hasHeatFlareTelegraph = true;
          const isAshencrown =
            a.kind === 'tidebringer-ashencrown' ||
            (typeof a.name === 'string' && a.name.indexOf('终烬') >= 0);
          if (!isAshencrown) {
            hasHeavyHeatFlareTelegraph = true;
            break;
          }
        }
      }
    }

    const prevObservedTier = controller.lastObservedTier;
    const prevHadHeatFlare = controller.hadHeatFlarePrevTick;
    const nextShotCurrentForDetect = computeNextShotHeatRatio(
      turretId,
      currentTier,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
    );
    const effRateForDetect = computeEffectiveFireRate(
      turretId,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
    );
    const prevShotTierForDetect =
      controller.lastShotTier >= 0 ? controller.lastShotTier : prevObservedTier;
    const prevReloadForDetect = Math.max(
      1,
      Math.floor(60 / (effRateForDetect * (TIER_RATE_MULT[prevShotTierForDetect] ?? 1.0))),
    );
    const ticksSincePrevShot =
      controller.lastShotTick >= 0 && tick >= controller.lastShotTick
        ? tick - controller.lastShotTick
        : prevReloadForDetect;
    const heatDelta = controller.lastHeatRatio >= 0 ? heatRatio - controller.lastHeatRatio : 0;
    // Record a real barrel shot without false triggers from heat_flare, ember-spitter heatOnHit,
    // or mid-cooldown upshift surcharges:
    // - Same/lower tier: heat jump > 0.5% after at least 75% of reload elapsed.
    // - Upshift tick (e.g. 0->1 when cooldown reached ~0): require BOTH >= 85% reload elapsed AND
    //   heatDelta >= 0.85 * nextShotCurrent so surcharge + spitter hits never falsely latch inSafeMidReload.
    const detectedBarrelShot =
      controller.lastHeatRatio >= 0 &&
      !prevHadHeatFlare &&
      !hasHeatFlareTelegraph &&
      ((currentTier <= prevObservedTier &&
        heatDelta > 0.005 &&
        ticksSincePrevShot >= Math.floor(prevReloadForDetect * 0.75)) ||
        (currentTier > prevObservedTier &&
          ticksSincePrevShot >= Math.floor(prevReloadForDetect * 0.85) &&
          nextShotCurrentForDetect > 0.02 &&
          heatDelta >= nextShotCurrentForDetect * 0.85));
    if (detectedBarrelShot) {
      controller.lastShotTick = tick;
      controller.lastShotTier = currentTier;
    }
    controller.lastHeatRatio = heatRatio;
    controller.lastObservedTier = currentTier;
    controller.hadHeatFlarePrevTick = hasHeatFlareTelegraph;
    // [R29-D1-2] Ashencrown Phase 1 heat_flare is +8 (0.10 margin); Ironspine (+16) / Breachfang (+16) use 0.18 margin
    const flareMargin = hasHeatFlareTelegraph ? (hasHeavyHeatFlareTelegraph ? 0.18 : 0.1) : 0;
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const overheatLimit = hasRedlineGov ? 0.9 : 1.0;
    const safeCeiling = computeSafeCeiling(
      turretId,
      currentTier,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      hasHeatFlareTelegraph,
      ashencrownForm,
      flareMargin,
      heatRatio,
    );

    // Clear ack once sim reflects the requested tier
    if (controller.pendingTargetTier !== null && currentTier === controller.pendingTargetTier) {
      controller.pendingTargetTier = null;
    }

    const nextShot0 = computeNextShotHeatRatio(
      turretId,
      0,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
    );
    const imminentOverheatAtT0 =
      !turret.overheated &&
      currentTier === 0 &&
      heatRatio + nextShot0 + flareMargin >= overheatLimit - 0.03;
    // [R26-1.1 / R30-2] When net-heating even in Tier 0 (e.g. chassis-kill-vent + redline-adrenaline),
    // briefly feather RMB above tier0RedlineCap so shots land inside Redline [0.70, 0.90]
    // (or strictly below 0.90 forced overheat under chassis-redline-governor).
    const t0UpperBound = hasRedlineGov ? 0.87 : 0.9;
    const tier0RedlineCap = Math.max(0.71, t0UpperBound - nextShot0 - flareMargin);
    const holdFireAtT0 =
      imminentOverheatAtT0 ||
      (!turret.overheated &&
        currentTier === 0 &&
        heatRatio >= tier0RedlineCap &&
        heatRatio + nextShot0 + flareMargin > t0UpperBound);

    // Hitstop guard: never emit Q/E while frozen (prevents duplicate stacked shifts),
    // while preserving Tier-0 holdFire in tactical mode so RMB is not dropped right before unfreeze.
    if (Number.isFinite(snapshot.hitstopMs) && snapshot.hitstopMs > 0) {
      return {
        action: 'none',
        holdFire: policy === 'tactical' && holdFireAtT0,
        safeCeiling,
      };
    }

    if (turret.overheated) {
      controller.pendingTargetTier = null;
      controller.ventBarrierCycleActive = false;
      return { action: 'none', holdFire: false, safeCeiling };
    }

    // Check if an unacknowledged throttle shift is still in flight
    let canEmitShift = true;
    const ticksSinceLast = tick - controller.lastThrottleTick;
    if (ticksSinceLast <= 0) {
      canEmitShift = false;
    } else if (controller.pendingTargetTier !== null) {
      if (ticksSinceLast < 12) {
        canEmitShift = false;
      } else {
        // Ack timed out after 12 ticks; allow retry
        controller.pendingTargetTier = null;
      }
    }

    // Dumb tier: aim nearest, NEVER shift throttle, never hold fire, pick first card
    if (policy === 'dumb') {
      return { action: 'none', holdFire: false, safeCeiling };
    }

    // Tactical policy: Redline [0.70, 0.90] cruise + single-shot overshoot guard (C1-1 fixed)
    const nextShot1 = computeNextShotHeatRatio(
      turretId,
      1,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
    );
    const nextShot2 = computeNextShotHeatRatio(
      turretId,
      2,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
    );
    const nextShot3 = computeNextShotHeatRatio(
      turretId,
      3,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
    );
    const nextShotCurrent = computeNextShotHeatRatio(
      turretId,
      currentTier,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
    );
    const safeCeilingTier1 = computeSafeCeiling(
      turretId,
      1,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      hasHeatFlareTelegraph,
      ashencrownForm,
      flareMargin,
      heatRatio,
    );

    const shouldHoldFireOnDownshift = (): boolean => {
      if (currentTier <= 0) {
        return imminentOverheatAtT0;
      }
      const nextShotAfterDown = computeNextShotHeatRatio(
        turretId,
        currentTier - 1,
        turret.maxHeat,
        appliedCardIds,
        snapshot.hp,
        snapshot.maxHp,
        ashencrownForm,
        heatRatio,
      );
      return heatRatio + nextShotAfterDown + flareMargin >= overheatLimit - 0.03;
    };

    // [R25-1.3 / R26-1.1 / R29-D1-1] Active manual_vent_barrier (survival-emergency-purge-shield):
    // vent 56% -> <=47% (+20 barrier, maxGrantsPerTide: 1, cap 36 retained across tides).
    // Evaluated BEFORE cold-bore so cold-bore never dead-codes emergency-purge-shield when external heat pushes >=56%.
    if (hasCard(appliedCardIds, 'survival-emergency-purge-shield')) {
      const currentTide =
        typeof snapshot.tide === 'number' && Number.isFinite(snapshot.tide)
          ? Math.trunc(snapshot.tide)
          : null;
      if (currentTide !== null && controller.lastVentTide !== currentTide) {
        controller.lastVentTide = currentTide;
        controller.ventBarrierCycleActive = false;
      }
      const grantAlreadyUsedThisTide =
        currentTide !== null && controller.ventBarrierGrantedTide === currentTide;

      let maxAsherSimY = 0;
      for (let i = 0; i < snapshot.ashers.length; i += 1) {
        const a = snapshot.ashers[i];
        if (a && a.hp > 0 && a.simY > maxAsherSimY) {
          maxAsherSimY = a.simY;
        }
      }
      const hpRatioNow =
        typeof snapshot.hp === 'number' &&
        typeof snapshot.maxHp === 'number' &&
        Number.isFinite(snapshot.hp) &&
        Number.isFinite(snapshot.maxHp) &&
        snapshot.maxHp > 0
          ? clamp(snapshot.hp / snapshot.maxHp, 0, 1)
          : 1;
      const hurtVentWindow =
        hpRatioNow < 0.8 && maxAsherSimY < 560 && tick - controller.lastVentBarrierTick >= 540;
      const quietVentWindow = maxAsherSimY < 380 && tick - controller.lastVentBarrierTick >= 600;
      if (
        !grantAlreadyUsedThisTide &&
        !controller.ventBarrierCycleActive &&
        (hurtVentWindow || quietVentWindow) &&
        heatRatio >= 0.56 &&
        heatRatio < 0.84 &&
        !hasHeatFlareTelegraph
      ) {
        controller.ventBarrierCycleActive = true;
      }
      if (controller.ventBarrierCycleActive) {
        if (maxAsherSimY >= 600 || hasHeatFlareTelegraph) {
          controller.ventBarrierCycleActive = false;
          controller.lastVentBarrierTick = Math.max(controller.lastVentBarrierTick, tick - 360);
        } else if (heatRatio <= 0.47) {
          controller.ventBarrierCycleActive = false;
          controller.lastVentBarrierTick = tick;
          if (currentTide !== null) {
            controller.ventBarrierGrantedTide = currentTide;
          }
        } else {
          if (currentTier > 1 && canEmitShift) {
            controller.lastThrottleTick = tick;
            controller.pendingTargetTier = currentTier - 1;
            return { action: 'down', holdFire: true, safeCeiling };
          }
          return { action: 'none', holdFire: true, safeCeiling };
        }
      }
    } else {
      controller.ventBarrierCycleActive = false;
    }

    const effFireRate = computeEffectiveFireRate(
      turretId,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
    );
    const curRateMult = TIER_RATE_MULT[currentTier] ?? 1.0;
    const reloadTicks = Math.max(1, Math.floor(60 / (effFireRate * curRateMult)));
    const ticksSinceShot =
      tick >= controller.lastShotTick ? tick - controller.lastShotTick : reloadTicks;
    // [R25-1.2] Mirror src/sim/engine.ts:2328-2381 mid-cooldown upshift heat surcharge so tactical
    // never upshifts 0->1 or 1->2 while fireCooldown > 0 only to immediately bounce back down.
    const effHeatPerShot = computeEffectiveHeatPerShot(
      turretId,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
    );
    const maxHeatSafe = turret.maxHeat > 0 && Number.isFinite(turret.maxHeat) ? turret.maxHeat : 100;
    const lastTierForReload = controller.lastShotTier >= 0 ? controller.lastShotTier : currentTier;
    const lastRateMult = TIER_RATE_MULT[lastTierForReload] ?? 1.0;
    const lastReloadTicks = Math.max(1, Math.floor(60 / (effFireRate * lastRateMult)));
    const remFrac =
      controller.lastShotTier >= 0 && tick >= controller.lastShotTick
        ? clamp(1 - (tick - controller.lastShotTick) / lastReloadTicks, 0, 1)
        : 0;
    const estimateUpshiftSurcharge = (targetTier: number): number => {
      if (remFrac <= 0 || controller.lastShotTier < 0) {
        return 0;
      }
      const paidMult = TIER_HEAT_MULT[controller.lastShotTier] ?? 1.0;
      const nextMult = TIER_HEAT_MULT[targetTier] ?? 1.0;
      if (nextMult <= paidMult) {
        return 0;
      }
      return ((nextMult - paidMult) * effHeatPerShot * remFrac) / maxHeatSafe;
    };
    const canSafelyUpshiftTo = (targetTier: number): boolean => {
      const surcharge = estimateUpshiftSurcharge(targetTier);
      const postSurchargeHeat = heatRatio + surcharge;
      const nextCeiling = computeSafeCeiling(
        turretId,
        targetTier,
        turret.maxHeat,
        appliedCardIds,
        snapshot.hp,
        snapshot.maxHp,
        hasHeatFlareTelegraph,
        ashencrownForm,
        flareMargin,
        postSurchargeHeat,
      );
      const nextShotForTarget = computeNextShotHeatRatio(
        turretId,
        targetTier,
        turret.maxHeat,
        appliedCardIds,
        snapshot.hp,
        snapshot.maxHp,
        ashencrownForm,
        postSurchargeHeat,
      );
      return (
        postSurchargeHeat < nextCeiling - 0.015 &&
        postSurchargeHeat + nextShotForTarget + flareMargin < overheatLimit - 0.04
      );
    };

    // [C1-1 / R28-D1.2 / R29-D1-2] While a heavy cannon (reloadTicks >= 16) is mid-reload after a verified Tier-1 shot,
    // cool passively in Tier 1 instead of dropping to Tier 0 on tick +1; tighten under Ashencrown Law 1 (0.82x cooling).
    const midReloadFrac = ashencrownForm === 1 ? 0.68 : 0.82;
    const midReloadMarginTicks = ashencrownForm === 1 ? 8 : 6;
    const safeMidReloadWindow = Math.min(
      Math.floor(reloadTicks * midReloadFrac),
      reloadTicks - midReloadMarginTicks,
    );
    const inSafeMidReload =
      currentTier === 1 &&
      controller.lastShotTier === 1 &&
      reloadTicks >= 16 &&
      safeMidReloadWindow > 0 &&
      ticksSinceShot >= 0 &&
      ticksSinceShot < safeMidReloadWindow &&
      !hasHeatFlareTelegraph &&
      !prevHadHeatFlare &&
      heatRatio < overheatLimit - 0.015;

    // [R28-D1.1] Cold-bore-chamber (<0.28 heat = +36% dmg, >0.58 heat = 0.75x):
    // - During Ashencrown Phase 3 (redline_brinkmanship +35% dmg >=50% heat -> 1.45*1.35*0.75 = 1.468x > 1.36x), pivot to Redline surfing.
    // - Otherwise, stay in Tier 1 during heavy-cannon mid-reload cooling, burst Tier 2 while <0.34,
    //   and only dip to Tier 0 above 0.34 (returning to Tier 1 at <=0.28) to avoid Tier-0 starvation.
    if (hasCard(appliedCardIds, 'chassis-cold-bore-chamber') && ashencrownForm !== 3) {
      if (currentTier > 1 && heatRatio >= 0.32 && canEmitShift) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = currentTier - 1;
        return { action: 'down', holdFire: shouldHoldFireOnDownshift(), safeCeiling };
      }
      if (
        currentTier === 1 &&
        (!inSafeMidReload || heatRatio >= safeCeiling) &&
        heatRatio >= 0.34 &&
        canEmitShift
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = 0;
        return { action: 'down', holdFire: shouldHoldFireOnDownshift(), safeCeiling };
      }
      if (
        currentTier === 0 &&
        snapshot.hasEngageable &&
        heatRatio <= 0.28 &&
        heatRatio + estimateUpshiftSurcharge(1) < 0.34 &&
        canEmitShift
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = 1;
        return { action: 'up', holdFire: false, safeCeiling };
      }
      if (
        currentTier === 1 &&
        snapshot.hasEngageable &&
        heatRatio + nextShot2 + estimateUpshiftSurcharge(2) < 0.34 &&
        canSafelyUpshiftTo(2) &&
        canEmitShift
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = 2;
        return { action: 'up', holdFire: false, safeCeiling };
      }
      return {
        action: 'none',
        holdFire:
          imminentOverheatAtT0 ||
          (currentTier > 0 && heatRatio + nextShotCurrent + flareMargin >= overheatLimit - 0.02),
        safeCeiling,
      };
    }

    if (
      !inSafeMidReload &&
      (heatRatio >= safeCeiling ||
        (currentTier > 0 && heatRatio + nextShotCurrent + flareMargin >= overheatLimit - 0.035))
    ) {
      if (currentTier > 0) {
        if (canEmitShift) {
          controller.lastThrottleTick = tick;
          controller.pendingTargetTier = currentTier - 1;
          return { action: 'down', holdFire: shouldHoldFireOnDownshift(), safeCeiling };
        }
        return {
          action: 'none',
          holdFire: heatRatio + nextShotCurrent + flareMargin >= overheatLimit - 0.02,
          safeCeiling,
        };
      }
      return { action: 'none', holdFire: holdFireAtT0, safeCeiling };
    }

    if (!canEmitShift) {
      return { action: 'none', holdFire: holdFireAtT0, safeCeiling };
    }

    // Fast climb into Redline [0.70, 0.90] when below 0.68 and targets are engageable.
    // On heavy cannons (nextShot1 >= 0.08), avoid climbing to Tier 2/3 when the next lower-tier
    // shot already enters Redline (>= 0.70), preventing 2-tick 1->2->1 overshoot bounces (R25-1.2).
    if (heatRatio < 0.68 && snapshot.hasEngageable) {
      const heavyCannon = nextShot1 >= 0.08;
      let desiredTier = 1;
      if (
        heatRatio < 0.52 &&
        (!heavyCannon || heatRatio + nextShot2 < 0.70) &&
        heatRatio + nextShot3 + flareMargin < overheatLimit - 0.11
      ) {
        desiredTier = 3;
      } else if (
        (!heavyCannon || heatRatio + nextShot1 < 0.70) &&
        heatRatio + nextShot2 + flareMargin < overheatLimit - 0.09
      ) {
        desiredTier = 2;
      } else if (heatRatio + nextShot1 + flareMargin < overheatLimit - 0.04) {
        desiredTier = 1;
      } else {
        desiredTier = 0;
      }

      if (currentTier < desiredTier) {
        const nextTier = currentTier + 1;
        if (canSafelyUpshiftTo(nextTier)) {
          controller.lastThrottleTick = tick;
          controller.pendingTargetTier = nextTier;
          return { action: 'up', holdFire: false, safeCeiling };
        }
        return { action: 'none', holdFire: false, safeCeiling };
      }
      if (currentTier > desiredTier) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = currentTier - 1;
        return { action: 'down', holdFire: shouldHoldFireOnDownshift(), safeCeiling };
      }
      return { action: 'none', holdFire: false, safeCeiling };
    }

    // Cruise inside Redline sweet spot [0.68, safeCeiling) without Tier-0 lock-in (C1-1)
    // and without mid-cooldown upshift surcharge bounce thrashing (R25-1.2).
    if (currentTier >= 2 && heatRatio >= Math.min(hasRedlineGov ? 0.79 : 0.82, safeCeiling - 0.04)) {
      controller.lastThrottleTick = tick;
      controller.pendingTargetTier = currentTier - 1;
      return { action: 'down', holdFire: shouldHoldFireOnDownshift(), safeCeiling };
    }
    const tier1ResumeThreshold = Math.min(0.79, safeCeilingTier1 - 0.025);
    if (
      currentTier === 0 &&
      snapshot.hasEngageable &&
      heatRatio <= tier1ResumeThreshold &&
      canSafelyUpshiftTo(1)
    ) {
      controller.lastThrottleTick = tick;
      controller.pendingTargetTier = 1;
      return { action: 'up', holdFire: false, safeCeiling };
    }

    return { action: 'none', holdFire: holdFireAtT0, safeCeiling };
  }

  function scoreUpgradeChoice(
    turretId: string,
    choice: TelemetryUpgradeChoice,
    context: BotUpgradeContext,
  ): number {
    const id = choice.id;
    const hpRatio =
      typeof context.hp === 'number' &&
      typeof context.maxHp === 'number' &&
      Number.isFinite(context.hp) &&
      Number.isFinite(context.maxHp) &&
      context.maxHp > 0
        ? clamp(context.hp / context.maxHp, 0, 1)
        : 1;
    const tide = Number.isFinite(context.tide) ? context.tide : 1;
    const isTuning = choice.kind === 'field_tuning' || id.startsWith('tuning-');

    if (isTuning) {
      switch (id) {
        case 'tuning-hull-patch':
          return hpRatio < 0.65 ? 100 : hpRatio < 0.85 ? 55 : 15;
        case 'tuning-bulkhead-brace':
          return hpRatio < 0.65 ? 74 : 46;
        case 'tuning-slag-coating': {
          const lowShredBonus = turretId === 'ashrain' || turretId === 'cinderlob' ? 10 : 0;
          return (tide >= 6 ? 88 : 58) + lowShredBonus;
        }
        case 'tuning-cooling-fins': {
          // [R30-4] 82fc510 capped cooling-fins to +0.7%/+1; rank below feed-servo & barrel-rifling
          const heavyHeatBonus =
            turretId === 'cinderlob' ||
            turretId === 'ridgebreaker' ||
            turretId === 'tidereel' ||
            turretId === 'mawbore'
              ? 4
              : 0;
          return 64 + heavyHeatBonus;
        }
        case 'tuning-feed-servo':
          return 76;
        case 'tuning-barrel-rifling':
          return 74;
        default:
          return 50;
      }
    }

    const owned = Array.isArray(context.appliedCardIds) ? context.appliedCardIds : [];
    const ownsColdBore = hasCard(owned, 'chassis-cold-bore-chamber');
    const ownsKillVent = hasCard(owned, 'chassis-kill-vent');
    const ownsTrifurcate = hasCard(owned, 'ballistics-trifurcate-prism');
    const ownsSniperHorizon = hasCard(owned, 'ballistics-sniper-horizon');
    const ownsRedlineGov = hasCard(owned, 'chassis-redline-governor');

    switch (id) {
      case 'chassis-kill-vent': {
        const base =
          turretId === 'ashrain' || turretId === 'mawbore' || turretId === 'tidereel' ? 94 : 86;
        // [R28-D1.4] Avoid pairing kill-vent (-44% passive cooling) with cold-bore-chamber
        return ownsColdBore ? base - 45 : base;
      }
      case 'ballistics-trifurcate-prism': {
        const base = turretId === 'ridgebreaker' || turretId === 'ashlance' ? 86 : 38;
        return ownsSniperHorizon ? base - 25 : base;
      }
      case 'ballistics-ricochet-edge':
        return turretId === 'ashrain' || turretId === 'mawbore' || turretId === 'ridgebreaker'
          ? 84
          : 36;
      case 'ballistics-gravity-tether':
      case 'ballistics-snare-anchor':
        return turretId === 'cinderlob' || turretId === 'tidereel' || turretId === 'ashlance'
          ? 88
          : 80;
      case 'chassis-overheat-blast':
        // [C1-3] Zero-overheat tactical bot never triggers overheat-only blasts; avoid +10% heat tax
        return 10;
      case 'ballistics-sniper-horizon': {
        if (turretId === 'mawbore') return 5;
        let base = 64;
        if (turretId === 'ridgebreaker' || turretId === 'ashlance') base = 90;
        else if (turretId === 'cinderlob' || turretId === 'tidereel') base = 68;
        // [R28-D1.4 / R30-4] Wide 23-deg trifurcate fan dilutes long-range single-beam sniper value
        return ownsTrifurcate ? base - 40 : base;
      }
      case 'chassis-charge-capacitor':
        if (
          turretId === 'cinderlob' ||
          turretId === 'ridgebreaker' ||
          turretId === 'ashlance' ||
          turretId === 'tidereel' ||
          turretId === 'mawbore'
        ) {
          return 10;
        }
        return 68;
      case 'ballistics-shrapnel-deathburst':
        return 74;
      case 'survival-ablative-plates':
        return hpRatio < 0.7 ? 84 : 70;
      case 'survival-emergency-purge-shield':
        // [R25-1.3 / R29-D1-1] Manual vent barrier (56% -> <=47% grants +20 barrier, max 1/tide, cap 36 retained);
        // prioritize when hurt (<70% HP), otherwise keep below core DPS synergies so Redline uptime is preserved.
        return hpRatio < 0.7 ? 62 : 30;
      case 'tide-narrow-choke':
        // [R25-1.3] Avoid inflating Boss/heavy HP (+15%) on low single-target DPS mortar (cinderlob)
        if (turretId === 'cinderlob') {
          return 18;
        }
        return turretId === 'ridgebreaker' || turretId === 'ashlance' ? 78 : 44;
      case 'tide-armor-salvage-bounty':
        return turretId === 'ridgebreaker' || turretId === 'ashlance' ? 76 : 52;
      case 'tide-split-harvest':
        return turretId === 'ashrain' || turretId === 'cinderlob' || turretId === 'mawbore'
          ? 72
          : 42;
      case 'chassis-alternating-barrels':
        // [R25-1.3] Without odd/even shot parity targeting, strips 50% shred/knockback on slow heavy cannons
        return turretId === 'cinderlob' || turretId === 'ridgebreaker' || turretId === 'ashlance'
          ? 34
          : 48;
      case 'survival-reactive-counterbarrage':
        return 60;
      case 'survival-recoil-bulwark':
        // [R25-1.3] Pure -75% tide-clear heal trap without an active hold-fire repair camping loop
        return 10;
      case 'tide-blood-surge':
        return 40;
      case 'survival-redline-adrenaline':
        return 38;
      case 'tide-glass-bounty':
        return 32;
      case 'chassis-cold-bore-chamber':
        return ownsKillVent || ownsRedlineGov ? 2 : 8;
      // Batch 1 expansion cards (3d91855)
      case 'chassis-redline-governor':
        // High-value Redline cruise (+1 pierce, +12% shred, 0.60x redline heat); conflicts with cold-bore (<28% heat)
        return ownsColdBore ? 20 : 86;
      case 'chassis-gearshift-surge':
        return 78;
      case 'ballistics-skewer-rupture':
        return turretId === 'ashlance' || turretId === 'ridgebreaker' ? 86 : 74;
      case 'ballistics-guardrail-bankshot':
        // Direct-aiming bot does not intentionally bank off guardrails; avoid 0.84x unbanked direct tax
        return 42;
      case 'ballistics-overkill-concussion':
        return turretId === 'ridgebreaker' || turretId === 'ashlance' || turretId === 'tidereel'
          ? 82
          : 76;
      case 'ballistics-ember-detonator':
        return turretId === 'ashrain' || turretId === 'mawbore' || turretId === 'tidereel' ? 72 : 62;
      case 'ballistics-arc-conductor':
        return 80;
      case 'survival-aegis-discharge':
        return hpRatio < 0.75 ? 82 : 76;
      case 'chassis-shoulder-autocannon':
        // Tactical bot cruises Tier 0 for 25-50% of combat, maximizing cover-fire uptime
        return 84;
      case 'ballistics-arc-pylon-beacon':
        return 68;
      default:
        return 50;
    }
  }

  function selectUpgradeChoiceIndex(
    policy: BotPolicyName,
    turretId: string,
    choices: readonly TelemetryUpgradeChoice[],
    context: BotUpgradeContext,
  ): number {
    if (!Array.isArray(choices) || choices.length === 0) {
      return 0;
    }
    if (policy === 'dumb') {
      return 0;
    }
    let bestIdx = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < choices.length; i += 1) {
      const choice = choices[i];
      if (!choice) {
        continue;
      }
      const score = scoreUpgradeChoice(turretId, choice, context);
      if (score > bestScore + 1e-9) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  return {
    CONSTANTS: {
      TURRET_X,
      TURRET_Y,
      WORLD_WIDTH,
      WORLD_HEIGHT,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      BOSS_ENGAGE_Y,
      MAX_AIM_Y,
    },
    KNOWN_RULE_CARD_IDS,
    KNOWN_TUNING_IDS,
    KNOWN_ASHLING_IDS,
    BASE_HEAT_PER_SHOT,
    BASE_FIRE_RATE,
    TIER_HEAT_MULT,
    TIER_RATE_MULT,
    getPolicyVersion,
    createControllerState,
    isEngageableAsher,
    estimateAsherWorldSpeed,
    computeEffectiveHeatPerShot,
    computeSafeCeiling,
    decideAim,
    decideThrottleAction,
    selectUpgradeChoiceIndex,
  };
}
