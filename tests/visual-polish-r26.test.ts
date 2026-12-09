import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TurretDelivery } from '../src/data/types.ts';
import { TURRET_DELIVERIES } from '../src/data/types.ts';
import type { SimEvent, SimState } from '../src/sim/types.ts';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y } from '../src/sim/constants.ts';
import type {
  AccessibilitySettings,
  DamageNumberItem,
  DamageNumberPool,
  HitFlashController,
  HordeSpecialFxController,
} from '../src/render/index.ts';
import { DEFAULT_ACCESSIBILITY, fillClippedTriangle } from '../src/render/index.ts';

interface RecordedTri {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
  alpha: number;
}

interface RecordedFillRect {
  x: number;
  y: number;
  w: number;
  h: number;
  color: number;
  alpha: number;
}

class R26SceneMockGraphics {
  fillColor = 0xffffff;
  fillAlpha = 1;
  lineWidth = 1;
  lineColor = 0xffffff;
  lineAlpha = 1;
  triangles: RecordedTri[] = [];
  fillRects: RecordedFillRect[] = [];
  fillPathCalls = 0;
  strokePathCalls = 0;
  depth = 0;

  constructor(enableFastTriangle = true) {
    if (enableFastTriangle) {
      (
        this as unknown as {
          fillTriangle: (
            x0: number,
            y0: number,
            x1: number,
            y1: number,
            x2: number,
            y2: number,
          ) => R26SceneMockGraphics;
        }
      ).fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.triangles.push({
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          color: this.fillColor,
          alpha: this.fillAlpha,
        });
        return this;
      };
    }
  }

  clear(): this {
    this.triangles.length = 0;
    this.fillRects.length = 0;
    this.fillPathCalls = 0;
    this.strokePathCalls = 0;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(): this {
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  strokeRect(): this {
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.fillPathCalls += 1;
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  generateTexture(): this {
    return this;
  }
  destroy(): void {}
}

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
    public setRotation(): this { return this; }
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

interface MockLabelAccess {
  x: number;
  y: number;
  text: string;
  visible: boolean;
  alpha: number;
  setPosition(x: number, y: number): unknown;
  setVisible(v: boolean): unknown;
  setAlpha(a: number): unknown;
}

interface BossPresentationStateAccess {
  warning: {
    warningActive: boolean;
    warningProgress: number;
    warningIntensity: number;
    bannerAlpha: number;
    bannerSlideOffsetY: number;
    bannerTitle: string;
    bannerSubtitle: string;
    edgePulseAlpha: number;
    edgeColor: number;
    edgeIsSteady: boolean;
    corridorLaneX: number;
    corridorAlpha: number;
    corridorColor: number;
    chevronPhase: number;
  };
  bar: {
    visible: boolean;
    alpha: number;
    panelY: number;
    panelHeight: number;
  };
}

interface R26SceneAccess {
  sim: SimState;
  worldGfx: R26SceneMockGraphics;
  fxGfx: R26SceneMockGraphics;
  reticleGfx: R26SceneMockGraphics;
  hudGfx: R26SceneMockGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  particles: Array<{
    active: boolean;
    kind: string;
    x: number;
    y: number;
    vx: number;
    vy: number;
    size: number;
    color: number;
    alpha: number;
    elapsedMs: number;
    lifeMs: number;
  }>;
  impactRings: Array<{
    active: boolean;
    x: number;
    y: number;
    startRadius: number;
    endRadius: number;
    color: number;
    elapsedMs: number;
    lifeMs: number;
    alpha: number;
  }>;
  muzzleFlash: { remainingMs: number };
  chainSweeps: Array<{
    active: boolean;
    tier: 'sweep' | 'collapse';
    x: number;
    y: number;
    spanRadius: number;
    ringAlpha: number;
    pointCount: number;
    readonly xs: Float64Array;
    readonly ys: Float64Array;
    elapsedMs: number;
    lifeMs: number;
  }>;
  hitFlashController: HitFlashController;
  hordeSpecialFx: HordeSpecialFxController;
  damageNumberPool: DamageNumberPool;
  bannerLabel: MockLabelAccess;
  bannerTimerMs: number;
  sweepCalloutLabel: MockLabelAccess;
  sweepCalloutTimerMs: number;
  bossPresentation: {
    getState(): BossPresentationStateAccess;
  };
  onboardingFlow: {
    isDisabled(): boolean;
    recordAimMove(x: number, y: number): unknown;
    recordHit(): unknown;
    recordRedlineEntered(): unknown;
    recordCardPicked(): unknown;
    syncExternalProgress(progress: { completed: boolean }): boolean;
    step(dtMs: number, phase: string): boolean;
  };
  syncDamageNumberTopBound(
    bossBarVisible: boolean,
    bossWarningPlateBottomY?: number,
    bossLawBadgeVisible?: boolean,
  ): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  renderWorld(alpha: number): void;
  renderHud(): void;
  drawTurret(g: R26SceneMockGraphics, fx: R26SceneMockGraphics, renderAngle: number, renderRecoil: number): void;
  drawAsher(
    g: R26SceneMockGraphics,
    asher: SimState['ashers'][number],
    cx: number,
    cy: number,
    activeCount: number,
    lodTier: 'elite' | 'standard' | 'swarm_lod',
  ): void;
  drawHordeSpecialFx(fx: R26SceneMockGraphics, flashVisible: boolean): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  relocateSweepCalloutFromPopups(popups: readonly DamageNumberItem[]): void;
  drawBossHudAndWarning(g: R26SceneMockGraphics): void;
  drawBannerPlate(g: R26SceneMockGraphics): void;
}

function createSceneHarness(fxFastTriangle = true) {
  const scene = new AshtideScene();
  const s = scene as unknown as R26SceneAccess;
  const worldGfx = new R26SceneMockGraphics(true);
  const fxGfx = new R26SceneMockGraphics(fxFastTriangle);
  const reticleGfx = new R26SceneMockGraphics(fxFastTriangle);
  const hudGfx = new R26SceneMockGraphics(true);
  scene.create();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.reticleGfx = reticleGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  return { scene, s, worldGfx, fxGfx, reticleGfx, hudGfx };
}

function countSweepOverlaps(
  calloutX: number,
  calloutY: number,
  popups: readonly { x: number; y: number; boxWidth: number; boxHeight: number; alpha: number }[],
): number {
  let overlaps = 0;
  for (const p of popups) {
    if (p.alpha <= 0.02) continue;
    const reqX = 54 + p.boxWidth * 0.5;
    const reqY = 14 + p.boxHeight * 0.5;
    if (Math.abs(calloutX - p.x) < reqX && Math.abs(calloutY - p.y) < reqY) {
      overlaps += 1;
    }
  }
  return overlaps;
}

function triKey(t: RecordedTri): string {
  return `${t.color}:${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)},${t.x2.toFixed(3)},${t.y2.toFixed(3)}`;
}

describe('R26 Visual Polish — Scene Combat Fixes (#1 ImpactRing Clip, #3a SweepCallout Coalesce, #3b Boss Bar Reticle Clearance)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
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

  it('[R26-1] Road-clips mortar_detonate & edge impactRings shockwaves strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y]', () => {
    const { s, fxGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.sim.turret.overheated = false;
    s.muzzleFlash.remainingMs = 0;
    s.aimX = 270;
    s.aimY = 760;
    s.particles.length = 0;
    for (const r of s.impactRings) {
      r.active = false;
    }

    // Record baseline fxGfx triangles with zero active impactRings
    fxGfx.clear();
    s.renderWorld(1);
    const baseFxKeys = new Set(fxGfx.triangles.map(triKey));

    // 1. Mortar detonation right next to right guardrail (ROAD_RIGHT - 10, 330) with radius = 70
    expect(typeof fillClippedTriangle).toBe('function');
    s.consumeSimEvents([
      {
        type: 'mortar_detonate',
        tick: 12,
        x: ROAD_RIGHT - 10,
        y: 330,
        radius: 70,
        damage: 45,
        burnDurationTicks: 156,
        hitCount: 1,
      },
    ]);
    const activeMortarRing = s.impactRings.find((r) => r.active);
    expect(activeMortarRing).toBeDefined();

    for (const elapsedMs of [0, 120, 220]) {
      activeMortarRing!.elapsedMs = elapsedMs;
      fxGfx.clear();
      s.renderWorld(1);
      const ringTris = fxGfx.triangles.filter((t) => !baseFxKeys.has(triKey(t)));
      expect(ringTris.length, `mortar ring at elapsedMs=${elapsedMs} emits clipped triangles`).toBeGreaterThan(0);

      for (const tri of ringTris) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(Number.isFinite(vx)).toBe(true);
          expect(vx, `elapsedMs=${elapsedMs}: x=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(vx, `elapsedMs=${elapsedMs}: x=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const vy of [tri.y0, tri.y1, tri.y2]) {
          expect(Number.isFinite(vy)).toBe(true);
          expect(vy, `elapsedMs=${elapsedMs}: y=${vy} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(vy, `elapsedMs=${elapsedMs}: y=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
    }

    // 2. Also verify left guardrail, top HUD edge, and bottom defense line clip cleanly
    const edgeAnchors: ReadonlyArray<readonly [string, number, number]> = [
      ['left guardrail', ROAD_LEFT + 6, 330],
      ['top engage line', 270, TOP_ENGAGE_Y + 6],
      ['bottom defense line', 270, DEFENSE_LINE_Y - 6],
    ];
    for (const [label, rx, ry] of edgeAnchors) {
      for (const r of s.impactRings) {
        r.active = false;
      }
      s.impactRings[0]!.active = true;
      s.impactRings[0]!.x = rx;
      s.impactRings[0]!.y = ry;
      s.impactRings[0]!.startRadius = 15;
      s.impactRings[0]!.endRadius = 70;
      s.impactRings[0]!.color = 0xff6b2b;
      s.impactRings[0]!.elapsedMs = 180;
      s.impactRings[0]!.lifeMs = 280;
      s.impactRings[0]!.alpha = 0.88;

      fxGfx.clear();
      s.renderWorld(1);
      const ringTris = fxGfx.triangles.filter((t) => !baseFxKeys.has(triKey(t)));
      expect(ringTris.length, `${label}: emits visible clipped triangles`).toBeGreaterThan(0);
      for (const tri of ringTris) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx, `${label}: vx inside road`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(vx, `${label}: vx inside road`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const vy of [tri.y0, tri.y1, tri.y2]) {
          expect(vy, `${label}: vy inside lane`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(vy, `${label}: vy inside lane`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
    }

    // 2b. Defense-line (y = DEFENSE_LINE_Y) & turret-bay (y = 860, e.g. Boss heat_flare) impact rings
    // remain intact below DEFENSE_LINE_Y while still clipped to [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, 906]
    const bayAnchors: ReadonlyArray<readonly [string, number, number, number]> = [
      ['defense-line Boss impact ring', 270, DEFENSE_LINE_Y, 28],
      ['turret-bay Boss heat_flare ring', 270, 860, 28],
      ['right-edge defense-line ring', ROAD_RIGHT - 6, DEFENSE_LINE_Y, 10],
    ];
    for (const [label, rx, ry, minTris] of bayAnchors) {
      for (const r of s.impactRings) {
        r.active = false;
      }
      s.impactRings[0]!.active = true;
      s.impactRings[0]!.x = rx;
      s.impactRings[0]!.y = ry;
      s.impactRings[0]!.startRadius = 16;
      s.impactRings[0]!.endRadius = 38;
      s.impactRings[0]!.color = 0xef4444;
      s.impactRings[0]!.elapsedMs = 80;
      s.impactRings[0]!.lifeMs = 280;
      s.impactRings[0]!.alpha = 0.85;

      fxGfx.clear();
      s.renderWorld(1);
      const ringTris = fxGfx.triangles.filter((t) => !baseFxKeys.has(triKey(t)));
      expect(ringTris.length, `${label}: renders intact ring tris`).toBeGreaterThanOrEqual(minTris);
      expect(
        ringTris.some((t) => t.y0 > DEFENSE_LINE_Y || t.y1 > DEFENSE_LINE_Y || t.y2 > DEFENSE_LINE_Y),
        `${label}: preserves lower-half visibility below DEFENSE_LINE_Y`,
      ).toBe(true);
      for (const tri of ringTris) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx, `${label}: vx inside road`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(vx, `${label}: vx inside road`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const vy of [tri.y0, tri.y1, tri.y2]) {
          expect(vy, `${label}: vy >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(vy, `${label}: vy <= BOTTOM_BAR_TOP_Y (906)`).toBeLessThanOrEqual(906 + 1e-6);
        }
      }
    }

    // 3. Headless fallback (no fillTriangle on fxGfx / reticleGfx) stays safe and does not throw
    const {
      s: headlessScene,
      fxGfx: headlessFx,
      reticleGfx: headlessReticle,
    } = createSceneHarness(false);
    headlessScene.sim.ashers = [];
    headlessScene.sim.projectiles = [];
    headlessScene.impactRings[0]!.active = true;
    headlessScene.impactRings[0]!.x = ROAD_RIGHT - 10;
    headlessScene.impactRings[0]!.y = 330;
    headlessScene.impactRings[0]!.startRadius = 15;
    headlessScene.impactRings[0]!.endRadius = 70;
    headlessScene.impactRings[0]!.elapsedMs = 180;
    headlessScene.impactRings[0]!.lifeMs = 280;
    headlessFx.clear();
    headlessReticle.clear();
    expect(() => headlessScene.renderWorld(1)).not.toThrow();
    expect(headlessFx.fillPathCalls).toBeGreaterThan(0);
    expect(headlessReticle.strokePathCalls).toBeGreaterThan(0);
  });

  it('[R26-2 / R25-6(a)] Coalesces relocateSweepCalloutFromPopups to <= 1 call per frame across updateVisualEffects + renderWorld + renderHud and full scene.update() while keeping 0 popup overlaps', () => {
    const { scene, s, hudGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];

    // Seed an incoming Boss pendingSpawn so bossPresentation keeps warningActive=true across updateVisualEffects
    s.sim.tide = 5;
    s.sim.tideState.tideTick = 100;
    s.sim.tideState.pendingSpawns = [
      {
        spawnAtTick: 160,
        laneX: 270,
        spec: {
          id: 'tidebringer-ironspine',
          name: '铁脊执潮者',
          archetype: 'armored',
          isBoss: true,
          tidebringerId: 'tidebringer-ironspine',
          maxHp: 1000,
          maxShield: 0,
          speed: 30,
          radius: 38,
          armor: 0.2,
          reward: 100,
          contactDamage: 30,
        },
      },
    ];
    // Warm up boss warning so bannerAlpha is fully visible (> 0.5)
    s.updateVisualEffects(400, 400, 0);
    expect(s.bossPresentation.getState().warning.warningActive).toBe(true);
    expect(s.bossPresentation.getState().warning.bannerAlpha).toBeGreaterThan(0.5);

    // Activate banner plate + sweep callout inside the boss-warning zone + active damage popups at (270, 298)
    s.bannerTimerMs = 1200;
    s.bannerLabel.setPosition(270, 96);
    s.bannerLabel.setAlpha(1);
    s.bannerLabel.setVisible(true);

    s.sweepCalloutTimerMs = 700;
    s.sweepCalloutLabel.setPosition(270, 220);
    s.sweepCalloutLabel.setAlpha(1);
    s.sweepCalloutLabel.setVisible(true);

    s.damageNumberPool.clear();
    s.damageNumberPool.spawn({
      x: 270,
      y: 298,
      damage: 185,
      isCrit: true,
      armorMitigated: false,
      targetId: 'r26-2-p1',
    });
    s.damageNumberPool.spawn({
      x: 270,
      y: 326,
      damage: 92,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r26-2-p2',
    });

    const spy = vi.spyOn(s, 'relocateSweepCalloutFromPopups');

    // (a) Manual full frame: updateVisualEffects + renderWorld + renderHud
    s.updateVisualEffects(16.67, 16.67, 0);
    s.renderWorld(1);
    s.renderHud();

    expect(spy.mock.calls.length, 'updateVisualEffects + renderWorld + renderHud must relocate <= 1x').toBeLessThanOrEqual(1);
    expect(spy.mock.calls.length).toBe(1);
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(298);
    expect(
      countSweepOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, s.damageNumberPool.getActiveView()),
    ).toBe(0);

    // (b) Real scene.update() frame with active sweepCallout + banner + bossWarning + fresh kill-cluster flush
    spy.mockClear();
    s.bannerTimerMs = 1000;
    s.bannerLabel.setVisible(true);
    s.bannerLabel.setAlpha(1);
    s.sweepCalloutTimerMs = 700;
    s.sweepCalloutLabel.setPosition(270, 220);
    s.sweepCalloutLabel.setVisible(true);
    const killEvents: SimEvent[] = [];
    for (let i = 0; i < 6; i += 1) {
      killEvents.push({
        type: 'kill',
        tick: 100,
        targetId: 700 + i,
        kind: 'crawler',
        x: 250 + i * 8,
        y: 260,
        radius: 15,
        angle: -Math.PI / 2,
        overkillDamage: 5,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 8,
      });
    }
    s.consumeSimEvents(killEvents);
    scene.update(100, 70);

    expect(spy.mock.calls.length, 'full scene.update() frame must relocate <= 1x').toBeLessThanOrEqual(1);
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(298);
    expect(
      countSweepOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, s.damageNumberPool.getActiveView()),
    ).toBe(0);

    // (c) Direct standalone renderWorld(1) & drawBossHudAndWarning calls still relocate cleanly (no stale flag leak)
    const curX = s.sweepCalloutLabel.x;
    const curY = s.sweepCalloutLabel.y;
    s.damageNumberPool.clear();
    s.damageNumberPool.spawn({
      x: curX,
      y: curY,
      damage: 210,
      isCrit: true,
      armorMitigated: false,
      targetId: 'r26-2-direct-rw',
    });
    s.renderWorld(1);
    expect(
      countSweepOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, s.damageNumberPool.getActiveView()),
    ).toBe(0);

    s.sweepCalloutTimerMs = 600;
    s.sweepCalloutLabel.setPosition(270, 220);
    s.sweepCalloutLabel.setVisible(true);
    s.damageNumberPool.clear();
    s.damageNumberPool.spawn({
      x: 270,
      y: 298,
      damage: 175,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r26-2-direct-hud',
    });
    hudGfx.clear();
    s.drawBossHudAndWarning(hudGfx);
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(298);
    expect(
      countSweepOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, s.damageNumberPool.getActiveView()),
    ).toBe(0);
  });

  it('[R26-3] Keeps reticle (+) and all 6 turret aim previews strictly below Boss HP bar bottom (y >= 110, zero bleed into y=66..108) when Boss HP bar is visible', () => {
    const { s, worldGfx, fxGfx, reticleGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.tideState.pendingSpawns = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.particles.length = 0;
    for (const r of s.impactRings) {
      r.active = false;
    }

    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;

    s.aimX = 160;
    s.aimY = 92;

    const baseSpec = s.sim.turret.spec;
    for (const delivery of TURRET_DELIVERIES) {
      for (const overheated of [false, true]) {
        s.sim.turret.spec = {
          ...baseSpec,
          delivery: delivery as TurretDelivery,
          blastRadius: 70,
          range: 900,
          optimalRangeMax: 270,
          heatSpreadRad: 0.08,
        };
        s.sim.turret.overheated = overheated;
        s.sim.turret.heat = overheated ? baseSpec.maxHeat : baseSpec.maxHeat * 0.5;
        s.sim.turret.aimAngle = Math.atan2(s.aimY - s.sim.turret.y, s.aimX - s.sim.turret.x);

        worldGfx.clear();
        fxGfx.clear();
        reticleGfx.clear();
        s.renderWorld(1);

        const ctx = `delivery=${delivery} overheated=${overheated}`;

        // 1. Reticle geometry on reticleGfx (ring triangles + crosshair fillRects + overheat ring) must stay strictly >= 110
        const upperReticleTris = reticleGfx.triangles.filter(
          (t) => Math.min(t.y0, t.y1, t.y2) < 300,
        );
        expect(upperReticleTris.length, `${ctx}: reticle ring triangles emitted`).toBeGreaterThan(0);
        for (const tri of upperReticleTris) {
          for (const vy of [tri.y0, tri.y1, tri.y2]) {
            expect(vy, `${ctx}: reticle tri y=${vy} >= 110 (Boss HP bar bottom is 108)`).toBeGreaterThanOrEqual(110);
          }
        }

        const upperReticleRects = reticleGfx.fillRects.filter((r) => r.y < 300);
        expect(upperReticleRects.length, `${ctx}: reticle crosshair tick rects emitted`).toBeGreaterThan(0);
        for (const rect of upperReticleRects) {
          expect(rect.y, `${ctx}: reticle tick y=${rect.y} >= 110 (Boss HP bar bottom is 108)`).toBeGreaterThanOrEqual(110);
        }

        // 2. Aim preview geometry on worldGfx must stay strictly >= 110 (zero bleed into y=66..108)
        const upperWorldTris = worldGfx.triangles.filter(
          (t) => Math.min(t.y0, t.y1, t.y2) < 300,
        );
        expect(upperWorldTris.length, `${ctx}: aim preview triangles emitted near upper lane`).toBeGreaterThan(0);
        for (const tri of upperWorldTris) {
          for (const vy of [tri.y0, tri.y1, tri.y2]) {
            expect(vy, `${ctx}: aim preview tri y=${vy} >= 110 (Boss HP bar bottom is 108)`).toBeGreaterThanOrEqual(110);
          }
        }
      }
    }

    // 3. When Boss HP bar is HIDDEN (bare highway without startup/onboarding banner), reticle at aimY = 92 remains unshifted around y = 92 (preserving non-Boss behavior)
    bar.visible = false;
    bar.alpha = 0;
    s.bannerTimerMs = 0;
    s.bannerLabel.setVisible(false);
    s.onboardingFlow.syncExternalProgress({ completed: true });
    s.sim.turret.spec = baseSpec;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    fxGfx.clear();
    reticleGfx.clear();
    s.renderWorld(1);
    const hiddenMinReticleY = Math.min(
      ...reticleGfx.triangles.filter((t) => Math.min(t.y0, t.y1, t.y2) < 300).flatMap((t) => [t.y0, t.y1, t.y2]),
    );
    expect(hiddenMinReticleY).toBeLessThan(100);
  });

  it('[R26-4] renderWorld wires Boss entrance corridor exclusion into DamageNumberPool so popups flank clear of the visual orange corridor and clears on warning exit', () => {
    const { s } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.damageNumberPool.clear();

    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.corridorAlpha = 0.85;
    warn.corridorLaneX = 270;
    warn.corridorColor = 0xf97316;
    warn.chevronPhase = 0.2;

    // Spawn 4 normal popups directly inside center corridor x=270, y=340..460
    for (let i = 0; i < 4; i += 1) {
      s.damageNumberPool.spawn({
        x: 270,
        y: 340 + i * 38,
        damage: 17,
        isCrit: false,
        armorMitigated: false,
      });
    }

    s.renderWorld(1);
    const activeDuringWarn = s.damageNumberPool.getActiveView();
    expect(activeDuringWarn.length).toBe(4);
    for (const item of activeDuringWarn) {
      const halfW = item.boxWidth * 0.5;
      // Every normal popup must clear the visual orange corridor [270-54, 270+54] = [216, 324]
      const clearsLeft = item.x + halfW <= 270 - 54;
      const clearsRight = item.x - halfW >= 270 + 54;
      expect(
        clearsLeft || clearsRight,
        `popup x=${item.x.toFixed(1)} halfW=${halfW.toFixed(1)} must flank clear of orange corridor [216, 324]`,
      ).toBe(true);
    }

    // Once Boss warning corridor clears, new center popups stay at center x=270 (no stale exclusion!)
    warn.warningActive = false;
    warn.corridorAlpha = 0;
    s.damageNumberPool.clear();
    s.renderWorld(1);
    const centerItem = s.damageNumberPool.spawn({
      x: 270,
      y: 380,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
    });
    expect(Math.abs(centerItem.x - 270)).toBeLessThan(35);
  });

  it('[R26-6(1) & (2)] mortar_detonate/overheat_blast sparks and Flash-OFF->ON 0x5ea3cc impactRings clear WCAG >= 3.0:1 and stay strictly monotonic across 0%/5%/25%/50%/100%', () => {
    const srgbToLin = (c: number) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const blendedLum = (fgHex: number, alpha: number, bgHex = 0x25282f) => {
      const a = Math.max(0, Math.min(1, alpha));
      const r = Math.round(((fgHex >>> 16) & 255) * a + ((bgHex >>> 16) & 255) * (1 - a));
      const g = Math.round(((fgHex >>> 8) & 255) * a + ((bgHex >>> 8) & 255) * (1 - a));
      const b = Math.round((fgHex & 255) * a + (bgHex & 255) * (1 - a));
      return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
    };
    const bgL = blendedLum(0x25282f, 1, 0x25282f);
    const contrast = (fgHex: number, alpha: number) => (blendedLum(fgHex, alpha) + 0.05) / (bgL + 0.05);

    const levels = [
      { flashEnabled: false, flashIntensity: 0 },
      { flashEnabled: true, flashIntensity: 0.05 },
      { flashEnabled: true, flashIntensity: 0.25 },
      { flashEnabled: true, flashIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    // Part A: R26-6(1) — mortar_detonate and overheat_blast s%3===0 sparks spawned while Flash-OFF
    const { s, fxGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.aimX = 270;
    s.aimY = 760;

    for (const [label, ev] of [
      [
        'mortar_detonate',
        {
          type: 'mortar_detonate',
          tick: 15,
          x: 270,
          y: 360,
          radius: 70,
          damage: 45,
          burnDurationTicks: 156,
          hitCount: 1,
        } as SimEvent,
      ],
      [
        'overheat_blast',
        {
          type: 'overheat_blast',
          tick: 16,
          x: 270,
          y: 520,
          radius: 260,
          damage: 55,
          hitCount: 2,
          knockbackPx: 48,
        } as SimEvent,
      ],
    ] as const) {
      for (const p of s.particles) {
        p.active = false;
      }
      for (const r of s.impactRings) {
        r.active = false;
      }
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.consumeSimEvents([ev]);
      const firstSpark = s.particles.find((p) => p.active && p.kind === 'spark');
      expect(firstSpark, `${label} spawned s=0 spark`).toBeDefined();
      expect(firstSpark!.color, `${label} must not bake 0xe89b3c`).not.toBe(0xe89b3c);

      // Isolate just this single spark at (270, 360) and verify 0% <= 5% <= 25% <= 50% <= 100%
      const capturedColor = firstSpark!.color;
      for (const p of s.particles) {
        p.active = false;
      }
      for (const r of s.impactRings) {
        r.active = false;
      }
      const slot = s.particles[0]!;
      slot.active = true;
      slot.kind = 'spark';
      slot.x = 270;
      slot.y = 360;
      slot.vx = 140;
      slot.vy = -80;
      slot.size = 6;
      slot.color = capturedColor;
      slot.alpha = 1;
      slot.elapsedMs = 0;
      slot.lifeMs = 240;

      const sparkLums: number[] = [];
      for (const lvl of levels) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl };
        fxGfx.clear();
        s.renderWorld(1);
        const tri = fxGfx.triangles.find((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.abs(cx - 270) < 25 && Math.abs(cy - 360) < 25;
        });
        expect(tri, `${label} spark rendered @ flash=${lvl.flashIntensity}`).toBeDefined();
        expect(contrast(tri!.color, tri!.alpha), `${label} spark CR >= 3.0`).toBeGreaterThanOrEqual(3.0);
        sparkLums.push(blendedLum(tri!.color, tri!.alpha));
      }
      for (let i = 1; i < sparkLums.length; i += 1) {
        expect(
          sparkLums[i]!,
          `${label} spark lum[${i}] (${sparkLums[i]!.toFixed(4)}) >= lum[${i - 1}] (${sparkLums[i - 1]!.toFixed(4)})`,
        ).toBeGreaterThanOrEqual(sparkLums[i - 1]! - 1e-6);
      }
    }

    // Part B: R26-6(2) — 0x5ea3cc impactRing toggled Flash-OFF -> 5% -> 25% -> 50% -> 100%
    for (const p of s.particles) {
      p.active = false;
    }
    for (const r of s.impactRings) {
      r.active = false;
    }
    s.impactRings[0]!.active = true;
    s.impactRings[0]!.x = 270;
    s.impactRings[0]!.y = 360;
    s.impactRings[0]!.startRadius = 22;
    s.impactRings[0]!.endRadius = 64;
    s.impactRings[0]!.color = 0x5ea3cc;
    s.impactRings[0]!.elapsedMs = 0;
    s.impactRings[0]!.lifeMs = 280;
    s.impactRings[0]!.alpha = 0.72;

    const ringLums: number[] = [];
    for (const lvl of levels) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl };
      fxGfx.clear();
      s.renderWorld(1);
      const tri = fxGfx.triangles.find((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 270, cy - 360) <= 40;
      });
      expect(tri, `0x5ea3cc ring rendered @ flash=${lvl.flashIntensity}`).toBeDefined();
      expect(contrast(tri!.color, tri!.alpha), `0x5ea3cc ring CR >= 3.0 @ ${lvl.flashIntensity}`).toBeGreaterThanOrEqual(3.0);
      ringLums.push(blendedLum(tri!.color, tri!.alpha));
    }
    for (let i = 1; i < ringLums.length; i += 1) {
      expect(
        ringLums[i]!,
        `0x5ea3cc ring lum[${i}] (${ringLums[i]!.toFixed(4)}) >= lum[${i - 1}] (${ringLums[i - 1]!.toFixed(4)})`,
      ).toBeGreaterThanOrEqual(ringLums[i - 1]! - 1e-6);
    }
  });

  it('[R26-6(3)] drawTurret dangerUrgentPulse ring clears WCAG >= 3.0:1 and stays strictly monotonic across 0%/1%/5%/10%/25%/50%/100% at pulse trough over #181c23, #1c212b, #25282f', () => {
    const srgbToLin = (c: number) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const blendedLum = (fgHex: number, alpha: number, bgHex: number) => {
      const a = Math.max(0, Math.min(1, alpha));
      const r = Math.round(((fgHex >>> 16) & 255) * a + ((bgHex >>> 16) & 255) * (1 - a));
      const g = Math.round(((fgHex >>> 8) & 255) * a + ((bgHex >>> 8) & 255) * (1 - a));
      const b = Math.round((fgHex & 255) * a + (bgHex & 255) * (1 - a));
      return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
    };
    const contrast = (fgHex: number, alpha: number, bgHex: number) =>
      (blendedLum(fgHex, alpha, bgHex) + 0.05) / (blendedLum(bgHex, 1, bgHex) + 0.05);

    const { s, fxGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.particles.length = 0;
    for (const r of s.impactRings) {
      r.active = false;
    }
    s.sim.turret.overheated = false;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.95;
    s.aimX = 270;
    s.aimY = 300;
    // Exact trough of 2.55 Hz dangerUrgentPulse sin wave (sin(1.5*pi) = -1 -> dangerUrgentPulse = 0)
    (s as unknown as { visualTimeMs: number }).visualTimeMs = 750 / 2.55;

    const tx = s.sim.turret.x;
    const ty = s.sim.turret.y;
    const levels = [
      { flashEnabled: false, flashIntensity: 0 },
      { flashEnabled: true, flashIntensity: 0.01 },
      { flashEnabled: true, flashIntensity: 0.05 },
      { flashEnabled: true, flashIntensity: 0.1 },
      { flashEnabled: true, flashIntensity: 0.25 },
      { flashEnabled: true, flashIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    const samples: Array<{ level: number; color: number; alpha: number }> = [];
    for (const lvl of levels) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: false, shakeIntensity: 0, ...lvl };
      fxGfx.clear();
      s.renderWorld(1);
      // dangerUrgentPulse ring is drawn on fxGfx at r = 39.2 + 0.5 * 2.2 = 40.3px around (tx, ty)
      const tri = fxGfx.triangles.find((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        const dist = Math.hypot(cx - tx, cy - ty);
        return dist >= 37.5 && dist <= 43.5;
      });
      expect(tri, `dangerUrgentPulse ring rendered @ flash=${lvl.flashIntensity}`).toBeDefined();
      samples.push({ level: lvl.flashIntensity, color: tri!.color, alpha: tri!.alpha });
    }

    for (const bgHex of [0x181c23, 0x1c212b, 0x25282f, 0x2f343e]) {
      const lums = samples.map((sample) => {
        expect(
          contrast(sample.color, sample.alpha, bgHex),
          `bg=0x${bgHex.toString(16)} flash=${sample.level} CR >= 3.0`,
        ).toBeGreaterThanOrEqual(3.0);
        return blendedLum(sample.color, sample.alpha, bgHex);
      });
      for (let i = 1; i < lums.length; i += 1) {
        expect(
          lums[i]!,
          `bg=0x${bgHex.toString(16)} flash=${samples[i]!.level} lum (${lums[i]!.toFixed(4)}) >= flash=${samples[i - 1]!.level} lum (${lums[i - 1]!.toFixed(4)})`,
        ).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
      }
    }
  });

  it('[R27-1 / QA-P2] Road-clips combat spark rays and shatter shards strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, 906] with zero guardrail bleed', () => {
    const { s, fxGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.sim.turret.overheated = false;
    s.muzzleFlash.remainingMs = 0;
    s.aimX = 270;
    s.aimY = 760;
    for (const r of s.impactRings) {
      r.active = false;
    }
    for (const p of s.particles) {
      p.active = false;
    }

    // Record baseline fxGfx triangles with 0 particles
    fxGfx.clear();
    s.renderWorld(1);
    const baseFxKeys = new Set(fxGfx.triangles.map(triKey));

    // Seed sparks & shards right at left guardrail (x=ROAD_LEFT+2), right guardrail (x=ROAD_RIGHT-2),
    // top engage edge (y=TOP_ENGAGE_Y+2), and bottom bar edge (y=904) shooting outward
    const edgeSpecs: ReadonlyArray<{
      kind: 'spark' | 'shard';
      x: number;
      y: number;
      vx: number;
      vy: number;
      size: number;
      color: number;
    }> = [
      { kind: 'spark', x: ROAD_LEFT + 2, y: 680, vx: -340, vy: -40, size: 6.5, color: 0xffdf5a },
      { kind: 'spark', x: ROAD_LEFT - 14, y: 660, vx: -260, vy: 20, size: 6.0, color: 0xfb923c },
      { kind: 'spark', x: ROAD_RIGHT - 2, y: 540, vx: 340, vy: 30, size: 6.5, color: 0xffffff },
      { kind: 'spark', x: 270, y: TOP_ENGAGE_Y + 2, vx: 10, vy: -300, size: 6.5, color: 0xfef08a },
      { kind: 'spark', x: 270, y: 904, vx: 20, vy: 300, size: 6.5, color: 0xff6b2b },
      { kind: 'shard', x: ROAD_LEFT + 1, y: 620, vx: -120, vy: 0, size: 12, color: 0xffd84a },
      { kind: 'shard', x: ROAD_RIGHT - 1, y: 620, vx: 120, vy: 0, size: 12, color: 0x9ca3af },
    ];
    for (let i = 0; i < edgeSpecs.length; i += 1) {
      const spec = edgeSpecs[i]!;
      const slot = s.particles[i]!;
      slot.active = true;
      slot.kind = spec.kind;
      slot.x = spec.x;
      slot.y = spec.y;
      slot.vx = spec.vx;
      slot.vy = spec.vy;
      slot.size = spec.size;
      slot.color = spec.color;
      slot.alpha = 1;
      slot.elapsedMs = 0;
      slot.lifeMs = 240;
      (slot as unknown as { rotation: number }).rotation = 0.4;
    }

    fxGfx.clear();
    s.renderWorld(1);
    const particleTris = fxGfx.triangles.filter((t) => !baseFxKeys.has(triKey(t)));
    expect(particleTris.length, 'clipped edge sparks/shards emit visible triangles').toBeGreaterThan(0);

    for (const tri of particleTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(Number.isFinite(vx)).toBe(true);
        expect(vx, `spark/shard vx=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(vx, `spark/shard vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(Number.isFinite(vy)).toBe(true);
        expect(vy, `spark/shard vy=${vy} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(vy, `spark/shard vy=${vy} <= 906`).toBeLessThanOrEqual(906 + 1e-6);
      }
    }
  });

  it('[R27-2] emitHitSparks & emitAshCollapsePlume never bake Flash-OFF colors and 0x38bdf8 impactRings stay monotonic & WCAG >= 3.0:1 across 0%/1%/5%/25%/50%/100%', () => {
    const srgbToLin = (c: number) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const blendedLum = (fgHex: number, alpha: number, bgHex: number) => {
      const a = Math.max(0, Math.min(1, alpha));
      const r = Math.round(((fgHex >>> 16) & 255) * a + ((bgHex >>> 16) & 255) * (1 - a));
      const g = Math.round(((fgHex >>> 8) & 255) * a + ((bgHex >>> 8) & 255) * (1 - a));
      const b = Math.round((fgHex & 255) * a + (bgHex & 255) * (1 - a));
      return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
    };
    const contrast = (fgHex: number, alpha: number, bgHex: number) =>
      (blendedLum(fgHex, alpha, bgHex) + 0.05) / (blendedLum(bgHex, 1, bgHex) + 0.05);

    const { s, fxGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.aimX = 270;
    s.aimY = 760;

    const emitHitSparks = (
      s as unknown as {
        emitHitSparks: (
          x: number,
          y: number,
          angle: number,
          isCrit: boolean,
          flashVisible: boolean,
          isRedline: boolean,
        ) => void;
      }
    ).emitHitSparks.bind(s);
    const emitAshCollapsePlume = (
      s as unknown as {
        emitAshCollapsePlume: (
          cluster: {
            x: number;
            y: number;
            spanRadius: number;
            angle: number;
            tier: 'sweep' | 'collapse';
            particleBudget: number;
          },
          flashVisible: boolean,
        ) => void;
      }
    ).emitAshCollapsePlume.bind(s);

    for (const p of s.particles) p.active = false;
    for (const r of s.impactRings) r.active = false;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

    emitHitSparks(270, 360, -Math.PI / 2, false, false, false);
    emitHitSparks(270, 360, -Math.PI / 2, true, false, false);
    emitHitSparks(270, 360, -Math.PI / 2, true, false, true);
    emitAshCollapsePlume(
      { x: 270, y: 360, spanRadius: 30, angle: -Math.PI / 2, tier: 'sweep', particleBudget: 6 },
      false,
    );
    emitAshCollapsePlume(
      { x: 270, y: 360, spanRadius: 40, angle: -Math.PI / 2, tier: 'collapse', particleBudget: 6 },
      false,
    );

    const spawnedSparkColors = Array.from(
      new Set(s.particles.filter((p) => p.active && p.kind === 'spark').map((p) => p.color)),
    );
    expect(spawnedSparkColors.length).toBeGreaterThanOrEqual(6);
    for (const c of spawnedSparkColors) {
      expect(c, `spark must not bake Flash-OFF color 0x${c.toString(16)}`).not.toBe(0xe89b3c);
      expect(c, `spark must not bake Flash-OFF color 0x${c.toString(16)}`).not.toBe(0xd99226);
      expect(c, `spark must not bake Flash-OFF color 0x${c.toString(16)}`).not.toBe(0xc98a3a);
    }

    const levels = [
      { flashEnabled: false, flashIntensity: 0 },
      { flashEnabled: true, flashIntensity: 0.01 },
      { flashEnabled: true, flashIntensity: 0.05 },
      { flashEnabled: true, flashIntensity: 0.25 },
      { flashEnabled: true, flashIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    // Verify every distinct spark color across all 4 backgrounds & all 6 flash levels
    for (const rawColor of [...spawnedSparkColors, 0xfef08a, 0xfff7ed]) {
      for (const p of s.particles) p.active = false;
      const slot = s.particles[0]!;
      slot.active = true;
      slot.kind = 'spark';
      slot.x = 270;
      slot.y = 360;
      slot.vx = 140;
      slot.vy = -80;
      slot.size = 6;
      slot.color = rawColor;
      slot.alpha = 1;
      slot.elapsedMs = 0;
      slot.lifeMs = 240;

      const rendered: Array<{ level: number; color: number; alpha: number }> = [];
      for (const lvl of levels) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl };
        fxGfx.clear();
        s.renderWorld(1);
        const tri = fxGfx.triangles.find((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.abs(cx - 270) < 25 && Math.abs(cy - 360) < 25;
        });
        expect(tri, `spark 0x${rawColor.toString(16)} @ ${lvl.flashIntensity}`).toBeDefined();
        rendered.push({ level: lvl.flashIntensity, color: tri!.color, alpha: tri!.alpha });
      }
      for (const bg of [0x181c23, 0x1c212b, 0x25282f, 0x333845]) {
        const lums = rendered.map((r) => {
          if (bg === 0x25282f) {
            expect(
              contrast(r.color, r.alpha, bg),
              `spark 0x${rawColor.toString(16)} @ ${r.level} CR >= 3.0`,
            ).toBeGreaterThanOrEqual(3.0);
          }
          return blendedLum(r.color, r.alpha, bg);
        });
        for (let i = 1; i < lums.length; i += 1) {
          expect(
            lums[i]!,
            `spark 0x${rawColor.toString(16)} bg=0x${bg.toString(16)} @ ${rendered[i]!.level} monotonic`,
          ).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
        }
      }
    }

    // Verify 0x38bdf8 impactRing across all 4 backgrounds & all 6 flash levels
    for (const p of s.particles) p.active = false;
    for (const r of s.impactRings) r.active = false;
    s.impactRings[0]!.active = true;
    s.impactRings[0]!.x = 270;
    s.impactRings[0]!.y = 360;
    s.impactRings[0]!.startRadius = 22;
    s.impactRings[0]!.endRadius = 64;
    s.impactRings[0]!.color = 0x38bdf8;
    s.impactRings[0]!.elapsedMs = 0;
    s.impactRings[0]!.lifeMs = 280;
    s.impactRings[0]!.alpha = 0.72;

    const ringSamples: Array<{ level: number; color: number; alpha: number }> = [];
    for (const lvl of levels) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl };
      fxGfx.clear();
      s.renderWorld(1);
      const tri = fxGfx.triangles.find((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 270, cy - 360) <= 40;
      });
      expect(tri, `0x38bdf8 ring @ ${lvl.flashIntensity}`).toBeDefined();
      ringSamples.push({ level: lvl.flashIntensity, color: tri!.color, alpha: tri!.alpha });
    }
    for (const bg of [0x181c23, 0x1c212b, 0x25282f, 0x333845]) {
      const lums = ringSamples.map((r) => {
        if (bg === 0x25282f) {
          expect(contrast(r.color, r.alpha, bg), `0x38bdf8 ring @ ${r.level} CR >= 3.0`).toBeGreaterThanOrEqual(3.0);
        }
        return blendedLum(r.color, r.alpha, bg);
      });
      for (let i = 1; i < lums.length; i += 1) {
        expect(
          lums[i]!,
          `0x38bdf8 ring bg=0x${bg.toString(16)} @ ${ringSamples[i]!.level} monotonic`,
        ).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
      }
    }
  });

  it('[R27-4 · P1] Road-clips ashrain (rapid_stream) and delivery=undefined ricochet tracers strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, 906]', () => {
    const { s, fxGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.burnZones = [];
    s.sim.turret.overheated = false;
    s.muzzleFlash.remainingMs = 0;
    s.aimX = 270;
    s.aimY = 760;
    for (const p of s.particles) p.active = false;
    for (const r of s.impactRings) r.active = false;

    s.sim.projectiles = [];
    fxGfx.clear();
    s.renderWorld(1);
    const baseFxKeys = new Set(fxGfx.triangles.map(triKey));

    // Seed edge rapid_stream (ashrain) and delivery=undefined ricochet tracers crossing left/right/top walls
    s.sim.projectiles = [
      {
        id: 9001,
        x: ROAD_LEFT + 2,
        y: 340,
        vx: -620,
        vy: -140,
        radius: 4,
        damage: 18,
        isCrit: true,
        inRedline: true,
        piercedCount: 0,
        bouncedCount: 0,
        delivery: 'rapid_stream',
      },
      {
        id: 9002,
        x: ROAD_LEFT - 18,
        y: 420,
        vx: 580,
        vy: -180,
        radius: 4,
        damage: 18,
        isCrit: false,
        inRedline: false,
        piercedCount: 0,
        bouncedCount: 1,
        delivery: undefined,
      },
      {
        id: 9003,
        x: ROAD_RIGHT - 2,
        y: 360,
        vx: 620,
        vy: -120,
        radius: 4,
        damage: 18,
        isCrit: false,
        inRedline: true,
        piercedCount: 0,
        bouncedCount: 1,
        delivery: undefined,
      },
      {
        id: 9004,
        x: 270,
        y: TOP_ENGAGE_Y + 2,
        vx: 10,
        vy: -680,
        radius: 4,
        damage: 18,
        isCrit: true,
        inRedline: true,
        piercedCount: 0,
        bouncedCount: 0,
        delivery: 'rapid_stream',
      },
    ] as unknown as SimState['projectiles'];

    fxGfx.clear();
    s.renderWorld(1);
    const projTris = fxGfx.triangles.filter((t) => !baseFxKeys.has(triKey(t)));
    expect(projTris.length, 'clipped rapid_stream & ricochet tracers emit visible triangles').toBeGreaterThan(0);

    for (const tri of projTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(Number.isFinite(vx)).toBe(true);
        expect(vx, `tracer vx=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(vx, `tracer vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(Number.isFinite(vy)).toBe(true);
        expect(vy, `tracer vy=${vy} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(vy, `tracer vy=${vy} <= 906`).toBeLessThanOrEqual(906 + 1e-6);
      }
    }
  });

  it('[R27-5b · P2] Boss HP bar clips delayed_mortar & returning_blade preview geometry strictly >= 110 without shifting landing/apex center from true aimY=80', () => {
    const { s, worldGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.tideState.pendingSpawns = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    for (const p of s.particles) p.active = false;
    for (const r of s.impactRings) r.active = false;

    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;

    const baseSpec = s.sim.turret.spec;

    // 1. delayed_mortar aimed at (270, 80) with blastRadius=70:
    // True blast perimeter reaches y = 80 + 70 = 150 (south bracket tick ends at 154, incoming arc tick at 162..172).
    // If aimY were falsely clamped to 126/131, blast ring would reach y = 196..223 (+46..51px error!).
    s.aimX = 270;
    s.aimY = 80;
    s.sim.turret.spec = {
      ...baseSpec,
      delivery: 'delayed_mortar',
      blastRadius: 70,
      range: 900,
      optimalRangeMax: 270,
      heatSpreadRad: 0,
    };
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.sim.turret.aimAngle = Math.atan2(s.aimY - s.sim.turret.y, s.aimX - s.sim.turret.x);

    worldGfx.clear();
    s.renderWorld(1);
    // Filter out straight vertical dashed sightline near x=270 (<= 2px wide) by isolating mortar preview band y < 260
    const mortarRingTris = worldGfx.triangles.filter((t) => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      return cy < 260 && Math.abs(cx - 270) > 6;
    });
    expect(mortarRingTris.length, 'visible lower arc of mortar blast ring rendered below Boss HP bar').toBeGreaterThan(0);
    let minMortarY = Number.POSITIVE_INFINITY;
    let maxMortarRingY = Number.NEGATIVE_INFINITY;
    for (const tri of mortarRingTris) {
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        if (vy < minMortarY) minMortarY = vy;
        if (vy > maxMortarRingY) maxMortarRingY = vy;
      }
    }
    expect(minMortarY, 'mortar preview clears Boss HP bar (y >= 110)').toBeGreaterThanOrEqual(110);
    // True lower blast ring outer radius is 80 + 70 + 1.3 = 151.3 (must NOT be shifted to ~197!)
    expect(
      maxMortarRingY,
      `mortar blast ring bottom (${maxMortarRingY.toFixed(1)}) must match true aimY=80 + blastR=70 (<= 156, not shifted +46px to ~197)`,
    ).toBeLessThanOrEqual(156);
    expect(maxMortarRingY, 'mortar blast ring bottom reaches near true y=150').toBeGreaterThanOrEqual(142);

    // 2. returning_blade aimed at (160, 80): every preview tri >= 110 and apex chord aligns with true (160, 80)
    s.aimX = 160;
    s.aimY = 80;
    s.sim.turret.spec = {
      ...baseSpec,
      delivery: 'returning_blade',
      blastRadius: 24,
      range: 900,
      optimalRangeMax: 270,
      heatSpreadRad: 0,
    };
    s.sim.turret.aimAngle = Math.atan2(s.aimY - s.sim.turret.y, s.aimX - s.sim.turret.x);

    worldGfx.clear();
    s.renderWorld(1);
    const bladeUpperTris = worldGfx.triangles.filter((t) => Math.min(t.y0, t.y1, t.y2) < 300);
    expect(bladeUpperTris.length, 'returning_blade preview emits upper triangles below Boss HP bar').toBeGreaterThan(0);
    for (const tri of bladeUpperTris) {
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, `returning_blade preview y=${vy} >= 110`).toBeGreaterThanOrEqual(110);
      }
    }
  });
});

describe('R28 Visual Polish — Highway Clipping (R28-1), rapid_stream Barrel Draw Order (R28-2), Overheat Flash-OFF Ring (R28-4)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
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

  it('[R28-1 · P1] Highway-clips edge ash-warder Bulwark Aura (disk, ring & cardinal ticks), chainSweeps, hitFlash contours/rings, and all 4 drawHordeSpecialFx pools strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y]', () => {
    const { s, worldGfx, fxGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.tideState.pendingSpawns = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.aimX = 270;
    s.aimY = 500;
    for (const p of s.particles) p.active = false;
    for (const r of s.impactRings) r.active = false;
    for (const sw of s.chainSweeps) sw.active = false;
    s.hordeSpecialFx.reset();

    // Baseline worldGfx & fxGfx with empty road
    worldGfx.clear();
    fxGfx.clear();
    s.renderWorld(1);
    const baseWorldTriKeys = new Set(worldGfx.triangles.map(triKey));
    const baseWorldRectCount = worldGfx.fillRects.length;
    const baseFxTriKeys = new Set(fxGfx.triangles.map(triKey));

    // A. Edge ash-warder Bulwark Aura (top-left & bottom-right road corners: r=18 armored hull clears road edge, r=96 aura extends 72px past walls)
    s.sim.ashers = [
      {
        id: 8801,
        kind: 'ash-warder',
        name: '灰盾卫',
        archetype: 'armored',
        x: ROAD_LEFT + 24,
        y: TOP_ENGAGE_Y + 24,
        vx: 0,
        vy: 22,
        radius: 18,
        hp: 160,
        maxHp: 160,
        shield: 48,
        maxShield: 48,
        armor: 0.25,
        hardness: 0.5,
        speed: 22,
        contactDamage: 8,
        reward: 12,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        bulwarkAura: { radius: 96, damageReduction: 0.32 },
      },
      {
        id: 8802,
        kind: 'ash-warder',
        name: '灰盾卫',
        archetype: 'armored',
        x: ROAD_RIGHT - 24,
        y: DEFENSE_LINE_Y - 30,
        vx: 0,
        vy: 22,
        radius: 18,
        hp: 160,
        maxHp: 160,
        shield: 48,
        maxShield: 48,
        armor: 0.25,
        hardness: 0.5,
        speed: 22,
        contactDamage: 8,
        reward: 12,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        bulwarkAura: { radius: 96, damageReduction: 0.32 },
      },
    ];
    worldGfx.clear();
    s.renderWorld(1);
    const newWorldTris = worldGfx.triangles.filter((t) => !baseWorldTriKeys.has(triKey(t)));
    expect(newWorldTris.length, 'edge ash-warder bulwark aura emits clipped triangles').toBeGreaterThan(0);
    for (const tri of newWorldTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx, `bulwark/warder vx=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(vx, `bulwark/warder vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, `bulwark/warder vy=${vy} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(vy, `bulwark/warder vy=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      }
    }
    const newWorldRects = worldGfx.fillRects.slice(baseWorldRectCount);
    expect(newWorldRects.length, 'edge ash-warder emits visible clipped cardinal ticks').toBeGreaterThan(0);
    for (const rc of newWorldRects) {
      expect(rc.x, `bulwark tick x=${rc.x} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
      expect(rc.x + rc.w, `bulwark tick right=${rc.x + rc.w} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      expect(rc.y, `bulwark tick y=${rc.y} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
      expect(rc.y + rc.h, `bulwark tick bottom=${rc.y + rc.h} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
    }

    // B. Edge chainSweeps (smoke fillPolyDisk + fracture fillThickLineFast)
    s.sim.ashers = [];
    const sw0 = s.chainSweeps[0]!;
    sw0.active = true;
    sw0.tier = 'collapse';
    sw0.x = ROAD_LEFT + 10;
    sw0.y = TOP_ENGAGE_Y + 10;
    sw0.spanRadius = 120;
    sw0.ringAlpha = 0.85;
    sw0.pointCount = 3;
    sw0.xs[0] = ROAD_LEFT - 4;
    sw0.ys[0] = TOP_ENGAGE_Y - 6;
    sw0.xs[1] = ROAD_LEFT + 16;
    sw0.ys[1] = TOP_ENGAGE_Y + 26;
    sw0.xs[2] = ROAD_LEFT + 48;
    sw0.ys[2] = TOP_ENGAGE_Y + 4;
    sw0.elapsedMs = 40;
    sw0.lifeMs = 260;

    const sw1 = s.chainSweeps[1]!;
    sw1.active = true;
    sw1.tier = 'sweep';
    sw1.x = ROAD_RIGHT - 8;
    sw1.y = DEFENSE_LINE_Y - 10;
    sw1.spanRadius = 95;
    sw1.ringAlpha = 0.8;
    sw1.pointCount = 2;
    sw1.xs[0] = ROAD_RIGHT - 20;
    sw1.ys[0] = DEFENSE_LINE_Y - 18;
    sw1.xs[1] = ROAD_RIGHT + 8;
    sw1.ys[1] = DEFENSE_LINE_Y + 8;
    sw1.elapsedMs = 30;
    sw1.lifeMs = 240;

    fxGfx.clear();
    s.renderWorld(1);
    const sweepTris = fxGfx.triangles.filter((t) => !baseFxTriKeys.has(triKey(t)));
    expect(sweepTris.length, 'edge chainSweeps emit clipped triangles').toBeGreaterThan(0);
    for (const tri of sweepTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx, `chainSweep vx=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(vx, `chainSweep vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, `chainSweep vy=${vy} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(vy, `chainSweep vy=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      }
    }
    sw0.active = false;
    sw1.active = false;

    // C. Edge hitFlash non-flash contour & shrinking ring (standard & swarm_lod)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    const edgeMites: Array<SimState['ashers'][number]> = [
      {
        id: 8810,
        kind: 'ash-mite',
        name: '灰虱',
        archetype: 'sprinter',
        x: ROAD_LEFT + 8,
        y: TOP_ENGAGE_Y + 8,
        vx: 0,
        vy: 48,
        radius: 8,
        hp: 12,
        maxHp: 12,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0.05,
        speed: 48,
        contactDamage: 3,
        reward: 2,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 90,
      },
      {
        id: 8811,
        kind: 'ash-mite',
        name: '灰虱',
        archetype: 'sprinter',
        x: ROAD_RIGHT - 8,
        y: DEFENSE_LINE_Y - 8,
        vx: 0,
        vy: 48,
        radius: 8,
        hp: 12,
        maxHp: 12,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0.05,
        speed: 48,
        contactDamage: 3,
        reward: 2,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 90,
      },
    ];
    for (const m of edgeMites) {
      s.hitFlashController.trigger(String(m.id), 0.7, true);
    }
    for (const lodTier of ['standard', 'swarm_lod'] as const) {
      for (const m of edgeMites) {
        worldGfx.clear();
        s.drawAsher(worldGfx, m, m.x, m.y, lodTier === 'swarm_lod' ? 120 : 1, lodTier);
        const cueTris = worldGfx.triangles.filter((t) => t.color === 0x9fd4e8 || t.color === 0xe6e8ec);
        expect(cueTris.length, `edge hitFlash (${lodTier}) id=${m.id} emits clipped cue triangles`).toBeGreaterThan(0);
        for (const tri of cueTris) {
          for (const vx of [tri.x0, tri.x1, tri.x2]) {
            expect(vx, `hitFlash(${lodTier}) vx=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(vx, `hitFlash(${lodTier}) vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          }
          for (const vy of [tri.y0, tri.y1, tri.y2]) {
            expect(vy, `hitFlash(${lodTier}) vy=${vy} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(vy, `hitFlash(${lodTier}) vy=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
        }
      }
    }
    s.hitFlashController.reset();

    // D. All 4 drawHordeSpecialFx pools at highway edges & defense line (never bleed past walls or onto turret cap y=860)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerSpitterAttack(ROAD_LEFT + 8, TOP_ENGAGE_Y + 8, ROAD_LEFT + 12, DEFENSE_LINE_Y, s.accessibility, 'acid');
    s.hordeSpecialFx.triggerSplitterRupture(ROAD_RIGHT - 8, DEFENSE_LINE_Y - 8, 16, s.accessibility, 3);
    s.hordeSpecialFx.triggerVolatileDetonation(ROAD_LEFT + 10, DEFENSE_LINE_Y - 1, 16, s.accessibility, 10);
    s.hordeSpecialFx.triggerEnrageIgnition(ROAD_RIGHT - 10, TOP_ENGAGE_Y + 10, 18, s.accessibility);

    for (const advanceMs of [0, 80, 120]) {
      if (advanceMs > 0) {
        s.hordeSpecialFx.update(advanceMs, s.accessibility);
      }
      fxGfx.clear();
      s.drawHordeSpecialFx(fxGfx, true);
      expect(fxGfx.triangles.length, `hordeSpecialFx @ +${advanceMs}ms emits clipped triangles`).toBeGreaterThan(0);
      for (const tri of fxGfx.triangles) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx, `hordeSpecialFx(+${advanceMs}ms) vx=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(vx, `hordeSpecialFx(+${advanceMs}ms) vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const vy of [tri.y0, tri.y1, tri.y2]) {
          expect(vy, `hordeSpecialFx(+${advanceMs}ms) vy=${vy} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(vy, `hordeSpecialFx(+${advanceMs}ms) vy=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
    }
  });

  it('[R28-2 · P1] drawTurret rapid_stream paints inner muzzle barrel BEFORE 0x11151d recessed thermal slot and seats barrelGlow 100% inside the slot and clear of r=16 turret cap across recoil & overheat', () => {
    const { s, worldGfx, fxGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.sim.turret.spec = { ...s.sim.turret.spec, delivery: 'rapid_stream' };

    const baseTx = s.sim.turret.x;
    const baseTy = s.sim.turret.y;
    const cases: ReadonlyArray<{ label: string; recoil: number; overheated: boolean; heatRatio: number }> = [
      { label: 'redline rest', recoil: 0, overheated: false, heatRatio: 0.85 },
      { label: 'redline full recoil', recoil: 1, overheated: false, heatRatio: 0.85 },
      { label: 'danger full recoil', recoil: 1, overheated: false, heatRatio: 0.94 },
      { label: 'overheat rest', recoil: 0, overheated: true, heatRatio: 1.0 },
      { label: 'overheat full recoil', recoil: 1, overheated: true, heatRatio: 1.0 },
    ];

    for (const c of cases) {
      s.sim.turret.overheated = c.overheated;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * c.heatRatio;
      worldGfx.clear();
      fxGfx.clear();
      // Aim straight up (-PI/2): forward axial distance from jittered turret center = ty - y, lateral offset = |x - tx|
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, c.recoil);

      // Derive actual rendered turret cap center (tx, ty) including danger local jitter from the r=15 armored cap ring stroke
      const capStrokeColor = c.overheated ? 0xfecaca : 0x0f172a;
      const capRingTris = worldGfx.triangles.filter((t) => {
        if (t.color !== capStrokeColor || t.alpha !== 1) return false;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - baseTx, cy - baseTy) <= 22;
      });
      expect(capRingTris.length, `${c.label}: turret cap ring found`).toBeGreaterThanOrEqual(16);
      let capMinX = Number.POSITIVE_INFINITY;
      let capMaxX = Number.NEGATIVE_INFINITY;
      let capMinY = Number.POSITIVE_INFINITY;
      let capMaxY = Number.NEGATIVE_INFINITY;
      for (const t of capRingTris) {
        for (const [px, py] of [[t.x0, t.y0], [t.x1, t.y1], [t.x2, t.y2]] as const) {
          if (px < capMinX) capMinX = px;
          if (px > capMaxX) capMaxX = px;
          if (py < capMinY) capMinY = py;
          if (py > capMaxY) capMaxY = py;
        }
      }
      const tx = (capMinX + capMaxX) * 0.5;
      const ty = (capMinY + capMaxY) * 0.5;

      // Find the recessed 0x11151d thermal-vent slot quad on worldGfx
      const slotIndices: number[] = [];
      for (let i = 0; i < worldGfx.triangles.length; i += 1) {
        const t = worldGfx.triangles[i]!;
        if (t.color === 0x11151d && t.alpha === 1) {
          slotIndices.push(i);
        }
      }
      expect(slotIndices.length, `${c.label}: 0x11151d thermal slot emitted (2 tris)`).toBe(2);
      const firstSlotIdx = slotIndices[0]!;
      const slotTris = slotIndices.map((idx) => worldGfx.triangles[idx]!);
      let slotMinDist = Number.POSITIVE_INFINITY;
      let slotMaxDist = Number.NEGATIVE_INFINITY;
      let slotMaxHalfW = 0;
      for (const t of slotTris) {
        for (const [px, py] of [[t.x0, t.y0], [t.x1, t.y1], [t.x2, t.y2]] as const) {
          const d = ty - py;
          if (d < slotMinDist) slotMinDist = d;
          if (d > slotMaxDist) slotMaxDist = d;
          slotMaxHalfW = Math.max(slotMaxHalfW, Math.abs(px - tx));
        }
      }
      expect(slotMinDist, `${c.label}: 0x11151d slot clears r=16 turret cap`).toBeGreaterThanOrEqual(15.9);

      // Every protruding inner muzzle barrel triangle (reaching forward past slotMaxDist - 0.1) MUST be painted BEFORE 0x11151d slot
      const muzzleIndices: number[] = [];
      for (let i = 0; i < worldGfx.triangles.length; i += 1) {
        const t = worldGfx.triangles[i]!;
        const maxDist = Math.max(ty - t.y0, ty - t.y1, ty - t.y2);
        const maxLat = Math.max(Math.abs(t.x0 - tx), Math.abs(t.x1 - tx), Math.abs(t.x2 - tx));
        // Inner muzzle barrel has halfW=4.5 (<= 5.5 incl stroke) and protrudes past slot end; exclude outer heat aura (halfW=11.2)
        if (maxDist > slotMaxDist + 0.5 && maxLat <= 6.0 && t.color !== 0x11151d) {
          muzzleIndices.push(i);
        }
      }
      expect(muzzleIndices.length, `${c.label}: inner muzzle barrel triangles detected`).toBeGreaterThan(0);
      for (const mIdx of muzzleIndices) {
        expect(
          mIdx,
          `${c.label}: inner muzzle barrel tri #${mIdx} must be drawn BEFORE 0x11151d slot tri #${firstSlotIdx}`,
        ).toBeLessThan(firstSlotIdx);
      }

      // Locate barrelGlow quad on fxGfx (axial quad with lateral halfW ~3.8 along barrel axis)
      const glowTris = fxGfx.triangles.filter((t) => {
        const maxLat = Math.max(Math.abs(t.x0 - tx), Math.abs(t.x1 - tx), Math.abs(t.x2 - tx));
        const minDist = Math.min(ty - t.y0, ty - t.y1, ty - t.y2);
        const maxDist = Math.max(ty - t.y0, ty - t.y1, ty - t.y2);
        return maxLat > 2.5 && maxLat < 4.5 && minDist >= 10 && maxDist <= 30 && t.color !== 0x11151d;
      });
      expect(glowTris.length, `${c.label}: barrelGlow quad emitted on fxGfx`).toBe(2);
      for (const gt of glowTris) {
        for (const [px, py] of [[gt.x0, gt.y0], [gt.x1, gt.y1], [gt.x2, gt.y2]] as const) {
          const d = ty - py;
          const lat = Math.abs(px - tx);
          expect(d, `${c.label}: barrelGlow dist=${d.toFixed(2)} >= slotMinDist+0.5 (${(slotMinDist + 0.5).toFixed(2)})`).toBeGreaterThanOrEqual(slotMinDist + 0.5);
          expect(d, `${c.label}: barrelGlow dist=${d.toFixed(2)} <= slotMaxDist-0.5 (${(slotMaxDist - 0.5).toFixed(2)})`).toBeLessThanOrEqual(slotMaxDist - 0.5);
          expect(d, `${c.label}: barrelGlow clears r=16 turret cap rim`).toBeGreaterThanOrEqual(16.5);
          expect(lat, `${c.label}: barrelGlow lat=${lat.toFixed(2)} inside slotHalfW`).toBeLessThanOrEqual(slotMaxHalfW - 0.5);
        }
      }
    }
  });

  it('[R28-4 · P2] drawTurret overheated Flash-OFF ring emits canonical 0xf47070 (L_raw < L(0xf87171)), clears WCAG >= 3.0:1 over all 4 dark surfaces, and is strictly monotonic 0% < 1% <= 50% <= 100%', () => {
    const srgbToLin = (c: number) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const rawLum = (hex: number) =>
      0.2126 * srgbToLin((hex >>> 16) & 255) +
      0.7152 * srgbToLin((hex >>> 8) & 255) +
      0.0722 * srgbToLin(hex & 255);
    const blendedLum = (fgHex: number, alpha: number, bgHex: number) => {
      const a = Math.max(0, Math.min(1, alpha));
      const r = Math.round(((fgHex >>> 16) & 255) * a + ((bgHex >>> 16) & 255) * (1 - a));
      const g = Math.round(((fgHex >>> 8) & 255) * a + ((bgHex >>> 8) & 255) * (1 - a));
      const b = Math.round((fgHex & 255) * a + (bgHex & 255) * (1 - a));
      return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
    };
    const contrast = (fgHex: number, alpha: number, bgHex: number) =>
      (blendedLum(fgHex, alpha, bgHex) + 0.05) / (blendedLum(bgHex, 1, bgHex) + 0.05);

    const { s, worldGfx, fxGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    const tx = s.sim.turret.x;
    const ty = s.sim.turret.y;

    const sampleOverheatRing = (flashEnabled: boolean, flashIntensity: number) => {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
      const ringTri = fxGfx.triangles.find((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        const dist = Math.hypot(cx - tx, cy - ty);
        return dist >= 36 && dist <= 45;
      });
      expect(ringTri, `overheat ring @ flash=${flashEnabled ? flashIntensity : 0}`).toBeDefined();
      return ringTri!;
    };

    const offTri = sampleOverheatRing(false, 0);
    const lowTri = sampleOverheatRing(true, 0.01);
    const midTri = sampleOverheatRing(true, 0.5);
    const maxTri = sampleOverheatRing(true, 1.0);

    expect(offTri.color, 'Flash-OFF overheat ring uses canonical 0xf47070 (not 0xf07878)').toBe(0xf47070);
    expect(rawLum(offTri.color), 'raw swatch lum(0xf47070) < raw swatch lum(0xf87171)').toBeLessThan(rawLum(maxTri.color));

    for (const bg of [0x181c23, 0x1c212b, 0x25282f, 0x2f343e]) {
      const l0 = blendedLum(offTri.color, offTri.alpha, bg);
      const l1 = blendedLum(lowTri.color, lowTri.alpha, bg);
      const l50 = blendedLum(midTri.color, midTri.alpha, bg);
      const l100 = blendedLum(maxTri.color, maxTri.alpha, bg);
      expect(contrast(offTri.color, offTri.alpha, bg), `Flash-OFF overheat ring CR >= 3.0 over #${bg.toString(16)}`).toBeGreaterThanOrEqual(3.0);
      expect(l0, `bg=#${bg.toString(16)}: L(0%) < L(1%)`).toBeLessThan(l1);
      expect(l1, `bg=#${bg.toString(16)}: L(1%) <= L(50%)`).toBeLessThanOrEqual(l50 + 1e-6);
      expect(l50, `bg=#${bg.toString(16)}: L(50%) <= L(100%)`).toBeLessThanOrEqual(l100 + 1e-6);
    }
  });

  it('[R28-6 · P1] syncDamageNumberTopBound clears the active Round 2B onboarding capsule (y=74..104) during Tide 1-4 combat while preserving exact Boss bar (118) & Ashencrown Law Badge (140) floors, and restores TOP_ENGAGE_Y-8 once onboarding ends', () => {
    const { s } = createSceneHarness(true);
    s.sim.phase = 'combat';
    s.bannerTimerMs = 0;
    s.bannerLabel.setVisible(false);
    expect(s.onboardingFlow.isDisabled()).toBe(false);

    // 1. Normal combat with active [1/3] onboarding banner (y=74..104): bounds.top >= 110
    s.syncDamageNumberTopBound(false, 0);
    const boundsActive = s.damageNumberPool.bounds;
    expect(boundsActive).not.toBeNull();
    expect(boundsActive!.top, 'active onboarding capsule lifts damage number top bound >= 110').toBeGreaterThanOrEqual(110);

    // Spawn a damage number right at top of highway (y=85) -> top edge of popup clears banner bottom (104)
    s.damageNumberPool.clear();
    s.damageNumberPool.spawnBatch([
      {
        x: 270,
        y: 85,
        damage: 17,
        isCrit: false,
        armorMitigated: false,
        isRedline: false,
        targetId: 'ob-1',
        entityX: 270,
        entityY: 85,
        entityRadius: 15,
        revealDelayMs: 0,
      },
    ]);
    const popped = s.damageNumberPool.getActiveView()[0]!;
    expect(popped).toBeDefined();
    expect(popped.y - popped.boxHeight * 0.5, 'normal damage number clears onboarding banner bottom y=104').toBeGreaterThanOrEqual(104);

    // 2. While combat onboarding is active alongside Boss HUD, R28-A3 clears the shifted onboarding capsule
    //    (Boss bar + onboarding y=118..148 -> 154; Law Badge + onboarding y=136..166 -> 172)
    s.syncDamageNumberTopBound(true, 0, false);
    expect(s.damageNumberPool.bounds!.top, 'Boss HP bar + active onboarding clears shifted capsule (148+6=154)').toBe(154);
    s.syncDamageNumberTopBound(true, 0, true);
    expect(s.damageNumberPool.bounds!.top, 'Law Badge + active onboarding clears shifted capsule (166+6=172)').toBe(172);

    // 3. Complete all 3 real onboarding milestones + let confirm toast fade -> restores baseline TOP_ENGAGE_Y - 8 (66)
    //    AND exact authoritative Boss HP bar (118) / Ashencrown Live Law Badge (140) floors
    s.onboardingFlow.recordAimMove(200, 300);
    s.onboardingFlow.recordAimMove(340, 300);
    s.onboardingFlow.recordHit();
    s.onboardingFlow.recordRedlineEntered();
    s.onboardingFlow.recordCardPicked();
    s.onboardingFlow.step(5000, 'combat');
    s.syncDamageNumberTopBound(false, 0, false);
    expect(s.damageNumberPool.bounds!.top, 'completed onboarding restores baseline top bound').toBe(TOP_ENGAGE_Y - 8);
    s.syncDamageNumberTopBound(true, 0, false);
    expect(s.damageNumberPool.bounds!.top, 'completed onboarding restores exact 118 Boss HP bar top floor').toBe(118);
    s.syncDamageNumberTopBound(true, 0, true);
    expect(s.damageNumberPool.bounds!.top, 'completed onboarding restores exact 140 Law Badge top floor').toBe(140);
  });
});
