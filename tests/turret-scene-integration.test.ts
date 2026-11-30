import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { turretDefToSimSpec } from '../src/sim/turretAdapter.ts';
import type { BladePhase, SimState } from '../src/sim/index.ts';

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
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public fillTriangleCalls = 0;
    public fillRectCalls = 0;
    public fillPathCalls = 0;
    public strokePathCalls = 0;
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { this.fillRectCalls += 1; return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { this.fillTriangleCalls += 1; return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { this.strokePathCalls += 1; return this; }
    public fillPath(): this { this.fillPathCalls += 1; return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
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
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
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
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
        },
      },
    };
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

interface SceneInternals {
  sim: SimState;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  worldGfx: { fillTriangleCalls: number; fillRectCalls: number; fillPathCalls: number };
  fxGfx: { fillTriangleCalls: number; fillRectCalls: number; fillPathCalls: number };
  impactRings: Array<{ active: boolean; endRadius: number }>;
  bladePhaseByProjId: Map<number, BladePhase>;
  cameras: { main: { scrollX: number; scrollY: number } };
  soundEngine: {
    canSynthesize: () => boolean;
    playTurretFire: (...args: unknown[]) => boolean;
    playMortarDetonate: (...args: unknown[]) => boolean;
    playBladeHoverOrReturn: (...args: unknown[]) => boolean;
  };
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

describe('6-Turret Scene Visual, Audio & Feel Integration', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '' },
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
    vi.restoreAllMocks();
  });

  it('wires cinderlob mortar launch, detonation audio/ring/shake, and charred burn zone rendering', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneInternals;

    s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.cinderlob);
    s.sim.turret.fireCooldown = 0;
    s.aimX = 270;
    s.aimY = 420;
    s.pointerDownLeft = true;

    vi.spyOn(s.soundEngine, 'canSynthesize').mockReturnValue(true);
    const fireSpy = vi.spyOn(s.soundEngine, 'playTurretFire').mockReturnValue(true);
    const detSpy = vi.spyOn(s.soundEngine, 'playMortarDetonate').mockReturnValue(true);

    // Step 1 frame -> fires delayed_mortar shell
    scene.update(16, 16.67);
    expect(s.sim.projectiles.some((p) => p.delivery === 'delayed_mortar')).toBe(true);
    expect(fireSpy).toHaveBeenCalledWith('delayed_mortar', expect.any(Boolean), expect.any(Number));

    // Advance 0.65s (39 frames) so the 0.50s mortar fuse detonates and spawns a BurnZone
    s.pointerDownLeft = false;
    for (let i = 1; i <= 40; i += 1) {
      scene.update(16 + i * 16.67, 16.67);
    }

    expect(s.sim.burnZones.length).toBeGreaterThanOrEqual(1);
    expect(detSpy).toHaveBeenCalled();
    expect(s.impactRings.some((r) => r.active && r.endRadius >= 60)).toBe(true);
    expect(Math.hypot(s.cameras.main.scrollX, s.cameras.main.scrollY)).toBeLessThanOrEqual(6.5);

    // Render frame with active burnZone must use zero-earcut primitives
    const worldPathsBefore = s.worldGfx.fillPathCalls;
    scene.update(900, 16.67);
    expect(s.worldGfx.fillPathCalls).toBe(worldPathsBefore);

    s.events.emit('shutdown');
  });

  it('wires tidereel returning_blade outbound -> hover -> return audio transitions and cleans up map', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneInternals;

    s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.tidereel);
    s.sim.turret.fireCooldown = 0;
    s.aimX = 270;
    s.aimY = 580;
    s.pointerDownLeft = true;

    const bladeAudioSpy = vi.spyOn(s.soundEngine, 'playBladeHoverOrReturn');

    scene.update(16, 16.67);
    expect(s.sim.projectiles.some((p) => p.delivery === 'returning_blade')).toBe(true);

    // Stop firing and advance until blade reaches apex, hovers (0.45s), returns, and despawns
    s.pointerDownLeft = false;
    for (let i = 1; i <= 140; i += 1) {
      scene.update(16 + i * 16.67, 16.67);
    }

    const phases = bladeAudioSpy.mock.calls.map((c) => c[0]);
    expect(phases).toContain('hover');
    expect(phases).toContain('return');
    expect(s.bladePhaseByProjId.size).toBe(0);

    s.events.emit('shutdown');
  });

  it('renders all 6 canonical turrets cleanly with bespoke delivery visuals and zero-shake rapid_stream', () => {
    const turretIds: readonly TurretId[] = [
      'ashrain',
      'ridgebreaker',
      'mawbore',
      'ashlance',
      'cinderlob',
      'tidereel',
    ];

    for (const id of turretIds) {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneInternals;

      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[id]);
      s.sim.turret.fireCooldown = 0;
      s.aimX = 270;
      s.aimY = 460;
      s.pointerDownLeft = true;

      const fxPathsBefore = s.fxGfx.fillPathCalls;
      scene.update(16, 16.67);
      scene.update(33, 16.67);

      expect(s.sim.projectiles.length).toBeGreaterThan(0);
      expect(s.fxGfx.fillPathCalls).toBe(fxPathsBefore);
      if (id === 'ashrain') {
        expect(Math.hypot(s.cameras.main.scrollX, s.cameras.main.scrollY)).toBe(0);
      } else {
        expect(Math.hypot(s.cameras.main.scrollX, s.cameras.main.scrollY)).toBeLessThanOrEqual(6.5);
      }

      s.events.emit('shutdown');
    }
  });
});
