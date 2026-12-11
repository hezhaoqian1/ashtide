import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  DenseDamageAggregator,
  computeBossVisualRadius,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type DamageNumberSpawnParams,
  type RenderRoadBounds,
} from '../src/render/index.ts';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT, WORLD_HEIGHT, WORLD_WIDTH } from '../src/sim/constants.ts';
import type { Asher, SimEvent, SimState } from '../src/sim/types.ts';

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
    public off(event: string, fn?: Listener): this {
      if (!fn) {
        this.map.delete(event);
      } else {
        this.map.get(event)?.delete(fn);
      }
      return this;
    }
    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public width = 0;
    public depth = 0;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setY(y: number): this { this.y = y; return this; }
    public setText(next: string): this { this.text = next; return this; }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setFontSize(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setResolution(): this { return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setStroke(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public destroy(): void {}
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setScale(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public arc(): this { return this; }
    public fillEllipse(): this { return this; }
    public lineBetween(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public fillPath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPoints(): this { return this; }
    public strokePoints(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), { width: WORLD_WIDTH, height: WORLD_HEIGHT });
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor(): void {},
        setViewport(): void {},
        setOrigin(): void {},
        setZoom(): void {},
        setScroll(x: number, y: number): void {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation(): void {},
      },
    };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = Object.assign(new Emitter(), {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      keyboard: {
        addKey: (code: number) => {
          let key = this.keysByCode.get(code);
          if (!key) {
            key = new StubKey();
            this.keysByCode.set(code, key);
          }
          return key;
        },
        resetKeys: () => {},
      },
    });
    public readonly game = { canvas: null };
    public constructor(_key?: string) {}
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

const TOP_114_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 114,
  bottom: 820,
  orientation: 'vertical',
};

const TOP_66_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

const TOP_140_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 140,
  bottom: 820,
  orientation: 'vertical',
};

const BOSS_CROWN_WIDTH_RATIO = 0.9;
const BOSS_BODY_BOTTOM_RATIO = 1.38;
const SWEEP_CALLOUT_HALF_H = 14;
const SWEEP_CALLOUT_BOSS_GAP_PX = 4;
const SWEEP_CALLOUT_BOSS_WIDTH_RATIO = 0.92;
const SWEEP_CALLOUT_BOSS_BOT_RATIO = 1.38;
const SWEEP_CALLOUT_POPUP_GAP_PX = 2;

function overlapsBossCrown(
  item: DamageNumberItem,
  bx: number,
  by: number,
  br: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    Math.abs(item.x - bx) < halfW + br * BOSS_CROWN_WIDTH_RATIO - 1e-4 &&
    item.y + halfH > by - br + 1e-4 &&
    item.y - halfH < by + br * BOSS_BODY_BOTTOM_RATIO - 1e-4
  );
}

function overlapsCalloutBoss(
  cx: number,
  cy: number,
  calloutHalfW: number,
  bx: number,
  by: number,
  br: number,
): boolean {
  const reqX = calloutHalfW + br * SWEEP_CALLOUT_BOSS_WIDTH_RATIO + SWEEP_CALLOUT_BOSS_GAP_PX;
  const topEdge = by - br - SWEEP_CALLOUT_HALF_H - SWEEP_CALLOUT_BOSS_GAP_PX;
  const botEdge = by + br * SWEEP_CALLOUT_BOSS_BOT_RATIO + SWEEP_CALLOUT_HALF_H + SWEEP_CALLOUT_BOSS_GAP_PX;
  return Math.abs(cx - bx) < reqX - 1e-4 && cy > topEdge + 1e-4 && cy < botEdge - 1e-4;
}

function countCalloutPopupOverlaps(
  cx: number,
  cy: number,
  calloutHalfW: number,
  popups: readonly DamageNumberItem[],
): number {
  let count = 0;
  for (const p of popups) {
    if (p.alpha <= 0.02) continue;
    const reqX = calloutHalfW + p.boxWidth * 0.5 + SWEEP_CALLOUT_POPUP_GAP_PX;
    const reqY = SWEEP_CALLOUT_HALF_H + p.boxHeight * 0.5 + SWEEP_CALLOUT_POPUP_GAP_PX;
    if (Math.abs(cx - p.x) < reqX && Math.abs(cy - p.y) < reqY) {
      count += 1;
    }
  }
  return count;
}

function makeBossAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9001,
    kind: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'warden',
    x: 270,
    y: 260,
    vx: 0,
    vy: 0,
    radius: 32,
    hp: 900,
    maxHp: 1000,
    shield: 0,
    maxShield: 0,
    armor: 4,
    hardness: 2,
    speed: 20,
    contactDamage: 20,
    reward: 10,
    isBoss: true,
    formIndex: 1,
    hitFlashMs: 0,
    entranceComplete: true,
    tidebringerId: 'tidebringer-ironspine',
    ...overrides,
  };
}

interface SceneAccess {
  sim: SimState;
  damageNumberPool: DamageNumberPool;
  sweepCalloutLabel: {
    x: number;
    y: number;
    text: string;
    visible: boolean;
    alpha: number;
    width: number;
    setPosition(x: number, y: number): unknown;
    setVisible(v: boolean): unknown;
    setAlpha(a: number): unknown;
    setText(t: string): unknown;
  };
  sweepCalloutTimerMs: number;
  bossPresentation: {
    getState(): {
      warning: {
        warningActive: boolean;
        bannerAlpha: number;
        bannerSlideOffsetY: number;
        corridorAlpha: number;
        corridorLaneX: number;
      };
    };
  };
  getSweepCalloutHalfW(): number;
  relocateSweepCalloutFromPopups(popups: readonly DamageNumberItem[]): void;
  showBossCounterplayCallout(
    text: string,
    worldX: number,
    worldY: number,
    colorCss: string,
    durationMs: number,
    bossKind: 'interrupt' | 'tether',
  ): void;
  dispatchKillClusters(
    clusters: readonly unknown[],
    flashVisible: boolean,
    suppressShake: boolean,
    coalesceIntoTick: boolean,
  ): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  renderWorld(alpha?: number): void;
  events: { emit(ev: string): void };
}

function createSceneHarness(): { scene: AshtideScene; s: SceneAccess } {
  const scene = new AshtideScene();
  scene.getMetaStore().resetForTesting({
    onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
  });
  scene.create();
  const s = scene as unknown as SceneAccess;
  s.sim.ashers = [];
  s.damageNumberPool.clear();
  return { scene, s };
}

