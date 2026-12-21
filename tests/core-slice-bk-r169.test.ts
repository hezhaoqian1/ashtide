import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    AUTO: 0,
    CANVAS: 1,
    WEBGL: 2,
    Scale: { FIT: 1, CENTER_BOTH: 1 },
    Input: { Keyboard: { KeyCodes: new Proxy({}, { get: () => 0 }) } },
  },
}));

import { ASHLINGS } from '../src/data/enemies.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3A_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ASHER_SEPARATION_RATIO,
  HIGHWAY_LANES,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  applyUpgradeCard,
  computeHeatFlareVentCoolAmount,
  createDefaultCardModifiers,
  createSimState,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type BossAbilityEvent,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
  type TurretSpec,
} from '../src/sim/index.ts';
import { AshtideScene } from '../src/game/AshtideScene.ts';

const ROAD_MID_X = (ROAD_LEFT + ROAD_RIGHT) * 0.5;
const SPITTER_ID = (ASHLINGS.find((e) => e.archetype === 'spitter') ?? ASHLINGS[0]!).id;
const SPITTER_SPEC = makeDataAsherSpec(SPITTER_ID, 10);
const DRAGGER_SPEC = makeDataAsherSpec('ash-dragger', 10);
const MITE_SPEC = makeDataAsherSpec('ash-mite', 10);
const ALL_NON_BOSS_MOVER_SPECS = ASHLINGS.filter((e) => e.archetype !== 'spitter').map((e) =>
  makeDataAsherSpec(e.id, 10),
);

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

const REDLINE_GOV_22_CARD = ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-redline-governor')!;
const CRYO_26_CARD = BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!;
const CRYO_26_EFF = getEffect(CRYO_26_CARD, 'cryo_inversion_redline');
const IRONSPINE_DEF = TIDEBRINGER_BY_ID['tidebringer-ironspine']!;
const ASHENCROWN_DEF = TIDEBRINGER_BY_ID['tidebringer-ashencrown']!;

const CEASE_FIRE_INPUT: SimInput = {
  aimX: TURRET_X,
  aimY: 220,
  holdFire: false,
};

function mirrorX(x: number): number {
  return 2 * ROAD_MID_X - x;
}

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BK Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function createArenaState(seed: number, tide = 10): SimState {
  const state = createSimState(seed, {
    totalTides: 20,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = tide;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [];
  state.tideState.totalToSpawn = 9999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  state.nextEntityId = 1000;
  return state;
}

function injectSpitter(
  state: SimState,
  x: number,
  y: number,
  overrides: Partial<Asher> = {},
): Asher {
  const id = overrides.id ?? state.nextEntityId++;
  if (id >= state.nextEntityId) {
    state.nextEntityId = id + 1;
  }
  const stopRange = state.world.defenseLineY - y;
  const maxHp = overrides.maxHp ?? 50_000;
  const spitter: Asher = {
    id,
    kind: SPITTER_SPEC.id,
    name: SPITTER_SPEC.name,
    archetype: 'spitter',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 0,
    speed: SPITTER_SPEC.speed,
    stopRange,
    rangedAttackIntervalTicks: 999_999,
    rangedCooldownTicks: 999_999,
    radius: overrides.radius ?? SPITTER_SPEC.radius,
    hp: maxHp,
    maxHp,
    shield: 0,
    maxShield: 0,
    hardness: SPITTER_SPEC.hardness ?? 0,
    armor: SPITTER_SPEC.armor ?? 0,
    kbResist: SPITTER_SPEC.kbResist ?? 0,
    contactDamage: SPITTER_SPEC.contactDamage,
    reward: SPITTER_SPEC.reward,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(spitter);
  return spitter;
}

function injectMoverFromSpec(
  state: SimState,
  spec: ReturnType<typeof makeDataAsherSpec>,
  x: number,
  y: number,
  overrides: Partial<Asher> = {},
): Asher {
  const id = overrides.id ?? state.nextEntityId++;
  if (id >= state.nextEntityId) {
    state.nextEntityId = id + 1;
  }
  const speed = overrides.speed ?? spec.speed;
  const maxHp = overrides.maxHp ?? 50_000;
  const mover: Asher = {
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: overrides.vy ?? speed,
    speed,
    radius: overrides.radius ?? spec.radius,
    hp: maxHp,
    maxHp,
    shield: 0,
    maxShield: 0,
    hardness: spec.hardness ?? 0,
    armor: spec.armor ?? 0,
    kbResist: spec.kbResist ?? 0,
    contactDamage: spec.contactDamage,
    reward: spec.reward,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(mover);
  return mover;
}

function checkBoundsAndMinRatio(state: SimState): {
  oob: number;
  nan: number;
  minRatio: number;
} {
  const { roadLeft, roadRight, defenseLineY } = state.world;
  let oob = 0;
  let nan = 0;
  let minRatio = Number.POSITIVE_INFINITY;
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (a.hp <= 0) continue;
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
      nan += 1;
      continue;
    }
    if (
      a.x < roadLeft + a.radius - 1e-6 ||
      a.x > roadRight - a.radius + 1e-6 ||
      a.y > defenseLineY + 1e-6
    ) {
      oob += 1;
    }
    for (let j = i + 1; j < state.ashers.length; j += 1) {
      const b = state.ashers[j]!;
      if (b.hp <= 0) continue;
      const sumR = a.radius + b.radius;
      if (sumR <= 0) continue;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const r = Math.sqrt(dx * dx + dy * dy) / sumR;
      if (r < minRatio) minRatio = r;
    }
  }
  return { oob, nan, minRatio };
}

function makeBossSoloTideProvider(bossTideNumber: 5 | 20): TideProvider {
  return (tide: number): TideConfig => ({
    tide: tide === 1 ? bossTideNumber : tide,
    name: `Slice BK Boss T${bossTideNumber}`,
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: makeWardenSpec(bossTideNumber),
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [HIGHWAY_LANES[2]!],
      },
    ],
  });
}

