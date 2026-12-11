import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASHLING_ELITE_AFFIX_BY_ID } from '../src/data/ashlingsExpansion.ts';
import {
  ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS,
  ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS,
  SCORCH_WAKE_NEAR_ZONE_CORE_FLASH_HEX,
  SCORCH_WAKE_NEAR_ZONE_CORE_STEADY_HEX,
  SCORCH_WAKE_NEAR_ZONE_FLASH_HEX,
  SCORCH_WAKE_NEAR_ZONE_PULSE_HZ,
  SCORCH_WAKE_NEAR_ZONE_STEADY_HEX,
  type AshlingAuraCollapsePool,
  type AshlingShieldShatterPool,
} from '../src/render/ashlingVisuals.ts';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import type {
  RenderEnemySnapshot,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import type { DamageNumberPool } from '../src/render/damageNumbers.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  HORDE_BRIGHT_COOLDOWN_MS,
  type HordeSpecialFxController,
} from '../src/render/hordeSpecialFx.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  type PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';
import {
  ROAD_LEFT,
  TURRET_X,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Headless Phaser Scene Harness (R68-P1-1)
// ---------------------------------------------------------------------------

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

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(): this { return this; }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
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

  return { MockSceneBase };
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

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  muzzleFlash: { remainingMs: number; bright: boolean };
  muzzleFlashBrightCooldownMs: number;
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  chainSweepBrightCooldownMs: number;
  expansionBrightCooldownMs: number;
  externalExpansionBrightLockMs: number;
  expansionBrightOwnerMask: number;
  vacuumLaneBrightCooldownMs: number;
  arcChainBrightCooldownMs: number;
  bankshotBrightCooldownMs: number;
  overkillBrightCooldownMs: number;
  emberBurstBrightCooldownMs: number;
  fuelAirBrightCooldownMs: number;
  quenchConeBrightCooldownMs: number;
  bulwarkSlamBrightCooldownMs: number;
  batch2bBrightCooldownMs: number;
  furnaceBlastBrightCooldownMs: number;
  resonanceCraterBrightCooldownMs: number;
  capacitorStrikeBrightCooldownMs: number;
  slagMineBlastBrightCooldownMs: number;
  terminalExecutionBrightCooldownMs: number;
  cinderletDetonateBrightCooldownMs: number;
  trenchSpikeBrightCooldownMs: number;
  slagContagionBrightCooldownMs: number;
  shredResonanceBrightCooldownMs: number;
  emergencyBulkheadBrightCooldownMs: number;
  aegisDischargeBrightCooldownMs: number;
  bossFlankCueBrightCooldownMs: number;
  bossLawSweepBrightCooldownMs: number;
  coolantBackwashSweepBrightCooldownMs: number;
  overheatUnlockBrightCooldownMs: number;
  aegisDeflectedBoltBrightCooldownMs: number;
  breachFlashCooldownMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  redlineEnterCooldownMs: number;
  chamberReadyAudioCooldownMs: number;
  reticleChamberBackingCooldownMs: number;
  reticleCounterplayBreakMs: number;
  reticleCounterplayBreakKind: number;
  reticleCounterplayBreakVisualActive: boolean;
  reticleCounterplayBreakCooldownMs: number;
  reticleThermalVisualBrinkCooldownMs: number;
  sceneBrightOpenedThisFrame: boolean;
  frameDamageNumberStrobeDtMs: number;
  endCooldownMs: number;
  settlementRollMs: number;
  breachFlashMs: number;
  bannerTimerMs: number;
  a11yToastMs: number;
  hitstopController: {
    trigger: (kind: 'normal' | 'armored' | 'crit' | 'kill', customMs?: number) => void;
    reset: () => void;
    isFrozen: boolean;
  };
  hordeSpecialFx: HordeSpecialFxController;
  ashlingShatterPool: AshlingShieldShatterPool;
  ashlingAuraCollapsePool: AshlingAuraCollapsePool;
  damageNumberPool: DamageNumberPool;
  damageNumberRenderer: PhaserDamageNumberRenderer;
  keysByCode: Map<number, { emit: (ev: string, ...args: unknown[]) => void }>;
  events: { emit: (ev: string) => void };
  input: { listenerCount: () => number };
  create: () => void;
  update: (time: number, delta: number) => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  resetTransientWorldFxPools: (preserveCooldown?: boolean) => void;
  resetExpansionFxPools: (preserveCooldown?: boolean) => void;
  resetReticleChamberState: (preserveVisualCooldown?: boolean, preserveAudioCooldown?: boolean) => void;
  resetReticleCounterplayBreakState: (preserveCooldown?: boolean) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  renderWorld: (alpha: number) => void;
  acquireExpansionBright: (poolCooldownMs: number, tick: number, ownerBit: number) => boolean;
  spawnAegisDeflectedBolt: (sx: number, sy: number, tx: number, ty: number) => boolean;
  aegisDeflectedBolts: Array<{ active: boolean; bright: boolean; elapsedMs: number }>;
}

const activeScenes: SceneProbe[] = [];

function mountScene(seed = 68001): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.create();
  try {
    scene.startNewRun(seed);
    scene.sim.phase = 'combat';
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  } catch (err) {
    try {
      scene.events.emit('shutdown');
    } catch {
      // isolate teardown
    }
    throw err;
  }
  activeScenes.push(scene);
  return scene;
}

function shutdownScene(scene: SceneProbe): void {
  const idx = activeScenes.indexOf(scene);
  if (idx !== -1) {
    activeScenes.splice(idx, 1);
  }
  scene.events.emit('shutdown');
}

function fireShotEvent(tick: number): SimEvent {
  return {
    type: 'fire',
    tick,
    weaponId: 'ashrain',
    muzzleX: TURRET_X,
    muzzleY: 820,
    angle: -Math.PI / 2,
    heatRatio: 0.25,
    inRedline: false,
    delivery: 'rapid_stream',
  };
}

function maxCountInClosed1000msWindow(timesMs: readonly number[]): number {
  let maxCount = 0;
  for (let i = 0; i < timesMs.length; i += 1) {
    const start = timesMs[i]!;
    let count = 0;
    for (let j = i; j < timesMs.length; j += 1) {
      if (timesMs[j]! - start <= 1000 + 1e-6) {
        count += 1;
      }
    }
    if (count > maxCount) {
      maxCount = count;
    }
  }
  return maxCount;
}

function armAllSceneBrightCooldowns(s: SceneProbe, valueMs: number): void {
  s.muzzleFlashBrightCooldownMs = valueMs;
  s.hitImpactRingBrightCooldownMs = valueMs;
  s.sparkBrightCooldownMs = valueMs;
  s.chainSweepBrightCooldownMs = valueMs;
  s.expansionBrightCooldownMs = valueMs;
  s.externalExpansionBrightLockMs = valueMs;
  s.expansionBrightOwnerMask = 1; // EXPANSION_OWNER_ARC_CHAIN
  s.vacuumLaneBrightCooldownMs = valueMs;
  s.arcChainBrightCooldownMs = valueMs;
  s.bankshotBrightCooldownMs = valueMs;
  s.overkillBrightCooldownMs = valueMs;
  s.emberBurstBrightCooldownMs = valueMs;
  s.fuelAirBrightCooldownMs = valueMs;
  s.quenchConeBrightCooldownMs = valueMs;
  s.bulwarkSlamBrightCooldownMs = valueMs;
  s.batch2bBrightCooldownMs = valueMs;
  s.furnaceBlastBrightCooldownMs = valueMs;
  s.resonanceCraterBrightCooldownMs = valueMs;
  s.capacitorStrikeBrightCooldownMs = valueMs;
  s.slagMineBlastBrightCooldownMs = valueMs;
  s.terminalExecutionBrightCooldownMs = valueMs;
  s.cinderletDetonateBrightCooldownMs = valueMs;
  s.trenchSpikeBrightCooldownMs = valueMs;
  s.slagContagionBrightCooldownMs = valueMs;
  s.shredResonanceBrightCooldownMs = valueMs;
  s.emergencyBulkheadBrightCooldownMs = valueMs;
  s.aegisDischargeBrightCooldownMs = valueMs;
  s.bossFlankCueBrightCooldownMs = valueMs;
  s.bossLawSweepBrightCooldownMs = valueMs;
  s.coolantBackwashSweepBrightCooldownMs = valueMs;
  s.overheatUnlockBrightCooldownMs = valueMs;
  s.aegisDeflectedBoltBrightCooldownMs = valueMs;
  s.breachFlashCooldownMs = valueMs;
  s.redlineEnterCooldownMs = valueMs;
  s.reticleChamberBackingCooldownMs = valueMs;
  s.reticleCounterplayBreakCooldownMs = valueMs;
  s.reticleThermalVisualBrinkCooldownMs = valueMs;
  s.hordeSpecialFx.notifyExternalBrightBurst(valueMs);
  s.ashlingShatterPool.notifyExternalBrightBurst(valueMs);
  s.ashlingAuraCollapsePool.notifyExternalBrightBurst(valueMs);
  s.damageNumberRenderer.notifyExternalBrightBurst(valueMs);
}

