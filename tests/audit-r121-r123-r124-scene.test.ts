import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TurretDelivery } from '../src/data/types.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import type { KillClusterOutput } from '../src/render/killCluster.ts';
import { getTurretMuzzleTipAxial } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Minimal Recording Phaser Graphics & Scene Harnesses
// ---------------------------------------------------------------------------

interface RecordedPoint {
  readonly x: number;
  readonly y: number;
}

interface RecordedOp {
  readonly kind: 'fillRect' | 'fillTriangle' | 'fillPath' | 'strokePath';
  readonly color: number;
  readonly alpha: number;
  readonly pts: readonly RecordedPoint[];
  readonly minY: number;
  readonly maxY: number;
}

class RecordingGfx {
  public readonly ops: RecordedOp[] = [];
  public fillStyleCalls = 0;
  public lineStyleCalls = 0;
  public fillTriangleCalls = 0;
  public fillPathCalls = 0;
  public strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private lineColor = 0xffffff;
  private lineAlpha = 1;
  private pathPts: RecordedPoint[] = [];

  public clear(): this {
    this.ops.length = 0;
    this.fillStyleCalls = 0;
    this.lineStyleCalls = 0;
    this.fillTriangleCalls = 0;
    this.fillPathCalls = 0;
    this.strokePathCalls = 0;
    this.pathPts.length = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(_w: number, color: number, alpha = 1): this {
    this.lineStyleCalls += 1;
    this.lineColor = color >>> 0;
    this.lineAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'fillRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      pts: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
      minY: Math.min(y, y + h),
      maxY: Math.max(y, y + h),
    });
    return this;
  }

  public fillRoundedRect(x: number, y: number, w: number, h: number): this {
    return this.fillRect(x, y, w, h);
  }

  public fillTriangle(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): this {
    this.fillTriangleCalls += 1;
    this.ops.push({
      kind: 'fillTriangle',
      color: this.fillColor,
      alpha: this.fillAlpha,
      pts: [
        { x: x1, y: y1 },
        { x: x2, y: y2 },
        { x: x3, y: y3 },
      ],
      minY: Math.min(y1, y2, y3),
      maxY: Math.max(y1, y2, y3),
    });
    return this;
  }

  public fillCircle(): this {
    return this;
  }

  public lineBetween(): this {
    return this;
  }

  public strokeRect(): this {
    return this;
  }

  public strokeCircle(): this {
    return this;
  }

  public beginPath(): this {
    this.pathPts = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.pathPts.push({ x, y });
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.pathPts.push({ x, y });
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.fillPathCalls += 1;
    const ys = this.pathPts.map((p) => p.y);
    this.ops.push({
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      pts: this.pathPts.slice(),
      minY: ys.length > 0 ? Math.min(...ys) : 0,
      maxY: ys.length > 0 ? Math.max(...ys) : 0,
    });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    const ys = this.pathPts.map((p) => p.y);
    this.ops.push({
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      pts: this.pathPts.slice(),
      minY: ys.length > 0 ? Math.min(...ys) : 0,
      maxY: ys.length > 0 ? Math.max(...ys) : 0,
    });
    return this;
  }

  public setDepth(): this {
    return this;
  }

  public setScrollFactor(): this {
    return this;
  }

  public setVisible(): this {
    return this;
  }

  public setAlpha(): this {
    return this;
  }

  public setBlendMode(): this {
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

class Canvas2DOnlyGfx {
  public fillStyleCalls = 0;
  public lineStyleCalls = 0;
  public fillPathCalls = 0;
  public strokePathCalls = 0;

  public fillStyle(): this {
    this.fillStyleCalls += 1;
    return this;
  }

  public lineStyle(): this {
    this.lineStyleCalls += 1;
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
    this.fillPathCalls += 1;
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

interface BlastBandRecord {
  active: boolean;
  leftX: number;
  rightX: number;
  startY: number;
  endY: number;
  elapsedMs: number;
  lifeMs: number;
  bright?: boolean;
}

interface ImpactRingRecord {
  active: boolean;
  x: number;
  y: number;
  color: number;
  bright?: boolean;
}

interface ClusterA11yScratchRecord {
  shakeEnabled: boolean;
  shakeIntensity: number;
  flashEnabled: boolean;
  flashIntensity: number;
  reducedMotion?: boolean;
}

interface ClipBoundsRecord {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

class MockEventEmitter {
  private readonly listeners = new Map<string, Array<() => void>>();

  public on(ev: string, fn: () => void): this {
    const list = this.listeners.get(ev) ?? [];
    list.push(fn);
    this.listeners.set(ev, list);
    return this;
  }

  public once(ev: string, fn: () => void): this {
    return this.on(ev, fn);
  }

  public off(): this {
    return this;
  }

  public emit(ev: string): boolean {
    const list = this.listeners.get(ev);
    if (!list) {
      return false;
    }
    for (const fn of list) {
      fn();
    }
    return list.length > 0;
  }

  public removeAllListeners(): this {
    this.listeners.clear();
    return this;
  }
}

class MockTextObj {
  public text = '';
  public x = 0;
  public y = 0;
  public visible = true;
  public alpha = 1;
  public width = 64;
  public height = 18;
  public readonly style: Record<string, unknown> = {};

  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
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
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setText(t: string): this {
    this.text = t;
    return this;
  }
  public setColor(): this {
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public setResolution(): this {
    return this;
  }
  public setWordWrapWidth(): this {
    return this;
  }
  public setAlign(): this {
    return this;
  }
  public setLineSpacing(): this {
    return this;
  }
  public setFontSize(): this {
    return this;
  }
  public setStroke(): this {
    return this;
  }
  public setInteractive(): this {
    return this;
  }
  public disableInteractive(): this {
    return this;
  }
  public on(): this {
    return this;
  }
  public off(): this {
    return this;
  }
  public destroy(): void {}
}

class MockSimpleObj {
  public visible = true;
  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setAlpha(): this {
    return this;
  }
  public setPosition(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setSize(): this {
    return this;
  }
  public setTexture(): this {
    return this;
  }
  public setDisplaySize(): this {
    return this;
  }
  public setInteractive(): this {
    return this;
  }
  public disableInteractive(): this {
    return this;
  }
  public on(): this {
    return this;
  }
  public off(): this {
    return this;
  }
  public destroy(): void {}
}

class MockSceneBase {
  public readonly events = new MockEventEmitter();
  public readonly scale = {
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
    on() {},
    off() {},
    refresh() {},
  };
  public readonly cameras = {
    main: {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      scrollX: 0,
      scrollY: 0,
      setViewport() {},
      setOrigin() {},
      setScroll() {},
      setBackgroundColor() {},
      setZoom() {},
      setRotation() {},
    },
  };
  public readonly time = { now: 0 };
  public readonly textures = {
    exists: () => false,
    addCanvas: () => null,
    remove() {},
  };
  public readonly game = {
    renderer: null,
    loop: { actualFps: 60 },
    events: new MockEventEmitter(),
    canvas: {
      style: { cursor: 'default', touchAction: 'none' },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT }),
    },
  };
  public readonly input = {
    activePointer: {
      x: TURRET_X,
      y: 400,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    },
    mouse: { disableContextMenu() {} },
    keyboard: {
      addKey: () => ({ isDown: false, on() {}, off() {} }),
      on() {},
      off() {},
      removeAllListeners() {},
    },
    on() {},
    off() {},
  };
  public readonly add = {
    graphics: () => new RecordingGfx(),
    text: () => new MockTextObj(),
    rectangle: () => new MockSimpleObj(),
    container: () => new MockSimpleObj(),
    zone: () => new MockSimpleObj(),
    image: () => new MockSimpleObj(),
  };
}

async function importSceneModule() {
  vi.resetModules();
  vi.doMock('phaser', () => ({
    default: {
      Scene: MockSceneBase,
      Scenes: {
        Events: {
          PAUSE: 'pause',
          SLEEP: 'sleep',
          SHUTDOWN: 'shutdown',
          DESTROY: 'destroy',
          RESUME: 'resume',
        },
      },
      Core: {
        Events: {
          BLUR: 'blur',
          HIDDEN: 'hidden',
          FOCUS: 'focus',
          VISIBLE: 'visible',
        },
      },
      Scale: { FIT: 1, CENTER_BOTH: 1, Events: { RESIZE: 'resize' } },
      Input: {
        Events: {
          GAME_OUT: 'gameout',
          POINTER_DOWN: 'pointerdown',
          POINTER_UP: 'pointerup',
          POINTER_MOVE: 'pointermove',
        },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            R: 82,
            P: 80,
            ESC: 27,
            ONE: 49,
            TWO: 50,
            THREE: 51,
            M: 77,
            F: 70,
            H: 72,
            A: 65,
            D: 68,
            LEFT: 37,
            RIGHT: 39,
            TAB: 9,
            ENTER: 13,
            UP: 38,
            DOWN: 40,
            W: 87,
            S: 83,
            E: 69,
            Q: 81,
          },
        },
      },
      Math: { Clamp: (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)) },
    },
    Scene: MockSceneBase,
  }));
  return import('../src/game/AshtideScene.ts');
}

async function createInitializedScene(): Promise<{
  readonly mod: Awaited<ReturnType<typeof importSceneModule>>;
  readonly scene: Record<string, unknown>;
  readonly worldGfx: RecordingGfx;
  readonly fxGfx: RecordingGfx;
  readonly cleanup: () => void;
}> {
  const g = globalThis as Record<string, unknown>;
  const hadWin = Object.prototype.hasOwnProperty.call(g, 'window');
  const prevWin = g['window'];
  const hadDoc = Object.prototype.hasOwnProperty.call(g, 'document');
  const prevDoc = g['document'];
  g['window'] = {
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  g['document'] = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const mod = await importSceneModule();
  const instance = new mod.AshtideScene();
  const scene = instance as unknown as Record<string, unknown>;
  (scene['create'] as () => void).call(scene);
  const worldGfx = new RecordingGfx();
  const fxGfx = new RecordingGfx();
  scene['worldGfx'] = worldGfx;
  scene['fxGfx'] = fxGfx;
  const sim = scene['sim'] as SimState & { phase: string };
  sim.phase = 'combat';
  scene['accessibility'] = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: true,
    shakeIntensity: 1,
    reducedMotion: false,
  } satisfies AccessibilitySettings;

  const cleanup = () => {
    (scene['events'] as MockEventEmitter).emit('shutdown');
    if (hadWin) {
      g['window'] = prevWin;
    } else {
      delete g['window'];
    }
    if (hadDoc) {
      g['document'] = prevDoc;
    } else {
      delete g['document'];
    }
  };

  return { mod, scene, worldGfx, fxGfx, cleanup };
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. R121-1 [P1]: spawnBlastBand 340ms single-bright-curtain interlock
// ---------------------------------------------------------------------------

describe('[R121-1 · P1] spawnBlastBand 340ms single-bright-curtain interlock (including same-tick heat_flare -> overheat_blast)', () => {
  it('enforces single active bright band (< 340ms) in existing loop without early break, re-arms at 340ms, allows replacing bright target itself, and fails closed on hostile bright', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const bands = scene['blastBands'] as BlastBandRecord[];
      expect(bands.length).toBeGreaterThanOrEqual(2);
      const originalRefs = bands.slice();
      const spawnBlastBand = scene['spawnBlastBand'] as (
        leftX: number,
        rightX: number,
        startY: number,
        endY: number,
        lifeMs: number,
        bright?: boolean,
      ) => void;

      for (const b of bands) {
        b.active = false;
        b.elapsedMs = 0;
        b.bright = false;
      }

      // 1A. First band gets bright=true; immediate second band (same tick, elapsedMs=0) MUST be forced to bright=false
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, 180, DEFENSE_LINE_Y, 340, true);
      expect(bands[0]!.active).toBe(true);
      expect(bands[0]!.bright).toBe(true);

      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      expect(bands[1]!.active).toBe(true);
      expect(bands[1]!.bright, 'same-tick second blastBand forced to bright=false').toBe(false);

      // 1B. Inactive slot BEFORE active recent bright slot must still see the active bright slot (no premature break!)
      scene['blastBandBrightCooldownMs'] = 0;
      for (const b of bands) {
        b.active = false;
        b.elapsedMs = 0;
        b.bright = false;
      }
      bands[1]!.active = true;
      bands[1]!.elapsedMs = 120;
      bands[1]!.lifeMs = 340;
      bands[1]!.bright = true;
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      expect(bands[0]!.active).toBe(true);
      expect(bands[0]!.bright, 'slot 0 chosen before active bright slot 1 (120ms < 340ms) must be forced false').toBe(false);

      // 1C. Boundary: 339.9ms still blocks bright; exact 340ms re-arms bright=true
      bands[0]!.active = false;
      bands[1]!.elapsedMs = 339.9;
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      expect(bands[0]!.bright, '339.9ms (< 340ms) still blocks second bright band').toBe(false);

      bands[0]!.active = false;
      bands[1]!.elapsedMs = 340;
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      expect(bands[0]!.bright, '340ms re-arms bright=true').toBe(true);

      // 1D. [R127-1] Pool full where ONLY the oldest slot being replaced as target is bright (< 340ms): MUST stay bright=false until >= 340ms
      scene['blastBandBrightCooldownMs'] = 0;
      for (let i = 0; i < bands.length; i += 1) {
        bands[i]!.active = true;
        bands[i]!.elapsedMs = 40;
        bands[i]!.lifeMs = 340;
        bands[i]!.bright = false;
      }
      bands[0]!.elapsedMs = 200;
      bands[0]!.bright = true;
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      expect(bands[0]!.elapsedMs).toBe(0);
      expect(bands[0]!.bright, 'replacing active bright target slot at 200ms (< 340ms) MUST downgrade to bright=false').toBe(false);

      bands[0]!.elapsedMs = 340;
      bands[0]!.bright = true;
      scene['blastBandBrightCooldownMs'] = 0;
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      expect(bands[0]!.elapsedMs).toBe(0);
      expect(bands[0]!.bright, 'once >= 340ms elapses, full-pool replacement re-arms bright=true cleanly').toBe(true);

      // 1E. Hostile non-boolean truthy bright fails closed to false
      scene['blastBandBrightCooldownMs'] = 0;
      for (const b of bands) {
        b.active = false;
        b.bright = false;
      }
      spawnBlastBand.call(
        scene,
        ROAD_LEFT,
        ROAD_RIGHT,
        DEFENSE_LINE_Y,
        TOP_ENGAGE_Y,
        340,
        'false' as unknown as boolean,
      );
      expect(bands[0]!.bright, 'non-boolean truthy bright fails closed').toBe(false);

      // 1F. Zero GC: preallocated blastBands pool slots reused in place
      expect(bands.length).toBe(originalRefs.length);
      for (let i = 0; i < originalRefs.length; i += 1) {
        expect(bands[i]).toBe(originalRefs[i]);
      }
    } finally {
      cleanup();
    }
  });

  it('prevents same-tick heat_flare + overheat_blast from spawning 2 simultaneous bright full-highway curtains', async () => {
    const { scene, fxGfx, cleanup } = await createInitializedScene();
    try {
      const bands = scene['blastBands'] as BlastBandRecord[];
      for (const b of bands) {
        b.active = false;
        b.elapsedMs = 0;
        b.bright = false;
      }
      scene['hitImpactRingBrightCooldownMs'] = 0;
      scene['externalSceneBrightLockMs'] = 0;
      const consumeSimEvents = scene['consumeSimEvents'] as (events: readonly SimEvent[]) => void;

      const sameTickEvents: readonly SimEvent[] = [
        {
          type: 'boss_ability',
          tick: 120,
          phase: 'trigger',
          abilityKind: 'heat_flare',
          targetId: 9001,
          x: 270,
          y: 200,
          value: 28,
        } as unknown as SimEvent,
        {
          type: 'overheat_blast',
          tick: 120,
          x: TURRET_X,
          y: DEFENSE_LINE_Y,
          radius: 420,
          damage: 40,
          hitCount: 3,
        } as unknown as SimEvent,
      ];
      consumeSimEvents.call(scene, sameTickEvents);

      const activeBands = bands.filter((b) => b.active);
      const brightBands = activeBands.filter((b) => b.bright === true);
      const calmBands = activeBands.filter((b) => b.bright === false);

      expect(activeBands.length, 'both heat_flare and overheat_blast spawn bands').toBe(2);
      expect(brightBands.length, 'WCAG 2.1 SC 2.3.1: at most 1 bright full-highway curtain').toBe(1);
      expect(calmBands.length, 'second same-tick band downgrades to calm non-bright strip').toBe(1);

      // Advance both active bands to 60ms mid-sweep and verify only 1 translucent orange bright curtain (0xff5a1f) is painted
      for (const b of activeBands) {
        b.elapsedMs = 60;
      }
      fxGfx.clear();
      (scene['renderWorld'] as (alpha: number) => void).call(scene, 1);
      const brightCurtains = fxGfx.ops.filter((op) => op.kind === 'fillRect' && op.color === 0xff5a1f);
      expect(brightCurtains.length, 'only 1 bright translucent curtain emitted in Pass 0').toBe(1);
    } finally {
      cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// 2. R121-5 [P2]: resolveActiveTurretBarrelLength synced for rapid_stream & returning_blade
// ---------------------------------------------------------------------------

describe('[R121-5 · P2] resolveActiveTurretBarrelLength matches getTurretMuzzleTipAxial for rapid_stream & returning_blade', () => {
  it('returns 38.8 for rapid_stream/default and 40.2 for returning_blade while preserving all 4 other deliveries', async () => {
    const mod = await importSceneModule();
    const fakeScene = Object.create(mod.AshtideScene.prototype) as unknown as {
      sim: { turret: { spec: { delivery?: TurretDelivery } } };
      resolveActiveTurretBarrelLength(): number;
    };

    const cases: readonly { readonly delivery: TurretDelivery | undefined; readonly expected: number }[] = [
      { delivery: 'rapid_stream', expected: 38.8 },
      { delivery: undefined, expected: 38.8 },
      { delivery: 'returning_blade', expected: 40.2 },
      { delivery: 'breach_scatter', expected: 37.6 },
      { delivery: 'delayed_mortar', expected: 36.7 },
      { delivery: 'pierce_slug', expected: 49.5 },
      { delivery: 'escalating_lance', expected: 53.5 },
    ];

    for (const tc of cases) {
      fakeScene.sim = { turret: { spec: { delivery: tc.delivery } } };
      expect(
        fakeScene.resolveActiveTurretBarrelLength(),
        `delivery=${String(tc.delivery)}`,
      ).toBeCloseTo(tc.expected, 4);
    }
    expect(getTurretMuzzleTipAxial('rapid_stream', 0)).toBeCloseTo(38.8, 4);
    expect(getTurretMuzzleTipAxial('returning_blade', 0)).toBeCloseTo(40.2, 4);
  });

  it('feeds 38.8 (rapid_stream) and 40.2 (returning_blade) into overheatRecoveryFx on overheat exit while keeping rapid_stream unlock ring at TURRET_MUZZLE_LENGTH', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const sim = scene['sim'] as SimState;
      const consumeSimEvents = scene['consumeSimEvents'] as (events: readonly SimEvent[]) => void;
      const overheatRecoveryFx = scene['overheatRecoveryFx'] as {
        clear(): void;
        getSnapshot(): { barrelLength: number } | null;
      };
      const impactRings = scene['impactRings'] as ImpactRingRecord[];
      const turretMutable = sim.turret as unknown as {
        aimAngle: number;
        spec: SimState['turret']['spec'];
      };

      // 2A. rapid_stream (ashrain)
      turretMutable.spec = { ...sim.turret.spec, delivery: 'rapid_stream' };
      turretMutable.aimAngle = -Math.PI / 2;
      for (const r of impactRings) r.active = false;
      overheatRecoveryFx.clear();
      consumeSimEvents.call(scene, [{ type: 'overheat', tick: 30, entered: false } as SimEvent]);
      expect(overheatRecoveryFx.getSnapshot()?.barrelLength).toBeCloseTo(38.8, 4);
      const ring = impactRings.find((r) => r.active && r.color === 0x7dd3fc);
      expect(ring).toBeDefined();
      expect(ring!.y).toBeCloseTo(TURRET_Y - TURRET_MUZZLE_LENGTH, 3);

      // 2B. returning_blade (tidereel)
      turretMutable.spec = { ...sim.turret.spec, delivery: 'returning_blade' };
      turretMutable.aimAngle = -Math.PI / 2;
      overheatRecoveryFx.clear();
      consumeSimEvents.call(scene, [{ type: 'overheat', tick: 60, entered: false } as SimEvent]);
      expect(overheatRecoveryFx.getSnapshot()?.barrelLength).toBeCloseTo(40.2, 4);
    } finally {
      cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// 3. R123-1 [P1]: #361 Part 5 exported primitives hardening
// ---------------------------------------------------------------------------

describe('[R123-1 · P1] #361 Part 5 exported primitives bounds caps & strict boolean normalization', () => {
  it('fillQuadFast rejects Math.abs(x0..y3) > 1e6 and Math.abs(clipBounds.minX..maxY) > 1e6 on WebGL & Canvas2D while allowing exact 1e6', async () => {
    const { fillQuadFast } = await importSceneModule();
    const wgl = new RecordingGfx();
    const c2d = new Canvas2DOnlyGfx();
    const wglGfx = wgl as unknown as Phaser.GameObjects.Graphics;
    const c2dGfx = c2d as unknown as Phaser.GameObjects.Graphics;
    const validClip = { minX: 0, maxX: 540, minY: 0, maxY: 960 };

    const hugeCoordCalls: readonly [number, number, number, number, number, number, number, number][] = [
      [1e6 + 1, 10, 20, 10, 20, 20, 10, 20],
      [10, -(1e6 + 1), 20, 10, 20, 20, 10, 20],
      [10, 10, 1e6 + 1, 10, 20, 20, 10, 20],
      [10, 10, 20, 1e6 + 1, 20, 20, 10, 20],
      [10, 10, 20, 10, -(1e6 + 1), 20, 10, 20],
      [10, 10, 20, 10, 20, 1e6 + 1, 10, 20],
      [10, 10, 20, 10, 20, 20, 1e6 + 1, 20],
      [10, 10, 20, 10, 20, 20, 10, -(1e6 + 1)],
    ];

    for (const coords of hugeCoordCalls) {
      wgl.clear();
      c2d.fillPathCalls = 0;
      fillQuadFast(wglGfx, ...coords);
      fillQuadFast(wglGfx, ...coords, validClip);
      fillQuadFast(c2dGfx, ...coords);
      fillQuadFast(c2dGfx, ...coords, validClip);
      expect(wgl.fillTriangleCalls, `WebGL rejects huge coord ${coords.join(',')}`).toBe(0);
      expect(c2d.fillPathCalls, `Canvas2D rejects huge coord ${coords.join(',')}`).toBe(0);
    }

    const hugeClips: readonly ClipBoundsRecord[] = [
      { minX: -(1e6 + 1), maxX: 500, minY: 0, maxY: 500 },
      { minX: 0, maxX: 1e6 + 1, minY: 0, maxY: 500 },
      { minX: 0, maxX: 500, minY: -(1e6 + 1), maxY: 500 },
      { minX: 0, maxX: 500, minY: 0, maxY: 1e6 + 1 },
    ];
    for (const badClip of hugeClips) {
      wgl.clear();
      c2d.fillPathCalls = 0;
      fillQuadFast(wglGfx, 10, 10, 30, 10, 30, 30, 10, 30, badClip);
      fillQuadFast(c2dGfx, 10, 10, 30, 10, 30, 30, 10, 30, badClip);
      expect(wgl.fillTriangleCalls, 'WebGL rejects huge clipBounds').toBe(0);
      expect(c2d.fillPathCalls, 'Canvas2D rejects huge clipBounds').toBe(0);
    }

    // Exact 1e6 boundary remains valid
    wgl.clear();
    fillQuadFast(wglGfx, 1e6 - 10, 10, 1e6, 10, 1e6, 20, 1e6 - 10, 20, {
      minX: 1e6 - 20,
      maxX: 1e6,
      minY: 0,
      maxY: 30,
    });
    expect(wgl.fillTriangleCalls).toBe(2);
  });

  it('fillMiteredChevronFast & fillMiteredHorizontalChevronFast reject >1e6 coords, >1e4 size/thickness, and normalize non-boolean truthy skipFillStyle', async () => {
    const { fillMiteredChevronFast, fillMiteredHorizontalChevronFast } = await importSceneModule();
    const wgl = new RecordingGfx();
    const g = wgl as unknown as Phaser.GameObjects.Graphics;

    // Rejected >1e6 coords and >1e4 halfW/halfH/thickness
    const badVertArgs: readonly [number, number, number, number, number][] = [
      [1e6 + 1, 200, 212, 10, 2],
      [-(1e6 + 1), 200, 212, 10, 2],
      [270, 1e6 + 1, 212, 10, 2],
      [270, 200, -(1e6 + 1), 10, 2],
      [270, 200, 212, 1e4 + 1, 2],
      [270, 200, 212, 5000, 1e4 + 1],
    ];
    for (const [a, b, c, half, thick] of badVertArgs) {
      wgl.clear();
      fillMiteredChevronFast(g, a, b, c, half, thick, 0xfbbf24, 0.9);
      expect(wgl.fillStyleCalls, `vertical chevron rejects (${a},${b},${c},${half},${thick}) style`).toBe(0);
      expect(wgl.fillTriangleCalls, `vertical chevron rejects (${a},${b},${c},${half},${thick}) tris`).toBe(0);

      wgl.clear();
      fillMiteredHorizontalChevronFast(g, a, b, c, half, thick, 0xfbbf24, 0.9);
      expect(wgl.fillStyleCalls, `horizontal chevron rejects (${a},${b},${c},${half},${thick}) style`).toBe(0);
      expect(wgl.fillTriangleCalls, `horizontal chevron rejects (${a},${b},${c},${half},${thick}) tris`).toBe(0);
    }

    // Hostile non-boolean truthy skipFillStyle ("false", 1, {}) must normalize to false (call fillStyle & guard missing fillStyle)
    const partialNoStyle = {
      tris: 0,
      fillTriangle() {
        partialNoStyle.tris += 1;
        return partialNoStyle;
      },
    };
    const partialG = partialNoStyle as unknown as Phaser.GameObjects.Graphics;
    for (const badSkip of ['false', 1, {}] as unknown as boolean[]) {
      wgl.clear();
      fillMiteredChevronFast(g, 270, 200, 212, 8, 2, 0xfbbf24, 0.9, badSkip);
      expect(wgl.fillStyleCalls, `vertical skipFillStyle=${String(badSkip)} calls fillStyle`).toBe(1);
      expect(wgl.fillTriangleCalls).toBe(4);

      wgl.clear();
      fillMiteredHorizontalChevronFast(g, 270, 200, 212, 8, 2, 0xfbbf24, 0.9, badSkip);
      expect(wgl.fillStyleCalls, `horizontal skipFillStyle=${String(badSkip)} calls fillStyle`).toBe(1);
      expect(wgl.fillTriangleCalls).toBe(4);

      partialNoStyle.tris = 0;
      fillMiteredChevronFast(partialG, 270, 200, 212, 8, 2, 0xfbbf24, 0.9, badSkip);
      fillMiteredHorizontalChevronFast(partialG, 270, 200, 212, 8, 2, 0xfbbf24, 0.9, badSkip);
      expect(partialNoStyle.tris, `partial gfx without fillStyle rejects skipFillStyle=${String(badSkip)}`).toBe(0);
    }

    // Exact skipFillStyle === true skips fillStyle cleanly
    wgl.clear();
    fillMiteredChevronFast(g, 270, 200, 212, 8, 2, 0xfbbf24, 0.9, true);
    fillMiteredHorizontalChevronFast(g, 270, 200, 212, 8, 2, 0xfbbf24, 0.9, true);
    expect(wgl.fillStyleCalls).toBe(0);
    expect(wgl.fillTriangleCalls).toBe(8);
  });

  it('strokeClosedPolyFast normalizes hostile non-boolean truthy alreadyStyled & forceFilledCanvas2D to false', async () => {
    const { strokeClosedPolyFast } = await importSceneModule();
    const poly = new Float64Array([100, 100, 160, 100, 130, 150]);
    const enclosingClip = { minX: 0, maxX: 540, minY: 0, maxY: 960 };

    const wgl = new RecordingGfx();
    const wglG = wgl as unknown as Phaser.GameObjects.Graphics;
    const partialNoStyle = {
      tris: 0,
      fillTriangle() {
        partialNoStyle.tris += 1;
        return partialNoStyle;
      },
    };
    const partialG = partialNoStyle as unknown as Phaser.GameObjects.Graphics;

    for (const badBool of ['false', 1, {}] as unknown as boolean[]) {
      // 1. WebGL alreadyStyled normalization -> must still call fillStyle and reject partialG without fillStyle
      wgl.clear();
      const drew = strokeClosedPolyFast(wglG, poly, 3, 2, 0x38bdf8, 0.9, undefined, false, badBool);
      expect(drew).toBe(true);
      expect(wgl.fillStyleCalls, `WebGL alreadyStyled=${String(badBool)} calls fillStyle`).toBe(1);

      partialNoStyle.tris = 0;
      const partialDrew = strokeClosedPolyFast(partialG, poly, 3, 2, 0x38bdf8, 0.9, undefined, false, badBool);
      expect(partialDrew, `partialG alreadyStyled=${String(badBool)} fails closed`).toBe(false);
      expect(partialNoStyle.tris).toBe(0);

      // 2. Canvas2D forceFilledCanvas2D normalization -> unclipped poly with enclosingClip must take strokePath (not forced filled quads)
      const c2d = new Canvas2DOnlyGfx();
      const c2dG = c2d as unknown as Phaser.GameObjects.Graphics;
      strokeClosedPolyFast(c2dG, poly, 3, 2, 0x38bdf8, 0.9, enclosingClip, badBool, false);
      expect(c2d.strokePathCalls, `Canvas2D forceFilledCanvas2D=${String(badBool)} uses strokePath`).toBe(1);
      expect(c2d.fillPathCalls, `Canvas2D forceFilledCanvas2D=${String(badBool)} avoids forced filled quads`).toBe(0);
    }

    // Sanity: exact true flags still work
    const c2dForced = new Canvas2DOnlyGfx();
    const forcedRes = strokeClosedPolyFast(
      c2dForced as unknown as Phaser.GameObjects.Graphics,
      poly,
      3,
      2,
      0x38bdf8,
      0.9,
      enclosingClip,
      true,
      true,
    );
    expect(forcedRes).toBe(true);
    expect(c2dForced.fillPathCalls).toBe(3);
    expect(c2dForced.fillStyleCalls).toBe(0);
    expect(c2dForced.strokePathCalls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. R123-3 [P1]: drawAsher Debut Banner smoked-glass bodyClip completion
// ---------------------------------------------------------------------------

describe('[R123-3 · P1] drawAsher Debut Banner smoked-glass bodyClip for Bulwark/Warder/Law-2 crowns & full-detail enraged speed-wake', () => {
  async function createDebutBannerDrawHarness() {
    const mod = await importSceneModule();
    const s = new mod.AshtideScene() as unknown as Record<string, unknown>;
    const worldGfx = new RecordingGfx();
    const fxGfx = new RecordingGfx();
    s['worldGfx'] = worldGfx;
    s['fxGfx'] = fxGfx;
    s['accessibility'] = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    } satisfies AccessibilitySettings;
    s['visualTimeMs'] = 1200;
    s['bossPresentation'] = {
      getState: () => ({
        warning: { warningActive: false },
        bar: { visible: false, alpha: 0, panelY: 66, panelHeight: 42 },
        lawBadgeVisible: false,
      }),
    };
    s['ashlingDebutBanner'] = {
      getViewState: () => ({
        active: true,
        alpha: 1,
        plateY: 74,
        plateHeight: 46,
        slideOffsetY: 0,
        ashlingId: 'ash-warder',
        title: '新灰者登场 · 灰盾卫士',
        cue: '破盾集火',
        accentHex: 0x2dd4bf,
        steadyAccentHex: 0x38a89d,
      }),
    };
    return { s, worldGfx };
  }

  it('draws Bulwark (escort_bulwark), #9 ash-warder triad crest, and Law-2 crowns un-sliced in [74,120) when duck=1 in both swarm_lod and elite, keeps duck=0 clipped at y>=120, and preserves overlayClip.minY >= 120', async () => {
    const { s, worldGfx } = await createDebutBannerDrawHarness();
    const drawAsher = s['drawAsher'] as (
      g: unknown,
      a: Asher,
      x: number,
      y: number,
      activeCount: number,
      lodTier: 'elite' | 'standard' | 'swarm_lod',
    ) => void;

    const baseUnit = {
      id: 201,
      kind: 'ash-warder',
      archetype: 'armored',
      isBoss: false,
      x: 270,
      y: 112,
      vx: 0,
      vy: 40,
      radius: 16,
      hp: 80,
      maxHp: 100,
      shield: 0,
      maxShield: 0,
      armor: 0,
      speed: 40,
      eliteAffix: undefined,
      bulwarkAura: undefined,
      isVolatileAshfall: false,
    } as unknown as Asher;

    const lodCases: readonly {
      readonly lodTier: 'elite' | 'swarm_lod';
      readonly activeCount: number;
    }[] = [
      { lodTier: 'elite', activeCount: 1 },
      { lodTier: 'swarm_lod', activeCount: 120 },
    ];

    const crownVariants: readonly {
      readonly label: string;
      readonly setup: () => void;
    }[] = [
      {
        label: 'Boss escort_bulwark crown (source=1)',
        setup: () => {
          s['activeLaw2TempoSurge'] = false;
          s['classifyBulwarkProtectionSource'] = () => 1;
        },
      },
      {
        label: '#9 ash-warder triad crest (source=2)',
        setup: () => {
          s['activeLaw2TempoSurge'] = false;
          s['classifyBulwarkProtectionSource'] = () => 2;
        },
      },
      {
        label: 'Law-2 swarm_tempo_surge crown',
        setup: () => {
          s['activeLaw2TempoSurge'] = true;
          s['classifyBulwarkProtectionSource'] = () => 0;
        },
      },
    ];

    for (const lc of lodCases) {
      for (const variant of crownVariants) {
        s['sim'] = {
          tick: 240,
          phase: 'combat',
          tide: 10,
          world: { defenseLineY: DEFENSE_LINE_Y },
          ashers: [baseUnit],
        } as unknown as SimState;

        // Baseline without any crown
        const renderOpsAbove120 = (duck: number, withCrown: boolean): number => {
          s['debutBannerBackdropDuck'] = duck;
          if (withCrown) {
            variant.setup();
          } else {
            s['activeLaw2TempoSurge'] = false;
            s['classifyBulwarkProtectionSource'] = () => 0;
          }
          worldGfx.clear();
          drawAsher.call(s, worldGfx, baseUnit, 270, 112, lc.activeCount, lc.lodTier);
          return worldGfx.ops.filter((op) => op.minY < 119.5 && op.minY >= TOP_ENGAGE_Y - 1).length;
        };

        // duck = 0 -> crown stays clipped at y >= 120
        const bareD0 = renderOpsAbove120(0, false);
        const fullD0 = renderOpsAbove120(0, true);
        expect(
          fullD0 - bareD0,
          `[${lc.lodTier}] ${variant.label} stays clipped at y>=120 when duck=0`,
        ).toBe(0);

        // duck = 1 -> smoked glass active -> crown renders un-sliced in [74, 120)
        const bareD1 = renderOpsAbove120(1, false);
        const fullD1 = renderOpsAbove120(1, true);
        expect(
          fullD1 - bareD1,
          `[${lc.lodTier}] ${variant.label} renders un-sliced in [74, 120) when duck=1`,
        ).toBeGreaterThan(0);

        expect(
          (s['asherOverlayClipScratch'] as ClipBoundsRecord).minY,
          `[${lc.lodTier}] ${variant.label} preserves overlayClip.minY >= 120 for HP/shield bars`,
        ).toBeGreaterThanOrEqual(120);
      }
    }
  });

  it('routes full-detail enraged non-Boss speed-wake chevrons through bodyClip when duck=1 while honoring onboarding/boss clamps and keeping wakeBarSafeTopY anchored on overlayClip.minY', async () => {
    const { s, worldGfx } = await createDebutBannerDrawHarness();
    const drawAsher = s['drawAsher'] as (
      g: unknown,
      a: Asher,
      x: number,
      y: number,
      activeCount: number,
      lodTier: 'elite' | 'standard' | 'swarm_lod',
    ) => void;

    const calmRam = {
      id: 301,
      kind: 'kiln-ram',
      archetype: 'armored',
      isBoss: false,
      x: 270,
      y: 122,
      vx: 0,
      vy: 40,
      radius: 18,
      hp: 100,
      maxHp: 100,
      shield: 0,
      maxShield: 0,
      armor: 0,
      speed: 40,
      enraged: false,
      eliteAffix: undefined,
      bulwarkAura: undefined,
      isVolatileAshfall: false,
    } as unknown as Asher;

    const enragedRam = {
      ...calmRam,
      hp: 40,
      enraged: true,
    } as unknown as Asher;

    s['sim'] = {
      tick: 300,
      phase: 'combat',
      tide: 12,
      world: { defenseLineY: DEFENSE_LINE_Y },
      ashers: [enragedRam],
    } as unknown as SimState;

    const countWakeOpsInBand = (duck: number, unit: Asher, yPos: number): number => {
      s['debutBannerBackdropDuck'] = duck;
      worldGfx.clear();
      drawAsher.call(s, worldGfx, unit, 270, yPos, 1, 'elite');
      // Filter strictly to speed-wake chevron region ABOVE hull top (yPos - radius) and inside [TOP_ENGAGE_Y, 120)
      const hullTopLimit = yPos - unit.radius - 2;
      return worldGfx.ops.filter(
        (op) =>
          (op.color === 0xe5a432 || op.color === 0xfde047) &&
          op.maxY < hullTopLimit &&
          op.minY < 119.5 &&
          op.minY >= TOP_ENGAGE_Y - 1,
      ).length;
    };

    // 1. duck = 0 -> speed-wake chevrons strictly clipped at y >= 120
    expect(countWakeOpsInBand(0, calmRam, 122)).toBe(0);
    expect(
      countWakeOpsInBand(0, enragedRam, 122),
      'enraged kiln-ram speed-wake stays clipped at y>=120 when duck=0',
    ).toBe(0);

    // 2. duck = 1 -> speed-wake chevrons render un-sliced in [74, 120) via enrageWakeClipScratch
    expect(
      countWakeOpsInBand(1, enragedRam, 122),
      'enraged kiln-ram speed-wake renders un-sliced in [74, 120) when duck=1',
    ).toBeGreaterThan(0);
    expect((s['enrageWakeClipScratch'] as ClipBoundsRecord).minY).toBe(TOP_ENGAGE_Y);
    expect((s['asherOverlayClipScratch'] as ClipBoundsRecord).minY).toBeGreaterThanOrEqual(120);

    // 3. wakeBarSafeTopY stays anchored on overlayClip.minY (120 + 16 = 136), matching actual HP bar flip threshold!
    // At y=148, r=18: overhead bar topEdge would be ~117 (< 136, > 90). If wakeBarSafeTopY wrongly dropped to bodyClip.minY+16 (90),
    // wakeHasOverheadBar would flip true and shift wakeBaseY UP to topEdge - 7.5 (~109.5) instead of cy - r - 12 (118).
    const readMinWakeFgY = (duck: number): number => {
      s['debutBannerBackdropDuck'] = duck;
      worldGfx.clear();
      drawAsher.call(s, worldGfx, enragedRam, 270, 148, 1, 'elite');
      const hullTopLimit = 148 - enragedRam.radius - 2;
      const wakeOps = worldGfx.ops.filter(
        (op) => (op.color === 0xe5a432 || op.color === 0xfde047) && op.maxY < hullTopLimit,
      );
      expect(wakeOps.length).toBeGreaterThan(0);
      return Math.min(...wakeOps.map((op) => op.minY));
    };
    const minWakeYDuck1 = readMinWakeFgY(1);
    // With wakeHasOverheadBar === false (anchored on overlayClip.minY = 120 -> safeTop = 136):
    // wakeBaseY = 148 - 18 - 12 = 118, upper chevron wy = 109, tip = 109 - 5.5 - ~1.0 = ~102.5 (>> 95).
    // If wakeHasOverheadBar wrongly became true (topEdge = 148 - 18 - 13.5 = 116.5 -> wakeBaseY = 109 -> upper wy = 100 -> tip ~93.5 < 96):
    expect(
      minWakeYDuck1,
      'wakeBarSafeTopY stays anchored on overlayClip.minY so wake chevrons do not falsely reserve overhead bar height when HP bar is flipped below',
    ).toBeGreaterThan(99);

    // 4. Onboarding banner bottom clamp (onboardingBottomY = 92 -> minY >= 94) still respected when duck=1
    s['frameAsherOnboardingBottomY'] = 92;
    s['debutBannerBackdropDuck'] = 1;
    worldGfx.clear();
    drawAsher.call(s, worldGfx, enragedRam, 270, 122, 1, 'elite');
    expect((s['enrageWakeClipScratch'] as ClipBoundsRecord).minY).toBe(94);
    s['frameAsherOnboardingBottomY'] = -1;

    // 5. Boss HUD active clamp (>= 110) and Boss Law badge clamp (>= 131) remain strictly enforced
    s['bossBarBoundsApplied'] = true;
    s['debutBannerBackdropDuck'] = 1;
    worldGfx.clear();
    drawAsher.call(s, worldGfx, enragedRam, 270, 130, 1, 'elite');
    expect((s['enrageWakeClipScratch'] as ClipBoundsRecord).minY).toBeGreaterThanOrEqual(110);

    s['bossLawBadgeVisible'] = true;
    worldGfx.clear();
    drawAsher.call(s, worldGfx, enragedRam, 270, 150, 1, 'elite');
    expect((s['enrageWakeClipScratch'] as ClipBoundsRecord).minY).toBeGreaterThanOrEqual(131);
  });
});

// ---------------------------------------------------------------------------
// 5. R124-1 [P1]: Scene clusterA11yScratch.reducedMotion parity (init + all 5 sites)
// ---------------------------------------------------------------------------

describe('[R124-1 · P1] AshtideScene clusterA11yScratch declares reducedMotion: false and populates it at all 5 call sites', () => {
  it('initializes clusterA11yScratch.reducedMotion to false and propagates true/false without stale stickiness across all 5 call sites with zero GC', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const scratch = scene['clusterA11yScratch'] as ClusterA11yScratchRecord;
      expect(Object.prototype.hasOwnProperty.call(scratch, 'reducedMotion')).toBe(true);
      expect(scratch.reducedMotion).toBe(false);

      const sim = scene['sim'] as SimState & { phase: string };
      const killClusterer = scene['killClusterer'] as {
        push(sample: unknown): void;
        flushNow(a11y: AccessibilitySettings): readonly KillClusterOutput[];
        flushReady(dtMs: number, a11y: AccessibilitySettings): readonly KillClusterOutput[];
      };

      const capturedFlushNow: Array<{ ref: unknown; rm: boolean | undefined; shakePower: number }> = [];
      const origFlushNow = killClusterer.flushNow.bind(killClusterer);
      vi.spyOn(killClusterer, 'flushNow').mockImplementation((a11y: AccessibilitySettings) => {
        const out = origFlushNow(a11y);
        capturedFlushNow.push({
          ref: a11y,
          rm: a11y.reducedMotion,
          shakePower: out[0]?.shakePower ?? -1,
        });
        return out;
      });

      const capturedFlushReady: Array<{ ref: unknown; rm: boolean | undefined; shakePower: number }> = [];
      const origFlushReady = killClusterer.flushReady.bind(killClusterer);
      vi.spyOn(killClusterer, 'flushReady').mockImplementation(
        (dtMs: number, a11y: AccessibilitySettings) => {
          const out = origFlushReady(dtMs, a11y);
          capturedFlushReady.push({
            ref: a11y,
            rm: a11y.reducedMotion,
            shakePower: out[0]?.shakePower ?? -1,
          });
          return out;
        },
      );

      const capturedBossDeath: Array<{
        ref: unknown;
        rm: boolean | undefined;
        recordShake: boolean;
      }> = [];
      const origUpdateBossDeath = (
        scene['updateActiveBossDeathFx'] as (
          dtMs: number,
          a11y: AccessibilitySettings,
          recordSecondaryShake: boolean,
        ) => void
      ).bind(scene);
      scene['updateActiveBossDeathFx'] = (
        dtMs: number,
        a11y: AccessibilitySettings,
        recordSecondaryShake: boolean,
      ) => {
        capturedBossDeath.push({
          ref: a11y,
          rm: a11y.reducedMotion,
          recordShake: recordSecondaryShake,
        });
        origUpdateBossDeath(dtMs, a11y, recordSecondaryShake);
      };

      // Inject controlled getSafeAccessibility returning shakeEnabled=true even when reducedMotion=true
      // to verify downstream KillClusterer genuinely receives and honors reducedMotion!
      let mockReducedMotion = true;
      scene['getSafeAccessibility'] = () => ({
        shakeEnabled: true,
        shakeIntensity: 1,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: mockReducedMotion,
      });

      const consumeSimEvents = scene['consumeSimEvents'] as (events: readonly SimEvent[]) => void;
      const updateVisualEffects = scene['updateVisualEffects'] as (
        rawDtMs: number,
        effDtMs: number,
        hitstopDtMs: number,
        strobeDtMs: number,
      ) => void;

      // --- Site 1: consumeSimEvents -> killClusterer.flushNow (L30106) ---
      sim.phase = 'combat';
      for (const rm of [true, false] as const) {
        mockReducedMotion = rm;
        consumeSimEvents.call(scene, [
          {
            type: 'kill',
            tick: rm ? 10 : 11,
            targetId: rm ? 501 : 502,
            kind: 'shambler',
            x: 270,
            y: 400,
            radius: 14,
            overkill: 25,
            isBoss: false,
            isCrit: false,
            scrapGained: 5,
            scoreGained: 10,
          } as unknown as SimEvent,
        ]);
      }
      expect(capturedFlushNow.length).toBe(2);
      expect(capturedFlushNow[0]!.ref).toBe(scratch);
      expect(capturedFlushNow[0]!.rm, 'Site 1 (flushNow) sets reducedMotion=true').toBe(true);
      expect(capturedFlushNow[0]!.shakePower, 'Site 1 real KillClusterer suppresses shakePower under reducedMotion').toBe(0);
      expect(capturedFlushNow[1]!.ref).toBe(scratch);
      expect(capturedFlushNow[1]!.rm, 'Site 1 (flushNow) resets reducedMotion=false').toBe(false);
      expect(capturedFlushNow[1]!.shakePower).toBeGreaterThan(0);

      // --- Site 2: updateVisualEffects -> killClusterer.flushReady (L34030) ---
      for (const rm of [true, false] as const) {
        mockReducedMotion = rm;
        killClusterer.push({
          x: 260,
          y: 380,
          radius: 14,
          kind: 'shambler',
          isBoss: false,
          overkillDamage: 20,
          angle: -Math.PI / 2,
          isCrit: false,
        });
        killClusterer.push({
          x: 275,
          y: 385,
          radius: 14,
          kind: 'shambler',
          isBoss: false,
          overkillDamage: 20,
          angle: -Math.PI / 2,
          isCrit: false,
        });
        updateVisualEffects.call(scene, 70, 70, 0, 70);
      }
      expect(capturedFlushReady.length).toBe(2);
      expect(capturedFlushReady[0]!.ref).toBe(scratch);
      expect(capturedFlushReady[0]!.rm, 'Site 2 (flushReady) sets reducedMotion=true').toBe(true);
      expect(capturedFlushReady[0]!.shakePower, 'Site 2 real KillClusterer suppresses shakePower under reducedMotion').toBe(0);
      expect(capturedFlushReady[1]!.ref).toBe(scratch);
      expect(capturedFlushReady[1]!.rm, 'Site 2 (flushReady) resets reducedMotion=false').toBe(false);
      expect(capturedFlushReady[1]!.shakePower).toBeGreaterThan(0);

      // Enable active BossDeathFx for sites 3, 4, 5
      scene['hasActiveBossDeathFx'] = () => true;

      // --- Site 3: updateVisualEffects combat effDtMs > 0 -> updateActiveBossDeathFx(..., true) (L34097) ---
      sim.phase = 'combat';
      capturedBossDeath.length = 0;
      for (const rm of [true, false] as const) {
        mockReducedMotion = rm;
        updateVisualEffects.call(scene, 16, 16, 0, 16);
      }
      expect(capturedBossDeath.length).toBe(2);
      expect(capturedBossDeath[0]!.ref).toBe(scratch);
      expect(capturedBossDeath[0]!.recordShake).toBe(true);
      expect(capturedBossDeath[0]!.rm, 'Site 3 (combat bossDeath) sets reducedMotion=true').toBe(true);
      expect(capturedBossDeath[1]!.rm, 'Site 3 (combat bossDeath) resets reducedMotion=false').toBe(false);

      // --- Site 4: updateVisualEffects victory effDtMs > 0 -> updateActiveBossDeathFx(..., false) (L34108) ---
      sim.phase = 'victory';
      capturedBossDeath.length = 0;
      for (const rm of [true, false] as const) {
        mockReducedMotion = rm;
        updateVisualEffects.call(scene, 16, 16, 0, 16);
      }
      expect(capturedBossDeath.length).toBe(2);
      expect(capturedBossDeath[0]!.ref).toBe(scratch);
      expect(capturedBossDeath[0]!.recordShake).toBe(false);
      expect(capturedBossDeath[0]!.rm, 'Site 4 (victory effDtMs>0 bossDeath) sets reducedMotion=true').toBe(true);
      expect(capturedBossDeath[1]!.rm, 'Site 4 (victory effDtMs>0 bossDeath) resets reducedMotion=false').toBe(false);

      // --- Site 5: updateVisualEffects victory effDtMs === 0 -> updateActiveBossDeathFx(..., false) (L34149) ---
      sim.phase = 'victory';
      capturedBossDeath.length = 0;
      for (const rm of [true, false] as const) {
        mockReducedMotion = rm;
        updateVisualEffects.call(scene, 16, 0, 16, 16);
      }
      expect(capturedBossDeath.length).toBe(2);
      expect(capturedBossDeath[0]!.ref).toBe(scratch);
      expect(capturedBossDeath[0]!.recordShake).toBe(false);
      expect(capturedBossDeath[0]!.rm, 'Site 5 (victory effDtMs===0 bossDeath) sets reducedMotion=true').toBe(true);
      expect(capturedBossDeath[1]!.rm, 'Site 5 (victory effDtMs===0 bossDeath) resets reducedMotion=false').toBe(false);
    } finally {
      cleanup();
    }
  });
});
