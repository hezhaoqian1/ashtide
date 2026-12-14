import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  DEFAULT_ASHER_SPEC,
  TICK_RATE,
  TURRET_X,
  createSimState,
  turretDefToCreateSimOptions,
  type AsherSpec,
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
    public width = 60;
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

  class StubGraphics {
    public currentFillColor = 0;
    public currentFillAlpha = 1;
    public recordTriangles = false;
    public strokePathCalls = 0;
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
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.rects.length = 0;
      this.triangles.length = 0;
      this.strokePathCalls = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.currentFillColor = color;
      this.currentFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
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
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { this.strokePathCalls += 1; return this; }
    public fillPath(): this { return this; }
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

interface RecordingGfxProbe {
  recordTriangles: boolean;
  strokePathCalls: number;
  clear(): void;
  rects: RectRec[];
  triangles: TriRec[];
}

interface ParticleProbe {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  kind: 'spark' | 'shard' | 'steam';
  bright: boolean;
}

type SceneProbe = InstanceType<typeof MockSceneBase> & {
  sim: SimState;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  armoryOpen: boolean;
  prefersReducedMotion: boolean;
  wasManualCoolActive: boolean;
  manualCoolEngageMs: number;
  manualCoolSteamCooldownMs: number;
  manualCoolBarrelTwitchMs: number;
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
  renderInterp: {
    snap(sim: SimState): void;
  };
  hitstopController: {
    reset(): void;
  };
  lastHeatMode: string;
  spaceKey?: { isDown: boolean; emit: (ev: string, ...args: unknown[]) => void };
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  particles: ParticleProbe[];
  worldGfx: RecordingGfxProbe;
  fxGfx: RecordingGfxProbe;
  hudGfx: RecordingGfxProbe;
  touchTracker: {
    isCoolPadHeld(): boolean;
    getLastAimPoint(): { x: number; y: number };
    getActiveAimFinger(): { x: number; y: number; aimX: number; aimY: number } | null;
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
    playHeatVent(isKillVent?: boolean): boolean;
  };
  cameraShake: {
    addImpulse(mag: number, angle?: number, durationMs?: number): void;
  };
  isManualCoolEngaged(): boolean;
  updateVisualEffects(
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
  ): void;
  drawTurret(
    g: RecordingGfxProbe,
    fx: RecordingGfxProbe,
    renderAngle: number,
    renderRecoil: number,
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
  freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void;
  startNewRun(seed: number): void;
  closeArmoryResumeRun(fromPointerClick?: boolean): void;
  resetHeldInputs(): void;
  getBannerPlateBottomY(): number;
};

function makeStaticTideProvider(
  spec: AsherSpec,
  options: { readonly count: number; readonly startDelayTicks: number },
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `CoolVent 第 ${tide} 潮`,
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

function makeCombatSim(turretId: TurretId, seed: number, withAsher = true): SimState {
  const sim = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
    tideProvider: makeStaticTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0 },
      { count: 1, startDelayTicks: 9999 },
    ),
  });
  sim.phase = 'combat';
  sim.ashers = withAsher
    ? [
        {
          id: 901,
          kind: 'ashling',
          name: DEFAULT_ASHER_SPEC.name,
          archetype: DEFAULT_ASHER_SPEC.archetype,
          x: TURRET_X,
          y: 360,
          vx: 0,
          vy: 0,
          radius: 17,
          hp: 500,
          maxHp: 500,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 0,
          contactDamage: 10,
          reward: 5,
          formIndex: 0,
          hitFlashMs: 0,
          isBoss: false,
        },
      ]
    : [];
  sim.turret.overheated = false;
  sim.turret.heat = 60;
  return sim;
}

// ---------------------------------------------------------------------------
// Exact Sutherland-Hodgman Triangle Intersection & WCAG 2.1 SC 2.3.1 Helpers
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

function srgbToLin(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: readonly [number, number, number]): number {
  return 0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);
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

function buildAll72Surfaces() {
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
  return surfaces;
}

function collectCoolVentChevronTris(
  tris: readonly TriRec[],
  reticleX: number,
  reticleY: number,
): TriRec[] {
  return tris.filter((tri) => {
    const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
    const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
    const dx = Math.abs(cx - reticleX);
    const dy = cy - reticleY;
    return dx >= 19 && dx <= 29 && dy <= -7.5 && dy >= -14 && tri.alpha <= 0.35;
  });
}

