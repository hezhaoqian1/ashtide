import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  TURRET_X,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Headless Phaser Scene Harness (Zero DOM / Zero Network)
// ---------------------------------------------------------------------------

const { MockSceneBase } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Array<(...args: unknown[]) => void>>();
    public on(ev: string, fn: (...args: unknown[]) => void): this {
      const list = this.map.get(ev) ?? [];
      list.push(fn);
      this.map.set(ev, list);
      return this;
    }
    public once(ev: string, fn: (...args: unknown[]) => void): this {
      return this.on(ev, fn);
    }
    public off(ev: string, fn?: (...args: unknown[]) => void): this {
      if (!fn) {
        this.map.delete(ev);
        return this;
      }
      const list = this.map.get(ev);
      if (list) this.map.set(ev, list.filter((f) => f !== fn));
      return this;
    }
    public emit(ev: string, ...args: unknown[]): boolean {
      const list = this.map.get(ev);
      if (!list) return false;
      for (const fn of [...list]) fn(...args);
      return true;
    }
    public removeAllListeners(): this {
      this.map.clear();
      return this;
    }
  }

  class DummyGraphics {
    public depth = 0;
    public visible = true;
    public alpha = 1;
    public clear(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillCircle(): this { return this; }
    public fillTriangle(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public fillPath(): this { return this; }
    public strokePath(): this { return this; }
    public destroy(): void {}
  }

  class DummyText {
    public text = '';
    public visible = true;
    public alpha = 1;
    public style = { color: '#ffffff', setColor: () => {} };
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public setPosition(): this { return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setStyle(): this { return this; }
    public setFontSize(): this { return this; }
    public setWordWrapWidth(): this { return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setScrollFactor(): this { return this; }
    public destroy(): void {}
  }

  class MockSimpleObj {
    public visible = true;
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(): this { return this; }
    public setPosition(): this { return this; }
    public setScale(): this { return this; }
    public setSize(): this { return this; }
    public setInteractive(): this { return this; }
    public disableInteractive(): this { return this; }
    public on(): this { return this; }
    public off(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public events = new Emitter();
    public scale = Object.assign(new Emitter(), { width: 540, height: 960, refresh: () => {} });
    public time = { now: 0 };
    public textures = { exists: () => true, remove: () => {} };
    public cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        width: 540,
        height: 960,
        setViewport: () => {},
        setScroll: () => {},
        setBackgroundColor: () => {},
        setZoom: () => {},
      },
    };
    public input = Object.assign(new Emitter(), {
      activePointer: { x: 270, y: 400, worldX: 270, worldY: 400, isDown: false, leftButtonDown: () => false, rightButtonDown: () => false, pointerType: 'mouse' },
      keyboard: Object.assign(new Emitter(), {
        addKey: () => ({ isDown: false, on: () => {}, reset: () => {} }),
        createCursorKeys: () => ({}),
        on: () => {},
        off: () => {},
        resetKeys: () => {},
      }),
      mouse: { disableContextMenu: () => {} },
      setDefaultCursor: () => {},
      addPointer: () => {},
    });
    public game = {
      events: new Emitter(),
      loop: { actualFps: 60 },
      canvas: {
        style: { cursor: 'default', touchAction: 'none' },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 540, height: 960 }),
      },
      renderer: { type: 2 },
    };
    public add = {
      graphics: () => new DummyGraphics(),
      text: () => new DummyText(),
      image: () => new MockSimpleObj(),
      zone: () => new MockSimpleObj(),
      container: () => ({
        add: () => {},
        setDepth: () => {},
        setVisible: () => {},
        setPosition: () => {},
        destroy: () => {},
      }),
      rectangle: () => ({
        setOrigin: () => ({ setDepth: () => ({ setVisible: () => ({ setAlpha: () => ({}) }) }) }),
        setDepth: () => {},
        setVisible: () => {},
        setFillStyle: () => {},
        setStrokeStyle: () => {},
        setInteractive: () => ({ on: () => {} }),
        destroy: () => {},
      }),
    };
    public make = {
      graphics: () => new DummyGraphics(),
    };
    constructor(_cfg?: unknown) {}
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    AUTO: 0,
    CANVAS: 1,
    WEBGL: 2,
    Scale: { FIT: 3, CENTER_BOTH: 1, Events: { RESIZE: 'resize' } },
    Scenes: { Events: { PAUSE: 'pause', SLEEP: 'sleep', SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Core: { Events: { BLUR: 'blur', HIDDEN: 'hidden', PAUSE: 'pause', RESUME: 'resume', VISIBLE: 'visible' } },
    Geom: {
      Rectangle: class {
        public x: number;
        public y: number;
        public width: number;
        public height: number;
        constructor(x = 0, y = 0, width = 0, height = 0) {
          this.x = x;
          this.y = y;
          this.width = width;
          this.height = height;
        }
        public static Contains(
          rect: { x: number; y: number; width: number; height: number },
          px: number,
          py: number,
        ): boolean {
          return px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height;
        }
      },
    },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          SHIFT: 16,
          ESC: 27,
          R: 82,
          H: 72,
          M: 77,
          P: 80,
          Q: 81,
          E: 69,
          W: 87,
          S: 83,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
        },
      },
    },
  },
}));

