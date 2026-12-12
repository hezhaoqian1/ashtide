import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CanvasRenderer,
  DEFAULT_FEEL_CONFIG,
  DamageNumberPool,
  FeedbackPipeline,
  MAX_NON_BOSS_FLIPPED_BARS,
  PALETTE,
  countDamageNumberOverlaps,
  normalizeFeelConfig,
  type DamageNumberItem,
  type RenderRoadBounds,
  type RenderWorldSnapshot,
} from '../src/render/index.ts';

const DAMAGE_NUMBERS_SRC_PATH = resolve(process.cwd(), 'src/render/damageNumbers.ts');

const TOP_66_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

// Exact 20261206-1743-tide3-hit.png top-edge flippedBelow HP bar rect
const LIVE_FLIPPED_BAR = new Float64Array([167, 207, 89.5, 98.5]);

interface PoolSlotInternals {
  active: boolean;
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  sepOffsetX: number;
  sepOffsetY: number;
  driftVx: number;
  ageMs: number;
  rendered: boolean;
}

interface PoolInternals {
  slots: PoolSlotInternals[];
  collisionsDirty: boolean;
  nonBossFlippedBarCount: number;
  nonBossFlippedBarMaxY: number;
  nonBossFlippedBarRects: Float64Array;
}

function overlapsRect(
  item: DamageNumberItem,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    item.x + halfW > minX + 1e-4 &&
    item.x - halfW < maxX - 1e-4 &&
    item.y + halfH > minY + 1e-4 &&
    item.y - halfH < maxY - 1e-4
  );
}

function overlapsNonBossBody(
  item: DamageNumberItem,
  ex: number,
  ey: number,
  radius: number,
  topClearPx = 0,
  botClearPx = 0,
  barHalfW = 0,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  const hullR = radius + 2;
  let bodyHalfX = hullR;
  if (topClearPx > 0 || botClearPx > 0 || barHalfW > 0) {
    const inferredBar = Math.max(22, Math.ceil(radius * 1.125 + 1.5), barHalfW);
    bodyHalfX = Math.max(hullR, inferredBar);
  }
  const topPad = Math.max(2, topClearPx);
  const botPad = Math.max(2, botClearPx);
  return (
    Math.abs(item.x - ex) < halfW + bodyHalfX - 1e-4 &&
    item.y + halfH > ey - radius - topPad + 1e-4 &&
    item.y - halfH < ey + radius + botPad - 1e-4
  );
}

function assertInsideBounds(
  item: DamageNumberItem,
  bounds: RenderRoadBounds,
  label: string,
): void {
  expect(Number.isFinite(item.x), `${label}: x finite`).toBe(true);
  expect(Number.isFinite(item.y), `${label}: y finite`).toBe(true);
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  expect(item.x - halfW, `${label}: left >= ${bounds.left}`).toBeGreaterThanOrEqual(
    bounds.left - 1e-4,
  );
  expect(item.x + halfW, `${label}: right <= ${bounds.right}`).toBeLessThanOrEqual(
    bounds.right + 1e-4,
  );
  expect(item.y - halfH, `${label}: top >= ${bounds.top}`).toBeGreaterThanOrEqual(
    bounds.top - 1e-4,
  );
  expect(item.y + halfH, `${label}: bottom <= ${bounds.bottom}`).toBeLessThanOrEqual(
    bounds.bottom + 1e-4,
  );
}

function extractMethodBody(source: string, signaturePrefix: string): string {
  const start = source.indexOf(signaturePrefix);
  expect(start, `method ${signaturePrefix} should exist`).toBeGreaterThan(-1);
  const openParen = source.indexOf('(', start);
  let parenDepth = 0;
  let afterParams = -1;
  for (let i = openParen; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        afterParams = i + 1;
        break;
      }
    }
  }
  const openBrace = source.indexOf('{', afterParams);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBrace, i + 1);
      }
    }
  }
  throw new Error(`Unclosed method body for ${signaturePrefix}`);
}

interface RecordedTextOp {
  readonly text: string;
  readonly font: string;
  readonly scaleX: number;
  readonly scaleY: number;
}

function createCanvasClampSpy(): {
  ctx: CanvasRenderingContext2D;
  fontWrites: string[];
  textOps: RecordedTextOp[];
  scaleCalls: Array<{ sx: number; sy: number }>;
} {
  interface SavedState {
    font: string;
    scaleX: number;
    scaleY: number;
    globalAlpha: number;
    fillStyle: string;
    strokeStyle: string;
    lineWidth: number;
  }

  let state: SavedState = {
    font: '10px sans-serif',
    scaleX: 1,
    scaleY: 1,
    globalAlpha: 1,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
  };
  const stack: SavedState[] = [];
  const fontWrites: string[] = [];
  const textOps: RecordedTextOp[] = [];
  const scaleCalls: Array<{ sx: number; sy: number }> = [];

  const noop = (): void => {};
  const gradStub = { addColorStop: noop };

  const target: Record<string, unknown> = {
    canvas: { width: 540, height: 960 },
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineJoin: 'miter',
    lineCap: 'butt',
    shadowBlur: 0,
    shadowColor: 'transparent',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    globalCompositeOperation: 'source-over',
    save: (): void => {
      stack.push({ ...state });
    },
    restore: (): void => {
      const prev = stack.pop();
      if (prev) {
        state = prev;
      }
    },
    translate: noop,
    rotate: noop,
    scale: (sx: number, sy: number): void => {
      state.scaleX *= sx;
      state.scaleY *= sy;
      scaleCalls.push({ sx, sy });
    },
    setTransform: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    ellipse: noop,
    rect: noop,
    roundRect: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    setLineDash: noop,
    createLinearGradient: () => gradStub,
    createRadialGradient: () => gradStub,
    measureText: (t: string) => ({ width: t.length * 12 }),
    strokeText: noop,
    fillText: (text: string): void => {
      textOps.push({
        text,
        font: state.font,
        scaleX: state.scaleX,
        scaleY: state.scaleY,
      });
    },
  };

  Object.defineProperties(target, {
    font: {
      get: () => state.font,
      set: (value: string) => {
        state.font = value;
        fontWrites.push(value);
      },
      enumerable: true,
    },
    globalAlpha: {
      get: () => state.globalAlpha,
      set: (value: number) => {
        state.globalAlpha = value;
      },
      enumerable: true,
    },
    fillStyle: {
      get: () => state.fillStyle,
      set: (value: string) => {
        state.fillStyle = value;
      },
      enumerable: true,
    },
    strokeStyle: {
      get: () => state.strokeStyle,
      set: (value: string) => {
        state.strokeStyle = value;
      },
      enumerable: true,
    },
    lineWidth: {
      get: () => state.lineWidth,
      set: (value: number) => {
        state.lineWidth = value;
      },
      enumerable: true,
    },
  });

  return {
    ctx: target as unknown as CanvasRenderingContext2D,
    fontWrites,
    textOps,
    scaleCalls,
  };
}

