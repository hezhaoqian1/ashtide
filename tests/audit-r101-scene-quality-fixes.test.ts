import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type ClimaxFlashAccessibility,
  type ClimaxVictoryOutroSnapshot,
} from '../src/render/index.ts';
import type { BossPresentationState } from '../src/render/bossPresentation.ts';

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

interface CameraScrollRecord {
  readonly x: number;
  readonly y: number;
}

const DARK_BACKING_COLORS = new Set<number>([0x0d1015, 0x11151d]);
const BOSS_BACKING_HEX = 0x0d1015;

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
    public arcCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    public invalidColorCount = 0;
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
      if (!Number.isFinite(color) || color < 0 || color > 0xffffff) {
        this.invalidColorCount += 1;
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
      this.arcCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      this.invalidColorCount = 0;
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
      this.arcCalls += 1;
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
    public readonly cameraScrollCalls: CameraScrollRecord[] = [];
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
          this.cameraScrollCalls.push({ x, y });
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

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  pointerDownLeft: boolean;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  redlineEnterFlashMs: number;
  overheatMisfireTwitchMs: number;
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
  climaxVictoryTriggeredThisRun: boolean;
  settlementRollMs: number;
  endCooldownMs: number;
  cameraScrollCalls: CameraScrollRecord[];
  cameras: {
    main: {
      scrollX: number;
      scrollY: number;
      rotation: number;
      setScroll: (x: number, y: number) => void;
    };
  };
  cameraShake: {
    trigger: (kind: string, dirAngleRad?: number) => number;
    sample: (
      dtMs: number,
      suspended?: boolean,
      out?: { x: number; y: number },
    ) => { x: number; y: number };
    reset: () => void;
    getActivePulseCount: () => number;
  };
  ashlingShatterPool: {
    triggerShieldShatter: (x: number, y: number, radius: number, variant?: string) => void;
    reset: () => void;
  };
  climaxVictoryOutro: {
    start: (isClimax: boolean, a11y: ClimaxFlashAccessibility) => void;
    update: (dtMs: number, a11y: ClimaxFlashAccessibility) => ClimaxVictoryOutroSnapshot;
    skipToSettlement: () => void;
    getSnapshot: () => ClimaxVictoryOutroSnapshot;
  };
  bossPresentation: {
    getState: () => BossPresentationState;
  };
  hitFlashController: {
    reset: () => void;
    trigger: (targetKey: string, hardness: number, armorMitigated: boolean) => number;
  };
  bossDeathFx: {
    reset: () => void;
    triggerBossDeath: (
      x: number,
      y: number,
      visualRadius: number,
      roadBounds: { left: number; right: number; top: number; bottom: number },
      seed?: number,
    ) => void;
    update: (dtMs: number, accessibility?: AccessibilitySettings) => unknown;
  };
  worldGfx: MockGraphicsInst;
  fxGfx: MockGraphicsInst;
  hudGfx: MockGraphicsInst;
  overlayGfx: MockGraphicsInst;
  applyCameraShake: (dtMs: number, suspended: boolean) => void;
  renderWorld: (renderAlpha?: number) => void;
  renderHud: () => void;
  renderOverlays: () => void;
  drawAsher: (
    g: MockGraphicsInst | MockCanvas2DGraphicsInst,
    asher: Asher,
    renderX: number,
    renderY: number,
    activeCount?: number,
    lodTier?: 'elite' | 'standard' | 'swarm_lod',
  ) => void;
  drawTurret: (
    g: MockGraphicsInst | MockCanvas2DGraphicsInst,
    fx: MockGraphicsInst | MockCanvas2DGraphicsInst,
    renderAngle: number,
    renderRecoil: number,
    expansionThrottledInv?: number,
    hasPriorWorldFxOverlay?: boolean,
  ) => boolean;
  spawnBlastBand: (
    leftX: number,
    rightX: number,
    startY: number,
    endY: number,
    lifeMs: number,
    bright?: boolean,
  ) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  resetExpansionFxPools: () => void;
  resetTransientWorldFxPools: () => void;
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
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.pointerDownLeft = false;
  s.breachFlashMs = 0;
  s.redlineEnterFlashMs = 9999;
  s.overheatMisfireTwitchMs = 0;
  s.muzzleFlash.remainingMs = 0;
  s.aegisDischargeFlashMs = 0;
  s.aegisDischargeFlashBright = false;
  s.prefersReducedMotion = false;
  s.resetExpansionFxPools();
  s.resetTransientWorldFxPools();
  s.ashlingShatterPool.reset();
  s.cameraScrollCalls.length = 0;
  return { scene, s };
}

function makeCanvas2DGraphics(scene: AshtideScene): MockCanvas2DGraphicsInst {
  const textures = (
    scene as unknown as { textures: ConstructorParameters<typeof MockCanvas2DGraphics>[0] }
  ).textures;
  return new MockCanvas2DGraphics(textures);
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

function countDarkAfterBright(ops: readonly RecordedDrawOp[]): number {
  let seenBright = false;
  let darkAfterBright = 0;
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (DARK_BACKING_COLORS.has(op.color)) {
      if (seenBright) {
        darkAfterBright += 1;
      }
    } else {
      seenBright = true;
    }
  }
  return darkAfterBright;
}

function findConsecutiveDuplicateFillStyles(
  calls: readonly RecordedFillStyleCall[],
): Array<{ readonly prev: RecordedFillStyleCall; readonly curr: RecordedFillStyleCall }> {
  const dups: Array<{ readonly prev: RecordedFillStyleCall; readonly curr: RecordedFillStyleCall }> = [];
  for (let i = 1; i < calls.length; i += 1) {
    const prev = calls[i - 1]!;
    const curr = calls[i]!;
    if (prev.color === curr.color && Math.abs(prev.alpha - curr.alpha) <= 1e-9) {
      dups.push({ prev, curr });
    }
  }
  return dups;
}

