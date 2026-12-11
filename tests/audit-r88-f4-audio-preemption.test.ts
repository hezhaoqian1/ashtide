import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VOICES, ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioEndedHandler,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
} from '../src/audio/types.ts';

type ParamOpKind = 'set' | 'lin' | 'exp' | 'cancel' | 'cancelAndHold';

interface CapturedParamOp {
  readonly op: ParamOpKind;
  readonly value: number;
  readonly time: number;
}

class PreemptTestAudioParam implements AudioParamLike {
  value: number;
  readonly ops: CapturedParamOp[] = [];
  cancelAndHoldAtTime?: ((cancelTime: number) => void) | undefined;
  onCancelAndHold: ((cancelTime: number) => void) | null = null;
  onLinearRamp: ((value: number, endTime: number) => void) | null = null;

  constructor(initial: number, supportCancelAndHold = false) {
    this.value = initial;
    if (supportCancelAndHold) {
      this.cancelAndHoldAtTime = (cancelTime: number): void => {
        this.ops.push({ op: 'cancelAndHold', value: this.value, time: cancelTime });
        if (this.onCancelAndHold !== null) {
          this.onCancelAndHold(cancelTime);
        }
      };
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    this.value = value;
    this.ops.push({ op: 'set', value, time: startTime });
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.ops.push({ op: 'lin', value, time: endTime });
    if (this.onLinearRamp !== null) {
      this.onLinearRamp(value, endTime);
    }
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.ops.push({ op: 'exp', value, time: endTime });
  }

  cancelScheduledValues(cancelTime: number): void {
    this.ops.push({ op: 'cancel', value: Number.NaN, time: cancelTime });
  }
}

class PreemptTestAudioNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnectCount = 0;

  connect(destination: AudioNodeLike): AudioNodeLike {
    this.connections.push(destination);
    return destination;
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }
}

class PreemptTestGainNode extends PreemptTestAudioNode implements GainNodeLike {
  readonly gain: PreemptTestAudioParam;

  constructor(supportCancelAndHold = false) {
    super();
    this.gain = new PreemptTestAudioParam(1, supportCancelAndHold);
  }
}

class PreemptTestBiquadFilterNode extends PreemptTestAudioNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new PreemptTestAudioParam(350);
  readonly Q = new PreemptTestAudioParam(1);
}

class PreemptTestCompressorNode extends PreemptTestAudioNode implements DynamicsCompressorNodeLike {
  readonly threshold = new PreemptTestAudioParam(-24);
  readonly knee = new PreemptTestAudioParam(30);
  readonly ratio = new PreemptTestAudioParam(12);
  readonly attack = new PreemptTestAudioParam(0.003);
  readonly release = new PreemptTestAudioParam(0.25);
}

class PreemptTestAudioBuffer implements AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  private readonly data: Float32Array;

  constructor(length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }

  getChannelData(_channel: number): Float32Array {
    return this.data;
  }
}

interface StopCallRecord {
  readonly hasArg: boolean;
  readonly when: number | undefined;
}

interface TrackedSourceNode extends PreemptTestAudioNode {
  readonly startCalls: number;
  readonly stopCalls: number;
  readonly stopHistory: readonly StopCallRecord[];
  readonly startedAt: number | null;
  readonly stoppedAt: number | null;
  readonly assignedOnEnded: AudioEndedHandler | null;
  onended: AudioEndedHandler | null;
  onStop: ((hasArg: boolean, when: number | undefined) => void) | null;
  triggerEnded(): void;
}

