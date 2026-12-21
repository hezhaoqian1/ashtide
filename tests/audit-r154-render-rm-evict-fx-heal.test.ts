import { describe, expect, it } from 'vitest';
import type Phaser from 'phaser';
import {
  BOSS_DEATH_POOL_BLAST_CAPACITY,
  BOSS_DEATH_POOL_RING_CAPACITY,
  BOSS_DEATH_POOL_SCRAP_CAPACITY,
  BOSS_DEATH_POOL_SMOKE_CAPACITY,
  BossDeathFxController,
  ScrapDebrisPool,
  type BossDeathRoadBounds,
} from '../src/render/bossDeathFx.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';
import {
  OVERHEAT_RECOVERY_DURATION_MS,
  OverheatRecoveryFxController,
  type MutableOverheatRecoverySnapshot,
  type OverheatRecoveryClipBounds,
  type OverheatRecoveryGraphicsLike,
} from '../src/render/overheatRecoveryFx.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
import {
  DEFAULT_REDLINE_MAX_RATIO,
  DEFAULT_REDLINE_MIN_RATIO,
  REDLINE_ENTER_FLASH_MS,
  THROTTLE_SWITCH_FLASH_MS,
  createThrottleRedlineScratch,
  resolveThrottleRedlineState,
  type ThrottleRedlineInput,
} from '../src/render/throttleRedline.ts';

// ---------------------------------------------------------------------------
// Shared Minimal Zero-Any Helpers
// ---------------------------------------------------------------------------

const ROAD_BOUNDS: BossDeathRoadBounds = Object.freeze({
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
});

const RECOVERY_CLIP: OverheatRecoveryClipBounds = Object.freeze({
  minX: 48,
  maxX: 492,
  minY: 74,
  maxY: 940,
});

function makeRedlineInput(overrides: Partial<ThrottleRedlineInput> = {}): ThrottleRedlineInput {
  return {
    heatRatio: 0.8,
    overheated: false,
    visualTimeMs: 143,
    throttleTier: 3,
    redlineMinRatio: DEFAULT_REDLINE_MIN_RATIO,
    redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
    switchFlashElapsedMs: 0,
    redlineEnterElapsedMs: 0,
    shakeEnabled: true,
    shakeIntensity: 1,
    ...overrides,
  };
}

function createFakeDamageNumberScene() {
  const makeGraphics = () => {
    const g = {
      setDepth: () => g,
      setScrollFactor: () => g,
      clear: () => g,
      fillStyle: () => g,
      lineStyle: () => g,
      fillRect: () => g,
      fillTriangle: () => g,
      beginPath: () => g,
      moveTo: () => g,
      lineTo: () => g,
      closePath: () => g,
      fillPath: () => g,
      destroy: () => {},
    };
    return g;
  };

  const makeText = (x: number, y: number, text: string, style: Record<string, unknown> = {}) => {
    const obj = {
      x,
      y,
      text,
      visible: true,
      alpha: 1,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      style: {
        color: typeof style.color === 'string' ? style.color : '#f8fafc',
        fontSize: typeof style.fontSize === 'string' ? style.fontSize : '26px',
        stroke: typeof style.stroke === 'string' ? style.stroke : '#090b0f',
        strokeThickness: typeof style.strokeThickness === 'number' ? style.strokeThickness : 4,
        resolution: typeof style.resolution === 'number' ? style.resolution : 2,
        setColor: (c: string) => {
          obj.style.color = c;
          return obj.style;
        },
        setFontSize: (s: string | number) => {
          obj.style.fontSize = typeof s === 'number' ? `${s}px` : s;
          return obj.style;
        },
        setStroke: (c: string, t: number) => {
          obj.style.stroke = c;
          obj.style.strokeThickness = t;
          return obj.style;
        },
      },
      frame: { source: { resolution: 2 } },
      setOrigin: () => obj,
      setDepth: () => obj,
      setScrollFactor: () => obj,
      setVisible: (v: boolean) => {
        obj.visible = v;
        return obj;
      },
      setPosition: (nx: number, ny: number) => {
        obj.x = nx;
        obj.y = ny;
        return obj;
      },
      setScale: (s: number) => {
        obj.scaleX = s;
        obj.scaleY = s;
        return obj;
      },
      setRotation: (r: number) => {
        obj.rotation = r;
        return obj;
      },
      setAlpha: (a: number) => {
        obj.alpha = a;
        return obj;
      },
      setText: (t: string) => {
        obj.text = t;
        return obj;
      },
      setColor: (c: string) => {
        obj.style.color = c;
        return obj;
      },
      setFontSize: (s: string | number) => {
        obj.style.fontSize = typeof s === 'number' ? `${s}px` : s;
        return obj;
      },
      setStroke: (c: string, t: number) => {
        obj.style.stroke = c;
        obj.style.strokeThickness = t;
        return obj;
      },
      setStyle: (next: Record<string, unknown>) => {
        if (typeof next.color === 'string') obj.style.color = next.color;
        if (typeof next.fontSize === 'string') obj.style.fontSize = next.fontSize;
        if (typeof next.stroke === 'string') obj.style.stroke = next.stroke;
        if (typeof next.strokeThickness === 'number') {
          obj.style.strokeThickness = next.strokeThickness;
        }
        return obj;
      },
      setResolution: (res: number) => {
        obj.style.resolution = res;
        obj.frame.source.resolution = res;
        return obj;
      },
      getTextMetrics: () => ({ ascent: 16, descent: 4, fontSize: 20 }),
      destroy: () => {},
    };
    return obj;
  };

  const scene = {
    time: { now: 1000 },
    game: { renderer: { gl: null } },
    textures: { exists: () => false, addCanvas: () => null, remove: () => {} },
    add: {
      graphics: () => makeGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        makeText(x, y, text, style),
    },
  };

  return scene as unknown as Phaser.Scene;
}

