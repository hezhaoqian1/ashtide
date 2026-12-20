import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { SETTLEMENT_ROLL_DURATION_MS } from '../src/game/settlementFlow.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  createSimState,
  turretDefToCreateSimOptions,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import { getOrCreateExpansionMods } from '../src/sim/cardsExpansion.ts';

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
    public width = 84;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public scale = 1;
    public setTextCalls = 0;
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
    public setText(t: string): this {
      this.setTextCalls += 1;
      this.text = t;
      return this;
    }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(s = 1): this { this.scale = s; return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setPadding(): this { return this; }
    public setFixedSize(): this { return this; }
    public setStroke(): this { return this; }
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

  class SpyGraphics {
    public clearCalls = 0;
    public nanCount = 0;
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.clearCalls += 1;
      return this;
    }
    private checkNums(...nums: number[]): void {
      for (let i = 0; i < nums.length; i += 1) {
        if (!Number.isFinite(nums[i]!)) {
          this.nanCount += 1;
        }
      }
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkNums(color, alpha);
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkNums(width, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r);
      return this;
    }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x0, y0, x1, y1, x2, y2);
      return this;
    }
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

interface SpyGfxInst {
  clearCalls: number;
  nanCount: number;
  clear(): SpyGfxInst;
}

interface TextProbe {
  text: string;
  visible: boolean;
  setTextCalls: number;
  style: { color?: string };
}

interface HpTrailEntryProbe {
  ratio: number;
  holdMs: number;
}

interface UpgradeCardSlotProbe {
  badgeText: TextProbe;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  worldGfx: SpyGfxInst;
  hudGfx: SpyGfxInst;
  overlayGfx: SpyGfxInst;
  armoryOpen: boolean;
  visualTimeMs: number;
  devStartTide: number | null;
  uc: {
    t: number;
    n: number;
    f: number;
    d: number;
    k: number | null;
    j: string;
    o: number;
    s: string;
    x: string;
  };
  defenseHpTrailRatio: number;
  defenseHpTrailHoldMs: number;
  hpTrailMap: Map<number, HpTrailEntryProbe>;
  cryoInversionHaloRatio: number;
  cryoInversionHaloStepped: boolean;
  slagBleedBandRatio: number;
  slagBleedBandStepped: boolean;
  settlementRollMs: number;
  lastPausedBackdropMode: number;
  endCooldownMs: number;
  bannerTimerMs: number;
  a11yToastMs: number;
  breachFlashMs: number;
  upgradeInputLockMs: number;
  tideLabel: TextProbe;
  remainLabel: TextProbe;
  upgradeHeader: TextProbe;
  upgradeCardSlots: UpgradeCardSlotProbe[];
  renderInterp: { snap(sim: SimState): void };
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number, strobeDtMs?: number): void;
  renderHud(): void;
  renderOverlays(): void;
  renderUpgradeOverlay(g: SpyGfxInst): void;
  setTextIfChanged(label: TextProbe, next: string): void;
  resetHudThrottleCache(): void;
  resetUpgradeOverlayCache(preserveTouchDetail?: boolean): void;
  consumeSimEvents(events: ReadonlyArray<Record<string, unknown>>): void;
  events: { emit(ev: string): void };
}

const activeScenes: AshtideScene[] = [];

function mountScene(turretId: TurretId = 'ashrain'): { scene: AshtideScene; s: SceneProbe } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneProbe;
  const spec = TURRET_BY_ID[turretId];
  s.sim = createSimState(9143, turretDefToCreateSimOptions(spec));
  s.sim.phase = 'combat';
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
  };
  s.prefersReducedMotion = false;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeTestAsher(id: number, hp: number, maxHp: number): Asher {
  return {
    id,
    kind: 'crawler',
    name: '爬行灰骸',
    archetype: 'crawler',
    x: 270,
    y: 360,
    vx: 0,
    vy: 24,
    radius: 16,
    hp,
    maxHp,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.1,
    speed: 24,
    contactDamage: 10,
    reward: 5,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneProbe).events.emit('shutdown');
  }
});

