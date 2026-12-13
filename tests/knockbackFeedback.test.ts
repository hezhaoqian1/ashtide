import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  HIT_RECOIL_CRIT_MS,
  HIT_RECOIL_NORMAL_MS,
  HitRecoilController,
  KNOCKBACK_AFTERIMAGE_MAX_LIFE_MS,
  KNOCKBACK_AFTERIMAGE_MIN_LIFE_MS,
  KNOCKBACK_ASPHALT_HEX,
  KNOCKBACK_BACKING_HEX,
  KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
  KNOCKBACK_CRIT_RIM_FLASH_HEX,
  KNOCKBACK_CRIT_RIM_STEADY_HEX,
  KNOCKBACK_FILL_DEFAULT_HEX,
  KNOCKBACK_NORMAL_RIM_FLASH_HEX,
  KNOCKBACK_NORMAL_RIM_STEADY_HEX,
  KNOCKBACK_SKID_EMBER_STEADY_HEX,
  KNOCKBACK_SKID_NORMAL_FLASH_HEX,
  KnockbackAfterimagePool,
  MAX_BOSS_HIT_RECOIL_PX,
  MAX_HIT_RECOIL_ENTRIES,
  MAX_HIT_RECOIL_PX,
  MAX_KNOCKBACK_AFTERIMAGES,
  MIN_BOSS_KNOCKBACK_AFTERIMAGE_PX,
  MIN_KNOCKBACK_AFTERIMAGE_PX,
  createHitRecoilOffsetScratch,
  type AccessibilitySettings,
  type AshlingVisualGraphicsLike,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Contrast & Relative Luminance Helpers
// ---------------------------------------------------------------------------

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexRelLum(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------------------
// Mock Graphics Spies: WebGL (fillTriangle present) & Canvas2D (absent)
// ---------------------------------------------------------------------------

interface RecordedTriangle {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedPoly {
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly color: number;
  readonly alpha: number;
}

class MockWebGLGraphics implements GraphicsLike {
  public readonly triangles: RecordedTriangle[] = [];
  public fillStyleCalls = 0;
  public lineStyleCalls = 0;
  public fillRectCalls = 0;
  public strokePathCalls = 0;
  public nonFiniteCalls = 0;
  private color = 0xffffff;
  private alpha = 1;

  private checkFinite(...vals: number[]): void {
    for (const v of vals) {
      if (!Number.isFinite(v)) {
        this.nonFiniteCalls += 1;
      }
    }
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.checkFinite(color, alpha);
    this.color = color;
    this.alpha = alpha;
    return this;
  }

  public lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.lineStyleCalls += 1;
    this.checkFinite(lineWidth, color, alpha);
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRectCalls += 1;
    this.checkFinite(x, y, w, h);
    return this;
  }

  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.checkFinite(x0, y0, x1, y1, x2, y2);
    this.triangles.push({
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      color: this.color,
      alpha: this.alpha,
    });
    return this;
  }

  public beginPath(): this {
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class MockCanvas2DGraphics implements AshlingVisualGraphicsLike {
  public readonly polys: RecordedPoly[] = [];
  public fillStyleCalls = 0;
  public lineStyleCalls = 0;
  public fillRectCalls = 0;
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  public nonFiniteCalls = 0;
  private color = 0xffffff;
  private alpha = 1;
  private currentPoints: Array<{ readonly x: number; readonly y: number }> = [];

  private checkFinite(...vals: number[]): void {
    for (const v of vals) {
      if (!Number.isFinite(v)) {
        this.nonFiniteCalls += 1;
      }
    }
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.checkFinite(color, alpha);
    this.color = color;
    this.alpha = alpha;
    return this;
  }

  public lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.lineStyleCalls += 1;
    this.checkFinite(lineWidth, color, alpha);
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRectCalls += 1;
    this.checkFinite(x, y, w, h);
    return this;
  }

  public beginPath(): this {
    this.currentPoints = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.currentPoints.push({ x, y });
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.currentPoints.push({ x, y });
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.fillPathCalls += 1;
    this.polys.push({
      points: this.currentPoints.slice(),
      color: this.color,
      alpha: this.alpha,
    });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

const HIGHWAY_BOUNDS: TurretClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 820,
};

function makeAccessibility(
  flashEnabled: boolean,
  flashIntensity: number,
): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled,
    flashIntensity,
  };
}

// ---------------------------------------------------------------------------
// 1. KnockbackAfterimagePool Tests
// ---------------------------------------------------------------------------