function makeHeatFlareBoss(): Asher {
  return {
    id: 9101,
    kind: 'breachfang',
    name: '裂锋吞灰者',
    archetype: 'warden',
    x: 270,
    y: 360,
    vx: 0,
    vy: 0,
    radius: 36,
    hp: 1300,
    maxHp: 2100,
    shield: 0,
    maxShield: 0,
    armor: 6,
    hardness: 0.42,
    speed: 24,
    contactDamage: 25,
    reward: 200,
    isBoss: true,
    formIndex: 2,
    hitFlashMs: 0,
    entranceComplete: true,
    tidebringerId: 'tidebringer-breachfang',
    telegraphKind: 'heat_flare',
    telegraphTicksLeft: 30,
    telegraphTotalTicks: 54,
  };
}

function makeEnragedGrunt(y: number): Asher {
  return {
    id: 9201,
    kind: 'grunt',
    name: '灰噬者',
    archetype: 'crawler',
    x: 270,
    y,
    vx: 0,
    vy: 60,
    radius: 14,
    hp: 80,
    maxHp: 80,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 60,
    contactDamage: 6,
    reward: 4,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    enraged: true,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

describe('R100/R101/R114-3 AshtideScene Scene Quality Fixes', () => {
  describe('[Item 1 · R100-P1-3] applyCameraShake() non-finite fail-closed', () => {
    it('fails closed to exact (0, 0) on NaN, +Infinity, -Infinity, 0, and -0.5 shakeIntensity, clamps > 1 to 1.0, and guards non-finite sampled offsets', () => {
      const { s } = mountCleanScene();
      s.sim.phase = 'combat';
      s.prefersReducedMotion = false;

      // Positive control: valid shakeIntensity = 1.0 produces finite non-zero camera scroll
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1.0 };
      s.cameraShake.reset();
      s.cameraShake.trigger('turret_hit', -Math.PI / 2);
      s.applyCameraShake(16, false);
      const fullX = s.cameras.main.scrollX;
      const fullY = s.cameras.main.scrollY;
      expect(Number.isFinite(fullX) && Number.isFinite(fullY)).toBe(true);
      expect(Math.hypot(fullX, fullY), 'positive control shakeIntensity=1 produces non-zero scroll').toBeGreaterThan(0.5);

      // Proportional scaling control at 0.5
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 0.5 };
      s.cameraShake.reset();
      s.cameraShake.trigger('turret_hit', -Math.PI / 2);
      s.applyCameraShake(16, false);
      expect(s.cameras.main.scrollX).toBeCloseTo(fullX * 0.5, 5);
      expect(s.cameras.main.scrollY).toBeCloseTo(fullY * 0.5, 5);

      // Finite > 1 clamping control (must clamp to 1.0x, never amplify beyond 1.0x)
      for (const highFinite of [1.5, 3.0] as const) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: highFinite };
        s.cameraShake.reset();
        s.cameraShake.trigger('turret_hit', -Math.PI / 2);
        s.applyCameraShake(16, false);
        expect(s.cameras.main.scrollX, `shakeIntensity=${highFinite} clamps scrollX to 1.0x`).toBeCloseTo(fullX, 5);
        expect(s.cameras.main.scrollY, `shakeIntensity=${highFinite} clamps scrollY to 1.0x`).toBeCloseTo(fullY, 5);
      }

      // Non-finite and non-positive shakeIntensity MUST fail closed to exact +0 scroll and reset cameraShake
      for (const badIntensity of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        0,
        -0.5,
      ] as const) {
        s.cameras.main.setScroll(9.5, -7.25);
        s.cameraShake.reset();
        s.cameraShake.trigger('turret_hit', -Math.PI / 2);
        expect(s.cameraShake.getActivePulseCount()).toBeGreaterThan(0);

        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          shakeEnabled: true,
          shakeIntensity: badIntensity,
          reducedMotion: false,
        };
        s.applyCameraShake(16, false);

        expect(
          Object.is(s.cameras.main.scrollX, 0),
          `shakeIntensity=${String(badIntensity)} must fail closed scrollX to exact +0 (got ${String(s.cameras.main.scrollX)})`,
        ).toBe(true);
        expect(
          Object.is(s.cameras.main.scrollY, 0),
          `shakeIntensity=${String(badIntensity)} must fail closed scrollY to exact +0 (got ${String(s.cameras.main.scrollY)})`,
        ).toBe(true);
        expect(s.cameras.main.rotation).toBe(0);
        expect(
          s.cameraShake.getActivePulseCount(),
          `shakeIntensity=${String(badIntensity)} must reset active shake pulses`,
        ).toBe(0);
      }

      // Non-finite sampled offset (e.g. NaN / ±Infinity) MUST also fail closed to exact +0 without polluting camera
      const origSample = s.cameraShake.sample.bind(s.cameraShake);
      const badOffsets: ReadonlyArray<{ readonly label: string; readonly x: number; readonly y: number }> = [
        { label: 'NaN/NaN', x: Number.NaN, y: Number.NaN },
        { label: '+Inf/-Inf', x: Number.POSITIVE_INFINITY, y: Number.NEGATIVE_INFINITY },
        { label: 'finite/+Inf', x: 3.5, y: Number.POSITIVE_INFINITY },
      ];
      try {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1.0 };
        for (const bad of badOffsets) {
          s.cameras.main.setScroll(4.2, -3.1);
          s.cameraShake.sample = (_dtMs, _suspended, out) => {
            if (out !== undefined) {
              out.x = bad.x;
              out.y = bad.y;
              return out;
            }
            return { x: bad.x, y: bad.y };
          };
          s.applyCameraShake(16, false);
          expect(
            Number.isFinite(s.cameras.main.scrollX) && Number.isFinite(s.cameras.main.scrollY),
            `sampled offset ${bad.label} must produce finite camera scroll`,
          ).toBe(true);
          if (!Number.isFinite(bad.x)) {
            expect(Object.is(s.cameras.main.scrollX, 0), `${bad.label} non-finite x -> +0`).toBe(true);
          }
          if (!Number.isFinite(bad.y)) {
            expect(Object.is(s.cameras.main.scrollY, 0), `${bad.label} non-finite y -> +0`).toBe(true);
          }
          expect(s.cameras.main.rotation).toBe(0);
        }
      } finally {
        s.cameraShake.sample = origSample;
      }
    });
  });

  describe('[Item 2 · R100-P1-3] renderWorld() + drawTurret() flashIntensity non-finite fail-closed', () => {
    it('fails closed to exact Flash-OFF parity on NaN, +Infinity, -Infinity, and -0.5 across breachFlash, sightline, aimPreview, burnZones, blastBands, ashlingShatterPool, and drawTurretBarrelProfile (pierce_slug), and clamps finite > 1 to 1.0', () => {
      const { s } = mountCleanScene();
      const origSpec = s.sim.turret.spec;
      const pierceSpec = { ...origSpec, delivery: 'pierce_slug' as const };

      const setupRichFrame = (turretDeliveryMode: 'rapid_stream' | 'pierce_slug'): void => {
        s.sim.phase = 'combat';
        s.sim.turret.spec = turretDeliveryMode === 'pierce_slug' ? pierceSpec : origSpec;
        s.sim.turret.overheated = false;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
        s.sim.turret.inRedlineZone = true;
        s.sim.turret.throttleTier = 2;
        s.sim.turret.aimAngle = -Math.PI / 2 + 0.35;
        if (s.sim.expansionMods) {
          s.sim.expansionMods.guardrailMaxWallBounces = 1;
        }
        s.pointerDownLeft = true;
        s.visualTimeMs = 150;
        s.breachFlashMs = 150;
        s.breachFlashTotalMs = 190;
        s.breachFlashPeakScale = 1;
        s.overheatMisfireTwitchMs = 60;
        s.sim.burnZones = [
          {
            id: 1,
            x: 270,
            y: 420,
            radius: 48,
            dps: 20,
            remainingTicks: 180,
            maxTicks: 240,
          },
        ];
        s.resetTransientWorldFxPools();
        s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, 260, DEFENSE_LINE_Y, 340, true);
        s.ashlingShatterPool.reset();
        s.ashlingShatterPool.triggerShieldShatter(270, 340, 26, 'shield');
        s.muzzleFlash = {
          x: TURRET_X,
          y: TURRET_Y - 34,
          angle: -Math.PI / 2,
          remainingMs: 48,
          totalMs: 52,
          inRedline: true,
          bright: true,
        };
        s.aegisDischargeFlashMs = 200;
        s.aegisDischargeFlashBright = true;
        // [R2 red-team coverage] Populate live hit-flashed grunt + live Boss (corePulse) + active bossDeathFx scrap debris
        const flashedGrunt = makeEnragedGrunt(360);
        const liveBoss = makeHeatFlareBoss();
        liveBoss.y = 260;
        s.sim.ashers = [flashedGrunt, liveBoss];
        s.hitFlashController.reset();
        s.hitFlashController.trigger(String(flashedGrunt.id), 0.2, false);
        s.bossDeathFx.reset();
        s.bossDeathFx.triggerBossDeath(
          270,
          320,
          44,
          { left: ROAD_LEFT, right: ROAD_RIGHT, top: 80, bottom: DEFENSE_LINE_Y },
          7,
        );
        s.bossDeathFx.update(32, DEFAULT_ACCESSIBILITY);
      };

      for (const mode of ['rapid_stream', 'pierce_slug'] as const) {
        setupRichFrame(mode);

        // Baseline: Flash-OFF (flashEnabled: false, flashIntensity: 0, shakeEnabled: false, shakeIntensity: 0)
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: false,
          flashIntensity: 0,
          shakeEnabled: false,
          shakeIntensity: 0,
        };
        s.renderWorld(1);
        expect(s.worldGfx.nanCount, `${mode} baseline worldGfx nanCount`).toBe(0);
        expect(s.fxGfx.nanCount, `${mode} baseline fxGfx nanCount`).toBe(0);
        const offWorldSnap = serializeGraphics(s.worldGfx);
        const offFxSnap = serializeGraphics(s.fxGfx);

        // Positive control: Flash-ON 100% must differ from Flash-OFF (breach red wash 0xef4444 present)
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1.0,
          shakeEnabled: false,
          shakeIntensity: 0,
        };
        s.renderWorld(1);
        expect(s.worldGfx.nanCount, `${mode} 100% worldGfx nanCount`).toBe(0);
        expect(s.fxGfx.nanCount, `${mode} 100% fxGfx nanCount`).toBe(0);
        expect(s.worldGfx.outOfRangeAlphaCount, `${mode} 100% worldGfx alpha range`).toBe(0);
        expect(s.fxGfx.outOfRangeAlphaCount, `${mode} 100% fxGfx alpha range`).toBe(0);
        const on100WorldSnap = serializeGraphics(s.worldGfx);
        const on100FxSnap = serializeGraphics(s.fxGfx);
        expect(on100FxSnap, `${mode} Flash-ON 100% differs from Flash-OFF`).not.toBe(offFxSnap);
        expect(
          s.fxGfx.fillRects.some((r) => r.color === 0xef4444 && r.alpha > 0.1),
          `${mode} Flash-ON 100% emits breach red wash`,
        ).toBe(true);

        // Non-finite and non-positive values MUST fail closed to exact Flash-OFF parity with zero NaN / out-of-range alpha
        for (const badFi of [
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          -0.5,
          0,
        ] as const) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: badFi,
            shakeEnabled: true,
            shakeIntensity: badFi,
          };
          s.renderWorld(1);
          expect(s.worldGfx.nanCount, `${mode} flashIntensity=${String(badFi)} worldGfx nanCount`).toBe(0);
          expect(s.fxGfx.nanCount, `${mode} flashIntensity=${String(badFi)} fxGfx nanCount`).toBe(0);
          expect(
            s.worldGfx.outOfRangeAlphaCount,
            `${mode} flashIntensity=${String(badFi)} worldGfx alpha in [0,1]`,
          ).toBe(0);
          expect(
            s.fxGfx.outOfRangeAlphaCount,
            `${mode} flashIntensity=${String(badFi)} fxGfx alpha in [0,1]`,
          ).toBe(0);
          expect(
            s.worldGfx.invalidColorCount + s.fxGfx.invalidColorCount,
            `${mode} flashIntensity=${String(badFi)} valid 24-bit colors`,
          ).toBe(0);
          expect(
            s.fxGfx.fillRects.some((r) => r.color === 0xef4444),
            `${mode} flashIntensity=${String(badFi)} must NOT bypass flashVisible gate into breach red wash`,
          ).toBe(false);
          expect(
            serializeGraphics(s.worldGfx),
            `${mode} flashIntensity=${String(badFi)} worldGfx must match exact Flash-OFF baseline`,
          ).toBe(offWorldSnap);
          expect(
            serializeGraphics(s.fxGfx),
            `${mode} flashIntensity=${String(badFi)} fxGfx must match exact Flash-OFF baseline`,
          ).toBe(offFxSnap);
        }

        // Finite > 1 (e.g. 2.5) MUST clamp cleanly to exact 1.0 parity (covering drawTurretBarrelProfile L38187 too)
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 2.5,
          shakeEnabled: false,
          shakeIntensity: 0,
        };
        s.renderWorld(1);
        expect(s.worldGfx.nanCount, `${mode} flashIntensity=2.5 worldGfx nanCount`).toBe(0);
        expect(s.fxGfx.nanCount, `${mode} flashIntensity=2.5 fxGfx nanCount`).toBe(0);
        expect(s.worldGfx.outOfRangeAlphaCount, `${mode} flashIntensity=2.5 worldGfx alpha range`).toBe(0);
        expect(s.fxGfx.outOfRangeAlphaCount, `${mode} flashIntensity=2.5 fxGfx alpha range`).toBe(0);
        expect(
          serializeGraphics(s.worldGfx),
          `${mode} flashIntensity=2.5 worldGfx must clamp identically to 1.0`,
        ).toBe(on100WorldSnap);
        expect(
          serializeGraphics(s.fxGfx),
          `${mode} flashIntensity=2.5 fxGfx must clamp identically to 1.0`,
        ).toBe(on100FxSnap);
      }

      s.sim.turret.spec = origSpec;
    });
  });

  describe('[Item 3 · R100-P1-2] Bottom heat bar heat_flare vent-deflect preview strict 2-Pass', () => {
    it('paints BOTH dark backing rects (vent bar + tick) strictly BEFORE BOTH bright cyan preview rects (darkAfterBright === 0, 0 strokePath, 0 duplicate fillStyle)', () => {
      const { s } = mountCleanScene();
      s.sim.phase = 'combat';
      s.sim.tide = 15;
      s.sim.ashers = [makeHeatFlareBoss()];
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.overheated = false;
      s.sim.turret.shotsFired = 6;
      s.sim.turret.heat = 84;
      s.sim.turret.recoil = 0;
      s.sim.turret.fireCooldown = 0;
      s.visualTimeMs = 150;

      for (const tier of [
        { label: 'Flash-OFF 0%', flashEnabled: false, flashIntensity: 0 },
        { label: 'Flash-ON 100%', flashEnabled: true, flashIntensity: 1.0 },
      ] as const) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        s.hudGfx.clear();
        s.renderHud();

        expect(s.hudGfx.strokePathCalls, `${tier.label} zero strokePath`).toBe(0);
        expect(s.hudGfx.fillPathCalls, `${tier.label} zero fillPath`).toBe(0);
        expect(s.hudGfx.strokeRectCalls, `${tier.label} zero strokeRect`).toBe(0);
        expect(s.hudGfx.nanCount, `${tier.label} zero NaN`).toBe(0);

        // Locate the 4 heat_flare vent-deflect preview rects on the bottom heat bar (y=939, h=5):
        // - Dark bar backing: BOSS_BACKING_HEX, y=938, h=7
        // - Dark tick backing: BOSS_BACKING_HEX, y=936, w=4, h=11
        // - Bright cyan vent bar: y=939, h=5
        // - Bright cyan tick: y=936.5, w=2, h=10
        const darkBackings = s.hudGfx.fillRects.filter(
          (r) =>
            r.color === BOSS_BACKING_HEX &&
            Math.abs(r.alpha - 0.92) < 1e-4 &&
            r.y >= 935 &&
            r.y <= 940 &&
            r.x >= 14 &&
            r.x <= 230,
        );
        expect(darkBackings.length, `${tier.label} exact 2 dark backing rects (bar + tick)`).toBe(2);

        const brightCyanPreview = s.hudGfx.fillRects.filter(
          (r) =>
            r.color !== BOSS_BACKING_HEX &&
            (r.color & 0xff) >= 200 &&
            ((r.color >>> 8) & 0xff) >= 160 &&
            r.y >= 936 &&
            r.y <= 940 &&
            r.x >= 14 &&
            r.x <= 230 &&
            (Math.abs(r.h - 5) < 0.01 || (Math.abs(r.w - 2) < 0.01 && Math.abs(r.h - 10) < 0.01)),
        );
        expect(
          brightCyanPreview.length,
          `${tier.label} exact 2 bright cyan preview rects (vent bar + tick)`,
        ).toBe(2);

        // Combine preview ops in draw order and verify strict 2-Pass (darkAfterBright === 0)
        const previewOps: RecordedDrawOp[] = [...darkBackings, ...brightCyanPreview]
          .sort((a, b) => a.order - b.order)
          .map((r) => ({
            order: r.order,
            kind: 'rect',
            color: r.color,
            alpha: r.alpha,
            x: r.x,
            y: r.y,
            w: r.w,
            h: r.h,
          }));
        expect(
          countDarkAfterBright(previewOps),
          `${tier.label} bottom heat bar heat_flare preview darkAfterBright === 0`,
        ).toBe(0);
        expect(
          Math.max(...darkBackings.map((r) => r.order)),
          `${tier.label} all dark backings strictly before all bright cyan preview rects`,
        ).toBeLessThan(Math.min(...brightCyanPreview.map((r) => r.order)));

        // Both dark backings share a single fillStyle(0x0d1015, 0.92) call (0 redundant backing fillStyle)
        const backingFillStyleCalls = s.hudGfx.fillStyleCalls.filter(
          (c) =>
            c.color === BOSS_BACKING_HEX &&
            Math.abs(c.alpha - 0.92) < 1e-4 &&
            c.order <= Math.max(...darkBackings.map((r) => r.order)) &&
            c.order >= Math.min(...darkBackings.map((r) => r.order)) - 2,
        );
        expect(
          backingFillStyleCalls.length,
          `${tier.label} single batched Pass-1 fillStyle for both dark backings`,
        ).toBe(1);
      }
    });
  });

  describe('[Item 4 · R101-P1-2 / R114-3] drawTurret() muzzleFlash + #49 aegisDischarge Plan A 2-Pass', () => {
    const statusScenarios: ReadonlyArray<{
      readonly label: string;
      readonly setup: (s: SceneInternals) => void;
    }> = [
      {
        label: 'redline + overdrive T3 + redlineEnter + barrelGlow',
        setup: (s) => {
          s.sim.turret.overheated = false;
          s.sim.turret.inRedlineZone = true;
          s.sim.turret.throttleTier = 3;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
          s.redlineEnterFlashMs = 80;
        },
      },
      {
        label: 'danger >=90% + overdrive T3 + redlineEnter + barrelGlow',
        setup: (s) => {
          s.sim.turret.overheated = false;
          s.sim.turret.inRedlineZone = false;
          s.sim.turret.throttleTier = 3;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.95;
          s.redlineEnterFlashMs = 80;
        },
      },
      {
        label: 'overheated + redlineEnter + barrelGlow',
        setup: (s) => {
          s.sim.turret.overheated = true;
          s.sim.turret.inRedlineZone = false;
          s.sim.turret.throttleTier = 3;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat;
          s.redlineEnterFlashMs = 80;
        },
      },
    ];

    it('Combo A (!muzzleFlash && #49): hoists #49 dark backings into unified fxGfx Pass-1 so whole-frame fxGfx has darkAfterBright === 0 across all status rings & barrelGlow (WebGL + Canvas2D) while keeping isolated idle worldGfx contract', () => {
      const { scene, s } = mountCleanScene();
      s.visualTimeMs = 143;

      for (const flashOn of [false, true]) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1.0 : 0,
        };

        for (const sc of statusScenarios) {
          sc.setup(s);
          s.muzzleFlash.remainingMs = 0;
          s.aegisDischargeFlashMs = 220;
          s.aegisDischargeFlashBright = true;

          // WebGL
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
          expect(s.worldGfx.strokePathCalls).toBe(0);
          expect(s.fxGfx.strokePathCalls).toBe(0);
          expect(s.worldGfx.nanCount + s.fxGfx.nanCount).toBe(0);

          const fxDark = s.fxGfx.drawOps.filter((op) => DARK_BACKING_COLORS.has(op.color));
          const fxBright = s.fxGfx.drawOps.filter((op) => !DARK_BACKING_COLORS.has(op.color));
          expect(fxDark.length, `Combo A WebGL (${sc.label}, flash=${flashOn}) has >= 96 dark ops`).toBeGreaterThanOrEqual(96);
          expect(fxBright.length, `Combo A WebGL (${sc.label}, flash=${flashOn}) has bright ops`).toBeGreaterThan(96);
          expect(
            countDarkAfterBright(s.fxGfx.drawOps),
            `Combo A WebGL (${sc.label}, flash=${flashOn}) whole-frame fxGfx darkAfterBright === 0`,
          ).toBe(0);
          expect(
            Math.max(...fxDark.map((o) => o.order)),
            `Combo A WebGL (${sc.label}, flash=${flashOn}) maxDarkOrder < minBrightOrder`,
          ).toBeLessThan(Math.min(...fxBright.map((o) => o.order)));

          // Canvas2D
          const c2dWorld = makeCanvas2DGraphics(scene);
          const c2dFx = makeCanvas2DGraphics(scene);
          s.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0);
          expect(c2dWorld.nanCount + c2dFx.nanCount).toBe(0);
          const c2dDark = c2dFx.drawOps.filter((op) => DARK_BACKING_COLORS.has(op.color));
          const c2dBright = c2dFx.drawOps.filter((op) => !DARK_BACKING_COLORS.has(op.color));
          expect(c2dDark.length, `Combo A Canvas2D (${sc.label}, flash=${flashOn}) has dark ops`).toBeGreaterThan(0);
          expect(c2dBright.length, `Combo A Canvas2D (${sc.label}, flash=${flashOn}) has bright ops`).toBeGreaterThan(0);
          expect(
            countDarkAfterBright(c2dFx.drawOps),
            `Combo A Canvas2D (${sc.label}, flash=${flashOn}) whole-frame fxGfx darkAfterBright === 0`,
          ).toBe(0);
        }
      }

      // Isolated cool/idle turret control (audit-r68:1759-1776): 96 dark backings at end of worldGfx, fxGfx has 96 bright tris & darkAfterBright===0
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.sim.turret.overheated = false;
      s.sim.turret.heat = 0;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.throttleTier = 0;
      s.redlineEnterFlashMs = 9999;
      s.muzzleFlash.remainingMs = 0;
      s.aegisDischargeFlashMs = 220;
      s.aegisDischargeFlashBright = true;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      expect(s.worldGfx.triangles.filter((t) => t.color === BOSS_BACKING_HEX).length).toBe(96);
      expect(s.fxGfx.triangles.length).toBe(96);
      expect(countDarkAfterBright(s.fxGfx.drawOps)).toBe(0);
    });

    it('Combo B (muzzleFlash && !#49): hoists muzzleFlash dark backing into unified fxGfx Pass-1 so whole-frame fxGfx has darkAfterBright === 0 across all status rings & barrelGlow (WebGL + Canvas2D)', () => {
      const { scene, s } = mountCleanScene();
      s.visualTimeMs = 143;

      for (const inRedline of [false, true]) {
        for (const flashOn of [false, true]) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1.0 : 0,
          };

          for (const sc of statusScenarios) {
            sc.setup(s);
            s.aegisDischargeFlashMs = 0;
            s.aegisDischargeFlashBright = false;
            s.muzzleFlash = {
              x: TURRET_X,
              y: TURRET_Y - 34,
              angle: -Math.PI / 2,
              remainingMs: 52,
              totalMs: 52,
              inRedline,
              bright: true,
            };

            // WebGL
            s.worldGfx.clear();
            s.fxGfx.clear();
            s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
            expect(s.worldGfx.strokePathCalls).toBe(0);
            expect(s.fxGfx.strokePathCalls).toBe(0);
            expect(s.worldGfx.nanCount + s.fxGfx.nanCount).toBe(0);

            const fxDark = s.fxGfx.drawOps.filter((op) => DARK_BACKING_COLORS.has(op.color));
            const fxBright = s.fxGfx.drawOps.filter((op) => !DARK_BACKING_COLORS.has(op.color));
            expect(fxDark.length, `Combo B WebGL (${sc.label}, rl=${inRedline}, flash=${flashOn}) dark ops > 0`).toBeGreaterThan(0);
            expect(fxBright.length, `Combo B WebGL (${sc.label}, rl=${inRedline}, flash=${flashOn}) bright ops > 0`).toBeGreaterThan(0);
            expect(
              countDarkAfterBright(s.fxGfx.drawOps),
              `Combo B WebGL (${sc.label}, rl=${inRedline}, flash=${flashOn}) whole-frame fxGfx darkAfterBright === 0`,
            ).toBe(0);
            expect(
              Math.max(...fxDark.map((o) => o.order)),
              `Combo B WebGL (${sc.label}, rl=${inRedline}, flash=${flashOn}) maxDarkOrder < minBrightOrder`,
            ).toBeLessThan(Math.min(...fxBright.map((o) => o.order)));

            // Canvas2D
            const c2dWorld = makeCanvas2DGraphics(scene);
            const c2dFx = makeCanvas2DGraphics(scene);
            s.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0);
            expect(c2dWorld.nanCount + c2dFx.nanCount).toBe(0);
            expect(
              countDarkAfterBright(c2dFx.drawOps),
              `Combo B Canvas2D (${sc.label}, rl=${inRedline}, flash=${flashOn}) whole-frame fxGfx darkAfterBright === 0`,
            ).toBe(0);
          }
        }
      }
    });

    it('Combo C (muzzleFlash && #49 concurrent): preserves #49 as self-contained 2-Pass top layer strictly AFTER muzzleFlash (R65-F5 >= 3:1 contract) while maintaining darkAfterBright === 0 across ALL turret status rings, barrelGlow, and muzzleFlash before #49', () => {
      const { scene, s } = mountCleanScene();
      s.visualTimeMs = 143;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

      for (const inRedline of [false, true]) {
        const muzzleCoreColor = inRedline ? 0xfde047 : 0xffffff;
        for (const sc of statusScenarios) {
          sc.setup(s);
          s.muzzleFlash = {
            x: TURRET_X,
            y: TURRET_Y - 34,
            angle: -Math.PI / 2,
            remainingMs: 52,
            totalMs: 52,
            inRedline,
            bright: true,
          };
          s.aegisDischargeFlashMs = 220;
          s.aegisDischargeFlashBright = true;

          // WebGL
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
          expect(s.worldGfx.strokePathCalls).toBe(0);
          expect(s.fxGfx.strokePathCalls).toBe(0);
          expect(s.worldGfx.nanCount + s.fxGfx.nanCount).toBe(0);

          // Find muzzleFlash core on fxGfx
          const muzzleCoreTris = s.fxGfx.triangles.filter((t) => {
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return t.color === muzzleCoreColor && cy < TURRET_Y - 25;
          });
          expect(
            muzzleCoreTris.length,
            `Combo C WebGL (${sc.label}, rl=${inRedline}) muzzle core emitted`,
          ).toBeGreaterThanOrEqual(6);
          const lastMuzzleOrder = Math.max(...muzzleCoreTris.map((t) => t.order));

          // All 96 #49 dark backing tris MUST emit strictly AFTER muzzleFlash
          const aegisBackAfterMuzzle = s.fxGfx.triangles.filter(
            (t) => t.color === BOSS_BACKING_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && t.order > lastMuzzleOrder,
          );
          expect(
            aegisBackAfterMuzzle.length,
            `Combo C WebGL (${sc.label}, rl=${inRedline}) all 96 #49 dark backings strictly AFTER muzzleFlash`,
          ).toBe(96);

          const firstAegisOrder = Math.min(...aegisBackAfterMuzzle.map((t) => t.order));

          // Partition 1 (everything before #49: status rings + barrelGlow + muzzleFlash):
          // MUST have darkAfterBright === 0 (zero biting of status rings / barrelGlow by muzzleFlash backing!)
          const preAegisOps = s.fxGfx.drawOps.filter((op) => op.order < firstAegisOrder);
          const preAegisDark = preAegisOps.filter((op) => DARK_BACKING_COLORS.has(op.color));
          const preAegisBright = preAegisOps.filter((op) => !DARK_BACKING_COLORS.has(op.color));
          expect(preAegisDark.length).toBeGreaterThan(0);
          expect(preAegisBright.length).toBeGreaterThan(0);
          expect(
            countDarkAfterBright(preAegisOps),
            `Combo C WebGL (${sc.label}, rl=${inRedline}) pre-#49 partition (status rings + barrelGlow + muzzleFlash) darkAfterBright === 0`,
          ).toBe(0);

          // Partition 2 (#49 self-contained 2-Pass top layer):
          // 96 dark backings strictly BEFORE 96 bright rings, darkAfterBright === 0 inside #49!
          const aegisOps = s.fxGfx.drawOps.filter((op) => op.order >= firstAegisOrder);
          const aegisDarkOps = aegisOps.filter((op) => DARK_BACKING_COLORS.has(op.color));
          const aegisBrightOps = aegisOps.filter((op) => !DARK_BACKING_COLORS.has(op.color));
          expect(aegisDarkOps.length).toBe(96);
          expect(aegisBrightOps.length).toBe(96);
          expect(
            countDarkAfterBright(aegisOps),
            `Combo C WebGL (${sc.label}, rl=${inRedline}) #49 self-contained 2-Pass darkAfterBright === 0`,
          ).toBe(0);
          expect(Math.max(...aegisDarkOps.map((o) => o.order))).toBeLessThan(
            Math.min(...aegisBrightOps.map((o) => o.order)),
          );

          // Canvas2D parity: pre-#49 partition has darkAfterBright === 0 and #49 top layer is self-contained 2-Pass after muzzle
          const c2dWorld = makeCanvas2DGraphics(scene);
          const c2dFx = makeCanvas2DGraphics(scene);
          s.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0);
          expect(c2dWorld.nanCount + c2dFx.nanCount).toBe(0);
          const c2dMuzzleCoreIdx = c2dFx.drawOps.findIndex(
            (op) => op.kind === 'fillPath' && op.color === muzzleCoreColor,
          );
          expect(c2dMuzzleCoreIdx, `Combo C Canvas2D (${sc.label}, rl=${inRedline}) muzzle core emitted`).toBeGreaterThan(-1);
          const c2dMuzzleOrder = c2dFx.drawOps[c2dMuzzleCoreIdx]!.order;
          const c2dAegisDarkAfterMuzzle = c2dFx.drawOps.filter(
            (op) => op.color === BOSS_BACKING_HEX && Math.abs(op.alpha - 0.88) < 1e-4 && op.order > c2dMuzzleOrder,
          );
          expect(
            c2dAegisDarkAfterMuzzle.length,
            `Combo C Canvas2D (${sc.label}, rl=${inRedline}) 3 #49 dark backing rings after muzzle`,
          ).toBe(3);
          const c2dFirstAegisOrder = Math.min(...c2dAegisDarkAfterMuzzle.map((o) => o.order));
          expect(
            countDarkAfterBright(c2dFx.drawOps.filter((o) => o.order < c2dFirstAegisOrder)),
            `Combo C Canvas2D (${sc.label}, rl=${inRedline}) pre-#49 partition darkAfterBright === 0`,
          ).toBe(0);
          expect(
            countDarkAfterBright(c2dFx.drawOps.filter((o) => o.order >= c2dFirstAegisOrder)),
            `Combo C Canvas2D (${sc.label}, rl=${inRedline}) #49 self-contained 2-Pass darkAfterBright === 0`,
          ).toBe(0);
        }
      }
    });
  });

  describe('[Item 5 · R100-P2-1 & R100-P2-2] Enraged non-Boss lazy wake fillStyle regression + 2 duplicate fillStyle cleanups', () => {
    it('[R100-P2-1] enraged non-Boss speed-wake chevrons emit zero orphan fillStyle when clipped above top engage line and batch cleanly when visible (WebGL + Canvas2D)', () => {
      const { scene, s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.visualTimeMs = 120;

      // Fully clipped wake (y=66 -> wakeBaseY=40, strictly above overlayClip.minY=66)
      const clippedAsher = makeEnragedGrunt(66);
      s.sim.ashers = [clippedAsher];

      // WebGL clipped
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, clippedAsher, clippedAsher.x, clippedAsher.y, 1, 'standard');
      const webglOrphans = s.worldGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0);
      expect(webglOrphans.length, 'R100-P2-1 WebGL clipped wake: 0 orphan fillStyle calls').toBe(0);

      // Canvas2D clipped
      const c2dClipped = makeCanvas2DGraphics(scene);
      s.drawAsher(c2dClipped, clippedAsher, clippedAsher.x, clippedAsher.y, 1, 'standard');
      const c2dOrphans = c2dClipped.fillStyleCalls.filter((c) => c.drawCountAfter === 0);
      expect(c2dOrphans.length, 'R100-P2-1 Canvas2D clipped wake: 0 orphan fillStyle calls').toBe(0);

      // Positive control: visible enraged grunt mid-highway (y=340) draws BOTH wake passes cleanly with 0 orphans & 0 duplicate fillStyles
      const visibleAsher = makeEnragedGrunt(340);
      s.sim.ashers = [visibleAsher];
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, visibleAsher, visibleAsher.x, visibleAsher.y, 1, 'standard');
      expect(
        s.worldGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
        'R100-P2-1 WebGL visible wake: 0 orphan fillStyle calls',
      ).toBe(0);
      const wakeBackingTris = s.worldGfx.triangles.filter(
        (t) =>
          t.color === BOSS_BACKING_HEX &&
          Math.min(t.y0, t.y1, t.y2) < visibleAsher.y - visibleAsher.radius,
      );
      const wakeBrightTris = s.worldGfx.triangles.filter(
        (t) =>
          t.color === 0xfde047 &&
          Math.min(t.y0, t.y1, t.y2) < visibleAsher.y - visibleAsher.radius,
      );
      expect(wakeBackingTris.length, 'visible enraged wake emits 8 dark backing tris (4 segments * 2)').toBe(8);
      expect(wakeBrightTris.length, 'visible enraged wake emits 8 bright gold tris (4 segments * 2)').toBe(8);
      expect(
        Math.max(...wakeBackingTris.map((t) => t.order)),
        'visible enraged wake Pass-1 backing before Pass-2 bright chevrons',
      ).toBeLessThan(Math.min(...wakeBrightTris.map((t) => t.order)));
    });

    it('[R100-P2-2 · Site 1] renderHud() ventBarrierHp shield strip emits both shield rects with ZERO consecutive duplicate fillStyle calls', () => {
      const { s } = mountCleanScene();
      s.sim.phase = 'combat';
      s.sim.cardMods.ventBarrierHp = 20;
      s.sim.cardMods.ventBarrierMax = 36;

      for (const tier of [
        { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 0, shieldHex: 0x2dd4bf, capHex: 0x45d6c1 },
        { label: 'Flash-ON', flashEnabled: true, flashIntensity: 1.0, shieldHex: 0x5eead4, capHex: 0x99f6e4 },
      ] as const) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        s.hudGfx.clear();
        s.renderHud();

        // Positive control: top 3px bar, bottom 1px hairline, and 1.5px right cap all present
        const shieldRects = s.hudGfx.fillRects.filter((r) => r.color === tier.shieldHex);
        const capRects = s.hudGfx.fillRects.filter((r) => r.color === tier.capHex);
        expect(shieldRects.length, `${tier.label} ventBarrierHp emits exact 2 shield strip rects (3px top + 1px bottom)`).toBe(2);
        expect(capRects.length, `${tier.label} ventBarrierHp emits exact 1 cap rect`).toBe(1);

        // Zero consecutive duplicate fillStyle calls for shieldColor
        const dups = findConsecutiveDuplicateFillStyles(s.hudGfx.fillStyleCalls).filter(
          (d) => d.curr.color === tier.shieldHex,
        );
        expect(
          dups.length,
          `${tier.label} ventBarrierHp must have 0 consecutive duplicate fillStyle(shieldColor) calls`,
        ).toBe(0);
      }
    });

    it('[R100-P2-2 · Site 2] Act 3 Climax settlement innerGold double border & 4 beveled corners emit all 8 rects with ZERO consecutive duplicate fillStyle calls', () => {
      const { s } = mountCleanScene();
      s.sim.tide = 20;
      s.sim.phase = 'victory';
      s.climaxVictoryTriggeredThisRun = true;
      s.consumeSimEvents([
        { type: 'run_end', tick: 1800, outcome: 'victory', finalTide: 20, kills: 260, score: 9200 },
      ]);
      s.climaxVictoryOutro.skipToSettlement();
      s.climaxVictoryOutro.update(500, { flashEnabled: true, flashIntensity: 1, reducedMotion: false });
      s.settlementRollMs = 2000;
      s.endCooldownMs = 0;

      for (const tier of [
        { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 0, innerGoldHex: 0xd99226 },
        { label: 'Flash-ON', flashEnabled: true, flashIntensity: 1.0, innerGoldHex: 0xfde047 },
      ] as const) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        s.overlayGfx.clear();
        s.renderOverlays();

        // Positive control: 4 inner double-border trim rects (1.5px) + 4 beveled corner 8x8 accents = 8 rects
        const innerTrimRects = s.overlayGfx.fillRects.filter(
          (r) =>
            r.color === tier.innerGoldHex &&
            ((r.x === 51 && r.w === WORLD_WIDTH - 102 && Math.abs(r.h - 1.5) < 1e-4) ||
              ((r.x === 51 || Math.abs(r.x - (WORLD_WIDTH - 52.5)) < 1e-4) && Math.abs(r.w - 1.5) < 1e-4)),
        );
        const cornerAccents = s.overlayGfx.fillRects.filter(
          (r) => r.color === tier.innerGoldHex && r.w === 8 && r.h === 8,
        );
        expect(innerTrimRects.length, `${tier.label} innerGold emits 4 border trim rects`).toBe(4);
        expect(cornerAccents.length, `${tier.label} innerGold emits 4 beveled 8x8 corner rects`).toBe(4);

        // Zero consecutive duplicate fillStyle calls for innerGoldColor
        const dups = findConsecutiveDuplicateFillStyles(s.overlayGfx.fillStyleCalls).filter(
          (d) => d.curr.color === tier.innerGoldHex,
        );
        expect(
          dups.length,
          `${tier.label} Act 3 innerGold must have 0 consecutive duplicate fillStyle(innerGoldColor) calls`,
        ).toBe(0);
      }
    });
  });
});
