import { describe, expect, it } from 'vitest';
import {
  CanvasRenderer,
  DamageNumberPool,
  DEFAULT_ACCESSIBILITY,
  FeedbackPipeline,
  type DamageNumberItem,
  type RenderRoadBounds,
  type RenderWorldSnapshot,
} from '../src/render/index.ts';
import { ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y } from '../src/sim/index.ts';

const ROAD_BOUNDS: RenderRoadBounds = {
  left: ROAD_LEFT,
  right: ROAD_RIGHT,
  top: TOP_ENGAGE_Y,
  bottom: 820,
  orientation: 'vertical',
};

const HULL_RIM_PAD_PX = 2;
const BOSS_CROWN_CLAMP_PAD_PX = 0.5;
const PAD_ULP_EPS = 1e-9;

function overlapsBossSilhouetteStrictAt(
  x: number,
  y: number,
  boxWidth: number,
  boxHeight: number,
  bossX: number,
  bossY: number,
  halfWidth: number,
  topExtent: number,
  bottomExtent: number,
): boolean {
  const halfW = boxWidth * 0.5;
  const halfH = boxHeight * 0.5;
  return (
    Math.abs(x - bossX) < halfW + halfWidth &&
    y + halfH > bossY - topExtent &&
    y - halfH < bossY + bottomExtent
  );
}

function overlapsPaddedBossSilhouetteAt(
  x: number,
  y: number,
  boxWidth: number,
  boxHeight: number,
  bossX: number,
  bossY: number,
  halfWidth: number,
  topExtent: number,
  bottomExtent: number,
): boolean {
  const halfW = boxWidth * 0.5;
  const halfH = boxHeight * 0.5;
  return (
    Math.abs(x - bossX) < halfW + halfWidth + BOSS_CROWN_CLAMP_PAD_PX - PAD_ULP_EPS &&
    y + halfH > bossY - topExtent - BOSS_CROWN_CLAMP_PAD_PX + PAD_ULP_EPS &&
    y - halfH < bossY + bottomExtent + BOSS_CROWN_CLAMP_PAD_PX - PAD_ULP_EPS
  );
}

