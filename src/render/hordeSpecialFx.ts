import {
  DEFAULT_ACCESSIBILITY,
  clamp,
  clamp01,
  lerp,
  sanitizeDtMs,
  type AccessibilitySettings,
} from './config';

/** Reference asphalt tone used for WCAG contrast budgets. */
export const HORDE_FX_ASPHALT_HEX = 0x25282f;

export const MAX_ACID_SPIT_BOLTS = 16;
export const ACID_SPIT_TRAVEL_MS = 190;
export const ACID_SPIT_FADE_MS = 210;
export const ACID_SPIT_LIFE_MS = 400;
export const ACID_SPIT_MUZZLE_MS = 140;

export const MAX_SPLIT_POD_BURSTS = 12;
export const SPLIT_POD_LIFE_MS = 280;

export const ACID_SPIT_FLASH_BOLT_COLOR = 0xa3e635;
export const ACID_SPIT_NON_FLASH_BOLT_COLOR = 0x9fd4a3;
export const ACID_SPIT_FLASH_CORE_COLOR = 0xecfccb;
export const ACID_SPIT_NON_FLASH_CORE_COLOR = 0x84cc16;

export const SPLIT_POD_FLASH_RING_COLOR = 0xd946ef;
export const SPLIT_POD_NON_FLASH_RING_COLOR = 0xb89fd6;
export const SPLIT_POD_FLASH_FILAMENT_COLOR = 0xf0abfc;
export const SPLIT_POD_NON_FLASH_FILAMENT_COLOR = 0xb89fd6;

const ACID_SPIT_TAIL_LAG = 0.36;
const ACID_SPIT_IMPACT_TRIGGER_PROGRESS = 0.9;
const ACID_SPIT_IMPACT_START_MS = ACID_SPIT_TRAVEL_MS * ACID_SPIT_IMPACT_TRIGGER_PROGRESS;
const ACID_SPIT_IMPACT_SPAN_MS = ACID_SPIT_LIFE_MS - ACID_SPIT_IMPACT_START_MS;
const ACID_SPIT_IMPACT_START_RADIUS = 8;
const ACID_SPIT_IMPACT_END_RADIUS = 34;

const ACID_SPIT_NON_FLASH_TRAIL_PEAK = 0.64;
const ACID_SPIT_FLASH_TRAIL_MAX = 0.92;
const ACID_SPIT_FLASH_CORE_MAX = 0.85;
const ACID_SPIT_NON_FLASH_MUZZLE_PEAK = 0.58;
const ACID_SPIT_FLASH_MUZZLE_BASE = 0.62;
const ACID_SPIT_FLASH_MUZZLE_MAX = 0.9;
const ACID_SPIT_NON_FLASH_IMPACT_PEAK = 0.62;
const ACID_SPIT_FLASH_IMPACT_BASE = 0.64;
const ACID_SPIT_FLASH_IMPACT_MAX = 0.9;

const SPLIT_POD_DEFAULT_RADIUS = 15;
const SPLIT_POD_NON_FLASH_ALPHA_PEAK = 0.58;
const SPLIT_POD_FLASH_ALPHA_BASE = 0.8;
const SPLIT_POD_FLASH_ALPHA_MAX = 0.96;
const SPLIT_POD_MAX_CORE_ALPHA = 0.55;

const SPLIT_FAN_ANGLE_RAD = (55 * Math.PI) / 180;
const SPLIT_FAN_SIN = Math.sin(SPLIT_FAN_ANGLE_RAD);
const SPLIT_FAN_COS = Math.cos(SPLIT_FAN_ANGLE_RAD);

export interface SwarmLodVisualStyle {
  readonly eyeColor: number;
  readonly eyeHighlightColor: number;
  readonly spineColor: number;
  readonly accentColor: number;
  readonly isSpitter: boolean;
  readonly isSplitter: boolean;
  readonly isMite: boolean;
}

const SWARM_STYLE_SPITTER: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xa3e635,
  eyeHighlightColor: 0xecfccb,
  spineColor: 0x263329,
  accentColor: 0x84cc16,
  isSpitter: true,
  isSplitter: false,
  isMite: false,
});