class PreemptTestOscillatorNode
  extends PreemptTestAudioNode
  implements OscillatorNodeLike, TrackedSourceNode
{
  type: OscillatorType = 'sine';
  readonly frequency = new PreemptTestAudioParam(440);
  startCalls = 0;
  stopCalls = 0;
  readonly stopHistory: StopCallRecord[] = [];
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  assignedOnEnded: AudioEndedHandler | null = null;
  onStop: ((hasArg: boolean, when: number | undefined) => void) | null = null;
  private currentOnEnded: AudioEndedHandler | null = null;
  private endedFired = false;
  private readonly onHandlerAssigned: (handler: AudioEndedHandler) => void;

  constructor(onHandlerAssigned: (handler: AudioEndedHandler) => void) {
    super();
    this.onHandlerAssigned = onHandlerAssigned;
  }

  get onended(): AudioEndedHandler | null {
    return this.currentOnEnded;
  }

  set onended(handler: AudioEndedHandler | null) {
    this.currentOnEnded = handler;
    if (handler !== null) {
      this.assignedOnEnded = handler;
      this.onHandlerAssigned(handler);
    }
  }

  start(when = 0): void {
    this.startCalls += 1;
    this.startedAt = when;
  }

  stop(when?: number): void {
    const hasArg = arguments.length > 0 && when !== undefined;
    this.stopCalls += 1;
    this.stopHistory.push({ hasArg, when });
    if (when !== undefined) {
      this.stoppedAt = when;
    }
    if (this.onStop !== null) {
      this.onStop(hasArg, when);
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.currentOnEnded;
    if (handler !== null) {
      const invoke = handler as unknown as () => unknown;
      invoke();
    }
  }
}

class PreemptTestBufferSourceNode
  extends PreemptTestAudioNode
  implements AudioBufferSourceNodeLike, TrackedSourceNode
{
  buffer: AudioBufferLike | null = null;
  loop = false;
  startCalls = 0;
  stopCalls = 0;
  readonly stopHistory: StopCallRecord[] = [];
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  assignedOnEnded: AudioEndedHandler | null = null;
  onStop: ((hasArg: boolean, when: number | undefined) => void) | null = null;
  private currentOnEnded: AudioEndedHandler | null = null;
  private endedFired = false;
  private readonly onHandlerAssigned: (handler: AudioEndedHandler) => void;

  constructor(onHandlerAssigned: (handler: AudioEndedHandler) => void) {
    super();
    this.onHandlerAssigned = onHandlerAssigned;
  }

  get onended(): AudioEndedHandler | null {
    return this.currentOnEnded;
  }

  set onended(handler: AudioEndedHandler | null) {
    this.currentOnEnded = handler;
    if (handler !== null) {
      this.assignedOnEnded = handler;
      this.onHandlerAssigned(handler);
    }
  }

  start(when = 0): void {
    this.startCalls += 1;
    this.startedAt = when;
  }

  stop(when?: number): void {
    const hasArg = arguments.length > 0 && when !== undefined;
    this.stopCalls += 1;
    this.stopHistory.push({ hasArg, when });
    if (when !== undefined) {
      this.stoppedAt = when;
    }
    if (this.onStop !== null) {
      this.onStop(hasArg, when);
    }
  }

  triggerEnded(): void {
    if (this.endedFired) {
      return;
    }
    this.endedFired = true;
    const handler = this.currentOnEnded;
    if (handler !== null) {
      const invoke = handler as unknown as () => unknown;
      invoke();
    }
  }
}

class PreemptTestAudioContext implements AudioContextLike {
  state: AudioContextStateLike = 'running';
  currentTime = 1.0;
  readonly sampleRate = 44100;
  readonly destination = new PreemptTestAudioNode();
  readonly oscs: PreemptTestOscillatorNode[] = [];
  readonly bufs: PreemptTestBufferSourceNode[] = [];
  readonly gains: PreemptTestGainNode[] = [];
  readonly allSources: TrackedSourceNode[] = [];
  readonly allVoiceNodes: PreemptTestAudioNode[] = [];
  readonly assignedOnEndedHandlers: AudioEndedHandler[] = [];
  readonly supportCancelAndHold: boolean;
  onCreateOscillatorCallback: ((node: PreemptTestOscillatorNode) => void) | null = null;
  degenerateNextVoiceGain = false;

  constructor(options: { readonly supportCancelAndHold?: boolean } = {}) {
    this.supportCancelAndHold = options.supportCancelAndHold ?? false;
  }

  markGraphInitialized(): void {
    this.allVoiceNodes.length = 0;
  }

  triggerAllEnded(): void {
    for (let i = 0; i < this.allSources.length; i += 1) {
      this.allSources[i]?.triggerEnded();
    }
  }

  triggerEndedRange(startIdx: number, endIdx: number): void {
    for (let i = startIdx; i < endIdx; i += 1) {
      this.allSources[i]?.triggerEnded();
    }
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  private readonly recordHandler = (handler: AudioEndedHandler): void => {
    this.assignedOnEndedHandlers.push(handler);
  };

  createOscillator(): PreemptTestOscillatorNode {
    const node = new PreemptTestOscillatorNode(this.recordHandler);
    this.oscs.push(node);
    this.allSources.push(node);
    this.allVoiceNodes.push(node);
    if (this.onCreateOscillatorCallback !== null) {
      this.onCreateOscillatorCallback(node);
    }
    return node;
  }

  createGain(): GainNodeLike {
    const node = new PreemptTestGainNode(this.supportCancelAndHold);
    if (this.degenerateNextVoiceGain) {
      this.degenerateNextVoiceGain = false;
      const degraded = {
        ...node,
        connect: node.connect.bind(node),
        disconnect: node.disconnect.bind(node),
        gain: {
          value: 1,
          setValueAtTime: node.gain.setValueAtTime.bind(node.gain),
          linearRampToValueAtTime: node.gain.linearRampToValueAtTime.bind(node.gain),
          exponentialRampToValueAtTime: node.gain.exponentialRampToValueAtTime.bind(node.gain),
          cancelScheduledValues: node.gain.cancelScheduledValues.bind(node.gain),
        },
      };
      // Break linearRampToValueAtTime AFTER initial ADR scheduling via a counter so renderVoice succeeds
      // while fadeOutVoiceRecord triggers the degenerate-mock fallback cleanly.
      let linCalls = 0;
      degraded.gain.linearRampToValueAtTime = (v: number, t: number): void => {
        linCalls += 1;
        if (linCalls > 2) {
          throw new Error('simulated non-rampable gain during fade');
        }
        node.gain.linearRampToValueAtTime(v, t);
      };
      this.gains.push(node);
      this.allVoiceNodes.push(node);
      return degraded;
    }
    this.gains.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createBiquadFilter(): PreemptTestBiquadFilterNode {
    const node = new PreemptTestBiquadFilterNode();
    this.allVoiceNodes.push(node);
    return node;
  }

  createBuffer(_ch: number, length: number, sampleRate: number): PreemptTestAudioBuffer {
    return new PreemptTestAudioBuffer(length, sampleRate);
  }

  createBufferSource(): PreemptTestBufferSourceNode {
    const node = new PreemptTestBufferSourceNode(this.recordHandler);
    this.bufs.push(node);
    this.allSources.push(node);
    this.allVoiceNodes.push(node);
    return node;
  }

  createDynamicsCompressor(): PreemptTestCompressorNode {
    return new PreemptTestCompressorNode();
  }
}

function inspectPool(engine: ProceduralSoundEngine): readonly {
  readonly inUse: boolean;
  readonly released: boolean;
  readonly fadingOut?: boolean;
}[] {
  return Reflect.get(engine, 'voiceRecordPool') as readonly {
    readonly inUse: boolean;
    readonly released: boolean;
    readonly fadingOut?: boolean;
  }[];
}

function inspectFadingHandles(engine: ProceduralSoundEngine): readonly unknown[] {
  const raw = Reflect.get(engine, 'fadingVoiceHandles');
  return Array.isArray(raw) ? raw : [];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R88-F4 Click-Free Runtime Voice Preemption & Pre-Start Capacity Check', () => {
  it('1. fades out singleVoice retriggers over 5ms without immediate hard-stop/disconnect, drops activeVoices immediately, and reclaims deterministically at now+0.007 or via onended', () => {
    // Part A: Standard AudioParamLike (cancelScheduledValues + setValueAtTime + linearRampToValueAtTime) + pruneExpiredVoices reclamation
    const ctx = new PreemptTestAudioContext({ supportCancelAndHold: false });
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: MAX_VOICES,
      seed: 0x88f401,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    // Verify bumped VOICE_POOL_SPARE_SLOTS = 6 headroom (16 + 6 = 22)
    expect(inspectPool(engine).length).toBe(MAX_VOICES + 6);

    ctx.currentTime = 2.0;
    const voice1SrcStart = ctx.allSources.length;
    const voice1GainStart = ctx.gains.length;
    expect(engine.playBossSpawn('tidebringer-ironspine')).toBe(true);
    const voice1SrcEnd = ctx.allSources.length;
    const voice1GainEnd = ctx.gains.length;
    expect(voice1SrcEnd - voice1SrcStart).toBeGreaterThanOrEqual(2);
    expect(voice1GainEnd - voice1GainStart).toBeGreaterThanOrEqual(2);
    expect(engine.getTelemetry().activeVoices).toBe(1);

    // Simulate non-zero instantaneous gain during active playback before preemption
    for (let g = voice1GainStart; g < voice1GainEnd; g += 1) {
      ctx.gains[g]!.gain.value = 0.28;
    }

    // Retrigger singleVoice boss_spawn at t = 2.100s
    const preemptTime = 2.1;
    ctx.currentTime = preemptTime;
    const voice2SrcStart = ctx.allSources.length;
    expect(engine.playBossSpawn('tidebringer-ironspine')).toBe(true);
    const voice2SrcEnd = ctx.allSources.length;

    // Logical activeVoices stays strictly 1 immediately, while preempted voice sits in fadingVoiceHandles
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(inspectFadingHandles(engine).length).toBe(1);

    // Every GainNode of Voice 1 received a 5ms click-free linear fade-out to 0
    for (let g = voice1GainStart; g < voice1GainEnd; g += 1) {
      const gainNode = ctx.gains[g]!;
      expect(gainNode.disconnectCount).toBe(0); // Still connected while 5ms fade executes!
      const ops = gainNode.gain.ops;
      const last = ops[ops.length - 1]!;
      const anchor = ops[ops.length - 2]!;
      const cancel = ops[ops.length - 3]!;
      expect(cancel.op).toBe('cancel');
      expect(cancel.time).toBeCloseTo(preemptTime, 6);
      expect(anchor.op).toBe('set');
      expect(anchor.time).toBeCloseTo(preemptTime, 6);
      expect(anchor.value).toBeCloseTo(0.28, 6);
      expect(last.op).toBe('lin');
      expect(last.value).toBe(0);
      expect(last.time).toBeCloseTo(preemptTime + 0.005, 6);
    }

    // Every source of Voice 1 received scheduled stop(now + 0.006), NOT immediate parameterless stop() or disconnect()
    for (let s = voice1SrcStart; s < voice1SrcEnd; s += 1) {
      const src = ctx.allSources[s]!;
      expect(src.disconnectCount).toBe(0);
      expect(src.onended).not.toBeNull();
      expect(src.stopCalls).toBe(2); // initial scheduled stop + preemption fade stop
      const fadeStop = src.stopHistory[1]!;
      expect(fadeStop.hasArg).toBe(true);
      expect(fadeStop.when).toBeCloseTo(preemptTime + 0.006, 6);
    }

    // Still mid-fade at now + 0.004s -> NOT prematurely reclaimed
    ctx.currentTime = preemptTime + 0.004;
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(inspectFadingHandles(engine).length).toBe(1);
    for (let s = voice1SrcStart; s < voice1SrcEnd; s += 1) {
      expect(ctx.allSources[s]!.disconnectCount).toBe(0);
    }

    // At now + 0.007s (without firing onended!), pruneExpiredVoices deterministically reclaims the fading record
    ctx.currentTime = preemptTime + 0.007;
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(inspectFadingHandles(engine).length).toBe(0);
    for (let s = voice1SrcStart; s < voice1SrcEnd; s += 1) {
      expect(ctx.allSources[s]!.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(ctx.allSources[s]!.onended).toBeNull();
    }
    for (let g = voice1GainStart; g < voice1GainEnd; g += 1) {
      expect(ctx.gains[g]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    // Complete Voice 2 via onended -> full pool clean
    ctx.triggerEndedRange(voice2SrcStart, voice2SrcEnd);
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engine, 'freeVoiceCount')).toBe(MAX_VOICES + 6);
    engine.dispose();

    // Part B: Modern AudioParam WITH cancelAndHoldAtTime + reclamation via onended at now + 0.006s
    const ctxHold = new PreemptTestAudioContext({ supportCancelAndHold: true });
    const engineHold = new ProceduralSoundEngine({
      contextFactory: () => ctxHold,
      maxVoices: 4,
      seed: 0x88f402,
    });
    engineHold.unlock();
    ctxHold.markGraphInitialized();

    ctxHold.currentTime = 3.0;
    const hSrcStart = ctxHold.allSources.length;
    const hGainStart = ctxHold.gains.length;
    expect(engineHold.playTideChime()).toBe(true);
    const hSrcEnd = ctxHold.allSources.length;
    const hGainEnd = ctxHold.gains.length;

    ctxHold.currentTime = 3.05;
    expect(engineHold.playTideChime()).toBe(true);
    expect(engineHold.getTelemetry().activeVoices).toBe(1);
    expect(inspectFadingHandles(engineHold).length).toBe(1);

    for (let g = hGainStart; g < hGainEnd; g += 1) {
      const ops = ctxHold.gains[g]!.gain.ops;
      const last = ops[ops.length - 1]!;
      const hold = ops[ops.length - 2]!;
      expect(hold.op).toBe('cancelAndHold');
      expect(hold.time).toBeCloseTo(3.05, 6);
      expect(last.op).toBe('lin');
      expect(last.value).toBe(0);
      expect(last.time).toBeCloseTo(3.055, 6);
    }

    // Fire Voice 1's onended callbacks (as WebAudio does at now + 0.006) -> cleanly reclaimed before expiry!
    ctxHold.triggerEndedRange(hSrcStart, hSrcEnd);
    expect(inspectFadingHandles(engineHold).length).toBe(0);
    expect(engineHold.getTelemetry().activeVoices).toBe(1);
    for (let s = hSrcStart; s < hSrcEnd; s += 1) {
      expect(ctxHold.allSources[s]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    for (let g = hGainStart; g < hGainEnd; g += 1) {
      expect(ctxHold.gains[g]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    engineHold.dispose();

    // Part C: Degenerate mock GainNode falls back safely to hard release without throwing or leaking slots
    const ctxDeg = new PreemptTestAudioContext();
    const engineDeg = new ProceduralSoundEngine({
      contextFactory: () => ctxDeg,
      maxVoices: 1,
      seed: 0x88f403,
    });
    engineDeg.unlock();
    ctxDeg.markGraphInitialized();
    ctxDeg.currentTime = 4.0;
    ctxDeg.degenerateNextVoiceGain = true;
    const degSrcStart = ctxDeg.allSources.length;
    expect(engineDeg.playOverheat(false)).toBe(true);
    const degSrc = ctxDeg.allSources[degSrcStart]!;

    ctxDeg.currentTime = 4.01;
    expect(engineDeg.playBossSpawn()).toBe(true);
    expect(engineDeg.getTelemetry().activeVoices).toBe(1);
    expect(inspectFadingHandles(engineDeg).length).toBe(0);
    expect(degSrc.disconnectCount).toBeGreaterThanOrEqual(1);
    engineDeg.dispose();
  });

  it('2. steals lower-priority voices at maxVoices=16 via 5ms fade-out, survives >6 rapid steals within 5ms by reclaiming oldest fading voice with 0 drops, and maintains zero GC', () => {
    const ctx = new PreemptTestAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: MAX_VOICES,
      seed: 0x88f410,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    const pool = inspectPool(engine);
    expect(pool.length).toBe(MAX_VOICES + 6);

    // Warm up every (poolSlot, epoch) onended handler pair first so steady-state zero-GC checks are strict
    const warmupCycles = pool.length * 4 + 4;
    for (let i = 0; i < warmupCycles; i += 1) {
      ctx.currentTime = 1.0 + i * 0.25;
      const s0 = ctx.allSources.length;
      expect(engine.playOverheatBlast()).toBe(true);
      ctx.triggerEndedRange(s0, ctx.allSources.length);
    }
    const seenHandlers = new Set<AudioEndedHandler>(ctx.assignedOnEndedHandlers);

    // Saturate all 16 active voice slots with P1 combat voices (3 staggered batches, all 16 simultaneously live)
    const victimRanges: Array<{
      readonly srcStart: number;
      readonly srcEnd: number;
      readonly gainStart: number;
      readonly gainEnd: number;
    }> = [];
    const recordVictim = (invoke: () => boolean): void => {
      const srcStart = ctx.allSources.length;
      const gainStart = ctx.gains.length;
      expect(invoke()).toBe(true);
      victimRanges.push({
        srcStart,
        srcEnd: ctx.allSources.length,
        gainStart,
        gainEnd: ctx.gains.length,
      });
    };

    ctx.currentTime = 50.0;
    recordVictim(() => engine.playFire('ridgebreaker')); // #1 (dur 0.22s)
    recordVictim(() => engine.playFire('mawbore')); // #2 (dur 0.165s)
    recordVictim(() => engine.playFire('tidereel')); // #3 (dur 0.18s)

    ctx.currentTime = 50.082; // clears all 60-80ms weapon throttles
    recordVictim(() => engine.playFire('ridgebreaker')); // #4
    recordVictim(() => engine.playFire('tidereel')); // #5
    recordVictim(() => engine.playFire('mawbore')); // #6
    recordVictim(() => engine.playFire('ashlance')); // #7
    recordVictim(() => engine.playFire('cinderlob')); // #8
    recordVictim(() => engine.playHit({ isCrit: false, armorMitigated: true })); // #9

    ctx.currentTime = 50.164; // all 9 prior voices still live (earliest exp >= 50.190s)
    recordVictim(() => engine.playFire('ridgebreaker')); // #10
    recordVictim(() => engine.playFire('tidereel')); // #11
    recordVictim(() => engine.playFire('mawbore')); // #12
    recordVictim(() => engine.playFire('ashlance')); // #13
    recordVictim(() => engine.playFire('cinderlob')); // #14
    recordVictim(() => engine.playHit({ isCrit: false, armorMitigated: true })); // #15
    recordVictim(() => engine.playHit({ isCrit: false, armorMitigated: false })); // #16
    expect(victimRanges.length).toBe(MAX_VOICES);
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);

    const steadyHandlerStart = ctx.assignedOnEndedHandlers.length;
    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    // Trigger 10 rapid Priority-3 steals (playOverheatBlast has throttle=0, priority=3, no singleVoice)
    // ALL within 2ms (< 5ms fade window!) — exceeding the 6 spare slots!
    const stealStartSec = ctx.currentTime + 0.0005;
    for (let stealIdx = 0; stealIdx < 10; stealIdx += 1) {
      ctx.currentTime = stealStartSec + stealIdx * 0.0002; // total span 1.8ms < 5ms!
      const ok = engine.playOverheatBlast();
      expect(ok, `high-priority steal #${stealIdx + 1} must never drop`).toBe(true);
      expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);
      expect(inspectFadingHandles(engine).length).toBeLessThanOrEqual(6);
    }

    // First 6 steals stayed in fadingVoiceHandles until steals #7..#10 force-reclaimed the 4 oldest fading voices;
    // the 6 newest fading voices are STILL fading cleanly (disconnected=0), while >= 4 oldest were reclaimed (disconnected>=1)!
    expect(inspectFadingHandles(engine).length).toBe(6);

    let fadedNotYetDisconnected = 0;
    let forceReclaimedCount = 0;
    for (let v = 0; v < victimRanges.length; v += 1) {
      const range = victimRanges[v]!;
      const firstGain = ctx.gains[range.gainStart]!;
      const hasFadeCancel = firstGain.gain.ops.some((op) => op.op === 'cancel');
      if (!hasFadeCancel) {
        continue;
      }
      const lastOp = firstGain.gain.ops[firstGain.gain.ops.length - 1]!;
      expect(lastOp.op).toBe('lin');
      expect(lastOp.value).toBe(0);
      if (firstGain.disconnectCount === 0) {
        fadedNotYetDisconnected += 1;
      } else {
        forceReclaimedCount += 1;
      }
    }
    expect(fadedNotYetDisconnected).toBe(6);
    expect(forceReclaimedCount).toBe(4);

    // Zero GC allocations during rapid preemption storm
    expect(setIterSpy).not.toHaveBeenCalled();
    expect(mapSpy).not.toHaveBeenCalled();
    expect(filterSpy).not.toHaveBeenCalled();
    expect(sliceSpy).not.toHaveBeenCalled();
    expect(sortSpy).not.toHaveBeenCalled();
    for (let i = steadyHandlerStart; i < ctx.assignedOnEndedHandlers.length; i += 1) {
      expect(seenHandlers.has(ctx.assignedOnEndedHandlers[i]!)).toBe(true);
    }

    // Advance +8ms past all fades -> all 6 remaining fading voices reclaimed cleanly!
    ctx.currentTime += 0.008;
    expect(engine.getTelemetry().activeVoices).toBe(MAX_VOICES);
    expect(inspectFadingHandles(engine).length).toBe(0);
    expect(Reflect.get(engine, 'freeVoiceCount')).toBe(6);

    ctx.triggerAllEnded();
    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(Reflect.get(engine, 'freeVoiceCount')).toBe(MAX_VOICES + 6);
    engine.dispose();
  });

  it('3. rejects overflow voices BEFORE calling src.start() with ZERO start() calls when capacity is full without a valid preempt candidate', () => {
    // Part A: Re-entrant capacity fill during createOscillator -> outer voice reaches commitVoice at capacity with preemptCandidate = null
    const ctx = new PreemptTestAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 1,
      seed: 0x88f420,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    let outerOscStartIdx = -1;
    let outerOscEndIdx = -1;
    let reentered = false;
    let innerPlayed = false;
    let innerSrcStart = -1;
    let innerSrcEnd = -1;

    ctx.onCreateOscillatorCallback = () => {
      if (reentered) {
        return;
      }
      reentered = true;
      innerSrcStart = ctx.allSources.length;
      ctx.currentTime = 1.01;
      innerPlayed = engine.playKill(false); // fills the sole active slot!
      innerSrcEnd = ctx.allSources.length;
    };

    ctx.currentTime = 1.0;
    outerOscStartIdx = ctx.allSources.length;
    const outerPlayed = engine.playHit({
      isCrit: false,
      armorMitigated: false,
      hardness: 0.4,
      piercedCount: 0,
    });
    outerOscEndIdx = ctx.allSources.length;
    ctx.onCreateOscillatorCallback = null;

    expect(reentered).toBe(true);
    expect(innerPlayed).toBe(true);
    expect(outerPlayed).toBe(false);
    expect(engine.getTelemetry().activeVoices).toBe(1);
    expect(engine.getTelemetry().throttledCount).toBe(1);

    // Every source belonging to the rejected outer voice MUST have 0 start() calls, 0 stop() calls, and >= 1 disconnect()!
    let outerSourceCount = 0;
    for (let i = outerOscStartIdx; i < outerOscEndIdx; i += 1) {
      if (i >= innerSrcStart && i < innerSrcEnd) {
        continue;
      }
      outerSourceCount += 1;
      const src = ctx.allSources[i]!;
      expect(src.startCalls).toBe(0);
      expect(src.stopCalls).toBe(0);
      expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    expect(outerSourceCount).toBeGreaterThanOrEqual(2);

    // Inner voice remained completely untouched and active
    for (let i = innerSrcStart; i < innerSrcEnd; i += 1) {
      expect(ctx.allSources[i]!.startCalls).toBe(1);
      expect(ctx.allSources[i]!.disconnectCount).toBe(0);
    }
    engine.dispose();

    // Part B: Re-entrant preemption invalidation during createOscillator (outer's P1 victim was already preempted by inner P3!)
    const ctxInv = new PreemptTestAudioContext();
    const engineInv = new ProceduralSoundEngine({
      contextFactory: () => ctxInv,
      maxVoices: 1,
      seed: 0x88f421,
    });
    engineInv.unlock();
    ctxInv.markGraphInitialized();

    ctxInv.currentTime = 2.0;
    expect(engineInv.playFire('ridgebreaker')).toBe(true); // P1 fills sole slot

    let invFired = false;
    let invInnerStart = -1;
    let invInnerEnd = -1;
    ctxInv.onCreateOscillatorCallback = () => {
      if (invFired) {
        return;
      }
      invFired = true;
      invInnerStart = ctxInv.allSources.length;
      ctxInv.currentTime = 2.02;
      expect(engineInv.playOverheat(true)).toBe(true); // P3 steals P1 victim!
      invInnerEnd = ctxInv.allSources.length;
    };

    ctxInv.currentTime = 2.01;
    const invOuterStart = ctxInv.allSources.length;
    const p2Played = engineInv.playKill(false); // prepared with P1 victim, now invalidated by P3!
    const invOuterEnd = ctxInv.allSources.length;
    ctxInv.onCreateOscillatorCallback = null;

    expect(invFired).toBe(true);
    expect(p2Played).toBe(false);
    expect(engineInv.getTelemetry().activeVoices).toBe(1);
    expect(engineInv.getTelemetry().throttledCount).toBe(1);

    let invOuterCount = 0;
    for (let i = invOuterStart; i < invOuterEnd; i += 1) {
      if (i >= invInnerStart && i < invInnerEnd) {
        continue;
      }
      invOuterCount += 1;
      expect(ctxInv.allSources[i]!.startCalls).toBe(0);
      expect(ctxInv.allSources[i]!.stopCalls).toBe(0);
      expect(ctxInv.allSources[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }
    expect(invOuterCount).toBeGreaterThanOrEqual(2);
    engineInv.dispose();
  });

  it('4. synchronously hard-stops and disconnects ALL active AND fading-out voices on dispose() with zero leaked nodes and source-level hygiene', () => {
    const ctx = new PreemptTestAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx,
      maxVoices: 2,
      seed: 0x88f430,
    });
    engine.unlock();
    ctx.markGraphInitialized();

    // Create 2 active voices, then preempt BOTH via singleVoice + priority steal so 2 voices are actively fading out
    ctx.currentTime = 5.0;
    const faded1Start = ctx.allSources.length;
    expect(engine.playFire('ridgebreaker')).toBe(true); // P1
    const faded1End = ctx.allSources.length;

    const faded2Start = ctx.allSources.length;
    expect(engine.playBossSpawn()).toBe(true); // P4 singleVoice
    const faded2End = ctx.allSources.length;

    ctx.currentTime = 5.01;
    expect(engine.playOverheat(true)).toBe(true); // P3 steals P1 -> faded1 enters fadingVoiceHandles
    expect(engine.playBossSpawn()).toBe(true); // P4 singleVoice replaces faded2 -> faded2 enters fadingVoiceHandles

    expect(engine.getTelemetry().activeVoices).toBe(2);
    expect(inspectFadingHandles(engine).length).toBe(2);

    // Confirm fading voices are mid-fade (still connected) BEFORE dispose()
    for (let i = faded1Start; i < faded1End; i += 1) {
      expect(ctx.allSources[i]!.disconnectCount).toBe(0);
    }
    for (let i = faded2Start; i < faded2End; i += 1) {
      expect(ctx.allSources[i]!.disconnectCount).toBe(0);
    }

    // dispose() BEFORE 5ms fade finishes MUST synchronously hard-stop & disconnect EVERY active AND fading node!
    engine.dispose();

    expect(engine.getTelemetry().activeVoices).toBe(0);
    expect(inspectFadingHandles(engine).length).toBe(0);
    for (let i = 0; i < ctx.allSources.length; i += 1) {
      const src = ctx.allSources[i]!;
      expect(src.onended).toBeNull();
      expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
      // Every source had at least one parameterless hard stop() from dispose()
      expect(src.stopHistory.some((call) => !call.hasArg)).toBe(true);
    }
    for (let i = 0; i < ctx.allVoiceNodes.length; i += 1) {
      expect(ctx.allVoiceNodes[i]!.disconnectCount).toBeGreaterThanOrEqual(1);
    }

    const pool = inspectPool(engine);
    expect(Reflect.get(engine, 'freeVoiceCount')).toBe(pool.length);
    for (let i = 0; i < pool.length; i += 1) {
      expect(pool[i]!.inUse).toBe(false);
      expect(pool[i]!.released).toBe(true);
      expect(pool[i]!.fadingOut).toBe(false);
    }

    // Source hygiene check: bumped spare slots + click-free fadeOutVoiceRecord present
    const source = readFileSync(resolve(process.cwd(), 'src/audio/soundEngine.ts'), 'utf8');
    expect(source).toContain('const VOICE_POOL_SPARE_SLOTS = 6;');
    expect(source).toContain('private fadeOutVoiceRecord(');
    expect(source).not.toMatch(/\bany\b|@ts-ignore|eslint-disable|console\.log|Math\.random/);
  });

  it('5. hard-stops delayed unstarted staggered sources when pruneExpiredVoices reclaims an expired fading voice past fadeStart+0.007', () => {
    // Case A: playMortarDetonate (P2, staggered layers at +75ms and +170ms) preempted at +10ms by P3 playOverheatBlast
    const ctxMortar = new PreemptTestAudioContext();
    const engineMortar = new ProceduralSoundEngine({
      contextFactory: () => ctxMortar,
      maxVoices: 1,
      seed: 0x88f440,
    });
    engineMortar.unlock();
    ctxMortar.markGraphInitialized();

    const mortarStartSec = 10.0;
    ctxMortar.currentTime = mortarStartSec;
    const mortarSrcStart = ctxMortar.allSources.length;
    expect(engineMortar.playMortarDetonate(1.0)).toBe(true);
    const mortarSrcEnd = ctxMortar.allSources.length;

    const mortarPreemptSec = mortarStartSec + 0.01;
    const mortarFadeStopAt = mortarPreemptSec + 0.006;
    const mortarDelayedSources = ctxMortar.allSources
      .slice(mortarSrcStart, mortarSrcEnd)
      .filter((src) => src.startedAt !== null && src.startedAt > mortarFadeStopAt);
    expect(mortarDelayedSources.length).toBeGreaterThanOrEqual(2); // +75ms and +170ms layers

    ctxMortar.currentTime = mortarPreemptSec;
    expect(engineMortar.playOverheatBlast()).toBe(true);
    expect(inspectFadingHandles(engineMortar).length).toBe(1);

    // Mid-fade: delayed sources only have scheduled stops (no premature hard-stop or disconnect yet)
    for (let i = 0; i < mortarDelayedSources.length; i += 1) {
      const src = mortarDelayedSources[i]!;
      expect(src.disconnectCount).toBe(0);
      expect(src.stopHistory.some((call) => !call.hasArg)).toBe(false);
    }

    // Advance past fadeStart + 0.007 (gains already ramped to 0 at +0.005) -> pruneExpiredVoices MUST hard-stop delayed sources!
    ctxMortar.currentTime = mortarPreemptSec + 0.007;
    expect(engineMortar.getTelemetry().activeVoices).toBe(1);
    expect(inspectFadingHandles(engineMortar).length).toBe(0);

    for (let i = 0; i < mortarDelayedSources.length; i += 1) {
      const src = mortarDelayedSources[i]!;
      expect(src.onended).toBeNull();
      expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(src.stopCalls).toBe(3); // initial stop(end) + fade stop(start+0.001) + hard stop() on expiry
      expect(src.stopHistory[src.stopHistory.length - 1]!.hasArg).toBe(false);
    }
    engineMortar.dispose();

    // Case B: playBossClimaxDeath (P4 singleVoice, staggered layers up to +615ms) preempted at +185ms
    const ctxBoss = new PreemptTestAudioContext();
    const engineBoss = new ProceduralSoundEngine({
      contextFactory: () => ctxBoss,
      maxVoices: 2,
      seed: 0x88f441,
    });
    engineBoss.unlock();
    ctxBoss.markGraphInitialized();

    const bossStartSec = 15.0;
    ctxBoss.currentTime = bossStartSec;
    const bossSrcStart = ctxBoss.allSources.length;
    expect(engineBoss.playBossClimaxDeath()).toBe(true);
    const bossSrcEnd = ctxBoss.allSources.length;

    const bossPreemptSec = bossStartSec + 0.185; // clears BOSS_DEATH_THROTTLE_MS (180ms) while +245ms..+615ms layers are still unstarted
    const bossFadeStopAt = bossPreemptSec + 0.006;
    const bossDelayedSources = ctxBoss.allSources
      .slice(bossSrcStart, bossSrcEnd)
      .filter((src) => src.startedAt !== null && src.startedAt > bossFadeStopAt);
    expect(bossDelayedSources.length).toBeGreaterThanOrEqual(6);

    ctxBoss.currentTime = bossPreemptSec;
    expect(engineBoss.playBossClimaxDeath()).toBe(true);
    expect(inspectFadingHandles(engineBoss).length).toBe(1);

    ctxBoss.currentTime = bossPreemptSec + 0.007;
    expect(engineBoss.getTelemetry().activeVoices).toBe(1);
    expect(inspectFadingHandles(engineBoss).length).toBe(0);

    for (let i = 0; i < bossDelayedSources.length; i += 1) {
      const src = bossDelayedSources[i]!;
      expect(src.onended).toBeNull();
      expect(src.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(src.stopHistory[src.stopHistory.length - 1]!.hasArg).toBe(false);
    }
    engineBoss.dispose();
  });

  it('6. guards fadeOutVoiceRecord against re-entrant preemption inside rampGainNodeToZero so fadingVoiceHandles has no duplicate and reused slots never get prematurely killed', () => {
    const runScenario = (supportCancelAndHold: boolean, seed: number): void => {
      const ctx = new PreemptTestAudioContext({ supportCancelAndHold });
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 2,
        seed,
      });
      engine.unlock();
      ctx.markGraphInitialized();

      const pool = inspectPool(engine);
      expect(pool.length).toBe(8); // maxVoices (2) + spare (6)

      // Voice A acquires pool[0]
      ctx.currentTime = 20.0;
      const voiceASrcStart = ctx.allSources.length;
      const voiceAGainStart = ctx.gains.length;
      expect(engine.playBossSpawn('tidebringer-ironspine')).toBe(true);
      const voiceASrcEnd = ctx.allSources.length;
      const voiceAFirstGain = ctx.gains[voiceAGainStart]!;
      const recordA = pool[0]!;

      // Inject re-entrant singleVoice preemption inside rampGainNodeToZero (cancelAndHoldAtTime or linearRampToValueAtTime)
      let reentered = false;
      let innerResult = false;
      const triggerReentrantPreempt = (): void => {
        if (reentered) {
          return;
        }
        reentered = true;
        innerResult = engine.playBossSpawn('tidebringer-ironspine');
      };

      if (supportCancelAndHold) {
        voiceAFirstGain.gain.onCancelAndHold = () => {
          triggerReentrantPreempt();
        };
      } else {
        voiceAFirstGain.gain.onLinearRamp = (value) => {
          if (value === 0) {
            triggerReentrantPreempt();
          }
        };
      }

      // Outer preemption (Voice B) triggers fadeOutVoiceRecord(recordA), which re-entrantly runs Voice C -> fadeOutVoiceRecord(recordA)
      ctx.currentTime = 20.05;
      const outerResult = engine.playBossSpawn('tidebringer-ironspine');
      voiceAFirstGain.gain.onCancelAndHold = null;
      voiceAFirstGain.gain.onLinearRamp = null;

      expect(reentered).toBe(true);
      expect(innerResult).toBe(true);
      expect(outerResult).toBe(true);

      // fadingVoiceHandles MUST contain recordA AT MOST ONCE (zero duplicate!)
      const fadingAfterPreempt = inspectFadingHandles(engine);
      expect(fadingAfterPreempt.length).toBe(1);
      expect(fadingAfterPreempt[0]).toBe(recordA);

      // Reclaim Voice A via onended + clear remaining active voices -> fadingVoiceHandles MUST be completely empty!
      ctx.triggerEndedRange(voiceASrcStart, voiceASrcEnd);
      expect(inspectFadingHandles(engine).length).toBe(0);
      ctx.triggerAllEnded();
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(inspectFadingHandles(engine).length).toBe(0);

      // Advance freeVoiceQueue FIFO until pool[0] (recordA) is at the head, then reuse it for a live P4 Voice D
      for (let i = 0; i < 5; i += 1) {
        ctx.currentTime = 21.0 + i * 0.1;
        const s0 = ctx.allSources.length;
        expect(engine.playOverheat(false)).toBe(true);
        ctx.triggerEndedRange(s0, ctx.allSources.length);
      }

      ctx.currentTime = 22.0;
      const voiceDSrcStart = ctx.allSources.length;
      expect(engine.playBossSpawn('tidebringer-ironspine')).toBe(true); // reuses pool[0] (recordA), expiresAtSec ~ 23.695
      const voiceDSrcEnd = ctx.allSources.length;
      const activeHandles = Reflect.get(engine, 'activeVoiceHandles') as readonly unknown[];
      expect(activeHandles).toContain(recordA);

      // 5ms before Voice D expires, hammer the OTHER active slot with 8 rapid P3 singleVoice retriggers within 1.5ms
      // so freeVoiceCount hits 0 while every new fading voice has expiresAtSec (~23.697) > Voice D's expiresAtSec (23.695).
      // A stale duplicate of recordA in fadingVoiceHandles would be chosen as oldest and prematurely kill live P4 Voice D!
      const stormStartSec = 23.69;
      for (let k = 0; k < 8; k += 1) {
        ctx.currentTime = stormStartSec + k * 0.0002;
        expect(engine.playOverheat(true)).toBe(true);
      }

      expect(engine.getTelemetry().activeVoices).toBe(2);
      for (let s = voiceDSrcStart; s < voiceDSrcEnd; s += 1) {
        expect(ctx.allSources[s]!.disconnectCount).toBe(0);
        expect(ctx.allSources[s]!.onended).not.toBeNull();
      }

      engine.dispose();
    };

    runScenario(true, 0x88f450);
    runScenario(false, 0x88f451);
  });

  it('7. never increments throttledCount when re-entrant dispose() fires during acquireVoiceRecord fading-voice reclamation across renderVoice, playBossWarningHorn, and playBossSpawn', () => {
    const runDisposeCallerScenario = (
      label: string,
      invokeTarget: (engine: ProceduralSoundEngine) => boolean,
      seed: number,
    ): void => {
      const ctx = new PreemptTestAudioContext();
      const engine = new ProceduralSoundEngine({
        contextFactory: () => ctx,
        maxVoices: 1,
        seed,
      });
      engine.unlock();
      ctx.markGraphInitialized();

      // Saturate all 7 pooled slots (1 active + 6 fading) within 1.2ms (< 5ms fade window) with P3 singleVoice overheat
      ctx.currentTime = 30.0;
      const oldestFadingSrcIdx = ctx.allSources.length;
      expect(engine.playOverheat(true)).toBe(true);
      const oldestFadingSrc = ctx.allSources[oldestFadingSrcIdx]!;

      for (let i = 1; i <= 6; i += 1) {
        ctx.currentTime = 30.0 + i * 0.0002;
        expect(engine.playOverheat(true)).toBe(true);
      }

      expect(engine.getTelemetry().activeVoices).toBe(1);
      expect(engine.getTelemetry().throttledCount).toBe(0);
      expect(inspectFadingHandles(engine).length).toBe(6);
      expect(Reflect.get(engine, 'freeVoiceCount')).toBe(0);

      // Trigger re-entrant dispose() when acquireVoiceRecord() force-reclaims the oldest fading voice via safeStop(src)
      let disposeFired = false;
      oldestFadingSrc.onStop = (hasArg) => {
        if (!hasArg && !disposeFired) {
          disposeFired = true;
          engine.dispose();
        }
      };

      ctx.currentTime = 30.0014;
      const result = invokeTarget(engine);

      expect(disposeFired, `${label}: re-entrant dispose hook must fire`).toBe(true);
      expect(result, `${label}: call aborted by re-entrant dispose must return false`).toBe(false);
      expect(
        engine.getTelemetry().throttledCount,
        `${label}: throttledCount must remain 0 after re-entrant dispose()`,
      ).toBe(0);
      expect(engine.getTelemetry().activeVoices).toBe(0);
      expect(inspectFadingHandles(engine).length).toBe(0);
    };

    runDisposeCallerScenario('renderVoice', (engine) => engine.playOverheat(true), 0x88f460);
    runDisposeCallerScenario(
      'playBossWarningHorn',
      (engine) => engine.playBossWarningHorn('tidebringer-ironspine'),
      0x88f461,
    );
    runDisposeCallerScenario(
      'playBossSpawn',
      (engine) => engine.playBossSpawn('tidebringer-ironspine'),
      0x88f462,
    );
  });
});
