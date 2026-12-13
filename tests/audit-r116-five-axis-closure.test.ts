import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import {
  drawElectricFilament,
  drawKilnDraftWindOverlay,
  drawSlagPlateBarrierCue,
  drawVolatileAshfallShellCue,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  collectDefenseLineThreats,
  createDefenseLineThreatScratch,
  drawDefenseLineProximityCue,
  type DefenseLineGraphicsLike,
} from '../src/render/defenseLineVisuals.ts';
import type { DamageNumberPool } from '../src/render/damageNumbers.ts';
import type { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';

// ---------------------------------------------------------------------------
// Recording Graphics Spy (WebGL & Canvas2D)
// ---------------------------------------------------------------------------

interface RecordedPoint {
  readonly x: number;
  readonly y: number;
}

interface RecordedDrawOp {
  readonly kind: 'fillRect' | 'fillTriangle' | 'fillPath' | 'strokePath';
  readonly color: number;
  readonly alpha: number;
  readonly vertices: readonly RecordedPoint[];
}

const { MockSceneBase, MockRecordingGraphics } = vi.hoisted(() => {
  class MockEventEmitter {
    public on() { return this; }
    public once() { return this; }
    public off() { return this; }
    public emit() { return false; }
    public removeAllListeners() { return this; }
  }

  class MockRecordingGraphics {
    public depth = 0;
    public visible = true;
    public readonly ops: RecordedDrawOp[] = [];
    public nanCount = 0;

    private fillColor = 0xffffff;
    private fillAlpha = 1;
    private lineColor = 0xffffff;
    private lineAlpha = 1;
    private path: RecordedPoint[] = [];

    public clear() {
      this.ops.length = 0;
      this.nanCount = 0;
      this.path.length = 0;
      return this;
    }
    public setDepth(d: number) { this.depth = d; return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public fillStyle(color: number, alpha = 1) {
      if (!Number.isFinite(color) || !Number.isFinite(alpha)) this.nanCount += 1;
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1) {
      if (!Number.isFinite(width) || !Number.isFinite(color) || !Number.isFinite(alpha)) this.nanCount += 1;
      this.lineColor = color;
      this.lineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
        this.nanCount += 1;
      }
      this.ops.push({
        kind: 'fillRect',
        color: this.fillColor,
        alpha: this.fillAlpha,
        vertices: [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ],
      });
      return this;
    }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      if (
        !Number.isFinite(x0) || !Number.isFinite(y0) ||
        !Number.isFinite(x1) || !Number.isFinite(y1) ||
        !Number.isFinite(x2) || !Number.isFinite(y2)
      ) {
        this.nanCount += 1;
      }
      this.ops.push({
        kind: 'fillTriangle',
        color: this.fillColor,
        alpha: this.fillAlpha,
        vertices: [{ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }],
      });
      return this;
    }
    public beginPath() { this.path = []; return this; }
    public moveTo(x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) this.nanCount += 1;
      this.path.push({ x, y });
      return this;
    }
    public lineTo(x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) this.nanCount += 1;
      this.path.push({ x, y });
      return this;
    }
    public closePath() { return this; }
    public fillPath() {
      this.ops.push({
        kind: 'fillPath',
        color: this.fillColor,
        alpha: this.fillAlpha,
        vertices: this.path.slice(),
      });
      return this;
    }
    public strokePath() {
      this.ops.push({
        kind: 'strokePath',
        color: this.lineColor,
        alpha: this.lineAlpha,
        vertices: this.path.slice(),
      });
      return this;
    }
    public fillCircle(x: number, y: number, r: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r)) this.nanCount += 1;
      return this;
    }
    public strokeCircle(x: number, y: number, r: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r)) this.nanCount += 1;
      return this;
    }
    public destroy() {}
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 64;
    public height = 18;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin() { return this; }
    public setDepth(d: number) { this.depth = d; return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public setAlpha(a: number) { this.alpha = a; return this; }
    public setPosition(x: number, y: number) { this.x = x; this.y = y; return this; }
    public setScale() { return this; }
    public setRotation() { return this; }
    public setText(t: string) { this.text = t; return this; }
    public setStyle(st: Record<string, unknown>) { Object.assign(this.style, st); return this; }
    public setColor(c: string) { this.style.color = c; return this; }
    public setWordWrapWidth() { return this; }
    public setAlign() { return this; }
    public setLineSpacing() { return this; }
    public setInteractive() { return this; }
    public disableInteractive() { return this; }
    public on() { return this; }
    public off() { return this; }
    public destroy() {}
  }

  class MockSimpleObj {
    public visible = true;
    public setOrigin() { return this; }
    public setDepth() { return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public setAlpha() { return this; }
    public setPosition() { return this; }
    public setScale() { return this; }
    public setSize() { return this; }
    public setInteractive() { return this; }
    public disableInteractive() { return this; }
    public on() { return this; }
    public off() { return this; }
    public destroy() {}
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      on() {},
      off() {},
      refresh() {},
    };
    public readonly cameras = {
      main: {
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
        setViewport() {},
        setScroll() {},
        setBackgroundColor() {},
        setZoom() {},
      },
    };
    public readonly time = { now: 0 };
    public readonly textures = { exists: () => true, remove() {} };
    public readonly game = {
      renderer: null,
      loop: { actualFps: 60 },
      events: new MockEventEmitter(),
      canvas: {
        style: { cursor: 'default', touchAction: 'none' },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT }),
      },
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      keyboard: Object.assign(new MockEventEmitter(), {
        addKey: () => ({ isDown: false, on() {} }),
        createCursorKeys: () => ({}),
      }),
      activePointer: {
        x: TURRET_X,
        y: 360,
        worldX: TURRET_X,
        worldY: 360,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
        pointerType: 'mouse',
      },
      mouse: { disableContextMenu() {} },
      setDefaultCursor() {},
      addPointer() {},
    });
    public readonly add = {
      graphics: () => new MockRecordingGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
      image: () => new MockSimpleObj(),
      zone: () => new MockSimpleObj(),
    };
    public readonly make = {
      graphics: () => new MockRecordingGraphics(),
    };
  }

  return { MockSceneBase, MockRecordingGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { PAUSE: 'pause', SLEEP: 'sleep', SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Core: { Events: { BLUR: 'blur', HIDDEN: 'hidden', PAUSE: 'pause', RESUME: 'resume', VISIBLE: 'visible' } },
    Geom: {
      Rectangle: class {
        public x: number;
        public y: number;
        public width: number;
        public height: number;
        public constructor(x: number, y: number, w: number, h: number) {
          this.x = x;
          this.y = y;
          this.width = w;
          this.height = h;
        }
        public static Contains(
          rect: { x: number; y: number; width: number; height: number },
          px: number,
          py: number,
        ): boolean {
          return px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height;
        }
      },
    },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: { KeyCodes: { SPACE: 32, R: 82, ESC: 27, ONE: 49, TWO: 50, THREE: 51, P: 80 } },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Typed Internals & Scene Harness Helpers
// ---------------------------------------------------------------------------

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  color: number;
  bright: boolean;
}

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  kind: string;
  color: number;
  bright: boolean;
  renderColorHint?: number;
  priority?: number;
}

