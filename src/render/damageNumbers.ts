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
  readonly bounds?: RenderRoadBounds | null | undefined;
}

const SAFE_MARGIN_X = 36;
const SAFE_MARGIN_Y = 24;

interface SafeRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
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

function computeMinTopY(bounds: RenderRoadBounds | null): number | null {
  if (!bounds) {
    return null;
  }
  const height = bounds.bottom - bounds.top;
  const padY = Math.min(SAFE_MARGIN_Y, height * 0.25);
  return bounds.top + padY;
}

function computeSafeRect(risePx: number, bounds: RenderRoadBounds | null): SafeRect | null {
  if (!bounds) {
    return null;
  }
  const rawMinX = bounds.left + SAFE_MARGIN_X;
  const rawMaxX = bounds.right - SAFE_MARGIN_X;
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
  const padY = Math.min(SAFE_MARGIN_Y, height * 0.25);
  const maxY = bounds.bottom - padY;
  const minY = Math.min(maxY, bounds.top + padY + Math.max(0, risePx));
  return { minX, maxX, minY, maxY };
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
  risePx: number;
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
  hasBoundsOverride: boolean;
  overrideMinTopY: number | null;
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
    risePx: 0,
    tier: 'normal',
    fontSizePx: 22,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    popScaleStart: 1,
    popDurationMs: 0,
    scale: 1,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: 620,
    hasBoundsOverride: false,
    overrideMinTopY: null,
  };
}

export class DamageNumberPool {
  private config: DamageNumbersConfig;
  private slots: DamageNumberSlot[];
  private roadBounds: RenderRoadBounds | null;
  private prngState: number;
  private nextId = 1;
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

  private hasOverlap(x: number, y: number, ignoreIndex: number): boolean {
    const minX = this.config.minSpacingX;
    const minY = this.config.minSpacingY;
    if (minX <= 0 && minY <= 0) {
      return false;
    }
    for (let i = 0; i < this.slots.length; i += 1) {
      if (i === ignoreIndex) {
        continue;
      }
      const other = this.slots[i];
      if (!other || !other.active) {
        continue;
      }
      if (Math.abs(x - other.x) < minX && Math.abs(y - other.y) < minY) {
        return true;
      }
    }
    return false;
  }

