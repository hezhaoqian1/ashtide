import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import { THROTTLE_SWITCH_FLASH_MS } from '../src/render/throttleRedline.ts';
import { TURRET_BY_ID } from '../src/data/index.ts';
import { EXPANSION_CARD_BY_ID } from '../src/data/cardsExpansion.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type AsherSpec,
  type SimEvent,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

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
    public currentFillColor = 0;
    public currentFillAlpha = 1;
    public recordTriangles = false;
    public strokePathCalls = 0;
    public readonly triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }> = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.triangles.length = 0;
      this.strokePathCalls = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.currentFillColor = color;
      this.currentFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(
      x0 = 0,
      y0 = 0,
      x1 = 0,
      y1 = 0,
      x2 = 0,
      y2 = 0,
    ): this {
      if (this.recordTriangles) {
        this.triangles.push({
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
        });
      }
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { this.strokePathCalls += 1; return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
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
        dispatch: (type: string, ev: unknown) => {
          for (const fn of [...(this.canvasListeners.get(type) ?? [])]) {
            fn(ev);
          }
        },
      },
    };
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

import {
  AshtideScene,
  computeOverheatReticleLabelY,
  type OverheatReticleLabelLayoutParams,
} from '../src/game/AshtideScene.ts';

type SceneProbe = InstanceType<typeof MockSceneBase> & {
  sim: SimState;
  aimX: number;
  aimY: number;
  armoryOpen: boolean;
  pendingThrottleDelta: number;
  lastKnownThrottleTier: number | null;
  throttleSwitchFlashMs: number;
  reticleThrottleShiftMs: number;
  reticleThrottleShiftDir: -1 | 0 | 1;
  reticleHitConfirmMs: number;
  reticleHitConfirmTotalMs: number;
  reticleHitConfirmKind: 0 | 1 | 2 | 3 | 4 | 5;
  prefersReducedMotion: boolean;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  fxGfx: {
    recordTriangles: boolean;
    strokePathCalls: number;
    clear(): void;
    triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }>;
  };
  queueThrottleDelta(delta: number): void;
  capturePreStepAsherSnapshots(): void;
  consumeSimEvents(events: readonly SimEvent[], overheatedBeforeTick?: boolean): boolean;
  renderWorld(alpha?: number): void;
};