const SWARM_STYLE_SPLITTER: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xe879f9,
  eyeHighlightColor: 0xf5d0fe,
  spineColor: 0x32263d,
  accentColor: 0xc084fc,
  isSpitter: false,
  isSplitter: true,
  isMite: false,
});

const SWARM_STYLE_MITE: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfde047,
  eyeHighlightColor: 0xffffff,
  spineColor: 0x292524,
  accentColor: 0xf59e0b,
  isSpitter: false,
  isSplitter: false,
  isMite: true,
});

const SWARM_STYLE_SPRINTER: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfef08a,
  eyeHighlightColor: 0xffffff,
  spineColor: 0x1b1f27,
  accentColor: 0xf59e0b,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
});

// Light coral-red (Tailwind red-300) preserves the heavy ocular visor hue while
// guaranteeing WCAG >= 3.0:1 against #475569 armored hullFill (3.99:1) and >= 4.5:1 vs #25282f asphalt (7.77:1).
const SWARM_STYLE_ARMORED: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfca5a5,
  eyeHighlightColor: 0xfee2e2,
  spineColor: 0x334155,
  accentColor: 0x94a3b8,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
});

// Bright ember-orange (Tailwind orange-400) guarantees WCAG >= 3.0:1 against #4e5460 crawler hullFill (3.36:1)
// and >= 4.5:1 against #25282f asphalt (6.52:1).
const SWARM_STYLE_CRAWLER: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfb923c,
  eyeHighlightColor: 0xffffff,
  spineColor: 0x333842,
  accentColor: 0x9ca3af,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
});

/**
 * Resolves static frozen eye/spine/accent styling for swarm-LOD enemy rendering
 * with zero per-call allocations.
 */
export function resolveSwarmLodStyle(archetype: string, kind: string): SwarmLodVisualStyle {
  if (archetype === 'spitter' || kind === 'ember-spitter') {
    return SWARM_STYLE_SPITTER;
  }
  if (archetype === 'splitter' || kind === 'fissure-husk') {
    return SWARM_STYLE_SPLITTER;
  }
  if (kind === 'ash-mite') {
    return SWARM_STYLE_MITE;
  }
  if (archetype === 'sprinter') {
    return SWARM_STYLE_SPRINTER;
  }
  if (archetype === 'armored') {
    return SWARM_STYLE_ARMORED;
  }
  return SWARM_STYLE_CRAWLER;
}

export interface AcidSpitBolt {
  readonly sourceX: number;
  readonly sourceY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly headX: number;
  readonly headY: number;
  readonly tailX: number;
  readonly tailY: number;
  readonly travelProgress: number;
  readonly lifeProgress: number;
  readonly boltColor: number;
  readonly coreColor: number;
  readonly trailAlpha: number;
  readonly coreAlpha: number;
  readonly muzzleAlpha: number;
  readonly impactAlpha: number;
  readonly impactRadius: number;
}

export interface SplitPodBurst {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly ringRadius: number;
  readonly progress: number;
  readonly ringColor: number;
  readonly filamentColor: number;
  readonly alpha: number;
  readonly coreAlpha: number;
  readonly f0x: number;
  readonly f0y: number;
  readonly f1x: number;
  readonly f1y: number;
  readonly f2x: number;
  readonly f2y: number;
}

interface MutableAcidSpitBolt {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  headX: number;
  headY: number;
  tailX: number;
  tailY: number;
  travelProgress: number;
  lifeProgress: number;
  boltColor: number;
  coreColor: number;
  trailAlpha: number;
  coreAlpha: number;
  muzzleAlpha: number;
  impactAlpha: number;
  impactRadius: number;
}

interface MutableSplitPodBurst {
  x: number;
  y: number;
  radius: number;
  ringRadius: number;
  progress: number;
  ringColor: number;
  filamentColor: number;
  alpha: number;
  coreAlpha: number;
  f0x: number;
  f0y: number;
  f1x: number;
  f1y: number;
  f2x: number;
  f2y: number;
}

interface PoolSlotMeta {
  active: boolean;
  elapsedMs: number;
  spawnSeq: number;
}

