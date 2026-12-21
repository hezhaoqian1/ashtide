import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  MAX_HORIZON_MUTED_EYE_GLOW_ALPHA,
  computeHorizonHordeState,
  createHorizonHordeScratch,
  type HorizonHordeInput,
  type HorizonHordeState,
} from '../src/render/hordeVisuals.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedOp {
  readonly kind: 'rect' | 'tri' | 'stroke' | 'fillPath' | 'strokeRect';
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, MockWebGLGraphics } = vi.hoisted(() => {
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

  class MockWebGLGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public strokePathCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    public readonly ops: RecordedOp[] = [];
    private currentColor = 0;
    private currentAlpha = 1;
    private currentLineColor = 0;
    private currentLineAlpha = 1;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    private checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) this.nanCount += 1;
      }
    }

    private checkColorAlpha(color: number, alpha: number): void {
      this.checkFinite(color, alpha);
      if (!Number.isFinite(alpha) || alpha < -1e-6 || alpha > 1 + 1e-6) {
        this.outOfRangeAlphaCount += 1;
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
      this.ops.length = 0;
      this.strokePathCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkColorAlpha(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width);
      this.checkColorAlpha(color, alpha);
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.ops.push({ kind: 'rect', color: this.currentColor, alpha: this.currentAlpha });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.ops.push({
        kind: 'strokeRect',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
      });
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
      this.ops.push({ kind: 'tri', color: this.currentColor, alpha: this.currentAlpha });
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
      return this;
    }
    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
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
      this.ops.push({ kind: 'fillPath', color: this.currentColor, alpha: this.currentAlpha });
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      this.ops.push({
        kind: 'stroke',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
      });
      return this;
    }
    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }
    public setScale(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockImage {
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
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
      const res = style.resolution ?? 1;
      this.frame = { source: { resolution: res } };
      this.style = {
        color: style.color ?? '#ffffff',
        fontSize: style.fontSize ?? '16px',
        stroke: style.stroke ?? '#000000',
        strokeThickness: style.strokeThickness ?? 0,
        resolution: res,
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
    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setText(text: string): this {
      this.text = text;
      return this;
    }
    public setColor(color: string): this {
      this.style.color = color;
      return this;
    }
    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setStyle(next: Record<string, unknown>): this {
      if (typeof next.color === 'string') this.style.color = next.color;
      if (typeof next.fontSize === 'string') this.style.fontSize = next.fontSize;
      if (typeof next.stroke === 'string') this.style.stroke = next.stroke;
      if (typeof next.strokeThickness === 'number') {
        this.style.strokeThickness = next.strokeThickness;
      }
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setFontSize(size: string | number): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setPadding(): this {
      return this;
    }
    public setAlign(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockCamera {
    public scrollX = 0;
    public scrollY = 0;
    public width = WORLD_WIDTH;
    public height = WORLD_HEIGHT;
    public setBackgroundColor(): this {
      return this;
    }
    public setScroll(x: number, y: number): this {
      this.scrollX = x;
      this.scrollY = y;
      return this;
    }
    public setZoom(): this {
      return this;
    }
    public setViewport(): this {
      return this;
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly cameras = { main: new MockCamera() };
    public readonly time = { now: 0 };
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      on: () => {},
      off: () => {},
    };
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: WORLD_WIDTH,
          height: WORLD_HEIGHT,
        }),
      },
      renderer: { type: 2 },
    };
    public readonly input = {
      activePointer: {
        x: WORLD_WIDTH * 0.5,
        y: WORLD_HEIGHT * 0.5,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: () => new MockKey(),
        resetKeys: () => {},
      },
    };
    public readonly add = {
      graphics: () => new MockWebGLGraphics(this.textures),
      image: () => new MockImage(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(
          x,
          y,
          text,
          style as {
            color?: string;
            fontSize?: string;
            stroke?: string;
            strokeThickness?: number;
            resolution?: number;
          },
        ),
    };
    public constructor(_config?: unknown) {}
  }

  return { MockSceneBase, MockWebGLGraphics };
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
          SPACE: 32,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          Q: 81,
          E: 69,
          H: 72,
          ESC: 27,
          ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type MockWebGLGraphicsInst = InstanceType<typeof MockWebGLGraphics>;

interface GenericExpansionFxSlot {
  active: boolean;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface VolatileAshfallSlot extends GenericExpansionFxSlot {
  x: number;
  y: number;
  radiusPx: number;
  hitTurret: boolean;
  seed: number;
}

interface GravityBarricadeSlot extends GenericExpansionFxSlot {
  x: number;
  y: number;
  radiusPx: number;
  side: -1 | 1;
  seed: number;
}

interface ShatterBreachSlot extends GenericExpansionFxSlot {
  x: number;
  y: number;
  dirAngle: number;
  lengthPx: number;
  halfAngleRad: number;
  seed: number;
}

interface FilamentSpawnSlot extends GenericExpansionFxSlot {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface BarrageBoltSlot {
  active: boolean;
  bossId: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  elapsedMs: number;
  lifeMs: number;
}

interface ImpactRingSlot {
  active: boolean;
}

interface ParticleSlot {
  active: boolean;
}

interface SceneInternals {
  sim: SimState;
  worldGfx: MockWebGLGraphicsInst;
  fxGfx: MockWebGLGraphicsInst;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  visualTimeMs: number;
  thermalShieldPulseMs: number;
  aegisDischargeFlashMs: number;
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  externalSceneBrightLockMs: number;
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  barrageBoltPool: BarrageBoltSlot[];
  overkillRingFxPool: GenericExpansionFxSlot[];
  emberBurstFxPool: GenericExpansionFxSlot[];
  bankshotSparkFxPool: GenericExpansionFxSlot[];
  arcChainFxPool: GenericExpansionFxSlot[];
  fuelAirFxPool: GenericExpansionFxSlot[];
  furnaceBlastFxPool: GenericExpansionFxSlot[];
  resonanceCraterFxPool: GenericExpansionFxSlot[];
  capacitorStrikeFxPool: GenericExpansionFxSlot[];
  slagMineBlastFxPool: GenericExpansionFxSlot[];
  quenchConeFxPool: GenericExpansionFxSlot[];
  bulwarkSlamFxPool: GenericExpansionFxSlot[];
  terminalExecutionFxPool: GenericExpansionFxSlot[];
  cinderletDetonateFxPool: GenericExpansionFxSlot[];
  trenchSpikeFxPool: GenericExpansionFxSlot[];
  slagContagionFxPool: GenericExpansionFxSlot[];
  shredResonanceFxPool: GenericExpansionFxSlot[];
  emergencyBulkheadFxPool: GenericExpansionFxSlot[];
  volatileAshfallFxPool: VolatileAshfallSlot[];
  gravityBarricadeBlastFxPool: GravityBarricadeSlot[];
  shatterBreachFxPool: ShatterBreachSlot[];
  filamentSpawnFxPool: FilamentSpawnSlot[];
  horizonInputScratch: {
    remainingReserve: number;
    farFieldActiveCount: number;
    visualTimeMs: number;
    roadLeft: number;
    roadRight: number;
    horizonY: number;
    flashEnabled: boolean;
    flashIntensity: number;
    reducedMotion?: boolean;
  };
  horizonHordeScratch: HorizonHordeState;
  events: { emit(event: string): void };
  resetExpansionFxPools(preserveCooldown?: boolean): void;
  countThrottledExpansionPoolFx(): number;
  consumeSimEvents(events: readonly SimEvent[]): void;
  renderWorld(alpha: number): void;
  drawHorizonHordePresence(
    g: MockWebGLGraphicsInst,
    farFieldActiveCount: number,
    flashVisible: boolean,
  ): void;
}

const activeScenes: AshtideScene[] = [];

function mountScene(): SceneInternals {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.cinderlets = [];
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
  };
  s.prefersReducedMotion = false;
  s.resetExpansionFxPools(false);
  s.thermalShieldPulseMs = 0;
  s.aegisDischargeFlashMs = 0;
  for (const r of s.impactRings) r.active = false;
  for (const p of s.particles) p.active = false;
  for (const b of s.barrageBoltPool) b.active = false;
  return s;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const scene = activeScenes.pop()!;
    (scene as unknown as SceneInternals).events.emit('shutdown');
  }
});

const POISONED_TIMING_CASES: readonly {
  readonly label: string;
  readonly remainingMs: number;
  readonly lifeMs: number;
}[] = [
  { label: 'remainingMs=NaN', remainingMs: Number.NaN, lifeMs: 360 },
  { label: 'remainingMs=0', remainingMs: 0, lifeMs: 360 },
  { label: 'remainingMs=-5', remainingMs: -5, lifeMs: 360 },
  { label: 'remainingMs=+Infinity', remainingMs: Number.POSITIVE_INFINITY, lifeMs: 360 },
  { label: 'remainingMs=-Infinity', remainingMs: Number.NEGATIVE_INFINITY, lifeMs: 360 },
  { label: 'lifeMs=NaN', remainingMs: 180, lifeMs: Number.NaN },
  { label: 'lifeMs=0', remainingMs: 180, lifeMs: 0 },
  { label: 'lifeMs=-10', remainingMs: 180, lifeMs: -10 },
  { label: 'lifeMs=+Infinity', remainingMs: 180, lifeMs: Number.POSITIVE_INFINITY },
  { label: 'lifeMs=-Infinity', remainingMs: 180, lifeMs: Number.NEGATIVE_INFINITY },
];

describe('Audit R152-1 [P1]: Batch 4A/4B renderWorld finite/positive guard & countThrottledExpansionPoolFx', () => {
  it('R152-1a: all 4 Batch 4A/4B pools emit 0 peak-brightness ghost draws in renderWorld() on poisoned remainingMs/lifeMs while valid entries render normally', () => {
    const s = mountScene();

    // Baseline render with all expansion pools inactive
    s.fxGfx.clear();
    s.renderWorld(1);
    const baselineFxOps = s.fxGfx.ops.length;
    expect(s.fxGfx.nanCount).toBe(0);
    expect(s.fxGfx.outOfRangeAlphaCount).toBe(0);

    const configureSlot = (
      poolKind: 'volatileAshfall' | 'gravityBarricade' | 'shatterBreach' | 'filamentSpawn',
      remainingMs: number,
      lifeMs: number,
    ): void => {
      s.resetExpansionFxPools(false);
      if (poolKind === 'volatileAshfall') {
        const slot = s.volatileAshfallFxPool[0]!;
        slot.active = true;
        slot.x = TURRET_X;
        slot.y = 420;
        slot.radiusPx = 90;
        slot.hitTurret = false;
        slot.seed = 7;
        slot.bright = true;
        slot.remainingMs = remainingMs;
        slot.lifeMs = lifeMs;
      } else if (poolKind === 'gravityBarricade') {
        const slot = s.gravityBarricadeBlastFxPool[0]!;
        slot.active = true;
        slot.x = ROAD_LEFT + 60;
        slot.y = 440;
        slot.radiusPx = 84;
        slot.side = -1;
        slot.seed = 11;
        slot.bright = true;
        slot.remainingMs = remainingMs;
        slot.lifeMs = lifeMs;
      } else if (poolKind === 'shatterBreach') {
        const slot = s.shatterBreachFxPool[0]!;
        slot.active = true;
        slot.x = TURRET_X;
        slot.y = 460;
        slot.dirAngle = -Math.PI * 0.5;
        slot.lengthPx = 120;
        slot.halfAngleRad = 0.42;
        slot.seed = 19;
        slot.bright = true;
        slot.remainingMs = remainingMs;
        slot.lifeMs = lifeMs;
      } else {
        const slot = s.filamentSpawnFxPool[0]!;
        slot.active = true;
        slot.x1 = TURRET_X - 40;
        slot.y1 = 420;
        slot.x2 = TURRET_X + 40;
        slot.y2 = 420;
        slot.bright = true;
        slot.remainingMs = remainingMs;
        slot.lifeMs = lifeMs;
      }
    };

    const batch4Pools = [
      'volatileAshfall',
      'gravityBarricade',
      'shatterBreach',
      'filamentSpawn',
    ] as const;

    for (const poolKind of batch4Pools) {
      for (const tc of POISONED_TIMING_CASES) {
        configureSlot(poolKind, tc.remainingMs, tc.lifeMs);
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(
          s.fxGfx.ops.length,
          `${poolKind} (${tc.label}) must emit 0 ghost draws above baseline`,
        ).toBe(baselineFxOps);
        expect(s.fxGfx.nanCount, `${poolKind} (${tc.label}) zero NaN draw coords`).toBe(0);
        expect(s.fxGfx.outOfRangeAlphaCount, `${poolKind} (${tc.label}) valid alphas`).toBe(0);
        expect(s.fxGfx.strokePathCalls, `${poolKind} (${tc.label}) zero WebGL strokePath`).toBe(0);
      }

      // Positive control: valid finite positive remainingMs & lifeMs renders normally
      configureSlot(poolKind, 180, 360);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(
        s.fxGfx.ops.length,
        `${poolKind} positive control must emit FX draw ops`,
      ).toBeGreaterThan(baselineFxOps);
      expect(s.fxGfx.nanCount).toBe(0);
      expect(s.fxGfx.outOfRangeAlphaCount).toBe(0);
    }
  });

  it('R152-1b: countThrottledExpansionPoolFx ignores poisoned slots across all 21 expansion pools while preserving emergencyBulkheadFxPool remainingMs=2, lifeMs=480', () => {
    const s = mountScene();
    expect(s.countThrottledExpansionPoolFx()).toBe(0);

    const allPools: readonly { readonly name: string; readonly pool: GenericExpansionFxSlot[] }[] = [
      { name: 'overkillRingFxPool', pool: s.overkillRingFxPool },
      { name: 'emberBurstFxPool', pool: s.emberBurstFxPool },
      { name: 'bankshotSparkFxPool', pool: s.bankshotSparkFxPool },
      { name: 'arcChainFxPool', pool: s.arcChainFxPool },
      { name: 'fuelAirFxPool', pool: s.fuelAirFxPool },
      { name: 'furnaceBlastFxPool', pool: s.furnaceBlastFxPool },
      { name: 'resonanceCraterFxPool', pool: s.resonanceCraterFxPool },
      { name: 'capacitorStrikeFxPool', pool: s.capacitorStrikeFxPool },
      { name: 'slagMineBlastFxPool', pool: s.slagMineBlastFxPool },
      { name: 'quenchConeFxPool', pool: s.quenchConeFxPool },
      { name: 'bulwarkSlamFxPool', pool: s.bulwarkSlamFxPool },
      { name: 'terminalExecutionFxPool', pool: s.terminalExecutionFxPool },
      { name: 'cinderletDetonateFxPool', pool: s.cinderletDetonateFxPool },
      { name: 'trenchSpikeFxPool', pool: s.trenchSpikeFxPool },
      { name: 'slagContagionFxPool', pool: s.slagContagionFxPool },
      { name: 'shredResonanceFxPool', pool: s.shredResonanceFxPool },
      { name: 'emergencyBulkheadFxPool', pool: s.emergencyBulkheadFxPool },
      { name: 'volatileAshfallFxPool', pool: s.volatileAshfallFxPool },
      { name: 'gravityBarricadeBlastFxPool', pool: s.gravityBarricadeBlastFxPool },
      { name: 'shatterBreachFxPool', pool: s.shatterBreachFxPool },
      { name: 'filamentSpawnFxPool', pool: s.filamentSpawnFxPool },
    ];

    for (const { name, pool } of allPools) {
      expect(pool.length, `${name} must be pre-allocated`).toBeGreaterThan(0);
      const slot = pool[0]!;

      for (const tc of POISONED_TIMING_CASES) {
        slot.active = true;
        slot.bright = false;
        slot.remainingMs = tc.remainingMs;
        slot.lifeMs = tc.lifeMs;
        expect(
          s.countThrottledExpansionPoolFx(),
          `${name} (${tc.label}) must not inflate throttled count`,
        ).toBe(0);
      }

      // Valid finite positive throttled slot is counted
      slot.active = true;
      slot.bright = false;
      slot.remainingMs = 180;
      slot.lifeMs = 360;
      expect(
        s.countThrottledExpansionPoolFx(),
        `${name} valid throttled slot must be counted`,
      ).toBe(1);

      // Clean up before next pool
      slot.active = false;
      slot.remainingMs = 0;
    }

    // Locked invariant (card-scene-integration.test.ts:6199): emergencyBulkheadFxPool preserves no-0.01-ratio rule
    const bh = s.emergencyBulkheadFxPool[0]!;
    bh.active = true;
    bh.bright = false;
    bh.remainingMs = 2;
    bh.lifeMs = 480;
    expect(
      s.countThrottledExpansionPoolFx(),
      'emergencyBulkheadFxPool remainingMs=2, lifeMs=480 must remain counted',
    ).toBe(1);

    // Poisoned lifeMs on emergencyBulkheadFxPool with remainingMs=2 must be rejected
    for (const badLife of [Number.NaN, 0, -10, Number.POSITIVE_INFINITY]) {
      bh.lifeMs = badLife;
      expect(
        s.countThrottledExpansionPoolFx(),
        `emergencyBulkheadFxPool remainingMs=2, lifeMs=${String(badLife)} must be ignored`,
      ).toBe(0);
    }
  });
});

describe('Audit R152-3 [P2]: wall-pinned ranged_barrage corrupt coordinate guard', () => {
  it('R152-3: corrupt ev.x/ev.y on wall-pinned (ev.y=800) and mid-road ranged_barrage emits 0 bolts, 0 sparks, 0 rings, and burns 0 cooldown, while valid (270, 800) emits bolts & sparks', () => {
    const s = mountScene();
    const corruptCases: readonly { readonly label: string; readonly x: number; readonly y: number }[] = [
      { label: 'wall-pinned x=NaN, y=800', x: Number.NaN, y: 800 },
      { label: 'wall-pinned x=1e9, y=800', x: 1e9, y: 800 },
      { label: 'wall-pinned x=-1e9, y=800', x: -1e9, y: 800 },
      { label: 'wall-pinned x=+Infinity, y=800', x: Number.POSITIVE_INFINITY, y: 800 },
      { label: 'mid-road x=1e9, y=300', x: 1e9, y: 300 },
      { label: 'x=270, y=NaN', x: TURRET_X, y: Number.NaN },
      { label: 'x=270, y=1e9', x: TURRET_X, y: 1e9 },
    ];

    for (let i = 0; i < corruptCases.length; i += 1) {
      const tc = corruptCases[i]!;
      for (const r of s.impactRings) r.active = false;
      for (const p of s.particles) p.active = false;
      for (const b of s.barrageBoltPool) b.active = false;
      s.hitImpactRingBrightCooldownMs = 0;
      s.sparkBrightCooldownMs = 0;
      s.externalSceneBrightLockMs = 0;

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 100 + i,
          targetId: 9001,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'ranged_barrage',
          phase: 'trigger',
          x: tc.x,
          y: tc.y,
          value: 3,
        },
      ]);

      expect(
        s.barrageBoltPool.filter((b) => b.active).length,
        `${tc.label}: must emit 0 barrage bolts`,
      ).toBe(0);
      expect(
        s.particles.filter((p) => p.active).length,
        `${tc.label}: must emit 0 barrage muzzle sparks`,
      ).toBe(0);
      expect(
        s.impactRings.filter((r) => r.active).length,
        `${tc.label}: must emit 0 impact rings`,
      ).toBe(0);
      expect(
        s.hitImpactRingBrightCooldownMs,
        `${tc.label}: must burn 0 impact ring cooldown`,
      ).toBe(0);
      expect(
        s.sparkBrightCooldownMs,
        `${tc.label}: must burn 0 spark cooldown`,
      ).toBe(0);
    }

    // Positive control: valid wall-pinned (270, 800) emits barrage bolts, sparks, and launch ring
    for (const r of s.impactRings) r.active = false;
    for (const p of s.particles) p.active = false;
    for (const b of s.barrageBoltPool) b.active = false;
    s.hitImpactRingBrightCooldownMs = 0;
    s.sparkBrightCooldownMs = 0;
    s.externalSceneBrightLockMs = 0;

    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 200,
        targetId: 9002,
        kind: 'tidebringer-veilcaster',
        abilityKind: 'ranged_barrage',
        phase: 'trigger',
        x: TURRET_X,
        y: 800,
        value: 3,
      },
    ]);

    const activeBolts = s.barrageBoltPool.filter((b) => b.active);
    expect(activeBolts.length, 'valid wall-pinned barrage emits 3 bolts').toBe(3);
    for (const bolt of activeBolts) {
      expect(Number.isFinite(bolt.sx) && Number.isFinite(bolt.sy)).toBe(true);
      expect(Number.isFinite(bolt.tx) && Number.isFinite(bolt.ty)).toBe(true);
      expect(bolt.ty).toBe(DEFENSE_LINE_Y);
    }
    expect(
      s.particles.filter((p) => p.active).length,
      'valid wall-pinned barrage emits muzzle sparks',
    ).toBeGreaterThan(0);
    expect(
      s.impactRings.filter((r) => r.active).length,
      'valid wall-pinned barrage emits launch impact ring',
    ).toBe(1);
  });
});

