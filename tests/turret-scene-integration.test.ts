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
  pointerDownRight: boolean;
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

    // Suppress hands-free auto-fire via cool-pause (pointerDownRight) so Tide 1 ash-draggers
    // entering TOP_ENGAGE_Y (speed 46 in 10eb863, crossing around frame 130) do not launch a second blade.
    s.pointerDownLeft = false;
    s.pointerDownRight = true;
    let despawnFrame = -1;
    for (let i = 1; i <= 140; i += 1) {
      scene.update(16 + i * 16.67, 16.67);
      if (despawnFrame === -1 && s.sim.projectiles.length === 0) {
        despawnFrame = i;
        expect(s.bladePhaseByProjId.size).toBe(0);
      }
    }

    const phases = bladeAudioSpy.mock.calls.map((c) => c[0]);
    expect(despawnFrame).toBeGreaterThan(0);
    expect(despawnFrame).toBeLessThan(140);
    expect(phases).toContain('hover');
    expect(phases).toContain('return');
    expect(s.sim.projectiles.length).toBe(0);
    expect(s.bladePhaseByProjId.size).toBe(0);

    s.events.emit('shutdown');
  });

  it('prunes expired returning_blade entries from bladePhaseByProjId immediately even when other blades or non-blade projectiles stay in flight or on early shutdown', () => {
    // Case A: Overlapping blades — Blade #1 expires while Blade #2 is still in flight
    const sceneA = new AshtideScene();
    sceneA.create();
    const sA = sceneA as unknown as SceneInternals;

    sA.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.tidereel);
    sA.sim.turret.fireCooldown = 0;
    sA.aimX = 270;
    sA.aimY = 580;
    sA.pointerDownLeft = true;
    sceneA.update(16, 16.67);
    const firstBladeId = sA.sim.projectiles.find((p) => p.delivery === 'returning_blade')?.id;
    expect(firstBladeId).toBeDefined();
    expect(sA.bladePhaseByProjId.size).toBe(1);

    // Advance until Blade #1 is hovering, then fire Blade #2 while Blade #1 is still alive
    sA.pointerDownLeft = false;
    sA.pointerDownRight = true;
    let frame = 1;
    for (; frame <= 36; frame += 1) {
      sceneA.update(16 + frame * 16.67, 16.67);
    }
    expect(sA.sim.projectiles.some((p) => p.id === firstBladeId)).toBe(true);

    sA.pointerDownRight = false;
    sA.pointerDownLeft = true;
    sA.sim.turret.fireCooldown = 0;
    frame += 1;
    sceneA.update(16 + frame * 16.67, 16.67);
    const secondBladeId = sA.sim.projectiles.find(
      (p) => p.delivery === 'returning_blade' && p.id !== firstBladeId,
    )?.id;
    expect(secondBladeId).toBeDefined();
    expect(sA.bladePhaseByProjId.size).toBe(2);

    // Pause firing and advance until Blade #1 despawns while Blade #2 is still in flight
    sA.pointerDownLeft = false;
    sA.pointerDownRight = true;
    for (let step = 0; step < 40; step += 1) {
      frame += 1;
      sceneA.update(16 + frame * 16.67, 16.67);
      if (!sA.sim.projectiles.some((p) => p.id === firstBladeId)) {
        break;
      }
    }
    expect(sA.sim.projectiles.some((p) => p.id === firstBladeId)).toBe(false);
    expect(sA.sim.projectiles.some((p) => p.id === secondBladeId)).toBe(true);
    // Strict 1:1 lifecycle invariant: expired Blade #1 must be pruned immediately!
    expect(sA.bladePhaseByProjId.size).toBe(1);
    expect(sA.bladePhaseByProjId.has(firstBladeId!)).toBe(false);
    expect(sA.bladePhaseByProjId.has(secondBladeId!)).toBe(true);

    // Advance until Blade #2 also finishes returning
    for (let step = 0; step < 80; step += 1) {
      frame += 1;
      sceneA.update(16 + frame * 16.67, 16.67);
      if (sA.sim.projectiles.length === 0) {
        break;
      }
    }
    expect(sA.sim.projectiles.length).toBe(0);
    expect(sA.bladePhaseByProjId.size).toBe(0);
    sA.events.emit('shutdown');

    // Case B: Returning blade expires while a non-blade projectile stays alive in sim.projectiles
    const sceneB = new AshtideScene();
    sceneB.create();
    const sB = sceneB as unknown as SceneInternals;

    sB.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.tidereel);
    sB.sim.turret.fireCooldown = 0;
    sB.aimX = 270;
    sB.aimY = 580;
    sB.pointerDownLeft = true;
    sceneB.update(16, 16.67);
    const bladeBId = sB.sim.projectiles.find((p) => p.delivery === 'returning_blade')?.id;
    expect(bladeBId).toBeDefined();

    // Inject a slow non-blade projectile (e.g., ricochet/slug) that outlives Blade B
    sB.sim.projectiles.push({
      id: 99991,
      weaponId: 'tidereel',
      x: 270,
      y: 780,
      prevX: 270,
      prevY: 780,
      vx: 0,
      vy: -60,
      radius: 4,
      damage: 10,
      baseDamage: 10,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 1,
      hitIds: [],
      lifeTicks: 0,
      delivery: 'pierce_slug',
    });

    sB.pointerDownLeft = false;
    sB.pointerDownRight = true;
    for (let step = 1; step <= 80; step += 1) {
      sceneB.update(16 + step * 16.67, 16.67);
      if (!sB.sim.projectiles.some((p) => p.id === bladeBId)) {
        break;
      }
    }
    expect(sB.sim.projectiles.some((p) => p.id === bladeBId)).toBe(false);
    expect(sB.sim.projectiles.some((p) => p.id === 99991)).toBe(true);
    expect(sB.bladePhaseByProjId.size).toBe(0);
    sB.events.emit('shutdown');

    // Case C: Early shutdown while returning blade is mid-flight clears map immediately
    const sceneC = new AshtideScene();
    sceneC.create();
    const sC = sceneC as unknown as SceneInternals;
    sC.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.tidereel);
    sC.sim.turret.fireCooldown = 0;
    sC.aimX = 270;
    sC.aimY = 580;
    sC.pointerDownLeft = true;
    sceneC.update(16, 16.67);
    expect(sC.bladePhaseByProjId.size).toBe(1);
    sC.events.emit('shutdown');
    expect(sC.bladePhaseByProjId.size).toBe(0);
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
