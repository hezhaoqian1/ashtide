import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Projectile,
  type SimState,
} from '../src/sim/index.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/index.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

const DARK_BACKING_HEX = 0x0d1015;
const CHASSIS_DARK_HEX = 0x11151d;
const MORTAR_SHADOW_ALPHA = 0.42;
const PROJECTILE_CLIP_MAX_Y = 906;

const FLASH_TIERS = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedStyleCall {
  readonly drawOrder: number;
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, MockGraphics } = vi.hoisted(() => {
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
        if (next.length === 0) {
          this.listeners.delete(event);
        } else {
          this.listeners.set(event, next);
        }
      }
      return this;
    }

    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) {
        this.listeners.delete(event);
      } else {
        this.listeners.set(event, remaining);
      }
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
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

  class MockGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public clearCalls = 0;
    public readonly fillRects: RecordedRect[] = [];
    public readonly triangles: RecordedTri[] = [];
    public readonly styleCalls: RecordedStyleCall[] = [];
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public arcCalls = 0;
    public fillCircleCalls = 0;
    public strokeCircleCalls = 0;
    public fillRoundedRectCalls = 0;
    public strokeRoundedRectCalls = 0;
    public nanCount = 0;
    private orderCounter = 0;
    private currentColor = 0;
    private currentAlpha = 1;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    private checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) {
          this.nanCount += 1;
        }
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
      this.clearCalls += 1;
      this.fillRects.length = 0;
      this.triangles.length = 0;
      this.styleCalls.length = 0;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.arcCalls = 0;
      this.fillCircleCalls = 0;
      this.strokeCircleCalls = 0;
      this.fillRoundedRectCalls = 0;
      this.strokeRoundedRectCalls = 0;
      this.nanCount = 0;
      this.orderCounter = 0;
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      this.styleCalls.push({ drawOrder: this.orderCounter, color, alpha });
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width, color, alpha);
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.fillRects.push({
        order: this.orderCounter++,
        x,
        y,
        w,
        h,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.triangles.push({
        order: this.orderCounter++,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      this.fillCircleCalls += 1;
      this.orderCounter += 1;
      return this;
    }

    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      this.strokeCircleCalls += 1;
      return this;
    }

    public arc(x: number, y: number, r: number, s: number, e: number): this {
      this.checkFinite(x, y, r, s, e);
      this.arcCalls += 1;
      return this;
    }

    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.fillRoundedRectCalls += 1;
      this.orderCounter += 1;
      return this;
    }

    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.strokeRoundedRectCalls += 1;
      return this;
    }

    public beginPath(): this {
      return this;
    }

    public moveTo(_x: number, _y: number): this {
      return this;
    }

    public lineTo(_x: number, _y: number): this {
      return this;
    }

    public closePath(): this {
      return this;
    }

    public fillPath(): this {
      this.fillPathCalls += 1;
      this.orderCounter += 1;
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }

    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }

    public setScale(_x: number, _y?: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }

    public getDrawOrderCount(): number {
      return this.orderCounter;
    }
  }

  class MockImage {
    public readonly x: number;
    public readonly y: number;
    public readonly textureKey: string;
    public destroyed = false;

    public constructor(x: number, y: number, textureKey: string) {
      this.x = x;
      this.y = y;
      this.textureKey = textureKey;
    }

    public setOrigin(_x: number, _y?: number): this {
      return this;
    }

    public setDepth(_d: number): this {
      return this;
    }

    public setDisplaySize(_w: number, _h: number): this {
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
    public width = 60;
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
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: s.length * 10 }),
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style: {
        color?: string;
        fontSize?: string;
        stroke?: string;
        strokeThickness?: number;
        resolution?: number;
      } = {},
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      const initialRes = style.resolution ?? 1;
      this.frame = { source: { resolution: initialRes } };
      this.style = {
        color: style.color ?? '#ffffff',
        fontSize: style.fontSize ?? '16px',
        stroke: style.stroke ?? '#000000',
        strokeThickness: style.strokeThickness ?? 0,
        resolution: initialRes,
        setStyle: (next) => this.setStyle(next),
      };
    }

    public setResolution(res: number): this {
      this.style.resolution = res;
      return this;
    }

    public getTextMetrics(): { ascent: number; descent: number; fontSize: number } {
      return { ascent: 16, descent: 4, fontSize: 20 };
    }

    public setOrigin(_x: number, _y?: number): this {
      return this;
    }

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }

    public setScrollFactor(_x: number, _y?: number): this {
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

    public setScale(_s: number): this {
      return this;
    }

    public setRotation(_r: number): this {
      return this;
    }

    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }

    public setText(next: string): this {
      this.text = next;
      this.width = next.length * 10;
      return this;
    }

    public setColor(color: string): this {
      this.style.color = color;
      return this;
    }

    public setFontSize(size: number | string): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }

    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }

    public setStyle(style: Record<string, unknown>): this {
      if (typeof style.color === 'string') this.style.color = style.color;
      if (typeof style.fontSize === 'string') this.style.fontSize = style.fontSize;
      if (typeof style.stroke === 'string') this.style.stroke = style.stroke;
      if (typeof style.strokeThickness === 'number') {
        this.style.strokeThickness = style.strokeThickness;
      }
      return this;
    }

    public setLineSpacing(_v: number): this {
      return this;
    }

    public setWordWrapWidth(_w: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockDomTarget {
    private readonly handlers = new Map<string, Set<ListenerFn>>();

    public addEventListener(type: string, fn: ListenerFn): void {
      let set = this.handlers.get(type);
      if (set === undefined) {
        set = new Set<ListenerFn>();
        this.handlers.set(type, set);
      }
      set.add(fn);
    }

    public removeEventListener(type: string, fn: ListenerFn): void {
      const set = this.handlers.get(type);
      if (set !== undefined) set.delete(fn);
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = Object.assign(new MockEventEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
    });
    public readonly textures = new MockTextureManager();
    public readonly createdGraphics: MockGraphics[] = [];
    public readonly canvasTarget = new MockDomTarget();
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: (_c: string): void => {},
        setViewport: (_x: number, _y: number, _w: number, _h: number): void => {},
        setOrigin: (_x: number, _y?: number): void => {},
        setZoom: (_x: number, _y?: number): void => {},
        setScroll: (_x: number, _y: number): void => {},
      },
    };
    public readonly add = {
      graphics: (): MockGraphics => {
        const g = new MockGraphics(this.textures);
        this.createdGraphics.push(g);
        return g;
      },
      image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      mouse: { disableContextMenu: (): void => {} },
      keyboard: {
        addKey: (_code: number): MockKey => new MockKey(),
        resetKeys: (): void => {},
      },
    });
    public readonly game = { canvas: this.canvasTarget };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase, MockGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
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
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type MockGraphicsInst = InstanceType<typeof MockGraphics>;

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  worldGfx: MockGraphicsInst;
  fxGfx: MockGraphicsInst;
  aimX: number;
  aimY: number;
  bannerTimerMs: number;
  a11yToastMs: number;
  breachFlashMs: number;
  renderWorld: (alpha: number) => void;
  resetExpansionFxPools: () => void;
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.cinderlets = [];
  s.sim.vacuumLanes = [];
  s.sim.painShackles = [];
  s.sim.phase = 'combat';
  s.sim.tick = 400;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.visualTimeMs = 320;
  s.aimX = 270;
  s.aimY = 360;
  s.bannerTimerMs = 0;
  s.a11yToastMs = 0;
  s.breachFlashMs = 0;
  s.resetExpansionFxPools();
  return { scene, s };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

