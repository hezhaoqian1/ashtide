import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  type Asher,
  type SimEvent,
  type SimPhase,
  type SimState,
} from '../src/sim/index.ts';
import type { AccessibilitySettings } from '../src/render/index.ts';

interface RecordedDrawOp {
  readonly kind: 'rect' | 'tri' | 'path';
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const { MockSceneBase, SpyGraphics } = vi.hoisted(() => {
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
    public width = 96;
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
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setPadding(): this { return this; }
    public setFixedSize(): this { return this; }
    public setStroke(): this { return this; }
    public setAlign(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public visible = true;
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class SpyGraphics {
    public color = 0;
    public alpha = 1;
    public nonFiniteArgs = 0;
    public strokePathCalls = 0;
    public ops: RecordedDrawOp[] = [];
    private checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) {
          this.nonFiniteArgs += 1;
        }
      }
    }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.ops.length = 0;
      this.nonFiniteArgs = 0;
      this.strokePathCalls = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.color = color;
      this.alpha = alpha;
      return this;
    }
    public lineStyle(width = 1, color = 0, alpha = 1): this {
      this.checkFinite(width, color, alpha);
      return this;
    }
    public fillRect(x = 0, y = 0, w = 0, h = 0): this {
      this.checkFinite(x, y, w, h);
      this.ops.push({ kind: 'rect', color: this.color, alpha: this.alpha, x, y, w, h });
      return this;
    }
    public strokeRect(x = 0, y = 0, w = 0, h = 0): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public fillRoundedRect(x = 0, y = 0, w = 0, h = 0, r = 0): this {
      this.checkFinite(x, y, w, h, r);
      this.ops.push({ kind: 'rect', color: this.color, alpha: this.alpha, x, y, w, h });
      return this;
    }
    public strokeRoundedRect(x = 0, y = 0, w = 0, h = 0, r = 0): this {
      this.checkFinite(x, y, w, h, r);
      return this;
    }
    public fillCircle(x = 0, y = 0, r = 0): this {
      this.checkFinite(x, y, r);
      this.ops.push({ kind: 'tri', color: this.color, alpha: this.alpha, x, y, w: r * 2, h: r * 2 });
      return this;
    }
    public strokeCircle(x = 0, y = 0, r = 0): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public fillTriangle(x0 = 0, y0 = 0, x1 = 0, y1 = 0, x2 = 0, y2 = 0): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      const minX = Math.min(x0, x1, x2);
      const maxX = Math.max(x0, x1, x2);
      const minY = Math.min(y0, y1, y2);
      const maxY = Math.max(y0, y1, y2);
      this.ops.push({
        kind: 'tri',
        color: this.color,
        alpha: this.alpha,
        x: minX,
        y: minY,
        w: maxX - minX,
        h: maxY - minY,
      });
      return this;
    }
    public strokeTriangle(x0 = 0, y0 = 0, x1 = 0, y1 = 0, x2 = 0, y2 = 0): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      return this;
    }
    public lineBetween(x1 = 0, y1 = 0, x2 = 0, y2 = 0): this {
      this.checkFinite(x1, y1, x2, y2);
      return this;
    }
    public arc(x = 0, y = 0, r = 0, s = 0, e = 0): this {
      this.checkFinite(x, y, r, s, e);
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(x = 0, y = 0): this {
      this.checkFinite(x, y);
      return this;
    }
    public lineTo(x = 0, y = 0): this {
      this.checkFinite(x, y);
      return this;
    }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
    public fillPath(): this {
      this.ops.push({ kind: 'path', color: this.color, alpha: this.alpha, x: 0, y: 0, w: 0, h: 0 });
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
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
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
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new SpyGraphics(),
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

  return { MockSceneBase, SpyGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
          A: 65,
          B: 66,
          D: 68,
          E: 69,
          F: 70,
          G: 71,
          H: 72,
          M: 77,
          P: 80,
          Q: 81,
          R: 82,
          S: 83,
          V: 86,
          W: 87,
          Z: 90,
          ESC: 27,
          ENTER: 13,
          SPACE: 32,
          LEFT: 37,
          UP: 38,
          RIGHT: 39,
          DOWN: 40,
          MINUS: 189,
          PLUS: 187,
          COMMA: 188,
          PERIOD: 190,
          OPEN_BRACKET: 219,
          CLOSED_BRACKET: 221,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';
import type { HordeSpecialFxController } from '../src/render/hordeSpecialFx.ts';

interface BarrageBoltSlot {
  active: boolean;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  elapsedMs: number;
  lifeMs: number;
}

interface BossFlankCueSlot {
  active: boolean;
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  targetRadius: number;
  isWarder: boolean;
  cueKind: 0 | 1 | 2 | 3;
  bright: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface AegisDeflectedBoltSlot {
  active: boolean;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  elapsedMs: number;
  durationMs: number;
  bright: boolean;
  impactBrightEvaluated: boolean;
  impactBright: boolean;
  spawnSeq: number;
}

interface BossBarStateProbe {
  warning: {
    warningActive: boolean;
    bannerAlpha: number;
    bannerSlideOffsetY: number;
    warningIntensity: number;
    edgePulseAlpha: number;
    warningProgress: number;
    edgeColor: number;
    edgeIsSteady: boolean;
    bannerTitle: string;
    bannerSubtitle: string;
  };
  bar: {
    visible: boolean;
    alpha: number;
    panelY: number;
    panelHeight: number;
    x: number;
    width: number;
    hpRatio: number;
    hpTrailRatio: number;
    shieldRatio: number;
    formIndex: number;
    phaseBarFlashT: number;
    phaseFlashAlpha: number;
    phaseFlashIsSteady: boolean;
    notches: number[];
    shatteredNotchRatio: number | null;
    shatteredNotchAlpha: number;
    title: string;
    formLabel: string;
    hpText: string;
    profile: {
      barTrim: number;
      barFill: number;
      nameColor: string;
    };
  };
}

interface SceneProbeAccess {
  events: { emit: (ev: string) => void };
  sim: SimState;
  armoryOpen: boolean;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  worldGfx: InstanceType<typeof SpyGraphics>;
  fxGfx: InstanceType<typeof SpyGraphics>;
  hudGfx: InstanceType<typeof SpyGraphics>;
  hordeSpecialFx: HordeSpecialFxController;
  barrageBoltPool: BarrageBoltSlot[];
  bossFlankCuePool: BossFlankCueSlot[];
  aegisDeflectedBolts: AegisDeflectedBoltSlot[];
  aegisDeflectedBoltActiveCount: number;
  aegisDeflectedBoltBrightCooldownMs: number;
  externalAegisDeflectedBoltBrightLockMs: number;
  sparkBrightCooldownMs: number;
  coolantBackwashSweepTimerMs: number;
  coolantBackwashSweepTotalMs: number;
  coolantBackwashSweepBright: boolean;
  bossPresentation: {
    getState: () => BossBarStateProbe;
  };
  resolveSafeFlashIntensity: () => number;
  renderWorld: (renderAlpha?: number) => void;
  capturePreStepAsherSnapshots: () => void;
  detectAsherEnrageTransitions: () => void;
  triggerTaggedSplitterRupture: (
    x: number,
    y: number,
    radius: number,
    splitCount: 2 | 3,
    isCinderBrood: boolean,
  ) => void;
  consumeSimEvents: (
    events: readonly SimEvent[],
    overheatedBeforeTick?: boolean,
    phaseBeforeTick?: SimPhase,
    heatBeforeTick?: number,
  ) => boolean;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  drawHordeSpecialFx: (fx: unknown, flashVisible: boolean) => void;
  drawBarrageBolts: (fx: unknown, flashVisible: boolean, flashIntensity: number) => boolean;
  drawBossFlankCues: (fx: unknown, flashVisible: boolean, flashIntensity: number) => boolean;
  drawAegisDeflectedBolts: (fx: unknown, flashVisible: boolean) => void;
  spawnAegisDeflectedBolt: (
    startX: number,
    startY: number,
    targetX: number,
    targetY: number,
  ) => boolean;
  updateAegisDeflectedBolts: (
    dtMs: number,
    advanceClock?: boolean,
    clockHealed?: boolean,
  ) => void;
  renderCoolantBackwashSweep: (
    g: unknown,
    flashVisible: boolean,
    flashIntensity: number,
    bossBarActive?: boolean,
  ) => void;
  drawBossHudAndWarning: (g: unknown) => void;
}

const mountedScenes: SceneProbeAccess[] = [];

function mountScene(): { scene: AshtideScene; s: SceneProbeAccess } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneProbeAccess;
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.accessibility = {
    shakeEnabled: true,
    shakeIntensity: 1,
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
  };
  mountedScenes.push(s);
  return { scene, s };
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    const next = mountedScenes.pop();
    next?.events.emit('shutdown');
  }
});

const RM_CHANNELS: ReadonlyArray<{
  readonly label: string;
  readonly reducedMotion: boolean;
  readonly prefersReducedMotion: boolean;
}> = [
  { label: 'accessibility.reducedMotion', reducedMotion: true, prefersReducedMotion: false },
  { label: 'prefersReducedMotion', reducedMotion: false, prefersReducedMotion: true },
];

const OVER_CAP_INTENSITIES = [1e6 + 1, 1e7, 1e308, Number.MAX_VALUE] as const;

// ---------------------------------------------------------------------------
// 1. [R150-1 · P1] reducedMotion flash suppression on 4 world transient FX layers
// ---------------------------------------------------------------------------

describe('[R150-1 · P1] reducedMotion suppresses flash escalation on 4 world transient FX layers', () => {
  it('drawBarrageBolts emits Flash-OFF calm amber (0xd99226 @ 0.84, 0 bright core 0xfef08a) via renderWorld() and direct calls under reducedMotion', () => {
    const { s } = mountScene();
    const slot = s.barrageBoltPool[0]!;
    slot.active = true;
    slot.sx = 220;
    slot.sy = 260;
    slot.tx = 320;
    slot.ty = 480;
    slot.elapsedMs = 80;
    slot.lifeMs = 240;

    // Control: Flash-ON emits bright 0xfbbf24 @ 0.98 and 0xfef08a bright core
    s.fxGfx.clear();
    s.drawBarrageBolts(s.fxGfx, true, 1);
    expect(s.fxGfx.ops.some((op) => op.color === 0xfbbf24)).toBe(true);
    expect(s.fxGfx.ops.some((op) => op.color === 0xfef08a)).toBe(true);

    // Baseline: Flash-OFF emits calm 0xd99226 @ 0.84 and zero 0xfbbf24 / 0xfef08a
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    };
    s.fxGfx.clear();
    s.drawBarrageBolts(s.fxGfx, false, 0);
    const flashOffDirectOps = s.fxGfx.ops.map((op) => ({ ...op }));
    expect(flashOffDirectOps.some((op) => op.color === 0xd99226)).toBe(true);
    expect(flashOffDirectOps.some((op) => op.color === 0xfbbf24 || op.color === 0xfef08a)).toBe(
      false,
    );

    for (const rm of RM_CHANNELS) {
      s.prefersReducedMotion = rm.prefersReducedMotion;
      s.accessibility = {
        shakeEnabled: true,
        shakeIntensity: 1,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: rm.reducedMotion,
      };

      // Direct call with flashVisible=true, flashIntensity=1 must match Flash-OFF bit-for-bit
      s.fxGfx.clear();
      s.drawBarrageBolts(s.fxGfx, true, 1);
      expect(s.fxGfx.nonFiniteArgs).toBe(0);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.ops, `direct drawBarrageBolts under ${rm.label}`).toEqual(flashOffDirectOps);

      // Full renderWorld() pipeline must emit calm 0xd99226 and zero 0xfbbf24 / 0xfef08a
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.nonFiniteArgs).toBe(0);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(
        s.fxGfx.ops.some((op) => op.color === 0xd99226),
        `renderWorld drawBarrageBolts calm amber under ${rm.label}`,
      ).toBe(true);
      expect(
        s.fxGfx.ops.some((op) => op.color === 0xfbbf24 || op.color === 0xfef08a),
        `renderWorld drawBarrageBolts zero Flash-ON colors under ${rm.label}`,
      ).toBe(false);
    }

    // Minimal mock caller without isReducedMotionActive stays 100% compatible
    const minimalSpy = new SpyGraphics();
    const minimalScene = {
      barrageBoltPool: [
        { active: true, sx: 220, sy: 260, tx: 320, ty: 480, elapsedMs: 80, lifeMs: 240 },
      ],
      barrageBoltScratchCap: 8,
      barrageBoltScratchTx: new Float64Array(8),
      barrageBoltScratchTy: new Float64Array(8),
      barrageBoltScratchHx: new Float64Array(8),
      barrageBoltScratchHy: new Float64Array(8),
      barrageBoltScratchFade: new Float64Array(8),
      getBossHudClipBounds: () => ({ minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 74, maxY: 906 }),
      fillStyleBatchScratch: { hasStyle: false, color: 0, alpha: 0 },
    };
    const protoDraw = (
      AshtideScene.prototype as unknown as {
        drawBarrageBolts: (fx: unknown, flashVisible: boolean, flashIntensity: number) => boolean;
      }
    ).drawBarrageBolts;
    expect(() => protoDraw.call(minimalScene, minimalSpy, true, 1)).not.toThrow();
    expect(minimalSpy.ops.some((op) => op.color === 0xfbbf24)).toBe(true);
  });

  it('drawBossFlankCues emits Flash-OFF calm tones across all 4 cueKinds via renderWorld() and direct calls under reducedMotion', () => {
    const cueExpectations: ReadonlyArray<{
      readonly cueKind: 0 | 1 | 2 | 3;
      readonly calmColor: number;
      readonly flashColor: number;
    }> = [
      { cueKind: 0, calmColor: 0x7be0f2, flashColor: 0xcffafe },
      { cueKind: 1, calmColor: 0xf5b342, flashColor: 0xfde047 },
      { cueKind: 2, calmColor: 0x7dd3fc, flashColor: 0xe0f2fe },
      { cueKind: 3, calmColor: 0xfbbf24, flashColor: 0xfef08a },
    ];

    for (const cue of cueExpectations) {
      const { s } = mountScene();
      const slot = s.bossFlankCuePool[0]!;
      slot.active = true;
      slot.sx = 260;
      slot.sy = 240;
      slot.cx = 210;
      slot.cy = 218;
      slot.tx = 180;
      slot.ty = 320;
      slot.targetRadius = 14;
      slot.isWarder = cue.cueKind === 0;
      slot.cueKind = cue.cueKind;
      slot.bright = true;
      slot.elapsedMs = 100;
      slot.lifeMs = 360;

      // Control: Flash-ON emits bright cue.flashColor @ 0.98
      s.fxGfx.clear();
      s.drawBossFlankCues(s.fxGfx, true, 1);
      expect(s.fxGfx.ops.some((op) => op.color === cue.flashColor)).toBe(true);

      // Baseline: Flash-OFF emits calm cue.calmColor @ 0.90
      s.fxGfx.clear();
      s.drawBossFlankCues(s.fxGfx, false, 0);
      const flashOffOps = s.fxGfx.ops.map((op) => ({ ...op }));
      expect(flashOffOps.some((op) => op.color === cue.calmColor)).toBe(true);
      expect(flashOffOps.some((op) => op.color === cue.flashColor)).toBe(false);

      for (const rm of RM_CHANNELS) {
        s.prefersReducedMotion = rm.prefersReducedMotion;
        s.accessibility = {
          shakeEnabled: true,
          shakeIntensity: 1,
          flashEnabled: true,
          flashIntensity: 1,
          reducedMotion: rm.reducedMotion,
        };

        // Direct call matches Flash-OFF bit-for-bit
        s.fxGfx.clear();
        s.drawBossFlankCues(s.fxGfx, true, 1);
        expect(s.fxGfx.ops, `direct drawBossFlankCues kind=${cue.cueKind} under ${rm.label}`).toEqual(
          flashOffOps,
        );

        // Full renderWorld() emits calm color & zero Flash-ON color
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(
          s.fxGfx.ops.some((op) => op.color === cue.calmColor),
          `renderWorld drawBossFlankCues kind=${cue.cueKind} calm under ${rm.label}`,
        ).toBe(true);
        expect(
          s.fxGfx.ops.some((op) => op.color === cue.flashColor),
          `renderWorld drawBossFlankCues kind=${cue.cueKind} no flash under ${rm.label}`,
        ).toBe(false);
      }
    }
  });

  it('drawAegisDeflectedBolts emits Flash-OFF calm bolt (0xd99226) & ring (0x67b8de) via renderWorld() and direct calls under reducedMotion', () => {
    const { s } = mountScene();
    expect(s.spawnAegisDeflectedBolt(270, 260, 270, DEFENSE_LINE_Y)).toBe(true);
    s.updateAegisDeflectedBolts(175);

    // Control: Flash-ON emits bright 0xfb923c & 0x7dd3fc
    s.fxGfx.clear();
    s.drawAegisDeflectedBolts(s.fxGfx, true);
    expect(s.fxGfx.ops.some((op) => op.color === 0xfb923c)).toBe(true);
    expect(s.fxGfx.ops.some((op) => op.color === 0x7dd3fc)).toBe(true);

    // Baseline: Flash-OFF emits calm 0xd99226 & 0x67b8de
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    };
    s.fxGfx.clear();
    s.drawAegisDeflectedBolts(s.fxGfx, false);
    const flashOffOps = s.fxGfx.ops.map((op) => ({ ...op }));
    expect(flashOffOps.some((op) => op.color === 0xd99226)).toBe(true);
    expect(flashOffOps.some((op) => op.color === 0x67b8de)).toBe(true);
    expect(flashOffOps.some((op) => op.color === 0xfb923c || op.color === 0x7dd3fc)).toBe(false);

    for (const rm of RM_CHANNELS) {
      s.prefersReducedMotion = rm.prefersReducedMotion;
      s.accessibility = {
        shakeEnabled: true,
        shakeIntensity: 1,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: rm.reducedMotion,
      };

      // Direct call matches Flash-OFF bit-for-bit
      s.fxGfx.clear();
      s.drawAegisDeflectedBolts(s.fxGfx, true);
      expect(s.fxGfx.ops, `direct drawAegisDeflectedBolts under ${rm.label}`).toEqual(flashOffOps);

      // Full renderWorld() emits calm tones & zero Flash-ON colors
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(
        s.fxGfx.ops.some((op) => op.color === 0xd99226),
        `renderWorld aegis calm bolt under ${rm.label}`,
      ).toBe(true);
      expect(
        s.fxGfx.ops.some((op) => op.color === 0x67b8de),
        `renderWorld aegis calm ring under ${rm.label}`,
      ).toBe(true);
      expect(
        s.fxGfx.ops.some((op) => op.color === 0xfb923c || op.color === 0x7dd3fc),
        `renderWorld aegis zero flash colors under ${rm.label}`,
      ).toBe(false);
    }
  });

  it('drawHordeSpecialFx & hordeSpecialFx match Flash-OFF colors and peak alphas bit-for-bit across all 5 horde FX types under reducedMotion, prefersReducedMotion, handleReducedMotionChange, and all 5 scene trigger* sites', () => {
    const flashOnA11y: AccessibilitySettings = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    const flashOffA11y: AccessibilitySettings = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    };

    // Part A: Full-ops (color AND alpha) comparison against explicit Flash-OFF baselines
    // across all 5 horde FX types (including both 3-way fissure-husk & 2-way cinder-brood splits,
    // plus peak onset t=0ms AND spit arrival t=180ms).
    const scenarios: ReadonlyArray<{
      readonly label: string;
      readonly trigger: (s: SceneProbeAccess) => void;
    }> = [
      {
        label: 'acid spit (t=0ms onset)',
        trigger: (s) => {
          s.hordeSpecialFx.triggerSpitterAttack(220, 260, 270, 520, flashOnA11y, 'acid');
        },
      },
      {
        label: 'acid spit (t=180ms arrival)',
        trigger: (s) => {
          s.hordeSpecialFx.triggerSpitterAttack(220, 260, 270, 520, flashOnA11y, 'acid');
          s.hordeSpecialFx.update(180, flashOnA11y, false);
        },
      },
      {
        label: 'heat spit (t=0ms onset)',
        trigger: (s) => {
          s.hordeSpecialFx.triggerSpitterAttack(220, 260, 270, 520, flashOnA11y, 'heat');
        },
      },
      {
        label: 'heat spit (t=180ms arrival)',
        trigger: (s) => {
          s.hordeSpecialFx.triggerSpitterAttack(220, 260, 270, 520, flashOnA11y, 'heat');
          s.hordeSpecialFx.update(180, flashOnA11y, false);
        },
      },
      {
        label: 'splitter rupture 3-way fissure-husk (t=0ms onset)',
        trigger: (s) => {
          s.triggerTaggedSplitterRupture(270, 360, 16, 3, false);
        },
      },
      {
        label: 'splitter rupture 2-way cinder-brood (t=0ms onset)',
        trigger: (s) => {
          s.triggerTaggedSplitterRupture(270, 360, 16, 2, true);
        },
      },
      {
        label: 'volatile detonation w/ heat spike (t=0ms onset)',
        trigger: (s) => {
          s.hordeSpecialFx.triggerVolatileDetonation(270, 380, 18, flashOnA11y, 14);
        },
      },
      {
        label: 'enrage ignition (t=0ms onset)',
        trigger: (s) => {
          s.hordeSpecialFx.triggerEnrageIgnition(260, 380, 18, flashOnA11y);
        },
      },
    ];

    for (const sc of scenarios) {
      const { s } = mountScene();
      s.accessibility = { ...flashOnA11y };
      sc.trigger(s);

      // Control: Flash-ON ops
      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, true);
      const flashOnDirectOps = s.fxGfx.ops.map((op) => ({ ...op }));
      expect(flashOnDirectOps.length, `${sc.label} Flash-ON emits ops`).toBeGreaterThan(0);

      // Explicit Flash-OFF baseline (both direct drawHordeSpecialFx and full renderWorld)
      s.prefersReducedMotion = false;
      s.accessibility = { ...flashOffA11y };
      s.hordeSpecialFx.syncAccessibility(flashOffA11y);
      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, false);
      const flashOffDirectOps = s.fxGfx.ops.map((op) => ({ ...op }));
      expect(flashOffDirectOps.length, `${sc.label} Flash-OFF emits ops`).toBeGreaterThan(0);
      expect(
        flashOnDirectOps,
        `${sc.label} control: Flash-ON must visibly differ from Flash-OFF (color/alpha)`,
      ).not.toEqual(flashOffDirectOps);

      s.fxGfx.clear();
      s.renderWorld(1);
      const flashOffRenderOps = s.fxGfx.ops.map((op) => ({ ...op }));
      expect(flashOffRenderOps.length, `${sc.label} Flash-OFF renderWorld emits ops`).toBeGreaterThan(
        0,
      );

      for (const rm of RM_CHANNELS) {
        // Re-seed pool slots with stale Flash-ON colors & peak alphas to prove mid-flight render sync
        s.hordeSpecialFx.syncAccessibility(flashOnA11y);
        s.prefersReducedMotion = rm.prefersReducedMotion;
        s.accessibility = { ...flashOnA11y, reducedMotion: rm.reducedMotion };

        // Direct drawHordeSpecialFx(fx, true) must match Flash-OFF bit-for-bit (BOTH color AND alpha)
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(s.fxGfx.nonFiniteArgs, `${sc.label} direct nonFinite under ${rm.label}`).toBe(0);
        expect(s.fxGfx.strokePathCalls, `${sc.label} direct strokePath under ${rm.label}`).toBe(0);
        expect(
          s.fxGfx.ops,
          `${sc.label} direct drawHordeSpecialFx full ops (color+alpha) under ${rm.label}`,
        ).toEqual(flashOffDirectOps);

        // Re-seed stale Flash-ON again and verify full renderWorld() matches Flash-OFF bit-for-bit
        s.hordeSpecialFx.syncAccessibility(flashOnA11y);
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.nonFiniteArgs, `${sc.label} renderWorld nonFinite under ${rm.label}`).toBe(
          0,
        );
        expect(s.fxGfx.strokePathCalls, `${sc.label} renderWorld strokePath under ${rm.label}`).toBe(
          0,
        );
        expect(
          s.fxGfx.ops,
          `${sc.label} renderWorld full ops (color+alpha) under ${rm.label}`,
        ).toEqual(flashOffRenderOps);
      }
    }

    // Part B: Mid-flight OS prefers-reduced-motion toggle via handleReducedMotionChange
    // immediately downgrades all 4 active horde FX pools BEFORE any draw or update runs.
    const origWindow = (globalThis as unknown as { window?: unknown }).window;
    try {
      let mediaChangeListener: ((ev?: { readonly matches?: boolean }) => void) | null = null;
      const fakeMql = {
        matches: false,
        addEventListener: (_ev: string, fn: (ev?: { readonly matches?: boolean }) => void) => {
          mediaChangeListener = fn;
        },
        removeEventListener: () => {
          mediaChangeListener = null;
        },
      };
      (globalThis as unknown as { window?: unknown }).window = {
        matchMedia: () => fakeMql,
      };

      const { s } = mountScene();
      expect(mediaChangeListener, 'create() registered handleReducedMotionChange').toBeTypeOf(
        'function',
      );

      const poolCases: ReadonlyArray<{
        readonly label: string;
        readonly trigger: () => void;
        readonly assertFlashOn: () => void;
        readonly assertFlashOff: () => void;
      }> = [
        {
          label: 'acid spit',
          trigger: () => {
            s.hordeSpecialFx.triggerSpitterAttack(220, 260, 270, 520, flashOnA11y, 'acid');
          },
          assertFlashOn: () => {
            const b = s.hordeSpecialFx.getActiveSpitsView()[0]!;
            expect(b.boltColor).toBe(0xa3e635);
            expect(b.trailAlpha).toBeCloseTo(0.92, 6);
            expect(b.coreAlpha).toBeCloseTo(0.85, 6);
          },
          assertFlashOff: () => {
            const b = s.hordeSpecialFx.getActiveSpitsView()[0]!;
            expect(b.boltColor).toBe(0x9cd900);
            expect(b.trailAlpha).toBeCloseTo(0.64, 6);
            expect(b.muzzleAlpha).toBeCloseTo(0.66, 6);
            expect(b.coreAlpha).toBe(0);
          },
        },
        {
          label: 'heat spit',
          trigger: () => {
            s.hordeSpecialFx.triggerSpitterAttack(220, 260, 270, 520, flashOnA11y, 'heat');
          },
          assertFlashOn: () => {
            const b = s.hordeSpecialFx.getActiveSpitsView()[0]!;
            expect(b.boltColor).toBe(0xfdba74);
            expect(b.trailAlpha).toBeCloseTo(0.92, 6);
            expect(b.coreAlpha).toBeCloseTo(0.85, 6);
          },
          assertFlashOff: () => {
            const b = s.hordeSpecialFx.getActiveSpitsView()[0]!;
            expect(b.boltColor).toBe(0xe8aa48);
            expect(b.trailAlpha).toBeCloseTo(0.72, 6);
            expect(b.muzzleAlpha).toBeCloseTo(0.78, 6);
            expect(b.coreAlpha).toBe(0);
          },
        },
        {
          label: 'splitter rupture',
          trigger: () => {
            s.hordeSpecialFx.triggerSplitterRupture(270, 360, 16, flashOnA11y, 3);
          },
          assertFlashOn: () => {
            const sp = s.hordeSpecialFx.getActiveSplitsView()[0]!;
            expect(sp.ringColor).toBe(0xf0abfc);
            expect(sp.alpha).toBeCloseTo(0.96, 6);
            expect(sp.coreAlpha).toBeCloseTo(0.55, 6);
          },
          assertFlashOff: () => {
            const sp = s.hordeSpecialFx.getActiveSplitsView()[0]!;
            expect(sp.ringColor).toBe(0xccb2e6);
            expect(sp.filamentColor).toBe(0xccb2e6);
            expect(sp.alpha).toBeCloseTo(0.72, 6);
            expect(sp.coreAlpha).toBe(0);
          },
        },
        {
          label: 'volatile detonation',
          trigger: () => {
            s.hordeSpecialFx.triggerVolatileDetonation(270, 380, 18, flashOnA11y, 14);
          },
          assertFlashOn: () => {
            const vol = s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!;
            expect(vol.ringColor).toBe(0xfdba74);
            expect(vol.heatRingColor).toBe(0xfde047);
            expect(vol.alpha).toBeCloseTo(0.96, 6);
            expect(vol.heatAlpha).toBeCloseTo(0.94, 6);
          },
          assertFlashOff: () => {
            const vol = s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!;
            expect(vol.ringColor).toBe(0xe8aa48);
            expect(vol.heatRingColor).toBe(0xe8c010);
            expect(vol.alpha).toBeCloseTo(0.72, 6);
            expect(vol.heatAlpha).toBeCloseTo(0.63, 6);
            expect(vol.coreAlpha).toBe(0);
          },
        },
        {
          label: 'enrage ignition',
          trigger: () => {
            s.hordeSpecialFx.triggerEnrageIgnition(260, 380, 18, flashOnA11y);
          },
          assertFlashOn: () => {
            const en = s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0]!;
            expect(en.ringColor).toBe(0xfca5a5);
            expect(en.sparkColor).toBe(0xfde047);
            expect(en.alpha).toBeCloseTo(0.96, 6);
          },
          assertFlashOff: () => {
            const en = s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0]!;
            expect(en.ringColor).toBe(0xf28c8c);
            expect(en.sparkColor).toBe(0xd9a838);
            expect(en.alpha).toBeCloseTo(0.87, 6);
            expect(en.coreAlpha).toBe(0);
          },
        },
      ];

      for (const pc of poolCases) {
        fakeMql.matches = false;
        mediaChangeListener!({ matches: false });
        s.accessibility = { ...flashOnA11y };
        s.hordeSpecialFx.reset();
        pc.trigger();
        pc.assertFlashOn();

        // OS flips prefers-reduced-motion ON mid-flight: must sync immediately BEFORE draw/update
        fakeMql.matches = true;
        mediaChangeListener!({ matches: true });
        pc.assertFlashOff();
      }
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window?: unknown }).window = origWindow;
      }
    }

    // Part C: All 5 AshtideScene hordeSpecialFx.trigger* sites pass getSafeAccessibility()
    // so peak onset t=0ms slots are ALREADY Flash-OFF under OS prefersReducedMotion=true
    // even when raw accessibility.reducedMotion===false and flashEnabled===true.
    // Site 1: detectAsherEnrageTransitions -> triggerEnrageIgnition
    {
      const { s } = mountScene();
      s.prefersReducedMotion = true;
      s.accessibility = { ...flashOnA11y };
      const ram = {
        id: 101,
        kind: 'kiln-ram',
        archetype: 'armored',
        x: 260,
        y: 380,
        radius: 18,
        hp: 80,
        maxHp: 160,
        shield: 0,
        maxShield: 0,
        isBoss: false,
        formIndex: 0,
        enraged: false,
        enrage: { thresholdRatio: 0.5, speedMult: 1.5, damageMult: 1.3 },
      } as unknown as Asher;
      s.sim.ashers = [ram];
      s.capturePreStepAsherSnapshots();
      (ram as unknown as { enraged: boolean }).enraged = true;
      s.detectAsherEnrageTransitions();
      const en = s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0];
      expect(en, 'site 1 enrage triggered').toBeDefined();
      expect(en!.bright, 'site 1 enrage is bright (non-vacuous Flash-OFF check)').toBe(true);
      expect(en!.ringColor).toBe(0xf28c8c);
      expect(en!.sparkColor).toBe(0xd9a838);
      expect(en!.alpha).toBeCloseTo(0.87, 6);
      expect(en!.coreAlpha).toBe(0);
    }

    // Site 2: triggerTaggedSplitterRupture -> triggerSplitterRupture
    {
      const { s } = mountScene();
      s.prefersReducedMotion = true;
      s.accessibility = { ...flashOnA11y };
      s.triggerTaggedSplitterRupture(270, 360, 16, 3, false);
      const sp = s.hordeSpecialFx.getActiveSplitsView()[0];
      expect(sp, 'site 2 split triggered').toBeDefined();
      expect(sp!.bright, 'site 2 split is bright (non-vacuous Flash-OFF check)').toBe(true);
      expect(sp!.ringColor).toBe(0xccb2e6);
      expect(sp!.filamentColor).toBe(0xccb2e6);
      expect(sp!.alpha).toBeCloseTo(0.72, 6);
      expect(sp!.coreAlpha).toBe(0);
    }

    // Site 3: consumeSimEvents kill nearDeathHeat -> triggerVolatileDetonation
    {
      const { s } = mountScene();
      s.prefersReducedMotion = true;
      s.accessibility = { ...flashOnA11y };
      const killEv = {
        type: 'kill',
        tick: 10,
        targetId: 201,
        kind: 'flare-skitter',
        archetype: 'sprinter',
        x: 270,
        y: 780,
        radius: 14,
        isBoss: false,
        isCrit: false,
        scrapReward: 8,
        nearDeathHeat: 14,
      } as unknown as SimEvent;
      s.consumeSimEvents([killEv], false, 'combat', 0);
      const vol = s.hordeSpecialFx.getActiveVolatileDetonationsView()[0];
      expect(vol, 'site 3 volatile nearDeathHeat triggered').toBeDefined();
      expect(vol!.bright, 'site 3 volatile is bright (non-vacuous Flash-OFF check)').toBe(true);
      expect(vol!.ringColor).toBe(0xe8aa48);
      expect(vol!.heatRingColor).toBe(0xe8c010);
      expect(vol!.alpha).toBeCloseTo(0.72, 6);
      expect(vol!.heatAlpha).toBeCloseTo(0.63, 6);
      expect(vol!.coreAlpha).toBe(0);
    }

    // Site 4: consumeSimEvents selfDestructOnAttack turret_hit -> triggerVolatileDetonation
    {
      const { s } = mountScene();
      s.prefersReducedMotion = true;
      s.accessibility = { ...flashOnA11y };
      // Pre-arm spark cooldown so emitKillShatter does not preempt hordeSpecialFx bright slot
      s.sparkBrightCooldownMs = 340;
      const skitter = {
        id: 202,
        kind: 'flare-skitter',
        archetype: 'sprinter',
        x: 270,
        y: 800,
        radius: 14,
        hp: 20,
        maxHp: 20,
        shield: 0,
        maxShield: 0,
        isBoss: false,
        formIndex: 0,
        selfDestructOnAttack: true,
        turretHeatOnHit: 12,
      } as unknown as Asher;
      s.sim.ashers = [skitter];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [];
      const hitEv = {
        type: 'turret_hit',
        tick: 11,
        targetId: 202,
        sourceX: 270,
        sourceY: 800,
        damage: 8,
        remainingHp: 80,
        shieldAbsorbed: 0,
        appliedHeat: 12,
        isRanged: false,
      } as unknown as SimEvent;
      s.consumeSimEvents([hitEv], false, 'combat', 0);
      const vol = s.hordeSpecialFx.getActiveVolatileDetonationsView()[0];
      expect(vol, 'site 4 volatile turret_hit triggered').toBeDefined();
      expect(vol!.bright, 'site 4 volatile is bright (non-vacuous Flash-OFF check)').toBe(true);
      expect(vol!.ringColor).toBe(0xe8aa48);
      expect(vol!.heatRingColor).toBe(0xe8c010);
      expect(vol!.alpha).toBeCloseTo(0.72, 6);
      expect(vol!.heatAlpha).toBeCloseTo(0.63, 6);
      expect(vol!.coreAlpha).toBe(0);
    }

    // Site 5: consumeSimEvents ranged non-boss turret_hit -> triggerSpitterAttack (acid & heat)
    for (const variant of ['acid', 'heat'] as const) {
      const { s } = mountScene();
      s.prefersReducedMotion = true;
      s.accessibility = { ...flashOnA11y };
      const spitter = {
        id: variant === 'heat' ? 302 : 301,
        kind: variant === 'heat' ? 'scorch-hexer' : 'ember-spitter',
        archetype: 'spitter',
        x: 240,
        y: 360,
        radius: 15,
        hp: 40,
        maxHp: 40,
        shield: 0,
        maxShield: 0,
        isBoss: false,
        formIndex: 0,
        turretHeatOnHit: variant === 'heat' ? 10 : 0,
      } as unknown as Asher;
      s.sim.ashers = [spitter];
      s.capturePreStepAsherSnapshots();
      const spitEv = {
        type: 'turret_hit',
        tick: 12,
        targetId: spitter.id,
        sourceX: 240,
        sourceY: 360,
        damage: 6,
        shieldAbsorbed: 0,
        heatAdded: variant === 'heat' ? 10 : 0,
        isRanged: true,
        blockedByAegis: false,
      } as unknown as SimEvent;
      s.consumeSimEvents([spitEv], false, 'combat', 0);
      const bolt = s.hordeSpecialFx.getActiveSpitsView()[0];
      expect(bolt, `site 5 ${variant} spit triggered`).toBeDefined();
      expect(bolt!.bright, `site 5 ${variant} spit is bright (non-vacuous Flash-OFF check)`).toBe(
        true,
      );
      expect(bolt!.boltColor).toBe(variant === 'heat' ? 0xe8aa48 : 0x9cd900);
      expect(bolt!.trailAlpha).toBeCloseTo(variant === 'heat' ? 0.72 : 0.64, 6);
      expect(bolt!.muzzleAlpha).toBeCloseTo(variant === 'heat' ? 0.78 : 0.66, 6);
      expect(bolt!.coreAlpha).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. [R150-1 · P1] >1e6 fail-closed on drawBossFlankCues, renderCoolantBackwashSweep, renderBossBar
// ---------------------------------------------------------------------------

describe('[R150-1 · P1] >1e6 flashIntensity fails closed via resolveSafeIntensity01 on 3 sibling sites', () => {
  it('drawBossFlankCues fails closed to Flash-OFF on >1e6 intensities and clamps (0, 1e6] to [0, 1]', () => {
    const { s } = mountScene();
    const slot = s.bossFlankCuePool[0]!;
    slot.active = true;
    slot.sx = 260;
    slot.sy = 240;
    slot.cx = 210;
    slot.cy = 218;
    slot.tx = 180;
    slot.ty = 320;
    slot.targetRadius = 14;
    slot.isWarder = true;
    slot.cueKind = 0;
    slot.bright = true;
    slot.elapsedMs = 100;
    slot.lifeMs = 360;

    s.fxGfx.clear();
    s.drawBossFlankCues(s.fxGfx, false, 0);
    const flashOffOps = s.fxGfx.ops.map((op) => ({ ...op }));

    s.fxGfx.clear();
    s.drawBossFlankCues(s.fxGfx, true, 1);
    const flashOnOps = s.fxGfx.ops.map((op) => ({ ...op }));
    expect(flashOnOps.some((op) => op.color === 0xcffafe)).toBe(true);

    for (const huge of OVER_CAP_INTENSITIES) {
      s.fxGfx.clear();
      s.drawBossFlankCues(s.fxGfx, true, huge);
      expect(s.fxGfx.nonFiniteArgs).toBe(0);
      expect(s.fxGfx.ops, `drawBossFlankCues flashIntensity=${String(huge)}`).toEqual(flashOffOps);
    }

    // Valid (0, 1e6] boundary & gentle clamp stay Flash-ON (1.0)
    for (const validOverOne of [1e6, 2.5] as const) {
      s.fxGfx.clear();
      s.drawBossFlankCues(s.fxGfx, true, validOverOne);
      expect(s.fxGfx.ops, `drawBossFlankCues valid clamp ${validOverOne}`).toEqual(flashOnOps);
    }

    // Non-boolean truthy flashVisible fails closed
    s.fxGfx.clear();
    s.drawBossFlankCues(s.fxGfx, 1 as unknown as boolean, 1);
    expect(s.fxGfx.ops).toEqual(flashOffOps);
  });

  it('renderCoolantBackwashSweep fails closed to calm 0x5ea3cc on >1e6 intensities and clamps (0, 1e6] to 0x7dd3fc', () => {
    const { s } = mountScene();
    s.coolantBackwashSweepTimerMs = 210;
    s.coolantBackwashSweepTotalMs = 420;
    s.coolantBackwashSweepBright = true;

    s.worldGfx.clear();
    s.renderCoolantBackwashSweep(s.worldGfx, false, 0, false);
    const flashOffOps = s.worldGfx.ops.map((op) => ({ ...op }));
    expect(flashOffOps.some((op) => op.color === 0x5ea3cc)).toBe(true);
    expect(flashOffOps.some((op) => op.color === 0x7dd3fc)).toBe(false);

    s.worldGfx.clear();
    s.renderCoolantBackwashSweep(s.worldGfx, true, 1, false);
    const flashOnOps = s.worldGfx.ops.map((op) => ({ ...op }));
    expect(flashOnOps.some((op) => op.color === 0x7dd3fc)).toBe(true);

    for (const huge of OVER_CAP_INTENSITIES) {
      s.worldGfx.clear();
      s.renderCoolantBackwashSweep(s.worldGfx, true, huge, false);
      expect(s.worldGfx.nonFiniteArgs).toBe(0);
      expect(s.worldGfx.ops, `coolant sweep flashIntensity=${String(huge)}`).toEqual(flashOffOps);
    }

    for (const validOverOne of [1e6, 2.5] as const) {
      s.worldGfx.clear();
      s.renderCoolantBackwashSweep(s.worldGfx, true, validOverOne, false);
      expect(s.worldGfx.ops, `coolant sweep valid clamp ${validOverOne}`).toEqual(flashOnOps);
    }

    // Non-boolean truthy flashVisible fails closed
    s.worldGfx.clear();
    s.renderCoolantBackwashSweep(s.worldGfx, 1 as unknown as boolean, 1, false);
    expect(s.worldGfx.ops).toEqual(flashOffOps);
  });

  it('renderBossBar shattered-notch flare fails closed to 0xd99226 @ 0.72 on >1e6 intensities via resolveSafeIntensity01', () => {
    const { s } = mountScene();
    const state = s.bossPresentation.getState();
    state.warning.warningActive = false;
    state.warning.bannerAlpha = 0;
    state.bar.visible = true;
    state.bar.alpha = 1;
    state.bar.panelY = 66;
    state.bar.panelHeight = 42;
    state.bar.x = 64;
    state.bar.width = 412;
    state.bar.hpRatio = 0.6;
    state.bar.hpTrailRatio = 0.6;
    state.bar.shieldRatio = 0;
    state.bar.formIndex = 1;
    state.bar.phaseBarFlashT = 0;
    state.bar.phaseFlashAlpha = 0;
    state.bar.notches = [0.65, 0.3];
    state.bar.shatteredNotchRatio = 0.65;
    state.bar.shatteredNotchAlpha = 1;

    const findNotchFlare = (): RecordedDrawOp | undefined => {
      const targetX = 64 + 412 * 0.65 - 4;
      return s.hudGfx.ops.find(
        (op) =>
          op.kind === 'rect' &&
          Math.abs(op.x - targetX) < 1e-3 &&
          Math.abs(op.w - 8) < 1e-3 &&
          Math.abs(op.h - 20) < 1e-3,
      );
    };

    // Baseline: Flash-OFF -> 0xd99226 @ 0.72
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    };
    s.hudGfx.clear();
    s.drawBossHudAndWarning(s.hudGfx);
    const offFlare = findNotchFlare();
    expect(offFlare).toBeDefined();
    expect(offFlare!.color).toBe(0xd99226);
    expect(offFlare!.alpha).toBeCloseTo(0.72, 6);

    // Control: Flash-ON -> 0xfef08a @ 1.0
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    s.hudGfx.clear();
    s.drawBossHudAndWarning(s.hudGfx);
    const onFlare = findNotchFlare();
    expect(onFlare).toBeDefined();
    expect(onFlare!.color).toBe(0xfef08a);
    expect(onFlare!.alpha).toBeCloseTo(1, 6);

    // End-to-end scene accessibility > 1e6 -> fails closed to 0xd99226 @ 0.72
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1e7,
      reducedMotion: false,
    };
    s.hudGfx.clear();
    s.drawBossHudAndWarning(s.hudGfx);
    const e2eFlare = findNotchFlare();
    expect(e2eFlare).toBeDefined();
    expect(e2eFlare!.color).toBe(0xd99226);
    expect(e2eFlare!.alpha).toBeCloseTo(0.72, 6);

    // Direct local guard verification: stub resolveSafeFlashIntensity to return >1e6 vs 1e6/2.5
    const origResolve = s.resolveSafeFlashIntensity;
    try {
      for (const huge of OVER_CAP_INTENSITIES) {
        s.resolveSafeFlashIntensity = () => huge;
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        const flare = findNotchFlare();
        expect(flare, `shattered notch flare exists for ${String(huge)}`).toBeDefined();
        expect(flare!.color, `shattered notch flare color fails closed for ${String(huge)}`).toBe(
          0xd99226,
        );
        expect(flare!.alpha, `shattered notch flare alpha fails closed for ${String(huge)}`).toBeCloseTo(
          0.72,
          6,
        );
      }

      for (const validOverOne of [1e6, 2.5] as const) {
        s.resolveSafeFlashIntensity = () => validOverOne;
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        const flare = findNotchFlare();
        expect(flare, `shattered notch flare exists for valid ${validOverOne}`).toBeDefined();
        expect(flare!.color, `shattered notch flare clamps to Flash-ON for ${validOverOne}`).toBe(
          0xfef08a,
        );
        expect(flare!.alpha).toBeCloseTo(1, 6);
      }
    } finally {
      s.resolveSafeFlashIntensity = origResolve;
    }
  });
});