describe('KnockbackAfterimagePool', () => {
  describe('threshold filtering, ghost count & life scaling', () => {
    it('rejects downward marching, tiny jitter, lateral-only nudges, and invalid params', () => {
      const pool = new KnockbackAfterimagePool();

      // Ordinary downward marching (+Y): must NEVER trigger
      expect(
        pool.recordKnockback({ fromX: 270, fromY: 300, toX: 270, toY: 325, radius: 14 }),
      ).toBe(false);

      // Tiny upward jitter below MIN_KNOCKBACK_AFTERIMAGE_PX (5px)
      expect(
        pool.recordKnockback({
          fromX: 270,
          fromY: 300,
          toX: 270,
          toY: 300 - (MIN_KNOCKBACK_AFTERIMAGE_PX - 0.1),
          radius: 14,
        }),
      ).toBe(false);

      // Large lateral displacement with insufficient upward component (< 2.5px)
      expect(
        pool.recordKnockback({ fromX: 270, fromY: 300, toX: 295, toY: 298, radius: 14 }),
      ).toBe(false);

      // Zero displacement
      expect(
        pool.recordKnockback({ fromX: 270, fromY: 300, toX: 270, toY: 300, radius: 14 }),
      ).toBe(false);

      // Boss rejects displacement < MIN_BOSS_KNOCKBACK_AFTERIMAGE_PX (8px)
      expect(
        pool.recordKnockback({
          fromX: 270,
          fromY: 300,
          toX: 270,
          toY: 300 - (MIN_BOSS_KNOCKBACK_AFTERIMAGE_PX - 0.5),
          radius: 34,
          isBoss: true,
        }),
      ).toBe(false);

      // Boss rejects mostly-lateral displacement where fromY - toY < 4px
      expect(
        pool.recordKnockback({
          fromX: 270,
          fromY: 300,
          toX: 285,
          toY: 296.5,
          radius: 34,
          isBoss: true,
        }),
      ).toBe(false);

      // Non-finite coords and non-positive radius
      expect(
        pool.recordKnockback({ fromX: Number.NaN, fromY: 300, toX: 270, toY: 280, radius: 14 }),
      ).toBe(false);
      expect(
        pool.recordKnockback({
          fromX: 270,
          fromY: Number.POSITIVE_INFINITY,
          toX: 270,
          toY: 280,
          radius: 14,
        }),
      ).toBe(false);
      expect(
        pool.recordKnockback({ fromX: 270, fromY: 300, toX: 270, toY: 280, radius: 0 }),
      ).toBe(false);
      expect(
        pool.recordKnockback({ fromX: 270, fromY: 300, toX: 270, toY: 280, radius: -10 }),
      ).toBe(false);

      expect(pool.activeCount).toBe(0);
      expect(pool.getActiveSnapshots()).toEqual([]);
    });

    it('records genuine upward knockback for grunts and bosses with 2 vs 3 ghosts and clamped life', () => {
      const pool = new KnockbackAfterimagePool();

      // Grunt at exact 5px minimum -> 2 ghosts
      expect(
        pool.recordKnockback({ fromX: 200, fromY: 400, toX: 200, toY: 395, radius: 14 }),
      ).toBe(true);

      // Grunt heavy knockback >= 26px -> 3 ghosts
      expect(
        pool.recordKnockback({
          fromX: 260,
          fromY: 400,
          toX: 260,
          toY: 374,
          radius: 14,
          isCrit: true,
        }),
      ).toBe(true);

      // Boss at exact 8px minimum -> always 3 ghosts
      expect(
        pool.recordKnockback({
          fromX: 320,
          fromY: 300,
          toX: 320,
          toY: 292,
          radius: 36,
          isBoss: true,
        }),
      ).toBe(true);

      // Extreme knockback clamps life to KNOCKBACK_AFTERIMAGE_MAX_LIFE_MS (250)
      expect(
        pool.recordKnockback({
          fromX: 270,
          fromY: 500,
          toX: 270,
          toY: 350,
          radius: 18,
          isCrit: true,
          isBoss: true,
        }),
      ).toBe(true);

      expect(pool.activeCount).toBe(4);
      const snaps = pool.getActiveSnapshots();
      expect(snaps).toHaveLength(4);

      expect(snaps[0]!.ghostCount).toBe(2);
      expect(snaps[0]!.lifeMs).toBeCloseTo(167, 5);
      expect(snaps[0]!.lifeMs).toBeGreaterThanOrEqual(KNOCKBACK_AFTERIMAGE_MIN_LIFE_MS);

      expect(snaps[1]!.ghostCount).toBe(3);
      expect(snaps[1]!.isCrit).toBe(true);
      expect(snaps[1]!.lifeMs).toBeCloseTo(160 + 26 * 1.4 + 22, 5);

      expect(snaps[2]!.ghostCount).toBe(3);
      expect(snaps[2]!.isBoss).toBe(true);
      expect(snaps[2]!.lifeMs).toBeCloseTo(160 + 8 * 1.4 + 25, 5);

      expect(snaps[3]!.lifeMs).toBe(KNOCKBACK_AFTERIMAGE_MAX_LIFE_MS);
    });

    it('advances elapsedMs, expires slots cleanly, ignores invalid dtMs, and resets cleanly', () => {
      const pool = new KnockbackAfterimagePool();
      pool.recordKnockback({ fromX: 200, fromY: 400, toX: 200, toY: 395, radius: 14 }); // 167ms
      pool.recordKnockback({
        fromX: 260,
        fromY: 400,
        toX: 260,
        toY: 300,
        radius: 14,
        isCrit: true,
      }); // 250ms

      // Invalid / zero dt must be no-op
      pool.update(0);
      pool.update(-20);
      pool.update(Number.NaN);
      pool.update(Number.POSITIVE_INFINITY);
      expect(pool.activeCount).toBe(2);
      expect(pool.getActiveSnapshots()[0]!.elapsedMs).toBe(0);

      // Advance 170ms -> first expires, second stays active
      pool.update(170);
      expect(pool.activeCount).toBe(1);
      expect(pool.getActiveSnapshots()[0]!.elapsedMs).toBe(170);

      // Reset clears all active slots
      pool.reset();
      expect(pool.activeCount).toBe(0);
      expect(pool.getActiveSnapshots()).toEqual([]);
    });
  });

  describe('fixed pool capacity & eviction', () => {
    it('caps activeCount at MAX_KNOCKBACK_AFTERIMAGES via circular cursor eviction', () => {
      const pool = new KnockbackAfterimagePool();
      for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES + 25; i += 1) {
        expect(
          pool.recordKnockback({
            fromX: 100 + (i % 200),
            fromY: 500,
            toX: 100 + (i % 200),
            toY: 480,
            radius: 12,
          }),
        ).toBe(true);
        expect(pool.activeCount).toBeLessThanOrEqual(MAX_KNOCKBACK_AFTERIMAGES);
      }
      expect(pool.activeCount).toBe(MAX_KNOCKBACK_AFTERIMAGES);
      expect(pool.getActiveSnapshots()).toHaveLength(MAX_KNOCKBACK_AFTERIMAGES);
    });

    it('prefers expired inactive slots before overwriting still-active slots', () => {
      const pool = new KnockbackAfterimagePool();
      // Slot 0: short life (167ms), identifiable by fromX = 111
      pool.recordKnockback({ fromX: 111, fromY: 400, toX: 111, toY: 395, radius: 12 });
      // Slots 1..31: long life (250ms), fromX = 200 + i
      for (let i = 1; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
        pool.recordKnockback({
          fromX: 200 + i,
          fromY: 500,
          toX: 200 + i,
          toY: 400,
          radius: 12,
          isCrit: true,
        });
      }
      expect(pool.activeCount).toBe(MAX_KNOCKBACK_AFTERIMAGES);

      // Advance 175ms -> ONLY slot 0 expires; slots 1..31 remain live
      pool.update(175);
      expect(pool.activeCount).toBe(MAX_KNOCKBACK_AFTERIMAGES - 1);

      // New record must reuse inactive slot 0 without touching slots 1..31
      pool.recordKnockback({ fromX: 333, fromY: 450, toX: 333, toY: 430, radius: 12 });
      expect(pool.activeCount).toBe(MAX_KNOCKBACK_AFTERIMAGES);

      const fromXs = new Set(pool.getActiveSnapshots().map((s) => s.fromX));
      expect(fromXs.has(111)).toBe(false);
      expect(fromXs.has(333)).toBe(true);
      for (let i = 1; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
        expect(fromXs.has(200 + i)).toBe(true);
      }
    });

    it('preserves FIFO circular cursor order after reusing an out-of-order inactive slot', () => {
      const pool = new KnockbackAfterimagePool();
      // Slots 0..29: long life (250ms), fromX = 100..129
      for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES - 2; i += 1) {
        pool.recordKnockback({
          fromX: 100 + i,
          fromY: 500,
          toX: 100 + i,
          toY: 400,
          radius: 12,
          isCrit: true,
        });
      }
      // Slot 30: short life (167ms), fromX = 300
      pool.recordKnockback({ fromX: 300, fromY: 400, toX: 300, toY: 395, radius: 12 });
      pool.update(150);

      // Slot 31: brand-new long life (250ms, elapsed=0), fromX = 999
      pool.recordKnockback({
        fromX: 999,
        fromY: 500,
        toX: 999,
        toY: 400,
        radius: 12,
        isCrit: true,
      });

      // Advance 20ms: ONLY slot 30 expires (170 >= 167); slots 0..29 are 170ms old; slot 31 is 20ms old
      pool.update(20);
      expect(pool.activeCount).toBe(MAX_KNOCKBACK_AFTERIMAGES - 1);

      // Reuse inactive slot 30 (out-of-order ahead of cursor=0)
      pool.recordKnockback({ fromX: 777, fromY: 500, toX: 777, toY: 400, radius: 12 });
      expect(pool.activeCount).toBe(MAX_KNOCKBACK_AFTERIMAGES);

      // Next knockback when full must evict oldest slot 0 (fromX=100), NOT brand-new slot 31 (fromX=999)
      pool.recordKnockback({ fromX: 888, fromY: 500, toX: 888, toY: 400, radius: 12 });
      const fromXs = new Set(pool.getActiveSnapshots().map((s) => s.fromX));
      expect(fromXs.has(100)).toBe(false);
      expect(fromXs.has(999)).toBe(true);
      expect(fromXs.has(777)).toBe(true);
      expect(fromXs.has(888)).toBe(true);
    });

    it('prefers evicting highest-progress grunt over fresher or tied Boss knockback when full (P2-1)', () => {
      const pool = new KnockbackAfterimagePool();
      // Slot 0: fresh Boss knockback (250ms, fromX=111)
      pool.recordKnockback({
        fromX: 111,
        fromY: 400,
        toX: 111,
        toY: 320,
        radius: 44,
        isBoss: true,
        tick: 1,
      });
      // Slot 1..30: grunts (250ms)
      for (let i = 1; i < MAX_KNOCKBACK_AFTERIMAGES - 1; i += 1) {
        pool.recordKnockback({
          fromX: 150 + i,
          fromY: 500,
          toX: 150 + i,
          toY: 420,
          radius: 14,
          isCrit: true,
          tick: 1,
        });
      }
      // Slot 31: short-life grunt (167ms, fromX=444), so after 100ms its progress (100/167=0.599) > 100/250=0.4
      pool.recordKnockback({
        fromX: 444,
        fromY: 500,
        toX: 444,
        toY: 495,
        radius: 14,
        tick: 1,
      });
      pool.update(100);
      expect(pool.activeCount).toBe(MAX_KNOCKBACK_AFTERIMAGES);

      // Eviction 1: must evict highest-progress grunt (fromX=444), preserving Boss (fromX=111)
      pool.recordKnockback({ fromX: 390, fromY: 500, toX: 390, toY: 470, radius: 14, tick: 10 });
      let fromXs = new Set(pool.getActiveSnapshots().map((s) => s.fromX));
      expect(fromXs.has(444)).toBe(false);
      expect(fromXs.has(111)).toBe(true);
      expect(fromXs.has(390)).toBe(true);

      // Eviction 2: Boss (slot 0) and grunts (slots 1..30) are tied at 100/250=0.4 -> must evict non-Boss (fromX=151), preserving Boss (fromX=111)
      pool.recordKnockback({ fromX: 395, fromY: 500, toX: 395, toY: 470, radius: 14, tick: 11 });
      fromXs = new Set(pool.getActiveSnapshots().map((s) => s.fromX));
      expect(fromXs.has(151)).toBe(false);
      expect(fromXs.has(111)).toBe(true);
      expect(fromXs.has(395)).toBe(true);
    });
  });

  describe('WCAG 2.1 SC 2.3.1 bright-flash refractory cooldown (>= 340ms / <= 2.94 Hz)', () => {
    it('allows same-tick AoE burst cohesion, suppresses rapid <340ms repeats to steady palette, and restores bright after >=340ms even when pool empties', () => {
      const pool = new KnockbackAfterimagePool();
      expect(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS).toBeGreaterThanOrEqual(340);

      // Simultaneous same-tick AoE hits on tick 10 share bright=true
      expect(
        pool.recordKnockback({ fromX: 200, fromY: 400, toX: 200, toY: 370, radius: 14, tick: 10 }),
      ).toBe(true);
      expect(
        pool.recordKnockback({ fromX: 260, fromY: 400, toX: 260, toY: 370, radius: 14, tick: 10 }),
      ).toBe(true);
      expect(pool.getActiveSnapshots().every((s) => s.bright)).toBe(true);
      expect(pool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);

      // Next tick (150ms later, still < 340ms) MUST be suppressed to steady palette even with flashEnabled=true, flashIntensity=1.0
      pool.update(150);
      expect(pool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS - 150);
      // Expire the first 2 slots (update another 150ms -> 300ms total elapsed, still < 340ms!)
      pool.update(150);
      expect(pool.activeCount).toBe(0);
      expect(pool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS - 300);

      // Record at 300ms (< 340ms): must render steady colors (identical to Flash-OFF)
      expect(
        pool.recordKnockback({ fromX: 270, fromY: 420, toX: 270, toY: 390, radius: 14, tick: 28 }),
      ).toBe(true);
      expect(pool.getActiveSnapshots()[0]!.bright).toBe(false);
      const wgSuppressed = new MockWebGLGraphics();
      pool.render(wgSuppressed, HIGHWAY_BOUNDS, makeAccessibility(true, 1.0));
      // R114-1: Suppressed (!bright) slot emits 0 dark backing & single unbacked leading steady rim silhouette
      expect(wgSuppressed.triangles.some((t) => t.color === KNOCKBACK_BACKING_HEX)).toBe(false);
      expect(wgSuppressed.triangles[0]!.color).toBe(KNOCKBACK_NORMAL_RIM_STEADY_HEX);
      expect(wgSuppressed.triangles.some((t) => t.color === KNOCKBACK_NORMAL_RIM_FLASH_HEX)).toBe(
        false,
      );
      expect(wgSuppressed.triangles.some((t) => t.color === KNOCKBACK_SKID_NORMAL_FLASH_HEX)).toBe(
        false,
      );

      // Expire suppressed slot and drain remaining 40ms with activeCount === 0 via tickBrightCooldown (wall-clock)
      pool.update(250, false); // active slots expire without touching cooldown
      expect(pool.activeCount).toBe(0);
      expect(pool.brightCooldownRemainingMs).toBe(40);
      pool.tickBrightCooldown(40);
      expect(pool.brightCooldownRemainingMs).toBe(0);

      // Now >= 340ms elapsed: next knockback regains bright=true
      expect(
        pool.recordKnockback({ fromX: 270, fromY: 420, toX: 270, toY: 390, radius: 14, tick: 50 }),
      ).toBe(true);
      expect(pool.getActiveSnapshots()[0]!.bright).toBe(true);
      const wgBright = new MockWebGLGraphics();
      pool.render(wgBright, HIGHWAY_BOUNDS, makeAccessibility(true, 1.0));
      const brightFgTris = wgBright.triangles.filter((t) => t.color !== KNOCKBACK_BACKING_HEX);
      expect(wgBright.triangles[0]!.color).toBe(KNOCKBACK_BACKING_HEX);
      expect(brightFgTris[0]!.color).toBe(KNOCKBACK_SKID_NORMAL_FLASH_HEX);
      expect(brightFgTris.slice(4).some((t) => t.color === KNOCKBACK_NORMAL_RIM_FLASH_HEX)).toBe(true);
    });

    it('re-arms 340ms cooldown and clears stale burst suppression when reused tick fires after cooldown drains (P1)', () => {
      const pool = new KnockbackAfterimagePool();

      // Case 1: Tick 77 acquires bright -> >= 340ms elapses on wall clock while sim tick stays 77 (e.g. pause/hitstop)
      expect(
        pool.recordKnockback({ fromX: 200, fromY: 420, toX: 200, toY: 390, radius: 14, tick: 77 }),
      ).toBe(true);
      expect(pool.getActiveSnapshots()[0]!.bright).toBe(true);
      pool.tickBrightCooldown(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
      expect(pool.brightCooldownRemainingMs).toBe(0);

      // Reused tick 77 MUST acquire bright AND re-arm full 340ms cooldown
      expect(
        pool.recordKnockback({ fromX: 240, fromY: 420, toX: 240, toY: 390, radius: 14, tick: 77 }),
      ).toBe(true);
      expect(pool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);

      // Next tick (tick 78, only 16ms later) MUST be suppressed (< 340ms => <= 2.94 Hz)
      pool.update(16);
      expect(
        pool.recordKnockback({ fromX: 280, fromY: 420, toX: 280, toY: 390, radius: 14, tick: 78 }),
      ).toBe(true);
      const snapsAfter78 = pool.getActiveSnapshots();
      const snap78 = snapsAfter78.find((s) => s.fromX === 280)!;
      expect(snap78.bright).toBe(false);

      // Case 2: Previously suppressed tick 78 regains bright=true after >= 340ms drains via update()
      pool.update(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
      expect(pool.brightCooldownRemainingMs).toBe(0);
      expect(
        pool.recordKnockback({ fromX: 310, fromY: 420, toX: 310, toY: 390, radius: 14, tick: 78 }),
      ).toBe(true);
      const snap78Recovered = pool.getActiveSnapshots().find((s) => s.fromX === 310)!;
      expect(snap78Recovered.bright).toBe(true);
      expect(pool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
    });

    it('attenuates 340ms strobe-throttled (!bright) slots below WCAG 2.1 SC 2.3.1 ΔL < 0.09 across normal, crit, redline & custom rims (P1-1)', () => {
      const asphaltLum = hexRelLum(KNOCKBACK_ASPHALT_HEX);
      const variants = [
        { label: 'normal', params: {} },
        { label: 'crit', params: { isCrit: true } },
        { label: 'redline', params: { isRedline: true } },
        { label: 'custom-white', params: { rimHex: 0xffffff } },
      ] as const;

      for (const variant of variants) {
        const pool = new KnockbackAfterimagePool();
        // Tick 10 acquires bright=true and arms 340ms refractory window
        expect(
          pool.recordKnockback({
            fromX: 200,
            fromY: 420,
            toX: 200,
            toY: 390,
            radius: 14,
            tick: 10,
            ...variant.params,
          }),
        ).toBe(true);
        // Expire initial bright slot while still strictly inside 340ms cooldown (260ms < 340ms)
        pool.update(260);
        expect(pool.activeCount).toBe(0);
        expect(pool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS - 260);

        // Next rapid knockback (< 340ms) MUST be throttled (!bright) with blended ΔL < 0.09 even under Flash-ON 100%
        expect(
          pool.recordKnockback({
            fromX: 270,
            fromY: 420,
            toX: 270,
            toY: 390,
            radius: 14,
            tick: 26,
            ...variant.params,
          }),
        ).toBe(true);
        expect(pool.getActiveSnapshots()[0]!.bright).toBe(false);

        const wg = new MockWebGLGraphics();
        pool.render(wg, HIGHWAY_BOUNDS, makeAccessibility(true, 1.0));
        expect(wg.triangles.length).toBeGreaterThan(0);
        for (const tri of wg.triangles) {
          const blendedLum = hexRelLum(blendOverBg(tri.color, tri.alpha, KNOCKBACK_ASPHALT_HEX));
          const deltaLum = Math.abs(blendedLum - asphaltLum);
          expect(
            deltaLum,
            `${variant.label} throttled (!bright) tri color=0x${tri.color.toString(16)} alpha=${tri.alpha.toFixed(3)} exceeded WCAG 2.3.1 ΔL < 0.09`,
          ).toBeLessThan(0.09);
        }
      }
    });

    it('rejects extreme horizontal coordinate magnitudes (e.g. 1e308) without polluting pool or emitting NaN (P2-1)', () => {
      const pool = new KnockbackAfterimagePool();
      expect(
        pool.recordKnockback({
          fromX: 0,
          fromY: 400,
          toX: 1e308,
          toY: 390,
          radius: 14,
          tick: 1,
        }),
      ).toBe(false);
      expect(
        pool.recordKnockback({
          fromX: -1e12,
          fromY: 400,
          toX: -1e12,
          toY: 380,
          radius: 14,
          tick: 2,
        }),
      ).toBe(false);
      expect(pool.activeCount).toBe(0);
    });
  });

  describe('WebGL & Canvas2D rendering invariants and strict clipping', () => {
    it('WebGL fast path uses fillStyle + fillClippedTriangle ONLY with strictly 0 strokePath calls', () => {
      const pool = new KnockbackAfterimagePool();
      // 2-ghost grunt fully inside HIGHWAY_BOUNDS
      pool.recordKnockback({ fromX: 270, fromY: 400, toX: 270, toY: 382, radius: 14 });

      const wg = new MockWebGLGraphics();
      pool.render(wg, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

      // Pass-1 dark backing: 2 skid quads (4 tris) + 2 ghost hull backings (6 tris) = 10 tris
      // Pass-2 foreground: 2 skid quads (4 tris) + 2 ghosts * (3 outer rim + 3 inner fill) = 16 tris -> 26 total
      expect(wg.triangles).toHaveLength(26);
      expect(wg.triangles.slice(0, 10).every((t) => t.color === KNOCKBACK_BACKING_HEX)).toBe(true);
      expect(wg.triangles.slice(10).every((t) => t.color !== KNOCKBACK_BACKING_HEX)).toBe(true);
      expect(wg.strokePathCalls).toBe(0);
      expect(wg.lineStyleCalls).toBe(0);
      expect(wg.fillRectCalls).toBe(0);
      expect(wg.nonFiniteCalls).toBe(0);

      // 3-ghost crit knockback
      pool.reset();
      pool.recordKnockback({
        fromX: 270,
        fromY: 400,
        toX: 270,
        toY: 360,
        radius: 16,
        isCrit: true,
      });
      const wg3 = new MockWebGLGraphics();
      pool.render(wg3, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

      // Pass-1 dark backing: 2 skid quads (4 tris) + 3 ghost hull backings (9 tris) = 13 tris
      // Pass-2 foreground: 2 skid quads (4 tris) + 3 ghosts * 6 tris = 22 tris -> 35 total
      expect(wg3.triangles).toHaveLength(35);
      expect(wg3.triangles.slice(0, 13).every((t) => t.color === KNOCKBACK_BACKING_HEX)).toBe(true);
      expect(wg3.triangles.slice(13).every((t) => t.color !== KNOCKBACK_BACKING_HEX)).toBe(true);
      expect(wg3.strokePathCalls).toBe(0);
      expect(wg3.nonFiniteCalls).toBe(0);
    });

    it('Canvas2D fallback uses clipped quads & triangles with strictly 0 strokePath calls', () => {
      const pool = new KnockbackAfterimagePool();
      pool.recordKnockback({ fromX: 270, fromY: 400, toX: 270, toY: 370, radius: 14 });

      const c2d = new MockCanvas2DGraphics();
      pool.render(c2d, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

      // Pass-1 dark backing: 2 skid quads (2 polys) + 3 ghost hull backings * 3 fan tris (9 polys) = 11 polys
      // Pass-2 foreground: 2 skid quads (2 polys) + 3 ghosts * 6 fan tris (18 polys) = 20 polys -> 31 total
      expect(c2d.polys).toHaveLength(31);
      expect(c2d.fillPathCalls).toBe(31);
      expect(c2d.polys.slice(0, 11).every((p) => p.color === KNOCKBACK_BACKING_HEX)).toBe(true);
      expect(c2d.polys.slice(11).every((p) => p.color !== KNOCKBACK_BACKING_HEX)).toBe(true);
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.lineStyleCalls).toBe(0);
      expect(c2d.fillRectCalls).toBe(0);
      expect(c2d.nonFiniteCalls).toBe(0);
    });

    it('strictly clips EVERY vertex inside clipBounds across all 4 highway edges on BOTH WebGL and Canvas2D', () => {
      const pool = new KnockbackAfterimagePool();
      // Left edge straddle
      pool.recordKnockback({ fromX: 52, fromY: 400, toX: 46, toY: 365, radius: 20 });
      // Right edge straddle
      pool.recordKnockback({ fromX: 488, fromY: 400, toX: 495, toY: 365, radius: 20 });
      // Top HUD edge straddle
      pool.recordKnockback({ fromX: 270, fromY: 80, toX: 270, toY: 48, radius: 22 });
      // Bottom defense-line edge straddle
      pool.recordKnockback({ fromX: 270, fromY: 832, toX: 270, toY: 804, radius: 22 });
      // Corner straddle (top-left)
      pool.recordKnockback({ fromX: 54, fromY: 78, toX: 44, toY: 54, radius: 24, isBoss: true });

      const wg = new MockWebGLGraphics();
      pool.render(wg, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(wg.triangles.length).toBeGreaterThan(20);
      expect(wg.strokePathCalls).toBe(0);
      expect(wg.nonFiniteCalls).toBe(0);

      for (const tri of wg.triangles) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(HIGHWAY_BOUNDS.minX);
          expect(x).toBeLessThanOrEqual(HIGHWAY_BOUNDS.maxX);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(HIGHWAY_BOUNDS.minY);
          expect(y).toBeLessThanOrEqual(HIGHWAY_BOUNDS.maxY);
        }
      }

      const c2d = new MockCanvas2DGraphics();
      pool.render(c2d, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(c2d.polys.length).toBeGreaterThan(20);
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.nonFiniteCalls).toBe(0);

      for (const poly of c2d.polys) {
        expect(poly.points.length).toBeGreaterThanOrEqual(3);
        for (const pt of poly.points) {
          expect(pt.x).toBeGreaterThanOrEqual(HIGHWAY_BOUNDS.minX);
          expect(pt.x).toBeLessThanOrEqual(HIGHWAY_BOUNDS.maxX);
          expect(pt.y).toBeGreaterThanOrEqual(HIGHWAY_BOUNDS.minY);
          expect(pt.y).toBeLessThanOrEqual(HIGHWAY_BOUNDS.maxY);
        }
      }
    });

    it('emits 0 draw calls for invalid clipBounds or completely off-bounds knockbacks', () => {
      const pool = new KnockbackAfterimagePool();
      pool.recordKnockback({ fromX: 270, fromY: 400, toX: 270, toY: 370, radius: 14 });

      const invalidBoundsList: TurretClipBounds[] = [
        { minX: 490, maxX: 50, minY: 66, maxY: 820 },
        { minX: 50, maxX: 50, minY: 66, maxY: 820 },
        { minX: 50, maxX: 490, minY: 820, maxY: 66 },
        { minX: Number.NaN, maxX: 490, minY: 66, maxY: 820 },
        { minX: 50, maxX: Number.POSITIVE_INFINITY, minY: 66, maxY: 820 },
      ];

      for (const bad of invalidBoundsList) {
        const wg = new MockWebGLGraphics();
        const c2d = new MockCanvas2DGraphics();
        pool.render(wg, bad, DEFAULT_ACCESSIBILITY);
        pool.render(c2d, bad, DEFAULT_ACCESSIBILITY);
        expect(wg.triangles).toHaveLength(0);
        expect(wg.fillStyleCalls).toBe(0);
        expect(c2d.polys).toHaveLength(0);
        expect(c2d.fillStyleCalls).toBe(0);
      }

      // Completely outside valid HIGHWAY_BOUNDS
      pool.reset();
      pool.recordKnockback({ fromX: 10, fromY: 400, toX: 10, toY: 370, radius: 10 });
      const wgOut = new MockWebGLGraphics();
      const c2dOut = new MockCanvas2DGraphics();
      pool.render(wgOut, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      pool.render(c2dOut, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(wgOut.triangles).toHaveLength(0);
      expect(wgOut.fillStyleCalls).toBe(0);
      expect(c2dOut.polys).toHaveLength(0);
      expect(c2dOut.fillStyleCalls).toBe(0);
    });

    it('fades smoothly and monotonically over lifetime without strobing', () => {
      const pool = new KnockbackAfterimagePool();
      pool.recordKnockback({ fromX: 270, fromY: 400, toX: 270, toY: 370, radius: 14 });

      const samplePeakAlpha = (): number => {
        const wg = new MockWebGLGraphics();
        pool.render(wg, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        return wg.triangles.reduce((m, t) => Math.max(m, t.alpha), 0);
      };

      const a0 = samplePeakAlpha();
      pool.update(40);
      const a1 = samplePeakAlpha();
      pool.update(50);
      const a2 = samplePeakAlpha();
      pool.update(60);
      const a3 = samplePeakAlpha();
      pool.update(100);
      const a4 = samplePeakAlpha();

      expect(a0).toBeGreaterThan(a1);
      expect(a1).toBeGreaterThan(a2);
      expect(a2).toBeGreaterThan(a3);
      expect(a3).toBeGreaterThan(0);
      expect(a4).toBe(0);
    });

    it('rejects overflow-inducing finite radius/coords, handles tiny radius & exact diagonal threshold, and avoids wasted fillStyle on clipped-out sub-primitives', () => {
      const pool = new KnockbackAfterimagePool();

      // Extreme finite radius or coord+pad that would overflow hull coordinates to Infinity must be rejected
      expect(
        pool.recordKnockback({ fromX: 270, fromY: 400, toX: 270, toY: 380, radius: 1.78e308 }),
      ).toBe(false);
      expect(
        pool.recordKnockback({
          fromX: Number.MAX_VALUE,
          fromY: 400,
          toX: Number.MAX_VALUE,
          toY: 380,
          radius: 1e307,
        }),
      ).toBe(false);
      expect(pool.activeCount).toBe(0);

      // Exact diagonal boundary (fromY - toY === minDist * 0.5) with large |dx| and tiny radius (0.01)
      expect(
        pool.recordKnockback({ fromX: 120, fromY: 400, toX: 260, toY: 397.5, radius: 0.01 }),
      ).toBe(true);
      expect(
        pool.recordKnockback({
          fromX: 200,
          fromY: 350,
          toX: 340,
          toY: 346,
          radius: 0.01,
          isBoss: true,
        }),
      ).toBe(true);

      const wgDiag = new MockWebGLGraphics();
      const c2dDiag = new MockCanvas2DGraphics();
      pool.render(wgDiag, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      pool.render(c2dDiag, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(wgDiag.triangles.length).toBeGreaterThan(0);
      expect(c2dDiag.polys.length).toBeGreaterThan(0);
      expect(wgDiag.nonFiniteCalls).toBe(0);
      expect(c2dDiag.nonFiniteCalls).toBe(0);
      expect(wgDiag.strokePathCalls).toBe(0);
      expect(c2dDiag.strokePathCalls).toBe(0);

      // Clipped-out skid streaks & ghost inner fill emit ZERO wasted fillStyle calls
      pool.reset();
      pool.recordKnockback({ fromX: 41, fromY: 400, toX: 41, toY: 370, radius: 10 });
      const wgEdge = new MockWebGLGraphics();
      const c2dEdge = new MockCanvas2DGraphics();
      pool.render(wgEdge, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      pool.render(c2dEdge, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      // Only the 3 outer rims overlap minX=50 -> 1 batched Pass-1 backing fillStyle + 3 Pass-2 rim fillStyles = 4; skids & inner fills emit 0
      expect(wgEdge.fillStyleCalls).toBe(4);
      expect(c2dEdge.fillStyleCalls).toBe(4);
      expect(wgEdge.triangles.every((t) => t.color !== KNOCKBACK_FILL_DEFAULT_HEX)).toBe(true);
      expect(c2dEdge.polys.every((p) => p.color !== KNOCKBACK_FILL_DEFAULT_HEX)).toBe(true);
    });

    it('sanitizes negative/out-of-range fillHex & rimHex and preserves custom fillHex parity & crit > redline > rimHex precedence', () => {
      const pool = new KnockbackAfterimagePool();

      // Negative and > 0xffffff hex must fall back to defaults instead of bit-wrapping to 0xffffff / 0x000000
      pool.recordKnockback({
        fromX: 270,
        fromY: 400,
        toX: 270,
        toY: 382,
        radius: 14,
        rimHex: -1,
        fillHex: -1,
      });
      const wgNeg = new MockWebGLGraphics();
      pool.render(wgNeg, HIGHWAY_BOUNDS, makeAccessibility(false, 1));
      const negGhostTris = wgNeg.triangles.slice(4);
      expect(negGhostTris.some((t) => t.color === KNOCKBACK_NORMAL_RIM_STEADY_HEX)).toBe(true);
      expect(negGhostTris.some((t) => t.color === KNOCKBACK_FILL_DEFAULT_HEX)).toBe(true);
      expect(negGhostTris.some((t) => t.color === 0xffffff)).toBe(false);

      // Out-of-range > 0xffffff fillHex also falls back to default
      pool.reset();
      pool.recordKnockback({
        fromX: 270,
        fromY: 400,
        toX: 270,
        toY: 382,
        radius: 14,
        fillHex: 0x1000000,
      });
      const wgOver = new MockWebGLGraphics();
      pool.render(wgOver, HIGHWAY_BOUNDS, makeAccessibility(false, 1));
      expect(wgOver.triangles.slice(4).some((t) => t.color === KNOCKBACK_FILL_DEFAULT_HEX)).toBe(
        true,
      );

      // Valid custom fillHex renders identically on WebGL and Canvas2D; isCrit overrides isRedline and rimHex
      pool.reset();
      const customFill = 0x2a1f3d;
      pool.recordKnockback({
        fromX: 270,
        fromY: 400,
        toX: 270,
        toY: 382,
        radius: 14,
        isCrit: true,
        isRedline: true,
        rimHex: 0x38bdf8,
        fillHex: customFill,
      });
      const wgCombo = new MockWebGLGraphics();
      const c2dCombo = new MockCanvas2DGraphics();
      pool.render(wgCombo, HIGHWAY_BOUNDS, makeAccessibility(false, 1));
      pool.render(c2dCombo, HIGHWAY_BOUNDS, makeAccessibility(false, 1));
      const wgComboFg = wgCombo.triangles.filter((t) => t.color !== KNOCKBACK_BACKING_HEX);
      const c2dComboFg = c2dCombo.polys.filter((p) => p.color !== KNOCKBACK_BACKING_HEX);
      expect(wgComboFg[0]!.color).toBe(KNOCKBACK_SKID_EMBER_STEADY_HEX);
      expect(c2dComboFg[0]!.color).toBe(KNOCKBACK_SKID_EMBER_STEADY_HEX);
      expect(wgComboFg.slice(4).some((t) => t.color === KNOCKBACK_CRIT_RIM_STEADY_HEX)).toBe(
        true,
      );
      expect(wgComboFg.slice(4).some((t) => t.color === customFill)).toBe(true);
      expect(c2dComboFg.slice(2).some((p) => p.color === customFill)).toBe(true);

      // Non-finite / out-of-range flashIntensity clamps cleanly to [0, 1]
      const wgNan = new MockWebGLGraphics();
      const wgHigh = new MockWebGLGraphics();
      pool.render(wgNan, HIGHWAY_BOUNDS, makeAccessibility(true, Number.NaN));
      pool.render(wgHigh, HIGHWAY_BOUNDS, makeAccessibility(true, 2.5));
      expect(wgNan.nonFiniteCalls).toBe(0);
      expect(wgNan.triangles.slice(4).some((t) => t.color === KNOCKBACK_CRIT_RIM_STEADY_HEX)).toBe(
        true,
      );
      expect(wgHigh.triangles.slice(4).some((t) => t.color === KNOCKBACK_CRIT_RIM_FLASH_HEX)).toBe(
        true,
      );
    });

    it('[Audit R16-3 & R16-2] emits 0 orphan fillStyle calls on clipped-empty edge/corner slots and renders 100% isomorphic WebGL/Canvas2D output straddling maxX=1e6 at x=999_998', () => {
      const triArea = (tris: readonly RecordedTriangle[]): number => {
        let total = 0;
        for (const t of tris) {
          total +=
            Math.abs((t.x1 - t.x0) * (t.y2 - t.y0) - (t.y1 - t.y0) * (t.x2 - t.x0)) * 0.5;
        }
        return total;
      };
      const polyArea = (polys: readonly RecordedPoly[]): number => {
        let total = 0;
        for (const p of polys) {
          const pts = p.points;
          if (pts.length < 3) continue;
          const p0 = pts[0]!;
          let area2 = 0;
          for (let i = 1; i < pts.length - 1; i += 1) {
            const a = pts[i]!;
            const b = pts[i + 1]!;
            area2 += (a.x - p0.x) * (b.y - p0.y) - (a.y - p0.y) * (b.x - p0.x);
          }
          total += Math.abs(area2) * 0.5;
        }
        return total;
      };

      // [R16-3] Corner-adjacent diagonal knockback whose skid AABB & ghost hull AABB both overlap
      // top-left corner (50, 74), yet all actual polygons clip strictly outside HIGHWAY_BOUNDS:
      // MUST emit 0 shapes AND 0 orphan fillStyle calls on both WebGL and Canvas2D.
      const pool = new KnockbackAfterimagePool();
      expect(
        pool.recordKnockback({ fromX: 40, fromY: 77, toX: 54, toY: 63, radius: 4 }),
      ).toBe(true);
      const wgCorner = new MockWebGLGraphics();
      const c2dCorner = new MockCanvas2DGraphics();
      pool.render(wgCorner, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      pool.render(c2dCorner, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(wgCorner.triangles).toHaveLength(0);
      expect(wgCorner.fillStyleCalls).toBe(0);
      expect(wgCorner.strokePathCalls).toBe(0);
      expect(wgCorner.nonFiniteCalls).toBe(0);
      expect(c2dCorner.polys).toHaveLength(0);
      expect(c2dCorner.fillStyleCalls).toBe(0);
      expect(c2dCorner.strokePathCalls).toBe(0);
      expect(c2dCorner.nonFiniteCalls).toBe(0);

      // [R16-2] High-coordinate boundary parity: clipBounds up to 1e6 with x=999_998 straddling maxX=1_000_000
      // (both vertical and diagonal knockback): WebGL & Canvas2D MUST produce 100% isomorphic coverage with
      // zero half-quad tearing or 1e6 vertex hard-drops.
      const highBounds: TurretClipBounds = {
        minX: 999_900,
        maxX: 1_000_000,
        minY: 74,
        maxY: 820,
      };
      for (const tc of [
        { label: 'vertical', fromX: 999_998, fromY: 420, toX: 999_998, toY: 380, radius: 16 },
        { label: 'diagonal', fromX: 999_998, fromY: 420, toX: 999_986, toY: 380, radius: 16 },
      ] as const) {
        pool.reset();
        expect(pool.recordKnockback({ ...tc, isCrit: true }), tc.label).toBe(true);
        const wgHigh = new MockWebGLGraphics();
        const c2dHigh = new MockCanvas2DGraphics();
        pool.render(wgHigh, highBounds, DEFAULT_ACCESSIBILITY);
        pool.render(c2dHigh, highBounds, DEFAULT_ACCESSIBILITY);

        expect(wgHigh.triangles.length, `${tc.label} wg tris`).toBeGreaterThan(0);
        expect(c2dHigh.polys.length, `${tc.label} c2d polys`).toBeGreaterThan(0);
        expect(wgHigh.fillStyleCalls, `${tc.label} fillStyle parity`).toBe(c2dHigh.fillStyleCalls);
        expect(wgHigh.strokePathCalls).toBe(0);
        expect(c2dHigh.strokePathCalls).toBe(0);
        expect(wgHigh.nonFiniteCalls).toBe(0);
        expect(c2dHigh.nonFiniteCalls).toBe(0);

        let wgMaxX = Number.NEGATIVE_INFINITY;
        for (const t of wgHigh.triangles) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(highBounds.minX);
            expect(x).toBeLessThanOrEqual(highBounds.maxX);
            if (x > wgMaxX) wgMaxX = x;
          }
          for (const y of [t.y0, t.y1, t.y2]) {
            expect(y).toBeGreaterThanOrEqual(highBounds.minY);
            expect(y).toBeLessThanOrEqual(highBounds.maxY);
          }
        }
        let c2dMaxX = Number.NEGATIVE_INFINITY;
        for (const p of c2dHigh.polys) {
          for (const pt of p.points) {
            expect(pt.x).toBeGreaterThanOrEqual(highBounds.minX);
            expect(pt.x).toBeLessThanOrEqual(highBounds.maxX);
            expect(pt.y).toBeGreaterThanOrEqual(highBounds.minY);
            expect(pt.y).toBeLessThanOrEqual(highBounds.maxY);
            if (pt.x > c2dMaxX) c2dMaxX = pt.x;
          }
        }
        expect(wgMaxX, `${tc.label} wg reaches maxX=1e6 without dropping right half`).toBeCloseTo(
          1_000_000,
          6,
        );
        expect(c2dMaxX, `${tc.label} c2d reaches maxX=1e6 without dropping right half`).toBeCloseTo(
          1_000_000,
          6,
        );
        expect(polyArea(c2dHigh.polys), `${tc.label} total area parity`).toBeCloseTo(
          triArea(wgHigh.triangles),
          3,
        );
        for (const hex of [KNOCKBACK_CRIT_RIM_FLASH_HEX, KNOCKBACK_FILL_DEFAULT_HEX]) {
          const wgLayer = wgHigh.triangles.filter((t) => t.color === hex);
          const c2dLayer = c2dHigh.polys.filter((p) => p.color === hex);
          expect(wgLayer.length, `${tc.label} wg 0x${hex.toString(16)}`).toBeGreaterThan(0);
          expect(c2dLayer.length, `${tc.label} c2d 0x${hex.toString(16)}`).toBeGreaterThan(0);
          expect(polyArea(c2dLayer), `${tc.label} area parity 0x${hex.toString(16)}`).toBeCloseTo(
            triArea(wgLayer),
            3,
          );
        }
      }

      // Beyond 1e6 clipBounds/coords still fail closed with 0 fillStyleCalls
      const wgOver = new MockWebGLGraphics();
      pool.render(wgOver, { ...highBounds, maxX: 1_000_001 }, DEFAULT_ACCESSIBILITY);
      expect(wgOver.triangles).toHaveLength(0);
      expect(wgOver.fillStyleCalls).toBe(0);
      expect(
        pool.recordKnockback({ fromX: 1_000_001, fromY: 420, toX: 1_000_001, toY: 380, radius: 16 }),
      ).toBe(false);
    });
  });

  describe('WCAG 1.4.11 contrast (>= 3.0:1 vs #25282f) & strict luminance monotonicity', () => {
    const variants: ReadonlyArray<{
      readonly label: string;
      readonly params: {
        readonly isCrit?: boolean;
        readonly isRedline?: boolean;
        readonly rimHex?: number;
      };
    }> = [
      { label: 'normal', params: {} },
      { label: 'crit', params: { isCrit: true } },
      { label: 'redline', params: { isRedline: true } },
      { label: 'custom dark rimHex (auto-lifted)', params: { rimHex: 0x050505 } },
      { label: 'custom cyan rimHex', params: { rimHex: 0x38bdf8 } },
      { label: 'crit + redline + custom rimHex', params: { isCrit: true, isRedline: true, rimHex: 0x38bdf8 } },
    ];

    const flashLevels = [0, 0.25, 0.5, 1.0] as const;

    for (const variant of variants) {
      it(`${variant.label}: meets WCAG >= 3.0:1 on peak rim & skid accents and is strictly luminance-monotonic across flash levels`, () => {
        const pool = new KnockbackAfterimagePool();
        pool.recordKnockback({
          fromX: 270,
          fromY: 400,
          toX: 270,
          toY: 370,
          radius: 14,
          ...variant.params,
        });

        const rimRawLums: number[] = [];
        const rimBlendedLums: number[] = [];
        const skidRawLums: number[] = [];
        const skidBlendedLums: number[] = [];

        let flashZeroRimColor = -1;
        let flashZeroRimAlpha = -1;
        let flashZeroSkidColor = -1;
        let flashZeroSkidAlpha = -1;

        for (const level of flashLevels) {
          const wg = new MockWebGLGraphics();
          const c2d = new MockCanvas2DGraphics();
          const acc = makeAccessibility(true, level);
          pool.render(wg, HIGHWAY_BOUNDS, acc);
          pool.render(c2d, HIGHWAY_BOUNDS, acc);

          // Pass-1 dark backing strictly precedes Pass-2 foregrounds (skids first, then ghost rims/fills)
          const wgFgTris = wg.triangles.filter((t) => t.color !== KNOCKBACK_BACKING_HEX);
          const c2dFgPolys = c2d.polys.filter((p) => p.color !== KNOCKBACK_BACKING_HEX);
          expect(wg.triangles[0]!.color).toBe(KNOCKBACK_BACKING_HEX);
          const skidTri = wgFgTris[0]!;
          const skidPoly = c2dFgPolys[0]!;
          expect(skidPoly.color).toBe(skidTri.color);
          expect(skidPoly.alpha).toBeCloseTo(skidTri.alpha, 8);

          // Leading ghost rim is the highest-alpha non-fill foreground ghost triangle
          const ghostRimTris = wgFgTris
            .slice(4)
            .filter((t) => t.color !== KNOCKBACK_FILL_DEFAULT_HEX);
          expect(ghostRimTris.length).toBeGreaterThan(0);
          const peakRimTri = ghostRimTris.reduce((best, cur) =>
            cur.alpha > best.alpha ? cur : best,
          );

          // WCAG 1.4.11 >= 3.0:1 against #25282f asphalt (both alpha-blended & raw)
          expect(
            contrastRatioHex(peakRimTri.color, peakRimTri.alpha, KNOCKBACK_ASPHALT_HEX),
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatioHex(peakRimTri.color, 1, KNOCKBACK_ASPHALT_HEX),
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatioHex(skidTri.color, skidTri.alpha, KNOCKBACK_ASPHALT_HEX),
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatioHex(skidTri.color, 1, KNOCKBACK_ASPHALT_HEX),
          ).toBeGreaterThanOrEqual(3.0);

          rimRawLums.push(hexRelLum(peakRimTri.color));
          rimBlendedLums.push(
            hexRelLum(blendOverBg(peakRimTri.color, peakRimTri.alpha, KNOCKBACK_ASPHALT_HEX)),
          );
          skidRawLums.push(hexRelLum(skidTri.color));
          skidBlendedLums.push(
            hexRelLum(blendOverBg(skidTri.color, skidTri.alpha, KNOCKBACK_ASPHALT_HEX)),
          );

          if (level === 0) {
            flashZeroRimColor = peakRimTri.color;
            flashZeroRimAlpha = peakRimTri.alpha;
            flashZeroSkidColor = skidTri.color;
            flashZeroSkidAlpha = skidTri.alpha;
          }
        }

        // Verify luminance monotonicity: lum(0%) <= lum(25%) <= lum(50%) <= lum(100%)
        for (let i = 1; i < flashLevels.length; i += 1) {
          expect(rimRawLums[i]!).toBeGreaterThanOrEqual(rimRawLums[i - 1]!);
          expect(rimBlendedLums[i]!).toBeGreaterThanOrEqual(rimBlendedLums[i - 1]!);
          expect(skidRawLums[i]!).toBeGreaterThanOrEqual(skidRawLums[i - 1]!);
          expect(skidBlendedLums[i]!).toBeGreaterThanOrEqual(skidBlendedLums[i - 1]!);
        }
        // And 100% is strictly brighter than 0%
        expect(rimBlendedLums[3]!).toBeGreaterThan(rimBlendedLums[0]!);
        expect(skidBlendedLums[3]!).toBeGreaterThan(skidBlendedLums[0]!);

        // flashEnabled: false with flashIntensity: 1.0 must match flashIntensity: 0 exactly
        const wgDisabled = new MockWebGLGraphics();
        pool.render(wgDisabled, HIGHWAY_BOUNDS, makeAccessibility(false, 1.0));
        const wgDisabledFg = wgDisabled.triangles.filter((t) => t.color !== KNOCKBACK_BACKING_HEX);
        const disabledSkid = wgDisabledFg[0]!;
        const disabledPeakRim = wgDisabledFg
          .slice(4)
          .filter((t) => t.color !== KNOCKBACK_FILL_DEFAULT_HEX)
          .reduce((best, cur) => (cur.alpha > best.alpha ? cur : best));

        expect(disabledSkid.color).toBe(flashZeroSkidColor);
        expect(disabledSkid.alpha).toBeCloseTo(flashZeroSkidAlpha, 8);
        expect(disabledPeakRim.color).toBe(flashZeroRimColor);
        expect(disabledPeakRim.alpha).toBeCloseTo(flashZeroRimAlpha, 8);
      });
    }
  });
});

// ---------------------------------------------------------------------------
// 2. HitRecoilController Tests
// ---------------------------------------------------------------------------

describe('HitRecoilController', () => {
  it('scales recoil & squash by hardness (soft vs armored) and enforces normal/crit/boss caps', () => {
    const ctrl = new HitRecoilController();
    const out = createHitRecoilOffsetScratch();

    // Soft grunt normal (h=0) -> 3.4px, squashY = 1 - 0.11 = 0.89
    expect(ctrl.trigger(1, -Math.PI / 2, 0, false, false)).toBe(true);
    ctrl.sampleInto(1, out);
    const softNormalMag = Math.hypot(out.offsetX, out.offsetY);
    expect(out.active).toBe(true);
    expect(out.offsetX).toBe(0);
    expect(out.offsetY).toBeCloseTo(-3.4, 5);
    expect(out.squashY).toBeCloseTo(0.89, 5);
    expect(out.squashX).toBeCloseTo(1 + 0.11 * 0.75, 5);

    // Soft grunt crit (h=0) -> 5.4px (<= MAX_HIT_RECOIL_PX 5.5), squashY = 0.85
    expect(ctrl.trigger(2, -Math.PI / 2, 0, true, false)).toBe(true);
    ctrl.sampleInto(2, out);
    const softCritMag = Math.hypot(out.offsetX, out.offsetY);
    expect(softCritMag).toBeCloseTo(5.4, 5);
    expect(softCritMag).toBeLessThanOrEqual(MAX_HIT_RECOIL_PX);
    expect(out.squashY).toBeCloseTo(0.85, 5);
    expect(out.squashX).toBeCloseTo(1 + 0.15 * 0.75, 5);

    // Armored grunt normal (h=0.95 -> damp = 0.316) -> ~1.0744px, squash <= 0.05
    expect(ctrl.trigger(3, -Math.PI / 2, 0.95, false, false)).toBe(true);
    ctrl.sampleInto(3, out);
    const armoredNormalMag = Math.hypot(out.offsetX, out.offsetY);
    expect(armoredNormalMag).toBeCloseTo(3.4 * 0.316, 4);
    expect(1 - out.squashY).toBeLessThanOrEqual(0.05);

    // Armored grunt crit (h=0.95 -> damp = 0.316) -> ~1.7064px, squash <= 0.05
    expect(ctrl.trigger(4, -Math.PI / 2, 0.95, true, false)).toBe(true);
    ctrl.sampleInto(4, out);
    const armoredCritMag = Math.hypot(out.offsetX, out.offsetY);
    expect(armoredCritMag).toBeCloseTo(5.4 * 0.316, 4);
    expect(1 - out.squashY).toBeLessThanOrEqual(0.05);

    // Boss normal (h=0) -> 2.2px, squash <= 0.06
    expect(ctrl.trigger(5, -Math.PI / 2, 0, false, true)).toBe(true);
    ctrl.sampleInto(5, out);
    const bossNormalMag = Math.hypot(out.offsetX, out.offsetY);
    expect(bossNormalMag).toBeCloseTo(2.2, 5);
    expect(bossNormalMag).toBeLessThanOrEqual(MAX_BOSS_HIT_RECOIL_PX);
    expect(1 - out.squashY).toBeLessThanOrEqual(0.06);

    // Boss crit (h=0) -> 3.2px (exact cap MAX_BOSS_HIT_RECOIL_PX), squash <= 0.06
    expect(ctrl.trigger(6, -Math.PI / 2, 0, true, true)).toBe(true);
    ctrl.sampleInto(6, out);
    const bossCritMag = Math.hypot(out.offsetX, out.offsetY);
    expect(bossCritMag).toBeCloseTo(MAX_BOSS_HIT_RECOIL_PX, 5);
    expect(1 - out.squashY).toBeLessThanOrEqual(0.06);

    // Armored boss crit (h=0.95 -> damp = 0.316) -> 3.2 * 0.316
    expect(ctrl.trigger(7, -Math.PI / 2, 0.95, true, true)).toBe(true);
    ctrl.sampleInto(7, out);
    const armoredBossCritMag = Math.hypot(out.offsetX, out.offsetY);
    expect(armoredBossCritMag).toBeCloseTo(3.2 * 0.316, 4);
    expect(1 - out.squashY).toBeLessThanOrEqual(0.06);

    // Hierarchy on sampled outputs: soft crit > soft normal > boss crit > boss normal > armored crit > armored normal > armored boss crit
    expect(softCritMag).toBeGreaterThan(softNormalMag);
    expect(softNormalMag).toBeGreaterThan(bossCritMag);
    expect(bossCritMag).toBeGreaterThan(bossNormalMag);
    expect(bossNormalMag).toBeGreaterThan(armoredCritMag);
    expect(armoredCritMag).toBeGreaterThan(armoredNormalMag);
    expect(armoredNormalMag).toBeGreaterThan(armoredBossCritMag);
    expect(ctrl.activeCount).toBe(7);
  });

  it('holds peak recoil during hitstop freeze (update(0)) and decays quadratically to rest', () => {
    const ctrl = new HitRecoilController();
    const out = createHitRecoilOffsetScratch();

    ctrl.trigger(10, -Math.PI / 2, 0, false, false); // duration = HIT_RECOIL_NORMAL_MS (95ms)
    ctrl.update(0);
    ctrl.update(-16);
    ctrl.update(Number.NaN);
    ctrl.update(Number.POSITIVE_INFINITY);

    ctrl.sampleInto(10, out);
    expect(out.active).toBe(true);
    expect(out.offsetY).toBeCloseTo(-3.4, 5);
    expect(out.squashY).toBeCloseTo(0.89, 5);

    // Halfway through duration: env = (1 - 0.5)^2 = 0.25
    ctrl.update(HIT_RECOIL_NORMAL_MS * 0.5);
    ctrl.sampleInto(10, out);
    expect(out.active).toBe(true);
    expect(out.offsetY).toBeCloseTo(-3.4 * 0.25, 5);
    expect(out.squashY).toBeCloseTo(1 - 0.11 * 0.25, 5);

    // Remaining half expires cleanly to rest
    ctrl.update(HIT_RECOIL_NORMAL_MS * 0.5);
    expect(ctrl.activeCount).toBe(0);
    ctrl.sampleInto(10, out);
    expect(out.active).toBe(false);
    expect(out.offsetX).toBe(0);
    expect(out.offsetY).toBe(0);
    expect(out.squashX).toBe(1);
    expect(out.squashY).toBe(1);
    expect(Object.is(out.offsetX, -0)).toBe(false);
    expect(Object.is(out.offsetY, -0)).toBe(false);
  });

  it('handles repeat hits on same target without downgrading peak magnitude or remaining duration', () => {
    const ctrl = new HitRecoilController();
    const out = createHitRecoilOffsetScratch();

    // Initial soft crit upward (5.4px, 120ms)
    ctrl.trigger(42, -Math.PI / 2, 0, true, false);
    // Immediate normal follow-up rightward (angle = 0): updates direction, preserves 5.4px, 0.15 squash & 120ms
    ctrl.trigger(42, 0, 0, false, false);
    ctrl.sampleInto(42, out);
    expect(out.offsetX).toBeCloseTo(5.4, 5);
    expect(out.offsetY).toBe(0);
    expect(out.squashY).toBeCloseTo(0.85, 5);

    // Still active after 100ms because 120ms crit duration was preserved
    ctrl.update(100);
    ctrl.sampleInto(42, out);
    expect(out.active).toBe(true);

    // Expires after remaining 20ms of the preserved HIT_RECOIL_CRIT_MS window
    ctrl.update(HIT_RECOIL_CRIT_MS - 100);
    expect(ctrl.activeCount).toBe(0);

    // After decay (remainingMag < 3.4px, remainingMs = 20ms), a normal follow-up refreshes to 3.4px & 95ms
    ctrl.trigger(42, -Math.PI / 2, 0, true, false);
    ctrl.update(100);
    ctrl.trigger(42, Math.PI, 0, false, false);
    ctrl.sampleInto(42, out);
    expect(out.offsetX).toBeCloseTo(-3.4, 5);
    expect(out.offsetY).toBe(0);
    expect(Object.is(out.offsetY, -0)).toBe(false);

    // Expires cleanly after full refreshed 95ms normal duration
    ctrl.update(HIT_RECOIL_NORMAL_MS);
    expect(ctrl.activeCount).toBe(0);
  });

  it('evicts the highest elapsed/duration ratio under mixed normal (95ms) and crit (120ms) churn', () => {
    const ctrl = new HitRecoilController();
    const out = createHitRecoilOffsetScratch();

    // Target 1: crit (120ms); Target 2: normal (95ms) — both start together, aged 50ms
    // Progress: target 1 = 50/120 = 41.7%, target 2 = 50/95 = 52.6% (more finished!)
    ctrl.trigger(1, -Math.PI / 2, 0, true, false);
    ctrl.trigger(2, -Math.PI / 2, 0, false, false);
    ctrl.update(50);

    // Fill remaining 94 slots (ids 3..96) fresh at elapsedMs = 0
    for (let id = 3; id <= MAX_HIT_RECOIL_ENTRIES; id += 1) {
      ctrl.trigger(id, -Math.PI / 2, 0, id % 2 === 0, false);
    }
    expect(ctrl.activeCount).toBe(MAX_HIT_RECOIL_ENTRIES);

    // High-churn insertions at capacity: first must evict target 2 (52.6%), second must evict target 1 (41.7%)
    ctrl.trigger(97, 0, 0, false, false);
    expect(ctrl.activeCount).toBe(MAX_HIT_RECOIL_ENTRIES);
    expect(ctrl.sampleInto(2, out).active).toBe(false);
    expect(ctrl.sampleInto(1, out).active).toBe(true);
    expect(ctrl.sampleInto(97, out).active).toBe(true);

    ctrl.trigger(98, 0, 0, false, false);
    expect(ctrl.activeCount).toBe(MAX_HIT_RECOIL_ENTRIES);
    expect(ctrl.sampleInto(1, out).active).toBe(false);
    expect(ctrl.sampleInto(98, out).active).toBe(true);
  });

  it('enforces MAX_HIT_RECOIL_ENTRIES by evicting the most-finished entry', () => {
    const ctrl = new HitRecoilController();
    const out = createHitRecoilOffsetScratch();

    // Insert target 1 first and age it by 60ms (~63% finished)
    ctrl.trigger(1, -Math.PI / 2, 0, false, false);
    ctrl.update(60);

    // Fill remaining 95 slots (ids 2..96) at elapsedMs = 0
    for (let id = 2; id <= MAX_HIT_RECOIL_ENTRIES; id += 1) {
      ctrl.trigger(id, -Math.PI / 2, 0, false, false);
    }
    expect(ctrl.activeCount).toBe(MAX_HIT_RECOIL_ENTRIES);

    // Updating an existing target at capacity must NOT evict anyone
    ctrl.trigger(96, 0, 0, true, false);
    expect(ctrl.activeCount).toBe(MAX_HIT_RECOIL_ENTRIES);
    expect(ctrl.sampleInto(1, out).active).toBe(true);

    // Triggering brand new target 97 must evict id=1 (highest elapsed/duration progress)
    ctrl.trigger(97, -Math.PI / 2, 0, false, false);
    expect(ctrl.activeCount).toBe(MAX_HIT_RECOIL_ENTRIES);
    expect(ctrl.sampleInto(1, out).active).toBe(false);
    expect(ctrl.sampleInto(97, out).active).toBe(true);
    expect(ctrl.sampleInto(2, out).active).toBe(true);
  });

  it('supports clearTarget, reset, targetId=0, and guards non-finite inputs cleanly', () => {
    const ctrl = new HitRecoilController();
    const out = createHitRecoilOffsetScratch();

    // Non-finite targetId rejected
    expect(ctrl.trigger(Number.NaN, 0, 0)).toBe(false);
    expect(ctrl.trigger(Number.POSITIVE_INFINITY, 0, 0)).toBe(false);
    expect(ctrl.activeCount).toBe(0);

    // targetId = 0 with NaN impactAngle & NaN hardness defaults cleanly to upward (-PI/2) & soft (h=0)
    expect(ctrl.trigger(0, Number.NaN, Number.NaN)).toBe(true);
    ctrl.sampleInto(0, out);
    expect(out.active).toBe(true);
    expect(out.offsetX).toBe(0);
    expect(out.offsetY).toBeCloseTo(-3.4, 5);
    expect(Object.is(out.offsetX, -0)).toBe(false);

    // clearTarget removes only specified target
    ctrl.trigger(7, 0, 0);
    expect(ctrl.activeCount).toBe(2);
    ctrl.clearTarget(0);
    expect(ctrl.activeCount).toBe(1);
    expect(ctrl.sampleInto(0, out).active).toBe(false);
    expect(ctrl.sampleInto(7, out).active).toBe(true);

    // Non-finite clearTarget/sampleInto are safe no-ops
    ctrl.clearTarget(Number.NaN);
    ctrl.sampleInto(Number.NaN, out);
    expect(out.active).toBe(false);

    // reset clears remaining entries and recycles cleanly
    ctrl.reset();
    expect(ctrl.activeCount).toBe(0);
    expect(ctrl.sampleInto(7, out).active).toBe(false);
  });

  it('maintains open-addressed TypedArray integrity across 2500+ churn cycles and aligns downward blade recoil upward on knockback (P1-4 & P2-2)', () => {
    const ctrl = new HitRecoilController();
    const out = createHitRecoilOffsetScratch();

    // Heavy churn: insert, overwrite, clearTarget, expire, and evict across > 2500 unique IDs
    for (let id = 1; id <= 2500; id += 1) {
      expect(ctrl.trigger(id, -Math.PI / 2, (id % 5) * 0.2, id % 3 === 0, id % 17 === 0)).toBe(true);
      if (id % 7 === 0) {
        ctrl.clearTarget(id - 3);
      }
      if (id % 11 === 0) {
        ctrl.update(16);
      }
      expect(ctrl.activeCount).toBeLessThanOrEqual(MAX_HIT_RECOIL_ENTRIES);
      expect(ctrl.sampleInto(id, out).active).toBe(true);
    }

    // All surviving entries expire cleanly to 0
    ctrl.update(HIT_RECOIL_CRIT_MS + 10);
    expect(ctrl.activeCount).toBe(0);

    // P2-2: Downward returning-blade angle (+PI/2) flips upward when physical knockback occurs
    ctrl.trigger(500, Math.PI / 2, 0, false, false);
    ctrl.sampleInto(500, out);
    expect(out.offsetY).toBeGreaterThan(0);
    ctrl.ensureUpwardDirection(500);
    ctrl.sampleInto(500, out);
    expect(out.offsetY).toBeLessThan(0);

    // Reject fractional / out-of-int32 target IDs cleanly
    expect(ctrl.trigger(1.5, 0, 0)).toBe(false);
    expect(ctrl.trigger(3_000_000_000, 0, 0)).toBe(false);

    // Edge int32 target IDs: INT32_MIN (-2147483648) and -0 work cleanly; ensureUpwardDirection is safe on upward/invalid IDs
    expect(ctrl.trigger(-2147483648, -Math.PI / 2, 0, false, false)).toBe(true);
    expect(ctrl.sampleInto(-2147483648, out).active).toBe(true);
    expect(out.offsetY).toBeLessThan(0);
    ctrl.ensureUpwardDirection(-2147483648); // already upward -> stays upward
    expect(ctrl.sampleInto(-2147483648, out).offsetY).toBeLessThan(0);
    ctrl.ensureUpwardDirection(Number.NaN); // invalid ID -> safe no-op
    ctrl.ensureUpwardDirection(999999); // missing ID -> safe no-op
    expect(ctrl.trigger(-0, 0, 0, false, false)).toBe(true);
    expect(ctrl.sampleInto(0, out).active).toBe(true);
    ctrl.clearTarget(-2147483648);
    ctrl.clearTarget(-0);
    expect(ctrl.sampleInto(-2147483648, out).active).toBe(false);
    expect(ctrl.sampleInto(0, out).active).toBe(false);
  });

  it('[Audit R16-4] guards HitRecoilController update(dtMs > 1e6) and trigger(1e308 impactAngle / hardness) fail-closed identically to KnockbackAfterimagePool', () => {
    const ctrl = new HitRecoilController();
    const out = createHitRecoilOffsetScratch();

    // 1. Corrupted dtMs (1e6 + 1, 1e308, Number.MAX_VALUE) MUST fail closed to 0, preserving activeCount & peak recoil
    expect(ctrl.trigger(101, -Math.PI / 2, 0, false, false)).toBe(true);
    for (const badDt of [1e6 + 1, 1e12, 1e308, Number.MAX_VALUE]) {
      ctrl.update(badDt);
      expect(ctrl.activeCount, `update(${String(badDt)}) must not clear active entries`).toBe(1);
      ctrl.sampleInto(101, out);
      expect(out.active).toBe(true);
      expect(out.offsetY, `update(${String(badDt)}) preserves peak recoil`).toBeCloseTo(-3.4, 5);
    }

    // Valid large dt <= 1e6 still expires cleanly
    ctrl.update(1e6);
    expect(ctrl.activeCount).toBe(0);

    // 2. Out-of-bounds impactAngle (|angle| > 1e6) MUST fall back to safe default upward direction (0, -1)
    for (const badAngle of [1e6 + 1, -(1e6 + 1), 1e308, -1e308, Number.MAX_VALUE]) {
      ctrl.reset();
      expect(ctrl.trigger(202, badAngle, 0, false, false)).toBe(true);
      ctrl.sampleInto(202, out);
      expect(out.active).toBe(true);
      expect(out.offsetX, `impactAngle=${String(badAngle)} falls back to dirX=0`).toBe(0);
      expect(out.offsetY, `impactAngle=${String(badAngle)} falls back to dirY=-1`).toBeCloseTo(-3.4, 5);
    }

    // 3. Out-of-bounds hardness (|hardness| > 1e6) MUST fail closed to hardness=0 (NOT full-armor 1.0 damping)
    for (const badHardness of [1e6 + 1, -(1e6 + 1), 1e308, -1e308, Number.MAX_VALUE]) {
      ctrl.reset();
      expect(ctrl.trigger(303, -Math.PI / 2, badHardness, false, false)).toBe(true);
      ctrl.sampleInto(303, out);
      expect(out.active).toBe(true);
      expect(out.offsetY, `hardness=${String(badHardness)} fails closed to h=0 (full 3.4px recoil)`).toBeCloseTo(
        -3.4,
        5,
      );
      expect(out.squashY, `hardness=${String(badHardness)} fails closed to h=0 (0.89 squashY)`).toBeCloseTo(
        0.89,
        5,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Pure Module Isolation Check
// ---------------------------------------------------------------------------

describe('knockbackFeedback module isolation', () => {
  it('contains zero Phaser, DOM, Canvas, Map, or nondeterministic runtime calls', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/render/knockbackFeedback.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/\bphaser\b/i);
    expect(source).not.toMatch(/\bwindow\b/);
    expect(source).not.toMatch(/\bdocument\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bperformance\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bstrokePath\s*\(/);
    expect(source).not.toMatch(/\bnew\s+Map\b/);
  });
});