describe('R143-2 [P1] Trail & ratio visual state finiteness and unit-range self-healing', () => {
  it('1. defenseHpTrailRatio heals +Infinity / 999 / NaN / -5 (at dt=0 & dt=16ms), preserves isSteadyPostRollSettlement steady caching, and keeps normal decay bit-exact', () => {
    const { scene, s } = mountScene('ashrain');
    s.sim.phase = 'defeat';
    s.sim.maxHp = 100;
    s.sim.hp = 0;
    s.consumeSimEvents([
      { type: 'run_end', tick: 360, outcome: 'defeat', finalTide: 3, kills: 18, score: 420 },
    ]);
    s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
    s.endCooldownMs = 0;
    s.bannerTimerMs = 0;
    s.a11yToastMs = 0;
    s.breachFlashMs = 0;
    s.defenseHpTrailHoldMs = 0;

    let clockMs = 1200;

    // A) Non-finite (+Infinity, -Infinity, NaN) and negative (-5) heal immediately at BOTH dt=0 and dt=16ms
    // and never permanently break isSteadyPostRollSettlement (mode 2 with 0 subsequent world/HUD redraws)
    for (const bad of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, -5]) {
      for (const dtMs of [0, 16] as const) {
        s.defenseHpTrailRatio = bad;
        s.defenseHpTrailHoldMs = 0;
        s.lastPausedBackdropMode = 0;
        scene.update(clockMs, dtMs);
        clockMs += Math.max(1, dtMs);

        expect(
          Number.isFinite(s.defenseHpTrailRatio),
          `defenseHpTrailRatio(${String(bad)}, dt=${dtMs}) must be finite`,
        ).toBe(true);
        expect(s.defenseHpTrailRatio).toBeGreaterThanOrEqual(0);
        expect(s.defenseHpTrailRatio).toBeLessThanOrEqual(1);
        expect(
          s.lastPausedBackdropMode,
          `defenseHpTrailRatio(${String(bad)}, dt=${dtMs}) must enter steady mode 2`,
        ).toBe(2);

        const worldBefore = s.worldGfx.clearCalls;
        const hudBefore = s.hudGfx.clearCalls;
        scene.update(clockMs, dtMs);
        clockMs += Math.max(1, dtMs);
        expect(
          s.worldGfx.clearCalls - worldBefore,
          `steady mode 2 world clear delta(${String(bad)}, dt=${dtMs})`,
        ).toBe(0);
        expect(
          s.hudGfx.clearCalls - hudBefore,
          `steady mode 2 hud clear delta(${String(bad)}, dt=${dtMs})`,
        ).toBe(0);
      }
    }

    // B) Over-range finite value 999 heals to <= 1 immediately on dt=0 and even while holding,
    // then drains from 1 -> 0 in < 65 frames (~1.04s) instead of ~868s and locks into steady mode 2
    s.defenseHpTrailRatio = 999;
    s.defenseHpTrailHoldMs = 0;
    s.lastPausedBackdropMode = 0;
    scene.update(clockMs, 0);
    clockMs += 1;
    expect(s.defenseHpTrailRatio).toBe(1);

    s.defenseHpTrailRatio = 999;
    s.defenseHpTrailHoldMs = 100;
    s.updateVisualEffects(16, 16, 0, 16);
    expect(s.defenseHpTrailRatio).toBe(1);
    expect(s.defenseHpTrailHoldMs).toBeCloseTo(84, 6);

    s.defenseHpTrailRatio = 999;
    s.defenseHpTrailHoldMs = 0;
    s.lastPausedBackdropMode = 0;
    for (let f = 0; f < 65; f += 1) {
      scene.update(clockMs, 16);
      clockMs += 16;
    }
    expect(s.defenseHpTrailRatio).toBe(0);
    expect(s.lastPausedBackdropMode).toBe(2);
    const worldSteady = s.worldGfx.clearCalls;
    const hudSteady = s.hudGfx.clearCalls;
    scene.update(clockMs, 16);
    clockMs += 16;
    expect(s.worldGfx.clearCalls).toBe(worldSteady);
    expect(s.hudGfx.clearCalls).toBe(hudSteady);

    // C) Normal damage trail hold (140ms) + linear decay (1.15/s) remains bit-exact
    s.sim.phase = 'combat';
    s.sim.hp = 40;
    s.sim.maxHp = 100;
    s.defenseHpTrailRatio = 0.8;
    s.defenseHpTrailHoldMs = 140;
    s.updateVisualEffects(50, 50, 0, 50);
    expect(s.defenseHpTrailHoldMs).toBe(90);
    expect(s.defenseHpTrailRatio).toBe(0.8);

    s.updateVisualEffects(90, 90, 0, 90);
    expect(s.defenseHpTrailHoldMs).toBe(0);
    expect(s.defenseHpTrailRatio).toBe(0.8);

    const expectedAfterDecay = Math.max(0.4, 0.8 - 1.15 * 0.1);
    s.updateVisualEffects(100, 100, 0, 100);
    expect(s.defenseHpTrailRatio).toBe(expectedAfterDecay);

    s.updateVisualEffects(400, 400, 0, 400);
    expect(s.defenseHpTrailRatio).toBe(0.4);
  });

  it('2. hpTrailMap heals holdMs (+Inf / 50000 / NaN / -10) and ratio (+Inf / 999 / NaN / -2) immediately and keeps normal hold + decay bit-exact', () => {
    const { s } = mountScene('ashrain');
    const asher = makeTestAsher(401, 50, 100); // curRatio = 0.5
    s.sim.ashers = [asher];

    // A) Corrupt / non-positive holdMs (+Infinity, NaN, -10) heals to 0 and immediately drains ratio
    for (const badHold of [Number.POSITIVE_INFINITY, Number.NaN, -10]) {
      s.hpTrailMap.set(asher.id, { ratio: 0.9, holdMs: badHold });
      s.updateVisualEffects(16, 16, 0, 16);
      const entry = s.hpTrailMap.get(asher.id)!;
      expect(entry.holdMs, `holdMs(${String(badHold)}) heals to 0`).toBe(0);
      expect(entry.ratio, `ratio drains after holdMs(${String(badHold)}) heal`).toBeCloseTo(
        0.9 - 1.8 * 0.016,
        12,
      );
    }

    // B) Over-cap holdMs (50_000) clamps to HP_TRAIL_HOLD_MS (110ms) and counts down cleanly
    s.hpTrailMap.set(asher.id, { ratio: 0.9, holdMs: 50_000 });
    s.updateVisualEffects(40, 40, 0, 40);
    let entry = s.hpTrailMap.get(asher.id)!;
    expect(entry.holdMs).toBe(70);
    expect(entry.ratio).toBe(0.9);
    s.updateVisualEffects(70, 70, 0, 70);
    expect(entry.holdMs).toBe(0);
    expect(entry.ratio).toBe(0.9);
    s.updateVisualEffects(50, 50, 0, 50);
    expect(entry.ratio).toBeCloseTo(0.9 - 1.8 * 0.05, 12);

    // C) Non-finite (+Infinity, NaN) and negative (-2) ratio heal immediately to curRatio (0.5) & holdMs = 0
    for (const badRatio of [Number.POSITIVE_INFINITY, Number.NaN, -2]) {
      s.hpTrailMap.set(asher.id, { ratio: badRatio, holdMs: 60 });
      s.updateVisualEffects(16, 16, 0, 16);
      entry = s.hpTrailMap.get(asher.id)!;
      expect(entry.ratio, `ratio(${String(badRatio)}) heals to curRatio 0.5`).toBe(0.5);
      expect(entry.holdMs, `holdMs resets on ratio(${String(badRatio)})`).toBe(0);
    }

    // D) Over-range finite ratio (999) clamps immediately to 1 (even during hold) and converges to curRatio in < 0.4s
    s.hpTrailMap.set(asher.id, { ratio: 999, holdMs: 50 });
    s.updateVisualEffects(16, 16, 0, 16);
    entry = s.hpTrailMap.get(asher.id)!;
    expect(entry.ratio).toBe(1);
    expect(entry.holdMs).toBe(34);

    s.hpTrailMap.set(asher.id, { ratio: 999, holdMs: 0 });
    s.updateVisualEffects(16, 16, 0, 16);
    entry = s.hpTrailMap.get(asher.id)!;
    expect(entry.ratio).toBeCloseTo(1 - 1.8 * 0.016, 12);
    for (let f = 0; f < 25; f += 1) {
      s.updateVisualEffects(16, 16, 0, 16);
    }
    expect(entry.ratio).toBe(0.5);

    // E) Normal HP_TRAIL_HOLD_MS (110ms) hold + HP_TRAIL_DECAY_PER_SEC (1.8/s) decay bit-exact
    s.hpTrailMap.set(asher.id, { ratio: 0.85, holdMs: 110 });
    s.updateVisualEffects(50, 50, 0, 50);
    entry = s.hpTrailMap.get(asher.id)!;
    expect(entry.holdMs).toBe(60);
    expect(entry.ratio).toBe(0.85);
    s.updateVisualEffects(60, 60, 0, 60);
    expect(entry.holdMs).toBe(0);
    expect(entry.ratio).toBe(0.85);
    const expectedTrail = Math.max(0.5, 0.85 - 1.8 * 0.1);
    s.updateVisualEffects(100, 100, 0, 100);
    expect(entry.ratio).toBe(expectedTrail);
    s.updateVisualEffects(200, 200, 0, 200);
    expect(entry.ratio).toBe(0.5);
  });

  it('3. cryoInversionHaloRatio & slagBleedBandRatio heal NaN / ±Infinity / 999 / -5 in a single frame and converge smoothly to target 0 / 1', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'combat';
    s.armoryOpen = false;
    s.sim.turret.overheated = false;
    const maxHeat = s.sim.turret.spec.maxHeat;
    s.sim.turret.redlineMinRatio = 0.1;
    s.sim.turret.redlineMaxRatio = 0.35;
    const em = getOrCreateExpansionMods(s.sim);
    em.hasCryoInversion = true;
    em.hasSlagBleedCooler = true;
    em.slagBleedActive = false;
    em.slagBleedDelayTicks = 15;
    em.slagBleedCeaseTicks = 0;

    const CORRUPT_RATIOS = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      999,
      -5,
    ] as const;

    // A) target = 0 (heat=60% outside [10%, 35%] cryo band, slagBleedActive=false & ceaseTicks=0)
    s.sim.turret.heat = maxHeat * 0.6;
    for (const bad of CORRUPT_RATIOS) {
      s.cryoInversionHaloRatio = bad;
      s.slagBleedBandRatio = bad;
      s.updateVisualEffects(16, 16, 0, 16);

      const expectedFirst = bad === 999 ? Math.max(0, 1 - 16 / 180) : 0;
      expect(
        s.cryoInversionHaloRatio,
        `cryo target=0 single-frame heal(${String(bad)})`,
      ).toBeCloseTo(expectedFirst, 12);
      expect(
        s.slagBleedBandRatio,
        `slagBleed target=0 single-frame heal(${String(bad)})`,
      ).toBeCloseTo(expectedFirst, 12);

      for (let f = 0; f < 12; f += 1) {
        s.updateVisualEffects(16, 16, 0, 16);
      }
      expect(s.cryoInversionHaloRatio, `cryo target=0 converged(${String(bad)})`).toBe(0);
      expect(s.slagBleedBandRatio, `slagBleed target=0 converged(${String(bad)})`).toBe(0);
    }

    // B) target = 1 (heat=20% inside [10%, 35%] cryo band, slagBleedActive=true)
    s.sim.turret.heat = maxHeat * 0.2;
    em.slagBleedActive = true;
    for (const bad of CORRUPT_RATIOS) {
      s.cryoInversionHaloRatio = bad;
      s.slagBleedBandRatio = bad;
      s.updateVisualEffects(16, 16, 0, 16);

      const expectedFirst = bad === 999 ? 1 : Math.min(1, 16 / 180);
      expect(
        s.cryoInversionHaloRatio,
        `cryo target=1 single-frame heal(${String(bad)})`,
      ).toBeCloseTo(expectedFirst, 12);
      expect(
        s.slagBleedBandRatio,
        `slagBleed target=1 single-frame heal(${String(bad)})`,
      ).toBeCloseTo(expectedFirst, 12);

      for (let f = 0; f < 12; f += 1) {
        s.updateVisualEffects(16, 16, 0, 16);
      }
      expect(s.cryoInversionHaloRatio, `cryo target=1 converged(${String(bad)})`).toBe(1);
      expect(s.slagBleedBandRatio, `slagBleed target=1 converged(${String(bad)})`).toBe(1);
    }

    // C) Normal smooth transition 0 -> 1 and 1 -> 0 bit-exact (step = 16 / 180)
    s.cryoInversionHaloRatio = 0;
    s.slagBleedBandRatio = 0;
    s.updateVisualEffects(16, 16, 0, 16);
    expect(s.cryoInversionHaloRatio).toBe(16 / 180);
    expect(s.slagBleedBandRatio).toBe(16 / 180);

    s.sim.turret.heat = maxHeat * 0.6;
    em.slagBleedActive = false;
    s.cryoInversionHaloRatio = 1;
    s.slagBleedBandRatio = 1;
    s.updateVisualEffects(16, 16, 0, 16);
    expect(s.cryoInversionHaloRatio).toBe(1 - 16 / 180);
    expect(s.slagBleedBandRatio).toBe(1 - 16 / 180);
  });
});

