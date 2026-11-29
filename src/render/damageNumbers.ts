import { DEFAULT_FEEL_CONFIG, clamp, clamp01, normalizeFeelConfig, sanitizeDtMs } from './config';
import type { DamageNumberTierConfig, DamageNumbersConfig, PartialFeelConfig } from './config';
import type { RenderRoadBounds } from './contracts';
import { PALETTE } from './palette';

export type DamageNumberTier = 'normal' | 'crit' | 'armored';

export interface DamageNumberSpawnParams {
  readonly x: number;
  readonly y: number;
  readonly damage: number;
  readonly isCrit: boolean;
  readonly armorMitigated: boolean;
  readonly targetId?: string | undefined;
  readonly entityX?: number | undefined;
  readonly entityY?: number | undefined;
  readonly entityRadius?: number | undefined;
  readonly bounds?: RenderRoadBounds | null | undefined;
  readonly revealDelayMs?: number | undefined;
}

export interface PendingImpactSlash {
  readonly id: number;
  readonly originX: number;
  readonly originY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly alpha: number;
}

export interface DamageNumberItem {
  readonly id: number;
  readonly text: string;
  readonly damage: number;
  readonly x: number;
  readonly y: number;
  readonly tier: DamageNumberTier;
  readonly fontSizePx: number;
  readonly color: string;
  readonly strokeColor: string;
  readonly scale: number;
  readonly alpha: number;
  readonly ageMs: number;
  readonly lifetimeMs: number;
  readonly targetId: string | null;
  readonly originX: number;
  readonly originY: number;
  readonly comboIndex: number;
  readonly boxWidth: number;
  readonly boxHeight: number;
  readonly tiltRad: number;
  readonly slashAlpha: number;
}

const SAFE_MARGIN_X = 36;
const SAFE_MARGIN_Y = 24;
const OVERLAP_GAP_X = 8;
const OVERLAP_GAP_Y = 6;
const ENTITY_FOLLOW_MS = 120;
const ENTITY_FOLLOW_RATIO = 0.55;
const COMBO_WINDOW_MS = 520;
const MAX_COMBO_ENTRIES = 128;
const CRIT_OVERSHOOT_RATIO = 0.62;
const CRIT_OVERSHOOT_SCALE = 0.94;
const CRIT_TILT_START_RAD = -0.095;
const CRIT_TILT_REST_RAD = -0.025;
const CRIT_SLASH_DURATION_MS = 130;
const EMPTY_PENDING_SLASHES: readonly PendingImpactSlash[] = [];

interface SafeRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

interface TargetComboEntry {
  count: number;
  lastSpawnTimeMs: number;
}

interface ComboFanSpec {
  readonly fanX: number;
  readonly fanY: number;
  readonly driftVx: number;
}