function makeDamageItem(
  id: number,
  tier: 'normal' | 'crit' | 'armored',
  ageMs: number,
  text = `${10 + id}`,
): DamageNumberItem {
  return {
    id,
    text,
    damage: 10 + id,
    x: 200 + (id % 5) * 20,
    y: 340 + (id % 4) * 18,
    tier,
    fontSizePx: tier === 'crit' ? 32 : tier === 'armored' ? 22 : 26,
    color: tier === 'crit' ? '#fde047' : tier === 'armored' ? '#cbd5e1' : '#f8fafc',
    strokeColor: '#090b0f',
    scale: 1,
    alpha: 1,
    ageMs,
    lifetimeMs: 600,
    targetId: `target-${id}`,
    originX: 200,
    originY: 340,
    comboIndex: 0,
    boxWidth: 44,
    boxHeight: 28,
    tiltRad: 0,
    slashAlpha: 0,
  };
}

class SpyRecoveryGfx implements OverheatRecoveryGraphicsLike {
  public drawCalls = 0;

  public fillStyle(): this {
    this.drawCalls += 1;
    return this;
  }

  public fillTriangle(): this {
    this.drawCalls += 1;
    return this;
  }

  public beginPath(): this {
    return this;
  }

  public moveTo(): this {
    return this;
  }

  public lineTo(): this {
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.drawCalls += 1;
    return this;
  }
}

interface DamageRendererInternals {
  mainTexts: Array<{
    boundItemId: number | null;
    pendingTier: 0 | 1 | 2;
    lastAgeMs: number;
  }>;
  mainSlotById: Map<number, number>;
}

interface OverheatInternals {
  slot: {
    active: boolean;
    elapsedMs: number;
  };
}

interface TimedSlotInternals {
  elapsedMs: number;
  lifeMs: number;
  alpha: number;
}

interface MetaInternals {
  active: boolean;
}

interface ScrapPoolInternals {
  slots: TimedSlotInternals[];
  meta: MetaInternals[];
  activeCount: number;
}

interface BossDeathInternals {
  sequenceRunning: boolean;
  sequenceElapsedMs: number;
  activeStageCount: number;
  schedule: Array<{ emittedEvent: boolean; spawnedVisuals: boolean }>;
  blastSlots: TimedSlotInternals[];
  blastMeta: MetaInternals[];
  ringSlots: TimedSlotInternals[];
  ringMeta: MetaInternals[];
  smokeSlots: TimedSlotInternals[];
  smokeMeta: MetaInternals[];
  scrapPool: ScrapPoolInternals;
  acquireBlastIndex(): number;
  acquireRingIndex(): number;
  acquireSmokeIndex(): number;
  rebuildVisualViews(): void;
}

