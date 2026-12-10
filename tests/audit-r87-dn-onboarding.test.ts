import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  OnboardingFlowController,
} from '../src/game/onboardingFlow.ts';
import {
  ONBOARDING_ROAD_GUIDE_Y,
  ONBOARDING_TOUCH_COLORS,
  drawOnboardingCue,
} from '../src/game/onboardingTouchRenderer.ts';
import {
  DamageNumberPool,
  DenseDamageAggregator,
  countDamageNumberOverlaps,
  type GraphicsLike,
  type RenderRoadBounds,
} from '../src/render/index.ts';
import { ROAD_LEFT, ROAD_RIGHT, TURRET_X, WORLD_HEIGHT, WORLD_WIDTH } from '../src/sim/constants.ts';

const BOSS_WARNING_ROAD_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 782,
  orientation: 'vertical',
};

const DARK_BACKING_HEX = 0x0d1015;

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-12) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function pointStrictlyInsideTriangle(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): boolean {
  const d1 = (px - x1) * (y0 - y1) - (x0 - x1) * (py - y1);
  const d2 = (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2);
  const d3 = (px - x0) * (y2 - y0) - (x2 - x0) * (py - y0);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos) && Math.abs(d1) > 1e-6 && Math.abs(d2) > 1e-6 && Math.abs(d3) > 1e-6;
}

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

