import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ACCESSIBILITY,
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  getTurretMuzzleTipAxial,
  type AccessibilitySettings,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  createSimState,
  stepSim,
  turretDefToSimSpec,
  type Projectile,
  type SimState,
} from '../src/sim/index.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

const DARK_BACKING_HEX = 0x0d1015;
const SCATTER_MUZZLE_WALL_R = 38.5;
const SCATTER_BARREL_TIP_AXIAL = 37.6;

interface RecordedSceneOp {
  readonly order: number;
  readonly kind: 'tri' | 'rect' | 'fillPath' | 'strokePath';
  readonly color: number;
  readonly alpha: number;
  readonly signature: string;
  readonly verts: ReadonlyArray<readonly [number, number]>;
}

const { MockSceneBase, SceneWebGLSpy, SceneCanvas2DSpy } = vi.hoisted(() => {
  class MockEventEmitter {
    private readonly listeners = new Map<string, Array<{ fn: ListenerFn; once: boolean }>>();
    public on(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: false });
      this.listeners.set(event, list);
      return this;
    }
    public once(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: true });
      this.listeners.set(event, list);
      return this;
    }
    public off(event: string, fn?: ListenerFn): this {
      if (fn === undefined) {
        this.listeners.delete(event);
        return this;
      }
      const list = this.listeners.get(event);
      if (list !== undefined) {
        const next = list.filter((entry) => entry.fn !== fn);
        if (next.length === 0) this.listeners.delete(event);
        else this.listeners.set(event, next);
      }
      return this;
    }
    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) this.listeners.delete(event);
      else this.listeners.set(event, remaining);
      for (let i = 0; i < snapshot.length; i += 1) snapshot[i]!.fn(...args);
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();
    public exists(key: string): boolean {
      return this.keys.has(key);
    }
    public remove(key: string): void {
      this.keys.delete(key);
    }
  }

  class SceneCanvas2DSpy {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public readonly ops: RecordedSceneOp[] = [];
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public nanCount = 0;
    protected seq = 0;
    protected fillColor = 0xffffff;
    protected fillAlpha = 1;
    protected lineColor = 0xffffff;
    protected lineAlpha = 1;
    private pathPts: Array<readonly [number, number]> = [];
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }
    protected checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) this.nanCount += 1;
      }
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(x: number, y?: number): this {
      this.scrollFactorX = x;
      this.scrollFactorY = y ?? x;
      return this;
    }
    public clear(): this {
      this.ops.length = 0;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.nanCount = 0;
      this.seq = 0;
      this.pathPts = [];
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(w: number, color: number, alpha = 1): this {
      this.checkFinite(w, color, alpha);
      this.lineColor = color;
      this.lineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      const verts: ReadonlyArray<readonly [number, number]> = [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ];
      this.ops.push({
        order: this.seq++,
        kind: 'rect',
        color: this.fillColor,
        alpha: this.fillAlpha,
        signature: `R|${this.fillColor}|${this.fillAlpha.toFixed(5)}|${x.toFixed(3)},${y.toFixed(3)},${w.toFixed(3)},${h.toFixed(3)}`,
        verts,
      });
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public arc(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
      return this;
    }
    public beginPath(): this {
      this.pathPts = [];
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPts.push([x, y]);
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPts.push([x, y]);
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      const verts = this.pathPts.slice();
      this.ops.push({
        order: this.seq++,
        kind: 'fillPath',
        color: this.fillColor,
        alpha: this.fillAlpha,
        signature: `FP|${this.fillColor}|${this.fillAlpha.toFixed(5)}|${verts.map((v) => `${v[0].toFixed(3)},${v[1].toFixed(3)}`).join(';')}`,
        verts,
      });
      this.pathPts = [];
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      const verts = this.pathPts.slice();
      this.ops.push({
        order: this.seq++,
        kind: 'strokePath',
        color: this.lineColor,
        alpha: this.lineAlpha,
        signature: `SP|${this.lineColor}|${this.lineAlpha.toFixed(5)}`,
        verts,
      });
      this.pathPts = [];
      return this;
    }
    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }
    public setScale(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class SceneWebGLSpy extends SceneCanvas2DSpy {
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      const verts: ReadonlyArray<readonly [number, number]> = [
        [x0, y0],
        [x1, y1],
        [x2, y2],
      ];
      this.ops.push({
        order: this.seq++,
        kind: 'tri',
        color: this.fillColor,
        alpha: this.fillAlpha,
        signature: `T|${this.fillColor}|${this.fillAlpha.toFixed(5)}|${x0.toFixed(3)},${y0.toFixed(3)},${x1.toFixed(3)},${y1.toFixed(3)},${x2.toFixed(3)},${y2.toFixed(3)}`,
        verts,
      });
      return this;
    }
  }

  class MockImage {
    public destroyed = false;
    public constructor(_x: number, _y: number, _key: string) {}
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public destroyed = false;
    public style: {
      color: string;
      fontSize: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (next: Record<string, unknown>) => MockText;
    };
    public frame: { source: { resolution: number } };
    public readonly context = { measureText: (s: string) => ({ width: s.length * 10 }) };
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      const res = typeof style.resolution === 'number' ? style.resolution : 1;
      this.frame = { source: { resolution: res } };
      this.style = {
        color: typeof style.color === 'string' ? style.color : '#ffffff',
        fontSize: typeof style.fontSize === 'string' ? style.fontSize : '16px',
        stroke: typeof style.stroke === 'string' ? style.stroke : '#000000',
        strokeThickness: typeof style.strokeThickness === 'number' ? style.strokeThickness : 0,
        resolution: res,
        setStyle: () => this,
      };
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
    public setResolution(r: number): this {
      this.style.resolution = r;
      this.frame.source.resolution = r;
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setStyle(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly scale = Object.assign(new MockEventEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      displaySize: { width: WORLD_WIDTH, height: WORLD_HEIGHT },
      parentSize: { width: WORLD_WIDTH, height: WORLD_HEIGHT },
      refresh: () => {},
    });
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        rotation: 0,
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
        setViewport: () => {},
        setZoom: () => {},
        setScroll: () => {},
        setRotation: () => {},
        setBackgroundColor: () => {},
      },
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      mouse: { disableContextMenu: () => {} },
      activePointer: { x: TURRET_X, y: 460, worldX: TURRET_X, worldY: 460, isDown: false },
      keyboard: {
        addKey: () => ({ isDown: false, on: () => {}, off: () => {} }),
        on: () => {},
        off: () => {},
        removeAllListeners: () => {},
      },
    });
    public readonly game = {
      canvas: { width: WORLD_WIDTH, height: WORLD_HEIGHT, style: {} },
      renderer: { type: 2 },
      events: new MockEventEmitter(),
    };
    public readonly add = {
      graphics: () => new SceneWebGLSpy(this.textures),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
      image: (x: number, y: number, key: string) => new MockImage(x, y, key),
    };
    public constructor(_config?: unknown) {}
  }

  return { MockSceneBase, SceneWebGLSpy, SceneCanvas2DSpy };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32, R: 82, M: 77, V: 86, B: 66, Q: 81, E: 69,
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
        },
      },
    },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface LiveSceneHandle {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: InstanceType<typeof SceneCanvas2DSpy>;
  fxGfx: InstanceType<typeof SceneCanvas2DSpy>;
  textures: unknown;
  armoryOpen: boolean;
  prefersReducedMotion: boolean;
  breachFlashMs: number;
  aegisDischargeFlashMs: number;
  redlineEnterFlashMs: number;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  renderInterp: {
    captureBeforeTick(sim: SimState): void;
    getProjectilePos(p: Projectile, alpha: number, out: { x: number; y: number }): { x: number; y: number };
  };
  fillDeliveryProjScratch(
    p: Projectile,
    px: number,
    py: number,
    isRedline: boolean,
  ): DeliveryProjectileSnapshot;
  create(): void;
  startNewRun(seed?: number): void;
  renderWorld(alpha: number): void;
  getMetaStore(): { resetForTesting(state: Record<string, unknown>): void };
}

