import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TURRET_X,
  WORLD_WIDTH,
  createSimState,
  turretDefToCreateSimOptions,
  type Asher,
  type AsherSpec,
  type BossAbilityEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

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
    public listenerCount(event?: string): number {
      if (event !== undefined) {
        return this.map.get(event)?.size ?? 0;
      }
      let sum = 0;
      for (const set of this.map.values()) {
        sum += set.size;
      }
      return sum;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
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
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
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

  interface StrokePathRec {
    readonly width: number;
    readonly color: number;
    readonly alpha: number;
    readonly closed: boolean;
    readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  }

  interface FillPathRec {
    readonly color: number;
    readonly alpha: number;
    readonly closed: boolean;
    readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  }

  class StubGraphics {
    public currentFillColor = 0;
    public currentFillAlpha = 1;
    public currentLineWidth = 1;
    public currentLineColor = 0;
    public currentLineAlpha = 1;
    public recordTriangles = false;
    public recordPaths = false;
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public arcCalls = 0;
    private currentPath: Array<{ x: number; y: number }> = [];
    private currentClosed = false;
    public readonly rects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      color: number;
      alpha: number;
    }> = [];
    public readonly triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }> = [];
    public readonly strokedPaths: StrokePathRec[] = [];
    public readonly filledPaths: FillPathRec[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.rects.length = 0;
      this.triangles.length = 0;
      this.strokedPaths.length = 0;
      this.filledPaths.length = 0;
      this.currentPath = [];
      this.currentClosed = false;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.arcCalls = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.currentFillColor = color;
      this.currentFillAlpha = alpha;
      return this;
    }
    public lineStyle(width = 1, color = 0, alpha = 1): this {
      this.currentLineWidth = width;
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }
    public fillRect(x = 0, y = 0, w = 0, h = 0): this {
      if (this.recordTriangles) {
        this.rects.push({
          x,
          y,
          w,
          h,
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
        });
      }
      return this;
    }
    public strokeRect(): this { return this; }
    public fillTriangle(
      x0 = 0,
      y0 = 0,
      x1 = 0,
      y1 = 0,
      x2 = 0,
      y2 = 0,
    ): this {
      if (this.recordTriangles) {
        this.triangles.push({
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
        });
      }
      return this;
    }
    public arc(): this {
      this.arcCalls += 1;
      return this;
    }
    public beginPath(): this {
      this.currentPath = [];
      this.currentClosed = false;
      return this;
    }
    public moveTo(x = 0, y = 0): this {
      if (this.recordPaths) {
        this.currentPath.push({ x, y });
      }
      return this;
    }
    public lineTo(x = 0, y = 0): this {
      if (this.recordPaths) {
        this.currentPath.push({ x, y });
      }
      return this;
    }
    public closePath(): this {
      this.currentClosed = true;
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      if (this.recordPaths) {
        this.strokedPaths.push({
          width: this.currentLineWidth,
          color: this.currentLineColor,
          alpha: this.currentLineAlpha,
          closed: this.currentClosed,
          points: [...this.currentPath],
        });
      }
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      if (this.recordPaths) {
        this.filledPaths.push({
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
          closed: this.currentClosed,
          points: [...this.currentPath],
        });
      }
      return this;
    }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly game = {
      canvas: {
        addEventListener: (type: string, fn: Listener) => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: Listener) => {
          this.canvasListeners.get(type)?.delete(fn);
        },
      },
    };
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
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      listenerCount: () => this.inputEmitter.listenerCount(),
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase, StubGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface TriRec {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RectRec {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface StrokePathRec {
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly closed: boolean;
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

interface FillPathRec {
  readonly color: number;
  readonly alpha: number;
  readonly closed: boolean;
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

interface RecordingGfxProbe {
  recordTriangles: boolean;
  recordPaths: boolean;
  strokePathCalls: number;
  fillPathCalls: number;
  arcCalls: number;
  fillTriangle?: (...args: number[]) => unknown;
  clear(): void;
  rects: RectRec[];
  triangles: TriRec[];
  strokedPaths: StrokePathRec[];
  filledPaths: FillPathRec[];
}

type SceneProbe = InstanceType<typeof MockSceneBase> & {
  sim: SimState;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  armoryOpen: boolean;
  prefersReducedMotion: boolean;
  reticleCounterplayBreakMs: number;
  reticleCounterplayBreakKind: 0 | 1 | 2;
  reticleCounterplayBreakCooldownMs: number;
  reticleCounterplayBreakVisualActive: boolean;
  reticleChamberReadyMs: number;
  manualCoolEngageMs: number;
  overheatUnlockReticleMs: number;
  reticleThrottleShiftMs: number;
  reticleThrottleShiftDir: -1 | 0 | 1;
  reticleHitConfirmMs: number;
  reticleHitConfirmTotalMs: number;
  reticleHitConfirmKind: 0 | 1 | 2 | 3 | 4 | 5;
  lastReticleX: number;
  lastReticleY: number;
  lastReticleRecoilKickPx: number;
  bossLawBadgeVisible: boolean;
  bannerTimerMs: number;
  bannerSubtitleText: string;
  bannerLabel: { visible: boolean; alpha: number };
  overheatReticleLabel: { x: number; y: number; width: number; height: number; visible: boolean };
  onboardingFlow: {
    syncExternalProgress(p: {
      completed: boolean;
      aimed: boolean;
      shiftedThrottle: boolean;
      pickedCard: boolean;
    }): boolean;
  };
  bossPresentation: {
    getState(): {
      bar: { visible: boolean; alpha: number };
      warning: { warningActive: boolean; bannerAlpha: number; bannerSlideOffsetY: number };
    };
  };
  renderInterp: { snap(sim: SimState): void };
  spaceKey?: { isDown: boolean };
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  fxGfx: RecordingGfxProbe;
  hudGfx: RecordingGfxProbe;
  touchTracker: {
    isCoolPadHeld(): boolean;
    getLastAimPoint(): { x: number; y: number };
    onPointerDown(ev: {
      pointerId: number;
      x: number;
      y: number;
      wasTouch: boolean;
      role: 'aim' | 'cool';
      nowMs: number;
    }): void;
    onPointerUp(pointerId: number, nowMs: number): void;
  };
  soundEngine: {
    playBossAbility(abilityKind: string, phase: string, value?: number): boolean;
    playBossInterruptStagger(): boolean;
    playBossTetherBreak(): boolean;
    consumeSimEvents(events: readonly SimEvent[]): void;
  };
  consumeSimEvents(events: readonly SimEvent[], overheatedBeforeTick?: boolean): boolean;
  updateVisualEffects(
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
  ): void;
  renderWorld(alpha?: number): void;
  renderHud(): void;
  enterUpgradePhase(): void;
  openArmory(inputLockMs?: number): void;
  openTurretShowcase(
    turretId: TurretId,
    mode: 'unlock' | 'preview',
    applyEntryInputLock?: boolean,
  ): void;
  closeArmoryResumeRun(fromPointerClick?: boolean): void;
  freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void;
  startNewRun(seed: number): void;
  resetReticleCounterplayBreakState(preserveCooldown?: boolean): void;
  getBannerPlateBottomY(): number;
};

// ---------------------------------------------------------------------------
// Exact Sutherland-Hodgman Overlap & WCAG 2.1 74-Surface Helpers
// ---------------------------------------------------------------------------

interface Pt {
  readonly x: number;
  readonly y: number;
}

function cross2(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function toCcwTri(t: TriRec): [Pt, Pt, Pt] | null {
  const p0: Pt = { x: t.x0, y: t.y0 };
  const p1: Pt = { x: t.x1, y: t.y1 };
  const p2: Pt = { x: t.x2, y: t.y2 };
  const area2 = cross2(p1.x - p0.x, p1.y - p0.y, p2.x - p0.x, p2.y - p0.y);
  if (Math.abs(area2) <= 1e-12) return null;
  return area2 > 0 ? [p0, p1, p2] : [p0, p2, p1];
}

function triIntersectionArea(a: TriRec, b: TriRec): number {
  const triA = toCcwTri(a);
  const triB = toCcwTri(b);
  if (!triA || !triB) return 0;
  let poly: Pt[] = [triA[0], triA[1], triA[2]];
  for (let e = 0; e < 3; e += 1) {
    const c0 = triB[e]!;
    const c1 = triB[(e + 1) % 3]!;
    const cx = c1.x - c0.x;
    const cy = c1.y - c0.y;
    const input = poly;
    poly = [];
    if (input.length === 0) return 0;
    for (let i = 0; i < input.length; i += 1) {
      const sPt = input[i]!;
      const ePt = input[(i + 1) % input.length]!;
      const sIn = cross2(cx, cy, sPt.x - c0.x, sPt.y - c0.y) >= 0;
      const eIn = cross2(cx, cy, ePt.x - c0.x, ePt.y - c0.y) >= 0;
      const clipHit = (): Pt => {
        const dx = ePt.x - sPt.x;
        const dy = ePt.y - sPt.y;
        const denom = cross2(dx, dy, cx, cy);
        if (Math.abs(denom) <= 1e-15) return sPt;
        const t = cross2(c0.x - sPt.x, c0.y - sPt.y, cx, cy) / denom;
        return { x: sPt.x + t * dx, y: sPt.y + t * dy };
      };
      if (eIn) {
        if (!sIn) poly.push(clipHit());
        poly.push(ePt);
      } else if (sIn) {
        poly.push(clipHit());
      }
    }
  }
  if (poly.length < 3) return 0;
  let area2 = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    area2 += p.x * q.y - q.x * p.y;
  }
  return Math.abs(area2) * 0.5;
}

function rectToTris(r: RectRec): TriRec[] {
  return [
    {
      x0: r.x,
      y0: r.y,
      x1: r.x + r.w,
      y1: r.y,
      x2: r.x + r.w,
      y2: r.y + r.h,
      color: r.color,
      alpha: r.alpha,
    },
    {
      x0: r.x,
      y0: r.y,
      x1: r.x + r.w,
      y1: r.y + r.h,
      x2: r.x,
      y2: r.y + r.h,
      color: r.color,
      alpha: r.alpha,
    },
  ];
}

function totalTriArea(tris: readonly TriRec[]): number {
  return tris.reduce(
    (acc, t) =>
      acc + Math.abs(cross2(t.x1 - t.x0, t.y1 - t.y0, t.x2 - t.x0, t.y2 - t.y0)) * 0.5,
    0,
  );
}

function totalTriOverlapArea(tris: readonly TriRec[]): number {
  let sum = 0;
  for (let i = 0; i < tris.length; i += 1) {
    for (let j = i + 1; j < tris.length; j += 1) {
      sum += triIntersectionArea(tris[i]!, tris[j]!);
    }
  }
  return sum;
}

function triPairGroupOverlapArea(groupA: readonly TriRec[], groupB: readonly TriRec[]): number {
  let sum = 0;
  for (let i = 0; i < groupA.length; i += 1) {
    for (let j = 0; j < groupB.length; j += 1) {
      sum += triIntersectionArea(groupA[i]!, groupB[j]!);
    }
  }
  return sum;
}

function srgbToLin(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: readonly [number, number, number]): number {
  return 0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function unpackHex(h: number): readonly [number, number, number] {
  return [(h >>> 16) & 255, (h >>> 8) & 255, h & 255] as const;
}

function blendF(
  fg: number,
  a: number,
  bg: readonly [number, number, number],
): readonly [number, number, number] {
  const [r, g, b] = unpackHex(fg);
  return [r * a + bg[0] * (1 - a), g * a + bg[1] * (1 - a), b * a + bg[2] * (1 - a)] as const;
}

function blend8(
  fg: number,
  a: number,
  bg: readonly [number, number, number],
): readonly [number, number, number] {
  const [r, g, b] = unpackHex(fg);
  return [
    Math.round(r * a + bg[0] * (1 - a)),
    Math.round(g * a + bg[1] * (1 - a)),
    Math.round(b * a + bg[2] * (1 - a)),
  ] as const;
}

function buildAll74Surfaces() {
  const auraLayers = [
    { tag: 'warder', hex: 0x67e8f9, alpha: 0.14 },
    { tag: 'bulwarkBlue', hex: 0x38bdf8, alpha: 0.14 },
    { tag: 'bulwarkAmber', hex: 0xfbbf24, alpha: 0.18 },
    { tag: 'emeraldTeal', hex: 0x2dd4bf, alpha: 0.14 },
  ] as const;
  const surfaces: Array<{
    label: string;
    rgbF: readonly [number, number, number];
    rgb8: readonly [number, number, number];
  }> = [];
  for (const hex of [
    0x181c23,
    0x1e2027,
    0x25282f,
    0x2f343e,
    0x333845,
    0x464b56,
    0x4e5460,
    0xbc8025,
  ] as const) {
    const baseRgb = unpackHex(hex);
    surfaces.push({ label: `#${hex.toString(16)}`, rgbF: baseRgb, rgb8: baseRgb });
    for (const aura of auraLayers) {
      const f1 = blendF(aura.hex, aura.alpha, baseRgb);
      const b1 = blend8(aura.hex, aura.alpha, baseRgb);
      surfaces.push({ label: `#${hex.toString(16)}+1x${aura.tag}`, rgbF: f1, rgb8: b1 });
      const f2 = blendF(aura.hex, aura.alpha, f1);
      const b2 = blend8(aura.hex, aura.alpha, b1);
      surfaces.push({ label: `#${hex.toString(16)}+2x${aura.tag}`, rgbF: f2, rgb8: b2 });
    }
  }
  const hitFlashRgb = unpackHex(0xfffdf7);
  surfaces.push({ label: '#fffdf7(whiteHitFlash)', rgbF: hitFlashRgb, rgb8: hitFlashRgb });
  const pureWhiteRgb = unpackHex(0xffffff);
  surfaces.push({ label: '#ffffff(pureWhite)', rgbF: pureWhiteRgb, rgb8: pureWhiteRgb });
  return surfaces;
}

function makeStaticTideProvider(
  spec: AsherSpec,
  options: { readonly count: number; readonly startDelayTicks: number },
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `CounterplayBreak 第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 60,
    groups: [
      {
        spec,
        count: options.count,
        spawnIntervalTicks: 60,
        startDelayTicks: options.startDelayTicks,
        laneX: [TURRET_X],
      },
    ],
  });
}

function makeCombatSim(turretId: TurretId, seed: number): SimState {
  const sim = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
    tideProvider: makeStaticTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
      { count: 1, startDelayTicks: 9999 },
    ),
  });
  sim.phase = 'combat';
  sim.ashers = [];
  sim.turret.overheated = false;
  sim.turret.heat = 0;
  sim.turret.fireCooldown = 0;
  return sim;
}

function makeIronspineBoss(id: number, x: number, y: number): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
  const p1 = def.phases[0]!;
  return {
    id,
    kind: 'tidebringer-ironspine',
    name: def.name,
    archetype: 'warden',
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 44,
    hp: 3000,
    maxHp: 3000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 20,
    reward: 100,
    isBoss: true,
    formIndex: 1,
    hitFlashMs: 0,
    entranceComplete: true,
    tidebringerId: 'tidebringer-ironspine',
    kbResist: p1.knockbackResist,
    pressureCooldownTicks: 600,
    telegraphKind: 'lunge_surge',
    telegraphTicksLeft: 45,
    telegraphTotalTicks: 60,
    telegraphDamageTaken: 0,
    chargeInterruptThresholdRatio: 0.02,
  };
}

function makeVeilcasterBoss(id: number, x: number, y: number): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
  return {
    id,
    kind: 'tidebringer-veilcaster',
    name: def.name,
    archetype: 'warden',
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 44,
    hp: 4000,
    maxHp: 4000,
    shield: 600,
    maxShield: 600,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 20,
    reward: 120,
    isBoss: true,
    formIndex: 1,
    hitFlashMs: 0,
    entranceComplete: true,
    tidebringerId: 'tidebringer-veilcaster',
    shieldTetherReduction: 0.35,
    shieldTetherMaxLinks: 2,
    activeTetherCount: 1,
    phase1SummonTriggered: true,
    pressureCooldownTicks: 600,
    summonCooldownTicks: 600,
  };
}

function makeTetherEscort(id: number, bossId: number, x: number, y: number, hp: number, speed = 0): Asher {
  return {
    id,
    kind: 'crawler',
    name: DEFAULT_ASHER_SPEC.name,
    archetype: 'crawler',
    x,
    y,
    vx: 0,
    vy: speed,
    radius: 17,
    hp,
    maxHp: hp,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed,
    contactDamage: 8,
    reward: 5,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    summonerBossId: bossId,
  };
}

function makeBossAbilityEv(
  abilityKind: BossAbilityEvent['abilityKind'],
  phase: BossAbilityEvent['phase'],
  overrides: Partial<BossAbilityEvent> = {},
): BossAbilityEvent {
  return {
    type: 'boss_ability',
    tick: 10,
    targetId: 901,
    kind: abilityKind === 'shield_tether' ? 'tidebringer-veilcaster' : 'tidebringer-ironspine',
    abilityKind,
    phase,
    x: TURRET_X,
    y: 260,
    value: abilityKind === 'shield_tether' ? 0 : 120,
    ...overrides,
  };
}

/**
 * Classifies outer-upper orthogonal Boss counterplay-break wing-chevrons (< / >)
 * in the exact outer wing band |dx| >= 29.6, |dx| <= 40, dy in [-15.5, -6.5] around (rx, ry).
 */
function classifyWingChevronTris(tris: readonly TriRec[], rx: number, ry: number) {
  const backing: TriRec[] = [];
  const fg: TriRec[] = [];
  const leftBacking: TriRec[] = [];
  const rightBacking: TriRec[] = [];
  const leftFg: TriRec[] = [];
  const rightFg: TriRec[] = [];

  for (const t of tris) {
    const dxs = [t.x0 - rx, t.x1 - rx, t.x2 - rx];
    const dys = [t.y0 - ry, t.y1 - ry, t.y2 - ry];
    const minAbsDx = Math.min(Math.abs(dxs[0]!), Math.abs(dxs[1]!), Math.abs(dxs[2]!));
    const maxAbsDx = Math.max(Math.abs(dxs[0]!), Math.abs(dxs[1]!), Math.abs(dxs[2]!));
    const minDy = Math.min(dys[0]!, dys[1]!, dys[2]!);
    const maxDy = Math.max(dys[0]!, dys[1]!, dys[2]!);
    if (minAbsDx < 29.5 || maxAbsDx > 40.5 || minDy < -16 || maxDy > -6.5) {
      continue;
    }
    const isLeft = dxs[0]! < 0 && dxs[1]! < 0 && dxs[2]! < 0;
    const isRight = dxs[0]! > 0 && dxs[1]! > 0 && dxs[2]! > 0;
    if (!isLeft && !isRight) continue;

    if (t.color === 0x090b10) {
      backing.push(t);
      if (isLeft) leftBacking.push(t);
      else rightBacking.push(t);
    } else {
      fg.push(t);
      if (isLeft) leftFg.push(t);
      else rightFg.push(t);
    }
  }
  return { backing, fg, leftBacking, rightBacking, leftFg, rightFg };
}

describe('Core Tactile Feel Rank #5 — Diegetic Boss Counterplay-Break Reticle Wing-Chevrons', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. triggers Kind 1 (charge_interrupt -> Imperial Gold) & Kind 2 (genuine shield_tether counterplayBreak === true -> Crystalline Cyan) via live stepSim + scene.update() with audio sync and deterministic same-tick dedupe/priority', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      // 1a. Live sim + scene Kind 1 (charge_interrupt -> Imperial Gold)
      s.sim = makeCombatSim('ridgebreaker', 9501);
      const boss1 = makeIronspineBoss(901, TURRET_X, 260);
      s.sim.ashers = [boss1];
      s.sim.projectiles = [
        {
          id: 5001,
          weaponId: s.sim.turret.spec.id,
          x: TURRET_X,
          y: 312,
          prevX: TURRET_X,
          prevY: 312,
          vx: 0,
          vy: -1600,
          radius: 8,
          damage: 200,
          baseDamage: 200,
          isCrit: false,
          pierceLeft: 1,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 60,
          delivery: 'pierce_slug',
          originX: TURRET_X,
          originY: 700,
          traveledDist: 0,
          maxRange: 980,
        },
      ];
      s.aimX = TURRET_X;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.fxGfx.recordTriangles = true;

      const bossAbilityAudioSpy = vi.spyOn(s.soundEngine, 'playBossAbility');
      const consumeAudioSpy = vi.spyOn(s.soundEngine, 'consumeSimEvents');

      let nowMs = 1000;
      scene.update(nowMs, 1);
      nowMs += fixedDtMs;
      scene.update(nowMs, fixedDtMs);

      const sawLiveInterrupt = s.sim.lastEvents.some(
        (ev) => ev.type === 'boss_ability' && ev.abilityKind === 'charge_interrupt' && ev.phase === 'trigger',
      );
      expect(sawLiveInterrupt, '1a: live sim emitted boss_ability charge_interrupt trigger').toBe(true);
      expect(s.reticleCounterplayBreakKind, '1a: armed Kind 1 (Imperial Gold)').toBe(1);
      expect(s.reticleCounterplayBreakMs, '1a: burst duration 220ms').toBeCloseTo(220, 2);
      expect(s.reticleCounterplayBreakVisualActive).toBe(true);
      expect(s.reticleCounterplayBreakCooldownMs, '1a: refractory pinned at 340ms').toBeCloseTo(340, 2);
      expect(bossAbilityAudioSpy).toHaveBeenCalledWith('charge_interrupt', 'trigger');

      s.fxGfx.clear();
      s.renderWorld(1);
      const gold = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(gold.backing, '1a: 8 dark backing triangles (4 left + 4 right)').toHaveLength(8);
      expect(gold.fg, '1a: 8 Imperial Gold foreground triangles').toHaveLength(8);
      expect(gold.leftFg).toHaveLength(4);
      expect(gold.rightFg).toHaveLength(4);
      expect(gold.backing[0]!.alpha).toBeGreaterThanOrEqual(0.9);
      const [gR, gG, gB] = unpackHex(gold.fg[0]!.color);
      expect(gR, '1a: Imperial Gold is warm gold (R > B + 100)').toBeGreaterThan(gB + 100);
      expect(gG, '1a: Imperial Gold has rich gold green channel').toBeGreaterThan(gB + 60);

      // 1b. Live sim + scene Kind 2 (shield_tether with counterplayBreak === true -> Crystalline Cyan)
      s.startNewRun(9502);
      s.reticleCounterplayBreakCooldownMs = 0;
      s.sim = makeCombatSim('ridgebreaker', 9502);
      const boss2 = makeVeilcasterBoss(902, TURRET_X, 240);
      const escort = makeTetherEscort(903, boss2.id, TURRET_X, 340, 25, 0);
      s.sim.ashers = [boss2, escort];
      s.sim.projectiles = [
        {
          id: 5002,
          weaponId: s.sim.turret.spec.id,
          x: TURRET_X,
          y: 365,
          prevX: TURRET_X,
          prevY: 365,
          vx: 0,
          vy: -1600,
          radius: 8,
          damage: 120,
          baseDamage: 120,
          isCrit: false,
          pierceLeft: 0,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 60,
          delivery: 'pierce_slug',
          originX: TURRET_X,
          originY: 700,
          traveledDist: 0,
          maxRange: 980,
        },
      ];
      s.aimX = TURRET_X;
      s.aimY = 360;
      bossAbilityAudioSpy.mockClear();
      consumeAudioSpy.mockClear();

      nowMs += fixedDtMs;
      scene.update(nowMs, 1);
      nowMs += fixedDtMs;
      scene.update(nowMs, fixedDtMs);

      const sawLiveTetherBreak = s.sim.lastEvents.some(
        (ev) =>
          ev.type === 'boss_ability' &&
          ev.abilityKind === 'shield_tether' &&
          ev.phase === 'trigger' &&
          ev.value === 0 &&
          ev.counterplayBreak === true,
      );
      expect(sawLiveTetherBreak, '1b: live sim emitted genuine shield_tether counterplayBreak === true').toBe(true);
      expect(s.reticleCounterplayBreakKind, '1b: armed Kind 2 (Crystalline Cyan)').toBe(2);
      expect(s.reticleCounterplayBreakMs, '1b: burst duration 220ms').toBeCloseTo(220, 2);
      expect(s.reticleCounterplayBreakVisualActive).toBe(true);
      expect(s.reticleCounterplayBreakCooldownMs, '1b: refractory pinned at 340ms').toBeCloseTo(340, 2);
      const audioPassedTetherBreak = consumeAudioSpy.mock.calls.some(([evs]) =>
        evs.some(
          (ev) =>
            ev.type === 'boss_ability' &&
            ev.abilityKind === 'shield_tether' &&
            ev.phase === 'trigger' &&
            ev.value === 0 &&
            ev.counterplayBreak === true,
        ),
      );
      expect(audioPassedTetherBreak, '1b: genuine tether break forwarded to soundEngine (not suppressed)').toBe(true);

      s.fxGfx.clear();
      s.renderWorld(1);
      const cyan = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(cyan.backing, '1b: 8 dark backing triangles').toHaveLength(8);
      expect(cyan.fg, '1b: 8 Crystalline Cyan foreground triangles').toHaveLength(8);
      expect(cyan.fg[0]!.color, '1b: distinct color from Imperial Gold').not.toBe(gold.fg[0]!.color);
      const [cR, cG, cB] = unpackHex(cyan.fg[0]!.color);
      expect(cB, '1b: Crystalline Cyan is cool cyan (B > R + 80)').toBeGreaterThan(cR + 80);
      expect(cG, '1b: Crystalline Cyan has bright cyan green channel').toBeGreaterThan(cR + 60);

      // 1c. Same-tick dedupe & deterministic priority: Kind 1 (charge_interrupt) wins regardless of event order
      for (const batch of [
        [
          makeBossAbilityEv('shield_tether', 'trigger', { value: 0, counterplayBreak: true }),
          makeBossAbilityEv('charge_interrupt', 'trigger', { value: 150 }),
        ],
        [
          makeBossAbilityEv('charge_interrupt', 'trigger', { value: 150 }),
          makeBossAbilityEv('shield_tether', 'trigger', { value: 0, counterplayBreak: true }),
          makeBossAbilityEv('charge_interrupt', 'trigger', { value: 180 }),
        ],
      ] as const) {
        s.startNewRun(9503);
        s.reticleCounterplayBreakCooldownMs = 0;
        s.sim = makeCombatSim('ridgebreaker', 9503);
        s.consumeSimEvents(batch);
        expect(s.reticleCounterplayBreakKind, '1c: Kind 1 priority regardless of order').toBe(1);
        expect(s.reticleCounterplayBreakMs).toBeCloseTo(220, 2);
        expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 2);
      }

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('2. NEVER triggers Kind 2 on natural/breach/non-counterplay shield_tether expiry (counterplayBreak !== true) or non-break boss abilities / telegraphs', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      // 2a. Live sim non-counterplay tether expiry (escort breaches defense line -> counterplayBreak: false)
      s.sim = makeCombatSim('ridgebreaker', 9510);
      const boss = makeVeilcasterBoss(910, TURRET_X, 240);
      const breachingEscort = makeTetherEscort(911, boss.id, ROAD_LEFT + 20, DEFENSE_LINE_Y - 1, 500, 300);
      s.sim.ashers = [boss, breachingEscort];
      s.aimX = TURRET_X;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      const consumeAudioSpy = vi.spyOn(s.soundEngine, 'consumeSimEvents');

      let nowMs = 2000;
      scene.update(nowMs, 1);
      nowMs += fixedDtMs;
      scene.update(nowMs, fixedDtMs);

      const sawNonCounterplayBreak = s.sim.lastEvents.some(
        (ev) =>
          ev.type === 'boss_ability' &&
          ev.abilityKind === 'shield_tether' &&
          ev.phase === 'trigger' &&
          ev.value === 0 &&
          ev.counterplayBreak === false,
      );
      expect(sawNonCounterplayBreak, '2a: live sim emitted non-counterplay tether expiry (counterplayBreak: false)').toBe(true);
      expect(s.reticleCounterplayBreakMs, '2a: MUST NOT arm burst on breach expiry').toBe(0);
      expect(s.reticleCounterplayBreakKind).toBe(0);
      expect(s.reticleCounterplayBreakVisualActive).toBe(false);
      const audioForwardedNonCounterplay = consumeAudioSpy.mock.calls.some(([evs]) =>
        evs.some(
          (ev) =>
            ev.type === 'boss_ability' &&
            ev.abilityKind === 'shield_tether' &&
            ev.phase === 'trigger' &&
            ev.value === 0,
        ),
      );
      expect(audioForwardedNonCounterplay, '2a: audio-visual parity (non-counterplay tether expiry filtered out of soundEngine)').toBe(false);

      s.fxGfx.clear();
      s.renderWorld(1);
      const breachWing = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(breachWing.backing).toHaveLength(0);
      expect(breachWing.fg).toHaveLength(0);

      // 2b. Exhaustive non-trigger event rejection matrix
      const rejectedEvents: readonly BossAbilityEvent[] = [
        makeBossAbilityEv('shield_tether', 'trigger', { value: 0, counterplayBreak: false }),
        makeBossAbilityEv('shield_tether', 'trigger', { value: 0 }), // counterplayBreak omitted (undefined)
        makeBossAbilityEv('shield_tether', 'trigger', { value: 2, counterplayBreak: true }), // lock, not break
        makeBossAbilityEv('shield_tether', 'telegraph', { value: 0, counterplayBreak: true }),
        makeBossAbilityEv('charge_interrupt', 'telegraph', { value: 0 }),
        makeBossAbilityEv('heat_flare', 'telegraph'),
        makeBossAbilityEv('heat_flare', 'telegraph', { value: 0, counterplayBreak: true }),
        makeBossAbilityEv('heat_flare', 'trigger'),
        makeBossAbilityEv('heat_flare', 'trigger', { value: 0, counterplayBreak: false }),
        makeBossAbilityEv('lunge_surge', 'telegraph'),
        makeBossAbilityEv('lunge_surge', 'trigger'),
        makeBossAbilityEv('summon', 'trigger'),
        makeBossAbilityEv('ranged_barrage', 'telegraph'),
        makeBossAbilityEv('ranged_barrage', 'trigger'),
        makeBossAbilityEv('rule_override', 'telegraph'),
        makeBossAbilityEv('rule_override', 'trigger'),
      ];

      for (const ev of rejectedEvents) {
        s.startNewRun(9511);
        s.sim = makeCombatSim('ridgebreaker', 9511);
        s.consumeSimEvents([ev]);
        expect(
          s.reticleCounterplayBreakMs,
          `2b: rejected ${ev.abilityKind}/${ev.phase}/v=${ev.value}/cb=${String(ev.counterplayBreak)}`,
        ).toBe(0);
        expect(s.reticleCounterplayBreakKind).toBe(0);
        expect(s.reticleCounterplayBreakVisualActive).toBe(false);
      }

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('3. verifies exact outer-upper wing-chevron geometry (cy=-10.8, halfH=1.9, wingOffset=31.1+popPx, apexOffset=wingOffset+2.2) & exact 0.000000 px² overlap against ALL 10 reticle/HUD/tether zones and road/touch bounds', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ridgebreaker', 9520);
      s.onboardingFlow.syncExternalProgress({
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      });
      s.bannerTimerMs = 0;
      s.bannerLabel.visible = false;
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.prefersReducedMotion = false;
      s.fxGfx.recordTriangles = true;
      s.hudGfx.recordTriangles = true;

      // 3a. Exact geometry, outward pop progression (reducedMotion=false vs true), 0.000000 px² self-overlap, 100% backing enclosure
      const halfH = 1.9;
      const dxArm = 2.2;
      const armLen = Math.hypot(halfH, dxArm);
      const backHalfThick = 1.6; // w = 3.2
      const fgHalfThick = 0.8; // w = 1.6
      const backNy = backHalfThick * (dxArm / armLen);
      const backNx = backHalfThick * (halfH / armLen);
      const backMiterX = backHalfThick * (armLen / halfH);
      const fgMiterX = fgHalfThick * (armLen / halfH);

      for (const reducedMotion of [false, true] as const) {
        s.prefersReducedMotion = reducedMotion;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion };
        for (const remMs of [220, 165, 110, 55, 1] as const) {
          const progress = 1 - remMs / 220;
          const expectedPop = reducedMotion ? 0 : 1.6 * (1 - progress);
          const expectedWingOff = 31.1 + expectedPop;
          const expectedApexOff = expectedWingOff + 2.2;

          s.reticleCounterplayBreakKind = 1;
          s.reticleCounterplayBreakMs = remMs;
          s.reticleCounterplayBreakVisualActive = true;
          s.reticleCounterplayBreakCooldownMs = 340;
          s.fxGfx.clear();
          s.renderWorld(1);

          const rx = s.lastReticleX;
          const ry = s.lastReticleY;
          const w = classifyWingChevronTris(s.fxGfx.triangles, rx, ry);
          expect(w.backing, `rm=${reducedMotion} rem=${remMs}: 8 backing tris`).toHaveLength(8);
          expect(w.fg, `rm=${reducedMotion} rem=${remMs}: 8 fg tris`).toHaveLength(8);

          // Exact self-overlap === 0.000000 px² and 100.0000% fg containment in dark backing
          expect(totalTriOverlapArea(w.backing)).toBeLessThanOrEqual(1e-6);
          expect(totalTriOverlapArea(w.fg)).toBeLessThanOrEqual(1e-6);
          expect(
            Math.abs(totalTriArea(w.fg) - triPairGroupOverlapArea(w.fg, w.backing)),
            `rm=${reducedMotion} rem=${remMs}: 100% fg area enclosed inside dark backing`,
          ).toBeLessThanOrEqual(1e-4);

          // Exact vertical center cy = ry - 10.8, exact backing & foreground horizontal envelope
          const rightBackXs = w.rightBacking.flatMap((t) => [t.x0 - rx, t.x1 - rx, t.x2 - rx]);
          const rightBackYs = w.rightBacking.flatMap((t) => [t.y0 - ry, t.y1 - ry, t.y2 - ry]);
          const leftBackXs = w.leftBacking.flatMap((t) => [t.x0 - rx, t.x1 - rx, t.x2 - rx]);
          const rightFgXs = w.rightFg.flatMap((t) => [t.x0 - rx, t.x1 - rx, t.x2 - rx]);

          expect(Math.min(...rightBackXs)).toBeCloseTo(expectedWingOff - backNx, 4);
          expect(Math.max(...rightBackXs)).toBeCloseTo(expectedApexOff + backMiterX, 4);
          expect(Math.min(...leftBackXs)).toBeCloseTo(-(expectedApexOff + backMiterX), 4);
          expect(Math.max(...leftBackXs)).toBeCloseTo(-(expectedWingOff - backNx), 4);
          expect(Math.max(...rightFgXs)).toBeCloseTo(expectedApexOff + fgMiterX, 4);
          expect(Math.min(...rightBackYs)).toBeCloseTo(-10.8 - halfH - backNy, 4);
          expect(Math.max(...rightBackYs)).toBeCloseTo(-10.8 + halfH + backNy, 4);
          expect((Math.min(...rightBackYs) + Math.max(...rightBackYs)) * 0.5).toBeCloseTo(-10.8, 4);
        }
      }

      // 3b. Simultaneous Zones 1..7 (non-overheated): center bore chamber arc/pip, max-recoil cardinal bars,
      //     ALL 5 hit-confirm diagonal tiers, r=10 base ring + thermal arc + redline notch,
      //     cool-vent chevrons (at peak 2.2px snap!), overheat unlock ring, throttle-shift chevrons (dir=+1 & -1)
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      const rbInterval = 1 / s.sim.turret.spec.fireRate;
      const maxHeat = s.sim.turret.spec.maxHeat;
      s.sim.turret.heat = maxHeat * 0.92;
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.recoil = 1; // max 3.0px Redline recoil kick!
      s.renderInterp.snap(s.sim);
      s.spaceKey!.isDown = true;
      s.overheatUnlockReticleMs = 180;

      for (const shiftDir of [-1, 1] as const) {
        for (const coolEngageMs of [0, 80, 160] as const) {
          for (const hitKind of [1, 3, 5] as const) {
            for (const breakRemMs of [220, 110, 1] as const) {
              s.manualCoolEngageMs = coolEngageMs;
              s.reticleThrottleShiftDir = shiftDir;
              s.reticleThrottleShiftMs = 160;
              s.reticleHitConfirmKind = hitKind;
              s.reticleHitConfirmTotalMs = 145;
              s.reticleHitConfirmMs = 145;
              s.sim.turret.fireCooldown = rbInterval * 0.45;
              s.reticleCounterplayBreakKind = breakRemMs === 110 ? 2 : 1;
              s.reticleCounterplayBreakMs = breakRemMs;
              s.reticleCounterplayBreakVisualActive = true;
              s.reticleCounterplayBreakCooldownMs = 340;

              s.fxGfx.clear();
              s.renderWorld(1);
              const rx = s.lastReticleX;
              const ry = s.lastReticleY;
              const wing = classifyWingChevronTris(s.fxGfx.triangles, rx, ry);
              const wingAll = [...wing.backing, ...wing.fg];
              expect(wingAll).toHaveLength(16);

              const wingSet = new Set<TriRec>(wingAll);
              const otherReticleTris = s.fxGfx.triangles.filter((t) => !wingSet.has(t));
              const cardinalBarTris = s.fxGfx.rects
                .filter((r) => Math.hypot(r.x + r.w * 0.5 - rx, r.y + r.h * 0.5 - ry) <= 30)
                .flatMap(rectToTris);

              expect(otherReticleTris.length).toBeGreaterThan(80);
              expect(cardinalBarTris.length).toBe(16);
              expect(
                triPairGroupOverlapArea(wingAll, otherReticleTris),
                `dir=${shiftDir} cool=${coolEngageMs} hit=${hitKind} rem=${breakRemMs}: 0.000000 px² overlap vs ALL other reticle tris`,
              ).toBeLessThanOrEqual(1e-6);
              expect(
                triPairGroupOverlapArea(wingAll, cardinalBarTris),
                `dir=${shiftDir} cool=${coolEngageMs} hit=${hitKind} rem=${breakRemMs}: 0.000000 px² overlap vs max-recoil cardinal bars`,
              ).toBeLessThanOrEqual(1e-6);
            }
          }
        }
      }

      // 3c. Zone 6 (overheated): overheat lock-X + r=18 cooldown ring + overheatReticleLabel (below & tightly flipped above)
      s.spaceKey!.isDown = false;
      s.overheatUnlockReticleMs = 0;
      s.reticleThrottleShiftMs = 0;
      s.reticleHitConfirmMs = 0;
      s.sim.turret.overheated = true;
      s.sim.turret.heat = maxHeat * 0.9;
      s.reticleCounterplayBreakKind = 1;
      s.reticleCounterplayBreakMs = 220;
      s.reticleCounterplayBreakVisualActive = true;
      s.reticleCounterplayBreakCooldownMs = 340;
      for (const aimY of [360, 810] as const) {
        s.aimX = 270;
        s.aimY = aimY;
        s.fxGfx.clear();
        s.renderWorld(1);
        const rx = s.lastReticleX;
        const ry = s.lastReticleY;
        const wing = classifyWingChevronTris(s.fxGfx.triangles, rx, ry);
        const wingAll = [...wing.backing, ...wing.fg];
        expect(wingAll, `overheated aimY=${aimY}: still renders cleanly`).toHaveLength(16);
        const wingSet = new Set<TriRec>(wingAll);
        const overheatTris = s.fxGfx.triangles.filter((t) => !wingSet.has(t));
        expect(triPairGroupOverlapArea(wingAll, overheatTris)).toBeLessThanOrEqual(1e-6);

        // Verify clearance vs overheatReticleLabel bounding box
        expect(s.overheatReticleLabel.visible).toBe(true);
        const lblHalfW = Math.max(40, s.overheatReticleLabel.width * 0.5);
        const lblHalfH = Math.max(8, s.overheatReticleLabel.height * 0.5);
        const lblTris = rectToTris({
          x: s.overheatReticleLabel.x - lblHalfW,
          y: s.overheatReticleLabel.y - lblHalfH,
          w: lblHalfW * 2,
          h: lblHalfH * 2,
          color: 0xffffff,
          alpha: 1,
        });
        expect(
          triPairGroupOverlapArea(wingAll, lblTris),
          `overheated aimY=${aimY}: 0.000000 px² overlap vs overheatReticleLabel`,
        ).toBeLessThanOrEqual(1e-6);
      }
      s.sim.turret.overheated = false;

      // 3d. Zones 8, 9, 10: Touch Aim Tether (hudGfx), Top HUD / Boss HP / Live Law Badge / Banners, Bottom Bar & Road/Touch X clamps
      for (const [label, expectedMinY, hudBottomY, bossBarOn, lawOn] of [
        ['Top HUD (y<=67)', 85, 67, false, false],
        ['Boss HP (y<=111.5)', 126, 111.5, true, false],
        ['Live Law Badge (y<=129)', 146, 129, true, true],
      ] as const) {
        const bp = s.bossPresentation.getState();
        bp.bar.visible = bossBarOn;
        bp.bar.alpha = bossBarOn ? 1 : 0;
        s.bossLawBadgeVisible = lawOn;
        s.aimX = 270;
        s.aimY = 10;
        s.reticleCounterplayBreakMs = 220;
        s.reticleCounterplayBreakVisualActive = true;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.lastReticleY, `${label}: clampedReticleY`).toBeCloseTo(expectedMinY, 2);
        const wing = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        const minY = Math.min(...wing.backing.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(minY, `${label}: minY (${minY.toFixed(3)}) strictly clears ${hudBottomY}`).toBeGreaterThan(
          hudBottomY + 0.5,
        );
      }

      // Banner plate clearance
      const bp = s.bossPresentation.getState();
      bp.bar.visible = false;
      bp.bar.alpha = 0;
      s.bossLawBadgeVisible = false;
      s.bannerTimerMs = 1500;
      s.bannerSubtitleText = 'BOSS PHASE';
      s.bannerLabel.visible = true;
      s.bannerLabel.alpha = 1;
      const plateBottom = s.getBannerPlateBottomY();
      s.aimX = 270;
      s.aimY = 10;
      s.fxGfx.clear();
      s.renderWorld(1);
      const bannerWing = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(Math.min(...bannerWing.backing.flatMap((t) => [t.y0, t.y1, t.y2]))).toBeGreaterThan(
        plateBottom + 5,
      );
      s.bannerTimerMs = 0;
      s.bannerSubtitleText = '';
      s.bannerLabel.visible = false;

      // Bottom bar (y >= 906) & road / touch horizontal clamps [38, 502] and [ROAD_LEFT, ROAD_RIGHT] strictly inside [0, 540]
      s.aimX = 270;
      s.aimY = 950;
      s.fxGfx.clear();
      s.renderWorld(1);
      const botWing = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
      expect(Math.max(...botWing.backing.flatMap((t) => [t.y0, t.y1, t.y2]))).toBeLessThan(850);

      for (const clampX of [38, ROAD_LEFT, ROAD_RIGHT, 502] as const) {
        s.aimX = clampX;
        s.aimY = 360;
        s.reticleCounterplayBreakMs = 220; // peak outward pop
        s.reticleCounterplayBreakVisualActive = true;
        s.fxGfx.clear();
        s.renderWorld(1);
        const edgeWing = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        const xs = edgeWing.backing.flatMap((t) => [t.x0, t.x1, t.x2]);
        expect(Math.min(...xs), `clampX=${clampX}: minX > 0`).toBeGreaterThan(0.5);
        expect(Math.max(...xs), `clampX=${clampX}: maxX < ${WORLD_WIDTH}`).toBeLessThan(WORLD_WIDTH - 0.5);
      }

      // Touch Aim Tether (hudGfx) zero overlap across center & off-center top clamps
      for (const [rawX, rawY] of [
        [270, 442],
        [60, 120],
        [480, 120],
        [150, 720],
      ] as const) {
        s.touchTracker.onPointerDown({
          pointerId: 1,
          x: rawX,
          y: rawY,
          wasTouch: true,
          role: 'aim',
          nowMs: 1000,
        });
        const pt = s.touchTracker.getLastAimPoint();
        s.aimX = pt.x;
        s.aimY = pt.y;
        s.sim.turret.aimAngle = Math.atan2(s.aimY - s.sim.turret.y, s.aimX - s.sim.turret.x);
        s.renderInterp.snap(s.sim);
        s.reticleCounterplayBreakMs = 220;
        s.reticleCounterplayBreakVisualActive = true;
        s.fxGfx.clear();
        s.renderWorld(1);
        s.hudGfx.clear();
        s.renderHud();
        const wing = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        const tetherDiamondTris = s.hudGfx.triangles.filter(
          (tri) => tri.color === 0x0d1015 && Math.abs(tri.alpha - 0.88) < 1e-4,
        );
        const tetherTickTris = s.hudGfx.rects
          .filter(
            (r) =>
              r.color === 0x0d1015 &&
              Math.abs(r.alpha - 0.88) < 1e-4 &&
              Math.abs(r.w - 4) < 1e-4 &&
              Math.abs(r.h - 6) < 1e-4,
          )
          .flatMap(rectToTris);
        expect(tetherDiamondTris).toHaveLength(2);
        expect(
          triPairGroupOverlapArea([...wing.backing, ...wing.fg], [...tetherDiamondTris, ...tetherTickTris]),
          `touch (${rawX},${rawY}): 0.000000 px² overlap vs Touch Aim Tether`,
        ).toBeLessThanOrEqual(1e-6);
        s.touchTracker.onPointerUp(1, 1020);
      }

      s.fxGfx.recordTriangles = false;
      s.hudGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('4. maintains Zero-GC WebGL fast path (0 strokePath, 0 fillPath, 0 arc) and exact Canvas2D fallback parity for both Kind 1 & Kind 2', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ridgebreaker', 9530);
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      const origFillTriangle = s.fxGfx.fillTriangle;

      for (const kind of [1, 2] as const) {
        for (const remMs of [220, 110, 10] as const) {
          s.reticleCounterplayBreakKind = kind;
          s.reticleCounterplayBreakMs = remMs;
          s.reticleCounterplayBreakVisualActive = true;
          s.reticleCounterplayBreakCooldownMs = 340;

          // WebGL fast path
          s.fxGfx.fillTriangle = origFillTriangle;
          s.fxGfx.recordTriangles = true;
          s.fxGfx.recordPaths = false;
          s.fxGfx.clear();
          s.renderWorld(1);
          expect(s.fxGfx.strokePathCalls, `WebGL k=${kind} rem=${remMs}: 0 strokePath`).toBe(0);
          expect(s.fxGfx.fillPathCalls, `WebGL k=${kind} rem=${remMs}: 0 fillPath`).toBe(0);
          expect(s.fxGfx.arcCalls, `WebGL k=${kind} rem=${remMs}: 0 arc`).toBe(0);

          const rx = s.lastReticleX;
          const ry = s.lastReticleY;
          const webgl = classifyWingChevronTris(s.fxGfx.triangles, rx, ry);
          expect(webgl.backing).toHaveLength(8);
          expect(webgl.fg).toHaveLength(8);
          const webglColor = webgl.fg[0]!.color;
          const webglAlpha = webgl.fg[0]!.alpha;
          const webglBackAlpha = webgl.backing[0]!.alpha;

          // Canvas2D fallback
          (s.fxGfx as unknown as { fillTriangle: unknown }).fillTriangle = undefined;
          s.fxGfx.recordTriangles = false;
          s.fxGfx.recordPaths = true;
          s.fxGfx.clear();
          s.renderWorld(1);
          expect(s.fxGfx.arcCalls, `Canvas2D k=${kind} rem=${remMs}: 0 arc`).toBe(0);

          const progress = 1 - remMs / 220;
          const wingOff = 31.1 + 1.6 * (1 - progress);
          const apexOff = wingOff + 2.2;
          const cy = ry - 10.8;

          const backPath = s.fxGfx.strokedPaths.find(
            (p) =>
              Math.abs(p.width - 3.2) < 1e-4 &&
              p.color === 0x090b10 &&
              Math.abs(p.alpha - webglBackAlpha) < 1e-4 &&
              p.points.length === 6,
          );
          expect(backPath, `Canvas2D k=${kind} rem=${remMs}: matching dark backing path`).toBeDefined();

          const fgPath = s.fxGfx.strokedPaths.find(
            (p) =>
              Math.abs(p.width - 1.6) < 1e-4 &&
              p.color === webglColor &&
              Math.abs(p.alpha - webglAlpha) < 1e-4 &&
              p.points.length === 6,
          );
          expect(fgPath, `Canvas2D k=${kind} rem=${remMs}: matching fg path`).toBeDefined();

          // Exact 6 vertices (< left chevron + > right chevron) match WebGL centerline
          expect(fgPath!.points[0]!.x).toBeCloseTo(rx - wingOff, 4);
          expect(fgPath!.points[0]!.y).toBeCloseTo(cy - 1.9, 4);
          expect(fgPath!.points[1]!.x).toBeCloseTo(rx - apexOff, 4);
          expect(fgPath!.points[1]!.y).toBeCloseTo(cy, 4);
          expect(fgPath!.points[2]!.x).toBeCloseTo(rx - wingOff, 4);
          expect(fgPath!.points[2]!.y).toBeCloseTo(cy + 1.9, 4);
          expect(fgPath!.points[3]!.x).toBeCloseTo(rx + wingOff, 4);
          expect(fgPath!.points[3]!.y).toBeCloseTo(cy - 1.9, 4);
          expect(fgPath!.points[4]!.x).toBeCloseTo(rx + apexOff, 4);
          expect(fgPath!.points[4]!.y).toBeCloseTo(cy, 4);
          expect(fgPath!.points[5]!.x).toBeCloseTo(rx + wingOff, 4);
          expect(fgPath!.points[5]!.y).toBeCloseTo(cy + 1.9, 4);
        }
      }

      s.fxGfx.fillTriangle = origFillTriangle;
      s.fxGfx.recordTriangles = false;
      s.fxGfx.recordPaths = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('5. satisfies 74-surface WCAG 2.1 AA (CR >= 4.5:1 across all 72 asphalt/aura surfaces + #FFFDF7 hit-flash + #FFFFFF, all 8 Flash tiers, strict monotonicity, |ΔL| < 0.085, static reducedMotion hold)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ridgebreaker', 9540);
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      const surfaces = buildAll74Surfaces();
      expect(surfaces).toHaveLength(74);

      const flashTiers = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.01 },
        { flashEnabled: true, flashIntensity: 0.15 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 0.75 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ] as const;

      const sampleWing = (
        kind: 1 | 2,
        remMs: number,
        tier: (typeof flashTiers)[number],
        reducedMotion = false,
        prefersRM = false,
      ) => {
        s.reticleCounterplayBreakKind = kind;
        s.reticleCounterplayBreakMs = remMs;
        s.reticleCounterplayBreakVisualActive = true;
        s.reticleCounterplayBreakCooldownMs = 340;
        s.prefersReducedMotion = prefersRM;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...tier, reducedMotion };
        s.fxGfx.clear();
        s.renderWorld(1);
        const w = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(w.backing).toHaveLength(8);
        expect(w.fg).toHaveLength(8);
        const maxRightX = Math.max(...w.rightBacking.flatMap((t) => [t.x0, t.x1, t.x2])) - s.lastReticleX;
        return {
          backColor: w.backing[0]!.color,
          backAlpha: w.backing[0]!.alpha,
          color: w.fg[0]!.color,
          alpha: w.fg[0]!.alpha,
          maxRightX,
        };
      };

      const goldPeak = flashTiers.map((t) => sampleWing(1, 220, t));
      const goldTail = flashTiers.map((t) => sampleWing(1, 1, t));
      const cyanPeak = flashTiers.map((t) => sampleWing(2, 220, t));
      const cyanTail = flashTiers.map((t) => sampleWing(2, 1, t));

      for (const surf of surfaces) {
        for (const [label, series] of [
          ['gold_peak', goldPeak],
          ['gold_tail', goldTail],
          ['cyan_peak', cyanPeak],
          ['cyan_tail', cyanTail],
        ] as const) {
          let prevF = -1;
          let prev8 = -1;
          for (let i = 0; i < series.length; i += 1) {
            const samp = series[i]!;
            expect(samp.backColor).toBe(0x090b10);
            expect(samp.backAlpha).toBeGreaterThanOrEqual(0.9);
            const backF = blendF(samp.backColor, samp.backAlpha, surf.rgbF);
            const back8 = blend8(samp.backColor, samp.backAlpha, surf.rgb8);
            const lumBackF = rgbLum(backF);
            const lumBack8 = rgbLum(back8);
            const lF = rgbLum(blendF(samp.color, samp.alpha, backF));
            const l8 = rgbLum(blend8(samp.color, samp.alpha, back8));
            expect(
              contrastRatio(lF, lumBackF),
              `${label} ${surf.label} tier=${i} float CR >= 4.5`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(
              contrastRatio(l8, lumBack8),
              `${label} ${surf.label} tier=${i} 8-bit CR >= 4.5`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(lF).toBeGreaterThanOrEqual(prevF - 1e-9);
            expect(l8).toBeGreaterThanOrEqual(prev8 - 1e-9);
            prevF = lF;
            prev8 = l8;
          }
        }

        const backF = blendF(0x090b10, goldPeak[0]!.backAlpha, surf.rgbF);
        const back8 = blend8(0x090b10, goldPeak[0]!.backAlpha, surf.rgb8);
        const transitionPairs = [
          [goldPeak[0]!, goldPeak[7]!],
          [cyanPeak[0]!, cyanPeak[7]!],
          [goldTail[7]!, goldPeak[7]!],
          [cyanTail[7]!, cyanPeak[7]!],
          [goldPeak[7]!, cyanPeak[7]!],
          [goldPeak[0]!, cyanPeak[0]!],
          [goldPeak[7]!, cyanPeak[0]!],
          [cyanPeak[7]!, goldPeak[0]!],
        ] as const;
        for (const [a, b] of transitionPairs) {
          const dLF = Math.abs(
            rgbLum(blendF(b.color, b.alpha, backF)) - rgbLum(blendF(a.color, a.alpha, backF)),
          );
          const dL8 = Math.abs(
            rgbLum(blend8(b.color, b.alpha, back8)) - rgbLum(blend8(a.color, a.alpha, back8)),
          );
          expect(dLF, `${surf.label}: float |ΔL| < 0.085`).toBeLessThan(0.085);
          expect(dL8, `${surf.label}: 8-bit |ΔL| < 0.085`).toBeLessThan(0.085);
        }
      }

      // Reduced motion (prefersReducedMotion OR accessibility.reducedMotion): static pop=0, static color, static alpha
      for (const rmCase of [
        { kind: 1 as const, reducedMotion: true, prefersRM: false },
        { kind: 1 as const, reducedMotion: false, prefersRM: true },
        { kind: 2 as const, reducedMotion: true, prefersRM: false },
        { kind: 2 as const, reducedMotion: false, prefersRM: true },
      ]) {
        const s0 = sampleWing(rmCase.kind, 220, flashTiers[7], rmCase.reducedMotion, rmCase.prefersRM);
        const s1 = sampleWing(rmCase.kind, 110, flashTiers[7], rmCase.reducedMotion, rmCase.prefersRM);
        const s2 = sampleWing(rmCase.kind, 1, flashTiers[7], rmCase.reducedMotion, rmCase.prefersRM);
        expect(s0.color).toBe(s1.color);
        expect(s1.color).toBe(s2.color);
        expect(s0.alpha).toBeCloseTo(s1.alpha, 6);
        expect(s1.alpha).toBeCloseTo(s2.alpha, 6);
        expect(s0.maxRightX).toBeCloseTo(s1.maxRightX, 5);
        expect(s1.maxRightX).toBeCloseTo(s2.maxRightX, 5);
      }

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('6. enforces 340ms post-exit refractory cooldown (pinned while active, decays ONLY while inactive, <= 3 Hz / <= 6 opposing transitions in every 1000ms sliding window, plus mid-burst Kind refresh & Armory toggle protection)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      // 6a. Cooldown stays pinned at 340ms across entire 220ms burst AND on exact exit frame, then decays monotonically while inactive
      s.sim = makeCombatSim('ridgebreaker', 9550);
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      s.consumeSimEvents([makeBossAbilityEv('charge_interrupt', 'trigger')]);
      expect(s.reticleCounterplayBreakMs).toBeCloseTo(220, 3);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 3);
      expect(s.reticleCounterplayBreakVisualActive).toBe(true);

      // Step 200ms (still active: 20ms left) -> cooldown remains pinned at 340ms!
      for (let k = 0; k < 10; k += 1) {
        s.updateVisualEffects(20, 20, 0, 20);
        s.fxGfx.clear();
        s.renderWorld(1);
        const w = classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(w.backing, `active step ${k}: visible`).toHaveLength(8);
        expect(s.reticleCounterplayBreakCooldownMs, `active step ${k}: pinned at 340ms`).toBeCloseTo(340, 3);
      }
      expect(s.reticleCounterplayBreakMs).toBeCloseTo(20, 3);

      // Exit frame (25ms > 20ms remaining) -> expires cleanly, cooldown STILL pinned at 340ms on exit frame!
      s.updateVisualEffects(25, 25, 0, 25);
      expect(s.reticleCounterplayBreakMs).toBe(0);
      expect(s.reticleCounterplayBreakKind).toBe(0);
      expect(s.reticleCounterplayBreakVisualActive).toBe(false);
      expect(s.reticleCounterplayBreakCooldownMs, 'exit frame keeps full 340ms refractory').toBeCloseTo(340, 3);

      // Blocked throughout the 340ms refractory window
      s.updateVisualEffects(330, 330, 0, 330);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(10, 3);
      s.consumeSimEvents([makeBossAbilityEv('shield_tether', 'trigger', { value: 0, counterplayBreak: true })]);
      expect(s.reticleCounterplayBreakMs, 'blocked while 10ms refractory remains').toBe(0);
      expect(s.reticleCounterplayBreakVisualActive).toBe(false);

      // Once remaining 10ms elapses, next break arms cleanly!
      s.updateVisualEffects(10, 10, 0, 10);
      expect(s.reticleCounterplayBreakCooldownMs).toBe(0);
      s.consumeSimEvents([makeBossAbilityEv('shield_tether', 'trigger', { value: 0, counterplayBreak: true })]);
      expect(s.reticleCounterplayBreakKind).toBe(2);
      expect(s.reticleCounterplayBreakMs).toBeCloseTo(220, 3);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 3);

      // 6b. Sliding 1000ms window anti-strobe proof under relentless 16.67ms & 50ms break spam across 2500ms
      for (const stepMs of [fixedDtMs, 50] as const) {
        s.startNewRun(9551);
        s.reticleCounterplayBreakCooldownMs = 0;
        s.sim = makeCombatSim('ridgebreaker', 9551);
        s.aimX = 270;
        s.aimY = 360;

        const transitions: Array<{ readonly timeMs: number; readonly kind: 'ON_TO_OFF' | 'OFF_TO_ON' }> = [];
        let prevVisible = false;
        let lastOffTimeMs = Number.NEGATIVE_INFINITY;
        let clockMs = 0;
        const totalSteps = Math.ceil(2500 / stepMs);

        for (let i = 0; i <= totalSteps; i += 1) {
          if (i > 0) {
            clockMs += stepMs;
            s.updateVisualEffects(stepMs, stepMs, 0, stepMs);
          }
          // Try to trigger a new counterplay break on alternating bursts right after expiry to maximize strobe frequency
          if (!prevVisible) {
            const ev =
              i % 2 === 0
                ? makeBossAbilityEv('charge_interrupt', 'trigger')
                : makeBossAbilityEv('shield_tether', 'trigger', { value: 0, counterplayBreak: true });
            s.consumeSimEvents([ev]);
          }
          s.fxGfx.clear();
          s.renderWorld(1);
          const visibleNow =
            classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY).backing.length > 0;
          if (!prevVisible && visibleNow) {
            if (Number.isFinite(lastOffTimeMs)) {
              expect(
                clockMs - lastOffTimeMs,
                `stepMs=${stepMs} t=${clockMs.toFixed(1)}ms: OFF->ON waits >= 340ms`,
              ).toBeGreaterThanOrEqual(340 - 1e-6);
            }
            transitions.push({ timeMs: clockMs, kind: 'OFF_TO_ON' });
          } else if (prevVisible && !visibleNow) {
            transitions.push({ timeMs: clockMs, kind: 'ON_TO_OFF' });
            lastOffTimeMs = clockMs;
          }
          prevVisible = visibleNow;
        }

        expect(transitions.length, `stepMs=${stepMs}: multiple full cycles verified`).toBeGreaterThanOrEqual(6);
        for (let i = 0; i < transitions.length; i += 1) {
          const winStart = transitions[i]!.timeMs;
          let count = 0;
          for (let j = i; j < transitions.length && transitions[j]!.timeMs < winStart + 1000 - 1e-6; j += 1) {
            count += 1;
          }
          expect(
            count,
            `stepMs=${stepMs} window [${winStart.toFixed(1)}, ${(winStart + 1000).toFixed(1)}): <= 6 opposing transitions (<= 3 Hz)`,
          ).toBeLessThanOrEqual(6);
        }
      }

      // 6c. Mid-burst Kind 1 -> Kind 2 refresh while ALREADY visible keeps active without blink and keeps cooldown pinned at 340ms
      s.startNewRun(9552);
      s.reticleCounterplayBreakCooldownMs = 0;
      s.sim = makeCombatSim('ridgebreaker', 9552);
      s.consumeSimEvents([makeBossAbilityEv('charge_interrupt', 'trigger')]);
      s.updateVisualEffects(80, 80, 0, 80);
      expect(s.reticleCounterplayBreakMs).toBeCloseTo(140, 3);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 3);
      s.consumeSimEvents([makeBossAbilityEv('shield_tether', 'trigger', { value: 0, counterplayBreak: true })]);
      expect(s.reticleCounterplayBreakKind).toBe(2);
      expect(s.reticleCounterplayBreakMs).toBeCloseTo(220, 3);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 3);
      expect(s.reticleCounterplayBreakVisualActive).toBe(true);

      // 6d. Rapid Armory open/close mid-burst enforces 340ms off-time refractory & decays safely via Armory update()
      let nowMs = 5000;
      scene.update(nowMs, fixedDtMs);
      s.openArmory(0);
      expect(s.armoryOpen).toBe(true);
      expect(s.reticleCounterplayBreakMs).toBe(0);
      expect(s.reticleCounterplayBreakKind).toBe(0);
      expect(s.reticleCounterplayBreakVisualActive).toBe(false);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(340, 3);

      nowMs += 40;
      scene.update(nowMs, 40);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(300, 3);

      s.closeArmoryResumeRun(false);
      s.consumeSimEvents([makeBossAbilityEv('charge_interrupt', 'trigger')]);
      expect(s.reticleCounterplayBreakMs, 'blocked on immediate post-Armory break while 300ms remains').toBe(0);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY).backing).toHaveLength(0);

      s.updateVisualEffects(300, 300, 0, 300);
      expect(s.reticleCounterplayBreakCooldownMs).toBe(0);
      s.consumeSimEvents([makeBossAbilityEv('charge_interrupt', 'trigger')]);
      expect(s.reticleCounterplayBreakMs).toBeCloseTo(220, 3);

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('7. hides cleanly on overlay/armory/non-combat, fails closed on backwards/NaN dt & corrupted state, resets across all 5+ lifecycle boundaries, and leaks 0 listeners on shutdown/destroy', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ridgebreaker', 9560);
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      // 7a. Hidden on armoryOpen & every non-combat phase
      s.reticleCounterplayBreakKind = 1;
      s.reticleCounterplayBreakMs = 200;
      s.reticleCounterplayBreakVisualActive = true;
      s.armoryOpen = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY).backing).toHaveLength(0);
      s.armoryOpen = false;

      for (const phase of ['intermission', 'upgrade', 'boss_intro', 'victory', 'defeat'] as const) {
        s.sim.phase = phase;
        s.reticleCounterplayBreakKind = 2;
        s.reticleCounterplayBreakMs = 200;
        s.reticleCounterplayBreakVisualActive = true;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(
          classifyWingChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY).backing,
          `phase=${phase}: 0 wing-chevron triangles`,
        ).toHaveLength(0);
      }
      s.sim.phase = 'combat';

      // 7b. Backwards / NaN / Infinity / 0 / negative dt fails closed across Armory update(), Combat update(), AND direct updateVisualEffects(16, 16, 0, bad)
      let nowMs = 6000;
      scene.update(nowMs, 16);
      s.reticleCounterplayBreakMs = 0;
      s.reticleCounterplayBreakKind = 0;
      s.reticleCounterplayBreakVisualActive = false;
      s.reticleCounterplayBreakCooldownMs = 300;
      s.openArmory(0);

      // Armory update(): backwards / NaN / Infinity / 0 / -16 -> 0 decay!
      scene.update(nowMs - 50, 50);
      expect(s.reticleCounterplayBreakCooldownMs, 'Armory backwards clock: 0 decay').toBeCloseTo(300, 3);
      for (const badDelta of [Number.NaN, Number.POSITIVE_INFINITY, 0, -16] as const) {
        scene.update(nowMs, badDelta);
        expect(
          s.reticleCounterplayBreakCooldownMs,
          `Armory update(nowMs, ${String(badDelta)}): 0 decay`,
        ).toBeCloseTo(300, 3);
      }
      // Forward 40ms in Armory -> decays by 40ms!
      nowMs += 40;
      scene.update(nowMs, 40);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(260, 3);

      s.openTurretShowcase('ridgebreaker', 'preview', false);
      expect(s.reticleCounterplayBreakCooldownMs, 'openTurretShowcase preserves refractory cooldown').toBeCloseTo(260, 3);
      s.closeArmoryResumeRun(false);

      // Combat update(): NaN / Infinity / 0 / -16 / backwards clock -> 0 decay!
      for (const badDelta of [Number.NaN, Number.POSITIVE_INFINITY, 0, -16] as const) {
        scene.update(nowMs, badDelta);
        expect(
          s.reticleCounterplayBreakCooldownMs,
          `Combat update(nowMs, ${String(badDelta)}): 0 decay`,
        ).toBeCloseTo(260, 3);
      }
      scene.update(nowMs - 50, 50);
      expect(s.reticleCounterplayBreakCooldownMs, 'Combat backwards clock: 0 decay').toBeCloseTo(260, 3);
      // Forward 20ms in Combat -> decays cleanly by 20ms!
      nowMs += 20;
      scene.update(nowMs, 20);
      expect(s.reticleCounterplayBreakCooldownMs, 'Combat forward 20ms decay').toBeCloseTo(240, 3);

      // Direct updateVisualEffects(16, 16, 0, NaN | Infinity | 0 | -50): MUST fail closed with 0 decay (NO rawDtMs fallback!)
      for (const badStrobeDt of [Number.NaN, Number.POSITIVE_INFINITY, 0, -50] as const) {
        s.updateVisualEffects(16, 16, 0, badStrobeDt);
        expect(
          s.reticleCounterplayBreakCooldownMs,
          `updateVisualEffects(16, 16, 0, ${String(badStrobeDt)}): 0 decay`,
        ).toBeCloseTo(240, 3);
      }
      s.updateVisualEffects(Number.NaN, Number.NaN, 0, Number.NaN);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(240, 3);
      s.updateVisualEffects(-50, -50, 0, -50);
      expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(240, 3);

      // Corrupted NaN/negative internal fields fail closed without throwing or emitting NaN vertices
      s.reticleCounterplayBreakMs = Number.NaN;
      s.reticleCounterplayBreakCooldownMs = Number.NaN;
      s.reticleCounterplayBreakKind = 1;
      expect(() => s.updateVisualEffects(16, 16, 0, 16)).not.toThrow();
      expect(() => s.renderWorld(1)).not.toThrow();
      expect(s.reticleCounterplayBreakMs).toBe(0);
      expect(s.reticleCounterplayBreakCooldownMs).toBe(0);
      expect(s.reticleCounterplayBreakKind).toBe(0);
      for (const t of s.fxGfx.triangles) {
        expect(Number.isFinite(t.x0) && Number.isFinite(t.y0)).toBe(true);
        expect(Number.isFinite(t.x1) && Number.isFinite(t.y1)).toBe(true);
        expect(Number.isFinite(t.x2) && Number.isFinite(t.y2)).toBe(true);
      }

      // 7c. Full lifecycle resets across all 5+ boundaries:
      // Live transitions clear active burst while preserving the 340ms anti-strobe refractory cooldown
      // (raising active bursts to 340ms and preserving inactive remaining cooldown);
      // direct resetReticleCounterplayBreakState() & shutdown zero every field including cooldown.
      for (const [label, resetAction] of [
        ['freezeEndPhaseVisuals(victory)', () => s.freezeEndPhaseVisuals('victory')],
        ['freezeEndPhaseVisuals(defeat)', () => s.freezeEndPhaseVisuals('defeat')],
        ['enterUpgradePhase', () => s.enterUpgradePhase()],
        ['startNewRun', () => s.startNewRun(9561)],
      ] as const) {
        s.reticleCounterplayBreakMs = 190;
        s.reticleCounterplayBreakKind = 2;
        s.reticleCounterplayBreakCooldownMs = 310;
        s.reticleCounterplayBreakVisualActive = true;
        resetAction();
        expect(s.reticleCounterplayBreakMs, `${label} (active): ms reset to 0`).toBe(0);
        expect(s.reticleCounterplayBreakKind, `${label} (active): kind reset to 0`).toBe(0);
        expect(
          s.reticleCounterplayBreakCooldownMs,
          `${label} (active): refractory floored at 340ms`,
        ).toBe(340);
        expect(s.reticleCounterplayBreakVisualActive, `${label} (active): visualActive reset to false`).toBe(false);

        s.reticleCounterplayBreakMs = 0;
        s.reticleCounterplayBreakKind = 0;
        s.reticleCounterplayBreakCooldownMs = 240;
        s.reticleCounterplayBreakVisualActive = false;
        resetAction();
        expect(
          s.reticleCounterplayBreakCooldownMs,
          `${label} (inactive): remaining refractory preserved at 240ms`,
        ).toBe(240);
      }

      for (const [label, hardResetAction] of [
        ['resetReticleCounterplayBreakState()', () => s.resetReticleCounterplayBreakState()],
        ['shutdown', () => scene.events.emit('shutdown')],
      ] as const) {
        s.reticleCounterplayBreakMs = 190;
        s.reticleCounterplayBreakKind = 2;
        s.reticleCounterplayBreakCooldownMs = 310;
        s.reticleCounterplayBreakVisualActive = true;
        hardResetAction();
        expect(s.reticleCounterplayBreakMs, `${label}: ms reset to 0`).toBe(0);
        expect(s.reticleCounterplayBreakKind, `${label}: kind reset to 0`).toBe(0);
        expect(s.reticleCounterplayBreakCooldownMs, `${label}: cooldown reset to 0`).toBe(0);
        expect(s.reticleCounterplayBreakVisualActive, `${label}: visualActive reset to false`).toBe(false);
      }

      // 7d. Zero leaked canvas/input listeners after shutdown + destroy
      let totalCanvasListeners = 0;
      for (const set of s.canvasListeners.values()) {
        totalCanvasListeners += set.size;
      }
      expect(totalCanvasListeners, '0 leaked canvas listeners after shutdown').toBe(0);
      expect(s.input.listenerCount(), '0 leaked input listeners after shutdown').toBe(0);

      // Fresh create() + destroy also resets cleanly with 0 leaks
      const scene2 = new AshtideScene();
      scene2.create();
      const s2 = scene2 as unknown as SceneProbe;
      expect(s2.reticleCounterplayBreakMs).toBe(0);
      expect(s2.reticleCounterplayBreakKind).toBe(0);
      expect(s2.reticleCounterplayBreakCooldownMs).toBe(0);
      expect(s2.reticleCounterplayBreakVisualActive).toBe(false);
      s2.reticleCounterplayBreakMs = 150;
      s2.reticleCounterplayBreakKind = 1;
      s2.reticleCounterplayBreakCooldownMs = 280;
      s2.reticleCounterplayBreakVisualActive = true;
      scene2.events.emit('destroy');
      expect(s2.reticleCounterplayBreakMs).toBe(0);
      expect(s2.reticleCounterplayBreakKind).toBe(0);
      expect(s2.reticleCounterplayBreakCooldownMs).toBe(0);
      expect(s2.reticleCounterplayBreakVisualActive).toBe(false);

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });
});
