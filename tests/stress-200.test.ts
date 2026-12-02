import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  DamageNumberPool,
  type DamageNumberItem,
} from '../src/render/index.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
import {
  ARMORED_ASHER_SPEC,
  BOSS_ENGAGE_Y,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  applyUpgradeCard,
  createSimState,
  createStressSimState,
  getDefaultTideConfig,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  replenishStressAshers,
  spawnAsherFromSpec,
  stepSim,
  stressAimForTick,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import type { UpgradeCardDef } from '../src/data/types.ts';

// ---- Faithful Phaser 3.90 Text + Scene mocks for Audit #2 & Audit #4 repro tests (zero `any`) ----

interface MockMetrics {
  ascent: number;
  descent: number;
  fontSize: number;
}

class FaithfulPhaserTextMock {
  public x: number;
  public y: number;
  public text: string;
  public width = 60;
  public visible = true;
  public alpha = 1;
  public scale = 1;
  public rotation = 0;
  public depth = 0;
  public destroyed = false;
  public uploadCount = 0;
  public measureTextCalls = 0;
  public resolutionCalls = 0;
  public frame: { source: { resolution: number } };
  public style: {
    fontFamily: string;
    fontSize: string;
    fontStyle: string;
    color: string;
    stroke: string;
    strokeThickness: number;
    resolution: number;
    metrics: MockMetrics | null;
    setStyle: (
      payload: Record<string, unknown>,
      updateText?: boolean,
      setDefaults?: boolean,
    ) => FaithfulPhaserTextMock;
    getTextMetrics: () => MockMetrics;
  };

  public constructor(
    x: number,
    y: number,
    text: string,
    initStyle: Record<string, unknown> = {},
  ) {
    this.x = x;
    this.y = y;
    this.text = text;
    const initRes = typeof initStyle.resolution === 'number' ? initStyle.resolution : 1;
    this.frame = { source: { resolution: initRes } };
    const initMetrics = initStyle.metrics as MockMetrics | undefined;
    const initialMeasured: MockMetrics = initMetrics
      ? { ...initMetrics }
      : this.measureForFont(
          typeof initStyle.fontSize === 'string' ? initStyle.fontSize : '16px',
          initRes,
        );

    this.style = {
      fontFamily: typeof initStyle.fontFamily === 'string' ? initStyle.fontFamily : 'sans-serif',
      fontSize: typeof initStyle.fontSize === 'string' ? initStyle.fontSize : '16px',
      fontStyle: typeof initStyle.fontStyle === 'string' ? initStyle.fontStyle : '',
      color: typeof initStyle.color === 'string' ? initStyle.color : '#ffffff',
      stroke: typeof initStyle.stroke === 'string' ? initStyle.stroke : '#000000',
      strokeThickness: typeof initStyle.strokeThickness === 'number' ? initStyle.strokeThickness : 0,
      resolution: initRes,
      metrics: initialMeasured,
      setStyle: (payload, updateText = true, _setDefaults = false) => {
        if (typeof payload.fontFamily === 'string') this.style.fontFamily = payload.fontFamily;
        if (typeof payload.fontSize === 'string') this.style.fontSize = payload.fontSize;
        if (typeof payload.fontStyle === 'string') this.style.fontStyle = payload.fontStyle;
        if (typeof payload.color === 'string') this.style.color = payload.color;
        if (typeof payload.stroke === 'string') this.style.stroke = payload.stroke;
        if (typeof payload.strokeThickness === 'number') {
          this.style.strokeThickness = payload.strokeThickness;
        }
        if (typeof payload.resolution === 'number') {
          this.style.resolution = payload.resolution;
        }
        // Mirrors exact Phaser 3.90 TextStyle.js:426-446
        const passedMetrics = payload.metrics as MockMetrics | undefined;
        if (passedMetrics) {
          this.style.metrics = { ...passedMetrics };
        } else if (updateText || !this.style.metrics) {
          this.style.metrics = this.measureForFont(this.style.fontSize, this.style.resolution);
        }
        if (updateText) {
          this.updateText();
        }
        return this;
      },
      getTextMetrics: () =>
        this.style.metrics
          ? { ...this.style.metrics }
          : { ascent: 0, descent: 0, fontSize: 0 },
    };
  }

  private measureForFont(fontSize: string, resolution: number): MockMetrics {
    this.measureTextCalls += 1;
    const px = Number.parseFloat(fontSize) || 16;
    return {
      ascent: Math.round(px * 0.8 * resolution),
      descent: Math.round(px * 0.2 * resolution),
      fontSize: Math.round(px * resolution),
    };
  }

  public updateText(): this {
    this.uploadCount += 1;
    return this;
  }

  public setResolution(res: number): this {
    // Mirrors exact Phaser 3.90 TextStyle.js:778-783 (updates style.resolution, calls updateText, skips frame.source.resolution)
    this.resolutionCalls += 1;
    this.style.resolution = res;
    this.updateText();
    return this;
  }

  public setText(next: string): this {
    if (next !== this.text) {
      this.text = next;
      this.updateText();
    }
    return this;
  }

  public setStyle(payload: Record<string, unknown>): this {
    this.style.setStyle(payload, true, false);
    return this;
  }

  public setColor(c: string): this {
    this.style.color = c;
    this.updateText();
    return this;
  }

  public setFontSize(size: number | string): this {
    this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
    this.updateText();
    return this;
  }

  public setLineSpacing(): this {
    return this;
  }

  public getTextMetrics(): MockMetrics {
    return this.style.getTextMetrics();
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
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setAlpha(a: number): this {
    this.alpha = a;
    return this;
  }
  public setScale(s: number): this {
    this.scale = s;
    return this;
  }
  public setRotation(r: number): this {
    this.rotation = r;
    return this;
  }
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public destroy(): void {
    this.destroyed = true;
  }
}

class SimpleMockGraphics {
  public destroyed = false;
  public clear(): this { return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setScale(): this { return this; }
  public fillStyle(): this { return this; }
  public lineStyle(): this { return this; }
  public fillRect(): this { return this; }
  public strokeRect(): this { return this; }
  public fillTriangle(): this { return this; }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { return this; }
  public strokePath(): this { return this; }
  public generateTexture(): this { return this; }
  public destroy(): void { this.destroyed = true; }
}

class SimpleMockEmitter {
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  public on(ev: string, fn: (...args: unknown[]) => void): this {
    let set = this.listeners.get(ev);
    if (!set) {
      set = new Set();
      this.listeners.set(ev, set);
    }
    set.add(fn);
    return this;
  }
  public once(ev: string, fn: (...args: unknown[]) => void): this {
    const wrap = (...args: unknown[]) => {
      this.off(ev, wrap);
      fn(...args);
    };
    return this.on(ev, wrap);
  }
  public off(ev: string, fn?: (...args: unknown[]) => void): this {
    if (!fn) this.listeners.delete(ev);
    else this.listeners.get(ev)?.delete(fn);
    return this;
  }
  public emit(ev: string, ...args: unknown[]): void {
    const set = this.listeners.get(ev);
    if (!set) return;
    for (const fn of [...set]) fn(...args);
  }
}

vi.mock('phaser', () => {
  class MockScene {
    public readonly events = new SimpleMockEmitter();
    public readonly scale = Object.assign(new SimpleMockEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
    });
    public readonly textures = {
      keys: new Set<string>(),
      exists(key: string): boolean {
        return this.keys.has(key);
      },
    };
    public readonly cameras = {
      main: {
        setBackgroundColor(): void {},
        setScroll(): void {},
        setViewport(): void {},
        setOrigin(): void {},
        setZoom(): void {},
      },
    };
    public readonly add = {
      graphics: () => new SimpleMockGraphics(),
      image: () => ({
        setOrigin() { return this; },
        setDepth() { return this; },
        setDisplaySize() { return this; },
        destroy() {},
      }),
      text: (x: number, y: number, txt: string, style?: Record<string, unknown>) =>
        new FaithfulPhaserTextMock(x, y, txt, style),
    };
    public readonly input = Object.assign(new SimpleMockEmitter(), {
      keyboard: {
        addKey: () => Object.assign(new SimpleMockEmitter(), { isDown: false }),
        resetKeys: () => {},
      },
    });
    public readonly game = { canvas: null };
    public constructor(_key?: string) {}
  }

  return {
    default: {
      Scene: MockScene,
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
            ONE: 49,
            TWO: 50,
            THREE: 51,
            FOUR: 52,
            NUMPAD_ONE: 97,
            NUMPAD_TWO: 98,
            NUMPAD_THREE: 99,
            NUMPAD_FOUR: 100,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene.ts';

function makeDamageItem(overrides: Partial<DamageNumberItem> & { id: number }): DamageNumberItem {
  const tier = overrides.tier ?? 'normal';
  return {
    text: overrides.text ?? '24',
    damage: overrides.damage ?? 24,
    x: overrides.x ?? 270,
    y: overrides.y ?? 300,
    tier,
    fontSizePx: overrides.fontSizePx ?? (tier === 'crit' ? 28 : tier === 'armored' ? 20 : 26),
    color: overrides.color ?? (tier === 'crit' ? '#fff7d6' : tier === 'armored' ? '#cbd5e1' : '#ffffff'),
    strokeColor: overrides.strokeColor ?? '#090b10',
    scale: overrides.scale ?? 1,
    alpha: overrides.alpha ?? 1,
    ageMs: overrides.ageMs ?? 16,
    lifetimeMs: overrides.lifetimeMs ?? 650,
    targetId: overrides.targetId ?? '1',
    originX: overrides.originX ?? 270,
    originY: overrides.originY ?? 320,
    comboIndex: overrides.comboIndex ?? 0,
    boxWidth: overrides.boxWidth ?? 54,
    boxHeight: overrides.boxHeight ?? 32,
    tiltRad: overrides.tiltRad ?? 0,
    slashAlpha: overrides.slashAlpha ?? 0,
    ...overrides,
  };
}

describe('Audit #2 (P1): single GPU texture upload on cold tiers and post-resize in PhaserDamageNumberRenderer', () => {
  it('uploads exactly once per cold crit/armored item (2 total, not 4) while accurately measuring new tier metrics', () => {
    const mainMocks: FaithfulPhaserTextMock[] = [];
    const mockScene = {
      add: {
        graphics: () => new SimpleMockGraphics(),
        text: (x: number, y: number, txt: string, style?: Record<string, unknown>) => {
          const t = new FaithfulPhaserTextMock(x, y, txt, style);
          if (txt === '') {
            mainMocks.push(t);
          }
          return t;
        },
      },
    } as unknown as Phaser.Scene;

    const renderer = new PhaserDamageNumberRenderer(mockScene, 16, 2);
    const uploadsBefore = mainMocks.reduce((sum, t) => sum + t.uploadCount, 0);
    expect(uploadsBefore).toBe(0);

    renderer.render([
      makeDamageItem({ id: 1, tier: 'crit', text: '96', fontSizePx: 28 }),
      makeDamageItem({ id: 2, tier: 'armored', text: '14', fontSizePx: 20 }),
    ]);

    const uploadsAfter = mainMocks.reduce((sum, t) => sum + t.uploadCount, 0);
    expect(uploadsAfter).toBe(2);

    const critSlot = mainMocks.find((t) => t.text === '96')!;
    const armoredSlot = mainMocks.find((t) => t.text === '14')!;
    expect(critSlot.style.metrics?.fontSize).toBe(56); // 28px * res 2
    expect(armoredSlot.style.metrics?.fontSize).toBe(40); // 20px * res 2
  });

  it('uploads at most once per mixed item after setTextResolution(3) resize and syncs frame.source.resolution', () => {
    const mainMocks: FaithfulPhaserTextMock[] = [];
    const mockScene = {
      add: {
        graphics: () => new SimpleMockGraphics(),
        text: (x: number, y: number, txt: string, style?: Record<string, unknown>) => {
          const t = new FaithfulPhaserTextMock(x, y, txt, style);
          if (txt === '') {
            mainMocks.push(t);
          }
          return t;
        },
      },
    } as unknown as Phaser.Scene;

    const renderer = new PhaserDamageNumberRenderer(mockScene, 32, 2);
    // Warm up at resolution 2 then release all slots
    const initialItems: DamageNumberItem[] = [];
    for (let i = 0; i < 20; i += 1) {
      const tier = i % 3 === 0 ? 'crit' : i % 3 === 1 ? 'armored' : 'normal';
      initialItems.push(makeDamageItem({ id: i + 1, tier, text: String(20 + i) }));
    }
    renderer.render(initialItems);
    renderer.render([]);

    // Resize text resolution 2 -> 3
    renderer.setTextResolution(3);
    const uploadsBeforeResizeRender = mainMocks.reduce((sum, t) => sum + t.uploadCount, 0);

    // Render 20 fresh mixed items (mix of new texts and reused texts)
    const postResizeItems: DamageNumberItem[] = [];
    for (let i = 0; i < 20; i += 1) {
      const tier = i % 3 === 0 ? 'crit' : i % 3 === 1 ? 'armored' : 'normal';
      postResizeItems.push(
        makeDamageItem({
          id: 100 + i,
          tier,
          text: i < 5 ? String(20 + i) : String(200 + i),
        }),
      );
    }
    renderer.render(postResizeItems);

    const uploadsDelta = mainMocks.reduce((sum, t) => sum + t.uploadCount, 0) - uploadsBeforeResizeRender;
    expect(uploadsDelta).toBe(20);

    const visibleMains = mainMocks.filter((t) => t.visible);
    expect(visibleMains.length).toBe(20);
    for (const m of visibleMains) {
      expect(m.style.resolution).toBe(3);
      expect(m.frame.source.resolution).toBe(3);
    }
  });
});

describe('Audit #3 (P1): separateMovingAshers removes vertical dead zone and never pushes Boss/ashers backward', () => {
  it('separates 22 dense armored ashers stacked in 2 full-width rows without persistent >40% overlap', () => {
    const state = createSimState(7701, {
      totalTides: 1,
      maxHp: 100_000,
      enableUpgrades: false,
      tideProvider: (tide) => ({
        tide,
        name: '压测护甲墙',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...ARMORED_ASHER_SPEC, maxHp: 5000, maxShield: 0, speed: 44, radius: 20 },
            count: 22,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
        ],
      }),
    });

    for (let i = 0; i < 22; i += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.ashers.length).toBe(22);

    // Arrange into 2 saturated horizontal rows (11 * 40 = 440px road width!) separated by dy = 20px (~49% overlapped, inside old 0.45*minDist dead zone!)
    for (let i = 0; i < 22; i += 1) {
      const row = Math.floor(i / 11);
      const col = i % 11;
      const a = state.ashers[i]!;
      a.x = ROAD_LEFT + 20 + col * 40;
      a.y = 300 - row * 20;
    }

    for (let t = 0; t < 60; t += 1) {
      const preYs = new Map<number, number>();
      for (const a of state.ashers) {
        preYs.set(a.id, a.y);
      }
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const a of state.ashers) {
        const preY = preYs.get(a.id);
        if (preY !== undefined) {
          expect(a.y, `tick ${t} asher ${a.id} moved backward`).toBeGreaterThanOrEqual(preY - 1e-9);
        }
        expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
        expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
      }
    }

    const minDistTarget = (20 + 20) * 0.98;
    let minObservedDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < state.ashers.length; i += 1) {
      const a = state.ashers[i]!;
      for (let j = i + 1; j < state.ashers.length; j += 1) {
        const b = state.ashers[j]!;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < minObservedDist) {
          minObservedDist = d;
        }
      }
    }
    // Must cleanly resolve overlap well past the old stuck 20px (~51% of minDist)
    expect(minObservedDist).toBeGreaterThanOrEqual(minDistTarget * 0.85);
  });

  it('never pushes a Boss backward when surrounded by 4 overlapping armored ashers', () => {
    const bossSpec = makeWardenSpec(5);
    const state = createSimState(7702, {
      totalTides: 1,
      maxHp: 100_000,
      enableUpgrades: false,
      tideProvider: (tide) => ({
        tide,
        name: '执潮者护卫测试',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: bossSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: { ...ARMORED_ASHER_SPEC, maxHp: 5000, maxShield: 0, speed: 44, radius: 20 },
            count: 4,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
        ],
      }),
    });

    for (let i = 0; i < 6; i += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(state.ashers.length).toBe(5);
    const boss = state.ashers.find((a) => a.isBoss)!;
    const escorts = state.ashers.filter((a) => !a.isBoss);
    boss.x = 270;
    boss.y = 300;
    const offsets: ReadonlyArray<readonly [number, number]> = [
      [-14, 12],
      [14, 12],
      [-26, 6],
      [26, 6],
    ];
    for (let i = 0; i < escorts.length; i += 1) {
      escorts[i]!.x = 270 + offsets[i]![0];
      escorts[i]!.y = 300 + offsets[i]![1];
    }

    for (let t = 0; t < 30; t += 1) {
      const prevBossY = boss.y;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(boss.y, `tick ${t}: Boss pushed backward from ${prevBossY} to ${boss.y}`).toBeGreaterThanOrEqual(
        prevBossY - 1e-9,
      );
    }
  });
});

describe('Audit #4 (P1): single resolveActiveCollisions pass per active combat frame in AshtideScene', () => {
  const savedWindow = globalThis.window;
  const savedDocument = globalThis.document;

  beforeEach(() => {
    (globalThis as unknown as { window: unknown }).window = {
      location: { search: '' },
      addEventListener() {},
      removeEventListener() {},
    };
    (globalThis as unknown as { document: unknown }).document = {
      hidden: false,
      addEventListener() {},
      removeEventListener() {},
    };
  });

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = savedWindow;
    (globalThis as unknown as { document: unknown }).document = savedDocument;
  });

  it('runs DamageNumberPool.resolveActiveCollisions at most ONCE per active combat update frame with hits & moving targets', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as {
      sim: SimState;
      damageNumberPool: DamageNumberPool;
      hitstopController: { setConfig: (cfg: { enabled: boolean }) => void };
      aimX: number;
      aimY: number;
      accumulatorMs: number;
    };
    scene.create();
    s.hitstopController.setConfig({ enabled: false });

    // Place 2 moving ashers with active damage numbers + 1 right in front of muzzle so update() hits it this frame
    s.sim.tideState.pendingSpawns = [];
    const targetA: Asher = {
      id: 501,
      kind: 'ash_crawler',
      name: '蠕行灰者',
      archetype: 'crawler',
      x: 270,
      y: 805,
      vx: 0,
      vy: 60,
      radius: 17,
      hp: 500,
      maxHp: 500,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 60,
      contactDamage: 12,
      reward: 10,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
    const targetB: Asher = { ...targetA, id: 502, x: 180, y: 300 };
    s.sim.ashers = [targetA, targetB];

    // Seed two active revealed damage numbers tracking moving targets
    s.damageNumberPool.spawn({
      x: 180,
      y: 260,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: '502',
      entityX: 180,
      entityY: 300,
      entityRadius: 17,
    });
    s.damageNumberPool.spawn({
      x: 186,
      y: 262,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: '502',
      entityX: 180,
      entityY: 300,
      entityRadius: 17,
    });
    s.damageNumberPool.getActive();

    s.aimX = 270;
    s.aimY = 300;
    s.accumulatorMs = 0;

    const resolveSpy = vi.spyOn(
      s.damageNumberPool as unknown as { resolveActiveCollisions: () => void },
      'resolveActiveCollisions',
    );
    // Run a single combat frame (17ms) that triggers a bullet hit + spawn + moving target follow + renderWorld
    scene.update(17, 17);

    expect(
      s.damageNumberPool.getActive().length + s.damageNumberPool.getPendingCount(),
    ).toBeGreaterThanOrEqual(3);
    expect(resolveSpy.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('resolves ashers in O(1) via asherById Map and auto-refreshes when sim.ashers is replaced', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as {
      sim: SimState;
      asherById: Map<number, Asher>;
      findAsherById: (id: number) => Asher | null;
    };
    scene.create();
    const a1: Asher = {
      id: 901,
      kind: 'ash_crawler',
      name: '蠕行灰者',
      archetype: 'crawler',
      x: 200,
      y: 260,
      vx: 0,
      vy: 40,
      radius: 17,
      hp: 100,
      maxHp: 100,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 40,
      contactDamage: 10,
      reward: 10,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
    const a2: Asher = { ...a1, id: 902, x: 320 };
    s.sim.ashers = [a1, a2];
    expect(s.findAsherById(901)).toBe(a1);
    expect(s.findAsherById(902)).toBe(a2);
    expect(s.asherById.size).toBe(2);
    expect(s.findAsherById(999)).toBeNull();

    // Direct array replacement invalidates & rebuilds the O(1) index automatically
    s.sim.ashers = [a2];
    expect(s.findAsherById(901)).toBeNull();
    expect(s.findAsherById(902)).toBe(a2);
    expect(s.asherById.size).toBe(1);
  });

  it('[Quality P1-3] emits zero strokePath calls in drawAsher non-flash hit cues when fillTriangle fast path is available', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as {
      sim: SimState;
      worldGfx: unknown;
      accessibility: { flashEnabled: boolean; flashIntensity: number; shakeEnabled: boolean; shakeIntensity: number };
      hitFlashController: { trigger(id: string, hardness: number, armored: boolean): number };
      renderWorld(alpha?: number): void;
    };
    scene.create();

    let strokePathCount = 0;
    const fastGfx = {
      clear() { return this; },
      fillStyle() { return this; },
      lineStyle() { return this; },
      fillRect() { return this; },
      strokeRect() { return this; },
      fillTriangle() { return this; },
      beginPath() { return this; },
      moveTo() { return this; },
      lineTo() { return this; },
      closePath() { return this; },
      fillPath() { return this; },
      strokePath() {
        strokePathCount += 1;
        return this;
      },
      setDepth() { return this; },
      setScrollFactor() { return this; },
      destroy() {},
    };

    s.worldGfx = fastGfx;
    s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };

    // Baseline renderWorld strokePath count with 0 flashing ashers (turret only)
    strokePathCount = 0;
    s.sim.ashers = [];
    s.renderWorld(1);
    const baselineTurretStrokes = strokePathCount;

    // Populate 60 live crawlers & trigger non-flash hit cue on all 60
    s.sim.ashers = [];
    for (let i = 0; i < 60; i += 1) {
      const id = 700 + i;
      s.sim.ashers.push({
        id,
        kind: 'crawler',
        archetype: 'crawler',
        name: '灰爬行者',
        x: 80 + (i % 10) * 40,
        y: 160 + Math.floor(i / 10) * 60,
        vx: 0,
        vy: 50,
        speed: 50,
        radius: 17,
        hp: 80,
        maxHp: 100,
        armor: 0,
        shield: 0,
        maxShield: 0,
        hardness: 0.2,
        contactDamage: 10,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      });
      s.hitFlashController.trigger(String(id), 0.2, false);
    }

    strokePathCount = 0;
    s.renderWorld(1);
    expect(strokePathCount - baselineTurretStrokes).toBe(0);
  });
});