const mountedScenes: AshtideScene[] = [];

function mountMawboreScene(seed = 5140): LiveSceneHandle {
  const scene = new AshtideScene();
  mountedScenes.push(scene);
  const s = scene as unknown as LiveSceneHandle;
  s.getMetaStore().resetForTesting({
    ash: 40,
    totalAshEarned: 40,
    unlockedTurretIds: ['ridgebreaker', 'ashrain', 'cinderlob', 'mawbore', 'ashlance', 'tidereel'],
    selectedTurretId: 'mawbore',
    onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
  });
  s.create();
  s.startNewRun(seed);
  s.sim = createSimState(seed, {
    turretSpec: turretDefToSimSpec(TURRET_BY_ID.mawbore),
  });
  s.sim.phase = 'combat';
  s.sim.turret.x = TURRET_X;
  s.sim.turret.y = TURRET_Y;
  s.sim.turret.aimAngle = -Math.PI * 0.5;
  s.sim.turret.fireCooldown = 0;
  s.sim.turret.recoil = 0;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.overheated = false;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.breachFlashMs = 0;
  s.aegisDischargeFlashMs = 0;
  s.redlineEnterFlashMs = 9999;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    shakeEnabled: false,
    shakeIntensity: 0,
    reducedMotion: false,
  };
  return s;
}

function stripBasePrefixAndSuffix(
  all: readonly RecordedSceneOp[],
  base: readonly RecordedSceneOp[],
): readonly RecordedSceneOp[] {
  expect(all.length).toBeGreaterThanOrEqual(base.length);
  let prefix = 0;
  while (prefix < base.length && all[prefix]!.signature === base[prefix]!.signature) {
    prefix += 1;
  }
  const suffixLen = base.length - prefix;
  const suffixStart = all.length - suffixLen;
  expect(all.slice(suffixStart).map((o) => o.signature)).toEqual(
    base.slice(prefix).map((o) => o.signature),
  );
  return all.slice(prefix, suffixStart);
}

interface PelletDiamondInterval {
  readonly minLat: number;
  readonly maxLat: number;
  readonly centerLat: number;
  readonly hull: ReadonlyArray<readonly [number, number]>;
}

function buildConvexHullFromVerts(verts: ReadonlyArray<readonly [number, number]>): ReadonlyArray<readonly [number, number]> {
  const unique: Array<readonly [number, number]> = [];
  for (const pt of verts) {
    if (!unique.some((q) => Math.hypot(q[0] - pt[0], q[1] - pt[1]) < 1e-3)) {
      unique.push(pt);
    }
  }
  const cx = unique.reduce((s, p) => s + p[0], 0) / Math.max(1, unique.length);
  const cy = unique.reduce((s, p) => s + p[1], 0) / Math.max(1, unique.length);
  return unique.sort((p, q) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(q[1] - cy, q[0] - cx));
}