describe('R143-3 [P2] Zero-GC HUD upgrade phase, devJumpTag, and upgrade overlay header/badge caches', () => {
  it('1. renderHud() upgrade phase executes 0 steady-state string rebuilds across 30 frames, refreshes on dirty key changes/re-entry, and caches devJumpTag', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'upgrade';
    s.sim.tide = 4;
    s.sim.totalTides = 20;
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      { id: 'c0', name: '热锋', category: '炮体改造', summary: '伤害 +15%', description: '伤害 +15%', kind: 'card' },
      { id: 'c1', name: '冷芯', category: '散热循环', summary: '散热 +15%', description: '散热 +15%', kind: 'card' },
      { id: 'c2', name: '焦核', category: '火力增益', summary: '射速 +15%', description: '射速 +15%', kind: 'card' },
    ] as unknown as SimState['upgradeChoices'];
    s.devStartTide = null;

    s.resetHudThrottleCache();
    s.tideLabel.setTextCalls = 0;
    s.remainLabel.setTextCalls = 0;
    const setTextIfChangedSpy = vi.spyOn(s, 'setTextIfChanged');

    // Steady 30 frames in upgrade phase: tideLabel & remainLabel built/written ONCE on frame 1, 0 times on frames 2..30
    for (let f = 0; f < 30; f += 1) {
      s.renderHud();
    }
    const tideIfChangedCalls = setTextIfChangedSpy.mock.calls.filter(
      ([label]) => label === s.tideLabel,
    ).length;
    const remainIfChangedCalls = setTextIfChangedSpy.mock.calls.filter(
      ([label]) => label === s.remainLabel,
    ).length;

    expect(tideIfChangedCalls, 'upgrade steady 30 frames calls setTextIfChanged(tideLabel) once').toBe(1);
    expect(remainIfChangedCalls, 'upgrade steady 30 frames calls setTextIfChanged(remainLabel) once').toBe(1);
    expect(s.tideLabel.setTextCalls).toBe(1);
    expect(s.remainLabel.setTextCalls).toBe(1);
    expect(s.tideLabel.text).toBe('第 4 潮肃清 · 规则改写');
    expect(s.remainLabel.text).toBe('下一潮：第 5 / 20 潮');
    expect(s.uc.t).toBe(4);
    expect(s.uc.n).toBe(20);
    expect(s.uc.f).toBe(0);
    expect(s.uc.d).toBe(-2);

    // Dirty key 1: switch draft kind -> field_tuning refreshes immediately
    s.sim.activeDraftKind = 'field_tuning';
    s.renderHud();
    expect(s.tideLabel.text).toBe('第 4 潮肃清 · 野战整备');
    expect(s.uc.f).toBe(1);

    // Dirty key 2: switch tide refreshes both labels immediately
    s.sim.tide = 9;
    s.renderHud();
    expect(s.tideLabel.text).toBe('第 9 潮肃清 · 野战整备');
    expect(s.remainLabel.text).toBe('下一潮：第 10 / 20 潮');
    expect(s.uc.t).toBe(9);

    // Dirty key 3: devStartTide updates cached devJumpTag once and refreshes tideLabel immediately
    s.devStartTide = 7;
    s.renderHud();
    expect(s.uc.k).toBe(7);
    expect(s.uc.j).toBe(' [跳关 T7]');
    expect(s.tideLabel.text).toBe('第 9 潮·整备 [跳关 T7]');
    expect(s.uc.d).toBe(7);

    // Prove cached devJumpTag is reused without template reallocation when devStartTide is unchanged
    s.uc.j = ' [CACHED_TAG]';
    s.sim.tide = 10;
    s.renderHud();
    expect(s.tideLabel.text).toBe('第 10 潮·整备 [CACHED_TAG]');

    // Changing devStartTide invalidates cached devJumpTag and rebuilds exact tag
    s.devStartTide = 12;
    s.renderHud();
    expect(s.uc.k).toBe(12);
    expect(s.uc.j).toBe(' [跳关 T12]');
    expect(s.tideLabel.text).toBe('第 10 潮·整备 [跳关 T12]');

    // Leaving upgrade phase resets all 4 upgrade HUD dirty keys to -1
    s.sim.phase = 'combat';
    s.renderHud();
    expect(s.uc.t).toBe(-1);
    expect(s.uc.n).toBe(-1);
    expect(s.uc.f).toBe(-1);
    expect(s.uc.d).toBe(-1);
    expect(s.tideLabel.text).toBe('第 10 / 20 潮 [跳关 T12]');

    // Re-entering upgrade phase immediately refreshes labels
    s.sim.phase = 'upgrade';
    s.devStartTide = null;
    s.sim.activeDraftKind = 'rule_card';
    s.renderHud();
    expect(s.uc.k).toBeNull();
    expect(s.uc.j).toBe('');
    expect(s.tideLabel.text).toBe('第 10 潮肃清 · 规则改写');
    expect(s.remainLabel.text).toBe('下一潮：第 11 / 20 潮');

    // Leaving to intermission and resetHudThrottleCache both reset dirty keys to -1
    s.sim.phase = 'intermission';
    s.renderHud();
    expect(s.uc.t).toBe(-1);
    expect(s.uc.n).toBe(-1);
    expect(s.uc.f).toBe(-1);
    expect(s.uc.d).toBe(-1);

    s.sim.phase = 'upgrade';
    s.renderHud();
    expect(s.uc.t).toBe(10);
    s.resetHudThrottleCache();
    expect(s.uc.t).toBe(-1);
    expect(s.uc.n).toBe(-1);
    expect(s.uc.f).toBe(-1);
    expect(s.uc.d).toBe(-1);
  });

  it('2. upgrade overlay reuses cached upgradeHeader & static UPGRADE_BADGE_LABELS [1]..[4] during 12Hz Relic shimmer repaints', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'upgrade';
    s.sim.tide = 6;
    s.sim.totalTides = 20;
    s.sim.activeDraftKind = 'rule_card';
    s.upgradeInputLockMs = 0;
    s.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    s.prefersReducedMotion = false;
    s.sim.upgradeChoices = [
      {
        id: 'chassis-cryo-inversion-core',
        name: '逆温淬冷芯',
        category: '炮体改造',
        summary: '低热区间逆转增伤',
        description: '低热区间逆转增伤',
        kind: 'card',
      },
      {
        id: 'survival-emergency-bulkhead',
        name: '绝境铁闸',
        category: '防线生存',
        summary: '残血触发铁闸无敌',
        description: '残血触发铁闸无敌',
        kind: 'card',
      },
      {
        id: 'tide-volatile-ashfall',
        name: '硝灰爆燃潮',
        category: '潮汐异变',
        summary: '击杀触发硝灰爆燃',
        description: '击杀触发硝灰爆燃',
        kind: 'card',
      },
    ] as unknown as SimState['upgradeChoices'];

    // First render populates upgradeHeader cache & badge labels
    s.visualTimeMs = 100;
    s.renderOverlays();
    expect(s.upgradeHeader.text).toBe('第 6 潮肃清 · 三选一规则改写');
    expect(s.uc.o).toBe(6);
    expect(s.uc.s).toBe('三选一规则改写');
    expect(s.uc.x).toBe('第 6 潮肃清 · 三选一规则改写');
    expect(s.upgradeCardSlots[0]!.badgeText.text).toBe('[1]');
    expect(s.upgradeCardSlots[1]!.badgeText.text).toBe('[2]');
    expect(s.upgradeCardSlots[2]!.badgeText.text).toBe('[3]');

    // Advance 10 Relic 12Hz shimmer ticks (>83ms each) and verify real repaints occur with 0 header/badge setText churn
    const clearsBefore = s.overlayGfx.clearCalls;
    const headerSetCallsBefore = s.upgradeHeader.setTextCalls;
    const badgeCallsBefore = [
      s.upgradeCardSlots[0]!.badgeText.setTextCalls,
      s.upgradeCardSlots[1]!.badgeText.setTextCalls,
      s.upgradeCardSlots[2]!.badgeText.setTextCalls,
    ];

    for (let step = 0; step < 10; step += 1) {
      s.visualTimeMs += 100;
      s.renderOverlays();
    }
    expect(s.overlayGfx.clearCalls - clearsBefore, 'Relic 12Hz shimmer actually repainted 10 times').toBe(10);
    expect(s.upgradeHeader.setTextCalls).toBe(headerSetCallsBefore);
    expect(s.upgradeCardSlots[0]!.badgeText.setTextCalls).toBe(badgeCallsBefore[0]);
    expect(s.upgradeCardSlots[1]!.badgeText.setTextCalls).toBe(badgeCallsBefore[1]);
    expect(s.upgradeCardSlots[2]!.badgeText.setTextCalls).toBe(badgeCallsBefore[2]);

    // Prove upgradeHeader reuses cached uc.x reference during 12Hz repaint without reallocating
    s.uc.x = 'CACHED_HEADER_SENTINEL';
    s.visualTimeMs += 100;
    s.renderOverlays();
    expect(s.upgradeHeader.text).toBe('CACHED_HEADER_SENTINEL');

    // Resetting overlay cache clears header cache and next render rebuilds exact title
    s.resetUpgradeOverlayCache();
    expect(s.uc.o).toBe(-1);
    expect(s.uc.s).toBe('');
    expect(s.uc.x).toBe('');
    s.visualTimeMs += 100;
    s.renderOverlays();
    expect(s.upgradeHeader.text).toBe('第 6 潮肃清 · 三选一规则改写');

    // Switching to 4 choices & field tuning updates header text + 4th badge label cleanly
    s.sim.upgradeChoices = [
      ...s.sim.upgradeChoices,
      {
        id: 'tide-gravity-barricade-rig',
        name: '磁阻路障桩',
        category: '潮汐异变',
        summary: '阻滞前排推进',
        description: '阻滞前排推进',
        kind: 'card',
      },
    ] as unknown as SimState['upgradeChoices'];
    s.visualTimeMs += 100;
    s.renderOverlays();
    expect(s.upgradeHeader.text).toBe('第 6 潮肃清 · 四选一规则改写');
    expect(s.upgradeCardSlots[3]!.badgeText.text).toBe('[4]');

    s.sim.activeDraftKind = 'field_tuning';
    s.visualTimeMs += 100;
    s.renderOverlays();
    expect(s.upgradeHeader.text).toBe('第 6 潮肃清 · 野战整备');
    expect(s.uc.s).toBe('野战整备');

    // Verify module-level static UPGRADE_BADGE_LABELS constant is used in renderUpgradeOverlay (0 per-frame `[${i + 1}]` allocation)
    const sceneSource = readFileSync(
      resolve(process.cwd(), 'src/game/AshtideScene.ts'),
      'utf8',
    );
    expect(sceneSource).toContain(
      "const UPGRADE_BADGE_LABELS = ['[1]', '[2]', '[3]', '[4]'] as const;",
    );
    expect(sceneSource).toContain(
      'this.setTextIfChanged(slot.badgeText, UPGRADE_BADGE_LABELS[i] ?? `[${i + 1}]`);',
    );
  });
});