import { AshtideScene, fillThickLineFast } from '../src/game/AshtideScene.ts';

interface BlastBandView {
  active: boolean;
  bright?: boolean;
  elapsedMs: number;
  lifeMs: number;
  startY: number;
  endY: number;
}

interface ImpactRingView {
  active: boolean;
  bright?: boolean;
}

interface ParticleView {
  active: boolean;
  kind: string;
  bright?: boolean;
}

interface SceneInternals {
  sim: SimState;
  blastBands: BlastBandView[];
  impactRings: ImpactRingView[];
  particles: ParticleView[];
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  externalSceneBrightLockMs: number;
  sceneBrightOpenedThisFrame: boolean;
  consumeSimEvents(events: readonly SimEvent[]): void;
  resetTransientWorldFxPools(preserveCooldown?: boolean): void;
  updateVisualEffects(dtMs: number, rawDtMs: number, simAdvanceMs: number): void;
  shutdown?(): void;
}

const mountedScenes: AshtideScene[] = [];

afterEach(() => {
  while (mountedScenes.length > 0) {
    const sc = mountedScenes.pop()!;
    try {
      (sc as unknown as SceneInternals).shutdown?.();
    } catch {
      // ignore teardown errors in headless mock
    }
  }
});

function mountScene(): SceneInternals {
  const scene = new AshtideScene();
  mountedScenes.push(scene);
  scene.create();
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.resetTransientWorldFxPools(false);
  return s;
}

function makeBoss(id = 9501): Asher {
  return {
    id,
    kind: 'tidebringer-ashencrown',
    name: 'Test Boss',
    archetype: 'armored',
    x: TURRET_X,
    y: 260,
    vx: 0,
    vy: 0,
    radius: 34,
    hp: 1000,
    maxHp: 1000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.3,
    speed: 0,
    contactDamage: 20,
    reward: 100,
    isBoss: true,
    tidebringerId: 'tidebringer-ashencrown',
    formIndex: 2,
    hitFlashMs: 0,
  };
}

function armActiveCrossPoolLock(s: SceneInternals): void {
  s.hitImpactRingBrightCooldownMs = 290;
  s.sparkBrightCooldownMs = 290;
  s.externalSceneBrightLockMs = 290;
  s.sceneBrightOpenedThisFrame = false;
}

// ---------------------------------------------------------------------------
// 1. [R135-1 · P1] Full-highway blastBand cross-pool 340ms anti-strobe lock
// ---------------------------------------------------------------------------