function snapshotSceneBrightCooldowns(s: SceneProbe): Record<string, number> {
  return {
    muzzleFlashBrightCooldownMs: s.muzzleFlashBrightCooldownMs,
    hitImpactRingBrightCooldownMs: s.hitImpactRingBrightCooldownMs,
    sparkBrightCooldownMs: s.sparkBrightCooldownMs,
    chainSweepBrightCooldownMs: s.chainSweepBrightCooldownMs,
    expansionBrightCooldownMs: s.expansionBrightCooldownMs,
    externalExpansionBrightLockMs: s.externalExpansionBrightLockMs,
    vacuumLaneBrightCooldownMs: s.vacuumLaneBrightCooldownMs,
    arcChainBrightCooldownMs: s.arcChainBrightCooldownMs,
    bankshotBrightCooldownMs: s.bankshotBrightCooldownMs,
    overkillBrightCooldownMs: s.overkillBrightCooldownMs,
    emberBurstBrightCooldownMs: s.emberBurstBrightCooldownMs,
    fuelAirBrightCooldownMs: s.fuelAirBrightCooldownMs,
    quenchConeBrightCooldownMs: s.quenchConeBrightCooldownMs,
    bulwarkSlamBrightCooldownMs: s.bulwarkSlamBrightCooldownMs,
    batch2bBrightCooldownMs: s.batch2bBrightCooldownMs,
    furnaceBlastBrightCooldownMs: s.furnaceBlastBrightCooldownMs,
    resonanceCraterBrightCooldownMs: s.resonanceCraterBrightCooldownMs,
    capacitorStrikeBrightCooldownMs: s.capacitorStrikeBrightCooldownMs,
    slagMineBlastBrightCooldownMs: s.slagMineBlastBrightCooldownMs,
    terminalExecutionBrightCooldownMs: s.terminalExecutionBrightCooldownMs,
    cinderletDetonateBrightCooldownMs: s.cinderletDetonateBrightCooldownMs,
    trenchSpikeBrightCooldownMs: s.trenchSpikeBrightCooldownMs,
    slagContagionBrightCooldownMs: s.slagContagionBrightCooldownMs,
    shredResonanceBrightCooldownMs: s.shredResonanceBrightCooldownMs,
    emergencyBulkheadBrightCooldownMs: s.emergencyBulkheadBrightCooldownMs,
    aegisDischargeBrightCooldownMs: s.aegisDischargeBrightCooldownMs,
    bossFlankCueBrightCooldownMs: s.bossFlankCueBrightCooldownMs,
    bossLawSweepBrightCooldownMs: s.bossLawSweepBrightCooldownMs,
    coolantBackwashSweepBrightCooldownMs: s.coolantBackwashSweepBrightCooldownMs,
    overheatUnlockBrightCooldownMs: s.overheatUnlockBrightCooldownMs,
    aegisDeflectedBoltBrightCooldownMs: s.aegisDeflectedBoltBrightCooldownMs,
    breachFlashCooldownMs: s.breachFlashCooldownMs,
    redlineEnterCooldownMs: s.redlineEnterCooldownMs,
    reticleChamberBackingCooldownMs: s.reticleChamberBackingCooldownMs,
    reticleCounterplayBreakCooldownMs: s.reticleCounterplayBreakCooldownMs,
    reticleThermalVisualBrinkCooldownMs: s.reticleThermalVisualBrinkCooldownMs,
  };
}

// ---------------------------------------------------------------------------
// Canvas2D Spy & sRGB Contrast Helpers (AUD5-C2-02)
// ---------------------------------------------------------------------------

