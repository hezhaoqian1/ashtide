import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type DeployableEntity,
  type Projectile,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';
import {
  checkMortarPylonRelayExpansion,
  checkMortarSlagMineDetonationExpansion,
  checkProjectilePylonRelayExpansion,
  checkProjectileSlagMineDetonationExpansion,
  computeTwinBeamSameSpotDamageMultExpansion,
  peekEarliestMortarPylonDistSqExpansion,
  peekEarliestMortarSlagMineDistSqExpansion,
  peekEarliestProjectilePylonMetricExpansion,
  peekEarliestProjectileSlagMineMetricExpansion,
} from '../src/sim/cardsExpansion.ts';

type HitEvent = Extract<SimEvent, { type: 'hit' }>;

const FULL_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function getEffect<K extends string>(
  card: AnyUpgradeCardDef,
  kind: K,
): Extract<AnyUpgradeCardDef['ruleHook']['effects'][number], { readonly kind: K }> {
  const eff = card.ruleHook.effects.find((e) => e.kind === kind);
  if (eff === undefined) {
    throw new Error(`Missing effect ${kind} on card ${card.id}`);
  }
  return eff as Extract<AnyUpgradeCardDef['ruleHook']['effects'][number], { readonly kind: K }>;
}

function findCard(id: string): AnyUpgradeCardDef {
  const card = FULL_POOL.find((c) => c.id === id);
  if (card === undefined) {
    throw new Error(`Missing card ${id} in FULL_POOL`);
  }
  return card;
}

