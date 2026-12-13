import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type BossDeathFxController,
  type BossPresentationController,
  type ClimaxVictoryOutroController,
} from '../src/render/index.ts';
import { DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS } from '../src/render/phaserDamageNumbers.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  rollUpgradeChoices,
  type Asher,
  type SimEvent,
  type SimPhase,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Headless Phaser Scene Harness (Boss FX Lifecycle — Commit #85B)
// ---------------------------------------------------------------------------

interface RecordedFillRect {
  x: number;
  y: number;
  w: number;
  h: number;
  color: number;
  alpha: number;
}

const { MockSceneBase, RecordingGraphics } = vi.hoisted(() => {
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
    public listenerCount(event?: string): number {
      if (event !== undefined) {
        return this.map.get(event)?.size ?? 0;
      }
      let sum = 0;
      for (const set of this.map.values()) {
        sum += set.size;
      }
      return sum;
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
    public width = 76;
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

  class RecordingGraphics {
    public fillRects: RecordedFillRect[] = [];
    private currentFillColor = 0;
    private currentFillAlpha = 1;
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.fillRects.length = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.currentFillColor = color;
      this.currentFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.fillRects.push({
        x,
        y,
        w,
        h,
        color: this.currentFillColor,
        alpha: this.currentFillAlpha,
      });
      return this;
    }
    public strokeRect(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(): this { return this; }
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
      graphics: () => new RecordingGraphics(),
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
      listenerCount: () => this.inputEmitter.listenerCount(),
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

  return { MockSceneBase, RecordingGraphics };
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

interface BossFlankCueSlotProbe {
  active: boolean;
  bossId: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  isWarder: boolean;
  cueKind: number;
  bright: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface BarrageBoltSlotProbe {
  active: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface BossInterruptRecoilSlotProbe {
  active: boolean;
  bossId: number;
  elapsedMs: number;
}

interface BanishedPhantomSlotProbe {
  active: boolean;
  alpha: number;
  x: number;
  y: number;
  radius: number;
}

interface SceneProbe {
  sim: SimState;
  prevPhase: SimPhase;
  accessibility: AccessibilitySettings;
  armoryOpen: boolean;
  stressTargetCount: number;
  pendingCardIndex: number | null;
  upgradeInputLockMs: number;
  climaxVictoryTriggeredThisRun: boolean;
  climaxVictoryOutro: ClimaxVictoryOutroController;
  bossPresentation: BossPresentationController;
  bossDeathFx: BossDeathFxController;
  lastBossDeathFeedback: unknown;
  bossDeathCompositeFlashAlpha: number;
  bossFlankCuePool: BossFlankCueSlotProbe[];
  bossFlankCueCursor: number;
  bossFlankCueBrightCooldownMs: number;
  bossFlankCueBrightBurstTick: number;
  bossFlankCueBrightBurstState: boolean;
  barrageBoltPool: BarrageBoltSlotProbe[];
  barrageBoltCursor: number;
  bossInterruptRecoilTrails: BossInterruptRecoilSlotProbe[];
  bossInterruptRecoilCursor: number;
  bossLawSweepMs: number;
  bossLawSweepBright: boolean;
  bossLawSweepLawKind: 1 | 2 | 3;
  bossLawSweepBrightCooldownMs: number;
  bossLawTelegraphScratch: { active: boolean };
  bossLawBadgeVisible: boolean;
  bossCacheLivingBossCount: number;
  preStepEnteringBossRef: Asher | null;
  preStepEnteringBossCount: number;
  heatFlareHudTagHoldCode: number;
  heatFlareHudTagHoldMs: number;
  heatFlareHudTagBossId: number;
  coolantBackwashSweepTimerMs: number;
  coolantBackwashSweepTotalMs: number;
  coolantBackwashSweepBright: boolean;
  coolantBackwashSweepBrightCooldownMs: number;
  banishedAsherPhantoms: BanishedPhantomSlotProbe[];
  activeBanishedPhantomCount: number;
  sweepCalloutTimerMs: number;
  sweepCalloutIsBossPriority: boolean;
  sweepCalloutBossKind: string | null;
  sweepCalloutLabel: { visible: boolean; setVisible(v: boolean): void };
  worldGfx: InstanceType<typeof RecordingGraphics>;
  fxGfx: InstanceType<typeof RecordingGraphics>;
  hudGfx: InstanceType<typeof RecordingGraphics>;
  events: { emit(event: string): void };
  input: { listenerCount(): number };
  create(): void;
  update(time: number, delta: number): void;
  openArmory(inputLockMs?: number): void;
  enterBossIntroPhase(): void;
  enterUpgradePhase(): void;
  freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void;
  startNewRun(seed: number, preserveSuppressedPointers?: boolean): void;
  consumeSimEvents(events: readonly SimEvent[]): void;
  updateVisualEffects(
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs?: number,
    wallSafeDtMs?: number,
  ): void;
  renderWorld(): void;
  drawBossHudAndWarning(g: unknown): void;
  drawBossScrapDebrisAndSmoke(g: unknown, flashVisible: boolean): void;
  drawBossInterruptRecoilTrails(
    g: unknown,
    flashVisible: boolean,
    flashIntensity: number,
    assumeBossBar?: boolean,
  ): void;
  drawBarrageBolts(fx: unknown, flashVisible: boolean, flashIntensity: number): void;
  drawBossFlankCues(fx: unknown, flashVisible: boolean, flashIntensity: number): void;
  drawBanishedAsherPhantoms(fx: unknown, flashVisible: boolean): void;
  drawBossDeathExplosions(fx: unknown, flashVisible: boolean): void;
  spawnBarrageBoltFx(sx: number, sy: number, tx: number, ty: number): void;
  spawnBossFlankCueFx(
    sx: number,
    sy: number,
    tx: number,
    ty: number,
    targetRadius: number,
    isWarder: boolean,
    tick: number,
    cueKind?: 0 | 1 | 2 | 3,
    bossId?: number,
  ): void;
  spawnBossInterruptRecoilTrail(
    bossId: number,
    x: number,
    fromY: number,
    toY: number,
    radius: number,
    accentHex: number,
    durationMs?: number,
  ): void;
  clearBossFlankCues(preserveCooldown?: boolean, bossId?: number): void;
  clearBarrageBolts(): void;
  resetBossLawSweepState(preserveCooldown?: boolean): void;
  resetExpansionFxPools(preserveCooldown?: boolean): void;
  syncBossPresentationSnapshot(dtMs: number, allowWarningHorn?: boolean): void;
}

const activeScenes: SceneProbe[] = [];

function mountScene(seed = 8501): SceneProbe {
  const scene = new AshtideScene();
  const s = scene as unknown as SceneProbe;
  s.create();
  s.startNewRun(seed);
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: true,
    shakeIntensity: 1,
  };
  activeScenes.push(s);
  return s;
}

function shutdownScene(s: SceneProbe): void {
  s.events.emit('shutdown');
}

function makeBossAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 501,
    kind: 'tidebringer-ironspine',
    name: '铁脊重甲',
    archetype: 'armored',
    tidebringerId: 'tidebringer-ironspine',
    isBoss: true,
    formIndex: 1,
    x: 270,
    y: 280,
    vx: 0,
    vy: 20,
    radius: 44,
    hp: 600,
    maxHp: 600,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 2,
    speed: 20,
    contactDamage: 25,
    reward: 50,
    hitFlashMs: 0,
    entranceComplete: true,
    ...overrides,
  };
}

function makeEscortAsher(
  id: number,
  summonerBossId: number,
  kind: 'ash-warder' | 'flare-skitter' | 'fissure-husk' | 'ember-spitter' = 'ash-warder',
  x = 190,
  y = 310,
): Asher {
  return {
    id,
    kind,
    name: kind,
    archetype: 'warden',
    isBoss: false,
    formIndex: 1,
    summonerBossId,
    x,
    y,
    vx: 0,
    vy: 30,
    radius: 16,
    hp: 80,
    maxHp: 80,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 30,
    contactDamage: 10,
    reward: 5,
    hitFlashMs: 0,
  };
}

/** Populates all transient Boss FX pools & active timers using real scene methods. */
function seedAllTransientBossFx(
  s: SceneProbe,
  opts: {
    bossId?: number;
    flankCooldownMs?: number;
    lawCooldownMs?: number;
    coolantCooldownMs?: number;
  } = {},
): void {
  const bossId = opts.bossId ?? 701;
  s.bossDeathFx.triggerBossDeath(
    270,
    300,
    46,
    { left: ROAD_LEFT, right: ROAD_RIGHT, top: TOP_ENGAGE_Y, bottom: 820 },
    0x12345678,
    s.accessibility,
  );
  s.lastBossDeathFeedback = s.bossDeathFx.syncAccessibility(s.accessibility);
  s.bossDeathCompositeFlashAlpha = 0.44;

  s.spawnBossFlankCueFx(270, 290, 180, 320, 16, true, 100, 0, bossId);
  s.spawnBarrageBoltFx(270, 290, 240, 620);
  s.spawnBossInterruptRecoilTrail(bossId, 270, 340, 260, 46, 0xfbbf24);

  s.bossLawSweepMs = 360;
  s.bossLawSweepBright = true;
  s.bossLawSweepLawKind = 2;
  s.bossLawTelegraphScratch.active = true;

  s.heatFlareHudTagHoldCode = 4;
  s.heatFlareHudTagHoldMs = 320;
  s.heatFlareHudTagBossId = bossId;

  s.coolantBackwashSweepTimerMs = 280;
  s.coolantBackwashSweepTotalMs = 420;
  s.coolantBackwashSweepBright = true;

  const ph0 = s.banishedAsherPhantoms[0]!;
  ph0.active = true;
  ph0.alpha = 0.78;
  ph0.x = 250;
  ph0.y = 420;
  ph0.radius = 18;
  s.activeBanishedPhantomCount = 1;

  s.sweepCalloutTimerMs = 520;
  s.sweepCalloutIsBossPriority = true;
  s.sweepCalloutBossKind = 'tidebringer-ashencrown';
  s.sweepCalloutLabel.setVisible(true);

  if (opts.flankCooldownMs !== undefined) {
    s.bossFlankCueBrightCooldownMs = opts.flankCooldownMs;
  }
  if (opts.lawCooldownMs !== undefined) {
    s.bossLawSweepBrightCooldownMs = opts.lawCooldownMs;
  }
  if (opts.coolantCooldownMs !== undefined) {
    s.coolantBackwashSweepBrightCooldownMs = opts.coolantCooldownMs;
  }
}

function countActiveFlankCues(s: SceneProbe, bossId?: number): number {
  let n = 0;
  for (const e of s.bossFlankCuePool) {
    if (e.active && (bossId === undefined || e.bossId === bossId)) {
      n += 1;
    }
  }
  return n;
}

function countActiveBarrageBolts(s: SceneProbe): number {
  let n = 0;
  for (const e of s.barrageBoltPool) {
    if (e.active) n += 1;
  }
  return n;
}

function countActiveRecoilTrails(s: SceneProbe, bossId?: number): number {
  let n = 0;
  for (const e of s.bossInterruptRecoilTrails) {
    if (e.active && (bossId === undefined || e.bossId === bossId)) {
      n += 1;
    }
  }
  return n;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const s = activeScenes.pop()!;
    shutdownScene(s);
  }
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. B1: openArmory() cleanup + !armoryOpen defense-in-depth render guards
// ---------------------------------------------------------------------------

describe('Commit #85B — Boss Transient FX Lifecycle (B1..B6)', () => {
  it('B1: openArmory() clears all transient Boss FX while preserving active 340ms strobe cooldowns, and !armoryOpen guards emit zero draws', () => {
    const s = mountScene(85101);
    s.sim.phase = 'combat';
    seedAllTransientBossFx(s, {
      bossId: 711,
      flankCooldownMs: 260,
      lawCooldownMs: 250,
      coolantCooldownMs: 240,
    });

    s.openArmory();

    expect(s.armoryOpen).toBe(true);
    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(s.lastBossDeathFeedback).toBeNull();
    expect(s.bossDeathCompositeFlashAlpha).toBe(0);
    expect(countActiveFlankCues(s)).toBe(0);
    expect(s.bossFlankCuePool.every((e) => !e.active && e.bossId === -1)).toBe(true);
    expect(countActiveBarrageBolts(s)).toBe(0);
    expect(countActiveRecoilTrails(s)).toBe(0);
    expect(s.bossLawSweepMs).toBe(0);
    expect(s.bossLawSweepBright).toBe(false);
    expect(s.bossLawTelegraphScratch.active).toBe(false);
    expect(s.heatFlareHudTagHoldCode).toBe(0);
    expect(s.heatFlareHudTagHoldMs).toBe(0);
    expect(s.heatFlareHudTagBossId).toBe(-1);
    expect(s.coolantBackwashSweepTimerMs).toBe(0);
    expect(s.activeBanishedPhantomCount).toBe(0);
    expect(s.sweepCalloutTimerMs).toBe(0);
    expect(s.sweepCalloutLabel.visible).toBe(false);

    // R68-P1-1 anti-strobe iron law: active 340ms cooldowns MUST survive openArmory()
    expect(s.bossFlankCueBrightCooldownMs).toBe(260);
    expect(s.bossLawSweepBrightCooldownMs).toBe(250);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(240);

    // Defense-in-depth render guard: even if transient FX are active while armoryOpen=true,
    // renderWorld() and drawBossHudAndWarning() MUST NOT draw any of the 7 guarded FX paths.
    const ashencrown = makeBossAsher({
      id: 712,
      kind: 'tidebringer-ashencrown',
      tidebringerId: 'tidebringer-ashencrown',
      formIndex: 1,
      y: 260,
      hp: 900,
      maxHp: 900,
    });
    s.sim.ashers = [ashencrown];
    s.syncBossPresentationSnapshot(500, false);
    seedAllTransientBossFx(s, { bossId: 712 });
    s.bossLawSweepMs = 240; // mid-sweep peak (sweepP = 0.5)
    s.bossLawSweepLawKind = 1;

    const scrapSpy = vi.spyOn(s, 'drawBossScrapDebrisAndSmoke');
    const recoilSpy = vi.spyOn(s, 'drawBossInterruptRecoilTrails');
    const barrageSpy = vi.spyOn(s, 'drawBarrageBolts');
    const flankSpy = vi.spyOn(s, 'drawBossFlankCues');
    const phantomSpy = vi.spyOn(s, 'drawBanishedAsherPhantoms');
    const deathExpSpy = vi.spyOn(s, 'drawBossDeathExplosions');

    s.armoryOpen = true;
    s.renderWorld();
    const hudGfxArmoryOpen = new RecordingGraphics();
    s.drawBossHudAndWarning(hudGfxArmoryOpen);
    const lawSweepRectsWhileOpen = hudGfxArmoryOpen.fillRects.filter(
      (r) => r.y === 110 && r.h === 18 && r.x >= 56 && r.x + r.w <= 484,
    );

    expect(scrapSpy).toHaveBeenCalledTimes(0);
    expect(recoilSpy).toHaveBeenCalledTimes(0);
    expect(barrageSpy).toHaveBeenCalledTimes(0);
    expect(flankSpy).toHaveBeenCalledTimes(0);
    expect(phantomSpy).toHaveBeenCalledTimes(0);
    expect(deathExpSpy).toHaveBeenCalledTimes(0);
    expect(lawSweepRectsWhileOpen.length).toBe(0);

    // Sanity check: with armoryOpen=false, all 7 draw paths genuinely execute
    s.armoryOpen = false;
    s.renderWorld();
    const hudGfxArmoryClosed = new RecordingGraphics();
    s.drawBossHudAndWarning(hudGfxArmoryClosed);
    const lawSweepRectsWhileClosed = hudGfxArmoryClosed.fillRects.filter(
      (r) => r.y === 110 && r.h === 18 && r.x >= 56 && r.x + r.w <= 484,
    );

    expect(scrapSpy).toHaveBeenCalledTimes(1);
    expect(recoilSpy).toHaveBeenCalledTimes(1);
    expect(barrageSpy).toHaveBeenCalledTimes(1);
    expect(flankSpy).toHaveBeenCalledTimes(1);
    expect(phantomSpy).toHaveBeenCalledTimes(1);
    expect(deathExpSpy).toHaveBeenCalledTimes(1);
    expect(lawSweepRectsWhileClosed.length).toBe(1);
  });

  // -------------------------------------------------------------------------
  // 2. B2: enterBossIntroPhase() eliminates frozen old-Boss death residue
  // -------------------------------------------------------------------------

  it('B2: enterBossIntroPhase() clears frozen old-Boss death FX, phantoms, cues, bolts, recoil, law sweep & callout while preserving 340ms cooldowns', () => {
    const s = mountScene(85201);
    s.sim.phase = 'combat';
    seedAllTransientBossFx(s, {
      bossId: 721,
      flankCooldownMs: 275,
      lawCooldownMs: 265,
      coolantCooldownMs: 255,
    });

    s.enterBossIntroPhase();

    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(s.lastBossDeathFeedback).toBeNull();
    expect(s.bossDeathCompositeFlashAlpha).toBe(0);
    expect(s.activeBanishedPhantomCount).toBe(0);
    expect(s.banishedAsherPhantoms.every((p) => !p.active && p.alpha === 0)).toBe(true);
    expect(countActiveFlankCues(s)).toBe(0);
    expect(s.bossFlankCuePool.every((e) => !e.active && e.bossId === -1)).toBe(true);
    expect(countActiveBarrageBolts(s)).toBe(0);
    expect(countActiveRecoilTrails(s)).toBe(0);
    expect(s.bossLawSweepMs).toBe(0);
    expect(s.bossLawSweepBright).toBe(false);
    expect(s.bossLawTelegraphScratch.active).toBe(false);
    expect(s.heatFlareHudTagHoldCode).toBe(0);
    expect(s.heatFlareHudTagHoldMs).toBe(0);
    expect(s.heatFlareHudTagBossId).toBe(-1);
    expect(s.coolantBackwashSweepTimerMs).toBe(0);
    expect(s.sweepCalloutTimerMs).toBe(0);
    expect(s.sweepCalloutIsBossPriority).toBe(false);
    expect(s.sweepCalloutBossKind).toBeNull();
    expect(s.sweepCalloutLabel.visible).toBe(false);

    // Active 340ms anti-strobe cooldowns preserved
    expect(s.bossFlankCueBrightCooldownMs).toBe(275);
    expect(s.bossLawSweepBrightCooldownMs).toBe(265);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(255);

    // Rendering in boss_intro draws zero old-Boss death debris/explosions
    const scrapSpy = vi.spyOn(s, 'drawBossScrapDebrisAndSmoke');
    const deathExpSpy = vi.spyOn(s, 'drawBossDeathExplosions');
    s.sim.phase = 'boss_intro';
    s.renderWorld();
    expect(scrapSpy).toHaveBeenCalledTimes(0);
    expect(deathExpSpy).toHaveBeenCalledTimes(0);

    // Live update() combat -> boss_intro path triggers enterBossIntroPhase() and preserves cooldowns
    s.sim.phase = 'combat';
    s.prevPhase = 'combat';
    seedAllTransientBossFx(s, {
      bossId: 722,
      flankCooldownMs: 300,
      lawCooldownMs: 290,
      coolantCooldownMs: 280,
    });
    s.sim.phase = 'boss_intro';
    s.update(2000, 16);
    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(s.bossDeathCompositeFlashAlpha).toBe(0);
    expect(countActiveFlankCues(s)).toBe(0);
    expect(countActiveBarrageBolts(s)).toBe(0);
    expect(s.bossFlankCueBrightCooldownMs).toBeGreaterThan(200);
    expect(s.bossLawSweepBrightCooldownMs).toBeGreaterThan(200);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBeGreaterThan(200);
  });

  // -------------------------------------------------------------------------
  // 3. B3 part 1: tide_start (tide > 1) cleanup + cooldown preservation
  // -------------------------------------------------------------------------

  it('B3 (tide_start): tide_start(tide > 1) clears residual Boss FX, composite flash & sweepCallout while preserving 340ms cooldowns', () => {
    const s = mountScene(85301);
    s.sim.phase = 'combat';
    seedAllTransientBossFx(s, {
      bossId: 731,
      flankCooldownMs: 230,
      lawCooldownMs: 220,
      coolantCooldownMs: 210,
    });

    s.consumeSimEvents([
      {
        type: 'tide_start',
        tick: 240,
        tide: 2,
        totalTides: 20,
        isBossTide: false,
      } as SimEvent,
    ]);

    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(s.lastBossDeathFeedback).toBeNull();
    expect(s.bossDeathCompositeFlashAlpha).toBe(0);
    expect(countActiveFlankCues(s)).toBe(0);
    expect(s.bossFlankCuePool.every((e) => !e.active && e.bossId === -1)).toBe(true);
    expect(countActiveBarrageBolts(s)).toBe(0);
    expect(countActiveRecoilTrails(s)).toBe(0);
    expect(s.bossLawSweepMs).toBe(0);
    expect(s.bossLawSweepBright).toBe(false);
    expect(s.bossLawTelegraphScratch.active).toBe(false);
    expect(s.coolantBackwashSweepTimerMs).toBe(0);
    expect(s.heatFlareHudTagHoldCode).toBe(0);
    expect(s.sweepCalloutTimerMs).toBe(0);
    expect(s.sweepCalloutIsBossPriority).toBe(false);
    expect(s.sweepCalloutBossKind).toBeNull();
    expect(s.sweepCalloutLabel.visible).toBe(false);

    // Active 340ms cooldowns strictly preserved across tide boundary
    expect(s.bossFlankCueBrightCooldownMs).toBe(230);
    expect(s.bossLawSweepBrightCooldownMs).toBe(220);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(210);
  });

  // -------------------------------------------------------------------------
  // 4. B3 part 2: bossId-scoped bossFlankCues & ruleOverride-gated bossLawSweep
  // -------------------------------------------------------------------------

  it('B3 (phase_change & kill): scopes bossFlankCues by bossId without touching Boss #2, and gates bossLawSweep cleanup on remaining law-override Bosses', () => {
    const s = mountScene(85401);
    s.sim.phase = 'combat';

    const boss1 = makeBossAsher({
      id: 501,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      x: 210,
      y: 260,
      hp: 500,
    });
    const boss2 = makeBossAsher({
      id: 502,
      kind: 'tidebringer-ashencrown',
      tidebringerId: 'tidebringer-ashencrown',
      formIndex: 1,
      x: 330,
      y: 260,
      hp: 800,
    });
    const escort1 = makeEscortAsher(901, 501, 'ash-warder', 150, 310);
    const escort2 = makeEscortAsher(902, 502, 'flare-skitter', 390, 310);
    s.sim.ashers = [boss1, boss2, escort1, escort2];

    // Spawn flank cues via real summon boss_ability events so ev.targetId -> slot.bossId is verified end-to-end
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 300,
        targetId: 501,
        kind: 'tidebringer-ironspine',
        abilityKind: 'summon',
        phase: 'trigger',
        x: boss1.x,
        y: boss1.y,
        value: 1,
      } as SimEvent,
      {
        type: 'boss_ability',
        tick: 301,
        targetId: 502,
        kind: 'tidebringer-ashencrown',
        abilityKind: 'summon',
        phase: 'trigger',
        x: boss2.x,
        y: boss2.y,
        value: 1,
      } as SimEvent,
    ]);
    s.spawnBossInterruptRecoilTrail(501, 210, 320, 250, 44, 0xfbbf24);
    s.spawnBossInterruptRecoilTrail(502, 330, 320, 250, 44, 0xfbbf24);

    expect(countActiveFlankCues(s, 501)).toBe(1);
    expect(countActiveFlankCues(s, 502)).toBe(1);

    const cursorBeforePhaseChange = s.bossFlankCueCursor;
    s.bossFlankCueBrightCooldownMs = 290;

    // 4A. boss_phase_change for Boss #1 clears ONLY Boss #1's flank cues & recoil trails
    s.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: 310,
        targetId: 501,
        kind: 'tidebringer-ironspine',
        name: '铁脊重甲',
        fromForm: 1,
        toForm: 2,
        phaseName: '二阶',
        shieldGranted: 120,
      } as SimEvent,
    ]);

    expect(countActiveFlankCues(s, 501)).toBe(0);
    expect(countActiveFlankCues(s, 502)).toBe(1);
    expect(countActiveRecoilTrails(s, 501)).toBe(0);
    expect(countActiveRecoilTrails(s, 502)).toBe(1);
    expect(s.bossFlankCueBrightCooldownMs).toBe(290);
    expect(s.bossFlankCueCursor).toBe(cursorBeforePhaseChange);

    // 4B. Dual-Boss kill(isBoss): Boss #1 dies while living Ashencrown Boss #2 still holds active Law 1
    s.spawnBossFlankCueFx(210, 260, 150, 310, 16, true, 315, 0, 501);
    s.bossLawSweepMs = 340;
    s.bossLawSweepBright = true;
    s.bossLawTelegraphScratch.active = true;
    s.bossLawSweepBrightCooldownMs = 280;
    s.bossFlankCueBrightCooldownMs = 270;

    // Boss #1 removed/dead in sim.ashers; Boss #2 (Ashencrown) still alive & engaged
    s.sim.ashers = [boss2, escort2];
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 320,
        targetId: 501,
        x: boss1.x,
        y: boss1.y,
        radius: boss1.radius,
        kind: 'tidebringer-ironspine',
        isBoss: true,
        overkillDamage: 0,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
    ]);

    expect(countActiveFlankCues(s, 501)).toBe(0);
    expect(countActiveFlankCues(s, 502)).toBe(1);
    // Boss #2 is still an active law-override Boss -> bossLawSweep MUST stay active!
    expect(s.bossLawSweepMs).toBe(340);
    expect(s.bossFlankCueBrightCooldownMs).toBe(270);
    expect(s.bossLawSweepBrightCooldownMs).toBe(280);

    // 4C. Last law-override Boss (#502) dies -> getActiveTidebringerRuleOverride(sim) === null -> clears bossLawSweep!
    s.sim.ashers = [];
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 330,
        targetId: 502,
        x: boss2.x,
        y: boss2.y,
        radius: boss2.radius,
        kind: 'tidebringer-ashencrown',
        isBoss: true,
        overkillDamage: 0,
        angle: -Math.PI / 2,
        isCrit: false,
      } as SimEvent,
    ]);

    expect(countActiveFlankCues(s, 502)).toBe(0);
    expect(s.bossLawSweepMs).toBe(0);
    expect(s.bossLawSweepBright).toBe(false);
    expect(s.bossLawTelegraphScratch.active).toBe(false);
    // Active 340ms cooldowns strictly preserved
    expect(s.bossFlankCueBrightCooldownMs).toBe(270);
    expect(s.bossLawSweepBrightCooldownMs).toBe(280);
  });

  // -------------------------------------------------------------------------
  // 5. B4 + B5: run_end (holdingClimaxOutro & defeat) + direct upgrade -> end
  // -------------------------------------------------------------------------

  it('B4 + B5: run_end (climax victory & defeat branches) and direct upgrade -> victory/defeat route cleanly through freezeEndPhaseVisuals with zero leaks and preserved 340ms cooldowns', () => {
    // 5A. run_end victory with holdingClimaxOutro=true:
    // keeps climax bossDeathFx alive, unconditionally clears coolantBackwashSweep + flankCues + barrageBolts + recoilTrails + bossLawSweep
    const sClimax = mountScene(85501);
    sClimax.sim.phase = 'victory';
    sClimax.climaxVictoryTriggeredThisRun = true;
    sClimax.stressTargetCount = 0;
    seedAllTransientBossFx(sClimax, {
      bossId: 751,
      flankCooldownMs: 260,
      lawCooldownMs: 250,
      coolantCooldownMs: 240,
    });

    sClimax.consumeSimEvents([
      {
        type: 'run_end',
        tick: 400,
        outcome: 'victory',
        finalTide: 20,
        kills: 120,
        score: 9000,
        scrap: 400,
        elapsedMs: 180_000,
      } as SimEvent,
    ]);

    expect(sClimax.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(sClimax.bossDeathFx.isActive()).toBe(true);
    expect(countActiveFlankCues(sClimax)).toBe(0);
    expect(countActiveBarrageBolts(sClimax)).toBe(0);
    expect(countActiveRecoilTrails(sClimax)).toBe(0);
    expect(sClimax.bossLawSweepMs).toBe(0);
    expect(sClimax.coolantBackwashSweepTimerMs).toBe(0);
    expect(sClimax.sweepCalloutTimerMs).toBe(0);
    expect(sClimax.bossFlankCueBrightCooldownMs).toBe(260);
    expect(sClimax.bossLawSweepBrightCooldownMs).toBe(250);
    expect(sClimax.coolantBackwashSweepBrightCooldownMs).toBe(240);

    // 5B. run_end defeat (!holdingClimaxOutro):
    // resets bossDeathFx + bossDeathCompositeFlashAlpha=0 + resetBossHudCache(true) + all transient FX while preserving cooldowns
    const sDefeat = mountScene(85502);
    sDefeat.sim.phase = 'defeat';
    sDefeat.bossCacheLivingBossCount = 1;
    sDefeat.bossLawBadgeVisible = true;
    seedAllTransientBossFx(sDefeat, {
      bossId: 752,
      flankCooldownMs: 260,
      lawCooldownMs: 250,
      coolantCooldownMs: 240,
    });

    sDefeat.consumeSimEvents([
      {
        type: 'run_end',
        tick: 410,
        outcome: 'defeat',
        finalTide: 10,
        kills: 45,
        score: 2100,
        scrap: 90,
        elapsedMs: 75_000,
      } as SimEvent,
    ]);

    expect(sDefeat.bossDeathFx.isActive()).toBe(false);
    expect(sDefeat.lastBossDeathFeedback).toBeNull();
    expect(sDefeat.bossDeathCompositeFlashAlpha).toBe(0);
    expect(sDefeat.bossCacheLivingBossCount).toBe(-1);
    expect(sDefeat.bossLawBadgeVisible).toBe(false);
    expect(sDefeat.heatFlareHudTagHoldCode).toBe(0);
    expect(countActiveFlankCues(sDefeat)).toBe(0);
    expect(countActiveBarrageBolts(sDefeat)).toBe(0);
    expect(countActiveRecoilTrails(sDefeat)).toBe(0);
    expect(sDefeat.bossLawSweepMs).toBe(0);
    expect(sDefeat.coolantBackwashSweepTimerMs).toBe(0);
    expect(sDefeat.sweepCalloutTimerMs).toBe(0);
    expect(sDefeat.bossFlankCueBrightCooldownMs).toBe(260);
    expect(sDefeat.bossLawSweepBrightCooldownMs).toBe(250);
    expect(sDefeat.coolantBackwashSweepBrightCooldownMs).toBe(240);

    // 5C. Direct upgrade -> defeat AND upgrade -> victory through real update() card-pick path
    for (const endPhase of ['defeat', 'victory'] as const) {
      const sUpg = mountScene(endPhase === 'defeat' ? 85503 : 85504);
      sUpg.sim.tide = 1;
      sUpg.sim.upgradeChoices = rollUpgradeChoices(sUpg.sim);
      expect(sUpg.sim.upgradeChoices.length).toBeGreaterThan(0);
      sUpg.sim.phase = 'upgrade';
      sUpg.prevPhase = 'upgrade';
      sUpg.upgradeInputLockMs = 0;
      sUpg.pendingCardIndex = 0;
      sUpg.bossCacheLivingBossCount = 1;
      sUpg.bossLawBadgeVisible = true;
      sUpg.preStepEnteringBossRef = makeBossAsher({ id: 755 });
      sUpg.preStepEnteringBossCount = 1;
      seedAllTransientBossFx(sUpg, {
        bossId: 755,
        flankCooldownMs: 280,
        lawCooldownMs: 270,
        coolantCooldownMs: 260,
      });

      // Intercept only the post-pick phase assignment ('combat' -> endPhase) so stepSim,
      // consumeSimEvents, and freezeEndPhaseVisuals all execute their real production code.
      let phaseBacking: SimPhase = 'upgrade';
      Object.defineProperty(sUpg.sim, 'phase', {
        configurable: true,
        enumerable: true,
        get: () => phaseBacking,
        set: (next: SimPhase) => {
          phaseBacking = next === 'combat' ? endPhase : next;
        },
      });
      const freezeSpy = vi.spyOn(sUpg, 'freezeEndPhaseVisuals');
      const resetHudCacheSpy = vi.spyOn(sUpg as unknown as { resetBossHudCache: (preserve?: boolean) => void }, 'resetBossHudCache');

      sUpg.update(2200, 16);

      expect(freezeSpy).toHaveBeenCalledTimes(1);
      expect(freezeSpy).toHaveBeenCalledWith(endPhase);
      expect(resetHudCacheSpy).toHaveBeenCalledWith(true);
      expect(sUpg.prevPhase).toBe(endPhase);
      expect(sUpg.bossCacheLivingBossCount).toBe(0);
      expect(sUpg.bossLawBadgeVisible).toBe(false);
      expect(sUpg.preStepEnteringBossRef).toBeNull();
      expect(sUpg.preStepEnteringBossCount).toBe(0);
      expect(countActiveFlankCues(sUpg)).toBe(0);
      expect(countActiveBarrageBolts(sUpg)).toBe(0);
      expect(countActiveRecoilTrails(sUpg)).toBe(0);
      expect(sUpg.bossLawSweepMs).toBe(0);
      expect(sUpg.coolantBackwashSweepTimerMs).toBe(0);
      expect(sUpg.heatFlareHudTagHoldCode).toBe(0);
      expect(sUpg.sweepCalloutTimerMs).toBe(0);
      expect(sUpg.sweepCalloutLabel.visible).toBe(false);
      if (endPhase === 'defeat') {
        expect(sUpg.bossDeathFx.isActive()).toBe(false);
        expect(sUpg.lastBossDeathFeedback).toBeNull();
        expect(sUpg.bossDeathCompositeFlashAlpha).toBe(0);
      }

      // Active 340ms strobe cooldowns preserved (decayed only by this 16ms frame, never zeroed)
      expect(sUpg.bossFlankCueBrightCooldownMs).toBeGreaterThan(200);
      expect(sUpg.bossLawSweepBrightCooldownMs).toBeGreaterThan(200);
      expect(sUpg.coolantBackwashSweepBrightCooldownMs).toBeGreaterThan(200);
    }
  });

  // -------------------------------------------------------------------------
  // 6. B6: NaN/Infinity cooldown fail-closed self-heal, compositeFlash sync,
  //        and shutdown() / preserveCooldown=false zeroing
  // -------------------------------------------------------------------------

  it('B6: non-finite bossLawSweep & bossFlankCue cooldowns fail-closed self-heal to 340ms, bossDeathCompositeFlashAlpha syncs across resets, and shutdown()/preserveCooldown=false zero cleanly', () => {
    const s = mountScene(85601);
    s.sim.phase = 'combat';

    // 6A. NaN heals to 340ms even during hitstop (effDtMs=0, wallSafeDtMs=0)
    s.bossLawSweepBrightCooldownMs = Number.NaN;
    s.bossFlankCueBrightCooldownMs = Number.NaN;
    s.updateVisualEffects(16, 0, 16, 0);
    expect(s.bossLawSweepBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(s.bossFlankCueBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    // +Infinity heals to 340ms instead of staying trapped at Infinity
    s.bossLawSweepBrightCooldownMs = Number.POSITIVE_INFINITY;
    s.bossFlankCueBrightCooldownMs = Number.POSITIVE_INFINITY;
    s.updateVisualEffects(16, 16, 0, 16);
    expect(s.bossLawSweepBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(s.bossFlankCueBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    // -Infinity heals to 340ms and NEVER bypasses bright gates when triggered directly
    s.bossLawSweepBrightCooldownMs = Number.NEGATIVE_INFINITY;
    s.bossFlankCueBrightCooldownMs = Number.NEGATIVE_INFINITY;
    s.bossFlankCueBrightBurstTick = -1;
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 500,
        targetId: 801,
        kind: 'tidebringer-ashencrown',
        abilityKind: 'rule_override',
        phase: 'trigger',
        x: 270,
        y: 260,
        value: 1,
      } as SimEvent,
    ]);
    expect(s.bossLawSweepBright).toBe(false);
    expect(s.bossLawSweepBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    s.spawnBossFlankCueFx(270, 260, 180, 310, 16, true, 501, 0, 801);
    const activeCue = s.bossFlankCuePool.find((e) => e.active && e.bossId === 801)!;
    expect(activeCue).toBeDefined();
    expect(activeCue.bright).toBe(false);
    expect(s.bossFlankCueBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    // Normal 340ms active-combat drain brings both back to 0 so next triggers open bright=true
    s.updateVisualEffects(340, 340, 0, 340);
    expect(s.bossLawSweepBrightCooldownMs).toBe(0);
    expect(s.bossFlankCueBrightCooldownMs).toBe(0);
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 520,
        targetId: 801,
        kind: 'tidebringer-ashencrown',
        abilityKind: 'rule_override',
        phase: 'trigger',
        x: 270,
        y: 260,
        value: 2,
      } as SimEvent,
    ]);
    expect(s.bossLawSweepBright).toBe(true);
    // [Commit #89R70] boss_law cross-pool interlock locks sibling bossFlankCue to 340ms; drain 340ms to verify recovery
    expect(s.bossFlankCueBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    s.updateVisualEffects(340, 340, 0, 340);
    expect(s.bossFlankCueBrightCooldownMs).toBe(0);
    s.spawnBossFlankCueFx(270, 260, 180, 310, 16, true, 521, 0, 801);
    const brightCue = s.bossFlankCuePool.find((e) => e.active && e.bright);
    expect(brightCue).toBeDefined();

    // 6B. bossDeathCompositeFlashAlpha synchronizes to 0 on every resetBossDeathFxState() transition
    const resetTransitions: Array<{ label: string; run: () => void }> = [
      { label: 'freezeEndPhaseVisuals(defeat)', run: () => s.freezeEndPhaseVisuals('defeat') },
      { label: 'enterUpgradePhase()', run: () => s.enterUpgradePhase() },
      { label: 'enterBossIntroPhase()', run: () => s.enterBossIntroPhase() },
      { label: 'startNewRun()', run: () => s.startNewRun(85602) },
      {
        label: 'tide_start(tide=3)',
        run: () =>
          s.consumeSimEvents([
            { type: 'tide_start', tick: 600, tide: 3, totalTides: 20, isBossTide: false } as SimEvent,
          ]),
      },
      {
        label: 'run_end(defeat)',
        run: () =>
          s.consumeSimEvents([
            {
              type: 'run_end',
              tick: 610,
              outcome: 'defeat',
              finalTide: 3,
              kills: 10,
              score: 500,
              scrap: 20,
              elapsedMs: 12_000,
            } as SimEvent,
          ]),
      },
      {
        label: 'openArmory()',
        run: () => {
          s.sim.phase = 'combat';
          s.openArmory();
          s.armoryOpen = false;
        },
      },
    ];

    for (const tr of resetTransitions) {
      s.bossDeathFx.triggerBossDeath(
        270,
        300,
        46,
        { left: ROAD_LEFT, right: ROAD_RIGHT, top: TOP_ENGAGE_Y, bottom: 820 },
        0xabcdef,
        s.accessibility,
      );
      s.lastBossDeathFeedback = s.bossDeathFx.syncAccessibility(s.accessibility);
      s.bossDeathCompositeFlashAlpha = 0.52;
      tr.run();
      expect(s.bossDeathFx.isActive(), `${tr.label}: bossDeathFx inactive`).toBe(false);
      expect(s.lastBossDeathFeedback, `${tr.label}: lastBossDeathFeedback null`).toBeNull();
      expect(s.bossDeathCompositeFlashAlpha, `${tr.label}: compositeFlashAlpha === 0`).toBe(0);
    }

    // 6C. preserveCooldown=false & shutdown() zero cooldowns cleanly
    s.bossFlankCueBrightCooldownMs = 310;
    s.clearBossFlankCues(false);
    expect(s.bossFlankCueBrightCooldownMs).toBe(0);

    s.bossLawSweepBrightCooldownMs = 310;
    s.resetBossLawSweepState(false);
    expect(s.bossLawSweepBrightCooldownMs).toBe(0);

    s.bossFlankCueBrightCooldownMs = 310;
    s.bossLawSweepBrightCooldownMs = 310;
    s.coolantBackwashSweepBrightCooldownMs = 310;
    s.resetExpansionFxPools(false);
    expect(s.bossFlankCueBrightCooldownMs).toBe(0);
    expect(s.bossLawSweepBrightCooldownMs).toBe(0);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(0);

    s.bossFlankCueBrightCooldownMs = 310;
    s.bossLawSweepBrightCooldownMs = 310;
    s.coolantBackwashSweepBrightCooldownMs = 310;
    s.bossDeathCompositeFlashAlpha = 0.49;
    shutdownScene(s);
    expect(s.bossFlankCueBrightCooldownMs).toBe(0);
    expect(s.bossLawSweepBrightCooldownMs).toBe(0);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(0);
    expect(s.bossDeathCompositeFlashAlpha).toBe(0);
    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(s.input.listenerCount()).toBe(0);
  });
});
