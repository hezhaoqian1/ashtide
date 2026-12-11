import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  computeBossVisualRadius,
  type AccessibilitySettings,
  type BossPresentationController,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (matches tests/boss-r57-scene.test.ts harness)
// ---------------------------------------------------------------------------

interface RecordedTriangle {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly cx: number;
  readonly cy: number;
}

const { MockSceneBase } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Array<(...args: unknown[]) => void>>();
    public on(ev: string, fn: (...args: unknown[]) => void): this {
      const list = this.map.get(ev) ?? [];
      list.push(fn);
      this.map.set(ev, list);
      return this;
    }
    public once(ev: string, fn: (...args: unknown[]) => void): this {
      return this.on(ev, fn);
    }
    public off(ev: string, fn?: (...args: unknown[]) => void): this {
      if (!fn) {
        this.map.delete(ev);
        return this;
      }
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

  class StubGraphics implements GraphicsLike {
    public triangles: RecordedTriangle[] = [];
    public strokePathCount = 0;
    private fillColor = 0;
    private fillAlpha = 1;

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.triangles = [];
      this.strokePathCount = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.triangles.push({
        color: this.fillColor,
        alpha: this.fillAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        minX: Math.min(x0, x1, x2),
        maxX: Math.max(x0, x1, x2),
        minY: Math.min(y0, y1, y2),
        maxY: Math.max(y0, y1, y2),
        cx: (x0 + x1 + x2) / 3,
        cy: (y0 + y1 + y2) / 3,
      });
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCount += 1;
      return this;
    }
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

interface RecordingGraphics extends GraphicsLike {
  triangles: RecordedTriangle[];
  strokePathCount: number;
  clear(): RecordingGraphics;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  bossPresentation: BossPresentationController;
  worldGfx: RecordingGraphics;
  hudGfx: RecordingGraphics;
  bossLawBadgeVisible: boolean;
  bossBarBoundsApplied: boolean;
  renderInterp: { snap: (sim: SimState) => void };
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  muzzleFlash: { remainingMs: number };
  aimX: number;
  aimY: number;
  syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
  renderWorld: (alpha: number) => void;
  drawBossHudAndWarning: (g: GraphicsLike) => void;
  drawAsher: (
    g: GraphicsLike,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'elite' | 'standard' | 'swarm_lod',
    skipGroundAura?: boolean,
  ) => void;
  events: { emit: (ev: string) => void };
}

const activeScenes: AshtideScene[] = [];

function mountScene(tide = 20): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.painShackles = [];
  s.sim.vacuumLanes = [];
  s.sim.tideState.pendingSpawns = [];
  s.sim.tideState.bossWarningEmitted = false;
  s.sim.phase = 'combat';
  s.sim.tide = tide;
  s.sim.tick = 200;
  s.sim.tideState.tideTick = 200;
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
  s.aimY = 400;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeLungeBossP3(y: number, overrides: Partial<Asher> = {}): Asher {
  const maxHp = 4500;
  // T20 Ashencrown P3 chargeInterrupt.damageThresholdRatio === 0.045 -> 202.5 HP; 80% = 162
  const thresholdHp = maxHp * 0.045;
  return {
    id: 3001,
    kind: 'tidebringer-ashencrown',
    tidebringerId: 'tidebringer-ashencrown',
    name: '终烬执潮者',
    archetype: 'warden',
    x: TURRET_X,
    y,
    vx: 0,
    vy: 0,
    radius: 44,
    hp: 1100,
    maxHp,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 38,
    contactDamage: 15,
    reward: 220,
    isBoss: true,
    formIndex: 3,
    entranceComplete: true,
    hitFlashMs: 0,
    telegraphKind: 'lunge_surge',
    telegraphTotalTicks: 45,
    telegraphTicksLeft: 20,
    telegraphDamageTaken: thresholdHp * 0.8,
    telegraphShieldDamageTaken: 0,
    ...overrides,
  };
}

function makeShieldedBarrageBossP3(y: number, overrides: Partial<Asher> = {}): Asher {
  const maxHp = 2500;
  // T10 Veilcaster P3 chargeInterrupt.damageThresholdRatio === 0.04 -> 100 HP; 80% = 80
  const thresholdHp = maxHp * 0.04;
  return {
    id: 3002,
    kind: 'tidebringer-veilcaster',
    tidebringerId: 'tidebringer-veilcaster',
    name: '帷幕织潮者',
    archetype: 'warden',
    x: TURRET_X,
    y,
    vx: 0,
    vy: 0,
    radius: 44,
    hp: 900,
    maxHp,
    shield: 180,
    maxShield: 180,
    armor: 0,
    hardness: 0.15,
    speed: 32,
    contactDamage: 14,
    reward: 180,
    isBoss: true,
    formIndex: 3,
    entranceComplete: true,
    hitFlashMs: 0,
    telegraphKind: 'ranged_barrage',
    telegraphTotalTicks: 54,
    telegraphTicksLeft: 24,
    telegraphDamageTaken: thresholdHp * 0.8,
    telegraphShieldDamageTaken: 0,
    ...overrides,
  };
}

function filterArcTriangles(
  triangles: readonly RecordedTriangle[],
  bossX: number,
  bossY: number,
  visualRadius: number,
  color: number,
  alphaExact?: number,
): RecordedTriangle[] {
  const arcR = visualRadius + 24;
  return triangles.filter((t) => {
    if (t.color !== color) return false;
    if (alphaExact !== undefined && Math.abs(t.alpha - alphaExact) > 1e-4) return false;
    const dist = Math.hypot(t.cx - bossX, t.cy - bossY);
    return Math.abs(dist - arcR) <= 10;
  });
}

function expectTrianglesStrictlyInsideClip(
  tris: readonly RecordedTriangle[],
  minY: number,
  maxY: number,
  label: string,
): void {
  expect(tris.length, `${label}: expected non-zero drawn triangles`).toBeGreaterThan(0);
  for (const t of tris) {
    expect(t.minX, `${label}: minX >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
    expect(t.maxX, `${label}: maxX <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
    expect(t.minY, `${label}: minY >= clipMinY (${minY})`).toBeGreaterThanOrEqual(minY - 1e-4);
    expect(t.maxY, `${label}: maxY <= clipMaxY (${maxY})`).toBeLessThanOrEqual(maxY + 1e-4);
  }
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneInternals).events.emit('shutdown');
  }
});

