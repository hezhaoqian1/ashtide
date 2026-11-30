import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HEAT_MAX, TURRETS, TURRET_BY_ID, type UpgradeCardDef } from '../src/data/index.ts';
import {
  MAX_BEST_TIDE,
  MAX_SAFE_META_INT,
  META_BONUSES,
  META_BONUS_BY_ID,
  META_CARD_UNLOCKS,
  META_SAVE_BACKUP_KEY,
  META_SAVE_KEY,
  META_SAVE_SCHEMA_VERSION,
  META_TURRET_UNLOCKS,
  MetaProgressionStore,
  STARTER_CARD_IDS,
  STARTER_TURRET_ID,
  calculateRunAshSettlement,
  canonicalStringify,
  computeMetaChecksum,
  createDefaultMetaSaveData,
  createMetaSaveEnvelope,
  loadMetaSave,
  migrateAndSanitizeMetaSave,
  resolveUnlockedUpgradeCards,
  saveMetaSave,
  type MetaBonusId,
  type StorageLike,
} from '../src/meta/index.ts';
import {
  DEFAULT_MAX_HP,
  DEFAULT_TIDE_CLEAR_REPAIR,
  DEFAULT_TURRET_SPEC,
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

  it('migrates legacy v0 un-enveloped saves with legacy field names to v1 with zero progress loss', () => {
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

    // Persisted as checksummed v1 envelope + .bak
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

    const saveRes = saveMetaSave(brokenStorage, createDefaultMetaSaveData());
    expect(saveRes.ok).toBe(false);
    expect(saveRes.error).toContain('QuotaExceededError');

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

  it('P1-3, P1-4, P1-5: guarantees end-screen Armory pill above veil (depth >= 65 & WCAG >= 3.0:1), locked Armory slot border contrast >= 3.0:1, and non-overlapping 5-line end card', () => {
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

    // P1-3: Combat renders pill on hudGfx at depth 45
    s.sim.phase = 'combat';
    s.renderHud();
    expect(s.armoryPillLabel.depth).toBe(45);
    expect(s.armoryPillLabel.visible).toBe(true);

    // End screen draws pill onto overlayGfx AFTER dark veil with label depth >= 65
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      { type: 'run_end', tick: 600, outcome: 'victory', finalTide: 20, kills: 150, score: 3000 },
    ]);
    s.renderHud();
    s.renderOverlays();

    expect(s.armoryPillLabel.depth).toBeGreaterThanOrEqual(65);
    expect(s.armoryPillLabel.visible).toBe(true);
    const veilIdx = s.overlayGfx.fillRects.findIndex(
      (r) => r.x === 0 && r.y === 0 && r.color === 0x07090d,
    );
    const pillBgIdx = s.overlayGfx.fillRects.findIndex(
      (r) => r.x === 14 && r.y === 852 && r.w === 94 && r.h === 28 && r.color === 0x161a22,
    );
    const pillBorder = s.overlayGfx.fillRects.find(
      (r) => r.x === 14 && r.y === 852 && r.w === 94 && r.h < 2 && r.color === 0xf59e0b,
    );
    expect(veilIdx).toBeGreaterThanOrEqual(0);
    expect(pillBgIdx).toBeGreaterThan(veilIdx);
    expect(pillBorder).toBeDefined();
    expect(contrastRatioHex(pillBorder!.color, pillBorder!.alpha, 0x161a22)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(0xfde68a, 1, 0x161a22)).toBeGreaterThanOrEqual(4.5);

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

// Compile-time check that every MetaBonusId exists in META_BONUS_BY_ID
const _bonusCoverageCheck: readonly MetaBonusId[] = [
  'hull_reinforce',
  'barrel_calibration',
  'cooling_manifold',
  'ash_salvage',
];
void _bonusCoverageCheck;