const SNIPER_12_CARD = CARD_BY_ID['ballistics-sniper-horizon']!;
const SNIPER_12_EFF = getEffect(SNIPER_12_CARD, 'long_range_acceleration');
const TERMINAL_33_EFF = getEffect(
  findCard('ballistics-terminal-execution'),
  'terminal_pierce_execution',
);
const RESONANCE_37_EFF = getEffect(
  findCard('ballistics-resonance-crater'),
  'resonance_crater_anchor',
);
const FILAMENT_47_EFF = getEffect(
  findCard('chassis-twin-beam-filament'),
  'twin_beam_filament',
);

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AS Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function cloneSniperCard(
  id: string,
  overrides: {
    farThreshold?: number;
    farDamageMultiplier?: number;
    farCritChanceBonus?: number;
    farPierceBonus?: number;
  } = {},
): UpgradeCardDef {
  return {
    ...SNIPER_12_CARD,
    id,
    ruleHook: {
      ...SNIPER_12_CARD.ruleHook,
      effects: [
        {
          ...SNIPER_12_EFF,
          ...(overrides.farThreshold !== undefined ? { farThreshold: overrides.farThreshold } : {}),
          ...(overrides.farDamageMultiplier !== undefined
            ? { farDamageMultiplier: overrides.farDamageMultiplier }
            : {}),
          ...(overrides.farCritChanceBonus !== undefined
            ? { farCritChanceBonus: overrides.farCritChanceBonus }
            : {}),
          ...(overrides.farPierceBonus !== undefined
            ? { farPierceBonus: overrides.farPierceBonus }
            : {}),
        },
      ],
    },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId,
  specOverrides: Partial<TurretSpec> = {},
  extraCards: readonly UpgradeCardDef[] = [],
): SimState {
  const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
  const state = createSimState(seed, {
    ...adapted,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      optimalRangeMax: 2_000,
      farRangeDamageMult: 1,
      ...specOverrides,
    },
    enableUpgrades: false,
    upgradeCards: extraCards.length > 0 ? [...UPGRADE_CARDS, ...extraCards] : UPGRADE_CARDS,
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = 5;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.filaments = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 50_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? 'SliceASTarget',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 500,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? 14,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    ...(overrides.entranceComplete !== undefined
      ? { entranceComplete: overrides.entranceComplete }
      : {}),
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 1,
    ...(overrides.shieldBlocksPierce !== undefined
      ? { shieldBlocksPierce: overrides.shieldBlocksPierce }
      : {}),
  };
  state.ashers.push(asher);
  return asher;
}

function fireAndDrain(
  state: SimState,
  aimX = TURRET_X,
  aimY = 80,
  maxTicks = 180,
): SimEvent[] {
  const events: SimEvent[] = [];
  state.turret.fireCooldown = 0;
  state.turret.heat = 0;
  state.turret.overheated = false;
  events.push(...stepSim(state, { aimX, aimY, holdFire: true, throttleTier: 1 }));
  for (let t = 0; t < maxTicks; t += 1) {
    if (state.projectiles.length === 0) break;
    events.push(...stepSim(state, { aimX, aimY, holdFire: false, throttleTier: 1 }));
  }
  return events;
}

function getHits(events: readonly SimEvent[]): HitEvent[] {
  return events.filter((e): e is HitEvent => e.type === 'hit');
}

function makeTestProjectile(overrides: Partial<Projectile> = {}): Projectile {
  return {
    id: overrides.id ?? 90_001,
    weaponId: overrides.weaponId ?? 'ridgebreaker',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 420,
    prevX: overrides.prevX ?? TURRET_X,
    prevY: overrides.prevY ?? 520,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? -1200,
    radius: overrides.radius ?? 6,
    damage: overrides.damage ?? 100,
    baseDamage: overrides.baseDamage ?? 100,
    isCrit: overrides.isCrit ?? false,
    inRedline: overrides.inRedline ?? false,
    inLaw3Hot: overrides.inLaw3Hot ?? false,
    pierceLeft: overrides.pierceLeft ?? 2,
    piercedCount: overrides.piercedCount ?? 0,
    bouncesLeft: overrides.bouncesLeft ?? 0,
    bouncedCount: overrides.bouncedCount ?? 0,
    armorShredBonus: overrides.armorShredBonus ?? 0,
    hitIds: overrides.hitIds ?? [],
    lifeTicks: overrides.lifeTicks ?? 1,
    originX: overrides.originX ?? TURRET_X,
    originY: overrides.originY ?? TURRET_Y,
    ...overrides,
  };
}

function makeStakeDeployable(overrides: Partial<DeployableEntity> = {}): DeployableEntity {
  return {
    id: overrides.id ?? 80_001,
    kind: 'slag_mine_stake',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 470,
    radius: overrides.radius ?? 14,
    permanent: overrides.permanent ?? false,
    remainingTicks: overrides.remainingTicks ?? 300,
    maxTicks: overrides.maxTicks ?? 300,
    actionCooldownTicks: overrides.actionCooldownTicks ?? 0,
    relayCooldownTicks: overrides.relayCooldownTicks ?? 0,
    hp: overrides.hp ?? 0,
    maxHp: overrides.maxHp ?? 0,
    createdAtTick: overrides.createdAtTick ?? 0,
    side: overrides.side ?? 0,
  };
}

function makePylonDeployable(overrides: Partial<DeployableEntity> = {}): DeployableEntity {
  return {
    id: overrides.id ?? 81_001,
    kind: 'arc_pylon',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 470,
    radius: overrides.radius ?? 16,
    permanent: overrides.permanent ?? false,
    remainingTicks: overrides.remainingTicks ?? 300,
    maxTicks: overrides.maxTicks ?? 300,
    actionCooldownTicks: overrides.actionCooldownTicks ?? 0,
    relayCooldownTicks: overrides.relayCooldownTicks ?? 0,
    hp: overrides.hp ?? 0,
    maxHp: overrides.maxHp ?? 0,
    createdAtTick: overrides.createdAtTick ?? 0,
    side: overrides.side ?? 0,
  };
}

// ===========================================================================
// 1. @tide-sys R81-1 [P1] — #47 Twin Beam Filament same-volley multi-pierce
// ===========================================================================
describe('Core Slice AS (R81-1 [P1]) — #47 Twin Beam Filament reuses committed volley verdict across multi-pierce', () => {
  const sameSpotMult = FILAMENT_47_EFF.sameSpotDamageMultiplier;
  const minDistPx = FILAMENT_47_EFF.minDistanceRoadUnits * ROAD_TO_WORLD_SCALE;
  const maxDistPx = FILAMENT_47_EFF.maxDistanceRoadUnits * ROAD_TO_WORLD_SCALE;

  it('R81-1a: stationary 6-enemy column applies full sameSpotMult to targets #1..#6 on ridgebreaker, ashlance, ashlance+#01, and tidereel', () => {
    const spacingPx = Math.ceil(minDistPx * 1.35);
    const configs: ReadonlyArray<{
      readonly label: string;
      readonly turretId: 'ridgebreaker' | 'ashlance' | 'tidereel';
      readonly withTrifurcate: boolean;
      readonly seed: number;
    }> = [
      { label: 'ridgebreaker+#47', turretId: 'ridgebreaker', withTrifurcate: false, seed: 81001 },
      { label: 'ashlance+#47', turretId: 'ashlance', withTrifurcate: false, seed: 81002 },
      { label: 'ashlance+#01+#47', turretId: 'ashlance', withTrifurcate: true, seed: 81003 },
      { label: 'tidereel+#47', turretId: 'tidereel', withTrifurcate: false, seed: 81004 },
    ];

    for (const cfg of configs) {
      const baseDmg = 100;
      const state = createArenaState(cfg.seed, cfg.turretId, {
        damage: baseDmg,
        pierce: 8,
        pierceDamageRamp: 0,
        range: 1_400,
        projectileSpeed: 1_800,
      });
      state.cardMods.baseArmorShred = 0;
      if (cfg.withTrifurcate) {
        expect(applyUpgradeCard(state, 'ballistics-trifurcate-prism', FULL_POOL)).toBe(true);
      }
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_POOL)).toBe(true);
      // Ensure zero split spread penalty on center beam for clean ratio check
      const targets: Asher[] = [];
      for (let i = 0; i < 6; i += 1) {
        targets.push(
          injectAsher(state, {
            x: TURRET_X,
            y: 720 - i * spacingPx,
            hp: 500_000,
            maxHp: 500_000,
            radius: 14,
          }),
        );
      }

      const aimTargetY = cfg.turretId === 'tidereel' ? targets[5]!.y : 80;
      const v1Events = fireAndDrain(state, TURRET_X, aimTargetY, 240);
      const v1Hits = getHits(v1Events);
      const v1FirstHitByTarget = new Map<number, number>();
      for (const h of v1Hits) {
        if (!v1FirstHitByTarget.has(h.targetId)) {
          v1FirstHitByTarget.set(h.targetId, h.damage);
        }
      }
      expect(v1FirstHitByTarget.size, `${cfg.label} V1 hits all 6 targets`).toBe(6);
      expect(state.expansionMods?.filamentLastVolleyId).toBe(1);
      expect(state.expansionMods?.filamentLastVolleyPenalized).toBe(false);

      const v2Events = fireAndDrain(state, TURRET_X, aimTargetY, 240);
      const v2Hits = getHits(v2Events);
      const v2FirstHitByTarget = new Map<number, number>();
      for (const h of v2Hits) {
        if (!v2FirstHitByTarget.has(h.targetId)) {
          v2FirstHitByTarget.set(h.targetId, h.damage);
        }
      }
      const v2Filaments = v2Events.filter((e) => e.type === 'filament_spawn').length;

      expect(v2Filaments, `${cfg.label} stationary V2 spawns 0 filaments`).toBe(0);
      expect(state.expansionMods?.filamentLastVolleyId).toBe(2);
      expect(state.expansionMods?.filamentLastVolleyPenalized).toBe(true);
      expect(v2FirstHitByTarget.size, `${cfg.label} V2 hits all 6 targets`).toBe(6);

      let v1Sum = 0;
      let v2Sum = 0;
      for (let i = 0; i < targets.length; i += 1) {
        const tId = targets[i]!.id;
        const d1 = v1FirstHitByTarget.get(tId)!;
        const d2 = v2FirstHitByTarget.get(tId)!;
        v1Sum += d1;
        v2Sum += d2;
        expect(
          d2 / d1,
          `${cfg.label} stationary V2 target #${i + 1} must retain full sameSpotMult (${sameSpotMult}x)`,
        ).toBeCloseTo(sameSpotMult, 4);
      }
      expect(
        v2Sum / v1Sum,
        `${cfg.label} stationary V2 total column damage ratio must match sameSpotMult`,
      ).toBeCloseTo(sameSpotMult, 4);

      if (cfg.turretId === 'tidereel') {
        // Verify return-leg hits of V2 ALSO reuse V2's committed penalized verdict!
        const v1AllSum = v1Hits.reduce((acc, h) => acc + h.damage, 0);
        const v2AllSum = v2Hits.reduce((acc, h) => acc + h.damage, 0);
        expect(
          v2AllSum / v1AllSum,
          'tidereel V2 outbound+hover+return total damage ratio must match sameSpotMult',
        ).toBeCloseTo(sameSpotMult, 4);
      }
    }
  });

  it('R81-1b: genuinely repositioned volley (>= minDistPx, spawning filament) piercing across previous volley anchor suffers ZERO false penalty', () => {
    const repoShiftPx = Math.min(Math.floor(maxDistPx * 0.75), Math.ceil(minDistPx * 2.2));
    expect(repoShiftPx).toBeGreaterThanOrEqual(minDistPx + 10);
    expect(repoShiftPx).toBeLessThanOrEqual(maxDistPx - 10);

    for (const turretId of ['ridgebreaker', 'ashlance', 'tidereel'] as const) {
      const baseDmg = 100;
      const state = createArenaState(81100 + turretId.length, turretId, {
        damage: baseDmg,
        pierce: 5,
        pierceDamageRamp: 0,
        range: 1_400,
        projectileSpeed: 1_800,
      });
      state.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_POOL)).toBe(true);

      // Volley 1 hits ONLY Enemy A at (TURRET_X, 420) -> anchors V1 at Enemy A
      const enemyA = injectAsher(state, {
        x: TURRET_X,
        y: 420,
        hp: 500_000,
        maxHp: 500_000,
        radius: 14,
      });
      // Aim at enemyA.y so tidereel blade turnaround finishes well inside #47's 1.2s window
      const aimTargetY = turretId === 'tidereel' ? enemyA.y : 80;
      const v1Hits = getHits(fireAndDrain(state, TURRET_X, aimTargetY, 240));
      const v1FirstA = v1Hits.find((h) => h.targetId === enemyA.id);
      expect(v1FirstA).toBeDefined();
      expect(v1FirstA!.damage).toBeCloseTo(baseDmg, 2);
      expect(state.expansionMods?.filamentLastVolleyId).toBe(1);
      expect(state.expansionMods?.filamentLastHitY).toBeCloseTo(enemyA.y, 1);

      // Inject Enemy B in front of Enemy A by repoShiftPx -> V2 hits Enemy B FIRST (genuine reposition!),
      // spawns filament A->B, and then pierces directly through Enemy A at V1's exact anchor!
      const enemyB = injectAsher(state, {
        x: TURRET_X,
        y: enemyA.y + repoShiftPx,
        hp: 500_000,
        maxHp: 500_000,
        radius: 14,
      });
      const v2Events = fireAndDrain(state, TURRET_X, aimTargetY, 240);
      const v2Hits = getHits(v2Events);
      const v2Filaments = v2Events.filter((e) => e.type === 'filament_spawn');
      // Exclude filament pulse ticks (pulseDamage << baseDmg * sameSpotMult) when inspecting direct projectile hits
      const filamentPulseCutoff = FILAMENT_47_EFF.pulseDamage * 2;
      const v2FirstB = v2Hits.find((h) => h.targetId === enemyB.id && h.damage > filamentPulseCutoff);
      const v2FirstA = v2Hits.find((h) => h.targetId === enemyA.id && h.damage > filamentPulseCutoff);

      expect(v2Filaments.length, `${turretId} repositioned V2 spawns 1 filament`).toBe(1);
      expect(state.expansionMods?.filamentLastVolleyId).toBe(2);
      expect(state.expansionMods?.filamentLastVolleyPenalized).toBe(false);
      expect(v2FirstB, `${turretId} V2 hits repositioned Enemy B`).toBeDefined();
      expect(v2FirstB!.damage, `${turretId} V2 Enemy B takes 1.00x`).toBeCloseTo(baseDmg, 2);
      expect(v2FirstA, `${turretId} V2 pierces through Enemy A`).toBeDefined();
      expect(
        v2FirstA!.damage,
        `${turretId} V2 pierced Enemy A on previous anchor MUST keep 1.00x (zero false penalty)`,
      ).toBeCloseTo(baseDmg, 2);
    }
  });

  it('R81-1c: passKey===0 same-tick reuse, queued rank-0 pending self-anchor parity, and mid-flight JSON round-trip determinism', () => {
    // 1. Direct passKey === 0 same-tick reuse of committed filamentLastVolleyPenalized
    const sZero = createArenaState(81201, 'ridgebreaker');
    expect(applyUpgradeCard(sZero, 'chassis-twin-beam-filament', FULL_POOL)).toBe(true);
    const emZ = sZero.expansionMods!;
    sZero.tick = 120;
    emZ.filamentLastVolleyId = 0;
    emZ.filamentLastHitX = TURRET_X;
    emZ.filamentLastHitY = 640;
    emZ.filamentLastHitTick = 120;
    emZ.filamentPrevHitX = TURRET_X;
    emZ.filamentPrevHitY = 640;
    emZ.filamentPrevHitTick = 100;
    emZ.filamentLastVolleyPenalized = true;
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(sZero, TURRET_X, 340, 0, false),
      'passKey===0 same-tick pierced target far from prev anchor must still reuse penalized=true verdict',
    ).toBeCloseTo(sameSpotMult, 4);

    emZ.filamentLastHitY = 440;
    emZ.filamentLastVolleyPenalized = false;
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(sZero, TURRET_X, 640, 0, false),
      'passKey===0 same-tick pierced target sitting on prev anchor must reuse penalized=false verdict (1.00x)',
    ).toBe(1);

    // 2. Queued volley with rank-0 locked anchor in filamentPendingVolleys behind an older pending V1
    const sQueue = createArenaState(81202, 'ashlance');
    expect(applyUpgradeCard(sQueue, 'chassis-twin-beam-filament', FULL_POOL)).toBe(true);
    const emQ = sQueue.expansionMods!;
    sQueue.tick = 150;
    emQ.filamentLastVolleyId = 0;
    emQ.filamentLastHitTick = -999;
    // V1 pending at (TURRET_X, 640), V2 already locked dead-center rank=0 at (TURRET_X, 640)
    emQ.filamentPendingVolleys = [1, TURRET_X, 640, 130, 2000, 2, TURRET_X, 640, 150, 0];
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(sQueue, TURRET_X, 420, 2, false),
      'queued V2 with rank-0 same-spot anchor must penalize pierced target #2 far from V1',
    ).toBeCloseTo(sameSpotMult, 4);
    // Repositioned V2 locked dead-center rank=0 at (TURRET_X, 440) piercing over V1's (TURRET_X, 640)
    emQ.filamentPendingVolleys = [1, TURRET_X, 640, 130, 2000, 2, TURRET_X, 440, 150, 0];
    expect(
      computeTwinBeamSameSpotDamageMultExpansion(sQueue, TURRET_X, 640, 2, false),
      'queued V2 with rank-0 repositioned anchor must NOT falsely penalize pierced target on V1 anchor',
    ).toBe(1);

    // 3. Mid-flight JSON save/load round-trip after V2 commits on Target #1 and before Targets #2..#6
    const spacingPx = Math.ceil(minDistPx * 1.35);
    const makeColumnSim = () => {
      const s = createArenaState(81203, 'ridgebreaker', {
        damage: 100,
        pierce: 6,
        pierceDamageRamp: 0,
        projectileSpeed: 1_000,
        range: 1_000,
      });
      s.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(s, 'chassis-twin-beam-filament', FULL_POOL)).toBe(true);
      for (let i = 0; i < 6; i += 1) {
        injectAsher(s, {
          x: TURRET_X,
          y: 720 - i * spacingPx,
          hp: 500_000,
          maxHp: 500_000,
          radius: 14,
        });
      }
      fireAndDrain(s, TURRET_X, 80, 240);
      // Reduce V2 speed so Target #1 and Targets #2..#6 land across separate ticks for mid-flight save/load
      s.turret.spec = { ...s.turret.spec, projectileSpeed: 600 };
      return s;
    };

    const live = makeColumnSim();
    const twin = makeColumnSim();
    live.turret.fireCooldown = 0;
    twin.turret.fireCooldown = 0;

    const liveHits: HitEvent[] = [];
    const twinHits: HitEvent[] = [];
    let restored: SimState | null = null;
    const restoredHits: HitEvent[] = [];

    liveHits.push(...getHits(stepSim(live, { aimX: TURRET_X, aimY: 80, holdFire: true, throttleTier: 1 })));
    twinHits.push(...getHits(stepSim(twin, { aimX: TURRET_X, aimY: 80, holdFire: true, throttleTier: 1 })));

    for (let t = 0; t < 240; t += 1) {
      if (live.projectiles.length === 0 && twin.projectiles.length === 0) break;
      const lEv = stepSim(live, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
      const tEv = stepSim(twin, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 });
      liveHits.push(...getHits(lEv));
      twinHits.push(...getHits(tEv));
      if (restored !== null) {
        restoredHits.push(
          ...getHits(stepSim(restored, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 })),
        );
      } else if (
        live.expansionMods?.filamentLastVolleyId === 2 &&
        live.projectiles.length > 0 &&
        liveHits.length < 6
      ) {
        // Snapshot mid-flight AFTER Target #1 committed V2 and BEFORE remaining pierced targets!
        restored = JSON.parse(JSON.stringify(live)) as SimState;
        restoredHits.push(...liveHits);
      }
    }

    expect(restored, 'captured mid-flight snapshot after Target #1 commit').not.toBeNull();
    expect(liveHits.length).toBe(6);
    expect(restoredHits.length).toBe(6);
    for (let i = 0; i < 6; i += 1) {
      expect(liveHits[i]!.damage).toBeCloseTo(100 * sameSpotMult, 2);
      expect(restoredHits[i]!.damage).toBeCloseTo(liveHits[i]!.damage, 6);
    }
    expect(hashSimState(restored!)).toBe(hashSimState(live));
    expect(hashSimState(twin)).toBe(hashSimState(live));
  });
});

