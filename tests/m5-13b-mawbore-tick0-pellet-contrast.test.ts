import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ACCESSIBILITY,
  drawDeliveryProjectile,
  drawTurretMuzzleFlash,
  type AccessibilitySettings,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type MuzzleFlashGraphicsLike,
  type TurretMuzzleFlashOptions,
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

type RgbTuple = readonly [number, number, number];
type ListenerFn = (...args: readonly unknown[]) => void;

const DARK_BACKING_HEX = 0x0d1015;
const ASPHALT_HEX = 0x25282f;
const ROAD_DARK_HEX = 0x181c23;
const ROAD_LIGHT_HEX = 0x333845;
const BULWARK_2X_HEX = 0x416674;
const HAZARD_STRIPE_HEX = 0xbc8025;
const SCATTER_GLOW_STEADY_HEX = 0xf2ab44;
const MUZZLE_OUTER_NORMAL_HEX = 0xf59e0b;
const MUZZLE_OUTER_REDLINE_SCENE_HEX = 0xff8c3a;
const MUZZLE_CORE_NORMAL_HEX = 0xffffff;
const MUZZLE_CORE_REDLINE_HEX = 0xfde047;
const SCATTER_MUZZLE_WALL_R = 38.5;
const SCATTER_DIAMOND_BACK_EXTEND_PX = (1.2 * Math.hypot(0.95, 0.85)) / 0.85;

// Brettel/Vienot linear-RGB CVD simulation matrices (Deuteranopia & Protanopia)
const DEUTERANOPIA_MATRIX = [0.625, 0.375, 0, 0.7, 0.3, 0, 0, 0.3, 0.7] as const;
const PROTANOPIA_MATRIX = [0.567, 0.433, 0, 0.558, 0.442, 0, 0, 0.242, 0.758] as const;

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v: number): number {
  const clamped = Math.max(0, Math.min(1, v));
  const s = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return s * 255;
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function rgbDistance(a: RgbTuple, b: RgbTuple): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function simulateCvd(rgb: RgbTuple, m: readonly number[]): RgbTuple {
  const r = srgbToLinear(rgb[0]);
  const g = srgbToLinear(rgb[1]);
  const b = srgbToLinear(rgb[2]);
  return [
    linearToSrgb(m[0]! * r + m[1]! * g + m[2]! * b),
    linearToSrgb(m[3]! * r + m[4]! * g + m[5]! * b),
    linearToSrgb(m[6]! * r + m[7]! * g + m[8]! * b),
  ];
}

function minInwardPolygonDistance(
  verts: readonly (readonly [number, number])[],
  px: number,
  py: number,
): number {
  let area2 = 0;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    area2 += ax * by - ay * bx;
  }
  const sign = area2 >= 0 ? 1 : -1;
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    const len = Math.hypot(bx - ax, by - ay);
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const dist = (sign * cross) / len;
    if (dist < minDist) minDist = dist;
  }
  return minDist;
}

function pointInTri(
  px: number,
  py: number,
  t: { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number },
): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-4 || d2 < -1e-4 || d3 < -1e-4;
  const hasPos = d1 > 1e-4 || d2 > 1e-4 || d3 > 1e-4;
  return !(hasNeg && hasPos);
}

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedPoly {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: ReadonlyArray<readonly [number, number]>;
}

class WebGLSpy implements GraphicsLike, MuzzleFlashGraphicsLike {
  readonly triangles: RecordedTri[] = [];
  strokePathCalls = 0;
  fillPathCalls = 0;
  nonFiniteCount = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  private check(...vals: readonly number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) this.nonFiniteCount += 1;
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    return this;
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.check(x0, y0, x1, y1, x2, y2);
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.fillPathCalls += 1;
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class Canvas2DSpy implements MuzzleFlashGraphicsLike {
  readonly polys: RecordedPoly[] = [];
  strokePathCalls = 0;
  nonFiniteCount = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;
  private pts: Array<readonly [number, number]> = [];

  private check(...vals: readonly number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) this.nonFiniteCount += 1;
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    return this;
  }

  beginPath(): this {
    this.pts = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.pts.push([x, y]);
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.pts.push([x, y]);
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.polys.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      points: this.pts.slice(),
    });
    this.pts = [];
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

