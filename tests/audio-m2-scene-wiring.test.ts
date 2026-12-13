import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ProceduralSoundEngine,
  type ArmoryAudioAction,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioContextStateLike,
  type AudioEndedHandler,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type CardAudioRarity,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type PlayCardDealOptions,
  type PlayUpgradeSelectOptions,
  type RunEndAudioOutcome,
} from '../src/audio/index.ts';
import { FIELD_TUNINGS } from '../src/data/tunings.ts';
import { ARMORY_PREVIEW_BTN } from '../src/game/armoryShowcaseRenderer.ts';
import {
  ARMORY_FUTURE_VERSION_READONLY_NOTICE,
  SETTLEMENT_ROLL_DURATION_MS,
} from '../src/game/settlementFlow.ts';
import { SHOWCASE_CLOSE_BTN } from '../src/game/turretShowcase.ts';
import {
  META_GATED_CARD_IDS,
  META_SAVE_BACKUP_KEY,
  META_SAVE_KEY,
  computeMetaChecksum,
  createDefaultMetaSaveData,
  migrateAndSanitizeMetaSave,
  saveMetaSave,
  type MetaBonusCatalogEntry,
  type MetaCardCatalogEntry,
} from '../src/meta/index.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  EXPANSION_IMPLEMENTED_CARDS,
  IMPLEMENTED_UPGRADE_CARDS,
  type SimEvent,
  type SimState,
  type UpgradeChoiceView,
} from '../src/sim/index.ts';

// ---- Headless Phaser mock supporting keyboard, pointer, scale resize & scene lifecycle ----
const { MockSceneBase } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();
    private readonly onceWrappers = new Map<string, Map<Listener, Set<Listener>>>();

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
        const byOriginal = this.onceWrappers.get(event);
        const wrappers = byOriginal?.get(fn);
        if (wrappers) {
          wrappers.delete(wrapped);
          if (wrappers.size === 0) {
            byOriginal!.delete(fn);
          }
        }
        fn(...args);
      };
      let byOriginal = this.onceWrappers.get(event);
      if (!byOriginal) {
        byOriginal = new Map();
        this.onceWrappers.set(event, byOriginal);
      }
      let wrappers = byOriginal.get(fn);
      if (!wrappers) {
        wrappers = new Set();
        byOriginal.set(fn, wrappers);
      }
      wrappers.add(wrapped);
      return this.on(event, wrapped);
    }

    public off(event: string, fn: Listener): this {
      const set = this.map.get(event);
      if (set) {
        set.delete(fn);
      }
      const byOriginal = this.onceWrappers.get(event);
      const wrappers = byOriginal?.get(fn);
      if (wrappers) {
        for (const wrapped of wrappers) {
          set?.delete(wrapped);
        }
        byOriginal!.delete(fn);
      }
      return this;
    }

    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }

    public listenerCount(event: string): number {
      return this.map.get(event)?.size ?? 0;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      return this;
    }
    public fillStyle(): this {
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(): this {
      return this;
    }
    public fillTriangle(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
      return this;
    }
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public arc(): this {
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(): this {
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(): this {
      return this;
    }
    public lineTo(): this {
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public strokePath(): this {
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubText {
    public text: string;
    public visible = true;
    public alpha = 1;
    public x: number;
    public y: number;
    public height = 18;
    public style: { color?: string } = {};

    public constructor(x: number, y: number, text: string) {
      this.x = x;
      this.y = y;
      this.text = text;
    }

    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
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

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), { width: 540, height: 960 });
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly keyCaptureFlags = new Map<number, boolean>();
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: {
        addKey: (code: number, enableCapture = true): StubKey => {
          this.keyCaptureFlags.set(code, enableCapture);
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: (): void => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    });
    public readonly cameras = {
      main: {
        setBackgroundColor: (): void => {},
        setScroll: (): void => {},
        setViewport: (): void => {},
        setZoom: (): void => {},
        centerOn: (): void => {},
        shake: (): void => {},
      },
    };
    public readonly textures = {
      exists: (): boolean => false,
      createCanvas: () => null,
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string) => new StubText(x, y, text),
      image: () => new StubImage(),
    };
    public readonly game = {
      canvas: {
        addEventListener: (): void => {},
        removeEventListener: (): void => {},
      },
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          TAB: 9,
          ENTER: 13,
          ESC: 27,
          SPACE: 32,
          LEFT: 37,
          UP: 38,
          RIGHT: 39,
          DOWN: 40,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          A: 65,
          B: 66,
          D: 68,
          E: 69,
          H: 72,
          M: 77,
          Q: 81,
          R: 82,
          S: 83,
          V: 86,
          W: 87,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
  },
}));

// ---- Deterministic Mock AudioContext with strict Web Audio ramp invariants ----
class MockAudioParam implements AudioParamLike {
  public value: number;
  private lastScheduledValue: number;
  private lastScheduledTime: number | null = null;
  public readonly ops: Array<{ readonly kind: string; readonly value: number; readonly time: number }> = [];

  public constructor(initialValue = 1) {
    this.value = initialValue;
    this.lastScheduledValue = initialValue;
  }

  public setValueAtTime(value: number, startTime: number): this {
    if (!Number.isFinite(value) || !Number.isFinite(startTime) || startTime < 0) {
      throw new RangeError(
        `setValueAtTime requires finite value and time >= 0, got (${value}, ${startTime})`,
      );
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = startTime;
    this.ops.push({ kind: 'set', value, time: startTime });
    return this;
  }
  public linearRampToValueAtTime(value: number, endTime: number): this {
    if (!Number.isFinite(value) || !Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(
        `linearRampToValueAtTime requires finite value and time >= 0, got (${value}, ${endTime})`,
      );
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
    this.ops.push({ kind: 'linear', value, time: endTime });
    return this;
  }
  public exponentialRampToValueAtTime(value: number, endTime: number): this {
    if (!Number.isFinite(value) || value < 0.0001) {
      throw new RangeError(
        `exponentialRampToValueAtTime target must be >= 0.0001, got ${value}`,
      );
    }
    if (!Number.isFinite(this.lastScheduledValue) || this.lastScheduledValue <= 0) {
      throw new RangeError(
        `exponentialRampToValueAtTime start must be > 0, got ${this.lastScheduledValue}`,
      );
    }
    if (!Number.isFinite(endTime) || endTime < 0) {
      throw new RangeError(`exponentialRampToValueAtTime time must be >= 0, got ${endTime}`);
    }
    if (this.lastScheduledTime !== null && endTime <= this.lastScheduledTime) {
      throw new RangeError(
        `exponentialRampToValueAtTime endTime (${endTime}) must be > startTime (${this.lastScheduledTime})`,
      );
    }
    this.value = value;
    this.lastScheduledValue = value;
    this.lastScheduledTime = endTime;
    this.ops.push({ kind: 'exp', value, time: endTime });
    return this;
  }
  public cancelScheduledValues(cancelTime: number): this {
    if (!Number.isFinite(cancelTime) || cancelTime < 0) {
      throw new RangeError(`cancelScheduledValues requires finite time >= 0, got ${cancelTime}`);
    }
    this.lastScheduledTime = null;
    this.ops.push({ kind: 'cancel', value: Number.NaN, time: cancelTime });
    return this;
  }
}

class MockOscillator implements OscillatorNodeLike {
  public type: OscillatorType = 'sine';
  public readonly frequency = new MockAudioParam(440);
  public onended: AudioEndedHandler | null = null;
  public startTime: number | null = null;
  public stopCalls = 0;
  public lastStopTime: number | null = null;
  public ended = false;

  public connect(): this {
    return this;
  }
  public disconnect(): void {}
  public start(when = 0): void {
    if (this.startTime !== null) {
      throw new Error('OscillatorNode.start() called more than once');
    }
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid OscillatorNode.start(${when})`);
    }
    this.startTime = when;
  }
  public stop(when?: number): void {
    if (this.startTime === null) {
      throw new Error('OscillatorNode.stop() called before start()');
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid OscillatorNode.stop(${when})`);
      }
      if (when < this.startTime) {
        throw new RangeError(`OscillatorNode.stop(${when}) < start(${this.startTime})`);
      }
    }
    this.stopCalls += 1;
    this.lastStopTime = when ?? this.startTime;
  }
  public fireEnded(): void {
    if (this.ended) {
      return;
    }
    this.ended = true;
    const cb = this.onended;
    if (cb) {
      cb.call(undefined as never, undefined as never);
    }
  }
}

class MockGain implements GainNodeLike {
  public readonly gain = new MockAudioParam(1);
  public connect(): this {
    return this;
  }
  public disconnect(): void {}
}

