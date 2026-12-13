import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers';
import { PALETTE } from '../src/render/palette';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers';

interface RecordedTriangle {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
}

interface RecordedRect {
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class RecordingGraphics {
  public readonly triangles: RecordedTriangle[] = [];
  public readonly rects: RecordedRect[] = [];
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  public clear(): this {
    this.triangles.length = 0;
    this.rects.length = 0;
    return this;
  }

  public setDepth(): this {
    return this;
  }

  public destroy(): void {
    // no-op
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      color: this.fillColor,
      alpha: this.fillAlpha,
      x,
      y,
      w,
      h,
    });
    return this;
  }

  public fillTriangle(
    x0: number,
    y0: number,
    _x1: number,
    _y1: number,
    _x2: number,
    _y2: number,
  ): this {
    this.triangles.push({
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
    });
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

  public strokePath(): this {
    return this;
  }

  public fillPath(): this {
    return this;
  }
}

interface MockDamageSceneHandle {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingGraphics;
  readonly critGfx: RecordingGraphics;
  readonly setTimeNow: (nowMs: number) => void;
}

function createMockDamageScene(initialTimeNow?: number): MockDamageSceneHandle {
  const baseGfx = new RecordingGraphics();
  const critGfx = new RecordingGraphics();
  let gfxIndex = 0;
  const timeState = initialTimeNow !== undefined ? { now: initialTimeNow } : undefined;

  const scene = {
    ...(timeState ? { time: timeState } : {}),
    add: {
      graphics: () => {
        const g = gfxIndex === 0 ? baseGfx : critGfx;
        gfxIndex += 1;
        return g;
      },
      text: () => ({
        style: {
          resolution: 2,
          setStyle: () => {},
          getTextMetrics: () => ({ ascent: 18, descent: 6, fontSize: 24 }),
        },
        setOrigin() {
          return this;
        },
        setDepth() {
          return this;
        },
        setVisible() {
          return this;
        },
        setPosition() {
          return this;
        },
        setRotation() {
          return this;
        },
        setScale() {
          return this;
        },
        setAlpha() {
          return this;
        },
        setResolution() {
          return this;
        },
        setStyle() {
          return this;
        },
        setText() {
          return this;
        },
        destroy() {},
      }),
    },
  } as unknown as Phaser.Scene;

  return {
    scene,
    baseGfx,
    critGfx,
    setTimeNow: (nowMs: number) => {
      if (timeState) {
        timeState.now = nowMs;
      }
    },
  };
}

function makeCritItem(id: number, overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id,
    text: '148',
    damage: 148,
    x: 270,
    y: 340,
    tier: 'crit',
    fontSizePx: 28,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.stroke,
    scale: 1,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: 720,
    targetId: 'boss-1',
    originX: 252,
    originY: 360,
    comboIndex: 0,
    boxWidth: 96,
    boxHeight: 54,
    tiltRad: -0.02,
    slashAlpha: 1,
    ...overrides,
  };
}

function makeNormalItem(id: number, overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id,
    text: '42',
    damage: 42,
    x: 240,
    y: 380,
    tier: 'normal',
    fontSizePx: 26,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    scale: 1,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: 560,
    targetId: 'mob-1',
    originX: 240,
    originY: 396,
    comboIndex: 0,
    boxWidth: 52,
    boxHeight: 34,
    tiltRad: 0,
    slashAlpha: 0,
    ...overrides,
  };
}

interface PhaserRendererInternals {
  globalBrightCdMs: number;
  globalBrightBurstOpenedThisFrame: boolean;
  critSlashBrightCdMs: number;
  normalBaselineBrightCdMs: number;
  lastSceneTimeNow: number;
}

const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16);
const COLOR_NORMAL_FILL = Number.parseInt(PALETTE.damageNumber.normal.slice(1), 16);

