import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_BY_ID, HEAT_MAX, TURRETS, TURRET_BY_ID, type TurretId, type UpgradeCardDef } from '../src/data/index.ts';
import {
  MAX_BEST_TIDE,
  MAX_SAFE_META_INT,
  MAX_UNLOCKED_CARDS,
  META_BONUSES,
  META_BONUS_BY_ID,
  META_CARD_UNLOCKS,
  META_CARD_UNLOCK_BY_ID,
  META_GATED_CARD_IDS,
  META_SAVE_BACKUP_KEY,
  META_SAVE_FUTURE_BACKUP_KEY,
  META_SAVE_KEY,
  META_SAVE_SCHEMA_VERSION,
  META_TURRET_UNLOCKS,
  MetaProgressionStore,
  STARTER_CARD_IDS,
  STARTER_TURRET_ID,
  calculateRunAshSettlement,
  canonicalStringify,
  computeMetaChecksum,
  computeMetaMilestones,
  createDefaultMetaSaveData,
  createMetaSaveEnvelope,
  inspectExternalMetaSave,
  isValidMetaCardId,
  loadMetaSave,
  loadMetaSaveWithRaw,
  mergeMonotonicMetaSave,
  migrateAndSanitizeMetaSave,
  readMetaSaveBackupRaw,
  readMetaSaveRawPair,
  resolveUnlockedUpgradeCards,
  saveMetaSave,
  saveMetaSaveWithRaw,
  type MetaBonusId,
  type MetaLoadStatus,
  type MetaOnboardingState,
  type MetaSaveEnvelope,
  type MetaUnlockMilestones,
  type StorageLike,
} from '../src/meta/index.ts';
import {
  ARMORY_CARD_CONCISE_TAGS,
  ARMORY_CARD_TILE_MAX_WIDTH_PX,
  buildRunSettlementViewState,
  estimateCjk11PxWidth,
  formatArmoryCardExclusionTag,
  formatArmoryCardTileSubtext,
  formatAshBreakdownText,
  type RunSettlementViewInput,
} from '../src/game/settlementFlow.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_MAX_HP,
  DEFAULT_TIDE_CLEAR_REPAIR,
  DEFAULT_TURRET_SPEC,
  EXPANSION_IMPLEMENTED_CARDS,
  IMPLEMENTED_UPGRADE_CARDS,
  createSimState,
  hashSimState,
  rollUpgradeChoices,
  stepSim,
  turretDefToCreateSimOptions,
  turretDefToSimSpec,
} from '../src/sim/index.ts';

// ---- Minimal Phaser mock for AshtideScene Armory bridge verification ----
const { MockSceneBase, createMemoryStorage } = vi.hoisted(() => {
  type Listener = (...args: readonly unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Array<{ fn: Listener; once: boolean }>>();

    public on(ev: string, fn: Listener): this {
      const list = this.map.get(ev) ?? [];
      list.push({ fn, once: false });
      this.map.set(ev, list);
      return this;
    }

    public once(ev: string, fn: Listener): this {
      const list = this.map.get(ev) ?? [];
      list.push({ fn, once: true });
      this.map.set(ev, list);
      return this;
    }

    public off(ev: string, fn?: Listener): this {
      if (!fn) {
        this.map.delete(ev);
        return this;
      }
      const list = this.map.get(ev);
      if (list) {
        const next = list.filter((entry) => entry.fn !== fn);
        if (next.length === 0) {
          this.map.delete(ev);
        } else {
          this.map.set(ev, next);
        }
      }
      return this;
    }

    public emit(ev: string, ...args: readonly unknown[]): void {
      const list = this.map.get(ev);
      if (!list) {
        return;
      }
      const snap = [...list];
      const keep = list.filter((entry) => !entry.once);
      if (keep.length === 0) {
        this.map.delete(ev);
      } else {
        this.map.set(ev, keep);
      }
      for (let i = 0; i < snap.length; i += 1) {
        snap[i]!.fn(...args);
      }
    }
  }

  class StubGraphics {
    public depth = 0;
    public lastFillColor = 0;
    public lastFillAlpha = 1;
    public readonly fillRects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      color: number;
      alpha: number;
    }> = [];

    public clear(): this {
      this.fillRects.length = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.lastFillColor = color;
      this.lastFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(x = 0, y = 0, w = 0, h = 0): this {
      this.fillRects.push({
        x,
        y,
        w,
        h,
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
      });
      return this;
    }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public fillPath(): this { return this; }
    public strokePath(): this { return this; }
    public setDepth(d = 0): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setScale(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class StubText {
    public x: number;
    public y: number;
    public text: string;
    public depth = 0;
    public visible = true;
    public alpha = 1;
    public width = 60;
    public fontSizePx: number;
    public lineSpacing: number;
    public style: { color: string; fontSize: string; resolution: number };
    public context = { measureText: (s: string) => ({ width: s.length * 9 }) };

    public constructor(
      x: number,
      y: number,
      text: string,
      style?: { color?: string; fontSize?: string; lineSpacing?: number },
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      const fsStr = style?.fontSize ?? '14px';
      const parsedFs = Number.parseFloat(fsStr);
      this.fontSizePx = Number.isFinite(parsedFs) ? parsedFs : 14;
      this.lineSpacing = style?.lineSpacing ?? 0;
      this.style = {
        color: style?.color ?? '#ffffff',
        fontSize: fsStr,
        resolution: 2,
      };
    }

    public setOrigin(): this { return this; }
    public setDepth(d = 0): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setFontSize(size: number | string): this {
      this.fontSizePx = typeof size === 'string' ? Number.parseFloat(size) : size;
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setLineSpacing(sp: number): this { this.lineSpacing = sp; return this; }
    public setStroke(): this { return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(r: number): this { this.style.resolution = r; return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), { width: 540, height: 960 });
    public readonly textures = {
      exists: () => false,
      remove: () => {},
    };
    public scrollX = 0;
    public scrollY = 0;
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly cameras = {
      main: {
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: (x: number, y: number) => {
          this.scrollX = x;
          this.scrollY = y;
        },
      },
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      image: () => new StubImage(),
      text: (
        x: number,
        y: number,
        text: string,
        style?: { color?: string; fontSize?: string; lineSpacing?: number },
      ) => new StubText(x, y, text, style),
    };
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: {
        addKey: (code: number): StubKey => {
          const k = new StubKey();
          this.keysByCode.set(code, k);
          return k;
        },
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

  function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
    readonly map: Map<string, string>;
  } {
    const map = new Map<string, string>(Object.entries(initial));
    return {
      map,
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
    };
  }

  return { MockSceneBase, createMemoryStorage };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          Q: 81,
          E: 69,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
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
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

describe('src/meta architecture isolation', () => {
  it('contains zero Phaser or hard DOM imports/references inside src/meta/', () => {
    const metaDir = resolve(process.cwd(), 'src', 'meta');
    const files = readdirSync(metaDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(5);

    const forbidden: ReadonlyArray<{ readonly label: string; readonly regex: RegExp }> = [
      { label: 'phaser', regex: /\bphaser\b/i },
      { label: 'document global', regex: /\bdocument\b/ },
      { label: 'DOM element', regex: /\bHTML(?:Element|CanvasElement|DivElement)\b/ },
    ];

    const violations: string[] = [];
    for (const file of files) {
      const content = readFileSync(join(metaDir, file), 'utf8');
      for (const check of forbidden) {
        if (check.regex.test(content)) {
          violations.push(`${file}: matched ${check.label}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});

describe('Ash settlement formula', () => {
  it('computes victory, defeat, 0-kill defeat, and ash_salvage bonus multipliers accurately', () => {
    // 1. Victory on Tide 20 with 200 kills, salvage level 0 (tide-sys calibrated economy)
    const vic0 = calculateRunAshSettlement(
      { outcome: 'victory', finalTide: 20, kills: 200 },
      0,
      10,
      50,
    );
    expect(vic0.tideAsh).toBe(20 * 5); // 100
    expect(vic0.killAsh).toBe(Math.floor(200 * 0.04)); // 8
    expect(vic0.victoryBonusAsh).toBe(75);
    expect(vic0.salvageMultiplier).toBe(1);
    expect(vic0.totalAshEarned).toBe(183);
    expect(vic0.previousAsh).toBe(50);
    expect(vic0.newAshBalance).toBe(233);
    expect(vic0.isNewBestTide).toBe(true);
    expect(vic0.newBestTide).toBe(20);

    // 1b. Realistic T20 full-clear horde density (~2526 kills) matches tide-sys table (276 Lv0 / 386 Lv4)
    const vicHorde0 = calculateRunAshSettlement(
      { outcome: 'victory', finalTide: 20, kills: 2526 },
      0,
      0,
    );
    expect(vicHorde0.totalAshEarned).toBe(276);
    const vicHorde4 = calculateRunAshSettlement(
      { outcome: 'victory', finalTide: 20, kills: 2526 },
      4,
      0,
    );
    expect(vicHorde4.totalAshEarned).toBe(386);

    // 2. Victory with max ash_salvage level 4 (+40%)
    const vic4 = calculateRunAshSettlement(
      { outcome: 'victory', finalTide: 20, kills: 200 },
      4,
      20,
      100,
    );
    expect(vic4.salvageLevel).toBe(4);
    expect(vic4.salvageMultiplier).toBe(1.4);
    expect(vic4.totalAshEarned).toBe(Math.round(183 * 1.4)); // 256
    expect(vic4.isNewBestTide).toBe(false);
    expect(vic4.newAshBalance).toBe(356);

    // 3. Defeat on Tide 1 with 0 kills -> 0 Ash
    const zeroKillDefeat = calculateRunAshSettlement(
      { outcome: 'defeat', finalTide: 1, kills: 0 },
      2,
      0,
    );
    expect(zeroKillDefeat.tideAsh).toBe(0);
    expect(zeroKillDefeat.killAsh).toBe(0);
    expect(zeroKillDefeat.victoryBonusAsh).toBe(0);
    expect(zeroKillDefeat.totalAshEarned).toBe(0);

    // 4. Defeat on Tide 1 with 1 kill -> +4 tide participation Ash
    const oneKillDefeat = calculateRunAshSettlement(
      { outcome: 'defeat', finalTide: 1, kills: 1 },
      0,
      0,
    );
    expect(oneKillDefeat.tideAsh).toBe(4);
    expect(oneKillDefeat.killAsh).toBe(0);
    expect(oneKillDefeat.totalAshEarned).toBe(4);

    // 5. Defeat on Tide 8 with 120 kills, salvage Lv.3 (+30%)
    const midDefeat = calculateRunAshSettlement(
      { outcome: 'defeat', finalTide: 8, kills: 120 },
      3,
      5,
    );
    expect(midDefeat.tideAsh).toBe(7 * 4 + 4); // 32
    expect(midDefeat.killAsh).toBe(4);
    expect(midDefeat.victoryBonusAsh).toBe(0);
    expect(midDefeat.salvageMultiplier).toBe(1.3);
    expect(midDefeat.totalAshEarned).toBe(Math.round((32 + 4) * 1.3)); // 47
    expect(midDefeat.isNewBestTide).toBe(true);

    // 5b. Average T8 horde defeat (454 kills, Lv0) yields 50 Ash -> 2nd turret (80) unlocked on Run 2
    const avgT8Defeat = calculateRunAshSettlement(
      { outcome: 'defeat', finalTide: 8, kills: 454 },
      0,
      0,
    );
    expect(avgT8Defeat.totalAshEarned).toBe(50);

    // 6. Clamps invalid / negative / excessive salvageLevel safely
    const clampedHigh = calculateRunAshSettlement(
      { outcome: 'victory', finalTide: 5, kills: 20 },
      99,
      0,
    );
    expect(clampedHigh.salvageLevel).toBe(4);
    expect(clampedHigh.salvageMultiplier).toBe(1.4);

    const clampedNeg = calculateRunAshSettlement(
      { outcome: 'defeat', finalTide: -5, kills: Number.NaN },
      -2,
      0,
    );
    expect(clampedNeg.salvageLevel).toBe(0);
    expect(clampedNeg.totalAshEarned).toBe(0);

    // 7. Normalizes -0 and (-1, 0) negative fractional inputs cleanly to +0 via clampInt
    const negZero = calculateRunAshSettlement(
      { outcome: 'defeat', finalTide: -0, kills: -0.5 },
      -0,
      -0.2,
      -0,
    );
    expect(Object.is(negZero.finalTide, 0)).toBe(true);
    expect(Object.is(negZero.kills, 0)).toBe(true);
    expect(Object.is(negZero.tideAsh, 0)).toBe(true);
    expect(Object.is(negZero.killAsh, 0)).toBe(true);
    expect(Object.is(negZero.salvageLevel, 0)).toBe(true);
    expect(Object.is(negZero.totalAshEarned, 0)).toBe(true);
    expect(Object.is(negZero.previousAsh, 0)).toBe(true);
    expect(Object.is(negZero.newAshBalance, 0)).toBe(true);
    expect(Object.is(negZero.prevBestTide, 0)).toBe(true);
    expect(Object.is(negZero.newBestTide, 0)).toBe(true);
  });
});

describe('MetaProgressionStore purchases, selection, caps & card pool gating', () => {
  it('initializes with starter ashrain, 6 starter cards, and handles turret/card/bonus purchases & caps', () => {
    const storage = createMemoryStorage();
    const store = new MetaProgressionStore(storage);

    expect(store.getLoadStatus()).toBe('fresh');
    const initial = store.getState();
    expect(initial.ash).toBe(0);
    expect(initial.selectedTurretId).toBe(STARTER_TURRET_ID);
    expect(initial.unlockedTurretIds).toEqual(['ashrain']);
    expect(initial.unlockedCardIds).toEqual([...STARTER_CARD_IDS]);
    expect(META_TURRET_UNLOCKS.length).toBe(6);
    expect(META_CARD_UNLOCKS.length).toBe(10);
    expect(META_BONUSES.length).toBe(4);

    // Locked turret cannot be selected before purchase
    expect(store.selectTurret('ridgebreaker')).toMatchObject({
      ok: false,
      reason: 'not_unlocked',
      costSpent: 0,
    });

    // Insufficient Ash blocks turret/card/bonus purchases cleanly
    expect(store.purchaseTurret('ridgebreaker')).toMatchObject({
      ok: false,
      reason: 'insufficient_ash',
      costSpent: 0,
    });
    expect(store.purchaseCard('chassis-cold-bore-chamber')).toMatchObject({
      ok: false,
      reason: 'insufficient_ash',
      costSpent: 0,
    });
    expect(store.purchaseBonus('hull_reinforce')).toMatchObject({
      ok: false,
      reason: 'insufficient_ash',
      costSpent: 0,
    });

    // Subscribe listener tracks every mutating action
    const notifications: number[] = [];
    const unsubscribe = store.subscribe((st) => {
      notifications.push(st.ash);
    });

    // Settle a victory run to earn Ash (183 Ash)
    const settlement = store.settleRun({ outcome: 'victory', finalTide: 20, kills: 200 });
    expect(settlement.totalAshEarned).toBe(183);
    expect(store.getState().ash).toBe(183);
    expect(store.getState().stats).toEqual({
      runsCompleted: 1,
      victories: 1,
      bestTide: 20,
      totalKills: 200,
    });

    // Purchase ridgebreaker (cost 80) -> deducts Ash, unlocks, and auto-selects
    const buyRidge = store.purchaseTurret('ridgebreaker');
    expect(buyRidge.ok).toBe(true);
    expect(buyRidge.costSpent).toBe(80);
    expect(buyRidge.newAshBalance).toBe(103);
    expect(store.getState().selectedTurretId).toBe('ridgebreaker');
    expect(store.getState().unlockedTurretIds).toContain('ridgebreaker');

    // Duplicate purchase rejected
    expect(store.purchaseTurret('ridgebreaker')).toMatchObject({
      ok: false,
      reason: 'already_unlocked',
      costSpent: 0,
    });

    // Switch back to ashrain
    expect(store.selectTurret('ashrain')).toMatchObject({ ok: true, costSpent: 0 });
    expect(store.getState().selectedTurretId).toBe('ashrain');

    // Purchase unlockable advanced card (cost 65)
    const buyCard = store.purchaseCard('chassis-cold-bore-chamber');
    expect(buyCard.ok).toBe(true);
    expect(buyCard.costSpent).toBe(65);
    expect(buyCard.newAshBalance).toBe(38);
    expect(store.purchaseCard('chassis-cold-bore-chamber')).toMatchObject({
      ok: false,
      reason: 'already_unlocked',
    });

    // Unknown IDs rejected cleanly
    expect(store.purchaseCard('non-existent-card')).toMatchObject({
      ok: false,
      reason: 'unknown_item',
    });

    // Test bonus max level cap across all 4 lines
    store.resetForTesting({ ash: 10_000 });
    for (const bonusDef of META_BONUSES) {
      let expectedAsh = store.getState().ash;
      for (let lvl = 0; lvl < bonusDef.maxLevel; lvl += 1) {
        const res = store.purchaseBonus(bonusDef.id);
        expectedAsh -= bonusDef.costs[lvl]!;
        expect(res.ok).toBe(true);
        expect(res.costSpent).toBe(bonusDef.costs[lvl]);
        expect(res.newAshBalance).toBe(expectedAsh);
        expect(store.getState().bonusLevels[bonusDef.id]).toBe(lvl + 1);
      }
      // Next purchase beyond cap must fail with 'max_level'
      const capped = store.purchaseBonus(bonusDef.id);
      expect(capped.ok).toBe(false);
      expect(capped.reason).toBe('max_level');
      expect(capped.costSpent).toBe(0);
    }

    const snap = store.getCatalogSnapshot();
    expect(snap.bonuses.every((b) => b.isMaxed && b.nextCost === null && !b.canAfford)).toBe(true);

    const beforeUnsubCount = notifications.length;
    unsubscribe();
    store.selectTurret('ashrain');
    expect(notifications.length).toBe(beforeUnsubCount);
  });

  it('resolveUnlockedUpgradeCards gates locked advanced cards while staying forward-compatible with future cards', () => {
    const futureCard: UpgradeCardDef = {
      ...IMPLEMENTED_UPGRADE_CARDS[0]!,
      id: 'future-tide-sys-experimental-card',
      name: '未来新卡',
    };
    const extendedPool: readonly UpgradeCardDef[] = [...IMPLEMENTED_UPGRADE_CARDS, futureCard];

    // With only starter cards unlocked: all implemented cards minus locked META_CARD_UNLOCKS (cost > 0) + 1 future ungated card
    const lockedMetaCardCount = META_CARD_UNLOCKS.filter((c) => c.cost > 0).length;
    const expectedStarterCount = extendedPool.length - lockedMetaCardCount;
    const starterResolved = resolveUnlockedUpgradeCards(STARTER_CARD_IDS, extendedPool);
    const starterIds = starterResolved.map((c) => c.id);
    expect(starterIds).toContain('future-tide-sys-experimental-card');
    expect(starterIds).not.toContain('chassis-cold-bore-chamber');
    expect(starterIds).not.toContain('survival-recoil-bulwark');
    expect(starterIds).not.toContain('ballistics-shrapnel-deathburst');
    expect(starterIds).not.toContain('tide-glass-bounty');
    expect(starterResolved.length).toBe(expectedStarterCount);

    // Unlocking cold-bore adds it immediately
    const withColdBore = resolveUnlockedUpgradeCards(
      [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
      extendedPool,
    );
    expect(withColdBore.map((c) => c.id)).toContain('chassis-cold-bore-chamber');
    expect(withColdBore.length).toBe(expectedStarterCount + 1);
  });

  it('guarantees Run-1 Tide-3 defeat (~15 Ash) unlocks 2 Lv.1 bonuses (15/15) and Tide-4 (~22 Ash) / Tide-5 (~27 Ash) unlock all 4 (15/17/15/20) while preserving exact per-track sums (675/755/675/600), grand total (3,855 Ash), and max-level power', () => {
    const storage = createMemoryStorage();
    const store = new MetaProgressionStore(storage);

    // Verify exact monotonic Lv.1..maxLevel curves, per-track sums, grand total, and unchanged max-level stats
    const expectedCurves: Readonly<Record<MetaBonusId, readonly number[]>> = {
      hull_reinforce: [15, 90, 125, 185, 260],
      barrel_calibration: [17, 103, 145, 200, 290],
      cooling_manifold: [15, 90, 125, 185, 260],
      ash_salvage: [20, 120, 185, 275],
    };
    const expectedSums: Readonly<Record<MetaBonusId, number>> = {
      hull_reinforce: 675,
      barrel_calibration: 755,
      cooling_manifold: 675,
      ash_salvage: 600,
    };
    const expectedMaxPower: Readonly<
      Record<MetaBonusId, { readonly maxLevel: number; readonly perLevelValue: number; readonly total: number }>
    > = {
      hull_reinforce: { maxLevel: 5, perLevelValue: 6, total: 30 },
      barrel_calibration: { maxLevel: 5, perLevelValue: 0.025, total: 0.125 },
      cooling_manifold: { maxLevel: 5, perLevelValue: 0.03, total: 0.15 },
      ash_salvage: { maxLevel: 4, perLevelValue: 0.1, total: 0.4 },
    };

    let bonusGrandTotal = 0;
    for (const def of META_BONUSES) {
      expect(def.costs).toEqual(expectedCurves[def.id]);
      for (let i = 1; i < def.costs.length; i += 1) {
        expect(def.costs[i]!).toBeGreaterThan(def.costs[i - 1]!);
      }
      const trackSum = def.costs.reduce((acc, c) => acc + c, 0);
      expect(trackSum).toBe(expectedSums[def.id]);
      bonusGrandTotal += trackSum;

      const power = expectedMaxPower[def.id];
      expect(def.maxLevel).toBe(power.maxLevel);
      expect(def.perLevelValue).toBe(power.perLevelValue);
      expect(Number((def.maxLevel * def.perLevelValue).toFixed(4))).toBe(power.total);
    }

    const turretTotal = META_TURRET_UNLOCKS.reduce((acc, t) => acc + t.cost, 0);
    const cardTotal = META_CARD_UNLOCKS.reduce((acc, c) => acc + c.cost, 0);
    expect(turretTotal).toBe(830);
    expect(cardTotal).toBe(320);
    expect(bonusGrandTotal).toBe(2_705);
    expect(turretTotal + cardTotal + bonusGrandTotal).toBe(3_855);

    // 0. Simulate Run-1 Tide-3 defeat (75..95 kills -> tideAsh 12 + killAsh 3 = +15 Ash) -> immediately affords 2 Lv.1 bonuses (hull_reinforce 15 & cooling_manifold 15)
    for (const t3Kills of [75, 95]) {
      const storeT3 = new MetaProgressionStore(createMemoryStorage());
      const run1T3 = storeT3.settleRun({ outcome: 'defeat', finalTide: 3, kills: t3Kills });
      expect(run1T3.tideAsh).toBe(12);
      expect(run1T3.killAsh).toBe(3);
      expect(run1T3.totalAshEarned).toBe(15);
      expect(run1T3.newAshBalance).toBe(15);

      const milestonesT3 = computeMetaMilestones(storeT3.getState(), run1T3.previousAsh);
      expect(milestonesT3.affordableCount).toBe(2);
      expect(milestonesT3.newlyAffordableCount).toBe(2);
      expect(milestonesT3.nextCheapestUnlock).toEqual({
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        subtitle: 'Lv.1',
        cost: 15,
        missingAsh: 0,
        progressRatio: 1,
      });

      const snapT3 = storeT3.getCatalogSnapshot();
      const affordableBonusIdsT3 = snapT3.bonuses.filter((b) => b.canAfford).map((b) => b.id);
      expect(affordableBonusIdsT3).toEqual(['hull_reinforce', 'cooling_manifold']);
      expect(snapT3.bonuses.find((b) => b.id === 'barrel_calibration')?.canAfford).toBe(false);
      expect(snapT3.bonuses.find((b) => b.id === 'ash_salvage')?.canAfford).toBe(false);

      const viewT3 = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 3,
        kills: t3Kills,
        scrap: 55,
        score: 420,
        runDurationMs: 58_000,
        settlement: run1T3,
        milestones: milestonesT3,
        elapsedMs: 900,
      });
      expect(viewT3.hasAffordableUnlock).toBe(true);
      expect(viewT3.unlockTeaserText).toBe('军械库有 2 项新武装可解锁！');
      expect(viewT3.unlockProgressRatio).toBe(1);
    }

    // 1. Simulate Run-1 Tide-4 early defeat (150 kills -> tideAsh 16 + killAsh 6 = +22 Ash) -> immediately affords all 4 Lv.1 bonuses (15 / 17 / 15 / 20)
    const run1T4 = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 150 });
    expect(run1T4.tideAsh).toBe(16);
    expect(run1T4.killAsh).toBe(6);
    expect(run1T4.totalAshEarned).toBe(22);
    expect(run1T4.newAshBalance).toBe(22);

    const milestonesT4 = computeMetaMilestones(store.getState(), run1T4.previousAsh);
    expect(milestonesT4.affordableCount).toBe(4);
    expect(milestonesT4.newlyAffordableCount).toBe(4);
    expect(milestonesT4.nextCheapestUnlock).toEqual({
      kind: 'bonus',
      id: 'hull_reinforce',
      name: '壁垒补强',
      subtitle: 'Lv.1',
      cost: 15,
      missingAsh: 0,
      progressRatio: 1,
    });

    const snapT4 = store.getCatalogSnapshot();
    const affordableBonusIdsT4 = snapT4.bonuses.filter((b) => b.canAfford).map((b) => b.id);
    expect(affordableBonusIdsT4).toEqual([
      'hull_reinforce',
      'barrel_calibration',
      'cooling_manifold',
      'ash_salvage',
    ]);
    expect(snapT4.bonuses.find((b) => b.id === 'ash_salvage')?.canAfford).toBe(true);

    const viewT4 = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 4,
      kills: 150,
      scrap: 95,
      score: 680,
      runDurationMs: 74_000,
      settlement: run1T4,
      milestones: milestonesT4,
      elapsedMs: 900,
    });
    expect(viewT4.hasAffordableUnlock).toBe(true);
    expect(viewT4.unlockTeaserText).toBe('军械库有 4 项新武装可解锁！');
    expect(viewT4.unlockProgressRatio).toBe(1);

    // 2. Simulate natural Run-1 Tide-5 defeat (175 kills -> tideAsh 20 + killAsh 7 = +27 Ash) -> immediately affords all 4 Lv.1 bonuses (15 / 17 / 15 / 20)
    const storeT5 = new MetaProgressionStore(createMemoryStorage());
    const run1T5 = storeT5.settleRun({ outcome: 'defeat', finalTide: 5, kills: 175 });
    expect(run1T5.tideAsh).toBe(20);
    expect(run1T5.killAsh).toBe(7);
    expect(run1T5.totalAshEarned).toBe(27);
    expect(run1T5.newAshBalance).toBe(27);

    const milestonesT5 = computeMetaMilestones(storeT5.getState(), run1T5.previousAsh);
    expect(milestonesT5.affordableCount).toBe(4);
    expect(milestonesT5.newlyAffordableCount).toBe(4);
    expect(milestonesT5.nextCheapestUnlock).toEqual({
      kind: 'bonus',
      id: 'hull_reinforce',
      name: '壁垒补强',
      subtitle: 'Lv.1',
      cost: 15,
      missingAsh: 0,
      progressRatio: 1,
    });

    const snapT5 = storeT5.getCatalogSnapshot();
    const affordableBonusIdsT5 = snapT5.bonuses.filter((b) => b.canAfford).map((b) => b.id);
    expect(affordableBonusIdsT5).toEqual([
      'hull_reinforce',
      'barrel_calibration',
      'cooling_manifold',
      'ash_salvage',
    ]);
    expect(snapT5.bonuses.find((b) => b.id === 'ash_salvage')?.canAfford).toBe(true);

    const viewT5 = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 5,
      kills: 175,
      scrap: 120,
      score: 900,
      runDurationMs: 98_000,
      settlement: run1T5,
      milestones: milestonesT5,
      elapsedMs: 900,
    });
    expect(viewT5.hasAffordableUnlock).toBe(true);
    expect(viewT5.unlockTeaserText).toBe('军械库有 4 项新武装可解锁！');
    expect(viewT5.unlockProgressRatio).toBe(1);
  });

  it('includes all 10 Batch-1 expansion cards + 16 starter base cards (26 total, 0 duplicates, 4 gated excluded) in default buildSimOptions() & resolveUnlockedUpgradeCards(), while supporting explicit IMPLEMENTED_UPGRADE_CARDS override (16 -> 20)', () => {
    const storage = createMemoryStorage();
    const store = new MetaProgressionStore(storage);

    // 1. Fresh default resolveUnlockedUpgradeCards() and buildSimOptions() -> 16 starter base + all implemented expansion cards
    const expectedFreshDefaultCount = 16 + EXPANSION_IMPLEMENTED_CARDS.length;
    const resolvedDefault = resolveUnlockedUpgradeCards(STARTER_CARD_IDS);
    const freshDefaultOpts = store.buildSimOptions();
    expect(freshDefaultOpts.upgradeCards.map((c) => c.id)).toEqual(
      resolvedDefault.map((c) => c.id),
    );
    expect(freshDefaultOpts.upgradeCards.length).toBe(expectedFreshDefaultCount);
    const freshIds = new Set(freshDefaultOpts.upgradeCards.map((c) => c.id));
    expect(freshIds.size).toBe(expectedFreshDefaultCount);

    for (const expCard of EXPANSION_IMPLEMENTED_CARDS) {
      expect(freshIds.has(expCard.id), `default pool must include Batch-1 card ${expCard.id}`).toBe(
        true,
      );
    }
    for (const gatedId of META_GATED_CARD_IDS) {
      expect(freshIds.has(gatedId), `fresh default pool must exclude gated card ${gatedId}`).toBe(
        false,
      );
    }

    // 2. Direct createSimState(seed, store.buildSimOptions()) can roll Batch-1 cards without AshtideScene override, while keeping gated cards locked
    const freshSim = createSimState(2026, freshDefaultOpts);
    freshSim.tide = 10;
    const rolledFresh = rollUpgradeChoices(freshSim, ALL_IMPLEMENTED_UPGRADE_CARDS.length);
    const rolledFreshIds = new Set(rolledFresh.map((c) => c.id));
    for (const expCard of EXPANSION_IMPLEMENTED_CARDS) {
      if (
        !(expCard.draftPolicy.excludedTurrets ?? []).includes('ashrain') &&
        expCard.draftPolicy.requiresBurnSource !== true
      ) {
        expect(rolledFreshIds.has(expCard.id)).toBe(true);
      }
    }
    for (const gatedId of META_GATED_CARD_IDS) {
      expect(rolledFreshIds.has(gatedId)).toBe(false);
    }

    // 3. Explicit base-only override returns 16 starter cards on fresh save (zero expansion cards)
    const freshBaseOpts = store.buildSimOptions(IMPLEMENTED_UPGRADE_CARDS);
    expect(freshBaseOpts.upgradeCards.length).toBe(16);
    const freshBaseIds = new Set(freshBaseOpts.upgradeCards.map((c) => c.id));
    expect(freshBaseIds.size).toBe(16);
    for (const expCard of EXPANSION_IMPLEMENTED_CARDS) {
      expect(freshBaseIds.has(expCard.id)).toBe(false);
    }
    for (const gatedId of META_GATED_CARD_IDS) {
      expect(freshBaseIds.has(gatedId)).toBe(false);
    }

    // 4. Unlocking all 4 META_GATED_CARD_IDS grows default pool to ALL_IMPLEMENTED_UPGRADE_CARDS and base override 16 -> 20
    store.resetForTesting({ ash: 1_000 });
    for (const gatedId of META_GATED_CARD_IDS) {
      expect(store.purchaseCard(gatedId).ok).toBe(true);
    }
    const fullDefaultOpts = store.buildSimOptions();
    expect(fullDefaultOpts.upgradeCards.length).toBe(ALL_IMPLEMENTED_UPGRADE_CARDS.length);
    const fullDefaultIds = new Set(fullDefaultOpts.upgradeCards.map((c) => c.id));
    expect(fullDefaultIds.size).toBe(ALL_IMPLEMENTED_UPGRADE_CARDS.length);
    for (const card of ALL_IMPLEMENTED_UPGRADE_CARDS) {
      expect(fullDefaultIds.has(card.id)).toBe(true);
    }

    const fullBaseOpts = store.buildSimOptions(IMPLEMENTED_UPGRADE_CARDS);
    expect(fullBaseOpts.upgradeCards.length).toBe(IMPLEMENTED_UPGRADE_CARDS.length);
    expect(fullBaseOpts.upgradeCards.length).toBe(20);
  });
});

describe('Multi-turret sim adapter & createSimState integration', () => {
  it('converts all 6 canonical TURRETS accurately respecting pierce-1, half-angle spreadRad, overheatCoolRate, and bonuses', () => {
    for (const def of TURRETS) {
      const baseSpec = turretDefToSimSpec(def);
      expect(baseSpec.id).toBe(def.id);
      expect(baseSpec.name).toBe(def.name);
      expect(baseSpec.fireRate).toBe(def.stats.fireRate);
      expect(baseSpec.damage).toBe(Number(def.stats.damage.toFixed(2)));
      expect(baseSpec.pierce).toBe(Math.max(0, Math.trunc(def.stats.pierce) - 1));
      expect(baseSpec.spreadRad).toBeCloseTo((def.stats.spreadDeg * Math.PI) / 180 / 2, 10);
      expect(baseSpec.coolRate).toBe(Number(def.stats.coolPerSec.toFixed(2)));
      expect(baseSpec.overheatCoolRate).toBe(
        Number(((HEAT_MAX * 0.75) / def.stats.overheatLockSec).toFixed(2)),
      );
      expect(baseSpec.projectileSpeed).toBe(def.stats.projectileSpeed);
      expect(baseSpec.projectileCount).toBe(def.stats.projectileCount);

      // Apply +12.5% damage (Lv.5 barrel_calibration) and +15% coolRate (Lv.5 cooling_manifold)
      const boosted = turretDefToSimSpec(def, {
        damageBonusRatio: 0.125,
        coolRateBonusRatio: 0.15,
      });
      expect(boosted.damage).toBe(Number((def.stats.damage * 1.125).toFixed(2)));
      expect(boosted.coolRate).toBe(Number((def.stats.coolPerSec * 1.15).toFixed(2)));

      const simOpts = turretDefToCreateSimOptions(def, {
        damageBonusRatio: 0.05,
        coolRateBonusRatio: 0.06,
        maxHpBonus: 18,
      });
      expect(simOpts.maxHp).toBe(def.hull.maxHp + 18);
      expect(simOpts.clearHealAmount).toBe(
        Math.max(0, def.hull.tideClearRepair - DEFAULT_TIDE_CLEAR_REPAIR),
      );
      expect(simOpts.baseArmorShred).toBe(def.stats.armorShred);
    }
  });

  it('preserves default createSimState(seed) baseline identically when called without options', () => {
    const baseline = createSimState(4242);
    expect(baseline.turret.spec).toEqual(DEFAULT_TURRET_SPEC);
    expect(baseline.maxHp).toBe(DEFAULT_MAX_HP);
    expect(baseline.hp).toBe(DEFAULT_MAX_HP);
    expect(baseline.clearHealAmount).toBe(0);
    expect(baseline.cardMods.baseArmorShred).toBe(0);
  });

  it('produces bit-identical deterministic runs across all 6 turrets and enforces unlocked card pool in createSimState', () => {
    const storage = createMemoryStorage();
    const store = new MetaProgressionStore(storage);
    store.resetForTesting({
      ash: 5_000,
      unlockedTurretIds: TURRETS.map((t) => t.id),
      bonusLevels: {
        hull_reinforce: 3,
        barrel_calibration: 2,
        cooling_manifold: 2,
        ash_salvage: 1,
      },
    });

    for (const def of TURRETS) {
      store.selectTurret(def.id);
      const optsA = store.buildSimOptions();
      const optsB = store.buildSimOptions();
      const simA = createSimState(7777, optsA);
      const simB = createSimState(7777, optsB);

      expect(simA.maxHp).toBe(def.hull.maxHp + 3 * META_BONUS_BY_ID.hull_reinforce.perLevelValue);
      expect(simA.clearHealAmount).toBe(
        Math.max(0, def.hull.tideClearRepair - DEFAULT_TIDE_CLEAR_REPAIR),
      );
      expect(simA.cardMods.baseArmorShred).toBe(def.stats.armorShred);

      for (let t = 0; t < 180; t += 1) {
        const inp = { aimX: 240 + ((t * 7) % 60), aimY: 260, holdFire: true };
        stepSim(simA, inp);
        stepSim(simB, inp);
      }
      expect(hashSimState(simA)).toBe(hashSimState(simB));
    }

    // Verify locked advanced cards are NEVER rolled until unlocked
    store.resetForTesting({ ash: 500, selectedTurretId: 'ashrain' });
    const lockedSim = createSimState(9001, store.buildSimOptions());
    const gatedLocked = new Set([
      'chassis-cold-bore-chamber',
      'survival-recoil-bulwark',
      'ballistics-shrapnel-deathburst',
      'tide-glass-bounty',
    ]);
    for (let trial = 0; trial < 30; trial += 1) {
      const choices = rollUpgradeChoices(lockedSim, 3);
      for (const choice of choices) {
        expect(gatedLocked.has(choice.id)).toBe(false);
      }
    }

    // Unlock all 4 advanced cards and verify they appear in the eligible pool
    for (const cardId of gatedLocked) {
      expect(store.purchaseCard(cardId).ok).toBe(true);
    }
    const unlockedSim = createSimState(9001, store.buildSimOptions());
    const seenIds = new Set<string>();
    for (let trial = 0; trial < 40; trial += 1) {
      for (const choice of rollUpgradeChoices(unlockedSim, 3)) {
        seenIds.add(choice.id);
      }
    }
    expect(seenIds.has('chassis-cold-bore-chamber')).toBe(true);
    expect(seenIds.has('tide-glass-bounty')).toBe(true);
  });
});

describe('Corruption-proof & version-migrating save persistence', () => {
  it('round-trips valid saves with deterministic canonical FNV-1a checksum', () => {
    const storage = createMemoryStorage();
    const data = migrateAndSanitizeMetaSave({
      ash: 420,
      totalAshEarned: 880,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
      bonusLevels: {
        hull_reinforce: 2,
        barrel_calibration: 1,
        cooling_manifold: 3,
        ash_salvage: 1,
      },
      stats: { runsCompleted: 5, victories: 2, bestTide: 20, totalKills: 950 },
    });

    // Key insertion order must not change canonical checksum
    const reordered = {
      onboarding: {
        pickedCard: true,
        shiftedThrottle: true,
        aimed: true,
        completed: true,
      },
      stats: { totalKills: 950, bestTide: 20, victories: 2, runsCompleted: 5 },
      bonusLevels: {
        ash_salvage: 1,
        cooling_manifold: 3,
        barrel_calibration: 1,
        hull_reinforce: 2,
      },
      unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
      totalAshEarned: 880,
      ash: 420,
      schemaVersion: META_SAVE_SCHEMA_VERSION,
    };
    expect(canonicalStringify(data)).toBe(canonicalStringify(reordered));
    expect(computeMetaChecksum(data)).toBe(computeMetaChecksum(reordered));

    const saveRes = saveMetaSave(storage, data);
    expect(saveRes.ok).toBe(true);
    expect(storage.getItem(META_SAVE_KEY)).not.toBeNull();
    expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(storage.getItem(META_SAVE_KEY));

    const loaded = loadMetaSave(storage);
    expect(loaded.status).toBe('ok');
    expect(loaded.data).toEqual(data);
  });

  it('recovers automatically from .bak when primary JSON is corrupted or truncated', () => {
    const storage = createMemoryStorage();
    const valid = migrateAndSanitizeMetaSave({
      ash: 315,
      unlockedTurretIds: ['ashrain', 'mawbore'],
      selectedTurretId: 'mawbore',
    });
    saveMetaSave(storage, valid);

    // Corrupt/truncate primary key
    storage.setItem(META_SAVE_KEY, '{"v":1,"checksum":"deadbeef","payload":{"ash":31');

    const loaded = loadMetaSave(storage);
    expect(loaded.status).toBe('recovered_from_backup');
    expect(loaded.data.ash).toBe(315);
    expect(loaded.data.selectedTurretId).toBe('mawbore');

    // Primary key should now be healed and pass normal load
    const reload = loadMetaSave(storage);
    expect(reload.status).toBe('ok');
    expect(reload.data.ash).toBe(315);
  });

  it('detects tampered primary Ash value via checksum mismatch and recovers from .bak', () => {
    const storage = createMemoryStorage();
    const valid = migrateAndSanitizeMetaSave({
      ash: 90,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
    });
    saveMetaSave(storage, valid);

    // Tamper with primary payload Ash without recomputing checksum
    const tampered = JSON.parse(storage.getItem(META_SAVE_KEY)!) as {
      v: number;
      checksum: string;
      payload: { ash: number };
    };
    tampered.payload.ash = 999999;
    storage.setItem(META_SAVE_KEY, JSON.stringify(tampered));

    const loaded = loadMetaSave(storage);
    expect(loaded.status).toBe('recovered_from_backup');
    expect(loaded.data.ash).toBe(90);
    expect(loaded.data.selectedTurretId).toBe('ridgebreaker');
  });

  it('salvages valid partial fields when BOTH primary and backup are corrupted without ever throwing', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      META_SAVE_KEY,
      JSON.stringify({
        v: 1,
        checksum: '00000000',
        payload: {
          ash: 'NaN-garbage',
          totalAshEarned: -500,
          selectedTurretId: 'tidereel', // not unlocked -> must fall back to 'ashrain'
          unlockedTurretIds: ['ashrain', 'ridgebreaker', 'invalid_id', 42, 'ridgebreaker'],
          unlockedCardIds: ['chassis-cold-bore-chamber', '', null, 123],
          bonusLevels: {
            hull_reinforce: 99, // must clamp to 5
            barrel_calibration: -3, // must reset to 0
            cooling_manifold: 2.9, // truncates to 2
            ash_salvage: Number.POSITIVE_INFINITY,
          },
          stats: { runsCompleted: 3, victories: 7, bestTide: 14, totalKills: 'oops' },
        },
      }),
    );
    storage.setItem(META_SAVE_BACKUP_KEY, '<<<not valid json>>>');

    const loaded = loadMetaSave(storage);
    expect(loaded.status).toBe('repaired_corrupt');
    expect(loaded.data.ash).toBe(0);
    expect(loaded.data.selectedTurretId).toBe('ashrain');
    expect(loaded.data.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(loaded.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    for (const starterCard of STARTER_CARD_IDS) {
      expect(loaded.data.unlockedCardIds).toContain(starterCard);
    }
    expect(loaded.data.bonusLevels).toEqual({
      hull_reinforce: 5,
      barrel_calibration: 0,
      cooling_manifold: 2,
      ash_salvage: 0,
    });
    expect(loaded.data.stats.victories).toBe(7);
    expect(loaded.data.stats.runsCompleted).toBe(7); // bumped >= victories
    expect(loaded.data.stats.bestTide).toBe(14);
    expect(loaded.data.stats.totalKills).toBe(0);

    // Repaired save was persisted so subsequent load is clean 'ok'
    expect(loadMetaSave(storage).status).toBe('ok');

    // Both completely unparseable garbage -> clean defaults without throwing
    const garbageStorage = createMemoryStorage({
      [META_SAVE_KEY]: '{broken',
      [META_SAVE_BACKUP_KEY]: 'not-json',
    });
    const repairedFresh = loadMetaSave(garbageStorage);
    expect(repairedFresh.status).toBe('repaired_corrupt');
    expect(repairedFresh.data).toEqual(createDefaultMetaSaveData());
  });

  it('migrates legacy v0 un-enveloped saves with legacy field names to v2 with zero progress loss', () => {
    const storage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        currency: 245,
        lifetimeAsh: 610,
        unlockedTurrets: ['ashrain', 'ashlance'],
        selectedTurret: 'ashlance',
        unlockedCards: ['survival-recoil-bulwark', 'tide-glass-bounty'],
        bonuses: {
          hull_reinforce: 3,
          barrel_calibration: 2,
          cooling_manifold: 1,
          ash_salvage: 2,
        },
        runsCompleted: 6,
        victories: 1,
        bestTide: 20,
        totalKills: 720,
      }),
    });

    const loaded = loadMetaSave(storage);
    expect(loaded.status).toBe('migrated');
    expect(loaded.data.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(loaded.data.ash).toBe(245);
    expect(loaded.data.totalAshEarned).toBe(610);
    expect(loaded.data.selectedTurretId).toBe('ashlance');
    expect(loaded.data.unlockedTurretIds).toEqual(['ashrain', 'ashlance']);
    expect(loaded.data.unlockedCardIds).toContain('survival-recoil-bulwark');
    expect(loaded.data.unlockedCardIds).toContain('tide-glass-bounty');
    expect(loaded.data.bonusLevels).toEqual({
      hull_reinforce: 3,
      barrel_calibration: 2,
      cooling_manifold: 1,
      ash_salvage: 2,
    });
    expect(loaded.data.stats).toEqual({
      runsCompleted: 6,
      victories: 1,
      bestTide: 20,
      totalKills: 720,
    });
    expect(loaded.data.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // Persisted as checksummed v2 envelope + .bak
    const persisted = JSON.parse(storage.getItem(META_SAVE_KEY)!) as {
      v: number;
      checksum: string;
    };
    expect(persisted.v).toBe(META_SAVE_SCHEMA_VERSION);
    expect(persisted.checksum.length).toBe(8);
    expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(storage.getItem(META_SAVE_KEY));
    expect(loadMetaSave(storage).status).toBe('ok');
  });

  it('preserves valid fields from future schema versions (v99 enveloped & un-enveloped) without wiping progress', () => {
    // 1. Future v99 checksummed envelope with extra unknown fields
    const futurePayload = {
      schemaVersion: 99,
      ash: 777,
      totalAshEarned: 1500,
      selectedTurretId: 'cinderlob',
      unlockedTurretIds: ['ashrain', 'cinderlob'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'ballistics-shrapnel-deathburst', 'v99-quantum-card'],
      bonusLevels: {
        hull_reinforce: 4,
        barrel_calibration: 3,
        cooling_manifold: 2,
        ash_salvage: 4,
        future_bonus: 10,
      },
      stats: { runsCompleted: 12, victories: 5, bestTide: 20, totalKills: 3400 },
      futureRelics: ['sun-core'],
    };
    const futureEnv = {
      v: 99,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    };
    const envStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(futureEnv),
    });

    const loadedEnv = loadMetaSave(envStorage);
    expect(loadedEnv.status).toBe('ok');
    expect(loadedEnv.data.ash).toBe(777);
    expect(loadedEnv.data.selectedTurretId).toBe('cinderlob');
    expect(loadedEnv.data.unlockedTurretIds).toEqual(['ashrain', 'cinderlob']);
    expect(loadedEnv.data.unlockedCardIds).toContain('ballistics-shrapnel-deathburst');
    expect(loadedEnv.data.unlockedCardIds).toContain('v99-quantum-card');
    expect(loadedEnv.data.bonusLevels.ash_salvage).toBe(4);

    // 2. Future v99 un-enveloped object
    const rawFutureStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(futurePayload),
    });
    const loadedRaw = loadMetaSave(rawFutureStorage);
    expect(loadedRaw.status).toBe('ok');
    expect(loadedRaw.data.ash).toBe(777);
    expect(loadedRaw.data.selectedTurretId).toBe('cinderlob');
  });

  it('degrades gracefully without throwing under QuotaExceededError or throwing StorageLike', () => {
    const quotaError = new Error('QuotaExceededError: storage quota exceeded');
    const brokenStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw quotaError;
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };

    const loadRes = loadMetaSave(brokenStorage);
    expect(loadRes.status).toBe('fresh');
    expect(loadRes.data).toEqual(createDefaultMetaSaveData());
    expect(loadRes.readError).toContain('SecurityError');

    // When getItem throws SecurityError, saveMetaSave refuses to overwrite unverified storage
    const saveRes = saveMetaSave(brokenStorage, createDefaultMetaSaveData());
    expect(saveRes.ok).toBe(false);
    expect(saveRes.error).toContain('SecurityError');
    expect(saveRes.primarySaved).toBe(false);
    expect(saveRes.backupSaved).toBe(false);

    // When getItem succeeds and setItem throws QuotaExceededError, saveMetaSave surfaces QuotaExceededError
    const quotaOnlyStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw quotaError;
      },
      removeItem: () => {},
    };
    const quotaSaveRes = saveMetaSave(quotaOnlyStorage, createDefaultMetaSaveData());
    expect(quotaSaveRes.ok).toBe(false);
    expect(quotaSaveRes.error).toContain('QuotaExceededError');
    expect(quotaSaveRes.primarySaved).toBe(false);
    expect(quotaSaveRes.backupSaved).toBe(false);

    // MetaProgressionStore continues operating cleanly in memory despite failing storage
    const store = new MetaProgressionStore(brokenStorage);
    const settlement = store.settleRun({ outcome: 'victory', finalTide: 20, kills: 100 });
    expect(settlement.totalAshEarned).toBeGreaterThan(0);
    expect(store.getState().ash).toBe(settlement.totalAshEarned);
    expect(store.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(store.resetForTesting().ash).toBe(0);

    // Verify envelope creation itself is pure and throws zero errors
    const env = createMetaSaveEnvelope(store.getState());
    expect(env.v).toBe(META_SAVE_SCHEMA_VERSION);
  });

  it('migrates v1 checksummed envelopes (returning & fresh empty) to v2 with zero data loss and smart onboarding defaults', () => {
    expect(META_SAVE_SCHEMA_VERSION).toBe(2);

    // 1. Returning player v1 envelope (exact aa5ce2c schema format without onboarding)
    const returningV1Payload = {
      schemaVersion: 1,
      ash: 120,
      totalAshEarned: 340,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
      bonusLevels: {
        hull_reinforce: 2,
        barrel_calibration: 1,
        cooling_manifold: 1,
        ash_salvage: 2,
      },
      stats: {
        runsCompleted: 4,
        victories: 1,
        bestTide: 16,
        totalKills: 820,
      },
    };
    const returningV1Envelope = {
      v: 1,
      checksum: computeMetaChecksum(returningV1Payload),
      payload: returningV1Payload,
    };
    const returningStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(returningV1Envelope),
    });

    const migratedReturning = loadMetaSave(returningStorage);
    expect(migratedReturning.status).toBe('migrated');
    expect(migratedReturning.sourceVersion).toBe(1);
    expect(migratedReturning.data).toEqual({
      schemaVersion: 2,
      ash: 120,
      totalAshEarned: 340,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
      bonusLevels: {
        hull_reinforce: 2,
        barrel_calibration: 1,
        cooling_manifold: 1,
        ash_salvage: 2,
      },
      stats: {
        runsCompleted: 4,
        victories: 1,
        bestTide: 16,
        totalKills: 820,
      },
      onboarding: {
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      },
    });

    // Persisted upgraded v2 envelope to both primary and .bak; subsequent reload is clean 'ok' with v: 2
    const persistedReturning = JSON.parse(returningStorage.getItem(META_SAVE_KEY)!) as {
      v: number;
      checksum: string;
      payload: { schemaVersion: number; onboarding: { completed: boolean } };
    };
    expect(persistedReturning.v).toBe(2);
    expect(persistedReturning.payload.schemaVersion).toBe(2);
    expect(persistedReturning.payload.onboarding.completed).toBe(true);
    expect(returningStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      returningStorage.getItem(META_SAVE_KEY),
    );

    const reloadedReturning = loadMetaSave(returningStorage);
    expect(reloadedReturning.status).toBe('ok');
    expect(reloadedReturning.sourceVersion).toBe(2);
    expect(reloadedReturning.data).toEqual(migratedReturning.data);

    // 2. Truly fresh empty v1 envelope -> onboarding defaults all false
    const emptyV1Payload = {
      schemaVersion: 1,
      ash: 0,
      totalAshEarned: 0,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 0,
      },
      stats: {
        runsCompleted: 0,
        victories: 0,
        bestTide: 0,
        totalKills: 0,
      },
    };
    const emptyV1Envelope = {
      v: 1,
      checksum: computeMetaChecksum(emptyV1Payload),
      payload: emptyV1Payload,
    };
    const emptyStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(emptyV1Envelope),
    });

    const migratedEmpty = loadMetaSave(emptyStorage);
    expect(migratedEmpty.status).toBe('migrated');
    expect(migratedEmpty.sourceVersion).toBe(1);
    expect(migratedEmpty.data.onboarding).toEqual({
      completed: false,
      aimed: false,
      shiftedThrottle: false,
      pickedCard: false,
    });
    const reloadedEmpty = loadMetaSave(emptyStorage);
    expect(reloadedEmpty.status).toBe('ok');
    expect(reloadedEmpty.sourceVersion).toBe(2);
    expect(reloadedEmpty.data.onboarding.completed).toBe(false);

    // 3. Corrupt primary + valid v1 .bak -> recovers from backup & upgrades to v2
    const bakStorage = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: JSON.stringify(returningV1Envelope),
    });
    const recoveredV1 = loadMetaSave(bakStorage);
    expect(recoveredV1.status).toBe('recovered_from_backup');
    expect(recoveredV1.sourceVersion).toBe(1);
    expect(recoveredV1.data.ash).toBe(120);
    expect(recoveredV1.data.selectedTurretId).toBe('ridgebreaker');
    expect(recoveredV1.data.onboarding.completed).toBe(true);
    expect(loadMetaSave(bakStorage).status).toBe('ok');

    // 4. Legacy v0 with tutorialCompleted: true (even with zero runs/ash) -> migrates onboarding all true
    const legacyTutStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({ tutorialCompleted: true }),
    });
    const migratedTut = loadMetaSave(legacyTutStorage);
    expect(migratedTut.status).toBe('migrated');
    expect(migratedTut.sourceVersion).toBe(0);
    expect(migratedTut.data.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // 5. Truly empty legacy v0 -> onboarding all false
    const emptyV0Storage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({ currency: 0 }),
    });
    const migratedEmptyV0 = loadMetaSave(emptyV0Storage);
    expect(migratedEmptyV0.status).toBe('migrated');
    expect(migratedEmptyV0.data.onboarding).toEqual({
      completed: false,
      aimed: false,
      shiftedThrottle: false,
      pickedCard: false,
    });

    // 6. v1 migration progress triggers with runsCompleted: 0 (bonus-only, card-only, turret-only)
    const bonusOnlyV1 = {
      schemaVersion: 1,
      ash: 0,
      totalAshEarned: 0,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 0, victories: 0, bestTide: 0, totalKills: 0 },
    };
    const bonusOnlyRes = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          v: 1,
          checksum: computeMetaChecksum(bonusOnlyV1),
          payload: bonusOnlyV1,
        }),
      }),
    );
    expect(bonusOnlyRes.status).toBe('migrated');
    expect(bonusOnlyRes.sourceVersion).toBe(1);
    expect(bonusOnlyRes.data.onboarding.completed).toBe(true);

    const cardOnlyV1 = {
      ...bonusOnlyV1,
      unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
    };
    const cardOnlyRes = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          v: 1,
          checksum: computeMetaChecksum(cardOnlyV1),
          payload: cardOnlyV1,
        }),
      }),
    );
    expect(cardOnlyRes.status).toBe('migrated');
    expect(cardOnlyRes.data.onboarding.completed).toBe(true);

    const turretOnlyV1 = {
      ...bonusOnlyV1,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
    };
    const turretOnlyRes = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          v: 1,
          checksum: computeMetaChecksum(turretOnlyV1),
          payload: turretOnlyV1,
        }),
      }),
    );
    expect(turretOnlyRes.status).toBe('migrated');
    expect(turretOnlyRes.data.onboarding.completed).toBe(true);
  });

  it('hardens against oversized unlockedCardIds (500 entries), corrupted onboarding fields, and preserves v99 .bak without downgrade', () => {
    // 1. Oversized unlockedCardIds (500 extra entries BEFORE unlocked known meta cards)
    const bloatedCards: string[] = [];
    for (let i = 0; i < 500; i += 1) {
      bloatedCards.push(`extra-custom-card-${String(i).padStart(3, '0')}`);
    }
    bloatedCards.push('chassis-cold-bore-chamber', 'tide-glass-bounty');

    const capped = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 75,
      unlockedCardIds: bloatedCards,
      onboarding: {
        completed: 'yes',
        aimed: 1,
        shiftedThrottle: true,
        pickedCard: null,
      },
    });
    expect(capped.unlockedCardIds.length).toBeLessThanOrEqual(MAX_UNLOCKED_CARDS);
    expect(capped.unlockedCardIds.length).toBe(MAX_UNLOCKED_CARDS);
    for (const starterId of STARTER_CARD_IDS) {
      expect(capped.unlockedCardIds).toContain(starterId);
    }
    expect(capped.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(capped.unlockedCardIds).toContain('tide-glass-bounty');

    // P2-3: Returning veteran (hasProgress=true) with corrupted non-boolean `completed` defaults to completed: true
    expect(capped.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // Zero-progress save with corrupted onboarding field types still sanitizes strictly (only valid boolean `true` survives)
    const freshCorruptTypes = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 0,
      onboarding: {
        completed: 'yes',
        aimed: 1,
        shiftedThrottle: true,
        pickedCard: null,
      },
    });
    expect(freshCorruptTypes.onboarding).toEqual({
      completed: false,
      aimed: false,
      shiftedThrottle: true,
      pickedCard: false,
    });

    // 2. Non-object or completely-invalid onboarding falls back to progress heuristic (no tutorial spam for returning players)
    const freshCorruptOnboarding = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 0,
      onboarding: 'corrupted-string',
    });
    expect(freshCorruptOnboarding.onboarding).toEqual({
      completed: false,
      aimed: false,
      shiftedThrottle: false,
      pickedCard: false,
    });

    const returningNullOnboarding = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 120,
      stats: { runsCompleted: 5, victories: 1, bestTide: 12, totalKills: 400 },
      onboarding: null,
    });
    expect(returningNullOnboarding.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    const returningAllInvalidOnboardingObj = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 30,
      onboarding: {
        completed: 'yes',
        aimed: 1,
        shiftedThrottle: 'nope',
        pickedCard: null,
      },
    });
    expect(returningAllInvalidOnboardingObj.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    const corruptWithLegacyTutFlag = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 0,
      onboarding: 'corrupted',
      tutorialCompleted: true,
    });
    expect(corruptWithLegacyTutFlag.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // Corrupted envelope with non-numeric `v` still recovers sourceVersion from payload.schemaVersion
    const corruptEnvVersionStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 'corrupt',
        checksum: '00000000',
        payload: { schemaVersion: 1, ash: 42 },
      }),
    });
    const repairedEnv = loadMetaSave(corruptEnvVersionStorage);
    expect(repairedEnv.status).toBe('repaired_corrupt');
    expect(repairedEnv.sourceVersion).toBe(1);
    expect(repairedEnv.data.ash).toBe(42);

    // Purchasing a card on a bloated save already at MAX_UNLOCKED_CARDS keeps in-memory state <= 256 and in sync with storage
    const maxCapStorage = createMemoryStorage();
    saveMetaSave(
      maxCapStorage,
      migrateAndSanitizeMetaSave({
        ash: 200,
        unlockedCardIds: bloatedCards.slice(0, 300), // 6 starters + 250 extras = 256
      }),
    );
    const maxCapStore = new MetaProgressionStore(maxCapStorage);
    expect(maxCapStore.getState().unlockedCardIds.length).toBe(MAX_UNLOCKED_CARDS);
    const buyOnCap = maxCapStore.purchaseCard('chassis-cold-bore-chamber');
    expect(buyOnCap.ok).toBe(true);
    expect(buyOnCap.state.unlockedCardIds.length).toBe(MAX_UNLOCKED_CARDS);
    expect(buyOnCap.state.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    const reloadedMaxCap = new MetaProgressionStore(maxCapStorage);
    expect(reloadedMaxCap.getState().unlockedCardIds).toEqual(buyOnCap.state.unlockedCardIds);

    // 3. v2 envelope with all 3 onboarding steps true auto-sets completed: true
    const autoCompletePayload = {
      ...createDefaultMetaSaveData(),
      onboarding: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      },
    };
    const autoCompleteStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: computeMetaChecksum(autoCompletePayload),
        payload: autoCompletePayload,
      }),
    });
    const loadedAutoComplete = loadMetaSave(autoCompleteStorage);
    expect(loadedAutoComplete.status).toBe('ok');
    expect(loadedAutoComplete.data.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // 4. P2-3: v2 envelope with explicit completed: true normalizes all onboarding sub-flags to true (consistent with tutorialCompleted: true)
    const skippedOnboarding = migrateAndSanitizeMetaSave({
      ...createDefaultMetaSaveData(),
      onboarding: {
        completed: true,
        aimed: false,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    expect(skippedOnboarding.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // 5. Valid v99 .bak recovery never downgrades .bak to v2
    const futurePayload = {
      schemaVersion: 99,
      ash: 910,
      totalAshEarned: 2100,
      selectedTurretId: 'tidereel',
      unlockedTurretIds: ['ashrain', 'tidereel'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'v99-nova-card'],
      bonusLevels: { hull_reinforce: 3, barrel_calibration: 2, cooling_manifold: 2, ash_salvage: 3 },
      stats: { runsCompleted: 9, victories: 4, bestTide: 20, totalKills: 2400 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      v99Extra: { season: 7 },
    };
    const futureEnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    });
    const futureBakStorage = createMemoryStorage({
      [META_SAVE_KEY]: 'broken-primary',
      [META_SAVE_BACKUP_KEY]: futureEnvStr,
    });
    const recoveredFuture = loadMetaSave(futureBakStorage);
    expect(recoveredFuture.status).toBe('recovered_from_backup');
    expect(recoveredFuture.sourceVersion).toBe(99);
    expect(recoveredFuture.data.ash).toBe(910);
    expect(futureBakStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(futureEnvStr);
    expect(futureBakStorage.getItem(META_SAVE_KEY)).toBe(futureEnvStr);
  });

  it('keeps in-memory unlockedCardIds order and checksum identical to persisted envelope when purchasing a card on saves with extra/future cards below MAX_UNLOCKED_CARDS', () => {
    const storage = createMemoryStorage();
    saveMetaSave(
      storage,
      migrateAndSanitizeMetaSave({
        ash: 200,
        unlockedCardIds: [...STARTER_CARD_IDS, 'v99-quantum-card', 'extra-card-1'],
        onboarding: {
          completed: false,
          aimed: true,
          shiftedThrottle: false,
          pickedCard: false,
        },
      }),
    );

    const store = new MetaProgressionStore(storage);
    expect(store.getState().unlockedCardIds.length).toBeLessThanOrEqual(20);
    expect(store.getState().unlockedCardIds.length).toBeLessThan(MAX_UNLOCKED_CARDS);

    const result = store.purchaseCard('chassis-cold-bore-chamber');
    expect(result.ok).toBe(true);

    const inMemory = store.getState();
    const reloaded = new MetaProgressionStore(storage).getState();
    const persistedEnvelope = JSON.parse(storage.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope;

    expect(inMemory.unlockedCardIds.length).toBeLessThanOrEqual(20);
    expect(inMemory.unlockedCardIds).toEqual(reloaded.unlockedCardIds);
    expect(result.state.unlockedCardIds).toEqual(reloaded.unlockedCardIds);
    expect(inMemory.unlockedCardIds.indexOf('chassis-cold-bore-chamber')).toBeLessThan(
      inMemory.unlockedCardIds.indexOf('v99-quantum-card'),
    );
    expect(inMemory.unlockedCardIds.indexOf('v99-quantum-card')).toBeLessThan(
      inMemory.unlockedCardIds.indexOf('extra-card-1'),
    );
    expect(computeMetaChecksum(inMemory)).toBe(persistedEnvelope.checksum);
    expect(persistedEnvelope.payload).toEqual(inMemory);
    // Explicit onboarding flags must remain preserved across purchaseCard sanitization
    expect(inMemory.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: false,
    });

    // Also verify future-schema (v99) save with extra cards loaded into store -> purchaseCard
    // notifies subscribers with exact sanitized unlockedCardIds order, matches persisted checksum,
    // writes v2 envelope cleanly to primary & .bak mirror, and preserves original v99 envelope
    // verbatim in META_SAVE_FUTURE_BACKUP_KEY (C2-1 / D3)
    const futurePayload = {
      schemaVersion: 99,
      ash: 200,
      totalAshEarned: 500,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'v99-quantum-card', 'extra-card-1'],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 3, victories: 1, bestTide: 12, totalKills: 300 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    };
    const futureEnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    });
    const futureStorage = createMemoryStorage({
      [META_SAVE_KEY]: futureEnvStr,
    });
    const futureStore = new MetaProgressionStore(futureStorage);
    let notifiedCardIds: readonly string[] | null = null;
    let notifiedChecksum: string | null = null;
    futureStore.subscribe((st) => {
      notifiedCardIds = [...st.unlockedCardIds];
      notifiedChecksum = computeMetaChecksum(st);
    });
    const futurePurchase = futureStore.purchaseCard('chassis-cold-bore-chamber');
    expect(futurePurchase.ok).toBe(true);
    const futureReloaded = new MetaProgressionStore(futureStorage).getState();
    const futurePersisted = JSON.parse(futureStorage.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope;
    expect(futurePersisted.v).toBe(META_SAVE_SCHEMA_VERSION);
    expect(futureStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(futureStorage.getItem(META_SAVE_KEY));
    expect(futureStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(futureEnvStr);
    expect(futureStore.getState().unlockedCardIds).toEqual(futureReloaded.unlockedCardIds);
    expect(notifiedCardIds).toEqual(futureReloaded.unlockedCardIds);
    expect(computeMetaChecksum(futureStore.getState())).toBe(futurePersisted.checksum);
    expect(notifiedChecksum).toBe(futurePersisted.checksum);
  });

  it('infers onboarding.completed = true on partially corrupted saves retaining bestTide or totalKills when runsCompleted/ash are lost, without false positives on fresh saves', () => {
    // 1. Direct migration with NaN runsCompleted/ash but retained bestTide: 6 (nested stats & flat legacy)
    const corruptBestTide = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: Number.NaN,
      stats: {
        runsCompleted: Number.NaN,
        victories: 0,
        bestTide: 6,
        totalKills: 0,
      },
    });
    expect(corruptBestTide.stats.bestTide).toBe(6);
    expect(corruptBestTide.stats.runsCompleted).toBe(0);
    expect(corruptBestTide.ash).toBe(0);
    expect(corruptBestTide.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    const flatCorruptBestTide = migrateAndSanitizeMetaSave({
      runsCompleted: Number.NaN,
      ash: Number.NaN,
      bestTide: 6,
    });
    expect(flatCorruptBestTide.stats.bestTide).toBe(6);
    expect(flatCorruptBestTide.onboarding.completed).toBe(true);

    // 2. Direct migration with NaN runsCompleted/ash but retained totalKills: 45 (nested stats & flat legacy)
    const corruptTotalKills = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: Number.NaN,
      stats: {
        runsCompleted: Number.NaN,
        victories: 0,
        bestTide: 0,
        totalKills: 45,
      },
    });
    expect(corruptTotalKills.stats.totalKills).toBe(45);
    expect(corruptTotalKills.stats.runsCompleted).toBe(0);
    expect(corruptTotalKills.ash).toBe(0);
    expect(corruptTotalKills.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    const flatCorruptKills = migrateAndSanitizeMetaSave({
      runsCompleted: Number.NaN,
      ash: Number.NaN,
      totalKills: 45,
    });
    expect(flatCorruptKills.stats.totalKills).toBe(45);
    expect(flatCorruptKills.onboarding.completed).toBe(true);

    // 3. Corrupted envelope recovery via loadMetaSave preserving bestTide / totalKills (both string 'NaN' and JSON-serialized null from Number.NaN)
    const bestTideStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: '00000000',
        payload: {
          ash: Number.NaN,
          stats: { runsCompleted: Number.NaN, bestTide: 6, totalKills: 0 },
          onboarding: 'corrupted',
        },
      }),
    });
    const repairedBestTide = loadMetaSave(bestTideStorage);
    expect(repairedBestTide.status).toBe('repaired_corrupt');
    expect(repairedBestTide.data.stats.bestTide).toBe(6);
    expect(repairedBestTide.data.onboarding.completed).toBe(true);

    const killsStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: '00000000',
        payload: {
          ash: 'NaN',
          stats: { runsCompleted: 'NaN', bestTide: 0, totalKills: 45 },
          onboarding: null,
        },
      }),
    });
    const repairedKills = loadMetaSave(killsStorage);
    expect(repairedKills.status).toBe('repaired_corrupt');
    expect(repairedKills.data.stats.totalKills).toBe(45);
    expect(repairedKills.data.onboarding.completed).toBe(true);

    // 4. Explicit tutorialCompleted: false / explicit onboarding.completed: false still takes precedence over bestTide/totalKills
    const explicitTutFalse = migrateAndSanitizeMetaSave({
      ash: Number.NaN,
      runsCompleted: Number.NaN,
      bestTide: 6,
      totalKills: 45,
      tutorialCompleted: false,
    });
    expect(explicitTutFalse.stats.bestTide).toBe(6);
    expect(explicitTutFalse.stats.totalKills).toBe(45);
    expect(explicitTutFalse.onboarding).toEqual({
      completed: false,
      aimed: false,
      shiftedThrottle: false,
      pickedCard: false,
    });

    const explicitOnboardingFalse = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: Number.NaN,
      stats: { runsCompleted: Number.NaN, victories: 0, bestTide: 6, totalKills: 45 },
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    expect(explicitOnboardingFalse.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: false,
    });

    // 5. Zero false positives on fresh or zero-stat saves (including negative/NaN bestTide & totalKills)
    const zeroProgress = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: Number.NaN,
      stats: {
        runsCompleted: Number.NaN,
        victories: 0,
        bestTide: 0,
        totalKills: 0,
      },
    });
    expect(zeroProgress.onboarding.completed).toBe(false);

    const invalidNegativeStats = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: -10,
      stats: {
        runsCompleted: -1,
        victories: Number.NaN,
        bestTide: -6,
        totalKills: Number.NEGATIVE_INFINITY,
      },
    });
    expect(invalidNegativeStats.onboarding.completed).toBe(false);
  });

  it('C1-1 / C2-2: transitions loadStatus to ok after first persisted mutation across fresh, migrated, recovered_from_backup, repaired_corrupt, and resetForTesting', () => {
    // 1. Fresh store -> settleRun() persists -> loadStatus, snapshot, subscribers, and lastSaveResult all reflect ok
    const freshStorage = createMemoryStorage();
    const freshStore = new MetaProgressionStore(freshStorage);
    expect(freshStore.getLoadStatus()).toBe('fresh');
    expect(freshStore.getLastSaveResult()).toEqual({ ok: true });

    const observed: Array<{
      readonly snapStatus: string;
      readonly storeStatus: string;
      readonly saveOk: boolean;
    }> = [];
    freshStore.subscribe((_state, snap) => {
      observed.push({
        snapStatus: snap.loadStatus,
        storeStatus: freshStore.getLoadStatus(),
        saveOk: freshStore.getLastSaveResult().ok,
      });
    });

    freshStore.settleRun({ outcome: 'defeat', finalTide: 8, kills: 100 });
    expect(freshStore.getLoadStatus()).toBe('ok');
    expect(freshStore.getCatalogSnapshot().loadStatus).toBe('ok');
    expect(freshStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(observed).toEqual([{ snapStatus: 'ok', storeStatus: 'ok', saveOk: true }]);

    // Defensive clone on getLastSaveResult()
    const saveResultCopy = freshStore.getLastSaveResult() as { ok: boolean };
    saveResultCopy.ok = false;
    expect(freshStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });

    // resetForTesting() without overrides -> resets to fresh + { ok: true }; with overrides -> persists & transitions to ok
    freshStore.resetForTesting();
    expect(freshStore.getLoadStatus()).toBe('fresh');
    expect(freshStore.getLastSaveResult()).toEqual({ ok: true });

    freshStore.resetForTesting({ ash: 120 });
    expect(freshStore.getLoadStatus()).toBe('ok');
    expect(freshStore.getCatalogSnapshot().loadStatus).toBe('ok');
    expect(freshStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });

    // 2. Migrated v1 store -> first persisted mutation (purchaseBonus) transitions to ok
    const v1Payload = {
      schemaVersion: 1,
      ash: 100,
      totalAshEarned: 100,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 1, victories: 0, bestTide: 5, totalKills: 40 },
    };
    const migratedStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      }),
    });
    const migratedStore = new MetaProgressionStore(migratedStorage);
    expect(migratedStore.getLoadStatus()).toBe('migrated');
    expect(migratedStore.purchaseBonus('hull_reinforce').ok).toBe(true);
    expect(migratedStore.getLoadStatus()).toBe('ok');
    expect(migratedStore.getCatalogSnapshot().loadStatus).toBe('ok');
    expect(migratedStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });

    // 3. Recovered-from-backup store -> first persisted mutation (selectTurret) transitions to ok
    const recoveredStorage = createMemoryStorage();
    saveMetaSave(
      recoveredStorage,
      migrateAndSanitizeMetaSave({
        ash: 200,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      }),
    );
    recoveredStorage.setItem(META_SAVE_KEY, '{broken-primary');
    const recoveredStore = new MetaProgressionStore(recoveredStorage);
    expect(recoveredStore.getLoadStatus()).toBe('recovered_from_backup');
    expect(recoveredStore.selectTurret('ridgebreaker').ok).toBe(true);
    expect(recoveredStore.getLoadStatus()).toBe('ok');
    expect(recoveredStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });

    // 4. Repaired-corrupt store -> first persisted mutation (markOnboardingProgress) transitions to ok
    const corruptStorage = createMemoryStorage({
      [META_SAVE_KEY]: '{broken',
      [META_SAVE_BACKUP_KEY]: '{also-broken',
    });
    const repairedStore = new MetaProgressionStore(corruptStorage);
    expect(repairedStore.getLoadStatus()).toBe('repaired_corrupt');
    repairedStore.markOnboardingProgress({ aimed: true });
    expect(repairedStore.getLoadStatus()).toBe('ok');
    expect(repairedStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
  });

  it('C1-1: exposes save failures via getLastSaveResult(), preserves loadStatus on QuotaExceededError/null storage, and recovers when writes succeed', () => {
    const backing = createMemoryStorage();
    let failMode: 'none' | 'all' | 'backup_only' = 'all';
    const flakyStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (failMode === 'all' || (failMode === 'backup_only' && k === META_SAVE_BACKUP_KEY)) {
          throw new Error('QuotaExceededError: storage quota exceeded');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const store = new MetaProgressionStore(flakyStorage);
    expect(store.getLoadStatus()).toBe('fresh');

    const seen: Array<{ readonly status: string; readonly saveOk: boolean }> = [];
    store.subscribe((_state, snap) => {
      seen.push({ status: snap.loadStatus, saveOk: store.getLastSaveResult().ok });
    });

    // Write throws QuotaExceededError -> does not throw, exposes failure, keeps loadStatus='fresh'
    expect(() =>
      store.settleRun({ outcome: 'victory', finalTide: 20, kills: 200 }),
    ).not.toThrow();
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
    expect(store.getLoadStatus()).toBe('fresh');
    expect(store.getCatalogSnapshot().loadStatus).toBe('fresh');
    expect(seen[0]).toEqual({ status: 'fresh', saveOk: false });

    // resetForTesting(overrides) under quota failure also surfaces failure and does not falsely flip to ok
    store.resetForTesting({ ash: 200 });
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
    expect(store.getLoadStatus()).toBe('fresh');

    // P2-1: Partial failure (primary saved, backup write fails only) transitions loadStatus='ok' while surfacing ok: false, primarySaved: true, backupSaved: false
    failMode = 'backup_only';
    expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().primarySaved).toBe(true);
    expect(store.getLastSaveResult().backupSaved).toBe(false);
    expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
    expect(store.getLoadStatus()).toBe('ok');

    // Once storage recovers, subsequent save resets lastSaveResult to ok: true and keeps loadStatus='ok'
    failMode = 'none';
    expect(store.purchaseBonus('barrel_calibration').ok).toBe(true);
    expect(store.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(store.getLoadStatus()).toBe('ok');
    expect(store.getCatalogSnapshot().loadStatus).toBe('ok');
    expect(seen[seen.length - 1]).toEqual({ status: 'ok', saveOk: true });

    // Null storage reports { ok: false, error: 'no_storage', primarySaved: false, backupSaved: false } and keeps loadStatus='fresh'
    const nullStore = new MetaProgressionStore(null);
    expect(nullStore.getLoadStatus()).toBe('fresh');
    nullStore.settleRun({ outcome: 'defeat', finalTide: 5, kills: 50 });
    expect(nullStore.getLastSaveResult()).toEqual({
      ok: false,
      error: 'no_storage',
      primarySaved: false,
      backupSaved: false,
    });
    expect(nullStore.getLoadStatus()).toBe('fresh');
  });

  it('C1-3: self-heals missing, corrupted, or stale .bak mirrors on loadMetaSave() when primary v2 or future v99 is intact', () => {
    const valid = migrateAndSanitizeMetaSave({
      ash: 480,
      totalAshEarned: 920,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
    });
    const encodedValid = JSON.stringify(createMetaSaveEnvelope(valid));

    // 1. Valid v2 primary + missing .bak -> returns ok and heals .bak; subsequent primary corruption recovers 100%
    const missingBakStorage = createMemoryStorage({
      [META_SAVE_KEY]: encodedValid,
    });
    const loadedMissing = loadMetaSave(missingBakStorage);
    expect(loadedMissing.status).toBe('ok');
    expect(loadedMissing.data.ash).toBe(480);
    expect(missingBakStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(encodedValid);

    missingBakStorage.setItem(META_SAVE_KEY, '{corrupted-after-heal');
    const recoveredAfterHeal = loadMetaSave(missingBakStorage);
    expect(recoveredAfterHeal.status).toBe('recovered_from_backup');
    expect(recoveredAfterHeal.data).toEqual(valid);

    // 2. Valid v2 primary + corrupted .bak -> heals .bak
    const corruptBakStorage = createMemoryStorage({
      [META_SAVE_KEY]: encodedValid,
      [META_SAVE_BACKUP_KEY]: '{bad-json',
    });
    expect(loadMetaSave(corruptBakStorage).status).toBe('ok');
    expect(corruptBakStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(encodedValid);

    // 3. Valid v2 primary + stale older v2 .bak -> refreshes .bak to match primary
    const staleBak = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 10 })),
    );
    const staleBakStorage = createMemoryStorage({
      [META_SAVE_KEY]: encodedValid,
      [META_SAVE_BACKUP_KEY]: staleBak,
    });
    expect(loadMetaSave(staleBakStorage).status).toBe('ok');
    expect(staleBakStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(encodedValid);

    // 4. Valid future v99 primary + missing .bak -> mirrors v99 verbatim without downgrading
    const futurePayload = {
      schemaVersion: 99,
      ash: 777,
      totalAshEarned: 1500,
      selectedTurretId: 'cinderlob',
      unlockedTurretIds: ['ashrain', 'cinderlob'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'v99-quantum-card'],
      bonusLevels: { hull_reinforce: 2, barrel_calibration: 1, cooling_manifold: 1, ash_salvage: 2 },
      stats: { runsCompleted: 8, victories: 3, bestTide: 20, totalKills: 1400 },
      futureRelics: ['sun-core'],
    };
    const futureEnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    });
    const futureMissingBak = createMemoryStorage({
      [META_SAVE_KEY]: futureEnvStr,
    });
    const loadedFuture = loadMetaSave(futureMissingBak);
    expect(loadedFuture.status).toBe('ok');
    expect(loadedFuture.sourceVersion).toBe(99);
    expect(futureMissingBak.getItem(META_SAVE_BACKUP_KEY)).toBe(futureEnvStr);

    // 5. Read-only / throwing setItem during .bak heal never throws and still returns ok
    const readOnlyStorage: StorageLike = {
      getItem: (k) => (k === META_SAVE_KEY ? encodedValid : null),
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    const loadedReadOnly = loadMetaSave(readOnlyStorage);
    expect(loadedReadOnly.status).toBe('ok');
    expect(loadedReadOnly.data).toEqual(valid);
  });

  it('C2-1: preserves future v99 saves verbatim in future.bak across v2 writes/reloads, mirrors live v2 in .bak, and never clobbers v99 primary when archive write fails', () => {
    const futurePayload = {
      schemaVersion: 99,
      ash: 500,
      totalAshEarned: 1100,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'v99-quantum-card'],
      bonusLevels: { hull_reinforce: 2, barrel_calibration: 1, cooling_manifold: 0, ash_salvage: 1 },
      stats: { runsCompleted: 4, victories: 1, bestTide: 20, totalKills: 800 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      futureRelics: ['sun-core'],
    };
    const futureEnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    });

    // Test both initial layouts: (A) v99 in primary only (no .bak), and (B) v99 in both primary + .bak
    const initialSeeds: ReadonlyArray<Record<string, string>> = [
      { [META_SAVE_KEY]: futureEnvStr },
      { [META_SAVE_KEY]: futureEnvStr, [META_SAVE_BACKUP_KEY]: futureEnvStr },
    ];

    for (const seed of initialSeeds) {
      const storage = createMemoryStorage(seed);
      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(500);

      const settlement = store.settleRun({ outcome: 'defeat', finalTide: 10, kills: 100 });
      expect(settlement.newAshBalance).toBeGreaterThan(500);
      expect(store.selectTurret('ridgebreaker').ok).toBe(true);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });

      // Primary and .bak mirror BOTH update to live v2 with latest v2 session progress
      const rawPrimary = storage.getItem(META_SAVE_KEY)!;
      const primaryParsed = JSON.parse(rawPrimary) as MetaSaveEnvelope;
      expect(primaryParsed.v).toBe(META_SAVE_SCHEMA_VERSION);
      expect(primaryParsed.payload.ash).toBe(settlement.newAshBalance);
      expect(primaryParsed.payload.selectedTurretId).toBe('ridgebreaker');
      expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(rawPrimary);

      // future.bak holds verbatim v99 envelope with futureRelics intact
      expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(futureEnvStr);
      const futureArchiveParsed = JSON.parse(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)!) as {
        v: number;
        payload: { futureRelics: string[] };
      };
      expect(futureArchiveParsed.v).toBe(99);
      expect(futureArchiveParsed.payload.futureRelics).toEqual(['sun-core']);

      // Subsequent loadMetaSave returns updated v2 primary, keeps .bak mirrored, AND leaves v99 future.bak untouched
      const reloaded = loadMetaSave(storage);
      expect(reloaded.status).toBe('ok');
      expect(reloaded.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
      expect(reloaded.data.ash).toBe(settlement.newAshBalance);
      expect(reloaded.data.selectedTurretId).toBe('ridgebreaker');
      expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(rawPrimary);
      expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(futureEnvStr);
    }

    // Direct saveMetaSave on v99 primary with NO archive when future.bak write fails -> returns ok:false and NEVER clobbers v99 primary
    const backingQuota = createMemoryStorage({ [META_SAVE_KEY]: futureEnvStr });
    const failArchiveStorage: StorageLike = {
      getItem: (k) => backingQuota.getItem(k),
      setItem: (k, v) => {
        if (k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new Error('QuotaExceededError: future archive full');
        }
        backingQuota.setItem(k, v);
      },
      removeItem: (k) => backingQuota.removeItem(k),
    };
    const failedSave = saveMetaSave(
      failArchiveStorage,
      migrateAndSanitizeMetaSave({ ash: 999 }),
    );
    expect(failedSave.ok).toBe(false);
    expect(failedSave.error).toContain('QuotaExceededError');
    expect(failedSave.primarySaved).toBe(false);
    expect(failedSave.backupSaved).toBe(false);
    expect(backingQuota.getItem(META_SAVE_KEY)).toBe(futureEnvStr);
    expect(backingQuota.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
    expect(backingQuota.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    // Un-enveloped valid v99 raw object in primary -> preserved verbatim in future.bak while .bak mirrors live v2
    const rawFutureStr = JSON.stringify(futurePayload);
    const rawFutureStorage = createMemoryStorage({ [META_SAVE_KEY]: rawFutureStr });
    const rawSaveRes = saveMetaSave(
      rawFutureStorage,
      migrateAndSanitizeMetaSave({ ash: 620 }),
    );
    expect(rawSaveRes).toEqual({ ok: true, primarySaved: true, backupSaved: true });
    expect(rawFutureStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(rawFutureStr);
    expect(rawFutureStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      rawFutureStorage.getItem(META_SAVE_KEY),
    );
    const rawReloaded = loadMetaSave(rawFutureStorage);
    expect(rawReloaded.status).toBe('ok');
    expect(rawReloaded.data.ash).toBe(620);
    expect(rawFutureStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(rawFutureStr);
    expect(rawFutureStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      rawFutureStorage.getItem(META_SAVE_KEY),
    );

    // Corrupt future object {"schemaVersion":99,"ash":"corrupt"} is NOT treated as a valid future save
    const corruptFutureStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({ schemaVersion: 99, ash: 'corrupt' }),
    });
    expect(saveMetaSave(corruptFutureStorage, createDefaultMetaSaveData())).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(corruptFutureStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
    expect(corruptFutureStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      corruptFutureStorage.getItem(META_SAVE_KEY),
    );
  });

  it('C1-3 / C2-1 multi-version & envelope precedence: never downgrades a higher-version or checksummed future archive and heals lower/stale future .bak', () => {
    const v3Payload = {
      schemaVersion: 3,
      ash: 180,
      totalAshEarned: 400,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 2, victories: 0, bestTide: 10, totalKills: 180 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      v3Modifier: 'ember-lens',
    };
    const v3EnvStr = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3Payload),
      payload: v3Payload,
    });

    const v99Payload = {
      schemaVersion: 99,
      ash: 550,
      totalAshEarned: 1200,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'v99-quantum-card'],
      bonusLevels: { hull_reinforce: 2, barrel_calibration: 1, cooling_manifold: 1, ash_salvage: 1 },
      stats: { runsCompleted: 6, victories: 2, bestTide: 20, totalKills: 950 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      futureRelics: ['sun-core'],
    };
    const v99EnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });

    // 1. v3 primary + v99 .bak -> loadMetaSave() must NOT overwrite v99 .bak with v3
    const loadV3OverV99 = createMemoryStorage({
      [META_SAVE_KEY]: v3EnvStr,
      [META_SAVE_BACKUP_KEY]: v99EnvStr,
    });
    const loadedV3 = loadMetaSave(loadV3OverV99);
    expect(loadedV3.status).toBe('ok');
    expect(loadedV3.sourceVersion).toBe(3);
    expect(loadV3OverV99.getItem(META_SAVE_BACKUP_KEY)).toBe(v99EnvStr);

    // 2. v3 primary + v99 .bak -> saveMetaSave(v2) must archive v99 (NOT downgrade to v3) in future.bak and mirror live v2 in .bak
    const saveV3OverV99 = createMemoryStorage({
      [META_SAVE_KEY]: v3EnvStr,
      [META_SAVE_BACKUP_KEY]: v99EnvStr,
    });
    expect(saveMetaSave(saveV3OverV99, migrateAndSanitizeMetaSave({ ash: 210 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(
      (JSON.parse(saveV3OverV99.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope).v,
    ).toBe(META_SAVE_SCHEMA_VERSION);
    expect(saveV3OverV99.getItem(META_SAVE_BACKUP_KEY)).toBe(saveV3OverV99.getItem(META_SAVE_KEY));
    expect(saveV3OverV99.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvStr);

    // 3. P1-3: Un-enveloped v99 primary + checksummed v99 envelope .bak -> loadMetaSave recovers verified checksummed .bak, and saveMetaSave archives checksummed v99 envelope in future.bak while mirroring live v2 in .bak
    const rawV99PrimaryStr = JSON.stringify({ ...v99Payload, ash: 100 });
    const unenvOverEnv = createMemoryStorage({
      [META_SAVE_KEY]: rawV99PrimaryStr,
      [META_SAVE_BACKUP_KEY]: v99EnvStr,
    });
    const loadedUnenvOverEnv = loadMetaSave(unenvOverEnv);
    expect(loadedUnenvOverEnv.status).toBe('recovered_from_backup');
    expect(loadedUnenvOverEnv.data.ash).toBe(550);
    expect(unenvOverEnv.getItem(META_SAVE_BACKUP_KEY)).toBe(v99EnvStr);

    const saveUnenvOverEnv = createMemoryStorage({
      [META_SAVE_KEY]: rawV99PrimaryStr,
      [META_SAVE_BACKUP_KEY]: v99EnvStr,
    });
    expect(saveMetaSave(saveUnenvOverEnv, migrateAndSanitizeMetaSave({ ash: 220 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(saveUnenvOverEnv.getItem(META_SAVE_BACKUP_KEY)).toBe(
      saveUnenvOverEnv.getItem(META_SAVE_KEY),
    );
    expect(saveUnenvOverEnv.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvStr);

    // 4. Un-enveloped v99 primary + stale un-enveloped v99 .bak self-heals .bak; checksummed v3 .bak beats un-enveloped v99 primary while checksummed v99 primary heals lower v3 .bak
    const staleRawV99 = JSON.stringify({ ...v99Payload, ash: 10 });
    const newerRawV99 = JSON.stringify(v99Payload);
    const healStaleUnenv = createMemoryStorage({
      [META_SAVE_KEY]: newerRawV99,
      [META_SAVE_BACKUP_KEY]: staleRawV99,
    });
    expect(loadMetaSave(healStaleUnenv).status).toBe('ok');
    expect(healStaleUnenv.getItem(META_SAVE_BACKUP_KEY)).toBe(newerRawV99);

    const unenvVsChecksummedV3 = createMemoryStorage({
      [META_SAVE_KEY]: newerRawV99,
      [META_SAVE_BACKUP_KEY]: v3EnvStr,
    });
    const recoveredV3 = loadMetaSave(unenvVsChecksummedV3);
    expect(recoveredV3.status).toBe('recovered_from_backup');
    expect(recoveredV3.sourceVersion).toBe(3);
    expect(unenvVsChecksummedV3.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvStr);

    const healLowerV3WithEnvelopedV99 = createMemoryStorage({
      [META_SAVE_KEY]: v99EnvStr,
      [META_SAVE_BACKUP_KEY]: v3EnvStr,
    });
    expect(loadMetaSave(healLowerV3WithEnvelopedV99).status).toBe('ok');
    expect(healLowerV3WithEnvelopedV99.getItem(META_SAVE_BACKUP_KEY)).toBe(v99EnvStr);

    // 5. v2 primary + corrupt future .bak {"schemaVersion":99,"ash":"corrupt"} -> loadMetaSave heals .bak to valid v2 primary
    const validV2 = JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 333 })));
    const corruptFutureBak = createMemoryStorage({
      [META_SAVE_KEY]: validV2,
      [META_SAVE_BACKUP_KEY]: JSON.stringify({ schemaVersion: 99, ash: 'corrupt' }),
    });
    expect(loadMetaSave(corruptFutureBak).status).toBe('ok');
    expect(corruptFutureBak.getItem(META_SAVE_BACKUP_KEY)).toBe(validV2);
  });

  it('C1-1: preserves real browser DOMException names, handles empty/cross-realm errors, and covers purchaseTurret/purchaseCard/migrated failure & recovery transitions', () => {
    // 1. Real browser DOMException & empty Error / plain error object reporting in saveMetaSave & MetaProgressionStore
    const makeThrowingStorage = (errToThrow: unknown): StorageLike => ({
      getItem: () => null,
      setItem: () => {
        throw errToThrow;
      },
      removeItem: () => {},
    });

    const domWithMsgStore = new MetaProgressionStore(
      makeThrowingStorage(new DOMException('The quota has been exceeded.', 'QuotaExceededError')),
    );
    domWithMsgStore.settleRun({ outcome: 'defeat', finalTide: 3, kills: 20 });
    expect(domWithMsgStore.getLastSaveResult().ok).toBe(false);
    expect(domWithMsgStore.getLastSaveResult().error).toContain('QuotaExceededError');
    expect(domWithMsgStore.getLastSaveResult().error).toContain('The quota has been exceeded.');
    expect(domWithMsgStore.getLoadStatus()).toBe('fresh');

    const domEmptyMsgRes = saveMetaSave(
      makeThrowingStorage(new DOMException('', 'QuotaExceededError')),
      createDefaultMetaSaveData(),
    );
    expect(domEmptyMsgRes).toEqual({
      ok: false,
      error: 'QuotaExceededError',
      primarySaved: false,
      backupSaved: false,
    });

    const emptyErrRes = saveMetaSave(
      makeThrowingStorage(new Error('')),
      createDefaultMetaSaveData(),
    );
    expect(emptyErrRes).toEqual({
      ok: false,
      error: 'storage_write_failed',
      primarySaved: false,
      backupSaved: false,
    });

    const crossRealmDomRes = saveMetaSave(
      makeThrowingStorage({ name: 'QuotaExceededError', message: 'Quota exceeded' }),
      createDefaultMetaSaveData(),
    );
    expect(crossRealmDomRes).toEqual({
      ok: false,
      error: 'QuotaExceededError: Quota exceeded',
      primarySaved: false,
      backupSaved: false,
    });

    // 2. purchaseTurret & purchaseCard transition loadStatus -> 'ok', and ok -> later write failure -> recovery works cleanly
    const v1RichPayload = {
      schemaVersion: 1,
      ash: 600,
      totalAshEarned: 600,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 3, victories: 1, bestTide: 12, totalKills: 300 },
    };
    const v1RichStr = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(v1RichPayload),
      payload: v1RichPayload,
    });
    const turretBacking = createMemoryStorage({ [META_SAVE_KEY]: v1RichStr });
    let failWrites = true;
    const toggleStorage: StorageLike = {
      getItem: (k) => turretBacking.getItem(k),
      setItem: (k, v) => {
        if (failWrites) {
          throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        }
        turretBacking.setItem(k, v);
      },
      removeItem: (k) => turretBacking.removeItem(k),
    };
    const migratedFailStore = new MetaProgressionStore(toggleStorage);
    expect(migratedFailStore.getLoadStatus()).toBe('migrated');
    expect(migratedFailStore.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(migratedFailStore.getLoadStatus()).toBe('migrated');
    expect(migratedFailStore.getLastSaveResult().ok).toBe(false);
    expect(migratedFailStore.getLastSaveResult().error).toContain('QuotaExceededError');

    failWrites = false;
    expect(migratedFailStore.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
    expect(migratedFailStore.getLoadStatus()).toBe('ok');
    expect(migratedFailStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });

    // Once 'ok', a subsequent write failure still surfaces via getLastSaveResult(), and resetForTesting() clears it
    failWrites = true;
    expect(migratedFailStore.purchaseBonus('hull_reinforce').ok).toBe(true);
    expect(migratedFailStore.getLastSaveResult().ok).toBe(false);
    expect(migratedFailStore.getLastSaveResult().error).toContain('QuotaExceededError');
    migratedFailStore.resetForTesting();
    expect(migratedFailStore.getLoadStatus()).toBe('fresh');
    expect(migratedFailStore.getLastSaveResult()).toEqual({ ok: true });
  });
});

describe('MetaProgressionStore onboarding progression & idempotency', () => {
  it('merges onboarding flags monotonically, notifies/persists only on actual change, auto-completes on 3rd step, and reloads cleanly', () => {
    let setItemCalls = 0;
    const backing = createMemoryStorage();
    const trackedStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        setItemCalls += 1;
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const store = new MetaProgressionStore(trackedStorage);
    expect(store.getState().onboarding).toEqual({
      completed: false,
      aimed: false,
      shiftedThrottle: false,
      pickedCard: false,
    });
    expect(store.getCatalogSnapshot().onboarding).toEqual({
      completed: false,
      aimed: false,
      shiftedThrottle: false,
      pickedCard: false,
    });

    let notifyCount = 0;
    store.subscribe(() => {
      notifyCount += 1;
    });

    // Empty / false / null patch is a strict no-op (zero writes, zero notifications)
    store.markOnboardingProgress({});
    store.markOnboardingProgress({ aimed: false });
    store.markOnboardingProgress(null as unknown as Partial<MetaOnboardingState>);
    expect(notifyCount).toBe(0);
    expect(setItemCalls).toBe(0);

    // Step 1: aimed -> notifies once, writes primary + .bak (2 setItem calls)
    const afterAim = store.markOnboardingProgress({ aimed: true });
    expect(afterAim.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: false,
    });
    expect(notifyCount).toBe(1);
    expect(setItemCalls).toBe(2);

    // Repeating aimed: true or trying aimed: false is monotonic no-op
    store.markOnboardingProgress({ aimed: true });
    store.markOnboardingProgress({ aimed: false });
    expect(store.getState().onboarding.aimed).toBe(true);
    expect(notifyCount).toBe(1);
    expect(setItemCalls).toBe(2);

    // Step 2: shiftedThrottle
    store.markOnboardingProgress({ shiftedThrottle: true });
    expect(store.getState().onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: false,
    });
    expect(notifyCount).toBe(2);
    expect(setItemCalls).toBe(4);

    // Step 3: pickedCard -> auto-sets completed: true
    const afterAll = store.markOnboardingProgress({ pickedCard: true });
    expect(afterAll.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });
    expect(notifyCount).toBe(3);
    expect(setItemCalls).toBe(6);

    // Calling completeOnboarding or re-marking steps is now a strict no-op
    store.completeOnboarding();
    store.markOnboardingProgress({ aimed: true, shiftedThrottle: true, pickedCard: true });
    expect(notifyCount).toBe(3);
    expect(setItemCalls).toBe(6);

    // Persists cleanly across fresh store reload
    const reloadedStore = new MetaProgressionStore(backing);
    expect(reloadedStore.getLoadStatus()).toBe('ok');
    expect(reloadedStore.getState().onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // Separate test for completeOnboarding() shortcut & resetForTesting override
    const freshStorage = createMemoryStorage();
    const freshStore = new MetaProgressionStore(freshStorage);
    let freshNotifies = 0;
    freshStore.subscribe(() => {
      freshNotifies += 1;
    });
    freshStore.completeOnboarding();
    expect(freshNotifies).toBe(1);
    expect(freshStore.getState().onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });
    expect(new MetaProgressionStore(freshStorage).getState().onboarding).toEqual(
      freshStore.getState().onboarding,
    );
    freshStore.completeOnboarding();
    expect(freshNotifies).toBe(1);

    // resetForTesting supports onboarding override and returns defensive clone
    const resetState = freshStore.resetForTesting({
      ash: 50,
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    expect(resetState.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: false,
    });
    (resetState.onboarding as { aimed: boolean }).aimed = false;
    expect(freshStore.getState().onboarding.aimed).toBe(true);
  });
});

describe('Unlock milestones (computeMetaMilestones) & Settlement view contract integration', () => {
  it('tracks the 3-run progression curve from early T2 defeat (10 Ash) -> T10 defeat (84 Ash) -> turret unlock -> full-maxed state', () => {
    const storage = createMemoryStorage();
    const store = new MetaProgressionStore(storage);

    // Fresh baseline milestones (0 Ash)
    const freshSnap = store.getCatalogSnapshot();
    expect(freshSnap.milestones.affordableCount).toBe(0);
    expect(freshSnap.milestones.newlyAffordableCount).toBe(0);
    expect(freshSnap.milestones.affordableTurretNames).toEqual([]);
    expect(freshSnap.milestones.unlockedTurretCount).toBe(1);
    expect(freshSnap.milestones.totalTurretCount).toBe(6);
    expect(freshSnap.milestones.unlockedCardCount).toBe(0);
    expect(freshSnap.milestones.totalUnlockableCardCount).toBe(4);
    expect(freshSnap.milestones.bonusLevelsEarned).toBe(0);
    expect(freshSnap.milestones.bonusLevelsTotal).toBe(19);
    expect(freshSnap.milestones.nextLockedTurret).toEqual({
      kind: 'turret',
      id: 'ridgebreaker',
      name: '断脊',
      subtitle: '重轨炮',
      cost: 80,
      missingAsh: 80,
      progressRatio: 0,
    });
    expect(freshSnap.milestones.nextCheapestUnlock).toEqual({
      kind: 'bonus',
      id: 'hull_reinforce',
      name: '壁垒补强',
      subtitle: 'Lv.1',
      cost: 15,
      missingAsh: 15,
      progressRatio: 0,
    });

    // Run 1: Early T2 defeat with 50 kills -> tideAsh 8 + killAsh 2 = 10 Ash (< 15 cheapest, previousAsh = 0)
    const run1Settlement = store.settleRun({ outcome: 'defeat', finalTide: 2, kills: 50 });
    expect(run1Settlement.totalAshEarned).toBe(10);
    expect(run1Settlement.newAshBalance).toBe(10);
    expect(run1Settlement.isNewBestTide).toBe(true);

    const run1Milestones = computeMetaMilestones(store.getState(), run1Settlement.previousAsh);
    expect(run1Milestones.affordableCount).toBe(0);
    expect(run1Milestones.newlyAffordableCount).toBe(0);
    expect(run1Milestones.affordableTurretNames).toEqual([]);
    expect(run1Milestones.nextCheapestUnlock).toEqual({
      kind: 'bonus',
      id: 'hull_reinforce',
      name: '壁垒补强',
      subtitle: 'Lv.1',
      cost: 15,
      missingAsh: 5,
      progressRatio: 10 / 15,
    });
    expect(run1Milestones.nextLockedTurret).toEqual({
      kind: 'turret',
      id: 'ridgebreaker',
      name: '断脊',
      subtitle: '重轨炮',
      cost: 80,
      missingAsh: 70,
      progressRatio: 10 / 80,
    });

    const run1View = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 2,
      kills: 50,
      scrap: 70,
      score: 420,
      runDurationMs: 32_000,
      settlement: run1Settlement,
      milestones: run1Milestones,
      elapsedMs: 900,
    });
    expect(run1View.ashBreakdownText).toBe('潮次 +8 · 击杀 +2');
    expect(run1View.newBestBadgeText).toBe('新纪录！');
    expect(run1View.hasAffordableUnlock).toBe(false);
    expect(run1View.unlockTeaserText).toBe('距「壁垒补强」还差 5 灰烬');
    expect(run1View.unlockProgressRatio).toBeCloseTo(10 / 15, 6);

    // Run 2: T10 defeat with 850 kills -> tideAsh 40 + killAsh 34 = +74 Ash (10 -> 84 Ash)
    const run2Settlement = store.settleRun({ outcome: 'defeat', finalTide: 10, kills: 850 });
    expect(run2Settlement.totalAshEarned).toBe(74);
    expect(run2Settlement.previousAsh).toBe(10);
    expect(run2Settlement.newAshBalance).toBe(84);

    const run2Milestones = computeMetaMilestones(store.getState(), run2Settlement.previousAsh);
    // Affordable <= 84: ridgebreaker(80), cold-bore(65), recoil-bulwark(75), 4 Lv1 bonuses(15,17,15,20) = 7 items
    expect(run2Milestones.affordableCount).toBe(7);
    expect(run2Milestones.newlyAffordableCount).toBe(7);
    expect(run2Milestones.affordableTurretNames).toEqual(['断脊']);
    expect(run2Milestones.nextLockedTurret?.id).toBe('ridgebreaker');
    expect(run2Milestones.nextLockedTurret?.missingAsh).toBe(0);
    expect(run2Milestones.nextLockedTurret?.progressRatio).toBe(1);

    const run2View = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 10,
      kills: 850,
      scrap: 480,
      score: 2600,
      runDurationMs: 110_000,
      settlement: run2Settlement,
      milestones: run2Milestones,
      elapsedMs: 900,
    });
    expect(run2View.ashBreakdownText).toBe('潮次 +40 · 击杀 +34');
    expect(run2View.newBestBadgeText).toBe('新纪录！');
    expect(run2View.hasAffordableUnlock).toBe(true);
    expect(run2View.unlockTeaserText).toBe('可解锁新炮「断脊」等 7 项');
    expect(run2View.unlockProgressRatio).toBe(1);

    // Run 3: Purchase ridgebreaker (80 Ash, 4 Ash left) -> earn +46 Ash (4 -> 50 Ash) -> bonuses affordable but not next turret (120)
    expect(store.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(store.getState().ash).toBe(4);
    const run3Settlement = store.settleRun({ outcome: 'defeat', finalTide: 8, kills: 350 }); // 32 + 14 = 46 -> 50 Ash
    expect(run3Settlement.newAshBalance).toBe(50);
    expect(run3Settlement.isNewBestTide).toBe(false);

    const run3Milestones = computeMetaMilestones(store.getState(), run3Settlement.previousAsh);
    expect(run3Milestones.unlockedTurretCount).toBe(2);
    expect(run3Milestones.affordableTurretNames).toEqual([]);
    expect(run3Milestones.affordableCount).toBe(4); // 4 Lv1 bonuses (15, 17, 15, 20)
    expect(run3Milestones.newlyAffordableCount).toBe(4);
    expect(run3Milestones.nextLockedTurret?.id).toBe('mawbore');
    expect(run3Milestones.nextLockedTurret?.missingAsh).toBe(70);

    const run3View = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 8,
      kills: 350,
      scrap: 310,
      score: 1850,
      runDurationMs: 82_000,
      settlement: run3Settlement,
      milestones: run3Milestones,
      elapsedMs: 900,
    });
    expect(run3View.newBestBadgeText).toBe('');
    expect(run3View.hasAffordableUnlock).toBe(true);
    expect(run3View.unlockTeaserText).toBe('军械库有 4 项新武装可解锁！');
    expect(run3View.unlockProgressRatio).toBe(1);

    // Full-maxed state -> nextLockedTurret & nextCheapestUnlock both null
    store.resetForTesting({
      ash: 999,
      unlockedTurretIds: META_TURRET_UNLOCKS.map((t) => t.id),
      unlockedCardIds: META_CARD_UNLOCKS.map((c) => c.id),
      bonusLevels: {
        hull_reinforce: 5,
        barrel_calibration: 5,
        cooling_manifold: 5,
        ash_salvage: 4,
      },
    });
    const maxedMilestones = computeMetaMilestones(store.getState(), 100);
    expect(maxedMilestones.affordableCount).toBe(0);
    expect(maxedMilestones.newlyAffordableCount).toBe(0);
    expect(maxedMilestones.affordableTurretNames).toEqual([]);
    expect(maxedMilestones.nextLockedTurret).toBeNull();
    expect(maxedMilestones.nextCheapestUnlock).toBeNull();
    expect(maxedMilestones.unlockedTurretCount).toBe(6);
    expect(maxedMilestones.totalTurretCount).toBe(6);
    expect(maxedMilestones.unlockedCardCount).toBe(4);
    expect(maxedMilestones.totalUnlockableCardCount).toBe(4);
    expect(maxedMilestones.bonusLevelsEarned).toBe(19);
    expect(maxedMilestones.bonusLevelsTotal).toBe(19);

    const maxedView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'victory',
      tideReached: 20,
      kills: 200,
      scrap: 900,
      score: 5000,
      runDurationMs: 120_000,
      settlement: calculateRunAshSettlement({ outcome: 'victory', finalTide: 20, kills: 200 }, 4, 20, 999),
      milestones: maxedMilestones,
      elapsedMs: 900,
    });
    expect(maxedView.ashBreakdownText).toBe('潮次 +100 · 击杀 +8 · 通关 +75 · 收集器 ×1.4');
    expect(maxedView.hasAffordableUnlock).toBe(false);
    expect(maxedView.unlockTeaserText).toBe('军械库全部武装已满级');
    expect(maxedView.unlockProgressRatio).toBe(1);
  });

  it('handles milestone tie-breaking (turret > card > bonus), previousAsh boundary cases, single-turret teaser, stress mode, and formatAshBreakdownText edge cases', () => {
    // 1. Cheapest card (ballistics-shrapnel-deathburst 85) beats Lv.2 bonuses (90/103/90/120),
    //    turret (mawbore 120) ties bonus Lv.2 (ash_salvage 120) -> turret wins,
    //    and bonus Lv.2 tie (hull_reinforce 90 vs cooling_manifold 90) -> catalog order wins!
    expect(META_CARD_UNLOCK_BY_ID['ballistics-shrapnel-deathburst']?.cost).toBe(85);
    expect(META_BONUS_BY_ID.hull_reinforce.costs[1]).toBe(90);
    expect(META_BONUS_BY_ID.cooling_manifold.costs[1]).toBe(90);
    expect(META_BONUS_BY_ID.ash_salvage.costs[1]).toBe(120);
    const tieState = migrateAndSanitizeMetaSave({
      ash: 60,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'], // next turret: mawbore (120)
      unlockedCardIds: [
        ...STARTER_CARD_IDS,
        'chassis-cold-bore-chamber',
        'survival-recoil-bulwark',
      ], // next card: ballistics-shrapnel-deathburst (85)
      bonusLevels: {
        hull_reinforce: 1, // next cost 90
        barrel_calibration: 1, // next cost 103
        cooling_manifold: 1, // next cost 90
        ash_salvage: 1, // next cost 120 (exact tie with mawbore!)
      },
    });
    const tieMilestones = computeMetaMilestones(tieState);
    expect(tieMilestones.newlyAffordableCount).toBe(0); // previousAsh omitted
    expect(tieMilestones.nextCheapestUnlock).toEqual({
      kind: 'card',
      id: 'ballistics-shrapnel-deathburst',
      name: '碎壳殉爆',
      subtitle: '规则卡',
      cost: 85,
      missingAsh: 25,
      progressRatio: 60 / 85,
    });

    // Exact tie: turret (mawbore 120) vs bonus Lv.2 (ash_salvage 120) -> turret wins!
    const mawboreVsSalvageTie = computeMetaMilestones(
      migrateAndSanitizeMetaSave({
        ash: 60,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'], // next turret: mawbore (120)
        unlockedCardIds: META_CARD_UNLOCKS.map((c) => c.id),
        bonusLevels: {
          hull_reinforce: 2, // next cost 125
          barrel_calibration: 2, // next cost 145
          cooling_manifold: 2, // next cost 125
          ash_salvage: 1, // next cost 120 (exact tie with mawbore!)
        },
      }),
    );
    expect(mawboreVsSalvageTie.nextCheapestUnlock).toEqual({
      kind: 'turret',
      id: 'mawbore',
      name: '裂口',
      subtitle: '近距霰炮',
      cost: 120,
      missingAsh: 60,
      progressRatio: 0.5,
    });

    // Exact bonus catalog-order tie: hull_reinforce Lv.2 (90) vs cooling_manifold Lv.2 (90) -> hull_reinforce wins!
    const bonusOrderTie = computeMetaMilestones(
      migrateAndSanitizeMetaSave({
        ash: 45,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'], // next turret: mawbore (120)
        unlockedCardIds: META_CARD_UNLOCKS.map((c) => c.id),
        bonusLevels: {
          hull_reinforce: 1, // next cost 90 (order 0)
          barrel_calibration: 1, // next cost 103
          cooling_manifold: 1, // next cost 90 (order 2)
          ash_salvage: 1, // next cost 120
        },
      }),
    );
    expect(bonusOrderTie.nextCheapestUnlock).toEqual({
      kind: 'bonus',
      id: 'hull_reinforce',
      name: '壁垒补强',
      subtitle: 'Lv.2',
      cost: 90,
      missingAsh: 45,
      progressRatio: 0.5,
    });

    // Tie-breaking: turret (tidereel 260) vs bonus Lv.5 (hull_reinforce 260 & cooling_manifold 260) -> turret wins!
    expect(META_BONUS_BY_ID.hull_reinforce.costs[4]).toBe(260);
    expect(META_BONUS_BY_ID.cooling_manifold.costs[4]).toBe(260);
    const turretVsBonusTieState = migrateAndSanitizeMetaSave({
      ash: 130,
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob'], // next turret: tidereel (260)
      unlockedCardIds: META_CARD_UNLOCKS.map((c) => c.id),
      bonusLevels: {
        hull_reinforce: 4, // next cost 260 (exact tie with tidereel!)
        barrel_calibration: 4, // next cost 290
        cooling_manifold: 4, // next cost 260 (exact tie with tidereel!)
        ash_salvage: 3, // next cost 275
      },
    });
    const turretVsBonusMilestones = computeMetaMilestones(turretVsBonusTieState);
    expect(turretVsBonusMilestones.nextCheapestUnlock).toEqual({
      kind: 'turret',
      id: 'tidereel',
      name: '折潮',
      subtitle: '回旋投刃',
      cost: 260,
      missingAsh: 130,
      progressRatio: 0.5,
    });

    // 2. previousAsh partial overlap: only items with previousAsh < cost <= ash count as newly affordable
    const overlapState = migrateAndSanitizeMetaSave({ ash: 100 });
    // At previousAsh=50: 4 bonuses (15,17,15,20) were ALREADY affordable;
    // newly affordable in (50, 100]: cold-bore(65), recoil-bulwark(75), ridgebreaker(80), shrapnel(85), glass-bounty(95) = 5
    const overlapMilestones = computeMetaMilestones(overlapState, 50);
    expect(overlapMilestones.affordableCount).toBe(9);
    expect(overlapMilestones.newlyAffordableCount).toBe(5);

    // previousAsh > ash or non-finite (NaN / ±Infinity) must never falsely inflate newlyAffordableCount; negative clamps to 0
    expect(computeMetaMilestones(overlapState, 500).newlyAffordableCount).toBe(0);
    expect(computeMetaMilestones(overlapState, Number.NaN).newlyAffordableCount).toBe(0);
    expect(computeMetaMilestones(overlapState, Number.POSITIVE_INFINITY).newlyAffordableCount).toBe(0);
    expect(computeMetaMilestones(overlapState, Number.NEGATIVE_INFINITY).newlyAffordableCount).toBe(0);
    expect(computeMetaMilestones(overlapState, 50.9).newlyAffordableCount).toBe(5);
    expect(computeMetaMilestones(overlapState, -20).newlyAffordableCount).toBe(9);

    // 3. Single affordable turret (affordableCount === 1) -> no "等 N 项" suffix
    const singleTurretState = migrateAndSanitizeMetaSave({
      ash: 260,
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob'],
      unlockedCardIds: META_CARD_UNLOCKS.map((c) => c.id),
      bonusLevels: {
        hull_reinforce: 5,
        barrel_calibration: 5,
        cooling_manifold: 5,
        ash_salvage: 4,
      },
    });
    const singleTurretMilestones = computeMetaMilestones(singleTurretState, 200);
    expect(singleTurretMilestones.affordableCount).toBe(1);
    expect(singleTurretMilestones.newlyAffordableCount).toBe(1);
    expect(singleTurretMilestones.affordableTurretNames).toEqual(['折潮']);
    const singleTurretView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'victory',
      tideReached: 20,
      kills: 200,
      scrap: 500,
      score: 3000,
      runDurationMs: 100_000,
      settlement: calculateRunAshSettlement({ outcome: 'victory', finalTide: 20, kills: 200 }, 2, 10, 200),
      milestones: singleTurretMilestones,
      elapsedMs: 900,
    });
    expect(singleTurretView.unlockTeaserText).toBe('可解锁新炮「折潮」');
    expect(singleTurretView.ashBreakdownText).toBe('潮次 +100 · 击杀 +8 · 通关 +75 · 收集器 ×1.2');

    // 4. Stress mode & null milestones / null settlement
    expect(formatAshBreakdownText(null)).toBe('');
    const stressView = buildRunSettlementViewState({
      active: true,
      isStressMode: true,
      outcome: 'defeat',
      tideReached: 5,
      kills: 100,
      scrap: 0,
      score: 100,
      runDurationMs: 10_000,
      settlement: calculateRunAshSettlement({ outcome: 'defeat', finalTide: 5, kills: 100 }, 2, 0, 0),
      milestones: singleTurretMilestones,
      elapsedMs: 900,
    });
    expect(stressView.ashBreakdownText).toBe('');
    expect(stressView.newBestBadgeText).toBe('');
    expect(stressView.hasAffordableUnlock).toBe(false);
    expect(stressView.unlockTeaserText).toBe('');
    expect(stressView.unlockProgressRatio).toBe(0);

    const nullMilestoneView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 3,
      kills: 50,
      scrap: 20,
      score: 300,
      runDurationMs: 20_000,
      settlement: null,
      milestones: null,
      elapsedMs: 900,
    });
    expect(nullMilestoneView.ashBreakdownText).toBe('');
    expect(nullMilestoneView.newBestBadgeText).toBe('');
    expect(nullMilestoneView.hasAffordableUnlock).toBe(false);
    expect(nullMilestoneView.unlockTeaserText).toBe('');
    expect(nullMilestoneView.unlockProgressRatio).toBe(0);

    // 5. Defensive consistency for malformed manual milestones (affordableCount: 0 with non-empty turret names, or blank turret names)
    const inconsistentZeroView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 4,
      kills: 80,
      scrap: 50,
      score: 500,
      runDurationMs: 30_000,
      settlement: null,
      milestones: {
        ...singleTurretMilestones,
        affordableCount: 0,
        affordableTurretNames: ['折潮'],
        nextCheapestUnlock: {
          kind: 'bonus',
          id: 'hull_reinforce',
          name: '壁垒补强',
          subtitle: 'Lv.1',
          cost: 40,
          missingAsh: 10,
          progressRatio: 0.75,
        },
      },
      elapsedMs: 900,
    });
    expect(inconsistentZeroView.hasAffordableUnlock).toBe(false);
    expect(inconsistentZeroView.unlockTeaserText).toBe('距「壁垒补强」还差 10 灰烬');
    expect(inconsistentZeroView.unlockProgressRatio).toBe(0.75);

    const blankTurretNameView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 4,
      kills: 80,
      scrap: 50,
      score: 500,
      runDurationMs: 30_000,
      settlement: null,
      milestones: {
        ...singleTurretMilestones,
        affordableCount: 2,
        affordableTurretNames: ['   '],
      },
      elapsedMs: 900,
    });
    expect(blankTurretNameView.hasAffordableUnlock).toBe(true);
    expect(blankTurretNameView.unlockTeaserText).toBe('军械库有 2 项新武装可解锁！');
    expect(blankTurretNameView.unlockProgressRatio).toBe(1);

    // 6. When hasAffordableUnlock is false, affordableTurretNames scan is skipped entirely
    let turretNamesAccessed = 0;
    const lazyZeroMilestones: MetaUnlockMilestones = {
      ...singleTurretMilestones,
      affordableCount: 0,
      get affordableTurretNames(): readonly string[] {
        turretNamesAccessed += 1;
        return ['折潮'];
      },
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        subtitle: 'Lv.1',
        cost: 40,
        missingAsh: 10,
        progressRatio: 0.75,
      },
    };
    const skippedScanView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 4,
      kills: 80,
      scrap: 50,
      score: 500,
      runDurationMs: 30_000,
      settlement: null,
      milestones: lazyZeroMilestones,
      elapsedMs: 900,
    });
    expect(turretNamesAccessed).toBe(0);
    expect(skippedScanView.hasAffordableUnlock).toBe(false);
    expect(skippedScanView.unlockTeaserText).toBe('距「壁垒补强」还差 10 灰烬');
    expect(skippedScanView.unlockProgressRatio).toBe(0.75);

    // Also skipped in stress mode even when affordableCount > 0, and accessed at most once when affordable
    let stressTurretNamesAccessed = 0;
    const lazyAffordableMilestones: MetaUnlockMilestones = {
      ...singleTurretMilestones,
      affordableCount: 1,
      get affordableTurretNames(): readonly string[] {
        stressTurretNamesAccessed += 1;
        return ['折潮'];
      },
    };
    const stressSkippedView = buildRunSettlementViewState({
      active: true,
      isStressMode: true,
      outcome: 'defeat',
      tideReached: 4,
      kills: 80,
      scrap: 50,
      score: 500,
      runDurationMs: 30_000,
      settlement: null,
      milestones: lazyAffordableMilestones,
      elapsedMs: 900,
    });
    expect(stressTurretNamesAccessed).toBe(0);
    expect(stressSkippedView.hasAffordableUnlock).toBe(false);

    const normalAffordableView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 4,
      kills: 80,
      scrap: 50,
      score: 500,
      runDurationMs: 30_000,
      settlement: null,
      milestones: lazyAffordableMilestones,
      elapsedMs: 900,
    });
    expect(stressTurretNamesAccessed).toBe(1);
    expect(normalAffordableView.hasAffordableUnlock).toBe(true);
    expect(normalAffordableView.unlockTeaserText).toBe('可解锁新炮「折潮」');
  });

  it('formats concise Armory card tile subtext with zero truncation across all 4 canonical unlockable cards and fits <= 214px at 11px CJK width', () => {
    const measure11px = (str: string): number => {
      let w = 0;
      for (let i = 0; i < str.length; i += 1) {
        w += str.charCodeAt(i) > 0xff ? 11 : 6.2;
      }
      return w;
    };

    expect(ARMORY_CARD_TILE_MAX_WIDTH_PX).toBe(214);
    expect(Object.isFrozen(ARMORY_CARD_CONCISE_TAGS)).toBe(true);

    const unlockableMetaCards = META_CARD_UNLOCKS.filter((c) => !c.starter);
    expect(unlockableMetaCards).toHaveLength(4);

    const formatExpectedExclTag = (excludedTurrets?: readonly TurretId[]): string => {
      if (!excludedTurrets || excludedTurrets.length === 0) {
        return '';
      }
      const names: string[] = [];
      for (const tid of excludedTurrets) {
        const name = TURRET_BY_ID[tid]?.name;
        if (name && !names.includes(name)) {
          names.push(name);
        }
      }
      return names.length > 0 ? `不适${names.join('/')}` : '';
    };

    const glassExclTag = formatExpectedExclTag(
      CARD_BY_ID['tide-glass-bounty']?.draftPolicy.excludedTurrets,
    );
    expect(glassExclTag).toContain('不适断脊');

    const expectedLockedSubtext: Readonly<Record<string, string>> = {
      'chassis-cold-bore-chamber': '65灰 · 冷枪首弹增伤',
      'survival-recoil-bulwark': '75灰 · 停火缓慢修墙',
      'ballistics-shrapnel-deathburst': '85灰 · 不适余烬 · 击杀溅射爆炸',
      'tide-glass-bounty': `95灰 · ${glassExclTag} · 脆皮高回报`,
    };

    for (const entry of unlockableMetaCards) {
      const def = CARD_BY_ID[entry.id];
      expect(def, `canonical card ${entry.id} exists in CARD_BY_ID`).toBeDefined();
      expect(ARMORY_CARD_CONCISE_TAGS[entry.id], `${entry.id} has concise tag`).toBeDefined();

      // Locked state across all turrets
      for (const turret of TURRETS) {
        const lockedText = formatArmoryCardTileSubtext({
          id: entry.id,
          cost: entry.cost,
          unlocked: false,
          summary: def!.ruleHook.ruleChangeSummary,
          excludedTurrets: def!.draftPolicy.excludedTurrets,
          selectedTurretId: turret.id,
        });
        expect(lockedText).toBe(expectedLockedSubtext[entry.id]);
        expect(lockedText).not.toContain('...');
        expect(lockedText).not.toContain('…');
        expect(measure11px(lockedText)).toBeLessThanOrEqual(ARMORY_CARD_TILE_MAX_WIDTH_PX);
        expect(estimateCjk11PxWidth(lockedText)).toBeCloseTo(measure11px(lockedText), 6);

        // Unlocked state semantics across all turrets
        const unlockedText = formatArmoryCardTileSubtext({
          id: entry.id,
          cost: entry.cost,
          unlocked: true,
          summary: def!.ruleHook.ruleChangeSummary,
          excludedTurrets: def!.draftPolicy.excludedTurrets,
          selectedTurretId: turret.id,
        });
        const excluded = def!.draftPolicy.excludedTurrets ?? [];
        if (excluded.includes(turret.id)) {
          expect(unlockedText).toBe('已入池（当前炮型不抽取）');
        } else if (excluded.length > 0) {
          expect(unlockedText).toBe(`已入池 · ${formatExpectedExclTag(excluded)}`);
        } else {
          expect(unlockedText).toBe('已入池 · 局内可抽取');
        }
        expect(unlockedText).not.toContain('...');
        expect(unlockedText).not.toContain('…');
        expect(measure11px(unlockedText)).toBeLessThanOrEqual(ARMORY_CARD_TILE_MAX_WIDTH_PX);
      }
    }

    // 2 exclusions still fit concise tag; 3+ exclusions omit tag cleanly without overflow
    const twoExcl = formatArmoryCardTileSubtext({
      id: 'tide-glass-bounty',
      cost: 95,
      unlocked: false,
      summary: CARD_BY_ID['tide-glass-bounty']!.ruleHook.ruleChangeSummary,
      excludedTurrets: ['ridgebreaker', 'ridgebreaker', 'mawbore'],
    });
    expect(twoExcl).toBe('95灰 · 不适断脊/裂口 · 脆皮高回报');
    expect(measure11px(twoExcl)).toBeLessThanOrEqual(214);

    const threeExcl = formatArmoryCardTileSubtext({
      id: 'tide-glass-bounty',
      cost: 95,
      unlocked: false,
      summary: CARD_BY_ID['tide-glass-bounty']!.ruleHook.ruleChangeSummary,
      excludedTurrets: ['ridgebreaker', 'mawbore', 'cinderlob'],
    });
    expect(threeExcl).toBe('95灰 · 不适断脊/裂口/余烬');
    expect(threeExcl).not.toContain('...');
    expect(threeExcl).not.toContain('…');
    expect(measure11px(threeExcl)).toBeLessThanOrEqual(214);

    // Extreme 6-turret exclusion still clamps strictly within 214px with no dangling separator before …
    const allSixExcl = formatArmoryCardTileSubtext({
      id: 'tide-glass-bounty',
      cost: 95,
      unlocked: false,
      summary: CARD_BY_ID['tide-glass-bounty']!.ruleHook.ruleChangeSummary,
      excludedTurrets: TURRETS.map((t) => t.id),
    });
    expect(measure11px(allSixExcl)).toBeLessThanOrEqual(214);
    expect(allSixExcl).not.toMatch(/[\s·/]…$/);

    // Exclusion tag deduplication & prototype safety
    expect(formatArmoryCardExclusionTag(['ridgebreaker', 'ridgebreaker', 'mawbore'])).toBe(
      '不适断脊/裂口',
    );
    expect(
      formatArmoryCardExclusionTag(['constructor' as TurretId, 'toString' as TurretId]),
    ).toBe('');

    // Safe fallback for future unknown card IDs (long summary, short summary, empty summary, prototype key)
    const futureLong = formatArmoryCardTileSubtext({
      id: 'future-experimental-frost-rail',
      cost: 110,
      unlocked: false,
      summary:
        '每次命中目标后附加深度冻结与持续冰霜破甲效果（仅对大型目标有效）；但射速小幅降低。',
    });
    expect(futureLong.startsWith('110灰 · ')).toBe(true);
    expect(futureLong).toContain('…');
    expect(futureLong).not.toContain('...');
    expect(futureLong).not.toMatch(/[\s，、；：·/]…$/);
    expect(measure11px(futureLong)).toBeLessThanOrEqual(214);

    const futureShort = formatArmoryCardTileSubtext({
      id: 'future-compact-card',
      cost: 70,
      unlocked: false,
      summary: '命中附带减速（测试说明）；额外效果。',
    });
    expect(futureShort).toBe('70灰 · 命中附带减速');
    expect(futureShort).not.toContain('…');
    expect(measure11px(futureShort)).toBeLessThanOrEqual(214);

    const futureEmpty = formatArmoryCardTileSubtext({
      id: 'future-blank-card',
      cost: 80,
      unlocked: false,
      summary: '   （仅括号）  ',
    });
    expect(futureEmpty).toBe('80灰');

    const futureWithExcl = formatArmoryCardTileSubtext({
      id: 'future-excl-card',
      cost: 105,
      unlocked: false,
      summary: '近距命中附加电弧连锁伤害；但远距伤害衰减。',
      excludedTurrets: ['ashrain'],
    });
    expect(futureWithExcl.startsWith('105灰 · 不适骤雨 · ')).toBe(true);
    expect(measure11px(futureWithExcl)).toBeLessThanOrEqual(214);

    // Prototype-chain card ID & NaN cost/maxWidthPx stay completely safe
    const protoCard = formatArmoryCardTileSubtext({
      id: 'toString',
      cost: Number.NaN,
      unlocked: false,
      summary: '未来卡测试摘要',
      maxWidthPx: Number.NaN,
    });
    expect(protoCard).toBe('0灰 · 未来卡测试摘要');
    expect(protoCard).not.toContain('function');

    // Exact integer-tenths width math (zero IEEE-754 drift, strict order-independence)
    expect(estimateCjk11PxWidth('一二abcde')).toBe(53);
    expect(estimateCjk11PxWidth('abcde一二')).toBe(53);
    expect(estimateCjk11PxWidth('10灰 · abcde一二')).toBe(
      estimateCjk11PxWidth('10灰 · ') + estimateCjk11PxWidth('abcde一二'),
    );
    const exactBoundarySubtext = formatArmoryCardTileSubtext({
      id: 'future-card',
      cost: 10,
      unlocked: false,
      summary: 'abcde一二',
      maxWidthPx: 95,
    });
    expect(exactBoundarySubtext).toBe('10灰 · abcde一二');
    expect(estimateCjk11PxWidth(exactBoundarySubtext)).toBeLessThanOrEqual(95);
    // Extreme huge maxWidthPx & non-string runtime inputs never hang or throw
    expect(
      formatArmoryCardTileSubtext({
        id: 'future-card',
        cost: 10,
        unlocked: false,
        summary: '命中附带减速',
        maxWidthPx: Number.MAX_VALUE,
      }),
    ).toBe('10灰 · 命中附带减速');
    expect(estimateCjk11PxWidth(undefined as unknown as string)).toBe(0);

    // Malformed / punctuated fallback summaries strip leading+trailing punctuation & never emit bare punctuation
    expect(
      formatArmoryCardTileSubtext({
        id: 'future-punct-only',
        cost: 80,
        unlocked: false,
        summary: '   （仅括号）。 ',
      }),
    ).toBe('80灰');
    expect(
      formatArmoryCardTileSubtext({
        id: 'future-trailing-comma',
        cost: 70,
        unlocked: false,
        summary: '命中减速，（测试）；额外效果',
      }),
    ).toBe('70灰 · 命中减速');
    expect(
      formatArmoryCardTileSubtext({
        id: 'future-non-string-summary',
        cost: 80,
        unlocked: false,
        summary: null as unknown as string,
      }),
    ).toBe('80灰');

    // Prototype / unknown selectedTurretId never falsely triggers current-turret exclusion
    expect(
      formatArmoryCardTileSubtext({
        id: 'tide-glass-bounty',
        cost: 95,
        unlocked: true,
        summary: CARD_BY_ID['tide-glass-bounty']!.ruleHook.ruleChangeSummary,
        excludedTurrets: ['ridgebreaker', 'toString' as TurretId],
        selectedTurretId: 'toString' as TurretId,
      }),
    ).toBe('已入池 · 不适断脊');
  });

  it('switches Settlement secondaryHintText cleanly for touch mode while keeping desktop default byte-identical and pure', () => {
    const baseInput: RunSettlementViewInput = {
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 8,
      kills: 120,
      scrap: 300,
      score: 1800,
      runDurationMs: 65_000,
      settlement: null,
      milestones: null,
      elapsedMs: 900,
    };

    // Desktop default (omitted isTouchMode and explicit false) stay byte-identical
    const desktopOmitted = buildRunSettlementViewState(baseInput);
    const desktopFalse = buildRunSettlementViewState({ ...baseInput, isTouchMode: false });
    expect(desktopOmitted.secondaryHintText).toBe(
      '点击 / Enter / Space 进军械库 · [H] 军械库 · [R] 重开',
    );
    expect(desktopFalse).toEqual(desktopOmitted);

    const desktopStress = buildRunSettlementViewState({ ...baseInput, isStressMode: true });
    const desktopStressFalse = buildRunSettlementViewState({
      ...baseInput,
      isStressMode: true,
      isTouchMode: false,
    });
    expect(desktopStress.secondaryHintText).toBe('点击画布或按 R 立即重开');
    expect(desktopStressFalse).toEqual(desktopStress);

    // Touch mode: normal run (defeat & victory) and stress mode contain zero PC keyboard shortcuts
    for (const outcome of ['defeat', 'victory'] as const) {
      const touchNormal = buildRunSettlementViewState({
        ...baseInput,
        outcome,
        isTouchMode: true,
      });
      expect(touchNormal.secondaryHintText).toBe('轻点上方「前往军械库」或「再来一局」');
      expect(touchNormal.secondaryHintText).not.toMatch(/Enter|Space|\[H\]|\[R\]|\bR\b/);
      expect(touchNormal.primaryCtaLabel).toBe('前往军械库');

      const touchStress = buildRunSettlementViewState({
        ...baseInput,
        outcome,
        isStressMode: true,
        isTouchMode: true,
      });
      expect(touchStress.secondaryHintText).toBe('轻点屏幕任意处重新开局');
      expect(touchStress.secondaryHintText).not.toMatch(/Enter|Space|\[H\]|\[R\]|\bR\b/);
      expect(touchStress.primaryCtaLabel).toBe('立即重开');
    }

    // Pure isolation check on src/game/settlementFlow.ts
    const settlementSource = readFileSync(
      resolve(process.cwd(), 'src/game/settlementFlow.ts'),
      'utf8',
    );
    expect(settlementSource).not.toMatch(/\bphaser\b/i);
    expect(settlementSource).not.toMatch(/\bwindow\b/);
    expect(settlementSource).not.toMatch(/\bdocument\b/);
    expect(settlementSource).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(settlementSource).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable/);
    expect(settlementSource).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i);
  });
});

describe('AshtideScene minimal Armory bridge & MetaProgressionStore integration', () => {
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origDocument = (globalThis as Record<string, unknown>).document;

  beforeEach(() => {
    const memStorage = createMemoryStorage();
    (globalThis as Record<string, unknown>).window = {
      location: { search: '' },
      localStorage: memStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    if (origWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = origWindow;
    }
    if (origDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = origDocument;
    }
  });

  it('boots directly into combat with meta buildSimOptions, settles Ash once on run_end, pauses sim in Armory, and launches with newly selected turret', () => {
    const scene = new AshtideScene();
    scene.create();

    const s = scene as unknown as InstanceType<typeof MockSceneBase> & {
      sim: ReturnType<typeof createSimState>;
      overlayStats: { text: string; visible: boolean };
      overlayHint: { text: string; visible: boolean };
      armoryLaunchLabel: { text: string; visible: boolean };
      consumeSimEvents(events: readonly unknown[]): boolean;
      renderOverlays(): void;
      cameraShake: { addImpulse(mag: number, angle: number, durMs: number): void };
    };

    const store = scene.getMetaStore();
    expect(s.sim.turret.spec.id).toBe('ashrain');
    expect(s.sim.maxHp).toBe(TURRET_BY_ID.ashrain.hull.maxHp);

    // Emit run_end twice -> must settle Ash strictly ONCE
    const runEndEvent = {
      type: 'run_end' as const,
      tick: 600,
      outcome: 'victory' as const,
      finalTide: 20,
      kills: 200,
      score: 4000,
    };
    s.sim.phase = 'victory';
    s.consumeSimEvents([runEndEvent]);
    s.consumeSimEvents([runEndEvent]);
    expect(store.getState().ash).toBe(183);
    expect(store.getState().stats.runsCompleted).toBe(1);

    // Advance settlement roll past 900ms so rolling counters reach exact final values
    for (let f = 0; f < 20; f += 1) {
      scene.update(100 + f * 50, 50);
    }
    expect(s.overlayStats.text).toContain('抵达潮次：第 20 潮');
    expect(s.overlayStats.text).toContain('击杀灰者：200');
    expect(s.overlayStats.text).toContain('灰烬收益：+183（累计 183）');
    expect(s.overlayHint.text).toContain('[H] 军械库');
    expect(s.armoryLaunchLabel.text).toBe('出击');

    // Add shake, then open Armory via [H] key -> must pause sim & zero camera shake
    s.sim.phase = 'combat';
    s.cameraShake.addImpulse(8, 0, 300);
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    const tickBeforeArmory = s.sim.tick;
    scene.update(100, 16.67);
    scene.update(117, 16.67);
    expect(s.sim.tick).toBe(tickBeforeArmory);
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);

    const telemetry = (
      (globalThis as Record<string, unknown>).window as {
        __ashtideTelemetry?: () => {
          meta: {
            ash: number;
            armoryOpen: boolean;
            selectedTurretId: string;
            lastRunAshEarned: number;
          };
        };
      }
    ).__ashtideTelemetry?.();
    expect(telemetry?.meta.armoryOpen).toBe(true);
    expect(telemetry?.meta.ash).toBe(183);
    expect(telemetry?.meta.lastRunAshEarned).toBe(183);

    // Press key [2] (50) in Armory to purchase & select ridgebreaker (cost 80)
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false });
    expect(store.getState().selectedTurretId).toBe('ridgebreaker');
    expect(store.getState().ash).toBe(103);

    // Press [Enter] (13) to close Armory & launch fresh run with ridgebreaker
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(s.sim.turret.spec.id).toBe('ridgebreaker');
    expect(s.sim.turret.spec.pierce).toBe(TURRET_BY_ID.ridgebreaker.stats.pierce - 1);
    expect(s.sim.maxHp).toBe(TURRET_BY_ID.ridgebreaker.hull.maxHp);

    s.events.emit('shutdown');
  });

  it('bypasses meta bonuses and Ash settlement in ?stress=50 mode', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
    };
    win.location.search = '?stress=50';

    const scene = new AshtideScene();
    const store = scene.getMetaStore();
    store.resetForTesting({
      ash: 100,
      bonusLevels: {
        hull_reinforce: 5,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 0,
      },
    });
    scene.create();

    const s = scene as unknown as InstanceType<typeof MockSceneBase> & {
      sim: ReturnType<typeof createSimState>;
      consumeSimEvents(events: readonly unknown[]): boolean;
    };
    // Stress mode uses stress sim directly and never settles meta Ash on run_end
    s.consumeSimEvents([
      { type: 'run_end', tick: 100, outcome: 'defeat', finalTide: 5, kills: 80, score: 800 },
    ]);
    expect(store.getState().ash).toBe(100);
    expect(store.getState().stats.runsCompleted).toBe(0);

    s.events.emit('shutdown');
  });
});

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function hexRelLum(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >> 16) & 0xff) * a + ((bgHex >> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >> 8) & 0xff) * a + ((bgHex >> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return (r << 16) | (g << 8) | b;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('CodeReviewer 97f26e6 regressions (P1-1..P1-5, P2-1..P2-3)', () => {
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origDocument = (globalThis as Record<string, unknown>).document;

  beforeEach(() => {
    const memStorage = createMemoryStorage();
    (globalThis as Record<string, unknown>).window = {
      location: { search: '' },
      localStorage: memStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    if (origWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = origWindow;
    }
    if (origDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = origDocument;
    }
  });

  it('P1-1: isolates throwing subscribers in notify() so remaining listeners and mutations complete cleanly', () => {
    const storage = createMemoryStorage();
    const store = new MetaProgressionStore(storage);
    const seenAsh: number[] = [];

    const unsubA = store.subscribe(() => {
      throw new Error('UI subscriber failure');
    });
    const unsubB = store.subscribe((st) => {
      seenAsh.push(st.ash);
      // Unsubscribing inside a callback must also never disturb snapshot iteration
      unsubA();
    });
    store.subscribe((st) => {
      seenAsh.push(st.ash * 10);
    });

    expect(() => store.settleRun({ outcome: 'victory', finalTide: 20, kills: 100 })).not.toThrow();
    expect(seenAsh).toEqual([179, 1790]);

    unsubB();
    expect(() => store.purchaseTurret('ridgebreaker')).not.toThrow();
    expect(store.getState().selectedTurretId).toBe('ridgebreaker');
  });

  it('P1-2: clamps extreme finite values (1e308) to shared MAX_SAFE_META_INT / MAX_BEST_TIDE without Infinity overflow or wiping persisted Ash', () => {
    const storage = createMemoryStorage();
    const store = new MetaProgressionStore(storage);
    store.resetForTesting({
      ash: MAX_SAFE_META_INT - 50,
      totalAshEarned: MAX_SAFE_META_INT - 50,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 4,
      },
      stats: {
        runsCompleted: MAX_SAFE_META_INT,
        victories: MAX_SAFE_META_INT,
        bestTide: 10,
        totalKills: MAX_SAFE_META_INT - 10,
      },
    });

    const huge = calculateRunAshSettlement(
      { outcome: 'victory', finalTide: 1e308, kills: 1e308 },
      4,
      1e308,
      1e308,
    );
    expect(Number.isFinite(huge.tideAsh)).toBe(true);
    expect(Number.isFinite(huge.killAsh)).toBe(true);
    expect(Number.isFinite(huge.totalAshEarned)).toBe(true);
    expect(Number.isFinite(huge.newAshBalance)).toBe(true);
    expect(huge.finalTide).toBe(MAX_BEST_TIDE);
    expect(huge.newBestTide).toBe(MAX_BEST_TIDE);
    expect(huge.newAshBalance).toBe(MAX_SAFE_META_INT);

    const settled = store.settleRun({ outcome: 'victory', finalTide: 1e308, kills: 1e308 });
    expect(settled.newAshBalance).toBe(MAX_SAFE_META_INT);

    // Reload from persisted storage -> must match in-memory state 100% identically without wiping Ash to 0
    const reloaded = loadMetaSave(storage);
    expect(reloaded.status).toBe('ok');
    expect(reloaded.data).toEqual(store.getState());
    expect(reloaded.data.ash).toBe(MAX_SAFE_META_INT);
    expect(reloaded.data.stats.bestTide).toBe(MAX_BEST_TIDE);
  });

  it('P1-3, P1-4, P1-5: guarantees combat Armory pill WCAG contrast & hides competing end-screen pill on Settlement, locked Armory slot border contrast >= 3.0:1, and non-overlapping 5-line end card', () => {
    const scene = new AshtideScene();
    scene.create();

    const s = scene as unknown as InstanceType<typeof MockSceneBase> & {
      sim: ReturnType<typeof createSimState>;
      hudGfx: { fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> };
      overlayGfx: { fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> };
      armoryPillLabel: { depth: number; visible: boolean; style: { color: string } };
      overlayTitle: { y: number; fontSizePx: number; visible: boolean };
      overlayStats: { y: number; fontSizePx: number; lineSpacing: number; text: string; visible: boolean };
      overlayHint: { y: number; fontSizePx: number; visible: boolean };
      consumeSimEvents(events: readonly unknown[]): boolean;
      renderHud(): void;
      renderOverlays(): void;
    };

    // P1-3: Combat renders ARMORY_PILL on hudGfx at depth 45 with WCAG >= 3.0:1 border & >= 4.5:1 label contrast
    s.sim.phase = 'combat';
    s.renderHud();
    expect(s.armoryPillLabel.depth).toBe(45);
    expect(s.armoryPillLabel.visible).toBe(true);
    expect(s.armoryPillLabel.style.color).toBe('#fde68a');
    const combatPillBg = s.hudGfx.fillRects.find(
      (r) => r.x === 14 && r.y === 852 && r.w === 94 && r.h === 28 && r.color === 0x161a22,
    );
    const combatPillBorder = s.hudGfx.fillRects.find(
      (r) => r.x === 14 && r.y === 852 && r.w === 94 && r.h < 2 && r.color === 0xe89b3c,
    );
    expect(combatPillBg).toBeDefined();
    expect(combatPillBorder).toBeDefined();
    expect(contrastRatioHex(combatPillBorder!.color, combatPillBorder!.alpha, 0x161a22)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(0xfde68a, 1, 0x161a22)).toBeGreaterThanOrEqual(4.5);

    // @tide-qa [22:52] P2: Settlement hides the competing bottom-left [H] Armory pill (centered primary CTA owns focus)
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      { type: 'run_end', tick: 600, outcome: 'victory', finalTide: 20, kills: 150, score: 3000 },
    ]);
    s.renderHud();
    s.renderOverlays();

    expect(s.armoryPillLabel.visible).toBe(false);
    const veilIdx = s.overlayGfx.fillRects.findIndex(
      (r) => r.x === 0 && r.y === 0 && r.color === 0x07090d,
    );
    const pillBgIdx = s.overlayGfx.fillRects.findIndex(
      (r) => r.x === 14 && r.y === 852 && r.w === 94 && r.h === 28,
    );
    const pillGoldBorder = s.overlayGfx.fillRects.find(
      (r) => r.x === 14 && r.y === 852 && r.w === 94 && r.h < 2 && r.color === 0xf59e0b,
    );
    expect(veilIdx).toBeGreaterThanOrEqual(0);
    expect(pillBgIdx).toBe(-1);
    expect(pillGoldBorder).toBeUndefined();
    expect(
      s.overlayGfx.fillRects.some((r) => r.x === 14 && r.y === 852 && r.w === 94),
    ).toBe(false);

    // P1-5: 5-line overlayStats clears overlayTitle above and overlayHint below with crisp margin
    const statLines = s.overlayStats.text.split('\n').length;
    expect(statLines).toBe(5);
    const titleBottom = s.overlayTitle.y + s.overlayTitle.fontSizePx * 0.6;
    const statsHalfH =
      (statLines * (s.overlayStats.fontSizePx * 1.25) +
        Math.max(0, statLines - 1) * s.overlayStats.lineSpacing) *
      0.5;
    const statsTop = s.overlayStats.y - statsHalfH;
    const statsBottom = s.overlayStats.y + statsHalfH;
    const hintTop = s.overlayHint.y - s.overlayHint.fontSizePx * 0.6;
    expect(statsTop - titleBottom).toBeGreaterThanOrEqual(16);
    expect(hintTop - statsBottom).toBeGreaterThanOrEqual(16);

    // P1-4: Locked/unaffordable Armory slots meet WCAG 1.4.11 >= 3.0:1 border contrast (no 0x3b4454)
    scene.getMetaStore().resetForTesting({ ash: 0 });
    s.sim.phase = 'combat';
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    s.renderOverlays();
    expect(s.overlayGfx.fillRects.some((r) => r.color === 0x3b4454)).toBe(false);
    const lockedBorders = s.overlayGfx.fillRects.filter(
      (r) => r.color === 0x64748b && (r.w === 234 || r.h === 1),
    );
    expect(lockedBorders.length).toBeGreaterThan(0);
    for (const border of lockedBorders) {
      expect(contrastRatioHex(border.color, border.alpha, 0x141922)).toBeGreaterThanOrEqual(3.0);
    }

    s.events.emit('shutdown');
  });

  it('P2-1 & P2-2: ignores pointermove while Armory is open, preserves suppressLeftFireUntilRelease on launch click, and does not wipe run when clicking already-selected turret', () => {
    const scene = new AshtideScene();
    scene.create();

    const s = scene as unknown as InstanceType<typeof MockSceneBase> & {
      sim: ReturnType<typeof createSimState>;
      aimX: number;
      aimY: number;
      pointerDownLeft: boolean;
      pointerDownRight: boolean;
      suppressLeftFireUntilRelease: boolean;
      armoryLoadoutChanged: boolean;
    };

    // Advance active run a few ticks so sim.tick > 0
    scene.update(100, 16.67);
    scene.update(117, 16.67);
    const activeSimRef = s.sim;
    const savedAimX = 310;
    const savedAimY = 240;
    s.aimX = savedAimX;
    s.aimY = savedAimY;
    s.pointerDownRight = true;

    // Open Armory via [H]
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    scene.update(134, 16.67);
    expect(s.pointerDownRight).toBe(false);

    // P2-1: pointermove while Armory open must NOT overwrite aimX/aimY or re-arm pointer buttons
    s.input.emit('pointermove', {
      x: 50,
      y: 880,
      leftButtonDown: () => true,
      rightButtonDown: () => true,
    });
    expect(s.aimX).toBe(savedAimX);
    expect(s.aimY).toBe(savedAimY);
    expect(s.pointerDownLeft).toBe(false);
    expect(s.pointerDownRight).toBe(false);

    // P2-2: Clicking / pressing [1] on already-selected 'ashrain' must NOT set armoryLoadoutChanged or reset active run on [H]
    s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
    expect(s.armoryLoadoutChanged).toBe(false);
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.sim).toBe(activeSimRef);

    // P2-1: Clicking Launch button (x=270, y=812) restarts run AND preserves suppressLeftFireUntilRelease=true until mouseup
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    s.input.emit('pointerdown', {
      x: 270,
      y: 812,
      button: 0,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(s.sim).not.toBe(activeSimRef);
    expect(s.suppressLeftFireUntilRelease).toBe(true);
    expect(s.pointerDownLeft).toBe(false);
    // Moving mouse while button still held must NOT start firing prematurely
    s.input.emit('pointermove', {
      x: 270,
      y: 810,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(s.pointerDownLeft).toBe(false);

    s.events.emit('shutdown');
  });

  it('P2-3: falls back to valid .bak on {"schemaVersion":99,"ash":"corrupt"}, reports repaired_corrupt without .bak, and never downgrades a valid future .bak to v1', () => {
    // 1. Corrupt future primary + valid v1 .bak -> must recover from .bak (not wipe to ash:0)
    const storageWithBak = createMemoryStorage();
    saveMetaSave(
      storageWithBak,
      migrateAndSanitizeMetaSave({
        ash: 275,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
      }),
    );
    storageWithBak.setItem(META_SAVE_KEY, JSON.stringify({ schemaVersion: 99, ash: 'corrupt' }));

    const recovered = loadMetaSave(storageWithBak);
    expect(recovered.status).toBe('recovered_from_backup');
    expect(recovered.data.ash).toBe(275);
    expect(recovered.data.selectedTurretId).toBe('ridgebreaker');

    // 2. Corrupt future primary with NO .bak -> must report 'repaired_corrupt' (not 'ok'/'migrated')
    const storageNoBak = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({ schemaVersion: 99, ash: 'corrupt' }),
    });
    const repaired = loadMetaSave(storageNoBak);
    expect(repaired.status).toBe('repaired_corrupt');
    expect(repaired.data).toEqual(createDefaultMetaSaveData());

    // 3. Corrupt primary + valid future v99 .bak -> recovers data AND preserves v99 .bak verbatim (no downgrade to v1)
    const futurePayload = {
      schemaVersion: 99,
      ash: 640,
      totalAshEarned: 1200,
      selectedTurretId: 'mawbore',
      unlockedTurretIds: ['ashrain', 'mawbore'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'v99-prism-card'],
      bonusLevels: { hull_reinforce: 2, barrel_calibration: 1, cooling_manifold: 1, ash_salvage: 2 },
      stats: { runsCompleted: 5, victories: 2, bestTide: 20, totalKills: 900 },
      futureRelicSlot: 'ember-core',
    };
    const futureEnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    });
    const storageFutureBak = createMemoryStorage({
      [META_SAVE_KEY]: '{truncated-primary',
      [META_SAVE_BACKUP_KEY]: futureEnvStr,
    });

    const fromFutureBak = loadMetaSave(storageFutureBak);
    expect(fromFutureBak.status).toBe('recovered_from_backup');
    expect(fromFutureBak.sourceVersion).toBe(99);
    expect(fromFutureBak.data.ash).toBe(640);
    expect(fromFutureBak.data.selectedTurretId).toBe('mawbore');
    // Both .bak and restored primary must preserve the original v99 envelope with futureRelicSlot intact
    expect(storageFutureBak.getItem(META_SAVE_BACKUP_KEY)).toBe(futureEnvStr);
    expect(storageFutureBak.getItem(META_SAVE_KEY)).toBe(futureEnvStr);
  });
});

describe('Commit 9 audit hardening regressions (P0-1, P1-2, P1-3, P2-1, P2-3)', () => {
  it('P0-1: SecurityError on getItem refuses to overwrite veteran v2 or future v99 saves across loadMetaSave, saveMetaSave, and MetaProgressionStore', () => {
    // 1. Veteran v2 save protected when getItem throws SecurityError while setItem is writable
    const veteranBacking = createMemoryStorage();
    const veteranData = migrateAndSanitizeMetaSave({
      ash: 850,
      totalAshEarned: 1900,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
      stats: { runsCompleted: 12, victories: 4, bestTide: 20, totalKills: 3100 },
    });
    saveMetaSave(veteranBacking, veteranData);
    const originalPrimary = veteranBacking.getItem(META_SAVE_KEY)!;
    const originalBackup = veteranBacking.getItem(META_SAVE_BACKUP_KEY)!;

    let setItemCalls = 0;
    const secStorage: StorageLike = {
      getItem: () => {
        throw new DOMException('Access is denied for this document.', 'SecurityError');
      },
      setItem: (k, v) => {
        setItemCalls += 1;
        veteranBacking.setItem(k, v);
      },
      removeItem: (k) => veteranBacking.removeItem(k),
    };

    const loaded = loadMetaSave(secStorage);
    expect(loaded.status).toBe('fresh');
    expect(loaded.data).toEqual(createDefaultMetaSaveData());
    expect(loaded.readError).toContain('SecurityError');
    expect(setItemCalls).toBe(0);
    expect(veteranBacking.getItem(META_SAVE_KEY)).toBe(originalPrimary);
    expect(veteranBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(originalBackup);

    const directSave = saveMetaSave(secStorage, createDefaultMetaSaveData());
    expect(directSave.ok).toBe(false);
    expect(directSave.error).toContain('SecurityError');
    expect(directSave.primarySaved).toBe(false);
    expect(directSave.backupSaved).toBe(false);
    expect(setItemCalls).toBe(0);
    expect(veteranBacking.getItem(META_SAVE_KEY)).toBe(originalPrimary);
    expect(veteranBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(originalBackup);

    const store = new MetaProgressionStore(secStorage);
    expect(store.getLoadStatus()).toBe('fresh');
    expect(store.getLastSaveResult()).toMatchObject({
      ok: false,
      primarySaved: false,
      backupSaved: false,
    });
    expect(store.getLastSaveResult().error).toContain('SecurityError');

    // Settling a 1-kill defeat (ash: 4) or marking onboarding MUST NEVER clobber the unreadable veteran save
    const settled = store.settleRun({ outcome: 'defeat', finalTide: 1, kills: 1 });
    expect(settled.totalAshEarned).toBe(4);
    expect(store.getState().ash).toBe(4);
    store.markOnboardingProgress({ aimed: true });
    expect(setItemCalls).toBe(0);
    expect(store.getLoadStatus()).toBe('fresh');
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().error).toContain('SecurityError');
    expect(veteranBacking.getItem(META_SAVE_KEY)).toBe(originalPrimary);
    expect(veteranBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(originalBackup);

    // 2. Future v99 save in primary + .bak is also never overwritten when getItem throws SecurityError
    const futurePayload = {
      schemaVersion: 99,
      ash: 999,
      totalAshEarned: 2500,
      selectedTurretId: 'cinderlob',
      unlockedTurretIds: ['ashrain', 'cinderlob'],
      futureRelics: ['sun-core'],
    };
    const futureEnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    });
    const futureBacking = createMemoryStorage({
      [META_SAVE_KEY]: futureEnvStr,
      [META_SAVE_BACKUP_KEY]: futureEnvStr,
    });
    let futureWrites = 0;
    const futureSecStorage: StorageLike = {
      getItem: () => {
        throw new DOMException('Storage read blocked', 'SecurityError');
      },
      setItem: (k, v) => {
        futureWrites += 1;
        futureBacking.setItem(k, v);
      },
      removeItem: (k) => futureBacking.removeItem(k),
    };
    const futureSaveRes = saveMetaSave(futureSecStorage, createDefaultMetaSaveData());
    expect(futureSaveRes.ok).toBe(false);
    expect(futureSaveRes.error).toContain('SecurityError');
    expect(futureSaveRes.primarySaved).toBe(false);
    expect(futureSaveRes.backupSaved).toBe(false);
    expect(futureWrites).toBe(0);
    expect(futureBacking.getItem(META_SAVE_KEY)).toBe(futureEnvStr);
    expect(futureBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(futureEnvStr);

    // 3. Partial SecurityError: primary throws while valid .bak succeeds -> recovers from .bak without clobbering primary
    const partialBakBacking = createMemoryStorage();
    saveMetaSave(partialBakBacking, migrateAndSanitizeMetaSave({ ash: 400 }));
    let primaryWrites = 0;
    const primaryThrowsStorage: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_KEY) {
          throw new DOMException('Primary read denied', 'SecurityError');
        }
        return partialBakBacking.getItem(k);
      },
      setItem: (k, v) => {
        primaryWrites += 1;
        partialBakBacking.setItem(k, v);
      },
      removeItem: (k) => partialBakBacking.removeItem(k),
    };
    const partialRecovered = loadMetaSave(primaryThrowsStorage);
    expect(partialRecovered.status).toBe('recovered_from_backup');
    expect(partialRecovered.data.ash).toBe(400);
    expect(partialRecovered.persistResult?.ok).toBe(false);
    expect(partialRecovered.persistResult?.error).toContain('SecurityError');
    expect(primaryWrites).toBe(0);

    // 4. Partial SecurityError: primary throws and .bak is missing/invalid -> surfaces readError and blocks writes
    const primaryThrowsEmptyBak: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_KEY) {
          throw new DOMException('Primary read denied', 'SecurityError');
        }
        return null;
      },
      setItem: () => {
        primaryWrites += 1;
      },
      removeItem: () => {},
    };
    const partialFresh = loadMetaSave(primaryThrowsEmptyBak);
    expect(partialFresh.status).toBe('fresh');
    expect(partialFresh.readError).toContain('SecurityError');
    const partialStore = new MetaProgressionStore(primaryThrowsEmptyBak);
    partialStore.settleRun({ outcome: 'defeat', finalTide: 3, kills: 20 });
    expect(primaryWrites).toBe(0);
    expect(partialStore.getLastSaveResult().ok).toBe(false);
    expect(partialStore.getLastSaveResult().error).toContain('SecurityError');

    // 5. Partial SecurityError: valid v2 primary succeeds while .bak throws -> loads primary without clobbering unreadable .bak
    let bakWrites = 0;
    const bakThrowsStorage: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Backup read denied', 'SecurityError');
        }
        return originalPrimary;
      },
      setItem: () => {
        bakWrites += 1;
      },
      removeItem: () => {},
    };
    const loadedBakThrows = loadMetaSave(bakThrowsStorage);
    expect(loadedBakThrows.status).toBe('ok');
    expect(loadedBakThrows.data.ash).toBe(850);
    expect(loadedBakThrows.readError).toContain('SecurityError');
    expect(bakWrites).toBe(0);
    const bakThrowsStore = new MetaProgressionStore(bakThrowsStorage);
    bakThrowsStore.settleRun({ outcome: 'defeat', finalTide: 2, kills: 10 });
    expect(bakWrites).toBe(0);
    expect(bakThrowsStore.getLastSaveResult().ok).toBe(false);
    expect(bakThrowsStore.getLastSaveResult().error).toContain('SecurityError');
  });

  it('P1-2: surfaces load-time persistence errors via persistResult and MetaProgressionStore.getLastSaveResult() across migration, recovery, repair, and null storage', () => {
    const quotaErr = new DOMException('Quota exceeded', 'QuotaExceededError');
    const makeReadOnlyWrapper = (backing: StorageLike): StorageLike => ({
      getItem: (k) => backing.getItem(k),
      setItem: () => {
        throw quotaErr;
      },
      removeItem: (k) => backing.removeItem(k),
    });

    // 1. v1 checksummed envelope migration write failure
    const v1Payload = {
      schemaVersion: 1,
      ash: 180,
      totalAshEarned: 400,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 2, victories: 0, bestTide: 8, totalKills: 200 },
    };
    const v1Storage = makeReadOnlyWrapper(
      createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          v: 1,
          checksum: computeMetaChecksum(v1Payload),
          payload: v1Payload,
        }),
      }),
    );
    const v1Loaded = loadMetaSave(v1Storage);
    expect(v1Loaded.status).toBe('migrated');
    expect(v1Loaded.persistResult).toMatchObject({
      ok: false,
      primarySaved: false,
      backupSaved: false,
    });
    expect(v1Loaded.persistResult?.error).toContain('QuotaExceededError');
    const v1Store = new MetaProgressionStore(v1Storage);
    expect(v1Store.getLoadStatus()).toBe('migrated');
    expect(v1Store.getLastSaveResult().ok).toBe(false);
    expect(v1Store.getLastSaveResult().error).toContain('QuotaExceededError');

    // 2. Legacy v0 un-enveloped migration write failure
    const v0Storage = makeReadOnlyWrapper(
      createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({ currency: 110, runsCompleted: 3 }),
      }),
    );
    const v0Loaded = loadMetaSave(v0Storage);
    expect(v0Loaded.status).toBe('migrated');
    expect(v0Loaded.persistResult?.ok).toBe(false);
    expect(v0Loaded.persistResult?.error).toContain('QuotaExceededError');
    expect(new MetaProgressionStore(v0Storage).getLastSaveResult().ok).toBe(false);

    // 3. Backup recovery (enveloped v2 & un-enveloped v0) write failure
    const validBakBacking = createMemoryStorage();
    saveMetaSave(validBakBacking, migrateAndSanitizeMetaSave({ ash: 330 }));
    validBakBacking.setItem(META_SAVE_KEY, '{corrupt');
    const bakStorage = makeReadOnlyWrapper(validBakBacking);
    const bakLoaded = loadMetaSave(bakStorage);
    expect(bakLoaded.status).toBe('recovered_from_backup');
    expect(bakLoaded.persistResult?.ok).toBe(false);
    expect(bakLoaded.persistResult?.error).toContain('QuotaExceededError');
    expect(new MetaProgressionStore(bakStorage).getLastSaveResult().ok).toBe(false);

    const rawBakStorage = makeReadOnlyWrapper(
      createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt',
        [META_SAVE_BACKUP_KEY]: JSON.stringify({ currency: 95, bestTide: 7 }),
      }),
    );
    const rawBakLoaded = loadMetaSave(rawBakStorage);
    expect(rawBakLoaded.status).toBe('recovered_from_backup');
    expect(rawBakLoaded.persistResult?.ok).toBe(false);
    expect(new MetaProgressionStore(rawBakStorage).getLastSaveResult().ok).toBe(false);

    // 4. Double-corrupt repair write failure
    const corruptStorage = makeReadOnlyWrapper(
      createMemoryStorage({
        [META_SAVE_KEY]: '{broken-primary',
        [META_SAVE_BACKUP_KEY]: '{broken-bak',
      }),
    );
    const corruptLoaded = loadMetaSave(corruptStorage);
    expect(corruptLoaded.status).toBe('repaired_corrupt');
    expect(corruptLoaded.persistResult?.ok).toBe(false);
    expect(corruptLoaded.persistResult?.error).toContain('QuotaExceededError');
    expect(new MetaProgressionStore(corruptStorage).getLastSaveResult().ok).toBe(false);

    // 5. Null storage immediately reports no_storage on construction
    const nullStore = new MetaProgressionStore(null);
    expect(nullStore.getLastSaveResult()).toEqual({
      ok: false,
      error: 'no_storage',
      primarySaved: false,
      backupSaved: false,
    });

    // 6. .bak self-heal QuotaExceededError on valid v2 primary surfaces persistResult without hiding load status ok
    const validV2Only = JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 190 })));
    const healFailStorage = makeReadOnlyWrapper(
      createMemoryStorage({ [META_SAVE_KEY]: validV2Only }),
    );
    const healFailLoaded = loadMetaSave(healFailStorage);
    expect(healFailLoaded.status).toBe('ok');
    expect(healFailLoaded.data.ash).toBe(190);
    expect(healFailLoaded.persistResult).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
    expect(healFailLoaded.persistResult?.error).toContain('QuotaExceededError');
    const healFailStore = new MetaProgressionStore(healFailStorage);
    expect(healFailStore.getLoadStatus()).toBe('ok');
    expect(healFailStore.getLastSaveResult()).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
  });

  it('P1-3: un-enveloped v99 primary never beats or overwrites a valid checksummed v2 or v3 .bak', () => {
    // 1. Un-enveloped v99 primary + valid checksummed v2 .bak -> loadMetaSave recovers verified v2 .bak
    const validV2Data = migrateAndSanitizeMetaSave({
      ash: 250,
      totalAshEarned: 600,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      stats: { runsCompleted: 5, victories: 1, bestTide: 14, totalKills: 700 },
    });
    const validV2Str = JSON.stringify(createMetaSaveEnvelope(validV2Data));
    const spoofedPrimaryStr = JSON.stringify({ schemaVersion: 99, ash: 123456 });

    const loadStorage = createMemoryStorage({
      [META_SAVE_KEY]: spoofedPrimaryStr,
      [META_SAVE_BACKUP_KEY]: validV2Str,
    });
    const loaded = loadMetaSave(loadStorage);
    expect(loaded.status).toBe('recovered_from_backup');
    expect(loaded.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(loaded.data.ash).toBe(250);
    expect(loaded.data.selectedTurretId).toBe('ridgebreaker');
    expect(loadStorage.getItem(META_SAVE_KEY)).toBe(validV2Str);
    expect(loadStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(validV2Str);

    // 2. Direct saveMetaSave when primary is un-enveloped v99 and .bak is valid checksummed v2 -> NEVER writes un-enveloped v99 into .bak
    const saveOverV2Storage = createMemoryStorage({
      [META_SAVE_KEY]: spoofedPrimaryStr,
      [META_SAVE_BACKUP_KEY]: validV2Str,
    });
    const updatedV2 = migrateAndSanitizeMetaSave({ ash: 310, selectedTurretId: 'ashrain' });
    const updatedV2Str = JSON.stringify(createMetaSaveEnvelope(updatedV2));
    const saveV2Res = saveMetaSave(saveOverV2Storage, updatedV2);
    expect(saveV2Res).toEqual({ ok: true, primarySaved: true, backupSaved: true });
    expect(saveOverV2Storage.getItem(META_SAVE_KEY)).toBe(updatedV2Str);
    expect(saveOverV2Storage.getItem(META_SAVE_BACKUP_KEY)).not.toBe(spoofedPrimaryStr);
    expect(saveOverV2Storage.getItem(META_SAVE_BACKUP_KEY)).toBe(updatedV2Str);

    // 3. Direct saveMetaSave & loadMetaSave when primary is un-enveloped v99 and .bak is valid checksummed v3 -> archives checksummed v3 verbatim in future.bak and mirrors live v2 in .bak
    const v3Payload = {
      ...validV2Data,
      schemaVersion: 3,
      ash: 444,
      v3Relic: 'amber-coil',
    };
    const v3EnvStr = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3Payload),
      payload: v3Payload,
    });
    const saveOverV3Storage = createMemoryStorage({
      [META_SAVE_KEY]: spoofedPrimaryStr,
      [META_SAVE_BACKUP_KEY]: v3EnvStr,
    });
    expect(saveMetaSave(saveOverV3Storage, updatedV2)).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(saveOverV3Storage.getItem(META_SAVE_KEY)).toBe(updatedV2Str);
    expect(saveOverV3Storage.getItem(META_SAVE_BACKUP_KEY)).toBe(updatedV2Str);
    expect(saveOverV3Storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvStr);

    const loadOverV3Storage = createMemoryStorage({
      [META_SAVE_KEY]: spoofedPrimaryStr,
      [META_SAVE_BACKUP_KEY]: v3EnvStr,
    });
    const loadedV3 = loadMetaSave(loadOverV3Storage);
    expect(loadedV3.status).toBe('recovered_from_backup');
    expect(loadedV3.sourceVersion).toBe(3);
    expect(loadedV3.data.ash).toBe(444);
    expect(loadOverV3Storage.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvStr);
  });

  it('P2-1: primary saved + backup failed flips loadStatus to ok while surfacing lastSaveResult.ok === false, primarySaved: true, backupSaved: false', () => {
    const backing = createMemoryStorage();
    const backupFailStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const store = new MetaProgressionStore(backupFailStorage);
    expect(store.getLoadStatus()).toBe('fresh');

    store.settleRun({ outcome: 'defeat', finalTide: 6, kills: 120 });
    expect(store.getLoadStatus()).toBe('ok');
    expect(store.getCatalogSnapshot().loadStatus).toBe('ok');
    const saveRes = store.getLastSaveResult();
    expect(saveRes.ok).toBe(false);
    expect(saveRes.primarySaved).toBe(true);
    expect(saveRes.backupSaved).toBe(false);
    expect(saveRes.error).toContain('QuotaExceededError');
    expect(backing.getItem(META_SAVE_KEY)).not.toBeNull();
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

    // resetForTesting with overrides under backup-only failure also transitions loadStatus to ok
    store.resetForTesting({ ash: 150 });
    expect(store.getLoadStatus()).toBe('ok');
    expect(store.getLastSaveResult()).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
  });

  it('P2-3: falls back from empty/invalid stats fields to top-level keys, normalizes completed: true sub-flags, and spares veterans with partial corrupt onboarding', () => {
    // 1. Empty stats: {} falls back to top-level runsCompleted/victories/bestTide/totalKills
    const fallbackStats = migrateAndSanitizeMetaSave({
      ash: 50,
      stats: {},
      runsCompleted: 9,
      victories: 2,
      bestTide: 14,
      totalKills: 680,
    });
    expect(fallbackStats.stats).toEqual({
      runsCompleted: 9,
      victories: 2,
      bestTide: 14,
      totalKills: 680,
    });

    // Invalid key inside stats falls back individually while valid nested key still takes precedence
    const partialNestedStats = migrateAndSanitizeMetaSave({
      ash: 50,
      stats: { runsCompleted: 'corrupt', bestTide: 18 },
      runsCompleted: 7,
      bestTide: 5,
      totalKills: 300,
    });
    expect(partialNestedStats.stats).toEqual({
      runsCompleted: 7,
      victories: 0,
      bestTide: 18,
      totalKills: 300,
    });

    // 2. onboarding.completed === true normalizes aimed/shiftedThrottle/pickedCard to true
    const normalizedCompleted = migrateAndSanitizeMetaSave({
      ...createDefaultMetaSaveData(),
      onboarding: {
        completed: true,
        aimed: false,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    expect(normalizedCompleted.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // 3. Veteran with partial/corrupted onboarding where completed is not explicitly false -> defaults to completed: true
    const veteranPartialOnboarding = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 120,
      stats: { runsCompleted: 4, victories: 1, bestTide: 15, totalKills: 500 },
      onboarding: {
        completed: 'corrupt',
        aimed: true,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    expect(veteranPartialOnboarding.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    const veteranMissingCompleted = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 80,
      onboarding: { aimed: true },
    });
    expect(veteranMissingCompleted.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // Explicit completed: false on veteran is still respected!
    const veteranExplicitFalse = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 120,
      onboarding: {
        completed: false,
        aimed: true,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    expect(veteranExplicitFalse.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: false,
    });

    // Zero-progress save with corrupted completed still sanitizes strictly without false graduation
    const freshPartialCorrupt = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 0,
      onboarding: {
        completed: 'yes',
        aimed: 1,
        shiftedThrottle: true,
        pickedCard: null,
      },
    });
    expect(freshPartialCorrupt.onboarding).toEqual({
      completed: false,
      aimed: false,
      shiftedThrottle: true,
      pickedCard: false,
    });
  });

  it('P0-1/P1-3 deep hardening: transient 1-shot SecurityError during loadMetaSave never wipes veteran saves, recovered_from_backup latches readError, and verified checksummed v3 primary beats un-enveloped v99 .bak', () => {
    const veteranV2Data = migrateAndSanitizeMetaSave({
      ash: 900,
      totalAshEarned: 2100,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      stats: { runsCompleted: 14, victories: 5, bestTide: 20, totalKills: 3400 },
    });
    const veteranV2Str = JSON.stringify(createMetaSaveEnvelope(veteranV2Data));
    const staleV2Str = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 400 })),
    );

    // 1. Corrupt primary + veteran v2 .bak with 1-shot transient SecurityError on .bak -> repaired_corrupt MUST NOT call saveMetaSave and wipe .bak!
    const backingCorrupt = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: veteranV2Str,
    });
    let corruptBakReads = 0;
    let corruptWrites = 0;
    const transientBakStorage: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_BACKUP_KEY) {
          corruptBakReads += 1;
          if (corruptBakReads === 1) {
            throw new DOMException('Transient backup SecurityError', 'SecurityError');
          }
        }
        return backingCorrupt.getItem(k);
      },
      setItem: (k, v) => {
        corruptWrites += 1;
        backingCorrupt.setItem(k, v);
      },
      removeItem: (k) => backingCorrupt.removeItem(k),
    };
    const transientCorruptRes = loadMetaSave(transientBakStorage);
    expect(transientCorruptRes.status).toBe('repaired_corrupt');
    expect(transientCorruptRes.readError).toContain('SecurityError');
    expect(transientCorruptRes.persistResult).toMatchObject({
      ok: false,
      primarySaved: false,
      backupSaved: false,
    });
    expect(corruptWrites).toBe(0);
    expect(backingCorrupt.getItem(META_SAVE_BACKUP_KEY)).toBe(veteranV2Str);

    // 2. Newer veteran v2 primary (ash: 900) throws 1-shot transient SecurityError while stale v2 .bak (ash: 400) succeeds
    //    -> loadMetaSave recovers .bak WITHOUT overwriting primary AND sets readError so MetaProgressionStore blocks later settleRun() too!
    const backingPrimaryTransient = createMemoryStorage({
      [META_SAVE_KEY]: veteranV2Str,
      [META_SAVE_BACKUP_KEY]: staleV2Str,
    });
    let primaryThrowsRemaining = 1;
    let primaryTransientWrites = 0;
    const transientPrimaryStorage: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_KEY && primaryThrowsRemaining > 0) {
          primaryThrowsRemaining -= 1;
          throw new DOMException('Transient primary SecurityError', 'SecurityError');
        }
        return backingPrimaryTransient.getItem(k);
      },
      setItem: (k, v) => {
        primaryTransientWrites += 1;
        backingPrimaryTransient.setItem(k, v);
      },
      removeItem: (k) => backingPrimaryTransient.removeItem(k),
    };
    const recoveredTransient = loadMetaSave(transientPrimaryStorage);
    expect(recoveredTransient.status).toBe('recovered_from_backup');
    expect(recoveredTransient.data.ash).toBe(400);
    expect(recoveredTransient.readError).toContain('SecurityError');
    expect(recoveredTransient.persistResult?.ok).toBe(false);
    expect(primaryTransientWrites).toBe(0);
    expect(backingPrimaryTransient.getItem(META_SAVE_KEY)).toBe(veteranV2Str);

    // Now test through MetaProgressionStore: while primary still throws SecurityError, settleRun performs 0 writes
    // and primary (ash: 900) remains untouched; once SecurityError clears, safe recovery merges veteran primary (900) + queued run (+4 = 904) without clobber!
    primaryThrowsRemaining = 2;
    const recoveredStore = new MetaProgressionStore(transientPrimaryStorage);
    expect(recoveredStore.getLoadStatus()).toBe('recovered_from_backup');
    expect(recoveredStore.getLastSaveResult().ok).toBe(false);
    expect(recoveredStore.getLastSaveResult().error).toContain('SecurityError');
    expect(primaryThrowsRemaining).toBe(1);
    recoveredStore.settleRun({ outcome: 'defeat', finalTide: 1, kills: 1 });
    expect(primaryTransientWrites).toBe(0);
    expect(backingPrimaryTransient.getItem(META_SAVE_KEY)).toBe(veteranV2Str);
    expect(backingPrimaryTransient.getItem(META_SAVE_BACKUP_KEY)).toBe(staleV2Str);
    expect(recoveredStore.getLastSaveResult().ok).toBe(false);
    expect(recoveredStore.getLastSaveResult().error).toContain('SecurityError');
    expect(primaryThrowsRemaining).toBe(0); // SecurityError has now cleared!

    // Once storage recovers, syncFromStorage() merges veteran v2 primary (900 + ridgebreaker) + queued +4 Ash without ever clobbering 900 -> 404!
    expect(recoveredStore.syncFromStorage()).toBe(true);
    expect(recoveredStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(recoveredStore.getState().ash).toBe(904);
    expect(recoveredStore.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(loadMetaSave(backingPrimaryTransient).data.ash).toBe(904);
    expect(loadMetaSave(backingPrimaryTransient).data.stats.runsCompleted).toBe(15);

    // 3. Stale v1 primary + newer veteran v2 .bak throwing 1-shot SecurityError -> v1 migration MUST NOT overwrite .bak!
    const v1Payload = {
      schemaVersion: 1,
      ash: 100,
      totalAshEarned: 100,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 1, victories: 0, bestTide: 5, totalKills: 50 },
    };
    const v1EnvStr = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(v1Payload),
      payload: v1Payload,
    });
    const backingV1Transient = createMemoryStorage({
      [META_SAVE_KEY]: v1EnvStr,
      [META_SAVE_BACKUP_KEY]: veteranV2Str,
    });
    let v1BakThrowsRemaining = 1;
    let v1TransientWrites = 0;
    const v1TransientStorage: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_BACKUP_KEY && v1BakThrowsRemaining > 0) {
          v1BakThrowsRemaining -= 1;
          throw new DOMException('Transient v1 backup SecurityError', 'SecurityError');
        }
        return backingV1Transient.getItem(k);
      },
      setItem: (k, v) => {
        v1TransientWrites += 1;
        backingV1Transient.setItem(k, v);
      },
      removeItem: (k) => backingV1Transient.removeItem(k),
    };
    const v1TransientRes = loadMetaSave(v1TransientStorage);
    expect(v1TransientRes.status).toBe('migrated');
    expect(v1TransientRes.readError).toContain('SecurityError');
    expect(v1TransientRes.persistResult?.ok).toBe(false);
    expect(v1TransientWrites).toBe(0);
    expect(backingV1Transient.getItem(META_SAVE_BACKUP_KEY)).toBe(veteranV2Str);

    // 4. Stale un-enveloped v0 primary + newer veteran v2 .bak throwing 1-shot SecurityError -> v0 migration MUST NOT overwrite .bak!
    const backingV0Transient = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({ currency: 75, runsCompleted: 2 }),
      [META_SAVE_BACKUP_KEY]: veteranV2Str,
    });
    let v0BakThrowsRemaining = 1;
    let v0TransientWrites = 0;
    const v0TransientStorage: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_BACKUP_KEY && v0BakThrowsRemaining > 0) {
          v0BakThrowsRemaining -= 1;
          throw new DOMException('Transient v0 backup SecurityError', 'SecurityError');
        }
        return backingV0Transient.getItem(k);
      },
      setItem: (k, v) => {
        v0TransientWrites += 1;
        backingV0Transient.setItem(k, v);
      },
      removeItem: (k) => backingV0Transient.removeItem(k),
    };
    const v0TransientRes = loadMetaSave(v0TransientStorage);
    expect(v0TransientRes.status).toBe('migrated');
    expect(v0TransientRes.readError).toContain('SecurityError');
    expect(v0TransientRes.persistResult?.ok).toBe(false);
    expect(v0TransientWrites).toBe(0);
    expect(backingV0Transient.getItem(META_SAVE_BACKUP_KEY)).toBe(veteranV2Str);

    // 5. Primary throws 1-shot SecurityError while un-enveloped v0 .bak succeeds -> Branch 2b MUST NOT overwrite primary AND sets readError
    const backingRawBakTransient = createMemoryStorage({
      [META_SAVE_KEY]: veteranV2Str,
      [META_SAVE_BACKUP_KEY]: JSON.stringify({ currency: 75, bestTide: 6 }),
    });
    let rawBakPrimaryThrows = 1;
    let rawBakWrites = 0;
    const rawBakTransientStorage: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_KEY && rawBakPrimaryThrows > 0) {
          rawBakPrimaryThrows -= 1;
          throw new DOMException('Transient primary SecurityError', 'SecurityError');
        }
        return backingRawBakTransient.getItem(k);
      },
      setItem: (k, v) => {
        rawBakWrites += 1;
        backingRawBakTransient.setItem(k, v);
      },
      removeItem: (k) => backingRawBakTransient.removeItem(k),
    };
    const rawBakTransientRes = loadMetaSave(rawBakTransientStorage);
    expect(rawBakTransientRes.status).toBe('recovered_from_backup');
    expect(rawBakTransientRes.readError).toContain('SecurityError');
    expect(rawBakTransientRes.persistResult?.ok).toBe(false);
    expect(rawBakWrites).toBe(0);
    expect(backingRawBakTransient.getItem(META_SAVE_KEY)).toBe(veteranV2Str);

    // 6. Future v99 .bak recovery when primary throws SecurityError -> preserves backupSaved: true on boot and latches readError
    const v99Payload = {
      ...veteranV2Data,
      schemaVersion: 99,
      ash: 777,
      futureRelics: ['ash-crown'],
    };
    const v99EnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });
    const backingV99Bak = createMemoryStorage({
      [META_SAVE_KEY]: veteranV2Str,
      [META_SAVE_BACKUP_KEY]: v99EnvStr,
    });
    let v99PrimaryThrows = 2;
    let v99BakWrites = 0;
    const v99PrimarySecStorage: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_KEY && v99PrimaryThrows > 0) {
          v99PrimaryThrows -= 1;
          throw new DOMException('Primary SecurityError', 'SecurityError');
        }
        return backingV99Bak.getItem(k);
      },
      setItem: (k, v) => {
        v99BakWrites += 1;
        backingV99Bak.setItem(k, v);
      },
      removeItem: (k) => backingV99Bak.removeItem(k),
    };
    const v99SecStore = new MetaProgressionStore(v99PrimarySecStorage);
    expect(v99SecStore.getLoadStatus()).toBe('recovered_from_backup');
    expect(v99SecStore.getState().ash).toBe(777);
    expect(v99SecStore.getLastSaveResult()).toMatchObject({
      ok: false,
      primarySaved: false,
      backupSaved: true,
    });
    expect(v99SecStore.getLastSaveResult().error).toContain('SecurityError');
    expect(v99PrimaryThrows).toBe(1); // Still throwing on next op
    v99SecStore.settleRun({ outcome: 'defeat', finalTide: 1, kills: 1 });
    expect(v99BakWrites).toBe(0);
    expect(backingV99Bak.getItem(META_SAVE_KEY)).toBe(veteranV2Str);
    expect(backingV99Bak.getItem(META_SAVE_BACKUP_KEY)).toBe(v99EnvStr);
    expect(v99PrimaryThrows).toBe(0); // SecurityError cleared

    // After recovery, veteran primary (900) + queued run (+4 = 904) persists cleanly while archiving v99 .bak verbatim into future.bak
    expect(v99SecStore.syncFromStorage()).toBe(true);
    expect(v99SecStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(v99SecStore.getState().ash).toBe(904);
    expect(backingV99Bak.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvStr);
    expect(loadMetaSave(backingV99Bak).data.ash).toBe(904);

    // 7. Verified checksummed v3 primary + un-enveloped v99 spoof in .bak -> verified checksummed v3 ALWAYS beats un-enveloped v99 .bak!
    const v3Payload = {
      ...veteranV2Data,
      schemaVersion: 3,
      ash: 444,
      v3Relic: 'amber-coil',
    };
    const v3EnvStr = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3Payload),
      payload: v3Payload,
    });
    const spoofBakStr = JSON.stringify({ schemaVersion: 99, ash: 1 });

    const loadV3VsSpoofBak = createMemoryStorage({
      [META_SAVE_KEY]: v3EnvStr,
      [META_SAVE_BACKUP_KEY]: spoofBakStr,
    });
    const loadedV3 = loadMetaSave(loadV3VsSpoofBak);
    expect(loadedV3.status).toBe('ok');
    expect(loadedV3.sourceVersion).toBe(3);
    expect(loadV3VsSpoofBak.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvStr);

    const saveV3VsSpoofBak = createMemoryStorage({
      [META_SAVE_KEY]: v3EnvStr,
      [META_SAVE_BACKUP_KEY]: spoofBakStr,
    });
    const savedOverV3 = saveMetaSave(
      saveV3VsSpoofBak,
      migrateAndSanitizeMetaSave({ ash: 500 }),
    );
    expect(savedOverV3).toEqual({ ok: true, primarySaved: true, backupSaved: true });
    expect(saveV3VsSpoofBak.getItem(META_SAVE_BACKUP_KEY)).toBe(
      saveV3VsSpoofBak.getItem(META_SAVE_KEY),
    );
    expect(saveV3VsSpoofBak.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvStr);
  });
});

describe('Audit D3 & D8c storage hardening regressions', () => {
  it('D3-a: verified v2 primary + un-enveloped v99 spoof in .bak heals .bak on loadMetaSave/settleRun/saveMetaSave and recovers live v2 (544 Ash) on primary corruption', () => {
    const v2Start = migrateAndSanitizeMetaSave({
      ash: 500,
      totalAshEarned: 1100,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      stats: { runsCompleted: 6, victories: 2, bestTide: 15, totalKills: 900 },
    });
    const v2StartStr = JSON.stringify(createMetaSaveEnvelope(v2Start));
    const spoofBakStr = JSON.stringify({ schemaVersion: 99, ash: 1 });

    // 1. loadMetaSave heals .bak to verified v2 primary without polluting future.bak
    const loadHealStorage = createMemoryStorage({
      [META_SAVE_KEY]: v2StartStr,
      [META_SAVE_BACKUP_KEY]: spoofBakStr,
    });
    const loaded = loadMetaSave(loadHealStorage);
    expect(loaded.status).toBe('ok');
    expect(loaded.data.ash).toBe(500);
    expect(loadHealStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(v2StartStr);
    expect(loadHealStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    // 2. Full store boot + settleRun (+44 Ash -> 544 Ash) keeps primary & .bak in sync and recovers 544 Ash + unlocked turrets after primary corruption
    const storeStorage = createMemoryStorage({
      [META_SAVE_KEY]: v2StartStr,
      [META_SAVE_BACKUP_KEY]: spoofBakStr,
    });
    const store = new MetaProgressionStore(storeStorage);
    const settlement = store.settleRun({ outcome: 'defeat', finalTide: 10, kills: 100 });
    expect(settlement.totalAshEarned).toBe(44);
    expect(settlement.newAshBalance).toBe(544);
    expect(store.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(storeStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(storeStorage.getItem(META_SAVE_KEY));
    expect(storeStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    storeStorage.setItem(META_SAVE_KEY, '{corrupted-after-run');
    const recovered = loadMetaSave(storeStorage);
    expect(recovered.status).toBe('recovered_from_backup');
    expect(recovered.data.ash).toBe(544);
    expect(recovered.data.selectedTurretId).toBe('ridgebreaker');
    expect(recovered.data.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);

    // 3. Direct saveMetaSave (without prior loadMetaSave) overwrites spoofed .bak with live v2 (544 Ash)
    const directStorage = createMemoryStorage({
      [META_SAVE_KEY]: v2StartStr,
      [META_SAVE_BACKUP_KEY]: spoofBakStr,
    });
    const v2Updated = migrateAndSanitizeMetaSave({ ...v2Start, ash: 544, totalAshEarned: 1144 });
    const v2UpdatedStr = JSON.stringify(createMetaSaveEnvelope(v2Updated));
    expect(saveMetaSave(directStorage, v2Updated)).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(directStorage.getItem(META_SAVE_KEY)).toBe(v2UpdatedStr);
    expect(directStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(v2UpdatedStr);
    expect(directStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
  });

  it('D3-b: migrating v1 and v0 primaries with un-enveloped v99 spoof in .bak heal .bak cleanly to migrated v2', () => {
    const spoofBakStr = JSON.stringify({ schemaVersion: 99, ash: 1 });

    // 1. Checksummed v1 primary + un-enveloped v99 spoof in .bak
    const v1Payload = {
      schemaVersion: 1,
      ash: 320,
      totalAshEarned: 700,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 4, victories: 1, bestTide: 12, totalKills: 450 },
    };
    const v1Storage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      }),
      [META_SAVE_BACKUP_KEY]: spoofBakStr,
    });
    const loadedV1 = loadMetaSave(v1Storage);
    expect(loadedV1.status).toBe('migrated');
    expect(loadedV1.sourceVersion).toBe(1);
    expect(loadedV1.persistResult).toEqual({ ok: true, primarySaved: true, backupSaved: true });
    expect(v1Storage.getItem(META_SAVE_BACKUP_KEY)).toBe(v1Storage.getItem(META_SAVE_KEY));
    expect(v1Storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    v1Storage.setItem(META_SAVE_KEY, '{corrupt');
    const recoveredV1 = loadMetaSave(v1Storage);
    expect(recoveredV1.status).toBe('recovered_from_backup');
    expect(recoveredV1.data.ash).toBe(320);
    expect(recoveredV1.data.selectedTurretId).toBe('ridgebreaker');

    // 2. Un-enveloped v0 primary + un-enveloped v99 spoof in .bak
    const v0RawPrimary = JSON.stringify({
      currency: 280,
      unlockedTurrets: ['ashrain', 'mawbore'],
      selectedTurret: 'mawbore',
      runsCompleted: 4,
    });
    const v0Storage = createMemoryStorage({
      [META_SAVE_KEY]: v0RawPrimary,
      [META_SAVE_BACKUP_KEY]: spoofBakStr,
    });
    const loadedV0 = loadMetaSave(v0Storage);
    expect(loadedV0.status).toBe('migrated');
    expect(loadedV0.sourceVersion).toBe(0);
    expect(loadedV0.persistResult).toEqual({ ok: true, primarySaved: true, backupSaved: true });
    expect(v0Storage.getItem(META_SAVE_BACKUP_KEY)).toBe(v0Storage.getItem(META_SAVE_KEY));
    expect(v0Storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    v0Storage.setItem(META_SAVE_KEY, '{corrupt');
    const recoveredV0 = loadMetaSave(v0Storage);
    expect(recoveredV0.status).toBe('recovered_from_backup');
    expect(recoveredV0.data.ash).toBe(280);
    expect(recoveredV0.data.selectedTurretId).toBe('mawbore');

    // v0 migration + .bak healing STILL succeed even if setItem(META_SAVE_FUTURE_BACKUP_KEY) throws QuotaExceededError
    const v0QuotaBacking = createMemoryStorage({
      [META_SAVE_KEY]: v0RawPrimary,
      [META_SAVE_BACKUP_KEY]: spoofBakStr,
    });
    const v0QuotaStorage: StorageLike = {
      getItem: (k) => v0QuotaBacking.getItem(k),
      setItem: (k, v) => {
        if (k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Future archive quota exceeded', 'QuotaExceededError');
        }
        v0QuotaBacking.setItem(k, v);
      },
      removeItem: (k) => v0QuotaBacking.removeItem(k),
    };
    const loadedV0Quota = loadMetaSave(v0QuotaStorage);
    expect(loadedV0Quota.status).toBe('migrated');
    expect(loadedV0Quota.persistResult).toEqual({ ok: true, primarySaved: true, backupSaved: true });
    expect(v0QuotaBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(
      v0QuotaBacking.getItem(META_SAVE_KEY),
    );
    expect(v0QuotaBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
  });

  it('D3-c: enveloped v99 downgraded to v2 preserves verbatim v99 in future.bak across multiple v2 saves while mirroring live v2 in .bak and guarding SecurityError/QuotaExceededError', () => {
    const v99Payload = {
      schemaVersion: 99,
      ash: 500,
      totalAshEarned: 1200,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'v99-quantum-card'],
      bonusLevels: { hull_reinforce: 2, barrel_calibration: 1, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 5, victories: 2, bestTide: 20, totalKills: 900 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      futureRelics: ['sun-core'],
    };
    const v99EnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });

    const storage = createMemoryStorage({ [META_SAVE_KEY]: v99EnvStr });
    const store = new MetaProgressionStore(storage);
    expect(store.getLoadStatus()).toBe('ok');

    // Run 1 (+44 Ash -> 544)
    const run1 = store.settleRun({ outcome: 'defeat', finalTide: 10, kills: 100 });
    expect(run1.newAshBalance).toBe(544);
    expect(store.getLastSaveResult()).toEqual({ ok: true, primarySaved: true, backupSaved: true });
    expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvStr);
    expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(storage.getItem(META_SAVE_KEY));
    expect((JSON.parse(storage.getItem(META_SAVE_BACKUP_KEY)!) as MetaSaveEnvelope).payload.ash).toBe(544);

    // Run 2 (+44 Ash -> 588): both primary & .bak advance while future.bak stays untouched
    const run2 = store.settleRun({ outcome: 'defeat', finalTide: 10, kills: 100 });
    expect(run2.newAshBalance).toBe(588);
    expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvStr);
    expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(storage.getItem(META_SAVE_KEY));
    expect((JSON.parse(storage.getItem(META_SAVE_BACKUP_KEY)!) as MetaSaveEnvelope).payload.ash).toBe(588);

    // Primary corruption recovers live v2 (588 Ash) and preserves future.bak verbatim
    storage.setItem(META_SAVE_KEY, '{corrupt');
    const recovered = loadMetaSave(storage);
    expect(recovered.status).toBe('recovered_from_backup');
    expect(recovered.data.ash).toBe(588);
    expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvStr);

    // Pre-upgrade client compatibility: valid v2 primary + enveloped v99 in .bak migrates v99 to future.bak and heals .bak to v2
    const liveV2Str = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 610, selectedTurretId: 'ashrain' })),
    );
    const preUpgradeStorage = createMemoryStorage({
      [META_SAVE_KEY]: liveV2Str,
      [META_SAVE_BACKUP_KEY]: v99EnvStr,
    });
    const preUpgradeLoaded = loadMetaSave(preUpgradeStorage);
    expect(preUpgradeLoaded.status).toBe('ok');
    expect(preUpgradeLoaded.data.ash).toBe(610);
    expect(preUpgradeStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvStr);
    expect(preUpgradeStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(liveV2Str);

    // QuotaExceededError when archiving pre-upgrade v99 .bak during loadMetaSave aborts without overwriting .bak
    const preUpgradeQuotaBacking = createMemoryStorage({
      [META_SAVE_KEY]: liveV2Str,
      [META_SAVE_BACKUP_KEY]: v99EnvStr,
    });
    const preUpgradeQuotaStorage: StorageLike = {
      getItem: (k) => preUpgradeQuotaBacking.getItem(k),
      setItem: (k, v) => {
        if (k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Future archive quota full', 'QuotaExceededError');
        }
        preUpgradeQuotaBacking.setItem(k, v);
      },
      removeItem: (k) => preUpgradeQuotaBacking.removeItem(k),
    };
    const preUpgradeQuotaLoaded = loadMetaSave(preUpgradeQuotaStorage);
    expect(preUpgradeQuotaLoaded.status).toBe('ok');
    expect(preUpgradeQuotaLoaded.persistResult).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
    expect(preUpgradeQuotaBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v99EnvStr);

    // QuotaExceededError on .bak mirror AFTER future.bak + primary succeed reports truthful backupSaved: false
    const bakFailBacking = createMemoryStorage({ [META_SAVE_KEY]: v99EnvStr });
    const bakFailAfterArchiveStorage: StorageLike = {
      getItem: (k) => bakFailBacking.getItem(k),
      setItem: (k, v) => {
        if (k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Backup mirror quota full', 'QuotaExceededError');
        }
        bakFailBacking.setItem(k, v);
      },
      removeItem: (k) => bakFailBacking.removeItem(k),
    };
    const bakFailRes = saveMetaSave(
      bakFailAfterArchiveStorage,
      migrateAndSanitizeMetaSave({ ash: 720 }),
    );
    expect(bakFailRes.ok).toBe(false);
    expect(bakFailRes.primarySaved).toBe(true);
    expect(bakFailRes.backupSaved).toBe(false);
    expect(bakFailRes.error).toContain('QuotaExceededError');
    expect(bakFailBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvStr);
    expect(
      (JSON.parse(bakFailBacking.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope).payload.ash,
    ).toBe(720);

    // SecurityError reading future.bak during saveMetaSave refuses to write
    const secBacking = createMemoryStorage({ [META_SAVE_KEY]: liveV2Str, [META_SAVE_BACKUP_KEY]: liveV2Str });
    let secWrites = 0;
    const secFutureStorage: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Future key denied', 'SecurityError');
        }
        return secBacking.getItem(k);
      },
      setItem: (k, v) => {
        secWrites += 1;
        secBacking.setItem(k, v);
      },
      removeItem: (k) => secBacking.removeItem(k),
    };
    const secSaveRes = saveMetaSave(secFutureStorage, migrateAndSanitizeMetaSave({ ash: 1 }));
    expect(secSaveRes.ok).toBe(false);
    expect(secSaveRes.error).toContain('SecurityError');
    expect(secSaveRes.primarySaved).toBe(false);
    expect(secSaveRes.backupSaved).toBe(false);
    expect(secWrites).toBe(0);
    expect(secBacking.getItem(META_SAVE_KEY)).toBe(liveV2Str);

    // SecurityError reading future.bak during loadMetaSave() blocks .bak self-heal & enveloped v99 archiving/healing,
    // returns readError, and MetaProgressionStore latches readError across later settleRun()
    const loadSecCases: ReadonlyArray<Record<string, string>> = [
      { [META_SAVE_KEY]: liveV2Str }, // missing .bak self-heal
      { [META_SAVE_KEY]: liveV2Str, [META_SAVE_BACKUP_KEY]: v99EnvStr }, // enveloped v99 .bak archive + heal
    ];
    for (const seed of loadSecCases) {
      const backing = createMemoryStorage(seed);
      let writes = 0;
      let throwsRemaining = 1;
      const futureSecLoadStorage: StorageLike = {
        getItem: (k) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY && throwsRemaining > 0) {
            throwsRemaining -= 1;
            throw new DOMException('Future read blocked', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const loadedSec = loadMetaSave(futureSecLoadStorage);
      expect(loadedSec.status).toBe('ok');
      expect(loadedSec.readError).toContain('SecurityError');
      expect(writes).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(seed[META_SAVE_BACKUP_KEY] ?? null);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      // While future.bak still throws SecurityError, settleRun performs 0 writes; once cleared, recovery flushes queued run & archives v99 .bak cleanly
      throwsRemaining = 2;
      const latchedStore = new MetaProgressionStore(futureSecLoadStorage);
      expect(latchedStore.getLoadStatus()).toBe('ok');
      expect(latchedStore.getLastSaveResult().ok).toBe(false);
      expect(latchedStore.getLastSaveResult().error).toContain('SecurityError');
      expect(throwsRemaining).toBe(1);
      latchedStore.settleRun({ outcome: 'defeat', finalTide: 1, kills: 1 });
      expect(writes).toBe(0);
      expect(latchedStore.getLastSaveResult().ok).toBe(false);
      expect(latchedStore.getLastSaveResult().error).toContain('SecurityError');
      expect(throwsRemaining).toBe(0);

      // Now that future.bak reads cleanly, syncFromStorage() flushes queued +4 Ash without clobbering v99 .bak archive
      latchedStore.syncFromStorage();
      expect(latchedStore.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(latchedStore.getState().ash).toBe(614);
      expect(loadMetaSave(backing).data.ash).toBe(614);
      if (seed[META_SAVE_BACKUP_KEY] === v99EnvStr) {
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvStr);
      }
    }

    // Both primary & .bak missing or corrupt while future.bak holds valid v99 or corrupt data:
    // loadMetaSave() returns fresh / repaired_corrupt without deleting or overwriting future.bak
    for (const futureVal of [v99EnvStr, '{corrupt-future']) {
      const freshWithFuture = createMemoryStorage({
        [META_SAVE_FUTURE_BACKUP_KEY]: futureVal,
      });
      const freshLoaded = loadMetaSave(freshWithFuture);
      expect(freshLoaded.status).toBe('fresh');
      expect(freshWithFuture.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(futureVal);

      const doubleCorruptWithFuture = createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt-primary',
        [META_SAVE_BACKUP_KEY]: '{corrupt-bak',
        [META_SAVE_FUTURE_BACKUP_KEY]: futureVal,
      });
      const corruptLoaded = loadMetaSave(doubleCorruptWithFuture);
      expect(corruptLoaded.status).toBe('repaired_corrupt');
      expect(doubleCorruptWithFuture.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(futureVal);
    }

    // Non-future v2 envelope accidentally sitting in future.bak must NOT block archiving an un-enveloped v99 primary,
    // and un-enveloped v99 .bak IS still archived when primary is missing/corrupt
    const rawV99Str = JSON.stringify(v99Payload);
    const nonFutureInArchive = createMemoryStorage({
      [META_SAVE_KEY]: rawV99Str,
      [META_SAVE_FUTURE_BACKUP_KEY]: liveV2Str,
    });
    expect(saveMetaSave(nonFutureInArchive, migrateAndSanitizeMetaSave({ ash: 150 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(nonFutureInArchive.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(rawV99Str);

    const corruptPrimaryRawFutureBak = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: rawV99Str,
    });
    expect(
      saveMetaSave(corruptPrimaryRawFutureBak, migrateAndSanitizeMetaSave({ ash: 160 })),
    ).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(corruptPrimaryRawFutureBak.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(rawV99Str);
    expect(corruptPrimaryRawFutureBak.getItem(META_SAVE_BACKUP_KEY)).toBe(
      corruptPrimaryRawFutureBak.getItem(META_SAVE_KEY),
    );
  });

  it('D3-d: MetaProgressionStore.resetForTesting() clears META_SAVE_FUTURE_BACKUP_KEY cleanly and isolates removeItem errors', () => {
    const v99Payload = {
      schemaVersion: 99,
      ash: 420,
      totalAshEarned: 900,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      futureRelics: ['sun-core'],
    };
    const v99EnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });

    // 1. resetForTesting() without overrides clears primary, .bak, and future.bak
    const storage = createMemoryStorage({ [META_SAVE_KEY]: v99EnvStr });
    const store = new MetaProgressionStore(storage);
    store.settleRun({ outcome: 'defeat', finalTide: 5, kills: 50 });
    expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvStr);

    store.resetForTesting();
    expect(storage.getItem(META_SAVE_KEY)).toBeNull();
    expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
    expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    // 2. resetForTesting(overrides) also removes stale future.bak before writing fresh overrides
    storage.setItem(META_SAVE_FUTURE_BACKUP_KEY, v99EnvStr);
    store.resetForTesting({ ash: 100 });
    expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
    expect((JSON.parse(storage.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope).payload.ash).toBe(100);
    expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(storage.getItem(META_SAVE_KEY));

    // 3. Throwing removeItem on any key never throws and still removes the remaining keys
    const throwingBacking = createMemoryStorage({
      [META_SAVE_KEY]: storage.getItem(META_SAVE_KEY)!,
      [META_SAVE_BACKUP_KEY]: storage.getItem(META_SAVE_BACKUP_KEY)!,
      [META_SAVE_FUTURE_BACKUP_KEY]: v99EnvStr,
    });
    const removedKeys: string[] = [];
    const partialThrowStorage: StorageLike = {
      getItem: (k) => throwingBacking.getItem(k),
      setItem: (k, v) => throwingBacking.setItem(k, v),
      removeItem: (k) => {
        removedKeys.push(k);
        if (k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('removeItem denied on .bak', 'SecurityError');
        }
        throwingBacking.removeItem(k);
      },
    };
    const throwingStore = new MetaProgressionStore(partialThrowStorage);
    expect(() => throwingStore.resetForTesting()).not.toThrow();
    expect(removedKeys).toEqual([
      META_SAVE_KEY,
      META_SAVE_BACKUP_KEY,
      META_SAVE_FUTURE_BACKUP_KEY,
    ]);
    expect(throwingBacking.getItem(META_SAVE_KEY)).toBeNull();
    expect(throwingBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    const allThrowStorage: StorageLike = {
      getItem: (k) => throwingBacking.getItem(k),
      setItem: (k, v) => throwingBacking.setItem(k, v),
      removeItem: () => {
        throw new DOMException('removeItem denied', 'SecurityError');
      },
    };
    const allThrowStore = new MetaProgressionStore(allThrowStorage);
    expect(() => allThrowStore.resetForTesting()).not.toThrow();
    expect(allThrowStore.getLoadStatus()).toBe('fresh');
  });

  it('D8c: hybrid legacy saves fall back per-field from invalid/empty primary keys to legacy aliases across ash, totalAshEarned, turrets, selectedTurret, cards, and bonusLevels', () => {
    // 1. Canonical hybrid legacy object with invalid/empty primary fields and valid legacy aliases
    const hybrid = migrateAndSanitizeMetaSave({
      ash: null,
      currency: 250,
      totalAshEarned: 'bad',
      lifetimeAsh: 640,
      bonusLevels: {},
      bonuses: { hull_reinforce: 3, ash_salvage: 2 },
      unlockedTurretIds: null,
      unlockedTurrets: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'bad',
      selectedTurret: 'ridgebreaker',
      unlockedCardIds: null,
      unlockedCards: ['ballistics-shrapnel-deathburst'],
    });
    expect(hybrid.ash).toBe(250);
    expect(hybrid.totalAshEarned).toBe(640);
    expect(hybrid.bonusLevels).toEqual({
      hull_reinforce: 3,
      barrel_calibration: 0,
      cooling_manifold: 0,
      ash_salvage: 2,
    });
    expect(hybrid.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(hybrid.selectedTurretId).toBe('ridgebreaker');
    expect(hybrid.unlockedCardIds).toContain('ballistics-shrapnel-deathburst');
    expect(hybrid.onboarding.completed).toBe(true);

    // 2. Multi-hop ash fallback (ash: NaN -> currency: -5 -> ashBalance: 190) + valid 0 precedence
    const multiHopAsh = migrateAndSanitizeMetaSave({
      ash: Number.NaN,
      currency: -5,
      ashBalance: 190,
      totalAshEarned: -10,
      lifetimeAsh: 500,
    });
    expect(multiHopAsh.ash).toBe(190);
    expect(multiHopAsh.totalAshEarned).toBe(500);

    const zeroTakesPrecedence = migrateAndSanitizeMetaSave({
      ash: 0,
      currency: 250,
      totalAshEarned: 300,
      lifetimeAsh: 900,
    });
    expect(zeroTakesPrecedence.ash).toBe(0);
    expect(zeroTakesPrecedence.totalAshEarned).toBe(300);

    // ash > totalAshEarned reconciliation alongside lifetimeAsh + valid totalAshEarned: 0 precedence
    const ashExceedsTotal = migrateAndSanitizeMetaSave({
      ash: 500,
      totalAshEarned: 100,
      lifetimeAsh: 900,
    });
    expect(ashExceedsTotal.ash).toBe(500);
    expect(ashExceedsTotal.totalAshEarned).toBe(500);

    const zeroTotalOverridesLifetime = migrateAndSanitizeMetaSave({
      ash: 0,
      totalAshEarned: 0,
      lifetimeAsh: 900,
    });
    expect(zeroTotalOverridesLifetime.ash).toBe(0);
    expect(zeroTotalOverridesLifetime.totalAshEarned).toBe(0);

    // 3. Empty/all-invalid arrays fall back to legacy aliases; valid primary arrays still take precedence
    const emptyArrayFallback = migrateAndSanitizeMetaSave({
      unlockedTurretIds: [],
      unlockedTurrets: ['ashrain', 'cinderlob'],
      selectedTurretId: 'mawbore', // locked -> falls back to unlocked selectedTurret
      selectedTurret: 'cinderlob',
      unlockedCardIds: [],
      unlockedCards: ['tide-glass-bounty'],
    });
    expect(emptyArrayFallback.unlockedTurretIds).toEqual(['ashrain', 'cinderlob']);
    expect(emptyArrayFallback.selectedTurretId).toBe('cinderlob');
    expect(emptyArrayFallback.unlockedCardIds).toContain('tide-glass-bounty');

    const invalidEntriesFallback = migrateAndSanitizeMetaSave({
      unlockedTurretIds: ['unknown-turret', 123],
      unlockedTurrets: ['ashrain', 'tidereel'],
      selectedTurretId: null,
      selectedTurret: 'tidereel',
      unlockedCardIds: ['', '!!!bad!!!', 42],
      unlockedCards: ['chassis-cold-bore-chamber'],
    });
    expect(invalidEntriesFallback.unlockedTurretIds).toEqual(['ashrain', 'tidereel']);
    expect(invalidEntriesFallback.selectedTurretId).toBe('tidereel');
    expect(invalidEntriesFallback.unlockedCardIds).toContain('chassis-cold-bore-chamber');

    const validPrimaryWins = migrateAndSanitizeMetaSave({
      unlockedTurretIds: ['ashrain'],
      unlockedTurrets: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
      selectedTurret: 'ridgebreaker',
      unlockedCardIds: [...STARTER_CARD_IDS],
      unlockedCards: ['tide-glass-bounty'],
    });
    expect(validPrimaryWins.unlockedTurretIds).toEqual(['ashrain']);
    expect(validPrimaryWins.selectedTurretId).toBe('ashrain');
    expect(validPrimaryWins.unlockedCardIds).not.toContain('tide-glass-bounty');

    // 4. Per-bonus fallback mixes valid primary levels (including 0) with legacy bonuses, and handles non-object bonusLevels
    const mixedBonuses = migrateAndSanitizeMetaSave({
      bonusLevels: { hull_reinforce: 'bad', barrel_calibration: 4, cooling_manifold: 0 },
      bonuses: { hull_reinforce: 3, barrel_calibration: 1, cooling_manifold: 2, ash_salvage: 2 },
    });
    expect(mixedBonuses.bonusLevels).toEqual({
      hull_reinforce: 3,
      barrel_calibration: 4,
      cooling_manifold: 0,
      ash_salvage: 2,
    });

    const nullBonusLevels = migrateAndSanitizeMetaSave({
      bonusLevels: null,
      bonuses: { cooling_manifold: 99 },
    });
    expect(nullBonusLevels.bonusLevels.cooling_manifold).toBe(5);

    // 5. loadMetaSave recognizes salvaged fallback fields as 'migrated' (including schemaVersion -> version) and rejects all-invalid aliases as 'repaired_corrupt'
    const hybridStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        schemaVersion: null,
        version: 1,
        ash: null,
        currency: 250,
        bonusLevels: {},
        bonuses: { hull_reinforce: 3, ash_salvage: 2 },
        unlockedTurretIds: null,
        unlockedTurrets: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'bad',
        selectedTurret: 'ridgebreaker',
      }),
    });
    const hybridLoaded = loadMetaSave(hybridStorage);
    expect(hybridLoaded.status).toBe('migrated');
    expect(hybridLoaded.sourceVersion).toBe(1);
    expect(hybridLoaded.data.ash).toBe(250);
    expect(hybridLoaded.data.selectedTurretId).toBe('ridgebreaker');
    expect(hybridLoaded.data.bonusLevels.hull_reinforce).toBe(3);

    const allBadStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        ash: null,
        currency: 'bad',
        bonusLevels: { hull_reinforce: 'bad' },
        bonuses: { hull_reinforce: -3 },
        unlockedTurretIds: ['bogus'],
        unlockedTurrets: ['also-bogus'],
      }),
    });
    expect(loadMetaSave(allBadStorage).status).toBe('repaired_corrupt');

    // 6. JSON.parse prototype-key hardening (__proto__, constructor, toString) in bonusLevels/bonuses & selectedTurretId/selectedTurret
    const protoBonusParsed = JSON.parse(
      '{"bonusLevels":{"__proto__":{"hull_reinforce":4},"constructor":5,"toString":3},"bonuses":{"__proto__":{"ash_salvage":3},"hull_reinforce":2,"constructor":1}}',
    ) as unknown;
    const protoBonusMigrated = migrateAndSanitizeMetaSave(protoBonusParsed);
    expect(protoBonusMigrated.bonusLevels).toEqual({
      hull_reinforce: 2,
      barrel_calibration: 0,
      cooling_manifold: 0,
      ash_salvage: 0,
    });
    expect(({} as Record<string, unknown>)['hull_reinforce']).toBeUndefined();
    expect(({} as Record<string, unknown>)['ash_salvage']).toBeUndefined();

    const protoTurretFallback = migrateAndSanitizeMetaSave(
      JSON.parse(
        '{"unlockedTurretIds":["ashrain","ridgebreaker"],"selectedTurretId":"__proto__","selectedTurret":"ridgebreaker"}',
      ) as unknown,
    );
    expect(protoTurretFallback.selectedTurretId).toBe('ridgebreaker');

    const protoTurretBothInvalid = migrateAndSanitizeMetaSave(
      JSON.parse(
        '{"unlockedTurretIds":["ashrain","ridgebreaker"],"selectedTurretId":"constructor","selectedTurret":"toString"}',
      ) as unknown,
    );
    expect(protoTurretBothInvalid.selectedTurretId).toBe('ashrain');
  });
});

describe('Post-31f3203 storage & migration audit regressions (NEW-1.1 / NEW-2.1 / NEW-2.2 / NEW-1.3)', () => {
  it('NEW-1.1: rejects {"schemaVersion": 99, "unlockedCardIds": ["corrupt"]} from being archived into future.bak or loaded as valid future save', () => {
    const corruptFutureStr = JSON.stringify({
      schemaVersion: 99,
      unlockedCardIds: ['corrupt'],
    });

    // 1. saveMetaSave must NOT archive bogus-card-only v99 object into future.bak
    const saveStorage = createMemoryStorage({
      [META_SAVE_KEY]: corruptFutureStr,
    });
    expect(saveMetaSave(saveStorage, createDefaultMetaSaveData())).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(saveStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
    expect(saveStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(saveStorage.getItem(META_SAVE_KEY));

    // 2. loadMetaSave classifies bogus-card-only v99 object as repaired_corrupt (not ok) with fresh onboarding
    const loadStorage = createMemoryStorage({
      [META_SAVE_KEY]: corruptFutureStr,
    });
    const loaded = loadMetaSave(loadStorage);
    expect(loaded.status).toBe('repaired_corrupt');
    expect(loaded.data).toEqual(createDefaultMetaSaveData());
    expect(loaded.data.onboarding.completed).toBe(false);
    expect(loadStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    // 3. Valid v2 primary + bogus-card-only v99 .bak heals .bak without polluting future.bak
    const validV2Str = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 180 })),
    );
    const bakSpoofStorage = createMemoryStorage({
      [META_SAVE_KEY]: validV2Str,
      [META_SAVE_BACKUP_KEY]: corruptFutureStr,
    });
    expect(loadMetaSave(bakSpoofStorage).status).toBe('ok');
    expect(bakSpoofStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(validV2Str);
    expect(bakSpoofStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
  });

  it('NEW-1.1 / NEW-2.1: bogus-card-only v2 primary does not clobber valid un-enveloped v99 .bak and {"unlockedCardIds": ["bogus"]} repairs with onboarding.completed === false', () => {
    const validRawV99Str = JSON.stringify({
      schemaVersion: 99,
      ash: 650,
      totalAshEarned: 1400,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'v99-quantum-card'],
      stats: { runsCompleted: 5, victories: 2, bestTide: 18, totalKills: 900 },
      futureRelics: ['sun-core'],
    });
    const bogusV2PrimaryStr = JSON.stringify({
      schemaVersion: 2,
      unlockedCardIds: ['bogus'],
    });

    // 1. saveMetaSave: bogus v2 primary is NOT authoritative -> valid un-enveloped v99 .bak IS archived into future.bak
    const saveStorage = createMemoryStorage({
      [META_SAVE_KEY]: bogusV2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: validRawV99Str,
    });
    expect(saveMetaSave(saveStorage, migrateAndSanitizeMetaSave({ ash: 210 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(saveStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(validRawV99Str);
    expect(saveStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(saveStorage.getItem(META_SAVE_KEY));

    // 2. loadMetaSave with bogus v2 primary + valid un-enveloped v99 .bak recovers v99 .bak
    const loadOverV99Storage = createMemoryStorage({
      [META_SAVE_KEY]: bogusV2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: validRawV99Str,
    });
    const recovered = loadMetaSave(loadOverV99Storage);
    expect(recovered.status).toBe('recovered_from_backup');
    expect(recovered.sourceVersion).toBe(99);
    expect(recovered.data.ash).toBe(650);

    // 3. loadMetaSave on {"unlockedCardIds": ["bogus"]} classifies as repaired_corrupt with onboarding.completed === false
    const bogusOnlyStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({ unlockedCardIds: ['bogus'] }),
    });
    const bogusLoaded = loadMetaSave(bogusOnlyStorage);
    expect(bogusLoaded.status).toBe('repaired_corrupt');
    expect(bogusLoaded.data.onboarding.completed).toBe(false);
    expect(bogusLoaded.data.unlockedCardIds).toEqual([...STARTER_CARD_IDS]);

    // 4. Unknown extra card strings alone never trigger hasProgress / onboarding skip even on valid zero-progress v2 saves
    const zeroProgressWithUnknownCard = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 0,
      unlockedCardIds: [...STARTER_CARD_IDS, 'bogus'],
    });
    expect(zeroProgressWithUnknownCard.onboarding.completed).toBe(false);
    expect(zeroProgressWithUnknownCard.unlockedCardIds).toContain('bogus');

    // 5. Prototype-key card IDs (['constructor', 'toString']) are never treated as known cards
    const protoV99Str = JSON.stringify({
      schemaVersion: 99,
      unlockedCardIds: ['constructor', 'toString'],
    });
    const protoV99SaveStorage = createMemoryStorage({ [META_SAVE_KEY]: protoV99Str });
    expect(saveMetaSave(protoV99SaveStorage, createDefaultMetaSaveData())).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(protoV99SaveStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    const protoV99LoadStorage = createMemoryStorage({ [META_SAVE_KEY]: protoV99Str });
    const protoV99Loaded = loadMetaSave(protoV99LoadStorage);
    expect(protoV99Loaded.status).toBe('repaired_corrupt');
    expect(protoV99Loaded.data.onboarding.completed).toBe(false);
    expect(protoV99LoadStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    const protoV2PrimaryStr = JSON.stringify({
      schemaVersion: 2,
      unlockedCardIds: ['constructor', 'toString'],
    });
    const protoV2SaveOverRawV99 = createMemoryStorage({
      [META_SAVE_KEY]: protoV2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: validRawV99Str,
    });
    expect(saveMetaSave(protoV2SaveOverRawV99, migrateAndSanitizeMetaSave({ ash: 210 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(protoV2SaveOverRawV99.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(validRawV99Str);

    const protoV2LoadOverRawV99 = createMemoryStorage({
      [META_SAVE_KEY]: protoV2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: validRawV99Str,
    });
    const protoRecovered = loadMetaSave(protoV2LoadOverRawV99);
    expect(protoRecovered.status).toBe('recovered_from_backup');
    expect(protoRecovered.sourceVersion).toBe(99);
    expect(protoRecovered.data.ash).toBe(650);

    const protoBareStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({ unlockedCardIds: ['constructor', 'toString'] }),
    });
    const protoBareLoaded = loadMetaSave(protoBareStorage);
    expect(protoBareLoaded.status).toBe('repaired_corrupt');
    expect(protoBareLoaded.data.onboarding.completed).toBe(false);
    expect(protoBareLoaded.data.unlockedCardIds).toEqual([...STARTER_CARD_IDS]);
  });

  it('NEW-2.1: hybrid legacy {"unlockedCardIds": ["old-removed-card"], "unlockedCards": ["tide-glass-bounty", "survival-recoil-bulwark"]} salvages both legacy cards cleanly', () => {
    const hybridLegacyRaw = {
      unlockedCardIds: ['old-removed-card'],
      unlockedCards: ['tide-glass-bounty', 'survival-recoil-bulwark'],
    };

    const sanitized = migrateAndSanitizeMetaSave(hybridLegacyRaw);
    expect(sanitized.unlockedCardIds).toContain('tide-glass-bounty');
    expect(sanitized.unlockedCardIds).toContain('survival-recoil-bulwark');
    for (const starterId of STARTER_CARD_IDS) {
      expect(sanitized.unlockedCardIds).toContain(starterId);
    }
    expect(sanitized.onboarding.completed).toBe(true);

    const storage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(hybridLegacyRaw),
    });
    const loaded = loadMetaSave(storage);
    expect(loaded.status).toBe('migrated');
    expect(loaded.data.unlockedCardIds).toContain('tide-glass-bounty');
    expect(loaded.data.unlockedCardIds).toContain('survival-recoil-bulwark');
    expect(loaded.data.onboarding.completed).toBe(true);
    expect(loaded.persistResult).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
  });

  it('NEW-2.2: valid checksummed v2 envelope wrapping unmigrated schemaVersion: 1 payload (missing onboarding) migrates and persists upgraded schemaVersion: 2 with onboarding to both primary and .bak', () => {
    const unmigratedV1Payload = {
      schemaVersion: 1,
      ash: 120,
      totalAshEarned: 340,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
      bonusLevels: {
        hull_reinforce: 2,
        barrel_calibration: 1,
        cooling_manifold: 1,
        ash_salvage: 1,
      },
      stats: { runsCompleted: 4, victories: 1, bestTide: 14, totalKills: 600 },
    };
    const wrappedV1InV2EnvStr = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(unmigratedV1Payload),
      payload: unmigratedV1Payload,
    });

    // 1. Primary only (no .bak) -> status 'migrated', persists upgraded schemaVersion: 2 + onboarding to primary & .bak
    const primaryOnlyStorage = createMemoryStorage({
      [META_SAVE_KEY]: wrappedV1InV2EnvStr,
    });
    const migrated = loadMetaSave(primaryOnlyStorage);
    expect(migrated.status).toBe('migrated');
    expect(migrated.sourceVersion).toBe(1);
    expect(migrated.data.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(migrated.data.ash).toBe(120);
    expect(migrated.data.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });
    expect(migrated.persistResult).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });

    const persistedPrimary = JSON.parse(primaryOnlyStorage.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope;
    const persistedBackup = JSON.parse(
      primaryOnlyStorage.getItem(META_SAVE_BACKUP_KEY)!,
    ) as MetaSaveEnvelope;
    expect(persistedPrimary.v).toBe(2);
    expect(persistedPrimary.payload.schemaVersion).toBe(2);
    expect(persistedPrimary.payload.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });
    expect(persistedBackup).toEqual(persistedPrimary);
    expect(primaryOnlyStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      primaryOnlyStorage.getItem(META_SAVE_KEY),
    );

    // Subsequent reload is clean 'ok' with sourceVersion: 2
    const reloaded = loadMetaSave(primaryOnlyStorage);
    expect(reloaded.status).toBe('ok');
    expect(reloaded.sourceVersion).toBe(2);
    expect(reloaded.data).toEqual(migrated.data);

    // 2. Identical primary & .bak both holding wrapped v1-in-v2 -> still migrates and rewrites BOTH
    const mirroredStorage = createMemoryStorage({
      [META_SAVE_KEY]: wrappedV1InV2EnvStr,
      [META_SAVE_BACKUP_KEY]: wrappedV1InV2EnvStr,
    });
    const mirroredMigrated = loadMetaSave(mirroredStorage);
    expect(mirroredMigrated.status).toBe('migrated');
    expect(mirroredMigrated.sourceVersion).toBe(1);
    const persistedMirrored = JSON.parse(mirroredStorage.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope;
    expect(persistedMirrored.payload.schemaVersion).toBe(2);
    expect(persistedMirrored.payload.onboarding.completed).toBe(true);
    expect(mirroredStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      mirroredStorage.getItem(META_SAVE_KEY),
    );

    // 3. Backup recovery path: corrupt primary + wrapped v1-in-v2 .bak -> recovers & persists upgraded schemaVersion: 2 + onboarding to both primary & .bak
    const bakRecoveryStorage = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: wrappedV1InV2EnvStr,
    });
    const recovered = loadMetaSave(bakRecoveryStorage);
    expect(recovered.status).toBe('recovered_from_backup');
    expect(recovered.sourceVersion).toBe(1);
    expect(recovered.data.schemaVersion).toBe(2);
    expect(recovered.data.onboarding.completed).toBe(true);
    const recoveredPersisted = JSON.parse(
      bakRecoveryStorage.getItem(META_SAVE_KEY)!,
    ) as MetaSaveEnvelope;
    expect(recoveredPersisted.v).toBe(2);
    expect(recoveredPersisted.payload.schemaVersion).toBe(2);
    expect(recoveredPersisted.payload.onboarding.completed).toBe(true);
    expect(bakRecoveryStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      bakRecoveryStorage.getItem(META_SAVE_KEY),
    );

    // 4. Checksummed future v99 envelope wrapping schemaVersion: 1 payload + future extra field
    //    MUST preserve verbatim in both Branch 1 (primary) and Branch 2 (.bak recovery) — never downgraded to v2
    const futureV99WithV1Payload = {
      ...unmigratedV1Payload,
      futureRelics: ['void-prism'],
    };
    const wrappedV1InV99EnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(futureV99WithV1Payload),
      payload: futureV99WithV1Payload,
    });

    const v99PrimaryStorage = createMemoryStorage({
      [META_SAVE_KEY]: wrappedV1InV99EnvStr,
    });
    const v99PrimaryLoaded = loadMetaSave(v99PrimaryStorage);
    expect(v99PrimaryLoaded.status).toBe('ok');
    expect(v99PrimaryLoaded.sourceVersion).toBe(99);
    expect(v99PrimaryLoaded.data.ash).toBe(120);
    expect(v99PrimaryStorage.getItem(META_SAVE_KEY)).toBe(wrappedV1InV99EnvStr);
    expect(v99PrimaryStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(wrappedV1InV99EnvStr);
    expect(v99PrimaryStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    const v99BackupStorage = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: wrappedV1InV99EnvStr,
    });
    const v99BackupLoaded = loadMetaSave(v99BackupStorage);
    expect(v99BackupLoaded.status).toBe('recovered_from_backup');
    expect(v99BackupLoaded.sourceVersion).toBe(99);
    expect(v99BackupLoaded.data.ash).toBe(120);
    expect(v99BackupStorage.getItem(META_SAVE_KEY)).toBe(wrappedV1InV99EnvStr);
    expect(v99BackupStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(wrappedV1InV99EnvStr);
  });

  it('NEW-1.3 / DEFECT-1: keeps newer archived future.bak against stale same-version .bak after partial quota failure while still promoting strictly higher/enveloped .bak, empty archive, and primary future saves', () => {
    const v2PrimaryStr = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 300 })),
    );
    const v3OldPayload = {
      schemaVersion: 3,
      ash: 500,
      totalAshEarned: 1000,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 3, victories: 1, bestTide: 12, totalKills: 300 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      v3Relics: ['old-relic'],
    };
    const v3NewPayload = {
      ...v3OldPayload,
      ash: 1800,
      totalAshEarned: 3600,
      stats: { runsCompleted: 12, victories: 5, bestTide: 20, totalKills: 2600 },
      v3Relics: ['old-relic', 'sun-crown', 'apex-core'],
    };
    const v3OldEnvStr = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3OldPayload),
      payload: v3OldPayload,
    });
    const v3NewEnvStr = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3NewPayload),
      payload: v3NewPayload,
    });

    // 1. DEFECT-1 crash-recovery contract:
    //    v3_NEW primary + v3_OLD .bak + QuotaExceededError on .bak during saveMetaSave(v2)
    //    leaves primary=v2, .bak=v3_OLD, future.bak=v3_NEW.
    //    Subsequent loadMetaSave() AND saveMetaSave() MUST keep v3_NEW in future.bak while healing .bak to v2.
    const crashBacking = createMemoryStorage({
      [META_SAVE_KEY]: v3NewEnvStr,
      [META_SAVE_BACKUP_KEY]: v3OldEnvStr,
    });
    const quotaOnBakStorage: StorageLike = {
      getItem: (k) => crashBacking.getItem(k),
      setItem: (k, v) => {
        if (k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Backup mirror quota full', 'QuotaExceededError');
        }
        crashBacking.setItem(k, v);
      },
      removeItem: (k) => crashBacking.removeItem(k),
    };
    const partialRes = saveMetaSave(quotaOnBakStorage, migrateAndSanitizeMetaSave({ ash: 300 }));
    expect(partialRes.ok).toBe(false);
    expect(partialRes.primarySaved).toBe(true);
    expect(partialRes.backupSaved).toBe(false);
    expect(crashBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3NewEnvStr);
    expect(crashBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3OldEnvStr);
    const crashedPrimaryV2 = crashBacking.getItem(META_SAVE_KEY)!;
    expect((JSON.parse(crashedPrimaryV2) as MetaSaveEnvelope).v).toBe(META_SAVE_SCHEMA_VERSION);

    // 1a. Subsequent loadMetaSave() after quota recovers keeps v3_NEW in future.bak and heals .bak to v2
    const recoverLoadStorage = createMemoryStorage({
      [META_SAVE_KEY]: crashedPrimaryV2,
      [META_SAVE_BACKUP_KEY]: v3OldEnvStr,
      [META_SAVE_FUTURE_BACKUP_KEY]: v3NewEnvStr,
    });
    const loadedAfterCrash = loadMetaSave(recoverLoadStorage);
    expect(loadedAfterCrash.status).toBe('ok');
    expect(loadedAfterCrash.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(loadedAfterCrash.data.ash).toBe(300);
    expect(recoverLoadStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3NewEnvStr);
    expect(recoverLoadStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(crashedPrimaryV2);

    // 1b. Subsequent direct saveMetaSave() after quota recovers ALSO keeps v3_NEW in future.bak and heals .bak to v2
    const recoverSaveStorage = createMemoryStorage({
      [META_SAVE_KEY]: crashedPrimaryV2,
      [META_SAVE_BACKUP_KEY]: v3OldEnvStr,
      [META_SAVE_FUTURE_BACKUP_KEY]: v3NewEnvStr,
    });
    expect(saveMetaSave(recoverSaveStorage, migrateAndSanitizeMetaSave({ ash: 350 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(recoverSaveStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3NewEnvStr);
    expect(recoverSaveStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      recoverSaveStorage.getItem(META_SAVE_KEY),
    );
    expect(
      (JSON.parse(recoverSaveStorage.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope).payload.ash,
    ).toBe(350);

    // 2. Strictly higher-version v100 .bak STILL promotes over v99 future.bak in loadMetaSave() & saveMetaSave(),
    //    and QuotaExceededError during promotion aborts healing .bak (no data loss)
    const olderV99Payload = {
      ...v3OldPayload,
      schemaVersion: 99,
      ash: 500,
      futureRelics: ['old-relic'],
    };
    const newerV99Payload = {
      ...olderV99Payload,
      ash: 1200,
      totalAshEarned: 2400,
      stats: { runsCompleted: 10, victories: 4, bestTide: 20, totalKills: 2200 },
      futureRelics: ['old-relic', 'sun-crown'],
    };
    const v100Payload = {
      ...olderV99Payload,
      schemaVersion: 100,
      ash: 1500,
      futureRelics: ['v100-core'],
    };
    const olderV99EnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(olderV99Payload),
      payload: olderV99Payload,
    });
    const newerV99EnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(newerV99Payload),
      payload: newerV99Payload,
    });
    const v100EnvStr = JSON.stringify({
      v: 100,
      checksum: computeMetaChecksum(v100Payload),
      payload: v100Payload,
    });

    const promoteV100Load = createMemoryStorage({
      [META_SAVE_KEY]: v2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: v100EnvStr,
      [META_SAVE_FUTURE_BACKUP_KEY]: olderV99EnvStr,
    });
    expect(loadMetaSave(promoteV100Load).status).toBe('ok');
    expect(promoteV100Load.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v100EnvStr);
    expect(promoteV100Load.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryStr);

    const promoteV100Save = createMemoryStorage({
      [META_SAVE_KEY]: v2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: v100EnvStr,
      [META_SAVE_FUTURE_BACKUP_KEY]: olderV99EnvStr,
    });
    expect(saveMetaSave(promoteV100Save, migrateAndSanitizeMetaSave({ ash: 360 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(promoteV100Save.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v100EnvStr);
    expect(promoteV100Save.getItem(META_SAVE_BACKUP_KEY)).toBe(
      promoteV100Save.getItem(META_SAVE_KEY),
    );

    const quotaBacking = createMemoryStorage({
      [META_SAVE_KEY]: v2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: v100EnvStr,
      [META_SAVE_FUTURE_BACKUP_KEY]: olderV99EnvStr,
    });
    const quotaStorage: StorageLike = {
      getItem: (k) => quotaBacking.getItem(k),
      setItem: (k, v) => {
        if (k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Future archive quota full', 'QuotaExceededError');
        }
        quotaBacking.setItem(k, v);
      },
      removeItem: (k) => quotaBacking.removeItem(k),
    };
    const quotaLoaded = loadMetaSave(quotaStorage);
    expect(quotaLoaded.status).toBe('ok');
    expect(quotaLoaded.persistResult).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
    expect(quotaBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v100EnvStr);
    expect(quotaBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(olderV99EnvStr);

    // 3. Enveloped v99 .bak STILL promotes over un-enveloped v99 future.bak (in both loadMetaSave() and saveMetaSave()),
    //    and empty future.bak STILL archives v99 .bak
    const rawV99Str = JSON.stringify(olderV99Payload);
    const promoteEnvOverRawLoad = createMemoryStorage({
      [META_SAVE_KEY]: v2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: olderV99EnvStr,
      [META_SAVE_FUTURE_BACKUP_KEY]: rawV99Str,
    });
    expect(loadMetaSave(promoteEnvOverRawLoad).status).toBe('ok');
    expect(promoteEnvOverRawLoad.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(olderV99EnvStr);
    expect(promoteEnvOverRawLoad.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryStr);

    const promoteEnvOverRawSave = createMemoryStorage({
      [META_SAVE_KEY]: v2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: olderV99EnvStr,
      [META_SAVE_FUTURE_BACKUP_KEY]: rawV99Str,
    });
    expect(saveMetaSave(promoteEnvOverRawSave, migrateAndSanitizeMetaSave({ ash: 365 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(promoteEnvOverRawSave.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(olderV99EnvStr);
    expect(promoteEnvOverRawSave.getItem(META_SAVE_BACKUP_KEY)).toBe(
      promoteEnvOverRawSave.getItem(META_SAVE_KEY),
    );

    const emptyFutureLoad = createMemoryStorage({
      [META_SAVE_KEY]: v2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: newerV99EnvStr,
    });
    expect(loadMetaSave(emptyFutureLoad).status).toBe('ok');
    expect(emptyFutureLoad.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(newerV99EnvStr);
    expect(emptyFutureLoad.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryStr);

    const emptyFutureSave = createMemoryStorage({
      [META_SAVE_KEY]: v2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: newerV99EnvStr,
    });
    expect(saveMetaSave(emptyFutureSave, migrateAndSanitizeMetaSave({ ash: 370 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(emptyFutureSave.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(newerV99EnvStr);
    expect(emptyFutureSave.getItem(META_SAVE_BACKUP_KEY)).toBe(
      emptyFutureSave.getItem(META_SAVE_KEY),
    );

    // 4. Higher-version enveloped v100 future.bak is NEVER downgraded by enveloped v99 .bak
    const higherFutureStorage = createMemoryStorage({
      [META_SAVE_KEY]: v2PrimaryStr,
      [META_SAVE_BACKUP_KEY]: newerV99EnvStr,
      [META_SAVE_FUTURE_BACKUP_KEY]: v100EnvStr,
    });
    expect(loadMetaSave(higherFutureStorage).status).toBe('ok');
    expect(higherFutureStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v100EnvStr);
    expect(higherFutureStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryStr);

    // 5. Fresh primary v99_NEW STILL updates older same-version future.bak (both with v2 .bak and 3-way tie primary > .bak > future.bak)
    const newestV99Payload = {
      ...newerV99Payload,
      ash: 1800,
      totalAshEarned: 3600,
      futureRelics: ['old-relic', 'sun-crown', 'apex-core'],
    };
    const newestV99EnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(newestV99Payload),
      payload: newestV99Payload,
    });
    const primaryUpdatesArchiveStorage = createMemoryStorage({
      [META_SAVE_KEY]: newestV99EnvStr,
      [META_SAVE_BACKUP_KEY]: v2PrimaryStr,
      [META_SAVE_FUTURE_BACKUP_KEY]: olderV99EnvStr,
    });
    expect(
      saveMetaSave(primaryUpdatesArchiveStorage, migrateAndSanitizeMetaSave({ ash: 410 })),
    ).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(primaryUpdatesArchiveStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(newestV99EnvStr);
    expect(primaryUpdatesArchiveStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      primaryUpdatesArchiveStorage.getItem(META_SAVE_KEY),
    );

    const threeWayTieStorage = createMemoryStorage({
      [META_SAVE_KEY]: newestV99EnvStr,
      [META_SAVE_BACKUP_KEY]: newerV99EnvStr,
      [META_SAVE_FUTURE_BACKUP_KEY]: olderV99EnvStr,
    });
    expect(saveMetaSave(threeWayTieStorage, migrateAndSanitizeMetaSave({ ash: 420 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(threeWayTieStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(newestV99EnvStr);
    expect(threeWayTieStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      threeWayTieStorage.getItem(META_SAVE_KEY),
    );
  });

  it('DEFECT-3a: checksummed v2 envelope omitting schemaVersion or with corrupt schemaVersion migrates with sourceVersion: 0 and persists canonical v2, while v99 stays verbatim', () => {
    // 1. Checksummed v2 envelope omitting schemaVersion (v0-in-v2 primary)
    const v0Payload = {
      ash: 165,
      totalAshEarned: 420,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 1, cooling_manifold: 0, ash_salvage: 1 },
      stats: { runsCompleted: 3, victories: 1, bestTide: 15, totalKills: 510 },
    };
    const v0InV2EnvStr = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(v0Payload),
      payload: v0Payload,
    });

    const missingVerStorage = createMemoryStorage({
      [META_SAVE_KEY]: v0InV2EnvStr,
    });
    const migratedMissing = loadMetaSave(missingVerStorage);
    expect(migratedMissing.status).toBe('migrated');
    expect(migratedMissing.sourceVersion).toBe(0);
    expect(migratedMissing.data.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(migratedMissing.data.ash).toBe(165);
    expect(migratedMissing.data.selectedTurretId).toBe('ridgebreaker');
    expect(migratedMissing.data.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });
    expect(migratedMissing.persistResult).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });

    const persistedPrimary = JSON.parse(
      missingVerStorage.getItem(META_SAVE_KEY)!,
    ) as MetaSaveEnvelope;
    expect(persistedPrimary.v).toBe(META_SAVE_SCHEMA_VERSION);
    expect(persistedPrimary.payload.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(persistedPrimary.payload.onboarding.completed).toBe(true);
    expect(missingVerStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      missingVerStorage.getItem(META_SAVE_KEY),
    );
    const reloadedMissing = loadMetaSave(missingVerStorage);
    expect(reloadedMissing.status).toBe('ok');
    expect(reloadedMissing.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);

    // 2. Checksummed v2 envelope storing corrupt non-numeric schemaVersion: '1'
    const corruptSchemaPayload = {
      ...v0Payload,
      schemaVersion: '1',
    };
    const corruptSchemaInV2EnvStr = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(corruptSchemaPayload),
      payload: corruptSchemaPayload,
    });

    const corruptVerStorage = createMemoryStorage({
      [META_SAVE_KEY]: corruptSchemaInV2EnvStr,
      [META_SAVE_BACKUP_KEY]: corruptSchemaInV2EnvStr,
    });
    const migratedCorrupt = loadMetaSave(corruptVerStorage);
    expect(migratedCorrupt.status).toBe('migrated');
    expect(migratedCorrupt.sourceVersion).toBe(0);
    expect(migratedCorrupt.data.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(migratedCorrupt.persistResult).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const persistedCorrupt = JSON.parse(
      corruptVerStorage.getItem(META_SAVE_KEY)!,
    ) as MetaSaveEnvelope;
    expect(persistedCorrupt.v).toBe(META_SAVE_SCHEMA_VERSION);
    expect(persistedCorrupt.payload.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(corruptVerStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
      corruptVerStorage.getItem(META_SAVE_KEY),
    );

    // 3. Branch 2 (.bak recovery): corrupt primary + v0-in-v2 .bak reports sourceVersion: 0 and rewrites canonical v2
    for (const bakEnvStr of [v0InV2EnvStr, corruptSchemaInV2EnvStr]) {
      const bakStorage = createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt-primary',
        [META_SAVE_BACKUP_KEY]: bakEnvStr,
      });
      const recovered = loadMetaSave(bakStorage);
      expect(recovered.status).toBe('recovered_from_backup');
      expect(recovered.sourceVersion).toBe(0);
      expect(recovered.data.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
      const recoveredPersisted = JSON.parse(
        bakStorage.getItem(META_SAVE_KEY)!,
      ) as MetaSaveEnvelope;
      expect(recoveredPersisted.v).toBe(META_SAVE_SCHEMA_VERSION);
      expect(recoveredPersisted.payload.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
      expect(bakStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(bakStorage.getItem(META_SAVE_KEY));
    }

    // 4. Checksummed v99 envelope omitting schemaVersion MUST stay verbatim (no downgrade to v2)
    const v99NoSchemaPayload = {
      ...v0Payload,
      futureRelics: ['void-lens'],
    };
    const v99NoSchemaEnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99NoSchemaPayload),
      payload: v99NoSchemaPayload,
    });

    const v99PrimaryStorage = createMemoryStorage({
      [META_SAVE_KEY]: v99NoSchemaEnvStr,
    });
    const v99Loaded = loadMetaSave(v99PrimaryStorage);
    expect(v99Loaded.status).toBe('ok');
    expect(v99Loaded.sourceVersion).toBe(99);
    expect(v99Loaded.data.ash).toBe(165);
    expect(v99PrimaryStorage.getItem(META_SAVE_KEY)).toBe(v99NoSchemaEnvStr);
    expect(v99PrimaryStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(v99NoSchemaEnvStr);

    const v99BakStorage = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: v99NoSchemaEnvStr,
    });
    const v99Recovered = loadMetaSave(v99BakStorage);
    expect(v99Recovered.status).toBe('recovered_from_backup');
    expect(v99Recovered.sourceVersion).toBe(99);
    expect(v99BakStorage.getItem(META_SAVE_KEY)).toBe(v99NoSchemaEnvStr);
    expect(v99BakStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(v99NoSchemaEnvStr);
  });

  it('DEFECT-3b: recognizes canonical CARD_BY_ID cards on migration and clears leaked primary entries before falling back to unlockedCards', () => {
    // 1. Un-enveloped save with valid implemented non-meta-gated CARD_BY_ID cards -> status 'migrated' preserving both
    const canonicalCardsRaw = {
      unlockedCards: ['chassis-charge-capacitor', 'survival-emergency-purge-shield'],
    };
    const canonicalStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(canonicalCardsRaw),
    });
    const migratedCanonical = loadMetaSave(canonicalStorage);
    expect(migratedCanonical.status).toBe('migrated');
    expect(migratedCanonical.sourceVersion).toBe(0);
    expect(migratedCanonical.data.onboarding.completed).toBe(false);
    expect(migratedCanonical.data.unlockedCardIds).toContain('chassis-charge-capacitor');
    expect(migratedCanonical.data.unlockedCardIds).toContain('survival-emergency-purge-shield');
    for (const starterId of STARTER_CARD_IDS) {
      expect(migratedCanonical.data.unlockedCardIds).toContain(starterId);
    }
    expect(migratedCanonical.persistResult).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(loadMetaSave(canonicalStorage).status).toBe('ok');

    // Primary unlockedCardIds with canonical CARD_BY_ID cards also migrates cleanly without falsely skipping onboarding
    const canonicalPrimaryStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        unlockedCardIds: ['chassis-charge-capacitor', 'survival-emergency-purge-shield'],
      }),
    });
    const migratedPrimaryCanonical = loadMetaSave(canonicalPrimaryStorage);
    expect(migratedPrimaryCanonical.status).toBe('migrated');
    expect(migratedPrimaryCanonical.data.onboarding.completed).toBe(false);
    expect(migratedPrimaryCanonical.data.unlockedCardIds).toContain('chassis-charge-capacitor');
    expect(migratedPrimaryCanonical.data.unlockedCardIds).toContain(
      'survival-emergency-purge-shield',
    );

    // 2. Hybrid { unlockedCardIds: ['old-removed-card'], unlockedCards: ['tide-glass-bounty'] }
    //    salvages 'tide-glass-bounty' WITHOUT leaking 'old-removed-card'
    const hybridRaw = {
      unlockedCardIds: ['old-removed-card'],
      unlockedCards: ['tide-glass-bounty'],
    };
    const sanitizedHybrid = migrateAndSanitizeMetaSave(hybridRaw);
    expect(sanitizedHybrid.unlockedCardIds).toContain('tide-glass-bounty');
    expect(sanitizedHybrid.unlockedCardIds).not.toContain('old-removed-card');
    expect(sanitizedHybrid.onboarding.completed).toBe(true);

    const hybridStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(hybridRaw),
    });
    const loadedHybrid = loadMetaSave(hybridStorage);
    expect(loadedHybrid.status).toBe('migrated');
    expect(loadedHybrid.data.unlockedCardIds).toContain('tide-glass-bounty');
    expect(loadedHybrid.data.unlockedCardIds).not.toContain('old-removed-card');
    expect(loadedHybrid.data.onboarding.completed).toBe(true);

    // 2b. Primary unlockedCardIds: ['v99-quantum-card'] is preserved when legacy unlockedCards is null, [], or ['legacy-junk']
    for (const legacyFallback of [null, [], ['legacy-junk']] as const) {
      const preservedPrimaryExtra = migrateAndSanitizeMetaSave({
        ash: 100,
        unlockedCardIds: ['v99-quantum-card'],
        unlockedCards: legacyFallback,
      });
      expect(preservedPrimaryExtra.unlockedCardIds).toContain('v99-quantum-card');
      expect(preservedPrimaryExtra.unlockedCardIds).not.toContain('legacy-junk');
    }

    // 2c. When primary unlockedCardIds yields no extras at all (null/[]), fallback extra cards are still retained
    const fallbackExtraOnly = migrateAndSanitizeMetaSave({
      ash: 100,
      unlockedCardIds: [],
      unlockedCards: ['v99-legacy-extra'],
    });
    expect(fallbackExtraOnly.unlockedCardIds).toContain('v99-legacy-extra');

    // 2d. 300 bloated unknown strings preceding canonical 'chassis-charge-capacitor' (even alongside all meta cards)
    //     MUST still preserve 'chassis-charge-capacitor' within MAX_UNLOCKED_CARDS in strict known -> canonical -> extra order
    const bloatedExtras: string[] = [];
    for (let i = 0; i < 300; i += 1) {
      bloatedExtras.push(`bloated-extra-card-${String(i).padStart(3, '0')}`);
    }
    const bloatedCanonicalOnly = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 50,
      unlockedCardIds: [...bloatedExtras, 'chassis-charge-capacitor'],
    });
    expect(bloatedCanonicalOnly.unlockedCardIds.length).toBe(MAX_UNLOCKED_CARDS);
    expect(bloatedCanonicalOnly.unlockedCardIds).toContain('chassis-charge-capacitor');
    expect(bloatedCanonicalOnly.unlockedCardIds.indexOf('chassis-charge-capacitor')).toBeLessThan(
      bloatedCanonicalOnly.unlockedCardIds.indexOf('bloated-extra-card-000'),
    );

    const allMetaIds = META_CARD_UNLOCKS.map((c) => c.id);
    const bloatedAfterAllMeta = migrateAndSanitizeMetaSave({
      schemaVersion: 2,
      ash: 50,
      unlockedCardIds: [...allMetaIds, ...bloatedExtras, 'chassis-charge-capacitor'],
    });
    expect(bloatedAfterAllMeta.unlockedCardIds.length).toBe(MAX_UNLOCKED_CARDS);
    expect(bloatedAfterAllMeta.unlockedCardIds).toContain('chassis-charge-capacitor');
    expect(bloatedAfterAllMeta.unlockedCardIds.indexOf('tide-glass-bounty')).toBeLessThan(
      bloatedAfterAllMeta.unlockedCardIds.indexOf('chassis-charge-capacitor'),
    );
    expect(bloatedAfterAllMeta.unlockedCardIds.indexOf('chassis-charge-capacitor')).toBeLessThan(
      bloatedAfterAllMeta.unlockedCardIds.indexOf('bloated-extra-card-000'),
    );

    // 3. Unknown/bogus/prototype strings still yield repaired_corrupt with onboarding.completed === false
    for (const invalidCards of [
      ['corrupt'],
      ['bogus'],
      ['old-removed-card'],
      ['constructor', 'toString'],
    ]) {
      const invalidStorage = createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({ unlockedCards: invalidCards }),
      });
      const res = loadMetaSave(invalidStorage);
      expect(res.status).toBe('repaired_corrupt');
      expect(res.data.onboarding.completed).toBe(false);
      expect(res.data.unlockedCardIds).toEqual([...STARTER_CARD_IDS]);
    }
  });
});

describe('Audit #3: Multi-tab stale-state save overwrite protection', () => {
  it('1. stale Tab A onboarding progress write preserves Tab B Ash, turret/card/bonus unlocks, stats, and .bak', () => {
    const sharedStorage = createMemoryStorage();
    saveMetaSave(
      sharedStorage,
      migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        onboarding: {
          completed: false,
          aimed: false,
          shiftedThrottle: false,
          pickedCard: false,
        },
      }),
    );

    const tabA = new MetaProgressionStore(sharedStorage);
    const tabB = new MetaProgressionStore(sharedStorage);

    // Tab B plays a victory run (+183 Ash -> 283) & unlocks ridgebreaker (-80), cold-bore (-65), hull_reinforce (-15) -> 123 Ash
    const runB = tabB.settleRun({ outcome: 'victory', finalTide: 20, kills: 200 });
    expect(runB.totalAshEarned).toBe(183);
    expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(tabB.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
    expect(tabB.purchaseBonus('hull_reinforce').ok).toBe(true);

    const tabBFinal = tabB.getState();
    expect(tabBFinal.ash).toBe(123);
    expect(tabBFinal.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(tabBFinal.selectedTurretId).toBe('ridgebreaker');
    expect(tabBFinal.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(tabBFinal.bonusLevels.hull_reinforce).toBe(1);
    expect(tabBFinal.stats).toEqual({
      runsCompleted: 1,
      victories: 1,
      bestTide: 20,
      totalKills: 200,
    });
    expect(tabBFinal.onboarding.aimed).toBe(false);

    // Stale Tab A fires onboarding progress write (e.g. 9-second onboarding milestone)
    const afterOnboarding = tabA.markOnboardingProgress({ aimed: true });
    expect(afterOnboarding.ash).toBe(123);
    expect(afterOnboarding.totalAshEarned).toBe(tabBFinal.totalAshEarned);
    expect(afterOnboarding.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(afterOnboarding.selectedTurretId).toBe('ridgebreaker');
    expect(afterOnboarding.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(afterOnboarding.bonusLevels.hull_reinforce).toBe(1);
    expect(afterOnboarding.stats).toEqual(tabBFinal.stats);
    expect(afterOnboarding.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: false,
    });

    // Verify BOTH primary META_SAVE_KEY and .bak preserve Tab B's progress + Tab A's onboarding flag
    const primaryRaw = sharedStorage.getItem(META_SAVE_KEY);
    const backupRaw = sharedStorage.getItem(META_SAVE_BACKUP_KEY);
    expect(primaryRaw).not.toBeNull();
    expect(backupRaw).toBe(primaryRaw);

    const reloaded = loadMetaSave(sharedStorage);
    expect(reloaded.status).toBe('ok');
    expect(reloaded.data).toEqual(afterOnboarding);

    // Also verify stale Tab C completeOnboarding() preserves everything on disk
    const tabC = new MetaProgressionStore(sharedStorage);
    expect(tabB.purchaseBonus('cooling_manifold').ok).toBe(true); // -15 -> 108 Ash
    const afterComplete = tabC.completeOnboarding();
    expect(afterComplete.ash).toBe(108);
    expect(afterComplete.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(afterComplete.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(afterComplete.bonusLevels.hull_reinforce).toBe(1);
    expect(afterComplete.bonusLevels.cooling_manifold).toBe(1);
    expect(afterComplete.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });
    expect(sharedStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(sharedStorage.getItem(META_SAVE_KEY));
  });

  it('2. Tab B unlocks ridgebreaker (-80 Ash) then stale Tab A settles run (+30 Ash) preserving unlocks, real remaining Ash + 30, and combined runsCompleted', () => {
    const sharedStorage = createMemoryStorage();
    saveMetaSave(
      sharedStorage,
      migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        stats: { runsCompleted: 1, victories: 0, bestTide: 5, totalKills: 100 },
      }),
    );

    const tabA = new MetaProgressionStore(sharedStorage);
    const tabB = new MetaProgressionStore(sharedStorage);

    // Tab B unlocks ridgebreaker (-80 Ash -> 20 Ash remaining)
    const buyB = tabB.purchaseTurret('ridgebreaker');
    expect(buyB.ok).toBe(true);
    expect(buyB.newAshBalance).toBe(20);

    // Stale Tab A finishes a run earning +30 Ash (Tide 7 defeat: 6*4+4=28 tideAsh + floor(50*0.04)=2 killAsh = 30)
    const settleA = tabA.settleRun({ outcome: 'defeat', finalTide: 7, kills: 50 });
    expect(settleA.totalAshEarned).toBe(30);
    expect(settleA.previousAsh).toBe(20);
    expect(settleA.newAshBalance).toBe(50);

    const primaryRaw = sharedStorage.getItem(META_SAVE_KEY);
    const backupRaw = sharedStorage.getItem(META_SAVE_BACKUP_KEY);
    expect(primaryRaw).not.toBeNull();
    expect(backupRaw).toBe(primaryRaw);

    const disk = loadMetaSave(sharedStorage);
    expect(disk.status).toBe('ok');
    expect(disk.data.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(disk.data.selectedTurretId).toBe('ridgebreaker');
    expect(disk.data.ash).toBe(50);
    expect(disk.data.totalAshEarned).toBe(130);
    expect(disk.data.stats).toEqual({
      runsCompleted: 2,
      victories: 0,
      bestTide: 7,
      totalKills: 150,
    });

    // Also verify concurrent settleRun from Tab B (+50 Ash, Tide 8) then stale Tab A (+34 Ash, Tide 6) combines both runs cleanly
    const settleB = tabB.settleRun({ outcome: 'defeat', finalTide: 8, kills: 454 }); // +50 -> 100 Ash, runsCompleted: 3
    expect(settleB.totalAshEarned).toBe(50);
    expect(settleB.newAshBalance).toBe(100);

    const settleA2 = tabA.settleRun({ outcome: 'defeat', finalTide: 6, kills: 250 }); // +34 -> 134 Ash, runsCompleted: 4
    expect(settleA2.totalAshEarned).toBe(34);
    expect(settleA2.previousAsh).toBe(100);
    expect(settleA2.newAshBalance).toBe(134);
    expect(settleA2.isNewBestTide).toBe(false);
    expect(settleA2.newBestTide).toBe(8);

    const combinedDisk = loadMetaSave(sharedStorage).data;
    expect(combinedDisk.ash).toBe(134);
    expect(combinedDisk.stats).toEqual({
      runsCompleted: 4,
      victories: 0,
      bestTide: 8,
      totalKills: 150 + 454 + 250,
    });
  });

  it('3. Tab B already unlocked ridgebreaker/card/maxed bonus -> stale Tab A returns already_unlocked/max_level with zero double-charge and zero disk overwrite', () => {
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 200,
        totalAshEarned: 200,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        bonusLevels: {
          hull_reinforce: 4,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      }),
    );

    let setItemCalls = 0;
    const trackedStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        setItemCalls += 1;
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const tabA = new MetaProgressionStore(trackedStorage);
    const tabB = new MetaProgressionStore(trackedStorage);

    // Tab B unlocks ridgebreaker (-80 -> 120) and cold-bore (-65 -> 55)
    expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(tabB.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
    const snapshotAfterB = backing.getItem(META_SAVE_KEY);
    const backupAfterB = backing.getItem(META_SAVE_BACKUP_KEY);

    setItemCalls = 0;
    const tabANotifications: number[] = [];
    tabA.subscribe((st) => {
      tabANotifications.push(st.ash);
    });

    // Stale Tab A tries to buy ridgebreaker again -> already_unlocked, zero charge, zero writes
    const dupTurret = tabA.purchaseTurret('ridgebreaker');
    expect(dupTurret.ok).toBe(false);
    expect(dupTurret.reason).toBe('already_unlocked');
    expect(dupTurret.costSpent).toBe(0);
    expect(dupTurret.newAshBalance).toBe(55);
    expect(setItemCalls).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe(snapshotAfterB);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backupAfterB);
    expect(tabANotifications).toEqual([55]);

    // Stale Tab A tries to buy cold-bore again -> already_unlocked, zero charge, zero writes
    const dupCard = tabA.purchaseCard('chassis-cold-bore-chamber');
    expect(dupCard.ok).toBe(false);
    expect(dupCard.reason).toBe('already_unlocked');
    expect(dupCard.costSpent).toBe(0);
    expect(dupCard.newAshBalance).toBe(55);
    expect(setItemCalls).toBe(0);

    // Stale Tab A selects turret newly unlocked by Tab B (after Tab B switches back to ashrain)
    expect(tabB.selectTurret('ashrain').ok).toBe(true);
    const selectRes = tabA.selectTurret('ridgebreaker');
    expect(selectRes.ok).toBe(true);
    expect(loadMetaSave(backing).data.selectedTurretId).toBe('ridgebreaker');
    expect(loadMetaSave(backing).data.ash).toBe(55);
    expect(loadMetaSave(backing).data.unlockedCardIds).toContain('chassis-cold-bore-chamber');

    // Tab B maxes hull_reinforce (Lv.4 -> Lv.5, cost 260 -> 240 Ash left); stale Tab D trying to buy hull_reinforce gets max_level
    const bonusStorage = createMemoryStorage();
    saveMetaSave(
      bonusStorage,
      migrateAndSanitizeMetaSave({
        ash: 500,
        bonusLevels: {
          hull_reinforce: 4,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      }),
    );
    const tabD = new MetaProgressionStore(bonusStorage);
    const tabE = new MetaProgressionStore(bonusStorage);
    expect(tabE.purchaseBonus('hull_reinforce').ok).toBe(true); // Lv.5 maxed, ash = 240
    const dupBonus = tabD.purchaseBonus('hull_reinforce');
    expect(dupBonus.ok).toBe(false);
    expect(dupBonus.reason).toBe('max_level');
    expect(dupBonus.costSpent).toBe(0);
    expect(dupBonus.newAshBalance).toBe(240);
    expect(loadMetaSave(bonusStorage).data.ash).toBe(240);
  });

  it('4. Tab B spends Ash leaving insufficient balance -> stale Tab A purchaseTurret(mawbore)/purchaseCard/purchaseBonus fails with insufficient_ash and preserves Tab B unlocks', () => {
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 140,
        totalAshEarned: 140,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
      }),
    );

    let setItemCalls = 0;
    const trackedStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        setItemCalls += 1;
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const tabA = new MetaProgressionStore(trackedStorage);
    const tabB = new MetaProgressionStore(trackedStorage);

    // Tab B buys ridgebreaker (-80 Ash -> 60 Ash left; mawbore costs 120, recoil-bulwark costs 75)
    expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(tabB.getState().ash).toBe(60);
    const primaryAfterB = backing.getItem(META_SAVE_KEY);
    const backupAfterB = backing.getItem(META_SAVE_BACKUP_KEY);

    setItemCalls = 0;
    const buyMawbore = tabA.purchaseTurret('mawbore');
    expect(buyMawbore.ok).toBe(false);
    expect(buyMawbore.reason).toBe('insufficient_ash');
    expect(buyMawbore.costSpent).toBe(0);
    expect(buyMawbore.newAshBalance).toBe(60);
    expect(setItemCalls).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe(primaryAfterB);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backupAfterB);

    const buyCard = tabA.purchaseCard('survival-recoil-bulwark'); // cost 75 > 60
    expect(buyCard.ok).toBe(false);
    expect(buyCard.reason).toBe('insufficient_ash');
    expect(setItemCalls).toBe(0);

    // Tab B spends another 50 on hull_reinforce (-15) + cooling_manifold (-15) + ash_salvage (-20) -> 10 Ash left (< 17 barrel_calibration)
    expect(tabB.purchaseBonus('hull_reinforce').ok).toBe(true);
    expect(tabB.purchaseBonus('cooling_manifold').ok).toBe(true);
    expect(tabB.purchaseBonus('ash_salvage').ok).toBe(true);
    const primaryAfterBonus = backing.getItem(META_SAVE_KEY);
    setItemCalls = 0;
    const buyBonus = tabA.purchaseBonus('barrel_calibration'); // cost 17 > 10
    expect(buyBonus.ok).toBe(false);
    expect(buyBonus.reason).toBe('insufficient_ash');
    expect(buyBonus.newAshBalance).toBe(10);
    expect(setItemCalls).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe(primaryAfterBonus);

    const reloaded = loadMetaSave(backing).data;
    expect(reloaded.ash).toBe(10);
    expect(reloaded.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(reloaded.bonusLevels.hull_reinforce).toBe(1);
    expect(reloaded.bonusLevels.cooling_manifold).toBe(1);
    expect(reloaded.bonusLevels.ash_salvage).toBe(1);
    expect(reloaded.bonusLevels.barrel_calibration).toBe(0);
  });

  it('5. Tab B writes future-schema v99 save -> stale Tab A markOnboardingProgress/settleRun never downgrades or overwrites v99 or future.bak', () => {
    const futurePayload = {
      schemaVersion: 99,
      ash: 999,
      totalAshEarned: 2500,
      selectedTurretId: 'cinderlob',
      unlockedTurretIds: ['ashrain', 'cinderlob'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'v99-quantum-card'],
      bonusLevels: { hull_reinforce: 3, barrel_calibration: 2, cooling_manifold: 2, ash_salvage: 4 },
      stats: { runsCompleted: 12, victories: 5, bestTide: 20, totalKills: 3200 },
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      futureRelics: ['sun-core', 'void-lens'],
    };
    const futureEnvStr = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    });
    const archivedV100Payload = {
      ...futurePayload,
      schemaVersion: 100,
      futureRelics: ['v100-crown'],
    };
    const archivedV100Str = JSON.stringify({
      v: 100,
      checksum: computeMetaChecksum(archivedV100Payload),
      payload: archivedV100Payload,
    });

    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 100,
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    let setItemCalls = 0;
    const trackedStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        setItemCalls += 1;
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const tabA = new MetaProgressionStore(trackedStorage);
    expect(tabA.getState().ash).toBe(100);

    // External Tab B (running newer client v99) writes v99 save & existing future.bak
    backing.setItem(META_SAVE_KEY, futureEnvStr);
    backing.setItem(META_SAVE_BACKUP_KEY, futureEnvStr);
    backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, archivedV100Str);
    setItemCalls = 0;

    // Tab A fires markOnboardingProgress -> MUST NOT overwrite v99 primary, .bak, or future.bak!
    tabA.markOnboardingProgress({ aimed: true });
    expect(setItemCalls).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe(futureEnvStr);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(futureEnvStr);
    expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(archivedV100Str);
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().primarySaved).toBe(false);
    expect(tabA.getLastSaveResult().error).toContain('future_version');

    // Follow-up mutations on Tab A (another onboarding step + settleRun) ALSO remain guarded with zero writes!
    tabA.markOnboardingProgress({ shiftedThrottle: true });
    tabA.settleRun({ outcome: 'defeat', finalTide: 1, kills: 1 });
    expect(setItemCalls).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe(futureEnvStr);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(futureEnvStr);
    expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(archivedV100Str);
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().error).toContain('future_version');
  });

  it('6. explicit syncFromStorage() syncs external writes, bumps revision, notifies subscribers, uses O(1) no-op fast path, and resists null/corrupt/SecurityError + mergeMonotonicMetaSave invariants', () => {
    const backing = createMemoryStorage();
    let getPrimaryCalls = 0;
    let getBackupCalls = 0;
    let setItemCalls = 0;
    let throwSecurityOnGet = false;

    const spyStorage: StorageLike = {
      getItem: (k) => {
        if (throwSecurityOnGet) {
          throw new DOMException('Blocked storage read', 'SecurityError');
        }
        if (k === META_SAVE_KEY) {
          getPrimaryCalls += 1;
        } else if (k === META_SAVE_BACKUP_KEY) {
          getBackupCalls += 1;
        }
        return backing.getItem(k);
      },
      setItem: (k, v) => {
        setItemCalls += 1;
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const tabA = new MetaProgressionStore(spyStorage);
    const tabB = new MetaProgressionStore(backing);

    const observed: Array<{ readonly ash: number; readonly rev: number; readonly turrets: readonly TurretId[] }> = [];
    tabA.subscribe((st) => {
      observed.push({ ash: st.ash, rev: tabA.revision, turrets: st.unlockedTurretIds });
    });

    const initialRev = tabA.revision;
    getPrimaryCalls = 0;
    getBackupCalls = 0;
    setItemCalls = 0;

    // Steady-state no-op: returns false, O(1) single primary + backup raw getItem, zero JSON.parse, zero writes, zero notifications
    const parseSpy6 = vi.spyOn(JSON, 'parse');
    try {
      expect(tabA.syncFromStorage()).toBe(false);
      expect(tabA.revision).toBe(initialRev);
      expect(observed).toEqual([]);
      expect(getPrimaryCalls).toBe(1);
      expect(getBackupCalls).toBe(1);
      expect(parseSpy6).not.toHaveBeenCalled();
      expect(setItemCalls).toBe(0);
    } finally {
      parseSpy6.mockRestore();
    }

    // Tab B settles a run & buys ridgebreaker
    tabB.settleRun({ outcome: 'victory', finalTide: 20, kills: 200 }); // 183 Ash
    tabB.purchaseTurret('ridgebreaker'); // 103 Ash

    // Explicit syncFromStorage() pulls Tab B's changes, bumps revision, notifies subscribers, zero disk writes
    setItemCalls = 0;
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.revision).toBe(initialRev + 1);
    expect(tabA.getRevision()).toBe(initialRev + 1);
    expect(tabA.getState().ash).toBe(103);
    expect(tabA.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(tabA.getState().selectedTurretId).toBe('ridgebreaker');
    expect(tabA.getLoadStatus()).toBe('ok');
    expect(setItemCalls).toBe(0);
    expect(observed).toEqual([
      { ash: 103, rev: initialRev + 1, turrets: ['ashrain', 'ridgebreaker'] },
    ]);

    // Repeated syncFromStorage() calls return false with zero churn and O(1) primary+backup raw pair check (0 JSON.parse)
    getPrimaryCalls = 0;
    getBackupCalls = 0;
    const parseSpy6Repeat = vi.spyOn(JSON, 'parse');
    try {
      expect(tabA.syncFromStorage()).toBe(false);
      expect(tabA.syncFromStorage()).toBe(false);
      expect(tabA.revision).toBe(initialRev + 1);
      expect(observed.length).toBe(1);
      expect(getPrimaryCalls).toBe(2);
      expect(getBackupCalls).toBe(2);
      expect(parseSpy6Repeat).not.toHaveBeenCalled();
      expect(setItemCalls).toBe(0);
    } finally {
      parseSpy6Repeat.mockRestore();
    }

    // External storage cleared -> returns false and keeps valid in-memory state safe
    backing.removeItem(META_SAVE_KEY);
    backing.removeItem(META_SAVE_BACKUP_KEY);
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getState().ash).toBe(103);
    expect(tabA.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);

    // External storage corrupted (both primary & .bak) -> returns false, keeps valid in-memory state safe, zero writes
    backing.setItem(META_SAVE_KEY, '{corrupt-primary');
    backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getState().ash).toBe(103);
    expect(setItemCalls).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe('{corrupt-primary');

    // External primary-only corruption with newer valid Tab B .bak -> recovers .bak into memory with zero writes
    const newerBackupSave = migrateAndSanitizeMetaSave({
      ...tabB.getState(),
      ash: 250,
      totalAshEarned: 330,
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
      selectedTurretId: 'mawbore',
    });
    backing.setItem(META_SAVE_KEY, '{truncated-mid-write');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(newerBackupSave)));
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(250);
    expect(tabA.getState().selectedTurretId).toBe('mawbore');
    expect(tabA.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker', 'mawbore']);
    expect(setItemCalls).toBe(0);

    // External SecurityError -> never throws, returns false, preserves in-memory state
    throwSecurityOnGet = true;
    expect(() => tabA.syncFromStorage()).not.toThrow();
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getState().ash).toBe(250);
    throwSecurityOnGet = false;

    // Null storage store -> syncFromStorage() returns false immediately
    const nullStore = new MetaProgressionStore(null);
    expect(nullStore.syncFromStorage()).toBe(false);

    // Pure mergeMonotonicMetaSave invariants: external.ash wins (no Ash duplication), monotonic union for unlocks/bonuses/stats/onboarding
    const external = migrateAndSanitizeMetaSave({
      ash: 20,
      totalAshEarned: 100,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
      bonusLevels: { hull_reinforce: 2, barrel_calibration: 0, cooling_manifold: 1, ash_salvage: 0 },
      stats: { runsCompleted: 3, victories: 1, bestTide: 14, totalKills: 400 },
      onboarding: { completed: false, aimed: false, shiftedThrottle: true, pickedCard: false },
    });
    const local = migrateAndSanitizeMetaSave({
      ash: 100,
      totalAshEarned: 120,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain', 'mawbore'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'tide-glass-bounty'],
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 2, cooling_manifold: 0, ash_salvage: 1 },
      stats: { runsCompleted: 2, victories: 2, bestTide: 18, totalKills: 350 },
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    const merged = mergeMonotonicMetaSave(external, local);
    expect(merged.ash).toBe(20); // Authoritative external balance — never duplicates spent Ash
    expect(merged.totalAshEarned).toBe(120);
    expect(merged.selectedTurretId).toBe('ridgebreaker');
    expect(merged.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker', 'mawbore']);
    expect(merged.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(merged.unlockedCardIds).toContain('tide-glass-bounty');
    expect(merged.bonusLevels).toEqual({
      hull_reinforce: 2,
      barrel_calibration: 2,
      cooling_manifold: 1,
      ash_salvage: 1,
    });
    expect(merged.stats).toEqual({
      runsCompleted: 3,
      victories: 2,
      bestTide: 18,
      totalKills: 400,
    });
    expect(merged.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: false,
    });
  });

  it('7. [Red-Team Blocker #1A] Unsaved purchases under QuotaExceededError / transient SecurityError NEVER duplicate Ash or grant free unlocks on later multi-tab sync', () => {
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 150,
        totalAshEarned: 150,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );

    let failPrimaryWrite = false;
    let throwSecurityOnce = false;
    const tabAStorage: StorageLike = {
      getItem(key: string): string | null {
        if (throwSecurityOnce) {
          throwSecurityOnce = false;
          const err = new Error('SecurityError');
          err.name = 'SecurityError';
          throw err;
        }
        return backing.getItem(key);
      },
      setItem(key: string, value: string): void {
        if (failPrimaryWrite) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        backing.setItem(key, value);
      },
      removeItem(key: string): void {
        backing.removeItem(key);
      },
    };

    const tabA = new MetaProgressionStore(tabAStorage);
    const tabB = new MetaProgressionStore(backing);

    // Subcase A1: Tab A buys mawbore (-120) under QuotaExceededError (still failing on Tab A); Tab B only marks onboarding.
    // Syncing Tab A replays purchase cleanly: ash=30 + mawbore + aimed=true (ZERO 120-Ash duplication!)
    failPrimaryWrite = true;
    const buyMawbore = tabA.purchaseTurret('mawbore');
    expect(buyMawbore.ok).toBe(true);
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getState().ash).toBe(30);

    tabB.markOnboardingProgress({ aimed: true });
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(30);
    expect(tabA.getState().unlockedTurretIds).toEqual(['ashrain', 'mawbore']);
    expect(tabA.getState().onboarding.aimed).toBe(true);

    // Subcase A2: Tab B now buys ridgebreaker (-80 -> disk ash=70). Tab A's still-uncommitted mawbore (120 > 70)
    // MUST be dropped on sync so Tab A NEVER gets mawbore for free or holds 270 value from 150 Ash!
    const buyRidgeB = tabB.purchaseTurret('ridgebreaker');
    expect(buyRidgeB.ok).toBe(true);
    expect(tabB.getState().ash).toBe(70);

    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(70);
    expect(tabA.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(tabA.getState().unlockedTurretIds).not.toContain('mawbore');

    // Quota clears on Tab A -> persisting another op writes clean conserved state (ash=70, only ridgebreaker)
    failPrimaryWrite = false;
    tabA.markOnboardingProgress({ shiftedThrottle: true });
    const persisted = loadMetaSave(backing).data;
    expect(persisted.ash).toBe(70);
    expect(persisted.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);

    // Subcase A3: Transient 1-shot SecurityError on card/bonus purchase followed by Tab B spending Ash -> zero free card/bonus
    throwSecurityOnce = true;
    const buyCard = tabA.purchaseCard('chassis-cold-bore-chamber'); // -65 -> mem ash=5
    expect(buyCard.ok).toBe(true);
    expect(tabA.getLastSaveResult().ok).toBe(false);

    // Tab B buys hull_reinforce Lv.1 (-15 -> disk ash=55, leaving < 65)
    expect(tabB.purchaseBonus('hull_reinforce').ok).toBe(true);
    expect(tabB.getState().ash).toBe(55);

    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(55);
    expect(tabA.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(tabA.getState().unlockedCardIds).not.toContain('chassis-cold-bore-chamber');
  });

  it('8. [Red-Team Blocker #1B] Unsaved settleRun under QuotaExceededError conserves BOTH Ash and concurrent run stats across multi-tab sync', () => {
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        stats: { runsCompleted: 1, victories: 0, bestTide: 5, totalKills: 100 },
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );

    let failWrite = true;
    const tabAStorage: StorageLike = {
      getItem: (key) => backing.getItem(key),
      setItem: (key, value) => {
        if (failWrite) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        backing.setItem(key, value);
      },
      removeItem: (key) => backing.removeItem(key),
    };

    const tabA = new MetaProgressionStore(tabAStorage);
    const tabB = new MetaProgressionStore(backing);

    // Tab A settles a T20 victory under QuotaExceededError (unsaved local delta)
    const settA = tabA.settleRun({ outcome: 'victory', finalTide: 20, kills: 200 });
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(settA.totalAshEarned).toBeGreaterThan(100);
    expect(tabA.getState().ash).toBe(100 + settA.totalAshEarned);

    // Tab B settles a separate run (+kills, +1 run, +ashB) while Tab A's quota is still full
    const settB = tabB.settleRun({ outcome: 'defeat', finalTide: 8, kills: 150 });
    expect(tabB.getState().ash).toBe(100 + settB.totalAshEarned);

    // Tab A syncs -> replays its unsaved settle_run delta onto Tab B's committed save with ZERO loss!
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(100 + settB.totalAshEarned + settA.totalAshEarned);
    expect(tabA.getState().totalAshEarned).toBe(100 + settB.totalAshEarned + settA.totalAshEarned);
    expect(tabA.getState().stats.runsCompleted).toBe(3); // 1 base + 1 Tab B + 1 Tab A
    expect(tabA.getState().stats.victories).toBe(1);
    expect(tabA.getState().stats.bestTide).toBe(20);
    expect(tabA.getState().stats.totalKills).toBe(100 + 150 + 200);

    // A second external write (Tab B onboarding) before Tab A flushes must NOT double-count Tab A's pending settle_run!
    tabB.markOnboardingProgress({ aimed: true });
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(100 + settB.totalAshEarned + settA.totalAshEarned);
    expect(tabA.getState().stats.runsCompleted).toBe(3);
    expect(tabA.getState().stats.totalKills).toBe(450);

    // Quota clears -> next write from Tab A flushes combined state cleanly to primary & .bak
    failWrite = false;
    tabA.markOnboardingProgress({ shiftedThrottle: true });
    expect(tabA.getLastSaveResult().ok).toBe(true);
    const persisted = loadMetaSave(backing).data;
    expect(persisted.ash).toBe(100 + settB.totalAshEarned + settA.totalAshEarned);
    expect(persisted.stats.runsCompleted).toBe(3);
    expect(persisted.stats.totalKills).toBe(450);
    expect(persisted.onboarding.aimed).toBe(true);
    expect(persisted.onboarding.shiftedThrottle).toBe(true);
  });

  it('9. [Red-Team Nits] externalFutureVersion clears on downgrade/clear, external v0/v1 syncs cleanly, merge preserves canonical CARD_BY_ID under saturation, and .bak-only quota failure keeps O(1) steady state', () => {
    // 1. externalFutureVersion clears cleanly when disk later downgrades back to v2 or is cleared
    const storage = createMemoryStorage();
    saveMetaSave(
      storage,
      migrateAndSanitizeMetaSave({
        ash: 100,
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    const tabA = new MetaProgressionStore(storage);

    const v99Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 999, unlockedTurretIds: ['ashrain'] }),
      schemaVersion: 99,
    };
    const v99Raw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });
    storage.setItem(META_SAVE_KEY, v99Raw);
    tabA.markOnboardingProgress({ aimed: true });
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().error).toContain('future_version_conflict');
    expect(storage.getItem(META_SAVE_KEY)).toBe(v99Raw);

    // External downgrade back to valid v2 -> clears guard, replays pending aimed, and resumes persistence cleanly!
    saveMetaSave(
      storage,
      migrateAndSanitizeMetaSave({
        ash: 140,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getLastSaveResult().ok).toBe(true);
    expect(tabA.getState().ash).toBe(140);
    expect(tabA.getState().onboarding.aimed).toBe(true);
    tabA.markOnboardingProgress({ shiftedThrottle: true });
    expect(tabA.getLastSaveResult().ok).toBe(true);
    expect(loadMetaSave(storage).data.onboarding.shiftedThrottle).toBe(true);

    // External v99 followed by external storage clear -> also clears externalFutureVersion guard and resumes writes!
    storage.setItem(META_SAVE_KEY, v99Raw);
    storage.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getLastSaveResult().error).toContain('future_version_conflict');
    storage.removeItem(META_SAVE_KEY);
    storage.removeItem(META_SAVE_BACKUP_KEY);
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getLastSaveResult().ok).toBe(true);
    tabA.markOnboardingProgress({ pickedCard: true });
    expect(tabA.getLastSaveResult().ok).toBe(true);
    expect(loadMetaSave(storage).data.onboarding.completed).toBe(true);

    // 2. External legacy v1 checksummed envelope & un-enveloped v0 save sync cleanly via migrate path
    const v1Payload = {
      schemaVersion: 1,
      ash: 180,
      totalAshEarned: 180,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 2, victories: 0, bestTide: 7, totalKills: 90 },
    };
    storage.setItem(
      META_SAVE_KEY,
      JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      }),
    );
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(180);
    expect(tabA.getState().bonusLevels.hull_reinforce).toBe(1);

    storage.removeItem(META_SAVE_BACKUP_KEY);
    storage.setItem(
      META_SAVE_KEY,
      JSON.stringify({
        ash: 220,
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        selectedTurretId: 'mawbore',
        stats: { runsCompleted: 4, bestTide: 12 },
      }),
    );
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(220);
    expect(tabA.getState().unlockedTurretIds).toContain('mawbore');

    // 3. mergeMonotonicMetaSave preserves canonical CARD_BY_ID cards over filler extra cards under MAX_UNLOCKED_CARDS (256) saturation
    const fillerCards = Array.from({ length: 256 }, (_, idx) => `future-mod-card-${idx}`);
    const saturatedExternal = migrateAndSanitizeMetaSave({
      ash: 50,
      unlockedCardIds: fillerCards,
    });
    const localWithCanonical = migrateAndSanitizeMetaSave({
      ash: 50,
      unlockedCardIds: [...STARTER_CARD_IDS, 'tide-glass-bounty'],
    });
    const mergedCards = mergeMonotonicMetaSave(saturatedExternal, localWithCanonical);
    expect(mergedCards.unlockedCardIds.length).toBeLessThanOrEqual(256);
    expect(mergedCards.unlockedCardIds).toContain('tide-glass-bounty');

    // 4. Primary succeeds while .bak hits QuotaExceededError -> lastSyncedRaw & lastSyncedBackupRaw stay in sync with disk so subsequent syncFromStorage() stays O(1) with 0 JSON.parse
    const bakFailBacking = createMemoryStorage();
    let getPrimaryCount = 0;
    let getBakCount = 0;
    const bakFailStorage: StorageLike = {
      getItem(key: string): string | null {
        if (key === META_SAVE_KEY) getPrimaryCount += 1;
        if (key === META_SAVE_BACKUP_KEY) getBakCount += 1;
        return bakFailBacking.getItem(key);
      },
      setItem(key: string, value: string): void {
        if (key === META_SAVE_BACKUP_KEY) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        bakFailBacking.setItem(key, value);
      },
      removeItem: (key) => bakFailBacking.removeItem(key),
    };
    const partialStore = new MetaProgressionStore(bakFailStorage);
    partialStore.settleRun({ outcome: 'defeat', finalTide: 3, kills: 20 });
    expect(partialStore.getLastSaveResult().ok).toBe(false);
    expect(partialStore.getLastSaveResult().primarySaved).toBe(true);
    expect(partialStore.getLastSaveResult().backupSaved).toBe(false);
    getPrimaryCount = 0;
    getBakCount = 0;
    const parseSpy9 = vi.spyOn(JSON, 'parse');
    try {
      expect(partialStore.syncFromStorage()).toBe(false);
      expect(getPrimaryCount).toBe(1);
      expect(getBakCount).toBe(1);
      expect(parseSpy9).not.toHaveBeenCalled();
    } finally {
      parseSpy9.mockRestore();
    }
  });

  it('10. [Red-Team R2 Blocker] Coalesces settle_run across select_turret/onboarding and dropped purchase_* barriers so pendingMutations stays strictly bounded', () => {
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );

    let failWrite = true;
    const quotaStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (failWrite) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const tabA = new MetaProgressionStore(quotaStorage);
    const tabB = new MetaProgressionStore(backing);
    const getPendingCount = (): number =>
      (tabA as unknown as { pendingMutations: readonly unknown[] }).pendingMutations.length;

    // 1. Alternating 40x settleRun + selectTurret under persistent QuotaExceededError -> strictly O(1) bounded (<= 2 ops)
    let expectedAddedAsh = 0;
    for (let i = 0; i < 40; i += 1) {
      const sett = tabA.settleRun({ outcome: 'defeat', finalTide: 3, kills: 10 });
      expectedAddedAsh += sett.totalAshEarned;
      tabA.selectTurret(i % 2 === 0 ? 'ridgebreaker' : 'ashrain');
    }
    expect(getPendingCount()).toBeLessThanOrEqual(2);

    // Tab B marks onboarding; Tab A syncs -> exact conserved Ash, 40 runs, 400 kills, latest turret ('ashrain')
    tabB.markOnboardingProgress({ aimed: true });
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(100 + expectedAddedAsh);
    expect(tabA.getState().stats.runsCompleted).toBe(40);
    expect(tabA.getState().stats.totalKills).toBe(400);
    expect(tabA.getState().selectedTurretId).toBe('ashrain');
    expect(tabA.getState().onboarding.aimed).toBe(true);
    expect(getPendingCount()).toBeLessThanOrEqual(2);

    // 2. settle_run -> purchase_turret('mawbore') -> settle_run, then Tab B already unlocks mawbore ->
    //    dropped purchase barrier re-coalesces both settle_runs into a single entry during replay!
    const buyMawboreA = tabA.purchaseTurret('mawbore');
    expect(buyMawboreA.ok).toBe(true);
    const extraSett = tabA.settleRun({ outcome: 'defeat', finalTide: 4, kills: 15 });
    expectedAddedAsh += extraSett.totalAshEarned;
    // Before sync: [settle_run(40), purchase_turret('mawbore'), settle_run(1)] = 3 ops (strictly bounded)
    expect(getPendingCount()).toBe(3);

    // Tab B earns Ash and unlocks mawbore on disk; Tab A syncs -> purchase_turret('mawbore') drops as already_unlocked
    // and both settle_runs re-coalesce cleanly to 1 entry!
    const settB = tabB.settleRun({ outcome: 'victory', finalTide: 20, kills: 100 });
    expect(tabB.purchaseTurret('mawbore').ok).toBe(true);
    const diskAshB = tabB.getState().ash;

    expect(tabA.syncFromStorage()).toBe(true);
    expect(getPendingCount()).toBe(1);
    expect(tabA.getState().unlockedTurretIds).toContain('mawbore');
    expect(tabA.getState().ash).toBe(diskAshB + expectedAddedAsh);
    expect(tabA.getState().stats.runsCompleted).toBe(42); // 1 Tab B + 41 Tab A
    expect(tabA.getState().stats.totalKills).toBe(100 + 400 + 15);
    expect(settB.totalAshEarned).toBeGreaterThan(0);

    // Flush after quota clears -> pendingMutations empties cleanly to 0
    failWrite = false;
    tabA.markOnboardingProgress({ shiftedThrottle: true });
    expect(tabA.getLastSaveResult().ok).toBe(true);
    expect(getPendingCount()).toBe(0);
    expect(loadMetaSave(backing).data.ash).toBe(diskAshB + expectedAddedAsh);
  });

  it('11. [Audit Defect #4] future_version_conflict enter & clear (empty / equal v2 / early-return mutations) bump revision and notify subscribers while keeping O(1) steady-state no-op', () => {
    const backing = createMemoryStorage();
    let getPrimaryCalls = 0;
    let getBackupCalls = 0;
    const spyStorage: StorageLike = {
      getItem: (key) => {
        if (key === META_SAVE_KEY) {
          getPrimaryCalls += 1;
        } else if (key === META_SAVE_BACKUP_KEY) {
          getBackupCalls += 1;
        }
        return backing.getItem(key);
      },
      setItem: (key, value) => backing.setItem(key, value),
      removeItem: (key) => backing.removeItem(key),
    };

    const initialSave = migrateAndSanitizeMetaSave({
      ash: 10,
      totalAshEarned: 10,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      bonusLevels: { hull_reinforce: 5, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    saveMetaSave(backing, initialSave);

    const tabA = new MetaProgressionStore(spyStorage);
    expect(tabA.getLastSaveResult().ok).toBe(true);

    const observed: Array<{ readonly rev: number; readonly saveOk: boolean; readonly error?: string }> = [];
    tabA.subscribe(() => {
      const res = tabA.getLastSaveResult();
      observed.push({ rev: tabA.revision, saveOk: res.ok, error: res.error });
    });

    const v99Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 999, unlockedTurretIds: ['ashrain'] }),
      schemaVersion: 99,
    };
    const v99Raw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });

    // 1. Tab B writes v99 -> syncFromStorage() returns false, flips lastSaveResult.ok to false,
    //    increments revision, and notifies subscribers immediately
    const rev0 = tabA.revision;
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().error).toContain('future_version_conflict');
    expect(tabA.revision).toBe(rev0 + 1);
    expect(observed.length).toBe(1);
    expect(observed[0]).toMatchObject({ rev: rev0 + 1, saveOk: false });
    expect(observed[0]!.error).toContain('future_version_conflict');

    // 2. Repeated steady-state syncFromStorage() while v99 is unchanged -> O(1) fast path:
    //    0 revision bumps, 0 subscriber calls, 1 primary + 1 backup raw getItem per call, 0 JSON.parse
    getPrimaryCalls = 0;
    getBackupCalls = 0;
    const parseSpy11 = vi.spyOn(JSON, 'parse');
    try {
      expect(tabA.syncFromStorage()).toBe(false);
      expect(tabA.syncFromStorage()).toBe(false);
      expect(tabA.revision).toBe(rev0 + 1);
      expect(observed.length).toBe(1);
      expect(getPrimaryCalls).toBe(2);
      expect(getBackupCalls).toBe(2);
      expect(parseSpy11).not.toHaveBeenCalled();
    } finally {
      parseSpy11.mockRestore();
    }

    // 3. Tab B clears storage (case 'empty') -> syncFromStorage() returns false, restores
    //    lastSaveResult.ok === true, increments revision, and notifies subscribers
    backing.removeItem(META_SAVE_KEY);
    backing.removeItem(META_SAVE_BACKUP_KEY);
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getLastSaveResult().ok).toBe(true);
    expect(tabA.revision).toBe(rev0 + 2);
    expect(observed.length).toBe(2);
    expect(observed[1]).toEqual({ rev: rev0 + 2, saveOk: true, error: undefined });

    // Steady-state empty fast path -> 0 bumps, 0 calls
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.revision).toBe(rev0 + 2);
    expect(observed.length).toBe(2);

    // 4. Tab B writes v99 again, then writes an equal v2 save matching tabA.getState()
    //    (areMetaSavesEqual === true) -> syncFromStorage() returns false on both transitions,
    //    updates lastSaveResult.ok, increments revision, and invokes subscribers on both!
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.revision).toBe(rev0 + 3);
    expect(observed.length).toBe(3);
    expect(observed[2]!.saveOk).toBe(false);

    saveMetaSave(backing, tabA.getState());
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getLastSaveResult().ok).toBe(true);
    expect(tabA.revision).toBe(rev0 + 4);
    expect(observed.length).toBe(4);
    expect(observed[3]).toEqual({ rev: rev0 + 4, saveOk: true, error: undefined });

    // 5. Pending-mutation path (pendingMutations.length > 0) where replayed state equals local state
    //    when v99 clears back to v2 -> still notifies subscribers so save-failed warning clears
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    tabA.markOnboardingProgress({ shiftedThrottle: true }); // buffered under v99 -> rev0 + 5
    expect(tabA.getLastSaveResult().ok).toBe(false);
    const revAfterPending = tabA.revision;
    const obsAfterPending = observed.length;
    saveMetaSave(backing, initialSave); // base lacks shiftedThrottle, replay produces exact tabA.getState()
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getLastSaveResult().ok).toBe(true);
    expect(tabA.revision).toBe(revAfterPending + 1);
    expect(observed.length).toBe(obsAfterPending + 1);
    expect(observed[observed.length - 1]!.saveOk).toBe(true);

    // 6. Early-return mutation paths (selectTurret, purchaseTurret, purchaseCard, purchaseBonus,
    //    markOnboardingProgress) also bump revision & notify subscribers when saveStatusChanged === true
    const assertEarlyReturnSync = (action: () => void, expectedOk: boolean): void => {
      const beforeRev = tabA.revision;
      const beforeObs = observed.length;
      action();
      expect(tabA.getLastSaveResult().ok).toBe(expectedOk);
      expect(tabA.revision).toBe(beforeRev + 1);
      expect(observed.length).toBe(beforeObs + 1);
      expect(observed[observed.length - 1]!.saveOk).toBe(expectedOk);
    };

    // selectTurret no-op (already selected) enters v99 conflict; selectTurret not_unlocked clears via empty
    backing.setItem(META_SAVE_KEY, v99Raw);
    assertEarlyReturnSync(() => {
      expect(tabA.selectTurret('ashrain').ok).toBe(true);
    }, false);
    backing.removeItem(META_SAVE_KEY);
    backing.removeItem(META_SAVE_BACKUP_KEY);
    assertEarlyReturnSync(() => {
      expect(tabA.selectTurret('ridgebreaker')).toMatchObject({ ok: false, reason: 'not_unlocked' });
    }, true);

    // purchaseTurret already_unlocked enters v99; purchaseTurret insufficient_ash clears via equal v2
    backing.setItem(META_SAVE_KEY, v99Raw);
    assertEarlyReturnSync(() => {
      expect(tabA.purchaseTurret('ashrain')).toMatchObject({ ok: false, reason: 'already_unlocked' });
    }, false);
    saveMetaSave(backing, tabA.getState());
    assertEarlyReturnSync(() => {
      expect(tabA.purchaseTurret('ridgebreaker')).toMatchObject({ ok: false, reason: 'insufficient_ash' });
    }, true);

    // purchaseCard already_unlocked enters v99; purchaseCard insufficient_ash clears via empty
    backing.setItem(META_SAVE_KEY, v99Raw);
    assertEarlyReturnSync(() => {
      expect(tabA.purchaseCard(STARTER_CARD_IDS[0]!)).toMatchObject({ ok: false, reason: 'already_unlocked' });
    }, false);
    backing.removeItem(META_SAVE_KEY);
    backing.removeItem(META_SAVE_BACKUP_KEY);
    assertEarlyReturnSync(() => {
      expect(tabA.purchaseCard('chassis-cold-bore-chamber')).toMatchObject({
        ok: false,
        reason: 'insufficient_ash',
      });
    }, true);

    // purchaseBonus max_level enters v99; purchaseBonus insufficient_ash clears via equal v2
    backing.setItem(META_SAVE_KEY, v99Raw);
    assertEarlyReturnSync(() => {
      expect(tabA.purchaseBonus('hull_reinforce')).toMatchObject({ ok: false, reason: 'max_level' });
    }, false);
    saveMetaSave(backing, tabA.getState());
    assertEarlyReturnSync(() => {
      expect(tabA.purchaseBonus('barrel_calibration')).toMatchObject({
        ok: false,
        reason: 'insufficient_ash',
      });
    }, true);

    // markOnboardingProgress no-op enters v99 & clears via empty
    backing.setItem(META_SAVE_KEY, v99Raw);
    assertEarlyReturnSync(() => {
      tabA.markOnboardingProgress({ aimed: true });
    }, false);
    // Repeated steady-state early-return while v99 unchanged -> 0 bumps, 0 subscriber calls
    const revSteady = tabA.revision;
    const obsSteady = observed.length;
    tabA.markOnboardingProgress({ aimed: true });
    expect(tabA.selectTurret('ashrain').ok).toBe(true);
    expect(tabA.revision).toBe(revSteady);
    expect(observed.length).toBe(obsSteady);
    // Different future-schema payload while already in conflict (ok: false -> false) -> 0 spurious bumps
    const v100Payload = { ...v99Payload, schemaVersion: 100 };
    backing.setItem(
      META_SAVE_KEY,
      JSON.stringify({ v: 100, checksum: computeMetaChecksum(v100Payload), payload: v100Payload }),
    );
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getLastSaveResult().error).toContain('schema v100');
    expect(tabA.revision).toBe(revSteady);
    expect(observed.length).toBe(obsSteady);

    backing.removeItem(META_SAVE_KEY);
    backing.removeItem(META_SAVE_BACKUP_KEY);
    assertEarlyReturnSync(() => {
      tabA.markOnboardingProgress({ aimed: true });
    }, true);
  });

  it('12. [Wave-4 Finding #1] recognizes all Batch-1 expansion card IDs as canonical across isValidMetaCardId, legacy partial-save migration, and saturated-extra truncation protection', () => {
    // 1. isValidMetaCardId accepts all 10 Batch-1 expansion cards while rejecting unknown/prototype keys
    expect(isValidMetaCardId('chassis-gearshift-surge')).toBe(true);
    expect(isValidMetaCardId('ballistics-arc-pylon-beacon')).toBe(true);
    for (const expCard of EXPANSION_IMPLEMENTED_CARDS) {
      expect(isValidMetaCardId(expCard.id), `expected ${expCard.id} valid`).toBe(true);
    }
    expect(isValidMetaCardId('not-a-real-card')).toBe(false);
    expect(isValidMetaCardId('toString')).toBe(false);

    // 2. Un-enveloped legacy save whose only recognized field is a Batch-1 card ID migrates cleanly (not repaired_corrupt)
    const legacyStorage = createMemoryStorage();
    legacyStorage.setItem(
      META_SAVE_KEY,
      JSON.stringify({ unlockedCards: ['chassis-gearshift-surge'] }),
    );
    const loadedLegacy = loadMetaSave(legacyStorage);
    expect(loadedLegacy.status).toBe('migrated');
    expect(loadedLegacy.data.unlockedCardIds).toContain('chassis-gearshift-surge');

    // 3. Under MAX_UNLOCKED_CARDS unknown extras + all 10 non-meta base cards, Batch-1 expansion cards trailing at the end are STILL retained as canonical (no premature break / extra-cap truncation)
    const nonMetaBaseIds = IMPLEMENTED_UPGRADE_CARDS.map((c) => c.id).filter(
      (id) => !Object.prototype.hasOwnProperty.call(META_CARD_UNLOCK_BY_ID, id),
    );
    const saturatedExtras = Array.from({ length: 260 }, (_, i) => `future-mod-card-${i}`);
    const trailingExpansionIds = EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id);
    const migrated = migrateAndSanitizeMetaSave({
      unlockedCardIds: [
        ...META_CARD_UNLOCKS.map((entry) => entry.id),
        ...nonMetaBaseIds,
        ...saturatedExtras,
        ...trailingExpansionIds,
      ],
    });
    for (const expId of trailingExpansionIds) {
      expect(migrated.unlockedCardIds, `canonical ${expId} must survive saturation`).toContain(
        expId,
      );
    }
  });

  it('13. [R35-D4] Cross-tab backup key sync detects .bak-only updates (null/corrupt/un-enveloped primary), .bak-only v99 future_version_conflict enter & clear, pre-mutation .bak sync, and keeps O(1) zero-parse steady state', () => {
    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      const makeV2Raw = (overrides: Parameters<typeof migrateAndSanitizeMetaSave>[0]): string =>
        JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave(overrides)));

      const makeV99Raw = (ash: number): string => {
        const payload = {
          ...migrateAndSanitizeMetaSave({ ash, unlockedTurretIds: ['ashrain'] }),
          schemaVersion: 99,
          futureRelics: ['tide-prism'],
        };
        return JSON.stringify({
          v: 99,
          checksum: computeMetaChecksum(payload),
          payload,
        });
      };

      // 1. Fresh Tab A (primary === null, .bak === null) + Tab B writes valid v2 ONLY to .bak ->
      //    syncFromStorage() recovers Tab B's progress with 0 writes, bumps revision, notifies subscribers,
      //    and subsequent unchanged syncFromStorage() stays O(1) with 0 JSON.parse calls!
      const backing = createMemoryStorage();
      let getPrimaryCalls = 0;
      let getBackupCalls = 0;
      let setItemCalls = 0;
      let throwSecurityOnBackup = false;
      const spyStorage: StorageLike = {
        getItem(key: string): string | null {
          if (key === META_SAVE_KEY) {
            getPrimaryCalls += 1;
          } else if (key === META_SAVE_BACKUP_KEY) {
            getBackupCalls += 1;
            if (throwSecurityOnBackup) {
              throw new DOMException('Backup read denied', 'SecurityError');
            }
          }
          return backing.getItem(key);
        },
        setItem(key: string, value: string): void {
          setItemCalls += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };

      const tabA = new MetaProgressionStore(spyStorage);
      const observed: Array<{
        readonly ash: number;
        readonly rev: number;
        readonly saveOk: boolean;
        readonly error?: string;
      }> = [];
      tabA.subscribe((st) => {
        const res = tabA.getLastSaveResult();
        observed.push({ ash: st.ash, rev: tabA.revision, saveOk: res.ok, error: res.error });
      });

      const rev0 = tabA.revision;
      const bakV2First = makeV2Raw({
        ash: 310,
        totalAshEarned: 390,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
      });
      backing.setItem(META_SAVE_BACKUP_KEY, bakV2First); // primary remains null!
      setItemCalls = 0;

      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().ash).toBe(310);
      expect(tabA.getState().selectedTurretId).toBe('ridgebreaker');
      expect(tabA.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
      expect(tabA.getLoadStatus()).toBe('recovered_from_backup');
      expect(tabA.revision).toBe(rev0 + 1);
      expect(setItemCalls).toBe(0);
      expect(observed).toEqual([{ ash: 310, rev: rev0 + 1, saveOk: true, error: undefined }]);

      // Steady-state no-op when neither primary (null) nor .bak changed -> 1 primary + 1 backup read, 0 JSON.parse
      getPrimaryCalls = 0;
      getBackupCalls = 0;
      parseSpy.mockClear();
      expect(tabA.syncFromStorage()).toBe(false);
      expect(tabA.syncFromStorage()).toBe(false);
      expect(getPrimaryCalls).toBe(2);
      expect(getBackupCalls).toBe(2);
      expect(parseSpy).not.toHaveBeenCalled();
      expect(tabA.revision).toBe(rev0 + 1);
      expect(observed.length).toBe(1);

      // Second .bak-only update while primary STILL null -> detects rawBackup delta and syncs!
      const bakV2Second = makeV2Raw({
        ash: 460,
        totalAshEarned: 580,
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        selectedTurretId: 'mawbore',
      });
      backing.setItem(META_SAVE_BACKUP_KEY, bakV2Second);
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().ash).toBe(460);
      expect(tabA.getState().selectedTurretId).toBe('mawbore');
      expect(tabA.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker', 'mawbore']);
      expect(setItemCalls).toBe(0);

      // 2. Corrupt primary stays identical string while Tab B updates ONLY .bak ->
      //    syncFromStorage() AND pre-mutation sync both pick up the new .bak!
      backing.setItem(META_SAVE_KEY, '{corrupt-primary');
      expect(tabA.syncFromStorage()).toBe(false); // same data from bakV2Second, updates lastSyncedRaw='{corrupt-primary'
      const revBeforeCorruptBak = tabA.revision;
      const bakV2Third = makeV2Raw({
        ash: 520,
        totalAshEarned: 640,
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        selectedTurretId: 'mawbore',
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      });
      backing.setItem(META_SAVE_BACKUP_KEY, bakV2Third); // primary unchanged ('{corrupt-primary')
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().ash).toBe(520);
      expect(tabA.revision).toBe(revBeforeCorruptBak + 1);

      // Pre-mutation .bak sync: Tab B updates .bak again (unlocks cinderlob, ash 700) while primary stays '{corrupt-primary';
      // Tab A calls selectTurret('cinderlob') directly -> MUST sync .bak first so selectTurret succeeds!
      const bakV2Fourth = makeV2Raw({
        ash: 700,
        totalAshEarned: 900,
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'cinderlob'],
        selectedTurretId: 'mawbore',
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      });
      backing.setItem(META_SAVE_BACKUP_KEY, bakV2Fourth);
      const selectRes = tabA.selectTurret('cinderlob');
      expect(selectRes.ok).toBe(true);
      expect(tabA.getState().ash).toBe(700);
      expect(tabA.getState().selectedTurretId).toBe('cinderlob');
      expect(tabA.getState().unlockedTurretIds).toContain('cinderlob');
      expect(loadMetaSave(backing).data.ash).toBe(700);
      expect(loadMetaSave(backing).data.selectedTurretId).toBe('cinderlob');

      // 3. Un-enveloped stale v0 primary stays unchanged while Tab B writes valid checksummed v2 .bak ->
      //    checksummed .bak takes precedence over un-enveloped primary!
      const v0Backing = createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({ ash: 50, bestTide: 3 }),
      });
      const v0Store = new MetaProgressionStore(v0Backing);
      // Reset backing back to un-enveloped primary + no .bak, sync once so store caches lastSyncedRaw = un-enveloped
      const rawV0Primary = JSON.stringify({ ash: 60, bestTide: 4 });
      v0Backing.setItem(META_SAVE_KEY, rawV0Primary);
      v0Backing.removeItem(META_SAVE_BACKUP_KEY);
      expect(v0Store.syncFromStorage()).toBe(true);
      expect(v0Store.getState().ash).toBe(60);
      // Now Tab B writes valid checksummed v2 ONLY to .bak while rawV0Primary is untouched
      v0Backing.setItem(
        META_SAVE_BACKUP_KEY,
        makeV2Raw({
          ash: 340,
          totalAshEarned: 400,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
        }),
      );
      expect(v0Store.syncFromStorage()).toBe(true);
      expect(v0Store.getState().ash).toBe(340);
      expect(v0Store.getState().selectedTurretId).toBe('ridgebreaker');

      // 4. .bak-only v99 future_version_conflict ENTER & CLEAR (both null primary & corrupt primary)
      const v99Backing = createMemoryStorage();
      let v99Writes = 0;
      const v99TrackedStorage: StorageLike = {
        getItem: (k) => v99Backing.getItem(k),
        setItem: (k, v) => {
          v99Writes += 1;
          v99Backing.setItem(k, v);
        },
        removeItem: (k) => v99Backing.removeItem(k),
      };
      const freshTab = new MetaProgressionStore(v99TrackedStorage);
      const v99Obs: Array<{ readonly rev: number; readonly ok: boolean; readonly err?: string }> =
        [];
      freshTab.subscribe(() => {
        const res = freshTab.getLastSaveResult();
        v99Obs.push({ rev: freshTab.revision, ok: res.ok, err: res.error });
      });

      // 4a. Null primary + Tab B writes v99 ONLY to .bak -> enters future_version_conflict + notifies!
      const v99Raw = makeV99Raw(999);
      const revFresh0 = freshTab.revision;
      v99Backing.setItem(META_SAVE_BACKUP_KEY, v99Raw); // primary remains null!
      expect(freshTab.syncFromStorage()).toBe(false);
      expect(freshTab.getLastSaveResult().ok).toBe(false);
      expect(freshTab.getLastSaveResult().error).toContain('future_version_conflict');
      expect(freshTab.revision).toBe(revFresh0 + 1);
      expect(v99Obs.length).toBe(1);
      expect(v99Obs[0]!.ok).toBe(false);

      // Steady-state while .bak v99 unchanged -> 0 JSON.parse, 0 bumps, 0 notifications
      parseSpy.mockClear();
      expect(freshTab.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();
      expect(freshTab.revision).toBe(revFresh0 + 1);
      expect(v99Obs.length).toBe(1);

      // Mutation under .bak-only v99 conflict -> 0 disk writes, v99 .bak preserved verbatim!
      v99Writes = 0;
      freshTab.markOnboardingProgress({ aimed: true });
      expect(v99Writes).toBe(0);
      expect(v99Backing.getItem(META_SAVE_KEY)).toBeNull();
      expect(v99Backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
      expect(freshTab.getLastSaveResult().ok).toBe(false);

      // Tab B clears .bak (storage empty) -> clears conflict, restores ok:true, notifies!
      const revBeforeClear = freshTab.revision;
      const obsBeforeClear = v99Obs.length;
      v99Backing.removeItem(META_SAVE_BACKUP_KEY);
      expect(freshTab.syncFromStorage()).toBe(false);
      expect(freshTab.getLastSaveResult().ok).toBe(true);
      expect(freshTab.revision).toBe(revBeforeClear + 1);
      expect(v99Obs.length).toBe(obsBeforeClear + 1);
      expect(v99Obs[v99Obs.length - 1]!.ok).toBe(true);

      // 4b. Corrupt primary + Tab B writes v99 ONLY to .bak -> enters conflict;
      //     Tab B downgrades .bak to valid v2 (primary STILL corrupt) -> clears conflict & replays pending!
      v99Backing.setItem(META_SAVE_KEY, '{corrupt-primary');
      v99Backing.setItem(
        META_SAVE_BACKUP_KEY,
        makeV2Raw({
          ash: 100,
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
      );
      expect(freshTab.syncFromStorage()).toBe(true);
      expect(freshTab.getLastSaveResult().ok).toBe(true);
      expect(freshTab.getState().onboarding.aimed).toBe(true);
      expect(freshTab.getState().onboarding.shiftedThrottle).toBe(false);
      expect(freshTab.getState().onboarding.pickedCard).toBe(false);
      expect(freshTab.getState().onboarding.completed).toBe(false);

      const revBeforeCorruptV99 = freshTab.revision;
      v99Backing.setItem(META_SAVE_BACKUP_KEY, v99Raw); // primary STILL '{corrupt-primary'
      expect(freshTab.syncFromStorage()).toBe(false);
      expect(freshTab.getLastSaveResult().ok).toBe(false);
      expect(freshTab.getLastSaveResult().error).toContain('future_version_conflict');
      expect(freshTab.revision).toBe(revBeforeCorruptV99 + 1);

      v99Writes = 0;
      const revBeforeShifted = freshTab.revision;
      freshTab.markOnboardingProgress({ shiftedThrottle: true });
      expect(freshTab.revision).toBe(revBeforeShifted + 1);
      expect(freshTab.getLastSaveResult().ok).toBe(false);
      expect(freshTab.getLastSaveResult().error).toContain('future_version_conflict');
      expect(v99Writes).toBe(0);

      v99Backing.setItem(
        META_SAVE_BACKUP_KEY,
        makeV2Raw({
          ash: 260,
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
      );
      expect(freshTab.syncFromStorage()).toBe(true);
      expect(freshTab.getLastSaveResult().ok).toBe(true);
      expect(freshTab.getState().ash).toBe(260);
      expect(freshTab.getState().onboarding.aimed).toBe(true);
      expect(freshTab.getState().onboarding.shiftedThrottle).toBe(true);
      expect(freshTab.getState().onboarding.pickedCard).toBe(false);
      expect(freshTab.getState().onboarding.completed).toBe(false);

      // 5. Valid v2 primary + older/same-version .bak update -> 0 spurious notifications & O(1) afterwards
      const v2Backing = createMemoryStorage();
      saveMetaSave(v2Backing, migrateAndSanitizeMetaSave({ ash: 200, totalAshEarned: 200 }));
      const v2Store = new MetaProgressionStore(v2Backing);
      let v2Notifies = 0;
      v2Store.subscribe(() => {
        v2Notifies += 1;
      });
      const revV2 = v2Store.revision;
      v2Backing.setItem(META_SAVE_BACKUP_KEY, makeV2Raw({ ash: 50, totalAshEarned: 50 }));
      expect(v2Store.syncFromStorage()).toBe(false);
      expect(v2Store.getState().ash).toBe(200);
      expect(v2Store.revision).toBe(revV2);
      expect(v2Notifies).toBe(0);
      // Following steady-state syncFromStorage() MUST NOT re-parse JSON!
      parseSpy.mockClear();
      expect(v2Store.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();

      // 6. .bak-only SecurityError during syncFromStorage() & mutation -> never throws, refuses to overwrite
      expect(readMetaSaveBackupRaw(null)).toEqual({ ok: true, value: null });
      expect(readMetaSaveRawPair(null)).toEqual({ ok: true, primaryRaw: null, backupRaw: null });
      throwSecurityOnBackup = true;
      expect(readMetaSaveBackupRaw(spyStorage).ok).toBe(false);
      expect(readMetaSaveRawPair(spyStorage).ok).toBe(false);
      expect(readMetaSaveRawPair(spyStorage).error).toContain('SecurityError');
      setItemCalls = 0;
      expect(() => tabA.syncFromStorage()).not.toThrow();
      expect(tabA.syncFromStorage()).toBe(false);
      tabA.selectTurret('ashrain');
      expect(setItemCalls).toBe(0);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().error).toContain('SecurityError');
      throwSecurityOnBackup = false;

      // 7. Partial-write (.bak QuotaExceededError on Tab A) keeps O(1) zero-parse steady state,
      //    and later detects Tab B .bak recovery if primary is missing/corrupt!
      const partialBacking = createMemoryStorage();
      let failBakWrite = true;
      const partialStorage: StorageLike = {
        getItem: (k) => partialBacking.getItem(k),
        setItem: (k, v) => {
          if (failBakWrite && k === META_SAVE_BACKUP_KEY) {
            const err = new Error('QuotaExceededError');
            err.name = 'QuotaExceededError';
            throw err;
          }
          partialBacking.setItem(k, v);
        },
        removeItem: (k) => partialBacking.removeItem(k),
      };
      const partialTab = new MetaProgressionStore(partialStorage);
      partialTab.settleRun({ outcome: 'defeat', finalTide: 4, kills: 30 });
      expect(partialTab.getLastSaveResult().primarySaved).toBe(true);
      expect(partialTab.getLastSaveResult().backupSaved).toBe(false);
      expect(partialBacking.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
      parseSpy.mockClear();
      expect(partialTab.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();

      // Primary becomes corrupted and Tab B writes valid .bak -> partialTab recovers Tab B's .bak!
      failBakWrite = false;
      partialBacking.setItem(META_SAVE_KEY, '{corrupt-primary');
      expect(partialTab.syncFromStorage()).toBe(false); // caches lastSyncedRaw='{corrupt-primary', lastSyncedBackupRaw=null
      partialBacking.setItem(
        META_SAVE_BACKUP_KEY,
        makeV2Raw({
          ash: 888,
          totalAshEarned: 999,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
        }),
      );
      expect(partialTab.syncFromStorage()).toBe(true);
      expect(partialTab.getState().ash).toBe(888);
      expect(partialTab.getState().selectedTurretId).toBe('ridgebreaker');

      // 8. Startup .bak self-heal QuotaExceededError keeps O(1) zero-parse syncFromStorage()
      const healBacking = createMemoryStorage();
      healBacking.setItem(META_SAVE_KEY, makeV2Raw({ ash: 125, totalAshEarned: 125 }));
      const healFailStorage: StorageLike = {
        getItem: (k) => healBacking.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY) {
            const err = new Error('quota exceeded on startup .bak heal');
            err.name = 'QuotaExceededError';
            throw err;
          }
          healBacking.setItem(k, v);
        },
        removeItem: (k) => healBacking.removeItem(k),
      };
      const healTab = new MetaProgressionStore(healFailStorage);
      expect(healTab.getState().ash).toBe(125);
      expect(healBacking.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
      parseSpy.mockClear();
      expect(healTab.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('Wave-6 BUG-1: readOnly loadMetaSaveWithRaw & MetaProgressionStore perform zero storage writes, show zero fake lastSaveFailed, and keep O(1) syncFromStorage accurate', () => {
    const createTrackedStorage = () => {
      const backing = createMemoryStorage();
      let setItemCalls = 0;
      let removeItemCalls = 0;
      const storage: StorageLike = {
        getItem: (key) => backing.getItem(key),
        setItem: (key, value) => {
          setItemCalls += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => {
          removeItemCalls += 1;
          backing.removeItem(key);
        },
      };
      return {
        backing,
        storage,
        getSetItemCalls: () => setItemCalls,
        getRemoveItemCalls: () => removeItemCalls,
        resetCounters: () => {
          setItemCalls = 0;
          removeItemCalls = 0;
        },
      };
    };

    const makeEnvelopedRaw = (version: number, overrides: Record<string, unknown>): string => {
      const payload = {
        ...migrateAndSanitizeMetaSave(overrides),
        schemaVersion: version,
      };
      const checksum = computeMetaChecksum(payload);
      return JSON.stringify({ v: version, checksum, payload });
    };

    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      // 1. Legacy v1 primary save (no .bak): migrates in memory with 0 writes, ok save result, exact raw tracking, O(1) sync
      const v1Track = createTrackedStorage();
      const v1Raw = makeEnvelopedRaw(1, { ash: 145, totalAshEarned: 145 });
      v1Track.backing.setItem(META_SAVE_KEY, v1Raw);
      const v1Loaded = loadMetaSaveWithRaw(v1Track.storage, { readOnly: true });
      expect(v1Loaded.loadResult.status).toBe('migrated');
      expect(v1Loaded.loadResult.data.ash).toBe(145);
      expect(v1Loaded.loadResult.persistResult).toBeUndefined();
      expect(v1Loaded.primaryRaw).toBe(v1Raw);
      expect(v1Loaded.backupRaw).toBeNull();
      expect(v1Track.getSetItemCalls()).toBe(0);
      expect(v1Track.getRemoveItemCalls()).toBe(0);
      expect(v1Track.backing.getItem(META_SAVE_KEY)).toBe(v1Raw);
      expect(v1Track.backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

      const v1Store = new MetaProgressionStore(v1Track.storage, { readOnly: true });
      expect(v1Store.getState().ash).toBe(145);
      expect(v1Store.getLastSaveResult().ok).toBe(true);
      expect(v1Track.getSetItemCalls()).toBe(0);
      expect(v1Track.getRemoveItemCalls()).toBe(0);

      // O(1) zero-parse when disk unchanged
      parseSpy.mockClear();
      expect(v1Store.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();

      // Another tab upgrades disk to v2 -> syncFromStorage() detects immediately without writing
      const v2FromOtherTab = makeEnvelopedRaw(META_SAVE_SCHEMA_VERSION, {
        ash: 310,
        totalAshEarned: 310,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      });
      v1Track.backing.setItem(META_SAVE_KEY, v2FromOtherTab);
      v1Track.backing.setItem(META_SAVE_BACKUP_KEY, v2FromOtherTab);
      expect(v1Store.syncFromStorage()).toBe(true);
      expect(v1Store.getState().ash).toBe(310);
      expect(v1Store.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(v1Store.getLastSaveResult().ok).toBe(true);
      expect(v1Track.getSetItemCalls()).toBe(0);
      expect(v1Track.getRemoveItemCalls()).toBe(0);
      parseSpy.mockClear();
      expect(v1Store.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();

      // 2. Valid v2 primary + missing .bak: skips .bak self-heal (0 writes), ok save result, O(1) sync
      const missingBakTrack = createTrackedStorage();
      const v2PrimaryOnly = makeEnvelopedRaw(META_SAVE_SCHEMA_VERSION, {
        ash: 220,
        totalAshEarned: 220,
      });
      missingBakTrack.backing.setItem(META_SAVE_KEY, v2PrimaryOnly);
      const missingBakStore = new MetaProgressionStore(missingBakTrack.storage, { readOnly: true });
      expect(missingBakStore.getState().ash).toBe(220);
      expect(missingBakStore.getLastSaveResult().ok).toBe(true);
      expect(missingBakTrack.getSetItemCalls()).toBe(0);
      expect(missingBakTrack.getRemoveItemCalls()).toBe(0);
      expect(missingBakTrack.backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
      parseSpy.mockClear();
      expect(missingBakStore.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();

      // 2b. Valid v2 primary + future v3 .bak: skips future.bak archive & .bak heal (0 writes)
      const futureBakTrack = createTrackedStorage();
      const v3FutureRaw = makeEnvelopedRaw(META_SAVE_SCHEMA_VERSION + 1, {
        ash: 999,
        totalAshEarned: 999,
      });
      futureBakTrack.backing.setItem(META_SAVE_KEY, v2PrimaryOnly);
      futureBakTrack.backing.setItem(META_SAVE_BACKUP_KEY, v3FutureRaw);
      const futureBakStore = new MetaProgressionStore(futureBakTrack.storage, { readOnly: true });
      expect(futureBakStore.getState().ash).toBe(220);
      expect(futureBakStore.getLastSaveResult().ok).toBe(true);
      expect(futureBakTrack.getSetItemCalls()).toBe(0);
      expect(futureBakTrack.getRemoveItemCalls()).toBe(0);
      expect(futureBakTrack.backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3FutureRaw);
      expect(futureBakTrack.backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      parseSpy.mockClear();
      expect(futureBakStore.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();

      // 3a. Corrupt primary + valid v2 .bak: recovers in memory with 0 writes, exact raw tracking, O(1) sync
      const corruptPrimaryTrack = createTrackedStorage();
      const validBakRaw = makeEnvelopedRaw(META_SAVE_SCHEMA_VERSION, {
        ash: 180,
        totalAshEarned: 180,
      });
      corruptPrimaryTrack.backing.setItem(META_SAVE_KEY, '{corrupt-primary');
      corruptPrimaryTrack.backing.setItem(META_SAVE_BACKUP_KEY, validBakRaw);
      const recoveredStore = new MetaProgressionStore(corruptPrimaryTrack.storage, {
        readOnly: true,
      });
      expect(recoveredStore.getLoadStatus()).toBe('recovered_from_backup');
      expect(recoveredStore.getState().ash).toBe(180);
      expect(recoveredStore.getLastSaveResult().ok).toBe(true);
      expect(corruptPrimaryTrack.getSetItemCalls()).toBe(0);
      expect(corruptPrimaryTrack.getRemoveItemCalls()).toBe(0);
      expect(corruptPrimaryTrack.backing.getItem(META_SAVE_KEY)).toBe('{corrupt-primary');
      parseSpy.mockClear();
      expect(recoveredStore.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();

      // 3b. Corrupt primary + no .bak (repaired_corrupt): 0 writes, ok save result, O(1) sync
      const bothCorruptTrack = createTrackedStorage();
      bothCorruptTrack.backing.setItem(META_SAVE_KEY, '{"ash":75,"corrupt":true');
      const repairedStore = new MetaProgressionStore(bothCorruptTrack.storage, { readOnly: true });
      expect(repairedStore.getLoadStatus()).toBe('repaired_corrupt');
      expect(repairedStore.getLastSaveResult().ok).toBe(true);
      expect(bothCorruptTrack.getSetItemCalls()).toBe(0);
      expect(bothCorruptTrack.getRemoveItemCalls()).toBe(0);
      expect(bothCorruptTrack.backing.getItem(META_SAVE_KEY)).toBe('{"ash":75,"corrupt":true');
      parseSpy.mockClear();
      expect(repairedStore.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();

      // 3c. Corrupt primary + future v3 .bak: recovers in memory without writing primary
      const corruptFutureBakTrack = createTrackedStorage();
      corruptFutureBakTrack.backing.setItem(META_SAVE_KEY, '{corrupt');
      corruptFutureBakTrack.backing.setItem(META_SAVE_BACKUP_KEY, v3FutureRaw);
      const futureRecoveredStore = new MetaProgressionStore(corruptFutureBakTrack.storage, {
        readOnly: true,
      });
      expect(futureRecoveredStore.getLoadStatus()).toBe('recovered_from_backup');
      expect(futureRecoveredStore.getState().ash).toBe(999);
      expect(futureRecoveredStore.getLastSaveResult().ok).toBe(true);
      expect(corruptFutureBakTrack.getSetItemCalls()).toBe(0);
      expect(corruptFutureBakTrack.getRemoveItemCalls()).toBe(0);
      expect(corruptFutureBakTrack.backing.getItem(META_SAVE_KEY)).toBe('{corrupt');

      // 4. Direct mutations, future-version cross-tab sync, and null storage in readOnly mode: 0 writes & ok=true
      const roMutTrack = createTrackedStorage();
      roMutTrack.backing.setItem(META_SAVE_KEY, v2PrimaryOnly);
      const roMutStore = new MetaProgressionStore(roMutTrack.storage, { readOnly: true });
      roMutStore.settleRun({ outcome: 'victory', finalTide: 10, kills: 100 });
      roMutStore.purchaseBonus('hull_reinforce');
      roMutStore.markOnboardingProgress({ aimed: true });
      roMutStore.resetForTesting({ ash: 50 });
      expect(roMutTrack.getSetItemCalls()).toBe(0);
      expect(roMutTrack.getRemoveItemCalls()).toBe(0);
      expect(roMutStore.getLastSaveResult().ok).toBe(true);
      expect(roMutTrack.backing.getItem(META_SAVE_KEY)).toBe(v2PrimaryOnly);

      // External v3 write in readOnly mode must not show fake lastSaveFailed error
      roMutTrack.backing.setItem(META_SAVE_KEY, v3FutureRaw);
      roMutTrack.backing.setItem(META_SAVE_BACKUP_KEY, v3FutureRaw);
      expect(roMutStore.syncFromStorage()).toBe(false);
      expect(roMutStore.getLastSaveResult().ok).toBe(true);
      parseSpy.mockClear();
      expect(roMutStore.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();

      // Null storage in readOnly mode does not surface fake no_storage save failure
      const nullRoStore = new MetaProgressionStore(null, { readOnly: true });
      expect(nullRoStore.getLastSaveResult().ok).toBe(true);
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('Wave-7 BUG-3 [Test A]: transient boot getItem throw recovers pre-populated disk save without clobbering and persists subsequent settleRun (+20 Ash)', () => {
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 150,
        totalAshEarned: 250,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        bonusLevels: {
          hull_reinforce: 1,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 3, victories: 1, bestTide: 10, totalKills: 300 },
        onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
      }),
    );

    let blockReads = true;
    let setItemCalls = 0;
    const transientStorage: StorageLike = {
      getItem: (key) => {
        if (blockReads) {
          throw new DOMException('Transient boot read failure', 'SecurityError');
        }
        return backing.getItem(key);
      },
      setItem: (key, value) => {
        setItemCalls += 1;
        backing.setItem(key, value);
      },
      removeItem: (key) => backing.removeItem(key),
    };

    const store = new MetaProgressionStore(transientStorage);
    expect(store.getLoadStatus()).toBe('fresh');
    expect(store.getState().ash).toBe(0);
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().error).toContain('SecurityError');
    expect(setItemCalls).toBe(0);

    // Storage recovers before settleRun (+20 Ash: defeat T4, 100 kills -> 16 tide + 4 kills = 20)
    blockReads = false;
    const settlement = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
    expect(settlement.totalAshEarned).toBe(20);
    expect(settlement.newAshBalance).toBe(170);
    expect(store.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(store.getLoadStatus()).toBe('ok');
    expect(store.getState().ash).toBe(170);
    expect(store.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(store.getState().selectedTurretId).toBe('ridgebreaker');
    expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(store.getState().stats).toEqual({
      runsCompleted: 4,
      victories: 1,
      bestTide: 10,
      totalKills: 400,
    });
    expect(store.getState().onboarding.aimed).toBe(true);

    // Fresh reload from disk matches 170 Ash, ridgebreaker, and hull_reinforce: 1 (zero clobber)
    const reloaded = new MetaProgressionStore(backing);
    expect(reloaded.getLoadStatus()).toBe('ok');
    expect(reloaded.getState().ash).toBe(170);
    expect(reloaded.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(reloaded.getState().selectedTurretId).toBe('ridgebreaker');
    expect(reloaded.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(reloaded.getState().stats.runsCompleted).toBe(4);
  });

  it('Wave-7 BUG-3 [Test B]: isolated META_SAVE_FUTURE_BACKUP_KEY throw at boot recovers cleanly on syncFromStorage() and purchaseBonus()', () => {
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 150,
        totalAshEarned: 150,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        bonusLevels: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      }),
    );

    let blockFutureKey = true;
    const futureFlakyStorage: StorageLike = {
      getItem: (key) => {
        if (blockFutureKey && key === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Future archive key temporarily blocked', 'SecurityError');
        }
        return backing.getItem(key);
      },
      setItem: (key, value) => backing.setItem(key, value),
      removeItem: (key) => backing.removeItem(key),
    };

    // Subcase B1: syncFromStorage() clears latched readError and notifies subscribers once future.bak recovers
    const syncStore = new MetaProgressionStore(futureFlakyStorage);
    expect(syncStore.getLoadStatus()).toBe('ok');
    expect(syncStore.getState().ash).toBe(150);
    expect(syncStore.getLastSaveResult().ok).toBe(false);
    expect(syncStore.getLastSaveResult().error).toContain('SecurityError');

    const notifications: boolean[] = [];
    syncStore.subscribe(() => {
      notifications.push(syncStore.getLastSaveResult().ok);
    });
    const revBefore = syncStore.getRevision();

    // While future.bak still throws, syncFromStorage stays failed without spurious notifications
    expect(syncStore.syncFromStorage()).toBe(false);
    expect(syncStore.getLastSaveResult().ok).toBe(false);
    expect(syncStore.getRevision()).toBe(revBefore);

    // Storage recovers -> syncFromStorage() clears readError & notifies, then purchaseBonus persists cleanly
    blockFutureKey = false;
    expect(syncStore.syncFromStorage()).toBe(false);
    expect(syncStore.getLastSaveResult().ok).toBe(true);
    expect(syncStore.getRevision()).toBe(revBefore + 1);
    expect(notifications).toEqual([true]);

    const buyAfterSync = syncStore.purchaseBonus('hull_reinforce');
    expect(buyAfterSync.ok).toBe(true);
    expect(buyAfterSync.costSpent).toBe(15);
    expect(syncStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(loadMetaSave(backing).data.ash).toBe(135);
    expect(loadMetaSave(backing).data.bonusLevels.hull_reinforce).toBe(1);

    // Subcase B2: direct purchaseBonus() immediately after future.bak recovers (without calling syncFromStorage() first)
    blockFutureKey = true;
    const directStore = new MetaProgressionStore(futureFlakyStorage);
    expect(directStore.getLastSaveResult().ok).toBe(false);
    blockFutureKey = false;
    const buyDirect = directStore.purchaseBonus('barrel_calibration');
    expect(buyDirect.ok).toBe(true);
    expect(directStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const reloaded = new MetaProgressionStore(backing);
    expect(reloaded.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(reloaded.getState().bonusLevels.barrel_calibration).toBe(1);
    expect(reloaded.getState().ash).toBe(135 - buyDirect.costSpent);
  });

  it('Wave-7 BUG-3 [Test C]: transient boot getItem throw with v99 future save on disk transitions to future_version_conflict with 0 writes and preserves v99 verbatim', () => {
    const v99Payload = {
      ...migrateAndSanitizeMetaSave({
        ash: 888,
        totalAshEarned: 1888,
        selectedTurretId: 'cinderlob',
        unlockedTurretIds: ['ashrain', 'cinderlob'],
      }),
      schemaVersion: 99,
      futureRelics: ['solar-hearth'],
    };
    const v99Raw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });
    const backing = createMemoryStorage({
      [META_SAVE_KEY]: v99Raw,
      [META_SAVE_BACKUP_KEY]: v99Raw,
    });

    let blockReads = true;
    let setItemCalls = 0;
    const flakyV99Storage: StorageLike = {
      getItem: (key) => {
        if (blockReads) {
          throw new DOMException('Boot read blocked', 'SecurityError');
        }
        return backing.getItem(key);
      },
      setItem: (key, value) => {
        setItemCalls += 1;
        backing.setItem(key, value);
      },
      removeItem: (key) => backing.removeItem(key),
    };

    const store = new MetaProgressionStore(flakyV99Storage);
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().error).toContain('SecurityError');
    expect(setItemCalls).toBe(0);

    // Storage recovers -> detects v99 future save, clears readError into future_version_conflict, 0 writes!
    blockReads = false;
    const revBefore = store.getRevision();
    expect(store.syncFromStorage()).toBe(false);
    expect(store.getRevision()).toBe(revBefore + 1);
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().error).toContain('future_version_conflict');
    expect(setItemCalls).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);

    // Subsequent mutations remain blocked by future_version_conflict with 0 writes and v99 intact
    store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
    store.markOnboardingProgress({ aimed: true });
    expect(setItemCalls).toBe(0);
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().error).toContain('future_version_conflict');
    expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);

    // Steady-state syncFromStorage stays O(1) with 0 JSON.parse
    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      expect(store.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('Wave-7 BUG-3 [Test D]: multiple queued mutations during boot readError replay monotonically on recovery via syncFromStorage() and next mutation without clobbering disk', () => {
    const initialDisk = migrateAndSanitizeMetaSave({
      ash: 150,
      totalAshEarned: 300,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      bonusLevels: {
        hull_reinforce: 1,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 0,
      },
      stats: { runsCompleted: 3, victories: 1, bestTide: 10, totalKills: 300 },
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });

    // Subcase D1: Recovery triggered by syncFromStorage()
    const backingSync = createMemoryStorage();
    saveMetaSave(backingSync, initialDisk);
    let blockSyncReads = true;
    let syncSetItemCalls = 0;
    const storageSync: StorageLike = {
      getItem: (key) => {
        if (blockSyncReads) {
          throw new DOMException('Transient read error', 'SecurityError');
        }
        return backingSync.getItem(key);
      },
      setItem: (key, value) => {
        syncSetItemCalls += 1;
        backingSync.setItem(key, value);
      },
      removeItem: (key) => backingSync.removeItem(key),
    };

    const storeSync = new MetaProgressionStore(storageSync);
    expect(storeSync.getLastSaveResult().ok).toBe(false);

    // Queue multiple mutations while storage is still throwing -> 0 writes, disk untouched
    const run1 = storeSync.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 Ash
    expect(run1.totalAshEarned).toBe(20);
    storeSync.markOnboardingProgress({ aimed: true });
    const run2 = storeSync.settleRun({ outcome: 'defeat', finalTide: 3, kills: 100 }); // +16 Ash
    expect(run2.totalAshEarned).toBe(16);
    expect(syncSetItemCalls).toBe(0);
    expect(storeSync.getLastSaveResult().ok).toBe(false);
    expect(loadMetaSave(backingSync).data.ash).toBe(150);

    // Storage recovers -> syncFromStorage() merges disk + replays all queued ops monotonically and flushes cleanly!
    blockSyncReads = false;
    expect(storeSync.syncFromStorage()).toBe(true);
    expect(storeSync.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(storeSync.getState().ash).toBe(186); // 150 disk + 20 + 16
    expect(storeSync.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(storeSync.getState().selectedTurretId).toBe('ridgebreaker');
    expect(storeSync.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(storeSync.getState().stats).toEqual({
      runsCompleted: 5,
      victories: 1,
      bestTide: 10,
      totalKills: 500,
    });
    expect(storeSync.getState().onboarding.aimed).toBe(true);

    // Fresh reload matches 100% of disk baseline + all queued mutations
    const reloadedSync = new MetaProgressionStore(backingSync);
    expect(reloadedSync.getState().ash).toBe(186);
    expect(reloadedSync.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(reloadedSync.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(reloadedSync.getState().stats.runsCompleted).toBe(5);
    expect(reloadedSync.getState().onboarding.aimed).toBe(true);

    // Subcase D2: Recovery triggered directly by the next mutation (without calling syncFromStorage() first)
    const backingMut = createMemoryStorage();
    saveMetaSave(backingMut, initialDisk);
    let blockMutReads = true;
    let mutSetItemCalls = 0;
    const storageMut: StorageLike = {
      getItem: (key) => {
        if (blockMutReads) {
          throw new DOMException('Transient read error', 'SecurityError');
        }
        return backingMut.getItem(key);
      },
      setItem: (key, value) => {
        mutSetItemCalls += 1;
        backingMut.setItem(key, value);
      },
      removeItem: (key) => backingMut.removeItem(key),
    };

    const storeMut = new MetaProgressionStore(storageMut);
    storeMut.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 Ash queued
    storeMut.markOnboardingProgress({ aimed: true }); // aimed queued
    expect(mutSetItemCalls).toBe(0);

    blockMutReads = false;
    storeMut.markOnboardingProgress({ shiftedThrottle: true });
    expect(storeMut.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(storeMut.getState().ash).toBe(170);
    expect(storeMut.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(storeMut.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(storeMut.getState().onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: false,
    });

    const reloadedMut = new MetaProgressionStore(backingMut);
    expect(reloadedMut.getState().ash).toBe(170);
    expect(reloadedMut.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(reloadedMut.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(reloadedMut.getState().stats.runsCompleted).toBe(4);
    expect(reloadedMut.getState().onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: false,
    });

    // Subcase D3: Early-returning mutation (already_unlocked) after recovery STILL flushes queued boot-error mutations cleanly!
    const backingEarly = createMemoryStorage();
    saveMetaSave(backingEarly, initialDisk);
    let blockEarlyReads = true;
    const storageEarly: StorageLike = {
      getItem: (key) => {
        if (blockEarlyReads) {
          throw new DOMException('Transient read error', 'SecurityError');
        }
        return backingEarly.getItem(key);
      },
      setItem: (key, value) => backingEarly.setItem(key, value),
      removeItem: (key) => backingEarly.removeItem(key),
    };
    const storeEarly = new MetaProgressionStore(storageEarly);
    storeEarly.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 Ash queued
    blockEarlyReads = false;
    const earlyBuy = storeEarly.purchaseTurret('ridgebreaker'); // already unlocked on disk!
    expect(earlyBuy.ok).toBe(false);
    expect(earlyBuy.reason).toBe('already_unlocked');
    expect(storeEarly.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(storeEarly.getState().ash).toBe(170);
    expect(loadMetaSave(backingEarly).data.ash).toBe(170);

    // Subcase D4: readOnly store recovers from transient boot readError with 0 writes and ok === true
    let blockRoReads = true;
    let roSetItemCalls = 0;
    const storageRo: StorageLike = {
      getItem: (key) => {
        if (blockRoReads) {
          throw new DOMException('Transient RO read error', 'SecurityError');
        }
        return backingEarly.getItem(key);
      },
      setItem: (key, value) => {
        roSetItemCalls += 1;
        backingEarly.setItem(key, value);
      },
      removeItem: (key) => backingEarly.removeItem(key),
    };
    const roStore = new MetaProgressionStore(storageRo, { readOnly: true });
    expect(roStore.getState().ash).toBe(0);
    expect(roStore.getLastSaveResult().ok).toBe(true);
    blockRoReads = false;
    expect(roStore.syncFromStorage()).toBe(true);
    expect(roStore.getState().ash).toBe(170);
    expect(roStore.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(roStore.getLastSaveResult().ok).toBe(true);
    expect(roSetItemCalls).toBe(0);

    // Subcase D4b: readOnly store preserves in-memory session mutations across recovery to empty/corrupted AND populated disk
    const emptyBackingRo = createMemoryStorage();
    let blockEmptyRo = true;
    let emptyRoSetCalls = 0;
    const storageEmptyRo: StorageLike = {
      getItem: (key) => {
        if (blockEmptyRo) {
          throw new DOMException('Transient empty RO error', 'SecurityError');
        }
        return emptyBackingRo.getItem(key);
      },
      setItem: (key, value) => {
        emptyRoSetCalls += 1;
        emptyBackingRo.setItem(key, value);
      },
      removeItem: (key) => emptyBackingRo.removeItem(key),
    };
    const roEmptyStore = new MetaProgressionStore(storageEmptyRo, { readOnly: true });
    roEmptyStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 Ash in memory
    expect(roEmptyStore.getState().ash).toBe(20);
    expect(roEmptyStore.getState().stats.runsCompleted).toBe(1);
    blockEmptyRo = false;
    expect(roEmptyStore.syncFromStorage()).toBe(false);
    expect(roEmptyStore.getState().ash).toBe(20);
    expect(roEmptyStore.getState().stats.runsCompleted).toBe(1);
    const roBuy = roEmptyStore.purchaseBonus('hull_reinforce'); // cost 15
    expect(roBuy.ok).toBe(true);
    expect(roEmptyStore.getState().ash).toBe(5);
    expect(roEmptyStore.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(emptyRoSetCalls).toBe(0);

    // Populated disk recovery in readOnly mode preserves monotonic in-memory onboarding flag while merging external Ash
    const popBackingRo = createMemoryStorage();
    saveMetaSave(popBackingRo, {
      ...createDefaultMetaSaveData(),
      ash: 140,
      totalAshEarned: 140,
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });
    let blockPopRo = true;
    let popRoSetCalls = 0;
    const storagePopRo: StorageLike = {
      getItem: (key) => {
        if (blockPopRo) {
          throw new DOMException('Transient pop RO error', 'SecurityError');
        }
        return popBackingRo.getItem(key);
      },
      setItem: (key, value) => {
        popRoSetCalls += 1;
        popBackingRo.setItem(key, value);
      },
      removeItem: (key) => popBackingRo.removeItem(key),
    };
    const roPopStore = new MetaProgressionStore(storagePopRo, { readOnly: true });
    roPopStore.markOnboardingProgress({ aimed: true });
    expect(roPopStore.getState().onboarding.aimed).toBe(true);
    blockPopRo = false;
    expect(roPopStore.syncFromStorage()).toBe(true);
    expect(roPopStore.getState().ash).toBe(140);
    expect(roPopStore.getState().onboarding.aimed).toBe(true);
    expect(popRoSetCalls).toBe(0);

    // Subcase D5: Isolated future.bak throw at boot + queued purchaseTurret during readError -> zero double-charge on recovery
    const backingNoDouble = createMemoryStorage();
    saveMetaSave(backingNoDouble, { ...createDefaultMetaSaveData(), ash: 150, totalAshEarned: 150 });
    let blockFutureNoDouble = true;
    const storageNoDouble: StorageLike = {
      getItem: (key) => {
        if (blockFutureNoDouble && key === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Transient future.bak error', 'SecurityError');
        }
        return backingNoDouble.getItem(key);
      },
      setItem: (key, value) => backingNoDouble.setItem(key, value),
      removeItem: (key) => backingNoDouble.removeItem(key),
    };
    const storeNoDouble = new MetaProgressionStore(storageNoDouble);
    expect(storeNoDouble.getState().ash).toBe(150);
    const queuedTurretBuy = storeNoDouble.purchaseTurret('ridgebreaker'); // cost 80 -> 70
    expect(queuedTurretBuy.ok).toBe(true);
    expect(storeNoDouble.getState().ash).toBe(70);
    expect(storeNoDouble.getLastSaveResult().ok).toBe(false);
    blockFutureNoDouble = false;
    storeNoDouble.syncFromStorage();
    expect(storeNoDouble.getLastSaveResult().ok).toBe(true);
    expect(storeNoDouble.getState().ash).toBe(70);
    expect(storeNoDouble.getState().unlockedTurretIds).toContain('ridgebreaker');
    expect(loadMetaSave(backingNoDouble).data.ash).toBe(70);

    // Subcase D6: Isolated future.bak throw at boot when future.bak holds a valid v99 archive -> preserved verbatim across post-recovery writes
    const backingV99Archive = createMemoryStorage();
    saveMetaSave(backingV99Archive, { ...createDefaultMetaSaveData(), ash: 100, totalAshEarned: 100 });
    const v99ArchiveRaw = JSON.stringify({
      v: 99,
      checksum: 'deadbeef',
      payload: { schemaVersion: 99, ash: 9999, futureFlag: true },
    });
    backingV99Archive.setItem(META_SAVE_FUTURE_BACKUP_KEY, v99ArchiveRaw);
    let blockV99Archive = true;
    const storageV99Archive: StorageLike = {
      getItem: (key) => {
        if (blockV99Archive && key === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Transient future.bak archive error', 'SecurityError');
        }
        return backingV99Archive.getItem(key);
      },
      setItem: (key, value) => backingV99Archive.setItem(key, value),
      removeItem: (key) => backingV99Archive.removeItem(key),
    };
    const storeV99Archive = new MetaProgressionStore(storageV99Archive);
    blockV99Archive = false;
    const bonusAfterArchiveRecover = storeV99Archive.purchaseBonus('hull_reinforce'); // -15 -> 85
    expect(bonusAfterArchiveRecover.ok).toBe(true);
    expect(storeV99Archive.getLastSaveResult().ok).toBe(true);
    expect(storeV99Archive.getState().ash).toBe(85);
    expect(backingV99Archive.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99ArchiveRaw);
  });

  it('Wave-8 BUG-1 [Test 1A]: runtime-queued pendingMutations (QuotaExceededError / transient preSyncError) flush cleanly on syncFromStorage() and early-returning mutators while preserving O(1) steady state', () => {
    // Subcase 1A-i: Runtime QuotaExceededError -> persists on syncFromStorage() once quota clears
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
      }),
    );

    let failWrite = false;
    let setItemCalls = 0;
    const quotaStorage: StorageLike = {
      getItem: (key) => backing.getItem(key),
      setItem: (key, value) => {
        setItemCalls += 1;
        if (failWrite) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        backing.setItem(key, value);
      },
      removeItem: (key) => backing.removeItem(key),
    };

    const store = new MetaProgressionStore(quotaStorage);
    expect(store.getLastSaveResult().ok).toBe(true);

    const observed: Array<{ readonly rev: number; readonly saveOk: boolean; readonly error?: string }> = [];
    store.subscribe(() => {
      const res = store.getLastSaveResult();
      observed.push({ rev: store.revision, saveOk: res.ok, error: res.error });
    });

    // Trigger runtime QuotaExceededError (readError === null)
    failWrite = true;
    const sett = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 Ash -> 120
    expect(sett.totalAshEarned).toBe(20);
    expect(store.getState().ash).toBe(120);
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
    expect(loadMetaSave(backing).data.ash).toBe(100);

    // While quota STILL throws the same error, syncFromStorage() keeps ok:false, preserves RAM state, zero spurious notifications
    const revWhileFailing = store.revision;
    const obsWhileFailing = observed.length;
    expect(store.syncFromStorage()).toBe(false);
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
    expect(store.getState().ash).toBe(120);
    expect(store.revision).toBe(revWhileFailing);
    expect(observed.length).toBe(obsWhileFailing);

    // Quota clears -> syncFromStorage() flushes queued +20 Ash to disk even with no external disk change!
    failWrite = false;
    setItemCalls = 0;
    expect(store.syncFromStorage()).toBe(false);
    expect(setItemCalls).toBe(2); // primary + .bak
    expect(store.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(store.getLoadStatus()).toBe('ok');
    expect(store.revision).toBe(revWhileFailing + 1);
    expect(observed.length).toBe(obsWhileFailing + 1);
    expect(observed[observed.length - 1]!.saveOk).toBe(true);
    expect(loadMetaSave(backing).data.ash).toBe(120);
    expect(new MetaProgressionStore(backing).getState().ash).toBe(120);

    // Steady-state O(1) invariant after flush: 0 JSON.parse, 0 setItem, 0 notifications
    setItemCalls = 0;
    const revSteady = store.revision;
    const obsSteady = observed.length;
    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      expect(store.syncFromStorage()).toBe(false);
      expect(store.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();
      expect(setItemCalls).toBe(0);
      expect(store.revision).toBe(revSteady);
      expect(observed.length).toBe(obsSteady);
    } finally {
      parseSpy.mockRestore();
    }

    // Subcase 1A-ii: Transient runtime preSyncError (SecurityError on getItem during settleRun) flushes on early-returning mutator
    const backingPre = createMemoryStorage();
    saveMetaSave(backingPre, migrateAndSanitizeMetaSave({ ash: 10, totalAshEarned: 10 }));
    let throwPreSync = false;
    const preSyncStorage: StorageLike = {
      getItem: (key) => {
        if (throwPreSync) {
          throw new DOMException('Transient preSync read failure', 'SecurityError');
        }
        return backingPre.getItem(key);
      },
      setItem: (key, value) => backingPre.setItem(key, value),
      removeItem: (key) => backingPre.removeItem(key),
    };
    const preStore = new MetaProgressionStore(preSyncStorage);
    expect(preStore.getLastSaveResult().ok).toBe(true);

    throwPreSync = true;
    const preSett = preStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 -> 30
    expect(preSett.totalAshEarned).toBe(20);
    expect(preStore.getState().ash).toBe(30);
    expect(preStore.getLastSaveResult().ok).toBe(false);
    expect(preStore.getLastSaveResult().error).toContain('SecurityError');
    expect(loadMetaSave(backingPre).data.ash).toBe(10);

    // Transient error clears -> early-returning mutator (insufficient_ash) flushes queued +20 Ash cleanly!
    throwPreSync = false;
    const earlyBuy = preStore.purchaseTurret('mawbore'); // cost 120 > 30 -> insufficient_ash
    expect(earlyBuy.ok).toBe(false);
    expect(earlyBuy.reason).toBe('insufficient_ash');
    expect(preStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(loadMetaSave(backingPre).data.ash).toBe(30);
  });

  it('Wave-8 BUG-1 [Test 1B]: clearing future_version_conflict with pendingMutations flushes when writable and NEVER reports false-green ok:true when flush fails', () => {
    const v99Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 999, unlockedTurretIds: ['ashrain'] }),
      schemaVersion: 99,
      futureRelics: ['ash-prism'],
    };
    const v99Raw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });

    // Subcase 1B-i: v99 -> v2 while QuotaExceededError blocks flush -> never false-green, then flushes on quota clear
    const backingDowngrade = createMemoryStorage();
    const baseV2 = migrateAndSanitizeMetaSave({
      ash: 100,
      totalAshEarned: 100,
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });
    saveMetaSave(backingDowngrade, baseV2);

    let failWrite = false;
    const storageDowngrade: StorageLike = {
      getItem: (key) => backingDowngrade.getItem(key),
      setItem: (key, value) => {
        if (failWrite) {
          throw new DOMException('Quota full after v99 downgrade', 'QuotaExceededError');
        }
        backingDowngrade.setItem(key, value);
      },
      removeItem: (key) => backingDowngrade.removeItem(key),
    };

    const storeDown = new MetaProgressionStore(storageDowngrade);
    const downObs: Array<{ readonly ok: boolean; readonly error?: string }> = [];
    storeDown.subscribe(() => {
      const res = storeDown.getLastSaveResult();
      downObs.push({ ok: res.ok, error: res.error });
    });

    backingDowngrade.setItem(META_SAVE_KEY, v99Raw);
    backingDowngrade.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    storeDown.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 -> RAM 120, queued under v99
    expect(storeDown.getLastSaveResult().ok).toBe(false);
    expect(storeDown.getLastSaveResult().error).toContain('future_version_conflict');

    // Disk downgrades back to v2, but setItem now throws QuotaExceededError
    saveMetaSave(backingDowngrade, baseV2);
    failWrite = true;
    const obsBeforeDown = downObs.length;
    expect(storeDown.syncFromStorage()).toBe(false);
    expect(storeDown.getLastSaveResult().ok).toBe(false);
    expect(storeDown.getLastSaveResult().error).toContain('QuotaExceededError');
    expect(downObs.length).toBe(obsBeforeDown + 1);
    expect(downObs[downObs.length - 1]!.ok).toBe(false);
    expect(storeDown.getState().ash).toBe(120);
    expect(loadMetaSave(backingDowngrade).data.ash).toBe(100);

    // Quota clears -> syncFromStorage() flushes queued +20 Ash cleanly to disk!
    failWrite = false;
    expect(storeDown.syncFromStorage()).toBe(false);
    expect(storeDown.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(loadMetaSave(backingDowngrade).data.ash).toBe(120);

    // Subcase 1B-ii: v99 -> empty while QuotaExceededError blocks flush -> never false-green, then flushes on quota clear
    const backingEmpty = createMemoryStorage();
    saveMetaSave(backingEmpty, baseV2);
    let failEmptyWrite = false;
    const storageEmpty: StorageLike = {
      getItem: (key) => backingEmpty.getItem(key),
      setItem: (key, value) => {
        if (failEmptyWrite) {
          throw new DOMException('Quota full after empty clear', 'QuotaExceededError');
        }
        backingEmpty.setItem(key, value);
      },
      removeItem: (key) => backingEmpty.removeItem(key),
    };
    const storeEmpty = new MetaProgressionStore(storageEmpty);
    backingEmpty.setItem(META_SAVE_KEY, v99Raw);
    backingEmpty.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    storeEmpty.markOnboardingProgress({ aimed: true });
    expect(storeEmpty.getLastSaveResult().error).toContain('future_version_conflict');

    backingEmpty.removeItem(META_SAVE_KEY);
    backingEmpty.removeItem(META_SAVE_BACKUP_KEY);
    failEmptyWrite = true;
    expect(storeEmpty.syncFromStorage()).toBe(false);
    expect(storeEmpty.getLastSaveResult().ok).toBe(false);
    expect(storeEmpty.getLastSaveResult().error).toContain('QuotaExceededError');
    expect(backingEmpty.getItem(META_SAVE_KEY)).toBeNull();

    failEmptyWrite = false;
    expect(storeEmpty.syncFromStorage()).toBe(false);
    expect(storeEmpty.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(loadMetaSave(backingEmpty).data.onboarding.aimed).toBe(true);

    // Subcase 1B-iii: v99 -> v2 when storage IS writable immediately persists queued Ash to disk (not RAM-only!)
    const backingWritable = createMemoryStorage();
    saveMetaSave(backingWritable, baseV2);
    const storeWritable = new MetaProgressionStore(backingWritable);
    backingWritable.setItem(META_SAVE_KEY, v99Raw);
    backingWritable.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    storeWritable.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 -> 120
    expect(storeWritable.getLastSaveResult().error).toContain('future_version_conflict');

    saveMetaSave(backingWritable, baseV2);
    expect(storeWritable.syncFromStorage()).toBe(false);
    expect(storeWritable.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(new MetaProgressionStore(backingWritable).getState().ash).toBe(120);
  });

  it('Wave-8 BUG-1 [Test 1C]: external tab absorbing all pendingMutations after QuotaExceededError resets lastSaveResult to ok:true with 0 writes and notifies subscribers', () => {
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 150,
        totalAshEarned: 150,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );

    let failWrite = true;
    let setItemCalls = 0;
    const tabAStorage: StorageLike = {
      getItem: (key) => backing.getItem(key),
      setItem: (key, value) => {
        setItemCalls += 1;
        if (failWrite) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        backing.setItem(key, value);
      },
      removeItem: (key) => backing.removeItem(key),
    };

    const tabA = new MetaProgressionStore(tabAStorage);
    const tabB = new MetaProgressionStore(backing);
    const observed: Array<{ readonly rev: number; readonly saveOk: boolean }> = [];
    tabA.subscribe(() => {
      observed.push({ rev: tabA.revision, saveOk: tabA.getLastSaveResult().ok });
    });

    // Tab A fails to persist ridgebreaker purchase (-80 -> 70) and aimed:true under QuotaExceededError
    expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true);
    tabA.markOnboardingProgress({ aimed: true });
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().error).toContain('QuotaExceededError');

    // Tab B commits the exact same unlock + onboarding on disk -> absorbs ALL pending ops (remaining === [])
    expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
    tabB.markOnboardingProgress({ aimed: true });

    setItemCalls = 0;
    const revBefore = tabA.revision;
    const obsBefore = observed.length;
    expect(tabA.syncFromStorage()).toBe(false); // state already equal, but saveStatusChanged!
    expect(setItemCalls).toBe(0);
    expect(tabA.getLastSaveResult()).toEqual({ ok: true });
    expect(tabA.revision).toBe(revBefore + 1);
    expect(observed.length).toBe(obsBefore + 1);
    expect(observed[observed.length - 1]).toEqual({ rev: revBefore + 1, saveOk: true });

    // Subcase: Tab A queues bonus purchase under QuotaExceededError, Tab B spends Ash so bonus drops (remaining === []) -> clears error with 0 writes!
    expect(tabA.purchaseBonus('hull_reinforce').ok).toBe(true); // -20 -> RAM 50
    expect(tabA.getLastSaveResult().ok).toBe(false);
    // Tab B spends 65 Ash on card -> disk ash = 5 (< 20), dropping Tab A's pending hull_reinforce
    expect(tabB.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
    expect(tabB.getState().ash).toBe(5);

    setItemCalls = 0;
    const revBeforeDrop = tabA.revision;
    expect(tabA.syncFromStorage()).toBe(true);
    expect(setItemCalls).toBe(0);
    expect(tabA.getLastSaveResult()).toEqual({ ok: true });
    expect(tabA.getState().ash).toBe(5);
    expect(tabA.getState().bonusLevels.hull_reinforce).toBe(0);
    expect(tabA.revision).toBe(revBeforeDrop + 1);
    failWrite = false;
  });

  it('Wave-8 BUG-2 [Test 2A]: post-boot partialReadError recovery persists deferred v0/v1->v2 migrations and heals corrupt primary, missing/v99 .bak, and corrupt pairs on syncFromStorage() and early-returning mutators', () => {
    const makeEnvelopedRaw = (version: number, overrides: Record<string, unknown>): string => {
      const payload = {
        ...migrateAndSanitizeMetaSave(overrides),
        schemaVersion: version,
      };
      return JSON.stringify({
        v: version,
        checksum: computeMetaChecksum(payload),
        payload,
      });
    };

    const createFutureFlaky = (seed: Record<string, string>) => {
      const backing = createMemoryStorage(seed);
      let blockFuture = true;
      let setItemCalls = 0;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockFuture && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Transient future.bak error', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          setItemCalls += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };
      return {
        backing,
        storage,
        setBlockFuture: (v: boolean) => {
          blockFuture = v;
        },
        getSetItemCalls: () => setItemCalls,
        resetSetItemCalls: () => {
          setItemCalls = 0;
        },
      };
    };

    // 2A-i: Legacy checksummed v1 primary + missing .bak -> heals/migrates primary & .bak to v2
    const v1Raw = makeEnvelopedRaw(1, { ash: 160, totalAshEarned: 160, unlockedTurretIds: ['ashrain', 'ridgebreaker'] });
    const envV1 = createFutureFlaky({ [META_SAVE_KEY]: v1Raw });
    const storeV1 = new MetaProgressionStore(envV1.storage);
    expect(storeV1.getLoadStatus()).toBe('migrated');
    expect(storeV1.getLastSaveResult().ok).toBe(false);
    expect(envV1.getSetItemCalls()).toBe(0);
    expect(envV1.backing.getItem(META_SAVE_KEY)).toBe(v1Raw);
    expect(envV1.backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

    const v1RevBefore = storeV1.revision;
    const v1Notifies: boolean[] = [];
    storeV1.subscribe(() => {
      v1Notifies.push(storeV1.getLastSaveResult().ok);
    });
    envV1.setBlockFuture(false);
    expect(storeV1.syncFromStorage()).toBe(false);
    expect(storeV1.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(storeV1.getLoadStatus()).toBe('ok');
    expect(storeV1.revision).toBe(v1RevBefore + 1);
    expect(v1Notifies).toEqual([true]);
    const healedV1Primary = envV1.backing.getItem(META_SAVE_KEY);
    expect(healedV1Primary).not.toBeNull();
    expect(healedV1Primary).not.toBe(v1Raw);
    expect((JSON.parse(healedV1Primary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
    expect(envV1.backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedV1Primary);
    expect(loadMetaSave(envV1.backing).status).toBe('ok');
    expect(loadMetaSave(envV1.backing).data.ash).toBe(160);

    // Steady-state O(1) after heal: 0 JSON.parse, 0 setItem
    envV1.resetSetItemCalls();
    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      expect(storeV1.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();
      expect(envV1.getSetItemCalls()).toBe(0);
    } finally {
      parseSpy.mockRestore();
    }

    // 2A-ii: Legacy un-enveloped v0 primary -> migrates to checksummed v2 primary & .bak
    const v0Raw = JSON.stringify({ ash: 95, bestTide: 6 });
    const envV0 = createFutureFlaky({ [META_SAVE_KEY]: v0Raw });
    const storeV0 = new MetaProgressionStore(envV0.storage);
    expect(storeV0.getLoadStatus()).toBe('migrated');
    expect(storeV0.getLastSaveResult().ok).toBe(false);
    envV0.setBlockFuture(false);
    expect(storeV0.syncFromStorage()).toBe(false);
    expect(storeV0.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(storeV0.getLoadStatus()).toBe('ok');
    const healedV0Primary = envV0.backing.getItem(META_SAVE_KEY);
    expect((JSON.parse(healedV0Primary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
    expect(envV0.backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedV0Primary);
    expect(loadMetaSave(envV0.backing).data.ash).toBe(95);

    // 2A-iii: Corrupt primary + valid v2 .bak -> heals corrupt primary to match valid v2
    const validV2Raw = makeEnvelopedRaw(META_SAVE_SCHEMA_VERSION, { ash: 240, totalAshEarned: 240 });
    const envCorruptPrimary = createFutureFlaky({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: validV2Raw,
    });
    const storeCorruptPrimary = new MetaProgressionStore(envCorruptPrimary.storage);
    expect(storeCorruptPrimary.getLoadStatus()).toBe('recovered_from_backup');
    expect(storeCorruptPrimary.getLastSaveResult().ok).toBe(false);
    expect(envCorruptPrimary.backing.getItem(META_SAVE_KEY)).toBe('{corrupt-primary');
    envCorruptPrimary.setBlockFuture(false);
    expect(storeCorruptPrimary.syncFromStorage()).toBe(false);
    expect(storeCorruptPrimary.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(storeCorruptPrimary.getLoadStatus()).toBe('ok');
    expect(envCorruptPrimary.backing.getItem(META_SAVE_KEY)).toBe(
      envCorruptPrimary.backing.getItem(META_SAVE_BACKUP_KEY),
    );
    expect(loadMetaSave(envCorruptPrimary.backing).status).toBe('ok');
    expect(loadMetaSave(envCorruptPrimary.backing).data.ash).toBe(240);

    // 2A-iv: Valid v2 primary + missing .bak AND valid v2 primary + enveloped v99 .bak -> heals .bak (archiving v99 first!)
    const envMissingBak = createFutureFlaky({ [META_SAVE_KEY]: validV2Raw });
    const storeMissingBak = new MetaProgressionStore(envMissingBak.storage);
    expect(storeMissingBak.getLastSaveResult().ok).toBe(false);
    expect(envMissingBak.backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
    envMissingBak.setBlockFuture(false);
    expect(storeMissingBak.syncFromStorage()).toBe(false);
    expect(storeMissingBak.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(envMissingBak.backing.getItem(META_SAVE_BACKUP_KEY)).toBe(
      envMissingBak.backing.getItem(META_SAVE_KEY),
    );

    const v99BakRaw = makeEnvelopedRaw(99, { ash: 999, totalAshEarned: 999 });
    const envV99Bak = createFutureFlaky({
      [META_SAVE_KEY]: validV2Raw,
      [META_SAVE_BACKUP_KEY]: v99BakRaw,
    });
    const storeV99Bak = new MetaProgressionStore(envV99Bak.storage);
    expect(storeV99Bak.getLastSaveResult().ok).toBe(false);
    expect(envV99Bak.backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
    envV99Bak.setBlockFuture(false);
    expect(storeV99Bak.syncFromStorage()).toBe(false);
    expect(storeV99Bak.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(envV99Bak.backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99BakRaw);
    expect(envV99Bak.backing.getItem(META_SAVE_BACKUP_KEY)).toBe(
      envV99Bak.backing.getItem(META_SAVE_KEY),
    );

    // 2A-v: Both primary & .bak corrupt (with salvageable partial primary) -> repairs primary & .bak to valid v2
    const envBothCorrupt = createFutureFlaky({
      [META_SAVE_KEY]: '{"v":2,"checksum":"bad","payload":{"ash":77}}',
      [META_SAVE_BACKUP_KEY]: '{corrupt-bak',
    });
    const storeBothCorrupt = new MetaProgressionStore(envBothCorrupt.storage);
    expect(storeBothCorrupt.getLoadStatus()).toBe('repaired_corrupt');
    expect(storeBothCorrupt.getState().ash).toBe(77);
    expect(storeBothCorrupt.getLastSaveResult().ok).toBe(false);
    envBothCorrupt.setBlockFuture(false);
    expect(storeBothCorrupt.syncFromStorage()).toBe(false);
    expect(storeBothCorrupt.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(storeBothCorrupt.getLoadStatus()).toBe('ok');
    expect(loadMetaSave(envBothCorrupt.backing).status).toBe('ok');
    expect(loadMetaSave(envBothCorrupt.backing).data.ash).toBe(77);

    // 2A-vi: Early-returning mutator (insufficient_ash) after boot partialReadError clears also triggers deferred migration heal!
    const v1PoorRaw = makeEnvelopedRaw(1, { ash: 10, totalAshEarned: 10 });
    const envEarlyMut = createFutureFlaky({ [META_SAVE_KEY]: v1PoorRaw });
    const storeEarlyMut = new MetaProgressionStore(envEarlyMut.storage);
    expect(storeEarlyMut.getLastSaveResult().ok).toBe(false);
    envEarlyMut.setBlockFuture(false);
    const earlyFail = storeEarlyMut.purchaseBonus('hull_reinforce'); // cost 20 > 10
    expect(earlyFail.ok).toBe(false);
    expect(earlyFail.reason).toBe('insufficient_ash');
    expect(storeEarlyMut.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(storeEarlyMut.getLoadStatus()).toBe('ok');
    expect(envEarlyMut.backing.getItem(META_SAVE_BACKUP_KEY)).toBe(
      envEarlyMut.backing.getItem(META_SAVE_KEY),
    );
  });

  it('Wave-8 BUG-2 [Test 2B]: failed post-boot storage heal under QuotaExceededError never reports false-green, while healthy v2 (rawPrimary===rawBackup), empty, and readOnly recoveries stay strictly 0 writes', () => {
    const makeEnvelopedRaw = (version: number, overrides: Record<string, unknown>): string => {
      const payload = {
        ...migrateAndSanitizeMetaSave(overrides),
        schemaVersion: version,
      };
      return JSON.stringify({
        v: version,
        checksum: computeMetaChecksum(payload),
        payload,
      });
    };

    // 2B-i: v1 primary + future.bak throw at boot -> future.bak clears while QuotaExceededError blocks heal -> NEVER false-green,
    // AND once QuotaExceededError clears, the 2nd syncFromStorage() retries and completes the v1->v2 migration + .bak heal!
    const v1Raw = makeEnvelopedRaw(1, { ash: 120, totalAshEarned: 120 });
    const backingQuota = createMemoryStorage({ [META_SAVE_KEY]: v1Raw });
    let blockFuture = true;
    let failQuotaHeal = true;
    let quotaHealWrites = 0;
    const quotaHealStorage: StorageLike = {
      getItem: (key) => {
        if (blockFuture && key === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Boot future.bak error', 'SecurityError');
        }
        return backingQuota.getItem(key);
      },
      setItem: (key, value) => {
        if (failQuotaHeal) {
          throw new DOMException('Heal quota exceeded', 'QuotaExceededError');
        }
        quotaHealWrites += 1;
        backingQuota.setItem(key, value);
      },
      removeItem: (key) => backingQuota.removeItem(key),
    };
    const quotaStore = new MetaProgressionStore(quotaHealStorage);
    expect(quotaStore.getLastSaveResult().ok).toBe(false);
    expect(quotaStore.getLastSaveResult().error).toContain('SecurityError');

    blockFuture = false;
    expect(quotaStore.syncFromStorage()).toBe(false);
    expect(quotaStore.getLastSaveResult().ok).toBe(false);
    expect(quotaStore.getLastSaveResult().error).toContain('QuotaExceededError');
    expect(backingQuota.getItem(META_SAVE_KEY)).toBe(v1Raw);
    expect(backingQuota.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

    // Quota clears -> 2nd syncFromStorage() MUST retry pendingStorageHeal and persist v2 primary + .bak!
    failQuotaHeal = false;
    const revBeforeHealRetry = quotaStore.getRevision();
    expect(quotaStore.syncFromStorage()).toBe(false);
    expect(quotaStore.getRevision()).toBe(revBeforeHealRetry + 1);
    expect(quotaStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(quotaStore.getLoadStatus()).toBe('ok');
    expect(quotaHealWrites).toBe(2);
    const healedV2Primary = backingQuota.getItem(META_SAVE_KEY);
    expect(healedV2Primary).not.toBe(v1Raw);
    expect(backingQuota.getItem(META_SAVE_BACKUP_KEY)).toBe(healedV2Primary);
    expect(loadMetaSave(backingQuota).status).toBe('ok');
    expect(loadMetaSave(backingQuota).data.ash).toBe(120);

    // 3rd syncFromStorage() is strictly O(1): 0 JSON.parse, 0 writes
    const parseSpy2B = vi.spyOn(JSON, 'parse');
    quotaHealWrites = 0;
    try {
      expect(quotaStore.syncFromStorage()).toBe(false);
      expect(parseSpy2B).not.toHaveBeenCalled();
      expect(quotaHealWrites).toBe(0);
    } finally {
      parseSpy2B.mockRestore();
    }

    // 2B-ii: Healthy v2 (rawPrimary === rawBackup) after boot future.bak throw -> clears to ok:true with 0 writes!
    const healthyBacking = createMemoryStorage();
    saveMetaSave(healthyBacking, migrateAndSanitizeMetaSave({ ash: 150, totalAshEarned: 150 }));
    let blockHealthyFuture = true;
    let healthyWrites = 0;
    const healthyStorage: StorageLike = {
      getItem: (key) => {
        if (blockHealthyFuture && key === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Boot future.bak error', 'SecurityError');
        }
        return healthyBacking.getItem(key);
      },
      setItem: (key, value) => {
        healthyWrites += 1;
        healthyBacking.setItem(key, value);
      },
      removeItem: (key) => healthyBacking.removeItem(key),
    };
    const healthyStore = new MetaProgressionStore(healthyStorage);
    expect(healthyStore.getLastSaveResult().ok).toBe(false);
    blockHealthyFuture = false;
    expect(healthyStore.syncFromStorage()).toBe(false);
    expect(healthyStore.getLastSaveResult().ok).toBe(true);
    expect(healthyWrites).toBe(0);

    // 2B-iii: Empty storage after boot readError -> clears to ok:true with 0 writes!
    const emptyBacking = createMemoryStorage();
    let blockEmpty = true;
    let emptyWrites = 0;
    const emptyStorage: StorageLike = {
      getItem: (key) => {
        if (blockEmpty) {
          throw new DOMException('Boot empty error', 'SecurityError');
        }
        return emptyBacking.getItem(key);
      },
      setItem: (key, value) => {
        emptyWrites += 1;
        emptyBacking.setItem(key, value);
      },
      removeItem: (key) => emptyBacking.removeItem(key),
    };
    const emptyStore = new MetaProgressionStore(emptyStorage);
    expect(emptyStore.getLastSaveResult().ok).toBe(false);
    blockEmpty = false;
    expect(emptyStore.syncFromStorage()).toBe(false);
    expect(emptyStore.getLastSaveResult().ok).toBe(true);
    expect(emptyWrites).toBe(0);

    // 2B-iv: readOnly store with v1 primary + missing .bak after boot readError -> 0 writes & ok:true!
    const roBacking = createMemoryStorage({ [META_SAVE_KEY]: v1Raw });
    let blockRo = true;
    let roWrites = 0;
    const roStorage: StorageLike = {
      getItem: (key) => {
        if (blockRo && key === META_SAVE_KEY) {
          throw new DOMException('Boot RO error', 'SecurityError');
        }
        return roBacking.getItem(key);
      },
      setItem: (key, value) => {
        roWrites += 1;
        roBacking.setItem(key, value);
      },
      removeItem: (key) => roBacking.removeItem(key),
    };
    const roStore = new MetaProgressionStore(roStorage, { readOnly: true });
    expect(roStore.getLastSaveResult().ok).toBe(true);
    blockRo = false;
    expect(roStore.syncFromStorage()).toBe(true);
    expect(roStore.getState().ash).toBe(120);
    expect(roStore.getLastSaveResult().ok).toBe(true);
    expect(roWrites).toBe(0);
    expect(roBacking.getItem(META_SAVE_KEY)).toBe(v1Raw);
    expect(roBacking.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
  });

  it('Wave-8 Red-Team [P0]: boot primary/backup readError recovery salvages partial fields from corrupted saves before healing (zero Ash wipe)', () => {
    // P0-i: Total boot readError + tampered/corrupt primary with salvageable ash=77 (no pending ops) -> salvages 77 & heals v2!
    const salvageablePrimary = JSON.stringify({
      v: 2,
      checksum: 'deadbeef',
      payload: {
        schemaVersion: 2,
        ash: 77,
        totalAshEarned: 77,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
      },
    });
    const backingTotal = createMemoryStorage({
      [META_SAVE_KEY]: salvageablePrimary,
    });
    let blockTotal = true;
    const totalReadErrStorage: StorageLike = {
      getItem: (key) => {
        if (blockTotal) {
          throw new DOMException('Boot total read error', 'SecurityError');
        }
        return backingTotal.getItem(key);
      },
      setItem: (key, value) => backingTotal.setItem(key, value),
      removeItem: (key) => backingTotal.removeItem(key),
    };
    const totalStore = new MetaProgressionStore(totalReadErrStorage);
    expect(totalStore.getState().ash).toBe(0);
    expect(totalStore.getLastSaveResult().ok).toBe(false);

    blockTotal = false;
    expect(totalStore.syncFromStorage()).toBe(true);
    expect(totalStore.getState().ash).toBe(77);
    expect(totalStore.getState().unlockedTurretIds).toContain('ridgebreaker');
    expect(totalStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(totalStore.getLoadStatus()).toBe('ok');
    const reloadedTotal = loadMetaSave(backingTotal);
    expect(reloadedTotal.status).toBe('ok');
    expect(reloadedTotal.data.ash).toBe(77);
    expect(backingTotal.getItem(META_SAVE_BACKUP_KEY)).toBe(backingTotal.getItem(META_SAVE_KEY));

    // P0-ii: Total boot readError + queued settleRun (+20 Ash) + salvageable corrupt primary (ash=77) -> replays cleanly to 97!
    const backingQueued = createMemoryStorage({
      [META_SAVE_KEY]: salvageablePrimary,
    });
    let blockQueued = true;
    const queuedStorage: StorageLike = {
      getItem: (key) => {
        if (blockQueued) {
          throw new DOMException('Boot total read error', 'SecurityError');
        }
        return backingQueued.getItem(key);
      },
      setItem: (key, value) => backingQueued.setItem(key, value),
      removeItem: (key) => backingQueued.removeItem(key),
    };
    const queuedStore = new MetaProgressionStore(queuedStorage);
    queuedStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 Ash queued
    expect(queuedStore.getState().ash).toBe(20);
    expect(queuedStore.getLastSaveResult().ok).toBe(false);

    blockQueued = false;
    expect(queuedStore.syncFromStorage()).toBe(true);
    expect(queuedStore.getState().ash).toBe(97);
    expect(queuedStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const reloadedQueued = loadMetaSave(backingQueued);
    expect(reloadedQueued.status).toBe('ok');
    expect(reloadedQueued.data.ash).toBe(97);

    // P0-iii: Partial boot backupRead error + broken primary + salvageable corrupt .bak (ash=64) -> salvages 64 & heals v2!
    const salvageableBackup = JSON.stringify({
      v: 2,
      checksum: 'bad00000',
      payload: {
        schemaVersion: 2,
        ash: 64,
        totalAshEarned: 64,
      },
    });
    const backingPartialBak = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: salvageableBackup,
    });
    let blockBak = true;
    const partialBakStorage: StorageLike = {
      getItem: (key) => {
        if (blockBak && key === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Boot backup read error', 'SecurityError');
        }
        return backingPartialBak.getItem(key);
      },
      setItem: (key, value) => backingPartialBak.setItem(key, value),
      removeItem: (key) => backingPartialBak.removeItem(key),
    };
    const partialBakStore = new MetaProgressionStore(partialBakStorage);
    expect(partialBakStore.getState().ash).toBe(0);
    expect(partialBakStore.getLastSaveResult().ok).toBe(false);

    blockBak = false;
    expect(partialBakStore.syncFromStorage()).toBe(true);
    expect(partialBakStore.getState().ash).toBe(64);
    expect(partialBakStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const reloadedPartialBak = loadMetaSave(backingPartialBak);
    expect(reloadedPartialBak.status).toBe('ok');
    expect(reloadedPartialBak.data.ash).toBe(64);

    // P0-iv: readOnly store with unsalvageable garbage on disk preserves in-memory session Ash across recovery (0 writes)
    const backingGarbageRo = createMemoryStorage({
      [META_SAVE_KEY]: '{{{unsalvageable-garbage',
    });
    let blockGarbageRo = true;
    let garbageRoWrites = 0;
    const garbageRoStorage: StorageLike = {
      getItem: (key) => {
        if (blockGarbageRo) {
          throw new DOMException('Boot RO garbage error', 'SecurityError');
        }
        return backingGarbageRo.getItem(key);
      },
      setItem: (key, value) => {
        garbageRoWrites += 1;
        backingGarbageRo.setItem(key, value);
      },
      removeItem: (key) => backingGarbageRo.removeItem(key),
    };
    const garbageRoStore = new MetaProgressionStore(garbageRoStorage, { readOnly: true });
    garbageRoStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 in-memory
    expect(garbageRoStore.getState().ash).toBe(20);
    blockGarbageRo = false;
    expect(garbageRoStore.syncFromStorage()).toBe(false);
    expect(garbageRoStore.getState().ash).toBe(20);
    expect(garbageRoWrites).toBe(0);
  });

  it('Wave-8 Red-Team [P1 & P2]: boot QuotaExceededError v1 heal recovers on syncFromStorage(), error-to-error future_version notifies subscribers, and .bak-only partial flush notifies & stays O(1)', () => {
    const makeV1Raw = (ash: number): string => {
      const payload = {
        ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: ash }),
        schemaVersion: 1,
      };
      return JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(payload),
        payload,
      });
    };

    // P1-a: Boot v1 migration fails with full QuotaExceededError (no readError) -> quota clears -> syncFromStorage() heals!
    const v1BootRaw = makeV1Raw(88);
    const backingBootQuota = createMemoryStorage({ [META_SAVE_KEY]: v1BootRaw });
    let failBootQuota = true;
    let bootHealWrites = 0;
    const bootQuotaStorage: StorageLike = {
      getItem: (key) => backingBootQuota.getItem(key),
      setItem: (key, value) => {
        if (failBootQuota) {
          throw new DOMException('Boot migration quota exceeded', 'QuotaExceededError');
        }
        bootHealWrites += 1;
        backingBootQuota.setItem(key, value);
      },
      removeItem: (key) => backingBootQuota.removeItem(key),
    };
    const bootQuotaStore = new MetaProgressionStore(bootQuotaStorage);
    expect(bootQuotaStore.getState().ash).toBe(88);
    expect(bootQuotaStore.getLastSaveResult().ok).toBe(false);
    expect(bootQuotaStore.getLastSaveResult().primarySaved).toBe(false);

    failBootQuota = false;
    const revBeforeBootHeal = bootQuotaStore.getRevision();
    expect(bootQuotaStore.syncFromStorage()).toBe(false);
    expect(bootQuotaStore.getRevision()).toBe(revBeforeBootHeal + 1);
    expect(bootQuotaStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(bootQuotaStore.getLoadStatus()).toBe('ok');
    expect(bootHealWrites).toBe(2);
    expect(loadMetaSave(backingBootQuota).status).toBe('ok');
    expect(loadMetaSave(backingBootQuota).data.ash).toBe(88);

    // P1-b: Pending boot heal cleared with 0 writes when external tab upgrades disk to healthy v2
    const backingExtHeal = createMemoryStorage({ [META_SAVE_KEY]: makeV1Raw(50) });
    let failExtQuota = true;
    let extTabAWrites = 0;
    const extTabAStorage: StorageLike = {
      getItem: (key) => backingExtHeal.getItem(key),
      setItem: (key, value) => {
        if (failExtQuota) {
          throw new DOMException('Boot quota exceeded', 'QuotaExceededError');
        }
        extTabAWrites += 1;
        backingExtHeal.setItem(key, value);
      },
      removeItem: (key) => backingExtHeal.removeItem(key),
    };
    const extTabA = new MetaProgressionStore(extTabAStorage);
    expect(extTabA.getLastSaveResult().ok).toBe(false);
    // Tab B upgrades disk cleanly to healthy v2 (rawPrimary === rawBackup)
    saveMetaSave(backingExtHeal, migrateAndSanitizeMetaSave({ ash: 95, totalAshEarned: 95 }));
    failExtQuota = false;
    expect(extTabA.syncFromStorage()).toBe(true);
    expect(extTabA.getState().ash).toBe(95);
    expect(extTabA.getLastSaveResult().ok).toBe(true);
    expect(extTabAWrites).toBe(0);

    // P2-a: Error-to-error transition (QuotaExceededError -> external future_version_conflict) notifies subscribers!
    const backingErrToErr = createMemoryStorage();
    saveMetaSave(backingErrToErr, migrateAndSanitizeMetaSave({ ash: 40, totalAshEarned: 40 }));
    let failWriteErrToErr = true;
    const errToErrStorage: StorageLike = {
      getItem: (key) => backingErrToErr.getItem(key),
      setItem: (key, value) => {
        if (failWriteErrToErr) {
          throw new DOMException('Quota full', 'QuotaExceededError');
        }
        backingErrToErr.setItem(key, value);
      },
      removeItem: (key) => backingErrToErr.removeItem(key),
    };
    const errToErrStore = new MetaProgressionStore(errToErrStorage);
    errToErrStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // fails with QuotaExceededError
    expect(errToErrStore.getLastSaveResult().ok).toBe(false);
    expect(errToErrStore.getLastSaveResult().error).toContain('QuotaExceededError');

    const errNotifications: string[] = [];
    errToErrStore.subscribe(() => {
      errNotifications.push(errToErrStore.getLastSaveResult().error ?? '');
    });
    const revBeforeFuture = errToErrStore.getRevision();
    const v99Payload = { ...migrateAndSanitizeMetaSave({ ash: 300, totalAshEarned: 300 }), schemaVersion: 99 };
    const v99Raw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });
    backingErrToErr.setItem(META_SAVE_KEY, v99Raw);
    backingErrToErr.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    failWriteErrToErr = false;

    expect(errToErrStore.syncFromStorage()).toBe(false);
    expect(errToErrStore.getRevision()).toBe(revBeforeFuture + 1);
    expect(errToErrStore.getLastSaveResult().ok).toBe(false);
    expect(errToErrStore.getLastSaveResult().error).toContain('future_version_conflict');
    expect(errNotifications).toHaveLength(1);
    expect(errNotifications[0]).toContain('future_version_conflict');

    // P2-b: Full QuotaExceededError -> partial recovery (.bak still throws SAME QuotaExceededError, primary succeeds)
    // notifies subscribers on primarySaved transition, clears pendingMutations, and stays O(1) afterwards!
    const backingPartialFlush = createMemoryStorage();
    saveMetaSave(backingPartialFlush, migrateAndSanitizeMetaSave({ ash: 40, totalAshEarned: 40 }));
    let blockPrimaryFlush = true;
    let blockBackupFlush = true;
    let partialFlushSetCalls = 0;
    const partialFlushStorage: StorageLike = {
      getItem: (key) => backingPartialFlush.getItem(key),
      setItem: (key, value) => {
        partialFlushSetCalls += 1;
        if (blockPrimaryFlush && key === META_SAVE_KEY) {
          throw new DOMException('Same quota error', 'QuotaExceededError');
        }
        if (blockBackupFlush && key === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Same quota error', 'QuotaExceededError');
        }
        backingPartialFlush.setItem(key, value);
      },
      removeItem: (key) => backingPartialFlush.removeItem(key),
    };
    const partialFlushStore = new MetaProgressionStore(partialFlushStorage);
    partialFlushStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 -> 60, fails primary
    expect(partialFlushStore.getLastSaveResult().ok).toBe(false);
    expect(partialFlushStore.getLastSaveResult().primarySaved).toBe(false);

    const partialNotifs: Array<{ ok: boolean; primarySaved?: boolean }> = [];
    partialFlushStore.subscribe(() => {
      const r = partialFlushStore.getLastSaveResult();
      partialNotifs.push({ ok: r.ok, primarySaved: r.primarySaved });
    });
    const revBeforePartial = partialFlushStore.getRevision();
    blockPrimaryFlush = false; // primary can now write; .bak still throws identical QuotaExceededError
    partialFlushSetCalls = 0;

    expect(partialFlushStore.syncFromStorage()).toBe(false);
    expect(partialFlushStore.getRevision()).toBe(revBeforePartial + 1);
    expect(partialFlushStore.getLastSaveResult().ok).toBe(false);
    expect(partialFlushStore.getLastSaveResult().primarySaved).toBe(true);
    expect(partialFlushStore.getLastSaveResult().backupSaved).toBe(false);
    expect(partialNotifs).toEqual([{ ok: false, primarySaved: true }]);
    expect(loadMetaSave(backingPartialFlush, { readOnly: true }).data.ash).toBe(60);

    // Next syncFromStorage() must be strictly O(1): 0 JSON.parse, 0 writes (no infinite retry loop on .bak failure)
    const parseSpyPartial = vi.spyOn(JSON, 'parse');
    partialFlushSetCalls = 0;
    try {
      expect(partialFlushStore.syncFromStorage()).toBe(false);
      expect(parseSpyPartial).not.toHaveBeenCalled();
      expect(partialFlushSetCalls).toBe(0);
    } finally {
      parseSpyPartial.mockRestore();
    }
  });

  it('Wave-10 BUG-1 [P1]: future_version_conflict -> corrupted clears externalFutureVersion with 0 writes when idle, flushes pendingMutations when queued, and preserves 0-write corrupted sync without prior conflict', () => {
    const makeV3Raw = (ash: number): string => {
      const payload = {
        ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: ash }),
        schemaVersion: 3,
      };
      return JSON.stringify({
        v: 3,
        checksum: computeMetaChecksum(payload),
        payload,
      });
    };

    // (a) 0-pending: v2 -> external v3 future_version_conflict -> both primary & .bak corrupted
    const backingIdle = createMemoryStorage();
    saveMetaSave(
      backingIdle,
      migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }),
    );
    let idleWrites = 0;
    const idleStorage: StorageLike = {
      getItem: (key) => backingIdle.getItem(key),
      setItem: (key, value) => {
        idleWrites += 1;
        backingIdle.setItem(key, value);
      },
      removeItem: (key) => backingIdle.removeItem(key),
    };
    const idleStore = new MetaProgressionStore(idleStorage);
    const idleNotifs: Array<{ readonly rev: number; readonly ok: boolean; readonly error?: string }> =
      [];
    idleStore.subscribe(() => {
      const r = idleStore.getLastSaveResult();
      idleNotifs.push({ rev: idleStore.getRevision(), ok: r.ok, error: r.error });
    });

    const v3Raw = makeV3Raw(350);
    backingIdle.setItem(META_SAVE_KEY, v3Raw);
    backingIdle.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    idleWrites = 0;
    expect(idleStore.syncFromStorage()).toBe(false);
    expect(idleStore.getLastSaveResult().ok).toBe(false);
    expect(idleStore.getLastSaveResult().error).toContain('future_version_conflict');
    expect(idleWrites).toBe(0);

    // Corrupt BOTH primary & .bak -> syncFromStorage() clears future_version_conflict with 0 writes & notifies!
    backingIdle.setItem(META_SAVE_KEY, '{corrupt-primary');
    backingIdle.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
    const revBeforeClear = idleStore.getRevision();
    const notifsBeforeClear = idleNotifs.length;
    idleWrites = 0;
    expect(idleStore.syncFromStorage()).toBe(false);
    expect(idleWrites).toBe(0);
    expect(backingIdle.getItem(META_SAVE_KEY)).toBe('{corrupt-primary');
    expect(backingIdle.getItem(META_SAVE_BACKUP_KEY)).toBe('{corrupt-bak');
    expect(idleStore.getLastSaveResult()).toEqual({ ok: true });
    expect(idleStore.getRevision()).toBe(revBeforeClear + 1);
    expect(idleNotifs.length).toBe(notifsBeforeClear + 1);
    expect(idleNotifs[idleNotifs.length - 1]).toEqual({
      rev: revBeforeClear + 1,
      ok: true,
      error: undefined,
    });

    // Steady-state repeat syncFromStorage() while still identically corrupted -> O(1) 0 parse, 0 writes, 0 notifies
    const parseSpyIdle = vi.spyOn(JSON, 'parse');
    try {
      expect(idleStore.syncFromStorage()).toBe(false);
      expect(parseSpyIdle).not.toHaveBeenCalled();
      expect(idleWrites).toBe(0);
      expect(idleStore.getRevision()).toBe(revBeforeClear + 1);
      expect(idleNotifs.length).toBe(notifsBeforeClear + 1);
    } finally {
      parseSpyIdle.mockRestore();
    }

    // Next settleRun() & purchaseBonus() write cleanly to disk (deadlock broken!)
    idleStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 -> 120
    expect(idleStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const bonusRes = idleStore.purchaseBonus('hull_reinforce'); // cost 15 -> 105
    expect(bonusRes.ok).toBe(true);
    expect(idleStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const reloadedIdle = loadMetaSave(backingIdle, { readOnly: true });
    expect(reloadedIdle.status).toBe('ok');
    expect(reloadedIdle.data.ash).toBe(105);
    expect(reloadedIdle.data.bonusLevels.hull_reinforce).toBe(1);
    expect(backingIdle.getItem(META_SAVE_BACKUP_KEY)).toBe(backingIdle.getItem(META_SAVE_KEY));

    // (b) With queued pendingMutations during future_version_conflict -> corrupted -> syncFromStorage() flushes to disk!
    const backingQueued = createMemoryStorage();
    saveMetaSave(
      backingQueued,
      migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }),
    );
    let queuedWrites = 0;
    const queuedStorage: StorageLike = {
      getItem: (key) => backingQueued.getItem(key),
      setItem: (key, value) => {
        queuedWrites += 1;
        backingQueued.setItem(key, value);
      },
      removeItem: (key) => backingQueued.removeItem(key),
    };
    const queuedStore = new MetaProgressionStore(queuedStorage);
    backingQueued.setItem(META_SAVE_KEY, v3Raw);
    backingQueued.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    expect(queuedStore.syncFromStorage()).toBe(false);
    expect(queuedStore.getLastSaveResult().error).toContain('future_version_conflict');

    // Queue mutations while blocked by future_version_conflict -> 0 disk writes
    queuedWrites = 0;
    queuedStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 -> 120
    const queuedBonus = queuedStore.purchaseBonus('hull_reinforce'); // -15 -> 105, lv 1
    expect(queuedBonus.ok).toBe(true);
    expect(queuedWrites).toBe(0);
    expect(queuedStore.getLastSaveResult().ok).toBe(false);
    expect(queuedStore.getLastSaveResult().error).toContain('future_version_conflict');
    expect(backingQueued.getItem(META_SAVE_KEY)).toBe(v3Raw);

    // Both keys become corrupted -> syncFromStorage() clears conflict and flushes queued mutations cleanly!
    const queuedNotifs: Array<{ readonly ok: boolean; readonly error?: string }> = [];
    queuedStore.subscribe(() => {
      const r = queuedStore.getLastSaveResult();
      queuedNotifs.push({ ok: r.ok, error: r.error });
    });
    const revBeforeFlush = queuedStore.getRevision();
    backingQueued.setItem(META_SAVE_KEY, '{corrupt-primary-queued');
    backingQueued.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak-queued');
    expect(queuedStore.syncFromStorage()).toBe(false);
    expect(queuedWrites).toBe(2);
    expect(queuedStore.getRevision()).toBe(revBeforeFlush + 1);
    expect(queuedStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(queuedNotifs).toEqual([{ ok: true, error: undefined }]);
    const reloadedQueued = loadMetaSave(backingQueued, { readOnly: true });
    expect(reloadedQueued.status).toBe('ok');
    expect(reloadedQueued.data.ash).toBe(105);
    expect(reloadedQueued.data.bonusLevels.hull_reinforce).toBe(1);
    expect(reloadedQueued.data.stats.runsCompleted).toBe(1);
    expect(backingQueued.getItem(META_SAVE_BACKUP_KEY)).toBe(
      backingQueued.getItem(META_SAVE_KEY),
    );

    // (c) Direct mutation after future_version_conflict -> corrupted (without prior syncFromStorage()) persists cleanly
    const backingDirect = createMemoryStorage();
    saveMetaSave(
      backingDirect,
      migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }),
    );
    const directStore = new MetaProgressionStore(backingDirect);
    backingDirect.setItem(META_SAVE_KEY, v3Raw);
    backingDirect.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    expect(directStore.syncFromStorage()).toBe(false);
    expect(directStore.getLastSaveResult().error).toContain('future_version_conflict');
    backingDirect.setItem(META_SAVE_KEY, '{corrupt-direct-primary');
    backingDirect.setItem(META_SAVE_BACKUP_KEY, '{corrupt-direct-bak');
    directStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 -> 120
    expect(directStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const reloadedDirect = loadMetaSave(backingDirect, { readOnly: true });
    expect(reloadedDirect.status).toBe('ok');
    expect(reloadedDirect.data.ash).toBe(120);

    // (d) Existing 0-write corrupted sync WITHOUT prior future conflict remains strictly 0 writes & 0 notifies
    const backingNormal = createMemoryStorage();
    saveMetaSave(
      backingNormal,
      migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }),
    );
    let normalWrites = 0;
    const normalStorage: StorageLike = {
      getItem: (key) => backingNormal.getItem(key),
      setItem: (key, value) => {
        normalWrites += 1;
        backingNormal.setItem(key, value);
      },
      removeItem: (key) => backingNormal.removeItem(key),
    };
    const normalStore = new MetaProgressionStore(normalStorage);
    let normalNotifCount = 0;
    normalStore.subscribe(() => {
      normalNotifCount += 1;
    });
    const normalRev0 = normalStore.getRevision();
    backingNormal.setItem(META_SAVE_KEY, '{corrupt-normal-primary');
    backingNormal.setItem(META_SAVE_BACKUP_KEY, '{corrupt-normal-bak');
    normalWrites = 0;
    expect(normalStore.syncFromStorage()).toBe(false);
    expect(normalWrites).toBe(0);
    expect(normalNotifCount).toBe(0);
    expect(normalStore.getRevision()).toBe(normalRev0);
    expect(normalStore.getState().ash).toBe(100);
    expect(backingNormal.getItem(META_SAVE_KEY)).toBe('{corrupt-normal-primary');
  });

  it('Wave-10 BUG-2 [P1]: salvageCorruptedMetaSavePair merges BOTH corrupted primary and .bak across stub defaults, explicit non-zero ash, explicit zero spend, and boot readError recovery', () => {
    const richCorruptBackup = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_00',
      payload: {
        schemaVersion: 2,
        ash: 420,
        totalAshEarned: 1500,
        selectedTurretId: 'ashlance',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'ashlance'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber', 'tide-glass-bounty'],
        bonusLevels: {
          hull_reinforce: 4,
          barrel_calibration: 3,
          cooling_manifold: 2,
          ash_salvage: 2,
        },
        stats: {
          runsCompleted: 18,
          victories: 6,
          bestTide: 20,
          totalKills: 2450,
        },
        onboarding: {
          completed: true,
          aimed: true,
          shiftedThrottle: true,
          pickedCard: true,
        },
      },
    });

    // (a) Primary has only default selectedTurretId: 'ashrain' + rich corrupted .bak -> preserves ash:420, selectedTurretId, and all .bak progress!
    const storageA = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad_prim_a',
        payload: { selectedTurretId: 'ashrain' },
      }),
      [META_SAVE_BACKUP_KEY]: richCorruptBackup,
    });
    const loadedA = loadMetaSave(storageA);
    expect(loadedA.status).toBe('repaired_corrupt');
    expect(loadedA.data.ash).toBe(420);
    expect(loadedA.data.totalAshEarned).toBe(1500);
    expect(loadedA.data.selectedTurretId).toBe('ashlance');
    expect(loadedA.data.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker', 'ashlance']);
    expect(loadedA.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(loadedA.data.unlockedCardIds).toContain('tide-glass-bounty');
    expect(loadedA.data.bonusLevels).toEqual({
      hull_reinforce: 4,
      barrel_calibration: 3,
      cooling_manifold: 2,
      ash_salvage: 2,
    });
    expect(loadedA.data.stats).toEqual({
      runsCompleted: 18,
      victories: 6,
      bestTide: 20,
      totalKills: 2450,
    });
    expect(loadedA.data.onboarding.completed).toBe(true);
    const reloadedA = loadMetaSave(storageA, { readOnly: true });
    expect(reloadedA.status).toBe('ok');
    expect(reloadedA.data.ash).toBe(420);
    expect(reloadedA.data.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker', 'ashlance']);

    // (b) Primary has only default stub { ash: 0 } (zero progress) + rich corrupted .bak -> preserves ash:420, selectedTurretId, and all .bak progress!
    const storageB = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad_prim_b',
        payload: { ash: 0 },
      }),
      [META_SAVE_BACKUP_KEY]: richCorruptBackup,
    });
    const loadedB = loadMetaSave(storageB);
    expect(loadedB.status).toBe('repaired_corrupt');
    expect(loadedB.data.ash).toBe(420);
    expect(loadedB.data.totalAshEarned).toBe(1500);
    expect(loadedB.data.selectedTurretId).toBe('ashlance');
    expect(loadedB.data.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker', 'ashlance']);
    expect(loadedB.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(loadedB.data.unlockedCardIds).toContain('tide-glass-bounty');
    expect(loadedB.data.bonusLevels).toEqual({
      hull_reinforce: 4,
      barrel_calibration: 3,
      cooling_manifold: 2,
      ash_salvage: 2,
    });
    expect(loadedB.data.stats).toEqual({
      runsCompleted: 18,
      victories: 6,
      bestTide: 20,
      totalKills: 2450,
    });

    // (c) Primary has explicit non-zero { ash: 500 } (missing unlocks/bonuses/stats) + rich corrupted .bak -> preserves ash:500 AND all .bak unlocks/bonuses/stats!
    const storageC = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad_prim_c',
        payload: { ash: 500 },
      }),
      [META_SAVE_BACKUP_KEY]: richCorruptBackup,
    });
    const loadedC = loadMetaSave(storageC);
    expect(loadedC.status).toBe('repaired_corrupt');
    expect(loadedC.data.ash).toBe(500);
    expect(loadedC.data.totalAshEarned).toBe(1500);
    expect(loadedC.data.selectedTurretId).toBe('ashlance');
    expect(loadedC.data.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker', 'ashlance']);
    expect(loadedC.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(loadedC.data.unlockedCardIds).toContain('tide-glass-bounty');
    expect(loadedC.data.bonusLevels).toEqual({
      hull_reinforce: 4,
      barrel_calibration: 3,
      cooling_manifold: 2,
      ash_salvage: 2,
    });
    expect(loadedC.data.stats).toEqual({
      runsCompleted: 18,
      victories: 6,
      bestTide: 20,
      totalKills: 2450,
    });

    // (c2) Explicit spend down to ash:0 WITH real progress in primary -> keeps ash:0 (never duplicates spent Ash) while unioning .bak!
    const storageSpent = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad_prim_spent',
        payload: {
          ash: 0,
          totalAshEarned: 1500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker', 'ashlance', 'mawbore'],
          selectedTurretId: 'mawbore',
        },
      }),
      [META_SAVE_BACKUP_KEY]: richCorruptBackup,
    });
    const loadedSpent = loadMetaSave(storageSpent);
    expect(loadedSpent.status).toBe('repaired_corrupt');
    expect(loadedSpent.data.ash).toBe(0);
    expect(loadedSpent.data.selectedTurretId).toBe('mawbore');
    expect(loadedSpent.data.unlockedTurretIds).toEqual([
      'ashrain',
      'ridgebreaker',
      'ashlance',
      'mawbore',
    ]);
    expect(loadedSpent.data.bonusLevels.hull_reinforce).toBe(4);
    expect(loadedSpent.data.stats.runsCompleted).toBe(18);

    // (d) Boot readError recovery (recoverFromReadError) on same dual-corrupt pair salvages BOTH primary & .bak and heals disk!
    const backingBootErr = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad_prim_boot',
        payload: { selectedTurretId: 'ashrain' },
      }),
      [META_SAVE_BACKUP_KEY]: richCorruptBackup,
    });
    let blockBootErr = true;
    const bootErrStorage: StorageLike = {
      getItem: (key) => {
        if (blockBootErr) {
          throw new DOMException('Boot read blocked', 'SecurityError');
        }
        return backingBootErr.getItem(key);
      },
      setItem: (key, value) => backingBootErr.setItem(key, value),
      removeItem: (key) => backingBootErr.removeItem(key),
    };
    const bootErrStore = new MetaProgressionStore(bootErrStorage);
    expect(bootErrStore.getLastSaveResult().ok).toBe(false);
    expect(bootErrStore.getState().ash).toBe(0);

    blockBootErr = false;
    expect(bootErrStore.syncFromStorage()).toBe(true);
    expect(bootErrStore.getState().ash).toBe(420);
    expect(bootErrStore.getState().totalAshEarned).toBe(1500);
    expect(bootErrStore.getState().unlockedTurretIds).toEqual([
      'ashrain',
      'ridgebreaker',
      'ashlance',
    ]);
    expect(bootErrStore.getState().bonusLevels).toEqual({
      hull_reinforce: 4,
      barrel_calibration: 3,
      cooling_manifold: 2,
      ash_salvage: 2,
    });
    expect(bootErrStore.getState().stats).toEqual({
      runsCompleted: 18,
      victories: 6,
      bestTide: 20,
      totalKills: 2450,
    });
    expect(bootErrStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const reloadedBootErr = loadMetaSave(backingBootErr, { readOnly: true });
    expect(reloadedBootErr.status).toBe('ok');
    expect(reloadedBootErr.data.ash).toBe(420);
    expect(reloadedBootErr.data.bonusLevels.hull_reinforce).toBe(4);
    expect(reloadedBootErr.data.stats.runsCompleted).toBe(18);
  });

  it('Wave-10 Red-Team [P1-1/P1-2/P2-1/P2-2]: cross-key selectedTurretId salvage, META_GATED_CARD_IDS progress check, corrupted v3 .bak boot heal retry, and quota-blocked future->corrupted flush', () => {
    const richBackupWithMawbore = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_crc',
      payload: {
        schemaVersion: 2,
        ash: 420,
        totalAshEarned: 1500,
        selectedTurretId: 'ashlance',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'ashlance', 'mawbore'],
        bonusLevels: { hull_reinforce: 4, barrel_calibration: 3, cooling_manifold: 2, ash_salvage: 2 },
        stats: { runsCompleted: 18, victories: 6, bestTide: 20, totalKills: 2450 },
      },
    });

    // P1-1a: Primary { ash: 500, selectedTurretId: 'mawbore' } (lost unlockedTurretIds) + .bak unlocks mawbore -> preserves mawbore!
    const primaryMawboreWithAsh = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_1',
      payload: { schemaVersion: 2, ash: 500, selectedTurretId: 'mawbore' },
    });
    const st1 = createMemoryStorage({
      [META_SAVE_KEY]: primaryMawboreWithAsh,
      [META_SAVE_BACKUP_KEY]: richBackupWithMawbore,
    });
    const r1 = loadMetaSave(st1);
    expect(r1.data.ash).toBe(500);
    expect(r1.data.selectedTurretId).toBe('mawbore');
    expect(r1.data.unlockedTurretIds).toContain('mawbore');

    // P1-1b: Primary { selectedTurretId: 'mawbore' } only (hasPrimary=false) + .bak unlocks mawbore -> preserves mawbore!
    const primaryMawboreOnly = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_2',
      payload: { schemaVersion: 2, selectedTurretId: 'mawbore' },
    });
    const st2 = createMemoryStorage({
      [META_SAVE_KEY]: primaryMawboreOnly,
      [META_SAVE_BACKUP_KEY]: richBackupWithMawbore,
    });
    const r2 = loadMetaSave(st2);
    expect(r2.data.ash).toBe(420);
    expect(r2.data.selectedTurretId).toBe('mawbore');

    // P1-1c: Symmetric — Primary unlocks mawbore (no selectedTurretId) + .bak has only { selectedTurretId: 'mawbore' } -> preserves mawbore!
    const st2Sym = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad_pri_sym',
        payload: { schemaVersion: 2, ash: 500, unlockedTurretIds: ['ashrain', 'mawbore'] },
      }),
      [META_SAVE_BACKUP_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad_bak_sym',
        payload: { schemaVersion: 2, selectedTurretId: 'mawbore' },
      }),
    });
    const r2Sym = loadMetaSave(st2Sym);
    expect(r2Sym.data.selectedTurretId).toBe('mawbore');
    expect(r2Sym.data.ash).toBe(500);

    // P1-1d: Anti-tamper — tidereel unlocked in NEITHER key is strictly rejected (falls back to .bak's unlocked ashlance)
    const stAntiTamper = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad_pri_tamper',
        payload: { schemaVersion: 2, ash: 500, selectedTurretId: 'tidereel' },
      }),
      [META_SAVE_BACKUP_KEY]: richBackupWithMawbore,
    });
    const rAntiTamper = loadMetaSave(stAntiTamper);
    expect(rAntiTamper.data.selectedTurretId).toBe('ashlance');
    expect(rAntiTamper.data.unlockedTurretIds).not.toContain('tidereel');

    // P1-2a: Primary { ash: 0, unlockedCardIds: ['corrupt-card-id'] } + rich .bak -> NEVER wipes .bak ash=420!
    for (const cardId of ['corrupt-card-id', 'ballistics-high-velocity'] as const) {
      const stCardStub = createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          v: 2,
          checksum: 'bad_pri_card',
          payload: { schemaVersion: 2, ash: 0, selectedTurretId: 'ashrain', unlockedCardIds: [cardId] },
        }),
        [META_SAVE_BACKUP_KEY]: richBackupWithMawbore,
      });
      const rCardStub = loadMetaSave(stCardStub);
      expect(rCardStub.data.ash).toBe(420);
      expect(rCardStub.data.selectedTurretId).toBe('ashlance');
      expect(rCardStub.data.bonusLevels.hull_reinforce).toBe(4);
    }

    // P1-2b: Primary { ash: 0, onboarding: { completed: true } } + rich .bak -> rescues ash=420, keeps onboarding & totalAshEarned >= ash
    const stOnbStub = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad_pri_onb',
        payload: { schemaVersion: 2, ash: 0, onboarding: { completed: true } },
      }),
      [META_SAVE_BACKUP_KEY]: richBackupWithMawbore,
    });
    const rOnbStub = loadMetaSave(stOnbStub);
    expect(rOnbStub.data.ash).toBe(420);
    expect(rOnbStub.data.totalAshEarned).toBeGreaterThanOrEqual(420);
    expect(rOnbStub.data.onboarding.completed).toBe(true);

    // P2-1: Boot repaired_corrupt with corrupted bad-checksum v3 .bak under QuotaExceededError -> retries heal once quota clears!
    const backingV3Bak = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad_v2_pri',
        payload: { schemaVersion: 2, ash: 110, totalAshEarned: 110 },
      }),
      [META_SAVE_BACKUP_KEY]: JSON.stringify({
        v: 3,
        checksum: 'bad_v3_bak',
        payload: { schemaVersion: 3, ash: 90, totalAshEarned: 90 },
      }),
    });
    let blockBootV3Repair = true;
    const v3RepairStorage: StorageLike = {
      getItem: (key) => backingV3Bak.getItem(key),
      setItem: (key, value) => {
        if (blockBootV3Repair) {
          throw new DOMException('Boot repair quota exceeded', 'QuotaExceededError');
        }
        backingV3Bak.setItem(key, value);
      },
      removeItem: (key) => backingV3Bak.removeItem(key),
    };
    const v3RepairStore = new MetaProgressionStore(v3RepairStorage);
    expect(v3RepairStore.getLoadStatus()).toBe('repaired_corrupt');
    expect(v3RepairStore.getLastSaveResult().ok).toBe(false);
    blockBootV3Repair = false;
    expect(v3RepairStore.syncFromStorage()).toBe(false);
    expect(v3RepairStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(v3RepairStore.getLoadStatus()).toBe('ok');
    expect(loadMetaSave(backingV3Bak, { readOnly: true }).status).toBe('ok');

    // P2-2: future_version_conflict + queued pendingMutations -> corrupted under QuotaExceededError -> NEVER false-green, then flushes cleanly!
    const backingQuotaFuture = createMemoryStorage();
    saveMetaSave(backingQuotaFuture, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
    let blockFlushAfterFuture = false;
    const quotaFutureStorage: StorageLike = {
      getItem: (key) => backingQuotaFuture.getItem(key),
      setItem: (key, value) => {
        if (blockFlushAfterFuture) {
          throw new DOMException('Flush quota exceeded', 'QuotaExceededError');
        }
        backingQuotaFuture.setItem(key, value);
      },
      removeItem: (key) => backingQuotaFuture.removeItem(key),
    };
    const qfStore = new MetaProgressionStore(quotaFutureStorage);
    const v3Payload = { ...migrateAndSanitizeMetaSave({ ash: 300, totalAshEarned: 300 }), schemaVersion: 3 };
    const v3Raw = JSON.stringify({ v: 3, checksum: computeMetaChecksum(v3Payload), payload: v3Payload });
    backingQuotaFuture.setItem(META_SAVE_KEY, v3Raw);
    backingQuotaFuture.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    expect(qfStore.syncFromStorage()).toBe(false);
    expect(qfStore.getLastSaveResult().error).toContain('future_version_conflict');
    qfStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 queued -> 120
    backingQuotaFuture.setItem(META_SAVE_KEY, '{corrupt');
    backingQuotaFuture.setItem(META_SAVE_BACKUP_KEY, '{corrupt');
    blockFlushAfterFuture = true;
    expect(qfStore.syncFromStorage()).toBe(false);
    expect(qfStore.getLastSaveResult().ok).toBe(false);
    expect(qfStore.getLastSaveResult().error).toContain('QuotaExceededError');
    blockFlushAfterFuture = false;
    expect(qfStore.syncFromStorage()).toBe(false);
    expect(qfStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(loadMetaSave(backingQuotaFuture, { readOnly: true }).data.ash).toBe(120);
  });

  it('Wave-11 BUG-2: clears stale .bak-only partial save failure status when external tab writes healthy mirror or clears storage, with 0 spurious writes', () => {
    // 1. Runtime .bak-only partial failure -> Tab B writes healthy mirror (both new progression & same-state .bak heal)
    const backing = createMemoryStorage();
    saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
    let blockBackupWrite = false;
    let storeWriteCount = 0;
    const flakyStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        storeWriteCount += 1;
        if (blockBackupWrite && k === META_SAVE_BACKUP_KEY) {
          throw new Error('QuotaExceededError: backup full');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };
    const tabA = new MetaProgressionStore(flakyStorage);
    let listenerCalls = 0;
    tabA.subscribe(() => {
      listenerCalls += 1;
    });

    blockBackupWrite = true;
    const buy = tabA.purchaseBonus('hull_reinforce'); // -15 Ash -> 85 Ash; primary succeeds, .bak throws
    expect(buy.ok).toBe(true);
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().primarySaved).toBe(true);
    expect(tabA.getLastSaveResult().backupSaved).toBe(false);

    // 1a. Tab B heals .bak with identical healthy state -> Tab A syncFromStorage clears stale error with 0 writes & notifies!
    blockBackupWrite = false;
    const rawPrimaryAfterBuy = backing.getItem(META_SAVE_KEY)!;
    backing.setItem(META_SAVE_BACKUP_KEY, rawPrimaryAfterBuy);
    const writesBeforeHealSync = storeWriteCount;
    const callsBeforeHealSync = listenerCalls;
    expect(tabA.syncFromStorage()).toBe(false); // state unchanged, only saveStatusChanged
    expect(tabA.getLastSaveResult().ok).toBe(true);
    expect(storeWriteCount).toBe(writesBeforeHealSync); // 0 spurious writes!
    expect(listenerCalls).toBe(callsBeforeHealSync + 1); // listeners refreshed!

    // 1b. Second .bak-only failure -> Tab B settles new run (healthy primary + .bak) -> clears error & syncs state with 0 writes!
    blockBackupWrite = true;
    expect(tabA.purchaseBonus('barrel_calibration').ok).toBe(true); // -17 Ash -> 68 Ash
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().primarySaved).toBe(true);
    expect(tabA.getLastSaveResult().backupSaved).toBe(false);
    blockBackupWrite = false;
    const tabB = new MetaProgressionStore(backing);
    tabB.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 Ash -> 88 Ash (writes healthy primary + .bak)
    const writesBeforeTabBSync = storeWriteCount;
    const callsBeforeTabBSync = listenerCalls;
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(88);
    expect(tabA.getLastSaveResult().ok).toBe(true);
    expect(storeWriteCount).toBe(writesBeforeTabBSync);
    expect(listenerCalls).toBe(callsBeforeTabBSync + 1);

    // 2. Boot .bak-only heal failure (v1 -> v2 primary ok, .bak throws) -> external healthy mirror clears error
    const bootBacking = createMemoryStorage();
    const v1Payload = {
      schemaVersion: 1,
      ash: 60,
      totalAshEarned: 60,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      unlockedCardIds: [],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      runsPlayed: 1,
      bestTide: 4,
      bestScore: 500,
    };
    const v1Raw = JSON.stringify({ v: 1, checksum: computeMetaChecksum(v1Payload), payload: v1Payload });
    bootBacking.setItem(META_SAVE_KEY, v1Raw);
    let bootBlockBackup = true;
    let bootWrites = 0;
    const bootFlaky: StorageLike = {
      getItem: (k) => bootBacking.getItem(k),
      setItem: (k, v) => {
        bootWrites += 1;
        if (bootBlockBackup && k === META_SAVE_BACKUP_KEY) {
          throw new Error('QuotaExceededError: boot backup full');
        }
        bootBacking.setItem(k, v);
      },
      removeItem: (k) => bootBacking.removeItem(k),
    };
    const bootStore = new MetaProgressionStore(bootFlaky);
    expect(bootStore.getLastSaveResult().ok).toBe(false);
    expect(bootStore.getLastSaveResult().primarySaved).toBe(true);
    expect(bootStore.getLastSaveResult().backupSaved).toBe(false);
    bootBlockBackup = false;
    bootBacking.setItem(META_SAVE_BACKUP_KEY, bootBacking.getItem(META_SAVE_KEY)!);
    const bootWritesBefore = bootWrites;
    bootStore.syncFromStorage();
    expect(bootStore.getLastSaveResult().ok).toBe(true);
    expect(bootWrites).toBe(bootWritesBefore);

    // 3. Stale .bak-only error cleared cleanly on external storage clear (case 'empty')
    blockBackupWrite = true;
    expect(tabA.purchaseBonus('cooling_manifold').ok).toBe(true); // -20 Ash -> 58 Ash
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().primarySaved).toBe(true);
    expect(tabA.getLastSaveResult().backupSaved).toBe(false);
    blockBackupWrite = false;
    backing.removeItem(META_SAVE_KEY);
    backing.removeItem(META_SAVE_BACKUP_KEY);
    const callsBeforeEmpty = listenerCalls;
    tabA.syncFromStorage();
    expect(tabA.getLastSaveResult().ok).toBe(true);
    expect(listenerCalls).toBe(callsBeforeEmpty + 1);

    // 4. Negative guard: genuine unsaved primary failure (pendingMutations > 0) is NOT falsely cleared on external empty
    //    while quota is still failing, and flushes cleanly once quota recovers
    let blockAllWrites = true;
    const primaryFailBacking = createMemoryStorage();
    saveMetaSave(primaryFailBacking, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
    const primaryFailStorage: StorageLike = {
      getItem: (k) => primaryFailBacking.getItem(k),
      setItem: (k, v) => {
        if (blockAllWrites) {
          throw new Error('QuotaExceededError: disk full');
        }
        primaryFailBacking.setItem(k, v);
      },
      removeItem: (k) => primaryFailBacking.removeItem(k),
    };
    const pfStore = new MetaProgressionStore(primaryFailStorage);
    expect(pfStore.purchaseBonus('hull_reinforce').ok).toBe(true); // queued in pendingMutations (80 Ash)
    expect(pfStore.getLastSaveResult().ok).toBe(false);
    expect(pfStore.getLastSaveResult().primarySaved).toBe(false);
    primaryFailBacking.removeItem(META_SAVE_KEY);
    primaryFailBacking.removeItem(META_SAVE_BACKUP_KEY);
    pfStore.syncFromStorage(); // still blocked -> must remain ok: false!
    expect(pfStore.getLastSaveResult().ok).toBe(false);
    expect(pfStore.getState().bonusLevels.hull_reinforce).toBe(1);
    blockAllWrites = false;
    pfStore.syncFromStorage(); // quota freed -> flushes queued purchase cleanly!
    expect(pfStore.getLastSaveResult().ok).toBe(true);
    expect(loadMetaSave(primaryFailBacking, { readOnly: true }).data.bonusLevels.hull_reinforce).toBe(1);
  });

  it('C1b [P1]: enforces future-schema protection across all 5 read/write/sync paths when valid v<=2 envelopes wrap schemaVersion>2 or version>2 payloads', () => {
    const baseFuturePayload = {
      schemaVersion: 3,
      ash: 420,
      totalAshEarned: 900,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'v3-solar-lance'],
      bonusLevels: { hull_reinforce: 2, barrel_calibration: 1, cooling_manifold: 0, ash_salvage: 1 },
      stats: { runsCompleted: 5, victories: 2, bestTide: 16, totalKills: 640 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      futureRelics: ['sun-core'],
    };
    const v2WrapV3Raw = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(baseFuturePayload),
      payload: baseFuturePayload,
    });
    const v1WrapV3Raw = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(baseFuturePayload),
      payload: baseFuturePayload,
    });
    const versionOnlyFuturePayload = {
      version: 3,
      ash: 315,
      totalAshEarned: 700,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 3, victories: 1, bestTide: 11, totalKills: 310 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      futureRelics: ['sun-core'],
    };
    const v2WrapVersion3Raw = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(versionOnlyFuturePayload),
      payload: versionOnlyFuturePayload,
    });
    const v99Payload = {
      ...baseFuturePayload,
      schemaVersion: 99,
      ash: 999,
      totalAshEarned: 1500,
      futureRelics: ['void-prism'],
    };
    const v99Raw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });
    const v2WrapV99Raw = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });

    // 1. Vector 2a: v: 2 wrapping schemaVersion: 3 (and version: 3) in primary
    const s2a = createMemoryStorage({
      [META_SAVE_KEY]: v2WrapV3Raw,
    });
    const loaded2a = loadMetaSave(s2a);
    expect(loaded2a.status).toBe('ok');
    expect(loaded2a.sourceVersion).toBe(3);
    expect(loaded2a.data.ash).toBe(420);
    expect(s2a.getItem(META_SAVE_KEY)).toBe(v2WrapV3Raw);
    expect(s2a.getItem(META_SAVE_KEY)).toContain('futureRelics');
    expect(s2a.getItem(META_SAVE_BACKUP_KEY)).toBe(v2WrapV3Raw);
    expect(inspectExternalMetaSave(s2a)).toEqual({ status: 'future_version', version: 3 });

    // saveMetaSave must archive verbatim v2-wrap-v3 into future.bak before writing v2
    expect(saveMetaSave(s2a, migrateAndSanitizeMetaSave({ ash: 500, totalAshEarned: 950 }))).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(s2a.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v2WrapV3Raw);
    expect(s2a.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toContain('futureRelics');
    expect((JSON.parse(s2a.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope).v).toBe(
      META_SAVE_SCHEMA_VERSION,
    );

    // Same protection for legacy `version: 3` (without `schemaVersion`) inside valid v: 2 envelope
    const s2aVer = createMemoryStorage({
      [META_SAVE_KEY]: v2WrapVersion3Raw,
    });
    const loaded2aVer = loadMetaSave(s2aVer);
    expect(loaded2aVer.status).toBe('ok');
    expect(loaded2aVer.sourceVersion).toBe(3);
    expect(s2aVer.getItem(META_SAVE_KEY)).toBe(v2WrapVersion3Raw);
    expect(inspectExternalMetaSave(s2aVer)).toEqual({ status: 'future_version', version: 3 });
    expect(saveMetaSave(s2aVer, migrateAndSanitizeMetaSave({ ash: 330, totalAshEarned: 715 })).ok).toBe(true);
    expect(s2aVer.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v2WrapVersion3Raw);

    // Cross-tab MetaProgressionStore.syncFromStorage() detects future_version_conflict and refuses to overwrite
    const s2aSync = createMemoryStorage();
    saveMetaSave(s2aSync, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
    const oldTab = new MetaProgressionStore(s2aSync);
    s2aSync.setItem(META_SAVE_KEY, v2WrapV3Raw);
    s2aSync.setItem(META_SAVE_BACKUP_KEY, v2WrapV3Raw);
    expect(oldTab.syncFromStorage()).toBe(false);
    expect(oldTab.getLastSaveResult()).toEqual({
      ok: false,
      error: 'future_version_conflict: schema v3 > v2',
      primarySaved: false,
      backupSaved: false,
    });
    expect(oldTab.purchaseBonus('hull_reinforce').ok).toBe(true);
    expect(oldTab.getLastSaveResult()).toEqual({
      ok: false,
      error: 'future_version_conflict: schema v3 > v2',
      primarySaved: false,
      backupSaved: false,
    });
    expect(s2aSync.getItem(META_SAVE_KEY)).toBe(v2WrapV3Raw);
    expect(s2aSync.getItem(META_SAVE_BACKUP_KEY)).toBe(v2WrapV3Raw);
    expect(s2aSync.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    // 2. Vector 2b: v: 1 wrapping schemaVersion: 3 in primary must NOT migrate or downgrade
    const s2b = createMemoryStorage({
      [META_SAVE_KEY]: v1WrapV3Raw,
    });
    const loaded2b = loadMetaSave(s2b);
    expect(loaded2b.status).toBe('ok');
    expect(loaded2b.sourceVersion).toBe(3);
    expect(loaded2b.data.ash).toBe(420);
    expect(s2b.getItem(META_SAVE_KEY)).toBe(v1WrapV3Raw);
    expect(s2b.getItem(META_SAVE_KEY)).toContain('futureRelics');
    expect(s2b.getItem(META_SAVE_BACKUP_KEY)).toBe(v1WrapV3Raw);
    expect(s2b.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
    expect(inspectExternalMetaSave(s2b)).toEqual({ status: 'future_version', version: 3 });

    // 3. Vector 2c: corrupt primary + v: 2 (and v: 1) wrapping schemaVersion: 3 in .bak
    const s2c = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: v2WrapV3Raw,
    });
    expect(inspectExternalMetaSave(s2c)).toEqual({ status: 'future_version', version: 3 });
    const loaded2c = loadMetaSave(s2c);
    expect(loaded2c.status).toBe('recovered_from_backup');
    expect(loaded2c.sourceVersion).toBe(3);
    expect(loaded2c.data.ash).toBe(420);
    expect(s2c.getItem(META_SAVE_KEY)).toBe(v2WrapV3Raw);
    expect(s2c.getItem(META_SAVE_BACKUP_KEY)).toBe(v2WrapV3Raw);
    expect(s2c.getItem(META_SAVE_KEY)).toContain('futureRelics');
    expect(s2c.getItem(META_SAVE_BACKUP_KEY)).toContain('futureRelics');

    const s2cV1Bak = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: v1WrapV3Raw,
    });
    expect(inspectExternalMetaSave(s2cV1Bak)).toEqual({ status: 'future_version', version: 3 });
    const loaded2cV1Bak = loadMetaSave(s2cV1Bak);
    expect(loaded2cV1Bak.status).toBe('recovered_from_backup');
    expect(loaded2cV1Bak.sourceVersion).toBe(3);
    expect(s2cV1Bak.getItem(META_SAVE_KEY)).toBe(v1WrapV3Raw);
    expect(s2cV1Bak.getItem(META_SAVE_BACKUP_KEY)).toBe(v1WrapV3Raw);

    // Vector 2c quota-failure guard: boot restore failure on corrupt primary + v2-wrap-v3 .bak
    // must NOT latch pendingStorageHeal and must NOT downgrade .bak to v2 when quota recovers
    const s2cQuotaBacking = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: v2WrapV3Raw,
    });
    let blockRestoreWrite = true;
    let quotaWriteAttempts = 0;
    const s2cQuotaStorage: StorageLike = {
      getItem: (k) => s2cQuotaBacking.getItem(k),
      setItem: (k, v) => {
        quotaWriteAttempts += 1;
        if (blockRestoreWrite) {
          throw new Error('QuotaExceededError: boot restore blocked');
        }
        s2cQuotaBacking.setItem(k, v);
      },
      removeItem: (k) => s2cQuotaBacking.removeItem(k),
    };
    const quotaStore = new MetaProgressionStore(s2cQuotaStorage);
    expect(quotaStore.getLoadStatus()).toBe('recovered_from_backup');
    expect(quotaStore.getState().ash).toBe(420);
    expect(quotaStore.getLastSaveResult().ok).toBe(false);
    expect(quotaStore.getLastSaveResult().primarySaved).toBe(false);
    expect(quotaStore.getLastSaveResult().backupSaved).toBe(true);
    expect(s2cQuotaBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v2WrapV3Raw);
    expect(s2cQuotaBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    blockRestoreWrite = false;
    const writesBeforeSync = quotaWriteAttempts;
    expect(quotaStore.syncFromStorage()).toBe(false);
    expect(quotaWriteAttempts).toBe(writesBeforeSync);
    expect(s2cQuotaBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v2WrapV3Raw);
    expect(s2cQuotaBacking.getItem(META_SAVE_BACKUP_KEY)).toContain('futureRelics');
    expect(s2cQuotaBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    // 4. Vector 2d: valid v: 2 primary + v: 2 wrapping schemaVersion: 3 in .bak
    const v2PrimaryRaw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 150, totalAshEarned: 200 })),
    );
    const s2d = createMemoryStorage({
      [META_SAVE_KEY]: v2PrimaryRaw,
      [META_SAVE_BACKUP_KEY]: v2WrapV3Raw,
    });
    const loaded2d = loadMetaSave(s2d);
    expect(loaded2d.status).toBe('ok');
    expect(loaded2d.sourceVersion).toBe(2);
    expect(s2d.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v2WrapV3Raw);
    expect(s2d.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toContain('futureRelics');
    expect(s2d.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryRaw);
    expect(s2d.getItem(META_SAVE_KEY)).toBe(v2PrimaryRaw);

    // Vector 2d quota guard: if archiving v2-wrap-v3 .bak fails, .bak must NOT be overwritten
    const s2dQuotaBacking = createMemoryStorage({
      [META_SAVE_KEY]: v2PrimaryRaw,
      [META_SAVE_BACKUP_KEY]: v2WrapV3Raw,
    });
    const s2dQuotaStorage: StorageLike = {
      getItem: (k) => s2dQuotaBacking.getItem(k),
      setItem: (k, v) => {
        if (k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new Error('QuotaExceededError: future archive full');
        }
        s2dQuotaBacking.setItem(k, v);
      },
      removeItem: (k) => s2dQuotaBacking.removeItem(k),
    };
    const loaded2dQuota = loadMetaSave(s2dQuotaStorage);
    expect(loaded2dQuota.status).toBe('ok');
    expect(loaded2dQuota.persistResult?.ok).toBe(false);
    expect(s2dQuotaBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v2WrapV3Raw);
    expect(s2dQuotaBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    // 5. Vector 2e: v: 2 wrapping schemaVersion: 3 primary + valid v: 99 (and v2-wrap-v99) .bak
    const s2e = createMemoryStorage({
      [META_SAVE_KEY]: v2WrapV3Raw,
      [META_SAVE_BACKUP_KEY]: v99Raw,
    });
    const loaded2e = loadMetaSave(s2e);
    expect(loaded2e.status).toBe('ok');
    expect(loaded2e.sourceVersion).toBe(3);
    expect(s2e.getItem(META_SAVE_KEY)).toBe(v2WrapV3Raw);
    expect(s2e.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
    expect(s2e.getItem(META_SAVE_BACKUP_KEY)).toContain('void-prism');

    const s2eWrappedV99 = createMemoryStorage({
      [META_SAVE_KEY]: v2WrapV3Raw,
      [META_SAVE_BACKUP_KEY]: v2WrapV99Raw,
    });
    const loaded2eWrapped = loadMetaSave(s2eWrappedV99);
    expect(loaded2eWrapped.status).toBe('ok');
    expect(loaded2eWrapped.sourceVersion).toBe(3);
    expect(s2eWrappedV99.getItem(META_SAVE_BACKUP_KEY)).toBe(v2WrapV99Raw);

    // saveMetaSave on v2-wrap-v3 primary + v99 .bak archives v99 (never downgrades archive to v3)
    expect(saveMetaSave(s2e, migrateAndSanitizeMetaSave({ ash: 600, totalAshEarned: 1600 })).ok).toBe(true);
    expect(s2e.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);

    // 6. Negative / sanity guards: v2-wrap-v1 & v1-wrap-v2 still migrate; v2-wrap-v2 loads as v2; tampered v2-wrap-v3 is rejected as corrupted
    const v1InV2Payload = {
      schemaVersion: 1,
      ash: 85,
      totalAshEarned: 85,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 1, victories: 0, bestTide: 3, totalKills: 40 },
    };
    const v2WrapV1Raw = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(v1InV2Payload),
      payload: v1InV2Payload,
    });
    const sV1InV2 = createMemoryStorage({ [META_SAVE_KEY]: v2WrapV1Raw });
    const extV1InV2 = inspectExternalMetaSave(sV1InV2);
    expect(extV1InV2.status).toBe('migrated');
    if (extV1InV2.status === 'migrated') {
      expect(extV1InV2.sourceVersion).toBe(1);
    }
    const loadedV1InV2 = loadMetaSave(sV1InV2);
    expect(loadedV1InV2.status).toBe('migrated');
    expect(loadedV1InV2.sourceVersion).toBe(1);
    expect(loadedV1InV2.data.ash).toBe(85);
    expect(sV1InV2.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    const v2InV1Payload = migrateAndSanitizeMetaSave({ ash: 120, totalAshEarned: 120 });
    const v1WrapV2Raw = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(v2InV1Payload),
      payload: v2InV1Payload,
    });
    const sV2InV1 = createMemoryStorage({ [META_SAVE_KEY]: v1WrapV2Raw });
    const loadedV2InV1 = loadMetaSave(sV2InV1);
    expect(loadedV2InV1.status).toBe('migrated');
    expect(loadedV2InV1.sourceVersion).toBe(1);
    expect(sV2InV1.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    const sV2InV2 = createMemoryStorage({ [META_SAVE_KEY]: v2PrimaryRaw });
    const extV2InV2 = inspectExternalMetaSave(sV2InV2);
    expect(extV2InV2.status).toBe('ok');
    if (extV2InV2.status === 'ok') {
      expect(extV2InV2.sourceVersion).toBe(2);
    }
    const loadedV2InV2 = loadMetaSave(sV2InV2);
    expect(loadedV2InV2.status).toBe('ok');
    expect(loadedV2InV2.sourceVersion).toBe(2);
    expect(loadedV2InV2.data.ash).toBe(150);
    expect(sV2InV2.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    const tamperedV2WrapV3Raw = JSON.stringify({
      v: 2,
      checksum: '00000000',
      payload: baseFuturePayload,
    });
    const sTampered = createMemoryStorage({ [META_SAVE_KEY]: tamperedV2WrapV3Raw });
    expect(inspectExternalMetaSave(sTampered)).toEqual({ status: 'corrupted' });
    expect(saveMetaSave(sTampered, migrateAndSanitizeMetaSave({ ash: 10, totalAshEarned: 10 })).ok).toBe(true);
    expect(sTampered.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    // 7. Dual-field masking guard: schemaVersion <= 2 MUST NOT mask version > 2, and schemaVersion: 3 MUST NOT mask version: 99
    for (const lowSchemaVer of [0, 1, 2] as const) {
      const dualPayload = {
        ...baseFuturePayload,
        schemaVersion: lowSchemaVer,
        version: 3,
      };
      const dualRaw = JSON.stringify({
        v: 2,
        checksum: computeMetaChecksum(dualPayload),
        payload: dualPayload,
      });
      const sDual = createMemoryStorage({ [META_SAVE_KEY]: dualRaw });
      const loadedDual = loadMetaSave(sDual);
      expect(loadedDual.status).toBe('ok');
      expect(loadedDual.sourceVersion).toBe(3);
      expect(sDual.getItem(META_SAVE_KEY)).toBe(dualRaw);
      expect(sDual.getItem(META_SAVE_KEY)).toContain('futureRelics');
      expect(sDual.getItem(META_SAVE_BACKUP_KEY)).toBe(dualRaw);
      expect(inspectExternalMetaSave(sDual)).toEqual({ status: 'future_version', version: 3 });

      // Corrupt primary + dual-field .bak must preserve verbatim without downgrading to v2
      const sDualBak = createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt-primary',
        [META_SAVE_BACKUP_KEY]: dualRaw,
      });
      const loadedDualBak = loadMetaSave(sDualBak);
      expect(loadedDualBak.status).toBe('recovered_from_backup');
      expect(loadedDualBak.sourceVersion).toBe(3);
      expect(sDualBak.getItem(META_SAVE_KEY)).toBe(dualRaw);
      expect(sDualBak.getItem(META_SAVE_BACKUP_KEY)).toBe(dualRaw);

      // saveMetaSave must archive dual-field future payload verbatim before writing v2
      expect(saveMetaSave(sDual, migrateAndSanitizeMetaSave({ ash: 510, totalAshEarned: 960 })).ok).toBe(true);
      expect(sDual.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(dualRaw);
    }

    // Un-enveloped { schemaVersion: 0, version: 3 } is also future-protected (no wipe on load)
    const rawUnenvDual = JSON.stringify({
      schemaVersion: 0,
      version: 3,
      ash: 420,
      totalAshEarned: 900,
      futureRelics: ['sun-core'],
    });
    const sUnenvDual = createMemoryStorage({ [META_SAVE_KEY]: rawUnenvDual });
    const loadedUnenvDual = loadMetaSave(sUnenvDual);
    expect(loadedUnenvDual.status).toBe('ok');
    expect(loadedUnenvDual.sourceVersion).toBe(3);
    expect(sUnenvDual.getItem(META_SAVE_KEY)).toBe(rawUnenvDual);
    expect(inspectExternalMetaSave(sUnenvDual)).toEqual({ status: 'future_version', version: 3 });

    // Dual-field { schemaVersion: 3, version: 99 } retains version 99 precedence against v4 primary
    const v3Ver99Payload = { ...baseFuturePayload, schemaVersion: 3, version: 99, futureRelics: ['void-prism'] };
    const v3Ver99Raw = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(v3Ver99Payload),
      payload: v3Ver99Payload,
    });
    const v4Payload = { ...baseFuturePayload, schemaVersion: 4 };
    const v4Raw = JSON.stringify({
      v: 4,
      checksum: computeMetaChecksum(v4Payload),
      payload: v4Payload,
    });
    const sDualPrec = createMemoryStorage({
      [META_SAVE_KEY]: v4Raw,
      [META_SAVE_BACKUP_KEY]: v3Ver99Raw,
    });
    expect(loadMetaSave(sDualPrec).sourceVersion).toBe(4);
    expect(sDualPrec.getItem(META_SAVE_BACKUP_KEY)).toBe(v3Ver99Raw);
    expect(saveMetaSave(sDualPrec, migrateAndSanitizeMetaSave({ ash: 600, totalAshEarned: 1600 })).ok).toBe(true);
    expect(sDualPrec.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3Ver99Raw);

    // Sanity guard: { schemaVersion: 1, version: 2 } still migrates to canonical v2 with sourceVersion: 1
    const v1Ver2Payload = { ...v1InV2Payload, schemaVersion: 1, version: 2 };
    const v1Ver2Raw = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(v1Ver2Payload),
      payload: v1Ver2Payload,
    });
    const sV1Ver2 = createMemoryStorage({ [META_SAVE_KEY]: v1Ver2Raw });
    expect(inspectExternalMetaSave(sV1Ver2)).toMatchObject({ status: 'migrated', sourceVersion: 1 });
    const loadedV1Ver2 = loadMetaSave(sV1Ver2);
    expect(loadedV1Ver2.status).toBe('migrated');
    expect(loadedV1Ver2.sourceVersion).toBe(1);
    expect(sV1Ver2.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    // 8. Fractional future versions (2.5, 3.1 vs 3.9), -0 normalization, and negative/null version fallback
    const v25Payload = { ...baseFuturePayload, schemaVersion: 2.5 };
    const v25Raw = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(v25Payload),
      payload: v25Payload,
    });
    const sV25 = createMemoryStorage({ [META_SAVE_KEY]: v25Raw });
    const loadedV25 = loadMetaSave(sV25);
    expect(loadedV25.status).toBe('ok');
    expect(loadedV25.sourceVersion).toBe(2.5);
    expect(sV25.getItem(META_SAVE_KEY)).toBe(v25Raw);
    expect(inspectExternalMetaSave(sV25)).toEqual({ status: 'future_version', version: 2.5 });
    expect(saveMetaSave(sV25, migrateAndSanitizeMetaSave({ ash: 250, totalAshEarned: 900 })).ok).toBe(true);
    expect(sV25.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v25Raw);

    const v31Payload = { ...baseFuturePayload, schemaVersion: 3.1, futureRelics: ['older-3-1'] };
    const v31Raw = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(v31Payload),
      payload: v31Payload,
    });
    const v39Payload = { ...baseFuturePayload, schemaVersion: 3.9, futureRelics: ['newer-3-9'] };
    const v39Raw = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(v39Payload),
      payload: v39Payload,
    });
    const sFracPrec = createMemoryStorage({
      [META_SAVE_KEY]: v31Raw,
      [META_SAVE_BACKUP_KEY]: v39Raw,
    });
    const loadedFracPrec = loadMetaSave(sFracPrec);
    expect(loadedFracPrec.status).toBe('ok');
    expect(loadedFracPrec.sourceVersion).toBe(3.1);
    expect(sFracPrec.getItem(META_SAVE_BACKUP_KEY)).toBe(v39Raw);
    expect(sFracPrec.getItem(META_SAVE_BACKUP_KEY)).toContain('newer-3-9');

    // Negative zero (-0) and negative (-1) schemaVersion normalize cleanly to +0
    const negZeroRaw = '{"schemaVersion":-0,"ash":10,"totalAshEarned":10}';
    const sNegZero = createMemoryStorage({ [META_SAVE_KEY]: negZeroRaw });
    const extNegZero = inspectExternalMetaSave(sNegZero);
    expect(extNegZero.status).toBe('migrated');
    if (extNegZero.status === 'migrated') {
      expect(Object.is(extNegZero.sourceVersion, 0)).toBe(true);
    }
    const loadedNegZero = loadMetaSave(sNegZero);
    expect(loadedNegZero.status).toBe('migrated');
    expect(Object.is(loadedNegZero.sourceVersion, 0)).toBe(true);

    const negOneRaw = '{"schemaVersion":-1,"version":null,"ash":12,"totalAshEarned":12}';
    const sNegOne = createMemoryStorage({ [META_SAVE_KEY]: negOneRaw });
    const loadedNegOne = loadMetaSave(sNegOne);
    expect(loadedNegOne.status).toBe('migrated');
    expect(Object.is(loadedNegOne.sourceVersion, 0)).toBe(true);

    // 9. saveMetaSave QuotaExceededError while archiving v2-wrap-v3 primary aborts before overwriting primary
    const sArchiveQuotaBacking = createMemoryStorage({ [META_SAVE_KEY]: v2WrapV3Raw });
    const sArchiveQuotaStorage: StorageLike = {
      getItem: (k) => sArchiveQuotaBacking.getItem(k),
      setItem: (k, v) => {
        if (k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new Error('QuotaExceededError: cannot archive future save');
        }
        sArchiveQuotaBacking.setItem(k, v);
      },
      removeItem: (k) => sArchiveQuotaBacking.removeItem(k),
    };
    const archiveFail = saveMetaSave(
      sArchiveQuotaStorage,
      migrateAndSanitizeMetaSave({ ash: 10, totalAshEarned: 10 }),
    );
    expect(archiveFail.ok).toBe(false);
    expect(archiveFail.primarySaved).toBe(false);
    expect(archiveFail.backupSaved).toBe(false);
    expect(sArchiveQuotaBacking.getItem(META_SAVE_KEY)).toBe(v2WrapV3Raw);
    expect(sArchiveQuotaBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

    // 10. MetaProgressionStore boot SecurityError -> recoverFromReadError() on v2-wrap-v3 enters future_version_conflict with 0 writes
    const sReadErrBacking = createMemoryStorage({ [META_SAVE_KEY]: v2WrapV3Raw });
    let blockRead = true;
    let readErrWrites = 0;
    const sReadErrStorage: StorageLike = {
      getItem: (k) => {
        if (blockRead) {
          throw new Error('SecurityError: storage blocked');
        }
        return sReadErrBacking.getItem(k);
      },
      setItem: (k, v) => {
        readErrWrites += 1;
        sReadErrBacking.setItem(k, v);
      },
      removeItem: (k) => sReadErrBacking.removeItem(k),
    };
    const readErrStore = new MetaProgressionStore(sReadErrStorage);
    expect(readErrStore.getLastSaveResult().ok).toBe(false);
    blockRead = false;
    expect(readErrStore.syncFromStorage()).toBe(false);
    expect(readErrStore.getLastSaveResult()).toEqual({
      ok: false,
      error: 'future_version_conflict: schema v3 > v2',
      primarySaved: false,
      backupSaved: false,
    });
    expect(readErrWrites).toBe(0);
    expect(sReadErrBacking.getItem(META_SAVE_KEY)).toBe(v2WrapV3Raw);
  });

  it('C1a [P0]: recoverFromReadError preserves verified baseline ash, selectedTurretId, and queued mutations when recovering onto corrupted/tampered storage while monotonically merging salvaged progress', () => {
    const verifiedBaseline = migrateAndSanitizeMetaSave({
      ash: 420,
      totalAshEarned: 600,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 300 },
    });

    // 1a. Partial readError (future.bak throws SecurityError), NO pending mutations ->
    //     disk becomes partial-salvage corrupt envelope missing ash & selectedTurretId ->
    //     syncFromStorage() preserves ash:420 & selectedTurretId:'ridgebreaker', merges higher stats, heals disk.
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, verifiedBaseline);
      let blockFutureRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Future archive read denied', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(420);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('SecurityError');

      const partialCorruptRaw = JSON.stringify({
        v: 2,
        checksum: 'deadbeef',
        payload: { stats: { runsCompleted: 6, bestTide: 14 } },
      });
      backing.setItem(META_SAVE_KEY, partialCorruptRaw);
      backing.setItem(META_SAVE_BACKUP_KEY, partialCorruptRaw);

      blockFutureRead = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(420);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
      expect(store.getState().stats.runsCompleted).toBe(6);
      expect(store.getState().stats.bestTide).toBe(14);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);

      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(420);
      expect(reloaded.data.selectedTurretId).toBe('ridgebreaker');
      expect(reloaded.data.stats.runsCompleted).toBe(6);
      expect(reloaded.data.stats.bestTide).toBe(14);
    }

    // 1b. Partial readError (.bak throws SecurityError), NO pending mutations ->
    //     disk becomes tampered envelope with ash:"bad" & selectedTurretId:"ashrain" + salvaged unlock ->
    //     next mutation (purchaseBonus) recovers cleanly without zeroing ash or dropping the purchase.
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, verifiedBaseline);
      let blockBackupRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockBackupRead && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup read denied', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(false);

      const tamperedRaw = JSON.stringify({
        v: 2,
        checksum: 'badchecksum',
        payload: {
          ash: 'bad',
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain', 'cinderlob'],
          stats: { runsCompleted: 9 },
        },
      });
      backing.setItem(META_SAVE_KEY, tamperedRaw);
      backing.setItem(META_SAVE_BACKUP_KEY, tamperedRaw);

      blockBackupRead = false;
      const buyRes = store.purchaseBonus('hull_reinforce'); // cost 15 -> 405
      expect(buyRes.ok).toBe(true);
      expect(buyRes.costSpent).toBe(15);
      expect(buyRes.newAshBalance).toBe(405);
      expect(store.getState().ash).toBe(405);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(store.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(store.getState().unlockedTurretIds).toContain('cinderlob');
      expect(store.getState().stats.runsCompleted).toBe(9);
      expect(store.getLastSaveResult().ok).toBe(true);

      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(405);
      expect(reloaded.data.selectedTurretId).toBe('ridgebreaker');
      expect(reloaded.data.bonusLevels.hull_reinforce).toBe(1);
      expect(reloaded.data.unlockedTurretIds).toContain('cinderlob');
    }

    // 1c. Partial readError (future.bak throws SecurityError) WITH queued purchaseBonus + purchaseTurret +
    //     selectTurret + settleRun -> disk becomes tampered envelope with ash:0 & selectedTurretId:"ashrain"
    //     + higher salvaged bonus/unlock/stats -> syncFromStorage() replays ALL queued mutations on verified baseline!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, verifiedBaseline);
      let blockFutureRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Future archive read denied', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');

      // Queue 4 distinct mutations while readError is active (0 disk writes)
      const bonusRes = store.purchaseBonus('hull_reinforce'); // -15 -> 405
      expect(bonusRes.ok).toBe(true);
      const turretRes = store.purchaseTurret('mawbore'); // -120 -> 285, selects mawbore
      expect(turretRes.ok).toBe(true);
      const selectRes = store.selectTurret('ridgebreaker'); // switches back to ridgebreaker
      expect(selectRes.ok).toBe(true);
      const runSettlement = store.settleRun({ outcome: 'defeat', finalTide: 5, kills: 100 });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('SecurityError');

      const expectedAsh = 420 - 15 - 120 + runSettlement.totalAshEarned;
      expect(store.getState().ash).toBe(expectedAsh);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');

      // Corrupt primary & .bak with tampered envelope containing valid-shaped ash:0 & selectedTurretId:'ashrain'
      // plus higher monotonic salvaged progress (ashlance unlock, cooling_manifold:1, runsCompleted:8, bestTide:15)
      const tamperedZeroAshRaw = JSON.stringify({
        v: 2,
        checksum: '00000000',
        payload: {
          ash: 0,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain', 'ashlance'],
          bonusLevels: { cooling_manifold: 1 },
          stats: { runsCompleted: 8, bestTide: 15 },
        },
      });
      backing.setItem(META_SAVE_KEY, tamperedZeroAshRaw);
      backing.setItem(META_SAVE_BACKUP_KEY, tamperedZeroAshRaw);

      blockFutureRead = false;
      expect(store.syncFromStorage()).toBe(true);
      const st = store.getState();
      expect(st.ash).toBe(expectedAsh);
      expect(st.selectedTurretId).toBe('ridgebreaker');
      expect(st.bonusLevels.hull_reinforce).toBe(1);
      expect(st.bonusLevels.cooling_manifold).toBe(1);
      expect(st.unlockedTurretIds).toContain('ridgebreaker');
      expect(st.unlockedTurretIds).toContain('mawbore');
      expect(st.unlockedTurretIds).toContain('ashlance');
      expect(st.stats.runsCompleted).toBe(9); // max(5, 8) + 1 queued settleRun
      expect(st.stats.bestTide).toBe(15);
      expect(st.stats.totalKills).toBe(400); // 300 + 100
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);

      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(expectedAsh);
      expect(reloaded.data.selectedTurretId).toBe('ridgebreaker');
      expect(reloaded.data.bonusLevels.hull_reinforce).toBe(1);
      expect(reloaded.data.bonusLevels.cooling_manifold).toBe(1);
      expect(reloaded.data.unlockedTurretIds).toContain('mawbore');
      expect(reloaded.data.unlockedTurretIds).toContain('ashlance');
    }

    // 1d. Tampered envelope with inflated ash (999999) NEVER overrides a verified baseline's ash (420)
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, verifiedBaseline);
      let blockFutureRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Future archive read denied', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(storage);
      const inflatedTamperRaw = JSON.stringify({
        v: 2,
        checksum: 'badbeef0',
        payload: {
          ash: 999999,
          selectedTurretId: 'ashrain',
          stats: { runsCompleted: 7 },
        },
      });
      backing.setItem(META_SAVE_KEY, inflatedTamperRaw);
      backing.setItem(META_SAVE_BACKUP_KEY, inflatedTamperRaw);

      blockFutureRead = false;
      store.syncFromStorage();
      expect(store.getState().ash).toBe(420);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getState().stats.runsCompleted).toBe(7);
      expect(store.getLastSaveResult().ok).toBe(true);
    }

    // 1e. Partial readError boot onto tampered envelope (repaired_corrupt, salvaged ash:150, ridgebreaker)
    //     + queued purchaseBonus -> disk later loses ash & selectedTurretId -> still preserved via hasValidAsh/hasValidSelectedTurret!
    {
      const backing = createMemoryStorage();
      backing.setItem(
        META_SAVE_KEY,
        JSON.stringify({
          v: 2,
          checksum: 'bad0',
          payload: {
            ash: 150,
            selectedTurretId: 'ridgebreaker',
            unlockedTurretIds: ['ashrain', 'ridgebreaker'],
            stats: { runsCompleted: 3 },
          },
        }),
      );
      let blockBackupRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockBackupRead && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup read denied', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('repaired_corrupt');
      expect(store.getState().ash).toBe(150);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.purchaseBonus('hull_reinforce').ok).toBe(true); // queued: -15 -> 135

      // Replace primary with partial tampered payload lacking ash & selectedTurretId; .bak is garbage
      backing.setItem(
        META_SAVE_KEY,
        JSON.stringify({ v: 2, checksum: 'bad1', payload: { stats: { runsCompleted: 7 } } }),
      );
      backing.setItem(META_SAVE_BACKUP_KEY, '{broken');

      blockBackupRead = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(135);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(store.getState().stats.runsCompleted).toBe(7);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
    }
  });

  it('C1a [P0/P1]: full readError boot recovers salvaged ash & selectedTurretId from corrupted disk, replays queued offline mutations, and sets repaired_corrupt before heal persists', () => {
    const salvagedCorruptRaw = JSON.stringify({
      v: 2,
      checksum: 'deadbeef',
      payload: {
        ash: 100,
        totalAshEarned: 180,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 3, bestTide: 8 },
      },
    });

    // 2a. Full readError boot in readOnly mode -> recovers salvaged ash:100 & selectedTurretId:'ridgebreaker',
    //     sets loadStatus:'repaired_corrupt', notifies subscriber, performs 0 writes.
    {
      const backing = createMemoryStorage();
      backing.setItem(META_SAVE_KEY, salvagedCorruptRaw);
      backing.setItem(META_SAVE_BACKUP_KEY, '{unparseable');
      let blockReads = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockReads) {
            throw new DOMException('All storage reads denied', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          writes += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(storage, { readOnly: true });
      expect(store.getLoadStatus()).toBe('fresh');
      expect(store.getState().ash).toBe(0);
      const observedStatuses: string[] = [];
      store.subscribe((_state, catalog) => {
        observedStatuses.push(catalog.loadStatus);
      });

      blockReads = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLoadStatus()).toBe('repaired_corrupt');
      expect(store.getState().ash).toBe(100);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
      expect(store.getState().stats.runsCompleted).toBe(3);
      expect(observedStatuses).toEqual(['repaired_corrupt']);
      expect(writes).toBe(0);
    }

    // 2b. Full readError boot in writable mode + queued offline settleRun & purchaseBonus ->
    //     under QuotaExceededError on heal write: recovers salvaged 100 + replays offline mutations + keeps repaired_corrupt;
    //     once quota clears: heals disk cleanly and transitions to 'ok'.
    {
      const backing = createMemoryStorage();
      backing.setItem(META_SAVE_KEY, salvagedCorruptRaw);
      backing.setItem(META_SAVE_BACKUP_KEY, '{unparseable');
      let blockReads = true;
      let blockWrites = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockReads) {
            throw new DOMException('All storage reads denied', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          if (blockWrites) {
            throw new DOMException('Heal quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('fresh');
      expect(store.getLastSaveResult().ok).toBe(false);

      // Offline mutations queued while full readError is active
      const offlineRun = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 Ash -> 20
      expect(offlineRun.totalAshEarned).toBeGreaterThanOrEqual(20);
      const offlineBuy = store.purchaseBonus('hull_reinforce'); // -15 Ash -> 5, hull_reinforce: 1
      expect(offlineBuy.ok).toBe(true);

      // Reads clear onto corrupted disk while writes still fail with QuotaExceededError
      blockReads = false;
      expect(store.syncFromStorage()).toBe(true);
      const expectedAsh = 100 + offlineRun.totalAshEarned - 15;
      expect(store.getState().ash).toBe(expectedAsh);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(store.getState().stats.runsCompleted).toBe(4); // 3 salvaged + 1 queued
      expect(store.getLoadStatus()).toBe('repaired_corrupt');
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('QuotaExceededError');

      // Quota clears -> next syncFromStorage() flushes healed save and transitions loadStatus to 'ok'
      blockWrites = false;
      expect(store.syncFromStorage()).toBe(false); // state unchanged, heal persisted
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(expectedAsh);
      expect(reloaded.data.selectedTurretId).toBe('ridgebreaker');
      expect(reloaded.data.bonusLevels.hull_reinforce).toBe(1);
    }
  });

  it('C1a [P1]: full readError recovery onto completely unparseable corrupt storage transitions loadStatus from fresh to repaired_corrupt (readOnly, quota-blocked heal, and post-heal ok) and notifies subscribers', () => {
    // 3a. readOnly store: full readError ('fresh') -> completely unparseable primary "{corrupt" & backup "bad" ->
    //     transitions to 'repaired_corrupt', bumps revision & notifies subscribers even though state is unchanged, 0 writes.
    {
      const backing = createMemoryStorage();
      backing.setItem(META_SAVE_KEY, '{corrupt');
      backing.setItem(META_SAVE_BACKUP_KEY, 'bad');
      let blockReads = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockReads) {
            throw new DOMException('Storage read blocked', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          writes += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(storage, { readOnly: true });
      expect(store.getLoadStatus()).toBe('fresh');
      expect(store.getLastSaveResult().ok).toBe(true);
      const observed: Array<{ readonly rev: number; readonly loadStatus: string }> = [];
      store.subscribe((_st, catalog) => {
        observed.push({ rev: store.revision, loadStatus: catalog.loadStatus });
      });
      const rev0 = store.revision;

      blockReads = false;
      expect(store.syncFromStorage()).toBe(false); // state unchanged (default fresh data)
      expect(store.getLoadStatus()).toBe('repaired_corrupt');
      expect(store.getCatalogSnapshot().loadStatus).toBe('repaired_corrupt');
      expect(store.revision).toBe(rev0 + 1);
      expect(observed).toEqual([{ rev: rev0 + 1, loadStatus: 'repaired_corrupt' }]);
      expect(writes).toBe(0);

      // Steady-state O(1) no-op after recovery: 0 bumps, 0 notifications
      expect(store.syncFromStorage()).toBe(false);
      expect(store.revision).toBe(rev0 + 1);
      expect(observed.length).toBe(1);
    }

    // 3b. Writable store: full readError ('fresh') -> unparseable garbage with QuotaExceededError on heal write ->
    //     loadStatus becomes 'repaired_corrupt' (not 'fresh'), notifies subscribers; then transitions to 'ok' once heal succeeds!
    {
      const backing = createMemoryStorage();
      backing.setItem(META_SAVE_KEY, '{corrupt');
      backing.setItem(META_SAVE_BACKUP_KEY, 'bad');
      let blockReads = true;
      let blockWrites = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockReads) {
            throw new DOMException('Storage read blocked', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          if (blockWrites) {
            throw new DOMException('Disk full during heal', 'QuotaExceededError');
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('fresh');
      const observed: Array<{ readonly rev: number; readonly loadStatus: string; readonly saveOk: boolean }> = [];
      store.subscribe((_st, catalog) => {
        observed.push({
          rev: store.revision,
          loadStatus: catalog.loadStatus,
          saveOk: store.getLastSaveResult().ok,
        });
      });
      const rev0 = store.revision;

      blockReads = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLoadStatus()).toBe('repaired_corrupt');
      expect(store.getCatalogSnapshot().loadStatus).toBe('repaired_corrupt');
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
      expect(store.revision).toBe(rev0 + 1);
      expect(observed).toEqual([{ rev: rev0 + 1, loadStatus: 'repaired_corrupt', saveOk: false }]);

      // Quota clears -> heal write succeeds -> loadStatus transitions 'repaired_corrupt' -> 'ok' & notifies!
      blockWrites = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getCatalogSnapshot().loadStatus).toBe('ok');
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(store.revision).toBe(rev0 + 2);
      expect(observed).toEqual([
        { rev: rev0 + 1, loadStatus: 'repaired_corrupt', saveOk: false },
        { rev: rev0 + 2, loadStatus: 'ok', saveOk: true },
      ]);
      expect(loadMetaSave(backing, { readOnly: true }).status).toBe('ok');

      // Steady-state no-op afterwards
      expect(store.syncFromStorage()).toBe(false);
      expect(store.revision).toBe(rev0 + 2);
      expect(observed.length).toBe(2);
    }

    // 3c. Writable store when heal write succeeds immediately on unparseable garbage -> heals directly to 'ok'
    {
      const backing = createMemoryStorage();
      backing.setItem(META_SAVE_KEY, '{corrupt');
      backing.setItem(META_SAVE_BACKUP_KEY, 'bad');
      let blockReads = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockReads) {
            throw new DOMException('Storage read blocked', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('fresh');
      let notifyCount = 0;
      store.subscribe(() => {
        notifyCount += 1;
      });
      blockReads = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(notifyCount).toBe(1);
      expect(loadMetaSave(backing, { readOnly: true }).status).toBe('ok');
    }
  });

  it('C1c [P2]: Bug 3 — completeOnboarding() when already completed still syncs external tab changes and flushes queued pendingMutations & pendingStorageHeal while staying O(1) no-op at steady state', () => {
    // (a) Steady-state no-op: already completed, unchanged disk, nothing pending -> 0 parse, 0 writes, 0 rev bump, 0 notify
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 50,
        totalAshEarned: 50,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
    );
    let writes = 0;
    let blockWrites = false;
    const storage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockWrites) {
          throw new DOMException('Quota full', 'QuotaExceededError');
        }
        writes += 1;
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };
    const store = new MetaProgressionStore(storage);
    let listenerCalls = 0;
    store.subscribe(() => {
      listenerCalls += 1;
    });
    expect(store.getState().onboarding.completed).toBe(true);

    const revBeforeNoop = store.getRevision();
    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      const noopState = store.completeOnboarding();
      expect(noopState.onboarding.completed).toBe(true);
      expect(noopState.ash).toBe(50);
      expect(parseSpy).not.toHaveBeenCalled();
      expect(writes).toBe(0);
      expect(listenerCalls).toBe(0);
      expect(store.getRevision()).toBe(revBeforeNoop);
    } finally {
      parseSpy.mockRestore();
    }

    // (b) External tab update while already completed -> completeOnboarding() syncs Tab B's changes & notifies (0 spurious writes)
    const tabB = new MetaProgressionStore(backing);
    tabB.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 -> 70
    expect(tabB.purchaseBonus('hull_reinforce').ok).toBe(true); // -15 -> 55, lv 1

    const revBeforeExt = store.getRevision();
    const callsBeforeExt = listenerCalls;
    const writesBeforeExt = writes;
    const syncedState = store.completeOnboarding();
    expect(syncedState.ash).toBe(55);
    expect(syncedState.totalAshEarned).toBe(70);
    expect(syncedState.bonusLevels.hull_reinforce).toBe(1);
    expect(syncedState.stats.runsCompleted).toBe(1);
    expect(store.getRevision()).toBe(revBeforeExt + 1);
    expect(listenerCalls).toBe(callsBeforeExt + 1);
    expect(writes).toBe(writesBeforeExt);

    // (c) Queued pendingMutations while already completed -> quota clears -> completeOnboarding() flushes to disk!
    blockWrites = true;
    store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 -> 75 (queued)
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getState().ash).toBe(75);

    blockWrites = false;
    const revBeforeFlush = store.getRevision();
    const callsBeforeFlush = listenerCalls;
    const writesBeforeFlush = writes;
    const flushedState = store.completeOnboarding();
    expect(flushedState.ash).toBe(75);
    expect(store.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(store.getRevision()).toBe(revBeforeFlush + 1);
    expect(listenerCalls).toBe(callsBeforeFlush + 1);
    expect(writes).toBe(writesBeforeFlush + 2);
    expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(75);

    // (d) Queued pendingStorageHeal (boot v1 migration under QuotaExceededError) with onboarding already completed -> completeOnboarding() heals disk!
    const v1Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 65, totalAshEarned: 65 }),
      schemaVersion: 1,
    };
    const v1Raw = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(v1Payload),
      payload: v1Payload,
    });
    const healBacking = createMemoryStorage({ [META_SAVE_KEY]: v1Raw });
    let blockBootHeal = true;
    let healWrites = 0;
    const healStorage: StorageLike = {
      getItem: (k) => healBacking.getItem(k),
      setItem: (k, v) => {
        if (blockBootHeal) {
          throw new DOMException('Boot heal quota full', 'QuotaExceededError');
        }
        healWrites += 1;
        healBacking.setItem(k, v);
      },
      removeItem: (k) => healBacking.removeItem(k),
    };
    const healStore = new MetaProgressionStore(healStorage);
    expect(healStore.getState().onboarding.completed).toBe(true);
    expect(healStore.getLoadStatus()).toBe('migrated');
    expect(healStore.getLastSaveResult().ok).toBe(false);

    let healNotifs = 0;
    healStore.subscribe(() => {
      healNotifs += 1;
    });
    const revBeforeHeal = healStore.getRevision();
    blockBootHeal = false;
    const healedState = healStore.completeOnboarding();
    expect(healedState.ash).toBe(65);
    expect(healStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(healStore.getLoadStatus()).toBe('ok');
    expect(healStore.getRevision()).toBe(revBeforeHeal + 1);
    expect(healNotifs).toBe(1);
    expect(healWrites).toBe(2);
    expect(loadMetaSave(healBacking, { readOnly: true }).status).toBe('ok');
    expect(loadMetaSave(healBacking, { readOnly: true }).data.ash).toBe(65);
  });

  it('C1c [P2]: Bug 4 — multi-tab turret selection replay preserves latest turret selection across all dual-path sequences without redundant writes', () => {
    const makeFlakyPair = (initial: Partial<Parameters<typeof migrateAndSanitizeMetaSave>[0]>) => {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave(initial));
      let blockWrites = false;
      let writes = 0;
      const tabAStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const tabA = new MetaProgressionStore(tabAStorage);
      const tabB = new MetaProgressionStore(backing);
      return {
        backing,
        tabA,
        tabB,
        setBlock: (v: boolean) => {
          blockWrites = v;
        },
        getWrites: () => writes,
        resetWrites: () => {
          writes = 0;
        },
      };
    };

    // (4a) Tab A queues purchase_turret('mawbore'), Tab B also unlocks 'mawbore' while leaving selectedTurretId = 'ashrain' -> 'mawbore' wins!
    {
      const env = makeFlakyPair({ ash: 200, totalAshEarned: 200 });
      env.setBlock(true);
      expect(env.tabA.purchaseTurret('mawbore').ok).toBe(true); // cost 120 -> 80, selected='mawbore'
      expect(env.tabA.getLastSaveResult().ok).toBe(false);

      expect(env.tabB.purchaseTurret('mawbore').ok).toBe(true); // cost 120 -> 80
      expect(env.tabB.selectTurret('ashrain').ok).toBe(true); // disk selected='ashrain'

      env.setBlock(false);
      env.resetWrites();
      env.tabA.syncFromStorage();
      expect(env.tabA.getState().unlockedTurretIds).toContain('mawbore');
      expect(env.tabA.getState().selectedTurretId).toBe('mawbore');
      expect(env.tabA.getState().ash).toBe(80); // never double-charged
      expect(env.tabA.getLastSaveResult().ok).toBe(true);
      expect(env.getWrites()).toBe(2); // flushed selectedTurretId='mawbore' to primary + .bak
      expect(loadMetaSave(env.backing, { readOnly: true }).data.selectedTurretId).toBe('mawbore');
    }

    // (4b-i) Tab A queues [select_turret('ridgebreaker'), purchase_turret('mawbore')]; Tab B unlocks & selects 'mawbore' -> 'mawbore' wins with 0 redundant writes!
    {
      const env = makeFlakyPair({
        ash: 200,
        totalAshEarned: 200,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      env.setBlock(true);
      expect(env.tabA.selectTurret('ridgebreaker').ok).toBe(true);
      expect(env.tabA.purchaseTurret('mawbore').ok).toBe(true);
      expect(env.tabA.getState().selectedTurretId).toBe('mawbore');

      expect(env.tabB.purchaseTurret('mawbore').ok).toBe(true); // disk unlocked + selected='mawbore'

      env.setBlock(false);
      env.resetWrites();
      env.tabA.syncFromStorage();
      expect(env.tabA.getState().selectedTurretId).toBe('mawbore');
      expect(env.tabA.getState().ash).toBe(80);
      expect(env.tabA.getLastSaveResult().ok).toBe(true);
      expect(env.getWrites()).toBe(0); // remaining drained cleanly to []
    }

    // (4b-ii) Tab A queues [select_turret('ridgebreaker'), purchase_turret('mawbore')]; Tab B unlocks 'mawbore' & re-selects 'ashrain' -> 'mawbore' wins (not 'ridgebreaker' or 'ashrain')!
    {
      const env = makeFlakyPair({
        ash: 200,
        totalAshEarned: 200,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      env.setBlock(true);
      expect(env.tabA.selectTurret('ridgebreaker').ok).toBe(true);
      expect(env.tabA.purchaseTurret('mawbore').ok).toBe(true);

      expect(env.tabB.purchaseTurret('mawbore').ok).toBe(true);
      expect(env.tabB.selectTurret('ashrain').ok).toBe(true);

      env.setBlock(false);
      env.tabA.syncFromStorage();
      expect(env.tabA.getState().selectedTurretId).toBe('mawbore');
      expect(env.tabA.getState().ash).toBe(80);
      expect(env.tabA.getLastSaveResult().ok).toBe(true);
      expect(loadMetaSave(env.backing, { readOnly: true }).data.selectedTurretId).toBe('mawbore');
    }

    // (4c) Tab A queues [select_turret('ridgebreaker'), purchase_turret('mawbore')]; Tab B spends Ash so 'mawbore' is unaffordable -> 'ridgebreaker' selection is preserved!
    {
      const env = makeFlakyPair({
        ash: 200,
        totalAshEarned: 200,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      env.setBlock(true);
      expect(env.tabA.selectTurret('ridgebreaker').ok).toBe(true);
      expect(env.tabA.purchaseTurret('mawbore').ok).toBe(true); // cost 120

      // Tab B spends 132 Ash (15 + 17 + 15 + 20 + 65), leaving 68 Ash (< 120) and selectedTurretId='ashrain'
      expect(env.tabB.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(env.tabB.purchaseBonus('barrel_calibration').ok).toBe(true);
      expect(env.tabB.purchaseBonus('cooling_manifold').ok).toBe(true);
      expect(env.tabB.purchaseBonus('ash_salvage').ok).toBe(true);
      expect(env.tabB.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
      expect(env.tabB.getState().ash).toBe(68);

      env.setBlock(false);
      env.tabA.syncFromStorage();
      expect(env.tabA.getState().unlockedTurretIds).not.toContain('mawbore');
      expect(env.tabA.getState().ash).toBe(68);
      expect(env.tabA.getState().selectedTurretId).toBe('ridgebreaker');
      expect(env.tabA.getLastSaveResult().ok).toBe(true);
      expect(loadMetaSave(env.backing, { readOnly: true }).data.selectedTurretId).toBe(
        'ridgebreaker',
      );
    }

    // (4d) Double purchase [purchase_turret('ridgebreaker'), purchase_turret('mawbore')] when 'mawbore' is already unlocked externally -> 'mawbore' wins across repeated quota-blocked replays!
    {
      const env = makeFlakyPair({ ash: 220, totalAshEarned: 220 });
      env.setBlock(true);
      expect(env.tabA.purchaseTurret('ridgebreaker').ok).toBe(true); // cost 80 -> 140
      expect(env.tabA.purchaseTurret('mawbore').ok).toBe(true); // cost 120 -> 20, selected='mawbore'

      expect(env.tabB.purchaseTurret('mawbore').ok).toBe(true); // disk: ash=100, unlocked=['ashrain','mawbore'], selected='mawbore'

      // Sync round 1 (quota still blocked): ridgebreaker replayed, mawbore still wins!
      env.tabA.syncFromStorage();
      expect(env.tabA.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(env.tabA.getState().unlockedTurretIds).toContain('mawbore');
      expect(env.tabA.getState().ash).toBe(20);
      expect(env.tabA.getState().selectedTurretId).toBe('mawbore');
      expect(env.tabA.getLastSaveResult().ok).toBe(false);

      // Sync round 2 (Tab B settles +20 Ash while quota STILL blocked): remaining must keep select_turret('mawbore') after purchase_turret('ridgebreaker')!
      env.tabB.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // disk ash=120
      env.tabA.syncFromStorage();
      expect(env.tabA.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(env.tabA.getState().unlockedTurretIds).toContain('mawbore');
      expect(env.tabA.getState().ash).toBe(40); // 120 - 80
      expect(env.tabA.getState().selectedTurretId).toBe('mawbore');

      // Sync round 3 (quota clears): flushes cleanly with both unlocked and 'mawbore' selected!
      env.setBlock(false);
      env.tabA.syncFromStorage();
      expect(env.tabA.getLastSaveResult().ok).toBe(true);
      const reloaded = loadMetaSave(env.backing, { readOnly: true }).data;
      expect(reloaded.unlockedTurretIds).toContain('ridgebreaker');
      expect(reloaded.unlockedTurretIds).toContain('mawbore');
      expect(reloaded.ash).toBe(40);
      expect(reloaded.selectedTurretId).toBe('mawbore');
    }

    // (4e) [purchase_turret('mawbore'), select_turret('ashrain')] when 'mawbore' is already unlocked externally with selected='ashrain' -> 'ashrain' wins with 0 redundant writes!
    {
      const env = makeFlakyPair({ ash: 200, totalAshEarned: 200 });
      env.setBlock(true);
      expect(env.tabA.purchaseTurret('mawbore').ok).toBe(true);
      expect(env.tabA.selectTurret('ashrain').ok).toBe(true);

      expect(env.tabB.purchaseTurret('mawbore').ok).toBe(true);
      expect(env.tabB.selectTurret('ashrain').ok).toBe(true);

      env.setBlock(false);
      env.resetWrites();
      env.tabA.syncFromStorage();
      expect(env.tabA.getState().unlockedTurretIds).toContain('mawbore');
      expect(env.tabA.getState().selectedTurretId).toBe('ashrain');
      expect(env.tabA.getState().ash).toBe(80);
      expect(env.tabA.getLastSaveResult().ok).toBe(true);
      expect(env.getWrites()).toBe(0);
    }

    // (4f) [purchase_turret('ridgebreaker'), select_turret('ashrain')] when 'ridgebreaker' is NOT unlocked externally -> 'ashrain' preserved across multi-sync quota block & flush!
    {
      const env = makeFlakyPair({ ash: 100, totalAshEarned: 100 });
      env.setBlock(true);
      expect(env.tabA.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(env.tabA.selectTurret('ashrain').ok).toBe(true);

      env.tabB.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // disk ash=120, selected='ashrain'
      env.tabA.syncFromStorage();
      expect(env.tabA.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(env.tabA.getState().ash).toBe(40);
      expect(env.tabA.getState().selectedTurretId).toBe('ashrain');

      env.tabB.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // disk ash=140, selected='ashrain'
      env.setBlock(false);
      env.tabA.syncFromStorage();
      expect(env.tabA.getLastSaveResult().ok).toBe(true);
      const reloaded = loadMetaSave(env.backing, { readOnly: true }).data;
      expect(reloaded.unlockedTurretIds).toContain('ridgebreaker');
      expect(reloaded.ash).toBe(60);
      expect(reloaded.selectedTurretId).toBe('ashrain');
    }
  });

  it('C1c [P2]: Bug 6 — syncExternalStorage() draining pendingMutations preserves !lastSaveResult.ok on unhealthy external storage and clears it on healthy external storage', () => {
    const setupQueuedBonus = () => {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let blockWrites = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(storage);
      expect(store.purchaseBonus('hull_reinforce').ok).toBe(true); // cost 15 -> 85, queued
      expect(store.getLastSaveResult().ok).toBe(false);
      blockWrites = false;
      return { backing, store, getWrites: () => writes };
    };

    const purchasedState = migrateAndSanitizeMetaSave({
      ash: 85,
      totalAshEarned: 100,
      bonusLevels: {
        hull_reinforce: 1,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 0,
      },
    });
    const healthyV2Raw = JSON.stringify(createMetaSaveEnvelope(purchasedState));

    // (a) Unhealthy 'migrated' (v1 envelope on disk already has hull_reinforce: 1) -> drains pendingMutations, keeps lastSaveResult.ok === false
    {
      const { backing, store } = setupQueuedBonus();
      const v1Payload = { ...purchasedState, schemaVersion: 1 };
      const v1Raw = JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      });
      backing.setItem(META_SAVE_KEY, v1Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v1Raw);

      store.syncFromStorage();
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(store.getState().ash).toBe(85);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
    }

    // (b) Unhealthy 'recovered_from_backup' (primary corrupted, .bak has hull_reinforce: 1) -> keeps lastSaveResult.ok === false
    {
      const { backing, store } = setupQueuedBonus();
      backing.setItem(META_SAVE_KEY, '{corrupt-primary');
      backing.setItem(META_SAVE_BACKUP_KEY, healthyV2Raw);

      store.syncFromStorage();
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(store.getLastSaveResult().ok).toBe(false);
    }

    // (c) Unhealthy 'ok' with rawPrimary !== rawBackup (missing .bak) -> keeps lastSaveResult.ok === false, then clears once .bak heals
    {
      const { backing, store } = setupQueuedBonus();
      backing.setItem(META_SAVE_KEY, healthyV2Raw);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      store.syncFromStorage();
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(store.getLastSaveResult().ok).toBe(false);

      // Once external .bak is mirrored to match primary, next sync clears stale error cleanly
      backing.setItem(META_SAVE_BACKUP_KEY, healthyV2Raw);
      store.syncFromStorage();
      expect(store.getLastSaveResult()).toEqual({ ok: true });
    }

    // (d) Healthy 'ok' (rawPrimary === rawBackup with hull_reinforce: 1) -> drains pendingMutations AND clears lastSaveResult.ok to true with 0 writes!
    {
      const { backing, store, getWrites } = setupQueuedBonus();
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      backing.setItem(META_SAVE_KEY, healthyV2Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, healthyV2Raw);

      store.syncFromStorage();
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(notifs).toBe(1);
      expect(getWrites()).toBe(0);
    }
  });

  it('C1c [P2]: Bug 7 — entering future_version_conflict from write error notifies once while v99->v100 stays 0-churn, and case empty clears boot future-.bak restore error', () => {
    const makeFutureRaw = (version: number, ash: number): string => {
      const payload = {
        ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: ash }),
        schemaVersion: version,
      };
      return JSON.stringify({
        v: version,
        checksum: computeMetaChecksum(payload),
        payload,
      });
    };

    // (7a contract) Entering future_version_conflict from an existing write error (wasExternalFuture: false -> true)
    // notifies once & bumps revision, while v99 -> v100 while already in conflict updates error with 0 spurious bumps; readOnly never notifies
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 }));
      let blockWrites = true;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(flakyStorage);
      const roStore = new MetaProgressionStore(backing, { readOnly: true });

      // Put store into a non-future write error first (ok: false, wasExternalFuture === false)
      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('QuotaExceededError');

      const errors: Array<string | undefined> = [];
      let roNotifs = 0;
      store.subscribe(() => {
        errors.push(store.getLastSaveResult().error);
      });
      roStore.subscribe(() => {
        roNotifs += 1;
      });

      const v99Raw = makeFutureRaw(99, 120);
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      blockWrites = false;
      const rev0 = store.getRevision();
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getRevision()).toBe(rev0 + 1);
      expect(store.getLastSaveResult().error).toBe(
        `future_version_conflict: schema v99 > v${META_SAVE_SCHEMA_VERSION}`,
      );
      expect(errors).toEqual([`future_version_conflict: schema v99 > v${META_SAVE_SCHEMA_VERSION}`]);
      expect(roStore.syncFromStorage()).toBe(false);
      expect(roNotifs).toBe(0);

      // Upgrade external storage from v99 -> v100 while already in conflict -> 0 spurious revision bumps / notifications
      const v100Raw = makeFutureRaw(100, 240);
      backing.setItem(META_SAVE_KEY, v100Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v100Raw);
      const revAfterV99 = store.getRevision();
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getRevision()).toBe(revAfterV99);
      expect(store.getLastSaveResult().error).toBe(
        `future_version_conflict: schema v100 > v${META_SAVE_SCHEMA_VERSION}`,
      );
      expect(errors).toHaveLength(1);
      expect(roStore.syncFromStorage()).toBe(false);
      expect(roNotifs).toBe(0);
    }

    // (7b) case 'empty' clears stale boot future-.bak restore error ({ ok: false, primarySaved: false, backupSaved: true })
    for (const rawFutureBak of [
      makeFutureRaw(3, 150),
      JSON.stringify({ schemaVersion: 3, ash: 175, totalAshEarned: 175 }),
    ]) {
      const backing = createMemoryStorage({
        [META_SAVE_BACKUP_KEY]: rawFutureBak,
      });
      let writes = 0;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          if (k === META_SAVE_KEY) {
            throw new DOMException('Boot future primary restore quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(flakyStorage);
      expect(store.getLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(false);
      expect(store.getLastSaveResult().backupSaved).toBe(true);

      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBeforeEmpty = store.getRevision();
      const writesBeforeEmpty = writes;

      backing.removeItem(META_SAVE_KEY);
      backing.removeItem(META_SAVE_BACKUP_KEY);
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(store.getRevision()).toBe(revBeforeEmpty + 1);
      expect(notifs).toBe(1);
      expect(writes).toBe(writesBeforeEmpty);
    }

    // Negative-zero numeric fields normalize cleanly to +0 in migrateAndSanitizeMetaSave
    {
      const sanitizedNegZero = migrateAndSanitizeMetaSave({
        ash: -0,
        totalAshEarned: -0,
        bonusLevels: {
          hull_reinforce: -0,
          barrel_calibration: -0,
          cooling_manifold: -0,
          ash_salvage: -0,
        },
        stats: {
          runsCompleted: -0,
          victories: -0,
          bestTide: -0,
          totalKills: -0,
        },
      });
      expect(Object.is(sanitizedNegZero.ash, 0)).toBe(true);
      expect(Object.is(sanitizedNegZero.totalAshEarned, 0)).toBe(true);
      expect(Object.is(sanitizedNegZero.bonusLevels.hull_reinforce, 0)).toBe(true);
      expect(Object.is(sanitizedNegZero.bonusLevels.barrel_calibration, 0)).toBe(true);
      expect(Object.is(sanitizedNegZero.bonusLevels.cooling_manifold, 0)).toBe(true);
      expect(Object.is(sanitizedNegZero.bonusLevels.ash_salvage, 0)).toBe(true);
      expect(Object.is(sanitizedNegZero.stats.runsCompleted, 0)).toBe(true);
      expect(Object.is(sanitizedNegZero.stats.victories, 0)).toBe(true);
      expect(Object.is(sanitizedNegZero.stats.bestTide, 0)).toBe(true);
      expect(Object.is(sanitizedNegZero.stats.totalKills, 0)).toBe(true);
    }
  });

  it('C1c [P2]: Adversarial, corrupt, legacy alias, Batch-2A preservation, and checksum boundary suite', () => {
    // (a) Prototype pollution payloads never pollute Object.prototype and still salvage valid fields
    {
      const pollutedJson =
        '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"ash":50}';
      const parsed = JSON.parse(pollutedJson) as unknown;
      const migrated = migrateAndSanitizeMetaSave(parsed);
      expect(migrated.ash).toBe(50);
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
      expect((Object.prototype as Record<string, unknown>)['polluted']).toBeUndefined();

      const st = createMemoryStorage({ [META_SAVE_KEY]: pollutedJson });
      const loaded = loadMetaSave(st);
      expect(loaded.status).toBe('migrated');
      expect(loaded.data.ash).toBe(50);
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();

      const chk = computeMetaChecksum(parsed);
      expect(chk).toMatch(/^[0-9a-f]{8}$/);
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    }

    // (b) Deeply nested / oversized garbage arrays & extreme numeric boundaries
    {
      let deepObj: Record<string, unknown> = { leaf: 1 };
      for (let d = 0; d < 30; d += 1) {
        deepObj = { nested: deepObj };
      }
      const hugeCards: unknown[] = [];
      for (let i = 0; i < 5000; i += 1) {
        hugeCards.push(
          i % 4 === 0
            ? `bad card! ${i}`
            : i % 4 === 1
              ? 'x'.repeat(120)
              : i % 4 === 2
                ? null
                : { id: i },
        );
      }
      for (let i = 0; i < 300; i += 1) {
        hugeCards.push(`future-unknown-card-${i}`);
      }
      hugeCards.push('tide-glass-bounty'); // META_GATED_CARD_IDS placed AFTER 5,300 entries

      const sanitized = migrateAndSanitizeMetaSave({
        ash: MAX_SAFE_META_INT + 999_999,
        totalAshEarned: Number.MAX_VALUE,
        unlockedCardIds: hugeCards,
        bonusLevels: {
          hull_reinforce: Number.NaN,
          barrel_calibration: Number.POSITIVE_INFINITY,
          cooling_manifold: -5,
          ash_salvage: 2.9,
        },
        stats: {
          runsCompleted: 12.9,
          victories: Number.NEGATIVE_INFINITY,
          bestTide: MAX_BEST_TIDE + 5000,
          totalKills: -999,
        },
        onboarding: deepObj,
        extraDeepGarbage: deepObj,
      });

      expect(sanitized.ash).toBe(MAX_SAFE_META_INT);
      expect(sanitized.totalAshEarned).toBe(MAX_SAFE_META_INT);
      expect(sanitized.bonusLevels).toEqual({
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 2,
      });
      expect(sanitized.stats).toEqual({
        runsCompleted: 12,
        victories: 0,
        bestTide: MAX_BEST_TIDE,
        totalKills: 0,
      });
      expect(sanitized.unlockedCardIds.length).toBeLessThanOrEqual(MAX_UNLOCKED_CARDS);
      for (const starterId of STARTER_CARD_IDS) {
        expect(sanitized.unlockedCardIds).toContain(starterId);
      }
      expect(sanitized.unlockedCardIds).toContain('tide-glass-bounty');
      expect(sanitized.unlockedCardIds.some((id) => id.includes('bad card!'))).toBe(false);
    }

    // (c) Unicode / surrogate-pair / CJK strings & key-order invariance in computeMetaChecksum & canonicalStringify
    {
      const objA = {
        z: '灰烬潮汐 🔥🚀𐐷 "quoted"\\line\n',
        a: {
          second: [1, 'β', { k2: true, k1: false }],
          first: '日本語・中文',
        },
      };
      const objB = {
        a: {
          first: '日本語・中文',
          second: [1, 'β', { k1: false, k2: true }],
        },
        z: '灰烬潮汐 🔥🚀𐐷 "quoted"\\line\n',
      };
      expect(canonicalStringify(objA)).toBe(canonicalStringify(objB));
      expect(computeMetaChecksum(objA)).toBe(computeMetaChecksum(objB));
      expect(computeMetaChecksum(objA)).toMatch(/^[0-9a-f]{8}$/);

      // Array order sensitivity & high-byte (> 0xff) discrimination
      expect(computeMetaChecksum({ arr: [1, 2] })).not.toBe(computeMetaChecksum({ arr: [2, 1] }));
      expect(computeMetaChecksum({ s: '\u0141' })).not.toBe(computeMetaChecksum({ s: '\u0241' }));
      expect(computeMetaChecksum({ s: '🔥' })).not.toBe(computeMetaChecksum({ s: '🚀' }));
    }

    // (d) Legacy v0 alias priority: primary key wins when valid; invalid primary falls back to legacy alias
    {
      const primaryWins = migrateAndSanitizeMetaSave({
        ash: 111,
        currency: 222,
        ashBalance: 333,
        totalAshEarned: 444,
        lifetimeAsh: 555,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedTurrets: ['ashrain', 'mawbore'],
        selectedTurretId: 'ridgebreaker',
        selectedTurret: 'ashrain',
        unlockedCardIds: ['chassis-cold-bore-chamber'],
        unlockedCards: ['tide-glass-bounty'],
        bonusLevels: { hull_reinforce: 3, barrel_calibration: 'invalid' },
        bonuses: { hull_reinforce: 1, barrel_calibration: 2, cooling_manifold: 4 },
        stats: { runsCompleted: 9, victories: -1 },
        runsCompleted: 2,
        victories: 5,
        bestTide: 11,
        totalKills: 700,
      });
      expect(primaryWins.ash).toBe(111);
      expect(primaryWins.totalAshEarned).toBe(444);
      expect(primaryWins.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
      expect(primaryWins.selectedTurretId).toBe('ridgebreaker');
      expect(primaryWins.unlockedCardIds).toContain('chassis-cold-bore-chamber');
      expect(primaryWins.unlockedCardIds).not.toContain('tide-glass-bounty');
      expect(primaryWins.bonusLevels).toEqual({
        hull_reinforce: 3,
        barrel_calibration: 2,
        cooling_manifold: 4,
        ash_salvage: 0,
      });
      expect(primaryWins.stats).toEqual({
        runsCompleted: 9,
        victories: 5,
        bestTide: 11,
        totalKills: 700,
      });

      const fallbackCurrency = migrateAndSanitizeMetaSave({
        ash: -10,
        currency: 222,
        ashBalance: 333,
        totalAshEarned: 'nope',
        lifetimeAsh: 555,
        unlockedTurretIds: ['invalid-turret'],
        unlockedTurrets: ['mawbore'],
        selectedTurretId: 'nonexistent',
        selectedTurret: 'mawbore',
        unlockedCardIds: ['not a valid card id!'],
        unlockedCards: ['tide-glass-bounty'],
      });
      expect(fallbackCurrency.ash).toBe(222);
      expect(fallbackCurrency.totalAshEarned).toBe(555);
      expect(fallbackCurrency.unlockedTurretIds).toEqual(['ashrain', 'mawbore']);
      expect(fallbackCurrency.selectedTurretId).toBe('mawbore');
      expect(fallbackCurrency.unlockedCardIds).toContain('tide-glass-bounty');

      const fallbackAshBalance = migrateAndSanitizeMetaSave({
        ash: Number.NaN,
        currency: -1,
        ashBalance: 333,
      });
      expect(fallbackAshBalance.ash).toBe(333);
      expect(fallbackAshBalance.totalAshEarned).toBe(333);
    }

    // (e) Batch-2A / future expansion card preservation through v0->v2 migration and dual-corrupt salvage without starving STARTER or META_GATED cards
    {
      const batch2aCards = ['batch2a-slag-mortar', 'batch2a-thermal-siphon'];
      const v0Storage = createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          ash: 90,
          unlockedCardIds: [
            ...batch2aCards,
            'chassis-cold-bore-chamber',
            'ballistics-high-velocity',
          ],
        }),
      });
      const migratedV0 = loadMetaSave(v0Storage);
      expect(migratedV0.status).toBe('migrated');
      for (const id of [
        ...STARTER_CARD_IDS,
        'chassis-cold-bore-chamber',
        'ballistics-high-velocity',
        ...batch2aCards,
      ]) {
        expect(migratedV0.data.unlockedCardIds).toContain(id);
      }
      // Reloaded persisted v2 save preserves Batch-2A cards verbatim
      const reloadedV2 = loadMetaSave(v0Storage, { readOnly: true });
      expect(reloadedV2.status).toBe('ok');
      for (const id of batch2aCards) {
        expect(reloadedV2.data.unlockedCardIds).toContain(id);
      }

      // Dual-corrupt salvage with Batch-2A cards + gated cards across primary & .bak
      const corruptStorage = createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          v: 2,
          checksum: 'bad00001',
          payload: {
            schemaVersion: 2,
            ash: 140,
            unlockedCardIds: ['batch2a-slag-mortar', 'survival-recoil-bulwark'],
          },
        }),
        [META_SAVE_BACKUP_KEY]: JSON.stringify({
          v: 2,
          checksum: 'bad00002',
          payload: {
            schemaVersion: 2,
            ash: 120,
            unlockedCardIds: ['batch2a-thermal-siphon', 'ballistics-shrapnel-deathburst'],
          },
        }),
      });
      const salvaged = loadMetaSave(corruptStorage);
      expect(salvaged.status).toBe('repaired_corrupt');
      for (const id of [
        ...STARTER_CARD_IDS,
        'survival-recoil-bulwark',
        'ballistics-shrapnel-deathburst',
        ...batch2aCards,
      ]) {
        expect(salvaged.data.unlockedCardIds).toContain(id);
      }

      // Dual-corrupt salvage saturated with 300 extra unknown cards NEVER starves STARTER_CARD_IDS or META_GATED_CARD_IDS
      const saturatedExtras = Array.from({ length: 300 }, (_, i) => `batch2a-extra-${i}`);
      const saturatedCorrupt = createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          v: 2,
          checksum: 'bad00003',
          payload: {
            schemaVersion: 2,
            ash: 200,
            unlockedCardIds: [...saturatedExtras, ...Array.from(META_GATED_CARD_IDS)],
          },
        }),
      });
      const salvagedSaturated = loadMetaSave(saturatedCorrupt);
      expect(salvagedSaturated.status).toBe('repaired_corrupt');
      expect(salvagedSaturated.data.unlockedCardIds.length).toBeLessThanOrEqual(MAX_UNLOCKED_CARDS);
      for (const id of [...STARTER_CARD_IDS, ...Array.from(META_GATED_CARD_IDS)]) {
        expect(salvagedSaturated.data.unlockedCardIds).toContain(id);
      }
    }
  });

  it('R3.2-A [P1]: Bug 1 — stale .bak failover after .bak-only QuotaExceededError preserves in-memory Ash & heals primary + .bak without breaking multi-tab spend conservation', () => {
    // (1a) Run 1 (50 Ash, healthy) -> Run 2 (+50 -> 100 Ash, .bak-only QuotaExceededError) ->
    //      primary corrupted externally -> syncFromStorage() preserves 100 Ash & heals primary + .bak!
    {
      const backing = createMemoryStorage();
      let blockBackupWrite = false;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackupWrite && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(flakyStorage);
      const run1 = store.settleRun({ outcome: 'defeat', finalTide: 11, kills: 150 }); // 44 + 6 = 50 Ash
      expect(run1.totalAshEarned).toBe(50);
      expect(store.getState().ash).toBe(50);
      expect(store.getLastSaveResult().ok).toBe(true);

      blockBackupWrite = true;
      const run2 = store.settleRun({ outcome: 'defeat', finalTide: 11, kills: 150 }); // +50 -> 100 Ash
      expect(run2.totalAshEarned).toBe(50);
      expect(store.getState().ash).toBe(100);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      // Corrupt primary externally while .bak still holds our own stale 50-Ash snapshot,
      // and .bak is STILL quota-blocked -> heals primary back to 100 Ash while keeping ok:false!
      backing.setItem(META_SAVE_KEY, '{corrupt-while-bak-full');
      store.syncFromStorage();
      expect(store.getState().ash).toBe(100);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(100);

      // Corrupt primary again after .bak quota clears -> heals BOTH primary & .bak cleanly!
      backing.setItem(META_SAVE_KEY, '{corrupt');
      blockBackupWrite = false;

      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      store.syncFromStorage();
      expect(store.getState().ash).toBe(100);
      expect(store.getState().totalAshEarned).toBe(100);
      expect(store.getState().stats.runsCompleted).toBe(2);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(notifs).toBe(1);

      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(100);
      expect(reloaded.data.stats.runsCompleted).toBe(2);
      expect(backing.getItem(META_SAVE_KEY)).toBe(backing.getItem(META_SAVE_BACKUP_KEY));
    }

    // (1b) Run 2 (.bak-only quota) -> Run 3 (all writes quota-blocked, queued in pendingMutations) ->
    //      primary corrupted repeatedly while quota still full -> keeps 120 Ash & ok:false, then heals once quota clears!
    {
      const backing = createMemoryStorage();
      let blockBackupWrite = false;
      let blockAllWrites = false;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockAllWrites || (blockBackupWrite && k === META_SAVE_BACKUP_KEY)) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(flakyStorage);
      store.settleRun({ outcome: 'defeat', finalTide: 11, kills: 150 }); // 50 Ash
      blockBackupWrite = true;
      store.settleRun({ outcome: 'defeat', finalTide: 11, kills: 150 }); // 100 Ash (primary ok, .bak stale 50)
      blockAllWrites = true;
      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 -> 120 Ash (queued)
      expect(store.getState().ash).toBe(120);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(false);

      backing.setItem(META_SAVE_KEY, '{corrupt-1');
      store.syncFromStorage();
      expect(store.getState().ash).toBe(120);
      expect(store.getLastSaveResult().ok).toBe(false);

      backing.setItem(META_SAVE_KEY, '{corrupt-2');
      store.syncFromStorage();
      expect(store.getState().ash).toBe(120);
      expect(store.getLastSaveResult().ok).toBe(false);

      blockBackupWrite = false;
      blockAllWrites = false;
      store.syncFromStorage();
      expect(store.getState().ash).toBe(120);
      expect(store.getLastSaveResult().ok).toBe(true);
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(120);
      expect(reloaded.data.stats.runsCompleted).toBe(3);
    }

    // (1c) Negative guard: when .bak was written by ANOTHER tab (rawBackup !== lastSyncedBackupRaw),
    //      external .bak stays authoritative to preserve multi-tab spend conservation!
    {
      const backing = createMemoryStorage();
      let blockBackupWrite = false;
      const tabAStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackupWrite && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const tabA = new MetaProgressionStore(tabAStorage);
      tabA.settleRun({ outcome: 'defeat', finalTide: 11, kills: 150 }); // 50 Ash
      blockBackupWrite = true;
      tabA.settleRun({ outcome: 'defeat', finalTide: 11, kills: 150 }); // 100 Ash (primary=100, .bak=50)
      blockBackupWrite = false;

      // Tab B loads 100 Ash from primary, buys ridgebreaker (-80 -> 20 Ash), writes both primary & .bak
      const tabB = new MetaProgressionStore(backing);
      expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabB.getState().ash).toBe(20);

      // Corrupt primary -> .bak now holds Tab B's 20-Ash save (NOT Tab A's stale 50-Ash backup)
      backing.setItem(META_SAVE_KEY, '{corrupt');
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().ash).toBe(20);
      expect(tabA.getState().selectedTurretId).toBe('ridgebreaker');
      expect(tabA.getState().unlockedTurretIds).toContain('ridgebreaker');
    }
  });

  it('R3.2-A [P2]: Bug 4 — boot readError deferred settleRun recalculates with recovered ash_salvage on first recovery and never retroactively inflates on later multi-tab upgrades', () => {
    // (4a) Multiple runs settled during full boot readError recalculate against recovered ash_salvage: 2 (+20%)
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 300,
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 2,
          },
          stats: { runsCompleted: 5, victories: 0, bestTide: 12, totalKills: 400 },
        }),
      );
      let blockReads = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockReads) {
            throw new DOMException('Storage read blocked', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(storage);
      expect(store.getState().ash).toBe(0);
      expect(store.getState().bonusLevels.ash_salvage).toBe(0);

      // Offline runs calculated against synthetic salvageLevel=0
      const runA = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // base 20
      const runB = store.settleRun({ outcome: 'victory', finalTide: 20, kills: 500 }); // base 195
      expect(runA.totalAshEarned).toBe(20);
      expect(runB.totalAshEarned).toBe(195);

      // Reads recover -> real disk save has ash_salvage: 2 (1.2x): runA=24, runB=234 -> 100+24+234 = 358
      blockReads = false;
      expect(store.syncFromStorage()).toBe(true);
      const st = store.getState();
      expect(st.bonusLevels.ash_salvage).toBe(2);
      expect(st.ash).toBe(358);
      expect(st.totalAshEarned).toBe(558);
      expect(st.stats).toEqual({
        runsCompleted: 7,
        victories: 1,
        bestTide: 20,
        totalKills: 1000,
      });
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(358);
    }

    // (4b) First recovery under QuotaExceededError strips rawSummary so a later Tab B ash_salvage upgrade NEVER retroactively inflates!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 200,
          totalAshEarned: 200,
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 1,
          },
          stats: { runsCompleted: 2, victories: 0, bestTide: 8, totalKills: 150 },
        }),
      );
      let blockReads = true;
      let blockWrites = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockReads) {
            throw new DOMException('Read blocked', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(storage);
      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // offline 20

      // First recovery (reads open, writes still quota-blocked): recalculates at Lv.1 -> +22 Ash (222 total)
      blockReads = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(222);
      expect(store.getLastSaveResult().ok).toBe(false);

      // Later, Tab B upgrades ash_salvage Lv.1 -> Lv.2 (-120 -> 80 Ash on disk)
      const tabB = new MetaProgressionStore(backing);
      expect(tabB.purchaseBonus('ash_salvage').ok).toBe(true);
      expect(tabB.getState().ash).toBe(80);
      expect(tabB.getState().bonusLevels.ash_salvage).toBe(2);

      // Quota clears in Tab A -> replays fixed +22 (NOT +24 from Tab B's later Lv.2 upgrade!)
      blockWrites = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().bonusLevels.ash_salvage).toBe(2);
      expect(store.getState().ash).toBe(102); // 80 + 22, NOT 80 + 24!
      expect(store.getLastSaveResult().ok).toBe(true);
    }

    // (4c) Offline purchase of ash_salvage Lv.1 between two runs when disk ALREADY owned Lv.1
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 120,
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 1,
          },
          stats: { runsCompleted: 3, victories: 0, bestTide: 6, totalKills: 200 },
        }),
      );
      let blockReads = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockReads) {
            throw new DOMException('Read blocked', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(storage);
      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // offline +20 -> 20
      expect(store.purchaseBonus('ash_salvage').ok).toBe(true); // offline Lv.1, -20 -> 0
      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // offline +22 -> 22

      blockReads = false;
      expect(store.syncFromStorage()).toBe(true);
      // Both runs recalculate at Lv.1 (+22 each) and duplicate Lv.1 purchase is skipped -> 100 + 22 + 22 = 144
      expect(store.getState().ash).toBe(144);
      expect(store.getState().bonusLevels.ash_salvage).toBe(1);
    }
  });

  it('R3.2-A R2 [P1]: tracks diverged stale .bak across syncExternalStorage, boot migrated/readOnly, and recoverFromReadError to prevent Ash duplication and Ash wipe', () => {
    // (a) Multi-tab .bak-only quota spend: Tab A buys hull_reinforce (-15 -> 85); Tab B buys ridgebreaker (-80 -> 5);
    //     Tab A syncs -> primary corrupts -> Tab A syncs: MUST NOT duplicate +95 Ash (stays 5 Ash, preserves unlocks)!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
        }),
      );
      let blockBackupWrite = false;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackupWrite && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const tabA = new MetaProgressionStore(flakyStorage);
      const tabB = new MetaProgressionStore(flakyStorage);
      expect(tabA.getState().ash).toBe(100);
      expect(tabB.getState().ash).toBe(100);

      blockBackupWrite = true;
      expect(tabA.purchaseBonus('hull_reinforce').ok).toBe(true); // -15 -> 85
      expect(tabA.getState().ash).toBe(85);
      expect(tabA.getLastSaveResult().primarySaved).toBe(true);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);

      expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true); // syncs 85, -80 -> 5
      expect(tabB.getState().ash).toBe(5);
      expect(tabB.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(tabB.getState().unlockedTurretIds).toContain('ridgebreaker');

      // Tab A syncs Tab B's 5-Ash primary while .bak is STILL stale 100-Ash
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().ash).toBe(5);
      expect(tabA.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(tabA.getState().selectedTurretId).toBe('ridgebreaker');

      // Primary corrupts while .bak still has stale 100-Ash -> Tab A MUST NOT duplicate +95 Ash!
      backing.setItem(META_SAVE_KEY, '{corrupt-after-multi-tab-spend');
      tabA.syncFromStorage();
      expect(tabA.getState().ash).toBe(5);
      expect(tabA.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(tabA.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(tabA.getState().selectedTurretId).toBe('ridgebreaker');
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(5);

      // Once .bak quota clears, a subsequent corruption heals BOTH primary and .bak to 5 Ash
      backing.setItem(META_SAVE_KEY, '{corrupt-again');
      blockBackupWrite = false;
      tabA.syncFromStorage();
      expect(tabA.getState().ash).toBe(5);
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(backing.getItem(META_SAVE_KEY)).toBe(backing.getItem(META_SAVE_BACKUP_KEY));
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(5);
    }

    // (b) Multi-tab .bak-only quota earn: Tab B settles +50 -> 100; Tab A syncs -> primary corrupts -> Tab A syncs:
    //     MUST NOT wipe 100 Ash back to 50 Ash!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 50,
          totalAshEarned: 50,
          stats: { runsCompleted: 1, victories: 0, bestTide: 11, totalKills: 150 },
        }),
      );
      let blockBackupWrite = false;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackupWrite && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const tabA = new MetaProgressionStore(flakyStorage);
      const tabB = new MetaProgressionStore(flakyStorage);
      blockBackupWrite = true;

      const settled = tabB.settleRun({ outcome: 'defeat', finalTide: 11, kills: 150 }); // +50 -> 100
      expect(settled.totalAshEarned).toBe(50);
      expect(tabB.getState().ash).toBe(100);

      // Tab A observes verified 100-Ash primary with diverged stale 50-Ash .bak
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().ash).toBe(100);

      // Primary corrupts -> Tab A MUST keep 100 Ash (NOT wipe back to 50!) & heal primary + .bak once quota clears
      backing.setItem(META_SAVE_KEY, '{corrupt-after-multi-tab-earn');
      blockBackupWrite = false;
      tabA.syncFromStorage();
      expect(tabA.getState().ash).toBe(100);
      expect(tabA.getState().totalAshEarned).toBe(100);
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(backing.getItem(META_SAVE_KEY)).toBe(backing.getItem(META_SAVE_BACKUP_KEY));
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(100);
    }

    // (c) Single-tab spend under .bak-only quota + primary corrupt (both post-boot spend & readOnly diverged boot):
    //     MUST NOT restore spent Ash!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
        }),
      );
      let blockBackupWrite = false;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackupWrite && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(flakyStorage);
      blockBackupWrite = true;
      expect(store.purchaseTurret('ridgebreaker').ok).toBe(true); // -80 -> 20 Ash, .bak still 100 Ash
      expect(store.getState().ash).toBe(20);

      // Also boot a readOnly observer while primary=20 and .bak=100
      const readOnlyObserver = new MetaProgressionStore(backing, { readOnly: true });
      expect(readOnlyObserver.getState().ash).toBe(20);

      // Corrupt primary -> neither store nor readOnlyObserver may revert 20 Ash back to 100 Ash!
      backing.setItem(META_SAVE_KEY, '{corrupt-single-tab-spend');
      readOnlyObserver.syncFromStorage();
      expect(readOnlyObserver.getState().ash).toBe(20);
      expect(readOnlyObserver.getState().selectedTurretId).toBe('ridgebreaker');

      blockBackupWrite = false;
      store.syncFromStorage();
      expect(store.getState().ash).toBe(20);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(backing.getItem(META_SAVE_KEY)).toBe(backing.getItem(META_SAVE_BACKUP_KEY));
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(20);
    }

    // (d) Boot 'migrated' under full quota & recoverFromReadError under full quota with diverged stale .bak +
    //     subsequent primary corruption: MUST NOT duplicate or wipe Ash!
    {
      // (d1) Boot 'migrated' (v1 primary = 20 Ash after spend, diverged v2 .bak = 100 Ash) under full quota
      const backingMig = createMemoryStorage();
      const v1Payload = {
        schemaVersion: 1,
        ash: 20,
        totalAshEarned: 100,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS],
        bonusLevels: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 2, victories: 0, bestTide: 8, totalKills: 180 },
      };
      const v1PrimaryRaw = JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      });
      const staleBackupRaw = JSON.stringify(
        createMetaSaveEnvelope(
          migrateAndSanitizeMetaSave({
            ash: 100,
            totalAshEarned: 100,
            stats: { runsCompleted: 2, victories: 0, bestTide: 8, totalKills: 180 },
          }),
        ),
      );
      backingMig.setItem(META_SAVE_KEY, v1PrimaryRaw);
      backingMig.setItem(META_SAVE_BACKUP_KEY, staleBackupRaw);

      let blockAllWrites = true;
      const quotaMigStorage: StorageLike = {
        getItem: (k) => backingMig.getItem(k),
        setItem: (k, v) => {
          if (blockAllWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backingMig.setItem(k, v);
        },
        removeItem: (k) => backingMig.removeItem(k),
      };

      const migStore = new MetaProgressionStore(quotaMigStorage);
      expect(migStore.getLoadStatus()).toBe('migrated');
      expect(migStore.getState().ash).toBe(20);
      expect(migStore.getLastSaveResult().ok).toBe(false);
      expect(migStore.getLastSaveResult().primarySaved).toBe(false);

      // Corrupt primary while full quota is STILL active -> MUST stay 20 Ash (no +80 duplication!)
      backingMig.setItem(META_SAVE_KEY, '{corrupt-migrated-primary');
      migStore.syncFromStorage();
      expect(migStore.getState().ash).toBe(20);
      expect(migStore.getState().selectedTurretId).toBe('ridgebreaker');
      expect(migStore.getLastSaveResult().ok).toBe(false);

      // Clear quota -> heals primary & .bak cleanly to 20 Ash
      blockAllWrites = false;
      migStore.syncFromStorage();
      expect(migStore.getState().ash).toBe(20);
      expect(migStore.getLastSaveResult().ok).toBe(true);
      expect(backingMig.getItem(META_SAVE_KEY)).toBe(backingMig.getItem(META_SAVE_BACKUP_KEY));
      expect(loadMetaSave(backingMig, { readOnly: true }).data.ash).toBe(20);

      // (d2) recoverFromReadError under full quota (verified v2 primary = 100 Ash vs diverged stale .bak = 50 Ash,
      //      plus spend variant: primary = 20 Ash vs diverged stale .bak = 100 Ash)
      for (const scenario of [
        {
          primary: { ash: 100, totalAshEarned: 100, selectedTurretId: 'ashrain' as TurretId, unlockedTurretIds: ['ashrain'] as TurretId[] },
          backup: { ash: 50, totalAshEarned: 50, selectedTurretId: 'ashrain' as TurretId, unlockedTurretIds: ['ashrain'] as TurretId[] },
          expectedAsh: 100,
        },
        {
          primary: { ash: 20, totalAshEarned: 100, selectedTurretId: 'ridgebreaker' as TurretId, unlockedTurretIds: ['ashrain', 'ridgebreaker'] as TurretId[] },
          backup: { ash: 100, totalAshEarned: 100, selectedTurretId: 'ashrain' as TurretId, unlockedTurretIds: ['ashrain'] as TurretId[] },
          expectedAsh: 20,
        },
      ]) {
        const backingRec = createMemoryStorage();
        backingRec.setItem(
          META_SAVE_KEY,
          JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave(scenario.primary))),
        );
        backingRec.setItem(
          META_SAVE_BACKUP_KEY,
          JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave(scenario.backup))),
        );

        let blockReads = true;
        let blockWrites = true;
        const flakyRecStorage: StorageLike = {
          getItem: (k) => {
            if (blockReads) {
              throw new DOMException('Read blocked', 'SecurityError');
            }
            return backingRec.getItem(k);
          },
          setItem: (k, v) => {
            if (blockWrites) {
              throw new DOMException('Quota full', 'QuotaExceededError');
            }
            backingRec.setItem(k, v);
          },
          removeItem: (k) => backingRec.removeItem(k),
        };

        const recStore = new MetaProgressionStore(flakyRecStorage);
        expect(recStore.getState().ash).toBe(0);

        // Reads recover while full quota STILL blocks writes -> must record diverged .bak as staleBackupRaw
        blockReads = false;
        expect(recStore.syncFromStorage()).toBe(true);
        expect(recStore.getState().ash).toBe(scenario.expectedAsh);
        expect(recStore.getLastSaveResult().ok).toBe(false);
        expect(recStore.getLastSaveResult().primarySaved).toBe(false);

        // Primary corrupts while quota is STILL full -> MUST NOT wipe/duplicate Ash!
        backingRec.setItem(META_SAVE_KEY, '{corrupt-after-read-recovery');
        recStore.syncFromStorage();
        expect(recStore.getState().ash).toBe(scenario.expectedAsh);
        expect(recStore.getState().selectedTurretId).toBe(scenario.primary.selectedTurretId);

        // Quota clears -> heals primary + .bak to expectedAsh
        blockWrites = false;
        recStore.syncFromStorage();
        expect(recStore.getState().ash).toBe(scenario.expectedAsh);
        expect(recStore.getLastSaveResult().ok).toBe(true);
        expect(backingRec.getItem(META_SAVE_KEY)).toBe(backingRec.getItem(META_SAVE_BACKUP_KEY));
        expect(loadMetaSave(backingRec, { readOnly: true }).data.ash).toBe(scenario.expectedAsh);
      }
    }
  });

  it('R3.2-A R2 [P2]: partial boot readError on .bak/future.bak with verified primary does not retroactively inflate settleRun Ash from a later Tab B upgrade', () => {
    for (const blockedKeys of [
      [META_SAVE_BACKUP_KEY],
      [META_SAVE_FUTURE_BACKUP_KEY],
      [META_SAVE_BACKUP_KEY, META_SAVE_FUTURE_BACKUP_KEY],
    ]) {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 300,
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 2,
          },
          stats: { runsCompleted: 5, victories: 0, bestTide: 12, totalKills: 400 },
        }),
      );

      let blockSecondaryReads = true;
      const tabAStorage: StorageLike = {
        getItem: (k) => {
          if (blockSecondaryReads && blockedKeys.includes(k)) {
            throw new DOMException(`Blocked read for ${k}`, 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };

      const tabA = new MetaProgressionStore(tabAStorage);
      expect(tabA.getLoadStatus()).toBe('ok');
      expect(tabA.getState().ash).toBe(100);
      expect(tabA.getState().bonusLevels.ash_salvage).toBe(2);
      expect(tabA.getState().stats.bestTide).toBe(12);
      expect(tabA.getLastSaveResult().ok).toBe(false);

      // Run 1 settled against ALREADY-VERIFIED primary (ash_salvage: 2 -> 1.2x -> +24 Ash)
      const run1 = tabA.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
      expect(run1.salvageLevel).toBe(2);
      expect(run1.totalAshEarned).toBe(24);
      expect(tabA.getState().ash).toBe(124);

      // Tab B earns enough Ash (+96 -> 196) and upgrades ash_salvage Lv.2 -> Lv.3 (-185 -> 11 Ash)
      const tabB = new MetaProgressionStore(backing);
      const tabBRun = tabB.settleRun({ outcome: 'defeat', finalTide: 19, kills: 100 }); // base 80 * 1.2 = 96
      expect(tabBRun.totalAshEarned).toBe(96);
      expect(tabB.getState().ash).toBe(196);
      expect(tabB.purchaseBonus('ash_salvage').ok).toBe(true); // -185 -> 11 Ash, Lv.3
      expect(tabB.getState().ash).toBe(11);
      expect(tabB.getState().bonusLevels.ash_salvage).toBe(3);

      // Tab A recovers reads -> Run 1 MUST stay +24 Ash (11 + 24 = 35, NOT inflated to +26 = 37!)
      blockSecondaryReads = false;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().bonusLevels.ash_salvage).toBe(3);
      expect(tabA.getState().ash).toBe(35);
      expect(tabA.getState().totalAshEarned).toBe(300 + 96 + 24);
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(35);
    }

    // Positive control: primary-only boot readError (falls back to stale .bak with ash_salvage: 0 while primary has ash_salvage: 2)
    // STILL recalculates Run 1 from +20 to +24 on read recovery!
    {
      const backing = createMemoryStorage();
      backing.setItem(
        META_SAVE_KEY,
        JSON.stringify(
          createMetaSaveEnvelope(
            migrateAndSanitizeMetaSave({
              ash: 100,
              totalAshEarned: 300,
              bonusLevels: {
                hull_reinforce: 0,
                barrel_calibration: 0,
                cooling_manifold: 0,
                ash_salvage: 2,
              },
              stats: { runsCompleted: 5, victories: 0, bestTide: 12, totalKills: 400 },
            }),
          ),
        ),
      );
      backing.setItem(
        META_SAVE_BACKUP_KEY,
        JSON.stringify(
          createMetaSaveEnvelope(
            migrateAndSanitizeMetaSave({
              ash: 40,
              totalAshEarned: 40,
              bonusLevels: {
                hull_reinforce: 0,
                barrel_calibration: 0,
                cooling_manifold: 0,
                ash_salvage: 0,
              },
              stats: { runsCompleted: 1, victories: 0, bestTide: 4, totalKills: 100 },
            }),
          ),
        ),
      );

      let blockPrimaryRead = true;
      const primaryBlockedStorage: StorageLike = {
        getItem: (k) => {
          if (blockPrimaryRead && k === META_SAVE_KEY) {
            throw new DOMException('Primary read blocked', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(primaryBlockedStorage);
      expect(store.getLoadStatus()).toBe('recovered_from_backup');
      expect(store.getState().bonusLevels.ash_salvage).toBe(0);

      const offlineRun = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
      expect(offlineRun.totalAshEarned).toBe(20);

      blockPrimaryRead = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().bonusLevels.ash_salvage).toBe(2);
      expect(store.getState().ash).toBe(124); // 100 + 24 (recalculated!)
    }
  });
});

describe('Store-P1-3: Re-entrant subscriber protection, Ash conservation & knownCurrentRaw fast path', () => {
  it('conserves outer purchaseBonus Ash balance and delivers monotonic final snapshot to later listeners under re-entrant purchaseBonus', () => {
    const storage = createMemoryStorage();
    saveMetaSave(storage, migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 }));
    const store = new MetaProgressionStore(storage);

    let innerRes: ReturnType<MetaProgressionStore['purchaseBonus']> | null = null;
    const listenerBObservedAsh: number[] = [];
    const listenerBObservedCatalogAsh: number[] = [];
    const listenerBObservedBonuses: Array<{ hull: number; barrel: number }> = [];

    store.subscribe((state) => {
      if (state.bonusLevels.hull_reinforce === 1 && state.bonusLevels.barrel_calibration === 0) {
        innerRes = store.purchaseBonus('barrel_calibration');
      }
    });

    store.subscribe((state, catalog) => {
      listenerBObservedAsh.push(state.ash);
      listenerBObservedCatalogAsh.push(catalog.ash);
      listenerBObservedBonuses.push({
        hull: state.bonusLevels.hull_reinforce,
        barrel: state.bonusLevels.barrel_calibration,
      });
    });

    const outerRes = store.purchaseBonus('hull_reinforce');

    expect(outerRes.ok).toBe(true);
    expect(outerRes.costSpent).toBe(15);
    expect(outerRes.newAshBalance).toBe(50 - outerRes.costSpent);
    expect(outerRes.newAshBalance).toBe(35);
    expect(outerRes.state.ash).toBe(35);
    expect(outerRes.state.bonusLevels.hull_reinforce).toBe(1);
    expect(outerRes.state.bonusLevels.barrel_calibration).toBe(0);

    expect(innerRes).not.toBeNull();
    expect(innerRes!.ok).toBe(true);
    expect(innerRes!.costSpent).toBe(17);
    expect(innerRes!.newAshBalance).toBe(18);
    expect(innerRes!.state.ash).toBe(18);
    expect(innerRes!.state.bonusLevels.hull_reinforce).toBe(1);
    expect(innerRes!.state.bonusLevels.barrel_calibration).toBe(1);

    expect(store.getState().ash).toBe(18);
    expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(store.getState().bonusLevels.barrel_calibration).toBe(1);

    expect(listenerBObservedAsh).toEqual([18]);
    expect(listenerBObservedCatalogAsh).toEqual([18]);
    expect(listenerBObservedBonuses).toEqual([{ hull: 1, barrel: 1 }]);
    expect(loadMetaSave(storage, { readOnly: true }).data.ash).toBe(18);
  });

  it('returns atomic committed newAshBalance/state for selectTurret, purchaseTurret, purchaseCard, and markOnboardingProgress when subscribers mutate re-entrantly', () => {
    // 1. selectTurret (active mutation + early no-op sync path)
    {
      const storage = createMemoryStorage();
      saveMetaSave(
        storage,
        migrateAndSanitizeMetaSave({
          ash: 50,
          totalAshEarned: 50,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        }),
      );
      const store = new MetaProgressionStore(storage);
      let triggered = false;
      store.subscribe((state) => {
        if (!triggered && state.selectedTurretId === 'ridgebreaker') {
          triggered = true;
          store.purchaseBonus('hull_reinforce'); // -15 -> 35
          store.selectTurret('ashrain');
        }
      });

      const selectRes = store.selectTurret('ridgebreaker');
      expect(selectRes.ok).toBe(true);
      expect(selectRes.costSpent).toBe(0);
      expect(selectRes.newAshBalance).toBe(50);
      expect(selectRes.state.ash).toBe(50);
      expect(selectRes.state.selectedTurretId).toBe('ridgebreaker');
      expect(selectRes.state.bonusLevels.hull_reinforce).toBe(0);
      expect(store.getState().ash).toBe(35);
      expect(store.getState().selectedTurretId).toBe('ashrain');

      // Early no-op selectTurret after external storage update triggers finishEarlySync -> notify()
      saveMetaSave(
        storage,
        migrateAndSanitizeMetaSave({
          ash: 60,
          totalAshEarned: 75,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          bonusLevels: {
            hull_reinforce: 1,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
        }),
      );
      let noopTriggered = false;
      store.subscribe((state) => {
        if (!noopTriggered && state.ash === 60) {
          noopTriggered = true;
          store.purchaseBonus('barrel_calibration'); // -17 -> 43
        }
      });
      const noopRes = store.selectTurret('ashrain');
      expect(noopRes.ok).toBe(true);
      expect(noopRes.costSpent).toBe(0);
      expect(noopRes.newAshBalance).toBe(60);
      expect(noopRes.state.ash).toBe(60);
      expect(noopRes.state.bonusLevels.barrel_calibration).toBe(0);
      expect(store.getState().ash).toBe(43);
      expect(store.getState().bonusLevels.barrel_calibration).toBe(1);
    }

    // 2. purchaseTurret
    {
      const storage = createMemoryStorage();
      saveMetaSave(storage, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      const store = new MetaProgressionStore(storage);
      store.subscribe((state) => {
        if (
          state.unlockedTurretIds.includes('ridgebreaker') &&
          state.bonusLevels.hull_reinforce === 0
        ) {
          store.purchaseBonus('hull_reinforce'); // -15 -> 5
        }
      });

      const turretRes = store.purchaseTurret('ridgebreaker'); // -80 -> 20
      expect(turretRes.ok).toBe(true);
      expect(turretRes.costSpent).toBe(80);
      expect(turretRes.newAshBalance).toBe(20);
      expect(turretRes.state.ash).toBe(20);
      expect(turretRes.state.selectedTurretId).toBe('ridgebreaker');
      expect(turretRes.state.unlockedTurretIds).toContain('ridgebreaker');
      expect(turretRes.state.bonusLevels.hull_reinforce).toBe(0);
      expect(store.getState().ash).toBe(5);
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
    }

    // 3. purchaseCard
    {
      const storage = createMemoryStorage();
      saveMetaSave(storage, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      const store = new MetaProgressionStore(storage);
      store.subscribe((state) => {
        if (
          state.unlockedCardIds.includes('chassis-cold-bore-chamber') &&
          state.bonusLevels.hull_reinforce === 0
        ) {
          store.purchaseBonus('hull_reinforce'); // -15 -> 20
        }
      });

      const cardRes = store.purchaseCard('chassis-cold-bore-chamber'); // -65 -> 35
      expect(cardRes.ok).toBe(true);
      expect(cardRes.costSpent).toBe(65);
      expect(cardRes.newAshBalance).toBe(35);
      expect(cardRes.state.ash).toBe(35);
      expect(cardRes.state.unlockedCardIds).toContain('chassis-cold-bore-chamber');
      expect(cardRes.state.bonusLevels.hull_reinforce).toBe(0);
      expect(store.getState().ash).toBe(20);
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
    }

    // 4. markOnboardingProgress
    {
      const storage = createMemoryStorage();
      saveMetaSave(
        storage,
        migrateAndSanitizeMetaSave({
          ash: 50,
          totalAshEarned: 50,
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
      );
      const store = new MetaProgressionStore(storage);
      store.subscribe((state) => {
        if (state.onboarding.aimed && state.bonusLevels.hull_reinforce === 0) {
          store.purchaseBonus('hull_reinforce'); // -15 -> 35
        }
      });

      const onboardingState = store.markOnboardingProgress({ aimed: true });
      expect(onboardingState.onboarding.aimed).toBe(true);
      expect(onboardingState.ash).toBe(50);
      expect(onboardingState.bonusLevels.hull_reinforce).toBe(0);
      expect(store.getState().ash).toBe(35);
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
    }
  });

  it('skips listeners unsubscribed mid-notify, does not spuriously fire newly added listeners, and isolates throwing re-entrant listeners', () => {
    const storage = createMemoryStorage();
    saveMetaSave(
      storage,
      migrateAndSanitizeMetaSave({
        ash: 50,
        totalAshEarned: 50,
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    const store = new MetaProgressionStore(storage);

    let aCalls = 0;
    let bCalls = 0;
    let cCalls = 0;
    let unsubB: () => void = () => {};
    let unsubC: () => void = () => {};

    const unsubA = store.subscribe(() => {
      aCalls += 1;
      if (aCalls === 1) {
        unsubB();
        unsubC = store.subscribe(() => {
          cCalls += 1;
        });
      }
    });
    unsubB = store.subscribe(() => {
      bCalls += 1;
    });

    store.markOnboardingProgress({ aimed: true });
    expect(aCalls).toBe(1);
    expect(bCalls).toBe(0);
    expect(cCalls).toBe(0);

    // Subsequent mutation fires active listeners (A and C), still never B
    store.markOnboardingProgress({ shiftedThrottle: true });
    expect(aCalls).toBe(2);
    expect(bCalls).toBe(0);
    expect(cCalls).toBe(1);

    unsubA();
    unsubC();

    // Error isolation combined with re-entrant mutation
    const observedBySurvivor: number[] = [];
    store.subscribe((state) => {
      if (state.bonusLevels.hull_reinforce === 1 && state.bonusLevels.barrel_calibration === 0) {
        store.purchaseBonus('barrel_calibration'); // -17 -> 18
        throw new Error('subscriber crash after re-entrant spend');
      }
    });
    store.subscribe((state) => {
      observedBySurvivor.push(state.ash);
    });

    expect(() => store.purchaseBonus('hull_reinforce')).not.toThrow();
    expect(store.getState().ash).toBe(18);
    expect(observedBySurvivor).toEqual([18]);
  });

  it('caps infinite re-entrant subscriber feedback loops cleanly without stack overflow or hang and remains usable afterward', () => {
    const storage = createMemoryStorage();
    saveMetaSave(
      storage,
      migrateAndSanitizeMetaSave({
        ash: 50,
        totalAshEarned: 50,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    const store = new MetaProgressionStore(storage);

    let toggleCalls = 0;
    const unsubToggle = store.subscribe((state) => {
      toggleCalls += 1;
      store.selectTurret(state.selectedTurretId === 'ashrain' ? 'ridgebreaker' : 'ashrain');
    });

    const res = store.selectTurret('ridgebreaker');
    expect(res.ok).toBe(true);
    expect(res.state.selectedTurretId).toBe('ridgebreaker');
    expect(toggleCalls).toBe(32);

    // Unsubscribe pathological loop and confirm store notifications still work cleanly
    unsubToggle();
    const afterObserved: boolean[] = [];
    store.subscribe((state) => {
      afterObserved.push(state.onboarding.aimed);
    });
    store.markOnboardingProgress({ aimed: true });
    expect(afterObserved).toEqual([true]);
  });

  it('uses knownCurrentRaw 0-parse fast path on steady-state v2 saves while still archiving booted v99 saves verbatim on first mutation', () => {
    // 1. Steady-state healthy v2 store: purchaseBonus, markOnboardingProgress, and queued flush call JSON.parse 0 times
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
      );

      let failWrites = false;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrites) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');

      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
        expect(parseSpy).toHaveBeenCalledTimes(0);

        const afterOnboarding = store.markOnboardingProgress({ aimed: true });
        expect(afterOnboarding.onboarding.aimed).toBe(true);
        expect(parseSpy).toHaveBeenCalledTimes(0);

        expect(store.purchaseBonus('barrel_calibration').ok).toBe(true);
        expect(parseSpy).toHaveBeenCalledTimes(0);

        // Queue a pending mutation under transient QuotaExceededError, then flush via syncFromStorage()
        failWrites = true;
        expect(store.purchaseBonus('cooling_manifold').ok).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(parseSpy).toHaveBeenCalledTimes(0);

        failWrites = false;
        store.syncFromStorage();
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(parseSpy).toHaveBeenCalledTimes(0);
      } finally {
        parseSpy.mockRestore();
      }

      const persisted = loadMetaSave(backing, { readOnly: true });
      expect(persisted.status).toBe('ok');
      expect(persisted.data.ash).toBe(100 - 15 - 17 - 15);
      expect(persisted.data.bonusLevels.hull_reinforce).toBe(1);
      expect(persisted.data.bonusLevels.barrel_calibration).toBe(1);
      expect(persisted.data.bonusLevels.cooling_manifold).toBe(1);
      expect(persisted.data.onboarding.aimed).toBe(true);
    }

    // 2. Booted v99 future-schema store: first mutation MUST still archive v99 raw payload verbatim into META_SAVE_FUTURE_BACKUP_KEY
    {
      const v99Storage = createMemoryStorage();
      const v99Payload = {
        ...migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
        schemaVersion: 99,
        futureRelicSlot: 'solar-core-v99',
      };
      const v99Envelope = {
        v: 99,
        checksum: computeMetaChecksum(v99Payload),
        payload: v99Payload,
      };
      const v99Raw = JSON.stringify(v99Envelope);
      v99Storage.setItem(META_SAVE_KEY, v99Raw);
      v99Storage.setItem(META_SAVE_BACKUP_KEY, v99Raw);

      const v99Store = new MetaProgressionStore(v99Storage);
      expect(v99Store.getLoadStatus()).toBe('ok');
      expect(v99Store.getState().ash).toBe(100);
      expect(v99Storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      const firstMutation = v99Store.purchaseBonus('hull_reinforce');
      expect(firstMutation.ok).toBe(true);
      expect(v99Store.getLastSaveResult().ok).toBe(true);
      expect(v99Storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);

      const persistedAfter = loadMetaSave(v99Storage, { readOnly: true });
      expect(persistedAfter.status).toBe('ok');
      expect(persistedAfter.data.ash).toBe(85);
      expect(persistedAfter.data.bonusLevels.hull_reinforce).toBe(1);

      // Subsequent mutation keeps v99 archive verbatim
      expect(v99Store.markOnboardingProgress({ aimed: true }).onboarding.aimed).toBe(true);
      expect(v99Storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);
    }
  });
});

describe('Wave2-Meta-Fix: boot read-flag isolation, MAX_NOTIFY_PASSES fairness & sticky recovery status', () => {
  it('does not treat future.bak-only SecurityError at boot as unverified primary while genuine primary SecurityError still recalculates deferred settlements', () => {
    // 1. Empty backing storage + SecurityError ONLY on META_SAVE_FUTURE_BACKUP_KEY:
    //    primary & backup reads BOTH succeeded (empty), so Run-1 Ash & isNewBestTide MUST NOT be retroactively altered
    {
      const backing = createMemoryStorage();
      let blockFutureRead = true;
      const tabAStorage: StorageLike = {
        getItem: (key) => {
          if (blockFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const tabA = new MetaProgressionStore(tabAStorage);
      expect(tabA.getLoadStatus()).toBe('fresh');
      expect(tabA.getLastSaveResult().ok).toBe(false);

      const settled = tabA.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
      expect(settled.totalAshEarned).toBe(20);
      expect(settled.isNewBestTide).toBe(true);
      expect(tabA.hasPendingRunSettlementReconciliation()).toBe(false);

      // Tab B writes a richer save with ash_salvage Lv.2 and bestTide 12
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 2,
          },
          stats: {
            runsCompleted: 5,
            victories: 1,
            bestTide: 12,
            totalKills: 600,
          },
        }),
      );

      // Clear future.bak read block and sync Tab A
      blockFutureRead = false;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(tabA.getState().ash).toBe(120);
      expect(tabA.getState().totalAshEarned).toBe(120);
      expect(tabA.getLastRunSettlement()!.totalAshEarned).toBe(20);
      expect(tabA.getLastRunSettlement()!.isNewBestTide).toBe(true);
    }

    // 2. Genuine primary SecurityError at boot MUST still mark primaryUnverifiedAtBoot and recalculate Run-1 upon recovery
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 2,
          },
          stats: {
            runsCompleted: 5,
            victories: 1,
            bestTide: 12,
            totalKills: 600,
          },
        }),
      );

      let blockPrimaryRead = true;
      const tabAStorage: StorageLike = {
        getItem: (key) => {
          if (blockPrimaryRead && key === META_SAVE_KEY) {
            throw new DOMException('Blocked primary read', 'SecurityError');
          }
          if (blockPrimaryRead && key === META_SAVE_BACKUP_KEY) {
            return null;
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const tabA = new MetaProgressionStore(tabAStorage);
      expect(tabA.getLoadStatus()).toBe('fresh');

      const settled = tabA.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
      expect(settled.totalAshEarned).toBe(20);
      expect(settled.isNewBestTide).toBe(true);
      expect(tabA.hasPendingRunSettlementReconciliation()).toBe(true);

      blockPrimaryRead = false;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(tabA.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(tabA.getState().ash).toBe(124);
      expect(tabA.getState().totalAshEarned).toBe(124);
      expect(tabA.getLastRunSettlement()!.totalAshEarned).toBe(24);
      expect(tabA.getLastRunSettlement()!.isNewBestTide).toBe(false);
    }

    // 3. .bak-only SecurityError with empty or corrupt primary MUST also set primaryUnverifiedAtBoot = true
    for (const primaryMode of ['empty', 'corrupt'] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 2,
          },
          stats: {
            runsCompleted: 5,
            victories: 1,
            bestTide: 12,
            totalKills: 600,
          },
        }),
      );
      if (primaryMode === 'empty') {
        backing.removeItem(META_SAVE_KEY);
      } else {
        backing.setItem(META_SAVE_KEY, '{corrupt-primary');
      }

      let blockBackupRead = true;
      const tabAStorage: StorageLike = {
        getItem: (key) => {
          if (blockBackupRead && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked backup read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const tabA = new MetaProgressionStore(tabAStorage);
      expect(tabA.getLoadStatus()).toBe(primaryMode === 'empty' ? 'fresh' : 'repaired_corrupt');

      const settled = tabA.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
      expect(settled.totalAshEarned).toBe(20);
      expect(settled.isNewBestTide).toBe(true);
      expect(tabA.hasPendingRunSettlementReconciliation()).toBe(true);

      blockBackupRead = false;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(tabA.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(tabA.getState().ash).toBe(124);
      expect(tabA.getLastRunSettlement()!.totalAshEarned).toBe(24);
      expect(tabA.getLastRunSettlement()!.isNewBestTide).toBe(false);
    }
  });

  it('delivers terminal final-state notification to downstream subscribers when notify() hits MAX_NOTIFY_PASSES', () => {
    const storage = createMemoryStorage();
    saveMetaSave(
      storage,
      migrateAndSanitizeMetaSave({
        ash: 50,
        totalAshEarned: 50,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    const store = new MetaProgressionStore(storage);

    let toggleCalls = 0;
    const unsubToggle = store.subscribe((state) => {
      toggleCalls += 1;
      store.selectTurret(state.selectedTurretId === 'ashrain' ? 'ridgebreaker' : 'ashrain');
    });

    const seen: TurretId[] = [];
    store.subscribe((state) => {
      seen.push(state.selectedTurretId);
    });

    // Also verify error isolation during terminal notification
    const seenAfterCrash: TurretId[] = [];
    const unsubCrasher = store.subscribe(() => {
      throw new Error('terminal observer crash');
    });
    store.subscribe((state) => {
      seenAfterCrash.push(state.selectedTurretId);
    });

    const res = store.selectTurret('ridgebreaker');
    expect(res.ok).toBe(true);
    expect(toggleCalls).toBe(32);
    expect(seen).toEqual([store.getState().selectedTurretId]);
    expect(seenAfterCrash).toEqual([store.getState().selectedTurretId]);

    unsubToggle();
    unsubCrasher();
    store.selectTurret(store.getState().selectedTurretId === 'ashrain' ? 'ridgebreaker' : 'ashrain');
    expect(seen.length).toBe(2);
    expect(seen[1]).toBe(store.getState().selectedTurretId);
  });

  it('preserves sticky getLastRecoveredLoadStatus() across recoverFromReadError() + writable heal and clears on resetForTesting()', () => {
    // 1. Delayed recovery via recoverFromReadError() + writable flushPendingOrHealedState() flipping getLoadStatus() -> 'ok'
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 77,
          totalAshEarned: 77,
          stats: { runsCompleted: 2, victories: 0, bestTide: 5, totalKills: 90 },
        }),
      );
      backing.setItem(META_SAVE_KEY, '{corrupt-primary');

      let blockReads = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockReads) {
            throw new DOMException('Blocked storage read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('fresh');
      expect(store.getLastRecoveredLoadStatus()).toBeNull();

      blockReads = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getState().ash).toBe(77);

      store.resetForTesting();
      expect(store.getLoadStatus()).toBe('fresh');
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
    }

    // 2. Boot-time recovery statuses (migrated, repaired_corrupt) remain sticky after subsequent mutations flip getLoadStatus() -> 'ok'
    {
      const migratedBacking = createMemoryStorage();
      migratedBacking.setItem(
        META_SAVE_KEY,
        JSON.stringify({
          ash: 30,
          totalAshEarned: 30,
          selectedTurretId: 'ashrain',
        }),
      );
      const migratedStore = new MetaProgressionStore(migratedBacking);
      expect(migratedStore.getLoadStatus()).toBe('migrated');
      expect(migratedStore.getLastRecoveredLoadStatus()).toBe('migrated');
      expect(migratedStore.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(migratedStore.getLoadStatus()).toBe('ok');
      expect(migratedStore.getLastRecoveredLoadStatus()).toBe('migrated');
      migratedStore.resetForTesting();
      expect(migratedStore.getLastRecoveredLoadStatus()).toBeNull();

      const corruptBacking = createMemoryStorage();
      corruptBacking.setItem(
        META_SAVE_KEY,
        JSON.stringify({ v: 2, checksum: 'tampered', payload: { ash: 42, totalAshEarned: 42 } }),
      );
      corruptBacking.setItem(META_SAVE_BACKUP_KEY, 'not-json');
      const corruptStore = new MetaProgressionStore(corruptBacking);
      expect(corruptStore.getLoadStatus()).toBe('repaired_corrupt');
      expect(corruptStore.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      expect(corruptStore.getState().ash).toBe(42);
      expect(corruptStore.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(corruptStore.getLoadStatus()).toBe('ok');
      expect(corruptStore.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      corruptStore.resetForTesting();
      expect(corruptStore.getLastRecoveredLoadStatus()).toBeNull();
    }
  });

  it('suppresses multi-listener ping-pong cycles and refreshes terminal snapshots when a starved reactive listener mutates', () => {
    // (a) 2-listener ping-pong cycle + downstream HUD observer: [L0(ping), L1(pong), L2(HUD)]
    {
      const storage = createMemoryStorage();
      saveMetaSave(
        storage,
        migrateAndSanitizeMetaSave({
          ash: 50,
          totalAshEarned: 50,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
      );
      const store = new MetaProgressionStore(storage);

      let pingMutates = 0;
      let pongMutates = 0;
      const unsubPing = store.subscribe((state) => {
        if (state.selectedTurretId === 'ridgebreaker') {
          pingMutates += 1;
          store.selectTurret('ashrain');
        }
      });
      const unsubPong = store.subscribe((state) => {
        if (state.selectedTurretId === 'ashrain') {
          pongMutates += 1;
          store.selectTurret('ridgebreaker');
        }
      });
      const hudSeen: TurretId[] = [];
      store.subscribe((state) => {
        hudSeen.push(state.selectedTurretId);
      });

      const res = store.selectTurret('ridgebreaker');
      expect(res.ok).toBe(true);
      expect(pingMutates).toBe(16);
      expect(pongMutates).toBe(16);
      expect(hudSeen).toEqual([store.getState().selectedTurretId]);

      unsubPing();
      unsubPong();
    }

    // (b) Starved reactive listener mutating in terminal pass: [L0(loop), L1(reactive), L2(HUD)] -> L2 sees post-L1 fresh state
    {
      const storage = createMemoryStorage();
      saveMetaSave(
        storage,
        migrateAndSanitizeMetaSave({
          ash: 50,
          totalAshEarned: 50,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
      );
      const store = new MetaProgressionStore(storage);

      let loopCalls = 0;
      const unsubLoop = store.subscribe((state) => {
        loopCalls += 1;
        store.selectTurret(state.selectedTurretId === 'ashrain' ? 'ridgebreaker' : 'ashrain');
      });

      let reactiveCalls = 0;
      store.subscribe((state) => {
        reactiveCalls += 1;
        if (!state.onboarding.aimed) {
          store.markOnboardingProgress({ aimed: true });
          store.purchaseBonus('hull_reinforce'); // -15 -> 35 Ash
        }
      });

      const hudSnapshots: Array<{ turret: TurretId; aimed: boolean; ash: number; hullLevel: number }> = [];
      store.subscribe((state, catalog) => {
        const hull = catalog.bonuses.find((b) => b.id === 'hull_reinforce')!;
        hudSnapshots.push({
          turret: state.selectedTurretId,
          aimed: state.onboarding.aimed,
          ash: state.ash,
          hullLevel: hull.level,
        });
      });

      expect(store.selectTurret('ridgebreaker').ok).toBe(true);
      expect(loopCalls).toBe(32);
      expect(reactiveCalls).toBe(1);
      const finalState = store.getState();
      expect(finalState.onboarding.aimed).toBe(true);
      expect(finalState.ash).toBe(35);
      expect(hudSnapshots).toEqual([
        {
          turret: finalState.selectedTurretId,
          aimed: true,
          ash: 35,
          hullLevel: 1,
        },
      ]);

      unsubLoop();
    }
  });

  it('captures getLastRecoveredLoadStatus() from fresh and ok across syncExternalStorage and recoverFromReadError while ignoring own stale backup', () => {
    // 1. syncExternalStorage() from 'fresh' onto backup-only external save
    {
      const storage = createMemoryStorage();
      const tabA = new MetaProgressionStore(storage);
      expect(tabA.getLoadStatus()).toBe('fresh');
      expect(tabA.getLastRecoveredLoadStatus()).toBeNull();

      saveMetaSave(
        storage,
        migrateAndSanitizeMetaSave({
          ash: 60,
          totalAshEarned: 60,
        }),
      );
      storage.setItem(META_SAVE_KEY, '{corrupt-primary');

      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getLoadStatus()).toBe('recovered_from_backup');
      expect(tabA.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(tabA.getState().ash).toBe(60);
    }

    // 2. syncExternalStorage() when already 'ok' captures external recovered_from_backup without mutating getLoadStatus()
    {
      const storage = createMemoryStorage();
      saveMetaSave(
        storage,
        migrateAndSanitizeMetaSave({
          ash: 40,
          totalAshEarned: 40,
        }),
      );
      const tabA = new MetaProgressionStore(storage);
      expect(tabA.getLoadStatus()).toBe('ok');
      expect(tabA.getLastRecoveredLoadStatus()).toBeNull();

      // Another tab writes a newer save, then primary becomes corrupted leaving only valid .bak
      saveMetaSave(
        storage,
        migrateAndSanitizeMetaSave({
          ash: 90,
          totalAshEarned: 90,
        }),
      );
      storage.setItem(META_SAVE_KEY, '{corrupt-primary');

      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getLoadStatus()).toBe('ok');
      expect(tabA.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(tabA.getState().ash).toBe(90);
    }

    // 3. syncExternalStorage() on isOwnStaleBackup MUST NOT falsely set getLastRecoveredLoadStatus()
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 50,
          totalAshEarned: 50,
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
      );

      let failBackupWrite = false;
      const storage: StorageLike = {
        getItem: (key) => backing.getItem(key),
        setItem: (key, value) => {
          if (failBackupWrite && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded on backup', 'QuotaExceededError');
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };

      const tabA = new MetaProgressionStore(storage);
      expect(tabA.getLoadStatus()).toBe('ok');
      expect(tabA.getLastRecoveredLoadStatus()).toBeNull();

      // Primary writes succeed (ash 50 -> 35), .bak write fails -> staleBackupRaw tracks old .bak (ash 50)
      failBackupWrite = true;
      expect(tabA.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(tabA.getState().ash).toBe(35);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().primarySaved).toBe(true);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);

      // Primary is cleared/corrupted while old .bak remains (isOwnStaleBackup === true), then writes recover
      failBackupWrite = false;
      backing.setItem(META_SAVE_KEY, '{corrupt-primary');
      tabA.syncFromStorage();
      expect(tabA.getState().ash).toBe(35);
      expect(tabA.getLoadStatus()).toBe('ok');
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(tabA.getLastRecoveredLoadStatus()).toBeNull();
    }

    // 4. recoverFromReadError() when already 'ok' (boot valid primary + future.bak SecurityError) captures external backup/corrupt recovery
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 45,
          totalAshEarned: 45,
        }),
      );

      let blockFutureRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const tabA = new MetaProgressionStore(storage);
      expect(tabA.getLoadStatus()).toBe('ok');
      expect(tabA.getLastRecoveredLoadStatus()).toBeNull();

      // External tab writes newer save then corrupts primary before future.bak error clears
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 88,
          totalAshEarned: 88,
        }),
      );
      backing.setItem(META_SAVE_KEY, '{corrupt-primary');

      blockFutureRead = false;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getLoadStatus()).toBe('ok');
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(tabA.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(tabA.getState().ash).toBe(88);
    }

    // 5. recoverFromReadError() when already 'ok' captures 'repaired_corrupt' when external storage becomes corrupted
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 45,
          totalAshEarned: 45,
        }),
      );

      let blockFutureRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const tabA = new MetaProgressionStore(storage);
      expect(tabA.getLoadStatus()).toBe('ok');
      expect(tabA.getLastRecoveredLoadStatus()).toBeNull();

      backing.setItem(META_SAVE_KEY, '{corrupt-primary');
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-backup');

      blockFutureRead = false;
      tabA.syncFromStorage();
      expect(tabA.getLoadStatus()).toBe('ok');
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(tabA.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      expect(tabA.getState().ash).toBe(45);
    }
  });
});

describe('Wave3-Meta-Fix: lastRecoveredLoadStatus reactivity, upstream terminal pass refresh & un-enveloped primary boot verification', () => {
  it('P1-2: bumps revision and notifies subscribers when lastRecoveredLoadStatus changes without state/loadStatus/saveStatus changes', () => {
    // (a) syncExternalStorage(): valid v2 boot ('ok', ash: 45) -> corrupt primary only while .bak holds identical v2 (ash: 45)
    {
      const storage = createMemoryStorage();
      saveMetaSave(
        storage,
        migrateAndSanitizeMetaSave({
          ash: 45,
          totalAshEarned: 45,
        }),
      );
      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
      expect(store.getRevision()).toBe(0);

      const observed: Array<{
        revision: number;
        loadStatus: string;
        lastRecovered: string | null;
        ash: number;
      }> = [];
      store.subscribe((state) => {
        observed.push({
          revision: store.getRevision(),
          loadStatus: store.getLoadStatus(),
          lastRecovered: store.getLastRecoveredLoadStatus(),
          ash: state.ash,
        });
      });

      storage.setItem(META_SAVE_KEY, '{corrupt-primary');
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getRevision()).toBe(1);
      expect(observed).toEqual([
        {
          revision: 1,
          loadStatus: 'ok',
          lastRecovered: 'recovered_from_backup',
          ash: 45,
        },
      ]);
    }

    // (b1) recoverFromReadError() on readOnly: true store: boot under .bak SecurityError with valid v2 primary (ash: 45),
    //      then corrupt primary while .bak holds identical v2 (ash: 45) and clear SecurityError
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 45,
          totalAshEarned: 45,
        }),
      );
      let blockBackupRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockBackupRead && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked backup read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage, { readOnly: true });
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
      expect(store.getRevision()).toBe(0);

      const observed: Array<{ revision: number; lastRecovered: string | null }> = [];
      store.subscribe(() => {
        observed.push({
          revision: store.getRevision(),
          lastRecovered: store.getLastRecoveredLoadStatus(),
        });
      });

      backing.setItem(META_SAVE_KEY, '{corrupt-primary');
      blockBackupRead = false;

      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getRevision()).toBe(1);
      expect(observed).toEqual([{ revision: 1, lastRecovered: 'recovered_from_backup' }]);
    }

    // (b2) recoverFromReadError() on writable store with failed heal yielding identical save error
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 45,
          totalAshEarned: 45,
        }),
      );
      let blockBackupRead = true;
      let failWrites = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockBackupRead && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked storage', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          if (failWrites) {
            throw new DOMException('Blocked storage', 'SecurityError');
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
      expect(store.getRevision()).toBe(0);

      let notifyCount = 0;
      store.subscribe(() => {
        notifyCount += 1;
      });

      backing.setItem(META_SAVE_KEY, '{corrupt-primary');
      blockBackupRead = false;

      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getRevision()).toBe(1);
      expect(notifyCount).toBe(1);
      failWrites = false;
    }
  });

  it('P1-3: notifies upstream observers with fresh final state after starved downstream reactive listener mutates in terminal pass', () => {
    const storage = createMemoryStorage();
    saveMetaSave(
      storage,
      migrateAndSanitizeMetaSave({
        ash: 50,
        totalAshEarned: 50,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    const store = new MetaProgressionStore(storage);

    // Register [L0(HUD), L1(loop), L2(reactive)]
    const hudSnapshots: Array<{ turret: TurretId; aimed: boolean; ash: number; hullLevel: number }> = [];
    store.subscribe((state, catalog) => {
      const hull = catalog.bonuses.find((b) => b.id === 'hull_reinforce')!;
      hudSnapshots.push({
        turret: state.selectedTurretId,
        aimed: state.onboarding.aimed,
        ash: state.ash,
        hullLevel: hull.level,
      });
    });

    let loopCalls = 0;
    const unsubLoop = store.subscribe((state) => {
      loopCalls += 1;
      store.selectTurret(state.selectedTurretId === 'ashrain' ? 'ridgebreaker' : 'ashrain');
    });

    let reactiveCalls = 0;
    store.subscribe((state) => {
      reactiveCalls += 1;
      if (!state.onboarding.aimed) {
        store.markOnboardingProgress({ aimed: true });
        store.purchaseBonus('hull_reinforce'); // 50 -> 35 Ash
      }
    });

    expect(store.selectTurret('ridgebreaker').ok).toBe(true);
    expect(loopCalls).toBe(32);
    expect(reactiveCalls).toBe(1);

    const finalState = store.getState();
    expect(finalState.onboarding.aimed).toBe(true);
    expect(finalState.ash).toBe(35);
    expect(finalState.bonusLevels.hull_reinforce).toBe(1);

    // L0(HUD)'s LAST received snapshot MUST reflect L2(reactive)'s terminal mutations
    expect(hudSnapshots.length).toBeGreaterThan(0);
    expect(hudSnapshots[hudSnapshots.length - 1]).toEqual({
      turret: finalState.selectedTurretId,
      aimed: true,
      ash: 35,
      hullLevel: 1,
    });

    unsubLoop();
  });

  it('P2-1: marks primaryUnverifiedAtBoot when .bak throws SecurityError alongside un-enveloped v0 or future primary, while preserving verified v2 envelope fast path', () => {
    const richBackupSave = migrateAndSanitizeMetaSave({
      ash: 500,
      totalAshEarned: 500,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 4,
      },
      stats: {
        runsCompleted: 10,
        victories: 2,
        bestTide: 20,
        totalKills: 1500,
      },
    });

    // (a) Un-enveloped v0 primary + valid v2 envelope .bak throwing SecurityError at boot
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, richBackupSave);
      backing.setItem(META_SAVE_KEY, JSON.stringify({ ash: 10 }));

      let blockBackupRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockBackupRead && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked backup read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('migrated');
      expect(store.getState().ash).toBe(10);

      const settled = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
      expect(settled.totalAshEarned).toBe(20);
      expect(settled.isNewBestTide).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      blockBackupRead = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      // Recalculated with ash_salvage Lv.4 (+40% => 28 Ash instead of 20 => 500 + 28 = 528 Ash)
      expect(store.getState().ash).toBe(528);
      expect(store.getState().totalAshEarned).toBe(528);
      expect(store.getLastRunSettlement()!.totalAshEarned).toBe(28);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(false);
    }

    // (b) Un-enveloped future primary + valid v2 envelope .bak throwing SecurityError at boot
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, richBackupSave);
      backing.setItem(META_SAVE_KEY, JSON.stringify({ schemaVersion: 99, ash: 10 }));

      let blockBackupRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockBackupRead && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked backup read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(10);

      const settled = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
      expect(settled.totalAshEarned).toBe(20);
      expect(settled.isNewBestTide).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      blockBackupRead = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(store.getState().ash).toBe(528);
      expect(store.getState().totalAshEarned).toBe(528);
      expect(store.getLastRunSettlement()!.totalAshEarned).toBe(28);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(false);
    }

    // (c) Verified v2 envelope primary + .bak SecurityError MUST still keep primaryUnverifiedAtBoot === false
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 10,
          totalAshEarned: 10,
        }),
      );

      let blockBackupRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockBackupRead && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked backup read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(10);

      const settled = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
      expect(settled.totalAshEarned).toBe(20);
      expect(settled.isNewBestTide).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);

      // Even if another tab saves richBackupSave before .bak recovers, Run 1 is NOT retroactively recalculated
      saveMetaSave(backing, richBackupSave);
      blockBackupRead = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getState().ash).toBe(520);
      expect(store.getLastRunSettlement()!.totalAshEarned).toBe(20);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(true);
    }
  });
});

describe('Wave4-Meta-Fix: masked future_version_conflict recovery on syncFromStorage()', () => {
  const makeFutureRaw = (version: number, ash: number): string => {
    const payload = {
      ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: ash }),
      schemaVersion: version,
    };
    return JSON.stringify({
      v: version,
      checksum: computeMetaChecksum(payload),
      payload,
    });
  };

  it('Path A: restores masked future_version_conflict on unchanged v3Raw with revision bump & notification, and stays 0-bump no-op on repeat sync', () => {
    const v3Raw = makeFutureRaw(3, 600);
    const backing = createMemoryStorage();
    saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 }));

    let throwReadError = false;
    let writesAfterV3 = 0;
    let trackingWrites = false;
    const storage: StorageLike = {
      getItem: (key) => {
        if (throwReadError) {
          throw new DOMException('Blocked', 'SecurityError');
        }
        return backing.getItem(key);
      },
      setItem: (key, value) => {
        if (trackingWrites) {
          writesAfterV3 += 1;
        }
        backing.setItem(key, value);
      },
      removeItem: (key) => backing.removeItem(key),
    };

    const store = new MetaProgressionStore(storage);
    expect(store.getState().ash).toBe(400);
    expect(store.getLastSaveResult().ok).toBe(true);

    // Tab B writes v3Raw -> store enters future_version_conflict: schema v3 > v2
    backing.setItem(META_SAVE_KEY, v3Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    trackingWrites = true;
    expect(store.syncFromStorage()).toBe(false);
    expect(store.getLastSaveResult()).toEqual({
      ok: false,
      error: `future_version_conflict: schema v3 > v${META_SAVE_SCHEMA_VERSION}`,
      primarySaved: false,
      backupSaved: false,
    });

    // Transient getItem SecurityError during settleRun overwrites lastSaveResult.error
    throwReadError = true;
    store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
    expect(store.getLastSaveResult()).toEqual({
      ok: false,
      error: 'SecurityError: Blocked',
      primarySaved: false,
      backupSaved: false,
    });

    // Clear getItem throw while disk still holds unchanged v3Raw
    throwReadError = false;
    const observedErrors: Array<string | undefined> = [];
    store.subscribe(() => {
      observedErrors.push(store.getLastSaveResult().error);
    });
    const revBefore = store.getRevision();

    expect(store.syncFromStorage()).toBe(false);
    expect(store.getLastSaveResult()).toEqual({
      ok: false,
      error: `future_version_conflict: schema v3 > v${META_SAVE_SCHEMA_VERSION}`,
      primarySaved: false,
      backupSaved: false,
    });
    expect(store.getRevision()).toBe(revBefore + 1);
    expect(observedErrors).toEqual([
      `future_version_conflict: schema v3 > v${META_SAVE_SCHEMA_VERSION}`,
    ]);

    // Second syncFromStorage() with unchanged v3Raw MUST be a 0-bump no-op
    expect(store.syncFromStorage()).toBe(false);
    expect(store.getRevision()).toBe(revBefore + 1);
    expect(observedErrors).toHaveLength(1);
    expect(writesAfterV3).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe(v3Raw);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3Raw);
  });

  it('Path B: restores masked future_version_conflict on v3Raw -> v4Raw with revision bump & notification, while preserving v4Raw -> v5Raw 0-churn', () => {
    const v3Raw = makeFutureRaw(3, 600);
    const v4Raw = makeFutureRaw(4, 700);
    const v5Raw = makeFutureRaw(5, 800);

    const backing = createMemoryStorage();
    saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 }));

    let throwReadError = false;
    let writesAfterV3 = 0;
    let trackingWrites = false;
    const storage: StorageLike = {
      getItem: (key) => {
        if (throwReadError) {
          throw new DOMException('Blocked', 'SecurityError');
        }
        return backing.getItem(key);
      },
      setItem: (key, value) => {
        if (trackingWrites) {
          writesAfterV3 += 1;
        }
        backing.setItem(key, value);
      },
      removeItem: (key) => backing.removeItem(key),
    };

    const store = new MetaProgressionStore(storage);
    backing.setItem(META_SAVE_KEY, v3Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    trackingWrites = true;
    expect(store.syncFromStorage()).toBe(false);
    expect(store.getLastSaveResult().error).toBe(
      `future_version_conflict: schema v3 > v${META_SAVE_SCHEMA_VERSION}`,
    );

    // Mask conflict with transient SecurityError
    throwReadError = true;
    store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
    expect(store.getLastSaveResult().error).toBe('SecurityError: Blocked');

    // Disk upgrades to v4Raw and getItem recovers
    backing.setItem(META_SAVE_KEY, v4Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v4Raw);
    throwReadError = false;

    const observedErrors: Array<string | undefined> = [];
    store.subscribe(() => {
      observedErrors.push(store.getLastSaveResult().error);
    });
    const revBefore = store.getRevision();

    expect(store.syncFromStorage()).toBe(false);
    expect(store.getLastSaveResult()).toEqual({
      ok: false,
      error: `future_version_conflict: schema v4 > v${META_SAVE_SCHEMA_VERSION}`,
      primarySaved: false,
      backupSaved: false,
    });
    expect(store.getRevision()).toBe(revBefore + 1);
    expect(observedErrors).toEqual([
      `future_version_conflict: schema v4 > v${META_SAVE_SCHEMA_VERSION}`,
    ]);

    // Already unmasked in future_version_conflict: upgrading v4Raw -> v5Raw updates error with 0-churn
    // (preserving Audit Defect #4 & C1c Bug 7 contract)
    backing.setItem(META_SAVE_KEY, v5Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v5Raw);
    const revAfterV4 = store.getRevision();
    expect(store.syncFromStorage()).toBe(false);
    expect(store.getLastSaveResult().error).toBe(
      `future_version_conflict: schema v5 > v${META_SAVE_SCHEMA_VERSION}`,
    );
    expect(store.getRevision()).toBe(revAfterV4);
    expect(observedErrors).toHaveLength(1);
    expect(writesAfterV3).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe(v5Raw);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v5Raw);
  });

  it('readOnly: never mutates lastSaveResult or fires spurious notifications on Path A or Path B', () => {
    const v3Raw = makeFutureRaw(3, 600);
    const v4Raw = makeFutureRaw(4, 700);
    const backing = createMemoryStorage();
    saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 }));

    let throwReadError = false;
    const storage: StorageLike = {
      getItem: (key) => {
        if (throwReadError) {
          throw new DOMException('Blocked', 'SecurityError');
        }
        return backing.getItem(key);
      },
      setItem: (key, value) => backing.setItem(key, value),
      removeItem: (key) => backing.removeItem(key),
    };

    const roStore = new MetaProgressionStore(storage, { readOnly: true });
    let roNotifs = 0;
    roStore.subscribe(() => {
      roNotifs += 1;
    });

    backing.setItem(META_SAVE_KEY, v3Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    const rev0 = roStore.getRevision();
    expect(roStore.syncFromStorage()).toBe(false);
    expect(roStore.getLastSaveResult()).toEqual({ ok: true });
    expect(roStore.getRevision()).toBe(rev0);
    expect(roNotifs).toBe(0);

    // Mutation under SecurityError on readOnly still keeps lastSaveResult { ok: true }
    throwReadError = true;
    roStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
    expect(roStore.getLastSaveResult()).toEqual({ ok: true });
    const revAfterSettle = roStore.getRevision();
    const notifsAfterSettle = roNotifs;

    // Path A recovery on unchanged v3Raw -> 0 bumps, 0 notifications, lastSaveResult unchanged
    throwReadError = false;
    expect(roStore.syncFromStorage()).toBe(false);
    expect(roStore.getLastSaveResult()).toEqual({ ok: true });
    expect(roStore.getRevision()).toBe(revAfterSettle);
    expect(roNotifs).toBe(notifsAfterSettle);

    // Path B upgrade to v4Raw -> 0 bumps, 0 notifications, lastSaveResult unchanged
    backing.setItem(META_SAVE_KEY, v4Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v4Raw);
    expect(roStore.syncFromStorage()).toBe(false);
    expect(roStore.getLastSaveResult()).toEqual({ ok: true });
    expect(roStore.getRevision()).toBe(revAfterSettle);
    expect(roNotifs).toBe(notifsAfterSettle);
  });
});

describe('Wave6-Meta-Fix: external future-version conflict exposure, unwedging masked clears & mid-session readError settlement recalc', () => {
  const makeFutureRaw = (version: number, ash: number): string => {
    const payload = {
      ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: ash }),
      schemaVersion: version,
    };
    return JSON.stringify({
      v: version,
      checksum: computeMetaChecksum(payload),
      payload,
    });
  };

  it('(a) hasExternalFutureVersionConflict() stays true even while lastSaveResult.error is masked by SecurityError, and is false in readOnly mode or after v3 clears', () => {
    const v3Raw = makeFutureRaw(3, 600);
    const backing = createMemoryStorage();
    saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 }));

    let throwReadError = false;
    const storage: StorageLike = {
      getItem: (key) => {
        if (throwReadError) {
          throw new DOMException('Blocked', 'SecurityError');
        }
        return backing.getItem(key);
      },
      setItem: (key, value) => backing.setItem(key, value),
      removeItem: (key) => backing.removeItem(key),
    };

    const store = new MetaProgressionStore(storage);
    const roStore = new MetaProgressionStore(storage, { readOnly: true });
    expect(store.hasExternalFutureVersionConflict()).toBe(false);
    expect(roStore.hasExternalFutureVersionConflict()).toBe(false);

    // Tab B writes v3Raw -> writable store enters external future-version conflict; readOnly stays false
    backing.setItem(META_SAVE_KEY, v3Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    expect(store.syncFromStorage()).toBe(false);
    expect(roStore.syncFromStorage()).toBe(false);
    expect(store.hasExternalFutureVersionConflict()).toBe(true);
    expect(store.getLastSaveResult().error).toContain('future_version_conflict');
    expect(roStore.hasExternalFutureVersionConflict()).toBe(false);
    expect(roStore.getLastSaveResult()).toEqual({ ok: true });

    // Transient SecurityError on getItem masks lastSaveResult.error, but conflict flag MUST stay true
    throwReadError = true;
    const purchaseRes = store.purchaseBonus('hull_reinforce');
    expect(purchaseRes.ok).toBe(true);
    expect(store.getLastSaveResult()).toEqual({
      ok: false,
      error: 'SecurityError: Blocked',
      primarySaved: false,
      backupSaved: false,
    });
    expect(store.hasExternalFutureVersionConflict()).toBe(true);

    // Lift SecurityError and clear v3Raw back to valid v2 -> conflict flag clears to false
    throwReadError = false;
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 385,
        totalAshEarned: 400,
        bonusLevels: {
          hull_reinforce: 1,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      }),
    );
    expect(store.syncFromStorage()).toBe(false);
    expect(store.hasExternalFutureVersionConflict()).toBe(false);
    expect(store.getLastSaveResult().ok).toBe(true);
    expect(roStore.syncFromStorage()).toBe(true);
    expect(roStore.hasExternalFutureVersionConflict()).toBe(false);
  });

  it('(b) unwedges masked SecurityError when external v3 switches to primary-only valid v2 (empty .bak), and clears cleanly on empty & corrupted transitions', () => {
    const v3Raw = makeFutureRaw(3, 600);

    // 1. Primary-only valid v2 with hull_reinforce: 1 (empty .bak so rawPrimary !== rawBackup)
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 }));

      let throwReadError = false;
      let writesAfterV3 = 0;
      let trackingWrites = false;
      const storage: StorageLike = {
        getItem: (key) => {
          if (throwReadError) {
            throw new DOMException('Blocked', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          if (trackingWrites) {
            writesAfterV3 += 1;
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      backing.setItem(META_SAVE_KEY, v3Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
      trackingWrites = true;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');

      // Mask lastSaveResult.error to SecurityError via purchaseBonus('hull_reinforce')
      throwReadError = true;
      expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(store.getLastSaveResult()).toEqual({
        ok: false,
        error: 'SecurityError: Blocked',
        primarySaved: false,
        backupSaved: false,
      });

      // Lift SecurityError; write valid v2 with hull_reinforce: 1 to META_SAVE_KEY ONLY (empty .bak)
      throwReadError = false;
      const v2PrimaryOnly = JSON.stringify(
        createMetaSaveEnvelope(
          migrateAndSanitizeMetaSave({
            ash: 385,
            totalAshEarned: 400,
            bonusLevels: {
              hull_reinforce: 1,
              barrel_calibration: 0,
              cooling_manifold: 0,
              ash_salvage: 0,
            },
          }),
        ),
      );
      backing.setItem(META_SAVE_KEY, v2PrimaryOnly);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      const observedOk: boolean[] = [];
      store.subscribe(() => {
        observedOk.push(store.getLastSaveResult().ok);
      });
      const revBefore = store.getRevision();

      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(observedOk).toEqual([true]);
      expect(writesAfterV3).toBe(0);
    }

    // 2. case 'empty' and case 'corrupted' with pendingMutations.length === 0 clear cleanly with 0 writes
    for (const mode of ['empty', 'corrupted'] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 }));

      let writes = 0;
      const storage: StorageLike = {
        getItem: (key) => backing.getItem(key),
        setItem: (key, value) => {
          writes += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      backing.setItem(META_SAVE_KEY, v3Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
      writes = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(false);

      if (mode === 'empty') {
        backing.removeItem(META_SAVE_KEY);
        backing.removeItem(META_SAVE_BACKUP_KEY);
      } else {
        backing.setItem(META_SAVE_KEY, '{corrupt-primary');
        backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
      }

      const revBefore = store.getRevision();
      expect(store.syncFromStorage()).toBe(false);
      expect(writes).toBe(0);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.getRevision()).toBe(revBefore + 1);
    }

    // 3. case 'empty' and case 'corrupted' after masked SecurityError (with queued pendingMutation)
    //    unmask/clear externalFutureVersion and flush queued mutation cleanly
    for (const mode of ['empty', 'corrupted'] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 }));

      let throwReadError = false;
      const storage: StorageLike = {
        getItem: (key) => {
          if (throwReadError) {
            throw new DOMException('Blocked', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      backing.setItem(META_SAVE_KEY, v3Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);

      throwReadError = true;
      expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(store.getLastSaveResult().error).toBe('SecurityError: Blocked');
      expect(store.hasExternalFutureVersionConflict()).toBe(true);

      throwReadError = false;
      if (mode === 'empty') {
        backing.removeItem(META_SAVE_KEY);
        backing.removeItem(META_SAVE_BACKUP_KEY);
      } else {
        backing.setItem(META_SAVE_KEY, '{corrupt-primary');
        backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
      }

      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.bonusLevels.hull_reinforce).toBe(1);
      expect(reloaded.data.ash).toBe(385);
    }
  });

  it('(c) defers run-settlement recalculation on mid-session getItem SecurityError, clears cleanly on unchanged disk, and does NOT defer on pure setItem QuotaExceededError', () => {
    const summary = { outcome: 'defeat' as const, finalTide: 4, kills: 100 };

    // 1. Clean boot -> Tab B upgrades ash_salvage: 5 & bestTide: 8 -> Tab A hits getItem SecurityError on settleRun
    {
      const backing = createMemoryStorage();
      let throwReadError = false;
      const tabAStorage: StorageLike = {
        getItem: (key) => {
          if (throwReadError) {
            throw new DOMException('Blocked', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const tabA = new MetaProgressionStore(tabAStorage);
      expect(tabA.getLoadStatus()).toBe('fresh');
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(tabA.getState().ash).toBe(0);
      expect(tabA.getState().bonusLevels.ash_salvage).toBe(0);
      expect(tabA.getState().stats.bestTide).toBe(0);

      // Tab B writes valid v2 with ash: 200, ash_salvage: 5, bestTide: 8
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 200,
          totalAshEarned: 200,
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 5,
          },
          stats: {
            runsCompleted: 4,
            victories: 0,
            bestTide: 8,
            totalKills: 500,
          },
        }),
      );

      // Tab A hits transient getItem SecurityError during settleRun
      throwReadError = true;
      const provisional = tabA.settleRun(summary);
      expect(provisional.isNewBestTide).toBe(true);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().error).toBe('SecurityError: Blocked');
      expect(tabA.hasPendingRunSettlementReconciliation()).toBe(true);

      // Lift SecurityError and sync -> reconciles against Tab B's ash_salvage (clamped to maxLevel 4) & bestTide: 8
      throwReadError = false;
      const expectedSettlement = calculateRunAshSettlement(summary, 5, 8, 200);
      expect(expectedSettlement.totalAshEarned).toBeGreaterThan(provisional.totalAshEarned);
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(tabA.getState().ash).toBe(200 + expectedSettlement.totalAshEarned);
      expect(tabA.getState().totalAshEarned).toBe(200 + expectedSettlement.totalAshEarned);
      expect(tabA.getState().bonusLevels.ash_salvage).toBe(META_BONUS_BY_ID.ash_salvage.maxLevel);
      expect(tabA.getState().stats.bestTide).toBe(8);
      expect(tabA.getLastRunSettlement()).toEqual(expectedSettlement);
      expect(tabA.getLastRunSettlement()!.isNewBestTide).toBe(false);
      expect(tabA.hasPendingRunSettlementReconciliation()).toBe(false);

      // Verify reconciled state persisted cleanly to disk
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(200 + expectedSettlement.totalAshEarned);
    }

    // 2. Unchanged disk when getItem recovers -> flushes pending settlement and clears reconciliation flag
    {
      const backing = createMemoryStorage();
      let throwReadError = false;
      const storage: StorageLike = {
        getItem: (key) => {
          if (throwReadError) {
            throw new DOMException('Blocked', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      throwReadError = true;
      const settled = store.settleRun(summary);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      // Recover with disk completely unchanged -> flushPendingOrHealedState() persists & clears pendingMutations
      throwReadError = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(store.getState().ash).toBe(settled.totalAshEarned);
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(settled.totalAshEarned);
    }

    // 3. Pure setItem QuotaExceededError (disk read cleanly) MUST keep hasPendingRunSettlementReconciliation() === false
    {
      const backing = createMemoryStorage();
      let throwQuota = false;
      const storage: StorageLike = {
        getItem: (key) => backing.getItem(key),
        setItem: (key, value) => {
          if (throwQuota) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      throwQuota = true;
      const settled = store.settleRun(summary);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);

      // Even if Tab B writes a richer save before quota recovers, this run was computed on a verified disk read
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 200,
          totalAshEarned: 200,
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 5,
          },
          stats: {
            runsCompleted: 4,
            victories: 0,
            bestTide: 8,
            totalKills: 500,
          },
        }),
      );
      throwQuota = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getState().ash).toBe(200 + settled.totalAshEarned);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
    }
  });

  it('(d) bumps revision and notifies subscribers when masked future conflict clears while write-blocked flush fails with identical SecurityError across empty, corrupted & v2 transitions', () => {
    const v3Raw = makeFutureRaw(3, 600);
    const initialV2 = migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 });

    for (const mode of ['empty', 'corrupted', 'v2'] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialV2);

      let throwReadError = false;
      let throwWriteError = false;
      const storage: StorageLike = {
        getItem: (key) => {
          if (throwReadError) {
            throw new DOMException('Blocked', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          if (throwWriteError) {
            throw new DOMException('Blocked', 'SecurityError');
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      backing.setItem(META_SAVE_KEY, v3Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');

      // Both reads and writes fail with SecurityError; purchaseBonus queues pendingMutation & masks error
      throwReadError = true;
      throwWriteError = true;
      expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({
        ok: false,
        error: 'SecurityError: Blocked',
        primarySaved: false,
        backupSaved: false,
      });

      // Reads recover with v3 cleared (empty / corrupted / v2 identical to pre-purchase baseline),
      // while setItem STILL throws identical 'SecurityError: Blocked' during pending flush
      throwReadError = false;
      if (mode === 'empty') {
        backing.removeItem(META_SAVE_KEY);
        backing.removeItem(META_SAVE_BACKUP_KEY);
      } else if (mode === 'corrupted') {
        backing.setItem(META_SAVE_KEY, '{corrupt-primary');
        backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
      } else {
        saveMetaSave(backing, initialV2);
      }

      const observed: Array<{ readonly conflict: boolean; readonly error?: string }> = [];
      store.subscribe(() => {
        observed.push({
          conflict: store.hasExternalFutureVersionConflict(),
          error: store.getLastSaveResult().error,
        });
      });
      const revBefore = store.getRevision();

      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({
        ok: false,
        error: 'SecurityError: Blocked',
        primarySaved: false,
        backupSaved: false,
      });
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(observed).toEqual([{ conflict: false, error: 'SecurityError: Blocked' }]);

      // Repeat sync while storage & error unchanged MUST remain a 0-bump, 0-notify no-op
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(observed).toHaveLength(1);
    }

    // readOnly store MUST still keep 0 bumps & 0 notifications when clearing external v3
    for (const mode of ['empty', 'corrupted', 'v2'] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialV2);
      const roStore = new MetaProgressionStore(backing, { readOnly: true });
      let roNotifs = 0;
      roStore.subscribe(() => {
        roNotifs += 1;
      });
      backing.setItem(META_SAVE_KEY, v3Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
      expect(roStore.syncFromStorage()).toBe(false);
      const rev0 = roStore.getRevision();

      if (mode === 'empty') {
        backing.removeItem(META_SAVE_KEY);
        backing.removeItem(META_SAVE_BACKUP_KEY);
      } else if (mode === 'corrupted') {
        backing.setItem(META_SAVE_KEY, '{corrupt-primary');
        backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
      } else {
        saveMetaSave(backing, initialV2);
      }

      expect(roStore.syncFromStorage()).toBe(false);
      expect(roStore.hasExternalFutureVersionConflict()).toBe(false);
      expect(roStore.getRevision()).toBe(rev0);
      expect(roNotifs).toBe(0);
    }
  });

  it('(e) finalizes deferred mid-session settlement on verified unchanged, empty & corrupted reads even when setItem fails, preventing future Tab B retroactive recalc', () => {
    const summary = { outcome: 'defeat' as const, finalTide: 4, kills: 100 };
    const initialV2 = migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 });
    const laterTabBV2 = migrateAndSanitizeMetaSave({
      ash: 200,
      totalAshEarned: 200,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 5,
      },
      stats: {
        runsCompleted: 4,
        victories: 0,
        bestTide: 8,
        totalKills: 500,
      },
    });

    for (const diskMode of ['unchanged', 'empty', 'corrupted'] as const) {
      for (const writeErrMode of ['quota', 'same_security'] as const) {
        const backing = createMemoryStorage();
        saveMetaSave(backing, initialV2);

        let throwReadError = false;
        let throwWriteError = false;
        const storage: StorageLike = {
          getItem: (key) => {
            if (throwReadError) {
              throw new DOMException('Blocked', 'SecurityError');
            }
            return backing.getItem(key);
          },
          setItem: (key, value) => {
            if (throwWriteError) {
              if (writeErrMode === 'quota') {
                throw new DOMException('Quota exceeded', 'QuotaExceededError');
              }
              throw new DOMException('Blocked', 'SecurityError');
            }
            backing.setItem(key, value);
          },
          removeItem: (key) => backing.removeItem(key),
        };

        const store = new MetaProgressionStore(storage);
        expect(store.getLoadStatus()).toBe('ok');
        expect(store.getState().ash).toBe(50);

        // Mid-session getItem SecurityError during settleRun -> deferred settlement queued
        throwReadError = true;
        throwWriteError = true;
        const provisional = store.settleRun(summary);
        expect(provisional.totalAshEarned).toBe(20);
        expect(provisional.isNewBestTide).toBe(true);
        expect(store.getLastSaveResult().error).toBe('SecurityError: Blocked');
        expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

        // Reads recover on unchanged / empty / corrupted disk while setItem STILL fails
        throwReadError = false;
        if (diskMode === 'empty') {
          backing.removeItem(META_SAVE_KEY);
          backing.removeItem(META_SAVE_BACKUP_KEY);
        } else if (diskMode === 'corrupted') {
          backing.setItem(META_SAVE_KEY, '{corrupt-primary');
          backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
        }

        const observed: Array<{ readonly pendingReconcile: boolean; readonly ok: boolean }> = [];
        store.subscribe(() => {
          observed.push({
            pendingReconcile: store.hasPendingRunSettlementReconciliation(),
            ok: store.getLastSaveResult().ok,
          });
        });
        const revBefore = store.getRevision();

        expect(store.syncFromStorage()).toBe(false);
        expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(store.getRevision()).toBe(revBefore + 1);
        expect(observed).toEqual([{ pendingReconcile: false, ok: false }]);

        // Repeat syncFromStorage() with unchanged disk & identical write error MUST be 0-bump / 0-notify
        expect(store.syncFromStorage()).toBe(false);
        expect(store.getRevision()).toBe(revBefore + 1);
        expect(observed).toHaveLength(1);

        // A *subsequent* Tab B write with ash_salvage: 5 & bestTide: 8 MUST NOT retroactively alter this run
        saveMetaSave(backing, laterTabBV2);
        throwWriteError = false;
        expect(store.syncFromStorage()).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
        expect(store.getState().ash).toBe(200 + provisional.totalAshEarned);
        expect(store.getState().totalAshEarned).toBe(200 + provisional.totalAshEarned);
        expect(store.getLastRunSettlement()!.totalAshEarned).toBe(provisional.totalAshEarned);
        expect(store.getLastRunSettlement()!.isNewBestTide).toBe(true);
      }
    }

    // While externalFutureVersion !== null (disk still holds v3Raw), deferred settlement MUST NOT finalize prematurely
    {
      const v3Raw = makeFutureRaw(3, 600);
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialV2);
      let throwReadError = false;
      const storage: StorageLike = {
        getItem: (key) => {
          if (throwReadError) {
            throw new DOMException('Blocked', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      backing.setItem(META_SAVE_KEY, v3Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);

      throwReadError = true;
      store.settleRun(summary);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      // Lift getItem error while v3Raw is still on disk -> conflict unmasks, deferred settlement stays pending
      throwReadError = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      // Once disk switches to valid v2 (laterTabBV2), deferred settlement reconciles cleanly
      saveMetaSave(backing, laterTabBV2);
      const expected = calculateRunAshSettlement(summary, 5, 8, 200);
      expect(store.syncFromStorage()).toBe(true);
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(store.getState().ash).toBe(200 + expected.totalAshEarned);
      expect(store.getLastRunSettlement()).toEqual(expected);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(false);
    }
  });
});

describe('Wave-7 Meta-Store-Fix: Finding 2 Path B/C, Finding 3 Path A/B & Wave-8 P1-1/P1-2', () => {
  const makeFutureRaw = (
    version: number,
    ash: number,
    extras?: Record<string, unknown>,
  ): string => {
    const payload = {
      ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: Math.max(ash, 500) }),
      schemaVersion: version,
      ...(extras ?? {}),
    };
    return JSON.stringify({
      v: version,
      checksum: computeMetaChecksum(payload),
      payload,
    });
  };

  it('(1) Finding 3 Path A + Wave-8 P1-2: defers single & multi-run settleRun recalculation while externalFutureVersion is active (readable disk), reconciles on v2 recovery, finalizes safely on empty/corrupted, and keeps readOnly zero-side-effect', () => {
    const summary1 = { outcome: 'defeat' as const, finalTide: 4, kills: 100 };
    const summary2 = { outcome: 'defeat' as const, finalTide: 6, kills: 150 };
    const initialV2 = migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 });
    const v3Raw = makeFutureRaw(3, 600);
    const richV2 = migrateAndSanitizeMetaSave({
      ash: 200,
      totalAshEarned: 200,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 4,
      },
      stats: {
        runsCompleted: 6,
        victories: 1,
        bestTide: 12,
        totalKills: 800,
      },
    });

    // (a) Readable disk under externalFutureVersion: 2 runs settled -> both deferred ->
    //     disk switches to richV2 -> both recalculate sequentially & lastRunSettlement updates accurately
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialV2);
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      backing.setItem(META_SAVE_KEY, v3Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      writes = 0;

      const prov1 = store.settleRun(summary1);
      expect(prov1.isNewBestTide).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);
      expect(writes).toBe(0);

      const prov2 = store.settleRun(summary2);
      expect(prov2.isNewBestTide).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);
      expect(writes).toBe(0);

      // Repeat syncFromStorage while v3Raw remains unchanged: stays pending, 0 bumps/notifs/writes
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBeforeNoop = store.getRevision();
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);
      expect(store.getRevision()).toBe(revBeforeNoop);
      expect(notifs).toBe(0);
      expect(writes).toBe(0);

      // Disk switches back to valid richV2 (ash: 200, ash_salvage: 4, bestTide: 12)
      saveMetaSave(backing, richV2);
      const expected1 = calculateRunAshSettlement(summary1, 4, 12, 200);
      const expected2 = calculateRunAshSettlement(
        summary2,
        4,
        12,
        200 + expected1.totalAshEarned,
      );
      expect(expected1.totalAshEarned).toBeGreaterThan(prov1.totalAshEarned);
      expect(expected2.totalAshEarned).toBeGreaterThan(prov2.totalAshEarned);

      expect(store.syncFromStorage()).toBe(true);
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getState().ash).toBe(200 + expected1.totalAshEarned + expected2.totalAshEarned);
      expect(store.getState().totalAshEarned).toBe(
        200 + expected1.totalAshEarned + expected2.totalAshEarned,
      );
      expect(store.getLastRunSettlement()).toEqual(expected2);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(false);
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(
        200 + expected1.totalAshEarned + expected2.totalAshEarned,
      );
    }

    // (b) External v3 switches to empty/corrupted (with both writable & write-failing storage):
    //     finalizes deferred settlements safely against baseline, clears flag, notifies subscribers,
    //     and prevents later Tab B richV2 from retroactively altering Run 1 & Run 2
    for (const diskMode of ['empty', 'corrupted'] as const) {
      for (const failWrites of [false, true] as const) {
        const backing = createMemoryStorage();
        saveMetaSave(backing, initialV2);
        let blockWrites = false;
        const storage: StorageLike = {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            if (blockWrites) {
              throw new DOMException('Quota exceeded', 'QuotaExceededError');
            }
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };

        const store = new MetaProgressionStore(storage);
        backing.setItem(META_SAVE_KEY, v3Raw);
        backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
        expect(store.syncFromStorage()).toBe(false);
        expect(store.hasExternalFutureVersionConflict()).toBe(true);

        const prov1 = store.settleRun(summary1);
        const prov2 = store.settleRun(summary2);
        expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

        blockWrites = failWrites;
        if (diskMode === 'empty') {
          backing.removeItem(META_SAVE_KEY);
          backing.removeItem(META_SAVE_BACKUP_KEY);
        } else {
          backing.setItem(META_SAVE_KEY, '{corrupt-primary');
          backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
        }

        const observed: boolean[] = [];
        store.subscribe(() => {
          observed.push(store.hasPendingRunSettlementReconciliation());
        });
        const revBefore = store.getRevision();

        expect(store.syncFromStorage()).toBe(false);
        expect(store.hasExternalFutureVersionConflict()).toBe(false);
        expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
        expect(store.getLastSaveResult().ok).toBe(!failWrites);
        expect(store.getRevision()).toBe(revBefore + 1);
        expect(observed).toEqual([false]);

        if (!failWrites) {
          expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(
            50 + prov1.totalAshEarned + prov2.totalAshEarned,
          );
        }

        // Later Tab B write MUST NOT retroactively recalculate finalized runs
        saveMetaSave(backing, richV2);
        blockWrites = false;
        expect(store.syncFromStorage()).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(true);
        const expectedAsh = failWrites ? 200 + prov1.totalAshEarned + prov2.totalAshEarned : 200;
        expect(store.getState().ash).toBe(expectedAsh);
        expect(store.getLastRunSettlement()!.totalAshEarned).toBe(prov2.totalAshEarned);
        expect(store.getLastRunSettlement()!.isNewBestTide).toBe(true);
      }
    }

    // (c) readOnly store under externalFutureVersion keeps zero pending reconciliation & zero writes
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialV2);
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const roStore = new MetaProgressionStore(storage, { readOnly: true });
      backing.setItem(META_SAVE_KEY, v3Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
      expect(roStore.syncFromStorage()).toBe(false);
      roStore.settleRun(summary1);
      expect(roStore.hasExternalFutureVersionConflict()).toBe(false);
      expect(roStore.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(roStore.getLastSaveResult()).toEqual({ ok: true });
      expect(writes).toBe(0);
    }
  });

  it('(2) Finding 3 Path B: defers settleRun when runtime primary/backup throws SecurityError under boot readError while protecting Wave2-Meta-Fix', () => {
    const summary1 = { outcome: 'defeat' as const, finalTide: 4, kills: 100 };
    const baseV2 = migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 });
    const richV2 = migrateAndSanitizeMetaSave({
      ash: 200,
      totalAshEarned: 200,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 4,
      },
      stats: {
        runsCompleted: 6,
        victories: 1,
        bestTide: 12,
        totalKills: 800,
      },
    });

    // (a) Boot with ONLY future.bak SecurityError (primaryUnverifiedAtBoot === false), then runtime
    //     primary or backup throws SecurityError before settleRun()
    for (const blindMode of ['primary_throws', 'backup_throws'] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(backing, baseV2);
      let blockPrimary = false;
      let blockBackup = false;
      let blockFuture = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockPrimary && k === META_SAVE_KEY) {
            throw new DOMException('Blocked primary', 'SecurityError');
          }
          if (blockBackup && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked backup', 'SecurityError');
          }
          if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(false);

      // Tab B writes richV2 (ash: 200, ash_salvage: 4, bestTide: 12)
      saveMetaSave(backing, richV2);

      if (blindMode === 'primary_throws') {
        blockPrimary = true;
      } else {
        blockBackup = true;
      }

      const provisional = store.settleRun(summary1);
      expect(provisional.totalAshEarned).toBe(20);
      expect(provisional.isNewBestTide).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      // Recover all reads -> Run 1 MUST recalculate against Tab B's ash_salvage: 4 & bestTide: 12!
      blockPrimary = false;
      blockBackup = false;
      blockFuture = false;
      const expected = calculateRunAshSettlement(summary1, 4, 12, 200);
      expect(expected.totalAshEarned).toBe(28);
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(store.getState().ash).toBe(200 + expected.totalAshEarned);
      expect(store.getLastRunSettlement()).toEqual(expected);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(false);
    }

    // (b) Negative guard: boot with ONLY future.bak SecurityError + unchanged disk during settleRun()
    //     keeps hasPendingRunSettlementReconciliation() === false (Wave2-Meta-Fix intact)
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, baseV2);
      let blockFuture = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      const settled = store.settleRun(summary1);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);

      saveMetaSave(backing, richV2);
      blockFuture = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(200 + settled.totalAshEarned);
      expect(store.getLastRunSettlement()!.totalAshEarned).toBe(settled.totalAshEarned);
    }

    // (c) Independent coverage without primary-change short-circuit:
    //     boot with primary="{corrupt", backup=baseV2 + future.bak SecurityError (primary stays unchanged)
    //     (i) runtime .bak throws SecurityError -> hits (backupBlindMatters && !backupReadOk)
    //     (ii) runtime .bak mutated to richV2 while future.bak still throws -> hits backupChanged
    for (const mode of ['backup_throws_primary_unchanged', 'backup_changed_primary_unchanged'] as const) {
      const baseV2Raw = JSON.stringify(createMetaSaveEnvelope(baseV2));
      const richV2Raw = JSON.stringify(createMetaSaveEnvelope(richV2));
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt-primary',
        [META_SAVE_BACKUP_KEY]: baseV2Raw,
      });
      let blockBackup = false;
      let blockFuture = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockBackup && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked backup', 'SecurityError');
          }
          if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('recovered_from_backup');
      expect(store.getState().ash).toBe(50);
      expect(store.getLastSaveResult().ok).toBe(false);

      // Tab B updates ONLY .bak to richV2 while primary remains identical "{corrupt-primary"
      backing.setItem(META_SAVE_BACKUP_KEY, richV2Raw);
      if (mode === 'backup_throws_primary_unchanged') {
        blockBackup = true;
      }

      const provisional = store.settleRun(summary1);
      expect(provisional.totalAshEarned).toBe(20);
      expect(provisional.isNewBestTide).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      blockBackup = false;
      blockFuture = false;
      const expected = calculateRunAshSettlement(summary1, 4, 12, 200);
      expect(expected.totalAshEarned).toBe(28);
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(store.getState().ash).toBe(200 + expected.totalAshEarned);
      expect(store.getLastRunSettlement()).toEqual(expected);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(false);
    }
  });

  it('(2b) Wave-8 P1-1: defers settleRun when primary is readable but already mutated by Tab B while .bak or future.bak throws SecurityError', () => {
    const summary1 = { outcome: 'defeat' as const, finalTide: 4, kills: 100 };
    const baseV2 = migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 });
    const richV2 = migrateAndSanitizeMetaSave({
      ash: 200,
      totalAshEarned: 200,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 4,
      },
      stats: {
        runsCompleted: 6,
        victories: 1,
        bestTide: 12,
        totalKills: 800,
      },
    });

    for (const blockedKey of [META_SAVE_FUTURE_BACKUP_KEY, META_SAVE_BACKUP_KEY] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(backing, baseV2);
      let blockKey = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockKey && k === blockedKey) {
            throw new DOMException('Blocked key', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');

      // Tab B writes richV2 BEFORE Tab A settles, while primary is readable & blockedKey still throws
      saveMetaSave(backing, richV2);

      const provisional = store.settleRun(summary1);
      expect(provisional.totalAshEarned).toBe(20);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      blockKey = false;
      const expected = calculateRunAshSettlement(summary1, 4, 12, 200);
      expect(store.syncFromStorage()).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(store.getState().ash).toBe(200 + expected.totalAshEarned);
      expect(store.getLastRunSettlement()).toEqual(expected);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(false);
    }
  });

  it('(2c) Wave-8 P1-2: multi-run mixed deferred Run 1 + non-deferred Run 2 keeps hasPendingRunSettlementReconciliation() true and notifies subscribers when finalizeDeferredSettlementsAgainstBaseline() clears Run 1 under empty/corrupted write-failing recovery', () => {
    const summary1 = { outcome: 'defeat' as const, finalTide: 4, kills: 100 };
    const summary2 = { outcome: 'defeat' as const, finalTide: 5, kills: 120 };
    const baseV2 = migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 });
    const v3Raw = makeFutureRaw(3, 600);

    for (const diskMode of ['empty', 'corrupted'] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(backing, baseV2);
      let blockPrimary = true;
      let blockFuture = true;
      let blockWrites = false;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockPrimary && k === META_SAVE_KEY) {
            throw new DOMException('Blocked', 'SecurityError');
          }
          if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Blocked', 'SecurityError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      // Boot with primary readable & only future.bak throwing -> primaryUnverifiedAtBoot === false
      blockPrimary = false;
      const store = new MetaProgressionStore(storage);

      // Run 1 while primary throws -> deferred (seq 1)
      blockPrimary = true;
      store.settleRun(summary1);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      // Run 2 while primary readable & unchanged, only future.bak still throws -> non-deferred (seq 2)
      blockPrimary = false;
      store.settleRun(summary2);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      // Recover future.bak onto v3Raw (keeps pendingMutations queued), then clear disk under SecurityError write fail
      backing.setItem(META_SAVE_KEY, v3Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
      blockFuture = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      blockWrites = true;
      if (diskMode === 'empty') {
        backing.removeItem(META_SAVE_KEY);
        backing.removeItem(META_SAVE_BACKUP_KEY);
      } else {
        backing.setItem(META_SAVE_KEY, '{corrupt-primary');
        backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
      }

      const observed: boolean[] = [];
      store.subscribe(() => {
        observed.push(store.hasPendingRunSettlementReconciliation());
      });
      const revBefore = store.getRevision();

      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(observed).toEqual([false]);

      // Subsequent sync with unchanged disk & error stays 0-bump / 0-notify
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(observed).toHaveLength(1);
    }

    // Also test direct mid-session ReadError Run 1 + externalFutureVersion -> empty/corrupted write fail
    // when Run 1 was deferred on boot primaryUnverifiedAtBoot (fails RED even independently of Path B!)
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, baseV2);
      let blockPrimary = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockPrimary && k === META_SAVE_KEY) {
            throw new DOMException('Blocked primary', 'SecurityError');
          }
          if (blockPrimary && k === META_SAVE_BACKUP_KEY) {
            return null;
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(storage);
      store.settleRun(summary1); // deferred seq 1
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);
      // Recover onto v3Raw so externalFutureVersion = 3, keeping deferred Run 1 queued
      backing.setItem(META_SAVE_KEY, v3Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v3Raw);
      blockPrimary = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      // Run 2 under externalFutureVersion -> must keep hasPendingRunSettlementReconciliation() === true!
      store.settleRun(summary2);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);
    }
  });

  it('(3) Finding 2 Path B: boot v99 + transient future.bak SecurityError recovers without false future_version_conflict, stays writable with verbatim archiving, while external v99/v100 or unverified boot primary still locks', () => {
    const v99Raw = makeFutureRaw(99, 500, { futureRelics: ['sun-core'] });
    const v99OtherRaw = makeFutureRaw(99, 777, { futureRelics: ['moon-core'] });
    const v100Raw = makeFutureRaw(100, 900, { futureRelics: ['star-core'] });

    // (a) Boot v99 (primary === .bak) + ONLY future.bak SecurityError -> recovery keeps writable boot contract
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v99Raw,
        [META_SAVE_BACKUP_KEY]: v99Raw,
      });
      let blockFuture = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(500);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(false);

      const observed: boolean[] = [];
      store.subscribe(() => {
        observed.push(store.getLastSaveResult().ok);
      });
      const revBefore = store.getRevision();
      blockFuture = false;
      writes = 0;

      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(observed).toEqual([true]);
      expect(writes).toBe(0);
      expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      // Repeat sync is O(1) 0-parse, 0-write, 0-bump, 0-notify
      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpy).not.toHaveBeenCalled();
        expect(writes).toBe(0);
        expect(store.getRevision()).toBe(revBefore + 1);
        expect(observed).toHaveLength(1);
      } finally {
        parseSpy.mockRestore();
      }

      // First actual mutation archives verbatim v99 to future.bak and writes live v2 cleanly
      const purchase = store.purchaseCard('chassis-cold-bore-chamber');
      expect(purchase.ok).toBe(true);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);
      expect((JSON.parse(backing.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope).v).toBe(
        META_SAVE_SCHEMA_VERSION,
      );
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));
    }

    // (b) Boot v99 + future.bak SecurityError + queued mutation -> recovery archives v99 & flushes v2
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v99Raw,
        [META_SAVE_BACKUP_KEY]: v99Raw,
      });
      let blockFuture = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(false);

      blockFuture = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);
      expect(loadMetaSave(backing, { readOnly: true }).data.bonusLevels.hull_reinforce).toBe(1);
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(485);
    }

    // (c) Negative guard: external Tab B overwrites disk with different v99 or v100 before recovery ->
    //     MUST enter externalFutureVersion read-only lock with 0 writes!
    for (const replacement of [v99OtherRaw, v100Raw] as const) {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v99Raw,
        [META_SAVE_BACKUP_KEY]: v99Raw,
      });
      let blockFuture = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      backing.setItem(META_SAVE_KEY, replacement);
      backing.setItem(META_SAVE_BACKUP_KEY, replacement);
      blockFuture = false;
      writes = 0;

      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');
      expect(writes).toBe(0);
      expect(backing.getItem(META_SAVE_KEY)).toBe(replacement);
    }

    // (d) Negative guard: boot with primary blocked (unverified) on v99 -> recovery MUST lock with 0 writes
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v99Raw,
        [META_SAVE_BACKUP_KEY]: v99Raw,
      });
      let blockPrimary = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockPrimary) {
            throw new DOMException('Blocked all', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      blockPrimary = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      expect(store.getLastSaveResult().error).toBe(
        `future_version_conflict: schema v99 > v${META_SAVE_SCHEMA_VERSION}`,
      );
      expect(writes).toBe(0);
      expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
    }
  });

  it('(4) Finding 2 Path C: boot .bak mirror QuotaExceededError recovers cleanly on syncFromStorage() for both v99 (verbatim mirror, no downgrade) and v2 (backup heal + v99 .bak archive), keeping 0-bump/0-parse while blocked and 0-write in readOnly', () => {
    const v99Raw = makeFutureRaw(99, 500, { futureRelics: ['sun-core'] });
    const v2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 180, totalAshEarned: 180 })),
    );
    const staleV2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 90, totalAshEarned: 90 })),
    );

    // (a) Boot primary=v99, backup=v2 (and backup=null) with .bak QuotaExceededError
    for (const initialBak of [v2Raw, null] as const) {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v99Raw,
        ...(initialBak !== null ? { [META_SAVE_BACKUP_KEY]: initialBak } : {}),
      });
      let blockBackup = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackup && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(500);
      expect(store.getLastSaveResult()).toMatchObject({
        ok: false,
        primarySaved: true,
        backupSaved: false,
      });
      expect(store.getLastSaveResult().error).toContain('QuotaExceededError');

      // While quota still fails: repeat syncFromStorage() is 0-parse, 0-bump, 0-notify
      const observed: boolean[] = [];
      store.subscribe(() => {
        observed.push(store.getLastSaveResult().ok);
      });
      const revBeforeBlocked = store.getRevision();
      const parseSpyBlocked = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpyBlocked).not.toHaveBeenCalled();
        expect(store.getRevision()).toBe(revBeforeBlocked);
        expect(observed).toHaveLength(0);
      } finally {
        parseSpyBlocked.mockRestore();
      }
      expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(initialBak);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      // Quota recovers -> syncFromStorage() mirrors verbatim v99 to .bak (NO downgrade to v2!)
      blockBackup = false;
      writes = 0;
      const parseSpyRecover = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpyRecover).not.toHaveBeenCalled();
      } finally {
        parseSpyRecover.mockRestore();
      }
      expect(writes).toBe(1);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(store.getRevision()).toBe(revBeforeBlocked + 1);
      expect(observed).toEqual([true]);
      expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      // Next syncFromStorage() is O(1) 0-parse, 0-write, 0-bump, 0-notify
      writes = 0;
      const parseSpyIdle = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpyIdle).not.toHaveBeenCalled();
        expect(writes).toBe(0);
        expect(store.getRevision()).toBe(revBeforeBlocked + 1);
        expect(observed).toHaveLength(1);
      } finally {
        parseSpyIdle.mockRestore();
      }

      // Subsequent mutation archives verbatim v99 to future.bak and persists live v2
      const settled = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(500 + settled.totalAshEarned);
    }

    // (b) Boot primary=v2, backup=null/staleV2 with QuotaExceededError (both .bak-only & all-writes blocked)
    for (const initialBak of [null, staleV2Raw] as const) {
      for (const blockAll of [false, true] as const) {
        const backing = createMemoryStorage({
          [META_SAVE_KEY]: v2Raw,
          ...(initialBak !== null ? { [META_SAVE_BACKUP_KEY]: initialBak } : {}),
        });
        let blockQuota = true;
        let writes = 0;
        const storage: StorageLike = {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            if (blockQuota && (blockAll || k === META_SAVE_BACKUP_KEY)) {
              throw new DOMException('Quota exceeded', 'QuotaExceededError');
            }
            writes += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };

        const store = new MetaProgressionStore(storage);
        expect(store.getLoadStatus()).toBe('ok');
        expect(store.getState().ash).toBe(180);
        expect(store.getLastSaveResult()).toMatchObject({
          ok: false,
          primarySaved: true,
          backupSaved: false,
        });

        // While quota still fails: 0-parse, 0-bump, 0-notify
        const observed: boolean[] = [];
        store.subscribe(() => {
          observed.push(store.getLastSaveResult().ok);
        });
        const rev0 = store.getRevision();
        const parseSpy = vi.spyOn(JSON, 'parse');
        try {
          expect(store.syncFromStorage()).toBe(false);
          expect(parseSpy).not.toHaveBeenCalled();
          expect(store.getRevision()).toBe(rev0);
          expect(observed).toHaveLength(0);
        } finally {
          parseSpy.mockRestore();
        }

        // Quota recovers -> heals .bak, clears error, notifies once
        blockQuota = false;
        writes = 0;
        expect(store.syncFromStorage()).toBe(false);
        expect(writes).toBe(1);
        expect(store.getLastSaveResult()).toEqual({
          ok: true,
          primarySaved: true,
          backupSaved: true,
        });
        expect(store.getRevision()).toBe(rev0 + 1);
        expect(observed).toEqual([true]);
        expect(backing.getItem(META_SAVE_KEY)).toBe(v2Raw);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);

        // Next sync is O(1) 0-parse, 0-write, 0-bump, 0-notify
        writes = 0;
        const parseSpy2 = vi.spyOn(JSON, 'parse');
        try {
          expect(store.syncFromStorage()).toBe(false);
          expect(parseSpy2).not.toHaveBeenCalled();
          expect(writes).toBe(0);
          expect(store.getRevision()).toBe(rev0 + 1);
          expect(observed).toHaveLength(1);
        } finally {
          parseSpy2.mockRestore();
        }
      }
    }

    // (c) Boot primary=v2, backup=v99 with future.bak QuotaExceededError ->
    //     preserves v99 in .bak while blocked, then archives v99 & heals .bak to v2 on recovery
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v99Raw,
      });
      let blockFutureArchive = true;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockFutureArchive && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Future archive full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastSaveResult()).toMatchObject({
        ok: false,
        primarySaved: true,
        backupSaved: false,
      });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);

      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const rev0 = store.getRevision();
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getRevision()).toBe(rev0);
      expect(notifs).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      blockFutureArchive = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(store.getRevision()).toBe(rev0 + 1);
      expect(notifs).toBe(1);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);
    }

    // (d) readOnly store on boot primary=v99/v2 with diverged .bak performs 0 writes, 0 bumps, 0 notifies
    const readOnlySeeds: readonly Record<string, string>[] = [
      { [META_SAVE_KEY]: v99Raw, [META_SAVE_BACKUP_KEY]: v2Raw },
      { [META_SAVE_KEY]: v2Raw },
    ];
    for (const seed of readOnlySeeds) {
      const backing = createMemoryStorage(seed);
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const roStore = new MetaProgressionStore(storage, { readOnly: true });
      let notifs = 0;
      roStore.subscribe(() => {
        notifs += 1;
      });
      const rev0 = roStore.getRevision();
      expect(roStore.getLastSaveResult()).toEqual({ ok: true });
      expect(roStore.syncFromStorage()).toBe(false);
      expect(roStore.getRevision()).toBe(rev0);
      expect(notifs).toBe(0);
      expect(writes).toBe(0);
    }
  });

  it('(5a) Wave-7 R2 P1-1: external future-slot repair finalizes deferred settlements and prevents retroactive Tab B recalc', () => {
    const summary1 = { outcome: 'defeat' as const, finalTide: 4, kills: 100 };
    const v99Raw = makeFutureRaw(99, 500, { futureRelics: ['sun-core'] });
    const richV2 = migrateAndSanitizeMetaSave({
      ash: 200,
      totalAshEarned: 200,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 4,
      },
      stats: {
        runsCompleted: 6,
        victories: 1,
        bestTide: 12,
        totalKills: 800,
      },
    });

    // Boot v99 with .bak quota fail (Path C) OR recovered_from_backup + future.bak SecurityError ->
    // primary quota fail (Path B -> pendingFutureSlotMirror target='primary'), then transient read
    // error during settleRun() + external Tab repairs missing/corrupt v99 slot while writes STILL fail ->
    // MUST finalize deferred settlement, clear reconciliation flag, notify subscribers, transition
    // loadStatus='ok' (when primary healed), and prevent later Tab B richV2 from retroactively recalculating Run 1!
    for (const slotMode of ['backup_missing', 'primary_corrupt_path_b'] as const) {
      const backing = createMemoryStorage(
        slotMode === 'backup_missing'
          ? { [META_SAVE_KEY]: v99Raw }
          : { [META_SAVE_KEY]: '{corrupt-primary', [META_SAVE_BACKUP_KEY]: v99Raw },
      );
      let blockFutureRead = slotMode === 'primary_corrupt_path_b';
      let blockReads = false;
      let blockWrites = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockReads) {
            throw new DOMException('Transient read error', 'SecurityError');
          }
          if (blockFutureRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe(
        slotMode === 'backup_missing' ? 'ok' : 'recovered_from_backup',
      );
      expect(store.getState().ash).toBe(500);
      expect(store.getLastSaveResult().ok).toBe(false);

      if (slotMode === 'primary_corrupt_path_b') {
        // Recover future.bak while primary writes still hit QuotaExceededError ->
        // arms pendingFutureSlotMirror = { target: 'primary', raw: v99Raw }
        blockFutureRead = false;
        expect(store.syncFromStorage()).toBe(false);
        expect(store.getLoadStatus()).toBe('recovered_from_backup');
        expect(store.getLastSaveResult()).toMatchObject({
          ok: false,
          primarySaved: false,
          backupSaved: true,
        });
      }

      // Transient read error while settling Run 1 -> queues deferred settle_run
      blockReads = true;
      const provisional = store.settleRun(summary1);
      expect(provisional.totalAshEarned).toBe(20);
      expect(provisional.isNewBestTide).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(true);

      // Reads recover & external Tab repairs the missing/corrupt v99 slot verbatim while writes STILL fail
      blockReads = false;
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);

      const observed: boolean[] = [];
      store.subscribe(() => {
        observed.push(store.hasPendingRunSettlementReconciliation());
      });
      const revBefore = store.getRevision();

      expect(store.syncFromStorage()).toBe(false);
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(observed).toEqual([false]);

      // Later Tab B writes richV2 (ash_salvage: 4, bestTide: 12) & writes recover ->
      // finalized Run 1 MUST NOT be retroactively recalculated!
      saveMetaSave(backing, richV2);
      blockWrites = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(store.getState().ash).toBe(200 + provisional.totalAshEarned);
      expect(store.getLastRunSettlement()!.totalAshEarned).toBe(provisional.totalAshEarned);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(true);
    }

    // Sub-case (pendingMutations.length === 0 && readError === null): external Tab fills
    // pendingFutureSlotMirror slot (both backup and primary) -> syncFromStorage() performs
    // 0 writes, resets lastSaveResult to { ok: true }, and transitions loadStatus
    // 'recovered_from_backup' -> 'ok' when primary is repaired.
    for (const slotMode of ['backup_missing', 'primary_corrupt_path_b'] as const) {
      const backing = createMemoryStorage(
        slotMode === 'backup_missing'
          ? { [META_SAVE_KEY]: v99Raw }
          : { [META_SAVE_KEY]: '{corrupt-primary', [META_SAVE_BACKUP_KEY]: v99Raw },
      );
      let blockFutureRead = slotMode === 'primary_corrupt_path_b';
      let blockWrites = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockFutureRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      if (slotMode === 'primary_corrupt_path_b') {
        expect(store.getLoadStatus()).toBe('recovered_from_backup');
        blockFutureRead = false;
        expect(store.syncFromStorage()).toBe(false);
        expect(store.getLoadStatus()).toBe('recovered_from_backup');
        expect(store.getLastSaveResult()).toMatchObject({
          ok: false,
          primarySaved: false,
          backupSaved: true,
        });
      } else {
        expect(store.getLoadStatus()).toBe('ok');
        expect(store.getLastSaveResult()).toMatchObject({
          ok: false,
          primarySaved: true,
          backupSaved: false,
        });
      }

      // External Tab repairs the missing/corrupt v99 slot verbatim while no pending mutations exist
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      blockWrites = false;
      writes = 0;

      const observed: Array<{ readonly ok: boolean; readonly loadStatus: MetaLoadStatus }> = [];
      store.subscribe(() => {
        observed.push({
          ok: store.getLastSaveResult().ok,
          loadStatus: store.getLoadStatus(),
        });
      });
      const revBefore = store.getRevision();

      expect(store.syncFromStorage()).toBe(false);
      expect(writes).toBe(0);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(store.getLoadStatus()).toBe('ok');
      if (slotMode === 'primary_corrupt_path_b') {
        expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      }
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(observed).toEqual([{ ok: true, loadStatus: 'ok' }]);
      expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
    }
  });

  it('(5b) Wave-7 R2 P2-2: concurrent Tab B v2/primary-only v2/v100 clears pendingFutureSlotMirror with 0 writes and clears stale quota error under primary-only v2', () => {
    const v99Raw = makeFutureRaw(99, 500, { futureRelics: ['sun-core'] });
    const v99OtherRaw = makeFutureRaw(99, 777, { futureRelics: ['moon-core'] });
    const v100Raw = makeFutureRaw(100, 900, { futureRelics: ['star-core'] });
    const richV2 = migrateAndSanitizeMetaSave({
      ash: 200,
      totalAshEarned: 200,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 4,
      },
      stats: {
        runsCompleted: 6,
        victories: 1,
        bestTide: 12,
        totalKills: 800,
      },
    });
    const richV2Raw = JSON.stringify(createMetaSaveEnvelope(richV2));
    const staleV2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 90, totalAshEarned: 90 })),
    );

    // Primary-only v2 (externalHealthy === false) & full v2 -> 0 writes, stale quota error cleared to { ok: true };
    // v100 / v99Other -> 0 writes, enters externalFutureVersion lock without overwriting disk.
    for (const slotMode of ['backup_missing', 'primary_corrupt_path_b'] as const) {
      // (i) Primary-only v2 (backup null or staleV2) & full v2
      for (const extMode of ['primary_only_null_bak', 'primary_only_stale_bak', 'full_v2'] as const) {
        const backing = createMemoryStorage(
          slotMode === 'backup_missing'
            ? { [META_SAVE_KEY]: v99Raw }
            : { [META_SAVE_KEY]: '{corrupt-primary', [META_SAVE_BACKUP_KEY]: v99Raw },
        );
        let blockFutureRead = slotMode === 'primary_corrupt_path_b';
        let blockWrites = true;
        let writes = 0;
        const storage: StorageLike = {
          getItem: (k) => {
            if (blockFutureRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
              throw new DOMException('Blocked future.bak', 'SecurityError');
            }
            return backing.getItem(k);
          },
          setItem: (k, v) => {
            if (blockWrites) {
              throw new DOMException('Quota exceeded', 'QuotaExceededError');
            }
            writes += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };

        const store = new MetaProgressionStore(storage);
        expect(store.getLastSaveResult().ok).toBe(false);
        if (slotMode === 'primary_corrupt_path_b') {
          blockFutureRead = false;
          expect(store.syncFromStorage()).toBe(false);
          expect(store.getLastSaveResult().ok).toBe(false);
        }

        if (extMode === 'primary_only_null_bak') {
          backing.setItem(META_SAVE_KEY, richV2Raw);
          backing.removeItem(META_SAVE_BACKUP_KEY);
        } else if (extMode === 'primary_only_stale_bak') {
          backing.setItem(META_SAVE_KEY, richV2Raw);
          backing.setItem(META_SAVE_BACKUP_KEY, staleV2Raw);
        } else {
          saveMetaSave(backing, richV2);
        }

        // Allow writes to verify store performs 0 writes (does NOT overwrite external .bak/primary!)
        blockWrites = false;
        writes = 0;
        const expectedBakAfter = backing.getItem(META_SAVE_BACKUP_KEY);
        expect(store.syncFromStorage()).toBe(true);
        expect(writes).toBe(0);
        expect(store.getLastSaveResult()).toEqual({ ok: true });
        expect(store.getLoadStatus()).toBe('ok');
        expect(store.hasExternalFutureVersionConflict()).toBe(false);
        expect(backing.getItem(META_SAVE_KEY)).toBe(richV2Raw);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(expectedBakAfter);
      }

      // (ii) External v100 / different v99 -> 0 writes, enters future_version_conflict lock
      for (const futureReplacement of [v100Raw, v99OtherRaw] as const) {
        const backing = createMemoryStorage(
          slotMode === 'backup_missing'
            ? { [META_SAVE_KEY]: v99Raw }
            : { [META_SAVE_KEY]: '{corrupt-primary', [META_SAVE_BACKUP_KEY]: v99Raw },
        );
        let blockFutureRead = slotMode === 'primary_corrupt_path_b';
        let blockWrites = true;
        let writes = 0;
        const storage: StorageLike = {
          getItem: (k) => {
            if (blockFutureRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
              throw new DOMException('Blocked future.bak', 'SecurityError');
            }
            return backing.getItem(k);
          },
          setItem: (k, v) => {
            if (blockWrites) {
              throw new DOMException('Quota exceeded', 'QuotaExceededError');
            }
            writes += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };

        const store = new MetaProgressionStore(storage);
        expect(store.getLastSaveResult().ok).toBe(false);
        if (slotMode === 'primary_corrupt_path_b') {
          blockFutureRead = false;
          expect(store.syncFromStorage()).toBe(false);
          expect(store.getLastSaveResult().ok).toBe(false);
        }

        backing.setItem(META_SAVE_KEY, futureReplacement);
        backing.setItem(META_SAVE_BACKUP_KEY, futureReplacement);
        blockWrites = false;
        writes = 0;

        expect(store.syncFromStorage()).toBe(false);
        expect(writes).toBe(0);
        expect(store.hasExternalFutureVersionConflict()).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(store.getLastSaveResult().error).toContain('future_version_conflict');
        expect(backing.getItem(META_SAVE_KEY)).toBe(futureReplacement);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(futureReplacement);
      }
    }
  });

  it('(6) Wave-7 R2 P1-2: boot v99 slot divergence / recovered_from_backup with future.bak SecurityError or primary QuotaExceededError heals verbatim without false { ok: true } or false future_version_conflict, and never overwrites higher v100 .bak', () => {
    const v99Raw = makeFutureRaw(99, 500, { futureRelics: ['sun-core'] });
    const v99OtherRaw = makeFutureRaw(99, 777, { futureRelics: ['moon-core'] });
    const v100Raw = makeFutureRaw(100, 900, { futureRelics: ['star-core'] });
    const v2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 180, totalAshEarned: 180 })),
    );

    // (a) Boot primary=v99, backup=null/v2 + future.bak SecurityError:
    //     (i) writable recovery auto-mirrors v99 verbatim to .bak (1 write, no v2 downgrade)
    //     (ii) quota-blocked recovery does NOT lie { ok: true }, heals once quota clears
    //     (iii) external Tab already mirrored .bak=v99 before recovery -> 0 writes, no false lock
    for (const initialBak of [null, v2Raw] as const) {
      for (const recoverMode of ['writable', 'backup_quota_blocked', 'external_already_healed'] as const) {
        const backing = createMemoryStorage({
          [META_SAVE_KEY]: v99Raw,
          ...(initialBak !== null ? { [META_SAVE_BACKUP_KEY]: initialBak } : {}),
        });
        let blockFuture = true;
        let blockBackupWrite = recoverMode === 'backup_quota_blocked';
        let writes = 0;
        const storage: StorageLike = {
          getItem: (k) => {
            if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
              throw new DOMException('Blocked future.bak', 'SecurityError');
            }
            return backing.getItem(k);
          },
          setItem: (k, v) => {
            if (blockBackupWrite && k === META_SAVE_BACKUP_KEY) {
              throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
            }
            writes += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };

        const store = new MetaProgressionStore(storage);
        expect(store.getLoadStatus()).toBe('ok');
        expect(store.getState().ash).toBe(500);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(writes).toBe(0);

        if (recoverMode === 'external_already_healed') {
          backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
        }

        blockFuture = false;
        writes = 0;
        const observed: boolean[] = [];
        store.subscribe(() => {
          observed.push(store.getLastSaveResult().ok);
        });
        const rev0 = store.getRevision();

        expect(store.syncFromStorage()).toBe(false);
        expect(store.hasExternalFutureVersionConflict()).toBe(false);

        if (recoverMode === 'writable') {
          expect(writes).toBe(1);
          expect(store.getLastSaveResult()).toEqual({
            ok: true,
            primarySaved: true,
            backupSaved: true,
          });
          expect(store.getRevision()).toBe(rev0 + 1);
          expect(observed).toEqual([true]);
          expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
          expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
          expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
        } else if (recoverMode === 'backup_quota_blocked') {
          expect(writes).toBe(0);
          expect(store.getLastSaveResult()).toMatchObject({
            ok: false,
            primarySaved: true,
            backupSaved: false,
          });
          expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
          expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(initialBak);

          // Steady-state blocked retry stays 0-parse, 0-bump, 0-notify
          const revBlocked = store.getRevision();
          const notifCountBlocked = observed.length;
          const parseSpy = vi.spyOn(JSON, 'parse');
          try {
            expect(store.syncFromStorage()).toBe(false);
            expect(parseSpy).not.toHaveBeenCalled();
            expect(store.getRevision()).toBe(revBlocked);
            expect(observed).toHaveLength(notifCountBlocked);
          } finally {
            parseSpy.mockRestore();
          }

          // Quota clears -> mirrors v99 verbatim to .bak
          blockBackupWrite = false;
          expect(store.syncFromStorage()).toBe(false);
          expect(writes).toBe(1);
          expect(store.getLastSaveResult()).toEqual({
            ok: true,
            primarySaved: true,
            backupSaved: true,
          });
          expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
          expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
        } else {
          expect(writes).toBe(0);
          expect(store.getLastSaveResult()).toEqual({ ok: true });
          expect(store.getRevision()).toBe(rev0 + 1);
          expect(observed).toEqual([true]);
          expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
          expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
          expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
        }
      }
    }

    // (b) Boot recovered_from_backup (primary="{corrupt" or null, backup=v99) + future.bak SecurityError:
    //     (i) writable recovery mirrors v99 verbatim to primary & transitions loadStatus -> 'ok' (NO v2 downgrade)
    //     (ii) primary quota-blocked recovery does NOT lie { ok: true }, keeps loadStatus='recovered_from_backup', heals once quota clears
    //     (iii) external Tab already repaired primary=v99 before recovery -> 0 writes, loadStatus='ok', no false lock
    for (const initialPrimary of ['{corrupt-primary', null] as const) {
      for (const recoverMode of ['writable', 'primary_quota_blocked', 'external_already_healed'] as const) {
        const backing = createMemoryStorage({
          ...(initialPrimary !== null ? { [META_SAVE_KEY]: initialPrimary } : {}),
          [META_SAVE_BACKUP_KEY]: v99Raw,
        });
        let blockFuture = true;
        let blockPrimaryWrite = recoverMode === 'primary_quota_blocked';
        let writes = 0;
        const storage: StorageLike = {
          getItem: (k) => {
            if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
              throw new DOMException('Blocked future.bak', 'SecurityError');
            }
            return backing.getItem(k);
          },
          setItem: (k, v) => {
            if (blockPrimaryWrite && k === META_SAVE_KEY) {
              throw new DOMException('Primary quota exceeded', 'QuotaExceededError');
            }
            writes += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };

        const store = new MetaProgressionStore(storage);
        expect(store.getLoadStatus()).toBe('recovered_from_backup');
        expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
        expect(store.getState().ash).toBe(500);
        expect(store.getLastSaveResult()).toMatchObject({
          ok: false,
          primarySaved: false,
          backupSaved: true,
        });
        expect(writes).toBe(0);

        if (recoverMode === 'external_already_healed') {
          backing.setItem(META_SAVE_KEY, v99Raw);
        }

        blockFuture = false;
        writes = 0;
        const observedStatuses: MetaLoadStatus[] = [];
        store.subscribe(() => {
          observedStatuses.push(store.getLoadStatus());
        });
        const rev0 = store.getRevision();

        expect(store.syncFromStorage()).toBe(false);
        expect(store.hasExternalFutureVersionConflict()).toBe(false);

        if (recoverMode === 'writable') {
          expect(writes).toBe(1);
          expect(store.getLoadStatus()).toBe('ok');
          expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
          expect(store.getLastSaveResult()).toEqual({
            ok: true,
            primarySaved: true,
            backupSaved: true,
          });
          expect(store.getRevision()).toBe(rev0 + 1);
          expect(observedStatuses).toEqual(['ok']);
          expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
          expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
          expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
        } else if (recoverMode === 'primary_quota_blocked') {
          expect(writes).toBe(0);
          expect(store.getLoadStatus()).toBe('recovered_from_backup');
          expect(store.getLastSaveResult()).toMatchObject({
            ok: false,
            primarySaved: false,
            backupSaved: true,
          });
          expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
          expect(backing.getItem(META_SAVE_KEY)).toBe(initialPrimary);

          // Steady-state blocked retry stays 0-parse, 0-bump, 0-notify
          const revBlocked = store.getRevision();
          const notifBlocked = observedStatuses.length;
          const parseSpy = vi.spyOn(JSON, 'parse');
          try {
            expect(store.syncFromStorage()).toBe(false);
            expect(parseSpy).not.toHaveBeenCalled();
            expect(store.getRevision()).toBe(revBlocked);
            expect(observedStatuses).toHaveLength(notifBlocked);
          } finally {
            parseSpy.mockRestore();
          }

          // Quota clears -> mirrors v99 verbatim to primary & transitions loadStatus -> 'ok'
          blockPrimaryWrite = false;
          expect(store.syncFromStorage()).toBe(false);
          expect(writes).toBe(1);
          expect(store.getLoadStatus()).toBe('ok');
          expect(store.getLastSaveResult()).toEqual({
            ok: true,
            primarySaved: true,
            backupSaved: true,
          });
          expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
          expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
          expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
        } else {
          expect(writes).toBe(0);
          expect(store.getLoadStatus()).toBe('ok');
          expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
          expect(store.getLastSaveResult()).toEqual({ ok: true });
          expect(store.getRevision()).toBe(rev0 + 1);
          expect(observedStatuses).toEqual(['ok']);
          expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
          expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
        }
      }
    }

    // (c) Path C Vector 2c contract: Boot recovered_from_backup (primary="{corrupt", backup=v99)
    //     with primary QuotaExceededError (readError === null) -> respects Vector 2c 0-write contract
    //     on syncFromStorage() (never downgrades .bak to v2, never lies { ok: true }, 0-parse/0-bump).
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt-primary',
        [META_SAVE_BACKUP_KEY]: v99Raw,
      });
      let blockPrimaryWrite = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          if (blockPrimaryWrite && k === META_SAVE_KEY) {
            throw new DOMException('Primary quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('recovered_from_backup');
      expect(store.getState().ash).toBe(500);
      expect(store.getLastSaveResult()).toMatchObject({
        ok: false,
        primarySaved: false,
        backupSaved: true,
      });

      const observed: boolean[] = [];
      store.subscribe(() => {
        observed.push(store.getLastSaveResult().ok);
      });
      const rev0 = store.getRevision();
      blockPrimaryWrite = false;
      writes = 0;
      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpy).not.toHaveBeenCalled();
      } finally {
        parseSpy.mockRestore();
      }
      expect(writes).toBe(0);
      expect(store.getLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastSaveResult()).toMatchObject({
        ok: false,
        primarySaved: false,
        backupSaved: true,
      });
      expect(store.getRevision()).toBe(rev0);
      expect(observed).toHaveLength(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
    }

    // (d) Negative guard: Boot primary=v99, backup=v100 (higher version) + future.bak SecurityError ->
    //     recovery MUST NEVER overwrite higher-version v100 .bak with v99!
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v99Raw,
        [META_SAVE_BACKUP_KEY]: v100Raw,
      });
      let blockFuture = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(500);
      expect(store.getLastSaveResult().ok).toBe(false);

      blockFuture = false;
      writes = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(writes).toBe(0);
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v100Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
    }

    // (e) Negative guard: Boot primary=v99, backup=null + future.bak SecurityError, then external Tab writes
    //     v99OtherRaw / v100Raw before recovery -> MUST lock future_version_conflict with 0 writes
    for (const replacement of [v99OtherRaw, v100Raw] as const) {
      const backing = createMemoryStorage({ [META_SAVE_KEY]: v99Raw });
      let blockFuture = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      backing.setItem(META_SAVE_KEY, replacement);
      backing.setItem(META_SAVE_BACKUP_KEY, replacement);
      blockFuture = false;
      writes = 0;

      expect(store.syncFromStorage()).toBe(false);
      expect(writes).toBe(0);
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');
    }
  });

  it('(7) Wave-7 R2 P2-3: non-canonical valid v2 primary under all-write QuotaExceededError keeps primarySaved: true without spurious revision bump and heals cleanly on recovery', () => {
    const v2Data = migrateAndSanitizeMetaSave({ ash: 180, totalAshEarned: 180 });
    const v2Envelope = createMetaSaveEnvelope(v2Data);
    const canonicalV2Raw = JSON.stringify(v2Envelope);
    const prettyV2Raw = JSON.stringify(v2Envelope, null, 2);
    expect(prettyV2Raw).not.toBe(canonicalV2Raw);
    const v99Raw = makeFutureRaw(99, 500, { futureRelics: ['sun-core'] });

    for (const initialBak of [null, v99Raw] as const) {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: prettyV2Raw,
        ...(initialBak !== null ? { [META_SAVE_BACKUP_KEY]: initialBak } : {}),
      });
      let blockAllWrites = true;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockAllWrites) {
            throw new DOMException('All writes quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(180);
      expect(store.getLastSaveResult()).toMatchObject({
        ok: false,
        primarySaved: true,
        backupSaved: false,
      });

      const observed: boolean[] = [];
      store.subscribe(() => {
        observed.push(store.getLastSaveResult().ok);
      });
      const rev0 = store.getRevision();

      // While all writes stay blocked: primarySaved MUST stay true (no true -> false flip, 0 bumps, 0 notifs)
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult()).toMatchObject({
        ok: false,
        primarySaved: true,
        backupSaved: false,
      });
      expect(store.getRevision()).toBe(rev0);
      expect(observed).toHaveLength(0);

      // Second blocked poll also stays 0-bump, 0-notify (and 0-parse when no future .bak needs scanning)
      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        if (initialBak === null) {
          expect(parseSpy).not.toHaveBeenCalled();
        }
        expect(store.getLastSaveResult().primarySaved).toBe(true);
        expect(store.getRevision()).toBe(rev0);
        expect(observed).toHaveLength(0);
      } finally {
        parseSpy.mockRestore();
      }

      // Quota clears -> heals primary & backup cleanly to canonical v2 (archiving v99 if present)
      blockAllWrites = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(store.getRevision()).toBe(rev0 + 1);
      expect(observed).toEqual([true]);
      expect(backing.getItem(META_SAVE_KEY)).toBe(canonicalV2Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(canonicalV2Raw);
      if (initialBak === v99Raw) {
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);
      }
    }

    // P1-1 negative regression: Tab A boots primary-only v2A under all-write QuotaExceededError
    // (primarySaved: true); Tab B writes divergent primary-only v2B OR unmigrated v1 (backup=null).
    // Under continued all-write QuotaExceededError, syncFromStorage() MUST flip primarySaved -> false
    // (never lie primarySaved: true when disk primary does not represent merged v2 state!), preserve
    // merged hull_reinforce: 2 / totalAshEarned: 180, and flush full merged v2 to primary & .bak once
    // quota recovers.
    const v2AData = migrateAndSanitizeMetaSave({
      ash: 180,
      totalAshEarned: 180,
      bonusLevels: {
        hull_reinforce: 2,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 0,
      },
    });
    const v2ARaw = JSON.stringify(createMetaSaveEnvelope(v2AData));
    const v2BData = migrateAndSanitizeMetaSave({
      ash: 120,
      totalAshEarned: 120,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 1,
        cooling_manifold: 0,
        ash_salvage: 0,
      },
    });
    const v2BRaw = JSON.stringify(createMetaSaveEnvelope(v2BData));
    const v1DivergentPayload = {
      ...v2BData,
      schemaVersion: 1,
    };
    const v1DivergentRaw = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(v1DivergentPayload),
      payload: v1DivergentPayload,
    });
    const v1SameDataPayload = {
      ...v2AData,
      schemaVersion: 1,
    };
    const v1SameDataRaw = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(v1SameDataPayload),
      payload: v1SameDataPayload,
    });

    for (const extCase of [
      {
        name: 'divergent_v2',
        extRaw: v2BRaw,
        expectSynced: true,
        expectedAsh: 120,
        expectedBarrel: 1,
      },
      {
        name: 'unmigrated_v1_divergent',
        extRaw: v1DivergentRaw,
        expectSynced: true,
        expectedAsh: 120,
        expectedBarrel: 1,
      },
      {
        name: 'unmigrated_v1_same_data',
        extRaw: v1SameDataRaw,
        expectSynced: false,
        expectedAsh: 180,
        expectedBarrel: 0,
      },
    ] as const) {
      const backing = createMemoryStorage({ [META_SAVE_KEY]: v2ARaw });
      let blockAllWrites = true;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockAllWrites) {
            throw new DOMException('All writes quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult()).toMatchObject({
        ok: false,
        primarySaved: true,
        backupSaved: false,
      });
      expect(store.getState().bonusLevels.hull_reinforce).toBe(2);
      expect(store.getState().totalAshEarned).toBe(180);

      // Tab B writes primary-only divergent v2 or unmigrated v1 (backup = null)
      backing.setItem(META_SAVE_KEY, extCase.extRaw);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      const revBefore = store.getRevision();
      expect(store.syncFromStorage()).toBe(extCase.expectSynced);
      expect(store.getLastSaveResult()).toMatchObject({
        ok: false,
        primarySaved: false,
        backupSaved: false,
      });
      expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(store.getState().ash).toBe(extCase.expectedAsh);
      expect(store.getState().totalAshEarned).toBe(180);
      expect(store.getState().bonusLevels.hull_reinforce).toBe(2);
      expect(store.getState().bonusLevels.barrel_calibration).toBe(extCase.expectedBarrel);

      // Quota recovers -> flushes full merged v2 to primary and .bak cleanly
      blockAllWrites = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      const expectedMergedCanonical = JSON.stringify(createMetaSaveEnvelope(store.getState()));
      expect(backing.getItem(META_SAVE_KEY)).toBe(expectedMergedCanonical);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(expectedMergedCanonical);
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
      expect(reloaded.data.ash).toBe(extCase.expectedAsh);
      expect(reloaded.data.totalAshEarned).toBe(180);
      expect(reloaded.data.bonusLevels.hull_reinforce).toBe(2);
      expect(reloaded.data.bonusLevels.barrel_calibration).toBe(extCase.expectedBarrel);
    }

    // Public saveMetaSaveWithRaw guard: skipPrimaryIfUnchanged: true WITHOUT
    // existingPrimaryMatchesData MUST return primarySaved: false when data differs
    // from oldVerifiedRaw and primary write fails, while still returning primarySaved: true
    // when encoded matches rawPrimary byte-for-byte.
    {
      const backing = createMemoryStorage();
      const seeded = saveMetaSaveWithRaw(backing, v2AData);
      expect(seeded.result.ok).toBe(true);
      const oldVerifiedRaw = seeded.encoded;
      backing.removeItem(META_SAVE_BACKUP_KEY);

      const quotaStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: () => {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const updatedData = migrateAndSanitizeMetaSave({
        ...v2AData,
        ash: 250,
        totalAshEarned: 250,
      });
      const failedUpdated = saveMetaSaveWithRaw(quotaStorage, updatedData, {
        knownCurrentRaw: oldVerifiedRaw,
        skipPrimaryIfUnchanged: true,
      });
      expect(failedUpdated.result).toMatchObject({
        ok: false,
        primarySaved: false,
        backupSaved: false,
      });
      expect(failedUpdated.result.error).toContain('QuotaExceededError');

      const byteExactSkip = saveMetaSaveWithRaw(quotaStorage, v2AData, {
        knownCurrentRaw: oldVerifiedRaw,
        skipPrimaryIfUnchanged: true,
      });
      expect(byteExactSkip.result).toMatchObject({
        ok: false,
        primarySaved: true,
        backupSaved: false,
      });
    }
  });
});

describe('Wave9-F2: MetaProgressionStore.getLastRecoveredLoadStatusSeq() monotonic recovery event counter', () => {
  it('starts at 0 on fresh/ok boot, 1 on boot recovery/migration/repair, ignores steady-state & isOwnStaleBackup, monotonically increments across repeat same-type and cross-type recoveries, and resets on resetForTesting()', () => {
    // 1. Fresh & ok boots start at seq 0; steady-state syncFromStorage() and healthy external writes never increment
    {
      const freshStore = new MetaProgressionStore(createMemoryStorage());
      expect(freshStore.getLoadStatus()).toBe('fresh');
      expect(freshStore.getLastRecoveredLoadStatus()).toBeNull();
      expect(freshStore.getLastRecoveredLoadStatusSeq()).toBe(0);
      expect(freshStore.syncFromStorage()).toBe(false);
      expect(freshStore.getLastRecoveredLoadStatusSeq()).toBe(0);

      const okStorage = createMemoryStorage();
      saveMetaSave(
        okStorage,
        migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50, selectedTurretId: 'ashrain' }),
      );
      const okStore = new MetaProgressionStore(okStorage);
      expect(okStore.getLoadStatus()).toBe('ok');
      expect(okStore.getLastRecoveredLoadStatus()).toBeNull();
      expect(okStore.getLastRecoveredLoadStatusSeq()).toBe(0);

      // Healthy external update does not bump recovery seq
      saveMetaSave(
        okStorage,
        migrateAndSanitizeMetaSave({ ash: 80, totalAshEarned: 80, selectedTurretId: 'ashrain' }),
      );
      expect(okStore.syncFromStorage()).toBe(true);
      expect(okStore.getLastRecoveredLoadStatus()).toBeNull();
      expect(okStore.getLastRecoveredLoadStatusSeq()).toBe(0);
    }

    // 2. Boot statuses: migrated & repaired_corrupt start at seq 1 and reset to 0 via resetForTesting()
    {
      const migratedStorage = createMemoryStorage();
      migratedStorage.setItem(
        META_SAVE_KEY,
        JSON.stringify({ ash: 30, totalAshEarned: 30, selectedTurretId: 'ashrain' }),
      );
      const migratedStore = new MetaProgressionStore(migratedStorage);
      expect(migratedStore.getLastRecoveredLoadStatus()).toBe('migrated');
      expect(migratedStore.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(migratedStore.syncFromStorage()).toBe(false);
      expect(migratedStore.getLastRecoveredLoadStatusSeq()).toBe(1);
      migratedStore.resetForTesting();
      expect(migratedStore.getLastRecoveredLoadStatus()).toBeNull();
      expect(migratedStore.getLastRecoveredLoadStatusSeq()).toBe(0);

      const corruptStorage = createMemoryStorage();
      corruptStorage.setItem(
        META_SAVE_KEY,
        JSON.stringify({ v: 2, checksum: 'bad', payload: { ash: 42, totalAshEarned: 42 } }),
      );
      corruptStorage.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
      const corruptStore = new MetaProgressionStore(corruptStorage);
      expect(corruptStore.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      expect(corruptStore.getLastRecoveredLoadStatusSeq()).toBe(1);
      corruptStore.resetForTesting();
      expect(corruptStore.getLastRecoveredLoadStatus()).toBeNull();
      expect(corruptStore.getLastRecoveredLoadStatusSeq()).toBe(0);
    }

    // 3. Boot recovered_from_backup (seq 1) -> steady-state sync stays 1 -> same-type repeat recovered_from_backup
    //    with identical backup data bumps seq to 2 & notifies subscribers -> cross-type migrated bumps seq to 3 -> resetForTesting() resets to 0
    {
      const storage = createMemoryStorage();
      const baseData = migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        selectedTurretId: 'ashrain',
      });
      storage.setItem(META_SAVE_KEY, '{corrupt-primary-boot');
      storage.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(baseData)));

      const store = new MetaProgressionStore(storage);
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);

      const observedEvents: Array<{
        revision: number;
        status: string | null;
        seq: number;
        ash: number;
      }> = [];
      store.subscribe((state) => {
        observedEvents.push({
          revision: store.getRevision(),
          status: store.getLastRecoveredLoadStatus(),
          seq: store.getLastRecoveredLoadStatusSeq(),
          ash: state.ash,
        });
      });

      // Steady-state sync: no change, no bump, no notify
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(observedEvents).toHaveLength(0);

      // Same-type second recovery ('recovered_from_backup' -> 'recovered_from_backup') with identical backup data
      storage.setItem(META_SAVE_KEY, '{corrupt-primary-second');
      const revBeforeSecond = store.getRevision();
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(2);
      expect(store.getRevision()).toBe(revBeforeSecond + 1);
      expect(observedEvents).toEqual([
        {
          revision: revBeforeSecond + 1,
          status: 'recovered_from_backup',
          seq: 2,
          ash: 100,
        },
      ]);

      // Repeating syncFromStorage() while storage is unchanged MUST NOT re-increment
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(2);
      expect(observedEvents).toHaveLength(1);

      // Cross-type third recovery ('migrated') -> seq 3
      storage.setItem(
        META_SAVE_KEY,
        JSON.stringify({ ash: 120, totalAshEarned: 120, selectedTurretId: 'ashrain' }),
      );
      storage.removeItem(META_SAVE_BACKUP_KEY);
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastRecoveredLoadStatus()).toBe('migrated');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(3);
      expect(observedEvents).toHaveLength(2);
      expect(observedEvents[1]).toMatchObject({
        status: 'migrated',
        seq: 3,
        ash: 120,
      });

      // resetForTesting() zeroes seq
      store.resetForTesting();
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(0);
    }

    // 4. isOwnStaleBackup MUST NOT increment seq (from 0 or after a real recovery seq 1)
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 60,
          totalAshEarned: 60,
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
      );
      backing.setItem(META_SAVE_KEY, '{corrupt-boot');

      let failBackupWrite = false;
      const storage: StorageLike = {
        getItem: (key) => backing.getItem(key),
        setItem: (key, value) => {
          if (failBackupWrite && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded on backup', 'QuotaExceededError');
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);

      // Primary writes succeed (ash 60 -> 45), .bak write fails -> staleBackupRaw tracks old .bak (ash 60)
      failBackupWrite = true;
      expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(store.getState().ash).toBe(45);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      // Primary corrupted while old .bak remains (isOwnStaleBackup === true) -> seq MUST stay 1!
      failBackupWrite = false;
      backing.setItem(META_SAVE_KEY, '{corrupt-own-stale');
      store.syncFromStorage();
      expect(store.getState().ash).toBe(45);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
    }

    // 5. recoverFromReadError() increments seq on recovered_from_backup and repaired_corrupt (including repeat)
    {
      const backing = createMemoryStorage();
      const baseData = migrateAndSanitizeMetaSave({ ash: 75, totalAshEarned: 75 });
      saveMetaSave(backing, baseData);
      backing.setItem(META_SAVE_KEY, '{corrupt-primary-boot-err');

      let blockRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockRead) {
            throw new DOMException('Blocked storage read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(0);

      blockRead = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);

      // Re-corrupt both primary and backup under transient future.bak SecurityError on a fresh store
      const backing2 = createMemoryStorage();
      saveMetaSave(backing2, baseData);
      let blockFutureRead = true;
      const storage2: StorageLike = {
        getItem: (key) => {
          if (blockFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak read', 'SecurityError');
          }
          return backing2.getItem(key);
        },
        setItem: (key, value) => backing2.setItem(key, value),
        removeItem: (key) => backing2.removeItem(key),
      };
      const store2 = new MetaProgressionStore(storage2);
      expect(store2.getLastRecoveredLoadStatusSeq()).toBe(0);
      backing2.setItem(META_SAVE_KEY, '{corrupt-primary');
      backing2.setItem(META_SAVE_BACKUP_KEY, '{corrupt-backup');
      blockFutureRead = false;
      store2.syncFromStorage();
      expect(store2.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      expect(store2.getLastRecoveredLoadStatusSeq()).toBe(1);
    }
  });

  it('avoids double-incrementing seq when recoverFromReadError() clears a boot future.bak SecurityError on unchanged recovered_from_backup / migrated / repaired_corrupt disk pairs, and increments to 2 on subsequent corruption', () => {
    const validV2Raw = JSON.stringify(
      createMetaSaveEnvelope(
        migrateAndSanitizeMetaSave({
          ash: 110,
          totalAshEarned: 110,
          selectedTurretId: 'ashrain',
        }),
      ),
    );
    const legacyV1Payload = {
      schemaVersion: 1,
      ash: 95,
      totalAshEarned: 95,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 1, victories: 0, bestTide: 4, totalKills: 40 },
    };
    const legacyV1Raw = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(legacyV1Payload),
      payload: legacyV1Payload,
    });
    const corruptPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad-checksum',
      payload: { ash: 65, totalAshEarned: 65 },
    });

    const cases: ReadonlyArray<{
      readonly expectedStatus: 'recovered_from_backup' | 'migrated' | 'repaired_corrupt';
      readonly primary: string;
      readonly backup: string | null;
    }> = [
      {
        expectedStatus: 'recovered_from_backup',
        primary: '{corrupt-primary-boot-future-err',
        backup: validV2Raw,
      },
      {
        expectedStatus: 'migrated',
        primary: legacyV1Raw,
        backup: null,
      },
      {
        expectedStatus: 'repaired_corrupt',
        primary: corruptPrimaryRaw,
        backup: '{corrupt-backup-boot-future-err',
      },
    ];

    for (const c of cases) {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: c.primary,
        ...(c.backup !== null ? { [META_SAVE_BACKUP_KEY]: c.backup } : {}),
      });
      let blockFutureRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastRecoveredLoadStatus()).toBe(c.expectedStatus);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(store.getLastSaveResult().ok).toBe(false);

      // Clear future.bak SecurityError without changing primary/backup on disk -> seq MUST stay 1
      blockFutureRead = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastRecoveredLoadStatus()).toBe(c.expectedStatus);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getLoadStatus()).toBe('ok');

      // Subsequent genuine external corruption on primary MUST increment seq 1 -> 2
      backing.setItem(META_SAVE_KEY, `{corrupt-post-heal-${c.expectedStatus}`);
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(2);

      // Steady-state sync after heal MUST stay 2
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(2);
    }
  });

  it('increments seq 0 -> 1 -> 2 on the same store instance across recoverFromReadError() followed by a runtime recovery', () => {
    // A. recovered_from_backup via recoverFromReadError() (0 -> 1), then runtime corruption (1 -> 2)
    {
      const backing = createMemoryStorage();
      const baseData = migrateAndSanitizeMetaSave({
        ash: 85,
        totalAshEarned: 85,
        selectedTurretId: 'ashrain',
      });
      saveMetaSave(backing, baseData);
      backing.setItem(META_SAVE_KEY, '{corrupt-primary-during-boot-block');

      let blockAllReads = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockAllReads) {
            throw new DOMException('Blocked storage read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(0);

      const observedSeqs: number[] = [];
      store.subscribe(() => {
        observedSeqs.push(store.getLastRecoveredLoadStatusSeq());
      });

      blockAllReads = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(store.getLastSaveResult().ok).toBe(true);

      // Trigger second recovery on the SAME store instance
      backing.setItem(META_SAVE_KEY, '{corrupt-primary-runtime-second');
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(2);
      expect(observedSeqs).toEqual([1, 2]);

      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(2);
    }

    // B. repaired_corrupt via recoverFromReadError() (0 -> 1), then runtime recovery (1 -> 2)
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({ ash: 70, totalAshEarned: 70, selectedTurretId: 'ashrain' }),
      );
      let blockFutureRead = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(0);

      backing.setItem(META_SAVE_KEY, '{corrupt-primary-1');
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-backup-1');
      blockFutureRead = false;
      store.syncFromStorage();
      expect(store.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(store.getLastSaveResult().ok).toBe(true);

      backing.setItem(META_SAVE_KEY, '{corrupt-primary-2');
      store.syncFromStorage();
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(2);
    }
  });

  it('preserves steady-state seq without spurious increments or notifications in { readOnly: true } across sync, in-memory mutations, resetForTesting(), and unchanged-disk partial boot readError recovery', () => {
    const validV2Raw = JSON.stringify(
      createMetaSaveEnvelope(
        migrateAndSanitizeMetaSave({
          ash: 120,
          totalAshEarned: 120,
          selectedTurretId: 'ashrain',
        }),
      ),
    );
    const legacyV1Raw = JSON.stringify({
      ash: 90,
      totalAshEarned: 90,
      selectedTurretId: 'ashrain',
    });
    const corruptRaw = JSON.stringify({
      v: 2,
      checksum: 'bad-checksum',
      payload: { ash: 55, totalAshEarned: 55 },
    });

    // 1. Steady-state sync, in-memory mutations, and post-resetForTesting() sync in readOnly mode
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt-primary-readonly',
        [META_SAVE_BACKUP_KEY]: validV2Raw,
      });
      const roStore = new MetaProgressionStore(backing, { readOnly: true });
      expect(roStore.isReadOnly()).toBe(true);
      expect(roStore.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);

      let notifyCount = 0;
      roStore.subscribe(() => {
        notifyCount += 1;
      });
      const rev0 = roStore.getRevision();

      // Steady-state sync: zero bump, zero notify
      expect(roStore.syncFromStorage()).toBe(false);
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(roStore.getRevision()).toBe(rev0);
      expect(notifyCount).toBe(0);

      // In-memory mutations in readOnly mode MUST NOT increment recovery seq
      roStore.settleRun({ outcome: 'defeat', finalTide: 3, kills: 25 });
      expect(roStore.purchaseBonus('hull_reinforce').ok).toBe(true);
      roStore.markOnboardingProgress({ aimed: true });
      expect(roStore.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);

      const notifyAfterMutations = notifyCount;
      const revAfterMutations = roStore.getRevision();
      expect(roStore.syncFromStorage()).toBe(false);
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(roStore.getRevision()).toBe(revAfterMutations);
      expect(notifyCount).toBe(notifyAfterMutations);

      // resetForTesting() zeroes seq; subsequent syncFromStorage() on unchanged disk stays 0 with zero extra notify
      roStore.resetForTesting();
      expect(roStore.getLastRecoveredLoadStatus()).toBeNull();
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(0);

      const notifyAfterReset = notifyCount;
      const revAfterReset = roStore.getRevision();
      expect(roStore.syncFromStorage()).toBe(false);
      expect(roStore.getLastRecoveredLoadStatus()).toBeNull();
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(0);
      expect(roStore.getRevision()).toBe(revAfterReset);
      expect(notifyCount).toBe(notifyAfterReset);
    }

    // 2. Partial boot readError recovery in readOnly mode on unchanged raw pair -> zero seq bump & zero notify
    const partialBootCases: ReadonlyArray<{
      readonly expectedStatus: 'recovered_from_backup' | 'migrated' | 'repaired_corrupt';
      readonly blockedKey: string;
      readonly initialEntries: Record<string, string>;
    }> = [
      {
        expectedStatus: 'recovered_from_backup',
        blockedKey: META_SAVE_KEY,
        initialEntries: { [META_SAVE_BACKUP_KEY]: validV2Raw },
      },
      {
        expectedStatus: 'migrated',
        blockedKey: META_SAVE_BACKUP_KEY,
        initialEntries: { [META_SAVE_KEY]: legacyV1Raw },
      },
      {
        expectedStatus: 'repaired_corrupt',
        blockedKey: META_SAVE_BACKUP_KEY,
        initialEntries: { [META_SAVE_KEY]: corruptRaw },
      },
    ];

    for (const c of partialBootCases) {
      const backing = createMemoryStorage(c.initialEntries);
      let blockSlot = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockSlot && key === c.blockedKey) {
            throw new DOMException('Blocked slot read', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const roStore = new MetaProgressionStore(storage, { readOnly: true });
      expect(roStore.getLastRecoveredLoadStatus()).toBe(c.expectedStatus);
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);

      let notifyCount = 0;
      roStore.subscribe(() => {
        notifyCount += 1;
      });
      const revBefore = roStore.getRevision();

      blockSlot = false;
      expect(roStore.syncFromStorage()).toBe(false);
      expect(roStore.getLastRecoveredLoadStatus()).toBe(c.expectedStatus);
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(roStore.getRevision()).toBe(revBefore);
      expect(notifyCount).toBe(0);
    }
  });
});

describe('Wave-15 P1-1 & Wave-12 P1-1/P1-2/P1-3: store readError recovery dedup, verified-primary backup isolation, corrupted future-mirror clear & backup-only heal', () => {
  const makeFutureRaw = (
    version: number,
    ash: number,
    extras?: Record<string, unknown>,
  ): string => {
    const payload = {
      ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: Math.max(ash, 500) }),
      schemaVersion: version,
      ...(extras ?? {}),
    };
    return JSON.stringify({
      v: version,
      checksum: computeMetaChecksum(payload),
      payload,
    });
  };

  it('Wave-15 P1-1: partial boot readError on non-empty blocked slot keeps lastRecoveredLoadStatusSeq at 1 when disk is unchanged (readOnly & writable) while still incrementing on genuinely new recovery', () => {
    const validV2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 })),
    );
    const otherValidV2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 260, totalAshEarned: 260 })),
    );
    const legacyV1Raw = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum({ schemaVersion: 1, ash: 95, totalAshEarned: 95 }),
      payload: { schemaVersion: 1, ash: 95, totalAshEarned: 95 },
    });
    const rawV0NoEnv = JSON.stringify({ ash: 65, totalAshEarned: 65 });
    const corruptPrimary = '{corrupt-primary-non-empty';
    const corruptBackup = '{corrupt-backup-non-empty';
    const corruptSalvageable100 = JSON.stringify({
      v: 2,
      checksum: 'deadbeef',
      payload: { schemaVersion: 2, ash: 100, totalAshEarned: 100 },
    });
    const corruptSalvageable250 = JSON.stringify({
      v: 2,
      checksum: 'deadbeef',
      payload: { schemaVersion: 2, ash: 250, totalAshEarned: 250 },
    });

    const unchangedNonEmptyCases: ReadonlyArray<{
      readonly name: string;
      readonly expectedStatus: 'recovered_from_backup' | 'migrated' | 'repaired_corrupt';
      readonly blockedKey: string;
      readonly initialEntries: Record<string, string>;
    }> = [
      {
        name: 'recovered_from_backup_blocked_non_empty_corrupt_primary',
        expectedStatus: 'recovered_from_backup',
        blockedKey: META_SAVE_KEY,
        initialEntries: {
          [META_SAVE_KEY]: corruptPrimary,
          [META_SAVE_BACKUP_KEY]: validV2Raw,
        },
      },
      {
        name: 'migrated_blocked_non_empty_corrupt_backup',
        expectedStatus: 'migrated',
        blockedKey: META_SAVE_BACKUP_KEY,
        initialEntries: {
          [META_SAVE_KEY]: legacyV1Raw,
          [META_SAVE_BACKUP_KEY]: corruptBackup,
        },
      },
      {
        name: 'repaired_corrupt_blocked_non_empty_corrupt_backup',
        expectedStatus: 'repaired_corrupt',
        blockedKey: META_SAVE_BACKUP_KEY,
        initialEntries: {
          [META_SAVE_KEY]: corruptPrimary,
          [META_SAVE_BACKUP_KEY]: corruptBackup,
        },
      },
      {
        name: 'repaired_corrupt_blocked_non_empty_corrupt_primary',
        expectedStatus: 'repaired_corrupt',
        blockedKey: META_SAVE_KEY,
        initialEntries: {
          [META_SAVE_KEY]: corruptPrimary,
          [META_SAVE_BACKUP_KEY]: corruptBackup,
        },
      },
      {
        name: 'repaired_corrupt_salvaged_primary_blocked_unsalvageable_backup',
        expectedStatus: 'repaired_corrupt',
        blockedKey: META_SAVE_BACKUP_KEY,
        initialEntries: {
          [META_SAVE_KEY]: corruptSalvageable100,
          [META_SAVE_BACKUP_KEY]: corruptBackup,
        },
      },
    ];

    // 1. readOnly mode: lifting readError with unchanged non-empty disk -> seq stays 1, 0 rev bump, 0 notify
    for (const c of unchangedNonEmptyCases) {
      const backing = createMemoryStorage(c.initialEntries);
      let blockSlot = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockSlot && key === c.blockedKey) {
            throw new DOMException(`Blocked ${c.name}`, 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const roStore = new MetaProgressionStore(storage, { readOnly: true });
      expect(roStore.getLastRecoveredLoadStatus()).toBe(c.expectedStatus);
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);

      let notifyCount = 0;
      roStore.subscribe(() => {
        notifyCount += 1;
      });
      const revBefore = roStore.getRevision();

      blockSlot = false;
      expect(roStore.syncFromStorage()).toBe(false);
      expect(roStore.getLastRecoveredLoadStatus()).toBe(c.expectedStatus);
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(roStore.getRevision()).toBe(revBefore);
      expect(notifyCount).toBe(0);
    }

    // 2. Normal writable mode: lifting readError with unchanged non-empty disk -> seq stays 1 while storage heals cleanly
    for (const c of unchangedNonEmptyCases) {
      const backing = createMemoryStorage(c.initialEntries);
      let blockSlot = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockSlot && key === c.blockedKey) {
            throw new DOMException(`Blocked ${c.name}`, 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastRecoveredLoadStatus()).toBe(c.expectedStatus);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(store.getLastSaveResult().ok).toBe(false);

      blockSlot = false;
      store.syncFromStorage();
      expect(store.getLastRecoveredLoadStatus()).toBe(c.expectedStatus);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(backing.getItem(META_SAVE_KEY)).toBe(backing.getItem(META_SAVE_BACKUP_KEY));
    }

    // 3. Positive guards: genuinely new recovery MUST still bump seq from 1 -> 2
    // (3a) Blocked corrupt .bak actually holds salvageable progress that updates baseline
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: corruptPrimary,
        [META_SAVE_BACKUP_KEY]: corruptSalvageable250,
      });
      let blockBackup = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockBackup && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked backup', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };
      const roStore = new MetaProgressionStore(storage, { readOnly: true });
      expect(roStore.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(roStore.getState().ash).toBe(0);

      blockBackup = false;
      expect(roStore.syncFromStorage()).toBe(true);
      expect(roStore.getState().ash).toBe(250);
      expect(roStore.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(2);
    }

    // (3b) Readable .bak changes before readError lifts -> seq increments 1 -> 2
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: corruptPrimary,
        [META_SAVE_BACKUP_KEY]: validV2Raw,
      });
      let blockPrimary = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockPrimary && key === META_SAVE_KEY) {
            throw new DOMException('Blocked primary', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };
      const roStore = new MetaProgressionStore(storage, { readOnly: true });
      expect(roStore.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);

      backing.setItem(META_SAVE_BACKUP_KEY, otherValidV2Raw);
      blockPrimary = false;
      expect(roStore.syncFromStorage()).toBe(true);
      expect(roStore.getState().ash).toBe(260);
      expect(roStore.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(2);
    }

    // (3c) Recovery type changes (boot migrated raw v0 -> unblocked valid v2 .bak triggers recovered_from_backup) -> seq 1 -> 2
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: rawV0NoEnv,
        [META_SAVE_BACKUP_KEY]: validV2Raw,
      });
      let blockBackup = true;
      const storage: StorageLike = {
        getItem: (key) => {
          if (blockBackup && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked backup', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };
      const roStore = new MetaProgressionStore(storage, { readOnly: true });
      expect(roStore.getLastRecoveredLoadStatus()).toBe('migrated');
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(1);

      blockBackup = false;
      expect(roStore.syncFromStorage()).toBe(true);
      expect(roStore.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(roStore.getLastRecoveredLoadStatusSeq()).toBe(2);
    }
  });

  it('Wave-12 P1-1: verified primary at boot unchanged during settleRun ignores .bak read errors or mutations and never retroactively inflates Ash', () => {
    const summary1 = { outcome: 'defeat' as const, finalTide: 4, kills: 100 };
    const baseV2 = migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 });
    const staleV2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 25, totalAshEarned: 25 })),
    );
    const richV2 = migrateAndSanitizeMetaSave({
      ash: 200,
      totalAshEarned: 200,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 4,
      },
      stats: {
        runsCompleted: 6,
        victories: 1,
        bestTide: 12,
        totalKills: 800,
      },
    });

    for (const mode of ['runtime_backup_throws', 'runtime_backup_mutated'] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(backing, baseV2);
      const primaryAtBoot = backing.getItem(META_SAVE_KEY);
      let blockBackup = false;
      let blockFuture = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockBackup && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Blocked runtime backup', 'SecurityError');
          }
          if (blockFuture && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };

      // Boot with verified primary + readable backup + future.bak SecurityError
      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(false);

      // Primary stays completely unchanged; only .bak throws or changes
      if (mode === 'runtime_backup_throws') {
        blockBackup = true;
      } else {
        backing.setItem(META_SAVE_BACKUP_KEY, staleV2Raw);
      }
      expect(backing.getItem(META_SAVE_KEY)).toBe(primaryAtBoot);

      const settled = store.settleRun(summary1);
      expect(settled.totalAshEarned).toBe(20);
      expect(settled.isNewBestTide).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);

      // Later Tab B writes richV2 (ash_salvage: 4, bestTide: 12) and read errors clear
      saveMetaSave(backing, richV2);
      blockBackup = false;
      blockFuture = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      // Must add original 20 Ash (220 total), NOT retroactively recalculate to 28 Ash (228 total)
      expect(store.getState().ash).toBe(200 + 20);
      expect(store.getLastRunSettlement()!.totalAshEarned).toBe(20);
      expect(store.getLastRunSettlement()!.isNewBestTide).toBe(true);
    }
  });

  it('Wave-12 P1-2: syncExternalStorage case corrupted clears stale QuotaExceededError when dropping pendingFutureSlotMirror and notifies subscribers with 0 writes', () => {
    const v99Raw = makeFutureRaw(99, 500, { futureRelics: ['sun-core'] });

    for (const slotMode of ['backup_missing', 'primary_corrupt_path_b'] as const) {
      const backing = createMemoryStorage(
        slotMode === 'backup_missing'
          ? { [META_SAVE_KEY]: v99Raw }
          : { [META_SAVE_KEY]: '{corrupt-primary', [META_SAVE_BACKUP_KEY]: v99Raw },
      );
      let blockFutureRead = slotMode === 'primary_corrupt_path_b';
      let blockWrites = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockFutureRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Blocked future.bak', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastSaveResult().ok).toBe(false);
      if (slotMode === 'primary_corrupt_path_b') {
        blockFutureRead = false;
        expect(store.syncFromStorage()).toBe(false);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
      } else {
        expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
      }

      // External disk becomes corrupted while writes are now permitted
      backing.setItem(META_SAVE_KEY, '{corrupt-ext-primary');
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-ext-backup');
      blockWrites = false;
      writes = 0;

      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBefore = store.getRevision();

      expect(store.syncFromStorage()).toBe(false);
      expect(writes).toBe(0);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);
      expect(backing.getItem(META_SAVE_KEY)).toBe('{corrupt-ext-primary');
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe('{corrupt-ext-backup');

      // Subsequent sync on unchanged corrupted disk is an idempotent no-op
      expect(store.syncFromStorage()).toBe(false);
      expect(writes).toBe(0);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);
    }
  });

  it('Wave-12 P1-3: persistAndNotify() and resetForTesting(overrides) latch pendingStorageHeal on .bak-only QuotaExceededError so syncFromStorage() heals .bak once quota recovers', () => {
    // 1. persistAndNotify() path
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 }));
      let blockBackupWrite = false;
      let primaryWrites = 0;
      let backupWrites = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackupWrite && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          if (k === META_SAVE_KEY) {
            primaryWrites += 1;
          } else if (k === META_SAVE_BACKUP_KEY) {
            backupWrites += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastSaveResult().ok).toBe(true);

      blockBackupWrite = true;
      store.settleRun({ outcome: 'defeat', finalTide: 11, kills: 150 }); // +50 -> 100 Ash
      expect(store.getState().ash).toBe(100);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_SAVE_KEY)).not.toBe(backing.getItem(META_SAVE_BACKUP_KEY));

      // P2-2: While quota STILL blocks .bak, syncFromStorage() must remain O(1), 0 JSON.parse,
      // 0 primary writes, 0 revision bump, 0 subscriber notifications, and preserve primarySaved:true
      let steadyReads = 0;
      const origGetItem = storage.getItem;
      storage.getItem = (k: string): string | null => {
        steadyReads += 1;
        return origGetItem(k);
      };
      primaryWrites = 0;
      backupWrites = 0;
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBeforeSteady = store.getRevision();
      const steadyParseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(steadyParseSpy).not.toHaveBeenCalled();
        expect(steadyReads).toBe(2);
        expect(primaryWrites).toBe(0);
        expect(backupWrites).toBe(0);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(store.getLastSaveResult().primarySaved).toBe(true);
        expect(store.getLastSaveResult().backupSaved).toBe(false);
        expect(store.getRevision()).toBe(revBeforeSteady);
        expect(notifs).toBe(0);
      } finally {
        steadyParseSpy.mockRestore();
        storage.getItem = origGetItem;
      }

      blockBackupWrite = false;
      primaryWrites = 0;
      backupWrites = 0;
      const revBefore = store.getRevision();

      const healParseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(healParseSpy).not.toHaveBeenCalled();
      } finally {
        healParseSpy.mockRestore();
      }
      expect(primaryWrites).toBe(0);
      expect(backupWrites).toBe(1);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);

      // Idempotent steady state after heal
      expect(store.syncFromStorage()).toBe(false);
      expect(primaryWrites).toBe(0);
      expect(backupWrites).toBe(1);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);
    }

    // 2. resetForTesting(overrides) path + plain resetForTesting() clears pendingStorageHeal
    {
      const backing = createMemoryStorage();
      let blockBackupWrite = true;
      let primaryWrites = 0;
      let backupWrites = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackupWrite && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          if (k === META_SAVE_KEY) {
            primaryWrites += 1;
          } else if (k === META_SAVE_BACKUP_KEY) {
            backupWrites += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      store.resetForTesting({ ash: 300, totalAshEarned: 300 });
      expect(store.getState().ash).toBe(300);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_SAVE_KEY)).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

      // P2-2: Steady-state while quota still blocks .bak -> 0 JSON.parse, O(1) reads, 0 rev/notify
      let steadyReads = 0;
      const origGetItem = storage.getItem;
      storage.getItem = (k: string): string | null => {
        steadyReads += 1;
        return origGetItem(k);
      };
      primaryWrites = 0;
      backupWrites = 0;
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBeforeSteady = store.getRevision();
      const steadyParseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(steadyParseSpy).not.toHaveBeenCalled();
        expect(steadyReads).toBe(2);
        expect(primaryWrites).toBe(0);
        expect(backupWrites).toBe(0);
        expect(store.getRevision()).toBe(revBeforeSteady);
        expect(notifs).toBe(0);
      } finally {
        steadyParseSpy.mockRestore();
        storage.getItem = origGetItem;
      }

      blockBackupWrite = false;
      primaryWrites = 0;
      backupWrites = 0;
      const revBefore = store.getRevision();

      const healParseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(healParseSpy).not.toHaveBeenCalled();
      } finally {
        healParseSpy.mockRestore();
      }
      expect(primaryWrites).toBe(0);
      expect(backupWrites).toBe(1);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);

      // Re-arm via resetForTesting(overrides) under quota, then plain resetForTesting() must clear heal flag
      blockBackupWrite = true;
      store.resetForTesting({ ash: 120, totalAshEarned: 120 });
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      store.resetForTesting();
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      blockBackupWrite = false;
      primaryWrites = 0;
      backupWrites = 0;
      const revAfterPlainReset = store.getRevision();
      const notifsAfterPlainReset = notifs;
      expect(store.syncFromStorage()).toBe(false);
      expect(primaryWrites).toBe(0);
      expect(backupWrites).toBe(0);
      expect(store.getRevision()).toBe(revAfterPlainReset);
      expect(notifs).toBe(notifsAfterPlainReset);
    }

    // 3. Wave-15 R1 P1: external disk corruption after .bak-only / boot-v2-missing-.bak QuotaExceededError
    //    must clear stale QuotaExceededError & stale primarySaved:true with 0 writes, 1 rev bump & 1 notify
    for (const mode of ['persistAndNotify', 'resetForTesting', 'bootV2MissingBak'] as const) {
      const backing = createMemoryStorage();
      let blockBackupWrite = false;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackupWrite && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      let store: MetaProgressionStore;
      if (mode === 'bootV2MissingBak') {
        const seedBacking = createMemoryStorage();
        saveMetaSave(seedBacking, migrateAndSanitizeMetaSave({ ash: 220, totalAshEarned: 220 }));
        backing.setItem(META_SAVE_KEY, seedBacking.getItem(META_SAVE_KEY)!);
        blockBackupWrite = true;
        store = new MetaProgressionStore(storage);
      } else {
        store = new MetaProgressionStore(storage);
        blockBackupWrite = true;
        if (mode === 'persistAndNotify') {
          store.settleRun({ outcome: 'defeat', finalTide: 11, kills: 150 });
        } else {
          store.resetForTesting({ ash: 300, totalAshEarned: 300 });
        }
      }
      expect(store.getLastSaveResult().ok, `${mode} armed ok:false`).toBe(false);
      expect(store.getLastSaveResult().primarySaved, `${mode} armed primarySaved:true`).toBe(true);
      expect(store.getLastSaveResult().backupSaved, `${mode} armed backupSaved:false`).toBe(false);

      // External tab corrupts primary (and leaves backup null/corrupt) while quota recovers
      blockBackupWrite = false;
      backing.setItem(META_SAVE_KEY, '{corrupt-ext-primary');
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-ext-backup');
      writes = 0;
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBefore = store.getRevision();

      expect(store.syncFromStorage(), `${mode} corrupted sync returns false`).toBe(false);
      expect(writes, `${mode} corrupted sync performs 0 writes`).toBe(0);
      expect(store.getLastSaveResult(), `${mode} clears stale QuotaExceededError`).toEqual({
        ok: true,
      });
      expect(store.getRevision(), `${mode} bumps revision once`).toBe(revBefore + 1);
      expect(notifs, `${mode} notifies once`).toBe(1);

      // Repeated sync on unchanged corrupted disk is idempotent with 0 writes and 0 extra notifications
      expect(store.syncFromStorage()).toBe(false);
      expect(writes).toBe(0);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);
    }
  });
});

describe('Wave-18 P1-2 & future-archive guard: corrupted unpersisted boot heal preservation & future v3 .bak archive safety', () => {
  const makeFutureRaw = (
    version: number,
    ash: number,
    extras?: Record<string, unknown>,
  ): string => {
    const payload = {
      ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: Math.max(ash, 500) }),
      schemaVersion: version,
      ...(extras ?? {}),
    };
    return JSON.stringify({
      v: version,
      checksum: computeMetaChecksum(payload),
      payload,
    });
  };

  it('Wave-18 P1-1 [safety negative]: boot v2 primary + future v3 .bak under future.bak QuotaExceededError (canReusePrimary === true) NEVER enables backupMirrorHealOnly to clobber unarchived v3 .bak, and archives v3 before mirroring v2 once quota recovers', () => {
    const v2PrimaryRaw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 150, totalAshEarned: 200 })),
    );
    const v3StandardRaw = makeFutureRaw(3, 420, { futureRelics: ['void-prism'] });
    const v2WrapV3Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 420, totalAshEarned: 900 }),
      schemaVersion: 3,
      futureRelics: ['void-prism'],
    };
    const v2WrapV3Raw = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(v2WrapV3Payload),
      payload: v2WrapV3Payload,
    });

    for (const futureBakCase of [
      { label: 'v3_envelope', raw: v3StandardRaw },
      { label: 'v2_wrap_v3_envelope', raw: v2WrapV3Raw },
    ] as const) {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryRaw,
        [META_SAVE_BACKUP_KEY]: futureBakCase.raw,
      });
      let blockFutureArchiveWrite = true;
      let primarySetAttempts = 0;
      let backupSetAttempts = 0;
      let futureSetAttempts = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_KEY) {
            primarySetAttempts += 1;
          } else if (k === META_SAVE_BACKUP_KEY) {
            backupSetAttempts += 1;
          } else if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            futureSetAttempts += 1;
          }
          if (blockFutureArchiveWrite && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Future archive quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus(), futureBakCase.label).toBe('ok');
      expect(store.getState().ash, futureBakCase.label).toBe(150);
      expect(store.getLastSaveResult().ok, futureBakCase.label).toBe(false);
      expect(store.getLastSaveResult().primarySaved, futureBakCase.label).toBe(true);
      expect(store.getLastSaveResult().backupSaved, futureBakCase.label).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY), futureBakCase.label).toBe(futureBakCase.raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY), futureBakCase.label).toBeNull();

      // Retry #1 & #2 while ONLY future.bak is quota-blocked (.bak itself is writable!):
      // canReusePrimary === true must NEVER latch backupMirrorHealOnly or overwrite unarchived v3 .bak!
      for (let retry = 1; retry <= 2; retry += 1) {
        primarySetAttempts = 0;
        backupSetAttempts = 0;
        futureSetAttempts = 0;
        expect(store.syncFromStorage(), `${futureBakCase.label} retry ${retry}`).toBe(false);
        expect(futureSetAttempts, `${futureBakCase.label} retry ${retry} attempts archive`).toBe(1);
        expect(primarySetAttempts, `${futureBakCase.label} retry ${retry} skips primary`).toBe(0);
        expect(backupSetAttempts, `${futureBakCase.label} retry ${retry} never overwrites .bak`).toBe(0);
        expect(store.getLastSaveResult().ok, `${futureBakCase.label} retry ${retry} stays failed`).toBe(false);
        expect(store.getLastSaveResult().primarySaved, `${futureBakCase.label} retry ${retry} primary intact`).toBe(true);
        expect(store.getLastSaveResult().backupSaved, `${futureBakCase.label} retry ${retry} backup unsaved`).toBe(false);
        expect(backing.getItem(META_SAVE_BACKUP_KEY), `${futureBakCase.label} retry ${retry} preserves v3 .bak`).toBe(
          futureBakCase.raw,
        );
        expect(backing.getItem(META_SAVE_BACKUP_KEY), `${futureBakCase.label} retry ${retry} keeps futureRelics`).toContain(
          'void-prism',
        );
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY), `${futureBakCase.label} retry ${retry} archive still null`).toBeNull();
      }

      // Lift future.bak quota -> archives v3 verbatim to future.bak AND mirrors v2 to .bak without primary rewrite
      blockFutureArchiveWrite = false;
      primarySetAttempts = 0;
      backupSetAttempts = 0;
      futureSetAttempts = 0;
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBeforeHeal = store.getRevision();

      expect(store.syncFromStorage(), `${futureBakCase.label} heal sync`).toBe(false);
      expect(futureSetAttempts, `${futureBakCase.label} archives v3`).toBe(1);
      expect(primarySetAttempts, `${futureBakCase.label} reuses v2 primary`).toBe(0);
      expect(backupSetAttempts, `${futureBakCase.label} mirrors v2 to .bak`).toBe(1);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY), `${futureBakCase.label} future.bak verbatim`).toBe(
        futureBakCase.raw,
      );
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY), `${futureBakCase.label} future.bak keeps futureRelics`).toContain(
        'void-prism',
      );
      expect(backing.getItem(META_SAVE_BACKUP_KEY), `${futureBakCase.label} .bak mirrored to v2`).toBe(
        v2PrimaryRaw,
      );
      expect(backing.getItem(META_SAVE_KEY), `${futureBakCase.label} primary intact`).toBe(v2PrimaryRaw);
      expect(store.getLastSaveResult(), `${futureBakCase.label} ok:true`).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(store.getRevision(), `${futureBakCase.label} rev +1`).toBe(revBeforeHeal + 1);
      expect(notifs, `${futureBakCase.label} notifies once`).toBe(1);

      // Idempotent steady state after archive + mirror heal
      primarySetAttempts = 0;
      backupSetAttempts = 0;
      futureSetAttempts = 0;
      expect(store.syncFromStorage(), `${futureBakCase.label} post-heal steady`).toBe(false);
      expect(primarySetAttempts).toBe(0);
      expect(backupSetAttempts).toBe(0);
      expect(futureSetAttempts).toBe(0);
      expect(store.getRevision()).toBe(revBeforeHeal + 1);
      expect(notifs).toBe(1);
    }
  });

  it('Wave-18 P1-2: syncExternalStorage case corrupted preserves pendingStorageHeal and error state after double-slot boot QuotaExceededError (v1 migration, backup recovery & repaired_corrupt), flushing in-memory progress once quota recovers while leaving case empty unchanged', () => {
    const v1Payload = {
      schemaVersion: 1,
      ash: 200,
      totalAshEarned: 280,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: { runsCompleted: 3, victories: 1, bestTide: 9, totalKills: 180 },
    };
    const v1Raw = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(v1Payload),
      payload: v1Payload,
    });
    const validV2Raw = JSON.stringify(
      createMetaSaveEnvelope(
        migrateAndSanitizeMetaSave({
          ash: 200,
          totalAshEarned: 280,
          selectedTurretId: 'ridgebreaker',
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          stats: { runsCompleted: 3, victories: 1, bestTide: 9, totalKills: 180 },
        }),
      ),
    );
    const salvageCorruptRaw = JSON.stringify({
      v: 2,
      checksum: 'deadbeef',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 280,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 3, victories: 1, bestTide: 9, totalKills: 180 },
      },
    });

    const bootDoubleFailCases: ReadonlyArray<{
      readonly label: string;
      readonly expectedBootStatus: 'migrated' | 'recovered_from_backup' | 'repaired_corrupt';
      readonly initialEntries: Record<string, string>;
    }> = [
      {
        label: 'boot_v1_migration',
        expectedBootStatus: 'migrated',
        initialEntries: { [META_SAVE_KEY]: v1Raw },
      },
      {
        label: 'boot_recovered_from_backup',
        expectedBootStatus: 'recovered_from_backup',
        initialEntries: {
          [META_SAVE_KEY]: '{corrupt-boot-primary',
          [META_SAVE_BACKUP_KEY]: validV2Raw,
        },
      },
      {
        label: 'boot_repaired_corrupt',
        expectedBootStatus: 'repaired_corrupt',
        initialEntries: {
          [META_SAVE_KEY]: salvageCorruptRaw,
          [META_SAVE_BACKUP_KEY]: '{corrupt-boot-bak',
        },
      },
    ];

    for (const c of bootDoubleFailCases) {
      const backing = createMemoryStorage(c.initialEntries);
      let blockAllWrites = true;
      let writeSuccesses = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockAllWrites) {
            throw new DOMException('Disk full', 'QuotaExceededError');
          }
          writeSuccesses += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLoadStatus(), c.label).toBe(c.expectedBootStatus);
      expect(store.getState().ash, c.label).toBe(200);
      expect(store.getState().selectedTurretId, c.label).toBe('ridgebreaker');
      expect(store.getState().unlockedTurretIds, c.label).toContain('ridgebreaker');
      expect(store.getLastSaveResult().ok, c.label).toBe(false);
      expect(store.getLastSaveResult().primarySaved, c.label).toBe(false);
      expect(store.getLastSaveResult().backupSaved, c.label).toBe(false);
      expect(store.getLastSaveResult().error, c.label).toContain('QuotaExceededError');

      // External tab corrupts BOTH slots while quota is STILL full -> MUST NOT falsely report { ok: true }
      backing.setItem(META_SAVE_KEY, '{corrupt-ext-primary');
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-ext-backup');
      expect(store.syncFromStorage(), `${c.label} corrupted sync while quota full`).toBe(false);
      expect(store.getLastSaveResult().ok, `${c.label} never false-green`).toBe(false);
      expect(store.getLastSaveResult().primarySaved, `${c.label} primary still unsaved`).toBe(false);
      expect(store.getLastSaveResult().backupSaved, `${c.label} backup still unsaved`).toBe(false);
      expect(store.getLastSaveResult().error, `${c.label} keeps quota error`).toContain('QuotaExceededError');
      expect(store.getState().ash, `${c.label} preserves in-memory ash`).toBe(200);
      expect(store.getState().selectedTurretId, `${c.label} preserves in-memory turret`).toBe('ridgebreaker');

      // Lift quota -> next syncFromStorage() writes in-memory progress (ash: 200, ridgebreaker) to primary & .bak!
      blockAllWrites = false;
      writeSuccesses = 0;
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBeforeHeal = store.getRevision();

      expect(store.syncFromStorage(), `${c.label} post-quota heal sync`).toBe(false);
      expect(store.getLastSaveResult(), `${c.label} healed ok:true`).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(store.getLoadStatus(), `${c.label} transitions loadStatus to ok`).toBe('ok');
      expect(writeSuccesses, `${c.label} writes primary + .bak`).toBe(2);
      expect(store.getRevision(), `${c.label} bumps revision once`).toBe(revBeforeHeal + 1);
      expect(notifs, `${c.label} notifies once`).toBe(1);
      expect(backing.getItem(META_SAVE_KEY), `${c.label} primary non-null`).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY), `${c.label} .bak matches primary`).toBe(
        backing.getItem(META_SAVE_KEY),
      );

      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status, `${c.label} reloaded ok`).toBe('ok');
      expect(reloaded.data.ash, `${c.label} reloaded ash`).toBe(200);
      expect(reloaded.data.selectedTurretId, `${c.label} reloaded ridgebreaker`).toBe('ridgebreaker');
      expect(reloaded.data.unlockedTurretIds, `${c.label} reloaded unlock`).toContain('ridgebreaker');
      expect(reloaded.data.stats.runsCompleted, `${c.label} reloaded runs`).toBe(3);

      // Post-heal steady state is strictly O(1) with 0 writes and 0 notifications
      writeSuccesses = 0;
      expect(store.syncFromStorage(), `${c.label} steady state`).toBe(false);
      expect(writeSuccesses).toBe(0);
      expect(store.getRevision()).toBe(revBeforeHeal + 1);
      expect(notifs).toBe(1);
    }

    // Negative guard: case 'empty' (intentional storage wipe) keeps original semantics (clears error, 0 writes)
    {
      const backing = createMemoryStorage({ [META_SAVE_KEY]: v1Raw });
      let blockAllWrites = true;
      let writes = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockAllWrites) {
            throw new DOMException('Disk full', 'QuotaExceededError');
          }
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(storage);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(false);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      backing.removeItem(META_SAVE_KEY);
      backing.removeItem(META_SAVE_BACKUP_KEY);
      blockAllWrites = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(writes).toBe(0);
      expect(backing.getItem(META_SAVE_KEY)).toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
    }
  });
});

describe('Wave-19 P1-2: settleRun() reentrant subscriber reconciliation & sequence guard', () => {
  it('returns reconciled settlement when subscriber reentrantly calls syncFromStorage() during boot readError recovery, and falls back safely without null/cross-talk on reentrant resetForTesting() or nested settleRun()', () => {
    // 1. Boot readError (disk already holds bestTide: 12, ash: 100) -> subscriber lifts read block & synchronously calls syncFromStorage()
    {
      const backing = createMemoryStorage();
      const base = createDefaultMetaSaveData();
      saveMetaSave(backing, {
        ...base,
        ash: 100,
        totalAshEarned: 100,
        stats: {
          runsCompleted: 5,
          victories: 1,
          bestTide: 12,
          totalKills: 300,
        },
      });

      let blockReads = true;
      const storage: StorageLike = {
        getItem: (k) => {
          if (blockReads) {
            throw new DOMException('Storage read blocked', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getState().ash).toBe(0);
      expect(store.getState().stats.bestTide).toBe(0);

      let syncedInSubscriber = false;
      store.subscribe(() => {
        if (!syncedInSubscriber) {
          syncedInSubscriber = true;
          blockReads = false;
          store.syncFromStorage();
        }
      });

      const summary = { outcome: 'defeat' as const, finalTide: 4, kills: 30 };
      const expectedReconciled = calculateRunAshSettlement(summary, 0, 12, 100);
      const returned = store.settleRun(summary);

      expect(syncedInSubscriber).toBe(true);
      expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
      expect(returned.isNewBestTide).toBe(false);
      expect(returned.prevBestTide).toBe(12);
      expect(returned.newBestTide).toBe(12);
      expect(returned.previousAsh).toBe(100);
      expect(returned.newAshBalance).toBe(100 + returned.totalAshEarned);
      expect(returned).toEqual(expectedReconciled);
      expect(store.getLastRunSettlement()).toEqual(expectedReconciled);
      expect(store.getState().ash).toBe(100 + returned.totalAshEarned);
      expect(store.getState().stats.bestTide).toBe(12);
    }

    // 2. Reentrant resetForTesting() during settleRun() notification must NOT return null or cross-talk reset state
    {
      const storage = createMemoryStorage();
      const store = new MetaProgressionStore(storage);
      let didReset = false;
      store.subscribe(() => {
        if (!didReset) {
          didReset = true;
          store.resetForTesting({ ash: 500, totalAshEarned: 500 });
        }
      });

      const summary = { outcome: 'defeat' as const, finalTide: 4, kills: 30 };
      const expectedLocal = calculateRunAshSettlement(summary, 0, 0, 0);
      const returned = store.settleRun(summary);

      expect(didReset).toBe(true);
      expect(returned).not.toBeNull();
      expect(returned).toEqual(expectedLocal);
      expect(returned.previousAsh).toBe(0);
      expect(store.getLastRunSettlement()).toBeNull();
      expect(store.getState().ash).toBe(500);
    }

    // 3. Reentrant resetForTesting() + nested settleRun() must NOT leak the nested run's settlement to outer caller
    {
      const storage = createMemoryStorage();
      const store = new MetaProgressionStore(storage);
      let didNestedSettle = false;
      store.subscribe(() => {
        if (!didNestedSettle) {
          didNestedSettle = true;
          store.resetForTesting({ ash: 250, totalAshEarned: 250 });
          store.settleRun({ outcome: 'victory', finalTide: 20, kills: 500 });
        }
      });

      const outerSummary = { outcome: 'defeat' as const, finalTide: 4, kills: 30 };
      const expectedOuter = calculateRunAshSettlement(outerSummary, 0, 0, 0);
      const outerReturned = store.settleRun(outerSummary);

      expect(didNestedSettle).toBe(true);
      expect(outerReturned).toEqual(expectedOuter);
      expect(outerReturned.outcome).toBe('defeat');
      expect(outerReturned.finalTide).toBe(4);
      expect(outerReturned.kills).toBe(30);
      expect(store.getLastRunSettlement()?.outcome).toBe('victory');
      expect(store.getLastRunSettlement()?.finalTide).toBe(20);
    }
  });

  it('Wave-23 P1-4: clears stale double-slot QuotaExceededError without deadlock across case empty & case corrupted after pendingMutations drain against unhealthy external storage', () => {
    const base = createDefaultMetaSaveData();
    const initialData = {
      ...base,
      ash: 100,
      totalAshEarned: 100,
      stats: { ...base.stats, bestTide: 10, runsCompleted: 3 },
    };
    const hullCost = META_BONUS_BY_ID.hull_reinforce.costs[0]!;
    const afterPurchaseData = {
      ...initialData,
      ash: 100 - hullCost,
      bonusLevels: { ...initialData.bonusLevels, hull_reinforce: 1 },
    };
    const tabBPrimaryRaw = JSON.stringify(createMetaSaveEnvelope(afterPurchaseData));

    for (const mode of ['empty', 'corrupted'] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialData);
      let blockWrites = false;
      let writeCalls = 0;
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          writeCalls += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(storage);
      expect(store.getLastSaveResult().ok).toBe(true);

      // Local double-slot QuotaExceededError queues pendingMutations (pendingStorageHeal remains false)
      blockWrites = true;
      expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(false);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      // Tab B completes the same purchase on primary only (.bak stays stale -> externalHealthy === false)
      backing.setItem(META_SAVE_KEY, tabBPrimaryRaw);
      blockWrites = false;
      writeCalls = 0;
      store.syncFromStorage();
      // Per C1c Bug 6 contract: pendingMutations drained, unhealthy external preserves !ok with 0 writes
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(false);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(writeCalls).toBe(0);

      // Now Tab B wipes storage (case 'empty') or corrupts both slots (case 'corrupted'):
      // because pendingMutations is empty and pendingStorageHeal is false, stale error MUST clear & notify with 0 writes
      if (mode === 'empty') {
        backing.removeItem(META_SAVE_KEY);
        backing.removeItem(META_SAVE_BACKUP_KEY);
      } else {
        backing.setItem(META_SAVE_KEY, '{corrupt-primary');
        backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
      }

      let notifications = 0;
      const unsub = store.subscribe(() => {
        notifications += 1;
      });
      const revBefore = store.revision;
      store.syncFromStorage();
      unsub();

      expect(store.getLastSaveResult(), mode).toEqual({ ok: true });
      expect(store.revision, mode).toBe(revBefore + 1);
      expect(notifications, mode).toBe(1);
      expect(writeCalls, mode).toBe(0);
    }
  });
});

// Compile-time check that every MetaBonusId exists in META_BONUS_BY_ID
const _bonusCoverageCheck: readonly MetaBonusId[] = [
  'hull_reinforce',
  'barrel_calibration',
  'cooling_manifold',
  'ash_salvage',
];
void _bonusCoverageCheck;