interface EntityAnchor {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

function normalizeRoadBounds(bounds: RenderRoadBounds | null | undefined): RenderRoadBounds | null {
  if (!bounds) {
    return null;
  }
  if (
    !Number.isFinite(bounds.left) ||
    !Number.isFinite(bounds.right) ||
    !Number.isFinite(bounds.top) ||
    !Number.isFinite(bounds.bottom)
  ) {
    return null;
  }
  const left = Math.min(bounds.left, bounds.right);
  const right = Math.max(bounds.left, bounds.right);
  const top = Math.min(bounds.top, bounds.bottom);
  const bottom = Math.max(bounds.top, bounds.bottom);
  return bounds.orientation !== undefined
    ? { left, right, top, bottom, orientation: bounds.orientation }
    : { left, right, top, bottom };
}

function computeVisualBox(
  tier: DamageNumberTier,
  text: string,
  fontSizePx: number,
): { readonly boxWidth: number; readonly boxHeight: number } {
  const len = Math.max(1, text.length);
  switch (tier) {
    case 'crit':
      return {
        boxWidth: Math.max(84, len * fontSizePx * 0.68 + 40),
        boxHeight: fontSizePx + 24,
      };
    case 'armored':
      return {
        boxWidth: Math.max(46, len * fontSizePx * 0.66 + 22),
        boxHeight: fontSizePx + 8,
      };
    case 'normal':
      return {
        boxWidth: Math.max(46, len * fontSizePx * 0.68 + 16),
        boxHeight: fontSizePx + 10,
      };
  }
}

function requiredSpacing(
  aBoxW: number,
  aBoxH: number,
  bBoxW: number,
  bBoxH: number,
  minSpacingX: number,
  minSpacingY: number,
): { readonly reqX: number; readonly reqY: number } {
  return {
    reqX: Math.max(minSpacingX, (aBoxW + bBoxW) * 0.5 + OVERLAP_GAP_X),
    reqY: Math.max(minSpacingY, (aBoxH + bBoxH) * 0.5 + OVERLAP_GAP_Y),
  };
}

function computeSafeRect(
  risePx: number,
  boxWidth: number,
  boxHeight: number,
  bounds: RenderRoadBounds | null,
  reserveRiseHeadroom: boolean,
): SafeRect | null {
  if (!bounds) {
    return null;
  }
  const padX = Math.max(SAFE_MARGIN_X, boxWidth * 0.5 + 4);
  const rawMinX = bounds.left + padX;
  const rawMaxX = bounds.right - padX;
  let minX: number;
  let maxX: number;
  if (rawMinX <= rawMaxX) {
    minX = rawMinX;
    maxX = rawMaxX;
  } else {
    const midX = (bounds.left + bounds.right) * 0.5;
    minX = midX;
    maxX = midX;
  }

  const height = bounds.bottom - bounds.top;
  const desiredPadY = Math.max(SAFE_MARGIN_Y, boxHeight * 0.5 + 4);
  const padY = Math.min(desiredPadY, height * 0.25);
  const maxY = bounds.bottom - padY;
  const headroom = reserveRiseHeadroom ? Math.max(0, risePx) : 0;
  const minY = Math.min(maxY, bounds.top + padY + headroom);
  return { minX, maxX, minY, maxY };
}

function resolveComboFan(comboIndex: number): ComboFanSpec {
  switch (comboIndex) {
    case 0:
      return { fanX: 0, fanY: 0, driftVx: 6 };
    case 1:
      return { fanX: -40, fanY: -10, driftVx: -22 };
    case 2:
      return { fanX: 42, fanY: -18, driftVx: 22 };
    case 3:
      return { fanX: -46, fanY: -30, driftVx: -24 };
    default: {
      const extra = comboIndex - 3;
      const sign = comboIndex % 2 === 0 ? 1 : -1;
      return {
        fanX: sign * Math.min(84, 48 + extra * 8),
        fanY: -30 - Math.min(48, extra * 12),
        driftVx: sign * 24,
      };
    }
  }
}

export function countDamageNumberOverlaps(
  items: readonly DamageNumberItem[],
  minSpacingX = DEFAULT_FEEL_CONFIG.damageNumbers.minSpacingX,
  minSpacingY = DEFAULT_FEEL_CONFIG.damageNumbers.minSpacingY,
): number {
  const safeMinX = Number.isFinite(minSpacingX) ? Math.max(0, minSpacingX) : 0;
  const safeMinY = Number.isFinite(minSpacingY) ? Math.max(0, minSpacingY) : 0;
  let overlaps = 0;

  for (let i = 0; i < items.length; i += 1) {
    const a = items[i];
    if (!a) {
      continue;
    }
    for (let j = i + 1; j < items.length; j += 1) {
      const b = items[j];
      if (!b) {
        continue;
      }
      const { reqX, reqY } = requiredSpacing(
        a.boxWidth,
        a.boxHeight,
        b.boxWidth,
        b.boxHeight,
        safeMinX,
        safeMinY,
      );
      if (Math.abs(a.x - b.x) < reqX - 1e-4 && Math.abs(a.y - b.y) < reqY - 1e-4) {
        overlaps += 1;
      }
    }
  }

  return overlaps;
}

interface DamageNumberSlot {
  active: boolean;
  id: number;
  text: string;
  damage: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  originX: number;
  originY: number;
  risePx: number;
  driftVx: number;
  sepOffsetX: number;
  sepOffsetY: number;
  tier: DamageNumberTier;
  fontSizePx: number;
  color: string;
  strokeColor: string;
  popScaleStart: number;
  popDurationMs: number;
  scale: number;
  alpha: number;
  ageMs: number;
  lifetimeMs: number;
  targetId: string | null;
  lastTargetX: number;
  lastTargetY: number;
  comboIndex: number;
  boxWidth: number;
  boxHeight: number;
  tiltRad: number;
  slashAlpha: number;
  slashElapsedMs: number;
  revealDelayMs: number;
  hasBoundsOverride: boolean;
  overrideBounds: RenderRoadBounds | null;
}

function createEmptySlot(): DamageNumberSlot {
  return {
    active: false,
    id: 0,
    text: '',
    damage: 0,
    startX: 0,
    startY: 0,
    x: 0,
    y: 0,
    originX: 0,
    originY: 0,
    risePx: 0,
    driftVx: 0,
    sepOffsetX: 0,
    sepOffsetY: 0,
    tier: 'normal',
    fontSizePx: DEFAULT_FEEL_CONFIG.damageNumbers.normal.fontSizePx,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    popScaleStart: 1,
    popDurationMs: 0,
    scale: 1,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: DEFAULT_FEEL_CONFIG.damageNumbers.normal.lifetimeMs,
    targetId: null,
    lastTargetX: 0,
    lastTargetY: 0,
    comboIndex: 0,
    boxWidth: 46,
    boxHeight: 36,
    tiltRad: 0,
    slashAlpha: 0,
    slashElapsedMs: 0,
    revealDelayMs: 0,
    hasBoundsOverride: false,
    overrideBounds: null,
  };
}

function slotToItem(slot: DamageNumberSlot): DamageNumberItem {
  return {
    id: slot.id,
    text: slot.text,
    damage: slot.damage,
    x: slot.x,
    y: slot.y,
    tier: slot.tier,
    fontSizePx: slot.fontSizePx,
    color: slot.color,
    strokeColor: slot.strokeColor,
    scale: slot.scale,
    alpha: slot.alpha,
    ageMs: slot.ageMs,
    lifetimeMs: slot.lifetimeMs,
    targetId: slot.targetId,
    originX: slot.originX,
    originY: slot.originY,
    comboIndex: slot.comboIndex,
    boxWidth: slot.boxWidth,
    boxHeight: slot.boxHeight,
    tiltRad: slot.tiltRad,
    slashAlpha: slot.slashAlpha,
  };
}

export class DamageNumberPool {
  private config: DamageNumbersConfig;
  private slots: DamageNumberSlot[];
  private roadBounds: RenderRoadBounds | null;
  private prngState: number;
  private nextId = 1;
  private clockMs = 0;
  private targetComboMap = new Map<string, TargetComboEntry>();
  private snapshotDirty = true;
  private cachedSnapshot: readonly DamageNumberItem[] = [];

