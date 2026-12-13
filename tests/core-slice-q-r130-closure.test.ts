import { describe, expect, it, vi } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  fillClippedConvexPolyCanvas2D,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals.ts';
import type { TurretClipBounds } from '../src/render/index.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  FIXED_DT,
  TURRET_X,
  applyFieldTuning,
  applyUpgradeCard,
  computeExpansionPassiveCoolPenaltyMult,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type SimInput,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

vi.mock('phaser', () => {
  class MockScene {
    add: unknown;
    cameras: unknown;
    events: unknown;
    input: unknown;
    scale: unknown;
    textures: unknown;
    time: unknown;
    constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Math: {
        Clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
      },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            P: 80,
            R: 82,
            M: 77,
            V: 86,
            B: 66,
            Q: 81,
            E: 69,
            H: 72,
            ESC: 27,
            ENTER: 13,
            ONE: 49,
            TWO: 50,
            THREE: 51,
            FOUR: 52,
            FIVE: 53,
            SIX: 54,
            NUMPAD_ONE: 97,
            NUMPAD_TWO: 98,
            NUMPAD_THREE: 99,
            NUMPAD_FOUR: 100,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
    Scene: MockScene,
  };
});

import { AshtideScene, fillConvexPolyFan } from '../src/game/AshtideScene.ts';

const FULL_CARD_POOL = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 220, holdFire: false };

function makeArenaTideProvider(): (tide: number) => TideConfig {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice Q Arena Tide ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [
      {
        spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100_000, speed: 0, radius: 15, contactDamage: 0 },
        count: 1,
        spawnIntervalTicks: 60,
        startDelayTicks: 0,
        laneX: [TURRET_X],
      },
    ],
  });
}

function createCombatArena(
  seed: number,
  turretId?: TurretId,
  specOverrides?: Partial<SimState['turret']['spec']>,
): SimState {
  const baseOpts = turretId
    ? turretDefToCreateSimOptions(TURRET_BY_ID[turretId])
    : { turretSpec: { ...DEFAULT_TURRET_SPEC } };
  const state = createSimState(seed, {
    ...baseOpts,
    turretSpec: {
      ...baseOpts.turretSpec,
      ...specOverrides,
    },
    includeExpansionCards: true,
    enableUpgrades: false,
    tideProvider: makeArenaTideProvider(),
  });
  stepSim(state, IDLE_INPUT);
  state.tide = 10;
  return state;
}

function addThermalSinkTowers(state: SimState, count: number): void {
  for (let i = 0; i < count; i += 1) {
    state.deployables.push({
      id: 9900 + i,
      kind: 'thermal_sink_tower',
      x: 200 + i * 140,
      y: 580,
      radius: 16,
      permanent: false,
      remainingTicks: 600,
      maxTicks: 720,
      actionCooldownTicks: 60,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: state.tick,
      side: 0,
    });
  }
}

function measurePassiveCoolPerSec(state: SimState): number {
  const startHeat = Math.min(state.turret.spec.maxHeat * 0.55, 50);
  state.turret.overheated = false;
  state.turret.heat = startHeat;
  stepSim(state, IDLE_INPUT);
  return (startHeat - state.turret.heat) / FIXED_DT;
}

function measureSceneReticleNetHeatPerSec(state: SimState): number {
  const scene = new AshtideScene();
  const internals = scene as unknown as {
    sim: SimState;
    computeEffectiveNetHeatPerSec: () => number;
  };
  internals.sim = state;
  return internals.computeEffectiveNetHeatPerSec();
}