describe('Boss Body Exclusion, P2-2 Moving Boss Follow-Clearance & Sweep Callout Boss Avoidance', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('[P0-3 End-to-End] mixed Boss + escort mob AoE bursts through DenseDamageAggregator -> DamageNumberPool yield 0 Boss forehead overlaps & 100% damage conservation', () => {
    const agg = new DenseDamageAggregator();
    const pool = new DamageNumberPool({ handoffEnabled: false }, 20264201, TOP_114_BOUNDS);
    const bx = 270;
    const by = 210;
    const br = 44;
    pool.setBossExclusion(bx, by, br);

    const hits: DamageNumberSpawnParams[] = [
      { x: bx, y: by, damage: 85, isCrit: true, armorMitigated: false, targetId: 'boss-1', entityX: bx, entityY: by, entityRadius: br },
      { x: bx + 6, y: by + 4, damage: 45, isCrit: false, armorMitigated: false, targetId: 'boss-1', entityX: bx, entityY: by, entityRadius: br },
      { x: bx - 14, y: by + 10, damage: 22, isCrit: false, armorMitigated: false, targetId: 'mob-1', entityX: bx - 14, entityY: by + 10, entityRadius: 12 },
      { x: bx + 18, y: by - 8, damage: 24, isCrit: false, armorMitigated: false, targetId: 'mob-2', entityX: bx + 18, entityY: by - 8, entityRadius: 12 },
      { x: bx + 2, y: by + 16, damage: 26, isCrit: false, armorMitigated: false, targetId: 'mob-3', entityX: bx + 2, entityY: by + 16, entityRadius: 12 },
      { x: bx - 10, y: by - 14, damage: 18, isCrit: false, armorMitigated: true, targetId: 'mob-4', entityX: bx - 10, entityY: by - 14, entityRadius: 12 },
    ];
    const expectedTotal = hits.reduce((sum, h) => sum + h.damage, 0);
    const batch = agg.aggregateBatch(hits, 0);
    expect(batch.reduce((sum, s) => sum + s.damage, 0)).toBe(expectedTotal);

    pool.spawnBatch(batch);
    const view = pool.getActiveView();
    expect(view.length).toBeGreaterThanOrEqual(2);
    expect(countDamageNumberOverlaps(view)).toBe(0);
    for (const item of view) {
      expect(
        overlapsBossCrown(item, bx, by, br),
        `popup "${item.text}" at (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) overlapped Boss (${bx},${by},r=${br})`,
      ).toBe(false);
    }
  });

  it('[Audit P2-2] Boss-anchored popup after ageMs > 120ms stops artificial dragging when Boss moves away, yet holds outside Boss crown when moving Boss encroaches', () => {
    const pool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20264202, TOP_66_BOUNDS);
    let bossX = 270;
    let bossY = 260;
    const bossR = 44;

    const spawned = pool.spawn({
      x: bossX,
      y: bossY,
      damage: 140,
      isCrit: false,
      armorMitigated: false,
      targetId: 'boss-p2',
      entityX: bossX,
      entityY: bossY,
      entityRadius: bossR,
    });
    expect(spawned.y).toBeLessThan(bossY - bossR);

    // Advance past ENTITY_FOLLOW_MS (120ms)
    pool.update(150);
    const after150 = pool.getActiveView()[0]!;
    expect(after150.ageMs).toBeGreaterThanOrEqual(120);
    const yBeforeMoveAway = after150.y;

    // 1. Boss moves AWAY downward by 40px -> followRatio MUST be 0 (no artificial downward drag)
    bossY = 300;
    pool.syncTargetPositions((id) => (id === 'boss-p2' ? { x: bossX, y: bossY } : null));
    const afterMoveAway = pool.getActiveView()[0]!;
    expect(afterMoveAway.y).toBeCloseTo(yBeforeMoveAway, 5);

    // 2. Boss now surges UPWARD (knockback/push) directly onto the popup's Y -> must hold outside Boss crown!
    const popupY = afterMoveAway.y;
    bossY = popupY + bossR * 0.5;
    pool.syncTargetPositions((id) => (id === 'boss-p2' ? { x: bossX, y: bossY } : null));
    const afterEncroach = pool.getActiveView()[0]!;
    expect(
      overlapsBossCrown(afterEncroach, bossX, bossY, bossR),
      `popup at (${afterEncroach.x.toFixed(1)}, ${afterEncroach.y.toFixed(1)}) must hold clear of encroaching Boss at (${bossX}, ${bossY}, r=${bossR})`,
    ).toBe(false);

    // Next update frame must keep holding outside the live Boss position (not snap back to stale pre-120ms anchor)
    pool.update(16.67);
    const afterNextFrame = pool.getActiveView()[0]!;
    expect(overlapsBossCrown(afterNextFrame, bossX, bossY, bossR)).toBe(false);
  });

  it('[Pain Point #3] mob-only & unanchored aggregated popups avoid single & dual Boss exclusions on spawn, rising update, setBounds lift, and moving-Boss active eviction with <= 145px jump cap & 0 GC', () => {
    const pool = new DamageNumberPool({ handoffEnabled: false }, 20264203, TOP_66_BOUNDS);
    const bossXs = new Float64Array([195, 345, 0, 0]);
    const bossYs = new Float64Array([240, 260, 0, 0]);
    const bossRs = new Float64Array([44, 46, 0, 0]);
    pool.setBossExclusions(bossXs, bossYs, bossRs, 2);

    // 1. Spawn mob-only & unanchored aggregated popups directly on top of BOTH Bosses + just below Boss feet
    const spawns: DamageNumberSpawnParams[] = [
      { x: 195, y: 240, damage: 48, badgeSuffix: '×3', isCrit: false, armorMitigated: false },
      { x: 345, y: 260, damage: 112, badgeSuffix: '×4', isCrit: true, armorMitigated: false },
      { x: 195, y: 235, damage: 32, isCrit: false, armorMitigated: false, targetId: 'mob-a', entityX: 195, entityY: 235, entityRadius: 12 },
      { x: 345, y: 255, damage: 28, isCrit: false, armorMitigated: true, targetId: 'mob-b', entityX: 345, entityY: 255, entityRadius: 12 },
      // Mob popup right below Boss 0 feet so upward rise tests holdSlotOutsideBossBox
      { x: 195, y: 295, damage: 29, isCrit: false, armorMitigated: false },
    ];
    pool.spawnBatch(spawns);

    let view = pool.getActiveView();
    expect(view).toHaveLength(spawns.length);
    expect(countDamageNumberOverlaps(view)).toBe(0);
    for (const item of view) {
      expect(overlapsBossCrown(item, 195, 240, 44), `initial "${item.text}" overlapped Boss 0`).toBe(false);
      expect(overlapsBossCrown(item, 345, 260, 46), `initial "${item.text}" overlapped Boss 1`).toBe(false);
    }

    // 2. Advance frames: rising mob popups never float onto either Boss's face; zero Array.prototype GC!
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const viewRef = pool.getActiveView();
    for (let f = 0; f < 10; f += 1) {
      // No-op sub-0.25px jitter update must stay dirty-checked & zero-GC
      bossXs[0] = 195 + (f % 2 === 0 ? 0.1 : -0.1);
      pool.setBossExclusions(bossXs, bossYs, bossRs, 2);
      pool.update(16.67);
      const nextView = pool.getActiveView();
      expect(nextView).toBe(viewRef);
      expect(countDamageNumberOverlaps(nextView)).toBe(0);
      for (const item of nextView) {
        expect(overlapsBossCrown(item, 195, 240, 44)).toBe(false);
        expect(overlapsBossCrown(item, 345, 260, 46)).toBe(false);
      }
    }

    // 3. setBounds top-lift (66 -> 140) pushes high popups down without dropping them onto Bosses
    pool.setBounds(TOP_140_BOUNDS);
    view = pool.getActiveView();
    expect(countDamageNumberOverlaps(view)).toBe(0);
    for (const item of view) {
      expect(overlapsBossCrown(item, 195, 240, 44)).toBe(false);
      expect(overlapsBossCrown(item, 345, 260, 46)).toBe(false);
    }

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);

    // 4. Moving-Boss active eviction: spawn a mob popup in open road, then move Boss onto it!
    pool.clear(); // Boss exclusions persist across clear()!
    const resolveSpy = vi.spyOn(
      pool as unknown as { resolveActiveCollisions: () => void },
      'resolveActiveCollisions',
    );
    pool.setBossExclusion(270, 220, 44);
    const mobItem = pool.spawn({
      x: 270,
      y: 420,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    expect(mobItem.y).toBeGreaterThan(380);
    resolveSpy.mockClear();

    // Calm frame: Boss moves far away from popup (220 -> 240) -> MUST NOT dirty collisions!
    pool.setBossExclusion(270, 240, 44);
    pool.getActiveView();
    expect(resolveSpy).toHaveBeenCalledTimes(0);

    // Encroaching frame: Boss moves directly onto the mob popup at (270, 420) -> MUST evict within <= 145px!
    const beforeEvict = pool.getActiveView()[0]!;
    const prevX = beforeEvict.x;
    const prevY = beforeEvict.y;
    pool.setBossExclusion(prevX, prevY, 44);
    const afterEvict = pool.getActiveView()[0]!;
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(overlapsBossCrown(afterEvict, prevX, prevY, 44)).toBe(false);
    const jumpDist = Math.hypot(afterEvict.x - prevX, afterEvict.y - prevY);
    expect(jumpDist).toBeLessThanOrEqual(145);

    // clearBossExclusions allows subsequent spawns right on that coordinate
    pool.clearBossExclusions();
    pool.clear();
    const freeItem = pool.spawn({ x: 270, y: 240, damage: 33, isCrit: false, armorMitigated: false });
    expect(Math.abs(freeItem.x - 270)).toBeLessThan(20);
    expect(Math.abs(freeItem.y - 240)).toBeLessThan(20);
  });

  it('[Pain Point #3 · Scene] sweepCalloutLabel avoids single/dual Bosses with both empty & dense popups, never regresses 0 popup overlaps, clears Boss Warning, and runs <= 1x/frame with 0 GC', () => {
    const { scene, s } = createSceneHarness();
    const boss = makeBossAsher({ id: 9101, x: 270, y: 320, radius: 32 }); // visualR = 50
    const bossVisR = computeBossVisualRadius(boss.radius);
    s.sim.ashers = [boss];

    // 1. Empty popups: sweepCalloutLabel placed directly on Boss center MUST relocate clear of Boss!
    s.sweepCalloutLabel.setText('扫倒 ×5');
    s.sweepCalloutLabel.setPosition(270, 320);
    s.sweepCalloutLabel.setAlpha(1);
    s.sweepCalloutLabel.setVisible(true);
    s.sweepCalloutTimerMs = 620;
    s.relocateSweepCalloutFromPopups([]);

    const halfW = s.getSweepCalloutHalfW();
    expect(
      overlapsCalloutBoss(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, halfW, boss.x, boss.y, bossVisR),
      `empty-popups callout at (${s.sweepCalloutLabel.x.toFixed(1)}, ${s.sweepCalloutLabel.y.toFixed(1)}) still overlapped Boss`,
    ).toBe(false);
    expect(s.sweepCalloutLabel.x - halfW).toBeGreaterThanOrEqual(ROAD_LEFT);
    expect(s.sweepCalloutLabel.x + halfW).toBeLessThanOrEqual(ROAD_RIGHT);
    expect(s.sweepCalloutLabel.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - 22);

    // 2. Dense popups + dual Bosses: sweepCalloutLabel finds (0 popup overlaps, 0 Boss overlaps)
    const bossL = makeBossAsher({ id: 9102, x: 190, y: 340, radius: 32 });
    const bossR = makeBossAsher({ id: 9103, x: 350, y: 340, radius: 32 });
    const visL = computeBossVisualRadius(bossL.radius);
    const visR = computeBossVisualRadius(bossR.radius);
    s.sim.ashers = [bossL, bossR];
    s.damageNumberPool.clear();
    s.damageNumberPool.setBossExclusions(
      new Float64Array([bossL.x, bossR.x]),
      new Float64Array([bossL.y, bossR.y]),
      new Float64Array([visL, visR]),
      2,
    );
    // Block top & bottom above bossL with damage popups
    for (let i = 0; i < 6; i += 1) {
      s.damageNumberPool.spawn({
        x: 150 + i * 48,
        y: 265,
        damage: 45 + i * 10,
        isCrit: false,
        armorMitigated: false,
      });
    }
    const popups = s.damageNumberPool.getActiveView();
    s.sweepCalloutLabel.setText('扫倒 ×7');
    s.sweepCalloutLabel.setPosition(190, 340);
    s.sweepCalloutLabel.setVisible(true);
    s.sweepCalloutTimerMs = 620;

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    s.relocateSweepCalloutFromPopups(popups);

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);

    const calloutHalfW = s.getSweepCalloutHalfW();
    expect(countCalloutPopupOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, calloutHalfW, popups)).toBe(0);
    expect(overlapsCalloutBoss(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, calloutHalfW, bossL.x, bossL.y, visL)).toBe(false);
    expect(overlapsCalloutBoss(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, calloutHalfW, bossR.x, bossR.y, visR)).toBe(false);

    // 3. Boss counterplay callout clears Boss crown cleanly
    s.sim.ashers = [boss];
    s.damageNumberPool.clear();
    s.showBossCounterplayCallout('冲锋打断!', boss.x, boss.y, '#fde047', 780, 'interrupt');
    const counterHalfW = s.getSweepCalloutHalfW();
    expect(
      overlapsCalloutBoss(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, counterHalfW, boss.x, boss.y, bossVisR),
      `counterplay callout at (${s.sweepCalloutLabel.x.toFixed(1)}, ${s.sweepCalloutLabel.y.toFixed(1)}) overlapped Boss`,
    ).toBe(false);

    // 3b. Boss Warning plate (y=216..284) + Boss directly below: callout clears BOTH Boss Warning (y >= 298) AND Boss!
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.bannerAlpha = 1;
    warn.bannerSlideOffsetY = 0;
    s.sweepCalloutLabel.setText('扫倒 ×6');
    s.sweepCalloutLabel.setPosition(boss.x, 260);
    s.sweepCalloutLabel.setVisible(true);
    s.sweepCalloutTimerMs = 620;
    s.relocateSweepCalloutFromPopups([]);
    const warnHalfW = s.getSweepCalloutHalfW();
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(298);
    expect(
      overlapsCalloutBoss(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, warnHalfW, boss.x, boss.y, bossVisR),
      `boss-warning callout at (${s.sweepCalloutLabel.x.toFixed(1)}, ${s.sweepCalloutLabel.y.toFixed(1)}) overlapped Boss`,
    ).toBe(false);
    warn.warningActive = false;
    warn.bannerAlpha = 0;

    // 4. Scene.update() runs resolveActiveCollisions === 1x (non-vacuous with real active popups near Boss)
    //    and relocateSweepCalloutFromPopups === 1x per frame
    s.sim.ashers = [boss];
    s.damageNumberPool.clear();
    s.damageNumberPool.clearBossExclusions();
    s.damageNumberPool.spawn({
      x: boss.x,
      y: boss.y,
      damage: 64,
      isCrit: false,
      armorMitigated: false,
      revealDelayMs: 0,
    });
    s.damageNumberPool.spawn({
      x: boss.x + 6,
      y: boss.y + 4,
      damage: 88,
      isCrit: true,
      armorMitigated: false,
      revealDelayMs: 0,
    });
    s.sweepCalloutLabel.setText('扫倒 ×5');
    s.sweepCalloutLabel.setPosition(boss.x, boss.y);
    s.sweepCalloutLabel.setVisible(true);
    s.sweepCalloutTimerMs = 620;
    const resolveSpy = vi.spyOn(
      s.damageNumberPool as unknown as { resolveActiveCollisions: () => void },
      'resolveActiveCollisions',
    );
    const relocateSpy = vi.spyOn(
      s as unknown as { relocateSweepCalloutFromPopups: (p: readonly DamageNumberItem[], alpha?: number) => void },
      'relocateSweepCalloutFromPopups',
    );
    scene.update(100, 16.67);
    expect(resolveSpy.mock.calls.length).toBe(1);
    expect(relocateSpy.mock.calls.length).toBe(1);
    const framePopups = s.damageNumberPool.getActiveView();
    expect(framePopups.length).toBeGreaterThanOrEqual(2);
    expect(countDamageNumberOverlaps(framePopups)).toBe(0);
    for (const p of framePopups) {
      expect(overlapsBossCrown(p, boss.x, boss.y, bossVisR)).toBe(false);
    }
    const frameHalfW = s.getSweepCalloutHalfW();
    expect(overlapsCalloutBoss(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, frameHalfW, boss.x, boss.y, bossVisR)).toBe(false);
    expect(countCalloutPopupOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, frameHalfW, framePopups)).toBe(0);
    resolveSpy.mockRestore();
    relocateSpy.mockRestore();

    // 5. Scene syncDamageNumberBossExclusions automatically excludes living Bosses during hit spawn + renderWorld
    s.sim.ashers = [boss];
    s.damageNumberPool.clear();
    s.damageNumberPool.clearBossExclusions();
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 200,
        targetId: 5001,
        x: boss.x,
        y: boss.y,
        damage: 42,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 42,
        armorMitigated: 0,
        hardness: 0,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
      },
    ]);
    s.damageNumberPool.update(80);
    s.renderWorld(1);
    const scenePopups = s.damageNumberPool.getActiveView();
    expect(scenePopups.length).toBeGreaterThanOrEqual(1);
    for (const p of scenePopups) {
      expect(
        overlapsBossCrown(p, boss.x, boss.y, bossVisR),
        `scene mob popup at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}) overlapped Boss (${boss.x}, ${boss.y}, r=${bossVisR})`,
      ).toBe(false);
    }

    // 6. [P2-2] Non-combat phases (defeat) clear Boss exclusions cleanly instead of toggling 0 -> 1 -> 0,
    //    NaN Boss coords are ignored, and renderWorld(alpha) passes renderAlpha into relocateSweepCalloutFromPopups
    const setExclSpy = vi.spyOn(s.damageNumberPool, 'setBossExclusions');
    const clearExclSpy = vi.spyOn(s.damageNumberPool, 'clearBossExclusions');
    s.sim.phase = 'defeat';
    s.sim.ashers = [boss];
    s.renderWorld(1);
    expect(setExclSpy).toHaveBeenCalledTimes(0);
    expect(clearExclSpy).toHaveBeenCalled();

    s.sim.phase = 'combat';
    setExclSpy.mockClear();
    clearExclSpy.mockClear();
    s.sim.ashers = [makeBossAsher({ id: 9199, x: Number.NaN, y: 260, radius: 32 })];
    s.renderWorld(1);
    expect(setExclSpy).toHaveBeenCalledTimes(0);
    expect(clearExclSpy).toHaveBeenCalled();

    s.sim.ashers = [boss];
    s.sweepCalloutLabel.setPosition(boss.x, boss.y);
    s.sweepCalloutLabel.setVisible(true);
    s.sweepCalloutTimerMs = 600;
    const alphaRelocSpy = vi.spyOn(
      s as unknown as { relocateSweepCalloutFromPopups: (p: readonly DamageNumberItem[], alpha?: number) => void },
      'relocateSweepCalloutFromPopups',
    );
    s.renderWorld(0.5);
    expect(alphaRelocSpy).toHaveBeenCalledTimes(1);
    expect(alphaRelocSpy.mock.calls[0]?.[1]).toBe(0.5);

    s.events.emit('shutdown');
  });

  it('[R1 P1-1] saturation fallback (respectBossCrown=false) stamps bossExclBackoffFrames=12 in both non-corridor & corridor modes so Frame N+1 does not ping-pong re-evict', () => {
    interface PoolInternals {
      slots: Array<{
        active: boolean;
        revealDelayMs: number;
        x: number;
        y: number;
        boxWidth: number;
        boxHeight: number;
      }>;
      bossExclBackoffFrames: Uint8Array;
      tryRelocateSlotOutOfBossExclusion: (
        activeLen: number,
        k: number,
        bossIdx: number,
        minX: number,
        minY: number,
        respectCorridor: boolean,
      ) => boolean;
    }

    const tightBounds: RenderRoadBounds = {
      left: 175,
      right: 365,
      top: 160,
      bottom: 300,
      orientation: 'vertical',
    };
    const bx = 270;
    const by = 230;
    const br = 44;

    for (const withCorridor of [false, true]) {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, maxActive: 32, jitterX: 0, jitterY: 0 },
        20264211 + (withCorridor ? 100 : 0),
        tightBounds,
      );
      if (withCorridor) {
        pool.setCorridorExclusion(245, 295, 300);
      }
      pool.setBossExclusion(bx, by, br);

      const batch: DamageNumberSpawnParams[] = [];
      for (let i = 0; i < 20; i += 1) {
        batch.push({
          x: bx + ((i % 5) - 2) * 14,
          y: by + (Math.floor(i / 5) - 2) * 12,
          damage: 120 + i * 7,
          isCrit: i % 4 === 0,
          armorMitigated: false,
        });
      }
      pool.spawnBatch(batch, true);
      const viewN = pool.getActiveView();
      expect(viewN.length).toBe(20);

      const internals = pool as unknown as PoolInternals;
      let overlappingSlotCount = 0;
      for (let idx = 0; idx < internals.slots.length; idx += 1) {
        const slot = internals.slots[idx]!;
        if (!slot.active || slot.revealDelayMs > 0) continue;
        const asItem = {
          x: slot.x,
          y: slot.y,
          boxWidth: slot.boxWidth,
          boxHeight: slot.boxHeight,
        } as DamageNumberItem;
        if (overlapsBossCrown(asItem, bx, by, br)) {
          overlappingSlotCount += 1;
          expect(
            internals.bossExclBackoffFrames[idx],
            `withCorridor=${withCorridor}: slot ${idx} pushed into Boss by saturation fallback must get bossExclBackoffFrames=12`,
          ).toBe(12);
        }
      }
      expect(
        overlappingSlotCount,
        `withCorridor=${withCorridor}: tight saturated road must force at least 1 slot into Boss fallback`,
      ).toBeGreaterThanOrEqual(1);

      // Frame N+1: backed-off slots must NOT trigger tryRelocateSlotOutOfBossExclusion ping-pong!
      const evictSpy = vi.spyOn(internals, 'tryRelocateSlotOutOfBossExclusion');
      pool.update(16.67);
      pool.getActiveView();
      expect(
        evictSpy.mock.calls.length,
        `withCorridor=${withCorridor}: Frame N+1 must not ping-pong re-evict backed-off slots`,
      ).toBe(0);
      evictSpy.mockRestore();
    }
  });

  it('[R1 P1-2] setBounds(topLift) dodges Boss exclusion even when a small escort mob popup also overlaps its own mob (both revealed & pending revealDelayMs > 0)', () => {
    interface PoolSlotView {
      active: boolean;
      revealDelayMs: number;
      x: number;
      y: number;
      boxWidth: number;
      boxHeight: number;
    }

    const pool = new DamageNumberPool(
      { handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20264212,
      TOP_66_BOUNDS,
    );
    const bx = 270;
    const by = 210;
    const br = 44;
    pool.setBossExclusion(bx, by, br);

    // Small escort mob (r=12) standing directly at the Boss's forehead (270, 182)
    // Spawn 1 revealed + 1 pending popup above Boss crown (y < 166 - halfH) anchored to that small mob
    pool.spawn({
      x: 270,
      y: 138,
      damage: 36,
      isCrit: false,
      armorMitigated: false,
      targetId: 'mob-escort',
      entityX: 270,
      entityY: 182,
      entityRadius: 12,
      revealDelayMs: 0,
    });
    pool.spawn({
      x: 270,
      y: 138,
      damage: 44,
      isCrit: false,
      armorMitigated: false,
      targetId: 'mob-escort',
      entityX: 270,
      entityY: 182,
      entityRadius: 12,
      revealDelayMs: 45,
    });

    const slots = (pool as unknown as { slots: PoolSlotView[] }).slots;
    const activeBefore = slots.filter((s) => s.active);
    expect(activeBefore).toHaveLength(2);
    expect(activeBefore.some((s) => s.revealDelayMs > 0)).toBe(true);

    // Top-lift bounds so minY = 158 + 24 = 182 pushes BOTH popups straight onto mob (270, 182, r=12) + Boss (270, 210, r=44)!
    pool.setBounds({
      left: 50,
      right: 490,
      top: 158,
      bottom: 820,
      orientation: 'vertical',
    });

    // Immediately after setBounds (BEFORE resolveActiveCollisions), BOTH revealed & pending slots must clear Boss exclusion!
    for (const s of slots) {
      if (!s.active) continue;
      expect(
        overlapsBossCrown(s as unknown as DamageNumberItem, bx, by, br),
        `slot (pending=${s.revealDelayMs > 0}) at (${s.x.toFixed(1)}, ${s.y.toFixed(1)}) still overlapped Boss after setBounds`,
      ).toBe(false);
    }

    // After reveal handoff completes, both active popups remain clear of Boss and each other
    pool.update(60);
    const view = pool.getActiveView();
    expect(view).toHaveLength(2);
    expect(countDamageNumberOverlaps(view)).toBe(0);
    for (const item of view) {
      expect(overlapsBossCrown(item, bx, by, br)).toBe(false);
    }
  });

  it('[R1 P2-1 / P2-3] handles setBossExclusions edge inputs, resizes bossExclBackoffFrames in setConfig, and resets bossExclBackoffFrames in clearCorridorExclusion', () => {
    interface PoolEdgeInternals {
      bossExclCount: number;
      bossExclBackoffFrames: Uint8Array;
    }

    const pool = new DamageNumberPool({ handoffEnabled: false, maxActive: 24 }, 20264213, TOP_66_BOUNDS);
    const internals = pool as unknown as PoolEdgeInternals;

    // 1. count > 4 clamps cleanly to MAX_BOSS_EXCLUSIONS (4)
    pool.setBossExclusions(
      [120, 200, 280, 360, 420, 460],
      [220, 240, 260, 280, 300, 320],
      [44, 44, 44, 44, 44, 44],
      6,
    );
    expect(internals.bossExclCount).toBe(4);

    // 2. count < 0 clears cleanly
    pool.setBossExclusions([270], [240], [44], -2);
    expect(internals.bossExclCount).toBe(0);

    // 3. Mixed NaN / Infinity / radius <= 0 entries skip invalid rows and retain only valid Bosses
    pool.setBossExclusions(
      [Number.NaN, 270, Number.POSITIVE_INFINITY, 350, 180],
      [240, 240, 260, Number.NaN, 260],
      [44, 44, 44, 44, 0],
      5,
    );
    expect(internals.bossExclCount).toBe(1);

    // 4. All-invalid entries or count = NaN clears cleanly
    pool.setBossExclusions([270], [240], [-10], 1);
    expect(internals.bossExclCount).toBe(0);
    pool.setBossExclusion(270, 240, 44);
    expect(internals.bossExclCount).toBe(1);
    pool.setBossExclusions([270], [240], [44], Number.NaN);
    expect(internals.bossExclCount).toBe(0);
    pool.setBossExclusion(Number.NaN, 240, 44);
    expect(internals.bossExclCount).toBe(0);
    pool.setBossExclusion(270, 240, 0);
    expect(internals.bossExclCount).toBe(0);

    // 5. setConfig({ maxActive }) resizes bossExclBackoffFrames cleanly (grow & shrink)
    expect(internals.bossExclBackoffFrames.length).toBe(24);
    pool.setConfig({ maxActive: 48 });
    expect(internals.bossExclBackoffFrames.length).toBe(48);
    pool.setConfig({ maxActive: 16 });
    expect(internals.bossExclBackoffFrames.length).toBe(16);

    // 6. [P2-3] clearCorridorExclusion() resets bossExclBackoffFrames alongside corridor/reloc backoff
    pool.setCorridorExclusion(220, 320, 600);
    internals.bossExclBackoffFrames.fill(9);
    pool.clearCorridorExclusion();
    for (let i = 0; i < internals.bossExclBackoffFrames.length; i += 1) {
      expect(internals.bossExclBackoffFrames[i]).toBe(0);
    }
  });

  it('[R2 P1-1] 4 live Bosses + 20 active popups across 30 frames: colNearBoss broad-phase short-circuits far slots, distant expiry preserves bossExclBackoff, renderWorld collects Bosses once, and Phase 2 callout prunes & deduplicates', () => {
    interface PoolPerfInternals {
      slots: Array<{
        active: boolean;
        revealDelayMs: number;
        ageMs: number;
        lifetimeMs: number;
        x: number;
        y: number;
        boxWidth: number;
        boxHeight: number;
      }>;
      colNearBoss: Uint8Array;
      bossExclBackoffFrames: Uint8Array;
      applyBossCrownBoundsToRect: (...args: unknown[]) => unknown;
      findOverlappingBossExclusion: (...args: unknown[]) => number;
    }

    // 1. Broad-phase colNearBoss short-circuit when all active popups are far from 4 live Bosses
    const farPool = new DamageNumberPool({ handoffEnabled: false, maxActive: 32 }, 20264221, TOP_66_BOUNDS);
    const farInternals = farPool as unknown as PoolPerfInternals;
    expect(farInternals.colNearBoss).toBeInstanceOf(Uint8Array);
    expect(farInternals.colNearBoss.length).toBe(32);
    farPool.setConfig({ maxActive: 40 });
    expect(farInternals.colNearBoss.length).toBe(40);
    farPool.setConfig({ maxActive: 32 });
    expect(farInternals.colNearBoss.length).toBe(32);

    const bossXs = new Float64Array([130, 225, 320, 415]);
    const bossYs = new Float64Array([185, 195, 190, 200]);
    const bossRs = new Float64Array([44, 44, 44, 44]);
    farPool.setBossExclusions(bossXs, bossYs, bossRs, 4);

    // Spawn 10 overlapping popups in the lower road (y=680..720, > 480px below all 4 Bosses!)
    const applySpy = vi.spyOn(farInternals, 'applyBossCrownBoundsToRect');
    const findBossSpy = vi.spyOn(farInternals, 'findOverlappingBossExclusion');
    for (let i = 0; i < 10; i += 1) {
      farPool.spawn({
        x: 220 + (i % 5) * 10,
        y: 690 + Math.floor(i / 5) * 8,
        damage: 45 + i * 5,
        isCrit: false,
        armorMitigated: false,
      });
    }
    // Force collision separation on the far-away cluster
    applySpy.mockClear();
    findBossSpy.mockClear();
    farPool.update(16.67);
    const farView = farPool.getActiveView();
    expect(farView).toHaveLength(10);
    expect(countDamageNumberOverlaps(farView)).toBe(0);
    expect(applySpy.mock.calls.length, 'far-away popups must short-circuit applyBossCrownBoundsToRect in O(1)').toBe(0);
    expect(findBossSpy.mock.calls.length, 'far-away popups must short-circuit evictSlotsFromBossExclusions in O(1)').toBe(0);
    applySpy.mockRestore();
    findBossSpy.mockRestore();

    // 2. Expiring an UNRELATED far-away popup must NOT wipe bossExclBackoffFrames on a distant backed-off slot
    const expiryPool = new DamageNumberPool({ handoffEnabled: false, maxActive: 24, jitterX: 0, jitterY: 0 }, 20264222, TOP_66_BOUNDS);
    const expiryInternals = expiryPool as unknown as PoolPerfInternals;
    expiryPool.setBossExclusion(270, 210, 44);
    expiryPool.spawn({ x: 270, y: 210, damage: 50, isCrit: false, armorMitigated: false }); // slot 0 near Boss (y~140..250)
    expiryPool.spawn({ x: 270, y: 740, damage: 55, isCrit: false, armorMitigated: false }); // slot 1 far away (> 450px away)
    expiryPool.getActiveView();
    expiryInternals.bossExclBackoffFrames[0] = 10;
    // Expire ONLY slot 1 (far away) on next update
    expiryInternals.slots[1]!.ageMs = expiryInternals.slots[1]!.lifetimeMs - 5;
    expiryPool.update(16.67);
    expect(expiryInternals.slots[1]!.active).toBe(false);
    expect(
      expiryInternals.bossExclBackoffFrames[0],
      'unrelated far-away expiration (>140px) must NOT wipe bossExclBackoffFrames on slot 0',
    ).toBe(9);

    // Expiring a NEARBY popup (within 140px) DOES clear bossExclBackoffFrames on slot 0
    const s0 = expiryInternals.slots[0]!;
    expiryPool.spawn({ x: s0.x + 40, y: s0.y, damage: 60, isCrit: false, armorMitigated: false });
    expiryPool.getActiveView();
    const nearIdx = expiryInternals.slots.findIndex((sl, idx) => idx !== 0 && sl.active);
    expect(nearIdx).toBeGreaterThanOrEqual(0);
    expiryInternals.slots[nearIdx]!.x = s0.x + 60;
    expiryInternals.slots[nearIdx]!.y = s0.y + 20;
    expiryInternals.bossExclBackoffFrames[0] = 9;
    expiryInternals.slots[nearIdx]!.ageMs = expiryInternals.slots[nearIdx]!.lifetimeMs - 5;
    expiryPool.update(16.67);
    expect(
      expiryInternals.bossExclBackoffFrames[0],
      'nearby expiration (<=140px) must clear bossExclBackoffFrames on slot 0',
    ).toBe(0);

    // 3. Stress loop: 4 live Bosses + 20 active popups across 30 frames with periodic expirations (0 overlaps, 0 Boss overlaps, 0 GC)
    const stressPool = new DamageNumberPool({ handoffEnabled: false, maxActive: 32 }, 20264223, TOP_66_BOUNDS);
    stressPool.setBossExclusions(bossXs, bossYs, bossRs, 4);
    for (let i = 0; i < 20; i += 1) {
      const near = i < 10;
      stressPool.spawn({
        x: near ? 120 + (i % 5) * 72 : 120 + (i % 5) * 72,
        y: near ? 200 + Math.floor(i / 5) * 40 : 620 + Math.floor((i - 10) / 5) * 48,
        damage: 40 + i * 9,
        isCrit: i % 5 === 0,
        armorMitigated: i % 3 === 1,
      });
    }
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const t0 = performance.now();
    for (let f = 0; f < 30; f += 1) {
      if (f % 5 === 0) {
        stressPool.spawn({
          x: 130 + ((f * 37) % 280),
          y: f % 10 === 0 ? 195 : 660,
          damage: 75 + f * 3,
          isCrit: f % 15 === 0,
          armorMitigated: false,
        });
      }
      stressPool.update(33.34);
      const view = stressPool.getActiveView();
      expect(countDamageNumberOverlaps(view), `frame ${f} popup overlaps`).toBe(0);
      for (const item of view) {
        for (let b = 0; b < 4; b += 1) {
          expect(
            overlapsBossCrown(item, bossXs[b]!, bossYs[b]!, bossRs[b]!),
            `frame ${f} popup "${item.text}" overlapped Boss ${b}`,
          ).toBe(false);
        }
      }
    }
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs, '30 frames x 4 Bosses x 20 popups must complete well within budget').toBeLessThan(250);
    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);
    filterSpy.mockRestore();
    mapSpy.mockRestore();
    sliceSpy.mockRestore();
    sortSpy.mockRestore();

    // 4. Scene renderWorld collects living Boss exclusions ONLY ONCE (not twice via sync + relocate),
    //    and Phase 2 callout relocation prunes by dxSq >= bestDistSq & skips duplicate clamped X/Y!
    const { s } = createSceneHarness();
    const b0 = makeBossAsher({ id: 9201, x: 110, y: 210, radius: 32 });
    const b1 = makeBossAsher({ id: 9202, x: 120, y: 215, radius: 32 });
    const b2 = makeBossAsher({ id: 9203, x: 420, y: 210, radius: 32 });
    const b3 = makeBossAsher({ id: 9204, x: 430, y: 215, radius: 32 });
    s.sim.ashers = [b0, b1, b2, b3];
    s.sweepCalloutLabel.setText('扫倒 ×9');
    s.sweepCalloutLabel.setPosition(270, 260);
    s.sweepCalloutLabel.setVisible(true);
    s.sweepCalloutTimerMs = 600;

    const collectSpy = vi.spyOn(
      s as unknown as { collectLivingBossExclusions: (alpha: number) => number },
      'collectLivingBossExclusions',
    );
    s.renderWorld(0.5);
    expect(
      collectSpy.mock.calls.length,
      'renderWorld() must reuse collected Boss exclusions instead of scanning sim.ashers twice',
    ).toBe(1);
    collectSpy.mockRestore();

    // Phase 2 pruning + clamped duplicate X/Y dedup: saturate vertical column at x=120 so Phase 1 fails
    // and Phase 2 runs with 4 edge-clamped Bosses.
    const blockers: DamageNumberItem[] = [];
    for (let y = 150; y <= 760; y += 34) {
      blockers.push({
        id: 500 + y,
        text: '88',
        damage: 88,
        x: 120,
        y,
        tier: 'normal',
        fontSizePx: 18,
        color: '#ffffff',
        strokeColor: '#000000',
        scale: 1,
        alpha: 1,
        ageMs: 50,
        lifetimeMs: 600,
        targetId: null,
        originX: 120,
        originY: y,
        comboIndex: 0,
        boxWidth: 64,
        boxHeight: 28,
        tiltRad: 0,
        slashAlpha: 0,
      });
    }
    s.sweepCalloutLabel.setPosition(120, 380);
    s.sweepCalloutLabel.setVisible(true);
    s.sweepCalloutTimerMs = 600;
    const popupOvSpy = vi.spyOn(
      s as unknown as {
        countSweepCalloutPopupOverlaps: (
          cx: number,
          cy: number,
          popups: readonly DamageNumberItem[],
          halfW?: number,
        ) => number;
      },
      'countSweepCalloutPopupOverlaps',
    );
    s.relocateSweepCalloutFromPopups(blockers);
    const halfW = s.getSweepCalloutHalfW();
    expect(countCalloutPopupOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, halfW, blockers)).toBe(0);
    for (const b of [b0, b1, b2, b3]) {
      expect(overlapsCalloutBoss(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, halfW, b.x, b.y, computeBossVisualRadius(b.radius))).toBe(false);
    }
    // Unpruned Phase 1 (1 + 8 + 8 = 17) + Phase 2 (18 * 21 = 378) = 395 calls; pruned + deduped must stay << 160!
    expect(
      popupOvSpy.mock.calls.length,
      `Phase 2 pruning & clamped candX/candY dedup must avoid brute-force 395 checks (got ${popupOvSpy.mock.calls.length})`,
    ).toBeLessThan(160);
    popupOvSpy.mockRestore();
    s.events.emit('shutdown');
  });

  it('[R2 P1-2] mixed Boss+mob aggregated popup leaves ZERO stale ghost Boss exclusion box after Boss moves 120px away or dies (clearBossExclusions)', () => {
    interface GhostPoolInternals {
      slots: Array<{
        active: boolean;
        x: number;
        y: number;
        startX: number;
        startY: number;
        sepOffsetX: number;
        sepOffsetY: number;
        risePx: number;
        ageMs: number;
        targetId: string | null;
        hasEntityAnchor: boolean;
        entityRadius: number;
        lastTargetX: number;
        lastTargetY: number;
        boxWidth: number;
        boxHeight: number;
      }>;
      applyBossCrownBoundsToRect: (
        slot: unknown,
        baseRect: { minX: number; maxX: number; minY: number; maxY: number } | null,
        out: { minX: number; maxX: number; minY: number; maxY: number },
      ) => { minX: number; maxX: number; minY: number; maxY: number } | null;
    }

    const agg = new DenseDamageAggregator({ maxEmitPerFlush: 1 });
    const pool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20264224, TOP_66_BOUNDS);
    const bx = 270;
    const by = 260;
    const br = 44;
    pool.setBossExclusion(bx, by, br);

    // Mixed Boss + mob burst aggregates into a single normal popup with targetId=undefined & retained Boss anchor
    const batch = agg.aggregateBatch(
      [
        { x: bx, y: by, damage: 50, isCrit: false, armorMitigated: false, targetId: 'boss-ghost', entityX: bx, entityY: by, entityRadius: br },
        { x: bx + 8, y: by + 6, damage: 22, isCrit: false, armorMitigated: false, targetId: 'mob-1', entityX: bx + 8, entityY: by + 6, entityRadius: 12 },
        { x: bx - 8, y: by - 4, damage: 20, isCrit: false, armorMitigated: false, targetId: 'mob-2', entityX: bx - 8, entityY: by - 4, entityRadius: 12 },
        { x: bx + 4, y: by - 6, damage: 18, isCrit: false, armorMitigated: false, targetId: 'mob-3', entityX: bx + 4, entityY: by - 6, entityRadius: 12 },
      ],
      0,
    );
    expect(batch).toHaveLength(1);
    expect(batch[0]!.targetId).toBeUndefined();
    expect(batch[0]!.entityRadius).toBe(br);

    pool.spawnBatch(batch);
    const internals = pool as unknown as GhostPoolInternals;
    const slot = internals.slots.find((s) => s.active)!;
    expect(slot.targetId).toBeNull();
    expect(slot.entityRadius).toBe(br);

    // Case 1: Boss moves 170px downward away from spawn-tick (270, 260) -> (270, 430).
    // Place the mixed popup just below the OLD spawn-tick Boss bottom edge (260 + 1.38*44 + halfH = ~335)
    // so rising upward passes cleanly through the now-empty old (270, 260) region!
    pool.setBossExclusion(bx, by + 170, br);
    const oldBotY = by + br * BOSS_BODY_BOTTOM_RATIO + slot.boxHeight * 0.5 + 1;
    slot.x = bx;
    slot.startX = bx;
    slot.sepOffsetX = 0;
    slot.y = oldBotY;
    slot.startY = oldBotY;
    slot.sepOffsetY = 0;
    slot.ageMs = 0;
    slot.risePx = 36;

    const baseRect = { minX: 80, maxX: 460, minY: 90, maxY: 790 };
    const outRect = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
    const bounded = internals.applyBossCrownBoundsToRect(slot, baseRect, outRect);
    expect(
      bounded!.minY,
      'after Boss moves 140px away, applyBossCrownBoundsToRect must NOT clamp minY at stale spawn-tick ghost Boss bottom edge',
    ).toBe(baseRect.minY);

    pool.update(80);
    expect(
      slot.y,
      'mixed popup must rise freely through empty space where Boss used to be instead of getting pinned by a ghost Boss box',
    ).toBeLessThan(oldBotY - 8);

    // Case 2: Boss dies (clearBossExclusions) -> STILL zero ghost Boss box!
    pool.clearBossExclusions();
    slot.x = bx;
    slot.startX = bx;
    slot.sepOffsetX = 0;
    slot.y = oldBotY;
    slot.startY = oldBotY;
    slot.sepOffsetY = 0;
    slot.ageMs = 0;
    slot.risePx = 36;

    const boundedAfterDeath = internals.applyBossCrownBoundsToRect(slot, baseRect, outRect);
    expect(
      boundedAfterDeath!.minY,
      'after clearBossExclusions() (Boss death), applyBossCrownBoundsToRect must NOT enforce a ghost Boss box',
    ).toBe(baseRect.minY);

    pool.update(80);
    expect(
      slot.y,
      'after Boss death, mixed popup must rise freely through old Boss coordinates',
    ).toBeLessThan(oldBotY - 8);
  });

  it('[R2 P1-3] moving Boss encroachment in update() uses real prevBossExcl, dual-Boss hold never overwrites earlier Boss, and between-Boss alignDriftAwayFromBoss zeroes driftVx', () => {
    interface P13Internals {
      slots: Array<{
        active: boolean;
        x: number;
        y: number;
        startX: number;
        startY: number;
        sepOffsetX: number;
        sepOffsetY: number;
        risePx: number;
        driftVx: number;
        ageMs: number;
        lifetimeMs: number;
        boxWidth: number;
        boxHeight: number;
      }>;
      collisionsDirty: boolean;
      alignDriftAwayFromBoss: (slot: unknown) => void;
    }

    // Part A: Moving Boss lunges UP onto an existing overhead popup -> update() uses real prevBossExclY (280 -> 240)
    // and holds the popup strictly ABOVE the lunging Boss BEFORE resolveActiveCollisions even runs!
    const movePool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20264225, TOP_66_BOUNDS);
    const moveInternals = movePool as unknown as P13Internals;
    movePool.setBossExclusion(270, 280, 44);
    movePool.spawn({ x: 270, y: 215, damage: 42, isCrit: false, armorMitigated: false });
    movePool.getActiveView();
    const moveSlot = moveInternals.slots.find((s) => s.active)!;
    // Confirm popup is cleanly above Boss (270, 280, crownY=236)
    expect(moveSlot.y + moveSlot.boxHeight * 0.5).toBeLessThanOrEqual(280 - 44);

    // Boss lunges UP by 40px (280 -> 240, new crownY = 196) directly over the popup!
    movePool.setBossExclusion(270, 240, 44);
    movePool.update(16.67);
    // Immediately after update() (before getActiveView eviction), holdSlotOutsideBossBox must have held moveSlot above new crownY=196!
    expect(
      overlapsBossCrown(moveSlot as unknown as DamageNumberItem, 270, 240, 44),
      `update() with real prevBossExclY must hold overhead popup clear of lunging Boss (slot.y=${moveSlot.y.toFixed(1)}, halfH=${(moveSlot.boxHeight * 0.5).toFixed(1)}, newCrownY=196)`,
    ).toBe(false);

    // Part B: Dual-Boss pinch in update(): Boss 0 above & Boss 1 below close in simultaneously on a popup between them.
    // Holding outside Boss 1 must NOT silently overwrite Boss 0's hold and push the popup deep into Boss 0;
    // it must revert to (prevX, prevY), mark collisionsDirty=true, and evict to a joint-clear pocket!
    const pinchPool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20264226, TOP_66_BOUNDS);
    const pinchInternals = pinchPool as unknown as P13Internals;
    pinchPool.setBossExclusions(
      new Float64Array([270, 270]),
      new Float64Array([220, 357]),
      new Float64Array([44, 44]),
      2,
    );
    pinchPool.spawn({ x: 270, y: 297, damage: 48, isCrit: false, armorMitigated: false });
    pinchPool.getActiveView();
    const pinchSlot = pinchInternals.slots.find((s) => s.active)!;
    // Place popup right in the narrow clear band between Boss 0 bottom (220+60.72=280.72) and Boss 1 top (357-44=313)
    const midY = 297;
    pinchSlot.x = 270;
    pinchSlot.startX = 270;
    pinchSlot.sepOffsetX = 0;
    pinchSlot.y = midY;
    pinchSlot.startY = midY;
    pinchSlot.sepOffsetY = 0;
    pinchSlot.risePx = 0;
    pinchSlot.driftVx = 0;
    pinchSlot.ageMs = 100;

    // Both Bosses converge by 14px (Boss 0: 220->234 bottom=294.72, Boss 1: 357->343 top=299):
    // Boss 0 pushes popup DOWN into Boss 1 (y~309), then Boss 1 pushes popup UP BACK into Boss 0 (y~284)!
    pinchPool.setBossExclusions(
      new Float64Array([270, 270]),
      new Float64Array([234, 343]),
      new Float64Array([44, 44]),
      2,
    );
    pinchPool.update(16.67);
    expect(
      pinchSlot.y,
      'when Boss 1 hold pushes slot back into Boss 0, update() must revert to prevY (297) instead of silently overwriting into Boss 0',
    ).toBeCloseTo(midY, 4);
    expect(pinchInternals.collisionsDirty).toBe(true);

    const pinchView = pinchPool.getActiveView();
    expect(pinchView).toHaveLength(1);
    expect(overlapsBossCrown(pinchView[0]!, 270, 234, 44)).toBe(false);
    expect(overlapsBossCrown(pinchView[0]!, 270, 343, 44)).toBe(false);

    // Part C: Between two side-by-side Bosses, alignDriftAwayFromBoss zeroes driftVx (preserving x) instead of flipping into Boss 2!
    const driftPool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20264227, TOP_66_BOUNDS);
    const driftInternals = driftPool as unknown as P13Internals;
    driftPool.setBossExclusions(
      new Float64Array([165, 375]),
      new Float64Array([260, 260]),
      new Float64Array([44, 44]),
      2,
    );
    driftPool.spawn({ x: 270, y: 260, damage: 64, isCrit: false, armorMitigated: false });
    driftPool.getActiveView();
    const driftSlot = driftInternals.slots.find((s) => s.active)!;
    driftSlot.x = 270;
    driftSlot.startX = 270;
    driftSlot.sepOffsetX = 0;
    driftSlot.y = 260;
    driftSlot.driftVx = -8;
    driftSlot.ageMs = 200;
    const progress = driftSlot.ageMs / driftSlot.lifetimeMs;
    const easedRise = 1 - Math.pow(1 - progress, 4);
    const expectedPrevDrift = -8 * (driftSlot.lifetimeMs / 1000) * 0.45 * easedRise;

    driftInternals.alignDriftAwayFromBoss(driftSlot);
    expect(
      driftSlot.driftVx,
      'popup sandwiched between two side-by-side Bosses must zero driftVx instead of flipping into Boss 2',
    ).toBe(0);
    expect(driftSlot.sepOffsetX).toBeCloseTo(expectedPrevDrift, 4);
  });

  it('[R2 P2-2] NaN / Infinity worldX or worldY in showBossCounterplayCallout & relocateSweepCalloutFromPopups sanitize cleanly inside road bounds', () => {
    const { s } = createSceneHarness();
    const boss = makeBossAsher({ id: 9299, x: 270, y: 320, radius: 32 });
    const bossVisR = computeBossVisualRadius(boss.radius);
    s.sim.ashers = [boss];

    s.showBossCounterplayCallout('冲锋打断!', Number.NaN, Number.NaN, '#fde047', 780, 'interrupt');
    expect(Number.isFinite(s.sweepCalloutLabel.x), 'callout x must remain finite on NaN worldX').toBe(true);
    expect(Number.isFinite(s.sweepCalloutLabel.y), 'callout y must remain finite on NaN worldY').toBe(true);
    const halfW = s.getSweepCalloutHalfW();
    expect(s.sweepCalloutLabel.x - halfW).toBeGreaterThanOrEqual(ROAD_LEFT);
    expect(s.sweepCalloutLabel.x + halfW).toBeLessThanOrEqual(ROAD_RIGHT);
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(148);
    expect(s.sweepCalloutLabel.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - 22);
    expect(overlapsCalloutBoss(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, halfW, boss.x, boss.y, bossVisR)).toBe(false);

    // Direct poisoned label coords passed into relocateSweepCalloutFromPopups must also recover cleanly
    s.sweepCalloutLabel.setPosition(Number.NaN, Number.POSITIVE_INFINITY);
    s.sweepCalloutLabel.setVisible(true);
    s.sweepCalloutTimerMs = 500;
    s.relocateSweepCalloutFromPopups([]);
    expect(Number.isFinite(s.sweepCalloutLabel.x), 'relocated x must recover from NaN').toBe(true);
    expect(Number.isFinite(s.sweepCalloutLabel.y), 'relocated y must recover from Infinity').toBe(true);
    expect(s.sweepCalloutLabel.x - halfW).toBeGreaterThanOrEqual(ROAD_LEFT);
    expect(s.sweepCalloutLabel.x + halfW).toBeLessThanOrEqual(ROAD_RIGHT);
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(148);
    expect(s.sweepCalloutLabel.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - 22);

    s.events.emit('shutdown');
  });

  it('[R3 P1-B1/P1-B2/P1-B3/P2-B4/P2-B5] closes dead-Boss targetId ghost box, global-closest prevBossExcl matching, wide-plate colNearBoss bypass, interpolated Boss tolerance, and non-combat callout fallback', () => {
    interface R3Internals {
      slots: Array<{
        active: boolean;
        x: number;
        y: number;
        startX: number;
        startY: number;
        sepOffsetX: number;
        sepOffsetY: number;
        boxWidth: number;
        boxHeight: number;
        lastTargetX: number;
        lastTargetY: number;
        entityRadius: number;
        targetId: string | null;
        hasEntityAnchor: boolean;
      }>;
      bossExclManaged: boolean;
      bossExclCount: number;
      prevBossExclX: Float64Array;
      prevBossExclY: Float64Array;
      colNearBoss: Uint8Array;
      hasLiveOwnBossAnchor: (slot: unknown) => boolean;
      applyBossCrownBoundsToRect: (slot: unknown, base: unknown, out: { minX: number; maxX: number; minY: number; maxY: number }) => { minX: number; maxX: number; minY: number; maxY: number } | null;
    }

    // 1. [P1-B1] Dead Boss killing-blow popup with targetId !== null must NOT keep a ghost Boss exclusion box after clearBossExclusions()
    const deadPool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20264301, TOP_66_BOUNDS);
    const deadInternals = deadPool as unknown as R3Internals;
    deadPool.setBossExclusion(270, 260, 44);
    deadPool.spawn({
      x: 270,
      y: 318,
      damage: 999,
      isCrit: true,
      armorMitigated: false,
      targetId: 'boss-dead-1',
      entityX: 270,
      entityY: 260,
      entityRadius: 44,
    });
    deadPool.getActiveView();
    const deadSlot = deadInternals.slots.find((s) => s.active)!;
    // Boss dies -> clearBossExclusions() declares 0 living Bosses; syncTargetPositions sees null lookup
    deadPool.clearBossExclusions();
    deadPool.syncTargetPositions(() => null);
    expect(deadInternals.hasLiveOwnBossAnchor(deadSlot), 'P1-B1: dead Boss targetId popup must not keep live own Boss anchor once bossExclManaged=true').toBe(false);
    const outRect = { minX: 50, maxX: 490, minY: 66, maxY: 820 };
    const constrained = deadInternals.applyBossCrownBoundsToRect(deadSlot, null, outRect);
    expect(constrained, 'P1-B1: dead Boss ghost box must not constrain rect after clearBossExclusions').toBeNull();

    // 2. [P1-B2] setBossExclusions global-closest 1-to-1 matching: newly spawned Boss 1 within 160px of Boss 0 must NOT steal Boss 0's prevBossExclY!
    // Check BOTH array orderings: [Boss0, NewBoss1] AND [NewBoss1, Boss0]!
    for (const reversed of [false, true]) {
      const matchPool = new DamageNumberPool({ handoffEnabled: false }, 20264302, TOP_66_BOUNDS);
      const matchInternals = matchPool as unknown as R3Internals;
      matchPool.setBossExclusions(new Float64Array([270]), new Float64Array([260]), new Float64Array([44]), 1);
      matchPool.update(16.67);
      const nextXs = new Float64Array(reversed ? [270, 270] : [270, 270]);
      const nextYs = new Float64Array(reversed ? [350, 260] : [260, 350]);
      const nextRs = new Float64Array([44, 44]);
      matchPool.setBossExclusions(nextXs, nextYs, nextRs, 2);
      const newIdx = reversed ? 0 : 1;
      const oldIdx = reversed ? 1 : 0;
      expect(
        matchInternals.prevBossExclY[oldIdx],
        `P1-B2 (reversed=${reversed}): existing Boss 0 retains prevBossExclY=260`,
      ).toBe(260);
      expect(
        matchInternals.prevBossExclY[newIdx],
        `P1-B2 (reversed=${reversed}): newly spawned Boss 1 must initialize prevBossExclY=350 (NOT steal 260 from Boss 0!)`,
      ).toBe(350);
    }

    // 3. [P1-B3] Wide plates (boxWidth > 125) pushed > 240px upward by a packed lower stack must NEVER bypass colNearBoss into a Boss crown
    const widePool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0, maxActive: 32 }, 20264303, TOP_66_BOUNDS);
    const wideInternals = widePool as unknown as R3Internals;
    const wbx = 270;
    const wby = 200;
    const wbr = 44;
    widePool.setBossExclusion(wbx, wby, wbr);
    // Spawn a wide crit plate (boxWidth > 125) at y = 515 (dy = 315 > 20 + 44 + 0.5 + 240 = 304.5 -> old colNearBoss was 0!)
    widePool.spawn({
      x: 270,
      y: 515,
      damage: 8888,
      isCrit: true,
      armorMitigated: false,
    });
    // Pack dense wide crit plates beneath it to drive strong upward separation without saturating the entire highway
    for (let i = 0; i < 6; i += 1) {
      widePool.spawn({
        x: 270,
        y: 518 + i * 2,
        damage: 1200 + i,
        isCrit: true,
        armorMitigated: false,
      });
    }
    // Force actual overlapping positions on the stacked wide plates so resolveActiveCollisions() genuinely runs separatePairX/Y!
    for (let i = 0; i < 7; i += 1) {
      const sl = wideInternals.slots[i]!;
      sl.x = 270;
      sl.y = 515 + i * 2;
      sl.startX = 270;
      sl.startY = 515 + i * 2;
      sl.sepOffsetX = 0;
      sl.sepOffsetY = 0;
    }
    widePool.update(16);
    const wideView = widePool.getActiveView();
    expect(wideView.length).toBe(7);
    expect(countDamageNumberOverlaps(wideView)).toBe(0);
    for (const item of wideView) {
      expect(item.boxWidth).toBeGreaterThan(125);
      expect(
        overlapsBossCrown(item, wbx, wby, wbr),
        `P1-B3: wide plate "${item.text}" (w=${item.boxWidth}) at (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must never be pushed onto Boss crown`,
      ).toBe(false);
    }
    // Directly confirm colNearBoss marks wide plates active when bossExclCount > 0 even when starting > 300px away
    expect(wideInternals.colNearBoss[0], 'P1-B3: wide plate must have colNearBoss=1 when bossExclCount > 0').toBe(1);

    // 4. [P2-B4] Fast-moving interpolated Boss (>1px delta between sim lastTargetY and interpolated bossExclY) must NOT enforce a duplicate stale sim box
    const interpPool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20264305, TOP_66_BOUNDS);
    const interpInternals = interpPool as unknown as R3Internals;
    interpPool.setBossExclusion(270, 260, 44);
    interpPool.spawn({
      x: 270,
      y: 316,
      damage: 420,
      isCrit: false,
      armorMitigated: false,
      targetId: 'boss-fast',
      entityX: 270,
      entityY: 260,
      entityRadius: 44,
    });
    interpPool.getActiveView();
    const interpSlot = interpInternals.slots.find((s) => s.active)!;
    // Live interpolated Boss moves 6px downward to y=266 while sim lastTargetY is still 260
    interpPool.setBossExclusion(270, 266, 44);
    expect(interpInternals.hasLiveOwnBossAnchor(interpSlot), 'P2-B4: managed Boss exclusion is single source of truth (no stale sim-tick double box)').toBe(false);

    // 5. [P2-B5] Non-combat renderWorld phase must NOT suppress sweepCallout Boss avoidance by passing precomputedBossCount=0
    const { s } = createSceneHarness();
    try {
      const boss = makeBossAsher({ id: 9301, x: 270, y: 320, radius: 32 });
      const bossVisR = computeBossVisualRadius(boss.radius);
      s.sim.ashers = [boss];
      s.sim.phase = 'upgrade';
      s.sweepCalloutLabel.setPosition(270, 320); // directly over Boss
      s.sweepCalloutLabel.setVisible(true);
      s.sweepCalloutTimerMs = 500;
      s.renderWorld(1);
      const halfW = s.getSweepCalloutHalfW();
      expect(
        overlapsCalloutBoss(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, halfW, boss.x, boss.y, bossVisR),
        'P2-B5: renderWorld outside combat/intermission must still avoid Boss instead of passing precomputedBossCount=0',
      ).toBe(false);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[Audit #2 P1 · 16808 Visual Catch] Boss exclusion & sweepCalloutLabel clear Breachfang lower jaw (1.15r), molten pincer fangs (1.38r), and front cyan shield arc (1.08r + 10.1px)', () => {
    const bx = 270;
    const by = 280;
    const br = 44; // Breachfang / Warden visual radius
    const pool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20264401, TOP_66_BOUNDS);
    pool.setBossExclusion(bx, by, br);

    // 1. Reproduce Tide 15 live captures: unanchored / escort-mob popups spawned directly over Breachfang lower jaw (0.95r),
    // front cyan shield arc (1.18r, outer edge 1.08*44+10.1=57.62px), and molten fang tips (1.34r, tip 1.38*44=60.72px)
    const jawSpawns = [
      { label: 'lower-jaw-center (66)', x: bx, y: by + br * 0.95, dmg: 66, crit: false },
      { label: 'shield-arc-center', x: bx, y: by + br * 1.18, dmg: 185, crit: false },
      { label: 'fang-tip-right (321)', x: bx + br * 0.48, y: by + br * 1.34, dmg: 321, crit: true },
      { label: 'fang-tip-left', x: bx - br * 0.52, y: by + br * 1.3, dmg: 240, crit: false },
      { label: 'rising-below-fangs', x: bx, y: by + br * 1.38 + 20, dmg: 99, crit: false },
    ];
    for (const sp of jawSpawns) {
      pool.spawn({
        x: sp.x,
        y: sp.y,
        damage: sp.dmg,
        isCrit: sp.crit,
        armorMitigated: false,
      });
    }

    // Track across spawn + 10 frames of upward rise (including rising-below-fangs approaching the shield arc from below!)
    for (let step = 0; step < 10; step += 1) {
      if (step > 0) {
        pool.update(32);
      }
      const view = pool.getActiveView();
      expect(view.length).toBe(jawSpawns.length);
      expect(countDamageNumberOverlaps(view)).toBe(0);
      for (const item of view) {
        expect(
          overlapsBossCrown(item, bx, by, br),
          `step=${step}: popup "${item.text}" at (${item.x.toFixed(1)}, ${item.y.toFixed(1)}, h=${item.boxHeight}) overlapped Boss lower jaw / shield arc / fangs (bot=${(by + br * BOSS_BODY_BOTTOM_RATIO).toFixed(1)})`,
        ).toBe(false);
      }
    }

    // 2. Boss pinned near TOP_140_BOUNDS so below-feet dodge pocket is used -> must clear 1.38*r + BELOW_FEET_GAP_Y!
    const topPool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20264402, TOP_140_BOUNDS);
    const topBossY = 148;
    topPool.setBossExclusion(270, topBossY, br);
    // Block left & right shoulders so dodge picks below-feet
    topPool.spawn({ x: 270 - 110, y: 162, damage: 400, isCrit: true, armorMitigated: false });
    topPool.spawn({ x: 270 + 110, y: 162, damage: 410, isCrit: true, armorMitigated: false });
    topPool.spawn({ x: 270 - 110, y: 205, damage: 420, isCrit: true, armorMitigated: false });
    topPool.spawn({ x: 270 + 110, y: 205, damage: 430, isCrit: true, armorMitigated: false });
    topPool.spawn({
      x: 270,
      y: topBossY - 6,
      damage: 88,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: topBossY,
      entityRadius: br,
    });
    const topView = topPool.getActiveView();
    for (const item of topView) {
      expect(
        overlapsBossCrown(item, 270, topBossY, br),
        `top-pinned Boss popup "${item.text}" at (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must clear 1.38*r jaw/shield`,
      ).toBe(false);
    }

    // 3. [R1 P1] reclampRevealedSlotsToRoadBounds below-feet risePx clamp MUST use BOSS_BODY_BOTTOM_RATIO (1.38*r), not 0.72*r!
    // Armored popup (risePx=30) reclamped below a top-pinned r=44 Boss (belowY=ey+halfH+64.72) must clamp risePx <= BELOW_FEET_MAX_RISE_PX (2)
    // so it NEVER rises 30px back into the Boss lower jaw / shield arc / molten fangs!
    const narrowStartBounds: RenderRoadBounds = { left: 195, right: 345, top: 40, bottom: 820, orientation: 'vertical' };
    const narrowLiftedBounds: RenderRoadBounds = { left: 195, right: 345, top: 140, bottom: 820, orientation: 'vertical' };
    const reclampPool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20264403, narrowStartBounds);
    const reclampBossY = 148;
    reclampPool.setBossExclusion(270, reclampBossY, br);
    const armoredTarget = reclampPool.spawn({
      x: 270,
      y: reclampBossY - 6,
      damage: 55,
      isCrit: false,
      armorMitigated: true,
      targetId: 'boss-reclamp-below',
      entityX: 270,
      entityY: reclampBossY,
      entityRadius: br,
    });
    reclampPool.getActiveView();
    // Lift top bound 66 -> 140 inside narrow flanks -> forces reclampRevealedSlotsToRoadBounds onto below-feet row 3!
    reclampPool.setBounds(narrowLiftedBounds);
    const reclampInternals = reclampPool as unknown as {
      slots: Array<{ active: boolean; id: number; risePx: number; y: number }>;
    };
    const armoredSlot = reclampInternals.slots.find((sl) => sl.active && sl.id === armoredTarget.id)!;
    expect(armoredSlot.y, 'R1 P1: reclamped armored popup lands below Boss 1.38*r jaw/shield').toBeGreaterThan(
      reclampBossY + br * BOSS_BODY_BOTTOM_RATIO,
    );
    expect(
      armoredSlot.risePx,
      'R1 P1: reclampRevealedSlotsToRoadBounds must clamp below-Boss armored risePx to <= 2 (BELOW_FEET_MAX_RISE_PX)',
    ).toBeLessThanOrEqual(2);
    for (let f = 0; f < 10; f += 1) {
      reclampPool.update(32);
      const live = reclampPool.getActiveView().find((it) => it.id === armoredTarget.id)!;
      expect(overlapsBossCrown(live, 270, reclampBossY, br)).toBe(false);
    }

    // 4. sweepCalloutLabel dropped below a top-pinned Boss must clear 1.38*r lower fangs & cyan shield arc too
    const { s } = createSceneHarness();
    try {
      const topBoss = makeBossAsher({ id: 9401, x: 270, y: 118, radius: 32 });
      const bossVisR = computeBossVisualRadius(topBoss.radius);
      s.sim.ashers = [topBoss];
      s.sim.phase = 'combat';
      s.showBossCounterplayCallout('破盾反击', 270, topBoss.y + bossVisR * 1.15, '#fde047', 780, 'interrupt');
      const halfW = s.getSweepCalloutHalfW();
      expect(
        overlapsCalloutBoss(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, halfW, topBoss.x, topBoss.y, bossVisR),
        `sweepCalloutLabel at (${s.sweepCalloutLabel.x.toFixed(1)}, ${s.sweepCalloutLabel.y.toFixed(1)}) must clear Boss 1.38*r jaw/shield`,
      ).toBe(false);
    } finally {
      s.events.emit('shutdown');
    }
  });
});