// ===========================================================================
// 2. R159-1 [P1] — #12 long_range_acceleration + #33 terminal_execution far-to-mid
// ===========================================================================
describe('Core Slice AS (R159-1 [P1]) — #12 + #33 preserves +farPierceBonus across far-to-mid trajectories', () => {
  const farThreshold = SNIPER_12_EFF.farThreshold;
  const farDmgMult = SNIPER_12_EFF.farDamageMultiplier;
  const liveFarPierceBonus = SNIPER_12_EFF.farPierceBonus ?? 0;
  const termMult = TERMINAL_33_EFF.terminalDamageMultiplier;
  const killPierceRefund = TERMINAL_33_EFF.killPierceRefund;
  const reqStacks = RESONANCE_37_EFF.requiredStacks;
  const anchorRadiusRoad = RESONANCE_37_EFF.anchorRadiusRoadUnits;
  const offAnchorMult = RESONANCE_37_EFF.offAnchorDamageMultiplier;

  it('R159-1a: far-to-mid trajectory (lateral far graze -> center mid terminal, AND #28 guardrail bankshot far -> mid) preserves #12 +farPierceBonus with #33', () => {
    expect(liveFarPierceBonus, 'precondition: live #12 has farPierceBonus >= 1').toBeGreaterThanOrEqual(1);
    const detSniper = cloneSniperCard('test-as-sniper-det', {
      farCritChanceBonus: 0,
      farPierceBonus: liveFarPierceBonus,
    });
    const pool = [...FULL_POOL, detSniper];

    // Part 1: Real straight-line trajectory at live farThreshold (650u):
    // Enemy 1 center is laterally offset in FAR zone (> farThreshold) with larger radius so swept ray hits it FIRST;
    // Enemy 2 center is dead-center in MID zone (<= farThreshold), hit SECOND with pierceLeft === 0;
    // Enemy 3 stands behind Enemy 2 and MUST be hit by #12's +farPierceBonus follow-through!
    const farWorldDist = farThreshold * ROAD_TO_WORLD_SCALE;
    const midY = Math.ceil(TURRET_Y - farWorldDist + 4); // ~4px closer than farThreshold -> strictly MID
    const farOffsetX = 36;
    const farY = Math.floor(
      TURRET_Y - Math.sqrt(Math.max(1, (farWorldDist + 4) ** 2 - farOffsetX ** 2)),
    );
    const dist1Road = Math.hypot(farOffsetX, TURRET_Y - farY) / ROAD_TO_WORLD_SCALE;
    const dist2Road = (TURRET_Y - midY) / ROAD_TO_WORLD_SCALE;
    expect(dist1Road, 'Enemy 1 center strictly > farThreshold').toBeGreaterThan(farThreshold);
    expect(dist2Road, 'Enemy 2 center strictly <= farThreshold').toBeLessThanOrEqual(farThreshold);

    for (const turretId of ['ridgebreaker', 'ashlance'] as const) {
      const baseDmg = 100;
      const critMult = 2.0;

      // Control: #12 alone with starting pierceLeft = 1 hits 1 + 1 + farPierceBonus targets
      const sAlone = createArenaState(
        15901,
        turretId,
        { damage: baseDmg, pierce: 1, critChance: 0, critMultiplier: critMult, pierceDamageRamp: 0, range: 1_400 },
        [detSniper],
      );
      sAlone.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(sAlone, detSniper.id, pool)).toBe(true);
      injectAsher(sAlone, { x: TURRET_X + farOffsetX, y: farY, radius: 42, hp: 50_000 });
      injectAsher(sAlone, { x: TURRET_X, y: midY, radius: 12, hp: 50_000 });
      injectAsher(sAlone, { x: TURRET_X, y: midY - 65, radius: 14, hp: 50_000 });
      const aloneHits = getHits(fireAndDrain(sAlone, TURRET_X, 80, 120));
      expect(aloneHits.length, `${turretId} control #12 alone hits 3 targets`).toBe(2 + liveFarPierceBonus);

      // Subject: #12 + #33 with pierce: 2 (#33 initialPierceDelta=-1 => starting pierceLeft = 1)
      const sBoth = createArenaState(
        15902,
        turretId,
        { damage: baseDmg, pierce: 2, critChance: 0, critMultiplier: critMult, pierceDamageRamp: 0, range: 1_400 },
        [detSniper],
      );
      sBoth.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(sBoth, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(sBoth, detSniper.id, pool)).toBe(true);
      const e1 = injectAsher(sBoth, { x: TURRET_X + farOffsetX, y: farY, radius: 42, hp: 50_000 });
      const e2 = injectAsher(sBoth, { x: TURRET_X, y: midY, radius: 12, hp: 50_000 });
      const e3 = injectAsher(sBoth, { x: TURRET_X, y: midY - 65, radius: 14, hp: 50_000 });
      const e4 = injectAsher(sBoth, { x: TURRET_X, y: midY - 130, radius: 14, hp: 50_000 });

      const bothHits = getHits(fireAndDrain(sBoth, TURRET_X, 80, 120));
      expect(
        bothHits.length,
        `${turretId} #12+#33 far-to-mid must NOT drop #12 +farPierceBonus`,
      ).toBe(2 + liveFarPierceBonus);
      expect(bothHits[0]!.targetId).toBe(e1.id);
      expect(bothHits[0]!.isCrit).toBe(false);
      expect(bothHits[0]!.damage).toBeCloseTo(baseDmg * farDmgMult, 2);

      expect(bothHits[1]!.targetId).toBe(e2.id);
      expect(bothHits[1]!.isCrit, `${turretId} Hit 2 mid-zone terminal gets #33 guaranteed crit`).toBe(true);
      expect(bothHits[1]!.damage).toBeCloseTo(baseDmg * termMult * critMult, 2);

      expect(bothHits[2]!.targetId).toBe(e3.id);
      expect(
        bothHits[2]!.isCrit,
        `${turretId} Hit 3 #12 follow-through must NOT double-dip #33 terminal crit`,
      ).toBe(false);
      expect(e4.hp, `${turretId} target #4 beyond farPierceBonus stays untouched`).toBe(50_000);
    }

    // Part 2: Real #28 guardrail bankshot far -> mid trajectory (shallow angle bounces back closer to turret center)
    const bankSniper = cloneSniperCard('test-as-sniper-bank', {
      farThreshold: 300,
      farCritChanceBonus: 0,
      farPierceBonus: 1,
    });
    const bankPool = [...FULL_POOL, bankSniper];
    const sBank = createArenaState(
      15903,
      'ridgebreaker',
      { damage: 100, pierce: 2, critChance: 0, critMultiplier: 2.0, pierceDamageRamp: 0, range: 1_600, projectileSpeed: 900 },
      [bankSniper],
    );
    sBank.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sBank, 'ballistics-terminal-execution', bankPool)).toBe(true);
    expect(applyUpgradeCard(sBank, bankSniper.id, bankPool)).toBe(true);
    expect(applyUpgradeCard(sBank, 'ballistics-guardrail-bankshot', bankPool)).toBe(true);

    // Shallow aim right-upward: hits b1 at (472, 745) (distRoad = 309.9u > 300u), bounces off wall x=490 around y=735,
    // then reflects UP-LEFT through b2 at (370, 667) (distRoad = 290.6u <= 300u) and b3 at (280, 616)!
    const aimX = 490;
    const aimY = 735;
    const b1 = injectAsher(sBank, { x: 472, y: 745, radius: 16, hp: 50_000 });
    expect(Math.hypot(b1.x - TURRET_X, b1.y - TURRET_Y) / ROAD_TO_WORLD_SCALE).toBeGreaterThan(300);
    const b2 = injectAsher(sBank, { x: 370, y: 667, radius: 18, hp: 50_000 });
    expect(Math.hypot(b2.x - TURRET_X, b2.y - TURRET_Y) / ROAD_TO_WORLD_SCALE).toBeLessThanOrEqual(300);
    const b3 = injectAsher(sBank, { x: 280, y: 616, radius: 18, hp: 50_000 });

    const bankHits = getHits(fireAndDrain(sBank, aimX, aimY, 160));
    expect(bankHits.map((h) => h.targetId), '#28 bankshot far->mid hits b1, b2, and #12 follow-through b3').toEqual([
      b1.id,
      b2.id,
      b3.id,
    ]);
    expect(bankHits[1]!.isCrit).toBe(true);
    expect(bankHits[2]!.isCrit).toBe(false);
  });

  it('R159-1b: far-zone Hit 1 + mid-zone exhausted-terminal (isLinearTerminal===false) & #33 kill-refund path & #37 crater preservation', () => {
    const detSniper = cloneSniperCard('test-as-sniper-1b', {
      farCritChanceBonus: 0,
      farPierceBonus: 1,
    });
    const pool = [...FULL_POOL, detSniper];
    const farWorldDist = farThreshold * ROAD_TO_WORLD_SCALE;
    const midY = Math.ceil(TURRET_Y - farWorldDist + 4);
    const farOffsetX = 36;
    const farY = Math.floor(
      TURRET_Y - Math.sqrt(Math.max(1, (farWorldDist + 4) ** 2 - farOffsetX ** 2)),
    );

    // Subcase 1: Hit 1 in FAR zone with pierceLeft=0 KILLS -> #33 refunds +killPierceRefund (farPierceGranted stays false, farZoneHitQualified=true!).
    // Then projectile moves into MID zone and hits until pierceLeft===0 -> #12 +1 farPierceBonus MUST still fire!
    const sKillRefund = createArenaState(
      15911,
      'ridgebreaker',
      { damage: 100, pierce: 1, critChance: 0, critMultiplier: 2.0, pierceDamageRamp: 0, range: 1_600 },
      [detSniper],
    );
    sKillRefund.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sKillRefund, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sKillRefund, detSniper.id, pool)).toBe(true);
    // Inject a wall-bounced inward projectile starting in FAR zone with pierceLeft=0 moving left-down toward MID zone
    const kr1 = injectAsher(sKillRefund, { x: 465, y: 365, radius: 14, hp: 50, maxHp: 50 }); // FAR (>650u), DIES -> #33 refund (+killPierceRefund)
    expect(Math.hypot(kr1.x - TURRET_X, kr1.y - TURRET_Y) / ROAD_TO_WORLD_SCALE).toBeGreaterThan(farThreshold);
    const midTargets: Asher[] = [];
    for (let i = 0; i < killPierceRefund + 1; i += 1) {
      const m = injectAsher(sKillRefund, {
        x: 340 - i * 45,
        y: 430 + i * 25,
        radius: 16,
        hp: 50_000,
      });
      expect(Math.hypot(m.x - TURRET_X, m.y - TURRET_Y) / ROAD_TO_WORLD_SCALE).toBeLessThanOrEqual(farThreshold);
      midTargets.push(m);
    }
    const dirX = midTargets[0]!.x - kr1.x;
    const dirY = midTargets[0]!.y - kr1.y;
    const norm = Math.hypot(dirX, dirY);
    const speed = 900;
    // Align all midTargets strictly along the ray from kr1
    for (let i = 0; i < midTargets.length; i += 1) {
      midTargets[i]!.x = kr1.x + (dirX / norm) * (100 + i * 55);
      midTargets[i]!.y = kr1.y + (dirY / norm) * (100 + i * 55);
      expect(
        Math.hypot(midTargets[i]!.x - TURRET_X, midTargets[i]!.y - TURRET_Y) / ROAD_TO_WORLD_SCALE,
      ).toBeLessThanOrEqual(farThreshold);
    }
    sKillRefund.projectiles.push(
      makeTestProjectile({
        x: kr1.x - (dirX / norm) * 20,
        y: kr1.y - (dirY / norm) * 20,
        prevX: kr1.x - (dirX / norm) * 20,
        prevY: kr1.y - (dirY / norm) * 20,
        vx: (dirX / norm) * speed,
        vy: (dirY / norm) * speed,
        pierceLeft: 0,
        maxRange: 1_500,
        traveledDist: 0,
      }),
    );
    const krEvents: SimEvent[] = [];
    for (let t = 0; t < 120 && sKillRefund.projectiles.length > 0; t += 1) {
      krEvents.push(...stepSim(sKillRefund, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 }));
    }
    const krHits = getHits(krEvents);
    expect(
      krHits.length,
      'far terminal kill-refund + mid-zone pierce exhaustion must still grant #12 +1 farPierceBonus',
    ).toBe(1 + killPierceRefund + 1);
    expect(kr1.hp).toBe(0);
    expect(krHits[0]!.isCrit).toBe(true);
    expect(krHits[killPierceRefund]!.isCrit, 'earned terminal #2 after #33 kill refund').toBe(true);
    expect(krHits[killPierceRefund + 1]!.isCrit, '#12 follow-through hit is non-terminal').toBe(false);

    // Subcase 2: isLinearTerminal === false on mid-zone pierceLeft === 0 hit (terminalExecutionsUsed already spent)
    // MUST still fire #12 +1 farPierceBonus when farZoneHitQualified === true!
    const sSpentTerm = createArenaState(
      15912,
      'ridgebreaker',
      { damage: 100, pierce: 2, critChance: 0, critMultiplier: 2.0, pierceDamageRamp: 0, range: 1_600 },
      [detSniper],
    );
    sSpentTerm.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sSpentTerm, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sSpentTerm, detSniper.id, pool)).toBe(true);
    const st1 = injectAsher(sSpentTerm, { x: TURRET_X + farOffsetX, y: farY, radius: 42, hp: 50_000 });
    const st2 = injectAsher(sSpentTerm, { x: TURRET_X, y: midY, radius: 12, hp: 50_000 });
    const st3 = injectAsher(sSpentTerm, { x: TURRET_X, y: midY - 65, radius: 14, hp: 50_000 });
    sSpentTerm.projectiles.push(
      makeTestProjectile({
        x: TURRET_X,
        y: midY + 90,
        prevX: TURRET_X,
        prevY: midY + 90,
        vx: 0,
        vy: -1_000,
        pierceLeft: 1,
        terminalExecutionsUsed: 1, // terminal budget already spent -> isLinearTerminal === false on st2!
        terminalRefundsUsed: 0,
        maxRange: 1_400,
        traveledDist: 0,
      }),
    );
    const stEvents: SimEvent[] = [];
    for (let t = 0; t < 120 && sSpentTerm.projectiles.length > 0; t += 1) {
      stEvents.push(...stepSim(sSpentTerm, { aimX: TURRET_X, aimY: 80, holdFire: false, throttleTier: 1 }));
    }
    const stHits = getHits(stEvents);
    expect(
      stHits.map((h) => h.targetId),
      'mid-zone pierceLeft===0 with isLinearTerminal===false must STILL grant #12 +1 farPierceBonus to reach st3',
    ).toEqual([st1.id, st2.id, st3.id]);
    expect(stHits[1]!.isCrit).toBe(false);
    expect(stHits[2]!.isCrit).toBe(false);

    // Subcase 3: #12 + #33 + #37 Resonance Crater preservation when far-to-mid willGrantTerminalFarPierce continues into Boss!
    const sCrater = createArenaState(
      15913,
      'ridgebreaker',
      { damage: 100, pierce: 2, critChance: 0, critMultiplier: 2.0, pierceDamageRamp: 0, range: 1_600, projectileSpeed: 900 },
      [detSniper],
    );
    sCrater.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sCrater, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sCrater, detSniper.id, pool)).toBe(true);
    expect(applyUpgradeCard(sCrater, 'ballistics-resonance-crater', pool)).toBe(true);
    const bossY = midY - Math.ceil(anchorRadiusRoad * ROAD_TO_WORLD_SCALE) - 50;
    const boss = injectAsher(sCrater, {
      x: TURRET_X,
      y: bossY,
      hp: 50_000,
      isBoss: true,
      entranceComplete: true,
    });
    for (let i = 0; i < reqStacks - 1; i += 1) {
      fireAndDrain(sCrater, TURRET_X, 80, 120);
    }
    expect(sCrater.expansionMods?.resonanceAnchorStacks).toBe(reqStacks - 1);

    // Put far blocker (pierceLeft=1->0) + mid blocker (pierceLeft=0, willGrantTerminalFarPierce=true!) in front of Boss
    injectAsher(sCrater, { x: TURRET_X + farOffsetX, y: farY, radius: 42, hp: 50_000 });
    injectAsher(sCrater, { x: TURRET_X, y: midY, radius: 12, hp: 50_000 });
    const cEvents = fireAndDrain(sCrater, TURRET_X, 80, 160);
    const cHits = getHits(cEvents);
    const bossHit = cHits.find((h) => h.targetId === boss.id);
    const craters = cEvents.filter((e) => e.type === 'resonance_crater');
    expect(bossHit, '#12+#33 far-to-mid follow-through reaches Boss').toBeDefined();
    expect(bossHit!.damage, 'Boss takes full anchored far damage (no off-anchor penalty)').toBeCloseTo(
      100 * farDmgMult,
      2,
    );
    expect(bossHit!.damage).toBeGreaterThan(100 * farDmgMult * offAnchorMult + 1);
    expect(craters.length, '#37 detonates 3-stack resonance_crater on Boss').toBe(1);
  });

  it('R159-1c: shield block & #08 ricochet stay blocked, hashSimState tracks farZoneHitQualified, and mid-flight JSON round-trip is bit-exact', () => {
    const detSniper = cloneSniperCard('test-as-sniper-1c', {
      farCritChanceBonus: 0,
      farPierceBonus: 1,
    });
    const pool = [...FULL_POOL, detSniper];
    const farWorldDist = farThreshold * ROAD_TO_WORLD_SCALE;
    const midY = Math.ceil(TURRET_Y - farWorldDist + 4);
    const farOffsetX = 36;
    const farY = Math.floor(
      TURRET_Y - Math.sqrt(Math.max(1, (farWorldDist + 4) ** 2 - farOffsetX ** 2)),
    );

    // 1. Tower shield on far Hit 1 blocks pierce & never sets farZoneHitQualified
    const sShield1 = createArenaState(
      15921,
      'ridgebreaker',
      { damage: 100, pierce: 2, critChance: 0, pierceDamageRamp: 0, range: 1_400 },
      [detSniper],
    );
    expect(applyUpgradeCard(sShield1, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sShield1, detSniper.id, pool)).toBe(true);
    injectAsher(sShield1, {
      x: TURRET_X + farOffsetX,
      y: farY,
      radius: 42,
      hp: 50_000,
      shield: 500,
      maxShield: 500,
      shieldBlocksPierce: true,
    });
    const behind1 = injectAsher(sShield1, { x: TURRET_X, y: midY, radius: 12, hp: 50_000 });
    expect(getHits(fireAndDrain(sShield1, TURRET_X, 80, 120)).length).toBe(1);
    expect(behind1.hp).toBe(50_000);

    // 2. Tower shield on mid Hit 2 after far Hit 1 STILL blocks pierce
    const sShield2 = createArenaState(
      15922,
      'ridgebreaker',
      { damage: 100, pierce: 2, critChance: 0, pierceDamageRamp: 0, range: 1_400 },
      [detSniper],
    );
    expect(applyUpgradeCard(sShield2, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sShield2, detSniper.id, pool)).toBe(true);
    injectAsher(sShield2, { x: TURRET_X + farOffsetX, y: farY, radius: 42, hp: 50_000 });
    injectAsher(sShield2, {
      x: TURRET_X,
      y: midY,
      radius: 12,
      hp: 50_000,
      shield: 500,
      maxShield: 500,
      shieldBlocksPierce: true,
    });
    const behind2 = injectAsher(sShield2, { x: TURRET_X, y: midY - 65, radius: 14, hp: 50_000 });
    expect(getHits(fireAndDrain(sShield2, TURRET_X, 80, 120)).length).toBe(2);
    expect(behind2.hp).toBe(50_000);

    // 3. hashSimState sensitivity on farZoneHitQualified + zero drift when unset
    const sHashA = createArenaState(15923, 'ridgebreaker');
    const sHashB = createArenaState(15923, 'ridgebreaker');
    sHashA.projectiles.push(makeTestProjectile({ id: 77_001 }));
    sHashB.projectiles.push(makeTestProjectile({ id: 77_001, farZoneHitQualified: false }));
    expect(hashSimState(sHashA), 'unset vs false must hash identically (zero drift)').toBe(hashSimState(sHashB));
    sHashB.projectiles[0]!.farZoneHitQualified = true;
    expect(hashSimState(sHashA), 'farZoneHitQualified=true must change hashSimState').not.toBe(
      hashSimState(sHashB),
    );

    // 4. Mid-flight JSON save/load between Hit 1 (far) and Hit 2 (mid)
    const makeRtSim = () => {
      const s = createArenaState(
        15924,
        'ridgebreaker',
        { damage: 100, pierce: 2, critChance: 0, critMultiplier: 2.0, pierceDamageRamp: 0, projectileSpeed: 600, range: 1_600 },
        [detSniper],
      );
      s.cardMods.baseArmorShred = 0;
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
      expect(applyUpgradeCard(s, detSniper.id, pool)).toBe(true);
      // Use a bankshot-like slower spaced flight: put e1 in FAR zone (y=farY, r=42) and e2/e3 further up in MID zone?
      // Better: inject a slow inward projectile from FAR zone through e1 (far) -> e2 (mid) -> e3 (mid) so e1 and e2 occur on different ticks!
      const e1 = injectAsher(s, { x: 465, y: 365, radius: 14, hp: 50_000 });
      const e2 = injectAsher(s, { x: 355, y: 425, radius: 14, hp: 50_000 });
      const dx = e2.x - e1.x;
      const dy = e2.y - e1.y;
      const len = Math.hypot(dx, dy);
      const e3 = injectAsher(s, {
        x: e1.x + (dx / len) * 220,
        y: e1.y + (dy / len) * 220,
        radius: 14,
        hp: 50_000,
      });
      expect(Math.hypot(e1.x - TURRET_X, e1.y - TURRET_Y) / ROAD_TO_WORLD_SCALE).toBeGreaterThan(farThreshold);
      expect(Math.hypot(e2.x - TURRET_X, e2.y - TURRET_Y) / ROAD_TO_WORLD_SCALE).toBeLessThanOrEqual(farThreshold);
      expect(Math.hypot(e3.x - TURRET_X, e3.y - TURRET_Y) / ROAD_TO_WORLD_SCALE).toBeLessThanOrEqual(farThreshold);
      s.projectiles.push(
        makeTestProjectile({
          x: e1.x - (dx / len) * 18,
          y: e1.y - (dy / len) * 18,
          prevX: e1.x - (dx / len) * 18,
          prevY: e1.y - (dy / len) * 18,
          vx: (dx / len) * 480,
          vy: (dy / len) * 480,
          pierceLeft: 1,
          maxRange: 1_400,
          traveledDist: 0,
        }),
      );
      return { s, ids: [e1.id, e2.id, e3.id] as const };
    };

    const { s: liveRt, ids } = makeRtSim();
    const { s: twinRt } = makeRtSim();
    let restoredRt: SimState | null = null;
    const liveRtHits: HitEvent[] = [];
    const restoredRtHits: HitEvent[] = [];

    for (let t = 0; t < 120; t += 1) {
      if (liveRt.projectiles.length === 0 && twinRt.projectiles.length === 0) break;
      const lEv = stepSim(liveRt, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
      stepSim(twinRt, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
      liveRtHits.push(...getHits(lEv));
      if (restoredRt !== null) {
        restoredRtHits.push(
          ...getHits(stepSim(restoredRt, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 })),
        );
      } else if (liveRtHits.length === 1 && liveRt.projectiles.length > 0) {
        expect(liveRt.projectiles[0]!.farZoneHitQualified).toBe(true);
        restoredRt = JSON.parse(JSON.stringify(liveRt)) as SimState;
        restoredRtHits.push(...liveRtHits);
      }
    }

    expect(restoredRt, 'captured mid-flight snapshot with farZoneHitQualified=true').not.toBeNull();
    expect(liveRtHits.map((h) => h.targetId)).toEqual([...ids]);
    expect(restoredRtHits.map((h) => h.targetId)).toEqual([...ids]);
    expect(hashSimState(restoredRt!)).toBe(hashSimState(liveRt));
    expect(hashSimState(twinRt)).toBe(hashSimState(liveRt));
  });
});

