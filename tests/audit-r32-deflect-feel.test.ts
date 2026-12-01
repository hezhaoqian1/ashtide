import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BARRIER_DEFLECT_THROTTLE_MS,
  MAX_VOICES,
  ProceduralSoundEngine,
  SHIELD_BLOCK_CLANG_THROTTLE_MS,
} from '../src/audio/soundEngine.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
} from '../src/audio/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  HORDE_FX_ASPHALT_HEX,
  type AccessibilitySettings,
  type GraphicsLike,
} from '../src/render/index.ts';
import { TURRET_BY_ID, type TurretId } from '../src/data/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  createSimState,
  stepSim,
  turretDefToSimSpec,
  type Asher,
  type Projectile,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ── WCAG & Color Math Helpers ──────────────────────────────────────────────
const SURFACE_ASPHALT_HEX = HORDE_FX_ASPHALT_HEX; // 0x25282f
const SURFACE_BUNKER_HEX = 0x2f343e;
const SURFACE_LANE_DASH_HEX = 0x333845;
const SURFACES_3 = [SURFACE_ASPHALT_HEX, SURFACE_BUNKER_HEX, SURFACE_LANE_DASH_HEX] as const;

const WORLD_CLIP_MIN_X = ROAD_LEFT; // 50
const WORLD_CLIP_MAX_X = ROAD_RIGHT; // 490
const WORLD_CLIP_MIN_Y = TOP_ENGAGE_Y; // 74
const WORLD_CLIP_MAX_Y = 906;

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function blendedLuminance8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendedContrast8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const lFg = blendedLuminance8Bit(fgHex, alpha, bgHex);
  const lBg = blendedLuminance8Bit(bgHex, 1, bgHex);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function makeA11y(flashEnabled: boolean, flashIntensity: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled,
    flashIntensity,
  };
}

// ── Web Audio Spy Mock ─────────────────────────────────────────────────────
interface ParamEvent {
  readonly op: 'set' | 'linear' | 'exp' | 'cancel';
  readonly value: number;
  readonly time: number;
}

class MockAudioParam implements AudioParamLike {
  value: number;
  readonly events: ParamEvent[] = [];

  constructor(initialValue: number) {
    this.value = initialValue;
  }

  setValueAtTime(value: number, startTime: number): void {
    this.value = value;
    this.events.push({ op: 'set', value, time: startTime });
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.events.push({ op: 'linear', value, time: endTime });
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.events.push({ op: 'exp', value, time: endTime });
  }

  cancelScheduledValues(cancelTime: number): void {
    this.events.push({ op: 'cancel', value: 0, time: cancelTime });
  }
}

class MockAudioNode implements AudioNodeLike {
  disconnectCount = 0;

  connect(destination: AudioNodeLike): AudioNodeLike {
    return destination;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class MockGainNode extends MockAudioNode implements GainNodeLike {
  readonly gain = new MockAudioParam(1);
}

class MockBiquadFilterNode extends MockAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new MockAudioParam(350);
  readonly Q = new MockAudioParam(1);
}

class MockDynamicsCompressorNode
  extends MockAudioNode
  implements DynamicsCompressorNodeLike
{
  readonly threshold = new MockAudioParam(-24);
  readonly knee = new MockAudioParam(30);
  readonly ratio = new MockAudioParam(12);
  readonly attack = new MockAudioParam(0.003);
  readonly release = new MockAudioParam(0.25);
}

class MockAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly data: Float32Array;

  constructor(_numberOfChannels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }

  getChannelData(_channel: number): Float32Array {
    return this.data;
  }
}

interface MockTriggerableSource {
  readonly stopCalls: number;
  readonly disconnectCount: number;
  triggerEnded(): void;
}

class MockOscillatorNode
  extends MockAudioNode
  implements OscillatorNodeLike, MockTriggerableSource
{
  type: OscillatorType = 'sine';
  readonly frequency = new MockAudioParam(440);
  onended: (() => unknown) | null = null;
  stopCalls = 0;
  private endedFired = false;

  start(_when = 0): void {}

  stop(_when = 0): void {
    this.stopCalls += 1;
  }

  triggerEnded(): void {
    if (this.endedFired) return;
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      handler();
    }
  }
}

class MockAudioBufferSourceNode
  extends MockAudioNode
  implements AudioBufferSourceNodeLike, MockTriggerableSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  stopCalls = 0;
  private endedFired = false;

  start(_when = 0, _offset?: number, _duration?: number): void {}

  stop(_when = 0): void {
    this.stopCalls += 1;
  }

  triggerEnded(): void {
    if (this.endedFired) return;
    this.endedFired = true;
    const handler = this.onended;
    if (handler !== null) {
      handler();
    }
  }
}

class MockAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new MockAudioNode();

  readonly oscillators: MockOscillatorNode[] = [];
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly bufferSources: MockAudioBufferSourceNode[] = [];
  readonly allSources: MockTriggerableSource[] = [];
  readonly allVoiceNodes: MockAudioNode[] = [];
  private graphInitGainCount = 0;

  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
  }

  markGraphInitialized(): void {
    this.graphInitGainCount = this.gains.length;
    this.allVoiceNodes.length = 0;
  }

  advanceTime(deltaSec: number): void {
    this.currentTime += deltaSec;
  }

  triggerAllEnded(): void {
    for (let i = 0; i < this.allSources.length; i += 1) {
      this.allSources[i]?.triggerEnded();
    }
  }

  voiceGains(): readonly MockGainNode[] {
    return this.gains.slice(this.graphInitGainCount);
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  createOscillator(): MockOscillatorNode {
    const node = new MockOscillatorNode();
    this.oscillators.push(node);
    this.allSources.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createGain(): MockGainNode {
    const node = new MockGainNode();
    this.gains.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createBiquadFilter(): MockBiquadFilterNode {
    const node = new MockBiquadFilterNode();
    this.filters.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): MockAudioBuffer {
    return new MockAudioBuffer(numberOfChannels, length, sampleRate);
  }

  createBufferSource(): MockAudioBufferSourceNode {
    const node = new MockAudioBufferSourceNode();
    this.bufferSources.push(node);
    this.allSources.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createDynamicsCompressor(): MockDynamicsCompressorNode {
    return new MockDynamicsCompressorNode();
  }
}

// ── Scene Mock Graphics & Phaser Stub ──────────────────────────────────────
interface RecordedTri {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

class R32MockGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public triangles: RecordedTri[] = [];

  public clear(): this {
    this.triangles.length = 0;
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(): this { return this; }
  public fillRect(): this { return this; }
  public strokeRect(): this { return this; }
  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { return this; }
  public strokePath(): this { return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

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
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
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
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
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
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface ParticleView {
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
}

interface ImpactRingView {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
}

interface R32SceneAccess {
  sim: SimState;
  worldGfx: R32MockGraphics;
  fxGfx: R32MockGraphics;
  hudGfx: R32MockGraphics;
  accessibility: AccessibilitySettings;
  soundEngine: ProceduralSoundEngine;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  breachFlashMs: number;
  breachFlashCooldownMs: number;
  tickPendingShakeMag: number;
  particles: ParticleView[];
  impactRings: ImpactRingView[];
  preStepProjectileCount: number;
  preShieldedAegisCount: number;
  prePierceBlockShieldIds: Int32Array;
  prePierceBlockShieldCount: number;
  handledTurretHitAudioEventsScratch: SimEvent[];
  handledHitAudioEventsScratch: SimEvent[];
  muzzleFlash: { remainingMs: number; totalMs: number };
  events: { emit: (ev: string, ...args: unknown[]) => void };
  capturePreStepAsherSnapshots(): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  renderWorld(alpha: number): void;
  enterUpgradePhase(): void;
  freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void;
  startNewRun(seed?: number): void;
  update(time: number, delta: number): void;
}

function createSceneHarness(weaponId: TurretId = 'ridgebreaker') {
  const scene = new AshtideScene();
  const s = scene as unknown as R32SceneAccess;
  const worldGfx = new R32MockGraphics();
  const fxGfx = new R32MockGraphics();
  const hudGfx = new R32MockGraphics();
  scene.create();
  const audioCtx = new MockAudioContext(44100);
  const soundEngine = new ProceduralSoundEngine({
    contextFactory: () => audioCtx,
    seed: 0x32a99,
  });
  soundEngine.unlock();
  audioCtx.markGraphInitialized();
  s.soundEngine.dispose();
  s.soundEngine = soundEngine;
  const turretDef = TURRET_BY_ID[weaponId];
  s.sim = createSimState(20260332, { turretSpec: turretDefToSimSpec(turretDef) });
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.burnZones = [];
  s.sim.tideState.pendingSpawns = [];
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.muzzleFlash.remainingMs = 0;
  s.breachFlashMs = 0;
  s.breachFlashCooldownMs = 0;
  for (const p of s.particles) p.active = false;
  for (const r of s.impactRings) r.active = false;
  return { scene, s, worldGfx, fxGfx, hudGfx, audioCtx };
}

function makeSlagAegis(id: number, x: number, y: number, shield = 60, hp = 120): Asher {
  return {
    id,
    kind: 'slag-aegis',
    name: '盾烬卫',
    archetype: 'armored',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 28,
    radius: 21,
    hp,
    maxHp: hp,
    shield,
    maxShield: Math.max(shield, 60),
    armor: 22,
    hardness: 0.62,
    speed: 28,
    contactDamage: 14,
    reward: 14,
    hitFlashMs: 0,
    shieldBlocksPierce: true,
    shieldDamageReduction: 0.25,
  };
}

function makeFlareSkitter(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'flare-skitter',
    name: '爆燃蛉',
    archetype: 'sprinter',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 120,
    radius: 13,
    hp: 30,
    maxHp: 30,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.15,
    speed: 120,
    contactDamage: 16,
    reward: 6,
    hitFlashMs: 0,
    selfDestructOnAttack: true,
    turretHeatOnHit: 22,
  };
}

function makeEmberSpitter(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'ember-spitter',
    name: '烬液喷手',
    archetype: 'spitter',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 16,
    hp: 65,
    maxHp: 65,
    shield: 0,
    maxShield: 0,
    armor: 4,
    hardness: 0.25,
    speed: 38,
    contactDamage: 10,
    reward: 9,
    hitFlashMs: 0,
    stopRange: Math.max(10, DEFENSE_LINE_Y - y),
    rangedAttackIntervalTicks: 60,
    rangedCooldownTicks: 1,
  };
}

function makeLinearProjectile(
  id: number,
  x: number,
  y: number,
  vy: number,
  pierceLeft: number,
  weaponId = 'ridgebreaker',
  delivery: Projectile['delivery'] = 'pierce_slug',
): Projectile {
  return {
    id,
    weaponId,
    delivery,
    x,
    y,
    prevX: x,
    prevY: y,
    vx: 0,
    vy,
    radius: 7,
    damage: 38,
    baseDamage: 38,
    isCrit: false,
    inRedline: false,
    pierceLeft,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    armorShredBonus: 0,
    hitIds: [],
    lifeTicks: 1,
  };
}

function resetSceneFx(s: R32SceneAccess): void {
  for (const p of s.particles) p.active = false;
  for (const r of s.impactRings) r.active = false;
  s.breachFlashMs = 0;
  s.breachFlashCooldownMs = 0;
  s.tickPendingShakeMag = 0;
}

describe('R32-A Barrier/Aegis Zero-Damage Deflect & Tower-Shield Pierce-Block Combat Feel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // ── 1. ProceduralSoundEngine Audio Synthesis, Peak, Throttle-First Zero-GC & Lifecycle ──
  describe('Audio Synthesis (playBarrierDeflect & playShieldBlockClang)', () => {
    it('synthesizes playBarrierDeflect() with ascending cyan harmonic chime, peak < 0.5, full ADR, finite freq, and spectral contrast vs turret/spitter/volatile cues', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x32a01,
      });
      engine.unlock();
      ctx.markGraphInitialized();

      const played = engine.playBarrierDeflect();
      expect(played).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(1);

      // Verify ascending harmonic tones + filtered noise ping
      expect(ctx.oscillators.length).toBeGreaterThanOrEqual(2);
      expect(ctx.bufferSources.length).toBeGreaterThanOrEqual(1);
      expect(ctx.filters.length).toBeGreaterThanOrEqual(1);

      const ascendingOscs = ctx.oscillators.filter((osc) => {
        const sets = osc.frequency.events.filter((e) => e.op === 'set');
        const exps = osc.frequency.events.filter((e) => e.op === 'exp');
        return (
          sets.length > 0 &&
          exps.length > 0 &&
          exps[exps.length - 1]!.value > sets[0]!.value
        );
      });
      expect(ascendingOscs.length).toBeGreaterThanOrEqual(2);

      // Every scheduled frequency must be finite and within [20, nyquist]
      for (const osc of ctx.oscillators) {
        for (const ev of osc.frequency.events) {
          expect(Number.isFinite(ev.value)).toBe(true);
          expect(ev.value).toBeGreaterThanOrEqual(20);
          expect(ev.value).toBeLessThanOrEqual(ctx.sampleRate / 2);
        }
      }

      // Total peak gain across all voice gain nodes must be strictly < 0.5 (<= 0.36) and have full ADR
      const vGains = ctx.voiceGains();
      expect(vGains.length).toBe(ctx.oscillators.length + ctx.bufferSources.length);
      let totalPeak = 0;
      for (const g of vGains) {
        const setEvt = g.gain.events.find((e) => e.op === 'set');
        const linearAttack = g.gain.events.find((e) => e.op === 'linear' && e.value > 0);
        const expDecay = g.gain.events.find((e) => e.op === 'exp');
        expect(setEvt).toBeDefined();
        expect(linearAttack).toBeDefined();
        expect(expDecay).toBeDefined();
        expect(expDecay!.value).toBeLessThanOrEqual(0.001);
        totalPeak += linearAttack!.value;
      }
      expect(totalPeak).toBeGreaterThan(0.15);
      expect(totalPeak).toBeLessThanOrEqual(0.36);
      expect(totalPeak).toBeLessThan(0.5);

      // Spectral contrast against playTurretHit(): turret hit uses descending low sine (<150Hz)
      const ctxTurret = new MockAudioContext(44100);
      const engineTurret = new ProceduralSoundEngine({ contextFactory: () => ctxTurret, seed: 0x32a01 });
      engineTurret.unlock();
      ctxTurret.markGraphInitialized();
      expect(engineTurret.playTurretHit()).toBe(true);
      const turretMinHz = Math.min(
        ...ctxTurret.oscillators.map((o) => o.frequency.events[0]?.value ?? 9999),
      );
      const deflectMinHz = Math.min(
        ...ctx.oscillators.map((o) => o.frequency.events[0]?.value ?? 9999),
      );
      expect(deflectMinHz).toBeGreaterThan(turretMinHz * 4);

      // onended disconnects 100% of voice nodes (0 leaks)
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      engine.dispose();
      engineTurret.dispose();
    });

    it('synthesizes playShieldBlockClang() with heavy low-mid metallic clang, peak < 0.5, full ADR, and clear contrast vs armored plink & pierce ramp', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        seed: 0x32a02,
      });
      engine.unlock();
      ctx.markGraphInitialized();

      const played = engine.playShieldBlockClang();
      expect(played).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(1);
      expect(ctx.oscillators.length).toBeGreaterThanOrEqual(2);
      expect(ctx.bufferSources.length).toBeGreaterThanOrEqual(1);

      // Verify descending low-mid metallic plate frequencies (~280->210Hz, ~590->470Hz) & tight bandpass Q >= 4.0
      const startFreqs = ctx.oscillators
        .map((o) => o.frequency.events.find((e) => e.op === 'set')?.value ?? 0)
        .sort((a, b) => a - b);
      expect(startFreqs[0]!).toBeGreaterThanOrEqual(220);
      expect(startFreqs[0]!).toBeLessThanOrEqual(340);
      expect(startFreqs[1]!).toBeGreaterThanOrEqual(500);
      expect(startFreqs[1]!).toBeLessThanOrEqual(680);

      const bandpassFilter = ctx.filters.find((f) => f.type === 'bandpass');
      expect(bandpassFilter).toBeDefined();
      expect(bandpassFilter!.Q.value).toBeGreaterThanOrEqual(4.0);

      // Total peak gain strictly < 0.5 (<= 0.42) with full ADR envelope
      let totalPeak = 0;
      for (const g of ctx.voiceGains()) {
        const linearAttack = g.gain.events.find((e) => e.op === 'linear' && e.value > 0);
        const expDecay = g.gain.events.find((e) => e.op === 'exp');
        expect(linearAttack).toBeDefined();
        expect(expDecay).toBeDefined();
        totalPeak += linearAttack!.value;
      }
      expect(totalPeak).toBeGreaterThan(0.2);
      expect(totalPeak).toBeLessThanOrEqual(0.42);
      expect(totalPeak).toBeLessThan(0.5);

      // Distinct from playHit({ armorMitigated: true }) which starts > 1300Hz
      const ctxArmor = new MockAudioContext(44100);
      const engineArmor = new ProceduralSoundEngine({ contextFactory: () => ctxArmor, seed: 0x32a02 });
      engineArmor.unlock();
      ctxArmor.markGraphInitialized();
      expect(engineArmor.playHit({ isCrit: false, armorMitigated: true })).toBe(true);
      const armorMinHz = Math.min(
        ...ctxArmor.oscillators.map((o) => o.frequency.events[0]?.value ?? 9999),
      );
      expect(startFreqs[0]!).toBeLessThan(armorMinHz * 0.35);

      // onended disconnects 100% of voice nodes
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }

      engine.dispose();
      engineArmor.dispose();
    });

    it('enforces throttle-first zero-node allocation & safe dispose() cleanup on both playBarrierDeflect() and playShieldBlockClang()', () => {
      const ctx = new MockAudioContext(44100);
      const engine = new ProceduralSoundEngine({ contextFactory: () => ctx, seed: 0x32a03 });
      engine.unlock();
      ctx.markGraphInitialized();

      expect(BARRIER_DEFLECT_THROTTLE_MS).toBeGreaterThanOrEqual(45);
      expect(SHIELD_BLOCK_CLANG_THROTTLE_MS).toBeGreaterThanOrEqual(30);

      // 1. Barrier deflect throttle gate
      expect(engine.playBarrierDeflect()).toBe(true);
      const nodesAfterDeflect = ctx.allVoiceNodes.length;
      const throttledBefore = engine.getTelemetry().throttledCount;
      for (let i = 0; i < 10; i += 1) {
        ctx.advanceTime(0.004); // 40ms total < 55ms
        expect(engine.playBarrierDeflect()).toBe(false);
      }
      expect(ctx.allVoiceNodes.length).toBe(nodesAfterDeflect);
      expect(engine.getTelemetry().throttledCount).toBe(throttledBefore + 10);

      // Advance past throttle window -> plays cleanly
      ctx.advanceTime(BARRIER_DEFLECT_THROTTLE_MS / 1000 + 0.005);
      expect(engine.playBarrierDeflect()).toBe(true);
      expect(ctx.allVoiceNodes.length).toBeGreaterThan(nodesAfterDeflect);

      // 2. Shield block clang throttle gate
      expect(engine.playShieldBlockClang()).toBe(true);
      const nodesAfterClang = ctx.allVoiceNodes.length;
      const throttledClangBefore = engine.getTelemetry().throttledCount;
      for (let i = 0; i < 8; i += 1) {
        ctx.advanceTime(0.003); // 24ms total < 36ms
        expect(engine.playShieldBlockClang()).toBe(false);
      }
      expect(ctx.allVoiceNodes.length).toBe(nodesAfterClang);
      expect(engine.getTelemetry().throttledCount).toBe(throttledClangBefore + 8);
      expect(engine.getTelemetry().activeVoices).toBeLessThanOrEqual(MAX_VOICES);

      // 3. dispose() while voices are active stops & disconnects every voice node cleanly
      engine.dispose();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      for (const node of ctx.allVoiceNodes) {
        expect(node.disconnectCount).toBeGreaterThanOrEqual(1);
      }
      expect(engine.playBarrierDeflect()).toBe(false);
      expect(engine.playShieldBlockClang()).toBe(false);
    });
  });

  // ── 2. Part 1: Barrier / Aegis Zero-Damage Deflect Feedback ──────────────
  describe('Part 1: Barrier/Aegis Zero-Damage Deflect Feedback (turret_hit damage === 0)', () => {
    it('emits cyan/ochre deflect ring + 6 upward sparks + playBarrierDeflect() when ventBarrierHp absorbs ranged spit (never breachFlashMs or playTurretHit)', () => {
      const { s, fxGfx } = createSceneHarness('ashrain');
      s.accessibility = makeA11y(true, 1.0);
      s.sim.cardMods.ventBarrierHp = 40;
      const spitter = makeEmberSpitter(401, 270, 420);
      s.sim.ashers = [spitter];

      const barrierSpy = vi.spyOn(s.soundEngine, 'playBarrierDeflect');
      const turretHitSpy = vi.spyOn(s.soundEngine, 'playTurretHit');
      const spitterSpy = vi.spyOn(s.soundEngine, 'playSpitterAcidSpit');

      s.capturePreStepAsherSnapshots();
      const events = stepSim(s.sim, { aimX: 270, aimY: 420, holdFire: false });
      const th = events.find((e) => e.type === 'turret_hit');
      expect(th).toBeDefined();
      expect(th?.type === 'turret_hit' && th.damage).toBe(0);
      expect(s.sim.cardMods.ventBarrierHp).toBeLessThan(40);

      s.consumeSimEvents(events);

      expect(barrierSpy).toHaveBeenCalledTimes(1);
      expect(spitterSpy).toHaveBeenCalledTimes(1);
      expect(turretHitSpy).not.toHaveBeenCalled();
      expect(s.breachFlashMs).toBe(0);
      expect(s.tickPendingShakeMag).toBeLessThanOrEqual(2.2);

      // Deflect impact ring at defenseLineY
      const deflectRing = s.impactRings.find(
        (r) => r.active && Math.abs(r.y - DEFENSE_LINE_Y) < 1 && r.endRadius === 44,
      );
      expect(deflectRing).toBeDefined();
      expect(deflectRing!.startRadius).toBe(10);
      expect(deflectRing!.lifeMs).toBe(210);
      expect(deflectRing!.alpha).toBeCloseTo(0.8, 3);
      expect(deflectRing!.color).toBe(0x7dd3fc);

      // 6 upward deflect sparks at y = defenseLineY - 2 with angle in [-0.85*PI, -0.15*PI]
      const deflectSparks = s.particles.filter(
        (p) =>
          p.active &&
          p.kind === 'spark' &&
          Math.abs(p.y - (DEFENSE_LINE_Y - 2)) < 1,
      );
      expect(deflectSparks.length).toBe(6);
      for (const sp of deflectSparks) {
        expect(sp.vy).toBeLessThan(0);
        const ang = Math.atan2(sp.vy, sp.vx);
        expect(ang).toBeGreaterThanOrEqual(-0.85 * Math.PI - 1e-4);
        expect(ang).toBeLessThanOrEqual(-0.15 * Math.PI + 1e-4);
        expect(sp.color === 0x7dd3fc || sp.color === 0xe0f2fe).toBe(true);
      }

      // Render & confirm strict clipping to WORLD_PROJECTILE_CLIP_BOUNDS
      fxGfx.clear();
      s.renderWorld(1);
      expect(fxGfx.triangles.length).toBeGreaterThan(0);
      for (const t of fxGfx.triangles) {
        for (const x of [t.x0, t.x1, t.x2]) {
          expect(x).toBeGreaterThanOrEqual(WORLD_CLIP_MIN_X - 1e-3);
          expect(x).toBeLessThanOrEqual(WORLD_CLIP_MAX_X + 1e-3);
        }
        for (const y of [t.y0, t.y1, t.y2]) {
          expect(y).toBeGreaterThanOrEqual(WORLD_CLIP_MIN_Y - 1e-3);
          expect(y).toBeLessThanOrEqual(WORLD_CLIP_MAX_Y + 1e-3);
        }
      }
    });

    it('emits barrier deflect visual + playBarrierDeflect() when aegisReady blocks flare-skitter self-destruct (no breachFlashMs, no playTurretHit, no duplicate suppression)', () => {
      const { s } = createSceneHarness('ashrain');
      s.accessibility = makeA11y(true, 1.0);
      s.sim.cardMods.aegisRechargeSec = 10;
      s.sim.cardMods.aegisReady = true;
      const skitter = makeFlareSkitter(402, 240, DEFENSE_LINE_Y - 1);
      s.sim.ashers = [skitter];

      const barrierSpy = vi.spyOn(s.soundEngine, 'playBarrierDeflect');
      const volatileSpy = vi.spyOn(s.soundEngine, 'playVolatileDetonate');
      const turretHitSpy = vi.spyOn(s.soundEngine, 'playTurretHit');

      s.capturePreStepAsherSnapshots();
      const events = stepSim(s.sim, { aimX: 270, aimY: 400, holdFire: false });
      const th = events.find((e) => e.type === 'turret_hit');
      expect(th).toBeDefined();
      expect(th?.type === 'turret_hit' && th.damage).toBe(0);
      expect(s.sim.cardMods.aegisReady).toBe(false);

      s.consumeSimEvents(events);

      expect(barrierSpy).toHaveBeenCalledTimes(1);
      expect(volatileSpy).toHaveBeenCalledTimes(1);
      expect(turretHitSpy).not.toHaveBeenCalled();
      expect(s.breachFlashMs).toBe(0);
      expect(s.tickPendingShakeMag).toBeLessThanOrEqual(2.2);

      const deflectRing = s.impactRings.find(
        (r) => r.active && Math.abs(r.y - DEFENSE_LINE_Y) < 1 && r.endRadius === 44,
      );
      expect(deflectRing).toBeDefined();

      const deflectSparks = s.particles.filter(
        (p) => p.active && p.kind === 'spark' && Math.abs(p.y - (DEFENSE_LINE_Y - 2)) < 1,
      );
      expect(deflectSparks.length).toBe(6);
    });

    it('clamps road-edge barrier deflect rings/sparks strictly within WORLD_PROJECTILE_CLIP_BOUNDS and does NOT fire on hull damage or self-burn', () => {
      const { s, fxGfx } = createSceneHarness('ashrain');
      s.accessibility = makeA11y(true, 1.0);
      const barrierSpy = vi.spyOn(s.soundEngine, 'playBarrierDeflect');

      // 1. Road-edge sourceX = ROAD_LEFT + 2 -> clamped to ROAD_LEFT + 24, clipped to [50, 490] x [74, 906]
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 10,
          targetId: 501,
          damage: 0,
          remainingHp: s.sim.hp,
          sourceX: ROAD_LEFT + 2,
          sourceY: DEFENSE_LINE_Y - 4,
          attackKind: 'breach',
        },
      ]);
      expect(barrierSpy).toHaveBeenCalledTimes(1);
      const edgeRing = s.impactRings.find((r) => r.active && r.endRadius === 44);
      expect(edgeRing).toBeDefined();
      expect(edgeRing!.x).toBe(ROAD_LEFT + 24);
      fxGfx.clear();
      s.renderWorld(1);
      for (const t of fxGfx.triangles) {
        for (const x of [t.x0, t.x1, t.x2]) {
          expect(x).toBeGreaterThanOrEqual(WORLD_CLIP_MIN_X - 1e-3);
          expect(x).toBeLessThanOrEqual(WORLD_CLIP_MAX_X + 1e-3);
        }
        for (const y of [t.y0, t.y1, t.y2]) {
          expect(y).toBeGreaterThanOrEqual(WORLD_CLIP_MIN_Y - 1e-3);
          expect(y).toBeLessThanOrEqual(WORLD_CLIP_MAX_Y + 1e-3);
        }
      }

      // 2. Hull-damaging breach (damage > 0) must NOT fire playBarrierDeflect
      barrierSpy.mockClear();
      resetSceneFx(s);
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 11,
          targetId: 502,
          damage: 14,
          remainingHp: s.sim.hp - 14,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
      ]);
      expect(barrierSpy).not.toHaveBeenCalled();
      expect(s.breachFlashMs).toBeGreaterThan(0);

      // 3. Self-burn (isSelfBurn: true) must NOT fire playBarrierDeflect
      barrierSpy.mockClear();
      resetSceneFx(s);
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 12,
          targetId: 0,
          damage: 0,
          remainingHp: s.sim.hp,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y,
          isSelfBurn: true,
        },
      ]);
      expect(barrierSpy).not.toHaveBeenCalled();
    });

    it('guarantees WCAG >= 3.0:1 across #25282f/#2f343e/#333845 and strict 0%..100% 8-bit monotonicity for barrier-deflect sparks & ring (including mid-flight [B] toggle)', () => {
      const levels = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.05 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ] as const;

      for (const spawnOff of [true, false] as const) {
        const { s, fxGfx } = createSceneHarness('ashrain');
        s.accessibility = spawnOff ? makeA11y(false, 0) : makeA11y(true, 1.0);
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 20,
            targetId: 601,
            damage: 0,
            remainingHp: s.sim.hp,
            sourceX: 270,
            sourceY: 420,
            attackKind: 'spit',
          },
        ]);

        // Isolate sparks and verify every spark across all 3 surfaces & all 5 Flash tiers
        const ringSlot = s.impactRings.find((r) => r.active && r.endRadius === 44);
        expect(ringSlot).toBeDefined();
        const savedRingColor = ringSlot!.color;
        ringSlot!.active = false;

        // Keep only the 6 barrier-deflect sparks at defenseLineY - 2
        for (const p of s.particles) {
          if (p.active && Math.abs(p.y - (DEFENSE_LINE_Y - 2)) >= 1) {
            p.active = false;
          }
        }
        const activeSparks = s.particles.filter((p) => p.active);
        expect(activeSparks.length).toBe(6);

        const minLumBySurface = new Map<number, number[]>();
        for (const bg of SURFACES_3) minLumBySurface.set(bg, []);

        for (const lvl of levels) {
          s.accessibility = makeA11y(lvl.flashEnabled, lvl.flashIntensity);
          fxGfx.clear();
          s.renderWorld(1);
          const sparkTris = fxGfx.triangles.filter((t) => {
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.abs(cy - (DEFENSE_LINE_Y - 2)) <= 24;
          });
          expect(sparkTris.length).toBeGreaterThanOrEqual(12); // 6 sparks * 2 tris each

          if (!lvl.flashEnabled) {
            expect(sparkTris.every((t) => t.color === 0x5ea3cc)).toBe(true);
            expect(sparkTris.some((t) => t.color === 0x7dd3fc || t.color === 0xe0f2fe)).toBe(false);
          }

          for (const bg of SURFACES_3) {
            let minCr = Number.POSITIVE_INFINITY;
            let minLum = Number.POSITIVE_INFINITY;
            for (const tri of sparkTris) {
              const cr = blendedContrast8Bit(tri.color, tri.alpha, bg);
              const lum = blendedLuminance8Bit(tri.color, tri.alpha, bg);
              if (cr < minCr) minCr = cr;
              if (lum < minLum) minLum = lum;
            }
            expect(minCr, `barrier spark CR >= 3.0 (spawnOff=${spawnOff}, fi=${lvl.flashIntensity}, bg=${bg.toString(16)})`).toBeGreaterThanOrEqual(3.0);
            minLumBySurface.get(bg)!.push(minLum);
          }
        }
        for (const bg of SURFACES_3) {
          const lums = minLumBySurface.get(bg)!;
          for (let i = 1; i < lums.length; i += 1) {
            expect(lums[i]!, `barrier spark monotonic bg=${bg.toString(16)} idx=${i}`).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
          }
        }

        // Isolate barrier-deflect impact ring and verify WCAG >= 3.0:1 over asphalt & strict 0%..100% monotonicity
        for (const p of s.particles) p.active = false;
        ringSlot!.active = true;
        ringSlot!.color = savedRingColor;
        const ringLums: number[] = [];
        for (const lvl of levels) {
          s.accessibility = makeA11y(lvl.flashEnabled, lvl.flashIntensity);
          fxGfx.clear();
          s.renderWorld(1);
          const ringTri = fxGfx.triangles.find((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.hypot(cx - 270, cy - DEFENSE_LINE_Y) <= 46;
          });
          expect(ringTri).toBeDefined();
          if (!lvl.flashEnabled) {
            expect(ringTri!.color).toBe(0xd4a56a);
          } else {
            expect(ringTri!.color).toBe(0x7dd3fc);
          }
          expect(blendedContrast8Bit(ringTri!.color, ringTri!.alpha, SURFACE_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          ringLums.push(blendedLuminance8Bit(ringTri!.color, ringTri!.alpha, SURFACE_ASPHALT_HEX));
        }
        for (let i = 1; i < ringLums.length; i += 1) {
          expect(ringLums[i]!).toBeGreaterThanOrEqual(ringLums[i - 1]! - 1e-6);
        }
      }
    });
  });

  // ── 3. Part 2: Tower-Shield Pierce-Block Feedback (#7 slag-aegis) ────────
  describe('Part 2: Tower-Shield Pierce-Block Feedback (#7 slag-aegis shieldBlocksPierce)', () => {
    it('emits lateral ricochet spark fan + tight shield-block ring + playShieldBlockClang() on ridgebreaker piercing hit against shielded slag-aegis (suppressing generic playHit)', () => {
      const { s, fxGfx } = createSceneHarness('ridgebreaker');
      s.accessibility = makeA11y(true, 1.0);
      const aegis = makeSlagAegis(701, 270, 420, 80, 140);
      const behind = makeSlagAegis(702, 270, 350, 0, 100);
      s.sim.ashers = [aegis, behind];
      s.sim.projectiles = [makeLinearProjectile(801, 270, 444, -1400, 1, 'ridgebreaker', 'pierce_slug')];

      const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
      const hitSpy = vi.spyOn(s.soundEngine, 'playHit');

      // Run one real scene update tick (captures pre-step projectiles & ashers, runs stepSim, consumes events)
      s.update(100, 17);

      // Verify sim actually blocked pierce (behind enemy untouched)
      expect(behind.hp).toBe(100);
      expect(aegis.shield).toBeLessThan(80);
      expect(clangSpy).toHaveBeenCalledTimes(1);
      expect(hitSpy).not.toHaveBeenCalled();

      // Tight obsidian/cyan shield-block ring (startRadius: 5, endRadius: 22, lifeMs: 140, alpha: 0.76)
      const blockRing = s.impactRings.find(
        (r) => r.active && r.startRadius === 5 && r.endRadius === 22 && r.lifeMs === 140,
      );
      expect(blockRing).toBeDefined();
      expect(blockRing!.alpha).toBeCloseTo(0.76, 3);
      expect(blockRing!.color).toBe(0x7dd3fc);

      // Lateral ricochet spark fan: 6 sparks spraying left & right (|vx| > |vy|)
      const blockSparks = s.particles.filter(
        (p) =>
          p.active &&
          p.kind === 'spark' &&
          (p.color === 0x7dd3fc || p.color === 0xe0f2fe),
      );
      expect(blockSparks.length).toBe(6);
      const leftSparks = blockSparks.filter((p) => p.vx < 0);
      const rightSparks = blockSparks.filter((p) => p.vx > 0);
      expect(leftSparks.length).toBe(3);
      expect(rightSparks.length).toBe(3);
      for (const sp of blockSparks) {
        expect(Math.abs(sp.vx)).toBeGreaterThan(Math.abs(sp.vy));
      }

      // Render and confirm highway/projectile clipping
      fxGfx.clear();
      s.renderWorld(1);
      expect(fxGfx.triangles.length).toBeGreaterThan(0);
      for (const t of fxGfx.triangles) {
        for (const x of [t.x0, t.x1, t.x2]) {
          expect(x).toBeGreaterThanOrEqual(WORLD_CLIP_MIN_X - 1e-3);
          expect(x).toBeLessThanOrEqual(WORLD_CLIP_MAX_X + 1e-3);
        }
        for (const y of [t.y0, t.y1, t.y2]) {
          expect(y).toBeGreaterThanOrEqual(WORLD_CLIP_MIN_Y - 1e-3);
          expect(y).toBeLessThanOrEqual(WORLD_CLIP_MAX_Y + 1e-3);
        }
      }
    });

    it('detects pierce-block on shield-breaking shot, ashlance lance, tidereel outbound blade, and same-tick point-blank ridgebreaker fire', () => {
      // Case A: Shield-breaking shot (shieldBeforeHit = 15 -> 0 on that exact hit)
      {
        const { s } = createSceneHarness('ashlance');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = makeSlagAegis(711, 270, 420, 15, 140);
        s.sim.ashers = [aegis];
        s.sim.projectiles = [makeLinearProjectile(811, 270, 444, -1500, 2, 'ashlance', 'escalating_lance')];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(aegis.shield).toBe(0);
        expect(clangSpy).toHaveBeenCalledTimes(1);
      }

      // Case B: tidereel outbound returning_blade (stays alive in sim.projectiles with pierceLeft = -1)
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = makeSlagAegis(712, 270, 420, 60, 140);
        s.sim.ashers = [aegis];
        const outboundBlade: Projectile = {
          id: 812,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 444,
          prevX: 270,
          prevY: 460,
          vx: 0,
          vy: -900,
          radius: 12,
          damage: 34,
          baseDamage: 34,
          isCrit: false,
          inRedline: false,
          pierceLeft: 3,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 2,
          originX: 270,
          originY: 820,
          targetX: 270,
          targetY: 260,
          blastRadius: 26,
          bladePhase: 'outbound',
          hoverTicksLeft: 24,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0,
          returnTotalTicks: 0,
          bladeMaxPierce: 3,
        };
        s.sim.projectiles = [outboundBlade];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(clangSpy).toHaveBeenCalledTimes(1);
        expect(outboundBlade.pierceLeft).toBe(-1);
      }

      // Case C: Same-tick point-blank ridgebreaker fire hitting slag-aegis right in front of muzzle
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = makeSlagAegis(713, 270, s.sim.turret.y - 52, 80, 140);
        s.sim.ashers = [aegis];
        s.aimX = 270;
        s.aimY = aegis.y;
        s.pointerDownLeft = true;
        s.sim.turret.fireCooldown = 0;
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(aegis.shield).toBeLessThan(80);
        expect(clangSpy).toHaveBeenCalledTimes(1);
      }
    });

    it('does NOT trigger pierce-block feedback for non-piercing shots, delayed_mortar, unshielded slag-aegis, tidereel return or 0-pierce hover, or counterSalvo/overheat_blast', () => {
      // 1. Non-piercing shot (ashrain pierceLeft = 0)
      {
        const { s } = createSceneHarness('ashrain');
        s.sim.ashers = [makeSlagAegis(721, 270, 420, 80, 140)];
        s.sim.projectiles = [makeLinearProjectile(821, 270, 444, -1200, 0, 'ashrain', 'rapid_stream')];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);
        expect(clangSpy).not.toHaveBeenCalled();
        expect(hitSpy).toHaveBeenCalled();
      }

      // 2. delayed_mortar AoE detonation
      {
        const { s } = createSceneHarness('cinderlob');
        s.sim.ashers = [makeSlagAegis(722, 270, 420, 80, 140)];
        const mortar: Projectile = {
          id: 822,
          weaponId: 'cinderlob',
          delivery: 'delayed_mortar',
          x: 270,
          y: 420,
          prevX: 270,
          prevY: 450,
          vx: 0,
          vy: -300,
          radius: 8,
          damage: 45,
          baseDamage: 45,
          isCrit: false,
          inRedline: false,
          pierceLeft: 0,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 29,
          originX: 270,
          originY: 820,
          targetX: 270,
          targetY: 420,
          fuseTicks: 30,
          fuseRemainingTicks: 1,
          mortarProgress: 0.96,
          blastRadius: 72,
        };
        s.sim.projectiles = [mortar];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // 3. Unshielded slag-aegis (shield === 0) struck by piercing ridgebreaker
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.sim.ashers = [makeSlagAegis(723, 270, 420, 0, 140)];
        s.sim.projectiles = [makeLinearProjectile(823, 270, 444, -1400, 2, 'ridgebreaker', 'pierce_slug')];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);
        expect(clangSpy).not.toHaveBeenCalled();
        expect(hitSpy).toHaveBeenCalled();
      }

      // 4. tidereel returning_blade in 'return' phase hitting shielded slag-aegis
      {
        const { s } = createSceneHarness('tidereel');
        s.sim.ashers = [makeSlagAegis(724, 270, 420, 80, 140)];
        const returnBlade: Projectile = {
          id: 824,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 400,
          prevX: 270,
          prevY: 380,
          vx: 0,
          vy: 900,
          radius: 14,
          damage: 45,
          baseDamage: 45,
          isCrit: false,
          inRedline: false,
          pierceLeft: 3,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 35,
          originX: 270,
          originY: 820,
          targetX: 270,
          targetY: 320,
          returnStartX: 270,
          returnStartY: 320,
          blastRadius: 26,
          bladePhase: 'return',
          hoverTicksLeft: 0,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0.16,
          returnTotalTicks: 20,
          bladeMaxPierce: 3,
        };
        s.sim.projectiles = [returnBlade];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // 5. tidereel returning_blade in 'hover' phase with pierceLeft === 0 (no remaining pierce to block)
      {
        const { s } = createSceneHarness('tidereel');
        s.sim.ashers = [makeSlagAegis(725, 270, 420, 80, 140)];
        const exhaustedHoverBlade: Projectile = {
          id: 825,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 420,
          prevX: 270,
          prevY: 420,
          vx: 0,
          vy: 0,
          radius: 14,
          damage: 34,
          baseDamage: 34,
          isCrit: false,
          inRedline: false,
          pierceLeft: 0,
          piercedCount: 3,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 20,
          originX: 270,
          originY: 820,
          targetX: 270,
          targetY: 420,
          blastRadius: 28,
          bladePhase: 'hover',
          hoverTicksLeft: 10,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0,
          returnTotalTicks: 0,
          bladeMaxPierce: 3,
        };
        s.sim.projectiles = [exhaustedHoverBlade];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);
        expect(clangSpy).not.toHaveBeenCalled();
        expect(hitSpy).toHaveBeenCalled();
      }

      // 6. Counter-salvo hit & overheat_blast hit must NOT trigger pierce-block
      {
        const { s } = createSceneHarness('ridgebreaker');
        const aegis = makeSlagAegis(726, 270, 620, 80, 140);
        s.sim.ashers = [aegis];
        s.capturePreStepAsherSnapshots();
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.consumeSimEvents([
          {
            type: 'fire',
            tick: 30,
            weaponId: 'ridgebreaker',
            delivery: 'pierce_slug',
            angle: -Math.PI / 2,
            muzzleX: 270,
            muzzleY: 790,
            heatRatio: 1,
            inRedline: false,
          },
          {
            type: 'hit',
            tick: 30,
            targetId: aegis.id,
            x: 270,
            y: 620,
            angle: -Math.PI / 2,
            damage: 25,
            hpDamage: 0,
            shieldDamage: 25,
            armorMitigated: 0,
            isCrit: false,
            hardness: 0.62,
            flashMs: 80,
            piercedCount: 0,
          },
          {
            type: 'overheat_blast',
            tick: 30,
            x: 270,
            y: 820,
            radius: 260,
            hitCount: 1,
          },
          {
            type: 'hit',
            tick: 30,
            targetId: aegis.id,
            x: 270,
            y: 620,
            angle: -Math.PI / 2,
            damage: 20,
            hpDamage: 0,
            shieldDamage: 20,
            armorMitigated: 0,
            isCrit: false,
            hardness: 0.62,
            flashMs: 80,
            piercedCount: 0,
            isCounterSalvo: true,
          },
        ]);
        expect(clangSpy).not.toHaveBeenCalled();
      }
    });

    it('handles multi-hit same-tick edge cases: pierce exhaustion before slag-aegis, remaining pierce after normal enemy, one-shot shielded kill, and dual-shot shield-break', () => {
      // 1. One-shot lethal piercing hit against low-HP shielded slag-aegis (killedThisTick === true, liveAsher === null)
      {
        const { s } = createSceneHarness('ridgebreaker');
        const fragileAegis = makeSlagAegis(741, 270, 420, 10, 10);
        const behind = makeSlagAegis(742, 270, 350, 0, 100);
        s.sim.ashers = [fragileAegis, behind];
        const slug = makeLinearProjectile(841, 270, 444, -1400, 2, 'ridgebreaker', 'pierce_slug');
        slug.damage = 120;
        slug.baseDamage = 120;
        s.sim.projectiles = [slug];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(behind.hp).toBe(100); // pierce was blocked even on lethal shield-break!
        expect(clangSpy).toHaveBeenCalledTimes(1);
      }

      // 2. Single-pierce shot (pierceLeft = 1) hitting unshielded front enemy first -> pierce exhausted before reaching slag-aegis behind it
      {
        const { s } = createSceneHarness('ridgebreaker');
        const front = makeSlagAegis(743, 270, 440, 0, 100);
        const aegis = makeSlagAegis(744, 270, 412, 80, 140);
        s.sim.ashers = [front, aegis];
        s.sim.projectiles = [makeLinearProjectile(842, 270, 464, -3600, 1, 'ridgebreaker', 'pierce_slug')];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(front.hp).toBeLessThan(100);
        expect(aegis.shield).toBeLessThan(80);
        // On aegis, pierceLeft was already 0 after piercing front, so shield did not block any remaining pierce
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // 3. Double-pierce shot (pierceLeft = 2) hitting unshielded front enemy (2->1) then shielded slag-aegis (1>0 -> blocked!)
      {
        const { s } = createSceneHarness('ashlance');
        const front = makeSlagAegis(745, 270, 440, 0, 100);
        const aegis = makeSlagAegis(746, 270, 412, 80, 140);
        const third = makeSlagAegis(747, 270, 384, 0, 100);
        s.sim.ashers = [front, aegis, third];
        s.sim.projectiles = [makeLinearProjectile(843, 270, 464, -4800, 2, 'ashlance', 'escalating_lance')];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);
        expect(front.hp).toBeLessThan(100);
        expect(aegis.shield).toBeLessThan(80);
        expect(third.hp).toBe(100); // blocked by aegis!
        expect(clangSpy).toHaveBeenCalledTimes(1);
        expect(hitSpy).toHaveBeenCalledTimes(1); // only front's hit used generic playHit!
      }

      // 4. Low sampleRate (8000 Hz) clamps all frequencies cleanly via safeFreqHz <= 4000 Hz
      {
        const lowCtx = new MockAudioContext(8000);
        const lowEngine = new ProceduralSoundEngine({ contextFactory: () => lowCtx, seed: 0x32a77 });
        lowEngine.unlock();
        lowCtx.markGraphInitialized();
        expect(lowEngine.playBarrierDeflect()).toBe(true);
        expect(lowEngine.playShieldBlockClang()).toBe(true);
        for (const osc of lowCtx.oscillators) {
          for (const ev of osc.frequency.events) {
            expect(Number.isFinite(ev.value)).toBe(true);
            expect(ev.value).toBeLessThanOrEqual(4000);
            expect(ev.value).toBeGreaterThanOrEqual(20);
          }
        }
        for (const flt of lowCtx.filters) {
          for (const ev of flt.frequency.events) {
            expect(Number.isFinite(ev.value)).toBe(true);
            expect(ev.value).toBeLessThanOrEqual(4000);
            expect(ev.value).toBeGreaterThanOrEqual(20);
          }
        }
        lowEngine.dispose();
      }
    });

    it('guarantees WCAG >= 3.0:1 across #25282f/#2f343e/#333845 and strict 0%..100% 8-bit monotonicity for shield-block ricochet sparks & ring', () => {
      const levels = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.05 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ] as const;

      const { s, fxGfx } = createSceneHarness('ridgebreaker');
      s.accessibility = makeA11y(false, 0);
      const aegis = makeSlagAegis(731, 270, 420, 80, 140);
      s.sim.ashers = [aegis];
      s.sim.projectiles = [makeLinearProjectile(831, 270, 444, -1400, 1, 'ridgebreaker', 'pierce_slug')];
      s.update(100, 17);

      const blockRing = s.impactRings.find(
        (r) => r.active && r.startRadius === 5 && r.endRadius === 22,
      );
      expect(blockRing).toBeDefined();
      const savedRingColor = blockRing!.color;
      const ringX = blockRing!.x;
      const ringY = blockRing!.y;
      blockRing!.active = false;

      // Verify sparks alone across all 3 surfaces & 5 Flash levels
      const sparkMinLumByBg = new Map<number, number[]>();
      for (const bg of SURFACES_3) sparkMinLumByBg.set(bg, []);

      for (const lvl of levels) {
        s.accessibility = makeA11y(lvl.flashEnabled, lvl.flashIntensity);
        fxGfx.clear();
        s.renderWorld(1);
        const tris = fxGfx.triangles.filter((t) => {
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.abs(cy - ringY) <= 32;
        });
        expect(tris.length).toBeGreaterThanOrEqual(12);
        if (!lvl.flashEnabled) {
          expect(tris.every((t) => t.color === 0x5ea3cc)).toBe(true);
        }
        for (const bg of SURFACES_3) {
          let minCr = Number.POSITIVE_INFINITY;
          let minLum = Number.POSITIVE_INFINITY;
          for (const tri of tris) {
            const cr = blendedContrast8Bit(tri.color, tri.alpha, bg);
            const lum = blendedLuminance8Bit(tri.color, tri.alpha, bg);
            if (cr < minCr) minCr = cr;
            if (lum < minLum) minLum = lum;
          }
          expect(minCr, `shield-block spark CR >= 3.0 bg=${bg.toString(16)} fi=${lvl.flashIntensity}`).toBeGreaterThanOrEqual(3.0);
          sparkMinLumByBg.get(bg)!.push(minLum);
        }
      }
      for (const bg of SURFACES_3) {
        const lums = sparkMinLumByBg.get(bg)!;
        for (let i = 1; i < lums.length; i += 1) {
          expect(lums[i]!).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
        }
      }

      // Verify ring alone across 5 Flash levels
      for (const p of s.particles) p.active = false;
      blockRing!.active = true;
      blockRing!.color = savedRingColor;
      const ringLums: number[] = [];
      for (const lvl of levels) {
        s.accessibility = makeA11y(lvl.flashEnabled, lvl.flashIntensity);
        fxGfx.clear();
        s.renderWorld(1);
        const tri = fxGfx.triangles.find((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.hypot(cx - ringX, cy - ringY) <= 28;
        });
        expect(tri).toBeDefined();
        expect(blendedContrast8Bit(tri!.color, tri!.alpha, SURFACE_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        ringLums.push(blendedLuminance8Bit(tri!.color, tri!.alpha, SURFACE_ASPHALT_HEX));
      }
      for (let i = 1; i < ringLums.length; i += 1) {
        expect(ringLums[i]!).toBeGreaterThanOrEqual(ringLums[i - 1]! - 1e-6);
      }
    });
  });

  // ── 4. Zero-GC & Bounded Caps Under Dense Multi-Hit Bursts ──────────────
  describe('Zero-GC Backing Buffer Reuse & Dense Burst Caps', () => {
    it('caps particles/rings cleanly under dense 16-hit pierce-block + 10-hit barrier-deflect bursts and reuses prePierceBlockShieldIds Int32Array cleanly across lifecycle resets', () => {
      const { s } = createSceneHarness('ridgebreaker');
      s.accessibility = makeA11y(true, 1.0);
      expect(s.prePierceBlockShieldIds).toBeInstanceOf(Int32Array);
      const backingBufRef = s.prePierceBlockShieldIds;

      // Dense 16 shielded slag-aegis enemies hit simultaneously by 16 piercing projectiles
      const ashers: Asher[] = [];
      const projs: Projectile[] = [];
      for (let i = 0; i < 16; i += 1) {
        const x = 90 + (i % 8) * 50;
        const y = 300 + Math.floor(i / 8) * 120;
        ashers.push(makeSlagAegis(900 + i, x, y, 80, 140));
        projs.push(makeLinearProjectile(1000 + i, x, y + 24, -1400, 1, 'ridgebreaker', 'pierce_slug'));
      }
      s.sim.ashers = ashers;
      s.sim.projectiles = projs;
      s.update(100, 17);

      expect(s.prePierceBlockShieldIds).toBe(backingBufRef);
      const activeBlockRings = s.impactRings.filter(
        (r) => r.active && r.startRadius === 5 && r.endRadius === 22,
      );
      const activeBlockSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(activeBlockRings.length).toBeLessThanOrEqual(5);
      expect(activeBlockSparks.length).toBeLessThanOrEqual(7 * 6);

      // Dense 10 zero-damage barrier deflects in a single tick stay capped <= 4 bursts (<= 4 rings, <= 24 deflect sparks)
      resetSceneFx(s);
      const barrierEvents: SimEvent[] = [];
      for (let i = 0; i < 10; i += 1) {
        barrierEvents.push({
          type: 'turret_hit',
          tick: 50,
          targetId: 1100 + i,
          damage: 0,
          remainingHp: s.sim.hp,
          sourceX: 90 + i * 38,
          sourceY: DEFENSE_LINE_Y - 10,
          attackKind: 'breach',
        });
      }
      s.consumeSimEvents(barrierEvents);
      const activeBarrierRings = s.impactRings.filter(
        (r) => r.active && r.startRadius === 10 && r.endRadius === 44,
      );
      const activeBarrierSparks = s.particles.filter(
        (p) => p.active && p.kind === 'spark' && Math.abs(p.y - (DEFENSE_LINE_Y - 2)) < 1,
      );
      expect(activeBarrierRings.length).toBeLessThanOrEqual(4);
      expect(activeBarrierSparks.length).toBeLessThanOrEqual(24);
      expect(s.handledTurretHitAudioEventsScratch.length).toBe(0);
      expect(s.handledHitAudioEventsScratch.length).toBe(0);

      // Lifecycle hooks clear prePierceBlockShieldCount & scratch arrays while keeping backing Int32Array
      s.sim.ashers = [makeSlagAegis(1200, 270, 400, 60, 100)];
      s.capturePreStepAsherSnapshots();
      expect(s.prePierceBlockShieldCount).toBe(1);

      s.enterUpgradePhase();
      expect(s.prePierceBlockShieldCount).toBe(0);
      expect(s.prePierceBlockShieldIds).toBe(backingBufRef);

      s.sim.ashers = [makeSlagAegis(1201, 270, 400, 60, 100)];
      s.capturePreStepAsherSnapshots();
      expect(s.prePierceBlockShieldCount).toBe(1);

      s.freezeEndPhaseVisuals('victory');
      expect(s.prePierceBlockShieldCount).toBe(0);
      expect(s.prePierceBlockShieldIds).toBe(backingBufRef);

      s.sim.ashers = [makeSlagAegis(1202, 270, 400, 60, 100)];
      s.capturePreStepAsherSnapshots();
      s.startNewRun(20260333);
      expect(s.prePierceBlockShieldCount).toBe(0);
      expect(s.prePierceBlockShieldIds).toBe(backingBufRef);

      s.events.emit('shutdown');
      expect(s.prePierceBlockShieldCount).toBe(0);
    });

    it('[R32-A R1 Review P1 #1] never false-triggers clang or steals piercing snapshots on Batch 1 secondary hits (#35/#42/#56/#28/#55) or Base-20 Corpse Shrapnel', () => {
      const makeHitEv = (
        targetId: number,
        x: number,
        y: number,
        angle: number,
        piercedCount = 0,
      ): SimEvent => ({
        type: 'hit',
        tick: 12,
        targetId,
        x,
        y,
        damage: 24,
        isCrit: false,
        shieldDamage: 18,
        hpDamage: 6,
        armorMitigated: 6,
        hardness: 0.62,
        piercedCount,
        angle,
        flashMs: 65,
      });

      // 1. #56 Arc Pylon Pulse (hit + arc_chain) within 25px of a consumed piercing projectile must NOT
      //    trigger clang AND must NOT steal the piercing projectile's snapshot from its real target later in events[].
      {
        const { s } = createSceneHarness('ridgebreaker');
        const pylonTarget = makeSlagAegis(901, 295, 420, 80, 120);
        const realTarget = makeSlagAegis(902, 270, 390, 80, 120);
        s.sim.ashers = [pylonTarget, realTarget];
        s.capturePreStepAsherSnapshots();
        const slug = makeLinearProjectile(951, 270, 412, -1400, 2, 'ridgebreaker', 'pierce_slug');
        // Seed preStepProjectiles directly as if slug was alive before stepSim and consumed on realTarget
        (s as unknown as {
          preStepProjectiles: Array<Record<string, unknown>>;
          preStepProjectileCount: number;
          preStepProjById: Map<number, Record<string, unknown>>;
        }).preStepProjectiles = [
          {
            id: slug.id,
            x: 270,
            y: 412,
            vx: 0,
            vy: -1400,
            inRedline: false,
            hitsRemaining: 3,
            matchRadius: 52,
            preHitIdsRef: slug.hitIds,
            preHitIdsLen: 0,
            canBePierceBlocked: true,
            pierceLeft: 2,
            prePiercedCount: 0,
            minNextPiercedCount: 0,
          },
        ];
        (s as unknown as { preStepProjectileCount: number }).preStepProjectileCount = 1;
        s.sim.projectiles = []; // consumed

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.consumeSimEvents([
          // Pylon pulse hit on pylonTarget (25px right of slug path) + arc_chain
          makeHitEv(901, 295, 420, 0, 0),
          {
            type: 'arc_chain',
            tick: 12,
            fromX: 220,
            fromY: 420,
            toX: 295,
            toY: 420,
            damage: 24,
            viaPylon: true,
          },
          // Real linear slug hit on realTarget directly on slug path (270, 390), angle -PI/2
          makeHitEv(902, 270, 390, -Math.PI / 2, 0),
        ]);
        // Only the real slug hit clangs; pylon pulse uses generic playHit and never steals slug snapshot
        expect(clangSpy).toHaveBeenCalledTimes(1);
        expect(hitSpy).toHaveBeenCalledTimes(1);
      }

      // 2. #42 Arc Anchor Chain + #35 Collinear Overkill Cone Blast + #28 Ember Detonate: ZERO false clang
      {
        const { s } = createSceneHarness('ridgebreaker');
        const aegisArc = makeSlagAegis(911, 285, 410, 80, 120);
        const aegisOverkill = makeSlagAegis(912, 270, 385, 80, 120);
        const aegisEmber = makeSlagAegis(913, 255, 405, 80, 120);
        s.sim.ashers = [aegisArc, aegisOverkill, aegisEmber];
        s.capturePreStepAsherSnapshots();
        const slug = makeLinearProjectile(952, 270, 415, -1800, 2, 'ridgebreaker', 'pierce_slug');
        (s as unknown as {
          preStepProjectiles: Array<Record<string, unknown>>;
          preStepProjectileCount: number;
        }).preStepProjectiles = [
          {
            id: slug.id,
            x: 270,
            y: 415,
            vx: 0,
            vy: -1800,
            inRedline: false,
            hitsRemaining: 3,
            matchRadius: 52,
            preHitIdsRef: slug.hitIds,
            preHitIdsLen: 0,
            canBePierceBlocked: true,
            pierceLeft: 2,
            prePiercedCount: 0,
            minNextPiercedCount: 0,
          },
        ];
        (s as unknown as { preStepProjectileCount: number }).preStepProjectileCount = 1;
        s.sim.projectiles = [];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.consumeSimEvents([
          // #42 arc anchor chain
          makeHitEv(911, 285, 410, -Math.PI / 4, 0),
          {
            type: 'arc_chain',
            tick: 12,
            fromX: 240,
            fromY: 440,
            toX: 285,
            toY: 410,
            damage: 24,
            viaPylon: false,
          },
          // #35 collinear overkill cone blast directly behind killed front enemy at (270, 410)
          {
            type: 'kill',
            tick: 12,
            targetId: 910,
            kind: 'crawler',
            x: 270,
            y: 410,
            radius: 15,
            reward: 5,
            isBoss: false,
            isCrit: false,
            isSplit: false,
            overkillDamage: 30,
            angle: -Math.PI / 2,
          },
          makeHitEv(912, 270, 385, -Math.PI / 2, 0),
          {
            type: 'overkill_blast',
            tick: 12,
            x: 270,
            y: 410,
            radiusPx: 65,
            damage: 24,
            hitCount: 1,
            angle: -Math.PI / 2,
          },
          // #28 ember detonate
          makeHitEv(913, 255, 405, Math.PI, 0),
          {
            type: 'ember_detonate',
            tick: 12,
            x: 260,
            y: 405,
            radiusPx: 54,
            charges: 4,
            damage: 24,
            hitCount: 1,
          },
        ]);
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // 3. #55 Shoulder Autocannon Sentry tick-1 shot (pierce=0) near turret fire ray must NOT clang
      {
        const { s } = createSceneHarness('ridgebreaker');
        const aegis = makeSlagAegis(921, 274, 790, 80, 120);
        s.sim.ashers = [aegis];
        s.capturePreStepAsherSnapshots();
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.consumeSimEvents([
          {
            type: 'fire',
            tick: 12,
            muzzleX: 270,
            muzzleY: 826,
            angle: -Math.PI / 2,
            heatRatio: 0.3,
            inRedline: false,
            weaponId: 'ridgebreaker',
            delivery: 'pierce_slug',
          },
          {
            type: 'deployable_fire',
            tick: 12,
            deployableId: 1,
            kind: 'shoulder_autocannon',
            x: 190,
            y: 820,
            targetX: 274,
            targetY: 790,
          },
          makeHitEv(921, 274, 790, Math.atan2(790 - 820, 274 - 190), 0),
        ]);
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // 4. Base-20 Corpse Shrapnel (both off-axis AND strictly collinear behind killed enemy) must NOT clang
      {
        const { s } = createSceneHarness('ridgebreaker');
        const frontVictim = makeSlagAegis(930, 270, 412, 0, 10);
        const collinearAegis = makeSlagAegis(931, 270, 388, 80, 120);
        const offAxisAegis = makeSlagAegis(932, 302, 412, 80, 120);
        s.sim.ashers = [frontVictim, collinearAegis, offAxisAegis];
        s.capturePreStepAsherSnapshots();
        const slug = makeLinearProjectile(953, 270, 420, -1800, 2, 'ridgebreaker', 'pierce_slug');
        (s as unknown as {
          preStepProjectiles: Array<Record<string, unknown>>;
          preStepProjectileCount: number;
        }).preStepProjectiles = [
          {
            id: slug.id,
            x: 270,
            y: 420,
            vx: 0,
            vy: -1800,
            inRedline: false,
            hitsRemaining: 3,
            matchRadius: 52,
            preHitIdsRef: slug.hitIds,
            preHitIdsLen: 0,
            canBePierceBlocked: true,
            pierceLeft: 2,
            prePiercedCount: 0,
            minNextPiercedCount: 0,
          },
        ];
        (s as unknown as { preStepProjectileCount: number }).preStepProjectileCount = 1;
        s.sim.projectiles = [];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.consumeSimEvents([
          // Primary slug kills frontVictim at piercedCount=0
          {
            type: 'hit',
            tick: 12,
            targetId: 930,
            x: 270,
            y: 412,
            damage: 60,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 10,
            armorMitigated: 0,
            hardness: 0.2,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'kill',
            tick: 12,
            targetId: 930,
            kind: 'crawler',
            x: 270,
            y: 412,
            radius: 15,
            reward: 5,
            isBoss: false,
            isCrit: false,
            isSplit: false,
            overkillDamage: 50,
            angle: -Math.PI / 2,
          },
          // Base-20 corpse shrapnel always emits piercedCount=0 (even when collinear behind frontVictim!)
          makeHitEv(931, 270, 388, -Math.PI / 2, 0),
          makeHitEv(932, 302, 412, 0, 0),
        ]);
        expect(clangSpy).not.toHaveBeenCalled();
      }
    });

    it('[R32-A R1 Review P1 #2 + P2 + Dual-Shot + Boss Zero-Damage] handles exhausted-pierce ricochet bounce, remaining-pierce ricochet, #21 redline extra pierce, dual-shot shield-break, and Boss zero-damage barrier deflect', () => {
      // 1. Exhausted-pierce linear projectile bouncing via ricochet off slag-aegis (remains alive at aegis pos) -> NO clang
      {
        const { s } = createSceneHarness('ridgebreaker');
        const front = { ...makeSlagAegis(940, 270, 500, 0, 100), kbResist: 1 };
        const aegis = { ...makeSlagAegis(941, 270, 400, 80, 140), kbResist: 1 };
        // ricochetWorldRadius = 100*0.75 = 75px; center-to-center reach = 75 + 21 + 21 = 117px.
        // dist(aegis, sideTarget) = hypot(80, 10) = 80.6 <= 117; dist(front, sideTarget) = hypot(80, 110) = 136 > 117.
        const sideTarget = { ...makeSlagAegis(942, 350, 390, 0, 100), kbResist: 1 };
        s.sim.ashers = [front, aegis, sideTarget];
        s.sim.cardMods.ricochetBounces = 1;
        s.sim.cardMods.ricochetSearchRadius = 100;
        const proj = makeLinearProjectile(960, 270, 520, -7800, 1, 'ridgebreaker', 'pierce_slug');
        proj.bouncesLeft = 1;
        s.sim.projectiles = [proj];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(front.hp).toBeLessThan(100);
        expect(aegis.shield).toBeLessThan(80);
        // Confirm projectile bounced off aegis and remained alive (precondition for R1 P1 #2!)
        expect(s.sim.projectiles.some((p) => p.id === 960 && p.bouncedCount >= 1)).toBe(true);
        // Pierce was exhausted on front (1 -> 0) BEFORE reaching aegis; bouncing off aegis must NOT clang!
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // 2. Remaining-pierce linear projectile bouncing via ricochet off slag-aegis (pierceLeft=2 -> 1 at aegis) -> CLANG
      {
        const { s } = createSceneHarness('ashlance');
        const front = { ...makeSlagAegis(943, 270, 500, 0, 100), kbResist: 1 };
        const aegis = { ...makeSlagAegis(944, 270, 400, 80, 140), kbResist: 1 };
        const sideTarget = { ...makeSlagAegis(945, 350, 390, 0, 100), kbResist: 1 };
        s.sim.ashers = [front, aegis, sideTarget];
        s.sim.cardMods.ricochetBounces = 1;
        s.sim.cardMods.ricochetSearchRadius = 100;
        const proj = makeLinearProjectile(961, 270, 520, -7800, 2, 'ashlance', 'escalating_lance');
        proj.bouncesLeft = 1;
        s.sim.projectiles = [proj];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(front.hp).toBeLessThan(100);
        expect(aegis.shield).toBeLessThan(80);
        expect(s.sim.projectiles.some((p) => p.id === 961 && p.bouncedCount >= 1)).toBe(true);
        expect(clangSpy).toHaveBeenCalledTimes(1);
      }

      // 3. Tick-1 point-blank #21 Redline Governor (+1 pierce in redline) on pierce=0 ashrain:
      //    outside redline (inRedline=false) -> NO clang; inside redline (inRedline=true) -> CLANG
      {
        const { s } = createSceneHarness('ashrain');
        const aegis = makeSlagAegis(946, 270, 795, 80, 120);
        s.sim.ashers = [aegis];
        s.sim.turret.spec = { ...s.sim.turret.spec, pierce: 0 };
        s.sim.expansionMods = {
          ...(s.sim.expansionMods ?? ({} as NonNullable<typeof s.sim.expansionMods>)),
          hasRedlineGovernor: true,
          redlineGovPierceBonus: 1,
        };
        s.capturePreStepAsherSnapshots();
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.consumeSimEvents([
          {
            type: 'fire',
            tick: 14,
            muzzleX: 270,
            muzzleY: 826,
            angle: -Math.PI / 2,
            heatRatio: 0.35,
            inRedline: false,
            weaponId: 'ashrain',
            delivery: 'rapid_stream',
          },
          {
            type: 'hit',
            tick: 14,
            targetId: 946,
            x: 270,
            y: 795,
            damage: 24,
            isCrit: false,
            shieldDamage: 24,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.62,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
        ]);
        expect(clangSpy).not.toHaveBeenCalled();

        s.capturePreStepAsherSnapshots();
        s.consumeSimEvents([
          {
            type: 'fire',
            tick: 15,
            muzzleX: 270,
            muzzleY: 826,
            angle: -Math.PI / 2,
            heatRatio: 0.8,
            inRedline: true,
            weaponId: 'ashrain',
            delivery: 'rapid_stream',
          },
          {
            type: 'hit',
            tick: 15,
            targetId: 946,
            x: 270,
            y: 795,
            damage: 24,
            isCrit: false,
            shieldDamage: 24,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.62,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
        ]);
        expect(clangSpy).toHaveBeenCalledTimes(1);
      }

      // 4. Dual-shot same-tick shield-break: shot 1 breaks shield (shieldDamage > 0 -> clang),
      //    shot 2 hits unshielded hull in the same tick (shieldDamage === 0 -> generic playHit, NO clang)
      {
        const { s } = createSceneHarness('ridgebreaker');
        const aegis = makeSlagAegis(947, 270, 420, 10, 140);
        s.sim.ashers = [aegis];
        const slug1 = makeLinearProjectile(962, 270, 444, -1400, 2, 'ridgebreaker', 'pierce_slug');
        slug1.damage = 35;
        slug1.baseDamage = 35;
        const slug2 = makeLinearProjectile(963, 270, 448, -1400, 2, 'ridgebreaker', 'pierce_slug');
        slug2.damage = 35;
        slug2.baseDamage = 35;
        s.sim.projectiles = [slug1, slug2];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);
        expect(aegis.shield).toBe(0);
        expect(aegis.hp).toBeLessThan(140);
        expect(clangSpy).toHaveBeenCalledTimes(1);
        expect(hitSpy).toHaveBeenCalledTimes(1);
      }

      // 5. Zero-damage Boss melee & Boss ranged_barrage barrier deflect: light shake <= 2.1, breachFlashMs === 0, playBarrierDeflect()
      for (const attackKind of ['melee', 'barrage'] as const) {
        const { s } = createSceneHarness('ashrain');
        const boss: Asher = {
          ...makeSlagAegis(948, 270, attackKind === 'melee' ? DEFENSE_LINE_Y : 360, 0, 500),
          isBoss: true,
          kind: 'tidebringer-ironspine',
        };
        s.sim.ashers = [boss];
        s.breachFlashMs = 0;
        const deflectSpy = vi.spyOn(s.soundEngine, 'playBarrierDeflect');
        const turretHitSpy = vi.spyOn(s.soundEngine, 'playTurretHit');
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 20,
            targetId: 948,
            damage: 0,
            remainingHp: s.sim.hp,
            sourceX: 270,
            sourceY: boss.y,
            attackKind,
          },
        ]);
        expect(s.breachFlashMs).toBe(0);
        expect(s.tickPendingShakeMag).toBeLessThanOrEqual(2.1);
        expect(deflectSpy).toHaveBeenCalledTimes(1);
        expect(turretHitSpy).not.toHaveBeenCalled();
        const deflectRing = s.impactRings.find(
          (r) => r.active && r.startRadius === 10 && r.endRadius === 44 && Math.abs(r.y - DEFENSE_LINE_Y) < 1,
        );
        expect(deflectRing).toBeDefined();
      }
    });

    it('[R32-A R2 Review P1 #1/#2 + P2 #1/#2/#3] guards against unstepped ricochet childProj hijack, tick-1 shrapnel clang, crossing snap shadow, sentry hijack, and pylon/ember overshoot', () => {
      // P1 #1A: tidereel return-phase + Ricochet hitting shielded slag-aegis -> ricochet child spawns while blade 980 remains alive, NO clang
      {
        const { s } = createSceneHarness('tidereel');
        const aegis = { ...makeSlagAegis(970, 270, 420, 80, 140), kbResist: 1 };
        const sideTarget = { ...makeSlagAegis(971, 345, 415, 0, 120), kbResist: 1 };
        s.sim.ashers = [aegis, sideTarget];
        s.sim.turret.fireCooldown = 10;
        s.sim.cardMods.ricochetBounces = 1;
        s.sim.cardMods.ricochetSearchRadius = 110;
        const blade: Projectile = {
          ...makeLinearProjectile(980, 270, 405, 1600, 3, 'tidereel', 'returning_blade'),
          bouncesLeft: 1,
          bladePhase: 'return',
          bladeMaxPierce: 3,
          hoverTicksLeft: 0,
          returnTotalTicks: 20,
          returnProgress: 0.16,
          returnStartX: 270,
          returnStartY: 320,
          targetX: 270,
          targetY: 320,
        };
        s.sim.projectiles = [blade];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(aegis.shield).toBeLessThan(80);
        // Confirm blade 980 stayed alive AND unstepped ricochet child spawned (proves distSq < bestLiveDistSq & lifeTicks <= 0 skip!)
        expect(s.sim.projectiles.some((p) => p.id === 980)).toBe(true);
        expect(s.sim.projectiles.some((p) => p.isRicochetShot === true && p.lifeTicks === 0)).toBe(true);
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // P1 #1B: linear pierceLeft=1 + Ricochet + Base-20 Corpse Shrapnel killing front overlapped by shielded slag-aegis
      // so childProj spawns at distSq === 0 from aegis's swept hit -> NO clang
      {
        const { s } = createSceneHarness('ridgebreaker');
        const front = { ...makeSlagAegis(972, 270, 480, 0, 15), kbResist: 1 };
        const aegis = { ...makeSlagAegis(973, 270, 478, 80, 140), kbResist: 1 };
        const sideTarget = { ...makeSlagAegis(974, 345, 475, 0, 120), kbResist: 1 };
        s.sim.ashers = [front, aegis, sideTarget];
        s.sim.turret.fireCooldown = 10;
        s.sim.cardMods.ricochetBounces = 1;
        s.sim.cardMods.ricochetSearchRadius = 110;
        s.sim.cardMods.corpseShrapnelRadius = 90;
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.8;
        const proj = makeLinearProjectile(981, 270, 505, -7200, 1, 'ridgebreaker', 'pierce_slug');
        proj.bouncesLeft = 1;
        proj.damage = 40;
        proj.baseDamage = 40;
        s.sim.projectiles = [proj];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(front.hp).toBeLessThanOrEqual(0);
        expect(aegis.shield).toBeLessThan(80);
        // Confirm unstepped ricochet child was spawned at front's swept hit point (distSq === 0 to aegis's swept hit!)
        expect(s.sim.projectiles.some((p) => p.isRicochetShot === true && p.lifeTicks === 0)).toBe(true);
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // P1 #2: Tick-1 point-blank lethal shield-break (ridgebreaker + Base-20 Corpse Shrapnel) against two stacked shielded slag-aegis
      // -> 1 clang (for aegis1) and 1 generic playHit (for aegis2's shrapnel), NOT 2 clangs!
      {
        const { s } = createSceneHarness('ridgebreaker');
        const aegis1 = { ...makeSlagAegis(975, 270, 792, 10, 10), kbResist: 1 };
        const aegis2 = { ...makeSlagAegis(976, 270, 756, 80, 140), kbResist: 1 };
        s.sim.ashers = [aegis1, aegis2];
        s.sim.cardMods.corpseShrapnelRadius = 90;
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.8;
        s.capturePreStepAsherSnapshots();
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.consumeSimEvents([
          {
            type: 'fire',
            tick: 21,
            muzzleX: 270,
            muzzleY: 826,
            angle: -Math.PI / 2,
            heatRatio: 0.3,
            inRedline: false,
            weaponId: 'ridgebreaker',
            delivery: 'pierce_slug',
          },
          {
            type: 'hit',
            tick: 21,
            targetId: 975,
            x: 270,
            y: 792,
            damage: 45,
            isCrit: false,
            shieldDamage: 10,
            hpDamage: 35,
            armorMitigated: 0,
            hardness: 0.62,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'kill',
            tick: 21,
            targetId: 975,
            kind: 'slag-aegis',
            x: 270,
            y: 792,
            radius: 21,
            reward: 12,
            isBoss: false,
            isCrit: false,
            isSplit: false,
            overkillDamage: 25,
            angle: -Math.PI / 2,
          },
          // Collinear Base-20 corpse shrapnel onto aegis2 directly behind aegis1 (fwd = 70 <= 96!)
          {
            type: 'hit',
            tick: 21,
            targetId: 976,
            x: 270,
            y: 756,
            damage: 20,
            isCrit: false,
            shieldDamage: 20,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.62,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
        ]);
        expect(clangSpy).toHaveBeenCalledTimes(1);
        expect(hitSpy).toHaveBeenCalledTimes(1);
      }

      // P2 #1: Closer unaligned consumed snap does NOT shadow aligned consumed piercing snap in Step 2
      {
        const { s } = createSceneHarness('ridgebreaker');
        const aegis = makeSlagAegis(977, 270, 420, 80, 140);
        s.sim.ashers = [aegis];
        s.capturePreStepAsherSnapshots();
        const unalignedSnap = makeLinearProjectile(982, 268, 420, 1400, 2, 'ridgebreaker', 'pierce_slug');
        const alignedSnap = makeLinearProjectile(983, 270, 422, -1400, 2, 'ridgebreaker', 'pierce_slug');
        (s as unknown as {
          preStepProjectiles: Array<Record<string, unknown>>;
          preStepProjectileCount: number;
        }).preStepProjectiles = [
          {
            id: unalignedSnap.id,
            x: 268,
            y: 420,
            vx: 1400,
            vy: 0,
            inRedline: false,
            hitsRemaining: 3,
            matchRadius: 52,
            preHitIdsRef: unalignedSnap.hitIds,
            preHitIdsLen: 0,
            canBePierceBlocked: true,
            pierceLeft: 2,
            prePiercedCount: 0,
            minNextPiercedCount: 0,
          },
          {
            id: alignedSnap.id,
            x: 270,
            y: 423,
            vx: 0,
            vy: -1400,
            inRedline: false,
            hitsRemaining: 3,
            matchRadius: 52,
            preHitIdsRef: alignedSnap.hitIds,
            preHitIdsLen: 0,
            canBePierceBlocked: true,
            pierceLeft: 2,
            prePiercedCount: 0,
            minNextPiercedCount: 0,
          },
        ];
        (s as unknown as { preStepProjectileCount: number }).preStepProjectileCount = 2;
        s.sim.projectiles = [];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.consumeSimEvents([
          {
            type: 'hit',
            tick: 22,
            targetId: 977,
            x: 270,
            y: 420,
            damage: 32,
            isCrit: false,
            shieldDamage: 32,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.62,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
        ]);
        expect(clangSpy).toHaveBeenCalledTimes(1);
      }

      // P2 #2: #55 shoulder sentry deployable_fire must NOT hijack a real Step-2 consumed #29 banked piercing shot 200px up-road
      {
        const { s } = createSceneHarness('ridgebreaker');
        const aegis = makeSlagAegis(978, 120, 510, 80, 140);
        s.sim.ashers = [aegis];
        s.capturePreStepAsherSnapshots();
        const bankAngle = Math.atan2(510 - 710, 120 - 34);
        const bankedSpeed = 1400;
        const bankedSnap = makeLinearProjectile(984, 115, 520, -1400, 2, 'ridgebreaker', 'pierce_slug');
        (s as unknown as {
          preStepProjectiles: Array<Record<string, unknown>>;
          preStepProjectileCount: number;
        }).preStepProjectiles = [
          {
            id: bankedSnap.id,
            x: 120 - Math.cos(bankAngle) * 12,
            y: 510 - Math.sin(bankAngle) * 12,
            vx: Math.cos(bankAngle) * bankedSpeed,
            vy: Math.sin(bankAngle) * bankedSpeed,
            inRedline: true,
            hitsRemaining: 3,
            matchRadius: 52,
            preHitIdsRef: bankedSnap.hitIds,
            preHitIdsLen: 0,
            canBePierceBlocked: true,
            pierceLeft: 2,
            prePiercedCount: 0,
            minNextPiercedCount: 0,
          },
        ];
        (s as unknown as { preStepProjectileCount: number }).preStepProjectileCount = 1;
        s.sim.projectiles = [];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.consumeSimEvents([
          {
            type: 'deployable_fire',
            tick: 23,
            deployableId: 1,
            kind: 'shoulder_autocannon',
            x: 34,
            y: 710,
            targetX: 120,
            targetY: 510,
          },
          {
            type: 'hit',
            tick: 23,
            targetId: 978,
            x: 120,
            y: 510,
            damage: 36,
            isCrit: false,
            shieldDamage: 36,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.62,
            piercedCount: 0,
            angle: bankAngle,
            flashMs: 65,
          },
        ]);
        expect(clangSpy).toHaveBeenCalledTimes(1);
      }

      // P2 #3: Zero-damage arc_chain pylon hop & overshot ember_detonate hitCount must NOT suppress primary pierce-block clang
      {
        const { s } = createSceneHarness('ridgebreaker');
        const aegis = makeSlagAegis(979, 270, 420, 80, 140);
        s.sim.ashers = [aegis];
        s.capturePreStepAsherSnapshots();
        const slug = makeLinearProjectile(985, 270, 430, -1400, 2, 'ridgebreaker', 'pierce_slug');
        (s as unknown as {
          preStepProjectiles: Array<Record<string, unknown>>;
          preStepProjectileCount: number;
        }).preStepProjectiles = [
          {
            id: slug.id,
            x: 270,
            y: 430,
            vx: 0,
            vy: -1400,
            inRedline: false,
            hitsRemaining: 3,
            matchRadius: 52,
            preHitIdsRef: slug.hitIds,
            preHitIdsLen: 0,
            canBePierceBlocked: true,
            pierceLeft: 2,
            prePiercedCount: 0,
            minNextPiercedCount: 0,
          },
        ];
        (s as unknown as { preStepProjectileCount: number }).preStepProjectileCount = 1;
        s.sim.projectiles = [];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.consumeSimEvents([
          // Primary vertical ridgebreaker hit on carrier aegis at (270, 420)
          {
            type: 'hit',
            tick: 24,
            targetId: 979,
            x: 270,
            y: 420,
            damage: 32,
            isCrit: false,
            shieldDamage: 32,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.62,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          // Zero-damage arc_chain hop to pylon at same coordinates
          {
            type: 'arc_chain',
            tick: 24,
            fromX: 220,
            fromY: 420,
            toX: 270,
            toY: 420,
            damage: 0,
            viaPylon: true,
          },
          // Ember detonation on carrier with overshot hitCount (2 instead of 1)
          {
            type: 'hit',
            tick: 24,
            targetId: 979,
            x: 270,
            y: 420,
            damage: 18,
            isCrit: false,
            shieldDamage: 18,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.62,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'ember_detonate',
            tick: 24,
            x: 270,
            y: 420,
            radiusPx: 54,
            charges: 4,
            damage: 18,
            hitCount: 2,
          },
        ]);
        expect(clangSpy).toHaveBeenCalledTimes(1);
      }
    });

    it('[R32-A R3 Review Findings 1/2/4] enforces Step 1 live minNextPiercedCount + liveStateBlocked, deducts surviving tick-1 projectiles from sameTickFireRays, and covers mawbore outer pellets', () => {
      // Finding 1A: living linear pierceLeft=2 + Base-20 Corpse Shrapnel breaks aegis shield=15 before proj arrives -> proj survives unblocked, NO clang
      {
        const { s } = createSceneHarness('ridgebreaker');
        const front = {
          ...makeSlagAegis(990, 270, 440, 0, 15),
          maxHp: 50,
          radius: 15,
          kbResist: 1,
        };
        const aegis = {
          ...makeSlagAegis(991, 270, 410, 15, 140),
          radius: 21,
          kbResist: 1,
        };
        s.sim.ashers = [front, aegis];
        s.sim.turret.fireCooldown = 10;
        s.sim.cardMods.corpseShrapnelRadius = 90;
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.8;
        const proj = makeLinearProjectile(1001, 270, 464, -4800, 2, 'ridgebreaker', 'pierce_slug');
        proj.damage = 40;
        proj.baseDamage = 40;
        s.sim.projectiles = [proj];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(front.hp).toBeLessThanOrEqual(0);
        expect(aegis.shield).toBe(0);
        expect(aegis.hp).toBeLessThan(140);
        expect(s.sim.projectiles.some((p) => p.id === 1001 && p.pierceLeft >= 0)).toBe(true);
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // Finding 1B (variant 1): tidereel outbound blade + Corpse Shrapnel breaks aegis shield=15 before blade arrives -> blade survives (pierceLeft >= 0), NO clang
      {
        const { s } = createSceneHarness('tidereel');
        const front = {
          ...makeSlagAegis(992, 270, 440, 0, 15),
          maxHp: 50,
          radius: 15,
          kbResist: 1,
        };
        const aegis = {
          ...makeSlagAegis(993, 270, 410, 15, 140),
          radius: 21,
          kbResist: 1,
        };
        s.sim.ashers = [front, aegis];
        s.sim.turret.fireCooldown = 10;
        s.sim.cardMods.corpseShrapnelRadius = 90;
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.8;
        const blade: Projectile = {
          ...makeLinearProjectile(1002, 270, 464, -4800, 3, 'tidereel', 'returning_blade'),
          bladePhase: 'outbound',
          bladeMaxPierce: 3,
          damage: 40,
          baseDamage: 40,
          targetX: 270,
          targetY: 200,
        };
        s.sim.projectiles = [blade];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(front.hp).toBeLessThanOrEqual(0);
        expect(aegis.shield).toBe(0);
        expect(s.sim.projectiles.some((p) => p.id === 1002 && p.pierceLeft >= 0)).toBe(true);
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // Finding 1B (variant 2): tidereel outbound blade + Corpse Shrapnel leaves shield>0 (80->40), then blade is blocked (pierceLeft < 0)
      // -> shrapnel must NOT steal clang; exactly 1 clang fires on the real blocked blade hit (and generic playHit runs for front + shrapnel)
      {
        const { s } = createSceneHarness('tidereel');
        const front = {
          ...makeSlagAegis(994, 270, 440, 0, 15),
          maxHp: 50,
          radius: 15,
          kbResist: 1,
        };
        const aegis = {
          ...makeSlagAegis(995, 270, 410, 80, 140),
          radius: 21,
          kbResist: 1,
        };
        s.sim.ashers = [front, aegis];
        s.sim.turret.fireCooldown = 10;
        s.sim.cardMods.corpseShrapnelRadius = 90;
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.8;
        const blade: Projectile = {
          ...makeLinearProjectile(1003, 270, 464, -4800, 3, 'tidereel', 'returning_blade'),
          bladePhase: 'outbound',
          bladeMaxPierce: 3,
          damage: 40,
          baseDamage: 40,
          targetX: 270,
          targetY: 200,
        };
        s.sim.projectiles = [blade];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);
        expect(front.hp).toBeLessThanOrEqual(0);
        expect(aegis.shield).toBeLessThan(40);
        expect(s.sim.projectiles.some((p) => p.id === 1003 && p.pierceLeft < 0)).toBe(true);
        expect(clangSpy).toHaveBeenCalledTimes(1);
        // front hit + shrapnel hit on aegis = 2 generic playHit calls (real blocked blade hit is suppressed by clang)
        expect(hitSpy).toHaveBeenCalledTimes(2);
      }

      // Finding 2: surviving tick-1 main-turret ridgebreaker projectile kills front -> collinear Corpse Shrapnel hits distant shielded aegis
      // -> bullet has NOT reached aegis yet; sameTickFireRays budget must be deducted so Step 3 does NOT false-clang!
      {
        const { s } = createSceneHarness('ridgebreaker');
        const front = {
          ...makeSlagAegis(996, 270, 816, 0, 20),
          maxHp: 50,
          radius: 15,
          kbResist: 1,
        };
        const aegis = {
          ...makeSlagAegis(997, 270, 760, 80, 140),
          radius: 21,
          kbResist: 1,
        };
        s.sim.ashers = [front, aegis];
        s.sim.cardMods.corpseShrapnelRadius = 90;
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.8;
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.aimAngle = -Math.PI / 2;
        s.aimX = 270;
        s.aimY = 760;
        s.pointerDownLeft = true;
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);
        expect(front.hp).toBeLessThanOrEqual(0);
        expect(aegis.shield).toBeLessThan(80);
        expect(s.sim.projectiles.some((p) => p.lifeTicks === 1 && p.bouncedCount === 0)).toBe(true);
        expect(clangSpy).not.toHaveBeenCalled();
      }

      // Finding 4: wide-spread mawbore tick-1 outer pellet (±19°, cos ≈ 0.9455 < 0.96) hitting point-blank shielded slag-aegis -> CLANG
      {
        const { s } = createSceneHarness('mawbore');
        s.sim.turret.spec = { ...s.sim.turret.spec, spreadRad: (19 * Math.PI) / 180 };
        const outerAngle = -Math.PI / 2 + (19 * Math.PI) / 180;
        const hitX = 270 + Math.cos(outerAngle) * 16;
        const hitY = 826 + Math.sin(outerAngle) * 16;
        const aegis = makeSlagAegis(998, hitX, hitY, 80, 140);
        s.sim.ashers = [aegis];
        s.capturePreStepAsherSnapshots();
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.consumeSimEvents([
          {
            type: 'fire',
            tick: 30,
            muzzleX: 270,
            muzzleY: 826,
            angle: -Math.PI / 2,
            heatRatio: 0.3,
            inRedline: false,
            weaponId: 'mawbore',
            delivery: 'breach_scatter',
          },
          {
            type: 'hit',
            tick: 30,
            targetId: 998,
            x: hitX,
            y: hitY,
            damage: 24,
            isCrit: false,
            shieldDamage: 24,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.62,
            piercedCount: 0,
            angle: outerAngle,
            flashMs: 65,
          },
        ]);
        expect(clangSpy).toHaveBeenCalledTimes(1);
      }
    });

    it('[R32-A R4 Review P1 #1/#2/#3] ignores stale prior-tick hitIds on non-blade projectiles, skips surviving tick-1 pierceLeft===0 piercedCount>0 shots, and never clangs on ricochet childProj multi-bounce', () => {
      // P1 #1: Tick 1 slug1 bounces in-place off aegis (stale hitIds=[aegis.id]); Tick 2 slug1 moves away while slug2 is pierce-blocked & consumed on aegis
      // -> BOTH Tick 1 (slug1) AND Tick 2 (slug2) must clang (2 times total), stale slug1.hitIds must NOT swallow slug2!
      {
        const { s } = createSceneHarness('ridgebreaker');
        const aegis = { ...makeSlagAegis(1010, 270, 420, 120, 140), kbResist: 1 };
        const sideTarget = { ...makeSlagAegis(1011, 340, 420, 0, 140), kbResist: 1 };
        s.sim.ashers = [aegis, sideTarget];
        s.sim.turret.fireCooldown = 10;
        s.sim.cardMods.ricochetBounces = 1;
        s.sim.cardMods.ricochetSearchRadius = 110;
        const slug1 = makeLinearProjectile(1020, 270, 450, -1350, 6, 'ridgebreaker', 'pierce_slug');
        slug1.bouncesLeft = 1;
        slug1.damage = 60;
        slug1.baseDamage = 60;
        const slug2 = makeLinearProjectile(1021, 270, 472, -1350, 6, 'ridgebreaker', 'pierce_slug');
        slug2.bouncesLeft = 0;
        slug2.damage = 60;
        slug2.baseDamage = 60;
        s.sim.projectiles = [slug1, slug2];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');

        s.update(100, 17);
        expect(clangSpy).toHaveBeenCalledTimes(1);
        expect(s.sim.projectiles.some((p) => p.id === 1020 && p.bouncedCount === 1)).toBe(true);

        s.sim.turret.fireCooldown = 10;
        (s as unknown as { hitstopController: { reset(): void } }).hitstopController.reset();
        s.update(117, 17);
        expect(s.sim.projectiles.some((p) => p.id === 1020 && p.hitIds.includes(1010))).toBe(true);
        expect(s.sim.projectiles.some((p) => p.id === 1021)).toBe(false);
        expect(clangSpy).toHaveBeenCalledTimes(2);
      }

      // P1 #2: Pre-step slug1 breaks aegis shield=10 & is consumed, while newly-fired tick-1 shot (spec.pierce=2)
      // pierces front and unshielded aegis, surviving with lifeTicks===1, pierceLeft===0, piercedCount===2 -> slug1 MUST clang!
      {
        const { s } = createSceneHarness('ashrain');
        s.sim.turret.spec = { ...s.sim.turret.spec, pierce: 2, spreadRad: 0, heatSpreadRad: 0 };
        const front = { ...makeSlagAegis(1012, 270, 816, 0, 100), kbResist: 1 };
        const aegis = { ...makeSlagAegis(1013, 270, 795, 10, 140), kbResist: 1 };
        s.sim.ashers = [front, aegis];
        const slug1 = makeLinearProjectile(1022, 270, 808, -1350, 2, 'ridgebreaker', 'pierce_slug');
        slug1.damage = 20;
        slug1.baseDamage = 20;
        s.sim.projectiles = [slug1];
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.aimAngle = -Math.PI / 2;
        s.aimX = 270;
        s.aimY = 795;
        s.pointerDownLeft = true;
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');

        s.update(100, 17);
        expect(aegis.shield).toBe(0);
        expect(
          s.sim.projectiles.some(
            (p) => p.lifeTicks === 1 && p.pierceLeft === 0 && p.piercedCount >= 2 && p.hitIds.includes(1013),
          ),
        ).toBe(true);
        expect(clangSpy).toHaveBeenCalledTimes(1);
      }

      // P1 #3: Pre-step ricochet childProj (lifeTicks: 0 -> 1, pierceLeft: 0, bouncedCount: 1, bouncesLeft: 1)
      // bounces in-place off shielded slag-aegis (bouncedCount -> 2) -> NO false pierce-block clang!
      {
        const { s } = createSceneHarness('ridgebreaker');
        const aegis = { ...makeSlagAegis(1014, 270, 420, 80, 140), kbResist: 1 };
        const sideTarget = { ...makeSlagAegis(1015, 340, 420, 0, 140), kbResist: 1 };
        s.sim.ashers = [aegis, sideTarget];
        s.sim.turret.fireCooldown = 10;
        s.sim.cardMods.ricochetBounces = 2;
        s.sim.cardMods.ricochetSearchRadius = 110;
        const childProj: Projectile = {
          ...makeLinearProjectile(1023, 270, 444, -1400, 0, 'ridgebreaker', 'pierce_slug'),
          lifeTicks: 0,
          bouncedCount: 1,
          bouncesLeft: 1,
          isRicochetShot: true,
        };
        s.sim.projectiles = [childProj];
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');

        s.update(100, 17);
        expect(aegis.shield).toBeLessThan(80);
        expect(s.sim.projectiles.some((p) => p.id === 1023 && p.bouncedCount === 2)).toBe(true);
        expect(clangSpy).not.toHaveBeenCalled();
      }
    });

    it('[R36-D1 · P1] triggers shield-block clang, cyan lateral sparks, and block ring (suppressing generic playHit) on tidereel hover-phase pierce-block — centered, offset (>4px), and final hover->return transition tick — while keeping return phase at 0 clang', () => {
      const makeHoverBlade = (
        id: number,
        x: number,
        y: number,
        hoverTicksLeft: number,
        pierceLeft = 3,
      ): Projectile => ({
        id,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x,
        y,
        prevX: x,
        prevY: y,
        vx: 0,
        vy: 0,
        radius: 14,
        damage: 34,
        baseDamage: 34,
        isCrit: false,
        inRedline: false,
        pierceLeft,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 20,
        originX: 270,
        originY: 820,
        targetX: x,
        targetY: y,
        blastRadius: 28,
        bladePhase: 'hover',
        hoverTicksLeft,
        returnDamageMult: 1.34,
        returnFlankSign: 1,
        returnProgress: 0,
        returnTotalTicks: 0,
        bladeMaxPierce: 3,
      });

      // Case 1: Centered hover blade (dist = 0 -> bestLiveProj) hits shielded slag-aegis
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = makeSlagAegis(1101, 270, 420, 80, 140);
        const second = makeSlagAegis(1102, 270, 405, 0, 100);
        s.sim.ashers = [aegis, second];
        const blade = makeHoverBlade(1201, 270, 420, 10, 3);
        s.sim.projectiles = [blade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        expect(aegis.shield).toBeLessThan(80);
        expect(second.hp, 'sim stops hover pierce on shielded slag-aegis').toBe(100);
        expect(blade.pierceLeft).toBe(-1);
        expect(clangSpy).toHaveBeenCalledTimes(1);
        expect(hitSpy).not.toHaveBeenCalled();

        const blockRing = s.impactRings.find(
          (r) => r.active && r.startRadius === 5 && r.endRadius === 22 && r.lifeMs === 140 && r.color === 0x7dd3fc,
        );
        expect(blockRing).toBeDefined();
        const blockSparks = s.particles.filter(
          (p) => p.active && p.kind === 'spark' && (p.color === 0x7dd3fc || p.color === 0xe0f2fe),
        );
        expect(blockSparks.length).toBe(6);
      }

      // Case 2: Offset hover blade (dist = 42px > 4px -> bestBladeProj fallback path) hits shielded slag-aegis
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = makeSlagAegis(1103, 270, 378, 80, 140);
        const second = makeSlagAegis(1104, 270, 455, 0, 100);
        s.sim.ashers = [aegis, second];
        const blade = makeHoverBlade(1202, 270, 420, 10, 3);
        s.sim.projectiles = [blade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        expect(aegis.shield).toBeLessThan(80);
        expect(second.hp, 'sim stops offset hover pierce on shielded slag-aegis').toBe(100);
        expect(blade.pierceLeft).toBe(-1);
        expect(clangSpy).toHaveBeenCalledTimes(1);
        expect(hitSpy).not.toHaveBeenCalled();

        const blockRing = s.impactRings.find(
          (r) => r.active && r.startRadius === 5 && r.endRadius === 22 && r.lifeMs === 140 && r.color === 0x7dd3fc,
        );
        expect(blockRing).toBeDefined();
        const blockSparks = s.particles.filter(
          (p) => p.active && p.kind === 'spark' && (p.color === 0x7dd3fc || p.color === 0xe0f2fe),
        );
        expect(blockSparks.length).toBe(6);
      }

      // Case 3: Final hover tick (hoverTicksLeft: 1 -> 0, immediately transitions to return & resets hitIds=[] and pierceLeft=3)
      // at offset 42px (>4px)
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = makeSlagAegis(1105, 270, 378, 80, 140);
        const second = makeSlagAegis(1106, 270, 455, 0, 100);
        s.sim.ashers = [aegis, second];
        const blade = makeHoverBlade(1203, 270, 420, 1, 3);
        s.sim.projectiles = [blade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        expect(aegis.shield).toBeLessThan(80);
        expect(second.hp, 'sim still stops hover pierce on final hover tick').toBe(100);
        expect(blade.bladePhase, 'sim transitioned hover -> return after blocking').toBe('return');
        expect(blade.pierceLeft, 'sim reset pierceLeft to bladeMaxPierce on return transition').toBe(3);
        expect(blade.hitIds.length).toBe(0);
        expect(clangSpy).toHaveBeenCalledTimes(1);
        expect(hitSpy).not.toHaveBeenCalled();

        const blockRing = s.impactRings.find(
          (r) => r.active && r.startRadius === 5 && r.endRadius === 22 && r.lifeMs === 140 && r.color === 0x7dd3fc,
        );
        expect(blockRing).toBeDefined();
        const blockSparks = s.particles.filter(
          (p) => p.active && p.kind === 'spark' && (p.color === 0x7dd3fc || p.color === 0xe0f2fe),
        );
        expect(blockSparks.length).toBe(6);
      }

      // Case 4: Final hover tick hitting 1 unshielded enemy first (piercedCount=0), then shielded slag-aegis (piercedCount=1 < 3)
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const first = makeSlagAegis(1107, 240, 420, 0, 100);
        const aegis = makeSlagAegis(1108, 300, 420, 80, 140);
        const third = makeSlagAegis(1109, 270, 455, 0, 100);
        s.sim.ashers = [first, aegis, third];
        const blade = makeHoverBlade(1204, 270, 420, 1, 3);
        s.sim.projectiles = [blade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        expect(first.hp).toBeLessThan(100);
        expect(aegis.shield).toBeLessThan(80);
        expect(third.hp, 'third enemy untouched because slag-aegis blocked hover pierce').toBe(100);
        expect(blade.bladePhase).toBe('return');
        expect(clangSpy).toHaveBeenCalledTimes(1);
        expect(hitSpy).toHaveBeenCalledTimes(1);
      }

      // Case 5: return phase hitting shielded slag-aegis still bypasses shieldBlocksPierce (0 clang)
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = makeSlagAegis(1110, 270, 420, 80, 140);
        s.sim.ashers = [aegis];
        const returnBlade: Projectile = {
          ...makeHoverBlade(1205, 270, 400, 0, 3),
          prevX: 270,
          prevY: 380,
          vy: 900,
          targetY: 320,
          returnStartX: 270,
          returnStartY: 320,
          bladePhase: 'return',
          returnProgress: 0.16,
          returnTotalTicks: 20,
        };
        s.sim.projectiles = [returnBlade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        expect(aegis.shield).toBeLessThan(80);
        expect(clangSpy).not.toHaveBeenCalled();
        expect(hitSpy).toHaveBeenCalled();
      }

      // Case 6: Adversarial red-team check — #55 deployable shot (pierceLeft=0) breaks slag-aegis shield
      // BEFORE a final-tick hover->return tidereel blade hits the same slag-aegis on the same tick -> 0 false clang!
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = makeSlagAegis(1111, 270, 420, 10, 200);
        s.sim.ashers = [aegis];
        const sentryShot: Projectile = {
          ...makeLinearProjectile(1206, 270, 444, -1400, 0, 'ashrain', 'rapid_stream'),
          damage: 25,
          baseDamage: 25,
          isDeployableShot: true,
        };
        const finalHoverBlade = makeHoverBlade(1207, 270, 450, 1, 3);
        s.sim.projectiles = [sentryShot, finalHoverBlade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        expect(aegis.shield).toBe(0);
        expect(finalHoverBlade.bladePhase).toBe('return');
        expect(clangSpy, '0-pierce sentry shield-break + unblocked final-tick hover hit must NOT false-clang').not.toHaveBeenCalled();
        expect(hitSpy).toHaveBeenCalled();
      }
    });

    it('[R36-D1 Red-Team #1 · P1] triggers tidereel hover pierce-block clang/VFX (suppressing hover playHit) even when chassis-overheat-blast displaces slag-aegis > 1px mid-tick', () => {
      const { s } = createSceneHarness('tidereel');
      s.accessibility = makeA11y(true, 1.0);
      const aegis = { ...makeSlagAegis(1120, 270, 620, 120, 200), kbResist: 0 };
      const behind = { ...makeSlagAegis(1121, 270, 560, 0, 100), kbResist: 1 };
      s.sim.ashers = [aegis, behind];

      // Arm chassis-overheat-blast and trigger overheat on this exact tick (aimed left so new shot misses aegis)
      s.sim.cardMods.overheatBlastDamage = 15;
      s.sim.cardMods.overheatBlastRadius = 260;
      s.sim.cardMods.overheatBlastKnockback = 32; // pushes slag-aegis upward ~24px (> 1px) mid-tick into hover reach
      s.sim.turret.heat = 99.5;
      s.sim.turret.fireCooldown = 0;
      s.aimX = 110;
      s.aimY = 300;
      s.pointerDownLeft = true;

      const hoverBlade: Projectile = {
        id: 1220,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 270,
        y: 575,
        prevX: 270,
        prevY: 575,
        vx: 0,
        vy: 0,
        radius: 14,
        damage: 34,
        baseDamage: 34,
        isCrit: false,
        inRedline: false,
        pierceLeft: 3,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 20,
        originX: 270,
        originY: 820,
        targetX: 270,
        targetY: 575,
        blastRadius: 28,
        bladePhase: 'hover',
        hoverTicksLeft: 10,
        returnDamageMult: 1.34,
        returnFlankSign: 1,
        returnProgress: 0,
        returnTotalTicks: 0,
        bladeMaxPierce: 3,
      };
      s.sim.projectiles = [hoverBlade];

      const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
      const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
      s.update(100, 17);

      // Confirm mid-tick overheat_blast displaced aegis > 1px AND hover blade pierce-blocked on aegis
      expect(aegis.y, 'chassis-overheat-blast displaced slag-aegis upward > 1px').toBeLessThan(610);
      expect(behind.hp, 'sim stopped hover pierce on displaced slag-aegis').toBe(100);
      expect(hoverBlade.pierceLeft).toBe(-1);
      expect(clangSpy).toHaveBeenCalledTimes(1);
      // Only the overheat_blast hit played generic playHit; the blocked hover hit was suppressed!
      expect(hitSpy).toHaveBeenCalledTimes(1);

      const blockRing = s.impactRings.find(
        (r) => r.active && r.startRadius === 5 && r.endRadius === 22 && r.lifeMs === 140 && r.color === 0x7dd3fc,
      );
      expect(blockRing).toBeDefined();
      const blockSparks = s.particles.filter(
        (p) => p.active && p.kind === 'spark' && (p.color === 0x7dd3fc || p.color === 0xe0f2fe),
      );
      expect(blockSparks.length).toBe(6);
    });

    it('[R36-D1 Red-Team #2 · P1] prevents same-tick tidereel return blade from shadowing offset hover blade pierce-block in both [return, hover] and [hover, return] orderings', () => {
      // Return blade sweeps (255.856, 460) -> (253.425, 485) on this tick, passing <0.5px from slag-aegis at (255, 472)
      // (segment distSq < 0.25 <= 16) with velocity direction (-2.431, +25).
      const makeReturnBlade = (id: number): Projectile => ({
        id,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 255.856,
        y: 460,
        prevX: 258,
        prevY: 435,
        vx: -146,
        vy: 1500,
        radius: 14,
        damage: 20,
        baseDamage: 20,
        isCrit: false,
        inRedline: false,
        pierceLeft: 3,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 35,
        originX: 270,
        originY: 860,
        targetX: 270,
        targetY: 360,
        returnStartX: 270,
        returnStartY: 360,
        blastRadius: 26,
        bladePhase: 'return',
        hoverTicksLeft: 0,
        returnDamageMult: 1.34,
        returnFlankSign: 1,
        returnProgress: 0.2,
        returnTotalTicks: 20,
        bladeMaxPierce: 3,
      });

      const makeOffsetHoverBlade = (id: number, hoverX: number, hoverY: number): Projectile => ({
        id,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: hoverX,
        y: hoverY,
        prevX: hoverX,
        prevY: hoverY,
        vx: 0,
        vy: 0,
        radius: 14,
        damage: 20,
        baseDamage: 20,
        isCrit: false,
        inRedline: false,
        pierceLeft: 3,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 20,
        originX: 270,
        originY: 860,
        targetX: hoverX,
        targetY: hoverY,
        blastRadius: 28,
        bladePhase: 'hover',
        hoverTicksLeft: 10,
        returnDamageMult: 1.34,
        returnFlankSign: 1,
        returnProgress: 0,
        returnTotalTicks: 0,
        bladeMaxPierce: 3,
      });

      const cases: ReadonlyArray<{
        label: string;
        order: 'return_first' | 'hover_first';
        hoverX: number;
        hoverY: number;
        secondX: number;
        secondY: number;
      }> = [
        // Offset 25px below slag-aegis (sliceAngle = -PI/2, opposite return's downward arc)
        { label: '[return, hover] offset 25px below', order: 'return_first', hoverX: 255, hoverY: 497, secondX: 255, secondY: 530 },
        { label: '[hover, return] offset 25px below', order: 'hover_first', hoverX: 255, hoverY: 497, secondX: 255, secondY: 530 },
        // Offset 25px above along return blade's exact velocity vector (-2.431, +25) -> collinear same angle!
        { label: '[return, hover] offset 25px above (collinear same angle)', order: 'return_first', hoverX: 257.431, hoverY: 447, secondX: 257.431, secondY: 414 },
        { label: '[hover, return] offset 25px above (collinear same angle)', order: 'hover_first', hoverX: 257.431, hoverY: 447, secondX: 257.431, secondY: 414 },
        // Near-center 2px offset along return blade's exact velocity vector (distSq=4 <= 16, return distSq < 0.25)
        { label: '[return, hover] near-center 2px (collinear same angle)', order: 'return_first', hoverX: 255.194, hoverY: 470, secondX: 298, secondY: 470 },
        { label: '[hover, return] near-center 2px (collinear same angle)', order: 'hover_first', hoverX: 255.194, hoverY: 470, secondX: 298, secondY: 470 },
      ];

      for (let idx = 0; idx < cases.length; idx += 1) {
        const tc = cases[idx]!;
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = { ...makeSlagAegis(1130 + idx * 2, 255, 472, 120, 200), kbResist: 1 };
        const second = { ...makeSlagAegis(1131 + idx * 2, tc.secondX, tc.secondY, 0, 100), kbResist: 1 };
        s.sim.ashers = [aegis, second];

        const retBlade = makeReturnBlade(1230 + idx * 2);
        const hovBlade = makeOffsetHoverBlade(1231 + idx * 2, tc.hoverX, tc.hoverY);
        s.sim.projectiles = tc.order === 'return_first' ? [retBlade, hovBlade] : [hovBlade, retBlade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        expect(retBlade.hitIds.includes(aegis.id), `${tc.label}: return blade hit aegis`).toBe(true);
        expect(hovBlade.hitIds.includes(aegis.id), `${tc.label}: hover blade hit aegis`).toBe(true);
        expect(aegis.shield, `${tc.label}: both blades damaged aegis shield`).toBeLessThan(105);
        expect(hovBlade.pierceLeft, `${tc.label}: hover blade was pierce-blocked`).toBe(-1);
        expect(second.hp, `${tc.label}: hover pierce stopped before second enemy`).toBe(100);
        expect(retBlade.pierceLeft, `${tc.label}: return blade bypassed shieldBlocksPierce`).toBeGreaterThanOrEqual(0);
        expect(clangSpy, `${tc.label}: exactly 1 shield-block clang on hover hit`).toHaveBeenCalledTimes(1);
        expect(hitSpy, `${tc.label}: exactly 1 generic playHit on return hit (hover suppressed)`).toHaveBeenCalledTimes(1);

        const blockRing = s.impactRings.find(
          (r) => r.active && r.startRadius === 5 && r.endRadius === 22 && r.lifeMs === 140 && r.color === 0x7dd3fc,
        );
        expect(blockRing, `${tc.label}: shield-block ring emitted`).toBeDefined();
        const blockSparks = s.particles.filter(
          (p) => p.active && p.kind === 'spark' && (p.color === 0x7dd3fc || p.color === 0xe0f2fe),
        );
        expect(blockSparks.length, `${tc.label}: 6 cyan lateral sparks emitted`).toBe(6);
      }
    });

    it('[R36-D1 Red-Team R2 #1 · P1] keeps Case 6 (#55 sentry shield-break + unblocked final-tick hover->return) at 0 clang even when an unrelated overheat_blast/overkill_blast fires elsewhere on the road — or when aegis itself is displaced', () => {
      const makeFinalHoverBlade = (id: number, x: number, y: number): Projectile => ({
        id,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x,
        y,
        prevX: x,
        prevY: y,
        vx: 0,
        vy: 0,
        radius: 14,
        damage: 20,
        baseDamage: 20,
        isCrit: false,
        inRedline: false,
        pierceLeft: 3,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 20,
        originX: 270,
        originY: 860,
        targetX: x,
        targetY: y,
        blastRadius: 28,
        bladePhase: 'hover',
        hoverTicksLeft: 1,
        returnDamageMult: 1.34,
        returnFlankSign: 1,
        returnProgress: 0,
        returnTotalTicks: 0,
        bladeMaxPierce: 3,
      });

      // Sub-case A: Case 6 at y=420 + unrelated overheat_blast near defense line (y=820, worldRadius=90)
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = { ...makeSlagAegis(1301, 270, 420, 10, 200), kbResist: 1 };
        const bystander = { ...makeSlagAegis(1302, 120, 760, 0, 200), kbResist: 0 };
        s.sim.ashers = [aegis, bystander];
        s.sim.cardMods.overheatBlastDamage = 15;
        s.sim.cardMods.overheatBlastRadius = 120; // worldRadius=90: hits bystander at 760, nowhere near aegis at 420
        s.sim.cardMods.overheatBlastKnockback = 24;
        s.sim.turret.heat = 99.5;
        s.sim.turret.fireCooldown = 0;
        s.aimX = 110;
        s.aimY = 300;
        s.pointerDownLeft = true;

        const sentryShot: Projectile = {
          ...makeLinearProjectile(1401, 270, 444, -1400, 0, 'ashrain', 'rapid_stream'),
          damage: 25,
          baseDamage: 25,
          isDeployableShot: true,
        };
        const finalHoverBlade = makeFinalHoverBlade(1402, 270, 450);
        s.sim.projectiles = [sentryShot, finalHoverBlade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        expect(bystander.y, 'unrelated overheat_blast fired and displaced bystander').toBeLessThan(755);
        expect(aegis.shield, 'sentry shot broke aegis shield').toBe(0);
        expect(finalHoverBlade.bladePhase).toBe('return');
        expect(
          clangSpy,
          'Case 6 + unrelated overheat_blast elsewhere on road must emit 0 false clang',
        ).not.toHaveBeenCalled();
      }

      // Sub-case B: Case 6 + aegis itself displaced by overheat_blast while earlier sentryShot breaks remaining shield
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = { ...makeSlagAegis(1303, 270, 620, 25, 200), kbResist: 0 };
        s.sim.ashers = [aegis];
        s.sim.cardMods.overheatBlastDamage = 15;
        s.sim.cardMods.overheatBlastRadius = 260;
        s.sim.cardMods.overheatBlastKnockback = 16; // pushes aegis ~12px to y~608
        s.sim.turret.heat = 99.5;
        s.sim.turret.fireCooldown = 0;
        s.aimX = 110;
        s.aimY = 300;
        s.pointerDownLeft = true;

        const sentryShot: Projectile = {
          ...makeLinearProjectile(1403, 270, 632, -1400, 0, 'ashrain', 'rapid_stream'),
          damage: 40,
          baseDamage: 40,
          isDeployableShot: true,
        };
        const finalHoverBlade = makeFinalHoverBlade(1404, 270, 640);
        s.sim.projectiles = [sentryShot, finalHoverBlade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        const hitEvents = s.sim.lastEvents.filter(
          (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === aegis.id,
        );
        expect(hitEvents.length, 'overheat_blast + sentryShot + finalHoverBlade all hit aegis').toBe(3);
        expect(hitEvents[1]!.shieldDamage, 'sentryShot broke remaining shield').toBeGreaterThan(0);
        expect(hitEvents[2]!.shieldDamage, 'finalHoverBlade hit unshielded aegis (shieldDamage === 0)').toBe(0);
        expect(aegis.y, 'overheat_blast displaced aegis > 1px').toBeLessThan(615);
        expect(aegis.shield, 'earlier sentry shot broke remaining shield before finalHoverBlade').toBe(0);
        expect(finalHoverBlade.bladePhase).toBe('return');
        expect(
          clangSpy,
          'earlier consumed sentryShot shield-break + unblocked finalHoverBlade on displaced aegis must emit 0 false clang',
        ).not.toHaveBeenCalled();
      }
    });

    it('[R36-D1 Red-Team R2 #2 · P1] prevents zero-displacement [return (0), finalHover (1)] false clang when return breaks slag-aegis shield 40->0 before collinear finalHover hits unshielded aegis', () => {
      const { s } = createSceneHarness('tidereel');
      s.accessibility = makeA11y(true, 1.0);
      // Place aegis at return blade's exact tick start (255.856, 460) so return emits hit at center with vel (-2.431, +25)
      const aegis = { ...makeSlagAegis(1310, 255.856, 460, 40, 200), kbResist: 1 };
      s.sim.ashers = [aegis];

      const retBlade: Projectile = {
        id: 1410,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 255.856,
        y: 460,
        prevX: 258,
        prevY: 435,
        vx: -146,
        vy: 1500,
        radius: 14,
        damage: 120,
        baseDamage: 120,
        isCrit: false,
        inRedline: false,
        pierceLeft: 3,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 35,
        originX: 270,
        originY: 860,
        targetX: 270,
        targetY: 360,
        returnStartX: 270,
        returnStartY: 360,
        blastRadius: 26,
        bladePhase: 'return',
        hoverTicksLeft: 0,
        returnDamageMult: 1.34,
        returnFlankSign: 1,
        returnProgress: 0.2,
        returnTotalTicks: 20,
        bladeMaxPierce: 3,
      };
      // Offset 25px along exact collinear vector (-2.431, +25) so finalHover sliceAngle === return shotAngle
      const finalHover: Projectile = {
        id: 1411,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 258.287,
        y: 435,
        prevX: 258.287,
        prevY: 435,
        vx: 0,
        vy: 0,
        radius: 14,
        damage: 20,
        baseDamage: 20,
        isCrit: false,
        inRedline: false,
        pierceLeft: 3,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 20,
        originX: 270,
        originY: 860,
        targetX: 258.287,
        targetY: 435,
        blastRadius: 28,
        bladePhase: 'hover',
        hoverTicksLeft: 1,
        returnDamageMult: 1.34,
        returnFlankSign: 1,
        returnProgress: 0,
        returnTotalTicks: 0,
        bladeMaxPierce: 3,
      };
      s.sim.projectiles = [retBlade, finalHover];

      const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
      const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
      s.update(100, 17);

      expect(retBlade.hitIds.includes(aegis.id), 'return blade hit aegis').toBe(true);
      expect(aegis.shield, 'return blade broke aegis shield 40->0').toBe(0);
      const r2Hits = s.sim.lastEvents.filter(
        (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === aegis.id,
      );
      expect(r2Hits.length, 'return + finalHover both emitted hit events').toBe(2);
      expect(r2Hits[0]!.shieldDamage, 'return broke entire 40 shield before finalHover ran').toBe(40);
      expect(r2Hits[1]!.shieldDamage, 'finalHover hit unshielded aegis (shieldDamage === 0)').toBe(0);
      expect(finalHover.bladePhase, 'finalHover transitioned to return after hitting unshielded aegis').toBe('return');
      expect(
        clangSpy,
        '[return (0), finalHover (1)] must NOT let finalHover hijack return shield-break into a false clang',
      ).not.toHaveBeenCalled();
      expect(hitSpy).toHaveBeenCalledTimes(2);
    });

    it('[R36-D1 Red-Team R2 #3 · P1] attributes [hover, outbound] and [outbound, hover] same-tick collisions on shielded slag-aegis (both normal and overheat_blast-displaced, including outbound->hover apex tick) with 2 clangs and 0 blade playHit', () => {
      const makeHover = (id: number, x: number, y: number): Projectile => ({
        id,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x,
        y,
        prevX: x,
        prevY: y,
        vx: 0,
        vy: 0,
        radius: 14,
        damage: 20,
        baseDamage: 20,
        isCrit: false,
        inRedline: false,
        pierceLeft: 3,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 20,
        originX: 270,
        originY: 860,
        targetX: x,
        targetY: y,
        blastRadius: 28,
        bladePhase: 'hover',
        hoverTicksLeft: 10,
        returnDamageMult: 1.34,
        returnFlankSign: 1,
        returnProgress: 0,
        returnTotalTicks: 0,
        bladeMaxPierce: 3,
      });

      const makeOutbound = (id: number, y: number, targetY: number): Projectile => ({
        id,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 270,
        y,
        prevX: 270,
        prevY: y + 20,
        vx: 0,
        vy: -1200,
        radius: 14,
        damage: 20,
        baseDamage: 20,
        isCrit: false,
        inRedline: false,
        pierceLeft: 3,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 10,
        originX: 270,
        originY: 860,
        targetX: 270,
        targetY,
        blastRadius: 28,
        bladePhase: 'outbound',
        hoverTicksLeft: 10,
        returnDamageMult: 1.34,
        returnFlankSign: 1,
        returnProgress: 0,
        returnTotalTicks: 0,
        bladeMaxPierce: 3,
      });

      // Sub-case A & B: Non-displaced [hover, outbound] and [outbound, hover] (0 generic playHit, 2 clangs)
      for (const order of ['hover_first', 'outbound_first'] as const) {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = { ...makeSlagAegis(1320, 270, 420, 140, 200), kbResist: 1 };
        s.sim.ashers = [aegis];
        // Hover 25px above aegis (sliceAngle=+PI/2), outbound sweeping (270, 430)->(270, 410) through aegis center (shotAngle=-PI/2)
        const hover = makeHover(1420, 270, 395);
        const outbound = makeOutbound(1421, 430, 300);
        s.sim.projectiles = order === 'hover_first' ? [hover, outbound] : [outbound, hover];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        expect(hover.pierceLeft, `${order}: hover blocked`).toBe(-1);
        expect(outbound.pierceLeft, `${order}: outbound blocked`).toBe(-1);
        expect(clangSpy, `${order}: both blades emit shield-block clang`).toHaveBeenCalledTimes(2);
        expect(hitSpy, `${order}: 0 generic playHit (both blades suppressed)`).not.toHaveBeenCalled();
      }

      // Sub-case C: Displaced by overheat_blast + [hover, outbound] where outbound reaches apex (zeros vx/vy -> hover) on same tick
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = { ...makeSlagAegis(1322, 270, 620, 160, 200), kbResist: 0 };
        s.sim.ashers = [aegis];
        s.sim.cardMods.overheatBlastDamage = 15;
        s.sim.cardMods.overheatBlastRadius = 260;
        s.sim.cardMods.overheatBlastKnockback = 32; // pushes aegis from 620 to ~596
        s.sim.turret.heat = 99.5;
        s.sim.turret.fireCooldown = 0;
        s.aimX = 110;
        s.aimY = 300;
        s.pointerDownLeft = true;

        const hover = makeHover(1422, 270, 575);
        // Outbound sweeps (270, 606) -> apex (270, 588) straight through displaced aegis (~596), transitioning to hover (vx=vy=0)
        const outbound = makeOutbound(1423, 606, 588);
        s.sim.projectiles = [hover, outbound];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        expect(aegis.y, 'overheat_blast displaced aegis upward').toBeLessThan(610);
        expect(hover.pierceLeft, 'displaced hover blocked').toBe(-1);
        expect(outbound.pierceLeft, 'displaced outbound blocked').toBe(-1);
        expect(outbound.bladePhase, 'outbound reached apex -> hover on same tick').toBe('hover');
        expect(clangSpy, 'displaced [hover, outbound]: 2 shield-block clangs').toHaveBeenCalledTimes(2);
        // Only overheat_blast emits generic playHit (1); both blocked blades emit 0 generic playHit
        expect(hitSpy, 'displaced [hover, outbound]: 0 blade playHit (only 1 overheat_blast playHit)').toHaveBeenCalledTimes(1);
      }
    });

    it('[R36-D1 Red-Team R3 · P1] defers finalHoverBlade to strictly earlier consumed center-start sentryShot even on zero-displacement ticks (0 clang on shield-break; 1 clang + 1 playHit when shield survives)', () => {
      const makeFinalHoverBlade = (id: number, x: number, y: number): Projectile => ({
        id,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x,
        y,
        prevX: x,
        prevY: y,
        vx: 0,
        vy: 0,
        radius: 14,
        damage: 20,
        baseDamage: 20,
        isCrit: false,
        inRedline: false,
        pierceLeft: 3,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 20,
        originX: 270,
        originY: 860,
        targetX: x,
        targetY: y,
        blastRadius: 28,
        bladePhase: 'hover',
        hoverTicksLeft: 1,
        returnDamageMult: 1.34,
        returnFlankSign: 1,
        returnProgress: 0,
        returnTotalTicks: 0,
        bladeMaxPierce: 3,
      });

      // Sub-case A (negative): zero-displacement center-start sentryShot (y=420.5) breaks shield 10->0
      // BEFORE finalHoverBlade hits unshielded aegis -> 0 clangs, 2 generic playHit
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = { ...makeSlagAegis(1111, 270, 420, 10, 200), kbResist: 1 };
        s.sim.ashers = [aegis];
        const sentryShot: Projectile = {
          ...makeLinearProjectile(1430, 270, 420.5, -1400, 0, 'ashrain', 'rapid_stream'),
          damage: 25,
          baseDamage: 25,
          isDeployableShot: true,
        };
        const finalHoverBlade = makeFinalHoverBlade(1431, 270, 450);
        s.sim.projectiles = [sentryShot, finalHoverBlade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        const hits = s.sim.lastEvents.filter(
          (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === aegis.id,
        );
        expect(hits.length, 'both sentryShot and finalHoverBlade hit aegis').toBe(2);
        expect(hits[0]!.shieldDamage, 'sentryShot broke entire 10 shield').toBe(10);
        expect(hits[1]!.shieldDamage, 'finalHoverBlade hit unshielded aegis').toBe(0);
        expect(aegis.shield).toBe(0);
        expect(finalHoverBlade.bladePhase).toBe('return');
        expect(
          clangSpy,
          'zero-displacement center-start sentryShot shield-break + unblocked finalHoverBlade must emit 0 false clang',
        ).not.toHaveBeenCalled();
        expect(hitSpy).toHaveBeenCalledTimes(2);
      }

      // Sub-case B (positive companion): same geometry with shield=120 -> sentryShot chips shield and is consumed,
      // then finalHoverBlade genuinely pierce-blocks on remaining shield -> 1 clang + 1 generic playHit
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = { ...makeSlagAegis(1112, 270, 420, 120, 200), kbResist: 1 };
        const behind = { ...makeSlagAegis(1113, 270, 468, 0, 100), kbResist: 1 };
        s.sim.ashers = [aegis, behind];
        const sentryShot: Projectile = {
          ...makeLinearProjectile(1432, 270, 420.5, -1400, 0, 'ashrain', 'rapid_stream'),
          damage: 25,
          baseDamage: 25,
          isDeployableShot: true,
        };
        const finalHoverBlade = makeFinalHoverBlade(1433, 270, 450);
        s.sim.projectiles = [sentryShot, finalHoverBlade];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const hitSpy = vi.spyOn(s.soundEngine, 'playHit');
        s.update(100, 17);

        const hits = s.sim.lastEvents.filter(
          (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === aegis.id,
        );
        expect(hits.length, 'both sentryShot and finalHoverBlade hit shielded aegis').toBe(2);
        expect(hits[0]!.shieldDamage, 'sentryShot chipped shield').toBeGreaterThan(0);
        expect(hits[1]!.shieldDamage, 'finalHoverBlade still struck active shield').toBeGreaterThan(0);
        expect(aegis.shield, 'aegis shield survived both hits').toBeGreaterThan(0);
        expect(behind.hp, 'finalHoverBlade pierce stopped by shielded aegis').toBe(100);
        expect(finalHoverBlade.bladePhase).toBe('return');
        expect(clangSpy, 'genuine finalHoverBlade pierce-block after sentryShot chip must emit 1 clang').toHaveBeenCalledTimes(1);
        expect(hitSpy, 'only sentryShot emits generic playHit (blocked finalHoverBlade suppressed)').toHaveBeenCalledTimes(1);
      }
    });
  });
});
