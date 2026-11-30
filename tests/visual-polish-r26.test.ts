import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TurretDelivery } from '../src/data/types.ts';
import { TURRET_DELIVERIES } from '../src/data/types.ts';
import type { SimEvent, SimState } from '../src/sim/types.ts';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y } from '../src/sim/constants.ts';
import type { AccessibilitySettings, DamageNumberItem, DamageNumberPool } from '../src/render/index.ts';
import { fillClippedTriangle } from '../src/render/index.ts';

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
  hudGfx: R26SceneMockGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  particles: Array<{ active: boolean; kind: string }>;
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
  damageNumberPool: DamageNumberPool;
  bannerLabel: MockLabelAccess;
  bannerTimerMs: number;
  sweepCalloutLabel: MockLabelAccess;
  sweepCalloutTimerMs: number;
  bossPresentation: {
    getState(): BossPresentationStateAccess;
  };
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  renderWorld(alpha: number): void;
  renderHud(): void;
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
  const hudGfx = new R26SceneMockGraphics(true);
  scene.create();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  return { scene, s, worldGfx, fxGfx, hudGfx };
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

    // 3. Headless fallback (no fillTriangle on fxGfx) stays safe and does not throw
    const { s: headlessScene, fxGfx: headlessFx } = createSceneHarness(false);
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
    expect(() => headlessScene.renderWorld(1)).not.toThrow();
    expect(headlessFx.strokePathCalls).toBeGreaterThan(0);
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
    const { s, worldGfx, fxGfx } = createSceneHarness(true);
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
        s.renderWorld(1);

        const ctx = `delivery=${delivery} overheated=${overheated}`;

        // 1. Reticle geometry on fxGfx (ring triangles + crosshair fillRects + overheat ring) must stay strictly >= 110
        const upperFxTris = fxGfx.triangles.filter(
          (t) => Math.min(t.y0, t.y1, t.y2) < 300,
        );
        expect(upperFxTris.length, `${ctx}: reticle ring triangles emitted`).toBeGreaterThan(0);
        for (const tri of upperFxTris) {
          for (const vy of [tri.y0, tri.y1, tri.y2]) {
            expect(vy, `${ctx}: reticle tri y=${vy} >= 110 (Boss HP bar bottom is 108)`).toBeGreaterThanOrEqual(110);
          }
        }

        const upperFxRects = fxGfx.fillRects.filter((r) => r.y < 300);
        expect(upperFxRects.length, `${ctx}: reticle crosshair tick rects emitted`).toBeGreaterThan(0);
        for (const rect of upperFxRects) {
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

    // 3. When Boss HP bar is HIDDEN, reticle at aimY = 92 remains unshifted around y = 92 (preserving non-Boss behavior)
    bar.visible = false;
    bar.alpha = 0;
    s.sim.turret.spec = baseSpec;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    fxGfx.clear();
    s.renderWorld(1);
    const hiddenMinReticleY = Math.min(
      ...fxGfx.triangles.filter((t) => Math.min(t.y0, t.y1, t.y2) < 300).flatMap((t) => [t.y0, t.y1, t.y2]),
    );
    expect(hiddenMinReticleY).toBeLessThan(100);
  });
});
