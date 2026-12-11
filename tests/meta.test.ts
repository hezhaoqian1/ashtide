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
  canRetryMirrorOverFutureBackup,
  canonicalStringify,
  computeMetaChecksum,
  computeMetaMilestones,
  createDefaultMetaSaveData,
  createMetaSaveEnvelope,
  getMetaBonusNextCost,
  inspectExternalMetaSave,
  isFutureBackupAlreadyArchivedOrSuperseded,
  isValidMetaCardId,
  loadMetaSave,
  loadMetaSaveWithRaw,
  mergeMonotonicMetaSave,
  migrateAndSanitizeMetaSave,
  readMetaSaveBackupRaw,
  readMetaSaveRawPair,
  resolveUnlockedUpgradeCards,
  salvageCorruptedMetaSavePair,
  saveMetaSave,
  saveMetaSaveWithRaw,
  type MetaBonusId,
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

  it('guarantees Run-1 Tide-4 early defeat (~22 Ash) unlocks >= 3 Lv.1 bonuses (20/20/22) and Tide-5 defeat (~27 Ash) unlocks all 4 (20/22/20/25) while preserving exact per-track sums (675/755/675/600), grand total (3,855 Ash), and max-level power', () => {
    const storage = createMemoryStorage();
    const store = new MetaProgressionStore(storage);

    // Verify exact monotonic Lv.1..maxLevel curves, per-track sums, grand total, and unchanged max-level stats
    const expectedCurves: Readonly<Record<MetaBonusId, readonly number[]>> = {
      hull_reinforce: [20, 85, 125, 185, 260],
      barrel_calibration: [22, 98, 145, 200, 290],
      cooling_manifold: [20, 85, 125, 185, 260],
      ash_salvage: [25, 115, 185, 275],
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

    // 1. Simulate Run-1 Tide-4 early defeat (150 kills -> tideAsh 16 + killAsh 6 = +22 Ash) -> immediately affords 3 Lv.1 bonuses (20 / 20 / 22)
    const run1T4 = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 150 });
    expect(run1T4.tideAsh).toBe(16);
    expect(run1T4.killAsh).toBe(6);
    expect(run1T4.totalAshEarned).toBe(22);
    expect(run1T4.newAshBalance).toBe(22);

    const milestonesT4 = computeMetaMilestones(store.getState(), run1T4.previousAsh);
    expect(milestonesT4.affordableCount).toBe(3);
    expect(milestonesT4.newlyAffordableCount).toBe(3);
    expect(milestonesT4.nextCheapestUnlock).toEqual({
      kind: 'bonus',
      id: 'hull_reinforce',
      name: '壁垒补强',
      subtitle: 'Lv.1',
      cost: 20,
      missingAsh: 0,
      progressRatio: 1,
    });

    const snapT4 = store.getCatalogSnapshot();
    const affordableBonusIdsT4 = snapT4.bonuses.filter((b) => b.canAfford).map((b) => b.id);
    expect(affordableBonusIdsT4).toEqual([
      'hull_reinforce',
      'barrel_calibration',
      'cooling_manifold',
    ]);
    expect(snapT4.bonuses.find((b) => b.id === 'ash_salvage')?.canAfford).toBe(false);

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
    expect(viewT4.unlockTeaserText).toBe('军械库有 3 项新武装可解锁！');
    expect(viewT4.unlockProgressRatio).toBe(1);

    // 2. Simulate natural Run-1 Tide-5 defeat (175 kills -> tideAsh 20 + killAsh 7 = +27 Ash) -> immediately affords all 4 Lv.1 bonuses (20 / 22 / 20 / 25)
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
      cost: 20,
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
        expCard.draftPolicy.requiresBurnSource !== true &&
        expCard.draftPolicy.requiresStatusSource !== true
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

    // 4. R93-1: Equal-version un-enveloped v99 primary preserves equal-version un-enveloped v99 .bak
    //    (strict > 0 precedence for un-enveloped future primaries), while higher un-enveloped v99 primary
    //    still heals a strictly lower un-enveloped v3 .bak; checksummed v3 .bak beats un-enveloped v99 primary
    //    and checksummed v99 primary heals lower v3 .bak.
    const staleRawV99 = JSON.stringify({ ...v99Payload, ash: 10 });
    const newerRawV99 = JSON.stringify(v99Payload);
    const healStaleUnenv = createMemoryStorage({
      [META_SAVE_KEY]: newerRawV99,
      [META_SAVE_BACKUP_KEY]: staleRawV99,
    });
    expect(loadMetaSave(healStaleUnenv).status).toBe('ok');
    expect(healStaleUnenv.getItem(META_SAVE_BACKUP_KEY)).toBe(staleRawV99);

    const lowerRawV3 = JSON.stringify({ ...v3Payload, ash: 10 });
    const healLowerUnenvV3 = createMemoryStorage({
      [META_SAVE_KEY]: newerRawV99,
      [META_SAVE_BACKUP_KEY]: lowerRawV3,
    });
    expect(loadMetaSave(healLowerUnenvV3).status).toBe('ok');
    expect(healLowerUnenvV3.getItem(META_SAVE_BACKUP_KEY)).toBe(newerRawV99);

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
  it('tracks the 3-run progression curve from early T3 defeat (16 Ash) -> T10 defeat (84 Ash) -> turret unlock -> full-maxed state', () => {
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
      cost: 20,
      missingAsh: 20,
      progressRatio: 0,
    });

    // Run 1: Early T3 defeat with 100 kills -> tideAsh 12 + killAsh 4 = 16 Ash (< 20 cheapest, previousAsh = 0)
    const run1Settlement = store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 100 });
    expect(run1Settlement.totalAshEarned).toBe(16);
    expect(run1Settlement.newAshBalance).toBe(16);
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
      cost: 20,
      missingAsh: 4,
      progressRatio: 16 / 20,
    });
    expect(run1Milestones.nextLockedTurret).toEqual({
      kind: 'turret',
      id: 'ridgebreaker',
      name: '断脊',
      subtitle: '重轨炮',
      cost: 80,
      missingAsh: 64,
      progressRatio: 16 / 80,
    });

    const run1View = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 3,
      kills: 100,
      scrap: 120,
      score: 700,
      runDurationMs: 42_000,
      settlement: run1Settlement,
      milestones: run1Milestones,
      elapsedMs: 900,
    });
    expect(run1View.ashBreakdownText).toBe('潮次 +12 · 击杀 +4');
    expect(run1View.newBestBadgeText).toBe('新纪录！');
    expect(run1View.hasAffordableUnlock).toBe(false);
    expect(run1View.unlockTeaserText).toBe('距「壁垒补强」还差 4 灰烬');
    expect(run1View.unlockProgressRatio).toBeCloseTo(16 / 20, 6);

    // Run 2: T10 defeat with 700 kills -> tideAsh 40 + killAsh 28 = +68 Ash (16 -> 84 Ash)
    const run2Settlement = store.settleRun({ outcome: 'defeat', finalTide: 10, kills: 700 });
    expect(run2Settlement.totalAshEarned).toBe(68);
    expect(run2Settlement.previousAsh).toBe(16);
    expect(run2Settlement.newAshBalance).toBe(84);

    const run2Milestones = computeMetaMilestones(store.getState(), run2Settlement.previousAsh);
    // Affordable <= 84: ridgebreaker(80), cold-bore(65), recoil-bulwark(75), 4 Lv1 bonuses(20,22,20,25) = 7 items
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
      kills: 700,
      scrap: 480,
      score: 2600,
      runDurationMs: 110_000,
      settlement: run2Settlement,
      milestones: run2Milestones,
      elapsedMs: 900,
    });
    expect(run2View.ashBreakdownText).toBe('潮次 +40 · 击杀 +28');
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
    expect(run3Milestones.affordableCount).toBe(4); // 4 Lv1 bonuses (20, 22, 20, 25)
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
    // 1. Tie-breaking: card (ballistics-shrapnel-deathburst 85) vs bonus Lv.2 (hull_reinforce 85 & cooling_manifold 85) -> card wins!
    expect(META_CARD_UNLOCK_BY_ID['ballistics-shrapnel-deathburst']?.cost).toBe(85);
    expect(META_BONUS_BY_ID.hull_reinforce.costs[1]).toBe(85);
    expect(META_BONUS_BY_ID.cooling_manifold.costs[1]).toBe(85);
    const tieState = migrateAndSanitizeMetaSave({
      ash: 60,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'], // next turret: mawbore (120)
      unlockedCardIds: [
        ...STARTER_CARD_IDS,
        'chassis-cold-bore-chamber',
        'survival-recoil-bulwark',
      ], // next card: ballistics-shrapnel-deathburst (85)
      bonusLevels: {
        hull_reinforce: 1, // next cost 85 (exact tie with ballistics-shrapnel-deathburst!)
        barrel_calibration: 1, // next cost 98
        cooling_manifold: 1, // next cost 85 (exact tie with ballistics-shrapnel-deathburst!)
        ash_salvage: 1, // next cost 115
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
    // At previousAsh=50: 4 bonuses (20,22,20,25) were ALREADY affordable;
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

    const coldBoreExclTag = formatExpectedExclTag(
      CARD_BY_ID['chassis-cold-bore-chamber']?.draftPolicy.excludedTurrets,
    );
    const glassExclTag = formatExpectedExclTag(
      CARD_BY_ID['tide-glass-bounty']?.draftPolicy.excludedTurrets,
    );
    expect(glassExclTag).toContain('不适断脊');

    const expectedLockedSubtext: Readonly<Record<string, string>> = {
      'chassis-cold-bore-chamber': coldBoreExclTag
        ? `65灰 · ${coldBoreExclTag} · 冷枪首弹增伤`
        : '65灰 · 冷枪首弹增伤',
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

    // Prospective #07 exclusion check: adding 'cinderlob' still renders cleanly within 214px with 0 ellipsis
    const coldBoreWithCinderlobExcl = formatArmoryCardTileSubtext({
      id: 'chassis-cold-bore-chamber',
      cost: 65,
      unlocked: false,
      summary: CARD_BY_ID['chassis-cold-bore-chamber']!.ruleHook.ruleChangeSummary,
      excludedTurrets: ['cinderlob'],
    });
    expect(coldBoreWithCinderlobExcl).toBe('65灰 · 不适余烬 · 冷枪首弹增伤');
    expect(coldBoreWithCinderlobExcl).not.toContain('…');
    expect(measure11px(coldBoreWithCinderlobExcl)).toBeLessThanOrEqual(
      ARMORY_CARD_TILE_MAX_WIDTH_PX,
    );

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

    // 3. Empty/all-invalid arrays fall back to legacy aliases; Wave-20A Bug 4a: valid primary & legacy unlock sets union monotonically while primary selectedTurretId still takes precedence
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

    const hybridPrimaryAndLegacyUnion = migrateAndSanitizeMetaSave({
      unlockedTurretIds: ['ashrain'],
      unlockedTurrets: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
      selectedTurret: 'ridgebreaker',
      unlockedCardIds: [...STARTER_CARD_IDS],
      unlockedCards: ['tide-glass-bounty'],
    });
    expect(hybridPrimaryAndLegacyUnion.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(hybridPrimaryAndLegacyUnion.selectedTurretId).toBe('ashrain');
    expect(hybridPrimaryAndLegacyUnion.unlockedCardIds).toContain('tide-glass-bounty');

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

  it('DEFECT-3b / Wave-20D R64-D4 ①: recognizes canonical CARD_BY_ID cards on migration and symmetrically unions known/canonical + forward-compatible extra cards across unlockedCardIds and unlockedCards', () => {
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

    // 2. Hybrid { unlockedCardIds: ['old-removed-card', '!!!bad!!!'], unlockedCards: ['tide-glass-bounty'] }
    //    salvages 'tide-glass-bounty' ahead of forward-compatible extra 'old-removed-card' while stripping malformed IDs
    const hybridRaw = {
      unlockedCardIds: ['old-removed-card', '!!!bad!!!'],
      unlockedCards: ['tide-glass-bounty'],
    };
    const sanitizedHybrid = migrateAndSanitizeMetaSave(hybridRaw);
    expect(sanitizedHybrid.unlockedCardIds).toContain('tide-glass-bounty');
    expect(sanitizedHybrid.unlockedCardIds).toContain('old-removed-card');
    expect(sanitizedHybrid.unlockedCardIds).not.toContain('!!!bad!!!');
    expect(sanitizedHybrid.unlockedCardIds.indexOf('tide-glass-bounty')).toBeLessThan(
      sanitizedHybrid.unlockedCardIds.indexOf('old-removed-card'),
    );
    expect(sanitizedHybrid.onboarding.completed).toBe(true);

    const hybridStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(hybridRaw),
    });
    const loadedHybrid = loadMetaSave(hybridStorage);
    expect(loadedHybrid.status).toBe('migrated');
    expect(loadedHybrid.data.unlockedCardIds).toContain('tide-glass-bounty');
    expect(loadedHybrid.data.unlockedCardIds).toContain('old-removed-card');
    expect(loadedHybrid.data.unlockedCardIds).not.toContain('!!!bad!!!');
    expect(loadedHybrid.data.onboarding.completed).toBe(true);

    // 2b. Primary unlockedCardIds: ['v99-quantum-card'] is preserved first when legacy unlockedCards is null, [], malformed, or extra
    for (const legacyFallback of [null, [], ['!!!bad!!!']] as const) {
      const preservedPrimaryExtra = migrateAndSanitizeMetaSave({
        ash: 100,
        unlockedCardIds: ['v99-quantum-card'],
        unlockedCards: legacyFallback,
      });
      expect(preservedPrimaryExtra.unlockedCardIds).toContain('v99-quantum-card');
      expect(preservedPrimaryExtra.unlockedCardIds).not.toContain('!!!bad!!!');
    }
    const unionPrimaryAndLegacyExtras = migrateAndSanitizeMetaSave({
      ash: 100,
      unlockedCardIds: ['v99-quantum-card'],
      unlockedCards: ['v99-legacy-extra'],
    });
    expect(unionPrimaryAndLegacyExtras.unlockedCardIds).toContain('v99-quantum-card');
    expect(unionPrimaryAndLegacyExtras.unlockedCardIds).toContain('v99-legacy-extra');
    expect(unionPrimaryAndLegacyExtras.unlockedCardIds.indexOf('v99-quantum-card')).toBeLessThan(
      unionPrimaryAndLegacyExtras.unlockedCardIds.indexOf('v99-legacy-extra'),
    );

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

    // Tab B plays a victory run (+183 Ash -> 283) & unlocks ridgebreaker (-80), cold-bore (-65), hull_reinforce (-20) -> 118 Ash
    const runB = tabB.settleRun({ outcome: 'victory', finalTide: 20, kills: 200 });
    expect(runB.totalAshEarned).toBe(183);
    expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(tabB.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
    expect(tabB.purchaseBonus('hull_reinforce').ok).toBe(true);

    const tabBFinal = tabB.getState();
    expect(tabBFinal.ash).toBe(118);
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
    expect(afterOnboarding.ash).toBe(118);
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
    expect(tabB.purchaseBonus('cooling_manifold').ok).toBe(true); // -20 -> 98 Ash
    const afterComplete = tabC.completeOnboarding();
    expect(afterComplete.ash).toBe(98);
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
        ash: 150,
        totalAshEarned: 150,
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

    // Tab B buys ridgebreaker (-80 Ash -> 70 Ash left; mawbore costs 120, recoil-bulwark costs 75)
    expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(tabB.getState().ash).toBe(70);
    const primaryAfterB = backing.getItem(META_SAVE_KEY);
    const backupAfterB = backing.getItem(META_SAVE_BACKUP_KEY);

    setItemCalls = 0;
    const buyMawbore = tabA.purchaseTurret('mawbore');
    expect(buyMawbore.ok).toBe(false);
    expect(buyMawbore.reason).toBe('insufficient_ash');
    expect(buyMawbore.costSpent).toBe(0);
    expect(buyMawbore.newAshBalance).toBe(70);
    expect(setItemCalls).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe(primaryAfterB);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backupAfterB);

    const buyCard = tabA.purchaseCard('survival-recoil-bulwark'); // cost 75 > 70
    expect(buyCard.ok).toBe(false);
    expect(buyCard.reason).toBe('insufficient_ash');
    expect(setItemCalls).toBe(0);

    // Tab B spends another 65 on hull_reinforce (-20) + cooling_manifold (-20) + ash_salvage (-25) -> 5 Ash left (< 22 barrel_calibration)
    expect(tabB.purchaseBonus('hull_reinforce').ok).toBe(true);
    expect(tabB.purchaseBonus('cooling_manifold').ok).toBe(true);
    expect(tabB.purchaseBonus('ash_salvage').ok).toBe(true);
    const primaryAfterBonus = backing.getItem(META_SAVE_KEY);
    setItemCalls = 0;
    const buyBonus = tabA.purchaseBonus('barrel_calibration'); // cost 22 > 5
    expect(buyBonus.ok).toBe(false);
    expect(buyBonus.reason).toBe('insufficient_ash');
    expect(buyBonus.newAshBalance).toBe(5);
    expect(setItemCalls).toBe(0);
    expect(backing.getItem(META_SAVE_KEY)).toBe(primaryAfterBonus);

    const reloaded = loadMetaSave(backing).data;
    expect(reloaded.ash).toBe(5);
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

    // Tab B buys hull_reinforce Lv.1 (-20 -> disk ash=50, leaving < 65)
    expect(tabB.purchaseBonus('hull_reinforce').ok).toBe(true);
    expect(tabB.getState().ash).toBe(50);

    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(50);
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
      ash: 20,
      totalAshEarned: 20,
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
          onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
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
    expect(buyAfterSync.costSpent).toBe(20);
    expect(syncStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(loadMetaSave(backing).data.ash).toBe(130);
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
    expect(reloaded.getState().ash).toBe(130 - buyDirect.costSpent);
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
    const roBuy = roEmptyStore.purchaseBonus('hull_reinforce'); // cost 20
    expect(roBuy.ok).toBe(true);
    expect(roEmptyStore.getState().ash).toBe(0);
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
    const bonusAfterArchiveRecover = storeV99Archive.purchaseBonus('hull_reinforce'); // -20 -> 80
    expect(bonusAfterArchiveRecover.ok).toBe(true);
    expect(storeV99Archive.getLastSaveResult().ok).toBe(true);
    expect(storeV99Archive.getState().ash).toBe(80);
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
    const bonusRes = idleStore.purchaseBonus('hull_reinforce'); // cost 20 -> 100
    expect(bonusRes.ok).toBe(true);
    expect(idleStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const reloadedIdle = loadMetaSave(backingIdle, { readOnly: true });
    expect(reloadedIdle.status).toBe('ok');
    expect(reloadedIdle.data.ash).toBe(100);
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
    const queuedBonus = queuedStore.purchaseBonus('hull_reinforce'); // -20 -> 100, lv 1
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
    expect(reloadedQueued.data.ash).toBe(100);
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
    const buy = tabA.purchaseBonus('hull_reinforce'); // -20 Ash -> 80 Ash; primary succeeds, .bak throws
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
    expect(tabA.purchaseBonus('barrel_calibration').ok).toBe(true); // -22 Ash -> 58 Ash
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().primarySaved).toBe(true);
    expect(tabA.getLastSaveResult().backupSaved).toBe(false);
    blockBackupWrite = false;
    const tabB = new MetaProgressionStore(backing);
    tabB.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 Ash -> 78 Ash (writes healthy primary + .bak)
    const writesBeforeTabBSync = storeWriteCount;
    const callsBeforeTabBSync = listenerCalls;
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(78);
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

  it('Wave-12 BUG-1 [P1]: prevents stale-.bak Ash/turret rollback when primary corrupts after .bak-only failure (idle & queued mutations) while keeping O(1) .bak steady state, Tab B spend/recovery, and !externalHealthy false-green guard', () => {
    // 1. Primary succeeds with new Ash (20 -> 67) & turret equip while .bak throws QuotaExceededError (stays at 20).
    //    Later primary corrupts -> syncFromStorage() sees recovered_from_backup with strictly stale .bak:
    //    MUST NOT wipe earned Ash (67 -> 20) or revert selectedTurretId, while staying O(1) before corruption!
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 20,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      }),
    );
    let blockBackup = true;
    const flaky: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockBackup && k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };
    const store = new MetaProgressionStore(flaky);
    store.settleRun({ outcome: 'defeat', finalTide: 5, kills: 40 }); // earns Ash (> 20)
    store.selectTurret('ridgebreaker');
    const earnedAsh = store.getState().ash;
    expect(earnedAsh).toBeGreaterThan(20);
    expect(store.getState().selectedTurretId).toBe('ridgebreaker');
    expect(store.getLastSaveResult().primarySaved).toBe(true);
    expect(store.getLastSaveResult().backupSaved).toBe(false);

    // Primary corrupts while .bak still holds older ash=20 / selectedTurretId='ashrain'
    // (a) With .bak still blocked on quota, primary is healed on disk to earnedAsh (survives reload!) & stays O(1) after!
    backing.setItem(META_SAVE_KEY, '{"broken');
    expect(store.syncFromStorage()).toBe(false);
    expect(store.getState().ash).toBe(earnedAsh);
    expect(store.getState().selectedTurretId).toBe('ridgebreaker');
    expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(earnedAsh);
    expect(loadMetaSave(backing, { readOnly: true }).data.selectedTurretId).toBe('ridgebreaker');
    const parseSpyStale = vi.spyOn(JSON, 'parse');
    try {
      expect(store.syncFromStorage()).toBe(false);
      expect(parseSpyStale).not.toHaveBeenCalled();
    } finally {
      parseSpyStale.mockRestore();
    }
    // (b) When quota clears & primary corrupts again, BOTH primary and .bak heal to earnedAsh and lastSaveResult flips ok:true!
    blockBackup = false;
    backing.setItem(META_SAVE_KEY, '{"broken-again');
    expect(store.syncFromStorage()).toBe(false);
    expect(store.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));
    expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(earnedAsh);

    // 1b. Stale-.bak Ash-duplication prevention on Tab A spend: buying ridgebreaker (-80 Ash) while .bak fails
    //     leaves .bak at ash=100 without ridgebreaker; if primary corrupts, syncFromStorage keeps ash=20 (zero free Ash!)
    //     AND heals disk so reload never duplicates the 80 spent Ash!
    const spendBacking = createMemoryStorage();
    saveMetaSave(
      spendBacking,
      migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
      }),
    );
    let blockSpendBak = true;
    const spendStorage: StorageLike = {
      getItem: (k) => spendBacking.getItem(k),
      setItem: (k, v) => {
        if (blockSpendBak && k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Spend backup quota exceeded', 'QuotaExceededError');
        }
        spendBacking.setItem(k, v);
      },
      removeItem: (k) => spendBacking.removeItem(k),
    };
    const spendStore = new MetaProgressionStore(spendStorage);
    expect(spendStore.purchaseTurret('ridgebreaker').ok).toBe(true); // -80 -> ash=20, primary ok, .bak stale at 100
    expect(spendStore.getState().ash).toBe(20);
    expect(spendStore.getState().selectedTurretId).toBe('ridgebreaker');
    blockSpendBak = false;
    spendBacking.setItem(META_SAVE_KEY, '{"corrupt-after-spend');
    expect(spendStore.syncFromStorage()).toBe(false);
    expect(spendStore.getState().ash).toBe(20);
    expect(spendStore.getState().selectedTurretId).toBe('ridgebreaker');
    expect(spendStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const reloadedSpend = loadMetaSave(spendBacking, { readOnly: true });
    expect(reloadedSpend.status).toBe('ok');
    expect(reloadedSpend.data.ash).toBe(20);
    expect(reloadedSpend.data.unlockedTurretIds).toContain('ridgebreaker');
    expect(reloadedSpend.data.selectedTurretId).toBe('ridgebreaker');

    // 1c. recoverFromReadError() stale-.bak protection: transient SecurityError on META_SAVE_FUTURE_BACKUP_KEY at boot
    //     loads valid primary (ash=67, ridgebreaker) with readError set; primary corrupts while .bak is stale (ash=20, ashrain);
    //     once read recovers, syncFromStorage() preserves ash=67 & ridgebreaker and heals BOTH keys on disk!
    const readErrBacking = createMemoryStorage();
    saveMetaSave(
      readErrBacking,
      migrateAndSanitizeMetaSave({
        ash: earnedAsh,
        totalAshEarned: store.getState().totalAshEarned,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        stats: store.getState().stats,
      }),
    );
    const readErrStaleBak = migrateAndSanitizeMetaSave({
      ash: 20,
      totalAshEarned: 100,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    readErrBacking.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({ v: 2, checksum: computeMetaChecksum(readErrStaleBak), payload: readErrStaleBak }),
    );
    let blockFutureRead = true;
    const readErrStorage: StorageLike = {
      getItem: (k) => {
        if (blockFutureRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Transient future key read error', 'SecurityError');
        }
        return readErrBacking.getItem(k);
      },
      setItem: (k, v) => readErrBacking.setItem(k, v),
      removeItem: (k) => readErrBacking.removeItem(k),
    };
    const readErrStore = new MetaProgressionStore(readErrStorage);
    expect(readErrStore.getState().ash).toBe(earnedAsh);
    expect(readErrStore.getState().selectedTurretId).toBe('ridgebreaker');
    expect(readErrStore.getLastSaveResult().ok).toBe(false);
    readErrBacking.setItem(META_SAVE_KEY, '{"corrupt-during-read-error');
    blockFutureRead = false;
    expect(readErrStore.syncFromStorage()).toBe(false);
    expect(readErrStore.getState().ash).toBe(earnedAsh);
    expect(readErrStore.getState().selectedTurretId).toBe('ridgebreaker');
    expect(readErrStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    const reloadedReadErr = loadMetaSave(readErrBacking, { readOnly: true });
    expect(reloadedReadErr.status).toBe('ok');
    expect(reloadedReadErr.data.ash).toBe(earnedAsh);
    expect(reloadedReadErr.data.selectedTurretId).toBe('ridgebreaker');

    // 2. Same stale-.bak protection when a queued pendingMutation exists on top of lastSyncedState!
    let blockAll = true;
    const flakyQueued: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockAll) {
          throw new DOMException('Full quota exceeded', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };
    // Restore valid primary with earnedAsh=67 and stale .bak with ash=20
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: earnedAsh,
        totalAshEarned: store.getState().totalAshEarned,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        stats: store.getState().stats,
      }),
    );
    const staleBakPayload = migrateAndSanitizeMetaSave({
      ash: 20,
      totalAshEarned: 100,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    backing.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({ v: 2, checksum: computeMetaChecksum(staleBakPayload), payload: staleBakPayload }),
    );
    const queuedStore = new MetaProgressionStore(flakyQueued);
    expect(queuedStore.getState().ash).toBe(earnedAsh);
    queuedStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 queued in pendingMutations
    const expectedQueuedAsh = earnedAsh + 20;
    expect(queuedStore.getState().ash).toBe(expectedQueuedAsh);
    // Primary corrupts -> syncExternalStorage replays pendingMutations against base; base MUST preserve earnedAsh!
    backing.setItem(META_SAVE_KEY, '{"broken-queued');
    queuedStore.syncFromStorage();
    expect(queuedStore.getState().ash).toBe(expectedQueuedAsh);
    expect(queuedStore.getState().selectedTurretId).toBe('ridgebreaker');
    blockAll = false;
    queuedStore.syncFromStorage();
    expect(queuedStore.getLastSaveResult().ok).toBe(true);
    expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(expectedQueuedAsh);

    // 3. Negative guard: genuine Tab B spend in .bak (new bonus Lv.1, lower ash) IS still respected (zero Ash duplication)!
    const tabBSpendPayload = migrateAndSanitizeMetaSave({
      ash: expectedQueuedAsh - 20,
      totalAshEarned: queuedStore.getState().totalAshEarned,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      stats: queuedStore.getState().stats,
    });
    backing.setItem(META_SAVE_KEY, '{"broken-tab-b-spend');
    backing.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({ v: 2, checksum: computeMetaChecksum(tabBSpendPayload), payload: tabBSpendPayload }),
    );
    expect(queuedStore.syncFromStorage()).toBe(true);
    expect(queuedStore.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(queuedStore.getState().ash).toBe(expectedQueuedAsh - 20);

    // 4. False-green guard (store.ts:1280-1287): pendingMutation replaying to empty against !externalHealthy
    //    (corrupt primary + valid .bak with same purchase) MUST NOT flip lastSaveResult.ok to true!
    const fgBacking = createMemoryStorage();
    saveMetaSave(fgBacking, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
    let blockFg = false;
    const fgStorage: StorageLike = {
      getItem: (k) => fgBacking.getItem(k),
      setItem: (k, v) => {
        if (blockFg) {
          throw new DOMException('Quota full', 'QuotaExceededError');
        }
        fgBacking.setItem(k, v);
      },
      removeItem: (k) => fgBacking.removeItem(k),
    };
    const fgStore = new MetaProgressionStore(fgStorage);
    blockFg = true;
    expect(fgStore.purchaseBonus('hull_reinforce').ok).toBe(true); // queued in pendingMutations
    expect(fgStore.getLastSaveResult().ok).toBe(false);
    // External disk has corrupt primary + .bak that already includes hull_reinforce Lv.1 -> replayed.remaining becomes []!
    const extBakBought = migrateAndSanitizeMetaSave({
      ash: 80,
      totalAshEarned: 100,
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
    });
    fgBacking.setItem(META_SAVE_KEY, '{"corrupt-fg');
    fgBacking.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({ v: 2, checksum: computeMetaChecksum(extBakBought), payload: extBakBought }),
    );
    fgStore.syncFromStorage();
    expect(fgStore.getLastSaveResult().ok).toBe(false); // MUST NOT falsely flip ok:true while primary is still corrupt!
  });

  it('Wave-13 BUG-1.1 [P1]: clearedFutureConflict never reports false-green ok:true over !externalHealthy disk (recovered_from_backup / migrated / desynced .bak) and heals disk once writable', () => {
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
    const makeV2Raw = (overrides: Parameters<typeof migrateAndSanitizeMetaSave>[0]): string =>
      JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave(overrides)));

    // 1. Idle (pendingMutations === 0): v3 conflict -> corrupt primary + valid non-stale v2 .bak under QuotaExceededError
    //    MUST NOT flip lastSaveResult.ok to true while disk is unhealed; once quota clears, heals BOTH keys -> ok:true!
    const backingIdle = createMemoryStorage();
    saveMetaSave(backingIdle, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
    let blockIdle = false;
    const idleStorage: StorageLike = {
      getItem: (k) => backingIdle.getItem(k),
      setItem: (k, v) => {
        if (blockIdle) {
          throw new DOMException('Quota full during future-clear heal', 'QuotaExceededError');
        }
        backingIdle.setItem(k, v);
      },
      removeItem: (k) => backingIdle.removeItem(k),
    };
    const idleStore = new MetaProgressionStore(idleStorage);
    const v3Raw = makeV3Raw(400);
    backingIdle.setItem(META_SAVE_KEY, v3Raw);
    backingIdle.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    expect(idleStore.syncFromStorage()).toBe(false);
    expect(idleStore.getLastSaveResult().ok).toBe(false);
    expect(idleStore.getLastSaveResult().error).toContain('future_version_conflict');

    // Disk switches from v3 to corrupt primary + non-stale v2 .bak (recovered_from_backup, externalHealthy=false)
    backingIdle.setItem(META_SAVE_KEY, '{"corrupt-after-v3');
    backingIdle.setItem(
      META_SAVE_BACKUP_KEY,
      makeV2Raw({ ash: 180, totalAshEarned: 180, stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 90 } }),
    );
    blockIdle = true;
    expect(idleStore.syncFromStorage()).toBe(true);
    expect(idleStore.getState().ash).toBe(180);
    expect(idleStore.getLastSaveResult().ok).toBe(false);
    expect(idleStore.getLastSaveResult().error).toContain('QuotaExceededError');

    // Once quota clears, next syncFromStorage() retries pendingStorageHeal and mirrors BOTH primary & .bak cleanly!
    blockIdle = false;
    expect(idleStore.syncFromStorage()).toBe(false);
    expect(idleStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(backingIdle.getItem(META_SAVE_BACKUP_KEY)).toBe(backingIdle.getItem(META_SAVE_KEY));
    expect(loadMetaSave(backingIdle, { readOnly: true }).status).toBe('ok');
    expect(loadMetaSave(backingIdle, { readOnly: true }).data.ash).toBe(180);

    // 2. Idle (pendingMutations === 0): v3 conflict -> valid v2 primary + missing .bak (status='ok', externalHealthy=false)
    //    AND v3 conflict -> un-migrated v1 primary (status='migrated', externalHealthy=false) both heal disk before ok:true!
    const backingDesync = createMemoryStorage();
    saveMetaSave(backingDesync, migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 }));
    const desyncStore = new MetaProgressionStore(backingDesync);
    backingDesync.setItem(META_SAVE_KEY, v3Raw);
    backingDesync.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    expect(desyncStore.syncFromStorage()).toBe(false);
    expect(desyncStore.getLastSaveResult().error).toContain('future_version_conflict');

    // v2 primary only (.bak missing -> !externalHealthy)
    backingDesync.setItem(META_SAVE_KEY, makeV2Raw({ ash: 90, totalAshEarned: 90 }));
    backingDesync.removeItem(META_SAVE_BACKUP_KEY);
    expect(desyncStore.syncFromStorage()).toBe(true);
    expect(desyncStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(backingDesync.getItem(META_SAVE_BACKUP_KEY)).toBe(backingDesync.getItem(META_SAVE_KEY));

    // v3 conflict again -> un-migrated v1 primary (.bak missing -> status='migrated', !externalHealthy)
    backingDesync.setItem(META_SAVE_KEY, v3Raw);
    backingDesync.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    expect(desyncStore.syncFromStorage()).toBe(false);
    expect(desyncStore.getLastSaveResult().error).toContain('future_version_conflict');
    const v1Payload = {
      schemaVersion: 1,
      ash: 140,
      totalAshEarned: 140,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      unlockedCardIds: [],
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      runsPlayed: 2,
      bestTide: 6,
      bestScore: 900,
    };
    backingDesync.setItem(
      META_SAVE_KEY,
      JSON.stringify({ v: 1, checksum: computeMetaChecksum(v1Payload), payload: v1Payload }),
    );
    backingDesync.removeItem(META_SAVE_BACKUP_KEY);
    expect(desyncStore.syncFromStorage()).toBe(true);
    expect(desyncStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(backingDesync.getItem(META_SAVE_BACKUP_KEY)).toBe(backingDesync.getItem(META_SAVE_KEY));
    expect(loadMetaSave(backingDesync, { readOnly: true }).status).toBe('ok');

    // 3. Queued pendingMutations replaying to remaining === [] after future_version_conflict -> !externalHealthy
    //    MUST NOT falsely report ok:true when disk is corrupt primary + .bak (quota blocked), then heals once quota clears!
    const backingQueued = createMemoryStorage();
    saveMetaSave(backingQueued, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
    let blockQueued = false;
    const queuedStorage: StorageLike = {
      getItem: (k) => backingQueued.getItem(k),
      setItem: (k, v) => {
        if (blockQueued) {
          throw new DOMException('Quota full on queued future-clear heal', 'QuotaExceededError');
        }
        backingQueued.setItem(k, v);
      },
      removeItem: (k) => backingQueued.removeItem(k),
    };
    const queuedStore = new MetaProgressionStore(queuedStorage);
    backingQueued.setItem(META_SAVE_KEY, v3Raw);
    backingQueued.setItem(META_SAVE_BACKUP_KEY, v3Raw);
    expect(queuedStore.syncFromStorage()).toBe(false);
    expect(queuedStore.purchaseBonus('hull_reinforce').ok).toBe(true); // queued in pendingMutations
    expect(queuedStore.getLastSaveResult().error).toContain('future_version_conflict');

    // External disk switches to corrupt primary + .bak that already includes hull_reinforce Lv.1 -> replayed.remaining = []!
    backingQueued.setItem(META_SAVE_KEY, '{"corrupt-queued-after-v3');
    backingQueued.setItem(
      META_SAVE_BACKUP_KEY,
      makeV2Raw({
        ash: 80,
        totalAshEarned: 100,
        bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      }),
    );
    blockQueued = true;
    queuedStore.syncFromStorage();
    expect(queuedStore.getLastSaveResult().ok).toBe(false);
    expect(queuedStore.getLastSaveResult().error).toContain('QuotaExceededError');

    blockQueued = false;
    queuedStore.syncFromStorage();
    expect(queuedStore.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(loadMetaSave(backingQueued, { readOnly: true }).status).toBe('ok');
    expect(loadMetaSave(backingQueued, { readOnly: true }).data.bonusLevels.hull_reinforce).toBe(1);
  });

  it('Wave-13 BUG-1.2 [P1]: isStrictlyStaleBackupSnapshot tracks monotonic onboarding progress so corrupt primary after .bak-only quota failure heals disk and preserves onboarding on reload', () => {
    const makeV2Raw = (overrides: Parameters<typeof migrateAndSanitizeMetaSave>[0]): string =>
      JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave(overrides)));

    // 1. Fresh player completes onboarding while .bak fails quota (primary has completed=true, .bak stays all false).
    //    Then primary corrupts -> syncFromStorage() MUST recognize .bak as strictly stale and heal disk so reload keeps onboarding!
    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 0,
        totalAshEarned: 0,
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    let blockBak = true;
    const flakyStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockBak && k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Onboarding backup quota exceeded', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };
    const store = new MetaProgressionStore(flakyStorage);
    store.markOnboardingProgress({ aimed: true, shiftedThrottle: true, pickedCard: true, completed: true });
    expect(store.getState().onboarding.completed).toBe(true);
    expect(store.getLastSaveResult().primarySaved).toBe(true);
    expect(store.getLastSaveResult().backupSaved).toBe(false);

    // Primary corrupts while .bak still has onboarding all false -> syncFromStorage() MUST heal primary even while .bak quota blocked!
    backing.setItem(META_SAVE_KEY, '{"corrupt-onboarding-primary');
    expect(store.syncFromStorage()).toBe(false);
    expect(store.getState().onboarding.completed).toBe(true);
    const reloadedWhileBakBlocked = loadMetaSave(backing, { readOnly: true });
    expect(reloadedWhileBakBlocked.status).toBe('ok');
    expect(reloadedWhileBakBlocked.data.onboarding.completed).toBe(true);
    expect(reloadedWhileBakBlocked.data.onboarding.aimed).toBe(true);

    // Once quota clears and primary corrupts again, BOTH primary & .bak heal with onboarding.completed=true!
    blockBak = false;
    backing.setItem(META_SAVE_KEY, '{"corrupt-onboarding-primary-2');
    expect(store.syncFromStorage()).toBe(false);
    expect(store.getLastSaveResult()).toEqual({
      ok: true,
      primarySaved: true,
      backupSaved: true,
    });
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));
    expect(loadMetaSave(backing, { readOnly: true }).data.onboarding.completed).toBe(true);

    // 2. Partial single-step onboarding (aimed=true only) also triggers stale-.bak heal on corrupt primary!
    const backingStep = createMemoryStorage();
    saveMetaSave(
      backingStep,
      migrateAndSanitizeMetaSave({
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    let blockStepBak = true;
    const stepStorage: StorageLike = {
      getItem: (k) => backingStep.getItem(k),
      setItem: (k, v) => {
        if (blockStepBak && k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Step backup quota exceeded', 'QuotaExceededError');
        }
        backingStep.setItem(k, v);
      },
      removeItem: (k) => backingStep.removeItem(k),
    };
    const stepStore = new MetaProgressionStore(stepStorage);
    stepStore.markOnboardingProgress({ aimed: true });
    blockStepBak = false;
    backingStep.setItem(META_SAVE_KEY, '{"corrupt-step-primary');
    expect(stepStore.syncFromStorage()).toBe(false);
    expect(loadMetaSave(backingStep, { readOnly: true }).status).toBe('ok');
    expect(loadMetaSave(backingStep, { readOnly: true }).data.onboarding.aimed).toBe(true);

    // 3. Negative guard: Tab B completes onboarding & spends Ash in .bak (while Tab A had aimed=false and higher unspent Ash);
    //    .bak MUST NOT be classified as strictly stale -> Tab B's spend & onboarding completion are both preserved!
    const backingNeg = createMemoryStorage();
    saveMetaSave(
      backingNeg,
      migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    const negStore = new MetaProgressionStore(backingNeg);
    backingNeg.setItem(META_SAVE_KEY, '{"corrupt-neg');
    backingNeg.setItem(
      META_SAVE_BACKUP_KEY,
      makeV2Raw({
        ash: 80,
        totalAshEarned: 100,
        bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
    );
    expect(negStore.syncFromStorage()).toBe(true);
    expect(negStore.getState().ash).toBe(80);
    expect(negStore.getState().onboarding.completed).toBe(true);
    expect(negStore.getState().bonusLevels.hull_reinforce).toBe(1);
  });

  it('Wave-15A BUG-A1 [P1]: recoverFromReadError preserves verified in-memory ash & selectedTurretId when both keys corrupt (missing/stale/tampered ash), while rescuing strictly newer salvage', () => {
    // 1. Verified primary loaded at boot while .bak throws SecurityError -> both keys corrupt with missing ash ({ runsCompleted: 1 })
    const backingMissing = createMemoryStorage();
    saveMetaSave(
      backingMissing,
      migrateAndSanitizeMetaSave({
        ash: 500,
        totalAshEarned: 500,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        stats: { runsCompleted: 10, victories: 2, bestTide: 15, totalKills: 300 },
      }),
    );
    let blockBakRead = true;
    const storageMissing: StorageLike = {
      getItem: (k) => {
        if (blockBakRead && k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Transient backup SecurityError', 'SecurityError');
        }
        return backingMissing.getItem(k);
      },
      setItem: (k, v) => backingMissing.setItem(k, v),
      removeItem: (k) => backingMissing.removeItem(k),
    };
    const storeMissing = new MetaProgressionStore(storageMissing);
    expect(storeMissing.getLoadStatus()).toBe('ok');
    expect(storeMissing.getState().ash).toBe(500);
    expect(storeMissing.getState().selectedTurretId).toBe('ridgebreaker');
    expect(storeMissing.getLastSaveResult().ok).toBe(false);

    // Both primary & .bak become corrupted (.bak lacks valid ash field) -> read error clears -> syncFromStorage()!
    backingMissing.setItem(META_SAVE_KEY, '{bad-primary');
    backingMissing.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({ v: 2, checksum: '00000000', payload: { runsCompleted: 1 } }),
    );
    blockBakRead = false;
    storeMissing.syncFromStorage();
    expect(storeMissing.getState().ash).toBe(500);
    expect(storeMissing.getState().selectedTurretId).toBe('ridgebreaker');
    expect(storeMissing.getLastSaveResult().ok).toBe(true);
    const reloadedMissing = loadMetaSave(backingMissing, { readOnly: true });
    expect(reloadedMissing.status).toBe('ok');
    expect(reloadedMissing.data.ash).toBe(500);
    expect(reloadedMissing.data.selectedTurretId).toBe('ridgebreaker');

    // 2. Verified boot save + corrupted stale .bak (ash: 20, runs: 1) + queued settleRun -> preserves verified 500 + new run Ash!
    const backingStale = createMemoryStorage();
    saveMetaSave(
      backingStale,
      migrateAndSanitizeMetaSave({
        ash: 500,
        totalAshEarned: 500,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        stats: { runsCompleted: 10, victories: 2, bestTide: 15, totalKills: 300 },
      }),
    );
    let blockStaleRead = true;
    const storageStale: StorageLike = {
      getItem: (k) => {
        if (blockStaleRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Transient future key read error', 'SecurityError');
        }
        return backingStale.getItem(k);
      },
      setItem: (k, v) => backingStale.setItem(k, v),
      removeItem: (k) => backingStale.removeItem(k),
    };
    const storeStale = new MetaProgressionStore(storageStale);
    storeStale.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 }); // +20 queued -> 520
    expect(storeStale.getState().ash).toBe(520);
    backingStale.setItem(META_SAVE_KEY, '{bad-primary-2');
    backingStale.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({
        v: 2,
        checksum: 'bad00001',
        payload: { schemaVersion: 2, ash: 20, totalAshEarned: 20, selectedTurretId: 'ashrain', stats: { runsCompleted: 1, victories: 0, bestTide: 2, totalKills: 10 } },
      }),
    );
    blockStaleRead = false;
    storeStale.syncFromStorage();
    expect(storeStale.getState().ash).toBe(520);
    expect(storeStale.getState().selectedTurretId).toBe('ridgebreaker');
    expect(loadMetaSave(backingStale, { readOnly: true }).data.ash).toBe(520);

    // 3. Strictly newer corrupted salvage (Tab B played 9 runs -> ash:450, runs:10) over verified older boot save (ash:50, runs:1) IS rescued!
    const backingNewer = createMemoryStorage();
    saveMetaSave(
      backingNewer,
      migrateAndSanitizeMetaSave({
        ash: 50,
        totalAshEarned: 50,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        stats: { runsCompleted: 1, victories: 0, bestTide: 3, totalKills: 20 },
      }),
    );
    let blockNewerRead = true;
    const storageNewer: StorageLike = {
      getItem: (k) => {
        if (blockNewerRead && k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Transient backup SecurityError', 'SecurityError');
        }
        return backingNewer.getItem(k);
      },
      setItem: (k, v) => backingNewer.setItem(k, v),
      removeItem: (k) => backingNewer.removeItem(k),
    };
    const storeNewer = new MetaProgressionStore(storageNewer);
    backingNewer.setItem(META_SAVE_KEY, '{bad-primary-3');
    backingNewer.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({
        v: 2,
        checksum: 'bad00002',
        payload: {
          schemaVersion: 2,
          ash: 450,
          totalAshEarned: 500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          stats: { runsCompleted: 10, victories: 2, bestTide: 15, totalKills: 300 },
        },
      }),
    );
    blockNewerRead = false;
    storeNewer.syncFromStorage();
    expect(storeNewer.getState().ash).toBe(450);
    expect(storeNewer.getState().selectedTurretId).toBe('ridgebreaker');
    expect(loadMetaSave(backingNewer, { readOnly: true }).data.ash).toBe(450);
  });

  it('Wave-15A BUG-A2 [P1]: mixed envelopes (v:1 or v:2 wrapping payload.schemaVersion > 2) trigger future-schema protection, block cross-tab overwrite, and archive verbatim to future.bak', () => {
    const futurePayload = {
      ...migrateAndSanitizeMetaSave({
        ash: 500,
        totalAshEarned: 500,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
      }),
      schemaVersion: 3,
      futureRelics: ['ash-orb'],
    };
    const checksum = computeMetaChecksum(futurePayload);
    const mixedV1Raw = JSON.stringify({ v: 1, checksum, payload: futurePayload });
    const mixedV2Raw = JSON.stringify({ v: 2, checksum, payload: futurePayload });

    // 1. Boot with mixed v1 envelope wrapping schemaVersion: 3 -> MUST NOT downgrade or overwrite primary!
    const stBootV1 = createMemoryStorage({ [META_SAVE_KEY]: mixedV1Raw });
    const loadedV1 = loadMetaSave(stBootV1);
    expect(loadedV1.status).toBe('ok');
    expect(loadedV1.sourceVersion).toBe(3);
    expect(loadedV1.data.ash).toBe(500);
    expect(stBootV1.getItem(META_SAVE_KEY)).toBe(mixedV1Raw);
    expect(stBootV1.getItem(META_SAVE_BACKUP_KEY)).toBe(mixedV1Raw);

    // Writing a v2 save over mixed v1 future save MUST archive mixedV1Raw verbatim to META_SAVE_FUTURE_BACKUP_KEY!
    const saveOverV1 = saveMetaSave(stBootV1, migrateAndSanitizeMetaSave({ ash: 520, totalAshEarned: 520 }));
    expect(saveOverV1.ok).toBe(true);
    expect(stBootV1.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(mixedV1Raw);

    // 2. Boot with corrupted primary + mixed v2 .bak wrapping schemaVersion: 3 -> restores raw .bak verbatim (no v2 downgrade)!
    const stBakV2 = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: mixedV2Raw,
    });
    const loadedBakV2 = loadMetaSave(stBakV2);
    expect(loadedBakV2.status).toBe('recovered_from_backup');
    expect(loadedBakV2.sourceVersion).toBe(3);
    expect(stBakV2.getItem(META_SAVE_KEY)).toBe(mixedV2Raw);
    expect(stBakV2.getItem(META_SAVE_BACKUP_KEY)).toBe(mixedV2Raw);

    // 3. Cross-tab sync: Tab A on v2 sees mixed v2 (schemaVersion: 3) in primary OR .bak -> enters future_version_conflict & blocks writes!
    const stCross = createMemoryStorage();
    saveMetaSave(stCross, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
    const tabA = new MetaProgressionStore(stCross);
    stCross.setItem(META_SAVE_KEY, mixedV2Raw);
    stCross.setItem(META_SAVE_BACKUP_KEY, mixedV2Raw);
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().error).toContain('future_version_conflict: schema v3');
    tabA.settleRun({ outcome: 'defeat', finalTide: 4, kills: 100 });
    expect(stCross.getItem(META_SAVE_KEY)).toBe(mixedV2Raw); // verbatim preserved!

    // Also test .bak-only mixed v1 (primary corrupted) -> still triggers future_version_conflict!
    stCross.setItem(META_SAVE_KEY, '{corrupt');
    stCross.setItem(META_SAVE_BACKUP_KEY, mixedV1Raw);
    expect(tabA.syncFromStorage()).toBe(false);
    expect(tabA.getLastSaveResult().ok).toBe(false);
    expect(tabA.getLastSaveResult().error).toContain('future_version_conflict: schema v3');
  });

  it('Wave-15A BUG-A3 [P1]: salvageCorruptedMetaSavePair takes ash & selectedTurretId from strictly newer corrupted .bak even when corrupted primary has minimal progress, without duplicating spent Ash', () => {
    // 1. Corrupted stale primary (runs=1, ash=25, ashrain) + strictly newer corrupted .bak (runs=10, ash=450, ridgebreaker)
    const stalePrimary = JSON.stringify({
      v: 2,
      checksum: 'bad1',
      payload: {
        schemaVersion: 2,
        ash: 25,
        totalAshEarned: 25,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { runsCompleted: 1, victories: 0, bestTide: 2, totalKills: 12 },
      },
    });
    const newerBackup = JSON.stringify({
      v: 2,
      checksum: 'bad2',
      payload: {
        schemaVersion: 2,
        ash: 450,
        totalAshEarned: 500,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 10, victories: 2, bestTide: 15, totalKills: 300 },
      },
    });
    const stNewerBak = createMemoryStorage({
      [META_SAVE_KEY]: stalePrimary,
      [META_SAVE_BACKUP_KEY]: newerBackup,
    });
    const loaded = loadMetaSave(stNewerBak);
    expect(loaded.status).toBe('repaired_corrupt');
    expect(loaded.data.ash).toBe(450);
    expect(loaded.data.totalAshEarned).toBe(500);
    expect(loaded.data.selectedTurretId).toBe('ridgebreaker');
    expect(loaded.data.stats.runsCompleted).toBe(10);
    expect(loadMetaSave(stNewerBak, { readOnly: true }).data.ash).toBe(450);

    // 2. Negative guard: corrupted primary spent Ash (ash=20, ridgebreaker unlocked) + older corrupted .bak (ash=100, ashrain only)
    //    MUST keep primary's spent ash=20 & selectedTurretId='ridgebreaker' (zero free Ash duplication)!
    const spentPrimary = JSON.stringify({
      v: 2,
      checksum: 'bad3',
      payload: {
        schemaVersion: 2,
        ash: 20,
        totalAshEarned: 100,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 3, victories: 0, bestTide: 6, totalKills: 90 },
      },
    });
    const olderUnspentBackup = JSON.stringify({
      v: 2,
      checksum: 'bad4',
      payload: {
        schemaVersion: 2,
        ash: 100,
        totalAshEarned: 100,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { runsCompleted: 3, victories: 0, bestTide: 6, totalKills: 90 },
      },
    });
    const stSpent = createMemoryStorage({
      [META_SAVE_KEY]: spentPrimary,
      [META_SAVE_BACKUP_KEY]: olderUnspentBackup,
    });
    const loadedSpent = loadMetaSave(stSpent);
    expect(loadedSpent.status).toBe('repaired_corrupt');
    expect(loadedSpent.data.ash).toBe(20);
    expect(loadedSpent.data.selectedTurretId).toBe('ridgebreaker');

    // 3. [Batch 15A R1 P1-2] Corrupted .bak missing onboarding (synthesizing completed=true from hasProgress)
    //    MUST NOT trigger primaryStrictlyStale to revert primary's selectedTurretId when primary has onboarding.completed=false!
    const primaryExplicitNotDone = JSON.stringify({
      v: 2,
      checksum: 'bad5',
      payload: {
        schemaVersion: 2,
        ash: 100,
        totalAshEarned: 100,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 4, victories: 0, bestTide: 8, totalKills: 120 },
        onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: true },
      },
    });
    const backupMissingOnboarding = JSON.stringify({
      v: 2,
      checksum: 'bad6',
      payload: {
        schemaVersion: 2,
        ash: 100,
        totalAshEarned: 100,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 4, victories: 0, bestTide: 8, totalKills: 120 },
      },
    });
    const stSynth = createMemoryStorage({
      [META_SAVE_KEY]: primaryExplicitNotDone,
      [META_SAVE_BACKUP_KEY]: backupMissingOnboarding,
    });
    const loadedSynth = loadMetaSave(stSynth);
    expect(loadedSynth.status).toBe('repaired_corrupt');
    expect(loadedSynth.data.ash).toBe(100);
    expect(loadedSynth.data.selectedTurretId).toBe('ridgebreaker');
  });

  it('Wave-15A Red-Team R1 [P1-1 / P1-2 / Coverage]: repaired_corrupt boot rescues .bak ash, equal-progress tampered ash:0 preserves verified ash, and synthesized onboarding never wipes verified ash', () => {
    // 1. [Coverage] Verified boot save (ash=500, runs=10, ridgebreaker) + equal-progress corrupted .bak with tampered ash=0, ashrain
    //    exercises hadVerifiedBootState && !salvagedStrictlyNewer -> preserves 500 & ridgebreaker!
    const backingTamper = createMemoryStorage();
    saveMetaSave(
      backingTamper,
      migrateAndSanitizeMetaSave({
        ash: 500,
        totalAshEarned: 500,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        stats: { runsCompleted: 10, victories: 2, bestTide: 15, totalKills: 300 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
    );
    let blockTamperBak = true;
    const tamperStorage: StorageLike = {
      getItem: (k) => {
        if (blockTamperBak && k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Transient SecurityError', 'SecurityError');
        }
        return backingTamper.getItem(k);
      },
      setItem: (k, v) => backingTamper.setItem(k, v),
      removeItem: (k) => backingTamper.removeItem(k),
    };
    const tamperStore = new MetaProgressionStore(tamperStorage);
    backingTamper.setItem(META_SAVE_KEY, '{corrupt-primary-tamper');
    backingTamper.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({
        v: 2,
        checksum: 'bad-tamper',
        payload: {
          schemaVersion: 2,
          ash: 0,
          totalAshEarned: 500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ashrain',
          stats: { runsCompleted: 10, victories: 2, bestTide: 15, totalKills: 300 },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        },
      }),
    );
    blockTamperBak = false;
    tamperStore.syncFromStorage();
    expect(tamperStore.getState().ash).toBe(500);
    expect(tamperStore.getState().selectedTurretId).toBe('ridgebreaker');
    expect(loadMetaSave(backingTamper, { readOnly: true }).data.ash).toBe(500);

    // 2. [P1-1] Boot repaired_corrupt (corrupted primary missing ash/turret + .bak SecurityError) -> once SecurityError clears,
    //    equal-progress corrupted .bak with valid ash=420 & ridgebreaker MUST NOT be wiped by boot's fabricated 0/ashrain!
    const backingRepaired = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad-pri-rep',
        payload: {
          totalAshEarned: 500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 150 },
        },
      }),
      [META_SAVE_BACKUP_KEY]: JSON.stringify({
        v: 2,
        checksum: 'bad-bak-rep',
        payload: {
          ash: 420,
          totalAshEarned: 500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 150 },
        },
      }),
    });
    let blockRepairedBak = true;
    const repairedStorage: StorageLike = {
      getItem: (k) => {
        if (blockRepairedBak && k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Transient SecurityError on .bak', 'SecurityError');
        }
        return backingRepaired.getItem(k);
      },
      setItem: (k, v) => backingRepaired.setItem(k, v),
      removeItem: (k) => backingRepaired.removeItem(k),
    };
    const repairedStore = new MetaProgressionStore(repairedStorage);
    expect(repairedStore.getLoadStatus()).toBe('repaired_corrupt');
    expect(repairedStore.getState().ash).toBe(0);
    blockRepairedBak = false;
    repairedStore.syncFromStorage();
    expect(repairedStore.getState().ash).toBe(420);
    expect(repairedStore.getState().selectedTurretId).toBe('ridgebreaker');
    expect(loadMetaSave(backingRepaired, { readOnly: true }).data.ash).toBe(420);
    expect(loadMetaSave(backingRepaired, { readOnly: true }).data.selectedTurretId).toBe('ridgebreaker');

    // 3. [P1-2] Verified boot save with onboarding.completed=false + equal-progress corrupted .bak missing onboarding & ash=0
    //    MUST NOT treat synthesized onboarding.completed=true as strictly newer or wipe verified ash=500!
    const backingSynthOnb = createMemoryStorage();
    saveMetaSave(
      backingSynthOnb,
      migrateAndSanitizeMetaSave({
        ash: 500,
        totalAshEarned: 500,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        stats: { runsCompleted: 5, victories: 0, bestTide: 4, totalKills: 50 },
        onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: true },
      }),
    );
    let blockSynthBak = true;
    const synthStorage: StorageLike = {
      getItem: (k) => {
        if (blockSynthBak && k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Transient SecurityError on .bak', 'SecurityError');
        }
        return backingSynthOnb.getItem(k);
      },
      setItem: (k, v) => backingSynthOnb.setItem(k, v),
      removeItem: (k) => backingSynthOnb.removeItem(k),
    };
    const synthStore = new MetaProgressionStore(synthStorage);
    expect(synthStore.getLoadStatus()).toBe('ok');
    backingSynthOnb.setItem(META_SAVE_KEY, '{corrupt-primary-synth');
    backingSynthOnb.setItem(
      META_SAVE_BACKUP_KEY,
      JSON.stringify({
        v: 2,
        checksum: 'bad-bak-synth',
        payload: {
          schemaVersion: 2,
          ash: 0,
          totalAshEarned: 500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ashrain',
          stats: { runsCompleted: 5, victories: 0, bestTide: 4, totalKills: 50 },
        },
      }),
    );
    blockSynthBak = false;
    synthStore.syncFromStorage();
    expect(synthStore.getState().ash).toBe(500);
    expect(synthStore.getState().selectedTurretId).toBe('ridgebreaker');
    expect(loadMetaSave(backingSynthOnb, { readOnly: true }).data.ash).toBe(500);
  });

  it('R54-D3 [P1]: salvageCorruptedMetaSavePair prevents Ash duplication and turret rollback when corrupted primary is pre-purchase older save and corrupted .bak is post-purchase newer save (boot + recoverFromReadError)', () => {
    const prePurchaseCorruptPrimary = JSON.stringify({
      v: 2,
      checksum: 'bad_pre_purchase_primary',
      payload: {
        schemaVersion: 2,
        ash: 250,
        totalAshEarned: 250,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 120 },
      },
    });
    const postPurchaseCorruptBackup = JSON.stringify({
      v: 2,
      checksum: 'bad_post_purchase_backup',
      payload: {
        schemaVersion: 2,
        ash: 150, // 250 - 80 (ridgebreaker) - 20 (hull_reinforce Lv.1)
        totalAshEarned: 250,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        bonusLevels: { hull_reinforce: 1 },
        stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 120 },
      },
    });

    // 1. Boot loadMetaSave: must adopt post-purchase .bak ash (150, NOT 250) and selectedTurretId ('ridgebreaker', NOT 'ashrain')
    const bootStorage = createMemoryStorage({
      [META_SAVE_KEY]: prePurchaseCorruptPrimary,
      [META_SAVE_BACKUP_KEY]: postPurchaseCorruptBackup,
    });
    const loaded = loadMetaSave(bootStorage);
    expect(loaded.status).toBe('repaired_corrupt');
    expect(loaded.data.ash).toBe(150);
    expect(loaded.data.totalAshEarned).toBe(250);
    expect(loaded.data.selectedTurretId).toBe('ridgebreaker');
    expect(loaded.data.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(loaded.data.bonusLevels.hull_reinforce).toBe(1);
    const healedBoot = loadMetaSave(bootStorage, { readOnly: true });
    expect(healedBoot.status).toBe('ok');
    expect(healedBoot.data.ash).toBe(150);
    expect(healedBoot.data.selectedTurretId).toBe('ridgebreaker');

    // 2. MetaProgressionStore.recoverFromReadError (full boot readError cleared on syncFromStorage)
    const backingFullErr = createMemoryStorage({
      [META_SAVE_KEY]: prePurchaseCorruptPrimary,
      [META_SAVE_BACKUP_KEY]: postPurchaseCorruptBackup,
    });
    let blockFullErr = true;
    const fullErrStorage: StorageLike = {
      getItem: (key) => {
        if (blockFullErr) {
          throw new DOMException('Transient boot read error', 'SecurityError');
        }
        return backingFullErr.getItem(key);
      },
      setItem: (key, value) => backingFullErr.setItem(key, value),
      removeItem: (key) => backingFullErr.removeItem(key),
    };
    const fullErrStore = new MetaProgressionStore(fullErrStorage);
    expect(fullErrStore.getLastSaveResult().ok).toBe(false);
    expect(fullErrStore.getState().ash).toBe(0);

    blockFullErr = false;
    expect(fullErrStore.syncFromStorage()).toBe(true);
    expect(fullErrStore.getState().ash).toBe(150);
    expect(fullErrStore.getState().totalAshEarned).toBe(250);
    expect(fullErrStore.getState().selectedTurretId).toBe('ridgebreaker');
    expect(fullErrStore.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(fullErrStore.getState().bonusLevels.hull_reinforce).toBe(1);
    const healedFullErr = loadMetaSave(backingFullErr, { readOnly: true });
    expect(healedFullErr.status).toBe('ok');
    expect(healedFullErr.data.ash).toBe(150);
    expect(healedFullErr.data.selectedTurretId).toBe('ridgebreaker');

    // 3. MetaProgressionStore.recoverFromReadError (partial .bak-only boot readError cleared on syncFromStorage)
    const backingPartialErr = createMemoryStorage({
      [META_SAVE_KEY]: prePurchaseCorruptPrimary,
      [META_SAVE_BACKUP_KEY]: postPurchaseCorruptBackup,
    });
    let blockPartialBak = true;
    const partialErrStorage: StorageLike = {
      getItem: (key) => {
        if (blockPartialBak && key === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Transient .bak read error', 'SecurityError');
        }
        return backingPartialErr.getItem(key);
      },
      setItem: (key, value) => backingPartialErr.setItem(key, value),
      removeItem: (key) => backingPartialErr.removeItem(key),
    };
    const partialErrStore = new MetaProgressionStore(partialErrStorage);
    expect(partialErrStore.getLoadStatus()).toBe('repaired_corrupt');
    expect(partialErrStore.getState().ash).toBe(250);
    expect(partialErrStore.getState().selectedTurretId).toBe('ashrain');

    blockPartialBak = false;
    expect(partialErrStore.syncFromStorage()).toBe(true);
    expect(partialErrStore.getState().ash).toBe(150);
    expect(partialErrStore.getState().totalAshEarned).toBe(250);
    expect(partialErrStore.getState().selectedTurretId).toBe('ridgebreaker');
    expect(partialErrStore.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);
    expect(partialErrStore.getState().bonusLevels.hull_reinforce).toBe(1);
    const healedPartialErr = loadMetaSave(backingPartialErr, { readOnly: true });
    expect(healedPartialErr.status).toBe('ok');
    expect(healedPartialErr.data.ash).toBe(150);
    expect(healedPartialErr.data.selectedTurretId).toBe('ridgebreaker');

    // 4. Positive R1 coverage: pure meta-gated card spend (no turret/bonus change) and pure bonus spend (no turret change)
    const cardSpendBackup = JSON.stringify({
      v: 2,
      checksum: 'bad_card_spend_bak',
      payload: {
        schemaVersion: 2,
        ash: 185, // 250 - 65 (chassis-cold-bore-chamber)
        totalAshEarned: 250,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        unlockedCardIds: ['chassis-cold-bore-chamber'],
        stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 120 },
      },
    });
    const cardSpendLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: prePurchaseCorruptPrimary,
        [META_SAVE_BACKUP_KEY]: cardSpendBackup,
      }),
    );
    expect(cardSpendLoaded.data.ash).toBe(185);
    expect(cardSpendLoaded.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');

    const bonusOnlySpendBackup = JSON.stringify({
      v: 2,
      checksum: 'bad_bonus_spend_bak',
      payload: {
        schemaVersion: 2,
        ash: 230, // 250 - 20 (hull_reinforce Lv.1)
        totalAshEarned: 250,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        bonusLevels: { hull_reinforce: 1 },
        stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 120 },
      },
    });
    const bonusOnlyLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: prePurchaseCorruptPrimary,
        [META_SAVE_BACKUP_KEY]: bonusOnlySpendBackup,
      }),
    );
    expect(bonusOnlyLoaded.data.ash).toBe(230);
    expect(bonusOnlyLoaded.data.bonusLevels.hull_reinforce).toBe(1);

    // 5. Negative R1 P1-1 guards: zero new purchases in .bak MUST NEVER wipe higher primary.ash or revert selectedTurretId
    const basePrimary500 = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_500',
      payload: {
        schemaVersion: 2,
        ash: 500,
        totalAshEarned: 500,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 5, victories: 0, bestTide: 8, totalKills: 120 },
        onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: true },
      },
    });

    // 5a: Explicit onboarding.completed=true advance only + corrupted .bak ash=0
    const onbOnlyBak = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_onb0',
      payload: {
        schemaVersion: 2,
        ash: 0,
        totalAshEarned: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 5, victories: 0, bestTide: 8, totalKills: 120 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      },
    });
    const rOnbOnly = loadMetaSave(
      createMemoryStorage({ [META_SAVE_KEY]: basePrimary500, [META_SAVE_BACKUP_KEY]: onbOnlyBak }),
    );
    expect(rOnbOnly.data.ash).toBe(500);
    expect(rOnbOnly.data.selectedTurretId).toBe('ridgebreaker');

    // 5b: Stats/totalAshEarned advance only + corrupted .bak ash=0
    const statsOnlyBak = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_stats0',
      payload: {
        schemaVersion: 2,
        ash: 0,
        totalAshEarned: 520,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 6, victories: 0, bestTide: 9, totalKills: 140 },
        onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: true },
      },
    });
    const rStatsOnly = loadMetaSave(
      createMemoryStorage({ [META_SAVE_KEY]: basePrimary500, [META_SAVE_BACKUP_KEY]: statsOnlyBak }),
    );
    expect(rStatsOnly.data.ash).toBe(500);
    expect(rStatsOnly.data.selectedTurretId).toBe('ridgebreaker');

    // 5c: Garbage/unknown card ID only + corrupted .bak ash=0
    const garbageCardBak = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_garbage_card',
      payload: {
        schemaVersion: 2,
        ash: 0,
        totalAshEarned: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: ['corrupt-card-id'],
        stats: { runsCompleted: 5, victories: 0, bestTide: 8, totalKills: 120 },
        onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: true },
      },
    });
    const rGarbageCard = loadMetaSave(
      createMemoryStorage({ [META_SAVE_KEY]: basePrimary500, [META_SAVE_BACKUP_KEY]: garbageCardBak }),
    );
    expect(rGarbageCard.data.ash).toBe(500);
    expect(rGarbageCard.data.selectedTurretId).toBe('ridgebreaker');

    // 5d: Newer primary keeps identical unlocks+bonuses while losing totalAshEarned/stats vs older .bak
    const richBackupWithMawbore = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_rich_maw',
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
    const newerPrimaryLostStats = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_lost_stats',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'ashlance', 'mawbore'],
        bonusLevels: { hull_reinforce: 4, barrel_calibration: 3, cooling_manifold: 2, ash_salvage: 2 },
      },
    });
    const rLostStats = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: newerPrimaryLostStats,
        [META_SAVE_BACKUP_KEY]: richBackupWithMawbore,
      }),
    );
    expect(rLostStats.data.ash).toBe(500);
    expect(rLostStats.data.selectedTurretId).toBe('mawbore');

    // 6. Negative R1 P1-2 guards: truncated newer primary with contradictory selectedTurretId ('mawbore' not in primary unlocks, but in .bak)
    //    MUST preserve ash: 500 & selectedTurretId: 'mawbore' even when a single default monotonic field survives
    for (const extraField of [
      { unlockedTurretIds: ['ashrain'] },
      { bonusLevels: { hull_reinforce: 0 } },
    ] as const) {
      const truncatedPrimary = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_trunc_maw',
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'mawbore',
          ...extraField,
        },
      });
      const rTrunc = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: truncatedPrimary,
          [META_SAVE_BACKUP_KEY]: richBackupWithMawbore,
        }),
      );
      expect(rTrunc.data.ash).toBe(500);
      expect(rTrunc.data.selectedTurretId).toBe('mawbore');
    }
  });

  it('Wave-17 [AUDIT-1 & AUDIT-3]: divergent cross-tab merge persists to disk (surviving reload while readOnly stays 0-write) & corrupted/non-meta card IDs in stale primary cannot bypass R54-D3 anti-duplication', () => {
    // --- AUDIT-1: Cross-tab divergent monotonic merge MUST flush to storage so reload never drops local unlocks/stats ---
    const backing = createMemoryStorage();
    const tabA = new MetaProgressionStore(backing);
    tabA.settleRun({ outcome: 'victory', finalTide: 12, kills: 220 });
    expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(tabA.getState().unlockedTurretIds).toContain('ridgebreaker');
    expect(tabA.getState().stats.bestTide).toBe(12);

    // Tab B writes a valid divergent snapshot (hull_reinforce Lv.1, bestTide 5, NO ridgebreaker)
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 80,
        totalAshEarned: 100,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        bonusLevels: { hull_reinforce: 1 },
        stats: { runsCompleted: 1, victories: 0, bestTide: 5, totalKills: 60 },
      }),
    );

    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().unlockedTurretIds).toContain('ridgebreaker');
    expect(tabA.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(tabA.getState().stats.bestTide).toBe(12);

    // Reload from disk -> MUST retain BOTH Tab A's ridgebreaker/bestTide:12 AND Tab B's hull_reinforce:1!
    const reloaded = new MetaProgressionStore(backing);
    expect(reloaded.getState().unlockedTurretIds).toContain('ridgebreaker');
    expect(reloaded.getState().bonusLevels.hull_reinforce).toBe(1);
    expect(reloaded.getState().stats.bestTide).toBe(12);

    // Verify steady-state O(1) after divergent flush: 0 writes & 0 JSON.parse on next syncFromStorage()
    let spyWrites = 0;
    const spyAfter = {
      getItem: (k: string) => backing.getItem(k),
      setItem: (k: string, v: string) => {
        spyWrites += 1;
        backing.setItem(k, v);
      },
      removeItem: (k: string) => backing.removeItem(k),
    };
    const tabSteady = new MetaProgressionStore(spyAfter);
    spyWrites = 0;
    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      expect(tabSteady.syncFromStorage()).toBe(false);
      expect(spyWrites).toBe(0);
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      parseSpy.mockRestore();
    }

    // readOnly divergent sync still performs 0 disk writes
    let roWrites = 0;
    const roBacking = createMemoryStorage();
    saveMetaSave(
      roBacking,
      migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
      }),
    );
    const roStore = new MetaProgressionStore(
      {
        getItem: (k: string) => roBacking.getItem(k),
        setItem: (k: string, v: string) => {
          roWrites += 1;
          roBacking.setItem(k, v);
        },
        removeItem: (k: string) => roBacking.removeItem(k),
      },
      { readOnly: true },
    );
    saveMetaSave(
      roBacking,
      migrateAndSanitizeMetaSave({
        ash: 80,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain'],
        bonusLevels: { hull_reinforce: 1 },
      }),
    );
    roWrites = 0;
    expect(roStore.syncFromStorage()).toBe(true);
    expect(roWrites).toBe(0);

    // --- AUDIT-3: Corrupted/unknown extraCardSet string or non-meta canonical card in stale corrupted primary cannot bypass R54-D3 ---
    const nonMetaCanonicalCardId = 'chassis-charge-capacitor';
    expect(CARD_BY_ID[nonMetaCanonicalCardId]).toBeDefined();
    expect(STARTER_CARD_IDS.includes(nonMetaCanonicalCardId)).toBe(false);
    expect(META_GATED_CARD_IDS.has(nonMetaCanonicalCardId)).toBe(false);
    expect(META_CARD_UNLOCK_BY_ID[nonMetaCanonicalCardId]).toBeUndefined();
    for (const staleCards of [
      ['ballistics-trifurcate-pri', 'unknown_corrupt_card'],
      [nonMetaCanonicalCardId], // genuine non-meta canonical card absent from backup
    ]) {
      const corruptPrimaryWithArtifact = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_artifact',
        payload: {
          schemaVersion: 2,
          ash: 200,
          totalAshEarned: 200,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain'],
          unlockedCardIds: staleCards,
          stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 120 },
        },
      });
      const corruptBackupPostBuy = JSON.stringify({
        v: 2,
        checksum: 'bad_bak_post_buy',
        payload: {
          schemaVersion: 2,
          ash: 120, // 200 - 80 (ridgebreaker)
          totalAshEarned: 200,
          selectedTurretId: 'ridgebreaker',
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 120 },
        },
      });
      const salvaged = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: corruptPrimaryWithArtifact,
          [META_SAVE_BACKUP_KEY]: corruptBackupPostBuy,
        }),
      );
      expect(salvaged.status).toBe('repaired_corrupt');
      expect(salvaged.data.ash).toBe(120); // MUST NOT duplicate +80 Ash back to 200!
      expect(salvaged.data.selectedTurretId).toBe('ridgebreaker');
    }

    // --- Wave-17 R1 #1 [P1]: recoverFromReadError() metaGatedCardsOnly parity (Repro A & Repro B) ---
    for (const artifactCard of ['corrupt-card-id', nonMetaCanonicalCardId] as const) {
      // Repro A: verified primary at boot + transient backup SecurityError -> both keys corrupt with card artifact & ash:0 -> MUST keep verified ash:500 & ridgebreaker!
      const backingA = createMemoryStorage();
      saveMetaSave(
        backingA,
        migrateAndSanitizeMetaSave({
          ash: 500,
          totalAshEarned: 500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          stats: { runsCompleted: 10, victories: 2, bestTide: 15, totalKills: 300 },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        }),
      );
      let blockBackupA = true;
      const storeA = new MetaProgressionStore({
        getItem: (key: string) => {
          if (blockBackupA && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Transient backup SecurityError', 'SecurityError');
          }
          return backingA.getItem(key);
        },
        setItem: (k: string, v: string) => backingA.setItem(k, v),
        removeItem: (k: string) => backingA.removeItem(k),
      });
      expect(storeA.getLoadStatus()).toBe('ok');
      expect(storeA.getLastSaveResult().ok).toBe(false);
      expect(storeA.getState().ash).toBe(500);
      expect(storeA.getState().selectedTurretId).toBe('ridgebreaker');

      backingA.setItem(META_SAVE_KEY, '{corrupt');
      backingA.setItem(
        META_SAVE_BACKUP_KEY,
        JSON.stringify({
          v: 2,
          checksum: 'bad_bak_wipe_attempt',
          payload: {
            schemaVersion: 2,
            ash: 0,
            totalAshEarned: 500,
            unlockedTurretIds: ['ashrain', 'ridgebreaker'],
            selectedTurretId: 'ashrain',
            unlockedCardIds: [artifactCard],
            stats: { runsCompleted: 10, victories: 2, bestTide: 15, totalKills: 300 },
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          },
        }),
      );
      blockBackupA = false;
      storeA.syncFromStorage();
      expect(storeA.getState().ash).toBe(500);
      expect(storeA.getState().selectedTurretId).toBe('ridgebreaker');
      const reloadA = new MetaProgressionStore(backingA);
      expect(reloadA.getState().ash).toBe(500);
      expect(reloadA.getState().selectedTurretId).toBe('ridgebreaker');

      // Repro B: unverified repaired_corrupt boot (hadVerifiedBootState === false, pendingMutations === 0) with ash:500/ridgebreaker/runs:10 ->
      // stale corrupt .bak (ash:20/ashrain/runs:1) carrying artifactCard MUST trigger salvagedStrictlyOlder and preserve exact ash:500 & ridgebreaker!
      const backingB2 = createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          v: 2,
          checksum: 'bad_boot_repaired_primary',
          payload: {
            schemaVersion: 2,
            ash: 500,
            totalAshEarned: 500,
            unlockedTurretIds: ['ashrain', 'ridgebreaker'],
            selectedTurretId: 'ridgebreaker',
            stats: { runsCompleted: 10, victories: 2, bestTide: 15, totalKills: 300 },
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          },
        }),
      });
      let blockBackupB2 = true;
      const storeB2 = new MetaProgressionStore({
        getItem: (key: string) => {
          if (blockBackupB2 && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Transient backup SecurityError', 'SecurityError');
          }
          return backingB2.getItem(key);
        },
        setItem: (k: string, v: string) => backingB2.setItem(k, v),
        removeItem: (k: string) => backingB2.removeItem(k),
      });
      expect(storeB2.getLoadStatus()).toBe('repaired_corrupt');
      expect(storeB2.getLastSaveResult().ok).toBe(false);
      expect(storeB2.getState().ash).toBe(500);
      expect(storeB2.getState().selectedTurretId).toBe('ridgebreaker');

      backingB2.setItem(META_SAVE_KEY, '{corrupt');
      backingB2.setItem(
        META_SAVE_BACKUP_KEY,
        JSON.stringify({
          v: 2,
          checksum: 'bad_stale_bak',
          payload: {
            schemaVersion: 2,
            ash: 20,
            totalAshEarned: 20,
            unlockedTurretIds: ['ashrain'],
            selectedTurretId: 'ashrain',
            unlockedCardIds: [artifactCard],
            stats: { runsCompleted: 1, victories: 0, bestTide: 3, totalKills: 20 },
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          },
        }),
      );
      blockBackupB2 = false;
      storeB2.syncFromStorage();
      expect(storeB2.getState().ash).toBe(500);
      expect(storeB2.getState().selectedTurretId).toBe('ridgebreaker');
      const reloadB2 = new MetaProgressionStore(backingB2);
      expect(reloadB2.getState().ash).toBe(500);
      expect(reloadB2.getState().selectedTurretId).toBe('ridgebreaker');
    }

    // --- Wave-17 R1 #2 [P1]: recoverFromReadError() persists divergent cross-tab merge (0-write on healthy non-divergent & readOnly) ---
    {
      const backingRec = createMemoryStorage();
      saveMetaSave(
        backingRec,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          stats: { runsCompleted: 1, victories: 1, bestTide: 12, totalKills: 220 },
        }),
      );
      let blockFutureRec = true;
      const storeRec = new MetaProgressionStore({
        getItem: (key: string) => {
          if (blockFutureRec && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Transient future key SecurityError', 'SecurityError');
          }
          return backingRec.getItem(key);
        },
        setItem: (k: string, v: string) => backingRec.setItem(k, v),
        removeItem: (k: string) => backingRec.removeItem(k),
      });
      expect(storeRec.getLastSaveResult().ok).toBe(false);
      // Tab B saves healthy divergent v2 snapshot (hull_reinforce: 1, missing ridgebreaker & bestTide: 12)
      saveMetaSave(
        backingRec,
        migrateAndSanitizeMetaSave({
          ash: 80,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          bonusLevels: { hull_reinforce: 1 },
          stats: { runsCompleted: 1, victories: 0, bestTide: 5, totalKills: 60 },
        }),
      );
      blockFutureRec = false;
      expect(storeRec.syncFromStorage()).toBe(true);
      expect(storeRec.getLastSaveResult().ok).toBe(true);
      expect(storeRec.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(storeRec.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(storeRec.getState().stats.bestTide).toBe(12);
      // Reload MUST preserve both Tab A's ridgebreaker/bestTide:12 AND Tab B's hull_reinforce:1
      const reloadRec = new MetaProgressionStore(backingRec);
      expect(reloadRec.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(reloadRec.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(reloadRec.getState().stats.bestTide).toBe(12);
      expect(reloadRec.getState().stats.victories).toBe(1);

      // Healthy non-divergent readError recovery performs 0 writes
      const backingNonDiv = createMemoryStorage();
      const nonDivSnap = migrateAndSanitizeMetaSave({
        ash: 80,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain'],
        bonusLevels: { hull_reinforce: 1 },
      });
      saveMetaSave(backingNonDiv, nonDivSnap);
      let blockNonDiv = true;
      let nonDivWrites = 0;
      const storeNonDiv = new MetaProgressionStore({
        getItem: (key: string) => {
          if (blockNonDiv && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Transient future key SecurityError', 'SecurityError');
          }
          return backingNonDiv.getItem(key);
        },
        setItem: (k: string, v: string) => {
          nonDivWrites += 1;
          backingNonDiv.setItem(k, v);
        },
        removeItem: (k: string) => backingNonDiv.removeItem(k),
      });
      blockNonDiv = false;
      nonDivWrites = 0;
      storeNonDiv.syncFromStorage();
      expect(nonDivWrites).toBe(0);
      expect(storeNonDiv.getLastSaveResult().ok).toBe(true);

      // readOnly divergent readError recovery performs 0 writes
      const backingRoRec = createMemoryStorage();
      saveMetaSave(
        backingRoRec,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
        }),
      );
      let blockRoRec = true;
      let roRecWrites = 0;
      const storeRoRec = new MetaProgressionStore(
        {
          getItem: (key: string) => {
            if (blockRoRec && key === META_SAVE_FUTURE_BACKUP_KEY) {
              throw new DOMException('Transient future key SecurityError', 'SecurityError');
            }
            return backingRoRec.getItem(key);
          },
          setItem: (k: string, v: string) => {
            roRecWrites += 1;
            backingRoRec.setItem(k, v);
          },
          removeItem: (k: string) => backingRoRec.removeItem(k),
        },
        { readOnly: true },
      );
      saveMetaSave(
        backingRoRec,
        migrateAndSanitizeMetaSave({
          ash: 80,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain'],
          bonusLevels: { hull_reinforce: 1 },
        }),
      );
      blockRoRec = false;
      roRecWrites = 0;
      expect(storeRoRec.syncFromStorage()).toBe(true);
      expect(roRecWrites).toBe(0);
    }

    // --- Wave-17 R1 #3 [P1]: divergent corrupt-primary + valid .bak merge heals to disk and survives reload ---
    {
      const backingBakDiv = createMemoryStorage();
      saveMetaSave(
        backingBakDiv,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          stats: { runsCompleted: 1, victories: 1, bestTide: 12, totalKills: 220 },
        }),
      );
      const tabABak = new MetaProgressionStore(backingBakDiv);
      // Primary corrupts while .bak holds Tab B's divergent valid v2 save
      backingBakDiv.setItem(META_SAVE_KEY, '{corrupt-primary');
      backingBakDiv.setItem(
        META_SAVE_BACKUP_KEY,
        JSON.stringify(
          createMetaSaveEnvelope(
            migrateAndSanitizeMetaSave({
              ash: 80,
              totalAshEarned: 100,
              unlockedTurretIds: ['ashrain'],
              selectedTurretId: 'ashrain',
              bonusLevels: { hull_reinforce: 1 },
              stats: { runsCompleted: 1, victories: 0, bestTide: 5, totalKills: 60 },
            }),
          ),
        ),
      );
      expect(tabABak.syncFromStorage()).toBe(true);
      expect(tabABak.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(tabABak.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(tabABak.getState().stats.bestTide).toBe(12);
      expect(tabABak.getState().stats.victories).toBe(1);
      // Reload MUST preserve all merged progress from both Tab A and .bak!
      const reloadBakDiv = new MetaProgressionStore(backingBakDiv);
      expect(reloadBakDiv.getLoadStatus()).toBe('ok');
      expect(reloadBakDiv.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(reloadBakDiv.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(reloadBakDiv.getState().stats.bestTide).toBe(12);
      expect(reloadBakDiv.getState().stats.victories).toBe(1);

      // readOnly corrupt-primary + divergent .bak performs 0 writes
      const backingRoBak = createMemoryStorage();
      saveMetaSave(
        backingRoBak,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
        }),
      );
      let roBakWrites = 0;
      const roBakStore = new MetaProgressionStore(
        {
          getItem: (k: string) => backingRoBak.getItem(k),
          setItem: (k: string, v: string) => {
            roBakWrites += 1;
            backingRoBak.setItem(k, v);
          },
          removeItem: (k: string) => backingRoBak.removeItem(k),
        },
        { readOnly: true },
      );
      backingRoBak.setItem(META_SAVE_KEY, '{corrupt-primary');
      backingRoBak.setItem(
        META_SAVE_BACKUP_KEY,
        JSON.stringify(
          createMetaSaveEnvelope(
            migrateAndSanitizeMetaSave({
              ash: 80,
              totalAshEarned: 100,
              unlockedTurretIds: ['ashrain'],
              bonusLevels: { hull_reinforce: 1 },
            }),
          ),
        ),
      );
      roBakWrites = 0;
      expect(roBakStore.syncFromStorage()).toBe(true);
      expect(roBakWrites).toBe(0);
    }
  });

  it('Wave-20A Bug 3 [P1]: retryBackupMirror() heals partial .bak write failure with 0 JSON.parse on null .bak, keeps syncFromStorage() O(1), protects future v99 .bak, and handles readOnly/quota/external-sync', () => {
    // 1. Primary succeeds while .bak throws QuotaExceededError -> syncFromStorage stays O(1),
    //    still-failing retryBackupMirror keeps ok:false without throwing, then heals on quota recovery
    const backing = createMemoryStorage();
    let failBakWrite = true;
    let bakErrorMsg = 'QuotaExceededError: backup full (attempt 1)';
    let setCalls = 0;
    let getCalls = 0;
    const flakyStorage: StorageLike = {
      getItem: (key: string) => {
        getCalls += 1;
        return backing.getItem(key);
      },
      setItem: (key: string, value: string) => {
        setCalls += 1;
        if (failBakWrite && key === META_SAVE_BACKUP_KEY) {
          const err = new Error(bakErrorMsg);
          err.name = 'QuotaExceededError';
          throw err;
        }
        backing.setItem(key, value);
      },
      removeItem: (key: string) => backing.removeItem(key),
    };

    const store = new MetaProgressionStore(flakyStorage);
    let listenerNotifs = 0;
    store.subscribe(() => {
      listenerNotifs += 1;
    });

    store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 30 });
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().primarySaved).toBe(true);
    expect(store.getLastSaveResult().backupSaved).toBe(false);
    expect(backing.getItem(META_SAVE_KEY)).not.toBeNull();
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
    const settledAsh = store.getState().ash;
    expect(settledAsh).toBeGreaterThan(0);

    // 1a. syncFromStorage() MUST stay strictly O(1) (0 JSON.parse, 0 writes)
    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      setCalls = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();
      expect(setCalls).toBe(0);

      // 1b. Still-failing quota -> retryBackupMirror() does not throw, updates error string, returns false
      bakErrorMsg = 'QuotaExceededError: backup still full (attempt 2)';
      const revBeforeFailRetry = store.getRevision();
      const notifsBeforeFailRetry = listenerNotifs;
      expect(store.retryBackupMirror()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(store.getLastSaveResult().error).toContain('attempt 2');
      expect(store.getRevision()).toBe(revBeforeFailRetry);
      expect(listenerNotifs).toBe(notifsBeforeFailRetry);

      // 1c. Quota recovers -> retryBackupMirror() heals .bak with 0 JSON.parse (since .bak === null),
      //     restores lastSaveResult.ok === true, bumps revision, notifies subscribers
      failBakWrite = false;
      parseSpy.mockClear();
      setCalls = 0;
      const revBeforeHeal = store.getRevision();
      const notifsBeforeHeal = listenerNotifs;
      expect(store.retryBackupMirror()).toBe(true);
      expect(parseSpy).not.toHaveBeenCalled();
      expect(setCalls).toBe(1);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(store.getRevision()).toBe(revBeforeHeal + 1);
      expect(listenerNotifs).toBe(notifsBeforeHeal + 1);

      // 1d. Subsequent retryBackupMirror() is a fast-path no-op (0 reads, 0 writes, 0 parse)
      getCalls = 0;
      setCalls = 0;
      parseSpy.mockClear();
      expect(store.retryBackupMirror()).toBe(false);
      expect(getCalls).toBe(0);
      expect(setCalls).toBe(0);
      expect(parseSpy).not.toHaveBeenCalled();

      // 1e. Subsequent syncFromStorage() stays O(1) (0 parse, 0 writes)
      setCalls = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();
      expect(setCalls).toBe(0);
    } finally {
      parseSpy.mockRestore();
    }

    // 1f. Subsequent primary corruption survives reload from the healed .bak!
    backing.setItem(META_SAVE_KEY, '{corrupted-primary-after-heal');
    const reloaded = new MetaProgressionStore(backing);
    expect(reloaded.getLoadStatus()).toBe('recovered_from_backup');
    expect(reloaded.getState().ash).toBe(settledAsh);

    // 2. External tab already mirrored .bak === lastSyncedRaw -> retryBackupMirror() clears error with 0 writes & 0 JSON.parse
    {
      const extBakBacking = createMemoryStorage();
      let blockBak = true;
      let writes = 0;
      const extBakStorage: StorageLike = {
        getItem: (k) => extBakBacking.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup full', 'QuotaExceededError');
          }
          extBakBacking.setItem(k, v);
        },
        removeItem: (k) => extBakBacking.removeItem(k),
      };
      const extStore = new MetaProgressionStore(extBakStorage);
      extStore.settleRun({ outcome: 'defeat', finalTide: 3, kills: 15 });
      expect(extStore.getLastSaveResult().ok).toBe(false);
      expect(extStore.getLastSaveResult().primarySaved).toBe(true);
      expect(extStore.getLastSaveResult().backupSaved).toBe(false);

      // External tab copies identical primary into .bak
      blockBak = false;
      extBakBacking.setItem(META_SAVE_BACKUP_KEY, extBakBacking.getItem(META_SAVE_KEY)!);
      let notifs = 0;
      extStore.subscribe(() => {
        notifs += 1;
      });
      const revBefore = extStore.getRevision();
      writes = 0;
      const spy = vi.spyOn(JSON, 'parse');
      try {
        expect(extStore.retryBackupMirror()).toBe(true);
        expect(writes).toBe(0);
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
      expect(extStore.getLastSaveResult()).toEqual({ ok: true });
      expect(extStore.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);
    }

    // 3. External tab updated primary before retryBackupMirror() -> defers to syncFromStorage() cleanly
    {
      const extPrimaryBacking = createMemoryStorage();
      let blockBak = true;
      const extPrimaryStorage: StorageLike = {
        getItem: (k) => extPrimaryBacking.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup full', 'QuotaExceededError');
          }
          extPrimaryBacking.setItem(k, v);
        },
        removeItem: (k) => extPrimaryBacking.removeItem(k),
      };
      const tabA = new MetaProgressionStore(extPrimaryStorage);
      tabA.settleRun({ outcome: 'defeat', finalTide: 3, kills: 10 });
      expect(tabA.getLastSaveResult().primarySaved).toBe(true);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);

      blockBak = false;
      const tabB = new MetaProgressionStore(extPrimaryBacking);
      tabB.settleRun({ outcome: 'victory', finalTide: 20, kills: 200 });
      expect(tabA.retryBackupMirror()).toBe(true);
      expect(tabA.getState().ash).toBe(tabB.getState().ash);
      expect(tabA.getLastSaveResult().ok).toBe(true);
    }

    // 4. readOnly: true store returns false immediately with 0 reads & 0 writes
    {
      const roBacking = createMemoryStorage();
      saveMetaSave(roBacking, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let roGets = 0;
      let roSets = 0;
      const roStorage: StorageLike = {
        getItem: (k) => {
          roGets += 1;
          return roBacking.getItem(k);
        },
        setItem: (k, v) => {
          roSets += 1;
          roBacking.setItem(k, v);
        },
        removeItem: (k) => roBacking.removeItem(k),
      };
      const roStore = new MetaProgressionStore(roStorage, { readOnly: true });
      roGets = 0;
      roSets = 0;
      expect(roStore.retryBackupMirror()).toBe(false);
      expect(roGets).toBe(0);
      expect(roSets).toBe(0);
    }

    // 5. Protected future v99 .bak (enveloped AND un-enveloped) is NEVER clobbered by retryBackupMirror()
    {
      const v99Payload = {
        ...migrateAndSanitizeMetaSave({ ash: 900, totalAshEarned: 900 }),
        schemaVersion: 99,
        futureRelics: ['prism-of-v99'],
      };
      const v99EnvelopedRaw = JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(v99Payload),
        payload: v99Payload,
      });
      const v99RawCases = [v99EnvelopedRaw, JSON.stringify(v99Payload)] as const;
      for (const v99Raw of v99RawCases) {
        const futBacking = createMemoryStorage();
        let blockBak = true;
        let bakWriteAttempts = 0;
        const futStorage: StorageLike = {
          getItem: (k) => futBacking.getItem(k),
          setItem: (k, v) => {
            if (k === META_SAVE_BACKUP_KEY) {
              bakWriteAttempts += 1;
              if (blockBak) {
                throw new DOMException('Backup full', 'QuotaExceededError');
              }
            }
            futBacking.setItem(k, v);
          },
          removeItem: (k) => futBacking.removeItem(k),
        };
        const futStore = new MetaProgressionStore(futStorage);
        futStore.settleRun({ outcome: 'defeat', finalTide: 3, kills: 15 });
        expect(futStore.getLastSaveResult().ok).toBe(false);
        expect(futStore.getLastSaveResult().primarySaved).toBe(true);
        expect(futStore.getLastSaveResult().backupSaved).toBe(false);

        // Place future v99 save into .bak and lift quota block
        blockBak = false;
        futBacking.setItem(META_SAVE_BACKUP_KEY, v99Raw);
        bakWriteAttempts = 0;
        expect(futStore.retryBackupMirror()).toBe(false);
        expect(bakWriteAttempts).toBe(0);
        expect(futBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
        expect(futStore.getLastSaveResult().ok).toBe(false);
      }
    }

    // 6. Unreadable storage during retryBackupMirror() returns false cleanly without throwing or mutating state
    {
      const errBacking = createMemoryStorage();
      let blockBak = true;
      let throwReads = false;
      const errStorage: StorageLike = {
        getItem: (k) => {
          if (throwReads) {
            throw new DOMException('Storage locked', 'SecurityError');
          }
          return errBacking.getItem(k);
        },
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup full', 'QuotaExceededError');
          }
          errBacking.setItem(k, v);
        },
        removeItem: (k) => errBacking.removeItem(k),
      };
      const errStore = new MetaProgressionStore(errStorage);
      errStore.settleRun({ outcome: 'defeat', finalTide: 2, kills: 10 });
      const revBefore = errStore.getRevision();
      throwReads = true;
      expect(errStore.retryBackupMirror()).toBe(false);
      expect(errStore.getRevision()).toBe(revBefore);
      expect(errStore.getLastSaveResult().ok).toBe(false);
    }

    // 7. Boot .bak-only heal failure recovers via retryBackupMirror() once quota clears
    {
      const bootBacking = createMemoryStorage();
      const v2PrimaryRaw = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 145, totalAshEarned: 145 })),
      );
      bootBacking.setItem(META_SAVE_KEY, v2PrimaryRaw);
      let blockBootBak = true;
      const bootStorage: StorageLike = {
        getItem: (k) => bootBacking.getItem(k),
        setItem: (k, v) => {
          if (blockBootBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Boot backup full', 'QuotaExceededError');
          }
          bootBacking.setItem(k, v);
        },
        removeItem: (k) => bootBacking.removeItem(k),
      };
      const bootStore = new MetaProgressionStore(bootStorage);
      expect(bootStore.getLastSaveResult().ok).toBe(false);
      expect(bootStore.getLastSaveResult().primarySaved).toBe(true);
      expect(bootStore.getLastSaveResult().backupSaved).toBe(false);
      expect(bootBacking.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

      blockBootBak = false;
      expect(bootStore.retryBackupMirror()).toBe(true);
      expect(bootStore.getLastSaveResult()).toEqual({ ok: true });
      expect(bootBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryRaw);
    }

    // 8. [Wave-20A Red-Team R1 P0] Repro A: after .bak quota failure, primary corrupts to '{corrupt' while .bak holds Tab B's valid V2_888 ->
    //    syncFromStorage() + retryBackupMirror() MUST NOT overwrite V2_888 with '{corrupt' or flip lastSaveResult to ok:true!
    {
      const repABacking = createMemoryStorage();
      let blockRepABak = true;
      const repAStore = new MetaProgressionStore({
        getItem: (k) => repABacking.getItem(k),
        setItem: (k, v) => {
          if (blockRepABak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          repABacking.setItem(k, v);
        },
        removeItem: (k) => repABacking.removeItem(k),
      });
      repAStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 30 });
      expect(repAStore.getLastSaveResult().ok).toBe(false);
      expect(repAStore.getLastSaveResult().primarySaved).toBe(true);
      expect(repAStore.getLastSaveResult().backupSaved).toBe(false);

      // Quota recovers; disk primary corrupts while .bak holds Tab B's strictly newer valid V2_888
      blockRepABak = false;
      const validV2_888 = JSON.stringify(
        createMetaSaveEnvelope(
          migrateAndSanitizeMetaSave({
            ash: 888,
            totalAshEarned: 968,
            unlockedTurretIds: ['ashrain', 'ridgebreaker'],
            selectedTurretId: 'ridgebreaker',
            stats: { runsCompleted: 5, victories: 1, bestTide: 16, totalKills: 500 },
          }),
        ),
      );
      repABacking.setItem(META_SAVE_KEY, '{corrupt');
      repABacking.setItem(META_SAVE_BACKUP_KEY, validV2_888);

      // Exact AshtideScene visibilitychange / openArmory call sequence:
      expect(repAStore.syncFromStorage()).toBe(true);
      expect(repAStore.getState().ash).toBe(888);
      expect(repAStore.retryBackupMirror()).toBe(false);
      // .bak MUST remain intact V2_888 (NOT overwritten with '{corrupt'!), and reload MUST survive with 888 Ash!
      expect(repABacking.getItem(META_SAVE_BACKUP_KEY)).toBe(validV2_888);
      expect(repAStore.getLastSaveResult().ok).toBe(false);
      const reloadRepA = new MetaProgressionStore(repABacking);
      expect(reloadRepA.getState().ash).toBe(888);
      expect(reloadRepA.getState().selectedTurretId).toBe('ridgebreaker');
    }

    // 9. [Wave-20A Red-Team R1 P1] Repro B: after .bak quota failure, primary corrupts to '{corrupt' & .bak is null ->
    //    syncFromStorage() + retryBackupMirror() MUST NOT write '{corrupt' to .bak or report false-green ok:true!
    {
      const repBBacking = createMemoryStorage();
      let blockRepBBak = true;
      const repBStore = new MetaProgressionStore({
        getItem: (k) => repBBacking.getItem(k),
        setItem: (k, v) => {
          if (blockRepBBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          repBBacking.setItem(k, v);
        },
        removeItem: (k) => repBBacking.removeItem(k),
      });
      repBStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 30 });
      blockRepBBak = false;
      repBBacking.setItem(META_SAVE_KEY, '{corrupt');
      repBBacking.removeItem(META_SAVE_BACKUP_KEY);

      repBStore.syncFromStorage();
      expect(repBStore.retryBackupMirror()).toBe(false);
      expect(repBBacking.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
      expect(repBStore.getLastSaveResult().ok).toBe(false);
    }

    // 10. [Wave-20A Red-Team R1 P1] Repro C: identical double corruption ('corrupt' in both primary & .bak) ->
    //     syncFromStorage() + retryBackupMirror() MUST NOT flip lastSaveResult to false-green ok:true!
    {
      const repCBacking = createMemoryStorage();
      let blockRepCBak = true;
      const repCStore = new MetaProgressionStore({
        getItem: (k) => repCBacking.getItem(k),
        setItem: (k, v) => {
          if (blockRepCBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          repCBacking.setItem(k, v);
        },
        removeItem: (k) => repCBacking.removeItem(k),
      });
      repCStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 30 });
      blockRepCBak = false;
      repCBacking.setItem(META_SAVE_KEY, 'corrupt');
      repCBacking.setItem(META_SAVE_BACKUP_KEY, 'corrupt');

      repCStore.syncFromStorage();
      expect(repCStore.retryBackupMirror()).toBe(false);
      expect(repCStore.getLastSaveResult().ok).toBe(false);
    }
  });

  it('Wave-20A Bug 4a [P2]: hybrid legacy saves union valid turrets from unlockedTurretIds + unlockedTurrets and valid cards from unlockedCardIds + unlockedCards while preserving priority & MAX_UNLOCKED_CARDS cap', () => {
    // 1. Starter-only unlockedTurretIds + legacy unlockedTurrets preserves 'ridgebreaker' & selectedTurret
    const hybridTurretRaw = {
      ash: 200,
      unlockedTurretIds: ['ashrain'],
      unlockedTurrets: ['ashrain', 'ridgebreaker'],
      selectedTurret: 'ridgebreaker',
    };
    const sanitizedTurrets = migrateAndSanitizeMetaSave(hybridTurretRaw);
    expect(sanitizedTurrets.unlockedTurretIds).toContain('ashrain');
    expect(sanitizedTurrets.unlockedTurretIds).toContain('ridgebreaker');
    expect(sanitizedTurrets.selectedTurretId).toBe('ridgebreaker');

    const turretStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(hybridTurretRaw),
    });
    const loadedTurrets = loadMetaSave(turretStorage);
    expect(loadedTurrets.status).toBe('migrated');
    expect(loadedTurrets.data.unlockedTurretIds).toContain('ridgebreaker');
    expect(loadedTurrets.data.selectedTurretId).toBe('ridgebreaker');

    // Disjoint unlockedTurretIds + unlockedTurrets unions both non-starter turrets
    const disjointTurrets = migrateAndSanitizeMetaSave({
      unlockedTurretIds: ['ashrain', 'mawbore'],
      unlockedTurrets: ['ashrain', 'ridgebreaker'],
    });
    expect(disjointTurrets.unlockedTurretIds).toEqual(['ashrain', 'mawbore', 'ridgebreaker']);

    // 2. Starter-only unlockedCardIds + legacy unlockedCards preserves 'chassis-cold-bore-chamber'
    const hybridCardRaw = {
      unlockedCardIds: ['ballistics-trifurcate-prism'],
      unlockedCards: ['chassis-cold-bore-chamber'],
    };
    const sanitizedCards = migrateAndSanitizeMetaSave(hybridCardRaw);
    expect(sanitizedCards.unlockedCardIds).toContain('ballistics-trifurcate-prism');
    expect(sanitizedCards.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(sanitizedCards.onboarding.completed).toBe(true);

    const cardStorage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(hybridCardRaw),
    });
    const loadedCards = loadMetaSave(cardStorage);
    expect(loadedCards.status).toBe('migrated');
    expect(loadedCards.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(loadedCards.data.onboarding.completed).toBe(true);

    // 3. Union across both known meta cards and canonical ALL_CARD_BY_ID cards preserves deterministic priority + MAX_UNLOCKED_CARDS cap
    const bloatedExtras: string[] = [];
    for (let i = 0; i < 300; i += 1) {
      bloatedExtras.push(`hybrid-extra-card-${String(i).padStart(3, '0')}`);
    }
    const cappedHybrid = migrateAndSanitizeMetaSave({
      unlockedCardIds: ['ballistics-trifurcate-prism', 'chassis-charge-capacitor', ...bloatedExtras],
      unlockedCards: ['chassis-cold-bore-chamber', 'survival-emergency-purge-shield'],
    });
    expect(cappedHybrid.unlockedCardIds.length).toBe(MAX_UNLOCKED_CARDS);
    expect(cappedHybrid.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(cappedHybrid.unlockedCardIds).toContain('chassis-charge-capacitor');
    expect(cappedHybrid.unlockedCardIds).toContain('survival-emergency-purge-shield');
    expect(cappedHybrid.unlockedCardIds.indexOf('chassis-cold-bore-chamber')).toBeLessThan(
      cappedHybrid.unlockedCardIds.indexOf('chassis-charge-capacitor'),
    );
    expect(cappedHybrid.unlockedCardIds.indexOf('survival-emergency-purge-shield')).toBeLessThan(
      cappedHybrid.unlockedCardIds.indexOf('hybrid-extra-card-000'),
    );
  });

  it('Wave-20A Bug 4b [P2]: valid v1 checksummed envelope omitting payload.schemaVersion reports sourceVersion: 1 on primary & .bak while v2 omitting schemaVersion still migrates cleanly', () => {
    const v1NoSchemaPayload = {
      ash: 175,
      totalAshEarned: 350,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
      bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 1, ash_salvage: 0 },
      stats: { runsCompleted: 3, victories: 1, bestTide: 14, totalKills: 420 },
    };
    const v1NoSchemaEnvStr = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(v1NoSchemaPayload),
      payload: v1NoSchemaPayload,
    });

    // 1. Primary valid v1 checksummed envelope omitting payload.schemaVersion -> status 'migrated', sourceVersion: 1
    const primaryStorage = createMemoryStorage({ [META_SAVE_KEY]: v1NoSchemaEnvStr });
    const inspectedPrimary = inspectExternalMetaSave(primaryStorage);
    expect(inspectedPrimary.status).toBe('migrated');
    if (inspectedPrimary.status === 'migrated') {
      expect(inspectedPrimary.sourceVersion).toBe(1);
    }
    const loadedPrimary = loadMetaSave(primaryStorage);
    expect(loadedPrimary.status).toBe('migrated');
    expect(loadedPrimary.sourceVersion).toBe(1);
    expect(loadedPrimary.data.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(loadedPrimary.data.ash).toBe(175);
    expect(loadedPrimary.data.onboarding.completed).toBe(true);
    expect(loadMetaSave(primaryStorage).status).toBe('ok');

    // 2. Corrupt primary + valid v1 checksummed .bak omitting payload.schemaVersion -> status 'recovered_from_backup', sourceVersion: 1
    const bakStorage = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt-primary',
      [META_SAVE_BACKUP_KEY]: v1NoSchemaEnvStr,
    });
    const inspectedBak = inspectExternalMetaSave(bakStorage);
    expect(inspectedBak.status).toBe('recovered_from_backup');
    if (inspectedBak.status === 'recovered_from_backup') {
      expect(inspectedBak.sourceVersion).toBe(1);
    }
    const loadedBak = loadMetaSave(bakStorage);
    expect(loadedBak.status).toBe('recovered_from_backup');
    expect(loadedBak.sourceVersion).toBe(1);
    expect(loadedBak.data.ash).toBe(175);
    expect(loadedBak.data.selectedTurretId).toBe('ridgebreaker');
    expect(loadMetaSave(bakStorage).status).toBe('ok');

    // 3. Explicit schemaVersion: 0 inside v1 envelope still reports sourceVersion: 0
    const explicitV0InV1Payload = { ...v1NoSchemaPayload, schemaVersion: 0 };
    const explicitV0InV1EnvStr = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(explicitV0InV1Payload),
      payload: explicitV0InV1Payload,
    });
    const loadedExplicitV0 = loadMetaSave(createMemoryStorage({ [META_SAVE_KEY]: explicitV0InV1EnvStr }));
    expect(loadedExplicitV0.status).toBe('migrated');
    expect(loadedExplicitV0.sourceVersion).toBe(0);

    // 4. Guard: valid v2 envelope wrapping payload omitting schemaVersion STILL migrates (status: 'migrated', sourceVersion: 0)
    const v2NoSchemaEnvStr = JSON.stringify({
      v: 2,
      checksum: computeMetaChecksum(v1NoSchemaPayload),
      payload: v1NoSchemaPayload,
    });
    const v2PrimaryStorage = createMemoryStorage({ [META_SAVE_KEY]: v2NoSchemaEnvStr });
    const inspectedV2Primary = inspectExternalMetaSave(v2PrimaryStorage);
    expect(inspectedV2Primary.status).toBe('migrated');
    if (inspectedV2Primary.status === 'migrated') {
      expect(inspectedV2Primary.sourceVersion).toBe(0);
    }
    const loadedV2Primary = loadMetaSave(v2PrimaryStorage);
    expect(loadedV2Primary.status).toBe('migrated');
    expect(loadedV2Primary.sourceVersion).toBe(0);
    expect(loadedV2Primary.data.schemaVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(loadedV2Primary.data.onboarding.completed).toBe(true);

    // 5. Future-schema guard: v1 envelope wrapping schemaVersion: 3 STILL triggers future-schema protection
    const v1WrappingV3Payload = { ...v1NoSchemaPayload, schemaVersion: 3 };
    const v1WrappingV3EnvStr = JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(v1WrappingV3Payload),
      payload: v1WrappingV3Payload,
    });
    const inspectedV1V3 = inspectExternalMetaSave(
      createMemoryStorage({ [META_SAVE_KEY]: v1WrappingV3EnvStr }),
    );
    expect(inspectedV1V3.status).toBe('future_version');
    if (inspectedV1V3.status === 'future_version') {
      expect(inspectedV1V3.version).toBe(3);
    }
  });

  it('Wave-20C R4-Bug1 [P1]: boot .bak mirror retry works when sourceVersion > META_SAVE_SCHEMA_VERSION (corrupted future salvage + verbatim future enveloped/un-enveloped primary) while never clobbering future .bak', () => {
    // 1A. Corrupted future-version envelope salvage (status: 'repaired_corrupt', sourceVersion: 3) ->
    //     primary is saved as fresh v2 while .bak fails quota -> retryBackupMirror() heals .bak once writable
    {
      const corruptFutureRaw = JSON.stringify({
        v: 3,
        checksum: '00000000',
        payload: { ash: 500, totalAshEarned: 500 },
      });
      const backing = createMemoryStorage({ [META_SAVE_KEY]: corruptFutureRaw });
      let blockBak = true;
      let writes = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLoadStatus()).toBe('repaired_corrupt');
      expect(store.getState().ash).toBe(500);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
      const salvagedPrimary = backing.getItem(META_SAVE_KEY);
      expect(salvagedPrimary).not.toBeNull();
      expect((JSON.parse(salvagedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);

      blockBak = false;
      writes = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(writes).toBe(0);

      let notifications = 0;
      store.subscribe(() => {
        notifications += 1;
      });
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(salvagedPrimary);
      expect(notifications).toBe(1);
      expect(store.retryBackupMirror()).toBe(false);

      // Survives subsequent primary corruption using the healed .bak
      backing.setItem(META_SAVE_KEY, '{broken');
      const reloaded = new MetaProgressionStore(backing);
      expect(reloaded.getState().ash).toBe(500);
    }

    // 1B. Valid checksummed future v3 envelope in primary + null .bak + boot .bak quota failure ->
    //     retryBackupMirror() mirrors the exact verbatim v3 envelope to .bak once writable
    {
      const v3Payload = {
        schemaVersion: 3,
        ash: 777,
        totalAshEarned: 900,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        futureExclusiveField: 'keep-verbatim-env',
      };
      const v3EnvRaw = JSON.stringify({
        v: 3,
        checksum: computeMetaChecksum(v3Payload),
        payload: v3Payload,
      });
      const backing = createMemoryStorage({ [META_SAVE_KEY]: v3EnvRaw });
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(777);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

      blockBak = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvRaw);
      expect(store.retryBackupMirror()).toBe(false);
    }

    // 1C. Valid un-enveloped future schemaVersion:3 raw object in primary + null .bak + boot .bak quota failure ->
    //     retryBackupMirror() mirrors verbatim to .bak once writable
    {
      const v3RawObj = JSON.stringify({
        schemaVersion: 3,
        ash: 612,
        totalAshEarned: 612,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        futureExclusiveField: 'keep-verbatim-raw',
      });
      const backing = createMemoryStorage({ [META_SAVE_KEY]: v3RawObj });
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(612);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      blockBak = false;
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3RawObj);
    }

    // 1D. Guard: if another tab wrote a protected future v4 .bak before retryBackupMirror(), NEVER clobber it!
    {
      const v3Payload = { schemaVersion: 3, ash: 300, totalAshEarned: 300 };
      const v3EnvRaw = JSON.stringify({
        v: 3,
        checksum: computeMetaChecksum(v3Payload),
        payload: v3Payload,
      });
      const v4Payload = { schemaVersion: 4, ash: 999, totalAshEarned: 999, v4Secret: true };
      const v4EnvRaw = JSON.stringify({
        v: 4,
        checksum: computeMetaChecksum(v4Payload),
        payload: v4Payload,
      });
      const backing = createMemoryStorage({ [META_SAVE_KEY]: v3EnvRaw });
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      blockBak = false;
      backing.setItem(META_SAVE_BACKUP_KEY, v4EnvRaw);
      expect(store.retryBackupMirror()).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v4EnvRaw);
      expect(store.getLastSaveResult().ok).toBe(false);
    }

    // 1E. [Red-Team R1 P1] Un-enveloped future v3 primary MUST NEVER clobber a valid checksummed v2 or v1 .bak
    for (const validBak of [
      {
        label: 'v2',
        expectedAsh: 888,
        expectedTurret: 'ridgebreaker' as const,
        raw: JSON.stringify(
          createMetaSaveEnvelope(
            migrateAndSanitizeMetaSave({
              ash: 888,
              totalAshEarned: 968,
              unlockedTurretIds: ['ashrain', 'ridgebreaker'],
              selectedTurretId: 'ridgebreaker',
              stats: { runsCompleted: 5, victories: 1, bestTide: 16, totalKills: 500 },
            }),
          ),
        ),
      },
      {
        label: 'v1',
        expectedAsh: 740,
        expectedTurret: 'ridgebreaker' as const,
        raw: (() => {
          const p = {
            schemaVersion: 1,
            ash: 740,
            totalAshEarned: 820,
            unlockedTurretIds: ['ashrain', 'ridgebreaker'],
            selectedTurretId: 'ridgebreaker',
            unlockedCardIds: [],
            bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
            stats: { runsCompleted: 4, victories: 0, bestTide: 12, totalKills: 350 },
          };
          return JSON.stringify({ v: 1, checksum: computeMetaChecksum(p), payload: p });
        })(),
      },
    ]) {
      const v3RawObj = JSON.stringify({
        schemaVersion: 3,
        ash: 612,
        totalAshEarned: 612,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
      });
      const backing = createMemoryStorage({ [META_SAVE_KEY]: v3RawObj });
      let blockBak = true;
      let writesAfterBoot = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          if (!blockBak) {
            writesAfterBoot += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      blockBak = false;
      backing.setItem(META_SAVE_BACKUP_KEY, validBak.raw);
      writesAfterBoot = 0;

      expect(store.retryBackupMirror(), `${validBak.label} .bak must not be overwritten`).toBe(false);
      expect(writesAfterBoot).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(validBak.raw);
      expect(store.getLastSaveResult().ok).toBe(false);

      const reloaded = new MetaProgressionStore(backing);
      expect(reloaded.getState().ash).toBe(validBak.expectedAsh);
      expect(reloaded.getState().selectedTurretId).toBe(validBak.expectedTurret);
    }
  });

  it('Wave-20C R4-Bug2 [P2]: after .bak write failure, external sync resolving to unmigrated v1 primary (migrated) heals both primary & .bak to v2 instead of leaking stuck QuotaExceededError', () => {
    // 1. Writable recovery: Tab A fails .bak write, then external writer drops dominating v1 primary with null .bak
    {
      const backing = createMemoryStorage();
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 20 });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      // Quota recovers; external writer places strictly newer unmigrated v1 save in primary & clears .bak
      blockBak = false;
      const v1Payload = {
        schemaVersion: 1,
        ash: 250,
        totalAshEarned: 250,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        unlockedCardIds: [],
        bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
        stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 200 },
      };
      const v1EnvRaw = JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      });
      backing.setItem(META_SAVE_KEY, v1EnvRaw);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(250);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      const healedPrimary = backing.getItem(META_SAVE_KEY);
      const healedBackup = backing.getItem(META_SAVE_BACKUP_KEY);
      expect(healedPrimary).not.toBeNull();
      expect(healedBackup).toBe(healedPrimary);
      expect((JSON.parse(healedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
      expect(store.retryBackupMirror()).toBe(false);
    }

    // 2. Partial quota fault during migrated heal: primary upgrades to v2, .bak stays retryable via retryBackupMirror()
    {
      const backing = createMemoryStorage();
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 20 });
      const v1Payload = {
        schemaVersion: 1,
        ash: 310,
        totalAshEarned: 310,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        unlockedCardIds: [],
        bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
        stats: { runsCompleted: 4, victories: 0, bestTide: 9, totalKills: 240 },
      };
      backing.setItem(
        META_SAVE_KEY,
        JSON.stringify({ v: 1, checksum: computeMetaChecksum(v1Payload), payload: v1Payload }),
      );
      backing.removeItem(META_SAVE_BACKUP_KEY);

      // Still blocked on .bak: sync migrates primary to v2 and keeps .bak retry armed
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(310);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      const migratedPrimary = backing.getItem(META_SAVE_KEY);
      expect(migratedPrimary).not.toBeNull();
      expect((JSON.parse(migratedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

      // Now quota recovers: retryBackupMirror() completes the .bak mirror cleanly
      blockBak = false;
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(migratedPrimary);
    }

    // 3. [Red-Team R1 P2] Transient corrupted sync clears pendingBackupMirrorRaw -> subsequent dominating v1 primary still heals to v2
    {
      const backing = createMemoryStorage();
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 20 });
      blockBak = false;

      // Transient corruption clears pendingBackupMirrorRaw while preserving failed .bak lastSaveResult
      backing.setItem(META_SAVE_KEY, '{corrupt');
      backing.removeItem(META_SAVE_BACKUP_KEY);
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      // External writer then places dominating unmigrated v1 primary with null .bak
      const v1Payload = {
        schemaVersion: 1,
        ash: 420,
        totalAshEarned: 420,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        unlockedCardIds: [],
        bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
        stats: { runsCompleted: 5, victories: 0, bestTide: 11, totalKills: 300 },
      };
      backing.setItem(
        META_SAVE_KEY,
        JSON.stringify({ v: 1, checksum: computeMetaChecksum(v1Payload), payload: v1Payload }),
      );
      backing.removeItem(META_SAVE_BACKUP_KEY);

      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(420);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      const healedPrimary = backing.getItem(META_SAVE_KEY);
      expect(healedPrimary).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedPrimary);
      expect((JSON.parse(healedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
    }

    // 4. [Red-Team R1 P2] Identical-state external v1 (areMetaSavesEqual === true): syncFromStorage() returns false, bumps revision, notifies subscriber, and heals disk to v2
    {
      const backing = createMemoryStorage();
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 20 });
      store.completeOnboarding();
      const live = store.getState();
      expect(live.onboarding.completed).toBe(true);
      blockBak = false;

      // External v1 payload that migrates to the exact same state as `live`
      const identicalV1Payload = {
        schemaVersion: 1,
        ash: live.ash,
        totalAshEarned: live.totalAshEarned,
        unlockedTurretIds: live.unlockedTurretIds,
        selectedTurretId: live.selectedTurretId,
        unlockedCardIds: live.unlockedCardIds,
        bonusLevels: live.bonusLevels,
        stats: live.stats,
      };
      backing.setItem(
        META_SAVE_KEY,
        JSON.stringify({
          v: 1,
          checksum: computeMetaChecksum(identicalV1Payload),
          payload: identicalV1Payload,
        }),
      );
      backing.removeItem(META_SAVE_BACKUP_KEY);

      const revBefore = store.getRevision();
      let notifications = 0;
      store.subscribe(() => {
        notifications += 1;
      });
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifications).toBe(1);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      const healedPrimary = backing.getItem(META_SAVE_KEY);
      expect(healedPrimary).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedPrimary);
      expect((JSON.parse(healedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
    }

    // 5. [Red-Team R1 P2] External v1 primary with enveloped future v99 .bak -> aborts safely if archive quota fails, archives verbatim to future.bak & heals once writable
    {
      const backing = createMemoryStorage();
      let blockBak = true;
      let blockFutureArchive = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          if (blockFutureArchive && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Archive quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 20 });
      blockBak = false;

      const v1Payload = {
        schemaVersion: 1,
        ash: 360,
        totalAshEarned: 360,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        unlockedCardIds: [],
        bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
        stats: { runsCompleted: 4, victories: 0, bestTide: 10, totalKills: 260 },
      };
      const v1Raw = JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      });
      const v99Payload = {
        schemaVersion: 99,
        ash: 9999,
        totalAshEarned: 9999,
        v99Exclusive: 'preserve-me',
      };
      const v99BakRaw = JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(v99Payload),
        payload: v99Payload,
      });
      backing.setItem(META_SAVE_KEY, v1Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99BakRaw);

      // 5a. Archive write throws quota -> aborts safely without touching v1 primary or v99 .bak
      blockFutureArchive = true;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(360);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(backing.getItem(META_SAVE_KEY)).toBe(v1Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      // 5b. Archive becomes writable -> next sync archives v99 verbatim & heals primary + .bak to v2
      blockFutureArchive = false;
      store.syncFromStorage();
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99BakRaw);
      const healedPrimary = backing.getItem(META_SAVE_KEY);
      expect(healedPrimary).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedPrimary);
      expect((JSON.parse(healedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
    }
  });

  it('Wave-20D R64-D4 ① [P1]: hybrid legacy saves symmetrically union known, canonical, and forward-compatible extra cards across unlockedCardIds + unlockedCards even when unlockedCardIds has no known cards', () => {
    // 1a. unlockedCardIds has only forward-compatible extra card (anyKnownCard === false) + unlockedCards has known meta card & extra card
    const hybridExtraPlusKnown = {
      unlockedCardIds: ['future-expansion-card-a'],
      unlockedCards: ['chassis-cold-bore-chamber', 'future-expansion-card-b'],
    };
    const sanitizedA = migrateAndSanitizeMetaSave(hybridExtraPlusKnown);
    expect(sanitizedA.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(sanitizedA.unlockedCardIds).toContain('future-expansion-card-a');
    expect(sanitizedA.unlockedCardIds).toContain('future-expansion-card-b');
    expect(sanitizedA.unlockedCardIds.indexOf('chassis-cold-bore-chamber')).toBeLessThan(
      sanitizedA.unlockedCardIds.indexOf('future-expansion-card-a'),
    );
    expect(sanitizedA.unlockedCardIds.indexOf('future-expansion-card-a')).toBeLessThan(
      sanitizedA.unlockedCardIds.indexOf('future-expansion-card-b'),
    );
    expect(sanitizedA.onboarding.completed).toBe(true);

    const loadedA = loadMetaSave(
      createMemoryStorage({ [META_SAVE_KEY]: JSON.stringify(hybridExtraPlusKnown) }),
    );
    expect(loadedA.status).toBe('migrated');
    expect(loadedA.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(loadedA.data.unlockedCardIds).toContain('future-expansion-card-a');
    expect(loadedA.data.unlockedCardIds).toContain('future-expansion-card-b');
    expect(loadedA.data.onboarding.completed).toBe(true);

    // 1b. Extra-only in both unlockedCardIds and unlockedCards with ash -> symmetric primary-first union & deduplication
    const hybridExtrasBoth = {
      ash: 100,
      unlockedCardIds: ['future-expansion-card-a', 'future-shared'],
      unlockedCards: ['future-shared', 'future-expansion-card-b'],
    };
    const sanitizedB = migrateAndSanitizeMetaSave(hybridExtrasBoth);
    expect(sanitizedB.unlockedCardIds).toContain('future-expansion-card-a');
    expect(sanitizedB.unlockedCardIds).toContain('future-shared');
    expect(sanitizedB.unlockedCardIds).toContain('future-expansion-card-b');
    expect(sanitizedB.unlockedCardIds.filter((id) => id === 'future-shared')).toHaveLength(1);
    expect(sanitizedB.unlockedCardIds.indexOf('future-expansion-card-a')).toBeLessThan(
      sanitizedB.unlockedCardIds.indexOf('future-shared'),
    );
    expect(sanitizedB.unlockedCardIds.indexOf('future-shared')).toBeLessThan(
      sanitizedB.unlockedCardIds.indexOf('future-expansion-card-b'),
    );

    const loadedB = loadMetaSave(
      createMemoryStorage({ [META_SAVE_KEY]: JSON.stringify(hybridExtrasBoth) }),
    );
    expect(loadedB.status).toBe('migrated');
    expect(loadedB.data.unlockedCardIds).toContain('future-expansion-card-a');
    expect(loadedB.data.unlockedCardIds).toContain('future-expansion-card-b');

    // 1c. Canonical non-meta card in unlockedCards + extras in both -> canonical precedes primary extra precedes legacy extra, no false onboarding skip
    const hybridCanonicalPlusExtras = {
      unlockedCardIds: ['future-expansion-card-a'],
      unlockedCards: ['chassis-charge-capacitor', 'future-expansion-card-b'],
    };
    const sanitizedC = migrateAndSanitizeMetaSave(hybridCanonicalPlusExtras);
    expect(sanitizedC.unlockedCardIds).toContain('chassis-charge-capacitor');
    expect(sanitizedC.unlockedCardIds).toContain('future-expansion-card-a');
    expect(sanitizedC.unlockedCardIds).toContain('future-expansion-card-b');
    expect(sanitizedC.unlockedCardIds.indexOf('chassis-charge-capacitor')).toBeLessThan(
      sanitizedC.unlockedCardIds.indexOf('future-expansion-card-a'),
    );
    expect(sanitizedC.unlockedCardIds.indexOf('future-expansion-card-a')).toBeLessThan(
      sanitizedC.unlockedCardIds.indexOf('future-expansion-card-b'),
    );
    expect(sanitizedC.onboarding.completed).toBe(false);

    // 1d. 300 bloated extras in unlockedCardIds (anyKnownCard === false) + known/canonical in unlockedCards -> respects MAX_UNLOCKED_CARDS cap & strict priority
    const primaryBloatedExtras: string[] = [];
    for (let i = 0; i < 300; i += 1) {
      primaryBloatedExtras.push(`primary-extra-${String(i).padStart(3, '0')}`);
    }
    const capped = migrateAndSanitizeMetaSave({
      unlockedCardIds: primaryBloatedExtras,
      unlockedCards: [
        'chassis-cold-bore-chamber',
        'survival-emergency-purge-shield',
        'legacy-extra-overflow',
      ],
    });
    expect(capped.unlockedCardIds.length).toBe(MAX_UNLOCKED_CARDS);
    expect(capped.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    expect(capped.unlockedCardIds).toContain('survival-emergency-purge-shield');
    expect(capped.unlockedCardIds).toContain('primary-extra-000');
    expect(capped.unlockedCardIds).not.toContain('legacy-extra-overflow');
    expect(capped.unlockedCardIds.indexOf('chassis-cold-bore-chamber')).toBeLessThan(
      capped.unlockedCardIds.indexOf('survival-emergency-purge-shield'),
    );
    expect(capped.unlockedCardIds.indexOf('survival-emergency-purge-shield')).toBeLessThan(
      capped.unlockedCardIds.indexOf('primary-extra-000'),
    );

    // 1e. Unknown-only hybrid with no other valid fields still rejects as repaired_corrupt (salvagedAnyField === false)
    const unknownOnlyLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          unlockedCardIds: ['unknown-primary'],
          unlockedCards: ['unknown-legacy'],
        }),
      }),
    );
    expect(unknownOnlyLoaded.status).toBe('repaired_corrupt');
    expect(unknownOnlyLoaded.data.onboarding.completed).toBe(false);
    expect(unknownOnlyLoaded.data.unlockedCardIds).toEqual([...STARTER_CARD_IDS]);
  });

  it('Wave-20D R64-D4 ②a [P1]: retryBackupMirror() unblocks archived future .bak deadlock when META_SAVE_FUTURE_BACKUP_KEY already holds verbatim rawBackup, with 0 extra reads on normal .bak', () => {
    const v99Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 999, totalAshEarned: 999 }),
      schemaVersion: 99,
      futureRelics: ['prism-of-v99'],
    };
    const v99BakRaw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });

    // 2a. Boot with v2 primary + enveloped v99 .bak: archiving v99 into META_SAVE_FUTURE_BACKUP_KEY succeeds,
    //     then .bak overwrite fails quota -> retryBackupMirror() unblocks and heals .bak cleanly once writable
    {
      const v2Raw = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 210, totalAshEarned: 210 })),
      );
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v99BakRaw,
      });
      let blockBak = true;
      let getCalls = 0;
      let setCalls = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => {
          getCalls += 1;
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          setCalls += 1;
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getState().ash).toBe(210);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      blockBak = false;
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBefore = store.getRevision();
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_KEY)).toBe(v2Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);

      // Fast-path no-op after heal
      getCalls = 0;
      setCalls = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(getCalls).toBe(0);
      expect(setCalls).toBe(0);

      // O(1) idle syncFromStorage()
      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpy).not.toHaveBeenCalled();
      } finally {
        parseSpy.mockRestore();
      }
    }

    // 2b. Live settleRun archives future v99 .bak -> primary writes v2 -> .bak fails quota -> retryBackupMirror() heals .bak
    {
      const backing = createMemoryStorage();
      let blockBak = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      store.settleRun({ outcome: 'defeat', finalTide: 2, kills: 10 });
      expect(store.getLastSaveResult().ok).toBe(true);

      // External writer puts v99 in .bak, then quota blocks .bak while future.bak & primary remain writable
      backing.setItem(META_SAVE_BACKUP_KEY, v99BakRaw);
      blockBak = true;
      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      const settledPrimary = backing.getItem(META_SAVE_KEY);
      expect(settledPrimary).not.toBeNull();
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      blockBak = false;
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(settledPrimary);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99BakRaw);
    }

    // 2c. Guard: mismatched/divergent future.bak OR SecurityError reading future.bak keeps future .bak protected,
    //     and normal v2 .bak triggers 0 reads of META_SAVE_FUTURE_BACKUP_KEY
    {
      const otherV99Payload = {
        ...v99Payload,
        ash: 1234,
        totalAshEarned: 1234,
        futureRelics: ['other-v99-relic'],
      };
      const otherV99Raw = JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(otherV99Payload),
        payload: otherV99Payload,
      });
      const backing = createMemoryStorage();
      let blockBak = true;
      let throwFutureRead = false;
      let futureKeyReads = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            futureKeyReads += 1;
            if (throwFutureRead) {
              throw new DOMException('Future archive locked', 'SecurityError');
            }
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 15 });
      blockBak = false;

      // Mismatched future.bak -> protected
      backing.setItem(META_SAVE_BACKUP_KEY, v99BakRaw);
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, otherV99Raw);
      expect(store.retryBackupMirror()).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(store.getLastSaveResult().ok).toBe(false);

      // SecurityError reading future.bak -> protected without throwing
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v99BakRaw);
      throwFutureRead = true;
      expect(store.retryBackupMirror()).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(store.getLastSaveResult().ok).toBe(false);
      throwFutureRead = false;

      // Normal v2 .bak -> 0 reads of META_SAVE_FUTURE_BACKUP_KEY
      const olderV2Raw = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 1, totalAshEarned: 1 })),
      );
      backing.setItem(META_SAVE_BACKUP_KEY, olderV2Raw);
      futureKeyReads = 0;
      expect(store.retryBackupMirror()).toBe(true);
      expect(futureKeyReads).toBe(0);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));
    }
  });

  it('Wave-20D R64-D4 ②b [P1]: retryBackupMirror() mirrors newly synced cross-tab primary to stale/null .bak in a single call while preserving un-archived future .bak protection', () => {
    const v99Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 999, totalAshEarned: 999 }),
      schemaVersion: 99,
      futureRelics: ['prism-of-v99'],
    };
    const v99BakRaw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });

    // 2d. Cross-tab primary update with null or stale .bak before retryBackupMirror() ->
    //     syncs state AND mirrors the newly synced primary to .bak in ONE single retryBackupMirror() call
    for (const staleBackupMode of ['null', 'stale-primary'] as const) {
      const backing = createMemoryStorage();
      let blockBak = true;
      let getCalls = 0;
      let setCalls = 0;
      const tabA = new MetaProgressionStore({
        getItem: (k) => {
          getCalls += 1;
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          setCalls += 1;
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      tabA.settleRun({ outcome: 'defeat', finalTide: 3, kills: 15 });
      const encodedA = backing.getItem(META_SAVE_KEY)!;
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().primarySaved).toBe(true);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);

      // Tab B writes newer valid v2 primary while .bak stays null or stale encodedA
      const encodedB = JSON.stringify(
        createMetaSaveEnvelope(
          migrateAndSanitizeMetaSave({
            ash: 320,
            totalAshEarned: 320,
            stats: { runsCompleted: 4, victories: 1, bestTide: 12, totalKills: 260 },
          }),
        ),
      );
      backing.setItem(META_SAVE_KEY, encodedB);
      if (staleBackupMode === 'null') {
        backing.removeItem(META_SAVE_BACKUP_KEY);
      } else {
        backing.setItem(META_SAVE_BACKUP_KEY, encodedA);
      }
      blockBak = false;

      const observedResults: boolean[] = [];
      tabA.subscribe(() => {
        observedResults.push(tabA.getLastSaveResult().ok);
      });
      const revBefore = tabA.getRevision();

      expect(tabA.retryBackupMirror(), `mode=${staleBackupMode}`).toBe(true);
      expect(tabA.getState().ash).toBe(320);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(encodedB);
      expect(tabA.getLastSaveResult()).toEqual({ ok: true });
      expect(tabA.getRevision()).toBe(revBefore + 1);
      expect(observedResults).toEqual([true]);

      // Subsequent retry is O(1) no-op
      getCalls = 0;
      setCalls = 0;
      expect(tabA.retryBackupMirror()).toBe(false);
      expect(getCalls).toBe(0);
      expect(setCalls).toBe(0);
    }

    // 2e. Cross-tab primary update edge cases: still-blocked quota, un-archived v99 .bak, and archived v99 .bak
    {
      const encodedB = JSON.stringify(
        createMetaSaveEnvelope(
          migrateAndSanitizeMetaSave({
            ash: 410,
            totalAshEarned: 410,
            stats: { runsCompleted: 5, victories: 1, bestTide: 14, totalKills: 310 },
          }),
        ),
      );

      // 2e-i: .bak still throws quota during cross-tab retry -> syncs state, updates error, then heals once quota clears
      const qBacking = createMemoryStorage();
      let qBlockBak = true;
      let qErrMsg = 'QuotaExceededError: cross-tab attempt 1';
      const qTabA = new MetaProgressionStore({
        getItem: (k) => qBacking.getItem(k),
        setItem: (k, v) => {
          if (qBlockBak && k === META_SAVE_BACKUP_KEY) {
            const err = new Error(qErrMsg);
            err.name = 'QuotaExceededError';
            throw err;
          }
          qBacking.setItem(k, v);
        },
        removeItem: (k) => qBacking.removeItem(k),
      });
      qTabA.settleRun({ outcome: 'defeat', finalTide: 2, kills: 10 });
      qBacking.setItem(META_SAVE_KEY, encodedB);
      qBacking.removeItem(META_SAVE_BACKUP_KEY);
      qErrMsg = 'QuotaExceededError: cross-tab attempt 2';

      expect(qTabA.retryBackupMirror()).toBe(true);
      expect(qTabA.getState().ash).toBe(410);
      expect(qTabA.getLastSaveResult().ok).toBe(false);
      expect(qTabA.getLastSaveResult().error).toContain('cross-tab attempt 2');
      expect(qBacking.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

      qBlockBak = false;
      expect(qTabA.retryBackupMirror()).toBe(true);
      expect(qTabA.getLastSaveResult()).toEqual({ ok: true });
      expect(qBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(encodedB);

      // 2e-ii: un-archived v99 .bak stays protected during cross-tab primary update
      const unarchBacking = createMemoryStorage();
      let unarchBlockBak = true;
      let unarchBakWrites = 0;
      const unarchTabA = new MetaProgressionStore({
        getItem: (k) => unarchBacking.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY) {
            unarchBakWrites += 1;
            if (unarchBlockBak) {
              throw new DOMException('Quota exceeded', 'QuotaExceededError');
            }
          }
          unarchBacking.setItem(k, v);
        },
        removeItem: (k) => unarchBacking.removeItem(k),
      });
      unarchTabA.settleRun({ outcome: 'defeat', finalTide: 2, kills: 10 });
      unarchBlockBak = false;
      unarchBacking.setItem(META_SAVE_KEY, encodedB);
      unarchBacking.setItem(META_SAVE_BACKUP_KEY, v99BakRaw);
      unarchBakWrites = 0;

      expect(unarchTabA.retryBackupMirror()).toBe(true);
      expect(unarchTabA.getState().ash).toBe(410);
      expect(unarchBakWrites).toBe(0);
      expect(unarchBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(unarchTabA.getLastSaveResult().ok).toBe(false);

      // 2e-iii: once v99BakRaw IS verbatim archived in META_SAVE_FUTURE_BACKUP_KEY, cross-tab retry heals .bak in one call
      unarchBacking.setItem(META_SAVE_FUTURE_BACKUP_KEY, v99BakRaw);
      expect(unarchTabA.retryBackupMirror()).toBe(true);
      expect(unarchBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(encodedB);
      expect(unarchBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(unarchTabA.getLastSaveResult()).toEqual({ ok: true });
    }
  });

  it('Wave-21C R5 BUG-1b [P1]: retryBackupMirror() unblocks higher-precedence future v4 primary over older future v3 .bak while preserving lower/un-enveloped future guards', () => {
    const v3Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 333, totalAshEarned: 333 }),
      schemaVersion: 3,
      v3Relics: ['old-v3-relic'],
    };
    const v3EnvRaw = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3Payload),
      payload: v3Payload,
    });
    const v3NewerPayload = {
      ...migrateAndSanitizeMetaSave({ ash: 388, totalAshEarned: 388 }),
      schemaVersion: 3,
      v3Relics: ['old-v3-relic', 'newer-v3-relic'],
    };
    const v3NewerEnvRaw = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3NewerPayload),
      payload: v3NewerPayload,
    });
    const v4Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 4444, totalAshEarned: 4444 }),
      schemaVersion: 4,
      v4Relic: 'keep-v4-verbatim',
    };
    const v4EnvRaw = JSON.stringify({
      v: 4,
      checksum: computeMetaChecksum(v4Payload),
      payload: v4Payload,
    });
    const v3RawObj = JSON.stringify({
      schemaVersion: 3,
      ash: 311,
      totalAshEarned: 311,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      v3RawTag: 'old-raw-v3',
    });
    const v4RawObj = JSON.stringify({
      schemaVersion: 4,
      ash: 411,
      totalAshEarned: 411,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      v4RawTag: 'newer-raw-v4',
    });

    // 1. Repro B: valid checksummed v4 primary + older v3 .bak + boot .bak QuotaExceededError ->
    //    retryBackupMirror() MUST unblock and mirror v4 verbatim to .bak with 0 future.bak reads!
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v4EnvRaw,
        [META_SAVE_BACKUP_KEY]: v3EnvRaw,
      });
      let blockBak = true;
      let futureKeyReads = 0;
      let getCalls = 0;
      let setCalls = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => {
          getCalls += 1;
          if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            futureKeyReads += 1;
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          setCalls += 1;
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(4444);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvRaw);

      blockBak = false;
      futureKeyReads = 0;
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBefore = store.getRevision();

      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_KEY)).toBe(v4EnvRaw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v4EnvRaw);
      expect(futureKeyReads).toBe(0);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);

      // Subsequent retryBackupMirror() is O(1) fast-path no-op (0 reads, 0 writes)
      getCalls = 0;
      setCalls = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(getCalls).toBe(0);
      expect(setCalls).toBe(0);

      // Idle syncFromStorage() is O(1) with 0 JSON.parse
      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpy).not.toHaveBeenCalled();
      } finally {
        parseSpy.mockRestore();
      }
    }

    // 2. Same-version newer future v3 env primary over stale v3 env .bak -> allowed after boot quota clears
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v3NewerEnvRaw,
        [META_SAVE_BACKUP_KEY]: v3EnvRaw,
      });
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      blockBak = false;
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3NewerEnvRaw);
    }

    // 3. Un-enveloped v4 raw primary over un-enveloped v3 raw .bak -> allowed (matches shouldMirrorFutureToBackup)
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v4RawObj,
        [META_SAVE_BACKUP_KEY]: v3RawObj,
      });
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      blockBak = false;
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v4RawObj);
    }

    // 4. Guard: un-enveloped v4 raw primary MUST NEVER clobber valid checksummed v3 envelope .bak (0 writes!)
    {
      const backing = createMemoryStorage({ [META_SAVE_KEY]: v4RawObj });
      let blockBak = true;
      let writesAfterBoot = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          if (!blockBak) {
            writesAfterBoot += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      blockBak = false;
      backing.setItem(META_SAVE_BACKUP_KEY, v3EnvRaw);
      writesAfterBoot = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(writesAfterBoot).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvRaw);
      expect(store.getLastSaveResult().ok).toBe(false);
    }

    // 5. Guard: lower enveloped v3 primary MUST NEVER clobber higher enveloped v4 .bak (0 writes!)
    {
      const backing = createMemoryStorage({ [META_SAVE_KEY]: v3EnvRaw });
      let blockBak = true;
      let writesAfterBoot = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          if (!blockBak) {
            writesAfterBoot += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      blockBak = false;
      backing.setItem(META_SAVE_BACKUP_KEY, v4EnvRaw);
      writesAfterBoot = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(writesAfterBoot).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v4EnvRaw);
      expect(store.getLastSaveResult().ok).toBe(false);
    }

    // 6. Guard: lower un-enveloped v3 raw primary MUST NEVER clobber higher un-enveloped v4 raw .bak (0 writes!)
    {
      const backing = createMemoryStorage({ [META_SAVE_KEY]: v3RawObj });
      let blockBak = true;
      let writesAfterBoot = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          if (!blockBak) {
            writesAfterBoot += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      blockBak = false;
      backing.setItem(META_SAVE_BACKUP_KEY, v4RawObj);
      writesAfterBoot = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(writesAfterBoot).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v4RawObj);
      expect(store.getLastSaveResult().ok).toBe(false);
    }

    // 7. Pure helper canRetryMirrorOverFutureBackup() exact precedence matrix
    const v2EnvRaw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 })),
    );
    expect(canRetryMirrorOverFutureBackup(v4EnvRaw, v3EnvRaw)).toBe(true);
    expect(canRetryMirrorOverFutureBackup(v3NewerEnvRaw, v3EnvRaw)).toBe(true);
    expect(canRetryMirrorOverFutureBackup(v4RawObj, v3RawObj)).toBe(true);
    expect(canRetryMirrorOverFutureBackup(v3EnvRaw, v4RawObj)).toBe(true);
    expect(canRetryMirrorOverFutureBackup(v4RawObj, v3EnvRaw)).toBe(false);
    expect(canRetryMirrorOverFutureBackup(v3EnvRaw, v4EnvRaw)).toBe(false);
    expect(canRetryMirrorOverFutureBackup(v3RawObj, v4RawObj)).toBe(false);
    expect(canRetryMirrorOverFutureBackup(v2EnvRaw, v3EnvRaw)).toBe(false);
  });

  it('Wave-21C R66-D2 ① [P1]: boot META_SAVE_FUTURE_BACKUP_KEY archive QuotaExceededError recovers via retryBackupMirror() (archiving v99 verbatim & healing .bak) while keeping external planted v99 .bak strictly 0-write protected', () => {
    const v2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 260, totalAshEarned: 260 })),
    );
    const v99Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 999, totalAshEarned: 999 }),
      schemaVersion: 99,
      futureRelics: ['prism-of-v99'],
    };
    const v99BakRaw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });
    const otherV99Payload = {
      ...v99Payload,
      ash: 1999,
      totalAshEarned: 1999,
      futureRelics: ['other-v99-relic'],
    };
    const otherV99Raw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(otherV99Payload),
      payload: otherV99Payload,
    });
    const v100Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 10000, totalAshEarned: 10000 }),
      schemaVersion: 100,
      futureRelics: ['crown-of-v100'],
    };
    const v100Raw = JSON.stringify({
      v: 100,
      checksum: computeMetaChecksum(v100Payload),
      payload: v100Payload,
    });

    // 1. Boot archive QuotaExceededError -> still-blocked retry keeps 0 .bak writes -> quota recovery archives v99 verbatim & heals .bak
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v99BakRaw,
      });
      let blockFutureArchive = true;
      let getCalls = 0;
      let setCalls = 0;
      let bakWrites = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => {
          getCalls += 1;
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          setCalls += 1;
          if (k === META_SAVE_FUTURE_BACKUP_KEY && blockFutureArchive) {
            throw new DOMException('Archive quota exceeded', 'QuotaExceededError');
          }
          if (k === META_SAVE_BACKUP_KEY) {
            bakWrites += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(260);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);

      // Still failing archive quota -> returns false cleanly with 0 .bak writes
      bakWrites = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(bakWrites).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      // Quota clears -> archives v99 verbatim into future.bak AND mirrors v2 to .bak in ONE call!
      blockFutureArchive = false;
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBefore = store.getRevision();
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(backing.getItem(META_SAVE_KEY)).toBe(v2Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);

      // Fast-path no-op after heal (0 reads, 0 writes)
      getCalls = 0;
      setCalls = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(getCalls).toBe(0);
      expect(setCalls).toBe(0);

      // Idle syncFromStorage() stays O(1) with 0 JSON.parse
      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpy).not.toHaveBeenCalled();
      } finally {
        parseSpy.mockRestore();
      }
    }

    // 2. Two-stage partial fault: boot archive fails -> archive recovers while .bak still fails -> .bak recovers
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v99BakRaw,
      });
      let blockFutureArchive = true;
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY && blockFutureArchive) {
            throw new DOMException('Archive quota exceeded', 'QuotaExceededError');
          }
          if (k === META_SAVE_BACKUP_KEY && blockBak) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      blockFutureArchive = false;
      expect(store.retryBackupMirror()).toBe(false);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(store.getLastSaveResult().ok).toBe(false);

      blockBak = false;
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);
    }

    // 3. Strictly higher-precedence v100 already in future.bak -> NEVER downgrades future.bak, still heals .bak cleanly (even across two-stage .bak quota fault!)
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v99BakRaw,
      });
      let blockFutureArchive = true;
      let blockBak = true;
      let futureWrites = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            futureWrites += 1;
            if (blockFutureArchive) {
              throw new DOMException('Archive quota exceeded', 'QuotaExceededError');
            }
          }
          if (k === META_SAVE_BACKUP_KEY && blockBak) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      blockFutureArchive = false;
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v100Raw);
      futureWrites = 0;

      // .bak still fails quota -> must NOT downgrade v100 and keeps pendingFutureArchiveRaw armed for next retry
      expect(store.retryBackupMirror()).toBe(false);
      expect(futureWrites).toBe(0);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v100Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);

      // .bak becomes writable -> heals .bak to v2 with 0 writes to future.bak (preserving v100!)
      blockBak = false;
      expect(store.retryBackupMirror()).toBe(true);
      expect(futureWrites).toBe(0);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v100Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
    }

    // 4. Equal-precedence DIFFERENT v99 already in future.bak -> refuses to clobber either v99 (0 writes!)
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v99BakRaw,
      });
      let blockFutureArchive = true;
      let writesAfterBoot = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY && blockFutureArchive) {
            throw new DOMException('Archive quota exceeded', 'QuotaExceededError');
          }
          if (!blockFutureArchive) {
            writesAfterBoot += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      blockFutureArchive = false;
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, otherV99Raw);
      writesAfterBoot = 0;

      expect(store.retryBackupMirror()).toBe(false);
      expect(writesAfterBoot).toBe(0);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(otherV99Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(store.getLastSaveResult().ok).toBe(false);
    }

    // 5. Non-boot externally planted v99 .bak (pendingFutureArchiveRaw === null) stays strictly 0-write protected!
    {
      const backing = createMemoryStorage();
      let blockBak = true;
      let writesAfterRecovery = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY && blockBak) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          if (!blockBak) {
            writesAfterRecovery += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 15 });
      blockBak = false;
      backing.setItem(META_SAVE_BACKUP_KEY, v99BakRaw);
      writesAfterRecovery = 0;

      expect(store.retryBackupMirror()).toBe(false);
      expect(writesAfterRecovery).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      expect(store.getLastSaveResult().ok).toBe(false);
    }
  });

  it('Wave-22B R6 P1 [1/4]: boot & settleRun with v2 primary + v3 .bak + strictly higher-precedence v4 future.bak recover cleanly via retryBackupMirror() without deadlock', () => {
    const v2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 210, totalAshEarned: 210 })),
    );
    const v3Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 310, totalAshEarned: 310 }),
      schemaVersion: 3,
      futureRelics: ['relic-v3'],
    };
    const v3EnvRaw = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3Payload),
      payload: v3Payload,
    });
    const v3RawObj = JSON.stringify(v3Payload);
    const v4Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 440, totalAshEarned: 440 }),
      schemaVersion: 4,
      futureRelics: ['relic-v4'],
    };
    const v4EnvRaw = JSON.stringify({
      v: 4,
      checksum: computeMetaChecksum(v4Payload),
      payload: v4Payload,
    });

    // 1a. settleRun (R6 Repro 1): v2 primary + v3EnvRaw .bak + v4EnvRaw future.bak + .bak quota fault -> quota clears -> retryBackupMirror() heals .bak to settled v2
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v3EnvRaw,
        [META_SAVE_FUTURE_BACKUP_KEY]: v4EnvRaw,
      });
      let blockBak = true;
      let getCalls = 0;
      let setCalls = 0;
      let futureWrites = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => {
          getCalls += 1;
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          setCalls += 1;
          if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            futureWrites += 1;
          }
          if (k === META_SAVE_BACKUP_KEY && blockBak) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 15 });
      const settledPrimaryRaw = backing.getItem(META_SAVE_KEY);
      expect(settledPrimaryRaw).not.toBeNull();
      expect(settledPrimaryRaw).not.toBe(v2Raw);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvRaw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v4EnvRaw);
      expect(futureWrites).toBe(0);

      blockBak = false;
      futureWrites = 0;
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBefore = store.getRevision();
      expect(store.retryBackupMirror()).toBe(true);
      expect(futureWrites).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(settledPrimaryRaw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v4EnvRaw);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);

      // Fast-path no-op after heal
      getCalls = 0;
      setCalls = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(getCalls).toBe(0);
      expect(setCalls).toBe(0);
    }

    // 1b. Boot with v2 primary + v3EnvRaw .bak + v4EnvRaw future.bak + .bak quota fault -> heals .bak to v2 with 1 future.bak read & 0 future.bak writes
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v3EnvRaw,
        [META_SAVE_FUTURE_BACKUP_KEY]: v4EnvRaw,
      });
      let blockBak = true;
      let futureReads = 0;
      let futureWrites = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            futureReads += 1;
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            futureWrites += 1;
          }
          if (k === META_SAVE_BACKUP_KEY && blockBak) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvRaw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v4EnvRaw);
      expect(futureWrites).toBe(0);

      blockBak = false;
      futureReads = 0;
      futureWrites = 0;
      let notifs = 0;
      store.subscribe(() => {
        notifs += 1;
      });
      const revBefore = store.getRevision();
      expect(store.retryBackupMirror()).toBe(true);
      expect(futureReads).toBe(1);
      expect(futureWrites).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v4EnvRaw);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(store.getRevision()).toBe(revBefore + 1);
      expect(notifs).toBe(1);
    }

    // 1c. Boot with v2 primary + un-enveloped v3RawObj .bak + enveloped v3EnvRaw future.bak + .bak quota fault -> heals .bak to v2
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v3RawObj,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvRaw,
      });
      let blockBak = true;
      let futureWrites = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            futureWrites += 1;
          }
          if (k === META_SAVE_BACKUP_KEY && blockBak) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLastSaveResult().ok).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3RawObj);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvRaw);

      blockBak = false;
      futureWrites = 0;
      expect(store.retryBackupMirror()).toBe(true);
      expect(futureWrites).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvRaw);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
    }
  });

  it('Wave-22B R6 P1 [2/4]: equal-precedence divergent v3 envelopes (v3EnvA in .bak, distinct v3EnvB in future.bak) remain strictly 0-write protected', () => {
    const v2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 210, totalAshEarned: 210 })),
    );
    const v3PayloadA = {
      ...migrateAndSanitizeMetaSave({ ash: 310, totalAshEarned: 310 }),
      schemaVersion: 3,
      futureRelics: ['relic-v3-a'],
    };
    const v3EnvA = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3PayloadA),
      payload: v3PayloadA,
    });
    const v3PayloadB = {
      ...migrateAndSanitizeMetaSave({ ash: 390, totalAshEarned: 390 }),
      schemaVersion: 3,
      futureRelics: ['relic-v3-b'],
    };
    const v3EnvB = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3PayloadB),
      payload: v3PayloadB,
    });

    // 2a. settleRun path
    {
      const backing = createMemoryStorage();
      let blockBak = true;
      let writes = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY && blockBak) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          if (!blockBak) {
            writes += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 2, kills: 10 });
      blockBak = false;
      backing.setItem(META_SAVE_BACKUP_KEY, v3EnvA);
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v3EnvB);
      writes = 0;

      expect(store.retryBackupMirror()).toBe(false);
      expect(writes).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);
      expect(store.getLastSaveResult().ok).toBe(false);
    }

    // 2b. boot path
    {
      const bootBacking = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v3EnvA,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvB,
      });
      let bootBlockBak = true;
      let bootWritesAfterRecovery = 0;
      const bootStore = new MetaProgressionStore({
        getItem: (k) => bootBacking.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY && bootBlockBak) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          if (!bootBlockBak) {
            bootWritesAfterRecovery += 1;
          }
          bootBacking.setItem(k, v);
        },
        removeItem: (k) => bootBacking.removeItem(k),
      });

      bootBlockBak = false;
      bootWritesAfterRecovery = 0;
      expect(bootStore.retryBackupMirror()).toBe(false);
      expect(bootWritesAfterRecovery).toBe(0);
      expect(bootBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(bootBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);
      expect(bootStore.getLastSaveResult().ok).toBe(false);
    }
  });

  it('Wave-22B R6 P1 [3/4]: lower-precedence v2 / un-enveloped v3 / enveloped v3 / un-enveloped v99 / corrupt JSON in future.bak vs enveloped v4 in .bak remain strictly 0-write protected', () => {
    const v2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 210, totalAshEarned: 210 })),
    );
    const v3Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 310, totalAshEarned: 310 }),
      schemaVersion: 3,
      futureRelics: ['relic-v3'],
    };
    const v3EnvRaw = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3Payload),
      payload: v3Payload,
    });
    const v3RawObj = JSON.stringify(v3Payload);
    const v4Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 440, totalAshEarned: 440 }),
      schemaVersion: 4,
      futureRelics: ['relic-v4'],
    };
    const v4EnvRaw = JSON.stringify({
      v: 4,
      checksum: computeMetaChecksum(v4Payload),
      payload: v4Payload,
    });
    const v99RawObj = JSON.stringify({
      ...migrateAndSanitizeMetaSave({ ash: 990, totalAshEarned: 990 }),
      schemaVersion: 99,
      futureRelics: ['relic-v99'],
    });

    const lowerPrecedenceArchives = [
      v2Raw,
      v3RawObj,
      v3EnvRaw,
      v99RawObj,
      '{corrupt-json',
    ] as const;
    for (const archiveRaw of lowerPrecedenceArchives) {
      const backing = createMemoryStorage();
      let blockBak = true;
      let writes = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY && blockBak) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          if (!blockBak) {
            writes += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 12 });
      blockBak = false;
      backing.setItem(META_SAVE_BACKUP_KEY, v4EnvRaw);
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, archiveRaw);
      writes = 0;

      expect(store.retryBackupMirror()).toBe(false);
      expect(writes).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v4EnvRaw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(archiveRaw);
      expect(store.getLastSaveResult().ok).toBe(false);
    }

    // Pure helper isFutureBackupAlreadyArchivedOrSuperseded() exact precedence matrix
    const v3PayloadOther = {
      ...v3Payload,
      ash: 350,
      totalAshEarned: 350,
      futureRelics: ['relic-v3-other'],
    };
    const v3EnvOther = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3PayloadOther),
      payload: v3PayloadOther,
    });
    expect(isFutureBackupAlreadyArchivedOrSuperseded(v3EnvRaw, null)).toBe(false);
    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      expect(isFutureBackupAlreadyArchivedOrSuperseded(v3EnvRaw, v3EnvRaw)).toBe(true);
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      parseSpy.mockRestore();
    }
    expect(isFutureBackupAlreadyArchivedOrSuperseded(v3EnvRaw, v4EnvRaw)).toBe(true);
    expect(isFutureBackupAlreadyArchivedOrSuperseded(v3RawObj, v3EnvRaw)).toBe(true);
    expect(isFutureBackupAlreadyArchivedOrSuperseded(v3RawObj, v99RawObj)).toBe(true);
    expect(isFutureBackupAlreadyArchivedOrSuperseded(v3EnvRaw, v3EnvOther)).toBe(false);
    expect(isFutureBackupAlreadyArchivedOrSuperseded(v4EnvRaw, v3EnvRaw)).toBe(false);
    expect(isFutureBackupAlreadyArchivedOrSuperseded(v4EnvRaw, v99RawObj)).toBe(false);
    expect(isFutureBackupAlreadyArchivedOrSuperseded(v4EnvRaw, v2Raw)).toBe(false);
    expect(isFutureBackupAlreadyArchivedOrSuperseded(v2Raw, v4EnvRaw)).toBe(false);
    expect(isFutureBackupAlreadyArchivedOrSuperseded(v4EnvRaw, '{corrupt-json')).toBe(false);
  });

  it('Wave-22B Wave-21C P3 [4/4]: 3-step boot archive recovery keeps pendingFutureArchiveRaw armed until .bak write succeeds (external upgrade to v100 heals with 0 future.bak writes & external eviction re-archives v99)', () => {
    const v2Raw = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 210, totalAshEarned: 210 })),
    );
    const v99Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 990, totalAshEarned: 990 }),
      schemaVersion: 99,
      futureRelics: ['relic-v99'],
    };
    const v99EnvRaw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });
    const v100Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 1000, totalAshEarned: 1000 }),
      schemaVersion: 100,
      futureRelics: ['relic-v100'],
    };
    const v100EnvRaw = JSON.stringify({
      v: 100,
      checksum: computeMetaChecksum(v100Payload),
      payload: v100Payload,
    });

    // 4a. External upgrades future.bak to v100 between Retry #1 and Retry #2 -> heals .bak to v2 preserving v100 with 0 future.bak writes
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v99EnvRaw,
      });
      let blockFutureArchive = true;
      let blockBak = true;
      let futureWrites = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            futureWrites += 1;
            if (blockFutureArchive) {
              throw new DOMException('Archive quota exceeded', 'QuotaExceededError');
            }
          }
          if (k === META_SAVE_BACKUP_KEY && blockBak) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      expect(store.getLastSaveResult().ok).toBe(false);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99EnvRaw);

      // Retry #1: future.bak writable, .bak still fails quota -> archives v99 verbatim
      blockFutureArchive = false;
      expect(store.retryBackupMirror()).toBe(false);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvRaw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99EnvRaw);
      expect(store.getLastSaveResult().ok).toBe(false);

      // External upgrades future.bak to v100; .bak quota clears
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v100EnvRaw);
      blockBak = false;
      futureWrites = 0;

      // Retry #2: heals .bak to v2 while preserving v100 in future.bak with 0 future.bak writes
      expect(store.retryBackupMirror()).toBe(true);
      expect(futureWrites).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v100EnvRaw);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
    }

    // 4b. External evicts future.bak between Retry #1 and Retry #2 -> re-archives v99 verbatim & heals .bak because pendingFutureArchiveRaw stayed armed until .bak write succeeded
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v99EnvRaw,
      });
      let blockFutureArchive = true;
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY && blockFutureArchive) {
            throw new DOMException('Archive quota exceeded', 'QuotaExceededError');
          }
          if (k === META_SAVE_BACKUP_KEY && blockBak) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      blockFutureArchive = false;
      expect(store.retryBackupMirror()).toBe(false);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvRaw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99EnvRaw);

      backing.removeItem(META_SAVE_FUTURE_BACKUP_KEY);
      blockBak = false;

      expect(store.retryBackupMirror()).toBe(true);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99EnvRaw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
    }
  });

  it('Wave-23A R7-A BUG-R7A-3 [P2]: hybrid legacy v0/v1 saves with tutorialCompleted and partial onboarding fall back completed to tutorialCompleted while preserving explicit onboarding.completed precedence and v2 roundtrip stability', () => {
    // 1. Zero-progress hybrid with tutorialCompleted: true + partial onboarding (missing completed) -> respects tutorialCompleted: true
    const hybridTruePartial = migrateAndSanitizeMetaSave({
      ash: 0,
      tutorialCompleted: true,
      onboarding: { aimed: true },
    });
    expect(hybridTruePartial.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // 2. Progress-bearing hybrid with tutorialCompleted: false + partial onboarding -> respects tutorialCompleted: false (does NOT flip via hasProgress)
    const hybridFalsePartial = migrateAndSanitizeMetaSave({
      ash: 100,
      tutorialCompleted: false,
      onboarding: { aimed: true },
    });
    expect(hybridFalsePartial.ash).toBe(100);
    expect(hybridFalsePartial.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: false,
    });

    // 3. Corrupted non-boolean onboarding.completed falls back to valid tutorialCompleted (both true & false)
    const hybridCorruptCompletedTrue = migrateAndSanitizeMetaSave({
      ash: 0,
      tutorialCompleted: true,
      onboarding: { completed: 'bad', aimed: true },
    });
    expect(hybridCorruptCompletedTrue.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    const hybridCorruptCompletedFalse = migrateAndSanitizeMetaSave({
      ash: 100,
      tutorialCompleted: false,
      onboarding: { completed: 'bad', aimed: true },
    });
    expect(hybridCorruptCompletedFalse.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: false,
    });

    // 4. Explicit valid boolean onboarding.completed STILL takes precedence over tutorialCompleted
    const explicitFalseOverTutTrueZero = migrateAndSanitizeMetaSave({
      ash: 0,
      tutorialCompleted: true,
      onboarding: { completed: false, aimed: true },
    });
    expect(explicitFalseOverTutTrueZero.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: false,
    });

    const explicitFalseOverTutTrueWithProgress = migrateAndSanitizeMetaSave({
      ash: 100,
      tutorialCompleted: true,
      onboarding: { completed: false, aimed: true },
    });
    expect(explicitFalseOverTutTrueWithProgress.onboarding).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: false,
    });

    const explicitTrueOverTutFalse = migrateAndSanitizeMetaSave({
      ash: 0,
      tutorialCompleted: false,
      onboarding: { completed: true, aimed: false },
    });
    expect(explicitTrueOverTutFalse.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // 5. All 3 sub-steps true still auto-completes onboarding even with tutorialCompleted: false, and empty/all-invalid onboarding falls back cleanly
    const allStepsTrueWithTutFalse = migrateAndSanitizeMetaSave({
      ash: 0,
      tutorialCompleted: false,
      onboarding: { aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    expect(allStepsTrueWithTutFalse.onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    const emptyObjWithTutFalse = migrateAndSanitizeMetaSave({
      ash: 100,
      tutorialCompleted: false,
      onboarding: {},
    });
    expect(emptyObjWithTutFalse.onboarding).toEqual({
      completed: false,
      aimed: false,
      shiftedThrottle: false,
      pickedCard: false,
    });

    // 6. Legacy v0 un-enveloped loadMetaSave() -> migrates with sourceVersion: 0, persists canonical v2, and roundtrips stably on reload
    {
      const v0TrueStorage = createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          ash: 0,
          tutorialCompleted: true,
          onboarding: { aimed: true },
        }),
      });
      const loadedV0True = loadMetaSave(v0TrueStorage);
      expect(loadedV0True.status).toBe('migrated');
      expect(loadedV0True.sourceVersion).toBe(0);
      expect(loadedV0True.persistResult).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(loadedV0True.data.onboarding).toEqual({
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      });

      const persistedRaw = v0TrueStorage.getItem(META_SAVE_KEY);
      expect(persistedRaw).not.toBeNull();
      expect(v0TrueStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(persistedRaw);
      const reloadedV0True = loadMetaSave(v0TrueStorage);
      expect(reloadedV0True.status).toBe('ok');
      expect(reloadedV0True.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
      expect(reloadedV0True.data).toEqual(loadedV0True.data);
      expect(v0TrueStorage.getItem(META_SAVE_KEY)).toBe(persistedRaw);
    }

    // 7. Checksummed v1 envelope with hybrid tutorialCompleted: false + partial onboarding -> migrates with sourceVersion: 1 & roundtrips stably
    {
      const v1HybridPayload = {
        schemaVersion: 1,
        ash: 100,
        totalAshEarned: 100,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        unlockedCardIds: [...STARTER_CARD_IDS],
        bonusLevels: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 1, victories: 0, bestTide: 4, totalKills: 30 },
        tutorialCompleted: false,
        onboarding: { aimed: true },
      };
      const v1Storage = createMemoryStorage({
        [META_SAVE_KEY]: JSON.stringify({
          v: 1,
          checksum: computeMetaChecksum(v1HybridPayload),
          payload: v1HybridPayload,
        }),
      });
      const loadedV1 = loadMetaSave(v1Storage);
      expect(loadedV1.status).toBe('migrated');
      expect(loadedV1.sourceVersion).toBe(1);
      expect(loadedV1.persistResult).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(loadedV1.data.onboarding).toEqual({
        completed: false,
        aimed: true,
        shiftedThrottle: false,
        pickedCard: false,
      });

      const persistedV2Raw = v1Storage.getItem(META_SAVE_KEY);
      expect(persistedV2Raw).not.toBeNull();
      expect(v1Storage.getItem(META_SAVE_BACKUP_KEY)).toBe(persistedV2Raw);
      const reloadedV1 = loadMetaSave(v1Storage);
      expect(reloadedV1.status).toBe('ok');
      expect(reloadedV1.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
      expect(reloadedV1.data).toEqual(loadedV1.data);
      expect(v1Storage.getItem(META_SAVE_KEY)).toBe(persistedV2Raw);
    }

    // 8. Corrupted envelope salvage preserves explicit tutorialCompleted: false + partial onboarding (hasExplicitOnboarding && !onboardingSynthesizedFromProgress)
    {
      const corruptHybridRaw = JSON.stringify({
        v: 2,
        checksum: '00000000',
        payload: {
          schemaVersion: 2,
          ash: 100,
          tutorialCompleted: false,
          onboarding: { aimed: true },
        },
      });
      const salvaged = salvageCorruptedMetaSavePair(corruptHybridRaw, null);
      expect(salvaged.salvagedAnyField).toBe(true);
      expect(salvaged.hasExplicitOnboarding).toBe(true);
      expect(salvaged.data.onboarding).toEqual({
        completed: false,
        aimed: true,
        shiftedThrottle: false,
        pickedCard: false,
      });

      const corruptStorage = createMemoryStorage({ [META_SAVE_KEY]: corruptHybridRaw });
      const repaired = loadMetaSave(corruptStorage);
      expect(repaired.status).toBe('repaired_corrupt');
      expect(repaired.data.onboarding).toEqual({
        completed: false,
        aimed: true,
        shiftedThrottle: false,
        pickedCard: false,
      });
    }
  });

  it('Wave-24C R8-A BUG-R8A-1 [P1]: replayPendingMutations preserves trailing already-unlocked purchase_turret selection after earlier selection mutation without overwriting Tab B when selection was not mutated', () => {
    // 1. Core P1 scenario: Tab A queues purchase_turret(ridgebreaker) then purchase_turret(mawbore) under quota,
    //    while Tab B already unlocked & selected mawbore -> replay MUST NOT revert BOTH tabs to ridgebreaker!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 250,
          totalAshEarned: 250,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
      );

      let failTabAWrite = true;
      const tabAStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failTabAWrite) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const tabA = new MetaProgressionStore(tabAStorage);
      const tabB = new MetaProgressionStore(backing);

      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true); // -80 -> 170, selected ridgebreaker
      expect(tabA.purchaseTurret('mawbore').ok).toBe(true); // -120 -> 50, selected mawbore
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getState().selectedTurretId).toBe('mawbore');

      // Tab B buys mawbore on disk (-120 -> 130, unlocked: [ashrain, mawbore], selected: mawbore)
      expect(tabB.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabB.getState().ash).toBe(130);
      expect(tabB.getState().selectedTurretId).toBe('mawbore');

      // Tab A syncs while quota is STILL blocked -> ridgebreaker replays (-80 -> 50) and mawbore restores selection!
      tabA.syncFromStorage();
      expect(tabA.getState().ash).toBe(50);
      expect(tabA.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(tabA.getState().unlockedTurretIds).toContain('mawbore');
      expect(tabA.getState().selectedTurretId).toBe('mawbore');

      // A second external Tab B write while Tab A is STILL quota-blocked MUST still keep selectedTurretId === 'mawbore'
      tabB.markOnboardingProgress({ aimed: true });
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().ash).toBe(50);
      expect(tabA.getState().onboarding.aimed).toBe(true);
      expect(tabA.getState().selectedTurretId).toBe('mawbore');

      // Quota clears -> Tab A flushes to disk; BOTH Tab B and fresh reload preserve mawbore (never reverted to ridgebreaker!)
      failTabAWrite = false;
      tabA.syncFromStorage();
      expect(tabA.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(tabA.getState().selectedTurretId).toBe('mawbore');

      expect(tabB.syncFromStorage()).toBe(true);
      expect(tabB.getState().ash).toBe(50);
      expect(tabB.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(tabB.getState().unlockedTurretIds).toContain('mawbore');
      expect(tabB.getState().selectedTurretId).toBe('mawbore');

      const reloaded = loadMetaSave(backing, { readOnly: true }).data;
      expect(reloaded.ash).toBe(50);
      expect(reloaded.unlockedTurretIds).toContain('ridgebreaker');
      expect(reloaded.unlockedTurretIds).toContain('mawbore');
      expect(reloaded.selectedTurretId).toBe('mawbore');
    }

    // 2. Chained trailing already-unlocked purchases (ridgebreaker -> mawbore -> ashlance) coalesce cleanly to 1 conditional restorer (0 select_turret)
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 400,
          totalAshEarned: 400,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
        }),
      );
      let failWrite = true;
      const tabA = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrite) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      const tabB = new MetaProgressionStore(backing);

      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true); // -80 -> 320
      expect(tabA.purchaseTurret('mawbore').ok).toBe(true); // -120 -> 200
      expect(tabA.purchaseTurret('ashlance').ok).toBe(true); // -160 -> 40
      expect(tabB.purchaseTurret('mawbore').ok).toBe(true); // -120 -> 280
      expect(tabB.purchaseTurret('ashlance').ok).toBe(true); // -160 -> 120, selected ashlance

      tabA.syncFromStorage();
      expect(tabA.getState().ash).toBe(40);
      expect(tabA.getState().selectedTurretId).toBe('ashlance');
      const pendingOps = (
        tabA as unknown as {
          pendingMutations: readonly { readonly kind: string; readonly turretId?: string }[];
        }
      ).pendingMutations;
      expect(pendingOps).toEqual([
        { kind: 'purchase_turret', turretId: 'ridgebreaker' },
        { kind: 'purchase_turret', turretId: 'ashlance' },
      ]);
      expect(pendingOps.filter((op) => op.kind === 'select_turret').length).toBe(0);

      failWrite = false;
      tabA.syncFromStorage();
      expect(loadMetaSave(backing, { readOnly: true }).data.selectedTurretId).toBe('ashlance');
      expect(loadMetaSave(backing, { readOnly: true }).data.ash).toBe(40);
    }

    // 3. Preceding select_turret + already-unlocked purchase_turret:
    //    (a) when Tab B already selected mawbore -> preserves mawbore, drops redundant pending ops, clears error with 0 writes
    //    (b) when Tab B unlocked mawbore then switched to ashrain -> preserves Tab A's latest intent mawbore
    {
      const backingA = createMemoryStorage();
      saveMetaSave(
        backingA,
        migrateAndSanitizeMetaSave({
          ash: 200,
          totalAshEarned: 200,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ashrain',
        }),
      );
      let failWriteA = true;
      let writesA = 0;
      const tabA = new MetaProgressionStore({
        getItem: (k) => backingA.getItem(k),
        setItem: (k, v) => {
          writesA += 1;
          if (failWriteA) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backingA.setItem(k, v);
        },
        removeItem: (k) => backingA.removeItem(k),
      });
      const tabB = new MetaProgressionStore(backingA);

      expect(tabA.selectTurret('ridgebreaker').ok).toBe(true);
      expect(tabA.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabB.purchaseTurret('mawbore').ok).toBe(true); // selected mawbore on disk

      writesA = 0;
      tabA.syncFromStorage();
      expect(tabA.getState().selectedTurretId).toBe('mawbore');
      expect(tabA.getLastSaveResult()).toEqual({ ok: true });
      expect(writesA).toBe(0);
      failWriteA = false;

      // (b) Tab B buys mawbore then explicitly selects ashrain; Tab A queued select(ridgebreaker) -> purchase(mawbore)
      const backingB = createMemoryStorage();
      saveMetaSave(
        backingB,
        migrateAndSanitizeMetaSave({
          ash: 200,
          totalAshEarned: 200,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ashrain',
        }),
      );
      let failWriteB = true;
      const tabA2 = new MetaProgressionStore({
        getItem: (k) => backingB.getItem(k),
        setItem: (k, v) => {
          if (failWriteB) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backingB.setItem(k, v);
        },
        removeItem: (k) => backingB.removeItem(k),
      });
      const tabB2 = new MetaProgressionStore(backingB);

      expect(tabA2.selectTurret('ridgebreaker').ok).toBe(true);
      expect(tabA2.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabB2.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabB2.selectTurret('ashrain').ok).toBe(true);

      tabA2.syncFromStorage();
      expect(tabA2.getState().selectedTurretId).toBe('mawbore');
      failWriteB = false;
      tabA2.syncFromStorage();
      expect(loadMetaSave(backingB, { readOnly: true }).data.selectedTurretId).toBe('mawbore');
    }

    // 4. Negative guard (selectionMutatedByReplay === false): when ONLY purchase_turret(mawbore) is pending and
    //    Tab B already unlocked mawbore & switched back to ashrain, Tab B's selection MUST NOT be overwritten!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 200,
          totalAshEarned: 200,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
        }),
      );
      let failWrite = true;
      let setCalls = 0;
      const tabA = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          setCalls += 1;
          if (failWrite) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      const tabB = new MetaProgressionStore(backing);

      expect(tabA.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabB.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabB.selectTurret('ashrain').ok).toBe(true);

      setCalls = 0;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().selectedTurretId).toBe('ashrain');
      expect(tabA.getState().unlockedTurretIds).toContain('mawbore');
      expect(tabA.getLastSaveResult()).toEqual({ ok: true });
      expect(setCalls).toBe(0);
      failWrite = false;
    }

    // 5. Boot readError recovery path: transient SecurityError at boot with queued purchase_turret(ridgebreaker)
    //    then purchase_turret(mawbore) over disk where mawbore is already unlocked & selected preserves mawbore!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 130,
          totalAshEarned: 250,
          unlockedTurretIds: ['ashrain', 'mawbore'],
          selectedTurretId: 'mawbore',
        }),
      );
      let blockReads = true;
      const store = new MetaProgressionStore({
        getItem: (k) => {
          if (blockReads) {
            throw new DOMException('Transient boot read lock', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => backing.setItem(k, v),
        removeItem: (k) => backing.removeItem(k),
      });
      // Queue enough Ash via settleRun during boot readError so store can purchase both turrets in memory
      store.settleRun({ outcome: 'victory', finalTide: 20, kills: 400 }); // >= 200 Ash? Let's settle twice to guarantee >= 200
      store.settleRun({ outcome: 'victory', finalTide: 20, kills: 400 });
      expect(store.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(store.purchaseTurret('mawbore').ok).toBe(true);
      expect(store.getState().selectedTurretId).toBe('mawbore');

      blockReads = false;
      store.syncFromStorage();
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(store.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(store.getState().unlockedTurretIds).toContain('mawbore');
      expect(store.getState().selectedTurretId).toBe('mawbore');
      expect(loadMetaSave(backing, { readOnly: true }).data.selectedTurretId).toBe('mawbore');
    }
  });

  it('Wave-24C R2 [P2 Variant A]: multi-sync keeps trailing already-unlocked purchase_turret conditional so Tab B unlocking ridgebreaker + switching to ashrain/ridgebreaker is never clobbered', () => {
    type PendingOpView = readonly { readonly kind: string; readonly turretId?: string }[];
    const getPendingOps = (store: MetaProgressionStore): PendingOpView =>
      (store as unknown as { pendingMutations: PendingOpView }).pendingMutations;

    for (const finalTabBSelection of ['ashrain', 'ridgebreaker'] as const) {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 250,
          totalAshEarned: 250,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
        }),
      );
      let failWrite = true;
      let writes = 0;
      const tabA = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          if (failWrite) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      const tabB = new MetaProgressionStore(backing);

      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true); // -80 -> 170
      expect(tabA.purchaseTurret('mawbore').ok).toBe(true); // -120 -> 50
      expect(tabA.getLastSaveResult().ok).toBe(false);

      // Tab B buys mawbore (-120 -> 130)
      expect(tabB.purchaseTurret('mawbore').ok).toBe(true);

      // Sync 1 while quota is still blocked
      tabA.syncFromStorage();
      expect(tabA.getState().ash).toBe(50);
      expect(tabA.getState().selectedTurretId).toBe('mawbore');
      const sync1PendingOps = [...getPendingOps(tabA)];

      // Tab B now unlocks ridgebreaker (-80 -> 50) and explicitly chooses finalTabBSelection
      expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
      if (finalTabBSelection !== 'ridgebreaker') {
        expect(tabB.selectTurret(finalTabBSelection).ok).toBe(true);
      }

      // Sync 2 on Tab A (still quota-blocked): MUST NOT clobber Tab B's selection, MUST drain cleanly with 0 writes
      writes = 0;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().selectedTurretId).toBe(finalTabBSelection);
      expect(tabA.getState().ash).toBe(50);
      expect(getPendingOps(tabA)).toEqual([]);
      expect(tabA.getLastSaveResult()).toEqual({ ok: true });
      expect(writes).toBe(0);
      expect(sync1PendingOps).toEqual([
        { kind: 'purchase_turret', turretId: 'ridgebreaker' },
        { kind: 'purchase_turret', turretId: 'mawbore' },
      ]);
      failWrite = false;
    }
  });

  it('Wave-24C R2 [P2 Variant B]: multi-sync drains cleanly with 0 writes when Tab B spends Ash (< 80) making ridgebreaker unaffordable and switches to ashrain', () => {
    type PendingOpView = readonly { readonly kind: string; readonly turretId?: string }[];
    const getPendingOps = (store: MetaProgressionStore): PendingOpView =>
      (store as unknown as { pendingMutations: PendingOpView }).pendingMutations;

    const backing = createMemoryStorage();
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ash: 250,
        totalAshEarned: 250,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
      }),
    );
    let failWrite = true;
    let writes = 0;
    const tabA = new MetaProgressionStore({
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        writes += 1;
        if (failWrite) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    });
    const tabB = new MetaProgressionStore(backing);

    expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true); // -80 -> 170
    expect(tabA.purchaseTurret('mawbore').ok).toBe(true); // -120 -> 50
    expect(tabB.purchaseTurret('mawbore').ok).toBe(true); // -120 -> 130

    tabA.syncFromStorage();
    expect(tabA.getState().selectedTurretId).toBe('mawbore');
    const sync1PendingOps = [...getPendingOps(tabA)];

    // Tab B spends 65 Ash on a card -> 65 Ash remaining (< 80 cost of ridgebreaker) and selects ashrain
    expect(tabB.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
    expect(tabB.getState().ash).toBe(65);
    expect(tabB.selectTurret('ashrain').ok).toBe(true);

    writes = 0;
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState().ash).toBe(65);
    expect(tabA.getState().unlockedTurretIds).not.toContain('ridgebreaker');
    expect(tabA.getState().unlockedTurretIds).toContain('mawbore');
    expect(tabA.getState().selectedTurretId).toBe('ashrain');
    expect(getPendingOps(tabA)).toEqual([]);
    expect(tabA.getLastSaveResult()).toEqual({ ok: true });
    expect(writes).toBe(0);
    expect(sync1PendingOps).toEqual([
      { kind: 'purchase_turret', turretId: 'ridgebreaker' },
      { kind: 'purchase_turret', turretId: 'mawbore' },
    ]);
    failWrite = false;
  });

  it('Wave-24C R2 [P2 Variant C & explicit select edge cases]: chained 3-turret coalescing keeps strictly 1 conditional restorer (0 select_turret) while preserving explicit select_turret overrides', () => {
    type PendingOpView = readonly { readonly kind: string; readonly turretId?: string }[];
    const getPendingOps = (store: MetaProgressionStore): PendingOpView =>
      (store as unknown as { pendingMutations: PendingOpView }).pendingMutations;

    // Variant C:
    // Chained 3-turret coalescing: [purchase_turret(ridgebreaker), purchase_turret(mawbore), purchase_turret(cinderlob)]
    // where BOTH mawbore and cinderlob are already unlocked in Tab B -> remaining coalesces strictly to
    // [purchase_turret(ridgebreaker), purchase_turret(cinderlob)] (length === 2, 0 select_turret),
    // and subsequently drains cleanly to [] if Tab B unlocks ridgebreaker & selects ashrain!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 500,
          totalAshEarned: 500,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
        }),
      );
      let failWrite = true;
      let writes = 0;
      const tabA = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          if (failWrite) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      const tabB = new MetaProgressionStore(backing);

      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true); // -80 -> 420
      expect(tabA.purchaseTurret('mawbore').ok).toBe(true); // -120 -> 300
      expect(tabA.purchaseTurret('cinderlob').ok).toBe(true); // -210 -> 90

      expect(tabB.purchaseTurret('mawbore').ok).toBe(true); // -120 -> 380
      expect(tabB.purchaseTurret('cinderlob').ok).toBe(true); // -210 -> 170

      tabA.syncFromStorage();
      expect(tabA.getState().ash).toBe(90);
      expect(tabA.getState().selectedTurretId).toBe('cinderlob');
      expect(getPendingOps(tabA)).toEqual([
        { kind: 'purchase_turret', turretId: 'ridgebreaker' },
        { kind: 'purchase_turret', turretId: 'cinderlob' },
      ]);
      expect(getPendingOps(tabA).length).toBe(2);
      expect(getPendingOps(tabA).filter((op) => op.kind === 'select_turret').length).toBe(0);

      // Tab B unlocks ridgebreaker and switches to ashrain -> Sync 2 drains cleanly with 0 writes
      expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabB.selectTurret('ashrain').ok).toBe(true);
      writes = 0;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().selectedTurretId).toBe('ashrain');
      expect(getPendingOps(tabA)).toEqual([]);
      expect(tabA.getLastSaveResult()).toEqual({ ok: true });
      expect(writes).toBe(0);
      failWrite = false;
    }

    // Edge case D:
    // [purchase_turret(ridgebreaker), select_turret(ashrain), purchase_turret(mawbore)] where Tab B unlocked mawbore
    // and selected ashrain -> select_turret(ashrain) matches base.selectedTurretId so explicitSelectionDeviatedFromBase
    // stays false; remaining keeps conditional [purchase_turret(ridgebreaker), purchase_turret(mawbore)] and drains
    // cleanly if Tab B subsequently unlocks ridgebreaker while keeping ashrain!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 250,
          totalAshEarned: 250,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
        }),
      );
      let failWrite = true;
      let writes = 0;
      const tabA = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          if (failWrite) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      const tabB = new MetaProgressionStore(backing);

      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabA.selectTurret('ashrain').ok).toBe(true);
      expect(tabA.purchaseTurret('mawbore').ok).toBe(true);

      expect(tabB.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabB.selectTurret('ashrain').ok).toBe(true);

      tabA.syncFromStorage();
      expect(tabA.getState().selectedTurretId).toBe('mawbore');
      expect(getPendingOps(tabA)).toEqual([
        { kind: 'purchase_turret', turretId: 'ridgebreaker' },
        { kind: 'purchase_turret', turretId: 'mawbore' },
      ]);

      expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabB.selectTurret('ashrain').ok).toBe(true);
      writes = 0;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().selectedTurretId).toBe('ashrain');
      expect(getPendingOps(tabA)).toEqual([]);
      expect(tabA.getLastSaveResult()).toEqual({ ok: true });
      expect(writes).toBe(0);
      failWrite = false;
    }

    // Edge case E:
    // Explicit selectTurret after a conditional restorer MUST NOT be dropped when current.selectedTurretId already equals
    // the explicit target: [purchase_turret(ridgebreaker), purchase_turret(mawbore)] + sync (base.selected === ashrain)
    // -> Tab A explicitly calls selectTurret(ridgebreaker) then selectTurret(mawbore) -> Sync 2 upgrades to select_turret(mawbore),
    // preserving Tab A's explicit mawbore intent even if Tab B later unlocks ridgebreaker and keeps ashrain!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 250,
          totalAshEarned: 250,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        }),
      );
      let failWrite = true;
      const tabA = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrite) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      const tabB = new MetaProgressionStore(backing);

      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabA.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabB.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabB.selectTurret('ashrain').ok).toBe(true);

      tabA.syncFromStorage();
      expect(getPendingOps(tabA)).toEqual([
        { kind: 'purchase_turret', turretId: 'ridgebreaker' },
        { kind: 'purchase_turret', turretId: 'mawbore' },
      ]);

      // Explicit user selection on Tab A while still quota-blocked
      expect(tabA.selectTurret('ridgebreaker').ok).toBe(true);
      expect(tabA.selectTurret('mawbore').ok).toBe(true);

      // External onboarding write triggers Sync 2 while quota is still blocked
      tabB.markOnboardingProgress({ aimed: true });
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().onboarding.aimed).toBe(true);
      expect(tabA.getState().selectedTurretId).toBe('mawbore');
      expect(getPendingOps(tabA)).toEqual([
        { kind: 'purchase_turret', turretId: 'ridgebreaker' },
        { kind: 'select_turret', turretId: 'mawbore' },
      ]);

      // Tab B unlocks ridgebreaker and switches to ashrain -> Tab A's explicit select_turret(mawbore) still wins
      expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabB.selectTurret('ashrain').ok).toBe(true);
      tabA.syncFromStorage();
      expect(tabA.getState().selectedTurretId).toBe('mawbore');
      expect(getPendingOps(tabA)).toEqual([{ kind: 'select_turret', turretId: 'mawbore' }]);

      failWrite = false;
      tabA.syncFromStorage();
      expect(loadMetaSave(backing, { readOnly: true }).data.selectedTurretId).toBe('mawbore');
    }
  });

  it('Wave-25C R11 BUG-R11-01: already-unlocked purchase_turret returning to base.selectedTurretId resets selection replay flags (single-sync matches two-step-sync & preserves conditional restorer with unlocking purchase)', () => {
    type PendingOpView = readonly { readonly kind: string; readonly turretId?: string }[];
    const getPendingOps = (store: MetaProgressionStore): PendingOpView =>
      (store as unknown as { pendingMutations: PendingOpView }).pendingMutations;

    // Case A (!hasUnlockingPurchase): single-sync vs two-step-sync equivalence on
    // [select_turret(ridgebreaker), purchase_turret(mawbore), purchase_turret(cinderlob)]
    // when disk has ['ashrain', 'ridgebreaker', 'mawbore', 'cinderlob'] with selectedTurretId === 'mawbore'.
    {
      const initialSave = migrateAndSanitizeMetaSave({
        ash: 500,
        totalAshEarned: 500,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });

      const backingSingle = createMemoryStorage();
      saveMetaSave(backingSingle, initialSave);
      let writesSingle = 0;
      const tabASingle = new MetaProgressionStore({
        getItem: (k) => backingSingle.getItem(k),
        setItem: () => {
          writesSingle += 1;
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        },
        removeItem: (k) => backingSingle.removeItem(k),
      });
      const tabBSingle = new MetaProgressionStore(backingSingle);

      expect(tabASingle.selectTurret('ridgebreaker').ok).toBe(true);
      expect(tabASingle.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabASingle.purchaseTurret('cinderlob').ok).toBe(true);
      expect(getPendingOps(tabASingle)).toEqual([
        { kind: 'select_turret', turretId: 'ridgebreaker' },
        { kind: 'purchase_turret', turretId: 'mawbore' },
        { kind: 'purchase_turret', turretId: 'cinderlob' },
      ]);

      expect(tabBSingle.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabBSingle.purchaseTurret('cinderlob').ok).toBe(true);
      expect(tabBSingle.selectTurret('mawbore').ok).toBe(true);

      writesSingle = 0;
      expect(tabASingle.syncFromStorage()).toBe(true);
      expect(tabASingle.getState().selectedTurretId).toBe('mawbore');
      expect(getPendingOps(tabASingle)).toEqual([]);
      expect(tabASingle.getLastSaveResult()).toEqual({ ok: true });
      expect(writesSingle).toBe(0);

      // Two-step sync reference
      const backingTwoStep = createMemoryStorage();
      saveMetaSave(backingTwoStep, initialSave);
      let writesTwoStep = 0;
      const tabATwoStep = new MetaProgressionStore({
        getItem: (k) => backingTwoStep.getItem(k),
        setItem: () => {
          writesTwoStep += 1;
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        },
        removeItem: (k) => backingTwoStep.removeItem(k),
      });
      const tabBTwoStep = new MetaProgressionStore(backingTwoStep);

      expect(tabATwoStep.selectTurret('ridgebreaker').ok).toBe(true);
      expect(tabATwoStep.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabBTwoStep.purchaseTurret('mawbore').ok).toBe(true);

      writesTwoStep = 0;
      expect(tabATwoStep.syncFromStorage()).toBe(false);
      expect(tabATwoStep.getState().selectedTurretId).toBe('mawbore');
      expect(getPendingOps(tabATwoStep)).toEqual([]);
      expect(tabATwoStep.getLastSaveResult()).toEqual({ ok: true });
      expect(writesTwoStep).toBe(0);

      expect(tabATwoStep.purchaseTurret('cinderlob').ok).toBe(true);
      expect(tabBTwoStep.purchaseTurret('cinderlob').ok).toBe(true);
      expect(tabBTwoStep.selectTurret('mawbore').ok).toBe(true);

      writesTwoStep = 0;
      expect(tabATwoStep.syncFromStorage()).toBe(true);
      expect(tabATwoStep.getState().selectedTurretId).toBe('mawbore');
      expect(getPendingOps(tabATwoStep)).toEqual([]);
      expect(tabATwoStep.getLastSaveResult()).toEqual({ ok: true });
      expect(writesTwoStep).toBe(0);

      expect(tabASingle.getState()).toEqual(tabATwoStep.getState());
    }

    // Case B (hasUnlockingPurchase === true):
    // [purchase_turret(ridgebreaker), select_turret(ashrain), purchase_turret(mawbore), purchase_turret(cinderlob)]
    // with ridgebreaker still locked and mawbore selected on disk -> explicitSelectionDeviatedFromBase clears to false,
    // selectionMutatedByReplay stays true (ridgebreaker unlocked), and cinderlob stays a conditional purchase_turret
    // restorer (NOT promoted to unconditional select_turret).
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 500,
          totalAshEarned: 500,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
        }),
      );
      let writes = 0;
      const tabA = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: () => {
          writes += 1;
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        },
        removeItem: (k) => backing.removeItem(k),
      });
      const tabB = new MetaProgressionStore(backing);

      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabA.selectTurret('ashrain').ok).toBe(true);
      expect(tabA.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabA.purchaseTurret('cinderlob').ok).toBe(true);

      expect(tabB.purchaseTurret('mawbore').ok).toBe(true);
      expect(tabB.purchaseTurret('cinderlob').ok).toBe(true);
      expect(tabB.selectTurret('mawbore').ok).toBe(true);

      tabA.syncFromStorage();
      expect(tabA.getState().selectedTurretId).toBe('cinderlob');
      expect(getPendingOps(tabA)).toEqual([
        { kind: 'purchase_turret', turretId: 'ridgebreaker' },
        { kind: 'purchase_turret', turretId: 'cinderlob' },
      ]);

      // Subsequent unlock of ridgebreaker + switch to ashrain on Tab B drains cleanly with 0 writes
      expect(tabB.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabB.selectTurret('ashrain').ok).toBe(true);
      writes = 0;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().selectedTurretId).toBe('ashrain');
      expect(getPendingOps(tabA)).toEqual([]);
      expect(tabA.getLastSaveResult()).toEqual({ ok: true });
      expect(writes).toBe(0);
    }
  });

  it('Wave-26C R13-A-3 [P2]: salvageCorruptedMetaSavePair restores truncated rawSelectedTurretId for staleness check so primary keeps its selection without masking genuinely stale monotonic axes', () => {
    const backupRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r13a3',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 280,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });

    // 1. Primary matches all other monotonic axes and ONLY lost 'ridgebreaker' due to corrupted unlockedTurretIds: null (ash === backup.ash)
    const primaryEqualAshRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r13a3_eq',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 280,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: null,
        stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });
    const eqSalvaged = salvageCorruptedMetaSavePair(primaryEqualAshRaw, backupRaw);
    expect(eqSalvaged.data.selectedTurretId).toBe('ridgebreaker');
    expect(eqSalvaged.data.unlockedTurretIds).toContain('ridgebreaker');
    expect(eqSalvaged.data.ash).toBe(200);

    const eqLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: primaryEqualAshRaw,
        [META_SAVE_BACKUP_KEY]: backupRaw,
      }),
    );
    expect(eqLoaded.status).toBe('repaired_corrupt');
    expect(eqLoaded.data.selectedTurretId).toBe('ridgebreaker');
    expect(eqLoaded.data.ash).toBe(200);

    // 2. Same scenario with primary.ash < backup.ash (150 <= 200) -> still preserves primary selection and ash
    const primaryLowerAshRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r13a3_low',
      payload: {
        schemaVersion: 2,
        ash: 150,
        totalAshEarned: 280,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: null,
        stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });
    const lowSalvaged = salvageCorruptedMetaSavePair(primaryLowerAshRaw, backupRaw);
    expect(lowSalvaged.data.selectedTurretId).toBe('ridgebreaker');
    expect(lowSalvaged.data.ash).toBe(150);

    // 3. Negative guard: primary genuinely lags .bak on runsCompleted (2 < 5) -> heals from .bak
    const primaryStaleRunsRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r13a3_stale_runs',
      payload: {
        schemaVersion: 2,
        ash: 150,
        totalAshEarned: 280,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: null,
        stats: { runsCompleted: 2, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });
    const staleRuns = salvageCorruptedMetaSavePair(primaryStaleRunsRaw, backupRaw);
    expect(staleRuns.data.selectedTurretId).toBe('ashrain');
    expect(staleRuns.data.ash).toBe(200);

    // 4. Negative guard: primary genuinely lags .bak on totalAshEarned (200 < 280) -> heals from .bak
    const primaryStaleTotalRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r13a3_stale_total',
      payload: {
        schemaVersion: 2,
        ash: 150,
        totalAshEarned: 200,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: null,
        stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });
    const staleTotal = salvageCorruptedMetaSavePair(primaryStaleTotalRaw, backupRaw);
    expect(staleTotal.data.selectedTurretId).toBe('ashrain');
    expect(staleTotal.data.ash).toBe(200);

    // 5. Negative guard: genuinely stale primary with explicit intact unlockedTurretIds ['ashrain', 'ridgebreaker']
    //    lagging .bak's ['ashrain', 'ridgebreaker', 'mawbore'] -> heals from .bak
    const primaryIntactTwoTurretsRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r13a3_intact_two',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 280,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });
    const backupExtraTurretRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r13a3_mawbore',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 280,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });
    const staleTurret = salvageCorruptedMetaSavePair(
      primaryIntactTwoTurretsRaw,
      backupExtraTurretRaw,
    );
    expect(staleTurret.data.selectedTurretId).toBe('mawbore');
    expect(staleTurret.data.unlockedTurretIds).toContain('mawbore');
    expect(staleTurret.data.ash).toBe(200);
  });

  it('Wave-27A R14-A-1 [P1]: dual-corrupt 3-turret salvage with truncated primary unlockedTurretIds preserves primary selectedTurretId & ash without false stale fallback while still healing genuine lag', () => {
    const backupThreeTurretsRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r14a1_three',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        stats: { runsCompleted: 8, victories: 2, bestTide: 14, totalKills: 300 },
      },
    });

    // 1. primary has post-spend lower ash (150) & selectedTurretId 'mawbore' with truncated unlockedTurretIds: null ->
    //    must preserve 'mawbore' and ash 150 (NOT revert to 'ashrain' or duplicate ash to 200!)
    const primaryLowerAshRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r14a1_low',
      payload: {
        schemaVersion: 2,
        ash: 150,
        totalAshEarned: 500,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: null,
        stats: { runsCompleted: 8, victories: 2, bestTide: 14, totalKills: 300 },
      },
    });
    const lowSalvaged = salvageCorruptedMetaSavePair(primaryLowerAshRaw, backupThreeTurretsRaw);
    expect(lowSalvaged.data.selectedTurretId).toBe('mawbore');
    expect(lowSalvaged.data.ash).toBe(150);
    expect(lowSalvaged.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'ridgebreaker', 'mawbore']),
    );

    const lowLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: primaryLowerAshRaw,
        [META_SAVE_BACKUP_KEY]: backupThreeTurretsRaw,
      }),
    );
    expect(lowLoaded.status).toBe('repaired_corrupt');
    expect(lowLoaded.data.selectedTurretId).toBe('mawbore');
    expect(lowLoaded.data.ash).toBe(150);
    expect(lowLoaded.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'ridgebreaker', 'mawbore']),
    );

    // 2. primary has equal ash (200) & selectedTurretId 'mawbore' with unlockedTurretIds: null ->
    //    must still preserve 'mawbore' and ash 200
    const primaryEqualAshRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r14a1_eq',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 500,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: null,
        stats: { runsCompleted: 8, victories: 2, bestTide: 14, totalKills: 300 },
      },
    });
    const eqSalvaged = salvageCorruptedMetaSavePair(primaryEqualAshRaw, backupThreeTurretsRaw);
    expect(eqSalvaged.data.selectedTurretId).toBe('mawbore');
    expect(eqSalvaged.data.ash).toBe(200);
    expect(eqSalvaged.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'ridgebreaker', 'mawbore']),
    );

    // 3. Negative guard: primary genuinely lags .bak on runsCompleted (4 < 8) -> heals from .bak
    const primaryStaleRunsRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r14a1_stale_runs',
      payload: {
        schemaVersion: 2,
        ash: 150,
        totalAshEarned: 500,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: null,
        stats: { runsCompleted: 4, victories: 2, bestTide: 14, totalKills: 300 },
      },
    });
    const staleRuns = salvageCorruptedMetaSavePair(primaryStaleRunsRaw, backupThreeTurretsRaw);
    expect(staleRuns.data.selectedTurretId).toBe('ashrain');
    expect(staleRuns.data.ash).toBe(200);
    expect(staleRuns.data.stats.runsCompleted).toBe(8);

    // 4. Negative guard: primary genuinely lags .bak on totalAshEarned (400 < 500) -> heals from .bak
    const primaryStaleTotalRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r14a1_stale_total',
      payload: {
        schemaVersion: 2,
        ash: 150,
        totalAshEarned: 400,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: null,
        stats: { runsCompleted: 8, victories: 2, bestTide: 14, totalKills: 300 },
      },
    });
    const staleTotal = salvageCorruptedMetaSavePair(primaryStaleTotalRaw, backupThreeTurretsRaw);
    expect(staleTotal.data.selectedTurretId).toBe('ashrain');
    expect(staleTotal.data.ash).toBe(200);
    expect(staleTotal.data.totalAshEarned).toBe(500);
  });

  it('Wave-27A R14-A-2 [P2]: draining pendingMutations against external primary-only ok save arms retryBackupMirror(), keeps un-archived v99 .bak 0-write protected, and heals external migrated saves', () => {
    const initialSave = migrateAndSanitizeMetaSave({
      ash: 100,
      totalAshEarned: 100,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
    });
    const purchasedSave = migrateAndSanitizeMetaSave({
      ash: 20,
      totalAshEarned: 100,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
    });
    const purchasedV2Raw = JSON.stringify(createMetaSaveEnvelope(purchasedSave));

    // (a) External ok primary + stale .bak -> promotes lastSaveResult to primarySaved: true, backupSaved: false
    //     and arms pendingBackupMirrorRaw so subsequent retryBackupMirror() heals .bak to ok: true
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialSave);
      const staleBakRaw = backing.getItem(META_SAVE_BACKUP_KEY)!;
      let failAllWrites = false;
      let setCalls = 0;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          setCalls += 1;
          if (failAllWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const tabA = new MetaProgressionStore(flakyStorage);
      let notifications = 0;
      tabA.subscribe(() => {
        notifications += 1;
      });

      // Tab A purchase fails completely -> buffers pendingMutations = [purchase_turret('ridgebreaker')]
      failAllWrites = true;
      const buyRes = tabA.purchaseTurret('ridgebreaker');
      expect(buyRes.ok).toBe(true);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().primarySaved).toBe(false);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);

      // Tab B writes matching purchased save to primary ONLY, leaving stale .bak
      failAllWrites = false;
      backing.setItem(META_SAVE_KEY, purchasedV2Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(staleBakRaw);

      setCalls = 0;
      const revBeforeSync = tabA.getRevision();
      const notifsBeforeSync = notifications;
      expect(tabA.syncFromStorage()).toBe(false);
      expect(setCalls).toBe(0);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().primarySaved).toBe(true);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);
      expect(tabA.getRevision()).toBe(revBeforeSync + 1);
      expect(notifications).toBe(notifsBeforeSync + 1);

      // retryBackupMirror() is now armed and heals .bak cleanly
      setCalls = 0;
      expect(tabA.retryBackupMirror()).toBe(true);
      expect(setCalls).toBe(1);
      expect(tabA.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(purchasedV2Raw);

      // Subsequent retryBackupMirror() is a fast-path no-op
      setCalls = 0;
      expect(tabA.retryBackupMirror()).toBe(false);
      expect(setCalls).toBe(0);
    }

    // (b) External ok primary + un-archived future v99 .bak -> syncFromStorage() does 0 writes
    //     AND retryBackupMirror() returns false with 0 writes (Contract #2 preserved!)
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialSave);
      let failAllWrites = false;
      let setCalls = 0;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          setCalls += 1;
          if (failAllWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const tabA = new MetaProgressionStore(flakyStorage);
      failAllWrites = true;
      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabA.getLastSaveResult().primarySaved).toBe(false);

      const v99Payload = {
        ...migrateAndSanitizeMetaSave({ ash: 999, totalAshEarned: 999 }),
        schemaVersion: 99,
        futureRelics: ['void-prism'],
      };
      const v99BakRaw = JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(v99Payload),
        payload: v99Payload,
      });

      failAllWrites = false;
      backing.setItem(META_SAVE_KEY, purchasedV2Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99BakRaw);

      setCalls = 0;
      expect(tabA.syncFromStorage()).toBe(false);
      expect(setCalls).toBe(0);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().primarySaved).toBe(true);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);

      setCalls = 0;
      expect(tabA.retryBackupMirror()).toBe(false);
      expect(setCalls).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      expect(tabA.getLastSaveResult().ok).toBe(false);
    }

    // (c) External migrated legacy v1 save matching drained mutation -> arms pendingStorageHeal
    //     and heals both primary & .bak to v2 on syncFromStorage()
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialSave);
      let failAllWrites = false;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failAllWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const tabA = new MetaProgressionStore(flakyStorage);
      failAllWrites = true;
      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().primarySaved).toBe(false);

      const v1Payload = {
        ...purchasedSave,
        schemaVersion: 1,
      };
      const v1Raw = JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      });

      failAllWrites = false;
      backing.setItem(META_SAVE_KEY, v1Raw);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      expect(tabA.syncFromStorage()).toBe(false);
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(tabA.getLoadStatus()).toBe('ok');
      const healedPrimary = backing.getItem(META_SAVE_KEY);
      const healedBackup = backing.getItem(META_SAVE_BACKUP_KEY);
      expect(healedPrimary).not.toBeNull();
      expect(healedBackup).toBe(healedPrimary);
      expect((JSON.parse(healedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
    }
  });

  it('Wave-27A R14-A-3 [P2]: broken payload-only envelope missing both v and checksum salvages recognized save fields while unrecognized payload junk resets safely', () => {
    // 1. Missing BOTH v and checksum, payload has recognized save fields -> salvages progress instead of wiping to 0
    const payloadOnlyRaw = JSON.stringify({
      payload: {
        schemaVersion: 2,
        ash: 350,
        totalAshEarned: 500,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain', 'mawbore'],
      },
    });
    const salvaged = salvageCorruptedMetaSavePair(payloadOnlyRaw, null);
    expect(salvaged.salvagedAnyField).toBe(true);
    expect(salvaged.sourceVersion).toBe(2);
    expect(salvaged.data.ash).toBe(350);
    expect(salvaged.data.totalAshEarned).toBe(500);
    expect(salvaged.data.selectedTurretId).toBe('mawbore');
    expect(salvaged.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'mawbore']),
    );

    const loaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: payloadOnlyRaw,
      }),
    );
    expect(loaded.status).toBe('repaired_corrupt');
    expect(loaded.data.ash).toBe(350);
    expect(loaded.data.totalAshEarned).toBe(500);
    expect(loaded.data.selectedTurretId).toBe('mawbore');
    expect(loaded.data.unlockedTurretIds).toEqual(expect.arrayContaining(['ashrain', 'mawbore']));

    // 2. Missing v & checksum, payload has NO recognized save fields ({ payload: { junk: 1 } }) -> resets safely
    const junkPayloadRaw = JSON.stringify({ payload: { junk: 1 } });
    const junkSalvaged = salvageCorruptedMetaSavePair(junkPayloadRaw, null);
    expect(junkSalvaged.salvagedAnyField).toBe(false);
    expect(junkSalvaged.data.ash).toBe(0);
    expect(junkSalvaged.data.unlockedTurretIds).toEqual(['ashrain']);

    const junkLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: junkPayloadRaw,
      }),
    );
    expect(junkLoaded.status).toBe('repaired_corrupt');
    expect(junkLoaded.data.ash).toBe(0);
    expect(junkLoaded.data.unlockedTurretIds).toEqual(['ashrain']);

    // 3. Top-level object that already has recognized save fields plus an extra payload key -> keeps top-level fields
    const topLevelWithPayloadRaw = JSON.stringify({
      ash: 120,
      totalAshEarned: 120,
      payload: { ash: 999, totalAshEarned: 999 },
    });
    const topSalvaged = salvageCorruptedMetaSavePair(topLevelWithPayloadRaw, null);
    expect(topSalvaged.salvagedAnyField).toBe(true);
    expect(topSalvaged.data.ash).toBe(120);
    expect(topSalvaged.data.totalAshEarned).toBe(120);
  });

  it('Wave-28A R15-A-1 [P1]: truncated-turret older primary against strictly newer post-purchase .bak adopts .bak ash & selection (card or bonus) while preserving higher primary ash when no newer .bak purchase exists', () => {
    const truncatedOlderPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r15a1_trunc',
      payload: {
        schemaVersion: 2,
        ash: 300,
        totalAshEarned: 380,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: null,
        stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });

    // (a) Newer .bak bought meta-gated card 'chassis-cold-bore-chamber' (300 - 65 = 235) and selected 'ashrain'
    const newerCardBackupRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r15a1_card',
      payload: {
        schemaVersion: 2,
        ash: 235,
        totalAshEarned: 380,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });
    const cardSalvaged = salvageCorruptedMetaSavePair(truncatedOlderPrimaryRaw, newerCardBackupRaw);
    expect(cardSalvaged.data.ash).toBe(235);
    expect(cardSalvaged.data.selectedTurretId).toBe('ashrain');
    expect(cardSalvaged.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'ridgebreaker']),
    );
    expect(cardSalvaged.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');

    const cardLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: truncatedOlderPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: newerCardBackupRaw,
      }),
    );
    expect(cardLoaded.status).toBe('repaired_corrupt');
    expect(cardLoaded.data.ash).toBe(235);
    expect(cardLoaded.data.selectedTurretId).toBe('ashrain');
    expect(cardLoaded.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');

    // (b) Newer .bak bought permanent bonus hull_reinforce Lv.1 (300 - 20 = 280) and selected 'ashrain'
    const newerBonusBackupRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r15a1_bonus',
      payload: {
        schemaVersion: 2,
        ash: 280,
        totalAshEarned: 380,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        bonusLevels: {
          hull_reinforce: 1,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });
    const bonusSalvaged = salvageCorruptedMetaSavePair(
      truncatedOlderPrimaryRaw,
      newerBonusBackupRaw,
    );
    expect(bonusSalvaged.data.ash).toBe(280);
    expect(bonusSalvaged.data.selectedTurretId).toBe('ashrain');
    expect(bonusSalvaged.data.bonusLevels.hull_reinforce).toBe(1);

    const bonusLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: truncatedOlderPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: newerBonusBackupRaw,
      }),
    );
    expect(bonusLoaded.status).toBe('repaired_corrupt');
    expect(bonusLoaded.data.ash).toBe(280);
    expect(bonusLoaded.data.selectedTurretId).toBe('ashrain');
    expect(bonusLoaded.data.bonusLevels.hull_reinforce).toBe(1);

    // (c) Equal bonuses/cards truncated primary (ash: 300 > 200, no newer .bak purchase) STILL preserves primary ash & selection
    const equalPurchaseBackupRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r15a1_equal',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 380,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 10, totalKills: 180 },
      },
    });
    const equalSalvaged = salvageCorruptedMetaSavePair(
      truncatedOlderPrimaryRaw,
      equalPurchaseBackupRaw,
    );
    expect(equalSalvaged.data.ash).toBe(300);
    expect(equalSalvaged.data.selectedTurretId).toBe('ridgebreaker');
    expect(equalSalvaged.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'ridgebreaker']),
    );
  });

  it('Wave-28A R15-A-2 [P1]: after pendingMutations drain on recovered_from_backup, later primary-only v2 write promotes primarySaved & arms retryBackupMirror(), protects un-archived v99 .bak, and later v1 migrated write heals to v2', () => {
    const initialSave = migrateAndSanitizeMetaSave({
      ash: 100,
      totalAshEarned: 100,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
    });
    const purchasedSave = migrateAndSanitizeMetaSave({
      ash: 20,
      totalAshEarned: 100,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
    });
    const purchasedV2Raw = JSON.stringify(createMetaSaveEnvelope(purchasedSave));

    // (a) QuotaExceededError -> recovered_from_backup drains pendingMutations to [] -> later primary-only v2 write
    //     promotes primarySaved: true & arms retryBackupMirror() to heal .bak
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialSave);
      const staleBakRaw = backing.getItem(META_SAVE_BACKUP_KEY)!;
      let failAllWrites = false;
      let setCalls = 0;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          setCalls += 1;
          if (failAllWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const tabA = new MetaProgressionStore(flakyStorage);
      let notifications = 0;
      tabA.subscribe(() => {
        notifications += 1;
      });

      // Step 1: Full write failure buffers pendingMutations = [purchase_turret('ridgebreaker')]
      failAllWrites = true;
      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().primarySaved).toBe(false);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);

      // Step 2: Corrupt primary + matching .bak -> recovered_from_backup drains pendingMutations to [] (Contract #3: stays ok:false, retryBackupMirror=false)
      failAllWrites = false;
      backing.setItem(META_SAVE_KEY, '{corrupt');
      backing.setItem(META_SAVE_BACKUP_KEY, purchasedV2Raw);
      setCalls = 0;
      expect(tabA.syncFromStorage()).toBe(false);
      expect(setCalls).toBe(0);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().primarySaved).toBe(false);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);
      expect(tabA.retryBackupMirror()).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(purchasedV2Raw);

      // Step 3: Later Tab B writes primary-only v2 (leaving stale .bak) -> promotes primarySaved:true, bumps rev, arms retryBackupMirror()
      backing.setItem(META_SAVE_KEY, purchasedV2Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, staleBakRaw);
      setCalls = 0;
      const revBeforeSync = tabA.getRevision();
      const notifsBeforeSync = notifications;
      expect(tabA.syncFromStorage()).toBe(false);
      expect(setCalls).toBe(0);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().primarySaved).toBe(true);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);
      expect(tabA.getRevision()).toBe(revBeforeSync + 1);
      expect(notifications).toBe(notifsBeforeSync + 1);

      // Step 4: retryBackupMirror() heals .bak cleanly and clears save error
      setCalls = 0;
      expect(tabA.retryBackupMirror()).toBe(true);
      expect(setCalls).toBe(1);
      expect(tabA.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(purchasedV2Raw);

      setCalls = 0;
      expect(tabA.retryBackupMirror()).toBe(false);
      expect(setCalls).toBe(0);
    }

    // (b) Un-archived future v99 .bak stays 0-write protected on both syncFromStorage() and retryBackupMirror() (Contract #2)
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialSave);
      let failAllWrites = false;
      let setCalls = 0;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          setCalls += 1;
          if (failAllWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const tabA = new MetaProgressionStore(flakyStorage);
      failAllWrites = true;
      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true);

      failAllWrites = false;
      backing.setItem(META_SAVE_KEY, '{corrupt');
      backing.setItem(META_SAVE_BACKUP_KEY, purchasedV2Raw);
      expect(tabA.syncFromStorage()).toBe(false);

      const v99Payload = {
        ...migrateAndSanitizeMetaSave({ ash: 999, totalAshEarned: 999 }),
        schemaVersion: 99,
        futureRelics: ['void-prism'],
      };
      const v99BakRaw = JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(v99Payload),
        payload: v99Payload,
      });
      backing.setItem(META_SAVE_KEY, purchasedV2Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99BakRaw);

      setCalls = 0;
      expect(tabA.syncFromStorage()).toBe(false);
      expect(setCalls).toBe(0);
      expect(tabA.getLastSaveResult().ok).toBe(false);
      expect(tabA.getLastSaveResult().primarySaved).toBe(true);
      expect(tabA.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);

      setCalls = 0;
      expect(tabA.retryBackupMirror()).toBe(false);
      expect(setCalls).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99BakRaw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      expect(tabA.getLastSaveResult().ok).toBe(false);
    }

    // (c) Later legacy v1 migrated write after recovered_from_backup drains pendingMutations arms pendingStorageHeal and heals both keys to v2
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, initialSave);
      let failAllWrites = false;
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failAllWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const tabA = new MetaProgressionStore(flakyStorage);
      failAllWrites = true;
      expect(tabA.purchaseTurret('ridgebreaker').ok).toBe(true);

      failAllWrites = false;
      backing.setItem(META_SAVE_KEY, '{corrupt');
      backing.setItem(META_SAVE_BACKUP_KEY, purchasedV2Raw);
      expect(tabA.syncFromStorage()).toBe(false);
      expect(tabA.getLastSaveResult().ok).toBe(false);

      const v1Payload = {
        ...purchasedSave,
        schemaVersion: 1,
      };
      const v1Raw = JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      });
      backing.setItem(META_SAVE_KEY, v1Raw);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      expect(tabA.syncFromStorage()).toBe(false);
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(tabA.getLoadStatus()).toBe('ok');
      const healedPrimary = backing.getItem(META_SAVE_KEY);
      const healedBackup = backing.getItem(META_SAVE_BACKUP_KEY);
      expect(healedPrimary).not.toBeNull();
      expect(healedBackup).toBe(healedPrimary);
      expect((JSON.parse(healedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
    }
  });

  it('Wave-28A R15-A-3 [P1]: version-header-only payload wrapper ({schemaVersion:2, payload:{...}} / {version:1, payload:{...}}) unwraps and preserves version fallback while junk payload resets safely and top-level real data wins', () => {
    // 1. { schemaVersion: 2, payload: { ash: 650, ... } } -> unwraps payload & preserves sourceVersion: 2
    const schemaVersionPayloadRaw = JSON.stringify({
      schemaVersion: 2,
      payload: {
        ash: 650,
        totalAshEarned: 900,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain', 'mawbore'],
      },
    });
    const svSalvaged = salvageCorruptedMetaSavePair(schemaVersionPayloadRaw, null);
    expect(svSalvaged.salvagedAnyField).toBe(true);
    expect(svSalvaged.sourceVersion).toBe(2);
    expect(svSalvaged.data.ash).toBe(650);
    expect(svSalvaged.data.totalAshEarned).toBe(900);
    expect(svSalvaged.data.selectedTurretId).toBe('mawbore');
    expect(svSalvaged.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'mawbore']),
    );

    const svLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: schemaVersionPayloadRaw,
      }),
    );
    expect(svLoaded.status).toBe('repaired_corrupt');
    expect(svLoaded.sourceVersion).toBe(2);
    expect(svLoaded.data.ash).toBe(650);
    expect(svLoaded.data.selectedTurretId).toBe('mawbore');

    // 2. { version: 1, payload: { ash: 650, ... } } -> unwraps payload & preserves sourceVersion: 1
    const legacyVersionPayloadRaw = JSON.stringify({
      version: 1,
      payload: {
        ash: 650,
        totalAshEarned: 900,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      },
    });
    const verSalvaged = salvageCorruptedMetaSavePair(legacyVersionPayloadRaw, null);
    expect(verSalvaged.salvagedAnyField).toBe(true);
    expect(verSalvaged.sourceVersion).toBe(1);
    expect(verSalvaged.data.ash).toBe(650);
    expect(verSalvaged.data.selectedTurretId).toBe('ridgebreaker');

    const verLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: legacyVersionPayloadRaw,
      }),
    );
    expect(verLoaded.status).toBe('repaired_corrupt');
    expect(verLoaded.sourceVersion).toBe(1);
    expect(verLoaded.data.ash).toBe(650);
    expect(verLoaded.data.selectedTurretId).toBe('ridgebreaker');

    // 3. { schemaVersion: 2, payload: { junk: 1 } } -> safe reset to defaults
    const junkSchemaPayloadRaw = JSON.stringify({
      schemaVersion: 2,
      payload: { junk: 1 },
    });
    const junkSalvaged = salvageCorruptedMetaSavePair(junkSchemaPayloadRaw, null);
    expect(junkSalvaged.salvagedAnyField).toBe(false);
    expect(junkSalvaged.data.ash).toBe(0);
    expect(junkSalvaged.data.unlockedTurretIds).toEqual(['ashrain']);

    const junkLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: junkSchemaPayloadRaw,
      }),
    );
    expect(junkLoaded.status).toBe('repaired_corrupt');
    expect(junkLoaded.data.ash).toBe(0);
    expect(junkLoaded.data.unlockedTurretIds).toEqual(['ashrain']);

    // 4. Top-level real save data + payload -> preserves top-level data
    const topLevelDataWithPayloadRaw = JSON.stringify({
      schemaVersion: 2,
      ash: 120,
      totalAshEarned: 120,
      payload: { ash: 999, totalAshEarned: 999 },
    });
    const topDataSalvaged = salvageCorruptedMetaSavePair(topLevelDataWithPayloadRaw, null);
    expect(topDataSalvaged.salvagedAnyField).toBe(true);
    expect(topDataSalvaged.sourceVersion).toBe(2);
    expect(topDataSalvaged.data.ash).toBe(120);
    expect(topDataSalvaged.data.totalAshEarned).toBe(120);
  });

  it('[R13-AUD-5] recognizes Batch 3A/3B canonical cards in meta catalog & salvage even behind 300 junk IDs', () => {
    expect(
      isValidMetaCardId('chassis-cryo-inversion-core'),
      '[R13-AUD-5] Batch 3A #26 must be recognized by isValidMetaCardId',
    ).toBe(true);
    expect(
      isValidMetaCardId('survival-emergency-bulkhead'),
      '[R13-AUD-5] Batch 3B #53 must be recognized by isValidMetaCardId',
    ).toBe(true);

    const junkIds = Array.from({ length: 300 }, (_, idx) => `unknown-future-card-${idx}`);
    const salvageOnly3AB = salvageCorruptedMetaSavePair(
      JSON.stringify({
        unlockedCardIds: [...junkIds, 'chassis-cryo-inversion-core', 'survival-emergency-bulkhead'],
      }),
      null,
    );
    expect(
      salvageOnly3AB.salvagedAnyField,
      '[R13-AUD-5] Batch 3A/3B cards alone must count as known canonical cards for salvage',
    ).toBe(true);
    expect(salvageOnly3AB.data.unlockedCardIds).toContain('chassis-cryo-inversion-core');
    expect(salvageOnly3AB.data.unlockedCardIds).toContain('survival-emergency-bulkhead');
  });

  it('[R19-AUD-3] getMetaBonusNextCost returns null cleanly for unknown or Object.prototype bonus IDs', () => {
    expect(getMetaBonusNextCost(META_BONUSES[0]!.id, 0)).toBe(META_BONUSES[0]!.costs[0]);
    for (const badId of ['bogus', 'toString', 'constructor', '__proto__']) {
      expect(() => getMetaBonusNextCost(badId as unknown as MetaBonusId, 0)).not.toThrow();
      expect(getMetaBonusNextCost(badId as unknown as MetaBonusId, 0)).toBeNull();
    }
  });

  it('[R23-AUD-5b] turretDefToSimSpec and turretDefToCreateSimOptions cap projectileCount, pierce, numeric stats, and clearHealAmount', () => {
    const extremeDef = {
      ...TURRET_BY_ID.ashrain,
      stats: {
        ...TURRET_BY_ID.ashrain.stats,
        projectileCount: 1e9,
        pierce: 1e9,
        fireRate: 1e308,
        projectileSpeed: 1e308,
        heatPerShot: 1e308,
        critMultiplier: 1e308,
        knockback: 1e308,
        range: 1e308,
        optimalRangeMax: 1e308,
        pierceDamageRamp: 1e308,
        fuseSec: 1e308,
        blastRadius: 1e308,
        returnDamageMult: 1e308,
        burnDurationSec: 1e308,
      },
      hull: {
        ...TURRET_BY_ID.ashrain.hull,
        tideClearRepair: 1e308,
      },
      feel: {
        ...TURRET_BY_ID.ashrain.feel,
        hitstopMs: 1e308,
      },
    };
    const opts = turretDefToCreateSimOptions(extremeDef);
    expect(opts.turretSpec.projectileCount).toBeLessThanOrEqual(64);
    expect(opts.turretSpec.pierce).toBeLessThanOrEqual(1_000);
    expect(opts.turretSpec.fireRate).toBeLessThanOrEqual(1_000_000);
    expect(opts.turretSpec.projectileSpeed).toBeLessThanOrEqual(1_000_000);
    expect(opts.turretSpec.heatPerShot).toBeLessThanOrEqual(1_000_000);
    expect(opts.turretSpec.critMultiplier).toBeLessThanOrEqual(1_000_000);
    expect(opts.turretSpec.knockback).toBeLessThanOrEqual(1_000_000);
    expect(opts.turretSpec.range).toBeLessThanOrEqual(1_000_000);
    expect(opts.turretSpec.optimalRangeMax).toBeLessThanOrEqual(1_000_000);
    expect(opts.turretSpec.blastRadius).toBeLessThanOrEqual(1_000_000);
    expect(opts.turretSpec.burnDurationSec).toBeLessThanOrEqual(1_000_000);
    expect(opts.clearHealAmount).toBeLessThanOrEqual(1_000_000);
  });

  it('Wave-29A R16-A-1 [P1]: truncated-turret older primary against newer 3rd-turret .bak adopts .bak ash & selection (including Tide-6 +150/-300) while 3-turret pure switch still preserves primary', () => {
    const olderTruncatedPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r16a1_trunc',
      payload: {
        schemaVersion: 2,
        ash: 500,
        totalAshEarned: 500,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 180 },
      },
    });

    // (a) Newer .bak bought 3rd turret 'ashlance' (500 - 300 = 200) & selected 'ashlance' -> adopts ash 200 & 'ashlance'
    const newerThirdTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r16a1_3rd',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 500,
        selectedTurretId: 'ashlance',
        unlockedTurretIds: ['ashrain', 'mawbore', 'ashlance'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 180 },
      },
    });
    const boughtSalvaged = salvageCorruptedMetaSavePair(
      olderTruncatedPrimaryRaw,
      newerThirdTurretBakRaw,
    );
    expect(boughtSalvaged.data.ash).toBe(200);
    expect(boughtSalvaged.data.selectedTurretId).toBe('ashlance');
    expect(boughtSalvaged.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'mawbore', 'ashlance']),
    );

    const boughtLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: olderTruncatedPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: newerThirdTurretBakRaw,
      }),
    );
    expect(boughtLoaded.status).toBe('repaired_corrupt');
    expect(boughtLoaded.data.ash).toBe(200);
    expect(boughtLoaded.data.selectedTurretId).toBe('ashlance');
    expect(boughtLoaded.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'mawbore', 'ashlance']),
    );

    // (b) Tide-6 +150/-300 variant (ash: 350, totalAshEarned: 650, runsCompleted: 6) -> adopts ash 350 & 'ashlance'
    const tideSixThirdTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r16a1_t6',
      payload: {
        schemaVersion: 2,
        ash: 350,
        totalAshEarned: 650,
        selectedTurretId: 'ashlance',
        unlockedTurretIds: ['ashrain', 'mawbore', 'ashlance'],
        stats: { runsCompleted: 6, victories: 1, bestTide: 8, totalKills: 240 },
      },
    });
    const tideSixSalvaged = salvageCorruptedMetaSavePair(
      olderTruncatedPrimaryRaw,
      tideSixThirdTurretBakRaw,
    );
    expect(tideSixSalvaged.data.ash).toBe(350);
    expect(tideSixSalvaged.data.totalAshEarned).toBe(650);
    expect(tideSixSalvaged.data.stats.runsCompleted).toBe(6);
    expect(tideSixSalvaged.data.selectedTurretId).toBe('ashlance');
    expect(tideSixSalvaged.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'mawbore', 'ashlance']),
    );

    const tideSixLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: olderTruncatedPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: tideSixThirdTurretBakRaw,
      }),
    );
    expect(tideSixLoaded.status).toBe('repaired_corrupt');
    expect(tideSixLoaded.data.ash).toBe(350);
    expect(tideSixLoaded.data.totalAshEarned).toBe(650);
    expect(tideSixLoaded.data.stats.runsCompleted).toBe(6);
    expect(tideSixLoaded.data.selectedTurretId).toBe('ashlance');

    // (c) 3-turret pure switch (primary.ash <= backup.ash) STILL preserves primary ash & selection
    for (const primaryAsh of [200, 150] as const) {
      const pureSwitchPrimaryRaw = JSON.stringify({
        v: 2,
        checksum: `bad_pri_r16a1_switch_${primaryAsh}`,
        payload: {
          schemaVersion: 2,
          ash: primaryAsh,
          totalAshEarned: 500,
          selectedTurretId: 'mawbore',
          unlockedTurretIds: ['ashrain'],
          stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 180 },
        },
      });
      const switchSalvaged = salvageCorruptedMetaSavePair(
        pureSwitchPrimaryRaw,
        newerThirdTurretBakRaw,
      );
      expect(switchSalvaged.data.ash).toBe(primaryAsh);
      expect(switchSalvaged.data.selectedTurretId).toBe('mawbore');
      expect(switchSalvaged.data.unlockedTurretIds).toEqual(
        expect.arrayContaining(['ashrain', 'mawbore', 'ashlance']),
      );
    }
  });

  it('Wave-29A R16-A-2 [P1]: newer defeat-run truncated primary retaining only tied plateau stats preserves ash & selection while keeping backup bonuses, whereas strictly lagging explicit bestTide heals from backup', () => {
    const olderBackupRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r16a2_older',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'mawbore'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });

    // (a) Newer defeat-run truncated primary with tied plateau stats { victories: 1, bestTide: 8 } ->
    //     preserves ash: 500 & 'mawbore' while monotonically retaining hull_reinforce: 2 & stats from .bak
    const plateauPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r16a2_plateau',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain'],
        stats: { victories: 1, bestTide: 8 },
      },
    });
    const plateauSalvaged = salvageCorruptedMetaSavePair(plateauPrimaryRaw, olderBackupRaw);
    expect(plateauSalvaged.data.ash).toBe(500);
    expect(plateauSalvaged.data.selectedTurretId).toBe('mawbore');
    expect(plateauSalvaged.data.bonusLevels.hull_reinforce).toBe(2);
    expect(plateauSalvaged.data.totalAshEarned).toBe(1000);
    expect(plateauSalvaged.data.stats).toEqual({
      runsCompleted: 5,
      victories: 1,
      bestTide: 8,
      totalKills: 400,
    });
    expect(plateauSalvaged.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'mawbore']),
    );

    const plateauLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: plateauPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: olderBackupRaw,
      }),
    );
    expect(plateauLoaded.status).toBe('repaired_corrupt');
    expect(plateauLoaded.data.ash).toBe(500);
    expect(plateauLoaded.data.selectedTurretId).toBe('mawbore');
    expect(plateauLoaded.data.bonusLevels.hull_reinforce).toBe(2);

    // (b) Negative guard: strictly lagging explicit bestTide (4 < 8) heals from .bak (ash: 200, 'ashrain')
    for (const unlockedField of [{ unlockedTurretIds: ['ashrain'] }, { unlockedTurretIds: null }] as const) {
      const laggingPrimaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_r16a2_lag_tide',
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'mawbore',
          ...unlockedField,
          stats: { victories: 1, bestTide: 4 },
        },
      });
      const lagSalvaged = salvageCorruptedMetaSavePair(laggingPrimaryRaw, olderBackupRaw);
      expect(lagSalvaged.data.ash).toBe(200);
      expect(lagSalvaged.data.selectedTurretId).toBe('ashrain');
      expect(lagSalvaged.data.bonusLevels.hull_reinforce).toBe(2);
      expect(lagSalvaged.data.stats.bestTide).toBe(8);

      const lagLoaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: laggingPrimaryRaw,
          [META_SAVE_BACKUP_KEY]: olderBackupRaw,
        }),
      );
      expect(lagLoaded.status).toBe('repaired_corrupt');
      expect(lagLoaded.data.ash).toBe(200);
      expect(lagLoaded.data.selectedTurretId).toBe('ashrain');
      expect(lagLoaded.data.bonusLevels.hull_reinforce).toBe(2);
    }
  });

  it('Wave-29C R81-D1 [P1]: starter-turret ashrain truncated newer primary without reliable history preserves newly earned ash while keeping anti-duplication guards intact', () => {
    const olderRichBackupRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r81d1_rich',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });

    // Positive (a)-(d): newer ashrain primaries truncated before history accounting (ash: 500 > 200)
    // must preserve ash: 500 & 'ashrain' while monotonically retaining backup unlocks, bonuses, and stats
    const positivePayloads: readonly Record<string, unknown>[] = [
      // (a) starter-only unlockedTurretIds survived
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
      },
      // (b) multi-turret list intact, truncated before cards/bonuses/stats
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      },
      // (c) R16-A-2-like tied plateau stats on starter turret with null unlockedTurretIds
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: null,
        stats: { victories: 1, bestTide: 8 },
      },
      // (c2) tied plateau stats on starter turret with starter-only unlockedTurretIds & corrupted totalKills
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { victories: 1, bestTide: 8, totalKills: 'corrupt' },
      },
      // (d) single default bonusLevels key survived
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        bonusLevels: { hull_reinforce: 0 },
      },
    ];

    for (let i = 0; i < positivePayloads.length; i += 1) {
      const primaryRaw = JSON.stringify({
        v: 2,
        checksum: `bad_pri_r81d1_pos_${i}`,
        payload: positivePayloads[i],
      });

      const salvaged = salvageCorruptedMetaSavePair(primaryRaw, olderRichBackupRaw);
      expect(salvaged.data.ash).toBe(500);
      expect(salvaged.data.selectedTurretId).toBe('ashrain');
      expect(salvaged.data.unlockedTurretIds).toEqual(
        expect.arrayContaining(['ashrain', 'ridgebreaker']),
      );
      expect(salvaged.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
      expect(salvaged.data.bonusLevels.hull_reinforce).toBe(2);
      expect(salvaged.data.totalAshEarned).toBe(1000);
      expect(salvaged.data.stats).toEqual({
        runsCompleted: 5,
        victories: 1,
        bestTide: 8,
        totalKills: 400,
      });

      const loaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: primaryRaw,
          [META_SAVE_BACKUP_KEY]: olderRichBackupRaw,
        }),
      );
      expect(loaded.status).toBe('repaired_corrupt');
      expect(loaded.data.ash).toBe(500);
      expect(loaded.data.selectedTurretId).toBe('ashrain');
      expect(loaded.data.unlockedTurretIds).toEqual(
        expect.arrayContaining(['ashrain', 'ridgebreaker']),
      );
      expect(loaded.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
      expect(loaded.data.bonusLevels.hull_reinforce).toBe(2);
      expect(loaded.data.stats).toEqual({
        runsCompleted: 5,
        victories: 1,
        bestTide: 8,
        totalKills: 400,
      });
    }

    // Negative guard ①: older ashrain primary with any reliable history accounting against newer .bak -> adopts .bak ash (0 duplication)
    const historyGuardPayloads: readonly Record<string, unknown>[] = [
      {
        schemaVersion: 2,
        ash: 500,
        totalAshEarned: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
      },
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { runsCompleted: 5 },
      },
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { totalKills: 400 },
      },
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: null,
        stats: { bestTide: 4 },
      },
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: null,
        stats: { victories: 0 },
      },
    ];
    for (let i = 0; i < historyGuardPayloads.length; i += 1) {
      const stalePrimaryRaw = JSON.stringify({
        v: 2,
        checksum: `bad_pri_r81d1_hist_${i}`,
        payload: historyGuardPayloads[i],
      });
      const salvaged = salvageCorruptedMetaSavePair(stalePrimaryRaw, olderRichBackupRaw);
      expect(salvaged.data.ash).toBe(200);
      expect(salvaged.data.selectedTurretId).toBe('ridgebreaker');
      expect(salvaged.data.bonusLevels.hull_reinforce).toBe(2);

      const loaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: stalePrimaryRaw,
          [META_SAVE_BACKUP_KEY]: olderRichBackupRaw,
        }),
      );
      expect(loaded.status).toBe('repaired_corrupt');
      expect(loaded.data.ash).toBe(200);
      expect(loaded.data.selectedTurretId).toBe('ridgebreaker');
    }

    // Negative guard ②: no history accounting, but all 4 bonusLevels keys intact -> adopts newer bonus-buying or turret-buying .bak
    const fullBonusesPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r81d1_all_bonuses',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        bonusLevels: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      },
    });
    const newerBonusOnlyBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r81d1_bonus_only',
      payload: {
        schemaVersion: 2,
        ash: 480,
        totalAshEarned: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        bonusLevels: {
          hull_reinforce: 1,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const newerTurretOnlyBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r81d1_turret_only',
      payload: {
        schemaVersion: 2,
        ash: 420,
        totalAshEarned: 500,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        bonusLevels: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    expect(salvageCorruptedMetaSavePair(fullBonusesPrimaryRaw, newerBonusOnlyBakRaw).data.ash).toBe(
      480,
    );
    expect(
      loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: fullBonusesPrimaryRaw,
          [META_SAVE_BACKUP_KEY]: newerBonusOnlyBakRaw,
        }),
      ).data.ash,
    ).toBe(480);
    const fullBonusVsTurret = salvageCorruptedMetaSavePair(
      fullBonusesPrimaryRaw,
      newerTurretOnlyBakRaw,
    );
    expect(fullBonusVsTurret.data.ash).toBe(420);
    expect(fullBonusVsTurret.data.selectedTurretId).toBe('ridgebreaker');
    const fullBonusVsTurretLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: fullBonusesPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: newerTurretOnlyBakRaw,
      }),
    );
    expect(fullBonusVsTurretLoaded.status).toBe('repaired_corrupt');
    expect(fullBonusVsTurretLoaded.data.ash).toBe(420);
    expect(fullBonusVsTurretLoaded.data.selectedTurretId).toBe('ridgebreaker');

    // Negative guard ③: no history accounting, but explicit unlockedCardIds intact -> adopts newer card-buying or turret-buying .bak
    const explicitCardsPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r81d1_explicit_cards',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        unlockedCardIds: [...STARTER_CARD_IDS],
      },
    });
    const newerCardOnlyBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r81d1_card_only',
      payload: {
        schemaVersion: 2,
        ash: 435,
        totalAshEarned: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const cardsVsCardBak = salvageCorruptedMetaSavePair(
      explicitCardsPrimaryRaw,
      newerCardOnlyBakRaw,
    );
    expect(cardsVsCardBak.data.ash).toBe(435);
    expect(cardsVsCardBak.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    const cardsVsCardLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: explicitCardsPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: newerCardOnlyBakRaw,
      }),
    );
    expect(cardsVsCardLoaded.status).toBe('repaired_corrupt');
    expect(cardsVsCardLoaded.data.ash).toBe(435);
    expect(cardsVsCardLoaded.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    const cardsVsTurretBak = salvageCorruptedMetaSavePair(
      explicitCardsPrimaryRaw,
      newerTurretOnlyBakRaw,
    );
    expect(cardsVsTurretBak.data.ash).toBe(420);
    expect(cardsVsTurretBak.data.selectedTurretId).toBe('ridgebreaker');
    const cardsVsTurretLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: explicitCardsPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: newerTurretOnlyBakRaw,
      }),
    );
    expect(cardsVsTurretLoaded.status).toBe('repaired_corrupt');
    expect(cardsVsTurretLoaded.data.ash).toBe(420);
    expect(cardsVsTurretLoaded.data.selectedTurretId).toBe('ridgebreaker');

    // Negative guard ④: no history accounting, but multi-turret list ['ashrain', 'ridgebreaker'] vs newer 3rd-turret 'mawbore' .bak -> adopts .bak ash
    const multiTurretPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r81d1_multi_turret',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      },
    });
    const newerThirdTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r81d1_third_mawbore',
      payload: {
        schemaVersion: 2,
        ash: 380,
        totalAshEarned: 580,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const multiVsThird = salvageCorruptedMetaSavePair(
      multiTurretPrimaryRaw,
      newerThirdTurretBakRaw,
    );
    expect(multiVsThird.data.ash).toBe(380);
    expect(multiVsThird.data.selectedTurretId).toBe('mawbore');
    expect(multiVsThird.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'ridgebreaker', 'mawbore']),
    );
    const multiVsThirdLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: multiTurretPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: newerThirdTurretBakRaw,
      }),
    );
    expect(multiVsThirdLoaded.status).toBe('repaired_corrupt');
    expect(multiVsThirdLoaded.data.ash).toBe(380);
    expect(multiVsThirdLoaded.data.selectedTurretId).toBe('mawbore');
  });

  it('Wave-29C R83-D2 [P1]: truncated older non-starter primary with tied explicit totalKills adopts newer purchase .bak (0 ash duplication) while preserving newer kill-advancing defeat runs and omitted-totalKills plateau runs', () => {
    const combinedPurchaseBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r83d2_combined',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ashlance',
        unlockedTurretIds: ['ashrain', 'mawbore', 'ashlance'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const pureThirdTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r83d2_turret_only',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ashlance',
        unlockedTurretIds: ['ashrain', 'mawbore', 'ashlance'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const pureBonusBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r83d2_bonus_only',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'mawbore'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const pureCardBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_r83d2_card_only',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'mawbore'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });

    for (const unlockedField of [{ unlockedTurretIds: ['ashrain'] }, { unlockedTurretIds: null }] as const) {
      const tiedKillsPrimaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_r83d2_tied_kills',
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'mawbore',
          ...unlockedField,
          stats: { totalKills: 400 },
        },
      });

      // Positive (a): 3rd turret + bonus purchase in .bak -> adopts ash: 200, 'ashlance', hull_reinforce: 2
      const combinedSalvaged = salvageCorruptedMetaSavePair(
        tiedKillsPrimaryRaw,
        combinedPurchaseBakRaw,
      );
      expect(combinedSalvaged.data.ash).toBe(200);
      expect(combinedSalvaged.data.selectedTurretId).toBe('ashlance');
      expect(combinedSalvaged.data.bonusLevels.hull_reinforce).toBe(2);
      expect(combinedSalvaged.data.unlockedTurretIds).toEqual(
        expect.arrayContaining(['ashrain', 'mawbore', 'ashlance']),
      );
      const combinedLoaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: tiedKillsPrimaryRaw,
          [META_SAVE_BACKUP_KEY]: combinedPurchaseBakRaw,
        }),
      );
      expect(combinedLoaded.status).toBe('repaired_corrupt');
      expect(combinedLoaded.data.ash).toBe(200);
      expect(combinedLoaded.data.selectedTurretId).toBe('ashlance');
      expect(combinedLoaded.data.bonusLevels.hull_reinforce).toBe(2);

      // Positive (b): pure new 3rd turret 'ashlance' in .bak -> adopts ash: 200, 'ashlance'
      const turretSalvaged = salvageCorruptedMetaSavePair(
        tiedKillsPrimaryRaw,
        pureThirdTurretBakRaw,
      );
      expect(turretSalvaged.data.ash).toBe(200);
      expect(turretSalvaged.data.selectedTurretId).toBe('ashlance');
      expect(turretSalvaged.data.unlockedTurretIds).toEqual(
        expect.arrayContaining(['ashrain', 'mawbore', 'ashlance']),
      );
      const turretLoaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: tiedKillsPrimaryRaw,
          [META_SAVE_BACKUP_KEY]: pureThirdTurretBakRaw,
        }),
      );
      expect(turretLoaded.status).toBe('repaired_corrupt');
      expect(turretLoaded.data.ash).toBe(200);
      expect(turretLoaded.data.selectedTurretId).toBe('ashlance');

      // Positive (c): pure new bonus hull_reinforce: 2 in .bak -> adopts ash: 200, 'ashrain', hull_reinforce: 2
      const bonusSalvaged = salvageCorruptedMetaSavePair(tiedKillsPrimaryRaw, pureBonusBakRaw);
      expect(bonusSalvaged.data.ash).toBe(200);
      expect(bonusSalvaged.data.selectedTurretId).toBe('ashrain');
      expect(bonusSalvaged.data.bonusLevels.hull_reinforce).toBe(2);
      const bonusLoaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: tiedKillsPrimaryRaw,
          [META_SAVE_BACKUP_KEY]: pureBonusBakRaw,
        }),
      );
      expect(bonusLoaded.status).toBe('repaired_corrupt');
      expect(bonusLoaded.data.ash).toBe(200);
      expect(bonusLoaded.data.selectedTurretId).toBe('ashrain');
      expect(bonusLoaded.data.bonusLevels.hull_reinforce).toBe(2);

      // Positive (d): pure new meta-gated card in .bak -> adopts ash: 200, 'ashrain', keeps card
      const cardSalvaged = salvageCorruptedMetaSavePair(tiedKillsPrimaryRaw, pureCardBakRaw);
      expect(cardSalvaged.data.ash).toBe(200);
      expect(cardSalvaged.data.selectedTurretId).toBe('ashrain');
      expect(cardSalvaged.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
      const cardLoaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: tiedKillsPrimaryRaw,
          [META_SAVE_BACKUP_KEY]: pureCardBakRaw,
        }),
      );
      expect(cardLoaded.status).toBe('repaired_corrupt');
      expect(cardLoaded.data.ash).toBe(200);
      expect(cardLoaded.data.selectedTurretId).toBe('ashrain');
      expect(cardLoaded.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');

      // Negative guard (e): newer defeat run with totalKills: 405 (> 400) preserves ash: 500 & 'mawbore'
      const newerKillsPrimaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_r83d2_newer_kills',
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'mawbore',
          ...unlockedField,
          stats: { totalKills: 405 },
        },
      });
      const newerKillsSalvaged = salvageCorruptedMetaSavePair(
        newerKillsPrimaryRaw,
        combinedPurchaseBakRaw,
      );
      expect(newerKillsSalvaged.data.ash).toBe(500);
      expect(newerKillsSalvaged.data.selectedTurretId).toBe('mawbore');
      expect(newerKillsSalvaged.data.stats.totalKills).toBe(405);
      expect(newerKillsSalvaged.data.bonusLevels.hull_reinforce).toBe(2);
      expect(newerKillsSalvaged.data.unlockedTurretIds).toEqual(
        expect.arrayContaining(['ashrain', 'mawbore', 'ashlance']),
      );
      const newerKillsLoaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: newerKillsPrimaryRaw,
          [META_SAVE_BACKUP_KEY]: combinedPurchaseBakRaw,
        }),
      );
      expect(newerKillsLoaded.status).toBe('repaired_corrupt');
      expect(newerKillsLoaded.data.ash).toBe(500);
      expect(newerKillsLoaded.data.selectedTurretId).toBe('mawbore');
      expect(newerKillsLoaded.data.stats.totalKills).toBe(405);

      // Negative guard (f): plateau defeat run omitting totalKills ({ victories: 1, bestTide: 8 }) still preserves ash: 500 & 'mawbore'
      const omittedKillsPlateauPrimaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_r83d2_plateau_omitted_kills',
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'mawbore',
          ...unlockedField,
          stats: { victories: 1, bestTide: 8 },
        },
      });
      const plateauSalvaged = salvageCorruptedMetaSavePair(
        omittedKillsPlateauPrimaryRaw,
        combinedPurchaseBakRaw,
      );
      expect(plateauSalvaged.data.ash).toBe(500);
      expect(plateauSalvaged.data.selectedTurretId).toBe('mawbore');
      expect(plateauSalvaged.data.bonusLevels.hull_reinforce).toBe(2);
      expect(plateauSalvaged.data.stats.totalKills).toBe(400);

      // Negative guard (g): corrupted non-numeric totalKills behaves like omitted totalKills (does not falsely treat history as reliable)
      const corruptKillsPrimaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_r83d2_corrupt_kills',
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'mawbore',
          ...unlockedField,
          stats: { victories: 1, bestTide: 8, totalKills: -1 },
        },
      });
      const corruptKillsSalvaged = salvageCorruptedMetaSavePair(
        corruptKillsPrimaryRaw,
        combinedPurchaseBakRaw,
      );
      expect(corruptKillsSalvaged.data.ash).toBe(500);
      expect(corruptKillsSalvaged.data.selectedTurretId).toBe('mawbore');
      expect(corruptKillsSalvaged.data.bonusLevels.hull_reinforce).toBe(2);
    }

    // Starter-turret newer defeat run with totalKills: 405 (> 400) also preserves ash: 500 & 'ashrain'
    const starterNewerKillsPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_r83d2_starter_newer_kills',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { totalKills: 405 },
      },
    });
    const starterNewerKills = salvageCorruptedMetaSavePair(
      starterNewerKillsPrimaryRaw,
      combinedPurchaseBakRaw,
    );
    expect(starterNewerKills.data.ash).toBe(500);
    expect(starterNewerKills.data.selectedTurretId).toBe('ashrain');
    expect(starterNewerKills.data.stats.totalKills).toBe(405);
    expect(starterNewerKills.data.bonusLevels.hull_reinforce).toBe(2);
  });

  it('Wave-29C R81-D1/R83-D2 edge hardening: hasIntactTurretList guard on corrupted turret lists, non-starter intact turret list, legacy v0 aliases, tied totalKills=0 full-spend, and recoverFromReadError', () => {
    const richBackupRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_edge_rich',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });

    // 1. Mutant-killing guard for primaryCandidate.hasIntactTurretList:
    //    Newer 'ashrain' primary whose unlockedTurretIds is corrupted (null / [] / ['bogus_turret'] / omitted)
    //    while surviving cards & all 4 bonusLevels match .bak MUST NOT falsely compare fallback ['ashrain']
    //    against .bak's ['ashrain', 'ridgebreaker'] and wipe newly earned ash: 500 -> 200.
    const corruptTurretFields: readonly Record<string, unknown>[] = [
      { unlockedTurretIds: null },
      { unlockedTurretIds: [] },
      { unlockedTurretIds: ['unknown_future_turret'] },
      {},
    ];
    for (let i = 0; i < corruptTurretFields.length; i += 1) {
      const corruptedTurretsPrimaryRaw = JSON.stringify({
        v: 2,
        checksum: `bad_pri_w29c_no_explicit_turrets_${i}`,
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'ashrain',
          ...corruptTurretFields[i],
          unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
          bonusLevels: {
            hull_reinforce: 2,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
        },
      });
      const salvaged = salvageCorruptedMetaSavePair(corruptedTurretsPrimaryRaw, richBackupRaw);
      expect(salvaged.data.ash).toBe(500);
      expect(salvaged.data.selectedTurretId).toBe('ashrain');
      expect(salvaged.data.unlockedTurretIds).toEqual(
        expect.arrayContaining(['ashrain', 'ridgebreaker']),
      );
      expect(salvaged.data.bonusLevels.hull_reinforce).toBe(2);
      expect(salvaged.data.stats.totalKills).toBe(400);

      const mem = createMemoryStorage({
        [META_SAVE_KEY]: corruptedTurretsPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: richBackupRaw,
      });
      const loaded = loadMetaSave(mem);
      expect(loaded.status).toBe('repaired_corrupt');
      expect(loaded.data.ash).toBe(500);
      expect(loaded.data.selectedTurretId).toBe('ashrain');
      const postHeal = loadMetaSave(mem, { readOnly: true });
      expect(postHeal.status).toBe('ok');
      expect(postHeal.data.ash).toBe(500);
      expect(postHeal.data.selectedTurretId).toBe('ashrain');
    }

    // Contrast: when unlockedTurretIds: ['ashrain'] IS intact alongside surviving cards & all 4 bonuses,
    // hasIntactTurretList === true enables checkTurrets -> detects 'ridgebreaker' in .bak -> adopts ash: 200
    const explicitStarterOnlyPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_explicit_starter_turrets',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      },
    });
    const explicitStarterSalvaged = salvageCorruptedMetaSavePair(
      explicitStarterOnlyPrimaryRaw,
      richBackupRaw,
    );
    expect(explicitStarterSalvaged.data.ash).toBe(200);
    expect(explicitStarterSalvaged.data.selectedTurretId).toBe('ridgebreaker');

    // 2. Non-starter intact turret list (selectedTurretId: 'ridgebreaker', unlockedTurretIds: ['ashrain', 'ridgebreaker'])
    //    without history/cards/bonuses:
    //    (a) vs same-turret richBackupRaw -> preserves ash: 500 & 'ridgebreaker' while keeping .bak card/bonus/stats
    //    (b) vs 3rd-turret 'mawbore' .bak -> adopts .bak ash: 380 & 'mawbore' (0 duplication)
    const nonStarterIntactPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_nonstarter_intact',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      },
    });
    const nonStarterSameTurret = salvageCorruptedMetaSavePair(
      nonStarterIntactPrimaryRaw,
      richBackupRaw,
    );
    expect(nonStarterSameTurret.data.ash).toBe(500);
    expect(nonStarterSameTurret.data.selectedTurretId).toBe('ridgebreaker');
    expect(nonStarterSameTurret.data.bonusLevels.hull_reinforce).toBe(2);
    expect(nonStarterSameTurret.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');
    const nonStarterSameLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: nonStarterIntactPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: richBackupRaw,
      }),
    );
    expect(nonStarterSameLoaded.status).toBe('repaired_corrupt');
    expect(nonStarterSameLoaded.data.ash).toBe(500);
    expect(nonStarterSameLoaded.data.selectedTurretId).toBe('ridgebreaker');

    const thirdTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_third_mawbore',
      payload: {
        schemaVersion: 2,
        ash: 380,
        totalAshEarned: 580,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const nonStarterVsThird = salvageCorruptedMetaSavePair(
      nonStarterIntactPrimaryRaw,
      thirdTurretBakRaw,
    );
    expect(nonStarterVsThird.data.ash).toBe(380);
    expect(nonStarterVsThird.data.selectedTurretId).toBe('mawbore');
    const nonStarterVsThirdLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: nonStarterIntactPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: thirdTurretBakRaw,
      }),
    );
    expect(nonStarterVsThirdLoaded.status).toBe('repaired_corrupt');
    expect(nonStarterVsThirdLoaded.data.ash).toBe(380);
    expect(nonStarterVsThirdLoaded.data.selectedTurretId).toBe('mawbore');

    // 3. Legacy v0 alias combinations inside corrupted envelopes (currency / selectedTurret /
    //    unlockedTurrets / unlockedCards / bonuses / top-level totalKills)
    const legacyTruncatedStarterRaw = JSON.stringify({
      v: 1,
      checksum: 'bad_pri_w29c_legacy_starter',
      payload: {
        currency: 500,
        selectedTurret: 'ashrain',
        unlockedTurrets: ['ashrain'],
      },
    });
    const legacyTruncatedSalvaged = salvageCorruptedMetaSavePair(
      legacyTruncatedStarterRaw,
      richBackupRaw,
    );
    expect(legacyTruncatedSalvaged.data.ash).toBe(500);
    expect(legacyTruncatedSalvaged.data.selectedTurretId).toBe('ashrain');
    expect(legacyTruncatedSalvaged.data.bonusLevels.hull_reinforce).toBe(2);

    const legacyBonusesAndTurretsRaw = JSON.stringify({
      v: 1,
      checksum: 'bad_pri_w29c_legacy_bonuses',
      payload: {
        currency: 500,
        selectedTurret: 'ashrain',
        unlockedTurrets: ['ashrain'],
        bonuses: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      },
    });
    const legacyCardsAndTurretsRaw = JSON.stringify({
      v: 1,
      checksum: 'bad_pri_w29c_legacy_cards',
      payload: {
        currency: 500,
        selectedTurret: 'ashrain',
        unlockedTurrets: ['ashrain'],
        unlockedCards: [...STARTER_CARD_IDS],
      },
    });
    const turretOnlyBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_legacy_turret_only',
      payload: {
        schemaVersion: 2,
        ash: 420,
        totalAshEarned: 500,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        bonusLevels: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    expect(salvageCorruptedMetaSavePair(legacyBonusesAndTurretsRaw, turretOnlyBakRaw).data.ash).toBe(
      420,
    );
    expect(salvageCorruptedMetaSavePair(legacyCardsAndTurretsRaw, turretOnlyBakRaw).data.ash).toBe(
      420,
    );

    const r83BakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_legacy_r83',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ashlance',
        unlockedTurretIds: ['ashrain', 'mawbore', 'ashlance'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const legacyTiedKillsRaw = JSON.stringify({
      v: 1,
      checksum: 'bad_pri_w29c_legacy_tied_kills',
      payload: {
        currency: 500,
        selectedTurret: 'mawbore',
        unlockedTurrets: ['ashrain'],
        totalKills: 400,
      },
    });
    const legacyTiedSalvaged = salvageCorruptedMetaSavePair(legacyTiedKillsRaw, r83BakRaw);
    expect(legacyTiedSalvaged.data.ash).toBe(200);
    expect(legacyTiedSalvaged.data.selectedTurretId).toBe('ashlance');

    const legacyHigherKillsRaw = JSON.stringify({
      v: 1,
      checksum: 'bad_pri_w29c_legacy_higher_kills',
      payload: {
        currency: 500,
        selectedTurret: 'mawbore',
        unlockedTurrets: ['ashrain'],
        totalKills: 405,
      },
    });
    const legacyHigherSalvaged = salvageCorruptedMetaSavePair(legacyHigherKillsRaw, r83BakRaw);
    expect(legacyHigherSalvaged.data.ash).toBe(500);
    expect(legacyHigherSalvaged.data.selectedTurretId).toBe('mawbore');
    expect(legacyHigherSalvaged.data.stats.totalKills).toBe(405);

    // 4. Explicit totalKills: 0 tied across both primary and full-spend (ash: 0) .bak
    const zeroKillsSpentBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_zero_kills_spent',
      payload: {
        schemaVersion: 2,
        ash: 0,
        totalAshEarned: 100,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        bonusLevels: {
          hull_reinforce: 1,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 0, victories: 0, bestTide: 0, totalKills: 0 },
      },
    });
    const zeroKillsStarterPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_zero_kills_starter',
      payload: {
        schemaVersion: 2,
        ash: 100,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { totalKills: 0 },
      },
    });
    const zeroKillsStarterSalvaged = salvageCorruptedMetaSavePair(
      zeroKillsStarterPrimaryRaw,
      zeroKillsSpentBakRaw,
    );
    expect(zeroKillsStarterSalvaged.data.ash).toBe(0);
    expect(zeroKillsStarterSalvaged.data.selectedTurretId).toBe('ridgebreaker');
    expect(zeroKillsStarterSalvaged.data.bonusLevels.hull_reinforce).toBe(1);
    const zeroKillsStarterLoaded = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: zeroKillsStarterPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: zeroKillsSpentBakRaw,
      }),
    );
    expect(zeroKillsStarterLoaded.status).toBe('repaired_corrupt');
    expect(zeroKillsStarterLoaded.data.ash).toBe(0);
    expect(zeroKillsStarterLoaded.data.selectedTurretId).toBe('ridgebreaker');

    // Non-starter variant with tied totalKills: 0 and full-spend .bak buying 3rd turret 'ashlance'
    const zeroKillsThirdTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_zero_kills_third',
      payload: {
        schemaVersion: 2,
        ash: 0,
        totalAshEarned: 160,
        selectedTurretId: 'ashlance',
        unlockedTurretIds: ['ashrain', 'mawbore', 'ashlance'],
        stats: { runsCompleted: 0, victories: 0, bestTide: 0, totalKills: 0 },
      },
    });
    const zeroKillsNonStarterPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_zero_kills_nonstarter',
      payload: {
        schemaVersion: 2,
        ash: 160,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: null,
        stats: { totalKills: 0 },
      },
    });
    const zeroKillsNonStarterSalvaged = salvageCorruptedMetaSavePair(
      zeroKillsNonStarterPrimaryRaw,
      zeroKillsThirdTurretBakRaw,
    );
    expect(zeroKillsNonStarterSalvaged.data.ash).toBe(0);
    expect(zeroKillsNonStarterSalvaged.data.selectedTurretId).toBe('ashlance');

    // 5. MetaProgressionStore.recoverFromReadError() end-to-end under both R81-D1 and R83-D2
    const r81TruncatedPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_recover_r81',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
      },
    });
    for (const scenario of [
      {
        primaryRaw: r81TruncatedPrimaryRaw,
        backupRaw: richBackupRaw,
        expectedAsh: 500,
        expectedTurret: 'ashrain' as const,
      },
      {
        primaryRaw: legacyTiedKillsRaw,
        backupRaw: r83BakRaw,
        expectedAsh: 200,
        expectedTurret: 'ashlance' as const,
      },
    ] as const) {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: scenario.primaryRaw,
        [META_SAVE_BACKUP_KEY]: scenario.backupRaw,
      });
      let blockReads = true;
      const transientErrStorage: StorageLike = {
        getItem: (key) => {
          if (blockReads) {
            throw new DOMException('Transient boot read error', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => backing.setItem(key, value),
        removeItem: (key) => backing.removeItem(key),
      };
      const store = new MetaProgressionStore(transientErrStorage);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getState().ash).toBe(0);

      blockReads = false;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(scenario.expectedAsh);
      expect(store.getState().selectedTurretId).toBe(scenario.expectedTurret);
      expect(store.getState().bonusLevels.hull_reinforce).toBe(2);
      const healed = loadMetaSave(backing, { readOnly: true });
      expect(healed.status).toBe('ok');
      expect(healed.data.ash).toBe(scenario.expectedAsh);
      expect(healed.data.selectedTurretId).toBe(scenario.expectedTurret);
    }
  });

  it('Wave-29C R1 [P1]: partially corrupted unlockedTurretIds elements (null / flipped / unknown) or hybrid corrupt primary+legacy field never falsely mark turret list complete', () => {
    const richTwoTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_r1_2t',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });

    // Counterexample A: 2-turret player on ashrain with matching cards + all 4 bonuses, index 1 corrupted
    for (const partialCorruptTurrets of [
      ['ashrain', null],
      ['ashrain', 'r1dgebreaker'],
      ['ashrain', 'unknown_future_turret'],
    ] as const) {
      const primaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_w29c_r1_ca',
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: partialCorruptTurrets,
          unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
          bonusLevels: {
            hull_reinforce: 2,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
        },
      });
      const salvaged = salvageCorruptedMetaSavePair(primaryRaw, richTwoTurretBakRaw);
      expect(salvaged.data.ash).toBe(500);
      expect(salvaged.data.selectedTurretId).toBe('ashrain');
      expect(salvaged.data.unlockedTurretIds).toEqual(
        expect.arrayContaining(['ashrain', 'ridgebreaker']),
      );

      const loaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: primaryRaw,
          [META_SAVE_BACKUP_KEY]: richTwoTurretBakRaw,
        }),
      );
      expect(loaded.status).toBe('repaired_corrupt');
      expect(loaded.data.ash).toBe(500);
      expect(loaded.data.selectedTurretId).toBe('ashrain');
    }

    // Counterexample B: 3-turret player losing history/cards/bonuses with index 2 corrupted
    const threeTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_r1_3t',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    for (const partialCorruptThree of [
      ['ashrain', 'ridgebreaker', null],
      ['ashrain', 'ridgebreaker', 'unknown_future_turret'],
    ] as const) {
      const primaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_w29c_r1_cb',
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'ridgebreaker',
          unlockedTurretIds: partialCorruptThree,
        },
      });
      const salvaged = salvageCorruptedMetaSavePair(primaryRaw, threeTurretBakRaw);
      expect(salvaged.data.ash).toBe(500);
      expect(salvaged.data.selectedTurretId).toBe('ridgebreaker');
      expect(salvaged.data.unlockedTurretIds).toEqual(
        expect.arrayContaining(['ashrain', 'ridgebreaker', 'mawbore']),
      );
    }

    // Counterexample C: corrupted primary unlockedTurretIds: null paired with legacy unlockedTurrets: ['ashrain']
    const hybridCorruptPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r1_cc',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: null,
        unlockedTurrets: ['ashrain'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      },
    });
    const hybridSalvaged = salvageCorruptedMetaSavePair(
      hybridCorruptPrimaryRaw,
      richTwoTurretBakRaw,
    );
    expect(hybridSalvaged.data.ash).toBe(500);
    expect(hybridSalvaged.data.selectedTurretId).toBe('ashrain');

    // Control: clean intact older primary ['ashrain', 'ridgebreaker'] against newer 3rd-turret .bak still prevents Ash duplication
    const cleanOlderTwoPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r1_ctrl',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      },
    });
    const ctrlSalvaged = salvageCorruptedMetaSavePair(cleanOlderTwoPrimaryRaw, threeTurretBakRaw);
    expect(ctrlSalvaged.data.ash).toBe(200);
    expect(ctrlSalvaged.data.selectedTurretId).toBe('mawbore');
  });

  it('Wave-29C R2 [P1]: partially corrupted or hybrid-corrupt unlockedCardIds/bonusLevels never falsely trigger checkCards/checkBonuses/primaryHasReliableTurretList while clean lists still block Ash duplication', () => {
    const richTwoTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_r2_rich',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });

    // Finding 1A: partially corrupted unlockedCardIds element (null / typo / unknown future / invalid pattern)
    // must NOT mark card list intact -> preserves newly earned ash: 500 & 'ashrain'
    for (const partialCorruptCards of [
      [...STARTER_CARD_IDS, null],
      [...STARTER_CARD_IDS, 'chassis-c0ld-bore-chamber'],
      [...STARTER_CARD_IDS, 'unknown_future_card'],
      [...STARTER_CARD_IDS, 'invalid card!'],
    ] as const) {
      const primaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_w29c_r2_1a',
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          unlockedCardIds: partialCorruptCards,
          bonusLevels: {
            hull_reinforce: 2,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
        },
      });
      const salvaged = salvageCorruptedMetaSavePair(primaryRaw, richTwoTurretBakRaw);
      expect(salvaged.data.ash).toBe(500);
      expect(salvaged.data.selectedTurretId).toBe('ashrain');
      expect(salvaged.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');

      const loaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: primaryRaw,
          [META_SAVE_BACKUP_KEY]: richTwoTurretBakRaw,
        }),
      );
      expect(loaded.status).toBe('repaired_corrupt');
      expect(loaded.data.ash).toBe(500);
      expect(loaded.data.selectedTurretId).toBe('ashrain');
    }

    // Finding 1B: hybrid corrupt card fields or corrupt card element must NOT poison primaryHasReliableTurretList
    const starterCardsOnlyBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_r2_1b',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS],
        bonusLevels: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    for (const hybridCardFields of [
      { unlockedCardIds: null, unlockedCards: [...STARTER_CARD_IDS] },
      { unlockedCardIds: [...STARTER_CARD_IDS, null] },
      { unlockedCardIds: [], unlockedCards: [...STARTER_CARD_IDS] },
    ] as const) {
      const primaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_w29c_r2_1b',
        payload: {
          schemaVersion: 2,
          ash: 500,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain'],
          ...hybridCardFields,
        },
      });
      const salvaged = salvageCorruptedMetaSavePair(primaryRaw, starterCardsOnlyBakRaw);
      expect(salvaged.data.ash).toBe(500);
      expect(salvaged.data.selectedTurretId).toBe('ashrain');
      expect(salvaged.data.unlockedTurretIds).toEqual(
        expect.arrayContaining(['ashrain', 'ridgebreaker']),
      );
    }

    // Finding 2A: hybrid corrupt bonusLevels: null + legacy bonuses must NOT set hasAllBonusLevels = true
    const hybridNullBonusPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r2_2a',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        bonusLevels: null,
        bonuses: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      },
    });
    const salvaged2A = salvageCorruptedMetaSavePair(hybridNullBonusPrimaryRaw, richTwoTurretBakRaw);
    expect(salvaged2A.data.ash).toBe(500);
    expect(salvaged2A.data.selectedTurretId).toBe('ashrain');
    expect(salvaged2A.data.bonusLevels.hull_reinforce).toBe(2);

    const loaded2A = loadMetaSave(
      createMemoryStorage({
        [META_SAVE_KEY]: hybridNullBonusPrimaryRaw,
        [META_SAVE_BACKUP_KEY]: richTwoTurretBakRaw,
      }),
    );
    expect(loaded2A.status).toBe('repaired_corrupt');
    expect(loaded2A.data.ash).toBe(500);
    expect(loaded2A.data.selectedTurretId).toBe('ashrain');

    // Finding 2B: corrupt key inside bonusLevels falling back to stale legacy bonuses must NOT set hasAllBonusLevels = true
    const hybridCorruptKeyPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r2_2b',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        bonusLevels: {
          hull_reinforce: 'corrupt',
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        bonuses: {
          hull_reinforce: 0,
        },
      },
    });
    const salvaged2B = salvageCorruptedMetaSavePair(hybridCorruptKeyPrimaryRaw, richTwoTurretBakRaw);
    expect(salvaged2B.data.ash).toBe(500);
    expect(salvaged2B.data.selectedTurretId).toBe('ashrain');
    expect(salvaged2B.data.bonusLevels.hull_reinforce).toBe(2);

    // Controls: clean intact card list / clean intact bonus levels still catch newer .bak purchase (0 Ash duplication)
    const cleanCardControlPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r2_ctrl_card',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      },
    });
    const cleanCardCtrl = salvageCorruptedMetaSavePair(
      cleanCardControlPrimaryRaw,
      richTwoTurretBakRaw,
    );
    expect(cleanCardCtrl.data.ash).toBe(200);
    expect(cleanCardCtrl.data.selectedTurretId).toBe('ridgebreaker');

    const cleanBonusControlPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r2_ctrl_bonus',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        bonusLevels: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      },
    });
    const cleanBonusCtrl = salvageCorruptedMetaSavePair(
      cleanBonusControlPrimaryRaw,
      richTwoTurretBakRaw,
    );
    expect(cleanBonusCtrl.data.ash).toBe(200);
    expect(cleanBonusCtrl.data.selectedTurretId).toBe('ridgebreaker');
  });

  it('Wave-29C R3 [P1-1/2/3]: incomplete hybrid bonusLevels, starter-missing truncated turret/card arrays, and hybrid corrupt totalAsh/stats never wipe newer Ash while clean saves still block Ash duplication', () => {
    const richTwoTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_r3_rich',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const starterCardsOnlyBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_r3_starter_cards',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS],
        bonusLevels: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const threeTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_r3_3t',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });

    // P1-1: empty bonusLevels {} or missing/typo'd key in bonusLevels + stale legacy bonuses fallback
    for (const hybridBonusPayload of [
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        bonusLevels: {},
        bonuses: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      },
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        bonusLevels: {
          hull_re1nforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        bonuses: { hull_reinforce: 0 },
      },
    ] as const) {
      const primaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_w29c_r3_p11',
        payload: hybridBonusPayload,
      });
      const salvaged = salvageCorruptedMetaSavePair(primaryRaw, richTwoTurretBakRaw);
      expect(salvaged.data.ash).toBe(500);
      expect(salvaged.data.selectedTurretId).toBe('ashrain');
      expect(salvaged.data.bonusLevels.hull_reinforce).toBe(2);
    }

    // P1-2: mid-array truncated unlockedCardIds (missing starters) & truncated unlockedTurretIds (missing 'ashrain')
    const truncatedCardsPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r3_p12a',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [STARTER_CARD_IDS[0]!],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
      },
    });
    const salvaged12a = salvageCorruptedMetaSavePair(truncatedCardsPrimaryRaw, richTwoTurretBakRaw);
    expect(salvaged12a.data.ash).toBe(500);
    expect(salvaged12a.data.selectedTurretId).toBe('ashrain');
    expect(salvaged12a.data.unlockedCardIds).toContain('chassis-cold-bore-chamber');

    const truncatedCardsPoisonTurretRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r3_p12b',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        unlockedCardIds: [STARTER_CARD_IDS[0]!],
      },
    });
    const salvaged12b = salvageCorruptedMetaSavePair(
      truncatedCardsPoisonTurretRaw,
      starterCardsOnlyBakRaw,
    );
    expect(salvaged12b.data.ash).toBe(500);
    expect(salvaged12b.data.selectedTurretId).toBe('ashrain');

    const truncatedTurretsMissingStarterRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r3_p12c',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ridgebreaker'],
      },
    });
    const salvaged12c = salvageCorruptedMetaSavePair(
      truncatedTurretsMissingStarterRaw,
      threeTurretBakRaw,
    );
    expect(salvaged12c.data.ash).toBe(500);
    expect(salvaged12c.data.selectedTurretId).toBe('ridgebreaker');
    expect(salvaged12c.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'ridgebreaker', 'mawbore']),
    );

    // P1-3: hybrid corrupt totalAshEarned/stats falling back to stale legacy lifetimeAsh/top-level stats
    for (const hybridHistoryPayload of [
      {
        schemaVersion: 2,
        ash: 500,
        totalAshEarned: 'corrupt',
        lifetimeAsh: 1000,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
      },
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { totalKills: 'corrupt' },
        totalKills: 400,
      },
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: null,
        totalKills: 400,
      },
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: {},
        runsCompleted: 5,
      },
    ] as const) {
      const primaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_w29c_r3_p13',
        payload: hybridHistoryPayload,
      });
      const salvaged = salvageCorruptedMetaSavePair(primaryRaw, richTwoTurretBakRaw);
      expect(salvaged.data.ash).toBe(500);
      expect(salvaged.data.selectedTurretId).toBe('ashrain');
      expect(salvaged.data.bonusLevels.hull_reinforce).toBe(2);

      const loaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: primaryRaw,
          [META_SAVE_BACKUP_KEY]: richTwoTurretBakRaw,
        }),
      );
      expect(loaded.status).toBe('repaired_corrupt');
      expect(loaded.data.ash).toBe(500);
      expect(loaded.data.selectedTurretId).toBe('ashrain');
    }

    // Controls: clean pure v0 legacy lifetimeAsh / totalKills / bonuses still catch newer .bak purchase (0 Ash duplication)
    const cleanV0LegacyOlderRaw = JSON.stringify({
      ash: 500,
      lifetimeAsh: 1000,
      selectedTurret: 'ashrain',
      unlockedTurrets: ['ashrain'],
      totalKills: 400,
    });
    const cleanV0Ctrl = salvageCorruptedMetaSavePair(cleanV0LegacyOlderRaw, richTwoTurretBakRaw);
    expect(cleanV0Ctrl.data.ash).toBe(200);
    expect(cleanV0Ctrl.data.selectedTurretId).toBe('ridgebreaker');
  });

  it('Wave-29C R4 [P1-1/2/3]: self-contradictory totalAshEarned<ash, runsCompleted<victories, and selectedTurretId missing from unlockedTurretIds never wipe newer Ash while valid older saves still block Ash duplication', () => {
    const richTwoTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_r4_rich',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const threeTurretBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_r4_3t',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });
    const starterCardsBakRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_bak_w29c_r4_starter_cards',
      payload: {
        schemaVersion: 2,
        ash: 200,
        totalAshEarned: 1000,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...STARTER_CARD_IDS],
        stats: { runsCompleted: 5, victories: 1, bestTide: 8, totalKills: 400 },
      },
    });

    // P1-1: self-contradictory totalAshEarned < ash (0 / 130 / legacy lifetimeAsh: 0 / hybrid)
    for (const badTotalAshPayload of [
      {
        schemaVersion: 2,
        ash: 500,
        totalAshEarned: 130,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
      },
      {
        schemaVersion: 2,
        ash: 500,
        totalAshEarned: 0,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
      },
      {
        ash: 500,
        lifetimeAsh: 0,
        selectedTurret: 'ashrain',
        unlockedTurrets: ['ashrain'],
      },
      {
        schemaVersion: 2,
        ash: 500,
        totalAshEarned: 130,
        lifetimeAsh: 1000,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
      },
    ] as const) {
      const primaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_w29c_r4_p11',
        payload: badTotalAshPayload,
      });
      const salvaged = salvageCorruptedMetaSavePair(primaryRaw, richTwoTurretBakRaw);
      expect(salvaged.data.ash).toBe(500);
      expect(salvaged.data.selectedTurretId).toBe('ashrain');
      expect(salvaged.data.bonusLevels.hull_reinforce).toBe(2);

      const loaded = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: primaryRaw,
          [META_SAVE_BACKUP_KEY]: richTwoTurretBakRaw,
        }),
      );
      expect(loaded.status).toBe('repaired_corrupt');
      expect(loaded.data.ash).toBe(500);
      expect(loaded.data.selectedTurretId).toBe('ashrain');
    }

    // P1-2: self-contradictory runsCompleted < victories (0 < 1) on starter & non-starter
    for (const badRunsPayload of [
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { runsCompleted: 0, victories: 1, bestTide: 8 },
      },
      {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: null,
        stats: { runsCompleted: 0, victories: 1, bestTide: 8 },
      },
    ] as const) {
      const primaryRaw = JSON.stringify({
        v: 2,
        checksum: 'bad_pri_w29c_r4_p12',
        payload: badRunsPayload,
      });
      const bak = badRunsPayload.selectedTurretId === 'mawbore' ? threeTurretBakRaw : richTwoTurretBakRaw;
      const salvaged = salvageCorruptedMetaSavePair(primaryRaw, bak);
      expect(salvaged.data.ash).toBe(500);
      expect(salvaged.data.selectedTurretId).toBe(badRunsPayload.selectedTurretId);
    }

    // P1-3: valid selectedTurretId missing from BOTH primary.unlockedTurretIds AND backup.unlockedTurretIds
    // (Variant A: multi-turret truncation; Variant B: starter-only + intact cards; Variant C: hybrid fallback)
    const variantAPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r4_p13a',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashlance',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      },
    });
    const salvaged13a = salvageCorruptedMetaSavePair(variantAPrimaryRaw, threeTurretBakRaw);
    expect(salvaged13a.data.ash).toBe(500);
    expect(salvaged13a.data.unlockedTurretIds).not.toContain('ashlance');
    expect(salvaged13a.data.unlockedTurretIds).toEqual(
      expect.arrayContaining(['ashrain', 'ridgebreaker', 'mawbore']),
    );

    const variantBPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r4_p13b',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'mawbore',
        unlockedTurretIds: ['ashrain'],
        unlockedCardIds: [...STARTER_CARD_IDS],
      },
    });
    const salvaged13b = salvageCorruptedMetaSavePair(variantBPrimaryRaw, starterCardsBakRaw);
    expect(salvaged13b.data.ash).toBe(500);
    expect(salvaged13b.data.unlockedTurretIds).not.toContain('mawbore');

    const variantCHybridPrimaryRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r4_p13c',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashlance',
        selectedTurret: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        unlockedCardIds: [...STARTER_CARD_IDS],
      },
    });
    const salvaged13c = salvageCorruptedMetaSavePair(variantCHybridPrimaryRaw, starterCardsBakRaw);
    expect(salvaged13c.data.ash).toBe(500);
    expect(salvaged13c.data.unlockedTurretIds).not.toContain('ashlance');

    // Controls: consistent totalAshEarned >= ash and consistent runsCompleted >= victories still block Ash duplication
    const validOlderTotalAshRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r4_ctrl_ash',
      payload: {
        schemaVersion: 2,
        ash: 500,
        totalAshEarned: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
      },
    });
    expect(salvageCorruptedMetaSavePair(validOlderTotalAshRaw, richTwoTurretBakRaw).data.ash).toBe(
      200,
    );

    const validOlderZeroRunsRaw = JSON.stringify({
      v: 2,
      checksum: 'bad_pri_w29c_r4_ctrl_runs',
      payload: {
        schemaVersion: 2,
        ash: 500,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        stats: { runsCompleted: 0, victories: 0 },
      },
    });
    expect(salvageCorruptedMetaSavePair(validOlderZeroRunsRaw, richTwoTurretBakRaw).data.ash).toBe(
      200,
    );
  });

  it('Wave-30C Bug #1 [P1]: protects equal-precedence divergent / non-subsumed future-schema .bak from silent overwrite in loadMetaSaveWithRaw(), MetaProgressionStore boot, and saveMetaSaveWithRaw() while still healing strictly subsumed & lower-version backups', () => {
    const makeEnv = (version: number, payload: Record<string, unknown>): string =>
      JSON.stringify({
        v: version,
        checksum: computeMetaChecksum(payload),
        payload,
      });

    const v2PrimaryStr = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 210, totalAshEarned: 210 })),
    );
    const v3Base = {
      ...migrateAndSanitizeMetaSave({
        ash: 310,
        totalAshEarned: 310,
        stats: { runsCompleted: 3, victories: 1, bestTide: 10, totalKills: 250 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
      schemaVersion: 3,
    };

    // Case 1: Divergent future data (v3EnvA futureRelics: ['relic-a'] vs v3EnvB futureRelics: ['relic-b'],
    // even though v3EnvB is strictly higher on totalAshEarned/runsCompleted)
    const v3EnvA = makeEnv(3, {
      ...v3Base,
      futureRelics: ['relic-a'],
    });
    const v3EnvB = makeEnv(3, {
      ...v3Base,
      ash: 490,
      totalAshEarned: 900,
      stats: { runsCompleted: 8, victories: 3, bestTide: 16, totalKills: 900 },
      futureRelics: ['relic-b'],
    });

    // 1a. Boot loadMetaSaveWithRaw() / loadMetaSave() without any artificial quota error
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3EnvA,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvB,
      });
      let writeCount = 0;
      const trackedStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writeCount += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const loaded = loadMetaSaveWithRaw(trackedStorage);
      expect(loaded.loadResult.status).toBe('ok');
      expect(loaded.loadResult.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
      expect(loaded.loadResult.data.ash).toBe(210);
      expect(loaded.loadResult.persistResult).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(loaded.primaryRaw).toBe(v2PrimaryStr);
      expect(loaded.backupRaw).toBe(v3EnvA);
      expect(writeCount).toBe(0);
      expect(backing.getItem(META_SAVE_KEY)).toBe(v2PrimaryStr);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);

      const loadOnly = loadMetaSave(trackedStorage);
      expect(loadOnly.persistResult).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(writeCount).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);
    }

    // 1b. Boot new MetaProgressionStore() without any artificial quota error + retryBackupMirror() 0-write
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3EnvA,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvB,
      });
      let writeCount = 0;
      const trackedStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writeCount += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const store = new MetaProgressionStore(trackedStorage);
      expect(writeCount).toBe(0);
      expect(store.getLastSaveResult()).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);

      expect(store.retryBackupMirror()).toBe(false);
      expect(writeCount).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);
      expect(store.getLastSaveResult()).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });

      // Subsequent store.settleRun() saves primary v2 cleanly while preserving BOTH .bak and future.bak
      const beforeAsh = store.getState().ash;
      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 30 });
      expect(store.getState().ash).toBeGreaterThan(beforeAsh);
      expect(store.getLastSaveResult()).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);
      expect((JSON.parse(backing.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope).payload.ash).toBe(
        store.getState().ash,
      );

      const writesAfterSettle = writeCount;
      expect(store.retryBackupMirror()).toBe(false);
      expect(writeCount).toBe(writesAfterSettle);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);
    }

    // 1c. Direct saveMetaSave() & saveMetaSaveWithRaw() on the same divergent pair
    {
      const saveStorage = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3EnvA,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvB,
      });
      const resWithRaw = saveMetaSaveWithRaw(
        saveStorage,
        migrateAndSanitizeMetaSave({ ash: 260, totalAshEarned: 260 }),
      );
      expect(resWithRaw.result).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(resWithRaw.backupRaw).toBe(v3EnvA);
      expect(saveStorage.getItem(META_SAVE_KEY)).toBe(resWithRaw.encoded);
      expect(saveStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(saveStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);

      expect(
        saveMetaSave(saveStorage, migrateAndSanitizeMetaSave({ ash: 275, totalAshEarned: 275 })),
      ).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(saveStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(saveStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);
      expect(
        (JSON.parse(saveStorage.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope).payload.ash,
      ).toBe(275);
    }

    // Case 2: Richer/newer .bak (runsCompleted: 10, totalAshEarned: 2000) strictly subsuming older
    // equal-version future.bak (runsCompleted: 2, totalAshEarned: 300) -> Wave-30E R93-2 Part A
    // symmetrically promotes v3RicherBak into future.bak and heals .bak to v2 cleanly
    {
      const v3RicherBak = makeEnv(3, {
        ...v3Base,
        ash: 900,
        totalAshEarned: 2000,
        stats: { runsCompleted: 10, victories: 4, bestTide: 19, totalKills: 1800 },
        v3Relics: ['old-relic', 'apex-core'],
      });
      const v3OlderArchive = makeEnv(3, {
        ...v3Base,
        ash: 150,
        totalAshEarned: 300,
        stats: { runsCompleted: 2, victories: 0, bestTide: 7, totalKills: 140 },
        v3Relics: ['old-relic'],
      });

      const loadStore = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3RicherBak,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3OlderArchive,
      });
      const loaded = loadMetaSave(loadStore);
      expect(loaded.status).toBe('ok');
      expect(loaded.persistResult).toBeUndefined();
      expect(loadStore.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryStr);
      expect(loadStore.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3RicherBak);

      const saveStore = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3RicherBak,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3OlderArchive,
      });
      expect(
        saveMetaSave(saveStore, migrateAndSanitizeMetaSave({ ash: 330, totalAshEarned: 330 })),
      ).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(saveStore.getItem(META_SAVE_BACKUP_KEY)).toBe(saveStore.getItem(META_SAVE_KEY));
      expect(saveStore.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3RicherBak);
    }

    // Case 3 & 4: Unknown scalar/nested/missing key, equal monotonic stats with different Ash,
    // divergent known turret/bonus, nested future stat, and future turret ID in unlockedTurretIds
    {
      const v99NewerBase = {
        ...v3Base,
        schemaVersion: 99,
        ash: 1200,
        totalAshEarned: 2400,
        stats: { runsCompleted: 12, victories: 5, bestTide: 20, totalKills: 2400 },
      };
      const conflictPairs: ReadonlyArray<{
        readonly label: string;
        readonly bak: string;
        readonly archive: string;
      }> = [
        {
          label: 'scalar future field mismatch',
          bak: makeEnv(99, { ...v3Base, schemaVersion: 99, v99Mode: 'hardcore' }),
          archive: makeEnv(99, { ...v99NewerBase, v99Mode: 'standard' }),
        },
        {
          label: 'extra unknown key in .bak absent from future.bak',
          bak: makeEnv(99, { ...v3Base, schemaVersion: 99, v99Tier: 2 }),
          archive: makeEnv(99, { ...v99NewerBase }),
        },
        {
          label: 'nested unknown object mismatch',
          bak: makeEnv(99, { ...v3Base, schemaVersion: 99, v99Config: { depth: 2, hard: true } }),
          archive: makeEnv(99, {
            ...v99NewerBase,
            v99Config: { depth: 1, hard: false },
          }),
        },
        {
          label: 'equal monotonic stats with different ash',
          bak: makeEnv(99, {
            ...v3Base,
            schemaVersion: 99,
            ash: 800,
            totalAshEarned: 1000,
            stats: { runsCompleted: 5, victories: 2, bestTide: 12, totalKills: 500 },
          }),
          archive: makeEnv(99, {
            ...v3Base,
            schemaVersion: 99,
            ash: 300,
            totalAshEarned: 1000,
            stats: { runsCompleted: 5, victories: 2, bestTide: 12, totalKills: 500 },
          }),
        },
        {
          label: 'non-monotonic conflict: .bak unlocks turret absent from richer future.bak',
          bak: makeEnv(99, {
            ...v3Base,
            schemaVersion: 99,
            unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          }),
          archive: makeEnv(99, {
            ...v99NewerBase,
            unlockedTurretIds: ['ashrain'],
          }),
        },
        {
          label: 'nested unknown future stat mismatch inside stats',
          bak: makeEnv(99, {
            ...v3Base,
            schemaVersion: 99,
            stats: { runsCompleted: 3, victories: 1, bestTide: 10, totalKills: 250, v99Bosses: 3 },
          }),
          archive: makeEnv(99, {
            ...v99NewerBase,
            stats: { runsCompleted: 12, victories: 5, bestTide: 20, totalKills: 2400, v99Bosses: 1 },
          }),
        },
        {
          label: 'future unknown turret ID in .bak unlockedTurretIds absent from future.bak',
          bak: makeEnv(99, {
            ...v3Base,
            schemaVersion: 99,
            unlockedTurretIds: ['ashrain', 'v99_void_lance'],
          }),
          archive: makeEnv(99, {
            ...v99NewerBase,
            unlockedTurretIds: ['ashrain'],
          }),
        },
      ];

      for (const pair of conflictPairs) {
        const loadStorage = createMemoryStorage({
          [META_SAVE_KEY]: v2PrimaryStr,
          [META_SAVE_BACKUP_KEY]: pair.bak,
          [META_SAVE_FUTURE_BACKUP_KEY]: pair.archive,
        });
        const loaded = loadMetaSave(loadStorage);
        expect(loaded.status, pair.label).toBe('ok');
        expect(loaded.persistResult, pair.label).toEqual({
          ok: false,
          error: 'future_archive_conflict',
          primarySaved: true,
          backupSaved: false,
        });
        expect(loadStorage.getItem(META_SAVE_BACKUP_KEY), pair.label).toBe(pair.bak);
        expect(loadStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY), pair.label).toBe(pair.archive);

        const saveStorage = createMemoryStorage({
          [META_SAVE_KEY]: v2PrimaryStr,
          [META_SAVE_BACKUP_KEY]: pair.bak,
          [META_SAVE_FUTURE_BACKUP_KEY]: pair.archive,
        });
        expect(
          saveMetaSave(saveStorage, migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 })),
          pair.label,
        ).toEqual({
          ok: false,
          error: 'future_archive_conflict',
          primarySaved: true,
          backupSaved: false,
        });
        expect(saveStorage.getItem(META_SAVE_BACKUP_KEY), pair.label).toBe(pair.bak);
        expect(saveStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY), pair.label).toBe(pair.archive);
      }
    }

    // Migration path: v1 primary + divergent v3EnvA .bak + v3EnvB future.bak migrates primary safely without clobbering .bak
    {
      const v1Payload = {
        schemaVersion: 1,
        ash: 190,
        totalAshEarned: 190,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        unlockedCardIds: [...STARTER_CARD_IDS],
        bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
        stats: { runsCompleted: 1, victories: 0, bestTide: 5, totalKills: 40 },
      };
      const v1PrimaryStr = makeEnv(1, v1Payload);
      const migrateStorage = createMemoryStorage({
        [META_SAVE_KEY]: v1PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3EnvA,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvB,
      });
      const migrated = loadMetaSave(migrateStorage);
      expect(migrated.status).toBe('migrated');
      expect(migrated.persistResult).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect((JSON.parse(migrateStorage.getItem(META_SAVE_KEY)!) as MetaSaveEnvelope).v).toBe(
        META_SAVE_SCHEMA_VERSION,
      );
      expect(migrateStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(migrateStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);
    }

    // Positive controls:
    // 1. Strictly subsumed older .bak (DEFECT-1 shape) still heals .bak to v2 cleanly
    // 2. Strictly higher v100 in future.bak vs v99 .bak still heals .bak to v2 cleanly
    {
      const v3SubsumedOld = makeEnv(3, {
        ...v3Base,
        v3Relics: ['old-relic'],
        v3Config: { mode: 'standard', tier: 1 },
      });
      const v3SubsumedNew = makeEnv(3, {
        ...v3Base,
        ash: 1800,
        totalAshEarned: 3600,
        stats: { runsCompleted: 12, victories: 5, bestTide: 20, totalKills: 2600 },
        v3Relics: ['old-relic', 'sun-crown', 'apex-core'],
        v3Config: { tier: 1, mode: 'standard' },
      });

      const subsumedLoadStorage = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3SubsumedOld,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3SubsumedNew,
      });
      const loadedSubsumed = loadMetaSave(subsumedLoadStorage);
      expect(loadedSubsumed.status).toBe('ok');
      expect(loadedSubsumed.persistResult).toBeUndefined();
      expect(subsumedLoadStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryStr);
      expect(subsumedLoadStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3SubsumedNew);

      const subsumedSaveStorage = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3SubsumedOld,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3SubsumedNew,
      });
      expect(
        saveMetaSave(subsumedSaveStorage, migrateAndSanitizeMetaSave({ ash: 510, totalAshEarned: 510 })),
      ).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(subsumedSaveStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
        subsumedSaveStorage.getItem(META_SAVE_KEY),
      );
      expect(subsumedSaveStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3SubsumedNew);

      const v99Bak = makeEnv(99, { ...v3Base, schemaVersion: 99, futureRelics: ['relic-a'] });
      const v100Archive = makeEnv(100, { ...v3Base, schemaVersion: 100, futureRelics: ['relic-b'] });

      const higherLoadStorage = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v99Bak,
        [META_SAVE_FUTURE_BACKUP_KEY]: v100Archive,
      });
      const loadedHigher = loadMetaSave(higherLoadStorage);
      expect(loadedHigher.status).toBe('ok');
      expect(loadedHigher.persistResult).toBeUndefined();
      expect(higherLoadStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryStr);
      expect(higherLoadStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v100Archive);

      const higherSaveStorage = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v99Bak,
        [META_SAVE_FUTURE_BACKUP_KEY]: v100Archive,
      });
      expect(
        saveMetaSave(higherSaveStorage, migrateAndSanitizeMetaSave({ ash: 520, totalAshEarned: 520 })),
      ).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(higherSaveStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(
        higherSaveStorage.getItem(META_SAVE_KEY),
      );
      expect(higherSaveStorage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v100Archive);
    }

    // R2 Red-Team hardening (P1 #1, P1 #2, P2 #3, P2 #4):
    // 1. [P1 #1] saveMetaSaveWithRaw() when rawPrimary is ALSO an enveloped future save (v3EnvA)
    //    and rawBackup is a divergent or strictly richer equal-precedence future save (v3EnvB)
    {
      const v3RicherBak = makeEnv(3, {
        ...v3Base,
        ash: 950,
        totalAshEarned: 2100,
        stats: { runsCompleted: 11, victories: 4, bestTide: 19, totalKills: 1900 },
        futureRelics: ['relic-richer'],
      });
      const v3EnvC = makeEnv(3, {
        ...v3Base,
        futureRelics: ['relic-c'],
      });

      for (const scenario of [
        { label: 'primary v3A + divergent bak v3B + empty future.bak', bak: v3EnvB },
        { label: 'primary v3A + richer bak v3Richer + empty future.bak', bak: v3RicherBak },
      ]) {
        const backing = createMemoryStorage({
          [META_SAVE_KEY]: v3EnvA,
          [META_SAVE_BACKUP_KEY]: scenario.bak,
        });
        let writes = 0;
        const st: StorageLike = {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            writes += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };
        const res = saveMetaSaveWithRaw(st, migrateAndSanitizeMetaSave({ ash: 420, totalAshEarned: 420 }));
        expect(res.result, scenario.label).toEqual({
          ok: false,
          error: 'future_archive_conflict',
          primarySaved: false,
          backupSaved: false,
        });
        expect(writes, scenario.label).toBe(0);
        expect(res.backupRaw, scenario.label).toBe(scenario.bak);
        expect(backing.getItem(META_SAVE_KEY), scenario.label).toBe(v3EnvA);
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY), scenario.label).toBeNull();
        expect(backing.getItem(META_SAVE_BACKUP_KEY), scenario.label).toBe(scenario.bak);
      }

      // [R3 P1 #1] 3-way divergent (primary v3A + bak v3B + future.bak v3C) and 2-way divergent
      // (primary v3A + bak v2 + future.bak v3Richer) MUST fail closed with 0 writes (no future.bak clobber)
      for (const scenario of [
        {
          label: 'R3 P1 #1: 3-way divergent primary v3A + bak v3B + future.bak v3C',
          primary: v3EnvA,
          bak: v3EnvB,
          archive: v3EnvC,
        },
        {
          label: 'R3 P1 #1: 2-way divergent primary v3A + bak v2 + future.bak v3Richer',
          primary: v3EnvA,
          bak: v2PrimaryStr,
          archive: v3RicherBak,
        },
      ]) {
        const backing = createMemoryStorage({
          [META_SAVE_KEY]: scenario.primary,
          [META_SAVE_BACKUP_KEY]: scenario.bak,
          [META_SAVE_FUTURE_BACKUP_KEY]: scenario.archive,
        });
        let writes = 0;
        const tracked: StorageLike = {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            writes += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };
        const res = saveMetaSaveWithRaw(tracked, migrateAndSanitizeMetaSave({ ash: 425, totalAshEarned: 425 }));
        expect(res.result, scenario.label).toEqual({
          ok: false,
          error: 'future_archive_conflict',
          primarySaved: false,
          backupSaved: false,
        });
        expect(writes, scenario.label).toBe(0);
        expect(res.backupRaw, scenario.label).toBe(scenario.bak);
        expect(backing.getItem(META_SAVE_KEY), scenario.label).toBe(scenario.primary);
        expect(backing.getItem(META_SAVE_BACKUP_KEY), scenario.label).toBe(scenario.bak);
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY), scenario.label).toBe(scenario.archive);
      }

      // [R3 P1 #1] 2-way strictly older primary (v3SubsumedOld) vs strictly newer future.bak (v3SubsumedNew):
      // MUST NOT downgrade future.bak to v3SubsumedOld while saving v2 to primary & .bak cleanly
      {
        const v3OldPrimary = makeEnv(3, {
          ...v3Base,
          v3Relics: ['old-relic'],
        });
        const v3NewArchive = makeEnv(3, {
          ...v3Base,
          ash: 1800,
          totalAshEarned: 3600,
          stats: { runsCompleted: 12, victories: 5, bestTide: 20, totalKills: 2600 },
          v3Relics: ['old-relic', 'sun-crown', 'apex-core'],
        });
        const st = createMemoryStorage({
          [META_SAVE_KEY]: v3OldPrimary,
          [META_SAVE_BACKUP_KEY]: v2PrimaryStr,
          [META_SAVE_FUTURE_BACKUP_KEY]: v3NewArchive,
        });
        const res = saveMetaSaveWithRaw(st, migrateAndSanitizeMetaSave({ ash: 430, totalAshEarned: 430 }));
        expect(res.result).toEqual({
          ok: true,
          primarySaved: true,
          backupSaved: true,
        });
        expect(st.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3NewArchive);
        expect(st.getItem(META_SAVE_KEY)).toBe(res.encoded);
        expect(st.getItem(META_SAVE_BACKUP_KEY)).toBe(res.encoded);
      }
    }

    // 2. [P1 #2, P2 #3, P2 #4] Previously skipped RECOGNIZED_SAVE_KEYS, valid-v2 selectedTurretId bypass,
    //    and extra top-level envelope metadata MUST all fail-closed with future_archive_conflict
    {
      const v3RicherClean = makeEnv(3, {
        ...v3Base,
        ash: 400,
        totalAshEarned: 400,
        stats: { runsCompleted: 5, victories: 2, bestTide: 14, totalKills: 500 },
      });
      const r2Conflicts: ReadonlyArray<{
        readonly label: string;
        readonly bak: string;
        readonly archive: string;
      }> = [
        {
          label: 'P1 #2: future currency object absent from archive',
          bak: makeEnv(3, { ...v3Base, currency: { voidShards: 999 } }),
          archive: v3RicherClean,
        },
        {
          label: 'P1 #2: totalAshEarned > MAX_SAFE_META_INT clamped equal',
          bak: makeEnv(3, {
            ...v3Base,
            ash: 500,
            totalAshEarned: 5_000_000_000,
            stats: { runsCompleted: 3, victories: 1, bestTide: 10, totalKills: 250 },
          }),
          archive: makeEnv(3, {
            ...v3Base,
            ash: 500,
            totalAshEarned: 1_000_000_000,
            stats: { runsCompleted: 5, victories: 2, bestTide: 14, totalKills: 500 },
          }),
        },
        {
          label: 'P1 #2: non-numeric future ash schema',
          bak: makeEnv(3, {
            ...v3Base,
            ash: { standard: 500, void: 99 },
            totalAshEarned: 1000,
            stats: { runsCompleted: 3, victories: 1, bestTide: 10, totalKills: 250 },
          }),
          archive: makeEnv(3, {
            ...v3Base,
            ash: { standard: 0, void: 0 },
            totalAshEarned: 1500,
            stats: { runsCompleted: 5, victories: 2, bestTide: 14, totalKills: 500 },
          }),
        },
        {
          label: 'P1 #2: payload schemaVersion regression within equal envelope v=3',
          bak: makeEnv(3, { ...v3Base, schemaVersion: 3 }),
          archive: makeEnv(3, {
            ...v3Base,
            schemaVersion: 2,
            ash: 500,
            totalAshEarned: 900,
            stats: { runsCompleted: 8, victories: 3, bestTide: 16, totalKills: 900 },
          }),
        },
        {
          label: 'P1 #2: future version string mismatch',
          bak: makeEnv(3, { ...v3Base, version: '3.2-beta' }),
          archive: v3RicherClean,
        },
        {
          label: 'P1 #2: tutorialCompleted true -> false regression',
          bak: makeEnv(3, { ...v3Base, tutorialCompleted: true }),
          archive: makeEnv(3, {
            ...v3Base,
            tutorialCompleted: false,
            ash: 500,
            totalAshEarned: 900,
            stats: { runsCompleted: 8, victories: 3, bestTide: 16, totalKills: 900 },
          }),
        },
        {
          label: 'P2 #3: valid non-starter v2 selectedTurretId absent from archive unlocks & selection',
          bak: makeEnv(3, {
            ...v3Base,
            selectedTurretId: 'ridgebreaker',
            unlockedTurretIds: ['ashrain'],
          }),
          archive: makeEnv(3, {
            ...v3Base,
            selectedTurretId: 'ashrain',
            unlockedTurretIds: ['ashrain'],
            ash: 500,
            totalAshEarned: 900,
            stats: { runsCompleted: 8, victories: 3, bestTide: 16, totalKills: 900 },
          }),
        },
        {
          label: 'P2 #4: extra top-level envelope metadata slotId absent from archive',
          bak: JSON.stringify({
            v: 3,
            slotId: 'expedition-alpha',
            checksum: computeMetaChecksum(v3Base),
            payload: v3Base,
          }),
          archive: v3RicherClean,
        },
        {
          label: 'R3 P2 #2: archive legacy lifetimeAsh > MAX_SAFE_META_INT must not mask smaller authoritative totalAshEarned',
          bak: makeEnv(3, {
            ...v3Base,
            ash: 2_000_000_000,
            totalAshEarned: undefined,
            stats: { runsCompleted: 3, victories: 1, bestTide: 10, totalKills: 250 },
          }),
          archive: makeEnv(3, {
            ...v3Base,
            ash: 100,
            totalAshEarned: 1_500_000_000,
            lifetimeAsh: 3_000_000_000,
            stats: { runsCompleted: 5, victories: 2, bestTide: 14, totalKills: 500 },
          }),
        },
      ];

      for (const pair of r2Conflicts) {
        const loadStorage = createMemoryStorage({
          [META_SAVE_KEY]: v2PrimaryStr,
          [META_SAVE_BACKUP_KEY]: pair.bak,
          [META_SAVE_FUTURE_BACKUP_KEY]: pair.archive,
        });
        const loaded = loadMetaSave(loadStorage);
        expect(loaded.status, pair.label).toBe('ok');
        expect(loaded.persistResult, pair.label).toEqual({
          ok: false,
          error: 'future_archive_conflict',
          primarySaved: true,
          backupSaved: false,
        });
        expect(loadStorage.getItem(META_SAVE_BACKUP_KEY), pair.label).toBe(pair.bak);

        const saveStorage = createMemoryStorage({
          [META_SAVE_KEY]: v2PrimaryStr,
          [META_SAVE_BACKUP_KEY]: pair.bak,
          [META_SAVE_FUTURE_BACKUP_KEY]: pair.archive,
        });
        expect(
          saveMetaSave(saveStorage, migrateAndSanitizeMetaSave({ ash: 440, totalAshEarned: 440 })),
          pair.label,
        ).toEqual({
          ok: false,
          error: 'future_archive_conflict',
          primarySaved: true,
          backupSaved: false,
        });
        expect(saveStorage.getItem(META_SAVE_BACKUP_KEY), pair.label).toBe(pair.bak);
      }
    }

    // 3. [P2 #4 positive control] Canonically identical reformatted JSON envelope heals cleanly (0 false conflict)
    {
      const canonicalPayload = {
        ...v3Base,
        futureRelics: ['relic-a'],
      };
      const checksum = computeMetaChecksum(canonicalPayload);
      const compactEnv = JSON.stringify({ v: 3, checksum, payload: canonicalPayload });
      const prettyEnv = JSON.stringify({ payload: canonicalPayload, checksum, v: 3 }, null, 2);
      expect(prettyEnv).not.toBe(compactEnv);

      const loadDup = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: prettyEnv,
        [META_SAVE_FUTURE_BACKUP_KEY]: compactEnv,
      });
      const loadedDup = loadMetaSave(loadDup);
      expect(loadedDup.status).toBe('ok');
      expect(loadedDup.persistResult).toBeUndefined();
      expect(loadDup.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryStr);
      expect(loadDup.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(compactEnv);

      const saveDup = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: prettyEnv,
        [META_SAVE_FUTURE_BACKUP_KEY]: compactEnv,
      });
      expect(
        saveMetaSave(saveDup, migrateAndSanitizeMetaSave({ ash: 530, totalAshEarned: 530 })),
      ).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(saveDup.getItem(META_SAVE_BACKUP_KEY)).toBe(saveDup.getItem(META_SAVE_KEY));
      expect(saveDup.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(compactEnv);
    }
  });

  it('Wave-30E R93-1/R93-2: protects divergent equal-precedence future .bak during future-primary mirror, symmetrically promotes subsuming .bak to future.bak, and prevents future-primary split-brain writes', () => {
    const v2PrimaryStr = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 215, totalAshEarned: 215 })),
    );
    const makeEnv = (version: number, payload: Record<string, unknown>): string =>
      JSON.stringify({
        v: version,
        checksum: computeMetaChecksum(payload),
        payload,
      });

    const v3Base = {
      ...migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 200,
        stats: { runsCompleted: 2, victories: 0, bestTide: 6, totalKills: 120 },
      }),
      schemaVersion: 3,
    };
    const v3EnvA = makeEnv(3, {
      ...v3Base,
      ash: 100,
      totalAshEarned: 200,
      v3Relics: ['relic-a'],
    });
    const v3EnvB = makeEnv(3, {
      ...v3Base,
      ash: 9000,
      totalAshEarned: 9000,
      stats: { runsCompleted: 14, victories: 6, bestTide: 20, totalKills: 4200 },
      v3Relics: ['relic-b'],
    });
    const v3EnvBPlus = makeEnv(3, {
      ...v3Base,
      ash: 9500,
      totalAshEarned: 9800,
      stats: { runsCompleted: 16, victories: 7, bestTide: 20, totalKills: 5000 },
      v3Relics: ['relic-b', 'crown-b'],
    });
    const v3EnvRicherOverA = makeEnv(3, {
      ...v3Base,
      ash: 9000,
      totalAshEarned: 9000,
      stats: { runsCompleted: 14, victories: 6, bestTide: 20, totalKills: 4200 },
      v3Relics: ['relic-a', 'apex-core'],
    });
    const v3EnvOlderC = makeEnv(3, {
      ...v3Base,
      ash: 100,
      totalAshEarned: 200,
      stats: { runsCompleted: 2, victories: 0, bestTide: 6, totalKills: 120 },
      v3Relics: ['old-relic'],
    });
    const v3EnvRicherB = makeEnv(3, {
      ...v3Base,
      ash: 1400,
      totalAshEarned: 2800,
      stats: { runsCompleted: 11, victories: 4, bestTide: 19, totalKills: 2200 },
      v3Relics: ['old-relic', 'apex-core'],
    });

    // 1. [R93-1] Enveloped future primary v3A + divergent or strictly richer enveloped future .bak
    //    (future.bak = null) -> 0 writes, future_archive_conflict, .bak preserved in loadMetaSaveWithRaw,
    //    MetaProgressionStore boot, retryBackupMirror(), and canRetryMirrorOverFutureBackup()
    for (const scenario of [
      { label: 'divergent v3B .bak', bak: v3EnvB },
      { label: 'strictly richer v3RicherOverA .bak', bak: v3EnvRicherOverA },
    ]) {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v3EnvA,
        [META_SAVE_BACKUP_KEY]: scenario.bak,
      });
      let writeCount = 0;
      const tracked: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writeCount += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const loaded = loadMetaSaveWithRaw(tracked);
      expect(loaded.loadResult.status, scenario.label).toBe('ok');
      expect(loaded.loadResult.sourceVersion, scenario.label).toBe(3);
      expect(loaded.loadResult.data.ash, scenario.label).toBe(100);
      expect(loaded.loadResult.persistResult, scenario.label).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(loaded.primaryRaw, scenario.label).toBe(v3EnvA);
      expect(loaded.backupRaw, scenario.label).toBe(scenario.bak);
      expect(writeCount, scenario.label).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY), scenario.label).toBe(scenario.bak);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY), scenario.label).toBeNull();

      const store = new MetaProgressionStore(tracked);
      expect(writeCount, scenario.label).toBe(0);
      expect(store.getLastSaveResult(), scenario.label).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(store.retryBackupMirror(), scenario.label).toBe(false);
      expect(writeCount, scenario.label).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY), scenario.label).toBe(scenario.bak);
      expect(store.getLastSaveResult(), scenario.label).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });

      expect(canRetryMirrorOverFutureBackup(v3EnvA, scenario.bak), scenario.label).toBe(false);
      expect(canRetryMirrorOverFutureBackup(v3EnvA, scenario.bak, null), scenario.label).toBe(false);
    }

    // 1b. [R93-1 positive controls]
    //     (i) Strictly subsumed .bak (v3EnvOlderC) still mirrors to v3EnvRicherB cleanly
    {
      const loadBacking = createMemoryStorage({
        [META_SAVE_KEY]: v3EnvRicherB,
        [META_SAVE_BACKUP_KEY]: v3EnvOlderC,
      });
      const loaded = loadMetaSaveWithRaw(loadBacking);
      expect(loaded.loadResult.status).toBe('ok');
      expect(loaded.loadResult.persistResult).toBeUndefined();
      expect(loaded.backupRaw).toBe(v3EnvRicherB);
      expect(loadBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvRicherB);

      const quotaBacking = createMemoryStorage({
        [META_SAVE_KEY]: v3EnvRicherB,
        [META_SAVE_BACKUP_KEY]: v3EnvOlderC,
      });
      let blockBak = true;
      let futureReads = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => {
          if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            futureReads += 1;
          }
          return quotaBacking.getItem(k);
        },
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          quotaBacking.setItem(k, v);
        },
        removeItem: (k) => quotaBacking.removeItem(k),
      });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      blockBak = false;
      futureReads = 0;
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(quotaBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvRicherB);
      expect(futureReads).toBe(0);
      expect(canRetryMirrorOverFutureBackup(v3EnvRicherB, v3EnvOlderC)).toBe(true);
    }

    //     (ii) Divergent .bak v3EnvB already archived (verbatim or subsumed) in future.bak mirrors v3EnvA cleanly
    for (const archiveCase of [
      { label: 'verbatim in future.bak', archive: v3EnvB },
      { label: 'strictly subsumed by future.bak', archive: v3EnvBPlus },
    ]) {
      const loadBacking = createMemoryStorage({
        [META_SAVE_KEY]: v3EnvA,
        [META_SAVE_BACKUP_KEY]: v3EnvB,
        [META_SAVE_FUTURE_BACKUP_KEY]: archiveCase.archive,
      });
      const loaded = loadMetaSaveWithRaw(loadBacking);
      expect(loaded.loadResult.status, archiveCase.label).toBe('ok');
      expect(loaded.loadResult.persistResult, archiveCase.label).toBeUndefined();
      expect(loaded.backupRaw, archiveCase.label).toBe(v3EnvA);
      expect(loadBacking.getItem(META_SAVE_BACKUP_KEY), archiveCase.label).toBe(v3EnvA);
      expect(loadBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY), archiveCase.label).toBe(
        archiveCase.archive,
      );
      expect(
        canRetryMirrorOverFutureBackup(v3EnvA, v3EnvB, archiveCase.archive),
        archiveCase.label,
      ).toBe(true);

      // Boot with conflict (no archive), then external tab archives v3EnvB -> retryBackupMirror() unblocks
      const retryBacking = createMemoryStorage({
        [META_SAVE_KEY]: v3EnvA,
        [META_SAVE_BACKUP_KEY]: v3EnvB,
      });
      const store = new MetaProgressionStore(retryBacking);
      expect(store.getLastSaveResult().error, archiveCase.label).toBe('future_archive_conflict');
      retryBacking.setItem(META_SAVE_FUTURE_BACKUP_KEY, archiveCase.archive);
      expect(store.retryBackupMirror(), archiveCase.label).toBe(true);
      expect(store.getLastSaveResult(), archiveCase.label).toEqual({ ok: true });
      expect(retryBacking.getItem(META_SAVE_BACKUP_KEY), archiveCase.label).toBe(v3EnvA);
    }

    // 1c. [R93-1 un-enveloped future primary] Strict compareFuturePrecedence > 0 only
    {
      const v3RawA = JSON.stringify({
        schemaVersion: 3,
        ash: 120,
        totalAshEarned: 120,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        rawTag: 'v3-a',
      });
      const v3RawB = JSON.stringify({
        schemaVersion: 3,
        ash: 9000,
        totalAshEarned: 9000,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        rawTag: 'v3-b',
      });
      const v4Raw = JSON.stringify({
        schemaVersion: 4,
        ash: 400,
        totalAshEarned: 400,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        rawTag: 'v4-primary',
      });

      const equalUnenvBacking = createMemoryStorage({
        [META_SAVE_KEY]: v3RawA,
        [META_SAVE_BACKUP_KEY]: v3RawB,
      });
      let equalUnenvWrites = 0;
      const equalLoaded = loadMetaSaveWithRaw({
        getItem: (k) => equalUnenvBacking.getItem(k),
        setItem: (k, v) => {
          equalUnenvWrites += 1;
          equalUnenvBacking.setItem(k, v);
        },
        removeItem: (k) => equalUnenvBacking.removeItem(k),
      });
      expect(equalLoaded.loadResult.status).toBe('ok');
      expect(equalLoaded.loadResult.sourceVersion).toBe(3);
      expect(equalUnenvWrites).toBe(0);
      expect(equalUnenvBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3RawB);
      expect(canRetryMirrorOverFutureBackup(v3RawA, v3RawB)).toBe(false);
      expect(canRetryMirrorOverFutureBackup(v3RawA, v3RawB, v3RawB)).toBe(false);

      // Positive control: v4 un-enveloped primary over v3 un-enveloped .bak still mirrors cleanly
      const higherUnenvBacking = createMemoryStorage({
        [META_SAVE_KEY]: v4Raw,
        [META_SAVE_BACKUP_KEY]: v3RawB,
      });
      const higherLoaded = loadMetaSaveWithRaw(higherUnenvBacking);
      expect(higherLoaded.loadResult.status).toBe('ok');
      expect(higherLoaded.loadResult.sourceVersion).toBe(4);
      expect(higherUnenvBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v4Raw);
      expect(canRetryMirrorOverFutureBackup(v4Raw, v3RawB)).toBe(true);
    }

    // 2. [R93-2 Part A] Richer v3 .bak B strictly subsuming older v3 future.bak C (with v2 primary)
    //    promotes B into future.bak and heals .bak to v2 cleanly in BOTH loadMetaSaveWithRaw and saveMetaSaveWithRaw
    {
      const loadBacking = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3EnvRicherB,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvOlderC,
      });
      const loaded = loadMetaSaveWithRaw(loadBacking);
      expect(loaded.loadResult.status).toBe('ok');
      expect(loaded.loadResult.persistResult).toBeUndefined();
      expect(loaded.backupRaw).toBe(v2PrimaryStr);
      expect(loadBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvRicherB);
      expect(loadBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryStr);

      const saveBacking = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3EnvRicherB,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvOlderC,
      });
      const saved = saveMetaSaveWithRaw(
        saveBacking,
        migrateAndSanitizeMetaSave({ ash: 345, totalAshEarned: 345 }),
      );
      expect(saved.result).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(saved.backupRaw).toBe(saved.encoded);
      expect(saveBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvRicherB);
      expect(saveBacking.getItem(META_SAVE_KEY)).toBe(saved.encoded);
      expect(saveBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(saved.encoded);

      // Quota failure writing future.bak during promotion MUST preserve .bak intact and recover on retry
      const quotaLoadBacking = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3EnvRicherB,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvOlderC,
      });
      let blockFutureArchive = true;
      const quotaStorage: StorageLike = {
        getItem: (k) => quotaLoadBacking.getItem(k),
        setItem: (k, v) => {
          if (blockFutureArchive && k === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Future archive quota full', 'QuotaExceededError');
          }
          quotaLoadBacking.setItem(k, v);
        },
        removeItem: (k) => quotaLoadBacking.removeItem(k),
      };
      const quotaStore = new MetaProgressionStore(quotaStorage);
      expect(quotaStore.getLastSaveResult().ok).toBe(false);
      expect(quotaStore.getLastSaveResult().primarySaved).toBe(true);
      expect(quotaStore.getLastSaveResult().backupSaved).toBe(false);
      expect(quotaLoadBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvRicherB);
      expect(quotaLoadBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvOlderC);

      blockFutureArchive = false;
      expect(quotaStore.retryBackupMirror()).toBe(true);
      expect(quotaStore.getLastSaveResult()).toEqual({ ok: true });
      expect(quotaLoadBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvRicherB);
      expect(quotaLoadBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryStr);

      const quotaSaveBacking = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3EnvRicherB,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvOlderC,
      });
      const quotaSaveRes = saveMetaSaveWithRaw(
        {
          getItem: (k) => quotaSaveBacking.getItem(k),
          setItem: (k, v) => {
            if (k === META_SAVE_FUTURE_BACKUP_KEY) {
              throw new DOMException('Future archive quota full', 'QuotaExceededError');
            }
            quotaSaveBacking.setItem(k, v);
          },
          removeItem: (k) => quotaSaveBacking.removeItem(k),
        },
        migrateAndSanitizeMetaSave({ ash: 350, totalAshEarned: 350 }),
      );
      expect(quotaSaveRes.result.ok).toBe(false);
      expect(quotaSaveRes.result.primarySaved).toBe(false);
      expect(quotaSaveRes.result.backupSaved).toBe(false);
      expect(quotaSaveBacking.getItem(META_SAVE_KEY)).toBe(v2PrimaryStr);
      expect(quotaSaveBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvRicherB);
      expect(quotaSaveBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvOlderC);

      // Truly divergent .bak vs future.bak STILL returns future_archive_conflict
      const divLoad = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3EnvA,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvB,
      });
      expect(loadMetaSaveWithRaw(divLoad).loadResult.persistResult).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(divLoad.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(divLoad.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);
    }

    // 3. [R93-2 Part B] Enveloped future primary v3A + divergent enveloped future .bak
    //    aborts with 0 writes in saveMetaSaveWithRaw() (no 3-way split-brain!), while strictly richer
    //    .bak (v3RicherOverA subsuming v3A) losslessly promotes .bak into future.bak and writes v2 cleanly,
    //    and v2 primary + divergent future .bak/future.bak STILL saves v2 primary so live Ash is never lost
    {
      for (const scenario of [
        {
          label: 'primary v3A + divergent bak v3B + empty future.bak',
          primary: v3EnvA,
          bak: v3EnvB,
          archive: null as string | null,
        },
        {
          label: 'primary v3RicherB (subsumes future.bak v3OlderC) + divergent bak v3EnvB',
          primary: v3EnvRicherB,
          bak: v3EnvB,
          archive: v3EnvOlderC,
        },
      ]) {
        const initial: Record<string, string> = {
          [META_SAVE_KEY]: scenario.primary,
          [META_SAVE_BACKUP_KEY]: scenario.bak,
        };
        if (scenario.archive !== null) {
          initial[META_SAVE_FUTURE_BACKUP_KEY] = scenario.archive;
        }
        const backing = createMemoryStorage(initial);
        let writeCount = 0;
        const res = saveMetaSaveWithRaw(
          {
            getItem: (k) => backing.getItem(k),
            setItem: (k, v) => {
              writeCount += 1;
              backing.setItem(k, v);
            },
            removeItem: (k) => backing.removeItem(k),
          },
          migrateAndSanitizeMetaSave({ ash: 495, totalAshEarned: 495 }),
        );
        expect(res.result, scenario.label).toEqual({
          ok: false,
          error: 'future_archive_conflict',
          primarySaved: false,
          backupSaved: false,
        });
        expect(writeCount, scenario.label).toBe(0);
        expect(res.backupRaw, scenario.label).toBe(scenario.bak);
        expect(backing.getItem(META_SAVE_KEY), scenario.label).toBe(scenario.primary);
        expect(backing.getItem(META_SAVE_BACKUP_KEY), scenario.label).toBe(scenario.bak);
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY), scenario.label).toBe(scenario.archive);
      }

      // Strictly richer .bak (v3EnvRicherOverA strictly subsumes v3EnvA) with empty future.bak:
      // losslessly promotes v3EnvRicherOverA verbatim into future.bak and writes v2 to primary & .bak
      {
        const promoBacking = createMemoryStorage({
          [META_SAVE_KEY]: v3EnvA,
          [META_SAVE_BACKUP_KEY]: v3EnvRicherOverA,
        });
        const promoRes = saveMetaSaveWithRaw(
          promoBacking,
          migrateAndSanitizeMetaSave({ ash: 495, totalAshEarned: 495 }),
        );
        expect(promoRes.result).toEqual({
          ok: true,
          primarySaved: true,
          backupSaved: true,
        });
        expect(promoRes.backupRaw).toBe(promoRes.encoded);
        expect(promoBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvRicherOverA);
        expect(promoBacking.getItem(META_SAVE_KEY)).toBe(promoRes.encoded);
        expect(promoBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(promoRes.encoded);
      }

      // Contrast: v2 primary + divergent v3A .bak + v3B future.bak STILL saves v2 primary (live Ash preserved!)
      const v2PrimaryBacking = createMemoryStorage({
        [META_SAVE_KEY]: v2PrimaryStr,
        [META_SAVE_BACKUP_KEY]: v3EnvA,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvB,
      });
      const v2Res = saveMetaSaveWithRaw(
        v2PrimaryBacking,
        migrateAndSanitizeMetaSave({ ash: 515, totalAshEarned: 515 }),
      );
      expect(v2Res.result).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(v2PrimaryBacking.getItem(META_SAVE_KEY)).toBe(v2Res.encoded);
      expect(v2PrimaryBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(v2PrimaryBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvB);
    }
  });

  it('[Wave-31C] unifies isFutureBackupAlreadyArchivedOrSuperseded across future-primary mirror & v2 retryBackupMirror and fails closed on throwing future.bak reads', () => {
    const v2PrimaryStr = JSON.stringify(
      createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 220, totalAshEarned: 220 })),
    );
    const makeEnv = (version: number, payload: Record<string, unknown>): string =>
      JSON.stringify({
        v: version,
        checksum: computeMetaChecksum(payload),
        payload,
      });

    const v3Base = {
      ...migrateAndSanitizeMetaSave({
        ash: 120,
        totalAshEarned: 240,
        stats: { runsCompleted: 3, victories: 1, bestTide: 8, totalKills: 180 },
      }),
      schemaVersion: 3,
    };
    const v3Old = makeEnv(3, {
      ...v3Base,
      v3Relics: ['ember-shard'],
    });
    const v3Richer = makeEnv(3, {
      ...v3Base,
      ash: 1500,
      totalAshEarned: 3200,
      stats: { runsCompleted: 12, victories: 5, bestTide: 19, totalKills: 2600 },
      v3Relics: ['ember-shard', 'crown-prism'],
    });
    const v3Divergent = makeEnv(3, {
      ...v3Base,
      ash: 1600,
      totalAshEarned: 3400,
      stats: { runsCompleted: 13, victories: 6, bestTide: 20, totalKills: 2900 },
      v3Relics: ['divergent-relic'],
    });
    const v3EnvA = makeEnv(3, {
      ...v3Base,
      ash: 300,
      totalAshEarned: 600,
      v3Relics: ['branch-a'],
    });
    const v3EnvB = makeEnv(3, {
      ...v3Base,
      ash: 750,
      totalAshEarned: 1100,
      stats: { runsCompleted: 7, victories: 2, bestTide: 14, totalKills: 900 },
      v3Relics: ['branch-b'],
    });
    const v3EnvC = makeEnv(3, {
      ...v3Base,
      ash: 980,
      totalAshEarned: 1900,
      stats: { runsCompleted: 9, victories: 3, bestTide: 16, totalKills: 1400 },
      v3Relics: ['branch-c'],
    });
    const v4Env = makeEnv(4, {
      ...v3Base,
      schemaVersion: 4,
      ash: 4200,
      totalAshEarned: 8400,
      stats: { runsCompleted: 24, victories: 11, bestTide: 20, totalKills: 7200 },
      v4Relics: ['v4-apex'],
    });
    const v3RawObjA = JSON.stringify({
      ...v3Base,
      ash: 120,
      totalAshEarned: 240,
      v3Relics: ['raw-a'],
    });
    const v3RawObjB = JSON.stringify({
      ...v3Base,
      ash: 1500,
      totalAshEarned: 3200,
      stats: { runsCompleted: 12, victories: 5, bestTide: 19, totalKills: 2600 },
      v3Relics: ['raw-a', 'raw-b'],
    });

    // (a) Future primary v3EnvB + divergent .bak v3EnvA + strictly higher v4Env future.bak ->
    //     mirrors v3EnvB to .bak without future_archive_conflict while keeping v4Env intact;
    //     contrast with divergent v3EnvC future.bak -> fails closed with 0 writes.
    {
      expect(canRetryMirrorOverFutureBackup(v3EnvB, v3EnvA, v4Env)).toBe(true);
      expect(canRetryMirrorOverFutureBackup(v3EnvB, v3EnvA, v3EnvC)).toBe(false);

      // loadMetaSaveWithRaw with v4Env in future.bak
      const loadBacking = createMemoryStorage({
        [META_SAVE_KEY]: v3EnvB,
        [META_SAVE_BACKUP_KEY]: v3EnvA,
        [META_SAVE_FUTURE_BACKUP_KEY]: v4Env,
      });
      let loadBakWrites = 0;
      let loadFutureWrites = 0;
      const loaded = loadMetaSaveWithRaw({
        getItem: (k) => loadBacking.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY) {
            loadBakWrites += 1;
          } else if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            loadFutureWrites += 1;
          }
          loadBacking.setItem(k, v);
        },
        removeItem: (k) => loadBacking.removeItem(k),
      });
      expect(loaded.loadResult.status).toBe('ok');
      expect(loaded.loadResult.sourceVersion).toBe(3);
      expect(loaded.loadResult.persistResult).toBeUndefined();
      expect(loaded.backupRaw).toBe(v3EnvB);
      expect(loadBakWrites).toBe(1);
      expect(loadFutureWrites).toBe(0);
      expect(loadBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvB);
      expect(loadBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v4Env);

      // MetaProgressionStore.retryBackupMirror unblocks when future.bak upgrades to v4Env
      const retryBacking = createMemoryStorage({
        [META_SAVE_KEY]: v3EnvB,
        [META_SAVE_BACKUP_KEY]: v3EnvA,
      });
      let retryBakWrites = 0;
      let retryFutureWrites = 0;
      const retryStore = new MetaProgressionStore({
        getItem: (k) => retryBacking.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY) {
            retryBakWrites += 1;
          } else if (k === META_SAVE_FUTURE_BACKUP_KEY) {
            retryFutureWrites += 1;
          }
          retryBacking.setItem(k, v);
        },
        removeItem: (k) => retryBacking.removeItem(k),
      });
      expect(retryStore.getLastSaveResult()).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      retryBacking.setItem(META_SAVE_FUTURE_BACKUP_KEY, v4Env);
      retryBakWrites = 0;
      retryFutureWrites = 0;
      expect(retryStore.retryBackupMirror()).toBe(true);
      expect(retryBakWrites).toBe(1);
      expect(retryFutureWrites).toBe(0);
      expect(retryStore.getLastSaveResult()).toEqual({ ok: true });
      expect(retryBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvB);
      expect(retryBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v4Env);

      // Contrast: divergent v3EnvC in future.bak still fails closed with 0 writes
      const conflictBacking = createMemoryStorage({
        [META_SAVE_KEY]: v3EnvB,
        [META_SAVE_BACKUP_KEY]: v3EnvA,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3EnvC,
      });
      let conflictWrites = 0;
      const conflictStorage: StorageLike = {
        getItem: (k) => conflictBacking.getItem(k),
        setItem: (k, v) => {
          conflictWrites += 1;
          conflictBacking.setItem(k, v);
        },
        removeItem: (k) => conflictBacking.removeItem(k),
      };
      const conflictLoaded = loadMetaSaveWithRaw(conflictStorage);
      expect(conflictLoaded.loadResult.persistResult).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(conflictWrites).toBe(0);
      expect(conflictBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(conflictBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvC);

      const conflictStore = new MetaProgressionStore(conflictStorage);
      expect(conflictStore.retryBackupMirror()).toBe(false);
      expect(conflictWrites).toBe(0);
      expect(conflictBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
      expect(conflictBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3EnvC);
      expect(conflictStore.getLastSaveResult()).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
    }

    // (b) MetaProgressionStore.retryBackupMirror with valid v2 primary, .bak = v3Old,
    //     future.bak = v3Richer (subsuming v3Old, NOT pendingFutureArchiveRaw) heals .bak to v2
    //     with 0 future.bak writes; contrast with divergent v3Divergent -> stays protected (0 writes).
    {
      const backing = createMemoryStorage();
      let blockBak = true;
      let bakWrites = 0;
      let futureWrites = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          if (!blockBak) {
            if (k === META_SAVE_BACKUP_KEY) {
              bakWrites += 1;
            } else if (k === META_SAVE_FUTURE_BACKUP_KEY) {
              futureWrites += 1;
            }
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 15 });
      const v2PrimaryAfterSettle = backing.getItem(META_SAVE_KEY);
      expect(v2PrimaryAfterSettle).not.toBeNull();
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      blockBak = false;
      backing.setItem(META_SAVE_BACKUP_KEY, v3Old);
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v3Richer);
      bakWrites = 0;
      futureWrites = 0;

      expect(store.retryBackupMirror()).toBe(true);
      expect(futureWrites).toBe(0);
      expect(bakWrites).toBe(1);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v2PrimaryAfterSettle);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3Richer);
      expect(store.getLastSaveResult()).toEqual({ ok: true });

      // Contrast: divergent v3Divergent in future.bak keeps v3Old .bak strictly protected (0 writes)
      const divBacking = createMemoryStorage();
      let divBlockBak = true;
      let divWrites = 0;
      const divStore = new MetaProgressionStore({
        getItem: (k) => divBacking.getItem(k),
        setItem: (k, v) => {
          if (divBlockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          if (!divBlockBak) {
            divWrites += 1;
          }
          divBacking.setItem(k, v);
        },
        removeItem: (k) => divBacking.removeItem(k),
      });

      divStore.settleRun({ outcome: 'defeat', finalTide: 3, kills: 15 });
      divBlockBak = false;
      divBacking.setItem(META_SAVE_BACKUP_KEY, v3Old);
      divBacking.setItem(META_SAVE_FUTURE_BACKUP_KEY, v3Divergent);
      divWrites = 0;

      expect(divStore.retryBackupMirror()).toBe(false);
      expect(divWrites).toBe(0);
      expect(divBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(v3Old);
      expect(divBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3Divergent);
      expect(divStore.getLastSaveResult().ok).toBe(false);
    }

    // (c) isFutureBackupAlreadyArchivedOrSuperseded matrix + zero-parse fast paths
    {
      expect(isFutureBackupAlreadyArchivedOrSuperseded(v3Old, v3Richer)).toBe(true);
      expect(isFutureBackupAlreadyArchivedOrSuperseded(v3Richer, v3Old)).toBe(false);
      expect(isFutureBackupAlreadyArchivedOrSuperseded(v3EnvA, v3EnvB)).toBe(false);
      expect(isFutureBackupAlreadyArchivedOrSuperseded(v3RawObjA, v3RawObjB)).toBe(false);
      expect(isFutureBackupAlreadyArchivedOrSuperseded(v3EnvA, v4Env)).toBe(true);

      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(isFutureBackupAlreadyArchivedOrSuperseded(v3EnvA, v3EnvA)).toBe(true);
        expect(isFutureBackupAlreadyArchivedOrSuperseded(v3EnvA, null)).toBe(false);
        expect(parseSpy).not.toHaveBeenCalled();
      } finally {
        parseSpy.mockRestore();
      }
    }

    // (d) Throwing META_SAVE_FUTURE_BACKUP_KEY read (SecurityError) fails closed with 0 writes
    //     across loadMetaSaveWithRaw, saveMetaSaveWithRaw, and retryBackupMirror (never throws)
    {
      for (const pair of [
        { label: 'v3EnvB primary + v3EnvA bak', primary: v3EnvB, bak: v3EnvA },
        { label: 'v2 primary + v3EnvA bak', primary: v2PrimaryStr, bak: v3EnvA },
      ]) {
        // loadMetaSaveWithRaw
        {
          const backing = createMemoryStorage({
            [META_SAVE_KEY]: pair.primary,
            [META_SAVE_BACKUP_KEY]: pair.bak,
            [META_SAVE_FUTURE_BACKUP_KEY]: v4Env,
          });
          let writes = 0;
          let removes = 0;
          const throwingStorage: StorageLike = {
            getItem: (k) => {
              if (k === META_SAVE_FUTURE_BACKUP_KEY) {
                throw new DOMException('Future archive access denied', 'SecurityError');
              }
              return backing.getItem(k);
            },
            setItem: (k, v) => {
              writes += 1;
              backing.setItem(k, v);
            },
            removeItem: (k) => {
              removes += 1;
              backing.removeItem(k);
            },
          };
          const loaded = loadMetaSaveWithRaw(throwingStorage);
          expect(loaded.loadResult.status, pair.label).toBe('ok');
          expect(loaded.loadResult.readError, pair.label).toContain('SecurityError');
          expect(writes, pair.label).toBe(0);
          expect(removes, pair.label).toBe(0);
          expect(backing.getItem(META_SAVE_BACKUP_KEY), pair.label).toBe(pair.bak);
          expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY), pair.label).toBe(v4Env);
        }

        // saveMetaSaveWithRaw
        {
          const backing = createMemoryStorage({
            [META_SAVE_KEY]: pair.primary,
            [META_SAVE_BACKUP_KEY]: pair.bak,
            [META_SAVE_FUTURE_BACKUP_KEY]: v4Env,
          });
          let writes = 0;
          let removes = 0;
          const throwingStorage: StorageLike = {
            getItem: (k) => {
              if (k === META_SAVE_FUTURE_BACKUP_KEY) {
                throw new DOMException('Future archive access denied', 'SecurityError');
              }
              return backing.getItem(k);
            },
            setItem: (k, v) => {
              writes += 1;
              backing.setItem(k, v);
            },
            removeItem: (k) => {
              removes += 1;
              backing.removeItem(k);
            },
          };
          const saved = saveMetaSaveWithRaw(
            throwingStorage,
            migrateAndSanitizeMetaSave({ ash: 640, totalAshEarned: 640 }),
          );
          expect(saved.result.ok, pair.label).toBe(false);
          expect(saved.result.primarySaved, pair.label).toBe(false);
          expect(saved.result.backupSaved, pair.label).toBe(false);
          expect(saved.result.error, pair.label).toContain('SecurityError');
          expect(writes, pair.label).toBe(0);
          expect(removes, pair.label).toBe(0);
          expect(backing.getItem(META_SAVE_KEY), pair.label).toBe(pair.primary);
          expect(backing.getItem(META_SAVE_BACKUP_KEY), pair.label).toBe(pair.bak);
          expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY), pair.label).toBe(v4Env);
        }
      }

      // retryBackupMirror under v3EnvB primary + v3EnvA .bak when future.bak read throws SecurityError
      {
        const backing = createMemoryStorage({
          [META_SAVE_KEY]: v3EnvB,
          [META_SAVE_BACKUP_KEY]: v3EnvA,
        });
        let throwFutureRead = false;
        let writes = 0;
        const store = new MetaProgressionStore({
          getItem: (k) => {
            if (throwFutureRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
              throw new DOMException('Future archive access denied', 'SecurityError');
            }
            return backing.getItem(k);
          },
          setItem: (k, v) => {
            writes += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        });
        expect(store.getLastSaveResult().error).toBe('future_archive_conflict');
        backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v4Env);
        throwFutureRead = true;
        writes = 0;

        expect(store.retryBackupMirror()).toBe(false);
        expect(writes).toBe(0);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v4Env);
        expect(store.getLastSaveResult().ok).toBe(false);
      }

      // retryBackupMirror under v2 primary + v3EnvA .bak (boot pendingFutureArchiveRaw path) when future.bak read throws SecurityError
      {
        const backing = createMemoryStorage({
          [META_SAVE_KEY]: v2PrimaryStr,
          [META_SAVE_BACKUP_KEY]: v3EnvA,
        });
        let blockFutureArchiveWrite = true;
        let throwFutureRead = false;
        let writesAfterBoot = 0;
        const store = new MetaProgressionStore({
          getItem: (k) => {
            if (throwFutureRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
              throw new DOMException('Future archive access denied', 'SecurityError');
            }
            return backing.getItem(k);
          },
          setItem: (k, v) => {
            if (blockFutureArchiveWrite && k === META_SAVE_FUTURE_BACKUP_KEY) {
              throw new DOMException('Archive quota exceeded', 'QuotaExceededError');
            }
            if (!blockFutureArchiveWrite) {
              writesAfterBoot += 1;
            }
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        });
        expect(store.getLastSaveResult().ok).toBe(false);
        blockFutureArchiveWrite = false;
        backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v4Env);
        throwFutureRead = true;
        writesAfterBoot = 0;

        expect(store.retryBackupMirror()).toBe(false);
        expect(writesAfterBoot).toBe(0);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3EnvA);
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v4Env);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(store.getLastSaveResult().error).toContain('SecurityError');
      }

      // retryBackupMirror under v2 primary (settleRun path, pendingFutureArchiveRaw = null) + v3Old .bak + v3Richer future.bak when future.bak read throws SecurityError
      {
        const backing = createMemoryStorage();
        let blockBak = true;
        let throwFutureRead = false;
        let writesAfterBlock = 0;
        const store = new MetaProgressionStore({
          getItem: (k) => {
            if (throwFutureRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
              throw new DOMException('Future archive access denied', 'SecurityError');
            }
            return backing.getItem(k);
          },
          setItem: (k, v) => {
            if (blockBak && k === META_SAVE_BACKUP_KEY) {
              throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
            }
            if (!blockBak) {
              writesAfterBlock += 1;
            }
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        });
        store.settleRun({ outcome: 'defeat', finalTide: 3, kills: 15 });
        blockBak = false;
        backing.setItem(META_SAVE_BACKUP_KEY, v3Old);
        backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v3Richer);
        throwFutureRead = true;
        writesAfterBlock = 0;

        expect(store.retryBackupMirror()).toBe(false);
        expect(writesAfterBlock).toBe(0);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3Old);
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3Richer);
        expect(store.getLastSaveResult().ok).toBe(false);
      }
    }
  });

  it('[Wave-31D] arms pendingFutureArchiveRaw across mid-session/migrated/repaired/flushed writes and promotes strictly subsuming equal-precedence future .bak over primary', () => {
    const makeEnv = (v: number, payload: Record<string, unknown>): string =>
      JSON.stringify({
        v,
        checksum: computeMetaChecksum(payload),
        payload,
      });

    const futureBase = {
      ...migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        stats: { runsCompleted: 1, victories: 0, bestTide: 3, totalKills: 50 },
        onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
      }),
      schemaVersion: 99,
    };

    const fBak = makeEnv(99, {
      ...futureBase,
      ash: 420,
      totalAshEarned: 620,
      stats: { runsCompleted: 5, victories: 2, bestTide: 12, totalKills: 480 },
      futureRelics: ['ember-prism'],
    });
    const fArch = makeEnv(99, {
      ...futureBase,
      ash: 430,
      totalAshEarned: 630,
      stats: { runsCompleted: 5, victories: 2, bestTide: 12, totalKills: 490 },
      futureRelics: ['void-lens'],
    });
    const fOther = makeEnv(99, {
      ...futureBase,
      ash: 440,
      totalAshEarned: 640,
      stats: { runsCompleted: 6, victories: 2, bestTide: 13, totalKills: 510 },
      futureRelics: ['ash-crown'],
    });

    // 1. Defect #1a: mid-session persistAndNotify() hitting future_archive_conflict
    //    must arm pendingFutureArchiveRaw so retryBackupMirror() heals once future.bak clears.
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 60, totalAshEarned: 60 }));
      let writesAfterClear = 0;
      let trackWrites = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (trackWrites) {
            writesAfterClear += 1;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      backing.setItem(META_SAVE_BACKUP_KEY, fBak);
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, fArch);

      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      const settledPrimary = backing.getItem(META_SAVE_KEY);
      expect(settledPrimary).not.toBeNull();
      expect(store.getLastSaveResult()).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(fBak);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(fArch);

      // While divergent future.bak remains, retryBackupMirror() fails closed with 0 writes
      trackWrites = true;
      writesAfterClear = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(writesAfterClear).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(fBak);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(fArch);

      // Once future.bak is cleared, retryBackupMirror() archives fBak verbatim & mirrors v2 into .bak
      backing.removeItem(META_SAVE_FUTURE_BACKUP_KEY);
      writesAfterClear = 0;
      expect(store.retryBackupMirror()).toBe(true);
      expect(writesAfterClear).toBe(2);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(fBak);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(settledPrimary);
      expect(store.getLastSaveResult()).toEqual({ ok: true });

      // Negative control: if .bak was externally swapped to a DIFFERENT future save fOther,
      // retryBackupMirror() must NOT archive fOther (0 writes, fail-closed)
      const swapBacking = createMemoryStorage();
      saveMetaSave(swapBacking, migrateAndSanitizeMetaSave({ ash: 60, totalAshEarned: 60 }));
      let swapWrites = 0;
      let trackSwapWrites = false;
      const swapStore = new MetaProgressionStore({
        getItem: (k) => swapBacking.getItem(k),
        setItem: (k, v) => {
          if (trackSwapWrites) {
            swapWrites += 1;
          }
          swapBacking.setItem(k, v);
        },
        removeItem: (k) => swapBacking.removeItem(k),
      });
      swapBacking.setItem(META_SAVE_BACKUP_KEY, fBak);
      swapBacking.setItem(META_SAVE_FUTURE_BACKUP_KEY, fArch);
      swapStore.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      swapBacking.removeItem(META_SAVE_FUTURE_BACKUP_KEY);
      swapBacking.setItem(META_SAVE_BACKUP_KEY, fOther);
      trackSwapWrites = true;
      swapWrites = 0;
      expect(swapStore.retryBackupMirror()).toBe(false);
      expect(swapWrites).toBe(0);
      expect(swapBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(fOther);
      expect(swapBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
    }

    // 2. Defect #1b: boot 'migrated', boot 'repaired_corrupt', and flushPendingOrHealedState()
    {
      // 2a. Boot 'migrated' (legacy v1 primary + fBak .bak + divergent fArch future.bak)
      const v1Payload = {
        schemaVersion: 1,
        ash: 85,
        totalAshEarned: 85,
        selectedTurretId: 'ashrain',
        unlockedTurretIds: ['ashrain'],
        unlockedCardIds: [...STARTER_CARD_IDS],
        bonusLevels: {
          hull_reinforce: 0,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        stats: { runsCompleted: 1, victories: 0, bestTide: 4, totalKills: 30 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      };
      const v1PrimaryEnv = makeEnv(1, v1Payload);
      const migBacking = createMemoryStorage({
        [META_SAVE_KEY]: v1PrimaryEnv,
        [META_SAVE_BACKUP_KEY]: fBak,
        [META_SAVE_FUTURE_BACKUP_KEY]: fArch,
      });
      const migStore = new MetaProgressionStore(migBacking);
      expect(migStore.getLoadStatus()).toBe('migrated');
      expect(migStore.getLastSaveResult()).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      const migratedV2Primary = migBacking.getItem(META_SAVE_KEY);
      expect(migratedV2Primary).not.toBeNull();
      expect(migratedV2Primary).not.toBe(v1PrimaryEnv);
      expect(migBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(fBak);
      expect(migBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(fArch);

      migBacking.removeItem(META_SAVE_FUTURE_BACKUP_KEY);
      expect(migStore.retryBackupMirror()).toBe(true);
      expect(migBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(fBak);
      expect(migBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(migratedV2Primary);
      expect(migStore.getLastSaveResult()).toEqual({ ok: true });

      // 2b. Boot 'repaired_corrupt' where future .bak + divergent future.bak appear before repair save
      const repairBacking = createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt-primary',
        [META_SAVE_BACKUP_KEY]: '{corrupt-bak',
      });
      let repairBakReads = 0;
      const repairStore = new MetaProgressionStore({
        getItem: (k) => {
          if (k === META_SAVE_BACKUP_KEY) {
            repairBakReads += 1;
            if (repairBakReads === 2) {
              repairBacking.setItem(META_SAVE_BACKUP_KEY, fBak);
              repairBacking.setItem(META_SAVE_FUTURE_BACKUP_KEY, fArch);
            }
          }
          return repairBacking.getItem(k);
        },
        setItem: (k, v) => repairBacking.setItem(k, v),
        removeItem: (k) => repairBacking.removeItem(k),
      });
      expect(repairStore.getLoadStatus()).toBe('repaired_corrupt');
      expect(repairStore.getLastSaveResult()).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      const repairedPrimary = repairBacking.getItem(META_SAVE_KEY);
      expect(repairedPrimary).not.toBeNull();
      expect(repairBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(fBak);

      repairBacking.removeItem(META_SAVE_FUTURE_BACKUP_KEY);
      expect(repairStore.retryBackupMirror()).toBe(true);
      expect(repairBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(fBak);
      expect(repairBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(repairedPrimary);
      expect(repairStore.getLastSaveResult()).toEqual({ ok: true });

      // 2c. flushPendingOrHealedState() hitting future_archive_conflict after transient QuotaExceededError
      const flushBacking = createMemoryStorage();
      saveMetaSave(flushBacking, migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 }));
      let blockPrimaryWrite = false;
      const flushStore = new MetaProgressionStore({
        getItem: (k) => flushBacking.getItem(k),
        setItem: (k, v) => {
          if (blockPrimaryWrite && k === META_SAVE_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          flushBacking.setItem(k, v);
        },
        removeItem: (k) => flushBacking.removeItem(k),
      });

      blockPrimaryWrite = true;
      flushStore.settleRun({ outcome: 'defeat', finalTide: 3, kills: 15 });
      expect(flushStore.getLastSaveResult().ok).toBe(false);
      expect(flushStore.getLastSaveResult().primarySaved).toBe(false);

      // Primary quota clears, but .bak = fBak and future.bak = divergent fArch
      blockPrimaryWrite = false;
      flushBacking.setItem(META_SAVE_BACKUP_KEY, fBak);
      flushBacking.setItem(META_SAVE_FUTURE_BACKUP_KEY, fArch);

      // syncFromStorage() triggers flushPendingOrHealedState()
      flushStore.syncFromStorage();
      const flushedPrimary = flushBacking.getItem(META_SAVE_KEY);
      expect(flushedPrimary).not.toBeNull();
      expect(flushStore.getLastSaveResult()).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      });
      expect(flushBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(fBak);
      expect(flushBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(fArch);

      // Clear future.bak -> retryBackupMirror() heals cleanly
      flushBacking.removeItem(META_SAVE_FUTURE_BACKUP_KEY);
      expect(flushStore.retryBackupMirror()).toBe(true);
      expect(flushBacking.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(fBak);
      expect(flushBacking.getItem(META_SAVE_BACKUP_KEY)).toBe(flushedPrimary);
      expect(flushStore.getLastSaveResult()).toEqual({ ok: true });
    }

    // 3. Defect #2a & #2b + negative controls in saveMetaSaveWithRaw()
    {
      const v99A = makeEnv(99, {
        ...futureBase,
        ash: 100,
        totalAshEarned: 100,
        stats: { runsCompleted: 1, victories: 0, bestTide: 3, totalKills: 50 },
        futureRelics: ['relic-a'],
      });
      const v99P = makeEnv(99, {
        ...futureBase,
        ash: 250,
        totalAshEarned: 300,
        stats: { runsCompleted: 3, victories: 1, bestTide: 8, totalKills: 220 },
        futureRelics: ['relic-a', 'relic-p'],
      });
      const v99BPayload = {
        ...futureBase,
        ash: 500,
        totalAshEarned: 700,
        stats: { runsCompleted: 7, victories: 3, bestTide: 15, totalKills: 900 },
        futureRelics: ['relic-a', 'relic-p', 'relic-b'],
      };
      const v99B = makeEnv(99, v99BPayload);
      const v99DivB = makeEnv(99, {
        ...futureBase,
        ash: 260,
        totalAshEarned: 310,
        stats: { runsCompleted: 4, victories: 1, bestTide: 9, totalKills: 240 },
        futureRelics: ['relic-a', 'relic-div'],
      });
      const v99UnenvB = JSON.stringify(v99BPayload);

      const v3P = makeEnv(3, {
        ...futureBase,
        schemaVersion: 3,
        ash: 250,
        totalAshEarned: 300,
        stats: { runsCompleted: 3, victories: 1, bestTide: 8, totalKills: 220 },
        futureRelics: ['v3-p'],
      });
      const v3B = makeEnv(3, {
        ...futureBase,
        schemaVersion: 3,
        ash: 500,
        totalAshEarned: 700,
        stats: { runsCompleted: 7, victories: 3, bestTide: 15, totalKills: 900 },
        futureRelics: ['v3-p', 'v3-b'],
      });
      const v4Env = makeEnv(4, {
        ...futureBase,
        schemaVersion: 4,
        ash: 900,
        totalAshEarned: 1200,
        stats: { runsCompleted: 10, victories: 5, bestTide: 20, totalKills: 1500 },
        futureRelics: ['v4-apex'],
      });
      const v2Data = migrateAndSanitizeMetaSave({ ash: 180, totalAshEarned: 180 });

      // 3a. future.bak = null, primary = v99P, .bak = v99B (P < B) -> promotes B into future.bak
      {
        const storage = createMemoryStorage({
          [META_SAVE_KEY]: v99P,
          [META_SAVE_BACKUP_KEY]: v99B,
        });
        const saved = saveMetaSaveWithRaw(storage, v2Data);
        expect(saved.result).toEqual({ ok: true, primarySaved: true, backupSaved: true });
        expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99B);
        expect(storage.getItem(META_SAVE_KEY)).toBe(saved.encoded);
        expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(saved.encoded);
      }

      // 3b. future.bak = v99A, primary = v99P, .bak = v99B (A < P < B) -> promotes B into future.bak
      {
        const storage = createMemoryStorage({
          [META_SAVE_KEY]: v99P,
          [META_SAVE_BACKUP_KEY]: v99B,
          [META_SAVE_FUTURE_BACKUP_KEY]: v99A,
        });
        const saved = saveMetaSaveWithRaw(storage, v2Data);
        expect(saved.result).toEqual({ ok: true, primarySaved: true, backupSaved: true });
        expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99B);
        expect(storage.getItem(META_SAVE_KEY)).toBe(saved.encoded);
        expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(saved.encoded);
      }

      // 3c. Negative control: mutually divergent P vs B (both future.bak = null and future.bak = A < P)
      //     STILL abort with 0 writes (future_archive_conflict)
      for (const initialArchive of [null, v99A] as const) {
        const backing = createMemoryStorage({
          [META_SAVE_KEY]: v99P,
          [META_SAVE_BACKUP_KEY]: v99DivB,
          ...(initialArchive !== null ? { [META_SAVE_FUTURE_BACKUP_KEY]: initialArchive } : {}),
        });
        let writes = 0;
        const tracked: StorageLike = {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            writes += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };
        const saved = saveMetaSaveWithRaw(tracked, v2Data);
        expect(saved.result).toEqual({
          ok: false,
          error: 'future_archive_conflict',
          primarySaved: false,
          backupSaved: false,
        });
        expect(writes).toBe(0);
        expect(backing.getItem(META_SAVE_KEY)).toBe(v99P);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99DivB);
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(initialArchive);
      }

      // 3d. Negative control: un-enveloped B NEVER promotes over enveloped P
      {
        const storage = createMemoryStorage({
          [META_SAVE_KEY]: v99P,
          [META_SAVE_BACKUP_KEY]: v99UnenvB,
        });
        const saved = saveMetaSaveWithRaw(storage, v2Data);
        expect(saved.result).toEqual({ ok: true, primarySaved: true, backupSaved: true });
        expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99P);
        expect(storage.getItem(META_SAVE_KEY)).toBe(saved.encoded);
        expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(saved.encoded);
      }

      // 3e. Negative control: higher-version v4Env future.bak is NEVER downgraded by v3Env B (even when v3P < v3B)
      {
        const backing = createMemoryStorage({
          [META_SAVE_KEY]: v3P,
          [META_SAVE_BACKUP_KEY]: v3B,
          [META_SAVE_FUTURE_BACKUP_KEY]: v4Env,
        });
        let futureWrites = 0;
        const tracked: StorageLike = {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            if (k === META_SAVE_FUTURE_BACKUP_KEY) {
              futureWrites += 1;
            }
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };
        const saved = saveMetaSaveWithRaw(tracked, v2Data);
        expect(saved.result).toEqual({ ok: true, primarySaved: true, backupSaved: true });
        expect(futureWrites).toBe(0);
        expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v4Env);
        expect(backing.getItem(META_SAVE_KEY)).toBe(saved.encoded);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(saved.encoded);
      }

      // 3f. Control: older .bak (v99P) + newer primary (v99B) still archives primary cleanly
      {
        const storage = createMemoryStorage({
          [META_SAVE_KEY]: v99B,
          [META_SAVE_BACKUP_KEY]: v99P,
          [META_SAVE_FUTURE_BACKUP_KEY]: v99A,
        });
        const saved = saveMetaSaveWithRaw(storage, v2Data);
        expect(saved.result).toEqual({ ok: true, primarySaved: true, backupSaved: true });
        expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99B);
        expect(storage.getItem(META_SAVE_KEY)).toBe(saved.encoded);
        expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(saved.encoded);
      }
    }
  });

  it('[Wave-31F] closes 3x P1 Meta Save bugs: own boot-loaded v3 future.bak readError recovery, recovered_from_backup matching-.bak primary heal, and 3-key subsuming future .bak promotion', () => {
    const makeEnv = (version: number, payload: Record<string, unknown>): string =>
      JSON.stringify({
        v: version,
        checksum: computeMetaChecksum(payload),
        payload,
      });

    const v3Base = {
      ...migrateAndSanitizeMetaSave({
        ash: 220,
        totalAshEarned: 320,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        stats: { runsCompleted: 3, victories: 1, bestTide: 8, totalKills: 200 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
      schemaVersion: 3,
    };

    const v3A = makeEnv(3, {
      ...v3Base,
      v3Relics: ['a'],
    });
    const v3B = makeEnv(3, {
      ...v3Base,
      ash: 230,
      totalAshEarned: 330,
      stats: { runsCompleted: 3, victories: 1, bestTide: 9, totalKills: 210 },
      v3Relics: ['b'],
    });
    const v3C = makeEnv(3, {
      ...v3Base,
      ash: 240,
      totalAshEarned: 340,
      stats: { runsCompleted: 4, victories: 1, bestTide: 10, totalKills: 240 },
      v3Relics: ['c'],
    });
    const v3SuperPayload = {
      ...v3Base,
      ash: 500,
      totalAshEarned: 700,
      stats: { runsCompleted: 7, victories: 3, bestTide: 15, totalKills: 800 },
      v3Relics: ['a', 'b'],
    };
    const v3Super = makeEnv(3, v3SuperPayload);
    const v3SubsumesAOnly = makeEnv(3, {
      ...v3SuperPayload,
      v3Relics: ['a', 'x'],
    });
    const v3UnenvSuper = JSON.stringify(v3SuperPayload);

    // =========================================================================
    // P1 #1: Transient future.bak read error on boot with own loaded v3 primary
    // =========================================================================

    // 1a. Positive (idle sync -> settleRun): boot with primary=v3A, .bak=v3A, future.bak throws SecurityError
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v3A,
        [META_SAVE_BACKUP_KEY]: v3A,
      });
      let failFutureRead = true;
      let writeCount = 0;
      const store = new MetaProgressionStore({
        getItem: (key) => {
          if (failFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Transient future.bak lock', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          writeCount += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      });

      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getState().ash).toBe(220);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('SecurityError');
      expect(writeCount).toBe(0);

      let notifications = 0;
      store.subscribe(() => {
        notifications += 1;
      });
      const revBeforeClear = store.getRevision();

      // Clear future.bak read error -> syncFromStorage() recovers with 0 writes and unlocks saving!
      failFutureRead = false;
      writeCount = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(writeCount).toBe(0);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(store.getRevision()).toBe(revBeforeClear + 1);
      expect(notifications).toBe(1);
      expect(backing.getItem(META_SAVE_KEY)).toBe(v3A);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3A);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      // Next syncFromStorage() is strictly O(1): 0 JSON.parse, 0 writes
      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpy).not.toHaveBeenCalled();
        expect(writeCount).toBe(0);
      } finally {
        parseSpy.mockRestore();
      }

      // settleRun() succeeds cleanly, archiving v3A verbatim to future.bak and saving v2!
      const settlement = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3A);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(220 + settlement.totalAshEarned);
    }

    // 1b. Positive (queued mutation during transient future.bak read error -> heals & persists once cleared)
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v3A,
        [META_SAVE_BACKUP_KEY]: v3A,
      });
      let failFutureRead = true;
      let writeCount = 0;
      const store = new MetaProgressionStore({
        getItem: (key) => {
          if (failFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Transient future.bak lock', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          writeCount += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      });

      // Queue a mutation while future.bak still throws -> 0 writes, stays queued
      const settlement = store.settleRun({ outcome: 'defeat', finalTide: 5, kills: 40 });
      expect(writeCount).toBe(0);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('SecurityError');
      expect(backing.getItem(META_SAVE_KEY)).toBe(v3A);

      // Once future.bak becomes readable -> syncFromStorage() flushes queued mutation & archives v3A!
      failFutureRead = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({
        ok: true,
        primarySaved: true,
        backupSaved: true,
      });
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3A);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(220 + settlement.totalAshEarned);
      expect(reloaded.data.stats.runsCompleted).toBe(4);
    }

    // 1c. Positive (own boot-loaded v3A with missing .bak during transient future.bak error -> retryBackupMirror heals .bak verbatim)
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v3A,
      });
      let failFutureRead = true;
      let writeCount = 0;
      const store = new MetaProgressionStore({
        getItem: (key) => {
          if (failFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Transient future.bak lock', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          writeCount += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      });

      failFutureRead = false;
      writeCount = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(writeCount).toBe(0);
      expect(store.getLastSaveResult().error).not.toContain('future_version_conflict');
      expect(backing.getItem(META_SAVE_KEY)).toBe(v3A);

      expect(store.retryBackupMirror()).toBe(true);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3A);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
    }

    // 1d. Negative control: primary itself threw SecurityError on boot (lastSyncedRaw === null) ->
    //     MUST still trigger future_version_conflict with 0 writes!
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v3A,
        [META_SAVE_BACKUP_KEY]: v3A,
      });
      let failPrimaryRead = true;
      let writeCount = 0;
      const store = new MetaProgressionStore({
        getItem: (key) => {
          if (failPrimaryRead && key === META_SAVE_KEY) {
            throw new DOMException('Primary read blocked', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          writeCount += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      });

      expect(store.getLastSaveResult().ok).toBe(false);
      failPrimaryRead = false;
      writeCount = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(writeCount).toBe(0);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');

      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      expect(writeCount).toBe(0);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');
      expect(backing.getItem(META_SAVE_KEY)).toBe(v3A);
    }

    // 1e. Negative control: another tab wrote DIFFERENT v3B !== v3A while future.bak read error was active ->
    //     MUST still trigger future_version_conflict with 0 writes!
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v3A,
        [META_SAVE_BACKUP_KEY]: v3A,
      });
      let failFutureRead = true;
      let writeCount = 0;
      const store = new MetaProgressionStore({
        getItem: (key) => {
          if (failFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Transient future.bak lock', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          writeCount += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      });

      // Another tab updates disk to v3B !== v3A before future.bak becomes readable
      backing.setItem(META_SAVE_KEY, v3B);
      backing.setItem(META_SAVE_BACKUP_KEY, v3B);
      failFutureRead = false;
      writeCount = 0;

      expect(store.syncFromStorage()).toBe(false);
      expect(writeCount).toBe(0);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');

      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      expect(writeCount).toBe(0);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');
      expect(backing.getItem(META_SAVE_KEY)).toBe(v3B);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3B);
    }

    // 1f. [Wave-31F R2] Negative control (un-enveloped v3A primary + transient .bak SecurityError ->
    //     revealing enveloped v3B .bak triggers future_version_conflict with 0 writes) + divergent
    //     enveloped v3B .bak during transient future.bak error reports future_archive_conflict without wedging
    {
      const unenvV3A = JSON.stringify({ ...v3Base, v3Relics: ['a'] });
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: unenvV3A,
        [META_SAVE_BACKUP_KEY]: v3B,
      });
      let failBakRead = true;
      let writes = 0;
      const store = new MetaProgressionStore({
        getItem: (key) => {
          if (failBakRead && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Transient .bak lock', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          writes += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      });
      failBakRead = false;
      writes = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(writes).toBe(0);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');
      expect(backing.getItem(META_SAVE_KEY)).toBe(unenvV3A);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3B);
    }
    {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v3A,
        [META_SAVE_BACKUP_KEY]: v3B,
      });
      let failFutureRead = true;
      let writes = 0;
      const store = new MetaProgressionStore({
        getItem: (key) => {
          if (failFutureRead && key === META_SAVE_FUTURE_BACKUP_KEY) {
            throw new DOMException('Transient future.bak lock', 'SecurityError');
          }
          return backing.getItem(key);
        },
        setItem: (key, value) => {
          writes += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      });
      failFutureRead = false;
      writes = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(writes).toBe(0);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toBe('future_archive_conflict');
      // External archival of v3B into future.bak unblocks retryBackupMirror() cleanly (not wedged in externalFutureVersion)
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v3B);
      expect(store.retryBackupMirror()).toBe(true);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v3A);
      expect(store.getLastSaveResult().ok).toBe(true);
    }

    // =========================================================================
    // P1 #2: recovered_from_backup heals corrupted/deleted primary when .bak matches state
    // =========================================================================

    // 2a. Corrupt META_SAVE_KEY ("{broken") with matching healthy v2 .bak ->
    //     syncFromStorage() + retryBackupMirror() heals META_SAVE_KEY to valid v2 matching .bak!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 }));
      const healthyV2Raw = backing.getItem(META_SAVE_KEY)!;
      let writeCount = 0;
      const store = new MetaProgressionStore({
        getItem: (key) => backing.getItem(key),
        setItem: (key, value) => {
          writeCount += 1;
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      });

      backing.setItem(META_SAVE_KEY, '{broken');
      writeCount = 0;
      expect(store.syncFromStorage()).toBe(false);
      expect(writeCount).toBe(0); // syncFromStorage() preserves 0-write contract

      expect(store.retryBackupMirror()).toBe(true);
      expect(backing.getItem(META_SAVE_KEY)).toBe(healthyV2Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healthyV2Raw);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getLoadStatus()).toBe('ok');
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(140);

      // Repeat retryBackupMirror() is O(1) 0-write no-op
      writeCount = 0;
      expect(store.retryBackupMirror()).toBe(false);
      expect(writeCount).toBe(0);
    }

    // 2b-i. Delete META_SAVE_KEY + prior primary write failure (lastSaveResult.ok === false, drained pending) ->
    //       restore writable -> syncFromStorage() + retryBackupMirror() heals META_SAVE_KEY AND ok === true!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let blockWrites = false;
      const store = new MetaProgressionStore({
        getItem: (key) => backing.getItem(key),
        setItem: (key, value) => {
          if (blockWrites) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      });

      blockWrites = true;
      expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(false);

      // Primary deleted while .bak holds healthy v2 matching in-memory state (ash: 80, hull_reinforce: 1)
      const matchingV2Raw = JSON.stringify(
        createMetaSaveEnvelope(
          migrateAndSanitizeMetaSave({
            ash: 80,
            totalAshEarned: 100,
            bonusLevels: {
              hull_reinforce: 1,
              barrel_calibration: 0,
              cooling_manifold: 0,
              ash_salvage: 0,
            },
          }),
        ),
      );
      backing.removeItem(META_SAVE_KEY);
      backing.setItem(META_SAVE_BACKUP_KEY, matchingV2Raw);

      blockWrites = false;
      store.syncFromStorage();
      store.retryBackupMirror();
      expect(backing.getItem(META_SAVE_KEY)).toBe(matchingV2Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(matchingV2Raw);
      expect(store.getLastSaveResult().ok).toBe(true);
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(80);
      expect(reloaded.data.bonusLevels.hull_reinforce).toBe(1);
    }

    // 2b-ii. Delete META_SAVE_KEY + prior .bak-only write failure (lastSaveResult.ok === false, primarySaved: true) ->
    //        restore writable -> syncFromStorage() + retryBackupMirror() heals META_SAVE_KEY AND ok === true!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let blockBackupWrites = true;
      const store = new MetaProgressionStore({
        getItem: (key) => backing.getItem(key),
        setItem: (key, value) => {
          if (blockBackupWrites && key === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      });

      const settlement = store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      const settledRaw = backing.getItem(META_SAVE_KEY)!;

      // Writable restored; externally .bak catches up to settledRaw while META_SAVE_KEY is deleted
      blockBackupWrites = false;
      backing.removeItem(META_SAVE_KEY);
      backing.setItem(META_SAVE_BACKUP_KEY, settledRaw);

      store.syncFromStorage();
      store.retryBackupMirror();
      expect(backing.getItem(META_SAVE_KEY)).toBe(settledRaw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(settledRaw);
      expect(store.getLastSaveResult().ok).toBe(true);
      const reloaded = loadMetaSave(backing, { readOnly: true });
      expect(reloaded.status).toBe('ok');
      expect(reloaded.data.ash).toBe(100 + settlement.totalAshEarned);
    }

    // 2c. Negative control: readOnly store performs 0 writes on corrupt primary + matching .bak
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 }));
      let roWrites = 0;
      const roStore = new MetaProgressionStore(
        {
          getItem: (key) => backing.getItem(key),
          setItem: (key, value) => {
            roWrites += 1;
            backing.setItem(key, value);
          },
          removeItem: (key) => backing.removeItem(key),
        },
        { readOnly: true },
      );

      backing.setItem(META_SAVE_KEY, '{broken');
      roWrites = 0;
      expect(roStore.syncFromStorage()).toBe(false);
      expect(roStore.retryBackupMirror()).toBe(false);
      expect(roWrites).toBe(0);
      expect(backing.getItem(META_SAVE_KEY)).toBe('{broken');
    }

    // 2d. [Wave-31F R2 Mode B] Healthy lagging tab & fresh tab syncing strictly newer .bak over
    //     corrupted primary -> syncFromStorage() 0-write syncs state, retryBackupMirror() heals primary!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let writes = 0;
      const lagging = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writes += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      const newerV2Raw = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 240, totalAshEarned: 240 })),
      );
      backing.setItem(META_SAVE_KEY, '{broken');
      backing.setItem(META_SAVE_BACKUP_KEY, newerV2Raw);
      writes = 0;
      expect(lagging.syncFromStorage()).toBe(true);
      expect(writes).toBe(0);
      expect(lagging.getState().ash).toBe(240);
      expect(lagging.retryBackupMirror()).toBe(true);
      expect(backing.getItem(META_SAVE_KEY)).toBe(newerV2Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(newerV2Raw);
      expect(lagging.getLastSaveResult().ok).toBe(true);

      // Fresh tab (ash: 0, loadStatus: 'fresh') syncing newer .bak over corrupt primary
      const freshBacking = createMemoryStorage();
      let freshWrites = 0;
      const freshStore = new MetaProgressionStore({
        getItem: (k) => freshBacking.getItem(k),
        setItem: (k, v) => {
          freshWrites += 1;
          freshBacking.setItem(k, v);
        },
        removeItem: (k) => freshBacking.removeItem(k),
      });
      freshBacking.setItem(META_SAVE_KEY, '{broken');
      freshBacking.setItem(META_SAVE_BACKUP_KEY, newerV2Raw);
      freshWrites = 0;
      expect(freshStore.syncFromStorage()).toBe(true);
      expect(freshWrites).toBe(0);
      expect(freshStore.getState().ash).toBe(240);
      expect(freshStore.retryBackupMirror()).toBe(true);
      expect(freshBacking.getItem(META_SAVE_KEY)).toBe(newerV2Raw);
      expect(freshStore.getLoadStatus()).toBe('ok');
      expect(freshStore.getLastSaveResult().ok).toBe(true);
    }

    // 2e. [Wave-31F R2 Mode C] Race during retryPrimaryHeal(): pendingPrimaryHeal armed at ash:140,
    //     Tab 2 advances .bak to ash:240 while primary stays '{broken' -> retryBackupMirror() heals to ash:240!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 }));
      const store = new MetaProgressionStore(backing);
      backing.setItem(META_SAVE_KEY, '{broken');
      expect(store.syncFromStorage()).toBe(false);

      const newerV2Raw = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 240, totalAshEarned: 240 })),
      );
      backing.setItem(META_SAVE_BACKUP_KEY, newerV2Raw);
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getState().ash).toBe(240);
      expect(backing.getItem(META_SAVE_KEY)).toBe(newerV2Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(newerV2Raw);
      expect(store.getLastSaveResult().ok).toBe(true);
    }

    // 2f. [Wave-31F R2 Mode A deleted primary] Prior .bak quota failure + deleted primary (null) +
    //     strictly newer .bak (ash: 240) -> syncFromStorage() + retryBackupMirror() heals primary & ok === true!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);

      blockBak = false;
      const newerV2Raw = JSON.stringify(
        createMetaSaveEnvelope(
          migrateAndSanitizeMetaSave({
            ash: 240,
            totalAshEarned: 240,
            stats: { runsCompleted: 2, victories: 0, bestTide: 6, totalKills: 80 },
          }),
        ),
      );
      backing.removeItem(META_SAVE_KEY);
      backing.setItem(META_SAVE_BACKUP_KEY, newerV2Raw);
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(240);
      expect(store.retryBackupMirror()).toBe(true);
      expect(backing.getItem(META_SAVE_KEY)).toBe(newerV2Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(newerV2Raw);
      expect(store.getLastSaveResult().ok).toBe(true);
    }

    // 2g. [Wave-31F R2 P2-1] retryBackupMirror() via rawPrimary !== targetRaw triggering performPrimaryHealWrite(false)
    //     when primary succeeds and .bak throws QuotaExceededError MUST write .bak at most ONCE (no synchronous double-write)!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let blockBak = true;
      let bakWriteAttempts = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY) {
            bakWriteAttempts += 1;
            if (blockBak) {
              throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
            }
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      const settledRaw = backing.getItem(META_SAVE_KEY)!;

      // Externally primary is deleted while .bak catches up to settledRaw; .bak writes still blocked on quota
      backing.removeItem(META_SAVE_KEY);
      backing.setItem(META_SAVE_BACKUP_KEY, settledRaw);
      bakWriteAttempts = 0;
      // Directly call retryBackupMirror() (rawPrimary === null !== targetRaw -> syncExternalStorage -> performPrimaryHealWrite)
      // Primary heals, .bak still fails quota -> returns false (not yet mirrored) with strictly 1 .bak write attempt (no sync double-write)
      expect(store.retryBackupMirror()).toBe(false);
      expect(bakWriteAttempts).toBe(1);
      expect(backing.getItem(META_SAVE_KEY)).toBe(settledRaw);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      // Once quota clears, next retryBackupMirror() completes .bak mirror and restores ok:true
      blockBak = false;
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
    }

    // =========================================================================
    // P1 #3: 3-key equal-precedence future promotion when .bak subsumes BOTH primary & future.bak
    // =========================================================================
    const v2Data = migrateAndSanitizeMetaSave({ ash: 180, totalAshEarned: 180 });

    // 3a. Positive: primary=v3A, future.bak=v3B (mutually divergent), .bak=v3Super (subsumes both) ->
    //     promotes v3Super into future.bak and saves v2 cleanly!
    {
      const storage = createMemoryStorage({
        [META_SAVE_KEY]: v3A,
        [META_SAVE_BACKUP_KEY]: v3Super,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3B,
      });
      const saved = saveMetaSaveWithRaw(storage, v2Data);
      expect(saved.result).toEqual({ ok: true, primarySaved: true, backupSaved: true });
      expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3Super);
      expect(storage.getItem(META_SAVE_KEY)).toBe(saved.encoded);
      expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(saved.encoded);
    }

    // 3b. Negative controls: 3-way divergent (v3A / v3B / v3C), partial subsumption (v3SubsumesAOnly),
    //     and un-enveloped v3Super STILL abort with future_archive_conflict and 0 writes!
    for (const badBackup of [v3C, v3SubsumesAOnly, v3UnenvSuper] as const) {
      const backing = createMemoryStorage({
        [META_SAVE_KEY]: v3A,
        [META_SAVE_BACKUP_KEY]: badBackup,
        [META_SAVE_FUTURE_BACKUP_KEY]: v3B,
      });
      let writes = 0;
      const saved = saveMetaSaveWithRaw(
        {
          getItem: (key) => backing.getItem(key),
          setItem: (key, value) => {
            writes += 1;
            backing.setItem(key, value);
          },
          removeItem: (key) => backing.removeItem(key),
        },
        v2Data,
      );
      expect(saved.result).toEqual({
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: false,
        backupSaved: false,
      });
      expect(writes).toBe(0);
      expect(backing.getItem(META_SAVE_KEY)).toBe(v3A);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(badBackup);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v3B);
    }
  });

  it('[Wave-31I] retryPrimaryHeal() & retryBackupMirror() slow paths return false on write failure despite stateRevision notification while preserving external healthy recovery true', () => {
    // (a) retryPrimaryHeal() slow path: ash=140 -> primary='{broken1' -> syncFromStorage() arms pendingPrimaryHeal
    //     -> primary='{broken2' (hits slow path) + setItem throws QuotaExceededError
    //     -> MUST return false (not false-positive true from stateRevision++), set ok=false, and notify subscribers ONCE;
    //     once writable, retryBackupMirror() returns true and heals ok=true!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 }));
      const healthy140Raw = backing.getItem(META_SAVE_KEY)!;

      let failWrites = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrites) {
            throw new DOMException('Quota exceeded on heal', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      try {
        backing.setItem(META_SAVE_KEY, '{broken1');
        expect(store.syncFromStorage()).toBe(false);
        expect(store.getLastSaveResult().ok).toBe(true);

        // Mutate primary again so retryPrimaryHeal() takes the slow path (rawPair.primaryRaw !== lastSyncedRaw)
        backing.setItem(META_SAVE_KEY, '{broken2');
        failWrites = true;
        notifyCount = 0;

        expect(store.retryBackupMirror()).toBe(false);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(store.getLastSaveResult().primarySaved).toBe(false);
        expect(store.getLastSaveResult().backupSaved).toBe(false);
        expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
        expect(notifyCount).toBe(1);

        // Lift write fault -> retryBackupMirror() heals cleanly and returns true
        failWrites = false;
        notifyCount = 0;
        expect(store.retryBackupMirror()).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(store.getState().ash).toBe(140);
        expect(backing.getItem(META_SAVE_KEY)).toBe(healthy140Raw);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healthy140Raw);
        expect(notifyCount).toBe(1);
        expect(store.retryBackupMirror()).toBe(false);
      } finally {
        unsub();
      }
    }

    // (b) retryBackupMirror() slow path: prior .bak QuotaExceededError (primarySaved:true, backupSaved:false)
    //     -> external removes primary and writes settledRaw to .bak (rawPrimary === null !== targetRaw)
    //     -> setItem throws SecurityError on ALL keys (primarySaved: true -> false, healStatusChanged === true)
    //     -> MUST return false, downgrade primarySaved to false, and notify subscribers ONCE;
    //     once writable, retryBackupMirror() returns true and restores ok=true!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));

      let failMode: 'none' | 'bak_quota' | 'all_security' = 'bak_quota';
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failMode === 'bak_quota' && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          if (failMode === 'all_security') {
            throw new DOMException('Storage write denied', 'SecurityError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      const settledRaw = backing.getItem(META_SAVE_KEY)!;

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      try {
        backing.removeItem(META_SAVE_KEY);
        backing.setItem(META_SAVE_BACKUP_KEY, settledRaw);
        failMode = 'all_security';
        notifyCount = 0;

        expect(store.retryBackupMirror()).toBe(false);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(store.getLastSaveResult().primarySaved).toBe(false);
        expect(store.getLastSaveResult().backupSaved).toBe(false);
        expect(store.getLastSaveResult().error).toContain('SecurityError');
        expect(notifyCount).toBe(1);

        // Lift write fault -> retryBackupMirror() heals cleanly and restores ok=true
        failMode = 'none';
        notifyCount = 0;
        expect(store.retryBackupMirror()).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(backing.getItem(META_SAVE_KEY)).toBe(settledRaw);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(settledRaw);
        expect(notifyCount).toBe(1);
        expect(store.retryBackupMirror()).toBe(false);
      } finally {
        unsub();
      }
    }

    // (c) External healthy recovery controls: when external tab writes a complete healthy primary + backup pair,
    //     slow paths see sync.saveStatusChanged === true && lastSaveResult.ok === true and still return true!
    {
      // (c1) retryBackupMirror() slow path: identical state encoded cleanly in both primary & .bak (sync.synced === false, saveStatusChanged === true, ok === true)
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let blockBak = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      const settledRaw = backing.getItem(META_SAVE_KEY)!;

      // External writes valid formatted envelope with identical payload to both primary & .bak
      // so rawPrimary !== targetRaw (hits slow path), sync.synced === false, saveStatusChanged === true, ok === true
      const prettyHealthyRaw = JSON.stringify(JSON.parse(settledRaw), null, 2);
      expect(prettyHealthyRaw).not.toBe(settledRaw);
      backing.setItem(META_SAVE_KEY, prettyHealthyRaw);
      backing.setItem(META_SAVE_BACKUP_KEY, prettyHealthyRaw);
      blockBak = false;

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      try {
        expect(store.retryBackupMirror()).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(notifyCount).toBe(1);
        expect(store.retryBackupMirror()).toBe(false);
      } finally {
        unsub();
      }
    }
    {
      // (c2) retryPrimaryHeal() slow path: after failed primary heal (ok === false, pendingPrimaryHeal === true),
      //      external tab restores healthy primary === backup (sync.synced === false, saveStatusChanged === true, ok === true) -> returns true
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 }));
      const healthy140Raw = backing.getItem(META_SAVE_KEY)!;

      let failWrites = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrites) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      backing.setItem(META_SAVE_KEY, '{broken1');
      expect(store.syncFromStorage()).toBe(false);
      backing.setItem(META_SAVE_KEY, '{broken2');
      failWrites = true;
      expect(store.retryBackupMirror()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(false);

      // External tab repairs primary back to healthy140Raw matching .bak
      backing.setItem(META_SAVE_KEY, healthy140Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, healthy140Raw);
      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      try {
        expect(store.retryBackupMirror()).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(notifyCount).toBe(1);
        expect(store.retryBackupMirror()).toBe(false);
      } finally {
        unsub();
      }
    }
  });

  it('[Wave-31J] P1 retryPrimaryHeal() slow path mirrors missing/stale .bak after external primary restore (while protecting un-archived future .bak, guarding double-writes, and preserving Wave-20A/31I failure debounce)', () => {
    const makeV2Raw = (overrides: Parameters<typeof migrateAndSanitizeMetaSave>[0]): string =>
      JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave(overrides)));

    const makeFutureEnvelopeRaw = (
      version: number,
      ash: number,
      relic: string,
    ): string => {
      const payload = {
        ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: ash }),
        schemaVersion: version,
        futureRelic: relic,
      };
      return JSON.stringify({
        v: version,
        checksum: computeMetaChecksum(payload),
        payload,
      });
    };

    // =========================================================================
    // (a) [P1] retryPrimaryHeal() slow path follow-up .bak mirror
    // =========================================================================

    // (a1) pendingPrimaryHeal === true + lastSaveResult.ok === false (missing primary + failed write)
    //      -> external restores identical-state valid primary and deletes .bak
    //      -> writable restored, store.retryBackupMirror() MUST return true, mirror .bak === primary,
    //         restore getLastSaveResult().ok === true, and notify subscribers once!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 }));
      const healthy140Raw = backing.getItem(META_SAVE_KEY)!;

      let failWrites = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrites) {
            throw new DOMException('Quota exceeded on primary heal', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      // Missing primary + valid .bak -> syncFromStorage() arms pendingPrimaryHeal; failed retry sets ok === false
      backing.removeItem(META_SAVE_KEY);
      expect(store.syncFromStorage()).toBe(false);
      failWrites = true;
      expect(store.retryBackupMirror()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(false);

      // External tab writes identical-state valid primary and deletes .bak
      backing.setItem(META_SAVE_KEY, healthy140Raw);
      backing.removeItem(META_SAVE_BACKUP_KEY);
      failWrites = false;

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      try {
        expect(store.retryBackupMirror()).toBe(true);
        expect(backing.getItem(META_SAVE_KEY)).toBe(healthy140Raw);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healthy140Raw);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(notifyCount).toBe(1);
        expect(store.retryBackupMirror()).toBe(false);
      } finally {
        unsub();
      }
    }

    // (a1-stale) Same scenario when external restores identical-state valid primary while .bak is stale v2
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 }));
      const healthy140Raw = backing.getItem(META_SAVE_KEY)!;
      const stale100Raw = makeV2Raw({ ash: 100, totalAshEarned: 100 });

      let failWrites = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrites) {
            throw new DOMException('Quota exceeded on primary heal', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      backing.removeItem(META_SAVE_KEY);
      expect(store.syncFromStorage()).toBe(false);
      failWrites = true;
      expect(store.retryBackupMirror()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(false);

      backing.setItem(META_SAVE_KEY, healthy140Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, stale100Raw);
      failWrites = false;

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      try {
        expect(store.retryBackupMirror()).toBe(true);
        expect(backing.getItem(META_SAVE_KEY)).toBe(healthy140Raw);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healthy140Raw);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(notifyCount).toBe(1);
        expect(store.retryBackupMirror()).toBe(false);
      } finally {
        unsub();
      }
    }

    // (a2) External writes strictly newer valid primary (no .bak) while pendingPrimaryHeal === true + ok === false
    //      -> syncs newer state (sync.synced === true) AND immediately mirrors .bak === primary AND ok === true!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 }));
      const newer240Raw = makeV2Raw({ ash: 240, totalAshEarned: 240 });

      let failWrites = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrites) {
            throw new DOMException('Quota exceeded on primary heal', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      backing.removeItem(META_SAVE_KEY);
      expect(store.syncFromStorage()).toBe(false);
      failWrites = true;
      expect(store.retryBackupMirror()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(false);

      backing.setItem(META_SAVE_KEY, newer240Raw);
      backing.removeItem(META_SAVE_BACKUP_KEY);
      failWrites = false;

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      try {
        expect(store.retryBackupMirror()).toBe(true);
        expect(store.getState().ash).toBe(240);
        expect(backing.getItem(META_SAVE_KEY)).toBe(newer240Raw);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(newer240Raw);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(notifyCount).toBe(1);
        expect(store.retryBackupMirror()).toBe(false);
      } finally {
        unsub();
      }
    }

    // (a3) Negative control: external restores identical valid v2 primary while .bak holds an UN-ARCHIVED
    //      future v99 save (no future.bak) -> retryBackupMirror() MUST perform 0 writes and return false!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 }));
      const healthy140Raw = backing.getItem(META_SAVE_KEY)!;
      const v99Raw = makeFutureEnvelopeRaw(99, 999, 'ash-crown');

      let failWrites = false;
      let writeCount = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writeCount += 1;
          if (failWrites) {
            throw new DOMException('Quota exceeded on primary heal', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      backing.removeItem(META_SAVE_KEY);
      expect(store.syncFromStorage()).toBe(false);
      failWrites = true;
      expect(store.retryBackupMirror()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(false);

      backing.setItem(META_SAVE_KEY, healthy140Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      failWrites = false;
      writeCount = 0;

      expect(store.retryBackupMirror()).toBe(false);
      expect(writeCount).toBe(0);
      expect(backing.getItem(META_SAVE_KEY)).toBe(healthy140Raw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);

      // Once external archives v99Raw into future.bak, retryBackupMirror() completes cleanly
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v99Raw);
      expect(store.retryBackupMirror()).toBe(true);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healthy140Raw);
      expect(store.getLastSaveResult().ok).toBe(true);
    }

    // (a4) Guard check: retryPrimaryHeal() slow path calling performPrimaryHealWrite(false) where
    //      primary succeeds and .bak fails MUST NOT synchronously double-write .bak!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 }));
      const healthy140Raw = backing.getItem(META_SAVE_KEY)!;

      let blockBak = false;
      let bakWriteAttempts = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY) {
            bakWriteAttempts += 1;
            if (blockBak) {
              throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
            }
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      backing.setItem(META_SAVE_KEY, '{broken1');
      expect(store.syncFromStorage()).toBe(false);
      backing.setItem(META_SAVE_KEY, '{broken2');
      blockBak = true;
      bakWriteAttempts = 0;

      expect(store.retryBackupMirror()).toBe(false);
      expect(bakWriteAttempts).toBe(1);
      expect(backing.getItem(META_SAVE_KEY)).toBe(healthy140Raw);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
    }

    // =========================================================================
    // (b) Slow-path failure contract controls (Wave-20A debounce + Wave-31I)
    //     When ok stays false and only .error changes ('err_1' -> 'QuotaExceededError'),
    //     retryBackupMirror() updates .error, returns false, and emits 0 spurious
    //     subscriber notifications / revision bumps; once writable, heals cleanly!
    // =========================================================================

    // (b1) retryBackupMirror() slow path (rawPrimary !== targetRaw): reformatted identical primary + .bak error change
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));

      let bakErrorMode: 'err_1' | 'quota' | 'none' = 'err_1';
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY) {
            if (bakErrorMode === 'err_1') {
              throw new Error('err_1');
            }
            if (bakErrorMode === 'quota') {
              throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
            }
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      expect(store.getLastSaveResult()).toEqual({
        ok: false,
        error: 'err_1',
        primarySaved: true,
        backupSaved: false,
      });
      const settledRaw = backing.getItem(META_SAVE_KEY)!;

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      try {
        const rev0 = store.revision;
        const prettyPrimary1 = JSON.stringify(JSON.parse(settledRaw), null, 2);
        expect(prettyPrimary1).not.toBe(settledRaw);
        backing.setItem(META_SAVE_KEY, prettyPrimary1);
        backing.removeItem(META_SAVE_BACKUP_KEY);
        bakErrorMode = 'quota';

        expect(store.retryBackupMirror()).toBe(false);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(store.getLastSaveResult().primarySaved).toBe(true);
        expect(store.getLastSaveResult().backupSaved).toBe(false);
        expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
        expect(notifyCount).toBe(0);
        expect(store.revision).toBe(rev0);

        // Once writable -> mirrors .bak cleanly, restores ok:true, and notifies once
        bakErrorMode = 'none';
        expect(store.retryBackupMirror()).toBe(true);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(prettyPrimary1);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(notifyCount).toBe(1);
        expect(store.revision).toBe(rev0 + 1);
      } finally {
        unsub();
      }
    }

    // (b2) retryPrimaryHeal() slow path: pendingPrimaryHeal === true + error === 'err_1'
    //      -> external restores primary and removes .bak -> follow-up .bak write throws 'QuotaExceededError'
    //      -> returns false (Wave-31I), updates .error, 0 spurious notifications (Wave-20A);
    //      once writable -> mirrors .bak === primary, restores ok:true, and notifies once!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));

      let bakErrorMode: 'err_1' | 'quota' | 'none' = 'err_1';
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (k === META_SAVE_BACKUP_KEY) {
            if (bakErrorMode === 'err_1') {
              throw new Error('err_1');
            }
            if (bakErrorMode === 'quota') {
              throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
            }
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 25 });
      expect(store.getLastSaveResult().error).toBe('err_1');
      const settledRaw = backing.getItem(META_SAVE_KEY)!;

      // Delete primary + match .bak -> syncFromStorage() arms pendingPrimaryHeal while keeping error === 'err_1'
      backing.removeItem(META_SAVE_KEY);
      backing.setItem(META_SAVE_BACKUP_KEY, settledRaw);
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult()).toEqual({
        ok: false,
        error: 'err_1',
        primarySaved: true,
        backupSaved: false,
      });

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      try {
        const rev0 = store.revision;
        backing.setItem(META_SAVE_KEY, settledRaw);
        backing.removeItem(META_SAVE_BACKUP_KEY);
        bakErrorMode = 'quota';

        expect(store.retryBackupMirror()).toBe(false);
        expect(store.getLastSaveResult().ok).toBe(false);
        expect(store.getLastSaveResult().primarySaved).toBe(true);
        expect(store.getLastSaveResult().backupSaved).toBe(false);
        expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
        expect(notifyCount).toBe(0);
        expect(store.revision).toBe(rev0);

        // Once writable -> heals .bak cleanly, restores ok:true, and notifies once
        bakErrorMode = 'none';
        expect(store.retryBackupMirror()).toBe(true);
        expect(backing.getItem(META_SAVE_KEY)).toBe(settledRaw);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(settledRaw);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(notifyCount).toBe(1);
        expect(store.revision).toBe(rev0 + 1);
        expect(store.retryBackupMirror()).toBe(false);
      } finally {
        unsub();
      }
    }
  });

  it('[Wave-31L] closes 3x Cat-1/Cat-2 syncExternalStorage bugs: dual-key corruption salvage & heal, healthy-tab missing/stale .bak mirror arming, and healthy-tab legacy v0/v1 v2 persistence', () => {
    const makeV2Raw = (overrides: Record<string, unknown>): string =>
      JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave(overrides)));

    const v99Payload = {
      ...migrateAndSanitizeMetaSave({ ash: 999, totalAshEarned: 999 }),
      schemaVersion: 99,
      futureRelics: ['void-prism'],
    };
    const v99Raw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });

    // =========================================================================
    // BUG #1 [P1 | Cat-1]: External dual-key corruption in syncExternalStorage()
    // =========================================================================

    // 1a. Fresh tab syncs salvageable dual-key corruption -> salvages fields, heals BOTH keys to v2,
    //     and keeps steady-state syncFromStorage() strictly O(1) (0 JSON.parse, 0 writes)
    {
      const backing = createMemoryStorage();
      let setCalls = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          setCalls += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      expect(store.getLoadStatus()).toBe('fresh');
      expect(store.getState().ash).toBe(0);

      // Tampered checksum primary with valid fields + totally broken .bak
      const tamperedPrimary = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'deadbeef',
        payload: {
          schemaVersion: META_SAVE_SCHEMA_VERSION,
          ash: 420,
          totalAshEarned: 500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          stats: { runsCompleted: 6, victories: 1, bestTide: 15, totalKills: 480 },
        },
      });
      backing.setItem(META_SAVE_KEY, tamperedPrimary);
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');

      setCalls = 0;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(420);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(setCalls).toBeGreaterThanOrEqual(2);

      const healedPrimary = backing.getItem(META_SAVE_KEY);
      const healedBackup = backing.getItem(META_SAVE_BACKUP_KEY);
      expect(healedPrimary).not.toBeNull();
      expect(healedBackup).toBe(healedPrimary);
      expect((JSON.parse(healedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);

      // Reload confirms durability from disk
      const reloaded = new MetaProgressionStore(backing);
      expect(reloaded.getLoadStatus()).toBe('ok');
      expect(reloaded.getState().ash).toBe(420);
      expect(reloaded.getState().selectedTurretId).toBe('ridgebreaker');

      // Steady-state O(1): 0 JSON.parse, 0 writes
      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        setCalls = 0;
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpy).not.toHaveBeenCalled();
        expect(setCalls).toBe(0);
      } finally {
        parseSpy.mockRestore();
      }
    }

    // 1b. Verified richer tab syncs weaker salvageable dual-key corruption -> preserves richer verified
    //     local ash & selectedTurretId, returns false (state unchanged), heals BOTH keys to v2,
    //     AND emits 0 spurious notifications / 0 revision bumps on healthy ok:true->true!
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 500,
          totalAshEarned: 760,
          unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
          selectedTurretId: 'mawbore',
          stats: { runsCompleted: 8, victories: 2, bestTide: 18, totalKills: 700 },
        }),
      );
      const store = new MetaProgressionStore(backing);
      expect(store.getLoadStatus()).toBe('ok');

      const weakerTamperedPrimary = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'bad00000',
        payload: {
          schemaVersion: META_SAVE_SCHEMA_VERSION,
          ash: 80,
          totalAshEarned: 80,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          stats: { runsCompleted: 1, victories: 0, bestTide: 3, totalKills: 20 },
        },
      });
      backing.setItem(META_SAVE_KEY, weakerTamperedPrimary);
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      const revBefore = store.revision;
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(store.getState().ash).toBe(500);
        expect(store.getState().selectedTurretId).toBe('mawbore');
        expect(store.getState().unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker', 'mawbore']);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(store.revision).toBe(revBefore);
        expect(notifyCount).toBe(0);
      } finally {
        unsub();
      }

      const healedPrimary = backing.getItem(META_SAVE_KEY);
      expect(healedPrimary).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedPrimary);
      const reloaded = new MetaProgressionStore(backing);
      expect(reloaded.getLoadStatus()).toBe('ok');
      expect(reloaded.getState().ash).toBe(500);
      expect(reloaded.getState().selectedTurretId).toBe('mawbore');
    }

    // 1c. clearedFutureConflict + dual-key corruption:
    //     (i) salvageable corrupt JSON NEVER flips lastSaveResult to ok:true while writes fail; once
    //         writable, syncFromStorage() heals BOTH keys to v2 and restores ok:true honestly!
    //     (ii) unparseable dual-corrupt preserves locked Wave-10 BUG-1 (a) 0-write conflict clear
    //         on syncFromStorage() AND arms retryBackupMirror() to heal BOTH keys honestly!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 190, totalAshEarned: 190 }));
      let failWrites = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      // (i) v99 conflict -> salvageable tampered dual-corrupt under write fault
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');

      const tamperedAfterV99 = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'bad09999',
        payload: { ash: 260, totalAshEarned: 260, stats: { runsCompleted: 3, bestTide: 8 } },
      });
      failWrites = true;
      backing.setItem(META_SAVE_KEY, tamperedAfterV99);
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-after-v99-bak');
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(260);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('QuotaExceededError');
      expect(backing.getItem(META_SAVE_KEY)).toBe(tamperedAfterV99);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe('{corrupt-after-v99-bak');

      // Lift write fault -> next syncFromStorage() flushes pendingStorageHeal & heals BOTH keys!
      failWrites = false;
      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(notifyCount).toBe(1);
        const healedPrimary = backing.getItem(META_SAVE_KEY);
        expect(healedPrimary).not.toBeNull();
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedPrimary);
        const reloaded = new MetaProgressionStore(backing);
        expect(reloaded.getLoadStatus()).toBe('ok');
        expect(reloaded.getState().ash).toBe(260);

        // (ii) v99 conflict -> unparseable dual-corrupt: syncFromStorage() keeps 0-write clear,
        //      and retryBackupMirror() heals BOTH keys (staying honest if write fails)
        backing.setItem(META_SAVE_KEY, v99Raw);
        backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
        expect(store.syncFromStorage()).toBe(false);
        expect(store.getLastSaveResult().error).toContain('future_version_conflict');

        failWrites = true;
        backing.setItem(META_SAVE_KEY, '{corrupt-after-v99-primary');
        backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-after-v99-bak');
        expect(store.syncFromStorage()).toBe(false);
        expect(backing.getItem(META_SAVE_KEY)).toBe('{corrupt-after-v99-primary');
        expect(store.retryBackupMirror()).toBe(false);
        expect(store.getLastSaveResult().ok).toBe(false);

        failWrites = false;
        expect(store.retryBackupMirror()).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(true);
        const healed2 = backing.getItem(META_SAVE_KEY);
        expect(healed2).not.toBeNull();
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healed2);
        expect(new MetaProgressionStore(backing).getState().ash).toBe(260);
        expect(store.retryBackupMirror()).toBe(false);
      } finally {
        unsub();
      }
    }

    // 1d. Healthy tab + unparseable dual-corrupt -> syncFromStorage() preserves 0-write contract,
    //     and retryBackupMirror() heals BOTH primary & .bak cleanly with 0 spurious notifications
    //     / 0 revision bumps when ok stays true->true!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 310, totalAshEarned: 310 }));
      let setCalls = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          setCalls += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      backing.setItem(META_SAVE_KEY, '{corrupt-unparseable-1');
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-unparseable-2');

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      const revBefore = store.revision;
      try {
        setCalls = 0;
        expect(store.syncFromStorage()).toBe(false);
        expect(setCalls).toBe(0);
        expect(store.revision).toBe(revBefore);
        expect(notifyCount).toBe(0);

        expect(store.retryBackupMirror()).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(store.revision).toBe(revBefore);
        expect(notifyCount).toBe(0);

        const healedPrimary = backing.getItem(META_SAVE_KEY);
        expect(healedPrimary).not.toBeNull();
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedPrimary);
        expect(new MetaProgressionStore(backing).getState().ash).toBe(310);

        setCalls = 0;
        expect(store.retryBackupMirror()).toBe(false);
        expect(setCalls).toBe(0);
        expect(store.revision).toBe(revBefore);
        expect(notifyCount).toBe(0);
      } finally {
        unsub();
      }
    }

    // 1e. Fresh tab salvaging corrupt JSON under write failure stays honest (ok:false, repaired_corrupt)
    //     and heals both keys on subsequent syncFromStorage() once writable
    {
      const backing = createMemoryStorage();
      let failWrites = true;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      const tamperedRaw = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'badbeef',
        payload: { ash: 260, totalAshEarned: 260 },
      });
      backing.setItem(META_SAVE_KEY, tamperedRaw);
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt');

      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(260);
      expect(store.getLoadStatus()).toBe('repaired_corrupt');
      expect(store.getLastSaveResult().ok).toBe(false);

      failWrites = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
      const healedPrimary = backing.getItem(META_SAVE_KEY);
      expect(healedPrimary).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedPrimary);
      expect(new MetaProgressionStore(backing).getState().ash).toBe(260);
    }

    // 1f. Negative control: readOnly tab rescues salvaged fields in memory with 0 writes
    {
      const backing = createMemoryStorage();
      let setCalls = 0;
      const roStore = new MetaProgressionStore(
        {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            setCalls += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        },
        { readOnly: true },
      );
      const tamperedRaw = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'badcafe',
        payload: { ash: 420, totalAshEarned: 420 },
      });
      backing.setItem(META_SAVE_KEY, tamperedRaw);
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt');

      setCalls = 0;
      expect(roStore.syncFromStorage()).toBe(true);
      expect(roStore.getState().ash).toBe(420);
      expect(roStore.getLoadStatus()).toBe('repaired_corrupt');
      expect(roStore.getLastSaveResult().ok).toBe(true);
      expect(roStore.retryBackupMirror()).toBe(false);
      expect(setCalls).toBe(0);
      expect(backing.getItem(META_SAVE_KEY)).toBe(tamperedRaw);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe('{corrupt');
    }

    // 1g. P2 hardening: case 'corrupted' (salvagedAnyField === true) with queued pendingMutations
    //     (settleRun queued under future_version_conflict -> salvageable dual-corrupt under
    //     temporary write fault -> writable recovery heals both keys without losing queued Ash)
    {
      const backing = createMemoryStorage();
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          stats: { runsCompleted: 1, victories: 0, bestTide: 4, totalKills: 50 },
        }),
      );
      let failWrites = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      // Queue settleRun under external future_version_conflict
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      const settled = store.settleRun({ outcome: 'defeat', finalTide: 10, kills: 100 });
      expect(settled.totalAshEarned).toBeGreaterThan(0);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('future_version_conflict');
      expect(store.getState().ash).toBe(100 + settled.totalAshEarned);

      // External transitions to salvageable dual-corrupt while writes temporarily fail
      const salvagedPrimary = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'bad00777',
        payload: {
          schemaVersion: META_SAVE_SCHEMA_VERSION,
          ash: 250,
          totalAshEarned: 250,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 180 },
        },
      });
      failWrites = true;
      backing.setItem(META_SAVE_KEY, salvagedPrimary);
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-queued-bak');

      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(250 + settled.totalAshEarned);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(store.getState().stats.runsCompleted).toBe(4);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().error).toContain('QuotaExceededError');

      // Writable recovery flushes queued settleRun + pendingStorageHeal to BOTH keys
      failWrites = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
      const healedPrimary = backing.getItem(META_SAVE_KEY);
      expect(healedPrimary).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedPrimary);
      expect((JSON.parse(healedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);

      const reloaded = new MetaProgressionStore(backing);
      expect(reloaded.getLoadStatus()).toBe('ok');
      expect(reloaded.getState().ash).toBe(250 + settled.totalAshEarned);
      expect(reloaded.getState().selectedTurretId).toBe('ridgebreaker');
      expect(reloaded.getState().stats.runsCompleted).toBe(4);
    }

    // =========================================================================
    // BUG #2 [P1 | Cat-1]: Healthy tab syncing valid external primary with missing/stale/corrupt .bak
    // =========================================================================

    // 2a. Missing (null), stale v2, and corrupt .bak -> syncFromStorage() keeps 0 writes & ok:true
    //     while arming retryBackupMirror(), which heals .bak === primary!
    for (const bakMode of ['null', 'stale', 'corrupt'] as const) {
      const backing = createMemoryStorage();
      const baseSave = migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 });
      saveMetaSave(backing, baseSave);
      let setCalls = 0;
      let getCalls = 0;
      const tabA = new MetaProgressionStore({
        getItem: (k) => {
          getCalls += 1;
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          setCalls += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });
      expect(tabA.getLastSaveResult().ok).toBe(true);

      // Tab B settles +120 Ash to primary while .bak fails/lags/corrupts
      const tabBPrimaryRaw = makeV2Raw({ ash: 220, totalAshEarned: 220 });
      backing.setItem(META_SAVE_KEY, tabBPrimaryRaw);
      if (bakMode === 'null') {
        backing.removeItem(META_SAVE_BACKUP_KEY);
      } else if (bakMode === 'stale') {
        backing.setItem(META_SAVE_BACKUP_KEY, makeV2Raw({ ash: 100, totalAshEarned: 100 }));
      } else {
        backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
      }

      setCalls = 0;
      expect(tabA.syncFromStorage(), `mode=${bakMode}`).toBe(true);
      expect(tabA.getState().ash, `mode=${bakMode}`).toBe(220);
      expect(tabA.getLastSaveResult().ok, `mode=${bakMode}`).toBe(true);
      expect(setCalls, `mode=${bakMode}`).toBe(0);

      // retryBackupMirror() mirrors .bak === primary cleanly (0 JSON.parse on null .bak!)
      // AND causes 0 spurious revision bumps / subscriber notifications on healthy ok:true->true!
      let notifyCount = 0;
      const unsub = tabA.subscribe(() => {
        notifyCount += 1;
      });
      const revBeforeMirror = tabA.revision;
      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        setCalls = 0;
        expect(tabA.retryBackupMirror(), `mode=${bakMode}`).toBe(true);
        expect(setCalls, `mode=${bakMode}`).toBe(1);
        if (bakMode === 'null') {
          expect(parseSpy).not.toHaveBeenCalled();
        }
        expect(backing.getItem(META_SAVE_BACKUP_KEY), `mode=${bakMode}`).toBe(tabBPrimaryRaw);
        expect(tabA.getLastSaveResult().ok, `mode=${bakMode}`).toBe(true);
        expect(tabA.revision, `mode=${bakMode} fast-path rev`).toBe(revBeforeMirror);
        expect(notifyCount, `mode=${bakMode} fast-path notifyCount`).toBe(0);

        // Repeat retryBackupMirror() is O(1) 0-read 0-write no-op
        getCalls = 0;
        setCalls = 0;
        parseSpy.mockClear();
        expect(tabA.retryBackupMirror(), `mode=${bakMode}`).toBe(false);
        expect(getCalls, `mode=${bakMode}`).toBe(0);
        expect(setCalls, `mode=${bakMode}`).toBe(0);
        expect(parseSpy).not.toHaveBeenCalled();
        expect(tabA.revision, `mode=${bakMode} repeat rev`).toBe(revBeforeMirror);
        expect(notifyCount, `mode=${bakMode} repeat notifyCount`).toBe(0);

        // Subsequent syncFromStorage() is strictly O(1) (0 JSON.parse, 0 writes)
        expect(tabA.syncFromStorage(), `mode=${bakMode}`).toBe(false);
        expect(parseSpy).not.toHaveBeenCalled();
        expect(setCalls, `mode=${bakMode}`).toBe(0);
      } finally {
        parseSpy.mockRestore();
        unsub();
      }

      // Corrupting primary now survives reload from the healed .bak!
      backing.setItem(META_SAVE_KEY, '{broken-after-mirror');
      const reloaded = new MetaProgressionStore(backing);
      expect(reloaded.getLoadStatus()).toBe('recovered_from_backup');
      expect(reloaded.getState().ash).toBe(220);
    }

    // 2b. Negative control: un-archived future v99 .bak stays 0-write protected on BOTH syncFromStorage()
    //     and retryBackupMirror(), then mirrors cleanly once external archives v99 into future.bak!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let setCalls = 0;
      const tabA = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          setCalls += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      const tabBPrimaryRaw = makeV2Raw({ ash: 220, totalAshEarned: 220 });
      backing.setItem(META_SAVE_KEY, tabBPrimaryRaw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);

      setCalls = 0;
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getState().ash).toBe(220);
      expect(tabA.getLastSaveResult().ok).toBe(true);
      expect(setCalls).toBe(0);

      // Un-archived future v99 .bak -> 0 writes & returns false!
      setCalls = 0;
      expect(tabA.retryBackupMirror()).toBe(false);
      expect(setCalls).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      // Once external archives v99Raw into future.bak -> retryBackupMirror() mirrors cleanly!
      backing.setItem(META_SAVE_FUTURE_BACKUP_KEY, v99Raw);
      setCalls = 0;
      expect(tabA.retryBackupMirror()).toBe(true);
      expect(setCalls).toBe(1);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(tabBPrimaryRaw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);
      expect(tabA.retryBackupMirror()).toBe(false);
    }

    // 2c. Healthy tab retryBackupMirror() write-failure honesty + Wave-20A error-text-only debounce
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let bakErr: string | null = null;
      const tabA = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (bakErr !== null && k === META_SAVE_BACKUP_KEY) {
            const err = new Error(bakErr);
            err.name = 'QuotaExceededError';
            throw err;
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      const tabBPrimaryRaw = makeV2Raw({ ash: 220, totalAshEarned: 220 });
      backing.setItem(META_SAVE_KEY, tabBPrimaryRaw);
      backing.removeItem(META_SAVE_BACKUP_KEY);
      expect(tabA.syncFromStorage()).toBe(true);

      let notifications = 0;
      const unsub = tabA.subscribe(() => {
        notifications += 1;
      });
      try {
        // First failure (ok: true -> false): notifies once and returns false
        bakErr = 'bak_quota_1';
        const rev0 = tabA.revision;
        expect(tabA.retryBackupMirror()).toBe(false);
        expect(tabA.getLastSaveResult().ok).toBe(false);
        expect(tabA.getLastSaveResult().primarySaved).toBe(true);
        expect(tabA.getLastSaveResult().backupSaved).toBe(false);
        expect(tabA.getLastSaveResult().error).toContain('bak_quota_1');
        expect(tabA.revision).toBe(rev0 + 1);
        expect(notifications).toBe(1);

        // Second failure with changed error text (ok: false -> false): 0 bumps & 0 notifications (Wave-20A)
        bakErr = 'bak_quota_2';
        expect(tabA.retryBackupMirror()).toBe(false);
        expect(tabA.getLastSaveResult().error).toContain('bak_quota_2');
        expect(tabA.revision).toBe(rev0 + 1);
        expect(notifications).toBe(1);

        // Recovery (ok: false -> true): heals .bak, notifies once, returns true
        bakErr = null;
        expect(tabA.retryBackupMirror()).toBe(true);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(tabBPrimaryRaw);
        expect(tabA.getLastSaveResult().ok).toBe(true);
        expect(tabA.revision).toBe(rev0 + 2);
        expect(notifications).toBe(2);
        expect(tabA.retryBackupMirror()).toBe(false);
      } finally {
        unsub();
      }
    }

    // 2d. Negative control: readOnly tab syncing valid external primary with null .bak performs 0 writes
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let setCalls = 0;
      const roStore = new MetaProgressionStore(
        {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            setCalls += 1;
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        },
        { readOnly: true },
      );
      backing.setItem(META_SAVE_KEY, makeV2Raw({ ash: 220, totalAshEarned: 220 }));
      backing.removeItem(META_SAVE_BACKUP_KEY);

      setCalls = 0;
      expect(roStore.syncFromStorage()).toBe(true);
      expect(roStore.getState().ash).toBe(220);
      expect(roStore.retryBackupMirror()).toBe(false);
      expect(setCalls).toBe(0);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
    }

    // 2e. R2 P1 fix: healthy-tab slow-path retryBackupMirror() & retryPrimaryHeal() follow-up mirror
    //     (missing .bak AND slow-path rawBackup === targetRaw) emit 0 spurious notifications / 0
    //     revision bumps when ok stays true->true, while unhealthy ok:false->true still notifies once!
    {
      // (i) Slow-path retryBackupMirror(): reformatted identical valid primary + missing .bak (ok: true->true)
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      const tabA = new MetaProgressionStore(backing);
      const tabBPrimaryRaw = makeV2Raw({ ash: 220, totalAshEarned: 220 });
      const reformattedPrimaryRaw = JSON.stringify(JSON.parse(tabBPrimaryRaw), null, 2);
      expect(reformattedPrimaryRaw).not.toBe(tabBPrimaryRaw);

      backing.setItem(META_SAVE_KEY, tabBPrimaryRaw);
      backing.removeItem(META_SAVE_BACKUP_KEY);
      expect(tabA.syncFromStorage()).toBe(true);
      expect(tabA.getLastSaveResult().ok).toBe(true);

      // External reformats primary to identical-state pretty JSON while .bak stays missing
      backing.setItem(META_SAVE_KEY, reformattedPrimaryRaw);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      let notifyCount = 0;
      const unsub = tabA.subscribe(() => {
        notifyCount += 1;
      });
      const revBefore = tabA.revision;
      try {
        expect(tabA.retryBackupMirror()).toBe(true);
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(reformattedPrimaryRaw);
        expect(tabA.getLastSaveResult().ok).toBe(true);
        expect(tabA.revision).toBe(revBefore);
        expect(notifyCount).toBe(0);
        expect(tabA.retryBackupMirror()).toBe(false);
        expect(tabA.revision).toBe(revBefore);
        expect(notifyCount).toBe(0);
      } finally {
        unsub();
      }

      // (ii) Slow-path rawBackup === targetRaw on healthy tab (ok: true->true): 0 writes, 0 notifications
      const backingSameBak = createMemoryStorage();
      saveMetaSave(backingSameBak, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let bakReadsDuringRetry = 0;
      let injectSameBakOnThirdRead = false;
      let sameBakSetCalls = 0;
      const tabSameBak = new MetaProgressionStore({
        getItem: (k) => {
          if (injectSameBakOnThirdRead && k === META_SAVE_BACKUP_KEY) {
            bakReadsDuringRetry += 1;
            // Read #1 (retryBackupMirror pre-check) & Read #2 (syncExternalStorage) see null .bak;
            // Read #3 (tryFollowUpBackupMirror) sees external already mirrored .bak === targetRaw!
            if (bakReadsDuringRetry === 3) {
              backingSameBak.setItem(META_SAVE_BACKUP_KEY, reformattedPrimaryRaw);
            }
          }
          return backingSameBak.getItem(k);
        },
        setItem: (k, v) => {
          sameBakSetCalls += 1;
          backingSameBak.setItem(k, v);
        },
        removeItem: (k) => backingSameBak.removeItem(k),
      });
      backingSameBak.setItem(META_SAVE_KEY, tabBPrimaryRaw);
      backingSameBak.removeItem(META_SAVE_BACKUP_KEY);
      expect(tabSameBak.syncFromStorage()).toBe(true);
      backingSameBak.setItem(META_SAVE_KEY, reformattedPrimaryRaw);
      backingSameBak.removeItem(META_SAVE_BACKUP_KEY);

      let sameBakNotify = 0;
      const unsubSameBak = tabSameBak.subscribe(() => {
        sameBakNotify += 1;
      });
      const revSameBak = tabSameBak.revision;
      try {
        sameBakSetCalls = 0;
        bakReadsDuringRetry = 0;
        injectSameBakOnThirdRead = true;
        expect(tabSameBak.retryBackupMirror()).toBe(true);
        expect(bakReadsDuringRetry).toBe(3);
        expect(sameBakSetCalls).toBe(0);
        expect(tabSameBak.getLastSaveResult().ok).toBe(true);
        expect(tabSameBak.revision).toBe(revSameBak);
        expect(sameBakNotify).toBe(0);
        expect(tabSameBak.retryBackupMirror()).toBe(false);
      } finally {
        injectSameBakOnThirdRead = false;
        unsubSameBak();
      }

      // (iii) Slow-path retryPrimaryHeal() follow-up mirror on healthy tab (ok: true->true): 0 notifications
      const backingHealSlow = createMemoryStorage();
      saveMetaSave(backingHealSlow, migrateAndSanitizeMetaSave({ ash: 220, totalAshEarned: 220 }));
      const tabHealSlow = new MetaProgressionStore(backingHealSlow);
      backingHealSlow.setItem(META_SAVE_KEY, '{corrupt-p');
      backingHealSlow.setItem(META_SAVE_BACKUP_KEY, '{corrupt-b');
      expect(tabHealSlow.syncFromStorage()).toBe(false); // arms pendingPrimaryHeal with ok: true

      // External recovers primary with identical-state reformatted v2 and missing .bak
      backingHealSlow.setItem(META_SAVE_KEY, reformattedPrimaryRaw);
      backingHealSlow.removeItem(META_SAVE_BACKUP_KEY);

      let healSlowNotify = 0;
      const unsubHealSlow = tabHealSlow.subscribe(() => {
        healSlowNotify += 1;
      });
      const revHealSlow = tabHealSlow.revision;
      try {
        expect(tabHealSlow.retryBackupMirror()).toBe(true);
        expect(backingHealSlow.getItem(META_SAVE_BACKUP_KEY)).toBe(reformattedPrimaryRaw);
        expect(tabHealSlow.getLastSaveResult().ok).toBe(true);
        expect(tabHealSlow.revision).toBe(revHealSlow);
        expect(healSlowNotify).toBe(0);
        expect(tabHealSlow.retryBackupMirror()).toBe(false);
      } finally {
        unsubHealSlow();
      }

      // (iv) Positive control: unhealthy tab (ok: false->true) on slow-path follow-up mirror STILL notifies once!
      const backingUnhealthySlow = createMemoryStorage();
      saveMetaSave(backingUnhealthySlow, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let failBak = false;
      const tabUnhealthySlow = new MetaProgressionStore({
        getItem: (k) => backingUnhealthySlow.getItem(k),
        setItem: (k, v) => {
          if (failBak && k === META_SAVE_BACKUP_KEY) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backingUnhealthySlow.setItem(k, v);
        },
        removeItem: (k) => backingUnhealthySlow.removeItem(k),
      });
      backingUnhealthySlow.setItem(META_SAVE_KEY, tabBPrimaryRaw);
      backingUnhealthySlow.removeItem(META_SAVE_BACKUP_KEY);
      expect(tabUnhealthySlow.syncFromStorage()).toBe(true);
      failBak = true;
      expect(tabUnhealthySlow.retryBackupMirror()).toBe(false);
      expect(tabUnhealthySlow.getLastSaveResult().ok).toBe(false);

      // External reformats primary while .bak stays missing, then storage becomes writable
      backingUnhealthySlow.setItem(META_SAVE_KEY, reformattedPrimaryRaw);
      backingUnhealthySlow.removeItem(META_SAVE_BACKUP_KEY);
      failBak = false;

      let unhealthySlowNotify = 0;
      const unsubUnhealthySlow = tabUnhealthySlow.subscribe(() => {
        unhealthySlowNotify += 1;
      });
      const revUnhealthySlow = tabUnhealthySlow.revision;
      try {
        expect(tabUnhealthySlow.retryBackupMirror()).toBe(true);
        expect(backingUnhealthySlow.getItem(META_SAVE_BACKUP_KEY)).toBe(reformattedPrimaryRaw);
        expect(tabUnhealthySlow.getLastSaveResult().ok).toBe(true);
        expect(tabUnhealthySlow.revision).toBe(revUnhealthySlow + 1);
        expect(unhealthySlowNotify).toBe(1);
      } finally {
        unsubUnhealthySlow();
      }

      // (v) R3 P1 fix: slow-path healthy-tab performPrimaryHealWrite(false) (both retryPrimaryHeal &
      //     retryBackupMirror slow paths) emits 0 spurious notifications / 0 revision bumps when ok stays true->true!
      {
        // (v-a) retryPrimaryHeal() slow path -> performPrimaryHealWrite(false) (ok: true->true)
        const backingSlowHeal1 = createMemoryStorage();
        saveMetaSave(backingSlowHeal1, migrateAndSanitizeMetaSave({ ash: 220, totalAshEarned: 220 }));
        const tabSlowHeal1 = new MetaProgressionStore(backingSlowHeal1);
        backingSlowHeal1.setItem(META_SAVE_KEY, '{corrupt-slow-p1');
        backingSlowHeal1.setItem(META_SAVE_BACKUP_KEY, '{corrupt-slow-b1');
        expect(tabSlowHeal1.syncFromStorage()).toBe(false);

        // External mutates corrupt raw pair before retry -> triggers retryPrimaryHeal() slow path
        backingSlowHeal1.setItem(META_SAVE_KEY, '{corrupt-slow-p2');
        backingSlowHeal1.setItem(META_SAVE_BACKUP_KEY, '{corrupt-slow-b2');

        let slowHeal1Notify = 0;
        const unsubSlowHeal1 = tabSlowHeal1.subscribe(() => {
          slowHeal1Notify += 1;
        });
        const revSlowHeal1 = tabSlowHeal1.revision;
        try {
          expect(tabSlowHeal1.retryBackupMirror()).toBe(true);
          expect(tabSlowHeal1.getLastSaveResult().ok).toBe(true);
          expect(tabSlowHeal1.revision).toBe(revSlowHeal1);
          expect(slowHeal1Notify).toBe(0);
          const healedRaw1 = backingSlowHeal1.getItem(META_SAVE_KEY);
          expect(healedRaw1).not.toBeNull();
          expect(backingSlowHeal1.getItem(META_SAVE_BACKUP_KEY)).toBe(healedRaw1);
          expect(tabSlowHeal1.retryBackupMirror()).toBe(false);
        } finally {
          unsubSlowHeal1();
        }

        // (v-b) retryBackupMirror() slow path -> performPrimaryHealWrite(false) (ok: true->true)
        const backingSlowHeal2 = createMemoryStorage();
        saveMetaSave(backingSlowHeal2, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
        const tabSlowHeal2 = new MetaProgressionStore(backingSlowHeal2);
        backingSlowHeal2.setItem(META_SAVE_KEY, tabBPrimaryRaw);
        backingSlowHeal2.removeItem(META_SAVE_BACKUP_KEY);
        expect(tabSlowHeal2.syncFromStorage()).toBe(true);

        // External replaces primary with identical-state legacy v1 before retry -> triggers
        // retryBackupMirror() slow path -> performPrimaryHealWrite(false)
        const identicalV1Payload = {
          ...migrateAndSanitizeMetaSave({ ash: 220, totalAshEarned: 220 }),
          schemaVersion: 1,
        };
        backingSlowHeal2.setItem(
          META_SAVE_KEY,
          JSON.stringify({
            v: 1,
            checksum: computeMetaChecksum(identicalV1Payload),
            payload: identicalV1Payload,
          }),
        );
        backingSlowHeal2.removeItem(META_SAVE_BACKUP_KEY);

        let slowHeal2Notify = 0;
        const unsubSlowHeal2 = tabSlowHeal2.subscribe(() => {
          slowHeal2Notify += 1;
        });
        const revSlowHeal2 = tabSlowHeal2.revision;
        try {
          expect(tabSlowHeal2.retryBackupMirror()).toBe(true);
          expect(tabSlowHeal2.getLastSaveResult().ok).toBe(true);
          expect(tabSlowHeal2.revision).toBe(revSlowHeal2);
          expect(slowHeal2Notify).toBe(0);
          const healedRaw2 = backingSlowHeal2.getItem(META_SAVE_KEY);
          expect(healedRaw2).not.toBeNull();
          expect(backingSlowHeal2.getItem(META_SAVE_BACKUP_KEY)).toBe(healedRaw2);
          expect((JSON.parse(healedRaw2!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
          expect(tabSlowHeal2.retryBackupMirror()).toBe(false);
        } finally {
          unsubSlowHeal2();
        }
      }

      // (vi) R3 P2 hardening: slow-path healthy-tab follow-up .bak write failure (ok: true->false)
      //      returns false, bumps revision by 1, and notifies subscribers once!
      {
        const backingSlowFail = createMemoryStorage();
        saveMetaSave(backingSlowFail, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
        let failSlowBak = false;
        const tabSlowFail = new MetaProgressionStore({
          getItem: (k) => backingSlowFail.getItem(k),
          setItem: (k, v) => {
            if (failSlowBak && k === META_SAVE_BACKUP_KEY) {
              throw new DOMException('Quota full', 'QuotaExceededError');
            }
            backingSlowFail.setItem(k, v);
          },
          removeItem: (k) => backingSlowFail.removeItem(k),
        });
        backingSlowFail.setItem(META_SAVE_KEY, tabBPrimaryRaw);
        backingSlowFail.removeItem(META_SAVE_BACKUP_KEY);
        expect(tabSlowFail.syncFromStorage()).toBe(true);
        expect(tabSlowFail.getLastSaveResult().ok).toBe(true);

        // External reformats identical primary while .bak stays missing, then .bak write fails
        backingSlowFail.setItem(META_SAVE_KEY, reformattedPrimaryRaw);
        backingSlowFail.removeItem(META_SAVE_BACKUP_KEY);
        failSlowBak = true;

        let slowFailNotify = 0;
        const unsubSlowFail = tabSlowFail.subscribe(() => {
          slowFailNotify += 1;
        });
        const revSlowFail = tabSlowFail.revision;
        try {
          expect(tabSlowFail.retryBackupMirror()).toBe(false);
          expect(tabSlowFail.getLastSaveResult().ok).toBe(false);
          expect(tabSlowFail.getLastSaveResult().primarySaved).toBe(true);
          expect(tabSlowFail.getLastSaveResult().backupSaved).toBe(false);
          expect(tabSlowFail.revision).toBe(revSlowFail + 1);
          expect(slowFailNotify).toBe(1);
        } finally {
          unsubSlowFail();
        }
      }
    }

    // =========================================================================
    // BUG #3 [P2 | Cat-2]: Healthy tab syncing external v0/v1 legacy save persists v2
    // =========================================================================

    // 3a. Healthy tab syncing dominating v1 checksummed envelope AND dominating un-enveloped v0
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let setCalls = 0;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          setCalls += 1;
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      // Dominating v1 checksummed envelope (mergedDiffersFromExternal === false)
      const v1Payload = {
        ...migrateAndSanitizeMetaSave({
          ash: 250,
          totalAshEarned: 250,
          stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 180 },
        }),
        schemaVersion: 1,
      };
      const v1Raw = JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      });
      backing.setItem(META_SAVE_KEY, v1Raw);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      setCalls = 0;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(250);
      expect(setCalls).toBe(0);

      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
      const healedV1Primary = backing.getItem(META_SAVE_KEY);
      expect(healedV1Primary).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedV1Primary);
      expect((JSON.parse(healedV1Primary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
      expect(store.retryBackupMirror()).toBe(false);

      // Dominating un-enveloped v0 save (mergedDiffersFromExternal === false)
      const v0Raw = JSON.stringify({
        ash: 340,
        totalAshEarned: 340,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        stats: { runsCompleted: 5, victories: 1, bestTide: 12, totalKills: 300 },
      });
      backing.setItem(META_SAVE_KEY, v0Raw);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      setCalls = 0;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(340);
      expect(setCalls).toBe(0);

      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
      const healedV0Primary = backing.getItem(META_SAVE_KEY);
      expect(healedV0Primary).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedV0Primary);
      expect((JSON.parse(healedV0Primary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);

      // Steady-state O(1) after upgrade
      const parseSpy = vi.spyOn(JSON, 'parse');
      try {
        setCalls = 0;
        expect(store.retryBackupMirror()).toBe(false);
        expect(store.syncFromStorage()).toBe(false);
        expect(parseSpy).not.toHaveBeenCalled();
        expect(setCalls).toBe(0);
      } finally {
        parseSpy.mockRestore();
      }
    }

    // 3b. Healthy tab syncing identical-state v1 save -> syncFromStorage() returns false,
    //     retryBackupMirror() upgrades both primary & .bak to checksummed v2 with 0 spurious
    //     notifications / 0 revision bumps when ok stays true->true!
    {
      const backing = createMemoryStorage();
      const liveState = migrateAndSanitizeMetaSave({
        ash: 180,
        totalAshEarned: 180,
        stats: { runsCompleted: 2, victories: 0, bestTide: 6, totalKills: 90 },
      });
      saveMetaSave(backing, liveState);
      const store = new MetaProgressionStore(backing);

      const identicalV1Payload = { ...liveState, schemaVersion: 1 };
      backing.setItem(
        META_SAVE_KEY,
        JSON.stringify({
          v: 1,
          checksum: computeMetaChecksum(identicalV1Payload),
          payload: identicalV1Payload,
        }),
      );
      backing.removeItem(META_SAVE_BACKUP_KEY);

      let notifyCount = 0;
      const unsub = store.subscribe(() => {
        notifyCount += 1;
      });
      const revBefore = store.revision;
      try {
        expect(store.syncFromStorage()).toBe(false);
        expect(store.revision).toBe(revBefore);
        expect(notifyCount).toBe(0);

        expect(store.retryBackupMirror()).toBe(true);
        expect(store.getLastSaveResult().ok).toBe(true);
        expect(store.revision).toBe(revBefore);
        expect(notifyCount).toBe(0);

        const healedPrimary = backing.getItem(META_SAVE_KEY);
        expect(healedPrimary).not.toBeNull();
        expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(healedPrimary);
        expect((JSON.parse(healedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
        expect(store.retryBackupMirror()).toBe(false);
        expect(store.revision).toBe(revBefore);
        expect(notifyCount).toBe(0);
      } finally {
        unsub();
      }
    }

    // 3c. Write failure honesty on healthy-tab v1 upgrade & readOnly negative control
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      let failWrites = false;
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (failWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      const v1Payload = {
        ...migrateAndSanitizeMetaSave({ ash: 250, totalAshEarned: 250 }),
        schemaVersion: 1,
      };
      const v1Raw = JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      });
      backing.setItem(META_SAVE_KEY, v1Raw);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      expect(store.syncFromStorage()).toBe(true);
      failWrites = true;
      expect(store.retryBackupMirror()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(false);

      failWrites = false;
      expect(store.retryBackupMirror()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect((JSON.parse(backing.getItem(META_SAVE_KEY)!) as { v: number }).v).toBe(
        META_SAVE_SCHEMA_VERSION,
      );
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(backing.getItem(META_SAVE_KEY));

      // readOnly negative control: 0 writes on v1 sync + retryBackupMirror()
      const roBacking = createMemoryStorage({ [META_SAVE_KEY]: v1Raw });
      let roSets = 0;
      const roStore = new MetaProgressionStore(
        {
          getItem: (k) => roBacking.getItem(k),
          setItem: (k, v) => {
            roSets += 1;
            roBacking.setItem(k, v);
          },
          removeItem: (k) => roBacking.removeItem(k),
        },
        { readOnly: true },
      );
      const newerV1Payload = {
        ...migrateAndSanitizeMetaSave({ ash: 390, totalAshEarned: 390 }),
        schemaVersion: 1,
      };
      const newerV1Raw = JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(newerV1Payload),
        payload: newerV1Payload,
      });
      roBacking.setItem(META_SAVE_KEY, newerV1Raw);
      roBacking.removeItem(META_SAVE_BACKUP_KEY);

      roSets = 0;
      expect(roStore.syncFromStorage()).toBe(true);
      expect(roStore.getState().ash).toBe(390);
      expect(roStore.retryBackupMirror()).toBe(false);
      expect(roSets).toBe(0);
      expect(roBacking.getItem(META_SAVE_KEY)).toBe(newerV1Raw);
      expect(roBacking.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
    }

    // 3d. P2 hardening: case 'migrated' (Bug #3) with un-archived future v99 .bak confirms
    //     retryBackupMirror() -> saveMetaSaveWithRaw() archives v99 into META_SAVE_FUTURE_BACKUP_KEY
    //     BEFORE upgrading primary & .bak to checksummed v2!
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      const writeKeys: string[] = [];
      const store = new MetaProgressionStore({
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          writeKeys.push(k);
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      });

      const v1Payload = {
        ...migrateAndSanitizeMetaSave({
          ash: 250,
          totalAshEarned: 250,
          stats: { runsCompleted: 3, victories: 0, bestTide: 8, totalKills: 180 },
        }),
        schemaVersion: 1,
      };
      const v1Raw = JSON.stringify({
        v: 1,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      });
      backing.setItem(META_SAVE_KEY, v1Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      backing.removeItem(META_SAVE_FUTURE_BACKUP_KEY);

      writeKeys.length = 0;
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getState().ash).toBe(250);
      expect(writeKeys).toEqual([]);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);
      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      expect(store.retryBackupMirror()).toBe(true);
      const futureIdx = writeKeys.indexOf(META_SAVE_FUTURE_BACKUP_KEY);
      const primaryIdx = writeKeys.indexOf(META_SAVE_KEY);
      const backupIdx = writeKeys.indexOf(META_SAVE_BACKUP_KEY);
      expect(futureIdx).toBeGreaterThanOrEqual(0);
      expect(primaryIdx).toBeGreaterThan(futureIdx);
      expect(backupIdx).toBeGreaterThan(futureIdx);

      expect(backing.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);
      const upgradedPrimary = backing.getItem(META_SAVE_KEY);
      expect(upgradedPrimary).not.toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(upgradedPrimary);
      expect((JSON.parse(upgradedPrimary!) as { v: number }).v).toBe(META_SAVE_SCHEMA_VERSION);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.retryBackupMirror()).toBe(false);
    }
  });
});

describe('Catalog safety & -0 normalization (Wave-31M)', () => {
  it('[Wave-31M] getMetaBonusNextCost guards own properties safely and calculateRunAshSettlement normalizes -0 via clampInt', () => {
    // 1. Prototype / unknown / non-string IDs return null without throwing
    expect(getMetaBonusNextCost('toString' as MetaBonusId, 0)).toBeNull();
    expect(getMetaBonusNextCost('__proto__' as MetaBonusId, 0)).toBeNull();
    expect(getMetaBonusNextCost('constructor' as MetaBonusId, 0)).toBeNull();
    expect(getMetaBonusNextCost('unknown_bonus' as MetaBonusId, 0)).toBeNull();
    expect(getMetaBonusNextCost(null as unknown as MetaBonusId, 0)).toBeNull();
    expect(getMetaBonusNextCost(undefined as unknown as MetaBonusId, 0)).toBeNull();

    // Valid bonus IDs keep exact costs and return null at/above maxLevel
    expect(getMetaBonusNextCost('hull_reinforce', 0)).toBe(META_BONUS_BY_ID.hull_reinforce.costs[0]);
    expect(getMetaBonusNextCost('hull_reinforce', 4)).toBe(META_BONUS_BY_ID.hull_reinforce.costs[4]);
    expect(getMetaBonusNextCost('hull_reinforce', 5)).toBeNull();
    expect(getMetaBonusNextCost('ash_salvage', -5)).toBe(META_BONUS_BY_ID.ash_salvage.costs[0]);
    expect(getMetaBonusNextCost('ash_salvage', 4)).toBeNull();

    // Non-finite levels (NaN / ±Infinity) fail-closed to level 0 via clampInt(!Number.isFinite -> safeMin);
    // finite levels >= maxLevel return null
    expect(getMetaBonusNextCost('hull_reinforce', Number.NaN)).toBe(
      META_BONUS_BY_ID.hull_reinforce.costs[0],
    );
    expect(getMetaBonusNextCost('hull_reinforce', Number.NEGATIVE_INFINITY)).toBe(
      META_BONUS_BY_ID.hull_reinforce.costs[0],
    );
    expect(getMetaBonusNextCost('hull_reinforce', Number.POSITIVE_INFINITY)).toBe(
      META_BONUS_BY_ID.hull_reinforce.costs[0],
    );
    expect(getMetaBonusNextCost('hull_reinforce', Number.MAX_SAFE_INTEGER)).toBeNull();

    // 2. -0 / -0.5 inputs never leak -0 out of calculateRunAshSettlement
    const zeroSettlement = calculateRunAshSettlement(
      { outcome: 'defeat', finalTide: -0, kills: -0.5 },
      -0,
      -0,
      -0,
    );
    const zeroFields = [
      zeroSettlement.finalTide,
      zeroSettlement.kills,
      zeroSettlement.tideAsh,
      zeroSettlement.killAsh,
      zeroSettlement.victoryBonusAsh,
      zeroSettlement.salvageLevel,
      zeroSettlement.prevBestTide,
      zeroSettlement.newBestTide,
      zeroSettlement.previousAsh,
      zeroSettlement.totalAshEarned,
      zeroSettlement.newAshBalance,
    ];
    for (const val of zeroFields) {
      expect(Object.is(val, -0)).toBe(false);
      expect(Object.is(val, 0)).toBe(true);
    }

    // Victory with -0 finalTide & -0.5 kills also produces strictly +0 without -0 leakage
    const zeroVictory = calculateRunAshSettlement(
      { outcome: 'victory', finalTide: -0, kills: -0.5 },
      -0,
      -0,
      -0,
    );
    expect(Object.is(zeroVictory.finalTide, 0)).toBe(true);
    expect(Object.is(zeroVictory.kills, 0)).toBe(true);
    expect(Object.is(zeroVictory.tideAsh, 0)).toBe(true);
    expect(Object.is(zeroVictory.killAsh, 0)).toBe(true);
    expect(Object.is(zeroVictory.salvageLevel, 0)).toBe(true);
    expect(Object.is(zeroVictory.prevBestTide, 0)).toBe(true);
    expect(Object.is(zeroVictory.previousAsh, 0)).toBe(true);
    expect(zeroVictory.totalAshEarned).toBe(75);
    expect(zeroVictory.newAshBalance).toBe(75);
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
