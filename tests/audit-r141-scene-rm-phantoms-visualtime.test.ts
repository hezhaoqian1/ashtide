import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  OnboardingFlowController,
} from '../src/game/onboardingFlow.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { EntityLodTier } from '../src/render/hordeVisuals.ts';
import {
  CLIMAX_OUTRO_DETONATION_END_MS,
  type ClimaxVictoryOutroController,
} from '../src/render/victoryOutro.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  createSimState,
  turretDefToCreateSimOptions,
  type Asher,
  type SimState,
  type UpgradeChoiceView,
} from '../src/sim/index.ts';

type RecordedDraw =
  | {
      readonly kind: 'rect';
      readonly color: number;
      readonly alpha: number;
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    }
  | {
      readonly kind: 'tri';
      readonly color: number;
      readonly alpha: number;
      readonly x0: number;
      readonly y0: number;
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
    }
  | {
      readonly kind: 'circle';
      readonly color: number;
      readonly alpha: number;
      readonly x: number;
      readonly y: number;
      readonly r: number;
    };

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
    public color = 0;
    public alpha = 1;
    public clearCalls = 0;
    public nanCount = 0;
    public strokePathCalls = 0;
    public draws: RecordedDraw[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.clearCalls += 1;
      this.draws.length = 0;
      this.nanCount = 0;
      this.strokePathCalls = 0;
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
      this.color = color;
      this.alpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkNums(width, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h, this.alpha);
      this.draws.push({ kind: 'rect', color: this.color, alpha: this.alpha, x, y, w, h });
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
      this.checkNums(x, y, r, this.alpha);
      this.draws.push({ kind: 'circle', color: this.color, alpha: this.alpha, x, y, r });
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r);
      return this;
    }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x0, y0, x1, y1, x2, y2, this.alpha);
      this.draws.push({
        kind: 'tri',
        color: this.color,
        alpha: this.alpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
      return this;
    }
    public strokeTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x0, y0, x1, y1, x2, y2);
      return this;
    }
    public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
      this.checkNums(x0, y0, x1, y1);
      return this;
    }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(x: number, y: number): this { this.checkNums(x, y); return this; }
    public lineTo(x: number, y: number): this { this.checkNums(x, y); return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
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
  strokePathCalls: number;
  draws: RecordedDraw[];
  clear(): SpyGfxInst;
}

interface BanishedPhantomProbe {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  alpha: number;
  vx: number;
  vy: number;
  phase: number;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  worldGfx: SpyGfxInst;
  overlayGfx: SpyGfxInst;
  onboardingFlow: OnboardingFlowController;
  banishedAsherPhantoms: BanishedPhantomProbe[];
  activeBanishedPhantomCount: number;
  climaxVictoryOutro: ClimaxVictoryOutroController;
  lastUpgradeOverlayRelicSheenTick: number;
  renderInterp: { snap(sim: SimState): void };
  updateVisualEffects(rawDtMs: number, effDtMs: number, alpha: number, strobeDtMs?: number): void;
  renderOverlays(): void;
  resetUpgradeOverlayCache(): void;
  drawTetherAnchorHalo(
    g: SpyGfxInst,
    asher: Asher,
    drawX: number,
    drawY: number,
    flashVisible: boolean,
  ): void;
  drawBossGroundLayer(
    g: SpyGfxInst,
    asher: Asher,
    renderX: number,
    renderY: number,
    flashVisible: boolean,
    renderAlpha?: number,
    corridorLaneX?: number,
    partingIntensity?: number,
    escortCandidates?: readonly Asher[],
    passMode?: 'both' | 'backing' | 'core',
  ): void;
  drawAsher(
    g: SpyGfxInst,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: EntityLodTier,
    skipGroundAura?: boolean,
    squashX?: number,
    squashY?: number,
  ): void;
  events: { emit(ev: string): void };
}

const activeScenes: AshtideScene[] = [];