describe('Core Slice T — R135-1 [P1]: heat_flare & overheat_blast blastBand honors 340ms cross-pool anti-strobe lock', () => {
  it('T1A: armed 340ms cross-pool lock throttles heat_flare blastBand (bright=false) for both cool-relief & overheated paths and keeps sceneBrightOpenedThisFrame=false', () => {
    for (const overheated of [false, true] as const) {
      const s = mountScene();
      const boss = makeBoss(9501);
      s.sim.ashers = [boss];
      s.sim.turret.overheated = overheated;
      s.sim.tick = 23;
      armActiveCrossPoolLock(s);

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 23,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 20,
          counterplayBreak: false,
        } as unknown as SimEvent,
      ]);

      const activeBands = s.blastBands.filter((b) => b.active);
      const activeRings = s.impactRings.filter((r) => r.active);
      expect(activeBands.length, `heat_flare(overheated=${overheated}) spawns blastBand`).toBe(1);
      expect(
        activeBands.every((b) => b.bright === false),
        `heat_flare(overheated=${overheated}) blastBand MUST honor armed 340ms cross-pool lock`,
      ).toBe(true);
      expect(activeRings.every((r) => r.bright === false)).toBe(true);
      expect(s.sceneBrightOpenedThisFrame).toBe(false);
    }
  });

  it('T1B: cold heat_flare opens bright blastBand & locks cross-pool, then next-tick overheat_blast (<340ms) MUST spawn bright=false (no 2 simultaneous bright curtains)', () => {
    const s = mountScene();
    const boss = makeBoss(9502);
    s.sim.ashers = [boss];
    s.sim.turret.overheated = true;
    s.sim.tick = 23;

    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 23,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 20,
        counterplayBreak: false,
      } as unknown as SimEvent,
    ]);

    const firstBands = s.blastBands.filter((b) => b.active);
    expect(firstBands.length).toBe(1);
    expect(firstBands[0]!.bright).toBe(true);
    expect(s.hitImpactRingBrightCooldownMs).toBe(340);
    expect(s.sceneBrightOpenedThisFrame).toBe(true);

    s.updateVisualEffects(16, 16, 16);
    s.sim.tick = 24;
    s.sceneBrightOpenedThisFrame = false;

    s.consumeSimEvents([
      {
        type: 'overheat_blast',
        tick: 24,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        radius: 180,
      } as unknown as SimEvent,
    ]);

    const activeBands = s.blastBands.filter((b) => b.active);
    const brightBands = activeBands.filter((b) => b.bright !== false);
    expect(activeBands.length).toBe(2);
    expect(brightBands.length, 'at most 1 bright full-highway blastBand within 340ms').toBe(1);
    const newestBand = activeBands.find((b) => b.elapsedMs === 0);
    expect(newestBand).toBeDefined();
    expect(newestBand!.bright, 'next-tick overheat_blast band MUST be throttled').toBe(false);
    expect(s.sceneBrightOpenedThisFrame).toBe(false);
  });

  it('T1C: cold overheat_blast opens bright blastBand + compound sparks + locks cross-pool, then next-tick overheat_blast or heat_flare (<340ms) MUST spawn bright=false', () => {
    const s = mountScene();
    const boss = makeBoss(9503);
    s.sim.ashers = [boss];
    s.sim.tick = 30;

    s.consumeSimEvents([
      {
        type: 'overheat_blast',
        tick: 30,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        radius: 180,
      } as unknown as SimEvent,
    ]);

    const initialBands = s.blastBands.filter((b) => b.active);
    const initialSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
    expect(initialBands.length).toBe(1);
    expect(initialBands[0]!.bright).toBe(true);
    expect(initialSparks.length).toBe(20);
    expect(initialSparks.every((p) => p.bright === true)).toBe(true);
    expect(s.hitImpactRingBrightCooldownMs).toBe(340);
    expect(s.sceneBrightOpenedThisFrame).toBe(true);

    s.updateVisualEffects(16, 16, 16);
    s.sim.tick = 31;
    s.sceneBrightOpenedThisFrame = false;

    s.consumeSimEvents([
      {
        type: 'overheat_blast',
        tick: 31,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        radius: 180,
      } as unknown as SimEvent,
      {
        type: 'boss_ability',
        tick: 31,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 20,
        counterplayBreak: false,
      } as unknown as SimEvent,
    ]);

    const freshBands = s.blastBands.filter((b) => b.active && b.elapsedMs === 0);
    expect(freshBands.length).toBe(2);
    expect(freshBands.every((b) => b.bright === false)).toBe(true);
    expect(s.sceneBrightOpenedThisFrame).toBe(false);
  });

  it('T1D: resetTransientWorldFxPools(true) preserves 340ms blastBand cooldown even after active blastBands are cleared, and resumes bright after 340ms', () => {
    const s = mountScene();
    const boss = makeBoss(9504);
    s.sim.ashers = [boss];
    s.sim.tick = 40;

    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 40,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 20,
        counterplayBreak: false,
      } as unknown as SimEvent,
    ]);
    expect(s.blastBands.filter((b) => b.active && b.bright !== false).length).toBe(1);

    s.updateVisualEffects(16, 16, 16);
    s.resetTransientWorldFxPools(true);
    expect(s.blastBands.filter((b) => b.active).length).toBe(0);

    // Even re-entering on same tick 40 or tick 41 after preserveCooldown reset MUST stay bright=false
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 40,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 20,
        counterplayBreak: false,
      } as unknown as SimEvent,
    ]);
    const postResetBands = s.blastBands.filter((b) => b.active);
    expect(postResetBands.length).toBe(1);
    expect(postResetBands[0]!.bright, 'preserveCooldown=true MUST keep blastBand throttled').toBe(false);

    // Advance past full 340ms refractory window -> bright resumes cleanly
    s.updateVisualEffects(340, 340, 340);
    s.sim.tick = 62;
    s.consumeSimEvents([
      {
        type: 'overheat_blast',
        tick: 62,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        radius: 180,
      } as unknown as SimEvent,
    ]);
    const resumedBand = s.blastBands.find((b) => b.active && b.elapsedMs === 0);
    expect(resumedBand).toBeDefined();
    expect(resumedBand!.bright, 'bright blastBand resumes after 340ms cooldown expires').toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. [R135-5 · P2] fillThickLineFast two-sided huge-segment (>= 1e16) clip precision