function createEmptySpitSlot(): MutableAcidSpitBolt {
  return {
    sourceX: 0,
    sourceY: 0,
    targetX: 0,
    targetY: 0,
    headX: 0,
    headY: 0,
    tailX: 0,
    tailY: 0,
    travelProgress: 0,
    lifeProgress: 0,
    boltColor: ACID_SPIT_NON_FLASH_BOLT_COLOR,
    coreColor: ACID_SPIT_NON_FLASH_CORE_COLOR,
    trailAlpha: 0,
    coreAlpha: 0,
    muzzleAlpha: 0,
    impactAlpha: 0,
    impactRadius: ACID_SPIT_IMPACT_START_RADIUS,
  };
}

function createEmptySplitSlot(): MutableSplitPodBurst {
  return {
    x: 0,
    y: 0,
    radius: SPLIT_POD_DEFAULT_RADIUS,
    ringRadius: SPLIT_POD_DEFAULT_RADIUS * 0.5,
    progress: 0,
    ringColor: SPLIT_POD_NON_FLASH_RING_COLOR,
    filamentColor: SPLIT_POD_NON_FLASH_FILAMENT_COLOR,
    alpha: 0,
    coreAlpha: 0,
    f0x: 0,
    f0y: 0,
    f1x: 0,
    f1y: 0,
    f2x: 0,
    f2y: 0,
  };
}

function resolveFlashIntensity(accessibility: AccessibilitySettings): number {
  if (!accessibility.flashEnabled) {
    return 0;
  }
  const raw = accessibility.flashIntensity;
  if (!Number.isFinite(raw)) {
    return DEFAULT_ACCESSIBILITY.flashIntensity;
  }
  return clamp01(raw);
}

function easeOutQuad(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv;
}

function easeOutBolt(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - Math.pow(inv, 1.35);
}

/**
 * Deterministic, zero-GC controller managing ember-spitter ranged acid spit arcs
 * and fissure-husk 3-way split rupture bursts with WCAG-safe flash scaling.
 */
export class HordeSpecialFxController {
  private readonly spitSlots: MutableAcidSpitBolt[];
  private readonly spitMeta: PoolSlotMeta[];
  private readonly activeSpitsView: AcidSpitBolt[] = [];
  private activeSpitCount = 0;
  private nextSpitSeq = 0;

  private readonly splitSlots: MutableSplitPodBurst[];
  private readonly splitMeta: PoolSlotMeta[];
  private readonly activeSplitsView: SplitPodBurst[] = [];
  private activeSplitCount = 0;
  private nextSplitSeq = 0;

  constructor() {
    this.spitSlots = [];
    this.spitMeta = [];
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
      this.spitSlots.push(createEmptySpitSlot());
      this.spitMeta.push({ active: false, elapsedMs: 0, spawnSeq: 0 });
    }

