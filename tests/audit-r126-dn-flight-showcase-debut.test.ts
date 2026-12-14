import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASHLING_DEBUT_BACKDROP_HEX,
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE,
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_PLATE_HEIGHT,
  ASHLING_DEBUT_PLATE_MARGIN_X,
  AshlingDebutBannerController,
  drawAshlingDebutBannerPlate,
  drawAshlingDebutTextBackingStrips,
  type AshlingDebutBannerViewState,
  type AshlingDebutGraphicsLike,
} from '../src/render/ashlingDebut.ts';
import * as ashlingDebutModule from '../src/render/ashlingDebut.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type RenderRoadBounds,
} from '../src/render/index.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import type { TurretShowcaseRenderState } from '../src/game/turretShowcase.ts';

// ---------------------------------------------------------------------------
// Recording Graphics & Headless Phaser Scene Harness
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, MockRecordingGraphics } = vi.hoisted(() => {
  class MockEventEmitter {
    public on() {
      return this;
    }
    public once() {
      return this;
    }
    public off() {
      return this;
    }
    public emit() {
      return false;
    }
    public removeAllListeners() {
      return this;
    }
  }

  class MockRecordingGraphics implements AshlingDebutGraphicsLike {
    public depth = 0;
    public visible = true;
    public readonly rects: RecordedRect[] = [];
    public strokePathCalls = 0;
    public nonFiniteArgs = 0;
    private fillColor = 0xffffff;
    private fillAlpha = 1;

    public clear() {
      this.rects.length = 0;
      this.strokePathCalls = 0;
      this.nonFiniteArgs = 0;
      return this;
    }
    public setDepth(d: number) {
      this.depth = d;
      return this;
    }
    public setScrollFactor() {
      return this;
    }
    public setVisible(v: boolean) {
      this.visible = v;
      return this;
    }
    public fillStyle(color: number, alpha = 1) {
      if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
        this.nonFiniteArgs += 1;
      }
      this.fillColor = color >>> 0;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle() {
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
        this.nonFiniteArgs += 1;
      }
      this.rects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    }
    public fillTriangle() {
      return this;
    }
    public beginPath() {
      return this;
    }
    public moveTo() {
      return this;
    }
    public lineTo() {
      return this;
    }
    public closePath() {
      return this;
    }
    public fillPath() {
      return this;
    }
    public strokePath() {
      this.strokePathCalls += 1;
      return this;
    }
    public strokeRect() {
      return this;
    }
    public fillCircle() {
      return this;
    }
    public strokeCircle() {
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
    public scaleX = 1;
    public scaleY = 1;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin() {
      return this;
    }
    public setDepth(d: number) {
      this.depth = d;
      return this;
    }
    public setScrollFactor() {
      return this;
    }
    public setVisible(v: boolean) {
      this.visible = v;
      return this;
    }
    public setAlpha(a: number) {
      this.alpha = a;
      return this;
    }
    public setPosition(x: number, y: number) {
      this.x = x;
      this.y = y;
      return this;
    }
    public setScale(sx: number, sy?: number) {
      this.scaleX = sx;
      this.scaleY = sy ?? sx;
      return this;
    }
    public setRotation() {
      return this;
    }
    public setResolution() {
      return this;
    }
    public setText(t: string) {
      this.text = t;
      return this;
    }
    public setStyle(st: Record<string, unknown>) {
      Object.assign(this.style, st);
      return this;
    }
    public setColor(c: string) {
      this.style.color = c;
      return this;
    }
    public setWordWrapWidth() {
      return this;
    }
    public setAlign() {
      return this;
    }
    public setLineSpacing() {
      return this;
    }
    public setInteractive() {
      return this;
    }
    public disableInteractive() {
      return this;
    }
    public on() {
      return this;
    }
    public off() {
      return this;
    }
    public destroy() {}
  }

  class MockSimpleObj {
    public visible = true;
    public setOrigin() {
      return this;
    }
    public setDepth() {
      return this;
    }
    public setScrollFactor() {
      return this;
    }
    public setVisible(v: boolean) {
      this.visible = v;
      return this;
    }
    public setAlpha() {
      return this;
    }
    public setPosition() {
      return this;
    }
    public setScale() {
      return this;
    }
    public setSize() {
      return this;
    }
    public setInteractive() {
      return this;
    }
    public disableInteractive() {
      return this;
    }
    public on() {
      return this;
    }
    public off() {
      return this;
    }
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

interface StubTextProbe {
  x: number;
  y: number;
  text: string;
  visible: boolean;
  alpha: number;
  width: number;
  style: Record<string, unknown>;
}

interface SceneInternals {
  create(): void;
  update(time: number, delta: number): void;
  events: { emit(event: string): void };
  sim: SimState;
  accessibility: AccessibilitySettings;
  armoryOpen: boolean;
  bannerTimerMs: number;
  pointerDownRight: boolean;
  worldGfx: InstanceType<typeof MockRecordingGraphics>;
  hudGfx: InstanceType<typeof MockRecordingGraphics>;
  overlayGfx: InstanceType<typeof MockRecordingGraphics>;
  damageNumberPool: DamageNumberPool;
  ashlingDebutBanner: AshlingDebutBannerController;
  ashlingDebutTitleLabel: StubTextProbe;
  ashlingDebutCueLabel: StubTextProbe;
  debutBannerBackdropDuck: number;
  showcaseHitPopupLabels: StubTextProbe[];
  turretShowcase: {
    open(turretId: string, mode: 'preview' | 'locked' | 'owned'): void;
    fillRenderState(out: TurretShowcaseRenderState): TurretShowcaseRenderState;
  };
  renderInterp: { snap(sim: SimState): void };
  syncDamageNumberNonBossBodyAvoidance(renderAlpha: number): void;
  ensureShowcaseOverlayHud(): boolean;
  renderTurretShowcaseOverlay(g: InstanceType<typeof MockRecordingGraphics>): void;
  updateAshlingDebutBackdropDuck(rawDtMs: number, renderAlpha: number): void;
  drawAshlingDebutBanner(g: InstanceType<typeof MockRecordingGraphics>): void;
}

const mountedScenes: SceneInternals[] = [];

function mountScene(): SceneInternals {
  const s = new AshtideScene() as unknown as SceneInternals;
  s.create();
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.bannerTimerMs = 0;
  s.pointerDownRight = true;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
  mountedScenes.push(s);
  return s;
}

function makeTestAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 501,
    kind: 'ash-crawler',
    archetype: 'crawler',
    isBoss: false,
    x: 270,
    y: 260,
    vx: 0,
    vy: 42,
    radius: 14,
    hp: 60,
    maxHp: 60,
    armor: 0,
    shield: 0,
    maxShield: 0,
    hardness: 0,
    speed: 60,
    reward: 5,
    hitFlashTicks: 0,
    burnTicks: 0,
    burnDps: 0,
    snareTicksLeft: 0,
    snareSpeedMult: 1,
    knockbackVx: 0,
    knockbackVy: 0,
    knockbackTicks: 0,
    kbResist: 0,
    attackTimerTicks: 0,
    attackCooldownTicks: 60,
    telegraphKind: null,
    telegraphTicksLeft: 0,
    ...overrides,
  } as unknown as Asher;
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    mountedScenes.pop()!.events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

const ROAD_BOUNDS: RenderRoadBounds = {
  left: ROAD_LEFT,
  right: ROAD_RIGHT,
  top: TOP_ENGAGE_Y,
  bottom: 820,
  orientation: 'vertical',
};

function overlapsCircleBox(item: DamageNumberItem, cx: number, cy: number, r: number): boolean {
  return (
    Math.abs(item.x - cx) < item.boxWidth * 0.5 + r - 1e-4 &&
    Math.abs(item.y - cy) < item.boxHeight * 0.5 + r - 1e-4
  );
}

// ---------------------------------------------------------------------------
// 1. R126-5 [P1]: Active Damage Popup In-Flight Neighbor Enemy & Telegraph Avoidance
// ---------------------------------------------------------------------------

describe('[R126-5 · P1] Active damage popup in-flight neighbor enemy & telegraph soft avoidance', () => {
  it('1.1 smoothly nudges an already-active popup clear of a moving neighbor enemy and telegraph danger circle (<= 2.5px/frame, zero teleport, skips own targetId)', () => {
    const pool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261265);
    pool.setBounds(ROAD_BOUNDS);
    pool.spawn({
      targetId: 'enemy-10',
      x: 270,
      y: 340,
      damage: 28,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 340,
      entityRadius: 14,
    });
    // Mark rendered on initial frame
    const initial = pool.getActiveView()[0]!;
    expect(initial).toBeDefined();

    // Advance 18 frames (~300ms) into the steady hover plateau where natural rise has nearly ceased
    for (let i = 0; i < 18; i += 1) {
      pool.update(16.67);
    }
    let prev = { ...pool.getActiveView()[0]! };

    // A moving neighbor Ember Spitter ('enemy-91', r=14 -> padded 16) marches onto the hovering popup
    const neighborX = prev.x + 2;
    let neighborY = prev.y - 6;
    const neighborR = 14;
    pool.setNonBossBodyAvoidance([neighborX, neighborY, neighborR], 1, ['enemy-91']);
    expect(overlapsCircleBox(prev, neighborX, neighborY, neighborR + 2)).toBe(true);

    let maxFrameStepPx = 0;
    let clearedFrame = -1;
    for (let f = 1; f <= 22; f += 1) {
      // Neighbor marches downward ~0.8px/frame (~48px/s) across the hovering popup
      neighborY += 0.8;
      pool.setNonBossBodyAvoidance([neighborX, neighborY, neighborR], 1, ['enemy-91']);
      pool.update(16.67);
      const cur = pool.getActiveView()[0]!;
      expect(cur, `popup still alive on frame ${f}`).toBeDefined();
      const stepPx = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      if (stepPx > maxFrameStepPx) {
        maxFrameStepPx = stepPx;
      }
      // Smooth non-teleporting motion: <= 2.5px/frame nudge + gentle hover drift stays tightly bounded
      expect(stepPx, `frame ${f} per-frame step (${stepPx.toFixed(2)}px) stays smooth`).toBeLessThanOrEqual(3.5);
      expect(cur.x - cur.boxWidth * 0.5).toBeGreaterThanOrEqual(ROAD_BOUNDS.left - 1e-4);
      expect(cur.x + cur.boxWidth * 0.5).toBeLessThanOrEqual(ROAD_BOUNDS.right + 1e-4);
      expect(cur.y - cur.boxHeight * 0.5).toBeGreaterThanOrEqual(ROAD_BOUNDS.top - 1e-4);
      expect(cur.y + cur.boxHeight * 0.5).toBeLessThanOrEqual(ROAD_BOUNDS.bottom + 1e-4);
      if (clearedFrame < 0 && !overlapsCircleBox(cur, neighborX, neighborY, neighborR + 2)) {
        clearedFrame = f;
      }
      prev = { ...cur };
    }
    expect(clearedFrame, 'active hovering popup must smoothly glide clear of marching neighbor').toBeGreaterThan(0);
    expect(maxFrameStepPx).toBeLessThanOrEqual(3.5);
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);

    // Own targetId ('enemy-10') MUST NOT trigger soft-avoid nudge (identical to no-avoidance control),
    // whereas a telegraph danger circle (targetId === null) MUST smoothly push the active popup clear!
    const baselinePool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261266);
    const ownTargetPool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261266);
    const telegraphPool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261266);
    for (const p of [baselinePool, ownTargetPool, telegraphPool] as const) {
      p.setBounds(ROAD_BOUNDS);
      p.spawn({
        targetId: 'enemy-10',
        x: 270,
        y: 340,
        damage: 28,
        isCrit: false,
        armorMitigated: false,
        entityX: 270,
        entityY: 340,
        entityRadius: 14,
      });
      p.getActiveView();
    }
    const startItem = { ...baselinePool.getActiveView()[0]! };
    ownTargetPool.setNonBossBodyAvoidance([startItem.x, startItem.y, 18], 1, ['enemy-10']);
    telegraphPool.setNonBossBodyAvoidance([startItem.x, startItem.y, 24], 1, [null]);

    for (let f = 0; f < 22; f += 1) {
      baselinePool.update(16.67);
      ownTargetPool.update(16.67);
      telegraphPool.update(16.67);
    }
    const baseEnd = baselinePool.getActiveView()[0]!;
    const ownEnd = ownTargetPool.getActiveView()[0]!;
    const teleEnd = telegraphPool.getActiveView()[0]!;

    expect(ownEnd.x, 'own targetId entry must not perturb popup X').toBeCloseTo(baseEnd.x, 6);
    expect(ownEnd.y, 'own targetId entry must not perturb popup Y').toBeCloseTo(baseEnd.y, 6);
    expect(
      overlapsCircleBox(baseEnd, startItem.x, startItem.y, 24 + 2),
      'without telegraph avoidance baseline remains clipped by telegraph circle',
    ).toBe(true);
    expect(
      overlapsCircleBox(teleEnd, startItem.x, startItem.y, 24 + 2),
      'null-id telegraph danger circle smoothly pushes active popup completely clear',
    ).toBe(false);

    // Sentinel '-1' telegraph ID must NOT be falsely skipped on an anchored targetId=undefined popup
    // (use risePx: 0 + paired no-avoidance control so natural rise cannot make this test pass vacuously!)
    const sentinelCtrlPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0 } },
      20261268,
    );
    const sentinelPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0 } },
      20261268,
    );
    for (const p of [sentinelCtrlPool, sentinelPool] as const) {
      p.setBounds(ROAD_BOUNDS);
      p.spawn({
        x: 270,
        y: 340,
        damage: 28,
        isCrit: false,
        armorMitigated: false,
        entityX: 270,
        entityY: 340,
        entityRadius: 14,
      });
      p.getActiveView();
    }
    sentinelPool.setNonBossBodyAvoidance([270, 340, 28], 1, ['-1']);
    for (let f = 0; f < 24; f += 1) {
      sentinelCtrlPool.update(16.67);
      sentinelPool.update(16.67);
    }
    const sentinelCtrlEnd = sentinelCtrlPool.getActiveView()[0]!;
    const sentinelEnd = sentinelPool.getActiveView()[0]!;
    expect(
      overlapsCircleBox(sentinelCtrlEnd, 270, 340, 28 + 2),
      'control without sentinel "-1" telegraph stays overlapped at entity anchor',
    ).toBe(true);
    expect(
      Math.hypot(sentinelEnd.x - sentinelCtrlEnd.x, sentinelEnd.y - sentinelCtrlEnd.y),
      'sentinel "-1" telegraph at entity anchor nudges targetId=undefined popup vs control',
    ).toBeGreaterThan(5);
    expect(
      overlapsCircleBox(sentinelEnd, 270, 340, 28 + 2),
      'sentinel "-1" telegraph pushes targetId=undefined popup clear',
    ).toBe(false);
  });

  it('1.2 preserves Boss silhouette, Boss corridor, own body, flipped-bar, popup-overlap, and coarse-dt jump-cap invariants during in-flight nudges', () => {
    const pool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261267);
    pool.setBounds(ROAD_BOUNDS);
    // Boss silhouette covers x in [210, 330], y in [180, 320]
    pool.setBossSilhouetteExclusion(270, 250, 60);
    // Spawn on left flank near Boss silhouette
    pool.spawn({
      targetId: 'flank-1',
      x: 175,
      y: 260,
      damage: 34,
      isCrit: false,
      armorMitigated: false,
      entityX: 175,
      entityY: 260,
      entityRadius: 14,
    });
    pool.spawn({
      targetId: 'flank-2',
      x: 135,
      y: 230,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
      entityX: 135,
      entityY: 230,
      entityRadius: 14,
    });
    const before = pool.getActiveView().map((it) => ({ ...it }));
    const p1 = before.find((it) => it.damage === 34)!;

    // Place a neighbor directly to the LEFT of p1 so primary push tries to push right toward Boss silhouette
    pool.setNonBossBodyAvoidance([p1.x - 10, p1.y, 16], 1, ['neighbor-left']);

    // Even under a large 250ms lag dt, displacement stays strictly jump-capped and never enters Boss silhouette
    pool.update(250);
    const afterCoarse = pool.getActiveView();
    const p1After = afterCoarse.find((it) => it.damage === 34)!;
    expect(Math.hypot(p1After.x - p1.x, p1After.y - p1.y), 'coarse-dt nudge stays strictly jump-capped').toBeLessThanOrEqual(40);
    const entersBoss =
      p1After.x + p1After.boxWidth * 0.5 > 210 + 1e-4 &&
      p1After.x - p1After.boxWidth * 0.5 < 330 - 1e-4 &&
      p1After.y + p1After.boxHeight * 0.5 > 180 + 1e-4 &&
      p1After.y - p1After.boxHeight * 0.5 < 320 - 1e-4;
    expect(entersBoss, 'in-flight soft nudge must NEVER enter Boss silhouette').toBe(false);
    expect(countDamageNumberOverlaps(afterCoarse), '0 popup-popup overlaps after in-flight nudge').toBe(0);
  });

  it('1.3 AshtideScene feeds active ember-spitter & volatile breach telegraph circles (targetId=null, zero-GC) and syncs before damageNumberPool.update when active', () => {
    const s = mountScene();
    const defY = s.sim.world.defenseLineY;

    const regular = makeTestAsher({ id: 101, kind: 'ash-crawler', x: 180, y: 260, radius: 14 });
    const spitter = makeTestAsher({
      id: 91,
      kind: 'ember-spitter',
      x: 270,
      y: defY - 260,
      radius: 14,
      stopRange: 260,
      rangedAttackIntervalTicks: 120,
      rangedCooldownTicks: 16,
    } as Partial<Asher>);
    const volatile = makeTestAsher({
      id: 92,
      kind: 'flare-skitter',
      archetype: 'sprinter',
      selfDestructOnAttack: true,
      x: 350,
      y: defY - 120,
      radius: 14,
      speed: 112,
    });

    s.sim.tick = 420;
    s.sim.ashers = [regular, spitter, volatile];
    s.renderInterp.snap(s.sim);

    const captured: Array<{
      bufRef: unknown;
      idsRef: unknown;
      entries: Array<{ x: number; y: number; r: number; id: string | null }>;
    }> = [];
    const spySetAvoid = vi
      .spyOn(s.damageNumberPool, 'setNonBossBodyAvoidance')
      .mockImplementation((buf, count, ids) => {
        const entries: Array<{ x: number; y: number; r: number; id: string | null }> = [];
        if (buf && count > 0) {
          for (let i = 0; i < count; i += 1) {
            entries.push({
              x: buf[i * 3]!,
              y: buf[i * 3 + 1]!,
              r: buf[i * 3 + 2]!,
              id: ids ? (ids[i] ?? null) : null,
            });
          }
        }
        captured.push({ bufRef: buf, idsRef: ids, entries });
      });

    s.syncDamageNumberNonBossBodyAvoidance(1);
    expect(spySetAvoid).toHaveBeenCalledTimes(1);
    const first = captured[0]!;
    // 3 enemy bodies + 2 active telegraph danger circles (ember-spitter + volatile breach)
    expect(first.entries.length).toBeGreaterThanOrEqual(5);

    const enemyIds = first.entries.filter((e) => e.id !== null).map((e) => e.id);
    expect(enemyIds).toEqual(['101', '91', '92']);

    const telegraphEntries = first.entries.filter((e) => e.id === null);
    expect(telegraphEntries.length, 'must append active spitter & volatile telegraph danger circles').toBe(2);
    const spitterTele = telegraphEntries.find((e) => Math.abs(e.x - 270) < 1);
    const volatileTele = telegraphEntries.find((e) => Math.abs(e.x - 350) < 1);
    expect(spitterTele, 'ember-spitter telegraph circle present').toBeDefined();
    expect(spitterTele!.r, 'ember-spitter telegraph radius covers corner brackets (> body radius)').toBeGreaterThan(
      spitter.radius + 4,
    );
    expect(volatileTele, 'volatile breach telegraph circle present').toBeDefined();
    expect(volatileTele!.r, 'volatile telegraph radius covers danger brackets (> body radius)').toBeGreaterThan(
      volatile.radius + 4,
    );

    // Same tick + alpha hits cache (0 extra calls)
    s.syncDamageNumberNonBossBodyAvoidance(1);
    expect(spySetAvoid).toHaveBeenCalledTimes(1);

    // Next tick reuses identical preallocated scratch references (zero-GC)
    s.sim.tick = 421;
    s.syncDamageNumberNonBossBodyAvoidance(1);
    expect(spySetAvoid).toHaveBeenCalledTimes(2);
    expect(captured[1]!.bufRef).toBe(captured[0]!.bufRef);
    expect(captured[1]!.idsRef).toBe(captured[0]!.idsRef);

    // Verify scene.update() syncs non-boss body avoidance BEFORE damageNumberPool.update() when popups are active
    spySetAvoid.mockRestore();
    s.damageNumberPool.spawn({
      targetId: '101',
      x: 180,
      y: 260,
      damage: 25,
      isCrit: false,
      armorMitigated: false,
      entityX: 180,
      entityY: 260,
      entityRadius: 14,
    });
    expect(s.damageNumberPool.getActiveCount()).toBeGreaterThan(0);

    const callOrder: string[] = [];
    const origSync = s.syncDamageNumberNonBossBodyAvoidance.bind(s);
    const origUpdate = s.damageNumberPool.update.bind(s.damageNumberPool);
    vi.spyOn(s, 'syncDamageNumberNonBossBodyAvoidance').mockImplementation((a: number) => {
      callOrder.push('syncAvoid');
      origSync(a);
    });
    vi.spyOn(s.damageNumberPool, 'update').mockImplementation((dt: number) => {
      callOrder.push('poolUpdate');
      origUpdate(dt);
    });

    s.sim.tick = 422;
    s.update(1000, 16.67);
    const syncIdx = callOrder.indexOf('syncAvoid');
    const updateIdx = callOrder.indexOf('poolUpdate');
    expect(syncIdx, 'syncDamageNumberNonBossBodyAvoidance must run during update when popups active').toBeGreaterThanOrEqual(0);
    expect(updateIdx, 'damageNumberPool.update must run').toBeGreaterThanOrEqual(0);
    expect(syncIdx, 'syncDamageNumberNonBossBodyAvoidance must run BEFORE damageNumberPool.update').toBeLessThan(updateIdx);
  });
});

