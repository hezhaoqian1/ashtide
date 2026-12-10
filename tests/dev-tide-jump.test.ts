import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import { FIELD_TUNING_BY_ID } from '../src/data/tunings.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_MAX_TIDES,
  EXPANSION_IMPLEMENTED_CARDS,
  IMPLEMENTED_UPGRADE_CARDS,
  RULE_CARD_DRAFT_TIDES,
  TURRET_X,
  applyUpgradeCard,
  countEligibleUpgrades,
  createSimState,
  fastForwardSimToTide,
  getDefaultTideConfig,
  hashSimState,
  isCardImplemented,
  rollUpgradeChoices,
  stepSim,
  turretDefToCreateSimOptions,
  type BossSpawnEvent,
  type BossWarningEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---- Lightweight Phaser mock for AshtideScene dev-jump integration tests ----

const { MockSceneBase } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();

    public on(event: string, fn: Listener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }

    public once(event: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }

    public off(event: string, fn: Listener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }

    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      return this;
    }
    public fillStyle(): this {
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
      return this;
    }
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public fillTriangle(): this {
      return this;
    }
    public arc(): this {
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(): this {
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(): this {
      return this;
    }
    public lineTo(): this {
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public strokePath(): this {
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 80;
    public readonly style: { color: string };

    public constructor(x: number, y: number, text: string, style?: { color?: string }) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { color: style?.color ?? '#ffffff' };
    }

    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStyle(next?: { color?: string }): this {
      if (next?.color) {
        this.style.color = next.color;
      }
      return this;
    }
    public destroy(): void {}
  }

  class BaseScene {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), {
      width: 540,
      height: 960,
      displaySize: { width: 540, height: 960 },
      parentSize: { width: 540, height: 960 },
      canvasBounds: { width: 540, height: 960 },
    });
    public readonly textures = {
      exists: () => false,
      remove: () => {},
    };
    public readonly cameras = {
      main: {
        width: 540,
        height: 960,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        centerOn: () => {},
        setScroll: () => {},
      },
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      image: () => new StubImage(),
      text: (x: number, y: number, text: string, style?: { color?: string }) =>
        new StubText(x, y, text, style),
    };
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: {
        addKey: () => new StubKey(),
        resetKeys: () => {},
      },
    });
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase: BaseScene };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          H: 72,
          Q: 81,
          E: 69,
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
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
  },
}));

import { AshtideScene, parseSceneQueryConfig } from '../src/game/AshtideScene.ts';

interface TelemetryView {
  readonly seed: number;
  readonly tick: number;
  readonly tide: number;
  readonly phase: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly devStartTide: number | null;
  readonly scrap: number;
  readonly appliedUpgrades: readonly string[];
  readonly kills: number;
  readonly stressTargetCount: number;
  readonly turret: {
    readonly id: string;
    readonly heat: number;
    readonly maxHeat: number;
    readonly overheated: boolean;
    readonly throttleTier: number;
    readonly throttleLabel: string;
    readonly inRedlineZone: boolean;
    readonly redlineDamageBonus: number;
  };
  readonly meta: {
    readonly ash: number;
    readonly totalAshEarned: number;
    readonly selectedTurretId: TurretId;
    readonly lastRunAshEarned: number;
  };
}

interface MockWindowEnv {
  location: { search: string };
  localStorage: {
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
    removeItem: (key: string) => void;
    clear: () => void;
  };
  devicePixelRatio: number;
  addEventListener: () => void;
  removeEventListener: () => void;
  __ashtideTelemetry?: () => TelemetryView;
}

function createMockWindow(search: string, storageMap = new Map<string, string>()): MockWindowEnv {
  return {
    location: { search },
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
      clear: () => {
        storageMap.clear();
      },
    },
    devicePixelRatio: 1,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

function runCombatTicks(state: SimState, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    const sweepX = TURRET_X + Math.sin(i * 0.17) * 140;
    const holdFire = i % 9 !== 0;
    stepSim(state, { aimX: sweepX, aimY: 260, holdFire });
  }
}