function mountScene(turretId: TurretId = 'ashrain'): { scene: AshtideScene; s: SceneProbe } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneProbe;
  const spec = TURRET_BY_ID[turretId];
  s.sim = createSimState(9141, turretDefToCreateSimOptions(spec));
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
  s.visualTimeMs = 0;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeAsher(overrides: Partial<Asher>): Asher {
  return {
    id: 11,
    kind: 'ash-crawler',
    name: '灰爬者',
    archetype: 'crawler',
    x: 270,
    y: 360,
    vx: 0,
    vy: 36,
    radius: 16,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 36,
    contactDamage: 5,
    reward: 1,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function clampVal(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneProbe).events.emit('shutdown');
  }
});

describe('R141-2 [P2] Climax victory outro banishedAsherPhantoms respects reducedMotion', () => {
  interface PhantomSeed {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly alpha: number;
    readonly vx: number;
    readonly vy: number;
    readonly phase: number;
  }

  const SEEDS: readonly PhantomSeed[] = [
    { x: 180, y: 420, radius: 14, alpha: 0.85, vx: -16, vy: -44, phase: 0.35 },
    { x: 270, y: 360, radius: 18, alpha: 0.85, vx: 12, vy: -58, phase: 1.46 },
    { x: 360, y: 490, radius: 12, alpha: 0.85, vx: 22, vy: -38, phase: 2.91 },
  ];

  function seedPhantoms(s: SceneProbe): void {
    for (let i = 0; i < s.banishedAsherPhantoms.length; i += 1) {
      const slot = s.banishedAsherPhantoms[i]!;
      const seed = SEEDS[i];
      if (seed) {
        slot.active = true;
        slot.x = seed.x;
        slot.y = seed.y;
        slot.radius = seed.radius;
        slot.alpha = seed.alpha;
        slot.vx = seed.vx;
        slot.vy = seed.vy;
        slot.phase = seed.phase;
      } else {
        slot.active = false;
        slot.alpha = 0;
      }
    }
    s.activeBanishedPhantomCount = SEEDS.length;
  }

  it('freezes x/y/vy/phase in place and monotonically fades alpha to clean recycle under accessibility.reducedMotion=true and prefersReducedMotion=true', () => {
    const rmModes: ReadonlyArray<{
      readonly label: string;
      readonly a11yRm: boolean;
      readonly osRm: boolean;
      readonly enterRecedeAct: boolean;
      readonly expectedFadeRate: number;
    }> = [
      {
        label: 'accessibility.reducedMotion=true (Act 1 fadeRate=0.24)',
        a11yRm: true,
        osRm: false,
        enterRecedeAct: false,
        expectedFadeRate: 0.24,
      },
      {
        label: 'prefersReducedMotion=true (Act 2 tide_recede fadeRate=0.52)',
        a11yRm: false,
        osRm: true,
        enterRecedeAct: true,
        expectedFadeRate: 0.52,
      },
    ];

    for (const mode of rmModes) {
      const { s } = mountScene('ashrain');
      s.sim.phase = 'victory';
      s.accessibility = { ...s.accessibility, reducedMotion: mode.a11yRm };
      s.prefersReducedMotion = mode.osRm;
      s.climaxVictoryOutro.start(true, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
      });
      if (mode.enterRecedeAct) {
        let rem = CLIMAX_OUTRO_DETONATION_END_MS + 40;
        while (rem > 0) {
          const step = Math.min(rem, 50);
          s.climaxVictoryOutro.update(step, {
            flashEnabled: true,
            flashIntensity: 1,
            reducedMotion: true,
          });
          rem -= step;
        }
        expect(s.climaxVictoryOutro.getSnapshot().act, mode.label).toBe('tide_recede');
      }

      seedPhantoms(s);

      // Step 5 frames at 50ms: verify zero drift on x/y/vy/phase and exact monotonic alpha fade
      const dtMs = 50;
      const dtSec = dtMs * 0.001;
      for (let step = 1; step <= 5; step += 1) {
        const prevAlphas = SEEDS.map((_, idx) => s.banishedAsherPhantoms[idx]!.alpha);
        s.updateVisualEffects(dtMs, dtMs, 1, dtMs);
        expect(s.activeBanishedPhantomCount, `${mode.label} step ${step} active count`).toBe(
          SEEDS.length,
        );
        for (let i = 0; i < SEEDS.length; i += 1) {
          const ph = s.banishedAsherPhantoms[i]!;
          const seed = SEEDS[i]!;
          expect(ph.active, `${mode.label} slot ${i} step ${step} active`).toBe(true);
          expect(ph.x, `${mode.label} slot ${i} step ${step} x stationary`).toBe(seed.x);
          expect(ph.y, `${mode.label} slot ${i} step ${step} y stationary`).toBe(seed.y);
          expect(ph.vy, `${mode.label} slot ${i} step ${step} vy stationary`).toBe(seed.vy);
          expect(ph.phase, `${mode.label} slot ${i} step ${step} phase stationary`).toBe(seed.phase);
          expect(ph.alpha, `${mode.label} slot ${i} step ${step} alpha monotonic`).toBeLessThan(
            prevAlphas[i]!,
          );
          if (!mode.enterRecedeAct && step <= 2) {
            expect(ph.alpha).toBeCloseTo(prevAlphas[i]! - mode.expectedFadeRate * dtSec, 9);
          }
        }
      }

      // Continue stepping until all phantoms fade below 0.02 and recycle cleanly
      let guardSteps = 0;
      while (s.activeBanishedPhantomCount > 0 && guardSteps < 200) {
        s.updateVisualEffects(50, 50, 1, 50);
        guardSteps += 1;
      }
      expect(s.activeBanishedPhantomCount, `${mode.label} drains to 0`).toBe(0);
      expect(guardSteps, `${mode.label} finishes in bounded steps`).toBeLessThan(120);
      for (let i = 0; i < SEEDS.length; i += 1) {
        const ph = s.banishedAsherPhantoms[i]!;
        const seed = SEEDS[i]!;
        expect(ph.active, `${mode.label} slot ${i} recycled`).toBe(false);
        expect(ph.alpha, `${mode.label} slot ${i} alpha zeroed`).toBe(0);
        expect(ph.x, `${mode.label} slot ${i} final x unchanged`).toBe(seed.x);
        expect(ph.y, `${mode.label} slot ${i} final y unchanged`).toBe(seed.y);
        expect(ph.vy, `${mode.label} slot ${i} final vy unchanged`).toBe(seed.vy);
        expect(ph.phase, `${mode.label} slot ${i} final phase unchanged`).toBe(seed.phase);
      }
    }
  });

  it('preserves bit-exact sinusoidal drift and rising acceleration when reducedMotion=false', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'victory';
    s.accessibility = { ...s.accessibility, reducedMotion: false };
    s.prefersReducedMotion = false;
    s.climaxVictoryOutro.start(true, {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    let rem = CLIMAX_OUTRO_DETONATION_END_MS + 40;
    while (rem > 0) {
      const step = Math.min(rem, 50);
      s.climaxVictoryOutro.update(step, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
      });
      rem -= step;
    }
    expect(s.climaxVictoryOutro.getSnapshot().act).toBe('tide_recede');

    seedPhantoms(s);

    // Track exact reference simulation in parallel
    const ref = SEEDS.map((seed) => ({ ...seed }));
    const dtMs = 40;
    const dtSec = dtMs * 0.001;
    const fadeRate = 0.52;

    for (let step = 1; step <= 6; step += 1) {
      s.updateVisualEffects(dtMs, dtMs, 1, dtMs);
      for (let i = 0; i < ref.length; i += 1) {
        const r = ref[i]!;
        r.phase += dtSec * 3.2;
        r.x = clampVal(r.x + (r.vx + Math.sin(r.phase) * 18) * dtSec, ROAD_LEFT + 6, ROAD_RIGHT - 6);
        r.y += r.vy * dtSec;
        r.vy -= 18 * dtSec;
        r.alpha -= fadeRate * dtSec;

        const ph = s.banishedAsherPhantoms[i]!;
        expect(ph.active, `RM=false slot ${i} step ${step} active`).toBe(true);
        expect(ph.phase, `RM=false slot ${i} step ${step} phase bit-exact`).toBe(r.phase);
        expect(ph.x, `RM=false slot ${i} step ${step} x bit-exact`).toBe(r.x);
        expect(ph.y, `RM=false slot ${i} step ${step} y bit-exact`).toBe(r.y);
        expect(ph.vy, `RM=false slot ${i} step ${step} vy bit-exact`).toBe(r.vy);
        expect(ph.alpha, `RM=false slot ${i} step ${step} alpha bit-exact`).toBe(r.alpha);
      }
    }

    // Non-vacuous check: phantoms genuinely drifted horizontally, rose upward, accelerated, and advanced phase
    for (let i = 0; i < SEEDS.length; i += 1) {
      const ph = s.banishedAsherPhantoms[i]!;
      const seed = SEEDS[i]!;
      expect(ph.x).not.toBe(seed.x);
      expect(ph.y).toBeLessThan(seed.y);
      expect(ph.vy).toBeLessThan(seed.vy);
      expect(ph.phase).toBeGreaterThan(seed.phase);
    }
  });
});