interface ArcChainFxSlot {
  active: boolean;
  bright: boolean;
}

interface BlastBandSlot {
  active: boolean;
  bright: boolean;
}

interface BossFlankCueSlot {
  active: boolean;
  bright: boolean;
}

interface EmergencyBulkheadFxSlot {
  active: boolean;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
  invulnTicks: number;
}

interface SceneInternals {
  create(): void;
  shutdown(): void;
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  breachFlashMs: number;
  fxGfx: InstanceType<typeof MockRecordingGraphics>;
  worldGfx: InstanceType<typeof MockRecordingGraphics>;
  damageNumberPool: DamageNumberPool;
  damageNumberRenderer: PhaserDamageNumberRenderer;
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  arcChainFxPool: ArcChainFxSlot[];
  blastBands: BlastBandSlot[];
  bossFlankCuePool: BossFlankCueSlot[];
  emergencyBulkheadFxPool: EmergencyBulkheadFxSlot[];
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  externalSceneBrightLockMs: number;
  sceneBrightBurstTick: number;
  sceneBrightOpenedThisFrame: boolean;
  aegisDeflectedBoltBrightCooldownMs: number;
  bossFlankCueBrightCooldownMs: number;
  bossFlankCueBrightBurstTick: number;
  bossLawSweepBright: boolean;
  bossLawSweepBrightCooldownMs: number;
  weldDroneOptScratch: { reducedMotion?: boolean };
  slagBleedOptScratch: { reducedMotion?: boolean };
  emergencyBulkheadOptScratch: { reducedMotion?: boolean };
  cryoInversionOptScratch: { reducedMotion?: boolean };
  chokeBoreOptScratch: { reducedMotion?: boolean };
  slagBleedBandRatio: number;
  cryoInversionHaloRatio: number;
  renderWorld(alpha?: number): void;
  consumeSimEvents(events: readonly SimEvent[]): void;
  capturePreStepAsherSnapshots(): void;
  resetTransientWorldFxPools(clearCooldowns?: boolean): void;
  acquireBossFlankCueBright(tick: number): boolean;
  dispatchKillClusters(
    clusters: ReadonlyArray<{
      x: number;
      y: number;
      angle: number;
      spanRadius: number;
      ringRadius: number;
      ringAlpha: number;
      ringCount: number;
      particleBudget: number;
      shakePower: number;
      isCrit: boolean;
      isBoss: boolean;
      tier: 'single' | 'sweep' | 'collapse';
      killCount: number;
    }>,
    flashVisible: boolean,
    isCritWindow: boolean,
  ): void;
}

const mountedScenes: SceneInternals[] = [];

function mountScene(): SceneInternals {
  const scene = new AshtideScene() as unknown as SceneInternals;
  scene.create();
  scene.sim.phase = 'combat';
  scene.armoryOpen = false;
  scene.breachFlashMs = 0;
  scene.prefersReducedMotion = false;
  scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
  mountedScenes.push(scene);
  return scene;
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    const s = mountedScenes.pop()!;
    try {
      s.shutdown();
    } catch {
      // ignore teardown errors
    }
  }
});

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 501,
    kind: 'ash-mite',
    name: '灰虱',
    archetype: 'crawler',
    x: 270,
    y: 660,
    vx: 0,
    vy: 40,
    radius: 14,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 40,
    contactDamage: 8,
    reward: 5,
    isBoss: false,
    formIndex: 1,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return makeAsher({
    id: 9001,
    kind: 'tidebringer-veilcaster',
    tidebringerId: 'tidebringer-veilcaster',
    name: '幕铸潮主',
    x: 270,
    y: 300,
    radius: 44,
    hp: 800,
    maxHp: 1000,
    shield: 120,
    maxShield: 200,
    hardness: 0.45,
    isBoss: true,
    formIndex: 2,
    ...overrides,
  });
}

function clearTransientPools(s: SceneInternals): void {
  for (const r of s.impactRings) r.active = false;
  for (const p of s.particles) p.active = false;
  for (const a of s.arcChainFxPool) a.active = false;
  for (const b of s.blastBands) b.active = false;
  for (const f of s.bossFlankCuePool) f.active = false;
}