class MockFilter implements BiquadFilterNodeLike {
  public type: BiquadFilterType = 'lowpass';
  public readonly frequency = new MockAudioParam(350);
  public readonly Q = new MockAudioParam(1);
  public connect(): this {
    return this;
  }
  public disconnect(): void {}
}

class MockBuffer implements AudioBufferLike {
  public readonly length: number;
  public readonly sampleRate: number;
  private readonly data: Float32Array;
  public constructor(length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }
  public getChannelData(): Float32Array {
    return this.data;
  }
}

class MockBufferSource implements AudioBufferSourceNodeLike {
  public buffer: AudioBufferLike | null = null;
  public loop = false;
  public onended: AudioEndedHandler | null = null;
  public startTime: number | null = null;
  public stopCalls = 0;
  public ended = false;

  public connect(): this {
    return this;
  }
  public disconnect(): void {}
  public start(when = 0, offset = 0): void {
    if (this.startTime !== null) {
      throw new Error('AudioBufferSourceNode.start() called more than once');
    }
    if (!Number.isFinite(when) || when < 0) {
      throw new RangeError(`Invalid AudioBufferSourceNode.start when=${when}`);
    }
    if (!Number.isFinite(offset) || offset < 0) {
      throw new RangeError(`Invalid AudioBufferSourceNode.start offset=${offset}`);
    }
    if (this.buffer !== null && this.buffer.sampleRate > 0 && this.buffer.length > 0) {
      const durationSec = this.buffer.length / this.buffer.sampleRate;
      if (offset >= durationSec) {
        throw new RangeError(
          `AudioBufferSourceNode.start offset (${offset}) >= bufferDuration (${durationSec})`,
        );
      }
    }
    this.startTime = when;
  }
  public stop(when?: number): void {
    if (this.startTime === null) {
      throw new Error('AudioBufferSourceNode.stop() called before start()');
    }
    if (when !== undefined) {
      if (!Number.isFinite(when) || when < 0) {
        throw new RangeError(`Invalid AudioBufferSourceNode.stop(${when})`);
      }
      if (when < this.startTime) {
        throw new RangeError(`AudioBufferSourceNode.stop(${when}) < start(${this.startTime})`);
      }
    }
    this.stopCalls += 1;
  }
  public fireEnded(): void {
    if (this.ended) {
      return;
    }
    this.ended = true;
    const cb = this.onended;
    if (cb) {
      cb.call(undefined as never, undefined as never);
    }
  }
}

class MockCompressor implements DynamicsCompressorNodeLike {
  public readonly threshold = new MockAudioParam(-24);
  public readonly knee = new MockAudioParam(30);
  public readonly ratio = new MockAudioParam(12);
  public readonly attack = new MockAudioParam(0.003);
  public readonly release = new MockAudioParam(0.25);
  public connect(): this {
    return this;
  }
  public disconnect(): void {}
}

class MockAudioContext implements AudioContextLike {
  public state: AudioContextStateLike = 'running';
  public currentTime = 1.0;
  public readonly sampleRate = 44100;
  public readonly destination = { connect: () => {}, disconnect: () => {} };
  public readonly oscillators: MockOscillator[] = [];
  public readonly bufferSources: MockBufferSource[] = [];

  public async resume(): Promise<void> {
    this.state = 'running';
  }
  public async close(): Promise<void> {
    this.state = 'closed';
  }
  public createOscillator(): OscillatorNodeLike {
    const osc = new MockOscillator();
    this.oscillators.push(osc);
    return osc;
  }
  public createGain(): GainNodeLike {
    return new MockGain();
  }
  public createBiquadFilter(): BiquadFilterNodeLike {
    return new MockFilter();
  }
  public createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
    return new MockBuffer(length, sampleRate);
  }
  public createBufferSource(): AudioBufferSourceNodeLike {
    const src = new MockBufferSource();
    this.bufferSources.push(src);
    return src;
  }
  public createDynamicsCompressor(): DynamicsCompressorNodeLike {
    return new MockCompressor();
  }
  public advanceTime(sec: number): void {
    this.currentTime += sec;
  }
  public finishAllSources(): void {
    for (const osc of this.oscillators) {
      osc.fireEnded();
    }
    for (const src of this.bufferSources) {
      src.fireEnded();
    }
  }
}

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SceneAccess {
  sim: SimState;
  soundEngine: ProceduralSoundEngine;
  armoryOpen: boolean;
  armoryInputLockMs: number;
  armoryMidRunRestartArmed: boolean;
  upgradeInputLockMs: number;
  hoveredUpgradeIndex: number;
  lastHoveredCardAudioIndex: number;
  keyboardFocusedUpgradeIndex: number;
  pendingCardIndex: number | null;
  pendingPickedUpgradeChoice: UpgradeChoiceView | null;
  pendingPickedUpgradeDraftKind: 'rule_card' | 'field_tuning' | null;
  runEndAudioPlayed: boolean;
  endCooldownMs: number;
  settlementRollMs: number;
  devCardsMode: 'all' | 'expansion' | null;
  devTurretOverride: string | null;
  armoryNotice: string;
  touchTracker: { isTouchModeActive(): boolean };
  events: { emit(ev: string, ...args: unknown[]): void };
  scale: { width: number; height: number; emit(ev: string, ...args: unknown[]): void };
  input: { emit(ev: string, ...args: unknown[]): void };
  keysByCode: Map<number, { emit(ev: string, ...args: unknown[]): void; listenerCount(ev: string): number }>;
  keyCaptureFlags: Map<number, boolean>;
  enterUpgradePhase(): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  capturePreStepAsherSnapshots(): void;
  resolveActiveHoveredUpgradeIndex(displayCount: number, isTouchMode: boolean): number;
  resolveUpgradeDetailIndex(
    displayCount: number,
    hovered: number,
    isTouchMode: boolean,
    isFieldTuning: boolean,
  ): number;
  resolveUpgradeSelectAudioOptions(ev: {
    readonly type: 'upgrade_picked';
    readonly tick: number;
    readonly tide: number;
    readonly draftKind?: 'rule_card' | 'field_tuning';
    readonly cardId: string;
    readonly cardName: string;
    readonly choiceIndex: number;
  }): PlayUpgradeSelectOptions;
  startNewRun(seed: number, preserveSuppressedPointers?: boolean): void;
  openArmory(inputLockMs?: number): void;
  openArmoryFromSettlement(): void;
  closeArmoryResumeRun(fromPointerClick?: boolean): void;
  closeArmoryAndLaunch(fromPointerClick?: boolean): void;
  requestArmoryLaunch(fromPointerClick?: boolean): void;
  openTurretShowcase(turretId: string, mode: 'unlock' | 'preview', applyEntryInputLock?: boolean): void;
  closeTurretShowcase(): void;
  isMetaFutureVersionConflict(): boolean;
  handleArmoryTurretAction(index: number, fromPointer?: boolean): void;
  handleArmoryCardAction(entry: MetaCardCatalogEntry, slotIndex: number, skipSync?: boolean): void;
  handleArmoryBonusAction(entry: MetaBonusCatalogEntry, slotIndex: number, skipSync?: boolean): void;
  handleShowcaseLaunchAction(fromPointerClick: boolean, allowAcknowledgeBootRecovery?: boolean): void;
  getShowcaseActionState(
    turretId: string,
    mode: 'unlock' | 'preview',
    activeMidRunProgress: boolean,
    restartArmed: boolean,
  ): { actionKind: string; [key: string]: unknown };
  renderOverlays(): void;
  hitTestUpgradeCard(px: number, py: number): number;
  getArmoryTurretSlotRect(index: number): { x: number; y: number; w: number; h: number };
  getArmoryCardSlotRect(index: number): { x: number; y: number; w: number; h: number };
  getArmoryBonusSlotRect(index: number): { x: number; y: number; w: number; h: number };
}

function createSceneWithAudio(seed = 0x202604): {
  scene: AshtideScene;
  s: SceneAccess;
  audioCtx: MockAudioContext;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneAccess;
  const audioCtx = new MockAudioContext();
  s.soundEngine.dispose();
  s.soundEngine = new ProceduralSoundEngine({
    contextFactory: () => audioCtx,
    seed,
  });
  s.soundEngine.unlock();
  // Isolate M2 SFX oscillator assertions from M3 adaptive background music voices
  s.soundEngine.setMusicEnabled(false);
  return { scene, s, audioCtx };
}

function emitMouseMove(s: SceneAccess, x: number, y: number): void {
  s.input.emit('pointermove', {
    id: 1,
    x,
    y,
    wasTouch: false,
    isDown: false,
    leftButtonDown: () => false,
    rightButtonDown: () => false,
  });
}