// ---------------------------------------------------------------------------
// Hoisted Phaser Mock for Live AshtideScene Tick-0 Mawbore Integration
// ---------------------------------------------------------------------------
interface RecordedSceneOp {
  readonly order: number;
  readonly kind: 'tri' | 'rect' | 'fillPath' | 'strokePath';
  readonly color: number;
  readonly alpha: number;
  readonly signature: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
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
        minX: Math.min(x, x + w),
        maxX: Math.max(x, x + w),
        minY: Math.min(y, y + h),
        maxY: Math.max(y, y + h),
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
      const xs = verts.map((v) => v[0]);
      const ys = verts.map((v) => v[1]);
      this.ops.push({
        order: this.seq++,
        kind: 'fillPath',
        color: this.fillColor,
        alpha: this.fillAlpha,
        signature: `FP|${this.fillColor}|${this.fillAlpha.toFixed(5)}|${verts.map((v) => `${v[0].toFixed(3)},${v[1].toFixed(3)}`).join(';')}`,
        minX: xs.length > 0 ? Math.min(...xs) : 0,
        maxX: xs.length > 0 ? Math.max(...xs) : 0,
        minY: ys.length > 0 ? Math.min(...ys) : 0,
        maxY: ys.length > 0 ? Math.max(...ys) : 0,
        verts,
      });
      this.pathPts = [];
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      const verts = this.pathPts.slice();
      const xs = verts.map((v) => v[0]);
      const ys = verts.map((v) => v[1]);
      this.ops.push({
        order: this.seq++,
        kind: 'strokePath',
        color: this.lineColor,
        alpha: this.lineAlpha,
        signature: `SP|${this.lineColor}|${this.lineAlpha.toFixed(5)}`,
        minX: xs.length > 0 ? Math.min(...xs) : 0,
        maxX: xs.length > 0 ? Math.max(...xs) : 0,
        minY: ys.length > 0 ? Math.min(...ys) : 0,
        maxY: ys.length > 0 ? Math.max(...ys) : 0,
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
        minX: Math.min(x0, x1, x2),
        maxX: Math.max(x0, x1, x2),
        minY: Math.min(y0, y1, y2),
        maxY: Math.max(y0, y1, y2),
        verts,
      });
      return this;
    }
  }

  class MockImage {
    public destroyed = false;
    public constructor(_x: number, _y: number, _key: string) {}
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void { this.destroyed = true; }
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
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setResolution(r: number): this { this.style.resolution = r; this.frame.source.resolution = r; return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setWordWrapWidth(): this { return this; }
    public setStyle(): this { return this; }
    public destroy(): void { this.destroyed = true; }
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
  renderInterp: { captureBeforeTick(sim: SimState): void };
  create(): void;
  startNewRun(seed?: number): void;
  renderWorld(alpha: number): void;
  getMetaStore(): { resetForTesting(state: Record<string, unknown>): void };
}

const mountedScenes: AshtideScene[] = [];

function mountMawboreScene(seed = 5132): LiveSceneHandle {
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
  return s;
}

function stripBaseTail(
  all: readonly RecordedSceneOp[],
  base: readonly RecordedSceneOp[],
): readonly RecordedSceneOp[] {
  expect(all.length).toBeGreaterThanOrEqual(base.length);
  const split = all.length - base.length;
  expect(all.slice(split).map((o) => o.signature)).toEqual(base.map((o) => o.signature));
  return all.slice(0, split);
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    const sc = mountedScenes.pop()!;
    (sc as unknown as { events: { emit(ev: string): void } }).events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

function makeMuzzleFlashOpts(
  overrides: Partial<TurretMuzzleFlashOptions> = {},
): TurretMuzzleFlashOptions {
  return {
    x: TURRET_X,
    y: TURRET_Y - TURRET_MUZZLE_LENGTH,
    angle: -Math.PI * 0.5,
    progress: 1,
    scale: 1.24,
    delivery: 'breach_scatter',
    inRedline: false,
    flashVisible: true,
    flashIntensity: 1,
    bright: true,
    smoothMorph: true,
    ...overrides,
  };
}

describe('[M5-13B] mawbore (breach_scatter) tick-0 pellet vs shotgun blast core contrast & readability', () => {
  it('1. achieves high WCAG luminance & chromatic separation between breach_scatter pellet diamond, obsidian rim, and shotgun blast core across normal/redline/crit, Flash 0%..100%, WebGL + Canvas2D', () => {
    const asphRgb = unpackHex(ASPHALT_HEX);
    const roadDarkRgb = unpackHex(ROAD_DARK_HEX);
    const roadLightRgb = unpackHex(ROAD_LIGHT_HEX);
    const bulwarkRgb = unpackHex(BULWARK_2X_HEX);
    const hazardRgb = unpackHex(HAZARD_STRIPE_HEX);
    const darkBkRgb = unpackHex(DARK_BACKING_HEX);

    // Measure actual composited breach_scatter blast outer & core colors emitted by drawTurretMuzzleFlash (normal & redline)
    const blastCores = new Map<'normal' | 'redline', {
      outerRgb: RgbTuple;
      coreRgb: RgbTuple;
      coreMaxAxialPx: number;
    }>();

    for (const [mode, inRedline, scale, outerHex, coreHex] of [
      ['normal', false, 1.24, MUZZLE_OUTER_NORMAL_HEX, MUZZLE_CORE_NORMAL_HEX],
      ['redline', true, 1.24 * 1.32, MUZZLE_OUTER_REDLINE_SCENE_HEX, MUZZLE_CORE_REDLINE_HEX],
    ] as const) {
      const wgBk = new WebGLSpy();
      const wgFg = new WebGLSpy();
      const c2dFg = new Canvas2DSpy();
      const baseOpts = makeMuzzleFlashOpts({
        inRedline,
        scale,
        outerColorOverride: outerHex,
        outerAlphaOverride: 0.96,
        coreAlphaOverride: 0.96,
      });
      drawTurretMuzzleFlash(wgBk, {
        ...baseOpts,
        passMode: 'backing',
        backingPadPx: 2,
        backingColor: DARK_BACKING_HEX,
        backingAlpha: 0.9,
      });
      drawTurretMuzzleFlash(wgFg, { ...baseOpts, passMode: 'foreground' });
      drawTurretMuzzleFlash(c2dFg, { ...baseOpts, passMode: 'foreground' });

      expect(wgBk.strokePathCalls + wgFg.strokePathCalls + c2dFg.strokePathCalls).toBe(0);
      expect(wgBk.nonFiniteCount + wgFg.nonFiniteCount + c2dFg.nonFiniteCount).toBe(0);
      expect(wgFg.fillPathCalls).toBe(0);

      const coreTris = wgFg.triangles.filter((t) => t.color === coreHex);
      const outerTris = wgFg.triangles.filter((t) => t.color === outerHex);
      expect(outerTris.length, `${mode}: 6 outer scatter bloom tris`).toBe(6);
      expect(coreTris.length, `${mode}: >= 6 inner core tris`).toBeGreaterThanOrEqual(6);

      // Every bright core vertex & centroid remains strictly enclosed inside Pass-1 dark backing
      for (const ct of coreTris) {
        for (const [vx, vy] of [
          [ct.x0, ct.y0],
          [ct.x1, ct.y1],
          [ct.x2, ct.y2],
          [(ct.x0 + ct.x1 + ct.x2) / 3, (ct.y0 + ct.y1 + ct.y2) / 3],
        ] as const) {
          expect(
            wgBk.triangles.some((bt) => pointInTri(vx, vy, bt)),
            `${mode}: core vertex (${vx.toFixed(2)},${vy.toFixed(2)}) covered by Pass-1 backing`,
          ).toBe(true);
        }
      }

      // Inner white/yellow blast core stays tightly anchored near the breech throat so tick-0 pellets
      // clear into the warm amber outer petals instead of being engulfed up to 21.5px / 28.4px ahead of muzzle
      const coreMaxAxialPx = Math.max(
        ...coreTris.flatMap((t) => [baseOpts.y - t.y0, baseOpts.y - t.y1, baseOpts.y - t.y2]),
      );
      const maxAllowedCoreReach = inRedline ? 22.0 : 16.5;
      expect(
        coreMaxAxialPx,
        `${mode}: breach_scatter white/yellow core axial reach (${coreMaxAxialPx.toFixed(2)}px) <= ${maxAllowedCoreReach}px`,
      ).toBeLessThanOrEqual(maxAllowedCoreReach);

      // WebGL vs Canvas2D core reach parity
      const c2dCorePolys = c2dFg.polys.filter((p) => p.color === coreHex);
      expect(c2dCorePolys.length).toBeGreaterThanOrEqual(4);
      const c2dCoreMaxAxialPx = Math.max(
        ...c2dCorePolys.flatMap((p) => p.points.map((pt) => baseOpts.y - pt[1])),
      );
      expect(c2dCoreMaxAxialPx).toBeCloseTo(coreMaxAxialPx, 3);

      const mfBkComp = blendFloat(darkBkRgb, 0.9, asphRgb);
      const mfOuterComp = blendFloat(unpackHex(outerHex), outerTris[0]!.alpha, mfBkComp);
      const mfCoreComp = blendFloat(unpackHex(coreHex), coreTris[0]!.alpha, mfOuterComp);
      blastCores.set(mode, { outerRgb: mfOuterComp, coreRgb: mfCoreComp, coreMaxAxialPx });
    }

    const normalBlast = blastCores.get('normal')!;
    const redlineBlast = blastCores.get('redline')!;
    const rimOverCoreNorm = blendFloat(darkBkRgb, 0.85, normalBlast.coreRgb);
    const rimOverCoreRed = blendFloat(darkBkRgb, 0.85, redlineBlast.coreRgb);
    const rimOverAsph = blendFloat(darkBkRgb, 0.85, asphRgb);
    const rimOverBulwark = blendFloat(darkBkRgb, 0.85, bulwarkRgb);
    const rimOverHazard = blendFloat(darkBkRgb, 0.85, hazardRgb);

    // Pass-1 dark rim itself has > 10:1 WCAG contrast against both normal & redline blast cores
    expect(contrastRatio(rgbLum(rimOverCoreNorm), rgbLum(normalBlast.coreRgb))).toBeGreaterThanOrEqual(10.0);
    expect(contrastRatio(rgbLum(rimOverCoreRed), rgbLum(redlineBlast.coreRgb))).toBeGreaterThanOrEqual(9.5);

    // Evaluate breach_scatter pellets across normal/redline/crit, Flash 0%/50%/100%, tick-0 clamped & unclamped
    for (const inRedline of [false, true] as const) {
      for (const isCrit of [false, true] as const) {
        for (const [fLabel, flashVisible, flashIntensity] of [
          ['0%', false, 0],
          ['50%', true, 0.5],
          ['100%', true, 1.0],
        ] as const) {
          for (const radius of [4.5, 6] as const) {
            const proj: DeliveryProjectileSnapshot = {
              x: TURRET_X,
              y: 792,
              vx: 0,
              vy: -980,
              radius,
              delivery: 'breach_scatter',
              inRedline,
              isCrit,
              muzzleTailClampDist: 6.1,
            };
            const wg = new WebGLSpy();
            const c2d = new Canvas2DSpy();
            drawDeliveryProjectile(wg, proj, flashVisible, flashIntensity, 250);
            drawDeliveryProjectile(c2d as unknown as GraphicsLike, proj, flashVisible, flashIntensity, 250);

            expect(wg.strokePathCalls + c2d.strokePathCalls).toBe(0);
            expect(wg.nonFiniteCount + c2d.nonFiniteCount).toBe(0);
            expect(wg.fillPathCalls).toBe(0);

            const pass1 = wg.triangles.filter((t) => t.color === DARK_BACKING_HEX);
            const pass2 = wg.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
            expect(pass1.length).toBe(3); // tick-0 clamped: 1 fan + 2 diamond
            expect(pass2.length).toBe(3);
            expect(Math.max(...pass1.map((t) => t.order))).toBeLessThan(Math.min(...pass2.map((t) => t.order)));
            expect(pass1[0]!.alpha).toBeCloseTo(0.85, 5);

            const fanTri = pass2[0]!;
            const diamTri0 = pass2[1]!;
            const diamTri1 = pass2[2]!;
            const bkDiam0 = pass1[1]!;
            const bkDiam1 = pass1[2]!;
            expect(diamTri0.color).toBe(diamTri1.color);
            expect(diamTri0.alpha).toBe(diamTri1.alpha);

            if (!flashVisible) {
              expect(fanTri.color, 'preserves SCATTER_GLOW_STEADY 0xf2ab44 at Flash 0%').toBe(
                SCATTER_GLOW_STEADY_HEX,
              );
            }

            // Canvas2D color & alpha parity for the primary diamond
            const c2dDiam = c2d.polys.find((p) => p.color === diamTri0.color);
            expect(c2dDiam, `C2D emits matching diamond color @${fLabel}`).toBeDefined();
            expect(c2dDiam!.alpha).toBeCloseTo(diamTri0.alpha, 6);

            // Strengthened obsidian dark contour rim: exact inward normal clearance >= 1.50px on ALL 4 diamond edges
            // while Pass-1 rear bound stays strictly within SCATTER_DIAMOND_BACK_EXTEND_PX (0.00px clearance regression!)
            const bkVerts: ReadonlyArray<readonly [number, number]> = [
              [bkDiam0.x0, bkDiam0.y0],
              [bkDiam0.x1, bkDiam0.y1],
              [bkDiam0.x2, bkDiam0.y2],
              [bkDiam1.x2, bkDiam1.y2],
            ];
            const fgVerts: ReadonlyArray<readonly [number, number]> = [
              [diamTri0.x0, diamTri0.y0],
              [diamTri0.x1, diamTri0.y1],
              [diamTri0.x2, diamTri0.y2],
              [diamTri1.x2, diamTri1.y2],
            ];
            const minRimClearance = Math.min(
              ...fgVerts.map(([vx, vy]) => minInwardPolygonDistance(bkVerts, vx, vy)),
            );
            expect(
              minRimClearance,
              `r=${radius} @${fLabel}: strengthened obsidian contour rim (${minRimClearance.toFixed(3)}px) >= 1.50px`,
            ).toBeGreaterThanOrEqual(1.5);

            // Foreground diamond front apex still strictly caps the amber fan wake nose
            const fgFrontY = Math.min(...fgVerts.map((v) => v[1]));
            const fanFrontY = Math.min(fanTri.y0, fanTri.y1, fanTri.y2);
            expect(fgFrontY, `r=${radius}: diamond nose caps fan apex`).toBeLessThan(fanFrontY);

            // Pass-1 diamond backing rear vertex stays strictly locked to exact shardR*0.95 + SCATTER_DIAMOND_BACK_EXTEND_PX
            const shardR = Math.max(4.5, radius * 0.95);
            const expectedRearY = proj.y + shardR * 0.95 + SCATTER_DIAMOND_BACK_EXTEND_PX;
            const actualRearY = Math.max(...bkVerts.map((v) => v[1]));
            expect(actualRearY).toBeCloseTo(expectedRearY, 4);

            // Exact WCAG & chromatic separation checks for pellet diamond fill
            const diamRgb = unpackHex(diamTri0.color);
            const tag = `rl=${inRedline} crit=${isCrit} flash=${fLabel} r=${radius}`;

            const overRimCoreN_F = blendFloat(diamRgb, diamTri0.alpha, rimOverCoreNorm);
            const overRimCoreN_8 = blend8Bit(diamRgb, diamTri0.alpha, rimOverCoreNorm);
            const overRimCoreR_F = blendFloat(diamRgb, diamTri0.alpha, rimOverCoreRed);
            const overRimCoreR_8 = blend8Bit(diamRgb, diamTri0.alpha, rimOverCoreRed);

            // 1) Pellet diamond directly vs normal white blast core: WCAG >= 3.05:1 & ΔRGB >= 200
            expect(
              contrastRatio(rgbLum(overRimCoreN_F), rgbLum(normalBlast.coreRgb)),
              `${tag}: pellet diamond vs normal blast core float CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              contrastRatio(rgbLum(overRimCoreN_8), rgbLum(normalBlast.coreRgb)),
              `${tag}: pellet diamond vs normal blast core 8-bit CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              rgbDistance(overRimCoreN_F, normalBlast.coreRgb),
              `${tag}: pellet diamond vs normal blast core ΔRGB >= 200`,
            ).toBeGreaterThanOrEqual(200);

            // 2) Pellet diamond directly vs redline yellow blast core: CR >= 2.35:1 & ΔRGB >= 220
            expect(
              contrastRatio(rgbLum(overRimCoreR_F), rgbLum(redlineBlast.coreRgb)),
              `${tag}: pellet diamond vs redline blast core float CR >= 2.35`,
            ).toBeGreaterThanOrEqual(2.35);
            expect(
              contrastRatio(rgbLum(overRimCoreR_8), rgbLum(redlineBlast.coreRgb)),
              `${tag}: pellet diamond vs redline blast core 8-bit CR >= 2.35`,
            ).toBeGreaterThanOrEqual(2.35);
            expect(
              rgbDistance(overRimCoreR_F, redlineBlast.coreRgb),
              `${tag}: pellet diamond vs redline blast core ΔRGB >= 220`,
            ).toBeGreaterThanOrEqual(220);

            // 3) Complementary chromatic opposition vs amber/orange blast outer petals & own amber fan wake (+ CVD safe!)
            expect(rgbDistance(overRimCoreN_F, normalBlast.outerRgb)).toBeGreaterThanOrEqual(220);
            expect(rgbDistance(overRimCoreR_F, redlineBlast.outerRgb)).toBeGreaterThanOrEqual(220);
            expect(rgbDistance(overRimCoreN_F, unpackHex(fanTri.color))).toBeGreaterThanOrEqual(220);
            expect(
              rgbDistance(
                simulateCvd(overRimCoreN_F, DEUTERANOPIA_MATRIX),
                simulateCvd(normalBlast.coreRgb, DEUTERANOPIA_MATRIX),
              ),
              `${tag}: Deuteranopia ΔRGB vs normal blast core >= 180`,
            ).toBeGreaterThanOrEqual(180);
            expect(
              rgbDistance(
                simulateCvd(overRimCoreN_F, DEUTERANOPIA_MATRIX),
                simulateCvd(normalBlast.outerRgb, DEUTERANOPIA_MATRIX),
              ),
              `${tag}: Deuteranopia ΔRGB vs amber outer blast >= 165`,
            ).toBeGreaterThanOrEqual(165);
            expect(
              rgbDistance(
                simulateCvd(overRimCoreN_F, PROTANOPIA_MATRIX),
                simulateCvd(normalBlast.outerRgb, PROTANOPIA_MATRIX),
              ),
              `${tag}: Protanopia ΔRGB vs amber outer blast >= 160`,
            ).toBeGreaterThanOrEqual(160);

            // 4) Pellet diamond vs its own obsidian dark rim (over blast cores) & vs road/bulwark/hazard surfaces: ALL >= 3.05:1
            expect(contrastRatio(rgbLum(overRimCoreN_F), rgbLum(rimOverCoreNorm))).toBeGreaterThanOrEqual(3.25);
            expect(contrastRatio(rgbLum(overRimCoreN_8), rgbLum(rimOverCoreNorm))).toBeGreaterThanOrEqual(3.25);
            expect(contrastRatio(rgbLum(overRimCoreR_F), rgbLum(rimOverCoreRed))).toBeGreaterThanOrEqual(3.4);
            expect(contrastRatio(rgbLum(blendFloat(diamRgb, diamTri0.alpha, rimOverAsph)), rgbLum(rimOverAsph))).toBeGreaterThanOrEqual(4.5);
            expect(contrastRatio(rgbLum(blendFloat(diamRgb, diamTri0.alpha, rimOverBulwark)), rgbLum(rimOverBulwark))).toBeGreaterThanOrEqual(4.2);
            expect(contrastRatio(rgbLum(blendFloat(diamRgb, diamTri0.alpha, rimOverHazard)), rgbLum(rimOverHazard))).toBeGreaterThanOrEqual(4.0);
            expect(contrastRatio(rgbLum(blendFloat(diamRgb, diamTri0.alpha, roadDarkRgb)), rgbLum(roadDarkRgb))).toBeGreaterThanOrEqual(4.2);
            expect(contrastRatio(rgbLum(blendFloat(diamRgb, diamTri0.alpha, asphRgb)), rgbLum(asphRgb))).toBeGreaterThanOrEqual(3.8);
            expect(contrastRatio(rgbLum(blendFloat(diamRgb, diamTri0.alpha, roadLightRgb)), rgbLum(roadLightRgb))).toBeGreaterThanOrEqual(3.05);
            expect(contrastRatio(rgbLum(blend8Bit(diamRgb, diamTri0.alpha, roadLightRgb)), rgbLum(roadLightRgb))).toBeGreaterThanOrEqual(3.05);
          }
        }
      }
    }
  });

  it('2. guarantees 101-step Flash monotonicity (0 float & 0 8-bit inversions) across all surfaces + throttled !bright ΔL < 0.085', () => {
    const darkBkRgb = unpackHex(DARK_BACKING_HEX);
    const asphRgb = unpackHex(ASPHALT_HEX);
    const mfBk = blendFloat(darkBkRgb, 0.9, asphRgb);
    const mfCorN = blendFloat(unpackHex(MUZZLE_CORE_NORMAL_HEX), 0.96, blendFloat(unpackHex(MUZZLE_OUTER_NORMAL_HEX), 0.96, mfBk));
    const mfCorR = blendFloat(unpackHex(MUZZLE_CORE_REDLINE_HEX), 0.96, blendFloat(unpackHex(MUZZLE_OUTER_REDLINE_SCENE_HEX), 0.96, mfBk));

    const surfaces: ReadonlyArray<readonly [string, RgbTuple]> = [
      ['#181c23', unpackHex(ROAD_DARK_HEX)],
      ['#25282f', asphRgb],
      ['#333845', unpackHex(ROAD_LIGHT_HEX)],
      ['rim@asph', blendFloat(darkBkRgb, 0.85, asphRgb)],
      ['rim@bulwark', blendFloat(darkBkRgb, 0.85, unpackHex(BULWARK_2X_HEX))],
      ['rim@hazard', blendFloat(darkBkRgb, 0.85, unpackHex(HAZARD_STRIPE_HEX))],
      ['rim@mfCorN', blendFloat(darkBkRgb, 0.85, mfCorN)],
      ['rim@mfCorR', blendFloat(darkBkRgb, 0.85, mfCorR)],
    ];

    for (const inRedline of [false, true] as const) {
      for (const isCrit of [false, true] as const) {
        const prevDiam = new Map<string, { f: number; b8: number }>();
        const prevFan = new Map<string, { f: number; b8: number }>();
        let diam0Color = 0;
        let diam100Color = 0;

        for (let pct = 0; pct <= 100; pct += 1) {
          const fi = pct / 100;
          const wg = new WebGLSpy();
          drawDeliveryProjectile(
            wg,
            {
              x: 270,
              y: 520,
              vx: 0,
              vy: -980,
              radius: 4.5,
              delivery: 'breach_scatter',
              inRedline,
              isCrit,
            },
            pct > 0,
            fi,
            250,
          );
          const fg = wg.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const fan = fg[0]!;
          const diam = fg[1]!;
          if (pct === 0) diam0Color = diam.color;
          if (pct === 100) diam100Color = diam.color;

          const diamRgb = unpackHex(diam.color);
          const fanRgb = unpackHex(fan.color);

          for (const [sLabel, bg] of surfaces) {
            const df = rgbLum(blendFloat(diamRgb, diam.alpha, bg));
            const d8 = rgbLum(blend8Bit(diamRgb, diam.alpha, bg));
            const pd = prevDiam.get(sLabel);
            if (pd !== undefined) {
              expect(df, `diamond float monotonic rl=${inRedline} crit=${isCrit} ${sLabel} @${pct}%`).toBeGreaterThanOrEqual(pd.f - 1e-12);
              expect(d8, `diamond 8-bit monotonic rl=${inRedline} crit=${isCrit} ${sLabel} @${pct}%`).toBeGreaterThanOrEqual(pd.b8 - 1e-12);
            }
            prevDiam.set(sLabel, { f: df, b8: d8 });

            const ff = rgbLum(blendFloat(fanRgb, fan.alpha, bg));
            const f8 = rgbLum(blend8Bit(fanRgb, fan.alpha, bg));
            const pf = prevFan.get(sLabel);
            if (pf !== undefined) {
              expect(ff, `fan float monotonic rl=${inRedline} crit=${isCrit} ${sLabel} @${pct}%`).toBeGreaterThanOrEqual(pf.f - 1e-12);
              expect(f8, `fan 8-bit monotonic rl=${inRedline} crit=${isCrit} ${sLabel} @${pct}%`).toBeGreaterThanOrEqual(pf.b8 - 1e-12);
            }
            prevFan.set(sLabel, { f: ff, b8: f8 });
          }
        }

        // Strict channel-wise monotonicity: R0<=R100, G0<=G100, B0<=B100
        const c0 = unpackHex(diam0Color);
        const c100 = unpackHex(diam100Color);
        expect(c100[0]).toBeGreaterThanOrEqual(c0[0]);
        expect(c100[1]).toBeGreaterThanOrEqual(c0[1]);
        expect(c100[2]).toBeGreaterThanOrEqual(c0[2]);
      }
    }

    // Throttled (!bright) breach_scatter muzzle flash stays unbacked, zero core, ΔL < 0.085 (< 0.10)
    for (const inRedline of [false, true] as const) {
      const wg = new WebGLSpy();
      drawTurretMuzzleFlash(
        wg,
        makeMuzzleFlashOpts({ inRedline, bright: false, flashVisible: true, flashIntensity: 1 }),
      );
      expect(wg.triangles.some((t) => t.color === DARK_BACKING_HEX)).toBe(false);
      expect(wg.triangles.some((t) => t.color === MUZZLE_CORE_NORMAL_HEX || t.color === MUZZLE_CORE_REDLINE_HEX)).toBe(false);
      expect(wg.triangles.length).toBe(6);
      const outRgb = unpackHex(wg.triangles[0]!.color);
      const outAlpha = wg.triangles[0]!.alpha;
      for (const bgHex of [ROAD_DARK_HEX, ASPHALT_HEX, ROAD_LIGHT_HEX, BULWARK_2X_HEX, HAZARD_STRIPE_HEX] as const) {
        const bgRgb = unpackHex(bgHex);
        const dl = Math.abs(rgbLum(blendFloat(outRgb, outAlpha, bgRgb)) - rgbLum(bgRgb));
        expect(dl, `throttled !bright breach_scatter rl=${inRedline} vs 0x${bgHex.toString(16)} ΔL < 0.085`).toBeLessThan(0.085);
      }
    }
  });

  it('3. Live AshtideScene tick-0 5-pellet mawbore frame preserves M5-12 Z-order, M5-10 r>=38.5px clearance, and M5-13B high-contrast pellets (normal + redline, WebGL + Canvas2D)', () => {
    const s = mountMawboreScene(5133);
    s.sim.turret.fireCooldown = 0;
    s.sim.turret.recoil = 0;
    s.renderInterp.captureBeforeTick(s.sim);
    const fireEvents = stepSim(s.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
    const livePellets: Projectile[] = s.sim.projectiles.slice();
    expect(livePellets.length).toBe(5);
    expect(livePellets.every((p) => p.delivery === 'breach_scatter')).toBe(true);
    const fireEv = fireEvents.find((ev) => ev.type === 'fire');
    expect(fireEv).toBeDefined();
    s.sim.ashers = [];

    const muzzleX = fireEv && fireEv.type === 'fire' ? fireEv.muzzleX : TURRET_X;
    const muzzleY = fireEv && fireEv.type === 'fire' ? fireEv.muzzleY : TURRET_Y - TURRET_MUZZLE_LENGTH;
    const muzzleAngle = fireEv && fireEv.type === 'fire' ? fireEv.angle : -Math.PI * 0.5;
    const asphRgb = unpackHex(ASPHALT_HEX);
    const darkBkRgb = unpackHex(DARK_BACKING_HEX);

    for (const inRedline of [false, true] as const) {
      for (const p of livePellets) {
        p.inRedline = inRedline;
        p.isCrit = inRedline;
      }
      const coreHex = inRedline ? MUZZLE_CORE_REDLINE_HEX : MUZZLE_CORE_NORMAL_HEX;
      const outerHex = inRedline ? MUZZLE_OUTER_REDLINE_SCENE_HEX : MUZZLE_OUTER_NORMAL_HEX;
      const blastCoreRgb = blendFloat(
        unpackHex(coreHex),
        0.96,
        blendFloat(unpackHex(outerHex), 0.96, blendFloat(darkBkRgb, 0.9, asphRgb)),
      );
      const rimOverBlastCore = blendFloat(darkBkRgb, 0.85, blastCoreRgb);

      for (const renderAlpha of [0, 0.5, 1] as const) {
        for (const backend of ['webgl', 'canvas2d'] as const) {
          const worldGfx =
            backend === 'webgl'
              ? new SceneWebGLSpy(s.textures as never)
              : new SceneCanvas2DSpy(s.textures as never);
          const fxGfx =
            backend === 'webgl'
              ? new SceneWebGLSpy(s.textures as never)
              : new SceneCanvas2DSpy(s.textures as never);
          s.worldGfx = worldGfx;
          s.fxGfx = fxGfx;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: 1.0,
            shakeEnabled: false,
            shakeIntensity: 0,
            reducedMotion: false,
          };
          const tag = `live-tick0 rl=${inRedline} alpha=${renderAlpha} (${backend})`;

          // Baseline (reticle only)
          s.muzzleFlash.remainingMs = 0;
          s.sim.projectiles = [];
          s.renderWorld(renderAlpha);
          const baseOps = fxGfx.ops.slice();

          // Muzzle-only count
          s.muzzleFlash = {
            x: muzzleX,
            y: muzzleY,
            angle: muzzleAngle,
            remainingMs: 52,
            totalMs: 52,
            inRedline,
            bright: true,
          };
          s.renderWorld(renderAlpha);
          const soloMuzzleOps = stripBaseTail(fxGfx.ops, baseOps);

          // Combined tick-0 frame (muzzleFlash + 5 live mawbore pellets)
          s.sim.projectiles = livePellets;
          s.renderWorld(renderAlpha);
          expect(fxGfx.nanCount + worldGfx.nanCount, `${tag}: 0 NaN`).toBe(0);
          if (backend === 'webgl') {
            expect(fxGfx.strokePathCalls + worldGfx.strokePathCalls, `${tag}: 0 strokePath`).toBe(0);
          }

          const combinedOps = stripBaseTail(fxGfx.ops, baseOps);
          const muzzleOps = combinedOps.slice(0, soloMuzzleOps.length);
          const projOps = combinedOps.slice(soloMuzzleOps.length);
          expect(muzzleOps.length, `${tag}: muzzle ops emitted`).toBeGreaterThan(0);
          expect(projOps.length, `${tag}: 5-pellet ops emitted`).toBeGreaterThan(0);

          // M5-12 Z-order: ALL muzzle ops strictly precede ALL 5-pellet ops
          expect(Math.max(...muzzleOps.map((o) => o.order))).toBeLessThan(
            Math.min(...projOps.map((o) => o.order)),
          );

          // Strict 2-Pass inside 5-pellet pool
          const projDark = projOps.filter((o) => o.color === DARK_BACKING_HEX);
          const projBright = projOps.filter((o) => o.color !== DARK_BACKING_HEX);
          expect(projDark.length, `${tag}: Pass-1 dark ops`).toBeGreaterThanOrEqual(backend === 'webgl' ? 15 : 10);
          expect(projBright.length, `${tag}: Pass-2 fg ops`).toBeGreaterThanOrEqual(backend === 'webgl' ? 15 : 10);
          expect(Math.max(...projDark.map((o) => o.order))).toBeLessThan(
            Math.min(...projBright.map((o) => o.order)),
          );

          // M5-10 / R33 muzzle clearance: EVERY vertex of ALL 5 pellets clears r >= 38.5px & y <= 801.5
          let minR = Infinity;
          let maxY = -Infinity;
          for (const op of projOps) {
            for (const [vx, vy] of op.verts) {
              const r = Math.hypot(vx - TURRET_X, vy - TURRET_Y);
              if (r < minR) minR = r;
              if (vy > maxY) maxY = vy;
            }
          }
          expect(minR, `${tag}: minR (${minR.toFixed(3)}) >= 38.5px`).toBeGreaterThanOrEqual(
            SCATTER_MUZZLE_WALL_R - 0.01,
          );
          expect(maxY, `${tag}: maxY (${maxY.toFixed(3)}) <= 801.5`).toBeLessThanOrEqual(
            TURRET_Y - SCATTER_MUZZLE_WALL_R + 0.01,
          );

          // M5-13B: All 5 live pellet diamonds carry high-contrast fill vs live blast core (2 tris/paths per diamond quad = 10 ops)
          const fanColor = projBright[0]!.color;
          const diamOps = projBright.filter((o) => o.color !== fanColor);
          expect(diamOps.length, `${tag}: 5 pellet diamonds (2 tris/paths each) emitted`).toBe(10);
          const diamComp = blendFloat(unpackHex(diamOps[0]!.color), diamOps[0]!.alpha, rimOverBlastCore);
          const minCr = inRedline ? 2.35 : 3.05;
          const minDrgb = inRedline ? 220 : 200;
          expect(
            contrastRatio(rgbLum(diamComp), rgbLum(blastCoreRgb)),
            `${tag}: live tick-0 pellet diamond vs blast core CR >= ${minCr}`,
          ).toBeGreaterThanOrEqual(minCr);
          expect(
            rgbDistance(diamComp, blastCoreRgb),
            `${tag}: live tick-0 pellet diamond vs blast core ΔRGB >= ${minDrgb}`,
          ).toBeGreaterThanOrEqual(minDrgb);
        }
      }
    }
  });

  it('4. maintains zero-GC, zero-strokePath, and banned-term source hygiene in src/render/turretVisuals.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    expect(src.match(/\b[W\x77]ave\b|\x7aombie|\u50f5\u5c38|\u4e27\u5c38/g)).toBeNull();
    expect(src.match(/@ts-\x69gnore|@ts-\x65xpect-error|\x65slint-disable|console\.\x6cog|Math\.\x72andom/g)).toBeNull();
    expect(src.match(/:\s*\x61ny\b|\bas\s+\x61ny\b/g)).toBeNull();
    expect(src.match(/\.\s*(strokePath|arc|fillCircle|strokeCircle|fillPath)\s*\(/g)).toBeNull();

    const extractBody = (sig: string): string => {
      const start = src.indexOf(sig);
      expect(start, `signature "${sig}" found`).toBeGreaterThan(-1);
      const open = src.indexOf('{', start);
      let depth = 0;
      for (let i = open; i < src.length; i += 1) {
        if (src[i] === '{') depth += 1;
        else if (src[i] === '}') {
          depth -= 1;
          if (depth === 0) return src.slice(start, i + 1);
        }
      }
      throw new Error(`Unclosed body for ${sig}`);
    };
    for (const sig of [
      'export function drawDeliveryProjectile(',
      'function emitMuzzleFlashSilhouette(',
      'export function drawTurretMuzzleFlash(',
    ] as const) {
      const body = extractBody(sig);
      expect(body, `${sig}: zero per-frame allocations`).not.toMatch(/new\s+[A-Z]/);
      expect(body, `${sig}: zero per-frame arrow closures`).not.toMatch(/=>/);
    }
  });
});