describe('Pure sim dev tide-jump (startTide & fastForwardSimToTide)', () => {
  it('launches Tide 10 with realistic cumulative stats, build upgrades, and triggers Veilcaster warning + spawn cleanly', () => {
    const state = createSimState(20261130, {
      startTide: 10,
      enableUpgrades: true,
    });

    expect(state.tide).toBe(10);
    expect(state.phase).toBe('combat');
    expect(state.tick).toBe(0);
    expect(state.elapsedMs).toBe(9 * 24_000);
    expect(state.kills).toBeGreaterThan(0);
    expect(state.scrap).toBeGreaterThan(0);
    expect(state.score).toBe(state.scrap * 10);
    expect(state.hp).toBe(state.maxHp);
    expect(state.turret.heat).toBe(0);
    expect(state.turret.overheated).toBe(false);
    expect(state.turret.fireCooldown).toBe(0);
    expect(state.upgradeChoices).toEqual([]);
    expect(state.activeDraftKind).toBeNull();
    expect(state.tideState.isBossTide).toBe(true);
    expect(state.lastEvents).toHaveLength(1);
    expect(state.lastEvents[0]?.type).toBe('tide_start');

    // Tides 1..9 have 5 rule-card drafts (1,3,5,7,9) and 4 field-tuning drafts (2,4,6,8)
    expect(state.appliedUpgrades.length).toBe(9);
    const tuningTotal = Object.values(state.ownedTuningCounts).reduce((sum, n) => sum + n, 0);
    expect(Object.keys(state.ownedTuningCounts).length).toBeGreaterThan(0);
    expect(tuningTotal).toBe(4);
    const ruleCardPicks = state.appliedUpgrades.filter((id) => id in CARD_BY_ID);
    expect(ruleCardPicks.length).toBe(5);

    // Verify kills & scrap match exact sum of Tides 1..9 (including Tide 5 Ironspine boss!)
    let expectedKills = 0;
    let expectedScrap = 0;
    for (let t = 1; t <= 9; t += 1) {
      const cfg = getDefaultTideConfig(t);
      let rawReward = 0;
      for (const g of cfg.groups) {
        expectedKills += g.count;
        rawReward += g.count * g.spec.reward;
      }
      expectedScrap += Math.round(rawReward);
    }
    expect(state.kills).toBe(expectedKills);
    expect(state.scrap).toBe(expectedScrap);

    // Stepping forward triggers Tide 10 Veilcaster boss_warning and boss_spawn cleanly
    let warningEv: BossWarningEvent | undefined;
    let spawnEv: BossSpawnEvent | undefined;
    for (let t = 0; t < 240; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: false });
      if (!warningEv) {
        warningEv = evs.find((e): e is BossWarningEvent => e.type === 'boss_warning');
      }
      if (!spawnEv) {
        spawnEv = evs.find((e): e is BossSpawnEvent => e.type === 'boss_spawn');
      }
      if (warningEv && spawnEv) {
        break;
      }
    }

    expect(warningEv).toBeDefined();
    expect(warningEv?.tide).toBe(10);
    expect(warningEv?.name).toBe('灰幕铸潮者');
    expect(spawnEv).toBeDefined();
    expect(spawnEv?.name).toBe('灰幕铸潮者');
    const boss = state.ashers.find((a) => a.isBoss);
    expect(boss?.kind).toBe('tidebringer-veilcaster');
    expect(boss?.tidebringerId).toBe('tidebringer-veilcaster');
    // Elapsed time advances monotonically from 216_000ms without resetting backwards
    expect(state.elapsedMs).toBeGreaterThan(9 * 24_000);
  });

  it('launches Tide 5 and triggers Ironspine boss_warning and boss_spawn cleanly', () => {
    const state = createSimState(77777, {
      startTide: 5,
      enableUpgrades: true,
    });

    expect(state.tide).toBe(5);
    expect(state.phase).toBe('combat');
    expect(state.tideState.isBossTide).toBe(true);
    expect(state.appliedUpgrades.length).toBe(4); // Tides 1..4: 2 rule cards (1,3) + 2 tunings (2,4)

    let warningEv: BossWarningEvent | undefined;
    let spawnEv: BossSpawnEvent | undefined;
    for (let t = 0; t < 240; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: false });
      if (!warningEv) {
        warningEv = evs.find((e): e is BossWarningEvent => e.type === 'boss_warning');
      }
      if (!spawnEv) {
        spawnEv = evs.find((e): e is BossSpawnEvent => e.type === 'boss_spawn');
      }
      if (warningEv && spawnEv) {
        break;
      }
    }

    expect(warningEv).toBeDefined();
    expect(warningEv?.tide).toBe(5);
    expect(spawnEv).toBeDefined();
    const boss = state.ashers.find((a) => a.isBoss);
    expect(boss?.kind).toBe('tidebringer-ironspine');
    expect(boss?.tidebringerId).toBe('tidebringer-ironspine');
  });

  it('is 100% deterministic across twin runs at tick 0, after 300 ticks, and across JSON round-trip', () => {
    const runA = createSimState(424242, { startTide: 10, enableUpgrades: true });
    const runB = createSimState(424242, { startTide: 10, enableUpgrades: true });
    const runManual = createSimState(424242, { enableUpgrades: true });
    fastForwardSimToTide(runManual, 10);

    const hashA0 = hashSimState(runA);
    const hashB0 = hashSimState(runB);
    const hashManual0 = hashSimState(runManual);
    expect(hashA0).toBe(hashB0);
    expect(hashA0).toBe(hashManual0);

    // JSON round-trip at tick 0 preserves bit-identical state hash and future trajectory
    const roundTripped0 = JSON.parse(JSON.stringify(runA)) as SimState;
    expect(hashSimState(roundTripped0)).toBe(hashA0);

    runCombatTicks(runA, 300);
    runCombatTicks(runB, 300);
    runCombatTicks(roundTripped0, 300);

    const hashA300 = hashSimState(runA);
    expect(hashA300).toBe(hashSimState(runB));
    expect(hashA300).toBe(hashSimState(roundTripped0));

    // JSON round-trip at tick 300 is also bit-identical
    const roundTripped300 = JSON.parse(JSON.stringify(runA)) as SimState;
    expect(hashSimState(roundTripped300)).toBe(hashA300);

    // Different seeds yield distinct deterministic builds/hashes
    const runDiffSeed = createSimState(424243, { startTide: 10, enableUpgrades: true });
    expect(hashSimState(runDiffSeed)).not.toBe(hashA0);
  });

  it('has zero impact on normal runs when startTide is absent, undefined, <= 1, or NaN', () => {
    const baseline = createSimState(20261129);
    const withUndefined = createSimState(20261129, { startTide: undefined });
    const withOne = createSimState(20261129, { startTide: 1 });
    const withZero = createSimState(20261129, { startTide: 0 });
    const withNegative = createSimState(20261129, { startTide: -5 });
    const withNaN = createSimState(20261129, { startTide: Number.NaN });

    const baseHash0 = hashSimState(baseline);
    expect(hashSimState(withUndefined)).toBe(baseHash0);
    expect(hashSimState(withOne)).toBe(baseHash0);
    expect(hashSimState(withZero)).toBe(baseHash0);
    expect(hashSimState(withNegative)).toBe(baseHash0);
    expect(hashSimState(withNaN)).toBe(baseHash0);

    runCombatTicks(baseline, 120);
    runCombatTicks(withOne, 120);
    expect(hashSimState(withOne)).toBe(hashSimState(baseline));
  });

  it('clamps startTide cleanly to [2, totalTides] and respects enableUpgrades=false', () => {
    const clampedDefault = createSimState(9001, { startTide: 999 });
    expect(clampedDefault.tide).toBe(DEFAULT_MAX_TIDES);
    expect(clampedDefault.phase).toBe('combat');

    const clampedCustom = createSimState(9001, { totalTides: 10, startTide: 15 });
    expect(clampedCustom.tide).toBe(10);
    expect(clampedCustom.totalTides).toBe(10);

    const noUpgrades = createSimState(9001, { startTide: 10, enableUpgrades: false });
    expect(noUpgrades.tide).toBe(10);
    expect(noUpgrades.appliedUpgrades).toEqual([]);
    expect(noUpgrades.ownedTuningCounts).toEqual({});
    expect(noUpgrades.kills).toBeGreaterThan(0);
    expect(noUpgrades.scrap).toBeGreaterThan(0);

    // Verify RULE_CARD_DRAFT_TIDES cadence sanity: Tide 20 has 19 prior cleared tides
    const expectedRuleDrafts = RULE_CARD_DRAFT_TIDES.filter((t) => t <= 19).length;
    expect(expectedRuleDrafts).toBe(10);
  });

  it('supports all 6 canonical turrets at startTide=10 with valid eligible cards and crash-free combat', () => {
    expect(TURRETS.length).toBe(6);

    for (const def of TURRETS) {
      const adapted = turretDefToCreateSimOptions(def);
      const state = createSimState(20261130 + def.id.length, {
        ...adapted,
        startTide: 10,
        enableUpgrades: true,
      });

      expect(state.tide).toBe(10);
      expect(state.phase).toBe('combat');
      expect(state.turret.spec.id).toBe(def.id);
      expect(state.appliedUpgrades.length).toBe(9);
      expect(state.hp).toBe(state.maxHp);

      // Verify every picked upgrade is a valid implemented card or tuning, respecting excludedTurrets & maxStacks
      const stackCounts = new Map<string, number>();
      const seenGroups = new Map<string, string>();
      for (const upgId of state.appliedUpgrades) {
        const card = CARD_BY_ID[upgId];
        const tuning = FIELD_TUNING_BY_ID[upgId];
        expect(card !== undefined || tuning !== undefined).toBe(true);

        if (card) {
          expect(isCardImplemented(card)).toBe(true);
          expect(card.draftPolicy.excludedTurrets ?? []).not.toContain(def.id);
          expect(card.draftPolicy.minTide).toBeLessThanOrEqual(10);
          const nextStack = (stackCounts.get(card.id) ?? 0) + 1;
          stackCounts.set(card.id, nextStack);
          expect(nextStack).toBeLessThanOrEqual(card.draftPolicy.maxStacks);
          if (card.draftPolicy.exclusiveGroup !== undefined) {
            const existing = seenGroups.get(card.draftPolicy.exclusiveGroup);
            if (existing !== undefined) {
              expect(existing).toBe(card.id);
            } else {
              seenGroups.set(card.draftPolicy.exclusiveGroup, card.id);
            }
          }
        }
      }

      // Run 240 ticks of active firing against Tide 10 without NaN or crashes
      runCombatTicks(state, 240);
      expect(Number.isFinite(state.hp)).toBe(true);
      expect(Number.isFinite(state.turret.heat)).toBe(true);
      expect(Number.isFinite(state.scrap)).toBe(true);
    }
  });

  it('avoids anti-trap rule-card pairings and final-tide blood-surge trap deterministically across all 6 turrets x 10 seeds on startTide=10', () => {
    const seeds = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];

    for (const def of TURRETS) {
      const adapted = turretDefToCreateSimOptions(def);
      for (const seed of seeds) {
        const stateA = createSimState(seed, {
          ...adapted,
          startTide: 10,
          enableUpgrades: true,
          upgradeCards: IMPLEMENTED_UPGRADE_CARDS,
        });
        const stateB = createSimState(seed, {
          ...adapted,
          startTide: 10,
          enableUpgrades: true,
          upgradeCards: IMPLEMENTED_UPGRADE_CARDS,
        });

        expect(hashSimState(stateA), `${def.id}@${seed} determinism`).toBe(hashSimState(stateB));

        const picked = new Set(stateA.appliedUpgrades);
        const label = `${def.id}@${seed} (${stateA.appliedUpgrades.join(', ')})`;

        // Rule 1: final cleared tide (tide 9 -> last applied upgrade) must not draft tide-blood-surge
        expect(stateA.appliedUpgrades[stateA.appliedUpgrades.length - 1], label).not.toBe(
          'tide-blood-surge',
        );

        // Rule 2: no cold-bore + (overheat-blast | kill-vent) trap pairing
        const hasColdBoreTrap =
          picked.has('chassis-cold-bore-chamber') &&
          (picked.has('chassis-overheat-blast') || picked.has('chassis-kill-vent'));
        expect(hasColdBoreTrap, label).toBe(false);

        // Rule 3: no trifurcate-prism + ricochet-edge double direct-damage trap pairing
        const hasDoubleDirectNerf =
          picked.has('ballistics-trifurcate-prism') && picked.has('ballistics-ricochet-edge');
        expect(hasDoubleDirectNerf, label).toBe(false);
      }
    }

    // Direct 3-choice pool verification for all 3 penalty rules (both directions)
    const bloodSurge = CARD_BY_ID['tide-blood-surge']!;
    const coldBore = CARD_BY_ID['chassis-cold-bore-chamber']!;
    const overheatBlast = CARD_BY_ID['chassis-overheat-blast']!;
    const killVent = CARD_BY_ID['chassis-kill-vent']!;
    const trifurcate = CARD_BY_ID['ballistics-trifurcate-prism']!;
    const ricochet = CARD_BY_ID['ballistics-ricochet-edge']!;
    const neutral = CARD_BY_ID['survival-redline-adrenaline']!;
    const neutral2 = CARD_BY_ID['ballistics-gravity-tether']!;
    const ridgeOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);

    for (let s = 1; s <= 20; s += 1) {
      // 1. Final cleared tide avoids tide-blood-surge
      const finalSurgeState = createSimState(s, {
        ...ridgeOpts,
        enableUpgrades: true,
        upgradeCards: [bloodSurge, neutral, neutral2],
      });
      fastForwardSimToTide(finalSurgeState, 2, {
        upgradeCards: [bloodSurge, neutral, neutral2],
      });
      expect(finalSurgeState.appliedUpgrades).not.toContain('tide-blood-surge');

      // 2a. Cold-bore already drafted -> avoids overheat-blast & kill-vent
      const coldFirst = createSimState(s, { ...ridgeOpts, enableUpgrades: true });
      coldFirst.appliedUpgrades.push(coldBore.id);
      fastForwardSimToTide(coldFirst, 2, {
        upgradeCards: [overheatBlast, killVent, neutral],
      });
      expect(coldFirst.appliedUpgrades[coldFirst.appliedUpgrades.length - 1]).toBe(neutral.id);

      // 2b. Overheat-blast or kill-vent already drafted -> avoids cold-bore
      const heatFirst = createSimState(s, { ...ridgeOpts, enableUpgrades: true });
      heatFirst.appliedUpgrades.push(s % 2 === 0 ? overheatBlast.id : killVent.id);
      fastForwardSimToTide(heatFirst, 2, {
        upgradeCards: [coldBore, neutral, neutral2],
      });
      expect(heatFirst.appliedUpgrades).not.toContain(coldBore.id);

      // 3a. Trifurcate already drafted -> avoids ricochet
      const triFirst = createSimState(s, { ...ridgeOpts, enableUpgrades: true });
      triFirst.appliedUpgrades.push(trifurcate.id);
      fastForwardSimToTide(triFirst, 2, {
        upgradeCards: [ricochet, neutral, neutral2],
      });
      expect(triFirst.appliedUpgrades).not.toContain(ricochet.id);

      // 3b. Ricochet already drafted -> avoids trifurcate
      const ricoFirst = createSimState(s, { ...ridgeOpts, enableUpgrades: true });
      ricoFirst.appliedUpgrades.push(ricochet.id);
      fastForwardSimToTide(ricoFirst, 2, {
        upgradeCards: [trifurcate, neutral, neutral2],
      });
      expect(ricoFirst.appliedUpgrades).not.toContain(trifurcate.id);
    }
  });
});