function armActiveStrobeLock(s: SceneInternals): void {
  s.hitImpactRingBrightCooldownMs = 220;
  s.sparkBrightCooldownMs = 220;
  s.externalSceneBrightLockMs = 220;
  s.sceneBrightBurstTick = 1;
  s.bossFlankCueBrightCooldownMs = 220;
  s.bossFlankCueBrightBurstTick = 1;
  s.sceneBrightOpenedThisFrame = false;
  s.aegisDeflectedBoltBrightCooldownMs = 0;
}

const HIGHWAY_BOUNDS: ClipBoundsRect = {
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: TOP_ENGAGE_Y,
  maxY: WORLD_HEIGHT,
};

function makeCardSpy(useWebGL: boolean): ProceduralGraphicsLike & {
  ops: RecordedDrawOp[];
  nanCount: number;
} {
  const spy = new MockRecordingGraphics();
  if (!useWebGL) {
    (spy as unknown as { fillTriangle?: undefined }).fillTriangle = undefined;
  }
  return spy as unknown as ProceduralGraphicsLike & { ops: RecordedDrawOp[]; nanCount: number };
}

// ---------------------------------------------------------------------------
// R116-1 [P1]: AshtideScene drawDefenseLineProximityCue omits reducedMotion arg
// ---------------------------------------------------------------------------

describe('[R116-1 · P1] AshtideScene forwards worldReducedMotion to drawDefenseLineProximityCue', () => {
  it('freezes pulsePhase=0 (effectiveFlash=0.45) and bobY=0 on fxGfx under reducedMotion=true', () => {
    const s = mountScene();
    const threatEnemy = makeAsher({ id: 701, x: 270, y: DEFENSE_LINE_Y - 26, radius: 14 });
    s.sim.ashers = [threatEnemy];
    s.visualTimeMs = 150;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: true };

    s.renderWorld(1);

    // Reference direct draw with reducedMotion = true (ground truth) vs reducedMotion = false (buggy pre-fix)
    const refScratch = createDefenseLineThreatScratch();
    const threats = collectDefenseLineThreats(
      refScratch,
      s.sim.ashers,
      s.sim.world.roadLeft,
      s.sim.world.roadRight,
      TOP_ENGAGE_Y,
      s.sim.world.defenseLineY,
    );
    expect(threats.count).toBeGreaterThan(0);

    const refRmTrue = new MockRecordingGraphics();
    drawDefenseLineProximityCue(
      refRmTrue as unknown as DefenseLineGraphicsLike,
      threats,
      s.sim.world.roadLeft,
      s.sim.world.roadRight,
      TOP_ENGAGE_Y,
      s.sim.world.defenseLineY,
      true,
      1,
      0,
      true,
    );

    const refRmFalse = new MockRecordingGraphics();
    drawDefenseLineProximityCue(
      refRmFalse as unknown as DefenseLineGraphicsLike,
      threats,
      s.sim.world.roadLeft,
      s.sim.world.roadRight,
      TOP_ENGAGE_Y,
      s.sim.world.defenseLineY,
      true,
      1,
      0,
      false,
    );

    // Confirm ground-truth reference distinguishes reducedMotion=true from false (non-vacuous)
    expect(refRmTrue.ops).not.toEqual(refRmFalse.ops);

    // The prefix of fxGfx.ops drawn by drawDefenseLineProximityCue must match refRmTrue bit-for-bit
    const actualPrefix = s.fxGfx.ops.slice(0, refRmTrue.ops.length);
    expect(actualPrefix, 'R116-1: defense-line cue on fxGfx must pass reducedMotion=true (effectiveFlash=0.45, bobY=0)').toEqual(
      refRmTrue.ops,
    );

    // Positive control: reducedMotion=false retains animated Flash-ON pulse & bob
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
    s.visualTimeMs = 0;
    s.renderWorld(1);
    const actualNonRmPrefix = s.fxGfx.ops.slice(0, refRmFalse.ops.length);
    expect(actualNonRmPrefix, 'R116-1 positive control: reducedMotion=false retains full Flash-ON cue').toEqual(
      refRmFalse.ops,
    );
  });
});

// ---------------------------------------------------------------------------
// R116-2 [P1]: AshtideScene passes raw flashIntensity instead of combatTransientFi
//              to damageNumberRenderer.render()
// ---------------------------------------------------------------------------

