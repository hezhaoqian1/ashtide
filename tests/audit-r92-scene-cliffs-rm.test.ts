import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import { BARRAGE_CORE_EXPOSED_HARDNESS } from '../src/sim/tidebringer.ts';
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
  hudGfx: MockGraphicsInst;
  pointerWorldX: number;
  pointerWorldY: number;
  pointerActive: boolean;
  lastReticleValid: boolean;
  lastReticleX: number;
  lastReticleY: number;
  lastReticleColor: number;
  lastBossBarTelegraphTagCode: number;
  bossPresentation: {
    getState: () => BossPresentationState;
    update: (
      input: {
        tide: number;
        tideTick: number;
        pendingSpawns: readonly [];
        activeBoss: Asher | null;
        visualTimeMs: number;
      },
      dtMs: number,
      a11y: AccessibilitySettings,
    ) => BossPresentationState;
  };
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
  drawBossHudAndWarning: (g: MockGraphicsInst) => void;
  drawTurret: (
    g: MockGraphicsInst,
    fx: MockGraphicsInst,
    renderAngle: number,
    renderRecoil: number,
  ) => boolean;
  drawAsher: (
    g: MockGraphicsInst,
    asher: Asher,
    renderX: number,
    renderY: number,
    renderAlpha: number,
    lodTier: 'elite' | 'full',
  ) => void;
  drawTetherAnchorHalo: (
    g: MockGraphicsInst,
    asher: Asher,
    drawX: number,
    drawY: number,
    flashVisible: boolean,
  ) => void;
  drawBossGroundLayer: (
    g: MockGraphicsInst,
    asher: Asher,
    renderX: number,
    renderY: number,
    flashVisible: boolean,
    renderAlpha?: number,
    corridorLaneX?: number,
    partingIntensity?: number,
    escortCandidates?: readonly Asher[],
  ) => void;
  resetExpansionFxPools: () => void;
  clearHeatFlareHudTagHold: () => void;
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
  s.prefersReducedMotion = false;
  s.resetExpansionFxPools();
  return { scene, s };
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9201,
    kind: 'tidebringer-breachfang',
    name: '执潮者·破锋',
    archetype: 'warden',
    tidebringerId: 'tidebringer-breachfang',
    isBoss: true,
    formIndex: 1,
    x: 270,
    y: 280,
    vx: 0,
    vy: 0,
    radius: 49,
    hp: 1200,
    maxHp: 1500,
    shield: 0,
    maxShield: 0,
    hardness: 0.2,
    armor: 0,
    speed: 20,
    contactDamage: 10,
    reward: 500,
    hitFlashMs: 0,
    entranceComplete: true,
    phaseTransitionTicks: 0,
    chargeInterruptStaggerTicks: 0,
    chargeInterruptThresholdRatio: 0.06,
    telegraphKind: null,
    telegraphTicksLeft: 0,
    telegraphTotalTicks: 0,
    telegraphDamageTaken: 0,
    telegraphShieldDamageTaken: 0,
    ...overrides,
  };
}

function makeTetherEscort(id: number, summonerBossId: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'ash-husk',
    name: '灰壳',
    archetype: 'crawler',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 15,
    radius: 17,
    hp: 80,
    maxHp: 80,
    shield: 0,
    maxShield: 0,
    hardness: 0,
    armor: 0,
    speed: 30,
    contactDamage: 4,
    reward: 10,
    hitFlashMs: 0,
    summonerBossId,
  };
}

function serializeGraphics(g: MockGraphicsInst): string {
  const rects = g.fillRects.map(
    (r) =>
      `R:${r.x.toFixed(4)},${r.y.toFixed(4)},${r.w.toFixed(4)},${r.h.toFixed(4)},${r.color},${r.alpha.toFixed(6)}`,
  );
  const tris = g.triangles.map(
    (t) =>
      `T:${t.x0.toFixed(4)},${t.y0.toFixed(4)},${t.x1.toFixed(4)},${t.y1.toFixed(4)},${t.x2.toFixed(4)},${t.y2.toFixed(4)},${t.color},${t.alpha.toFixed(6)}`,
  );
  return `${rects.join('|')}##${tris.join('|')}`;
}

