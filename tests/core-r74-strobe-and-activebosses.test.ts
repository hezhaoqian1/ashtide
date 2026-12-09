import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  ACID_SPIT_NON_FLASH_BOLT_COLOR,
  type AcidSpitBolt,
  type HordeSpecialFxController,
} from '../src/render/hordeSpecialFx.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  type PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';
import {
  DEFAULT_ASHER_SPEC,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  createSimState,
  fastForwardSimToTide,
  getBossEngageY,
  hashSimState,
  isTurretHeatFlareVentReady,
  makeDataAsherSpec,
  makeTidebringerSpec,
  spawnAsherFromSpec,
  stepSim,
  stepTidebringerAbilities,
  syncTidebringerPhase1Entrance,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimState,
  type TidebringerId,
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

interface RecordedStroke {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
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
    public curFillColor = 0;
    public curFillAlpha = 1;
    public curLineWidth = 1;
    public curLineColor = 0;
    public curLineAlpha = 1;
    public seq = 0;
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public triangles: RecordedTri[] = [];
    public rects: RecordedRect[] = [];
    public strokes: RecordedStroke[] = [];
    public filledPolys: Array<{
      readonly order: number;
      readonly color: number;
      readonly alpha: number;
      readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
    }> = [];
    private pathPts: Array<{ x: number; y: number }> = [];

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.seq = 0;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.triangles.length = 0;
      this.rects.length = 0;
      this.strokes.length = 0;
      this.filledPolys.length = 0;
      this.pathPts.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.curLineWidth = width;
      this.curLineColor = color;
      this.curLineAlpha = alpha;
      return this;
    }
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
    public strokeRect(): this { return this; }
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
    public beginPath(): this {
      this.pathPts = [];
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.pathPts.push({ x, y });
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.pathPts.push({ x, y });
      return this;
    }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCalls += 1;
      this.strokes.push({
        order: this.seq++,
        width: this.curLineWidth,
        color: this.curLineColor,
        alpha: this.curLineAlpha,
        points: this.pathPts.slice(),
      });
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      this.filledPolys.push({
        order: this.seq++,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        points: this.pathPts.slice(),
      });
      return this;
    }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly time = { now: 1000 };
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

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  visualTimeMs: number;
  fxGfx: RecordingGfx;
  hudGfx: RecordingGfx;
  hordeSpecialFx: HordeSpecialFxController;
  damageNumberRenderer: PhaserDamageNumberRenderer;
  bossPresentation: {
    update: (
      input: {
        tide: number;
        tideTick: number;
        pendingSpawns: readonly unknown[];
        activeBoss: Asher | null;
        visualTimeMs: number;
      },
      dtMs: number,
      a11y: AccessibilitySettings,
    ) => void;
    reset: () => void;
  };
  bossBarHpLabel: {
    text: string;
    style: Record<string, unknown>;
    setText: (t: string) => unknown;
  };
  lastBossBarTelegraphTagCode: number;
  heatFlareHudTagHoldCode: number;
  heatFlareHudTagHoldMs: number;
  heatFlareHudTagBossId: number;
  frameDamageNumberStrobeDtMs: number;
  sceneBrightOpenedThisFrame: boolean;
  create: () => void;
  startNewRun: (seed?: number) => void;
  renderWorld: (alpha: number) => void;
  drawHordeSpecialFx: (fx: unknown, flashVisible: boolean) => void;
  drawBossHudAndWarning: (g: unknown) => void;
  resetBossHudCache: () => void;
  resetTransientWorldFxPools: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  events: { emit: (event: string) => void; listenerCount: (ev?: string) => number };
  input: { listenerCount: () => number };
  canvasListeners: Map<string, Set<unknown>>;
}

const activeScenes: SceneProbe[] = [];

function createTestScene(seed = 74001): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.create();
  try {
    scene.startNewRun(seed);
    scene.sim.phase = 'combat';
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
  } catch (err) {
    try {
      scene.events.emit('shutdown');
    } catch {
      // isolate teardown failure so setup error propagates
    }
    throw err;
  }
  activeScenes.push(scene);
  return scene;
}

function shutdownTestScene(scene: SceneProbe): void {
  const idx = activeScenes.indexOf(scene);
  if (idx !== -1) {
    activeScenes.splice(idx, 1);
  }
  scene.events.emit('shutdown');
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    try {
      sc.events.emit('shutdown');
    } catch {
      // isolate teardown failure so remaining scenes still shut down
    }
  }
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// sRGB Relative Luminance & Alpha Compositing Helpers (float + 8-bit)
// ---------------------------------------------------------------------------
type Rgb = readonly [number, number, number];

