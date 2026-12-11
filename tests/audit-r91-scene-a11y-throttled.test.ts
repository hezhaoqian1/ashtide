import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import { getOrCreateExpansionMods } from '../src/sim/cardsExpansion.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/index.ts';
import type { BossPresentationState } from '../src/render/bossPresentation.ts';

type ListenerFn = (...args: readonly unknown[]) => void;
type RgbTuple = readonly [number, number, number];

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

interface BgSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function contrastRatio(a: RgbTuple, b: RgbTuple): number {
  const la = rgbLum(a);
  const lb = rgbLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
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

function buildAll58Surfaces(): BgSurface[] {
  const roads = [0x181c23, 0x1e2027, 0x22262e, 0x25282f, 0x2f343e, 0x333845, 0x464b56, 0x4e5460];
  const auras: ReadonlyArray<readonly [number, number]> = [
    [0x38bdf8, 0.06],
    [0x67e8f9, 0.14],
    [0x2dd4bf, 0.14],
  ];
  const out: BgSurface[] = [];
  for (const hex of roads) {
    out.push({ label: `#${hex.toString(16)}`, f: unpackHex(hex), b8: unpackHex(hex) });
    for (const layers of [1, 2] as const) {
      for (const [ah, aa] of auras) {
        let f = unpackHex(hex);
        let b8 = unpackHex(hex);
        const af = unpackHex(ah);
        for (let i = 0; i < layers; i += 1) {
          f = blendFloat(af, aa, f);
          b8 = blend8Bit(af, aa, b8);
        }
        out.push({ label: `#${hex.toString(16)}+${layers}x#${ah.toString(16)}`, f, b8 });
      }
    }
  }
  out.push({ label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) });
  out.push({ label: '#FFFDF7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) });
  return out;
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
    public readonly fillRects: RecordedRect[] = [];
    public readonly triangles: RecordedTri[] = [];
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public arcCalls = 0;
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
      this.fillRects.length = 0;
      this.triangles.length = 0;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.arcCalls = 0;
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
      return this;
    }

    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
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
      if (typeof style.strokeThickness === 'number') this.style.strokeThickness = style.strokeThickness;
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
  hudGfx: MockGraphicsInst;
  bossPresentation: {
    getState: () => BossPresentationState;
  };
  deployableOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    visualTimeMs: number;
    reducedMotion?: boolean;
  };
  vacuumLaneOptScratch: {
    alphaScale: number;
    reducedMotion?: boolean;
  };
  slagMineOptScratch: {
    reducedMotion?: boolean;
  };
  emergencyBulkheadOptScratch: {
    alphaScale: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  emergencyBulkheadSteadyBright: boolean;
  emergencyBulkheadFxPool: Array<{
    active: boolean;
    remainingMs: number;
    lifeMs: number;
    bright: boolean;
    invulnTicks: number;
  }>;
  furnaceBlastFxPool: Array<{
    active: boolean;
    x: number;
    y: number;
    radiusPx: number;
    stacks: number;
    remainingMs: number;
    lifeMs: number;
    bright: boolean;
    seed: number;
  }>;
  resonanceCraterFxPool: Array<{
    active: boolean;
    x: number;
    y: number;
    radiusPx: number;
    remainingMs: number;
    lifeMs: number;
    bright: boolean;
    seed: number;
  }>;
  capacitorStrikeFxPool: Array<{
    active: boolean;
    x: number;
    y: number;
    groundRadiusPx: number;
    remainingMs: number;
    lifeMs: number;
    bright: boolean;
    seed: number;
  }>;
  slagMineBlastFxPool: Array<{
    active: boolean;
    x: number;
    y: number;
    radiusPx: number;
    empowered: boolean;
    remainingMs: number;
    lifeMs: number;
    bright: boolean;
    seed: number;
  }>;
  renderWorld: (alpha: number) => void;
  drawBossWarningCorridor: (
    g: MockGraphicsInst,
    laneX: number,
    alpha: number,
    color: number,
    chevronPhase: number,
  ) => void;
  drawBossHudAndWarning: (g: MockGraphicsInst) => void;
  syncBossPresentationSnapshot: (dtMs: number, triggerHorn: boolean) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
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
  s.sim.phase = 'combat';
  s.sim.tick = 400;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.resetExpansionFxPools();
  return { scene, s };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

describe('R91 + R89 AshtideScene A11y & Throttled FX Closure', () => {
  it('[R91-F1 · P1] wires reducedMotion into #30 drawVacuumSlipstreamLane, #57 drawSlagMineStake, and #56 drawWorldDeployable for 100% time-invariant geometry under Flash ON', () => {
    const { s } = mountCleanScene();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

    const makeSceneEntities = () => {
      s.sim.vacuumLanes = [
        {
          id: 9101,
          x0: 210,
          y0: 220,
          x1: 210,
          y1: 420,
          halfWidthPx: 28,
          remainingTicks: 80,
          maxTicks: 100,
          createdAtTick: 390,
        },
      ];
      s.sim.deployables = [
        {
          id: 9102,
          kind: 'arc_pylon',
          x: 340,
          y: 360,
          radius: 16,
          permanent: false,
          remainingTicks: 500,
          maxTicks: 720,
          actionCooldownTicks: 0,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: 390,
          side: 0,
        },
        {
          id: 9103,
          kind: 'slag_mine_stake',
          x: 270,
          y: 480,
          radius: 14,
          permanent: false,
          remainingTicks: 400,
          maxTicks: 900,
          actionCooldownTicks: 0,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: 390,
          side: 0,
        },
      ];
    };

    const serializeTris = (tris: readonly RecordedTri[]): string =>
      tris
        .map(
          (t) =>
            `${t.color.toString(16)}@${t.alpha.toFixed(5)}:${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)},${t.x2.toFixed(3)},${t.y2.toFixed(3)}`,
        )
        .join('|');

    // 1. Combined reducedMotion=true check on scratch options + zero slow path
    makeSceneEntities();
    s.prefersReducedMotion = true;
    s.visualTimeMs = 0;
    s.worldGfx.clear();
    s.renderWorld(1);
    expect(s.worldGfx.strokePathCalls).toBe(0);
    expect(s.worldGfx.arcCalls).toBe(0);
    expect(s.worldGfx.nanCount).toBe(0);
    expect(s.vacuumLaneOptScratch.reducedMotion, '#30 scratch reducedMotion === true').toBe(true);
    expect(s.deployableOptScratch.reducedMotion, '#56 scratch reducedMotion === true').toBe(true);
    expect(s.slagMineOptScratch.reducedMotion, '#57 scratch reducedMotion === true').toBe(true);

    // 2. Per-feature isolated time-invariance under reducedMotion=true across distinct visualTimeMs frames,
    //    plus negative control confirming animation resumes under reducedMotion=false.
    const filterByBox = (
      tris: readonly RecordedTri[],
      minX: number,
      maxX: number,
      minY: number,
      maxY: number,
    ): RecordedTri[] =>
      tris.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cx >= minX && cx <= maxX && cy >= minY && cy <= maxY;
      });

    const featureCases: ReadonlyArray<{
      label: string;
      box: readonly [number, number, number, number];
      setup: () => void;
    }> = [
      {
        label: '#30 drawVacuumSlipstreamLane',
        box: [120, 200, 210, 430],
        setup: () => {
          s.sim.vacuumLanes = [
            {
              id: 9201,
              x0: 160,
              y0: 220,
              x1: 160,
              y1: 420,
              halfWidthPx: 28,
              remainingTicks: 80,
              maxTicks: 100,
              createdAtTick: 390,
            },
          ];
          s.sim.deployables = [];
        },
      },
      {
        label: '#56 drawWorldDeployable (arc_pylon)',
        box: [330, 410, 320, 400],
        setup: () => {
          s.sim.vacuumLanes = [];
          s.sim.deployables = [
            {
              id: 9202,
              kind: 'arc_pylon',
              x: 370,
              y: 360,
              radius: 16,
              permanent: false,
              remainingTicks: 500,
              maxTicks: 720,
              actionCooldownTicks: 0,
              relayCooldownTicks: 0,
              hp: 0,
              maxHp: 0,
              createdAtTick: 390,
              side: 0,
            },
          ];
        },
      },
      {
        label: '#57 drawSlagMineStake',
        box: [290, 450, 420, 580],
        setup: () => {
          s.sim.vacuumLanes = [];
          s.sim.deployables = [
            {
              id: 9203,
              kind: 'slag_mine_stake',
              x: 370,
              y: 500,
              radius: 14,
              permanent: false,
              remainingTicks: 400,
              maxTicks: 900,
              actionCooldownTicks: 0,
              relayCooldownTicks: 0,
              hp: 0,
              maxHp: 0,
              createdAtTick: 390,
              side: 0,
            },
          ];
        },
      },
    ];

    for (const fc of featureCases) {
      s.resetExpansionFxPools();
      fc.setup();
      const [minX, maxX, minY, maxY] = fc.box;

      // reducedMotion = true -> identical geometry/colors/alphas at t=0ms, 190ms, 530ms
      s.prefersReducedMotion = true;
      const rmSnapshots: string[] = [];
      for (const tMs of [0, 190, 530]) {
        s.visualTimeMs = tMs;
        s.worldGfx.clear();
        s.renderWorld(1);
        const scopedTris = filterByBox(s.worldGfx.triangles, minX, maxX, minY, maxY);
        expect(scopedTris.length, `${fc.label} renders feature triangles`).toBeGreaterThan(20);
        rmSnapshots.push(serializeTris(scopedTris));
      }
      expect(rmSnapshots[1], `${fc.label} t=190ms invariant under reducedMotion`).toBe(rmSnapshots[0]);
      expect(rmSnapshots[2], `${fc.label} t=530ms invariant under reducedMotion`).toBe(rmSnapshots[0]);

      // Negative control: reducedMotion = false -> geometry/color animates across t=0ms vs 190ms
      s.prefersReducedMotion = false;
      s.visualTimeMs = 0;
      s.worldGfx.clear();
      s.renderWorld(1);
      const normalT0 = serializeTris(filterByBox(s.worldGfx.triangles, minX, maxX, minY, maxY));
      s.visualTimeMs = 190;
      s.worldGfx.clear();
      s.renderWorld(1);
      const normalT190 = serializeTris(filterByBox(s.worldGfx.triangles, minX, maxX, minY, maxY));
      expect(normalT190, `${fc.label} animates when reducedMotion=false`).not.toBe(normalT0);
    }

    expect(s.vacuumLaneOptScratch.reducedMotion).toBe(false);
    expect(s.deployableOptScratch.reducedMotion).toBe(false);
    expect(s.slagMineOptScratch.reducedMotion).toBe(false);
  });

  it('[R91-F3 · P1] lifts drawBossWarningCorridor dark backing (0.90) & fg floor (0.86) with strict 2-Pass chevrons achieving WCAG CR >= 3.20:1 across all 4 surfaces and 101-step Flash monotonicity', () => {
    const { s } = mountCleanScene();

    // Test at warning onset (alpha = 0.35, exitTaper = 1) under reducedMotion (steady 0xd97706)
    s.prefersReducedMotion = true;
    s.worldGfx.clear();
    s.drawBossWarningCorridor(s.worldGfx, 270, 0.35, 0xf97316, 0.25);

    expect(s.worldGfx.strokePathCalls).toBe(0);
    expect(s.worldGfx.nanCount).toBe(0);

    const backingTris = s.worldGfx.triangles.filter((t) => t.color === 0x0d1015);
    const fgTris = s.worldGfx.triangles.filter((t) => t.color === 0xd97706);
    expect(backingTris.length).toBeGreaterThanOrEqual(4);
    expect(fgTris.length).toBeGreaterThanOrEqual(4);

    // Split rails (x near 270 +/- 54 -> 216 or 324) vs chevrons (x in 240..300)
    const isRailTri = (t: RecordedTri): boolean => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      return Math.abs(cx - 216) < 8 || Math.abs(cx - 324) < 8;
    };
    const railBackTris = backingTris.filter(isRailTri);
    const railFgTris = fgTris.filter(isRailTri);
    const chevBackTris = backingTris.filter((t) => !isRailTri(t));
    const chevFgTris = fgTris.filter((t) => !isRailTri(t));

    expect(railBackTris.length).toBeGreaterThanOrEqual(4);
    expect(railFgTris.length).toBeGreaterThanOrEqual(4);
    expect(chevBackTris.length).toBeGreaterThanOrEqual(16);
    expect(chevFgTris.length).toBeGreaterThanOrEqual(16);

    // Strict 2-Pass: ALL chevron dark backings drawn strictly before ANY chevron foreground
    const maxChevBackOrder = Math.max(...chevBackTris.map((t) => t.order));
    const minChevFgOrder = Math.min(...chevFgTris.map((t) => t.order));
    expect(maxChevBackOrder, 'strict 2-Pass chevrons: all backings before all foregrounds').toBeLessThan(minChevFgOrder);

    // Lifted backing (>= 0.90) & foreground floor (>= 0.86) at onset alpha=0.35
    const minRailBackAlpha = Math.min(...railBackTris.map((t) => t.alpha));
    const minChevBackAlpha = Math.min(...chevBackTris.map((t) => t.alpha));
    const minRailFgAlpha = Math.min(...railFgTris.map((t) => t.alpha));
    const minChevFgAlpha = Math.min(...chevFgTris.map((t) => t.alpha));
    expect(minRailBackAlpha, 'rail backing >= 0.90 at onset').toBeGreaterThanOrEqual(0.9 - 1e-6);
    expect(minChevBackAlpha, 'chevron backing >= 0.90 at onset').toBeGreaterThanOrEqual(0.9 - 1e-6);
    expect(minRailFgAlpha, 'rail fg >= 0.86 at onset').toBeGreaterThanOrEqual(0.86 - 1e-6);
    expect(minChevFgAlpha, 'chevron fg >= 0.86 at onset').toBeGreaterThanOrEqual(0.86 - 1e-6);

    // WCAG 1.4.11 CR >= 3.20:1 (float AND 8-bit) over #25282f, center ochre stripe, #bc8025, #FFFDF7
    const asphalt = unpackHex(0x25282f);
    const ochreStripeF = blendFloat(unpackHex(0xb98939), 0.45, asphalt);
    const ochreStripe8 = blend8Bit(unpackHex(0xb98939), 0.45, asphalt);
    const surfaces: ReadonlyArray<BgSurface> = [
      { label: '#25282f', f: asphalt, b8: asphalt },
      { label: 'ochre-stripe', f: ochreStripeF, b8: ochreStripe8 },
      { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
      { label: '#FFFDF7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
    ];
    const steadyRgb = unpackHex(0xd97706);
    const backRgb = unpackHex(0x0d1015);
    const carpetAlpha = 0.35 * 0.14;

    for (const surf of surfaces) {
      for (const withCarpet of [false, true]) {
        const baseF = withCarpet ? blendFloat(steadyRgb, carpetAlpha, surf.f) : surf.f;
        const base8 = withCarpet ? blend8Bit(steadyRgb, carpetAlpha, surf.b8) : surf.b8;
        for (const [part, bA, fA] of [
          ['rail', minRailBackAlpha, minRailFgAlpha],
          ['chevron', minChevBackAlpha, minChevFgAlpha],
        ] as const) {
          const backF = blendFloat(backRgb, bA, baseF);
          const back8 = blend8Bit(backRgb, bA, base8);
          const fgF = blendFloat(steadyRgb, fA, backF);
          const fg8 = blend8Bit(steadyRgb, fA, back8);
          expect(
            contrastRatio(fgF, backF),
            `${part} float CR >= 3.20 over ${surf.label} (carpet=${withCarpet})`,
          ).toBeGreaterThanOrEqual(3.2);
          expect(
            contrastRatio(fg8, back8),
            `${part} 8-bit CR >= 3.20 over ${surf.label} (carpet=${withCarpet})`,
          ).toBeGreaterThanOrEqual(3.2);
        }
      }
    }

    // 101-step Flash monotonicity (0%..100%) via bossPresentation + drawBossWarningCorridor
    s.prefersReducedMotion = false;
    s.sim.tide = 5;
    s.sim.tideState.tideTick = 60;
    s.sim.tideState.pendingSpawns = [
      {
        spawnAtTick: 180,
        laneX: 270,
        spec: {
          id: 'tidebringer-ironspine',
          name: '铁脊执潮者',
          archetype: 'warden',
          maxHp: 780,
          armor: 15,
          maxShield: 218,
          hardness: 0.9,
          speed: 30,
          radius: 28.5,
          contactDamage: 35,
          reward: 65,
          isBoss: true,
          tidebringerId: 'tidebringer-ironspine',
        },
      },
    ];
    let prevRailLumF = -1;
    let prevRailLum8 = -1;
    let prevChevLumF = -1;
    let prevChevLum8 = -1;
    for (let pct = 0; pct <= 100; pct += 1) {
      const fi = pct / 100;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: pct > 0,
        flashIntensity: fi,
      };
      s.syncBossPresentationSnapshot(0, false);
      const w = s.bossPresentation.getState().warning;
      s.worldGfx.clear();
      s.drawBossWarningCorridor(s.worldGfx, w.corridorLaneX, w.corridorAlpha, w.corridorColor, 0);
      const rBack = s.worldGfx.triangles.find((t) => t.color === 0x0d1015 && isRailTri(t))!;
      const rFg = s.worldGfx.triangles.find((t) => t.color === w.corridorColor && isRailTri(t))!;
      const cBack = s.worldGfx.triangles.find((t) => t.color === 0x0d1015 && !isRailTri(t))!;
      const cFg = s.worldGfx.triangles.find((t) => t.color === w.corridorColor && !isRailTri(t))!;
      const rLumF = rgbLum(blendFloat(unpackHex(rFg.color), rFg.alpha, blendFloat(backRgb, rBack.alpha, asphalt)));
      const rLum8 = rgbLum(blend8Bit(unpackHex(rFg.color), rFg.alpha, blend8Bit(backRgb, rBack.alpha, asphalt)));
      const cLumF = rgbLum(blendFloat(unpackHex(cFg.color), cFg.alpha, blendFloat(backRgb, cBack.alpha, asphalt)));
      const cLum8 = rgbLum(blend8Bit(unpackHex(cFg.color), cFg.alpha, blend8Bit(backRgb, cBack.alpha, asphalt)));
      if (pct > 0) {
        expect(rLumF, `corridor rail float monotonic at ${pct}%`).toBeGreaterThanOrEqual(prevRailLumF - 1e-12);
        expect(rLum8, `corridor rail 8-bit monotonic at ${pct}%`).toBeGreaterThanOrEqual(prevRailLum8 - 1e-12);
        expect(cLumF, `corridor chevron float monotonic at ${pct}%`).toBeGreaterThanOrEqual(prevChevLumF - 1e-12);
        expect(cLum8, `corridor chevron 8-bit monotonic at ${pct}%`).toBeGreaterThanOrEqual(prevChevLum8 - 1e-12);
      }
      prevRailLumF = rLumF;
      prevRailLum8 = rLum8;
      prevChevLumF = cLumF;
      prevChevLum8 = cLum8;
    }

    // Walk-in exit taper at alpha = 0.02 stays smoothly below 0.10
    s.worldGfx.clear();
    s.drawBossWarningCorridor(s.worldGfx, 270, 0.02, 0xf97316, 0.25);
    const tailFg = s.worldGfx.triangles.filter((t) => t.color === 0xf97316);
    expect(tailFg.length).toBeGreaterThan(0);
    for (const t of tailFg) {
      expect(t.alpha).toBeLessThan(0.1);
    }
  });

  it('[R91-F5 · P2] gates Boss warning banner rails & frame on !reducedMotion and removes 0%->1% luminance cliff with 101-step float/8-bit monotonicity', () => {
    const { s } = mountCleanScene();

    const sampleBanner = (reducedMotion: boolean, flashEnabled: boolean, flashIntensity: number) => {
      s.prefersReducedMotion = reducedMotion;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled,
        flashIntensity,
      };
      const w = s.bossPresentation.getState().warning;
      w.warningActive = true;
      w.warningProgress = 0.4;
      w.warningIntensity = 0.85;
      w.edgeIsSteady = reducedMotion || !flashEnabled;
      w.edgeColor = reducedMotion || !flashEnabled ? 0xd97706 : 0xef4444;
      w.edgePulseAlpha = 0.55;
      w.bannerAlpha = 1;
      w.bannerSlideOffsetY = 0;

      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      // Top hazard rail: x=56, y=216, w=428, h=4
      const rail = s.hudGfx.fillRects.find(
        (r) => r.x === 56 && r.y === 216 && r.w === WORLD_WIDTH - 112 && r.h === 4,
      );
      // Inner frame top edge via drawRectTrimFast: x=57, y=217, w=426, h=1.5
      const frame = s.hudGfx.fillRects.find(
        (r) =>
          Math.abs(r.x - 57) < 0.01 &&
          Math.abs(r.y - 217) < 0.01 &&
          Math.abs(r.w - (WORLD_WIDTH - 114)) < 0.01 &&
          Math.abs(r.h - 1.5) < 0.01,
      );
      expect(rail, 'banner rail rect drawn').toBeDefined();
      expect(frame, 'banner frame trim rect drawn').toBeDefined();
      return { rail: rail!, frame: frame! };
    };

    // 1. reducedMotion = true + Flash ON 100% must freeze to exact 0% steady palette (zero bright leak!)
    const rmOn = sampleBanner(true, true, 1.0);
    const off0 = sampleBanner(false, false, 0.0);
    const on100 = sampleBanner(false, true, 1.0);

    expect(rmOn.rail.color, 'reducedMotion banner rail locked to 0xd97706').toBe(0xd97706);
    expect(rmOn.rail.alpha, 'reducedMotion banner rail alpha locked to 0.78').toBeCloseTo(0.78, 6);
    expect(rmOn.frame.color, 'reducedMotion banner frame locked to 0xd99226').toBe(0xd99226);
    expect(rmOn.frame.alpha, 'reducedMotion banner frame alpha locked to 0.65').toBeCloseTo(0.65, 6);

    // Exact 0% and 100% endpoints preserved
    expect(off0.rail.color).toBe(0xd97706);
    expect(off0.rail.alpha).toBeCloseTo(0.78, 6);
    expect(off0.frame.color).toBe(0xd99226);
    expect(off0.frame.alpha).toBeCloseTo(0.65, 6);
    expect(on100.rail.color).toBe(0xfb923c);
    expect(on100.rail.alpha).toBeCloseTo(0.95, 6);
    expect(on100.frame.color).toBe(0xfde047);
    expect(on100.frame.alpha).toBeCloseTo(0.9, 6);

    // 2. 101-step Flash monotonicity (raw, float & 8-bit) over #11070a plate & plate-on-surface, plus zero 0%->1% cliff
    const plateBg = unpackHex(0x11070a);
    const plateSurfaces: ReadonlyArray<BgSurface> = [
      { label: '#11070a', f: plateBg, b8: plateBg },
      { label: 'plate@#25282f', f: blendFloat(plateBg, 0.92, unpackHex(0x25282f)), b8: blend8Bit(plateBg, 0.92, unpackHex(0x25282f)) },
      { label: 'plate@#bc8025', f: blendFloat(plateBg, 0.92, unpackHex(0xbc8025)), b8: blend8Bit(plateBg, 0.92, unpackHex(0xbc8025)) },
      { label: 'plate@#FFFDF7', f: blendFloat(plateBg, 0.92, unpackHex(0xfffdf7)), b8: blend8Bit(plateBg, 0.92, unpackHex(0xfffdf7)) },
    ];

    const samples = Array.from({ length: 101 }, (_, pct) =>
      sampleBanner(false, pct > 0, pct / 100),
    );

    // Zero 0% -> 1% cliff (must be << 0.03 vs old +0.163 jump)
    const railL0 = rgbLum(blendFloat(unpackHex(samples[0]!.rail.color), samples[0]!.rail.alpha, plateBg));
    const railL1 = rgbLum(blendFloat(unpackHex(samples[1]!.rail.color), samples[1]!.rail.alpha, plateBg));
    const frameL0 = rgbLum(blendFloat(unpackHex(samples[0]!.frame.color), samples[0]!.frame.alpha, plateBg));
    const frameL1 = rgbLum(blendFloat(unpackHex(samples[1]!.frame.color), samples[1]!.frame.alpha, plateBg));
    expect(Math.abs(railL1 - railL0), 'banner rail 0%->1% |ΔL| < 0.03').toBeLessThan(0.03);
    expect(Math.abs(frameL1 - frameL0), 'banner frame 0%->1% |ΔL| < 0.03').toBeLessThan(0.03);

    for (const surf of plateSurfaces) {
      let prevRailRaw = -1;
      let prevRailF = -1;
      let prevRail8 = -1;
      let prevFrameRaw = -1;
      let prevFrameF = -1;
      let prevFrame8 = -1;
      for (let pct = 0; pct <= 100; pct += 1) {
        const cur = samples[pct]!;
        const rRgb = unpackHex(cur.rail.color);
        const fRgb = unpackHex(cur.frame.color);
        const rRaw = rgbLum(rRgb);
        const rF = rgbLum(blendFloat(rRgb, cur.rail.alpha, surf.f));
        const r8 = rgbLum(blend8Bit(rRgb, cur.rail.alpha, surf.b8));
        const fRaw = rgbLum(fRgb);
        const fF = rgbLum(blendFloat(fRgb, cur.frame.alpha, surf.f));
        const f8 = rgbLum(blend8Bit(fRgb, cur.frame.alpha, surf.b8));
        if (pct > 0) {
          expect(rRaw, `rail raw monotonic at ${pct}%`).toBeGreaterThanOrEqual(prevRailRaw - 1e-12);
          expect(rF, `rail float monotonic at ${pct}% on ${surf.label}`).toBeGreaterThanOrEqual(prevRailF - 1e-12);
          expect(r8, `rail 8-bit monotonic at ${pct}% on ${surf.label}`).toBeGreaterThanOrEqual(prevRail8 - 1e-12);
          expect(fRaw, `frame raw monotonic at ${pct}%`).toBeGreaterThanOrEqual(prevFrameRaw - 1e-12);
          expect(fF, `frame float monotonic at ${pct}% on ${surf.label}`).toBeGreaterThanOrEqual(prevFrameF - 1e-12);
          expect(f8, `frame 8-bit monotonic at ${pct}% on ${surf.label}`).toBeGreaterThanOrEqual(prevFrame8 - 1e-12);
        }
        prevRailRaw = rRaw;
        prevRailF = rF;
        prevRail8 = r8;
        prevFrameRaw = fRaw;
        prevFrameF = fF;
        prevFrame8 = f8;
      }
      // 0% WCAG >= 3.0:1 over plate on every surface
      expect(contrastRatio(blendFloat(unpackHex(off0.rail.color), off0.rail.alpha, surf.f), surf.f)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(blendFloat(unpackHex(off0.frame.color), off0.frame.alpha, surf.f), surf.f)).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('[R89-F2 · P1] keeps inline !bright #24/#38/#44/#57 throttled rings within 1x < 0.045 / 2x < 0.085 |ΔL| across all 58 surfaces and counts steady throttled #53 in totalThrottledExpansionFx', () => {
    const { s } = mountCleanScene();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.prefersReducedMotion = false;
    const surfaces58 = buildAll58Surfaces();

    // Part A: Each inline !bright ring (#24, #38, #44, #57) at peak fade=1 (expansionThrottledInv=1)
    const ringCases: ReadonlyArray<{
      label: string;
      expectedColor: number;
      seedEntry: () => void;
    }> = [
      {
        label: '#24 furnaceBlastFxPool',
        expectedColor: 0xf2863a,
        seedEntry: () => {
          s.furnaceBlastFxPool[0] = {
            active: true,
            x: 270,
            y: 360,
            radiusPx: 72,
            stacks: 5,
            remainingMs: 360,
            lifeMs: 360,
            bright: false,
            seed: 1,
          };
        },
      },
      {
        label: '#38 resonanceCraterFxPool',
        expectedColor: 0xf89094,
        seedEntry: () => {
          s.resonanceCraterFxPool[0] = {
            active: true,
            x: 270,
            y: 360,
            radiusPx: 72,
            remainingMs: 360,
            lifeMs: 360,
            bright: false,
            seed: 2,
          };
        },
      },
      {
        label: '#44 capacitorStrikeFxPool',
        expectedColor: 0x76c2e6,
        seedEntry: () => {
          s.capacitorStrikeFxPool[0] = {
            active: true,
            x: 270,
            y: 360,
            groundRadiusPx: 64,
            remainingMs: 360,
            lifeMs: 360,
            bright: false,
            seed: 3,
          };
        },
      },
      {
        label: '#57 slagMineBlastFxPool',
        expectedColor: 0xe89c44,
        seedEntry: () => {
          s.slagMineBlastFxPool[0] = {
            active: true,
            x: 270,
            y: 360,
            radiusPx: 72,
            empowered: true,
            remainingMs: 360,
            lifeMs: 360,
            bright: false,
            seed: 4,
          };
        },
      },
    ];

    for (const rc of ringCases) {
      s.resetExpansionFxPools();
      s.sim.vacuumLanes = [];
      rc.seedEntry();
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.nanCount).toBe(0);

      const ringTris = s.fxGfx.triangles.filter((t) => t.color === rc.expectedColor);
      expect(ringTris.length, `${rc.label} draws throttled ring triangles`).toBeGreaterThanOrEqual(24);
      const maxAlpha = Math.max(...ringTris.map((t) => t.alpha));
      expect(maxAlpha, `${rc.label} throttled ring stays subtly visible`).toBeGreaterThan(0.01);

      const fgRgb = unpackHex(rc.expectedColor);
      for (const surf of surfaces58) {
        const l0F = rgbLum(surf.f);
        const l08 = rgbLum(surf.b8);
        const f1 = blendFloat(fgRgb, maxAlpha, surf.f);
        const f2 = blendFloat(fgRgb, maxAlpha, f1);
        const b1 = blend8Bit(fgRgb, maxAlpha, surf.b8);
        const b2 = blend8Bit(fgRgb, maxAlpha, b1);
        expect(
          Math.abs(rgbLum(f1) - l0F),
          `${rc.label} 1x float |ΔL| < 0.045 on ${surf.label} (alpha=${maxAlpha})`,
        ).toBeLessThan(0.045);
        expect(
          Math.abs(rgbLum(b1) - l08),
          `${rc.label} 1x 8-bit |ΔL| < 0.045 on ${surf.label} (alpha=${maxAlpha})`,
        ).toBeLessThan(0.045);
        expect(
          Math.abs(rgbLum(f2) - l0F),
          `${rc.label} 2x float |ΔL| < 0.085 on ${surf.label} (alpha=${maxAlpha})`,
        ).toBeLessThan(0.085);
        expect(
          Math.abs(rgbLum(b2) - l08),
          `${rc.label} 2x 8-bit |ΔL| < 0.085 on ${surf.label} (alpha=${maxAlpha})`,
        ).toBeLessThan(0.085);
      }
    }

    // Part B: Steady throttled #53 emergency bulkhead counted in totalThrottledExpansionFx & amortized by expansionThrottledInv
    s.resetExpansionFxPools();
    s.sim.vacuumLanes = [];
    const em = getOrCreateExpansionMods(s.sim);
    em.hasEmergencyBulkhead = true;
    em.bulkheadInvulnTicksLeft = 80;
    em.bulkheadInvulnDurationTicks = 132;
    s.emergencyBulkheadSteadyBright = false;

    // B1. Alone -> totalThrottledExpansionFx = 1 -> alphaScale = 0.24
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.renderWorld(1);
    expect(s.emergencyBulkheadOptScratch.alphaScale, 'steady #53 alone keeps 0.24').toBeCloseTo(0.24, 6);

    // B2. Steady throttled #53 + 1 throttled #24 furnace ring -> totalThrottledExpansionFx = 2 -> BOTH halve!
    s.furnaceBlastFxPool[0] = {
      active: true,
      x: 270,
      y: 360,
      radiusPx: 72,
      stacks: 5,
      remainingMs: 360,
      lifeMs: 360,
      bright: false,
      seed: 10,
    };
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.renderWorld(1);
    expect(
      s.emergencyBulkheadOptScratch.alphaScale,
      'steady #53 amortizes to 0.24/2 when paired with throttled #24',
    ).toBeCloseTo(0.24 / 2, 6);
    const pairedRingTris = s.fxGfx.triangles.filter((t) => t.color === 0xf2863a);
    expect(pairedRingTris.length).toBeGreaterThanOrEqual(24);
    expect(
      pairedRingTris[0]!.alpha,
      'throttled #24 also amortizes by 1/2 because steady #53 is counted in totalThrottledExpansionFx',
    ).toBeCloseTo(0.02, 6);

    // B3. Steady throttled #53 + throttled #24 + throttled #30 vacuum lane -> totalThrottledExpansionFx = 3
    s.sim.vacuumLanes = [
      {
        id: 9301,
        x0: ROAD_LEFT + 30,
        y0: TOP_ENGAGE_Y + 40,
        x1: ROAD_RIGHT - 30,
        y1: DEFENSE_LINE_Y - 60,
        halfWidthPx: 26,
        remainingTicks: 80,
        maxTicks: 100,
        createdAtTick: 390,
      },
    ];
    // Force lane 9301 throttled by opening global bright lock via a dummy bright event first
    s.consumeSimEvents([
      { type: 'furnace_blast', tick: 401, x: 270, y: 300, radiusPx: 70, stacks: 5, damage: 100, hitCount: 1 },
    ]);
    // Keep only our throttled #24 entry active (disable the bright entry spawned above so only 3 throttled FX exist)
    s.furnaceBlastFxPool[0]!.active = false;
    s.furnaceBlastFxPool[1] = {
      active: true,
      x: 270,
      y: 360,
      radiusPx: 72,
      stacks: 5,
      remainingMs: 360,
      lifeMs: 360,
      bright: false,
      seed: 11,
    };
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.renderWorld(1);
    expect(
      s.emergencyBulkheadOptScratch.alphaScale,
      'steady #53 amortizes to 0.24/3 across 3 throttled FX',
    ).toBeCloseTo(0.24 / 3, 6);
    expect(
      s.vacuumLaneOptScratch.alphaScale,
      'throttled #30 amortizes to 0.24/3 across 3 throttled FX',
    ).toBeCloseTo(0.24 / 3, 6);

    // B4. No double counting when emergencyBulkheadFxPool has an active throttled entry (hasActiveBulkheadPoolFx = true)
    s.sim.vacuumLanes = [];
    s.emergencyBulkheadFxPool[0] = {
      active: true,
      remainingMs: 300,
      lifeMs: 480,
      bright: false,
      invulnTicks: 132,
    };
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.renderWorld(1);
    expect(
      s.emergencyBulkheadOptScratch.alphaScale,
      'active pool #53 + throttled #24 = 2 (zero double counting of steady #53)',
    ).toBeCloseTo(0.24 / 2, 6);
  });
});
