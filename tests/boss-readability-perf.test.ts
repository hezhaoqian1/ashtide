import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  computeBossVisualRadius,
  computeBossWalkInRenderY,
  type AccessibilitySettings,
  type BossPresentationController,
  type BossSilhouetteExtents,
  type DamageNumberPool,
  type EntityLodTier,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  TURRET_X,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Recording WebGL Graphics Spy (tracks rects & triangles with exact coords)
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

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

class RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public strokePathCalls = 0;
  public readonly rects: RecordedRect[] = [];
  public readonly triangles: RecordedTri[] = [];

  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public clear(): this {
    this.rects.length = 0;
    this.triangles.length = 0;
    this.strokePathCalls = 0;
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(): this { return this; }
  public fillRect(x: number, y: number, w: number, h: number): this {
    if (this.fillAlpha <= 0 || w <= 0 || h <= 0) return this;
    this.rects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }
  public strokeRect(): this { return this; }
  public fillTriangle(
    x0: number, y0: number, x1: number, y1: number, x2: number, y2: number,
  ): this {
    if (this.fillAlpha <= 0) return this;
    this.triangles.push({
      x0, y0, x1, y1, x2, y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  public fillPath(): this { return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

// ---------------------------------------------------------------------------
// Headless Phaser Scene Mock
// ---------------------------------------------------------------------------

const { MockSceneBase } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Array<(...args: unknown[]) => void>>();
    public on(ev: string, fn: (...args: unknown[]) => void): this {
      const list = this.map.get(ev) ?? [];
      list.push(fn);
      this.map.set(ev, list);
      return this;
    }
    public once(ev: string, fn: (...args: unknown[]) => void): this { return this.on(ev, fn); }
    public off(ev: string, fn?: (...args: unknown[]) => void): this {
      if (!fn) { this.map.delete(ev); return this; }
      const list = this.map.get(ev);
      if (list) this.map.set(ev, list.filter((f) => f !== fn));
      return this;
    }
    public emit(ev: string, ...args: unknown[]): boolean {
      const list = this.map.get(ev);
      if (!list) return false;
      for (const fn of [...list]) fn(...args);
      return true;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 64;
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
    public readonly time = { now: 1000 };
    public readonly keysByCode = new Map<number, StubKey>();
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

interface SceneInternals {
  sim: SimState;
  worldGfx: RecordingGraphics;
  fxGfx: RecordingGraphics;
  hudGfx: RecordingGraphics;
  accessibility: AccessibilitySettings;
  bossPresentation: BossPresentationController;
  bossInputScratch: { activeBoss: Asher | null };
  bossWalkInScratch: { renderY: number; entryProgress: number; fullyInFrame: boolean };
  activeBossScratch: Asher[];
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  damageNumberPool: DamageNumberPool;
  soundEngine: {
    playShieldBlockClang: () => void;
    consumeSimEvents: (events: readonly SimEvent[]) => void;
  };
  renderInterp: { snap: (sim: SimState) => void };
  bannerTimerMs: number;
  bannerLabel: { text: string; setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  muzzleFlash: { remainingMs: number };
  aimX: number;
  aimY: number;
  prePierceBlockShieldCount: number;
  prePierceBlockShieldIds: Int32Array;
  midTickDisplacedIds: Int32Array;
  midTickDisplacedCount: number;
  midTickDisplacedSet?: { size: number; has: (id: number) => boolean };
  bulwarkEmitterPool: Array<{
    id: number;
    simX: number;
    simY: number;
    drawX: number;
    drawY: number;
    radius: number;
    radiusSq: number;
    dr: number;
  }>;
  activeBulwarkEmitterCount: number;
  bossEscortAuraPool: Array<{
    id: number;
    simX: number;
    simY: number;
    radiusSq: number;
    dr: number;
  }>;
  activeBossEscortAuraCount: number;
  auraUnionValid?: boolean;
  capturePreStepAsherSnapshots: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
  syncDamageNumberBossSilhouette: (renderAlpha?: number, activeBossOverride?: Asher | null) => void;
  renderWorld: (alpha: number) => void;
  drawAsher: (
    g: GraphicsLike,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: EntityLodTier,
    skipGroundAura?: boolean,
  ) => void;
  showBanner: (message: string, durationMs: number, subtitle?: string) => void;
  considerShake: (kind: string, angle?: number) => void;
  spawnImpactRing: (...args: unknown[]) => void;
  spawnArcChainFx: (...args: unknown[]) => void;
  spawnParticle: (...args: unknown[]) => void;
  showBossCounterplayCallout: (...args: unknown[]) => void;
  findPrePierceBlockShieldIndex: (id: number) => number;
  recordPrePierceBlockShieldId: (id: number, x: number, y: number, skipDedupe?: boolean) => void;
  recordMidTickDisplacedId: (id: number) => void;
  isMidTickDisplacedTarget: (id: number) => boolean;
  classifyBulwarkProtectionSource: (asher: Asher) => 0 | 1 | 2;
  startNewRun: (seed?: number) => void;
  events: { emit: (ev: string) => void };
}

const activeScenes: AshtideScene[] = [];

function mountScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.worldGfx = new RecordingGraphics();
  s.fxGfx = new RecordingGraphics();
  s.hudGfx = new RecordingGraphics();
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.painShackles = [];
  s.sim.vacuumLanes = [];
  s.sim.tideState.pendingSpawns = [];
  s.sim.phase = 'combat';
  s.sim.tick = 200;
  s.sim.turret.fireCooldown = 9999;
  s.pointerDownLeft = false;
  s.leftClickBuffered = false;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.muzzleFlash.remainingMs = 0;
  s.aimX = TURRET_X;
  s.aimY = 180;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1,
    kind: 'crawler',
    name: '灰爬',
    archetype: 'fodder',
    x: TURRET_X,
    y: 360,
    vx: 0,
    vy: 30,
    radius: 14,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    hardness: 0,
    speed: 30,
    damage: 10,
    reward: 5,
    kbResist: 0,
    isBoss: false,
    formIndex: 1,
    slowTimer: 0,
    slowFactor: 1,
    burnTimer: 0,
    burnDps: 0,
    markTimer: 0,
    markBonus: 0,
    hitFlashTicks: 0,
    ...overrides,
  } as Asher;
}

function makeBoss(
  id: number,
  tidebringerId: 'tidebringer-ironspine' | 'tidebringer-veilcaster' | 'tidebringer-breachfang' | 'tidebringer-ashencrown',
  overrides: Partial<Asher> = {},
): Asher {
  const names: Record<typeof tidebringerId, string> = {
    'tidebringer-ironspine': '铁脊执潮者',
    'tidebringer-veilcaster': '灰幕铸潮者',
    'tidebringer-breachfang': '蚀壁冲潮者',
    'tidebringer-ashencrown': '终烬执潮者',
  };
  return makeAsher({
    id,
    kind: tidebringerId,
    tidebringerId,
    name: names[tidebringerId],
    archetype: 'warden',
    isBoss: true,
    radius: tidebringerId === 'tidebringer-ashencrown' ? 46 : 44,
    x: TURRET_X,
    y: 260,
    hp: 2000,
    maxHp: 3000,
    shield: 0,
    maxShield: 0,
    formIndex: 1,
    entranceComplete: true,
    phaseTransitionTicks: 0,
    ...overrides,
  });
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

describe('Commit #86A — Boss Readability, Multi-Boss Isolation & 200-Entity Perf', () => {
  // -------------------------------------------------------------------------
  // 1. [R46-C2-2 · P2] Per-boss phase-change tether-snap gate
  // -------------------------------------------------------------------------
  it('1. [R46-C2-2] preserves Boss #2 shield-tether snap VFX/callout when Boss #1 phase-changes in the same tick, while still suppressing self phase-change snaps', () => {
    // Sub-case A: Boss #1 (Ironspine) phase-changes in same batch as Boss #2 (Veilcaster) loses a tethered escort
    {
      const { s } = mountScene();
      const iron = makeBoss(1001, 'tidebringer-ironspine', { x: 180, y: 240, formIndex: 1 });
      const veil = makeBoss(1002, 'tidebringer-veilcaster', {
        x: 360,
        y: 260,
        formIndex: 1,
        shieldTetherReduction: 0.5,
        activeTetherCount: 2,
        shieldTetherMaxLinks: 2,
      });
      const escort1 = makeAsher({ id: 1003, kind: 'fissure-husk', summonerBossId: veil.id, x: 320, y: 340 });
      const escort2 = makeAsher({ id: 1004, kind: 'fissure-husk', summonerBossId: veil.id, x: 400, y: 340 });

      s.sim.ashers = [iron, veil, escort1, escort2];
      s.capturePreStepAsherSnapshots();

      // Post-step: Ironspine shifts to form 2, escort1 is killed, Veilcaster drops to 1 tether
      iron.formIndex = 2;
      veil.activeTetherCount = 1;
      s.sim.ashers = [iron, veil, escort2];

      const arcSpy = vi.spyOn(s, 'spawnArcChainFx');
      const ringSpy = vi.spyOn(s, 'spawnImpactRing');
      const particleSpy = vi.spyOn(s, 'spawnParticle');
      const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
      const calloutSpy = vi.spyOn(s, 'showBossCounterplayCallout');

      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 201,
          targetId: iron.id,
          kind: iron.kind,
          name: iron.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '裂脊召潮',
          shieldGranted: 180,
        } as SimEvent,
        {
          type: 'kill',
          tick: 201,
          targetId: escort1.id,
          kind: escort1.kind,
          x: escort1.x,
          y: escort1.y,
          angle: -Math.PI / 2,
          overkillDamage: 12,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 10,
        } as SimEvent,
      ]);

      expect(arcSpy, 'Boss #2 tether snap arc chain must fire despite Boss #1 phase change').toHaveBeenCalledTimes(1);
      expect(
        ringSpy.mock.calls.filter((c) => c[0] === escort1.x && c[1] === escort1.y && c[2] === 12 && c[3] === 54).length,
        'Boss #2 tether snap 54px cyan ring must fire at escort1 pos',
      ).toBe(1);
      expect(
        particleSpy.mock.calls.filter((c) => c[0] === escort1.x && c[1] === escort1.y && c[7] === 'shard').length,
        'Boss #2 tether snap must emit 6 shatter shards',
      ).toBe(6);
      expect(clangSpy, 'Boss #2 tether snap must play shield-block clang').toHaveBeenCalledTimes(1);
      expect(calloutSpy, 'Boss #2 tether snap must show remaining-tether callout').toHaveBeenCalledWith(
        '链结击破 · 余1链',
        escort1.x,
        escort1.y,
        expect.any(String),
        760,
        'tether',
      );
    }

    // Sub-case B: Veilcaster ITSELF phase-changes in the same batch (even with phaseTransitionTicks === 0)
    // -> must suppress its own tether snap VFX/callout
    {
      const { s } = mountScene();
      const veil = makeBoss(1012, 'tidebringer-veilcaster', {
        x: TURRET_X,
        y: 260,
        formIndex: 1,
        shieldTetherReduction: 0.5,
        activeTetherCount: 2,
        shieldTetherMaxLinks: 2,
        phaseTransitionTicks: 0,
      });
      const escort1 = makeAsher({ id: 1013, kind: 'fissure-husk', summonerBossId: veil.id, x: 220, y: 340 });
      const escort2 = makeAsher({ id: 1014, kind: 'fissure-husk', summonerBossId: veil.id, x: 320, y: 340 });
      s.sim.ashers = [veil, escort1, escort2];
      s.capturePreStepAsherSnapshots();

      veil.formIndex = 2;
      veil.activeTetherCount = 1;
      s.sim.ashers = [veil, escort2];

      const arcSpy = vi.spyOn(s, 'spawnArcChainFx');
      const calloutSpy = vi.spyOn(s, 'showBossCounterplayCallout');

      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 202,
          targetId: veil.id,
          kind: veil.kind,
          name: veil.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '交叉火力',
          shieldGranted: 120,
        } as SimEvent,
        {
          type: 'kill',
          tick: 202,
          targetId: escort1.id,
          kind: escort1.kind,
          x: escort1.x,
          y: escort1.y,
          angle: -Math.PI / 2,
          overkillDamage: 8,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 10,
        } as SimEvent,
      ]);

      expect(arcSpy, 'Self phase-changing Veilcaster must suppress tether snap arc').not.toHaveBeenCalled();
      expect(calloutSpy, 'Self phase-changing Veilcaster must suppress tether callout').not.toHaveBeenCalled();
    }
  });

  // -------------------------------------------------------------------------
  // 2. [R47-C2-1 · P1] Multi-boss secondary phase change banner isolation
  // -------------------------------------------------------------------------
  it('2. [R47-C2-1] suppresses top HUD phase banner for secondary Boss while keeping onPhaseChange/shake/world ring, and allows banner on primary phase change or same-tick primary-death takeover', () => {
    const { s } = mountScene();
    const boss1 = makeBoss(2001, 'tidebringer-ironspine', { x: 190, y: 250, formIndex: 1 });
    const boss2 = makeBoss(2002, 'tidebringer-veilcaster', { x: 350, y: 270, formIndex: 1 });
    s.sim.ashers = [boss1, boss2];
    s.syncBossPresentationSnapshot(16, false);

    const bannerSpy = vi.spyOn(s, 'showBanner');
    const presSpy = vi.spyOn(s.bossPresentation, 'onPhaseChange');
    const shakeSpy = vi.spyOn(s, 'considerShake');
    const ringSpy = vi.spyOn(s, 'spawnImpactRing');

    // A. Secondary boss (boss2) changes phase while primary boss1 is alive -> NO top banner, YES onPhaseChange/shake/ring
    boss2.formIndex = 2;
    s.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: 210,
        targetId: boss2.id,
        kind: boss2.kind,
        name: boss2.name,
        fromForm: 1,
        toForm: 2,
        phaseName: '交叉火力',
        shieldGranted: 120,
      } as SimEvent,
    ]);
    expect(bannerSpy, 'Secondary Boss phase change must NOT overwrite primary top HUD banner').not.toHaveBeenCalled();
    expect(presSpy, 'Secondary Boss still forwards onPhaseChange to bossPresentation').toHaveBeenCalledWith(
      1,
      2,
      {
        flashEnabled: s.accessibility.flashEnabled,
        flashIntensity: s.accessibility.flashIntensity,
        reducedMotion: false,
      },
      boss2.kind,
      boss2.id,
    );
    expect(shakeSpy, 'Secondary Boss phase change still triggers shake').toHaveBeenCalledWith(
      'boss_phase_change', Math.PI / 2,
    );
    expect(
      ringSpy.mock.calls.some((c) => c[0] === boss2.x && c[1] === boss2.y),
      'Secondary Boss phase change still spawns world impact ring at boss2',
    ).toBe(true);

    // B. Primary boss (boss1) changes phase while both alive -> YES top banner
    bannerSpy.mockClear();
    boss1.formIndex = 2;
    s.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: 211,
        targetId: boss1.id,
        kind: boss1.kind,
        name: boss1.name,
        fromForm: 1,
        toForm: 2,
        phaseName: '裂脊召潮',
        shieldGranted: 150,
      } as SimEvent,
    ]);
    expect(bannerSpy, 'Primary Boss phase change must display top banner').toHaveBeenCalledTimes(1);
    expect(bannerSpy.mock.calls[0]![0]).toBe('铁脊执潮者 · 形态二：裂脊召潮');

    // C1. Same-tick primary death (boss1 killed in events batch even if still present in sim.ashers) -> boss2 takes over & shows banner
    bannerSpy.mockClear();
    boss2.formIndex = 3;
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 212,
        targetId: boss1.id,
        kind: boss1.kind,
        x: boss1.x,
        y: boss1.y,
        angle: -Math.PI / 2,
        overkillDamage: 50,
        isCrit: false,
        isBoss: true,
        isSplit: false,
        reward: 100,
      } as SimEvent,
      {
        type: 'boss_phase_change',
        tick: 212,
        targetId: boss2.id,
        kind: boss2.kind,
        name: boss2.name,
        fromForm: 2,
        toForm: 3,
        phaseName: '孤幕崩压',
        shieldGranted: 160,
      } as SimEvent,
    ]);
    expect(bannerSpy, 'Takeover Boss #2 must show top banner when Boss #1 dies in same batch').toHaveBeenCalledTimes(1);
    expect(bannerSpy.mock.calls[0]![0]).toBe('灰幕铸潮者 · 形态三：孤幕崩压');

    // C2. Post-step removal (boss1 already spliced from sim.ashers, stale bossInputScratch.activeBoss still holds boss1)
    bannerSpy.mockClear();
    s.bossInputScratch.activeBoss = boss1;
    s.sim.ashers = [boss2];
    s.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: 213,
        targetId: boss2.id,
        kind: boss2.kind,
        name: boss2.name,
        fromForm: 2,
        toForm: 3,
        phaseName: '孤幕崩压',
        shieldGranted: 160,
      } as SimEvent,
    ]);
    expect(bannerSpy, 'Takeover Boss #2 must show banner after Boss #1 leaves sim.ashers').toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------------------
  // 3. [R46-C3-1 · P2] syncDamageNumberBossSilhouette expands for interrupt & stagger arcs
  // -------------------------------------------------------------------------
  it('3. [R46-C3-1] expands syncDamageNumberBossSilhouette bottomExtent & halfWidth during interruptible telegraphs and stagger, keeping normal & heat_flare envelopes unchanged', () => {
    const { s } = mountScene();
    const spy = vi.spyOn(s.damageNumberPool, 'setBossSilhouetteExclusion');

    // 3A. Normal & heat_flare Veilcaster keeps exact baseline envelope (r*1.48, r*1.04)
    const veil = makeBoss(3001, 'tidebringer-veilcaster', { formIndex: 1, radius: 44, x: TURRET_X, y: 260 });
    const veilR = computeBossVisualRadius(veil.radius);
    s.sim.ashers = [veil];
    s.renderInterp.snap(s.sim);

    s.syncDamageNumberBossSilhouette(1, veil);
    const normalExt = { ...(spy.mock.calls[0]![3] as BossSilhouetteExtents) };
    expect(normalExt.halfWidth).toBeCloseTo(veilR * 1.48, 5);
    expect(normalExt.bottomExtent).toBeCloseTo(veilR * 1.04, 5);

    spy.mockClear();
    veil.telegraphKind = 'heat_flare';
    veil.telegraphTicksLeft = 30;
    s.syncDamageNumberBossSilhouette(1, veil);
    const flareExt = { ...(spy.mock.calls[0]![3] as BossSilhouetteExtents) };
    expect(flareExt.halfWidth, 'heat_flare must not inflate silhouette').toBeCloseTo(normalExt.halfWidth!, 5);
    expect(flareExt.bottomExtent, 'heat_flare must not inflate silhouette').toBeCloseTo(normalExt.bottomExtent!, 5);

    // 3B. Interruptible ranged_barrage telegraph expands bottomExtent & halfWidth beyond interruptArcR outer backing
    spy.mockClear();
    veil.telegraphKind = 'ranged_barrage';
    veil.telegraphTicksLeft = 35;
    veil.telegraphTotalTicks = 45;
    s.syncDamageNumberBossSilhouette(1, veil);
    const barrageExt = { ...(spy.mock.calls[0]![3] as BossSilhouetteExtents) };
    const expectedVeilInterruptR = veilR + 24;
    expect(barrageExt.bottomExtent, 'ranged_barrage bottomExtent clears interrupt arc + backing').toBeGreaterThanOrEqual(
      expectedVeilInterruptR + 6,
    );
    expect(barrageExt.halfWidth, 'ranged_barrage halfWidth clears interrupt arc + backing').toBeGreaterThanOrEqual(
      expectedVeilInterruptR + 6,
    );
    expect(barrageExt.topExtent, 'ranged_barrage bottom-hemisphere arc keeps neutral topExtent').toBeCloseTo(
      normalExt.topExtent!,
      5,
    );

    // Negative [R29-R1] parity guards: phaseTransitionTicks > 0, entering, or telegraphTotalTicks <= 0 must NOT inflate silhouette
    for (const [label, mut] of [
      ['phaseTransitionTicks > 0', () => { veil.phaseTransitionTicks = 20; veil.entranceComplete = true; veil.telegraphTotalTicks = 45; }],
      ['entering boss', () => { veil.phaseTransitionTicks = 0; veil.entranceComplete = false; veil.y = 80; veil.telegraphTotalTicks = 45; }],
      ['telegraphTotalTicks === 0', () => { veil.phaseTransitionTicks = 0; veil.entranceComplete = true; veil.y = 260; veil.telegraphTotalTicks = 0; }],
    ] as const) {
      mut();
      s.renderInterp.snap(s.sim);
      spy.mockClear();
      s.syncDamageNumberBossSilhouette(1, veil);
      const suppressedExt = { ...(spy.mock.calls[0]![3] as BossSilhouetteExtents) };
      expect(suppressedExt.bottomExtent, `${label} must not inflate bottomExtent`).toBeCloseTo(normalExt.bottomExtent!, 5);
      expect(suppressedExt.halfWidth, `${label} must not inflate halfWidth`).toBeCloseTo(normalExt.halfWidth!, 5);
    }
    veil.phaseTransitionTicks = 0;
    veil.entranceComplete = true;
    veil.y = 260;
    veil.telegraphTotalTicks = 45;
    s.renderInterp.snap(s.sim);
    s.syncDamageNumberBossSilhouette(1, veil);

    // End-to-end DamageNumberPool check: a black-gold crit plate spawned right over the forward interrupt arc is routed clear
    const critItem = s.damageNumberPool.spawn({
      x: TURRET_X,
      y: 260 + expectedVeilInterruptR,
      damage: 1420,
      isCrit: true,
      armorMitigated: false,
      targetId: String(veil.id),
      revealDelayMs: 0,
    });
    const critClearX =
      critItem.x + critItem.boxWidth * 0.5 <= TURRET_X - barrageExt.halfWidth! + 1e-3 ||
      critItem.x - critItem.boxWidth * 0.5 >= TURRET_X + barrageExt.halfWidth! - 1e-3;
    const critClearY =
      critItem.y - critItem.boxHeight * 0.5 >= 260 + barrageExt.bottomExtent! - 1e-3 ||
      critItem.y + critItem.boxHeight * 0.5 <= 260 - barrageExt.topExtent! + 1e-3;
    expect(critClearX || critClearY, 'crit plate must vacate Veilcaster forward interrupt arc').toBe(true);

    // 3C. Breachfang lunge_surge uses Breachfang's larger fang-clearing interruptArcR (ceil(r*1.48+7))
    const breach = makeBoss(3002, 'tidebringer-breachfang', {
      formIndex: 3,
      radius: 46,
      x: TURRET_X,
      y: 280,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 24,
      telegraphTotalTicks: 45,
    });
    const breachR = computeBossVisualRadius(breach.radius);
    const expectedBreachInterruptR = Math.max(breachR + 24, Math.ceil(breachR * 1.48 + 7));
    spy.mockClear();
    s.sim.ashers = [breach];
    s.renderInterp.snap(s.sim);
    s.syncDamageNumberBossSilhouette(1, breach);
    const lungeExt = { ...(spy.mock.calls[0]![3] as BossSilhouetteExtents) };
    expect(lungeExt.bottomExtent, 'Breachfang lunge_surge bottomExtent clears fang-clearing interrupt arc').toBeGreaterThanOrEqual(
      expectedBreachInterruptR + 6,
    );
    expect(lungeExt.halfWidth, 'Breachfang lunge_surge halfWidth clears fang-clearing interrupt arc').toBeGreaterThanOrEqual(
      expectedBreachInterruptR + 6,
    );

    // 3D. Interrupt stagger expands bottomExtent & halfWidth beyond staggerArcR + backing (6.2px/2 -> +4)
    const iron = makeBoss(3003, 'tidebringer-ironspine', {
      formIndex: 2,
      radius: 44,
      x: TURRET_X,
      y: 260,
      chargeInterruptStaggerTicks: 45,
    });
    const ironR = computeBossVisualRadius(iron.radius);
    spy.mockClear();
    s.sim.ashers = [iron];
    s.renderInterp.snap(s.sim);
    s.syncDamageNumberBossSilhouette(1, iron);
    const staggerExt = { ...(spy.mock.calls[0]![3] as BossSilhouetteExtents) };
    expect(staggerExt.bottomExtent, 'stagger bottomExtent clears staggerArcR + backing').toBeGreaterThanOrEqual(
      ironR + 18 + 4,
    );
    expect(staggerExt.topExtent, 'stagger topExtent clears full 360° stagger ring at 12-o-clock').toBeGreaterThanOrEqual(
      ironR + 18 + 4,
    );
    expect(staggerExt.halfWidth, 'stagger halfWidth clears staggerArcR + backing').toBeGreaterThanOrEqual(
      ironR + 18 + 4,
    );

    // Breachfang stagger uses Breachfang staggerArcR (max(r+22, ceil(r*1.48+5)) + 4) across halfWidth, topExtent & bottomExtent
    breach.telegraphKind = null;
    breach.telegraphTicksLeft = 0;
    breach.telegraphTotalTicks = 0;
    breach.chargeInterruptStaggerTicks = 40;
    const expectedBreachStaggerR = Math.max(breachR + 22, Math.ceil(breachR * 1.48 + 5));
    spy.mockClear();
    s.sim.ashers = [breach];
    s.renderInterp.snap(s.sim);
    s.syncDamageNumberBossSilhouette(1, breach);
    const breachStaggerExt = { ...(spy.mock.calls[0]![3] as BossSilhouetteExtents) };
    expect(breachStaggerExt.bottomExtent).toBeGreaterThanOrEqual(expectedBreachStaggerR + 4);
    expect(breachStaggerExt.topExtent).toBeGreaterThanOrEqual(expectedBreachStaggerR + 4);
    expect(breachStaggerExt.halfWidth).toBeGreaterThanOrEqual(expectedBreachStaggerR + 4);
  });

  // -------------------------------------------------------------------------
  // 4. [R46-C3-3 · P2] Multi-boss world HP & shield bar visibility
  // -------------------------------------------------------------------------
  it('4. [R46-C3-3] hides world HP bar only for the Top-HUD-tracked Boss #1 while rendering world HP + shield bars for Boss #2', () => {
    const { s } = mountScene();
    const boss1 = makeBoss(4001, 'tidebringer-ironspine', {
      x: 150,
      y: 300,
      hp: 1800,
      maxHp: 3000,
      shield: 400,
      maxShield: 600,
    });
    const boss2 = makeBoss(4002, 'tidebringer-veilcaster', {
      x: 390,
      y: 340,
      hp: 1400,
      maxHp: 2400,
      shield: 360,
      maxShield: 600,
    });
    s.sim.ashers = [boss1, boss2];
    s.renderInterp.snap(s.sim);
    s.syncBossPresentationSnapshot(16, false);
    expect(s.bossPresentation.getState().bar.visible, 'Top Boss HUD bar is active').toBe(true);

    s.worldGfx.clear();
    s.renderWorld(1);

    // World Boss HP bar trough has exact color 0x0c0e13, height 8, width = r * 2.25 (>= 90px)
    const bossHpTroughs = s.worldGfx.rects.filter(
      (r) => r.color === 0x0c0e13 && Math.abs(r.h - 8) < 0.01 && r.w >= 80,
    );
    const boss1Troughs = bossHpTroughs.filter((r) => Math.abs(r.x + r.w * 0.5 - boss1.x) < 40);
    const boss2Troughs = bossHpTroughs.filter((r) => Math.abs(r.x + r.w * 0.5 - boss2.x) < 40);

    expect(boss1Troughs.length, 'HUD-tracked Boss #1 must NOT draw redundant world HP bar').toBe(0);
    expect(boss2Troughs.length, 'Secondary Boss #2 MUST draw world HP bar').toBe(1);

    // Boss #2 also draws its flush 4px sky-cyan shield bar trough (0x0c1f2e, h=4) and fill (0x38bdf8, h=4)
    const boss2ShieldTroughs = s.worldGfx.rects.filter(
      (r) =>
        r.color === 0x0c1f2e &&
        Math.abs(r.h - 4) < 0.01 &&
        r.w >= 80 &&
        Math.abs(r.x + r.w * 0.5 - boss2.x) < 40,
    );
    const boss2ShieldFills = s.worldGfx.rects.filter(
      (r) =>
        r.color === 0x38bdf8 &&
        Math.abs(r.h - 4) < 0.01 &&
        r.w > 40 &&
        Math.abs(r.x - (boss2.x - 49.5)) < 20,
    );
    const boss1ShieldTroughs = s.worldGfx.rects.filter(
      (r) =>
        r.color === 0x0c1f2e &&
        Math.abs(r.h - 4) < 0.01 &&
        r.w >= 80 &&
        Math.abs(r.x + r.w * 0.5 - boss1.x) < 40,
    );
    expect(boss1ShieldTroughs.length, 'HUD-tracked Boss #1 must NOT draw world shield bar').toBe(0);
    expect(boss2ShieldTroughs.length, 'Secondary Boss #2 with shield > 0 MUST draw world shield bar trough').toBe(1);
    expect(boss2ShieldFills.length, 'Secondary Boss #2 with shield > 0 MUST draw sky-cyan shield fill').toBe(1);

    // Single-boss backward compatibility: direct drawAsher when activeBossScratch is empty & activeBoss is null still hides Boss bar
    s.activeBossScratch.length = 0;
    s.bossInputScratch.activeBoss = null;
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, boss1, boss1.x, boss1.y, 1, 'elite');
    const directBossTroughs = s.worldGfx.rects.filter(
      (r) => r.color === 0x0c0e13 && Math.abs(r.h - 8) < 0.01 && r.w >= 80,
    );
    expect(directBossTroughs.length, 'Direct drawAsher fallback still hides Boss bar when tracked ID is unknown').toBe(0);
  });

  // -------------------------------------------------------------------------
  // 5. [R47-C3-2 · P2] painShackles passes topClearY = 130 for Law-override Boss
  // -------------------------------------------------------------------------
  it('5. [R47-C3-2] passes topClearY=130 to computeBossWalkInRenderY in #43 painShackles for Law-override Bosses in both aId and bId slots while keeping default 108 for non-Law Bosses', () => {
    const { s } = mountScene();
    const ashencrown = makeBoss(5001, 'tidebringer-ashencrown', {
      x: 270,
      y: 160, // 108+46=154 <= 160 < 130+46=176: fullyInFrame is true for topClearY=108, false for topClearY=130
      radius: 46,
      formIndex: 1,
      entranceComplete: true,
    });
    const grunt = makeAsher({ id: 5002, kind: 'crawler', x: 170, y: 260, radius: 14 });
    const visR = computeBossVisualRadius(ashencrown.radius);
    const expectedLawWalkIn = computeBossWalkInRenderY(ashencrown.y, visR, 130);
    const wrongDefaultWalkIn = computeBossWalkInRenderY(ashencrown.y, visR, undefined);
    expect(expectedLawWalkIn.fullyInFrame, 'Sanity: simY=160 is not fullyInFrame under topClearY=130').toBe(false);
    expect(wrongDefaultWalkIn.fullyInFrame, 'Sanity: simY=160 is fullyInFrame under default topClearY=108').toBe(true);
    expect(expectedLawWalkIn.entryProgress).toBeLessThan(1);

    s.sim.tide = 20;
    s.sim.ashers = [ashencrown, grunt];
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    s.renderInterp.snap(s.sim);

    for (const [label, aId, bId] of [
      ['boss as aId', ashencrown.id, grunt.id],
      ['boss as bId', grunt.id, ashencrown.id],
    ] as const) {
      s.sim.painShackles = [{ id: 5010, aId, bId, remainingTicks: 120, maxTicks: 180 }];
      s.fxGfx.clear();
      s.renderWorld(1);

      expect(s.fxGfx.triangles.length, `${label}: painShackle drew tether geometry`).toBeGreaterThan(0);
      expect(
        s.bossWalkInScratch.fullyInFrame,
        `${label}: painShackles must pass topClearY=130 so Ashencrown walk-in scratch stays consistent with Law Badge`,
      ).toBe(false);
      expect(s.bossWalkInScratch.entryProgress, `${label}: entryProgress matches topClearY=130`).toBeCloseTo(
        expectedLawWalkIn.entryProgress,
        5,
      );
    }

    // Non-Law Boss (Ironspine at y=160, r=44 -> 108+44=152 <= 160) still uses default undefined (108)
    const iron = makeBoss(5003, 'tidebringer-ironspine', { x: 270, y: 160, radius: 44, formIndex: 1 });
    s.sim.tide = 5;
    s.sim.ashers = [iron, grunt];
    s.bossLawBadgeVisible = false;
    s.sim.painShackles = [{ id: 5011, aId: iron.id, bId: grunt.id, remainingTicks: 120, maxTicks: 180 }];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(s.bossWalkInScratch.fullyInFrame, 'Non-Law Boss keeps default topClearY=undefined (108)').toBe(true);
    s.sim.painShackles = [];
  });

  // -------------------------------------------------------------------------
  // 6. [R47-C4-2 · P1] 200-entity 3 O(N²) hot-path optimizations (zero GC)
  // -------------------------------------------------------------------------
  it('6. [R47-C4-2] eliminates all 3 hidden O(N^2) linear scans (prePierceBlockShield, midTickDisplaced, classifyBulwarkProtectionSource AABB) with zero-GC steady state & test-injection fallback', () => {
    // 6A. capturePreStepAsherSnapshots passes skipDedupe=true to recordPrePierceBlockShieldId (0 findPrePierceBlockShieldIndex calls)
    {
      const { s } = mountScene();
      const ashers: Asher[] = [];
      for (let i = 0; i < 150; i += 1) {
        ashers.push(
          makeAsher({
            id: 6000 + i,
            kind: 'slag-aegis',
            x: 80 + (i % 15) * 26,
            y: 200 + Math.floor(i / 15) * 30,
            shield: 80,
            maxShield: 80,
            shieldBlocksPierce: true,
          }),
        );
      }
      s.sim.ashers = ashers;
      const findSpy = vi.spyOn(s, 'findPrePierceBlockShieldIndex');

      s.capturePreStepAsherSnapshots();

      expect(s.prePierceBlockShieldCount, 'All 150 pierce-blocking ashers recorded').toBe(150);
      expect(findSpy, 'Single-pass capturePreStepAsherSnapshots skips O(N^2) dedupe scan').toHaveBeenCalledTimes(0);

      // Direct call without skipDedupe still deduplicates safely
      s.recordPrePierceBlockShieldId(6000, 80, 200);
      expect(findSpy).toHaveBeenCalledTimes(1);
      expect(s.prePierceBlockShieldCount, 'Default skipDedupe=false still deduplicates').toBe(150);
    }

    // 6B. midTickDisplacedIds uses O(1) zero-GC DenseIntKeySet while staying 100% compatible with midTickDisplacedIds/Count
    {
      const { s } = mountScene();
      for (let i = 0; i < 200; i += 1) {
        s.recordMidTickDisplacedId(7000 + i);
      }
      // Re-record duplicates: must not grow count
      for (let i = 0; i < 200; i += 1) {
        s.recordMidTickDisplacedId(7000 + i);
      }
      expect(s.midTickDisplacedCount).toBe(200);
      expect(s.midTickDisplacedSet, 'O(1) DenseIntKeySet backing must exist').toBeDefined();
      expect(s.midTickDisplacedSet!.size).toBe(200);
      expect(s.isMidTickDisplacedTarget(7000)).toBe(true);
      expect(s.isMidTickDisplacedTarget(7199)).toBe(true);
      expect(s.isMidTickDisplacedTarget(9999)).toBe(false);

      // Steady-state zero-GC: after capacity warmed to >= 200, clear + re-record reuses exact Int32Array buffer
      const steadyRef = s.midTickDisplacedIds;
      s.capturePreStepAsherSnapshots(); // clears midTickDisplaced via internal reset
      expect(s.midTickDisplacedCount).toBe(0);
      expect(s.isMidTickDisplacedTarget(7000)).toBe(false);
      for (let i = 0; i < 200; i += 1) {
        s.recordMidTickDisplacedId(8000 + i);
      }
      expect(s.midTickDisplacedIds, 'Steady-state re-record allocates 0 new Int32Arrays').toBe(steadyRef);
      expect(s.midTickDisplacedCount).toBe(200);
      expect(s.isMidTickDisplacedTarget(8150)).toBe(true);
      expect(s.isMidTickDisplacedTarget(7000)).toBe(false);

      // Backward compatibility: external test directly zeroing midTickDisplacedCount=0 self-syncs
      s.midTickDisplacedCount = 0;
      expect(s.isMidTickDisplacedTarget(8150), 'Direct count=0 reset immediately returns false').toBe(false);
      s.recordMidTickDisplacedId(8150);
      expect(s.midTickDisplacedCount).toBe(1);
      expect(s.isMidTickDisplacedTarget(8150)).toBe(true);
    }

    // 6C. classifyBulwarkProtectionSource union AABB quick-reject skips pool scans for distant grunts + falls back when pools are directly injected
    {
      const { s } = mountScene();
      const boss = makeBoss(9001, 'tidebringer-ironspine', {
        x: 270,
        y: 220,
        escortAuraRadius: 100,
        escortDamageReduction: 0.25,
      });
      const warder1 = makeAsher({
        id: 9002,
        kind: 'ash-warder',
        x: 190,
        y: 280,
        radius: 18,
        bulwarkAura: { radius: 80, damageReduction: 0.35 },
      });
      const warder2 = makeAsher({
        id: 9003,
        kind: 'ash-warder',
        x: 350,
        y: 280,
        radius: 18,
        bulwarkAura: { radius: 80, damageReduction: 0.35 },
      });
      const insideBossOnly = makeAsher({ id: 9004, x: 270, y: 170, radius: 12 });
      const insideWarderOnly = makeAsher({ id: 9005, x: 140, y: 310, radius: 12 });
      const insideDual = makeAsher({ id: 9006, x: 230, y: 260, radius: 12 });
      const distantGrunts: Asher[] = [];
      for (let i = 0; i < 180; i += 1) {
        distantGrunts.push(
          makeAsher({
            id: 9100 + i,
            x: 70 + (i % 18) * 22,
            y: 520 + Math.floor(i / 18) * 24, // strictly below maxY = 280 + 80 = 360
            radius: 12,
          }),
        );
      }

      s.sim.ashers = [boss, warder1, warder2, insideBossOnly, insideWarderOnly, insideDual, ...distantGrunts];
      s.renderInterp.snap(s.sim);
      s.renderWorld(1);

      expect(s.auraUnionValid, 'Pass 0 renderWorld populates union AABB flag').toBe(true);
      expect(s.classifyBulwarkProtectionSource(insideBossOnly)).toBe(1);
      expect(s.classifyBulwarkProtectionSource(insideWarderOnly)).toBe(2);
      expect(s.classifyBulwarkProtectionSource(insideDual)).toBe(2);

      // Instrument pool slot 0 reads to prove distant grunts take O(1) AABB reject with 0 pool reads
      let warderPoolReads = 0;
      let bossPoolReads = 0;
      const origWarder0 = s.bulwarkEmitterPool[0]!;
      const origBoss0 = s.bossEscortAuraPool[0]!;
      s.bulwarkEmitterPool[0] = new Proxy(origWarder0, {
        get(target, prop, receiver) {
          warderPoolReads += 1;
          return Reflect.get(target, prop, receiver);
        },
      });
      s.bossEscortAuraPool[0] = new Proxy(origBoss0, {
        get(target, prop, receiver) {
          bossPoolReads += 1;
          return Reflect.get(target, prop, receiver);
        },
      });

      for (const g of distantGrunts) {
        expect(s.classifyBulwarkProtectionSource(g)).toBe(0);
      }
      expect(warderPoolReads, '180 distant grunts must do 0 bulwarkEmitterPool reads via union AABB reject').toBe(0);
      expect(bossPoolReads, '180 distant grunts must do 0 bossEscortAuraPool reads via union AABB reject').toBe(0);

      // Restore & verify manual test-injection fallback after reset (auraUnionValid === false)
      s.bulwarkEmitterPool[0] = origWarder0;
      s.bossEscortAuraPool[0] = origBoss0;
      s.startNewRun(42);
      expect(s.auraUnionValid, 'startNewRun invalidates auraUnionValid').toBe(false);

      const injectedAlly = makeAsher({ id: 9500, x: 260, y: 600, radius: 12 });
      s.bulwarkEmitterPool[0] = {
        id: 9501,
        simX: 260,
        simY: 620,
        drawX: 260,
        drawY: 620,
        radius: 100,
        radiusSq: 100 * 100,
        dr: 0.3,
      };
      s.activeBulwarkEmitterCount = 1;
      expect(
        s.classifyBulwarkProtectionSource(injectedAlly),
        'Direct pool injection without renderWorld must fall back to linear scan seamlessly',
      ).toBe(2);
    }
  });
});