function rectToTris(r: RectRec): [TriRec, TriRec] {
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

function triPairGroupOverlapArea(groupA: readonly TriRec[], groupB: readonly TriRec[]): number {
  let sum = 0;
  for (let i = 0; i < groupA.length; i += 1) {
    for (let j = 0; j < groupB.length; j += 1) {
      sum += triIntersectionArea(groupA[i]!, groupB[j]!);
    }
  }
  return sum;
}

describe('Manual Cool-Vent Immediate Pneumatic Engagement Feel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. fires playHeatVent(false) immediately on rising edge across Space/RMB/CoolPad without double-firing on sim tick, gates idle <10 heat, and respects LMB overriding Space', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      s.sim = makeCombatSim('ashrain', 8101);
      const ventSpy = vi.spyOn(s.soundEngine, 'playHeatVent');
      const shakeSpy = vi.spyOn(s.cameraShake, 'addImpulse');

      // Seed monotonic clock
      scene.update(1000, fixedDtMs);
      ventSpy.mockClear();
      shakeSpy.mockClear();

      // 1a. Space press with heat=60 -> fires IMMEDIATELY on sub-tick 4ms frame (before any sim tick!)
      s.sim.turret.heat = 60;
      s.spaceKey!.isDown = true;
      expect(s.isManualCoolEngaged()).toBe(true);
      scene.update(1004, 4);
      expect(ventSpy).toHaveBeenCalledTimes(1);
      expect(ventSpy).toHaveBeenLastCalledWith(false);
      expect(s.manualCoolEngageMs).toBe(160);
      expect(s.manualCoolBarrelTwitchMs).toBe(95);
      expect(s.wasManualCoolActive).toBe(true);

      // Next frame runs full sim tick while still held -> MUST NOT double-fire via recordSimHeatStep
      scene.update(1021, fixedDtMs);
      expect(ventSpy).toHaveBeenCalledTimes(1);
      expect(shakeSpy).not.toHaveBeenCalled();

      // Release Space
      s.spaceKey!.isDown = false;
      scene.update(1038, fixedDtMs);
      expect(s.wasManualCoolActive).toBe(false);

      // 1b. Space press on SAME frame as full sim tick (16.67ms) -> STILL strictly 1 call (no double-fire!)
      ventSpy.mockClear();
      s.sim.turret.heat = 58;
      s.spaceKey!.isDown = true;
      scene.update(1055, fixedDtMs);
      expect(ventSpy).toHaveBeenCalledTimes(1);
      expect(ventSpy).toHaveBeenLastCalledWith(false);
      s.spaceKey!.isDown = false;
      scene.update(1072, fixedDtMs);

      // 1c. Idle <10 heat Space tap -> arms visual engage/twitch but does NOT hiss
      ventSpy.mockClear();
      s.sim.turret.heat = 9.5;
      s.spaceKey!.isDown = true;
      scene.update(1080, 4);
      expect(ventSpy).not.toHaveBeenCalled();
      expect(s.manualCoolEngageMs).toBe(160);
      expect(s.manualCoolBarrelTwitchMs).toBe(95);
      s.spaceKey!.isDown = false;
      scene.update(1090, 10);

      // 1d. LMB overrides Space (canonical manualPause parity with renderHud)
      ventSpy.mockClear();
      s.sim.turret.heat = 65;
      s.pointerDownLeft = true;
      s.spaceKey!.isDown = true;
      expect(s.isManualCoolEngaged()).toBe(false);
      s.renderHud();
      expect(s.lastHeatMode).toBe('normal');
      scene.update(1096, 4);
      expect(ventSpy).not.toHaveBeenCalled();
      expect(s.wasManualCoolActive).toBe(false);
      s.pointerDownLeft = false;
      s.spaceKey!.isDown = false;
      scene.update(1100, 4);

      // 1e. RMB parity (even when LMB is also held, RMB wins just like computeHoldFire/renderHud)
      ventSpy.mockClear();
      s.sim.turret.heat = 55;
      s.pointerDownLeft = true;
      s.pointerDownRight = true;
      expect(s.isManualCoolEngaged()).toBe(true);
      s.renderHud();
      expect(s.lastHeatMode).toBe('manual_pause');
      scene.update(1104, 4);
      expect(ventSpy).toHaveBeenCalledTimes(1);
      expect(ventSpy).toHaveBeenLastCalledWith(false);
      s.pointerDownRight = false;
      s.pointerDownLeft = false;
      scene.update(1110, 6);

      // 1f. Touch Cool Pad parity
      ventSpy.mockClear();
      s.sim.turret.heat = 50;
      s.touchTracker.onPointerDown({
        pointerId: 77,
        x: 72,
        y: 860,
        wasTouch: true,
        role: 'cool',
        nowMs: 1114,
      });
      expect(s.isManualCoolEngaged()).toBe(true);
      s.renderHud();
      expect(s.lastHeatMode).toBe('manual_pause');
      scene.update(1114, 4);
      expect(ventSpy).toHaveBeenCalledTimes(1);
      expect(ventSpy).toHaveBeenLastCalledWith(false);
      expect(shakeSpy).not.toHaveBeenCalled();
      s.touchTracker.onPointerUp(77, 1120);
      scene.update(1124, 4);

      // 1g. Passive empty-road autoStandby preserves recordSimHeatStep playHeatVent(false) without arming manual-cool engage/twitch/steam
      s.startNewRun(8109);
      ventSpy.mockClear();
      s.sim = makeCombatSim('ashrain', 8109, false);
      s.sim.turret.heat = 50;
      s.spaceKey!.isDown = false;
      s.pointerDownLeft = false;
      s.pointerDownRight = false;
      expect(s.isManualCoolEngaged()).toBe(false);
      scene.update(1145, fixedDtMs);
      expect(s.wasManualCoolActive).toBe(false);
      expect(s.manualCoolEngageMs).toBe(0);
      expect(s.manualCoolBarrelTwitchMs).toBe(0);
      expect(s.manualCoolSteamCooldownMs).toBe(0);
      expect(ventSpy).toHaveBeenCalledTimes(1);
      expect(ventSpy).toHaveBeenLastCalledWith(false);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('2. emits twin muted cool-grey side-louver steam wisps with strict 340ms wall-clock cooldown under rapid Space-mashing and zero bright 0xf8fafc cores', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 8102);
      s.aimX = TURRET_X;
      s.aimY = 360;
      const clearParticles = () => {
        for (const p of s.particles) p.active = false;
      };
      const activeSteam = () => s.particles.filter((p) => p.active && p.kind === 'steam');

      scene.update(2000, 16);
      clearParticles();

      // 2a. Heat = 12 (>=10 sound, <15 steam) -> ZERO steam particles emitted
      s.sim.turret.heat = 12;
      s.spaceKey!.isDown = true;
      scene.update(2004, 4);
      expect(activeSteam()).toHaveLength(0);
      expect(s.manualCoolSteamCooldownMs).toBe(0);
      s.spaceKey!.isDown = false;
      scene.update(2008, 4);

      // 2b. Rising edge at heat = 60 -> emits twin side-louver cool-grey wisps (isSootPuff colors ONLY)
      s.sim.turret.heat = 60;
      s.spaceKey!.isDown = true;
      scene.update(2012, 4);
      const risingSteam = activeSteam();
      expect(risingSteam).toHaveLength(2);
      expect(s.manualCoolSteamCooldownMs).toBe(340);
      for (const p of risingSteam) {
        expect([0x94a3b8, 0xa1aebf]).toContain(p.color);
        expect(p.bright).toBe(false);
      }
      // Twin side louvers sit on opposite sides of turret centerline
      const xs = risingSteam.map((p) => p.x).sort((a, b) => a - b);
      expect(xs[0]!).toBeLessThan(s.sim.turret.x - 4);
      expect(xs[1]!).toBeGreaterThan(s.sim.turret.x + 4);

      // Verify rendered steam particles emit ZERO bright 0xf8fafc cores even at Flash 100%
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.fxGfx.recordTriangles = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      const brightCoreTris = s.fxGfx.triangles.filter((t) => t.color === 0xf8fafc);
      expect(brightCoreTris).toHaveLength(0);
      s.fxGfx.recordTriangles = false;

      // 2c. Spoofed inflated delta (+4ms wall, 50ms delta) & backwards clock CANNOT accelerate 340ms cooldown
      s.spaceKey!.isDown = false;
      scene.update(2016, 50);
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(336, 5);
      scene.update(2000, 50); // backwards clock -> 0ms decay
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(336, 5);

      // 2d. Rapid Space-mashing 10x across 280ms wall time MUST emit ZERO extra puffs (strict <= 2.94 Hz)
      clearParticles();
      let t = 2016;
      for (let i = 0; i < 10; i += 1) {
        s.sim.turret.heat = 65;
        s.spaceKey!.isDown = true;
        t += 14;
        scene.update(t, 14);
        s.spaceKey!.isDown = false;
        t += 14;
        scene.update(t, 14);
      }
      expect(activeSteam()).toHaveLength(0);
      expect(s.manualCoolSteamCooldownMs).toBeGreaterThan(0);

      // Once >= 340ms monotonic wall time has elapsed since initial puff (t = 2012 + 340 = 2352), next press emits 2 wisps
      t = 2336;
      scene.update(t, 40); // cooldown drops to 20ms
      expect(s.manualCoolSteamCooldownMs).toBeGreaterThan(0);
      t = 2360;
      s.sim.turret.heat = 65;
      s.spaceKey!.isDown = true;
      scene.update(t, 24);
      expect(activeSteam()).toHaveLength(2);
      expect(s.manualCoolSteamCooldownMs).toBe(340);

      // 2e. Sustained hold at heat >= 25 emits periodic puff strictly after >= 340ms (clear stray 2d projectiles/hitstop so cadence is isolated)
      s.sim.projectiles.length = 0;
      s.hitstopController.reset();
      clearParticles();
      for (let step = 0; step < 8; step += 1) {
        s.sim.turret.heat = 50;
        t += 40; // 8 * 40 = 320ms < 340ms
        scene.update(t, 40);
      }
      expect(activeSteam()).toHaveLength(0);
      s.sim.turret.heat = 50;
      t += 24; // 344ms >= 340ms -> periodic hold puff!
      scene.update(t, 24);
      expect(activeSteam()).toHaveLength(2);
      expect(s.manualCoolSteamCooldownMs).toBe(340);

      // 2f. Sustained hold at heat = 20 (< 25) does NOT emit periodic hold puffs after 340ms
      clearParticles();
      for (let step = 0; step < 10; step += 1) {
        s.sim.turret.heat = 20;
        t += 40; // 400ms > 340ms
        scene.update(t, 40);
      }
      expect(activeSteam()).toHaveLength(0);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('3. applies <= 1.5px pneumatic barrel settle twitch on rapid_stream & bespoke barrels, 0px under reducedMotion or overheated, with zero camera shake', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      const measureBarrelTipY = () => {
        s.worldGfx.recordTriangles = true;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
        const minY = Math.min(
          ...s.worldGfx.triangles
            .filter((t) => t.alpha >= 0.99)
            .flatMap((t) => [t.y0, t.y1, t.y2]),
        );
        s.worldGfx.recordTriangles = false;
        return minY;
      };

      for (const turretId of ['ashrain', 'ridgebreaker'] as const) {
        s.sim = makeCombatSim(turretId, 8103);
        s.sim.turret.heat = 0;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: false };
        s.prefersReducedMotion = false;

        // Rest barrel tip Y (ventTwitch = 0)
        s.manualCoolBarrelTwitchMs = 0;
        const restTipY = measureBarrelTipY();

        // Peak rising-edge settle (95ms -> exact +1.5px retract inward toward bunker -> larger Y when aiming up)
        s.manualCoolBarrelTwitchMs = 95;
        const peakTipY = measureBarrelTipY();
        const peakShift = peakTipY - restTipY;
        expect(peakShift, `${turretId} peak ventTwitchPx === 1.5px`).toBeCloseTo(1.5, 3);
        expect(peakShift, `${turretId} peak ventTwitchPx <= 1.5px`).toBeLessThanOrEqual(1.5001);

        // Mid decay (47.5ms) sits strictly between 0 and peak (~1.061px)
        s.manualCoolBarrelTwitchMs = 47.5;
        const midTipY = measureBarrelTipY();
        expect(midTipY - restTipY).toBeCloseTo(Math.sin(Math.PI * 0.25) * 1.5, 3);
        expect(midTipY - restTipY).toBeLessThan(peakShift);

        // reducedMotion = true -> strictly 0px
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: true };
        s.manualCoolBarrelTwitchMs = 95;
        expect(Math.abs(measureBarrelTipY() - restTipY)).toBeLessThan(1e-4);

        // prefersReducedMotion = true -> strictly 0px
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: false };
        s.prefersReducedMotion = true;
        expect(Math.abs(measureBarrelTipY() - restTipY)).toBeLessThan(1e-4);

        // overheated = true -> ventTwitchPx strictly 0px (compare against overheated with 0ms)
        s.prefersReducedMotion = false;
        s.sim.turret.overheated = true;
        s.manualCoolBarrelTwitchMs = 0;
        const overheatRestTipY = measureBarrelTipY();
        s.manualCoolBarrelTwitchMs = 95;
        expect(Math.abs(measureBarrelTipY() - overheatRestTipY)).toBeLessThan(1e-4);
      }
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('4. renders zero-strokePath symmetric upper-flanking horizontal-snap upward cool-vent chevrons (WebGL + Canvas2D parity) with 0.000000 px² self-overlap, 160ms horizontal inward snap (0px in reducedMotion), disjointness from throttle/diagonal zones, hidden outside manual cool, and WCAG |ΔL| < 0.085 across all 72 surfaces', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 8104);
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      // 4a. Hidden in autoStandby (empty road, no manual cool input) — distinct from active manual cool!
      s.sim.ashers = [];
      s.spaceKey!.isDown = false;
      s.pointerDownRight = false;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360)).toHaveLength(0);

      // 4b. Active manual cool via Space -> 8 triangles in symmetric upper-flanking pair (leftCx=rx-(23+snap), rightCx=rx+(23+snap)),
      // 0 strokePath, exact 0 self-overlap, both pointing UPWARD
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.spaceKey!.isDown = true;
      s.manualCoolEngageMs = 160; // peak outward horizontal snapOffsetPx = 2.2 (offset = 25.2)
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      const snapTris = collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360);
      expect(snapTris).toHaveLength(8);
      expect(totalTriArea(snapTris)).toBeCloseTo(36.1509, 2);
      expect(totalTriOverlapArea(snapTris), 'snap chevrons zero self-overlap').toBeLessThanOrEqual(
        1e-6,
      );

      // Verify strict spatial bounds: symmetric upper-flanking pair at peak snap (|dx| in [21.054, 29.346], dy in [-13.492, -7.972])
      const leftSnap = snapTris.filter((t) => (t.x0 + t.x1 + t.x2) / 3 < 270);
      const rightSnap = snapTris.filter((t) => (t.x0 + t.x1 + t.x2) / 3 > 270);
      expect(leftSnap).toHaveLength(4);
      expect(rightSnap).toHaveLength(4);
      for (const tri of leftSnap) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx).toBeLessThanOrEqual(270 - 21.054);
          expect(vx).toBeGreaterThanOrEqual(270 - 29.346);
        }
      }
      for (const tri of rightSnap) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx).toBeGreaterThanOrEqual(270 + 21.054);
          expect(vx).toBeLessThanOrEqual(270 + 29.346);
        }
      }
      for (const tri of snapTris) {
        for (const [vx, vy] of [
          [tri.x0, tri.y0],
          [tri.x1, tri.y1],
          [tri.x2, tri.y2],
        ] as const) {
          const absDx = Math.abs(vx - 270);
          expect(absDx).toBeGreaterThanOrEqual(21.054);
          expect(absDx).toBeLessThanOrEqual(29.346);
          expect(vy - 360).toBeGreaterThanOrEqual(-13.5);
          expect(vy - 360).toBeLessThanOrEqual(-7.97);
          // 100% disjoint from diagonal hit-confirm zone (|dx|,|dy| <= 12.52)
          expect(absDx).toBeGreaterThan(18.5);
        }
      }
      // BOTH left (cx=270-25.2) and right (cx=270+25.2) chevrons point UPWARD: apex at x === cx has smaller Y than outer wings at |x - cx| > 2
      for (const [tag, group, cx] of [
        ['left', leftSnap, 270 - 25.2],
        ['right', rightSnap, 270 + 25.2],
      ] as const) {
        const apexMinY = Math.min(
          ...group
            .flatMap((t) => [
              { x: t.x0, y: t.y0 },
              { x: t.x1, y: t.y1 },
              { x: t.x2, y: t.y2 },
            ])
            .filter((p) => Math.abs(p.x - cx) < 1e-6)
            .map((p) => p.y),
        );
        const wingMeanY = group
          .flatMap((t) => [
            { x: t.x0, y: t.y0 },
            { x: t.x1, y: t.y1 },
            { x: t.x2, y: t.y2 },
          ])
          .filter((p) => Math.abs(p.x - cx) > 2)
          .reduce((acc, p, _, arr) => acc + p.y / arr.length, 0);
        expect(apexMinY, `${tag} chevron points upward`).toBeLessThan(wingMeanY);
      }

      // 4c. 160ms horizontal inward snap pulls left chevron right (+2.2px) and right chevron left (-2.2px) at manualCoolEngageMs = 0 while Y remains constant
      const snapLeftMeanX =
        leftSnap.reduce((acc, t) => acc + (t.x0 + t.x1 + t.x2) / 3, 0) / leftSnap.length;
      const snapRightMeanX =
        rightSnap.reduce((acc, t) => acc + (t.x0 + t.x1 + t.x2) / 3, 0) / rightSnap.length;
      const snapLeftMeanY =
        leftSnap.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / leftSnap.length;
      const snapRightMeanY =
        rightSnap.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / rightSnap.length;
      expect(snapLeftMeanY).toBeCloseTo(snapRightMeanY, 6);

      s.manualCoolEngageMs = 0;
      s.fxGfx.clear();
      s.renderWorld(1);
      const settledTris = collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360);
      expect(settledTris).toHaveLength(8);
      expect(totalTriOverlapArea(settledTris), 'settled chevrons zero overlap').toBeLessThanOrEqual(
        1e-6,
      );
      const settledLeft = settledTris.filter((t) => (t.x0 + t.x1 + t.x2) / 3 < 270);
      const settledRight = settledTris.filter((t) => (t.x0 + t.x1 + t.x2) / 3 > 270);
      expect(settledLeft).toHaveLength(4);
      expect(settledRight).toHaveLength(4);
      const settledMinDy = Math.min(...settledTris.flatMap((t) => [t.y0 - 360, t.y1 - 360, t.y2 - 360]));
      const settledMaxDy = Math.max(...settledTris.flatMap((t) => [t.y0 - 360, t.y1 - 360, t.y2 - 360]));
      const settledMinAbsDx = Math.min(
        ...settledTris.flatMap((t) => [Math.abs(t.x0 - 270), Math.abs(t.x1 - 270), Math.abs(t.x2 - 270)]),
      );
      const settledMaxAbsDx = Math.max(
        ...settledTris.flatMap((t) => [Math.abs(t.x0 - 270), Math.abs(t.x1 - 270), Math.abs(t.x2 - 270)]),
      );
      expect(settledMinDy).toBeCloseTo(-13.4911, 3);
      expect(settledMaxDy).toBeCloseTo(-7.9726, 3);
      expect(settledMinAbsDx).toBeCloseTo(18.8547, 3);
      expect(settledMaxAbsDx).toBeCloseTo(27.1453, 3);
      const settledLeftMeanX =
        settledLeft.reduce((acc, t) => acc + (t.x0 + t.x1 + t.x2) / 3, 0) / settledLeft.length;
      const settledRightMeanX =
        settledRight.reduce((acc, t) => acc + (t.x0 + t.x1 + t.x2) / 3, 0) / settledRight.length;
      const settledLeftMeanY =
        settledLeft.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / settledLeft.length;
      const settledRightMeanY =
        settledRight.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / settledRight.length;
      expect(settledLeftMeanX - snapLeftMeanX).toBeCloseTo(2.2, 4);
      expect(snapRightMeanX - settledRightMeanX).toBeCloseTo(2.2, 4);
      expect(settledLeftMeanY).toBeCloseTo(snapLeftMeanY, 6);
      expect(settledRightMeanY).toBeCloseTo(snapRightMeanY, 6);

      // 4d. reducedMotion = true -> 0px snap even at manualCoolEngageMs = 160 & calm steady alpha <= 0.32
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: true,
      };
      s.manualCoolEngageMs = 160;
      s.fxGfx.clear();
      s.renderWorld(1);
      const rmTris = collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360);
      expect(rmTris).toHaveLength(8);
      const rmLeft = rmTris.filter((t) => (t.x0 + t.x1 + t.x2) / 3 < 270);
      const rmRight = rmTris.filter((t) => (t.x0 + t.x1 + t.x2) / 3 > 270);
      expect(rmLeft).toHaveLength(4);
      expect(rmRight).toHaveLength(4);
      const rmLeftMeanX =
        rmLeft.reduce((acc, t) => acc + (t.x0 + t.x1 + t.x2) / 3, 0) / rmLeft.length;
      const rmRightMeanX =
        rmRight.reduce((acc, t) => acc + (t.x0 + t.x1 + t.x2) / 3, 0) / rmRight.length;
      const rmLeftMeanY =
        rmLeft.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / rmLeft.length;
      const rmRightMeanY =
        rmRight.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / rmRight.length;
      expect(rmLeftMeanX).toBeCloseTo(settledLeftMeanX, 4);
      expect(rmRightMeanX).toBeCloseTo(settledRightMeanX, 4);
      expect(rmLeftMeanY).toBeCloseTo(settledLeftMeanY, 4);
      expect(rmRightMeanY).toBeCloseTo(settledRightMeanY, 4);
      for (const t of rmTris) {
        expect(t.alpha).toBeLessThanOrEqual(0.32);
      }

      // 4d-ii. Canvas2D fallback parity (fxFastPath === false): strokes identical leftCx=rx-(23+snap) / rightCx=rx+(23+snap) pair
      for (const [engageMs, expectedOffset] of [
        [0, 23],
        [160, 25.2],
      ] as const) {
        const origFx = s.fxGfx;
        const pathOps: Array<{ op: 'moveTo' | 'lineTo'; x: number; y: number; alpha: number }> = [];
        let curAlpha = 1;
        const canvas2dFx = {
          clear() { return this; },
          fillStyle(_c = 0, a = 1) { curAlpha = a; return this; },
          lineStyle(_w = 1, _c = 0, a = 1) { curAlpha = a; return this; },
          fillRect() { return this; },
          strokeRect() { return this; },
          beginPath() { return this; },
          moveTo(x = 0, y = 0) { pathOps.push({ op: 'moveTo', x, y, alpha: curAlpha }); return this; },
          lineTo(x = 0, y = 0) { pathOps.push({ op: 'lineTo', x, y, alpha: curAlpha }); return this; },
          closePath() { return this; },
          strokePath() { return this; },
          fillPath() { return this; },
        };
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
        s.manualCoolEngageMs = engageMs;
        (s as unknown as { fxGfx: unknown }).fxGfx = canvas2dFx;
        try {
          s.renderWorld(1);
        } finally {
          (s as unknown as { fxGfx: unknown }).fxGfx = origFx;
        }
        const coolOps = pathOps.filter(
          (p) => p.alpha <= 0.35 && Math.abs(p.x - 270) >= 18 && p.y <= 355,
        );
        const lCx = 270 - expectedOffset;
        const rCx = 270 + expectedOffset;
        expect(coolOps).toHaveLength(6);
        const expectedOps = [
          { op: 'moveTo', x: lCx - 3.5, y: 351.4 },
          { op: 'lineTo', x: lCx, y: 347.8 },
          { op: 'lineTo', x: lCx + 3.5, y: 351.4 },
          { op: 'moveTo', x: rCx - 3.5, y: 351.4 },
          { op: 'lineTo', x: rCx, y: 347.8 },
          { op: 'lineTo', x: rCx + 3.5, y: 351.4 },
        ] as const;
        for (let idx = 0; idx < expectedOps.length; idx += 1) {
          expect(coolOps[idx]!.op).toBe(expectedOps[idx]!.op);
          expect(coolOps[idx]!.x).toBeCloseTo(expectedOps[idx]!.x, 5);
          expect(coolOps[idx]!.y).toBeCloseTo(expectedOps[idx]!.y, 5);
        }
      }

      // 4e. Simultaneous throttle-shift chevrons (dir = +1 & -1) + manual-cool chevrons are 100% disjoint (0 pairwise overlap)
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      for (const shiftDir of [1, -1] as const) {
        s.reticleThrottleShiftMs = 160;
        s.reticleThrottleShiftDir = shiftDir;
        s.manualCoolEngageMs = 80;
        s.fxGfx.clear();
        s.renderWorld(1);
        const coolSimult = collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360);
        const shiftSimult = s.fxGfx.triangles.filter((tri) => {
          const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
          const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
          return (
            Math.abs(cx - 270) >= 19 &&
            Math.abs(cx - 270) <= 28 &&
            cy - 360 > -7.5 &&
            cy - 360 <= 10
          );
        });
        expect(coolSimult).toHaveLength(8);
        expect(shiftSimult).toHaveLength(8);
        expect(
          totalTriOverlapArea([...coolSimult, ...shiftSimult]),
          `cool-vent & throttle-shift (dir=${shiftDir}) chevrons zero overlap`,
        ).toBeLessThanOrEqual(1e-6);
      }
      s.reticleThrottleShiftMs = 0;
      s.reticleThrottleShiftDir = 0;

      // 4f. Hidden in overheated, non-combat (intermission/upgrade/victory/defeat), armoryOpen, and LMB-override
      s.sim.turret.overheated = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      // Overheat draws its own radius-18px 0x090b10/0xef4444 cooldown ring, ZERO steel-cyan cool-vent chevrons
      const overheatedVentTris = collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360).filter(
        (t) => t.alpha <= 0.35,
      );
      expect(overheatedVentTris).toHaveLength(0);
      expect(s.isManualCoolEngaged()).toBe(false);
      s.sim.turret.overheated = false;

      for (const phase of ['intermission', 'upgrade', 'victory', 'defeat'] as const) {
        s.sim.phase = phase;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(
          collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360),
          `hidden in ${phase}`,
        ).toHaveLength(0);
      }
      s.sim.phase = 'combat';

      s.armoryOpen = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360)).toHaveLength(0);
      s.armoryOpen = false;

      s.pointerDownLeft = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360)).toHaveLength(0);
      s.pointerDownLeft = false;

      // RMB & Touch Cool Pad parity in renderWorld (draws identical 8 inward chevrons)
      s.spaceKey!.isDown = false;
      s.pointerDownRight = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360)).toHaveLength(8);
      s.pointerDownRight = false;

      s.touchTracker.onPointerDown({
        pointerId: 88,
        x: 72,
        y: 860,
        wasTouch: true,
        role: 'cool',
        nowMs: 3000,
      });
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360)).toHaveLength(8);
      s.touchTracker.onPointerUp(88, 3010);
      s.spaceKey!.isDown = true;

      // 4g. WCAG 2.1 SC 2.3.1 audit across ALL 72 road + 1x/2x aura surfaces + Flash 0%..100% + reducedMotion
      const surfaces = buildAll72Surfaces();
      expect(surfaces).toHaveLength(72);

      const flashLevels = [
        { flashEnabled: false, flashIntensity: 0, reducedMotion: false },
        { flashEnabled: true, flashIntensity: 0.01, reducedMotion: false },
        { flashEnabled: true, flashIntensity: 0.25, reducedMotion: false },
        { flashEnabled: true, flashIntensity: 0.5, reducedMotion: false },
        { flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
        { flashEnabled: true, flashIntensity: 1.0, reducedMotion: true },
      ] as const;

      const sampled: Array<{
        fi: number;
        reducedMotion: boolean;
        color: number;
        alpha: number;
      }> = [];
      for (const lvl of flashLevels) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: lvl.flashEnabled,
          flashIntensity: lvl.flashIntensity,
          reducedMotion: lvl.reducedMotion,
        };
        s.prefersReducedMotion = false;
        s.manualCoolEngageMs = 160;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        const tris = collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360);
        expect(tris).toHaveLength(8);
        expect(totalTriOverlapArea(tris)).toBeLessThanOrEqual(1e-6);
        if (!lvl.flashEnabled || lvl.reducedMotion) {
          expect(tris[0]!.alpha).toBeLessThanOrEqual(0.32);
        }
        sampled.push({
          fi: lvl.flashIntensity,
          reducedMotion: lvl.reducedMotion,
          color: tris[0]!.color,
          alpha: tris[0]!.alpha,
        });
      }

      let maxFloatDeltaL = 0;
      let max8BitDeltaL = 0;
      for (const surf of surfaces) {
        const bgLumF = rgbLum(surf.rgbF);
        const bgLum8 = rgbLum(surf.rgb8);
        let prevF = -1;
        let prev8 = -1;
        for (const pt of sampled) {
          const lf = rgbLum(blendF(pt.color, pt.alpha, surf.rgbF));
          const l8 = rgbLum(blend8(pt.color, pt.alpha, surf.rgb8));
          const dF = Math.abs(lf - bgLumF);
          const d8 = Math.abs(l8 - bgLum8);
          if (dF > maxFloatDeltaL) maxFloatDeltaL = dF;
          if (d8 > max8BitDeltaL) max8BitDeltaL = d8;
          expect(
            dF,
            `${surf.label} fi=${pt.fi} rm=${pt.reducedMotion} float |ΔL| < 0.085`,
          ).toBeLessThan(0.085);
          expect(
            d8,
            `${surf.label} fi=${pt.fi} rm=${pt.reducedMotion} 8-bit |ΔL| < 0.085`,
          ).toBeLessThan(0.085);
          if (!pt.reducedMotion && !surf.label.startsWith('#bc8025+')) {
            expect(lf).toBeGreaterThanOrEqual(prevF - 1e-9);
            expect(l8).toBeGreaterThanOrEqual(prev8 - 1e-9);
            prevF = lf;
            prev8 = l8;
          }
        }
      }
      expect(maxFloatDeltaL).toBeLessThan(0.085);
      expect(max8BitDeltaL).toBeLessThan(0.085);
      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('5. resets all 4 manual-cool scalar fields on full run/scene boundaries while preserving monotonic 340ms steam cooldown on transient modal/input/overheat transitions', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    const assertAllReset = (label: string) => {
      expect(s.wasManualCoolActive, `${label}: wasManualCoolActive`).toBe(false);
      expect(s.manualCoolEngageMs, `${label}: manualCoolEngageMs`).toBe(0);
      expect(s.manualCoolSteamCooldownMs, `${label}: manualCoolSteamCooldownMs`).toBe(0);
      expect(s.manualCoolBarrelTwitchMs, `${label}: manualCoolBarrelTwitchMs`).toBe(0);
    };

    const assertTransientResetPreservingCooldown = (label: string, expectedCooldownMs: number) => {
      expect(s.wasManualCoolActive, `${label}: wasManualCoolActive`).toBe(false);
      expect(s.manualCoolEngageMs, `${label}: manualCoolEngageMs`).toBe(0);
      expect(s.manualCoolSteamCooldownMs, `${label}: manualCoolSteamCooldownMs preserved`).toBeCloseTo(
        expectedCooldownMs,
        5,
      );
      expect(s.manualCoolBarrelTwitchMs, `${label}: manualCoolBarrelTwitchMs`).toBe(0);
    };

    const armAll = () => {
      s.sim = makeCombatSim('ashrain', 8105);
      s.armoryOpen = false;
      s.wasManualCoolActive = true;
      s.manualCoolEngageMs = 160;
      s.manualCoolSteamCooldownMs = 340;
      s.manualCoolBarrelTwitchMs = 95;
    };

    try {
      assertAllReset('create');

      // Transient mid-run transitions preserve monotonic 340ms steam cooldown (WCAG < 3 Hz)
      armAll();
      s.openArmory(0);
      assertTransientResetPreservingCooldown('openArmory', 340);
      s.armoryOpen = false;

      armAll();
      s.openTurretShowcase('ashrain', 'preview', false);
      assertTransientResetPreservingCooldown('openTurretShowcase', 340);

      // Full run / phase / scene boundaries reset all 4 fields including steam cooldown
      armAll();
      s.enterUpgradePhase();
      assertAllReset('enterUpgradePhase');

      armAll();
      s.freezeEndPhaseVisuals('defeat');
      assertAllReset('freezeEndPhaseVisuals(defeat)');

      armAll();
      s.freezeEndPhaseVisuals('victory');
      assertAllReset('freezeEndPhaseVisuals(victory)');

      armAll();
      s.startNewRun(8106);
      assertAllReset('startNewRun');

      // resetHeldInputs preserves monotonic 340ms steam cooldown
      armAll();
      s.resetHeldInputs();
      assertTransientResetPreservingCooldown('resetHeldInputs', 340);

      // updateVisualEffects clears engagement fields while monotonically decaying 340ms steam cooldown
      armAll();
      s.sim.phase = 'intermission';
      s.updateVisualEffects(16, 16, 0, 16);
      assertTransientResetPreservingCooldown('updateVisualEffects(intermission)', 324);

      armAll();
      s.armoryOpen = true;
      s.updateVisualEffects(16, 16, 0, 16);
      assertTransientResetPreservingCooldown('updateVisualEffects(armoryOpen)', 324);
      s.armoryOpen = false;

      armAll();
      s.sim.turret.overheated = true;
      s.updateVisualEffects(16, 16, 0, 16);
      assertTransientResetPreservingCooldown('updateVisualEffects(overheated)', 324);

      // NaN / negative scalar & NaN dt resilience
      s.sim = makeCombatSim('ashrain', 8107);
      s.spaceKey!.isDown = false;
      s.manualCoolEngageMs = Number.NaN;
      s.manualCoolSteamCooldownMs = -10;
      s.manualCoolBarrelTwitchMs = Number.POSITIVE_INFINITY;
      s.sim.turret.heat = Number.NaN;
      s.updateVisualEffects(Number.NaN, Number.NaN, 0, Number.NaN);
      expect(s.manualCoolEngageMs).toBe(0);
      expect(s.manualCoolSteamCooldownMs).toBe(0);
      expect(s.manualCoolBarrelTwitchMs).toBe(0);

      // Shutdown clears all 4
      armAll();
    } finally {
      scene.events.emit('shutdown');
    }
    assertAllReset('shutdown');
  });

  it('6. [P1-1] places twin upward-pointing upper-flanking cool-vent chevrons (constant minDy=-13.4911, maxDy=-7.9726) with 0% occlusion against Top HUD (67), Boss HP (108/111.5), Live Law Badge (129), Banner Plates (B @ B+20), bottom bounds (808/844), and touch screen X bounds ([8.65, 531.35] subset of [0, 540])', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 8201);
      s.onboardingFlow.syncExternalProgress({
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      });
      s.bannerTimerMs = 0;
      s.bannerLabel.visible = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.spaceKey!.isDown = true;
      s.fxGfx.recordTriangles = true;

      const measureBounds = (label: string, expectedMinReticleY: number, hudBottomY: number) => {
        for (const engageMs of [0, 80, 160] as const) {
          s.manualCoolEngageMs = engageMs;
          s.fxGfx.clear();
          s.renderWorld(1);
          expect(s.lastReticleY, `${label} clampedReticleY`).toBeCloseTo(expectedMinReticleY, 3);
          const tris = collectCoolVentChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
          expect(tris, `${label} engage=${engageMs} renders 8 cool-vent triangles`).toHaveLength(8);
          const ys = tris.flatMap((t) => [t.y0, t.y1, t.y2]);
          const minY = Math.min(...ys);
          const maxY = Math.max(...ys);
          // Constant vertical envelope: minDy === -13.4911, maxDy === -7.9726 -> ZERO occlusion behind top HUD / boss bar / law badge / banners
          expect(minY - s.lastReticleY, `${label} engage=${engageMs}: constant minDy`).toBeCloseTo(
            -13.4911,
            3,
          );
          expect(maxY - s.lastReticleY, `${label} engage=${engageMs}: constant maxDy`).toBeCloseTo(
            -7.9726,
            3,
          );
          expect(
            minY,
            `${label} engage=${engageMs}: minY (${minY.toFixed(3)}) strictly clears hudBottom=${hudBottomY}`,
          ).toBeGreaterThan(hudBottomY);
        }
      };

      // 6a. Top HUD Bar (y <= 67, minReticleY = 85 -> minY = 71.51 > 67)
      s.aimX = 270;
      s.aimY = 10;
      measureBounds('Top HUD (y<=67)', 85, 67);

      // 6b. Boss HP Bar (y <= 108, border <= 111.5, minReticleY = 126 -> minY = 112.51 > 111.5)
      const bossPresState = s.bossPresentation.getState();
      bossPresState.bar.visible = true;
      bossPresState.bar.alpha = 1;
      s.bossLawBadgeVisible = false;
      measureBounds('Boss HP Bar (y<=111.5)', 126, 111.5);

      // 6c. Live Law Badge (y <= 129, minReticleY = 146 -> minY = 132.51 > 129)
      s.bossLawBadgeVisible = true;
      measureBounds('Live Law Badge (y<=129)', 146, 129);
      bossPresState.bar.visible = false;
      bossPresState.bar.alpha = 0;
      s.bossLawBadgeVisible = false;

      // 6d. Banner Plate (clampedReticleY = plateBottom + 20 -> minY = plateBottom + 6.51 > plateBottom)
      s.bannerTimerMs = 1500;
      s.bannerSubtitleText = 'BOSS PHASE';
      s.bannerLabel.visible = true;
      s.bannerLabel.alpha = 1;
      const plateBottom = s.getBannerPlateBottomY();
      expect(plateBottom).toBeGreaterThan(80);
      measureBounds(`Banner Plate (y<=${plateBottom})`, plateBottom + 20, plateBottom);
      s.bannerTimerMs = 0;
      s.bannerSubtitleText = '';
      s.bannerLabel.visible = false;

      // 6e. Touch bottom clamp (aimY = 808 = TOUCH_AIM_MAX_Y): outermost vertex <= 800.1 << 850 (touch bunker zone) << 906 (bottom bar)
      s.aimX = 270;
      s.aimY = 808;
      for (const engageMs of [0, 160] as const) {
        s.manualCoolEngageMs = engageMs;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.lastReticleY).toBeCloseTo(808, 3);
        const tris = collectCoolVentChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(tris).toHaveLength(8);
        const maxY = Math.max(...tris.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(maxY, `touch bottom clamp engage=${engageMs}: maxY <= 801 << 850`).toBeLessThanOrEqual(801);
      }

      // 6f. Desktop bottom clamp (aimY = 950 -> clampedReticleY = TURRET_Y - AIM_Y_MIN_OFFSET = 844): outermost vertex <= 836.1 << 906
      s.aimX = 270;
      s.aimY = 950;
      for (const engageMs of [0, 160] as const) {
        s.manualCoolEngageMs = engageMs;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.lastReticleY).toBeCloseTo(844, 3);
        const tris = collectCoolVentChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(tris).toHaveLength(8);
        const maxY = Math.max(...tris.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(maxY, `desktop bottom clamp engage=${engageMs}: maxY <= 837 << 906`).toBeLessThanOrEqual(837);
      }

      // 6g. Touch horizontal screen bounds: at TOUCH_AIM_MIN_X=38 and TOUCH_AIM_MAX_X=502 with peak 2.2px snap, vertices stay strictly in [8.65, 531.35] subset of [0, 540]
      for (const [tag, aimX] of [
        ['left-touch-clamp', 38],
        ['right-touch-clamp', 502],
      ] as const) {
        s.aimX = aimX;
        s.aimY = 360;
        for (const engageMs of [0, 160] as const) {
          s.manualCoolEngageMs = engageMs;
          s.fxGfx.clear();
          s.renderWorld(1);
          const tris = collectCoolVentChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
          expect(tris).toHaveLength(8);
          const xs = tris.flatMap((t) => [t.x0, t.x1, t.x2]);
          const minX = Math.min(...xs);
          const maxX = Math.max(...xs);
          expect(minX, `${tag} engage=${engageMs}: minX >= 8.65 > 0`).toBeGreaterThanOrEqual(8.65);
          expect(maxX, `${tag} engage=${engageMs}: maxX <= 531.35 < 540`).toBeLessThanOrEqual(531.35);
        }
      }

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('7. [P1-2] enforces exact 0.000000 px² Sutherland-Hodgman overlap against MAX 3.00px Redline recoil-kicked cardinal ticks (backing+fg), all 5 diagonal hit-confirm tiers, flanking throttle-shift chevrons (dir=+1 & -1 across all shiftProgress & engageRatio), and across all 8 cool-vent triangles', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ridgebreaker', 8202);
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.recoil = 1.0;
      s.renderInterp.snap(s.sim);
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.spaceKey!.isDown = true;
      s.fxGfx.recordTriangles = true;

      // 7a. Sweep BOTH shiftDir in {+1, -1}, ALL shiftProgress in {0, 0.25, 0.5, 0.75, 0.99, 1(reducedMotion)}, AND ALL engageRatio in {0, 0.25, 0.5, 0.75, 1} at MAX 3.00px Redline recoil kick
      const shiftProgressCases = [
        { label: '0', ms: 160, reducedMotion: false },
        { label: '0.25', ms: 120, reducedMotion: false },
        { label: '0.5', ms: 80, reducedMotion: false },
        { label: '0.75', ms: 40, reducedMotion: false },
        { label: '0.99', ms: 1.6, reducedMotion: false },
        { label: '1(nudge=0)', ms: 160, reducedMotion: true },
      ] as const;

      for (const shiftDir of [1, -1] as const) {
        for (const sp of shiftProgressCases) {
          for (const engageRatio of [0, 0.25, 0.5, 0.75, 1] as const) {
            s.accessibility = {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: true,
              flashIntensity: 1.0,
              reducedMotion: sp.reducedMotion,
            };
            s.manualCoolEngageMs = engageRatio * 160;
            s.reticleThrottleShiftMs = sp.ms;
            s.reticleThrottleShiftDir = shiftDir;
            s.reticleHitConfirmKind = 5;
            s.reticleHitConfirmMs = 110;
            s.reticleHitConfirmTotalMs = 110;
            s.fxGfx.clear();
            s.renderWorld(1);

            expect(s.fxGfx.strokePathCalls).toBe(0);
            const expectedRecoilKick = sp.reducedMotion ? 0 : 3.0;
            expect(
              s.lastReticleRecoilKickPx,
              `shiftDir=${shiftDir} sp=${sp.label} recoilKickPx === ${expectedRecoilKick}`,
            ).toBeCloseTo(expectedRecoilKick, 5);

            // Extract all 8 cardinal reticle tick rects (4 dark backing + 4 fg = 16 triangles)
            const cardinalRects = s.fxGfx.rects.filter(
              (r) =>
                r.x + r.w >= s.lastReticleX - 22 &&
                r.x <= s.lastReticleX + 22 &&
                r.y + r.h >= s.lastReticleY - 22 &&
                r.y <= s.lastReticleY + 22,
            );
            expect(cardinalRects, '4 backing + 4 fg cardinal tick rects').toHaveLength(8);
            const cardinalTris = cardinalRects.flatMap(rectToTris);

            const coolTris = collectCoolVentChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
            expect(coolTris).toHaveLength(8);

            // Verify strict 0.000000 px² overlap against ALL 4 cardinal ticks (backing + fg)
            const cardinalOverlap = triPairGroupOverlapArea(coolTris, cardinalTris);
            expect(
              cardinalOverlap,
              `shiftDir=${shiftDir} sp=${sp.label} engageRatio=${engageRatio} overlap vs cardinal ticks`,
            ).toBeLessThanOrEqual(1e-6);

            // Verify disjointness from max 3.00px Redline recoil ticks (|dx| <= 18.50): cool-vent |dx| >= 18.8547 > 18.50 (+0.354px)
            const maxCardinalAbsDx = Math.max(
              ...cardinalRects.map((r) =>
                Math.max(Math.abs(r.x - s.lastReticleX), Math.abs(r.x + r.w - s.lastReticleX)),
              ),
            );
            expect(maxCardinalAbsDx).toBeCloseTo(15.5 + expectedRecoilKick, 5);
            const minCoolAbsDx = Math.min(
              ...coolTris.flatMap((t) => [
                Math.abs(t.x0 - s.lastReticleX),
                Math.abs(t.x1 - s.lastReticleX),
                Math.abs(t.x2 - s.lastReticleX),
              ]),
            );
            const maxCoolY = Math.max(...coolTris.flatMap((t) => [t.y0, t.y1, t.y2]));
            expect(
              minCoolAbsDx - maxCardinalAbsDx,
              `shiftDir=${shiftDir} sp=${sp.label} engageRatio=${engageRatio} horizontal clearance from 18.50px recoil tick >= 0.35px`,
            ).toBeGreaterThanOrEqual(0.35);
            expect(
              s.lastReticleY - maxCoolY,
              `shiftDir=${shiftDir} sp=${sp.label} engageRatio=${engageRatio} vertical offset above reticle >= 7.97px > 1.80px horizontal tick half-height`,
            ).toBeGreaterThanOrEqual(7.97);

            // Verify symmetric left/right upper-flanking chevrons: left (x < rx-18.85) & right (x > rx+18.85), exact 0 self-overlap
            expect(
              totalTriOverlapArea(coolTris),
              `shiftDir=${shiftDir} sp=${sp.label} engageRatio=${engageRatio} self-overlap`,
            ).toBeLessThanOrEqual(1e-6);
            const leftChev = coolTris.filter((t) => (t.x0 + t.x1 + t.x2) / 3 < s.lastReticleX);
            const rightChev = coolTris.filter((t) => (t.x0 + t.x1 + t.x2) / 3 > s.lastReticleX);
            expect(leftChev).toHaveLength(4);
            expect(rightChev).toHaveLength(4);
            const leftMaxX = Math.max(...leftChev.flatMap((t) => [t.x0, t.x1, t.x2]));
            const rightMinX = Math.min(...rightChev.flatMap((t) => [t.x0, t.x1, t.x2]));
            expect(leftMaxX).toBeLessThan(s.lastReticleX - 18.85);
            expect(rightMinX).toBeGreaterThan(s.lastReticleX + 18.85);
            expect(
              rightMinX - leftMaxX,
              `shiftDir=${shiftDir} sp=${sp.label} engageRatio=${engageRatio} horizontal gap between left & right cool-vent chevrons >= 37.70px`,
            ).toBeGreaterThanOrEqual(37.7);

            // Verify flanking throttle-shift chevrons overlap === 0.000000 px² with >= +0.90px vertical clearance (maxDy = -7.9726 < -7.0694)
            const shiftTris = s.fxGfx.triangles.filter((tri) => {
              const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
              const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
              return (
                Math.abs(cx - s.lastReticleX) >= 19 &&
                Math.abs(cx - s.lastReticleX) <= 28 &&
                cy - s.lastReticleY > -7.5 &&
                cy - s.lastReticleY <= 10
              );
            });
            expect(shiftTris, `shiftDir=${shiftDir} sp=${sp.label}: 8 shift tris`).toHaveLength(8);
            expect(
              triPairGroupOverlapArea(coolTris, shiftTris),
              `shiftDir=${shiftDir} sp=${sp.label} engageRatio=${engageRatio}: 0 overlap vs throttle-shift chevrons`,
            ).toBeLessThanOrEqual(1e-6);
            const minShiftY = Math.min(...shiftTris.flatMap((t) => [t.y0, t.y1, t.y2]));
            expect(
              minShiftY - maxCoolY,
              `shiftDir=${shiftDir} sp=${sp.label} engageRatio=${engageRatio}: vertical gap vs throttle-shift chevrons >= 0.90px`,
            ).toBeGreaterThanOrEqual(0.9);
          }
        }
      }

      // 7b. Verify EVERY turret at max Redline recoil has 0.000000 px² overlap & >= +0.35px horizontal clearance
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.reticleThrottleShiftMs = 0;
      s.reticleThrottleShiftDir = 0;
      s.reticleHitConfirmMs = 0;
      s.reticleHitConfirmKind = 0;
      s.manualCoolEngageMs = 0;
      for (const turretId of Object.keys(TURRET_BY_ID) as TurretId[]) {
        s.sim = makeCombatSim(turretId, 8210);
        s.sim.turret.inRedlineZone = true;
        s.sim.turret.recoil = 1.0;
        s.renderInterp.snap(s.sim);
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.lastReticleRecoilKickPx, `${turretId} recoil <= 3.00`).toBeLessThanOrEqual(3.0001);
        const cardinalRects = s.fxGfx.rects.filter(
          (r) =>
            r.x + r.w >= s.lastReticleX - 22 &&
            r.x <= s.lastReticleX + 22 &&
            r.y + r.h >= s.lastReticleY - 22 &&
            r.y <= s.lastReticleY + 22,
        );
        expect(cardinalRects).toHaveLength(8);
        const coolTris = collectCoolVentChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        expect(coolTris).toHaveLength(8);
        expect(
          triPairGroupOverlapArea(coolTris, cardinalRects.flatMap(rectToTris)),
          `${turretId} max Redline recoil overlap === 0`,
        ).toBeLessThanOrEqual(1e-6);
        const maxCardinalAbsDx = Math.max(
          ...cardinalRects.map((r) =>
            Math.max(Math.abs(r.x - s.lastReticleX), Math.abs(r.x + r.w - s.lastReticleX)),
          ),
        );
        const minCoolAbsDx = Math.min(
          ...coolTris.flatMap((t) => [
            Math.abs(t.x0 - s.lastReticleX),
            Math.abs(t.x1 - s.lastReticleX),
            Math.abs(t.x2 - s.lastReticleX),
          ]),
        );
        expect(
          minCoolAbsDx - maxCardinalAbsDx,
          `${turretId} horizontal clearance >= 0.35px`,
        ).toBeGreaterThanOrEqual(0.35);
      }

      // 7c. Verify ALL 5 tiers of diagonal hit-confirm ticks have 0.000000 px² overlap with cool-vent chevrons
      s.sim = makeCombatSim('ridgebreaker', 8202);
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.recoil = 1.0;
      s.renderInterp.snap(s.sim);
      s.manualCoolEngageMs = 0;
      for (const kind of [1, 2, 3, 4, 5] as const) {
        s.reticleHitConfirmKind = kind;
        s.reticleHitConfirmMs = 100;
        s.reticleHitConfirmTotalMs = 100;
        s.fxGfx.clear();
        s.renderWorld(1);
        const coolTris = collectCoolVentChevronTris(s.fxGfx.triangles, s.lastReticleX, s.lastReticleY);
        const hitTris = s.fxGfx.triangles.filter((tri) => {
          const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
          const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
          const dx = Math.abs(cx - s.lastReticleX);
          const dy = Math.abs(cy - s.lastReticleY);
          return dx >= 3 && dx <= 13 && dy >= 3 && dy <= 13 && tri.alpha <= 0.35;
        });
        expect(coolTris).toHaveLength(8);
        expect(hitTris, `hit-confirm tier ${kind} renders 8 triangles`).toHaveLength(8);
        expect(
          triPairGroupOverlapArea(coolTris, hitTris),
          `hit-confirm tier ${kind} overlap === 0`,
        ).toBeLessThanOrEqual(1e-6);
      }

      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('8. [P2-1] preserves monotonic 340ms wall-clock manualCoolSteamCooldownMs across openArmory / armoryOpen update / openTurretShowcase / resetHeldInputs / overheated and gates steam emission on effDtMs > 0', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      const clearParticles = () => {
        for (const p of s.particles) p.active = false;
      };
      const activeSteam = () => s.particles.filter((p) => p.active && p.kind === 'steam');

      // 8a. Space at t=0 -> openArmory + armoryOpen frames at t=80ms -> resume & Space at t=120ms -> ZERO steam puffs!
      s.sim = makeCombatSim('ashrain', 8203);
      s.aimX = TURRET_X;
      s.aimY = 360;
      scene.update(1000, 16);
      clearParticles();

      s.sim.turret.heat = 65;
      s.spaceKey!.isDown = true;
      scene.update(1004, 4); // t_rel = 0 -> emits 2 steam wisps, cooldown = 340ms
      expect(activeSteam()).toHaveLength(2);
      expect(s.manualCoolSteamCooldownMs).toBe(340);

      // Release Space and advance to t_rel = 80ms
      s.spaceKey!.isDown = false;
      scene.update(1044, 40);
      scene.update(1084, 40); // cooldown = 260ms
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(260, 4);

      // Open Armory at t_rel = 80ms -> cooldown MUST NOT be zeroed!
      s.openArmory(0);
      expect(s.armoryOpen).toBe(true);
      expect(s.wasManualCoolActive).toBe(false);
      expect(s.manualCoolEngageMs).toBe(0);
      expect(s.manualCoolBarrelTwitchMs).toBe(0);
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(260, 4);

      // Advance 40ms wall clock while armoryOpen (t_rel = 120ms) -> decays monotonically to 220ms
      scene.update(1124, 40);
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(220, 4);
      // Backwards clock / inflated delta while armoryOpen CANNOT accelerate cooldown
      scene.update(1100, 50);
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(220, 4);

      // Close Armory and press Space at t_rel = 120ms (< 340ms) -> MUST emit 0 steam puffs!
      clearParticles();
      s.closeArmoryResumeRun(false);
      expect(s.armoryOpen).toBe(false);
      s.sim.turret.heat = 65;
      s.spaceKey!.isDown = true;
      scene.update(1128, 4); // cooldown drops to 216ms > 0
      expect(activeSteam()).toHaveLength(0);
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(216, 4);

      // Release and wait until total wall clock >= 340ms (1004 + 340 = 1344ms)
      s.spaceKey!.isDown = false;
      for (let ts = 1168; ts <= 1328; ts += 40) {
        scene.update(ts, 40);
      }
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(16, 4);
      s.sim.turret.heat = 65;
      s.spaceKey!.isDown = true;
      scene.update(1348, 20); // total elapsed = 344ms >= 340ms -> NOW emits 2 wisps!
      expect(activeSteam()).toHaveLength(2);
      expect(s.manualCoolSteamCooldownMs).toBe(340);

      // 8b. openTurretShowcase preserves manualCoolSteamCooldownMs
      s.openTurretShowcase('ashrain', 'preview', false);
      expect(s.manualCoolSteamCooldownMs).toBe(340);
      expect(s.wasManualCoolActive).toBe(false);
      expect(s.manualCoolEngageMs).toBe(0);
      expect(s.manualCoolBarrelTwitchMs).toBe(0);

      // 8c. resetHeldInputs() preserves manualCoolSteamCooldownMs (alt-tab / blur cannot bypass 340ms gate)
      s.sim = makeCombatSim('ashrain', 8204);
      s.armoryOpen = false;
      clearParticles();
      s.manualCoolSteamCooldownMs = 260;
      s.resetHeldInputs();
      expect(s.manualCoolSteamCooldownMs).toBe(260);
      s.sim.turret.heat = 65;
      s.spaceKey!.isDown = true;
      s.updateVisualEffects(40, 40, 0, 40);
      expect(activeSteam()).toHaveLength(0);
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(220, 4);

      // 8d. Transient turret.overheated preserves & monotonically decays manualCoolSteamCooldownMs
      s.spaceKey!.isDown = false;
      s.sim.turret.overheated = true;
      s.updateVisualEffects(40, 40, 0, 40); // decays 220 -> 180
      expect(s.wasManualCoolActive).toBe(false);
      expect(s.manualCoolEngageMs).toBe(0);
      expect(s.manualCoolBarrelTwitchMs).toBe(0);
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(180, 4);
      s.sim.turret.overheated = false;
      clearParticles(); // discard overheat-mode steam emitted while overheated
      s.sim.turret.heat = 65;
      s.spaceKey!.isDown = true;
      s.updateVisualEffects(40, 40, 0, 40); // decays 180 -> 140 > 0 -> 0 manual-cool puffs!
      expect(activeSteam()).toHaveLength(0);
      expect(s.manualCoolSteamCooldownMs).toBeCloseTo(140, 4);

      // 8e. Hitstop freeze (effDtMs === 0) gates emitManualCoolSteamPuff() so no frozen stationary steam disks spawn
      clearParticles();
      s.spaceKey!.isDown = false;
      s.wasManualCoolActive = false;
      s.manualCoolSteamCooldownMs = 0;
      s.sim.turret.heat = 65;
      s.spaceKey!.isDown = true;
      s.updateVisualEffects(16, 0, 16, 16);
      expect(activeSteam()).toHaveLength(0);
      expect(s.manualCoolSteamCooldownMs).toBe(0);
      // Unfreeze (effDtMs = 16 > 0) while still held -> immediately emits 2 wisps!
      s.updateVisualEffects(16, 16, 0, 16);
      expect(activeSteam()).toHaveLength(2);
      expect(s.manualCoolSteamCooldownMs).toBe(340);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('9. [R3/R4 P1-1] enforces exact 0.000000 px² Sutherland-Hodgman overlap between cool-vent chevrons (fxGfx depth 20) and hudGfx Touch Aim Tether (drawTouchAimTether backing 4x6 ticks + backR=6.8 diamond) across 100% of [0, 540] x [0, 960] including off-center top-clamps (minReticleY = 85, 126, 146, 210) and roadside shoulder touches', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 8301);
      s.onboardingFlow.syncExternalProgress({
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      });
      s.bannerTimerMs = 0;
      s.bannerLabel.visible = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.fxGfx.recordTriangles = true;
      s.hudGfx.recordTriangles = true;

      // Hold Touch Cool Pad (Finger #2) while Finger #1 aims across highway, top-clamps, and roadside shoulders
      s.touchTracker.onPointerDown({
        pointerId: 2,
        x: 470,
        y: 874,
        wasTouch: true,
        role: 'cool',
        nowMs: 1000,
      });
      expect(s.isManualCoolEngaged()).toBe(true);

      const configureTopClamp = (minReticleY: 85 | 126 | 146 | 210) => {
        const bossPresState = s.bossPresentation.getState();
        bossPresState.bar.visible = minReticleY >= 126;
        bossPresState.bar.alpha = minReticleY >= 126 ? 1 : 0;
        s.bossLawBadgeVisible = minReticleY >= 146;
        if (minReticleY === 210) {
          s.bannerTimerMs = 1500;
          s.bannerSubtitleText = 'BOSS PHASE';
          s.bannerLabel.visible = true;
          s.bannerLabel.alpha = 1;
        } else {
          s.bannerTimerMs = 0;
          s.bannerSubtitleText = '';
          s.bannerLabel.visible = false;
          s.bannerLabel.alpha = 0;
        }
      };

      const violations: Array<{ label: string; area: number }> = [];

      const assertZeroTetherOverlap = (
        label: string,
        rawX: number,
        rawY: number,
        engageMs: number,
        reducedMotion: boolean,
        topClampMinY: 85 | 126 | 146 | 210 = 85,
        assertMinReticleY = false,
      ) => {
        configureTopClamp(topClampMinY);
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1.0,
          reducedMotion,
        };
        s.touchTracker.onPointerDown({
          pointerId: 1,
          x: rawX,
          y: rawY,
          wasTouch: true,
          role: 'aim',
          nowMs: 1010,
        });
        const aimPt = s.touchTracker.getLastAimPoint();
        s.aimX = aimPt.x;
        s.aimY = aimPt.y;
        s.sim.turret.aimAngle = Math.atan2(
          s.aimY - s.sim.turret.y,
          s.aimX - s.sim.turret.x,
        );
        s.renderInterp.snap(s.sim);

        const activeFinger = s.touchTracker.getActiveAimFinger();
        expect(activeFinger, `${label}: active touch aim finger present`).not.toBeNull();

        s.manualCoolEngageMs = engageMs;
        s.fxGfx.clear();
        s.renderWorld(1);
        s.hudGfx.clear();
        s.renderHud();

        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.hudGfx.strokePathCalls).toBe(0);

        const rx = s.lastReticleX;
        const ry = s.lastReticleY;
        if (assertMinReticleY) {
          expect(ry, `${label}: clampedReticleY === ${topClampMinY}`).toBeCloseTo(
            topClampMinY,
            3,
          );
        }

        const coolTris = collectCoolVentChevronTris(s.fxGfx.triangles, rx, ry);
        expect(coolTris, `${label}: 8 cool-vent chevron triangles`).toHaveLength(8);

        // Extract ALL actual drawTouchAimTether backing diamond (2 tris, 0x0d1015 @ 0.88) & backing 4x6 tick rects
        const tetherDiamondBackingTris = s.hudGfx.triangles.filter(
          (tri) => tri.color === 0x0d1015 && Math.abs(tri.alpha - 0.88) < 1e-4,
        );
        const tetherTickBackingRects = s.hudGfx.rects.filter(
          (r) =>
            r.color === 0x0d1015 &&
            Math.abs(r.alpha - 0.88) < 1e-4 &&
            Math.abs(r.w - 4) < 1e-4 &&
            Math.abs(r.h - 6) < 1e-4,
        );
        expect(tetherDiamondBackingTris, `${label}: 2 tether backing diamond tris`).toHaveLength(2);
        expect(
          tetherTickBackingRects.length === 0 || tetherTickBackingRects.length === 3,
          `${label}: 0 or 3 tether backing 4x6 tick rects (got ${tetherTickBackingRects.length})`,
        ).toBe(true);

        const tetherBackingTris = [
          ...tetherDiamondBackingTris,
          ...tetherTickBackingRects.flatMap(rectToTris),
        ];
        const overlapArea = triPairGroupOverlapArea(coolTris, tetherBackingTris);
        if (overlapArea > 1e-6) {
          violations.push({
            label: `${label} (engageMs=${engageMs}, rm=${reducedMotion}, rx=${rx.toFixed(2)}, ry=${ry.toFixed(2)})`,
            area: overlapArea,
          });
        }

        // Verify strict global Y-separation (maxDy = -7.9726 < -6.800 -> >= +1.17px vertical clearance from tether)
        // AND touch horizontal screen bounds [8.65, 531.35] subset of [0, 540]
        const maxCoolY = Math.max(...coolTris.flatMap((t) => [t.y0, t.y1, t.y2]));
        const minTetherY = Math.min(...tetherBackingTris.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(maxCoolY - ry, `${label}: cool-vent maxDy <= -7.97`).toBeLessThanOrEqual(-7.97);
        expect(
          minTetherY - maxCoolY,
          `${label}: tether minY strictly clears cool-vent maxY by >= 1.17px`,
        ).toBeGreaterThanOrEqual(1.17);
        const coolXs = coolTris.flatMap((t) => [t.x0, t.x1, t.x2]);
        expect(Math.min(...coolXs), `${label}: minCoolX >= 8.65 > 0`).toBeGreaterThanOrEqual(8.65);
        expect(Math.max(...coolXs), `${label}: maxCoolX <= 531.35 < 540`).toBeLessThanOrEqual(531.35);
      };

      // 9a. Canonical highway touch positions: left edge (50, 442), center (270, 442), right edge (490, 442)
      configureTopClamp(85);
      for (const [label, x, y] of [
        ['left-highway (50, 442)', 50, 442],
        ['center-highway (270, 442)', 270, 442],
        ['right-highway (490, 442)', 490, 442],
        ['top-clamp (270, 110)', 270, 110],
      ] as const) {
        for (const engageMs of [0, 80, 160] as const) {
          assertZeroTetherOverlap(label, x, y, engageMs, false);
        }
        assertZeroTetherOverlap(label, x, y, 160, true);
      }

      // 9b. Continuous sweep across top-clamp dy in [8, 42] (rawY in [93..127] at x=270 -> clampedReticleY=85, fy=rawY)
      for (const dy of [8, 14, 19, 22, 25, 27, 30, 33, 36, 39, 42] as const) {
        assertZeroTetherOverlap(`top-clamp dy=${dy}`, 270, 85 + dy, 0, false, 85, true);
        assertZeroTetherOverlap(`top-clamp dy=${dy}`, 270, 85 + dy, 160, false, 85, true);
      }

      // 9c. Off-center top-clamps across rawX in [50..490] for minReticleY in {85, 126, 146, 210} (tilted ray-projected tether fx !== ax, including fy === ay tightest bound at rawY = 10)
      for (const minReticleY of [85, 126, 146, 210] as const) {
        for (const rawX of [50, 120, 200, 340, 420, 490] as const) {
          for (const rawY of [10, minReticleY + 15, minReticleY + 21, minReticleY + 25, minReticleY + 34] as const) {
            assertZeroTetherOverlap(
              `off-center top-clamp minY=${minReticleY} raw=(${rawX},${rawY})`,
              rawX,
              rawY,
              0,
              false,
              minReticleY,
              true,
            );
            assertZeroTetherOverlap(
              `off-center top-clamp minY=${minReticleY} raw=(${rawX},${rawY})`,
              rawX,
              rawY,
              160,
              false,
              minReticleY,
              true,
            );
          }
        }
      }

      // 9d. Roadside shoulder touches across rawX in [0, 15, 27, 38, 502, 513, 525, 540] & rawY in [0, 110, 147, 167, 231, 400, 850, 890, 960]
      for (const rawX of [0, 15, 27, 38, 502, 513, 525, 540] as const) {
        for (const rawY of [0, 110, 147, 167, 231, 400, 850, 890, 960] as const) {
          assertZeroTetherOverlap(
            `shoulder raw=(${rawX},${rawY})`,
            rawX,
            rawY,
            0,
            false,
            85,
          );
          assertZeroTetherOverlap(
            `shoulder raw=(${rawX},${rawY})`,
            rawX,
            rawY,
            160,
            false,
            85,
          );
          assertZeroTetherOverlap(
            `shoulder raw=(${rawX},${rawY})`,
            rawX,
            rawY,
            160,
            true,
            85,
          );
        }
      }

      // 9e. Roadside shoulder touches combined with Boss HP / Law Badge / Banner top-clamps (minReticleY = 126, 146, 210)
      for (const minReticleY of [126, 146, 210] as const) {
        for (const rawX of [0, 15, 27, 513, 525, 540] as const) {
          assertZeroTetherOverlap(
            `shoulder+top-clamp minY=${minReticleY} raw=(${rawX},${minReticleY + 21})`,
            rawX,
            minReticleY + 21,
            0,
            false,
            minReticleY,
            true,
          );
          assertZeroTetherOverlap(
            `shoulder+top-clamp minY=${minReticleY} raw=(${rawX},${minReticleY + 21})`,
            rawX,
            minReticleY + 21,
            160,
            false,
            minReticleY,
            true,
          );
        }
      }

      const worstViolations = [...violations]
        .sort((a, b) => b.area - a.area)
        .slice(0, 6)
        .map((v) => `${v.label} => ${v.area.toFixed(4)} px²`)
        .join('\n  ');
      expect(
        violations.length,
        `Expected 0 touch tether overlaps across [0,540]x[0,960], found ${violations.length} (worst:\n  ${worstViolations})`,
      ).toBe(0);

      configureTopClamp(85);
      s.touchTracker.onPointerUp(1, 1050);
      s.touchTracker.onPointerUp(2, 1050);
      s.fxGfx.recordTriangles = false;
      s.hudGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('10. [R3 P2-1] enforces exact 0.000000 px² Sutherland-Hodgman overlap between cool-vent chevrons and overheatUnlockReticleMs 24-seg snap ring backing (r=18, w=4.2 -> outerR=20.1) at t=0ms..11.1ms under reducedMotion=true/false', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = makeCombatSim('ashrain', 8302);
      s.sim.turret.overheated = false;
      s.aimX = 270;
      s.aimY = 360;
      s.spaceKey!.isDown = true;
      s.fxGfx.recordTriangles = true;

      for (const reducedMotion of [true, false] as const) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1.0,
          reducedMotion,
        };
        s.prefersReducedMotion = false;

        // Sweep unlock snap ring at t = 0ms (180ms remaining, outerR = 20.1), 5ms, 11.1ms, and 30ms
        for (const elapsedMs of [0, 5, 11.1, 30] as const) {
          for (const engageMs of [0, 80, 160] as const) {
            s.overheatUnlockReticleMs = 180 - elapsedMs;
            s.manualCoolEngageMs = engageMs;
            s.fxGfx.clear();
            s.renderWorld(1);

            expect(s.fxGfx.strokePathCalls).toBe(0);
            const rx = s.lastReticleX;
            const ry = s.lastReticleY;

            const coolTris = collectCoolVentChevronTris(s.fxGfx.triangles, rx, ry);
            expect(
              coolTris,
              `rm=${reducedMotion} t=${elapsedMs}ms engage=${engageMs}: 8 cool-vent tris`,
            ).toHaveLength(8);

            // Extract actual 24-segment drawPrecomputedRingFast backing (48 tris, 0x090b10, r > 14 -> excludes r=10 reticle ring)
            const unlockBackingTris = s.fxGfx.triangles.filter((tri) => {
              if (tri.color !== 0x090b10) return false;
              const maxR = Math.max(
                Math.hypot(tri.x0 - rx, tri.y0 - ry),
                Math.hypot(tri.x1 - rx, tri.y1 - ry),
                Math.hypot(tri.x2 - rx, tri.y2 - ry),
              );
              return maxR >= 14;
            });
            expect(
              unlockBackingTris,
              `rm=${reducedMotion} t=${elapsedMs}ms: 48 unlock ring backing tris`,
            ).toHaveLength(48);

            // At t=0ms verify actual rendered outerR === 15.10 (reducedMotion) or 20.10 (standard)
            if (elapsedMs === 0) {
              const maxUnlockR = Math.max(
                ...unlockBackingTris.flatMap((t) => [
                  Math.hypot(t.x0 - rx, t.y0 - ry),
                  Math.hypot(t.x1 - rx, t.y1 - ry),
                  Math.hypot(t.x2 - rx, t.y2 - ry),
                ]),
              );
              expect(maxUnlockR).toBeCloseTo(reducedMotion ? 15.1 : 20.1, 4);
            }

            const overlapArea = triPairGroupOverlapArea(coolTris, unlockBackingTris);
            expect(
              overlapArea,
              `rm=${reducedMotion} t=${elapsedMs}ms engage=${engageMs}: 0.000000 px² overlap vs overheatUnlockReticleMs backing ring`,
            ).toBeLessThanOrEqual(1e-6);

            // Verify radial clearance of actual cool-vent vertices (minR = 20.9915 > 20.10) & inner bbox corner (20.471 > 20.10)
            const minCoolVertexR = Math.min(
              ...coolTris.flatMap((t) => [
                Math.hypot(t.x0 - rx, t.y0 - ry),
                Math.hypot(t.x1 - rx, t.y1 - ry),
                Math.hypot(t.x2 - rx, t.y2 - ry),
              ]),
            );
            expect(
              minCoolVertexR,
              `rm=${reducedMotion} t=${elapsedMs}ms engage=${engageMs}: min vertex radius >= 20.99 > 20.10`,
            ).toBeGreaterThanOrEqual(20.99);
            const minCoolAbsDx = Math.min(
              ...coolTris.flatMap((t) => [Math.abs(t.x0 - rx), Math.abs(t.x1 - rx), Math.abs(t.x2 - rx)]),
            );
            const minCoolAbsDy = Math.min(
              ...coolTris.flatMap((t) => [Math.abs(t.y0 - ry), Math.abs(t.y1 - ry), Math.abs(t.y2 - ry)]),
            );
            expect(
              Math.hypot(minCoolAbsDx, minCoolAbsDy),
              `rm=${reducedMotion} t=${elapsedMs}ms engage=${engageMs}: inner bbox corner hypot >= 20.47 > 20.10`,
            ).toBeGreaterThanOrEqual(20.47);
          }
        }
      }

      s.overheatUnlockReticleMs = 0;
      s.fxGfx.recordTriangles = false;
    } finally {
      scene.events.emit('shutdown');
    }
  });
});