type Point2D = readonly [number, number];
type RgbTuple = readonly [number, number, number];

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect' | 'fillText';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly points: readonly Point2D[];
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
} {
  const ops: SpyOp[] = [];
  let seq = 0;
  let nanCalls = 0;

  interface State {
    fillStyle: string;
    strokeStyle: string;
    globalAlpha: number;
    lineWidth: number;
    tx: number;
    ty: number;
    rot: number;
  }

  let st: State = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    tx: 0,
    ty: 0,
    rot: 0,
  };
  const stack: State[] = [];
  let curPts: Point2D[] = [];

  const checkFinite = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        nanCalls += 1;
      }
    }
  };

  const stub = {
    get fillStyle() { return st.fillStyle; },
    set fillStyle(v: string) { st.fillStyle = String(v); },
    get strokeStyle() { return st.strokeStyle; },
    set strokeStyle(v: string) { st.strokeStyle = String(v); },
    get globalAlpha() { return st.globalAlpha; },
    set globalAlpha(v: number) { checkFinite(v); st.globalAlpha = v; },
    get lineWidth() { return st.lineWidth; },
    set lineWidth(v: number) { checkFinite(v); st.lineWidth = v; },
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save(): void { stack.push({ ...st }); },
    restore(): void {
      const prev = stack.pop();
      if (prev) st = prev;
    },
    translate(x: number, y: number): void {
      checkFinite(x, y);
      st.tx += x;
      st.ty += y;
    },
    rotate(a: number): void {
      checkFinite(a);
      st.rot += a;
    },
    scale(x: number, y: number): void { checkFinite(x, y); },
    setLineDash(): void {},
    clearRect(x: number, y: number, w: number, h: number): void { checkFinite(x, y, w, h); },
    beginPath(): void { curPts = []; },
    closePath(): void {},
    moveTo(x: number, y: number): void { checkFinite(x, y); curPts.push([x, y]); },
    lineTo(x: number, y: number): void { checkFinite(x, y); curPts.push([x, y]); },
    arc(x: number, y: number, r: number, sa: number, ea: number): void { checkFinite(x, y, r, sa, ea); },
    ellipse(x: number, y: number, rx: number, ry: number, rot: number, sa: number, ea: number): void {
      checkFinite(x, y, rx, ry, rot, sa, ea);
    },
    rect(x: number, y: number, w: number, h: number): void { checkFinite(x, y, w, h); },
    roundRect(x: number, y: number, w: number, h: number): void { checkFinite(x, y, w, h); },
    createLinearGradient(): { addColorStop: () => void } { return { addColorStop: () => {} }; },
    createRadialGradient(): { addColorStop: () => void } { return { addColorStop: () => {} }; },
    measureText(t: string): { width: number } { return { width: t.length * 7 }; },
    fill(): void {
      ops.push({
        order: seq++,
        op: 'fill',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: curPts.slice(),
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    stroke(): void {
      ops.push({
        order: seq++,
        op: 'stroke',
        color: st.strokeStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: curPts.slice(),
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      ops.push({
        order: seq++,
        op: 'fillRect',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [[x, y], [x + w, y + h]],
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    strokeRect(x: number, y: number, w: number, h: number): void { checkFinite(x, y, w, h); },
    fillText(_t: string, x: number, y: number): void { checkFinite(x, y); },
    strokeText(_t: string, x: number, y: number): void { checkFinite(x, y); },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
  };
}

function makeCanvasSnapshot(
  elapsedMs: number,
  enemies: readonly RenderEnemySnapshot[],
): RenderWorldSnapshot {
  return {
    tick: Math.max(1, Math.round(elapsedMs / 16.67)),
    elapsedMs,
    width: 1280,
    height: 720,
    road: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    phase: 'combat',
    tide: 14,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 20,
    turret: {
      x: 640,
      y: 650,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 25,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies,
    projectiles: [],
  };
}

function makeCanvasEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'e-scorch-near',
    kind: 'crawler',
    species: 'kiln-ram',
    x: 640,
    y: 600,
    vx: 0,
    vy: 50,
    radius: 18,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    hardness: 0.2,
    ...overrides,
  };
}

function renderCanvasEnemy(
  enemy: RenderEnemySnapshot,
  flashEnabled: boolean,
  flashIntensity: number,
  elapsedMs: number,
): { readonly ops: readonly SpyOp[]; readonly saveDepth: number; readonly nanCalls: number } {
  const spy = createCanvasSpy();
  const pipe = new FeedbackPipeline({
    seed: 6802,
    accessibility: {
      flashEnabled,
      flashIntensity,
      shakeEnabled: false,
      shakeIntensity: 0,
    },
    roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
  });
  new CanvasRenderer().render(spy.ctx, makeCanvasSnapshot(elapsedMs, [enemy]), pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
    dtMs: 16,
  });
  const enemyOps = spy.ops.filter(
    (op) => Math.abs(op.tx - enemy.x) < 1e-3 && Math.abs(op.ty - enemy.y) < 1e-3,
  );
  return { ops: enemyOps, saveDepth: spy.getSaveDepth(), nanCalls: spy.getNanCalls() };
}

function parseHexCss(css: string): number {
  const normalized = css.trim().replace(/^#/, '');
  return Number.parseInt(normalized, 16) >>> 0;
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

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function contrastRatio(a: RgbTuple, b: RgbTuple): number {
  const la = rgbLum(a);
  const lb = rgbLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function isCenterDiamondOp(op: SpyOp, r: number): boolean {
  if (op.op !== 'fill' || Math.abs(op.rot) > 1e-4 || op.points.length !== 4) {
    return false;
  }
  const coreCy = -r * 0.21;
  const cx = (op.points[0]![0] + op.points[1]![0] + op.points[2]![0] + op.points[3]![0]) * 0.25;
  const cy = (op.points[0]![1] + op.points[1]![1] + op.points[2]![1] + op.points[3]![1]) * 0.25;
  return Math.abs(cx) < 1e-3 && Math.abs(cy - coreCy) < 1e-3;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    try {
      sc.events.emit('shutdown');
    } catch {
      // isolate teardown
    }
  }
  vi.restoreAllMocks();
});

// ===========================================================================
// 1. R68-P1-1: Strobe Cooldown Preservation & Wall-Clock Decay
// ===========================================================================

describe('R68-P1-1 [P1 · core]: preserve active strobe bright cooldowns across live transitions & decay on wall-clock', () => {
  it('1A. preserves all scene, expansion, reticle, and sub-controller bright cooldowns across startNewRun, enterUpgradePhase & freezeEndPhaseVisuals (clamping oversized/non-finite safely)', () => {
    const s = mountScene(68101);
    try {
      const transitions: ReadonlyArray<{ readonly name: string; readonly run: () => void }> = [
        { name: 'startNewRun', run: () => s.startNewRun(68102) },
        { name: 'enterUpgradePhase', run: () => s.enterUpgradePhase() },
        { name: 'freezeEndPhaseVisuals(victory)', run: () => s.freezeEndPhaseVisuals('victory') },
        { name: 'freezeEndPhaseVisuals(defeat)', run: () => s.freezeEndPhaseVisuals('defeat') },
      ];

      for (const tr of transitions) {
        s.sim.phase = 'combat';
        armAllSceneBrightCooldowns(s, 213.4);
        tr.run();

        const snap = snapshotSceneBrightCooldowns(s);
        for (const [key, val] of Object.entries(snap)) {
          expect(val, `${tr.name}: ${key} preserved at 213.4ms`).toBeCloseTo(213.4, 4);
        }
        expect(s.expansionBrightOwnerMask, `${tr.name}: preserves active expansionBrightOwnerMask`).toBe(1);
        expect(s.hordeSpecialFx.hasActiveBrightCooldown(), `${tr.name}: preserves hordeSpecialFx cooldown`).toBe(true);
        expect(s.ashlingShatterPool.hasActiveBrightCooldown(), `${tr.name}: preserves ashlingShatterPool cooldown`).toBe(true);
        expect(s.ashlingAuraCollapsePool.hasActiveBrightCooldown(), `${tr.name}: preserves ashlingAuraCollapsePool cooldown`).toBe(true);
        expect(
          s.damageNumberRenderer.globalBrightCooldownRemainingMs,
          `${tr.name}: preserves damageNumberRenderer cooldown`,
        ).toBeCloseTo(213.4, 4);

        // Oversized (> 340) clamps to 340; NaN / negative / Infinity sanitize to 0
        s.sim.phase = 'combat';
        s.muzzleFlashBrightCooldownMs = 9999;
        s.hitImpactRingBrightCooldownMs = Number.NaN;
        s.sparkBrightCooldownMs = -50;
        s.expansionBrightCooldownMs = Number.POSITIVE_INFINITY;
        s.externalExpansionBrightLockMs = 888;
        s.terminalExecutionBrightCooldownMs = 500;
        s.cinderletDetonateBrightCooldownMs = 500;
        s.trenchSpikeBrightCooldownMs = 500;
        s.slagContagionBrightCooldownMs = 500;
        s.shredResonanceBrightCooldownMs = Number.NaN;
        s.emergencyBulkheadBrightCooldownMs = 500;
        s.coolantBackwashSweepBrightCooldownMs = 9999;
        s.breachFlashCooldownMs = 9999;
        s.redlineEnterCooldownMs = 9999;
        s.chamberReadyAudioCooldownMs = 220;
        s.reticleChamberBackingCooldownMs = 9999;
        s.reticleCounterplayBreakMs = 0;
        s.reticleCounterplayBreakKind = 0;
        s.reticleCounterplayBreakVisualActive = false;
        s.reticleCounterplayBreakCooldownMs = 9999;
        s.reticleThermalVisualBrinkCooldownMs = 9999;
        tr.run();
        expect(s.muzzleFlashBrightCooldownMs, `${tr.name}: oversized muzzle clamps to 340`).toBe(340);
        expect(s.hitImpactRingBrightCooldownMs, `${tr.name}: NaN hitImpactRing sanitizes to 0`).toBe(0);
        expect(s.sparkBrightCooldownMs, `${tr.name}: negative spark sanitizes to 0`).toBe(0);
        expect(s.expansionBrightCooldownMs, `${tr.name}: Infinity expansion sanitizes to 0`).toBe(0);
        expect(s.externalExpansionBrightLockMs, `${tr.name}: oversized externalLock clamps to 340`).toBe(340);
        expect(s.terminalExecutionBrightCooldownMs, `${tr.name}: oversized terminal clamps to 340`).toBe(340);
        expect(s.cinderletDetonateBrightCooldownMs, `${tr.name}: oversized cinderlet clamps to 340`).toBe(340);
        expect(s.trenchSpikeBrightCooldownMs, `${tr.name}: oversized trenchSpike clamps to 340`).toBe(340);
        expect(s.slagContagionBrightCooldownMs, `${tr.name}: oversized slagContagion clamps to 340`).toBe(340);
        expect(s.shredResonanceBrightCooldownMs, `${tr.name}: NaN shredResonance sanitizes to 0`).toBe(0);
        expect(s.emergencyBulkheadBrightCooldownMs, `${tr.name}: oversized emergencyBulkhead clamps to 340`).toBe(340);
        expect(s.coolantBackwashSweepBrightCooldownMs, `${tr.name}: oversized coolantBackwash clamps to 340`).toBe(340);
        expect(s.breachFlashCooldownMs, `${tr.name}: oversized breachFlashCooldownMs clamps to 550`).toBe(550);
        expect(s.redlineEnterCooldownMs, `${tr.name}: oversized redlineEnterCooldownMs clamps to 750`).toBe(750);
        expect(s.chamberReadyAudioCooldownMs, `${tr.name}: audio-only chamberReadyAudioCooldownMs zeroed on live transition`).toBe(0);
        expect(s.reticleChamberBackingCooldownMs, `${tr.name}: oversized reticleChamberBacking clamps to 340`).toBe(340);
        expect(s.reticleCounterplayBreakCooldownMs, `${tr.name}: oversized reticleCounterplayBreak clamps to 340`).toBe(340);
        expect(s.reticleThermalVisualBrinkCooldownMs, `${tr.name}: oversized reticleThermalVisualBrink clamps to 340`).toBe(340);
      }

      // Direct resetReticleChamberState(true) & resetReticleCounterplayBreakState(true) oversized 9999 clamp & wasActive floor regression (R68-R2 P1-3)
      s.chamberReadyAudioCooldownMs = 240;
      s.reticleChamberBackingCooldownMs = 9999;
      s.resetReticleChamberState(true);
      expect(s.chamberReadyAudioCooldownMs, 'resetReticleChamberState(true): audio cooldown zeroed').toBe(0);
      expect(s.reticleChamberBackingCooldownMs, 'resetReticleChamberState(true): oversized 9999 clamps to 340').toBe(340);

      s.reticleCounterplayBreakMs = 0;
      s.reticleCounterplayBreakKind = 0;
      s.reticleCounterplayBreakVisualActive = false;
      s.reticleCounterplayBreakCooldownMs = 9999;
      s.resetReticleCounterplayBreakState(true);
      expect(
        s.reticleCounterplayBreakCooldownMs,
        'resetReticleCounterplayBreakState(true) inactive: oversized 9999 clamps to 340',
      ).toBe(340);

      s.reticleCounterplayBreakMs = 180;
      s.reticleCounterplayBreakKind = 2;
      s.reticleCounterplayBreakVisualActive = true;
      s.reticleCounterplayBreakCooldownMs = 9999;
      s.resetReticleCounterplayBreakState(true);
      expect(
        s.reticleCounterplayBreakCooldownMs,
        'resetReticleCounterplayBreakState(true) active: oversized 9999 clamps to 340',
      ).toBe(340);

      s.reticleCounterplayBreakMs = 180;
      s.reticleCounterplayBreakKind = 1;
      s.reticleCounterplayBreakVisualActive = true;
      s.reticleCounterplayBreakCooldownMs = 120;
      s.resetReticleCounterplayBreakState(true);
      expect(
        s.reticleCounterplayBreakCooldownMs,
        'resetReticleCounterplayBreakState(true) active: keeps wasActive floor at 340',
      ).toBe(340);
    } finally {
      shutdownScene(s);
    }
    expect(s.input.listenerCount()).toBe(0);
  });

  it('1B. blocks R68 126.6ms WCAG 2.1 SC 2.3.1 violation on rapid mid-volley [R]/startNewRun resets & rapid tide-clear -> upgrade-pick loops (<= 3 bright flashes in ANY closed 1000ms window)', () => {
    const s = mountScene(68103);
    try {
      // Scenario 1: Exact R68 reproduction — fire at t=0, restart 126.6ms later, fire again every 126.6ms across 1200ms
      const restartBurstTimesMs: number[] = [];
      let tMs = 0;
      for (let step = 0; step < 10; step += 1) {
        if (step > 0) {
          tMs += 126.6;
          s.updateVisualEffects(126.6, 126.6, 0, 126.6, 126.6);
          s.startNewRun(68200 + step);
          s.sim.phase = 'combat';
        }
        s.consumeSimEvents([fireShotEvent(10 + step)]);
        if (s.muzzleFlash.bright) {
          restartBurstTimesMs.push(tMs);
        }
      }
      expect(restartBurstTimesMs.length).toBeGreaterThanOrEqual(2);
      // 2nd shot at 126.6ms MUST NOT be bright!
      expect(restartBurstTimesMs[0]).toBe(0);
      expect(restartBurstTimesMs[1]!).toBeGreaterThanOrEqual(340);
      expect(
        maxCountInClosed1000msWindow(restartBurstTimesMs),
        `rapid 126.6ms restart+fire must emit <= 3 bright flashes/1000ms (got [${restartBurstTimesMs.join(', ')}])`,
      ).toBeLessThanOrEqual(3);

      // Scenario 2: Rapid tide-clear shot -> enterUpgradePhase -> fast-click resume 126.6ms later -> fire
      s.resetTransientWorldFxPools();
      s.resetExpansionFxPools();
      s.muzzleFlashBrightCooldownMs = 0;
      const upgradeBurstTimesMs: number[] = [];
      let tuMs = 0;
      for (let step = 0; step < 10; step += 1) {
        if (step > 0) {
          s.enterUpgradePhase();
          s.sim.phase = 'upgrade';
          tuMs += 126.6;
          s.updateVisualEffects(126.6, 126.6, 0, 126.6, 126.6);
          s.sim.phase = 'combat';
        }
        s.consumeSimEvents([fireShotEvent(50 + step)]);
        if (s.muzzleFlash.bright) {
          upgradeBurstTimesMs.push(tuMs);
        }
      }
      expect(upgradeBurstTimesMs[0]).toBe(0);
      expect(upgradeBurstTimesMs[1]!).toBeGreaterThanOrEqual(340);
      expect(
        maxCountInClosed1000msWindow(upgradeBurstTimesMs),
        `rapid 126.6ms upgrade+fire must emit <= 3 bright flashes/1000ms (got [${upgradeBurstTimesMs.join(', ')}])`,
      ).toBeLessThanOrEqual(3);

      // Scenario 3: Same-tick tide-clear shot flushes sceneBrightOpenedThisFrame to damageNumberRenderer before enterUpgradePhase / startNewRun clears the flag
      s.resetTransientWorldFxPools();
      s.resetExpansionFxPools();
      s.damageNumberRenderer.clear();
      s.muzzleFlashBrightCooldownMs = 0;
      s.sim.phase = 'combat';
      s.consumeSimEvents([fireShotEvent(99)]);
      expect(s.sceneBrightOpenedThisFrame).toBe(true);
      s.enterUpgradePhase();
      expect(s.sceneBrightOpenedThisFrame).toBe(false);
      expect(
        s.damageNumberRenderer.globalBrightCooldownRemainingMs,
        'enterUpgradePhase flushes pending same-tick bright burst to damageNumberRenderer',
      ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Same flush invariant across startNewRun
      s.resetTransientWorldFxPools();
      s.resetExpansionFxPools();
      s.damageNumberRenderer.clear();
      s.muzzleFlashBrightCooldownMs = 0;
      s.sim.phase = 'combat';
      s.consumeSimEvents([fireShotEvent(100)]);
      expect(s.sceneBrightOpenedThisFrame).toBe(true);
      s.startNewRun(68299);
      expect(s.sceneBrightOpenedThisFrame).toBe(false);
      expect(
        s.damageNumberRenderer.globalBrightCooldownRemainingMs,
        'startNewRun flushes & preserves pending same-tick bright burst in damageNumberRenderer',
      ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Scenario 4: Expansion bright lock remains armed after startNewRun (ownerMask not prematurely wiped)
      s.resetTransientWorldFxPools();
      s.resetExpansionFxPools();
      s.sim.phase = 'combat';
      s.consumeSimEvents([
        { type: 'arc_chain', tick: 120, fromX: ROAD_LEFT + 40, fromY: 360, toX: TURRET_X, toY: 360, viaPylon: false, damage: 24 },
      ]);
      expect(s.expansionBrightCooldownMs).toBe(340);
      s.startNewRun(68300);
      s.sim.phase = 'combat';
      expect(
        s.acquireExpansionBright(0, 1, 1 << 2),
        'preserved expansionBrightCooldownMs blocks immediate post-restart expansion bright proc',
      ).toBe(false);
    } finally {
      shutdownScene(s);
    }
    expect(s.input.listenerCount()).toBe(0);
  });

  it('1C. drains preserved bright cooldowns on wall-clock counterplayBreakDecayMs during upgrade / defeat / victory phases (including effDtMs=0 & steady settlement) while failing closed on bad strictStrobeDtMs', () => {
    const s = mountScene(68104);
    try {
      for (const phase of ['upgrade', 'defeat', 'victory'] as const) {
        s.sim.phase = 'combat';
        armAllSceneBrightCooldowns(s, 340);
        if (phase === 'upgrade') {
          s.enterUpgradePhase();
          s.sim.phase = 'upgrade';
        } else {
          s.freezeEndPhaseVisuals(phase);
          s.sim.phase = phase;
        }

        // Bad strictStrobeDtMs fails closed (zero decay) — BOTH with effDtMs=0 AND effDtMs>0 (R68-R2 poolStrobeDecayMs hardening)
        for (const badDt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -40]) {
          for (const effDtProbe of [0, 100] as const) {
            s.updateVisualEffects(100, effDtProbe, 100 - effDtProbe, 100, badDt);
            expect(s.muzzleFlashBrightCooldownMs, `${phase} eff=${effDtProbe} badDt=${badDt}: muzzle stays 340`).toBe(340);
            expect(s.breachFlashCooldownMs, `${phase} eff=${effDtProbe} badDt=${badDt}: breachFlash stays 340`).toBe(340);
            expect(s.redlineEnterCooldownMs, `${phase} eff=${effDtProbe} badDt=${badDt}: redlineEnter stays 340`).toBe(340);
            expect(s.expansionBrightCooldownMs, `${phase} eff=${effDtProbe} badDt=${badDt}: expansion stays 340`).toBe(340);
            expect(s.externalExpansionBrightLockMs, `${phase} eff=${effDtProbe} badDt=${badDt}: externalLock stays 340`).toBe(340);
            expect(s.terminalExecutionBrightCooldownMs, `${phase} eff=${effDtProbe} badDt=${badDt}: terminal stays 340`).toBe(340);
            expect(s.slagContagionBrightCooldownMs, `${phase} eff=${effDtProbe} badDt=${badDt}: slagContagion stays 340`).toBe(340);
            expect(s.shredResonanceBrightCooldownMs, `${phase} eff=${effDtProbe} badDt=${badDt}: shredResonance stays 340`).toBe(340);
            expect(s.emergencyBulkheadBrightCooldownMs, `${phase} eff=${effDtProbe} badDt=${badDt}: emergencyBulkhead stays 340`).toBe(340);
            expect(s.coolantBackwashSweepBrightCooldownMs, `${phase} eff=${effDtProbe} badDt=${badDt}: coolantBackwash stays 340`).toBe(340);
            expect(s.hordeSpecialFx.hasActiveBrightCooldown(), `${phase} eff=${effDtProbe} badDt=${badDt}: horde stays armed`).toBe(true);
            expect(s.ashlingShatterPool.getBrightCooldownRemainingMs(), `${phase} eff=${effDtProbe} badDt=${badDt}: shatter stays 340`).toBe(340);
            expect(s.ashlingAuraCollapsePool.getBrightCooldownRemainingMs(), `${phase} eff=${effDtProbe} badDt=${badDt}: collapse stays 340`).toBe(340);
          }
        }

        // Valid wall-clock strictStrobeDtMs decays preserved cooldowns smoothly even with effDtMs === 0!
        s.updateVisualEffects(170, 0, 170, 170, 170);
        expect(s.muzzleFlashBrightCooldownMs, `${phase} @170ms: muzzle -> 170`).toBeCloseTo(170, 4);
        expect(s.hitImpactRingBrightCooldownMs, `${phase} @170ms: hitRing -> 170`).toBeCloseTo(170, 4);
        expect(s.sparkBrightCooldownMs, `${phase} @170ms: spark -> 170`).toBeCloseTo(170, 4);
        expect(s.expansionBrightCooldownMs, `${phase} @170ms: expansion -> 170`).toBeCloseTo(170, 4);
        expect(s.externalExpansionBrightLockMs, `${phase} @170ms: externalLock -> 170`).toBeCloseTo(170, 4);
        expect(s.cinderletDetonateBrightCooldownMs, `${phase} @170ms: cinderlet -> 170`).toBeCloseTo(170, 4);
        expect(s.trenchSpikeBrightCooldownMs, `${phase} @170ms: trenchSpike -> 170`).toBeCloseTo(170, 4);
        expect(s.terminalExecutionBrightCooldownMs, `${phase} @170ms: terminal -> 170`).toBeCloseTo(170, 4);
        expect(s.slagContagionBrightCooldownMs, `${phase} @170ms: slagContagion -> 170`).toBeCloseTo(170, 4);
        expect(s.shredResonanceBrightCooldownMs, `${phase} @170ms: shredResonance -> 170`).toBeCloseTo(170, 4);
        expect(s.emergencyBulkheadBrightCooldownMs, `${phase} @170ms: emergencyBulkhead -> 170`).toBeCloseTo(170, 4);
        expect(s.aegisDeflectedBoltBrightCooldownMs, `${phase} @170ms: deflectedBolt -> 170`).toBeCloseTo(170, 4);
        expect(s.bossLawSweepBrightCooldownMs, `${phase} @170ms: bossLawSweep -> 170`).toBeCloseTo(170, 4);
        expect(s.coolantBackwashSweepBrightCooldownMs, `${phase} @170ms: coolantBackwash -> 170`).toBeCloseTo(170, 4);
        expect(s.breachFlashCooldownMs, `${phase} @170ms: breachFlash -> 170`).toBeCloseTo(170, 4);
        expect(s.redlineEnterCooldownMs, `${phase} @170ms: redlineEnter -> 170`).toBeCloseTo(170, 4);
        expect(s.overheatUnlockBrightCooldownMs, `${phase} @170ms: overheatUnlock -> 170`).toBeCloseTo(170, 4);
        expect(s.ashlingShatterPool.getBrightCooldownRemainingMs(), `${phase} @170ms: shatter -> 170`).toBeCloseTo(170, 4);
        expect(s.ashlingAuraCollapsePool.getBrightCooldownRemainingMs(), `${phase} @170ms: collapse -> 170`).toBeCloseTo(170, 4);
        expect(s.damageNumberRenderer.globalBrightCooldownRemainingMs, `${phase} @170ms: DN -> 170`).toBeCloseTo(170, 4);

        // Drain final 170ms -> reaches 0 completely (never frozen forever!)
        s.updateVisualEffects(170, 0, 170, 170, 170);
        const zeroed = snapshotSceneBrightCooldowns(s);
        for (const [k, v] of Object.entries(zeroed)) {
          expect(v, `${phase} @340ms: ${k} drained to 0`).toBe(0);
        }
        expect(s.ashlingShatterPool.hasActiveBrightCooldown(), `${phase} @340ms: shatter drained`).toBe(false);
        expect(s.ashlingAuraCollapsePool.hasActiveBrightCooldown(), `${phase} @340ms: collapse drained`).toBe(false);
        expect(s.damageNumberRenderer.globalBrightCooldownRemainingMs, `${phase} @340ms: DN drained`).toBe(0);
        // hordeSpecialFx also drains globalBrightCooldownMs to 0
        expect(
          (s.hordeSpecialFx as unknown as { globalBrightCooldownMs: number }).globalBrightCooldownMs,
          `${phase} @340ms: horde globalBrightCooldownMs drained`,
        ).toBe(0);
      }

      // Steady post-roll settlement path in Scene.update() (where renderWorld is skipped) still drains damageNumberRenderer!
      s.sim.phase = 'defeat';
      s.freezeEndPhaseVisuals('defeat');
      s.damageNumberRenderer.clear();
      s.damageNumberRenderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      // Force steady post-roll settlement conditions & prime backdrop cache once
      s.settlementRollMs = 2000;
      s.breachFlashMs = 0;
      s.bannerTimerMs = 0;
      s.a11yToastMs = 0;
      s.update(2000, 50); // primes steady backdrop cache (renderWorld applies pending external 340ms lock)
      expect(s.damageNumberRenderer.globalBrightCooldownRemainingMs).toBeCloseTo(340, 4);
      s.update(2050, 50); // steady frame #1 (skips renderWorld -> MUST drain 340 -> 290!)
      expect(s.damageNumberRenderer.globalBrightCooldownRemainingMs).toBeCloseTo(290, 4);
      s.update(2100, 50); // steady frame #2 (skips renderWorld -> MUST drain 290 -> 240!)
      expect(s.damageNumberRenderer.globalBrightCooldownRemainingMs).toBeCloseTo(240, 4);

      // Steady post-roll settlement frame during hitstop freeze (effDt === 0) MUST decay ONCE (never double-decay!)
      s.hitstopController.trigger('kill', 100);
      s.update(2130, 30); // hitstop frozen -> updateVisualEffects decays 240 -> 210 once; steady-branch skips duplicate decay!
      expect(
        s.damageNumberRenderer.globalBrightCooldownRemainingMs,
        'hitstop-frozen steady settlement frame decays damageNumberRenderer exactly once (240 -> 210, not 180)',
      ).toBeCloseTo(210, 4);
      s.hitstopController.reset();

      // PhaserDamageNumberRenderer.decayBrightCooldowns NaN guard hardening (R68-R2 P2/P3)
      const dnInternal = s.damageNumberRenderer as unknown as {
        globalBrightCdMs: number;
        pendingExternalBrightCdMs: number;
        critSlashBrightCdMs: number;
        normalBaselineBrightCdMs: number;
      };
      dnInternal.globalBrightCdMs = Number.NaN;
      dnInternal.pendingExternalBrightCdMs = 200;
      s.damageNumberRenderer.decayBrightCooldowns(50);
      expect(
        s.damageNumberRenderer.globalBrightCooldownRemainingMs,
        'decayBrightCooldowns recovers finite pendingExternalBrightCdMs over NaN globalBrightCdMs',
      ).toBeCloseTo(150, 4);
      dnInternal.globalBrightCdMs = Number.NaN;
      dnInternal.pendingExternalBrightCdMs = Number.NaN;
      dnInternal.critSlashBrightCdMs = Number.NaN;
      dnInternal.normalBaselineBrightCdMs = Number.NaN;
      s.damageNumberRenderer.decayBrightCooldowns(50);
      expect(s.damageNumberRenderer.globalBrightCooldownRemainingMs, 'both NaN sanitizes to 0').toBe(0);
      expect(dnInternal.critSlashBrightCdMs).toBe(0);
      expect(dnInternal.normalBaselineBrightCdMs).toBe(0);
    } finally {
      shutdownScene(s);
    }
    expect(s.input.listenerCount()).toBe(0);
  });

  it('1D. preserves full zeroing on direct resetTransientWorldFxPools(), resetExpansionFxPools(), hordeSpecialFx.reset(), damageNumberRenderer.clear(), and shutdown()', () => {
    const s = mountScene(68105);
    try {
      armAllSceneBrightCooldowns(s, 280);
      s.resetTransientWorldFxPools();
      expect(s.hitImpactRingBrightCooldownMs).toBe(0);
      expect(s.sparkBrightCooldownMs).toBe(0);
      expect(s.chainSweepBrightCooldownMs).toBe(0);
      expect(s.externalExpansionBrightLockMs).toBe(0);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(0);

      armAllSceneBrightCooldowns(s, 280);
      s.resetExpansionFxPools();
      expect(s.expansionBrightCooldownMs).toBe(0);
      expect(s.externalExpansionBrightLockMs).toBe(0);
      expect(s.arcChainBrightCooldownMs).toBe(0);
      expect(s.furnaceBlastBrightCooldownMs).toBe(0);
      expect(s.terminalExecutionBrightCooldownMs).toBe(0);
      expect(s.cinderletDetonateBrightCooldownMs).toBe(0);
      expect(s.trenchSpikeBrightCooldownMs).toBe(0);
      expect(s.slagContagionBrightCooldownMs).toBe(0);
      expect(s.shredResonanceBrightCooldownMs).toBe(0);
      expect(s.emergencyBulkheadBrightCooldownMs).toBe(0);
      expect(s.bossLawSweepBrightCooldownMs).toBe(0);

      // Batch 3B (#45/#46/#53): live transitions preserve active 340ms bright cooldowns while direct resetExpansionFxPools() & shutdown() zero them
      s.sim.phase = 'combat';
      s.consumeSimEvents([
        { type: 'slag_contagion', tick: 500, x: 240, y: 360, radiusPx: 90, damage: 26, targetCount: 1, chainDepth: 1 },
        { type: 'arc_chain', tick: 500, fromX: 240, fromY: 360, toX: 300, toY: 360, damage: 20, viaPylon: false, arcSource: 'shred_resonance', shredRatio: 0.6 },
        { type: 'emergency_bulkhead', tick: 500, invulnTicks: 132, remainingHp: 1 },
      ]);
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs]).toEqual([340, 340, 340]);
      s.enterUpgradePhase();
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs]).toEqual([340, 340, 340]);
      s.freezeEndPhaseVisuals('victory');
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs]).toEqual([340, 340, 340]);
      s.startNewRun(68106);
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs]).toEqual([340, 340, 340]);
      s.resetExpansionFxPools();
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs]).toEqual([0, 0, 0]);

      s.hordeSpecialFx.notifyExternalBrightBurst(HORDE_BRIGHT_COOLDOWN_MS);
      s.hordeSpecialFx.reset();
      expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(false);

      s.ashlingShatterPool.notifyExternalBrightBurst(ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS);
      s.ashlingShatterPool.reset();
      expect(s.ashlingShatterPool.hasActiveBrightCooldown()).toBe(false);

      s.ashlingAuraCollapsePool.notifyExternalBrightBurst(ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS);
      s.ashlingAuraCollapsePool.reset();
      expect(s.ashlingAuraCollapsePool.hasActiveBrightCooldown()).toBe(false);

      s.damageNumberRenderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      s.damageNumberRenderer.clear();
      expect(s.damageNumberRenderer.globalBrightCooldownRemainingMs).toBe(0);

      // shutdown() zeros every single cooldown field (incl. breachFlashCooldownMs, redlineEnterCooldownMs, coolantBackwashSweepBrightCooldownMs)
      armAllSceneBrightCooldowns(s, 280);
      s.breachFlashMs = 190;
      s.breachFlashPeakScale = 0.42;
      shutdownScene(s);
      const afterShutdown = snapshotSceneBrightCooldowns(s);
      for (const [k, v] of Object.entries(afterShutdown)) {
        expect(v, `shutdown: ${k} === 0`).toBe(0);
      }
      expect(s.breachFlashMs, 'shutdown: breachFlashMs === 0').toBe(0);
      expect(s.breachFlashCooldownMs, 'shutdown: breachFlashCooldownMs === 0').toBe(0);
      expect(s.breachFlashPeakScale, 'shutdown: breachFlashPeakScale === 1').toBe(1);
      expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(false);
      expect(s.ashlingShatterPool.hasActiveBrightCooldown()).toBe(false);
      expect(s.ashlingAuraCollapsePool.hasActiveBrightCooldown()).toBe(false);

      // Explicit P1-2 regression: shutdown() zeroes breachFlashCooldownMs and NEVER leaks into subsequent create() -> startNewRun()
      s.create();
      activeScenes.push(s);
      s.startNewRun(68199);
      expect(
        s.breachFlashCooldownMs,
        'post-shutdown create() -> startNewRun() has zero leaked breachFlashCooldownMs',
      ).toBe(0);
      expect(
        s.coolantBackwashSweepBrightCooldownMs,
        'post-shutdown create() -> startNewRun() has zero leaked coolantBackwashSweepBrightCooldownMs',
      ).toBe(0);
      expect(
        s.redlineEnterCooldownMs,
        'post-shutdown create() -> startNewRun() has zero leaked redlineEnterCooldownMs',
      ).toBe(0);
      shutdownScene(s);
    } finally {
      if (activeScenes.includes(s)) {
        shutdownScene(s);
      }
    }
    expect(s.input.listenerCount()).toBe(0);
  });
});