describe('[R116-2 · P1] AshtideScene passes combatTransientFi (0 under reducedMotion) to damageNumberRenderer.render', () => {
  it('suppresses 0xfff5c0 incandescent crit-slash cores on baseGfx and passes flashIntensity=0 under reducedMotion=true', () => {
    const s = mountScene();
    const renderSpy = vi.spyOn(s.damageNumberRenderer, 'render');
    const baseGfx = (s.damageNumberRenderer as unknown as { baseGfx: InstanceType<typeof MockRecordingGraphics> }).baseGfx;

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: true };
    s.damageNumberPool.spawn({ x: 270, y: 360, damage: 42, isCrit: true, armorMitigated: false });
    s.renderWorld(1);

    expect(renderSpy).toHaveBeenCalledTimes(1);
    const rmFlashArg = renderSpy.mock.calls[0]![2];
    expect(rmFlashArg, 'R116-2: reducedMotion=true must pass combatTransientFi=0 to damageNumberRenderer.render').toBe(0);

    // Verify rendered baseGfx drew crit-slash arms but emitted ZERO 0xfff5c0 incandescent cores
    expect(baseGfx.ops.length, 'R116-2: crit-slash arms rendered on baseGfx').toBeGreaterThan(0);
    const whiteHotOpsRm = baseGfx.ops.filter((op) => op.color === 0xfff5c0);
    expect(whiteHotOpsRm.length, 'R116-2: reducedMotion=true must emit 0 0xfff5c0 crit-slash cores').toBe(0);

    // Positive control: reset renderer strobe cooldown, flip reducedMotion=false, verify 0xfff5c0 core IS emitted
    renderSpy.mockClear();
    s.damageNumberRenderer.clear(false);
    s.damageNumberPool.clear();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
    s.damageNumberPool.spawn({ x: 270, y: 340, damage: 42, isCrit: true, armorMitigated: false });
    s.renderWorld(1);

    expect(renderSpy).toHaveBeenCalledTimes(1);
    expect(renderSpy.mock.calls[0]![2], 'R116-2 positive control: reducedMotion=false passes flashIntensity=1').toBe(1);
    expect(
      baseGfx.ops.some((op) => op.color === 0xfff5c0),
      'R116-2 positive control: reducedMotion=false emits 0xfff5c0 incandescent crit-slash core on baseGfx',
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// R116-3 [P1]: Boss FX callsites must enforce 340ms WCAG cross-pool anti-strobe
// ---------------------------------------------------------------------------

describe('[R116-3 · P1] Boss FX callsites enforce 340ms cross-pool bright lock while preserving cold-tick compound bursts', () => {
  it('Phase A: throttles all Boss rings, sparks, shards & blastBands to bright=false when 340ms strobe lock is active', () => {
    // 1. Boss melee turret_hit
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9101 });
      s.sim.ashers = [boss];
      s.sim.tick = 20;
      clearTransientPools(s);
      armActiveStrobeLock(s);

      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 20,
          targetId: boss.id,
          damage: 14,
          sourceX: boss.x,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'melee',
          blockedByAegis: false,
        } as unknown as SimEvent,
      ]);

      const activeRings = s.impactRings.filter((r) => r.active);
      const activeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(activeRings.length, 'Boss melee spawns ring').toBeGreaterThan(0);
      expect(activeSparks.length, 'Boss melee spawns sparks').toBeGreaterThan(0);
      expect(activeRings.every((r) => r.bright === false), 'Boss melee ring throttled during 340ms lock').toBe(true);
      expect(activeSparks.every((p) => p.bright === false), 'Boss melee sparks throttled during 340ms lock').toBe(true);
    }

    // 2. Boss ranged_barrage turret_hit
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9102 });
      s.sim.ashers = [boss];
      s.sim.tick = 21;
      clearTransientPools(s);
      armActiveStrobeLock(s);

      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 21,
          targetId: boss.id,
          damage: 10,
          sourceX: boss.x,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'barrage',
          blockedByAegis: false,
        } as unknown as SimEvent,
      ]);

      const activeRings = s.impactRings.filter((r) => r.active);
      const activeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(activeRings.length, 'Boss barrage hit spawns rings').toBeGreaterThan(0);
      expect(activeSparks.length, 'Boss barrage hit spawns sparks').toBeGreaterThan(0);
      expect(activeRings.every((r) => r.bright === false), 'Boss barrage hit rings throttled').toBe(true);
      expect(activeSparks.every((p) => p.bright === false), 'Boss barrage hit sparks throttled').toBe(true);
    }

    // 3. boss_phase_change
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9103 });
      s.sim.ashers = [boss];
      s.sim.tick = 22;
      clearTransientPools(s);
      armActiveStrobeLock(s);

      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 22,
          targetId: boss.id,
          kind: boss.kind,
          name: boss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '幕涌',
        } as unknown as SimEvent,
      ]);

      const activeRings = s.impactRings.filter((r) => r.active);
      expect(activeRings.length, 'boss_phase_change spawns ring').toBeGreaterThan(0);
      expect(activeRings.every((r) => r.bright === false), 'boss_phase_change ring throttled').toBe(true);
    }

    // 4. Non-deflected heat_flare (both cool-relief and overheated branches + blastBand)
    for (const overheated of [false, true] as const) {
      const s = mountScene();
      const boss = makeBoss({ id: 9104, kind: 'tidebringer-ashencrown', tidebringerId: 'tidebringer-ashencrown' });
      s.sim.ashers = [boss];
      s.sim.turret.overheated = overheated;
      s.sim.tick = 23;
      clearTransientPools(s);
      armActiveStrobeLock(s);

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 23,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 20,
          counterplayBreak: false,
        } as unknown as SimEvent,
      ]);

      const activeRings = s.impactRings.filter((r) => r.active);
      const activeBands = s.blastBands.filter((b) => b.active);
      expect(activeRings.length, `heat_flare(overheated=${overheated}) spawns rings`).toBeGreaterThanOrEqual(2);
      expect(activeBands.length, `heat_flare(overheated=${overheated}) spawns blastBand`).toBeGreaterThan(0);
      expect(
        activeBands.every((b) => b.bright === false),
        `heat_flare(overheated=${overheated}) blastBand throttled under active cross-pool lock`,
      ).toBe(true);
      expect(activeRings.every((r) => r.bright === false), `heat_flare(overheated=${overheated}) rings throttled`).toBe(true);
      if (!overheated) {
        const activeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
        expect(activeSparks.length, 'heat_flare cool-relief spawns sparks').toBeGreaterThan(0);
        expect(activeSparks.every((p) => p.bright === false), 'heat_flare cool-relief sparks throttled').toBe(true);
      }

      // Back-to-back heat_flare while a bright blastBand is active (<340ms) MUST throttle the 2nd blastBand
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 24,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 20,
          counterplayBreak: false,
        } as unknown as SimEvent,
      ]);
      const throttledBands = s.blastBands.filter((b) => b.active && b.bright === false);
      expect(
        throttledBands.length,
        `heat_flare(overheated=${overheated}) back-to-back <340ms blastBand throttled`,
      ).toBeGreaterThanOrEqual(1);
    }

    // 5. lunge_surge
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9105 });
      s.sim.ashers = [boss];
      s.sim.tick = 24;
      clearTransientPools(s);
      armActiveStrobeLock(s);

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 24,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'lunge_surge',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 1,
        } as unknown as SimEvent,
      ]);

      const activeRings = s.impactRings.filter((r) => r.active);
      expect(activeRings.length, 'lunge_surge spawns ring').toBeGreaterThan(0);
      expect(activeRings.every((r) => r.bright === false), 'lunge_surge ring throttled').toBe(true);
    }

    // 6. summon
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9106 });
      const escort = makeAsher({ id: 9161, kind: 'fissure-husk', x: 180, y: 330, summonerBossId: boss.id });
      s.sim.ashers = [boss, escort];
      s.sim.tick = 25;
      clearTransientPools(s);
      armActiveStrobeLock(s);

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 25,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 1,
        } as unknown as SimEvent,
      ]);

      const activeRings = s.impactRings.filter((r) => r.active);
      const activeFlanks = s.bossFlankCuePool.filter((f) => f.active);
      expect(activeRings.length, 'summon spawns ring').toBeGreaterThan(0);
      expect(activeFlanks.length, 'summon spawns flank cue').toBeGreaterThan(0);
      expect(activeRings.every((r) => r.bright === false), 'summon ring throttled').toBe(true);
      expect(activeFlanks.every((f) => f.bright === false), 'summon flank cue stays throttled').toBe(true);
    }

    // 7. shield_tether break
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9107 });
      s.sim.ashers = [boss];
      s.sim.tick = 26;
      clearTransientPools(s);
      armActiveStrobeLock(s);

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 26,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 0,
          counterplayBreak: true,
        } as unknown as SimEvent,
      ]);

      const activeRings = s.impactRings.filter((r) => r.active);
      const activeShards = s.particles.filter((p) => p.active && p.kind === 'shard');
      expect(activeRings.length, 'shield_tether break spawns ring').toBeGreaterThan(0);
      expect(activeShards.length, 'shield_tether break spawns shards').toBeGreaterThan(0);
      expect(activeRings.every((r) => r.bright === false), 'shield_tether break ring throttled').toBe(true);
      expect(activeShards.every((p) => p.bright === false), 'shield_tether break shards throttled').toBe(true);
    }

    // 8. ranged_barrage launch
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9108 });
      s.sim.ashers = [boss];
      s.sim.tick = 27;
      clearTransientPools(s);
      armActiveStrobeLock(s);

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 27,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'ranged_barrage',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 3,
        } as unknown as SimEvent,
      ]);

      const activeRings = s.impactRings.filter((r) => r.active);
      const activeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(activeRings.length, 'ranged_barrage launch spawns ring').toBeGreaterThan(0);
      expect(activeSparks.length, 'ranged_barrage launch spawns sparks').toBeGreaterThan(0);
      expect(activeRings.every((r) => r.bright === false), 'ranged_barrage launch ring throttled').toBe(true);
      expect(activeSparks.every((p) => p.bright === false), 'ranged_barrage launch sparks throttled').toBe(true);
    }

    // 9. charge_interrupt (shield-backfire + pushback drag shards)
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9109, y: 340 });
      s.sim.ashers = [boss];
      s.capturePreStepAsherSnapshots();
      boss.y = 300;
      s.sim.tick = 28;
      clearTransientPools(s);
      armActiveStrobeLock(s);

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 28,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 80,
          counterplayBreak: true,
          backfireShieldDamage: 60,
        } as unknown as SimEvent,
      ]);

      const activeRings = s.impactRings.filter((r) => r.active);
      const activeParticles = s.particles.filter((p) => p.active && (p.kind === 'spark' || p.kind === 'shard'));
      // Note: R54-D1 hard-caps concurrent active !bright impactRings <= 2
      expect(activeRings.length, 'charge_interrupt spawns throttled rings (capped <= 2)').toBe(2);
      expect(activeParticles.length, 'charge_interrupt spawns sparks/shards').toBeGreaterThan(10);
      expect(activeRings.every((r) => r.bright === false), 'charge_interrupt rings throttled').toBe(true);
      expect(activeParticles.every((p) => p.bright === false), 'charge_interrupt sparks/shards throttled').toBe(true);
    }

    // 10. detectBossShieldTetherSnapsForBoss shards under active 340ms lock
    {
      const s = mountScene();
      const veil = makeBoss({ id: 9110, activeTetherCount: 2, shieldTetherReduction: 0.4 });
      const e1 = makeAsher({ id: 9111, kind: 'fissure-husk', x: 180, y: 320, summonerBossId: veil.id });
      const e2 = makeAsher({ id: 9112, kind: 'fissure-husk', x: 360, y: 320, summonerBossId: veil.id });
      s.sim.ashers = [veil, e1, e2];
      s.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 1;
      s.sim.ashers = [veil, e2];
      s.sim.tick = 29;
      clearTransientPools(s);
      armActiveStrobeLock(s);

      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 29,
          targetId: e1.id,
          kind: e1.kind,
          x: e1.x,
          y: e1.y,
          radius: e1.radius,
          angle: -Math.PI / 2,
          overkillDamage: 12,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 8,
        } as SimEvent,
      ]);

      // Verify detectBossShieldTetherSnapsForBoss actually ran (emitted tether-snap arc chain, cyan snap ring & cyan 0x7dd3fc snap shards)
      expect(s.arcChainFxPool.some((a) => a.active), 'tether snap ran and spawned arcChainFx').toBe(true);
      const snapRing = s.impactRings.find(
        (r) => r.active && Math.abs(r.x - e1.x) < 1 && Math.abs(r.y - e1.y) < 1 && (r.color === 0x7dd3fc || r.color === 0x5ea3cc),
      );
      expect(snapRing, 'tether snap spawned cyan snap ring at escort pos').toBeDefined();
      expect(snapRing?.bright, 'tether snap ring throttled during 340ms lock').toBe(false);
      const snapShards = s.particles.filter(
        (p) => p.active && p.kind === 'shard' && p.renderColorHint === 0x7dd3fc,
      );
      expect(snapShards.length, 'tether snap spawned cyan 0x7dd3fc snap shards').toBeGreaterThanOrEqual(1);
      expect(snapShards.every((p) => p.bright === false), 'all tether snap shards throttled during 340ms lock').toBe(true);
    }
  });

  it('Phase B: cold-tick Boss FX preserve same-tick compound bursts, propagate 340ms cross-pool locks, and honor Boss kill ring contract', () => {
    // B1. Cold Boss melee opens bright ring + bright sparks AND locks cross-pool >= 340ms
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9201 });
      s.sim.ashers = [boss];
      s.sim.tick = 50;
      s.resetTransientWorldFxPools(true);
      clearTransientPools(s);

      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 50,
          targetId: boss.id,
          damage: 14,
          sourceX: boss.x,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'melee',
          blockedByAegis: false,
        } as unknown as SimEvent,
      ]);

      expect(s.impactRings.some((r) => r.active && r.bright === true), 'cold Boss melee ring is bright').toBe(true);
      const sparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(sparks.length).toBeGreaterThan(0);
      expect(sparks.every((p) => p.bright === true), 'same-tick Boss melee sparks stay bright').toBe(true);
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);
      expect(s.sparkBrightCooldownMs).toBe(340);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBeGreaterThanOrEqual(340);
      expect(s.sceneBrightOpenedThisFrame).toBe(true);
    }

    // B2. Cold non-deflected heat_flare keeps boss ring + turret ring + relief sparks + blastBand bright on same tick
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9202, kind: 'tidebringer-ashencrown', tidebringerId: 'tidebringer-ashencrown' });
      s.sim.ashers = [boss];
      s.sim.turret.overheated = false;
      s.sim.tick = 60;
      s.resetTransientWorldFxPools(true);
      clearTransientPools(s);

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 60,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 20,
          counterplayBreak: false,
        } as unknown as SimEvent,
      ]);

      const activeRings = s.impactRings.filter((r) => r.active);
      const activeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      const activeBands = s.blastBands.filter((b) => b.active);
      expect(activeRings.length).toBeGreaterThanOrEqual(2);
      expect(activeRings.every((r) => r.bright === true), 'cold heat_flare rings bright').toBe(true);
      expect(activeSparks.every((p) => p.bright === true), 'cold heat_flare sparks bright').toBe(true);
      expect(activeBands.every((b) => b.bright === true), 'cold heat_flare blastBand bright').toBe(true);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBeGreaterThanOrEqual(340);
    }

    // B3. Cold summon preserves BOTH summon ring bright AND same-tick bossFlankCue bright, then blocks next tick
    {
      const s = mountScene();
      const boss = makeBoss({ id: 9203 });
      const escort = makeAsher({ id: 9231, kind: 'fissure-husk', x: 180, y: 330, summonerBossId: boss.id });
      s.sim.ashers = [boss, escort];
      s.sim.tick = 70;
      s.resetTransientWorldFxPools(true);
      clearTransientPools(s);

      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 70,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
          value: 1,
        } as unknown as SimEvent,
      ]);

      expect(s.impactRings.some((r) => r.active && r.bright === true), 'cold summon ring is bright').toBe(true);
      expect(s.bossFlankCuePool.some((f) => f.active && f.bright === true), 'same-tick summon flank cue stays bright').toBe(true);
      expect(s.bossFlankCueBrightCooldownMs).toBeGreaterThanOrEqual(340);
      expect(s.acquireBossFlankCueBright(71), 'next-tick bossFlankCue throttled during 340ms lock').toBe(false);
    }

    // B4. Cold Boss kill ring raises 340ms cross-pool lock (isolated via tier='single' + saturated priority-3 particle pool so neither emitKillShatter nor spawnChainSweep masks it)
    {
      const s = mountScene();
      s.sim.tick = 80;
      s.resetTransientWorldFxPools(true);
      clearTransientPools(s);
      for (const p of s.particles) {
        p.active = true;
        p.kind = 'spark';
        p.priority = 3;
      }

      s.dispatchKillClusters(
        [
          {
            x: 270,
            y: 320,
            angle: -Math.PI / 2,
            spanRadius: 44,
            ringRadius: 110,
            ringAlpha: 0.9,
            ringCount: 1,
            particleBudget: 12,
            shakePower: 1,
            isCrit: true,
            isBoss: true,
            tier: 'single',
            killCount: 1,
          },
        ],
        true,
        true,
      );

      expect(s.impactRings.some((r) => r.active && r.bright === true), 'Boss kill ring stays bright').toBe(true);
      expect(s.hitImpactRingBrightCooldownMs, 'cold Boss kill ring raises 340ms impactRing lock').toBe(340);
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'cold Boss kill ring raises cross-pool lock >= 340ms').toBeGreaterThanOrEqual(340);
      expect(s.sceneBrightOpenedThisFrame, 'cold Boss kill ring notifies damageNumberRenderer').toBe(true);
    }

    // B5. Cold [boss_phase_change, rule_override] on same tick (T20 Ashencrown P1->P2 / P2->P3) preserves bossLawSweepBright=true & bright decree rings, then throttles next-tick rule_override
    {
      const s = mountScene();
      const crown = makeBoss({
        id: 9205,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        name: '灰冕潮主',
      });
      s.sim.ashers = [crown];
      s.sim.tick = 90;
      s.resetTransientWorldFxPools(true);
      clearTransientPools(s);

      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 90,
          targetId: crown.id,
          kind: crown.kind,
          name: crown.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '第二律法',
        } as unknown as SimEvent,
        {
          type: 'boss_ability',
          tick: 90,
          targetId: crown.id,
          kind: crown.kind,
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: crown.x,
          y: crown.y,
          value: 2,
        } as unknown as SimEvent,
      ]);

      const sameTickRings = s.impactRings.filter((r) => r.active);
      expect(sameTickRings.length, 'phase_change + rule_override emits 3 rings').toBe(3);
      expect(sameTickRings.every((r) => r.bright === true), 'same-tick phase_change + decree rings stay bright').toBe(true);
      expect(s.bossLawSweepBright, 'same-tick rule_override preserves bossLawSweepBright=true').toBe(true);
      expect(s.bossLawSweepBrightCooldownMs).toBeGreaterThanOrEqual(340);

      // Next tick (<340ms) rule_override MUST throttle cleanly
      clearTransientPools(s);
      s.sim.tick = 91;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 91,
          targetId: crown.id,
          kind: crown.kind,
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: crown.x,
          y: crown.y,
          value: 3,
        } as unknown as SimEvent,
      ]);

      const nextTickRings = s.impactRings.filter((r) => r.active);
      expect(nextTickRings.length, 'next-tick rule_override emits throttled decree rings').toBeGreaterThanOrEqual(2);
      expect(nextTickRings.every((r) => r.bright === false), 'next-tick decree rings throttled').toBe(true);
      expect(s.bossLawSweepBright, 'next-tick rule_override throttles bossLawSweepBright=false').toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// R116-4 [P2]: cardFaceVisuals.ts 4 renderers sanitize timeSec=1e308