function overlapsPaddedBossSilhouette(
  item: DamageNumberItem,
  bossX: number,
  bossY: number,
  halfWidth: number,
  topExtent: number,
  bottomExtent: number,
): boolean {
  return overlapsPaddedBossSilhouetteAt(
    item.x,
    item.y,
    item.boxWidth,
    item.boxHeight,
    bossX,
    bossY,
    halfWidth,
    topExtent,
    bottomExtent,
  );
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

function probeBoxSize(damage: number, isCrit = false): { readonly boxWidth: number; readonly boxHeight: number } {
  const probe = new DamageNumberPool(
    { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
    20261430,
    ROAD_BOUNDS,
  );
  const item = probe.spawn({
    x: 270,
    y: 420,
    damage,
    isCrit,
    armorMitigated: false,
  });
  return { boxWidth: item.boxWidth, boxHeight: item.boxHeight };
}

interface TextCallRecord {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly maxWidth: number | undefined;
  readonly font: string;
  readonly textAlign: CanvasTextAlign;
}

interface MinimalCanvasSpy {
  readonly ctx: CanvasRenderingContext2D;
  readonly textCalls: TextCallRecord[];
  clearCalls(): void;
}

function createMinimalCanvasSpy(): MinimalCanvasSpy {
  const textCalls: TextCallRecord[] = [];
  const stateStack: Array<{ font: string; textAlign: CanvasTextAlign }> = [];
  const noop = (): void => {};
  const ctxObj = {
    fillStyle: '#000000' as string | CanvasGradient | CanvasPattern,
    strokeStyle: '#000000' as string | CanvasGradient | CanvasPattern,
    lineWidth: 1,
    lineCap: 'butt' as CanvasLineCap,
    lineJoin: 'miter' as CanvasLineJoin,
    miterLimit: 10,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over' as GlobalCompositeOperation,
    shadowColor: 'rgba(0,0,0,0)',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    font: '10px sans-serif',
    textAlign: 'start' as CanvasTextAlign,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    save(): void {
      stateStack.push({ font: ctxObj.font, textAlign: ctxObj.textAlign });
    },
    restore(): void {
      const prev = stateStack.pop();
      if (prev !== undefined) {
        ctxObj.font = prev.font;
        ctxObj.textAlign = prev.textAlign;
      }
    },
    translate: noop,
    rotate: noop,
    scale: noop,
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    rect: noop,
    roundRect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    setLineDash: noop,
    getLineDash: (): number[] => [],
    strokeText: noop,
    measureText: (text: string): TextMetrics => ({ width: text.length * 8 } as TextMetrics),
    createLinearGradient: (): CanvasGradient => ({ addColorStop: noop } as unknown as CanvasGradient),
    createRadialGradient: (): CanvasGradient => ({ addColorStop: noop } as unknown as CanvasGradient),
    fillText(text: string, x: number, y: number, maxWidth?: number): void {
      textCalls.push({
        text,
        x,
        y,
        maxWidth,
        font: ctxObj.font,
        textAlign: ctxObj.textAlign,
      });
    },
  };

  return {
    ctx: ctxObj as unknown as CanvasRenderingContext2D,
    textCalls,
    clearCalls(): void {
      textCalls.length = 0;
    },
  };
}

function makeHudSnapshot(overrides: Partial<RenderWorldSnapshot> = {}): RenderWorldSnapshot {
  const width = overrides.width ?? 1280;
  const height = overrides.height ?? 720;
  const road: RenderRoadBounds = overrides.road ?? {
    left: 260,
    right: 1020,
    top: 0,
    bottom: height,
    orientation: 'vertical',
  };
  return {
    tick: overrides.tick ?? 60,
    width,
    height,
    road,
    elapsedMs: overrides.elapsedMs ?? 1000,
    phase: overrides.phase ?? 'combat',
    tide: overrides.tide ?? 3,
    totalTides: overrides.totalTides ?? 10,
    tideProgress: overrides.tideProgress ?? 0.45,
    kills: overrides.kills ?? 42,
    turret: overrides.turret ?? {
      x: (road.left + road.right) * 0.5,
      y: height - 56,
      aimAngle: -Math.PI / 2,
      hp: 85,
      maxHp: 100,
      heat: 24,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: overrides.enemies ?? [],
    projectiles: overrides.projectiles ?? [],
    defenseLineY: overrides.defenseLineY,
  };
}

interface MinimalHudTextCacheView {
  tide: number;
  totalTides: number;
  wide: boolean;
  tideText: string;
  kills: number;
  killsText: string;
  hitstopMs: number;
  hitstopText: string;
}

interface CacheSpyMetrics {
  tideWrites: number;
  tideReads: number;
  killsWrites: number;
  killsReads: number;
  hitstopWrites: number;
  hitstopReads: number;
}

function attachCacheAccessSpies(cache: MinimalHudTextCacheView): CacheSpyMetrics {
  const metrics: CacheSpyMetrics = {
    tideWrites: 0,
    tideReads: 0,
    killsWrites: 0,
    killsReads: 0,
    hitstopWrites: 0,
    hitstopReads: 0,
  };

  let tideTextVal = cache.tideText;
  let killsTextVal = cache.killsText;
  let hitstopTextVal = cache.hitstopText;

  Object.defineProperty(cache, 'tideText', {
    configurable: true,
    enumerable: true,
    get(): string {
      metrics.tideReads += 1;
      return tideTextVal;
    },
    set(next: string): void {
      metrics.tideWrites += 1;
      tideTextVal = next;
    },
  });

  Object.defineProperty(cache, 'killsText', {
    configurable: true,
    enumerable: true,
    get(): string {
      metrics.killsReads += 1;
      return killsTextVal;
    },
    set(next: string): void {
      metrics.killsWrites += 1;
      killsTextVal = next;
    },
  });

  Object.defineProperty(cache, 'hitstopText', {
    configurable: true,
    enumerable: true,
    get(): string {
      metrics.hitstopReads += 1;
      return hitstopTextVal;
    },
    set(next: string): void {
      metrics.hitstopWrites += 1;
      hitstopTextVal = next;
    },
  });

  return metrics;
}

describe('[R143-1 · P1] DamageNumberPool In-Flight Post-Hold Constraints & 0.5px Boss Pad Alignment', () => {
  it('R143-1A (canAcceptSoftAvoidNudge): right-flank non-Boss soft-avoid neighbor never nudges a floating popup into the 0.5px Boss silhouette pad across multi-frame 60Hz updates', () => {
    const bossX = 300;
    const bossY = 300;
    const bossHalfW = 60;
    const bossTop = 40;
    const bossBot = 40;
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261431,
      ROAD_BOUNDS,
    );
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });

    // Spawn 0.7px outside strict Boss right edge (0.2px outside the 0.5px pad).
    const spawnX = bossX + bossHalfW + halfW + 0.7;
    const spawnY = bossY;
    const spawned = pool.spawn({
      x: spawnX,
      y: spawnY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    expect(spawned.x).toBeCloseTo(spawnX, 4);
    expect(overlapsPaddedBossSilhouette(spawned, bossX, bossY, bossHalfW, bossTop, bossBot)).toBe(false);

    // Place a non-Boss soft-avoid neighbor to the right grazing by 0.05px so primaryStep = 0.55px
    // leftward would land at bossRight + halfW + 0.15px (outside strict Boss, inside 0.5px pad!).
    const neighborRawR = 14;
    const neighborEffR = neighborRawR + HULL_RIM_PAD_PX;
    const neighborX = spawnX + halfW + neighborEffR - 0.05;
    const neighborY = bossY;
    const candX = spawnX - 0.55;
    expect(
      overlapsBossSilhouetteStrictAt(candX, spawnY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(candX, spawnY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    pool.setNonBossBodyAvoidance([neighborX, neighborY, neighborRawR], 1, ['right-soft-neighbor']);

    for (let frame = 0; frame < 12; frame += 1) {
      pool.update(16.6667);
      const view = pool.getActiveView();
      expect(view).toHaveLength(1);
      const live = view[0]!;
      expect(
        overlapsPaddedBossSilhouette(live, bossX, bossY, bossHalfW, bossTop, bossBot),
        `Frame ${frame}: (${live.x.toFixed(4)}, ${live.y.toFixed(4)}) penetrated 0.5px Boss pad via soft-avoid nudge (paddedRight=${(bossX + bossHalfW + halfW + BOSS_CROWN_CLAMP_PAD_PX).toFixed(4)})`,
      ).toBe(false);
      expect(live.y - halfH).toBeGreaterThanOrEqual(ROAD_BOUNDS.top - 1e-4);
      expect(live.y + halfH).toBeLessThanOrEqual(ROAD_BOUNDS.bottom + 1e-4);
    }
  });

  it('R143-1B (isFlippedBarHoldCandidateValid): overhead non-Boss flipped bar hold whose belowY falls inside the 0.5px Boss crown pad never pushes a rising popup into the pad', () => {
    const bossX = 300;
    const bossY = 300;
    const bossHalfW = 60;
    const bossTop = 40;
    const bossBot = 40;
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfH = boxHeight * 0.5;
    const paddedBossTopCenterY = bossY - bossTop - halfH - BOSS_CROWN_CLAMP_PAD_PX;

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 28, lifetimeMs: 900 } },
      20261432,
      ROAD_BOUNDS,
    );
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });

    // Spawn cleanly on top of the 0.5px padded Boss crown.
    const spawned = pool.spawn({
      x: bossX,
      y: paddedBossTopCenterY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    expect(spawned.y).toBeCloseTo(paddedBossTopCenterY, 4);
    expect(overlapsPaddedBossSilhouette(spawned, bossX, bossY, bossHalfW, bossTop, bossBot)).toBe(false);

    // Position a non-Boss flipped bar above the popup so prevY - halfH = barMaxY + 0.25 >= barMaxY
    // while minClearY = barMaxY + halfH + 0.5 = paddedBossTopCenterY + 0.25 falls 0.25px inside 0.5px Boss pad!
    const barMaxY = paddedBossTopCenterY - halfH - 0.25;
    const barMinY = barMaxY - 8;
    const barMinX = bossX - 50;
    const barMaxX = bossX + 50;
    const belowY = barMaxY + halfH + 0.5;
    expect(
      overlapsBossSilhouetteStrictAt(bossX, belowY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(bossX, belowY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    pool.setNonBossFlippedBarExclusions([barMinX, barMaxX, barMinY, barMaxY], 1);
    pool.getActiveView();

    for (let frame = 0; frame < 12; frame += 1) {
      pool.update(16.6667);
      const view = pool.getActiveView();
      expect(view).toHaveLength(1);
      const live = view[0]!;
      expect(
        overlapsPaddedBossSilhouette(live, bossX, bossY, bossHalfW, bossTop, bossBot),
        `Frame ${frame}: (${live.x.toFixed(4)}, ${live.y.toFixed(4)}) penetrated 0.5px Boss pad via flipped-bar hold (paddedTopY=${paddedBossTopCenterY.toFixed(4)})`,
      ).toBe(false);
      expect(
        overlapsRect(live, barMinX, barMaxX, barMinY, barMaxY),
        `Frame ${frame}: popup must remain clear of non-Boss flipped bar`,
      ).toBe(false);
    }
  });

  it('R143-1C-i (update() belowFloorY): corridor belowFloorY hold never shoves a rising popup into the 0.5px Boss silhouette pad', () => {
    const bossX = 300;
    const bossY = 300;
    const bossHalfW = 60;
    const bossTop = 40;
    const bossBot = 40;
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfH = boxHeight * 0.5;
    const paddedBossTopCenterY = bossY - bossTop - halfH - BOSS_CROWN_CLAMP_PAD_PX;

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 28, lifetimeMs: 900 } },
      20261433,
      ROAD_BOUNDS,
    );
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });

    const spawned = pool.spawn({
      x: bossX,
      y: paddedBossTopCenterY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    expect(spawned.y).toBeCloseTo(paddedBossTopCenterY, 4);
    expect(overlapsPaddedBossSilhouette(spawned, bossX, bossY, bossHalfW, bossTop, bossBot)).toBe(false);

    // Set corridorMaxY = prevY - halfH - 0.2 so belowFloorY = corrMaxY + halfH + 0.5 = paddedBossTopCenterY + 0.3
    // (0.2px outside strict Boss crown yet 0.3px INSIDE the 0.5px Boss pad!).
    const corrMinX = 220;
    const corrMaxX = 380;
    const corrMaxY = paddedBossTopCenterY - halfH - 0.2;
    const belowFloorY = corrMaxY + halfH + 0.5;
    expect(
      overlapsBossSilhouetteStrictAt(bossX, belowFloorY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(bossX, belowFloorY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    pool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    pool.getActiveView();

    for (let frame = 0; frame < 10; frame += 1) {
      pool.update(16.6667);
      const view = pool.getActiveView();
      expect(view).toHaveLength(1);
      const live = view[0]!;
      expect(
        overlapsPaddedBossSilhouette(live, bossX, bossY, bossHalfW, bossTop, bossBot),
        `Frame ${frame}: (${live.x.toFixed(4)}, ${live.y.toFixed(4)}) penetrated 0.5px Boss pad via update() belowFloorY`,
      ).toBe(false);
      expect(
        overlapsRect(live, corrMinX, corrMaxX, ROAD_BOUNDS.top, corrMaxY),
        `Frame ${frame}: popup must remain outside Boss entrance corridor`,
      ).toBe(false);
    }
  });

  it('R143-1C-ii (violatesResidualWideExclusions): rejects wide-crit placement inside the 0.5px Boss silhouette pad while permitting exact padded-edge placement', () => {
    const bossX = 300;
    const bossY = 300;
    const bossHalfW = 60;
    const bossTop = 40;
    const bossBot = 40;

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, crit: { risePx: 0, lifetimeMs: 900 } },
      20261434,
      ROAD_BOUNDS,
    );
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });

    const critItem = pool.spawn({
      targetId: 'escort-wide-crit',
      x: 460,
      y: bossY,
      damage: 9999,
      isCrit: true,
      armorMitigated: false,
    });
    const halfW = critItem.boxWidth * 0.5;
    const insidePadX = bossX + bossHalfW + halfW + 0.25;
    const exactPaddedX = bossX + bossHalfW + halfW + BOSS_CROWN_CLAMP_PAD_PX;

    expect(
      overlapsBossSilhouetteStrictAt(
        insidePadX,
        bossY,
        critItem.boxWidth,
        critItem.boxHeight,
        bossX,
        bossY,
        bossHalfW,
        bossTop,
        bossBot,
      ),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(
        insidePadX,
        bossY,
        critItem.boxWidth,
        critItem.boxHeight,
        bossX,
        bossY,
        bossHalfW,
        bossTop,
        bossBot,
      ),
    ).toBe(true);

    interface InternalResidualWidePool {
      readonly slots: ReadonlyArray<{ readonly id: number }>;
      violatesResidualWideExclusions(slot: unknown, x: number, y: number, avoidCorridor: boolean): boolean;
    }
    const internal = pool as unknown as InternalResidualWidePool;
    const critSlot = internal.slots.find((s) => s.id === critItem.id);
    expect(critSlot).toBeDefined();

    // Candidate 0.25px inside the 0.5px Boss pad MUST be rejected by violatesResidualWideExclusions!
    expect(internal.violatesResidualWideExclusions(critSlot, insidePadX, bossY, false)).toBe(true);
    // Exact padded right edge MUST remain accepted (honoring 1e-9 ULP tolerance)!
    expect(internal.violatesResidualWideExclusions(critSlot, exactPaddedX, bossY, false)).toBe(false);
  });

  it('R143-1C-iii (holdSlotOutsideBossSilhouette 1-ULP steadiness): a popup rising cleanly along exact paddedRight with -1e-14 IEEE-754 ULP subtraction deficit is NOT falsely pushed back down', () => {
    const bossHalfW = 60;
    const bossTop = 40;
    const bossBot = 40;
    const bossY = 300;
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;

    // Locate a deterministic bossX where (bossX + (halfW + bossHalfW) + 0.5) - bossX < halfW + bossHalfW + 0.5
    // by IEEE-754 1-ULP (~1e-14), exposing tolerance-free entersPadded mis-triggers.
    let bossX = Number.NaN;
    for (let step = 0; step < 200; step += 1) {
      const candidateBx = 240 + step * 0.1;
      const paddedRight = candidateBx + (halfW + bossHalfW) + BOSS_CROWN_CLAMP_PAD_PX;
      const ulpDiff = paddedRight - candidateBx - (halfW + bossHalfW + BOSS_CROWN_CLAMP_PAD_PX);
      if (ulpDiff < 0 && Math.abs(ulpDiff) < 1e-12) {
        bossX = candidateBx;
        break;
      }
    }
    expect(Number.isFinite(bossX)).toBe(true);

    const paddedRightX = bossX + (halfW + bossHalfW) + BOSS_CROWN_CLAMP_PAD_PX;
    const paddedBotCenterY = bossY + bossBot + halfH + BOSS_CROWN_CLAMP_PAD_PX;
    expect(paddedRightX - bossX).toBeLessThan(halfW + bossHalfW + BOSS_CROWN_CLAMP_PAD_PX);
    expect(
      overlapsPaddedBossSilhouetteAt(
        paddedRightX,
        bossY,
        boxWidth,
        boxHeight,
        bossX,
        bossY,
        bossHalfW,
        bossTop,
        bossBot,
      ),
    ).toBe(false);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 42, lifetimeMs: 900 } },
      20261435,
      ROAD_BOUNDS,
    );
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });

    // Spawn at exact paddedRightX and 0.9px below bossBotY so prevClearY (0.9) > prevClearX (0.5):
    // if holdSlotOutsideBossSilhouette mis-fires on the -1e-14 ULP deficit as y rises into (paddedTopY, paddedBotY),
    // it picks holdAxisY=true (wasBot) and pins slot.y back down to paddedBotCenterY instead of letting it rise!
    const startY = paddedBotCenterY + 0.4;
    const spawned = pool.spawn({
      x: paddedRightX,
      y: startY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    expect(spawned.x).toBe(paddedRightX);
    expect(spawned.y).toBeCloseTo(startY, 6);

    let prevY = spawned.y;
    for (let frame = 0; frame < 6; frame += 1) {
      pool.update(16.6667);
      const view = pool.getActiveView();
      expect(view).toHaveLength(1);
      const live = view[0]!;
      expect(live.x).toBe(paddedRightX);
      expect(
        live.y,
        `Frame ${frame}: popup on exact paddedRightX must rise monotonically without 1-ULP false push`,
      ).toBeLessThan(prevY);
      if (frame === 0) {
        // Without a 1-ULP false trigger in holdSlotOutsideBossSilhouette, frame 0 rises freely
        // ~2.3px past paddedBotCenterY instead of being falsely clamped back to paddedBotCenterY!
        expect(
          live.y,
          `Frame 0: popup at exact paddedRightX (ulp deficit ~1e-14) was falsely pinned at paddedBotCenterY=${paddedBotCenterY.toFixed(4)}`,
        ).toBeLessThan(paddedBotCenterY - 1.0);
      }
      expect(overlapsPaddedBossSilhouette(live, bossX, bossY, bossHalfW, bossTop, bossBot)).toBe(false);
      prevY = live.y;
    }
    // By frame 6, the rising popup must have traveled well above paddedBotCenterY alongside the right flank.
    expect(prevY).toBeLessThan(paddedBotCenterY - 4);
  });
});