function spawnCanonicalBossState(
  seed: number,
  bossTideNumber: 5 | 20,
  specOverrides: Partial<TurretSpec> = {},
): { readonly state: SimState; readonly boss: Asher } {
  const adapted = turretDefToCreateSimOptions(TURRET_BY_ID['ashlance']!);
  const state = createSimState(seed, {
    ...adapted,
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 1_000_000,
    upgradeCards: FULL_POOL,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      projectileSpeed: 20_000,
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 0,
      ...specOverrides,
    },
    tideProvider: makeBossSoloTideProvider(bossTideNumber),
  });
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  const boss = state.ashers.find((a) => a.isBoss);
  if (boss === undefined) {
    throw new Error(`Expected canonical Boss for T${bossTideNumber}`);
  }
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;
  boss.phaseTransitionTicks = 0;
  boss.x = TURRET_X;
  boss.y = 360;
  boss.vy = 0;
  boss.speed = 0;
  state.ashers = [boss];
  return { state, boss };
}

describe('Core Slice BK — R169-1 [P1]: Natural top-of-road staggered near-wall spitter force-balance deadlock', () => {
  it('R169-1a: exact 3 audit repros (+ right mirror of repro 1) never deadlock and clear y > 460 cleanly', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly spec: ReturnType<typeof makeDataAsherSpec>;
      readonly wx: number;
      readonly wy: number;
      readonly px: number;
      readonly py: number;
      readonly mx: number;
      readonly my: number;
      readonly ticks: number;
    }> = [
      {
        label: 'repro1-left-dragger',
        spec: DRAGGER_SPEC,
        wx: 71.1,
        wy: 420,
        px: 104.4,
        py: 392,
        mx: 77.1,
        my: 260,
        ticks: 600,
      },
      {
        label: 'repro1-right-dragger-mirror',
        spec: DRAGGER_SPEC,
        wx: mirrorX(71.1),
        wy: 420,
        px: mirrorX(104.4),
        py: 392,
        mx: mirrorX(77.1),
        my: 260,
        ticks: 600,
      },
      {
        label: 'repro2-left-mite',
        spec: MITE_SPEC,
        wx: 68.4,
        wy: 420,
        px: 99.1,
        py: 396,
        mx: 68.4,
        my: 260,
        ticks: 600,
      },
      {
        label: 'repro3-right-mite',
        spec: MITE_SPEC,
        wx: 471.6,
        wy: 420,
        px: 440.9,
        py: 396,
        mx: 471.6,
        my: 260,
        ticks: 600,
      },
    ];

    for (let ci = 0; ci < cases.length; ci += 1) {
      const c = cases[ci]!;
      const state = createArenaState(16910 + ci);
      const w = injectSpitter(state, c.wx, c.wy, { id: 1010 });
      const p = injectSpitter(state, c.px, c.py, { id: 1011 });
      const m = injectMoverFromSpec(state, c.spec, c.mx, c.my, { id: 1020 });

      let minPairRatio = Number.POSITIVE_INFINITY;
      let oobTotal = 0;
      let nanTotal = 0;

      for (let t = 1; t <= c.ticks; t += 1) {
        const prevY = m.y;
        stepSim(state, CEASE_FIRE_INPUT);
        const snap = checkBoundsAndMinRatio(state);
        oobTotal += snap.oob;
        nanTotal += snap.nan;
        if (snap.minRatio < minPairRatio) minPairRatio = snap.minRatio;
        expect(m.y, `${c.label} t=${t} backward Y`).toBeGreaterThanOrEqual(prevY - 1e-9);
        expect(w.y).toBeCloseTo(c.wy, 9);
        expect(p.y).toBeCloseTo(c.py, 9);
      }

      expect(nanTotal, `${c.label} NaN`).toBe(0);
      expect(oobTotal, `${c.label} OOB`).toBe(0);
      expect(
        minPairRatio,
        `${c.label}: severe overlap minPairRatio=${minPairRatio.toFixed(4)}`,
      ).toBeGreaterThanOrEqual(0.55);
      expect(
        m.y,
        `${c.label}: deadlocked at (${m.x.toFixed(2)}, ${m.y.toFixed(2)}), W.x=${w.x.toFixed(2)}, P.x=${p.x.toFixed(2)}`,
      ).toBeGreaterThan(460);
    }
  });

  it('R169-1b: full left & right natural descent staggered sweep across ash-dragger & ash-mite has 0 deadlocks and 0 severe overlaps', () => {
    const specs = [DRAGGER_SPEC, MITE_SPEC] as const;
    const deadlocks: string[] = [];
    const severeOverlaps: string[] = [];
    let totalCases = 0;

    for (let si = 0; si < specs.length; si += 1) {
      const spec = specs[si]!;
      const uMin = (spec.radius + SPITTER_SPEC.radius) * ASHER_SEPARATION_RATIO;
      const wallMargins = [4.0, 6.4, 9.1, 11.5] as const;
      const dxOffsets = [uMin * 1.18, uMin * 1.31, uMin * 1.45] as const;
      const dyStaggers = [22, 24, 26, 28, 32] as const;
      const mOffsets = [0, 6] as const;

      for (const side of [-1, 1] as const) {
        for (const wm of wallMargins) {
          for (const dxOff of dxOffsets) {
            for (const dyStag of dyStaggers) {
              for (const mOff of mOffsets) {
                totalCases += 1;
                const wx =
                  side < 0 ? ROAD_LEFT + spec.radius + wm : ROAD_RIGHT - spec.radius - wm;
                const px = wx - side * dxOff;
                const mx = wx - side * mOff;
                const state = createArenaState(169100 + totalCases);
                const w = injectSpitter(state, wx, 420, { id: 1010 });
                const p = injectSpitter(state, px, 420 - dyStag, { id: 1011 });
                const m = injectMoverFromSpec(state, spec, mx, 260, { id: 1020 });

                let minRatio = Number.POSITIVE_INFINITY;
                for (let t = 1; t <= 650; t += 1) {
                  stepSim(state, CEASE_FIRE_INPUT);
                  const snap = checkBoundsAndMinRatio(state);
                  if (snap.oob > 0 || snap.nan > 0) {
                    deadlocks.push(
                      `OOB/NaN ${spec.id} side=${side} W=${wx.toFixed(1)} P=(${px.toFixed(1)},${420 - dyStag}) m0=${mx.toFixed(1)}`,
                    );
                    break;
                  }
                  if (snap.minRatio < minRatio) minRatio = snap.minRatio;
                  if (m.y > 460) break;
                }
                if (m.y <= 460) {
                  deadlocks.push(
                    `${spec.id} side=${side} W=(${wx.toFixed(1)},420) P=(${px.toFixed(1)},${420 - dyStag}) m0=(${mx.toFixed(1)},260) stuck@(${m.x.toFixed(2)},${m.y.toFixed(2)}) Wx=${w.x.toFixed(1)} Px=${p.x.toFixed(1)}`,
                  );
                }
                if (minRatio < 0.55) {
                  severeOverlaps.push(
                    `${spec.id} side=${side} W=${wx.toFixed(1)} P=(${px.toFixed(1)},${420 - dyStag}) minRatio=${minRatio.toFixed(4)}`,
                  );
                }
              }
            }
          }
        }
      }
    }

    expect(totalCases).toBeGreaterThanOrEqual(400);
    expect(deadlocks, `R169-1 sweep deadlocks (${deadlocks.length}/${totalCases}):\n${deadlocks.slice(0, 10).join('\n')}`).toEqual([]);
    expect(severeOverlaps, `R169-1 sweep severe overlaps:\n${severeOverlaps.slice(0, 10).join('\n')}`).toEqual([]);
  });
});

