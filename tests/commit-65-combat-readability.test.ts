import { afterEach, describe, expect, it, vi } from 'vitest';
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
import { DEFAULT_ACCESSIBILITY, DEFAULT_FEEL_CONFIG, type AccessibilitySettings } from '../src/render/config.ts';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
  type DamageNumberItem,
} from '../src/render/damageNumbers.ts';
import {
  TOP_HUD_EMERGENCE_SHADOW_BANDS,
  TOP_HUD_EMERGENCE_SHADOW_COLOR,
} from '../src/render/hordeVisuals.ts';
import { resolveCrispDamageNumberAlpha } from '../src/render/phaserDamageNumbers.ts';

// ---------------------------------------------------------------------------
// Minimal Recording Phaser Scene Harness (Flaw #2 Debut Banner Body-Clip Test)
// ---------------------------------------------------------------------------

interface RecordedPoint {
  readonly x: number;
  readonly y: number;
}

interface RecordedDrawOp {
  readonly kind: 'fillRect' | 'fillTriangle';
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
    private fillColor = 0xffffff;
    private fillAlpha = 1;

    public clear() {
      this.ops.length = 0;
      return this;
    }
    public setDepth(d: number) { this.depth = d; return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public fillStyle(color: number, alpha = 1) {
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle() { return this; }
    public fillRect(x: number, y: number, w: number, h: number) {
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
      this.ops.push({
        kind: 'fillTriangle',
        color: this.fillColor,
        alpha: this.fillAlpha,
        vertices: [{ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }],
      });
      return this;
    }
    public beginPath() { return this; }
    public moveTo() { return this; }
    public lineTo() { return this; }
    public closePath() { return this; }
    public fillPath() { return this; }
    public strokePath() { return this; }
    public fillCircle() { return this; }
    public strokeCircle() { return this; }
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

interface SceneInternals {
  create(): void;
  shutdown(): void;
  sim: SimState;
  accessibility: AccessibilitySettings;
  armoryOpen: boolean;
  worldGfx: InstanceType<typeof MockRecordingGraphics>;
  ashlingDebutBanner: {
    onTideEntered(tide: number, isStress: boolean): boolean;
    update(dtMs: number): void;
  };
  debutBannerBackdropDuck: number;
  asherOverlayClipScratch: { minX: number; maxX: number; minY: number; maxY: number };
  renderInterp: { snap(sim: SimState): void };
  updateAshlingDebutBackdropDuck(rawDtMs: number, renderAlpha: number): void;
  renderWorld(alpha?: number): void;
}

const mountedScenes: SceneInternals[] = [];

function mountScene(): SceneInternals {
  const s = new AshtideScene() as unknown as SceneInternals;
  s.create();
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
  mountedScenes.push(s);
  return s;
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
    id: 401,
    kind: 'ash-mite',
    name: '灰虱',
    archetype: 'crawler',
    x: 270,
    y: 112,
    vx: 0,
    vy: 40,
    radius: 14,
    hp: 30,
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

// ---------------------------------------------------------------------------
// 1. Flaw #2: Decouple bodyClip from overlayClip under smoked-glass duck + +4px rim pad
// ---------------------------------------------------------------------------

describe('[Commit #65 · Flaw #2] Debut Banner smoked-glass ducking renders full enemy hull without y=120 guillotine slice', () => {
  it('relaxes bodyClip to TOP_ENGAGE_Y while keeping overlayClip >= 120 when smoked-glass duck is active, adds +4px rim pad, and keeps duck=0 parity', () => {
    const s = mountScene();
    const enemy = makeAsher({ id: 511, x: 270, y: 112, radius: 14, hp: 30, maxHp: 60 });
    s.sim.ashers = [enemy];
    s.renderInterp.snap(s.sim);

    expect(s.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);
    s.ashlingDebutBanner.update(200);

    // Measure empty-road baseline triangles in [74, 119.5) so road/horizon dust never masks enemy triangles
    s.sim.ashers = [];
    s.debutBannerBackdropDuck = 0;
    s.worldGfx.clear();
    s.renderWorld(1);
    const bgHeadTriCount = s.worldGfx.ops.filter(
      (op) =>
        op.kind === 'fillTriangle' &&
        op.vertices.some((v) => v.x >= 245 && v.x <= 295 && v.y >= TOP_ENGAGE_Y && v.y < 119.5),
    ).length;

    // Place enemy straddling y=120 (hull top y=98)
    s.sim.ashers = [enemy];
    s.renderInterp.snap(s.sim);

    // Negative control: duck === 0 (without updateAshlingDebutBackdropDuck) preserves Test 112.1 y >= 120 body clip
    s.debutBannerBackdropDuck = 0;
    s.worldGfx.clear();
    s.renderWorld(1);
    const unduckedHeadTris = s.worldGfx.ops.filter(
      (op) =>
        op.kind === 'fillTriangle' &&
        op.vertices.some((v) => v.x >= 245 && v.x <= 295 && v.y >= TOP_ENGAGE_Y && v.y < 119.5),
    );
    expect(unduckedHeadTris.length - bgHeadTriCount, 'duck=0 preserves Test 112.1 bodyClip >= 120').toBe(0);

    // Active smoked-glass duck: updateAshlingDebutBackdropDuck raises duck > 0.01 -> hull renders cleanly in [74, 120)
    s.updateAshlingDebutBackdropDuck(120, 1);
    expect(s.debutBannerBackdropDuck, 'smoked-glass duck active for y=112 enemy').toBeGreaterThan(0.01);
    s.worldGfx.clear();
    s.renderWorld(1);

    const duckedHeadTris = s.worldGfx.ops.filter(
      (op) =>
        op.kind === 'fillTriangle' &&
        op.vertices.some((v) => v.x >= 245 && v.x <= 295 && v.y >= TOP_ENGAGE_Y && v.y < 119.5),
    );
    expect(
      duckedHeadTris.length - bgHeadTriCount,
      'smoked-glass duck renders un-sliced enemy hull vertices in [74, 120)',
    ).toBeGreaterThan(0);

    // All enemy triangles remain strictly >= TOP_ENGAGE_Y (74)
    for (const op of duckedHeadTris) {
      for (const v of op.vertices) {
        expect(v.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      }
    }
    // overlayClip remains >= 120 so HP bar still flips below the banner
    expect(s.asherOverlayClipScratch.minY, 'overlayClip stays >= 120').toBeGreaterThanOrEqual(120);

    // +4px non-boss rim pad: y=136 (r=14 -> 136 - 18 = 118 <= 120) triggers duck; y=155 (155 - 18 = 137 > 120) stays 0
    const s2 = mountScene();
    const rimEnemy = makeAsher({ id: 512, x: 270, y: 136, radius: 14 });
    s2.sim.ashers = [rimEnemy];
    s2.renderInterp.snap(s2.sim);
    expect(s2.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);
    s2.ashlingDebutBanner.update(200);
    s2.updateAshlingDebutBackdropDuck(60, 1);
    expect(s2.debutBannerBackdropDuck, '+4px rim pad ducks banner for y=136 r=14 enemy').toBeGreaterThan(0);

    const s3 = mountScene();
    const clearEnemy = makeAsher({ id: 513, x: 270, y: 155, radius: 14 });
    s3.sim.ashers = [clearEnemy];
    s3.renderInterp.snap(s3.sim);
    expect(s3.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);
    s3.ashlingDebutBanner.update(200);
    s3.updateAshlingDebutBackdropDuck(60, 1);
    expect(s3.debutBannerBackdropDuck, 'y=155 r=14 stays clear (audit-r114 Scenario C)').toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Flaw #1A: Non-crit fade curve lift + 0.26 ghost cutoff (preserving crit & audit-r111:896)
// ---------------------------------------------------------------------------

describe('[Commit #65 · Flaw #1A] resolveCrispDamageNumberAlpha lifts mid-tail normal opacity and cuts off <0.26 ghosts', () => {
  it('lifts p=580/680 normal opacity >= 0.35, honors normAt87 in [0.26, 0.32), snaps p=0.89 to 0, and keeps crit unchanged', () => {
    const normalFadeStart = DEFAULT_FEEL_CONFIG.damageNumbers.fadeOutStartRatio;
    const critFadeStart = Math.min(1, normalFadeStart + 0.03);

    // Exact t2-hit.png failing point: ageMs=580 / 680 (p=0.8529)
    const p580 = 580 / 680;
    const raw580 = (1 - p580) / (1 - normalFadeStart);
    const alpha580 = resolveCrispDamageNumberAlpha(raw580, 580, 680, 'normal');
    expect(alpha580, 't2-hit.png p=580/680 lifted >= 0.35 (was 0.285)').toBeGreaterThanOrEqual(0.35);

    // audit-r111:896 hard lock: normal @ 87% strictly in [0.26, 0.32) and < rawAlpha
    const raw87 = (1 - 0.87) / (1 - normalFadeStart);
    const normAt87 = resolveCrispDamageNumberAlpha(raw87, 680 * 0.87, 680, 'normal');
    expect(normAt87).toBeGreaterThanOrEqual(0.26);
    expect(normAt87).toBeLessThan(0.32);
    expect(normAt87).toBeLessThan(raw87);

    // Ghost band eliminated by p=0.89 (cutoff 0.26 snaps muddy 0.16..0.25 ghosts cleanly to 0)
    const raw89 = (1 - 0.89) / (1 - normalFadeStart);
    expect(resolveCrispDamageNumberAlpha(raw89, 680 * 0.89, 680, 'normal'), 'normal snaps to 0 at p=0.89').toBe(0);
    expect(resolveCrispDamageNumberAlpha(raw89, 680 * 0.89, 680, 'armored'), 'armored snaps to 0 at p=0.89').toBe(0);

    // Monotonicity across 0..100% for normal & armored, and crit remains bit-identical
    for (const tier of ['normal', 'armored'] as const) {
      let prev = 1;
      for (let pct = 0; pct <= 100; pct += 1) {
        const p = pct / 100;
        const raw = p <= normalFadeStart ? 1 : Math.max(0, (1 - p) / (1 - normalFadeStart));
        const a = resolveCrispDamageNumberAlpha(raw, 680 * p, 680, tier);
        expect(a).toBeLessThanOrEqual(prev + 1e-12);
        if (p > normalFadeStart && a > 0) {
          expect(a, `${tier} @${pct}% never lingers below 0.26`).toBeGreaterThanOrEqual(0.26);
        }
        prev = a;
      }
    }

    const crit83 = resolveCrispDamageNumberAlpha((1 - 0.83) / (1 - critFadeStart), 720 * 0.83, 720, 'crit');
    const crit87 = resolveCrispDamageNumberAlpha((1 - 0.87) / (1 - critFadeStart), 720 * 0.87, 720, 'crit');
    expect(crit83).toBeGreaterThanOrEqual(0.32);
    expect(crit87).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. Flaw #1B: Zero-GC Spawn-Only Soft Nearby Non-Boss Body Avoidance
// ---------------------------------------------------------------------------

describe('[Commit #65 · Flaw #1B] DamageNumberPool.setNonBossBodyAvoidance steers popups off neighboring non-boss heads/eyes', () => {
  it('shifts spawns away from a trailing neighbor head, stays 0-overlap under 24-body saturation, fails closed on 1e308, and keeps empty list bit-identical', () => {
    const roadBounds = {
      left: ROAD_LEFT,
      right: ROAD_RIGHT,
      top: TOP_ENGAGE_Y,
      bottom: 820,
      orientation: 'vertical' as const,
    };

    // Baseline without avoidance
    const basePool = new DamageNumberPool();
    basePool.setBounds(roadBounds);
    basePool.spawn({
      targetId: 'a',
      x: 270,
      y: 280,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 280,
      entityRadius: 14,
    });
    const baseItem = basePool.getActiveView()[0]!;

    // Bit-identical control with explicit empty avoidance
    const emptyPool = new DamageNumberPool();
    emptyPool.setBounds(roadBounds);
    (emptyPool as unknown as { setNonBossBodyAvoidance(b: readonly number[] | null, c: number): void }).setNonBossBodyAvoidance(
      null,
      0,
    );
    emptyPool.spawn({
      targetId: 'a',
      x: 270,
      y: 280,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 280,
      entityRadius: 14,
    });
    const emptyItem = emptyPool.getActiveView()[0]!;
    expect(emptyItem.x).toBe(baseItem.x);
    expect(emptyItem.y).toBe(baseItem.y);

    // Place a neighboring non-boss B directly at the baseline spawn point (baseItem.x, baseItem.y)
    const avoidPool = new DamageNumberPool();
    avoidPool.setBounds(roadBounds);
    const setAvoid = (
      avoidPool as unknown as { setNonBossBodyAvoidance(b: readonly number[] | null, c: number): void }
    ).setNonBossBodyAvoidance.bind(avoidPool);
    const neighborX = baseItem.x;
    const neighborY = baseItem.y;
    const neighborR = 16;
    setAvoid([neighborX, neighborY, neighborR], 1);
    avoidPool.spawn({
      targetId: 'a',
      x: 270,
      y: 280,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 280,
      entityRadius: 14,
    });
    const avoided: DamageNumberItem = avoidPool.getActiveView()[0]!;
    const overlapsNeighbor =
      Math.abs(avoided.x - neighborX) < avoided.boxWidth * 0.5 + neighborR &&
      Math.abs(avoided.y - neighborY) < avoided.boxHeight * 0.5 + neighborR;
    expect(overlapsNeighbor, 'popup steers cleanly off neighboring non-boss head box').toBe(false);
    expect(countDamageNumberOverlaps(avoidPool.getActiveView())).toBe(0);

    // Saturation stress: 24 packed bodies + 20 simultaneous popups -> 0 popup overlaps & finite coords
    const denseBodies: number[] = [];
    for (let i = 0; i < 24; i += 1) {
      const col = i % 6;
      const row = Math.floor(i / 6);
      denseBodies.push(110 + col * 62, 160 + row * 56, 15);
    }
    const satPool = new DamageNumberPool();
    satPool.setBounds(roadBounds);
    (satPool as unknown as { setNonBossBodyAvoidance(b: readonly number[] | null, c: number): void }).setNonBossBodyAvoidance(
      denseBodies,
      24,
    );
    for (let i = 0; i < 20; i += 1) {
      satPool.spawn({
        targetId: `e${i}`,
        x: 120 + (i % 5) * 68,
        y: 180 + Math.floor(i / 5) * 48,
        damage: 26,
        isCrit: false,
        armorMitigated: false,
        entityX: 120 + (i % 5) * 68,
        entityY: 180 + Math.floor(i / 5) * 48,
        entityRadius: 14,
      });
    }
    expect(countDamageNumberOverlaps(satPool.getActiveView()), '0 popup overlaps under 24-body saturation').toBe(0);
    for (const item of satPool.getActiveView()) {
      expect(Number.isFinite(item.x) && Number.isFinite(item.y)).toBe(true);
    }

    // Extreme 1e308, NaN, negative-radius, and clear() fail-closed
    setAvoid([1e308, -1e308, 1e308, Number.NaN, 200, 14, 240, 220, -10, 240, 220, 0], 4);
    const internals = avoidPool as unknown as { nonBossSoftAvoidCount: number };
    expect(internals.nonBossSoftAvoidCount, 'invalid body avoidance entries fail closed').toBe(0);
    setAvoid([240, 220, 14], 1);
    expect(internals.nonBossSoftAvoidCount).toBe(1);
    avoidPool.clear();
    expect(internals.nonBossSoftAvoidCount, 'pool.clear() resets nonBossSoftAvoidCount').toBe(0);
  });

  it('enforces R1 #2-#5 invariants: packedCount>0 placedBelowEntity, ring locality <=130px under 24-body saturation, Boss silhouette hard drift precedence, and corridor resolvedDirX', () => {
    const roadBounds = { left: 50, right: 490, top: 120, bottom: 760, orientation: 'vertical' as const };

    // (A) R1 #2: packedCount > 0 fast-path recomputes placedBelowEntity from shifted (chosenX, chosenY)
    const belowPool = new DamageNumberPool();
    belowPool.setBounds(roadBounds);
    // Spawn an unrelated popup far away so packedCount > 0
    belowPool.spawn({
      targetId: 'far',
      x: 110,
      y: 650,
      damage: 12,
      isCrit: false,
      armorMitigated: false,
    });
    // Target A near top edge (y=90, r=14): initial below-feet placement is clamped near y=131 (below A),
    // place a neighbor right at that initial point so tryFindSoftBodyClearPocket shifts horizontally to shoulder
    belowPool.setNonBossBodyAvoidance([270, 131, 14, 270, 140, 14], 2);
    belowPool.spawn({
      targetId: 'topA',
      x: 270,
      y: 90,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 90,
      entityRadius: 14,
    });
    const topItem = belowPool.getActiveView().find((it) => it.damage === 26)!;
    expect(topItem).toBeDefined();
    // After 250ms, item either shifted off the column directly below A (able to rise freely) or stayed clamped below A without rising through y=90+14=104
    belowPool.update(250);
    const afterTop = belowPool.getActiveView().find((it) => it.damage === 26)!;
    const overlapsOwnA =
      Math.abs(afterTop.x - 270) < afterTop.boxWidth * 0.5 + 14 &&
      Math.abs(afterTop.y - 90) < afterTop.boxHeight * 0.5 + 14;
    expect(overlapsOwnA, 'packedCount>0 shifted popup never rises through own hull').toBe(false);

    // (B) R1 #3: ring search locality cap keeps popups tightly attributed even when 24 bodies carpet the horde
    const locPool = new DamageNumberPool();
    locPool.setBounds(roadBounds);
    const carpet: number[] = [];
    for (let i = 0; i < 24; i += 1) {
      const col = i % 6;
      const row = Math.floor(i / 6);
      carpet.push(130 + col * 54, 170 + row * 48, 16);
    }
    locPool.setNonBossBodyAvoidance(carpet, 24);
    // Occupy initial spot so the second hit enters ring search
    locPool.spawn({
      targetId: 'center1',
      x: 270,
      y: 230,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 230,
      entityRadius: 14,
    });
    locPool.spawn({
      targetId: 'center2',
      x: 270,
      y: 230,
      damage: 34,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 230,
      entityRadius: 14,
    });
    const ringItem = locPool.getActiveView().find((it) => it.damage === 34)!;
    const distFromTarget = Math.hypot(ringItem.x - 270, ringItem.y - 230);
    expect(distFromTarget, 'ring soft-avoidance stays local (<= 130px from hit target)').toBeLessThanOrEqual(130);
    expect(countDamageNumberOverlaps(locPool.getActiveView())).toBe(0);

    // (C) R1 #4: Boss silhouette hard drift alignment always overrides soft non-boss body avoidance
    const bossPool = new DamageNumberPool();
    bossPool.setBounds({ left: 50, right: 490, top: 80, bottom: 760, orientation: 'vertical' });
    // Boss silhouette covers x in [210, 330], y in [180, 320]
    bossPool.setBossSilhouetteExclusion(270, 250, 60);
    // Non-boss neighbor on the left flank at (172, 162, r=14)
    bossPool.setNonBossBodyAvoidance([172, 162, 14], 1);
    bossPool.spawn({
      targetId: 'flank',
      x: 185,
      y: 210,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 185,
      entityY: 210,
      entityRadius: 12,
    });
    bossPool.update(60);
    const flankItem = bossPool.getActiveView()[0]!;
    const entersBoss =
      flankItem.x + flankItem.boxWidth * 0.5 > 210 &&
      flankItem.x - flankItem.boxWidth * 0.5 < 330 &&
      flankItem.y + flankItem.boxHeight * 0.5 > 180 &&
      flankItem.y - flankItem.boxHeight * 0.5 < 320;
    expect(entersBoss, 'soft avoidance never flips lateral drift back into Boss silhouette').toBe(false);

    // (D) R1 #5: avoidCorridor && !avoidBossSilhouette updates resolvedDirX away from corridor after soft shift
    const corrPool = new DamageNumberPool();
    corrPool.setBounds({ left: 50, right: 490, top: 80, bottom: 760, orientation: 'vertical' });
    corrPool.setCorridorExclusion(220, 320, 260);
    // Target below corridor bottom edge; place neighbors on initial spot and left/right flanks
    // so probe 4 shifts chosenY upward beside corridor left flank (chosenY - halfH < 260)
    corrPool.setNonBossBodyAvoidance([200, 272, 14, 240, 272, 14, 160, 272, 14], 3);
    corrPool.spawn({
      targetId: 'corrTarget',
      x: 200,
      y: 280,
      damage: 28,
      isCrit: false,
      armorMitigated: false,
      entityX: 200,
      entityY: 280,
      entityRadius: 12,
    });
    const corrItem = corrPool.getActiveView()[0]!;
    const entersCorridor =
      corrItem.x + corrItem.boxWidth * 0.5 > 220 &&
      corrItem.x - corrItem.boxWidth * 0.5 < 320 &&
      corrItem.y - corrItem.boxHeight * 0.5 < 260;
    expect(entersCorridor, 'soft shift near active corridor never intrudes into corridor').toBe(false);
    if (corrItem.y - corrItem.boxHeight * 0.5 < 260 && corrItem.x < 220) {
      const comboState = (
        corrPool as unknown as { targetComboMap: Map<string, { dirX: 1 | -1 }> }
      ).targetComboMap.get('corrTarget');
      expect(comboState?.dirX, 'resolvedDirX updated to point left away from corridor').toBe(-1);
    }
    expect(countDamageNumberOverlaps(corrPool.getActiveView())).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Flaw #3: TOP_HUD_EMERGENCE_SHADOW_BANDS seam coverage across y = 74
// ---------------------------------------------------------------------------

describe('[Commit #65 · Flaw #3] TOP_HUD_EMERGENCE_SHADOW_BANDS smoothly veils the y=74 clip seam', () => {
  it('covers y=74 with alpha >= 0.40 and [70..74) with >= 0.65 while preserving [66..80], frozen, 0x090c11 & monotonic decay', () => {
    expect(Object.isFrozen(TOP_HUD_EMERGENCE_SHADOW_BANDS)).toBe(true);
    expect(TOP_HUD_EMERGENCE_SHADOW_BANDS.length).toBe(4);
    expect(TOP_HUD_EMERGENCE_SHADOW_BANDS[0]!.y).toBe(66);
    const last = TOP_HUD_EMERGENCE_SHADOW_BANDS[TOP_HUD_EMERGENCE_SHADOW_BANDS.length - 1]!;
    expect(last.y + last.height).toBe(80);

    let prevAlpha = 1;
    let coveredY70 = 0;
    let coveredY74 = 0;
    for (let i = 0; i < TOP_HUD_EMERGENCE_SHADOW_BANDS.length; i += 1) {
      const b = TOP_HUD_EMERGENCE_SHADOW_BANDS[i]!;
      expect(Object.isFrozen(b)).toBe(true);
      expect(b.colorHex).toBe(TOP_HUD_EMERGENCE_SHADOW_COLOR);
      expect(b.alpha).toBeGreaterThan(0);
      expect(b.alpha).toBeLessThan(prevAlpha);
      if (i > 0) {
        const prev = TOP_HUD_EMERGENCE_SHADOW_BANDS[i - 1]!;
        expect(b.y).toBe(prev.y + prev.height);
      }
      if (70 >= b.y && 70 < b.y + b.height) coveredY70 = b.alpha;
      if (74 >= b.y && 74 < b.y + b.height) coveredY74 = b.alpha;
      prevAlpha = b.alpha;
    }

    expect(coveredY70, 'band over y=70..74 alpha >= 0.65').toBeGreaterThanOrEqual(0.65);
    expect(coveredY74, 'band over y=74 clip seam alpha >= 0.40').toBeGreaterThanOrEqual(0.4);
  });
});
