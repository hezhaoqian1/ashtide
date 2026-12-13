import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretDelivery, TurretId } from '../src/data/types.ts';
import type { Asher, SimEvent, SimState } from '../src/sim/index.ts';
import { DEFENSE_LINE_Y } from '../src/sim/constants.ts';
import {
  HitstopController,
  resolveHordeKillHitstopKind,
  resolveTurretHitstopTimings,
} from '../src/render/index.ts';
import { ProceduralSoundEngine } from '../src/audio/soundEngine.ts';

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

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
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
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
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

interface R28SceneAccess {
  sim: SimState;
  devTurretOverride: TurretId | null;
  hitstopController: HitstopController;
  soundEngine: ProceduralSoundEngine;
  events: { emit: (ev: string, ...args: unknown[]) => void };
  startNewRun(seed?: number): void;
  capturePreStepAsherSnapshots(): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
}

function makeAsher(id: number, kind: string, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind,
    name: kind,
    archetype: 'crawler',
    x: 270,
    y: 320,
    vx: 0,
    vy: 30,
    radius: 15,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 30,
    contactDamage: 5,
    reward: 8,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

// Minimal WebAudio spy for measuring exact gain peaks without external audio hardware
interface ParamOp {
  readonly op: string;
  readonly value: number;
  readonly time: number;
}

class SpyAudioParam {
  public value = 0;
  public readonly ops: ParamOp[] = [];
  public setValueAtTime(v: number, t: number): this {
    this.value = v;
    this.ops.push({ op: 'setValueAtTime', value: v, time: t });
    return this;
  }
  public linearRampToValueAtTime(v: number, t: number): this {
    this.value = v;
    this.ops.push({ op: 'linearRampToValueAtTime', value: v, time: t });
    return this;
  }
  public exponentialRampToValueAtTime(v: number, t: number): this {
    this.value = v;
    this.ops.push({ op: 'exponentialRampToValueAtTime', value: v, time: t });
    return this;
  }
  public cancelScheduledValues(): this {
    return this;
  }
}

class SpyGainNode {
  public readonly gain = new SpyAudioParam();
  public connect(): this { return this; }
  public disconnect(): void {}
}

class SpySourceNode {
  public type = 'sine';
  public buffer: unknown = null;
  public readonly frequency = new SpyAudioParam();
  public onended: (() => void) | null = null;
  public connect(): this { return this; }
  public disconnect(): void {}
  public start(): void {}
  public stop(): void {}
}

class SpyFilterNode {
  public type = 'lowpass';
  public readonly frequency = new SpyAudioParam();
  public readonly Q = new SpyAudioParam();
  public connect(): this { return this; }
  public disconnect(): void {}
}

class SpyCompressorNode {
  public readonly threshold = new SpyAudioParam();
  public readonly knee = new SpyAudioParam();
  public readonly ratio = new SpyAudioParam();
  public readonly attack = new SpyAudioParam();
  public readonly release = new SpyAudioParam();
  public connect(): this { return this; }
  public disconnect(): void {}
}

class SpyAudioContext {
  public state: 'running' | 'suspended' | 'closed' = 'running';
  public currentTime = 1.0;
  public readonly sampleRate = 44100;
  public readonly destination = {};
  public readonly gains: SpyGainNode[] = [];
  public readonly sources: SpySourceNode[] = [];

  public createGain(): SpyGainNode {
    const g = new SpyGainNode();
    this.gains.push(g);
    return g;
  }
  public createOscillator(): SpySourceNode {
    const o = new SpySourceNode();
    this.sources.push(o);
    return o;
  }
  public createBufferSource(): SpySourceNode {
    const b = new SpySourceNode();
    this.sources.push(b);
    return b;
  }
  public createBiquadFilter(): SpyFilterNode {
    return new SpyFilterNode();
  }
  public createDynamicsCompressor(): SpyCompressorNode {
    return new SpyCompressorNode();
  }
  public createBuffer(_ch: number, length: number): { getChannelData: () => Float32Array } {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  public resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  public close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  public triggerAllEnded(): void {
    for (const s of this.sources) {
      if (s.onended) {
        const fn = s.onended;
        s.onended = null;
        fn();
      }
    }
  }
}

describe('R28 Feel & Audio Polish — Mix Ducking (R28-3) & 6->12 / 6-Turret Hitstop Parity (R28-5)', () => {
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('[R28-3a · P1] Suppresses duplicate generic playTurretHit() when ember-spitter, scorch-hexer, or flare-skitter fires bespoke SFX, while preserving playTurretHit() for melee, self-burn, and Boss attacks (including mixed same-tick)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as R28SceneAccess;

    // Attach an unlocked real ProceduralSoundEngine so consumeSimEvents actually dispatches playTurretHit()
    const spyCtx = new SpyAudioContext();
    const liveEngine = new ProceduralSoundEngine({
      contextFactory: () => spyCtx as unknown as AudioContext,
      seed: 2801,
    });
    liveEngine.unlock();
    spyCtx.currentTime = 2.0;
    s.soundEngine.dispose();
    s.soundEngine = liveEngine;

    const turretHitSpy = vi.spyOn(s.soundEngine, 'playTurretHit');
    const acidSpy = vi.spyOn(s.soundEngine, 'playSpitterAcidSpit');
    const heatSpy = vi.spyOn(s.soundEngine, 'playHeatHexBolt');
    const volatileSpy = vi.spyOn(s.soundEngine, 'playFlareSkitterDetonate');

    // 1. Living ember-spitter ranged spit -> playSpitterAcidSpit ONLY (0 playTurretHit, exactly +1 synthesized voice)
    const playedBeforeAcid = liveEngine.getTelemetry().playedCount;
    const spitter = makeAsher(101, 'ember-spitter', { archetype: 'spitter', x: 200, y: 280 });
    s.sim.ashers = [spitter];
    s.capturePreStepAsherSnapshots();
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 10,
        targetId: spitter.id,
        damage: 4,
        remainingHp: 96,
        sourceX: spitter.x,
        sourceY: spitter.y,
      },
    ]);
    expect(acidSpy).toHaveBeenCalledTimes(1);
    expect(turretHitSpy, 'ember-spitter must not double-trigger generic playTurretHit').toHaveBeenCalledTimes(0);
    expect(liveEngine.getTelemetry().playedCount - playedBeforeAcid, 'only 1 voice synthesized for acid spit').toBe(1);

    // 2. Living scorch-hexer heat-hex bolt -> playHeatHexBolt ONLY (0 playTurretHit, exactly +1 synthesized voice)
    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    acidSpy.mockClear();
    heatSpy.mockClear();
    turretHitSpy.mockClear();
    const playedBeforeHex = liveEngine.getTelemetry().playedCount;
    const hexer = makeAsher(102, 'scorch-hexer', {
      archetype: 'spitter',
      x: 320,
      y: 260,
      turretHeatOnHit: 9,
    });
    s.sim.ashers = [hexer];
    s.capturePreStepAsherSnapshots();
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 11,
        targetId: hexer.id,
        damage: 3,
        remainingHp: 93,
        sourceX: hexer.x,
        sourceY: hexer.y,
      },
    ]);
    expect(heatSpy).toHaveBeenCalledTimes(1);
    expect(turretHitSpy, 'scorch-hexer must not double-trigger generic playTurretHit').toHaveBeenCalledTimes(0);
    expect(liveEngine.getTelemetry().playedCount - playedBeforeHex, 'only 1 voice synthesized for heat-hex bolt').toBe(1);

    // 3. Flare-skitter volatile self-destruct breach -> playVolatileDetonate ONLY (0 playTurretHit, +1 voice)
    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    volatileSpy.mockClear();
    turretHitSpy.mockClear();
    const playedBeforeVol = liveEngine.getTelemetry().playedCount;
    const skitter = makeAsher(103, 'flare-skitter', {
      archetype: 'sprinter',
      x: 250,
      y: DEFENSE_LINE_Y - 1,
      selfDestructOnAttack: true,
      turretHeatOnHit: 10,
    });
    s.sim.ashers = [skitter];
    s.capturePreStepAsherSnapshots();
    s.sim.ashers = []; // removed on breach
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 12,
        targetId: skitter.id,
        damage: 14,
        remainingHp: 79,
        sourceX: skitter.x,
        sourceY: skitter.y,
      },
    ]);
    expect(volatileSpy).toHaveBeenCalledTimes(1);
    expect(turretHitSpy, 'flare-skitter volatile detonation must not double-boom with playTurretHit').toHaveBeenCalledTimes(0);
    expect(liveEngine.getTelemetry().playedCount - playedBeforeVol, 'only 1 voice synthesized for volatile detonate').toBe(1);

    // 4. Same-tick mixed breach: flare-skitter (bespoke) + ash-dragger (normal melee) -> 1 volatile + 1 playTurretHit (+2 voices)
    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    volatileSpy.mockClear();
    turretHitSpy.mockClear();
    const playedBeforeMix = liveEngine.getTelemetry().playedCount;
    const skitter2 = makeAsher(104, 'flare-skitter', {
      archetype: 'sprinter',
      x: 220,
      y: DEFENSE_LINE_Y - 1,
      selfDestructOnAttack: true,
      turretHeatOnHit: 10,
    });
    const dragger = makeAsher(105, 'ash-dragger', { x: 310, y: DEFENSE_LINE_Y - 1 });
    s.sim.ashers = [skitter2, dragger];
    s.capturePreStepAsherSnapshots();
    s.sim.ashers = [];
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 13,
        targetId: skitter2.id,
        damage: 14,
        remainingHp: 65,
        sourceX: skitter2.x,
        sourceY: skitter2.y,
      },
      {
        type: 'turret_hit',
        tick: 13,
        targetId: dragger.id,
        damage: 5,
        remainingHp: 60,
        sourceX: dragger.x,
        sourceY: dragger.y,
      },
    ]);
    expect(volatileSpy).toHaveBeenCalledTimes(1);
    expect(turretHitSpy, 'sibling melee breach in same tick still fires playTurretHit').toHaveBeenCalledTimes(1);
    expect(liveEngine.getTelemetry().playedCount - playedBeforeMix, 'mixed tick synthesizes exactly 2 distinct voices').toBe(2);

    // 5. Self-burn (targetId < 0) & Boss melee/barrage STILL fire playTurretHit()
    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    turretHitSpy.mockClear();
    const playedBeforeSelf = liveEngine.getTelemetry().playedCount;
    const boss = makeAsher(106, 'tidebringer-veilcaster', {
      archetype: 'warden',
      isBoss: true,
      x: 270,
      y: 260,
      radius: 38,
    });
    s.sim.ashers = [boss];
    s.capturePreStepAsherSnapshots();
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 14,
        targetId: -1,
        damage: 2,
        remainingHp: 58,
        sourceX: 270,
        sourceY: DEFENSE_LINE_Y,
      },
    ]);
    expect(turretHitSpy, 'self-burn still fires playTurretHit').toHaveBeenCalledTimes(1);
    expect(liveEngine.getTelemetry().playedCount - playedBeforeSelf).toBe(1);

    spyCtx.triggerAllEnded();
    spyCtx.currentTime += 0.5;
    turretHitSpy.mockClear();
    const playedBeforeBoss = liveEngine.getTelemetry().playedCount;
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 15,
        targetId: boss.id,
        damage: 12,
        remainingHp: 46,
        sourceX: boss.x,
        sourceY: boss.y,
      },
    ]);
    expect(turretHitSpy, 'Boss ranged/melee turret_hit still fires playTurretHit').toHaveBeenCalledTimes(1);
    expect(liveEngine.getTelemetry().playedCount - playedBeforeBoss).toBe(1);

    s.events.emit('shutdown');
  });

  it('[R28-3b · P1] Lifts playHeatHexBolt and playBladeHoverOrReturn (hover/return) gains into audible non-clipping range (< 0.5 combined peak)', () => {
    const ctx = new SpyAudioContext();
    const engine = new ProceduralSoundEngine({
      contextFactory: () => ctx as unknown as AudioContext,
      seed: 2803,
    });
    engine.unlock();
    ctx.currentTime = 2.0;

    // 1. playHeatHexBolt: combined peak in [0.35, 0.49] (< 0.5 cap in audio.test.ts)
    const gStartHex = ctx.gains.length;
    expect(engine.playHeatHexBolt()).toBe(true);
    const hexGains = ctx.gains.slice(gStartHex);
    expect(hexGains.length).toBe(3);
    const hexSum = hexGains.reduce((acc, g) => acc + (g.gain.ops[1]?.value ?? 0), 0);
    expect(hexSum, `playHeatHexBolt combined peak ${hexSum.toFixed(3)} >= 0.35`).toBeGreaterThanOrEqual(0.35);
    expect(hexSum, `playHeatHexBolt combined peak ${hexSum.toFixed(3)} < 0.5`).toBeLessThan(0.5);

    ctx.triggerAllEnded();
    ctx.currentTime += 0.5;

    // 2. playBladeHoverOrReturn('hover'): combined peak in [0.38, 0.49]
    const gStartHover = ctx.gains.length;
    expect(engine.playBladeHoverOrReturn('hover')).toBe(true);
    const hoverGains = ctx.gains.slice(gStartHover);
    expect(hoverGains.length).toBe(3);
    const hoverSum = hoverGains.reduce((acc, g) => acc + (g.gain.ops[1]?.value ?? 0), 0);
    expect(hoverSum, `blade hover combined peak ${hoverSum.toFixed(3)} >= 0.38`).toBeGreaterThanOrEqual(0.38);
    expect(hoverSum, `blade hover combined peak ${hoverSum.toFixed(3)} < 0.5`).toBeLessThan(0.5);

    ctx.triggerAllEnded();
    ctx.currentTime += 0.5;

    // 3. playBladeHoverOrReturn('return'): combined peak in [0.38, 0.49]
    const gStartRet = ctx.gains.length;
    expect(engine.playBladeHoverOrReturn('return')).toBe(true);
    const retGains = ctx.gains.slice(gStartRet);
    expect(retGains.length).toBe(3);
    const retSum = retGains.reduce((acc, g) => acc + (g.gain.ops[1]?.value ?? 0), 0);
    expect(retSum, `blade return combined peak ${retSum.toFixed(3)} >= 0.38`).toBeGreaterThanOrEqual(0.38);
    expect(retSum, `blade return combined peak ${retSum.toFixed(3)} < 0.5`).toBeLessThan(0.5);

    engine.dispose();
  });

  it('[R28-5a · P2] Grants dense-tide kill hitstop to all 6->12 specialists/elites (scorch-hexer, cinder-brood, kiln-ram, ash-warder, slag-aegis) while keeping light swarm fodder fluid', () => {
    const denseSpecialists = [
      'scorch-hexer',
      'cinder-brood',
      'kiln-ram',
      'ash-warder',
      'slag-aegis',
      'ember-spitter',
      'fissure-husk',
      'slag-carapace',
    ] as const;
    for (const kind of denseSpecialists) {
      expect(
        resolveHordeKillHitstopKind({
          isBoss: false,
          isCrit: false,
          kind,
          radius: 16,
          activeAsherCount: 30,
          sameTickKillCount: 1,
        }),
        `dense-tide specialist ${kind} receives kill hitstop`,
      ).toBe('kill');
    }

    const denseFodder = ['ash-dragger', 'cinder-dart', 'ash-mite', 'flare-skitter'] as const;
    for (const kind of denseFodder) {
      expect(
        resolveHordeKillHitstopKind({
          isBoss: false,
          isCrit: false,
          kind,
          radius: 14,
          activeAsherCount: 30,
          sameTickKillCount: 1,
        }),
        `dense-tide fodder ${kind} stays fluid (no single-kill hitstop)`,
      ).toBeNull();
    }
  });

  it('[R28-5b · P2] AshtideScene.startNewRun configures HitstopController from getTurretFeelProfile(delivery).targetHitstopMs across all 6 canonical turrets while keeping monotonic armored <= normal <= crit <= kill <= 60', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as R28SceneAccess;

    const turretCases: ReadonlyArray<{ readonly id: TurretId; readonly delivery: TurretDelivery }> = [
      { id: 'ashrain', delivery: 'rapid_stream' },
      { id: 'ridgebreaker', delivery: 'pierce_slug' },
      { id: 'mawbore', delivery: 'breach_scatter' },
      { id: 'ashlance', delivery: 'escalating_lance' },
      { id: 'cinderlob', delivery: 'delayed_mortar' },
      { id: 'tidereel', delivery: 'returning_blade' },
    ];

    for (const tc of turretCases) {
      expect(TURRET_BY_ID[tc.id].delivery).toBe(tc.delivery);
      s.devTurretOverride = tc.id;
      s.startNewRun(2805);
      const expected = resolveTurretHitstopTimings(TURRET_BY_ID[tc.id].feel?.hitstopMs, tc.delivery);

      s.hitstopController.reset();
      expect(s.hitstopController.trigger('normal')).toBe(true);
      const normalMs = s.hitstopController.remainingMs;

      s.hitstopController.reset();
      expect(s.hitstopController.trigger('armored')).toBe(true);
      const armoredMs = s.hitstopController.remainingMs;

      s.hitstopController.reset();
      expect(s.hitstopController.trigger('crit')).toBe(true);
      const critMs = s.hitstopController.remainingMs;

      s.hitstopController.reset();
      expect(s.hitstopController.trigger('kill')).toBe(true);
      const killMs = s.hitstopController.remainingMs;

      expect(
        [armoredMs, normalMs, critMs, killMs],
        `${tc.id} (${tc.delivery}) matches M1-2 calibrated resolveTurretHitstopTimings`,
      ).toEqual([expected.armoredMs, expected.normalMs, expected.critMs, expected.killMs]);
      expect(armoredMs, `${tc.id} armoredMs <= normalMs`).toBeLessThanOrEqual(normalMs);
      expect(normalMs, `${tc.id} normalMs < critMs`).toBeLessThan(critMs);
      expect(critMs, `${tc.id} critMs < killMs`).toBeLessThan(killMs);
      expect(killMs, `${tc.id} killMs <= 60ms safety cap`).toBeLessThanOrEqual(60);

      if (tc.delivery === 'rapid_stream') {
        expect([armoredMs, normalMs, critMs, killMs]).toEqual([30, 30, 36, 42]);
      } else if (tc.delivery === 'pierce_slug') {
        expect([armoredMs, normalMs, critMs, killMs]).toEqual([43, 45, 56, 60]);
      }
    }

    s.events.emit('shutdown');
  });
});