function makeTestPrng(seed: number): Parameters<ScrapDebrisPool['launchBurst']>[4] {
  let state = (seed >>> 0) || 0x9e3779b9;
  const nextUint32 = (): number => {
    let x = state;
    x ^= (x << 13) >>> 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    state = x >>> 0;
    return state;
  };
  const next = (): number => nextUint32() / 4294967296;
  return {
    nextUint32,
    next,
    range: (min: number, max: number) => min + (max - min) * next(),
    int: (min: number, max: number) => {
      const span = max - min + 1;
      return span <= 1 ? min : min + (nextUint32() % span);
    },
  } as unknown as Parameters<ScrapDebrisPool['launchBurst']>[4];
}

// ---------------------------------------------------------------------------
// 1. R154-2 [P1]: throttleRedline reducedMotion transient flash suppression
// ---------------------------------------------------------------------------

describe('[R154-2 · P1] throttleRedline suppresses transient switchFlashAlpha & redlineEnterFlashAlpha under reducedMotion=true', () => {
  it('forces switchFlashAlpha === 0 and redlineEnterFlashAlpha === 0 under reducedMotion=true while preserving steady cues and core-r178 base alphas', () => {
    const scratch = createThrottleRedlineScratch();
    const switchSamples = [0, 16, 45, 90, THROTTLE_SWITCH_FLASH_MS - 1];
    const enterSamples = [0, 16, 60, 140, REDLINE_ENTER_FLASH_MS - 1];

    for (const fi of [0.25, 0.5, 1.0]) {
      for (let i = 0; i < switchSamples.length; i += 1) {
        const swMs = switchSamples[i]!;
        const enMs = enterSamples[i]!;
        const st = resolveThrottleRedlineState(
          makeRedlineInput({
            switchFlashElapsedMs: swMs,
            redlineEnterElapsedMs: enMs,
            visualTimeMs: i % 2 === 0 ? 143 : 429,
          }),
          { flashEnabled: true, flashIntensity: fi, reducedMotion: true },
          scratch,
        );
        expect(st).toBe(scratch);
        expect(
          st.switchFlashAlpha,
          `RM=true fi=${fi} swMs=${swMs}: switchFlashAlpha must be 0`,
        ).toBe(0);
        expect(
          st.redlineEnterFlashAlpha,
          `RM=true fi=${fi} enMs=${enMs}: redlineEnterFlashAlpha must be 0`,
        ).toBe(0);
        // Steady rim/ring cues and frozen ring scale remain 100% preserved
        expect(st.switchSteadyRimAlpha).toBeCloseTo(0.85, 6);
        expect(st.redlineEnterSteadyRingAlpha).toBeCloseTo(0.78, 6);
        expect(st.redlineEnterRingScale).toBe(1.0);
        // Steady base redlineGlowAlpha & overdriveShimmerAlpha remain preserved (core-r178 contract)
        expect(st.redlineGlowAlpha).toBeCloseTo(0.18 * fi, 6);
        expect(st.overdriveShimmerAlpha).toBeCloseTo(0.1 * fi, 6);
      }
    }
  });

  it('negative control: reducedMotion=false still emits transient switchFlashAlpha and redlineEnterFlashAlpha', () => {
    const st = resolveThrottleRedlineState(
      makeRedlineInput({ switchFlashElapsedMs: 0, redlineEnterElapsedMs: 0 }),
      { flashEnabled: true, flashIntensity: 1, reducedMotion: false },
    );
    expect(st.switchFlashAlpha).toBeCloseTo(0.65, 6);
    expect(st.redlineEnterFlashAlpha).toBeCloseTo(0.85, 6);
    expect(st.switchSteadyRimAlpha).toBeCloseTo(0.85, 6);
    expect(st.redlineEnterSteadyRingAlpha).toBeCloseTo(0.78, 6);
  });
});

