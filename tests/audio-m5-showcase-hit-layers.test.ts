import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HIT_HEAVY_DAMAGE_THRESHOLD,
  HIT_LIGHT_DAMAGE_CEILING,
  ProceduralSoundEngine,
} from '../src/audio/index.ts';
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
  HitImpactTier,
  OscillatorNodeLike,
  PlayHitSoundOptions,
  StereoPannerNodeLike,
} from '../src/audio/index.ts';
import { TURRETS } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { TurretShowcaseController, type ShowcaseAudioCue } from '../src/game/turretShowcase.ts';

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
        this.map.get(event)?.delete(wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }
    public off(event: string, fn: Listener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setScale(): this { return this; }
    public setVisible(): this { return this; }
    public setAlpha(): this { return this; }
    public clear(): this { return this; }
    public destroy(): void {}
  }

  class StubText {
    public text: string;
    public visible = true;
    public constructor(_x: number, _y: number, text: string) {
      this.text = text;
    }
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(): this { return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: () => {},
        setRotation: () => {},
      },
    };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string) => new StubText(x, y, text),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: { addKey: () => new StubKey() },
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
          ESC: 27, ENTER: 13, LEFT: 37, RIGHT: 39, A: 65, D: 68,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type OpKind = 'set' | 'lin' | 'exp' | 'cancel';

interface CapturedParamOp {
  readonly op: OpKind;
  readonly value: number;
  readonly time: number;
}

class CaptureAudioParam implements AudioParamLike {
  value: number;
  readonly ops: CapturedParamOp[] = [];
  private lastScheduledValue: number;
  private lastScheduledTime = Number.NEGATIVE_INFINITY;

  constructor(initial: number) {
    this.value = initial;
    this.lastScheduledValue = initial;
  }

  setValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      throw new RangeError(`setValueAtTime requires finite value and time >= 0, got (${v}, ${t})`);
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'set', value: v, time: t });
  }

  linearRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
      throw new RangeError(
        `linearRampToValueAtTime requires finite value and time >= 0, got (${v}, ${t})`,
      );
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'lin', value: v, time: t });
  }

  exponentialRampToValueAtTime(v: number, t: number): void {
    if (!Number.isFinite(v) || v < 0.0001) {
      throw new RangeError(`exponentialRampToValueAtTime target must be >= 0.0001, got ${v}`);
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(t) || t < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${t}`);
    }
    if (t <= this.lastScheduledTime) {
      throw new RangeError(
        `exponentialRampToValueAtTime time must strictly increase (${this.lastScheduledTime} -> ${t})`,
      );
    }
    this.value = v;
    this.lastScheduledValue = v;
    this.lastScheduledTime = t;
    this.ops.push({ op: 'exp', value: v, time: t });
  }

  cancelScheduledValues(t: number): void {
    if (!Number.isFinite(t) || t < 0) {
      throw new RangeError(`cancelScheduledValues requires finite time >= 0, got ${t}`);
    }
    this.lastScheduledTime = Number.NEGATIVE_INFINITY;
    this.ops.push({ op: 'cancel', value: 0, time: t });
  }
}

class CaptureAudioNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnectCount = 0;

  connect(dest: AudioNodeLike): AudioNodeLike {
    this.connections.push(dest);
    return dest;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class CaptureGainNode extends CaptureAudioNode implements GainNodeLike {
  readonly gain = new CaptureAudioParam(1);
}

class CaptureBiquadFilterNode extends CaptureAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new CaptureAudioParam(350);
  readonly Q = new CaptureAudioParam(1);
}

class CaptureCompressorNode extends CaptureAudioNode implements DynamicsCompressorNodeLike {
  readonly threshold = new CaptureAudioParam(-24);
  readonly knee = new CaptureAudioParam(30);
  readonly ratio = new CaptureAudioParam(12);
  readonly attack = new CaptureAudioParam(0.003);
  readonly release = new CaptureAudioParam(0.25);
}

class CaptureStereoPannerNode extends CaptureAudioNode implements StereoPannerNodeLike {
  readonly pan = new CaptureAudioParam(0);
}

class CaptureAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  readonly kind: 'white' | 'pink';
  private readonly data: Float32Array;

  constructor(length: number, sampleRate: number, kind: 'white' | 'pink') {
    this.length = length;
    this.sampleRate = sampleRate;
    this.kind = kind;
    this.data = new Float32Array(length);
  }

  getChannelData(_channel: number): Float32Array {
    return this.data;
  }
}

interface TriggerableCaptureSource {
  triggerEnded(): void;
}

class CaptureOscillatorNode
  extends CaptureAudioNode
  implements OscillatorNodeLike, TriggerableCaptureSource
{
  type: OscillatorType = 'sine';
  readonly frequency = new CaptureAudioParam(440);
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private endedFired = false;

  start(when = 0): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid oscillator start(${when})`);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid oscillator stop(${when})`);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        throw new RangeError(`Oscillator stop(${when}) precedes start(${this.startedAt})`);
      }
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    if (this.endedFired) return;
    this.endedFired = true;
    this.onended?.();
  }
}

class CaptureBufferSourceNode
  extends CaptureAudioNode
  implements AudioBufferSourceNodeLike, TriggerableCaptureSource
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: (() => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  private endedFired = false;

  start(when = 0, offset?: number): void {
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid buffer source start(${when})`);
    }
    if (offset !== undefined && (!Number.isFinite(offset) || offset < 0)) {
      throw new RangeError(`Invalid buffer source offset(${offset})`);
    }
    this.startedAt = when;
  }

  stop(when?: number): void {
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid buffer source stop(${when})`);
      }
      if (this.startedAt !== null && when < this.startedAt) {
        throw new RangeError(`BufferSource stop(${when}) precedes start(${this.startedAt})`);
      }
      this.stoppedAt = when;
    }
  }

  triggerEnded(): void {
    if (this.endedFired) return;
    this.endedFired = true;
    this.onended?.();
  }
}

class CaptureAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate: number;
  readonly destination = new CaptureAudioNode();
  readonly oscs: CaptureOscillatorNode[] = [];
  readonly bufs: CaptureBufferSourceNode[] = [];
  readonly panners: CaptureStereoPannerNode[] = [];
  readonly allSources: TriggerableCaptureSource[] = [];
  private bufCount = 0;

  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
  }

  advanceTime(deltaSec: number): void {
    this.currentTime += deltaSec;
  }

  triggerAllEnded(): void {
    for (let i = 0; i < this.allSources.length; i += 1) {
      this.allSources[i]?.triggerEnded();
    }
    this.allSources.length = 0;
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  createOscillator(): CaptureOscillatorNode {
    const n = new CaptureOscillatorNode();
    this.oscs.push(n);
    this.allSources.push(n);
    return n;
  }

  createGain(): CaptureGainNode {
    return new CaptureGainNode();
  }

  createBiquadFilter(): CaptureBiquadFilterNode {
    return new CaptureBiquadFilterNode();
  }

  createBuffer(_ch: number, len: number, sr: number): CaptureAudioBuffer {
    const kind: 'white' | 'pink' = this.bufCount === 0 ? 'white' : 'pink';
    this.bufCount += 1;
    return new CaptureAudioBuffer(len, sr, kind);
  }

  createBufferSource(): CaptureBufferSourceNode {
    const n = new CaptureBufferSourceNode();
    this.bufs.push(n);
    this.allSources.push(n);
    return n;
  }

  createDynamicsCompressor(): CaptureCompressorNode {
    return new CaptureCompressorNode();
  }

  createStereoPanner(): CaptureStereoPannerNode {
    const n = new CaptureStereoPannerNode();
    this.panners.push(n);
    return n;
  }
}

interface CapturedOscView {
  readonly type: OscillatorType;
  readonly startFreqHz: number;
  readonly endFreqHz: number;
  readonly filterType: BiquadFilterType | null;
  readonly filterFreqHz: number | null;
  readonly filterQ: number | null;
}

interface CapturedNoiseView {
  readonly color: 'white' | 'pink' | null;
  readonly filterType: BiquadFilterType | null;
  readonly filterFreqHz: number | null;
}

interface DispatchedCueVoice {
  readonly cue: ShowcaseAudioCue;
  readonly played: boolean;
  readonly oscs: readonly CapturedOscView[];
  readonly noises: readonly CapturedNoiseView[];
  readonly pannersCreated: number;
}

interface SceneShowcaseAudioInternals {
  soundEngine: ProceduralSoundEngine;
  readonly showcaseHitAudioScratch: {
    isCrit: boolean;
    armorMitigated: boolean;
    damage: number | undefined;
    piercedCount: number | undefined;
    impactTier: HitImpactTier | undefined;
  };
  dispatchShowcaseAudioCue(cue: ShowcaseAudioCue): void;
}

function readOscView(osc: CaptureOscillatorNode): CapturedOscView {
  const ops = osc.frequency.ops;
  const startFreqHz = ops[0]?.value ?? osc.frequency.value;
  const endFreqHz = ops[ops.length - 1]?.value ?? startFreqHz;
  const firstConn = osc.connections[0];
  if (firstConn instanceof CaptureBiquadFilterNode) {
    return {
      type: osc.type,
      startFreqHz,
      endFreqHz,
      filterType: firstConn.type,
      filterFreqHz: firstConn.frequency.ops[0]?.value ?? firstConn.frequency.value,
      filterQ: firstConn.Q.ops[0]?.value ?? firstConn.Q.value,
    };
  }
  return {
    type: osc.type,
    startFreqHz,
    endFreqHz,
    filterType: null,
    filterFreqHz: null,
    filterQ: null,
  };
}

function readNoiseView(buf: CaptureBufferSourceNode): CapturedNoiseView {
  const color = buf.buffer instanceof CaptureAudioBuffer ? buf.buffer.kind : null;
  const firstConn = buf.connections[0];
  if (firstConn instanceof CaptureBiquadFilterNode) {
    return {
      color,
      filterType: firstConn.type,
      filterFreqHz: firstConn.frequency.ops[0]?.value ?? firstConn.frequency.value,
    };
  }
  return { color, filterType: null, filterFreqHz: null };
}

function cloneCue(cue: ShowcaseAudioCue): ShowcaseAudioCue {
  return { ...cue };
}

function createShowcaseAudioHarness(seed = 0x51a0514) {
  const ctx = new CaptureAudioContext();
  const soundEngine = new ProceduralSoundEngine({
    contextFactory: () => ctx,
    seed,
  });
  soundEngine.unlock();

  const scene = new AshtideScene();
  const internals = scene as unknown as SceneShowcaseAudioInternals;
  internals.soundEngine = soundEngine;

  const dispatchViaPrototype = (cue: ShowcaseAudioCue): DispatchedCueVoice => {
    const oscStart = ctx.oscs.length;
    const bufStart = ctx.bufs.length;
    const pannerStart = ctx.panners.length;
    const playedBefore = soundEngine.getTelemetry().playedCount;

    // Dispatch through the real AshtideScene.prototype.dispatchShowcaseAudioCue method
    // bound to the live scene instance with its real showcaseHitAudioScratch.
    const protoFn = (
      AshtideScene.prototype as unknown as {
        dispatchShowcaseAudioCue: (this: SceneShowcaseAudioInternals, cue: ShowcaseAudioCue) => void;
      }
    ).dispatchShowcaseAudioCue;
    protoFn.call(internals, cue);

    const playedAfter = soundEngine.getTelemetry().playedCount;
    return {
      cue: cloneCue(cue),
      played: playedAfter > playedBefore,
      oscs: ctx.oscs.slice(oscStart).map(readOscView),
      noises: ctx.bufs.slice(bufStart).map(readNoiseView),
      pannersCreated: ctx.panners.length - pannerStart,
    };
  };

  return { ctx, soundEngine, scene, internals, dispatchViaPrototype };
}

function isHeavyHitVoice(voice: DispatchedCueVoice): boolean {
  // M1.2 heavy non-crit hit: sine sub-bass (128*pitch -> 44*pitch) + triangle low-punch (310*pitch -> 115*pitch)
  return (
    voice.oscs.length >= 2 &&
    voice.oscs[0]!.type === 'sine' &&
    voice.oscs[0]!.startFreqHz >= 110 &&
    voice.oscs[0]!.startFreqHz <= 200 &&
    voice.oscs[0]!.endFreqHz >= 38 &&
    voice.oscs[0]!.endFreqHz <= 70 &&
    voice.oscs[1]!.type === 'triangle' &&
    voice.oscs[1]!.startFreqHz >= 280 &&
    voice.oscs[1]!.startFreqHz <= 460
  );
}

function isLightHitVoice(voice: DispatchedCueVoice): boolean {
  // M1.2 light hit: 1 triangle osc (390*pitch -> 185*pitch) + 1 white bandpass noise (~2100*pitch), no sub-bass sine
  return (
    voice.oscs.length === 1 &&
    voice.oscs[0]!.type === 'triangle' &&
    voice.oscs[0]!.startFreqHz >= 360 &&
    voice.oscs[0]!.startFreqHz <= 420 &&
    voice.oscs[0]!.endFreqHz >= 170 &&
    voice.oscs[0]!.endFreqHz <= 200 &&
    voice.noises.length === 1 &&
    voice.noises[0]!.filterType === 'bandpass'
  );
}

function isMediumHitVoice(voice: DispatchedCueVoice): boolean {
  // M1.2 medium hit: 1 triangle osc (260*pitch -> 110*pitch) + 1 white bandpass noise (~1400*pitch)
  return (
    voice.oscs.length === 1 &&
    voice.oscs[0]!.type === 'triangle' &&
    voice.oscs[0]!.startFreqHz >= 240 &&
    voice.oscs[0]!.startFreqHz <= 280 &&
    voice.oscs[0]!.endFreqHz >= 100 &&
    voice.oscs[0]!.endFreqHz <= 120 &&
    voice.noises.length === 1
  );
}

function isHeavyCritVoice(voice: DispatchedCueVoice): boolean {
  // M1.2 heavy crit: 3 oscs (135->48 sine + 1680->2580 tri + 2520->3200 sine) + 1 highpass white noise
  return (
    voice.oscs.length === 3 &&
    voice.oscs[0]!.type === 'sine' &&
    voice.oscs[0]!.startFreqHz >= 120 &&
    voice.oscs[0]!.startFreqHz <= 150 &&
    voice.oscs[1]!.type === 'triangle' &&
    voice.oscs[2]!.type === 'sine' &&
    voice.noises.length === 1 &&
    voice.noises[0]!.filterType === 'highpass'
  );
}

function hasPierceHarmonicShimmer(voice: DispatchedCueVoice, pierceCount: number): boolean {
  const expectedHz = 880 * (1 + Math.min(6, pierceCount) * 0.06);
  return voice.oscs.some(
    (o) =>
      o.type === 'sine' &&
      o.filterType === 'bandpass' &&
      o.filterQ !== null &&
      Math.abs(o.filterQ - 6.0) < 0.05 &&
      Math.abs(o.startFreqHz - expectedHz) < 1.5,
  );
}

const activeEngines: ProceduralSoundEngine[] = [];

afterEach(() => {
  while (activeEngines.length > 0) {
    activeEngines.pop()?.dispose();
  }
});

describe('M5.14 Armory Turret Showcase M1.2 4-Tier Impact Audio Parity & Stale-Pan Isolation', () => {
  it('steps all 6 canonical turrets end-to-end through TurretShowcaseController -> AshtideScene.dispatchShowcaseAudioCue -> ProceduralSoundEngine with 0 stereo panners and distinct M1.2 impact tiers', () => {
    const canonicalIds: readonly TurretId[] = [
      'ridgebreaker', // Heavy Cannon (pierce_slug)
      'ashrain', // Autocannon (rapid_stream)
      'mawbore', // Scattergun (breach_scatter)
      'ashlance', // Pierce Lance (escalating_lance)
      'tidereel', // Boomerang Blade (returning_blade)
      'cinderlob', // Incendiary Mortar (delayed_mortar)
    ];
    expect(TURRETS.map((t) => t.id).sort()).toEqual([...canonicalIds].sort());

    const collectedByTurret = new Map<TurretId, DispatchedCueVoice[]>();

    for (let tIdx = 0; tIdx < canonicalIds.length; tIdx += 1) {
      const turretId = canonicalIds[tIdx]!;
      const { ctx, soundEngine, dispatchViaPrototype } = createShowcaseAudioHarness(
        0x51400 + tIdx,
      );
      activeEngines.push(soundEngine);

      const ctrl = new TurretShowcaseController();
      ctrl.open(turretId, 'preview');

      const stepScratch: ShowcaseAudioCue[] = [];
      const voices: DispatchedCueVoice[] = [];
      const dtMs = 20;

      // Simulate 7 seconds of live Armory practice range per turret (350 steps @ 20ms)
      for (let step = 0; step < 350; step += 1) {
        ctx.advanceTime(dtMs / 1000);
        if (step % 4 === 0) {
          ctx.triggerAllEnded();
        }
        const cues = ctrl.stepInto(dtMs, stepScratch);
        for (let i = 0; i < cues.length; i += 1) {
          // Continuously inject stale spatial pan before EVERY cue to prove full isolation
          soundEngine.setNextVoicePan(step % 2 === 0 ? 0.65 : -0.65);
          const voice = dispatchViaPrototype(cues[i]!);
          expect(voice.pannersCreated).toBe(0);
          voices.push(voice);
        }
      }

      expect(ctx.panners.length).toBe(0);
      expect(voices.some((v) => v.cue.kind === 'fire' && v.played)).toBe(true);
      expect(voices.some((v) => v.cue.kind === 'hit' && v.played)).toBe(true);
      collectedByTurret.set(turretId, voices);
    }

    // 1. Heavy Cannon (ridgebreaker) reaches M1.2 'heavy' tier (sub-bass 128->44Hz + low-punch 310->115Hz)
    //    AND its multi-dummy pierce hits (piercedCount >= 2) trigger the M1.2 heavy pierce harmonic shimmer!
    const heavyVoices = collectedByTurret.get('ridgebreaker')!;
    const heavyNormalHits = heavyVoices.filter(
      (v) =>
        v.played &&
        v.cue.kind === 'hit' &&
        !v.cue.isCrit &&
        !v.cue.armorMitigated &&
        v.cue.piercedCount === 0 &&
        v.cue.damage >= HIT_HEAVY_DAMAGE_THRESHOLD,
    );
    expect(heavyNormalHits.length).toBeGreaterThan(0);
    for (const hit of heavyNormalHits) {
      expect(isHeavyHitVoice(hit)).toBe(true);
    }

    const heavyPierced2Plus = heavyVoices.filter(
      (v) =>
        v.played &&
        v.cue.kind === 'hit' &&
        !v.cue.isCrit &&
        !v.cue.armorMitigated &&
        v.cue.piercedCount >= 2,
    );
    expect(heavyPierced2Plus.length).toBeGreaterThan(0);
    for (const hit of heavyPierced2Plus) {
      if (hit.cue.kind === 'hit') {
        expect(isHeavyHitVoice(hit)).toBe(true);
        expect(hasPierceHarmonicShimmer(hit, hit.cue.piercedCount)).toBe(true);
      }
    }

    // 2. Autocannon (ashrain) rapid hits (< 24 dmg) synthesize M1.2 'light' tier (390->185Hz triangle, NO sub-bass)
    const autocannonVoices = collectedByTurret.get('ashrain')!;
    const lightNormalHits = autocannonVoices.filter(
      (v) =>
        v.played &&
        v.cue.kind === 'hit' &&
        !v.cue.isCrit &&
        !v.cue.armorMitigated &&
        v.cue.piercedCount === 0 &&
        v.cue.damage < HIT_LIGHT_DAMAGE_CEILING,
    );
    expect(lightNormalHits.length).toBeGreaterThan(0);
    for (const hit of lightNormalHits) {
      expect(isLightHitVoice(hit)).toBe(true);
    }

    // Direct spectral separation proof: Heavy Cannon lowest osc freq << Autocannon lowest osc freq
    const heavyMinFreq = Math.min(...heavyNormalHits[0]!.oscs.map((o) => o.startFreqHz));
    const lightMinFreq = Math.min(...lightNormalHits[0]!.oscs.map((o) => o.startFreqHz));
    expect(heavyMinFreq).toBeLessThan(150);
    expect(lightMinFreq).toBeGreaterThan(340);

    // 3. Pierce Lance (ashlance) escalates along the vertical dummy column:
    //    piercedCount=0 -> 'medium', piercedCount=1 -> deterministic +6% pitch escalation (275.6 Hz),
    //    piercedCount>=2 escalated backline crit (damage >= 50) -> M1.2 heavy crit (3 osc + highpass noise)!
    const lanceVoices = collectedByTurret.get('ashlance')!;
    const lancePierced0 = lanceVoices.filter(
      (v) =>
        v.played &&
        v.cue.kind === 'hit' &&
        !v.cue.isCrit &&
        !v.cue.armorMitigated &&
        v.cue.piercedCount === 0,
    );
    expect(lancePierced0.length).toBeGreaterThan(0);
    expect(isMediumHitVoice(lancePierced0[0]!)).toBe(true);

    const lancePierced1 = lanceVoices.filter(
      (v) =>
        v.played &&
        v.cue.kind === 'hit' &&
        !v.cue.isCrit &&
        !v.cue.armorMitigated &&
        v.cue.piercedCount === 1,
    );
    expect(lancePierced1.length).toBeGreaterThan(0);
    for (const hit of lancePierced1) {
      // Medium-tier pierceCount=1: deterministic 260 * 1.06 = 275.6 Hz (> 273 Hz random ceiling of unpierced medium)
      expect(hit.oscs[0]!.startFreqHz).toBeCloseTo(260 * 1.06, 1);
    }

    const lanceEscalatedHeavyCrits = lanceVoices.filter(
      (v) =>
        v.played &&
        v.cue.kind === 'hit' &&
        v.cue.isCrit &&
        v.cue.piercedCount >= 2 &&
        v.cue.damage >= HIT_HEAVY_DAMAGE_THRESHOLD,
    );
    expect(lanceEscalatedHeavyCrits.length).toBeGreaterThan(0);
    for (const hit of lanceEscalatedHeavyCrits) {
      expect(isHeavyCritVoice(hit)).toBe(true);
    }

    // 4. Incendiary Mortar (cinderlob) emits mortar_detonate + heavy direct blasts + light ground burn ticks
    const mortarVoices = collectedByTurret.get('cinderlob')!;
    expect(mortarVoices.some((v) => v.cue.kind === 'mortar_detonate' && v.played)).toBe(true);
    const mortarDirectHeavy = mortarVoices.filter(
      (v) =>
        v.played &&
        v.cue.kind === 'hit' &&
        !v.cue.isCrit &&
        !v.cue.armorMitigated &&
        !v.cue.isBurn &&
        v.cue.damage >= HIT_HEAVY_DAMAGE_THRESHOLD,
    );
    const mortarBurnTicks = mortarVoices.filter(
      (v) => v.played && v.cue.kind === 'hit' && v.cue.isBurn && !v.cue.isCrit && !v.cue.armorMitigated,
    );
    expect(mortarDirectHeavy.length).toBeGreaterThan(0);
    expect(mortarBurnTicks.length).toBeGreaterThan(0);
    for (const hit of mortarDirectHeavy) {
      expect(isHeavyHitVoice(hit)).toBe(true);
    }
    for (const burn of mortarBurnTicks) {
      expect(isLightHitVoice(burn)).toBe(true);
    }

    // 5. Boomerang Blade (tidereel) emits blade_phase hover/return + medium outbound & heavy-crit empowered return hits
    const bladeVoices = collectedByTurret.get('tidereel')!;
    expect(
      bladeVoices.some((v) => v.cue.kind === 'blade_phase' && v.cue.phase === 'hover' && v.played),
    ).toBe(true);
    expect(
      bladeVoices.some((v) => v.cue.kind === 'blade_phase' && v.cue.phase === 'return' && v.played),
    ).toBe(true);
    const bladeOutboundMedium = bladeVoices.filter(
      (v) =>
        v.played &&
        v.cue.kind === 'hit' &&
        !v.cue.isCrit &&
        !v.cue.armorMitigated &&
        v.cue.piercedCount === 0 &&
        v.cue.damage >= HIT_LIGHT_DAMAGE_CEILING &&
        v.cue.damage < HIT_HEAVY_DAMAGE_THRESHOLD,
    );
    const bladeReturnHeavyCrits = bladeVoices.filter(
      (v) =>
        v.played &&
        v.cue.kind === 'hit' &&
        v.cue.isCrit &&
        v.cue.damage >= HIT_HEAVY_DAMAGE_THRESHOLD,
    );
    expect(bladeOutboundMedium.length).toBeGreaterThan(0);
    expect(bladeReturnHeavyCrits.length).toBeGreaterThan(0);
    expect(isMediumHitVoice(bladeOutboundMedium[0]!)).toBe(true);
    expect(isHeavyCritVoice(bladeReturnHeavyCrits[0]!)).toBe(true);

    // 6. Scattergun (mawbore) synthesizes multi-pellet breach_scatter fire & verified M1.2 tiered hits
    const scatterVoices = collectedByTurret.get('mawbore')!;
    expect(
      scatterVoices.some((v) => v.cue.kind === 'fire' && v.cue.delivery === 'breach_scatter' && v.played),
    ).toBe(true);
    const scatterHits = scatterVoices.filter((v) => v.cue.kind === 'hit' && v.played);
    expect(scatterHits.length).toBeGreaterThan(0);
    const scatterNonCritUnarmored = scatterHits.filter(
      (v) => v.cue.kind === 'hit' && !v.cue.isCrit && !v.cue.armorMitigated && v.cue.piercedCount === 0,
    );
    expect(scatterNonCritUnarmored.length).toBeGreaterThan(0);
    let verifiedScatterTier = 0;
    for (const hit of scatterNonCritUnarmored) {
      if (hit.cue.kind !== 'hit') continue;
      if (hit.cue.damage >= HIT_HEAVY_DAMAGE_THRESHOLD) {
        expect(isHeavyHitVoice(hit), `mawbore heavy pellet dmg=${hit.cue.damage}`).toBe(true);
        verifiedScatterTier += 1;
      } else if (hit.cue.damage < HIT_LIGHT_DAMAGE_CEILING) {
        expect(isLightHitVoice(hit), `mawbore light pellet dmg=${hit.cue.damage}`).toBe(true);
        verifiedScatterTier += 1;
      } else {
        expect(isMediumHitVoice(hit), `mawbore medium pellet dmg=${hit.cue.damage}`).toBe(true);
        verifiedScatterTier += 1;
      }
    }
    expect(verifiedScatterTier).toBeGreaterThan(0);
    // Specifically verify mawbore produces non-medium tiered hits (light or heavy) so pre-M5.14 fallback would fail
    expect(
      scatterNonCritUnarmored.some(
        (v) =>
          v.cue.kind === 'hit' &&
          (v.cue.damage >= HIT_HEAVY_DAMAGE_THRESHOLD || v.cue.damage < HIT_LIGHT_DAMAGE_CEILING),
      ),
      'mawbore exercises non-medium M1.2 damage tier in showcase',
    ).toBe(true);
  });

  it('forces impactTier="light" for isBurn cues even when damage exceeds HIT_HEAVY_DAMAGE_THRESHOLD', () => {
    const { ctx, soundEngine, dispatchViaPrototype } = createShowcaseAudioHarness(0x51401);
    activeEngines.push(soundEngine);

    const highDamageBurn: ShowcaseAudioCue = {
      kind: 'hit',
      damage: 140,
      isCrit: false,
      armorMitigated: false,
      piercedCount: 0,
      isBurn: true,
    };
    const burnVoice = dispatchViaPrototype(highDamageBurn);
    expect(burnVoice.played).toBe(true);
    expect(isLightHitVoice(burnVoice)).toBe(true);
    expect(isHeavyHitVoice(burnVoice)).toBe(false);

    // Compare against the exact same damage with isBurn: false -> must synthesize 'heavy'
    ctx.advanceTime(0.25);
    const sameDamageDirect: ShowcaseAudioCue = {
      kind: 'hit',
      damage: 140,
      isCrit: false,
      armorMitigated: false,
      piercedCount: 0,
      isBurn: false,
    };
    const heavyVoice = dispatchViaPrototype(sameDamageDirect);
    expect(heavyVoice.played).toBe(true);
    expect(isHeavyHitVoice(heavyVoice)).toBe(true);
    expect(isLightHitVoice(heavyVoice)).toBe(false);

    // [Audit 44215f05 Finding #3 P2] isBurn: true MUST also suppress piercedCount so playHit stays on 'light' tier
    ctx.advanceTime(0.25);
    const piercedBurnVoice = dispatchViaPrototype({
      kind: 'hit',
      damage: 80,
      isCrit: false,
      armorMitigated: false,
      piercedCount: 2,
      isBurn: true,
    });
    expect(piercedBurnVoice.played).toBe(true);
    expect(isLightHitVoice(piercedBurnVoice)).toBe(true);
    expect(isHeavyHitVoice(piercedBurnVoice)).toBe(false);
  });

  it('reuses a single zero-GC showcaseHitAudioScratch object with zero stale-field leakage across consecutive contrasting hit cues', () => {
    const { ctx, soundEngine, internals, dispatchViaPrototype } =
      createShowcaseAudioHarness(0x51402);
    activeEngines.push(soundEngine);

    const recordedOpts: Array<PlayHitSoundOptions> = [];
    const recordedRefs: Array<PlayHitSoundOptions> = [];
    const realPlayHit = soundEngine.playHit.bind(soundEngine);
    soundEngine.playHit = (opts: PlayHitSoundOptions): boolean => {
      recordedRefs.push(opts);
      recordedOpts.push({ ...opts });
      return realPlayHit(opts);
    };

    // 1. Heavy pierced crit (damage 150, piercedCount 3, isCrit true)
    const v1 = dispatchViaPrototype({
      kind: 'hit',
      damage: 150,
      isCrit: true,
      armorMitigated: false,
      piercedCount: 3,
      isBurn: false,
    });
    expect(v1.played).toBe(true);
    // Heavy crit profile: 3 oscillators (135->48 sine + 1680->2580 tri + 2520->3200 sine) + 1 highpass noise
    expect(v1.oscs.length).toBe(3);
    expect(v1.noises.length).toBe(1);
    expect(v1.noises[0]!.filterType).toBe('highpass');

    // 2. Non-pierced light burn tick (must clear isCrit, piercedCount -> undefined, set impactTier -> 'light')
    ctx.advanceTime(0.25);
    const v2 = dispatchViaPrototype({
      kind: 'hit',
      damage: 88,
      isCrit: false,
      armorMitigated: false,
      piercedCount: 0,
      isBurn: true,
    });
    expect(v2.played).toBe(true);
    expect(isLightHitVoice(v2)).toBe(true);

    // 3. Normal medium hit (must reset impactTier from 'light' back to undefined!)
    ctx.advanceTime(0.25);
    const v3 = dispatchViaPrototype({
      kind: 'hit',
      damage: 34,
      isCrit: false,
      armorMitigated: false,
      piercedCount: 0,
      isBurn: false,
    });
    expect(v3.played).toBe(true);
    expect(isMediumHitVoice(v3)).toBe(true);

    // 4. Armored hit -> followed by pierced unarmored hit (must clear armorMitigated -> false)
    ctx.advanceTime(0.25);
    const v4 = dispatchViaPrototype({
      kind: 'hit',
      damage: 75,
      isCrit: false,
      armorMitigated: true,
      piercedCount: 0,
      isBurn: false,
    });
    expect(v4.played).toBe(true);

    ctx.advanceTime(0.25);
    const v5 = dispatchViaPrototype({
      kind: 'hit',
      damage: 44,
      isCrit: false,
      armorMitigated: false,
      piercedCount: 2,
      isBurn: false,
    });
    expect(v5.played).toBe(true);
    expect(hasPierceHarmonicShimmer(v5, 2)).toBe(true);

    expect(recordedOpts).toEqual([
      {
        isCrit: true,
        armorMitigated: false,
        damage: 150,
        piercedCount: 3,
        impactTier: undefined,
      },
      {
        isCrit: false,
        armorMitigated: false,
        damage: 88,
        piercedCount: undefined,
        impactTier: 'light',
      },
      {
        isCrit: false,
        armorMitigated: false,
        damage: 34,
        piercedCount: undefined,
        impactTier: undefined,
      },
      {
        isCrit: false,
        armorMitigated: true,
        damage: 75,
        piercedCount: undefined,
        impactTier: undefined,
      },
      {
        isCrit: false,
        armorMitigated: false,
        damage: 44,
        piercedCount: 2,
        impactTier: undefined,
      },
    ]);

    // Zero-GC proof: every single call passed the exact same mutable scratch reference
    expect(recordedRefs.length).toBe(5);
    for (const ref of recordedRefs) {
      expect(ref).toBe(internals.showcaseHitAudioScratch);
    }
  });

  it('clears latched stale spatial pan (0 StereoPannerNodes) before every showcase cue kind (fire, hit, mortar_detonate, blade_phase)', () => {
    const { ctx, soundEngine, dispatchViaPrototype } = createShowcaseAudioHarness(0x51403);
    activeEngines.push(soundEngine);

    // Positive control: un-cleared stale pan DOES create a StereoPannerNode on direct playHit
    soundEngine.setNextVoicePan(0.65);
    const controlPlayed = soundEngine.playHit({
      isCrit: false,
      armorMitigated: false,
      damage: 60,
    });
    expect(controlPlayed).toBe(true);
    expect(ctx.panners.length).toBe(1);
    expect(ctx.panners[0]!.pan.value).toBeCloseTo(0.65, 5);

    const pannersBaseline = ctx.panners.length;
    const cues: readonly ShowcaseAudioCue[] = [
      { kind: 'fire', turretId: 'ridgebreaker', delivery: 'pierce_slug', heatRatio: 0.78 },
      { kind: 'hit', damage: 100, isCrit: false, armorMitigated: false, piercedCount: 0, isBurn: false },
      { kind: 'mortar_detonate', radius: 60 },
      { kind: 'blade_phase', phase: 'hover' },
      { kind: 'blade_phase', phase: 'return' },
    ];

    for (let i = 0; i < cues.length; i += 1) {
      ctx.advanceTime(0.35);
      ctx.triggerAllEnded();
      if (i % 2 === 0) {
        soundEngine.setNextVoicePan(0.65);
      } else {
        soundEngine.setNextVoicePanFromX(50);
      }
      const voice = dispatchViaPrototype(cues[i]!);
      expect(voice.played).toBe(true);
      expect(voice.pannersCreated).toBe(0);
    }

    expect(ctx.panners.length).toBe(pannersBaseline);
  });

  it('sanitizes non-finite, negative, zero, and fractional boundary cue values without throwing and stays mock-safe when clearNextVoicePan is absent', () => {
    const { ctx, soundEngine, internals, dispatchViaPrototype } =
      createShowcaseAudioHarness(0x51404);
    activeEngines.push(soundEngine);

    const capturedHitOpts: Array<PlayHitSoundOptions> = [];
    const realPlayHit = soundEngine.playHit.bind(soundEngine);
    soundEngine.playHit = (opts: PlayHitSoundOptions): boolean => {
      capturedHitOpts.push({ ...opts });
      return realPlayHit(opts);
    };

    const adversarialHits: readonly ShowcaseAudioCue[] = [
      { kind: 'hit', damage: Number.NaN, isCrit: false, armorMitigated: false, piercedCount: Number.NaN, isBurn: false },
      { kind: 'hit', damage: Number.NEGATIVE_INFINITY, isCrit: false, armorMitigated: false, piercedCount: Number.POSITIVE_INFINITY, isBurn: false },
      { kind: 'hit', damage: 0, isCrit: false, armorMitigated: false, piercedCount: 0, isBurn: false },
      { kind: 'hit', damage: -42, isCrit: false, armorMitigated: false, piercedCount: 0.75, isBurn: false },
      { kind: 'hit', damage: 45, isCrit: false, armorMitigated: false, piercedCount: 2.9, isBurn: false },
    ];

    for (let i = 0; i < adversarialHits.length; i += 1) {
      ctx.advanceTime(0.25);
      const voice = dispatchViaPrototype(adversarialHits[i]!);
      expect(voice.played).toBe(true);
      if (i < 4) {
        // Non-positive/non-finite damage falls back to 'medium', non-finite/sub-1 pierce falls back to undefined
        expect(isMediumHitVoice(voice)).toBe(true);
      } else {
        // 2.9 floored to 2 -> pierce harmonic shimmer triggers cleanly
        expect(hasPierceHarmonicShimmer(voice, 2)).toBe(true);
      }
    }

    expect(capturedHitOpts).toEqual([
      { isCrit: false, armorMitigated: false, damage: undefined, piercedCount: undefined, impactTier: undefined },
      { isCrit: false, armorMitigated: false, damage: undefined, piercedCount: undefined, impactTier: undefined },
      { isCrit: false, armorMitigated: false, damage: undefined, piercedCount: undefined, impactTier: undefined },
      { isCrit: false, armorMitigated: false, damage: undefined, piercedCount: undefined, impactTier: undefined },
      { isCrit: false, armorMitigated: false, damage: 45, piercedCount: 2, impactTier: undefined },
    ]);

    // Adversarial fire heatRatio & mortar_detonate radius
    const fireSpy = vi.spyOn(soundEngine, 'playTurretFire');
    const mortarSpy = vi.spyOn(soundEngine, 'playMortarDetonate');

    ctx.advanceTime(0.35);
    expect(
      dispatchViaPrototype({
        kind: 'fire',
        turretId: 'ashrain',
        delivery: 'rapid_stream',
        heatRatio: Number.NaN,
      }).played,
    ).toBe(true);
    expect(fireSpy).toHaveBeenLastCalledWith('rapid_stream', false, 0);

    ctx.advanceTime(0.35);
    expect(
      dispatchViaPrototype({
        kind: 'fire',
        turretId: 'ashrain',
        delivery: 'rapid_stream',
        heatRatio: 1.75,
      }).played,
    ).toBe(true);
    expect(fireSpy).toHaveBeenLastCalledWith('rapid_stream', true, 1);

    ctx.advanceTime(0.35);
    expect(
      dispatchViaPrototype({
        kind: 'mortar_detonate',
        radius: Number.NEGATIVE_INFINITY,
      }).played,
    ).toBe(true);
    expect(mortarSpy).toHaveBeenLastCalledWith(1);

    // Mock-safety: minimal mock soundEngine without clearNextVoicePan
    const minimalMock = {
      playTurretFire: vi.fn(),
      playMortarDetonate: vi.fn(),
      playBladeHoverOrReturn: vi.fn(),
      playHit: vi.fn(),
    };
    const protoFn = (
      AshtideScene.prototype as unknown as {
        dispatchShowcaseAudioCue: (
          this: { soundEngine: typeof minimalMock; showcaseHitAudioScratch: SceneShowcaseAudioInternals['showcaseHitAudioScratch'] },
          cue: ShowcaseAudioCue,
        ) => void;
      }
    ).dispatchShowcaseAudioCue;

    const mockThis = {
      soundEngine: minimalMock,
      showcaseHitAudioScratch: internals.showcaseHitAudioScratch,
    };

    expect(() => {
      protoFn.call(mockThis, {
        kind: 'fire',
        turretId: 'ridgebreaker',
        delivery: 'pierce_slug',
        heatRatio: 0.5,
      });
      protoFn.call(mockThis, { kind: 'mortar_detonate', radius: 60 });
      protoFn.call(mockThis, { kind: 'blade_phase', phase: 'return' });
      protoFn.call(mockThis, {
        kind: 'hit',
        damage: 90,
        isCrit: false,
        armorMitigated: false,
        piercedCount: 1,
        isBurn: false,
      });
    }).not.toThrow();

    expect(minimalMock.playTurretFire).toHaveBeenCalledWith('pierce_slug', false, 0.5);
    expect(minimalMock.playMortarDetonate).toHaveBeenCalledWith(60);
    expect(minimalMock.playBladeHoverOrReturn).toHaveBeenCalledWith('return');
    expect(minimalMock.playHit).toHaveBeenCalledWith({
      isCrit: false,
      armorMitigated: false,
      damage: 90,
      piercedCount: 1,
      impactTier: undefined,
    });
  });
});