function assertSmooth101StepRamp(
  label: string,
  samples: ReadonlyArray<{ readonly color: number; readonly alpha: number }>,
  expectedOffColor: number,
  expectedOffAlpha: number,
  expectedOnColor: number,
  expectedOnAlpha: number,
  minContrastRatio = 4.5,
): void {
  expect(samples.length, `${label}: 101 samples (0%..100%)`).toBe(101);
  const bg = unpackHex(0x0b0e14);

  // Exact 0% and 100% endpoints preserved
  expect(samples[0]!.color, `${label}: exact 0% color`).toBe(expectedOffColor);
  expect(samples[0]!.alpha, `${label}: exact 0% alpha`).toBeCloseTo(expectedOffAlpha, 6);
  expect(samples[100]!.color, `${label}: exact 100% color`).toBe(expectedOnColor);
  expect(samples[100]!.alpha, `${label}: exact 100% alpha`).toBeCloseTo(expectedOnAlpha, 6);

  // 0% -> 1% cliff strictly < 0.025 (both float and 8-bit)
  const l0F = rgbLum(blendFloat(unpackHex(samples[0]!.color), samples[0]!.alpha, bg));
  const l1F = rgbLum(blendFloat(unpackHex(samples[1]!.color), samples[1]!.alpha, bg));
  const l08 = rgbLum(blend8Bit(unpackHex(samples[0]!.color), samples[0]!.alpha, bg));
  const l18 = rgbLum(blend8Bit(unpackHex(samples[1]!.color), samples[1]!.alpha, bg));
  expect(
    Math.abs(l1F - l0F),
    `${label}: 0%->1% float |ΔL| < 0.025 (got ${(l1F - l0F).toFixed(4)})`,
  ).toBeLessThan(0.025);
  expect(
    Math.abs(l18 - l08),
    `${label}: 0%->1% 8-bit |ΔL| < 0.025 (got ${(l18 - l08).toFixed(4)})`,
  ).toBeLessThan(0.025);

  let prevF = -1;
  let prev8 = -1;
  let invF = 0;
  let inv8 = 0;
  for (let pct = 0; pct <= 100; pct += 1) {
    const cur = samples[pct]!;
    const rgb = unpackHex(cur.color);
    const compF = blendFloat(rgb, cur.alpha, bg);
    const comp8 = blend8Bit(rgb, cur.alpha, bg);
    const lumF = rgbLum(compF);
    const lum8 = rgbLum(comp8);
    if (pct > 0) {
      if (lumF < prevF - 1e-12) invF += 1;
      if (lum8 < prev8 - 1e-12) inv8 += 1;
    }
    expect(
      contrastRatio(compF, bg),
      `${label}: float WCAG CR >= ${minContrastRatio}:1 at ${pct}%`,
    ).toBeGreaterThanOrEqual(minContrastRatio);
    expect(
      contrastRatio(comp8, bg),
      `${label}: 8-bit WCAG CR >= ${minContrastRatio}:1 at ${pct}%`,
    ).toBeGreaterThanOrEqual(minContrastRatio);
    prevF = lumF;
    prev8 = lum8;
  }
  expect(invF, `${label}: zero 101-step float luminance inversions`).toBe(0);
  expect(inv8, `${label}: zero 101-step 8-bit luminance inversions`).toBe(0);
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

describe('R92 AshtideScene Audit Closure (R92-P1-2 & R92-P2-2)', () => {
  it('[R92-P1-2 · P1] eliminates 0%->1% luminance cliffs across all 101 Flash steps for Boss top-bar stagger, all 4 telegraph cast groups, and both interrupt-break overlays', () => {
    const { s } = mountCleanScene();

    const sampleTopBarSubTrack = (
      tide: number,
      boss: Asher,
      pct: number,
      turretHeat = 0,
      flareMode: 'idle' | 'ventReady' | 'firing' = 'idle',
    ): {
      readonly cast: RecordedRect | undefined;
      readonly interrupt: RecordedRect | undefined;
    } => {
      s.sim.phase = 'combat';
      s.sim.tide = tide;
      s.sim.ashers = [boss];
      s.sim.turret.heat = turretHeat;
      s.sim.turret.overheated = false;
      s.sim.turret.shotsFired = flareMode === 'idle' ? 0 : 10;
      s.sim.turret.recoil = flareMode === 'firing' ? 0.4 : 0;
      s.sim.turret.fireCooldown = flareMode === 'firing' ? 10 : 0;
      s.sim.turret.ceaseFireTicks = flareMode === 'ventReady' ? 12 : 0;
      s.clearHeatFlareHudTagHold();
      const fi = pct / 100;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: pct > 0,
        flashIntensity: fi,
      };
      s.bossPresentation.update(
        { tide, tideTick: 360, pendingSpawns: [], activeBoss: boss, visualTimeMs: 900 },
        16,
        s.accessibility,
      );
      // Force bar alpha to exact 1 so we measure unattenuated steady/bright alpha endpoints
      const barState = s.bossPresentation.getState().bar as unknown as {
        visible: boolean;
        alpha: number;
      };
      barState.visible = true;
      barState.alpha = 1;

      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.hudGfx.strokePathCalls).toBe(0);
      expect(s.hudGfx.nanCount).toBe(0);

      const bar = s.bossPresentation.getState().bar;
      const fillY = bar.panelY + 24 + 12 - 3;
      const cast = s.hudGfx.fillRects.find(
        (r) => r.x === bar.x && r.y === fillY && r.h === 3,
      );
      const interrupt = s.hudGfx.fillRects.find(
        (r) => r.x === bar.x && r.y === fillY && r.h === 2,
      );
      return { cast, interrupt };
    };

    // 1. Stagger bar (0xd99226 -> 0xfbbf24, alpha 0.84 -> 0.98)
    const staggerBoss = makeBoss({
      id: 9210,
      formIndex: 2,
      chargeInterruptStaggerTicks: 36,
    });
    const staggerSamples = Array.from({ length: 101 }, (_, pct) => {
      const { cast, interrupt } = sampleTopBarSubTrack(15, staggerBoss, pct);
      expect(cast, `stagger pct=${pct} draws 3px strip`).toBeDefined();
      expect(interrupt, `stagger pct=${pct} draws no 2px interrupt strip`).toBeUndefined();
      return { color: cast!.color, alpha: cast!.alpha };
    });
    assertSmooth101StepRamp('stagger bar', staggerSamples, 0xd99226, 0.84, 0xfbbf24, 0.98, 5.0);

    // 2. All telegraph cast bar color groups + both interrupt-break overlay groups
    const teleCases: ReadonlyArray<{
      readonly label: string;
      readonly tide: number;
      readonly expectedTag: number;
      readonly boss: Asher;
      readonly turretHeat?: number;
      readonly flareMode?: 'idle' | 'ventReady' | 'firing';
      readonly castOff: number;
      readonly castOn: number;
      readonly intOff?: number;
      readonly intOn?: number;
    }> = [
      {
        label: 'tag 1 lunge_surge standard',
        tide: 15,
        expectedTag: 1,
        boss: makeBoss({
          id: 9211,
          formIndex: 1,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 24,
          telegraphTotalTicks: 60,
          telegraphDamageTaken: 54,
        }),
        castOff: 0xd97706,
        castOn: 0xfb923c,
        intOff: 0xdec85e,
        intOn: 0xfef08a,
      },
      {
        label: 'tag 6 Breachfang P3 lunge_surge',
        tide: 15,
        expectedTag: 6,
        boss: makeBoss({
          id: 9212,
          formIndex: 3,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 24,
          telegraphTotalTicks: 60,
          telegraphDamageTaken: 54,
        }),
        castOff: 0xe8677a,
        castOn: 0xfb7185,
        intOff: 0xdec85e,
        intOn: 0xfef08a,
      },
      {
        label: 'tag 4 heat_flare default',
        tide: 20,
        expectedTag: 4,
        boss: makeBoss({
          id: 9213,
          kind: 'tidebringer-ashencrown',
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 1,
          telegraphKind: 'heat_flare',
          telegraphTicksLeft: 27,
          telegraphTotalTicks: 54,
        }),
        turretHeat: 20,
        flareMode: 'idle',
        castOff: 0xe8677a,
        castOn: 0xfb7185,
      },
      {
        label: 'tag 10 heat_flare active fire warning',
        tide: 20,
        expectedTag: 10,
        boss: makeBoss({
          id: 9219,
          kind: 'tidebringer-ashencrown',
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 1,
          telegraphKind: 'heat_flare',
          telegraphTicksLeft: 27,
          telegraphTotalTicks: 54,
        }),
        turretHeat: 60,
        flareMode: 'firing',
        castOff: 0xe8677a,
        castOn: 0xfb7185,
      },
      {
        label: 'tag 2 Veilcaster shielded ranged_barrage',
        tide: 10,
        expectedTag: 2,
        boss: makeBoss({
          id: 9214,
          kind: 'tidebringer-veilcaster',
          tidebringerId: 'tidebringer-veilcaster',
          formIndex: 2,
          shield: 80,
          maxShield: 100,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 18,
          telegraphTotalTicks: 60,
          telegraphShieldDamageTaken: 55,
        }),
        castOff: 0x3b9ec7,
        castOn: 0x7dd3fc,
        intOff: 0x8ec5df,
        intOn: 0xe0f2fe,
      },
      {
        label: 'tag 7 Ashencrown exposed shielded ranged_barrage',
        tide: 20,
        expectedTag: 7,
        boss: makeBoss({
          id: 9215,
          kind: 'tidebringer-ashencrown',
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 2,
          shield: 720,
          maxShield: 720,
          hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 18,
          telegraphTotalTicks: 60,
          telegraphShieldDamageTaken: 300,
        }),
        castOff: 0x3b9ec7,
        castOn: 0x7dd3fc,
        intOff: 0x8ec5df,
        intOn: 0xe0f2fe,
      },
      {
        label: 'tag 9 Ashencrown heat_flare vent-ready',
        tide: 20,
        expectedTag: 9,
        boss: makeBoss({
          id: 9216,
          kind: 'tidebringer-ashencrown',
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 1,
          telegraphKind: 'heat_flare',
          telegraphTicksLeft: 27,
          telegraphTotalTicks: 54,
        }),
        turretHeat: 60,
        flareMode: 'ventReady',
        castOff: 0x3b9ec7,
        castOn: 0x7dd3fc,
      },
      {
        label: 'tag 3 Veilcaster unshielded ranged_barrage',
        tide: 10,
        expectedTag: 3,
        boss: makeBoss({
          id: 9217,
          kind: 'tidebringer-veilcaster',
          tidebringerId: 'tidebringer-veilcaster',
          formIndex: 2,
          shield: 0,
          maxShield: 0,
          chargeInterruptThresholdRatio: 0.1,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 60,
          telegraphDamageTaken: 60,
        }),
        castOff: 0xd99226,
        castOn: 0xfde047,
        intOff: 0xdec85e,
        intOn: 0xfef08a,
      },
      {
        label: 'tag 8 Ashencrown exposed sub-backfire ranged_barrage',
        tide: 20,
        expectedTag: 8,
        boss: makeBoss({
          id: 9218,
          kind: 'tidebringer-ashencrown',
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 2,
          shield: 5,
          maxShield: 720,
          hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          chargeInterruptThresholdRatio: 0.1,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 60,
          telegraphDamageTaken: 60,
        }),
        castOff: 0xd99226,
        castOn: 0xfde047,
        intOff: 0xdec85e,
        intOn: 0xfef08a,
      },
    ];

    const bg = unpackHex(0x0b0e14);
    for (const tc of teleCases) {
      const castSamples: Array<{ readonly color: number; readonly alpha: number }> = [];
      const intSamples: Array<{ readonly color: number; readonly alpha: number }> = [];
      for (let pct = 0; pct <= 100; pct += 1) {
        const { cast, interrupt } = sampleTopBarSubTrack(
          tc.tide,
          tc.boss,
          pct,
          tc.turretHeat ?? 0,
          tc.flareMode ?? 'idle',
        );
        expect(s.lastBossBarTelegraphTagCode, `${tc.label} pct=${pct} tag`).toBe(tc.expectedTag);
        expect(cast, `${tc.label} pct=${pct} cast rect`).toBeDefined();
        castSamples.push({ color: cast!.color, alpha: cast!.alpha });
        if (tc.intOff !== undefined && tc.intOn !== undefined) {
          expect(interrupt, `${tc.label} pct=${pct} interrupt rect`).toBeDefined();
          intSamples.push({ color: interrupt!.color, alpha: interrupt!.alpha });
          const castLum = rgbLum(blend8Bit(unpackHex(cast!.color), cast!.alpha, bg));
          const intLum = rgbLum(blend8Bit(unpackHex(interrupt!.color), interrupt!.alpha, bg));
          expect(intLum, `${tc.label} pct=${pct} interrupt brighter than cast`).toBeGreaterThan(castLum);
        } else {
          expect(interrupt, `${tc.label} pct=${pct} has no interrupt rect`).toBeUndefined();
        }
      }
      assertSmooth101StepRamp(
        `${tc.label} cast`,
        castSamples,
        tc.castOff,
        0.84,
        tc.castOn,
        0.98,
        4.5,
      );
      if (tc.intOff !== undefined && tc.intOn !== undefined) {
        assertSmooth101StepRamp(
          `${tc.label} interrupt`,
          intSamples,
          tc.intOff,
          0.9,
          tc.intOn,
          1.0,
          4.5,
        );
      }
    }
  });

  it('[R92-P2-2 · P2] freezes world/HUD overheat reticles, full-screen overheat border, turret overheat halo, heat_flare vent/surge previews, Boss core & telegraphs, and tether pulses under isReducedMotionActive() (with reducedMotion=false negative controls)', () => {
    // Timestamps selected near sin(t * 0.0115) = +1 (136ms) vs -1 (410ms)
    const T_PEAK = 136;
    const T_TROUGH = 410;

    // 1. World overheat reticle (L29250) + Turret overheat halo/ring/arc (L35761)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.sim.phase = 'combat';
      s.sim.turret.overheated = true;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
      s.pointerActive = true;
      s.pointerWorldX = TURRET_X;
      s.pointerWorldY = 360;

      const sampleWorldOverheat = (rm: boolean, timeMs: number) => {
        s.prefersReducedMotion = rm;
        s.visualTimeMs = timeMs;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.worldGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.worldGfx.nanCount).toBe(0);
        expect(s.fxGfx.nanCount).toBe(0);
        const fxSnap = serializeGraphics(s.fxGfx);
        const reticleArcTris = s.fxGfx.triangles.filter(
          (t) => Math.abs(t.alpha - 0.98) < 1e-4 && t.y0 < 500,
        );

        // Isolate drawTurret overheat halo, ring & overheat heat arc directly
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
        expect(s.worldGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.worldGfx.nanCount).toBe(0);
        expect(s.fxGfx.nanCount).toBe(0);
        return {
          turretWorld: serializeGraphics(s.worldGfx),
          turretFx: serializeGraphics(s.fxGfx),
          fx: fxSnap,
          turretHaloTris: s.worldGfx.triangles.filter((t) => t.color === 0xef4444),
          reticleArcTris,
        };
      };

      const rmPeak = sampleWorldOverheat(true, T_PEAK);
      const rmTrough = sampleWorldOverheat(true, T_TROUGH);
      expect(rmPeak.turretHaloTris.length, 'turret overheat halo drawn under RM').toBeGreaterThan(0);
      expect(rmPeak.reticleArcTris.length, 'world overheat reticle arc drawn under RM').toBeGreaterThan(0);
      expect(rmPeak.fx, 'world overheat reticle + turret overheat ring frozen under RM').toBe(rmTrough.fx);
      expect(rmPeak.turretWorld, 'turret overheat glow + heat arc frozen under RM').toBe(rmTrough.turretWorld);
      expect(rmPeak.turretFx, 'turret overheat fx ring frozen under RM').toBe(rmTrough.turretFx);
      // Cooldown arc uses steady 0xef4444 when pulse=0 under RM
      expect(rmPeak.reticleArcTris[0]!.color).toBe(0xef4444);

      // Negative control: reducedMotion = false MUST pulse across T_PEAK vs T_TROUGH
      const normPeak = sampleWorldOverheat(false, T_PEAK);
      const normTrough = sampleWorldOverheat(false, T_TROUGH);
      expect(normPeak.fx, 'negative control: world overheat reticle/ring pulses when RM=false').not.toBe(normTrough.fx);
      expect(normPeak.turretWorld, 'negative control: turret overheat halo/arc pulses when RM=false').not.toBe(normTrough.turretWorld);
      expect(normPeak.turretFx, 'negative control: turret overheat fx ring pulses when RM=false').not.toBe(normTrough.turretFx);
      expect(normPeak.reticleArcTris[0]!.color).not.toBe(normTrough.reticleArcTris[0]!.color);
    }

    // 2. Full-screen 4-edge red overheat alert border (L36883) + HUD overheat reticle over Boss warning banner (L37668)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.sim.phase = 'combat';
      s.sim.turret.overheated = true;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
      s.lastReticleValid = true;
      s.lastReticleX = WORLD_WIDTH / 2;
      s.lastReticleY = 250; // Inside Boss warning banner box (y=216..284)
      s.lastReticleColor = 0xef4444;

      const sampleHudOverheat = (rm: boolean, timeMs: number, withBanner: boolean) => {
        s.prefersReducedMotion = rm;
        s.visualTimeMs = timeMs;
        const warn = s.bossPresentation.getState().warning as unknown as {
          warningActive: boolean;
          bannerAlpha: number;
          bannerSlideOffsetY: number;
          warningIntensity: number;
          edgePulseAlpha: number;
        };
        warn.warningActive = withBanner;
        warn.bannerAlpha = withBanner ? 1 : 0;
        warn.bannerSlideOffsetY = 0;
        warn.warningIntensity = withBanner ? 0.8 : 0;
        warn.edgePulseAlpha = withBanner ? 0.2 : 0;

        s.hudGfx.clear();
        s.renderHud();
        expect(s.hudGfx.strokePathCalls).toBe(0);
        expect(s.hudGfx.nanCount).toBe(0);
        return {
          snap: serializeGraphics(s.hudGfx),
          borderRects: s.hudGfx.fillRects.filter(
            (r) => r.color === 0xf87171 || r.color === 0xef4444,
          ),
          hudReticleArcTris: s.hudGfx.triangles.filter(
            (t) => Math.abs(t.alpha - 0.98) < 1e-4 && t.y0 >= 200 && t.y0 <= 300,
          ),
        };
      };

      // 2A. Without Boss warning banner -> full-screen 4-edge vignette + 5px frame active
      const rmBorderPeak = sampleHudOverheat(true, T_PEAK, false);
      const rmBorderTrough = sampleHudOverheat(true, T_TROUGH, false);
      expect(rmBorderPeak.borderRects.length, 'overheat alert border rendered under RM').toBeGreaterThanOrEqual(8);
      expect(rmBorderPeak.snap, 'full-screen overheat alert border frozen under RM').toBe(rmBorderTrough.snap);

      const normBorderPeak = sampleHudOverheat(false, T_PEAK, false);
      const normBorderTrough = sampleHudOverheat(false, T_TROUGH, false);
      expect(
        normBorderPeak.snap,
        'negative control: full-screen overheat alert border pulses when RM=false',
      ).not.toBe(normBorderTrough.snap);

      // 2B. With Boss warning banner -> HUD overheat reticle cooldown arc active
      const rmRetPeak = sampleHudOverheat(true, T_PEAK, true);
      const rmRetTrough = sampleHudOverheat(true, T_TROUGH, true);
      expect(rmRetPeak.hudReticleArcTris.length, 'HUD overheat reticle arc rendered under RM').toBeGreaterThan(0);
      expect(rmRetPeak.hudReticleArcTris[0]!.color).toBe(0xef4444);
      expect(rmRetPeak.snap, 'HUD overheat reticle over Boss banner frozen under RM').toBe(rmRetTrough.snap);

      const normRetPeak = sampleHudOverheat(false, T_PEAK, true);
      const normRetTrough = sampleHudOverheat(false, T_TROUGH, true);
      expect(
        normRetPeak.hudReticleArcTris[0]!.color,
        'negative control: HUD overheat reticle arc pulses when RM=false',
      ).not.toBe(normRetTrough.hudReticleArcTris[0]!.color);
    }

    // 3. Turret arc (L35968/L36007) & bottom heat bar (L37252/L37279) heat_flare vent & surge previews
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.sim.phase = 'combat';
      s.sim.tide = 20;
      const flareBoss = makeBoss({
        id: 9220,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 27,
        telegraphTotalTicks: 54,
      });
      s.sim.ashers = [flareBoss];

      for (const posture of [
        { label: 'vent-deflect preview', ventReady: true, heat: 55 },
        { label: 'heat surge preview', ventReady: false, heat: 55 },
      ] as const) {
        s.sim.turret.overheated = false;
        s.sim.turret.shotsFired = 10;
        s.sim.turret.recoil = posture.ventReady ? 0 : 0.4;
        s.sim.turret.fireCooldown = posture.ventReady ? 0 : 10;
        s.sim.turret.ceaseFireTicks = posture.ventReady ? 12 : 0;
        s.sim.turret.heat = posture.heat;
        s.clearHeatFlareHudTagHold();

        const sampleTurretAndBar = (rm: boolean, timeMs: number) => {
          s.prefersReducedMotion = rm;
          s.visualTimeMs = timeMs;
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
          s.hudGfx.clear();
          s.renderHud();
          expect(s.worldGfx.strokePathCalls).toBe(0);
          expect(s.hudGfx.strokePathCalls).toBe(0);
          return {
            turret: serializeGraphics(s.worldGfx),
            hud: serializeGraphics(s.hudGfx),
          };
        };

        const rmPeak = sampleTurretAndBar(true, T_PEAK);
        const rmTrough = sampleTurretAndBar(true, T_TROUGH);
        expect(rmPeak.turret, `turret ${posture.label} frozen under RM`).toBe(rmTrough.turret);
        expect(rmPeak.hud, `bottom heat bar ${posture.label} frozen under RM`).toBe(rmTrough.hud);

        const normPeak = sampleTurretAndBar(false, T_PEAK);
        const normTrough = sampleTurretAndBar(false, T_TROUGH);
        expect(
          normPeak.turret,
          `negative control: turret ${posture.label} pulses when RM=false`,
        ).not.toBe(normTrough.turret);
        expect(
          normPeak.hud,
          `negative control: bottom heat bar ${posture.label} pulses when RM=false`,
        ).not.toBe(normTrough.hud);
      }
    }

    // 4. Boss core breathing pulse (L32837, L33275), Boss world telegraphs (L33818), & Shield Tethers (L30337, L30383, L30581, L30588)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.sim.phase = 'combat';

      const bossCases: ReadonlyArray<{ readonly label: string; readonly boss: Asher }> = [
        {
          label: 'Ironspine core',
          boss: makeBoss({
            id: 9231,
            kind: 'tidebringer-ironspine',
            tidebringerId: 'tidebringer-ironspine',
            formIndex: 2,
          }),
        },
        {
          label: 'Veilcaster core + ranged_barrage telegraph',
          boss: makeBoss({
            id: 9232,
            kind: 'tidebringer-veilcaster',
            tidebringerId: 'tidebringer-veilcaster',
            formIndex: 2,
            shield: 120,
            maxShield: 120,
            telegraphKind: 'ranged_barrage',
            telegraphTicksLeft: 24,
            telegraphTotalTicks: 60,
          }),
        },
        {
          label: 'Breachfang core + heat_flare telegraph',
          boss: makeBoss({
            id: 9233,
            kind: 'tidebringer-breachfang',
            tidebringerId: 'tidebringer-breachfang',
            formIndex: 2,
            telegraphKind: 'heat_flare',
            telegraphTicksLeft: 27,
            telegraphTotalTicks: 54,
          }),
        },
        {
          label: 'Ashencrown core + astral rings',
          boss: makeBoss({
            id: 9234,
            kind: 'tidebringer-ashencrown',
            tidebringerId: 'tidebringer-ashencrown',
            formIndex: 3,
          }),
        },
      ];

      for (const bc of bossCases) {
        // Choose two timestamps guaranteed to hit sin(+1) and sin(-1) after adding bc.boss.id
        const tBossPeak = (Math.PI * 0.5 - bc.boss.id) / 0.0115 + (Math.PI * 2 * 2000) / 0.0115;
        const tBossTrough = tBossPeak + Math.PI / 0.0115;
        s.sim.ashers = [bc.boss];

        const sampleBoss = (rm: boolean, timeMs: number) => {
          s.prefersReducedMotion = rm;
          s.visualTimeMs = timeMs;
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, bc.boss, bc.boss.x, bc.boss.y, 1, 'elite');
          expect(s.worldGfx.strokePathCalls).toBe(0);
          expect(s.worldGfx.nanCount).toBe(0);
          return serializeGraphics(s.worldGfx);
        };

        const rmA = sampleBoss(true, tBossPeak);
        const rmB = sampleBoss(true, tBossTrough);
        expect(rmA, `${bc.label} frozen under RM`).toBe(rmB);

        const normA = sampleBoss(false, tBossPeak);
        const normB = sampleBoss(false, tBossTrough);
        expect(normA, `negative control: ${bc.label} pulses when RM=false`).not.toBe(normB);
      }

      // Tether anchor halo (L30337) & Veilcaster ground tether beams (L30383, L30581, L30588)
      // Use Phase 1 with shieldTetherMaxLinks=2 & moving vy=24 so BOTH tether beams/nodes & ground stride execute under RM=false (R98-5)
      const tetherBoss = makeBoss({
        id: 9240,
        kind: 'tidebringer-veilcaster',
        tidebringerId: 'tidebringer-veilcaster',
        formIndex: 1,
        vy: 24,
        shield: 180,
        maxShield: 180,
        activeTetherCount: 1,
        shieldTetherMaxLinks: 2,
        shieldTetherReduction: 0.45,
        escortAuraRadius: 86,
      });
      const escort = makeTetherEscort(9241, tetherBoss.id, 190, 340);
      s.sim.ashers = [tetherBoss, escort];

      const tEscPeak = (Math.PI * 0.5 - escort.id) / 0.0115 + (Math.PI * 2 * 2000) / 0.0115;
      const tEscTrough = tEscPeak + Math.PI / 0.0115;

      const sampleHalo = (rm: boolean, timeMs: number) => {
        s.prefersReducedMotion = rm;
        s.visualTimeMs = timeMs;
        s.worldGfx.clear();
        s.drawTetherAnchorHalo(s.worldGfx, escort, escort.x, escort.y, true);
        expect(s.worldGfx.strokePathCalls).toBe(0);
        return serializeGraphics(s.worldGfx);
      };
      expect(sampleHalo(true, tEscPeak), 'tether anchor halo frozen under RM').toBe(
        sampleHalo(true, tEscTrough),
      );
      expect(
        sampleHalo(false, tEscPeak),
        'negative control: tether anchor halo pulses when RM=false',
      ).not.toBe(sampleHalo(false, tEscTrough));

      const sampleGround = (rm: boolean, timeMs: number) => {
        s.prefersReducedMotion = rm;
        s.visualTimeMs = timeMs;
        s.worldGfx.clear();
        s.drawBossGroundLayer(
          s.worldGfx,
          tetherBoss,
          tetherBoss.x,
          tetherBoss.y,
          true,
          1,
          0,
          0,
          [tetherBoss, escort],
        );
        expect(s.worldGfx.strokePathCalls).toBe(0);
        expect(s.worldGfx.nanCount).toBe(0);
        const nodeTri = s.worldGfx.triangles.find((t) => t.color === 0xe0f2fe);
        expect(nodeTri, `shield tether traveling node (0xe0f2fe) rendered at rm=${String(rm)}`).toBeDefined();
        return {
          snap: serializeGraphics(s.worldGfx),
          nodeAlpha: nodeTri!.alpha,
        };
      };
      const groundRmPeak = sampleGround(true, T_PEAK);
      const groundRmTrough = sampleGround(true, T_TROUGH);
      expect(groundRmPeak.snap, 'Boss ground layer + shield tether beams frozen under RM').toBe(
        groundRmTrough.snap,
      );
      expect(groundRmPeak.nodeAlpha, 'shield tether node alpha frozen under RM').toBe(
        groundRmTrough.nodeAlpha,
      );
      const groundNormPeak = sampleGround(false, T_PEAK);
      const groundNormTrough = sampleGround(false, T_TROUGH);
      expect(
        groundNormPeak.snap,
        'negative control: Boss ground layer + shield tether beams pulse when RM=false',
      ).not.toBe(groundNormTrough.snap);
      expect(
        groundNormPeak.nodeAlpha,
        'negative control: shield tether beam/node alpha pulses when RM=false (independent of stride)',
      ).not.toBeCloseTo(groundNormTrough.nodeAlpha, 4);
    }

    // Sanity anchor constants used
    expect(ROAD_LEFT).toBeLessThan(ROAD_RIGHT);
    expect(TOP_ENGAGE_Y).toBeLessThan(DEFENSE_LINE_Y);
    expect(TURRET_Y).toBeGreaterThan(DEFENSE_LINE_Y);
  });
});