class StrictAuditRecorder implements GraphicsLike {
  readonly rects: RecordedRect[] = [];
  readonly tris: RecordedTri[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  forbiddenCalls = 0;
  private fillColor = 0;
  private fillAlpha = 1;
  private order = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(): this {
    this.forbiddenCalls += 1;
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      order: this.order++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.tris.push({
      order: this.order++,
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
  }

  beginPath(): this {
    this.forbiddenCalls += 1;
    return this;
  }

  moveTo(): this {
    this.forbiddenCalls += 1;
    return this;
  }

  lineTo(): this {
    this.forbiddenCalls += 1;
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls += 1;
    return this;
  }
}

interface PoolSlotDebug {
  active: boolean;
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  sepOffsetX: number;
  sepOffsetY: number;
  driftVx: number;
  rendered: boolean;
}

describe('[R87-F4 · P1] DamageNumberPool zero-overlap resolution under Boss Warning narrow bounds with <=145px standard-popup cap', () => {
  it('closes [R26-3] Test A (6 wide 1803×46 crits + 6 mob-anchored normals + frames 2 & 5 wide crit bursts) with 0 overlaps and <=145px single-frame jumps', () => {
    const poolA = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false },
      20261181,
      BOSS_WARNING_ROAD_BOUNDS,
    );

    const targets = new Map<string, { x: number; y: number }>();
    for (let i = 0; i < 6; i += 1) {
      poolA.spawn({
        x: 270,
        y: 340 + i * 35,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
        revealDelayMs: 0,
      });
    }
    for (let i = 0; i < 6; i += 1) {
      const id = `mob-${i}`;
      const tx = 160 + (i % 2) * 215;
      const ty = 370 + Math.floor(i / 2) * 85;
      targets.set(id, { x: tx, y: ty });
      poolA.spawn({
        x: tx,
        y: ty - 30,
        damage: 75,
        isCrit: false,
        armorMitigated: false,
        targetId: id,
        entityX: tx,
        entityY: ty,
        entityRadius: 16,
        revealDelayMs: 0,
      });
    }

    let prevPos = new Map(poolA.getActiveView().map((item) => [item.id, { x: item.x, y: item.y }]));
    let maxStdJump = 0;
    let maxRenderedWideJump = 0;
    let maxOverlaps = countDamageNumberOverlaps(poolA.getActiveView());

    for (let f = 0; f < 6; f += 1) {
      for (const pos of targets.values()) {
        pos.y += 4;
      }
      poolA.syncTargetPositions((id) => targets.get(id) ?? null);
      if (f === 2 || f === 5) {
        poolA.spawnBatch(
          [
            {
              x: f === 2 ? 165 : 375,
              y: f === 2 ? 360 : 440,
              damage: 1803,
              isCrit: true,
              armorMitigated: false,
              badgeSuffix: '×46',
              revealDelayMs: 0,
            },
          ],
          true,
        );
      }
      poolA.update(16.667);
      const view = poolA.getActiveView();
      const ov = countDamageNumberOverlaps(view);
      if (ov > maxOverlaps) maxOverlaps = ov;

      const nextPos = new Map<number, { x: number; y: number }>();
      for (const item of view) {
        expect(item.x - item.boxWidth * 0.5).toBeGreaterThanOrEqual(BOSS_WARNING_ROAD_BOUNDS.left - 1e-3);
        expect(item.x + item.boxWidth * 0.5).toBeLessThanOrEqual(BOSS_WARNING_ROAD_BOUNDS.right + 1e-3);
        expect(item.y - item.boxHeight * 0.5).toBeGreaterThanOrEqual(BOSS_WARNING_ROAD_BOUNDS.top - 1e-3);
        expect(item.y + item.boxHeight * 0.5).toBeLessThanOrEqual(BOSS_WARNING_ROAD_BOUNDS.bottom + 1e-3);

        const prev = prevPos.get(item.id);
        if (prev !== undefined) {
          const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
          if (item.boxWidth <= 125) {
            if (jump > maxStdJump) maxStdJump = jump;
          } else if (jump > maxRenderedWideJump) {
            maxRenderedWideJump = jump;
          }
        }
        nextPos.set(item.id, { x: item.x, y: item.y });
      }
      prevPos = nextPos;
    }

    expect(maxOverlaps, `R87-F4 Test A overlaps (${maxOverlaps}) must be 0`).toBe(0);
    expect(maxStdJump, `R87-F4 Test A std jump (${maxStdJump.toFixed(1)}px) <= 145px`).toBeLessThanOrEqual(145);
    expect(
      maxRenderedWideJump,
      `R87-F4 Test A rendered wide jump (${maxRenderedWideJump.toFixed(1)}px) <= 145px`,
    ).toBeLessThanOrEqual(145);
  });

  it('keeps [R26-3] Test B (120 dense frames @ 25 hits/f, 25% crit, handoffEnabled=true) at 0 overlaps and <=145px standard-popup jump', () => {
    const aggregator = new DenseDamageAggregator({
      backpressureThreshold: 10,
      backpressureWindowMs: 210,
    });
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: true },
      20261130,
      BOSS_WARNING_ROAD_BOUNDS,
    );

    let prevPos = new Map<number, { x: number; y: number }>();
    let maxStdJump = 0;
    let maxOverlaps = 0;

    for (let frame = 0; frame < 120; frame += 1) {
      for (let h = 0; h < 25; h += 1) {
        const idx = frame * 25 + h;
        const isCrit = h % 4 === 0;
        const x = 110 + ((idx * 73 + h * 29) % 321);
        const y = 310 + ((idx * 97 + h * 41) % 391);
        const damage = isCrit ? 96 + (h % 5) * 19 : 26 + (h % 6) * 5;
        aggregator.enqueue({
          x,
          y,
          damage,
          isCrit,
          armorMitigated: false,
          revealDelayMs: isCrit ? 36 : 24,
          bounds: BOSS_WARNING_ROAD_BOUNDS,
        });
      }
      const total = pool.getActiveCount() + pool.getPendingCount();
      const batch = aggregator.flush(16.667, total);
      if (batch.length > 0) {
        pool.spawnBatch(batch, true);
      }
      pool.update(16.667);
      const view = pool.getActiveView();
      const ov = countDamageNumberOverlaps(view);
      if (ov > maxOverlaps) maxOverlaps = ov;

      const nextPos = new Map<number, { x: number; y: number }>();
      for (const item of view) {
        const prev = prevPos.get(item.id);
        if (prev !== undefined && item.boxWidth <= 125) {
          const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
          if (jump > maxStdJump) maxStdJump = jump;
        }
        nextPos.set(item.id, { x: item.x, y: item.y });
      }
      prevPos = nextPos;
    }

    expect(maxOverlaps, `R87-F4 Test B overlaps (${maxOverlaps}) must be 0`).toBe(0);
    expect(maxStdJump, `R87-F4 Test B std jump (${maxStdJump.toFixed(1)}px) <= 145px`).toBeLessThanOrEqual(145);
  });

  it('resolves midline ultra-wide 203×77 crit diagonal pocket (140.54px to wall-hug adjacent row) in BOSS_WARNING_ROAD_BOUNDS with 0 overlaps and <=145px jump', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268701,
      BOSS_WARNING_ROAD_BOUNDS,
    );