//              (preventing Infinity -> NaN pulse01/scroll01 & vanished vents)
// ---------------------------------------------------------------------------

describe('[R116-4 · P2] cardFaceVisuals.ts 4 renderers sanitize extreme timeSec=1e308 without NaN or Flash-OFF collapse', () => {
  it('drawSlagPlateBarrierCue preserves all 4 cyan cooling vents & Flash-ON colors at timeSec=1e308', () => {
    for (const useWebGL of [true, false] as const) {
      const ref = makeCardSpy(useWebGL);
      drawSlagPlateBarrierCue(ref, {
        x: TURRET_X,
        y: TURRET_Y,
        radiusPx: 32.5,
        barrierRatio: 0.85,
        defenseLineY: DEFENSE_LINE_Y,
        timeSec: 0,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
        bounds: HIGHWAY_BOUNDS,
        alphaScale: 1,
      });

      const extreme = makeCardSpy(useWebGL);
      drawSlagPlateBarrierCue(extreme, {
        x: TURRET_X,
        y: TURRET_Y,
        radiusPx: 32.5,
        barrierRatio: 0.85,
        defenseLineY: DEFENSE_LINE_Y,
        timeSec: 1e308,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
        bounds: HIGHWAY_BOUNDS,
        alphaScale: 1,
      });

      expect(
        ref.ops.length,
        `slagPlate(useWebGL=${useWebGL}) ref emits non-empty plates + cooling vents`,
      ).toBeGreaterThanOrEqual(useWebGL ? 40 : 4);
      expect(extreme.nanCount, `slagPlate(useWebGL=${useWebGL}) 0 NaN`).toBe(0);
      expect(extreme.ops.length, `slagPlate(useWebGL=${useWebGL}) must not drop cooling vents at timeSec=1e308`).toBe(
        ref.ops.length,
      );
      expect(extreme.ops, `slagPlate(useWebGL=${useWebGL}) matches sanitized timeSec=0 parity`).toEqual(ref.ops);
    }
  });

  it('drawVolatileAshfallShellCue, drawKilnDraftWindOverlay & drawElectricFilament preserve Flash-ON colors and geometry at timeSec=1e308', () => {
    for (const useWebGL of [true, false] as const) {
      // 1. drawVolatileAshfallShellCue
      const shellRef = makeCardSpy(useWebGL);
      const shellExt = makeCardSpy(useWebGL);
      const shellOpts = {
        x: 270,
        y: 360,
        radiusPx: 18,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
        bounds: HIGHWAY_BOUNDS,
        alphaScale: 1,
      };
      drawVolatileAshfallShellCue(shellRef, { ...shellOpts, timeSec: 0 });
      drawVolatileAshfallShellCue(shellExt, { ...shellOpts, timeSec: 1e308 });
      expect(shellRef.ops.length, `volatileAshfallShell(useWebGL=${useWebGL}) non-empty`).toBeGreaterThan(0);
      expect(shellExt.nanCount).toBe(0);
      expect(shellExt.ops, `volatileAshfallShell(useWebGL=${useWebGL}) parity at 1e308`).toEqual(shellRef.ops);

      // 2. drawKilnDraftWindOverlay
      const kilnRef = makeCardSpy(useWebGL);
      const kilnExt = makeCardSpy(useWebGL);
      const kilnOpts = {
        active: true,
        leftX: ROAD_LEFT,
        rightX: ROAD_RIGHT,
        topY: TOP_ENGAGE_Y,
        bottomY: DEFENSE_LINE_Y,
        activeRatio: 0.75,
        onsetProgress: 0.5,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
        bounds: HIGHWAY_BOUNDS,
        alphaScale: 1,
      };
      drawKilnDraftWindOverlay(kilnRef, { ...kilnOpts, timeSec: 0 });
      drawKilnDraftWindOverlay(kilnExt, { ...kilnOpts, timeSec: 1e308 });
      expect(kilnRef.ops.length, `kilnDraftWind(useWebGL=${useWebGL}) non-empty`).toBeGreaterThan(0);
      expect(kilnExt.nanCount).toBe(0);
      expect(kilnExt.ops.length, `kilnDraftWind(useWebGL=${useWebGL}) must not drop chevrons at 1e308`).toBe(
        kilnRef.ops.length,
      );
      expect(kilnExt.ops, `kilnDraftWind(useWebGL=${useWebGL}) parity at 1e308`).toEqual(kilnRef.ops);

      // 3. drawElectricFilament
      const filRef = makeCardSpy(useWebGL);
      const filExt = makeCardSpy(useWebGL);
      const filOpts = {
        x1: 160,
        y1: 360,
        x2: 380,
        y2: 360,
        remainingRatio: 0.8,
        seed: 47,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
        bounds: HIGHWAY_BOUNDS,
        alphaScale: 1,
      };
      drawElectricFilament(filRef, { ...filOpts, timeSec: 0 });
      drawElectricFilament(filExt, { ...filOpts, timeSec: 1e308 });
      expect(filRef.ops.length, `electricFilament(useWebGL=${useWebGL}) non-empty`).toBeGreaterThan(0);
      expect(filExt.nanCount).toBe(0);
      expect(filExt.ops, `electricFilament(useWebGL=${useWebGL}) parity at 1e308`).toEqual(filRef.ops);
    }
  });
});