describe('AshtideScene URL query parsing, dev jump wiring, HUD tag, and Meta Ash bypass', () => {
  const originalWindow = (globalThis as unknown as { window?: unknown }).window;
  const originalDocument = (globalThis as unknown as { document?: unknown }).document;

  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as unknown as { document: unknown }).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as unknown as { document?: unknown }).document;
    } else {
      (globalThis as unknown as { document?: unknown }).document = originalDocument;
    }
  });

  it('parses ?tide, ?seed, ?turret, and ?stress query combinations strictly', () => {
    expect(parseSceneQueryConfig('')).toEqual({
      seed: null,
      stressTargetCount: 0,
      stressDisableHitstop: false,
      devStartTide: null,
      devTurretOverride: null,
    });

    expect(parseSceneQueryConfig('?tide=10')).toEqual({
      seed: null,
      stressTargetCount: 0,
      stressDisableHitstop: false,
      devStartTide: 10,
      devTurretOverride: null,
    });

    expect(parseSceneQueryConfig('?seed=42&tide=10')).toEqual({
      seed: 42,
      stressTargetCount: 0,
      stressDisableHitstop: false,
      devStartTide: 10,
      devTurretOverride: null,
    });

    expect(parseSceneQueryConfig('?tide=999')).toEqual({
      seed: null,
      stressTargetCount: 0,
      stressDisableHitstop: false,
      devStartTide: DEFAULT_MAX_TIDES,
      devTurretOverride: null,
    });

    for (const invalid of ['?tide=1', '?tide=0', '?tide=-5', '?tide=abc', '?tide=10abc', '?tide=10.5', '?tide=']) {
      expect(parseSceneQueryConfig(invalid).devStartTide, invalid).toBeNull();
    }

    // ?stress takes strict precedence over ?tide and ?turret
    expect(parseSceneQueryConfig('?stress=200&tide=10&turret=ridgebreaker')).toEqual({
      seed: null,
      stressTargetCount: 200,
      stressDisableHitstop: false,
      devStartTide: null,
      devTurretOverride: null,
    });

    // Canonical turret IDs accepted; unknown or prototype keys rejected
    for (const id of Object.keys(TURRET_BY_ID) as TurretId[]) {
      expect(parseSceneQueryConfig(`?turret=${id}`).devTurretOverride).toBe(id);
    }
    expect(parseSceneQueryConfig('?turret=RIDGEBREAKER').devTurretOverride).toBe('ridgebreaker');
    expect(parseSceneQueryConfig('?turret=bogus').devTurretOverride).toBeNull();
    expect(parseSceneQueryConfig('?turret=toString').devTurretOverride).toBeNull();
    expect(parseSceneQueryConfig('?turret=__proto__').devTurretOverride).toBeNull();
  });

  it('wires ?seed=42&tide=10&turret=ridgebreaker into AshtideScene without mutating Meta save and bypasses Meta Ash settlement', () => {
    const storageMap = new Map<string, string>();
    const mockWin = createMockWindow('?seed=42&tide=10&turret=ridgebreaker', storageMap);
    (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

    const scene = new AshtideScene();
    scene.create();
    scene.update(16, 16);

    const telemetry = mockWin.__ashtideTelemetry?.();
    expect(telemetry).toBeDefined();
    expect(telemetry?.seed).toBe(42);
    expect(telemetry?.tide).toBe(10);
    expect(telemetry?.devStartTide).toBe(10);
    expect(telemetry?.phase).toBe('combat');
    expect(telemetry?.scrap).toBeGreaterThan(0);
    expect(telemetry?.kills).toBeGreaterThan(0);
    expect(telemetry?.appliedUpgrades.length).toBeGreaterThan(0);

    // Turret override took effect in sim WITHOUT mutating Meta save selectedTurretId or localStorage
    const internals = scene as unknown as {
      sim: SimState;
      tideLabel: { text: string };
      settleRunOnce: (s: { outcome: 'victory' | 'defeat'; finalTide: number; kills: number }) => unknown;
    };
    expect(internals.sim.turret.spec.id).toBe('ridgebreaker');
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(storageMap.size).toBe(0);

    // Top-left tide header displays crisp [跳关 T10] dev badge
    expect(internals.tideLabel.text).toContain('[跳关 T10]');
    expect(internals.tideLabel.text).toContain('第 10 / 20 潮');

    // End-of-run Meta Ash settlement MUST be bypassed when dev jump is active
    const metaBefore = scene.getMetaStore().getState();
    const settled = internals.settleRunOnce({
      outcome: 'victory',
      finalTide: 10,
      kills: internals.sim.kills,
    });
    expect(settled).toBeNull();
    const metaAfter = scene.getMetaStore().getState();
    expect(metaAfter.ash).toBe(metaBefore.ash);
    expect(metaAfter.totalAshEarned).toBe(metaBefore.totalAshEarned);
    expect(metaAfter.stats.runsCompleted).toBe(metaBefore.stats.runsCompleted);
    expect(metaAfter.stats.bestTide).toBe(metaBefore.stats.bestTide);
    expect(storageMap.size).toBe(0);

    scene.events.emit('shutdown');
  });

  it('keeps normal runs completely untouched (no dev tag, devStartTide=null, Meta Ash settles normally)', () => {
    const storageMap = new Map<string, string>();
    const mockWin = createMockWindow('', storageMap);
    (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

    const scene = new AshtideScene();
    scene.create();
    scene.update(16, 16);

    const telemetry = mockWin.__ashtideTelemetry?.();
    expect(telemetry?.tide).toBe(1);
    expect(telemetry?.devStartTide).toBeNull();
    expect(telemetry?.scrap).toBe(0);
    expect(telemetry?.appliedUpgrades).toEqual([]);

    const internals = scene as unknown as {
      tideLabel: { text: string };
      settleRunOnce: (s: { outcome: 'victory' | 'defeat'; finalTide: number; kills: number }) => {
        totalAshEarned: number;
      } | null;
    };
    expect(internals.tideLabel.text).toBe('第 1 / 20 潮');
    expect(internals.tideLabel.text).not.toContain('跳关');

    const settled = internals.settleRunOnce({
      outcome: 'defeat',
      finalTide: 3,
      kills: 40,
    });
    expect(settled).not.toBeNull();
    expect(settled!.totalAshEarned).toBeGreaterThan(0);
    expect(scene.getMetaStore().getState().ash).toBe(settled!.totalAshEarned);
    expect(scene.getMetaStore().getState().stats.runsCompleted).toBe(1);

    scene.events.emit('shutdown');
  });

  it('gives ?stress=200 strict precedence over ?tide=10 inside AshtideScene', () => {
    const storageMap = new Map<string, string>();
    const mockWin = createMockWindow('?stress=200&tide=10', storageMap);
    (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

    const scene = new AshtideScene();
    scene.create();
    scene.update(16, 16);

    const telemetry = mockWin.__ashtideTelemetry?.();
    expect(telemetry?.stressTargetCount).toBe(200);
    expect(telemetry?.devStartTide).toBeNull();

    scene.events.emit('shutdown');
  });

  it('supports ?turret=mawbore alone without mutating Meta save and still bypasses Meta Ash settlement', () => {
    const storageMap = new Map<string, string>();
    const mockWin = createMockWindow('?turret=mawbore', storageMap);
    (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

    const scene = new AshtideScene();
    scene.create();
    scene.update(16, 16);

    const telemetry = mockWin.__ashtideTelemetry?.();
    expect(telemetry?.tide).toBe(1);
    expect(telemetry?.devStartTide).toBeNull();

    const internals = scene as unknown as {
      sim: SimState;
      tideLabel: { text: string };
      settleRunOnce: (s: { outcome: 'victory' | 'defeat'; finalTide: number; kills: number }) => unknown;
    };
    expect(internals.sim.turret.spec.id).toBe('mawbore');
    expect(internals.tideLabel.text).toBe('第 1 / 20 潮');
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(internals.settleRunOnce({ outcome: 'defeat', finalTide: 3, kills: 30 })).toBeNull();
    expect(scene.getMetaStore().getState().ash).toBe(0);
    expect(storageMap.size).toBe(0);

    scene.events.emit('shutdown');
  });

  it('blocks Armory (open/toggle/settlement CTA) and hides armoryPill & settlement CTA during ?tide=10 and ?turret=ridgebreaker', () => {
    for (const query of ['?tide=10', '?turret=ridgebreaker', '?tide=10&turret=ridgebreaker']) {
      const storageMap = new Map<string, string>();
      const mockWin = createMockWindow(query, storageMap);
      (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

      const scene = new AshtideScene();
      scene.create();
      scene.update(16, 16);

      const internals = scene as unknown as {
        sim: SimState;
        armoryOpen: boolean;
        armoryPillLabel: { visible: boolean };
        settlementCtaLabel: { visible: boolean };
        overlayStats: { text: string };
        overlayHint: { text: string };
        isArmoryPillVisible: () => boolean;
        openArmory: () => void;
        toggleArmory: () => void;
        openArmoryFromSettlement: () => void;
      };

      // Combat phase: Armory pill hidden and all Armory openers strictly blocked
      expect(internals.isArmoryPillVisible(), query).toBe(false);
      expect(internals.armoryPillLabel.visible, query).toBe(false);
      internals.openArmory();
      expect(internals.armoryOpen, `${query}: openArmory`).toBe(false);
      internals.toggleArmory();
      expect(internals.armoryOpen, `${query}: toggleArmory`).toBe(false);
      internals.openArmoryFromSettlement();
      expect(internals.armoryOpen, `${query}: openArmoryFromSettlement`).toBe(false);

      // End screen (defeat): hides settlement CTA & Ash line, keeps Armory blocked, zero localStorage writes
      internals.sim.phase = 'defeat';
      internals.sim.summary = {
        outcome: 'defeat',
        finalTide: internals.sim.tide,
        kills: internals.sim.kills,
        score: internals.sim.score,
        scrap: internals.sim.scrap,
        elapsedMs: internals.sim.elapsedMs,
      };
      scene.update(32, 16);

      expect(internals.armoryPillLabel.visible, `${query}: end armoryPill`).toBe(false);
      expect(internals.settlementCtaLabel.visible, `${query}: end settlementCta`).toBe(false);
      expect(internals.overlayStats.text, `${query}: end stats`).not.toContain('灰烬收益');
      expect(internals.overlayHint.text, `${query}: end hint`).toBe('点击画布或按 R 立即重开');
      expect(scene.getRunSettlementViewState()?.isStressMode, `${query}: settlement view`).toBe(
        true,
      );

      internals.openArmory();
      internals.toggleArmory();
      internals.openArmoryFromSettlement();
      expect(internals.armoryOpen, `${query}: end armoryOpen`).toBe(false);
      expect(storageMap.size, `${query}: storage untouched`).toBe(0);

      scene.events.emit('shutdown');
    }
  });

  it('renders compact non-colliding tideLabel during upgrade phase under ?tide=10 while keeping normal upgrade label untouched', () => {
    const estimateWidthPx = (text: string, fontSizePx: number): number => {
      let units = 0;
      for (let i = 0; i < text.length; i += 1) {
        units += text.charCodeAt(i) > 0xff ? 1 : 0.56;
      }
      return units * fontSizePx;
    };

    // 1. Dev-jump ?tide=10 in upgrade phase (both rule_card and field_tuning)
    const devWin = createMockWindow('?tide=10');
    (globalThis as unknown as { window: MockWindowEnv }).window = devWin;
    const devScene = new AshtideScene();
    devScene.create();

    const devInternals = devScene as unknown as {
      sim: SimState;
      tideLabel: { text: string };
      statsLabel: { text: string };
    };
    devInternals.sim.phase = 'upgrade';
    devInternals.sim.activeDraftKind = 'rule_card';
    devInternals.sim.upgradeChoices = [
      { id: 'chassis-kill-vent', name: '杀烬急冷', category: '炮体改造', summary: 'test', kind: 'rule_card' },
    ];
    devScene.update(16, 16);
    expect(devInternals.tideLabel.text).toBe('第 10 潮·改写 [跳关 T10]');
    const ruleRightEdge = 16 + estimateWidthPx(devInternals.tideLabel.text, 18);
    const statsLeftEdge = 540 - 16 - estimateWidthPx(devInternals.statsLabel.text, 15);
    expect(ruleRightEdge).toBeLessThan(statsLeftEdge - 40);

    devInternals.sim.activeDraftKind = 'field_tuning';
    devInternals.sim.upgradeChoices = [
      { id: 'tuning-barrel-damage', name: '膛线校正', category: '野战整备', summary: 'test', kind: 'field_tuning' },
    ];
    devScene.update(32, 16);
    expect(devInternals.tideLabel.text).toBe('第 10 潮·整备 [跳关 T10]');
    const tuningRightEdge = 16 + estimateWidthPx(devInternals.tideLabel.text, 18);
    expect(tuningRightEdge).toBeLessThan(statsLeftEdge - 40);
    devScene.events.emit('shutdown');

    // 2. Normal run (no ?tide=) keeps exact original full upgrade tideLabel
    const normalWin = createMockWindow('');
    (globalThis as unknown as { window: MockWindowEnv }).window = normalWin;
    const normalScene = new AshtideScene();
    normalScene.create();
    const normalInternals = normalScene as unknown as {
      sim: SimState;
      tideLabel: { text: string };
    };
    normalInternals.sim.phase = 'upgrade';
    normalInternals.sim.activeDraftKind = 'rule_card';
    normalInternals.sim.upgradeChoices = [
      { id: 'chassis-kill-vent', name: '杀烬急冷', category: '炮体改造', summary: 'test', kind: 'rule_card' },
    ];
    normalScene.update(16, 16);
    expect(normalInternals.tideLabel.text).toBe('第 1 潮肃清 · 规则改写');
    normalScene.events.emit('shutdown');
  });

  it('omits [H] 军械库 from onboardingHintLabel in dev-jump (?tide=10, ?turret=) and ?stress=200 while keeping normal runs unchanged', () => {
    const readHint = (search: string): { text: string; visible: boolean } => {
      const mockWin = createMockWindow(search, new Map<string, string>());
      (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;
      const scene = new AshtideScene();
      scene.create();
      const internals = scene as unknown as {
        onboardingHintLabel: { text: string; visible: boolean };
      };
      const result = {
        text: internals.onboardingHintLabel.text,
        visible: internals.onboardingHintLabel.visible,
      };
      scene.events.emit('shutdown');
      return result;
    };

    const normal = readHint('');
    expect(normal.visible).toBe(true);
    expect(normal.text).toBe('瞄准 · Q/E换档 · 空格停火 · [H] 军械库');

    for (const devQuery of ['?tide=10', '?turret=ridgebreaker', '?tide=10&turret=ridgebreaker']) {
      const dev = readHint(devQuery);
      expect(dev.visible, devQuery).toBe(true);
      expect(dev.text, devQuery).toBe('瞄准 · Q/E换档 · 空格停火');
      expect(dev.text, devQuery).not.toContain('军械库');
    }

    const stress = readHint('?stress=200');
    expect(stress.visible).toBe(false);
    expect(stress.text).toBe('瞄准 · Q/E换档 · 空格停火');
    expect(stress.text).not.toContain('军械库');
  });

  it('exposes active sim turret id in window.__ashtideTelemetry().turret for normal and ?turret= overrides', () => {
    const check = (search: string, expectedTurretId: TurretId, expectedMetaSelectedId: TurretId) => {
      const mockWin = createMockWindow(search, new Map<string, string>());
      (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;
      const scene = new AshtideScene();
      scene.create();
      scene.update(16, 16);

      const telemetry = mockWin.__ashtideTelemetry?.();
      expect(telemetry?.turret.id, search).toBe(expectedTurretId);
      expect(telemetry?.meta.selectedTurretId, search).toBe(expectedMetaSelectedId);

      scene.events.emit('shutdown');
    };

    check('', 'ashrain', 'ashrain');
    check('?turret=ridgebreaker', 'ridgebreaker', 'ashrain');
    check('?tide=10&turret=ridgebreaker', 'ridgebreaker', 'ashrain');
    check('?tide=10&turret=tidereel', 'tidereel', 'ashrain');
  });

  it('uses full IMPLEMENTED_UPGRADE_CARDS pool on fresh storage during ?tide=10 while keeping normal runs restricted to starter cards', () => {
    const lockedMetaCardIds = [
      'chassis-cold-bore-chamber',
      'survival-recoil-bulwark',
      'ballistics-shrapnel-deathburst',
      'tide-glass-bounty',
    ] as const;

    // 1. Fresh storage with ?tide=10&turret=tidereel has full ALL_IMPLEMENTED_UPGRADE_CARDS eligibility (baseline + expansion)
    const devStorage = new Map<string, string>();
    const devWin = createMockWindow('?seed=42&tide=10&turret=tidereel', devStorage);
    (globalThis as unknown as { window: MockWindowEnv }).window = devWin;
    const devScene = new AshtideScene();
    devScene.create();

    const devInternals = devScene as unknown as { sim: SimState };
    const remainingDevChoices = rollUpgradeChoices(
      devInternals.sim,
      ALL_IMPLEMENTED_UPGRADE_CARDS.length,
    );
    const allCardIds = new Set(ALL_IMPLEMENTED_UPGRADE_CARDS.map((c) => c.id));
    const devEligibleUnion = new Set<string>([
      ...devInternals.sim.appliedUpgrades.filter((id) => allCardIds.has(id)),
      ...remainingDevChoices.map((c) => c.id),
    ]);
    const appliedExclusiveGroups = new Set(
      devInternals.sim.appliedUpgrades
        .map((id) => ALL_IMPLEMENTED_UPGRADE_CARDS.find((c) => c.id === id)?.draftPolicy.exclusiveGroup)
        .filter((g): g is string => typeof g === 'string' && g.length > 0),
    );
    const appliedDevIds = new Set(devInternals.sim.appliedUpgrades);
    const appliedConflictBlockedIds = new Set<string>();
    for (const id of appliedDevIds) {
      const appliedDef = ALL_IMPLEMENTED_UPGRADE_CARDS.find((c) => c.id === id);
      if (
        appliedDef !== undefined &&
        'conflictsWithCardIds' in appliedDef.draftPolicy &&
        appliedDef.draftPolicy.conflictsWithCardIds !== undefined
      ) {
        for (const cid of appliedDef.draftPolicy.conflictsWithCardIds) {
          appliedConflictBlockedIds.add(cid);
        }
      }
    }
    const conflictsWithApplied = (c: (typeof ALL_IMPLEMENTED_UPGRADE_CARDS)[number]): boolean =>
      appliedConflictBlockedIds.has(c.id) ||
      ('conflictsWithCardIds' in c.draftPolicy &&
        (c.draftPolicy.conflictsWithCardIds ?? []).some((cid) => appliedDevIds.has(cid)));
    const cardRequiresBurn = (c: (typeof ALL_IMPLEMENTED_UPGRADE_CARDS)[number]): boolean =>
      'requiresBurnSource' in c.draftPolicy && c.draftPolicy.requiresBurnSource === true;
    const simHasBurnSource = (sim: SimState): boolean =>
      (sim.turret.spec.burnDurationSec ?? 0) > 0 ||
      sim.expansionMods?.hasEmberDetonator === true ||
      sim.expansionMods?.hasSlagMineStake === true;
    const cardRequiresStatus = (c: (typeof ALL_IMPLEMENTED_UPGRADE_CARDS)[number]): boolean =>
      'requiresStatusSource' in c.draftPolicy && c.draftPolicy.requiresStatusSource === true;
    const simHasStatusSource = (sim: SimState): boolean =>
      simHasBurnSource(sim) ||
      sim.cardMods.snareDurationSec > 0 ||
      sim.expansionMods?.hasQuenchDischarge === true ||
      sim.expansionMods?.hasSlagBleedCooler === true ||
      sim.expansionMods?.hasSkewerRupture === true ||
      sim.expansionMods?.hasArcConductor === true ||
      sim.expansionMods?.hasShredResonance === true;
    const devHasBurn = simHasBurnSource(devInternals.sim);
    const devHasStatus = simHasStatusSource(devInternals.sim);
    const expectedFullTidereelCards = ALL_IMPLEMENTED_UPGRADE_CARDS.filter(
      (c) =>
        !(c.draftPolicy.excludedTurrets ?? []).includes('tidereel') &&
        (!cardRequiresBurn(c) || devHasBurn || devEligibleUnion.has(c.id)) &&
        (!cardRequiresStatus(c) || devHasStatus || devEligibleUnion.has(c.id)) &&
        (devEligibleUnion.has(c.id) ||
          ((!c.draftPolicy.exclusiveGroup || !appliedExclusiveGroups.has(c.draftPolicy.exclusiveGroup)) &&
            !conflictsWithApplied(c))),
    );

    expect(devEligibleUnion.size).toBe(expectedFullTidereelCards.length);
    const devPoolCardIds = new Set(devInternals.sim.expansionMods?.poolCardIds ?? []);
    for (const lockedId of lockedMetaCardIds) {
      expect(devPoolCardIds.has(lockedId), `dev ?tide=10 pool must include ${lockedId}`).toBe(true);
      const lockedDef = ALL_IMPLEMENTED_UPGRADE_CARDS.find((c) => c.id === lockedId)!;
      const blockedByApplied =
        !appliedDevIds.has(lockedId) &&
        ((lockedDef.draftPolicy.exclusiveGroup !== undefined &&
          appliedExclusiveGroups.has(lockedDef.draftPolicy.exclusiveGroup)) ||
          conflictsWithApplied(lockedDef));
      expect(
        devEligibleUnion.has(lockedId),
        `dev ?tide=10 should include ${lockedId} unless blocked by fast-forward conflict`,
      ).toBe(!blockedByApplied);
    }
    expect(devStorage.size).toBe(0);
    devScene.events.emit('shutdown');

    // 2. Fresh storage normal run combines starter metaOptions.upgradeCards + expansion cards while keeping locked baseline cards locked
    const normalStorage = new Map<string, string>();
    const normalWin = createMockWindow('', normalStorage);
    (globalThis as unknown as { window: MockWindowEnv }).window = normalWin;
    const normalScene = new AshtideScene();
    normalScene.create();

    const normalInternals = normalScene as unknown as { sim: SimState };
    const starterMetaCards = normalScene.getMetaStore().buildSimOptions().upgradeCards;
    normalInternals.sim.tide = 10;
    const normalChoices = rollUpgradeChoices(
      normalInternals.sim,
      ALL_IMPLEMENTED_UPGRADE_CARDS.length,
    );
    const normalPoolIds = new Set(normalChoices.map((c) => c.id));
    for (const lockedId of lockedMetaCardIds) {
      expect(normalPoolIds.has(lockedId), `normal run must keep ${lockedId} locked`).toBe(false);
    }
    const expectedNormalCards = [
      ...starterMetaCards,
      ...EXPANSION_IMPLEMENTED_CARDS.filter(
        (exp) => !starterMetaCards.some((base) => base.id === exp.id),
      ),
    ];
    const normalHasBurn = simHasBurnSource(normalInternals.sim);
    const normalHasStatus = simHasStatusSource(normalInternals.sim);
    expect(countEligibleUpgrades(normalInternals.sim)).toBe(
      expectedNormalCards.filter(
        (c) =>
          !(c.draftPolicy.excludedTurrets ?? []).includes('ashrain') &&
          (!cardRequiresBurn(c) || normalHasBurn) &&
          (!cardRequiresStatus(c) || normalHasStatus),
      ).length,
    );
    const eligibleExpansionForAshrain = EXPANSION_IMPLEMENTED_CARDS.filter(
      (c) =>
        !(c.draftPolicy.excludedTurrets ?? []).includes('ashrain') &&
        (!cardRequiresBurn(c) || normalHasBurn) &&
        (!cardRequiresStatus(c) || normalHasStatus),
    );
    for (const expCard of eligibleExpansionForAshrain) {
      expect(normalPoolIds.has(expCard.id), `normal run should include ${expCard.id}`).toBe(true);
    }
    // [P0-3] #37 ballistics-scorch-fuel-air is excluded on ashrain without #36, becomes eligible once #36 is applied, and is eligible natively on cinderlob!
    expect(normalPoolIds.has('ballistics-scorch-fuel-air')).toBe(false);
    expect(applyUpgradeCard(normalInternals.sim, 'ballistics-ember-detonator')).toBe(true);
    const afterEmberIds = new Set(
      rollUpgradeChoices(normalInternals.sim, ALL_IMPLEMENTED_UPGRADE_CARDS.length).map((c) => c.id),
    );
    expect(afterEmberIds.has('ballistics-scorch-fuel-air')).toBe(true);
    normalScene.events.emit('shutdown');

    const cinderDevStorage = new Map<string, string>();
    const cinderDevWin = createMockWindow('?seed=42&tide=10&turret=cinderlob', cinderDevStorage);
    (globalThis as unknown as { window: MockWindowEnv }).window = cinderDevWin;
    const cinderDevScene = new AshtideScene();
    cinderDevScene.create();
    const cinderInternals = cinderDevScene as unknown as { sim: SimState };
    const cinderUnion = new Set<string>([
      ...cinderInternals.sim.appliedUpgrades,
      ...rollUpgradeChoices(cinderInternals.sim, ALL_IMPLEMENTED_UPGRADE_CARDS.length).map((c) => c.id),
    ]);
    expect(cinderUnion.has('ballistics-scorch-fuel-air')).toBe(true);
    cinderDevScene.events.emit('shutdown');
  });

  it('isolates Round 2A Settlement milestones, breakdown, New Best, rolling audio, and TurretShowcase from dev-jump runs even with pre-seeded Ash', () => {
    for (const query of ['?tide=10', '?turret=ridgebreaker', '?tide=10&turret=ridgebreaker']) {
      for (const outcome of ['defeat', 'victory'] as const) {
        const storageMap = new Map<string, string>();
        const mockWin = createMockWindow(query, storageMap);
        (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

        const scene = new AshtideScene();
        // Pre-seed MetaProgressionStore with affordable unlock (200 Ash >= 80 ridgebreaker) and lower bestTide (3 < 10)
        scene.getMetaStore().resetForTesting({
          ash: 200,
          totalAshEarned: 200,
          stats: { runsCompleted: 1, victories: 0, bestTide: 3, totalKills: 30 },
        });
        const setItemSpy = vi.spyOn(mockWin.localStorage, 'setItem');
        const settleSpy = vi.spyOn(scene.getMetaStore(), 'settleRun');
        setItemSpy.mockClear();

        scene.create();
        scene.update(16, 16);

        const internals = scene as unknown as {
          sim: SimState;
          armoryOpen: boolean;
          turretShowcase: { isOpen: () => boolean };
          soundEngine: {
            playThrottleChange: (nextTier: number, prevTier: number) => void;
            playTideChime: () => void;
          };
          armoryPillLabel: { visible: boolean };
          settlementBreakdownLabel: { visible: boolean; text: string };
          settlementNewBestLabel: { visible: boolean; text: string };
          settlementMilestoneLabel: { visible: boolean; text: string };
          settlementCtaLabel: { visible: boolean };
          overlayStats: { text: string };
          overlayHint: { text: string };
          consumeSimEvents: (events: readonly unknown[]) => boolean;
          openArmory: () => void;
          toggleArmory: () => void;
          openArmoryFromSettlement: () => void;
          openTurretShowcase: (id: TurretId, mode: 'unlock' | 'preview') => void;
        };

        const tickAudioSpy = vi.spyOn(internals.soundEngine, 'playThrottleChange');
        const chimeAudioSpy = vi.spyOn(internals.soundEngine, 'playTideChime');

        // Direct TurretShowcase opening must also be blocked in dev-jump mode
        internals.openTurretShowcase('ridgebreaker', 'preview');
        expect(internals.turretShowcase.isOpen(), `${query}/${outcome}: showcase blocked in combat`).toBe(
          false,
        );

        // Trigger end-of-run via run_end event at Tide 10 (exceeding pre-seeded bestTide=3)
        internals.sim.phase = outcome;
        internals.sim.summary = {
          outcome,
          finalTide: 10,
          kills: 180,
          score: 4200,
          scrap: 420,
          elapsedMs: 240_000,
        };
        internals.consumeSimEvents([
          {
            type: 'run_end',
            tick: 900,
            outcome,
            finalTide: 10,
            kills: 180,
            score: 4200,
          },
        ]);

        // Advance across full 900ms settlement roll + steady post-roll frames
        for (let t = 32; t <= 1200; t += 50) {
          scene.update(t, 50);
        }

        // Meta store & localStorage must never be mutated
        expect(settleSpy, `${query}/${outcome}: settleRun never called`).not.toHaveBeenCalled();
        expect(setItemSpy, `${query}/${outcome}: localStorage.setItem never called`).not.toHaveBeenCalled();
        const metaAfter = scene.getMetaStore().getState();
        expect(metaAfter.ash, `${query}/${outcome}: ash unchanged`).toBe(200);
        expect(metaAfter.totalAshEarned, `${query}/${outcome}: totalAshEarned unchanged`).toBe(200);
        expect(metaAfter.stats.runsCompleted, `${query}/${outcome}: runsCompleted unchanged`).toBe(1);
        expect(metaAfter.stats.bestTide, `${query}/${outcome}: bestTide unchanged`).toBe(3);

        // View state & all Round 2A Settlement meta widgets must be hidden just like stress mode
        const view = scene.getRunSettlementViewState();
        expect(view, `${query}/${outcome}: settlement view present`).not.toBeNull();
        expect(view!.isStressMode).toBe(true);
        expect(view!.settlement).toBeNull();
        expect(view!.ashBreakdownText).toBe('');
        expect(view!.newBestBadgeText).toBe('');
        expect(view!.hasAffordableUnlock).toBe(false);
        expect(view!.unlockTeaserText).toBe('');
        expect(view!.unlockProgressRatio).toBe(0);
        expect(view!.secondaryHintText).toBe('点击画布或按 R 立即重开');

        expect(internals.settlementBreakdownLabel.visible, `${query}/${outcome}: breakdown hidden`).toBe(
          false,
        );
        expect(internals.settlementNewBestLabel.visible, `${query}/${outcome}: newBest hidden`).toBe(
          false,
        );
        expect(internals.settlementMilestoneLabel.visible, `${query}/${outcome}: milestone hidden`).toBe(
          false,
        );
        expect(internals.settlementCtaLabel.visible, `${query}/${outcome}: CTA hidden`).toBe(false);
        expect(internals.armoryPillLabel.visible, `${query}/${outcome}: pill hidden`).toBe(false);
        expect(internals.overlayStats.text).not.toContain('灰烬收益');
        expect(internals.overlayHint.text).toBe('点击画布或按 R 立即重开');

        // Zero Settlement rolling tick or completion chime audio
        expect(tickAudioSpy, `${query}/${outcome}: no roll tick audio`).not.toHaveBeenCalled();
        expect(chimeAudioSpy, `${query}/${outcome}: no roll chime audio`).not.toHaveBeenCalled();

        // Armory and TurretShowcase remain strictly blocked on end screen
        internals.openArmory();
        internals.toggleArmory();
        internals.openArmoryFromSettlement();
        internals.openTurretShowcase('mawbore', 'unlock');
        expect(internals.armoryOpen).toBe(false);
        expect(internals.turretShowcase.isOpen()).toBe(false);

        scene.events.emit('shutdown');
      }
    }
  });

  it('preserves active bossDeathFx across freezeEndPhaseVisuals("victory") while resetting it on freezeEndPhaseVisuals("defeat")', () => {
    const mockWin = createMockWindow('?tide=10', new Map<string, string>());
    (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

    const scene = new AshtideScene();
    scene.create();

    const internals = scene as unknown as {
      bossDeathFx: { isActive: () => boolean };
      consumeSimEvents: (events: readonly unknown[]) => boolean;
      freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
    };

    internals.consumeSimEvents([
      {
        type: 'kill',
        tick: 120,
        targetId: 99,
        kind: 'tidebringer-veilcaster',
        x: 270,
        y: 300,
        isBoss: true,
        reward: 120,
      },
    ]);
    expect(internals.bossDeathFx.isActive()).toBe(true);

    // Victory must preserve Boss death fireworks animation behind victory overlay
    internals.freezeEndPhaseVisuals('victory');
    expect(internals.bossDeathFx.isActive()).toBe(true);

    // Defeat must immediately reset Boss death FX
    internals.freezeEndPhaseVisuals('defeat');
    expect(internals.bossDeathFx.isActive()).toBe(false);

    scene.events.emit('shutdown');
  });

  it('[R25-8 P2] clears preStepProjectiles slots, preHitIdsRef references, and preStepProjectileCount on freezeEndPhaseVisuals and enterUpgradePhase', () => {
    const mockWin = createMockWindow('?tide=10', new Map<string, string>());
    (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

    const scene = new AshtideScene();
    scene.create();

    interface PreStepSnap {
      id: number;
      x: number;
      y: number;
      vx: number;
      vy: number;
      inRedline: boolean;
      hitsRemaining: number;
      matchRadius: number;
      preHitIdsRef: readonly number[] | null;
      preHitIdsLen: number;
    }

    const internals = scene as unknown as {
      preStepProjectiles: PreStepSnap[];
      preStepProjectileCount: number;
      preStepProjById: Map<number, PreStepSnap>;
      freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
      enterUpgradePhase: () => void;
    };

    const seedStaleSnapshots = (): void => {
      const staleHitIds = [101, 202, 303];
      const snap: PreStepSnap = {
        id: 777,
        x: 270,
        y: 400,
        vx: 0,
        vy: -500,
        inRedline: true,
        hitsRemaining: 4,
        matchRadius: 48,
        preHitIdsRef: staleHitIds,
        preHitIdsLen: 3,
      };
      internals.preStepProjectiles.length = 0;
      internals.preStepProjectiles.push(snap);
      internals.preStepProjectileCount = 1;
      internals.preStepProjById.set(777, snap);
    };

    // Victory end-phase freeze must release all preStepProjectiles refs & reset count
    seedStaleSnapshots();
    internals.freezeEndPhaseVisuals('victory');
    expect(internals.preStepProjectileCount).toBe(0);
    expect(internals.preStepProjById.size).toBe(0);
    expect(internals.preStepProjectiles[0]?.preHitIdsRef).toBeNull();

    // Defeat end-phase freeze must release all preStepProjectiles refs & reset count
    seedStaleSnapshots();
    internals.freezeEndPhaseVisuals('defeat');
    expect(internals.preStepProjectileCount).toBe(0);
    expect(internals.preStepProjById.size).toBe(0);
    expect(internals.preStepProjectiles[0]?.preHitIdsRef).toBeNull();

    // Entering upgrade overlay must also release all preStepProjectiles refs & reset count
    seedStaleSnapshots();
    internals.enterUpgradePhase();
    expect(internals.preStepProjectileCount).toBe(0);
    expect(internals.preStepProjById.size).toBe(0);
    expect(internals.preStepProjectiles[0]?.preHitIdsRef).toBeNull();

    scene.events.emit('shutdown');
  });

  it('[R26-8 P2] prunes dead entity IDs from idStringCache during updateVisualEffects after silent Aegis/VentBarrier breach removals', () => {
    const mockWin = createMockWindow('?tide=5', new Map<string, string>());
    (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

    const scene = new AshtideScene();
    scene.create();

    const internals = scene as unknown as {
      sim: SimState;
      idStringCache: Map<number, string>;
      getEntityIdKey: (id: number) => string;
      updateVisualEffects: (rawDtMs: number, effDtMs: number) => void;
    };

    // Seed 5 cached entity IDs as if they were damaged earlier, then silently removed by Aegis/VentBarrier breach
    for (let id = 5001; id <= 5005; id += 1) {
      expect(internals.getEntityIdKey(id)).toBe(String(id));
    }
    expect(internals.idStringCache.size).toBeGreaterThanOrEqual(5);

    // Clear live ashers (simulating silent breach compaction with 0 kill & 0 turret_hit events)
    internals.sim.ashers.length = 0;
    internals.updateVisualEffects(16.6, 16.6);

    expect(internals.idStringCache.size).toBe(0);

    scene.events.emit('shutdown');
  });

  it('[R27-6 P2] clears asherById cache on upgrade/end-phase transitions and periodically prunes dead idStringCache entries even when idStringCache.size <= liveAsherCount', () => {
    const mockWin = createMockWindow('?tide=5', new Map<string, string>());
    (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

    const scene = new AshtideScene();
    scene.create();

    const internals = scene as unknown as {
      sim: SimState;
      asherById: Map<number, unknown>;
      idStringCache: Map<number, string>;
      getEntityIdKey: (id: number) => string;
      findAsherById: (id: number) => unknown;
      freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
      enterUpgradePhase: () => void;
      updateVisualEffects: (rawDtMs: number, effDtMs: number) => void;
    };

    // Part A: Populate asherById via findAsherById(), then clear sim.ashers & transition to upgrade / victory
    const baseAsher = internals.sim.ashers[0];
    const syntheticAshers = Array.from({ length: 40 }, (_, i) => ({
      ...(baseAsher ?? {
        kind: 'ash-dragger',
        archetype: 'crawler',
        x: 200,
        y: 200,
        prevX: 200,
        prevY: 200,
        vx: 0,
        vy: 30,
        radius: 12,
        hp: 40,
        maxHp: 40,
        armor: 0,
        damage: 8,
        reward: 5,
        speed: 30,
        kbResist: 0,
        isBoss: false,
        hitFlashMs: 0,
      }),
      id: 7000 + i,
    }));
    internals.sim.ashers = syntheticAshers as SimState['ashers'];
    expect(internals.findAsherById(7000)).toBeDefined();
    expect(internals.asherById.size).toBe(40);

    internals.sim.ashers = [];
    internals.enterUpgradePhase();
    expect(internals.asherById.size).toBe(0);

    // Re-populate & verify freezeEndPhaseVisuals('victory') also clears asherById
    internals.sim.ashers = syntheticAshers as SimState['ashers'];
    expect(internals.findAsherById(7000)).toBeDefined();
    expect(internals.asherById.size).toBe(40);
    internals.sim.ashers = [];
    internals.freezeEndPhaseVisuals('victory');
    expect(internals.asherById.size).toBe(0);

    // Part B: Dense wave (80 living ashers) with 50 dead silently-breached IDs cached (50 <= 80!)
    const denseLive = Array.from({ length: 80 }, (_, i) => ({
      ...syntheticAshers[0]!,
      id: 8000 + i,
    }));
    internals.sim.ashers = denseLive as SimState['ashers'];
    internals.idStringCache.clear();
    for (let i = 0; i < 50; i += 1) {
      internals.getEntityIdKey(9000 + i); // dead breached IDs not in denseLive
    }
    expect(internals.idStringCache.size).toBe(50);

    for (let f = 0; f < 35; f += 1) {
      internals.updateVisualEffects(16.6, 16.6);
    }
    expect(internals.idStringCache.size).toBe(0);

    scene.events.emit('shutdown');
  });

  it('[QA-02:54 P2] clips main dashed sightline strictly inside [roadLeft, roadRight] and below TOP_ENGAGE_Y at steep lateral aim angles', () => {
    const mockWin = createMockWindow('?tide=5&turret=tidereel', new Map<string, string>());
    (globalThis as unknown as { window: MockWindowEnv }).window = mockWin;

    const scene = new AshtideScene();
    scene.create();

    const internals = scene as unknown as {
      sim: SimState;
      aimX: number;
      aimY: number;
      worldGfx: {
        fillTriangle: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => unknown;
      };
      renderInterp: { snap: (sim: SimState) => void };
      renderWorld: (alpha: number) => void;
    };

    const recorded: Array<{ x0: number; y0: number; x1: number; y1: number; x2: number; y2: number }> = [];
    const origFillTriangle = internals.worldGfx.fillTriangle.bind(internals.worldGfx);
    internals.worldGfx.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
      recorded.push({ x0, y0, x1, y1, x2, y2 });
      return origFillTriangle(x0, y0, x1, y1, x2, y2);
    };

    const roadLeft = internals.sim.world.roadLeft;
    const roadRight = internals.sim.world.roadRight;
    const defenseLineY = internals.sim.world.defenseLineY;
    // Isolate sightline + aim-preview triangles: #55 shoulder_autocannon intentionally mounts pods on outer shoulders (x=34/506)
    internals.sim.deployables = [];

    for (const aim of [
      { label: 'steep-left', x: roadLeft, y: 650 },
      { label: 'steep-right', x: roadRight, y: 650 },
    ]) {
      recorded.length = 0;
      internals.aimX = aim.x;
      internals.aimY = aim.y;
      internals.sim.turret.aimAngle = Math.atan2(
        aim.y - internals.sim.turret.y,
        aim.x - internals.sim.turret.x,
      );
      internals.renderInterp.snap(internals.sim);
      internals.renderWorld(1);

      expect(recorded.length).toBeGreaterThan(10);
      // Every worldGfx triangle inside the combat lane vertical band [74, defenseLineY - 2]
      // (sightline + aim preview) must stay strictly within [roadLeft, roadRight]
      for (const t of recorded) {
        const minY = Math.min(t.y0, t.y1, t.y2);
        const maxY = Math.max(t.y0, t.y1, t.y2);
        if (maxY < defenseLineY - 2 && minY > 0) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(
              x,
              `${aim.label} sightline/preview triangle vertex X=${x.toFixed(1)} leaked past roadLeft=${roadLeft}`,
            ).toBeGreaterThanOrEqual(roadLeft - 1e-3);
            expect(
              x,
              `${aim.label} sightline/preview triangle vertex X=${x.toFixed(1)} leaked past roadRight=${roadRight}`,
            ).toBeLessThanOrEqual(roadRight + 1e-3);
          }
        }
      }
    }

    scene.events.emit('shutdown');
  });

  it('[P0-1] fast-forwarding to startTide: 6 with includeExpansionCards: true records lastOfferedRuleCardIds & consecutiveNoExpansionDrafts while baseline stays undefined', () => {
    const expSim = createSimState(88101, {
      startTide: 6,
      totalTides: 10,
      includeExpansionCards: true,
    });
    expect(expSim.tide).toBe(6);
    expect(expSim.expansionMods).toBeDefined();
    expect(expSim.expansionMods!.lastOfferedRuleCardIds.length).toBeGreaterThan(0);
    expect(expSim.expansionMods!.poolCardIds.length).toBe(ALL_IMPLEMENTED_UPGRADE_CARDS.length);

    const baseSim = createSimState(88101, {
      startTide: 6,
      totalTides: 10,
    });
    expect(baseSim.tide).toBe(6);
    expect(baseSim.expansionMods).toBeUndefined();
  });
});