// ===========================================================================
// 2. AUD5-C2-02: Canvas2D scorch-wake y >= 560 Near-Death 1.5Hz Core Pulse
// ===========================================================================

describe('AUD5-C2-02 [P2 · core/juice]: Canvas2D scorch-wake y >= 560 1.5Hz thermal core pulse parity', () => {
  const NEAR_MIN_Y = ASHLING_ELITE_AFFIX_BY_ID['scorch-wake'].nearDeathMinY ?? 560;
  const PEAK_MS = (1000 / SCORCH_WAKE_NEAR_ZONE_PULSE_HZ) * 0.25; // ~166.67ms (sin = +1)
  const TROUGH_MS = (1000 / SCORCH_WAKE_NEAR_ZONE_PULSE_HZ) * 0.75; // 500ms (sin = -1)

  it('2A. gates strictly on alive non-Boss scorch-wake with finite y >= 560 (0 ops for y < 560, NaN/Inf, hp <= 0, bosses, or other affixes)', () => {
    expect(NEAR_MIN_Y).toBe(560);

    const noPulseCases: ReadonlyArray<{ readonly label: string; readonly enemy: RenderEnemySnapshot }> = [
      { label: 'y=559.9 (<560)', enemy: makeCanvasEnemy({ y: 559.9, eliteAffix: 'scorch-wake' }) },
      { label: 'y=340 (<560)', enemy: makeCanvasEnemy({ y: 340, eliteAffix: 'scorch-wake' }) },
      { label: 'y=NaN', enemy: makeCanvasEnemy({ y: Number.NaN, eliteAffix: 'scorch-wake' }) },
      { label: 'y=+Infinity', enemy: makeCanvasEnemy({ y: Number.POSITIVE_INFINITY, eliteAffix: 'scorch-wake' }) },
      { label: 'dead hp=0', enemy: makeCanvasEnemy({ y: 600, hp: 0, eliteAffix: 'scorch-wake' }) },
      { label: 'boss at y=600', enemy: makeCanvasEnemy({ y: 600, kind: 'boss', isBoss: true, eliteAffix: 'scorch-wake' }) },
      { label: 'affix=surge', enemy: makeCanvasEnemy({ y: 600, eliteAffix: 'surge' }) },
      { label: 'affix=bastion', enemy: makeCanvasEnemy({ y: 600, eliteAffix: 'bastion' }) },
      { label: 'affix=fission', enemy: makeCanvasEnemy({ y: 600, eliteAffix: 'fission' }) },
      { label: 'no affix', enemy: makeCanvasEnemy({ y: 600, eliteAffix: undefined }) },
    ];

    for (const tc of noPulseCases) {
      const res = renderCanvasEnemy(tc.enemy, true, 1.0, PEAK_MS);
      expect(res.saveDepth, `${tc.label}: balanced save/restore`).toBe(0);
      if (Number.isFinite(tc.enemy.y)) {
        expect(res.nanCalls, `${tc.label}: 0 NaN calls`).toBe(0);
      }
      const pulseOps = res.ops.filter((op) => isCenterDiamondOp(op, tc.enemy.radius));
      expect(pulseOps, `${tc.label}: must emit 0 core pulse diamond ops`).toHaveLength(0);
    }

    // Threshold y = 560 and y = 640 emit exact 3 filled diamond quads (backing -> outer -> core), 0 strokes
    for (const y of [560, 640] as const) {
      const res = renderCanvasEnemy(makeCanvasEnemy({ y, radius: 18, eliteAffix: 'scorch-wake' }), true, 1.0, PEAK_MS);
      expect(res.saveDepth).toBe(0);
      expect(res.nanCalls).toBe(0);
      const pulseOps = res.ops.filter((op) => isCenterDiamondOp(op, 18));
      expect(pulseOps, `y=${y}: emits 3 filled diamond ops (backing, outer, core)`).toHaveLength(3);
      expect(pulseOps[0]!.color.toUpperCase()).toBe('#0D1015');
      expect(pulseOps[0]!.alpha).toBeCloseTo(0.86, 5);
      expect(pulseOps[0]!.order).toBeLessThan(pulseOps[1]!.order);
      expect(pulseOps[1]!.order).toBeLessThan(pulseOps[2]!.order);
      // Zero strokes inside the core pulse
      const centerStrokes = res.ops.filter((op) => op.op === 'stroke' && Math.abs(op.rot) < 1e-4 && op.points.length === 4);
      expect(centerStrokes).toHaveLength(0);
    }
  });

  it('2B. matches Phaser Commit 35O R2 exact geometry across compact (r <= 12) & standard (r > 12) radii', () => {
    const radii = [10, 11, 12, 14, 16, 18, 20] as const;
    for (const r of radii) {
      const res = renderCanvasEnemy(
        makeCanvasEnemy({ y: 600, radius: r, species: r <= 12 ? 'flare-skitter' : 'kiln-ram', eliteAffix: 'scorch-wake' }),
        true,
        1.0,
        PEAK_MS,
      );
      expect(res.saveDepth).toBe(0);
      expect(res.nanCalls).toBe(0);

      const pulseOps = res.ops.filter((op) => isCenterDiamondOp(op, r));
      expect(pulseOps, `r=${r}: exact 3 core pulse diamonds`).toHaveLength(3);

      const isCompact = r <= 12;
      const expectedBaseOuterR = isCompact
        ? Math.min(1.95, Math.max(1.25, r * 0.178))
        : Math.min(r * 0.28, Math.max(2.6, r * 0.22));
      const expectedOuterR = expectedBaseOuterR * 1.08; // Flash=1.0, pulse01=1.0
      const expectedBackR = expectedOuterR + 1.42;
      const expectedInnerR = expectedOuterR * 0.5;
      const expectedCoreCy = -r * 0.21;

      const measuredBackR = Math.abs(pulseOps[0]!.points[1]![0]);
      const measuredOuterR = Math.abs(pulseOps[1]!.points[1]![0]);
      const measuredInnerR = Math.abs(pulseOps[2]!.points[1]![0]);
      const measuredCy = pulseOps[1]!.points[1]![1];

      expect(measuredCy, `r=${r}: coreCy == -0.21r`).toBeCloseTo(expectedCoreCy, 5);
      expect(measuredBackR, `r=${r}: backR == outerR + 1.42`).toBeCloseTo(expectedBackR, 5);
      expect(measuredOuterR, `r=${r}: outerR matches Phaser 35O R2`).toBeCloseTo(expectedOuterR, 5);
      expect(measuredInnerR, `r=${r}: innerR == 0.5 * outerR`).toBeCloseTo(expectedInnerR, 5);
      // Perpendicular dark backing margin >= 1.0px (1.42 / sqrt(2) = 1.004px)
      expect((measuredBackR - measuredOuterR) / Math.SQRT2).toBeGreaterThanOrEqual(1.0);
    }
  });

  it('2C. enforces 1.5Hz pulse cadence, steady Flash-OFF (rawL <= 0.55), Flash-tier monotonicity, and WCAG 1.4.11 CR >= 3.05:1', () => {
    const enemy = makeCanvasEnemy({ y: 600, radius: 18, eliteAffix: 'scorch-wake' });

    // 1) Flash-OFF / reduced-motion: strictly steady across full 1.5Hz cycle (0, 167, 333, 500ms)
    const steadySamples = [0, PEAK_MS, 333.33, TROUGH_MS].map((t) => {
      const ops = renderCanvasEnemy(enemy, false, 0, t).ops.filter((op) => isCenterDiamondOp(op, 18));
      expect(ops).toHaveLength(3);
      return {
        outerR: Math.abs(ops[1]!.points[1]![0]),
        outerColor: parseHexCss(ops[1]!.color),
        outerAlpha: ops[1]!.alpha,
        coreColor: parseHexCss(ops[2]!.color),
        coreAlpha: ops[2]!.alpha,
      };
    });
    for (const s of steadySamples) {
      expect(s.outerR).toBeCloseTo(steadySamples[0]!.outerR, 6);
      expect(s.outerColor).toBe(SCORCH_WAKE_NEAR_ZONE_STEADY_HEX);
      expect(s.outerAlpha).toBeCloseTo(0.9, 5);
      expect(s.coreColor).toBe(SCORCH_WAKE_NEAR_ZONE_CORE_STEADY_HEX);
      expect(s.coreAlpha).toBeCloseTo(0.92, 5);
      expect(rgbLum(unpackHex(s.outerColor))).toBeLessThanOrEqual(0.55);
      expect(rgbLum(unpackHex(s.coreColor))).toBeLessThanOrEqual(0.55);
    }

    // 2) Flash-ON 100%: 1.5Hz peak vs trough + exact color & alpha parity with ashlingVisuals.ts
    const peakOps = renderCanvasEnemy(enemy, true, 1.0, PEAK_MS).ops.filter((op) => isCenterDiamondOp(op, 18));
    const troughOps = renderCanvasEnemy(enemy, true, 1.0, TROUGH_MS).ops.filter((op) => isCenterDiamondOp(op, 18));
    const nextPeakOps = renderCanvasEnemy(enemy, true, 1.0, PEAK_MS + 1000 / SCORCH_WAKE_NEAR_ZONE_PULSE_HZ).ops.filter(
      (op) => isCenterDiamondOp(op, 18),
    );
    expect(parseHexCss(peakOps[1]!.color)).toBe(SCORCH_WAKE_NEAR_ZONE_FLASH_HEX);
    expect(parseHexCss(peakOps[2]!.color)).toBe(SCORCH_WAKE_NEAR_ZONE_CORE_FLASH_HEX);
    expect(peakOps[1]!.alpha).toBeCloseTo(0.99, 5);
    expect(troughOps[1]!.alpha).toBeCloseTo(0.94, 5);
    expect(peakOps[2]!.alpha).toBeCloseTo(1.0, 5);
    expect(troughOps[2]!.alpha).toBeCloseTo(0.96, 5);
    expect(Math.abs(peakOps[1]!.points[1]![0]) / Math.abs(troughOps[1]!.points[1]![0])).toBeCloseTo(1.08, 5);
    expect(Math.abs(nextPeakOps[1]!.points[1]![0])).toBeCloseTo(Math.abs(peakOps[1]!.points[1]![0]), 5);

    // 3) Flash-tier monotonicity (0% <= 25% <= 50% <= 100%) & WCAG CR >= 3.05:1 over dark backing on road/hull/hazard surfaces
    const surfaces: readonly RgbTuple[] = [
      unpackHex(0x25282f),
      unpackHex(0x381c18),
      unpackHex(0x4e5460),
      unpackHex(0xbc8025),
    ];
    const bkRgb = unpackHex(0x0d1015);
    const tiers = [
      { flashEnabled: false, flashIntensity: 0 },
      { flashEnabled: true, flashIntensity: 0.25 },
      { flashEnabled: true, flashIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    let prevOuterLum = -1;
    let prevCoreLum = -1;
    for (const tier of tiers) {
      const ops = renderCanvasEnemy(enemy, tier.flashEnabled, tier.flashIntensity, PEAK_MS).ops.filter((op) =>
        isCenterDiamondOp(op, 18),
      );
      const outerRgb = unpackHex(parseHexCss(ops[1]!.color));
      const coreRgb = unpackHex(parseHexCss(ops[2]!.color));
      const outerL = rgbLum(outerRgb);
      const coreL = rgbLum(coreRgb);
      expect(outerL).toBeGreaterThanOrEqual(prevOuterLum - 1e-9);
      expect(coreL).toBeGreaterThanOrEqual(prevCoreLum - 1e-9);
      prevOuterLum = outerL;
      prevCoreLum = coreL;

      for (const surf of surfaces) {
        const effBk = blendFloat(bkRgb, ops[0]!.alpha, surf);
        const effOuter = blendFloat(outerRgb, ops[1]!.alpha, effBk);
        const effCore = blendFloat(coreRgb, ops[2]!.alpha, effOuter);
        expect(contrastRatio(effOuter, effBk)).toBeGreaterThanOrEqual(3.05);
        expect(contrastRatio(effCore, effBk)).toBeGreaterThanOrEqual(3.05);
      }
    }
  });

  it('2D. [AUD6-05 · P2] matches Phaser Commit 35S tightened scorch-wake elite sigil vertices (|dx| <= 1.56r on r>=18, tucked r=11, >= 1.0px HP-bar gap, >= 2.4px altitude, >= 1.0px beveled backing)', () => {
    const triMinAltitude = (pts: readonly Point2D[]): number => {
      const [a, b, c] = pts as [Point2D, Point2D, Point2D];
      const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      const maxEdge = Math.max(
        Math.hypot(b[0] - a[0], b[1] - a[1]),
        Math.hypot(c[0] - b[0], c[1] - b[1]),
        Math.hypot(a[0] - c[0], a[1] - c[1]),
      );
      return maxEdge > 1e-9 ? area2 / maxEdge : 0;
    };
    const convexInwardMargin = (pt: Point2D, poly: readonly Point2D[]): number => {
      let area2 = 0;
      for (let i = 0; i < poly.length; i += 1) {
        const a = poly[i]!;
        const b = poly[(i + 1) % poly.length]!;
        area2 += a[0] * b[1] - b[0] * a[1];
      }
      const sign = area2 >= 0 ? 1 : -1;
      let minM = Number.POSITIVE_INFINITY;
      for (let i = 0; i < poly.length; i += 1) {
        const a = poly[i]!;
        const b = poly[(i + 1) % poly.length]!;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len = Math.hypot(dx, dy);
        if (len <= 1e-9) continue;
        const dist = (pt[0] - a[0]) * ((-dy * sign) / len) + (pt[1] - a[1]) * ((dx * sign) / len);
        if (dist < minM) minM = dist;
      }
      return minM;
    };

    const radii = [10, 11, 12, 14, 16, 18, 20, 22, 24] as const;
    for (const r of radii) {
      const plain = makeCanvasEnemy({
        y: 340,
        radius: r,
        kind: r <= 12 ? 'rusher' : 'crawler',
        species: r <= 12 ? 'flare-skitter' : 'kiln-ram',
        eliteAffix: undefined,
      });
      const baseRes = renderCanvasEnemy(plain, true, 1.0, PEAK_MS);
      const scorchRes = renderCanvasEnemy({ ...plain, eliteAffix: 'scorch-wake' }, true, 1.0, PEAK_MS);
      expect(scorchRes.saveDepth).toBe(0);
      expect(scorchRes.nanCalls).toBe(0);

      const affixOps = scorchRes.ops.slice(baseRes.ops.length);
      const backingOps = affixOps.filter((op) => op.color.toUpperCase() === '#0D1015');
      const fgOps = affixOps.filter((op) => op.color.toUpperCase() !== '#0D1015');
      expect(backingOps, `r=${r}: 4 dark backing polygons`).toHaveLength(4);
      expect(fgOps, `r=${r}: 4 vermilion foreground triangles`).toHaveLength(4);
      expect(Math.max(...backingOps.map((o) => o.order))).toBeLessThan(
        Math.min(...fgOps.map((o) => o.order)),
      );

      // Exact Commit 35S / AUD4-C2-03 outer bounds & overhead HP bar clearance (-r - 7.5)
      const hpBarBottom = -r - 7.5;
      const allPts = [...backingOps, ...fgOps].flatMap((o) => o.points);
      const minY = Math.min(...allPts.map((p) => p[1]));
      const maxOuterDx = Math.max(...allPts.map((p) => Math.abs(p[0])));
      expect(
        minY - hpBarBottom,
        `r=${r}: overhead HP-bar vertical clearance (${(minY - hpBarBottom).toFixed(3)}px) >= 1.0px`,
      ).toBeGreaterThanOrEqual(1.0);
      if (r >= 18) {
        expect(
          maxOuterDx,
          `r=${r}: outer |dx| (${maxOuterDx.toFixed(3)}) including dark backing <= 1.56r (${(r * 1.56).toFixed(3)})`,
        ).toBeLessThanOrEqual(r * 1.56 + 1e-6);
      }
      if (r === 11) {
        // Pre-35S was 2.153r (~23.68px); 35S tucks outer backing to ~1.83r (< 1.90r)
        expect(maxOuterDx / r, 'r=11: tucked well below pre-35S 2.153r').toBeLessThan(1.9);
      }

      // Exact Commit 35S vertex match & >= 2.4px altitude + >= 1.0px beveled dark backing clearance
      const expectedFgIn = r * 1.1328 + 3.25 + Math.max(0, (r - 18) * 0.35);
      const expectedFgOut = Math.max(expectedFgIn + 2.65, r * 1.56 - 2.05);
      const expectedSTopY = -r - 4.15;
      const expectedSBotY = -r * 0.72 - 0.6;
      const expectedSMidY = (expectedSTopY + expectedSBotY) * 0.5;
      const expectedSHalfH = (expectedSBotY - expectedSTopY) * 0.5;

      // Primary lower fang on left flank (fgOps[0])
      expect(Math.abs(fgOps[0]!.points[0]![0])).toBeCloseTo(expectedFgIn, 4);
      expect(fgOps[0]!.points[0]![1]).toBeCloseTo(expectedSBotY, 4);
      expect(Math.abs(fgOps[0]!.points[2]![0])).toBeCloseTo(expectedFgOut, 4);
      expect(fgOps[0]!.points[2]![1]).toBeCloseTo(expectedSMidY + expectedSHalfH * 0.38, 4);

      for (let i = 0; i < 4; i += 1) {
        const fg = fgOps[i]!;
        const bk = backingOps[i]!;
        expect(fg.points).toHaveLength(3);
        expect(triMinAltitude(fg.points), `r=${r} tri #${i}: altitude >= 2.4px`).toBeGreaterThanOrEqual(2.4);
        const [a, b, c] = fg.points as [Point2D, Point2D, Point2D];
        for (const pt of [
          a,
          b,
          c,
          [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5] as Point2D,
          [(b[0] + c[0]) * 0.5, (b[1] + c[1]) * 0.5] as Point2D,
          [(c[0] + a[0]) * 0.5, (c[1] + a[1]) * 0.5] as Point2D,
        ]) {
          expect(
            convexInwardMargin(pt, bk.points),
            `r=${r} tri #${i}: beveled dark backing >= 1.0px`,
          ).toBeGreaterThanOrEqual(1.0);
        }
      }
    }
  });
});
