import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  ONBOARDING_AIM_GUIDE_AMPLITUDE_PX,
  ONBOARDING_PULSE_FLASH_BOOST,
  ONBOARDING_PULSE_STEADY_ALPHA,
  ONBOARDING_PULSE_SWING_ALPHA,
  OnboardingFlowController,
  createOnboardingViewScratch,
  type OnboardingViewInput,
} from '../src/game/onboardingFlow.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import {
  CARD_SURFACE_COLORS,
  VISUAL_CARD_ARCHETYPES,
  drawPainShackleTether,
  drawUpgradeCardChrome,
  type ProceduralGraphicsLike,
  type UpgradeCardChromeParams,
} from '../src/render/cardFaceVisuals.ts';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
  drawTurretAimPreview,
  type GraphicsLike,
  type RenderRoadBounds,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';

// ---------------------------------------------------------------------------
// Shared Bounds & Helpers for DamageNumberPool (@tide-core R100-1)
// ---------------------------------------------------------------------------

const BOSS_WARNING_ROAD_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 782,
  orientation: 'vertical',
};

const TALL_ROAD_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 100,
  bottom: 920,
  orientation: 'vertical',
};

interface PoolSlotDebug {
  active: boolean;
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  sepOffsetX: number;
  sepOffsetY: number;
  driftVx: number;
  risePx: number;
  ageMs: number;
  lifetimeMs: number;
  rendered: boolean;
  boxWidth: number;
  boxHeight: number;
  revealDelayMs: number;
}

interface PoolInstrumentation {
  slots: PoolSlotDebug[];
  activeIndicesScratch: number[];
  colStartX: Float64Array;
  colStartY: Float64Array;
  colHasRect: Uint8Array;
  colMinX: Float64Array;
  colMaxX: Float64Array;
  colMinY: Float64Array;
  colMaxY: Float64Array;
  tryPlaceUnrenderedWideInFlightRect: (
    activeLen: number,
    uOrderIdx: number,
    minX: number,
    minY: number,
    avoidCorridor: boolean,
  ) => boolean;
  overlapsOtherRevealed: (
    activeLen: number,
    selfOrderIdx: number,
    cx: number,
    cy: number,
    selfBoxW: number,
    selfBoxH: number,
    minX: number,
    minY: number,
    ignoreOrderIdx?: number,
  ) => boolean;
  resolveResidualUnrenderedWideOverlaps: (
    activeLen: number,
    minX: number,
    minY: number,
    preferOutsideCorridor: boolean,
  ) => void;
}

function getPoolInternals(pool: DamageNumberPool): PoolInstrumentation {
  return pool as unknown as PoolInstrumentation;
}

function pinSlot(
  internals: PoolInstrumentation,
  id: number,
  x: number,
  y: number,
  rendered: boolean,
): PoolSlotDebug {
  const slot = internals.slots.find((s) => s.active && s.id === id);
  if (!slot) {
    throw new Error(`Missing active slot id=${id}`);
  }
  slot.x = x;
  slot.y = y;
  slot.startX = x;
  slot.startY = y;
  slot.originX = x;
  slot.originY = y;
  slot.sepOffsetX = 0;
  slot.sepOffsetY = 0;
  slot.driftVx = 0;
  slot.rendered = rendered;
  return slot;
}

function seedCollisionScratch(internals: PoolInstrumentation, bounds: RenderRoadBounds): number {
  internals.activeIndicesScratch.length = 0;
  for (let i = 0; i < internals.slots.length; i += 1) {
    const s = internals.slots[i]!;
    if (s.active && s.revealDelayMs <= 0) {
      const k = internals.activeIndicesScratch.length;
      internals.activeIndicesScratch.push(i);
      internals.colStartX[k] = s.x;
      internals.colStartY[k] = s.y;
      internals.colHasRect[k] = 1;
      internals.colMinX[k] = bounds.left + s.boxWidth * 0.5;
      internals.colMaxX[k] = bounds.right - s.boxWidth * 0.5;
      internals.colMinY[k] = bounds.top + s.boxHeight * 0.5;
      internals.colMaxY[k] = bounds.bottom - s.boxHeight * 0.5;
    }
  }
  return internals.activeIndicesScratch.length;
}

// ---------------------------------------------------------------------------
// Recording Spies for turretAimPreview & cardFaceVisuals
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
}

class AimPreviewRecorder implements GraphicsLike {
  readonly triangles: RecordedTriangle[] = [];
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  readonly forbiddenCalls: string[] = [];
  private currentFillColor = 0xffffff;
  private currentFillAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.currentFillColor = color;
    this.currentFillAlpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }

  lineStyle(_lineWidth: number, _color: number, _alpha = 1): this {
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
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
    this.triangles.push({
      color: this.currentFillColor,
      alpha: this.currentFillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(_x: number, _y: number): this {
    return this;
  }

  lineTo(_x: number, _y: number): this {
    return this;
  }

  strokePath(): this {
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  arc(): this {
    this.forbiddenCalls.push('arc');
    return this;
  }

  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }
}

interface RecordedCardOp {
  readonly kind: 'fillTriangle' | 'fillRect' | 'strokePath' | 'fillPath';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly vertices: readonly { readonly x: number; readonly y: number }[];
}

class CardChromeRecorder implements ProceduralGraphicsLike {
  readonly ops: RecordedCardOp[] = [];
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  arcCalls = 0;
  roundedRectCalls = 0;
  fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private lineColor = 0xffffff;
  private lineAlpha = 1;
  private lineWidth = 1;
  private pathPts: Array<{ x: number; y: number }> = [];

  constructor(withFastTriangle: boolean) {
    if (withFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.ops.push({
          kind: 'fillTriangle',
          color: this.fillColor,
          alpha: this.fillAlpha,
          lineWidth: 0,
          vertices: [
            { x: x0, y: y0 },
            { x: x1, y: y1 },
            { x: x2, y: y2 },
          ],
        });
        return this;
      };
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.lineWidth = lineWidth;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'fillRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      vertices: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
    });
    return this;
  }

  beginPath(): this {
    this.pathPts = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    this.pathPts.push({ x, y });
    return this;
  }

  lineTo(x: number, y: number): this {
    this.pathPts.push({ x, y });
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.ops.push({
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      vertices: this.pathPts.slice(),
    });
    return this;
  }

  strokePath(): this {
    this.ops.push({
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      lineWidth: this.lineWidth,
      vertices: this.pathPts.slice(),
    });
    return this;
  }

  arc(): this {
    this.arcCalls += 1;
    return this;
  }

  fillRoundedRect(): this {
    this.roundedRectCalls += 1;
    return this;
  }

  strokeRoundedRect(): this {
    this.roundedRectCalls += 1;
    return this;
  }
}

