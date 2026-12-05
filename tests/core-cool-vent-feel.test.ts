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
    public fillRect(): this { return this; }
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

interface RecordingGfxProbe {
  recordTriangles: boolean;
  strokePathCalls: number;
  clear(): void;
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
  reticleThrottleShiftMs: number;
  reticleThrottleShiftDir: -1 | 0 | 1;
  lastHeatMode: string;
  spaceKey?: { isDown: boolean; emit: (ev: string, ...args: unknown[]) => void };
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  particles: ParticleProbe[];
  worldGfx: RecordingGfxProbe;
  fxGfx: RecordingGfxProbe;
  touchTracker: {
    isCoolPadHeld(): boolean;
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
  resetHeldInputs(): void;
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
    const dy = Math.abs(cy - reticleY);
    return dx <= 4.5 && dy >= 14 && dy <= 26;
  });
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

      // 2e. Sustained hold at heat >= 25 emits periodic puff strictly after >= 340ms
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

  it('4. renders zero-strokePath top/bottom inward reticle chevrons with 0.000000 px² self-overlap, 160ms inward snap (0px in reducedMotion), disjointness from throttle/diagonal zones, hidden outside manual cool, and WCAG |ΔL| < 0.085 across all 72 surfaces', () => {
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

      // 4b. Active manual cool via Space -> 8 triangles, 0 strokePath, exact 0 self-overlap, inward orientation
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.spaceKey!.isDown = true;
      s.manualCoolEngageMs = 160; // peak outward snapOffsetPx = 2.5
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      const snapTris = collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360);
      expect(snapTris).toHaveLength(8);
      expect(totalTriArea(snapTris)).toBeCloseTo(38.2685, 2);
      expect(totalTriOverlapArea(snapTris), 'snap chevrons zero self-overlap').toBeLessThanOrEqual(
        1e-6,
      );

      // Verify exact inward pointing orientation & strict spatial bounds (|dx| <= 4.5, |dy| in [14, 26])
      const topSnap = snapTris.filter((t) => (t.y0 + t.y1 + t.y2) / 3 < 360);
      const botSnap = snapTris.filter((t) => (t.y0 + t.y1 + t.y2) / 3 > 360);
      expect(topSnap).toHaveLength(4);
      expect(botSnap).toHaveLength(4);
      for (const tri of snapTris) {
        for (const [vx, vy] of [
          [tri.x0, tri.y0],
          [tri.x1, tri.y1],
          [tri.x2, tri.y2],
        ] as const) {
          expect(Math.abs(vx - 270)).toBeLessThanOrEqual(4.5);
          expect(Math.abs(vy - 360)).toBeGreaterThanOrEqual(15.5);
          expect(Math.abs(vy - 360)).toBeLessThanOrEqual(26);
          // 100% disjoint from diagonal hit-confirm zone (|dx|,|dy| <= 13)
          expect(Math.abs(vy - 360)).toBeGreaterThan(13);
        }
      }
      // Top chevron points DOWNWARD/inward: apex at x === 270 has larger Y than outer wings at |x - 270| > 2
      const topApexMaxY = Math.max(
        ...topSnap
          .flatMap((t) => [
            { x: t.x0, y: t.y0 },
            { x: t.x1, y: t.y1 },
            { x: t.x2, y: t.y2 },
          ])
          .filter((p) => Math.abs(p.x - 270) < 1e-6)
          .map((p) => p.y),
      );
      const topWingMeanY =
        topSnap
          .flatMap((t) => [
            { x: t.x0, y: t.y0 },
            { x: t.x1, y: t.y1 },
            { x: t.x2, y: t.y2 },
          ])
          .filter((p) => Math.abs(p.x - 270) > 2)
          .reduce((acc, p, _, arr) => acc + p.y / arr.length, 0);
      expect(topApexMaxY).toBeGreaterThan(topWingMeanY);

      // Bottom chevron points UPWARD/inward: apex at x === 270 has smaller Y than outer wings at |x - 270| > 2
      const botApexMinY = Math.min(
        ...botSnap
          .flatMap((t) => [
            { x: t.x0, y: t.y0 },
            { x: t.x1, y: t.y1 },
            { x: t.x2, y: t.y2 },
          ])
          .filter((p) => Math.abs(p.x - 270) < 1e-6)
          .map((p) => p.y),
      );
      const botWingMeanY =
        botSnap
          .flatMap((t) => [
            { x: t.x0, y: t.y0 },
            { x: t.x1, y: t.y1 },
            { x: t.x2, y: t.y2 },
          ])
          .filter((p) => Math.abs(p.x - 270) > 2)
          .reduce((acc, p, _, arr) => acc + p.y / arr.length, 0);
      expect(botApexMinY).toBeLessThan(botWingMeanY);

      // 4c. 160ms inward snap settles inward by 2.5px at manualCoolEngageMs = 0
      const snapTopMeanY =
        topSnap.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / topSnap.length;
      const snapBotMeanY =
        botSnap.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / botSnap.length;

      s.manualCoolEngageMs = 0;
      s.fxGfx.clear();
      s.renderWorld(1);
      const settledTris = collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360);
      expect(settledTris).toHaveLength(8);
      expect(totalTriOverlapArea(settledTris), 'settled chevrons zero overlap').toBeLessThanOrEqual(
        1e-6,
      );
      const settledTop = settledTris.filter((t) => (t.y0 + t.y1 + t.y2) / 3 < 360);
      const settledBot = settledTris.filter((t) => (t.y0 + t.y1 + t.y2) / 3 > 360);
      const settledTopMeanY =
        settledTop.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / settledTop.length;
      const settledBotMeanY =
        settledBot.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / settledBot.length;
      expect(settledTopMeanY - snapTopMeanY).toBeCloseTo(2.5, 2);
      expect(snapBotMeanY - settledBotMeanY).toBeCloseTo(2.5, 2);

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
      const rmTop = rmTris.filter((t) => (t.y0 + t.y1 + t.y2) / 3 < 360);
      const rmTopMeanY = rmTop.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / rmTop.length;
      expect(rmTopMeanY).toBeCloseTo(settledTopMeanY, 4);
      for (const t of rmTris) {
        expect(t.alpha).toBeLessThanOrEqual(0.32);
      }

      // 4e. Simultaneous throttle-shift chevrons + manual-cool chevrons are 100% disjoint (0 pairwise overlap)
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.reticleThrottleShiftMs = 160;
      s.reticleThrottleShiftDir = 1;
      s.manualCoolEngageMs = 80;
      s.fxGfx.clear();
      s.renderWorld(1);
      const coolSimult = collectCoolVentChevronTris(s.fxGfx.triangles, 270, 360);
      const shiftSimult = s.fxGfx.triangles.filter((tri) => {
        const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
        const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
        return Math.abs(cx - 270) >= 19 && Math.abs(cx - 270) <= 28 && Math.abs(cy - 360) <= 10;
      });
      expect(coolSimult).toHaveLength(8);
      expect(shiftSimult).toHaveLength(8);
      expect(
        totalTriOverlapArea([...coolSimult, ...shiftSimult]),
        'cool-vent & throttle-shift chevrons zero overlap',
      ).toBeLessThanOrEqual(1e-6);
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

  it('5. resets all 4 manual-cool scalar fields across every lifecycle boundary and non-combat/overheat/armory transitions', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    const assertAllReset = (label: string) => {
      expect(s.wasManualCoolActive, `${label}: wasManualCoolActive`).toBe(false);
      expect(s.manualCoolEngageMs, `${label}: manualCoolEngageMs`).toBe(0);
      expect(s.manualCoolSteamCooldownMs, `${label}: manualCoolSteamCooldownMs`).toBe(0);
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

      armAll();
      s.openArmory(0);
      assertAllReset('openArmory');
      s.armoryOpen = false;

      armAll();
      s.openTurretShowcase('ashrain', 'preview', false);
      assertAllReset('openTurretShowcase');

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

      armAll();
      s.resetHeldInputs();
      assertAllReset('resetHeldInputs');

      // updateVisualEffects clears all 4 on non-combat, armoryOpen, or overheated
      armAll();
      s.sim.phase = 'intermission';
      s.updateVisualEffects(16, 16, 0, 16);
      assertAllReset('updateVisualEffects(intermission)');

      armAll();
      s.armoryOpen = true;
      s.updateVisualEffects(16, 16, 0, 16);
      assertAllReset('updateVisualEffects(armoryOpen)');
      s.armoryOpen = false;

      armAll();
      s.sim.turret.overheated = true;
      s.updateVisualEffects(16, 16, 0, 16);
      assertAllReset('updateVisualEffects(overheated)');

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
});