describe('Commit #89E: Wall-Pinned / Near-Wall Boss Charge-Interrupt Progress Arc Upward Flip', () => {
  it('(a) wall-pinned lunge_surge Boss (y = 820, interruptRatio = 0.80) flips trough, yellow fill, and near-break tip strictly above cy inside bossHudClip', () => {
    const { s } = mountScene(20);
    const boss = makeLungeBossP3(DEFENSE_LINE_Y);
    const visualR = computeBossVisualRadius(boss.radius);
    s.sim.ashers = [boss];
    s.renderInterp.snap(s.sim);
    s.syncBossPresentationSnapshot(16.67, false);
    s.drawBossHudAndWarning(s.hudGfx);
    const clipMinY = s.bossLawBadgeVisible ? 131 : s.bossBarBoundsApplied ? 110 : TOP_ENGAGE_Y;

    // End-to-end renderWorld pass
    s.renderWorld(1);
    expect(s.worldGfx.strokePathCount).toBe(0);

    const troughTris = filterArcTriangles(s.worldGfx.triangles, boss.x, boss.y, visualR, 0x0b0e14, 0.9);
    const fillTris = filterArcTriangles(s.worldGfx.triangles, boss.x, boss.y, visualR, 0xfde047, 0.98);
    const tipTris = filterArcTriangles(s.worldGfx.triangles, boss.x, boss.y, visualR, 0xfef08a, 0.98);

    expect(troughTris.length).toBe(32);
    expect(fillTris.length).toBe(26);
    expect(tipTris.length).toBe(2);

    expectTrianglesStrictlyInsideClip(troughTris, clipMinY, DEFENSE_LINE_Y, 'wall-pinned lunge trough');
    expectTrianglesStrictlyInsideClip(fillTris, clipMinY, DEFENSE_LINE_Y, 'wall-pinned lunge fill');
    expectTrianglesStrictlyInsideClip(tipTris, clipMinY, DEFENSE_LINE_Y, 'wall-pinned lunge tip');

    // Every single arc primitive must lie strictly ABOVE cy = 820 (none below defense line)
    for (const t of [...troughTris, ...fillTris, ...tipTris]) {
      expect(t.maxY).toBeLessThan(DEFENSE_LINE_Y);
    }
  });

  it('(b) wall-pinned shielded ranged_barrage Boss (y = 820, interruptRatio = 0.80) renders cyan rim (0x7dd3fc) & cyan tip (0xbae6fd) strictly above cy inside bossHudClip', () => {
    const { s } = mountScene(10);
    const boss = makeShieldedBarrageBossP3(DEFENSE_LINE_Y);
    const visualR = computeBossVisualRadius(boss.radius);
    s.sim.ashers = [boss];
    s.renderInterp.snap(s.sim);
    s.syncBossPresentationSnapshot(16.67, false);
    s.drawBossHudAndWarning(s.hudGfx);
    const clipMinY = s.bossLawBadgeVisible ? 131 : s.bossBarBoundsApplied ? 110 : TOP_ENGAGE_Y;

    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, boss, boss.x, boss.y, 1, 'elite', true);
    expect(s.worldGfx.strokePathCount).toBe(0);

    const troughTris = filterArcTriangles(s.worldGfx.triangles, boss.x, boss.y, visualR, 0x0b0e14, 0.9);
    const cyanOuterRimTris = filterArcTriangles(s.worldGfx.triangles, boss.x, boss.y, visualR, 0x7dd3fc, 0.88);
    const cyanInnerRimTris = filterArcTriangles(s.worldGfx.triangles, boss.x, boss.y, visualR, 0x7dd3fc, 0.76);
    const fillTris = filterArcTriangles(s.worldGfx.triangles, boss.x, boss.y, visualR, 0xfde047, 0.98);
    const cyanTipTris = filterArcTriangles(s.worldGfx.triangles, boss.x, boss.y, visualR, 0xbae6fd, 0.98);

    expect(troughTris.length).toBe(32);
    expect(cyanOuterRimTris.length).toBe(32);
    expect(cyanInnerRimTris.length).toBe(32);
    expect(fillTris.length).toBe(26);
    expect(cyanTipTris.length).toBe(2);

    expectTrianglesStrictlyInsideClip(cyanOuterRimTris, clipMinY, DEFENSE_LINE_Y, 'wall-pinned barrage cyan outer rim');
    expectTrianglesStrictlyInsideClip(cyanInnerRimTris, clipMinY, DEFENSE_LINE_Y, 'wall-pinned barrage cyan inner rim');
    expectTrianglesStrictlyInsideClip(cyanTipTris, clipMinY, DEFENSE_LINE_Y, 'wall-pinned barrage cyan tip');
    expectTrianglesStrictlyInsideClip(fillTris, clipMinY, DEFENSE_LINE_Y, 'wall-pinned barrage fill');

    for (const t of [...troughTris, ...cyanOuterRimTris, ...cyanInnerRimTris, ...fillTris, ...cyanTipTris]) {
      expect(t.maxY).toBeLessThan(DEFENSE_LINE_Y);
    }
  });

  it('(c) mid-road Boss (y = 420, lunge_surge, interruptRatio = 0.80) keeps downward prow arc (y > 420) 100% unchanged', () => {
    const { s } = mountScene(20);
    const cy = 420;
    const boss = makeLungeBossP3(cy);
    const visualR = computeBossVisualRadius(boss.radius);
    s.sim.ashers = [boss];
    s.renderInterp.snap(s.sim);
    s.syncBossPresentationSnapshot(16.67, false);
    s.drawBossHudAndWarning(s.hudGfx);

    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, boss, boss.x, cy, 1, 'elite', true);

    const troughTris = filterArcTriangles(s.worldGfx.triangles, boss.x, cy, visualR, 0x0b0e14, 0.9);
    const fillTris = filterArcTriangles(s.worldGfx.triangles, boss.x, cy, visualR, 0xfde047, 0.98);
    const tipTris = filterArcTriangles(s.worldGfx.triangles, boss.x, cy, visualR, 0xfef08a, 0.98);

    expect(troughTris.length).toBe(32);
    expect(fillTris.length).toBe(26);
    expect(tipTris.length).toBe(2);

    // Every triangle remains strictly BELOW cy = 420 (exact downward prow orientation)
    for (const t of [...troughTris, ...fillTris, ...tipTris]) {
      expect(t.minY).toBeGreaterThan(cy);
      expect(t.maxY).toBeLessThan(DEFENSE_LINE_Y);
    }
    const maxTroughY = Math.max(...troughTris.map((t) => t.maxY));
    // arcR = 44 + 24 = 68, troughBackW * 0.5 = 6.95 -> apex at 420 + 74.95 = 494.95
    expect(maxTroughY).toBeCloseTo(cy + (visualR + 24) + (8.5 + 5.4) * 0.5, 1);
  });

  it('(d) boundary near-wall Boss (y = 780, where cy + arcOuterExtent > 820) flips cleanly upward without clipping against DEFENSE_LINE_Y', () => {
    const { s } = mountScene(20);
    const nearWallY = 780;
    const boss = makeLungeBossP3(nearWallY);
    const visualR = computeBossVisualRadius(boss.radius);
    s.sim.ashers = [boss];
    s.renderInterp.snap(s.sim);
    s.syncBossPresentationSnapshot(16.67, false);
    s.drawBossHudAndWarning(s.hudGfx);
    const clipMinY = s.bossLawBadgeVisible ? 131 : s.bossBarBoundsApplied ? 110 : TOP_ENGAGE_Y;

    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, boss, boss.x, nearWallY, 1, 'elite', true);

    const troughTris = filterArcTriangles(s.worldGfx.triangles, boss.x, nearWallY, visualR, 0x0b0e14, 0.9);
    const fillTris = filterArcTriangles(s.worldGfx.triangles, boss.x, nearWallY, visualR, 0xfde047, 0.98);
    const tipTris = filterArcTriangles(s.worldGfx.triangles, boss.x, nearWallY, visualR, 0xfef08a, 0.98);

    expect(troughTris.length).toBe(32);
    expect(fillTris.length).toBe(26);
    expect(tipTris.length).toBe(2);

    expectTrianglesStrictlyInsideClip(troughTris, clipMinY, DEFENSE_LINE_Y, 'near-wall trough');
    expectTrianglesStrictlyInsideClip(fillTris, clipMinY, DEFENSE_LINE_Y, 'near-wall fill');
    expectTrianglesStrictlyInsideClip(tipTris, clipMinY, DEFENSE_LINE_Y, 'near-wall tip');

    // Strictly above cy = 780, completely clear of DEFENSE_LINE_Y = 820
    for (const t of [...troughTris, ...fillTris, ...tipTris]) {
      expect(t.maxY).toBeLessThan(nearWallY);
    }
    const minTroughY = Math.min(...troughTris.map((t) => t.minY));
    expect(minTroughY).toBeCloseTo(nearWallY - (visualR + 24) - (8.5 + 5.4) * 0.5, 1);

    // Just-fitting position (y = 740 -> 740 + 76.325 = 816.325 <= 820) does NOT flip early
    const safeDownwardY = 740;
    boss.y = safeDownwardY;
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, boss, boss.x, safeDownwardY, 1, 'elite', true);
    const safeFillTris = filterArcTriangles(s.worldGfx.triangles, boss.x, safeDownwardY, visualR, 0xfde047, 0.98);
    expect(safeFillTris.length).toBe(26);
    for (const t of safeFillTris) {
      expect(t.minY).toBeGreaterThan(safeDownwardY);
      expect(t.maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y);
    }
  });

  it('(e) top-HUD safety guard: when cy - arcOuterExtent < bossHudClip.minY, does not flip upward into the top HUD', () => {
    const { s } = mountScene(20);
    // Synthetic large radius (r = 320 -> arcR = 344, arcOuterExtent = 352.325) at cy = 475:
    //   cy + arcOuterExtent = 827.325 > 820 (would flip downward-overflow)
    //   cy - arcOuterExtent = 122.675 < 131 (blocked when Live Law Badge sets bossHudClip.minY = 131)
    //   cy - arcOuterExtent = 122.675 >= 66  (allowed when bossHudClip.minY = TOP_ENGAGE_Y = 66)
    const cy = 475;
    const boss = makeLungeBossP3(cy, { radius: 320 });
    const visualR = computeBossVisualRadius(boss.radius);
    s.sim.ashers = [boss];

    // 1) Top HUD active (bossLawBadgeVisible = true -> bossHudClip.minY = 131): MUST NOT flip upward
    s.bossLawBadgeVisible = true;
    s.bossBarBoundsApplied = true;
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, boss, boss.x, cy, 1, 'elite', true);

    const blockedTrough = filterArcTriangles(s.worldGfx.triangles, boss.x, cy, visualR, 0x0b0e14, 0.9);
    const blockedFill = filterArcTriangles(s.worldGfx.triangles, boss.x, cy, visualR, 0xfde047, 0.98);
    const blockedTip = filterArcTriangles(s.worldGfx.triangles, boss.x, cy, visualR, 0xfef08a, 0.98);

    expect(blockedTrough.length).toBeGreaterThan(0);
    expect(blockedFill.length).toBeGreaterThan(0);
    expect(blockedTip.length).toBeGreaterThan(0);
    for (const t of [...blockedTrough, ...blockedFill, ...blockedTip]) {
      expect(t.minY).toBeGreaterThan(cy);
      expect(t.maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
    }

    // 2) Contrast: when bossHudClip.minY relaxes to TOP_ENGAGE_Y (66), cy - arcOuterExtent = 122.675 >= 66 -> flips cleanly upward!
    s.bossLawBadgeVisible = false;
    s.bossBarBoundsApplied = false;
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, boss, boss.x, cy, 1, 'elite', true);

    const allowedFill = filterArcTriangles(s.worldGfx.triangles, boss.x, cy, visualR, 0xfde047, 0.98);
    expect(allowedFill.length).toBeGreaterThan(0);
    for (const t of allowedFill) {
      expect(t.maxY).toBeLessThan(cy);
      expect(t.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
    }
  });
});