// ---------------------------------------------------------------------------
// 2. R154-5 [P2]: PhaserDamageNumberRenderer poisoned lastAgeMs eviction
// ---------------------------------------------------------------------------

describe('[R154-5 · P2] PhaserDamageNumberRenderer.acquireMainSlot evicts poisoned lastAgeMs slots ahead of healthy live numbers', () => {
  const poisonedAges = [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -0.01,
    -16,
    -500,
  ] as const;

  it('evicts poisoned armored slot at index > 0 ahead of healthy fresh and older armored slots when normal arrives on full pool', () => {
    for (const badAge of poisonedAges) {
      const renderer = new PhaserDamageNumberRenderer(createFakeDamageNumberScene(), 3, 2, 1);
      const internals = renderer as unknown as DamageRendererInternals;

      // Frame 1: saturate capacity=3 with 3 healthy armored items
      const a0 = makeDamageItem(1, 'armored', 16, '11');
      const a1 = makeDamageItem(2, 'armored', 240, '12');
      const a2 = makeDamageItem(3, 'armored', 50, '13');
      renderer.render([a0, a1, a2], [], 1, 16);

      // Poison slot at index 2 (item id=3)
      const poisonedIdx = internals.mainSlotById.get(3)!;
      expect(poisonedIdx).toBe(2);
      internals.mainTexts[poisonedIdx]!.lastAgeMs = badAge;

      // Frame 2: surviving 3 armored items + incoming higher-priority normal item (id=100)
      const incoming = makeDamageItem(100, 'normal', 0, '42');
      renderer.render(
        [
          makeDamageItem(1, 'armored', 32, '11'),
          makeDamageItem(2, 'armored', 256, '12'),
          makeDamageItem(3, 'armored', 66, '13'),
          incoming,
        ],
        [],
        1,
        16,
      );

      expect(
        internals.mainSlotById.has(100),
        `badAge=${String(badAge)}: incoming normal must acquire slot`,
      ).toBe(true);
      expect(
        internals.mainSlotById.has(3),
        `badAge=${String(badAge)}: poisoned armored slot (id=3) must be evicted first`,
      ).toBe(false);
      expect(
        internals.mainSlotById.has(1),
        `badAge=${String(badAge)}: healthy fresh armored slot (id=1) must survive`,
      ).toBe(true);
      expect(
        internals.mainSlotById.has(2),
        `badAge=${String(badAge)}: healthy older armored slot (id=2) must survive`,
      ).toBe(true);
      renderer.destroy();
    }
  });

  it('evicts poisoned normal slot at index > 0 ahead of healthy fresh and older normal slots when crit arrives on full pool', () => {
    for (const badAge of poisonedAges) {
      const renderer = new PhaserDamageNumberRenderer(createFakeDamageNumberScene(), 3, 2, 1);
      const internals = renderer as unknown as DamageRendererInternals;

      // Frame 1: saturate capacity=3 with 3 healthy normal items
      renderer.render(
        [
          makeDamageItem(11, 'normal', 16, '21'),
          makeDamageItem(12, 'normal', 350, '22'),
          makeDamageItem(13, 'normal', 40, '23'),
        ],
        [],
        1,
        16,
      );

      // Poison slot at index 2 (item id=13)
      const poisonedIdx = internals.mainSlotById.get(13)!;
      expect(poisonedIdx).toBe(2);
      internals.mainTexts[poisonedIdx]!.lastAgeMs = badAge;

      // Frame 2: surviving 3 normal items + incoming crit item (id=200)
      renderer.render(
        [
          makeDamageItem(11, 'normal', 32, '21'),
          makeDamageItem(12, 'normal', 366, '22'),
          makeDamageItem(13, 'normal', 56, '23'),
          makeDamageItem(200, 'crit', 0, '99'),
        ],
        [],
        1,
        16,
      );

      expect(
        internals.mainSlotById.has(200),
        `badAge=${String(badAge)}: incoming crit must acquire slot`,
      ).toBe(true);
      expect(
        internals.mainSlotById.has(13),
        `badAge=${String(badAge)}: poisoned normal slot (id=13) must be evicted first`,
      ).toBe(false);
      expect(
        internals.mainSlotById.has(11),
        `badAge=${String(badAge)}: healthy fresh normal slot (id=11) must survive`,
      ).toBe(true);
      expect(
        internals.mainSlotById.has(12),
        `badAge=${String(badAge)}: healthy older normal slot (id=12) must survive`,
      ).toBe(true);
      renderer.destroy();
    }
  });

  it('negative control: when all slots have valid finite non-negative ages (including 0 / -0), evicts oldest healthy slot', () => {
    const renderer = new PhaserDamageNumberRenderer(createFakeDamageNumberScene(), 3, 2, 1);
    const internals = renderer as unknown as DamageRendererInternals;

    renderer.render(
      [
        makeDamageItem(21, 'normal', 0, '31'),
        makeDamageItem(22, 'normal', 380, '32'),
        makeDamageItem(23, 'normal', 16, '33'),
      ],
      [],
      1,
      16,
    );
    // Explicitly test -0 as valid fresh age 0ms
    internals.mainTexts[internals.mainSlotById.get(21)!]!.lastAgeMs = -0;

    renderer.render(
      [
        makeDamageItem(21, 'normal', 16, '31'),
        makeDamageItem(22, 'normal', 396, '32'),
        makeDamageItem(23, 'normal', 32, '33'),
        makeDamageItem(300, 'crit', 0, '120'),
      ],
      [],
      1,
      16,
    );

    expect(internals.mainSlotById.has(300)).toBe(true);
    expect(internals.mainSlotById.has(22)).toBe(false);
    expect(internals.mainSlotById.has(21)).toBe(true);
    expect(internals.mainSlotById.has(23)).toBe(true);
    renderer.destroy();
  });
});