function makeAimPreviewInput(
  delivery: TurretDelivery,
  overrides: Partial<TurretAimPreviewInput> = {},
): TurretAimPreviewInput {
  const turret = Object.values(TURRET_BY_ID).find((t) => t.delivery === delivery) ?? TURRET_BY_ID.ashrain;
  const turretX = 270;
  const turretY = 820;
  const aimX = 320;
  const aimY = 440;
  return {
    delivery,
    turretX,
    turretY,
    aimX,
    aimY,
    aimAngle: Math.atan2(aimY - turretY, aimX - turretX),
    roadLeft: 50,
    roadRight: 490,
    topEngageY: 74,
    defenseLineY: 820,
    heatRatio: 0.45,
    spreadRad: (turret.stats.spreadDeg * Math.PI) / 360,
    heatSpreadRad: 0.03,
    range: turret.stats.range,
    optimalRangeMax: turret.stats.optimalRangeMax || 270,
    blastRadius: turret.stats.blastRadius || 70,
    shotsFired: 4,
    inRedline: false,
    overheated: false,
    flashVisible: true,
    flashIntensity: 1.0,
    timeMs: 0,
    ...overrides,
  };
}

function makeRelicCardParams(
  overrides: Partial<UpgradeCardChromeParams> = {},
): UpgradeCardChromeParams {
  return {
    x: 40,
    y: 120,
    w: 360,
    h: 164,
    chamfer: 10,
    archetype: 'thermal',
    rarity: 'relic',
    isHovered: false,
    isFieldTuning: false,
    hasSynergy: true,
    flashEnabled: true,
    flashIntensity: 1.0,
    visualTimeMs: 0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. @tide-core R100-1 [P2 · 掉帧] — DamageNumberPool Pass-2 overlapProbes <= 96
// ---------------------------------------------------------------------------

describe('[@tide-core R100-1 · P2] DamageNumberPool Pass-2 overlapProbes hard budget (<= 96)', () => {
  it('caps Pass-2 overlapsOtherRevealed probes to <= 96 under maxActive=64 all-mover-collision saturation (swapTrials stuck at 0)', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261001,
      BOSS_WARNING_ROAD_BOUNDS,
    );

    // 12 grid cells cover the entire 440x488 road so Pass 1 cannot find an open pocket.
    const gridCoords: ReadonlyArray<readonly [number, number]> = [
      [155.5, 336],
      [384.5, 336],
      [155.5, 418],
      [384.5, 418],
      [155.5, 500],
      [384.5, 500],
      [155.5, 582],
      [384.5, 582],
      [155.5, 664],
      [384.5, 664],
      [155.5, 742],
      [384.5, 742],
    ];

    const renderedIds: number[] = [];
    for (let i = 0; i < 32; i += 1) {
      const [gx, gy] = i < 12 ? gridCoords[i]! : gridCoords[4]!;
      renderedIds.push(
        pool.spawn({
          x: gx,
          y: gy,
          damage: 1803,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×46',
          revealDelayMs: 0,
        }).id,
      );
    }
    pool.getActiveView();

    // Stack all 32 unrendered wide plates at (155.5, 500) so every mover target is within
    // 0px <= 136px of all overlapping rendered pairs and always collides even ignoring ui.
    const unrenderedIds: number[] = [];
    for (let i = 0; i < 32; i += 1) {
      unrenderedIds.push(
        pool.spawn({
          x: 155.5,
          y: 500,
          damage: 1803,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×46',
          revealDelayMs: 0,
        }).id,
      );
    }

    const internals = getPoolInternals(pool);
    for (let i = 0; i < renderedIds.length; i += 1) {
      const [gx, gy] = i < 12 ? gridCoords[i]! : gridCoords[4]!;
      pinSlot(internals, renderedIds[i]!, gx, gy, true);
    }
    for (let i = 0; i < unrenderedIds.length; i += 1) {
      pinSlot(internals, unrenderedIds[i]!, 155.5, 500, false);
    }
    const activeLen = seedCollisionScratch(internals, BOSS_WARNING_ROAD_BOUNDS);
    expect(activeLen).toBe(64);

    let pass2OverlapProbes = 0;
    let totalTryPlaceCalls = 0;
    const origOverlaps = internals.overlapsOtherRevealed.bind(pool);
    const origTryPlace = internals.tryPlaceUnrenderedWideInFlightRect.bind(pool);

    internals.overlapsOtherRevealed = (aLen, sIdx, cx, cy, w, h, minX, minY, ig) => {
      if (ig !== undefined) {
        pass2OverlapProbes += 1;
      }
      return origOverlaps(aLen, sIdx, cx, cy, w, h, minX, minY, ig);
    };
    internals.tryPlaceUnrenderedWideInFlightRect = (aLen, uIdx, minX, minY, avoidCorridor) => {
      totalTryPlaceCalls += 1;
      return origTryPlace(aLen, uIdx, minX, minY, avoidCorridor);
    };

    const t0 = performance.now();
    internals.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, false);
    const elapsedMs = performance.now() - t0;

    expect(
      pass2OverlapProbes,
      'Precondition: saturated maxActive=64 cluster must enter Pass-2 mover overlap probes',
    ).toBeGreaterThan(0);
    expect(
      totalTryPlaceCalls,
      'Precondition: Pass 1 exhausted <= 6 calls while Pass 2 swapTrials remained 0',
    ).toBeLessThanOrEqual(6);
    expect(
      pass2OverlapProbes,
      `R100-1 Pass-2 overlapsOtherRevealed probes (${pass2OverlapProbes}) must be strictly <= 96 (elapsed=${elapsedMs.toFixed(2)}ms)`,
    ).toBeLessThanOrEqual(96);
    expect(elapsedMs).toBeLessThan(5);
  });

  it('aborts Pass-2 mid-pc loop at overlapProbes=96 and cleanly rolls back displaced mover across all active slots', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261002,
      TALL_ROAD_BOUNDS,
    );

    // 10 rows x 2 cols grid (dy=82 > reqY=81, dx=229 > reqX=209):
    // - cleanCellA (155.5, 468) and cleanCellB (155.5, 632): 2 clean unrendered wide plates (slots[0..1])
    // - 17 remaining grid cells: 17 non-overlapping rendered wide plates (slots[2..18])
    // - clusterCell (155.5, 550): 15 stacked rendered wide plates (slots[19..33], 105 overlapping pairs)
    const gridCoords: Array<readonly [number, number]> = [];
    for (let row = 0; row < 10; row += 1) {
      const y = 140 + row * 82;
      gridCoords.push([155.5, y], [384.5, y]);
    }
    const cleanCellA = 8; // (155.5, 468)
    const clusterCell = 10; // (155.5, 550)
    const cleanCellB = 12; // (155.5, 632)

    // Spawn 2 clean unrendered wide plates first into slots[0..1].
    const unrenderedPlacements: Array<readonly [number, number]> = [
      gridCoords[cleanCellA]!,
      gridCoords[cleanCellB]!,
    ];
    const unrenderedIds: number[] = [];
    for (const [gx, gy] of unrenderedPlacements) {
      unrenderedIds.push(
        pool.spawn({
          x: gx,
          y: gy,
          damage: 1803,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×46',
          revealDelayMs: 0,
        }).id,
      );
    }

    // Spawn 17 other grid rendered plates (slots[2..18]) + 15 stacked rendered plates at clusterCell (slots[19..33]).
    const renderedPlacements: Array<readonly [number, number]> = [];
    for (let c = 0; c < gridCoords.length; c += 1) {
      if (c === cleanCellA || c === cleanCellB || c === clusterCell) {
        continue;
      }
      renderedPlacements.push(gridCoords[c]!);
    }
    for (let i = 0; i < 15; i += 1) {
      renderedPlacements.push(gridCoords[clusterCell]!);
    }
    expect(renderedPlacements.length).toBe(32);

    const renderedIds: number[] = [];
    for (const [gx, gy] of renderedPlacements) {
      renderedIds.push(
        pool.spawn({
          x: gx,
          y: gy,
          damage: 1803,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×46',
          revealDelayMs: 0,
        }).id,
      );
    }

    const internals = getPoolInternals(pool);
    for (let i = 0; i < unrenderedIds.length; i += 1) {
      const [gx, gy] = unrenderedPlacements[i]!;
      pinSlot(internals, unrenderedIds[i]!, gx, gy, false);
    }
    for (let i = 0; i < renderedIds.length; i += 1) {
      const [gx, gy] = renderedPlacements[i]!;
      pinSlot(internals, renderedIds[i]!, gx, gy, true);
    }
    const activeLen = seedCollisionScratch(internals, TALL_ROAD_BOUNDS);
    expect(activeLen).toBe(34);

    // Narrow cluster rendered plates' colMinX/colMaxX and offset colStartY by +12px so all
    // 6 pc=0..5 partner candidates ((155.5|151.5|167.5) x (550|562)) are distinct, within <=136px,
    // and collide with the remaining cluster plates.
    // Each (ai, bi, ui, role) executes 1 passing mover probe (cy=632 or 468) + 6 colliding partner
    // probes (pc=0..5, cy=550 or 562) = 7 probes; on group 14, mover probe #92 displaces mover to
    // y=632 (sepOffsetY=+82), then pc=0..3 consumes probes #93..96 and aborts before pc=4, triggering rollback.
    let clusterSlotCount = 0;
    for (let k = 19; k < activeLen; k += 1) {
      const slot = internals.slots[internals.activeIndicesScratch[k]!]!;
      expect(slot.rendered).toBe(true);
      expect(slot.x).toBe(155.5);
      expect(slot.y).toBe(550);
      internals.colStartX[k] = 155.5;
      internals.colStartY[k] = 562;
      internals.colMinX[k] = 151.5;
      internals.colMaxX[k] = 167.5;
      clusterSlotCount += 1;
    }
    expect(clusterSlotCount).toBe(15);

    const beforeStates = new Map<
      number,
      readonly [x: number, y: number, sepOffsetX: number, sepOffsetY: number]
    >();
    for (const s of internals.slots) {
      if (s.active) {
        beforeStates.set(s.id, [s.x, s.y, s.sepOffsetX, s.sepOffsetY]);
      }
    }
    expect(beforeStates.size).toBe(34);

    let pass2OverlapProbes = 0;
    let pass2MoverProbes = 0;
    let pass2PartnerProbes = 0;
    let totalTryPlaceCalls = 0;
    let lastProbeWasPartner = false;
    let sawDisplacedMoverAtBudgetAbort = false;
    let displacedMoverYAt96: number | null = null;
    let displacedMoverSepYAt96: number | null = null;
    const origOverlaps = internals.overlapsOtherRevealed.bind(pool);
    const origTryPlace = internals.tryPlaceUnrenderedWideInFlightRect.bind(pool);
    internals.overlapsOtherRevealed = (aLen, sIdx, cx, cy, w, h, minX, minY, ig) => {
      if (ig !== undefined) {
        pass2OverlapProbes += 1;
        if (cy === 550 || cy === 562) {
          pass2PartnerProbes += 1;
        } else if (cy === 468 || cy === 632) {
          pass2MoverProbes += 1;
        }
        if (pass2OverlapProbes === 96) {
          lastProbeWasPartner = cy === 550 || cy === 562;
          const displaced = internals.slots.find(
            (s) => s.active && s.rendered && s.y !== 550 && s.sepOffsetY !== 0,
          );
          sawDisplacedMoverAtBudgetAbort = displaced !== undefined;
          if (displaced) {
            displacedMoverYAt96 = displaced.y;
            displacedMoverSepYAt96 = displaced.sepOffsetY;
          }
        }
      }
      return origOverlaps(aLen, sIdx, cx, cy, w, h, minX, minY, ig);
    };
    internals.tryPlaceUnrenderedWideInFlightRect = (aLen, uIdx, minX, minY, avoidCorridor) => {
      totalTryPlaceCalls += 1;
      return origTryPlace(aLen, uIdx, minX, minY, avoidCorridor);
    };

    internals.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, false);

    expect(totalTryPlaceCalls).toBe(0);
    expect(pass2OverlapProbes).toBe(96);
    expect(pass2MoverProbes).toBe(14);
    expect(pass2PartnerProbes).toBe(82);
    expect(pass2MoverProbes + pass2PartnerProbes).toBe(pass2OverlapProbes);
    expect(lastProbeWasPartner, 'Probe #96 must abort mid-pc partner loop (cy=550 or 562)').toBe(true);
    expect(
      sawDisplacedMoverAtBudgetAbort,
      'At probe #96 (mid-pc abort), a temporarily displaced rendered mover must have y !== 550 and sepOffsetY !== 0',
    ).toBe(true);
    expect(displacedMoverYAt96).toBe(632);
    expect(displacedMoverSepYAt96).toBe(82);

    // Every active slot (both unrendered and rendered) must be 100% rolled back across x, y, sepOffsetX, sepOffsetY.
    let verifiedActiveCount = 0;
    for (const s of internals.slots) {
      if (!s.active) {
        continue;
      }
      verifiedActiveCount += 1;
      const before = beforeStates.get(s.id);
      expect(before, `Unexpected active slot id=${s.id}`).toBeDefined();
      const [bx, by, bSepX, bSepY] = before!;
      expect(s.x).toBe(bx);
      expect(s.y).toBe(by);
      expect(s.sepOffsetX).toBe(bSepX);
      expect(s.sepOffsetY).toBe(bSepY);
    }
    expect(verifiedActiveCount).toBe(beforeStates.size);
  });

  it('preserves Pass-2 wide-plate swap deadlock resolution (0 overlaps, <= 136px rendered move) within <= 96 probes', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261003,
      BOSS_WARNING_ROAD_BOUNDS,
    );

    const r1 = pool.spawn({
      x: 155.5,
      y: 418,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
      revealDelayMs: 0,
    });
    const r2 = pool.spawn({
      x: 155.5,
      y: 422,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
      revealDelayMs: 0,
    });
    pool.getActiveView();

    // Clean unrendered wide plate 82px below r2 / 86px below r1 (> reqY=81, so Pass 1 skips it;
    // Pass 2 vacates it to an open pocket so one of r1/r2 moves into (155.5, 504)).
    const u = pool.spawn({
      x: 155.5,
      y: 504,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
      revealDelayMs: 0,
    });

    const internals = getPoolInternals(pool);
    const s1 = pinSlot(internals, r1.id, 155.5, 418, true);
    const s2 = pinSlot(internals, r2.id, 155.5, 422, true);
    pinSlot(internals, u.id, 155.5, 504, false);
    const activeLen = seedCollisionScratch(internals, BOSS_WARNING_ROAD_BOUNDS);

    let pass2OverlapProbes = 0;
    let totalTryPlaceCalls = 0;
    const origOverlaps = internals.overlapsOtherRevealed.bind(pool);
    const origTryPlace = internals.tryPlaceUnrenderedWideInFlightRect.bind(pool);
    internals.overlapsOtherRevealed = (aLen, sIdx, cx, cy, w, h, minX, minY, ig) => {
      if (ig !== undefined) {
        pass2OverlapProbes += 1;
      }
      return origOverlaps(aLen, sIdx, cx, cy, w, h, minX, minY, ig);
    };
    internals.tryPlaceUnrenderedWideInFlightRect = (aLen, uIdx, minX, minY, avoidCorridor) => {
      totalTryPlaceCalls += 1;
      return origTryPlace(aLen, uIdx, minX, minY, avoidCorridor);
    };

    internals.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, false);

    // Pass 1 skips clean u (dy=82 > reqY=81); Pass 2 invokes tryPlace once to vacate u and moves r1/r2 into y=504.
    expect(totalTryPlaceCalls).toBe(1);
    expect(pass2OverlapProbes).toBeGreaterThan(0);
    expect(pass2OverlapProbes).toBeLessThanOrEqual(96);
    expect(s1.y === 504 || s2.y === 504).toBe(true);
    expect(Math.hypot(s1.x - 155.5, s1.y - 418)).toBeLessThanOrEqual(136.001);
    expect(Math.hypot(s2.x - 155.5, s2.y - 422)).toBeLessThanOrEqual(136.001);

    const items = pool.getActiveView();
    expect(countDamageNumberOverlaps(items)).toBe(0);
  });

  it('bounds tryPlaceUnrenderedWideInFlightRect probes to <= 3 (<= 1 per column) on collapsed vertical band (spanY=0) and still lands when 1 column opens', () => {
    const runCollapsedBandCase = (
      blockerCoords: ReadonlyArray<readonly [number, number]>,
      seed: number,
    ) => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        seed,
        BOSS_WARNING_ROAD_BOUNDS,
      );
      const blockerIds: number[] = [];
      for (const [bx, by] of blockerCoords) {
        blockerIds.push(
          pool.spawn({
            x: bx,
            y: by,
            damage: 1803,
            isCrit: true,
            armorMitigated: false,
            badgeSuffix: '×46',
            revealDelayMs: 0,
          }).id,
        );
      }
      const u = pool.spawn({
        x: 151.5,
        y: 500,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
        revealDelayMs: 0,
      });

      const internals = getPoolInternals(pool);
      for (let i = 0; i < blockerIds.length; i += 1) {
        const [bx, by] = blockerCoords[i]!;
        pinSlot(internals, blockerIds[i]!, bx, by, true);
      }
      const uSlot = pinSlot(internals, u.id, 151.5, 500, false);
      const activeLen = seedCollisionScratch(internals, BOSS_WARNING_ROAD_BOUNDS);
      const uOrderIdx = activeLen - 1;
      expect(internals.slots[internals.activeIndicesScratch[uOrderIdx]!]!.id).toBe(u.id);

      // Collapse vertical flight strip: colMinY[u] === colMaxY[u] === 500 (spanY === 0).
      internals.colHasRect[uOrderIdx] = 1;
      internals.colMinY[uOrderIdx] = 500;
      internals.colMaxY[uOrderIdx] = 500;

      const probes: Array<readonly [cx: number, cy: number]> = [];
      const origOverlaps = internals.overlapsOtherRevealed.bind(pool);
      internals.overlapsOtherRevealed = (aLen, sIdx, cx, cy, w, h, minX, minY, ig) => {
        probes.push([cx, cy]);
        return origOverlaps(aLen, sIdx, cx, cy, w, h, minX, minY, ig);
      };

      const placed = internals.tryPlaceUnrenderedWideInFlightRect(activeLen, uOrderIdx, 36, 26, false);
      const overlapsAfter = origOverlaps(
        activeLen,
        uOrderIdx,
        uSlot.x,
        uSlot.y,
        uSlot.boxWidth,
        uSlot.boxHeight,
        36,
        26,
      );
      return { placed, probes, uSlot, overlapsAfter };
    };

    // Case 1: Fully blocked across all 3 columns (151.5, 270, 388.5) with 10 stacked blockers.
    const fullyBlockedCoords: Array<readonly [number, number]> = [
      [151.5, 500],
      [151.5, 500],
      [151.5, 500],
      [151.5, 500],
      [151.5, 500],
      [388.5, 500],
      [388.5, 500],
      [388.5, 500],
      [388.5, 500],
      [388.5, 500],
    ];
    const blocked = runCollapsedBandCase(fullyBlockedCoords, 20261004);
    expect(blocked.placed).toBe(false);
    expect(blocked.probes.length).toBeLessThanOrEqual(3);
    expect(blocked.probes.length).toBe(3);
    const blockedPerCol = new Map<number, number>();
    for (const [cx, cy] of blocked.probes) {
      expect(cy).toBe(500);
      blockedPerCol.set(cx, (blockedPerCol.get(cx) ?? 0) + 1);
    }
    for (const count of blockedPerCol.values()) {
      expect(count).toBeLessThanOrEqual(1);
    }
    expect(blocked.uSlot.x).toBe(151.5);
    expect(blocked.uSlot.y).toBe(500);
    expect(blocked.uSlot.sepOffsetX).toBe(0);
    expect(blocked.uSlot.sepOffsetY).toBe(0);

    // Case 2: Open right column (388.5, 500) by moving all 10 blockers to left column (151.5, 500);
    // 388.5 - 151.5 = 237 >= reqX(209), while 151.5 and midX=270 remain blocked.
    const oneOpenCoords: Array<readonly [number, number]> = Array.from(
      { length: 10 },
      () => [151.5, 500] as const,
    );
    const opened = runCollapsedBandCase(oneOpenCoords, 20261005);
    expect(opened.placed).toBe(true);
    expect(opened.probes.length).toBeLessThanOrEqual(3);
    const openedPerCol = new Map<number, number>();
    for (const [cx, cy] of opened.probes) {
      expect(cy).toBe(500);
      openedPerCol.set(cx, (openedPerCol.get(cx) ?? 0) + 1);
    }
    for (const count of openedPerCol.values()) {
      expect(count).toBeLessThanOrEqual(1);
    }
    expect(opened.uSlot.x).toBe(388.5);
    expect(opened.uSlot.y).toBe(500);
    expect(opened.uSlot.sepOffsetX).toBe(388.5 - 151.5);
    expect(opened.uSlot.sepOffsetY).toBe(0);
    expect(opened.overlapsAfter).toBe(false);
  });

  it('deduplicates repeated rMinY/rMaxY clamps per column in tryPlaceUnrenderedWideInFlightRect (spanY > 1e-4) with zero missed rMinY, rMaxY, or middle-row solutions', () => {
    const runBandCase = (params: {
      readonly seed: number;
      readonly rMinY: number;
      readonly rMaxY: number;
      readonly uStart: readonly [number, number];
      readonly blockers: ReadonlyArray<readonly [number, number]>;
    }) => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        params.seed,
        BOSS_WARNING_ROAD_BOUNDS,
      );
      const blockerIds: number[] = [];
      for (const [bx, by] of params.blockers) {
        blockerIds.push(
          pool.spawn({
            x: bx,
            y: by,
            damage: 1803,
            isCrit: true,
            armorMitigated: false,
            badgeSuffix: '×46',
            revealDelayMs: 0,
          }).id,
        );
      }
      const u = pool.spawn({
        x: params.uStart[0],
        y: params.uStart[1],
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
        revealDelayMs: 0,
      });

      const internals = getPoolInternals(pool);
      for (let i = 0; i < blockerIds.length; i += 1) {
        const [bx, by] = params.blockers[i]!;
        pinSlot(internals, blockerIds[i]!, bx, by, true);
      }
      const uSlot = pinSlot(internals, u.id, params.uStart[0], params.uStart[1], false);
      const activeLen = seedCollisionScratch(internals, BOSS_WARNING_ROAD_BOUNDS);
      const uOrderIdx = activeLen - 1;
      expect(internals.slots[internals.activeIndicesScratch[uOrderIdx]!]!.id).toBe(u.id);

      internals.colHasRect[uOrderIdx] = 1;
      internals.colMinY[uOrderIdx] = params.rMinY;
      internals.colMaxY[uOrderIdx] = params.rMaxY;

      const probesByCol = new Map<number, number[]>();
      const origOverlaps = internals.overlapsOtherRevealed.bind(pool);
      internals.overlapsOtherRevealed = (aLen, sIdx, cx, cy, w, h, minX, minY, ig) => {
        let list = probesByCol.get(cx);
        if (!list) {
          list = [];
          probesByCol.set(cx, list);
        }
        list.push(cy);
        return origOverlaps(aLen, sIdx, cx, cy, w, h, minX, minY, ig);
      };

      const placed = internals.tryPlaceUnrenderedWideInFlightRect(activeLen, uOrderIdx, 36, 26, false);
      const overlapsAfter = origOverlaps(
        activeLen,
        uOrderIdx,
        uSlot.x,
        uSlot.y,
        uSlot.boxWidth,
        uSlot.boxHeight,
        36,
        26,
      );
      return { placed, probesByCol, uSlot, overlapsAfter };
    };

    const assertClampBoundaryDedup = (
      probesByCol: Map<number, number[]>,
      rMinY: number,
      rMaxY: number,
      requireExactOnePerCol: boolean,
    ) => {
      for (const [cx, ys] of probesByCol.entries()) {
        let minYHits = 0;
        let maxYHits = 0;
        for (const cy of ys) {
          if (cy === rMinY) {
            minYHits += 1;
          } else if (cy === rMaxY) {
            maxYHits += 1;
          }
        }
        if (requireExactOnePerCol) {
          expect(minYHits, `col cx=${cx} must probe rMinY=${rMinY} exactly once`).toBe(1);
          expect(maxYHits, `col cx=${cx} must probe rMaxY=${rMaxY} exactly once`).toBe(1);
        } else {
          expect(minYHits, `col cx=${cx} must probe rMinY=${rMinY} at most once`).toBeLessThanOrEqual(1);
          expect(maxYHits, `col cx=${cx} must probe rMaxY=${rMaxY} at most once`).toBeLessThanOrEqual(1);
        }
      }
    };

    // Case 1: Fully blocked [340, 540] band with multiple blockers clamping other.y ± 81.5 to both
    // rMinY=340 (y=340, 380) and rMaxY=540 (y=500, 540) on every column, plus r=0 and r=8 sweep rows.
    const fullBand = runBandCase({
      seed: 20261006,
      rMinY: 340,
      rMaxY: 540,
      uStart: [151.5, 440],
      blockers: [
        [151.5, 340],
        [151.5, 380],
        [151.5, 440],
        [151.5, 500],
        [151.5, 540],
        [388.5, 340],
        [388.5, 380],
        [388.5, 440],
        [388.5, 500],
        [388.5, 540],
      ],
    });
    expect(fullBand.placed).toBe(false);
    expect(fullBand.probesByCol.size).toBe(3);
    assertClampBoundaryDedup(fullBand.probesByCol, 340, 540, true);
    for (const [cx, ys] of fullBand.probesByCol.entries()) {
      expect(
        ys.some((cy) => cy > 340 && cy < 540),
        `col cx=${cx} must still sweep interior rows when spanY > 1e-4`,
      ).toBe(true);
    }

    // Case 2: Open ONLY rMinY=340 on right col (388.5) while multiple blockers still clamp to rMinY & rMaxY.
    const openMinY = runBandCase({
      seed: 20261007,
      rMinY: 340,
      rMaxY: 540,
      uStart: [151.5, 540],
      blockers: [
        [151.5, 340],
        [151.5, 380],
        [151.5, 440],
        [151.5, 500],
        [151.5, 540],
        [388.5, 421.5], // 421.5 - 340 = 81.5 >= reqY(81), blocks (340.5, 502.5)
        [388.5, 480],
        [388.5, 540],
      ],
    });
    expect(openMinY.placed).toBe(true);
    expect(openMinY.uSlot.x).toBe(388.5);
    expect(openMinY.uSlot.y).toBe(340);
    expect(openMinY.overlapsAfter).toBe(false);
    assertClampBoundaryDedup(openMinY.probesByCol, 340, 540, false);

    // Case 3: Open ONLY rMaxY=540 on right col (388.5) while multiple blockers still clamp to rMinY & rMaxY.
    const openMaxY = runBandCase({
      seed: 20261008,
      rMinY: 340,
      rMaxY: 540,
      uStart: [151.5, 340],
      blockers: [
        [151.5, 340],
        [151.5, 380],
        [151.5, 440],
        [151.5, 500],
        [151.5, 540],
        [388.5, 340],
        [388.5, 400],
        [388.5, 458.5], // 540 - 458.5 = 81.5 >= reqY(81), blocks [377.5, 539.5)
      ],
    });
    expect(openMaxY.placed).toBe(true);
    expect(openMaxY.uSlot.x).toBe(388.5);
    expect(openMaxY.uSlot.y).toBe(540);
    expect(openMaxY.overlapsAfter).toBe(false);
    assertClampBoundaryDedup(openMaxY.probesByCol, 340, 540, false);

    // Case 4: Open ONLY a middle-row pocket around y=460 inside [300, 620] (spanY=320) while
    // multiple blockers clamp to rMinY=300 and rMaxY=620.
    const openMidY = runBandCase({
      seed: 20261009,
      rMinY: 300,
      rMaxY: 620,
      uStart: [151.5, 460],
      blockers: [
        [151.5, 300],
        [151.5, 360],
        [151.5, 420],
        [151.5, 480],
        [151.5, 540],
        [151.5, 600],
        [151.5, 620],
        [388.5, 300],
        [388.5, 378], // blocks [297, 459)
        [388.5, 542], // blocks (461, 623]
        [388.5, 620],
      ],
    });
    expect(openMidY.placed).toBe(true);
    expect(openMidY.uSlot.x).toBe(388.5);
    expect(openMidY.uSlot.y).toBe(460);
    expect(openMidY.uSlot.y).toBeGreaterThan(300);
    expect(openMidY.uSlot.y).toBeLessThan(620);
    expect(openMidY.overlapsAfter).toBe(false);
    assertClampBoundaryDedup(openMidY.probesByCol, 300, 620, false);
  });
});