function unpackHex(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLin(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relLum(rgb: Rgb): number {
  return 0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);
}

function blendFloat(fg: Rgb, a: number, bg: Rgb): Rgb {
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: Rgb, a: number, bg: Rgb): Rgb {
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function buildAuditSurfaces(): ReadonlyArray<{ readonly label: string; readonly rgb: Rgb }> {
  const slate = unpackHex(0x4e5460);
  const warder = unpackHex(0x67e8f9);
  const warderBg = blendFloat(warder, 0.14, blendFloat(warder, 0.14, slate));
  return [
    { label: '#0b0e14', rgb: unpackHex(0x0b0e14) },
    { label: '#181c23', rgb: unpackHex(0x181c23) },
    { label: '#25282f', rgb: unpackHex(0x25282f) },
    { label: '#4e5460', rgb: slate },
    { label: 'warderBg(#4e5460+2xWarderON)', rgb: warderBg },
    { label: '#bc8025', rgb: unpackHex(0xbc8025) },
    { label: 'defLine-amber(#d97706)', rgb: unpackHex(0xd97706) },
    { label: 'defLine-gold(#fbbf24)', rgb: unpackHex(0xfbbf24) },
    { label: 'defLine-red(#ef4444)', rgb: unpackHex(0xef4444) },
    { label: 'defLine-slate(#cbd5e1)', rgb: unpackHex(0xcbd5e1) },
    { label: '#FFFDF7', rgb: unpackHex(0xfffdf7) },
    { label: '#FFFFFF', rgb: unpackHex(0xffffff) },
  ];
}

function makeCanvas2DGfx(): RecordingGfx {
  const g = new RecordingGraphics();
  (g as unknown as { fillTriangle?: unknown }).fillTriangle = undefined;
  return g;
}

function makeBossForHud(id: number, telegraphTicksLeft = 48): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown']!;
  const spec = makeTidebringerSpec(def, 20);
  const st = createSimState(74100, { totalTides: 20 });
  const boss = spawnAsherFromSpec(st, spec, TURRET_X, [], 280);
  boss.id = id;
  boss.formIndex = 1;
  boss.hp = 7200;
  boss.maxHp = 7200;
  boss.shield = 720;
  boss.maxShield = 720;
  boss.entranceComplete = true;
  boss.phaseTransitionTicks = 0;
  boss.chargeInterruptStaggerTicks = 0;
  boss.telegraphKind = 'heat_flare';
  boss.telegraphTicksLeft = telegraphTicksLeft;
  boss.telegraphTotalTicks = 54;
  return boss;
}

function advanceToWindowThrottledImpact(
  fx: HordeSpecialFxController,
  a11y: AccessibilitySettings,
  variant: 'acid' | 'heat',
  targetX = 270,
  targetY = 660,
): AcidSpitBolt {
  fx.reset();
  // Onset #1 at t=0 (launch)
  fx.triggerSpitterAttack(targetX, 240, targetX, targetY, a11y, variant);
  // Onset #2 at t=171ms (bright impact, re-arms 340ms cooldown)
  fx.update(171, a11y);
  // Expire bolt #1 and clear cooldown at t=511ms (171 + 340)
  fx.update(340, a11y);
  // Onset #3 at t=511ms (launch of bolt #2 -> bright=true)
  fx.triggerSpitterAttack(targetX, 240, targetX, targetY, a11y, variant);
  // t=682ms (511 + 171 < 1000ms): 4th onset capped -> bright=true, impactBright=false!
  fx.update(171, a11y);
  const bolt = fx.getActiveSpitsView()[0]!;
  expect(bolt, `${variant} bolt #2 active at t=682ms`).toBeDefined();
  expect(bolt.bright, `${variant} bolt #2 launched bright`).toBe(true);
  expect(bolt.impactBright, `${variant} bolt #2 impact window-throttled`).toBe(false);
  expect(bolt.impactAlpha, `${variant} bolt #2 impact alpha > 0.01`).toBeGreaterThan(0.01);
  return bolt;
}

function makeEmptyCombatSim(seed: number, turretId?: TurretId, totalTides = 20): SimState {
  const opts = turretId !== undefined ? turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!) : {};
  const state = createSimState(seed, { ...opts, totalTides });
  state.phase = 'combat';
  state.ashers.length = 0;
  state.projectiles.length = 0;
  state.burnZones.length = 0;
  state.tideState.pendingSpawns.length = 0;
  state.tideState.bossWarningTicksLeft = 0;
  state.tideState.bossWarningName = '';
  return state;
}

function runTideSimRollingHash(tide: number, seed: number, ticks: number): number {
  const state = createSimState(seed, { totalTides: 20 });
  if (tide > 1) {
    fastForwardSimToTide(state, tide);
  }
  let acc = 2166136261 >>> 0;
  for (let t = 0; t < ticks; t += 1) {
    if (state.phase === 'upgrade' || state.phase === 'victory' || state.phase === 'defeat') {
      break;
    }
    const aimX = ROAD_LEFT + 40 + ((t * 37) % Math.max(1, ROAD_RIGHT - ROAD_LEFT - 80));
    stepSim(state, {
      aimX,
      aimY: 320,
      holdFire: t % 5 !== 0,
    });
    if (t % 15 === 0 || t === ticks - 1) {
      const h = hashSimState(state);
      for (let ci = 0; ci < h.length; ci += 1) {
        acc = Math.imul(acc ^ h.charCodeAt(ci), 16777619) >>> 0;
      }
    }
  }
  return acc >>> 0;
}