describe('Core Slice BK — R169-2 [P1]: partPocketPinchedSpitters [0.88, 1.0)*uMin, dy < 0 pinchIdx, & wallDir shadowing', () => {
  it('R169-2a: exact left & right guardrail repros clear y > 460 within 600 ticks with clean separation', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly wx: number;
      readonly px: number;
      readonly mx: number;
    }> = [
      { label: 'r169-2-left', wx: 68.5, px: 100.7, mx: 68.5 },
      { label: 'r169-2-right', wx: 471.5, px: 435.1, mx: 471.5 },
    ];

    for (let ci = 0; ci < cases.length; ci += 1) {
      const c = cases[ci]!;
      const state = createArenaState(16920 + ci);
      const w = injectSpitter(state, c.wx, 420, { id: 1010 });
      const p = injectSpitter(state, c.px, 396.6, { id: 1011 });
      const m = injectMoverFromSpec(state, DRAGGER_SPEC, c.mx, 395.8, { id: 1020 });

      let minRatio = Number.POSITIVE_INFINITY;
      let oobTotal = 0;
      let nanTotal = 0;

      for (let t = 1; t <= 600; t += 1) {
        const prevY = m.y;
        stepSim(state, CEASE_FIRE_INPUT);
        const snap = checkBoundsAndMinRatio(state);
        oobTotal += snap.oob;
        nanTotal += snap.nan;
        if (snap.minRatio < minRatio) minRatio = snap.minRatio;
        expect(m.y, `${c.label} t=${t} backward Y`).toBeGreaterThanOrEqual(prevY - 1e-9);
        expect(w.y).toBeCloseTo(420, 9);
        expect(p.y).toBeCloseTo(396.6, 9);
      }

      expect(nanTotal, `${c.label} NaN`).toBe(0);
      expect(oobTotal, `${c.label} OOB`).toBe(0);
      expect(minRatio, `${c.label} minRatio=${minRatio.toFixed(4)}`).toBeGreaterThanOrEqual(0.55);
      expect(
        m.y,
        `${c.label}: deadlocked at (${m.x.toFixed(2)}, ${m.y.toFixed(2)}), W.x=${w.x.toFixed(2)}, P.x=${p.x.toFixed(2)}`,
      ).toBeGreaterThan(460);
    }
  });

  it('R169-2b: full [0.88, 1.0)*uMin & below-mover pinchIdx (dy in [-0.50, 0.05]*uMin) left/right guardrail sweep has 0 deadlocks', () => {
    const specs = [DRAGGER_SPEC, MITE_SPEC] as const;
    const deadlocks: string[] = [];
    const severeOverlaps: string[] = [];
    let totalCases = 0;

    for (let si = 0; si < specs.length; si += 1) {
      const spec = specs[si]!;
      const uMin = (spec.radius + SPITTER_SPEC.radius) * ASHER_SEPARATION_RATIO;
      const dyWRatios = [0.89, 0.93, 0.95, 0.985] as const;
      const dyPRatios = [-0.5, -0.25, -0.12, -0.06, -0.03, 0.02] as const;
      const spanRatios = [1.26, 1.36, 1.43] as const;

      for (const side of [-1, 1] as const) {
        const wx =
          side < 0 ? ROAD_LEFT + spec.radius + 6.5 : ROAD_RIGHT - spec.radius - 6.5;
        for (const dyWR of dyWRatios) {
          const my = 420 - dyWR * uMin;
          for (const dyPR of dyPRatios) {
            const py = my - dyPR * uMin;
            for (const spanR of spanRatios) {
              totalCases += 1;
              const px = wx - side * (spanR * uMin);
              const state = createArenaState(169200 + totalCases);
              const w = injectSpitter(state, wx, 420, { id: 1010 });
              const p = injectSpitter(state, px, py, { id: 1011 });
              const m = injectMoverFromSpec(state, spec, wx, my, { id: 1020 });

              let minRatio = Number.POSITIVE_INFINITY;
              for (let t = 1; t <= 450; t += 1) {
                stepSim(state, CEASE_FIRE_INPUT);
                const snap = checkBoundsAndMinRatio(state);
                if (snap.oob > 0 || snap.nan > 0) {
                  deadlocks.push(
                    `OOB/NaN ${spec.id} side=${side} dyWR=${dyWR} dyPR=${dyPR} spanR=${spanR}`,
                  );
                  break;
                }
                if (snap.minRatio < minRatio) minRatio = snap.minRatio;
                if (m.y > 460) break;
              }
              if (m.y <= 460) {
                deadlocks.push(
                  `${spec.id} side=${side} dyWR=${dyWR} dyPR=${dyPR} spanR=${spanR} W=(${wx.toFixed(1)},420) P=(${px.toFixed(1)},${py.toFixed(2)}) m0=(${wx.toFixed(1)},${my.toFixed(2)}) stuck@(${m.x.toFixed(2)},${m.y.toFixed(2)}) Wx=${w.x.toFixed(1)} Px=${p.x.toFixed(1)}`,
                );
              }
              if (minRatio < 0.55) {
                severeOverlaps.push(
                  `${spec.id} side=${side} dyWR=${dyWR} dyPR=${dyPR} spanR=${spanR} minRatio=${minRatio.toFixed(4)}`,
                );
              }
            }
          }
        }
      }
    }

    expect(totalCases).toBeGreaterThanOrEqual(190);
    expect(deadlocks, `R169-2 sweep deadlocks (${deadlocks.length}/${totalCases}):\n${deadlocks.slice(0, 10).join('\n')}`).toEqual([]);
    expect(severeOverlaps, `R169-2 sweep severe overlaps:\n${severeOverlaps.slice(0, 10).join('\n')}`).toEqual([]);
  });

  it('R169-2c [BK-R1-1 & BK-R1-2]: all 5 non-boss archetypes clear [0.725, 0.98)*sumR wall-gaps & upper-cap [0.68, 1.0)*uMin + pre-brake pinchIdx deadlocks across both walls', () => {
    const exactRepros: ReadonlyArray<{
      readonly label: string;
      readonly id: string;
      readonly wx: number;
      readonly wy: number;
      readonly px: number;
      readonly py: number;
      readonly mx: number;
      readonly my: number;
    }> = [
      { label: 'BK-R1-1 slag-carapace L', id: 'slag-carapace', wx: 96.52, wy: 420, px: 144.834, py: 382, mx: 96.52, my: 260 },
      { label: 'BK-R1-1 slag-carapace R', id: 'slag-carapace', wx: 443.48, wy: 420, px: 395.166, py: 382, mx: 443.48, my: 260 },
      { label: 'BK-R1-1 fissure-husk L', id: 'fissure-husk', wx: 87.62, wy: 420, px: 117.461, py: 390, mx: 87.62, my: 260 },
      { label: 'BK-R1-1 cinder-dart L', id: 'cinder-dart', wx: 83.5, wy: 420, px: 114.1, py: 394, mx: 83.5, my: 260 },
      { label: 'BK-R1-2 cinder-dart', id: 'cinder-dart', wx: 72.3, wy: 420, px: 87.0, py: 380, mx: 72.3, my: 260 },
      { label: 'BK-R1-2 ash-dragger', id: 'ash-dragger', wx: 73.7, wy: 420, px: 92.81, py: 378, mx: 73.7, my: 260 },
      { label: 'BK-R1-2 ash-mite', id: 'ash-mite', wx: 70.8, wy: 420, px: 90.8, py: 380, mx: 70.8, my: 260 },
      { label: 'BK-R1-2 fissure-husk', id: 'fissure-husk', wx: 78.0, wy: 420, px: 99.4, py: 372, mx: 78.0, my: 260 },
      { label: 'BK-R1-2 slag-carapace', id: 'slag-carapace', wx: 85.3, wy: 420, px: 110.3, py: 364, mx: 85.3, my: 260 },
    ];

    for (let i = 0; i < exactRepros.length; i += 1) {
      const c = exactRepros[i]!;
      const spec = makeDataAsherSpec(c.id, 10);
      const state = createArenaState(169260 + i);
      const w = injectSpitter(state, c.wx, c.wy, { id: 1010 });
      const p = injectSpitter(state, c.px, c.py, { id: 1011 });
      const m = injectMoverFromSpec(state, spec, c.mx, c.my, { id: 1020 });
      let minRatio = Number.POSITIVE_INFINITY;
      let oobTotal = 0;
      let nanTotal = 0;
      for (let t = 1; t <= 700; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        const snap = checkBoundsAndMinRatio(state);
        oobTotal += snap.oob;
        nanTotal += snap.nan;
        if (snap.minRatio < minRatio) minRatio = snap.minRatio;
        if (m.y > c.wy + 40) break;
      }
      expect(nanTotal, `${c.label} NaN`).toBe(0);
      expect(oobTotal, `${c.label} OOB`).toBe(0);
      expect(minRatio, `${c.label} minRatio=${minRatio.toFixed(4)}`).toBeGreaterThanOrEqual(0.55);
      expect(
        m.y,
        `${c.label}: stuck@(${m.x.toFixed(2)}, ${m.y.toFixed(2)}), Wx=${w.x.toFixed(2)}, Px=${p.x.toFixed(2)}`,
      ).toBeGreaterThan(c.wy + 40);
    }

    // 5-archetype x 2-wall x [0.45..0.95]*sumR x upper-pinchIdx natural descent sweep
    const deadlocks: string[] = [];
    const severeOverlaps: string[] = [];
    let cases = 0;
    for (let si = 0; si < ALL_NON_BOSS_MOVER_SPECS.length; si += 1) {
      const spec = ALL_NON_BOSS_MOVER_SPECS[si]!;
      const sumR = spec.radius + SPITTER_SPEC.radius;
      const uMin = sumR * ASHER_SEPARATION_RATIO;
      for (const side of [-1, 1] as const) {
        for (const gapR of [0.45, 0.72, 0.85, 0.95] as const) {
          const wx =
            side < 0
              ? Math.max(ROAD_LEFT + SPITTER_SPEC.radius, ROAD_LEFT + spec.radius + gapR * sumR)
              : Math.min(ROAD_RIGHT - SPITTER_SPEC.radius, ROAD_RIGHT - spec.radius - gapR * sumR);
          for (const dyMul of [1.15, 1.65, 1.8] as const) {
            const py = 420 - dyMul * uMin;
            for (const dxMul of [0.6, 1.15, 1.45] as const) {
              const px = wx - side * dxMul * uMin;
              const ddx = px - wx;
              const ddy = py - 420;
              if (ddx * ddx + ddy * ddy < (SPITTER_SPEC.radius * 2 * 1.02) ** 2) continue;
              cases += 1;
              const state = createArenaState(169300 + cases);
              injectSpitter(state, wx, 420, { id: 1010 });
              injectSpitter(state, px, py, { id: 1011 });
              const m = injectMoverFromSpec(state, spec, wx, 260, { id: 1020 });
              let minRatio = Number.POSITIVE_INFINITY;
              for (let t = 1; t <= 700; t += 1) {
                stepSim(state, CEASE_FIRE_INPUT);
                const snap = checkBoundsAndMinRatio(state);
                if (snap.oob > 0 || snap.nan > 0) {
                  deadlocks.push(`OOB/NaN ${spec.id} side=${side} gapR=${gapR} dy=${dyMul} dx=${dxMul}`);
                  break;
                }
                if (snap.minRatio < minRatio) minRatio = snap.minRatio;
                if (m.y > 460) break;
              }
              if (m.y <= 460) {
                deadlocks.push(
                  `${spec.id} side=${side} gapR=${gapR} dy=${dyMul} dx=${dxMul} stuck@(${m.x.toFixed(2)},${m.y.toFixed(2)})`,
                );
              }
              if (minRatio < 0.55) {
                severeOverlaps.push(`${spec.id} side=${side} gapR=${gapR} minRatio=${minRatio.toFixed(4)}`);
              }
            }
          }
        }
      }
    }
    expect(cases).toBeGreaterThanOrEqual(250);
    expect(deadlocks, `BK-R1 sweep deadlocks (${deadlocks.length}/${cases}):\n${deadlocks.slice(0, 10).join('\n')}`).toEqual([]);
    expect(severeOverlaps).toEqual([]);
  });

  it('R169-1/2 determinism: twin-run & mid-battle JSON round-trip hash match + 98 CardModifiers contract', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    const runReplay = (roundTripTick: number | null): string => {
      let state = createArenaState(16999);
      injectSpitter(state, 71.1, 420, { id: 1010 });
      injectSpitter(state, 104.4, 392, { id: 1011 });
      injectMoverFromSpec(state, DRAGGER_SPEC, 77.1, 260, { id: 1020 });
      injectSpitter(state, 471.5, 420, { id: 1012 });
      injectSpitter(state, 435.1, 396.6, { id: 1013 });
      injectMoverFromSpec(state, DRAGGER_SPEC, 471.5, 395.8, { id: 1021 });

      for (let t = 1; t <= 420; t += 1) {
        if (roundTripTick !== null && t === roundTripTick) {
          state = JSON.parse(JSON.stringify(state)) as SimState;
        }
        stepSim(state, CEASE_FIRE_INPUT);
      }
      return hashSimState(state);
    };

    const hA = runReplay(null);
    const hB = runReplay(null);
    const hRT = runReplay(210);
    expect(hA).toBe(hB);
    expect(hRT).toBe(hA);
  });
});