    this.splitSlots = [];
    this.splitMeta = [];
    for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
      this.splitSlots.push(createEmptySplitSlot());
      this.splitMeta.push({ active: false, elapsedMs: 0, spawnSeq: 0 });
    }
  }

  triggerSpitterAttack(
    sourceX: number,
    sourceY: number,
    targetX: number,
    targetY: number,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
  ): void {
    if (
      !Number.isFinite(sourceX) ||
      !Number.isFinite(sourceY) ||
      !Number.isFinite(targetX) ||
      !Number.isFinite(targetY)
    ) {
      return;
    }

    const idx = this.acquireSpitIndex();
    const slot = this.spitSlots[idx];
    const meta = this.spitMeta[idx];
    if (!slot || !meta) {
      return;
    }

    this.nextSpitSeq += 1;
    meta.active = true;
    meta.elapsedMs = 0;
    meta.spawnSeq = this.nextSpitSeq;

    slot.sourceX = sourceX;
    slot.sourceY = sourceY;
    slot.targetX = targetX;
    slot.targetY = targetY;

    const flashIntensity = resolveFlashIntensity(accessibility);
    this.syncSpitSlot(slot, 0, flashIntensity > 0, flashIntensity);
    this.rebuildSpitView();
  }

  triggerSplitterRupture(
    x: number,
    y: number,
    radius: number,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius)) {
      return;
    }

    const idx = this.acquireSplitIndex();
    const slot = this.splitSlots[idx];
    const meta = this.splitMeta[idx];
    if (!slot || !meta) {
      return;
    }

    const safeRadius = radius > 0 ? clamp(radius, 2, 160) : SPLIT_POD_DEFAULT_RADIUS;

    this.nextSplitSeq += 1;
    meta.active = true;
    meta.elapsedMs = 0;
    meta.spawnSeq = this.nextSplitSeq;

    slot.x = x;
    slot.y = y;
    slot.radius = safeRadius;

    const flashIntensity = resolveFlashIntensity(accessibility);
    this.syncSplitSlot(slot, 0, flashIntensity > 0, flashIntensity);
    this.rebuildSplitView();
  }

  update(dtMs: number, accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY): void {
    if (this.activeSpitCount === 0 && this.activeSplitCount === 0) {
      return;
    }

    const dt = sanitizeDtMs(dtMs);
    const flashIntensity = resolveFlashIntensity(accessibility);
    const flashVisible = flashIntensity > 0;

    if (this.activeSpitCount > 0) {
      for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
        const meta = this.spitMeta[i];
        const slot = this.spitSlots[i];
        if (!meta || !slot || !meta.active) {
          continue;
        }
        meta.elapsedMs += dt;
        if (meta.elapsedMs >= ACID_SPIT_LIFE_MS) {
          meta.active = false;
          slot.trailAlpha = 0;
          slot.coreAlpha = 0;
          slot.muzzleAlpha = 0;
          slot.impactAlpha = 0;
          continue;
        }
        this.syncSpitSlot(slot, meta.elapsedMs, flashVisible, flashIntensity);
      }
      this.rebuildSpitView();
    }

    if (this.activeSplitCount > 0) {
      for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
        const meta = this.splitMeta[i];
        const slot = this.splitSlots[i];
        if (!meta || !slot || !meta.active) {
          continue;
        }
        meta.elapsedMs += dt;
        if (meta.elapsedMs >= SPLIT_POD_LIFE_MS) {
          meta.active = false;
          slot.alpha = 0;
          slot.coreAlpha = 0;
          continue;
        }
        this.syncSplitSlot(slot, meta.elapsedMs, flashVisible, flashIntensity);
      }
      this.rebuildSplitView();
    }
  }

  getActiveSpitsView(): readonly AcidSpitBolt[] {
    return this.activeSpitsView;
  }

  getActiveSplitsView(): readonly SplitPodBurst[] {
    return this.activeSplitsView;
  }

  isActive(): boolean {
    return this.activeSpitCount > 0 || this.activeSplitCount > 0;
  }

  reset(): void {
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
      const meta = this.spitMeta[i];
      const slot = this.spitSlots[i];
      if (meta) {
        meta.active = false;
        meta.elapsedMs = 0;
        meta.spawnSeq = 0;
      }
      if (slot) {
        slot.trailAlpha = 0;
        slot.coreAlpha = 0;
        slot.muzzleAlpha = 0;
        slot.impactAlpha = 0;
      }
    }
    this.activeSpitCount = 0;
    this.activeSpitsView.length = 0;
    this.nextSpitSeq = 0;

    for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
      const meta = this.splitMeta[i];
      const slot = this.splitSlots[i];
      if (meta) {
        meta.active = false;
        meta.elapsedMs = 0;
        meta.spawnSeq = 0;
      }
      if (slot) {
        slot.alpha = 0;
        slot.coreAlpha = 0;
      }
    }
    this.activeSplitCount = 0;
    this.activeSplitsView.length = 0;
    this.nextSplitSeq = 0;
  }

  private acquireSpitIndex(): number {
    let oldestIdx = 0;
    let oldestElapsed = -1;
    let oldestSeq = Number.POSITIVE_INFINITY;

    for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
      const meta = this.spitMeta[i];
      if (!meta) {
        continue;
      }
      if (!meta.active) {
        return i;
      }
      if (
        meta.elapsedMs > oldestElapsed ||
        (meta.elapsedMs === oldestElapsed && meta.spawnSeq < oldestSeq)
      ) {
        oldestElapsed = meta.elapsedMs;
        oldestSeq = meta.spawnSeq;
        oldestIdx = i;
      }
    }
    return oldestIdx;
  }

  private acquireSplitIndex(): number {
    let oldestIdx = 0;
    let oldestElapsed = -1;
    let oldestSeq = Number.POSITIVE_INFINITY;

    for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
      const meta = this.splitMeta[i];
      if (!meta) {
        continue;
      }
      if (!meta.active) {
        return i;
      }
      if (
        meta.elapsedMs > oldestElapsed ||
        (meta.elapsedMs === oldestElapsed && meta.spawnSeq < oldestSeq)
      ) {
        oldestElapsed = meta.elapsedMs;
        oldestSeq = meta.spawnSeq;
        oldestIdx = i;
      }
    }
    return oldestIdx;
  }

  private syncSpitSlot(
    slot: MutableAcidSpitBolt,
    elapsedMs: number,
    flashVisible: boolean,
    flashIntensity: number,
  ): void {
    const travelProgress = clamp01(elapsedMs / ACID_SPIT_TRAVEL_MS);
    const lifeProgress = clamp01(elapsedMs / ACID_SPIT_LIFE_MS);
    const fadeProgress =
      elapsedMs <= ACID_SPIT_TRAVEL_MS
        ? 0
        : clamp01((elapsedMs - ACID_SPIT_TRAVEL_MS) / ACID_SPIT_FADE_MS);

    const headT = travelProgress >= 1 ? 1 : easeOutBolt(travelProgress);
    const tailT =
      elapsedMs <= ACID_SPIT_TRAVEL_MS
        ? Math.max(0, headT - ACID_SPIT_TAIL_LAG)
        : lerp(1 - ACID_SPIT_TAIL_LAG, 1, easeOutQuad(fadeProgress));

    slot.travelProgress = travelProgress;
    slot.lifeProgress = lifeProgress;
    slot.headX = lerp(slot.sourceX, slot.targetX, headT);
    slot.headY = lerp(slot.sourceY, slot.targetY, headT);
    slot.tailX = lerp(slot.sourceX, slot.targetX, tailT);
    slot.tailY = lerp(slot.sourceY, slot.targetY, tailT);

    const trailEnvelope = fadeProgress <= 0 ? 1 : Math.pow(1 - fadeProgress, 1.35);
    const muzzleEnvelope =
      elapsedMs < ACID_SPIT_MUZZLE_MS
        ? Math.pow(1 - clamp01(elapsedMs / ACID_SPIT_MUZZLE_MS), 1.35)
        : 0;

    let impactEnvelope = 0;
    if (travelProgress >= ACID_SPIT_IMPACT_TRIGGER_PROGRESS) {
      const impactT = clamp01((elapsedMs - ACID_SPIT_IMPACT_START_MS) / ACID_SPIT_IMPACT_SPAN_MS);
      impactEnvelope = Math.pow(1 - impactT, 1.35);
      slot.impactRadius = lerp(
        ACID_SPIT_IMPACT_START_RADIUS,
        ACID_SPIT_IMPACT_END_RADIUS,
        easeOutQuad(fadeProgress),
      );
    } else {
      slot.impactRadius = ACID_SPIT_IMPACT_START_RADIUS;
    }

    if (flashVisible) {
      slot.boltColor = ACID_SPIT_FLASH_BOLT_COLOR;
      slot.coreColor = ACID_SPIT_FLASH_CORE_COLOR;
      slot.trailAlpha = clamp(
        lerp(ACID_SPIT_NON_FLASH_TRAIL_PEAK, ACID_SPIT_FLASH_TRAIL_MAX, flashIntensity) *
          trailEnvelope,
        0,
        ACID_SPIT_FLASH_TRAIL_MAX,
      );
      slot.coreAlpha = clamp(
        ACID_SPIT_FLASH_CORE_MAX * flashIntensity * trailEnvelope,
        0,
        ACID_SPIT_FLASH_CORE_MAX,
      );
      slot.muzzleAlpha = clamp(
        lerp(ACID_SPIT_FLASH_MUZZLE_BASE, ACID_SPIT_FLASH_MUZZLE_MAX, flashIntensity) *
          muzzleEnvelope,
        0,
        ACID_SPIT_FLASH_MUZZLE_MAX,
      );
      slot.impactAlpha = clamp(
        lerp(ACID_SPIT_FLASH_IMPACT_BASE, ACID_SPIT_FLASH_IMPACT_MAX, flashIntensity) *
          impactEnvelope,
        0,
        ACID_SPIT_FLASH_IMPACT_MAX,
      );
    } else {
      slot.boltColor = ACID_SPIT_NON_FLASH_BOLT_COLOR;
      slot.coreColor = ACID_SPIT_NON_FLASH_CORE_COLOR;
      slot.trailAlpha = clamp(ACID_SPIT_NON_FLASH_TRAIL_PEAK * trailEnvelope, 0, 0.72);
      slot.coreAlpha = 0;
      slot.muzzleAlpha = clamp(ACID_SPIT_NON_FLASH_MUZZLE_PEAK * muzzleEnvelope, 0, 0.72);
      slot.impactAlpha = clamp(ACID_SPIT_NON_FLASH_IMPACT_PEAK * impactEnvelope, 0, 0.72);
    }
  }

  private syncSplitSlot(
    slot: MutableSplitPodBurst,
    elapsedMs: number,
    flashVisible: boolean,
    flashIntensity: number,
  ): void {
    const progress = clamp01(elapsedMs / SPLIT_POD_LIFE_MS);
    const eased = easeOutQuad(progress);

    slot.progress = progress;
    slot.ringRadius = lerp(slot.radius * 0.5, slot.radius * 2.4, eased);

    const filamentLength = lerp(slot.radius * 0.4, slot.radius * 2.1, eased);
    const fanDx = SPLIT_FAN_SIN * filamentLength;
    const fanDy = SPLIT_FAN_COS * filamentLength;

    // 3-way downward split fan: -55 deg (left-down), 0 deg (straight down), +55 deg (right-down)
    slot.f0x = slot.x - fanDx;
    slot.f0y = slot.y + fanDy;
    slot.f1x = slot.x;
    slot.f1y = slot.y + filamentLength;
    slot.f2x = slot.x + fanDx;
    slot.f2y = slot.y + fanDy;

    if (flashVisible) {
      slot.ringColor = SPLIT_POD_FLASH_RING_COLOR;
      slot.filamentColor = SPLIT_POD_FLASH_FILAMENT_COLOR;
      const peakAlpha = lerp(
        SPLIT_POD_FLASH_ALPHA_BASE,
        SPLIT_POD_FLASH_ALPHA_MAX,
        flashIntensity,
      );
      slot.alpha = clamp(peakAlpha * Math.pow(1 - progress, 1.1), 0, 1);
      slot.coreAlpha = clamp(
        SPLIT_POD_MAX_CORE_ALPHA * flashIntensity * Math.pow(1 - progress, 1.55),
        0,
        SPLIT_POD_MAX_CORE_ALPHA * flashIntensity,
      );
    } else {
      slot.ringColor = SPLIT_POD_NON_FLASH_RING_COLOR;
      slot.filamentColor = SPLIT_POD_NON_FLASH_FILAMENT_COLOR;
      slot.alpha = clamp(SPLIT_POD_NON_FLASH_ALPHA_PEAK * Math.pow(1 - progress, 1.45), 0, 1);
      slot.coreAlpha = 0;
    }
  }

  private rebuildSpitView(): void {
    const view = this.activeSpitsView;
    view.length = 0;
    let count = 0;
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
      const meta = this.spitMeta[i];
      const slot = this.spitSlots[i];
      if (meta && slot && meta.active) {
        view.push(slot);
        count += 1;
      }
    }
    this.activeSpitCount = count;
  }

  private rebuildSplitView(): void {
    const view = this.activeSplitsView;
    view.length = 0;
    let count = 0;
    for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
      const meta = this.splitMeta[i];
      const slot = this.splitSlots[i];
      if (meta && slot && meta.active) {
        view.push(slot);
        count += 1;
      }
    }
    this.activeSplitCount = count;
  }
}