function makeMinimalSnapshot(): RenderWorldSnapshot {
  return {
    tick: 60,
    elapsedMs: 1000,
    width: 540,
    height: 960,
    road: TOP_66_BOUNDS,
    phase: 'combat',
    tide: 3,
    totalTides: 5,
    tideProgress: 0.4,
    kills: 10,
    turret: {
      x: 270,
      y: 860,
      aimAngle: -Math.PI * 0.5,
      hp: 100,
      maxHp: 100,
      heat: 20,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
  };
}

function makeCustomDamageItem(
  id: number,
  tier: 'normal' | 'armored' | 'crit',
  overrides: Partial<DamageNumberItem> = {},
): DamageNumberItem {
  return {
    id,
    text: overrides.text ?? '22',
    damage: overrides.damage ?? 22,
    x: overrides.x ?? 270,
    y: overrides.y ?? 300,
    tier,
    fontSizePx: overrides.fontSizePx ?? (tier === 'crit' ? 28 : tier === 'armored' ? 20 : 26),
    color:
      overrides.color ??
      (tier === 'crit'
        ? PALETTE.damageNumber.crit
        : tier === 'armored'
          ? PALETTE.damageNumber.armored
          : PALETTE.damageNumber.normal),
    strokeColor:
      overrides.strokeColor ??
      (tier === 'crit' ? PALETTE.damageNumber.critStroke : PALETTE.damageNumber.stroke),
    scale: overrides.scale ?? 1,
    alpha: overrides.alpha ?? 1,
    ageMs: overrides.ageMs ?? 120,
    lifetimeMs: overrides.lifetimeMs ?? 680,
    targetId: overrides.targetId ?? null,
    originX: overrides.originX ?? 270,
    originY: overrides.originY ?? 340,
    comboIndex: overrides.comboIndex ?? 0,
    boxWidth: overrides.boxWidth ?? 52,
    boxHeight: overrides.boxHeight ?? 40,
    tiltRad: overrides.tiltRad ?? 0,
    slashAlpha: overrides.slashAlpha ?? 0,
  };
}

describe('R71-P0: DamageNumberPool Zero-GC setNonBossFlippedBarExclusions (20261206-1743 Tide 3 Geometry)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exports MAX_NON_BOSS_FLIPPED_BARS = 16 and clears Path 1 (below-neighbor upward spawn & 44px rise toward (187, 90)) with 0 overlap and <= 145px jump', () => {
    expect(MAX_NON_BOSS_FLIPPED_BARS).toBe(16);

    // Path 1A: Below-neighbor spawn whose baseAnchorY = yB - r - 30 = 134 - 14 - 30 = 90 lands directly on [167, 207, 89.5, 98.5]
    for (const jitter of [0, 18] as const) {
      for (let seed = 1; seed <= 12; seed += 1) {
        const pool = new DamageNumberPool(
          {
            handoffEnabled: false,
            jitterX: jitter,
            jitterY: jitter === 0 ? 0 : 10,
          },
          71001 + seed * 97,
          TOP_66_BOUNDS,
        );
        pool.setNonBossFlippedBarExclusions(LIVE_FLIPPED_BAR, 1);

        const item = pool.spawn({
          x: 187,
          y: 134,
          damage: 22,
          isCrit: false,
          armorMitigated: false,
          targetId: 'below-neighbor',
          entityX: 187,
          entityY: 134,
          entityRadius: 14,
        });

        assertInsideBounds(item, TOP_66_BOUNDS, `path1a jitter=${jitter} seed=${seed}`);
        expect(
          overlapsRect(item, 167, 207, 89.5, 98.5),
          `path1a spawn (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must clear neighbor flippedBelow bar [167,207,89.5,98.5]`,
        ).toBe(false);
        expect(
          overlapsNonBossBody(item, 187, 134, 14),
          `path1a spawn (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must clear own enemy body`,
        ).toBe(false);

        let prevX = item.x;
        let prevY = item.y;
        for (let f = 0; f < 30; f += 1) {
          pool.update(16.67);
          const view = pool.getActiveView();
          expect(countDamageNumberOverlaps(view)).toBe(0);
          const cur = view.find((it) => it.id === item.id);
          if (!cur) break;
          assertInsideBounds(cur, TOP_66_BOUNDS, `path1a f=${f}`);
          expect(
            overlapsRect(cur, 167, 207, 89.5, 98.5),
            `path1a f=${f}: (${cur.x.toFixed(1)}, ${cur.y.toFixed(1)}) must remain clear of flippedBelow bar`,
          ).toBe(false);
          const jump = Math.hypot(cur.x - prevX, cur.y - prevY);
          expect(jump, `path1a f=${f} jump <= 145px`).toBeLessThanOrEqual(145);
          prevX = cur.x;
          prevY = cur.y;
        }
      }
    }

    // Path 1B: Below-neighbor starts clear below bar (yB = 174, r = 14 -> startY = 130, top=110 > 98.5),
    // then 44px upward rise tries to climb to 86 (clamped to minY = 90) right across [167, 207, 89.5, 98.5]
    for (const stepMs of [16.67, 200] as const) {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        71002,
        TOP_66_BOUNDS,
      );
      pool.setNonBossFlippedBarExclusions(LIVE_FLIPPED_BAR, 1);

      const rising = pool.spawn({
        x: 187,
        y: 174,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        targetId: 'rising-below',
        entityX: 187,
        entityY: 174,
        entityRadius: 14,
      });
      // Spawn a companion popup nearby to confirm 0 popup-vs-popup overlap is kept throughout rise
      pool.spawn({
        x: 248,
        y: 174,
        damage: 19,
        isCrit: false,
        armorMitigated: false,
        targetId: 'side-mob',
        entityX: 248,
        entityY: 174,
        entityRadius: 14,
      });

      expect(overlapsRect(rising, 167, 207, 89.5, 98.5)).toBe(false);
      let prev = new Map(pool.getActiveView().map((it) => [it.id, { x: it.x, y: it.y }]));
      const frames = stepMs === 200 ? 3 : 36;
      for (let f = 0; f < frames; f += 1) {
        pool.update(stepMs);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `path1b step=${stepMs} f=${f}: 0 popup overlaps`).toBe(0);
        for (const it of view) {
          assertInsideBounds(it, TOP_66_BOUNDS, `path1b step=${stepMs} f=${f} id=${it.id}`);
          expect(
            overlapsRect(it, 167, 207, 89.5, 98.5),
            `path1b step=${stepMs} f=${f} id=${it.id} (${it.x.toFixed(1)}, ${it.y.toFixed(1)}) must not rise into flippedBelow bar`,
          ).toBe(false);
          const p = prev.get(it.id);
          if (p) {
            expect(Math.hypot(it.x - p.x, it.y - p.y), `path1b step=${stepMs} f=${f} jump`).toBeLessThanOrEqual(
              145,
            );
          }
        }
        prev = new Map(view.map((it) => [it.id, { x: it.x, y: it.y }]));
      }
    }
  });

  it('clears Path 2 (lateral top-edge dodge from (136, 80) avoids neighbor flippedBelow bar at (187, 90)) across seeds, own flipped bar, and occupied below-feet', () => {
    // Subcase 2A: Enemy B at (136, 80), r=14 dodges laterally without landing on Enemy A's bar [167, 207, 89.5, 98.5]
    for (let seed = 1; seed <= 24; seed += 1) {
      const pool = new DamageNumberPool(
        { handoffEnabled: false },
        71020 + seed * 131,
        TOP_66_BOUNDS,
      );
      pool.setNonBossFlippedBarExclusions(LIVE_FLIPPED_BAR, 1);

      const item = pool.spawn({
        x: 136,
        y: 80,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        targetId: 'enemy-b',
        entityX: 136,
        entityY: 80,
        entityRadius: 14,
      });

      assertInsideBounds(item, TOP_66_BOUNDS, `path2a seed=${seed}`);
      expect(
        overlapsRect(item, 167, 207, 89.5, 98.5),
        `path2a seed=${seed}: (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must not dodge onto neighbor flippedBelow bar`,
      ).toBe(false);
      expect(
        overlapsNonBossBody(item, 136, 80, 14),
        `path2a seed=${seed}: (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must not cover own body`,
      ).toBe(false);
    }

    // Subcase 2B: Enemy B at (136, 80) ALSO has its own flippedBelow bar (left shoulder wall-blocked at minX=86)
    // AND below-feet pocket is occupied by another popup -> still dodges cleanly clear of BOTH bars and own body!
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      71025,
      TOP_66_BOUNDS,
    );
    // Both Enemy A's bar [167, 207, 89.5, 98.5] and Enemy B's own bar [116, 156, 95.5, 104.5]
    pool.setNonBossFlippedBarExclusions(
      new Float64Array([167, 207, 89.5, 98.5, 116, 156, 95.5, 104.5]),
      2,
    );
    // Occupy below-feet pocket around (136, 134)
    pool.spawn({
      x: 136,
      y: 178,
      damage: 18,
      isCrit: false,
      armorMitigated: false,
      targetId: 'below-blocker',
      entityX: 136,
      entityY: 178,
      entityRadius: 14,
    });

    const dodged = pool.spawn({
      x: 136,
      y: 80,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
      targetId: 'enemy-b-flipped',
      entityX: 136,
      entityY: 80,
      entityRadius: 14,
      entityBottomClearancePx: 18,
      entityBarHalfWidthPx: 22,
    });

    const view0 = pool.getActiveView();
    expect(countDamageNumberOverlaps(view0)).toBe(0);
    assertInsideBounds(dodged, TOP_66_BOUNDS, 'path2b spawn');
    expect(
      overlapsRect(dodged, 167, 207, 89.5, 98.5),
      `path2b: (${dodged.x.toFixed(1)}, ${dodged.y.toFixed(1)}) must clear Enemy A bar`,
    ).toBe(false);
    expect(
      overlapsRect(dodged, 116, 156, 95.5, 104.5),
      `path2b: (${dodged.x.toFixed(1)}, ${dodged.y.toFixed(1)}) must clear Enemy B bar`,
    ).toBe(false);
    expect(
      overlapsNonBossBody(dodged, 136, 80, 14, 0, 18, 22),
      `path2b: (${dodged.x.toFixed(1)}, ${dodged.y.toFixed(1)}) must clear Enemy B body+bar`,
    ).toBe(false);

    let prev = new Map(view0.map((it) => [it.id, { x: it.x, y: it.y }]));
    for (let f = 0; f < 25; f += 1) {
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view)).toBe(0);
      for (const it of view) {
        assertInsideBounds(it, TOP_66_BOUNDS, `path2b f=${f}`);
        expect(overlapsRect(it, 167, 207, 89.5, 98.5)).toBe(false);
        const p = prev.get(it.id);
        if (p) {
          expect(Math.hypot(it.x - p.x, it.y - p.y)).toBeLessThanOrEqual(145);
        }
      }
      prev = new Map(view.map((it) => [it.id, { x: it.x, y: it.y }]));
    }
  });

  it('clears Path 3 (lingering popup at (187, 90) when neighbor flippedBelow bar enters) including single-slot activeLen=1 and hitstop rendered && ageMs === 0 parity', () => {
    // Subcase 3A: Single lingering popup (ageMs > 0, rendered = true) at (187, 90)
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        71030,
        TOP_66_BOUNDS,
      );
      const lingering = pool.spawn({
        x: 187,
        y: 134,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        entityX: 187,
        entityY: 134,
        entityRadius: 14,
      });
      pool.update(120);
      const beforeView = pool.getActiveView();
      expect(beforeView.length).toBe(1);
      const before = beforeView[0]!;
      expect(before.x).toBeCloseTo(187, 1);
      expect(before.y).toBeCloseTo(90, 1);
      expect(before.ageMs).toBeGreaterThan(0);

      // Neighbor descends -> flippedBelow bar enters at [167, 207, 89.5, 98.5]
      pool.setNonBossFlippedBarExclusions(LIVE_FLIPPED_BAR, 1);
      const afterView = pool.getActiveView();
      expect(afterView.length).toBe(1);
      const after = afterView[0]!;
      expect(after.id).toBe(lingering.id);
      assertInsideBounds(after, TOP_66_BOUNDS, 'path3a after');
      expect(
        overlapsRect(after, 167, 207, 89.5, 98.5),
        `path3a: lingering popup (${after.x.toFixed(1)}, ${after.y.toFixed(1)}) must glide clear of entered bar`,
      ).toBe(false);
      const jump = Math.hypot(after.x - before.x, after.y - before.y);
      expect(jump, 'path3a single-frame jump <= 136px').toBeLessThanOrEqual(136 + 1e-4);

      // Verify getActive() snapshot matches afterView (snapshotDirty properly marked)
      const snapshot = pool.getActive();
      expect(snapshot.length).toBe(1);
      expect(snapshot[0]!.x).toBeCloseTo(after.x, 4);
      expect(snapshot[0]!.y).toBeCloseTo(after.y, 4);

      // Subsequent frames stay clear without oscillating back into the bar
      let prevX = after.x;
      let prevY = after.y;
      for (let f = 0; f < 20; f += 1) {
        pool.update(16.67);
        const v = pool.getActiveView();
        const cur = v[0];
        if (!cur) break;
        expect(overlapsRect(cur, 167, 207, 89.5, 98.5)).toBe(false);
        expect(Math.hypot(cur.x - prevX, cur.y - prevY)).toBeLessThanOrEqual(145);
        prevX = cur.x;
        prevY = cur.y;
      }
    }

    // Subcase 3B: Hitstop parity (rendered === true && ageMs === 0)
    // 3B-1: Normal glide out during hitstop with 0 overlap and <= 136px jump
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        71031,
        TOP_66_BOUNDS,
      );
      pool.spawn({
        x: 187,
        y: 134,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        entityX: 187,
        entityY: 134,
        entityRadius: 14,
      });
      // Render on frame 0 without calling update() -> rendered === true, ageMs === 0 (hitstop state)
      const beforeView = pool.getActiveView();
      const before = beforeView[0]!;
      expect(before.ageMs).toBe(0);
      expect(before.x).toBeCloseTo(187, 1);
      expect(before.y).toBeCloseTo(90, 1);

      pool.setNonBossFlippedBarExclusions(LIVE_FLIPPED_BAR, 1);
      const afterView = pool.getActiveView();
      const after = afterView[0]!;
      expect(after.ageMs).toBe(0);
      assertInsideBounds(after, TOP_66_BOUNDS, 'path3b1 hitstop');
      expect(overlapsRect(after, 167, 207, 89.5, 98.5)).toBe(false);
      expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThanOrEqual(136 + 1e-4);
    }

    // 3B-2: Hitstop jump-cap enforcement when ALL pockets within 136px are occupied (must NOT teleport > 136px!)
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        71032,
        TOP_66_BOUNDS,
      );
      const target = pool.spawn({
        x: 187,
        y: 134,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        entityX: 187,
        entityY: 134,
        entityRadius: 14,
      });
      // Pack dense grid of blockers covering every spot within 155px of (187, 90)
      for (let row = 0; row < 4; row += 1) {
        const by = 90 + row * 48;
        for (let col = 0; col < 5; col += 1) {
          const bx = 92 + col * 62;
          if (row === 0 && Math.abs(bx - 187) < 55) continue;
          pool.spawn({
            x: bx,
            y: by + 44,
            damage: 31 + row * 5 + col,
            isCrit: false,
            armorMitigated: false,
            entityX: bx,
            entityY: by + 44,
            entityRadius: 14,
          });
        }
      }
      // First render during hitstop -> every active slot has rendered === true, ageMs === 0
      const beforeView = pool.getActiveView();
      expect(countDamageNumberOverlaps(beforeView)).toBe(0);
      const beforeMap = new Map(beforeView.map((it) => [it.id, { x: it.x, y: it.y, ageMs: it.ageMs }]));
      const beforeTarget = beforeMap.get(target.id)!;
      expect(beforeTarget.ageMs).toBe(0);
      expect(beforeTarget.x).toBeCloseTo(187, 1);
      expect(beforeTarget.y).toBeCloseTo(90, 1);

      // Wide top bar cluster covering the remaining top pocket around (187, 90)
      pool.setNonBossFlippedBarExclusions(
        new Float64Array([
          86, 360, 89.5, 240,
        ]),
        1,
      );
      const afterView = pool.getActiveView();
      expect(countDamageNumberOverlaps(afterView), 'hitstop blocked: 0 popup overlaps').toBe(0);
      for (const it of afterView) {
        const prev = beforeMap.get(it.id)!;
        const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
        expect(
          jump,
          `hitstop blocked id=${it.id} (rendered && ageMs===0) jump=${jump.toFixed(1)}px must stay <= 136px`,
        ).toBeLessThanOrEqual(136 + 1e-4);
      }
    }

    // Subcase 3C: Multi-popup lingering cluster near (187, 90)
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        71033,
        TOP_66_BOUNDS,
      );
      const center = pool.spawn({
        x: 187,
        y: 134,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        entityX: 187,
        entityY: 134,
        entityRadius: 14,
      });
      pool.spawn({
        x: 120,
        y: 134,
        damage: 18,
        isCrit: false,
        armorMitigated: false,
        entityX: 120,
        entityY: 134,
        entityRadius: 14,
      });
      pool.spawn({
        x: 187,
        y: 178,
        damage: 24,
        isCrit: false,
        armorMitigated: false,
        entityX: 187,
        entityY: 178,
        entityRadius: 14,
      });
      pool.update(80);
      const before = new Map(pool.getActiveView().map((it) => [it.id, { x: it.x, y: it.y }]));

      pool.setNonBossFlippedBarExclusions(LIVE_FLIPPED_BAR, 1);
      const after = pool.getActiveView();
      expect(countDamageNumberOverlaps(after)).toBe(0);
      const movedCenter = after.find((it) => it.id === center.id)!;
      assertInsideBounds(movedCenter, TOP_66_BOUNDS, 'path3c center');
      expect(overlapsRect(movedCenter, 167, 207, 89.5, 98.5)).toBe(false);
      for (const it of after) {
        const prev = before.get(it.id)!;
        expect(Math.hypot(it.x - prev.x, it.y - prev.y)).toBeLessThanOrEqual(136 + 1e-4);
      }
    }
  });

  it('handles edge cases (null, count<=0, count>16, NaN, inverted rects, clear(), epsilon=1e-3 dirty-check no-op, mid-road O(1) skip) and stays strictly zero-GC', () => {
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      71040,
      TOP_66_BOUNDS,
    );
    const internals = pool as unknown as PoolInternals;

    // 1. null / count <= 0 / NaN / short array -> safely clears to 0
    pool.setNonBossFlippedBarExclusions(null, 4);
    expect(internals.nonBossFlippedBarCount).toBe(0);
    expect(internals.nonBossFlippedBarMaxY).toBe(Number.NEGATIVE_INFINITY);

    pool.setNonBossFlippedBarExclusions([167, 207, 89.5, 98.5], 0);
    expect(internals.nonBossFlippedBarCount).toBe(0);

    pool.setNonBossFlippedBarExclusions([167, 207, 89.5, 98.5], -3);
    expect(internals.nonBossFlippedBarCount).toBe(0);

    pool.setNonBossFlippedBarExclusions([167, 207, 89.5, 98.5], Number.NaN);
    expect(internals.nonBossFlippedBarCount).toBe(0);

    pool.setNonBossFlippedBarExclusions([167, 207, 89.5], 1);
    expect(internals.nonBossFlippedBarCount).toBe(0);

    // 2. Filters NaN / Infinity / inverted rects while keeping valid rects
    pool.setNonBossFlippedBarExclusions(
      [
        Number.NaN, 200, 89, 98, // NaN -> drop
        167, 167, 89.5, 98.5, // maxX <= minX -> drop
        167, 207, 98.5, 89.5, // maxY <= minY -> drop
        167, Number.POSITIVE_INFINITY, 89.5, 98.5, // Infinity -> drop
        167, 207, 89.5, 98.5, // valid #1
        260, 300, 91.0, 101.5, // valid #2
      ],
      6,
    );
    expect(internals.nonBossFlippedBarCount).toBe(2);
    expect(internals.nonBossFlippedBarMaxY).toBeCloseTo(101.5, 6);

    // 3. count > MAX_NON_BOSS_FLIPPED_BARS (16) clamped to 16
    const many = new Float64Array(24 * 4);
    for (let i = 0; i < 24; i += 1) {
      many[i * 4] = 80 + i * 12;
      many[i * 4 + 1] = 90 + i * 12;
      many[i * 4 + 2] = 88;
      many[i * 4 + 3] = 96 + i * 0.25;
    }
    pool.setNonBossFlippedBarExclusions(many, 24);
    expect(internals.nonBossFlippedBarCount).toBe(MAX_NON_BOSS_FLIPPED_BARS);
    // MaxY across first 16 rects (i = 0..15): 96 + 15 * 0.25 = 99.75
    expect(internals.nonBossFlippedBarMaxY).toBeCloseTo(99.75, 6);

    // 4. clear() resets nonBossFlippedBarCount = 0 and nonBossFlippedBarMaxY = -Infinity
    pool.clear();
    expect(internals.nonBossFlippedBarCount).toBe(0);
    expect(internals.nonBossFlippedBarMaxY).toBe(Number.NEGATIVE_INFINITY);
    // After clear(), spawning at (187, 134) lands cleanly at (187, 90) again
    const afterClear = pool.spawn({
      x: 187,
      y: 134,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
      entityX: 187,
      entityY: 134,
      entityRadius: 14,
    });
    expect(afterClear.x).toBeCloseTo(187, 1);
    expect(afterClear.y).toBeCloseTo(90, 1);

    // 5. Dirty-check no-op (epsilon = 1e-3): unchanged or sub-epsilon jitter does NOT re-dirty collisionsDirty
    pool.clear();
    pool.spawn({
      x: 187,
      y: 134,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
      entityX: 187,
      entityY: 134,
      entityRadius: 14,
    });
    pool.getActiveView(); // flush collisionsDirty -> false
    expect(internals.collisionsDirty).toBe(false);

    pool.setNonBossFlippedBarExclusions([167, 207, 89.5, 98.5], 1);
    expect(internals.collisionsDirty).toBe(true);
    pool.getActiveView(); // flush -> false
    expect(internals.collisionsDirty).toBe(false);

    // Exact repeat -> O(1) no-op, collisionsDirty stays false
    pool.setNonBossFlippedBarExclusions([167, 207, 89.5, 98.5], 1);
    expect(internals.collisionsDirty).toBe(false);

    // Sub-epsilon shift (0.0005 <= 1e-3) -> O(1) no-op, collisionsDirty stays false
    pool.setNonBossFlippedBarExclusions([167.0004, 207.0004, 89.5004, 98.5004], 1);
    expect(internals.collisionsDirty).toBe(false);

    // 6. Mid-road popup (y = 500) does NOT dirty collisions when top-edge flipped bar changes
    pool.clear();
    pool.spawn({ x: 187, y: 500, damage: 22, isCrit: false, armorMitigated: false });
    pool.getActiveView();
    expect(internals.collisionsDirty).toBe(false);
    pool.setNonBossFlippedBarExclusions([167, 207, 89.5, 98.5], 1);
    expect(internals.collisionsDirty, 'mid-road popup must NOT trigger collisionsDirty').toBe(false);

    // 7. Source-level zero-GC audit on new hot methods
    const src = readFileSync(DAMAGE_NUMBERS_SRC_PATH, 'utf8');
    for (const sig of [
      'setNonBossFlippedBarExclusions(',
      'private overlapsNonBossFlippedBar(',
      'private holdSlotOutsideNonBossFlippedBars(',
      'private tryRelocateSlotOutOfNonBossFlippedBars(',
    ]) {
      const body = extractMethodBody(src, sig);
      expect(body, `${sig} must not allocate arrays or typed arrays`).not.toMatch(
        /\bnew\s+(Array|Float64Array|Float32Array|Int32Array|Uint8Array|Set|Map)\b/,
      );
      expect(body, `${sig} must not return fresh object literals`).not.toMatch(/return\s*\{/);
    }
  });

  it('preserves 0 popup-vs-popup overlap and <= 145px single-frame jump cap under dense saturation with 16 active flippedBelow bars', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      71050,
      TOP_66_BOUNDS,
    );

    // 16 flipped bars spanning the entire top band across x in [60, 480]
    const barBuf = new Float64Array(MAX_NON_BOSS_FLIPPED_BARS * 4);
    for (let i = 0; i < MAX_NON_BOSS_FLIPPED_BARS; i += 1) {
      barBuf[i * 4] = 64 + i * 26;
      barBuf[i * 4 + 1] = 88 + i * 26;
      barBuf[i * 4 + 2] = 89.5 + (i % 2) * 3;
      barBuf[i * 4 + 3] = 98.5 + (i % 2) * 3;
    }
    pool.setNonBossFlippedBarExclusions(barBuf, MAX_NON_BOSS_FLIPPED_BARS);

    // Spawn 36 dense popups targeted into the top band & upper road
    for (let i = 0; i < 36; i += 1) {
      pool.spawn({
        x: 92 + (i % 6) * 64,
        y: 120 + Math.floor(i / 6) * 28,
        damage: 20 + i,
        isCrit: i % 9 === 0,
        armorMitigated: i % 5 === 0,
        targetId: `sat-${i}`,
        entityX: 92 + (i % 6) * 64,
        entityY: 120 + Math.floor(i / 6) * 28,
        entityRadius: 14,
      });
    }

    let prev = new Map(pool.getActiveView().map((it) => [it.id, { x: it.x, y: it.y }]));
    expect(countDamageNumberOverlaps(pool.getActiveView()), 'saturation frame 0: 0 overlaps').toBe(0);

    for (let f = 0; f < 24; f += 1) {
      // Shift bars downward slightly each frame to simulate descending top-edge swarm
      for (let i = 0; i < MAX_NON_BOSS_FLIPPED_BARS; i += 1) {
        barBuf[i * 4 + 2] = 89.5 + (i % 2) * 3 + f * 1.5;
        barBuf[i * 4 + 3] = 98.5 + (i % 2) * 3 + f * 1.5;
      }
      pool.setNonBossFlippedBarExclusions(barBuf, MAX_NON_BOSS_FLIPPED_BARS);
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `saturation f=${f}: 0 popup overlaps`).toBe(0);
      for (const it of view) {
        assertInsideBounds(it, TOP_66_BOUNDS, `saturation f=${f} id=${it.id}`);
        const p = prev.get(it.id);
        if (p) {
          const jump = Math.hypot(it.x - p.x, it.y - p.y);
          expect(jump, `saturation f=${f} id=${it.id} jump <= 145px`).toBeLessThanOrEqual(145);
        }
      }
      prev = new Map(view.map((it) => [it.id, { x: it.x, y: it.y }]));
    }
  });

  it('R2 [P1-1]: does NOT teleport mid/bottom-road enemy spawn to top-edge flipped bar belowBarY when shoulders are occupied', () => {
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      71201,
      TOP_66_BOUNDS,
    );
    pool.setNonBossFlippedBarExclusions(LIVE_FLIPPED_BAR, 1);

    // Hit #1 on 'bot-enemy' placed below y=700 (at y=746) so belowFeetY (~740) is occupied and
    // Hit #2 chains upward straight into the enemy's own body at (270, 700), triggering tryPickEntityDodgePocket.
    const hit1 = pool.spawn({
      x: 270,
      y: 790,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
      targetId: 'bot-enemy',
      entityX: 270,
      entityY: 790,
      entityRadius: 14,
    });
    expect(hit1.y).toBeGreaterThan(720);

    // Occupy both shoulder rows (shoulderY ~ 695.1 and upperShoulderY ~ 649) on left and right of (270, 700).
    for (const [bx, by] of [
      [222, 695],
      [318, 695],
      [222, 650],
      [318, 650],
    ] as const) {
      pool.spawn({
        x: bx,
        y: by,
        damage: 18,
        isCrit: false,
        armorMitigated: false,
      });
    }

    // Hit #2 on 'bot-enemy' at (270, 700), r = 14: all shoulders & below-feet are occupied by popups (NOT by the top-edge bar).
    // R1 bug: tryPickEntityDodgePocket fell unconditionally into belowBarY (120.5) and teleported ~581px up!
    const hit2 = pool.spawn({
      x: 270,
      y: 700,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
      targetId: 'bot-enemy',
      entityX: 270,
      entityY: 700,
      entityRadius: 14,
    });

    assertInsideBounds(hit2, TOP_66_BOUNDS, 'p1-1 bottom-road hit2');
    expect(
      hit2.y,
      `p1-1: bottom-road popup at (${hit2.x.toFixed(1)}, ${hit2.y.toFixed(1)}) must stay local near y~700 (no cross-screen teleport to y~120.5)`,
    ).toBeGreaterThan(560);
    expect(Math.abs(hit2.y - 700), 'p1-1: stay within 140px vertically of enemy y=700').toBeLessThanOrEqual(
      140,
    );
    expect(overlapsRect(hit2, 167, 207, 89.5, 98.5)).toBe(false);
    expect(overlapsNonBossBody(hit2, 270, 700, 14)).toBe(false);
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
  });

  it('R2 [P1-2]: preserves C0 X-continuity (no ~7.24px snap or own-body intrusion) when tryRelocateSlotOutOfNonBossFlippedBars reverses combo driftVx', () => {
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      71202,
      TOP_66_BOUNDS,
    );
    const internals = pool as unknown as PoolInternals;

    // Build a 4-hit combo chain on 'combo-c0' so hit #3 has comboIndex=3, driftVx = +13,
    // and rises to the top band overlapping the left half of [167, 207, 89.5, 98.5] at ageMs = 300ms.
    for (let i = 0; i < 4; i += 1) {
      pool.spawn({
        x: 115,
        y: 290,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        targetId: 'combo-c0',
        entityX: 115,
        entityY: 290,
        entityRadius: 14,
      });
    }
    pool.update(300);
    const beforeView = pool.getActiveView();
    const comboSlot = internals.slots.find((s) => s.active && s.driftVx === 13);
    expect(comboSlot, 'comboIndex=3 slot with driftVx=+13 should be active').toBeDefined();
    const targetIdNum = comboSlot!.id;
    const beforeItem = beforeView.find((it) => it.id === targetIdNum)!;
    expect(beforeItem.ageMs).toBeCloseTo(300, 1);
    expect(
      overlapsRect(beforeItem, 167, 207, 89.5, 98.5),
      `setup: combo popup (${beforeItem.x.toFixed(1)}, ${beforeItem.y.toFixed(1)}) should overlap left half of bar before eviction`,
    ).toBe(true);

    // Flipped bar enters -> combo popup is evicted LEFT of [167, 207, 89.5, 98.5] and driftVx flips +13 -> -13.
    pool.setNonBossFlippedBarExclusions(LIVE_FLIPPED_BAR, 1);
    const evictedView = pool.getActiveView();
    const evicted = evictedView.find((it) => it.id === targetIdNum)!;
    const evictedX = evicted.x;
    const evictedY = evicted.y;
    expect(overlapsRect(evicted, 167, 207, 89.5, 98.5)).toBe(false);
    expect(
      evictedX + evicted.boxWidth * 0.5,
      'combo popup should be evicted to the LEFT of bar minX=167',
    ).toBeLessThanOrEqual(167 + 1e-4);
    expect(comboSlot!.driftVx, 'driftVx should reverse to -13 away from bar').toBe(-13);

    // Next single frame update(16.67): R1 snapped leftward by ~7.24px; R2 must be C0-continuous (< 1.0px).
    pool.update(16.67);
    const afterUpdateView = pool.getActiveView();
    const afterUpdate = afterUpdateView.find((it) => it.id === targetIdNum)!;
    const dxNext = Math.abs(afterUpdate.x - evictedX);
    const dyNext = Math.abs(afterUpdate.y - evictedY);
    expect(
      dxNext,
      `p1-2: next-frame X delta ${dxNext.toFixed(2)}px (evictedX=${evictedX.toFixed(2)} -> afterX=${afterUpdate.x.toFixed(2)}) must be < 1.0px (C0-continuous, no ~7.24px snap)`,
    ).toBeLessThan(1.0);
    expect(dyNext).toBeLessThan(2.0);
    expect(overlapsRect(afterUpdate, 167, 207, 89.5, 98.5)).toBe(false);
    expect(countDamageNumberOverlaps(afterUpdateView)).toBe(0);

    // Subcase: own enemy body sits immediately to the left of the evicted pocket -> R1's uncompensated
    // snap jumps straight into own body, whereas R2 stays clear with < 1.0px motion!
    const pool2 = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      71203,
      TOP_66_BOUNDS,
    );
    const internals2 = pool2 as unknown as PoolInternals;
    for (let i = 0; i < 4; i += 1) {
      pool2.spawn({
        x: 115,
        y: 290,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        targetId: 'combo-c0-body',
        entityX: 115,
        entityY: 290,
        entityRadius: 14,
      });
    }
    pool2.update(300);
    // Move enemy body immediately left of leftOutX (~142.8): ex = 100, ey = 90, r = 14 (right rim 116; halfW~22.1 -> 138.1 <= 142.8)
    pool2.syncTargetPositions((id) => (id === 'combo-c0-body' ? { x: 100, y: 90 } : null));
    const slot2 = internals2.slots.find((s) => s.active && s.driftVx === 13)!;
    expect(slot2).toBeDefined();
    pool2.setNonBossFlippedBarExclusions(LIVE_FLIPPED_BAR, 1);
    const ev2 = pool2.getActiveView().find((it) => it.id === slot2.id)!;
    const ev2X = ev2.x;
    expect(overlapsRect(ev2, 167, 207, 89.5, 98.5)).toBe(false);
    expect(overlapsNonBossBody(ev2, 100, 90, 14)).toBe(false);

    pool2.update(16.67);
    const after2 = pool2.getActiveView().find((it) => it.id === slot2.id)!;
    const dx2 = Math.abs(after2.x - ev2X);
    expect(
      dx2,
      `p1-2 own-body flank: next-frame X delta ${dx2.toFixed(2)}px must be < 1.0px`,
    ).toBeLessThan(1.0);
    expect(
      overlapsNonBossBody(after2, 100, 90, 14),
      'p1-2: must NOT snap leftward into own enemy body on next update',
    ).toBe(false);
    expect(overlapsRect(after2, 167, 207, 89.5, 98.5)).toBe(false);
  });

  it('R2 [P2-1]: tryPickBossSilhouetteDodgePocket clears BOTH Boss silhouette AND top-edge flipped bar on Frame 0', () => {
    for (const jitter of [0, 18] as const) {
      for (let seed = 1; seed <= 8; seed += 1) {
        const pool = new DamageNumberPool(
          {
            handoffEnabled: false,
            jitterX: jitter,
            jitterY: jitter === 0 ? 0 : 10,
          },
          71220 + seed * 41,
          TOP_66_BOUNDS,
        );
        // Boss silhouette centered at (270, 120), r = 44 -> left flank lands right over LIVE_FLIPPED_BAR [167, 207, 89.5, 98.5]
        pool.setBossSilhouetteExclusion(270, 120, 44);
        pool.setNonBossFlippedBarExclusions(LIVE_FLIPPED_BAR, 1);

        const item = pool.spawn({
          x: 245,
          y: 134,
          damage: 22,
          isCrit: false,
          armorMitigated: false,
          targetId: 'top-mob-near-boss',
          entityX: 245,
          entityY: 134,
          entityRadius: 14,
        });

        assertInsideBounds(item, TOP_66_BOUNDS, `p2-1 jitter=${jitter} seed=${seed}`);
        // Frame 0 spawn return must clear BOTH the Boss silhouette AND the top-edge flipped bar!
        expect(
          overlapsRect(item, 270 - 44 * 0.85, 270 + 44 * 0.85, 120 - 44, 120 + 44 * 0.85),
          `p2-1 jitter=${jitter} seed=${seed}: (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must clear Boss silhouette on Frame 0`,
        ).toBe(false);
        expect(
          overlapsRect(item, 167, 207, 89.5, 98.5),
          `p2-1 jitter=${jitter} seed=${seed}: (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must clear top-edge flipped bar on Frame 0`,
        ).toBe(false);
        expect(
          overlapsNonBossBody(item, 245, 134, 14),
          `p2-1 jitter=${jitter} seed=${seed}: (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must clear own enemy body on Frame 0`,
        ).toBe(false);

        const view0 = pool.getActiveView();
        expect(view0.length).toBe(1);
        expect(overlapsRect(view0[0]!, 167, 207, 89.5, 98.5)).toBe(false);
      }
    }
  });
});