    // Block vertical column at midline x=270 directly above (450-81=369) & below (450+81=531) with
    // wide plates at both walls except leaving (384.5, 531.5) open at exact 140.54px diagonal from (270, 450)!
    const midA = pool.spawn({
      x: 270,
      y: 450,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
    });
    const midB = pool.spawn({
      x: 270,
      y: 369,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
    });
    const blkTopL = pool.spawn({
      x: 155.5,
      y: 368.5,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
    });
    const blkTopR = pool.spawn({
      x: 384.5,
      y: 368.5,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
    });
    const blkBotL = pool.spawn({
      x: 155.5,
      y: 531.5,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
    });
    // Standard popup anchored nearby to ensure its jump remains strictly <= 145px
    const stdPop = pool.spawn({
      x: 155.5,
      y: 620,
      damage: 75,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r87-std-mob',
      entityX: 155.5,
      entityY: 650,
      entityRadius: 16,
    });

    pool.update(33);
    pool.getActiveView();

    const internals = pool as unknown as { slots: PoolSlotDebug[] };
    const pin = (id: number, x: number, y: number): void => {
      const s = internals.slots.find((sl) => sl.active && sl.id === id)!;
      s.x = x;
      s.y = y;
      s.startX = x;
      s.startY = y;
      s.sepOffsetX = 0;
      s.sepOffsetY = 0;
      s.driftVx = 0;
    };
    pin(midA.id, 270, 450);
    pin(midB.id, 270, 450);
    pin(blkTopL.id, 155.5, 368.5);
    pin(blkTopR.id, 384.5, 368.5);
    pin(blkBotL.id, 155.5, 531.5);
    pin(stdPop.id, 155.5, 620);

    const beforeMap = new Map(
      internals.slots.filter((s) => s.active).map((s) => [s.id, { x: s.x, y: s.y }]),
    );

    pool.update(16.667);
    const view = pool.getActiveView();
    expect(countDamageNumberOverlaps(view), 'midline diagonal escape must reach 0 overlaps').toBe(0);

    for (const item of view) {
      const prev = beforeMap.get(item.id);
      if (prev !== undefined) {
        const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
        expect(
          jump,
          `id=${item.id} (${item.text}) jump=${jump.toFixed(2)}px must stay <= 145px`,
        ).toBeLessThanOrEqual(145);
      }
    }
  });
});