function makeProjectile(
  id: number,
  overrides: Partial<Projectile> & Pick<Projectile, 'x' | 'y'>,
): Projectile {
  return {
    id,
    weaponId: 'ashrain',
    delivery: 'rapid_stream',
    prevX: overrides.prevX ?? overrides.x,
    prevY: overrides.prevY ?? overrides.y,
    vx: 0,
    vy: -760,
    radius: 5,
    damage: 20,
    baseDamage: 20,
    isCrit: false,
    inRedline: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 40,
    ...overrides,
  };
}

function isPass1DarkBackingOrShadowTri(tri: RecordedTri): boolean {
  if (tri.color === DARK_BACKING_HEX) {
    return true;
  }
  if (tri.color === CHASSIS_DARK_HEX && Math.abs(tri.alpha - MORTAR_SHADOW_ALPHA) < 1e-6) {
    return true;
  }
  return false;
}

function assertFxGraphicsClean(fx: MockGraphicsInst, label: string): void {
  expect(fx.strokePathCalls, `${label}: zero strokePath`).toBe(0);
  expect(fx.fillPathCalls, `${label}: zero fillPath/earcut`).toBe(0);
  expect(fx.arcCalls, `${label}: zero arc`).toBe(0);
  expect(fx.fillCircleCalls, `${label}: zero fillCircle`).toBe(0);
  expect(fx.strokeCircleCalls, `${label}: zero strokeCircle`).toBe(0);
  expect(fx.fillRoundedRectCalls, `${label}: zero fillRoundedRect`).toBe(0);
  expect(fx.strokeRoundedRectCalls, `${label}: zero strokeRoundedRect`).toBe(0);
  expect(fx.nanCount, `${label}: zero NaN/non-finite args`).toBe(0);

  const totalDraws = fx.getDrawOrderCount();
  for (let i = 0; i < fx.styleCalls.length; i += 1) {
    const curr = fx.styleCalls[i]!;
    const nextDrawOrder =
      i + 1 < fx.styleCalls.length ? fx.styleCalls[i + 1]!.drawOrder : totalDraws;
    expect(
      nextDrawOrder,
      `${label}: orphan fillStyle#${i}(0x${curr.color.toString(16)}, ${curr.alpha}) emitted 0 primitives`,
    ).toBeGreaterThan(curr.drawOrder);
  }
}

