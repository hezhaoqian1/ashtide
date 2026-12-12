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
import { TIDEBRINGER_BY_ID, TURRET_BY_ID, type TidebringerId, type TurretId } from '../src/data/index.ts';
import { ALL_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  applyUpgradeCard,
  createSimState,
  stepSim,
  turretDefToSimSpec,
  type Asher,
  type Projectile,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import {
  onMainHitAsherExpansion,
  type ExpansionDamageCallbacks,
} from '../src/sim/cardsExpansion.ts';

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

// Mirrors maybeTriggerTidebringerChargeInterrupt (src/sim/tidebringer.ts) so Boss lunge fixtures
// track live Tidebringer phase chargeInterrupt SSOT without hardcoded threshold drift.
function resolveBossPhaseInterruptThreshold(
  tidebringerId: TidebringerId,
  phaseIndex: 1 | 2 | 3,
  maxHp: number,
  fallbackRatio = 0.1,
): { readonly ratio: number; readonly damageThreshold: number } {
  const phaseCi = TIDEBRINGER_BY_ID[tidebringerId].phases[phaseIndex - 1]?.chargeInterrupt;
  if (phaseCi !== undefined) {
    const ratio = Math.min(0.35, Math.max(0, phaseCi.damageThresholdRatio));
    return {
      ratio,
      damageThreshold: Math.max(1, Math.ceil(maxHp * ratio - 1e-9)),
    };
  }
  const ratio = Math.min(0.35, Math.max(0, fallbackRatio));
  return {
    ratio,
    damageThreshold: Math.max(1, Math.round(maxHp * ratio)),
  };
}

const IRONSPINE_P3_INTERRUPT_THRESHOLD = resolveBossPhaseInterruptThreshold(
  'tidebringer-ironspine',
  3,
  560,
);
const ASHENCROWN_P3_INTERRUPT_THRESHOLD = resolveBossPhaseInterruptThreshold(
  'tidebringer-ashencrown',
  3,
  2200,
);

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
      const volatileSpy = vi.spyOn(s.soundEngine, 'playFlareSkitterDetonate');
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
            if (t.color === 0x0d1015) return false;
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
          if (t.color === 0x0d1015) return false;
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
          if (t.color === 0x0d1015) return false;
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

      // Case 2: Offset hover blade (dist = 42px > 4px -> bestBladeProj fallback path) hits front-most shielded slag-aegis before rear second enemy
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = makeSlagAegis(1103, 270, 462, 80, 140);
        const second = makeSlagAegis(1104, 270, 385, 0, 100);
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
        const aegis = makeSlagAegis(1105, 270, 462, 80, 140);
        const second = makeSlagAegis(1106, 270, 385, 0, 100);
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
        const third = makeSlagAegis(1109, 270, 385, 0, 100);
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
        // Offset 25px below slag-aegis (sliceAngle = -PI/2, opposite return's downward arc);
        // second sits behind aegis (y=470 < 472, inside hoverReach=49, clear of return arc)
        { label: '[return, hover] offset 25px below', order: 'return_first', hoverX: 255, hoverY: 497, secondX: 294, secondY: 470 },
        { label: '[hover, return] offset 25px below', order: 'hover_first', hoverX: 255, hoverY: 497, secondX: 294, secondY: 470 },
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
        const behind = { ...makeSlagAegis(1113, 308, 419.5, 0, 100), kbResist: 1 };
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

    it('[R40-D1 · P1] marks #23 quench_cone hits as secondary (0 false clang / 0 Redline / 0 Law-3 golden sparks, preserving real piercing shot clang)', () => {
      const makeAshencrownLaw3 = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        archetype: 'warden',
        x,
        y,
        vx: 0,
        vy: 20,
        speed: 20,
        radius: 51,
        hp: 2000,
        maxHp: 2200,
        shield: 0,
        maxShield: 34,
        armor: 0,
        hardness: 0.65,
        contactDamage: 24,
        reward: 220,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        hitFlashMs: 0,
        tidebringerId: 'tidebringer-ashencrown',
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
      });

      // Sub-case A: Shielded slag-aegis (shield=200) inside quench cone on the exact tick a piercing shot flies along that ray ->
      // quench_cone hit must get 0 clang / 0 Redline styling, AND real piercing shot must still get its 1 true pierce-block clang
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 6;
        expect(applyUpgradeCard(s.sim, 'chassis-quench-discharge', ALL_UPGRADE_CARDS)).toBe(true);
        const aegis = { ...makeSlagAegis(1501, 270, 640, 200, 300), kbResist: 1 };
        s.sim.ashers = [aegis];
        s.sim.turret.throttleTier = 2;
        s.sim.turret.heat = 82;
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.aimX = 270;
        s.aimY = 400;
        s.pointerDownLeft = false;

        // Piercing slug (inRedline=false, pierceLeft=2) arrives at aegis on the exact same tick as quench_cone
        const slug: Projectile = {
          ...makeLinearProjectile(1601, 270, 668, -1800, 2, 'ridgebreaker', 'pierce_slug'),
          damage: 38,
          baseDamage: 38,
          inRedline: false,
        };
        s.sim.projectiles = [slug];
        const internals = s as unknown as {
          pendingThrottleDelta: number;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.pendingThrottleDelta = -2; // shift Tier 2 -> 0 triggers #23 quench_cone

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        expect(
          s.sim.lastEvents.some((e) => e.type === 'quench_cone'),
          'Sub-case A precondition: quench_cone fired',
        ).toBe(true);
        const aegisHits = s.sim.lastEvents.filter(
          (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === aegis.id,
        );
        expect(aegisHits.length, 'both quench_cone and piercing slug hit aegis').toBe(2);
        expect(aegisHits[0]!.shieldDamage, 'quench_cone damaged aegis shield').toBeGreaterThan(0);
        expect(aegisHits[1]!.shieldDamage, 'piercing slug struck remaining shield').toBeGreaterThan(0);
        expect(
          clangSpy,
          'quench_cone must emit 0 false clang while co-occurring piercing shot still emits its 1 true pierce-block clang',
        ).toHaveBeenCalledTimes(1);
        const blockRings = s.impactRings.filter((r) => r.active && r.color === 0x7dd3fc);
        expect(blockRings.length, 'exact 1 shield-block impact ring emitted').toBe(1);
        expect(
          Math.abs(blockRings[0]!.y - aegisHits[1]!.y),
          'shield-block impact ring must be at piercing slug perimeter impact (aegisHits[1]), NOT quench_cone center (aegisHits[0])',
        ).toBeLessThan(1.5);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xff6b2b),
          'quench_cone + non-redline shot must emit 0 false Redline rings',
        ).toBe(false);
        expect(enqueuedHits.length, '2 hits enqueued into damageAggregator').toBe(2);
        expect(
          enqueuedHits.every((h) => !h.isRedline),
          'neither quench_cone nor non-redline shot may receive isRedline=true',
        ).toBe(true);
      }

      // Sub-case B: quench_cone breaks slag-aegis shield (shield=20 -> 0) BEFORE a co-occurring same-tick turret fire shot arrives -> 0 clangs total
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 6;
        expect(applyUpgradeCard(s.sim, 'chassis-quench-discharge', ALL_UPGRADE_CARDS)).toBe(true);
        const aegis = { ...makeSlagAegis(1502, 270, 790, 20, 300), kbResist: 1 };
        s.sim.ashers = [aegis];
        s.sim.turret.throttleTier = 2;
        s.sim.turret.heat = 82;
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.overheated = false;
        s.aimX = 270;
        s.aimY = 400;
        s.pointerDownLeft = true; // same-tick fire creates sameTickFireRay along exact quench_cone ray!
        (s as unknown as { pendingThrottleDelta: number }).pendingThrottleDelta = -2;

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        expect(s.sim.lastEvents.some((e) => e.type === 'quench_cone')).toBe(true);
        expect(s.sim.lastEvents.some((e) => e.type === 'fire')).toBe(true);
        expect(aegis.shield, 'quench_cone broke shield before same-tick shot arrived').toBe(0);
        expect(
          clangSpy,
          'quench_cone shield-break followed by same-tick unblocked piercing fire must emit 0 false clangs',
        ).not.toHaveBeenCalled();
      }

      // Sub-case C: Ashencrown Law 3 active (heat >= 50%, preStepProjectileCount === 0, Redline active) ->
      // quench_cone hitting Boss must emit 0 golden Law-3 sparks/ring (0xdcb93a / 0xfde047) and 0 Redline styling (0xff6b2b)
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'chassis-quench-discharge', ALL_UPGRADE_CARDS)).toBe(true);
        const crown = makeAshencrownLaw3(1503, 270, 660);
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.ashers = [crown];
        s.sim.projectiles = [];
        s.sim.turret.throttleTier = 2;
        s.sim.turret.heat = 98.5; // vents 22 -> 76.5, minus 0.34 passive cool -> 76.16 >= 70 REDLINE_MIN_RATIO (tests BOTH Law 3 AND Redline!)
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.aimX = 270;
        s.aimY = 500;
        s.pointerDownLeft = false;
        const internals = s as unknown as {
          pendingThrottleDelta: number;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.pendingThrottleDelta = -2;

        s.update(100, 17);

        expect(
          s.sim.lastEvents.some((e) => e.type === 'quench_cone'),
          'Sub-case C precondition: quench_cone fired on Law 3 Ashencrown',
        ).toBe(true);
        expect(
          s.sim.turret.inRedlineZone,
          'Sub-case C precondition: turret remains in Redline zone (>= 70%) after 22-heat quench vent + passive cooling',
        ).toBe(true);
        expect(crown.hp, 'Sub-case C precondition: quench_cone damaged Ashencrown').toBeLessThan(2000);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'quench_cone on Law 3 Ashencrown must emit 0 golden Law-3 counterplay rings (0xdcb93a)',
        ).toBe(false);
        expect(
          s.particles.some((p) => p.active && p.color === 0xfde047),
          'quench_cone on Law 3 Ashencrown must emit 0 Law-3 solar-gold sparks (0xfde047)',
        ).toBe(false);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xff6b2b),
          'quench_cone must emit 0 Redline molten-gold rings (0xff6b2b)',
        ).toBe(false);
        expect(enqueuedHits.length, '1 quench_cone hit enqueued').toBe(1);
        expect(
          enqueuedHits.every((h) => !h.isRedline),
          'quench_cone hit must have isRedline === false',
        ).toBe(true);
      }
    });

    it('[R40-D1 · P1] marks #37 fuel_air_blast hits as secondary (0 false clang / 0 Redline / 0 Law-3 sparks) without stealing co-occurring or unrelated earlier primary projectile attribution', () => {
      const makeAshencrownLaw3 = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        archetype: 'warden',
        x,
        y,
        vx: 0,
        vy: 20,
        speed: 20,
        radius: 51,
        hp: 2000,
        maxHp: 2200,
        shield: 0,
        maxShield: 34,
        armor: 0,
        hardness: 0.65,
        contactDamage: 24,
        reward: 220,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        hitFlashMs: 0,
        tidebringerId: 'tidebringer-ashencrown',
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
      });

      // Sub-case A: Cold piercing shot hits front enemy inside armed BurnZone -> triggers #37 fuel_air_blast
      // hitting collinear ray slag-aegis (shield=200) AND Law-3 Ashencrown, while a second piercing shot strikes ray slag-aegis
      // on the same tick -> fuel_air_blast emits 0 false clang / 0 Redline / 0 Law-3 sparks AND does not steal slug2's 1 true clang + ring
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false; // isolate #37 fuel_air_blast
        s.sim.tick = 40;
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 82; // Law 3 >= 50% AND Redline zone
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.pointerDownLeft = false;

        const frontTrigger = { ...makeSlagAegis(1510, 270, 450, 0, 200), kbResist: 1 };
        const rayAegis = { ...makeSlagAegis(1511, 270, 385, 200, 300), kbResist: 1 };
        const crown = makeAshencrownLaw3(1513, 210, 420);
        s.sim.ashers = [frontTrigger, rayAegis, crown];
        s.sim.burnZones = [
          {
            id: 9001,
            x: 270,
            y: 420,
            radius: 75,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];

        // slug1 (non-piercing) hits frontTrigger at y=450 -> triggers fuel_air_blast (hits frontTrigger, rayAegis at center y=385 with angle -PI/2, crown)
        // slug2 (piercing, pierceLeft=2, piercedCount=0) starts cleanly above frontTrigger (415 < 422) and strikes rayAegis (perimeter y=413) on the exact same tick
        const slug1: Projectile = {
          ...makeLinearProjectile(1610, 270, 472, -1800, 0, 'ashrain', 'rapid_stream'),
          damage: 25,
          baseDamage: 25,
          inRedline: false,
        };
        const slug2: Projectile = {
          ...makeLinearProjectile(1611, 270, 415, -1800, 2, 'ridgebreaker', 'pierce_slug'),
          damage: 35,
          baseDamage: 35,
          inRedline: false,
        };
        s.sim.projectiles = [slug1, slug2];
        const internals = s as unknown as {
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.syncRedlineProjectiles(false, false, false);

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        expect(
          s.sim.lastEvents.some((e) => e.type === 'fuel_air_blast'),
          'Sub-case A precondition: fuel_air_blast detonated',
        ).toBe(true);
        expect(rayAegis.shield, 'rayAegis shield damaged by fuel_air_blast + slug2').toBeLessThan(200);
        expect(crown.hp, 'fuel_air_blast damaged Law-3 Ashencrown').toBeLessThan(2000);
        const rayHits = s.sim.lastEvents.filter(
          (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === rayAegis.id,
        );
        expect(rayHits.length, 'both fuel_air_blast and piercing slug2 hit rayAegis').toBe(2);
        expect(
          clangSpy,
          'fuel_air_blast must emit 0 false clang while piercing slug2 hitting rayAegis still emits its exact 1 true clang',
        ).toHaveBeenCalledTimes(1);
        const blockRings = s.impactRings.filter((r) => r.active && r.color === 0x7dd3fc);
        expect(blockRings.length, 'exact 1 shield-block impact ring emitted').toBe(1);
        expect(
          Math.abs(blockRings[0]!.y - rayHits[1]!.y),
          'shield-block impact ring must be at piercing slug2 perimeter impact (rayHits[1]), NOT fuel_air_blast center (rayHits[0])',
        ).toBeLessThan(1.5);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'fuel_air_blast on Law-3 Ashencrown must emit 0 golden Law-3 counterplay rings',
        ).toBe(false);
        expect(
          s.particles.some((p) => p.active && p.color === 0xfde047),
          'fuel_air_blast on Law-3 Ashencrown must emit 0 Law-3 solar-gold sparks',
        ).toBe(false);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xff6b2b),
          'fuel_air_blast + cold slug must emit 0 Redline molten-gold rings',
        ).toBe(false);
        expect(enqueuedHits.length, '5 hits enqueued (slug1 + 3 fuel_air + slug2)').toBe(5);
        expect(
          enqueuedHits.every((h) => !h.isRedline),
          'no hit in cold-shot + fuel_air_blast batch may receive isRedline=true',
        ).toBe(true);
      }

      // Sub-case B (Zero false-positive guard — primary linear kill aligned with burn zone radial ray):
      // Primary piercing shot kills shielded slag-aegis (10 shield, 5 hp) directly above burn zone center (same radial angle -PI/2),
      // triggering fuel_air_blast onto an off-axis unshielded bystander (hitCount: 1) -> primary shot MUST NOT be marked secondary and MUST keep its 1 true clang
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 6;
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false;
        s.sim.tick = 40;
        s.sim.turret.fireCooldown = 10;
        s.pointerDownLeft = false;

        const targetAegis = { ...makeSlagAegis(1515, 270, 390, 10, 5), armor: 0, kbResist: 1 };
        const unshieldedBystander = { ...makeSlagAegis(1516, 220, 420, 0, 200), armor: 0, kbResist: 1 };
        s.sim.ashers = [targetAegis, unshieldedBystander];
        s.sim.burnZones = [
          {
            id: 9002,
            x: 270,
            y: 420,
            radius: 65,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];
        const slug: Projectile = {
          ...makeLinearProjectile(1615, 270, 424, -2400, 2, 'ridgebreaker', 'pierce_slug'),
          damage: 60,
          baseDamage: 60,
          inRedline: false,
        };
        s.sim.projectiles = [slug];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        expect(s.sim.lastEvents.some((e) => e.type === 'fuel_air_blast')).toBe(true);
        expect(targetAegis.hp, 'primary piercing slug killed targetAegis').toBe(0);
        expect(
          clangSpy,
          'primary piercing shot that killed shielded aegis along burn-zone radial must NOT be falsely marked secondary (must emit 1 true clang)',
        ).toHaveBeenCalledTimes(1);
      }

      // Sub-case C (Zero false-positive guard — hot Redline Law-3 mortar detonating on armed BurnZone):
      // Hot Redline mortar hits Law-3 Ashencrown and triggers fuel_air_blast right before mortar_detonate ->
      // mortar's own hit on Ashencrown MUST keep its Law-3 golden ring (0xdcb93a) & Redline ring (0xff6b2b),
      // while fuel_air_blast's follow-up hit on Ashencrown emits 0 duplicate Law-3/Redline rings!
      {
        const { s } = createSceneHarness('cinderlob');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.tick = 40;
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 82;
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.pointerDownLeft = false;

        const crown = makeAshencrownLaw3(1516, 270, 390);
        s.sim.ashers = [crown];
        s.sim.burnZones = [
          {
            id: 9003,
            x: 270,
            y: 420,
            radius: 75,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];
        const mortarProj: Projectile = {
          id: 1616,
          weaponId: 'cinderlob',
          delivery: 'delayed_mortar',
          x: 270,
          y: 420,
          prevX: 270,
          prevY: 420,
          vx: 0,
          vy: 0,
          radius: 10,
          damage: 55,
          baseDamage: 55,
          isCrit: false,
          inRedline: true,
          pierceLeft: 0,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 10,
          targetX: 270,
          targetY: 420,
          fuseRemainingTicks: 1,
          fuseTicks: 10,
          blastRadius: 90,
          burnDurationTicks: 120,
          burnDps: 18,
        };
        s.sim.projectiles = [mortarProj];
        const internals = s as unknown as {
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.syncRedlineProjectiles(true, false, true);

        s.update(100, 17);

        expect(s.sim.lastEvents.some((e) => e.type === 'fuel_air_blast')).toBe(true);
        expect(s.sim.lastEvents.some((e) => e.type === 'mortar_detonate')).toBe(true);
        const crownHits = s.sim.lastEvents.filter(
          (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === crown.id,
        );
        expect(crownHits.length, 'both mortar_detonate and fuel_air_blast hit Ashencrown').toBe(2);
        const law3Rings = s.impactRings.filter((r) => r.active && r.color === 0xdcb93a);
        const redlineHitRings = s.impactRings.filter(
          (r) => r.active && r.color === 0xff6b2b && r.startRadius === 4,
        );
        expect(
          law3Rings.length,
          'ONLY hot mortar hit (1) emits Law-3 golden ring; secondary fuel_air_blast hit emits 0',
        ).toBe(1);
        expect(
          redlineHitRings.length,
          'Boss #34 Law-3/Redline ring mutex: Law-3 golden ring supersedes Redline ring on Boss, and fuel_air_blast emits 0',
        ).toBe(0);
        expect(enqueuedHits.length, '2 hits enqueued (mortar + fuel_air)').toBe(2);
        expect(enqueuedHits[0]!.isRedline, 'mortar hit (first) is marked isRedline=true').toBe(true);
        expect(enqueuedHits[1]!.isRedline, 'fuel_air_blast hit (second) is marked isRedline=false').toBe(false);
      }
    });

    it('[R40-D1 · P1] marks #50 bulwark_slam hits as secondary (0 Law-3 golden sparks/ring, 0 Redline, 0 false clang on nearby slag-aegis) while preserving recordPrePierceBlockShieldsNear', () => {
      const makeAshencrownLaw3 = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        archetype: 'warden',
        x,
        y,
        vx: 0,
        vy: 30,
        speed: 30,
        radius: 51,
        hp: 2000,
        maxHp: 2200,
        shield: 0,
        maxShield: 34,
        armor: 0,
        hardness: 0.65,
        contactDamage: 24,
        reward: 220,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        hitFlashMs: 0,
        tidebringerId: 'tidebringer-ashencrown',
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
      });

      // Sub-case A: Ashencrown Law 3 melee hits barrier -> triggers #50 bulwark_slam hitting Boss + nearby shielded slag-aegis
      // with preStepProjectileCount === 0 and heat >= 50% (Redline + Law 3) ->
      // 0 golden Law-3 rings/sparks, 0 Redline styling, 0 false clang, AND recordPrePierceBlockShieldsNear still records aegis.id
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'survival-kinetic-bulwark-slam', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.cardMods.ventBarrierMax = 60;
        s.sim.cardMods.ventBarrierHp = 40;
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 82; // Law 3 >= 50% + Redline zone
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.sim.projectiles = [];
        s.pointerDownLeft = false;

        // Place Ashencrown right at defense line (y === DEFENSE_LINE_Y) so melee triggers barrier absorb (24 >= 16 threshold) -> bulwark_slam
        const crown = makeAshencrownLaw3(1520, 270, DEFENSE_LINE_Y);
        const nearbyAegis = { ...makeSlagAegis(1521, 270, 720, 200, 300), kbResist: 0 };
        s.sim.ashers = [crown, nearbyAegis];

        const internals = s as unknown as {
          midTickDisplacedIds: Int32Array;
          midTickDisplacedCount: number;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        expect(
          s.sim.lastEvents.some((e) => e.type === 'bulwark_slam'),
          'Sub-case A precondition: bulwark_slam triggered on Ashencrown Law 3 melee barrier absorb',
        ).toBe(true);
        expect(crown.hp, 'bulwark_slam damaged Ashencrown').toBeLessThan(2000);
        expect(nearbyAegis.shield, 'bulwark_slam damaged nearby shielded slag-aegis').toBeLessThan(200);
        expect(nearbyAegis.y, 'bulwark_slam knocked back nearby slag-aegis').toBeLessThan(710);
        expect(
          clangSpy,
          'bulwark_slam hitting nearby shielded slag-aegis must emit 0 false shield-block clang',
        ).not.toHaveBeenCalled();
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'bulwark_slam on Law-3 Ashencrown must emit 0 golden Law-3 counterplay rings (0xdcb93a)',
        ).toBe(false);
        expect(
          s.particles.some((p) => p.active && p.color === 0xfde047),
          'bulwark_slam on Law-3 Ashencrown must emit 0 Law-3 solar-gold sparks (0xfde047)',
        ).toBe(false);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xff6b2b),
          'bulwark_slam must emit 0 Redline molten-gold rings (0xff6b2b)',
        ).toBe(false);
        expect(enqueuedHits.length, '2 bulwark_slam hits enqueued (Boss + aegis)').toBe(2);
        expect(
          enqueuedHits.every((h) => !h.isRedline),
          'bulwark_slam hits must have isRedline === false',
        ).toBe(true);
        let aegisRecordedDisplaced = false;
        for (let k = 0; k < internals.midTickDisplacedCount; k += 1) {
          if (internals.midTickDisplacedIds[k] === nearbyAegis.id) {
            aegisRecordedDisplaced = true;
            break;
          }
        }
        expect(
          aegisRecordedDisplaced,
          'recordPrePierceBlockShieldsNear must still record nearby shielded slag-aegis as mid-tick displaced',
        ).toBe(true);
      }

      // Sub-case B: Turret fires a non-redline piercing shot straight at nearbyAegis (sameTickFireRay) on the same tick
      // Ashencrown melee triggers bulwark_slam -> piercing shot gets 1 true clang, bulwark_slam gets 0 extra clang & 0 Law-3 ring
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'survival-kinetic-bulwark-slam', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.cardMods.ventBarrierMax = 60;
        s.sim.cardMods.ventBarrierHp = 40;
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 58; // Law 3 >= 50%, below Redline
        s.sim.turret.overheated = false;
        s.sim.turret.fireCooldown = 0;
        s.sim.projectiles = [];
        s.aimX = 270;
        s.aimY = 400;
        s.pointerDownLeft = true;

        // Place Ashencrown slightly off-ray at (330, DEFENSE_LINE_Y) so vertical shot misses Boss and hits nearbyAegis at (270, 790)
        const crown = makeAshencrownLaw3(1522, 330, DEFENSE_LINE_Y);
        const nearbyAegis = { ...makeSlagAegis(1523, 270, 790, 200, 300), kbResist: 0 };
        s.sim.ashers = [crown, nearbyAegis];

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        expect(s.sim.lastEvents.some((e) => e.type === 'fire')).toBe(true);
        expect(s.sim.lastEvents.some((e) => e.type === 'bulwark_slam')).toBe(true);
        const aegisHits = s.sim.lastEvents.filter(
          (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === nearbyAegis.id,
        );
        expect(aegisHits.length, 'both piercing shot and bulwark_slam hit nearbyAegis').toBe(2);
        expect(
          clangSpy,
          'only the piercing shot (1) may clang on nearbyAegis; bulwark_slam must emit 0 false clang',
        ).toHaveBeenCalledTimes(1);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'bulwark_slam hitting off-ray Law-3 Ashencrown must emit 0 golden Law-3 rings',
        ).toBe(false);
      }
    });

    it('[R40-D1 R2 · P1-1] marks #06 Corpse Shrapnel inside #37 fuel_air_blast as secondary in BOTH Direction A (T_1.id < T_2.id) and Direction B (T_k.id < T_m.id)', () => {
      const makeAshencrownLaw3 = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        archetype: 'warden',
        x,
        y,
        vx: 0,
        vy: 20,
        speed: 20,
        radius: 51,
        hp: 2000,
        maxHp: 2200,
        shield: 0,
        maxShield: 34,
        armor: 0,
        hardness: 0.65,
        contactDamage: 24,
        reward: 220,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        hitFlashMs: 0,
        tidebringerId: 'tidebringer-ashencrown',
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
      });

      // Direction A (T_1.id < T_2.id): fuel_air kills T_1 (1701) -> collinear #06 shrapnel hits T_2 (1702, Law-3 Ashencrown)
      // BEFORE fuel_air directly hits T_2 (1702). Both shrapnel & direct fuel_air hits (and T_1 hit) must be marked secondary!
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-shrapnel-deathburst', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false;
        s.sim.tick = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 70; // Redline (70%->~89%, no overheat!) AND Law 3 >= 50%
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.overheated = false;
        s.sim.projectiles = [];
        s.aimX = 200;
        s.aimY = 790;
        s.pointerDownLeft = true; // same-tick fire hits off-axis trigger at (222, 798) with preStepProjectileCount === 0!

        const trigger = { ...makeSlagAegis(1705, 222, 798, 0, 400), kbResist: 1 };
        const victimT1 = {
          ...makeSlagAegis(1701, 270, 745, 0, 5),
          maxHp: 200,
          armor: 0,
          radius: 18,
          kbResist: 1,
        };
        const crownT2 = makeAshencrownLaw3(1702, 270, 685); // strictly collinear F(270,795)->T1(270,745)->T2(270,685), T1.id < T2.id
        s.sim.ashers = [trigger, victimT1, crownT2];
        s.sim.burnZones = [
          {
            id: 9101,
            x: 270,
            y: 795,
            radius: 85,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];

        const internals = s as unknown as {
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });

        s.update(100, 17);

        expect(s.sim.turret.overheated, 'Dir A precondition: turret did not overheat').toBe(false);
        expect(s.sim.lastEvents.some((e) => e.type === 'fuel_air_blast'), 'Dir A: fuel_air_blast fired').toBe(true);
        expect(victimT1.hp, 'Dir A: T_1 killed by fuel_air_blast').toBe(0);
        const crownHits = s.sim.lastEvents.filter(
          (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === crownT2.id,
        );
        // bcc469e P0-3 passes shrapnelDepth=2 on #37 fuel_air_blast so live #37 kills do not cascade #06 shrapnel
        expect(crownHits.length, 'Dir A: Law-3 Ashencrown received direct fuel_air_blast hit (0 cascaded shrapnel under P0-3)').toBe(1);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Dir A: fuel_air_blast on Law-3 Ashencrown may not emit golden Law-3 ring',
        ).toBe(false);
        expect(
          s.particles.some(
            (p) => p.active && p.color === 0xfde047 && Math.hypot(p.x - crownT2.x, p.y - crownT2.y) < 48,
          ),
          'Dir A: fuel_air_blast on Law-3 Ashencrown may not emit Law-3 solar-gold sparks at Boss',
        ).toBe(false);
        const crownEnqueued = enqueuedHits.filter((h) => h.targetId === String(crownT2.id));
        const t1Enqueued = enqueuedHits.filter((h) => h.targetId === String(victimT1.id));
        expect(crownEnqueued.length).toBe(1);
        expect(
          crownEnqueued.every((h) => !h.isRedline),
          'Dir A: fuel_air hit on T_2 must have isRedline === false',
        ).toBe(true);
        expect(t1Enqueued.length).toBe(1);
        expect(
          t1Enqueued[0]!.isRedline,
          'Dir A: fuel_air hit on T_1 must NOT be abandoned (isRedline === false)',
        ).toBe(false);
      }

      // Direction B (T_k.id < T_m.id): fuel_air directly hits T_k (1710, Law-3 Ashencrown) FIRST, then kills T_m (1711)
      // whose collinear #06 shrapnel hits T_k (1710) SECOND. Both direct fuel_air and trailing shrapnel must be marked secondary!
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-shrapnel-deathburst', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false;
        s.sim.tick = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 70; // Redline (70%->~89%, no overheat!) AND Law 3 >= 50%
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.overheated = false;
        s.sim.projectiles = [];
        s.aimX = 200;
        s.aimY = 790;
        s.pointerDownLeft = true;

        const trigger = { ...makeSlagAegis(1715, 222, 798, 0, 400), kbResist: 1 };
        const crownTk = makeAshencrownLaw3(1710, 270, 685); // SMALLER id (1710 < 1711) -> hit by fuel_air FIRST, then shrapnel SECOND!
        const victimTm = {
          ...makeSlagAegis(1711, 270, 745, 0, 5),
          maxHp: 200,
          armor: 0,
          radius: 18,
          kbResist: 1,
        };
        s.sim.ashers = [trigger, crownTk, victimTm];
        s.sim.burnZones = [
          {
            id: 9102,
            x: 270,
            y: 795,
            radius: 85,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];

        const internals = s as unknown as {
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });

        s.update(100, 17);

        expect(s.sim.turret.overheated, 'Dir B precondition: turret did not overheat').toBe(false);
        expect(s.sim.lastEvents.some((e) => e.type === 'fuel_air_blast'), 'Dir B: fuel_air_blast fired').toBe(true);
        expect(victimTm.hp, 'Dir B: T_m killed by fuel_air_blast').toBe(0);
        const crownHits = s.sim.lastEvents.filter(
          (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === crownTk.id,
        );
        expect(crownHits.length, 'Dir B: Law-3 Ashencrown received direct fuel_air_blast hit (0 cascaded shrapnel under P0-3)').toBe(1);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Dir B: direct fuel_air_blast on Law-3 Ashencrown may not emit golden Law-3 ring',
        ).toBe(false);
        expect(
          s.particles.some(
            (p) => p.active && p.color === 0xfde047 && Math.hypot(p.x - crownTk.x, p.y - crownTk.y) < 48,
          ),
          'Dir B: direct fuel_air_blast on Law-3 Ashencrown may not emit Law-3 solar-gold sparks at Boss',
        ).toBe(false);
        const crownEnqueued = enqueuedHits.filter((h) => h.targetId === String(crownTk.id));
        expect(crownEnqueued.length).toBe(1);
        expect(
          crownEnqueued.every((h) => !h.isRedline),
          'Dir B: direct fuel_air hit on T_k must have isRedline === false',
        ).toBe(true);
      }

      // Synthetic fallback (eventSpan === undefined): verify BOTH Dir A (shrapnel before direct) and Dir B (direct before shrapnel)
      // collinear nested hits inside fuel_air_blast remain secondary (isRedline === false, 0 Law-3 golden ring).
      for (const dir of ['A', 'B'] as const) {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.145;
        s.sim.cardMods.corpseShrapnelRadius = 48;
        s.sim.turret.heat = 70;
        s.sim.turret.overheated = false;
        const crown = makeAshencrownLaw3(dir === 'A' ? 1722 : 1720, 270, 685);
        s.sim.ashers = [crown];
        s.capturePreStepAsherSnapshots();
        const internals = s as unknown as {
          preStepProjectileCount: number;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        internals.preStepProjectileCount = 0;
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        const t1Hit: SimEvent = {
          type: 'hit', tick: 40, targetId: 1721, x: 270, y: 745, damage: 60, isCrit: false,
          shieldDamage: 0, hpDamage: 5, armorMitigated: 0, hardness: 0, piercedCount: 0, angle: -Math.PI / 2, flashMs: 65,
        };
        const t1Kill: SimEvent = {
          type: 'kill', tick: 40, targetId: 1721, kind: 'slag-aegis', x: 270, y: 745, radius: 18,
          angle: -Math.PI / 2, overkillDamage: 55, isCrit: false, isBoss: false, isSplit: false, reward: 10,
        };
        const shrapnelHit: SimEvent = {
          type: 'hit', tick: 40, targetId: crown.id, x: 270, y: 685, damage: 29, isCrit: false,
          shieldDamage: 0, hpDamage: 29, armorMitigated: 0, hardness: 0.65, piercedCount: 0, angle: -Math.PI / 2, flashMs: 65,
        };
        const directCrownHit: SimEvent = {
          type: 'hit', tick: 40, targetId: crown.id, x: 270, y: 685, damage: 60, isCrit: false,
          shieldDamage: 0, hpDamage: 60, armorMitigated: 0, hardness: 0.65, piercedCount: 0, angle: -Math.PI / 2, flashMs: 65,
        };
        const faEv: SimEvent = {
          type: 'fuel_air_blast', tick: 40, x: 270, y: 795, radiusPx: 124, damage: 60, hitCount: 2,
        };
        s.consumeSimEvents(
          dir === 'A'
            ? [t1Hit, t1Kill, shrapnelHit, directCrownHit, faEv]
            : [directCrownHit, t1Hit, t1Kill, shrapnelHit, faEv],
        );
        expect(s.impactRings.some((r) => r.active && r.color === 0xdcb93a), `Synthetic Dir ${dir}: 0 Law-3 ring`).toBe(false);
        const crownEnq = enqueuedHits.filter((h) => h.targetId === String(crown.id));
        expect(crownEnq.length, `Synthetic Dir ${dir}: both nested hits enqueued`).toBe(2);
        expect(crownEnq.every((h) => !h.isRedline), `Synthetic Dir ${dir}: both hits secondary`).toBe(true);
      }
    });

    it('[R40-D1 R2 · P1-2] records #35 overkill_blast mid-tick knockback displacement so subsequent #37 fuel_air_blast hits on displaced targets stay secondary (0 false clang / 0 Redline / 0 Law-3 ring)', () => {
      const makeAshencrownLaw3 = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        archetype: 'warden',
        x,
        y,
        vx: 0,
        vy: 20,
        speed: 20,
        radius: 51,
        hp: 2000,
        maxHp: 2200,
        shield: 0,
        maxShield: 34,
        armor: 0,
        hardness: 0.65,
        contactDamage: 24,
        reward: 220,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        hitFlashMs: 0,
        tidebringerId: 'tidebringer-ashencrown',
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
      });

      // Sub-case A: Live stepSim with #35 overkill_blast + #37 fuel_air_blast firing together ->
      // overkill_blast knocks back shielded slag-aegis and records it in midTickDisplacedIds, with 0 false clang / 0 Redline
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 6;
        expect(applyUpgradeCard(s.sim, 'ballistics-overkill-concussion', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false;
        s.sim.tick = 40;
        s.sim.turret.heat = 82;
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.pointerDownLeft = false;

        const frontVictim = { ...makeSlagAegis(1720, 270, 440, 0, 5), armor: 0, radius: 16, kbResist: 1 };
        const backAegis = { ...makeSlagAegis(1721, 270, 395, 200, 300), kbResist: 0 };
        s.sim.ashers = [frontVictim, backAegis];
        s.sim.burnZones = [
          {
            id: 9103,
            x: 270,
            y: 440,
            radius: 75,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];
        const slug: Projectile = {
          ...makeLinearProjectile(1820, 270, 468, -1800, 0, 'ridgebreaker', 'pierce_slug'),
          damage: 100,
          baseDamage: 100,
          inRedline: false,
        };
        s.sim.projectiles = [slug];

        const internals = s as unknown as {
          midTickDisplacedIds: Int32Array;
          midTickDisplacedCount: number;
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
        };
        internals.syncRedlineProjectiles(false, false, false);
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        expect(s.sim.lastEvents.some((e) => e.type === 'overkill_blast'), 'Sub-case A: overkill_blast fired').toBe(true);
        expect(s.sim.lastEvents.some((e) => e.type === 'fuel_air_blast'), 'Sub-case A: fuel_air_blast fired').toBe(true);
        expect(backAegis.y, 'Sub-case A: backAegis knocked back by #35 overkill_blast').toBeLessThan(390);
        expect(clangSpy, 'Sub-case A: overkill_blast + fuel_air_blast emit 0 false clang').not.toHaveBeenCalled();
        let backRecordedDisplaced = false;
        for (let k = 0; k < internals.midTickDisplacedCount; k += 1) {
          if (internals.midTickDisplacedIds[k] === backAegis.id) {
            backRecordedDisplaced = true;
            break;
          }
        }
        expect(
          backRecordedDisplaced,
          'Sub-case A: overkill_blast Pass 1 must record knocked-back target in midTickDisplacedIds',
        ).toBe(true);
      }

      // Sub-case B: Displaced target struck by fuel_air_blast AFTER overkill_blast (BOTH killIdx >= 0 and fallback killIdx < 0 loops)
      // Must NOT fail centerMismatch -> 0 false Law-3 golden ring, 0 false Redline, 0 false clang!
      for (const withKillEvent of [true, false]) {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 82; // Law 3 + Redline
        s.sim.turret.inRedlineZone = true;
        s.sim.turret.overheated = false;
        s.sim.projectiles = [];

        const crown = makeAshencrownLaw3(1724, 270, 390);
        const aegis = { ...makeSlagAegis(1725, 270, 340, 200, 300), kbResist: 0 };
        s.sim.ashers = [crown, aegis];
        s.capturePreStepAsherSnapshots();

        // Simulate #35 overkill_blast displacing crown (390->372) and aegis (340->322) mid-tick before fuel_air_blast hits them
        crown.y = 372;
        aegis.y = 322;

        const internals = s as unknown as {
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');

        const batch: SimEvent[] = [];
        if (withKillEvent) {
          batch.push({
            type: 'kill',
            tick: 40,
            targetId: 1723,
            kind: 'crawler',
            x: 270,
            y: 420,
            radius: 15,
            reward: 5,
            isBoss: false,
            isCrit: false,
            isSplit: false,
            overkillDamage: 50,
            angle: -Math.PI / 2,
          });
        }
        batch.push(
          {
            type: 'hit',
            tick: 40,
            targetId: crown.id,
            x: 270,
            y: 390,
            damage: 32,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 32,
            armorMitigated: 0,
            hardness: 0.65,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'hit',
            tick: 40,
            targetId: aegis.id,
            x: 270,
            y: 340,
            damage: 32,
            isCrit: false,
            shieldDamage: 32,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.65,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'overkill_blast',
            tick: 40,
            x: 270,
            y: 420,
            radiusPx: 95,
            damage: 32,
            hitCount: 2,
            angle: -Math.PI / 2,
          },
          // Displaced fuel_air_blast hits at new post-knockback centers (y=372 and y=322)!
          {
            type: 'hit',
            tick: 40,
            targetId: crown.id,
            x: 270,
            y: 372,
            damage: 48,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 48,
            armorMitigated: 0,
            hardness: 0.65,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'hit',
            tick: 40,
            targetId: aegis.id,
            x: 270,
            y: 322,
            damage: 48,
            isCrit: false,
            shieldDamage: 48,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.65,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'fuel_air_blast',
            tick: 40,
            x: 270,
            y: 420,
            radiusPx: 110,
            damage: 48,
            hitCount: 2,
          } as SimEvent,
        );

        s.consumeSimEvents(batch);

        const label = withKillEvent ? 'killIdx>=0' : 'fallback';
        expect(clangSpy, `Sub-case B (${label}): 0 false clang on displaced aegis`).not.toHaveBeenCalled();
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          `Sub-case B (${label}): 0 false golden Law-3 rings on displaced Ashencrown`,
        ).toBe(false);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xff6b2b),
          `Sub-case B (${label}): 0 false Redline rings on displaced fuel_air_blast targets`,
        ).toBe(false);
        expect(enqueuedHits.length, `Sub-case B (${label}): 4 hits enqueued`).toBe(4);
        expect(
          enqueuedHits.every((h) => !h.isRedline),
          `Sub-case B (${label}): all overkill_blast & displaced fuel_air_blast hits must have isRedline === false`,
        ).toBe(true);
      }
    });

    it('[R40-D1 R2 · P1-3] preserves primary hovering returning_blade (tidereel) clang/Redline/Law-3 when 0-hit or cooldown #37 fuel_air_blast detonates', () => {
      // Sub-case A: Hovering Redline tidereel blade strikes shielded slag-aegis (on lastFuelAirHitTick cooldown) ->
      // triggers 0-hit fuel_air_blast(hitCount: 0). Blade hit MUST NOT be stolen: 1 true clang + 1 shield-block ring + isRedline=true!
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 6;
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false;
        s.sim.tick = 40;
        s.sim.turret.heat = 82;
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.pointerDownLeft = false;

        // aegis on cooldown -> fuel_air_blast hits 0 targets (hitCount === 0)!
        const aegis = {
          ...makeSlagAegis(1730, 270, 410, 200, 300),
          kbResist: 1,
          lastFuelAirHitTick: 39,
        };
        s.sim.ashers = [aegis];
        s.sim.burnZones = [
          {
            id: 9104,
            x: 270,
            y: 440,
            radius: 75,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];
        // Hovering blade at EXACT burn zone center (270, 440): hover hit emits center (270, 410) & radial angle -PI/2!
        const hoverBlade: Projectile = {
          id: 1830,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 440,
          prevX: 270,
          prevY: 440,
          vx: 0,
          vy: 0,
          radius: 14,
          damage: 32,
          baseDamage: 32,
          isCrit: false,
          inRedline: true,
          pierceLeft: 3,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 15,
          originX: 270,
          originY: 860,
          targetX: 270,
          targetY: 440,
          blastRadius: 36,
          bladePhase: 'hover',
          hoverTicksLeft: 8,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0,
          returnTotalTicks: 0,
          bladeMaxPierce: 3,
        };
        s.sim.projectiles = [hoverBlade];

        const internals = s as unknown as {
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.syncRedlineProjectiles(true, false, false);

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        const faEv = s.sim.lastEvents.find((e) => e.type === 'fuel_air_blast');
        // After P1 #37 cooldown-waste fix, a sole alive target on 15-tick CD does NOT waste the burn zone for hitCount=0!
        expect(faEv, 'Sub-case A: cooldown-only zone is preserved (no 0-hit waste)').toBeUndefined();
        expect(s.sim.burnZones.length, 'Sub-case A: burn zone preserved while sole target is on 15-tick CD').toBe(1);
        expect(
          clangSpy,
          'Sub-case A: hovering returning_blade keeps its true pierce-block clang',
        ).toHaveBeenCalledTimes(1);
        expect(enqueuedHits.length, 'exact 1 hover blade hit enqueued').toBe(1);
        expect(
          enqueuedHits[0]!.isRedline,
          'Sub-case A: hovering Redline blade hit must retain isRedline === true',
        ).toBe(true);
      }

      // Sub-case B: Hovering Redline blade hits cooldown aegis (1731) -> fuel_air_blast hits 1 OTHER target bystander (1732, hitCount === 1) ->
      // bystander hit marked secondary (isRedline=false), cooldown aegis hover hit PRESERVED (1 true clang + isRedline=true)!
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 6;
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false;
        s.sim.tick = 40;
        s.sim.turret.heat = 82;
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.pointerDownLeft = false;

        const cooldownAegis = {
          ...makeSlagAegis(1731, 270, 410, 200, 300),
          kbResist: 1,
          lastFuelAirHitTick: 39,
        };
        // bystander outside hover blade reach (dist=85 > 36+28=64) but inside fuel_air_blast reach (75*1.45+28=136)
        const bystander = { ...makeSlagAegis(1732, 355, 440, 200, 300), kbResist: 1 };
        s.sim.ashers = [cooldownAegis, bystander];
        s.sim.burnZones = [
          {
            id: 9105,
            x: 270,
            y: 440,
            radius: 75,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];
        const hoverBlade: Projectile = {
          id: 1831,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 440,
          prevX: 270,
          prevY: 440,
          vx: 0,
          vy: 0,
          radius: 14,
          damage: 32,
          baseDamage: 32,
          isCrit: false,
          inRedline: true,
          pierceLeft: 3,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 15,
          originX: 270,
          originY: 860,
          targetX: 270,
          targetY: 440,
          blastRadius: 36,
          bladePhase: 'hover',
          hoverTicksLeft: 8,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0,
          returnTotalTicks: 0,
          bladeMaxPierce: 3,
        };
        s.sim.projectiles = [hoverBlade];

        const internals = s as unknown as {
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.syncRedlineProjectiles(true, false, false);

        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.update(100, 17);

        const faEv = s.sim.lastEvents.find((e) => e.type === 'fuel_air_blast');
        expect(faEv, 'Sub-case B: fuel_air_blast detonated').toBeDefined();
        expect(
          clangSpy,
          'Sub-case B: cooldown aegis hover hit keeps its 1 true clang while bystander fuel_air hit emits 0 clang',
        ).toHaveBeenCalledTimes(1);
        const aegisEnq = enqueuedHits.find((h) => h.targetId === String(cooldownAegis.id));
        const bystanderEnq = enqueuedHits.find((h) => h.targetId === String(bystander.id));
        expect(aegisEnq?.isRedline, 'Sub-case B: hover blade hit retains isRedline=true').toBe(true);
        expect(bystanderEnq?.isRedline, 'Sub-case B: fuel_air_blast hit marked isRedline=false').toBe(false);
        expect((faEv as { readonly hitCount?: number } | undefined)?.hitCount).toBe(1);
      }

      // Sub-case C (Synthetic fallback guard — hitCount === undefined):
      // Even when a synthetic fuel_air_blast event omits hitCount, Pass 1 must still protect a hovering returning_blade hit!
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        const aegis = { ...makeSlagAegis(1735, 270, 410, 200, 300), kbResist: 1 };
        s.sim.ashers = [aegis];
        const hoverBlade: Projectile = {
          id: 1835,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 440,
          prevX: 270,
          prevY: 440,
          vx: 0,
          vy: 0,
          radius: 14,
          damage: 32,
          baseDamage: 32,
          isCrit: false,
          inRedline: true,
          pierceLeft: -1,
          piercedCount: 1,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [aegis.id],
          lifeTicks: 16,
          originX: 270,
          originY: 860,
          targetX: 270,
          targetY: 440,
          blastRadius: 36,
          bladePhase: 'hover',
          hoverTicksLeft: 7,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0,
          returnTotalTicks: 0,
          bladeMaxPierce: 3,
        };
        s.sim.projectiles = [hoverBlade];
        s.capturePreStepAsherSnapshots();
        const internals = s as unknown as {
          preStepProjectileCount: number;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        internals.preStepProjectileCount = 0;
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        s.consumeSimEvents([
          {
            type: 'hit',
            tick: 40,
            targetId: aegis.id,
            x: 270,
            y: 410,
            damage: 32,
            isCrit: false,
            shieldDamage: 32,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.65,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'fuel_air_blast',
            tick: 40,
            x: 270,
            y: 440,
            radiusPx: 108,
            damage: 50,
          },
        ]);
        expect(enqueuedHits.length, 'Sub-case C: 1 hover blade hit enqueued').toBe(1);
        expect(
          enqueuedHits[0]!.isRedline,
          'Sub-case C: synthetic fuel_air_blast without hitCount must still preserve hovering returning_blade Redline attribution',
        ).toBe(true);
      }
    });

    it('[R40-D1 R2 · P1-4] preserves cinderlob Redline/Law-3 mortar attribution when #06 shrapnel or #55 shoulder shot inflates unmarked hits in mortar reach alongside #37 fuel_air_blast', () => {
      const makeAshencrownLaw3 = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        archetype: 'warden',
        x,
        y,
        vx: 0,
        vy: 20,
        speed: 20,
        radius: 51,
        hp: 2000,
        maxHp: 2200,
        shield: 0,
        maxShield: 34,
        armor: 0,
        hardness: 0.65,
        contactDamage: 24,
        reward: 220,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        hitFlashMs: 0,
        tidebringerId: 'tidebringer-ashencrown',
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
      });

      // Sub-case A: Hot Redline/Law-3 cinderlob mortar kills victim (spawning #06 shrapnel on Ashencrown) + hits Ashencrown
      // (on fuel-air cooldown -> 0-hit fuel_air_blast) -> mortar hit on Ashencrown MUST keep Law-3 golden ring & isRedline=true!
      {
        const { s } = createSceneHarness('cinderlob');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        // Enable #06 corpse shrapnel directly to exercise mortar-kill shrapnel + fuel_air_blast interaction
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.145;
        s.sim.cardMods.corpseShrapnelRadius = 48;
        s.sim.cardMods.corpseShrapnelArmorShred = 0.45;
        s.sim.tick = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 82;
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.pointerDownLeft = false;

        const victim = {
          ...makeSlagAegis(1740, 270, 420, 0, 5),
          maxHp: 200,
          armor: 0,
          radius: 16,
          kbResist: 1,
        };
        const crown = { ...makeAshencrownLaw3(1741, 270, 385), lastFuelAirHitTick: 39 };
        s.sim.ashers = [victim, crown];
        s.sim.burnZones = [
          {
            id: 9106,
            x: 270,
            y: 420,
            radius: 75,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];
        const mortarProj: Projectile = {
          id: 1840,
          weaponId: 'cinderlob',
          delivery: 'delayed_mortar',
          x: 270,
          y: 420,
          prevX: 270,
          prevY: 420,
          vx: 0,
          vy: 0,
          radius: 10,
          damage: 55,
          baseDamage: 55,
          isCrit: false,
          inRedline: true,
          inLaw3Hot: true,
          pierceLeft: 0,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 10,
          targetX: 270,
          targetY: 420,
          fuseRemainingTicks: 1,
          fuseTicks: 10,
          blastRadius: 90,
          burnDurationTicks: 120,
          burnDps: 18,
        };
        s.sim.projectiles = [mortarProj];

        const internals = s as unknown as {
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.syncRedlineProjectiles(true, false, true);

        s.update(100, 17);

        const faEv = s.sim.lastEvents.find((e) => e.type === 'fuel_air_blast');
        // After P1 #37 cooldown-waste fix, mortar skips wasting the burn zone when the sole remaining target (Ashencrown) is on 15-tick CD!
        expect(faEv, 'Sub-case A: mortar skips 0-hit cooldown-only zone').toBeUndefined();
        expect(s.sim.burnZones.length, 'Sub-case A: old zone preserved + fresh mortar zone spawned').toBe(2);
        expect(s.sim.lastEvents.some((e) => e.type === 'mortar_detonate')).toBe(true);
        const crownHits = s.sim.lastEvents.filter(
          (e): e is Extract<typeof e, { type: 'hit' }> => e.type === 'hit' && e.targetId === crown.id,
        );
        expect(crownHits.length, 'Ashencrown received #06 shrapnel + mortar hit').toBe(2);
        const crownEnq = enqueuedHits.filter((h) => h.targetId === String(crown.id));
        expect(crownEnq.length).toBe(2);
        expect(
          crownEnq[1]!.isRedline,
          'Sub-case A: mortar primary hit on Ashencrown retains isRedline=true',
        ).toBe(true);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Sub-case A: mortar primary hit on Law-3 Ashencrown must retain its golden Law-3 ring (0xdcb93a)',
        ).toBe(true);
      }

      // Sub-case B: Draft-legal cinderlob + #55 shoulder_autocannon shot hitting bystander inside mortarReach earlier in the same tick,
      // followed by Redline/Law-3 mortar hitting Ashencrown (on cooldown) + bystander (hit by 1-hit fuel_air_blast) ->
      // mortar hit on Ashencrown MUST retain its exact Law-3 golden ring & isRedline=true while fuel_air_blast hit stays isRedline=false!
      {
        const { s } = createSceneHarness('cinderlob');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'chassis-shoulder-autocannon', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.tick = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 82;
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.pointerDownLeft = false;

        // bystander inside mortarReach (dist from (270,420) = 40 <= 90+28), struck by #55 shoulder shot FIRST, then mortar, then fuel_air_blast
        // crown on fuel-air cooldown so fuel_air_blast hits ONLY bystander (hitCount === 1)!
        const bystander = { ...makeSlagAegis(1745, 230, 420, 0, 300), kbResist: 1 };
        const crown = { ...makeAshencrownLaw3(1746, 270, 385), lastFuelAirHitTick: 39 };
        s.sim.ashers = [bystander, crown];
        s.sim.burnZones = [
          {
            id: 9107,
            x: 270,
            y: 420,
            radius: 75,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];
        const sentryShot: Projectile = {
          ...makeLinearProjectile(1845, 230, 454, -1400, 0, 'shoulder_autocannon', 'rapid_stream'),
          damage: 10,
          baseDamage: 10,
          inRedline: false,
          isDeployableShot: true,
        };
        const mortarProj: Projectile = {
          id: 1846,
          weaponId: 'cinderlob',
          delivery: 'delayed_mortar',
          x: 270,
          y: 420,
          prevX: 270,
          prevY: 420,
          vx: 0,
          vy: 0,
          radius: 10,
          damage: 55,
          baseDamage: 55,
          isCrit: false,
          inRedline: true,
          inLaw3Hot: true,
          pierceLeft: 0,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 10,
          targetX: 270,
          targetY: 420,
          fuseRemainingTicks: 1,
          fuseTicks: 10,
          blastRadius: 90,
          burnDurationTicks: 120,
          burnDps: 18,
        };
        s.sim.projectiles = [sentryShot, mortarProj];

        const internals = s as unknown as {
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.syncRedlineProjectiles(true, false, true);

        s.update(100, 17);

        const faEv = s.sim.lastEvents.find((e) => e.type === 'fuel_air_blast');
        expect(faEv, 'Sub-case B: fuel_air_blast detonated').toBeDefined();
        expect(s.sim.lastEvents.some((e) => e.type === 'mortar_detonate')).toBe(true);
        const bystanderEnq = enqueuedHits.filter((h) => h.targetId === String(bystander.id));
        const crownEnq = enqueuedHits.filter((h) => h.targetId === String(crown.id));
        expect(bystanderEnq.length, 'bystander hit by #55 sentry + mortar + fuel_air').toBe(3);
        expect(bystanderEnq[0]!.isRedline, '#55 sentry shot has isRedline=false').toBe(false);
        expect(bystanderEnq[1]!.isRedline, 'mortar hit on bystander has isRedline=true').toBe(true);
        expect(bystanderEnq[2]!.isRedline, 'fuel_air hit on bystander has isRedline=false').toBe(false);
        expect(crownEnq.length, 'crown hit ONLY by mortar (on fuel-air cooldown)').toBe(1);
        expect(
          crownEnq[0]!.isRedline,
          'Sub-case B: mortar hit on Law-3 Ashencrown must NOT be stolen by fuel_air_blast despite earlier #55 shot in mortarReach',
        ).toBe(true);
        const law3Rings = s.impactRings.filter((r) => r.active && r.color === 0xdcb93a);
        expect(
          law3Rings.length,
          'Sub-case B: mortar hit on Law-3 Ashencrown must emit its exact 1 golden Law-3 ring (0xdcb93a)',
        ).toBe(1);
        expect((faEv as { readonly hitCount?: number } | undefined)?.hitCount).toBe(1);
      }
    });

    it('[R40-D1 R3 · P1-1] preserves primary hovering tidereel hit on T0 across collinear depth-2 shrapnel kill S1 + direct T2 and exact sReach (+0.5px outside) in both live eventSpan and synthetic fallback', () => {
      const makeAshencrownLaw3 = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        archetype: 'warden',
        x,
        y,
        vx: 0,
        vy: 20,
        speed: 20,
        radius: 51,
        hp: 2000,
        maxHp: 2200,
        shield: 0,
        maxShield: 34,
        armor: 0,
        hardness: 0.65,
        contactDamage: 24,
        reward: 220,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        hitFlashMs: 0,
        tidebringerId: 'tidebringer-ashencrown',
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
      });

      // Sub-case A: Live stepSim with tidereel + #06 + #36 + #37 collinear lane:
      // T0 (Law-3 Ashencrown on #37 cooldown, hit by Redline/Law-3 hovering blade at BurnZone center) +
      // T1 (direct #37 kill, shrapnelDepth=1) + S1 (killed by T1's depth-1 shrapnel -> depth=2 emits 0 shrapnel) +
      // T2 (direct #37 hit collinear behind S1 within S1's sReach).
      // T0 MUST retain isRedline === true & Law-3 golden ring (0xdcb93a), while T1/S1/T2 stay isRedline === false!
      let capturedLiveEvents: readonly SimEvent[] = [];
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-shrapnel-deathburst', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false;
        s.sim.tick = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 82;
        s.sim.turret.fireCooldown = 10;
        s.sim.turret.overheated = false;
        s.pointerDownLeft = false;

        // BurnZone & hovering blade at (270, 520), zone radius=100 -> blastRadius=145 (100 * 1.45).
        // #06 world shrapnel radius = 48 * 0.75 = 36.
        // T0 (1900) at (270, 560) [dist from blade=40 <= 36+51=87, dist from T1=110 > 36+12+51=99] on #37 cooldown.
        // T1 (1901) at (270, 450, r=12) [dist from blade=70 > 36+12=48, inside blast=145+12].
        // S1 (1902) at (270, 420, r=12) [dist from T1=30 <= 36+12+12=60 -> killed by T1 depth-1 shrapnel -> depth-2 emits 0].
        // T2 (1903) at (270, 380, r=12) [dist from T1=70 > 60, dist from S1=40 <= 60, dist from zone=140 <= 145+12 -> direct #37 hit #2].
        const t0 = { ...makeAshencrownLaw3(1900, 270, 560), lastFuelAirHitTick: 39 };
        const t1 = { ...makeSlagAegis(1901, 270, 450, 0, 5), maxHp: 200, armor: 0, radius: 12, kbResist: 1 };
        const s1 = { ...makeSlagAegis(1902, 270, 420, 0, 5), maxHp: 200, armor: 0, radius: 12, kbResist: 1 };
        const t2 = { ...makeSlagAegis(1903, 270, 380, 0, 400), maxHp: 400, armor: 0, radius: 12, kbResist: 1 };
        s.sim.ashers = [t0, t1, s1, t2];
        s.sim.burnZones = [
          {
            id: 9201,
            x: 270,
            y: 520,
            radius: 100,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];
        const hoverBlade: Projectile = {
          id: 1990,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 520,
          prevX: 270,
          prevY: 520,
          vx: 0,
          vy: 0,
          radius: 14,
          damage: 32,
          baseDamage: 32,
          isCrit: false,
          inRedline: true,
          inLaw3Hot: true,
          pierceLeft: 3,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 15,
          originX: 270,
          originY: 860,
          targetX: 270,
          targetY: 520,
          blastRadius: 36,
          bladePhase: 'hover',
          hoverTicksLeft: 8,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0,
          returnTotalTicks: 0,
          bladeMaxPierce: 3,
        };
        s.sim.projectiles = [hoverBlade];

        const internals = s as unknown as {
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.syncRedlineProjectiles(true, false, true);

        s.update(100, 17);
        capturedLiveEvents = [...s.sim.lastEvents];

        const faEv = s.sim.lastEvents.find((e) => e.type === 'fuel_air_blast') as
          | { readonly hitCount?: number; readonly eventSpan?: number }
          | undefined;
        expect(faEv, 'Sub-case A: fuel_air_blast detonated').toBeDefined();
        // bcc469e P0-3 passes shrapnelDepth=2 on #37 so T1 does not emit #06 shrapnel onto S1; #37 directly hits T1, S1, and T2
        expect(faEv?.hitCount, 'Sub-case A: exact 3 direct fuel_air_blast hits (T1 + S1 + T2 under P0-3)').toBe(3);
        expect(t1.hp, 'Sub-case A: T1 killed by direct #37').toBe(0);
        expect(s1.hp, 'Sub-case A: S1 killed by direct #37').toBe(0);
        expect(t2.hp, 'Sub-case A: T2 survived direct #37 hit').toBeLessThan(400);

        const t0Enq = enqueuedHits.filter((h) => h.targetId === String(t0.id));
        const t1Enq = enqueuedHits.filter((h) => h.targetId === String(t1.id));
        const s1Enq = enqueuedHits.filter((h) => h.targetId === String(s1.id));
        const t2Enq = enqueuedHits.filter((h) => h.targetId === String(t2.id));
        expect(t0Enq.length, 'Sub-case A: T0 hit once by hovering blade').toBe(1);
        expect(t0Enq[0]!.isRedline, 'Sub-case A: T0 hovering blade hit retains isRedline === true').toBe(true);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Sub-case A: T0 Law-3 Ashencrown hover blade hit retains golden Law-3 ring (0xdcb93a)',
        ).toBe(true);
        expect(t1Enq.length).toBe(1);
        expect(t1Enq[0]!.isRedline, 'Sub-case A: T1 direct #37 hit is secondary').toBe(false);
        expect(s1Enq.length).toBe(1);
        expect(s1Enq[0]!.isRedline, 'Sub-case A: S1 direct #37 hit is secondary').toBe(false);
        expect(t2Enq.length).toBe(1);
        expect(t2Enq[0]!.isRedline, 'Sub-case A: T2 direct #37 hit is secondary').toBe(false);
        expect(faEv?.eventSpan, 'Sub-case A: live fuel_air_blast emits exact eventSpan').toBe(5);
      }

      // Sub-case B: Synthetic fallback (eventSpan === undefined, hitCount: 2) replay of the exact same collinear depth-2 kill lane!
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.145;
        s.sim.cardMods.corpseShrapnelRadius = 48;
        s.sim.turret.heat = 82;
        s.sim.turret.overheated = false;
        const t0 = makeAshencrownLaw3(1900, 270, 560);
        const t2 = { ...makeSlagAegis(1903, 270, 380, 0, 320), maxHp: 400, armor: 0, radius: 12, kbResist: 1 };
        s.sim.ashers = [t0, t2];
        const hoverBlade: Projectile = {
          id: 1991,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 520,
          prevX: 270,
          prevY: 520,
          vx: 0,
          vy: 0,
          radius: 14,
          damage: 32,
          baseDamage: 32,
          isCrit: false,
          inRedline: true,
          inLaw3Hot: true,
          pierceLeft: 2,
          piercedCount: 1,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [t0.id],
          lifeTicks: 16,
          originX: 270,
          originY: 860,
          targetX: 270,
          targetY: 520,
          blastRadius: 36,
          bladePhase: 'hover',
          hoverTicksLeft: 7,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0,
          returnTotalTicks: 0,
          bladeMaxPierce: 3,
        };
        s.sim.projectiles = [hoverBlade];
        s.capturePreStepAsherSnapshots();
        const internals = s as unknown as {
          preStepProjectileCount: number;
          preStepProjectiles: Array<Record<string, unknown>>;
          preStepProjById: Map<number, Record<string, unknown>>;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        internals.preStepProjectileCount = 0;
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        const syntheticEvents = capturedLiveEvents.map((e) =>
          e.type === 'fuel_air_blast'
            ? {
                type: 'fuel_air_blast' as const,
                tick: e.tick,
                x: e.x,
                y: e.y,
                radiusPx: e.radiusPx,
                damage: e.damage,
                hitCount: 2,
              }
            : e,
        );
        s.consumeSimEvents(syntheticEvents);
        const t0Enq = enqueuedHits.filter((h) => h.targetId === '1900');
        const t1Enq = enqueuedHits.filter((h) => h.targetId === '1901');
        const s1Enq = enqueuedHits.filter((h) => h.targetId === '1902');
        const t2Enq = enqueuedHits.filter((h) => h.targetId === '1903');
        expect(t0Enq[0]?.isRedline, 'Sub-case B (synthetic depth-2): T0 retains isRedline === true').toBe(true);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Sub-case B (synthetic depth-2): T0 retains Law-3 golden ring',
        ).toBe(true);
        expect(t1Enq[0]?.isRedline, 'Sub-case B: T1 stays secondary').toBe(false);
        expect(s1Enq[0]?.isRedline, 'Sub-case B: S1 stays secondary').toBe(false);
        expect(t2Enq[0]?.isRedline, 'Sub-case B: T2 stays secondary').toBe(false);
      }

      // Sub-case C: Synthetic fallback (eventSpan === undefined, hitCount: 2) with T2 sitting 0.5px BEYOND exact sReach
      // (sReach = 36 + 12 + 12 = 60, dist(T1, T2) = 60.5px) — +1px padding bug falsely classified T2 as shrapnel and stole T0!
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.145;
        s.sim.cardMods.corpseShrapnelRadius = 48;
        s.sim.turret.heat = 82;
        s.sim.turret.overheated = false;

        // T0 shielded slag-aegis (1910) hit by hovering Redline blade at (270, 520) -> true pierce-block clang!
        // T1 (1911) at (270, 450, r=12) killed by direct #37.
        // T2 (1912) at (270, 389.5, r=12) -> dist from T1 = 60.5px (EXACTLY 0.5px beyond exact sReach=60.0px!), direct #37 hit #2!
        const t0 = { ...makeSlagAegis(1910, 270, 560, 200, 300), kbResist: 1 };
        const t2 = { ...makeSlagAegis(1912, 270, 389.5, 0, 320), maxHp: 400, armor: 0, radius: 12, kbResist: 1 };
        s.sim.ashers = [t0, t2];
        const hoverBlade: Projectile = {
          id: 1992,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 520,
          prevX: 270,
          prevY: 520,
          vx: 0,
          vy: 0,
          radius: 14,
          damage: 32,
          baseDamage: 32,
          isCrit: false,
          inRedline: true,
          pierceLeft: -1,
          piercedCount: 1,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [t0.id],
          lifeTicks: 16,
          originX: 270,
          originY: 860,
          targetX: 270,
          targetY: 520,
          blastRadius: 36,
          bladePhase: 'hover',
          hoverTicksLeft: 7,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0,
          returnTotalTicks: 0,
          bladeMaxPierce: 3,
        };
        s.sim.projectiles = [hoverBlade];
        s.capturePreStepAsherSnapshots();
        const internals = s as unknown as {
          preStepProjectileCount: number;
          preStepProjectiles: Array<Record<string, unknown>>;
          preStepProjById: Map<number, Record<string, unknown>>;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const bladeSnap = {
          id: hoverBlade.id,
          x: 270,
          y: 520,
          vx: 0,
          vy: 0,
          inRedline: true,
          inLaw3Hot: false,
          hitsRemaining: 4,
          matchRadius: 68,
          preHitIdsRef: hoverBlade.hitIds,
          preHitIdsLen: 0,
          canBePierceBlocked: true,
          pierceLeft: 3,
          prePiercedCount: 0,
          minNextPiercedCount: 0,
          hadWallBounce: false,
          preBladePhase: 'hover',
          preHoverTicksLeft: 8,
          preStepIndex: 0,
        };
        internals.preStepProjectiles[0] = bladeSnap;
        internals.preStepProjById.set(hoverBlade.id, bladeSnap);
        internals.preStepProjectileCount = 1;
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        s.consumeSimEvents([
          {
            type: 'hit',
            tick: 40,
            targetId: t0.id,
            x: 270,
            y: 560,
            damage: 32,
            isCrit: false,
            shieldDamage: 32,
            hpDamage: 0,
            armorMitigated: 0,
            hardness: 0.65,
            piercedCount: 0,
            angle: Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'hit',
            tick: 40,
            targetId: 1911,
            x: 270,
            y: 450,
            damage: 60,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 5,
            armorMitigated: 0,
            hardness: 0,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'kill',
            tick: 40,
            targetId: 1911,
            kind: 'slag-aegis',
            x: 270,
            y: 450,
            radius: 12,
            angle: -Math.PI / 2,
            overkillDamage: 55,
            isCrit: false,
            isBoss: false,
            isSplit: false,
            reward: 10,
          },
          {
            type: 'hit',
            tick: 40,
            targetId: t2.id,
            x: 270,
            y: 389.5,
            damage: 60,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 60,
            armorMitigated: 0,
            hardness: 0,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'fuel_air_blast',
            tick: 40,
            x: 270,
            y: 520,
            radiusPx: 145,
            damage: 60,
            hitCount: 2,
          },
        ]);
        expect(clangSpy, 'Sub-case C (0.5px beyond sReach): T0 keeps its 1 true shield-block clang').toHaveBeenCalledTimes(1);
        const t0Enq = enqueuedHits.find((h) => h.targetId === String(t0.id));
        const t1Enq = enqueuedHits.find((h) => h.targetId === '1911');
        const t2Enq = enqueuedHits.find((h) => h.targetId === String(t2.id));
        expect(t0Enq?.isRedline, 'Sub-case C: T0 hover blade hit retains isRedline === true').toBe(true);
        expect(t1Enq?.isRedline, 'Sub-case C: T1 direct #37 hit stays secondary').toBe(false);
        expect(t2Enq?.isRedline, 'Sub-case C: T2 direct #37 hit stays secondary').toBe(false);
      }
    });

    it('[R40-D1 R3 · P1-2] tracks charge_interrupt non-boss relocation in midTickDisplacedIds so relocated non-slag-aegis ashers keep #37 secondary and Pass 2 hover blade matching intact', () => {
      const makeAshencrownLaw3ChargeReady = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        archetype: 'warden',
        x,
        y,
        vx: 0,
        vy: 14,
        speed: 14,
        radius: 51,
        hp: 2000,
        maxHp: 2200,
        shield: 50,
        maxShield: 100,
        armor: 0,
        hardness: 0.5,
        contactDamage: 24,
        reward: 220,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        hitFlashMs: 0,
        tidebringerId: 'tidebringer-ashencrown',
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        telegraphShieldDamageTaken: 40,
        chargeInterruptPushbackPx: 90,
      });

      const makeCrawler = (id: number, x: number, y: number, summonerBossId?: number): Asher => ({
        id,
        kind: 'ash-dragger',
        name: '灰拖者',
        archetype: 'crawler',
        x,
        y,
        vx: 0,
        vy: 34,
        speed: 34,
        radius: 16,
        hp: 300,
        maxHp: 300,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        contactDamage: 8,
        reward: 5,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        kbResist: 1,
        ...(summonerBossId !== undefined ? { summonerBossId } : {}),
      });

      // Sub-case A: Live stepSim — Law-3 Ashencrown (1700, charge_interrupt ready) + shielded slag-aegis (1702) +
      // non-slag-aegis ash-dragger (1705) right behind Boss in Boss's post-pushback landing zone inside BurnZone.
      // #37 breaks Boss shield -> charge_interrupt relocates 1705 -> #37 hits 1702 & relocated 1705.
      // ALL #37 hits (1700, 1702, 1705) stay secondary (0 false clang, 0 Law-3 ring/sparks, 0 Redline)
      // AND midTickDisplacedIds records non-boss 1705!
      let capturedLiveEvents: readonly SimEvent[] = [];
      let relocatedCrawlerX = 0;
      let relocatedCrawlerY = 0;
      let relocatedBossY = 0;
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false;
        s.sim.tick = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 70; // Law-3 >= 50% + Redline zone without overheating
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.overheated = false;
        s.sim.projectiles = [];
        s.aimX = 180;
        s.aimY = 470;
        s.pointerDownLeft = true;

        const crown = makeAshencrownLaw3ChargeReady(1700, 270, 460);
        const aegis = { ...makeSlagAegis(1702, 210, 440, 200, 300), kbResist: 1 };
        // Non-slag-aegis crawler positioned directly at Boss's post-pushback y = 460 - 90 = 370 (within BurnZone blast)!
        const crawler = makeCrawler(1705, 270, 370);
        // Trigger off-ray at (220, 480) on #37 cooldown so turret fire hits trigger -> detonates BurnZone centered (270, 440)
        const trigger = { ...makeSlagAegis(1708, 220, 505, 0, 400), kbResist: 1, lastFuelAirHitTick: 39 };
        s.sim.ashers = [crown, aegis, crawler, trigger];
        s.sim.burnZones = [
          {
            id: 9202,
            x: 270,
            y: 440,
            radius: 100,
            dps: 30,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];
        // Fire linear shot aimed at trigger (220, 505) so same-tick fire hits trigger cleanly
        s.aimX = 220;
        s.aimY = 505;
        const shot: Projectile = {
          ...makeLinearProjectile(1995, 220, 535, -1800, 0, 'ridgebreaker', 'pierce_slug'),
          damage: 20,
          baseDamage: 20,
          inRedline: false,
          inLaw3Hot: false,
          pierceLeft: 0,
        };
        s.sim.projectiles = [shot];
        s.pointerDownLeft = false;

        const internals = s as unknown as {
          midTickDisplacedIds: Int32Array;
          midTickDisplacedCount: number;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');

        s.update(100, 17);
        capturedLiveEvents = [...s.sim.lastEvents];
        relocatedCrawlerX = crawler.x;
        relocatedCrawlerY = crawler.y;
        relocatedBossY = crown.y;

        expect(
          s.sim.lastEvents.some(
            (e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
          ),
          'Sub-case A precondition: #37 shield-break triggered charge_interrupt',
        ).toBe(true);
        expect(s.sim.lastEvents.some((e) => e.type === 'fuel_air_blast'), 'Sub-case A: fuel_air_blast fired').toBe(true);
        expect(
          Math.hypot(crawler.x - 270, crawler.y - 370),
          'Sub-case A precondition: charge_interrupt clearance relocated ash-dragger 1705 > 10px',
        ).toBeGreaterThan(10);
        expect(
          s.sim.lastEvents.some((e) => e.type === 'hit' && e.targetId === 1700),
          'Sub-case A: #37 hit Boss 1700',
        ).toBe(true);
        expect(
          s.sim.lastEvents.some((e) => e.type === 'hit' && e.targetId === 1702),
          'Sub-case A: #37 hit shielded slag-aegis 1702',
        ).toBe(true);
        expect(
          s.sim.lastEvents.some((e) => e.type === 'hit' && e.targetId === 1705),
          'Sub-case A: #37 hit relocated ash-dragger 1705',
        ).toBe(true);

        expect(clangSpy, 'Sub-case A: 0 false shield-block clang on 1702').not.toHaveBeenCalled();
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Sub-case A: 0 false Law-3 golden rings on Boss 1700',
        ).toBe(false);
        expect(
          s.particles.some((p) => p.active && p.color === 0xfde047),
          'Sub-case A: 0 false Law-3 solar-gold sparks on Boss 1700',
        ).toBe(false);
        for (const id of ['1700', '1702', '1705']) {
          const hit = enqueuedHits.find((h) => h.targetId === id);
          expect(hit, `Sub-case A: hit enqueued for ${id}`).toBeDefined();
          expect(hit?.isRedline, `Sub-case A: #37 hit on ${id} stays isRedline === false`).toBe(false);
        }
        let crawlerRecordedDisplaced = false;
        for (let k = 0; k < internals.midTickDisplacedCount; k += 1) {
          if (internals.midTickDisplacedIds[k] === crawler.id) {
            crawlerRecordedDisplaced = true;
            break;
          }
        }
        expect(
          crawlerRecordedDisplaced,
          'Sub-case A: charge_interrupt Pass 1 must record relocated non-boss ash-dragger 1705 in midTickDisplacedIds',
        ).toBe(true);
      }

      // Sub-case B: Synthetic fallback (eventSpan === undefined) where 1705 is a Boss-summoned escort (in preStepAsherById)
      // relocated by charge_interrupt -> without charge_interrupt non-boss displacement tracking, centerMismatch broke out
      // early and leaked Law-3 ring/Redline onto 1700 & false clang onto 1702!
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.turret.heat = 82;
        s.sim.turret.overheated = false;
        const crown = makeAshencrownLaw3ChargeReady(1700, 270, 460);
        const aegis = { ...makeSlagAegis(1702, 210, 440, 200, 300), kbResist: 1 };
        const escortCrawler = makeCrawler(1705, 270, 370, 1700);
        s.sim.ashers = [crown, aegis, escortCrawler];
        s.capturePreStepAsherSnapshots();
        // Simulate mid-tick charge_interrupt relocation
        crown.y = relocatedBossY;
        crown.shield = 0;
        escortCrawler.x = relocatedCrawlerX;
        escortCrawler.y = relocatedCrawlerY;

        const internals = s as unknown as {
          preStepProjectileCount: number;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        internals.preStepProjectileCount = 0;
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');

        const syntheticEvents = capturedLiveEvents
          .filter((e) => !(e.type === 'hit' && e.targetId === 1708))
          .map((e) =>
            e.type === 'fuel_air_blast'
              ? {
                  type: 'fuel_air_blast' as const,
                  tick: e.tick,
                  x: e.x,
                  y: e.y,
                  radiusPx: e.radiusPx,
                  damage: e.damage,
                  hitCount: 3,
                }
              : e,
          );
        s.consumeSimEvents(syntheticEvents);

        expect(clangSpy, 'Sub-case B (synthetic): 0 false clang on 1702').not.toHaveBeenCalled();
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Sub-case B (synthetic): 0 false Law-3 ring on Boss 1700',
        ).toBe(false);
        for (const id of ['1700', '1702', '1705']) {
          const hit = enqueuedHits.find((h) => h.targetId === id);
          expect(hit?.isRedline, `Sub-case B (synthetic): #37 hit on ${id} stays isRedline === false`).toBe(false);
        }
      }

      // Sub-case C: Pass 2 hover blade check (resolveHitProjectileRedline) sees displaced non-boss 1705 in midTickDisplacedIds
      // after charge_interrupt relocates 1705 into a hovering Redline tidereel blade!
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.turret.heat = 82;
        s.sim.turret.overheated = false;
        const crown = makeAshencrownLaw3ChargeReady(1700, 270, 460);
        const escortCrawler = makeCrawler(1705, 270, 370, 1700);
        const hoverBlade: Projectile = {
          id: 1996,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: relocatedCrawlerX,
          y: relocatedCrawlerY + 20,
          prevX: relocatedCrawlerX,
          prevY: relocatedCrawlerY + 20,
          vx: 0,
          vy: 0,
          radius: 14,
          damage: 32,
          baseDamage: 32,
          isCrit: false,
          inRedline: true,
          pierceLeft: 2,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 15,
          originX: 270,
          originY: 860,
          targetX: relocatedCrawlerX,
          targetY: relocatedCrawlerY + 20,
          blastRadius: 36,
          bladePhase: 'hover',
          hoverTicksLeft: 8,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0,
          returnTotalTicks: 0,
          bladeMaxPierce: 3,
        };
        s.sim.ashers = [crown, escortCrawler];
        s.sim.projectiles = [hoverBlade];
        const internals = s as unknown as {
          preStepProjectileCount: number;
          preStepProjectiles: Array<Record<string, unknown>>;
          preStepProjById: Map<number, Record<string, unknown>>;
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        internals.syncRedlineProjectiles(true, false, false);
        s.capturePreStepAsherSnapshots();
        const bladeSnap = {
          id: hoverBlade.id,
          x: hoverBlade.x,
          y: hoverBlade.y,
          vx: 0,
          vy: 0,
          inRedline: true,
          inLaw3Hot: false,
          hitsRemaining: 4,
          matchRadius: 68,
          preHitIdsRef: hoverBlade.hitIds,
          preHitIdsLen: 0,
          canBePierceBlocked: true,
          pierceLeft: 2,
          prePiercedCount: 0,
          minNextPiercedCount: 0,
          hadWallBounce: false,
          preBladePhase: 'hover',
          preHoverTicksLeft: 8,
          preStepIndex: 0,
        };
        internals.preStepProjectiles[0] = bladeSnap;
        internals.preStepProjById.set(hoverBlade.id, bladeSnap);
        internals.preStepProjectileCount = 1;

        // Simulate charge_interrupt relocating 1705, then hover blade slicing relocated 1705
        crown.y = relocatedBossY;
        escortCrawler.x = relocatedCrawlerX;
        escortCrawler.y = relocatedCrawlerY;
        hoverBlade.hitIds.push(escortCrawler.id);
        hoverBlade.piercedCount = 1;
        hoverBlade.lifeTicks = 16;

        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 40,
            targetId: crown.id,
            kind: crown.kind,
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: crown.x,
            y: crown.y,
            value: 90,
          },
          {
            type: 'hit',
            tick: 40,
            targetId: escortCrawler.id,
            x: relocatedCrawlerX,
            y: relocatedCrawlerY,
            damage: 32,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 32,
            armorMitigated: 0,
            hardness: 0,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
        ]);
        const crawlerEnq = enqueuedHits.find((h) => h.targetId === String(escortCrawler.id));
        expect(
          crawlerEnq?.isRedline,
          'Sub-case C: Pass 2 hover blade check must see charge_interrupt-displaced non-boss 1705 and retain isRedline === true',
        ).toBe(true);
      }
    });

    it('[R40-D1 R3 · P1-3] recognizes #06 shrapnel from splitter kill onto earlier-section split offspring or Boss-summoned escort inside #37 fuel_air_blast (live eventSpan + synthetic fallback)', () => {
      const makeAshencrownLaw3 = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        archetype: 'warden',
        x,
        y,
        vx: 0,
        vy: 20,
        speed: 20,
        radius: 51,
        hp: 2000,
        maxHp: 2200,
        shield: 0,
        maxShield: 34,
        armor: 0,
        hardness: 0.65,
        contactDamage: 24,
        reward: 220,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        hitFlashMs: 0,
        tidebringerId: 'tidebringer-ashencrown',
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
      });

      const makeSplitter = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'cinder-brood',
        name: '余烬母体',
        archetype: 'splitter',
        x,
        y,
        vx: 0,
        vy: 24,
        speed: 24,
        radius: 16,
        hp: 5,
        maxHp: 220,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        contactDamage: 10,
        reward: 12,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        kbResist: 1,
        splitIntoId: 'ash-mite',
        splitCount: 2,
      });

      // Sub-case A: Live stepSim — Law-3 Ashencrown (1950) + splitter cinder-brood (1952) inside BurnZone +
      // earlier split offspring ash-mite (1953, spawned on an earlier tick, sitting off-axis near cinder-brood —
      // NOT in preStepAsherById!). Linear shot triggers #37 fuel_air_blast -> hits Ashencrown (1950) & kills
      // cinder-brood (1952) -> cinder-brood #06 shrapnel hits ash-mite (1953) off-axis!
      // On R2: preAsher===undefined triggers impossibleOwnOffspring=true -> breaks scan -> leaks Law-3 ring/Redline onto 1950!
      let capturedLiveEvents: readonly SimEvent[] = [];
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-shrapnel-deathburst', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false;
        s.sim.tick = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 70; // Law-3 >= 50% + Redline zone without overheating, preStepProjectileCount === 0!
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.overheated = false;
        s.sim.projectiles = [];
        s.aimX = 200;
        s.aimY = 790;
        s.pointerDownLeft = true;

        // BurnZone at (270, 795), radius=85 -> blastRadius=123.25.
        // Same-tick ridgebreaker fire hits trigger (1955) at (222, 798) with preStepProjectileCount === 0!
        // Crown (1950) at (270, 735), cinder-brood (1952) at (350, 755) [inside blast: dist=89 <= 123.25+16].
        // Earlier split offspring ash-mite (1953, isOffspring: true, offspringSpawnTick: 35) sits strictly OFF-AXIS
        // at (350, 795) [directly south of cinder-brood: dist=40 <= 36+16+10=62, shrapnel angle=+PI/2 != BurnZone radial angle 0]!
        // Put 1953 on #37 cooldown so ONLY cinder-brood's #06 shrapnel hits 1953!
        const crown = makeAshencrownLaw3(1950, 270, 735);
        const zoneSplitter = makeSplitter(1952, 350, 755);
        const existingOffspring: Asher = {
          id: 1953,
          kind: 'ash-mite',
          name: '灰螨',
          archetype: 'sprinter',
          x: 350,
          y: 795,
          vx: 0,
          vy: 40,
          speed: 40,
          radius: 10,
          hp: 200,
          maxHp: 200,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          contactDamage: 5,
          reward: 3,
          isBoss: false,
          formIndex: 0,
          isOffspring: true,
          offspringSpawnTick: 35,
          hitFlashMs: 0,
          kbResist: 1,
          lastFuelAirHitTick: 39,
        };
        const trigger = { ...makeSlagAegis(1955, 222, 798, 0, 400), kbResist: 1, lastFuelAirHitTick: 39 };
        s.sim.ashers = [crown, zoneSplitter, existingOffspring, trigger];
        s.sim.burnZones = [
          {
            id: 9203,
            x: 270,
            y: 795,
            radius: 85,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];

        const internals = s as unknown as {
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });

        s.update(100, 17);
        capturedLiveEvents = [...s.sim.lastEvents];

        const faIdx = capturedLiveEvents.findIndex((e) => e.type === 'fuel_air_blast');
        const zoneSplitterKillIdx = capturedLiveEvents.findIndex(
          (e) => e.type === 'kill' && e.targetId === zoneSplitter.id,
        );
        expect(faIdx, 'Sub-case A precondition: fuel_air_blast detonated').toBeGreaterThan(0);
        expect(zoneSplitterKillIdx, 'Sub-case A precondition: cinder-brood 1952 killed by #37').toBeGreaterThanOrEqual(0);
        // bcc469e P0-3 passes shrapnelDepth=2 on #37 so live zoneSplitter kill does not emit #06 shrapnel onto existingOffspring
        const offspringHit = capturedLiveEvents.find(
          (e, idx): e is Extract<typeof e, { type: 'hit' }> =>
            idx > zoneSplitterKillIdx && idx < faIdx && e.type === 'hit' && e.targetId === existingOffspring.id,
        );
        expect(
          offspringHit,
          'Sub-case A precondition: P0-3 blocks #06 shrapnel cascade from #37 kill onto off-axis offspring',
        ).toBeUndefined();

        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Sub-case A (live eventSpan): Law-3 Ashencrown 1950 stays secondary (0 golden Law-3 ring)',
        ).toBe(false);
        expect(
          s.particles.some(
            (p) => p.active && p.color === 0xfde047 && Math.hypot(p.x - crown.x, p.y - crown.y) < 48,
          ),
          'Sub-case A (live eventSpan): Law-3 Ashencrown 1950 emits 0 solar-gold sparks at Boss',
        ).toBe(false);
        const crownEnq = enqueuedHits.filter((h) => h.targetId === String(crown.id));
        expect(crownEnq.length).toBeGreaterThanOrEqual(1);
        expect(crownEnq.every((h) => !h.isRedline), 'Sub-case A: Ashencrown hits stay isRedline === false').toBe(true);
      }

      // Sub-case B: Synthetic fallback (eventSpan === undefined) —
      // 1) earlier_split: earlier-section kill(isSplit: true) BEFORE mortar_detonate (lastSectionBoundaryIdx)
      // 2) boss_summon: earlier-section boss_ability(summon) BEFORE throttle_change (lastSectionBoundaryIdx)
      // 3) pre_existing_offspring: Sub-case A live replay with eventSpan stripped (preStepNonBoss tracks 1953)
      for (const spawnSource of ['earlier_split', 'boss_summon', 'pre_existing_offspring'] as const) {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.145;
        s.sim.cardMods.corpseShrapnelRadius = 48;
        s.sim.turret.heat = 82;
        s.sim.turret.overheated = false;
        const crown =
          spawnSource === 'pre_existing_offspring'
            ? makeAshencrownLaw3(1950, 270, 735)
            : makeAshencrownLaw3(1950, 250, 430);
        if (spawnSource === 'pre_existing_offspring') {
          s.sim.ashers = [
            crown,
            {
              id: 1953,
              kind: 'ash-mite',
              name: '灰螨',
              archetype: 'sprinter',
              x: 350,
              y: 795,
              vx: 0,
              vy: 40,
              speed: 40,
              radius: 10,
              hp: 168,
              maxHp: 200,
              shield: 0,
              maxShield: 0,
              armor: 0,
              hardness: 0,
              contactDamage: 5,
              reward: 3,
              isBoss: false,
              formIndex: 0,
              isOffspring: true,
              offspringSpawnTick: 35,
              hitFlashMs: 0,
              kbResist: 1,
            },
          ];
        } else {
          s.sim.ashers = [crown];
        }
        s.capturePreStepAsherSnapshots();

        const internals = s as unknown as {
          preStepProjectileCount: number;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        internals.preStepProjectileCount = 0;
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });

        const syntheticEvents: SimEvent[] =
          spawnSource === 'pre_existing_offspring'
            ? capturedLiveEvents
                .filter((e) => !(e.type === 'hit' && e.targetId === 1955))
                .flatMap((e): SimEvent[] => {
                  if (e.type === 'kill' && e.targetId === 1952) {
                    // Inject synthetic #06 shrapnel hit on pre-existing off-axis offspring 1953 to keep synthetic fallback covered under P0-3
                    return [
                      e,
                      {
                        type: 'hit' as const,
                        tick: e.tick,
                        targetId: 1953,
                        x: 350,
                        y: 795,
                        damage: 32,
                        isCrit: false,
                        shieldDamage: 0,
                        hpDamage: 32,
                        armorMitigated: 0,
                        hardness: 0,
                        piercedCount: 0,
                        angle: Math.atan2(795 - e.y, 350 - e.x),
                        flashMs: 65,
                      },
                    ];
                  }
                  if (e.type === 'fuel_air_blast') {
                    return [
                      {
                        type: 'fuel_air_blast' as const,
                        tick: e.tick,
                        x: e.x,
                        y: e.y,
                        radiusPx: e.radiusPx,
                        damage: e.damage,
                        hitCount: 2,
                      },
                    ];
                  }
                  return [e];
                })
            : [
                spawnSource === 'earlier_split'
                  ? {
                      type: 'kill' as const,
                      tick: 40,
                      targetId: 1951,
                      kind: 'cinder-brood',
                      x: 390,
                      y: 480,
                      radius: 16,
                      angle: -Math.PI / 2,
                      overkillDamage: 10,
                      isCrit: false,
                      isBoss: false,
                      isSplit: true,
                      reward: 12,
                    }
                  : {
                      type: 'boss_ability' as const,
                      tick: 40,
                      targetId: crown.id,
                      kind: crown.kind,
                      abilityKind: 'summon' as const,
                      phase: 'trigger' as const,
                      x: crown.x,
                      y: crown.y,
                      value: 1,
                    },
                {
                  type: 'throttle_change' as const,
                  tick: 40,
                  tier: 2,
                  prevTier: 1,
                },
                {
                  type: 'hit' as const,
                  tick: 40,
                  targetId: crown.id,
                  x: 250,
                  y: 430,
                  damage: 60,
                  isCrit: false,
                  shieldDamage: 0,
                  hpDamage: 60,
                  armorMitigated: 0,
                  hardness: 0.65,
                  piercedCount: 0,
                  angle: -Math.PI / 2,
                  flashMs: 65,
                },
                {
                  type: 'hit' as const,
                  tick: 40,
                  targetId: 1952,
                  x: 335,
                  y: 440,
                  damage: 60,
                  isCrit: false,
                  shieldDamage: 0,
                  hpDamage: 5,
                  armorMitigated: 0,
                  hardness: 0,
                  piercedCount: 0,
                  angle: Math.atan2(440 - 480, 335 - 250),
                  flashMs: 65,
                },
                {
                  type: 'kill' as const,
                  tick: 40,
                  targetId: 1952,
                  kind: 'cinder-brood',
                  x: 335,
                  y: 440,
                  radius: 16,
                  angle: Math.atan2(440 - 480, 335 - 250),
                  overkillDamage: 55,
                  isCrit: false,
                  isBoss: false,
                  isSplit: true,
                  reward: 12,
                },
                // Offspring / Boss-summoned escort 1999 sits strictly OFF-AXIS at (335, 480) (directly south of cinder-brood:
                // angle +PI/2, whereas BurnZone (250,480)->(335,480) angle is 0!), killed by cinder-brood #06 shrapnel!
                {
                  type: 'hit' as const,
                  tick: 40,
                  targetId: 1999,
                  x: 335,
                  y: 480,
                  damage: 32,
                  isCrit: false,
                  shieldDamage: 0,
                  hpDamage: 32,
                  armorMitigated: 0,
                  hardness: 0,
                  piercedCount: 0,
                  angle: Math.PI / 2,
                  flashMs: 65,
                },
                {
                  type: 'kill' as const,
                  tick: 40,
                  targetId: 1999,
                  kind: 'cinder-dart',
                  x: 335,
                  y: 480,
                  radius: 12,
                  angle: Math.PI / 2,
                  overkillDamage: 0,
                  isCrit: false,
                  isBoss: false,
                  isSplit: false,
                  reward: 5,
                },
                {
                  type: 'fuel_air_blast' as const,
                  tick: 40,
                  x: 250,
                  y: 480,
                  radiusPx: 123.25,
                  damage: 60,
                  hitCount: 2,
                },
              ];

        s.consumeSimEvents(syntheticEvents);

        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          `Sub-case B (${spawnSource}, synthetic): Law-3 Ashencrown stays secondary (0 golden Law-3 ring)`,
        ).toBe(false);
        expect(
          s.particles.some((p) => p.active && p.color === 0xfde047),
          `Sub-case B (${spawnSource}, synthetic): Law-3 Ashencrown emits 0 solar-gold sparks`,
        ).toBe(false);
        const crownEnq = enqueuedHits.filter((h) => h.targetId === String(crown.id));
        expect(crownEnq.length).toBeGreaterThanOrEqual(1);
        expect(
          crownEnq.every((h) => !h.isRedline),
          `Sub-case B (${spawnSource}, synthetic): Ashencrown stays isRedline === false`,
        ).toBe(true);
      }
    });

    it('[R40-D1 R3 · P2] does NOT break enclosing bulwark_slam or fuel_air_blast secondary scan when #02 kill-vent emits mid-loop overheat(entered: false)', () => {
      const makeAshencrownLaw3 = (id: number, x: number, y: number): Asher => ({
        id,
        kind: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        archetype: 'warden',
        x,
        y,
        vx: 0,
        vy: 20,
        speed: 20,
        radius: 51,
        hp: 2000,
        maxHp: 2200,
        shield: 0,
        maxShield: 34,
        armor: 0,
        hardness: 0.65,
        contactDamage: 24,
        reward: 220,
        isBoss: true,
        entranceComplete: true,
        formIndex: 3,
        hitFlashMs: 0,
        tidebringerId: 'tidebringer-ashencrown',
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
      });

      // Sub-case A: Live stepSim #50 bulwark_slam + #02 chassis-kill-vent ->
      // bulwark_slam hits Law-3 Ashencrown (1960), kills 1961 -> #02 emits overheat(entered: false) unlocking turret at >=50% heat ->
      // hits shielded slag-aegis (1962) -> ALL 3 hits stay secondary (0 Law-3 ring/sparks, 0 false clang, 0 Redline)!
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'chassis-kill-vent', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'survival-kinetic-bulwark-slam', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.cardMods.ventBarrierMax = 60;
        s.sim.cardMods.ventBarrierHp = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        // Overheated just above unlockThreshold (58) so passive cool keeps overheated=true,
        // then #02 kill-vent (0.14s * 46 = 6.44 heat) unlocks overheat mid-bulwark_slam while heat stays >= 50 (Law-3 hot)!
        s.sim.turret.spec = { ...s.sim.turret.spec, overheatUnlockRatio: 0.58 };
        s.sim.turret.overheated = true;
        s.sim.turret.overheatExtraLockTicks = 0;
        s.sim.turret.heat = 59.2;
        s.sim.turret.fireCooldown = 10;
        s.sim.projectiles = [];
        s.pointerDownLeft = false;

        const crown = makeAshencrownLaw3(1960, 270, DEFENSE_LINE_Y);
        const fodder = { ...makeSlagAegis(1961, 270, 740, 0, 5), armor: 0, radius: 14, kbResist: 1 };
        const aegis = { ...makeSlagAegis(1962, 230, 740, 200, 300), kbResist: 1 };
        s.sim.ashers = [crown, fodder, aegis];

        const internals = s as unknown as {
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');

        s.update(100, 17);

        const slamIdx = s.sim.lastEvents.findIndex((e) => e.type === 'bulwark_slam');
        const ventUnlockIdx = s.sim.lastEvents.findIndex((e) => e.type === 'overheat' && e.entered === false);
        const turretHitIdx = s.sim.lastEvents.findIndex((e) => e.type === 'turret_hit');
        expect(turretHitIdx, 'Sub-case A precondition: turret_hit triggered').toBeGreaterThanOrEqual(0);
        expect(
          ventUnlockIdx,
          'Sub-case A precondition: #02 kill-vent emitted overheat(entered: false) strictly INSIDE bulwark_slam',
        ).toBeGreaterThan(turretHitIdx);
        expect(slamIdx, 'Sub-case A precondition: bulwark_slam emitted after mid-loop overheat(entered: false)').toBeGreaterThan(
          ventUnlockIdx,
        );
        expect(s.sim.turret.overheated, 'Sub-case A precondition: turret unlocked at >=50% Law-3 heat').toBe(false);
        expect(s.sim.turret.heat, 'Sub-case A precondition: heat still >= 50% Law-3 threshold').toBeGreaterThanOrEqual(50);

        expect(clangSpy, 'Sub-case A: 0 false clang on shielded slag-aegis 1962').not.toHaveBeenCalled();
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Sub-case A: 0 false Law-3 golden ring on Ashencrown 1960 before mid-loop overheat(entered: false)',
        ).toBe(false);
        expect(
          s.particles.some((p) => p.active && p.color === 0xfde047),
          'Sub-case A: 0 false Law-3 solar-gold sparks on Ashencrown 1960',
        ).toBe(false);
        expect(enqueuedHits.length, 'Sub-case A: all 3 bulwark_slam hits enqueued').toBe(3);
        expect(enqueuedHits.every((h) => !h.isRedline), 'Sub-case A: all 3 hits stay isRedline === false').toBe(true);
      }

      // Sub-case B: Live stepSim AND synthetic fallback (eventSpan === undefined) #37 fuel_air_blast + #02 kill-vent
      let capturedFaEvents: readonly SimEvent[] = [];
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'chassis-kill-vent', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.expansionMods!.hasEmberDetonator = false;
        s.sim.tick = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.spec = { ...s.sim.turret.spec, overheatUnlockRatio: 0.58 };
        s.sim.turret.overheated = true;
        s.sim.turret.overheatExtraLockTicks = 0;
        s.sim.turret.heat = 59.2;
        s.sim.turret.fireCooldown = 10;
        s.pointerDownLeft = false;

        const crown = makeAshencrownLaw3(1965, 270, 410);
        const fodder = { ...makeSlagAegis(1966, 330, 450, 0, 5), armor: 0, radius: 14, kbResist: 1 };
        const aegis = { ...makeSlagAegis(1967, 210, 450, 200, 300), kbResist: 1 };
        const trigger = { ...makeSlagAegis(1968, 270, 520, 0, 400), kbResist: 1, lastFuelAirHitTick: 39 };
        s.sim.ashers = [crown, fodder, aegis, trigger];
        s.sim.burnZones = [
          {
            id: 9204,
            x: 270,
            y: 450,
            radius: 100,
            dps: 20,
            armorShred: 0.25,
            remainingTicks: 180,
            maxTicks: 180,
            createdAtTick: 0,
          },
        ];
        const triggerShot: Projectile = {
          ...makeLinearProjectile(1999, 270, 545, -1800, 0, 'tidereel', 'rapid_stream'),
          damage: 20,
          baseDamage: 20,
          inRedline: false,
          inLaw3Hot: false,
          pierceLeft: 0,
        };
        s.sim.projectiles = [triggerShot];

        const internals = s as unknown as {
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');

        s.update(100, 17);
        capturedFaEvents = [...s.sim.lastEvents];

        const faIdx = capturedFaEvents.findIndex((e) => e.type === 'fuel_air_blast');
        const ventUnlockIdx = capturedFaEvents.findIndex((e) => e.type === 'overheat' && e.entered === false);
        expect(ventUnlockIdx, 'Sub-case B precondition: mid-loop overheat(entered: false) emitted').toBeGreaterThanOrEqual(0);
        expect(faIdx, 'Sub-case B precondition: fuel_air_blast emitted after mid-loop overheat(entered: false)').toBeGreaterThan(
          ventUnlockIdx,
        );
        expect(clangSpy, 'Sub-case B (live): 0 false clang on 1967').not.toHaveBeenCalled();
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Sub-case B (live): 0 false Law-3 ring on 1965',
        ).toBe(false);
        for (const id of ['1965', '1966', '1967']) {
          const hit = enqueuedHits.find((h) => h.targetId === id);
          expect(hit?.isRedline, `Sub-case B (live): #37 hit on ${id} stays isRedline === false`).toBe(false);
        }
      }

      // Synthetic fallback (eventSpan === undefined) replay of Sub-case B
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.turret.overheated = false;
        s.sim.turret.heat = 56;
        const crown = makeAshencrownLaw3(1965, 270, 410);
        const aegis = { ...makeSlagAegis(1967, 210, 450, 200, 300), kbResist: 1 };
        s.sim.ashers = [crown, aegis];
        s.capturePreStepAsherSnapshots();
        const internals = s as unknown as {
          preStepProjectileCount: number;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        internals.preStepProjectileCount = 0;
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
        const syntheticEvents = capturedFaEvents
          .filter((e) => !(e.type === 'hit' && e.targetId === 1968))
          .map((e) =>
            e.type === 'fuel_air_blast'
              ? {
                  type: 'fuel_air_blast' as const,
                  tick: e.tick,
                  x: e.x,
                  y: e.y,
                  radiusPx: e.radiusPx,
                  damage: e.damage,
                  hitCount: 3,
                }
              : e,
          );
        s.consumeSimEvents(syntheticEvents);
        expect(clangSpy, 'Sub-case B (synthetic): 0 false clang on 1967').not.toHaveBeenCalled();
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xdcb93a),
          'Sub-case B (synthetic): 0 false Law-3 ring on 1965',
        ).toBe(false);
        for (const id of ['1965', '1966', '1967']) {
          const hit = enqueuedHits.find((h) => h.targetId === id);
          expect(hit?.isRedline, `Sub-case B (synthetic): #37 hit on ${id} stays isRedline === false`).toBe(false);
        }
      }
    });
  });

  // ── [R45-D1 · P1] All 5 arc_chain sites snapshot pre-damage coordinates before Boss charge_interrupt pushback ──
  describe('[R45-D1 · P1] arc_chain pre-damage coordinate snapshot under Boss charge_interrupt pushback', () => {
    const makeIronspineLungeBoss = (
      id: number,
      x: number,
      y: number,
      overrides: Partial<Asher> = {},
    ): Asher => ({
      id,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      x,
      y,
      vx: 0,
      vy: 0,
      speed: 48,
      radius: 38,
      hp: 500,
      maxHp: 560,
      shield: 0,
      maxShield: 78,
      armor: 0,
      hardness: 0.78,
      contactDamage: 35,
      reward: 65,
      isBoss: true,
      entranceComplete: true,
      formIndex: 3,
      hitFlashMs: 0,
      tidebringerId: 'tidebringer-ironspine',
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 45,
      telegraphDamageTaken: Math.max(0, IRONSPINE_P3_INTERRUPT_THRESHOLD.damageThreshold - 4), // >= 4 dmg triggers 67.5px charge_interrupt pushback
      telegraphShieldDamageTaken: 0,
      chargeInterruptThresholdRatio: IRONSPINE_P3_INTERRUPT_THRESHOLD.ratio,
      chargeInterruptPushbackPx: 67.5,
      summonCooldownTicks: 999,
      pressureCooldownTicks: 999,
      ...overrides,
    });

    const makeArcPylon = (
      id: number,
      x: number,
      y: number,
      actionCooldownTicks: number,
      relayCooldownTicks: number,
    ) => ({
      id,
      kind: 'arc_pylon' as const,
      x,
      y,
      radius: 16,
      permanent: false,
      remainingTicks: 300,
      maxTicks: 300,
      actionCooldownTicks,
      relayCooldownTicks,
      hp: 100,
      maxHp: 100,
      createdAtTick: 10,
      side: 0 as const,
    });

    it('[R45-D1 · P1] core repro (#56 mortar relay + cinderlob + tidebringer-ironspine lunge_surge 67.5px pushback): keeps pre-hit arc_chain coords and prevents mortar_detonate hijack', () => {
      const { s } = createSceneHarness('cinderlob');
      s.accessibility = makeA11y(true, 1.0);
      expect(applyUpgradeCard(s.sim, 'ballistics-arc-pylon-beacon', ALL_UPGRADE_CARDS)).toBe(true);
      s.sim.tick = 40;
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.tideState.tideTick = 300;
      s.sim.turret.heat = 82;
      s.sim.turret.fireCooldown = 10;
      s.sim.turret.overheated = false;
      s.pointerDownLeft = false;

      // Mortar detonates at (270, 500) with blastRadius=80:
      // - realMortarTarget (2101) at (270, 575): dist 75 <= 80+21 (direct mortar hit!), dist to pylon (270,430) = 145 > 120+21 (not hit by pylon)
      // - boss (2100) at (270, 376): dist 124 > 80+38 (NOT directly hit by mortar), <= 80+48 (mortar Redline matchRadius) & <= 80+64 (mortarReach);
      //   dist to pylon (270, 430) = 54 <= 120+38 (hit by #56 relay -> triggers 67.5px charge_interrupt pushback to y=308.5!)
      const bossStartY = 376;
      const boss = makeIronspineLungeBoss(2100, 270, bossStartY);
      const realMortarTarget = { ...makeSlagAegis(2101, 270, 575, 100, 200), kbResist: 1 };
      s.sim.ashers = [boss, realMortarTarget];
      s.sim.deployables = [makeArcPylon(9101, 270, 430, 60, 0)];
      const mortarProj: Projectile = {
        id: 2110,
        weaponId: 'cinderlob',
        delivery: 'delayed_mortar',
        x: 270,
        y: 500,
        prevX: 270,
        prevY: 500,
        vx: 0,
        vy: 0,
        radius: 10,
        damage: 80,
        baseDamage: 80,
        isCrit: false,
        inRedline: true,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        armorShredBonus: 0,
        hitIds: [],
        lifeTicks: 10,
        targetX: 270,
        targetY: 500,
        fuseRemainingTicks: 1,
        fuseTicks: 10,
        blastRadius: 80,
        burnDurationTicks: 0,
        burnDps: 0,
      };
      s.sim.projectiles = [mortarProj];

      const internals = s as unknown as {
        hitSecondaryFlagsScratch: Uint8Array;
        syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
        damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
      };
      const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
      const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
      vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
        enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
        origEnqueue(hit);
      });
      internals.syncRedlineProjectiles(true, false, false);

      s.update(100, 17);

      const evs = s.sim.lastEvents;
      const ciEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
      expect(ciEv, 'precondition: #56 relay triggered Boss charge_interrupt').toBeDefined();
      expect(ciEv!.y, 'precondition: charge_interrupt pushed Boss back by exact 67.5px').toBeCloseTo(
        bossStartY - 67.5,
        4,
      );

      const mortarEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'mortar_detonate' }> => e.type === 'mortar_detonate',
      );
      expect(mortarEv?.hitCount, 'precondition: mortar directly hit only realMortarTarget (hitCount=1)').toBe(1);

      const realMortarHitIdx = evs.findIndex(
        (e) => e.type === 'hit' && e.targetId === realMortarTarget.id,
      );
      const bossArcHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === boss.id);
      const arcEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
          e.type === 'arc_chain' && e.viaPylon === true && e.arcSource === 'pylon',
      );
      expect(realMortarHitIdx, 'precondition: true mortar hit emitted').toBeGreaterThanOrEqual(0);
      expect(bossArcHitIdx, 'precondition: Boss #56 relay hit emitted').toBeGreaterThan(realMortarHitIdx);
      expect(arcEv, 'precondition: #56 relay arc_chain emitted').toBeDefined();

      const bossArcHit = evs[bossArcHitIdx] as Extract<SimEvent, { type: 'hit' }>;
      expect(
        Math.abs(arcEv!.toX - bossArcHit.x),
        '#56 relay arc_chain.toX must match Boss hit.x (<= 1e-6)',
      ).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(arcEv!.toY - bossArcHit.y),
        '#56 relay arc_chain.toY must match pre-pushback Boss hit.y (not shifted -67.5px)',
      ).toBeLessThanOrEqual(1e-6);

      // Pass 1 attribution: Boss arc hit is secondary (1), NOT hijacked by mortar_detonate (2),
      // and true mortar hit keeps mortar flag (2), NOT left unmarked (0).
      expect(
        internals.hitSecondaryFlagsScratch[bossArcHitIdx],
        'Pass 1: Boss #56 relay hit must be marked secondary (1), not hijacked by mortar_detonate',
      ).toBe(1);
      expect(
        internals.hitSecondaryFlagsScratch[realMortarHitIdx],
        'Pass 1: true mortar hit must retain mortar flag (2), not be missed after hijack',
      ).toBe(2);

      // Pass 2 attribution: Boss relay hit stays isRedline === false (0 Redline ring at Boss),
      // while true Redline mortar hit retains isRedline === true.
      const bossEnq = enqueuedHits.find((h) => h.targetId === String(boss.id));
      const realMortarEnq = enqueuedHits.find((h) => h.targetId === String(realMortarTarget.id));
      expect(bossEnq?.isRedline, 'Pass 2: Boss #56 relay hit must NOT inherit mortar Redline').toBe(false);
      expect(realMortarEnq?.isRedline, 'Pass 2: true Redline mortar hit must keep isRedline === true').toBe(true);
      expect(
        s.impactRings.some(
          (r) => r.active && r.color === 0xff6b2b && r.startRadius === 4 && Math.abs(r.y - bossStartY) < 20,
        ),
        'Pass 2: 0 false Redline hit rings on Boss from #56 relay',
      ).toBe(false);
    });

    it('[R45-D1 · P1] #42 pylon rebound (triggerArcConductorChain rebound): keeps pre-hit toX/toY, continues curX/curY from pre-hit coords, and marks Boss secondary', () => {
      const { s } = createSceneHarness('ridgebreaker');
      s.accessibility = makeA11y(true, 1.0);
      expect(applyUpgradeCard(s.sim, 'ballistics-arc-conductor', ALL_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(s.sim, 'ballistics-arc-pylon-beacon', ALL_UPGRADE_CARDS)).toBe(true);
      s.sim.tick = 40;
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.tideState.tideTick = 300;
      s.sim.turret.heat = 75;
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.overheated = false;
      s.sim.projectiles = [];
      s.aimX = 200;
      s.aimY = 790;
      s.pointerDownLeft = true;

      // Same-tick Redline ridgebreaker shot hits anchored anchorHost (2201) at (222, 798):
      // Hop 1: anchorHost -> pylon (290, 740) (damage=0, viaPylon=true)
      // Hop 2 (REBOUND): pylon -> unanchored Boss (2200) at (320, 670) -> charge_interrupt pushes Boss to (320, 602.5)
      // Hop 3: anchored hop3Target (2202) at (410, 670) -> must depart from pre-hit (320, 670), NOT (320, 602.5)
      const anchorHost = {
        ...makeSlagAegis(2201, 222, 798, 0, 500),
        armor: 0,
        kbResist: 1,
        arcAnchorTicksLeft: 180,
      };
      const bossStartX = 320;
      const bossStartY = 670;
      const boss = makeIronspineLungeBoss(2200, bossStartX, bossStartY, { arcAnchorTicksLeft: 0 });
      const hop3Target = {
        ...makeSlagAegis(2202, 410, 670, 0, 400),
        armor: 0,
        kbResist: 1,
        arcAnchorTicksLeft: 180,
      };
      s.sim.ashers = [anchorHost, boss, hop3Target];
      s.sim.deployables = [makeArcPylon(9201, 290, 740, 60, 60)];

      const internals = s as unknown as {
        hitSecondaryFlagsScratch: Uint8Array;
        damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
      };
      const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
      const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
      vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
        enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
        origEnqueue(hit);
      });

      s.update(100, 17);

      const evs = s.sim.lastEvents;
      const ciEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
      expect(ciEv, 'precondition: #42 pylon rebound triggered Boss charge_interrupt').toBeDefined();
      expect(ciEv!.y).toBeCloseTo(bossStartY - 67.5, 4);

      const mainHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === anchorHost.id);
      const bossArcHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === boss.id);
      const hop3HitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === hop3Target.id);
      const arcs = evs.filter(
        (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
          e.type === 'arc_chain' && e.arcSource === 'conductor',
      );
      expect(arcs.length, 'precondition: 3 conductor arc events (to pylon + rebound to Boss + hop3)').toBe(3);
      expect(bossArcHitIdx).toBeGreaterThan(mainHitIdx);
      expect(hop3HitIdx).toBeGreaterThan(bossArcHitIdx);

      const bossArcHit = evs[bossArcHitIdx] as Extract<SimEvent, { type: 'hit' }>;
      const reboundArc = arcs[1]!;
      const hop3Arc = arcs[2]!;
      expect(reboundArc.viaPylon).toBe(true);
      expect(reboundArc.damage).toBeGreaterThan(0);
      expect(Math.abs(reboundArc.toX - bossArcHit.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(reboundArc.toY - bossArcHit.y)).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(hop3Arc.fromX - bossArcHit.x),
        '#42 rebound next hop must continue curX from pre-hit Boss coord',
      ).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(hop3Arc.fromY - bossArcHit.y),
        '#42 rebound next hop must continue curY from pre-hit Boss coord',
      ).toBeLessThanOrEqual(1e-6);

      expect(internals.hitSecondaryFlagsScratch[mainHitIdx], 'Pass 1: main shot stays primary (0)').toBe(0);
      expect(internals.hitSecondaryFlagsScratch[bossArcHitIdx], 'Pass 1: Boss rebound hit marked secondary (1)').toBe(1);
      expect(internals.hitSecondaryFlagsScratch[hop3HitIdx], 'Pass 1: hop3 hit marked secondary (1)').toBe(1);

      const mainEnq = enqueuedHits.find((h) => h.targetId === String(anchorHost.id));
      const bossEnq = enqueuedHits.find((h) => h.targetId === String(boss.id));
      expect(mainEnq?.isRedline, 'Pass 2: main Redline shot keeps isRedline === true').toBe(true);
      expect(bossEnq?.isRedline, 'Pass 2: Boss rebound hit stays isRedline === false').toBe(false);
    });

    it('[R45-D1 · P1] #42 anchored hop (triggerArcConductorChain hop): keeps pre-hit toX/toY, continues next hop curX/curY from pre-hit coords, and marks Boss secondary', () => {
      const { s } = createSceneHarness('ridgebreaker');
      s.accessibility = makeA11y(true, 1.0);
      expect(applyUpgradeCard(s.sim, 'ballistics-arc-conductor', ALL_UPGRADE_CARDS)).toBe(true);
      s.sim.tick = 40;
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.tideState.tideTick = 300;
      s.sim.turret.heat = 75;
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.overheated = false;
      s.sim.projectiles = [];
      s.aimX = 200;
      s.aimY = 790;
      s.pointerDownLeft = true;

      // Same-tick Redline shot hits anchored anchorHost (2301) at (222, 798):
      // Hop 1: anchorHost -> anchored Boss (2300) at (310, 730) -> charge_interrupt pushes Boss to (310, 662.5)
      // Hop 2: anchored hop2Target (2302) at (410, 770):
      //   dist from pre-hit Boss (310,730) = 107.7 <= 144.75 (REACHABLE!)
      //   dist from post-pushback Boss (310,662.5) = 146.8 > 144.75 (UNREACHABLE if curY drifts!)
      const anchorHost = {
        ...makeSlagAegis(2301, 222, 798, 0, 500),
        armor: 0,
        kbResist: 1,
        arcAnchorTicksLeft: 180,
      };
      const bossStartX = 310;
      const bossStartY = 730;
      const boss = makeIronspineLungeBoss(2300, bossStartX, bossStartY, { arcAnchorTicksLeft: 180 });
      const hop2Target = {
        ...makeSlagAegis(2302, 410, 770, 0, 400),
        armor: 0,
        kbResist: 1,
        arcAnchorTicksLeft: 180,
      };
      s.sim.ashers = [anchorHost, boss, hop2Target];

      const internals = s as unknown as {
        hitSecondaryFlagsScratch: Uint8Array;
        damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
      };
      const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
      const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
      vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
        enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
        origEnqueue(hit);
      });

      s.update(100, 17);

      const evs = s.sim.lastEvents;
      const ciEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
      expect(ciEv, 'precondition: #42 anchored hop triggered Boss charge_interrupt').toBeDefined();
      expect(ciEv!.y).toBeCloseTo(bossStartY - 67.5, 4);

      const mainHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === anchorHost.id);
      const bossArcHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === boss.id);
      const hop2HitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === hop2Target.id);
      const arcs = evs.filter(
        (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
          e.type === 'arc_chain' && e.arcSource === 'conductor',
      );
      expect(bossArcHitIdx).toBeGreaterThan(mainHitIdx);
      expect(
        arcs.length,
        '#42 hop 2 must continue from pre-hit curX/curY to reach downstream hop2Target',
      ).toBe(2);
      expect(hop2HitIdx).toBeGreaterThan(bossArcHitIdx);

      const bossArcHit = evs[bossArcHitIdx] as Extract<SimEvent, { type: 'hit' }>;
      const hop2Hit = evs[hop2HitIdx] as Extract<SimEvent, { type: 'hit' }>;
      expect(Math.abs(arcs[0]!.toX - bossArcHit.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcs[0]!.toY - bossArcHit.y)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcs[1]!.fromX - bossArcHit.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcs[1]!.fromY - bossArcHit.y)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcs[1]!.toX - hop2Hit.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcs[1]!.toY - hop2Hit.y)).toBeLessThanOrEqual(1e-6);

      expect(internals.hitSecondaryFlagsScratch[mainHitIdx], 'Pass 1: main shot stays primary (0)').toBe(0);
      expect(internals.hitSecondaryFlagsScratch[bossArcHitIdx], 'Pass 1: Boss hop1 hit marked secondary (1)').toBe(1);
      expect(internals.hitSecondaryFlagsScratch[hop2HitIdx], 'Pass 1: hop2 hit marked secondary (1)').toBe(1);

      const mainEnq = enqueuedHits.find((h) => h.targetId === String(anchorHost.id));
      const bossEnq = enqueuedHits.find((h) => h.targetId === String(boss.id));
      const hop2Enq = enqueuedHits.find((h) => h.targetId === String(hop2Target.id));
      expect(mainEnq?.isRedline, 'Pass 2: main Redline shot keeps isRedline === true').toBe(true);
      expect(bossEnq?.isRedline, 'Pass 2: Boss hop1 hit stays isRedline === false').toBe(false);
      expect(hop2Enq?.isRedline, 'Pass 2: hop2 hit stays isRedline === false').toBe(false);
    });

    it('[R45-D1 · P1] #43 pain shackle (handlePainShackleMainHit): snapshots both fromX/fromY and toX/toY so Boss pushback clearance cannot shift fromX/fromY or hijack main shot', () => {
      const { s } = createSceneHarness('ashrain');
      s.accessibility = makeA11y(true, 1.0);
      s.sim.tide = 5;
      expect(applyUpgradeCard(s.sim, 'ballistics-pain-shackle', ALL_UPGRADE_CARDS)).toBe(true);
      s.sim.tick = 40;
      s.sim.phase = 'combat';
      s.sim.tideState.tideTick = 300;
      s.sim.turret.heat = 82;
      s.sim.turret.fireCooldown = 10;
      s.sim.turret.overheated = false;
      s.pointerDownLeft = false;

      // Consumed Redline main shot hits shackleSource (2401) at (270, 400) with impact point (270, 420).
      // Shackle transfers damage to Boss (2400) at (270, 487.5) -> Boss charge_interrupt pushes Boss EXACTLY
      // to (270, 420), triggering resolveChargeInterruptPushbackClearance to relocate shackleSource away!
      // Without snapshots:
      //   1) arc_chain.toY drifts to 420 -> Pass 1 HIJACKS main shot hit at (270, 420) as secondary (stripping Redline!)
      //      and leaves Boss shackle hit unmarked (0)!
      //   2) arc_chain.fromX/fromY drifts to shackleSource's post-clearance coordinates instead of (270, 400)!
      const sourceStartX = 270;
      const sourceStartY = 400;
      const bossStartX = 270;
      const bossStartY = 487.5;
      const shackleSource = { ...makeSlagAegis(2401, sourceStartX, sourceStartY, 0, 500), armor: 0, kbResist: 1 };
      const boss = makeIronspineLungeBoss(2400, bossStartX, bossStartY);
      s.sim.ashers = [shackleSource, boss];
      s.sim.painShackles = [
        {
          id: 9401,
          aId: shackleSource.id,
          bId: boss.id,
          remainingTicks: 240,
          maxTicks: 240,
          cooldownTicksLeft: 0,
        },
      ];
      const mainProj: Projectile = {
        ...makeLinearProjectile(2410, 270, 420, -1050, 0, 'ashrain', 'rapid_stream'),
        damage: 36,
        baseDamage: 36,
        inRedline: true,
        pierceLeft: 0,
      };
      s.sim.projectiles = [mainProj];

      const internals = s as unknown as {
        hitSecondaryFlagsScratch: Uint8Array;
        syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
        damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
      };
      const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
      const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
      vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
        enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
        origEnqueue(hit);
      });
      internals.syncRedlineProjectiles(true, false, false);

      s.update(100, 17);

      const evs = s.sim.lastEvents;
      const ciEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
      expect(ciEv, 'precondition: #43 pain shackle triggered Boss charge_interrupt').toBeDefined();
      expect(ciEv!.y).toBeCloseTo(bossStartY - 67.5, 4);
      expect(
        Math.hypot(shackleSource.x - sourceStartX, shackleSource.y - sourceStartY),
        'precondition: Boss pushback clearance relocated shackleSource away from (270, 400)',
      ).toBeGreaterThan(20);

      const mainHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === shackleSource.id);
      const bossArcHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === boss.id);
      const arcEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
          e.type === 'arc_chain' && e.arcSource === 'shackle',
      );
      expect(mainHitIdx).toBeGreaterThanOrEqual(0);
      expect(bossArcHitIdx).toBeGreaterThan(mainHitIdx);
      expect(arcEv).toBeDefined();

      const bossArcHit = evs[bossArcHitIdx] as Extract<SimEvent, { type: 'hit' }>;
      expect(
        Math.abs(arcEv!.fromX - sourceStartX),
        '#43 arc_chain.fromX must stay snapshotted at pre-clearance source coord (<= 1e-6)',
      ).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(arcEv!.fromY - sourceStartY),
        '#43 arc_chain.fromY must stay snapshotted at pre-clearance source coord (<= 1e-6)',
      ).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(arcEv!.toX - bossArcHit.x),
        '#43 arc_chain.toX must match pre-pushback Boss hit.x (<= 1e-6)',
      ).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(arcEv!.toY - bossArcHit.y),
        '#43 arc_chain.toY must match pre-pushback Boss hit.y (<= 1e-6)',
      ).toBeLessThanOrEqual(1e-6);

      expect(
        internals.hitSecondaryFlagsScratch[mainHitIdx],
        'Pass 1: main cannon hit must NOT be hijacked as secondary by shifted arc_chain',
      ).toBe(0);
      expect(
        internals.hitSecondaryFlagsScratch[bossArcHitIdx],
        'Pass 1: Boss #43 shackle hit must be marked secondary (1)',
      ).toBe(1);

      const mainEnq = enqueuedHits.find((h) => h.targetId === String(shackleSource.id));
      const bossEnq = enqueuedHits.find((h) => h.targetId === String(boss.id));
      expect(mainEnq?.isRedline, 'Pass 2: main Redline cannon hit keeps isRedline === true').toBe(true);
      expect(bossEnq?.isRedline, 'Pass 2: Boss shackle hit stays isRedline === false').toBe(false);
    });

    it('[R45-D1 · P1] #56 deployable pulse (stepDeployablesExpansion): keeps pre-hit toX/toY on Boss charge_interrupt and marks passive pulse secondary without Redline pollution', () => {
      const { s } = createSceneHarness('ridgebreaker');
      s.accessibility = makeA11y(true, 1.0);
      expect(applyUpgradeCard(s.sim, 'ballistics-arc-pylon-beacon', ALL_UPGRADE_CARDS)).toBe(true);
      s.sim.tick = 40;
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.tideState.tideTick = 300;
      // Turret is sitting hot in Redline zone without firing (preStepProjectileCount === 0):
      // an unmarked pylon pulse hit would fall through to turret.inRedlineZone and leak false Redline!
      s.sim.turret.heat = 84;
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.fireCooldown = 10;
      s.sim.turret.overheated = false;
      s.sim.projectiles = [];
      s.pointerDownLeft = false;

      const bossStartX = 270;
      const bossStartY = 420;
      const boss = makeIronspineLungeBoss(2500, bossStartX, bossStartY);
      s.sim.ashers = [boss];
      // actionCooldownTicks=1 decrements to 0 in stepDeployablesExpansion -> emits auto-pulse!
      s.sim.deployables = [makeArcPylon(9501, 270, 480, 1, 60)];

      const internals = s as unknown as {
        hitSecondaryFlagsScratch: Uint8Array;
        damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
      };
      const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
      const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
      vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
        enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
        origEnqueue(hit);
      });

      s.update(100, 17);

      const evs = s.sim.lastEvents;
      const ciEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
      expect(ciEv, 'precondition: #56 deployable pulse triggered Boss charge_interrupt').toBeDefined();
      expect(ciEv!.y).toBeCloseTo(bossStartY - 67.5, 4);

      const bossPulseHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === boss.id);
      const arcEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
          e.type === 'arc_chain' && e.viaPylon === true && e.arcSource === 'pylon',
      );
      expect(bossPulseHitIdx).toBeGreaterThanOrEqual(0);
      expect(arcEv).toBeDefined();

      const bossPulseHit = evs[bossPulseHitIdx] as Extract<SimEvent, { type: 'hit' }>;
      expect(Math.abs(arcEv!.toX - bossPulseHit.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcEv!.toY - bossPulseHit.y)).toBeLessThanOrEqual(1e-6);

      expect(
        internals.hitSecondaryFlagsScratch[bossPulseHitIdx],
        'Pass 1: #56 deployable pulse hit on Boss must be marked secondary (1)',
      ).toBe(1);
      const bossEnq = enqueuedHits.find((h) => h.targetId === String(boss.id));
      expect(
        bossEnq?.isRedline,
        'Pass 2: passive #56 pylon pulse must NOT leak turret.inRedlineZone Redline onto Boss',
      ).toBe(false);
      expect(
        s.impactRings.some((r) => r.active && r.color === 0xff6b2b && r.startRadius === 4),
        'Pass 2: 0 false Redline hit rings on Boss from passive #56 pylon pulse',
      ).toBe(false);
    });

    it('[R45-D1 Red-Team R2 · P1] #56 relay -> #42 linkage (triggerArcPylonRelay): snapshots pre-pushback anchored Boss coords so downstream anchored target stays reachable, conductorArc.fromX/fromY matches bossArcHit.x/y, and Pass 1/2 leak zero Redline', () => {
      const { s } = createSceneHarness('ridgebreaker');
      s.accessibility = makeA11y(true, 1.0);
      expect(applyUpgradeCard(s.sim, 'ballistics-arc-pylon-beacon', ALL_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(s.sim, 'ballistics-arc-conductor', ALL_UPGRADE_CARDS)).toBe(true);
      s.sim.tick = 40;
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.tideState.tideTick = 300;
      s.sim.turret.heat = 82;
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.fireCooldown = 10;
      s.sim.turret.overheated = false;
      s.pointerDownLeft = false;

      // Redline ridgebreaker shot sweeps (270, 518) -> (270, 498) through pylon (270, 500):
      // - Anchored Boss (2600) at (360, 460): dist to pylon = hypot(90, -40) = 98.49 <= 120+38 (hit by #56 relay ->
      //   charge_interrupt pushes Boss back 67.5px to (360, 392.5)!)
      // - Anchored downstreamTarget (2601) at (440, 540):
      //   dist to pylon = hypot(170, 40) = 174.64 > 120+21 (NOT directly hit by #56 relay)
      //   dist from pre-hit Boss (360, 460) ~= 113.5 <= 123.75+21 = 144.75 (REACHABLE by #42 linkage!)
      //   dist from post-pushback Boss (360, 392.5) ~= 168.2 > 144.75 (SILENTLY DROPPED if linkage reads drifted anchoredTarget.x/y!)
      const bossStartX = 360;
      const bossStartY = 460;
      const boss = makeIronspineLungeBoss(2600, bossStartX, bossStartY, {
        arcAnchorTicksLeft: 180,
      });
      const downstreamTarget = {
        ...makeSlagAegis(2601, 440, 540, 0, 400),
        armor: 0,
        kbResist: 1,
        arcAnchorTicksLeft: 180,
      };
      s.sim.ashers = [boss, downstreamTarget];
      s.sim.deployables = [makeArcPylon(9601, 270, 500, 60, 0)];
      const relayShot: Projectile = {
        ...makeLinearProjectile(2610, 270, 518, -1200, 2, 'ridgebreaker', 'pierce_slug'),
        damage: 60,
        baseDamage: 60,
        inRedline: true,
      };
      s.sim.projectiles = [relayShot];

      const internals = s as unknown as {
        hitSecondaryFlagsScratch: Uint8Array;
        syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
        damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
      };
      const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
      const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
      vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
        enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
        origEnqueue(hit);
      });
      internals.syncRedlineProjectiles(true, false, false);

      s.update(100, 17);

      const evs = s.sim.lastEvents;
      const ciEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
      expect(ciEv, 'precondition: #56 relay triggered Boss charge_interrupt').toBeDefined();
      expect(ciEv!.y, 'precondition: charge_interrupt pushed Boss back by exact 67.5px').toBeCloseTo(
        bossStartY - 67.5,
        4,
      );

      const relayArcs = evs.filter(
        (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
          e.type === 'arc_chain' && e.viaPylon === true && e.arcSource === 'pylon',
      );
      const conductorArcs = evs.filter(
        (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
          e.type === 'arc_chain' && e.arcSource === 'conductor',
      );
      expect(relayArcs.length, 'precondition: #56 relay emitted 1 pylon arc to anchored Boss').toBe(1);
      expect(
        conductorArcs.length,
        '#56 relay -> #42 linkage must start from pre-pushback Boss coords so downstream anchored target is not silently dropped',
      ).toBe(1);

      const bossArcHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === boss.id);
      const downstreamHitIdx = evs.findIndex(
        (e) => e.type === 'hit' && e.targetId === downstreamTarget.id,
      );
      expect(bossArcHitIdx, 'precondition: Boss #56 relay hit emitted').toBeGreaterThanOrEqual(0);
      expect(
        downstreamHitIdx,
        '#42 linkage hit on downstream anchored target must be emitted after Boss relay hit',
      ).toBeGreaterThan(bossArcHitIdx);

      const bossArcHit = evs[bossArcHitIdx] as Extract<SimEvent, { type: 'hit' }>;
      const downstreamHit = evs[downstreamHitIdx] as Extract<SimEvent, { type: 'hit' }>;
      const relayArc = relayArcs[0]!;
      const conductorArc = conductorArcs[0]!;
      expect(Math.abs(relayArc.toX - bossArcHit.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(relayArc.toY - bossArcHit.y)).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(conductorArc.fromX - bossArcHit.x),
        '#42 conductorArc.fromX must match pre-pushback bossArcHit.x (<= 1e-6)',
      ).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(conductorArc.fromY - bossArcHit.y),
        '#42 conductorArc.fromY must match pre-pushback bossArcHit.y (<= 1e-6)',
      ).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(conductorArc.toX - downstreamHit.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(conductorArc.toY - downstreamHit.y)).toBeLessThanOrEqual(1e-6);

      // Pass 1: both #56 relay hit and #42 linkage hit must be marked secondary (1)
      expect(
        internals.hitSecondaryFlagsScratch[bossArcHitIdx],
        'Pass 1: Boss #56 relay hit must be marked secondary (1)',
      ).toBe(1);
      expect(
        internals.hitSecondaryFlagsScratch[downstreamHitIdx],
        'Pass 1: downstream #42 linkage hit must be marked secondary (1)',
      ).toBe(1);

      // Pass 2: zero Redline leakage onto either #56 relay or #42 linkage hit
      expect(enqueuedHits.length, 'Pass 2: exactly 2 secondary arc hits enqueued').toBe(2);
      const bossEnq = enqueuedHits.find((h) => h.targetId === String(boss.id));
      const downstreamEnq = enqueuedHits.find((h) => h.targetId === String(downstreamTarget.id));
      expect(bossEnq?.isRedline, 'Pass 2: Boss #56 relay hit must have isRedline === false').toBe(false);
      expect(
        downstreamEnq?.isRedline,
        'Pass 2: downstream #42 linkage hit must have isRedline === false',
      ).toBe(false);
      expect(
        s.impactRings.some((r) => r.active && r.color === 0xff6b2b && r.startRadius === 4),
        'Pass 2: 0 false Redline hit rings from #56 relay -> #42 linkage',
      ).toBe(false);
    });

    it('[R45-D1 R2 · P1] #44 capacitor strike (handleCapacitorStrikeHit): snapshots pre-interrupt Boss coords under 78.75px charge_interrupt pushback so arc_chain.toY, hop-2 curX/curY search, and Pass 1/2 Redline isolation stay intact', () => {
      const { s } = createSceneHarness('ridgebreaker');
      s.accessibility = makeA11y(true, 1.0);
      expect(applyUpgradeCard(s.sim, 'ballistics-capacitor-strike', ALL_UPGRADE_CARDS)).toBe(true);
      s.sim.tick = 40; s.sim.tide = 5; s.sim.phase = 'combat'; s.sim.tideState.tideTick = 300;
      s.sim.turret.heat = 75; s.sim.turret.fireCooldown = 0; s.sim.turret.overheated = false;
      s.sim.projectiles = []; s.sim.expansionMods!.capacitorChargeCount = 4;
      s.aimX = 200; s.aimY = 790; s.pointerDownLeft = true;

      // Hop-0 sky strike hits triggerHost (2701) at (222, 798); Hop-1 chains to Boss (2700) at (300, 730) -> 78.75px pushback;
      // Hop-2 searches from pre-interrupt (300, 730) reaching hop2Target (2702) at (380, 770) (89.4px <= 122.25px vs 143.2px drifted!)
      const triggerHost = { ...makeSlagAegis(2701, 222, 798, 0, 500), armor: 0, kbResist: 1 };
      const bossStartX = 300; const bossStartY = 730;
      const boss = makeIronspineLungeBoss(2700, bossStartX, bossStartY, { chargeInterruptPushbackPx: 78.75 });
      const hop2Target = { ...makeSlagAegis(2702, 380, 770, 0, 400), armor: 0, kbResist: 1 };
      s.sim.ashers = [triggerHost, boss, hop2Target];

      const internals = s as unknown as {
        hitSecondaryFlagsScratch: Uint8Array;
        damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
      };
      const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
      const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
      vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
        enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
        origEnqueue(hit);
      });

      s.update(100, 17);
      const evs = s.sim.lastEvents;
      const ciEv = evs.find((e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
        e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger' && e.targetId === boss.id);
      expect(ciEv, 'precondition: #44 hop-1 triggered Boss charge_interrupt').toBeDefined();
      expect(ciEv!.y).toBeCloseTo(bossStartY - 78.75, 4);

      const arcs = evs.filter((e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
        e.type === 'arc_chain' && e.arcSource === 'capacitor');
      expect(arcs.length, '#44 hop-2 must search from pre-interrupt Boss curX/curY').toBe(3);

      const mainHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === triggerHost.id);
      const skyHitIdx = evs.findIndex((e, idx) => idx > mainHitIdx && e.type === 'hit' && e.targetId === triggerHost.id);
      const bossHitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === boss.id);
      const hop2HitIdx = evs.findIndex((e) => e.type === 'hit' && e.targetId === hop2Target.id);
      expect(skyHitIdx > mainHitIdx && bossHitIdx > skyHitIdx && hop2HitIdx > bossHitIdx).toBe(true);

      const bossHit = evs[bossHitIdx] as Extract<SimEvent, { type: 'hit' }>;
      const hop2Hit = evs[hop2HitIdx] as Extract<SimEvent, { type: 'hit' }>;
      expect(Math.abs(arcs[1]!.toX - bossHit.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcs[1]!.toY - bossHit.y)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcs[2]!.fromX - bossHit.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcs[2]!.fromY - bossHit.y)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcs[2]!.toX - hop2Hit.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(arcs[2]!.toY - hop2Hit.y)).toBeLessThanOrEqual(1e-6);

      expect([internals.hitSecondaryFlagsScratch[mainHitIdx], internals.hitSecondaryFlagsScratch[skyHitIdx], internals.hitSecondaryFlagsScratch[bossHitIdx], internals.hitSecondaryFlagsScratch[hop2HitIdx]]).toEqual([0, 1, 1, 1]);
      expect(enqueuedHits.find((h) => h.targetId === String(boss.id))?.isRedline).toBe(false);
      expect(enqueuedHits.find((h) => h.targetId === String(hop2Target.id))?.isRedline).toBe(false);
    });
  });

  // ── [R47-D1 · P1] Main weapon hit pre-pushback coordinate snapshot across all 5 engine paths & #36/#42/#37/#43 ──
  describe('[R47-D1 · P1] main weapon hit pre-pushback coordinate snapshot across all 5 engine paths & #36/#42/#37/#43', () => {
    const createCombatSim = (weaponId: TurretId, seed: number): SimState => {
      const sim = createSimState(seed, {
        turretSpec: turretDefToSimSpec(TURRET_BY_ID[weaponId]),
      });
      sim.phase = 'combat';
      sim.tick = 40;
      sim.tide = 5;
      sim.tideState.tideTick = 300;
      sim.tideState.pendingSpawns = [];
      sim.ashers = [];
      sim.projectiles = [];
      sim.burnZones = [];
      sim.deployables = [];
      sim.painShackles = [];
      sim.turret.fireCooldown = 20;
      sim.turret.overheated = false;
      return sim;
    };

    const makeR47LungeBoss = (
      id: number,
      x: number,
      y: number,
      overrides: Partial<Asher> = {},
    ): Asher => ({
      id,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      x,
      y,
      vx: 0,
      vy: 0,
      speed: 48,
      radius: 38,
      hp: 500,
      maxHp: 560,
      shield: 0,
      maxShield: 78,
      armor: 0,
      hardness: 0.78,
      contactDamage: 35,
      reward: 65,
      isBoss: true,
      entranceComplete: true,
      formIndex: 3,
      hitFlashMs: 0,
      tidebringerId: 'tidebringer-ironspine',
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 45,
      telegraphDamageTaken: Math.max(0, IRONSPINE_P3_INTERRUPT_THRESHOLD.damageThreshold - 4), // >= 4 dmg triggers 67.5px charge_interrupt pushback
      telegraphShieldDamageTaken: 0,
      chargeInterruptThresholdRatio: IRONSPINE_P3_INTERRUPT_THRESHOLD.ratio,
      chargeInterruptPushbackPx: 67.5,
      summonCooldownTicks: 999,
      pressureCooldownTicks: 999,
      ...overrides,
    });

    it('[R47-D1 · Case 1A · Linear] #42 arc conductor chains from pre-pushback Boss coords (arcCount=1, fromY=500) after direct hit triggers 67.5px charge_interrupt', () => {
      const sim = createCombatSim('ridgebreaker', 47101);
      expect(applyUpgradeCard(sim, 'ballistics-arc-conductor', ALL_UPGRADE_CARDS)).toBe(true);

      // Boss at (270, 500) -> 67.5px pushback moves Boss to (270, 432.5).
      // Anchored neighbor at (270, 620):
      //   dist from pre-hit Boss (270, 500) = 120 <= 123.75 + 21 = 144.75 (REACHABLE!)
      //   dist from pushed Boss (270, 432.5) = 187.5 > 144.75 (DROPPED -> arcCount=0 without pre-hit snapshot!)
      const bossStartX = 270;
      const bossStartY = 500;
      const boss = makeR47LungeBoss(4700, bossStartX, bossStartY, { arcAnchorTicksLeft: 180 });
      const neighbor = {
        ...makeSlagAegis(4701, 270, 620, 0, 300),
        armor: 0,
        kbResist: 1,
        arcAnchorTicksLeft: 180,
      };
      sim.ashers = [boss, neighbor];
      sim.projectiles = [
        {
          ...makeLinearProjectile(4710, 270, 540, -1200, 0, 'ridgebreaker', 'pierce_slug'),
          damage: 50,
          baseDamage: 50,
        },
      ];

      const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });

      const ciEv = events.find(
        (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
      expect(ciEv, 'precondition: linear main hit triggered Boss charge_interrupt').toBeDefined();
      expect(ciEv!.y).toBeCloseTo(bossStartY - 67.5, 4);

      const conductorArcs = events.filter(
        (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
          e.type === 'arc_chain' && e.arcSource === 'conductor',
      );
      expect(
        conductorArcs.length,
        'Case 1A (linear): #42 must reach anchored neighbor from pre-hit Boss coord (not pushed -67.5px)',
      ).toBe(1);
      expect(Math.abs(conductorArcs[0]!.fromX - bossStartX)).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(conductorArcs[0]!.fromY - bossStartY),
        'Case 1A (linear): arc_chain.fromY must equal pre-hit Boss Y (500, not 432.5)',
      ).toBeLessThanOrEqual(1e-6);
      expect(neighbor.hp, 'Case 1A (linear): neighbor must take #42 arc damage').toBeLessThan(300);
    });

    it('[R47-D1 · Case 1A · Mortar] #42 arc conductor chains from pre-pushback Boss coords on mortar_direct path after 67.5px charge_interrupt', () => {
      const sim = createCombatSim('cinderlob', 47102);
      expect(applyUpgradeCard(sim, 'ballistics-arc-conductor', ALL_UPGRADE_CARDS)).toBe(true);

      const bossStartX = 270;
      const bossStartY = 500;
      const boss = makeR47LungeBoss(4720, bossStartX, bossStartY, { arcAnchorTicksLeft: 180 });
      const neighbor = {
        ...makeSlagAegis(4721, 270, 620, 0, 300),
        armor: 0,
        kbResist: 1,
        arcAnchorTicksLeft: 180,
      };
      sim.ashers = [boss, neighbor];
      sim.projectiles = [
        {
          id: 4725,
          weaponId: 'cinderlob',
          delivery: 'delayed_mortar',
          x: 270,
          y: 500,
          prevX: 270,
          prevY: 500,
          vx: 0,
          vy: 0,
          radius: 10,
          damage: 60,
          baseDamage: 60,
          isCrit: false,
          inRedline: false,
          pierceLeft: 0,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 10,
          targetX: 270,
          targetY: 500,
          fuseRemainingTicks: 1,
          fuseTicks: 10,
          blastRadius: 50, // hits Boss (dist=0 <= 88), misses neighbor (dist=120 > 71)
          burnDurationTicks: 0,
          burnDps: 0,
        },
      ];

      const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });

      const ciEv = events.find(
        (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
      expect(ciEv, 'precondition: mortar direct hit triggered Boss charge_interrupt').toBeDefined();
      expect(ciEv!.y).toBeCloseTo(bossStartY - 67.5, 4);

      const conductorArcs = events.filter(
        (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
          e.type === 'arc_chain' && e.arcSource === 'conductor',
      );
      expect(
        conductorArcs.length,
        'Case 1A (mortar): #42 must chain from pre-hit Boss coord to anchored neighbor',
      ).toBe(1);
      expect(Math.abs(conductorArcs[0]!.fromX - bossStartX)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(conductorArcs[0]!.fromY - bossStartY)).toBeLessThanOrEqual(1e-6);
      expect(neighbor.hp).toBeLessThan(300);
    });

    it('[R47-D1 · Case 1B · Returning Blade outbound/hover/return] #37 scorch fuel-air detects Boss BurnZone overlap from pre-pushback coords across all 3 returning_blade phases', () => {
      const phases = ['outbound', 'hover', 'return'] as const;
      for (let pIdx = 0; pIdx < phases.length; pIdx += 1) {
        const phase = phases[pIdx]!;
        const sim = createCombatSim('tidereel', 47110 + pIdx);
        // #37 requiresBurnSource: true -> install #36 first (Boss has 0 charges so #36 only plants stack 1 without detonating)
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);

        // Armed BurnZone at (270, 560, radius=40):
        //   pre-hit Boss (270, 500, r=38): dist = 60 <= 40 + 38 = 78 (OVERLAPS!)
        //   pushed Boss (270, 432.5, r=38): dist = 127.5 > 78 (MISSES -> fuelAirCount=0 without snapshot!)
        // Bystander at (270, 595, r=21): inside fuel-air blast (dist to 560 = 35 <= 58 + 21 = 79), outside blade hit.
        const bossStartY = 500;
        const boss = makeR47LungeBoss(4730 + pIdx * 10, 270, bossStartY);
        const bystander = { ...makeSlagAegis(4731 + pIdx * 10, 270, 595, 0, 300), armor: 0, kbResist: 1 };
        sim.ashers = [boss, bystander];
        sim.burnZones = [
          {
            id: 9730 + pIdx,
            x: 270,
            y: 560,
            radius: 40,
            dps: 20,
            armorShred: 0,
            remainingTicks: 120,
            maxTicks: 120,
            createdAtTick: 10, // age = 30 >= 15 arming grace
          },
        ];

        const bladeProj: Projectile =
          phase === 'outbound'
            ? {
                id: 4735 + pIdx,
                weaponId: 'tidereel',
                delivery: 'returning_blade',
                bladePhase: 'outbound',
                x: 270,
                y: 535,
                prevX: 270,
                prevY: 535,
                vx: 0,
                vy: -900,
                targetX: 270,
                targetY: 460,
                radius: 10,
                damage: 50,
                baseDamage: 50,
                isCrit: false,
                inRedline: false,
                pierceLeft: 2,
                piercedCount: 0,
                bouncesLeft: 0,
                bouncedCount: 0,
                armorShredBonus: 0,
                hitIds: [],
                lifeTicks: 1,
              }
            : phase === 'hover'
              ? {
                  id: 4735 + pIdx,
                  weaponId: 'tidereel',
                  delivery: 'returning_blade',
                  bladePhase: 'hover',
                  x: 270,
                  y: 495,
                  prevX: 270,
                  prevY: 495,
                  vx: 0,
                  vy: 0,
                  targetX: 270,
                  targetY: 495,
                  blastRadius: 30,
                  hoverTicksLeft: 10,
                  radius: 10,
                  damage: 50,
                  baseDamage: 50,
                  isCrit: false,
                  inRedline: false,
                  pierceLeft: 2,
                  piercedCount: 0,
                  bouncesLeft: 0,
                  bouncedCount: 0,
                  armorShredBonus: 0,
                  hitIds: [],
                  lifeTicks: 5,
                }
              : {
                  id: 4735 + pIdx,
                  weaponId: 'tidereel',
                  delivery: 'returning_blade',
                  bladePhase: 'return',
                  x: 270,
                  y: 499,
                  prevX: 270,
                  prevY: 499,
                  vx: 0,
                  vy: 1140,
                  targetX: 270,
                  targetY: 480,
                  returnStartX: 270,
                  returnStartY: 480,
                  returnTotalTicks: 20,
                  returnProgress: 0.05,
                  returnFlankSign: 1,
                  returnDamageMult: 1.34,
                  blastRadius: 0,
                  radius: 10,
                  damage: 50,
                  baseDamage: 50,
                  isCrit: false,
                  inRedline: false,
                  pierceLeft: 2,
                  piercedCount: 0,
                  bouncesLeft: 0,
                  bouncedCount: 0,
                  armorShredBonus: 0,
                  hitIds: [],
                  lifeTicks: 15,
                };
        sim.projectiles = [bladeProj];

        const bossHpBefore = boss.hp;
        const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });

        const ciEv = events.find(
          (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id,
        );
        expect(ciEv, `precondition (${phase}): blade hit triggered Boss charge_interrupt`).toBeDefined();
        expect(ciEv!.y).toBeCloseTo(bossStartY - 67.5, 4);

        const faEvs = events.filter(
          (e): e is Extract<SimEvent, { type: 'fuel_air_blast' }> => e.type === 'fuel_air_blast',
        );
        expect(
          faEvs.length,
          `Case 1B (returning_blade ${phase}): #37 fuel_air_blast must trigger from pre-hit Boss overlap with armed BurnZone`,
        ).toBe(1);
        expect(
          faEvs[0]!.hitCount,
          `Case 1B (${phase}): fuel_air_blast must hit BOTH pushed Boss and bystander (hitCount === 2)`,
        ).toBe(2);
        const bossHits = events.filter(
          (e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.targetId === boss.id,
        );
        expect(
          bossHits.length,
          `Case 1B (${phase}): Boss must receive BOTH blade hit AND #37 fuel_air_blast hit`,
        ).toBe(2);
        expect(bossHits[1]!.damage, `Case 1B (${phase}): Boss #37 fuel_air_blast hit deals positive damage`).toBeGreaterThan(0);
        expect(
          bossHpBefore - boss.hp,
          `Case 1B (${phase}): Boss total HP loss must include both blade hit and #37 fuel_air_blast damage`,
        ).toBeGreaterThan(bossHits[0]!.hpDamage + 1);
        expect(sim.burnZones.length, `Case 1B (${phase}): BurnZone consumed by fuel-air blast`).toBe(0);
        expect(bystander.hp, `Case 1B (${phase}): bystander inside BurnZone takes fuel-air damage`).toBeLessThan(300);
      }
    });

    it('[R47-D1 · Case 1C · Linear] #43 pain shackle forms link and emits shackle arc_chain from pre-pushback Boss coords after 67.5px charge_interrupt', () => {
      // Sub-case 1C-1: Link creation distance check (linkMaxDistPx = 210 * 0.75 = 157.5px) + immediate propagation
      {
        const sim = createCombatSim('ashrain', 47121);
        expect(applyUpgradeCard(sim, 'ballistics-pain-shackle', ALL_UPGRADE_CARDS)).toBe(true);

        const bossStartX = 270;
        const bossStartY = 500;
        const boss = makeR47LungeBoss(4740, bossStartX, bossStartY);
        // prevAsher at (270, 640):
        //   dist from pre-hit Boss (270, 500) = 140 <= 157.5 (LINK FORMED!)
        //   dist from pushed Boss (270, 432.5) = 207.5 > 157.5 (LINK MISSED without snapshot!)
        const prevAsher = { ...makeSlagAegis(4741, 270, 640, 0, 300), armor: 0, kbResist: 1 };
        sim.ashers = [boss, prevAsher];
        sim.expansionMods!.lastShackleTargetId = prevAsher.id;
        sim.expansionMods!.lastShackleHitTick = 35;
        sim.projectiles = [
          {
            ...makeLinearProjectile(4745, 270, 540, -1050, 0, 'ashrain', 'rapid_stream'),
            damage: 40,
            baseDamage: 40,
          },
        ];

        const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });

        const ciEv = events.find(
          (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id,
        );
        expect(ciEv, 'precondition (1C-1): main hit triggered Boss charge_interrupt').toBeDefined();
        expect(ciEv!.y).toBeCloseTo(bossStartY - 67.5, 4);

        expect(
          sim.painShackles?.length ?? 0,
          'Case 1C-1: #43 must form pain shackle using pre-hit Boss coords (140 <= 157.5)',
        ).toBe(1);
        const shackleArcs = events.filter(
          (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
            e.type === 'arc_chain' && e.arcSource === 'shackle',
        );
        expect(shackleArcs.length, 'Case 1C-1: newly formed shackle propagates on same hit').toBe(1);
        expect(Math.abs(shackleArcs[0]!.fromX - bossStartX)).toBeLessThanOrEqual(1e-6);
        expect(
          Math.abs(shackleArcs[0]!.fromY - bossStartY),
          'Case 1C-1: shackle arc_chain.fromY must equal pre-hit Boss Y (500, not 432.5)',
        ).toBeLessThanOrEqual(1e-6);
        expect(prevAsher.hp).toBeLessThan(300);
      }
    });

    it('[R47-D1 · Case 1C-2 · Linear] #43 pre-existing pain shackle propagation keeps pre-pushback fromX/fromY after 67.5px charge_interrupt', () => {
      // Sub-case 1C-2: Pre-existing shackle damage transfer keeps pre-hit fromX/fromY
      {
        const sim = createCombatSim('ashrain', 47122);
        expect(applyUpgradeCard(sim, 'ballistics-pain-shackle', ALL_UPGRADE_CARDS)).toBe(true);

        const bossStartX = 270;
        const bossStartY = 500;
        const boss = makeR47LungeBoss(4750, bossStartX, bossStartY);
        const partner = { ...makeSlagAegis(4751, 350, 500, 0, 300), armor: 0, kbResist: 1 };
        sim.ashers = [boss, partner];
        sim.painShackles = [
          {
            id: 9750,
            aId: boss.id,
            bId: partner.id,
            remainingTicks: 240,
            maxTicks: 240,
            cooldownTicksLeft: 0,
          },
        ];
        sim.projectiles = [
          {
            ...makeLinearProjectile(4755, 270, 540, -1050, 0, 'ashrain', 'rapid_stream'),
            damage: 40,
            baseDamage: 40,
          },
        ];

        const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });

        const ciEv = events.find(
          (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id,
        );
        expect(ciEv, 'precondition (1C-2): main hit triggered Boss charge_interrupt').toBeDefined();
        expect(ciEv!.y).toBeCloseTo(bossStartY - 67.5, 4);

        const shackleArcs = events.filter(
          (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
            e.type === 'arc_chain' && e.arcSource === 'shackle',
        );
        expect(shackleArcs.length).toBe(1);
        expect(Math.abs(shackleArcs[0]!.fromX - bossStartX)).toBeLessThanOrEqual(1e-6);
        expect(
          Math.abs(shackleArcs[0]!.fromY - bossStartY),
          'Case 1C-2: existing shackle transfer arc_chain.fromY must stay at pre-hit Boss Y (500, not 432.5)',
        ).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(shackleArcs[0]!.toX - 350)).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(shackleArcs[0]!.toY - 500)).toBeLessThanOrEqual(1e-6);
        expect(partner.hp).toBeLessThan(300);
      }
    });

    it('[R47-D1 · Case 1D-1 · Linear] #36 4-stack ember detonation anchors epicenter at pre-pushback coords (incl. 67.5px & 90px self-hit)', () => {
      // Sub-case 1D-1: Direct hit triggers 67.5px (and 90px) charge_interrupt -> 4th ember stack detonates at pre-hit (270, 500)
      for (const pushbackPx of [67.5, 90] as const) {
        const sim = createCombatSim('ashrain', pushbackPx === 67.5 ? 47131 : 47132);
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);

        const bossStartX = 270;
        const bossStartY = 500;
        const boss = makeR47LungeBoss(4760, bossStartX, bossStartY, {
          chargeInterruptPushbackPx: pushbackPx,
          emberChargeCount: 3,
          emberChargeTicksLeft: 300,
          emberLastAttachTick: -999,
        });
        sim.expansionMods!.globalEmberChargeCount = 3;
        // Neighbor at (270, 555, r=21):
        //   emberBlastRadius = 56 * 0.75 = 42px -> reach = 42 + 21 = 63px
        //   dist from pre-hit Boss (270, 500) = 55 <= 63 (HIT!)
        //   dist from pushed Boss (270, 500 - pushbackPx) >= 122.5 > 63 (0 DAMAGE without snapshot!)
        const neighbor = { ...makeSlagAegis(4761, 270, 555, 0, 200), armor: 0, kbResist: 1 };
        sim.ashers = [boss, neighbor];
        sim.projectiles = [
          {
            ...makeLinearProjectile(4765, 270, 525, -1050, 0, 'ashrain', 'rapid_stream'),
            radius: 5, // 555 - 525 = 30 > 21 + 5 = 26 -> misses neighbor, hits Boss (500 + 38 + 5 = 543)
            damage: 40,
            baseDamage: 40,
          },
        ];

        const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });

        const ciEv = events.find(
          (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id,
        );
        expect(ciEv, `precondition (1D-1, push=${pushbackPx}): direct hit triggered Boss charge_interrupt`).toBeDefined();
        expect(ciEv!.y).toBeCloseTo(bossStartY - pushbackPx, 4);

        const emberEv = events.find(
          (e): e is Extract<SimEvent, { type: 'ember_detonate' }> => e.type === 'ember_detonate',
        );
        expect(emberEv, `Case 1D-1 (push=${pushbackPx}): 4-stack ember_detonate emitted`).toBeDefined();
        expect(Math.abs(emberEv!.x - bossStartX)).toBeLessThanOrEqual(1e-6);
        expect(
          Math.abs(emberEv!.y - bossStartY),
          `Case 1D-1 (push=${pushbackPx}): ember_detonate.y must anchor at pre-hit Boss Y (500, not ${bossStartY - pushbackPx})`,
        ).toBeLessThanOrEqual(1e-6);
        expect(
          emberEv!.hitCount,
          `Case 1D-1 (push=${pushbackPx}): ember detonation must hit BOTH Boss carrier and adjacent neighbor`,
        ).toBe(2);
        expect(
          neighbor.hp,
          `Case 1D-1 (push=${pushbackPx}): adjacent neighbor must take #36 ember detonation damage`,
        ).toBeLessThan(200);
      }
    });

    it('[R47-D1 · Case 1D-2 · Linear] when #36 4-stack detonation ITSELF triggers Boss charge_interrupt, downstream #42/#37/#43 in same onMainHitAsherExpansion still use pre-hit coords', () => {
      // Sub-case 1D-2: Direct hit does NOT interrupt Boss; #36 4-stack detonation ITSELF triggers 67.5px charge_interrupt ->
      // downstream #42, #37, #43 in the SAME onMainHitAsherExpansion call must still use pre-hit (270, 500)!
      {
        const sim = createCombatSim('ashrain', 47133);
        sim.turret.spec = { ...sim.turret.spec, damage: 40 };
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-arc-conductor', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-pain-shackle', ALL_UPGRADE_CARDS)).toBe(true);

        const bossStartX = 270;
        const bossStartY = 500;
        // Direct hit = 15 (plus BurnZone 0.333/tick) stays below live threshold (NO interrupt yet!).
        // #36 4-stack blast = 4 * (3 + 40 * 0.14) * 0.5 = 17.2 crosses threshold (INTERRUPT inside #36!).
        const boss = makeR47LungeBoss(4770, bossStartX, bossStartY, {
          telegraphDamageTaken: Math.max(0, IRONSPINE_P3_INTERRUPT_THRESHOLD.damageThreshold - 19),
          emberChargeCount: 3,
          emberChargeTicksLeft: 300,
          emberLastAttachTick: 10,
          arcAnchorTicksLeft: 180,
        });
        sim.expansionMods!.globalEmberChargeCount = 3;
        const arcNeighbor = {
          ...makeSlagAegis(4771, 270, 620, 0, 300),
          armor: 0,
          kbResist: 1,
          arcAnchorTicksLeft: 180,
        };
        const shackleNeighbor = {
          ...makeSlagAegis(4772, 270, 640, 0, 300),
          armor: 0,
          kbResist: 1,
        };
        sim.ashers = [boss, arcNeighbor, shackleNeighbor];
        sim.expansionMods!.lastShackleTargetId = shackleNeighbor.id;
        sim.expansionMods!.lastShackleHitTick = 35;
        sim.burnZones = [
          {
            id: 9770,
            x: 270,
            y: 560,
            radius: 40,
            dps: 20,
            armorShred: 0,
            remainingTicks: 120,
            maxTicks: 120,
            createdAtTick: 10,
          },
        ];
        sim.projectiles = [
          {
            ...makeLinearProjectile(4775, 270, 540, -1050, 0, 'ashrain', 'rapid_stream'),
            damage: 15,
            baseDamage: 15,
          },
        ];

        const bossHpBefore = boss.hp;
        const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });

        const mainHitIdx = events.findIndex((e) => e.type === 'hit' && e.targetId === boss.id);
        const emberHitIdx = events.findIndex(
          (e, idx) => idx > mainHitIdx && e.type === 'hit' && e.targetId === boss.id,
        );
        const ciIdx = events.findIndex(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id,
        );
        const emberDetIdx = events.findIndex((e) => e.type === 'ember_detonate');
        expect(mainHitIdx, 'precondition (1D-2): direct hit emitted first').toBeGreaterThanOrEqual(0);
        expect(emberHitIdx, 'precondition (1D-2): #36 ember hit followed direct hit without prior interrupt').toBeGreaterThan(mainHitIdx);
        expect(ciIdx, 'precondition (1D-2): charge_interrupt occurred DURING #36 ember detonation (after emberHit, before ember_detonate)').toBeGreaterThan(emberHitIdx);
        expect(emberDetIdx, 'precondition (1D-2): ember_detonate closed after charge_interrupt').toBeGreaterThan(ciIdx);

        // Downstream #42 must still use pre-hit (270, 500)
        const conductorArcs = events.filter(
          (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
            e.type === 'arc_chain' && e.arcSource === 'conductor',
        );
        expect(conductorArcs.length, 'Case 1D-2: #42 after #36-triggered interrupt must still chain to arcNeighbor').toBe(1);
        expect(Math.abs(conductorArcs[0]!.fromY - bossStartY)).toBeLessThanOrEqual(1e-6);

        // Downstream #37 must still detect armed BurnZone overlap from pre-hit (270, 500) AND hit BOTH pushed Boss & arcNeighbor
        const faEvs = events.filter(
          (e): e is Extract<SimEvent, { type: 'fuel_air_blast' }> => e.type === 'fuel_air_blast',
        );
        expect(faEvs.length, 'Case 1D-2: #37 after #36-triggered interrupt must still detonate BurnZone').toBe(1);
        expect(
          faEvs[0]!.hitCount,
          'Case 1D-2: #37 fuel_air_blast must hit BOTH pushed Boss and arcNeighbor (hitCount === 2)',
        ).toBe(2);
        const bossHits = events.filter(
          (e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.targetId === boss.id,
        );
        expect(
          bossHits.length,
          'Case 1D-2: Boss must receive 3 hits (direct + #36 ember + #37 fuel_air_blast)',
        ).toBe(3);
        expect(bossHits[2]!.damage, 'Case 1D-2: Boss #37 fuel_air_blast hit deals positive damage').toBeGreaterThan(0);
        expect(
          bossHpBefore - boss.hp,
          'Case 1D-2: Boss HP loss includes direct + ember + fuel_air_blast damage',
        ).toBeGreaterThan(bossHits[0]!.hpDamage + bossHits[1]!.hpDamage + 1);

        // Downstream #43 must still form shackle and emit arc_chain from pre-hit (270, 500)
        expect(sim.painShackles?.length ?? 0, 'Case 1D-2: #43 after #36-triggered interrupt must still form shackle').toBe(1);
        const shackleArcs = events.filter(
          (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
            e.type === 'arc_chain' && e.arcSource === 'shackle',
        );
        expect(shackleArcs.length, 'Case 1D-2: #43 after #36-triggered interrupt must propagate damage').toBe(1);
        expect(Math.abs(shackleArcs[0]!.fromY - bossStartY)).toBeLessThanOrEqual(1e-6);
      }
    });

    it('[R47-D1 · Case 1A · Death Transfer] #42 findArcTransferTarget uses pre-hit Boss coords when #36 finishes pushed Boss', () => {
      // Sub-case A: Real stepSim where direct hit pushes unanchored Boss -67.5px, #36 4-stack detonation kills Boss,
      // and #42 findArcTransferTarget transfers anchor from pre-hit (270, 500) to neighbor at (270, 595) (dist=95 <= 111; pushed=162.5 > 111)
      {
        const sim = createCombatSim('ashrain', 47141);
        sim.turret.spec = { ...sim.turret.spec, damage: 40 };
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-arc-conductor', ALL_UPGRADE_CARDS)).toBe(true);

        const bossStartY = 500;
        const boss = makeR47LungeBoss(4780, 270, bossStartY, {
          hp: 30,
          emberChargeCount: 3,
          emberChargeTicksLeft: 300,
          emberLastAttachTick: 10,
          arcAnchorTicksLeft: 0,
        });
        sim.expansionMods!.globalEmberChargeCount = 3;
        // Neighbor at (270, 595, r=21):
        //   outside #36 blast (95 > 42 + 21 = 63) so neighbor survives;
        //   inside #42 transfer radius from pre-hit Boss (95 <= 90 + 21 = 111);
        //   outside #42 transfer radius from pushed Boss (162.5 > 111).
        const neighbor = {
          ...makeSlagAegis(4781, 270, 595, 0, 300),
          armor: 0,
          kbResist: 1,
          arcAnchorTicksLeft: 0,
        };
        sim.ashers = [boss, neighbor];
        sim.projectiles = [
          {
            ...makeLinearProjectile(4785, 270, 540, -1050, 0, 'ashrain', 'rapid_stream'),
            damage: 20, // leaves Boss at hp=10 -> triggers 67.5px charge_interrupt -> #36 deals 17.2 and kills Boss!
            baseDamage: 20,
          },
        ];

        const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });
        const ciEv = events.find(
          (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id,
        );
        expect(ciEv, 'precondition (transfer): direct hit pushed Boss before #36 finished Boss').toBeDefined();
        expect(boss.hp, 'precondition (transfer): #36 4-stack detonation killed pushed Boss').toBeLessThanOrEqual(0);
        expect(
          neighbor.arcAnchorTicksLeft ?? 0,
          'Case 1A (death transfer): #42 findArcTransferTarget must use pre-hit Boss coords to transfer anchor to neighbor',
        ).toBeGreaterThan(0);
      }
    });

    it('[R47-D1 · Case 1D Transfer & Backward Compat] #36 findEmberTransferTarget uses preHitX/preHitY and omitting optional preHitX/preHitY stays backward-compatible', () => {
      // Sub-case B: Direct call to onMainHitAsherExpansion with explicit preHitX/preHitY verifies #36 findEmberTransferTarget
      {
        const sim = createCombatSim('ashrain', 47142);
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        const deadTarget = { ...makeSlagAegis(4790, 270, 432.5, 0, 0), armor: 0 };
        // Neighbor at (270, 570, r=21):
        //   EMBER_TRANSFER_RADIUS_PX = 60 -> reach = 81px
        //   dist from preHit (270, 500) = 70 <= 81 (TRANSFERS!)
        //   dist from drifted deadTarget (270, 432.5) = 137.5 > 81 (DROPPED without preHit!)
        const neighbor = { ...makeSlagAegis(4791, 270, 570, 0, 200), armor: 0 };
        sim.ashers = [deadTarget, neighbor];
        const noopCallbacks: ExpansionDamageCallbacks = { applyDamage: () => {} };
        const events: SimEvent[] = [];
        onMainHitAsherExpansion(
          sim,
          deadTarget,
          false,
          40,
          0,
          true,
          events,
          noopCallbacks,
          0,
          false,
          false,
          false,
          false,
          undefined,
          270,
          500,
        );
        expect(
          neighbor.emberChargeCount ?? 0,
          'Case 1D (death transfer): #36 findEmberTransferTarget must use preHitX/preHitY',
        ).toBe(1);
      }

      // Sub-case C: Backward compatibility when omitting optional preHitX/preHitY defaults to (asher.x, asher.y)
      // and still snapshots pre-call coords before #36 detonation moves target.y
      {
        const sim = createCombatSim('ashrain', 47143);
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-arc-conductor', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);

        const target = makeR47LungeBoss(4795, 270, 500, {
          emberChargeCount: 3,
          emberChargeTicksLeft: 300,
          emberLastAttachTick: 10,
          arcAnchorTicksLeft: 180,
        });
        sim.expansionMods!.globalEmberChargeCount = 3;
        const arcNeighbor = {
          ...makeSlagAegis(4796, 270, 620, 0, 300),
          armor: 0,
          arcAnchorTicksLeft: 180,
        };
        sim.ashers = [target, arcNeighbor];
        sim.burnZones = [
          {
            id: 9795,
            x: 270,
            y: 560,
            radius: 40,
            dps: 20,
            armorShred: 0,
            remainingTicks: 120,
            maxTicks: 120,
            createdAtTick: 10,
          },
        ];

        const events: SimEvent[] = [];
        const pushbackCallbacks: ExpansionDamageCallbacks = {
          applyDamage: (_st, asher, params) => {
            if (params.damageSource === 'ember_detonate' && asher.id === target.id) {
              asher.y -= 67.5; // simulate charge_interrupt triggered inside #36
            }
          },
        };

        // Call with legacy 14-arg arity (omitting optional preHitX/preHitY)
        onMainHitAsherExpansion(
          sim,
          target,
          true,
          40,
          0,
          true,
          events,
          pushbackCallbacks,
          3,
          false,
          false,
          false,
          false,
          undefined,
        );

        expect(
          target.y,
          'precondition (backward-compat): #36 ember_detonate callback displaced target by -67.5px',
        ).toBeCloseTo(432.5, 4);

        const conductorArcs = events.filter(
          (e): e is Extract<SimEvent, { type: 'arc_chain' }> =>
            e.type === 'arc_chain' && e.arcSource === 'conductor',
        );
        expect(conductorArcs.length, 'Backward-compat: omitting preHitX/preHitY still snapshots pre-#36 coords for #42').toBe(1);
        expect(Math.abs(conductorArcs[0]!.fromY - 500)).toBeLessThanOrEqual(1e-6);
        expect(
          events.some((e) => e.type === 'fuel_air_blast'),
          'Backward-compat: omitting preHitX/preHitY still snapshots pre-#36 coords for #37',
        ).toBe(true);
      }
    });

    it('[R47-D1 R2 · P1-1] #37 fuel_air_blast hits solo Boss pushed 67.5/78.75/90px outside blastRadius+r (hitCount===1, no empty burn-zone swallow) and preserves BurnZone when pushed Boss or surviving bystander is on 15-tick CD', () => {
      // Sub-case A: Solo Boss ONLY (r=31.5/38) pushed 67.5/78.75/90px completely outside blastRadius+r
      const cases = [
        { radius: 31.5, pushbackPx: 67.5, seed: 47201 },
        { radius: 31.5, pushbackPx: 78.75, seed: 47202 },
        { radius: 38, pushbackPx: 67.5, seed: 47203 },
        { radius: 38, pushbackPx: 90, seed: 47204 },
      ] as const;
      for (const cfg of cases) {
        const sim = createCombatSim('ashrain', cfg.seed);
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);

        // Armed BurnZone at (270, 540, radius=36) -> blastRadius = 36 * 1.45 = 52.2px:
        //   pre-hit Boss (270, 500): dist = 40 <= 36 + 31.5 = 67.5 (overlaps zone) AND <= 52.2 + 31.5 = 83.7 (in blast!)
        //   pushed Boss (270, 500 - pushbackPx): dist = 40 + pushbackPx >= 107.5 > 52.2 + 38 = 90.2 (OUTSIDE blastRadius + r!)
        const bossStartY = 500;
        const boss = makeR47LungeBoss(4800 + cfg.seed % 10, 270, bossStartY, {
          radius: cfg.radius,
          chargeInterruptPushbackPx: cfg.pushbackPx,
        });
        sim.ashers = [boss];
        sim.burnZones = [
          {
            id: 9800 + (cfg.seed % 10),
            x: 270,
            y: 540,
            radius: 36,
            dps: 20,
            armorShred: 0,
            remainingTicks: 120,
            maxTicks: 120,
            createdAtTick: 10,
          },
        ];
        sim.projectiles = [
          {
            ...makeLinearProjectile(4810 + (cfg.seed % 10), 270, 545, -1200, 0, 'ashrain', 'rapid_stream'),
            damage: 30,
            baseDamage: 30,
          },
        ];

        const bossHpBefore = boss.hp;
        const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });

        const ciEv = events.find(
          (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id,
        );
        expect(ciEv, `P1-1A (r=${cfg.radius}, push=${cfg.pushbackPx}): precondition charge_interrupt`).toBeDefined();
        expect(ciEv!.y).toBeCloseTo(bossStartY - cfg.pushbackPx, 4);

        const faEvs = events.filter(
          (e): e is Extract<SimEvent, { type: 'fuel_air_blast' }> => e.type === 'fuel_air_blast',
        );
        expect(faEvs.length, `P1-1A (r=${cfg.radius}, push=${cfg.pushbackPx}): fuel_air_blast emitted`).toBe(1);
        expect(
          faEvs[0]!.hitCount,
          `P1-1A (r=${cfg.radius}, push=${cfg.pushbackPx}): solo pushed Boss MUST be hit (hitCount === 1, no empty swallow)`,
        ).toBe(1);
        const bossHits = events.filter(
          (e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.targetId === boss.id,
        );
        expect(
          bossHits.length,
          `P1-1A (r=${cfg.radius}, push=${cfg.pushbackPx}): Boss receives direct hit + fuel_air_blast hit`,
        ).toBe(2);
        expect(bossHits[1]!.damage).toBeGreaterThan(0);
        expect(bossHpBefore - boss.hp).toBeGreaterThan(bossHits[0]!.hpDamage + 1);
        expect(sim.burnZones.length).toBe(0);
      }

      // Sub-case B: Solo Boss pushed outside blastRadius+r while ON 15-tick fuel-air CD -> MUST NOT waste BurnZone!
      {
        const sim = createCombatSim('ashrain', 47205);
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);

        const boss = makeR47LungeBoss(4815, 270, 500, {
          radius: 38,
          chargeInterruptPushbackPx: 90,
          lastFuelAirHitTick: 39, // on 15-tick CD at tick 40
        });
        sim.ashers = [boss];
        sim.burnZones = [
          {
            id: 9815,
            x: 270,
            y: 540,
            radius: 36,
            dps: 20,
            armorShred: 0,
            remainingTicks: 120,
            maxTicks: 120,
            createdAtTick: 10,
          },
        ];
        sim.projectiles = [
          {
            ...makeLinearProjectile(4816, 270, 545, -1200, 0, 'ashrain', 'rapid_stream'),
            damage: 30,
            baseDamage: 30,
          },
        ];

        const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });
        expect(
          events.some((e) => e.type === 'fuel_air_blast'),
          'P1-1B: pushed solo Boss on 15-tick CD must NOT waste BurnZone for hitCount=0',
        ).toBe(false);
        expect(sim.burnZones.length, 'P1-1B: BurnZone preserved while pushed solo Boss is on CD').toBe(1);
      }

      // Sub-case C: Primary hit kills trigger inside BurnZone while sole surviving bystander inside blastRadius is on 15-tick CD -> preserve BurnZone!
      {
        const sim = createCombatSim('ashrain', 47206);
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        expect(applyUpgradeCard(sim, 'ballistics-scorch-fuel-air', ALL_UPGRADE_CARDS)).toBe(true);

        const doomedTrigger = { ...makeSlagAegis(4817, 270, 540, 0, 5), armor: 0, kbResist: 1 };
        const cdBystander = {
          ...makeSlagAegis(4818, 270, 575, 0, 300),
          armor: 0,
          kbResist: 1,
          lastFuelAirHitTick: 39,
        };
        sim.ashers = [doomedTrigger, cdBystander];
        sim.burnZones = [
          {
            id: 9818,
            x: 270,
            y: 540,
            radius: 40,
            dps: 20,
            armorShred: 0,
            remainingTicks: 120,
            maxTicks: 120,
            createdAtTick: 10,
          },
        ];
        sim.projectiles = [
          {
            ...makeLinearProjectile(4819, 270, 560, -1200, 0, 'ashrain', 'rapid_stream'),
            radius: 4, // 575 - 560 = 15 -> wait, start at 548 so misses cdBystander (575-548=27 > 21+4=25) and hits doomedTrigger (540)
            y: 548,
            prevY: 548,
            damage: 40,
            baseDamage: 40,
          },
        ];

        const events = stepSim(sim, { aimX: 270, aimY: 540, holdFire: false });
        expect(doomedTrigger.hp, 'P1-1C precondition: primary shot killed trigger').toBe(0);
        expect(
          events.some((e) => e.type === 'fuel_air_blast'),
          'P1-1C: dead trigger + CD-only bystander must NOT waste BurnZone',
        ).toBe(false);
        expect(sim.burnZones.length, 'P1-1C: BurnZone preserved').toBe(1);
      }
    });

    it('[R47-D1 R2 · P1-2] #05 ricochet across mortar, linear pure, linear pierce+ricochet, and returning_blade outbound/return uses pre-hit coords after Boss -67.5px charge_interrupt', () => {
      // Boss at (270, 500) -> -67.5px charge_interrupt moves Boss to (270, 432.5).
      // ricochetSearchRadius = 180 road units -> 135px world radius.
      // Neighbor at (350, 590):
      //   dist from pre-hit Boss (270, 500) = hypot(80, 90) = 120.42 <= 135 (REACHABLE!)
      //   dist from pushed Boss (270, 432.5) = hypot(80, 157.5) = 176.65 > 135 (DROPPED without pre-hit snapshot!)
      const paths = [
        'mortar',
        'linear_pure',
        'linear_pierce',
        'blade_outbound',
        'blade_return',
      ] as const;

      for (let i = 0; i < paths.length; i += 1) {
        const mode = paths[i]!;
        const weaponId: TurretId =
          mode === 'mortar'
            ? 'cinderlob'
            : mode === 'blade_outbound' || mode === 'blade_return'
              ? 'tidereel'
              : 'ridgebreaker';
        const sim = createCombatSim(weaponId, 47210 + i);
        sim.cardMods.ricochetBounces = 1;
        sim.cardMods.ricochetSearchRadius = 120; // 120 * RICOCHET_SEARCH_SCALE(1.15) = 138px world radius
        sim.cardMods.ricochetBouncedDamageMult = 1;

        const bossStartX = 270;
        const bossStartY = 500;
        const boss = makeR47LungeBoss(4820 + i * 10, bossStartX, bossStartY);
        const neighbor = { ...makeSlagAegis(4821 + i * 10, 350, 590, 0, 300), armor: 0, kbResist: 1 };
        sim.ashers = [boss, neighbor];

        const proj: Projectile =
          mode === 'mortar'
            ? {
                id: 4825 + i,
                weaponId: 'cinderlob',
                delivery: 'delayed_mortar',
                x: 270,
                y: 500,
                prevX: 270,
                prevY: 500,
                vx: 0,
                vy: 0,
                radius: 10,
                damage: 50,
                baseDamage: 50,
                isCrit: false,
                inRedline: false,
                pierceLeft: 0,
                piercedCount: 0,
                bouncesLeft: 1,
                bouncedCount: 0,
                armorShredBonus: 0,
                hitIds: [],
                lifeTicks: 10,
                targetX: 270,
                targetY: 500,
                fuseRemainingTicks: 1,
                fuseTicks: 10,
                blastRadius: 40, // hits Boss (dist=0 <= 78), misses neighbor (120.4 > 61)
                burnDurationTicks: 0,
                burnDps: 0,
              }
            : mode === 'linear_pure' || mode === 'linear_pierce'
              ? {
                  ...makeLinearProjectile(
                    4825 + i,
                    270,
                    545,
                    -1200,
                    mode === 'linear_pierce' ? 1 : 0,
                    'ridgebreaker',
                    'pierce_slug',
                  ),
                  bouncesLeft: 1,
                  damage: 50,
                  baseDamage: 50,
                }
              : mode === 'blade_outbound'
                ? {
                    id: 4825 + i,
                    weaponId: 'tidereel',
                    delivery: 'returning_blade',
                    bladePhase: 'outbound',
                    x: 270,
                    y: 545,
                    prevX: 270,
                    prevY: 545,
                    vx: 0,
                    vy: -900,
                    targetX: 270,
                    targetY: 460,
                    radius: 10,
                    damage: 50,
                    baseDamage: 50,
                    isCrit: false,
                    inRedline: false,
                    pierceLeft: 2,
                    piercedCount: 0,
                    bouncesLeft: 1,
                    bouncedCount: 0,
                    armorShredBonus: 0,
                    hitIds: [],
                    lifeTicks: 1,
                  }
                : {
                    id: 4825 + i,
                    weaponId: 'tidereel',
                    delivery: 'returning_blade',
                    bladePhase: 'return',
                    x: 270,
                    y: 499,
                    prevX: 270,
                    prevY: 499,
                    vx: 0,
                    vy: 1140,
                    targetX: 270,
                    targetY: 480,
                    returnStartX: 270,
                    returnStartY: 480,
                    returnTotalTicks: 20,
                    returnProgress: 0.05,
                    returnFlankSign: 1,
                    returnDamageMult: 1.34,
                    blastRadius: 0,
                    radius: 10,
                    damage: 50,
                    baseDamage: 50,
                    isCrit: false,
                    inRedline: false,
                    pierceLeft: 2,
                    piercedCount: 0,
                    bouncesLeft: 1,
                    bouncedCount: 0,
                    armorShredBonus: 0,
                    hitIds: [],
                    lifeTicks: 15,
                  };
        sim.projectiles = [proj];

        const ev0 = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });
        const ciEv = ev0.find(
          (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id,
        );
        expect(ciEv, `P1-2 (${mode}): precondition charge_interrupt fired`).toBeDefined();
        expect(ciEv!.y).toBeCloseTo(bossStartY - 67.5, 4);

        const ricProj = sim.projectiles.find(
          (p) => p.isRicochetShot === true && p.ricochetTargetId === neighbor.id,
        );
        expect(
          ricProj,
          `P1-2 (${mode}): ricochet must acquire neighbor at (350,590) from pre-hit Boss coords (not pushed -67.5px)`,
        ).toBeDefined();
        if (mode === 'mortar') {
          expect(Math.abs(ricProj!.x - bossStartX), 'P1-2 (mortar): childProj.x anchored at epicenterPreHitX').toBeLessThanOrEqual(1e-6);
          expect(Math.abs(ricProj!.y - bossStartY), 'P1-2 (mortar): childProj.y anchored at epicenterPreHitY (500, not 432.5)').toBeLessThanOrEqual(1e-6);
        } else {
          expect(
            ricProj!.y,
            `P1-2 (${mode}): ricochet projectile must launch from pre-hit impact coord (not pushed y=432.5)`,
          ).toBeGreaterThanOrEqual(495);
        }

        // Advance simulation and verify the ricochet projectile actually travels to & damages neighbor
        for (let t = 0; t < 25 && neighbor.hp === 300; t += 1) {
          stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });
        }
        expect(neighbor.hp, `P1-2 (${mode}): ricochet shot must hit and damage neighbor`).toBeLessThan(300);
      }
    });

    it('[R47-D1 R2 · P2-1] #36 mass detonation (both hold-fire cease and overheat overload) passes carrierId so high-ID Boss pushed -78.75px by earlier low-ID carrier blast still takes its own ember detonation', () => {
      for (const mode of ['hold_fire', 'overheat'] as const) {
        const sim = createCombatSim('ashrain', mode === 'hold_fire' ? 47221 : 47222);
        sim.turret.spec = { ...sim.turret.spec, damage: 40, coolRate: 0 };
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);

        // Low-ID carrier (4831) detonates FIRST and damages high-ID Boss carrier (4832),
        // triggering Boss -78.75px charge_interrupt pushback (500 -> 421.25),
        // which exceeds emberBlastRadius(42) + boss.radius(31.5) = 73.5px!
        const carrier1 = {
          ...makeSlagAegis(4831, 270, 520, 0, 300),
          armor: 0,
          kbResist: 1,
          emberChargeCount: 2,
          emberChargeTicksLeft: 300,
        };
        const bossCarrier2 = makeR47LungeBoss(4832, 270, 500, {
          radius: 31.5,
          chargeInterruptPushbackPx: 78.75,
          telegraphDamageTaken: Math.max(0, IRONSPINE_P3_INTERRUPT_THRESHOLD.damageThreshold - 4), // carrier1 blast >= 8.6 (even at 0.5x overheat) triggers interrupt
          emberChargeCount: 3,
          emberChargeTicksLeft: 300,
        });
        sim.ashers = [carrier1, bossCarrier2];
        sim.expansionMods!.globalEmberChargeCount = 5;
        sim.expansionMods!.emberHoldFireTicks = 29; // next step hits required 30 ticks
        if (mode === 'overheat') {
          sim.turret.overheated = true;
          sim.turret.heat = 100;
        }

        const events = stepSim(sim, {
          aimX: 270,
          aimY: 500,
          holdFire: mode === 'overheat',
        });

        const ciEv = events.find(
          (e): e is Extract<SimEvent, { type: 'boss_ability' }> =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === bossCarrier2.id,
        );
        expect(ciEv, `P2-1 (${mode}): precondition carrier1 blast triggered Boss -78.75px interrupt`).toBeDefined();
        expect(ciEv!.y).toBeCloseTo(500 - 78.75, 4);

        const emberEvs = events.filter(
          (e): e is Extract<SimEvent, { type: 'ember_detonate' }> => e.type === 'ember_detonate',
        );
        expect(emberEvs.length, `P2-1 (${mode}): both carriers detonated`).toBe(2);
        expect(Math.abs(emberEvs[1]!.y - 500)).toBeLessThanOrEqual(1e-6);

        const bossHits = events.filter(
          (e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.targetId === bossCarrier2.id,
        );
        expect(
          bossHits.length,
          `P2-1 (${mode}): high-ID Boss must be hit by BOTH carrier1 blast AND its own ember blast via carrierId`,
        ).toBe(2);
        expect(
          emberEvs[1]!.hitCount,
          `P2-1 (${mode}): Boss carrier2 ember_detonate must include Boss self-hit + carrier1 (hitCount === 2)`,
        ).toBe(2);
      }
    });

    it('[R47-D1 R2 · P2-2] #36 ember_detonate emits exact eventSpan so pushbackPx=150px (>106px emberReach) marks ember self-hit secondary with 0 Redline/Law-3 leak and never steals primary hit', () => {
      // Sub-case A: Live stepSim through AshtideScene with Redline + Law-3 hot shot triggering 150px charge_interrupt + 4-stack #36 ember_detonate
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.tick = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 82; // Redline + Law-3 >= 50%
        s.sim.turret.overheated = false;
        s.sim.turret.fireCooldown = 10;
        s.pointerDownLeft = false;

        // Law-3 Ashencrown with 3 ember stacks & pushbackPx = 150px (> emberReach = 42 + 64 = 106px!)
        const boss = makeR47LungeBoss(4840, 270, 500, {
          kind: 'tidebringer-ashencrown',
          name: '终烬执潮者',
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 3,
          radius: 38,
          hp: 2000,
          maxHp: 2200,
          shield: 0,
          maxShield: 78,
          telegraphDamageTaken: Math.max(0, ASHENCROWN_P3_INTERRUPT_THRESHOLD.damageThreshold - 5), // primary 50 dmg triggers 150px interrupt
          chargeInterruptThresholdRatio: ASHENCROWN_P3_INTERRUPT_THRESHOLD.ratio,
          chargeInterruptPushbackPx: 150,
          emberChargeCount: 3,
          emberChargeTicksLeft: 300,
          emberLastAttachTick: -999,
        });
        s.sim.ashers = [boss];
        s.sim.expansionMods!.globalEmberChargeCount = 3;

        const slug: Projectile = {
          ...makeLinearProjectile(4845, 270, 545, -1200, 2, 'ridgebreaker', 'pierce_slug'),
          damage: 50,
          baseDamage: 50,
          inRedline: true,
          inLaw3Hot: true,
        };
        s.sim.projectiles = [slug];

        const internals = s as unknown as {
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.syncRedlineProjectiles(true, false, true);

        s.update(100, 17);

        const emberEv = s.sim.lastEvents.find(
          (e): e is Extract<SimEvent, { type: 'ember_detonate' }> => e.type === 'ember_detonate',
        );
        expect(emberEv, 'P2-2A: ember_detonate fired').toBeDefined();
        expect(emberEv!.hitCount, 'P2-2A: ember_detonate hit pushed Boss via carrierId').toBe(1);
        expect(emberEv!.eventSpan, 'P2-2A: ember_detonate emits exact eventSpan').toBe(1);
        expect(boss.y, 'P2-2A precondition: Boss pushed 150px (500 -> 350, > 106px emberReach)').toBeCloseTo(350, 4);

        const bossEnq = enqueuedHits.filter((h) => h.targetId === String(boss.id));
        expect(bossEnq.length, 'P2-2A: primary hit + ember self-hit enqueued').toBe(2);
        expect(
          bossEnq[0]!.isRedline,
          'P2-2A: primary Redline hit must NOT be stolen by ember_detonate',
        ).toBe(true);
        expect(
          bossEnq[1]!.isRedline,
          'P2-2A: ember_detonate hit at 150px displacement must stay secondary (isRedline === false)',
        ).toBe(false);
        const law3Rings = s.impactRings.filter((r) => r.active && r.color === 0xdcb93a);
        expect(
          law3Rings.length,
          'P2-2A: ONLY primary hit emits its 1 Law-3 golden ring; 150px-displaced ember hit emits 0 duplicate ring',
        ).toBe(1);
      }

      // Sub-case A2: Hovering Redline tidereel blade (center hit with angle -PI/2) + pushbackPx=150px ->
      // Without eventSpan, legacy ember_detonate skips 150px ember self-hit AND steals the primary hover hit!
      {
        const { s } = createSceneHarness('tidereel');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
        s.sim.tick = 40;
        s.sim.phase = 'combat';
        s.sim.tideState.tideTick = 300;
        s.sim.turret.heat = 82;
        s.sim.turret.overheated = false;
        s.sim.turret.fireCooldown = 10;
        s.pointerDownLeft = false;

        const boss = makeR47LungeBoss(4848, 270, 500, {
          kind: 'tidebringer-ashencrown',
          name: '终烬执潮者',
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 3,
          radius: 38,
          hp: 2000,
          maxHp: 2200,
          shield: 0,
          maxShield: 78,
          telegraphDamageTaken: Math.max(0, ASHENCROWN_P3_INTERRUPT_THRESHOLD.damageThreshold - 5),
          chargeInterruptThresholdRatio: ASHENCROWN_P3_INTERRUPT_THRESHOLD.ratio,
          chargeInterruptPushbackPx: 150,
          emberChargeCount: 3,
          emberChargeTicksLeft: 300,
          emberLastAttachTick: -999,
        });
        s.sim.ashers = [boss];
        s.sim.expansionMods!.globalEmberChargeCount = 3;

        // Hover blade centered directly at Boss pre-hit (270, 500): hover hit emits center (270, 500) & angle -PI/2!
        const hoverBlade: Projectile = {
          id: 4849,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          bladePhase: 'hover',
          x: 270,
          y: 500,
          prevX: 270,
          prevY: 500,
          vx: 0,
          vy: 0,
          targetX: 270,
          targetY: 500,
          originX: 270,
          originY: 860,
          blastRadius: 36,
          hoverTicksLeft: 8,
          returnDamageMult: 1.34,
          returnFlankSign: 1,
          returnProgress: 0,
          returnTotalTicks: 0,
          bladeMaxPierce: 3,
          radius: 14,
          damage: 50,
          baseDamage: 50,
          isCrit: false,
          inRedline: true,
          inLaw3Hot: true,
          pierceLeft: 3,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0,
          hitIds: [],
          lifeTicks: 15,
        };
        s.sim.projectiles = [hoverBlade];

        const internals = s as unknown as {
          syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        internals.syncRedlineProjectiles(true, false, true);

        s.update(100, 17);

        const emberEv = s.sim.lastEvents.find(
          (e): e is Extract<SimEvent, { type: 'ember_detonate' }> => e.type === 'ember_detonate',
        );
        expect(emberEv, 'P2-2A2: ember_detonate fired').toBeDefined();

        const bossEnq = enqueuedHits.filter((h) => h.targetId === String(boss.id));
        expect(bossEnq.length, 'P2-2A2: hover hit + ember self-hit enqueued').toBe(2);
        expect(
          bossEnq[0]!.isRedline,
          'P2-2A2: primary hover Redline hit at (270,500) must NOT be stolen by ember_detonate',
        ).toBe(true);
        expect(
          bossEnq[1]!.isRedline,
          'P2-2A2: 150px-displaced ember self-hit must stay secondary (isRedline === false)',
        ).toBe(false);
        const law3Rings = s.impactRings.filter((r) => r.active && r.color === 0xdcb93a);
        expect(law3Rings.length, 'P2-2A2: exact 1 Law-3 ring from primary hover hit only').toBe(1);
        expect(emberEv!.eventSpan, 'P2-2A2: ember_detonate emits exact eventSpan').toBe(1);
      }

      // Sub-case B: Legacy synthetic ember_detonate without eventSpan remains backward-compatible via fallback
      {
        const { s } = createSceneHarness('ridgebreaker');
        s.accessibility = makeA11y(true, 1.0);
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.turret.heat = 82;
        s.sim.turret.overheated = false;
        const boss = makeR47LungeBoss(4846, 270, 480, {
          kind: 'tidebringer-ashencrown',
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 3,
        });
        s.sim.ashers = [boss];
        s.capturePreStepAsherSnapshots();
        const internals = s as unknown as {
          preStepProjectileCount: number;
          damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        };
        internals.preStepProjectileCount = 0;
        const enqueuedHits: Array<{ isRedline: boolean; targetId: string }> = [];
        const origEnqueue = internals.damageAggregator.enqueue.bind(internals.damageAggregator);
        vi.spyOn(internals.damageAggregator, 'enqueue').mockImplementation((hit) => {
          enqueuedHits.push({ isRedline: hit.isRedline === true, targetId: hit.targetId });
          origEnqueue(hit);
        });
        s.consumeSimEvents([
          {
            type: 'hit',
            tick: 40,
            targetId: boss.id,
            x: 270,
            y: 480,
            damage: 25,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 25,
            armorMitigated: 0,
            hardness: 0.65,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 65,
          },
          {
            type: 'ember_detonate',
            tick: 40,
            x: 270,
            y: 500,
            radiusPx: 42,
            charges: 4,
            damage: 25,
            hitCount: 1,
          },
        ]);
        expect(enqueuedHits.length).toBe(1);
        expect(enqueuedHits[0]!.isRedline, 'P2-2B: synthetic fallback without eventSpan still marks ember hit secondary').toBe(false);
        expect(s.impactRings.some((r) => r.active && r.color === 0xdcb93a)).toBe(false);
      }
    });

    it('[R47-D1 R2 · P2-3] #36 death transfer triggering 4-stack auto-overload anchors epicenter at (transferTarget.x, transferTarget.y), NOT dead enemy (hitOriginX, hitOriginY)', () => {
      // Sub-case A: Real stepSim where direct kill of 0-charge enemy transfers 4th stack to neighbor at (270, 560)
      {
        const sim = createCombatSim('ashrain', 47231);
        sim.turret.spec = { ...sim.turret.spec, damage: 40 };
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);

        // deadEnemy at (270, 500, hp=5, 0 charges) killed by direct hit.
        // transferTarget at (270, 555, 3 charges): dist from deadEnemy = 55 <= EMBER_TRANSFER_RADIUS_PX(60) + 21 = 81 (closest eligible)!
        // farBystander at (270, 605): dist from transferTarget(555) = 50 <= 42 + 21 = 63 (HIT!), dist from deadEnemy(500) = 105 > 63!
        // nearDeadBystander at (270, 440): dist from deadEnemy(500) = 60 (>55 so not transfer target, <=63 if blast were at 500!), dist from transferTarget(555) = 115 > 63 (SPARED!).
        const transferStartX = 270;
        const transferStartY = 555;
        const deadEnemy = { ...makeSlagAegis(4850, 270, 500, 0, 5), armor: 0, kbResist: 1, speed: 0, vy: 0 };
        const transferTarget = {
          ...makeSlagAegis(4851, transferStartX, transferStartY, 0, 200),
          armor: 0,
          kbResist: 1,
          speed: 0,
          vy: 0,
          emberChargeCount: 3,
          emberChargeTicksLeft: 300,
          emberLastAttachTick: -999,
        };
        const farBystander = { ...makeSlagAegis(4852, 270, 605, 0, 200), armor: 0, kbResist: 1, speed: 0, vy: 0 };
        const nearDeadBystander = { ...makeSlagAegis(4853, 270, 440, 0, 200), armor: 0, kbResist: 1, speed: 0, vy: 0 };
        sim.ashers = [deadEnemy, transferTarget, farBystander, nearDeadBystander];
        sim.expansionMods!.globalEmberChargeCount = 3;
        sim.projectiles = [
          {
            ...makeLinearProjectile(4855, 270, 526, -1200, 0, 'ashrain', 'rapid_stream'),
            radius: 4, // 555 - 526 = 29 > 21 + 4 = 25 (misses transferTarget); moves to 506 -> hits deadEnemy(500) only!
            damage: 40,
            baseDamage: 40,
          },
        ];

        const events = stepSim(sim, { aimX: 270, aimY: 500, holdFire: false });
        expect(deadEnemy.hp, 'P2-3A precondition: direct shot killed 0-charge enemy').toBe(0);

        const emberEv = events.find(
          (e): e is Extract<SimEvent, { type: 'ember_detonate' }> => e.type === 'ember_detonate',
        );
        expect(emberEv, 'P2-3A: 4th stack transfer triggered immediate ember_detonate').toBeDefined();
        expect(Math.abs(emberEv!.x - transferStartX)).toBeLessThanOrEqual(1e-6);
        expect(
          Math.abs(emberEv!.y - transferStartY),
          'P2-3A: epicenter must be transferTarget.y (555), NOT deadEnemy hitOriginY (500)',
        ).toBeLessThanOrEqual(1e-6);
        expect(emberEv!.hitCount, 'P2-3A: blast hits transferTarget + farBystander only').toBe(2);
        expect(transferTarget.hp, 'P2-3A: transferTarget damaged by 4-stack blast').toBeLessThan(200);
        expect(farBystander.hp, 'P2-3A: farBystander near transferTarget damaged').toBeLessThan(200);
        expect(nearDeadBystander.hp, 'P2-3A: nearDeadBystander near deadEnemy spared').toBe(200);
      }

      // Sub-case B: Direct onMainHitAsherExpansion with displaced deadTarget + explicit preHit(270, 500) and real damage callback
      {
        const sim = createCombatSim('ashrain', 47232);
        sim.turret.spec = { ...sim.turret.spec, damage: 40 };
        expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);

        const deadTarget = { ...makeSlagAegis(4860, 270, 432.5, 0, 0), armor: 0 };
        const transferTarget = {
          ...makeSlagAegis(4861, 270, 570, 0, 200),
          armor: 0,
          emberChargeCount: 3,
          emberChargeTicksLeft: 300,
          emberLastAttachTick: -999,
        };
        const nearTransfer = { ...makeSlagAegis(4862, 270, 620, 0, 200), armor: 0 };
        const nearPreHit = {
          ...makeSlagAegis(4863, 270, 500, 0, 200),
          armor: 0,
          emberLastAttachTick: 39, // on attach CD so transfer goes to transferTarget (570), while dist=0 from preHit (500) catches any wrong epicenter!
        };
        sim.ashers = [deadTarget, transferTarget, nearTransfer, nearPreHit];
        sim.expansionMods!.globalEmberChargeCount = 3;

        const events: SimEvent[] = [];
        const realDamageCallbacks: ExpansionDamageCallbacks = {
          applyDamage: (_st, target, params) => {
            const dmg = Math.max(0, params.rawDamage);
            target.hp = Math.max(0, target.hp - dmg);
            events.push({
              type: 'hit',
              tick: sim.tick,
              targetId: target.id,
              x: params.hitX,
              y: params.hitY,
              damage: dmg,
              isCrit: false,
              shieldDamage: 0,
              hpDamage: dmg,
              armorMitigated: 0,
              hardness: target.hardness,
              piercedCount: 0,
              angle: params.angle,
              flashMs: 65,
            });
          },
        };

        onMainHitAsherExpansion(
          sim,
          deadTarget,
          false,
          40,
          0,
          true,
          events,
          realDamageCallbacks,
          0,
          false,
          false,
          false,
          false,
          undefined,
          270,
          500,
        );

        const emberEv = events.find(
          (e): e is Extract<SimEvent, { type: 'ember_detonate' }> => e.type === 'ember_detonate',
        );
        expect(emberEv, 'P2-3B: displaced death transfer triggered 4-stack ember_detonate').toBeDefined();
        expect(Math.abs(emberEv!.x - 270)).toBeLessThanOrEqual(1e-6);
        expect(
          Math.abs(emberEv!.y - 570),
          'P2-3B: epicenter must be transferTarget.y (570), NOT preHitY (500) or drifted deadTarget.y (432.5)',
        ).toBeLessThanOrEqual(1e-6);
        expect(emberEv!.hitCount).toBe(2);
        expect(transferTarget.hp).toBeLessThan(200);
        expect(nearTransfer.hp).toBeLessThan(200);
        expect(nearPreHit.hp, 'P2-3B: unit at dead enemy preHitY (500) must NOT be hit by blast centered at transferTarget (570)').toBe(200);
      }
    });
  });
});