function emitTouchMove(s: SceneAccess, x: number, y: number): void {
  s.input.emit('pointermove', {
    id: 2,
    x,
    y,
    wasTouch: true,
    isDown: true,
    leftButtonDown: () => true,
    rightButtonDown: () => false,
  });
}

function emitLeftClick(s: SceneAccess, x: number, y: number): void {
  const ptr = {
    id: 1,
    x,
    y,
    button: 0,
    wasTouch: false,
    isDown: true,
    leftButtonDown: () => true,
    rightButtonDown: () => false,
  };
  s.input.emit('pointerdown', ptr);
  s.input.emit('pointerup', {
    ...ptr,
    isDown: false,
    leftButtonDown: () => false,
  });
}

function cardCenterY(index: number, choiceCount: number): number {
  const compact = choiceCount >= 4;
  const startY = compact ? 201 : 216;
  const cardH = compact ? 144 : 164;
  const gap = compact ? 10 : 18;
  return startY + index * (cardH + gap) + cardH * 0.5;
}

function advanceFrames(scene: AshtideScene, totalMs: number, stepMs = 50): void {
  let t = 1000;
  for (let elapsed = 0; elapsed < totalMs; elapsed += stepMs) {
    const dt = Math.min(stepMs, totalMs - elapsed);
    t += dt;
    scene.update(t, dt);
  }
}

function makeChoice(
  id: string,
  name: string,
  category: string,
  rarity: CardAudioRarity | undefined,
  kind: 'rule_card' | 'field_tuning' = 'rule_card',
): UpgradeChoiceView {
  return {
    id,
    name,
    category,
    summary: `${name}效果`,
    kind,
    ...(rarity !== undefined ? { rarity } : {}),
  };
}