describe('Core Slice Q — Audit R130 closure (R130-1, R130-2, R130-3)', () => {
  describe('R130-1 [P1]: #58 thermalSinkFlatCool obeys permanent coolRate penalties (#02/#07/#54) and penalty-only expansion cooling without #51 leak', () => {
    it('scales #58 flat tower cooling by #02 kill_heat_vent (0.66x), #07 cold_bore_burst (0.92x), #54 thermal_shield_capacitor (0.82x), and stacked product', () => {
      // 1. #02 kill_heat_vent (0.66x) + #58 (1 tower = 1.2/s base -> 1.2 * 0.66 = 0.792/s)
      const s02 = createCombatArena(930101, undefined, { maxHeat: 100, coolRate: 20 });
      expect(applyUpgradeCard(s02, 'chassis-kill-vent', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(s02, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
      addThermalSinkTowers(s02, 1);
      const cool02One = measurePassiveCoolPerSec(s02);
      expect(cool02One).toBeCloseTo(s02.turret.spec.coolRate + 1.2 * 0.66, 4);

      addThermalSinkTowers(s02, 1); // 2nd tower => 1.8/s base -> 1.8 * 0.66
      const cool02Two = measurePassiveCoolPerSec(s02);
      expect(cool02Two).toBeCloseTo(s02.turret.spec.coolRate + 1.8 * 0.66, 4);

      // 2. #07 cold_bore_burst (0.92x) + #58 (1 tower -> 1.2 * 0.92)
      const s07 = createCombatArena(930102, undefined, { maxHeat: 100, coolRate: 20 });
      expect(applyUpgradeCard(s07, 'chassis-cold-bore-chamber', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(s07, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
      addThermalSinkTowers(s07, 1);
      const cool07 = measurePassiveCoolPerSec(s07);
      expect(cool07).toBeCloseTo(s07.turret.spec.coolRate + 1.2 * 0.92, 4);

      // 3. #54 thermal_shield_capacitor (0.82x) + #58 (1 tower -> 1.2 * 0.82)
      const s54 = createCombatArena(930103, undefined, { maxHeat: 100, coolRate: 20 });
      expect(applyUpgradeCard(s54, 'survival-thermal-shield-capacitor', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(s54, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
      addThermalSinkTowers(s54, 1);
      const cool54 = measurePassiveCoolPerSec(s54);
      expect(cool54).toBeCloseTo(s54.turret.spec.coolRate + 1.2 * 0.82, 4);

      // 3b. #26 cryo_inversion_redline (0.90x) also records permanentPassiveCoolPenaltyMult = 0.9
      const s26 = createCombatArena(930105, undefined, { maxHeat: 100, coolRate: 20 });
      expect(applyUpgradeCard(s26, 'chassis-cryo-inversion-core', FULL_CARD_POOL)).toBe(true);
      expect(s26.cardMods.permanentPassiveCoolPenaltyMult).toBeCloseTo(0.9, 4);

      // 4. Stacked #02 (0.66x) + #07 (0.92x) + #54 (0.82x) + #58 (2 towers -> 1.8 * 0.4979)
      const sStackA = createCombatArena(930104, undefined, { maxHeat: 100, coolRate: 20 });
      expect(applyUpgradeCard(sStackA, 'chassis-kill-vent', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(sStackA, 'chassis-cold-bore-chamber', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(sStackA, 'survival-thermal-shield-capacitor', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(sStackA, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
      addThermalSinkTowers(sStackA, 2);

      const sStackB = createCombatArena(930104, undefined, { maxHeat: 100, coolRate: 20 });
      expect(applyUpgradeCard(sStackB, 'survival-thermal-shield-capacitor', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(sStackB, 'chassis-cold-bore-chamber', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(sStackB, 'chassis-kill-vent', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(sStackB, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
      addThermalSinkTowers(sStackB, 2);

      const expectedStackPerm = Math.round(0.66 * 0.92 * 0.82 * 10000) / 10000; // 0.4979
      expect(sStackA.cardMods.permanentPassiveCoolPenaltyMult).toBeCloseTo(expectedStackPerm, 4);
      expect(sStackB.cardMods.permanentPassiveCoolPenaltyMult).toBeCloseTo(expectedStackPerm, 4);
      expect(measurePassiveCoolPerSec(sStackA)).toBeCloseTo(
        sStackA.turret.spec.coolRate + 1.8 * expectedStackPerm,
        4,
      );
    });

    it('excludes #51 slagPlateCoolMult (+6%) from #58 thermalSinkFlatCool when combined with #25 (0.85x firing) or #53 (0.65x bulkhead)', () => {
      // A. #25 slag_bleed_cooler (firing 0.85x) + #51 slag_plate_converter (shielded 1.06x) + #58 (2 towers = 1.8/s)
      const s25 = createCombatArena(930110, undefined, { maxHeat: 100, coolRate: 20 });
      expect(applyUpgradeCard(s25, 'chassis-slag-bleed-cooler', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(s25, 'survival-slag-plate-converter', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(s25, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
      s25.cardMods.ventBarrierMax = 80;
      s25.cardMods.ventBarrierHp = 50; // activates #51 1.06x cool boost
      s25.expansionMods!.slagBleedCeaseTicks = 0; // firing window -> 0.85x
      addThermalSinkTowers(s25, 2);

      expect(computeExpansionPassiveCoolPenaltyMult(s25, false)).toBeCloseTo(0.85, 6);
      expect(computeExpansionPassiveCoolPenaltyMult(s25, true)).toBeCloseTo(0.85, 6);

      // Step 1 non-firing tick while still within slagBleed cease delay (< delayTicks -> 0.85x firing penalty)
      const cool25 = measurePassiveCoolPerSec(s25);
      // Base cool gets 0.85 * 1.06 = 0.901, while thermalSinkFlatCool (1.8) MUST get 0.85 ONLY (NOT 0.901!)
      const expectedCool25 = 20 * (0.85 * 1.06) + 1.8 * 0.85;
      expect(cool25).toBeCloseTo(expectedCool25, 4);

      // During #25 venting window (1.45x > 1), penalty helper MUST clamp at 1.0 (never boost #58!)
      s25.expansionMods!.slagBleedCeaseTicks = 600;
      s25.expansionMods!.slagBleedActive = true;
      expect(computeExpansionPassiveCoolPenaltyMult(s25, false)).toBe(1);
      expect(computeExpansionPassiveCoolPenaltyMult(s25, true)).toBeCloseTo(0.85, 6);

      // B. #53 emergency_bulkhead (0.65x post-trigger) + #51 slag_plate_converter (1.06x shielded) + #58 (2 towers = 1.8/s)
      const s53 = createCombatArena(930111, undefined, { maxHeat: 100, coolRate: 20 });
      expect(applyUpgradeCard(s53, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(s53, 'survival-slag-plate-converter', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(s53, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
      s53.cardMods.ventBarrierMax = 80;
      s53.cardMods.ventBarrierHp = 50; // activates #51 1.06x
      s53.expansionMods!.bulkheadCoolPenaltyActive = true; // activates #53 0.65x
      addThermalSinkTowers(s53, 2);

      expect(computeExpansionPassiveCoolPenaltyMult(s53, false)).toBeCloseTo(0.65, 6);
      expect(computeExpansionPassiveCoolPenaltyMult(s53, true)).toBeCloseTo(0.65, 6);

      const cool53 = measurePassiveCoolPerSec(s53);
      // Base cool gets 0.65 * 1.06, while thermalSinkFlatCool (1.8) MUST get 0.65 ONLY (NOT 0.689!)
      const expectedCool53 = 20 * (0.65 * 1.06) + 1.8 * 0.65;
      expect(cool53).toBeCloseTo(expectedCool53, 4);
    });

    it('keeps AshtideScene.computeEffectiveNetHeatPerSec() in exact parity with sim for #02/#07/#54+#58 and #25/#53+#51+#58', () => {
      const checkParity = (
        seed: number,
        cards: readonly string[],
        setup: (s: SimState) => void,
        expectedPermPenalty: number,
        expectedExpMult: number,
        expectedExpPenalty: number,
      ): void => {
        const s = createCombatArena(seed, 'ridgebreaker');
        s.turret.throttleTier = 1;
        for (const cid of cards) {
          expect(applyUpgradeCard(s, cid, FULL_CARD_POOL)).toBe(true);
        }
        setup(s);
        addThermalSinkTowers(s, 2); // 1.8/s base flat tower cooling
        s.turret.heat = s.turret.spec.maxHeat * 0.4;
        const grossHeat = s.turret.spec.fireRate * s.turret.spec.heatPerShot;
        const expectedPassiveCool =
          s.turret.spec.coolRate * expectedExpMult + 1.8 * expectedPermPenalty * expectedExpPenalty;
        const reticleNet = measureSceneReticleNetHeatPerSec(s);
        expect(reticleNet).toBeCloseTo(grossHeat - expectedPassiveCool, 4);
      };

      // #02 (0.66x) + #58
      checkParity(930121, ['chassis-kill-vent', 'chassis-thermal-sink-tower'], () => {}, 0.66, 1, 1);
      // #07 (0.92x) + #58
      checkParity(930122, ['chassis-cold-bore-chamber', 'chassis-thermal-sink-tower'], () => {}, 0.92, 1, 1);
      // #54 (0.82x) + #58
      checkParity(
        930123,
        ['survival-thermal-shield-capacitor', 'chassis-thermal-sink-tower'],
        () => {},
        0.82,
        1,
        1,
      );
      // #25 (0.85x firing) + #51 (1.06x shielded) + #58
      checkParity(
        930124,
        ['chassis-slag-bleed-cooler', 'survival-slag-plate-converter', 'chassis-thermal-sink-tower'],
        (s) => {
          s.cardMods.ventBarrierMax = 80;
          s.cardMods.ventBarrierHp = 50;
          s.expansionMods!.slagBleedCeaseTicks = 600; // reticle assumes continuous fire (forContinuousFire=true -> 0.85x!)
        },
        1,
        0.85 * 1.06,
        0.85,
      );
      // #53 (0.65x bulkhead) + #51 (1.06x shielded) + #58
      checkParity(
        930125,
        ['survival-emergency-bulkhead', 'survival-slag-plate-converter', 'chassis-thermal-sink-tower'],
        (s) => {
          s.cardMods.ventBarrierMax = 80;
          s.cardMods.ventBarrierHp = 50;
          s.expansionMods!.bulkheadCoolPenaltyActive = true;
        },
        1,
        0.65 * 1.06,
        0.65,
      );
    });

    it('preserves 98 default cardMods keys, zero golden-hash drift when unset/1, hash sensitivity when < 1, and JSON round-trip', () => {
      const base = createSimState(930130);
      expect(Object.keys(base.cardMods).length).toBe(98);
      const baseHash = hashSimState(base);

      const explicitOne = structuredClone(base);
      explicitOne.cardMods.permanentPassiveCoolPenaltyMult = 1;
      expect(hashSimState(explicitOne)).toBe(baseHash);

      const penalized = structuredClone(base);
      penalized.cardMods.permanentPassiveCoolPenaltyMult = 0.66;
      const penHash = hashSimState(penalized);
      expect(penHash).not.toBe(baseHash);

      const roundTripped = JSON.parse(JSON.stringify(penalized)) as SimState;
      expect(roundTripped.cardMods.permanentPassiveCoolPenaltyMult).toBe(0.66);
      expect(hashSimState(roundTripped)).toBe(penHash);

      const nanState = structuredClone(base);
      nanState.cardMods.permanentPassiveCoolPenaltyMult = Number.NaN;
      expect(hashSimState(nanState)).not.toBe(baseHash);
    });
  });

  describe('R130-2 [P2]: #58 maxHeatMultiplier (0.85x) and cooling_capacity (+2 maxHeat) are pick-order commutative', () => {
    it('produces identical spec.maxHeat and overheatCoolRate for [5x tuning-cooling-fins -> #58] vs [#58 -> 5x tuning-cooling-fins] across all 6 turrets', () => {
      // Exact parity on DEFAULT_TURRET_SPEC (overheatCoolRate = 46 -> 43.01 in both orders)
      const defA = createCombatArena(930200);
      const defB = createCombatArena(930200);
      for (let i = 0; i < 5; i += 1) {
        expect(applyFieldTuning(defA, 'tuning-cooling-fins')).toBe(true);
      }
      expect(applyUpgradeCard(defA, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);

      expect(applyUpgradeCard(defB, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
      for (let i = 0; i < 5; i += 1) {
        expect(applyFieldTuning(defB, 'tuning-cooling-fins')).toBe(true);
      }

      expect(defA.turret.spec.maxHeat).toBe(93.5);
      expect(defB.turret.spec.maxHeat).toBe(93.5);
      expect(defA.turret.spec.overheatCoolRate).toBe(defB.turret.spec.overheatCoolRate);

      // Commutativity across all 6 canonical turrets (zero free maxHeat or overheat lock drift)
      for (const turretDef of TURRETS) {
        const orderA = createCombatArena(930201, turretDef.id);
        const orderB = createCombatArena(930201, turretDef.id);
        const baseLockRatio =
          orderA.turret.spec.maxHeat / orderA.turret.spec.overheatCoolRate;

        for (let i = 0; i < 5; i += 1) {
          expect(applyFieldTuning(orderA, 'tuning-cooling-fins')).toBe(true);
        }
        expect(applyUpgradeCard(orderA, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);

        expect(applyUpgradeCard(orderB, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
        for (let i = 0; i < 5; i += 1) {
          expect(applyFieldTuning(orderB, 'tuning-cooling-fins')).toBe(true);
        }

        expect(orderB.turret.spec.maxHeat, `${turretDef.id} maxHeat pick-order parity`).toBe(
          orderA.turret.spec.maxHeat,
        );
        expect(orderB.turret.spec.maxHeat).toBe(93.5);
        expect(
          orderB.turret.spec.overheatCoolRate,
          `${turretDef.id} overheatCoolRate pick-order parity`,
        ).toBeCloseTo(orderA.turret.spec.overheatCoolRate, 3);
        expect(
          orderB.turret.spec.maxHeat / orderB.turret.spec.overheatCoolRate,
          `${turretDef.id} overheat lock ratio preserved`,
        ).toBeCloseTo(baseLockRatio, 3);
        expect(orderB.cardMods.maxHeatMultiplier).toBe(0.85);
      }
    });

    it('preserves 98 default cardMods keys, zero golden-hash drift when unset/1, hash sensitivity when !== 1, and JSON round-trip', () => {
      const base = createSimState(930210);
      expect(Object.keys(base.cardMods).length).toBe(98);
      const baseHash = hashSimState(base);

      const explicitOne = structuredClone(base);
      explicitOne.cardMods.maxHeatMultiplier = 1;
      expect(hashSimState(explicitOne)).toBe(baseHash);

      const scaled = structuredClone(base);
      scaled.cardMods.maxHeatMultiplier = 0.85;
      const scaledHash = hashSimState(scaled);
      expect(scaledHash).not.toBe(baseHash);

      const roundTripped = JSON.parse(JSON.stringify(scaled)) as SimState;
      expect(roundTripped.cardMods.maxHeatMultiplier).toBe(0.85);
      expect(hashSimState(roundTripped)).toBe(scaledHash);

      // Post-JSON round-trip tuning-cooling-fins still honors persisted maxHeatMultiplier (0.85x)
      const simWith58 = createCombatArena(930211, 'ashrain');
      expect(applyUpgradeCard(simWith58, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
      const restored = JSON.parse(JSON.stringify(simWith58)) as SimState;
      expect(hashSimState(restored)).toBe(hashSimState(simWith58));
      expect(applyFieldTuning(simWith58, 'tuning-cooling-fins')).toBe(true);
      expect(applyFieldTuning(restored, 'tuning-cooling-fins')).toBe(true);
      expect(restored.turret.spec.maxHeat).toBe(86.7);
      expect(hashSimState(restored)).toBe(hashSimState(simWith58));

      const nanState = structuredClone(base);
      nanState.cardMods.maxHeatMultiplier = Number.NaN;
      expect(hashSimState(nanState)).not.toBe(baseHash);
    });
  });

  describe('R130-3 [P2]: Partial Canvas2D graphics safety & in-bounds zero-area polygon rejection', () => {
    const CLIP: TurretClipBounds = { minX: 100, maxX: 440, minY: 120, maxY: 780 };
    const IN_BOUNDS_QUAD = new Float64Array([150, 200, 210, 200, 210, 260, 150, 260]);
    const STRADDLING_QUAD = new Float64Array([60, 200, 160, 200, 160, 260, 60, 260]);
    const COLLINEAR_TRI = new Float64Array([150, 200, 200, 250, 250, 300]);
    const COLLINEAR_QUAD = new Float64Array([150, 200, 190, 200, 230, 200, 270, 200]);

    it('fillClippedConvexPolyCanvas2D returns false with 0 throws and 0 calls on partial Canvas2D mocks', () => {
      let beginCalls = 0;
      const missingMoveTo = {
        fillStyle() {
          return this;
        },
        beginPath() {
          beginCalls += 1;
          return this;
        },
        lineTo() {
          return this;
        },
      } as unknown as AshlingVisualGraphicsLike;

      const missingLineTo = {
        fillStyle() {
          return this;
        },
        beginPath() {
          beginCalls += 1;
          return this;
        },
        moveTo() {
          return this;
        },
      } as unknown as AshlingVisualGraphicsLike;

      const emptyObj = {} as unknown as AshlingVisualGraphicsLike;

      for (const mock of [missingMoveTo, missingLineTo, emptyObj]) {
        expect(() => fillClippedConvexPolyCanvas2D(mock, IN_BOUNDS_QUAD, 4, CLIP)).not.toThrow();
        expect(fillClippedConvexPolyCanvas2D(mock, IN_BOUNDS_QUAD, 4, CLIP)).toBe(false);
        expect(() => fillClippedConvexPolyCanvas2D(mock, STRADDLING_QUAD, 4, CLIP)).not.toThrow();
        expect(fillClippedConvexPolyCanvas2D(mock, STRADDLING_QUAD, 4, CLIP)).toBe(false);
      }
      expect(beginCalls).toBe(0);
    });

    it('fillConvexPolyFan guards partial Canvas2D mocks BEFORE calling fillClippedConvexPolyCanvas2D', () => {
      let beginCalls = 0;
      const partialMissingFillPath = {
        beginPath() {
          beginCalls += 1;
          return this;
        },
        moveTo() {
          return this;
        },
        lineTo() {
          return this;
        },
        closePath() {
          return this;
        },
      } as unknown as Phaser.GameObjects.Graphics;

      const partialMissingMoveTo = {
        beginPath() {
          beginCalls += 1;
          return this;
        },
        lineTo() {
          return this;
        },
        closePath() {
          return this;
        },
        fillPath() {
          return this;
        },
      } as unknown as Phaser.GameObjects.Graphics;

      expect(() =>
        fillConvexPolyFan(partialMissingFillPath, STRADDLING_QUAD, 4, CLIP),
      ).not.toThrow();
      expect(() =>
        fillConvexPolyFan(partialMissingMoveTo, STRADDLING_QUAD, 4, CLIP),
      ).not.toThrow();
      expect(() =>
        fillConvexPolyFan(partialMissingFillPath, IN_BOUNDS_QUAD, 4, CLIP),
      ).not.toThrow();
      expect(beginCalls).toBe(0);
    });

    it('fillClippedConvexPolyCanvas2D rejects collinear/zero-area strictly-interior polygons with false and 0 path calls', () => {
      let beginCalls = 0;
      let fillCalls = 0;
      const spy: AshlingVisualGraphicsLike = {
        fillStyle() {
          return this;
        },
        lineStyle() {
          return this;
        },
        fillRect() {
          return this;
        },
        beginPath() {
          beginCalls += 1;
          return this;
        },
        moveTo() {
          return this;
        },
        lineTo() {
          return this;
        },
        closePath() {
          return this;
        },
        fillPath() {
          fillCalls += 1;
          return this;
        },
        strokePath() {
          return this;
        },
      };

      const collinear30 = new Float64Array(60);
      for (let i = 0; i < 30; i += 1) {
        collinear30[i * 2] = 150 + i * 4;
        collinear30[i * 2 + 1] = 220;
      }
      expect(fillClippedConvexPolyCanvas2D(spy, COLLINEAR_TRI, 3, CLIP)).toBe(false);
      expect(fillClippedConvexPolyCanvas2D(spy, COLLINEAR_QUAD, 4, CLIP)).toBe(false);
      expect(fillClippedConvexPolyCanvas2D(spy, collinear30, 30, CLIP)).toBe(false);
      expect(beginCalls).toBe(0);
      expect(fillCalls).toBe(0);

      // Sanity check: non-degenerate in-bounds quad still draws cleanly and returns true
      expect(fillClippedConvexPolyCanvas2D(spy, IN_BOUNDS_QUAD, 4, CLIP)).toBe(true);
      expect(beginCalls).toBe(1);
      expect(fillCalls).toBe(1);
    });
  });
});