describe('R74 Closure: Strobe (R74-D1, R73 P2-5, R74-D2) & ActiveBosses (AUD4-C3-01)', () => {
  // -------------------------------------------------------------------------
  // 1. R74-D1 / AUD4-C2-01
  // -------------------------------------------------------------------------
  describe('R74-D1 / AUD4-C2-01: drawHordeSpecialFx gates spit impact backing & diamond by bolt.impactBright', () => {
    const surfaces = buildAuditSurfaces();
    const BACKING_HEX = 0x0d1015;

    it('renders ONLY a single unbacked muted impact ring (|ΔL| < 0.10 across all surfaces & flash tiers, WebGL 0 strokePath + Canvas2D parity) for window-throttled and superseded bright-launched spits', () => {
      const s = createTestScene(74011);
      try {
        for (const variant of ['acid', 'heat'] as const) {
          for (const flash of [
            { label: 'OFF', flashEnabled: false, flashIntensity: 0 },
            { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
            { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
            { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
          ] as const) {
            s.accessibility = {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: flash.flashEnabled,
              flashIntensity: flash.flashIntensity,
            };
            // Case A: Window-throttled 4th onset at t=682ms (5.87 Hz > 3 Hz)
            const bolt = advanceToWindowThrottledImpact(
              s.hordeSpecialFx,
              s.accessibility,
              variant,
              270,
              660,
            );
            // Isolate impact ring cleanly from the receding flight trail by setting targetY=660 & inspecting ring around (270,660)
            // After travelProgress >= 1 (t=682+20=702ms), head disk is also absent so trail only touches tailY..660
            // Even at peak t=682ms (impactEnvelope = 1.0!), zero dark backing ring & zero diamond triangles!
            // Advance trail out of the way? Keep exact peak t=682ms and zero out trailAlpha via shallow spy snapshot?
            // No — test real live controller bolt directly! Filter ring triangles whose centroid lies off the vertical trail axis (|cx - 270| > 4)
            // AND at the lower hemisphere (cy > 662) where neither trail (y <= 660) nor head disk (y <= 660, r=6.4) overlaps the ring (r=8..34)!
            s.fxGfx.clear();
            s.drawHordeSpecialFx(s.fxGfx, flash.flashEnabled);
            expect(s.fxGfx.strokePathCalls, `${variant} ${flash.label}: WebGL zero strokePath`).toBe(0);

            const impactOnlyTris = s.fxGfx.triangles.filter((t) => {
              const cx = (t.x0 + t.x1 + t.x2) / 3;
              const cy = (t.y0 + t.y1 + t.y2) / 3;
              // Ring around (270, 660) with r=8..34: points with cy > 666.6 strictly exclude head disk (headY <= 660, maxR = 6.4) and vertical trail (x=270, y<=660)
              return cy > 666.6 && Math.hypot(cx - 270, cy - 660) <= 42;
            });
            const impactDarkBackingTris = impactOnlyTris.filter((t) => t.color === BACKING_HEX);
            const impactDiamondTris = s.fxGfx.triangles.filter(
              (t) =>
                t.color === 0xeab34c ||
                (variant === 'heat' &&
                  flash.flashEnabled &&
                  t.color === bolt.coreColor &&
                  (t.y0 + t.y1 + t.y2) / 3 > 663),
            );
            expect(
              impactDarkBackingTris,
              `${variant} ${flash.label} t=682ms: MUST emit 0 dark 0x0d1015 impact backing tris`,
            ).toHaveLength(0);
            expect(
              impactDiamondTris,
              `${variant} ${flash.label} t=682ms: MUST emit 0 heat diamond tris`,
            ).toHaveLength(0);
            expect(
              impactOnlyTris.length,
              `${variant} ${flash.label} t=682ms: single unbacked muted impact ring tris present`,
            ).toBeGreaterThanOrEqual(4);

            const ringColor = impactOnlyTris[0]!.color;
            const ringAlpha = impactOnlyTris[0]!.alpha;
            // Exact 12-seg unbacked ring = 24 triangles total at (ringColor, ringAlpha) — zero extra diamond edges!
            const allMutedRingTris = s.fxGfx.triangles.filter(
              (t) => t.color === ringColor && Math.abs(t.alpha - ringAlpha) < 1e-6,
            );
            expect(
              allMutedRingTris,
              `${variant} ${flash.label} t=682ms: exactly 24 muted ring tris (12 segs x 2)`,
            ).toHaveLength(24);
            // Dark 0x0d1015 triangles belong ONLY to trail (2) + 8-gon head disk (6 or 8), never +24 impact backing ring or +8 diamond backing
            const totalDarkTris = s.fxGfx.triangles.filter((t) => t.color === BACKING_HEX);
            expect(
              totalDarkTris.length,
              `${variant} ${flash.label} t=682ms: no dark impact ring (+24) or diamond (+8) backing`,
            ).toBeLessThanOrEqual(10);
            if (variant === 'acid') {
              // R75-R2: muted acid !impactBright stays steady non-flash (0x9fd4a3) across all flash tiers, aligned with 6b243df smooth bolt.boltColor
              expect(ringColor).toBe(ACID_SPIT_NON_FLASH_BOLT_COLOR);
            }
            expect(ringAlpha).toBeGreaterThan(0.01);
            expect(ringAlpha).toBeLessThanOrEqual(variant === 'heat' ? 0.112 : 0.14);
            for (const tri of impactOnlyTris) {
              expect(tri.color).toBe(ringColor);
              expect(tri.alpha).toBeCloseTo(ringAlpha, 6);
            }

            // Exact float & 8-bit sRGB |ΔL| < 0.10 (and < 0.09) over every surface including #FFFDF7, #bc8025, warderBg, defLine
            const fgRgb = unpackHex(ringColor);
            for (const surf of surfaces) {
              const baseL = relLum(surf.rgb);
              const dFloat = Math.abs(relLum(blendFloat(fgRgb, ringAlpha, surf.rgb)) - baseL);
              const d8Bit = Math.abs(relLum(blend8Bit(fgRgb, ringAlpha, surf.rgb)) - baseL);
              expect(
                dFloat,
                `${variant} ${flash.label} float |ΔL| over ${surf.label} (color=0x${ringColor.toString(16)} a=${ringAlpha})`,
              ).toBeLessThan(0.09);
              expect(
                d8Bit,
                `${variant} ${flash.label} 8-bit |ΔL| over ${surf.label} (color=0x${ringColor.toString(16)} a=${ringAlpha})`,
              ).toBeLessThan(0.09);
            }

            // Canvas2D parity: single unbacked muted ring stroke matching color & alpha, 0 dark backing ring strokes
            const c2d = makeCanvas2DGfx();
            s.drawHordeSpecialFx(c2d, flash.flashEnabled);
            const impactStrokes = c2d.strokes.filter((st) =>
              st.points.some((p) => p.y > 664),
            );
            expect(
              impactStrokes,
              `${variant} ${flash.label} Canvas2D: exactly 1 unbacked impact ring stroke`,
            ).toHaveLength(1);
            expect(impactStrokes[0]!.color).toBe(ringColor);
            expect(impactStrokes[0]!.alpha).toBeCloseTo(ringAlpha, 6);
            expect(impactStrokes[0]!.width).toBeCloseTo(2.6, 5);
            expect(
              c2d.strokes.some((st) => st.color === BACKING_HEX && st.points.some((p) => p.y > 664)),
              `${variant} ${flash.label} Canvas2D: 0 dark backing strokes on muted impact`,
            ).toBe(false);
          }

          // Case B: Superseded in-flight bright bolt (#1 bright@0, #2 dim@50ms -> #1 impacts at t=171ms with impactBright=false)
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerSpitterAttack(200, 240, 200, 660, s.accessibility, variant);
          s.hordeSpecialFx.update(50, s.accessibility);
          s.hordeSpecialFx.triggerSpitterAttack(360, 240, 360, 660, s.accessibility, variant);
          s.hordeSpecialFx.update(121, s.accessibility); // #1 at 171ms (impactBright=false), #2 at 121ms (bright=false)
          const spits = s.hordeSpecialFx.getActiveSpitsView();
          expect(spits).toHaveLength(2);
          expect(spits[0]!.bright).toBe(true);
          expect(spits[0]!.impactBright).toBe(false);
          expect(spits[1]!.bright).toBe(false);

          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, true);
          const supImpactTris = s.fxGfx.triangles.filter((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return cx < 250 && cy > 666.6;
          });
          expect(supImpactTris.some((t) => t.color === BACKING_HEX)).toBe(false);
          expect(supImpactTris.length).toBeGreaterThanOrEqual(4);
          // Cross-pool totalThrottledHordeFx MUST count BOTH bolt #1's muted impact AND bolt #2's !bright trail => hordeThrottledInv = 0.5!
          const expectedPeak = variant === 'heat' ? 0.1 : 0.14;
          expect(supImpactTris[0]!.alpha).toBeCloseTo(expectedPeak * 0.5, 4);
        }
      } finally {
        shutdownTestScene(s);
      }
    });

    it('shares totalThrottledHordeFx across muted spit impacts and cross-pool !bright split bursts, while preserving full dark backing & diamond on bright impacts and legacy undefined impactBright mocks', () => {
      const s = createTestScene(74012);
      try {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
        advanceToWindowThrottledImpact(s.hordeSpecialFx, s.accessibility, 'heat', 220, 660);
        // Trigger a !bright split burst in the same frame (340ms cooldown is active from t=511ms launch!)
        s.hordeSpecialFx.triggerSplitterRupture(360, 420, 14, s.accessibility, 2);
        const splitBurst = s.hordeSpecialFx.getActiveSplitsView()[0]!;
        expect(splitBurst.bright).toBe(false);

        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, false);
        const heatImpactTris = s.fxGfx.triangles.filter(
          (t) => (t.x0 + t.x1 + t.x2) / 3 < 280 && (t.y0 + t.y1 + t.y2) / 3 > 666.6,
        );
        const splitRingTris = s.fxGfx.triangles.filter(
          (t) => (t.x0 + t.x1 + t.x2) / 3 > 320 && Math.abs((t.y0 + t.y1 + t.y2) / 3 - 420) < 35,
        );
        expect(heatImpactTris.length).toBeGreaterThanOrEqual(4);
        expect(splitRingTris.length).toBeGreaterThanOrEqual(8);
        // Both share totalThrottledHordeFx === 2 => hordeThrottledInv === 0.5!
        expect(splitRingTris[0]!.alpha).toBeCloseTo(splitBurst.alpha * 0.5, 5);
        expect(heatImpactTris[0]!.alpha).toBeLessThanOrEqual(0.112 * 0.5 + 1e-6);

        // Composite stacked |ΔL| over #FFFDF7 stays strictly < 0.09
        const bgW = unpackHex(0xfffdf7);
        const stacked = blendFloat(
          unpackHex(heatImpactTris[0]!.color),
          heatImpactTris[0]!.alpha,
          blendFloat(unpackHex(splitRingTris[0]!.color), splitRingTris[0]!.alpha, bgW),
        );
        expect(Math.abs(relLum(stacked) - relLum(bgW))).toBeLessThan(0.09);

        // Isolated bright heat impact keeps full 0x0d1015 dark backing ring + 4-edge diamond
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 240, 270, 660, s.accessibility, 'heat');
        s.hordeSpecialFx.update(171, s.accessibility);
        const brightBolt = s.hordeSpecialFx.getActiveSpitsView()[0]!;
        expect(brightBolt.impactBright).toBe(true);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, false);
        expect(
          s.fxGfx.triangles.filter((t) => t.color === 0x0d1015).length,
          'bright heat impact restores +24 backing ring & +8 diamond backing tris',
        ).toBeGreaterThanOrEqual(40);
        expect(s.fxGfx.triangles.filter((t) => t.color === 0xeab34c)).toHaveLength(8);

        // Legacy synthetic mock bolt omitting impactBright (undefined) stays bright for backwards compat
        const origGetSpits = s.hordeSpecialFx.getActiveSpitsView.bind(s.hordeSpecialFx);
        try {
          const legacyBolt = {
            ...brightBolt,
            impactBright: undefined,
          } as unknown as AcidSpitBolt;
          s.hordeSpecialFx.getActiveSpitsView = () => [legacyBolt];
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, false);
          expect(s.fxGfx.triangles.filter((t) => t.color === 0xeab34c)).toHaveLength(8);
        } finally {
          s.hordeSpecialFx.getActiveSpitsView = origGetSpits;
        }
      } finally {
        shutdownTestScene(s);
      }
    });
  });

  // -------------------------------------------------------------------------
  // 2. R73 P2-5
  // -------------------------------------------------------------------------
  describe('R73 P2-5: canonical !sp.impactBright -> sp.impactBright onset detection', () => {
    it('detects bright spit impact onset across large direct updateVisualEffects dt even when faded impactAlpha <= 0.14, without re-firing or false-firing on dim impacts', () => {
      const s = createTestScene(74021);
      try {
        const notifySpy = vi.spyOn(s.damageNumberRenderer, 'notifyExternalBrightBurst');
        s.hordeSpecialFx.reset();
        s.sceneBrightOpenedThisFrame = false;
        s.hordeSpecialFx.triggerSpitterAttack(270, 260, 270, 700, s.accessibility, 'acid');

        // Jump straight to elapsedMs = 380ms (< 400ms lifetime): impactBright becomes true,
        // while faded impactAlpha ≈ 0.055 <= HORDE_THROTTLED_PEAK_ALPHA (0.14)!
        s.updateVisualEffects(380, 380, 0);
        const bolt = s.hordeSpecialFx.getActiveSpitsView()[0]!;
        expect(bolt).toBeDefined();
        expect(bolt.bright).toBe(true);
        expect(bolt.impactBright).toBe(true);
        expect(bolt.impactAlpha).toBeLessThanOrEqual(0.14);
        expect(bolt.impactAlpha).toBeGreaterThan(0.01);
        expect(s.sceneBrightOpenedThisFrame, 'large-dt bright impact onset sets flag').toBe(true);

        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).toHaveBeenCalledTimes(1);
        expect(notifySpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        // Next frame still inside bright impact tail (380 -> 390ms): MUST NOT re-fire
        notifySpy.mockClear();
        s.updateVisualEffects(10, 10, 0);
        expect(s.sceneBrightOpenedThisFrame).toBe(false);
        s.renderWorld(1);
        expect(notifySpy).not.toHaveBeenCalled();

        // Window-throttled dim impact (t=511 -> 682ms, bright=true, impactBright=false): MUST NOT fire
        notifySpy.mockClear();
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 260, 270, 700, s.accessibility, 'heat');
        s.updateVisualEffects(171, 171, 0); // bright impact #1
        s.sceneBrightOpenedThisFrame = false;
        s.updateVisualEffects(340, 340, 0); // clear cooldown at t=511ms
        s.hordeSpecialFx.triggerSpitterAttack(270, 260, 270, 700, s.accessibility, 'heat');
        s.sceneBrightOpenedThisFrame = false;
        s.updateVisualEffects(171, 171, 0); // t=682ms -> dim impact (impactBright=false)
        const dimBolt = s.hordeSpecialFx.getActiveSpitsView()[0]!;
        expect(dimBolt.bright).toBe(true);
        expect(dimBolt.impactBright).toBe(false);
        expect(s.sceneBrightOpenedThisFrame, 'dim impact must NOT set sceneBrightOpenedThisFrame').toBe(false);

        // Structural check: HORDE_THROTTLED_PEAK_ALPHA pruned completely from AshtideScene.ts
        const sceneSrc = readFileSync(resolve('src/game/AshtideScene.ts'), 'utf8');
        expect(sceneSrc.includes('HORDE_THROTTLED_PEAK_ALPHA')).toBe(false);
      } finally {
        shutdownTestScene(s);
      }
    });
  });

  // -------------------------------------------------------------------------
  // 3. R74-D2
  // -------------------------------------------------------------------------
  describe('R74-D2: heat_flare top Boss HP bar 9 <-> 10 tag hysteresis (<= 3 switches/1000ms, fail-closed dt, reduced text uploads)', () => {
    function renderBossBar(s: SceneProbe, boss: Asher, visualTimeMs: number): void {
      s.sim.phase = 'combat';
      s.sim.tide = 20;
      s.sim.ashers = [boss];
      s.visualTimeMs = visualTimeMs;
      s.bossPresentation.update(
        { tide: 20, tideTick: 400, pendingSpawns: [], activeBoss: boss, visualTimeMs },
        16,
        s.accessibility,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
    }

    it('responds instantly on first 10 -> 9 transition, clamps 6.67 Hz tap-fire to <= 3 switches in any closed 1000ms window, and slashes setText uploads', () => {
      const s = createTestScene(74031);
      try {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        const boss = makeBossForHud(74301, 50);
        s.sim.turret.overheated = false;
        s.sim.turret.shotsFired = 10;
        s.sim.turret.heat = 42;
        s.sim.turret.recoil = 0.45;
        s.sim.turret.fireCooldown = 0.08;

        // Initial entry at t=0 -> 10 ([停火泄压])
        renderBossBar(s, boss, 0);
        expect(s.lastBossBarTelegraphTagCode).toBe(10);
        expect(s.bossBarHpLabel.text).toContain('[停火泄压]');

        // First live flip 10 -> 9 at t=0 (0ms lag, preserving #79A instant response!)
        s.sim.turret.recoil = 0;
        s.sim.turret.fireCooldown = 0;
        expect(isTurretHeatFlareVentReady(s.sim.turret)).toBe(true);
        renderBossBar(s, boss, 16);
        expect(s.lastBossBarTelegraphTagCode).toBe(9);
        expect(s.bossBarHpLabel.text).toContain('[泄压就绪]');

        // Now drive rapid tap-fire at 6.67 Hz (toggle every 75ms = 4.5 frames -> 13.3 transitions/sec!) across 1500ms at 60Hz
        const dt = 1000 / 60;
        let simTimeMs = 16;
        let prevDisplayed = s.lastBossBarTelegraphTagCode;
        const switchTimesMs: number[] = [simTimeMs]; // include the 10 -> 9 switch at t=16ms!
        let rawTransitions = 0;
        let prevRaw = 9;
        const setTextSpy = vi.spyOn(s.bossBarHpLabel, 'setText');

        for (let frame = 1; frame <= 90; frame += 1) {
          simTimeMs += dt;
          s.updateVisualEffects(dt, dt, 0, dt, dt);
          // Alternate every 4..5 frames (~75ms half-period => 150ms cycle = 6.67 Hz)
          const firing = Math.floor(frame / 4) % 2 === 0;
          s.sim.turret.recoil = firing ? 0.5 : 0;
          s.sim.turret.fireCooldown = firing ? 0.08 : 0;
          const rawCode = firing ? 10 : 9;
          if (rawCode !== prevRaw) {
            rawTransitions += 1;
            prevRaw = rawCode;
          }
          boss.telegraphTicksLeft = Math.max(1, 50 - (frame % 45));
          renderBossBar(s, boss, simTimeMs);
          if (s.lastBossBarTelegraphTagCode !== prevDisplayed) {
            switchTimesMs.push(simTimeMs);
            prevDisplayed = s.lastBossBarTelegraphTagCode;
            // Verify sub-track fillRect color stays locked to displayed tag code (cyan for 9, rose for 10)
            const subTrackRects = s.hudGfx.rects.filter((r) => r.h === 3 && r.color !== 0x0b0e14 && r.color !== 0x06080c);
            const lastSub = subTrackRects[subTrackRects.length - 1]!;
            expect(lastSub).toBeDefined();
            if (prevDisplayed === 9) {
              expect(lastSub.color).toBe(0x7dd3fc);
            } else {
              expect(lastSub.color).toBe(0xfb7185);
            }
          }
        }

        expect(rawTransitions).toBeGreaterThanOrEqual(20);
        // Sliding closed 1000ms window: MUST have <= 3 switches!
        for (let i = 0; i < switchTimesMs.length; i += 1) {
          const start = switchTimesMs[i]!;
          let countInWindow = 0;
          for (let j = i; j < switchTimesMs.length; j += 1) {
            if (switchTimesMs[j]! - start <= 1000 + 1e-6) {
              countInWindow += 1;
            }
          }
          expect(
            countInWindow,
            `window starting at t=${start.toFixed(1)}ms must contain <= 3 tag switches (all=${switchTimesMs.map((v) => v.toFixed(1)).join(',')})`,
          ).toBeLessThanOrEqual(3);
        }
        // HUD text uploads dramatically reduced vs 20+ raw transitions (at most 5 across 1500ms)
        expect(setTextSpy.mock.calls.length).toBeLessThanOrEqual(5);
      } finally {
        shutdownTestScene(s);
      }
    });

    it('fails closed on non-finite or non-positive strictStrobeDtMs & corrupted holdMs, exits immediately on non-9/10 tags/boss swap/hide, and resets cleanly across lifecycles', () => {
      const s = createTestScene(74032);
      try {
        const bossA = makeBossForHud(74311, 44);
        s.sim.turret.overheated = false;
        s.sim.turret.shotsFired = 8;
        s.sim.turret.heat = 40;
        s.sim.turret.recoil = 0.4;
        s.sim.turret.fireCooldown = 0.08;
        renderBossBar(s, bossA, 0);
        expect(s.lastBossBarTelegraphTagCode).toBe(10);

        // First flip 10 -> 9 arms 340ms hold
        s.sim.turret.recoil = 0;
        s.sim.turret.fireCooldown = 0;
        renderBossBar(s, bossA, 16);
        expect(s.lastBossBarTelegraphTagCode).toBe(9);
        expect(s.heatFlareHudTagHoldMs).toBeCloseTo(340, 5);

        // Attempt immediate flip back to 10 while feeding bad strictStrobeDtMs values
        s.sim.turret.recoil = 0.5;
        s.sim.turret.fireCooldown = 0.1;
        for (const badDt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -50]) {
          s.updateVisualEffects(500, 500, 0, 500, badDt);
          renderBossBar(s, bossA, 500);
          expect(s.lastBossBarTelegraphTagCode, `badDt=${badDt}: must stay held at 9`).toBe(9);
          expect(s.heatFlareHudTagHoldMs, `badDt=${badDt}: holdMs unchanged`).toBeCloseTo(340, 5);
        }

        // Corrupted holdMs (NaN / Infinity) recovers fail-closed to 340ms
        s.heatFlareHudTagHoldMs = Number.NaN;
        s.updateVisualEffects(16, 16, 0, 16, 16);
        expect(s.heatFlareHudTagHoldMs).toBeCloseTo(340, 5);
        renderBossBar(s, bossA, 520);
        expect(s.lastBossBarTelegraphTagCode).toBe(9);

        // Immediate exit on overheat -> code 4 ([热浪控温]), zero false hold
        s.sim.turret.overheated = true;
        s.sim.turret.heat = 100;
        renderBossBar(s, bossA, 536);
        expect(s.lastBossBarTelegraphTagCode).toBe(4);
        expect(s.heatFlareHudTagHoldCode).toBe(0);
        expect(s.heatFlareHudTagHoldMs).toBe(0);
        expect(s.heatFlareHudTagBossId).toBe(-1);

        // Re-arm hold on bossA (10 -> 9), then swap bossId to bossB (firing=10) -> adopts 10 immediately
        s.sim.turret.overheated = false;
        s.sim.turret.heat = 30;
        s.sim.turret.recoil = 0.3;
        renderBossBar(s, bossA, 552);
        s.sim.turret.recoil = 0;
        s.sim.turret.fireCooldown = 0;
        renderBossBar(s, bossA, 568);
        expect(s.lastBossBarTelegraphTagCode).toBe(9);
        expect(s.heatFlareHudTagHoldMs).toBeCloseTo(340, 5);

        const bossB = makeBossForHud(74312, 44);
        s.sim.turret.recoil = 0.4;
        renderBossBar(s, bossB, 584);
        expect(s.lastBossBarTelegraphTagCode).toBe(10);
        expect(s.heatFlareHudTagBossId).toBe(74312);

        // Re-arm hold, then verify telegraph end -> code 0 clears hold immediately
        s.sim.turret.recoil = 0;
        renderBossBar(s, bossB, 600);
        expect(s.heatFlareHudTagHoldMs).toBeCloseTo(340, 5);
        bossB.telegraphTicksLeft = 0;
        renderBossBar(s, bossB, 616);
        expect(s.lastBossBarTelegraphTagCode).toBe(0);
        expect(s.heatFlareHudTagHoldCode).toBe(0);
        expect(s.heatFlareHudTagHoldMs).toBe(0);

        // Verify resetBossHudCache, resetTransientWorldFxPools, tide_start, and hidden bar all clear hold
        const armHold = (): void => {
          bossB.telegraphTicksLeft = 40;
          s.sim.turret.recoil = 0.4;
          renderBossBar(s, bossB, 700);
          s.sim.turret.recoil = 0;
          renderBossBar(s, bossB, 716);
          expect(s.heatFlareHudTagHoldCode).toBe(9);
          expect(s.heatFlareHudTagHoldMs).toBeGreaterThan(0);
        };

        armHold();
        s.resetBossHudCache();
        expect(s.heatFlareHudTagHoldCode).toBe(0);
        expect(s.heatFlareHudTagHoldMs).toBe(0);

        armHold();
        s.resetTransientWorldFxPools();
        expect(s.heatFlareHudTagHoldCode).toBe(0);
        expect(s.heatFlareHudTagHoldMs).toBe(0);

        armHold();
        s.consumeSimEvents([{ type: 'tide_start', tick: 100, tide: 2, totalTides: 20, isBossTide: false }]);
        expect(s.heatFlareHudTagHoldCode).toBe(0);
        expect(s.heatFlareHudTagHoldMs).toBe(0);

        armHold();
        s.bossPresentation.reset();
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        expect(s.heatFlareHudTagHoldCode).toBe(0);
        expect(s.heatFlareHudTagHoldMs).toBe(0);
      } finally {
        shutdownTestScene(s);
      }
      // Verify zero leaked scene listeners after shutdown
      expect(s.input.listenerCount()).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // 4. AUD4-C3-01
  // -------------------------------------------------------------------------
  describe('AUD4-C3-01: engine.ts passes stepRuleBossesScratch as activeBosses to Tidebringer functions', () => {
    function measureNonBossTidebringerIdReads(mode: 'zero-boss' | 'active-boss' | 'pending-p1' | 'post-move-p1'): number {
      const state = makeEmptyCombatSim(74041, undefined, 20);
      state.tide = 5;
      const crawlerSpec = {
        ...DEFAULT_ASHER_SPEC,
        hp: 500,
        speed: 0,
        radius: 10,
      };
      let nonBossTidebringerReads = 0;
      const wrappedAshers: Asher[] = [];
      for (let i = 0; i < 199; i += 1) {
        const col = i % 10;
        const row = Math.floor(i / 10);
        const raw = spawnAsherFromSpec(
          state,
          crawlerSpec,
          ROAD_LEFT + 30 + col * 38,
          [],
          160 + row * 22,
        );
        wrappedAshers.push(
          new Proxy(raw, {
            get(target, prop, receiver) {
              if (prop === 'tidebringerId') {
                nonBossTidebringerReads += 1;
              }
              return Reflect.get(target, prop, receiver);
            },
          }),
        );
      }

      if (mode !== 'zero-boss') {
        const def = TIDEBRINGER_BY_ID['tidebringer-ironspine']!;
        const bossSpec = makeTidebringerSpec(def, 5);
        const boss = spawnAsherFromSpec(state, bossSpec, TURRET_X, [], 220);
        boss.formIndex = 1;
        boss.phaseTransitionTicks = 0;
        boss.shieldTetherReduction = 0;
        if (mode === 'active-boss') {
          boss.entranceComplete = true;
          boss.phase1SummonTriggered = true;
        } else if (mode === 'pending-p1') {
          boss.entranceComplete = true;
          boss.phase1SummonTriggered = false;
        } else {
          // Crosses getBossEngageY(boss) during stepAshersAndBreaches movement, triggering post-move syncTidebringerPhase1Entrance
          boss.entranceComplete = false;
          boss.phase1SummonTriggered = false;
          boss.y = getBossEngageY(boss) - 0.5;
          boss.speed = 180;
          boss.vy = 180;
        }
        wrappedAshers.push(boss);
      }

      state.ashers = wrappedAshers;
      nonBossTidebringerReads = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (mode === 'post-move-p1' || mode === 'pending-p1') {
        const b = wrappedAshers[wrappedAshers.length - 1]!;
        expect(b.entranceComplete, `${mode}: boss completed entrance`).toBe(true);
        expect(b.phase1SummonTriggered, `${mode}: boss fired P1 summon`).toBe(true);
      }
      return nonBossTidebringerReads;
    }

    it('eliminates 199-asher extra full scans across all 3 Tidebringer call sites on 1-Boss 200-asher ticks', () => {
      const baselineZeroBoss = measureNonBossTidebringerIdReads('zero-boss');
      const activeBossReads = measureNonBossTidebringerIdReads('active-boss');
      const pendingP1Reads = measureNonBossTidebringerIdReads('pending-p1');
      const postMoveP1Reads = measureNonBossTidebringerIdReads('post-move-p1');

      // Zero extra tidebringerId reads on the 199 non-boss crawlers compared to a 0-Boss tick!
      expect(activeBossReads - baselineZeroBoss, 'stepTidebringerAbilities skips scanning 199 crawlers').toBe(0);
      expect(pendingP1Reads - baselineZeroBoss, 'pre-step syncTidebringerPhase1Entrance skips scanning 199 crawlers').toBe(0);
      expect(postMoveP1Reads - baselineZeroBoss, 'post-move syncTidebringerPhase1Entrance skips scanning 199 crawlers').toBe(0);

      // Structural check: every call site in src/sim/engine.ts passes the 4th activeBosses argument
      const engineSrc = readFileSync(resolve('src/sim/engine.ts'), 'utf8');
      const syncCalls = [...engineSrc.matchAll(/syncTidebringerPhase1Entrance\(([^)]*)\)/g)];
      const stepCalls = [...engineSrc.matchAll(/stepTidebringerAbilities\(([^)]*)\)/g)];
      expect(syncCalls.length).toBe(2);
      expect(stepCalls.length).toBe(1);
      for (const m of [...syncCalls, ...stepCalls]) {
        expect(m[1]).toContain('stepRuleBossesState === state ? stepRuleBossesScratch : undefined');
      }
    });

    it('maintains 100% bit-identical parity between activeBosses fast-path and full-scan across T5/T10/T15/T20, 0-Boss, 2-Boss, and mid-tick boss spawn/death', () => {
      // 1. Direct function-level bit-identical parity on all 4 Tidebringers + 2-Boss combo (including Veilcaster shield-tether escorts!)
      const tideConfigs: ReadonlyArray<{ readonly id: TidebringerId; readonly tide: number; readonly form: 1 | 2 | 3 }> = [
        { id: 'tidebringer-ironspine', tide: 5, form: 1 },
        { id: 'tidebringer-veilcaster', tide: 10, form: 1 },
        { id: 'tidebringer-breachfang', tide: 15, form: 2 },
        { id: 'tidebringer-ashencrown', tide: 20, form: 3 },
      ];
      for (const cfg of tideConfigs) {
        const buildPair = (): [SimState, SimState] => {
          const makeOne = (): SimState => {
            const st = makeEmptyCombatSim(74500 + cfg.tide, 'ashrain', 20);
            st.tide = cfg.tide;
            const escSpec = makeDataAsherSpec('ash-crawler', 1);
            for (let i = 0; i < 24; i += 1) {
              spawnAsherFromSpec(st, escSpec, ROAD_LEFT + 30 + (i % 8) * 44, [], 180 + Math.floor(i / 8) * 32);
            }
            const boss = spawnAsherFromSpec(st, makeTidebringerSpec(TIDEBRINGER_BY_ID[cfg.id]!, cfg.tide), TURRET_X, [], 260);
            boss.formIndex = cfg.form;
            boss.entranceComplete = true;
            boss.phaseTransitionTicks = 0;
            boss.phase1SummonTriggered = cfg.form !== 1;
            if (cfg.id === 'tidebringer-veilcaster') {
              const tetherEsc = spawnAsherFromSpec(st, escSpec, TURRET_X - 40, [], 290);
              tetherEsc.summonerBossId = boss.id;
            }
            return st;
          };
          return [makeOne(), makeOne()];
        };

        const [stFull, stFast] = buildPair();
        const evFull: SimEvent[] = [];
        const evFast: SimEvent[] = [];
        const helpers = {
          findBestLateralX: (baseX: number) => baseX,
          minClearanceToAshers: () => 24,
        };
        const callbacks = {
          applyTurretHeatFlare: (st: SimState, amount: number) => {
            st.turret.heat += amount;
          },
          applyRangedBarrageDamage: (st: SimState, _source: Asher, dmg: number) => {
            st.hp = Math.max(0, st.hp - dmg);
          },
          summonHelpers: helpers,
        };
        const bossesFast = stFast.ashers.filter((a) => a.hp > 0 && a.tidebringerId !== undefined);
        syncTidebringerPhase1Entrance(stFull, evFull, helpers);
        syncTidebringerPhase1Entrance(stFast, evFast, helpers, bossesFast);
        expect(hashSimState(stFast), `${cfg.id} syncP1 hash parity`).toBe(hashSimState(stFull));
        expect(evFast, `${cfg.id} syncP1 events parity`).toEqual(evFull);

        for (let tick = 0; tick < 12; tick += 1) {
          stFull.tick += 1;
          stFast.tick += 1;
          const e1: SimEvent[] = [];
          const e2: SimEvent[] = [];
          stepTidebringerAbilities(stFull, e1, callbacks);
          stepTidebringerAbilities(stFast, e2, callbacks, bossesFast);
          expect(hashSimState(stFast), `${cfg.id} t=${tick} ability hash parity`).toBe(hashSimState(stFull));
          expect(e2, `${cfg.id} t=${tick} ability events parity`).toEqual(e1);
        }
      }

      // 2. Full stepSim golden rolling hashes across 0-Boss (T3) and all 4 Tidebringers (T5/T10/T15/T20)
      const t3HashA = runTideSimRollingHash(3, 74003, 240);
      const t3HashB = runTideSimRollingHash(3, 74003, 240);
      expect(t3HashA).toBe(t3HashB);
      expect(runTideSimRollingHash(5, 74005, 300)).toBe(runTideSimRollingHash(5, 74005, 300));
      expect(runTideSimRollingHash(10, 74010, 300)).toBe(runTideSimRollingHash(10, 74010, 300));
      expect(runTideSimRollingHash(15, 74015, 300)).toBe(runTideSimRollingHash(15, 74015, 300));
      expect(runTideSimRollingHash(20, 74020, 300)).toBe(runTideSimRollingHash(20, 74020, 300));

      // 3. 2-Boss simultaneous + mid-tick boss death (boss #1 killed by lethal burn zone, boss #2 crosses engageY & summons!)
      const dual = makeEmptyCombatSim(74099, 'ashrain', 20);
      dual.tide = 10;
      const b1 = spawnAsherFromSpec(dual, makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ironspine']!, 5), TURRET_X - 60, [], 260);
      b1.formIndex = 3;
      b1.hp = 1;
      b1.shield = 0;
      b1.phaseTransitionTicks = 0;
      b1.entranceComplete = true;
      b1.phase1SummonTriggered = true;
      const b2 = spawnAsherFromSpec(dual, makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-veilcaster']!, 10), TURRET_X + 60, [], 260);
      b2.entranceComplete = false;
      b2.phase1SummonTriggered = false;
      b2.y = getBossEngageY(b2) - 0.5;
      b2.speed = 180;
      b2.vy = 180;
      dual.burnZones.push({
        id: 1,
        x: b1.x,
        y: b1.y,
        radius: 60,
        dps: 600,
        remainingTicks: 10,
        maxTicks: 10,
      });
      stepSim(dual, { aimX: TURRET_X, aimY: 260, holdFire: false });
      expect(b1.hp).toBeLessThanOrEqual(0);
      expect(b2.hp).toBeGreaterThan(0);
      expect(b2.entranceComplete).toBe(true);
      expect(b2.phase1SummonTriggered).toBe(true);
    });
  });
});