// ---------------------------------------------------------------------------
// 2. R93-F1(turretAimPreview) [P1 · 减动效] — All 6 TurretDelivery modes
// ---------------------------------------------------------------------------

describe('[R93-F1 · P1] drawTurretAimPreview reducedMotion strict 0Hz invariance across all 6 deliveries', () => {
  const SAMPLE_TIMES_MS = [0, 178.57, 357.14, 535.71, 714.29, 1234] as const;

  it('freezes pulse01 at 0 (bit-for-bit time-invariant) when reducedMotion=true across all 6 deliveries and thermal states', () => {
    const thermalStates = [
      { label: 'normal', inRedline: false, overheated: false },
      { label: 'redline', inRedline: true, overheated: false },
      { label: 'overheated', inRedline: false, overheated: true },
    ] as const;

    for (const delivery of TURRET_DELIVERIES) {
      for (const state of thermalStates) {
        const baseline = new AimPreviewRecorder();
        drawTurretAimPreview(
          baseline,
          makeAimPreviewInput(delivery, {
            inRedline: state.inRedline,
            overheated: state.overheated,
            flashVisible: true,
            flashIntensity: 1.0,
            reducedMotion: true,
            timeMs: SAMPLE_TIMES_MS[0],
          }),
        );
        expect(baseline.triangles.length, `${delivery}/${state.label} must render geometry`).toBeGreaterThan(0);
        expect(baseline.forbiddenCalls).toEqual([]);

        for (let i = 1; i < SAMPLE_TIMES_MS.length; i += 1) {
          const probe = new AimPreviewRecorder();
          drawTurretAimPreview(
            probe,
            makeAimPreviewInput(delivery, {
              inRedline: state.inRedline,
              overheated: state.overheated,
              flashVisible: true,
              flashIntensity: 1.0,
              reducedMotion: true,
              timeMs: SAMPLE_TIMES_MS[i],
            }),
          );
          expect(
            probe.triangles,
            `${delivery}/${state.label} reducedMotion=true must be time-invariant at t=${SAMPLE_TIMES_MS[i]}ms`,
          ).toEqual(baseline.triangles);
          expect(probe.fillStyles).toEqual(baseline.fillStyles);
        }
      }
    }
  });

  it('preserves Flash 0%..100% monotonic steady highlight under reducedMotion=true and keeps reducedMotion=false/undefined oscillating bit-identically', () => {
    const peakTimeMs = 178.57; // sin(0.25 * 2pi) ~= +1 -> pulse01 ~= 1
    const troughTimeMs = 535.71; // sin(0.75 * 2pi) ~= -1 -> pulse01 ~= 0

    for (const delivery of TURRET_DELIVERIES) {
      // Reduced-motion monotonic steady flash boost: 0% < 50% < 100%
      const alphasByLevel: number[] = [];
      for (const level of [0, 0.25, 0.5, 1.0] as const) {
        const g = new AimPreviewRecorder();
        drawTurretAimPreview(
          g,
          makeAimPreviewInput(delivery, {
            flashVisible: level > 0,
            flashIntensity: level,
            reducedMotion: true,
            timeMs: peakTimeMs,
          }),
        );
        const fgAlphas = g.triangles.filter((t) => t.color !== 0x0d1015).map((t) => t.alpha);
        expect(fgAlphas.length).toBeGreaterThan(0);
        const maxAlpha = Math.max(...fgAlphas);
        alphasByLevel.push(maxAlpha);
      }
      for (let i = 1; i < alphasByLevel.length; i += 1) {
        expect(
          alphasByLevel[i]!,
          `${delivery} reducedMotion=true alpha must be monotonically non-decreasing with flashIntensity`,
        ).toBeGreaterThanOrEqual(alphasByLevel[i - 1]! - 1e-12);
      }
      expect(
        alphasByLevel[alphasByLevel.length - 1]!,
        `${delivery} reducedMotion=true at 100% Flash must retain steady flash boost above 0%`,
      ).toBeGreaterThan(alphasByLevel[0]! + 0.04);

      // Negative control: reducedMotion=false & undefined must still oscillate and stay bit-identical
      const peakFalse = new AimPreviewRecorder();
      const troughFalse = new AimPreviewRecorder();
      const peakUndef = new AimPreviewRecorder();
      drawTurretAimPreview(
        peakFalse,
        makeAimPreviewInput(delivery, {
          flashVisible: true,
          flashIntensity: 1.0,
          reducedMotion: false,
          timeMs: peakTimeMs,
        }),
      );
      drawTurretAimPreview(
        troughFalse,
        makeAimPreviewInput(delivery, {
          flashVisible: true,
          flashIntensity: 1.0,
          reducedMotion: false,
          timeMs: troughTimeMs,
        }),
      );
      drawTurretAimPreview(
        peakUndef,
        makeAimPreviewInput(delivery, {
          flashVisible: true,
          flashIntensity: 1.0,
          timeMs: peakTimeMs,
        }),
      );

      const peakMax = Math.max(...peakFalse.triangles.filter((t) => t.color !== 0x0d1015).map((t) => t.alpha));
      const troughMax = Math.max(...troughFalse.triangles.filter((t) => t.color !== 0x0d1015).map((t) => t.alpha));
      expect(
        peakMax,
        `${delivery} negative control (reducedMotion=false) must pulse between peak and trough`,
      ).toBeGreaterThan(troughMax + 0.03);
      expect(
        peakFalse.triangles,
        `${delivery} reducedMotion=false and undefined must be bit-for-bit identical`,
      ).toEqual(peakUndef.triangles);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. R93-F2C(onboardingFlow) [P1 · 减动效] — aim & throttle_redline & Flash monotonicity
// ---------------------------------------------------------------------------

describe('[R93-F2C · P1] OnboardingFlowController reducedMotion 0Hz steady state & zero road sweep', () => {
  const SAMPLE_TIMES_MS = [0, 166.67, 333.33, 500, 666.67, 1000] as const;

  it('freezes pulseAlpha at steady boost and aimGuideOffset at 0 for aim step when reducedMotion=true, while preserving Flash 0..1 strict monotonicity', () => {
    const controller = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    const scratch = createOnboardingViewScratch();
    const expectedSteady100 = ONBOARDING_PULSE_STEADY_ALPHA + ONBOARDING_PULSE_FLASH_BOOST;

    for (const visualTimeMs of SAMPLE_TIMES_MS) {
      const view = controller.getViewState(
        {
          phase: 'combat',
          isTouchMode: false,
          visualTimeMs,
          flashEnabled: true,
          flashIntensity: 1.0,
          reducedMotion: true,
        },
        scratch,
      );
      expect(view).toBe(scratch);
      expect(view.step).toBe('aim');
      expect(view.cueTarget).toBe('road_aim');
      expect(Object.is(view.aimGuideOffset, 0)).toBe(true);
      expect(view.pulseAlpha).toBeCloseTo(expectedSteady100, 10);
    }

    // Flash 0%..100% strict monotonicity under reducedMotion=true
    const flashOff = controller.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 333.33,
      flashEnabled: false,
      flashIntensity: 1.0,
      reducedMotion: true,
    });
    const flashZero = controller.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 333.33,
      flashEnabled: true,
      flashIntensity: 0,
      reducedMotion: true,
    });
    expect(flashOff.pulseAlpha).toBe(ONBOARDING_PULSE_STEADY_ALPHA);
    expect(flashZero.pulseAlpha).toBe(flashOff.pulseAlpha);
    expect(flashOff.aimGuideOffset).toBe(0);

    let prevAlpha = flashZero.pulseAlpha;
    for (const intensity of [0.25, 0.5, 0.75, 1.0] as const) {
      const st = controller.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 333.33,
        flashEnabled: true,
        flashIntensity: intensity,
        reducedMotion: true,
      });
      expect(st.pulseAlpha).toBeGreaterThan(prevAlpha);
      expect(st.aimGuideOffset).toBe(0);
      prevAlpha = st.pulseAlpha;
    }

    // Negative control: reducedMotion=false & undefined must still sweep ±56px and pulse
    const peakFalse = controller.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 166.6667, // 1.5Hz peak -> sin(pi/2)=1 -> pulse01=1
      flashEnabled: true,
      flashIntensity: 1.0,
      reducedMotion: false,
    });
    const peakUndef = controller.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 166.6667,
      flashEnabled: true,
      flashIntensity: 1.0,
    });
    const sweepPos = controller.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 333.3333, // 0.75Hz peak -> +56px
      flashEnabled: true,
      flashIntensity: 1.0,
      reducedMotion: false,
    });
    const sweepNeg = controller.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1000, // 0.75Hz trough -> -56px
      flashEnabled: true,
      flashIntensity: 1.0,
      reducedMotion: false,
    });

    expect(peakFalse).toEqual(peakUndef);
    expect(peakFalse.pulseAlpha).toBeCloseTo(
      ONBOARDING_PULSE_STEADY_ALPHA + ONBOARDING_PULSE_FLASH_BOOST + ONBOARDING_PULSE_SWING_ALPHA,
      4,
    );
    expect(sweepPos.aimGuideOffset).toBeCloseTo(ONBOARDING_AIM_GUIDE_AMPLITUDE_PX, 3);
    expect(sweepNeg.aimGuideOffset).toBeCloseTo(-ONBOARDING_AIM_GUIDE_AMPLITUDE_PX, 3);
  });

  it('freezes pulseAlpha at 0Hz steady state for throttle_redline and pick_card steps when reducedMotion=true, with negative control oscillating', () => {
    const throttleCtrl = new OnboardingFlowController({
      initialProgress: {
        ...DEFAULT_ONBOARDING_PROGRESS,
        aimed: true,
      },
    });
    const cardCtrl = new OnboardingFlowController({
      initialProgress: {
        ...DEFAULT_ONBOARDING_PROGRESS,
        aimed: true,
        shiftedThrottle: true,
      },
    });

    const cases: ReadonlyArray<{
      readonly label: string;
      readonly controller: OnboardingFlowController;
      readonly phase: OnboardingViewInput['phase'];
      readonly expectedTarget: string;
    }> = [
      { label: 'throttle_redline', controller: throttleCtrl, phase: 'combat', expectedTarget: 'throttle_bar' },
      { label: 'pick_card', controller: cardCtrl, phase: 'upgrade', expectedTarget: 'upgrade_cards' },
    ];

    const expectedSteady100 = ONBOARDING_PULSE_STEADY_ALPHA + ONBOARDING_PULSE_FLASH_BOOST;

    for (const c of cases) {
      for (const visualTimeMs of SAMPLE_TIMES_MS) {
        const view = c.controller.getViewState({
          phase: c.phase,
          isTouchMode: true,
          visualTimeMs,
          flashEnabled: true,
          flashIntensity: 1.0,
          reducedMotion: true,
        });
        expect(view.cueTarget, c.label).toBe(c.expectedTarget);
        expect(view.pulseAlpha, `${c.label} reducedMotion=true must stay constant across time`).toBeCloseTo(
          expectedSteady100,
          10,
        );
        expect(view.aimGuideOffset).toBe(0);
      }

      // Flash monotonicity under reducedMotion=true
      let prev = -1;
      for (const intensity of [0, 0.25, 0.5, 0.75, 1.0] as const) {
        const st = c.controller.getViewState({
          phase: c.phase,
          isTouchMode: true,
          visualTimeMs: 166.67,
          flashEnabled: true,
          flashIntensity: intensity,
          reducedMotion: true,
        });
        expect(st.pulseAlpha).toBeGreaterThan(prev);
        prev = st.pulseAlpha;
      }

      // Negative control (reducedMotion=false): must oscillate across time
      const peak = c.controller.getViewState({
        phase: c.phase,
        isTouchMode: true,
        visualTimeMs: 166.6667,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: false,
      });
      const trough = c.controller.getViewState({
        phase: c.phase,
        isTouchMode: true,
        visualTimeMs: 500,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: false,
      });
      expect(peak.pulseAlpha).toBeGreaterThan(trough.pulseAlpha + 0.25);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. R93-F2C(cardFaceVisuals) [P1 · 减动效] — Relic UpgradeCardChrome sheen
// ---------------------------------------------------------------------------

describe('[R93-F2C · P1] drawUpgradeCardChrome Relic breathing sheen reducedMotion 0Hz steady state', () => {
  // RELIC_BREATH_HZ = 0.85 Hz -> period = 1176.4706ms; peak ~= 294.12ms, trough ~= 882.35ms
  const RELIC_TIMES_MS = [0, 294.1176, 588.2353, 882.3529, 1176.4706] as const;

  function findRelicSheenAlphas(ops: readonly RecordedCardOp[]): number[] {
    const out: number[] = [];
    for (const op of ops) {
      if (op.color === CARD_SURFACE_COLORS.relicHighlightGold && op.alpha <= 0.35) {
        out.push(op.alpha);
      }
    }
    return out;
  }

  it('freezes Relic sheen at steady effFlash * 0.14 (0Hz bit-identical across timestamps) when reducedMotion=true on both WebGL and Canvas2D paths', () => {
    for (const withFastTriangle of [true, false] as const) {
      for (const archetype of VISUAL_CARD_ARCHETYPES) {
        const baseline = new CardChromeRecorder(withFastTriangle);
        drawUpgradeCardChrome(
          baseline,
          makeRelicCardParams({
            archetype,
            flashEnabled: true,
            flashIntensity: 1.0,
            reducedMotion: true,
            visualTimeMs: RELIC_TIMES_MS[0],
          }),
        );
        expect(baseline.arcCalls).toBe(0);
        expect(baseline.roundedRectCalls).toBe(0);

        const baseSheen = findRelicSheenAlphas(baseline.ops);
        expect(baseSheen.length, `${archetype} fast=${withFastTriangle} must draw Relic sheen`).toBeGreaterThan(0);
        for (const a of baseSheen) {
          expect(a).toBeCloseTo(0.14, 10);
        }

        for (let i = 1; i < RELIC_TIMES_MS.length; i += 1) {
          const probe = new CardChromeRecorder(withFastTriangle);
          drawUpgradeCardChrome(
            probe,
            makeRelicCardParams({
              archetype,
              flashEnabled: true,
              flashIntensity: 1.0,
              reducedMotion: true,
              visualTimeMs: RELIC_TIMES_MS[i],
            }),
          );
          expect(
            probe.ops,
            `${archetype} fast=${withFastTriangle} reducedMotion=true must be time-invariant at t=${RELIC_TIMES_MS[i]}ms`,
          ).toEqual(baseline.ops);
          expect(probe.fillStyles).toEqual(baseline.fillStyles);
        }
      }
    }
  });

  it('keeps Relic sheen strictly monotonic across Flash 0%..100% under reducedMotion=true and preserves breathing for reducedMotion=false/undefined', () => {
    // 0% / Flash-OFF emits 0 sheen ops
    const gOff = new CardChromeRecorder(true);
    drawUpgradeCardChrome(
      gOff,
      makeRelicCardParams({
        flashEnabled: false,
        flashIntensity: 1.0,
        reducedMotion: true,
        visualTimeMs: RELIC_TIMES_MS[1],
      }),
    );
    expect(findRelicSheenAlphas(gOff.ops)).toEqual([]);

    let prevSheen = 0;
    for (const intensity of [0.05, 0.25, 0.5, 0.75, 1.0] as const) {
      const g = new CardChromeRecorder(true);
      drawUpgradeCardChrome(
        g,
        makeRelicCardParams({
          flashEnabled: true,
          flashIntensity: intensity,
          reducedMotion: true,
          visualTimeMs: RELIC_TIMES_MS[1],
        }),
      );
      const alphas = findRelicSheenAlphas(g.ops);
      expect(alphas.length).toBeGreaterThan(0);
      const alpha = alphas[0]!;
      expect(alpha).toBeCloseTo(intensity * 0.14, 10);
      expect(alpha).toBeGreaterThan(prevSheen);
      prevSheen = alpha;
    }

    // Negative control: reducedMotion=false & undefined must breathe between 0.14 and 0.30
    const peakFalse = new CardChromeRecorder(true);
    const troughFalse = new CardChromeRecorder(true);
    const peakUndef = new CardChromeRecorder(true);
    drawUpgradeCardChrome(
      peakFalse,
      makeRelicCardParams({
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: false,
        visualTimeMs: RELIC_TIMES_MS[1], // peak
      }),
    );
    drawUpgradeCardChrome(
      troughFalse,
      makeRelicCardParams({
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: false,
        visualTimeMs: RELIC_TIMES_MS[3], // trough
      }),
    );
    drawUpgradeCardChrome(
      peakUndef,
      makeRelicCardParams({
        flashEnabled: true,
        flashIntensity: 1.0,
        visualTimeMs: RELIC_TIMES_MS[1],
      }),
    );

    const peakAlpha = findRelicSheenAlphas(peakFalse.ops)[0]!;
    const troughAlpha = findRelicSheenAlphas(troughFalse.ops)[0]!;
    expect(peakAlpha).toBeCloseTo(0.3, 4);
    expect(troughAlpha).toBeCloseTo(0.14, 4);
    expect(peakAlpha).toBeGreaterThan(troughAlpha + 0.14);
    expect(peakFalse.ops).toEqual(peakUndef.ops);
  });
});

// ---------------------------------------------------------------------------
// 5. @tide-ashlings #7 — drawPainShackleTether (#43) reducedMotion 0Hz steady state
// ---------------------------------------------------------------------------

describe('[R93-F2C / #43 · P1] drawPainShackleTether reducedMotion 0Hz steady state', () => {
  // 1.4 Hz cycle -> peak ~= 0.17857s (sin=+1), trough ~= 0.53571s (sin=-1)
  const TETHER_TIMES_SEC = [0, 0.1785714, 0.3571429, 0.5357143, 0.7142857, 1.234] as const;

  it('freezes pulse01 at 0 (bit-for-bit time-invariant) when reducedMotion=true while keeping Flash monotonicity and reducedMotion=false/undefined pulsing', () => {
    const clipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };

    const baseline = new CardChromeRecorder(true);
    drawPainShackleTether(baseline, 140, 320, 380, 480, 0.75, TETHER_TIMES_SEC[0], {
      flashEnabled: true,
      flashIntensity: 1.0,
      clipBounds,
      reducedMotion: true,
    });
    expect(baseline.ops.length).toBeGreaterThan(0);

    for (let i = 1; i < TETHER_TIMES_SEC.length; i += 1) {
      const probe = new CardChromeRecorder(true);
      drawPainShackleTether(probe, 140, 320, 380, 480, 0.75, TETHER_TIMES_SEC[i]!, {
        flashEnabled: true,
        flashIntensity: 1.0,
        clipBounds,
        reducedMotion: true,
      });
      expect(
        probe.ops,
        `#43 drawPainShackleTether reducedMotion=true must be time-invariant at t=${TETHER_TIMES_SEC[i]}s`,
      ).toEqual(baseline.ops);
      expect(probe.fillStyles).toEqual(baseline.fillStyles);
    }

    // Flash 0%..100% monotonicity under reducedMotion=true (foreground strand/core alpha monotonically rises)
    let prevMaxFgAlpha = -1;
    for (const intensity of [0, 0.25, 0.5, 1.0] as const) {
      const g = new CardChromeRecorder(true);
      drawPainShackleTether(g, 140, 320, 380, 480, 0.75, TETHER_TIMES_SEC[1], {
        flashEnabled: intensity > 0,
        flashIntensity: intensity,
        clipBounds,
        reducedMotion: true,
      });
      const fgAlphas = g.ops.filter((op) => op.color !== 0x0d1015).map((op) => op.alpha);
      expect(fgAlphas.length).toBeGreaterThan(0);
      const maxFgAlpha = Math.max(...fgAlphas);
      expect(maxFgAlpha).toBeGreaterThanOrEqual(prevMaxFgAlpha - 1e-12);
      prevMaxFgAlpha = maxFgAlpha;
    }

    // Negative control: reducedMotion=false & undefined must still pulse and stay bit-identical
    const peakFalse = new CardChromeRecorder(true);
    const troughFalse = new CardChromeRecorder(true);
    const peakUndef = new CardChromeRecorder(true);
    drawPainShackleTether(peakFalse, 140, 320, 380, 480, 0.75, TETHER_TIMES_SEC[1], {
      flashEnabled: true,
      flashIntensity: 1.0,
      clipBounds,
      reducedMotion: false,
    });
    drawPainShackleTether(troughFalse, 140, 320, 380, 480, 0.75, TETHER_TIMES_SEC[3], {
      flashEnabled: true,
      flashIntensity: 1.0,
      clipBounds,
      reducedMotion: false,
    });
    drawPainShackleTether(peakUndef, 140, 320, 380, 480, 0.75, TETHER_TIMES_SEC[1], {
      flashEnabled: true,
      flashIntensity: 1.0,
      clipBounds,
    });

    expect(peakFalse.ops).toEqual(peakUndef.ops);
    expect(peakFalse.ops).not.toEqual(troughFalse.ops);
  });
});