// ---------------------------------------------------------------------------
// 2. R126-6 [P2]: Armory Showcase Crisp Mini-Popup Tail
// ---------------------------------------------------------------------------

describe('[R126-6 · P2] Armory Showcase hit popup crisp strokeThickness=4 & pow(alpha, 1.35) / 0.35 cutoff tail', () => {
  it('2.1 creates showcaseHitPopupLabels with strokeThickness=4 and shapes rendered alpha with pow(a, 1.35) hiding muddy visAlpha < 0.35 ghosts', () => {
    const s = mountScene();
    expect(s.ensureShowcaseOverlayHud()).toBe(true);
    expect(s.showcaseHitPopupLabels.length).toBeGreaterThan(0);

    for (const lbl of s.showcaseHitPopupLabels) {
      expect(lbl.style.stroke).toBe('#090c12');
      expect(lbl.style.strokeThickness, 'showcase hit popup strokeThickness raised to 4').toBe(4);
    }

    s.turretShowcase.open('ashrain', 'owned');
    const origFill = s.turretShowcase.fillRenderState.bind(s.turretShowcase);
    const syntheticPopups = [
      { x: 200, y: 310, text: '24', color: 0xf8fafc, alpha: 1.0, isCrit: false, isBurn: false },
      { x: 220, y: 310, text: '32', color: 0xfde047, alpha: 0.72, isCrit: true, isBurn: false },
      { x: 240, y: 310, text: '18', color: 0xf8fafc, alpha: 0.46, isCrit: false, isBurn: false },
      { x: 260, y: 310, text: '18', color: 0xf8fafc, alpha: 0.45, isCrit: false, isBurn: false },
      { x: 280, y: 310, text: '18', color: 0xf8fafc, alpha: 0.25, isCrit: false, isBurn: false },
      { x: 300, y: 310, text: '18', color: 0xf8fafc, alpha: 0.08, isCrit: false, isBurn: false },
      { x: 320, y: 310, text: '18', color: 0xf8fafc, alpha: Number.NaN, isCrit: false, isBurn: false },
    ];
    vi.spyOn(s.turretShowcase, 'fillRenderState').mockImplementation((out) => {
      const st = origFill(out);
      (st as unknown as { hitPopups: typeof syntheticPopups }).hitPopups = syntheticPopups;
      return st;
    });

    s.overlayGfx.clear();
    s.renderTurretShowcaseOverlay(s.overlayGfx);

    // alpha=1.0 -> visible, visAlpha=1.0
    expect(s.showcaseHitPopupLabels[0]!.visible).toBe(true);
    expect(s.showcaseHitPopupLabels[0]!.alpha).toBeCloseTo(1, 6);

    // alpha=0.72 -> visible, visAlpha=0.72^1.35 (~0.6416)
    expect(s.showcaseHitPopupLabels[1]!.visible).toBe(true);
    expect(s.showcaseHitPopupLabels[1]!.alpha).toBeCloseTo(Math.pow(0.72, 1.35), 6);

    // alpha=0.46 -> 0.46^1.35 = 0.35069 >= 0.35 -> stays razor-sharp visible!
    expect(s.showcaseHitPopupLabels[2]!.visible).toBe(true);
    expect(s.showcaseHitPopupLabels[2]!.alpha).toBeCloseTo(Math.pow(0.46, 1.35), 6);

    // alpha=0.45 -> 0.45^1.35 = 0.34041 < 0.35 -> hidden cleanly (no muddy mid-fade ghost!)
    expect(s.showcaseHitPopupLabels[3]!.visible).toBe(false);
    expect(s.showcaseHitPopupLabels[4]!.visible).toBe(false);
    expect(s.showcaseHitPopupLabels[5]!.visible).toBe(false);
    expect(s.showcaseHitPopupLabels[6]!.visible).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. R126-7 [P2]: Ducked Debut Banner 2-Pass darkAfterBright=0 & Compact Border
// ---------------------------------------------------------------------------

describe('[R126-7 · P2] Ducked Debut Banner 2-pass darkAfterBright=0 & compact foreground border frame', () => {
  function makeActiveDebutView(): AshlingDebutBannerViewState {
    const ctrl = new AshlingDebutBannerController();
    expect(ctrl.onEarlySpeciesEngaged(3, 'ember-spitter', false, false)).toBe(true);
    ctrl.update(ASHLING_DEBUT_FADE_IN_MS);
    const view = ctrl.getViewState();
    expect(view.active).toBe(true);
    return view;
  }

  it('3.1 drawAshlingDebutBannerPlate supports backing/foreground/both passes and compactPlateWidthPx with byte-identical defaults & fail-closed guards', () => {
    const view = makeActiveDebutView();

    const gDefault = new MockRecordingGraphics();
    drawAshlingDebutBannerPlate(gDefault, view, WORLD_WIDTH, true, 0.5, {
      reducedMotion: false,
      backdropAlphaScale: ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE,
    });
    expect(gDefault.rects).toHaveLength(5);

    // Explicit pass: 'backing' emits ONLY rects[0]; pass: 'foreground' emits ONLY rects[1..4]
    const gSplit = new MockRecordingGraphics();
    drawAshlingDebutBannerPlate(
      gSplit,
      view,
      WORLD_WIDTH,
      true,
      0.5,
      { reducedMotion: false, backdropAlphaScale: ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE },
      'backing',
    );
    expect(gSplit.rects).toHaveLength(1);
    expect(gSplit.rects[0]!.color).toBe(ASHLING_DEBUT_BACKDROP_HEX);

    const gFgOnly = new MockRecordingGraphics();
    drawAshlingDebutBannerPlate(
      gFgOnly,
      view,
      WORLD_WIDTH,
      true,
      0.5,
      { reducedMotion: false, backdropAlphaScale: ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE },
      'foreground',
    );
    expect(gFgOnly.rects).toHaveLength(4);
    expect(gFgOnly.rects.every((r) => r.color !== ASHLING_DEBUT_BACKDROP_HEX)).toBe(true);

    // Backing + Foreground equals default 'both' byte-for-byte
    drawAshlingDebutBannerPlate(
      gSplit,
      view,
      WORLD_WIDTH,
      true,
      0.5,
      { reducedMotion: false, backdropAlphaScale: ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE },
      'foreground',
    );
    expect(gSplit.rects).toEqual(gDefault.rects);

    // compactPlateWidthPx shrinks plate/border width clamped within [120, 428]
    const gCompact = new MockRecordingGraphics();
    drawAshlingDebutBannerPlate(
      gCompact,
      view,
      WORLD_WIDTH,
      false,
      0,
      { reducedMotion: false, backdropAlphaScale: ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE },
      'both',
      240,
    );
    expect(gCompact.rects).toHaveLength(5);
    expect(gCompact.rects[0]!.w).toBe(240);
    // Top & bottom border rects have width 240 and right cap sits at boxX + 240 - 2
    const topBorder = gCompact.rects.find((r) => Math.abs(r.h - 1.5) < 1e-6 && r.y === ASHLING_DEBUT_PLATE_BASE_Y);
    expect(topBorder).toBeDefined();
    expect(topBorder!.w).toBe(240);
    const rightCap = gCompact.rects.find((r) => r.w === 2 && r.h === ASHLING_DEBUT_PLATE_HEIGHT);
    expect(rightCap).toBeDefined();
    expect(rightCap!.x).toBe(ASHLING_DEBUT_PLATE_MARGIN_X + 240 - 2);

    // Clamp low (< 120 -> 120), clamp high (> 428 -> 428), fail closed on NaN/<=0/Infinity -> 428
    const gMin = new MockRecordingGraphics();
    drawAshlingDebutBannerPlate(gMin, view, WORLD_WIDTH, false, 0, false, 'both', 40);
    expect(gMin.rects[0]!.w).toBe(120);

    for (const badW of [
      Number.NaN,
      0,
      -100,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '240' as unknown as number,
    ]) {
      const gBad = new MockRecordingGraphics();
      drawAshlingDebutBannerPlate(gBad, view, WORLD_WIDTH, true, 0.5, false, 'both', badW);
      expect(gBad.rects[0]!.w, `bad compactPlateWidthPx=${String(badW)} fails closed to 428`).toBe(428);
    }

    // Extreme finite compactPlateWidthPx (1e308) clamps cleanly to full plate width (428)
    const gHugeW = new MockRecordingGraphics();
    drawAshlingDebutBannerPlate(gHugeW, view, WORLD_WIDTH, true, 0.5, false, 'both', 1e308);
    expect(gHugeW.rects[0]!.w).toBe(428);

    // Malformed reducedMotionOrOptions (null / [] / primitives) and malformed pass fail closed without throwing
    for (const badOpts of [null, [], 42, 'backing'] as readonly unknown[]) {
      const gBadOpts = new MockRecordingGraphics();
      expect(() =>
        drawAshlingDebutBannerPlate(
          gBadOpts,
          view,
          WORLD_WIDTH,
          true,
          0.5,
          badOpts as unknown as boolean,
        ),
      ).not.toThrow();
      expect(gBadOpts.rects).toHaveLength(5);
      expect(gBadOpts.rects[0]!.w).toBe(428);
    }
    for (const badPass of ['unknown', 123, null] as readonly unknown[]) {
      const gBadPass = new MockRecordingGraphics();
      expect(() =>
        drawAshlingDebutBannerPlate(
          gBadPass,
          view,
          WORLD_WIDTH,
          true,
          0.5,
          false,
          badPass as unknown as 'both',
        ),
      ).not.toThrow();
      expect(gBadPass.rects).toHaveLength(5);
    }

    // Exported helper resolveAshlingDebutCompactPlateWidth hugs text strips tightly and fails closed on bad view
    type CompactWidthFn = (
      v: AshlingDebutBannerViewState,
      w: number,
      titleMeasuredWidth?: number,
      cueMeasuredWidth?: number,
    ) => number;
    const mod = ashlingDebutModule as { readonly resolveAshlingDebutCompactPlateWidth?: CompactWidthFn };
    expect(mod.resolveAshlingDebutCompactPlateWidth).toBeTypeOf('function');
    for (const badView of [null, undefined, 'bad', 42, []] as readonly unknown[]) {
      expect(
        mod.resolveAshlingDebutCompactPlateWidth!(
          badView as unknown as AshlingDebutBannerViewState,
          WORLD_WIDTH,
          130,
          195,
        ),
      ).toBe(428);
    }
    const compactW = mod.resolveAshlingDebutCompactPlateWidth!(view, WORLD_WIDTH, 130, 195);
    expect(compactW).toBeGreaterThanOrEqual(215);
    expect(compactW).toBeLessThan(260);

    // 2-Pass order directly on Graphics guarantees darkAfterBright === 0
    const gTwoPass = new MockRecordingGraphics();
    drawAshlingDebutBannerPlate(
      gTwoPass,
      view,
      WORLD_WIDTH,
      false,
      0,
      { reducedMotion: false, backdropAlphaScale: ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE },
      'backing',
    );
    drawAshlingDebutTextBackingStrips(gTwoPass, view, WORLD_WIDTH, 1, false, 130, 195);
    drawAshlingDebutBannerPlate(
      gTwoPass,
      view,
      WORLD_WIDTH,
      false,
      0,
      { reducedMotion: false, backdropAlphaScale: ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE },
      'foreground',
      compactW,
    );
    let sawBright = false;
    let darkAfterBright = 0;
    for (const r of gTwoPass.rects) {
      if (r.color === ASHLING_DEBUT_BACKDROP_HEX) {
        if (sawBright) {
          darkAfterBright += 1;
        }
      } else {
        sawBright = true;
      }
    }
    expect(darkAfterBright, 'strict 2-pass order emits 0 dark rects after any bright accent rect').toBe(0);
  });

  it('3.2 AshtideScene.drawAshlingDebutBanner emits strict 2-pass darkAfterBright=0 and compact foreground border when ducked, keeping clear-lane full-width & idempotency intact', () => {
    const s = mountScene();
    expect(s.ashlingDebutBanner.onEarlySpeciesEngaged(1, 'cinder-dart', false, false)).toBe(true);
    s.ashlingDebutBanner.update(ASHLING_DEBUT_FADE_IN_MS);

    // Clear lane (duck = 0): full 428px width, 5 rects, 0 text strips, darkAfterBright === 0
    s.debutBannerBackdropDuck = 0;
    s.hudGfx.clear();
    s.drawAshlingDebutBanner(s.hudGfx);
    expect(s.hudGfx.rects).toHaveLength(5);
    const clearTopBorder = s.hudGfx.rects.find(
      (r) => r.color !== ASHLING_DEBUT_BACKDROP_HEX && Math.abs(r.h - 1.5) < 1e-6,
    );
    expect(clearTopBorder!.w).toBe(428);

    // Ducked lane (duck = 1): strict 2-pass order (all dark rects strictly BEFORE all bright accent rects!)
    const overlapping = makeTestAsher({ id: 711, x: 270, y: 96, radius: 14 });
    s.sim.ashers = [overlapping];
    s.renderInterp.snap(s.sim);
    s.updateAshlingDebutBackdropDuck(160, 1);
    expect(s.debutBannerBackdropDuck).toBeCloseTo(1, 5);

    s.ashlingDebutTitleLabel.width = 132;
    s.ashlingDebutCueLabel.width = 186;
    s.hudGfx.clear();
    s.drawAshlingDebutBanner(s.hudGfx);
    expect(s.hudGfx.strokePathCalls).toBe(0);
    expect(s.hudGfx.nonFiniteArgs).toBe(0);

    let sawBright = false;
    let darkAfterBright = 0;
    for (const r of s.hudGfx.rects) {
      if (r.color === ASHLING_DEBUT_BACKDROP_HEX) {
        if (sawBright) {
          darkAfterBright += 1;
        }
      } else {
        sawBright = true;
      }
    }
    expect(darkAfterBright, 'AshtideScene ducked Debut Banner must have darkAfterBright === 0').toBe(0);

    // Foreground top/bottom accent borders shrink tightly around the measured text strips (NOT hollow 428px cage!)
    const duckedStrips = s.hudGfx.rects.filter(
      (r) => r.color === ASHLING_DEBUT_BACKDROP_HEX && r.h < ASHLING_DEBUT_PLATE_HEIGHT,
    );
    expect(duckedStrips).toHaveLength(2);
    const maxStripRightX = Math.max(...duckedStrips.map((r) => r.x + r.w));

    const duckedBorders = s.hudGfx.rects.filter(
      (r) => r.color !== ASHLING_DEBUT_BACKDROP_HEX && Math.abs(r.h - 1.5) < 1e-6,
    );
    expect(duckedBorders).toHaveLength(2);
    for (const b of duckedBorders) {
      expect(b.w, 'ducked foreground border shrinks strictly below 300px').toBeLessThan(300);
      expect(b.x + b.w, 'ducked foreground border encloses both text strips cleanly').toBeGreaterThanOrEqual(
        maxStripRightX + 4,
      );
    }

    const duckedRightCap = s.hudGfx.rects.find(
      (r) => r.color !== ASHLING_DEBUT_BACKDROP_HEX && r.w === 2 && r.h === ASHLING_DEBUT_PLATE_HEIGHT,
    );
    expect(duckedRightCap).toBeDefined();
    expect(duckedRightCap!.x, 'right cap clears both dark text strips without overlap').toBeGreaterThanOrEqual(
      maxStripRightX + 2,
    );

    // Pure-render idempotency
    const snap = [...s.hudGfx.rects];
    s.hudGfx.clear();
    s.drawAshlingDebutBanner(s.hudGfx);
    expect(s.hudGfx.rects).toEqual(snap);
  });
});