describe('R71-F5: Canvas2D drawDamageNumbers & config.ts fontSizePx / scale Clamp Alignment', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rounds and clamps >80 fractional fontSizePx values to integer [8..48] and scale to [0.5..2.5] in Canvas2D drawDamageNumbers', () => {
    const renderer = new CanvasRenderer();
    const pipeline = new FeedbackPipeline({
      seed: 71060,
      roadBounds: TOP_66_BOUNDS,
    });
    const snapshot = makeMinimalSnapshot();

    // 90 distinct fractional fontSizePx values all rounding to 26 (25.55 .. 26.44)
    const fractionalItems: DamageNumberItem[] = [];
    for (let i = 0; i < 90; i += 1) {
      const fracSize = 25.55 + i * 0.01;
      fractionalItems.push(
        makeCustomDamageItem(1000 + i, 'normal', {
          text: '22',
          x: 110 + (i % 6) * 58,
          y: 160 + Math.floor(i / 6) * 40,
          fontSizePx: fracSize,
          scale: 1,
        }),
      );
    }

    vi.spyOn(pipeline.damageNumbers, 'getActiveView').mockReturnValue(fractionalItems);
    const fracSpy = createCanvasClampSpy();
    renderer.render(fracSpy.ctx, snapshot, pipeline, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
    });

    expect(fracSpy.textOps.length).toBe(90);
    for (const op of fracSpy.textOps) {
      expect(op.font, `fractional font must round to integer 26px, got ${op.font}`).toMatch(
        /^800 26px /,
      );
    }
    // Because all 90 fractional sizes round to integer 26px, ctx.font deduplicates to a SINGLE write!
    expect(fracSpy.fontWrites.length).toBe(1);

    // Extreme & non-finite clamps across all 3 tiers
    const extremeItems: DamageNumberItem[] = [
      makeCustomDamageItem(2001, 'normal', { text: '88', fontSizePx: 120, scale: 6.0 }),
      makeCustomDamageItem(2002, 'armored', { text: '11', fontSizePx: 2.1, scale: 0.05 }),
      makeCustomDamageItem(2003, 'crit', { text: '240', fontSizePx: 140.9, scale: 9.5 }),
      makeCustomDamageItem(2004, 'normal', { text: '42', fontSizePx: Number.NaN, scale: Number.NaN }),
    ];

    vi.spyOn(pipeline.damageNumbers, 'getActiveView').mockReturnValue(extremeItems);
    const extremeSpy = createCanvasClampSpy();
    renderer.render(extremeSpy.ctx, snapshot, pipeline, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
    });

    const opNormalMax = extremeSpy.textOps.find((op) => op.text === '88')!;
    expect(opNormalMax.font).toMatch(/^800 48px /);
    expect(opNormalMax.scaleX).toBeCloseTo(2.5, 6);
    expect(opNormalMax.scaleY).toBeCloseTo(2.5, 6);

    const opArmoredMin = extremeSpy.textOps.find((op) => op.text === '11')!;
    expect(opArmoredMin.font).toMatch(/^700 8px /);
    expect(opArmoredMin.scaleX).toBeCloseTo(0.5, 6);
    expect(opArmoredMin.scaleY).toBeCloseTo(0.5, 6);

    const opCritMax = extremeSpy.textOps.find((op) => op.text === '240')!;
    expect(opCritMax.font).toMatch(/^900 48px /);
    expect(opCritMax.scaleX).toBeCloseTo(2.5, 6);
    expect(opCritMax.scaleY).toBeCloseTo(2.5, 6);

    const opNan = extremeSpy.textOps.find((op) => op.text === '42')!;
    expect(opNan.font).toMatch(/^800 26px /);
    expect(opNan.scaleX).toBeCloseTo(1, 6);
    expect(opNan.scaleY).toBeCloseTo(1, 6);
  });

  it('rounds and clamps fontSizePx to integer [8..48] and popScaleStart to [0.5..2.5] in normalizeFeelConfig (config.ts)', () => {
    const cfg = normalizeFeelConfig({
      damageNumbers: {
        normal: { fontSizePx: 120.7, popScaleStart: 6.0 },
        armored: { fontSizePx: 3.2, popScaleStart: 0.1 },
        crit: { fontSizePx: 26.4, popScaleStart: 0.75 },
      },
    });
    expect(cfg.damageNumbers.normal.fontSizePx).toBe(48);
    expect(cfg.damageNumbers.normal.popScaleStart).toBe(2.5);
    expect(cfg.damageNumbers.armored.fontSizePx).toBe(8);
    expect(cfg.damageNumbers.armored.popScaleStart).toBe(0.5);
    expect(cfg.damageNumbers.crit.fontSizePx).toBe(26);
    expect(cfg.damageNumbers.crit.popScaleStart).toBe(0.75);

    const roundedUp = normalizeFeelConfig({
      damageNumbers: {
        normal: { fontSizePx: 26.6, popScaleStart: Number.NaN },
        crit: { fontSizePx: Number.NaN, popScaleStart: Number.POSITIVE_INFINITY },
      },
    });
    expect(roundedUp.damageNumbers.normal.fontSizePx).toBe(27);
    expect(roundedUp.damageNumbers.normal.popScaleStart).toBe(
      DEFAULT_FEEL_CONFIG.damageNumbers.normal.popScaleStart,
    );
    expect(roundedUp.damageNumbers.crit.fontSizePx).toBe(
      DEFAULT_FEEL_CONFIG.damageNumbers.crit.fontSizePx,
    );
    expect(roundedUp.damageNumbers.crit.popScaleStart).toBe(
      DEFAULT_FEEL_CONFIG.damageNumbers.crit.popScaleStart,
    );

    // End-to-end DamageNumberPool inherits clamped integer fontSizePx and popScaleStart
    const pool = new DamageNumberPool(
      {
        handoffEnabled: false,
        normal: { fontSizePx: 120.7, popScaleStart: 6.0, popDurationMs: 85 },
      },
      71061,
      TOP_66_BOUNDS,
    );
    const spawned = pool.spawn({ x: 270, y: 300, damage: 22, isCrit: false, armorMitigated: false });
    expect(spawned.fontSizePx).toBe(48);
    expect(spawned.scale).toBeCloseTo(2.5, 6);
  });

  it('[R25-AUD-5] clamps extreme finite roadBounds in DamageNumberPool so fillSafeRect never overflows midpoint or emits NaN/Infinity', () => {
    const hugePool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      71099,
      { left: 1e308, right: 1e308, top: -1e308, bottom: 1e308, orientation: 'vertical' },
    );
    const item = hugePool.spawn({
      x: 270,
      y: 300,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    expect(Number.isFinite(item.x)).toBe(true);
    expect(Number.isFinite(item.y)).toBe(true);
    expect(Math.abs(item.x)).toBeLessThanOrEqual(1_000_000);
    expect(Math.abs(item.y)).toBeLessThanOrEqual(1_000_000);
  });
});