// ===========================================================================
// 3. R159-2 [P1] — slag_mine_stake NaN bypass & testSegmentCircle / arc_pylon hardening
// ===========================================================================
describe('Core Slice AS (R159-2 [P1]) — fail-closed hardening on testSegmentCircle, slag_mine_stake, and arc_pylon', () => {
  const noopCallbacks = { applyDamage: () => {} };

  it('R159-2a: slag_mine_stake fails closed on NaN/Inf timers, NaN/Inf coords, negative/NaN/Inf radii, and NaN maxSegmentT in segment, hover, mortar, and tick step', () => {
    const makeSlagState = (seed: number) => {
      const s = createArenaState(seed, 'ridgebreaker');
      expect(applyUpgradeCard(s, 'ballistics-slag-mine-stake', FULL_POOL)).toBe(true);
      injectAsher(s, { x: TURRET_X, y: 470, hp: 5_000 });
      return s;
    };

    const corruptedStakes: ReadonlyArray<{ readonly label: string; readonly stake: Partial<DeployableEntity> }> = [
      { label: 'NaN remainingTicks', stake: { remainingTicks: Number.NaN } },
      { label: '-Infinity remainingTicks', stake: { remainingTicks: Number.NEGATIVE_INFINITY } },
      { label: 'zero remainingTicks', stake: { remainingTicks: 0 } },
      { label: 'NaN actionCooldownTicks', stake: { actionCooldownTicks: Number.NaN } },
      { label: '+Infinity actionCooldownTicks', stake: { actionCooldownTicks: Number.POSITIVE_INFINITY } },
      { label: '-Infinity actionCooldownTicks', stake: { actionCooldownTicks: Number.NEGATIVE_INFINITY } },
      { label: 'negative stake radius (-60)', stake: { radius: -60, x: TURRET_X + 35 } },
      { label: 'NaN stake radius', stake: { radius: Number.NaN } },
      { label: '+Infinity stake radius', stake: { radius: Number.POSITIVE_INFINITY, x: TURRET_X + 300 } },
      { label: 'NaN stake x', stake: { x: Number.NaN } },
      { label: 'NaN stake y', stake: { y: Number.NaN } },
      { label: '+Infinity stake x', stake: { x: Number.POSITIVE_INFINITY } },
    ];

    for (const c of corruptedStakes) {
      // Segment sweep path
      const sSeg = makeSlagState(15950);
      sSeg.deployables.push(makeStakeDeployable(c.stake));
      const pSeg = makeTestProjectile({ prevX: TURRET_X, prevY: 520, x: TURRET_X, y: 420, pierceLeft: 0 });
      const segEvents: SimEvent[] = [];
      expect(
        peekEarliestProjectileSlagMineMetricExpansion(sSeg, pSeg),
        `peek segment [${c.label}] must return +Infinity`,
      ).toBe(Number.POSITIVE_INFINITY);
      expect(
        checkProjectileSlagMineDetonationExpansion(sSeg, pSeg, segEvents, noopCallbacks),
        `check segment [${c.label}] must return 'none'`,
      ).toBe('none');
      expect(segEvents.length, `segment [${c.label}] spawns 0 events`).toBe(0);
      expect(pSeg.hasDetonatedSlagMine).toBeUndefined();
      expect(pSeg.pierceLeft).toBe(0);
      expect(sSeg.deployables.length).toBe(1);

      // Hover circle (overrideCircleRadius) path
      const sHov = makeSlagState(15951);
      sHov.deployables.push(makeStakeDeployable(c.stake));
      const pHov = makeTestProjectile({ prevX: TURRET_X, prevY: 470, x: TURRET_X, y: 470, pierceLeft: 0 });
      const hovEvents: SimEvent[] = [];
      expect(
        peekEarliestProjectileSlagMineMetricExpansion(sHov, pHov, 18),
        `peek hover [${c.label}] must return +Infinity`,
      ).toBe(Number.POSITIVE_INFINITY);
      expect(
        checkProjectileSlagMineDetonationExpansion(sHov, pHov, hovEvents, noopCallbacks, 18),
        `check hover [${c.label}] must return 'none'`,
      ).toBe('none');
      expect(hovEvents.length, `hover [${c.label}] spawns 0 events`).toBe(0);
      expect(pHov.hasDetonatedSlagMine).toBeUndefined();

      // Mortar path
      const sMort = makeSlagState(15952);
      sMort.deployables.push(makeStakeDeployable(c.stake));
      const mortEvents: SimEvent[] = [];
      expect(
        peekEarliestMortarSlagMineDistSqExpansion(sMort, TURRET_X, 470, 60),
        `peek mortar [${c.label}] must return +Infinity`,
      ).toBe(Number.POSITIVE_INFINITY);
      checkMortarSlagMineDetonationExpansion(sMort, TURRET_X, 470, 60, mortEvents, noopCallbacks);
      expect(mortEvents.length, `mortar [${c.label}] spawns 0 events`).toBe(0);
    }

    // Corrupted projectile radius / overrideCircleRadius / coords / maxSegmentT against a VALID armed stake
    const badProjCases: ReadonlyArray<{
      readonly label: string;
      readonly proj: Partial<Projectile>;
      readonly overrideR?: number;
      readonly maxT?: number;
    }> = [
      { label: 'negative proj.radius (-60)', proj: { radius: -60, prevX: TURRET_X + 30, x: TURRET_X + 30 } },
      { label: 'NaN proj.radius', proj: { radius: Number.NaN } },
      { label: '+Infinity proj.radius', proj: { radius: Number.POSITIVE_INFINITY } },
      { label: 'negative overrideCircleRadius (-60)', proj: { x: TURRET_X + 30, y: 470 }, overrideR: -60 },
      { label: 'NaN overrideCircleRadius', proj: { x: TURRET_X, y: 470 }, overrideR: Number.NaN },
      { label: '+Infinity overrideCircleRadius', proj: { x: TURRET_X + 300, y: 470 }, overrideR: Number.POSITIVE_INFINITY },
      { label: 'NaN proj.x in segment', proj: { x: Number.NaN } },
      { label: 'NaN proj.prevY in segment', proj: { prevY: Number.NaN } },
      { label: 'NaN proj.x in hover', proj: { x: Number.NaN, y: 470 }, overrideR: 20 },
      { label: 'NaN maxSegmentT', proj: {}, maxT: Number.NaN },
      { label: 'NaN maxSegmentT in hover', proj: { x: TURRET_X, y: 470 }, overrideR: 20, maxT: Number.NaN },
    ];

    for (const bp of badProjCases) {
      const s = makeSlagState(15953);
      s.deployables.push(makeStakeDeployable({ x: TURRET_X, y: 470, radius: 14 }));
      const p = makeTestProjectile(bp.proj);
      const evs: SimEvent[] = [];
      expect(
        peekEarliestProjectileSlagMineMetricExpansion(s, p, bp.overrideR, bp.maxT),
        `peek bad proj [${bp.label}] must return +Infinity`,
      ).toBe(Number.POSITIVE_INFINITY);
      expect(
        checkProjectileSlagMineDetonationExpansion(s, p, evs, noopCallbacks, bp.overrideR, bp.maxT),
        `check bad proj [${bp.label}] must return 'none'`,
      ).toBe('none');
      expect(evs.length).toBe(0);
    }

    // Corrupted stake alongside a valid stake: zero scratch poisoning, valid stake detonates cleanly!
    const sMix = makeSlagState(15954);
    sMix.deployables.push(makeStakeDeployable({ id: 80_100, x: Number.NaN, y: 490, radius: 14 }));
    sMix.deployables.push(makeStakeDeployable({ id: 80_101, x: TURRET_X + 35, y: 490, radius: -60 }));
    sMix.deployables.push(makeStakeDeployable({ id: 80_102, x: TURRET_X, y: 460, radius: 14 }));
    const pMix = makeTestProjectile({ prevX: TURRET_X, prevY: 520, x: TURRET_X, y: 420, pierceLeft: 2 });
    const mixEvents: SimEvent[] = [];
    const mixMetric = peekEarliestProjectileSlagMineMetricExpansion(sMix, pMix);
    expect(Number.isFinite(mixMetric) && mixMetric >= 0 && mixMetric <= 1).toBe(true);
    expect(checkProjectileSlagMineDetonationExpansion(sMix, pMix, mixEvents, noopCallbacks)).toBe('detonated');
    expect(mixEvents.some((e) => e.type === 'slag_mine_detonate' && e.deployableId === 80_102)).toBe(true);

    // Tick-step hardening: NaN remainingTicks stake expires immediately (not immortal), NaN actionCooldownTicks does NOT proximity-detonate!
    const sStep = makeSlagState(15955);
    sStep.tick = 10;
    sStep.deployables.push(
      makeStakeDeployable({ id: 80_201, remainingTicks: Number.NaN, actionCooldownTicks: 0, createdAtTick: 1 }),
    );
    sStep.deployables.push(
      makeStakeDeployable({ id: 80_202, remainingTicks: 100, actionCooldownTicks: Number.NaN, createdAtTick: 1 }),
    );
    const stepEvs = stepSim(sStep, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
    expect(stepEvs.filter((e) => e.type === 'slag_mine_detonate').length).toBe(0);
    expect(
      sStep.deployables.some((d) => d.id === 80_201),
      'NaN remainingTicks stake must expire rather than stay immortal',
    ).toBe(false);
    expect(
      sStep.deployables.some((d) => d.id === 80_202),
      'NaN actionCooldownTicks stake must not proximity-detonate',
    ).toBe(true);
  });

  it('R159-2b: arc_pylon fails closed on negative/NaN/Inf radii, NaN/Inf coords, NaN/-Inf cooldowns, and NaN maxSegmentT across segment, hover, and mortar', () => {
    const makePylonState = (seed: number) => {
      const s = createArenaState(seed, 'ridgebreaker');
      expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon', FULL_POOL)).toBe(true);
      injectAsher(s, { x: TURRET_X, y: 470, hp: 5_000 });
      return s;
    };

    const corruptedPylons: ReadonlyArray<{ readonly label: string; readonly pylon: Partial<DeployableEntity> }> = [
      { label: 'NaN remainingTicks', pylon: { remainingTicks: Number.NaN, permanent: false } },
      { label: 'NaN relayCooldownTicks', pylon: { relayCooldownTicks: Number.NaN } },
      { label: '-Infinity relayCooldownTicks', pylon: { relayCooldownTicks: Number.NEGATIVE_INFINITY } },
      { label: 'negative pylon radius (-60)', pylon: { radius: -60, x: TURRET_X + 35 } },
      { label: 'NaN pylon radius', pylon: { radius: Number.NaN } },
      { label: '+Infinity pylon radius', pylon: { radius: Number.POSITIVE_INFINITY, x: TURRET_X + 300 } },
      { label: 'NaN pylon x', pylon: { x: Number.NaN } },
      { label: 'NaN pylon y', pylon: { y: Number.NaN } },
    ];

    for (const c of corruptedPylons) {
      // Segment
      const sSeg = makePylonState(15960);
      sSeg.deployables.push(makePylonDeployable(c.pylon));
      const pSeg = makeTestProjectile({ prevX: TURRET_X, prevY: 520, x: TURRET_X, y: 420 });
      const segEvents: SimEvent[] = [];
      expect(
        peekEarliestProjectilePylonMetricExpansion(sSeg, pSeg),
        `pylon peek segment [${c.label}] must return +Infinity`,
      ).toBe(Number.POSITIVE_INFINITY);
      expect(
        checkProjectilePylonRelayExpansion(sSeg, pSeg, segEvents, noopCallbacks),
        `pylon check segment [${c.label}] must return 'none'`,
      ).toBe('none');
      expect(segEvents.length).toBe(0);

      // Hover
      const sHov = makePylonState(15961);
      sHov.deployables.push(makePylonDeployable(c.pylon));
      const pHov = makeTestProjectile({ prevX: TURRET_X, prevY: 470, x: TURRET_X, y: 470 });
      const hovEvents: SimEvent[] = [];
      expect(
        peekEarliestProjectilePylonMetricExpansion(sHov, pHov, 18),
        `pylon peek hover [${c.label}] must return +Infinity`,
      ).toBe(Number.POSITIVE_INFINITY);
      expect(
        checkProjectilePylonRelayExpansion(sHov, pHov, hovEvents, noopCallbacks, 18),
        `pylon check hover [${c.label}] must return 'none'`,
      ).toBe('none');
      expect(hovEvents.length).toBe(0);

      // Mortar
      const sMort = makePylonState(15962);
      sMort.deployables.push(makePylonDeployable(c.pylon));
      const mortEvents: SimEvent[] = [];
      expect(
        peekEarliestMortarPylonDistSqExpansion(sMort, TURRET_X, 470, 60),
        `pylon peek mortar [${c.label}] must return +Infinity`,
      ).toBe(Number.POSITIVE_INFINITY);
      checkMortarPylonRelayExpansion(sMort, TURRET_X, 470, 60, 100, mortEvents, noopCallbacks);
      expect(mortEvents.length).toBe(0);
    }

    // Bad projectile radius / overrideCircleRadius / NaN maxSegmentT / -Infinity global cooldown against valid pylon
    const sNegProj = makePylonState(15963);
    sNegProj.deployables.push(makePylonDeployable({ x: TURRET_X, y: 470, radius: 16 }));
    const negProj = makeTestProjectile({ radius: -60, prevX: TURRET_X + 30, x: TURRET_X + 30 });
    expect(peekEarliestProjectilePylonMetricExpansion(sNegProj, negProj)).toBe(Number.POSITIVE_INFINITY);
    expect(checkProjectilePylonRelayExpansion(sNegProj, negProj, [], noopCallbacks)).toBe('none');

    const hoverNeg = makeTestProjectile({ x: TURRET_X + 30, y: 470 });
    expect(peekEarliestProjectilePylonMetricExpansion(sNegProj, hoverNeg, -60)).toBe(Number.POSITIVE_INFINITY);
    expect(checkProjectilePylonRelayExpansion(sNegProj, hoverNeg, [], noopCallbacks, -60)).toBe('none');

    const nanMaxTProj = makeTestProjectile({ prevX: TURRET_X, prevY: 520, x: TURRET_X, y: 420 });
    expect(peekEarliestProjectilePylonMetricExpansion(sNegProj, nanMaxTProj, undefined, Number.NaN)).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(
      checkProjectilePylonRelayExpansion(sNegProj, nanMaxTProj, [], noopCallbacks, undefined, Number.NaN),
    ).toBe('none');
    const nanHoverMaxTProj = makeTestProjectile({ x: TURRET_X, y: 470 });
    expect(peekEarliestProjectilePylonMetricExpansion(sNegProj, nanHoverMaxTProj, 20, Number.NaN)).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(
      checkProjectilePylonRelayExpansion(sNegProj, nanHoverMaxTProj, [], noopCallbacks, 20, Number.NaN),
    ).toBe('none');

    sNegProj.expansionMods!.pylonGlobalRelayCooldownTicks = Number.NEGATIVE_INFINITY;
    expect(peekEarliestProjectilePylonMetricExpansion(sNegProj, nanMaxTProj)).toBe(Number.POSITIVE_INFINITY);
    expect(checkProjectilePylonRelayExpansion(sNegProj, nanMaxTProj, [], noopCallbacks)).toBe('none');

    // Healthy pylon alongside corrupted pylons still relays cleanly!
    const sMix = makePylonState(15964);
    sMix.deployables.push(makePylonDeployable({ id: 81_100, x: Number.NaN, y: 490, radius: 16 }));
    sMix.deployables.push(makePylonDeployable({ id: 81_101, x: TURRET_X + 35, y: 490, radius: -60 }));
    sMix.deployables.push(makePylonDeployable({ id: 81_102, x: TURRET_X, y: 460, radius: 16 }));
    const pMix = makeTestProjectile({ prevX: TURRET_X, prevY: 520, x: TURRET_X, y: 420 });
    const mixEvents: SimEvent[] = [];
    const mixMetric = peekEarliestProjectilePylonMetricExpansion(sMix, pMix);
    expect(Number.isFinite(mixMetric) && mixMetric >= 0 && mixMetric <= 1).toBe(true);
    expect(checkProjectilePylonRelayExpansion(sMix, pMix, mixEvents, noopCallbacks)).toBe('relayed');
    expect(mixEvents.some((e) => e.type === 'arc_chain')).toBe(true);
  });
});