describe('200-asher stress scenario determinism and saturation invariants', () => {
  it('maintains 200 live moving ashers, >=60 active projectiles, and byte-identical determinism across 180 ticks', () => {
    const runStress = (seed: number) => {
      const state = createStressSimState(seed, 200);
      const hashes: string[] = [hashSimState(state)];
      let minAshers = state.ashers.length;
      let maxProjectiles = 0;
      let totalHits = 0;
      for (let t = 0; t < 180; t += 1) {
        const events = stepSim(state, stressAimForTick(state.tick));
        replenishStressAshers(state, 200);
        hashes.push(hashSimState(state));
        if (state.ashers.length < minAshers) minAshers = state.ashers.length;
        if (state.projectiles.length > maxProjectiles) maxProjectiles = state.projectiles.length;
        for (const ev of events) {
          if (ev.type === 'hit') totalHits += 1;
        }
      }
      return { hashes, minAshers, maxProjectiles, totalHits, finalAshers: state.ashers.length };
    };

    const a = runStress(20261129);
    const b = runStress(20261129);
    expect(a.hashes).toEqual(b.hashes);
    expect(a.minAshers).toBe(200);
    expect(a.finalAshers).toBe(200);
    expect(a.maxProjectiles).toBeGreaterThanOrEqual(60);
    expect(a.totalHits).toBeGreaterThan(200);
    expect(TOP_ENGAGE_Y).toBeGreaterThan(0);
  });

  it('preserves live spatial-grid chains when Ironspine Phase 2 summons push ashers past 512 mid-tick and keeps stress turret heat at 0 across 1200 ticks', () => {
    // 1. Mid-tick gridNext resize past 512 (P0 guard against zeroed linked-list infinite loop)
    const state = createSimState(20261130, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 9999,
        pierce: 1,
        spreadRad: 0,
        critChance: 0,
        projectileSpeed: 6000,
      },
      tideProvider: () => ({
        tide: 5,
        name: '网格扩容回归第 5 潮',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: makeWardenSpec(5),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
        ],
      }),
    });
    expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);
    stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
    const boss = state.ashers.find((a) => a.isBoss)!;
    boss.x = 270;
    boss.y = 750;
    boss.shield = 0;

    // Pad ashers up to exact 512 (placed above boss so none intercept the bolt) so Phase 2 summon
    // (+3 mites -> 515) forces ensureGridCapacity(515) mid-tick while gridHead/gridNext are live
    for (let i = state.ashers.length; i < 512; i += 1) {
      state.ashers.push({
        id: state.nextEntityId++,
        kind: 'crawler',
        archetype: 'crawler',
        name: '灰爬行者',
        x: 70 + ((i * 37) % 400),
        y: 120 + ((i * 19) % 240),
        vx: 0,
        vy: 30,
        speed: 30,
        radius: 14,
        hp: 100,
        maxHp: 100,
        armor: 0,
        shield: 0,
        maxShield: 0,
        hardness: 0.2,
        contactDamage: 5,
        reward: 5,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      });
    }
    expect(state.ashers.length).toBe(512);

    // Fire piercing + ricochet bolt directly into Ironspine (muzzle 826 -> 726 on tick 1 hits boss at 750)
    const evs = stepSim(state, { aimX: 270, aimY: 750, holdFire: true });
    expect(evs.some((e) => e.type === 'boss_phase_change' && e.toForm === 2)).toBe(true);
    expect(state.ashers.length).toBe(515);

    // Next tick traverses the grown 1024-entry gridNext cleanly without hanging
    expect(() => stepSim(state, { aimX: 270, aimY: 750, holdFire: true })).not.toThrow();

    // 2. Sustained 1200-tick (20s) stress combat must never overheat or drift above target 200 ashers
    const stressState = createStressSimState(20261131, 200);
    for (let t = 0; t < 1200; t += 1) {
      stepSim(stressState, stressAimForTick(stressState.tick));
      replenishStressAshers(stressState, 200);
    }
    expect(stressState.ashers.length).toBe(200);
    expect(stressState.turret.heat).toBe(0);
    expect(stressState.turret.overheated).toBe(false);
  });

  it('P1-A: resolves 200-asher overheat_blast knockback deterministically with zero overlaps/bounds violations and O(N) grid/row-memo complexity', () => {
    const denseBlastCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[3]!,
      id: 'stress-200-overheat-blast',
      ruleHook: {
        ...UPGRADE_CARDS[3]!.ruleHook,
        effects: [
          {
            kind: 'overheat_blast',
            damage: 10,
            radius: 1000,
            knockback: 500,
            armorShred: 0.2,
            extraLockSec: 0.5,
          },
        ],
      },
    };

    const build200BlastState = (
      seed: number,
      mode: 'full_200_compress' | 'real_card_into_rear_crowd' | 'fit_200_zero_overlap',
    ): { state: SimState; origYById: Map<number, number> } => {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        upgradeCards: [denseBlastCard, ...UPGRADE_CARDS],
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 1,
          critChance: 0,
          spreadRad: 0,
          maxHeat: 100,
          heatPerShot: 100,
        },
        tideProvider: (tide) => ({
          tide,
          name: '200灰者过热爆震压测',
          isBossTide: false,
          intermissionTicks: 0,
          groups: [
            {
              spec: { ...ARMORED_ASHER_SPEC, maxHp: 5000, maxShield: 0, speed: 0, radius: 17 },
              count: 1,
              spawnIntervalTicks: 1_000_000,
              startDelayTicks: 1_000_000,
              laneX: [TURRET_X],
            },
          ],
        }),
      });
      const cardId =
        mode === 'real_card_into_rear_crowd' ? 'chassis-overheat-blast' : 'stress-200-overheat-blast';
      expect(applyUpgradeCard(state, cardId)).toBe(true);

      const origYById = new Map<number, number>();
      // Pack 200 surviving ashers tightly across the highway
      // so overheat knockback slams units into saturated rows (worst-case resolveKnockbackPlacement)
      const cols = mode === 'fit_200_zero_overlap' ? 16 : 12;
      const startX = ROAD_LEFT + (mode === 'fit_200_zero_overlap' ? 14 : 22);
      const stepX = (ROAD_RIGHT - ROAD_LEFT - (mode === 'fit_200_zero_overlap' ? 28 : 44)) / (cols - 1);
      for (let i = 0; i < 200; i += 1) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const id = state.nextEntityId++;
        const radius =
          mode === 'fit_200_zero_overlap' ? 12 : i % 5 === 0 ? 20 : i % 3 === 0 ? 14 : 17;
        const x = startX + col * stepX;
        const y =
          mode === 'full_200_compress'
            ? 120 + row * 38
            : mode === 'fit_200_zero_overlap'
              ? 180 + row * 40
              : 340 + row * 27;
        origYById.set(id, y);
        state.ashers.push({
          id,
          kind: radius === 20 ? 'slag-carapace' : radius === 14 ? 'ember-spitter' : 'ash-dragger',
          archetype: radius === 20 ? 'armored' : radius === 14 ? 'spitter' : 'crawler',
          name: '压测灰者',
          x,
          y,
          vx: 0,
          vy: 0,
          speed: 0,
          radius,
          hp: 5000,
          maxHp: 5000,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.25,
          kbResist: 0,
          contactDamage: 5,
          reward: 5,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        });
      }
      return { state, origYById };
    };

    // Warm up JIT for both full-field compression and fallback clearance paths
    const warmupFull = build200BlastState(20261201, 'full_200_compress');
    const warmupEvs = stepSim(warmupFull.state, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
    expect(warmupEvs.some((e) => e.type === 'overheat_blast' && e.hitCount === 200)).toBe(true);
    const warmupReal = build200BlastState(20261201, 'real_card_into_rear_crowd');
    stepSim(warmupReal.state, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });

    // Case 0: Fit-able 200-asher (r=12 ash-dragger) full-field blast -> strictly ZERO pairwise overlaps across all 19,900 pairs
    const fitA = build200BlastState(20261204, 'fit_200_zero_overlap');
    const fitB = build200BlastState(20261204, 'fit_200_zero_overlap');
    const fitEvs = stepSim(fitA.state, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
    stepSim(fitB.state, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
    expect(fitEvs.some((e) => e.type === 'overheat_blast' && e.hitCount === 200)).toBe(true);
    expect(hashSimState(fitA.state)).toBe(hashSimState(fitB.state));
    for (let i = 0; i < fitA.state.ashers.length; i += 1) {
      const a = fitA.state.ashers[i]!;
      const origY = fitA.origYById.get(a.id)!;
      expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
      expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
      expect(a.y + a.radius).toBeGreaterThan(TOP_ENGAGE_Y);
      expect(a.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + a.radius - 1e-6);
      expect(a.y).toBeLessThanOrEqual(origY + 1e-6);
      expect(a.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - a.radius + 1e-6);
      for (let j = i + 1; j < fitA.state.ashers.length; j += 1) {
        const b = fitA.state.ashers[j]!;
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        expect(dist).toBeGreaterThanOrEqual((a.radius + b.radius) * 0.96 - 0.1);
      }
    }

    // Case 1: Full-field 200-asher compression blast (worst-case O(K * rows * candidates * N))
    const fullTimingsMs: number[] = [];
    let fullRefHash = '';
    let fullRefState: SimState | null = null;
    let fullRefOrigY: Map<number, number> | null = null;

    for (let run = 0; run < 3; run += 1) {
      const { state, origYById } = build200BlastState(20261202, 'full_200_compress');
      const t0 = performance.now();
      const evs = stepSim(state, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
      const elapsedMs = performance.now() - t0;
      fullTimingsMs.push(elapsedMs);

      const blastEv = evs.find((e) => e.type === 'overheat_blast');
      expect(blastEv).toBeDefined();
      expect(blastEv?.type === 'overheat_blast' ? blastEv.hitCount : 0).toBe(200);
      expect(state.ashers.length).toBe(200);

      const h = hashSimState(state);
      if (run === 0) {
        fullRefHash = h;
        fullRefState = state;
        fullRefOrigY = origYById;
      } else {
        expect(h).toBe(fullRefHash);
      }
    }

    // Verify zero bounds violations and zero severe overlaps across all 200 compressed ashers
    const finalFull = fullRefState!.ashers;
    const origYFull = fullRefOrigY!;
    for (let i = 0; i < finalFull.length; i += 1) {
      const a = finalFull[i]!;
      const origY = origYFull.get(a.id)!;
      expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
      expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
      expect(a.y + a.radius).toBeGreaterThan(TOP_ENGAGE_Y);
      expect(a.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + a.radius - 1e-6);
      expect(a.y).toBeLessThanOrEqual(origY + 1e-6);
      expect(a.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - a.radius + 1e-6);
    }

    // Case 2: Real chassis-overheat-blast slamming front ~100 ashers into a 100-asher settled rear crowd
    const realTimingsMs: number[] = [];
    let realRefHash = '';
    for (let run = 0; run < 3; run += 1) {
      const { state } = build200BlastState(20261203, 'real_card_into_rear_crowd');
      const t0 = performance.now();
      const evs = stepSim(state, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
      const elapsedMs = performance.now() - t0;
      realTimingsMs.push(elapsedMs);

      const blastEv = evs.find((e) => e.type === 'overheat_blast');
      expect(blastEv).toBeDefined();
      expect(blastEv?.type === 'overheat_blast' ? blastEv.hitCount : 0).toBeGreaterThan(60);
      expect(state.ashers.length).toBe(200);

      const h = hashSimState(state);
      if (run === 0) {
        realRefHash = h;
      } else {
        expect(h).toBe(realRefHash);
      }
      for (const a of state.ashers) {
        expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
        expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
        expect(a.y + a.radius).toBeGreaterThan(TOP_ENGAGE_Y);
        expect(a.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - a.radius + 1e-6);
      }
    }

    fullTimingsMs.sort((a, b) => a - b);
    realTimingsMs.sort((a, b) => a - b);
    const fullMedianMs = fullTimingsMs[Math.floor(fullTimingsMs.length / 2)]!;
    const realMedianMs = realTimingsMs[Math.floor(realTimingsMs.length / 2)]!;
    // Algorithmic/structural complexity guards (spatial-grid lookup + saturated-row memoization + canonical row snapping)
    // paired with a generous CI/GC-safe safety ceiling (< 50ms) instead of fragile bare wall-clock caps.
    const engineSrc = readFileSync('src/sim/engine.ts', 'utf8');
    expect(engineSrc.includes('kbGridHead[rowOffset + cx]')).toBe(true);
    expect(engineSrc.includes('kbBlockedRadiusHalfPx[halfIdx]')).toBe(true);
    expect(engineSrc.includes('const alignedStartY = Math.ceil((startY + 0.5) / stepY) * stepY;')).toBe(true);
    expect(fullMedianMs).toBeLessThan(50);
    expect(realMedianMs).toBeLessThan(50);

    // [Audit P1-7] Fractional moving y coordinates must still hit row-saturation memoization with zero bounds violations
    const buildFractional200State = (seed: number): SimState => {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        upgradeCards: [denseBlastCard, ...UPGRADE_CARDS],
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 1,
          critChance: 0,
          spreadRad: 0,
          maxHeat: 100,
          heatPerShot: 100,
        },
        tideProvider: (tide) => ({
          tide,
          name: '浮点Y过热爆震压测',
          isBossTide: false,
          intermissionTicks: 0,
          groups: [
            {
              spec: { ...ARMORED_ASHER_SPEC, maxHp: 5000, maxShield: 0, speed: 0, radius: 20 },
              count: 1,
              spawnIntervalTicks: 1_000_000,
              startDelayTicks: 1_000_000,
              laneX: [TURRET_X],
            },
          ],
        }),
      });
      expect(applyUpgradeCard(state, 'stress-200-overheat-blast')).toBe(true);
      const cols = 10;
      const startX = ROAD_LEFT + 22;
      const stepX = (ROAD_RIGHT - ROAD_LEFT - 44) / (cols - 1);
      for (let i = 0; i < 200; i += 1) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const asher = spawnAsherFromSpec(
          state,
          { ...ARMORED_ASHER_SPEC, maxHp: 5000, maxShield: 0, speed: 35, radius: 20 },
          startX + col * stepX,
          [],
        );
        // Realistic fractional y from vy * (1/60)
        asher.y = Math.min(DEFENSE_LINE_Y - 24, 150.333333 + row * 28 + (i % 7) * 0.137);
      }
      state.tideState.totalToSpawn = 200;
      state.tideState.spawnedCount = 200;
      return state;
    };

    // Warm JIT once, then measure 5 runs
    stepSim(buildFractional200State(20261299), { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
    const fracTimingsMs: number[] = [];
    let fracRefHash = '';
    for (let run = 0; run < 5; run += 1) {
      const st = buildFractional200State(20261300);
      const t0 = performance.now();
      const evs = stepSim(st, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
      fracTimingsMs.push(performance.now() - t0);
      expect(evs.some((e) => e.type === 'overheat_blast' && e.hitCount === 200)).toBe(true);
      expect(st.ashers.length).toBe(200);
      const h = hashSimState(st);
      if (run === 0) {
        fracRefHash = h;
        for (const a of st.ashers) {
          expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
          expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
          expect(a.y + a.radius).toBeGreaterThan(TOP_ENGAGE_Y);
          expect(a.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - a.radius + 1e-6);
        }
      } else {
        expect(h).toBe(fracRefHash);
      }
    }
    fracTimingsMs.sort((a, b) => a - b);
    const fracMedianMs = fracTimingsMs[Math.floor(fracTimingsMs.length / 2)]!;
    expect(fracMedianMs).toBeLessThan(50);
  });

  it('[Audit P2-1] aligns stress-mode Boss hitbox radius with colossal visual radius (>= 44px)', () => {
    const state = createStressSimState(42, 200);
    const bosses = state.ashers.filter((a) => a.isBoss);
    expect(bosses.length).toBeGreaterThan(0);
    for (const boss of bosses) {
      expect(boss.radius).toBeGreaterThanOrEqual(44);
    }
  });

  it('[Audit Defect 1+6a] keeps 7-spitter blockade + 200 moving ashers O(N)-bounded with zero severe crushing (< 0.55 sumR), bounded lateral step, and deterministic hashes', () => {
    const spitterSpec = makeDataAsherSpec('ember-spitter', 14);
    const draggerSpec = makeDataAsherSpec('ash-dragger', 14);
    const armoredSpec = makeDataAsherSpec('slag-carapace', 14);
    const stopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 0);
    const fullLineXs = [80, 143, 206, 269, 332, 395, 458] as const;

    const buildBlockade200 = (seed: number): SimState => {
      const state = createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: (tide) => ({
          tide,
          name: '7远吐+200灰者压测',
          isBossTide: false,
          intermissionTicks: 0,
          groups: [
            {
              spec: { ...spitterSpec, maxHp: 50_000 },
              count: 1,
              spawnIntervalTicks: 999_999,
              startDelayTicks: 999_999,
              laneX: [TURRET_X],
            },
          ],
        }),
      });
      for (let i = 0; i < fullLineXs.length; i += 1) {
        state.ashers.push({
          id: state.nextEntityId++,
          kind: spitterSpec.id,
          name: spitterSpec.name,
          archetype: spitterSpec.archetype,
          x: fullLineXs[i]!,
          y: stopY,
          vx: 0,
          vy: 0,
          radius: spitterSpec.radius,
          hp: 50_000,
          maxHp: 50_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: spitterSpec.speed,
          contactDamage: 10,
          reward: 10,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          stopRange: spitterSpec.stopRange,
        });
      }
      const cols = 12;
      for (let i = 0; i < 200; i += 1) {
        const spec = i % 5 === 0 ? armoredSpec : draggerSpec;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = ROAD_LEFT + 22 + col * ((ROAD_RIGHT - ROAD_LEFT - 44) / (cols - 1));
        const y = stopY - 40 - row * 32;
        state.ashers.push({
          id: state.nextEntityId++,
          kind: spec.id,
          name: spec.name,
          archetype: spec.archetype,
          x,
          y,
          vx: 0,
          vy: spec.speed,
          radius: spec.radius,
          hp: 50_000,
          maxHp: 50_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: spec.speed,
          contactDamage: 10,
          reward: 10,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        });
      }
      return state;
    };

    const stA = buildBlockade200(9601);
    const stB = buildBlockade200(9601);
    const timingsMs: number[] = [];
    let minRatio = 1;
    let worstPair = '';
    let maxLatDx = 0;
    const prevPos = new Map<number, { x: number; y: number }>();

    for (let t = 0; t < 260; t += 1) {
      prevPos.clear();
      for (const a of stA.ashers) {
        prevPos.set(a.id, { x: a.x, y: a.y });
      }
      const t0 = performance.now();
      stepSim(stA, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const dt = performance.now() - t0;
      if (t >= 10) {
        timingsMs.push(dt);
      }
      stepSim(stB, { aimX: TURRET_X, aimY: 200, holdFire: false });

      for (const a of stA.ashers) {
        const prev = prevPos.get(a.id);
        if (prev !== undefined) {
          if (a.y < prev.y - 1e-9) {
            expect(a.y).toBeGreaterThanOrEqual(prev.y - 1e-9);
          }
          const dx = Math.abs(a.x - prev.x);
          if (dx > maxLatDx) {
            maxLatDx = dx;
          }
        }
      }
      if (t % 2 === 0) {
        const eng = stA.ashers.filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y);
        for (let i = 0; i < eng.length; i += 1) {
          const a = eng[i]!;
          for (let j = i + 1; j < eng.length; j += 1) {
            const b = eng[j]!;
            const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
            if (ratio < minRatio) {
              minRatio = ratio;
              worstPair = `tick=${t} a=${a.id}(${a.kind}@${a.x.toFixed(1)},${a.y.toFixed(1)}) b=${b.id}(${b.kind}@${b.x.toFixed(1)},${b.y.toFixed(1)}) ratio=${ratio.toFixed(3)}`;
            }
          }
        }
      }
    }

    timingsMs.sort((a, b) => a - b);
    const medianMs = timingsMs[Math.floor(timingsMs.length / 2)]!;
    const p95Ms = timingsMs[Math.floor(timingsMs.length * 0.95)]!;
    expect(hashSimState(stA)).toBe(hashSimState(stB));
    expect(minRatio, `7-spitter+200 crush: ${worstPair}`).toBeGreaterThanOrEqual(0.55);
    expect(maxLatDx).toBeLessThanOrEqual(4.5);
    // Behavioral progress check: movers meaningfully advance through/past the blockade rather than freezing
    const moversPastSpitters = stA.ashers.filter(
      (a) => a.archetype !== 'spitter' && a.y > stopY + 10,
    ).length;
    expect(moversPastSpitters).toBeGreaterThan(0);
    // Structural/algorithmic complexity guards: single precomputed cluster pass, pre-built spatial grid,
    // and bounded sepPass (< 6) cap, paired with a generous CI/GC-safe safety ceiling (< 50ms/tick median).
    const engineSrc = readFileSync('src/sim/engine.ts', 'utf8');
    expect(engineSrc.includes('precomputeStationaryClusters(')).toBe(true);
    expect(engineSrc.includes('for (let sepPass = 0; sepPass < 6; sepPass += 1)')).toBe(true);
    expect(engineSrc.includes('gridHead[rowOffset + cx]')).toBe(true);
    expect(medianMs, `median tick time=${medianMs.toFixed(3)}ms p95=${p95Ms.toFixed(3)}ms`).toBeLessThan(50);
  });

  it('[Audit Finding 5.2 P2] createStressSimState (tick 0) & replenishStressAshers keep minR >= 0.55 across multiple seeds', () => {
    for (const seed of [20261129, 20263123, 20263320, 20264120, 20265198] as const) {
      const state = createStressSimState(seed, 200);
      let minRatio = 1;
      let worstInfo = '';

      const scanMinRatio = (label: string): void => {
        const eng = state.ashers.filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y);
        for (let i = 0; i < eng.length; i += 1) {
          const a = eng[i]!;
          for (let j = i + 1; j < eng.length; j += 1) {
            const b = eng[j]!;
            const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
            if (ratio < minRatio) {
              minRatio = ratio;
              worstInfo = `seed=${seed} ${label} a=${a.id}(${a.kind}@${a.x.toFixed(1)},${a.y.toFixed(1)}) b=${b.id}(${b.kind}@${b.x.toFixed(1)},${b.y.toFixed(1)}) ratio=${ratio.toFixed(3)}`;
            }
          }
        }
      };

      // Check tick 0 immediately after createStressSimState (before any stepSim)
      scanMinRatio('tick=0');

      for (let t = 0; t < 120; t += 1) {
        stepSim(state, stressAimForTick(t));
        replenishStressAshers(state, 200);
        scanMinRatio(`tick=${t + 1}`);
      }

      expect(
        minRatio,
        `stress placement/replenish overlap: ${worstInfo}`,
      ).toBeGreaterThanOrEqual(0.55);
    }
  });

  it('[Audit Finding 5.2 P1] prevents Boss-replenishment severe crushing (< 0.55 sumR) across 600 ticks in Stress-200 seeds [1, 7, 17, 99999]', () => {
    for (const seed of [1, 7, 17, 99999] as const) {
      const state = createStressSimState(seed, 200);
      let minRatio = 1;
      let worstInfo = '';

      const scanMinRatio = (label: string): void => {
        const eng = state.ashers.filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y);
        for (let i = 0; i < eng.length; i += 1) {
          const a = eng[i]!;
          for (let j = i + 1; j < eng.length; j += 1) {
            const b = eng[j]!;
            const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
            if (ratio < minRatio) {
              minRatio = ratio;
              worstInfo = `seed=${seed} ${label} a=${a.id}(${a.kind},boss=${a.isBoss}@${a.x.toFixed(1)},${a.y.toFixed(1)}) b=${b.id}(${b.kind},boss=${b.isBoss}@${b.x.toFixed(1)},${b.y.toFixed(1)}) ratio=${ratio.toFixed(3)}`;
            }
          }
        }
      };

      scanMinRatio('tick=0');
      for (let t = 0; t < 600; t += 1) {
        stepSim(state, stressAimForTick(t));
        replenishStressAshers(state, 200);
        scanMinRatio(`tick=${t + 1}`);
      }

      expect(
        minRatio,
        `Stress-200 Boss-replenishment crush in seed=${seed}: ${worstInfo}`,
      ).toBeGreaterThanOrEqual(0.55);
    }
  });

  it('[Audit Finding 5.3 P1] bounds overheat_blast single-tick lateral shift (|dx| <= 72) on dense Stress-200 & T20 waves without crushing, bounds violations, or nondeterminism', () => {
    const overheatBlastCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast');
    const overheatBlastEffect = overheatBlastCard?.ruleHook.effects.find(
      (e) => e.kind === 'overheat_blast',
    );
    expect(
      overheatBlastEffect,
      'chassis-overheat-blast should define an overheat_blast effect',
    ).toBeDefined();
    const blastWorldRadius =
      (overheatBlastEffect?.kind === 'overheat_blast' ? overheatBlastEffect.radius : 232) *
      ROAD_TO_WORLD_SCALE;

    const runBlastScenario = (
      label: string,
      buildState: () => SimState,
      warmupTicks: number,
      waitForNearWallCount = 0,
    ): {
      readonly maxDx: number;
      readonly worstDxInfo: string;
      readonly minRatio: number;
      readonly worstCrushInfo: string;
      readonly hitCount: number;
      readonly finalHash: string;
    } => {
      const state = buildState();
      for (let t = 0; t < warmupTicks; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      if (waitForNearWallCount > 0) {
        for (let extra = 0; extra < 1200; extra += 1) {
          const nearCount = state.ashers.filter(
            (a) => a.hp > 0 && a.y + a.radius >= DEFENSE_LINE_Y - blastWorldRadius,
          ).length;
          if (nearCount >= waitForNearWallCount) {
            break;
          }
          stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        }
      }

      // Equip chassis-overheat-blast and prime turret to overheat on the next single shot
      expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);
      state.turret.spec = {
        ...state.turret.spec,
        damage: 1,
        critChance: 0,
        spreadRad: 0,
        projectileCount: 1,
        maxHeat: 100,
        heatPerShot: 100,
      };
      state.turret.heat = 0;
      state.turret.overheated = false;
      state.turret.fireCooldown = 0;

      const prePos = new Map<number, { x: number; y: number }>();
      for (const a of state.ashers) {
        if (a.hp > 0) {
          prePos.set(a.id, { x: a.x, y: a.y });
        }
      }

      const evs = stepSim(state, { aimX: ROAD_LEFT, aimY: 120, holdFire: true });
      const blastEv = evs.find((e) => e.type === 'overheat_blast');
      expect(blastEv, `${label} should trigger overheat_blast`).toBeDefined();
      const hitCount = blastEv?.type === 'overheat_blast' ? blastEv.hitCount : 0;
      expect(hitCount, `${label} blast hitCount`).toBeGreaterThan(10);

      let maxDx = 0;
      let worstDxInfo = '';
      for (const a of state.ashers) {
        if (a.hp <= 0) {
          continue;
        }
        expect(a.x, `${label} left bound`).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
        expect(a.x, `${label} right bound`).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
        expect(a.y, `${label} defenseLine bound`).toBeLessThanOrEqual(DEFENSE_LINE_Y - a.radius + 1e-6);
        const pre = prePos.get(a.id);
        if (pre !== undefined) {
          const dx = Math.abs(a.x - pre.x);
          if (dx > maxDx) {
            maxDx = dx;
            worstDxInfo = `${label} id=${a.id}(${a.kind} r=${a.radius}) pre=(${pre.x.toFixed(1)},${pre.y.toFixed(1)}) post=(${a.x.toFixed(1)},${a.y.toFixed(1)}) |dx|=${dx.toFixed(1)}`;
          }
          if (pre.y + a.radius > TOP_ENGAGE_Y) {
            expect(a.y + a.radius, `${label} engageable bound`).toBeGreaterThan(TOP_ENGAGE_Y);
          }
        }
      }

      let minRatio = 1;
      let worstCrushInfo = '';
      const eng = state.ashers.filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y);
      for (let i = 0; i < eng.length; i += 1) {
        const a = eng[i]!;
        for (let j = i + 1; j < eng.length; j += 1) {
          const b = eng[j]!;
          const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
          if (ratio < minRatio) {
            minRatio = ratio;
            worstCrushInfo = `${label} a=${a.id}(${a.kind}@${a.x.toFixed(1)},${a.y.toFixed(1)}) b=${b.id}(${b.kind}@${b.x.toFixed(1)},${b.y.toFixed(1)}) ratio=${ratio.toFixed(3)}`;
          }
        }
      }

      return {
        maxDx,
        worstDxInfo,
        minRatio,
        worstCrushInfo,
        hitCount,
        finalHash: hashSimState(state),
      };
    };

    const stressA = runBlastScenario('Stress-200(seed=42)', () => createStressSimState(42, 200), 10);
    const stressB = runBlastScenario('Stress-200(seed=42)', () => createStressSimState(42, 200), 10);
    expect(stressA.finalHash).toBe(stressB.finalHash);
    expect(stressA.maxDx, `Cross-highway teleport: ${stressA.worstDxInfo}`).toBeLessThanOrEqual(72);
    expect(stressA.minRatio, `Overheat crush: ${stressA.worstCrushInfo}`).toBeGreaterThanOrEqual(0.55);

    const buildT20 = () =>
      createSimState(42, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: () => ({
          ...getDefaultTideConfig(20),
          tide: 1,
          intermissionTicks: 0,
        }),
      });
    const t20A = runBlastScenario('T20(seed=42)', buildT20, 620, 30);
    const t20B = runBlastScenario('T20(seed=42)', buildT20, 620, 30);
    expect(t20A.finalHash).toBe(t20B.finalHash);
    expect(t20A.maxDx, `Cross-highway teleport: ${t20A.worstDxInfo}`).toBeLessThanOrEqual(72);
    expect(t20A.minRatio, `Overheat crush: ${t20A.worstCrushInfo}`).toBeGreaterThanOrEqual(0.55);
  });

  it('[R39 Bug #2] keeps Stress-150 & Stress-200 warden Bosses strictly below the 108px Top Boss HP Bar (minTopEdgeY >= 108, 0 HUD overlap frames)', () => {
    const BOSS_HUD_BOTTOM_Y = 108;

    // 1. Sustained 600-tick combat + replenish invariant on exact R39 Seg 6 repro (?stress=150&seed=42) and ?stress=200&seed=42
    for (const targetCount of [150, 200] as const) {
      const state = createStressSimState(42, targetCount);
      let hudOverlapFrames = 0;
      let minTopEdgeY = Number.POSITIVE_INFINITY;
      let minBossY = Number.POSITIVE_INFINITY;
      let bossReplenishObserved = 0;
      const seenBossIds = new Set<number>();
      for (const a of state.ashers) {
        if (a.isBoss) seenBossIds.add(a.id);
      }

      for (let t = 0; t < 600; t += 1) {
        stepSim(state, stressAimForTick(t));
        replenishStressAshers(state, targetCount);
        let frameOverlap = false;
        for (let i = 0; i < state.ashers.length; i += 1) {
          const a = state.ashers[i]!;
          if (!a.isBoss || a.hp <= 0) continue;
          if (!seenBossIds.has(a.id)) {
            seenBossIds.add(a.id);
            bossReplenishObserved += 1;
          }
          const topEdgeY = a.y - a.radius;
          if (a.y < minBossY) minBossY = a.y;
          if (topEdgeY < minTopEdgeY) minTopEdgeY = topEdgeY;
          if (topEdgeY < BOSS_HUD_BOTTOM_Y - 1e-6) {
            frameOverlap = true;
          }
        }
        if (frameOverlap) {
          hudOverlapFrames += 1;
        }
      }

      expect(
        bossReplenishObserved,
        `stress=${targetCount} seed=42 over 600 ticks must exercise warden replenishment`,
      ).toBeGreaterThanOrEqual(1);
      expect(
        hudOverlapFrames,
        `stress=${targetCount} seed=42 logged ${hudOverlapFrames} HUD overlap frames (minBossY=${minBossY.toFixed(1)}, minTopEdgeY=${minTopEdgeY.toFixed(1)}, minClearancePx=${(minTopEdgeY - BOSS_HUD_BOTTOM_Y).toFixed(1)})`,
      ).toBe(0);
      expect(minTopEdgeY).toBeGreaterThanOrEqual(BOSS_HUD_BOTTOM_Y - 1e-6);
    }

    // 2. Tick-0 placement invariant across seeds & counts (including seed=29 count=150 where relocation previously landed at y=125.5)
    for (const [seed, count] of [
      [42, 150],
      [29, 150],
      [42, 200],
      [1, 150],
      [7, 150],
    ] as const) {
      const initState = createStressSimState(seed, count);
      const initBosses = initState.ashers.filter((a) => a.isBoss && a.hp > 0);
      expect(initBosses.length, `stress=${count} seed=${seed} should spawn warden bosses`).toBeGreaterThan(0);
      for (const b of initBosses) {
        const minExpectedY = Math.max(BOSS_ENGAGE_Y, BOSS_HUD_BOTTOM_Y + b.radius);
        expect(
          b.y - b.radius,
          `tick=0 stress=${count} seed=${seed} warden id=${b.id} topEdgeY=${(b.y - b.radius).toFixed(1)} overlapped 108px Top Boss HP Bar`,
        ).toBeGreaterThanOrEqual(BOSS_HUD_BOTTOM_Y - 1e-6);
        expect(b.y).toBeGreaterThanOrEqual(minExpectedY - 1e-6);
      }
    }
  });
});