function makeStaticTideProvider(
  spec: AsherSpec,
  options: { readonly count: number; readonly startDelayTicks: number },
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `R66 第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 60,
    groups: [
      {
        spec,
        count: options.count,
        spawnIntervalTicks: 60,
        startDelayTicks: options.startDelayTicks,
        laneX: [TURRET_X],
      },
    ],
  });
}

function getCasingBypassShieldPortionFromSsot(): number {
  const card = EXPANSION_CARD_BY_ID['ballistics-casing-bypass'];
  const effect = card?.ruleHook.effects.find((eff) => eff.kind === 'casing_bypass_core');
  if (!effect || effect.kind !== 'casing_bypass_core') {
    throw new Error('Missing casing_bypass_core SSOT effect on ballistics-casing-bypass');
  }
  return 1 - effect.shieldBypassRatio;
}

function makeBreachfangBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9201,
    kind: 'tidebringer-breachfang',
    name: '执潮者 · 蚀壁',
    tidebringerId: 'tidebringer-breachfang',
    archetype: 'warden',
    isBoss: true,
    formIndex: 1,
    x: TURRET_X,
    y: TURRET_Y - 120,
    vx: 0,
    vy: 0,
    radius: 48,
    hp: 1236, // maxHp=1900 -> P2 gate = Math.ceil(1900 * 0.65) = 1235, shieldGranted = Math.round(1900 * 0.05) = 95
    maxHp: 1900,
    shield: 10,
    maxShield: 266,
    shieldDamageReduction: 0,
    armor: 0,
    hardness: 0.35,
    speed: 0,
    contactDamage: 20,
    reward: 0,
    hitFlashMs: 0,
    entranceComplete: true,
    phaseTransitionTicks: 0,
    ...overrides,
  };
}

function makeIronspineBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9205,
    kind: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    tidebringerId: 'tidebringer-ironspine',
    archetype: 'warden',
    isBoss: true,
    formIndex: 1,
    x: TURRET_X,
    y: TURRET_Y - 120,
    vx: 0,
    vy: 0,
    radius: 38,
    hp: 370, // maxHp=560 -> P2 gate = Math.ceil(560 * 0.65) = 364, P2 shieldGrantRatio = 0 (shieldGranted = 0)
    maxHp: 560,
    shield: 50,
    maxShield: 157,
    shieldDamageReduction: 0.48,
    armor: 0,
    hardness: 0.9,
    speed: 0,
    contactDamage: 35,
    reward: 65,
    hitFlashMs: 0,
    entranceComplete: true,
    phaseTransitionTicks: 0,
    ...overrides,
  };
}

function setupMockWindowAndDocument(): void {
  const windowListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const docListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  (globalThis as unknown as { window: unknown }).window = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    location: { search: '?seed=6601' },
    addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
      let set = windowListeners.get(ev);
      if (!set) {
        set = new Set();
        windowListeners.set(ev, set);
      }
      set.add(fn);
    },
    removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
      windowListeners.get(ev)?.delete(fn);
    },
  };
  (globalThis as unknown as { document: unknown }).document = {
    hidden: false,
    addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
      let set = docListeners.get(ev);
      if (!set) {
        set = new Set();
        docListeners.set(ev, set);
      }
      set.add(fn);
    },
    removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
      docListeners.get(ev)?.delete(fn);
    },
  };
}

function makeMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeHorizontalOverlaps(params: OverheatReticleLabelLayoutParams): {
  calloutHorizOverlap: boolean;
  bossHorizOverlap: boolean;
  bossTopClearY: number;
  bossBottomClearY: number;
  calloutClearPx: number;
  upperY: number;
} {
  const safeReticleX = Number.isFinite(params.reticleX) ? params.reticleX : 270;
  const labelX = Math.max(46, Math.min(540 - 46, safeReticleX));
  const labelHalfW = Number.isFinite(params.labelHalfW) ? Math.max(0, params.labelHalfW) : 40;
  const calloutHalfW = Number.isFinite(params.calloutHalfW) ? Math.max(0, params.calloutHalfW) : 52;
  const sweepCalloutDodgeX = Math.max(100, calloutHalfW + labelHalfW + 6);
  const calloutHorizOverlap =
    params.calloutActive &&
    Number.isFinite(params.calloutX) &&
    Number.isFinite(params.calloutY) &&
    Math.abs(labelX - params.calloutX) < sweepCalloutDodgeX;
  const bossHalfW = params.bossVisualRadius + labelHalfW + 8;
  const bossHorizOverlap =
    params.bossActive &&
    Number.isFinite(params.bossX) &&
    Number.isFinite(params.bossY) &&
    Number.isFinite(params.bossVisualRadius) &&
    params.bossVisualRadius > 0 &&
    Math.abs(labelX - params.bossX) < bossHalfW;
  const bossTopClearY = params.bossY - params.bossVisualRadius - 16;
  const bossBottomClearY = params.bossY + params.bossVisualRadius + 16;
  const calloutClearPx = bossHorizOverlap ? 24 : 22;
  const upperY = params.maxY;
  return {
    calloutHorizOverlap,
    bossHorizOverlap,
    bossTopClearY,
    bossBottomClearY,
    calloutClearPx,
    upperY,
  };
}

function isStrictCleanForParams(y: number, params: OverheatReticleLabelLayoutParams): boolean {
  const {
    calloutHorizOverlap,
    bossHorizOverlap,
    bossTopClearY,
    bossBottomClearY,
    calloutClearPx,
    upperY,
  } = computeHorizontalOverlaps(params);
  if (!Number.isFinite(y) || y < params.minY || y > upperY) {
    return false;
  }
  if (params.bossWarnVisible && y > params.warnAvoidTop && y < 298) {
    return false;
  }
  if (params.hintActive && Math.abs(y - params.hintY) < 22) {
    return false;
  }
  if (calloutHorizOverlap && Math.abs(y - params.calloutY) < calloutClearPx) {
    return false;
  }
  if (bossHorizOverlap && y > bossTopClearY && y < bossBottomClearY) {
    return false;
  }
  if (Math.abs(y - params.reticleY) < 24) {
    return false;
  }
  return true;
}

function computeBestStrictCleanDist(params: OverheatReticleLabelLayoutParams): number {
  const {
    calloutHorizOverlap,
    bossHorizOverlap,
    bossTopClearY,
    bossBottomClearY,
    calloutClearPx,
  } = computeHorizontalOverlaps(params);
  const searchUpperY = bossHorizOverlap
    ? Math.max(params.minY, Math.min(params.maxY, params.bossMaxY))
    : params.maxY;
  const endpoints = [
    params.minY,
    searchUpperY,
    params.reticleY - 24,
    params.reticleY + 24,
    ...(params.bossWarnVisible ? [params.warnAvoidTop, 298] : []),
    ...(params.hintActive ? [params.hintY - 22, params.hintY + 22] : []),
    ...(calloutHorizOverlap
      ? [params.calloutY - calloutClearPx, params.calloutY + calloutClearPx]
      : []),
    ...(bossHorizOverlap ? [bossTopClearY, bossBottomClearY] : []),
  ];
  let best = Number.POSITIVE_INFINITY;
  for (const c of endpoints) {
    if (c <= searchUpperY && isStrictCleanForParams(c, params)) {
      const dist = Math.abs(c - params.reticleY);
      if (dist < best) {
        best = dist;
      }
    }
  }
  return best;
}

describe('R66-D3 [P1]: consumeSimEvents Boss shield shatter + same-tick phase re-shield classification', () => {
  beforeEach(() => {
    setupMockWindowAndDocument();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies real stepSim() #25 Casing Bypass Boss shield shatter + synchronous P1->P2 re-shield (95) as Tier 4 (130ms gold)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = createSimState(6601, {
        totalTides: 15,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      s.sim.tide = 5;
      const applied = applyUpgradeCard(
        s.sim,
        'ballistics-casing-bypass',
        ALL_IMPLEMENTED_UPGRADE_CARDS,
      );
      expect(applied).toBe(true);
      expect(s.sim.expansionMods?.hasCasingBypass).toBe(true);

      s.sim.phase = 'combat';
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.throttleTier = 2; // Activates #25 Casing Bypass on direct shot
      s.sim.turret.fireCooldown = 0;
      (s.sim.turret.spec as { critChance: number }).critChance = 0;
      s.armoryOpen = false;

      const shieldPortion = getCasingBypassShieldPortionFromSsot();
      const singleShotShieldDamage = s.sim.turret.spec.damage * shieldPortion;
      const shatterShield = Math.max(2, Math.floor(singleShotShieldDamage * 0.65));
      expect(shatterShield).toBeLessThan(singleShotShieldDamage);

      const boss = makeBreachfangBoss({ shield: shatterShield, hp: 1236, maxHp: 1900 });
      s.sim.ashers = [boss];

      let phaseChangeEvents: readonly SimEvent[] = [];
      for (let tick = 0; tick < 20; tick += 1) {
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;
        s.capturePreStepAsherSnapshots();
        const events = stepSim(s.sim, {
          aimX: boss.x,
          aimY: boss.y,
          holdFire: tick === 0,
          throttleDelta: 0,
        });
        s.consumeSimEvents(events);
        if (events.some((ev) => ev.type === 'boss_phase_change')) {
          phaseChangeEvents = events;
          break;
        }
      }

      const hitEv = phaseChangeEvents.find(
        (ev): ev is Extract<SimEvent, { type: 'hit' }> =>
          ev.type === 'hit' && ev.targetId === boss.id,
      );
      const phaseEv = phaseChangeEvents.find(
        (ev): ev is Extract<SimEvent, { type: 'boss_phase_change' }> =>
          ev.type === 'boss_phase_change' && ev.targetId === boss.id,
      );
      expect(hitEv).toBeDefined();
      expect(phaseEv).toBeDefined();
      expect(hitEv!.isCrit).toBe(false);
      expect(hitEv!.bypassedShield).toBe(true);
      expect(hitEv!.shieldBroken).toBe(true);
      expect(hitEv!.shieldDamage).toBeCloseTo(shatterShield, 5);
      expect(hitEv!.hpDamage).toBeGreaterThan(0);
      expect(phaseEv!.shieldGranted).toBe(95);
      expect(boss.shield).toBe(95);

      // Must classify as Tier 4 (130ms gold shield-shatter), NEVER downgraded to Tier 1/2
      expect(s.reticleHitConfirmKind).toBe(4);
      expect(s.reticleHitConfirmMs).toBe(130);
      expect(s.reticleHitConfirmTotalMs).toBe(130);

      // Real stepSim() negative control: partial #25 Casing Bypass hit (shield 50 -> >0, hpDamage > 0, bypassedShield: true) MUST NOT classify as Tier 4!
      expect(50).toBeGreaterThan(singleShotShieldDamage);
      const boss2 = makeBreachfangBoss({ id: 9211, shield: 50, hp: 1800, maxHp: 1900 });
      s.sim.ashers = [boss2];
      s.sim.projectiles = [];
      s.sim.turret.fireCooldown = 0;
      let partialHitEv: Extract<SimEvent, { type: 'hit' }> | undefined;
      for (let tick = 0; tick < 20; tick += 1) {
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;
        s.capturePreStepAsherSnapshots();
        const events = stepSim(s.sim, {
          aimX: boss2.x,
          aimY: boss2.y,
          holdFire: tick === 0,
          throttleDelta: 0,
        });
        s.consumeSimEvents(events);
        const h = events.find(
          (ev): ev is Extract<SimEvent, { type: 'hit' }> =>
            ev.type === 'hit' && ev.targetId === boss2.id,
        );
        if (h) {
          partialHitEv = h;
          break;
        }
      }
      expect(partialHitEv).toBeDefined();
      expect(partialHitEv!.bypassedShield).toBe(true);
      expect(partialHitEv!.shieldDamage).toBeGreaterThan(0);
      expect(partialHitEv!.hpDamage).toBeGreaterThan(0);
      expect(boss2.shield).toBeGreaterThan(0);
      expect(s.reticleHitConfirmKind).toBe(1);
      expect(s.reticleHitConfirmMs).toBe(95);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('classifies real stepSim() mawbore multi-pellet exact Boss shield break (hpDamage===0) + same-tick P1->P2 re-shield (95) as Tier 4 (130ms gold), NOT Tier 3 shield_block', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = createSimState(6602, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
        totalTides: 15,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      s.sim.phase = 'combat';
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.throttleTier = 1;
      s.sim.turret.fireCooldown = 0;
      (s.sim.turret.spec as { critChance: number }).critChance = 0;
      s.armoryOpen = false;

      // Exact 1-pellet shield break (mawbore base damage = 56 at optimal close range <= 220px):
      // Boss positioned right in front of muzzle so multiple pellets impact on the SAME tick:
      // Pellet 1 breaks shield cleanly (shieldDamage = 56, hpDamage = 0),
      // Pellet 2 deals hpDamage crossing P1->P2 threshold -> synchronous re-shield (95)
      const boss = makeBreachfangBoss({
        id: 9202,
        y: TURRET_Y - 88,
        shield: 56,
        hp: 1236,
        maxHp: 1900,
      });
      s.sim.ashers = [boss];

      let phaseChangeEvents: readonly SimEvent[] = [];
      for (let tick = 0; tick < 20; tick += 1) {
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;
        s.capturePreStepAsherSnapshots();
        const events = stepSim(s.sim, {
          aimX: boss.x,
          aimY: boss.y,
          holdFire: tick === 0,
          throttleDelta: 0,
        });
        s.consumeSimEvents(events);
        if (events.some((ev) => ev.type === 'boss_phase_change')) {
          phaseChangeEvents = events;
          break;
        }
      }

      const bossHits = phaseChangeEvents.filter(
        (ev): ev is Extract<SimEvent, { type: 'hit' }> =>
          ev.type === 'hit' && ev.targetId === boss.id,
      );
      const phaseEv = phaseChangeEvents.find(
        (ev): ev is Extract<SimEvent, { type: 'boss_phase_change' }> =>
          ev.type === 'boss_phase_change' && ev.targetId === boss.id,
      );
      expect(phaseEv).toBeDefined();
      expect(phaseEv!.shieldGranted).toBe(95);
      expect(boss.shield).toBeGreaterThan(0);
      expect(bossHits.length).toBeGreaterThanOrEqual(2);
      // Pellet 1 broke shield cleanly with hpDamage === 0
      expect(bossHits[0]!.isCrit).toBe(false);
      expect(bossHits[0]!.shieldDamage).toBeCloseTo(56, 5);
      expect(bossHits[0]!.hpDamage).toBe(0);
      // Pellet 2 dealt HP damage triggering P1->P2 re-shield
      expect(bossHits[1]!.shieldDamage).toBe(0);
      expect(bossHits[1]!.hpDamage).toBeGreaterThan(0);
      // No single hit had both shieldDamage > 0 && hpDamage > 0
      expect(bossHits.some((h) => h.shieldDamage > 0 && h.hpDamage > 0)).toBe(false);

      // Must classify as Tier 4 (130ms gold), NOT Tier 3 shield_block (115ms)!
      expect(s.reticleHitConfirmKind).toBe(4);
      expect(s.reticleHitConfirmMs).toBe(130);
      expect(s.reticleHitConfirmTotalMs).toBe(130);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('handles exact 2-pellet (12+2) mawbore shatter and preserves all negative controls (partial #25 bypass, partial bypass across re-shield, partial shield_block, post-reshield non-break)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = createSimState(6603, {
        totalTides: 15,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      s.sim.phase = 'combat';
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = false;
      s.armoryOpen = false;

      const boss = makeBreachfangBoss({ id: 9203, shield: 12, hp: 1236, maxHp: 1900 });
      s.sim.ashers = [boss];

      const mkBossHit = (overrides: Partial<Extract<SimEvent, { type: 'hit' }>>): Extract<SimEvent, { type: 'hit' }> => ({
        type: 'hit',
        tick: 10,
        targetId: boss.id,
        x: boss.x,
        y: boss.y,
        damage: 12,
        isCrit: false,
        shieldDamage: 12,
        hpDamage: 0,
        armorMitigated: 0,
        hardness: 0.35,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
        ...overrides,
      });

      // 1. Exact 2-pellet break (preSnap.shield = 12, Pellet 1 shieldDamage: 12 hpDamage: 0, Pellet 2 hpDamage: 2, liveAsher.shield = 95) -> Tier 4
      boss.shield = 12;
      s.capturePreStepAsherSnapshots();
      boss.shield = 95;
      boss.formIndex = 2;
      s.reticleHitConfirmKind = 0;
      s.reticleHitConfirmMs = 0;
      s.consumeSimEvents([
        mkBossHit({ shieldDamage: 12, hpDamage: 0, damage: 12 }),
        mkBossHit({ shieldDamage: 0, hpDamage: 2, damage: 2 }),
        {
          type: 'boss_phase_change',
          tick: 10,
          targetId: boss.id,
          kind: boss.kind,
          name: boss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '二形态',
          shieldGranted: 95,
        },
      ]);
      expect(s.reticleHitConfirmKind).toBe(4);
      expect(s.reticleHitConfirmMs).toBe(130);

      // 2. Negative control: partial #25 Casing Bypass hit (preSnap.shield = 50, shieldDamage = 10, hpDamage = 7, liveAsher.shield = 40) -> Tier 1 (95ms), NOT Tier 4
      boss.formIndex = 1;
      boss.shield = 50;
      s.capturePreStepAsherSnapshots();
      boss.shield = 40;
      s.reticleHitConfirmKind = 0;
      s.reticleHitConfirmMs = 0;
      s.consumeSimEvents([
        mkBossHit({ shieldDamage: 10, hpDamage: 7, damage: 17, bypassedShield: true }),
      ]);
      expect(s.reticleHitConfirmKind).toBe(1);
      expect(s.reticleHitConfirmMs).toBe(95);

      // 3. Negative control: partial #25 Casing Bypass hit BEFORE phase re-shield + partial #25 hit AFTER phase re-shield
      // (shield goes 50 -> 20 -> re-shield 95 -> 65; sum of shieldDamage = 60 >= 50, yet shield NEVER broke!)
      boss.formIndex = 1;
      boss.shield = 50;
      s.capturePreStepAsherSnapshots();
      boss.formIndex = 2;
      boss.shield = 65;
      s.reticleHitConfirmKind = 0;
      s.reticleHitConfirmMs = 0;
      s.consumeSimEvents([
        mkBossHit({ shieldDamage: 30, hpDamage: 20, damage: 50, bypassedShield: true }),
        {
          type: 'boss_phase_change',
          tick: 11,
          targetId: boss.id,
          kind: boss.kind,
          name: boss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '二形态',
          shieldGranted: 95,
        },
        mkBossHit({ shieldDamage: 30, hpDamage: 20, damage: 50, bypassedShield: true }),
      ]);
      expect(s.reticleHitConfirmKind).toBe(1);
      expect(s.reticleHitConfirmMs).toBe(95);

      // 4. Negative control: partial non-break shield hit (preSnap.shield = 50, shieldDamage = 12, hpDamage = 0, liveAsher.shield = 38) -> Tier 3 shield_block (115ms)
      boss.formIndex = 1;
      boss.shield = 50;
      s.capturePreStepAsherSnapshots();
      boss.shield = 38;
      s.reticleHitConfirmKind = 0;
      s.reticleHitConfirmMs = 0;
      s.consumeSimEvents([
        mkBossHit({ shieldDamage: 12, hpDamage: 0, damage: 12 }),
      ]);
      expect(s.reticleHitConfirmKind).toBe(3);
      expect(s.reticleHitConfirmMs).toBe(115);

      // 5. Negative control: Boss starts with 0 shield, Pellet 1 triggers P1->P2 re-shield (95), Pellet 2 hits new P2 shield (12) -> Tier 3 shield_block (115ms)
      boss.formIndex = 1;
      boss.shield = 0;
      s.capturePreStepAsherSnapshots();
      boss.formIndex = 2;
      boss.shield = 83;
      s.reticleHitConfirmKind = 0;
      s.reticleHitConfirmMs = 0;
      s.consumeSimEvents([
        mkBossHit({ shieldDamage: 0, hpDamage: 2, damage: 2 }),
        {
          type: 'boss_phase_change',
          tick: 12,
          targetId: boss.id,
          kind: boss.kind,
          name: boss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '二形态',
          shieldGranted: 95,
        },
        mkBossHit({ shieldDamage: 12, hpDamage: 0, damage: 12 }),
      ]);
      expect(s.reticleHitConfirmKind).toBe(3);
      expect(s.reticleHitConfirmMs).toBe(115);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('[D3-1] real stepSim() Tide 5 tidebringer-ironspine P1->P2 (shieldGranted=0) partial #25 Casing Bypass hit arms Tier 1 (95ms), NOT false-positive Tier 4 (130ms)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = createSimState(6611, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
        totalTides: 15,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      s.sim.tide = 5;
      const applied = applyUpgradeCard(
        s.sim,
        'ballistics-casing-bypass',
        ALL_IMPLEMENTED_UPGRADE_CARDS,
      );
      expect(applied).toBe(true);

      s.sim.phase = 'combat';
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.throttleTier = 2;
      s.sim.turret.fireCooldown = 0;
      (s.sim.turret.spec as { critChance: number }).critChance = 0;
      s.armoryOpen = false;

      const singleShotBypassHp =
        s.sim.turret.spec.damage * (1 - getCasingBypassShieldPortionFromSsot());
      const phaseGateHp = Math.ceil(560 * 0.65); // 364
      const phaseDeltaHp = Math.max(1, Math.floor(singleShotBypassHp * 0.75));
      expect(singleShotBypassHp).toBeGreaterThan(phaseDeltaHp);
      const boss = makeIronspineBoss({ hp: phaseGateHp + phaseDeltaHp, maxHp: 560, shield: 50 });
      s.sim.ashers = [boss];

      let phaseChangeEvents: readonly SimEvent[] = [];
      for (let tick = 0; tick < 20; tick += 1) {
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;
        s.capturePreStepAsherSnapshots();
        const events = stepSim(s.sim, {
          aimX: boss.x,
          aimY: boss.y,
          holdFire: tick === 0,
          throttleDelta: 0,
        });
        s.consumeSimEvents(events);
        if (events.some((ev) => ev.type === 'boss_phase_change')) {
          phaseChangeEvents = events;
          break;
        }
      }

      const hitEv = phaseChangeEvents.find(
        (ev): ev is Extract<SimEvent, { type: 'hit' }> =>
          ev.type === 'hit' && ev.targetId === boss.id,
      );
      const phaseEv = phaseChangeEvents.find(
        (ev): ev is Extract<SimEvent, { type: 'boss_phase_change' }> =>
          ev.type === 'boss_phase_change' && ev.targetId === boss.id,
      );
      expect(hitEv).toBeDefined();
      expect(phaseEv).toBeDefined();
      expect(hitEv!.isCrit).toBe(false);
      expect(hitEv!.bypassedShield).toBe(true);
      expect(hitEv!.shieldBroken).toBeUndefined();
      expect(hitEv!.shieldDamage).toBeGreaterThan(0);
      expect(hitEv!.shieldDamage).toBeLessThan(50);
      expect(hitEv!.hpDamage).toBeCloseTo(phaseDeltaHp, 5);
      expect(phaseEv!.shieldGranted).toBe(0);
      expect(boss.shield).toBe(0);

      // Shield was NOT broken (partial shield hit before P2 phase wipe to 0): MUST classify as Tier 1 (95ms), NOT Tier 4 (130ms)
      expect(s.reticleHitConfirmKind).toBe(1);
      expect(s.reticleHitConfirmMs).toBe(95);
      expect(s.reticleHitConfirmTotalMs).toBe(95);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('[D3-2a] real stepSim() burnZone DoT (2.0 shield dmg/tick) + #25 Casing Bypass Boss shield shatter + P1->P2 re-shield (95) arms Tier 4 (130ms gold), NOT Tier 1 (95ms)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = createSimState(6612, {
        totalTides: 15,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      s.sim.tide = 15;
      const applied = applyUpgradeCard(
        s.sim,
        'ballistics-casing-bypass',
        ALL_IMPLEMENTED_UPGRADE_CARDS,
      );
      expect(applied).toBe(true);

      s.sim.phase = 'combat';
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.throttleTier = 2;
      s.sim.turret.fireCooldown = 0;
      (s.sim.turret.spec as { critChance: number }).critChance = 0;
      s.armoryOpen = false;

      const shieldPortion = getCasingBypassShieldPortionFromSsot();
      const singleShotShieldDamage = s.sim.turret.spec.damage * shieldPortion;
      const shatterShield = Math.max(2, Math.floor(singleShotShieldDamage * 0.65));
      const burnZoneDps = 120; // 120 * (1/60) = 2.0 shield damage/tick
      const burnShavePerTick = burnZoneDps / TICK_RATE;
      expect(shatterShield).toBeLessThan(singleShotShieldDamage);

      // Position Boss close to muzzle so projectile impacts on tick 0 right after stepBurnZones() shaves 2.0 shield
      const boss = makeBreachfangBoss({
        id: 9206,
        y: TURRET_Y - 72,
        shield: shatterShield + burnShavePerTick,
        hp: 1236,
        maxHp: 1900,
      });
      s.sim.ashers = [boss];
      s.sim.burnZones = [
        {
          id: 9901,
          x: boss.x,
          y: boss.y,
          radius: 80,
          dps: burnZoneDps, // 120 * (1/60) = 2.0 shield damage/tick
          remainingTicks: 30,
          maxTicks: 30,
        },
      ];

      let preImpactShield = 0;
      let phaseChangeEvents: readonly SimEvent[] = [];
      for (let tick = 0; tick < 20; tick += 1) {
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;
        preImpactShield = boss.shield;
        s.capturePreStepAsherSnapshots();
        const events = stepSim(s.sim, {
          aimX: boss.x,
          aimY: boss.y,
          holdFire: tick === 0,
          throttleDelta: 0,
        });
        s.consumeSimEvents(events);
        if (events.some((ev) => ev.type === 'boss_phase_change')) {
          phaseChangeEvents = events;
          break;
        }
      }

      const hitEv = phaseChangeEvents.find(
        (ev): ev is Extract<SimEvent, { type: 'hit' }> =>
          ev.type === 'hit' && ev.targetId === boss.id,
      );
      const phaseEv = phaseChangeEvents.find(
        (ev): ev is Extract<SimEvent, { type: 'boss_phase_change' }> =>
          ev.type === 'boss_phase_change' && ev.targetId === boss.id,
      );
      expect(hitEv).toBeDefined();
      expect(phaseEv).toBeDefined();
      expect(hitEv!.isCrit).toBe(false);
      expect(hitEv!.bypassedShield).toBe(true);
      expect(hitEv!.shieldBroken).toBe(true);
      expect(preImpactShield - hitEv!.shieldDamage).toBeCloseTo(2, 5);
      expect(hitEv!.shieldDamage).toBeCloseTo(shatterShield, 5);
      expect(hitEv!.shieldDamage).toBeGreaterThan(0);
      expect(hitEv!.hpDamage).toBeGreaterThan(0);
      expect(phaseEv!.shieldGranted).toBe(95);
      expect(boss.shield).toBe(95);

      // Genuine Boss shield shatter after same-tick burnZone DoT shave MUST classify as Tier 4 (130ms gold), NOT Tier 1 (95ms)
      expect(s.reticleHitConfirmKind).toBe(4);
      expect(s.reticleHitConfirmMs).toBe(130);
      expect(s.reticleHitConfirmTotalMs).toBe(130);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('[D3-2b] real stepSim() burnZone DoT (2.0 shield dmg/tick) + mawbore exact-break (hpDamage===0) Boss shield shatter + P1->P2 re-shield (95) arms Tier 4 (130ms gold), NOT Tier 3 (115ms)', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = createSimState(6613, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.mawbore),
        totalTides: 15,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      s.sim.phase = 'combat';
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.throttleTier = 1;
      s.sim.turret.fireCooldown = 0;
      (s.sim.turret.spec as { critChance: number }).critChance = 0;
      s.armoryOpen = false;

      // Burn zone shaves 2.0/tick; start shield so on impact tick preImpactShield === 58 -> burn 58->56 -> Pellet 1 exact-breaks 56 (hpDamage===0) -> Pellet 2 triggers P1->P2 (95)
      const boss = makeBreachfangBoss({
        id: 9207,
        y: TURRET_Y - 72,
        shield: 58,
        hp: 1236,
        maxHp: 1900,
      });
      s.sim.ashers = [boss];
      s.sim.burnZones = [
        {
          id: 9902,
          x: boss.x,
          y: boss.y,
          radius: 80,
          dps: 120, // 2.0 shield damage/tick
          remainingTicks: 30,
          maxTicks: 30,
        },
      ];

      let preImpactShield = 0;
      let phaseChangeEvents: readonly SimEvent[] = [];
      for (let tick = 0; tick < 20; tick += 1) {
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;
        preImpactShield = boss.shield;
        s.capturePreStepAsherSnapshots();
        const events = stepSim(s.sim, {
          aimX: boss.x,
          aimY: boss.y,
          holdFire: tick === 0,
          throttleDelta: 0,
        });
        s.consumeSimEvents(events);
        if (events.some((ev) => ev.type === 'boss_phase_change')) {
          phaseChangeEvents = events;
          break;
        }
      }

      const bossHits = phaseChangeEvents.filter(
        (ev): ev is Extract<SimEvent, { type: 'hit' }> =>
          ev.type === 'hit' && ev.targetId === boss.id,
      );
      const phaseEv = phaseChangeEvents.find(
        (ev): ev is Extract<SimEvent, { type: 'boss_phase_change' }> =>
          ev.type === 'boss_phase_change' && ev.targetId === boss.id,
      );
      expect(phaseEv).toBeDefined();
      expect(phaseEv!.shieldGranted).toBe(95);
      expect(boss.shield).toBeGreaterThan(0);
      expect(bossHits.length).toBeGreaterThanOrEqual(2);
      expect(preImpactShield - bossHits[0]!.shieldDamage).toBeCloseTo(2, 5);
      expect(bossHits[0]!.isCrit).toBe(false);
      expect(bossHits[0]!.shieldBroken).toBe(true);
      expect(bossHits[0]!.shieldDamage).toBeCloseTo(56, 5);
      expect(bossHits[0]!.hpDamage).toBe(0);
      expect(bossHits[1]!.shieldBroken).toBeUndefined();
      expect(bossHits[1]!.shieldDamage).toBe(0);
      expect(bossHits[1]!.hpDamage).toBeGreaterThan(0);
      expect(bossHits.some((h) => h.shieldDamage > 0 && h.hpDamage > 0)).toBe(false);

      // Genuine exact-break Boss shield shatter after same-tick burnZone DoT shave MUST classify as Tier 4 (130ms gold), NOT Tier 3 (115ms)
      expect(s.reticleHitConfirmKind).toBe(4);
      expect(s.reticleHitConfirmMs).toBe(130);
      expect(s.reticleHitConfirmTotalMs).toBe(130);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('[D3-3] handles boss_ability backfireShieldDamage deduction and post-shatter / phase-change follow-up negative controls cleanly', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = createSimState(6614, {
        totalTides: 15,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      s.sim.phase = 'combat';
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = false;
      s.armoryOpen = false;

      const boss = makeBreachfangBoss({ id: 9208, shield: 50, hp: 1236, maxHp: 1900 });
      s.sim.ashers = [boss];

      const mkBossHit = (
        overrides: Partial<Extract<SimEvent, { type: 'hit' }>>,
      ): Extract<SimEvent, { type: 'hit' }> => ({
        type: 'hit',
        tick: 20,
        targetId: boss.id,
        x: boss.x,
        y: boss.y,
        damage: 10,
        isCrit: false,
        shieldDamage: 10,
        hpDamage: 0,
        armorMitigated: 0,
        hardness: 0.35,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
        ...overrides,
      });

      // 1. boss_ability backfireShieldDamage reduces tracked shield (50 -> 40 -> backfire 30 -> 10) so follow-up 10-dmg hit breaks shield across P1->P2 re-shield -> Tier 4 (130ms)
      boss.formIndex = 1;
      boss.shield = 50;
      s.capturePreStepAsherSnapshots();
      boss.formIndex = 2;
      boss.shield = 95;
      s.reticleHitConfirmKind = 0;
      s.reticleHitConfirmMs = 0;
      s.consumeSimEvents([
        mkBossHit({ shieldDamage: 10, hpDamage: 0, damage: 10 }),
        {
          type: 'boss_ability',
          tick: 20,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 190,
          backfireShieldDamage: 30,
        },
        mkBossHit({ shieldDamage: 10, hpDamage: 0, damage: 10 }),
        {
          type: 'boss_phase_change',
          tick: 20,
          targetId: boss.id,
          kind: boss.kind,
          name: boss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '二形态',
          shieldGranted: 95,
        },
      ]);
      expect(s.reticleHitConfirmKind).toBe(4);
      expect(s.reticleHitConfirmMs).toBe(130);

      // 2. Negative control: boss_ability partial backfire (50 -> 40 -> backfire 20 -> 20) + partial #25 hit (20 -> 10) + P2 wipe (shieldGranted=0 -> liveAsher.shield=0) -> Tier 1 (95ms), NOT Tier 4
      boss.formIndex = 1;
      boss.shield = 50;
      s.capturePreStepAsherSnapshots();
      boss.formIndex = 2;
      boss.shield = 0;
      s.reticleHitConfirmKind = 0;
      s.reticleHitConfirmMs = 0;
      s.consumeSimEvents([
        mkBossHit({ shieldDamage: 10, hpDamage: 6, damage: 16, bypassedShield: true }),
        {
          type: 'boss_ability',
          tick: 21,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 190,
          backfireShieldDamage: 20,
        },
        mkBossHit({ shieldDamage: 10, hpDamage: 6, damage: 16, bypassedShield: true }),
        {
          type: 'boss_phase_change',
          tick: 21,
          targetId: boss.id,
          kind: boss.kind,
          name: boss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '二形态',
          shieldGranted: 0,
        },
      ]);
      expect(s.reticleHitConfirmKind).toBe(1);
      expect(s.reticleHitConfirmMs).toBe(95);

      // 3. Negative control: backfire empties shield to 0 (20 -> backfire 20 -> 0) BEFORE boss_phase_change, followed by unshielded hit (shieldDamage=0) & post-phase_change (shieldGranted=95) non-break hit (12) -> Tier 3 (115ms), NOT Tier 4
      boss.formIndex = 1;
      boss.shield = 20;
      s.capturePreStepAsherSnapshots();
      boss.formIndex = 2;
      boss.shield = 83;
      s.reticleHitConfirmKind = 0;
      s.reticleHitConfirmMs = 0;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 22,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 190,
          backfireShieldDamage: 20,
        },
        mkBossHit({ shieldDamage: 0, hpDamage: 5, damage: 5 }),
        {
          type: 'boss_phase_change',
          tick: 22,
          targetId: boss.id,
          kind: boss.kind,
          name: boss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '二形态',
          shieldGranted: 95,
        },
        mkBossHit({ shieldDamage: 12, hpDamage: 0, damage: 12 }),
      ]);
      expect(s.reticleHitConfirmKind).toBe(3);
      expect(s.reticleHitConfirmMs).toBe(115);

      // 4. Negative control: backfire empties shield to 0 (20 -> backfire 20 -> 0) with liveAsher.shield=0, followed by same-tick unshielded hit + P2 wipe (shieldGranted=0) -> Tier 1 (95ms), NOT Tier 4
      boss.formIndex = 1;
      boss.shield = 20;
      s.capturePreStepAsherSnapshots();
      boss.formIndex = 2;
      boss.shield = 0;
      s.reticleHitConfirmKind = 0;
      s.reticleHitConfirmMs = 0;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 23,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 190,
          backfireShieldDamage: 20,
        },
        mkBossHit({ shieldDamage: 0, hpDamage: 10, damage: 10 }),
        {
          type: 'boss_phase_change',
          tick: 23,
          targetId: boss.id,
          kind: boss.kind,
          name: boss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '二形态',
          shieldGranted: 0,
        },
      ]);
      expect(s.reticleHitConfirmKind).toBe(1);
      expect(s.reticleHitConfirmMs).toBe(95);

      // 5. Negative control: burnZone kills shield (2 -> 0, no 'hit'), then same-tick projectile hits now-unshielded Boss (shieldDamage=0, hpDamage>0) -> Tier 1 (95ms), NOT Tier 4
      const bossBurnOnly = makeBreachfangBoss({
        id: 9209,
        y: TURRET_Y - 72,
        shield: 2,
        hp: 1800,
        maxHp: 1900,
      });
      s.sim.ashers = [bossBurnOnly];
      s.sim.projectiles = [];
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.throttleTier = 1;
      (s.sim.turret.spec as { critChance: number }).critChance = 0;
      s.sim.burnZones = [
        {
          id: 9903,
          x: bossBurnOnly.x,
          y: bossBurnOnly.y,
          radius: 80,
          dps: 120, // 2.0 shield dmg/tick -> breaks shield 2 -> 0 before projectile hits
          remainingTicks: 30,
          maxTicks: 30,
        },
      ];
      let burnOnlyHit: Extract<SimEvent, { type: 'hit' }> | undefined;
      for (let tick = 0; tick < 20; tick += 1) {
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;
        s.capturePreStepAsherSnapshots();
        const events = stepSim(s.sim, {
          aimX: bossBurnOnly.x,
          aimY: bossBurnOnly.y,
          holdFire: tick === 0,
          throttleDelta: 0,
        });
        s.consumeSimEvents(events);
        const h = events.find(
          (ev): ev is Extract<SimEvent, { type: 'hit' }> =>
            ev.type === 'hit' && ev.targetId === bossBurnOnly.id,
        );
        if (h) {
          burnOnlyHit = h;
          break;
        }
      }
      expect(burnOnlyHit).toBeDefined();
      expect(burnOnlyHit!.shieldBroken).toBeUndefined();
      expect(burnOnlyHit!.shieldDamage).toBe(0);
      expect(burnOnlyHit!.hpDamage).toBeGreaterThan(0);
      expect(bossBurnOnly.shield).toBe(0);
      expect(s.reticleHitConfirmKind).toBe(1);
      expect(s.reticleHitConfirmMs).toBe(95);

      // 6. Post-shatter same-tick follow-up hit BEFORE boss_phase_change (shieldBroken: true clamps tracked shield to 0, then boss_phase_change grants 95, then partial hit 12):
      // Verify explicit shieldBroken: false also prevents fallback shatter even without preSnap
      boss.formIndex = 1;
      boss.shield = 50;
      s.capturePreStepAsherSnapshots();
      boss.formIndex = 2;
      boss.shield = 0;
      s.reticleHitConfirmKind = 0;
      s.reticleHitConfirmMs = 0;
      s.consumeSimEvents([
        mkBossHit({ shieldDamage: 10, hpDamage: 6, damage: 16, bypassedShield: true, shieldBroken: false }),
        {
          type: 'boss_phase_change',
          tick: 24,
          targetId: boss.id,
          kind: boss.kind,
          name: boss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '二形态',
          shieldGranted: 0,
        },
      ]);
      expect(s.reticleHitConfirmKind).toBe(1);
      expect(s.reticleHitConfirmMs).toBe(95);

      // 7. Real stepSim() non-Boss (#7 slag-aegis) in burnZone (12 -> 10) + projectile shield break emits shieldBroken: true and arms Tier 4 (130ms)
      const aegis: Asher = {
        id: 9210,
        kind: 'slag-aegis',
        name: '渣盾灰民',
        archetype: 'warden',
        isBoss: false,
        formIndex: 0,
        x: TURRET_X,
        y: TURRET_Y - 72,
        vx: 0,
        vy: 0,
        radius: 26,
        hp: 400,
        maxHp: 400,
        shield: 12,
        maxShield: 100,
        shieldDamageReduction: 0,
        shieldBlocksPierce: true,
        armor: 0,
        hardness: 0.4,
        speed: 0,
        contactDamage: 12,
        reward: 10,
        hitFlashMs: 0,
      };
      s.sim.ashers = [aegis];
      s.sim.projectiles = [];
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.throttleTier = 1;
      (s.sim.turret.spec as { critChance: number }).critChance = 0;
      s.sim.burnZones = [
        {
          id: 9904,
          x: aegis.x,
          y: aegis.y,
          radius: 80,
          dps: 120,
          remainingTicks: 30,
          maxTicks: 30,
        },
      ];
      let aegisBreakHit: Extract<SimEvent, { type: 'hit' }> | undefined;
      for (let tick = 0; tick < 20; tick += 1) {
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;
        s.capturePreStepAsherSnapshots();
        const events = stepSim(s.sim, {
          aimX: aegis.x,
          aimY: aegis.y,
          holdFire: tick === 0,
          throttleDelta: 0,
        });
        s.consumeSimEvents(events);
        const h = events.find(
          (ev): ev is Extract<SimEvent, { type: 'hit' }> =>
            ev.type === 'hit' && ev.targetId === aegis.id,
        );
        if (h) {
          aegisBreakHit = h;
          break;
        }
      }
      expect(aegisBreakHit).toBeDefined();
      expect(aegisBreakHit!.shieldBroken).toBe(true);
      expect(aegisBreakHit!.shieldDamage).toBeCloseTo(10, 5);
      expect(aegis.shield).toBe(0);
      expect(s.reticleHitConfirmKind).toBe(4);
      expect(s.reticleHitConfirmMs).toBe(130);
    } finally {
      scene.events.emit('shutdown');
    }
  });
});

describe('R66-D4 [P2]: Net-zero intra-frame throttle cancellation (+1/-1) never arms phantom shift chevron or HUD flash', () => {
  beforeEach(() => {
    setupMockWindowAndDocument();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function collectShiftChevronTris(s: SceneProbe, reticleX: number, reticleY: number) {
    return s.fxGfx.triangles.filter((tri) => {
      const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
      const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
      const dx = Math.abs(cx - reticleX);
      const dy = Math.abs(cy - reticleY);
      return dx >= 19 && dx <= 28 && dy <= 10;
    });
  }

  it('cancels reticleThrottleShiftMs/Dir, restores throttleSwitchFlashMs, and renders 0 shift chevron triangles on +1/-1, -1/+1, and +2/-2 intra-frame cancellation while preserving real shifts', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      s.sim = createSimState(6604, {
        totalTides: 5,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      s.sim.phase = 'combat';
      s.sim.ashers = [];
      s.sim.turret.overheated = false;
      s.sim.turret.throttleTier = 1;
      s.lastKnownThrottleTier = 1;
      s.throttleSwitchFlashMs = THROTTLE_SWITCH_FLASH_MS;
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.fxGfx.recordTriangles = true;

      scene.update(1000, fixedDtMs);

      // 1. Direct queueThrottleDelta(+1) then queueThrottleDelta(-1) within same frame
      s.queueThrottleDelta(1);
      expect(s.pendingThrottleDelta).toBe(1);
      expect(s.reticleThrottleShiftMs).toBe(160);
      expect(s.reticleThrottleShiftDir).toBe(1);
      expect(s.throttleSwitchFlashMs).toBe(0);

      s.queueThrottleDelta(-1);
      expect(s.pendingThrottleDelta).toBe(0);
      expect(s.lastKnownThrottleTier).toBe(1);
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);
      expect(s.throttleSwitchFlashMs).toBe(THROTTLE_SWITCH_FLASH_MS);

      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(0);

      // Subsequent sim tick keeps tier=1 with 0 shift cue and 0 chevron triangles
      scene.update(1000 + fixedDtMs, fixedDtMs);
      expect(s.sim.turret.throttleTier).toBe(1);
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);
      expect(s.throttleSwitchFlashMs).toBe(THROTTLE_SWITCH_FLASH_MS);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(0);

      // 2. Reverse net-zero cancellation: -1 then +1 (via keyboard S then W)
      s.keysByCode.get(83)?.emit('down', {}, { repeat: false }); // S -> -1
      expect(s.pendingThrottleDelta).toBe(-1);
      expect(s.reticleThrottleShiftMs).toBe(160);
      expect(s.reticleThrottleShiftDir).toBe(-1);

      s.keysByCode.get(87)?.emit('down', {}, { repeat: false }); // W -> cancels to 0
      expect(s.pendingThrottleDelta).toBe(0);
      expect(s.lastKnownThrottleTier).toBe(1);
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);
      expect(s.throttleSwitchFlashMs).toBe(THROTTLE_SWITCH_FLASH_MS);

      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(0);

      // 3. Multi-step net-zero cancellation: +1, +1, -2
      s.queueThrottleDelta(1);
      s.queueThrottleDelta(1);
      expect(s.pendingThrottleDelta).toBe(2);
      expect(s.reticleThrottleShiftMs).toBe(160);
      expect(s.reticleThrottleShiftDir).toBe(1);

      s.queueThrottleDelta(-2);
      expect(s.pendingThrottleDelta).toBe(0);
      expect(s.lastKnownThrottleTier).toBe(1);
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);
      expect(s.throttleSwitchFlashMs).toBe(THROTTLE_SWITCH_FLASH_MS);

      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(0);

      // 4. Positive control: normal single shift (+1) and stacked shift (+1, +1) still arm 160ms shift cue & draw 8 chevron triangles
      s.queueThrottleDelta(1);
      expect(s.pendingThrottleDelta).toBe(1);
      expect(s.reticleThrottleShiftMs).toBe(160);
      expect(s.reticleThrottleShiftDir).toBe(1);
      expect(s.throttleSwitchFlashMs).toBe(0);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(8);

      s.queueThrottleDelta(1);
      expect(s.pendingThrottleDelta).toBe(2);
      expect(s.reticleThrottleShiftMs).toBe(160);
      expect(s.reticleThrottleShiftDir).toBe(1);
      expect(s.throttleSwitchFlashMs).toBe(0);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(8);

      // 5. Inter-frame 120Hz sub-tick reversal (+1 -> update(8ms) renders preview -> -1):
      // HUD flash re-arms (0) because previewed tier 2 visibly reverted to 1, while phantom reticle chevron clears to 0
      s.sim.turret.throttleTier = 1;
      s.pendingThrottleDelta = 0;
      s.lastKnownThrottleTier = 1;
      scene.update(1200, fixedDtMs);
      s.throttleSwitchFlashMs = THROTTLE_SWITCH_FLASH_MS;
      s.reticleThrottleShiftMs = 0;
      s.reticleThrottleShiftDir = 0;

      s.queueThrottleDelta(1);
      scene.update(1208, 8);
      expect(s.sim.turret.throttleTier).toBe(1);
      expect(s.throttleSwitchFlashMs).toBeGreaterThan(0);
      s.queueThrottleDelta(-1);
      expect(s.pendingThrottleDelta).toBe(0);
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);
      expect(s.throttleSwitchFlashMs).toBe(0);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(0);
    } finally {
      scene.events.emit('shutdown');
    }
  });
});

describe('R66-D5 [P2]: computeOverheatReticleLabelY never teleports to distant non-colliding calloutY and stays distance-optimal', () => {
  it('closes exact R66-D5 539px teleport repro (returns y=112, 24.4px from reticle, NOT y=627 or y=298)', () => {
    const repro: OverheatReticleLabelLayoutParams = {
      reticleX: 375.4,
      reticleY: 87.6,
      labelHalfW: 40,
      minY: 86,
      maxY: 814,
      bossMaxY: 802,
      bossWarnVisible: true,
      warnAvoidTop: 192,
      hintActive: false,
      hintY: 772,
      calloutActive: true,
      calloutX: 388.0,
      calloutY: 600.1,
      calloutHalfW: 52,
      bossActive: true,
      bossX: 379.7,
      bossY: 186.6,
      bossVisualRadius: 56,
    };

    const y = computeOverheatReticleLabelY(repro);
    expect(y).toBe(112);
    expect(Math.abs(y - repro.reticleY)).toBeCloseTo(24.4, 5);
    expect(isStrictCleanForParams(y, repro)).toBe(true);
  });

  it('closes Pass-1 exact boundary, pinched callout-only distant-Boss, and near-Boss callout jump traps', () => {
    // 1. Exact Pass-1 boundary (bossTopClearY = 112.0, Pass-0 padded 110 < reticleY+24=111.6) must pick 112.0 (24.4px), NOT 298 (210.4px)
    const pass1Edge: OverheatReticleLabelLayoutParams = {
      reticleX: 270,
      reticleY: 87.6,
      labelHalfW: 40,
      minY: 86,
      maxY: 814,
      bossMaxY: 802,
      bossWarnVisible: true,
      warnAvoidTop: 192,
      hintActive: false,
      hintY: 772,
      calloutActive: true,
      calloutX: 270,
      calloutY: 600,
      calloutHalfW: 52,
      bossActive: true,
      bossX: 270,
      bossY: 184.0,
      bossVisualRadius: 56,
    };
    const yPass1 = computeOverheatReticleLabelY(pass1Edge);
    expect(yPass1).toBeCloseTo(111.6, 5);
    expect(Math.abs(yPass1 - pass1Edge.reticleY)).toBeCloseTo(24.0, 5);
    expect(isStrictCleanForParams(yPass1, pass1Edge)).toBe(true);

    // 2. !hitsBossHull && hitsBossCallout pinched between reticle & hint with distant Boss (bossY=200) must pick local ~716 (74px), NOT teleport 648px to 142
    const pinchedCallout: OverheatReticleLabelLayoutParams = {
      reticleX: 270,
      reticleY: 790,
      labelHalfW: 40,
      minY: 86,
      maxY: 814,
      bossMaxY: 802,
      bossWarnVisible: false,
      warnAvoidTop: 202,
      hintActive: true,
      hintY: 740,
      calloutActive: true,
      calloutX: 270,
      calloutY: 766,
      calloutHalfW: 52,
      bossActive: true,
      bossX: 270,
      bossY: 200,
      bossVisualRadius: 40,
    };
    const yPinched = computeOverheatReticleLabelY(pinchedCallout);
    expect(isStrictCleanForParams(yPinched, pinchedCallout)).toBe(true);
    expect(Math.abs(yPinched - pinchedCallout.reticleY)).toBeLessThanOrEqual(80);

    // 3. Boss-overlap where belowBossY collides with calloutY=280 while bossTopEdge=124 is 24px from reticleY=100
    const nearTopEdge: OverheatReticleLabelLayoutParams = {
      reticleX: 270,
      reticleY: 100,
      labelHalfW: 40,
      minY: 86,
      maxY: 814,
      bossMaxY: 802,
      bossWarnVisible: false,
      warnAvoidTop: 202,
      hintActive: false,
      hintY: 772,
      calloutActive: true,
      calloutX: 270,
      calloutY: 280,
      calloutHalfW: 52,
      bossActive: true,
      bossX: 270,
      bossY: 198,
      bossVisualRadius: 56,
    };
    const yNearTop = computeOverheatReticleLabelY(nearTopEdge);
    expect(isStrictCleanForParams(yNearTop, nearTopEdge)).toBe(true);
    expect(Math.abs(yNearTop - nearTopEdge.reticleY)).toBeLessThanOrEqual(32);
  });

  it('passes 60,000-case randomized Boss+callout+warning+hint fuzz with 0 overlap violations, 0 >200px jumps, and tight distance optimality (<=32px excess)', () => {
    const rng = makeMulberry32(0x5266_00d5);
    const totalCases = 60_000;
    let cleanViolations = 0;
    let jumpGt200 = 0;
    let excessGt32 = 0;
    let maxExcessPx = 0;
    const sampleFailures: string[] = [];

    for (let i = 0; i < totalCases; i += 1) {
      const minY = 82 + Math.floor(rng() * 129); // [82, 210]
      const maxY = DEFENSE_LINE_Y - 6; // 814
      const bossMaxY = DEFENSE_LINE_Y - 18; // 802
      const reticleX = 70 + rng() * 400;
      const reticleY = 70 + rng() * 730;
      const bossWarnVisible = rng() < 0.5;
      const warnAvoidTop = 184 + Math.floor(rng() * 25); // [184, 208]
      const hintActive = rng() < 0.35;
      const hintY = 700 + rng() * 90;
      const calloutActive = rng() < 0.75;
      const calloutX = rng() < 0.8 ? reticleX + (rng() - 0.5) * 80 : 70 + rng() * 400;
      const calloutY = 110 + rng() * 680;
      const bossActive = rng() < 0.85;
      const bossX = rng() < 0.8 ? reticleX + (rng() - 0.5) * 90 : 70 + rng() * 400;
      const bossY = 120 + rng() * 640;
      const bossVisualRadius = 36 + Math.floor(rng() * 25); // [36, 60]

      const params: OverheatReticleLabelLayoutParams = {
        reticleX,
        reticleY,
        labelHalfW: 40,
        minY,
        maxY,
        bossMaxY,
        bossWarnVisible,
        warnAvoidTop,
        hintActive,
        hintY,
        calloutActive,
        calloutX,
        calloutY,
        calloutHalfW: 52,
        bossActive,
        bossX,
        bossY,
        bossVisualRadius,
      };

      const y = computeOverheatReticleLabelY(params);
      const bestCleanDist = computeBestStrictCleanDist(params);
      const hasClean = Number.isFinite(bestCleanDist);

      if (hasClean && !isStrictCleanForParams(y, params)) {
        cleanViolations += 1;
        if (sampleFailures.length < 8) {
          sampleFailures.push(`clean-fail #${i}: y=${y} params=${JSON.stringify(params)}`);
        }
        continue;
      }

      if (hasClean) {
        const actualDist = Math.abs(y - reticleY);
        const excess = actualDist - bestCleanDist;
        if (excess > maxExcessPx) {
          maxExcessPx = excess;
        }
        if (actualDist > 200 && bestCleanDist + 32 < actualDist) {
          jumpGt200 += 1;
          if (sampleFailures.length < 8) {
            sampleFailures.push(
              `jumpGt200 #${i}: y=${y} actualDist=${actualDist.toFixed(1)} bestCleanDist=${bestCleanDist.toFixed(1)} params=${JSON.stringify(params)}`,
            );
          }
        }
        if (excess > 32) {
          excessGt32 += 1;
          if (sampleFailures.length < 8) {
            sampleFailures.push(
              `excess #${i}: y=${y} actualDist=${actualDist.toFixed(1)} bestCleanDist=${bestCleanDist.toFixed(1)} excess=${excess.toFixed(1)}`,
            );
          }
        }
      }
    }

    expect(
      { cleanViolations, jumpGt200, excessGt32, sampleFailures },
      `R66-D5 60k fuzz (maxExcessPx=${maxExcessPx.toFixed(1)})`,
    ).toEqual({
      cleanViolations: 0,
      jumpGt200: 0,
      excessGt32: 0,
      sampleFailures: [],
    });
  });
});