  constructor(
    config?: PartialFeelConfig['damageNumbers'],
    seed = 0x5a17c3d1,
    bounds: RenderRoadBounds | null = null,
  ) {
    this.config = normalizeFeelConfig({ damageNumbers: config }, DEFAULT_FEEL_CONFIG).damageNumbers;
    this.slots = Array.from({ length: this.config.maxActive }, createEmptySlot);
    this.roadBounds = normalizeRoadBounds(bounds);
    this.prngState = (seed >>> 0) || 0x9e3779b9;
  }

  get bounds(): RenderRoadBounds | null {
    return this.roadBounds;
  }

  setBounds(bounds: RenderRoadBounds | null): void {
    this.roadBounds = normalizeRoadBounds(bounds);
  }

  setConfig(config: PartialFeelConfig['damageNumbers']): void {
    const prevCapacity = this.slots.length;
    this.config = normalizeFeelConfig(
      { damageNumbers: config },
      { ...DEFAULT_FEEL_CONFIG, damageNumbers: this.config },
    ).damageNumbers;
    const nextCapacity = this.config.maxActive;
    if (nextCapacity !== prevCapacity) {
      const activeSlots = this.slots
        .filter((slot) => slot.active)
        .sort((a, b) => {
          const critDiff = (b.tier === 'crit' ? 1 : 0) - (a.tier === 'crit' ? 1 : 0);
          if (critDiff !== 0) {
            return critDiff;
          }
          const ratioA = a.lifetimeMs > 0 ? a.ageMs / a.lifetimeMs : 1;
          const ratioB = b.lifetimeMs > 0 ? b.ageMs / b.lifetimeMs : 1;
          if (ratioA !== ratioB) {
            return ratioA - ratioB;
          }
          return b.id - a.id;
        });
      const nextSlots = Array.from({ length: nextCapacity }, createEmptySlot);
      const keepCount = Math.min(activeSlots.length, nextCapacity);
      for (let i = 0; i < keepCount; i += 1) {
        const kept = activeSlots[i];
        if (kept) {
          nextSlots[i] = kept;
        }
      }
      this.slots = nextSlots;
      this.snapshotDirty = true;
    }
    if (!this.config.handoffEnabled) {
      let released = false;
      for (const slot of this.slots) {
        if (slot.active && slot.revealDelayMs > 0) {
          slot.revealDelayMs = 0;
          if (slot.tier === 'crit') {
            slot.slashAlpha = clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS);
          }
          released = true;
        }
      }
      if (released) {
        this.resolveActiveCollisions();
        this.snapshotDirty = true;
      }
    }
  }

  private nextRandom(): number {
    this.prngState = (this.prngState + 0x6d2b79f5) | 0;
    let t = this.prngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private allocateSlotIndex(): number {
    let oldestNonCritIndex = -1;
    let oldestNonCritRatio = -1;
    let oldestNonCritId = Number.POSITIVE_INFINITY;
    let oldestAnyIndex = 0;
    let oldestAnyRatio = -1;
    let oldestAnyId = Number.POSITIVE_INFINITY;

    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (!slot || !slot.active) {
        return i;
      }
      const ratio = slot.lifetimeMs > 0 ? slot.ageMs / slot.lifetimeMs : 1;
      if (ratio > oldestAnyRatio || (ratio === oldestAnyRatio && slot.id < oldestAnyId)) {
        oldestAnyRatio = ratio;
        oldestAnyId = slot.id;
        oldestAnyIndex = i;
      }
      if (
        slot.tier !== 'crit' &&
        (ratio > oldestNonCritRatio ||
          (ratio === oldestNonCritRatio && slot.id < oldestNonCritId))
      ) {
        oldestNonCritRatio = ratio;
        oldestNonCritId = slot.id;
        oldestNonCritIndex = i;
      }
    }
    return oldestNonCritIndex !== -1 ? oldestNonCritIndex : oldestAnyIndex;
  }

  private purgeStaleCombos(): void {
    if (this.targetComboMap.size === 0) {
      return;
    }
    for (const [id, entry] of this.targetComboMap) {
      if (this.clockMs - entry.lastSpawnTimeMs > COMBO_WINDOW_MS) {
        this.targetComboMap.delete(id);
      }
    }
  }

  private consumeTargetComboIndex(targetId: string | null): number {
    if (targetId === null) {
      return 0;
    }
    const existing = this.targetComboMap.get(targetId);
    let comboIndex = 0;
    if (existing && this.clockMs - existing.lastSpawnTimeMs <= COMBO_WINDOW_MS) {
      comboIndex = existing.count;
      existing.count = comboIndex + 1;
      existing.lastSpawnTimeMs = this.clockMs;
    } else {
      if (this.targetComboMap.size >= MAX_COMBO_ENTRIES) {
        this.purgeStaleCombos();
        while (this.targetComboMap.size >= MAX_COMBO_ENTRIES) {
          const oldestKey = this.targetComboMap.keys().next().value;
          if (oldestKey === undefined) {
            break;
          }
          this.targetComboMap.delete(oldestKey);
        }
      }
      this.targetComboMap.set(targetId, { count: 1, lastSpawnTimeMs: this.clockMs });
    }
    return comboIndex;
  }