describe('[R87-F3 · P1] onboardingTouchRenderer Step 1 road_aim chevrons & center pip Pass-0 dark backing', () => {
  it('merges 2 chevron dark backing tris (>=1.8px per-edge margin) + center pip dark backing rect (cx-4,cy-7,8,14) into Pass-0 fillStyle(0x0d1015, 0.84) before all foreground draws, achieving WCAG >= 4.0:1 across centerline dash, #bc8025, and #FFFDF7', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/game/onboardingTouchRenderer.ts'),
      'utf8',
    );
    expect(source.split(/\r?\n/).length, 'onboardingTouchRenderer.ts <= 340 lines').toBeLessThanOrEqual(340);

    const ctrl = new OnboardingFlowController({ initialProgress: DEFAULT_ONBOARDING_PROGRESS });
    const cy = ONBOARDING_ROAD_GUIDE_Y;

    // 0. Sanity-check unbacked audit baseline on centerline ochre dash, #bc8025, and #FFFDF7 (all fail WCAG 3.0:1)
    const centerDashRgb = blendFloat(unpackHex(0xb98939), 0.45, unpackHex(0x25282f));
    const steadyChevronRgb = unpackHex(ONBOARDING_TOUCH_COLORS.aimChevronSteady);
    const unbackedCenterCR = contrastRatio(
      rgbLum(blendFloat(steadyChevronRgb, 0.84, centerDashRgb)),
      rgbLum(centerDashRgb),
    );
    expect(unbackedCenterCR).toBeLessThan(3.0);

    const surfaces = [
      { label: 'centerline ochre dash (0xb98939@0.45 over #25282f)', rgb: centerDashRgb, minCR: 5.5 },
      { label: 'defense hazard stripe #bc8025', rgb: unpackHex(0xbc8025), minCR: 5.0 },
      { label: 'pure bright surface #FFFDF7', rgb: unpackHex(0xfffdf7), minCR: 4.0 },
      { label: 'bright lane marking #4e5460', rgb: unpackHex(0x4e5460), minCR: 5.5 },
      { label: 'asphalt #25282f', rgb: unpackHex(0x25282f), minCR: 6.0 },
    ] as const;

    const flashCases = [
      { label: 'flash-OFF', flashEnabled: false, flashIntensity: 1 },
      { label: '0%', flashEnabled: true, flashIntensity: 0 },
      { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1 },
    ] as const;

    const prevLumBySurf = surfaces.map(() => -1);

    for (const fc of flashCases) {
      const view = ctrl.getViewState({
        phase: 'combat',
        isTouchMode: true,
        visualTimeMs: 250,
        flashEnabled: fc.flashEnabled,
        flashIntensity: fc.flashIntensity,
      });
      const cx = TURRET_X + Math.max(-120, Math.min(120, view.aimGuideOffset));

      const rec = new StrictAuditRecorder();
      drawOnboardingCue(rec, {
        view,
        bossBarActive: false,
        flashEnabled: fc.flashEnabled,
        flashIntensity: fc.flashIntensity,
        deferBanner: true,
        showRoadHint: false,
      });

      expect(rec.strokePathCalls, `${fc.label}: zero strokePath`).toBe(0);
      expect(rec.forbiddenCalls, `${fc.label}: zero forbidden calls`).toBe(0);
      // Exactly 3 fillStyle calls total (Pass-0 dark backing + Pass-1 aimTrack + Pass-2 aimChevron — ZERO extra fillStyle!)
      expect(rec.fillStyleCalls, `${fc.label}: merged Pass-0 uses exactly 3 fillStyle calls`).toBe(3);

      const backRects = rec.rects.filter((r) => r.color === DARK_BACKING_HEX);
      const trackFgRects = rec.rects.filter((r) => r.color === ONBOARDING_TOUCH_COLORS.aimTrack);
      const pipFgRects = rec.rects.filter(
        (r) => r.color !== DARK_BACKING_HEX && r.color !== ONBOARDING_TOUCH_COLORS.aimTrack,
      );
      const backTris = rec.tris.filter((t) => t.color === DARK_BACKING_HEX);
      const fgTris = rec.tris.filter((t) => t.color !== DARK_BACKING_HEX);

      // Exact primitive counts: 4 dark backing rects (3 track + 1 pip), 3 track fg rects, 1 pip fg rect, 2 dark backing tris, 2 fg chevron tris
      expect(backRects, `${fc.label}: 4 Pass-0 dark backing rects`).toHaveLength(4);
      expect(trackFgRects, `${fc.label}: 3 aimTrack fg rects`).toHaveLength(3);
      expect(pipFgRects, `${fc.label}: 1 center pip fg rect`).toHaveLength(1);
      expect(backTris, `${fc.label}: 2 Pass-0 dark backing chevron tris`).toHaveLength(2);
      expect(fgTris, `${fc.label}: 2 fg chevron tris`).toHaveLength(2);

      // Strict 2-pass painter's order: ALL Pass-0 dark backing primitives strictly before ALL foreground primitives
      const maxBackOrder = Math.max(
        ...backRects.map((r) => r.order),
        ...backTris.map((t) => t.order),
      );
      const minFgOrder = Math.min(
        ...trackFgRects.map((r) => r.order),
        ...pipFgRects.map((r) => r.order),
        ...fgTris.map((t) => t.order),
      );
      expect(maxBackOrder, `${fc.label}: Pass-0 backing strictly before all foreground`).toBeLessThan(minFgOrder);

      // Verify Pass-0 alpha === 0.84 on all backing rects & tris
      for (const r of backRects) expect(r.alpha).toBeCloseTo(0.84, 6);
      for (const t of backTris) expect(t.alpha).toBeCloseTo(0.84, 6);

      // Verify center pip dark backing rect wraps foreground (cx-2, cy-5, 4, 10) with +2px on all 4 sides -> (cx-4, cy-7, 8, 14)
      const pipFg = pipFgRects[0]!;
      const pipBack = backRects[3]!;
      expect(pipFg.x).toBeCloseTo(cx - 2, 6);
      expect(pipFg.y).toBeCloseTo(cy - 5, 6);
      expect(pipFg.w).toBe(4);
      expect(pipFg.h).toBe(10);
      expect(pipBack.x).toBeCloseTo(cx - 4, 6);
      expect(pipBack.y).toBeCloseTo(cy - 7, 6);
      expect(pipBack.w).toBe(8);
      expect(pipBack.h).toBe(14);

      // Verify each backing triangle strictly encloses its foreground chevron triangle with >= 1.8px clearance on all 3 edges
      for (let i = 0; i < 2; i += 1) {
        const bk = backTris[i]!;
        const fg = fgTris[i]!;
        const fgVerts: ReadonlyArray<readonly [number, number]> = [
          [fg.x0, fg.y0],
          [fg.x1, fg.y1],
          [fg.x2, fg.y2],
        ];
        for (const [vx, vy] of fgVerts) {
          expect(
            pointStrictlyInsideTriangle(vx, vy, bk.x0, bk.y0, bk.x1, bk.y1, bk.x2, bk.y2),
            `${fc.label} chevron[${i}] vertex (${vx.toFixed(1)},${vy.toFixed(1)}) strictly inside backing tri`,
          ).toBe(true);
          const d01 = pointToSegmentDist(vx, vy, bk.x0, bk.y0, bk.x1, bk.y1);
          const d12 = pointToSegmentDist(vx, vy, bk.x1, bk.y1, bk.x2, bk.y2);
          const d20 = pointToSegmentDist(vx, vy, bk.x2, bk.y2, bk.x0, bk.y0);
          expect(
            Math.min(d01, d12, d20),
            `${fc.label} chevron[${i}] vertex margin >= 1.8px`,
          ).toBeGreaterThanOrEqual(1.79);
        }
        // Inside highway & viewport bounds
        expect(Math.min(bk.x0, bk.x1, bk.x2)).toBeGreaterThanOrEqual(ROAD_LEFT);
        expect(Math.max(bk.x0, bk.x1, bk.x2)).toBeLessThanOrEqual(ROAD_RIGHT);
        expect(Math.min(bk.y0, bk.y1, bk.y2)).toBeGreaterThanOrEqual(0);
        expect(Math.max(bk.y0, bk.y1, bk.y2)).toBeLessThanOrEqual(WORLD_HEIGHT);
      }
      expect(pipBack.x).toBeGreaterThanOrEqual(0);
      expect(pipBack.x + pipBack.w).toBeLessThanOrEqual(WORLD_WIDTH);

      // WCAG 1.4.11 >= 4.0:1 (float & 8-bit) across all 5 surfaces + strict flash monotonicity
      const backRgb = unpackHex(DARK_BACKING_HEX);
      const fgRgb = unpackHex(fgTris[0]!.color);
      const backAlpha = backTris[0]!.alpha;
      const fgAlpha = fgTris[0]!.alpha;
      expect(pipFg.color).toBe(fgTris[0]!.color);
      expect(pipFg.alpha).toBeCloseTo(fgAlpha, 6);

      for (let sIdx = 0; sIdx < surfaces.length; sIdx += 1) {
        const surf = surfaces[sIdx]!;
        const surf8: RgbTuple = [Math.round(surf.rgb[0]), Math.round(surf.rgb[1]), Math.round(surf.rgb[2])];

        const bkF = blendFloat(backRgb, backAlpha, surf.rgb);
        const bk8 = blend8Bit(backRgb, backAlpha, surf8);
        const fgF = blendFloat(fgRgb, fgAlpha, bkF);
        const fg8 = blend8Bit(fgRgb, fgAlpha, bk8);

        const crF = contrastRatio(rgbLum(fgF), rgbLum(bkF));
        const cr8 = contrastRatio(rgbLum(fg8), rgbLum(bk8));

        expect(crF, `${fc.label} float CR over ${surf.label}`).toBeGreaterThanOrEqual(surf.minCR);
        expect(cr8, `${fc.label} 8-bit CR over ${surf.label}`).toBeGreaterThanOrEqual(surf.minCR);

        if (fc.flashEnabled) {
          const lumF = rgbLum(fgF);
          if (prevLumBySurf[sIdx]! >= 0) {
            expect(lumF, `${fc.label} monotonic over ${surf.label}`).toBeGreaterThanOrEqual(
              prevLumBySurf[sIdx]! - 1e-12,
            );
          }
          prevLumBySurf[sIdx] = lumF;
        }
      }
    }
  });
});