function convexPoly2DSeparationPx(
  a: ReadonlyArray<readonly [number, number]>,
  b: ReadonlyArray<readonly [number, number]>,
): number {
  let maxSep = -Infinity;
  const check = (poly: ReadonlyArray<readonly [number, number]>) => {
    for (let i = 0; i < poly.length; i += 1) {
      const p0 = poly[i]!;
      const p1 = poly[(i + 1) % poly.length]!;
      const ex = p1[0] - p0[0];
      const ey = p1[1] - p0[1];
      const len = Math.hypot(ex, ey);
      if (len < 1e-9) continue;
      const nx = -ey / len;
      const ny = ex / len;
      let minA = Infinity;
      let maxA = -Infinity;
      for (const p of a) {
        const d = p[0] * nx + p[1] * ny;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      let minB = Infinity;
      let maxB = -Infinity;
      for (const p of b) {
        const d = p[0] * nx + p[1] * ny;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      const sep = Math.max(minB - maxA, minA - maxB);
      if (sep > maxSep) maxSep = sep;
    }
  };
  check(a);
  check(b);
  return maxSep;
}

function extractPelletCyanIntervalsFromOps(
  projBrightOps: readonly RecordedSceneOp[],
  turretX: number,
  turretY: number,
  aimAngle: number,
): PelletDiamondInterval[] {
  const fanColor = projBrightOps[0]!.color;
  const diamOps = projBrightOps.filter((op) => op.color !== fanColor);
  expect(diamOps.length, '5 breach_scatter pellets emit 10 cyan diamond ops (2 per diamond)').toBe(10);

  const apx = -Math.sin(aimAngle);
  const apy = Math.cos(aimAngle);
  const intervals: PelletDiamondInterval[] = [];
  for (let i = 0; i < 5; i += 1) {
    const opA = diamOps[i * 2]!;
    const opB = diamOps[i * 2 + 1]!;
    const allVerts = [...opA.verts, ...opB.verts];
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const [vx, vy] of allVerts) {
      const lat = (vx - turretX) * apx + (vy - turretY) * apy;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    intervals.push({
      minLat,
      maxLat,
      centerLat: (minLat + maxLat) * 0.5,
      hull: buildConvexHullFromVerts(allVerts),
    });
  }
  return intervals;
}

function computeAdjacentGaps(intervals: readonly PelletDiamondInterval[]): number[] {
  const sorted = [...intervals].sort((a, b) => a.centerLat - b.centerLat);
  const gaps: number[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      gaps.push(convexPoly2DSeparationPx(sorted[i]!.hull, sorted[j]!.hull));
    }
  }
  return gaps;
}

function makePellet(id: number, overrides: Partial<Projectile> = {}): Projectile {
  return {
    id,
    weaponId: 'mawbore',
    x: TURRET_X,
    y: TURRET_Y - TURRET_MUZZLE_LENGTH,
    prevX: TURRET_X,
    prevY: TURRET_Y - TURRET_MUZZLE_LENGTH,
    vx: 0,
    vy: -980,
    damage: 56,
    baseDamage: 56,
    radius: 4.5,
    pierceLeft: 2,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    lifeTicks: 60,
    traveledDist: TURRET_MUZZLE_LENGTH,
    maxRange: 760,
    hitIds: [],
    isCrit: false,
    inRedline: false,
    delivery: 'breach_scatter',
    ...overrides,
  };
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    const sc = mountedScenes.pop()!;
    (sc as unknown as { events: { emit(ev: string): void } }).events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

describe('[M5-14] mawbore (breach_scatter) tick-0 5-pellet lateral mouth-lip separation', () => {
  it('1. separates all 5 tick-0 tungsten-cyan pellet diamonds with > 0.5px dark obsidian gaps across real stepSim volleys (straight-up + angled, Normal + Redline, multi-seed incl. worst-jitter seed 95, WebGL + Canvas2D) and canonical 19° alpha=0/0.5/1', () => {
    // A. Real stepSim volleys across straight-up & angled aims, Normal & Redline, WebGL & Canvas2D
    const liveMatrix: ReadonlyArray<{
      label: string;
      seed: number;
      aimX: number;
      aimY: number;
      heat: number;
      inRedline: boolean;
      backend: 'webgl' | 'canvas2d';
    }> = [
      { label: 'straight-up normal seed=5133 webgl', seed: 5133, aimX: TURRET_X, aimY: 460, heat: 0, inRedline: false, backend: 'webgl' },
      { label: 'straight-up normal seed=5133 canvas2d', seed: 5133, aimX: TURRET_X, aimY: 460, heat: 0, inRedline: false, backend: 'canvas2d' },
      { label: 'straight-up redline seed=5133 webgl', seed: 5133, aimX: TURRET_X, aimY: 460, heat: 85, inRedline: true, backend: 'webgl' },
      { label: 'straight-up redline seed=5133 canvas2d', seed: 5133, aimX: TURRET_X, aimY: 460, heat: 85, inRedline: true, backend: 'canvas2d' },
      { label: 'worst-jitter normal seed=95 webgl', seed: 95, aimX: TURRET_X, aimY: 460, heat: 0, inRedline: false, backend: 'webgl' },
      { label: 'angled-right (+28deg) normal seed=5140 webgl', seed: 5140, aimX: TURRET_X + 202, aimY: 460, heat: 0, inRedline: false, backend: 'webgl' },
      { label: 'angled-left (-28deg) redline seed=5141 webgl', seed: 5141, aimX: TURRET_X - 202, aimY: 460, heat: 85, inRedline: true, backend: 'webgl' },
      { label: 'angled-right (+28deg) redline seed=95 canvas2d', seed: 95, aimX: TURRET_X + 202, aimY: 460, heat: 85, inRedline: true, backend: 'canvas2d' },
    ];

    for (const tc of liveMatrix) {
      const s = mountMawboreScene(tc.seed);
      s.sim.turret.heat = tc.heat;
      s.sim.turret.inRedlineZone = tc.inRedline;
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.recoil = 0;
      s.renderInterp.captureBeforeTick(s.sim);
      const fireEvents = stepSim(s.sim, { aimX: tc.aimX, aimY: tc.aimY, holdFire: true });
      const livePellets = s.sim.projectiles.slice();
      expect(livePellets.length, `${tc.label}: fires 5 pellets`).toBe(5);
      const fireEv = fireEvents.find((ev) => ev.type === 'fire');
      expect(fireEv, `${tc.label}: emits fire event`).toBeDefined();
      s.sim.ashers = [];

      const worldGfx =
        tc.backend === 'webgl'
          ? new SceneWebGLSpy(s.textures as never)
          : new SceneCanvas2DSpy(s.textures as never);
      const fxGfx =
        tc.backend === 'webgl'
          ? new SceneWebGLSpy(s.textures as never)
          : new SceneCanvas2DSpy(s.textures as never);
      s.worldGfx = worldGfx;
      s.fxGfx = fxGfx;

      // Baseline reticle-only
      s.muzzleFlash.remainingMs = 0;
      s.sim.projectiles = [];
      s.renderWorld(0);
      const baseOps = fxGfx.ops.slice();

      // Solo muzzle flash (contains any redline turret ring + full muzzle flash + reticle)
      const muzzleX = fireEv && fireEv.type === 'fire' ? fireEv.muzzleX : TURRET_X;
      const muzzleY = fireEv && fireEv.type === 'fire' ? fireEv.muzzleY : TURRET_Y - TURRET_MUZZLE_LENGTH;
      const muzzleAngle = fireEv && fireEv.type === 'fire' ? fireEv.angle : s.sim.turret.aimAngle;
      s.muzzleFlash = {
        x: muzzleX,
        y: muzzleY,
        angle: muzzleAngle,
        remainingMs: 52,
        totalMs: 52,
        inRedline: tc.inRedline,
        bright: true,
      };
      s.renderWorld(0);
      const soloMuzzleAllOps = fxGfx.ops.slice();
      expect(soloMuzzleAllOps.length, `${tc.label}: muzzle flash emits ops over baseline`).toBeGreaterThan(
        baseOps.length,
      );

      // Combined tick-0 renderAlpha=0 frame (muzzleFlash + 5 live mawbore pellets)
      s.sim.projectiles = livePellets;
      s.renderWorld(0);
      expect(fxGfx.nanCount + worldGfx.nanCount, `${tc.label}: 0 NaN`).toBe(0);
      if (tc.backend === 'webgl') {
        expect(fxGfx.strokePathCalls + worldGfx.strokePathCalls, `${tc.label}: 0 strokePath`).toBe(0);
      }

      // Projectiles are inserted as a single contiguous block strictly AFTER all muzzle flash ops and BEFORE reticle
      const projOps = stripBasePrefixAndSuffix(fxGfx.ops, soloMuzzleAllOps);
      expect(projOps.length, `${tc.label}: 5-pellet ops emitted`).toBeGreaterThanOrEqual(30);
      const firstProjOrder = Math.min(...projOps.map((o) => o.order));
      expect(
        firstProjOrder,
        `${tc.label}: M5-12 Z-order — all muzzle flash ops strictly precede all 5-pellet ops`,
      ).toBeGreaterThanOrEqual(soloMuzzleAllOps.length - baseOps.length);

      const projDark = projOps.filter((o) => o.color === DARK_BACKING_HEX);
      const projBright = projOps.filter((o) => o.color !== DARK_BACKING_HEX);
      expect(Math.max(...projDark.map((o) => o.order))).toBeLessThan(
        Math.min(...projBright.map((o) => o.order)),
      );

      const intervals = extractPelletCyanIntervalsFromOps(
        projBright,
        s.sim.turret.x,
        s.sim.turret.y,
        s.sim.turret.aimAngle,
      );
      const gaps = computeAdjacentGaps(intervals);
      const minGap = Math.min(...gaps);
      expect(
        minGap,
        `${tc.label}: ALL 10 pairwise tick-0 2D cyan diamond gaps MUST be > 0.5px (min=${minGap.toFixed(2)}px)`,
      ).toBeGreaterThan(0.5);
      // Flared-mouth containment check: outer pellets stay seated inside mawbore +-13.5px mouth lip
      const maxOuterCenterLat = Math.max(...intervals.map((iv) => Math.abs(iv.centerLat)));
      expect(
        maxOuterCenterLat,
        `${tc.label}: outer pellet center |lat| (${maxOuterCenterLat.toFixed(2)}px) <= 13.5px flared mouth`,
      ).toBeLessThanOrEqual(13.5);

      // Signed-angle ordering check: pellets ordered by signed angle MUST keep identical left-to-right lateral order (no center crossover!)
      const ax = Math.cos(s.sim.turret.aimAngle);
      const ay = Math.sin(s.sim.turret.aimAngle);
      const apx = -ay;
      const apy = ax;
      const orderedByAngle = livePellets
        .map((p, idx) => {
          const sp = Math.hypot(p.vx, p.vy);
          const sSin = (p.vx / sp) * apx + (p.vy / sp) * apy;
          return { sSin, centerLat: intervals[idx]!.centerLat };
        })
        .sort((a, b) => a.sSin - b.sSin);
      for (let k = 1; k < orderedByAngle.length; k += 1) {
        expect(
          orderedByAngle[k]!.centerLat,
          `${tc.label}: pellet ${k} must lie strictly right of pellet ${k - 1} (no crossover)`,
        ).toBeGreaterThan(orderedByAngle[k - 1]!.centerLat + 1.0);
      }
    }

    // B. Multi-seed real stepSim robustness sweep (27 seeds incl. seed 95 & 5133, Normal & Redline across alpha=0/0.5/1)
    const sweepScene = mountMawboreScene(1);
    const sweepFx = new SceneWebGLSpy(sweepScene.textures as never);
    sweepScene.fxGfx = sweepFx;
    sweepScene.worldGfx = new SceneWebGLSpy(sweepScene.textures as never);
    for (const seed of [...Array.from({ length: 25 }, (_, i) => i + 1), 95, 5133]) {
      for (const inRedline of [false, true] as const) {
        sweepScene.sim = createSimState(seed, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.mawbore) });
        sweepScene.sim.phase = 'combat';
        sweepScene.sim.turret.x = TURRET_X;
        sweepScene.sim.turret.y = TURRET_Y;
        sweepScene.sim.turret.aimAngle = -Math.PI * 0.5;
        sweepScene.sim.turret.heat = inRedline ? 85 : 0;
        sweepScene.sim.turret.inRedlineZone = inRedline;
        sweepScene.sim.turret.fireCooldown = 0;
        sweepScene.sim.ashers = [];
        sweepScene.renderInterp.captureBeforeTick(sweepScene.sim);
        stepSim(sweepScene.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
        expect(sweepScene.sim.projectiles.length).toBe(5);

        for (const alpha of [0, 0.5, 1] as const) {
          const intervals: PelletDiamondInterval[] = [];
          const probe = { x: 0, y: 0 };
          for (const p of sweepScene.sim.projectiles) {
            sweepScene.renderInterp.getProjectilePos(p, alpha, probe);
            const snap = sweepScene.fillDeliveryProjScratch(p, probe.x, probe.y, inRedline);
            const spy = new SceneWebGLSpy(sweepScene.textures as never);
            drawDeliveryProjectile(spy as unknown as GraphicsLike, snap, true, 1, 250, undefined, undefined, false, 'foreground');
            const fanColor = spy.ops[0]!.color;
            const dOps = spy.ops.filter((o) => o.color !== fanColor);
            const allVerts = dOps.flatMap((o) => o.verts);
            const xs = allVerts.map((v) => v[0] - TURRET_X);
            intervals.push({
              minLat: Math.min(...xs),
              maxLat: Math.max(...xs),
              centerLat: (Math.min(...xs) + Math.max(...xs)) * 0.5,
              hull: buildConvexHullFromVerts(allVerts),
            });
          }
          const minGap = Math.min(...computeAdjacentGaps(intervals));
          expect(
            minGap,
            `27-seed sweep seed=${seed} redline=${inRedline} alpha=${alpha}: 2D minGap (${minGap.toFixed(2)}px) > 0.5px`,
          ).toBeGreaterThan(0.5);
        }
      }
    }

    // C. Canonical uniform 19° 5-pellet volley (-9.5°, -4.75°, 0°, +4.75°, +9.5°) across renderAlpha = 0, 0.5, 1.0
    const sCanon = mountMawboreScene(5142);
    const dt = 1 / 60;
    const canonAngles = [-9.5, -4.75, 0, 4.75, 9.5] as const;
    for (const renderAlpha of [0, 0.5, 1] as const) {
      const intervals: PelletDiamondInterval[] = [];
      for (let i = 0; i < canonAngles.length; i += 1) {
        const ang = -Math.PI * 0.5 + (canonAngles[i]! * Math.PI) / 180;
        const vx = Math.cos(ang) * 980;
        const vy = Math.sin(ang) * 980;
        const px = TURRET_X + vx * dt * renderAlpha;
        const py = TURRET_Y - TURRET_MUZZLE_LENGTH + vy * dt * renderAlpha;
        const p = makePellet(900 + i, { x: px, y: py, prevX: TURRET_X, prevY: TURRET_Y - TURRET_MUZZLE_LENGTH, vx, vy });
        const snap = sCanon.fillDeliveryProjScratch(p, px, py, false);
        if (canonAngles[i] === 0) {
          // Center pellet (0° spread) MUST receive 0.000px lateral offset
          expect(snap.x, `canonical 0° center pellet alpha=${renderAlpha} has 0 lateral shift`).toBeCloseTo(TURRET_X, 6);
        }
        const spy = new SceneWebGLSpy(sCanon.textures as never);
        drawDeliveryProjectile(spy as unknown as GraphicsLike, snap, true, 1, 250, undefined, undefined, false, 'foreground');
        const fanColor = spy.ops[0]!.color;
        const dOps = spy.ops.filter((o) => o.color !== fanColor);
        const allVerts = dOps.flatMap((o) => o.verts);
        const xs = allVerts.map((v) => v[0] - TURRET_X);
        intervals.push({
          minLat: Math.min(...xs),
          maxLat: Math.max(...xs),
          centerLat: (Math.min(...xs) + Math.max(...xs)) * 0.5,
          hull: buildConvexHullFromVerts(allVerts),
        });
      }
      const gaps = computeAdjacentGaps(intervals);
      const minGap = Math.min(...gaps);
      expect(
        minGap,
        `canonical 19° volley alpha=${renderAlpha}: 2D minGap (${minGap.toFixed(2)}px) > 0.5px`,
      ).toBeGreaterThan(0.5);
    }
  });

  it('2. preserves mawbore real 37.6px barrel clearance (minBarrelAxial >= 38.4px, minR >= 38.5px) across renderAlpha=[0,0.5,1], angled aims, r=5/20/30, and ±50° spread (R142-1)', () => {
    expect(getTurretMuzzleTipAxial('breach_scatter', 0)).toBeCloseTo(SCATTER_BARREL_TIP_AXIAL, 5);
    const s = mountMawboreScene(5143);

    // Measure actual zero-recoil barrel tip from drawTurretBarrelProfile
    const barrelSpy = new SceneWebGLSpy(s.textures as never);
    drawTurretBarrelProfile(
      barrelSpy as unknown as GraphicsLike,
      TURRET_X,
      TURRET_Y,
      -Math.PI * 0.5,
      0,
      'breach_scatter',
      0,
      false,
      false,
      0,
      false,
    );
    const actualBarrelTip = TURRET_Y - Math.min(...barrelSpy.ops.flatMap((o) => o.verts.map((v) => v[1])));
    expect(actualBarrelTip).toBeCloseTo(SCATTER_BARREL_TIP_AXIAL, 2);

    // A. Real stepSim 5-pellet volleys across straight-up & angled aims, renderAlpha = 0 / 0.5 / 1
    for (const [label, aimX, aimY, heat] of [
      ['straight-up normal', TURRET_X, 460, 0],
      ['straight-up redline', TURRET_X, 460, 85],
      ['angled +25deg normal', TURRET_X + 177, 460, 0],
      ['angled -30deg redline', TURRET_X - 220, 460, 85],
    ] as const) {
      s.sim = createSimState(5144, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.mawbore) });
      s.sim.phase = 'combat';
      s.sim.turret.x = TURRET_X;
      s.sim.turret.y = TURRET_Y;
      s.sim.turret.heat = heat;
      s.sim.turret.inRedlineZone = heat >= 75;
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.recoil = 0;
      s.sim.ashers = [];
      s.renderInterp.captureBeforeTick(s.sim);
      stepSim(s.sim, { aimX, aimY, holdFire: true });
      const aim = s.sim.turret.aimAngle;
      const ax = Math.cos(aim);
      const ay = Math.sin(aim);
      const probe = { x: 0, y: 0 };

      for (const renderAlpha of [0, 0.5, 1] as const) {
        let minBarrelAxial = Infinity;
        let minR = Infinity;
        for (const p of s.sim.projectiles) {
          s.renderInterp.getProjectilePos(p, renderAlpha, probe);
          const snap = s.fillDeliveryProjScratch(p, probe.x, probe.y, heat >= 75);
          const spy = new SceneWebGLSpy(s.textures as never);
          drawDeliveryProjectile(spy as unknown as GraphicsLike, snap, true, 1, 250);
          expect(spy.ops.length).toBeGreaterThanOrEqual(6);
          for (const op of spy.ops) {
            for (const [vx, vy] of op.verts) {
              const bAx = (vx - TURRET_X) * ax + (vy - TURRET_Y) * ay;
              const r = Math.hypot(vx - TURRET_X, vy - TURRET_Y);
              if (bAx < minBarrelAxial) minBarrelAxial = bAx;
              if (r < minR) minR = r;
            }
          }
        }
        expect(
          minBarrelAxial,
          `${label} alpha=${renderAlpha}: minBarrelAxial (${minBarrelAxial.toFixed(3)}px) >= 38.4px`,
        ).toBeGreaterThanOrEqual(38.4);
        expect(
          minR,
          `${label} alpha=${renderAlpha}: minR (${minR.toFixed(3)}px) >= 38.5px`,
        ).toBeGreaterThanOrEqual(SCATTER_MUZZLE_WALL_R - 0.01);
      }
    }

    // B. Enlarged radii r=5/20/30 & wide ±50° spread across straight-up & +22° rotated turret aims (R142-1)
    for (const aimDeg of [-90, -68] as const) {
      const aimRad = (aimDeg * Math.PI) / 180;
      const ax = Math.cos(aimRad);
      const ay = Math.sin(aimRad);
      s.sim.turret.aimAngle = aimRad;
      const mx = TURRET_X + ax * TURRET_MUZZLE_LENGTH;
      const my = TURRET_Y + ay * TURRET_MUZZLE_LENGTH;

      for (const radius of [5, 20, 30] as const) {
        for (const spreadDeg of [-50, -18, 0, 18, 50] as const) {
          const shotRad = aimRad + (spreadDeg * Math.PI) / 180;
          const p = makePellet(1200 + radius + Math.abs(spreadDeg), {
            x: mx,
            y: my,
            prevX: mx,
            prevY: my,
            vx: Math.cos(shotRad) * 980,
            vy: Math.sin(shotRad) * 980,
            radius,
          });
          const snap = s.fillDeliveryProjScratch(p, mx, my, true);
          const spy = new SceneWebGLSpy(s.textures as never);
          drawDeliveryProjectile(spy as unknown as GraphicsLike, snap, true, 1, 250);
          expect(spy.ops.length).toBeGreaterThanOrEqual(6);

          let minBarrelAxial = Infinity;
          let minR = Infinity;
          for (const op of spy.ops) {
            for (const [vx, vy] of op.verts) {
              const bAx = (vx - TURRET_X) * ax + (vy - TURRET_Y) * ay;
              const r = Math.hypot(vx - TURRET_X, vy - TURRET_Y);
              if (bAx < minBarrelAxial) minBarrelAxial = bAx;
              if (r < minR) minR = r;
            }
          }
          expect(
            minBarrelAxial,
            `aim=${aimDeg}° r=${radius} spread=${spreadDeg}°: minBarrelAxial (${minBarrelAxial.toFixed(3)}px) >= 38.4px`,
          ).toBeGreaterThanOrEqual(38.4);
          expect(
            minR,
            `aim=${aimDeg}° r=${radius} spread=${spreadDeg}°: minR (${minR.toFixed(3)}px) >= 38.5px`,
          ).toBeGreaterThanOrEqual(SCATTER_MUZZLE_WALL_R - 0.05);
        }
      }
    }
  });

  it('3. guarantees C0 continuity, strict monotonicity (fwd=28..140), exact 0px handoff pop, smooth aimDot [0.50,0.62] & lat [34.5,42], 0 downrange trig, and deployable/bounced exclusion', () => {
    const s = mountMawboreScene(5145);
    s.sim.turret.x = TURRET_X;
    s.sim.turret.y = TURRET_Y;
    s.sim.turret.aimAngle = -Math.PI * 0.5;

    // A. fwd = 28..140 monotonic C0 sweep across spread angles ±50°, ±18°, ±9.5°, ±4.75°, 0° & radii 4.5, 5, 6, 20, 30
    for (const radius of [4.5, 5, 6, 20, 30] as const) {
      for (const spreadDeg of [-50, -18, -9.5, -4.75, 0, 4.75, 9.5, 18, 50] as const) {
        const ang = -Math.PI * 0.5 + (spreadDeg * Math.PI) / 180;
        const dx = Math.cos(ang);
        const dy = Math.sin(ang);
        let prevRenderFwd = -Infinity;
        let prevX = NaN;
        let prevY = NaN;
        let sawClamped = false;
        let sawUnclamped = false;
        const maxSweepFwd = radius >= 20 ? 185 : 140;
        for (let fwd = 28; fwd <= maxSweepFwd; fwd += 0.5) {
          const px = TURRET_X + dx * fwd;
          const py = TURRET_Y + dy * fwd;
          const p = makePellet(2000 + Math.round(fwd * 2), {
            x: px,
            y: py,
            prevX: px,
            prevY: py,
            vx: dx * 980,
            vy: dy * 980,
            radius,
          });
          const snap = s.fillDeliveryProjScratch(p, px, py, true);
          const renderFwd = (snap.x - TURRET_X) * dx + (snap.y - TURRET_Y) * dy;
          if (Number.isFinite(prevRenderFwd)) {
            expect(
              renderFwd,
              `r=${radius} spread=${spreadDeg}° fwd=${fwd}: renderFwd monotonic`,
            ).toBeGreaterThanOrEqual(prevRenderFwd - 1e-6);
            expect(
              renderFwd - prevRenderFwd,
              `r=${radius} spread=${spreadDeg}° fwd=${fwd}: C0 fwd step <= 0.65px per 0.5px`,
            ).toBeLessThanOrEqual(0.65);
            expect(
              Math.hypot(snap.x - prevX, snap.y - prevY),
              `r=${radius} spread=${spreadDeg}° fwd=${fwd}: C0 2D step <= 1.1px per 0.5px (0 handoff pop)`,
            ).toBeLessThanOrEqual(1.1);
          }
          prevRenderFwd = renderFwd;
          prevX = snap.x;
          prevY = snap.y;

          if (snap.muzzleTailClampDist !== undefined) {
            sawClamped = true;
            if (spreadDeg === 0) {
              expect(snap.x, `r=${radius} spread=0° fwd=${fwd}: 0px lateral shift`).toBeCloseTo(px, 6);
            }
          } else {
            sawUnclamped = true;
            expect(snap.x, `r=${radius} spread=${spreadDeg}° fwd=${fwd}: exact 0px offset post-handoff`).toBeCloseTo(px, 6);
            expect(snap.y, `r=${radius} spread=${spreadDeg}° fwd=${fwd}: exact 0px offset post-handoff`).toBeCloseTo(py, 6);
          }
        }
        expect(sawClamped, `r=${radius} spread=${spreadDeg}° exercised birth zone`).toBe(true);
        expect(sawUnclamped, `r=${radius} spread=${spreadDeg}° exited cleanly to 0 offset`).toBe(true);
      }
    }

    // B. Smooth aimDot sweep across [0.50, 0.62] (0..80 deg in 0.1 deg steps) — zero teleport cliff
    let prevAimX = NaN;
    let prevAimY = NaN;
    for (let d10 = 0; d10 <= 800; d10 += 1) {
      s.sim.turret.aimAngle = ((-90 + d10 * 0.1) * Math.PI) / 180;
      const p = makePellet(3000, { x: TURRET_X, y: TURRET_Y - 34, vx: 0, vy: -980, radius: 4.5 });
      const snap = s.fillDeliveryProjScratch(p, p.x, p.y, true);
      if (Number.isFinite(prevAimX)) {
        expect(
          Math.hypot(snap.x - prevAimX, snap.y - prevAimY),
          `aim sweep ${(d10 * 0.1).toFixed(1)}deg: 0.1deg step must stay smooth (< 1.1px, 0 cliff)`,
        ).toBeLessThan(1.1);
      }
      prevAimX = snap.x;
      prevAimY = snap.y;
    }
    // Beyond aimDot <= 0.50 (deg >= 60°), mouth-lip lateral offset is strictly 0 (snap.x === px for upright pellet)
    s.sim.turret.aimAngle = ((-90 + 65) * Math.PI) / 180;
    const pastAimSnap = s.fillDeliveryProjScratch(
      makePellet(3001, { x: TURRET_X, y: TURRET_Y - 34, vx: 0, vy: -980, radius: 4.5 }),
      TURRET_X,
      TURRET_Y - 34,
      true,
    );
    expect(pastAimSnap.x, 'aimDot <= 0.50 produces exact 0px lateral mouth offset').toBeCloseTo(TURRET_X, 6);

    // C. Smooth lat sweep across BOTH mouthLatBlend [12, 30] and R142-1 latBlend [33, 43] at angled spread = +18° and +5° (step 0.1px)
    s.sim.turret.aimAngle = -Math.PI * 0.5;
    const ang5 = ((-90 + 5) * Math.PI) / 180;
    const dx5 = Math.cos(ang5);
    const dy5 = Math.sin(ang5);
    let prevMouthLatX = NaN;
    let prevMouthLatY = NaN;
    for (let l10 = 120; l10 <= 300; l10 += 1) {
      const L = l10 * 0.1;
      const px = TURRET_X + dx5 * 40 + -dy5 * L;
      const py = TURRET_Y + dy5 * 40 + dx5 * L;
      const p = makePellet(3050, { x: px, y: py, vx: dx5 * 980, vy: dy5 * 980, radius: 4.5 });
      const snap = s.fillDeliveryProjScratch(p, px, py, true);
      if (Number.isFinite(prevMouthLatX)) {
        expect(
          Math.hypot(snap.x - prevMouthLatX, snap.y - prevMouthLatY),
          `lat=${L.toFixed(1)} @ +5°: 0.1px mouthLatBlend step stays C0 smooth (< 0.35px)`,
        ).toBeLessThan(0.35);
      }
      prevMouthLatX = snap.x;
      prevMouthLatY = snap.y;
    }

    const ang18 = ((-90 + 18) * Math.PI) / 180;
    const dx18 = Math.cos(ang18);
    const dy18 = Math.sin(ang18);
    const perp18X = -dy18;
    const perp18Y = dx18;
    let prevLatX = NaN;
    let prevLatY = NaN;
    for (let l10 = 330; l10 <= 430; l10 += 1) {
      const L = l10 * 0.1;
      const px = TURRET_X + dx18 * 40 + perp18X * L;
      const py = TURRET_Y + dy18 * 40 + perp18Y * L;
      const p = makePellet(3100, { x: px, y: py, vx: dx18 * 980, vy: dy18 * 980, radius: 4.5 });
      const snap = s.fillDeliveryProjScratch(p, px, py, true);
      if (Number.isFinite(prevLatX)) {
        expect(
          Math.hypot(snap.x - prevLatX, snap.y - prevLatY),
          `lat=${L.toFixed(1)} @ +18°: 0.1px lat step stays C0 smooth (< 0.75px)`,
        ).toBeLessThan(0.75);
      }
      prevLatX = snap.x;
      prevLatY = snap.y;
      if (L >= 42) {
        expect(snap.x, `lat=${L.toFixed(1)} >= 42 exits cleanly to 0px offset`).toBeCloseTo(px, 6);
        expect(snap.y, `lat=${L.toFixed(1)} >= 42 exits cleanly to 0px offset`).toBeCloseTo(py, 6);
        expect(snap.muzzleTailClampDist).toBeUndefined();
      }
    }

    // D. Downrange 0-trig proof
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    for (const dist of [140, 260, 480, 740] as const) {
      const px = TURRET_X + dx18 * dist;
      const py = TURRET_Y + dy18 * dist;
      const dr = makePellet(3200 + dist, { x: px, y: py, vx: dx18 * 980, vy: dy18 * 980, radius: 4.5 });
      const snap = s.fillDeliveryProjScratch(dr, px, py, true);
      expect(snap.muzzleTailClampDist).toBeUndefined();
      expect(snap.x).toBe(px);
      expect(snap.y).toBe(py);
    }
    expect(cosSpy, 'downrange breach_scatter makes 0 Math.cos calls').toHaveBeenCalledTimes(0);
    expect(sinSpy, 'downrange breach_scatter makes 0 Math.sin calls').toHaveBeenCalledTimes(0);
    cosSpy.mockRestore();
    sinSpy.mockRestore();

    // E. Deployable & bounced angled pellets stay at exact 0px offset
    for (const [label, extra] of [
      ['deployable', { isDeployableShot: true }],
      ['bounced', { bouncedCount: 1 }],
    ] as const) {
      const p = makePellet(3300, {
        x: TURRET_X,
        y: TURRET_Y - 34,
        vx: dx18 * 980,
        vy: dy18 * 980,
        radius: 4.5,
        ...extra,
      });
      const snap = s.fillDeliveryProjScratch(p, p.x, p.y, true);
      expect(snap.muzzleTailClampDist, `${label}: unclamped`).toBeUndefined();
      expect(snap.x, `${label}: 0px x offset`).toBe(p.x);
      expect(snap.y, `${label}: 0px y offset`).toBe(p.y);
    }
  });

  it('4. maintains zero-GC and forbidden-term hygiene in AshtideScene.ts fillDeliveryProjScratch', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    expect(src.match(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i)).toBeNull();
    expect(src.match(/\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/)).toBeNull();

    const sig = 'private fillDeliveryProjScratch(';
    const start = src.indexOf(sig);
    expect(start).toBeGreaterThan(-1);
    const open = src.indexOf('{', start);
    let depth = 0;
    let body = '';
    for (let i = open; i < src.length; i += 1) {
      if (src[i] === '{') depth += 1;
      else if (src[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          body = src.slice(start, i + 1);
          break;
        }
      }
    }
    expect(body.length).toBeGreaterThan(200);
    expect(body, 'fillDeliveryProjScratch: zero per-frame allocations').not.toMatch(/new\s+[A-Z]/);
    expect(body, 'fillDeliveryProjScratch: zero per-frame arrow closures').not.toMatch(/=>/);
  });
});