function stripOrder(tri: RecordedTri): string {
  return [
    tri.color.toString(16),
    tri.alpha.toFixed(6),
    tri.x0.toFixed(4),
    tri.y0.toFixed(4),
    tri.x1.toFixed(4),
    tri.y1.toFixed(4),
    tri.x2.toFixed(4),
    tri.y2.toFixed(4),
  ].join('|');
}

function captureSceneProjectileTriangles(
  s: SceneInternals,
  projectiles: Projectile[],
  flashEnabled: boolean,
  flashIntensity: number,
  reducedMotion: boolean,
  label: string,
): {
  readonly projTris: readonly RecordedTri[];
  readonly darkCount: number;
  readonly brightCount: number;
  readonly darkAfterBright: number;
  readonly firstBrightIdx: number;
  readonly lastDarkIdx: number;
} {
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
  s.prefersReducedMotion = reducedMotion;

  // Baseline frame with zero projectiles captures only the trailing combat reticle on fxGfx.
  s.sim.projectiles = [];
  s.worldGfx.clear();
  s.fxGfx.clear();
  s.renderWorld(1);
  assertFxGraphicsClean(s.fxGfx, `${label} [baseline]`);
  const baseTriKeys = s.fxGfx.triangles.map(stripOrder);
  const baseRectCount = s.fxGfx.fillRects.length;

  // Target frame with projectiles: projectiles emit strictly before the trailing reticle.
  s.sim.projectiles = projectiles;
  s.worldGfx.clear();
  s.fxGfx.clear();
  s.renderWorld(1);
  assertFxGraphicsClean(s.fxGfx, `${label} [projectiles]`);

  expect(
    s.fxGfx.fillRects.length,
    `${label}: projectiles emit pure triangle batches (zero extra fillRects)`,
  ).toBe(baseRectCount);
  expect(s.fxGfx.triangles.length).toBeGreaterThanOrEqual(baseTriKeys.length);

  const projTriCount = s.fxGfx.triangles.length - baseTriKeys.length;
  const tailKeys = s.fxGfx.triangles.slice(projTriCount).map(stripOrder);
  expect(tailKeys, `${label}: trailing reticle triangles match empty-projectile baseline`).toEqual(
    baseTriKeys,
  );

  const projTris = s.fxGfx.triangles.slice(0, projTriCount);
  let darkCount = 0;
  let brightCount = 0;
  let firstBrightIdx = -1;
  let lastDarkIdx = -1;
  let darkAfterBright = 0;

  for (let i = 0; i < projTris.length; i += 1) {
    const tri = projTris[i]!;
    if (isPass1DarkBackingOrShadowTri(tri)) {
      darkCount += 1;
      lastDarkIdx = i;
      if (firstBrightIdx !== -1) {
        darkAfterBright += 1;
      }
    } else {
      brightCount += 1;
      if (firstBrightIdx === -1) {
        firstBrightIdx = i;
      }
    }
  }

  return {
    projTris,
    darkCount,
    brightCount,
    darkAfterBright,
    firstBrightIdx,
    lastDarkIdx,
  };
}

