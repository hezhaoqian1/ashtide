import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SWARM_LOD_CRAWLER_FAR_STROKE_HEX,
  SWARM_LOD_CRAWLER_NEAR_STROKE_HEX,
  SWARM_LOD_DEFAULT_RIM_EXPAND_PX,
  SWARM_LOD_ROUTINE_RIM_EXPAND_PX,
  SWARM_LOD_SPRINTER_FAR_STROKE_HEX,
  SWARM_LOD_SPRINTER_NEAR_STROKE_HEX,
  computeBossVisualRadius,
  createSwarmLodHullOutlineScratch,
  resolveSwarmLodHullOutline,
  type BossSilhouetteExtents,
} from '../src/render/index.ts';
import { DEFENSE_LINE_Y, WORLD_HEIGHT, WORLD_WIDTH } from '../src/sim/constants.ts';
import type { Asher, SimState } from '../src/sim/types.ts';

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
    public depth = 0;
    public setDepth(d: number): this { this.depth = d; return this; }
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

interface SceneSilhouetteInternals {
  sim: SimState;
  damageNumberPool: {
    setBossSilhouetteExclusion: (
      x: number,
      y: number,
      radius: number,
      ext?: BossSilhouetteExtents,
    ) => void;
    clearBossSilhouetteExclusion: () => void;
  };
  syncDamageNumberBossSilhouette: (renderAlpha?: number, activeBossOverride?: Asher | null) => void;
  events: { emit: (event: string) => void };
}

describe('Breachfang front-shield silhouette clearance & resolveSwarmLodHullOutline', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('expands Breachfang Form 1/2 bottom silhouette extent to clear active front cyan shield arc (1.08r + 11px) while keeping Form 3 1.38r intact', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneSilhouetteInternals;
    try {
      const spy = vi.spyOn(s.damageNumberPool, 'setBossSilhouetteExclusion');
      s.sim.phase = 'combat';

      // Form 1 Breachfang WITH active shield at r=44 (visualRadius=44):
      // 1.30 * 44 = 57.2px < front shield outer edge 1.08 * 44 + 11 = 58.52px (+1.32px expansion).
      const shieldedF1 = {
        id: 901,
        kind: 'tidebringer-breachfang',
        tidebringerId: 'tidebringer-breachfang',
        archetype: 'warden',
        isBoss: true,
        formIndex: 1,
        x: 270,
        y: 360,
        vx: 0,
        vy: 0,
        radius: 44,
        hp: 800,
        maxHp: 1000,
        shield: 180,
        maxShield: 200,
      } as unknown as Asher;
      s.sim.ashers = [shieldedF1];
      s.syncDamageNumberBossSilhouette(1, shieldedF1);

      expect(spy).toHaveBeenCalledTimes(1);
      const visR = computeBossVisualRadius(44);
      const extF1Shield = spy.mock.calls[0]![3]!;
      expect(visR).toBe(44);
      expect(extF1Shield.bottomExtent).toBeCloseTo(visR * 1.08 + 11, 6);
      expect(extF1Shield.bottomExtent).toBeGreaterThan(visR * 1.3);

      // Form 1 Breachfang WITHOUT shield (or non-finite +Infinity / NaN shield) stays at main's canonical 1.30 * visualRadius
      for (const badShield of [0, Number.POSITIVE_INFINITY, Number.NaN]) {
        spy.mockClear();
        const unshieldedF1 = { ...shieldedF1, shield: badShield } as unknown as Asher;
        s.syncDamageNumberBossSilhouette(1, unshieldedF1);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0]![3]!.bottomExtent).toBeCloseTo(visR * 1.3, 6);
      }

      // Form 3 Breachfang keeps full 1.38 * visualRadius jaw/fang clearance
      spy.mockClear();
      const f3 = { ...shieldedF1, formIndex: 3, radius: 44, shield: 0 } as unknown as Asher;
      const visR3 = computeBossVisualRadius(44);
      s.syncDamageNumberBossSilhouette(1, f3);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]![3]!.bottomExtent).toBeCloseTo(visR3 * 1.38, 6);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('resolveSwarmLodHullOutline slims distant routine swarm_lod crawlers/sprinters zero-GC while preserving all elites, Bosses, near-line units, and #7..#12 expansion species', () => {
    const scratch = createSwarmLodHullOutlineScratch();

    // Distant routine crawler in swarm_lod -> slimmed to 1.15px & depth-interpolated calm stroke
    const farCrawler = resolveSwarmLodHullOutline(
      { archetype: 'crawler', kind: 'ash-dragger', isBoss: false, y: 66, radius: 12 },
      'swarm_lod',
      0xa9aeb5,
      12,
      66,
      DEFENSE_LINE_Y,
      scratch,
    );
    expect(farCrawler).toBe(scratch);
    expect(farCrawler.isDecluttered).toBe(true);
    expect(farCrawler.rimExpandPx).toBe(SWARM_LOD_ROUTINE_RIM_EXPAND_PX);
    expect(farCrawler.outerRadius).toBeCloseTo(12 + SWARM_LOD_ROUTINE_RIM_EXPAND_PX, 6);
    expect(farCrawler.strokeColor).toBe(SWARM_LOD_CRAWLER_FAR_STROKE_HEX);

    // Near boundary routine sprinter in swarm_lod approaches near stroke monotonically
    const nearSprinter = resolveSwarmLodHullOutline(
      { archetype: 'sprinter', kind: 'ash-mite', isBoss: false, y: DEFENSE_LINE_Y - 221, radius: 10 },
      'swarm_lod',
      0xf59e0b,
      10,
      DEFENSE_LINE_Y - 221,
      DEFENSE_LINE_Y,
      scratch,
    );
    expect(nearSprinter.isDecluttered).toBe(true);
    expect(nearSprinter.strokeColor).toBe(SWARM_LOD_SPRINTER_NEAR_STROKE_HEX);
    expect(SWARM_LOD_SPRINTER_FAR_STROKE_HEX).not.toBe(SWARM_LOD_SPRINTER_NEAR_STROKE_HEX);
    expect(SWARM_LOD_CRAWLER_FAR_STROKE_HEX).not.toBe(SWARM_LOD_CRAWLER_NEAR_STROKE_HEX);

    // Near-breach, shielded, armored, Boss, and #7..#12 species stay strictly untouched (r + 1.8px)
    const untouchedCases = [
      { archetype: 'crawler' as const, kind: 'ash-dragger', isBoss: false, y: DEFENSE_LINE_Y - 120, radius: 12 },
      { archetype: 'crawler' as const, kind: 'ash-dragger', isBoss: false, y: 200, radius: 12, shield: 20, maxShield: 20 },
      { archetype: 'crawler' as const, kind: 'ash-dragger', isBoss: false, y: 200, radius: 12, armor: 15 },
      { archetype: 'crawler' as const, kind: 'kiln-ram', isBoss: false, y: 200, radius: 14 },
      { archetype: 'warden' as const, kind: 'tidebringer-breachfang', isBoss: true, y: 200, radius: 38 },
    ];
    for (const ent of untouchedCases) {
      const res = resolveSwarmLodHullOutline(ent, 'swarm_lod', 0xa9aeb5, ent.radius, ent.y, DEFENSE_LINE_Y, scratch);
      expect(res.isDecluttered).toBe(false);
      expect(res.rimExpandPx).toBe(SWARM_LOD_DEFAULT_RIM_EXPAND_PX);
      expect(res.strokeColor).toBe(0xa9aeb5);
    }
  });
});
