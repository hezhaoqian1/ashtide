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
  type Projectile,
  type SimState,
} from '../src/sim/index.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type BossDeathRoadBounds,
  type BossPresentationState,
} from '../src/render/index.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedFillStyleCall {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  drawCountAfter: number;
}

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

interface RecordedDrawOp {
  readonly order: number;
  readonly kind: 'rect' | 'tri' | 'fillPath' | 'strokePath' | 'strokeRect';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth?: number;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
}

const DARK_BACKING_HEXES = new Set<number>([0x0d1015, 0x11151d]);
const BOSS_BACKING_HEX = 0x0d1015;
const SCRAP_SHADOW_HEX = 0x06080c;

const { MockSceneBase, MockGraphics, MockCanvas2DGraphics } = vi.hoisted(() => {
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

  class MockCanvas2DGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public readonly fillRects: RecordedRect[] = [];
    public readonly drawOps: RecordedDrawOp[] = [];
    public readonly fillStyleCalls: RecordedFillStyleCall[] = [];
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public fillPathCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    protected orderCounter = 0;
    protected currentColor = 0;
    protected currentAlpha = 1;
    protected currentLineWidth = 1;
    protected currentLineColor = 0;
    protected currentLineAlpha = 1;
    private activeFillStyleRecord: RecordedFillStyleCall | null = null;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    protected checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) {
          this.nanCount += 1;
        }
      }
    }

    protected checkColorAlpha(color: number, alpha: number): void {
      this.checkFinite(color, alpha);
      if (!Number.isFinite(alpha) || alpha < -1e-6 || alpha > 1 + 1e-6) {
        this.outOfRangeAlphaCount += 1;
      }
    }

    protected markFillDraw(): void {
      if (this.activeFillStyleRecord !== null) {
        this.activeFillStyleRecord.drawCountAfter += 1;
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
      this.drawOps.length = 0;
      this.fillStyleCalls.length = 0;
      this.activeFillStyleRecord = null;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillPathCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      this.orderCounter = 0;
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkColorAlpha(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      const rec: RecordedFillStyleCall = {
        order: this.orderCounter++,
        color,
        alpha,
        drawCountAfter: 0,
      };
      this.fillStyleCalls.push(rec);
      this.activeFillStyleRecord = rec;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width);
      this.checkColorAlpha(color, alpha);
      this.currentLineWidth = width;
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.markFillDraw();
      const order = this.orderCounter++;
      this.fillRects.push({
        order,
        x,
        y,
        w,
        h,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      this.drawOps.push({
        order,
        kind: 'rect',
        color: this.currentColor,
        alpha: this.currentAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.strokeRectCalls += 1;
      this.drawOps.push({
        order: this.orderCounter++,
        kind: 'strokeRect',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        lineWidth: this.currentLineWidth,
        x,
        y,
        w,
        h,
      });
      return this;
    }

    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      this.markFillDraw();
      return this;
    }

    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }

    public arc(x: number, y: number, r: number, s: number, e: number): this {
      this.checkFinite(x, y, r, s, e);
      return this;
    }

    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.markFillDraw();
      return this;
    }

    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public beginPath(): this {
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      return this;
    }

    public closePath(): this {
      return this;
    }

    public fillPath(): this {
      this.fillPathCalls += 1;
      this.markFillDraw();
      this.drawOps.push({
        order: this.orderCounter++,
        kind: 'fillPath',
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      this.drawOps.push({
        order: this.orderCounter++,
        kind: 'strokePath',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        lineWidth: this.currentLineWidth,
      });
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

  class MockGraphics extends MockCanvas2DGraphics {
    public readonly triangles: RecordedTri[] = [];

    public override clear(): this {
      super.clear();
      this.triangles.length = 0;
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
      this.markFillDraw();
      const order = this.orderCounter++;
      this.triangles.push({
        order,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      this.drawOps.push({
        order,
        kind: 'tri',
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }
  }

  class MockImage {
    public destroyed = false;
    public constructor(_x: number, _y: number, _key: string) {}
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
    public setColorCalls = 0;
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
      this.setColorCalls += 1;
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
        rotation: 0,
        setBackgroundColor: (_c: string): void => {},
        setViewport: (_x: number, _y: number, _w: number, _h: number): void => {},
        setOrigin: (_x: number, _y?: number): void => {},
        setZoom: (_x: number, _y?: number): void => {},
        setScroll: (x: number, y: number): void => {
          this.cameras.main.scrollX = x;
          this.cameras.main.scrollY = y;
        },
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

  return { MockSceneBase, MockGraphics, MockCanvas2DGraphics };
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
type MockCanvas2DGraphicsInst = InstanceType<typeof MockCanvas2DGraphics>;

interface SmokePuffRecord {
  x: number;
  y: number;
  radius: number;
  alpha: number;
  sootColor: number;
  emberColor: number;
  emberAlpha: number;
  emberOffsetX: number;
  emberOffsetY: number;
}

interface ScrapPieceRecord {
  kind: 'armor_plate' | 'iron_spine' | 'slag_chunk' | 'gear_cog' | 'hot_rivet';
  x: number;
  y: number;
  z: number;
  angle: number;
  sizeW: number;
  sizeH: number;
  alpha: number;
  heatRatio: number;
  baseColor: number;
  rimColor: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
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
  aegisDischargeFlashMs: number;
  aegisDischargeFlashBright: boolean;
  bossLawSweepMs: number;
  bossLawSweepBright: boolean;
  bossLawSweepLawKind: 1 | 2 | 3;
  lastBossBarHpColorKey: number;
  bossBarHpLabel: { text: string; style: { color: string }; visible: boolean };
  bossLawBadgeLabel: { text: string; style: { color: string }; visible: boolean };
  bossPresentation: {
    getState: () => BossPresentationState;
  };
  bossDeathFx: {
    reset: () => void;
    triggerBossDeath: (
      x: number,
      y: number,
      visualRadius: number,
      roadBounds: BossDeathRoadBounds,
      seed?: number,
      a11y?: AccessibilitySettings,
    ) => void;
    update: (dtMs: number, accessibility?: AccessibilitySettings) => unknown;
    getActiveSmokeView: () => readonly SmokePuffRecord[];
    getActiveScrapView: () => readonly ScrapPieceRecord[];
  };
  worldGfx: MockGraphicsInst;
  fxGfx: MockGraphicsInst;
  hudGfx: MockGraphicsInst;
  renderInterp: { snap: (sim: SimState) => void };
  syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
  renderWorld: (renderAlpha?: number) => void;
  drawTurret: (
    g: MockGraphicsInst | MockCanvas2DGraphicsInst,
    fx: MockGraphicsInst | MockCanvas2DGraphicsInst,
    renderAngle: number,
    renderRecoil: number,
    expansionThrottledInv?: number,
    hasPriorWorldFxOverlay?: boolean,
  ) => boolean;
  drawBossHudAndWarning: (g: MockGraphicsInst | MockCanvas2DGraphicsInst) => void;
  drawBossScrapDebrisAndSmoke: (
    g: MockGraphicsInst | MockCanvas2DGraphicsInst,
    flashVisible: boolean,
  ) => void;
  spawnBlastBand: (
    leftX: number,
    rightX: number,
    startY: number,
    endY: number,
    lifeMs: number,
    bright?: boolean,
  ) => void;
  resetExpansionFxPools: () => void;
  resetTransientWorldFxPools: () => void;
  events: { emit: (event: string) => void };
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
  s.sim.maxHp = 100;
  s.sim.hp = 100;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.throttleTier = 0;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.breachFlashMs = 0;
  s.breachFlashTotalMs = 260;
  s.breachFlashPeakScale = 1;
  s.redlineEnterFlashMs = 9999;
  s.muzzleFlash.remainingMs = 0;
  s.aegisDischargeFlashMs = 0;
  s.aegisDischargeFlashBright = false;
  s.bossLawSweepMs = 0;
  s.bossLawSweepBright = false;
  s.bossLawSweepLawKind = 1;
  s.prefersReducedMotion = false;
  s.visualTimeMs = 143;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    reducedMotion: false,
  };
  s.resetExpansionFxPools();
  s.resetTransientWorldFxPools();
  s.bossDeathFx.reset();
  return { scene, s };
}

function makeCanvas2DGraphics(scene: AshtideScene): MockCanvas2DGraphicsInst {
  const textures = (
    scene as unknown as { textures: ConstructorParameters<typeof MockCanvas2DGraphics>[0] }
  ).textures;
  return new MockCanvas2DGraphics(textures);
}

function countDarkAfterBright(
  ops: ReadonlyArray<{ readonly color: number }>,
  darkHexes: ReadonlySet<number> = DARK_BACKING_HEXES,
): number {
  let seenBright = false;
  let count = 0;
  for (let i = 0; i < ops.length; i += 1) {
    if (darkHexes.has(ops[i]!.color)) {
      if (seenBright) count += 1;
    } else {
      seenBright = true;
    }
  }
  return count;
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex: number): number {
  return (
    0.2126 * srgbToLinear((hex >>> 16) & 0xff) +
    0.7152 * srgbToLinear((hex >>> 8) & 0xff) +
    0.0722 * srgbToLinear(hex & 0xff)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrastRatio(a: number, b: number): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function triRadiusFromTurret(t: RecordedTri): number {
  const cx = (t.x0 + t.x1 + t.x2) / 3;
  const cy = (t.y0 + t.y1 + t.y2) / 3;
  return Math.hypot(cx - TURRET_X, cy - TURRET_Y);
}

function makeAshencrown(formIndex: 1 | 2 | 3, overrides: Partial<Asher> = {}): Asher {
  return {
    id: 108001,
    kind: 'tidebringer-ashencrown',
    name: '终烬执潮者',
    archetype: 'warden',
    tidebringerId: 'tidebringer-ashencrown',
    isBoss: true,
    entranceComplete: true,
    formIndex,
    x: TURRET_X,
    y: 260,
    vx: 0,
    vy: 18,
    speed: 18,
    radius: 44,
    hp: 3600,
    maxHp: 5000,
    shield: 400,
    maxShield: 800,
    armor: 14,
    hardness: 0.78,
    contactDamage: 40,
    reward: 300,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeProjectileNearDefense(): Projectile {
  return {
    id: 108050,
    weaponId: 'ashrain',
    delivery: 'rapid_stream',
    x: TURRET_X,
    y: DEFENSE_LINE_Y - 12,
    prevX: TURRET_X,
    prevY: DEFENSE_LINE_Y,
    vx: 0,
    vy: -600,
    radius: 4,
    damage: 18,
    baseDamage: 18,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 30,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneInternals).events.emit('shutdown');
  }
});

describe('R108 — AshtideScene R106 Remaining 3 Closure Fixes', () => {
  describe('[R106-P1-2] drawTurret() hoists overheat & danger urgent dark backings onto fxGfx Pass-1 when hasPriorWorldFxOverlay === true', () => {
    it('hoists overheat 0x0d1015@0.88 backing onto fxGfx Pass-1 above breachFlash / projectiles / blastBands (0 duplicate on worldGfx, WCAG >= 3.0:1, retains depth-10 contract when calm)', () => {
      const { scene, s } = mountCleanScene();
      s.sim.turret.overheated = true;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;

      // 1. Live renderWorld with breachFlash (bright 0xfb923c / 0xef4444 strip at DEFENSE_LINE_Y=820 overlapping overheat ring top y=815)
      for (const flashOn of [false, true]) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1.0 : 0,
          reducedMotion: false,
        };
        s.breachFlashMs = 220;
        s.breachFlashTotalMs = 260;
        s.breachFlashPeakScale = 1.0;
        s.sim.projectiles = [];
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);

        expect(s.worldGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.worldGfx.nanCount + s.fxGfx.nanCount).toBe(0);

        const breachBrightRects = s.fxGfx.fillRects.filter(
          (r) =>
            (r.color === 0xfb923c || r.color === 0xf46060 || r.color === 0xef4444) &&
            Math.abs(r.y + r.h * 0.5 - DEFENSE_LINE_Y) <= 14,
        );
        expect(breachBrightRects.length, `flash=${flashOn}: breachFlash bright strip present on fxGfx`).toBeGreaterThan(0);
        const lastBreachOrder = Math.max(...breachBrightRects.map((r) => r.order));

        const fxOhBackTris = s.fxGfx.triangles.filter((t) => {
          const r = triRadiusFromTurret(t);
          return t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && r >= 36 && r <= 47;
        });
        const worldOhBackTris = s.worldGfx.triangles.filter((t) => {
          const r = triRadiusFromTurret(t);
          return t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && r >= 36 && r <= 47;
        });
        const fxOhFgTris = s.fxGfx.triangles.filter((t) => {
          const r = triRadiusFromTurret(t);
          return (t.color === 0xf47070 || t.color === 0xf87171) && r >= 36 && r <= 47;
        });

        expect(fxOhBackTris.length, `flash=${flashOn}: 40 overheat dark backing tris hoisted to fxGfx`).toBe(40);
        expect(worldOhBackTris.length, `flash=${flashOn}: 0 duplicate overheat backing tris on worldGfx`).toBe(0);
        expect(fxOhFgTris.length, `flash=${flashOn}: 40 overheat fg ring tris on fxGfx`).toBe(40);
        expect(
          Math.min(...fxOhBackTris.map((t) => t.order)),
          `flash=${flashOn}: hoisted overheat backing paints strictly AFTER breachFlash`,
        ).toBeGreaterThan(lastBreachOrder);
        expect(
          Math.max(...fxOhBackTris.map((t) => t.order)),
          `flash=${flashOn}: hoisted overheat backing paints strictly BEFORE overheat fg ring`,
        ).toBeLessThan(Math.min(...fxOhFgTris.map((t) => t.order)));

        // Quantitative WCAG proof over breachFlash 0xfb923c: dark backing restores >= 3.0:1 (vs 1.16:1 unbacked)
        const backedSurface = blendOverBg(BOSS_BACKING_HEX, 0.88, 0xfb923c);
        const fgSample = fxOhFgTris[0]!;
        const compositedFg = blendOverBg(fgSample.color, fgSample.alpha, backedSurface);
        expect(wcagContrastRatio(compositedFg, backedSurface)).toBeGreaterThanOrEqual(3.0);
      }

      // 2. Prior projectile & blastBand overlays also hoist overheat backing to fxGfx Pass-1
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.breachFlashMs = 0;
      s.sim.projectiles = [makeProjectileNearDefense()];
      s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y + 24, DEFENSE_LINE_Y - 80, 260, true);
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const projFxBack = s.fxGfx.triangles.filter(
        (t) => t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && triRadiusFromTurret(t) >= 36 && triRadiusFromTurret(t) <= 47,
      );
      const projWorldBack = s.worldGfx.triangles.filter(
        (t) => t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && triRadiusFromTurret(t) >= 36 && triRadiusFromTurret(t) <= 47,
      );
      expect(projFxBack.length).toBe(40);
      expect(projWorldBack.length).toBe(0);

      // 3. Direct drawTurret with hasPriorWorldFxOverlay=true vs false (WebGL + Canvas2D)
      s.sim.projectiles = [];
      s.resetTransientWorldFxPools();
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0, 1, true);
      expect(countDarkAfterBright(s.fxGfx.drawOps)).toBe(0);
      expect(
        s.fxGfx.triangles.filter(
          (t) => t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && triRadiusFromTurret(t) >= 36,
        ).length,
      ).toBe(40);
      expect(
        s.worldGfx.triangles.filter(
          (t) => t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && triRadiusFromTurret(t) >= 36,
        ).length,
      ).toBe(0);

      // Calm frame (hasPriorWorldFxOverlay=false): preserves depth-10 worldGfx deferral contract
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0, 1, false);
      expect(
        s.worldGfx.triangles.filter(
          (t) => t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && triRadiusFromTurret(t) >= 36,
        ).length,
      ).toBe(40);
      expect(
        s.fxGfx.triangles.filter(
          (t) => t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && triRadiusFromTurret(t) >= 36,
        ).length,
      ).toBe(0);

      // Canvas2D parity
      const c2dWorld = makeCanvas2DGraphics(scene);
      const c2dFx = makeCanvas2DGraphics(scene);
      s.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0, 1, true);
      expect(c2dWorld.nanCount + c2dFx.nanCount).toBe(0);
      expect(countDarkAfterBright(c2dFx.drawOps)).toBe(0);
      expect(c2dFx.drawOps.filter((o) => o.color === BOSS_BACKING_HEX).length).toBeGreaterThan(0);
    });

    it('hoists danger urgent 0x0d1015@0.88 backing onto fxGfx Pass-1 when hasPriorWorldFxOverlay === true while preserving Plan A Combo A/B/C, calm worldGfx contract, and isolated idle 96-tri #49 contract', () => {
      const { scene, s } = mountCleanScene();
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.throttleTier = 3;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.95;
      s.redlineEnterFlashMs = 80;

      // 1. Live renderWorld with breachFlash + danger >=90% + overdrive T3 + redlineEnter (shake off for exact center radius check)
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: false,
      };
      s.breachFlashMs = 220;
      s.breachFlashTotalMs = 260;
      s.breachFlashPeakScale = 1.0;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.worldGfx.strokePathCalls + s.fxGfx.strokePathCalls).toBe(0);
      expect(s.worldGfx.nanCount + s.fxGfx.nanCount).toBe(0);

      const breachOrders = s.fxGfx.fillRects
        .filter((r) => r.color === 0xfb923c && Math.abs(r.y + r.h * 0.5 - DEFENSE_LINE_Y) <= 6)
        .map((r) => r.order);
      expect(breachOrders.length).toBeGreaterThan(0);
      const lastBreachOrder = Math.max(...breachOrders);

      // Urgent ring sits at r = 39.2 + 0.5 * 2.2 = 40.3 (18 segs = 36 tris); redlineEnter sits at r ~ 37.4 (36 tris) -> 72 total 0x0d1015@0.88 tris on fxGfx
      const fxAllBacking088 = s.fxGfx.triangles.filter(
        (t) => t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4,
      );
      expect(fxAllBacking088.length, '36 redlineEnter + 36 hoisted danger urgent = 72 backing tris on fxGfx').toBe(72);
      const fxUrgentBackTris = fxAllBacking088.filter((t) => {
        const r = triRadiusFromTurret(t);
        return r >= 38.8 && r <= 42.8;
      });
      const worldUrgentBackTris = s.worldGfx.triangles.filter((t) => {
        const r = triRadiusFromTurret(t);
        return t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && r >= 38.8 && r <= 42.8;
      });
      const fxUrgentFgTris = s.fxGfx.triangles.filter((t) => {
        const r = triRadiusFromTurret(t);
        return (t.color === 0xf87171 || t.color === 0xf47070) && r >= 38.8 && r <= 42.8;
      });
      expect(fxUrgentBackTris.length, '36 danger urgent backing tris hoisted onto fxGfx Pass-1').toBe(36);
      expect(worldUrgentBackTris.length, '0 duplicate danger urgent backing tris on worldGfx').toBe(0);
      expect(fxUrgentFgTris.length, '36 danger urgent fg tris on fxGfx Pass-2').toBe(36);
      expect(Math.min(...fxUrgentBackTris.map((t) => t.order))).toBeGreaterThan(lastBreachOrder);
      expect(Math.max(...fxUrgentBackTris.map((t) => t.order))).toBeLessThan(
        Math.min(...fxUrgentFgTris.map((t) => t.order)),
      );

      // 2. Plan A Combo A (!muzzleFlash && #49) & Combo C (muzzleFlash && #49) with hasPriorWorldFxOverlay=true
      s.breachFlashMs = 0;
      s.muzzleFlash.remainingMs = 0;
      s.aegisDischargeFlashMs = 220;
      s.aegisDischargeFlashBright = true;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0, 1, true);
      expect(countDarkAfterBright(s.fxGfx.drawOps), 'Combo A with prior fx overlay: darkAfterBright === 0').toBe(0);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === BOSS_BACKING_HEX && triRadiusFromTurret(t) > 35).length,
      ).toBe(0);

      s.muzzleFlash = {
        x: TURRET_X,
        y: TURRET_Y - 34,
        angle: -Math.PI / 2,
        remainingMs: 52,
        totalMs: 52,
        inRedline: true,
        bright: true,
      };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0, 1, true);
      const muzzleCoreOrder = Math.max(
        ...s.fxGfx.triangles
          .filter((t) => t.color === 0xfde047 && (t.y0 + t.y1 + t.y2) / 3 < TURRET_Y - 25)
          .map((t) => t.order),
      );
      const aegisAfterMuzzle = s.fxGfx.triangles.filter(
        (t) => t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && t.order > muzzleCoreOrder,
      );
      expect(aegisAfterMuzzle.length, 'Combo C with prior fx overlay: exact 96 #49 dark backings after muzzle').toBe(96);
      const firstAegisOrder = Math.min(...aegisAfterMuzzle.map((t) => t.order));
      expect(countDarkAfterBright(s.fxGfx.drawOps.filter((o) => o.order < firstAegisOrder))).toBe(0);
      expect(countDarkAfterBright(s.fxGfx.drawOps.filter((o) => o.order >= firstAegisOrder))).toBe(0);

      // 3. Calm frame (hasPriorWorldFxOverlay=false): preserves depth-10 worldGfx deferral contract
      s.muzzleFlash.remainingMs = 0;
      s.aegisDischargeFlashMs = 0;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0, 1, false);
      expect(
        s.worldGfx.triangles.filter(
          (t) => t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && triRadiusFromTurret(t) > 35,
        ).length,
      ).toBe(36);
      expect(countDarkAfterBright(s.fxGfx.drawOps)).toBe(0);

      // 4. Isolated idle #49 turret 96-tri contract preserved
      s.sim.turret.heat = 0;
      s.sim.turret.throttleTier = 0;
      s.redlineEnterFlashMs = 9999;
      s.aegisDischargeFlashMs = 220;
      s.aegisDischargeFlashBright = true;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0, 1, false);
      expect(s.worldGfx.triangles.filter((t) => t.color === BOSS_BACKING_HEX).length).toBe(96);
      expect(s.fxGfx.triangles.length).toBe(96);

      // Canvas2D parity
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.95;
      s.sim.turret.throttleTier = 3;
      s.aegisDischargeFlashMs = 0;
      const c2dWorld = makeCanvas2DGraphics(scene);
      const c2dFx = makeCanvas2DGraphics(scene);
      s.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0, 1, true);
      expect(c2dWorld.nanCount + c2dFx.nanCount).toBe(0);
      expect(countDarkAfterBright(c2dFx.drawOps)).toBe(0);
    });
  });

  describe('[R106-P1-4] drawBossHudAndWarning() reducedMotion gates hudLabelFiStep, lawFi & bossLawSweepMs and routes sweep through lawFi', () => {
    it('gates hudLabelFiStep by !reducedMotion (prefersReducedMotion OR accessibility.reducedMotion) across Boss HP telegraph & stagger states with clean dirty-key updates', () => {
      const { s } = mountCleanScene();
      s.sim.tide = 20;

      const cases: ReadonlyArray<{
        readonly label: string;
        readonly stateCode: number;
        readonly steadyCss: string;
        readonly flashCss: string;
        readonly makeBoss: () => Asher;
      }> = [
        {
          label: 'lunge_surge (state 1)',
          stateCode: 1,
          steadyCss: '#e2b687',
          flashCss: '#fed7aa',
          makeBoss: () =>
            makeAshencrown(1, {
              telegraphKind: 'lunge_surge',
              telegraphTicksLeft: 30,
              telegraphTotalTicks: 60,
            }),
        },
        {
          label: 'ranged_barrage backfire shield (state 2)',
          stateCode: 2,
          steadyCss: '#8ec5df',
          flashCss: '#bae6fd',
          makeBoss: () =>
            makeAshencrown(1, {
              shield: 240,
              maxShield: 800,
              telegraphKind: 'ranged_barrage',
              telegraphTicksLeft: 28,
              telegraphTotalTicks: 60,
            }),
        },
        {
          label: 'ranged_barrage interruptible (state 3)',
          stateCode: 3,
          steadyCss: '#dbc26b',
          flashCss: '#fde68a',
          makeBoss: () =>
            makeAshencrown(1, {
              shield: 0,
              maxShield: 0,
              telegraphKind: 'ranged_barrage',
              telegraphTicksLeft: 28,
              telegraphTotalTicks: 60,
            }),
        },
        {
          label: 'heat_flare (state 4)',
          stateCode: 4,
          steadyCss: '#de9fa8',
          flashCss: '#fecdd3',
          makeBoss: () =>
            makeAshencrown(1, {
              telegraphKind: 'heat_flare',
              telegraphTicksLeft: 28,
              telegraphTotalTicks: 54,
            }),
        },
        {
          label: 'chargeInterruptStagger (state 5)',
          stateCode: 5,
          steadyCss: '#dec85e',
          flashCss: '#fef08a',
          makeBoss: () =>
            makeAshencrown(2, {
              chargeInterruptStaggerTicks: 30,
            }),
        },
      ];

      for (const tc of cases) {
        const boss = tc.makeBoss();
        s.sim.ashers = [boss];
        s.renderInterp.snap(s.sim);
        s.syncBossPresentationSnapshot(16.67, false);

        // Baseline RM=false, Flash=100% -> Flash-ON tint
        s.prefersReducedMotion = false;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        expect(s.bossBarHpLabel.style.color.toLowerCase(), `${tc.label}: baseline Flash-ON color`).toBe(tc.flashCss);
        expect(s.lastBossBarHpColorKey, `${tc.label}: baseline key`).toBe((tc.stateCode << 5) | 20);

        // Both RM pathways clamp hudLabelFiStep -> 0 and update dirty key immediately
        for (const rm of [
          { tag: 'prefersReducedMotion', prefers: true, a11y: false },
          { tag: 'accessibility.reducedMotion', prefers: false, a11y: true },
        ] as const) {
          s.prefersReducedMotion = rm.prefers;
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: rm.a11y };
          s.hudGfx.clear();
          s.drawBossHudAndWarning(s.hudGfx);
          expect(
            s.bossBarHpLabel.style.color.toLowerCase(),
            `${tc.label} (${rm.tag}): steady 0% color under reducedMotion`,
          ).toBe(tc.steadyCss);
          expect(
            s.lastBossBarHpColorKey,
            `${tc.label} (${rm.tag}): hpColorKey clamps fiStep to 0`,
          ).toBe((tc.stateCode << 5) | 0);
        }

        // Turning RM back off restores Flash-ON color cleanly
        s.prefersReducedMotion = false;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        expect(s.bossBarHpLabel.style.color.toLowerCase(), `${tc.label}: restores Flash-ON after RM off`).toBe(tc.flashCss);
      }
    });

    it('gates Live Law Badge lawFi, #07 Law 3 tint/text, and bossLawSweepMs under reducedMotion and routes sweepPeakAlpha/sweepColor through lawFi (fail-closed on NaN/+Infinity)', () => {
      const { s } = mountCleanScene();
      s.sim.tide = 20;
      const boss = makeAshencrown(3);
      s.sim.ashers = [boss];
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.overheated = false;
      s.sim.turret.heat = 14;
      s.sim.cardMods.coldBoreColdThreshold = 28; // #07 Law 3 hot window
      s.renderInterp.snap(s.sim);
      s.syncBossPresentationSnapshot(16.67, false);

      const findSweepRects = (rects: readonly RecordedRect[]) =>
        rects.filter(
          (r) =>
            r.y === 110 &&
            r.h === 18 &&
            r.x >= 56 - 1e-4 &&
            r.w > 0.5 &&
            r.w < 420,
        );
      const findLawEndCap = (rects: readonly RecordedRect[]) =>
        rects.find((r) => r.x === 52 && r.y === 109 && r.w === 4 && r.h === 20);

      // 1. RM=true under BOTH pathways suppresses moving bossLawSweep band and clamps #07 Law 3 trim/tint/text to steady 0%
      for (const rm of [
        { tag: 'prefersReducedMotion', prefers: true, a11y: false },
        { tag: 'accessibility.reducedMotion', prefers: false, a11y: true },
      ] as const) {
        s.prefersReducedMotion = rm.prefers;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: rm.a11y };
        s.bossLawSweepMs = 240;
        s.bossLawSweepBright = true;
        s.bossLawSweepLawKind = 1; // cross-law sweep
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);

        expect(s.hudGfx.strokePathCalls).toBe(0);
        expect(s.hudGfx.nanCount).toBe(0);
        expect(findSweepRects(s.hudGfx.fillRects), `${rm.tag}: 0 moving sweep bands`).toHaveLength(0);
        const cap = findLawEndCap(s.hudGfx.fillRects);
        expect(cap?.color, `${rm.tag}: steady Law 3 hot trim hex`).toBe(0xdcb93a);
        expect(cap?.alpha, `${rm.tag}: steady Law 3 hot trim alpha`).toBeCloseTo(0.9, 5);
        const hotFill = s.hudGfx.fillRects.find(
          (r) => r.x === 56 && r.y === 110 && r.w === 428 && r.h === 18,
        );
        expect(hotFill?.color).toBe(0xdcb93a);
        expect(hotFill?.alpha).toBeCloseTo(0.12, 5);
        expect(s.bossLawBadgeLabel.style.color.toLowerCase()).toBe('#dec85e');
        expect(s.bossLawBadgeLabel.text).toContain('[+50% 生效]');
      }

      // 2. Non-finite flashIntensity (NaN, +Infinity, -Infinity) fails closed via lawFi across cross-law sweepPeakAlpha & sweepColor
      s.prefersReducedMotion = false;
      boss.formIndex = 2; // active Law 2 while sweepKind=1 (cross-law branch)
      s.sim.turret.heat = 20;
      s.syncBossPresentationSnapshot(16.67, false);

      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
      s.bossLawSweepMs = 240;
      s.bossLawSweepBright = true;
      s.bossLawSweepLawKind = 1;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      const steadySweep = findSweepRects(s.hudGfx.fillRects)[0];
      expect(steadySweep).toBeDefined();
      expect(steadySweep!.color).toBe(0x5ea3cc);
      expect(steadySweep!.alpha).toBeCloseTo(0.16, 5);

      for (const badFi of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5] as const) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: badFi, reducedMotion: false };
        s.bossLawSweepMs = 240;
        s.bossLawSweepBright = true;
        s.bossLawSweepLawKind = 1;
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        expect(s.hudGfx.nanCount, `badFi=${badFi}: 0 NaN`).toBe(0);
        const sw = findSweepRects(s.hudGfx.fillRects)[0];
        expect(sw, `badFi=${badFi}: steady cross-law sweep present`).toBeDefined();
        expect(sw!.color, `badFi=${badFi}: cross-law sweep color fails closed to steady 0x5ea3cc`).toBe(0x5ea3cc);
        expect(sw!.alpha, `badFi=${badFi}: sweepPeakAlpha fails closed to steady 0.16`).toBeCloseTo(0.16, 5);
      }

      // 3. Monotonic luminance 0% <= 50% <= 100% for cross-law sweep when RM=false
      const sweepLums: number[] = [];
      for (const fi of [0, 0.5, 1.0] as const) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi, reducedMotion: false };
        s.bossLawSweepMs = 240;
        s.bossLawSweepBright = true;
        s.bossLawSweepLawKind = 1;
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        const sw = findSweepRects(s.hudGfx.fillRects)[0]!;
        sweepLums.push(relativeLuminance(blendOverBg(sw.color, sw.alpha, 0x0b0e14)));
      }
      expect(sweepLums[1]!).toBeGreaterThanOrEqual(sweepLums[0]! - 1e-6);
      expect(sweepLums[2]!).toBeGreaterThanOrEqual(sweepLums[1]! - 1e-6);
    });
  });

  describe('[R106-P2-2] drawBossScrapDebrisAndSmoke() enforces pool-level 2-Pass for smoke (soot -> ember) & scrap (0x06080c shadows -> molten bodies + #fde047 bright rims)', () => {
    it('emits ALL smoke soot before ALL smoke embers and ALL 0x06080c scrap ground shadows before ALL scrap bodies & rims (live bossDeathFx + overlapping synthetic stress, WebGL & Canvas2D, 0 strokePath, 0 orphan fillStyle)', () => {
      const { scene, s } = mountCleanScene();

      // 1. Live BossDeathFxController output across Flash-OFF 0%, 50%, 100%
      const roadBounds: BossDeathRoadBounds = {
        left: ROAD_LEFT,
        right: ROAD_RIGHT,
        top: TOP_ENGAGE_Y,
        bottom: DEFENSE_LINE_Y,
      };
      for (const tier of [
        { label: '0%', flashEnabled: false, flashIntensity: 0 },
        { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
        { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
      ] as const) {
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        s.accessibility = a11y;
        s.bossDeathFx.reset();
        s.bossDeathFx.triggerBossDeath(270, 360, 44, roadBounds, 10802, a11y);
        for (let step = 0; step < 12; step += 1) {
          s.bossDeathFx.update(32, a11y);
        }
        const smokeView = s.bossDeathFx.getActiveSmokeView();
        const scrapView = s.bossDeathFx.getActiveScrapView();
        expect(smokeView.length, `${tier.label}: >= 2 active smoke puffs`).toBeGreaterThanOrEqual(2);
        expect(scrapView.length, `${tier.label}: >= 2 active scrap pieces`).toBeGreaterThanOrEqual(2);

        const sootColors = new Set(smokeView.map((p) => p.sootColor));
        const emberColors = new Set(
          smokeView.filter((p) => p.emberAlpha > 0.02).map((p) => p.emberColor),
        );
        expect(emberColors.size, `${tier.label}: active smoke embers present`).toBeGreaterThan(0);

        // WebGL pass
        s.worldGfx.clear();
        s.drawBossScrapDebrisAndSmoke(s.worldGfx, tier.flashEnabled && tier.flashIntensity > 0);
        expect(s.worldGfx.strokePathCalls, `${tier.label} WebGL: 0 strokePath`).toBe(0);
        expect(s.worldGfx.nanCount, `${tier.label} WebGL: 0 NaN`).toBe(0);
        expect(
          s.worldGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
          `${tier.label} WebGL: 0 orphan fillStyle`,
        ).toBe(0);

        const shadowOps = s.worldGfx.drawOps.filter(
          (o) => o.kind === 'rect' && o.color === SCRAP_SHADOW_HEX,
        );
        expect(shadowOps.length, `${tier.label} WebGL: scrap shadows emitted`).toBeGreaterThanOrEqual(2);
        const firstShadowOrder = Math.min(...shadowOps.map((o) => o.order));
        const lastShadowOrder = Math.max(...shadowOps.map((o) => o.order));

        // Smoke partition sits strictly before first scrap shadow
        const smokeOps = s.worldGfx.drawOps.filter((o) => o.order < firstShadowOrder);
        const smokeSootOps = smokeOps.filter((o) => sootColors.has(o.color));
        const smokeEmberOps = smokeOps.filter((o) => emberColors.has(o.color));
        expect(smokeSootOps.length, `${tier.label} WebGL: soot ops > 0`).toBeGreaterThan(0);
        expect(smokeEmberOps.length, `${tier.label} WebGL: ember ops > 0`).toBeGreaterThan(0);
        expect(
          Math.max(...smokeSootOps.map((o) => o.order)),
          `${tier.label} WebGL: ALL smoke soot strictly BEFORE ALL smoke embers`,
        ).toBeLessThan(Math.min(...smokeEmberOps.map((o) => o.order)));

        // Scrap partition: ALL 0x06080c ground shadows strictly BEFORE ALL molten bodies & bright rims
        const scrapOps = s.worldGfx.drawOps.filter((o) => o.order >= firstShadowOrder);
        const scrapNonShadowOps = scrapOps.filter((o) => !(o.kind === 'rect' && o.color === SCRAP_SHADOW_HEX));
        expect(scrapNonShadowOps.length, `${tier.label} WebGL: scrap body/rim ops > 0`).toBeGreaterThan(0);
        expect(
          lastShadowOrder,
          `${tier.label} WebGL: ALL 0x06080c scrap ground shadows strictly BEFORE ALL scrap bodies & rims`,
        ).toBeLessThan(Math.min(...scrapNonShadowOps.map((o) => o.order)));
        expect(
          countDarkAfterBright(
            scrapOps.map((o) => ({ color: o.kind === 'rect' && o.color === SCRAP_SHADOW_HEX ? SCRAP_SHADOW_HEX : 0xffffff })),
            new Set([SCRAP_SHADOW_HEX]),
          ),
          `${tier.label} WebGL: shadowAfterScrapBody === 0`,
        ).toBe(0);

        // Canvas2D parity
        const c2d = makeCanvas2DGraphics(scene);
        s.drawBossScrapDebrisAndSmoke(c2d, tier.flashEnabled && tier.flashIntensity > 0);
        expect(c2d.nanCount, `${tier.label} Canvas2D: 0 NaN`).toBe(0);
        expect(
          c2d.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
          `${tier.label} Canvas2D: 0 orphan fillStyle`,
        ).toBe(0);
        const c2dShadows = c2d.drawOps.filter((o) => o.kind === 'rect' && o.color === SCRAP_SHADOW_HEX);
        expect(c2dShadows.length).toBeGreaterThanOrEqual(2);
        const c2dFirstShadow = Math.min(...c2dShadows.map((o) => o.order));
        const c2dLastShadow = Math.max(...c2dShadows.map((o) => o.order));
        const c2dSmoke = c2d.drawOps.filter((o) => o.order < c2dFirstShadow);
        const c2dSoot = c2dSmoke.filter((o) => sootColors.has(o.color));
        const c2dEmber = c2dSmoke.filter((o) => emberColors.has(o.color));
        expect(Math.max(...c2dSoot.map((o) => o.order))).toBeLessThan(Math.min(...c2dEmber.map((o) => o.order)));
        const c2dScrapNonShadow = c2d.drawOps.filter(
          (o) => o.order >= c2dFirstShadow && !(o.kind === 'rect' && o.color === SCRAP_SHADOW_HEX),
        );
        expect(c2dLastShadow).toBeLessThan(Math.min(...c2dScrapNonShadow.map((o) => o.order)));
      }

      // 2. Adversarial clipped + out-of-bounds + non-finite synthetic smoke & scrap batch: 0 orphan fillStyle, 0 NaN, 0 strokePath
      const syntheticSmoke: SmokePuffRecord[] = [
        { x: 270, y: 360, radius: 18, alpha: 0.72, sootColor: 0x1a1e26, emberColor: 0xf97316, emberAlpha: 0.65, emberOffsetX: 2, emberOffsetY: -2 },
        { x: ROAD_LEFT - 40, y: 360, radius: 12, alpha: 0.72, sootColor: 0x1a1e26, emberColor: 0xf97316, emberAlpha: 0.65, emberOffsetX: 0, emberOffsetY: 0 }, // fully outside highway clip
        { x: 274, y: 362, radius: 16, alpha: 0.68, sootColor: 0x20252f, emberColor: 0xfbbf24, emberAlpha: 0.6, emberOffsetX: -2, emberOffsetY: 1 },
        { x: Number.NaN, y: 360, radius: 16, alpha: 0.5, sootColor: 0x1a1e26, emberColor: 0xf97316, emberAlpha: 0.5, emberOffsetX: 0, emberOffsetY: 0 },
      ];
      const syntheticScrap: ScrapPieceRecord[] = [
        { kind: 'armor_plate', x: 270, y: 360, z: 4, angle: 0.4, sizeW: 16, sizeH: 10, alpha: 0.95, heatRatio: 0.9, baseColor: 0x4b5563, rimColor: 0xf97316 },
        { kind: 'iron_spine', x: ROAD_LEFT - 30, y: 360, z: 0, angle: 0.7, sizeW: 14, sizeH: 8, alpha: 0.95, heatRatio: 0.9, baseColor: 0x4b5563, rimColor: 0xf97316 }, // fully outside clip
        { kind: 'gear_cog', x: 272, y: 361, z: 2, angle: 1.1, sizeW: 14, sizeH: 14, alpha: 0.95, heatRatio: 0.9, baseColor: 0x4b5563, rimColor: 0xf97316 },
        { kind: 'iron_spine', x: 271, y: 362, z: 3, angle: 0.2, sizeW: 16, sizeH: 10, alpha: 0.95, heatRatio: 0.9, baseColor: 0x4b5563, rimColor: 0xf97316 },
        { kind: 'armor_plate', x: ROAD_LEFT - 4, y: TOP_ENGAGE_Y - 4, z: 0, angle: Math.PI / 4, sizeW: 12, sizeH: 12, alpha: 0.95, heatRatio: 0.9, baseColor: 0x4b5563, rimColor: 0xf97316 }, // corner-clipped rotated
        { kind: 'slag_chunk', x: Number.NaN, y: 360, z: 0, angle: 0, sizeW: 10, sizeH: 10, alpha: 0.95, heatRatio: 0.9, baseColor: 0x4b5563, rimColor: 0xf97316 },
      ];

      vi.spyOn(s.bossDeathFx, 'getActiveSmokeView').mockReturnValue(syntheticSmoke);
      vi.spyOn(s.bossDeathFx, 'getActiveScrapView').mockReturnValue(syntheticScrap);

      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.worldGfx.clear();
      s.drawBossScrapDebrisAndSmoke(s.worldGfx, true);
      expect(s.worldGfx.strokePathCalls).toBe(0);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.worldGfx.outOfRangeAlphaCount).toBe(0);
      expect(
        s.worldGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
        'clipped & non-finite synthetic batch emits 0 orphan fillStyle on WebGL',
      ).toBe(0);

      const synShadows = s.worldGfx.drawOps.filter((o) => o.kind === 'rect' && o.color === SCRAP_SHADOW_HEX);
      const synFirstShadow = Math.min(...synShadows.map((o) => o.order));
      const synLastShadow = Math.max(...synShadows.map((o) => o.order));
      const synSmoke = s.worldGfx.drawOps.filter((o) => o.order < synFirstShadow);
      const synSoot = synSmoke.filter((o) => o.color === 0x1a1e26 || o.color === 0x20252f);
      const synEmber = synSmoke.filter((o) => o.color === 0xf97316 || o.color === 0xfbbf24);
      expect(Math.max(...synSoot.map((o) => o.order))).toBeLessThan(Math.min(...synEmber.map((o) => o.order)));
      const synBodies = s.worldGfx.drawOps.filter(
        (o) => o.order >= synFirstShadow && !(o.kind === 'rect' && o.color === SCRAP_SHADOW_HEX),
      );
      expect(synLastShadow).toBeLessThan(Math.min(...synBodies.map((o) => o.order)));
    });
  });
});