// ---------------------------------------------------------------------------
// 3. [R150-3 · P1] updateAegisDeflectedBolts & drawAegisDeflectedBolts leak & NaN hardening
// ---------------------------------------------------------------------------

describe('[R150-3 · P1] Aegis deflected bolt pool self-heals corrupted timers, coords, and active count without leaks or WebGL NaNs', () => {
  it('expires poisoned elapsedMs & durationMs slots on both dtMs > 0 and dtMs <= 0 and skips them cleanly in drawAegisDeflectedBolts', () => {
    const poisonedTimerCases: ReadonlyArray<{
      readonly label: string;
      readonly elapsedMs: number;
      readonly durationMs: number;
    }> = [
      { label: 'elapsedMs=NaN', elapsedMs: Number.NaN, durationMs: 400 },
      { label: 'elapsedMs=-Infinity', elapsedMs: Number.NEGATIVE_INFINITY, durationMs: 400 },
      { label: 'elapsedMs=+Infinity', elapsedMs: Number.POSITIVE_INFINITY, durationMs: 400 },
      { label: 'elapsedMs=-1', elapsedMs: -1, durationMs: 400 },
      { label: 'elapsedMs=-10 (must expire BEFORE += 16)', elapsedMs: -10, durationMs: 400 },
      { label: 'durationMs=NaN', elapsedMs: 50, durationMs: Number.NaN },
      { label: 'durationMs=+Infinity', elapsedMs: 50, durationMs: Number.POSITIVE_INFINITY },
      { label: 'durationMs=-Infinity', elapsedMs: 50, durationMs: Number.NEGATIVE_INFINITY },
      { label: 'durationMs=0', elapsedMs: 0, durationMs: 0 },
      { label: 'durationMs=-50', elapsedMs: 10, durationMs: -50 },
      { label: 'elapsedMs===durationMs', elapsedMs: 400, durationMs: 400 },
    ];

    for (const tc of poisonedTimerCases) {
      for (const dtMs of [16, 0, -16, Number.NaN] as const) {
        const { s } = mountScene();
        const slot = s.aegisDeflectedBolts[0]!;
        slot.active = true;
        slot.startX = 270;
        slot.startY = 260;
        slot.targetX = 270;
        slot.targetY = DEFENSE_LINE_Y;
        slot.elapsedMs = tc.elapsedMs;
        slot.durationMs = tc.durationMs;
        slot.bright = true;
        slot.impactBrightEvaluated = false;
        slot.impactBright = false;
        s.aegisDeflectedBoltActiveCount = 1;

        // Draw BEFORE update must emit 0 ops (no stuck full-alpha ghost) and 0 WebGL NaNs
        s.fxGfx.clear();
        s.drawAegisDeflectedBolts(s.fxGfx, true);
        expect(s.fxGfx.nonFiniteArgs, `${tc.label} draw nonFinite`).toBe(0);
        expect(s.fxGfx.ops.length, `${tc.label} draw emits 0 stuck ghosts`).toBe(0);

        // Update MUST expire the poisoned slot and reset activeCount to 0 (even on dtMs <= 0 or NaN)
        s.updateAegisDeflectedBolts(dtMs);
        expect(slot.active, `${tc.label} dt=${String(dtMs)} expired`).toBe(false);
        expect(slot.elapsedMs, `${tc.label} dt=${String(dtMs)} elapsed reset`).toBe(0);
        expect(slot.impactBright, `${tc.label} dt=${String(dtMs)} impactBright cleared`).toBe(false);
        expect(s.aegisDeflectedBoltActiveCount, `${tc.label} dt=${String(dtMs)} activeCount=0`).toBe(
          0,
        );
      }
    }
  });

  it('skips and expires poisoned endpoint coordinates (NaN / ±Infinity / ±1e308 overflow) with zero WebGL NaNs', () => {
    const poisonedCoordCases: ReadonlyArray<{
      readonly label: string;
      readonly startX: number;
      readonly startY: number;
      readonly targetX: number;
      readonly targetY: number;
    }> = [
      { label: 'startX=NaN', startX: Number.NaN, startY: 260, targetX: 270, targetY: 820 },
      { label: 'startY=Infinity', startX: 270, startY: Number.POSITIVE_INFINITY, targetX: 270, targetY: 820 },
      { label: 'targetX=-Infinity', startX: 270, startY: 260, targetX: Number.NEGATIVE_INFINITY, targetY: 820 },
      { label: 'targetY=NaN', startX: 270, startY: 260, targetX: 270, targetY: Number.NaN },
      { label: 'delta overflow ±1e308', startX: 1e308, startY: 260, targetX: -1e308, targetY: 820 },
    ];

    for (const tc of poisonedCoordCases) {
      const { s } = mountScene();
      const slot = s.aegisDeflectedBolts[0]!;
      slot.active = true;
      slot.startX = tc.startX;
      slot.startY = tc.startY;
      slot.targetX = tc.targetX;
      slot.targetY = tc.targetY;
      slot.elapsedMs = 80;
      slot.durationMs = 400;
      slot.bright = true;
      s.aegisDeflectedBoltActiveCount = 1;

      s.fxGfx.clear();
      s.drawAegisDeflectedBolts(s.fxGfx, true);
      expect(s.fxGfx.nonFiniteArgs, `${tc.label} zero WebGL NaNs`).toBe(0);
      expect(s.fxGfx.ops.length, `${tc.label} emits 0 ops`).toBe(0);

      s.updateAegisDeflectedBolts(16);
      expect(slot.active, `${tc.label} expired on update`).toBe(false);
      expect(s.aegisDeflectedBoltActiveCount, `${tc.label} activeCount=0`).toBe(0);
    }
  });

  it('self-heals corrupted aegisDeflectedBoltActiveCount (NaN / -1 / -Infinity / 999 / desynced 0) across updateVisualEffects, fresh spawns, active-slot reuse, and rejects delta-overflowing coords without burning cooldowns', () => {
    for (const badCount of [Number.NaN, -1, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, 999] as const) {
      const { s } = mountScene();
      expect(s.spawnAegisDeflectedBolt(270, 260, 270, DEFENSE_LINE_Y)).toBe(true);
      const liveSlot = s.aegisDeflectedBolts[0]!;
      liveSlot.elapsedMs = 390;
      liveSlot.durationMs = 400;

      // Corrupt the counter right before updateVisualEffects
      s.aegisDeflectedBoltActiveCount = badCount;
      s.updateVisualEffects(16, 16, 0);

      // Must NOT skip aging the live slot; must expire it and heal activeCount to 0
      expect(liveSlot.active, `badCount=${String(badCount)} live slot aged & expired`).toBe(false);
      expect(s.aegisDeflectedBoltActiveCount, `badCount=${String(badCount)} healed to 0`).toBe(0);

      // Live slot mid-flight with corrupted activeCount heals to 1 and advances elapsedMs
      expect(s.spawnAegisDeflectedBolt(270, 260, 270, DEFENSE_LINE_Y)).toBe(true);
      const midSlot = s.aegisDeflectedBolts[0]!;
      midSlot.elapsedMs = 50;
      s.aegisDeflectedBoltActiveCount = badCount;
      s.updateVisualEffects(16, 16, 0);
      expect(midSlot.active, `badCount=${String(badCount)} mid-flight slot stays active`).toBe(true);
      expect(midSlot.elapsedMs, `badCount=${String(badCount)} mid-flight slot aged`).toBeCloseTo(66, 6);
      expect(s.aegisDeflectedBoltActiveCount, `badCount=${String(badCount)} healed to 1`).toBe(1);

      // Spawning while activeCount is corrupted also self-heals to exact active integer count
      s.aegisDeflectedBoltActiveCount = badCount;
      expect(s.spawnAegisDeflectedBolt(240, 280, 270, DEFENSE_LINE_Y)).toBe(true);
      expect(s.aegisDeflectedBoltActiveCount, `badCount=${String(badCount)} healed after spawn`).toBe(
        2,
      );
    }

    // Active-slot reuse (oldestThrottledIdx AND full 6-slot cursor overwrite) with corrupted
    // NaN / -1 / 999 / desynced-0 activeCount MUST self-heal to the exact live slot count
    // so neither updateVisualEffects nor renderWorld skips live bolts.
    for (const badCount of [Number.NaN, -1, 999, 0] as const) {
      // Path 1: oldestThrottledIdx reuse (1 bright + 2 throttled -> 4th spawn reuses active throttled slot 1)
      {
        const { s } = mountScene();
        expect(s.spawnAegisDeflectedBolt(270, 260, 270, DEFENSE_LINE_Y)).toBe(true); // slot 0 bright
        expect(s.spawnAegisDeflectedBolt(230, 280, 270, DEFENSE_LINE_Y)).toBe(true); // slot 1 throttled
        s.updateAegisDeflectedBolts(10);
        expect(s.spawnAegisDeflectedBolt(310, 280, 270, DEFENSE_LINE_Y)).toBe(true); // slot 2 throttled
        expect(s.aegisDeflectedBoltActiveCount).toBe(3);

        s.aegisDeflectedBoltActiveCount = badCount;
        expect(s.spawnAegisDeflectedBolt(250, 290, 270, DEFENSE_LINE_Y)).toBe(true);
        expect(
          s.aegisDeflectedBoltActiveCount,
          `oldestThrottledIdx reuse badCount=${String(badCount)} heals to 3`,
        ).toBe(3);
        const reusedSlot = s.aegisDeflectedBolts[1]!;
        expect(reusedSlot.active).toBe(true);
        expect(reusedSlot.startX).toBe(250);
        expect(reusedSlot.elapsedMs).toBe(0);

        // renderWorld must NOT skip drawing live bolts
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.nonFiniteArgs).toBe(0);
        expect(
          s.fxGfx.ops.some((op) => op.color === 0xfb923c || op.color === 0xd99226),
          `oldestThrottledIdx reuse badCount=${String(badCount)} rendered by renderWorld`,
        ).toBe(true);

        // updateVisualEffects must NOT skip aging the reused bolt
        s.updateVisualEffects(16, 16, 0);
        expect(
          reusedSlot.elapsedMs,
          `oldestThrottledIdx reuse badCount=${String(badCount)} aged by updateVisualEffects`,
        ).toBeCloseTo(16, 6);
        expect(s.aegisDeflectedBoltActiveCount).toBe(3);
      }

      // Path 2: full 6-slot active cursor overwrite
      {
        const { s } = mountScene();
        for (let i = 0; i < s.aegisDeflectedBolts.length; i += 1) {
          const slot = s.aegisDeflectedBolts[i]!;
          slot.active = true;
          slot.startX = 210 + i * 20;
          slot.startY = 260;
          slot.targetX = 270;
          slot.targetY = DEFENSE_LINE_Y;
          slot.elapsedMs = 40;
          slot.durationMs = 400;
          slot.bright = true;
          slot.impactBrightEvaluated = false;
          slot.impactBright = false;
        }
        s.aegisDeflectedBoltActiveCount = badCount;
        expect(s.spawnAegisDeflectedBolt(260, 290, 270, DEFENSE_LINE_Y)).toBe(true);
        expect(
          s.aegisDeflectedBoltActiveCount,
          `full 6-slot overwrite badCount=${String(badCount)} heals to 6`,
        ).toBe(6);

        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.nonFiniteArgs).toBe(0);
        expect(
          s.fxGfx.ops.some((op) => op.color === 0xfb923c || op.color === 0xd99226),
          `full 6-slot overwrite badCount=${String(badCount)} rendered by renderWorld`,
        ).toBe(true);

        s.updateVisualEffects(16, 16, 0);
        expect(
          s.aegisDeflectedBolts[0]!.elapsedMs,
          `full 6-slot overwrite badCount=${String(badCount)} aged by updateVisualEffects`,
        ).toBeCloseTo(16, 6);
        expect(s.aegisDeflectedBoltActiveCount).toBe(6);
      }
    }

    // Delta-overflowing coordinates must return false BEFORE checking cooldowns or burning
    // bright onsets / raising the 340ms cross-pool cooldown.
    const deltaOverflowCases: ReadonlyArray<readonly [number, number, number, number, string]> = [
      [1e308, 260, -1e308, 820, 'dx=-Infinity (1e308 -> -1e308)'],
      [-1e308, 260, 1e308, 820, 'dx=+Infinity (-1e308 -> 1e308)'],
      [270, 1e308, 270, -1e308, 'dy=-Infinity (1e308 -> -1e308)'],
      [270, -1e308, 270, 1e308, 'dy=+Infinity (-1e308 -> 1e308)'],
    ];
    for (const [sx, sy, tx, ty, label] of deltaOverflowCases) {
      const { s } = mountScene();
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(0);
      expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(false);
      expect(s.spawnAegisDeflectedBolt(sx, sy, tx, ty), `${label} returns false`).toBe(false);
      expect(s.aegisDeflectedBoltActiveCount, `${label} activeCount stays 0`).toBe(0);
      expect(
        s.aegisDeflectedBolts.every((slot) => !slot.active),
        `${label} activates 0 slots`,
      ).toBe(true);
      expect(
        s.aegisDeflectedBoltBrightCooldownMs,
        `${label} does not raise 340ms Aegis cooldown`,
      ).toBe(0);
      expect(
        s.hordeSpecialFx.hasActiveBrightCooldown(),
        `${label} does not raise 340ms cross-pool cooldown`,
      ).toBe(false);

      // Immediately following valid spawn still acquires the unburned bright onset
      expect(s.spawnAegisDeflectedBolt(270, 260, 270, DEFENSE_LINE_Y)).toBe(true);
      expect(s.aegisDeflectedBolts[0]!.bright, `${label} did not burn bright onset`).toBe(true);
    }
  });

  it('normal active Aegis deflected bolts continue animating and expiring cleanly alongside a poisoned sibling slot', () => {
    const { s } = mountScene();
    expect(s.spawnAegisDeflectedBolt(270, 260, 270, DEFENSE_LINE_Y)).toBe(true);

    // Inject a poisoned sibling slot into index 1
    const bad = s.aegisDeflectedBolts[1]!;
    bad.active = true;
    bad.startX = Number.NaN;
    bad.startY = 300;
    bad.targetX = 270;
    bad.targetY = DEFENSE_LINE_Y;
    bad.elapsedMs = Number.NaN;
    bad.durationMs = Number.POSITIVE_INFINITY;
    bad.bright = true;
    s.aegisDeflectedBoltActiveCount = 2;

    // Even before update, drawAegisDeflectedBolts renders valid bolt 0 with 0 NaNs while skipping poisoned slot 1
    s.fxGfx.clear();
    s.drawAegisDeflectedBolts(s.fxGfx, true);
    expect(s.fxGfx.nonFiniteArgs).toBe(0);
    expect(s.fxGfx.strokePathCalls).toBe(0);
    expect(s.fxGfx.ops.length).toBeGreaterThan(0);

    // Step across travel -> arrival -> fade -> expiration
    s.updateAegisDeflectedBolts(180);
    expect(bad.active).toBe(false);
    expect(s.aegisDeflectedBolts[0]!.active).toBe(true);
    expect(s.aegisDeflectedBoltActiveCount).toBe(1);

    s.fxGfx.clear();
    s.drawAegisDeflectedBolts(s.fxGfx, true);
    expect(s.fxGfx.nonFiniteArgs).toBe(0);
    expect(s.fxGfx.ops.some((op) => op.color === 0x7dd3fc)).toBe(true);

    s.updateAegisDeflectedBolts(220);
    expect(s.aegisDeflectedBolts[0]!.active).toBe(false);
    expect(s.aegisDeflectedBoltActiveCount).toBe(0);

    s.fxGfx.clear();
    s.drawAegisDeflectedBolts(s.fxGfx, true);
    expect(s.fxGfx.ops.length).toBe(0);
  });
});