describe('R59-F2 [P0]: PhaserDamageNumberRenderer shared 340ms global bright refractory gate', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. caps staggered alternating crit (0, 340, 680ms) + normal (170, 510, 850ms) to >= 340ms spacing (<= 2.94 Hz) at Flash-ON and Flash-OFF', () => {
    expect(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS).toBe(340);
    expect(1000 / DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS).toBeLessThan(3.0);

    for (const flashIntensity of [1, 0] as const) {
      const mock = createMockDamageScene(0);
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 16);
      const internals = renderer as unknown as PhaserRendererInternals;
      const brightOnsetsMs: number[] = [];

      const schedule: ReadonlyArray<{ readonly timeMs: number; readonly kind: 'crit' | 'normal'; readonly id: number }> = [
        { timeMs: 0, kind: 'crit', id: 1 },
        { timeMs: 170, kind: 'normal', id: 101 },
        { timeMs: 340, kind: 'crit', id: 2 },
        { timeMs: 510, kind: 'normal', id: 102 },
        { timeMs: 680, kind: 'crit', id: 3 },
        { timeMs: 850, kind: 'normal', id: 103 },
      ];

      for (const step of schedule) {
        mock.setTimeNow(step.timeMs);
        if (step.kind === 'crit') {
          renderer.render([makeCritItem(step.id, { ageMs: 0, slashAlpha: 1 })], [], flashIntensity);
          const emittedCrit = mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD);
          expect(emittedCrit, `flash=${flashIntensity} crit at t=${step.timeMs}ms should be bright`).toBe(true);
          brightOnsetsMs.push(step.timeMs);
        } else {
          renderer.render([makeNormalItem(step.id, { ageMs: 0 })], [], flashIntensity);
          const emittedNormal = mock.baseGfx.rects.some((r) => r.color === COLOR_NORMAL_FILL);
          expect(
            emittedNormal,
            `R59-F2 flash=${flashIntensity}: staggered normal at t=${step.timeMs}ms (170ms after crit) must be suppressed`,
          ).toBe(false);
          expect(mock.baseGfx.rects.length).toBe(0);
          expect(
            internals.normalBaselineBrightCdMs,
            `R59-F2: denied normal at t=${step.timeMs}ms must NOT arm normalBaselineBrightCdMs`,
          ).toBe(0);
          if (emittedNormal) {
            brightOnsetsMs.push(step.timeMs);
          }
        }
      }

      expect(brightOnsetsMs).toEqual([0, 340, 680]);
      for (let i = 1; i < brightOnsetsMs.length; i += 1) {
        const gapMs = brightOnsetsMs[i]! - brightOnsetsMs[i - 1]!;
        expect(gapMs, `bright burst gap must be >= 340ms (<= 2.94 Hz)`).toBeGreaterThanOrEqual(
          DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
        );
      }

      // Also verify concurrent throttled (!isBright) critSlash + normalBaseline emit 0 baseGfx geometry (|ΔL| = 0 < 0.09)
      mock.setTimeNow(900); // 220ms after t=680ms crit3 -> globalBrightCdMs = 120ms > 0
      const throttledCrit = makeCritItem(50, { ageMs: 0, slashAlpha: 1, x: 200, y: 300, originX: 185, originY: 320 });
      const throttledNorm = makeNormalItem(150, { ageMs: 0, x: 200, y: 300 });
      renderer.render([throttledCrit, throttledNorm], [], flashIntensity);
      expect(mock.baseGfx.triangles.length, 'throttled critSlash emits 0 baseGfx tris (ΔL=0)').toBe(0);
      expect(mock.baseGfx.rects.length, 'throttled normalBaseline emits 0 baseGfx rects (ΔL=0)').toBe(0);

      renderer.destroy();
    }
  });

  it('2. reverse order: normal at t=0 blocks crit (pending slash & active item) at t=170ms until t >= 340ms without poisoning crit timer', () => {
    const mock = createMockDamageScene(0);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 16);
    const internals = renderer as unknown as PhaserRendererInternals;

    // t=0: normal hit arms global + normal cooldowns (crit channel timer stays 0)
    const norm1 = makeNormalItem(201, { ageMs: 0 });
    renderer.render([norm1], [], 1);
    expect(mock.baseGfx.rects.some((r) => r.color === COLOR_NORMAL_FILL)).toBe(true);
    expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.normalBaselineBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.critSlashBrightCdMs).toBe(0);

    // t=170ms: pending crit slash id=11 arrives within 340ms -> MUST be blocked by globalBrightCdMs=170
    mock.setTimeNow(170);
    const pendingCrit11: PendingImpactSlash = {
      id: 11,
      originX: 252,
      originY: 360,
      targetX: 270,
      targetY: 340,
      alpha: 1,
    };
    renderer.render([], [pendingCrit11], 1);
    expect(mock.baseGfx.triangles.length, 'crit pending slash at t=170ms after normal must be suppressed').toBe(0);
    expect(internals.globalBrightCdMs).toBe(170);
    expect(
      internals.critSlashBrightCdMs,
      'denied crit slash at t=170ms must NOT arm critSlashBrightCdMs',
    ).toBe(0);

    // t=220ms: id=11 hands off to active crit item -> stays cached as suppressed (0 slash tris)
    mock.setTimeNow(220);
    renderer.render([makeCritItem(11, { ageMs: 0, slashAlpha: 0.9 })], [], 1);
    expect(mock.baseGfx.triangles.length).toBe(0);
    expect(internals.critSlashBrightCdMs).toBe(0);

    // t=339ms: 1ms before expiry -> fresh crit id=12 STILL blocked
    mock.setTimeNow(339);
    renderer.render([makeCritItem(12, { ageMs: 0, slashAlpha: 1 })], [], 1);
    expect(mock.baseGfx.triangles.length, 'crit at t=339ms (< 340ms) must remain suppressed').toBe(0);
    expect(internals.critSlashBrightCdMs).toBe(0);

    // t=340ms: global cooldown reaches 0 -> fresh crit id=13 immediately fires full bright!
    mock.setTimeNow(340);
    renderer.render([makeCritItem(13, { ageMs: 0, slashAlpha: 1 })], [], 1);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
    expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.critSlashBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    // t=510ms: normal id=202 arrives 170ms after crit id=13 -> blocked by global cooldown
    mock.setTimeNow(510);
    renderer.render([makeNormalItem(202, { ageMs: 0 })], [], 1);
    expect(mock.baseGfx.rects.length).toBe(0);
    expect(internals.normalBaselineBrightCdMs).toBe(0);

    // t=680ms: 340ms after crit id=13 -> normal id=203 fires bright cleanly
    mock.setTimeNow(680);
    renderer.render([makeNormalItem(203, { ageMs: 0 })], [], 1);
    expect(mock.baseGfx.rects.some((r) => r.color === COLOR_NORMAL_FILL)).toBe(true);

    renderer.destroy();
  });

  it('3. allows same-frame simultaneous crit + normal bright burst when global cooldown is clear, resets burst flag next frame, and ignores invisible cues', () => {
    const mock = createMockDamageScene(0);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 16);
    const internals = renderer as unknown as PhaserRendererInternals;

    // 3A. Invisible/ineligible cues at t=0 must NOT consume globalBrightCdMs
    const fadedNorm = makeNormalItem(300, { ageMs: 99.5, alpha: 1 }); // baseAlpha = 0.005 <= 0.01
    const zeroSlashCrit = makeCritItem(301, { ageMs: 0, slashAlpha: 0 });
    renderer.render([fadedNorm, zeroSlashCrit], [], 1);
    expect(mock.baseGfx.rects.length).toBe(0);
    expect(mock.baseGfx.triangles.length).toBe(0);
    expect(internals.globalBrightCdMs).toBe(0);
    expect(internals.globalBrightBurstOpenedThisFrame).toBe(false);

    // 3B. Same-frame simultaneous normal + crit (items path) BOTH get bright, while 2nd normal & 2nd crit stay throttled
    mock.setTimeNow(50);
    const normA = makeNormalItem(302, { x: 200, y: 360, ageMs: 0 });
    const normB = makeNormalItem(303, { x: 420, y: 360, ageMs: 0 });
    const critA = makeCritItem(304, { x: 260, y: 300, originX: 242, originY: 320, ageMs: 0, slashAlpha: 1 });
    const critB = makeCritItem(305, { x: 480, y: 300, originX: 462, originY: 320, ageMs: 0, slashAlpha: 1 });
    renderer.render([normA, normB, critA, critB], [], 1);

    const normARects = mock.baseGfx.rects.filter((r) => Math.abs(r.x + r.w * 0.5 - 200) < 20);
    const normBRects = mock.baseGfx.rects.filter((r) => Math.abs(r.x + r.w * 0.5 - 420) < 20);
    const critATris = mock.baseGfx.triangles.filter((t) => Math.hypot(t.x0 - 242, t.y0 - 320) < 35);
    const critBTris = mock.baseGfx.triangles.filter((t) => Math.hypot(t.x0 - 462, t.y0 - 320) < 35);

    expect(normARects.some((r) => r.color === COLOR_NORMAL_FILL), 'same-frame normA must get bright').toBe(true);
    expect(critATris.some((t) => t.color === COLOR_CRIT_GOLD), 'same-frame critA must also get bright').toBe(true);
    expect(normBRects.length, '2nd normal in same frame must stay throttled by per-channel gate').toBe(0);
    expect(critBTris.length, '2nd crit in same frame must stay throttled by per-channel gate').toBe(0);
    expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.globalBrightBurstOpenedThisFrame).toBe(true);

    // 3C. Pending crit slash + active normal on same frame after cooldown clears -> BOTH get bright
    mock.setTimeNow(390); // +340ms
    const pendingCritC: PendingImpactSlash = {
      id: 306,
      originX: 252,
      originY: 360,
      targetX: 270,
      targetY: 340,
      alpha: 1,
    };
    const normC = makeNormalItem(307, { x: 320, y: 380, ageMs: 0 });
    renderer.render([normC], [pendingCritC], 1);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
    expect(mock.baseGfx.rects.some((r) => r.color === COLOR_NORMAL_FILL)).toBe(true);

    // 3D. Next render() call at SAME timestamp (dtMs = 0) MUST reset globalBrightBurstOpenedThisFrame = false
    // so another channel cannot piggyback on the previous render() call's burst!
    renderer.clear();
    mock.setTimeNow(500);
    renderer.render([makeCritItem(308, { ageMs: 0, slashAlpha: 1 })], [], 1, 0);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
    expect(internals.globalBrightBurstOpenedThisFrame).toBe(true);

    // Immediately next render() with dtMs = 0 -> burst flag resets to false, globalBrightCdMs remains 340 -> norm blocked!
    renderer.render([makeNormalItem(309, { ageMs: 0 })], [], 1, 0);
    expect(internals.globalBrightBurstOpenedThisFrame).toBe(false);
    expect(mock.baseGfx.rects.length, 'normal on next render(dtMs=0) must NOT reuse prior frame burst').toBe(0);

    renderer.destroy();
  });

  it('4. clear() and destroy() reset globalBrightCdMs and globalBrightBurstOpenedThisFrame cleanly', () => {
    const mock = createMockDamageScene(100);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 16);
    const internals = renderer as unknown as PhaserRendererInternals;

    renderer.render([makeCritItem(401, { ageMs: 0, slashAlpha: 1 })], [], 1);
    expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.globalBrightBurstOpenedThisFrame).toBe(true);
    expect(internals.critSlashBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    renderer.clear();
    expect(internals.globalBrightCdMs).toBe(0);
    expect(internals.globalBrightBurstOpenedThisFrame).toBe(false);
    expect(internals.critSlashBrightCdMs).toBe(0);
    expect(internals.normalBaselineBrightCdMs).toBe(0);

    // Immediately after clear(), normal fires bright cleanly even at t=100
    renderer.render([makeNormalItem(402, { ageMs: 0 })], [], 1);
    expect(mock.baseGfx.rects.some((r) => r.color === COLOR_NORMAL_FILL)).toBe(true);
    expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.globalBrightBurstOpenedThisFrame).toBe(true);

    renderer.destroy();
    expect(internals.globalBrightCdMs).toBe(0);
    expect(internals.globalBrightBurstOpenedThisFrame).toBe(false);
    expect(internals.critSlashBrightCdMs).toBe(0);
    expect(internals.normalBaselineBrightCdMs).toBe(0);

    // Post-destroy render/clear are safe no-ops
    renderer.render([makeCritItem(403, { ageMs: 0, slashAlpha: 1 })], [], 1, 500);
    renderer.clear();
    expect(internals.globalBrightCdMs).toBe(0);
    expect(internals.globalBrightBurstOpenedThisFrame).toBe(false);
  });

  it('5. backwards scene.time.now and zero/negative/NaN/non-finite explicit dtMs do NOT drain globalBrightCdMs (preserves R56-F2 fail-closed clock)', () => {
    const mock = createMockDamageScene(2000);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 16);
    const internals = renderer as unknown as PhaserRendererInternals;

    // Frame 0 at scene.time.now = 2000: arm global + crit only (normal channel timer stays 0)
    const crit1 = makeCritItem(501, { ageMs: 0, slashAlpha: 1 });
    renderer.render([crit1], [], 1);
    expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.critSlashBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.normalBaselineBrightCdMs).toBe(0);

    // Backwards scene clock (2000 -> 1800) with surviving item ageMs advancing +500ms -> 0ms drain!
    mock.setTimeNow(1800);
    const crit1Aged = makeCritItem(501, { ageMs: 500, slashAlpha: 0 });
    renderer.render([crit1Aged, makeNormalItem(601, { ageMs: 0 })], [], 1);
    expect(internals.lastSceneTimeNow).toBe(2000);
    expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(mock.baseGfx.rects.length).toBe(0);

    // Sawtooth recovery below high-water mark (1800 -> 1950 < 2000) -> still 0ms drain!
    mock.setTimeNow(1950);
    renderer.render(
      [makeCritItem(501, { ageMs: 900, slashAlpha: 0 }), makeNormalItem(602, { ageMs: 0 })],
      [],
      1,
    );
    expect(internals.lastSceneTimeNow).toBe(2000);
    expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(mock.baseGfx.rects.length).toBe(0);

    // Explicit non-positive / non-finite dtMs fail closed even when scene.time.now & item.ageMs jump forward
    const invalidDts = [0, -16, -500, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const;
    for (let i = 0; i < invalidDts.length; i += 1) {
      mock.setTimeNow(2500 + i * 500);
      renderer.render(
        [makeCritItem(501, { ageMs: 1200 + i * 400, slashAlpha: 0 }), makeNormalItem(610 + i, { ageMs: 0 })],
        [],
        1,
        invalidDts[i],
      );
      expect(
        internals.globalBrightCdMs,
        `explicit dtMs=${String(invalidDts[i])} must drain 0ms from globalBrightCdMs`,
      ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(mock.baseGfx.rects.length).toBe(0);
    }

    // Positive explicit dtMs = 170 drains 340 -> 170 (normal still blocked)
    renderer.render([makeNormalItem(650, { ageMs: 0 })], [], 1, 170);
    expect(internals.globalBrightCdMs).toBe(170);
    expect(mock.baseGfx.rects.length).toBe(0);

    // Second positive explicit dtMs = 170 drains 170 -> 0 -> normal now fires bright!
    renderer.render([makeNormalItem(651, { ageMs: 0 })], [], 1, 170);
    expect(mock.baseGfx.rects.some((r) => r.color === COLOR_NORMAL_FILL)).toBe(true);
    expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    renderer.destroy();
  });

  it('6. preserves zero Set GC across alternating frames', () => {
    const mock = createMockDamageScene(0);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 16);
    const setClearSpy = vi.spyOn(Set.prototype, 'clear');
    const setAddSpy = vi.spyOn(Set.prototype, 'add');
    const setHasSpy = vi.spyOn(Set.prototype, 'has');

    for (let i = 0; i < 60; i += 1) {
      mock.setTimeNow(i * 170);
      if (i % 2 === 0) {
        renderer.render([makeCritItem(700 + i, { ageMs: 0, slashAlpha: 1 })], [], 1);
      } else {
        renderer.render([makeNormalItem(900 + i, { ageMs: 0 })], [], 1);
      }
    }

    expect(setClearSpy).toHaveBeenCalledTimes(0);
    expect(setAddSpy).toHaveBeenCalledTimes(0);
    expect(setHasSpy).toHaveBeenCalledTimes(0);
    renderer.destroy();
  });

  it('[R22-AUD-3] caps PhaserDamageNumberRenderer constructor capacity at MAX_DAMAGE_NUMBERS_ACTIVE (512) to prevent unbounded text allocation', () => {
    const mock = createMockDamageScene(0);
    const textSpy = vi.spyOn(mock.scene.add, 'text');
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 100_000);
    // Each pool slot allocates at most 2 Phaser text objects (mainText + critBadge)
    expect(textSpy.mock.calls.length).toBeLessThanOrEqual(512 * 2);
    renderer.destroy();
  });
});