// ---------------------------------------------------------------------------
// R116-5 [P2]: AshtideScene wires reducedMotion to all 5 persistent Commit #62 FX
// ---------------------------------------------------------------------------

describe('[R116-5 · P2] AshtideScene propagates reducedMotion to all 5 persistent Commit #62 cardFaceVisuals callsites', () => {
  it('sets reducedMotion=true under reducedMotion and flips to false when disabled on all 5 scratch options', () => {
    const s = mountScene();
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 20;
    const em = s.sim.expansionMods!;
    em.hasSlagBleedCooler = true;
    em.slagBleedActive = true;
    em.hasEmergencyBulkhead = true;
    em.bulkheadInvulnTicksLeft = 30;
    em.bulkheadInvulnDurationTicks = 60;
    em.hasWeldDroneBay = true;
    em.hasCryoInversion = true;
    em.hasChokeBoreSabot = true;
    em.chokeBoreSpreadMult = 0.25;
    s.sim.deployables = [
      {
        id: 801,
        kind: 'weld_drone',
        x: TURRET_X - 54,
        y: TURRET_Y - 12,
        radius: 14,
        side: -1,
        tier0Boosted: false,
      } as unknown as NonNullable<SimState['deployables']>[number],
    ];
    s.slagBleedBandRatio = 0.8;
    s.cryoInversionHaloRatio = 0.85;
    // Phase 1: Steady emergency bulkhead callsite only (pool inactive -> proves callsite 36196 itself)
    for (const slot of s.emergencyBulkheadFxPool) slot.active = false;

    s.visualTimeMs = 450;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: true };
    s.renderWorld(1);

    expect(s.weldDroneOptScratch.reducedMotion, 'weldDroneOptScratch.reducedMotion === true').toBe(true);
    expect(s.slagBleedOptScratch.reducedMotion, 'slagBleedOptScratch.reducedMotion === true').toBe(true);
    expect(s.emergencyBulkheadOptScratch.reducedMotion, 'steady emergencyBulkheadOptScratch.reducedMotion === true').toBe(true);
    expect(s.cryoInversionOptScratch.reducedMotion, 'cryoInversionOptScratch.reducedMotion === true').toBe(true);
    expect(s.chokeBoreOptScratch.reducedMotion, 'chokeBoreOptScratch.reducedMotion === true').toBe(true);

    // Flip reducedMotion=false and verify all 5 clear cleanly (steady bulkhead isolated)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
    s.renderWorld(1);

    expect(s.weldDroneOptScratch.reducedMotion, 'weldDroneOptScratch.reducedMotion === false').toBe(false);
    expect(s.slagBleedOptScratch.reducedMotion, 'slagBleedOptScratch.reducedMotion === false').toBe(false);
    expect(s.emergencyBulkheadOptScratch.reducedMotion, 'steady emergencyBulkheadOptScratch.reducedMotion === false').toBe(false);
    expect(s.cryoInversionOptScratch.reducedMotion, 'cryoInversionOptScratch.reducedMotion === false').toBe(false);
    expect(s.chokeBoreOptScratch.reducedMotion, 'chokeBoreOptScratch.reducedMotion === false').toBe(false);

    // Phase 2: Transient pooled emergency bulkhead callsite only (steady inactive -> proves callsite 39098 itself)
    em.bulkheadInvulnTicksLeft = 0;
    if (s.emergencyBulkheadFxPool.length > 0) {
      const slot = s.emergencyBulkheadFxPool[0]!;
      slot.active = true;
      slot.bright = true;
      slot.remainingMs = 300;
      slot.lifeMs = 600;
      slot.invulnTicks = 60;
    }
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: true };
    s.renderWorld(1);
    expect(s.emergencyBulkheadOptScratch.reducedMotion, 'pooled emergencyBulkheadOptScratch.reducedMotion === true').toBe(true);

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
    s.renderWorld(1);
    expect(s.emergencyBulkheadOptScratch.reducedMotion, 'pooled emergencyBulkheadOptScratch.reducedMotion === false').toBe(false);
  });
});