describe('Core Slice BK — R169-3 [P1]: resolveHeatFlareVentCoolAmountForEvent suppresses false -N callout under #26 lock at heat <= passiveCoolPerTick', () => {
  type SceneInternal = {
    sim: SimState;
    preStepAsherById: Map<number, { kind: string; formIndex: number }>;
    findAsherById: (id: number) => Asher | undefined;
    resolveHeatFlareVentCoolAmountForEvent: (
      ev: BossAbilityEvent,
      heatBeforeTick?: number,
    ) => number;
  };
  const proto = AshtideScene.prototype as unknown as SceneInternal;

  const ironspineVentCool = computeHeatFlareVentCoolAmount(
    IRONSPINE_DEF.phases[1]!.pressure?.kind === 'heat_flare'
      ? IRONSPINE_DEF.phases[1]!.pressure.turretHeatAdd
      : 0,
  );
  const ashencrownVentCool = computeHeatFlareVentCoolAmount(
    ASHENCROWN_DEF.phases[0]!.pressure?.kind === 'heat_flare'
      ? ASHENCROWN_DEF.phases[0]!.pressure.turretHeatAdd
      : 0,
  );
  const cryoMaxPct = CRYO_26_EFF.lowRedlineMaxRatio * 100;

  function runHeatFlareTickAndResolveCallout(
    bossTide: 5 | 20,
    formIndex: 1 | 2,
    cardId: string | null,
    initialHeat: number,
    coolRate: number,
    seed: number,
  ): {
    readonly state: SimState;
    readonly flareEv: BossAbilityEvent;
    readonly withPreHeat: number;
    readonly withoutPreHeat: number;
  } {
    const { state, boss } = spawnCanonicalBossState(seed, bossTide, {
      maxHeat: 100,
      coolRate,
      heatPerShot: 0,
    });
    if (cardId !== null) {
      expect(applyUpgradeCard(state, cardId, FULL_POOL)).toBe(true);
    }
    boss.formIndex = formIndex;
    boss.stopRange = 0;
    boss.shield = Math.max(boss.shield, 200);
    boss.maxShield = Math.max(boss.maxShield, 200);
    boss.telegraphKind = 'heat_flare';
    boss.telegraphTicksLeft = 1;
    boss.telegraphTotalTicks = 54;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;

    state.turret.shotsFired = 1;
    state.turret.recoil = 0;
    state.turret.fireCooldown = 0;
    state.turret.overheated = false;
    state.turret.heat = initialHeat;

    const events: readonly SimEvent[] = stepSim(state, {
      aimX: TURRET_X,
      aimY: 200,
      holdFire: false,
      throttleTier: 1,
    });
    const flareEv = events.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
    );
    expect(flareEv).toBeDefined();
    expect(flareEv?.counterplayBreak).toBe(true);

    const fakeScene: SceneInternal = {
      sim: state,
      preStepAsherById: new Map(),
      findAsherById: (id) => state.ashers.find((a) => a.id === id),
      resolveHeatFlareVentCoolAmountForEvent: proto.resolveHeatFlareVentCoolAmountForEvent,
    };
    return {
      state,
      flareEv: flareEv!,
      withPreHeat: fakeScene.resolveHeatFlareVentCoolAmountForEvent(flareEv!, initialHeat),
      withoutPreHeat: fakeScene.resolveHeatFlareVentCoolAmountForEvent(flareEv!),
    };
  }

  it('R169-3a: #26 Cryo Inversion returns 0 at heatBeforeTick = 0, 0.25 (<= passiveCoolPerTick), 20 (inside Cryo), & boundary-crossing for Ironspine (-12) and Ashencrown (-8)', () => {
    expect(ironspineVentCool).toBeGreaterThan(0);
    expect(ashencrownVentCool).toBeGreaterThan(0);

    const bossConfigs: ReadonlyArray<{
      readonly label: string;
      readonly bossTide: 5 | 20;
      readonly formIndex: 1 | 2;
      readonly rawVent: number;
    }> = [
      { label: 'Ironspine P2', bossTide: 5, formIndex: 2, rawVent: ironspineVentCool },
      { label: 'Ashencrown P1', bossTide: 20, formIndex: 1, rawVent: ashencrownVentCool },
    ];

    for (let bi = 0; bi < bossConfigs.length; bi += 1) {
      const bc = bossConfigs[bi]!;
      const lockedHeats: ReadonlyArray<{ readonly label: string; readonly h0: number; readonly coolRate: number }> = [
        { label: 'h0=0 cool=0', h0: 0, coolRate: 0 },
        { label: 'h0=0 cool=20.4', h0: 0, coolRate: 20.4 },
        { label: 'h0=0.25 cool=20.4 (passive drains to 0)', h0: 0.25, coolRate: 20.4 },
        { label: 'h0=0.25 cool=40 (passive drains to 0)', h0: 0.25, coolRate: 40 },
        { label: 'h0=10 cool=1000 (extreme passive drains inside cryo)', h0: 10, coolRate: 1000 },
        { label: 'h0=20 inside cryo', h0: 20, coolRate: 20.4 },
        { label: 'h0=cryoEdge boundary', h0: cryoMaxPct + bc.rawVent * 0.5, coolRate: 20.4 },
        { label: 'h0=exact floor+rawVent boundary', h0: cryoMaxPct + bc.rawVent, coolRate: 0 },
      ];

      for (let hi = 0; hi < lockedHeats.length; hi += 1) {
        const lh = lockedHeats[hi]!;
        const res = runHeatFlareTickAndResolveCallout(
          bc.bossTide,
          bc.formIndex,
          CRYO_26_CARD.id,
          lh.h0,
          lh.coolRate,
          169300 + bi * 20 + hi,
        );
        expect(
          res.withPreHeat,
          `${bc.label} #26 locked (${lh.label}) MUST NOT leak -${bc.rawVent} callout`,
        ).toBe(0);
        expect(
          res.withoutPreHeat,
          `${bc.label} #26 locked (${lh.label}, no preHeat) MUST return 0`,
        ).toBe(0);
      }

      // Unlocked hot-zone control: heat strictly above cryoMaxPct + rawVent MUST return rawVent!
      const hotHeats = [cryoMaxPct + bc.rawVent + 3, cryoMaxPct + bc.rawVent + 33] as const;
      for (let hi = 0; hi < hotHeats.length; hi += 1) {
        const h0 = hotHeats[hi]!;
        const resHot = runHeatFlareTickAndResolveCallout(
          bc.bossTide,
          bc.formIndex,
          CRYO_26_CARD.id,
          h0,
          0,
          169340 + bi * 20 + hi,
        );
        expect(resHot.state.turret.heat).toBeCloseTo(h0 - bc.rawVent, 4);
        expect(
          resHot.withPreHeat,
          `${bc.label} #26 unlocked h0=${h0} MUST preserve -${bc.rawVent} callout`,
        ).toBe(bc.rawVent);

        const resHotPassive = runHeatFlareTickAndResolveCallout(
          bc.bossTide,
          bc.formIndex,
          CRYO_26_CARD.id,
          h0,
          20.4,
          169360 + bi * 20 + hi,
        );
        expect(resHotPassive.state.turret.heat).toBeLessThan(h0 - bc.rawVent);
        expect(resHotPassive.state.turret.heat).toBeGreaterThan(cryoMaxPct);
        expect(
          resHotPassive.withPreHeat,
          `${bc.label} #26 unlocked h0=${h0} cool=20.4 MUST preserve -${bc.rawVent} callout`,
        ).toBe(bc.rawVent);
      }
    }
  });

  it('R169-3b: #22 Redline Governor lock/unlock parity & baseline (no #22/#26) parity including partial vents & passive boundary crossing', () => {
    // 1. #22 locked at 80 (inside Redline) -> 0
    const r22Locked = runHeatFlareTickAndResolveCallout(5, 2, REDLINE_GOV_22_CARD.id, 80, 22.8, 169380);
    expect(r22Locked.withPreHeat).toBe(0);
    expect(r22Locked.withoutPreHeat).toBe(0);

    // 2. #22 unlocked below Redline (50, 5 partial vent, 0) -> full rawVentCool (matching baseline!)
    for (const h0 of [50, 5, 0] as const) {
      const r22Unlock = runHeatFlareTickAndResolveCallout(5, 2, REDLINE_GOV_22_CARD.id, h0, 0, 169381 + h0);
      expect(r22Unlock.withPreHeat, `#22 unlocked h0=${h0}`).toBe(ironspineVentCool);
      expect(r22Unlock.withoutPreHeat, `#22 unlocked h0=${h0} no preHeat`).toBe(ironspineVentCool);
    }

    // 3. #22 just above Redline floor where passive cool drops heat below floor before flare -> actually vents -N -> returns rawVent!
    const redlineMinPct = r22Locked.state.turret.redlineMinRatio * 100;
    const r22PassiveCross = runHeatFlareTickAndResolveCallout(
      5,
      2,
      REDLINE_GOV_22_CARD.id,
      redlineMinPct + 0.1,
      22.8,
      169390,
    );
    expect(r22PassiveCross.state.turret.heat).toBeLessThan(redlineMinPct - ironspineVentCool * 0.5);
    expect(r22PassiveCross.withPreHeat).toBe(ironspineVentCool);

    // 4. Baseline (no #22, no #26) at h0 = 0, 0.25, 5, 80 -> preserves rawVentCool
    for (const h0 of [0, 0.25, 5, 80] as const) {
      const rBase = runHeatFlareTickAndResolveCallout(5, 2, null, h0, 20.4, 169395 + Math.round(h0 * 10));
      expect(rBase.withPreHeat, `baseline h0=${h0}`).toBe(ironspineVentCool);
      expect(rBase.withoutPreHeat, `baseline h0=${h0} no preHeat`).toBe(ironspineVentCool);
    }
  });
});