// ---------------------------------------------------------------------------

interface TriRecord {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function makeTriMock() {
  const tris: TriRecord[] = [];
  let nanCount = 0;
  const g = {
    fillStyle(_c: number, _a?: number) {
      return g;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      if (
        !Number.isFinite(x0) ||
        !Number.isFinite(y0) ||
        !Number.isFinite(x1) ||
        !Number.isFinite(y1) ||
        !Number.isFinite(x2) ||
        !Number.isFinite(y2)
      ) {
        nanCount += 1;
      }
      tris.push({ x0, y0, x1, y1, x2, y2 });
      return g;
    },
  };
  return {
    g: g as unknown as Parameters<typeof fillThickLineFast>[0],
    tris,
    getNanCount: () => nanCount,
    bounds: () => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const t of tris) {
        minX = Math.min(minX, t.x0, t.x1, t.x2);
        maxX = Math.max(maxX, t.x0, t.x1, t.x2);
        minY = Math.min(minY, t.y0, t.y1, t.y2);
        maxY = Math.max(maxY, t.y0, t.y1, t.y2);
      }
      return { minX, maxX, minY, maxY };
    },
  };
}

const HIGHWAY_CLIP = { minX: 0, maxX: 540, minY: 0, maxY: 960 } as const;

describe('Core Slice T — R135-5 [P2]: fillThickLineFast two-sided huge-segment float64 precision', () => {
  it('T2A: two-sided huge horizontal lines (-1e18..1e18, -1e160..1e160, -1e308..1e308, reversed) span exact [0, 540] with 0 truncation and 0 NaN', () => {
    const cases: ReadonlyArray<readonly [number, number, number, number, string]> = [
      [-1e18, 300, 1e18, 300, '-1e18..1e18'],
      [-1e160, 300, 1e160, 300, '-1e160..1e160'],
      [1e160, 300, -1e160, 300, 'reversed 1e160..-1e160'],
      [-1e308, 300, 1e308, 300, '-1e308..1e308'],
    ];
    for (const [x0, y0, x1, y1, label] of cases) {
      const m = makeTriMock();
      const ok = fillThickLineFast(m.g, x0, y0, x1, y1, 6, 0xff0000, 1, HIGHWAY_CLIP);
      expect(ok, `${label} must render`).toBe(true);
      expect(m.tris.length, `${label} emits clipped triangles`).toBeGreaterThanOrEqual(2);
      expect(m.getNanCount(), `${label} emits 0 NaN`).toBe(0);
      const b = m.bounds();
      expect(b.minX, `${label} minX`).toBeCloseTo(0, 6);
      expect(b.maxX, `${label} maxX (no 28px float64 cancellation)`).toBeCloseTo(540, 6);
      expect(b.minY, `${label} minY`).toBeCloseTo(297, 6);
      expect(b.maxY, `${label} maxY`).toBeCloseTo(303, 6);
    }
  });

  it('T2B: two-sided huge vertical lines (-1e160..1e160, -1e308..1e308) span exact [0, 960] with 0 NaN', () => {
    for (const mag of [1e18, 1e160, 1e308]) {
      const m = makeTriMock();
      const ok = fillThickLineFast(m.g, 270, -mag, 270, mag, 6, 0x00ff00, 1, HIGHWAY_CLIP);
      expect(ok, `vertical mag=${mag} must render`).toBe(true);
      expect(m.getNanCount()).toBe(0);
      const b = m.bounds();
      expect(b.minX).toBeCloseTo(267, 6);
      expect(b.maxX).toBeCloseTo(273, 6);
      expect(b.minY).toBeCloseTo(0, 6);
      expect(b.maxY).toBeCloseTo(960, 6);
    }
  });

  it('T2C: two-sided huge angled & asymmetric lines (-1e160..-1e160 -> 1e160..1e160, asymmetric 1:3, near-horizontal 1e18, -1e308..1e308) clip accurately to clipBounds', () => {
    // 45-degree diagonal y = x through (0,0) -> (540,540)
    for (const [x0, y0, x1, y1, label] of [
      [-1e160, -1e160, 1e160, 1e160, 'sym diag 1e160'],
      [-1e160, -1e160, 3e160, 3e160, 'asym diag 1e160..3e160'],
      [-1e308, -1e308, 1e308, 1e308, 'sym diag 1e308'],
    ] as const) {
      const m = makeTriMock();
      const ok = fillThickLineFast(m.g, x0, y0, x1, y1, 6, 0x38bdf8, 1, HIGHWAY_CLIP);
      expect(ok, `${label} must render`).toBe(true);
      expect(m.getNanCount()).toBe(0);
      const b = m.bounds();
      expect(b.minX, `${label} minX`).toBeCloseTo(0, 4);
      expect(b.maxX, `${label} maxX`).toBeCloseTo(540, 4);
      expect(b.minY, `${label} minY`).toBeCloseTo(0, 4);
      expect(b.maxY, `${label} maxY`).toBeCloseTo(540 + 3 * Math.SQRT2, 3);
    }

    // Near-horizontal angled line (-1e18, 300) -> (1e18, 300 + 1e-6)
    const nh = makeTriMock();
    expect(fillThickLineFast(nh.g, -1e18, 300, 1e18, 300 + 1e-6, 6, 0xfbbf24, 1, HIGHWAY_CLIP)).toBe(true);
    expect(nh.getNanCount()).toBe(0);
    const nhb = nh.bounds();
    expect(nhb.minX).toBeCloseTo(0, 6);
    expect(nhb.maxX).toBeCloseTo(540, 6);
    expect(nhb.minY).toBeCloseTo(297, 5);
    expect(nhb.maxY).toBeCloseTo(303, 5);
  });

  it('T2D: two-sided huge segments that miss clipBounds cleanly return false with 0 triangles', () => {
    const misses: ReadonlyArray<readonly [number, number, number, number, string]> = [
      [-1e160, 0, 1e160, 1e160, 'passes way below clipBounds at x=0'],
      [-1e18, 0, 1e18, 2000, 'y(0)=1000 misses maxY=960'],
      [1e160, 300, 2e160, 300, 'strictly right of clipBounds'],
      [-1e308, -1e308, -1e160, -1e160, 'strictly top-left of clipBounds'],
    ];
    for (const [x0, y0, x1, y1, label] of misses) {
      const m = makeTriMock();
      expect(fillThickLineFast(m.g, x0, y0, x1, y1, 6, 0xff0000, 1, HIGHWAY_CLIP), label).toBe(false);
      expect(m.tris.length, `${label} draws 0 tris`).toBe(0);
      expect(m.getNanCount()).toBe(0);
    }
  });

  it('T2E: asymmetric huge non-power-of-2-slope lines (1e17..1e150 ratios) render with exact sub-pixel intercept and zero lateral drift', () => {
    // 1. y = 1.25x through (0,0) -> (540, 675), 100x asymmetric endpoints
    {
      const m = makeTriMock();
      expect(fillThickLineFast(m.g, -1e19, -1.25e19, 1e21, 1.25e21, 6, 0xff0000, 1, HIGHWAY_CLIP)).toBe(true);
      expect(m.getNanCount()).toBe(0);
      const b = m.bounds();
      expect(b.minX).toBeCloseTo(0, 4);
      expect(b.maxX).toBeCloseTo(540, 4);
      expect(b.minY).toBeCloseTo(0, 4);
      expect(b.maxY).toBeCloseTo(675 + 3 / Math.cos(Math.atan(1.25)), 2);
    }
    // 2. y = 3x through (0,0) -> (320, 960), 1000x asymmetric endpoints
    for (const [x0, y0, x1, y1, label] of [
      [-1e19, -3e19, 1e22, 3e22, 'y=3x 1e19..1e22'],
      [-1e18, -3e18, 1e21, 3e21, 'y=3x 1e18..1e21'],
      [-1e17, -3e17, 1e21, 3e21, 'y=3x 1e17..1e21'],
    ] as const) {
      const m = makeTriMock();
      expect(fillThickLineFast(m.g, x0, y0, x1, y1, 6, 0xff0000, 1, HIGHWAY_CLIP), label).toBe(true);
      expect(m.getNanCount(), label).toBe(0);
      const b = m.bounds();
      const halfSpanX = (3 * Math.sqrt(10)) / 3;
      expect(b.minX, `${label} minX`).toBeCloseTo(0, 4);
      expect(b.maxX, `${label} maxX (no lateral shift)`).toBeCloseTo(320 + halfSpanX, 3);
      expect(b.minY, `${label} minY`).toBeCloseTo(0, 4);
      expect(b.maxY, `${label} maxY`).toBeCloseTo(960, 4);
    }
    // 3. Exact float64 power-of-2^500 non-power-of-2 slope y = 1.5x through (0,0) -> (540, 810)
    {
      const S = 2 ** 500;
      const m = makeTriMock();
      expect(
        fillThickLineFast(
          m.g,
          -(1 + 2 ** -50) * S,
          -1.5 * (1 + 2 ** -50) * S,
          16 * S,
          24 * S,
          6,
          0xff0000,
          1,
          HIGHWAY_CLIP,
        ),
      ).toBe(true);
      expect(m.getNanCount()).toBe(0);
      const b = m.bounds();
      expect(b.minX).toBeCloseTo(0, 4);
      expect(b.maxX).toBeCloseTo(540, 4);
      expect(b.minY).toBeCloseTo(0, 4);
      expect(b.maxY).toBeCloseTo(810 + 3 * Math.hypot(1, 1.5), 2);
    }
    // 4. Extreme near-MAX_VALUE near-horizontal & asymmetric endpoint ratio (1e6 vs 1e308)
    {
      const m = makeTriMock();
      expect(fillThickLineFast(m.g, -1e308, 300, 1e308, 300.0001, 6, 0xff0000, 1, HIGHWAY_CLIP)).toBe(true);
      expect(m.getNanCount()).toBe(0);
      const b = m.bounds();
      expect(b.minX).toBeCloseTo(0, 4);
      expect(b.maxX).toBeCloseTo(540, 4);
      expect(b.minY).toBeCloseTo(297, 3);
      expect(b.maxY).toBeCloseTo(303, 3);
    }
  });

  it('T2F: strictly off-screen asymmetric huge lines (y=3x-2041, y=3x+1014) emit 0 phantom triangles', () => {
    const phantomCases: ReadonlyArray<readonly [number, number, number, number, string]> = [
      [-1e18, -3e18 - 2048, 3e20, 9e20, 'y(0)=-2041, y(540)=-421 strictly above viewport'],
      [-1e18, -3e18 + 1024, 1e20, 3e20, 'y(0)=+1014, y(540)=+2634 strictly below viewport'],
    ];
    for (const [x0, y0, x1, y1, label] of phantomCases) {
      const m = makeTriMock();
      expect(fillThickLineFast(m.g, x0, y0, x1, y1, 6, 0xff0000, 1, HIGHWAY_CLIP), label).toBe(false);
      expect(m.tris.length, `${label} draws 0 phantom tris`).toBe(0);
      expect(m.getNanCount()).toBe(0);
    }
  });
});