describe('R141-3 [P2] Upgrade overlay relicSheenTick uses resolveSafeVisualTimeMs()', () => {
  const RELIC_CHOICES: UpgradeChoiceView[] = [
    {
      id: 'relic_audit_141',
      name: '炉心遗物',
      category: '机制',
      summary: '重铸炮管',
      archetype: 'thermal',
      rarity: 'relic',
    },
    {
      id: 'common_audit_141',
      name: '热锋校准',
      category: '火力',
      summary: '伤害 +15%',
      archetype: 'thermal',
      rarity: 'common',
    },
  ];

  function setupRelicUpgradeScene(): SceneProbe {
    const { s } = mountScene('ashrain');
    s.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    s.prefersReducedMotion = false;
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = RELIC_CHOICES;
    s.onboardingFlow = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
      disabled: true,
    });
    return s;
  }

  it('prevents 60Hz cache avalanche on NaN / ±Infinity / ±1e15 and clamps relicSheenTick to 0', () => {
    const s = setupRelicUpgradeScene();
    const corruptTimes = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e15,
      -1e15,
    ] as const;

    for (const bad of corruptTimes) {
      s.resetUpgradeOverlayCache();
      s.visualTimeMs = bad;
      s.renderOverlays();

      expect(s.overlayGfx.nanCount, `first render(${String(bad)}) 0 NaN`).toBe(0);
      expect(s.overlayGfx.strokePathCalls, `first render(${String(bad)}) 0 strokePath`).toBe(0);
      expect(
        s.lastUpgradeOverlayRelicSheenTick,
        `relicSheenTick(${String(bad)}) clamped to 0 matching cardFaceVisuals |t|<=1e12`,
      ).toBe(0);

      const clearsAfterFirst = s.overlayGfx.clearCalls;
      // 6 consecutive frames at identical corrupt timestamp: MUST be 100% cache hit (0 extra clears)
      for (let frame = 0; frame < 6; frame += 1) {
        s.visualTimeMs = bad;
        s.renderOverlays();
      }
      expect(
        s.overlayGfx.clearCalls - clearsAfterFirst,
        `6 consecutive frames at ${String(bad)} must produce 0 overlayGfx.clear() delta`,
      ).toBe(0);

      // 6 advancing frames (+100ms per frame) for out-of-range finite magnitudes (±1e15): MUST stay locked at tick 0 with 0 redraws
      if (Number.isFinite(bad)) {
        for (let frame = 1; frame <= 6; frame += 1) {
          s.visualTimeMs = bad + frame * 100;
          s.renderOverlays();
        }
        expect(
          s.overlayGfx.clearCalls - clearsAfterFirst,
          `6 advancing frames from ${String(bad)} (+100ms/frame) must remain cache-hit at tick 0`,
        ).toBe(0);
        expect(s.lastUpgradeOverlayRelicSheenTick).toBe(0);
      }
    }

    // Switching from valid t=0 directly across all 5 corrupt values yields strictly 0 redraws
    s.resetUpgradeOverlayCache();
    s.visualTimeMs = 0;
    s.renderOverlays();
    const baselineClears = s.overlayGfx.clearCalls;
    for (const bad of corruptTimes) {
      s.visualTimeMs = bad;
      s.renderOverlays();
    }
    expect(
      s.overlayGfx.clearCalls - baselineClears,
      'transitioning from t=0 to NaN/±Inf/±1e15 must hit cache with 0 redraws',
    ).toBe(0);
  });

  it('preserves normal 0..10_000ms 12Hz Math.floor(t/83) cache quantization and redraws', () => {
    const s = setupRelicUpgradeScene();
    s.resetUpgradeOverlayCache();

    // First frame at t=0
    s.visualTimeMs = 0;
    s.renderOverlays();
    expect(s.lastUpgradeOverlayRelicSheenTick).toBe(0);
    let expectedClears = s.overlayGfx.clearCalls;

    // Same 83ms bucket (40ms, 82ms) -> cache hit (0 redraws)
    for (const sameBucketMs of [40, 82]) {
      s.visualTimeMs = sameBucketMs;
      s.renderOverlays();
      expect(s.lastUpgradeOverlayRelicSheenTick).toBe(0);
      expect(s.overlayGfx.clearCalls, `t=${sameBucketMs} stays in tick 0 bucket`).toBe(expectedClears);
    }

    // Advancing across distinct 83ms buckets across 0..10_000ms -> exactly +1 redraw per new bucket
    const bucketCheckpoints = [83, 166, 415, 1000, 2490, 4980, 9960, 10_000] as const;
    let prevTick = 0;
    for (const tMs of bucketCheckpoints) {
      const expectedTick = Math.floor(tMs / 83);
      s.visualTimeMs = tMs;
      s.renderOverlays();
      if (expectedTick !== prevTick) {
        expectedClears += 1;
        prevTick = expectedTick;
      }
      expect(s.lastUpgradeOverlayRelicSheenTick, `t=${tMs} tick`).toBe(expectedTick);
      expect(s.overlayGfx.clearCalls, `t=${tMs} clearCalls`).toBe(expectedClears);
      expect(s.overlayGfx.nanCount, `t=${tMs} 0 NaN`).toBe(0);
      expect(s.overlayGfx.strokePathCalls, `t=${tMs} 0 strokePath`).toBe(0);
    }

    // Verify 10_000ms same-bucket follow-up (10_040ms -> floor(10040/83)=120 === floor(10000/83)=120) hits cache
    expect(Math.floor(10_040 / 83)).toBe(Math.floor(10_000 / 83));
    s.visualTimeMs = 10_040;
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(expectedClears);
  });
});

