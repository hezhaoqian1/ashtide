import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimState,
} from '../src/sim/index.ts';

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

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const { MockSceneBase, RecordingGraphics } = vi.hoisted(() => {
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
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public scale = 1;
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
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(s = 1): this { this.scale = s; return this; }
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
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class RecordingGraphics {
    public depth = 0;
    public curFillColor = 0;
    public curFillAlpha = 1;
    public seq = 0;
    public clearCalls = 0;
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public fillPathCalls = 0;
    public triangles: RecordedTri[] = [];
    public rects: RecordedRect[] = [];

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.clearCalls += 1;
      this.seq = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillPathCalls = 0;
      this.triangles.length = 0;
      this.rects.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.rects.push({
        order: this.seq++,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public strokeRect(): this {
      this.strokeRectCalls += 1;
      return this;
    }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.triangles.push({
        order: this.seq++,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
      return this;
    }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      return this;
    }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    };
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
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
      graphics: () => new RecordingGraphics(),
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

  return { MockSceneBase, RecordingGraphics };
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

type RecordingGfx = InstanceType<typeof RecordingGraphics>;

interface ParticleSlot {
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
  rotation: number;
  vRot: number;
  kind: 'spark' | 'shard' | 'steam';
  clipToHighway?: boolean;
  bright?: boolean;
}

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  bright?: boolean;
}

interface BlastBandSlot {
  active: boolean;
  leftX: number;
  rightX: number;
  startY: number;
  endY: number;
  elapsedMs: number;
  lifeMs: number;
  bright?: boolean;
}

interface ChainSweepSlot {
  active: boolean;
  x: number;
  y: number;
  spanRadius: number;
  ringAlpha: number;
  tier: 'sweep' | 'collapse';
  pointCount: number;
  xs: number[];
  ys: number[];
  elapsedMs: number;
  lifeMs: number;
  bright?: boolean;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  breachFlashMs: number;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  worldGfx: RecordingGfx;
  fxGfx: RecordingGfx;
  particles: ParticleSlot[];
  impactRings: ImpactRingSlot[];
  blastBands: BlastBandSlot[];
  chainSweeps: ChainSweepSlot[];
  create: () => void;
  startNewRun: (seed?: number) => void;
  resetTransientWorldFxPools: () => void;
  renderWorld: (alpha: number) => void;
  drawTurret: (
    g: RecordingGfx,
    fx: RecordingGfx,
    angle: number,
    recoil: number,
    expansionThrottledInv?: number,
    hasPriorWorldFxOverlay?: boolean,
  ) => unknown;
  getMetaStore: () => {
    resetForTesting: (seed?: Record<string, unknown>) => void;
  };
  events: { emit: (event: string) => void };
}

type Rgb = readonly [number, number, number];

const BACKING_DARK_HEX = 0x0d1015;
const ROAD_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

function unpackHex(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relLum(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: Rgb, alpha: number, bg: Rgb): Rgb {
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

const activeScenes: SceneProbe[] = [];

function createTestScene(seed = 83001): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.getMetaStore().resetForTesting({
    ash: 20,
    totalAshEarned: 20,
    onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
  });
  scene.create();
  scene.startNewRun(seed);
  scene.sim.phase = 'combat';
  scene.sim.ashers.length = 0;
  scene.sim.projectiles.length = 0;
  scene.sim.turret.heat = 0;
  scene.sim.turret.overheated = false;
  scene.sim.turret.inRedlineZone = false;
  scene.armoryOpen = false;
  scene.prefersReducedMotion = false;
  scene.muzzleFlash.remainingMs = 0;
  scene.breachFlashMs = 0;
  scene.resetTransientWorldFxPools();
  activeScenes.push(scene);
  return scene;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const s = activeScenes.pop()!;
    try {
      s.events.emit('shutdown');
    } catch {
      // ignore teardown noise
    }
  }
});

describe('R83 AshtideScene P1 Fixes (R83-F1 & R83-F2 / R88-D2)', () => {
  // ---------------------------------------------------------------------------
  // 1. [R83-F1 · P1] Non-redline muzzle flash outer plume 101-step monotonicity
  // ---------------------------------------------------------------------------
  describe('R83-F1: Non-redline muzzle flash outer plume uses synchronized monotonic 0xd99226 -> 0xf59e0b ramp', () => {
    it('enforces zero raw, float & 8-bit luminance inversion across all 101 steps (0%..100%), exact endpoints, |ΔL(0->1%)| < 0.03, and WCAG >= 3.05:1 over bare & backed #181c23..#333845', () => {
      const s = createTestScene(83101);
      const backRgb = unpackHex(BACKING_DARK_HEX);
      const hazardRgb = unpackHex(0xbc8025);

      for (const tFrac of [1.0, 0.5] as const) {
        let prevRawLum = -1;
        const prev = new Map<string, { f: number; b8: number }>();

        for (let pct = 0; pct <= 100; pct += 1) {
          const fi = pct / 100;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: pct > 0,
            flashIntensity: fi,
          };
          s.muzzleFlash.x = TURRET_X;
          s.muzzleFlash.y = s.sim.turret.y - 38;
          s.muzzleFlash.angle = -Math.PI / 2;
          s.muzzleFlash.totalMs = 60;
          s.muzzleFlash.remainingMs = 60 * tFrac;
          s.muzzleFlash.inRedline = false;
          s.muzzleFlash.bright = true;

          s.worldGfx.clear();
          s.fxGfx.clear();
          s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0, 1, false);
          expect(s.fxGfx.strokePathCalls).toBe(0);

          const backTri = s.fxGfx.triangles.find((tr) => tr.color === BACKING_DARK_HEX);
          const outerTri = s.fxGfx.triangles.find(
            (tr) => tr.color !== BACKING_DARK_HEX && tr.color !== 0xffffff,
          );
          expect(backTri, `muzzle backing @ ${pct}% t=${tFrac}`).toBeDefined();
          expect(outerTri, `muzzle outer plume @ ${pct}% t=${tFrac}`).toBeDefined();

          if (pct === 0) {
            expect(outerTri!.color).toBe(0xd99226);
            expect(outerTri!.alpha).toBeCloseTo(0.76 * tFrac, 5);
            expect(backTri!.alpha).toBeCloseTo(0.88 * tFrac, 5);
          }
          if (pct === 100) {
            expect(outerTri!.color).toBe(0xf59e0b);
            expect(outerTri!.alpha).toBeCloseTo(0.96 * tFrac, 5);
            expect(backTri!.alpha).toBeCloseTo(0.9 * tFrac, 5);
          }

          const fgRgb = unpackHex(outerTri!.color);
          const rawLum = relLum(fgRgb);
          if (prevRawLum >= 0) {
            expect(
              rawLum,
              `muzzle outer plume raw lum ${pct - 1}%->${pct}% (t=${tFrac})`,
            ).toBeGreaterThanOrEqual(prevRawLum - 1e-12);
          }
          prevRawLum = rawLum;

          if (tFrac === 1.0) {
            const hzBkF = blendFloat(backRgb, backTri!.alpha, hazardRgb);
            const hzBk8 = blend8Bit(backRgb, backTri!.alpha, hazardRgb);
            expect(
              contrastRatio(relLum(blendFloat(fgRgb, outerTri!.alpha, hzBkF)), relLum(hzBkF)),
              `muzzle outer backed float CR over #bc8025 @ ${pct}%`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              contrastRatio(relLum(blend8Bit(fgRgb, outerTri!.alpha, hzBk8)), relLum(hzBk8)),
              `muzzle outer backed 8-bit CR over #bc8025 @ ${pct}%`,
            ).toBeGreaterThanOrEqual(3.05);
          }

          for (const surf of ROAD_SURFACES) {
            const bgRgb = unpackHex(surf.hex);
            const bkF = blendFloat(backRgb, backTri!.alpha, bgRgb);
            const bk8 = blend8Bit(backRgb, backTri!.alpha, bgRgb);

            const lBackedF = relLum(blendFloat(fgRgb, outerTri!.alpha, bkF));
            const lBacked8 = relLum(blend8Bit(fgRgb, outerTri!.alpha, bk8));
            const lBareF = relLum(blendFloat(fgRgb, outerTri!.alpha, bgRgb));
            const lBare8 = relLum(blend8Bit(fgRgb, outerTri!.alpha, bgRgb));

            if (tFrac === 1.0) {
              expect(
                contrastRatio(lBackedF, relLum(bkF)),
                `muzzle outer backed float CR over ${surf.label} @ ${pct}%`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                contrastRatio(lBacked8, relLum(bk8)),
                `muzzle outer backed 8-bit CR over ${surf.label} @ ${pct}%`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                contrastRatio(lBareF, relLum(bgRgb)),
                `muzzle outer bare float CR over ${surf.label} @ ${pct}%`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                contrastRatio(lBare8, relLum(bgRgb)),
                `muzzle outer bare 8-bit CR over ${surf.label} @ ${pct}%`,
              ).toBeGreaterThanOrEqual(3.05);
            }

            const bkKey = `${surf.label}:backed`;
            const bareKey = `${surf.label}:bare`;
            const pBk = prev.get(bkKey);
            if (pBk !== undefined) {
              expect(
                lBackedF,
                `muzzle outer backed float ${pct - 1}%->${pct}% over ${surf.label} (t=${tFrac})`,
              ).toBeGreaterThanOrEqual(pBk.f - 1e-9);
              expect(
                lBacked8,
                `muzzle outer backed 8-bit ${pct - 1}%->${pct}% over ${surf.label} (t=${tFrac})`,
              ).toBeGreaterThanOrEqual(pBk.b8 - 1e-9);
              if (pct === 1 || pct === 100) {
                expect(Math.abs(lBackedF - pBk.f)).toBeLessThan(0.03);
                expect(Math.abs(lBacked8 - pBk.b8)).toBeLessThan(0.03);
              }
            }
            prev.set(bkKey, { f: lBackedF, b8: lBacked8 });

            const pBare = prev.get(bareKey);
            if (pBare !== undefined) {
              expect(
                lBareF,
                `muzzle outer bare float ${pct - 1}%->${pct}% over ${surf.label} (t=${tFrac})`,
              ).toBeGreaterThanOrEqual(pBare.f - 1e-9);
              expect(
                lBare8,
                `muzzle outer bare 8-bit ${pct - 1}%->${pct}% over ${surf.label} (t=${tFrac})`,
              ).toBeGreaterThanOrEqual(pBare.b8 - 1e-9);
              if (pct === 1 || pct === 100) {
                expect(Math.abs(lBareF - pBare.f)).toBeLessThan(0.03);
                expect(Math.abs(lBare8 - pBare.b8)).toBeLessThan(0.03);
              }
            }
            prev.set(bareKey, { f: lBareF, b8: lBare8 });
          }
        }
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 2. [R83-F2 · P1 / R88-D2] sparkBackGfx & ringBackGfx depth elevation over prior fx overlays
  // ---------------------------------------------------------------------------
  describe('R83-F2 / R88-D2: sparkBackGfx & ringBackGfx elevate to fxGfx (depth 20) over prior fx overlays', () => {
    it('elevates Pass 1 bright spark backing to fxGfx strictly AFTER co-spawned blastBands and BEFORE Pass 2 spark strokes (WebGL & Canvas2D aligned, CR >= 3.05:1 over bright blast front, throttled sparks stay unbacked)', () => {
      const s = createTestScene(83201);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

      // Co-spawn bright overheat thermal blastBand + 2 bright sparks overlapping at y = 420
      const band = s.blastBands[0]!;
      band.active = true;
      band.bright = true;
      band.leftX = ROAD_LEFT;
      band.rightX = ROAD_RIGHT;
      band.startY = 520;
      band.endY = 320;
      band.lifeMs = 300;
      band.elapsedMs = 60;

      for (let i = 0; i < 2; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.bright = true;
        p.x = 190 + i * 24;
        p.y = 420;
        p.vx = 0;
        p.vy = -180;
        p.size = 5;
        p.color = 0xfef08a;
        p.alpha = 1;
        p.elapsedMs = 0;
        p.lifeMs = 240;
      }

      // 1) WebGL path (fillTriangle available on worldGfx & fxGfx)
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.worldGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.strokePathCalls).toBe(0);

      // Zero spark backing triangles leaked onto worldGfx (depth 10) beneath blastBand (depth 20)
      const worldSparkBack = s.worldGfx.triangles.filter((t) => {
        if (t.color !== BACKING_DARK_HEX) return false;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cx >= 170 && cx <= 240 && Math.abs(cy - 420) < 25;
      });
      expect(worldSparkBack).toHaveLength(0);

      // Blast band draws full-width fillRects on fxGfx (excluding reticle ticks drawn later); ALL 4 spark backing tris MUST appear on fxGfx AFTER blastBand & BEFORE spark fg
      const blastRects = s.fxGfx.rects.filter((r) => r.w >= ROAD_RIGHT - ROAD_LEFT - 1);
      expect(blastRects.length).toBeGreaterThanOrEqual(4);
      const maxBlastOrder = Math.max(...blastRects.map((r) => r.order));
      const fxSparkRegion = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cx >= 170 && cx <= 240 && Math.abs(cy - 420) < 25;
      });
      const fxSparkBack = fxSparkRegion.filter((t) => t.color === BACKING_DARK_HEX);
      const fxSparkFg = fxSparkRegion.filter((t) => t.color !== BACKING_DARK_HEX);

      expect(fxSparkBack).toHaveLength(4);
      expect(fxSparkFg).toHaveLength(4);
      expect(Math.min(...fxSparkBack.map((t) => t.order))).toBeGreaterThan(maxBlastOrder);
      expect(Math.max(...fxSparkBack.map((t) => t.order))).toBeLessThan(
        Math.min(...fxSparkFg.map((t) => t.order)),
      );

      // Composited over bright blast front (#fff7ed), dark-backed spark stroke achieves WCAG >= 3.05:1
      const blastFront = unpackHex(0xfff7ed);
      const backedSurface = blendFloat(unpackHex(BACKING_DARK_HEX), fxSparkBack[0]!.alpha, blastFront);
      const fgComposite = blendFloat(
        unpackHex(fxSparkFg[0]!.color),
        fxSparkFg[0]!.alpha,
        backedSurface,
      );
      expect(contrastRatio(relLum(fgComposite), relLum(backedSurface))).toBeGreaterThanOrEqual(3.05);

      // 2) Canvas2D fallback (no fillTriangle on worldGfx) matches WebGL ordering strictly
      const origWorldGfx = s.worldGfx;
      const canvasWorldGfx = new RecordingGraphics();
      (canvasWorldGfx as unknown as { fillTriangle: undefined }).fillTriangle = undefined;
      s.worldGfx = canvasWorldGfx;
      try {
        s.fxGfx.clear();
        s.renderWorld(1);
        const c2dBlastRects = s.fxGfx.rects.filter((r) => r.w >= ROAD_RIGHT - ROAD_LEFT - 1);
        expect(c2dBlastRects.length).toBeGreaterThanOrEqual(4);
        const c2dBlastOrder = Math.max(...c2dBlastRects.map((r) => r.order));
        const c2dSparkRegion = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return cx >= 170 && cx <= 240 && Math.abs(cy - 420) < 25;
        });
        const c2dBack = c2dSparkRegion.filter((t) => t.color === BACKING_DARK_HEX);
        const c2dFg = c2dSparkRegion.filter((t) => t.color !== BACKING_DARK_HEX);
        expect(c2dBack).toHaveLength(4);
        expect(c2dFg).toHaveLength(4);
        expect(Math.min(...c2dBack.map((t) => t.order))).toBeGreaterThan(c2dBlastOrder);
        expect(Math.max(...c2dBack.map((t) => t.order))).toBeLessThan(
          Math.min(...c2dFg.map((t) => t.order)),
        );
      } finally {
        s.worldGfx = origWorldGfx;
      }

      // 3) Throttled !bright sparks stay strictly unbacked on BOTH worldGfx & fxGfx even with active blastBand
      s.particles[0]!.bright = false;
      s.particles[1]!.bright = false;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const throttledFxBack = s.fxGfx.triangles.filter((t) => {
        if (t.color !== BACKING_DARK_HEX) return false;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cx >= 170 && cx <= 240 && Math.abs(cy - 420) < 25;
      });
      const throttledWorldBack = s.worldGfx.triangles.filter((t) => {
        if (t.color !== BACKING_DARK_HEX) return false;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cx >= 170 && cx <= 240 && Math.abs(cy - 420) < 25;
      });
      expect(throttledFxBack).toHaveLength(0);
      expect(throttledWorldBack).toHaveLength(0);
    });

    it('elevates impactRing dark backing over blastBands and elevates spark backing over prior drawTurret muzzleFlash / impactRing / chainSweep while preserving isolated worldGfx routing', () => {
      const s = createTestScene(83202);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

      // 1) Co-spawned blastBand + bright impactRing -> ring backing MUST elevate onto fxGfx AFTER blastBand & BEFORE ring fg
      const band = s.blastBands[0]!;
      band.active = true;
      band.bright = true;
      band.leftX = ROAD_LEFT;
      band.rightX = ROAD_RIGHT;
      band.startY = 500;
      band.endY = 340;
      band.lifeMs = 300;
      band.elapsedMs = 60;

      const ring = s.impactRings[0]!;
      ring.active = true;
      ring.bright = true;
      ring.x = 200;
      ring.y = 420;
      ring.startRadius = 24;
      ring.endRadius = 60;
      ring.color = 0xfbbf24;
      ring.alpha = 0.96;
      ring.lifeMs = 200;
      ring.elapsedMs = 0;

      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);

      const worldRingBack = s.worldGfx.triangles.filter((t) => {
        if (t.color !== BACKING_DARK_HEX) return false;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(Math.hypot(cx - 200, cy - 420) - 24) < 8;
      });
      expect(worldRingBack).toHaveLength(0);

      const ringBlastRects = s.fxGfx.rects.filter((r) => r.w >= ROAD_RIGHT - ROAD_LEFT - 1);
      expect(ringBlastRects.length).toBeGreaterThanOrEqual(4);
      const maxBlastOrder = Math.max(...ringBlastRects.map((r) => r.order));
      const fxRingTris = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(Math.hypot(cx - 200, cy - 420) - 24) < 8;
      });
      const fxRingBack = fxRingTris.filter((t) => t.color === BACKING_DARK_HEX);
      const fxRingFg = fxRingTris.filter((t) => t.color !== BACKING_DARK_HEX);
      expect(fxRingBack.length).toBeGreaterThanOrEqual(28);
      expect(fxRingFg.length).toBeGreaterThanOrEqual(28);
      expect(Math.min(...fxRingBack.map((t) => t.order))).toBeGreaterThan(maxBlastOrder);
      expect(Math.max(...fxRingBack.map((t) => t.order))).toBeLessThan(
        Math.min(...fxRingFg.map((t) => t.order)),
      );

      // 2) Prior drawTurret muzzleFlash fx + bright spark -> spark backing elevates onto fxGfx AFTER muzzleFlash
      s.resetTransientWorldFxPools();
      s.muzzleFlash.x = TURRET_X;
      s.muzzleFlash.y = s.sim.turret.y - 38;
      s.muzzleFlash.angle = -Math.PI / 2;
      s.muzzleFlash.totalMs = 60;
      s.muzzleFlash.remainingMs = 60;
      s.muzzleFlash.inRedline = false;
      s.muzzleFlash.bright = true;

      const sp = s.particles[0]!;
      sp.active = true;
      sp.kind = 'spark';
      sp.bright = true;
      sp.x = 190;
      sp.y = 420;
      sp.vx = 0;
      sp.vy = -180;
      sp.size = 5;
      sp.color = 0xfbbf24;
      sp.alpha = 1;
      sp.elapsedMs = 0;
      sp.lifeMs = 240;

      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);

      const sparkOnFx = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 190, cy - 420) < 25;
      });
      const sparkBackFx = sparkOnFx.filter((t) => t.color === BACKING_DARK_HEX);
      const sparkFgFx = sparkOnFx.filter((t) => t.color !== BACKING_DARK_HEX);
      expect(sparkBackFx).toHaveLength(2);
      expect(sparkFgFx).toHaveLength(2);
      expect(Math.max(...sparkBackFx.map((t) => t.order))).toBeLessThan(
        Math.min(...sparkFgFx.map((t) => t.order)),
      );

      // 3) Prior impactRing (no blastBand/muzzleFlash) + bright spark -> spark backing elevates onto fxGfx AFTER impactRing fg
      s.muzzleFlash.remainingMs = 0;
      const ring2 = s.impactRings[0]!;
      ring2.active = true;
      ring2.bright = true;
      ring2.x = 270;
      ring2.y = 420;
      ring2.startRadius = 24;
      ring2.endRadius = 60;
      ring2.color = 0xfbbf24;
      ring2.alpha = 0.96;
      ring2.lifeMs = 200;
      ring2.elapsedMs = 0;

      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);

      const ring2FgOrders = s.fxGfx.triangles
        .filter((t) => {
          if (t.color === BACKING_DARK_HEX) return false;
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.abs(Math.hypot(cx - 270, cy - 420) - 24) < 8;
        })
        .map((t) => t.order);
      expect(ring2FgOrders.length).toBeGreaterThanOrEqual(28);
      const sparkAfterRing = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 190, cy - 420) < 25;
      });
      const sparkAfterRingBack = sparkAfterRing.filter((t) => t.color === BACKING_DARK_HEX);
      const sparkAfterRingFg = sparkAfterRing.filter((t) => t.color !== BACKING_DARK_HEX);
      expect(sparkAfterRingBack).toHaveLength(2);
      expect(sparkAfterRingFg).toHaveLength(2);
      expect(Math.min(...sparkAfterRingBack.map((t) => t.order))).toBeGreaterThan(
        Math.max(...ring2FgOrders),
      );
      expect(Math.max(...sparkAfterRingBack.map((t) => t.order))).toBeLessThan(
        Math.min(...sparkAfterRingFg.map((t) => t.order)),
      );

      // 4) Prior chainSweep (no blastBand/muzzleFlash/impactRing) + bright spark -> spark backing elevates onto fxGfx AFTER chainSweep
      ring2.active = false;
      const sweep = s.chainSweeps[0]!;
      sweep.active = true;
      sweep.bright = true;
      sweep.tier = 'sweep';
      sweep.x = 270;
      sweep.y = 420;
      sweep.spanRadius = 40;
      sweep.ringAlpha = 0.88;
      sweep.pointCount = 2;
      sweep.xs[0] = 240;
      sweep.ys[0] = 420;
      sweep.xs[1] = 300;
      sweep.ys[1] = 420;
      sweep.elapsedMs = 0;
      sweep.lifeMs = 240;

      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);

      const sparkAfterSweep = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 190, cy - 420) < 25;
      });
      expect(sparkAfterSweep.filter((t) => t.color === BACKING_DARK_HEX)).toHaveLength(2);
      expect(sparkAfterSweep.filter((t) => t.color !== BACKING_DARK_HEX)).toHaveLength(2);

      // 5) Isolated single bright spark (zero prior fx overlay) STILL draws Pass 1 backing on worldGfx (depth 10)
      sweep.active = false;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);

      const isolatedWorldBack = s.worldGfx.triangles.filter((t) => {
        if (t.color !== BACKING_DARK_HEX) return false;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 190, cy - 420) < 25;
      });
      expect(isolatedWorldBack).toHaveLength(2);
    });
  });
});