describe('Audit R152-4 [P2]: Horizon horde reducedMotion freezes motion and mutes eyeGlowAlpha', () => {
  it('R152-4a: computeHorizonHordeState freezes timeSec=0 and mutes eyeGlowAlpha to 0.08 when reducedMotion=true even with flashEnabled=true, flashIntensity=1, while preserving Flash-ON when omitted/false', () => {
    const baseInput: HorizonHordeInput = {
      remainingReserve: 80,
      farFieldActiveCount: 10,
      visualTimeMs: 1234,
      roadLeft: ROAD_LEFT,
      roadRight: ROAD_RIGHT,
      horizonY: 66,
      flashEnabled: true,
      flashIntensity: 1,
    };

    const rm0 = computeHorizonHordeState(
      { ...baseInput, visualTimeMs: 0, reducedMotion: true },
      createHorizonHordeScratch(),
    );
    const rm450 = computeHorizonHordeState(
      { ...baseInput, visualTimeMs: 450, reducedMotion: true },
      createHorizonHordeScratch(),
    );
    const rm9999 = computeHorizonHordeState(
      { ...baseInput, visualTimeMs: 9999, reducedMotion: true },
      createHorizonHordeScratch(),
    );

    expect(rm0.pressure).toBeCloseTo(1, 9);
    expect(rm0.silhouetteCount).toBeGreaterThan(0);
    expect(rm0.dustPuffCount).toBeGreaterThan(0);
    expect(rm450).toEqual(rm0);
    expect(rm9999).toEqual(rm0);

    for (let i = 0; i < rm0.silhouetteCount; i += 1) {
      expect(
        rm0.silhouettes[i]!.eyeGlowAlpha,
        `reducedMotion=true silhouette[${i}] eyeGlowAlpha must mute to 0.08`,
      ).toBeCloseTo(MAX_HORIZON_MUTED_EYE_GLOW_ALPHA, 9);
    }

    // Backwards compatibility: omitting reducedMotion or passing false preserves full Flash-ON eye glow & animation
    const omittedOn = computeHorizonHordeState(baseInput, createHorizonHordeScratch());
    const explicitFalseOn = computeHorizonHordeState(
      { ...baseInput, reducedMotion: false },
      createHorizonHordeScratch(),
    );
    const omittedLater = computeHorizonHordeState(
      { ...baseInput, visualTimeMs: 2500 },
      createHorizonHordeScratch(),
    );

    expect(explicitFalseOn).toEqual(omittedOn);
    const maxGlowOn = Math.max(
      ...omittedOn.silhouettes.slice(0, omittedOn.silhouetteCount).map((sil) => sil.eyeGlowAlpha),
    );
    expect(
      maxGlowOn,
      'omitted reducedMotion with flashEnabled=true must keep full Flash-ON eye glow (> 0.25)',
    ).toBeGreaterThan(0.25);
    expect(omittedLater.dustPuffs).not.toEqual(omittedOn.dustPuffs);
  });

  it('R152-4b: drawHorizonHordePresence mutes all eyeGlowAlpha to 0.08 under accessibility.reducedMotion=true and prefersReducedMotion=true even with flashEnabled=true, flashIntensity=1', () => {
    const s = mountScene();
    const pending = s.sim.tideState.pendingSpawns as unknown[];
    pending.length = 0;
    for (let i = 0; i < 80; i += 1) {
      pending.push({ kind: 'crawler', spawnTick: 100 + i });
    }

    const runAndInspect = (
      a11yReducedMotion: boolean,
      osReducedMotion: boolean,
      timeMs: number,
    ) => {
      s.prefersReducedMotion = osReducedMotion;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: a11yReducedMotion,
      };
      s.visualTimeMs = timeMs;
      s.worldGfx.clear();
      s.drawHorizonHordePresence(s.worldGfx, 6, true);
      const count = s.horizonHordeScratch.silhouetteCount;
      const eyeAlphas = s.horizonHordeScratch.silhouettes
        .slice(0, count)
        .map((sil) => sil.eyeGlowAlpha);
      const eyeRectOps = s.worldGfx.ops.filter(
        (op) => op.kind === 'rect' && (op.color === 0xfde047 || op.color === 0xfbbf24),
      );
      return {
        count,
        eyeAlphas,
        eyeRectOps,
        hazeAlpha: s.horizonHordeScratch.hazeAlpha,
        scratchReducedMotion: s.horizonInputScratch.reducedMotion,
        scratchFlashEnabled: s.horizonInputScratch.flashEnabled,
        scratchFlashIntensity: s.horizonInputScratch.flashIntensity,
      };
    };

    // Case 1: accessibility.reducedMotion = true
    const a11y0 = runAndInspect(true, false, 0);
    const a11y950 = runAndInspect(true, false, 950);
    expect(a11y0.count).toBeGreaterThan(0);
    expect(a11y0.scratchReducedMotion).toBe(true);
    expect(a11y0.scratchFlashEnabled).toBe(false);
    expect(a11y0.scratchFlashIntensity).toBe(0);
    expect(a11y0.eyeRectOps.length).toBeGreaterThan(0);
    for (const alpha of a11y0.eyeAlphas) {
      expect(alpha).toBeCloseTo(MAX_HORIZON_MUTED_EYE_GLOW_ALPHA, 9);
    }
    for (const op of a11y0.eyeRectOps) {
      expect(op.alpha).toBeCloseTo(MAX_HORIZON_MUTED_EYE_GLOW_ALPHA, 9);
    }
    expect(a11y950.eyeAlphas).toEqual(a11y0.eyeAlphas);
    expect(a11y950.hazeAlpha).toBe(a11y0.hazeAlpha);

    // Case 2: OS prefersReducedMotion = true
    const os0 = runAndInspect(false, true, 0);
    const os950 = runAndInspect(false, true, 950);
    expect(os0.count).toBeGreaterThan(0);
    expect(os0.scratchReducedMotion).toBe(true);
    expect(os0.scratchFlashEnabled).toBe(false);
    expect(os0.scratchFlashIntensity).toBe(0);
    for (const alpha of os0.eyeAlphas) {
      expect(alpha).toBeCloseTo(MAX_HORIZON_MUTED_EYE_GLOW_ALPHA, 9);
    }
    for (const op of os0.eyeRectOps) {
      expect(op.alpha).toBeCloseTo(MAX_HORIZON_MUTED_EYE_GLOW_ALPHA, 9);
    }
    expect(os950.eyeAlphas).toEqual(os0.eyeAlphas);
    expect(os950.hazeAlpha).toBe(os0.hazeAlpha);

    // Case 3: reducedMotion = false & prefersReducedMotion = false -> Flash-ON full eye glow preserved
    const normal = runAndInspect(false, false, 400);
    expect(normal.scratchReducedMotion).toBe(false);
    expect(normal.scratchFlashEnabled).toBe(true);
    expect(normal.scratchFlashIntensity).toBeCloseTo(1, 9);
    expect(Math.max(...normal.eyeAlphas)).toBeGreaterThan(0.25);
  });
});