  private minClearanceSq(
    x: number,
    y: number,
    ignoreIndex: number,
    scaleX: number,
    scaleY: number,
  ): number {
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.slots.length; i += 1) {
      if (i === ignoreIndex) {
        continue;
      }
      const other = this.slots[i];
      if (!other || !other.active) {
        continue;
      }
      const nx = (x - other.x) / scaleX;
      const ny = (y - other.y) / scaleY;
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
    risePx: number,
    ignoreIndex: number,
    bounds: RenderRoadBounds | null,
  ): { readonly x: number; readonly y: number } {
    const safeRect = computeSafeRect(risePx, bounds);
    const jx = (this.nextRandom() * 2 - 1) * this.config.jitterX;
    const jy = (this.nextRandom() * 2 - 1) * this.config.jitterY;
    const anchorX = safeRect ? clamp(baseX, safeRect.minX, safeRect.maxX) : baseX;
    const anchorY = safeRect ? clamp(baseY, safeRect.minY, safeRect.maxY) : baseY;
    const initialX = safeRect ? clamp(baseX + jx, safeRect.minX, safeRect.maxX) : baseX + jx;
    const initialY = safeRect ? clamp(baseY + jy, safeRect.minY, safeRect.maxY) : baseY + jy;

    if (!this.hasOverlap(initialX, initialY, ignoreIndex)) {
      return { x: initialX, y: initialY };
    }

    const dirSign = this.nextRandom() < 0.5 ? -1 : 1;
    const stepX = Math.max(1, this.config.minSpacingX + 2);
    const stepY = Math.max(1, this.config.minSpacingY + 2);
    const microX = jx * 0.15;
    const microY = jy * 0.15;
    const ringBaseX = safeRect
      ? clamp(anchorX + microX, safeRect.minX, safeRect.maxX)
      : anchorX + microX;
    const ringBaseY = safeRect
      ? clamp(anchorY + microY, safeRect.minY, safeRect.maxY)
      : anchorY + microY;

    let fallbackX = initialX;
    let fallbackY = initialY;
    let bestClearance = this.minClearanceSq(initialX, initialY, ignoreIndex, stepX, stepY);

    for (let ring = 1; ring <= 10; ring += 1) {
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
            if (!this.hasOverlap(tx, ty, ignoreIndex)) {
              return { x: tx, y: ty };
            }
            const clearance = this.minClearanceSq(tx, ty, ignoreIndex, stepX, stepY);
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
  } {
    switch (tier) {
      case 'crit':
        return { config: this.config.crit, color: PALETTE.damageNumber.crit };
      case 'armored':
        return { config: this.config.armored, color: PALETTE.damageNumber.armored };
      case 'normal':
        return { config: this.config.normal, color: PALETTE.damageNumber.normal };
    }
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
    const { config: tierCfg, color } = this.tierSpec(tier);

    const slotIndex = this.allocateSlotIndex();
    const slot = this.slots[slotIndex] ?? createEmptySlot();
    this.slots[slotIndex] = slot;
    const hasBoundsOverride = params.bounds !== undefined;
    const effectiveBounds = hasBoundsOverride
      ? normalizeRoadBounds(params.bounds)
      : this.roadBounds;
    const pos = this.resolvePosition(safeX, safeY, tierCfg.risePx, slotIndex, effectiveBounds);
    const text = tier === 'crit' ? `${this.config.critBadge}${roundedDamage}` : `${roundedDamage}`;

    slot.active = true;
    slot.id = this.nextId;
    this.nextId += 1;
    slot.text = text;
    slot.damage = roundedDamage;
    slot.startX = pos.x;
    slot.startY = pos.y;
    slot.x = pos.x;
    slot.y = pos.y;
    slot.risePx = tierCfg.risePx;
    slot.tier = tier;
    slot.fontSizePx = tierCfg.fontSizePx;
    slot.color = color;
    slot.strokeColor = PALETTE.damageNumber.stroke;
    slot.popScaleStart = tierCfg.popScaleStart;
    slot.popDurationMs = tierCfg.popDurationMs;
    slot.scale = tierCfg.popDurationMs > 0 ? tierCfg.popScaleStart : 1;
    slot.alpha = 1;
    slot.ageMs = 0;
    slot.lifetimeMs = tierCfg.lifetimeMs;
    slot.hasBoundsOverride = hasBoundsOverride;
    slot.overrideMinTopY = hasBoundsOverride ? computeMinTopY(effectiveBounds) : null;

    this.snapshotDirty = true;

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
    };
  }

  update(dtMs: number): void {
    const dt = sanitizeDtMs(dtMs);
    if (dt === 0) {
      return;
    }
    const fadeStart = clamp01(this.config.fadeOutStartRatio);
    let changed = false;

    for (const slot of this.slots) {
      if (!slot.active) {
        continue;
      }
      changed = true;
      slot.ageMs += dt;
      if (slot.ageMs >= slot.lifetimeMs) {
        slot.active = false;
        continue;
      }

      const progress = clamp01(slot.ageMs / slot.lifetimeMs);
      const easedRise = 1 - Math.pow(1 - progress, 2.4);
      slot.x = slot.startX;
      const nextY = slot.startY - slot.risePx * easedRise;
      const minTopY = slot.hasBoundsOverride
        ? slot.overrideMinTopY
        : computeMinTopY(this.roadBounds);
      slot.y = minTopY !== null ? Math.max(minTopY, nextY) : nextY;

      if (slot.popDurationMs > 0 && slot.ageMs < slot.popDurationMs) {
        const popT = clamp01(slot.ageMs / slot.popDurationMs);
        slot.scale = 1 + (slot.popScaleStart - 1) * Math.pow(1 - popT, 2);
      } else {
        slot.scale = 1;
      }

      if (progress <= fadeStart || fadeStart >= 1) {
        slot.alpha = 1;
      } else {
        slot.alpha = clamp01(1 - (progress - fadeStart) / (1 - fadeStart));
      }
    }

    if (changed) {
      this.snapshotDirty = true;
    }
  }

  getActive(): readonly DamageNumberItem[] {
    if (!this.snapshotDirty) {
      return this.cachedSnapshot;
    }
    const active: DamageNumberItem[] = [];
    for (const slot of this.slots) {
      if (!slot.active) {
        continue;
      }
      active.push({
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
      });
    }
    this.cachedSnapshot = active;
    this.snapshotDirty = false;
    return this.cachedSnapshot;
  }

  clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
    }
    this.cachedSnapshot = [];
    this.snapshotDirty = false;
  }

  get capacity(): number {
    return this.slots.length;
  }
}