function assertTrianglesInsideProjectileClip(
  tris: readonly RecordedTri[],
  label: string,
): void {
  for (let i = 0; i < tris.length; i += 1) {
    const t = tris[i]!;
    for (const x of [t.x0, t.x1, t.x2]) {
      expect(x, `${label}: tri#${i} x=${x} >= ${ROAD_LEFT}`).toBeGreaterThanOrEqual(
        ROAD_LEFT - 1e-6,
      );
      expect(x, `${label}: tri#${i} x=${x} <= ${ROAD_RIGHT}`).toBeLessThanOrEqual(
        ROAD_RIGHT + 1e-6,
      );
    }
    for (const y of [t.y0, t.y1, t.y2]) {
      expect(y, `${label}: tri#${i} y=${y} >= ${TOP_ENGAGE_Y}`).toBeGreaterThanOrEqual(
        TOP_ENGAGE_Y - 1e-6,
      );
      expect(y, `${label}: tri#${i} y=${y} <= ${PROJECTILE_CLIP_MAX_Y}`).toBeLessThanOrEqual(
        PROJECTILE_CLIP_MAX_Y + 1e-6,
      );
    }
  }
}

describe('R98 / R107-2 / R95-P1-6: AshtideScene renderWorld() all-6 projectile pool strict 2-Pass', () => {
  it('renders 5 overlapping mawbore (breach_scatter) pellets with strict 2-Pass ordering across flash 0%/50%/100% and reducedMotion', () => {
    const { s } = mountCleanScene();
    const mawboreVolley: Projectile[] = [
      makeProjectile(101, {
        weaponId: 'mawbore',
        delivery: 'breach_scatter',
        x: 258,
        y: 526,
        vx: -140,
        vy: -680,
        radius: 6,
      }),
      makeProjectile(102, {
        weaponId: 'mawbore',
        delivery: 'breach_scatter',
        x: 264,
        y: 522,
        vx: -70,
        vy: -700,
        radius: 6,
        isCrit: true,
      }),
      makeProjectile(103, {
        weaponId: 'mawbore',
        delivery: 'breach_scatter',
        x: 270,
        y: 520,
        vx: 0,
        vy: -710,
        radius: 6,
        inRedline: true,
      }),
      makeProjectile(104, {
        weaponId: 'mawbore',
        delivery: 'breach_scatter',
        x: 276,
        y: 522,
        vx: 70,
        vy: -700,
        radius: 6,
        inRedline: true,
        isCrit: true,
      }),
      makeProjectile(105, {
        weaponId: 'mawbore',
        delivery: 'breach_scatter',
        x: 282,
        y: 526,
        vx: 140,
        vy: -680,
        radius: 6,
      }),
    ];

    for (const tier of FLASH_TIERS) {
      for (const rm of [false, true]) {
        const label = `mawbore-5x flash=${tier.label} rm=${rm}`;
        const res = captureSceneProjectileTriangles(
          s,
          mawboreVolley,
          tier.flashEnabled,
          tier.flashIntensity,
          rm,
          label,
        );
        expect(res.darkCount, `${label}: emits Pass-1 dark backings`).toBeGreaterThan(0);
        expect(res.brightCount, `${label}: emits Pass-2 bright foregrounds`).toBeGreaterThan(0);
        expect(
          res.darkAfterBright,
          `${label}: zero dark backing triangles drawn after first bright foreground triangle`,
        ).toBe(0);
        expect(res.lastDarkIdx, `${label}: all Pass-1 dark backings precede Pass-2`).toBeLessThan(
          res.firstBrightIdx,
        );
        assertTrianglesInsideProjectileClip(res.projTris, label);
      }
    }
  });

  it('renders interleaved rapid_stream + all 5 non-rapid_stream deliveries in strict 2-Pass order across flash 0%/50%/100% and reducedMotion', () => {
    const { s } = mountCleanScene();
    const interleavedPool: Projectile[] = [
      makeProjectile(201, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: 266,
        y: 470,
        vx: 0,
        vy: -820,
        radius: 5,
        inRedline: false,
      }),
      makeProjectile(202, {
        weaponId: 'cinderlob',
        delivery: 'delayed_mortar',
        x: 270,
        y: 468,
        vx: 20,
        vy: -340,
        radius: 7,
        targetX: 270,
        targetY: 320,
        blastRadius: 68,
        mortarProgress: 0.48,
      }),
      makeProjectile(203, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: 274,
        y: 470,
        vx: 10,
        vy: -820,
        radius: 5,
        inRedline: false,
      }),
      makeProjectile(204, {
        weaponId: 'ridgebreaker',
        delivery: 'pierce_slug',
        x: 268,
        y: 462,
        vx: -25,
        vy: -940,
        radius: 6,
        inRedline: true,
        isCrit: true,
      }),
      makeProjectile(205, {
        weaponId: 'mawbore',
        delivery: 'breach_scatter',
        x: 272,
        y: 466,
        vx: 65,
        vy: -700,
        radius: 6,
      }),
      makeProjectile(206, {
        weaponId: 'ashlance',
        delivery: 'escalating_lance',
        x: 269,
        y: 464,
        vx: 0,
        vy: -920,
        radius: 6,
        piercedCount: 3,
        inRedline: true,
      }),
      makeProjectile(207, {
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 271,
        y: 465,
        vx: 0,
        vy: -320,
        radius: 13,
        bladePhase: 'return',
      }),
      makeProjectile(208, {
        weaponId: 'ashrain',
        delivery: undefined,
        x: 275,
        y: 468,
        vx: 0,
        vy: -860,
        radius: 5,
        inRedline: true,
        isCrit: true,
      }),
      makeProjectile(209, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: 264,
        y: 472,
        vx: -120,
        vy: -780,
        radius: 5,
        bouncedCount: 1,
      }),
      makeProjectile(210, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: 276,
        y: 472,
        vx: 110,
        vy: -780,
        radius: 5,
        isDeployableShot: true,
      }),
    ];

    for (const tier of FLASH_TIERS) {
      for (const rm of [false, true]) {
        const label = `all-6-interleaved flash=${tier.label} rm=${rm}`;
        const res = captureSceneProjectileTriangles(
          s,
          interleavedPool,
          tier.flashEnabled,
          tier.flashIntensity,
          rm,
          label,
        );
        const mortarShadowCount = res.projTris.filter(
          (t) => t.color === CHASSIS_DARK_HEX && Math.abs(t.alpha - MORTAR_SHADOW_ALPHA) < 1e-6,
        ).length;
        expect(mortarShadowCount, `${label}: delayed_mortar ground shadow emitted`).toBeGreaterThan(
          0,
        );
        expect(res.darkCount, `${label}: emits Pass-1 dark backings/shadows`).toBeGreaterThan(0);
        expect(res.brightCount, `${label}: emits Pass-2 bright foregrounds`).toBeGreaterThan(0);
        expect(
          res.darkAfterBright,
          `${label}: zero Pass-1 dark backing/shadow triangles after Pass-2 bright foreground`,
        ).toBe(0);
        expect(res.lastDarkIdx, `${label}: strict Pass-1 < Pass-2 boundary`).toBeLessThan(
          res.firstBrightIdx,
        );
        assertTrianglesInsideProjectileClip(res.projTris, label);
      }
    }
  });

  it('resets lastBackingAlpha after non-rapid_stream Pass-1 backing so following rapid_stream bolts always keep exact 0x0d1015 @ 0.85/0.90 backing', () => {
    const { s } = mountCleanScene();
    // Place projectiles in non-overlapping X bands so each rapid_stream bolt's Pass-1 backing
    // triangles are unambiguously identifiable by horizontal bounding box:
    // - Lane A (x=90): normal rapid_stream (sets lastBackingAlpha = 0.85)
    // - Lane B (x=175): delayed_mortar at y=61 with vx=300, vy=0 so its shell & rear fin sit
    //   strictly above TOP_ENGAGE_Y=74 while its drop-shadow (y=61+14=75, r=7.67) stays visible
    //   inside clip -> its ONLY & LAST Pass-1 fillStyle is 0x11151d @ 0.42!
    // - Lane C (x=250): normal rapid_stream right after mortar (MUST reset & emit 0x0d1015@0.85,
    //   never inheriting 0x11151d@0.42 even though backingAlpha matches Lane A's 0.85!)
    // - Lane D (x=315): redline rapid_stream (sets lastBackingAlpha = 0.90)
    // - Lane E (x=385): returning_blade (its LAST Pass-1 fillStyle is 0x0d1015 @ 1.0)
    // - Lane F (x=455): redline rapid_stream right after blade (MUST reset & emit 0x0d1015@0.90,
    //   never inheriting 0x0d1015@1.0 even though backingAlpha matches Lane D's 0.90!)
    const pool: Projectile[] = [
      makeProjectile(301, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: 90,
        y: 420,
        vx: 0,
        vy: -800,
        radius: 5,
        inRedline: false,
      }),
      makeProjectile(302, {
        weaponId: 'cinderlob',
        delivery: 'delayed_mortar',
        x: 175,
        y: 61,
        vx: 300,
        vy: 0,
        radius: 7,
        targetX: 175,
        targetY: 20,
        blastRadius: 14,
        mortarProgress: 0.5,
      }),
      makeProjectile(303, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: 250,
        y: 420,
        vx: 0,
        vy: -800,
        radius: 5,
        inRedline: false,
      }),
      makeProjectile(304, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: 315,
        y: 420,
        vx: 0,
        vy: -800,
        radius: 5,
        inRedline: true,
      }),
      makeProjectile(305, {
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 385,
        y: 420,
        vx: 0,
        vy: -320,
        radius: 12,
        bladePhase: 'outbound',
      }),
      makeProjectile(306, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: 455,
        y: 420,
        vx: 0,
        vy: -800,
        radius: 5,
        inRedline: true,
      }),
    ];

    const res = captureSceneProjectileTriangles(
      s,
      pool,
      true,
      1.0,
      false,
      'rapid_stream-after-mortar-and-blade',
    );
    expect(res.darkAfterBright).toBe(0);
    expect(res.lastDarkIdx).toBeLessThan(res.firstBrightIdx);

    const pass1Tris = res.projTris.slice(0, res.firstBrightIdx);

    const inLane = (tri: RecordedTri, cx: number): boolean => {
      const avgX = (tri.x0 + tri.x1 + tri.x2) / 3;
      return Math.abs(avgX - cx) < 20;
    };

    // Confirm our adversarial Lane B mortar emitted ONLY 0x11151d@0.42 drop shadow triangles
    // (its last Pass-1 fillStyle is literally 0x11151d@0.42 right before Lane C rapid_stream!).
    const mortarLaneTris = pass1Tris.filter((t) => inLane(t, 175));
    expect(mortarLaneTris.length, 'Lane B mortar drop shadow emitted in Pass 1').toBeGreaterThan(0);
    const lastMortarTri = mortarLaneTris[mortarLaneTris.length - 1]!;
    expect(lastMortarTri.color, 'Lane B mortar final Pass-1 style is 0x11151d shadow').toBe(
      CHASSIS_DARK_HEX,
    );
    expect(lastMortarTri.alpha, 'Lane B mortar final Pass-1 alpha is 0.42').toBeCloseTo(
      MORTAR_SHADOW_ALPHA,
      6,
    );

    const laneATris = pass1Tris.filter((t) => inLane(t, 90));
    const laneCTris = pass1Tris.filter((t) => inLane(t, 250));
    const laneDTris = pass1Tris.filter((t) => inLane(t, 315));
    const laneFTris = pass1Tris.filter((t) => inLane(t, 455));

    expect(laneATris.length, 'Lane A normal rapid_stream backing quad = 2 tris').toBe(2);
    expect(laneCTris.length, 'Lane C normal rapid_stream after mortar = 2 tris').toBe(2);
    expect(laneDTris.length, 'Lane D redline rapid_stream backing quad = 2 tris').toBe(2);
    expect(laneFTris.length, 'Lane F redline rapid_stream after blade = 2 tris').toBe(2);

    for (const tri of laneATris) {
      expect(tri.color, 'Lane A backing color 0x0d1015').toBe(DARK_BACKING_HEX);
      expect(tri.alpha, 'Lane A normal backing alpha 0.85').toBeCloseTo(0.85, 6);
    }
    for (const tri of laneCTris) {
      expect(tri.color, 'Lane C backing color 0x0d1015 (never 0x11151d shadow leak)').toBe(
        DARK_BACKING_HEX,
      );
      expect(tri.alpha, 'Lane C normal backing alpha 0.85 (never 0.42 leak)').toBeCloseTo(0.85, 6);
    }
    for (const tri of laneDTris) {
      expect(tri.color, 'Lane D backing color 0x0d1015').toBe(DARK_BACKING_HEX);
      expect(tri.alpha, 'Lane D redline backing alpha 0.90').toBeCloseTo(0.9, 6);
    }
    for (const tri of laneFTris) {
      expect(tri.color, 'Lane F backing color 0x0d1015').toBe(DARK_BACKING_HEX);
      expect(tri.alpha, 'Lane F redline backing alpha 0.90 (never 1.0 leak)').toBeCloseTo(0.9, 6);
    }
  });

  it('clips completely off-screen projectiles of all 6 deliveries with zero leakage and zero orphan fillStyles', () => {
    const { s } = mountCleanScene();
    const offscreenAll6: Projectile[] = [
      makeProjectile(401, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: -120,
        y: 340,
        vx: 0,
        vy: -800,
        radius: 5,
        inRedline: false,
      }),
      makeProjectile(402, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: 640,
        y: 340,
        vx: 0,
        vy: -800,
        radius: 5,
        inRedline: true,
      }),
      makeProjectile(403, {
        weaponId: 'ridgebreaker',
        delivery: 'pierce_slug',
        x: -150,
        y: 400,
        vx: 0,
        vy: -920,
        radius: 6,
      }),
      makeProjectile(404, {
        weaponId: 'mawbore',
        delivery: 'breach_scatter',
        x: 650,
        y: 420,
        vx: 0,
        vy: -700,
        radius: 6,
      }),
      makeProjectile(405, {
        weaponId: 'cinderlob',
        delivery: 'delayed_mortar',
        x: -200,
        y: -200,
        vx: 0,
        vy: -320,
        radius: 7,
        targetX: -200,
        targetY: -200,
        blastRadius: 64,
        mortarProgress: 0.5,
      }),
      makeProjectile(406, {
        weaponId: 'ashlance',
        delivery: 'escalating_lance',
        x: 270,
        y: -140,
        vx: 0,
        vy: -900,
        radius: 6,
        piercedCount: 4,
      }),
      makeProjectile(407, {
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 270,
        y: 1080,
        vx: 0,
        vy: -300,
        radius: 13,
        bladePhase: 'hover',
      }),
    ];

    for (const tier of FLASH_TIERS) {
      for (const rm of [false, true]) {
        const label = `offscreen-all-6 flash=${tier.label} rm=${rm}`;
        const res = captureSceneProjectileTriangles(
          s,
          offscreenAll6,
          tier.flashEnabled,
          tier.flashIntensity,
          rm,
          label,
        );
        expect(res.projTris.length, `${label}: zero leaked triangles`).toBe(0);
      }
    }

    // Boundary-straddling projectiles across all 4 clip planes stay strictly inside bounds + 2-Pass ordered.
    const edgeStraddlingPool: Projectile[] = [
      makeProjectile(411, {
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: ROAD_LEFT,
        y: 260,
        vx: -200,
        vy: -700,
        radius: 5,
      }),
      makeProjectile(412, {
        weaponId: 'mawbore',
        delivery: 'breach_scatter',
        x: ROAD_RIGHT,
        y: 340,
        vx: 240,
        vy: -650,
        radius: 6,
      }),
      makeProjectile(413, {
        weaponId: 'cinderlob',
        delivery: 'delayed_mortar',
        x: 270,
        y: DEFENSE_LINE_Y + 24,
        vx: 0,
        vy: -300,
        radius: 7,
        targetX: 270,
        targetY: DEFENSE_LINE_Y - 6,
        blastRadius: 70,
        mortarProgress: 0.35,
      }),
      makeProjectile(414, {
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 270,
        y: TOP_ENGAGE_Y,
        vx: 0,
        vy: -300,
        radius: 13,
        bladePhase: 'return',
      }),
      makeProjectile(415, {
        weaponId: 'ashlance',
        delivery: 'escalating_lance',
        x: 270,
        y: PROJECTILE_CLIP_MAX_Y - 4,
        vx: 0,
        vy: -900,
        radius: 6,
        piercedCount: 2,
      }),
    ];

    const edgeRes = captureSceneProjectileTriangles(
      s,
      edgeStraddlingPool,
      true,
      1.0,
      false,
      'edge-straddling-all-planes',
    );
    expect(edgeRes.projTris.length).toBeGreaterThan(0);
    expect(edgeRes.darkAfterBright).toBe(0);
    expect(edgeRes.lastDarkIdx).toBeLessThan(edgeRes.firstBrightIdx);
    assertTrianglesInsideProjectileClip(edgeRes.projTris, 'edge-straddling-all-planes');
  });

  it('preserves reducedMotion time-freeze on animated mortar/blade projectiles while strictly maintaining 2-Pass order', () => {
    const { s } = mountCleanScene();
    const animatedPair: Projectile[] = [
      makeProjectile(501, {
        weaponId: 'cinderlob',
        delivery: 'delayed_mortar',
        x: 250,
        y: 440,
        vx: 0,
        vy: -320,
        radius: 7,
        targetX: 250,
        targetY: 310,
        blastRadius: 64,
        mortarProgress: 0.52,
      }),
      makeProjectile(502, {
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 265,
        y: 445,
        vx: 0,
        vy: -320,
        radius: 13,
        bladePhase: 'hover',
      }),
    ];

    s.visualTimeMs = 120;
    const rmEarly = captureSceneProjectileTriangles(s, animatedPair, true, 1.0, true, 'rm-early');
    s.visualTimeMs = 540;
    const rmLate = captureSceneProjectileTriangles(s, animatedPair, true, 1.0, true, 'rm-late');
    expect(rmEarly.darkAfterBright).toBe(0);
    expect(rmLate.darkAfterBright).toBe(0);
    expect(rmEarly.projTris.map(stripOrder)).toEqual(rmLate.projTris.map(stripOrder));

    s.visualTimeMs = 120;
    const liveEarly = captureSceneProjectileTriangles(
      s,
      animatedPair,
      true,
      1.0,
      false,
      'live-early',
    );
    s.visualTimeMs = 540;
    const liveLate = captureSceneProjectileTriangles(
      s,
      animatedPair,
      true,
      1.0,
      false,
      'live-late',
    );
    expect(liveEarly.darkAfterBright).toBe(0);
    expect(liveLate.darkAfterBright).toBe(0);
    expect(liveEarly.projTris.map(stripOrder)).not.toEqual(liveLate.projTris.map(stripOrder));
  });
});