  private hasOverlap(
    x: number,
    y: number,
    boxWidth: number,
    boxHeight: number,
    ignoreIndex: number,
  ): boolean {
    const minX = this.config.minSpacingX;
    const minY = this.config.minSpacingY;
    for (let i = 0; i < this.slots.length; i += 1) {
      if (i === ignoreIndex) {
        continue;
      }
      const other = this.slots[i];
      if (!other || !other.active) {
        continue;
      }
      const { reqX, reqY } = requiredSpacing(
        boxWidth,
        boxHeight,
        other.boxWidth,
        other.boxHeight,
        minX,
        minY,
      );
      if (Math.abs(x - other.x) < reqX && Math.abs(y - other.y) < reqY) {
        return true;
      }
    }
    return false;
  }

  private minClearanceSq(
    x: number,
    y: number,
    boxWidth: number,
    boxHeight: number,
    ignoreIndex: number,
  ): number {
    const minX = this.config.minSpacingX;
    const minY = this.config.minSpacingY;
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.slots.length; i += 1) {
      if (i === ignoreIndex) {
        continue;
      }
      const other = this.slots[i];
      if (!other || !other.active) {
        continue;
      }
      const { reqX, reqY } = requiredSpacing(
        boxWidth,
        boxHeight,
        other.boxWidth,
        other.boxHeight,
        minX,
        minY,
      );
      const nx = (x - other.x) / Math.max(1, reqX);
      const ny = (y - other.y) / Math.max(1, reqY);
      const distSq = nx * nx + ny * ny;
      if (distSq < best) {
        best = distSq;
      }
    }
    return best;
  }

  private resolvePosition(
    baseX: number,
    baseY: number,
    fanX: number,
    fanY: number,
    useTargetFan: boolean,
    risePx: number,
    boxWidth: number,
    boxHeight: number,
    ignoreIndex: number,
    bounds: RenderRoadBounds | null,
    reserveRiseHeadroom: boolean,
    entityAnchor: EntityAnchor | null,
  ): { readonly x: number; readonly y: number } {
    const safeRect = computeSafeRect(risePx, boxWidth, boxHeight, bounds, reserveRiseHeadroom);
    const jitterScaleX = useTargetFan ? Math.min(3, this.config.jitterX * 0.2) : this.config.jitterX;
    const jitterScaleY = useTargetFan ? Math.min(2, this.config.jitterY * 0.2) : this.config.jitterY;
    const jx = (this.nextRandom() * 2 - 1) * jitterScaleX;
    const jy = (this.nextRandom() * 2 - 1) * jitterScaleY;

    let plannedX = baseX + fanX;
    const plannedY = baseY + fanY;

    // When an enemy is struck right below the top HUD edge, top-clamping would push the popup
    // down onto the enemy's own silhouette. Offset laterally to the open shoulder instead.
    if (
      entityAnchor &&
      safeRect &&
      plannedY < safeRect.minY &&
      Math.abs(safeRect.minY - entityAnchor.y) < entityAnchor.radius + boxHeight * 0.48
    ) {
      const roadMidX = (safeRect.minX + safeRect.maxX) * 0.5;
      const clearOffsetX = entityAnchor.radius + boxWidth * 0.5 + 10;
      const preferredSide =
        entityAnchor.x > roadMidX + 8
          ? -1
          : entityAnchor.x < roadMidX - 8
            ? 1
            : fanX < 0
              ? -1
              : 1;
      const preferredX = entityAnchor.x + preferredSide * clearOffsetX;
      const oppositeX = entityAnchor.x - preferredSide * clearOffsetX;
      const preferredFits = preferredX >= safeRect.minX && preferredX <= safeRect.maxX;
      const oppositeFits = oppositeX >= safeRect.minX && oppositeX <= safeRect.maxX;
      const sideBaseX = preferredFits
        ? preferredX
        : oppositeFits
          ? oppositeX
          : clamp(preferredX, safeRect.minX, safeRect.maxX);
      plannedX = sideBaseX + (useTargetFan ? fanX * 0.25 : 0);
    }

    const anchorX = safeRect ? clamp(plannedX, safeRect.minX, safeRect.maxX) : plannedX;
    const anchorY = safeRect ? clamp(plannedY, safeRect.minY, safeRect.maxY) : plannedY;
    const initialX = safeRect ? clamp(plannedX + jx, safeRect.minX, safeRect.maxX) : plannedX + jx;
    const initialY = safeRect ? clamp(plannedY + jy, safeRect.minY, safeRect.maxY) : plannedY + jy;

    if (!this.hasOverlap(initialX, initialY, boxWidth, boxHeight, ignoreIndex)) {
      return { x: initialX, y: initialY };
    }

    let fallbackX = initialX;
    let fallbackY = initialY;
    let bestClearance = this.minClearanceSq(initialX, initialY, boxWidth, boxHeight, ignoreIndex);

    // For target-anchored crown combos, try gentle directional nudges outward/upward first
    if (useTargetFan) {
      const fanSign = fanX < 0 ? -1 : 1;
      const fanStepX = Math.max(14, boxWidth * 0.32);
      const fanStepY = Math.max(10, boxHeight * 0.34);
      const candidates: ReadonlyArray<readonly [number, number]> = [
        [fanSign * fanStepX, 0],
        [fanSign * fanStepX, -fanStepY * 0.6],
        [0, -fanStepY],
        [fanSign * fanStepX * 1.6, -fanStepY * 0.5],
        [-fanSign * fanStepX * 1.4, -fanStepY * 0.4],
        [fanSign * fanStepX * 2.2, -fanStepY],
        [-fanSign * fanStepX * 2.0, -fanStepY],
        [0, -fanStepY * 1.8],
      ];
      for (const [ox, oy] of candidates) {
        const tx = initialX + ox;
        const ty = initialY + oy;
        if (
          safeRect &&
          (tx < safeRect.minX || tx > safeRect.maxX || ty < safeRect.minY || ty > safeRect.maxY)
        ) {
          continue;
        }
        if (!this.hasOverlap(tx, ty, boxWidth, boxHeight, ignoreIndex)) {
          return { x: tx, y: ty };
        }
        const clearance = this.minClearanceSq(tx, ty, boxWidth, boxHeight, ignoreIndex);
        if (clearance > bestClearance) {
          bestClearance = clearance;
          fallbackX = tx;
          fallbackY = ty;
        }
      }
    }

    const dirSign = useTargetFan ? (fanX < 0 ? -1 : 1) : this.nextRandom() < 0.5 ? -1 : 1;
    const stepX = Math.max(1, this.config.minSpacingX + 2, Math.ceil(boxWidth * 0.68 + OVERLAP_GAP_X));
    const stepY = Math.max(1, this.config.minSpacingY + 2, Math.ceil(boxHeight * 0.72 + OVERLAP_GAP_Y));
    const microX = jx * 0.15;
    const microY = jy * 0.15;
    const ringBaseX = safeRect
      ? clamp(anchorX + microX, safeRect.minX, safeRect.maxX)
      : anchorX + microX;
    const ringBaseY = safeRect
      ? clamp(anchorY + microY, safeRect.minY, safeRect.maxY)
      : anchorY + microY;

    for (let ring = 1; ring <= 12; ring += 1) {
      for (let gy = -ring; gy <= ring; gy += 1) {
        for (let magX = 0; magX <= ring; magX += 1) {
          if (Math.max(magX, Math.abs(gy)) !== ring) {
            continue;
          }
          const gxCandidates = magX === 0 ? [0] : [magX * dirSign, -magX * dirSign];
          for (const gx of gxCandidates) {
            const tx = ringBaseX + gx * stepX;
            const ty = ringBaseY + gy * stepY;
            if (
              safeRect &&
              (tx < safeRect.minX ||
                tx > safeRect.maxX ||
                ty < safeRect.minY ||
                ty > safeRect.maxY)
            ) {
              continue;
            }
            if (!this.hasOverlap(tx, ty, boxWidth, boxHeight, ignoreIndex)) {
              return { x: tx, y: ty };
            }
            const clearance = this.minClearanceSq(tx, ty, boxWidth, boxHeight, ignoreIndex);
            if (clearance > bestClearance) {
              bestClearance = clearance;
              fallbackX = tx;
              fallbackY = ty;
            }
          }
        }
      }
    }

    return { x: fallbackX, y: fallbackY };
  }

  private tierSpec(tier: DamageNumberTier): {
    readonly config: DamageNumberTierConfig;
    readonly color: string;
    readonly strokeColor: string;
  } {
    switch (tier) {
      case 'crit':
        return {
          config: this.config.crit,
          color: PALETTE.damageNumber.crit,
          strokeColor: PALETTE.damageNumber.critStroke,
        };
      case 'armored':
        return {
          config: this.config.armored,
          color: PALETTE.damageNumber.armored,
          strokeColor: PALETTE.damageNumber.stroke,
        };
      case 'normal':
        return {
          config: this.config.normal,
          color: PALETTE.damageNumber.normal,
          strokeColor: PALETTE.damageNumber.stroke,
        };
    }
  }

  private getSlotFlightRect(slot: DamageNumberSlot): SafeRect | null {
    const effectiveBounds = slot.hasBoundsOverride ? slot.overrideBounds : this.roadBounds;
    return computeSafeRect(0, slot.boxWidth, slot.boxHeight, effectiveBounds, false);
  }

  spawn(params: DamageNumberSpawnParams): DamageNumberItem {
    const safeX = Number.isFinite(params.x) ? params.x : 0;
    const safeY = Number.isFinite(params.y) ? params.y : 0;
    const safeDamage = Number.isFinite(params.damage) && params.damage > 0 ? params.damage : 0;
    const roundedDamage = safeDamage > 0 ? Math.max(1, Math.round(safeDamage)) : 0;

    const tier: DamageNumberTier = params.isCrit
      ? 'crit'
      : params.armorMitigated
        ? 'armored'
        : 'normal';
    const { config: tierCfg, color, strokeColor } = this.tierSpec(tier);

    const targetId =
      typeof params.targetId === 'string' && params.targetId.length > 0 ? params.targetId : null;
    const rawEntityX = params.entityX;
    const rawEntityY = params.entityY;
    const hasEntityAnchor =
      rawEntityX !== undefined &&
      rawEntityY !== undefined &&
      Number.isFinite(rawEntityX) &&
      Number.isFinite(rawEntityY);
    const safeEntityRadius =
      params.entityRadius !== undefined && Number.isFinite(params.entityRadius)
        ? Math.max(0, params.entityRadius)
        : 0;

    const anchorEntityX = hasEntityAnchor ? rawEntityX : safeX;
    const anchorEntityY = hasEntityAnchor ? rawEntityY : safeY;
    const originX = anchorEntityX;
    const originY = hasEntityAnchor ? anchorEntityY - safeEntityRadius : safeY;
    const baseAnchorX = anchorEntityX;
    // Clear overhead HP/shield micro-bars (bar sits at entityY - r - 10) so numerals never look like "-24"
    const baseAnchorY = hasEntityAnchor
      ? anchorEntityY - safeEntityRadius - (tier === 'crit' ? 32 : 26)
      : safeY;
    const entityAnchor: EntityAnchor | null = hasEntityAnchor
      ? {
          x: anchorEntityX,
          y: anchorEntityY,
          radius: safeEntityRadius,
        }
      : null;

    const comboIndex = this.consumeTargetComboIndex(targetId);
    const fan = targetId !== null ? resolveComboFan(comboIndex) : { fanX: 0, fanY: 0, driftVx: 0 };

    const text = tier === 'crit' ? `${this.config.critBadge}${roundedDamage}` : `${roundedDamage}`;
    const { boxWidth, boxHeight } = computeVisualBox(tier, text, tierCfg.fontSizePx);

    const slotIndex = this.allocateSlotIndex();
    const slot = this.slots[slotIndex] ?? createEmptySlot();
    this.slots[slotIndex] = slot;
    const hasBoundsOverride = params.bounds !== undefined;
    const effectiveBounds = hasBoundsOverride
      ? normalizeRoadBounds(params.bounds)
      : this.roadBounds;

    const pos = this.resolvePosition(
      baseAnchorX,
      baseAnchorY,
      fan.fanX,
      fan.fanY,
      targetId !== null,
      tierCfg.risePx,
      boxWidth,
      boxHeight,
      slotIndex,
      effectiveBounds,
      !hasEntityAnchor,
      entityAnchor,
    );

    const safeRevealDelayMs =
      this.config.handoffEnabled &&
      params.revealDelayMs !== undefined &&
      Number.isFinite(params.revealDelayMs) &&
      params.revealDelayMs > 0
        ? params.revealDelayMs
        : 0;

    slot.active = true;
    slot.id = this.nextId;
    this.nextId += 1;
    slot.text = text;
    slot.damage = roundedDamage;
    slot.startX = pos.x;
    slot.startY = pos.y;
    slot.x = pos.x;
    slot.y = pos.y;
    slot.originX = originX;
    slot.originY = originY;
    slot.risePx = tierCfg.risePx;
    slot.driftVx = fan.driftVx;
    slot.sepOffsetX = 0;
    slot.sepOffsetY = 0;
    slot.tier = tier;
    slot.fontSizePx = tierCfg.fontSizePx;
    slot.color = color;
    slot.strokeColor = strokeColor;
    slot.popScaleStart = tierCfg.popScaleStart;
    slot.popDurationMs = tierCfg.popDurationMs;
    slot.scale = tierCfg.popDurationMs > 0 ? tierCfg.popScaleStart : 1;
    slot.alpha = 1;
    slot.ageMs = 0;
    slot.lifetimeMs = tierCfg.lifetimeMs;
    slot.targetId = targetId;
    slot.lastTargetX = anchorEntityX;
    slot.lastTargetY = anchorEntityY;
    slot.comboIndex = comboIndex;
    slot.boxWidth = boxWidth;
    slot.boxHeight = boxHeight;
    slot.tiltRad = tier === 'crit' ? CRIT_TILT_START_RAD : 0;
    slot.slashAlpha = tier === 'crit' ? 1 : 0;
    slot.slashElapsedMs = 0;
    slot.revealDelayMs = safeRevealDelayMs;
    slot.hasBoundsOverride = hasBoundsOverride;
    slot.overrideBounds = hasBoundsOverride ? effectiveBounds : null;

    this.snapshotDirty = true;

    return slotToItem(slot);
  }

  syncTargetPositions(
    lookup: (targetId: string) => { readonly x: number; readonly y: number } | null,
  ): void {
    let changedRevealed = false;

    for (const slot of this.slots) {
      if (!slot.active || slot.targetId === null) {
        continue;
      }
      const isPending = slot.revealDelayMs > 0;
      if (!isPending && slot.ageMs >= ENTITY_FOLLOW_MS) {
        continue;
      }
      const pos = lookup(slot.targetId);
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
        continue;
      }
      const dx = pos.x - slot.lastTargetX;
      const dy = pos.y - slot.lastTargetY;
      slot.lastTargetX = pos.x;
      slot.lastTargetY = pos.y;
      if (dx === 0 && dy === 0) {
        continue;
      }

      // Pending popups stay 100% locked to moving enemies during the brief freeze/flash handoff
      const followRatio = isPending ? 1 : ENTITY_FOLLOW_RATIO;
      const followDx = dx * followRatio;
      const followDy = dy * followRatio;
      const rect = this.getSlotFlightRect(slot);

      slot.originX += followDx;
      slot.originY += followDy;
      slot.startX += followDx;
      slot.startY += followDy;
      slot.x += followDx;
      slot.y += followDy;

      if (rect) {
        slot.startX = clamp(slot.startX, rect.minX, rect.maxX);
        slot.startY = clamp(slot.startY, rect.minY, rect.maxY);
        slot.x = clamp(slot.x, rect.minX, rect.maxX);
        slot.y = clamp(slot.y, rect.minY, rect.maxY);
      }

      if (!isPending) {
        changedRevealed = true;
      }
    }

    if (changedRevealed) {
      this.resolveActiveCollisions();
      this.snapshotDirty = true;
    }
  }

  advancePendingReveals(rawDtMs: number): void {
    const dt = sanitizeDtMs(rawDtMs);
    if (dt === 0) {
      return;
    }

    let revealedAny = false;
    for (const slot of this.slots) {
      if (!slot.active || slot.revealDelayMs <= 0) {
        continue;
      }
      const consumed = Math.min(dt, slot.revealDelayMs);
      slot.slashElapsedMs += consumed;
      slot.revealDelayMs -= dt;
      if (slot.revealDelayMs <= 1e-9) {
        slot.revealDelayMs = 0;
        if (slot.tier === 'crit') {
          slot.slashAlpha = clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS);
        }
        revealedAny = true;
      }
    }

    if (revealedAny) {
      this.resolveActiveCollisions();
      this.snapshotDirty = true;
    }
  }

  private resolveActiveCollisions(): void {
    const activeIndices: number[] = [];
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (slot && slot.active && slot.revealDelayMs <= 0) {
        activeIndices.push(i);
      }
    }
    if (activeIndices.length < 2) {
      return;
    }

    const minX = this.config.minSpacingX;
    const minY = this.config.minSpacingY;

    for (let pass = 0; pass < 2; pass += 1) {
      let movedAny = false;
      for (let ai = 0; ai < activeIndices.length; ai += 1) {
        const indexA = activeIndices[ai];
        const a = indexA !== undefined ? this.slots[indexA] : undefined;
        if (!a) {
          continue;
        }
        for (let bi = ai + 1; bi < activeIndices.length; bi += 1) {
          const indexB = activeIndices[bi];
          const b = indexB !== undefined ? this.slots[indexB] : undefined;
          if (!b) {
            continue;
          }
          const { reqX, reqY } = requiredSpacing(
            a.boxWidth,
            a.boxHeight,
            b.boxWidth,
            b.boxHeight,
            minX,
            minY,
          );
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const absDx = Math.abs(dx);
          const absDy = Math.abs(dy);
          if (absDx >= reqX || absDy >= reqY) {
            continue;
          }

          const rectA = this.getSlotFlightRect(a);
          const rectB = this.getSlotFlightRect(b);
          const canSepX =
            (rectA === null || rectA.maxX - rectA.minX >= 1) &&
            (rectB === null || rectB.maxX - rectB.minX >= 1);
          const canSepY =
            (rectA === null || rectA.maxY - rectA.minY >= 1) &&
            (rectB === null || rectB.maxY - rectB.minY >= 1);

          const needX = reqX - absDx + 1;
          const needY = reqY - absDy + 1;

          const trySeparateX = (): boolean => {
            if (!canSepX) {
              return false;
            }
            const sign =
              dx > 1e-4
                ? 1
                : dx < -1e-4
                  ? -1
                  : b.driftVx !== a.driftVx
                    ? b.driftVx > a.driftVx
                      ? 1
                      : -1
                    : b.id > a.id
                      ? 1
                      : -1;
            const half = needX * 0.5;
            const prevAx = a.x;
            const prevBx = b.x;
            let nextAx = prevAx - sign * half;
            let nextBx = prevBx + sign * half;
            if (rectA) {
              const clampedA = clamp(nextAx, rectA.minX, rectA.maxX);
              const remA = nextAx - clampedA;
              nextAx = clampedA;
              nextBx -= remA;
            }
            if (rectB) {
              const clampedB = clamp(nextBx, rectB.minX, rectB.maxX);
              const remB = nextBx - clampedB;
              nextBx = clampedB;
              nextAx -= remB;
              if (rectA) {
                nextAx = clamp(nextAx, rectA.minX, rectA.maxX);
              }
            }
            if (Math.abs(nextBx - nextAx) >= reqX - 1e-4) {
              a.sepOffsetX += nextAx - prevAx;
              b.sepOffsetX += nextBx - prevBx;
              a.x = nextAx;
              b.x = nextBx;
              return true;
            }
            return false;
          };

          const trySeparateY = (): boolean => {
            if (!canSepY) {
              return false;
            }
            const sign = dy > 1e-4 ? 1 : dy < -1e-4 ? -1 : b.id > a.id ? -1 : 1;
            const half = needY * 0.5;
            const prevAy = a.y;
            const prevBy = b.y;
            let nextAy = prevAy - sign * half;
            let nextBy = prevBy + sign * half;
            if (rectA) {
              const clampedA = clamp(nextAy, rectA.minY, rectA.maxY);
              const remA = nextAy - clampedA;
              nextAy = clampedA;
              nextBy -= remA;
            }
            if (rectB) {
              const clampedB = clamp(nextBy, rectB.minY, rectB.maxY);
              const remB = nextBy - clampedB;
              nextBy = clampedB;
              nextAy -= remB;
              if (rectA) {
                nextAy = clamp(nextAy, rectA.minY, rectA.maxY);
              }
            }
            if (Math.abs(nextBy - nextAy) >= reqY - 1e-4) {
              a.sepOffsetY += nextAy - prevAy;
              b.sepOffsetY += nextBy - prevBy;
              a.y = nextAy;
              b.y = nextBy;
              return true;
            }
            return false;
          };

          const preferX = !canSepY || (canSepX && needX <= needY * 1.15);
          const resolved = preferX
            ? trySeparateX() || trySeparateY()
            : trySeparateY() || trySeparateX();
          if (resolved) {
            movedAny = true;
          }
        }
      }
      if (!movedAny) {
        break;
      }
    }
  }

  update(dtMs: number): void {
    const dt = sanitizeDtMs(dtMs);
    if (dt === 0) {
      return;
    }

    this.clockMs += dt;
    this.purgeStaleCombos();

    const baseFadeStart = clamp01(this.config.fadeOutStartRatio);
    const critFadeStart =
      baseFadeStart <= 0 || baseFadeStart >= 1
        ? baseFadeStart
        : clamp01(baseFadeStart + 0.03);

    let changed = false;

    for (const slot of this.slots) {
      if (!slot.active) {
        continue;
      }

      let activeDt = dt;
      if (slot.revealDelayMs > 0) {
        if (dt < slot.revealDelayMs - 1e-9) {
          slot.revealDelayMs -= dt;
          slot.slashElapsedMs += dt;
          continue;
        }
        slot.slashElapsedMs += slot.revealDelayMs;
        activeDt = Math.max(0, dt - slot.revealDelayMs);
        slot.revealDelayMs = 0;
        if (slot.tier === 'crit') {
          slot.slashAlpha = clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS);
        }
        changed = true;
        if (activeDt <= 1e-9) {
          continue;
        }
      }

      changed = true;
      slot.ageMs += activeDt;
      slot.slashElapsedMs += activeDt;
      if (slot.ageMs >= slot.lifetimeMs) {
        slot.active = false;
        continue;
      }

      const progress = clamp01(slot.ageMs / slot.lifetimeMs);
      // easeOutQuart: quick pop into clear reading position, steady hover for legibility
      const easedRise = 1 - Math.pow(1 - progress, 4);
      const driftDist = slot.driftVx * (slot.lifetimeMs / 1000) * 0.45 * easedRise;

      const rawX = slot.startX + driftDist + slot.sepOffsetX;
      const rawY = slot.startY - slot.risePx * easedRise + slot.sepOffsetY;
      const rect = this.getSlotFlightRect(slot);
      slot.x = rect ? clamp(rawX, rect.minX, rect.maxX) : rawX;
      slot.y = rect ? clamp(rawY, rect.minY, rect.maxY) : rawY;

      if (slot.popDurationMs > 0 && slot.ageMs < slot.popDurationMs) {
        const popT = clamp01(slot.ageMs / slot.popDurationMs);
        if (slot.tier === 'crit' && slot.popScaleStart > 1) {
          if (popT <= CRIT_OVERSHOOT_RATIO) {
            const u = popT / CRIT_OVERSHOOT_RATIO;
            const eased = 1 - Math.pow(1 - u, 2);
            slot.scale = slot.popScaleStart + (CRIT_OVERSHOOT_SCALE - slot.popScaleStart) * eased;
          } else {
            const u = (popT - CRIT_OVERSHOOT_RATIO) / (1 - CRIT_OVERSHOOT_RATIO);
            const eased = 1 - Math.pow(1 - u, 2);
            slot.scale = CRIT_OVERSHOOT_SCALE + (1 - CRIT_OVERSHOOT_SCALE) * eased;
          }
        } else {
          slot.scale = 1 + (slot.popScaleStart - 1) * Math.pow(1 - popT, 2);
        }
      } else {
        slot.scale = 1;
      }

      if (slot.tier === 'crit') {
        const tiltDuration = slot.popDurationMs > 0 ? slot.popDurationMs * 1.4 : 180;
        const tiltT = clamp01(slot.ageMs / Math.max(1, tiltDuration));
        const tiltEased = 1 - Math.pow(1 - tiltT, 2);
        slot.tiltRad = CRIT_TILT_START_RAD + (CRIT_TILT_REST_RAD - CRIT_TILT_START_RAD) * tiltEased;
        slot.slashAlpha =
          slot.slashElapsedMs < CRIT_SLASH_DURATION_MS
            ? clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS)
            : 0;
      } else {
        slot.tiltRad = 0;
        slot.slashAlpha = 0;
      }

      const fadeStart = slot.tier === 'crit' ? critFadeStart : baseFadeStart;
      if (progress <= fadeStart || fadeStart >= 1) {
        slot.alpha = 1;
      } else {
        slot.alpha = clamp01(1 - (progress - fadeStart) / (1 - fadeStart));
      }
    }

    if (changed) {
      this.resolveActiveCollisions();
      this.snapshotDirty = true;
    }
  }

  getActive(): readonly DamageNumberItem[] {
    if (!this.snapshotDirty) {
      return this.cachedSnapshot;
    }
    const active: DamageNumberItem[] = [];
    for (const slot of this.slots) {
      if (!slot.active || slot.revealDelayMs > 0) {
        continue;
      }
      active.push(slotToItem(slot));
    }
    this.cachedSnapshot = active;
    this.snapshotDirty = false;
    return this.cachedSnapshot;
  }

  getPendingCount(): number {
    let count = 0;
    for (const slot of this.slots) {
      if (slot.active && slot.revealDelayMs > 0) {
        count += 1;
      }
    }
    return count;
  }

  getPendingCritSlashes(): readonly PendingImpactSlash[] {
    let slashes: PendingImpactSlash[] | null = null;
    for (const slot of this.slots) {
      if (
        !slot.active ||
        slot.revealDelayMs <= 0 ||
        slot.tier !== 'crit' ||
        slot.slashElapsedMs >= CRIT_SLASH_DURATION_MS
      ) {
        continue;
      }
      if (slashes === null) {
        slashes = [];
      }
      slashes.push({
        id: slot.id,
        originX: slot.originX,
        originY: slot.originY,
        targetX: slot.x,
        targetY: slot.y,
        alpha: clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS),
      });
    }
    return slashes ?? EMPTY_PENDING_SLASHES;
  }

  clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
      slot.revealDelayMs = 0;
      slot.slashElapsedMs = 0;
    }
    this.targetComboMap.clear();
    this.clockMs = 0;
    this.cachedSnapshot = [];
    this.snapshotDirty = false;
  }

  get capacity(): number {
    return this.slots.length;
  }
}