describe('M2.4 Card, Armory & Run-End Audio Scene Wiring in AshtideScene', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    const mockLocalStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    const mockWindow = {
      location: { search: '' },
      devicePixelRatio: 1,
      localStorage: mockLocalStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false }),
    };
    const mockDocument = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('document', mockDocument);
    vi.stubGlobal('localStorage', mockLocalStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('1. fires playCardDeal once per draft offer with accurate choiceCount, draftKind, and highestRarity, and never re-fires on resize or relayout', () => {
    const { scene, s, audioCtx } = createSceneWithAudio();
    const dealSpy = vi.spyOn(s.soundEngine, 'playCardDeal');

    // 1a. 3-choice rule_card draft with relic highest rarity (mixed order: common, relic, rare)
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      makeChoice('chassis-kill-vent', '杀烬急冷', '炮体改造', 'common'),
      makeChoice('exp-pylon-overdrive', '电弧塔', '弹道附加', 'relic'),
      makeChoice('survival-aegis', '灰盾', '生存', 'rare'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(100, 16.67);

    expect(dealSpy).toHaveBeenCalledTimes(1);
    expect(dealSpy).toHaveBeenLastCalledWith({
      choiceCount: 3,
      draftKind: 'rule_card',
      highestRarity: 'relic',
    } satisfies PlayCardDealOptions);
    expect(s.soundEngine.getTelemetry().playedCount).toBe(1);

    // Resize, repeated frames, and hover redraws MUST NOT re-fire playCardDeal
    s.scale.width = 412;
    s.scale.height = 915;
    s.scale.emit('resize');
    advanceFrames(scene, 400, 50);
    emitMouseMove(s, 270, cardCenterY(0, 3));
    scene.update(600, 16.67);
    expect(dealSpy).toHaveBeenCalledTimes(1);

    // 1b. Transition out and enter a 4-choice rule_card draft with highestRarity = 'rare'
    audioCtx.advanceTime(0.5);
    s.sim.phase = 'combat';
    scene.update(700, 16.67);

    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      makeChoice('c1', '卡1', '炮体改造', 'common'),
      makeChoice('c2', '卡2', '弹道附加', 'rare'),
      makeChoice('c3', '卡3', '生存', 'common'),
      makeChoice('c4', '卡4', '潮汐', 'common'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(750, 16.67);

    expect(dealSpy).toHaveBeenCalledTimes(2);
    expect(dealSpy).toHaveBeenLastCalledWith({
      choiceCount: 4,
      draftKind: 'rule_card',
      highestRarity: 'rare',
    } satisfies PlayCardDealOptions);

    // 1c. Enter a field_tuning draft -> draftKind: 'field_tuning', highestRarity omitted
    audioCtx.advanceTime(0.5);
    s.sim.phase = 'combat';
    scene.update(800, 16.67);

    s.sim.activeDraftKind = 'field_tuning';
    s.sim.upgradeChoices = [
      makeChoice(FIELD_TUNINGS[0]!.id, FIELD_TUNINGS[0]!.name, '野战整备', undefined, 'field_tuning'),
      makeChoice(FIELD_TUNINGS[1]!.id, FIELD_TUNINGS[1]!.name, '野战整备', undefined, 'field_tuning'),
      makeChoice(FIELD_TUNINGS[2]!.id, FIELD_TUNINGS[2]!.name, '野战整备', undefined, 'field_tuning'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(850, 16.67);

    expect(dealSpy).toHaveBeenCalledTimes(3);
    expect(dealSpy).toHaveBeenLastCalledWith({
      choiceCount: 3,
      draftKind: 'field_tuning',
    } satisfies PlayCardDealOptions);

    s.events.emit('shutdown');
  });

  it('2. fires playCardHover on pointer hover & keyboard focus transitions with rarity, deduplicates same index, and resets across drafts', () => {
    const { scene, s, audioCtx } = createSceneWithAudio();
    const hoverSpy = vi.spyOn(s.soundEngine, 'playCardHover');

    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      makeChoice('c0', '普通卡', '炮体改造', 'common'),
      makeChoice('c1', '稀有卡', '弹道附加', 'rare'),
      makeChoice('c2', '遗物卡', '潮汐', 'relic'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(100, 16.67);

    // Entering upgrade phase must NOT fire playCardHover
    expect(hoverSpy).toHaveBeenCalledTimes(0);
    expect(s.lastHoveredCardAudioIndex).toBe(-1);

    // Pointer hover card 0 -> plays (0, 'common')
    audioCtx.advanceTime(0.1);
    emitMouseMove(s, 270, cardCenterY(0, 3));
    expect(hoverSpy).toHaveBeenCalledTimes(1);
    expect(hoverSpy).toHaveBeenLastCalledWith(0, 'common');

    // Moving pointer inside card 0 -> deduplicated (no re-fire)
    audioCtx.advanceTime(0.1);
    emitMouseMove(s, 290, cardCenterY(0, 3) + 12);
    expect(hoverSpy).toHaveBeenCalledTimes(1);

    // Pointer hover card 1 -> plays (1, 'rare')
    audioCtx.advanceTime(0.1);
    emitMouseMove(s, 270, cardCenterY(1, 3));
    expect(hoverSpy).toHaveBeenCalledTimes(2);
    expect(hoverSpy).toHaveBeenLastCalledWith(1, 'rare');

    // Pointer hover card 2 -> plays (2, 'relic')
    audioCtx.advanceTime(0.1);
    emitMouseMove(s, 270, cardCenterY(2, 3));
    expect(hoverSpy).toHaveBeenCalledTimes(3);
    expect(hoverSpy).toHaveBeenLastCalledWith(2, 'relic');

    // Moving pointer off cards onto empty margin resets without sound; moving back onto card 2 re-triggers
    audioCtx.advanceTime(0.1);
    emitMouseMove(s, 20, 80);
    expect(hoverSpy).toHaveBeenCalledTimes(3);
    expect(s.lastHoveredCardAudioIndex).toBe(-1);

    audioCtx.advanceTime(0.1);
    emitMouseMove(s, 270, cardCenterY(2, 3));
    expect(hoverSpy).toHaveBeenCalledTimes(4);
    expect(hoverSpy).toHaveBeenLastCalledWith(2, 'relic');

    // Keyboard navigation: Right (39) wraps 2 -> 0; D (68) moves 0 -> 1; Left (37) moves 1 -> 0;
    // Tab (9) moves 0 -> 1; Shift+Tab moves 1 -> 0; repeat=true is ignored!
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(39)?.emit('down', {}, { repeat: true });
    expect(hoverSpy).toHaveBeenCalledTimes(4);

    s.keysByCode.get(39)?.emit('down', {}, { repeat: false });
    expect(hoverSpy).toHaveBeenCalledTimes(5);
    expect(hoverSpy).toHaveBeenLastCalledWith(0, 'common');
    expect(s.keyboardFocusedUpgradeIndex).toBe(0);

    audioCtx.advanceTime(0.1);
    s.keysByCode.get(68)?.emit('down', {}, { repeat: false }); // D
    expect(hoverSpy).toHaveBeenCalledTimes(6);
    expect(hoverSpy).toHaveBeenLastCalledWith(1, 'rare');

    audioCtx.advanceTime(0.1);
    s.keysByCode.get(37)?.emit('down', {}, { repeat: false }); // Left
    expect(hoverSpy).toHaveBeenCalledTimes(7);
    expect(hoverSpy).toHaveBeenLastCalledWith(0, 'common');

    let tabPrevented = false;
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(9)?.emit('down', {}, {
      repeat: false,
      shiftKey: false,
      preventDefault: () => {
        tabPrevented = true;
      },
    }); // Tab
    expect(tabPrevented).toBe(true);
    expect(hoverSpy).toHaveBeenCalledTimes(8);
    expect(hoverSpy).toHaveBeenLastCalledWith(1, 'rare');

    audioCtx.advanceTime(0.1);
    s.keysByCode.get(9)?.emit('down', {}, { repeat: false, shiftKey: true }); // Shift+Tab
    expect(hoverSpy).toHaveBeenCalledTimes(9);
    expect(hoverSpy).toHaveBeenLastCalledWith(0, 'common');

    // Single-choice draft deduplicates repeated keyboard nav on index 0
    s.sim.upgradeChoices = [makeChoice('solo', '独卡', '生存', 'rare')];
    s.lastHoveredCardAudioIndex = -1;
    s.keyboardFocusedUpgradeIndex = -1;
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(39)?.emit('down', {}, { repeat: false });
    expect(hoverSpy).toHaveBeenCalledTimes(10);
    expect(hoverSpy).toHaveBeenLastCalledWith(0, 'rare');
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(39)?.emit('down', {}, { repeat: false });
    expect(hoverSpy).toHaveBeenCalledTimes(10);

    // Leave upgrade phase & enter field_tuning draft -> resets index and passes rarity=undefined
    s.sim.phase = 'combat';
    scene.update(500, 16.67);
    expect(s.lastHoveredCardAudioIndex).toBe(-1);
    expect(s.keyboardFocusedUpgradeIndex).toBe(-1);

    s.sim.activeDraftKind = 'field_tuning';
    s.sim.upgradeChoices = [
      makeChoice(FIELD_TUNINGS[0]!.id, FIELD_TUNINGS[0]!.name, '野战整备', undefined, 'field_tuning'),
      makeChoice(FIELD_TUNINGS[1]!.id, FIELD_TUNINGS[1]!.name, '野战整备', undefined, 'field_tuning'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(550, 16.67);
    expect(hoverSpy).toHaveBeenCalledTimes(10); // not triggered on enter

    // Hovering card 0 again is NOT suppressed by prior draft's hover index, and rarity is undefined!
    audioCtx.advanceTime(0.1);
    emitMouseMove(s, 270, cardCenterY(0, 2));
    expect(hoverSpy).toHaveBeenCalledTimes(11);
    expect(hoverSpy).toHaveBeenLastCalledWith(0, undefined);

    // Touch move never emits playCardHover
    audioCtx.advanceTime(0.1);
    emitTouchMove(s, 270, cardCenterY(1, 2));
    expect(hoverSpy).toHaveBeenCalledTimes(11);

    s.events.emit('shutdown');
  });

  it('3. fires playUpgradeSelect(meta) exactly once with exact rarity/category/draftKind and zero double-fire from consumeSimEvents', () => {
    const { scene, s, audioCtx } = createSceneWithAudio();
    const selectSpy = vi.spyOn(s.soundEngine, 'playUpgradeSelect');
    const chimeSpy = vi.spyOn(s.soundEngine, 'playTideChime');
    const consumeSpy = vi.spyOn(s.soundEngine, 'consumeSimEvents');

    // Pick real eligible cards for the active turret (common / rare / relic) through the live upgrade UI flow!
    s.sim.tide = 10;
    const eligiblePool = [
      ...IMPLEMENTED_UPGRADE_CARDS,
      ...EXPANSION_IMPLEMENTED_CARDS,
    ].filter((c) => {
      if (META_GATED_CARD_IDS.has(c.id)) {
        return false;
      }
      const excluded = c.draftPolicy.excludedTurrets?.includes('ashrain');
      return !excluded && c.draftPolicy.minTide <= s.sim.tide;
    });
    const commonChassis = eligiblePool.find((c) => c.rarity === 'common' && c.category === 'chassis')!;
    const rareBallistics = eligiblePool.find((c) => c.rarity === 'rare' && c.category === 'ballistics')!;
    const relicCard = eligiblePool.find((c) => c.rarity === 'relic')!;
    const survivalCard = eligiblePool.find((c) => c.category === 'survival')!;
    const tideCard = ALL_IMPLEMENTED_UPGRADE_CARDS.find((c) => c.category === 'tide')!;

    expect(commonChassis).toBeDefined();
    expect(rareBallistics).toBeDefined();
    expect(relicCard).toBeDefined();
    expect(survivalCard).toBeDefined();
    expect(tideCard).toBeDefined();
    const relicCatCn =
      relicCard.category === 'chassis'
        ? '炮体改造'
        : relicCard.category === 'ballistics'
          ? '弹道附加'
          : relicCard.category === 'survival'
            ? '生存'
            : '潮汐';

    // 3a. Live click pick of a rare ballistics rule card (verifies anti-double-fire on real AudioContext!)
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      makeChoice(commonChassis.id, commonChassis.name, '炮体改造', 'common'),
      makeChoice(rareBallistics.id, rareBallistics.name, '弹道附加', 'rare'),
      makeChoice(relicCard.id, relicCard.name, relicCatCn, 'relic'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(100, 16.67);
    advanceFrames(scene, 260, 50); // clear 240ms UPGRADE_INPUT_LOCK_MS
    audioCtx.advanceTime(0.5);

    const playedBeforePick = s.soundEngine.getTelemetry().playedCount;
    const oscsBeforePick = audioCtx.oscillators.length;
    chimeSpy.mockClear();
    selectSpy.mockClear();

    // Click card index 1 (rare ballistics)
    emitLeftClick(s, 270, cardCenterY(1, 3));
    scene.update(420, 16.67);

    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(selectSpy).toHaveBeenCalledWith({
      draftKind: 'rule_card',
      rarity: 'rare',
      category: '弹道附加',
    } satisfies PlayUpgradeSelectOptions);
    // Real AudioContext playedCount must increment by EXACTLY 1 (zero double-fire!)
    expect(s.soundEngine.getTelemetry().playedCount).toBe(playedBeforePick + 1);
    // Rare rule card synthesizes 3 oscillators (legacy 0-arg fallback would only schedule 1!)
    expect(audioCtx.oscillators.length - oscsBeforePick).toBe(3);
    // Simultaneous tide_start chime suppressed!
    expect(chimeSpy).toHaveBeenCalledTimes(0);
    // Forwarded batch to soundEngine.consumeSimEvents contains neither upgrade_picked nor tide_start
    const lastForwarded = consumeSpy.mock.calls[consumeSpy.mock.calls.length - 1]?.[0] ?? [];
    expect(lastForwarded.some((e) => e.type === 'upgrade_picked' || e.type === 'tide_start')).toBe(
      false,
    );

    // 3b. Keyboard focus + Enter pick of a relic rule card
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      makeChoice(relicCard.id, relicCard.name, relicCatCn, 'relic'),
      makeChoice(survivalCard.id, survivalCard.name, '生存', 'common'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(500, 16.67);
    advanceFrames(scene, 260, 50);
    emitMouseMove(s, 12, 100); // move pointer off-card after main's pre-upgrade aim restore so Right focuses card 0
    audioCtx.advanceTime(0.5);

    const playedBeforeRelic = s.soundEngine.getTelemetry().playedCount;
    selectSpy.mockClear();

    s.keysByCode.get(39)?.emit('down', {}, { repeat: false }); // focus card 0 (relic)
    audioCtx.advanceTime(0.1);
    const playedAfterHover = s.soundEngine.getTelemetry().playedCount;
    const oscsAfterHover = audioCtx.oscillators.length;
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false }); // Enter confirms focused card 0
    scene.update(820, 16.67);

    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(selectSpy).toHaveBeenCalledWith({
      draftKind: 'rule_card',
      rarity: 'relic',
      category: relicCatCn,
    } satisfies PlayUpgradeSelectOptions);
    expect(s.soundEngine.getTelemetry().playedCount).toBe(playedAfterHover + 1);
    expect(playedAfterHover).toBe(playedBeforeRelic + 1); // 1 hover before pick
    // Relic rule card synthesizes 4 oscillators
    expect(audioCtx.oscillators.length - oscsAfterHover).toBe(4);

    // 3c. Hotkey [1] pick of a field_tuning offer
    const tuning = FIELD_TUNINGS[0]!;
    s.sim.activeDraftKind = 'field_tuning';
    s.sim.upgradeChoices = [
      makeChoice(tuning.id, tuning.name, '野战整备', undefined, 'field_tuning'),
      makeChoice(FIELD_TUNINGS[1]!.id, FIELD_TUNINGS[1]!.name, '野战整备', undefined, 'field_tuning'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(900, 16.67);
    advanceFrames(scene, 260, 50);
    audioCtx.advanceTime(0.5);

    const playedBeforeFt = s.soundEngine.getTelemetry().playedCount;
    const oscsBeforeFt = audioCtx.oscillators.length;
    selectSpy.mockClear();

    s.keysByCode.get(49)?.emit('down', {}, { repeat: false }); // key [1]
    scene.update(1220, 16.67);

    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(selectSpy).toHaveBeenCalledWith({
      draftKind: 'field_tuning',
      category: '野战整备',
    } satisfies PlayUpgradeSelectOptions);
    expect(s.soundEngine.getTelemetry().playedCount).toBe(playedBeforeFt + 1);
    // Field tuning synthesizes 2 oscillators
    expect(audioCtx.oscillators.length - oscsBeforeFt).toBe(2);

    // 3d. Direct consumeSimEvents fallback resolves all 4 rule-card categories cleanly
    selectSpy.mockClear();
    audioCtx.advanceTime(0.5);
    s.consumeSimEvents([
      {
        type: 'upgrade_picked',
        tick: 200,
        tide: 2,
        draftKind: 'rule_card',
        cardId: survivalCard.id,
        cardName: survivalCard.name,
        choiceIndex: 0,
      },
    ]);
    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(selectSpy.mock.calls[0]?.[0]?.category).toBe('生存');
    expect(selectSpy.mock.calls[0]?.[0]?.draftKind).toBe('rule_card');

    selectSpy.mockClear();
    audioCtx.advanceTime(0.5);
    s.consumeSimEvents([
      {
        type: 'upgrade_picked',
        tick: 201,
        tide: 3,
        draftKind: 'rule_card',
        cardId: tideCard.id,
        cardName: tideCard.name,
        choiceIndex: 0,
      },
    ]);
    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(selectSpy.mock.calls[0]?.[0]?.category).toBe('潮汐');

    s.events.emit('shutdown');
  });

  it('4. wires all 7 scene-wired playArmoryAction literals cleanly (with main playUpgradeSelect for card/bonus unlocks) without ever firing during shutdown or startNewRun reset', () => {
    const { scene, s, audioCtx } = createSceneWithAudio();
    const store = scene.getMetaStore();
    // Seed enough Ash to buy a card + bonus + unlock a turret, plus pre-unlock ridgebreaker so we can test equip
    store.resetForTesting({
      ash: 100,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });

    const armorySpy = vi.spyOn(s.soundEngine, 'playArmoryAction');
    const upgradeSelectSpy = vi.spyOn(s.soundEngine, 'playUpgradeSelect');
    const chimeSpy = vi.spyOn(s.soundEngine, 'playTideChime');

    const calledActions = (): ArmoryAudioAction[] =>
      armorySpy.mock.calls.map((c) => c[0] as ArmoryAudioAction);

    // 4a. Open Armory ([H]) -> 'open'; calling openArmory while already open does NOT double-fire
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(calledActions()).toEqual(['open']);
    s.openArmory();
    expect(calledActions()).toEqual(['open']);

    // 4b. Equip unlocked turret slot 1 (ridgebreaker) -> 'equip'; clicking already-equipped slot 1 fires nothing
    audioCtx.advanceTime(0.1);
    const tSlot1 = s.getArmoryTurretSlotRect(1);
    emitLeftClick(s, tSlot1.x + tSlot1.w * 0.5, tSlot1.y + tSlot1.h * 0.5);
    expect(calledActions()).toEqual(['open', 'equip']);
    audioCtx.advanceTime(0.1);
    emitLeftClick(s, tSlot1.x + tSlot1.w * 0.5, tSlot1.y + tSlot1.h * 0.5);
    expect(calledActions()).toEqual(['open', 'equip']);

    // 4c. Locked turret with insufficient Ash: keyboard hotkey rejects ('reject'); pointer opens preview showcase ('showcase_open') per main Wave-32E
    store.resetForTesting({
      ash: 5,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
    });
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(51)?.emit('down', {}, { repeat: false });
    expect(calledActions()).toEqual(['open', 'equip', 'reject']);

    // 4d. Locked card & bonus with insufficient Ash follow main's playOverheatLockedClick (settlement-armory-flow contract)
    const lockedClickSpy = vi.spyOn(s.soundEngine, 'playOverheatLockedClick');
    audioCtx.advanceTime(0.1);
    const cSlot0 = s.getArmoryCardSlotRect(0);
    emitLeftClick(s, cSlot0.x + cSlot0.w * 0.5, cSlot0.y + cSlot0.h * 0.5);
    expect(lockedClickSpy).toHaveBeenCalledTimes(1);

    audioCtx.advanceTime(0.1);
    const bSlot0 = s.getArmoryBonusSlotRect(0);
    emitLeftClick(s, bSlot0.x + bSlot0.w * 0.5, bSlot0.y + bSlot0.h * 0.5);
    expect(lockedClickSpy).toHaveBeenCalledTimes(2);

    // 4e. Fund Ash -> unlock card and upgrade bonus preserve main's playUpgradeSelect contract (settlement-armory-flow Wave-32)
    store.resetForTesting({
      ash: 1000,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
    });
    audioCtx.advanceTime(0.1);
    emitLeftClick(s, cSlot0.x + cSlot0.w * 0.5, cSlot0.y + cSlot0.h * 0.5);
    expect(upgradeSelectSpy).toHaveBeenCalledTimes(1);

    audioCtx.advanceTime(0.1);
    emitLeftClick(s, bSlot0.x + bSlot0.w * 0.5, bSlot0.y + bSlot0.h * 0.5);
    expect(upgradeSelectSpy).toHaveBeenCalledTimes(2);

    // 4f. Preview showcase open ('showcase_open') & close ('showcase_close')
    audioCtx.advanceTime(0.1);
    emitLeftClick(
      s,
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(calledActions().at(-1)).toBe('showcase_open');

    audioCtx.advanceTime(0.1);
    emitLeftClick(
      s,
      SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5,
      SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5,
    );
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(calledActions().at(-1)).toBe('showcase_close');
    advanceFrames(scene, 200, 50); // clear 180ms showcase close lock

    // 4g. Keyboard unlock of locked turret slot 2 ([3]) -> celebratory chime + 'equip' (no showcase)
    chimeSpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(51)?.emit('down', {}, { repeat: false });
    expect(chimeSpy).toHaveBeenCalledTimes(1);
    expect(calledActions().at(-1)).toBe('equip');

    // 4g-2. Pointer unlock of locked turret slot 3 -> celebratory chime + auto-open unlock showcase ('showcase_open')
    chimeSpy.mockClear();
    audioCtx.advanceTime(0.1);
    const tSlot3 = s.getArmoryTurretSlotRect(3);
    emitLeftClick(s, tSlot3.x + tSlot3.w * 0.5, tSlot3.y + tSlot3.h * 0.5);
    expect(chimeSpy).toHaveBeenCalledTimes(1);
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(scene.getTurretShowcaseState().mode).toBe('unlock');
    expect(calledActions().at(-1)).toBe('showcase_open');
    advanceFrames(scene, 200, 50); // clear 180ms unlock showcase lock
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false }); // [Esc] closes showcase back to Armory
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(calledActions().at(-1)).toBe('showcase_close');
    advanceFrames(scene, 200, 50);

    // 4g-3. Dev-cards readonly mode rejects purchasing locked turret/card/bonus with 'reject'
    s.devCardsMode = 'all';
    audioCtx.advanceTime(0.1);
    const tSlot4 = s.getArmoryTurretSlotRect(4);
    emitLeftClick(s, tSlot4.x + tSlot4.w * 0.5, tSlot4.y + tSlot4.h * 0.5);
    expect(calledActions().at(-1)).toBe('reject');
    s.devCardsMode = null;

    // 4h. Mid-run progress -> first launch request arms restart ('arm_restart'), second launches ('close')
    s.sim.kills = 12;
    s.sim.elapsedMs = 8000;
    audioCtx.advanceTime(0.1);
    s.requestArmoryLaunch(false);
    expect(s.armoryMidRunRestartArmed).toBe(true);
    expect(s.armoryOpen).toBe(true);
    expect(calledActions().at(-1)).toBe('arm_restart');

    advanceFrames(scene, 200, 50);
    audioCtx.advanceTime(0.1);
    s.requestArmoryLaunch(false);
    expect(s.armoryOpen).toBe(false);
    expect(calledActions().at(-1)).toBe('close');

    // Verify all 7 scene-wired ArmoryAudioAction literals were exercised (unlock_card/unlock_bonus follow main's playUpgradeSelect contract in scene and are verified in audio-card-meta.test.ts)
    const distinct = new Set(calledActions());
    expect(distinct).toEqual(
      new Set<ArmoryAudioAction>([
        'open',
        'close',
        'equip',
        'reject',
        'arm_restart',
        'showcase_open',
        'showcase_close',
      ]),
    );

    // 4i. Resume close plays 'close'
    audioCtx.advanceTime(0.1);
    s.openArmory();
    audioCtx.advanceTime(0.1);
    s.closeArmoryResumeRun(false);
    expect(calledActions().at(-1)).toBe('close');

    // 4j. Silent reset & shutdown invariant: open BOTH Armory and Showcase, then startNewRun & shutdown -> ZERO playArmoryAction calls!
    audioCtx.advanceTime(0.1);
    s.openArmory();
    audioCtx.advanceTime(0.1);
    s.openTurretShowcase('ashrain', 'preview');
    expect(s.armoryOpen).toBe(true);
    expect(scene.getTurretShowcaseState().open).toBe(true);

    armorySpy.mockClear();
    s.startNewRun(999);
    expect(s.armoryOpen).toBe(false);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(armorySpy).toHaveBeenCalledTimes(0);

    // Reopen Armory + Showcase and emit shutdown -> ZERO playArmoryAction calls!
    audioCtx.advanceTime(0.1);
    s.openArmory();
    audioCtx.advanceTime(0.1);
    s.openTurretShowcase('ashrain', 'preview');
    armorySpy.mockClear();
    s.events.emit('shutdown');
    expect(armorySpy).toHaveBeenCalledTimes(0);
  });

  it('5. fires playRunEnd once per run (defeat & non-climax victory), never re-fires on resize/settlement, and never stomps T20 climax death', () => {
    // 5a. Defeat run_end -> fires playRunEnd('defeat') once; resize, roll, settlement steady state, and duplicate run_end do NOT re-fire
    const { scene, s, audioCtx } = createSceneWithAudio();
    const runEndSpy = vi.spyOn(s.soundEngine, 'playRunEnd');

    const oscsBeforeDefeat = audioCtx.oscillators.length;
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 6, kills: 42, score: 980 },
    ]);

    expect(runEndSpy).toHaveBeenCalledTimes(1);
    expect(runEndSpy).toHaveBeenCalledWith('defeat' satisfies RunEndAudioOutcome);
    expect(runEndSpy.mock.results[0]?.value).toBe(true);
    // Defeat synthesizes 3 oscillators + 1 pink lowpass noise
    expect(audioCtx.oscillators.length - oscsBeforeDefeat).toBe(3);

    // Resize, roll to completion, post-roll idle frames, and duplicate run_end MUST NOT re-fire
    audioCtx.advanceTime(0.5);
    s.scale.width = 430;
    s.scale.height = 932;
    s.scale.emit('resize');
    advanceFrames(scene, SETTLEMENT_ROLL_DURATION_MS + 400, 50);
    s.consumeSimEvents([
      { type: 'run_end', tick: 401, outcome: 'defeat', finalTide: 6, kills: 42, score: 980 },
    ]);
    expect(runEndSpy).toHaveBeenCalledTimes(1);

    // 5b. Starting a new run resets runEndAudioPlayed; non-climax victory plays D-major fanfare once!
    audioCtx.finishAllSources();
    audioCtx.advanceTime(1.0);
    s.startNewRun(12345);
    expect(s.runEndAudioPlayed).toBe(false);
    runEndSpy.mockClear();

    const oscsBeforeVictory = audioCtx.oscillators.length;
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      { type: 'run_end', tick: 800, outcome: 'victory', finalTide: 10, kills: 120, score: 3100 },
    ]);

    expect(runEndSpy).toHaveBeenCalledTimes(1);
    expect(runEndSpy).toHaveBeenCalledWith('victory' satisfies RunEndAudioOutcome);
    expect(runEndSpy.mock.results[0]?.value).toBe(true);
    // Victory D-major fanfare schedules 4 oscillators
    expect(audioCtx.oscillators.length - oscsBeforeVictory).toBe(4);
    s.events.emit('shutdown');

    // 5c. T20 Ashencrown Climax Victory: playBossClimaxDeath runs FIRST in dispatchAudioEvents,
    // so playRunEnd('victory') sees activeBossClimaxHandle active -> returns false & NEVER stomps climax!
    const climax = createSceneWithAudio(0x202699);
    const climaxDeathSpy = vi.spyOn(climax.s.soundEngine, 'playBossClimaxDeath');
    const climaxRunEndSpy = vi.spyOn(climax.s.soundEngine, 'playRunEnd');

    const oscsBeforeClimax = climax.audioCtx.oscillators.length;
    climax.s.sim.tide = 20;
    climax.s.sim.phase = 'victory';
    climax.s.consumeSimEvents([
      {
        type: 'kill',
        tick: 1800,
        targetId: 9001,
        x: 270,
        y: 260,
        radius: 52,
        kind: 'tidebringer-ashencrown',
        isBoss: true,
        isSplit: false,
        reward: 250,
        isCrit: true,
        overkillDamage: 80,
        angle: -Math.PI / 2,
      },
      {
        type: 'tide_clear',
        tick: 1800,
        tide: 20,
      },
      {
        type: 'run_end',
        tick: 1800,
        outcome: 'victory',
        finalTide: 20,
        kills: 320,
        score: 9999,
      },
    ]);

    expect(climaxDeathSpy).toHaveBeenCalledTimes(1);
    expect(climaxDeathSpy.mock.results[0]?.value).toBe(true);
    expect(climaxRunEndSpy).toHaveBeenCalledTimes(1);
    expect(climaxRunEndSpy).toHaveBeenCalledWith('victory');
    // Mutual exclusion: playRunEnd('victory') returns false while climax fanfare is active!
    expect(climaxRunEndSpy.mock.results[0]?.value).toBe(false);
    // Climax oscillators must NOT have been preempted/stopped early (each oscillator only has its 1 scheduled stop)
    const climaxOscs = climax.audioCtx.oscillators.slice(oscsBeforeClimax);
    expect(climaxOscs.length).toBeGreaterThanOrEqual(4);
    expect(climaxOscs.every((osc) => osc.stopCalls === 1)).toBe(true);

    // Skipping climax outro to settlement and letting settlement roll finish MUST NOT re-fire playRunEnd
    climax.audioCtx.finishAllSources();
    climax.audioCtx.advanceTime(2.0);
    advanceFrames(climax.scene, 4000, 100);
    expect(climaxRunEndSpy).toHaveBeenCalledTimes(1);

    climax.s.events.emit('shutdown');
  });

  it('6. enforces static naming hygiene (zero forbidden wave/zombie terminology) in AshtideScene.ts', () => {
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i;
    const forbiddenCamelWave =
      /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
    expect(forbiddenStandaloneOrZombie.test(sceneSrc)).toBe(false);
    expect(forbiddenCamelWave.test(sceneSrc)).toBe(false);
  });

  it('7. [P1-1 + P2-4] registers all 9 upgrade nav keys with enableCapture=false, strictly no-ops outside upgrade phase without preventDefault, scopes preventDefault to Tab+Arrows in upgrade, and tears down all listeners on shutdown', () => {
    const { scene, s, audioCtx } = createSceneWithAudio();
    const hoverSpy = vi.spyOn(s.soundEngine, 'playCardHover');

    const navCodes = [38, 37, 87, 65, 40, 39, 83, 68, 9] as const; // UP, LEFT, W, A, DOWN, RIGHT, S, D, TAB
    const preventDefaultCodes = new Set<number>([38, 37, 40, 39, 9]);

    // 7a. All 9 upgrade nav keys MUST pass enableCapture = false (zero global WCAG 2.1.2 keyboard trap)
    for (const code of navCodes) {
      expect(s.keyCaptureFlags.get(code), `keyCode ${code} enableCapture`).toBe(false);
      expect(s.keysByCode.get(code)?.listenerCount('down')).toBeGreaterThanOrEqual(1);
    }

    const assertAllNavNoOp = (phaseLabel: string): void => {
      for (const code of navCodes) {
        let prevented = false;
        s.keysByCode.get(code)?.emit('down', {}, {
          repeat: false,
          shiftKey: false,
          preventDefault: () => {
            prevented = true;
          },
        });
        expect(prevented, `${phaseLabel} key ${code} must NOT call preventDefault`).toBe(false);
        expect(
          s.keyboardFocusedUpgradeIndex,
          `${phaseLabel} key ${code} must NOT mutate focus`,
        ).toBe(-1);
      }
      expect(hoverSpy, `${phaseLabel} must NOT call playCardHover`).toHaveBeenCalledTimes(0);
    };

    // 7b. Combat phase -> strict no-op
    expect(s.sim.phase).toBe('combat');
    assertAllNavNoOp('combat');

    // 7c. Armory open -> strict no-op
    s.openArmory();
    expect(s.armoryOpen).toBe(true);
    assertAllNavNoOp('armory');
    s.closeArmoryResumeRun(false);

    // 7d. Victory & Defeat settlement -> strict no-op
    s.sim.phase = 'victory';
    assertAllNavNoOp('victory');
    s.sim.phase = 'defeat';
    assertAllNavNoOp('defeat');

    // 7e. Upgrade phase -> Tab + all 4 Arrow keys call preventDefault(); W/A/S/D do NOT call preventDefault()
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      makeChoice('chassis-kill-vent', '杀烬急冷', '炮体改造', 'common'),
      makeChoice('ballistics-ricochet-edge', '跳弹护栏', '弹道附加', 'common'),
      makeChoice('tide-blood-surge', '催潮赌注', '潮汐', 'relic'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(100, 16.67);

    for (const code of navCodes) {
      audioCtx.advanceTime(0.1);
      let prevented = false;
      s.keysByCode.get(code)?.emit('down', {}, {
        repeat: false,
        shiftKey: false,
        preventDefault: () => {
          prevented = true;
        },
      });
      expect(prevented, `upgrade key ${code} preventDefault`).toBe(preventDefaultCodes.has(code));
    }
    expect(hoverSpy.mock.calls.length).toBeGreaterThanOrEqual(navCodes.length);

    // 7f. Shutdown removes all 9 nav key 'down' listeners cleanly
    s.events.emit('shutdown');
    for (const code of navCodes) {
      expect(s.keysByCode.get(code)?.listenerCount('down'), `shutdown key ${code}`).toBe(0);
    }
  });

  it('8. [P1-2 + P2-4] guards unfocused Enter/Space, renders visible hybrid touch+keyboard focus & detail panel, and clears stale keyboard focus on mouse/touch pointerdown', () => {
    const { scene, s, audioCtx } = createSceneWithAudio();
    const selectSpy = vi.spyOn(s.soundEngine, 'playUpgradeSelect');

    s.sim.tide = 10;
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      makeChoice('chassis-kill-vent', '杀烬急冷', '炮体改造', 'common'),
      makeChoice('ballistics-ricochet-edge', '跳弹护栏', '弹道附加', 'common'),
      makeChoice('tide-blood-surge', '催潮赌注', '潮汐', 'relic'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(100, 16.67);
    advanceFrames(scene, 260, 50); // clear 240ms input lock

    // 8a. Pressing Enter or Space when keyboardFocusedUpgradeIndex === -1 MUST NOT pick a card
    expect(s.keyboardFocusedUpgradeIndex).toBe(-1);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false }); // Enter
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false }); // Space
    scene.update(420, 16.67);
    expect(s.pendingCardIndex).toBeNull();
    expect(s.sim.phase).toBe('upgrade');
    expect(selectSpy).toHaveBeenCalledTimes(0);

    // 8b. Empty-margin mouse pointerdown clears stale keyboard focus & prevents blind Enter/Space pick
    emitMouseMove(s, 12, 100); // start pointer off-card so first Right focuses card 0
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(39)?.emit('down', {}, { repeat: false }); // Right -> focus 0
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(39)?.emit('down', {}, { repeat: false }); // Right -> focus 1
    expect(s.keyboardFocusedUpgradeIndex).toBe(1);
    expect(s.hoveredUpgradeIndex).toBe(1);

    // Click empty margin (x=12, y=100 -> hitTestUpgradeCard === -1)
    emitLeftClick(s, 12, 100);
    expect(s.keyboardFocusedUpgradeIndex).toBe(-1);
    expect(s.hoveredUpgradeIndex).toBe(-1);
    expect(s.lastHoveredCardAudioIndex).toBe(-1);

    // Subsequent Enter/Space MUST NOT pick stale card 1
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    scene.update(480, 16.67);
    expect(s.sim.phase).toBe('upgrade');
    expect(selectSpy).toHaveBeenCalledTimes(0);

    // 8c. Hybrid Touch Mode + Keyboard Focus: enter touch mode, then navigate with Right arrow
    const touchDownPtr = {
      id: 9,
      x: 12,
      y: 100,
      button: 0,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    };
    s.input.emit('pointerdown', touchDownPtr);
    s.input.emit('pointerup', { ...touchDownPtr, isDown: false, leftButtonDown: () => false });
    expect(s.touchTracker.isTouchModeActive()).toBe(true);

    audioCtx.advanceTime(0.1);
    s.keysByCode.get(39)?.emit('down', {}, { repeat: false }); // Right -> focus card 0 in touch mode!
    expect(s.keyboardFocusedUpgradeIndex).toBe(0);
    // Must resolve visible hover highlight AND detail index even when isTouchMode === true!
    expect(s.resolveActiveHoveredUpgradeIndex(3, true)).toBe(0);
    expect(s.resolveUpgradeDetailIndex(3, 0, true, false)).toBe(0);
    scene.update(540, 16.67);
    expect(s.hoveredUpgradeIndex).toBe(0);

    // Touch tap on empty margin clears keyboard focus even in touch mode!
    s.input.emit('pointerdown', touchDownPtr);
    s.input.emit('pointerup', { ...touchDownPtr, isDown: false, leftButtonDown: () => false });
    expect(s.keyboardFocusedUpgradeIndex).toBe(-1);
    expect(s.hoveredUpgradeIndex).toBe(-1);
    expect(s.lastHoveredCardAudioIndex).toBe(-1);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    scene.update(600, 16.67);
    expect(s.sim.phase).toBe('upgrade');
    expect(selectSpy).toHaveBeenCalledTimes(0);

    // Re-focus card 0 in touch mode and confirm via Space -> picks visibly focused card 0!
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(39)?.emit('down', {}, { repeat: false });
    expect(s.resolveActiveHoveredUpgradeIndex(3, true)).toBe(0);
    audioCtx.advanceTime(0.1);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false }); // Space confirms focused card 0
    scene.update(660, 16.67);
    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(selectSpy).toHaveBeenCalledWith({
      draftKind: 'rule_card',
      rarity: 'common',
      category: '炮体改造',
    } satisfies PlayUpgradeSelectOptions);

    s.events.emit('shutdown');
  });

  it('9. [P2-3] clears pendingPickedUpgradeChoice & pendingPickedUpgradeDraftKind via try/finally even if pre-step throws, and honors explicit ev.draftKind=rule_card', () => {
    const { scene, s } = createSceneWithAudio();

    s.sim.activeDraftKind = 'field_tuning';
    s.sim.upgradeChoices = [
      makeChoice(FIELD_TUNINGS[0]!.id, FIELD_TUNINGS[0]!.name, '野战整备', undefined, 'field_tuning'),
    ];
    s.sim.phase = 'upgrade';
    scene.update(100, 16.67);
    advanceFrames(scene, 260, 50);

    // 9a. Throw inside capturePreStepAsherSnapshots BEFORE consumeSimEvents -> finally MUST clear both fields!
    const snapSpy = vi.spyOn(s, 'capturePreStepAsherSnapshots').mockImplementationOnce(() => {
      throw new Error('simulated pre-step failure');
    });
    s.pendingCardIndex = 0;
    expect(() => scene.update(420, 16.67)).toThrow('simulated pre-step failure');
    expect(snapSpy).toHaveBeenCalledTimes(1);
    expect(s.pendingPickedUpgradeChoice).toBeNull();
    expect(s.pendingPickedUpgradeDraftKind).toBeNull();

    // 9b. Explicit ev.draftKind === 'rule_card' MUST NOT be overridden by stale pendingPickedUpgradeDraftKind === 'field_tuning'
    s.pendingPickedUpgradeDraftKind = 'field_tuning';
    const opts = s.resolveUpgradeSelectAudioOptions({
      type: 'upgrade_picked',
      tick: 50,
      tide: 2,
      draftKind: 'rule_card',
      cardId: 'chassis-kill-vent',
      cardName: '杀烬急冷',
      choiceIndex: 0,
    });
    expect(opts).toEqual({
      draftKind: 'rule_card',
      rarity: 'common',
      category: '炮体改造',
    } satisfies PlayUpgradeSelectOptions);
    s.pendingPickedUpgradeDraftKind = null;

    // 9c. [Audit cd9072b4 P2-2] Staged Batch 4 rule cards without cached offer resolve category & rarity via getAnyKnownCardDef
    const batch4Opts = s.resolveUpgradeSelectAudioOptions({
      type: 'upgrade_picked',
      tick: 51,
      tide: 3,
      draftKind: 'rule_card',
      cardId: 'tide-kiln-draft-bellows',
      cardName: '灰窑鼓风潮',
      choiceIndex: 1,
    });
    expect(batch4Opts).toEqual({
      draftKind: 'rule_card',
      rarity: 'rare',
      category: '潮汐',
    } satisfies PlayUpgradeSelectOptions);

    s.events.emit('shutdown');
  });

  it('10. [Audit 86e74ddb P2] plays armory audio across all future-version readonly guards, showcase dev-readonly guards, and showcase cross-tab auto-equip', () => {
    const makeV99Raw = (ash: number): string => {
      const payload = {
        ...migrateAndSanitizeMetaSave({ ash, unlockedTurretIds: ['ashrain'] }),
        schemaVersion: 99,
        futureRelics: ['tide-prism'],
      };
      return JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(payload),
        payload,
      });
    };

    const seedBaseV2 = (): void => {
      localStorage.removeItem(META_SAVE_KEY);
      localStorage.removeItem(META_SAVE_BACKUP_KEY);
      saveMetaSave(localStorage, {
        ...createDefaultMetaSaveData(),
        ash: 400,
        totalAshEarned: 400,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
    };

    const activateV99Conflict = (store: ReturnType<AshtideScene['getMetaStore']>): void => {
      const v99Raw = makeV99Raw(999);
      localStorage.setItem(META_SAVE_KEY, v99Raw);
      localStorage.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      store.syncFromStorage();
    };

    seedBaseV2();
    const { scene, s, audioCtx } = createSceneWithAudio(0x2026aa);
    let store = scene.getMetaStore();
    const armorySpy = vi.spyOn(s.soundEngine, 'playArmoryAction');

    s.openArmory(0);
    activateV99Conflict(store);
    expect(s.isMetaFutureVersionConflict()).toBe(true);

    // 10a. handleArmoryTurretAction — unlocked turret under future-version conflict -> 'reject'
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleArmoryTurretAction(1, true);
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('reject');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(store.getState().selectedTurretId).toBe('ashrain');

    // 10b. handleArmoryTurretAction — locked turret under future-version conflict -> 'reject'
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleArmoryTurretAction(2, true);
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('reject');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // 10c. handleArmoryCardAction — locked card under future-version conflict -> 'reject'
    const lockedCard = store.getCatalogSnapshot().cards.find((c) => !c.starter && !c.unlocked)!;
    expect(lockedCard).toBeDefined();
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleArmoryCardAction(lockedCard, 0);
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('reject');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // 10d. handleArmoryBonusAction — permanent bonus upgrade under future-version conflict -> 'reject'
    const bonus0 = store.getCatalogSnapshot().bonuses[0]!;
    expect(bonus0).toBeDefined();
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleArmoryBonusAction(bonus0, 0);
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('reject');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // 10e. handleShowcaseLaunchAction — equip_and_launch under future-version conflict -> 'reject'
    audioCtx.advanceTime(0.1);
    s.openTurretShowcase('ridgebreaker', 'preview', false);
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleShowcaseLaunchAction(true);
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('reject');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // 10f. handleShowcaseLaunchAction — unlock under future-version conflict -> 'reject'
    audioCtx.advanceTime(0.1);
    s.openTurretShowcase('mawbore', 'preview', false);
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleShowcaseLaunchAction(true);
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('reject');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // 10g. handleShowcaseLaunchAction — equip_and_launch under devTurretOverride readonly lock -> 'reject'
    seedBaseV2();
    s.devCardsMode = 'all';
    s.devTurretOverride = null;
    audioCtx.advanceTime(0.1);
    s.openTurretShowcase('ridgebreaker', 'preview', false);
    s.devTurretOverride = 'ashrain';
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleShowcaseLaunchAction(true);
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('reject');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);
    expect(s.armoryNotice).toBe('当前已锁定指定测试炮型，无法切换装配');

    // 10h. handleShowcaseLaunchAction — defensive unlock guard under devCardsMode readonly -> 'reject'
    s.devTurretOverride = null;
    audioCtx.advanceTime(0.1);
    s.openTurretShowcase('mawbore', 'preview', false);
    const actionStateSpy = vi.spyOn(s, 'getShowcaseActionState').mockReturnValue({
      actionKind: 'unlock',
    });
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleShowcaseLaunchAction(true);
    actionStateSpy.mockRestore();
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('reject');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);
    expect(s.armoryNotice).toBe('测试卡池模式不可消耗灰烬或改写存档');
    s.devCardsMode = null;
    store = scene.getMetaStore();

    // 10i. handleArmoryTurretAction — res.reason === 'already_unlocked' colliding with future-version conflict -> 'reject'
    audioCtx.advanceTime(0.1);
    s.closeTurretShowcase();
    seedBaseV2();
    store.syncFromStorage();
    expect(s.isMetaFutureVersionConflict()).toBe(false);
    const turretPurchaseSpy = vi.spyOn(store, 'purchaseTurret').mockImplementationOnce(() => {
      activateV99Conflict(store);
      const currentState = store.getState();
      return {
        ok: false,
        reason: 'already_unlocked',
        costSpent: 0,
        newAshBalance: currentState.ash,
        state: currentState,
      };
    });
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleArmoryTurretAction(2, false);
    expect(turretPurchaseSpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('reject');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    turretPurchaseSpy.mockRestore();

    // 10j. handleAlreadyUnlockedInShowcase — future-version conflict guard -> 'reject'
    seedBaseV2();
    store.syncFromStorage();
    expect(s.isMetaFutureVersionConflict()).toBe(false);
    audioCtx.advanceTime(0.1);
    s.openTurretShowcase('mawbore', 'preview', false);
    s.renderOverlays();
    const showcasePurchaseSpy = vi.spyOn(store, 'purchaseTurret').mockImplementationOnce(() => {
      activateV99Conflict(store);
      const currentState = store.getState();
      return {
        ok: false,
        reason: 'already_unlocked',
        costSpent: 0,
        newAshBalance: currentState.ash,
        state: currentState,
      };
    });
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleShowcaseLaunchAction(true);
    expect(showcasePurchaseSpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('reject');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    showcasePurchaseSpy.mockRestore();

    // 10k. handleAlreadyUnlockedInShowcase — cross-tab auto-equip success -> 'equip' (and silent if already equipped)
    seedBaseV2();
    store.syncFromStorage();
    audioCtx.advanceTime(0.1);
    s.closeTurretShowcase();
    audioCtx.advanceTime(0.1);
    s.openTurretShowcase('cinderlob', 'preview', false);
    s.renderOverlays();
    saveMetaSave(localStorage, {
      ...createDefaultMetaSaveData(),
      ash: 190,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'cinderlob'],
      selectedTurretId: 'ashrain',
    });
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleShowcaseLaunchAction(true);
    expect(store.getState().selectedTurretId).toBe('cinderlob');
    expect(armorySpy).toHaveBeenCalledTimes(1);
    expect(armorySpy).toHaveBeenLastCalledWith('equip');
    expect(armorySpy.mock.results.at(-1)?.value).toBe(true);

    // Cross-tab already-unlocked AND already-selected -> must NOT double-fire 'equip'
    audioCtx.advanceTime(0.1);
    s.closeTurretShowcase();
    audioCtx.advanceTime(0.1);
    s.openTurretShowcase('mawbore', 'preview', false);
    s.renderOverlays();
    saveMetaSave(localStorage, {
      ...createDefaultMetaSaveData(),
      ash: 70,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'cinderlob', 'mawbore'],
      selectedTurretId: 'mawbore',
    });
    armorySpy.mockClear();
    audioCtx.advanceTime(0.1);
    s.handleShowcaseLaunchAction(true);
    expect(store.getState().selectedTurretId).toBe('mawbore');
    expect(armorySpy).toHaveBeenCalledTimes(0);

    s.events.emit('shutdown');
  });
});