// ---------------------------------------------------------------------------
// 3. R154-3 (render part) [P2]: OverheatRecoveryFxController live-slot guard
// ---------------------------------------------------------------------------

describe('[R154-3 render · P2] OverheatRecoveryFxController guards poisoned & expired slot.elapsedMs in isActive, getSnapshot, render, and update(0)', () => {
  const deadElapsedValues = [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -1,
    -500,
    OVERHEAT_RECOVERY_DURATION_MS,
    OVERHEAT_RECOVERY_DURATION_MS + 1,
    1e9,
  ] as const;

  it('returns isActive()===false, getSnapshot()===null, 0 render draws, and deactivates on update(0) for poisoned and >= duration elapsedMs', () => {
    const outScratch: MutableOverheatRecoverySnapshot = {
      x: 0,
      y: 0,
      angle: 0,
      barrelLength: 0,
      recoilTier: 'medium',
      bright: false,
      elapsedMs: 0,
      durationMs: 0,
      progress: 0,
    };

    for (const badElapsed of deadElapsedValues) {
      const ctrl = new OverheatRecoveryFxController();
      expect(
        ctrl.trigger({ x: 270, y: 860, angle: -Math.PI * 0.5, barrelLength: 34, recoilTier: 'medium' }),
      ).toBe(true);

      const internals = ctrl as unknown as OverheatInternals;
      internals.slot.elapsedMs = badElapsed;

      // Before update(): isActive() and getSnapshot() must both fail closed
      expect(ctrl.isActive(), `pre-update isActive for elapsedMs=${String(badElapsed)}`).toBe(false);
      expect(ctrl.getSnapshot(), `pre-update getSnapshot for elapsedMs=${String(badElapsed)}`).toBeNull();
      expect(
        ctrl.getSnapshot(outScratch),
        `pre-update getSnapshot(out) for elapsedMs=${String(badElapsed)}`,
      ).toBeNull();

      const spy = new SpyRecoveryGfx();
      ctrl.render(spy, RECOVERY_CLIP, DEFAULT_ACCESSIBILITY);
      expect(spy.drawCalls, `pre-update render draws for elapsedMs=${String(badElapsed)}`).toBe(0);

      // update(0) must deactivate BEFORE early return on dt <= 0
      ctrl.update(0);
      expect(internals.slot.active, `post-update(0) slot.active for ${String(badElapsed)}`).toBe(false);
      expect(internals.slot.elapsedMs, `post-update(0) slot.elapsedMs for ${String(badElapsed)}`).toBe(0);
      expect(ctrl.isActive()).toBe(false);
      expect(ctrl.getSnapshot()).toBeNull();
    }
  });

  it('preserves healthy active lifecycle across [0, OVERHEAT_RECOVERY_DURATION_MS) and zero-GC snapshot reuse', () => {
    const ctrl = new OverheatRecoveryFxController();
    const outScratch: MutableOverheatRecoverySnapshot = {
      x: 0,
      y: 0,
      angle: 0,
      barrelLength: 0,
      recoilTier: 'medium',
      bright: false,
      elapsedMs: 0,
      durationMs: 0,
      progress: 0,
    };

    expect(ctrl.trigger({ x: 270, y: 860, angle: -Math.PI * 0.5 })).toBe(true);
    expect(ctrl.isActive()).toBe(true);
    ctrl.update(0);
    expect(ctrl.isActive()).toBe(true);

    ctrl.update(OVERHEAT_RECOVERY_DURATION_MS - 1);
    expect(ctrl.isActive()).toBe(true);
    const snap = ctrl.getSnapshot(outScratch);
    expect(snap).toBe(outScratch);
    expect(snap?.elapsedMs).toBe(OVERHEAT_RECOVERY_DURATION_MS - 1);

    ctrl.update(1);
    expect(ctrl.isActive()).toBe(false);
    expect(ctrl.getSnapshot(outScratch)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 4. R154-4 [P2]: BossDeathFxController & ScrapDebrisPool hardening
// ---------------------------------------------------------------------------

describe('[R154-4 · P2] BossDeathFxController & ScrapDebrisPool reclaim poisoned slots, evict oldest live ratio, guard sequenceElapsedMs & activeCount', () => {
  it('acquireBlastIndex/acquireRingIndex/acquireSmokeIndex reclaim poisoned/expired slots first and evict highest elapsedMs/lifeMs when all blast/ring slots are live', () => {
    const fx = new BossDeathFxController();
    const internals = fx as unknown as BossDeathInternals;

    // 1. Fill all blast slots with live healthy timers where index 4 has highest elapsed/life ratio (0.92)
    for (let i = 0; i < BOSS_DEATH_POOL_BLAST_CAPACITY; i += 1) {
      internals.blastMeta[i]!.active = true;
      internals.blastSlots[i]!.lifeMs = 500;
      internals.blastSlots[i]!.elapsedMs = i === 4 ? 460 : 20 + i * 15;
    }
    expect(internals.acquireBlastIndex()).toBe(4);

    // Poison/expire index 7 -> must be reclaimed ahead of healthy index 4 (0.92) and index 0
    for (const [badElapsed, badLife] of [
      [Number.NaN, 500],
      [Number.POSITIVE_INFINITY, 500],
      [-5, 500],
      [500, 500],
      [100, 0],
      [100, Number.NaN],
    ] as const) {
      internals.blastSlots[7]!.elapsedMs = badElapsed;
      internals.blastSlots[7]!.lifeMs = badLife;
      expect(
        internals.acquireBlastIndex(),
        `blast poisoned (${String(badElapsed)}, ${String(badLife)}) reclaimed first`,
      ).toBe(7);
    }

    // 2. Fill all ring slots with live healthy timers where index 6 has highest elapsed/life ratio (0.95)
    for (let i = 0; i < BOSS_DEATH_POOL_RING_CAPACITY; i += 1) {
      internals.ringMeta[i]!.active = true;
      internals.ringSlots[i]!.lifeMs = 400;
      internals.ringSlots[i]!.elapsedMs = i === 6 ? 380 : 10 + i * 12;
    }
    expect(internals.acquireRingIndex()).toBe(6);

    internals.ringSlots[8]!.elapsedMs = Number.NaN;
    expect(internals.acquireRingIndex()).toBe(8);
    internals.ringSlots[8]!.elapsedMs = 400;
    expect(internals.acquireRingIndex()).toBe(8);

    // 3. Fill all smoke slots with live healthy timers -> returns -1 when all live, reclaims index 19 when poisoned/expired
    for (let i = 0; i < BOSS_DEATH_POOL_SMOKE_CAPACITY; i += 1) {
      internals.smokeMeta[i]!.active = true;
      internals.smokeSlots[i]!.lifeMs = 1100;
      internals.smokeSlots[i]!.elapsedMs = 100 + i * 10;
    }
    expect(internals.acquireSmokeIndex()).toBe(-1);

    for (const [badElapsed, badLife] of [
      [Number.NaN, 1100],
      [-10, 1100],
      [1100, 1100],
      [50, 0],
    ] as const) {
      internals.smokeSlots[19]!.elapsedMs = badElapsed;
      internals.smokeSlots[19]!.lifeMs = badLife;
      expect(
        internals.acquireSmokeIndex(),
        `smoke poisoned (${String(badElapsed)}, ${String(badLife)}) reclaimed`,
      ).toBe(19);
    }
  });

  it('filters poisoned/expired blast/ring/smoke/scrap slots in getters, rebuildVisualViews, and isActive before update() with zero-GC view reuse', () => {
    const fx = new BossDeathFxController();
    const internals = fx as unknown as BossDeathInternals;
    fx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 0x1544);

    const blastsRef = fx.getActiveExplosionsView();
    const ringsRef = fx.getActiveRingsView();
    const smokeRef = fx.getActiveSmokeView();
    const scrapRef = fx.getActiveScrapView();

    const blastsBefore = blastsRef.length;
    const ringsBefore = ringsRef.length;
    const smokeBefore = smokeRef.length;
    const scrapBefore = scrapRef.length;
    expect(blastsBefore).toBeGreaterThan(0);
    expect(ringsBefore).toBeGreaterThan(0);
    expect(smokeBefore).toBeGreaterThan(0);
    expect(scrapBefore).toBeGreaterThan(0);

    // Poison index 0 of every sub-pool directly AFTER triggerBossDeath (without calling update)
    internals.blastSlots[0]!.elapsedMs = Number.NaN;
    internals.ringSlots[0]!.elapsedMs = internals.ringSlots[0]!.lifeMs;
    internals.smokeSlots[0]!.elapsedMs = -10;
    internals.scrapPool.slots[0]!.lifeMs = 0;

    expect(fx.getActiveExplosionsView()).toBe(blastsRef);
    expect(fx.getActiveRingsView()).toBe(ringsRef);
    expect(fx.getActiveSmokeView()).toBe(smokeRef);
    expect(fx.getActiveScrapView()).toBe(scrapRef);

    expect(blastsRef.length).toBe(blastsBefore - 1);
    expect(ringsRef.length).toBe(ringsBefore - 1);
    expect(smokeRef.length).toBe(smokeBefore - 1);
    expect(scrapRef.length).toBe(scrapBefore - 1);

    // rebuildVisualViews() also deactivates and resets poisoned blast/ring/smoke slots
    internals.rebuildVisualViews();
    expect(internals.blastMeta[0]!.active).toBe(false);
    expect(internals.blastSlots[0]!.elapsedMs).toBe(0);
    expect(internals.ringMeta[0]!.active).toBe(false);
    expect(internals.ringSlots[0]!.elapsedMs).toBe(0);
    expect(internals.smokeMeta[0]!.active).toBe(false);
    expect(internals.smokeSlots[0]!.elapsedMs).toBe(0);

    // Mark all stages emitted and poison ALL remaining active slots -> isActive() immediately false before update()
    for (let i = 0; i < internals.activeStageCount; i += 1) {
      internals.schedule[i]!.emittedEvent = true;
    }
    for (let i = 0; i < BOSS_DEATH_POOL_BLAST_CAPACITY; i += 1) {
      if (internals.blastMeta[i]!.active) internals.blastSlots[i]!.elapsedMs = Number.NaN;
    }
    for (let i = 0; i < BOSS_DEATH_POOL_RING_CAPACITY; i += 1) {
      if (internals.ringMeta[i]!.active) internals.ringSlots[i]!.elapsedMs = Number.NaN;
    }
    for (let i = 0; i < BOSS_DEATH_POOL_SMOKE_CAPACITY; i += 1) {
      if (internals.smokeMeta[i]!.active) internals.smokeSlots[i]!.elapsedMs = Number.NaN;
    }
    for (let i = 0; i < BOSS_DEATH_POOL_SCRAP_CAPACITY; i += 1) {
      if (internals.scrapPool.meta[i]!.active) internals.scrapPool.slots[i]!.elapsedMs = Number.NaN;
    }

    expect(fx.isActive()).toBe(false);
    expect(fx.getActiveExplosionsView().length).toBe(0);
    expect(fx.getActiveRingsView().length).toBe(0);
    expect(fx.getActiveSmokeView().length).toBe(0);
    expect(fx.getActiveScrapView().length).toBe(0);
  });

  it('guards getSequenceElapsedMs() directly against NaN, ±Infinity, negative, -0, and > MAX_SEQUENCE_ELAPSED_MS before update()', () => {
    const fx = new BossDeathFxController();
    const internals = fx as unknown as BossDeathInternals;
    fx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 0x1545);

    for (const badElapsed of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      -1e6,
      -0,
    ] as const) {
      internals.sequenceElapsedMs = badElapsed;
      const got = fx.getSequenceElapsedMs();
      expect(Object.is(got, 0), `sequenceElapsedMs=${String(badElapsed)} -> +0`).toBe(true);
    }

    internals.sequenceElapsedMs = 1e20;
    expect(fx.getSequenceElapsedMs()).toBe(1e12);

    internals.sequenceElapsedMs = 245;
    expect(fx.getSequenceElapsedMs()).toBe(245);
  });

  it('guards ScrapDebrisPool against corrupted activeCount (0, negative, float, > capacity, NaN, ±Infinity) across getters and update(0)/update(16) with zero-GC view reuse', () => {
    const corruptedCounts = [
      0,
      -1,
      1.5,
      BOSS_DEATH_POOL_SCRAP_CAPACITY + 10,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ] as const;

    for (const badCount of corruptedCounts) {
      const pool = new ScrapDebrisPool();
      const internals = pool as unknown as ScrapPoolInternals;
      const viewRef = pool.getActiveView();
      const launched = pool.launchBurst(270, 380, 42, ROAD_BOUNDS, makeTestPrng(0x1546), 12);
      expect(launched).toBe(12);

      // Poison slot 0 and corrupt activeCount simultaneously
      internals.slots[0]!.elapsedMs = Number.NaN;
      internals.activeCount = badCount;

      // Pre-update getters filter poisoned slot 0 and ignore corrupted activeCount
      expect(pool.getActiveCount(), `badCount=${String(badCount)} pre-update count`).toBe(11);
      expect(pool.getActiveView()).toBe(viewRef);
      expect(viewRef.length).toBe(11);

      // Re-corrupt activeCount right before update(0) -> must NOT early-return!
      internals.activeCount = badCount;
      pool.update(0);
      expect(internals.meta[0]!.active, `badCount=${String(badCount)} healed slot 0 on update(0)`).toBe(
        false,
      );
      expect(pool.getActiveCount()).toBe(11);
      expect(pool.getActiveView()).toBe(viewRef);
      expect(viewRef.length).toBe(11);

      // Re-corrupt activeCount right before update(16) -> steps healthy pieces & repairs count
      const prevY = viewRef[0]!.y;
      internals.activeCount = badCount;
      pool.update(16);
      expect(pool.getActiveCount()).toBe(11);
      expect(pool.getActiveView()).toBe(viewRef);
      expect(viewRef[0]!.y).not.toBe(prevY);
    }

    // Corrupted non-zero activeCount on an empty pool also self-heals to 0
    const emptyPool = new ScrapDebrisPool();
    const emptyInternals = emptyPool as unknown as ScrapPoolInternals;
    for (const badNonZero of [5, -3, 999, Number.NaN, Number.POSITIVE_INFINITY] as const) {
      emptyInternals.activeCount = badNonZero;
      expect(emptyPool.getActiveCount()).toBe(0);
      expect(emptyPool.getActiveView().length).toBe(0);
      emptyInternals.activeCount = badNonZero;
      emptyPool.update(16);
      expect(emptyInternals.activeCount).toBe(0);
    }
  });
});