describe('R141-4 [P2] 6 Math.sin(visualTimeMs) call sites route through resolveSafeVisualTimeMs()', () => {
  const EXTREME_TIMES = [
    1e15,
    1e308,
    Number.MAX_VALUE,
    -1e15,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ] as const;

  const NORMAL_TIMES = [100, 350, 1250, 2750, 5000] as const;

  function verifyVisualTimeSite(
    label: string,
    s: SceneProbe,
    renderAtCurrentTime: () => void,
  ): {
    readonly zeroDraws: readonly RecordedDraw[];
    readonly normalSnapshots: readonly (readonly RecordedDraw[])[];
  } {
    const capture = (tMs: number, tag: string): RecordedDraw[] => {
      s.visualTimeMs = tMs;
      s.worldGfx.clear();
      renderAtCurrentTime();
      expect(s.worldGfx.nanCount, `${label} @ ${tag}: 0 NaN geometry`).toBe(0);
      expect(s.worldGfx.strokePathCalls, `${label} @ ${tag}: 0 strokePath`).toBe(0);
      expect(s.worldGfx.draws.length, `${label} @ ${tag}: non-empty draws`).toBeGreaterThan(0);
      return [...s.worldGfx.draws];
    };

    const zeroDraws = capture(0, 'baseline t=0');

    for (const extreme of EXTREME_TIMES) {
      const extDraws = capture(extreme, `extreme ${String(extreme)}`);
      expect(
        extDraws,
        `${label} @ ${String(extreme)} must strictly match visualTimeMs=0 draw-for-draw`,
      ).toEqual(zeroDraws);
    }

    const normalSnapshots: RecordedDraw[][] = [];
    for (const tMs of NORMAL_TIMES) {
      const snapA = capture(tMs, `normal t=${tMs}`);
      const snapB = capture(tMs, `normal repeat t=${tMs}`);
      expect(snapA, `${label} @ t=${tMs} bit-exact deterministic`).toEqual(snapB);
      normalSnapshots.push(snapA);
    }

    // Non-vacuous check: normal 100..5000ms pulsation/stride genuinely changes drawn geometry/alpha
    const distinctCount = new Set(normalSnapshots.map((sn) => JSON.stringify(sn))).size;
    expect(
      distinctCount,
      `${label}: normal 100..5000ms timestamps must exhibit active pulsation/stride`,
    ).toBeGreaterThanOrEqual(2);

    return { zeroDraws, normalSnapshots };
  }

  it('1. kiln-ram swarm_lod pre-enrage pulse clamps |t|>1e12 & non-finite to 0 and keeps 100..5000ms pulsation', () => {
    const { s } = mountScene('ashrain');
    const kilnRam = makeAsher({
      id: 101,
      kind: 'kiln-ram',
      name: '窑撞兽',
      archetype: 'armored',
      radius: 20,
      x: 270,
      y: 340,
      hp: 58,
      maxHp: 100,
      enraged: false,
    });

    verifyVisualTimeSite('kiln-ram swarm_lod pre-enrage', s, () => {
      s.drawAsher(s.worldGfx, kilnRam, kilnRam.x, kilnRam.y, 90, 'swarm_lod');
    });
  });

  it('2. cinder-brood swarm_lod imminent-rupture pulse clamps |t|>1e12 & non-finite to 0 and keeps 100..5000ms pulsation', () => {
    const { s } = mountScene('ashrain');
    const cinderBrood = makeAsher({
      id: 102,
      kind: 'cinder-brood',
      name: '烬巢母',
      archetype: 'splitter',
      radius: 20,
      x: 270,
      y: 350,
      hp: 35,
      maxHp: 100,
      shield: 0,
      maxShield: 40,
      splitIntoId: 'ash-mite',
      splitCount: 3,
    });

    verifyVisualTimeSite('cinder-brood swarm_lod imminent-rupture', s, () => {
      s.drawAsher(s.worldGfx, cinderBrood, cinderBrood.x, cinderBrood.y, 90, 'swarm_lod');
    });
  });

  it('3. scorch-hexer swarm_lod charge pulse clamps |t|>1e12 & non-finite to 0 and keeps 100..5000ms pulsation', () => {
    const { s } = mountScene('ashrain');
    const stopRange = 260;
    const scorchHexer = makeAsher({
      id: 103,
      kind: 'scorch-hexer',
      name: '灼咒者',
      archetype: 'spitter',
      radius: 17,
      x: 270,
      y: DEFENSE_LINE_Y - stopRange,
      hp: 80,
      maxHp: 80,
      stopRange,
      rangedCooldownTicks: 10,
      rangedAttackIntervalTicks: 60,
      turretHeatOnHit: 10,
    });

    verifyVisualTimeSite('scorch-hexer swarm_lod charge', s, () => {
      s.drawAsher(s.worldGfx, scorchHexer, scorchHexer.x, scorchHexer.y, 90, 'swarm_lod');
    });
  });

  it('4. drawTetherAnchorHalo pulse clamps |t|>1e12 & non-finite to 0 and keeps bit-exact 100..5000ms alpha pulse', () => {
    const { s } = mountScene('ashrain');
    const escort = makeAsher({
      id: 7,
      kind: 'ash-crawler',
      radius: 18,
      x: 270,
      y: 360,
    });

    const { normalSnapshots } = verifyVisualTimeSite('drawTetherAnchorHalo', s, () => {
      s.drawTetherAnchorHalo(s.worldGfx, escort, escort.x, escort.y, true);
    });

    // Verify exact pulse alpha formula at t=100ms matches bit-exact OVERHEAT_PULSE_RAD_PER_MS (0.0115)
    const expectedPulse100 = 0.5 + 0.5 * Math.sin(100 * 0.0115 + escort.id);
    const expectedHaloAlpha100 = clampVal(
      0.82 + (0.02 + 0.12 * (0.45 + 0.55 * expectedPulse100)) * 1,
      0.82,
      0.98,
    );
    const snap100 = normalSnapshots[0]!;
    const brightDiamondDraws = snap100.filter((d) => d.color === 0x7dd3fc);
    expect(brightDiamondDraws.length).toBeGreaterThan(0);
    expect(brightDiamondDraws[0]!.alpha).toBe(expectedHaloAlpha100);
  });

  it('5. drawBossGroundLayer stride phase clamps |t|>1e12 & non-finite to 0 and keeps 100..5000ms stride sway', () => {
    const { s } = mountScene('ashrain');
    const boss = makeAsher({
      id: 42,
      kind: 'tidebringer-veilcaster',
      name: '灰幕铸潮者',
      archetype: 'warden',
      tidebringerId: 'tidebringer-veilcaster',
      isBoss: true,
      formIndex: 1,
      entranceComplete: true,
      radius: 34,
      x: 270,
      y: 360,
      vy: 28,
      hp: 500,
      maxHp: 500,
      escortAuraRadius: 96,
      escortDamageReduction: 0.35,
    });

    verifyVisualTimeSite('drawBossGroundLayer stride', s, () => {
      s.drawBossGroundLayer(s.worldGfx, boss, boss.x, boss.y, true, 1, 0, 0, []);
    });
  });

  it('6. drawAsher stride phase and Warden corePulse clamp |t|>1e12 & non-finite to 0 and keep 100..5000ms animation', () => {
    const { s } = mountScene('ashrain');

    // 6a. Non-Boss standard crawler stride phase in drawAsher
    const crawler = makeAsher({
      id: 9,
      kind: 'ash-crawler',
      archetype: 'crawler',
      radius: 16,
      x: 270,
      y: 360,
      vy: 40,
      hp: 60,
      maxHp: 60,
    });
    verifyVisualTimeSite('drawAsher non-Boss stride', s, () => {
      s.drawAsher(s.worldGfx, crawler, crawler.x, crawler.y, 12, 'standard', true);
    });

    // 6b. Moving Warden Boss (stride + corePulse combined)
    const movingWarden = makeAsher({
      id: 42,
      kind: 'tidebringer-veilcaster',
      name: '灰幕铸潮者',
      archetype: 'warden',
      tidebringerId: 'tidebringer-veilcaster',
      isBoss: true,
      formIndex: 1,
      entranceComplete: true,
      radius: 34,
      x: 270,
      y: 360,
      vy: 28,
      hp: 500,
      maxHp: 500,
    });
    verifyVisualTimeSite('drawAsher moving Warden (stride + corePulse)', s, () => {
      s.drawAsher(s.worldGfx, movingWarden, movingWarden.x, movingWarden.y, 1, 'elite', true);
    });

    // 6c. Stationary Warden Boss (vy=0 -> stride strictly 0, isolating Warden corePulse alone)
    const stationaryWarden = makeAsher({
      id: 42,
      kind: 'tidebringer-veilcaster',
      name: '灰幕铸潮者',
      archetype: 'warden',
      tidebringerId: 'tidebringer-veilcaster',
      isBoss: true,
      formIndex: 1,
      entranceComplete: true,
      radius: 34,
      x: 270,
      y: 360,
      vy: 0,
      hp: 500,
      maxHp: 500,
    });
    const { normalSnapshots } = verifyVisualTimeSite('drawAsher stationary Warden corePulse', s, () => {
      s.drawAsher(s.worldGfx, stationaryWarden, stationaryWarden.x, stationaryWarden.y, 1, 'elite', true);
    });

    // Verify exact Warden Form 1 corePulse alpha at t=100ms (0.55 + 0.25 * (0.35 + 0.65 * (0.5 + 0.5 * sin(100 * 0.0115 + id))))
    const expectedCorePulse100 =
      0.35 + 0.65 * (0.5 + 0.5 * Math.sin(100 * 0.0115 + stationaryWarden.id));
    const expectedCoreAlpha100 = 0.55 + 0.25 * expectedCorePulse100;
    const snap100 = normalSnapshots[0]!;
    const coreDiskDraws = snap100.filter((d) => d.color === 0x38bdf8);
    expect(coreDiskDraws.length).toBeGreaterThan(0);
    expect(coreDiskDraws[0]!.alpha).toBe(expectedCoreAlpha100);
  });
});