describe('[R143-4 · P2] CanvasRenderer drawMinimalHud() 60Hz Zero-GC String Cache', () => {
  it('R143-4A: reuses cached tide/kills/hitstop strings with 0 template allocations across 60 steady frames and bit-exact fillText output', () => {
    const renderer = new CanvasRenderer();
    const internal = renderer as unknown as { minimalHudTextCache?: MinimalHudTextCacheView };
    expect(internal.minimalHudTextCache).toBeDefined();
    const cache = internal.minimalHudTextCache!;
    const spyMetrics = attachCacheAccessSpies(cache);

    const pipeline = new FeedbackPipeline({ seed: 20261436, accessibility: DEFAULT_ACCESSIBILITY });
    pipeline.hitstop.trigger('boss_kill', 85);
    expect(pipeline.hitstop.isFrozen).toBe(true);

    const canvasSpy = createMinimalCanvasSpy();
    const snapshot = makeHudSnapshot({
      tide: 3,
      totalTides: 10,
      kills: 42,
      elapsedMs: 1200,
    });

    // Frame 1: cold cache warms each string exactly once.
    renderer.render(canvasSpy.ctx, snapshot, pipeline, {
      showAimReticle: false,
      showEnemyBars: false,
      showMinimalHud: true,
    });
    expect(spyMetrics.tideWrites).toBe(1);
    expect(spyMetrics.killsWrites).toBe(1);
    expect(spyMetrics.hitstopWrites).toBe(1);
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('第 3 / 10 潮');
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('击破 42');
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('顿帧 85ms');

    // Frames 2..60: identical HUD inputs -> 0 cache writes, 59 cache hits each, bit-exact text output!
    for (let frame = 2; frame <= 60; frame += 1) {
      canvasSpy.clearCalls();
      renderer.render(canvasSpy.ctx, snapshot, pipeline, {
        showAimReticle: false,
        showEnemyBars: false,
        showMinimalHud: true,
      });
      const texts = canvasSpy.textCalls.map((c) => c.text);
      expect(texts).toContain('第 3 / 10 潮');
      expect(texts).toContain('击破 42');
      expect(texts).toContain('顿帧 85ms');
    }

    expect(spyMetrics.tideWrites).toBe(1);
    expect(spyMetrics.killsWrites).toBe(1);
    expect(spyMetrics.hitstopWrites).toBe(1);
    expect(spyMetrics.tideReads).toBe(60);
    expect(spyMetrics.killsReads).toBe(60);
    expect(spyMetrics.hitstopReads).toBe(60);
  });

  it('R143-4B: selectively refreshes only the changed key on tide/totalTides/wide/kills/hitstopMs transitions, handles zero/invalid values, and preserves bit-exact layout across wide/compact/inline modes', () => {
    const renderer = new CanvasRenderer();
    const internal = renderer as unknown as { minimalHudTextCache?: MinimalHudTextCacheView };
    expect(internal.minimalHudTextCache).toBeDefined();
    const spyMetrics = attachCacheAccessSpies(internal.minimalHudTextCache!);

    const pipeline = new FeedbackPipeline({ seed: 20261437, accessibility: DEFAULT_ACCESSIBILITY });
    pipeline.hitstop.trigger('boss_kill', 85);
    const canvasSpy = createMinimalCanvasSpy();

    // Frame 1: edge case (0, 0, 0, 0) must still warm cleanly despite sentinel -1.
    const zeroPipeline = new FeedbackPipeline({ seed: 20261438, accessibility: DEFAULT_ACCESSIBILITY });
    zeroPipeline.hitstop.trigger('boss_kill', 50);
    zeroPipeline.hitstop.advance(49.8); // remainingMs = 0.2 -> rounds to 0ms while still frozen
    expect(zeroPipeline.hitstop.isFrozen).toBe(true);
    renderer.render(
      canvasSpy.ctx,
      makeHudSnapshot({ tide: 0, totalTides: 0, kills: 0 }),
      zeroPipeline,
      { showAimReticle: false, showEnemyBars: false, showMinimalHud: true },
    );
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('第 0 / 0 潮');
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('击破 0');
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('顿帧 0ms');
    expect(spyMetrics.tideWrites).toBe(1);
    expect(spyMetrics.killsWrites).toBe(1);
    expect(spyMetrics.hitstopWrites).toBe(1);

    // Invalid NaN/negative inputs sanitize to 0 and hit the existing (0, 0, 0) cache with 0 extra writes.
    canvasSpy.clearCalls();
    renderer.render(
      canvasSpy.ctx,
      makeHudSnapshot({ tide: Number.NaN, totalTides: -3, kills: -7 }),
      zeroPipeline,
      { showAimReticle: false, showEnemyBars: false, showMinimalHud: true },
    );
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('第 0 / 0 潮');
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('击破 0');
    expect(spyMetrics.tideWrites).toBe(1);
    expect(spyMetrics.killsWrites).toBe(1);

    // Switch to active pipeline (triggers reset() once), then verify selective per-field invalidation.
    canvasSpy.clearCalls();
    const wideRoad: RenderRoadBounds = {
      left: 260,
      right: 1020,
      top: 0,
      bottom: 720,
      orientation: 'vertical',
    };
    renderer.render(
      canvasSpy.ctx,
      makeHudSnapshot({ tide: 3, totalTides: 10, kills: 42, road: wideRoad }),
      pipeline,
      { showAimReticle: false, showEnemyBars: false, showMinimalHud: true },
    );
    const baseTideWrites = spyMetrics.tideWrites;
    const baseKillsWrites = spyMetrics.killsWrites;
    const baseHitstopWrites = spyMetrics.hitstopWrites;
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('第 3 / 10 潮');

    // 1. Change tide only (3 -> 4)
    canvasSpy.clearCalls();
    renderer.render(
      canvasSpy.ctx,
      makeHudSnapshot({ tide: 4, totalTides: 10, kills: 42, road: wideRoad }),
      pipeline,
      { showAimReticle: false, showEnemyBars: false, showMinimalHud: true },
    );
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('第 4 / 10 潮');
    expect(spyMetrics.tideWrites).toBe(baseTideWrites + 1);
    expect(spyMetrics.killsWrites).toBe(baseKillsWrites);
    expect(spyMetrics.hitstopWrites).toBe(baseHitstopWrites);

    // 2. Change totalTides only (10 -> 12)
    canvasSpy.clearCalls();
    renderer.render(
      canvasSpy.ctx,
      makeHudSnapshot({ tide: 4, totalTides: 12, kills: 42, road: wideRoad }),
      pipeline,
      { showAimReticle: false, showEnemyBars: false, showMinimalHud: true },
    );
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('第 4 / 12 潮');
    expect(spyMetrics.tideWrites).toBe(baseTideWrites + 2);
    expect(spyMetrics.killsWrites).toBe(baseKillsWrites);
    expect(spyMetrics.hitstopWrites).toBe(baseHitstopWrites);

    // 3. Toggle wide -> compact (rightW = 1280 - 1120 - 24 = 136 < 164)
    canvasSpy.clearCalls();
    const compactRoad: RenderRoadBounds = {
      left: 160,
      right: 1120,
      top: 0,
      bottom: 720,
      orientation: 'vertical',
    };
    renderer.render(
      canvasSpy.ctx,
      makeHudSnapshot({ tide: 4, totalTides: 12, kills: 42, road: compactRoad }),
      pipeline,
      { showAimReticle: false, showEnemyBars: false, showMinimalHud: true },
    );
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('第 4/12 潮');
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('击破 42');
    expect(spyMetrics.tideWrites).toBe(baseTideWrites + 3);
    expect(spyMetrics.killsWrites).toBe(baseKillsWrites);
    expect(spyMetrics.hitstopWrites).toBe(baseHitstopWrites);

    // 4. Steady compact frame incurs 0 writes
    canvasSpy.clearCalls();
    renderer.render(
      canvasSpy.ctx,
      makeHudSnapshot({ tide: 4, totalTides: 12, kills: 42, road: compactRoad }),
      pipeline,
      { showAimReticle: false, showEnemyBars: false, showMinimalHud: true },
    );
    expect(spyMetrics.tideWrites).toBe(baseTideWrites + 3);
    expect(spyMetrics.killsWrites).toBe(baseKillsWrites);
    expect(spyMetrics.hitstopWrites).toBe(baseHitstopWrites);

    // 5. Change kills only (42 -> 43)
    canvasSpy.clearCalls();
    renderer.render(
      canvasSpy.ctx,
      makeHudSnapshot({ tide: 4, totalTides: 12, kills: 43, road: compactRoad }),
      pipeline,
      { showAimReticle: false, showEnemyBars: false, showMinimalHud: true },
    );
    expect(canvasSpy.textCalls.map((c) => c.text)).toContain('击破 43');
    expect(spyMetrics.tideWrites).toBe(baseTideWrites + 3);
    expect(spyMetrics.killsWrites).toBe(baseKillsWrites + 1);
    expect(spyMetrics.hitstopWrites).toBe(baseHitstopWrites);

    // 6. Change hitstopMs only (85 -> 68 via 17ms tick) + horizontal inlineRow1Hitstop & compact inline placements
    pipeline.hitstop.advance(17);
    canvasSpy.clearCalls();
    const horizInlineRow1Road: RenderRoadBounds = {
      left: 0,
      right: 1280,
      top: 96,
      bottom: 640,
      orientation: 'horizontal',
    };
    renderer.render(
      canvasSpy.ctx,
      makeHudSnapshot({ width: 1280, height: 720, tide: 4, totalTides: 12, kills: 43, road: horizInlineRow1Road }),
      pipeline,
      { showAimReticle: false, showEnemyBars: false, showMinimalHud: true },
    );
    const hitstopRow1 = canvasSpy.textCalls.find((c) => c.text.startsWith('顿帧'));
    expect(hitstopRow1?.text).toBe('顿帧 68ms');
    expect(hitstopRow1?.y).toBe(28); // pad (16) + 12
    expect(hitstopRow1?.textAlign).toBe('right');
    expect(spyMetrics.hitstopWrites).toBe(baseHitstopWrites + 1);

    // Compact horizontal inline placement keeps hitstopMs=68 cached (0 extra hitstop writes)
    canvasSpy.clearCalls();
    const horizCompactRoad: RenderRoadBounds = {
      left: 0,
      right: 320,
      top: 96,
      bottom: 320,
      orientation: 'horizontal',
    };
    renderer.render(
      canvasSpy.ctx,
      makeHudSnapshot({ width: 320, height: 360, tide: 4, totalTides: 12, kills: 43, road: horizCompactRoad }),
      pipeline,
      { showAimReticle: false, showEnemyBars: false, showMinimalHud: true },
    );
    const hitstopCompact = canvasSpy.textCalls.find((c) => c.text.startsWith('顿帧'));
    expect(hitstopCompact?.text).toBe('顿帧 68ms');
    expect(hitstopCompact?.y).toBe(69); // pad (16) + 53
    expect(spyMetrics.hitstopWrites).toBe(baseHitstopWrites + 1);
  });

  it('R143-4C: isolates minimalHudTextCache per CanvasRenderer instance so alternating renders never thrash caches', () => {
    const rendererA = new CanvasRenderer();
    const rendererB = new CanvasRenderer();
    const cacheA = (rendererA as unknown as { minimalHudTextCache?: MinimalHudTextCacheView })
      .minimalHudTextCache;
    const cacheB = (rendererB as unknown as { minimalHudTextCache?: MinimalHudTextCacheView })
      .minimalHudTextCache;
    expect(cacheA).toBeDefined();
    expect(cacheB).toBeDefined();
    expect(cacheA).not.toBe(cacheB);

    const spyA = attachCacheAccessSpies(cacheA!);
    const spyB = attachCacheAccessSpies(cacheB!);
    const pipeA = new FeedbackPipeline({ seed: 20261439, accessibility: DEFAULT_ACCESSIBILITY });
    const pipeB = new FeedbackPipeline({ seed: 20261440, accessibility: DEFAULT_ACCESSIBILITY });
    pipeA.hitstop.trigger('boss_kill', 50);
    pipeB.hitstop.trigger('boss_kill', 90);
    const snapA = makeHudSnapshot({ tide: 2, totalTides: 8, kills: 11 });
    const snapB = makeHudSnapshot({ tide: 5, totalTides: 10, kills: 77 });
    const canvasSpy = createMinimalCanvasSpy();

    for (let i = 0; i < 10; i += 1) {
      canvasSpy.clearCalls();
      rendererA.render(canvasSpy.ctx, snapA, pipeA, {
        showAimReticle: false,
        showEnemyBars: false,
        showMinimalHud: true,
      });
      expect(canvasSpy.textCalls.map((c) => c.text)).toContain('第 2 / 8 潮');
      expect(canvasSpy.textCalls.map((c) => c.text)).toContain('击破 11');
      expect(canvasSpy.textCalls.map((c) => c.text)).toContain('顿帧 50ms');

      canvasSpy.clearCalls();
      rendererB.render(canvasSpy.ctx, snapB, pipeB, {
        showAimReticle: false,
        showEnemyBars: false,
        showMinimalHud: true,
      });
      expect(canvasSpy.textCalls.map((c) => c.text)).toContain('第 5 / 10 潮');
      expect(canvasSpy.textCalls.map((c) => c.text)).toContain('击破 77');
      expect(canvasSpy.textCalls.map((c) => c.text)).toContain('顿帧 90ms');
    }

    expect(spyA.tideWrites).toBe(1);
    expect(spyA.killsWrites).toBe(1);
    expect(spyA.hitstopWrites).toBe(1);
    expect(spyB.tideWrites).toBe(1);
    expect(spyB.killsWrites).toBe(1);
    expect(spyB.hitstopWrites).toBe(1);
  });
});
