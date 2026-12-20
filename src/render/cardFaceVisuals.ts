/**
 * Procedural card-face chrome, 6-archetype industrial vector icons, 3-tier rarity framing,
 * and Batch 1 battlefield deployable / FX renderers for Ashtide (M2).
 *
 * Design guarantees:
 * - 100% procedural vector paths via duck-typed ProceduralGraphicsLike (zero external assets).
 * - Zero arc() / roundedRect() calls; circular geometry uses precomputed polygon tables.
 * - Zero per-frame heap allocations inside draw routines.
 * - WCAG 2.1 compliant industrial wasteland palette & Flash-OFF monotonic luminance safety.
 */

import {
  tryFillConvexPolyFanFastBatch,
  tryFillPentagonFanFastBatch,
  tryFillQuadFastBatch,
} from './fastGraphicsBatch';
import {
  TRANSIENT_FX_MIN_SECONDARY_DETAIL_SCALE,
  TRANSIENT_FX_MIN_STROKE_WIDTH_PX,
  resolveTransientFxStrokeWidth,
} from './vfxBudget';

function resolveSecondaryDetailScale(scale: number | undefined): number {
  if (scale === undefined || Number.isNaN(scale) || scale >= 1) {
    return 1;
  }
  return scale < TRANSIENT_FX_MIN_SECONDARY_DETAIL_SCALE
    ? TRANSIENT_FX_MIN_SECONDARY_DETAIL_SCALE
    : scale;
}

function resolveConcussionInnerStrokeWidth(
  baseWidthPx: number,
  strokeWidthScale: number | undefined,
  innerDetailFactor: number,
): number {
  if (!Number.isFinite(baseWidthPx) || baseWidthPx <= 0) {
    return 0;
  }
  if (baseWidthPx <= TRANSIENT_FX_MIN_STROKE_WIDTH_PX) {
    return baseWidthPx;
  }
  const scaled = resolveTransientFxStrokeWidth(baseWidthPx, strokeWidthScale) * innerDetailFactor;
  return scaled < TRANSIENT_FX_MIN_STROKE_WIDTH_PX ? TRANSIENT_FX_MIN_STROKE_WIDTH_PX : scaled;
}

export interface ProceduralGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle(lineWidth: number, color: number, alpha?: number): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  closePath(): unknown;
  fillPath(): unknown;
  strokePath(): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
  fillTriangle?(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): unknown;
}

export type VisualCardArchetype =
  | 'thermal'
  | 'pierce'
  | 'blast'
  | 'chain'
  | 'shield'
  | 'summon';

export type VisualCardRarity = 'common' | 'rare' | 'relic';

export interface ArchetypeVisualStyle {
  readonly id: VisualCardArchetype;
  readonly label: string;
  readonly borderHex: number;
  readonly borderCss: string;
  readonly textCss: string;
  readonly badgeBgHex: number;
}

export interface RarityVisualStyle {
  readonly id: VisualCardRarity;
  readonly label: string;
  readonly pipLabel: string;
  readonly frameHex: number | null;
  readonly textCss: string;
  readonly badgeBgHex: number;
  readonly borderWidth: number;
  readonly hasInnerFrame: boolean;
  readonly hasCornerBrackets: boolean;
  readonly hasTopCrest: boolean;
}

export interface ClipBoundsRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface UpgradeCardChromeParams {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly chamfer: number;
  readonly archetype: VisualCardArchetype;
  readonly rarity: VisualCardRarity;
  readonly isHovered: boolean;
  readonly isFieldTuning: boolean;
  readonly hasSynergy: boolean;
  readonly hasSameArchetype?: boolean | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly visualTimeMs: number;
  readonly reducedMotion?: boolean | undefined;
  readonly cardId?: string | undefined;
}

export interface WorldDeployableDrawInput {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly side: -1 | 0 | 1;
  readonly remainingTicks: number;
  readonly maxTicks: number;
  readonly relayCooldownTicks: number;
  readonly actionCooldownTicks?: number | undefined;
  readonly ammoCharges?: number | undefined;
  readonly maxAmmoCharges?: number | undefined;
  readonly hp?: number | undefined;
  readonly maxHp?: number | undefined;
  readonly auraRadiusPx?: number | undefined;
}

export interface DeployableDrawOptions {
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly visualTimeMs: number;
  readonly reducedMotion?: boolean | undefined;
}

export interface ArcChainBoltOptions {
  readonly viaPylon: boolean;
  readonly stormPylon?: boolean | undefined;
  readonly alpha: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed: number;
  readonly clipBounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
  readonly strokeWidthScale?: number | undefined;
  readonly secondaryDetailScale?: number | undefined;
}

export interface AsherExpansionMarkersInput {
  readonly ruptureActive: boolean;
  readonly emberCharges: number;
  readonly arcAnchorActive: boolean;
  readonly shieldOuterBottomOffsetPx?: number | undefined;
}

export interface AsherMarkerDrawOptions {
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly clipBounds?: ClipBoundsRect | undefined;
}

export interface BankshotSparkOptions {
  readonly alpha: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed: number;
  readonly clipBounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface ConcussionRingOptions {
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly clipBounds?: ClipBoundsRect | undefined;
  readonly angle?: number | undefined;
  readonly alphaScale?: number | undefined;
  readonly strokeWidthScale?: number | undefined;
  readonly secondaryDetailScale?: number | undefined;
}

export interface EmberDetonationOptions {
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed: number;
  readonly clipBounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
  readonly strokeWidthScale?: number | undefined;
  readonly secondaryDetailScale?: number | undefined;
}

export interface QuenchCryoConeOptions {
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly clipBounds?: ClipBoundsRect | undefined;
  readonly seed?: number | undefined;
  readonly alphaScale?: number | undefined;
}

export interface FuelAirDetonationOptions {
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly clipBounds?: ClipBoundsRect | undefined;
  readonly seed?: number | undefined;
  readonly alphaScale?: number | undefined;
  readonly strokeWidthScale?: number | undefined;
  readonly secondaryDetailScale?: number | undefined;
}

export interface PainShackleTetherOptions {
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly clipBounds?: ClipBoundsRect | undefined;
  readonly alpha?: number | undefined;
  readonly reducedMotion?: boolean | undefined;
}

export interface BulwarkSlamRingOptions {
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly clipBounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface FurnaceOverpressureBlastOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly stacks: number;
  readonly progress: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface VacuumSlipstreamLaneOptions {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly halfWidthPx: number;
  readonly remainingRatio?: number | undefined;
  readonly timeSec?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
  readonly reducedMotion?: boolean | undefined;
}

export type ResonanceCraterMode = 'anchor' | 'detonate';

export interface ResonanceCraterFxOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly mode: ResonanceCraterMode;
  readonly stacks: number;
  readonly progress: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface CapacitorStrikeBoltOptions {
  readonly x: number;
  readonly y: number;
  readonly topY: number;
  readonly groundRadiusPx?: number | undefined;
  readonly progress: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface SlagMineStakeOptions {
  readonly x: number;
  readonly y: number;
  readonly stakeRadiusPx: number;
  readonly triggerRadiusPx: number;
  readonly armedRatio: number;
  readonly triggeredFlash: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly timeSec?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly reducedMotion?: boolean | undefined;
}

export interface CryoInversionHaloOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly activeRatio: number;
  readonly timeSec: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface TerminalExecutionSlashOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly angleRad: number;
  readonly progress: number;
  readonly refunded: boolean;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export type ClusterCinderletMode = 'armed' | 'detonate';

export interface ClusterCinderletMineOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly fuseRatio: number;
  readonly mode: ClusterCinderletMode;
  readonly progress: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface TrenchBaffleSpikePulseOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly progress: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface WeldDroneUnitOptions {
  readonly x: number;
  readonly y: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly radiusPx: number;
  readonly tier0Boosted: boolean;
  readonly weldPulse: number;
  readonly timeSec: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface SlagBleedHeatBandOptions {
  readonly leftX: number;
  readonly rightX: number;
  readonly defenseY: number;
  readonly bandDepthPx: number;
  readonly ventProgress: number;
  readonly heatRatio: number;
  readonly timeSec: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface ChokeBoreFocusConesOptions {
  readonly x: number;
  readonly y: number;
  readonly aimAngle: number;
  readonly rangePx: number;
  readonly halfAngleRad: number;
  readonly focusRatio: number;
  readonly timeSec?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface SlagContagionTargetPoint {
  readonly x: number;
  readonly y: number;
}

export interface SlagContagionLinkBurstOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly progress: number;
  readonly targets?: readonly SlagContagionTargetPoint[] | undefined;
  readonly targetCount?: number | undefined;
  readonly t0x?: number | undefined;
  readonly t0y?: number | undefined;
  readonly t1x?: number | undefined;
  readonly t1y?: number | undefined;
  readonly t2x?: number | undefined;
  readonly t2y?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface ShredResonanceArcOptions {
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly shredRatio: number;
  readonly progress: number;
  readonly impactRadiusPx?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface EmergencyBulkheadShutterOptions {
  readonly leftX: number;
  readonly rightX: number;
  readonly y: number;
  readonly heightPx?: number | undefined;
  readonly active: boolean;
  readonly remainingRatio: number;
  readonly timeSec?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface VolatileAshfallShellCueOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly timeSec?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface VolatileAshfallBlastOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly hitTurret: boolean;
  readonly progress: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface ThermalShieldCapacitorPulseOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly cancelledOverheat: boolean;
  readonly progress: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface ThermalSinkTowerOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly auraRadiusPx: number;
  readonly remainingRatio: number;
  readonly pulseRatio?: number | undefined;
  readonly timeSec?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface GravityBarricadeUnitOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly side: -1 | 1;
  readonly hpRatio: number;
  readonly funnelRadiusPx: number;
  readonly timeSec?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface GravityBarricadeBlastOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly side: -1 | 1;
  readonly progress: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface KilnDraftWindOverlayOptions {
  readonly active: boolean;
  readonly leftX: number;
  readonly rightX: number;
  readonly topY: number;
  readonly bottomY: number;
  readonly activeRatio: number;
  readonly onsetProgress?: number | undefined;
  readonly timeSec?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface RailCorridorTracksOptions {
  readonly leftRailX: number;
  readonly rightRailX: number;
  readonly topY: number;
  readonly bottomY: number;
  readonly halfJitterPx?: number | undefined;
  readonly mutualActive?: boolean | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface ShatterBreachConeOptions {
  readonly x: number;
  readonly y: number;
  readonly dirAngle: number;
  readonly lengthPx: number;
  readonly halfAngleRad: number;
  readonly progress: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly seed?: number | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface ElectricFilamentOptions {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly remainingRatio: number;
  readonly timeSec?: number | undefined;
  readonly seed?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface FilamentSpawnPulseOptions {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly progress: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

export interface SlagPlateBarrierCueOptions {
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly barrierRatio: number;
  readonly defenseLineY?: number | undefined;
  readonly timeSec?: number | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
  readonly bounds?: ClipBoundsRect | undefined;
  readonly alphaScale?: number | undefined;
}

/** Industrial wasteland dark-steel card surfaces (docs/CARDS.md §1.1–1.2). */
export const CARD_SURFACE_COLORS = /*#__PURE__*/ Object.freeze({
  base: 0x14171d,
  elevated: 0x1b1f27,
  hover: 0x1e242e,
  hoverHeader: 0x242c38,
  fieldTuningBase: 0x141c21,
  fieldTuningHover: 0x1c2830,
  commonSteelMix: 0x7f8996,
  hoverFrameGold: 0xf0b248,
  relicFrameGold: 0xd9b25f,
  relicHighlightGold: 0xf6d98e,
  dividerIdle: 0x64748b,
  dividerHover: 0x8b95a3,
  dividerRelic: 0x8a723d,
});

export const RELIC_FRAME_GOLD_HEX = CARD_SURFACE_COLORS.relicFrameGold;

export const VISUAL_CARD_ARCHETYPES: readonly VisualCardArchetype[] = /*#__PURE__*/ Object.freeze([
  'thermal',
  'pierce',
  'blast',
  'chain',
  'shield',
  'summon',
]);

export const VISUAL_CARD_RARITIES: readonly VisualCardRarity[] = /*#__PURE__*/ Object.freeze([
  'common',
  'rare',
  'relic',
]);

export const ARCHETYPE_VISUAL_STYLES: Readonly<
  Record<VisualCardArchetype, ArchetypeVisualStyle>
> = /*#__PURE__*/ Object.freeze({
  thermal: /*#__PURE__*/ Object.freeze({
    id: 'thermal',
    label: '控温',
    borderHex: 0xdb7e2e,
    borderCss: '#DB7E2E',
    textCss: '#F5B16A',
    badgeBgHex: 0x2b1c12,
  }),
  pierce: /*#__PURE__*/ Object.freeze({
    id: 'pierce',
    label: '穿透',
    borderHex: 0x569bc2,
    borderCss: '#569BC2',
    textCss: '#90CBEB',
    badgeBgHex: 0x13222a,
  }),
  blast: /*#__PURE__*/ Object.freeze({
    id: 'blast',
    label: '爆炸',
    borderHex: 0xd1545c,
    borderCss: '#D1545C',
    textCss: '#F5959B',
    badgeBgHex: 0x2a1618,
  }),
  chain: /*#__PURE__*/ Object.freeze({
    id: 'chain',
    label: '连锁',
    borderHex: 0xb9a83a,
    borderCss: '#B9A83A',
    textCss: '#E3D474',
    badgeBgHex: 0x262111,
  }),
  shield: /*#__PURE__*/ Object.freeze({
    id: 'shield',
    label: '护盾',
    borderHex: 0x4fa384,
    borderCss: '#4FA384',
    textCss: '#87D4B6',
    badgeBgHex: 0x13241e,
  }),
  summon: /*#__PURE__*/ Object.freeze({
    id: 'summon',
    label: '召唤',
    borderHex: 0x967db8,
    borderCss: '#967DB8',
    textCss: '#C6B1E3',
    badgeBgHex: 0x221b2b,
  }),
});

export const RARITY_VISUAL_STYLES: Readonly<Record<VisualCardRarity, RarityVisualStyle>> =
  /*#__PURE__*/ Object.freeze({
    common: /*#__PURE__*/ Object.freeze({
      id: 'common',
      label: '制式',
      pipLabel: '制式 ◆',
      frameHex: null,
      textCss: '#D8DFE8',
      badgeBgHex: 0x1e242e,
      borderWidth: 1.5,
      hasInnerFrame: false,
      hasCornerBrackets: false,
      hasTopCrest: false,
    }),
    rare: /*#__PURE__*/ Object.freeze({
      id: 'rare',
      label: '精铸',
      pipLabel: '精铸 ◆◆',
      frameHex: null,
      textCss: '#E4ECF5',
      badgeBgHex: 0x1b2330,
      borderWidth: 2.0,
      hasInnerFrame: true,
      hasCornerBrackets: true,
      hasTopCrest: false,
    }),
    relic: /*#__PURE__*/ Object.freeze({
      id: 'relic',
      label: '遗物',
      pipLabel: '遗物 ◆◆◆',
      frameHex: CARD_SURFACE_COLORS.relicFrameGold,
      textCss: '#F6D98E',
      badgeBgHex: 0x2a2112,
      borderWidth: 2.5,
      hasInnerFrame: true,
      hasCornerBrackets: true,
      hasTopCrest: true,
    }),
  });

const TWO_PI = Math.PI * 2;
const HEX_APOTHEM_INV = 2 / Math.sqrt(3);
const RELIC_BREATH_HZ = 0.85; // Strictly below 2.0 Hz (WCAG 2.1 SC 2.3.1)
const PYLON_PULSE_HZ = 1.25; // Strictly below 2.0 Hz
const RELIC_WATERMARK_ALPHA = 0.06; // Strictly <= 0.08 per docs/CARDS.md §1.2

// Precomputed unit-circle polygon tables (zero per-frame allocations)
function buildUnitCircle(segs: number, phaseRad = 0): Float64Array {
  const out = new Float64Array(segs * 2);
  const step = TWO_PI / segs;
  for (let i = 0; i < segs; i += 1) {
    const a = phaseRad + i * step;
    out[i * 2] = Math.cos(a);
    out[i * 2 + 1] = Math.sin(a);
  }
  return out;
}

const UNIT_CIRCLE_6 = buildUnitCircle(6, -Math.PI * 0.5);
const UNIT_CIRCLE_6_FLAT = buildUnitCircle(6, 0);
const UNIT_CIRCLE_8 = buildUnitCircle(8, Math.PI / 8);
const UNIT_CIRCLE_12 = buildUnitCircle(12, 0);
const UNIT_CIRCLE_16 = buildUnitCircle(16, 0);
const UNIT_CIRCLE_24 = buildUnitCircle(24, 0);

// Static normalized coordinate tables for the 6 industrial archetype icons (bounded in [-0.94, +0.94])
const ICON_THERMAL_TICK_Y = new Float64Array([-0.42, -0.06, 0.30]);
const ICON_THERMAL_TICK_X0 = new Float64Array([-0.58, -0.66, -0.58]);

const ICON_BLAST_LONG_ANGLES = new Float64Array([0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]);
const ICON_BLAST_SHORT_ANGLES = new Float64Array([
  Math.PI * 0.25,
  Math.PI * 0.75,
  Math.PI * 1.25,
  Math.PI * 1.75,
]);

// Chain icon 3 diamond terminals: [cx, cy, halfSize]
const ICON_CHAIN_NODES = new Float64Array([
  -0.54, -0.50, 0.22,
  0.56, -0.06, 0.18,
  -0.32, 0.62, 0.18,
]);

// Chain icon Z-bridge 1 & 2 polylines: [x0, y0, x1, y1, ...]
const ICON_CHAIN_BRIDGE_A = new Float64Array([
  -0.38, -0.44,
  0.08, -0.56,
  -0.06, -0.18,
  0.40, -0.10,
]);
const ICON_CHAIN_BRIDGE_B = new Float64Array([
  0.42, 0.06,
  -0.06, 0.16,
  0.16, 0.44,
  -0.20, 0.56,
]);

// Shield icon 6-vertex tapered blast shield outline
const ICON_SHIELD_POLY = new Float64Array([
  0.0, -0.90,
  0.76, -0.68,
  0.70, 0.16,
  0.0, 0.92,
  -0.70, 0.16,
  -0.76, -0.68,
]);

// Shield icon 4 corner rivets: [x, y]
const ICON_SHIELD_RIVETS = new Float64Array([
  -0.50, -0.50,
  0.50, -0.50,
  -0.44, 0.10,
  0.44, 0.10,
]);

// Summon icon heavy trapezoidal concrete base
const ICON_SUMMON_BASE = new Float64Array([
  -0.48, 0.14,
  0.48, 0.14,
  0.78, 0.66,
  -0.78, 0.66,
]);

// Ember charge angular spreads around +PI/2 (bottom perimeter arc, well clear of overhead HP bar)
const EMBER_SPREAD_1 = new Float64Array([0]);
const EMBER_SPREAD_2 = new Float64Array([-0.38, 0.38]);
const EMBER_SPREAD_3 = new Float64Array([-0.68, 0, 0.68]);
const EMBER_SPREAD_4 = new Float64Array([-0.90, -0.30, 0.30, 0.90]);
const EMBER_SPREAD_TABLES = /*#__PURE__*/ Object.freeze([
  EMBER_SPREAD_1,
  EMBER_SPREAD_2,
  EMBER_SPREAD_3,
  EMBER_SPREAD_4,
]);

// Preallocated scratch buffers (never escape draw functions; zero per-frame allocations)
const ARC_BOLT_MAX_SEGS = 9;
const ARC_BOLT_SCRATCH_XY = new Float64Array((ARC_BOLT_MAX_SEGS + 1) * 2);
const CLIP_SEG_SCRATCH = new Float64Array(4);
const MARKER_SEG_SCRATCH = new Float64Array(8);
const BATCH2A_SEG_SCRATCH = new Float64Array(24); // Up to 6 clipped line segments [x0, y0, x1, y1, ...]
const SHACKLE_MAX_LINKS = 24;
const SHACKLE_SCRATCH_XY = new Float64Array((SHACKLE_MAX_LINKS + 1) * 2);
const POLY_CLIP_BUF_A = new Float64Array(32); // Up to 16 clipped convex vertices [x, y, ...]
const POLY_CLIP_BUF_B = new Float64Array(32);
const QUAD_CLIP_BUF_A = new Float64Array(16); // Up to 8 clipped convex quad vertices [x, y, ...]
const QUAD_CLIP_BUF_B = new Float64Array(16);
const PILL_OUTLINE_SCRATCH = new Float64Array(16); // 8 chamfered pill outline vertices [x, y, ...]
const CARD_SEG_SCRATCH = new Float64Array(40); // Up to 10 card-icon / corner-bracket segments [x0, y0, x1, y1, ...]
const CARD_POLY_SCRATCH = new Float64Array(16); // Up to 8 card-icon / crest polyline vertices [x, y, ...]
const FAST_FAN_SCRATCH_XY = new Float64Array(48); // Up to 24 convex-polygon fan vertices [x, y, ...] (Zero-GC)
const CARD_CLIP_SCRATCH: { minX: number; maxX: number; minY: number; maxY: number } = {
  minX: 0,
  maxX: 0,
  minY: 0,
  maxY: 0,
};
const BATCH2B_SEG_SCRATCH = new Float64Array(96); // Up to 24 clipped line segments [x0, y0, x1, y1, ...]
const BATCH2B_BOLT_SCRATCH_XY = new Float64Array(26); // Up to 13 polyline / polygon vertices [x, y, ...]
const CONTAGION_TARGETS_SCRATCH = new Float64Array(6); // Up to 3 contagion link target endpoints [x, y, ...]
const BATCH4A_SEG_SCRATCH = new Float64Array(192); // Up to 48 clipped line segments [x0, y0, x1, y1, ...]
const BATCH4A_RAIL_SCRATCH = new Float64Array(64); // Up to 16 clipped rail segments [x0, y0, x1, y1, ...]
const STAKE_DIAG_UNIT = new Float64Array([
  Math.SQRT1_2, Math.SQRT1_2,
  -Math.SQRT1_2, Math.SQRT1_2,
  -Math.SQRT1_2, -Math.SQRT1_2,
  Math.SQRT1_2, -Math.SQRT1_2,
]);
const DIAMOND_UNIT_4 = new Float64Array([
  0, -1,
  1, 0,
  0, 1,
  -1, 0,
]);

// Batch 2A deterministic geometry tables (zero per-frame allocations)
// #23 Quench cryo cone frost shard normalized coordinates: [rangeFraction, halfAngleFraction, radiusScale]
const QUENCH_SHARD_SPEC = new Float64Array([
  0.42, -0.44, 0.85,
  0.54, 0.42, 0.90,
  0.68, -0.16, 1.05,
  0.79, 0.34, 0.95,
  0.88, -0.36, 0.80,
]);

// #50 Bulwark slam ring 5 upward radial kinetic struts: [cos(a), sin(a), outerScale] (strictly in (-PI, 0))
const BULWARK_STRUT_ANGLES = new Float64Array([
  -Math.PI * 0.84,
  -Math.PI * 0.67,
  -Math.PI * 0.50,
  -Math.PI * 0.33,
  -Math.PI * 0.16,
]);
const BULWARK_STRUT_SPEC = new Float64Array([
  Math.cos(-Math.PI * 0.84), Math.sin(-Math.PI * 0.84), 0.90,
  Math.cos(-Math.PI * 0.67), Math.sin(-Math.PI * 0.67), 0.94,
  Math.cos(-Math.PI * 0.50), Math.sin(-Math.PI * 0.50), 0.98,
  Math.cos(-Math.PI * 0.33), Math.sin(-Math.PI * 0.33), 0.94,
  Math.cos(-Math.PI * 0.16), Math.sin(-Math.PI * 0.16), 0.90,
]);

// ---------------------------------------------------------------------------
// Math, Color & Accessibility Utilities
// ---------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value) || value <= min) {
    return min;
  }
  if (value >= max) {
    return max;
  }
  return value;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

const MAX_SAFE_CARD_COORD_ABS = 1e6;
const MAX_SAFE_CARD_RADIUS = 1e4;
const MAX_SAFE_CARD_INTENSITY = 1e6;
const MAX_SAFE_PHASE_TIME_ABS = 1e12;

function isSafeCardCoord(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= MAX_SAFE_CARD_COORD_ABS;
}

function isSafeCardRadius(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= MAX_SAFE_CARD_RADIUS;
}

function isSafeCardDimension(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= MAX_SAFE_CARD_COORD_ABS;
}

function sanitizePhaseTimeSec(timeSec: number | undefined): number {
  if (timeSec === undefined || !Number.isFinite(timeSec) || Math.abs(timeSec) > MAX_SAFE_PHASE_TIME_ABS) {
    return 0;
  }
  const wrapped = timeSec % 600;
  return wrapped < 0 ? wrapped + 600 : wrapped === 0 ? 0 : wrapped;
}

function sanitizePhaseTimeMsToSec(timeMs: number | undefined): number {
  if (timeMs === undefined || !Number.isFinite(timeMs) || Math.abs(timeMs) > MAX_SAFE_PHASE_TIME_ABS) {
    return 0;
  }
  return sanitizePhaseTimeSec(timeMs * 0.001);
}

function resolveEffectiveFlash(flashEnabled: boolean, flashIntensity: number): number {
  if (
    flashEnabled !== true ||
    !Number.isFinite(flashIntensity) ||
    flashIntensity <= 0 ||
    flashIntensity > MAX_SAFE_CARD_INTENSITY
  ) {
    return 0;
  }
  return clamp01(flashIntensity);
}

function lerpColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * k) & 0xff;
  const g = Math.round(ag + (bg - ag) * k) & 0xff;
  const bl = Math.round(ab + (bb - ab) * k) & 0xff;
  return (r << 16) | (g << 8) | bl;
}

function srgbChannelToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function linearToSrgbChannel(lin: number): number {
  const c = clamp01(lin);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(clamp01(s) * 255) & 0xff;
}

/** Physically linear-light color mix (avoids sRGB gamma darkening on hue blends). */
function mixLinearColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r = linearToSrgbChannel(
    lerp(srgbChannelToLinear((a >> 16) & 0xff), srgbChannelToLinear((b >> 16) & 0xff), k),
  );
  const g = linearToSrgbChannel(
    lerp(srgbChannelToLinear((a >> 8) & 0xff), srgbChannelToLinear((b >> 8) & 0xff), k),
  );
  const bl = linearToSrgbChannel(
    lerp(srgbChannelToLinear(a & 0xff), srgbChannelToLinear(b & 0xff), k),
  );
  return (r << 16) | (g << 8) | bl;
}

/** Precomputed common-tier brushed-steel frame colors (55% archetype + 45% #7F8996 in linear light). */
const COMMON_FRAME_HEX_BY_ARCHETYPE: Readonly<Record<VisualCardArchetype, number>> = /*#__PURE__*/ Object.freeze({
  thermal: mixLinearColorHex(
    CARD_SURFACE_COLORS.commonSteelMix,
    ARCHETYPE_VISUAL_STYLES.thermal.borderHex,
    0.55,
  ),
  pierce: mixLinearColorHex(
    CARD_SURFACE_COLORS.commonSteelMix,
    ARCHETYPE_VISUAL_STYLES.pierce.borderHex,
    0.55,
  ),
  blast: mixLinearColorHex(
    CARD_SURFACE_COLORS.commonSteelMix,
    ARCHETYPE_VISUAL_STYLES.blast.borderHex,
    0.55,
  ),
  chain: mixLinearColorHex(
    CARD_SURFACE_COLORS.commonSteelMix,
    ARCHETYPE_VISUAL_STYLES.chain.borderHex,
    0.55,
  ),
  shield: mixLinearColorHex(
    CARD_SURFACE_COLORS.commonSteelMix,
    ARCHETYPE_VISUAL_STYLES.shield.borderHex,
    0.55,
  ),
  summon: mixLinearColorHex(
    CARD_SURFACE_COLORS.commonSteelMix,
    ARCHETYPE_VISUAL_STYLES.summon.borderHex,
    0.55,
  ),
});

/** Deterministic integer hash mapped to [-1, +1] (pure bit-mix, fully reproducible). */
function deterministicSignedUnit(seed: number, salt: number): number {
  let h = ((Math.trunc(seed) | 0) ^ Math.imul((salt + 1) | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return (h / 0xffffffff) * 2 - 1;
}

function selectUnitCircle(segs: number): Float64Array {
  if (segs <= 6) {
    return UNIT_CIRCLE_6;
  }
  if (segs <= 8) {
    return UNIT_CIRCLE_8;
  }
  if (segs <= 12) {
    return UNIT_CIRCLE_12;
  }
  if (segs <= 16) {
    return UNIT_CIRCLE_16;
  }
  return UNIT_CIRCLE_24;
}

/**
 * Liang-Barsky segment clip against axis-aligned rectangle.
 * Writes clipped [x0, y0, x1, y1] into CLIP_SEG_SCRATCH and returns true if visible.
 */
function clipSegmentToRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  if (
    !isSafeCardCoord(x0) ||
    !isSafeCardCoord(y0) ||
    !isSafeCardCoord(x1) ||
    !isSafeCardCoord(y1) ||
    !isSafeCardCoord(minX) ||
    !isSafeCardCoord(maxX) ||
    !isSafeCardCoord(minY) ||
    !isSafeCardCoord(maxY) ||
    minX > maxX ||
    minY > maxY
  ) {
    return false;
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;

  for (let edge = 0; edge < 4; edge += 1) {
    let p = 0;
    let q = 0;
    if (edge === 0) {
      p = -dx;
      q = x0 - minX;
    } else if (edge === 1) {
      p = dx;
      q = maxX - x0;
    } else if (edge === 2) {
      p = -dy;
      q = y0 - minY;
    } else {
      p = dy;
      q = maxY - y0;
    }
    if (Math.abs(p) < 1e-12) {
      if (q < 0) {
        return false;
      }
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) {
        return false;
      }
      if (r > t0) {
        t0 = r;
      }
    } else {
      if (r < t0) {
        return false;
      }
      if (r < t1) {
        t1 = r;
      }
    }
  }

  CLIP_SEG_SCRATCH[0] = clamp(x0 + t0 * dx, minX, maxX);
  CLIP_SEG_SCRATCH[1] = clamp(y0 + t0 * dy, minY, maxY);
  CLIP_SEG_SCRATCH[2] = clamp(x0 + t1 * dx, minX, maxX);
  CLIP_SEG_SCRATCH[3] = clamp(y0 + t1 * dy, minY, maxY);
  return true;
}

const MAX_CARD_POLY_VERTICES = 256;
const MITER_POLY_COMPACT_SCRATCH = new Float64Array(MAX_CARD_POLY_VERTICES * 2);

function isValidPolyCoords(
  coords: unknown,
  vertexCount: number,
  minVertices: number,
): coords is Float64Array {
  if (!ArrayBuffer.isView(coords) || coords instanceof DataView) {
    return false;
  }
  const len = (coords as { readonly length?: unknown }).length;
  return (
    typeof len === 'number' &&
    typeof vertexCount === 'number' &&
    Number.isInteger(vertexCount) &&
    vertexCount >= minVertices &&
    vertexCount <= MAX_CARD_POLY_VERTICES &&
    vertexCount * 2 <= len &&
    typeof (coords as unknown as { readonly [index: number]: unknown })[0] === 'number'
  );
}

function areAllSafeCardCoords(coords: Float64Array, vertexCount: number): boolean {
  for (let i = 0; i < vertexCount; i += 1) {
    if (!isSafeCardCoord(coords[i * 2]!) || !isSafeCardCoord(coords[i * 2 + 1]!)) {
      return false;
    }
  }
  return true;
}

function isCallableGraphics(
  g: ProceduralGraphicsLike | null | undefined,
): g is ProceduralGraphicsLike {
  if (
    g === null ||
    g === undefined ||
    typeof g !== 'object' ||
    Array.isArray(g) ||
    typeof g.fillStyle !== 'function'
  ) {
    return false;
  }
  if (typeof g.fillTriangle === 'function') {
    return typeof g.fillRect === 'function';
  }
  return (
    typeof g.fillRect === 'function' &&
    typeof g.lineStyle === 'function' &&
    typeof g.beginPath === 'function' &&
    typeof g.moveTo === 'function' &&
    typeof g.lineTo === 'function' &&
    typeof g.closePath === 'function' &&
    typeof g.fillPath === 'function' &&
    typeof g.strokePath === 'function'
  );
}

function isPlainOptionsObject(opts: unknown): opts is Record<string, unknown> {
  return opts !== null && opts !== undefined && typeof opts === 'object' && !Array.isArray(opts);
}

function hasValidBounds(bounds: ClipBoundsRect | undefined): bounds is ClipBoundsRect {
  return (
    bounds !== undefined &&
    bounds !== null &&
    typeof bounds === 'object' &&
    !Array.isArray(bounds) &&
    isSafeCardCoord(bounds.minX) &&
    isSafeCardCoord(bounds.maxX) &&
    isSafeCardCoord(bounds.minY) &&
    isSafeCardCoord(bounds.maxY) &&
    bounds.minX !== bounds.maxX &&
    bounds.minY !== bounds.maxY
  );
}

function hasInvalidProvidedBounds(bounds: ClipBoundsRect | undefined): boolean {
  return bounds !== undefined && !hasValidBounds(bounds);
}

// ---------------------------------------------------------------------------
// Public Style Queries & WCAG 2.1 Math
// ---------------------------------------------------------------------------

export function getArchetypeVisualStyle(archetype: VisualCardArchetype): ArchetypeVisualStyle {
  if (Object.hasOwn(ARCHETYPE_VISUAL_STYLES, archetype)) {
    return ARCHETYPE_VISUAL_STYLES[archetype];
  }
  return ARCHETYPE_VISUAL_STYLES.pierce;
}

export function getRarityVisualStyle(rarity: VisualCardRarity): RarityVisualStyle {
  if (Object.hasOwn(RARITY_VISUAL_STYLES, rarity)) {
    return RARITY_VISUAL_STYLES[rarity];
  }
  return RARITY_VISUAL_STYLES.common;
}

/** WCAG 2.1 relative luminance for 24-bit 0xRRGGBB color. */
export function computeRelativeLuminance(rgbHex: number): number {
  const safeHex = Number.isFinite(rgbHex) ? Math.trunc(rgbHex) & 0xffffff : 0;
  const rSrgb = ((safeHex >> 16) & 0xff) / 255;
  const gSrgb = ((safeHex >> 8) & 0xff) / 255;
  const bSrgb = (safeHex & 0xff) / 255;

  const r = rSrgb <= 0.04045 ? rSrgb / 12.92 : Math.pow((rSrgb + 0.055) / 1.055, 2.4);
  const g = gSrgb <= 0.04045 ? gSrgb / 12.92 : Math.pow((gSrgb + 0.055) / 1.055, 2.4);
  const b = bSrgb <= 0.04045 ? bSrgb / 12.92 : Math.pow((bSrgb + 0.055) / 1.055, 2.4);

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio in [1, 21] between two 24-bit 0xRRGGBB colors. */
export function computeContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = computeRelativeLuminance(fgHex);
  const l2 = computeRelativeLuminance(bgHex);
  const lighter = l1 > l2 ? l1 : l2;
  const darker = l1 > l2 ? l2 : l1;
  return (lighter + 0.05) / (darker + 0.05);
}

// ---------------------------------------------------------------------------
// Polygon Primitives (Zero arc(), Zero roundedRect(), Zero Allocation)
// ---------------------------------------------------------------------------

const FAST_BATCH_MAX_COORD = 65_536;

function isFastBatchCoord(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= FAST_BATCH_MAX_COORD;
}

function areAllFastBatchCoords(buf: Float64Array, vertexCount: number): boolean {
  const len = vertexCount * 2;
  for (let i = 0; i < len; i += 1) {
    const v = buf[i]!;
    if (!Number.isFinite(v) || Math.abs(v) > FAST_BATCH_MAX_COORD) {
      return false;
    }
  }
  return true;
}

function isFastRectEligibleWebGL(x: number, y: number, w: number, h: number): boolean {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    w === 0 ||
    h === 0
  ) {
    return false;
  }
  const x1 = x + w;
  const y1 = y + h;
  return (
    Number.isFinite(x1) &&
    Number.isFinite(y1) &&
    Math.abs(x) <= FAST_BATCH_MAX_COORD &&
    Math.abs(y) <= FAST_BATCH_MAX_COORD &&
    Math.abs(w) <= FAST_BATCH_MAX_COORD &&
    Math.abs(h) <= FAST_BATCH_MAX_COORD &&
    Math.abs(x1) <= FAST_BATCH_MAX_COORD &&
    Math.abs(y1) <= FAST_BATCH_MAX_COORD &&
    Math.fround(x1) !== Math.fround(x) &&
    Math.fround(y1) !== Math.fround(y)
  );
}

function fillRectFastSafe(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    w === 0 ||
    h === 0
  ) {
    return false;
  }
  if (typeof g.fillTriangle === 'function' && !isFastRectEligibleWebGL(x, y, w, h)) {
    return false;
  }
  g.fillRect(x, y, w, h);
  return true;
}

function fillStyledRectFastSafe(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  color: number,
  alpha: number,
  styleSet = false,
): boolean {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    w === 0 ||
    h === 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return styleSet;
  }
  if (typeof g.fillTriangle === 'function' && !isFastRectEligibleWebGL(x, y, w, h)) {
    return styleSet;
  }
  if (!styleSet) {
    g.fillStyle(color, alpha);
  }
  g.fillRect(x, y, w, h);
  return true;
}

export function fillPolyDisk(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  segs: number,
): void {
  if (!isCallableGraphics(g) || !isSafeCardCoord(cx) || !isSafeCardCoord(cy) || !isSafeCardRadius(r)) {
    return;
  }
  const table = selectUnitCircle(segs);
  const count = table.length >> 1;
  if (typeof g.fillTriangle === 'function') {
    if (count * 2 <= FAST_FAN_SCRATCH_XY.length) {
      for (let i = 0; i < count; i += 1) {
        FAST_FAN_SCRATCH_XY[i * 2] = cx + table[i * 2]! * r;
        FAST_FAN_SCRATCH_XY[i * 2 + 1] = cy + table[i * 2 + 1]! * r;
      }
      if (!areAllFastBatchCoords(FAST_FAN_SCRATCH_XY, count)) {
        return;
      }
      if (tryFillConvexPolyFanFastBatch(g, FAST_FAN_SCRATCH_XY, count)) {
        return;
      }
      const firstX = FAST_FAN_SCRATCH_XY[0]!;
      const firstY = FAST_FAN_SCRATCH_XY[1]!;
      let px = FAST_FAN_SCRATCH_XY[2]!;
      let py = FAST_FAN_SCRATCH_XY[3]!;
      for (let i = 2; i < count; i += 1) {
        const nx = FAST_FAN_SCRATCH_XY[i * 2]!;
        const ny = FAST_FAN_SCRATCH_XY[i * 2 + 1]!;
        g.fillTriangle(firstX, firstY, px, py, nx, ny);
        px = nx;
        py = ny;
      }
      return;
    }
    for (let i = 0; i < count; i += 1) {
      if (
        !isFastBatchCoord(cx + table[i * 2]! * r) ||
        !isFastBatchCoord(cy + table[i * 2 + 1]! * r)
      ) {
        return;
      }
    }
    const firstX = cx + table[0]! * r;
    const firstY = cy + table[1]! * r;
    let px = cx + table[2]! * r;
    let py = cy + table[3]! * r;
    for (let i = 2; i < count; i += 1) {
      const nx = cx + table[i * 2]! * r;
      const ny = cy + table[i * 2 + 1]! * r;
      g.fillTriangle(firstX, firstY, px, py, nx, ny);
      px = nx;
      py = ny;
    }
    return;
  }
  g.beginPath();
  g.moveTo(cx + table[0]! * r, cy + table[1]! * r);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(cx + table[i * 2]! * r, cy + table[i * 2 + 1]! * r);
  }
  g.closePath();
  g.fillPath();
}

export function strokePolyRing(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  segs: number,
  lineWidth?: number,
  color?: number,
  alpha?: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  if (!isCallableGraphics(g) || !isSafeCardCoord(cx) || !isSafeCardCoord(cy) || !isSafeCardRadius(r)) {
    return;
  }
  if (hasInvalidProvidedBounds(bounds)) {
    return;
  }
  if (lineWidth !== undefined && color !== undefined) {
    drawRingOutlineFast(
      g,
      cx,
      cy,
      r,
      segs,
      lineWidth,
      color,
      alpha === undefined ? 1 : alpha,
      bounds,
    );
    return;
  }
  if (
    typeof g.beginPath !== 'function' ||
    typeof g.moveTo !== 'function' ||
    typeof g.lineTo !== 'function' ||
    typeof g.closePath !== 'function' ||
    typeof g.strokePath !== 'function'
  ) {
    return;
  }
  const table = selectUnitCircle(segs);
  const count = table.length >> 1;
  g.beginPath();
  g.moveTo(cx + table[0]! * r, cy + table[1]! * r);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(cx + table[i * 2]! * r, cy + table[i * 2 + 1]! * r);
  }
  g.closePath();
  g.strokePath();
}

export function strokePolyArc(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  segs: number,
  lineWidth?: number,
  color?: number,
  alpha?: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  if (
    !isCallableGraphics(g) ||
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(r) ||
    !isSafeCardCoord(startAngle) ||
    !isSafeCardCoord(endAngle)
  ) {
    return;
  }
  if (hasInvalidProvidedBounds(bounds)) {
    return;
  }
  const span = endAngle - startAngle;
  if (!Number.isFinite(span) || Math.abs(span) <= 1e-6) {
    return;
  }
  if (lineWidth !== undefined && color !== undefined) {
    drawArcOutlineFast(
      g,
      cx,
      cy,
      r,
      startAngle,
      endAngle,
      segs,
      lineWidth,
      color,
      alpha === undefined ? 1 : alpha,
      bounds,
    );
    return;
  }
  if (
    typeof g.beginPath !== 'function' ||
    typeof g.moveTo !== 'function' ||
    typeof g.lineTo !== 'function' ||
    typeof g.strokePath !== 'function'
  ) {
    return;
  }
  const count = Number.isFinite(segs) ? clamp(Math.trunc(segs), 1, 64) : 8;
  const step = span / count;
  g.beginPath();
  g.moveTo(cx + Math.cos(startAngle) * r, cy + Math.sin(startAngle) * r);
  for (let i = 1; i <= count; i += 1) {
    const a = startAngle + i * step;
    g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  g.strokePath();
}

function fillFlatHex(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  r: number,
): void {
  if (!g || !isSafeCardCoord(cx) || !isSafeCardCoord(cy) || !isSafeCardRadius(r)) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    for (let i = 0; i < 6; i += 1) {
      FAST_FAN_SCRATCH_XY[i * 2] = cx + UNIT_CIRCLE_6_FLAT[i * 2]! * r;
      FAST_FAN_SCRATCH_XY[i * 2 + 1] = cy + UNIT_CIRCLE_6_FLAT[i * 2 + 1]! * r;
    }
    if (!areAllFastBatchCoords(FAST_FAN_SCRATCH_XY, 6)) {
      return;
    }
    if (tryFillConvexPolyFanFastBatch(g, FAST_FAN_SCRATCH_XY, 6)) {
      return;
    }
    const x0 = FAST_FAN_SCRATCH_XY[0]!;
    const y0 = FAST_FAN_SCRATCH_XY[1]!;
    let px = FAST_FAN_SCRATCH_XY[2]!;
    let py = FAST_FAN_SCRATCH_XY[3]!;
    for (let i = 2; i < 6; i += 1) {
      const nx = FAST_FAN_SCRATCH_XY[i * 2]!;
      const ny = FAST_FAN_SCRATCH_XY[i * 2 + 1]!;
      g.fillTriangle(x0, y0, px, py, nx, ny);
      px = nx;
      py = ny;
    }
    return;
  }
  g.beginPath();
  g.moveTo(cx + UNIT_CIRCLE_6_FLAT[0]! * r, cy + UNIT_CIRCLE_6_FLAT[1]! * r);
  for (let i = 1; i < 6; i += 1) {
    g.lineTo(cx + UNIT_CIRCLE_6_FLAT[i * 2]! * r, cy + UNIT_CIRCLE_6_FLAT[i * 2 + 1]! * r);
  }
  g.closePath();
  g.fillPath();
}

function fillDiamond(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): void {
  if (!g || !isSafeCardCoord(cx) || !isSafeCardCoord(cy) || !isSafeCardRadius(rx) || !isSafeCardRadius(ry)) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    const topY = cy - ry;
    const rightX = cx + rx;
    const botY = cy + ry;
    const leftX = cx - rx;
    if (
      !isFastBatchCoord(cx) ||
      !isFastBatchCoord(cy) ||
      !isFastBatchCoord(topY) ||
      !isFastBatchCoord(rightX) ||
      !isFastBatchCoord(botY) ||
      !isFastBatchCoord(leftX)
    ) {
      return;
    }
    if (!tryFillQuadFastBatch(g, cx, topY, rightX, cy, cx, botY, leftX, cy)) {
      g.fillTriangle(cx, topY, rightX, cy, cx, botY);
      g.fillTriangle(cx, topY, cx, botY, leftX, cy);
    }
    return;
  }
  g.beginPath();
  g.moveTo(cx, cy - ry);
  g.lineTo(cx + rx, cy);
  g.lineTo(cx, cy + ry);
  g.lineTo(cx - rx, cy);
  g.closePath();
  g.fillPath();
}

function isDiamondVisibleInRect(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  if (
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(rx) ||
    !isSafeCardRadius(ry) ||
    !isSafeCardCoord(minX) ||
    !isSafeCardCoord(maxX) ||
    !isSafeCardCoord(minY) ||
    !isSafeCardCoord(maxY) ||
    minX >= maxX ||
    minY >= maxY
  ) {
    return false;
  }
  const clampedCx = clamp(cx, minX, maxX);
  const clampedCy = clamp(cy, minY, maxY);
  const dxOut = Math.abs(cx - clampedCx);
  const dyOut = Math.abs(cy - clampedCy);
  if (dxOut / rx + dyOut / ry >= 1 - 1e-6) {
    return false;
  }
  const effRy = ry * (1 - dxOut / rx);
  const effRx = rx * (1 - dyOut / ry);
  const topY = clamp(cy - effRy, minY, maxY);
  const botY = clamp(cy + effRy, minY, maxY);
  const leftX = clamp(cx - effRx, minX, maxX);
  const rightX = clamp(cx + effRx, minX, maxX);
  const rightArea = Math.abs((rightX - clampedCx) * (botY - topY));
  const leftArea = Math.abs((clampedCx - leftX) * (botY - topY));
  return rightArea > 1e-6 || leftArea > 1e-6;
}

function isDiamondFastBatchEligible(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
): boolean {
  if (
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(rx) ||
    !isSafeCardRadius(ry)
  ) {
    return false;
  }
  if (hasClip) {
    if (!isDiamondVisibleInRect(cx, cy, rx, ry, loX, hiX, loY, hiY)) {
      return false;
    }
    const clampedCx = clamp(cx, loX, hiX);
    const clampedCy = clamp(cy, loY, hiY);
    const dxOut = Math.abs(cx - clampedCx);
    const dyOut = Math.abs(cy - clampedCy);
    const effRy = ry * (1 - dxOut / rx);
    const effRx = rx * (1 - dyOut / ry);
    const topY = clamp(cy - effRy, loY, hiY);
    const rightX = clamp(cx + effRx, loX, hiX);
    const botY = clamp(cy + effRy, loY, hiY);
    const leftX = clamp(cx - effRx, loX, hiX);
    return (
      isFastBatchCoord(clampedCx) &&
      isFastBatchCoord(clampedCy) &&
      isFastBatchCoord(topY) &&
      isFastBatchCoord(rightX) &&
      isFastBatchCoord(botY) &&
      isFastBatchCoord(leftX)
    );
  }
  return (
    isFastBatchCoord(cx) &&
    isFastBatchCoord(cy) &&
    isFastBatchCoord(cx - rx) &&
    isFastBatchCoord(cx + rx) &&
    isFastBatchCoord(cy - ry) &&
    isFastBatchCoord(cy + ry)
  );
}

function fillClippedDiamondRect(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  if (
    !g ||
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(rx) ||
    !isSafeCardRadius(ry) ||
    !isSafeCardCoord(minX) ||
    !isSafeCardCoord(maxX) ||
    !isSafeCardCoord(minY) ||
    !isSafeCardCoord(maxY) ||
    minX >= maxX ||
    minY >= maxY
  ) {
    return;
  }
  const clampedCx = clamp(cx, minX, maxX);
  const clampedCy = clamp(cy, minY, maxY);
  const dxOut = Math.abs(cx - clampedCx);
  const dyOut = Math.abs(cy - clampedCy);
  if (dxOut / rx + dyOut / ry >= 1 - 1e-6) {
    return;
  }

  const effRy = ry * (1 - dxOut / rx);
  const effRx = rx * (1 - dyOut / ry);
  const topX = clampedCx;
  const topY = clamp(cy - effRy, minY, maxY);
  const rightX = clamp(cx + effRx, minX, maxX);
  const rightY = clampedCy;
  const botX = clampedCx;
  const botY = clamp(cy + effRy, minY, maxY);
  const leftX = clamp(cx - effRx, minX, maxX);
  const leftY = clampedCy;

  const rightArea = Math.abs((rightX - topX) * (botY - topY) - (rightY - topY) * (botX - topX));
  const leftArea = Math.abs((botX - topX) * (leftY - topY) - (botY - topY) * (leftX - topX));
  if (rightArea <= 1e-6 && leftArea <= 1e-6) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    if (
      !isFastBatchCoord(topX) ||
      !isFastBatchCoord(topY) ||
      !isFastBatchCoord(rightX) ||
      !isFastBatchCoord(rightY) ||
      !isFastBatchCoord(botX) ||
      !isFastBatchCoord(botY) ||
      !isFastBatchCoord(leftX) ||
      !isFastBatchCoord(leftY)
    ) {
      return;
    }
    if (rightArea > 1e-6 && leftArea > 1e-6) {
      if (!tryFillQuadFastBatch(g, topX, topY, rightX, rightY, botX, botY, leftX, leftY)) {
        g.fillTriangle(topX, topY, rightX, rightY, botX, botY);
        g.fillTriangle(topX, topY, botX, botY, leftX, leftY);
      }
      return;
    }
    if (rightArea > 1e-6) {
      FAST_FAN_SCRATCH_XY[0] = topX;
      FAST_FAN_SCRATCH_XY[1] = topY;
      FAST_FAN_SCRATCH_XY[2] = rightX;
      FAST_FAN_SCRATCH_XY[3] = rightY;
      FAST_FAN_SCRATCH_XY[4] = botX;
      FAST_FAN_SCRATCH_XY[5] = botY;
      if (!tryFillConvexPolyFanFastBatch(g, FAST_FAN_SCRATCH_XY, 3)) {
        g.fillTriangle(topX, topY, rightX, rightY, botX, botY);
      }
    }
    if (leftArea > 1e-6) {
      FAST_FAN_SCRATCH_XY[0] = topX;
      FAST_FAN_SCRATCH_XY[1] = topY;
      FAST_FAN_SCRATCH_XY[2] = botX;
      FAST_FAN_SCRATCH_XY[3] = botY;
      FAST_FAN_SCRATCH_XY[4] = leftX;
      FAST_FAN_SCRATCH_XY[5] = leftY;
      if (!tryFillConvexPolyFanFastBatch(g, FAST_FAN_SCRATCH_XY, 3)) {
        g.fillTriangle(topX, topY, botX, botY, leftX, leftY);
      }
    }
    return;
  }
  g.beginPath();
  g.moveTo(topX, topY);
  g.lineTo(rightX, rightY);
  g.lineTo(botX, botY);
  g.lineTo(leftX, leftY);
  g.closePath();
  g.fillPath();
}

const CHAMFER_INSET_FACTOR = 2 - Math.SQRT2;

function chamferMaxXAtY(x: number, y: number, w: number, c: number, py: number): number {
  const dy = py - y;
  return dy < c ? x + w - c + dy : x + w;
}

function traceChamferedCard(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  chamfer: number,
): void {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + w - chamfer, y);
  g.lineTo(x + w, y + chamfer);
  g.lineTo(x + w, y + h);
  g.lineTo(x + chamfer, y + h);
  g.lineTo(x, y + h - chamfer);
  g.closePath();
}

function traceChamferedPill(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  bevel: number,
): void {
  const b = clamp(bevel, 0, Math.min(w, h) * 0.4);
  g.beginPath();
  g.moveTo(x + b, y);
  g.lineTo(x + w - b, y);
  g.lineTo(x + w, y + b);
  g.lineTo(x + w, y + h - b);
  g.lineTo(x + w - b, y + h);
  g.lineTo(x + b, y + h);
  g.lineTo(x, y + h - b);
  g.lineTo(x, y + b);
  g.closePath();
}

function traceClosedTablePoly(
  g: ProceduralGraphicsLike,
  table: Float64Array,
  cx: number,
  cy: number,
  scale: number,
): void {
  const count = table.length >> 1;
  if (count < 3) {
    return;
  }
  g.beginPath();
  g.moveTo(cx + table[0]! * scale, cy + table[1]! * scale);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(cx + table[i * 2]! * scale, cy + table[i * 2 + 1]! * scale);
  }
  g.closePath();
}

function fillSingleTriangle(
  g: ProceduralGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  if (
    !g ||
    !isSafeCardCoord(x0) ||
    !isSafeCardCoord(y0) ||
    !isSafeCardCoord(x1) ||
    !isSafeCardCoord(y1) ||
    !isSafeCardCoord(x2) ||
    !isSafeCardCoord(y2)
  ) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    if (
      !isFastBatchCoord(x0) ||
      !isFastBatchCoord(y0) ||
      !isFastBatchCoord(x1) ||
      !isFastBatchCoord(y1) ||
      !isFastBatchCoord(x2) ||
      !isFastBatchCoord(y2)
    ) {
      return;
    }
    g.fillTriangle(x0, y0, x1, y1, x2, y2);
    return;
  }
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.lineTo(x2, y2);
  g.closePath();
  g.fillPath();
}

function fillConvexQuad(
  g: ProceduralGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  if (
    !g ||
    !isSafeCardCoord(x0) ||
    !isSafeCardCoord(y0) ||
    !isSafeCardCoord(x1) ||
    !isSafeCardCoord(y1) ||
    !isSafeCardCoord(x2) ||
    !isSafeCardCoord(y2) ||
    !isSafeCardCoord(x3) ||
    !isSafeCardCoord(y3)
  ) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    if (
      !isFastBatchCoord(x0) ||
      !isFastBatchCoord(y0) ||
      !isFastBatchCoord(x1) ||
      !isFastBatchCoord(y1) ||
      !isFastBatchCoord(x2) ||
      !isFastBatchCoord(y2) ||
      !isFastBatchCoord(x3) ||
      !isFastBatchCoord(y3)
    ) {
      return;
    }
    if (!tryFillQuadFastBatch(g, x0, y0, x1, y1, x2, y2, x3, y3)) {
      g.fillTriangle(x0, y0, x1, y1, x2, y2);
      g.fillTriangle(x0, y0, x2, y2, x3, y3);
    }
    return;
  }
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.lineTo(x2, y2);
  g.lineTo(x3, y3);
  g.closePath();
  g.fillPath();
}

function fillConvexTablePoly(
  g: ProceduralGraphicsLike,
  table: Float64Array,
  cx: number,
  cy: number,
  scale: number,
): void {
  if (!g || !table || !isSafeCardCoord(cx) || !isSafeCardCoord(cy) || !isSafeCardRadius(scale)) {
    return;
  }
  const count = table.length >> 1;
  if (count < 3) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    if (count * 2 <= FAST_FAN_SCRATCH_XY.length) {
      for (let i = 0; i < count; i += 1) {
        FAST_FAN_SCRATCH_XY[i * 2] = cx + table[i * 2]! * scale;
        FAST_FAN_SCRATCH_XY[i * 2 + 1] = cy + table[i * 2 + 1]! * scale;
      }
      if (!areAllFastBatchCoords(FAST_FAN_SCRATCH_XY, count)) {
        return;
      }
      if (tryFillConvexPolyFanFastBatch(g, FAST_FAN_SCRATCH_XY, count)) {
        return;
      }
      const x0 = FAST_FAN_SCRATCH_XY[0]!;
      const y0 = FAST_FAN_SCRATCH_XY[1]!;
      let px = FAST_FAN_SCRATCH_XY[2]!;
      let py = FAST_FAN_SCRATCH_XY[3]!;
      for (let i = 2; i < count; i += 1) {
        const nx = FAST_FAN_SCRATCH_XY[i * 2]!;
        const ny = FAST_FAN_SCRATCH_XY[i * 2 + 1]!;
        g.fillTriangle(x0, y0, px, py, nx, ny);
        px = nx;
        py = ny;
      }
      return;
    }
    for (let i = 0; i < count; i += 1) {
      if (
        !isFastBatchCoord(cx + table[i * 2]! * scale) ||
        !isFastBatchCoord(cy + table[i * 2 + 1]! * scale)
      ) {
        return;
      }
    }
    const x0 = cx + table[0]! * scale;
    const y0 = cy + table[1]! * scale;
    let px = cx + table[2]! * scale;
    let py = cy + table[3]! * scale;
    for (let i = 2; i < count; i += 1) {
      const nx = cx + table[i * 2]! * scale;
      const ny = cy + table[i * 2 + 1]! * scale;
      g.fillTriangle(x0, y0, px, py, nx, ny);
      px = nx;
      py = ny;
    }
    return;
  }
  traceClosedTablePoly(g, table, cx, cy, scale);
  g.fillPath();
}

function fillChamferedCard(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  chamfer: number,
): void {
  if (
    !g ||
    !isSafeCardCoord(x) ||
    !isSafeCardCoord(y) ||
    !isSafeCardDimension(w) ||
    !isSafeCardDimension(h) ||
    !Number.isFinite(chamfer)
  ) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    if (chamfer <= 0) {
      fillRectFastSafe(g, x, y, w, h);
      return;
    }
    const x1 = x + w - chamfer;
    const y1 = y;
    const x2 = x + w;
    const y2 = y + chamfer;
    const x3 = x + w;
    const y3 = y + h;
    const x4 = x + chamfer;
    const y4 = y + h;
    const x5 = x;
    const y5 = y + h - chamfer;
    FAST_FAN_SCRATCH_XY[0] = x;
    FAST_FAN_SCRATCH_XY[1] = y;
    FAST_FAN_SCRATCH_XY[2] = x1;
    FAST_FAN_SCRATCH_XY[3] = y1;
    FAST_FAN_SCRATCH_XY[4] = x2;
    FAST_FAN_SCRATCH_XY[5] = y2;
    FAST_FAN_SCRATCH_XY[6] = x3;
    FAST_FAN_SCRATCH_XY[7] = y3;
    FAST_FAN_SCRATCH_XY[8] = x4;
    FAST_FAN_SCRATCH_XY[9] = y4;
    FAST_FAN_SCRATCH_XY[10] = x5;
    FAST_FAN_SCRATCH_XY[11] = y5;
    if (!areAllFastBatchCoords(FAST_FAN_SCRATCH_XY, 6)) {
      return;
    }
    if (!tryFillConvexPolyFanFastBatch(g, FAST_FAN_SCRATCH_XY, 6)) {
      g.fillTriangle(x, y, x1, y1, x2, y2);
      g.fillTriangle(x, y, x2, y2, x3, y3);
      g.fillTriangle(x, y, x3, y3, x4, y4);
      g.fillTriangle(x, y, x4, y4, x5, y5);
    }
    return;
  }
  traceChamferedCard(g, x, y, w, h, chamfer);
  g.fillPath();
}

function fillChamferedPill(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  bevel: number,
): void {
  if (
    !g ||
    !isSafeCardCoord(x) ||
    !isSafeCardCoord(y) ||
    !isSafeCardDimension(w) ||
    !isSafeCardDimension(h) ||
    !Number.isFinite(bevel)
  ) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    const b = clamp(bevel, 0, Math.min(w, h) * 0.4);
    if (b <= 0) {
      fillRectFastSafe(g, x, y, w, h);
      return;
    }
    const x0 = x + b;
    const y0 = y;
    const x1 = x + w - b;
    const y1 = y;
    const x2 = x + w;
    const y2 = y + b;
    const x3 = x + w;
    const y3 = y + h - b;
    const x4 = x + w - b;
    const y4 = y + h;
    const x5 = x + b;
    const y5 = y + h;
    const x6 = x;
    const y6 = y + h - b;
    const x7 = x;
    const y7 = y + b;
    FAST_FAN_SCRATCH_XY[0] = x0;
    FAST_FAN_SCRATCH_XY[1] = y0;
    FAST_FAN_SCRATCH_XY[2] = x1;
    FAST_FAN_SCRATCH_XY[3] = y1;
    FAST_FAN_SCRATCH_XY[4] = x2;
    FAST_FAN_SCRATCH_XY[5] = y2;
    FAST_FAN_SCRATCH_XY[6] = x3;
    FAST_FAN_SCRATCH_XY[7] = y3;
    FAST_FAN_SCRATCH_XY[8] = x4;
    FAST_FAN_SCRATCH_XY[9] = y4;
    FAST_FAN_SCRATCH_XY[10] = x5;
    FAST_FAN_SCRATCH_XY[11] = y5;
    FAST_FAN_SCRATCH_XY[12] = x6;
    FAST_FAN_SCRATCH_XY[13] = y6;
    FAST_FAN_SCRATCH_XY[14] = x7;
    FAST_FAN_SCRATCH_XY[15] = y7;
    if (!areAllFastBatchCoords(FAST_FAN_SCRATCH_XY, 8)) {
      return;
    }
    if (!tryFillConvexPolyFanFastBatch(g, FAST_FAN_SCRATCH_XY, 8)) {
      g.fillTriangle(x0, y0, x1, y1, x2, y2);
      g.fillTriangle(x0, y0, x2, y2, x3, y3);
      g.fillTriangle(x0, y0, x3, y3, x4, y4);
      g.fillTriangle(x0, y0, x4, y4, x5, y5);
      g.fillTriangle(x0, y0, x5, y5, x6, y6);
      g.fillTriangle(x0, y0, x6, y6, x7, y7);
    }
    return;
  }
  traceChamferedPill(g, x, y, w, h, bevel);
  g.fillPath();
}

// ---------------------------------------------------------------------------
// 6-Archetype Procedural Industrial Vector Icons (docs/CARDS.md §1.1)
// ---------------------------------------------------------------------------

export function drawArchetypeVectorIcon(
  g: ProceduralGraphicsLike,
  archetype: VisualCardArchetype,
  cx: number,
  cy: number,
  size: number,
  colorHex: number,
): void {
  if (!isCallableGraphics(g) || !isSafeCardCoord(cx) || !isSafeCardCoord(cy) || !isSafeCardRadius(size)) {
    return;
  }
  const strokeW = clamp(size * 0.085, 1.4, 2.5);
  const maxExtent = size * 0.5 + strokeW;
  if (
    typeof g.fillTriangle === 'function' &&
    (!isFastBatchCoord(cx - maxExtent) ||
      !isFastBatchCoord(cx + maxExtent) ||
      !isFastBatchCoord(cy - maxExtent) ||
      !isFastBatchCoord(cy + maxExtent))
  ) {
    return;
  }
  const safeColor = Number.isFinite(colorHex) ? Math.trunc(colorHex) & 0xffffff : 0xd9cbb5;
  const resolvedArchetype = getArchetypeVisualStyle(archetype).id;
  // Keep every vertex inside [cx - size/2, cx + size/2] x [cy - size/2, cy + size/2]
  const r = size * 0.46;
  const thinW = Math.max(1.1, strokeW * 0.65);

  switch (resolvedArchetype) {
    case 'thermal': {
      // Three-stage pressure thermometer: vertical column + 3 left ticks + top redline poly-arc + bottom bulb
      // Top redline warning polygon arc & peak pointer tick
      drawArcOutlineFast(g, cx, cy - 0.34 * r, 0.56 * r, -Math.PI * 0.85, -Math.PI * 0.15, 6, strokeW, safeColor, 0.96);
      drawSegmentQuadFast(g, cx + 0.32 * r, cy - 0.66 * r, cx + 0.50 * r, cy - 0.84 * r, thinW, safeColor, 0.95);

      // Central vertical thermometer tube outline
      const tubeW = 0.34 * r;
      const tubeX = cx - tubeW * 0.5;
      const tubeTop = cy - 0.54 * r;
      const tubeH = 0.96 * r;
      CARD_POLY_SCRATCH[0] = tubeX; CARD_POLY_SCRATCH[1] = tubeTop + tubeH;
      CARD_POLY_SCRATCH[2] = tubeX; CARD_POLY_SCRATCH[3] = tubeTop + 0.08 * r;
      CARD_POLY_SCRATCH[4] = tubeX + 0.08 * r; CARD_POLY_SCRATCH[5] = tubeTop;
      CARD_POLY_SCRATCH[6] = tubeX + tubeW - 0.08 * r; CARD_POLY_SCRATCH[7] = tubeTop;
      CARD_POLY_SCRATCH[8] = tubeX + tubeW; CARD_POLY_SCRATCH[9] = tubeTop + 0.08 * r;
      CARD_POLY_SCRATCH[10] = tubeX + tubeW; CARD_POLY_SCRATCH[11] = tubeTop + tubeH;
      drawPolylineFast(g, CARD_POLY_SCRATCH, 6, strokeW, safeColor, 0.98);

      // Inner pressurized thermal column fill
      const coreW = 0.14 * r;
      fillStyledRectFastSafe(g, cx - coreW * 0.5, cy - 0.22 * r, coreW, 0.68 * r, safeColor, 0.92);

      // Left 3 graduation notches
      let segs = 0;
      for (let i = 0; i < 3; i += 1) {
        const ty = cy + ICON_THERMAL_TICK_Y[i]! * r;
        segs = pushCardSeg(segs, cx + ICON_THERMAL_TICK_X0[i]! * r, ty, cx - 0.28 * r, ty);
      }
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW, safeColor, 0.92);

      // Bottom bulb (octagonal disk + outer rim)
      const bulbCy = cy + 0.60 * r;
      const bulbR = 0.30 * r;
      g.fillStyle(safeColor, 0.95);
      fillPolyDisk(g, cx, bulbCy, bulbR, 8);
      drawRingOutlineFast(g, cx, bulbCy, bulbR, 8, thinW, safeColor, 1);
      break;
    }

    case 'pierce': {
      // Twin breached parallel steel plates + 45-degree beveled conical lance + 2 wake slipstream ticks
      let segs = 0;
      segs = pushCardSeg(segs, cx - 0.32 * r, cy - 0.72 * r, cx + 0.04 * r, cy - 0.36 * r);
      segs = pushCardSeg(segs, cx + 0.36 * r, cy - 0.04 * r, cx + 0.72 * r, cy + 0.32 * r);
      segs = pushCardSeg(segs, cx - 0.72 * r, cy - 0.32 * r, cx - 0.36 * r, cy + 0.04 * r);
      segs = pushCardSeg(segs, cx - 0.04 * r, cy + 0.36 * r, cx + 0.32 * r, cy + 0.72 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, strokeW, safeColor, 0.88);

      // Main 45-degree magnetic rail shaft
      drawSegmentQuadFast(g, cx - 0.80 * r, cy + 0.80 * r, cx + 0.56 * r, cy - 0.56 * r, strokeW * 1.1, safeColor, 1);

      // Beveled conical spearhead tip (4-vertex symmetric concave dart split along tip->notch symmetry axis)
      const tipX = cx + 0.90 * r;
      const tipY = cy - 0.90 * r;
      const leftBarbX = cx + 0.24 * r;
      const leftBarbY = cy - 0.62 * r;
      const notchX = cx + 0.46 * r;
      const notchY = cy - 0.46 * r;
      const rightBarbX = cx + 0.62 * r;
      const rightBarbY = cy - 0.24 * r;
      g.fillStyle(safeColor, 1);
      fillConvexQuad(
        g,
        tipX,
        tipY,
        leftBarbX,
        leftBarbY,
        notchX,
        notchY,
        rightBarbX,
        rightBarbY,
      );

      // Two wake slipstream ticks flanking tail
      segs = pushCardSeg(0, cx - 0.88 * r, cy + 0.54 * r, cx - 0.54 * r, cy + 0.20 * r);
      segs = pushCardSeg(segs, cx - 0.54 * r, cy + 0.88 * r, cx - 0.20 * r, cy + 0.54 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW, safeColor, 0.85);
      break;
    }

    case 'blast': {
      // Eight-way diamond shrapnel burst: central hexagonal charge + 4 long + 4 short sharp shards
      g.fillStyle(safeColor, 0.95);
      fillFlatHex(g, cx, cy, 0.30 * r);
      drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, cx, cy, 0.34 * r, thinW, safeColor, 1);

      // 4 cardinal long sharp tapered shards
      for (let i = 0; i < 4; i += 1) {
        const a = ICON_BLAST_LONG_ANGLES[i]!;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const px = -sa;
        const py = ca;
        const innerR = 0.42 * r;
        const midR = 0.60 * r;
        const outerR = 0.94 * r;
        const halfW = 0.11 * r;

        g.fillStyle(safeColor, 0.96);
        fillConvexQuad(
          g,
          cx + ca * innerR,
          cy + sa * innerR,
          cx + ca * midR + px * halfW,
          cy + sa * midR + py * halfW,
          cx + ca * outerR,
          cy + sa * outerR,
          cx + ca * midR - px * halfW,
          cy + sa * midR - py * halfW,
        );
      }

      // 4 diagonal short sharp shrapnel spikes
      let segs = 0;
      for (let i = 0; i < 4; i += 1) {
        const a = ICON_BLAST_SHORT_ANGLES[i]!;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        segs = pushCardSeg(segs, cx + ca * 0.42 * r, cy + sa * 0.42 * r, cx + ca * 0.78 * r, cy + sa * 0.78 * r);
      }
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, strokeW * 0.92, safeColor, 0.92);
      break;
    }

    case 'chain': {
      // Three-terminal zigzag conductor bridge: 3 diamond nodes + sharp Z-arcs + primary cross-spark spikes
      drawTableStrokeFast(g, ICON_CHAIN_BRIDGE_A, cx, cy, r, false, strokeW, safeColor, 0.98);
      drawTableStrokeFast(g, ICON_CHAIN_BRIDGE_B, cx, cy, r, false, strokeW, safeColor, 0.98);

      // Primary terminal cross-spark spikes (top-left node)
      const pCx = cx + ICON_CHAIN_NODES[0]! * r;
      const pCy = cy + ICON_CHAIN_NODES[1]! * r;
      let segs = pushCardSeg(0, pCx - 0.36 * r, pCy, pCx + 0.36 * r, pCy);
      segs = pushCardSeg(segs, pCx, pCy - 0.36 * r, pCx, pCy + 0.36 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW, safeColor, 0.95);

      // Three diamond terminals
      for (let i = 0; i < 3; i += 1) {
        const nx = cx + ICON_CHAIN_NODES[i * 3]! * r;
        const ny = cy + ICON_CHAIN_NODES[i * 3 + 1]! * r;
        const nr = ICON_CHAIN_NODES[i * 3 + 2]! * r;
        g.fillStyle(safeColor, i === 0 ? 1 : 0.92);
        fillDiamond(g, nx, ny, nr, nr);
      }
      break;
    }

    case 'shield': {
      // Hexagonal riveted blast shield: wide-top tapered hex outline + 2 angled internal ribs + 4 corner rivets
      g.fillStyle(safeColor, 0.22);
      fillConvexTablePoly(g, ICON_SHIELD_POLY, cx, cy, r);
      drawTableStrokeFast(g, ICON_SHIELD_POLY, cx, cy, r, true, strokeW, safeColor, 1);

      // Internal double diagonal reinforcement ribs
      let segs = pushCardSeg(0, cx - 0.46 * r, cy - 0.02 * r, cx + 0.44 * r, cy - 0.34 * r);
      segs = pushCardSeg(segs, cx - 0.36 * r, cy + 0.32 * r, cx + 0.44 * r, cy + 0.02 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW * 1.1, safeColor, 0.92);

      // Four corner rivet studs (bounded proportionally so even tiny icons stay inside size box)
      const rivetS = Math.min(0.24 * r, Math.max(1.6, 0.14 * r));
      const halfRiv = rivetS * 0.5;
      let rivStyle = false;
      for (let i = 0; i < 4; i += 1) {
        const rx = cx + ICON_SHIELD_RIVETS[i * 2]! * r;
        const ry = cy + ICON_SHIELD_RIVETS[i * 2 + 1]! * r;
        rivStyle = fillStyledRectFastSafe(g, rx - halfRiv, ry - halfRiv, rivetS, rivetS, safeColor, 0.96, rivStyle);
      }
      break;
    }

    case 'summon': {
      // Twin-anchored deployment rig: heavy trapezoidal concrete base + twin barrels/masts + bottom twin anchors
      g.fillStyle(safeColor, 0.28);
      fillConvexTablePoly(g, ICON_SUMMON_BASE, cx, cy, r);
      drawTableStrokeFast(g, ICON_SUMMON_BASE, cx, cy, r, true, strokeW, safeColor, 0.98);
      drawSegmentQuadFast(g, cx - 0.52 * r, cy + 0.40 * r, cx + 0.52 * r, cy + 0.40 * r, thinW, safeColor, 0.85);

      // Upper turret receiver block
      fillStyledRectFastSafe(g, cx - 0.34 * r, cy - 0.30 * r, 0.68 * r, 0.44 * r, safeColor, 0.92);

      // Twin barrels / beacon masts rising above receiver + transverse collar bar
      let segs = pushCardSeg(0, cx - 0.18 * r, cy - 0.30 * r, cx - 0.18 * r, cy - 0.88 * r);
      segs = pushCardSeg(segs, cx + 0.18 * r, cy - 0.30 * r, cx + 0.18 * r, cy - 0.88 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, strokeW, safeColor, 1);
      drawSegmentQuadFast(g, cx - 0.30 * r, cy - 0.64 * r, cx + 0.30 * r, cy - 0.64 * r, thinW, safeColor, 0.92);

      // Bottom twin anchor feet / spikes
      g.fillStyle(safeColor, 0.98);
      // Left anchor spike
      fillSingleTriangle(
        g,
        cx - 0.68 * r,
        cy + 0.66 * r,
        cx - 0.34 * r,
        cy + 0.66 * r,
        cx - 0.54 * r,
        cy + 0.92 * r,
      );
      // Right anchor spike
      fillSingleTriangle(
        g,
        cx + 0.34 * r,
        cy + 0.66 * r,
        cx + 0.68 * r,
        cy + 0.66 * r,
        cx + 0.54 * r,
        cy + 0.92 * r,
      );
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// Batch 4B Procedural Card-Face Emblems (#41, #48, #54, #58, #60)
// ---------------------------------------------------------------------------

export const BATCH4B_CARD_EMBLEM_IDS = /*#__PURE__*/ Object.freeze([
  'tide-volatile-ashfall',
  'tide-storm-pylon-surge',
  'survival-thermal-shield-capacitor',
  'chassis-thermal-sink-tower',
  'tide-gravity-barricade-rig',
] as const);

export type Batch4bCardEmblemId = (typeof BATCH4B_CARD_EMBLEM_IDS)[number];

export function isBatch4bCardEmblemId(cardId: string): cardId is Batch4bCardEmblemId {
  return (
    cardId === 'tide-volatile-ashfall' ||
    cardId === 'tide-storm-pylon-surge' ||
    cardId === 'survival-thermal-shield-capacitor' ||
    cardId === 'chassis-thermal-sink-tower' ||
    cardId === 'tide-gravity-barricade-rig'
  );
}

/**
 * Procedural industrial vector emblems for the 5 Batch 4B expansion cards.
 * Keeps all vertices strictly inside [cx - size/2, cx + size/2] x [cy - size/2, cy + size/2]
 * with zero per-frame allocations and zero strokePath/arc/roundedRect in WebGL fast path.
 */
export function drawBatch4bCardEmblem(
  g: ProceduralGraphicsLike,
  cardId: string,
  cx: number,
  cy: number,
  size: number,
  colorHex: number,
): boolean {
  if (
    !isCallableGraphics(g) ||
    !isBatch4bCardEmblemId(cardId) ||
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(size)
  ) {
    return false;
  }
  const strokeW = clamp(size * 0.085, 1.3, 2.5);
  const maxExtent = size * 0.5 + strokeW;
  if (
    typeof g.fillTriangle === 'function' &&
    (!isFastBatchCoord(cx - maxExtent) ||
      !isFastBatchCoord(cx + maxExtent) ||
      !isFastBatchCoord(cy - maxExtent) ||
      !isFastBatchCoord(cy + maxExtent))
  ) {
    return false;
  }
  const safeColor = Number.isFinite(colorHex) ? Math.trunc(colorHex) & 0xffffff : 0xd9cbb5;
  const r = size * 0.46;
  const thinW = Math.max(1.0, strokeW * 0.65);

  switch (cardId) {
    case 'tide-volatile-ashfall': {
      // #41 硝灰爆燃潮: pressurized volatile canister shell + top fuse crown + 4 diagonal breach sparks
      const shellCy = cy + 0.14 * r;
      const shellR = 0.56 * r;
      g.fillStyle(safeColor, 0.24);
      fillPolyDisk(g, cx, shellCy, shellR, 8);
      drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, cx, shellCy, shellR, strokeW, safeColor, 0.98);
      g.fillStyle(safeColor, 0.96);
      fillDiamond(g, cx, shellCy, 0.24 * r, 0.24 * r);

      // Fuse neck + 3-prong top detonation crown
      let segs = pushCardSeg(0, cx, shellCy - shellR, cx, cy - 0.62 * r);
      segs = pushCardSeg(segs, cx, cy - 0.62 * r, cx - 0.34 * r, cy - 0.90 * r);
      segs = pushCardSeg(segs, cx, cy - 0.62 * r, cx, cy - 0.94 * r);
      segs = pushCardSeg(segs, cx, cy - 0.62 * r, cx + 0.34 * r, cy - 0.90 * r);
      // 4 diagonal shrapnel spikes radiating from shell
      for (let i = 0; i < 4; i += 1) {
        const ux = STAKE_DIAG_UNIT[i * 2]!;
        const uy = STAKE_DIAG_UNIT[i * 2 + 1]!;
        segs = pushCardSeg(
          segs,
          cx + ux * (shellR + 0.02 * r),
          shellCy + uy * (shellR + 0.02 * r),
          cx + ux * 0.88 * r,
          shellCy + uy * 0.88 * r,
        );
      }
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW, safeColor, 0.95);
      return true;
    }

    case 'tide-storm-pylon-surge': {
      // #48 雷暴压境潮: twin-coil storm pylon mast + zigzag high-voltage highway arc + target diamond
      // Left pylon mast with 2 cross-coil bars
      let segs = pushCardSeg(0, cx - 0.54 * r, cy + 0.84 * r, cx - 0.54 * r, cy - 0.58 * r);
      segs = pushCardSeg(segs, cx - 0.78 * r, cy - 0.30 * r, cx - 0.30 * r, cy - 0.30 * r);
      segs = pushCardSeg(segs, cx - 0.72 * r, cy - 0.02 * r, cx - 0.36 * r, cy - 0.02 * r);
      segs = pushCardSeg(segs, cx - 0.76 * r, cy + 0.84 * r, cx - 0.32 * r, cy + 0.84 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW, safeColor, 0.94);

      g.fillStyle(safeColor, 0.98);
      fillPolyDisk(g, cx - 0.54 * r, cy - 0.68 * r, 0.20 * r, 6);

      // Zigzag storm bolt from pylon crown across to bottom-right impact terminal
      CARD_POLY_SCRATCH[0] = cx - 0.38 * r; CARD_POLY_SCRATCH[1] = cy - 0.64 * r;
      CARD_POLY_SCRATCH[2] = cx + 0.24 * r; CARD_POLY_SCRATCH[3] = cy - 0.78 * r;
      CARD_POLY_SCRATCH[4] = cx - 0.04 * r; CARD_POLY_SCRATCH[5] = cy - 0.14 * r;
      CARD_POLY_SCRATCH[6] = cx + 0.68 * r; CARD_POLY_SCRATCH[7] = cy - 0.10 * r;
      CARD_POLY_SCRATCH[8] = cx + 0.22 * r; CARD_POLY_SCRATCH[9] = cy + 0.32 * r;
      CARD_POLY_SCRATCH[10] = cx + 0.64 * r; CARD_POLY_SCRATCH[11] = cy + 0.66 * r;
      drawPolylineFast(g, CARD_POLY_SCRATCH, 6, strokeW, safeColor, 1);

      g.fillStyle(safeColor, 0.96);
      fillDiamond(g, cx + 0.66 * r, cy + 0.68 * r, 0.22 * r, 0.22 * r);
      return true;
    }

    case 'survival-thermal-shield-capacitor': {
      // #54 吸热稳盾槽: tapered shield frame housing a twin-plate thermal capacitor cell + vent chevron
      g.fillStyle(safeColor, 0.22);
      fillConvexTablePoly(g, ICON_SHIELD_POLY, cx, cy, r);
      drawTableStrokeFast(g, ICON_SHIELD_POLY, cx, cy, r, true, strokeW, safeColor, 1);

      // Twin horizontal capacitor plates + flanking charge leads
      let segs = pushCardSeg(0, cx - 0.36 * r, cy - 0.24 * r, cx + 0.36 * r, cy - 0.24 * r);
      segs = pushCardSeg(segs, cx - 0.36 * r, cy + 0.06 * r, cx + 0.36 * r, cy + 0.06 * r);
      segs = pushCardSeg(segs, cx, cy - 0.56 * r, cx, cy - 0.24 * r);
      segs = pushCardSeg(segs, cx, cy + 0.06 * r, cx, cy + 0.44 * r);
      // Upward thermal vent chevron below lower plate
      segs = pushCardSeg(segs, cx - 0.24 * r, cy + 0.46 * r, cx, cy + 0.24 * r);
      segs = pushCardSeg(segs, cx, cy + 0.24 * r, cx + 0.24 * r, cy + 0.46 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW * 1.05, safeColor, 0.96);
      return true;
    }

    case 'chassis-thermal-sink-tower': {
      // #58 散热导炉桩: industrial furnace-fin radiator pylon + 3 pairs of cooling fins + outer aura hex
      drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, cx, cy, 0.88 * r, thinW, safeColor, 0.48);
      fillStyledRectFastSafe(g, cx - 0.22 * r, cy - 0.62 * r, 0.44 * r, 1.24 * r, safeColor, 0.90);

      // 3 stepped radiator fin tiers + heavy pedestal
      let segs = pushCardSeg(0, cx - 0.68 * r, cy - 0.36 * r, cx + 0.68 * r, cy - 0.36 * r);
      segs = pushCardSeg(segs, cx - 0.78 * r, cy - 0.02 * r, cx + 0.78 * r, cy - 0.02 * r);
      segs = pushCardSeg(segs, cx - 0.68 * r, cy + 0.32 * r, cx + 0.68 * r, cy + 0.32 * r);
      segs = pushCardSeg(segs, cx - 0.52 * r, cy + 0.68 * r, cx + 0.52 * r, cy + 0.68 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, strokeW * 0.9, safeColor, 0.98);

      // Top exhaust crown diamond
      g.fillStyle(safeColor, 1);
      fillDiamond(g, cx, cy - 0.76 * r, 0.20 * r, 0.16 * r);
      return true;
    }

    case 'tide-gravity-barricade-rig': {
      // #60 磁阻路障桩: twin armored barricade pylons flanking a magnetic funnel channel
      // Left & right armored pylon blocks
      const pylonStyle = fillStyledRectFastSafe(g, cx - 0.82 * r, cy - 0.56 * r, 0.34 * r, 1.16 * r, safeColor, 0.92, false);
      fillStyledRectFastSafe(g, cx + 0.48 * r, cy - 0.56 * r, 0.34 * r, 1.16 * r, safeColor, 0.92, pylonStyle);

      // Twin pylon cross-bridge + inward funnel chevrons squeezing toward center axis
      let segs = pushCardSeg(0, cx - 0.50 * r, cy - 0.42 * r, cx + 0.50 * r, cy - 0.42 * r);
      segs = pushCardSeg(segs, cx - 0.50 * r, cy + 0.44 * r, cx + 0.50 * r, cy + 0.44 * r);
      // Left funnel chevron -> center
      segs = pushCardSeg(segs, cx - 0.36 * r, cy - 0.22 * r, cx - 0.12 * r, cy);
      segs = pushCardSeg(segs, cx - 0.36 * r, cy + 0.22 * r, cx - 0.12 * r, cy);
      // Right funnel chevron -> center
      segs = pushCardSeg(segs, cx + 0.36 * r, cy - 0.22 * r, cx + 0.12 * r, cy);
      segs = pushCardSeg(segs, cx + 0.36 * r, cy + 0.22 * r, cx + 0.12 * r, cy);
      // Center vertical funnel spine
      segs = pushCardSeg(segs, cx, cy - 0.78 * r, cx, cy + 0.78 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW * 1.05, safeColor, 0.96);
      return true;
    }
  }
}

// ---------------------------------------------------------------------------
// Batch 4A Procedural Card-Face Emblems (#27, #34, #40, #47, #51)
// ---------------------------------------------------------------------------

export const BATCH4A_CARD_EMBLEM_IDS = /*#__PURE__*/ Object.freeze([
  'tide-kiln-draft-bellows',
  'tide-rail-corridor-protocol',
  'ballistics-shatter-breach-charge',
  'chassis-twin-beam-filament',
  'survival-slag-plate-converter',
] as const);

export type Batch4aCardEmblemId = (typeof BATCH4A_CARD_EMBLEM_IDS)[number];

export function isBatch4aCardEmblemId(cardId: string): cardId is Batch4aCardEmblemId {
  return (
    cardId === 'tide-kiln-draft-bellows' ||
    cardId === 'tide-rail-corridor-protocol' ||
    cardId === 'ballistics-shatter-breach-charge' ||
    cardId === 'chassis-twin-beam-filament' ||
    cardId === 'survival-slag-plate-converter'
  );
}

/**
 * Procedural industrial vector emblems for the 5 Batch 4A expansion cards.
 * Keeps all vertices strictly inside [cx - size/2, cx + size/2] x [cy - size/2, cy + size/2]
 * with zero per-frame allocations and zero strokePath/arc/roundedRect in WebGL fast path.
 */
export function drawBatch4aCardEmblem(
  g: ProceduralGraphicsLike,
  cardId: string,
  cx: number,
  cy: number,
  size: number,
  colorHex: number,
): boolean {
  if (
    !isCallableGraphics(g) ||
    !isBatch4aCardEmblemId(cardId) ||
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(size)
  ) {
    return false;
  }
  const strokeW = clamp(size * 0.085, 1.3, 2.5);
  const maxExtent = size * 0.5 + strokeW;
  if (
    typeof g.fillTriangle === 'function' &&
    (!isFastBatchCoord(cx - maxExtent) ||
      !isFastBatchCoord(cx + maxExtent) ||
      !isFastBatchCoord(cy - maxExtent) ||
      !isFastBatchCoord(cy + maxExtent))
  ) {
    return false;
  }
  const safeColor = Number.isFinite(colorHex) ? Math.trunc(colorHex) & 0xffffff : 0xd9cbb5;
  const r = size * 0.46;
  const thinW = Math.max(1.0, strokeW * 0.65);

  switch (cardId) {
    case 'tide-kiln-draft-bellows': {
      // #27 灰窑鼓风潮: kiln bellows nozzle housing + twin sweeping rightward heat-wind chevrons + ember diamond
      fillStyledRectFastSafe(g, cx - 0.86 * r, cy - 0.44 * r, 0.34 * r, 0.88 * r, safeColor, 0.90);
      g.fillStyle(safeColor, 0.34);
      fillConvexQuad(
        g,
        cx - 0.52 * r, cy - 0.36 * r,
        cx - 0.14 * r, cy - 0.22 * r,
        cx - 0.14 * r, cy + 0.22 * r,
        cx - 0.52 * r, cy + 0.36 * r,
      );

      let segs = pushCardSeg(0, cx - 0.52 * r, cy - 0.36 * r, cx - 0.14 * r, cy - 0.22 * r);
      segs = pushCardSeg(segs, cx - 0.52 * r, cy + 0.36 * r, cx - 0.14 * r, cy + 0.22 * r);
      // Two sweeping wind-draft chevrons
      segs = pushCardSeg(segs, cx + 0.02 * r, cy - 0.62 * r, cx + 0.36 * r, cy);
      segs = pushCardSeg(segs, cx + 0.02 * r, cy + 0.62 * r, cx + 0.36 * r, cy);
      segs = pushCardSeg(segs, cx + 0.44 * r, cy - 0.72 * r, cx + 0.84 * r, cy);
      segs = pushCardSeg(segs, cx + 0.44 * r, cy + 0.72 * r, cx + 0.84 * r, cy);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW * 1.05, safeColor, 0.96);

      g.fillStyle(safeColor, 0.98);
      fillDiamond(g, cx + 0.08 * r, cy, 0.18 * r, 0.18 * r);
      return true;
    }

    case 'tide-rail-corridor-protocol': {
      // #34 铁轨双渠令: twin vertical steel rail tracks + 3 horizontal crossties + central mutual-guard diamond
      const railBarStyle = fillStyledRectFastSafe(g, cx - 0.68 * r, cy - 0.88 * r, 0.22 * r, 1.76 * r, safeColor, 0.94, false);
      fillStyledRectFastSafe(g, cx + 0.46 * r, cy - 0.88 * r, 0.22 * r, 1.76 * r, safeColor, 0.94, railBarStyle);

      let segs = pushCardSeg(0, cx - 0.86 * r, cy - 0.52 * r, cx + 0.86 * r, cy - 0.52 * r);
      segs = pushCardSeg(segs, cx - 0.86 * r, cy, cx + 0.86 * r, cy);
      segs = pushCardSeg(segs, cx - 0.86 * r, cy + 0.52 * r, cx + 0.86 * r, cy + 0.52 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW, safeColor, 0.88);

      g.fillStyle(safeColor, 0.98);
      fillDiamond(g, cx, cy, 0.28 * r, 0.28 * r);
      return true;
    }

    case 'ballistics-shatter-breach-charge': {
      // #40 破盾定向装药: fractured lower-left shield arc + directional outward shatter cone + 3 blast rays
      g.fillStyle(safeColor, 0.24);
      fillSingleTriangle(
        g,
        cx - 0.40 * r, cy + 0.40 * r,
        cx + 0.26 * r, cy - 0.86 * r,
        cx + 0.86 * r, cy - 0.26 * r,
      );
      // Breached shield plate arc at lower-left
      let segs = pushCardSeg(0, cx - 0.78 * r, cy + 0.06 * r, cx - 0.44 * r, cy + 0.44 * r);
      segs = pushCardSeg(segs, cx - 0.44 * r, cy + 0.44 * r, cx - 0.06 * r, cy + 0.78 * r);
      // Directional shatter cone rails + central pierce jet
      segs = pushCardSeg(segs, cx - 0.36 * r, cy + 0.36 * r, cx + 0.26 * r, cy - 0.86 * r);
      segs = pushCardSeg(segs, cx - 0.36 * r, cy + 0.36 * r, cx + 0.86 * r, cy - 0.26 * r);
      segs = pushCardSeg(segs, cx - 0.26 * r, cy + 0.26 * r, cx + 0.72 * r, cy - 0.72 * r);
      // Leading shatter arc ticks
      segs = pushCardSeg(segs, cx + 0.26 * r, cy - 0.86 * r, cx + 0.60 * r, cy - 0.60 * r);
      segs = pushCardSeg(segs, cx + 0.60 * r, cy - 0.60 * r, cx + 0.86 * r, cy - 0.26 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW * 1.05, safeColor, 0.96);

      g.fillStyle(safeColor, 0.98);
      fillDiamond(g, cx - 0.38 * r, cy + 0.38 * r, 0.20 * r, 0.20 * r);
      return true;
    }

    case 'chassis-twin-beam-filament': {
      // #47 跨发弧丝: two offset impact anchor nodes connected by taut filament wire + high-voltage crackle polyline
      const ax = cx - 0.64 * r;
      const ay = cy + 0.52 * r;
      const bx = cx + 0.64 * r;
      const by = cy - 0.52 * r;

      let segs = pushCardSeg(0, ax, ay, bx, by);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW * 0.85, safeColor, 0.55);

      CARD_POLY_SCRATCH[0] = ax; CARD_POLY_SCRATCH[1] = ay;
      CARD_POLY_SCRATCH[2] = cx - 0.34 * r; CARD_POLY_SCRATCH[3] = cy - 0.04 * r;
      CARD_POLY_SCRATCH[4] = cx - 0.02 * r; CARD_POLY_SCRATCH[5] = cy + 0.28 * r;
      CARD_POLY_SCRATCH[6] = cx + 0.16 * r; CARD_POLY_SCRATCH[7] = cy - 0.36 * r;
      CARD_POLY_SCRATCH[8] = cx + 0.38 * r; CARD_POLY_SCRATCH[9] = cy - 0.08 * r;
      CARD_POLY_SCRATCH[10] = bx; CARD_POLY_SCRATCH[11] = by;
      drawPolylineFast(g, CARD_POLY_SCRATCH, 6, strokeW * 0.95, safeColor, 0.98);

      g.fillStyle(safeColor, 0.98);
      fillDiamond(g, ax, ay, 0.24 * r, 0.24 * r);
      fillDiamond(g, bx, by, 0.24 * r, 0.24 * r);
      fillDiamond(g, cx, cy, 0.16 * r, 0.16 * r);
      return true;
    }

    case 'survival-slag-plate-converter': {
      // #51 熔壳铸盾炉: armored shield frame + twin cast slag plates + upward conversion chevron + cooling core diamond
      g.fillStyle(safeColor, 0.22);
      fillConvexTablePoly(g, ICON_SHIELD_POLY, cx, cy, r);
      drawTableStrokeFast(g, ICON_SHIELD_POLY, cx, cy, r, true, strokeW, safeColor, 1);

      // Twin cast slag armor bars
      const barStyle = fillStyledRectFastSafe(g, cx - 0.38 * r, cy - 0.30 * r, 0.76 * r, 0.18 * r, safeColor, 0.90, false);
      fillStyledRectFastSafe(g, cx - 0.32 * r, cy + 0.20 * r, 0.64 * r, 0.16 * r, safeColor, 0.90, barStyle);

      // Upward repair-to-barrier conversion chevron
      let segs = pushCardSeg(0, cx - 0.24 * r, cy + 0.10 * r, cx, cy - 0.10 * r);
      segs = pushCardSeg(segs, cx, cy - 0.10 * r, cx + 0.24 * r, cy + 0.10 * r);
      strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, thinW * 1.05, safeColor, 0.96);

      g.fillStyle(safeColor, 0.98);
      fillDiamond(g, cx, cy - 0.52 * r, 0.16 * r, 0.14 * r);
      return true;
    }
  }
}

// ---------------------------------------------------------------------------
// Upgrade Card Chrome Renderer (M2 3-Choice Card Face Architecture)
// ---------------------------------------------------------------------------

function drawCornerBracketsRare(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  c: number,
  armLen: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  if (w < 16 || h < 16 || armLen <= 2) {
    return;
  }
  const diagArm = Math.min(armLen * 0.7, Math.max(2, Math.min(w - c, h - c) * 0.35));
  drawCornerBracketsFast(g, x, y, w, h, c, 2, armLen, diagArm, 2.0, color, alpha, bounds);
}

function drawCornerIronsRelic(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  c: number,
  armLen: number,
  goldColor: number,
  inlayColor: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  if (w < 16 || h < 16 || armLen <= 2) {
    return;
  }
  const diagArm = Math.min(armLen * 0.85, Math.max(2, Math.min(w - c, h - c) * 0.35));
  // Outer thickened forged-gold L-irons across all 4 corners
  drawCornerBracketsFast(g, x, y, w, h, c, 1.5, armLen, diagArm, 2.8, goldColor, 1, bounds);

  // Secondary inner archetype-inlay L-reinforcement across all 4 corners
  const inset = 5;
  if (w > inset * 2 + 10 && h > inset * 2 + 10) {
    const innerC = Math.max(0, c - inset * CHAMFER_INSET_FACTOR);
    const maxInnerArm = Math.max(2, Math.min(w - inset * 2 - innerC, h - inset * 2 - innerC) * 0.35);
    const innerArm = Math.min(Math.max(5, armLen * 0.58), maxInnerArm);
    const innerDiagArm = Math.min(innerArm * 0.65, maxInnerArm);
    drawCornerBracketsFast(
      g,
      x + inset,
      y + inset,
      w - inset * 2,
      h - inset * 2,
      innerC,
      0,
      innerArm,
      innerDiagArm,
      1.3,
      inlayColor,
      0.92,
      bounds,
    );
  }

  // Four forged corner rivets (strictly inside chamfered card bounds)
  if (w >= 28 && h >= 28) {
    const trX = Math.min(x + w - c - 6.5, chamferMaxXAtY(x, y, w, c, y + 5.5) - 6.5);
    const blX = x + c + 4;
    let rivStyle = fillStyledRectFastSafe(g, x + 5.5, y + 5.5, 2.5, 2.5, goldColor, 0.96, false);
    if (trX >= x + 9) {
      rivStyle = fillStyledRectFastSafe(g, trX, y + 5.5, 2.5, 2.5, goldColor, 0.96, rivStyle);
    }
    rivStyle = fillStyledRectFastSafe(g, x + w - 8, y + h - 8, 2.5, 2.5, goldColor, 0.96, rivStyle);
    if (blX + 2.5 <= x + w - 9) {
      fillStyledRectFastSafe(g, blX, y + h - 8, 2.5, 2.5, goldColor, 0.96, rivStyle);
    }
  }
}

function drawRelicFurnaceWatermark(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  radius: number,
): void {
  // Subtle furnace anvil/kiln emblem strictly capped at alpha <= 0.08
  const gold = CARD_SURFACE_COLORS.relicFrameGold;
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, cx, cy, radius, 1.2, gold, RELIC_WATERMARK_ALPHA);
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, cx, cy, radius * 0.62, 1.2, gold, RELIC_WATERMARK_ALPHA);
  let segs = pushCardSeg(0, cx - radius * 0.88, cy, cx + radius * 0.88, cy);
  segs = pushCardSeg(segs, cx, cy - radius * 0.78, cx, cy + radius * 0.78);
  strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, 1.2, gold, RELIC_WATERMARK_ALPHA);
  g.fillStyle(gold, RELIC_WATERMARK_ALPHA * 0.75);
  fillDiamond(g, cx, cy, radius * 0.24, radius * 0.24);
}

export function drawUpgradeCardChrome(
  g: ProceduralGraphicsLike,
  params: UpgradeCardChromeParams,
): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(params)) {
    return;
  }
  const { x, y, w, h } = params;
  if (
    !isSafeCardCoord(x) ||
    !isSafeCardCoord(y) ||
    !isSafeCardDimension(w) ||
    !isSafeCardDimension(h)
  ) {
    return;
  }
  if (typeof g.fillTriangle === 'function' && !isFastRectEligibleWebGL(x, y, w, h)) {
    return;
  }

  CARD_CLIP_SCRATCH.minX = x;
  CARD_CLIP_SCRATCH.maxX = x + w;
  CARD_CLIP_SCRATCH.minY = y;
  CARD_CLIP_SCRATCH.maxY = y + h;

  const c = clamp(Number.isFinite(params.chamfer) ? params.chamfer : 10, 0, Math.min(w, h) * 0.35);
  const arch = getArchetypeVisualStyle(params.archetype);
  const rarity = getRarityVisualStyle(params.rarity);
  const rarityId = rarity.id;
  const effFlash = resolveEffectiveFlash(params.flashEnabled, params.flashIntensity);
  const timeSec = sanitizePhaseTimeMsToSec(params.visualTimeMs);

  // 1. Industrial chamfered card base
  const baseFill = params.isFieldTuning
    ? params.isHovered
      ? CARD_SURFACE_COLORS.fieldTuningHover
      : CARD_SURFACE_COLORS.fieldTuningBase
    : params.isHovered
      ? CARD_SURFACE_COLORS.hover
      : CARD_SURFACE_COLORS.base;

  g.fillStyle(baseFill, params.isHovered ? 0.98 : 0.96);
  fillChamferedCard(g, x, y, w, h, c);

  // 2. Elevated top header plate (#1B1F27 idle / #242C38 hover) aligned to standard (h=164 -> 35) & compact (h=144 -> 28) card layouts
  const rawHeaderH = h <= 148 ? Math.round(h * 0.195) : Math.round(h * 0.213);
  const headerH = clamp(rawHeaderH, Math.min(24, h * 0.35), Math.min(35, h * 0.45));
  const headerCut = Math.min(c, headerH);
  const headerColor = params.isHovered
    ? CARD_SURFACE_COLORS.hoverHeader
    : CARD_SURFACE_COLORS.elevated;
  if (typeof g.fillTriangle === 'function') {
    if (headerCut <= 0) {
      fillStyledRectFastSafe(g, x, y, w, headerH, headerColor, 0.92);
    } else {
      g.fillStyle(headerColor, 0.92);
      if (headerCut < headerH) {
        const vx1 = x + w - c;
        const vx2 = x + w - c + headerCut;
        const vy2 = y + headerCut;
        const vx3 = x + w;
        const vy3 = y + headerH;
        if (!tryFillPentagonFanFastBatch(g, x, y, vx1, y, vx2, vy2, vx3, vy3, x, vy3)) {
          g.fillTriangle(x, y, vx1, y, vx2, vy2);
          g.fillTriangle(x, y, vx2, vy2, vx3, vy3);
          g.fillTriangle(x, y, vx3, vy3, x, vy3);
        }
      } else {
        const vx1 = x + w - c;
        const vx2 = x + w - c + headerCut;
        const vy2 = y + headerCut;
        if (!tryFillQuadFastBatch(g, x, y, vx1, y, vx2, vy2, x, y + headerH)) {
          g.fillTriangle(x, y, vx1, y, vx2, vy2);
          g.fillTriangle(x, y, vx2, vy2, x, y + headerH);
        }
      }
    }
  } else {
    g.fillStyle(headerColor, 0.92);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + w - c, y);
    g.lineTo(x + w - c + headerCut, y + headerCut);
    if (headerCut < headerH) {
      g.lineTo(x + w, y + headerH);
    }
    g.lineTo(x, y + headerH);
    g.closePath();
    g.fillPath();
  }

  const stripeW = Math.min(8, w * 0.16);

  // Rare & Relic subtle brushed-steel horizontal hairlines in top header strip (strictly inside chamfer)
  if ((rarityId === 'rare' || rarityId === 'relic') && headerH >= 16) {
    const brushColor =
      rarityId === 'relic' ? CARD_SURFACE_COLORS.relicFrameGold : arch.borderHex;
    const lineLeft = x + stripeW + 4;
    const topLineY = y + 5;
    const botLineY = y + headerH - 4;
    const topLineRight = chamferMaxXAtY(x, y, w, c, topLineY) - 6;
    const botLineRight = chamferMaxXAtY(x, y, w, c, botLineY) - 8;
    let hairlineSegs = 0;
    if (topLineRight > lineLeft + 4) {
      hairlineSegs = pushCardSeg(hairlineSegs, lineLeft, topLineY, topLineRight, topLineY);
    }
    if (botLineRight > lineLeft + 4) {
      hairlineSegs = pushCardSeg(hairlineSegs, lineLeft, botLineY, botLineRight, botLineY);
    }
    if (hairlineSegs > 0) {
      strokeScratchSegs(g, CARD_SEG_SCRATCH, hairlineSegs, 1, brushColor, rarityId === 'relic' ? 0.14 : 0.12);
    }
  }

  // Relic lower-mid furnace-stamp watermark (alpha strictly <= 0.08, strictly inside body bounds)
  if (rarityId === 'relic') {
    const bodyH = h - headerH;
    const maxWmR = Math.min((w - stripeW - c - 8) * 0.35, bodyH * 0.42);
    const wmRadius = Math.min(clamp(Math.min(w, h) * 0.24, 12, 36), Math.max(0, maxWmR));
    if (wmRadius >= 8) {
      const wmCx = clamp(x + w * 0.56, x + stripeW + wmRadius + 4, x + w - wmRadius - 4);
      const wmCy = y + headerH + bodyH * 0.52;
      drawRelicFurnaceWatermark(g, wmCx, wmCy, wmRadius);
    }
  }

  // 3. Flush left 8px archetype accent stripe conforming to bottom-left 45-deg chamfer
  const stripeColor = params.isFieldTuning
    ? lerpColorHex(arch.borderHex, 0x4fa384, 0.4)
    : arch.borderHex;
  if (typeof g.fillTriangle === 'function') {
    if (c <= 0) {
      fillStyledRectFastSafe(g, x, y, stripeW, h, stripeColor, 1);
    } else {
      g.fillStyle(stripeColor, 1);
      if (c >= stripeW) {
        const botRightY = y + h - (c - stripeW);
        const botLeftY = y + h - c;
        if (!tryFillQuadFastBatch(g, x, y, x + stripeW, y, x + stripeW, botRightY, x, botLeftY)) {
          g.fillTriangle(x, y, x + stripeW, y, x + stripeW, botRightY);
          g.fillTriangle(x, y, x + stripeW, botRightY, x, botLeftY);
        }
      } else {
        if (
          !tryFillPentagonFanFastBatch(
            g,
            x,
            y,
            x + stripeW,
            y,
            x + stripeW,
            y + h,
            x + c,
            y + h,
            x,
            y + h - c,
          )
        ) {
          g.fillTriangle(x, y, x + stripeW, y, x + stripeW, y + h);
          g.fillTriangle(x, y, x + stripeW, y + h, x + c, y + h);
          g.fillTriangle(x, y, x + c, y + h, x, y + h - c);
        }
      }
    }
  } else {
    g.fillStyle(stripeColor, 1);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + stripeW, y);
    if (c >= stripeW) {
      g.lineTo(x + stripeW, y + h - (c - stripeW));
      g.lineTo(x, y + h - c);
    } else {
      g.lineTo(x + stripeW, y + h);
      g.lineTo(x + c, y + h);
      g.lineTo(x, y + h - c);
    }
    g.closePath();
    g.fillPath();
  }

  // 4. Rarity-tiered outer frame, inner frame, corner armor & relic top crest
  const commonFrameColor = COMMON_FRAME_HEX_BY_ARCHETYPE[arch.id];
  const baseOuterColor =
    rarity.frameHex !== null
      ? rarity.frameHex
      : rarityId === 'rare'
        ? arch.borderHex
        : commonFrameColor;
  const outerColor = params.isHovered ? CARD_SURFACE_COLORS.hoverFrameGold : baseOuterColor;
  const outerWidth = params.isHovered
    ? Math.max(2.5, rarity.borderWidth + 0.5)
    : rarity.borderWidth;

  drawChamferedCardOutlineFast(g, x, y, w, h, c, outerWidth, outerColor, params.isHovered ? 1 : 0.96, true);

  const maxCornerArm = Math.max(0, Math.min(w - c, h - c) * 0.36);
  let crestRightEdge = x;
  let drewCrest = false;

  if (rarityId === 'common') {
    // Single flat-beveled steel rivet at top-right (strictly inside chamfered card & clear of rarity pill)
    const rx = Math.min(x + w - c - 6.5, chamferMaxXAtY(x, y, w, c, y + 6) - 6.5);
    const ry = y + 6;
    if (rx >= x + stripeW + 2 && ry + 3.5 <= y + h - 2) {
      fillStyledRectFastSafe(g, rx, ry, 3.5, 3.5, commonFrameColor, 0.92);
    }
  } else if (rarityId === 'rare') {
    // Inset 3px 1.0px inner chamfered frame
    const inset = 3;
    if (w > inset * 2 + 4 && h > inset * 2 + 4) {
      const innerC = Math.max(
        0,
        Math.min(c - inset * CHAMFER_INSET_FACTOR, Math.min(w - inset * 2, h - inset * 2) * 0.35),
      );
      const innerColor = lerpColorHex(arch.borderHex, CARD_SURFACE_COLORS.base, 0.38);
      drawChamferedCardOutlineFast(g, x + inset, y + inset, w - inset * 2, h - inset * 2, innerC, 1.0, innerColor, 0.88);
    }

    // Four 45-deg machined corner brackets
    const bracketArm = Math.min(clamp(Math.min(w, h) * 0.11, 6, 18), maxCornerArm);
    drawCornerBracketsRare(
      g, x, y, w, h, c, bracketArm,
      params.isHovered ? CARD_SURFACE_COLORS.hoverFrameGold : arch.borderHex,
      0.94, CARD_CLIP_SCRATCH,
    );
  } else {
    // Relic: forged gold outer frame + inset archetype primary color inlay + 4-corner double L-irons + top crest
    const inset = 3.5;
    if (w > inset * 2 + 4 && h > inset * 2 + 4) {
      const innerC = Math.max(
        0,
        Math.min(c - inset * CHAMFER_INSET_FACTOR, Math.min(w - inset * 2, h - inset * 2) * 0.35),
      );
      drawChamferedCardOutlineFast(g, x + inset, y + inset, w - inset * 2, h - inset * 2, innerC, 1.5, arch.borderHex, 0.95);
    }

    // Subtle secondary forged-gold hairline step
    const step2 = 6;
    if (w > step2 * 2 + 6 && h > step2 * 2 + 6) {
      const step2C = Math.max(
        0,
        Math.min(c - step2 * CHAMFER_INSET_FACTOR, Math.min(w - step2 * 2, h - step2 * 2) * 0.35),
      );
      drawChamferedCardOutlineFast(g, x + step2, y + step2, w - step2 * 2, h - step2 * 2, step2C, 0.9, CARD_SURFACE_COLORS.relicFrameGold, 0.42);
    }

    // Thickened double-layer L-shaped forged corner irons + corner rivets across all 4 corners
    const ironArm = Math.min(clamp(Math.min(w, h) * 0.13, 8, 22), maxCornerArm);
    drawCornerIronsRelic(
      g, x, y, w, h, c, ironArm,
      params.isHovered ? CARD_SURFACE_COLORS.relicHighlightGold : CARD_SURFACE_COLORS.relicFrameGold,
      arch.borderHex, CARD_CLIP_SCRATCH,
    );

    // Top-center trapezoidal forged-gold furnace serial crest plate
    const crestHalfTop = Math.min(clamp(w * 0.078, 12, 36), Math.max(0, (w - c) * 0.24));
    const crestHalfBot = crestHalfTop * 0.76;
    const crestH = clamp(headerH * 0.26, Math.min(5, headerH * 0.32), 9);
    const crestCx = x + w * 0.5;
    if (
      crestHalfTop >= 8 &&
      crestH >= 4 &&
      crestCx - crestHalfTop >= x + stripeW + 2 &&
      crestCx + crestHalfTop <= x + w - c - 2
    ) {
      drewCrest = true;
      crestRightEdge = crestCx + crestHalfTop;
      g.fillStyle(rarity.badgeBgHex, 0.98);
      fillConvexQuad(
        g,
        crestCx - crestHalfTop,
        y,
        crestCx + crestHalfTop,
        y,
        crestCx + crestHalfBot,
        y + crestH,
        crestCx - crestHalfBot,
        y + crestH,
      );

      CARD_POLY_SCRATCH[0] = crestCx - crestHalfTop; CARD_POLY_SCRATCH[1] = y;
      CARD_POLY_SCRATCH[2] = crestCx - crestHalfBot; CARD_POLY_SCRATCH[3] = y + crestH;
      CARD_POLY_SCRATCH[4] = crestCx + crestHalfBot; CARD_POLY_SCRATCH[5] = y + crestH;
      CARD_POLY_SCRATCH[6] = crestCx + crestHalfTop; CARD_POLY_SCRATCH[7] = y;
      drawPolylineFast(g, CARD_POLY_SCRATCH, 4, 1.5, CARD_SURFACE_COLORS.relicFrameGold, 0.98, CARD_CLIP_SCRATCH);

      // Twin serial-plate micro-rivets
      const crestRivStyle = fillStyledRectFastSafe(g, crestCx - crestHalfBot + 3, y + crestH * 0.35, 2, 2, CARD_SURFACE_COLORS.relicFrameGold, 0.96, false);
      fillStyledRectFastSafe(g, crestCx + crestHalfBot - 5, y + crestH * 0.35, 2, 2, CARD_SURFACE_COLORS.relicFrameGold, 0.96, crestRivStyle);
    }

    // Gentle breathing sheen strictly gated by flashEnabled & flashIntensity (0% or reducedMotion => steady-state!)
    if (effFlash > 0 && w > 4 && h > 4) {
      const pulse01 =
        params.reducedMotion === true
          ? 0
          : 0.5 + 0.5 * Math.sin(timeSec * RELIC_BREATH_HZ * TWO_PI);
      const sheenAlpha = effFlash * (0.14 + 0.16 * pulse01);
      drawChamferedCardOutlineFast(g, x + 1, y + 1, w - 2, h - 2, Math.max(0, c - CHAMFER_INSET_FACTOR), 1.4, CARD_SURFACE_COLORS.relicHighlightGold, sheenAlpha);
    }
  }

  // 5. Top-left archetype icon (with elevated hexagonal metal plinth for rare & relic)
  const headerCy = y + headerH * 0.5;
  const iconSize = clamp(headerH - 12, Math.min(12, headerH * 0.7), 22);
  const plinthR = iconSize * 0.55;
  const hasPlinth = rarityId === 'rare' || rarityId === 'relic';
  const iconFootprintR = hasPlinth ? plinthR : iconSize * 0.5;
  const iconCx = x + Math.max(stripeW + iconFootprintR + 3, Math.min(28, w * 0.08));
  let iconRightEdge = x + stripeW + 4;

  if (
    iconSize >= 6 &&
    iconCx + iconFootprintR <= chamferMaxXAtY(x, y, w, c, headerCy - iconFootprintR * 0.866) - 4
  ) {
    if (hasPlinth) {
      g.fillStyle(CARD_SURFACE_COLORS.base, 0.96);
      fillFlatHex(g, iconCx, headerCy, plinthR);
      drawRingOutlineFromTableFast(
        g, UNIT_CIRCLE_6_FLAT, iconCx, headerCy, plinthR,
        rarityId === 'relic' ? 1.5 : 1.2,
        rarityId === 'relic' ? CARD_SURFACE_COLORS.relicFrameGold : arch.borderHex,
        0.94,
      );
    }
    if (
      params.cardId === undefined ||
      (!drawBatch4bCardEmblem(g, params.cardId, iconCx, headerCy, iconSize, arch.borderHex) &&
        !drawBatch4aCardEmblem(g, params.cardId, iconCx, headerCy, iconSize, arch.borderHex))
    ) {
      drawArchetypeVectorIcon(g, arch.id, iconCx, headerCy, iconSize, arch.borderHex);
    }
    iconRightEdge = iconCx + iconFootprintR;
  }

  // 6. Top-right rarity pill frame + optional synergy badge pill (non-overlapping & strictly inside chamfer)
  const pillH = clamp(headerH - 10, Math.min(12, headerH * 0.68), 20);
  const pillY = headerCy - pillH * 0.5;
  const pillRightEdge = Math.min(
    x + w - c - 13,
    x + w - 20,
    chamferMaxXAtY(x, y, w, c, pillY) - 10,
  );
  const basePillLeftLimit = Math.max(x + stripeW + 6, iconRightEdge + 6);
  const pillLeftLimit =
    drewCrest && pillY <= y + 10 ? Math.max(basePillLeftLimit, crestRightEdge + 6) : basePillLeftLimit;
  const availRarityW = pillRightEdge - pillLeftLimit;
  const rarityPillW = Math.min(clamp(w * 0.19, 44, 92), Math.max(0, availRarityW));
  const pillBorderColor = rarity.frameHex ?? arch.borderHex;

  if (rarityPillW >= 18 && pillH >= 8) {
    const rarityPillX = pillRightEdge - rarityPillW;
    g.fillStyle(rarity.badgeBgHex, 0.96);
    fillChamferedPill(g, rarityPillX, pillY, rarityPillW, pillH, 4);
    drawChamferedPillOutlineFast(g, rarityPillX, pillY, rarityPillW, pillH, 4, 1.2, pillBorderColor, 0.94);

    if (params.hasSynergy || (!params.isFieldTuning && params.hasSameArchetype === true)) {
      const synRightEdge = rarityPillX - 6;
      const availSynW = synRightEdge - pillLeftLimit;
      const synPillW = Math.min(clamp(w * 0.14, 38, 68), Math.max(0, availSynW));
      if (synPillW >= 24) {
        const synPillX = synRightEdge - synPillW;
        const linkCx = synPillX + 10;
        const linkCy = headerCy;
        if (params.hasSynergy) {
          g.fillStyle(arch.badgeBgHex, 0.96);
          fillChamferedPill(g, synPillX, pillY, synPillW, pillH, 4);
          drawChamferedPillOutlineFast(g, synPillX, pillY, synPillW, pillH, 4, 1.2, arch.borderHex, 0.96);

          // Tiny interlocking diamond link glyph on left edge of synergy pill
          g.fillStyle(arch.borderHex, 0.96);
          fillDiamond(g, linkCx - 2, linkCy, 3.0, 3.0);
          fillDiamond(g, linkCx + 2.5, linkCy, 3.0, 3.0);
        } else {
          // Subtle Tier-B same-archetype family hint pill (softer alpha + single centered diamond)
          g.fillStyle(arch.badgeBgHex, 0.72);
          fillChamferedPill(g, synPillX, pillY, synPillW, pillH, 4);
          drawChamferedPillOutlineFast(g, synPillX, pillY, synPillW, pillH, 4, 1.0, arch.borderHex, 0.68);

          g.fillStyle(arch.borderHex, 0.76);
          fillDiamond(g, linkCx, linkCy, 2.7, 2.7);
        }
      }
    }
  }

  // 7. Header horizontal divider line (strictly inside chamfered polygon)
  const dividerLeft = x + stripeW + 6;
  const dividerRight = Math.min(x + w - 12, chamferMaxXAtY(x, y, w, c, y + headerH) - 6);
  if (dividerRight > dividerLeft + 4) {
    const dividerColor = params.isHovered
      ? CARD_SURFACE_COLORS.dividerHover
      : rarityId === 'relic'
        ? CARD_SURFACE_COLORS.dividerRelic
        : CARD_SURFACE_COLORS.dividerIdle;
    drawSegmentQuadFast(g, dividerLeft, y + headerH, dividerRight, y + headerH, 1, dividerColor, 0.9);
  }
}

// ---------------------------------------------------------------------------
// Zero-Alloc WebGL Fast Stroke Helpers (0 strokePath() when fillTriangle exists)
// ---------------------------------------------------------------------------

function emitConvexQuadFast(
  g: ProceduralGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
  color: number,
  alpha: number,
  styleSet: boolean,
): boolean {
  if (
    typeof g.fillTriangle !== 'function' ||
    !Number.isFinite(alpha) ||
    alpha <= 0 ||
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(x3) ||
    !Number.isFinite(y3)
  ) {
    return styleSet;
  }
  QUAD_CLIP_BUF_A[0] = x0;
  QUAD_CLIP_BUF_A[1] = y0;
  QUAD_CLIP_BUF_A[2] = x1;
  QUAD_CLIP_BUF_A[3] = y1;
  QUAD_CLIP_BUF_A[4] = x2;
  QUAD_CLIP_BUF_A[5] = y2;
  QUAD_CLIP_BUF_A[6] = x3;
  QUAD_CLIP_BUF_A[7] = y3;

  let n = 4;
  if (
    hasClip &&
    (Math.min(x0, x1, x2, x3) < loX ||
      Math.max(x0, x1, x2, x3) > hiX ||
      Math.min(y0, y1, y2, y3) < loY ||
      Math.max(y0, y1, y2, y3) > hiY)
  ) {
    n = clipConvexPolyRect(QUAD_CLIP_BUF_A, QUAD_CLIP_BUF_B, 4, loX, hiX, loY, hiY);
    if (n < 3) {
      return styleSet;
    }
  }
  return emitTriangleFanFromBufWebGL(g, QUAD_CLIP_BUF_A, n, color, alpha, styleSet);
}

function emitSegmentQuadBatched(
  g: ProceduralGraphicsLike,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  color: number,
  alpha: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
  styleSet: boolean,
): boolean {
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return styleSet;
  }
  let sx = x1;
  let sy = y1;
  let ex = x2;
  let ey = y2;
  if (hasClip) {
    if (!clipSegmentToRect(sx, sy, ex, ey, loX, hiX, loY, hiY)) {
      return styleSet;
    }
    sx = CLIP_SEG_SCRATCH[0]!;
    sy = CLIP_SEG_SCRATCH[1]!;
    ex = CLIP_SEG_SCRATCH[2]!;
    ey = CLIP_SEG_SCRATCH[3]!;
  }
  const dx = ex - sx;
  const dy = ey - sy;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-6) {
    return styleSet;
  }
  const halfW = width * 0.5;
  const nx = (-dy / len) * halfW;
  const ny = (dx / len) * halfW;
  return emitConvexQuadFast(
    g,
    sx + nx,
    sy + ny,
    ex + nx,
    ey + ny,
    ex - nx,
    ey - ny,
    sx - nx,
    sy - ny,
    hasClip,
    loX,
    hiX,
    loY,
    hiY,
    color,
    alpha,
    styleSet,
  );
}

function drawSegmentQuadFast(
  g: ProceduralGraphicsLike,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  if (
    !isSafeCardCoord(x1) ||
    !isSafeCardCoord(y1) ||
    !isSafeCardCoord(x2) ||
    !isSafeCardCoord(y2) ||
    !isSafeCardRadius(width) ||
    !Number.isFinite(color) ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return;
  }
  if (hasInvalidProvidedBounds(bounds)) return;
  const hasClip = hasValidBounds(bounds);
  const loX = hasClip ? Math.min(bounds.minX, bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(bounds.minX, bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(bounds.minY, bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(bounds.minY, bounds.maxY) : Infinity;

  if (typeof g.fillTriangle === 'function') {
    emitSegmentQuadBatched(
      g,
      x1,
      y1,
      x2,
      y2,
      width,
      color,
      alpha,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
      false,
    );
    return;
  }

  let sx = x1;
  let sy = y1;
  let ex = x2;
  let ey = y2;
  if (hasClip) {
    if (!clipSegmentToRect(sx, sy, ex, ey, loX, hiX, loY, hiY)) {
      return;
    }
    sx = CLIP_SEG_SCRATCH[0]!;
    sy = CLIP_SEG_SCRATCH[1]!;
    ex = CLIP_SEG_SCRATCH[2]!;
    ey = CLIP_SEG_SCRATCH[3]!;
  }
  if (Math.hypot(ex - sx, ey - sy) <= 1e-6) {
    return;
  }
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(sx, sy);
  g.lineTo(ex, ey);
  g.strokePath();
}

export function drawPolylineFast(
  g: ProceduralGraphicsLike,
  coords: Float64Array,
  vertexCount: number,
  width: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  if (
    !isCallableGraphics(g) ||
    !isValidPolyCoords(coords, vertexCount, 2) ||
    !isSafeCardRadius(width) ||
    !Number.isFinite(color) ||
    !Number.isFinite(alpha) ||
    alpha <= 0 ||
    hasInvalidProvidedBounds(bounds) ||
    !areAllSafeCardCoords(coords, vertexCount)
  ) {
    return;
  }
  const hasClip = hasValidBounds(bounds);
  const loX = hasClip ? Math.min(bounds.minX, bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(bounds.minX, bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(bounds.minY, bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(bounds.minY, bounds.maxY) : Infinity;

  if (typeof g.fillTriangle === 'function') {
    const clipWithinFastBatch =
      hasClip &&
      isFastBatchCoord(loX) &&
      isFastBatchCoord(hiX) &&
      isFastBatchCoord(loY) &&
      isFastBatchCoord(hiY);
    if (!clipWithinFastBatch) {
      const halfW = width * 0.5;
      for (let i = 0; i < vertexCount; i += 1) {
        const vx = coords[i * 2]!;
        const vy = coords[i * 2 + 1]!;
        if (
          !isFastBatchCoord(hasClip ? clamp(vx - halfW, loX, hiX) : vx - halfW) ||
          !isFastBatchCoord(hasClip ? clamp(vx + halfW, loX, hiX) : vx + halfW) ||
          !isFastBatchCoord(hasClip ? clamp(vy - halfW, loY, hiY) : vy - halfW) ||
          !isFastBatchCoord(hasClip ? clamp(vy + halfW, loY, hiY) : vy + halfW)
        ) {
          return;
        }
      }
    }
    let styleSet = false;
    for (let i = 0; i + 1 < vertexCount; i += 1) {
      styleSet = emitSegmentQuadBatched(
        g,
        coords[i * 2]!,
        coords[i * 2 + 1]!,
        coords[(i + 1) * 2]!,
        coords[(i + 1) * 2 + 1]!,
        width,
        color,
        alpha,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        styleSet,
      );
    }
    return;
  }

  if (!hasClip) {
    g.lineStyle(width, color, alpha);
    g.beginPath();
    g.moveTo(coords[0]!, coords[1]!);
    for (let i = 1; i < vertexCount; i += 1) {
      g.lineTo(coords[i * 2]!, coords[i * 2 + 1]!);
    }
    g.strokePath();
    return;
  }

  let drew = false;
  for (let i = 0; i + 1 < vertexCount; i += 1) {
    if (
      clipSegmentToRect(
        coords[i * 2]!,
        coords[i * 2 + 1]!,
        coords[(i + 1) * 2]!,
        coords[(i + 1) * 2 + 1]!,
        loX,
        hiX,
        loY,
        hiY,
      )
    ) {
      const cx0 = CLIP_SEG_SCRATCH[0]!;
      const cy0 = CLIP_SEG_SCRATCH[1]!;
      const cx1 = CLIP_SEG_SCRATCH[2]!;
      const cy1 = CLIP_SEG_SCRATCH[3]!;
      if (Math.hypot(cx1 - cx0, cy1 - cy0) > 1e-6) {
        if (!drew) {
          g.lineStyle(width, color, alpha);
          g.beginPath();
          drew = true;
        }
        g.moveTo(cx0, cy0);
        g.lineTo(cx1, cy1);
      }
    }
  }
  if (drew) {
    g.strokePath();
  }
}

function computeMiterVertexRawCosH(coords: Float64Array, n: number, idx: number): number {
  if (idx <= 0 || idx >= n - 1) {
    return 1;
  }
  const vx = coords[idx * 2]!;
  const vy = coords[idx * 2 + 1]!;
  const dx0 = vx - coords[(idx - 1) * 2]!;
  const dy0 = vy - coords[(idx - 1) * 2 + 1]!;
  const l0 = Math.hypot(dx0, dy0);
  const dx1 = coords[(idx + 1) * 2]! - vx;
  const dy1 = coords[(idx + 1) * 2 + 1]! - vy;
  const l1 = Math.hypot(dx1, dy1);
  if (!Number.isFinite(l0) || !Number.isFinite(l1) || l0 <= 1e-9 || l1 <= 1e-9) {
    return 0;
  }
  const n0x = -dy0 / l0;
  const n0y = dx0 / l0;
  const n1x = -dy1 / l1;
  const n1y = dx1 / l1;
  const bLen = Math.hypot(n0x + n1x, n0y + n1y);
  return bLen < 1e-4 ? 0 : bLen * 0.5;
}

/**
 * Zero-allocation, zero-self-overlap mitered polyline ribbon for WebGL single-layer throttled contours.
 * Adjacent quads share an exact separating miter cut (L_i, R_i) bounded by both adjacent raw half-angle
 * cosines (`prevRawCosH`, `rawCosH`, `nextRawCosH`) so every emitted quad is strictly convex, finite,
 * and pairwise adjacent triangle overlap area is 0 (including acute turns and 180° folds).
 */
export function drawMiteredPolylineFast(
  g: ProceduralGraphicsLike,
  coords: Float64Array,
  vertexCount: number,
  width: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  if (
    !isCallableGraphics(g) ||
    !isValidPolyCoords(coords, vertexCount, 2) ||
    !isSafeCardRadius(width) ||
    !Number.isFinite(color) ||
    !Number.isFinite(alpha) ||
    alpha <= 0 ||
    hasInvalidProvidedBounds(bounds)
  ) {
    return;
  }
  const firstX = coords[0]!;
  const firstY = coords[1]!;
  if (!isSafeCardCoord(firstX) || !isSafeCardCoord(firstY)) {
    return;
  }
  if (typeof g.fillTriangle !== 'function') {
    if (!areAllSafeCardCoords(coords, vertexCount)) {
      return;
    }
    drawPolylineFast(g, coords, vertexCount, width, color, alpha, bounds);
    return;
  }

  // Compact consecutive duplicate points into pre-allocated module scratch (zero GC, caller `coords` immutable)
  MITER_POLY_COMPACT_SCRATCH[0] = firstX;
  MITER_POLY_COMPACT_SCRATCH[1] = firstY;
  let n = 1;
  for (let i = 1; i < vertexCount; i += 1) {
    const px = MITER_POLY_COMPACT_SCRATCH[(n - 1) * 2]!;
    const py = MITER_POLY_COMPACT_SCRATCH[(n - 1) * 2 + 1]!;
    const cx = coords[i * 2]!;
    const cy = coords[i * 2 + 1]!;
    if (!isSafeCardCoord(cx) || !isSafeCardCoord(cy)) {
      return;
    }
    const segLen = Math.hypot(cx - px, cy - py);
    if (!Number.isFinite(segLen)) {
      return;
    }
    if (segLen > 1e-3) {
      MITER_POLY_COMPACT_SCRATCH[n * 2] = cx;
      MITER_POLY_COMPACT_SCRATCH[n * 2 + 1] = cy;
      n += 1;
    }
  }
  if (n < 2) {
    return;
  }

  const hasClip = hasValidBounds(bounds);
  const loX = hasClip ? Math.min(bounds.minX, bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(bounds.minX, bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(bounds.minY, bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(bounds.minY, bounds.maxY) : Infinity;

  const hw = width * 0.5;
  const clipWithinFastBatch =
    hasClip &&
    isFastBatchCoord(loX) &&
    isFastBatchCoord(hiX) &&
    isFastBatchCoord(loY) &&
    isFastBatchCoord(hiY);
  if (!clipWithinFastBatch) {
    const miterExpand = hw * 1.75;
    for (let i = 0; i < n; i += 1) {
      const vx = MITER_POLY_COMPACT_SCRATCH[i * 2]!;
      const vy = MITER_POLY_COMPACT_SCRATCH[i * 2 + 1]!;
      if (
        !isFastBatchCoord(hasClip ? clamp(vx - miterExpand, loX, hiX) : vx - miterExpand) ||
        !isFastBatchCoord(hasClip ? clamp(vx + miterExpand, loX, hiX) : vx + miterExpand) ||
        !isFastBatchCoord(hasClip ? clamp(vy - miterExpand, loY, hiY) : vy - miterExpand) ||
        !isFastBatchCoord(hasClip ? clamp(vy + miterExpand, loY, hiY) : vy + miterExpand)
      ) {
        return;
      }
    }
  }
  let prevLX = 0;
  let prevLY = 0;
  let prevRX = 0;
  let prevRY = 0;
  let prevRawCosH = 1;
  let styleSet = false;

  for (let i = 0; i < n; i += 1) {
    const vx = MITER_POLY_COMPACT_SCRATCH[i * 2]!;
    const vy = MITER_POLY_COMPACT_SCRATCH[i * 2 + 1]!;
    const nextRawCosH = computeMiterVertexRawCosH(MITER_POLY_COMPACT_SCRATCH, n, i + 1);
    let bx: number;
    let by: number;
    let m: number;
    let curRawCosH = 1;

    if (i === 0) {
      const dx = MITER_POLY_COMPACT_SCRATCH[2]! - vx;
      const dy = MITER_POLY_COMPACT_SCRATCH[3]! - vy;
      const len = Math.hypot(dx, dy);
      bx = -dy / len;
      by = dx / len;
      m = Math.min(hw, 0.42 * len * nextRawCosH);
    } else if (i === n - 1) {
      const dx = vx - MITER_POLY_COMPACT_SCRATCH[(i - 1) * 2]!;
      const dy = vy - MITER_POLY_COMPACT_SCRATCH[(i - 1) * 2 + 1]!;
      const len = Math.hypot(dx, dy);
      bx = -dy / len;
      by = dx / len;
      m = Math.min(hw, 0.42 * len * prevRawCosH);
    } else {
      const dx0 = vx - MITER_POLY_COMPACT_SCRATCH[(i - 1) * 2]!;
      const dy0 = vy - MITER_POLY_COMPACT_SCRATCH[(i - 1) * 2 + 1]!;
      const l0 = Math.hypot(dx0, dy0);
      const dx1 = MITER_POLY_COMPACT_SCRATCH[(i + 1) * 2]! - vx;
      const dy1 = MITER_POLY_COMPACT_SCRATCH[(i + 1) * 2 + 1]! - vy;
      const l1 = Math.hypot(dx1, dy1);
      const n0x = -dy0 / l0;
      const n0y = dx0 / l0;
      const n1x = -dy1 / l1;
      const n1y = dx1 / l1;
      bx = n0x + n1x;
      by = n0y + n1y;
      const bLen = Math.hypot(bx, by);
      if (bLen < 1e-4) {
        // Near-180° hairpin fold: collapse miter width smoothly to 0 so zero bowtie or concave quad is emitted
        bx = n0x;
        by = n0y;
        curRawCosH = 0;
        m = 0;
      } else {
        bx /= bLen;
        by /= bLen;
        curRawCosH = bLen * 0.5;
        const invCosH = Math.max(0.25, curRawCosH);
        m = Math.min(
          hw / invCosH,
          hw * 1.75,
          0.42 * l0 * prevRawCosH,
          0.42 * l1 * nextRawCosH,
          0.42 * Math.min(l0, l1) * curRawCosH,
        );
      }
    }

    const curLX = vx + bx * m;
    const curLY = vy + by * m;
    const curRX = vx - bx * m;
    const curRY = vy - by * m;

    if (i > 0) {
      styleSet = emitConvexQuadFast(
        g,
        prevLX,
        prevLY,
        curLX,
        curLY,
        curRX,
        curRY,
        prevRX,
        prevRY,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        color,
        alpha,
        styleSet,
      );
    }
    prevLX = curLX;
    prevLY = curLY;
    prevRX = curRX;
    prevRY = curRY;
    prevRawCosH = curRawCosH;
  }
}

export function drawPolygonOutlineFast(
  g: ProceduralGraphicsLike,
  coords: Float64Array,
  vertexCount: number,
  width: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  if (
    !isCallableGraphics(g) ||
    !isValidPolyCoords(coords, vertexCount, 3) ||
    !isSafeCardRadius(width) ||
    !Number.isFinite(color) ||
    !Number.isFinite(alpha) ||
    alpha <= 0 ||
    hasInvalidProvidedBounds(bounds) ||
    !areAllSafeCardCoords(coords, vertexCount)
  ) {
    return;
  }
  const hasClip = hasValidBounds(bounds);
  const loX = hasClip ? Math.min(bounds.minX, bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(bounds.minX, bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(bounds.minY, bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(bounds.minY, bounds.maxY) : Infinity;

  if (typeof g.fillTriangle === 'function') {
    const clipWithinFastBatch =
      hasClip &&
      isFastBatchCoord(loX) &&
      isFastBatchCoord(hiX) &&
      isFastBatchCoord(loY) &&
      isFastBatchCoord(hiY);
    if (!clipWithinFastBatch) {
      const halfW = width * 0.5;
      for (let i = 0; i < vertexCount; i += 1) {
        const vx = coords[i * 2]!;
        const vy = coords[i * 2 + 1]!;
        if (
          !isFastBatchCoord(hasClip ? clamp(vx - halfW, loX, hiX) : vx - halfW) ||
          !isFastBatchCoord(hasClip ? clamp(vx + halfW, loX, hiX) : vx + halfW) ||
          !isFastBatchCoord(hasClip ? clamp(vy - halfW, loY, hiY) : vy - halfW) ||
          !isFastBatchCoord(hasClip ? clamp(vy + halfW, loY, hiY) : vy + halfW)
        ) {
          return;
        }
      }
    }
    let styleSet = false;
    for (let i = 0; i < vertexCount; i += 1) {
      const next = i + 1 < vertexCount ? i + 1 : 0;
      styleSet = emitSegmentQuadBatched(
        g,
        coords[i * 2]!,
        coords[i * 2 + 1]!,
        coords[next * 2]!,
        coords[next * 2 + 1]!,
        width,
        color,
        alpha,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        styleSet,
      );
    }
    return;
  }

  if (!hasClip) {
    g.lineStyle(width, color, alpha);
    g.beginPath();
    g.moveTo(coords[0]!, coords[1]!);
    for (let i = 1; i < vertexCount; i += 1) {
      g.lineTo(coords[i * 2]!, coords[i * 2 + 1]!);
    }
    g.closePath();
    g.strokePath();
    return;
  }

  let drew = false;
  for (let i = 0; i < vertexCount; i += 1) {
    const next = i + 1 < vertexCount ? i + 1 : 0;
    if (
      clipSegmentToRect(
        coords[i * 2]!,
        coords[i * 2 + 1]!,
        coords[next * 2]!,
        coords[next * 2 + 1]!,
        loX,
        hiX,
        loY,
        hiY,
      )
    ) {
      const cx0 = CLIP_SEG_SCRATCH[0]!;
      const cy0 = CLIP_SEG_SCRATCH[1]!;
      const cx1 = CLIP_SEG_SCRATCH[2]!;
      const cy1 = CLIP_SEG_SCRATCH[3]!;
      if (Math.hypot(cx1 - cx0, cy1 - cy0) > 1e-6) {
        if (!drew) {
          g.lineStyle(width, color, alpha);
          g.beginPath();
          drew = true;
        }
        g.moveTo(cx0, cy0);
        g.lineTo(cx1, cy1);
      }
    }
  }
  if (drew) {
    g.strokePath();
  }
}

function drawChamferedPillOutlineFast(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  bevel: number,
  width: number,
  color: number,
  alpha: number,
): void {
  const b = clamp(bevel, 0, Math.min(w, h) * 0.4);
  PILL_OUTLINE_SCRATCH[0] = x + b;
  PILL_OUTLINE_SCRATCH[1] = y;
  PILL_OUTLINE_SCRATCH[2] = x + w - b;
  PILL_OUTLINE_SCRATCH[3] = y;
  PILL_OUTLINE_SCRATCH[4] = x + w;
  PILL_OUTLINE_SCRATCH[5] = y + b;
  PILL_OUTLINE_SCRATCH[6] = x + w;
  PILL_OUTLINE_SCRATCH[7] = y + h - b;
  PILL_OUTLINE_SCRATCH[8] = x + w - b;
  PILL_OUTLINE_SCRATCH[9] = y + h;
  PILL_OUTLINE_SCRATCH[10] = x + b;
  PILL_OUTLINE_SCRATCH[11] = y + h;
  PILL_OUTLINE_SCRATCH[12] = x;
  PILL_OUTLINE_SCRATCH[13] = y + h - b;
  PILL_OUTLINE_SCRATCH[14] = x;
  PILL_OUTLINE_SCRATCH[15] = y + b;
  drawPolygonOutlineFast(g, PILL_OUTLINE_SCRATCH, 8, width, color, alpha);
}

function pushCardSeg(segs: number, x0: number, y0: number, x1: number, y1: number): number {
  const base = segs * 4;
  CARD_SEG_SCRATCH[base] = x0;
  CARD_SEG_SCRATCH[base + 1] = y0;
  CARD_SEG_SCRATCH[base + 2] = x1;
  CARD_SEG_SCRATCH[base + 3] = y1;
  return segs + 1;
}

function drawTableStrokeFast(
  g: ProceduralGraphicsLike,
  table: Float64Array,
  cx: number,
  cy: number,
  scale: number,
  closed: boolean,
  width: number,
  color: number,
  alpha: number,
): void {
  const count = table.length >> 1;
  if (count < (closed ? 3 : 2) || count * 2 > CARD_POLY_SCRATCH.length) {
    return;
  }
  for (let i = 0; i < count; i += 1) {
    CARD_POLY_SCRATCH[i * 2] = cx + table[i * 2]! * scale;
    CARD_POLY_SCRATCH[i * 2 + 1] = cy + table[i * 2 + 1]! * scale;
  }
  if (closed) {
    drawPolygonOutlineFast(g, CARD_POLY_SCRATCH, count, width, color, alpha);
  } else {
    drawPolylineFast(g, CARD_POLY_SCRATCH, count, width, color, alpha);
  }
}

function writeChamferedCardVerts(buf: Float64Array, x: number, y: number, w: number, h: number, c: number): void {
  buf[0] = x; buf[1] = y;
  buf[2] = x + w - c; buf[3] = y;
  buf[4] = x + w; buf[5] = y + c;
  buf[6] = x + w; buf[7] = y + h;
  buf[8] = x + c; buf[9] = y + h;
  buf[10] = x; buf[11] = y + h - c;
}

export function drawChamferedCardOutlineFast(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  chamfer: number,
  width: number,
  color: number,
  alpha: number,
  innerAligned = false,
): void {
  if (
    !isCallableGraphics(g) ||
    !isSafeCardCoord(x) ||
    !isSafeCardCoord(y) ||
    !isSafeCardDimension(w) ||
    !isSafeCardDimension(h) ||
    !isSafeCardRadius(width) ||
    !Number.isFinite(color) ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return;
  }
  const c = clamp(Number.isFinite(chamfer) ? chamfer : 0, 0, Math.min(w, h) * 0.5);
  if (typeof g.fillTriangle === 'function') {
    const outExp = innerAligned ? 0 : width * 0.5;
    const inInset = innerAligned ? width : width * 0.5;
    const ox = x - outExp, oy = y - outExp, ow = w + outExp * 2, oh = h + outExp * 2;
    if (!isFastRectEligibleWebGL(ox, oy, ow, oh)) {
      return;
    }
    const oc = c > 0 ? clamp(c + outExp * CHAMFER_INSET_FACTOR, 0, Math.min(ow, oh) * 0.5) : 0;
    const ix = x + inInset, iy = y + inInset, iw = w - inInset * 2, ih = h - inInset * 2;
    if (iw <= 1e-6 || ih <= 1e-6) {
      g.fillStyle(color, alpha);
      fillChamferedCard(g, ox, oy, ow, oh, oc);
      return;
    }
    const ic = c > 0 ? clamp(c - inInset * CHAMFER_INSET_FACTOR, 0, Math.min(iw, ih) * 0.5) : 0;
    writeChamferedCardVerts(CARD_POLY_SCRATCH, ox, oy, ow, oh, oc);
    writeChamferedCardVerts(CARD_SEG_SCRATCH, ix, iy, iw, ih, ic);
    let styleSet = false;
    for (let i = 0; i < 6; i += 1) {
      const next = i + 1 < 6 ? i + 1 : 0;
      styleSet = emitConvexQuadFast(
        g,
        CARD_POLY_SCRATCH[i * 2]!, CARD_POLY_SCRATCH[i * 2 + 1]!,
        CARD_POLY_SCRATCH[next * 2]!, CARD_POLY_SCRATCH[next * 2 + 1]!,
        CARD_SEG_SCRATCH[next * 2]!, CARD_SEG_SCRATCH[next * 2 + 1]!,
        CARD_SEG_SCRATCH[i * 2]!, CARD_SEG_SCRATCH[i * 2 + 1]!,
        false, -Infinity, Infinity, -Infinity, Infinity, color, alpha, styleSet,
      );
    }
    return;
  }
  g.lineStyle(width, color, alpha);
  traceChamferedCard(g, x, y, w, h, c);
  g.strokePath();
}

function drawCornerBracketsFast(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  c: number,
  offset: number,
  armLen: number,
  diagArm: number,
  width: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  const hw = typeof g.fillTriangle === 'function' ? width * 0.5 : 0;
  let segs = 0;
  segs = pushCardSeg(segs, x + offset, y + armLen, x + offset, y + offset - hw);
  segs = pushCardSeg(segs, Math.min(x + offset + hw, x + armLen), y + offset, x + armLen, y + offset);
  if (c > 2) {
    segs = pushCardSeg(segs, x + w - c - diagArm, y + offset, x + w - c, y + offset);
    segs = pushCardSeg(segs, x + w - c, y + offset, x + w - offset, y + c);
    segs = pushCardSeg(segs, x + w - offset, y + c, x + w - offset, y + c + diagArm);
  } else {
    segs = pushCardSeg(segs, x + w - armLen, y + offset, x + w - offset + hw, y + offset);
    segs = pushCardSeg(segs, x + w - offset, Math.min(y + offset + hw, y + armLen), x + w - offset, y + armLen);
  }
  segs = pushCardSeg(segs, x + w - armLen, y + h - offset, Math.max(x + w - offset - hw, x + w - armLen), y + h - offset);
  segs = pushCardSeg(segs, x + w - offset, y + h - offset + hw, x + w - offset, y + h - armLen);
  if (c > 2) {
    segs = pushCardSeg(segs, x + offset, y + h - c - diagArm, x + offset, y + h - c);
    segs = pushCardSeg(segs, x + offset, y + h - c, x + c, y + h - offset);
    segs = pushCardSeg(segs, x + c, y + h - offset, x + c + diagArm, y + h - offset);
  } else {
    segs = pushCardSeg(segs, x + offset, y + h - armLen, x + offset, y + h - offset + hw);
    segs = pushCardSeg(segs, Math.min(x + offset + hw, x + armLen), y + h - offset, x + armLen, y + h - offset);
  }
  strokeScratchSegs(g, CARD_SEG_SCRATCH, segs, width, color, alpha, bounds);
}

function drawRingOutlineFromTableFast(
  g: ProceduralGraphicsLike,
  table: Float64Array,
  cx: number,
  cy: number,
  r: number,
  width: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
  innerAligned = false,
  initialStyleSet = false,
): boolean {
  if (
    !g ||
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(r) ||
    !isSafeCardRadius(width) ||
    !Number.isFinite(color) ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return initialStyleSet;
  }
  if (bounds !== undefined && !hasValidBounds(bounds)) {
    return initialStyleSet;
  }
  const count = table.length >> 1;
  if (hasInvalidProvidedBounds(bounds)) return initialStyleSet;
  const hasClip = hasValidBounds(bounds);
  const loX = hasClip ? Math.min(bounds.minX, bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(bounds.minX, bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(bounds.minY, bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(bounds.minY, bounds.maxY) : Infinity;

  const rOut = innerAligned ? r : r + width * 0.5;
  const rIn = Math.max(0.25, innerAligned ? r - width : r - width * 0.5);
  if (rOut <= rIn + 1e-6) {
    return initialStyleSet;
  }

  if (typeof g.fillTriangle === 'function') {
    if (hasClip && (cx + rOut < loX || cx - rOut > hiX || cy + rOut < loY || cy - rOut > hiY)) {
      return initialStyleSet;
    }
    const clipWithinFastBatch =
      hasClip &&
      isFastBatchCoord(loX) &&
      isFastBatchCoord(hiX) &&
      isFastBatchCoord(loY) &&
      isFastBatchCoord(hiY);
    if (!clipWithinFastBatch) {
      for (let i = 0; i < count; i += 1) {
        const c0 = table[i * 2]!;
        const s0 = table[i * 2 + 1]!;
        const outX = cx + c0 * rOut;
        const outY = cy + s0 * rOut;
        const inX = cx + c0 * rIn;
        const inY = cy + s0 * rIn;
        if (
          !isFastBatchCoord(hasClip ? clamp(outX, loX, hiX) : outX) ||
          !isFastBatchCoord(hasClip ? clamp(outY, loY, hiY) : outY) ||
          !isFastBatchCoord(hasClip ? clamp(inX, loX, hiX) : inX) ||
          !isFastBatchCoord(hasClip ? clamp(inY, loY, hiY) : inY)
        ) {
          return initialStyleSet;
        }
      }
    }
    let styleSet = initialStyleSet;
    for (let i = 0; i < count; i += 1) {
      const next = i + 1 < count ? i + 1 : 0;
      const c0 = table[i * 2]!;
      const s0 = table[i * 2 + 1]!;
      const c1 = table[next * 2]!;
      const s1 = table[next * 2 + 1]!;
      styleSet = emitConvexQuadFast(
        g,
        cx + c0 * rIn,
        cy + s0 * rIn,
        cx + c0 * rOut,
        cy + s0 * rOut,
        cx + c1 * rOut,
        cy + s1 * rOut,
        cx + c1 * rIn,
        cy + s1 * rIn,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        color,
        alpha,
        styleSet,
      );
    }
    return styleSet;
  }

  const strokeR = innerAligned ? (rOut + rIn) * 0.5 : r;
  const strokeW = innerAligned ? rOut - rIn : width;
  if (!hasClip) {
    g.lineStyle(strokeW, color, alpha);
    g.beginPath();
    g.moveTo(cx + table[0]! * strokeR, cy + table[1]! * strokeR);
    for (let i = 1; i < count; i += 1) {
      g.lineTo(cx + table[i * 2]! * strokeR, cy + table[i * 2 + 1]! * strokeR);
    }
    g.closePath();
    g.strokePath();
    return false;
  }

  let drew = false;
  for (let i = 0; i < count; i += 1) {
    const next = i + 1 < count ? i + 1 : 0;
    const x0 = cx + table[i * 2]! * strokeR;
    const y0 = cy + table[i * 2 + 1]! * strokeR;
    const x1 = cx + table[next * 2]! * strokeR;
    const y1 = cy + table[next * 2 + 1]! * strokeR;
    if (clipSegmentToRect(x0, y0, x1, y1, loX, hiX, loY, hiY)) {
      const cx0 = CLIP_SEG_SCRATCH[0]!;
      const cy0 = CLIP_SEG_SCRATCH[1]!;
      const cx1 = CLIP_SEG_SCRATCH[2]!;
      const cy1 = CLIP_SEG_SCRATCH[3]!;
      if (Math.hypot(cx1 - cx0, cy1 - cy0) > 1e-6) {
        if (!drew) {
          g.lineStyle(strokeW, color, alpha);
          g.beginPath();
          drew = true;
        }
        g.moveTo(cx0, cy0);
        g.lineTo(cx1, cy1);
      }
    }
  }
  if (drew) {
    g.strokePath();
  }
  return false;
}

function drawRingOutlineFast(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  segs: number,
  width: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
  innerAligned = false,
): void {
  drawRingOutlineFromTableFast(
    g,
    selectUnitCircle(segs),
    cx,
    cy,
    r,
    width,
    color,
    alpha,
    bounds,
    innerAligned,
  );
}

function drawArcOutlineFast(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  segs: number,
  width: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
  innerAligned = false,
  initialStyleSet = false,
): boolean {
  const span = endAngle - startAngle;
  if (
    !g ||
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(r) ||
    !Number.isFinite(span) ||
    Math.abs(span) <= 1e-6 ||
    !isSafeCardRadius(width) ||
    !Number.isFinite(color) ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return initialStyleSet;
  }
  if (bounds !== undefined && !hasValidBounds(bounds)) {
    return initialStyleSet;
  }
  const count = Number.isFinite(segs) ? clamp(Math.trunc(segs), 1, 64) : 8;
  if (hasInvalidProvidedBounds(bounds)) return initialStyleSet;
  const hasClip = hasValidBounds(bounds);
  const loX = hasClip ? Math.min(bounds.minX, bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(bounds.minX, bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(bounds.minY, bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(bounds.minY, bounds.maxY) : Infinity;

  const rOut = innerAligned ? r : r + width * 0.5;
  const rIn = Math.max(0.25, innerAligned ? r - width : r - width * 0.5);
  if (rOut <= rIn + 1e-6) {
    return initialStyleSet;
  }

  if (typeof g.fillTriangle === 'function') {
    if (hasClip && (cx + rOut < loX || cx - rOut > hiX || cy + rOut < loY || cy - rOut > hiY)) {
      return initialStyleSet;
    }
    const step = span / count;
    const closeLoop = Math.abs(Math.abs(span) - TWO_PI) < 1e-9;
    const firstCos = Math.cos(startAngle);
    const firstSin = Math.sin(startAngle);
    const clipWithinFastBatch =
      hasClip &&
      isFastBatchCoord(loX) &&
      isFastBatchCoord(hiX) &&
      isFastBatchCoord(loY) &&
      isFastBatchCoord(hiY);
    if (!clipWithinFastBatch) {
      for (let i = 0; i <= count; i += 1) {
        const a = startAngle + i * step;
        const cs = closeLoop && i === count ? firstCos : Math.cos(a);
        const sn = closeLoop && i === count ? firstSin : Math.sin(a);
        const outX = cx + cs * rOut;
        const outY = cy + sn * rOut;
        const inX = cx + cs * rIn;
        const inY = cy + sn * rIn;
        if (
          !isFastBatchCoord(hasClip ? clamp(outX, loX, hiX) : outX) ||
          !isFastBatchCoord(hasClip ? clamp(outY, loY, hiY) : outY) ||
          !isFastBatchCoord(hasClip ? clamp(inX, loX, hiX) : inX) ||
          !isFastBatchCoord(hasClip ? clamp(inY, loY, hiY) : inY)
        ) {
          return initialStyleSet;
        }
      }
    }
    let prevCos = firstCos;
    let prevSin = firstSin;
    let styleSet = initialStyleSet;
    for (let i = 1; i <= count; i += 1) {
      const a = startAngle + i * step;
      const nextCos = closeLoop && i === count ? firstCos : Math.cos(a);
      const nextSin = closeLoop && i === count ? firstSin : Math.sin(a);
      styleSet = emitConvexQuadFast(
        g,
        cx + prevCos * rIn,
        cy + prevSin * rIn,
        cx + prevCos * rOut,
        cy + prevSin * rOut,
        cx + nextCos * rOut,
        cy + nextSin * rOut,
        cx + nextCos * rIn,
        cy + nextSin * rIn,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        color,
        alpha,
        styleSet,
      );
      prevCos = nextCos;
      prevSin = nextSin;
    }
    return styleSet;
  }

  const strokeR = innerAligned ? (rOut + rIn) * 0.5 : r;
  const strokeW = innerAligned ? rOut - rIn : width;
  strokeClippedPolyArc(g, cx, cy, strokeR, startAngle, endAngle, count, bounds, strokeW, color, alpha);
  return false;
}

function emitRadialRibbonFast(
  g: ProceduralGraphicsLike,
  ox: number,
  oy: number,
  rayAngle: number,
  rStart: number,
  rEnd: number,
  wNeg: number,
  wPos: number,
  minAngle: number,
  maxAngle: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
  color: number,
  alpha: number,
  styleSet: boolean,
): boolean {
  if (
    !Number.isFinite(ox) ||
    !Number.isFinite(oy) ||
    !Number.isFinite(rayAngle) ||
    !Number.isFinite(rStart) ||
    !Number.isFinite(rEnd) ||
    rStart <= 1e-6 ||
    rEnd <= rStart + 1e-6 ||
    wNeg + wPos <= 1e-6 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return styleSet;
  }
  const maxNeg = Math.max(0, Math.min(Math.PI * 0.45, rayAngle - minAngle));
  const maxPos = Math.max(0, Math.min(Math.PI * 0.45, maxAngle - rayAngle));
  const dNeg0 = wNeg > 0 ? Math.min(wNeg / rStart, maxNeg) : 0;
  const dPos0 = wPos > 0 ? Math.min(wPos / rStart, maxPos) : 0;
  const dNeg1 = wNeg > 0 ? Math.min(wNeg / rEnd, maxNeg) : 0;
  const dPos1 = wPos > 0 ? Math.min(wPos / rEnd, maxPos) : 0;
  if (dNeg0 + dPos0 <= 1e-6 || dNeg1 + dPos1 <= 1e-6) {
    return styleSet;
  }
  const aNeg0 = rayAngle - dNeg0;
  const aPos0 = rayAngle + dPos0;
  const aNeg1 = rayAngle - dNeg1;
  const aPos1 = rayAngle + dPos1;
  return emitConvexQuadFast(
    g,
    ox + Math.cos(aNeg0) * rStart,
    oy + Math.sin(aNeg0) * rStart,
    ox + Math.cos(aNeg1) * rEnd,
    oy + Math.sin(aNeg1) * rEnd,
    ox + Math.cos(aPos1) * rEnd,
    oy + Math.sin(aPos1) * rEnd,
    ox + Math.cos(aPos0) * rStart,
    oy + Math.sin(aPos0) * rStart,
    hasClip,
    loX,
    hiX,
    loY,
    hiY,
    color,
    alpha,
    styleSet,
  );
}

// ---------------------------------------------------------------------------
// Batch 1 World Deployables Renderer (#55 Shoulder Autocannon, #56 Arc Pylon)
// ---------------------------------------------------------------------------

interface MutableThermalSinkTowerOptions {
  x: number;
  y: number;
  radiusPx: number;
  auraRadiusPx: number;
  remainingRatio: number;
  pulseRatio: number | undefined;
  timeSec: number | undefined;
  flashEnabled: boolean;
  flashIntensity: number;
  reducedMotion: boolean | undefined;
}

const THERMAL_SINK_DRAW_SCRATCH: MutableThermalSinkTowerOptions = {
  x: 0,
  y: 0,
  radiusPx: 0,
  auraRadiusPx: 0,
  remainingRatio: 1,
  pulseRatio: 0,
  timeSec: 0,
  flashEnabled: false,
  flashIntensity: 0,
  reducedMotion: undefined,
};

interface MutableGravityBarricadeUnitOptions {
  x: number;
  y: number;
  radiusPx: number;
  side: -1 | 1;
  hpRatio: number;
  funnelRadiusPx: number;
  timeSec: number | undefined;
  flashEnabled: boolean;
  flashIntensity: number;
  reducedMotion: boolean | undefined;
}

const GRAVITY_BARRICADE_DRAW_SCRATCH: MutableGravityBarricadeUnitOptions = {
  x: 0,
  y: 0,
  radiusPx: 0,
  side: 1,
  hpRatio: 1,
  funnelRadiusPx: 0,
  timeSec: 0,
  flashEnabled: false,
  flashIntensity: 0,
  reducedMotion: undefined,
};

export function drawWorldDeployable(
  g: ProceduralGraphicsLike,
  dep: WorldDeployableDrawInput,
  opts: DeployableDrawOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(dep) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(dep.x) ||
    !isSafeCardCoord(dep.y) ||
    !isSafeCardRadius(dep.radius)
  ) {
    return;
  }
  const r = dep.radius;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const timeSec = sanitizePhaseTimeMsToSec(opts.visualTimeMs);
  const isWebGL = typeof g.fillTriangle === 'function';

  if (dep.kind === 'shoulder_autocannon') {
    // #55 路肩自律哨炮: Pass-0 dark backing (+1.6px outer halo on pad & protruding barrels) + concrete shoulder pad + rotating steel body + inward twin light barrels + dark-bezeled status LED
    const padHalf = r * 0.92;
    const padCut = r * 0.24;
    const borderHalfW = 0.75;
    const backExpand = borderHalfW + 1.6;
    const backHalf = padHalf + backExpand;
    const backCut = padCut + backExpand * (2 - Math.SQRT2);

    // Aim vector oriented inward onto the highway
    const aimAngle =
      dep.side < 0 ? -Math.PI * 0.34 : dep.side > 0 ? -Math.PI * 0.66 : -Math.PI * 0.5;
    const cosA = Math.cos(aimAngle);
    const sinA = Math.sin(aimAngle);
    const perpX = -sinA;
    const perpY = cosA;

    // Twin light autocannon barrel geometry (shared across Pass-0 dark backing & Pass-1 barrels)
    const sep = r * 0.24;
    const bStart = r * 0.25;
    const bEnd = r * 1.18;
    const barrelW = Math.max(2.0, r * 0.16);
    const barrelBackStart = bStart - 1.6;
    const barrelBackEnd = bEnd + 1.6;
    const barrelBackHalfW = barrelW * 0.5 + 1.6;
    const bWx = perpX * barrelBackHalfW;
    const bWy = perpY * barrelBackHalfW;
    const ledR = Math.max(2.4, r * 0.19);
    const maxExtent = Math.max(
      backHalf,
      Math.hypot(barrelBackEnd, sep + barrelBackHalfW),
      r * 0.22 + Math.max(ledR + 1.85, Math.max(3.6, r * 0.30) + 0.55),
    );
    if (
      isWebGL &&
      (!isFastBatchCoord(dep.x - maxExtent) ||
        !isFastBatchCoord(dep.x + maxExtent) ||
        !isFastBatchCoord(dep.y - maxExtent) ||
        !isFastBatchCoord(dep.y + maxExtent))
    ) {
      return;
    }

    // [R86-F7a / R89-F5 · P1] Pass-0 dark backing strictly before concrete pad, 0x758192 border & protruding twin barrels (1 shared fillStyle, WCAG >= 3.05:1 over #25282f / #4e5460 / #bc8025 / #FFFDF7)
    g.fillStyle(0x0d1015, 0.90);
    fillChamferedPill(g, dep.x - backHalf, dep.y - backHalf, backHalf * 2, backHalf * 2, backCut);
    for (let s = 0; s < 2; s += 1) {
      const sideSign = s === 0 ? 1 : -1;
      const offX = perpX * sep * sideSign;
      const offY = perpY * sep * sideSign;
      const sx = dep.x + cosA * barrelBackStart + offX;
      const sy = dep.y + sinA * barrelBackStart + offY;
      const ex = dep.x + cosA * barrelBackEnd + offX;
      const ey = dep.y + sinA * barrelBackEnd + offY;
      fillConvexQuad(g, sx + bWx, sy + bWy, ex + bWx, ey + bWy, ex - bWx, ey - bWy, sx - bWx, sy - bWy);
    }

    // Concrete shoulder bunker pad inset inside border inner edge so it never occludes Pass-0 dark backing beneath 0x758192 border
    const innerPadHalf = Math.max(1, padHalf - borderHalfW);
    const innerPadCut = Math.max(0, padCut - borderHalfW * (2 - Math.SQRT2));
    g.fillStyle(0x282d35, 0.98);
    fillChamferedPill(
      g,
      dep.x - innerPadHalf,
      dep.y - innerPadHalf,
      innerPadHalf * 2,
      innerPadHalf * 2,
      innerPadCut,
    );

    drawChamferedPillOutlineFast(
      g,
      dep.x - padHalf,
      dep.y - padHalf,
      padHalf * 2,
      padHalf * 2,
      padCut,
      1.5,
      0x758192,
      0.96,
    );

    // Corner mounting bolts
    const boltOff = padHalf * 0.64;
    let boltStyle = fillStyledRectFastSafe(g, dep.x - boltOff - 1, dep.y - boltOff - 1, 2, 2, 0x7c8796, 0.88, false);
    boltStyle = fillStyledRectFastSafe(g, dep.x + boltOff - 1, dep.y - boltOff - 1, 2, 2, 0x7c8796, 0.88, boltStyle);
    boltStyle = fillStyledRectFastSafe(g, dep.x - boltOff - 1, dep.y + boltOff - 1, 2, 2, 0x7c8796, 0.88, boltStyle);
    fillStyledRectFastSafe(g, dep.x + boltOff - 1, dep.y + boltOff - 1, 2, 2, 0x7c8796, 0.88, boltStyle);

    // Twin light autocannon barrels pointing inward toward road
    let barrelSegs = 0;
    barrelSegs = appendClippedSeg(
      BATCH2A_SEG_SCRATCH,
      barrelSegs,
      dep.x + cosA * bStart + perpX * sep,
      dep.y + sinA * bStart + perpY * sep,
      dep.x + cosA * bEnd + perpX * sep,
      dep.y + sinA * bEnd + perpY * sep,
      false,
      -Infinity,
      Infinity,
      -Infinity,
      Infinity,
    );
    barrelSegs = appendClippedSeg(
      BATCH2A_SEG_SCRATCH,
      barrelSegs,
      dep.x + cosA * bStart - perpX * sep,
      dep.y + sinA * bStart - perpY * sep,
      dep.x + cosA * bEnd - perpX * sep,
      dep.y + sinA * bEnd - perpY * sep,
      false,
      -Infinity,
      Infinity,
      -Infinity,
      Infinity,
    );
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, barrelSegs, barrelW, 0x8e99a8, 0.98);

    // Transverse barrel stabilizer collar
    const collarR = r * 0.78;
    const collarHalf = sep + r * 0.12;
    drawSegmentQuadFast(
      g,
      dep.x + cosA * collarR + perpX * collarHalf,
      dep.y + sinA * collarR + perpY * collarHalf,
      dep.x + cosA * collarR - perpX * collarHalf,
      dep.y + sinA * collarR - perpY * collarHalf,
      1.6,
      0xb8c2cf,
      0.92,
    );

    // Rotating steel-gray turret housing
    g.fillStyle(0x4a525d, 0.98);
    fillPolyDisk(g, dep.x, dep.y, r * 0.64, 8);
    drawRingOutlineFast(g, dep.x, dep.y, r * 0.64, 8, 1.5, 0x9aa5b4, 0.95);

    // Power / fire-status LED pip (copper-green ready vs amber cycling; Flash-OFF monotonic)
    const fireCycleTicks = dep.actionCooldownTicks ?? dep.relayCooldownTicks;
    const isPoweredReady = fireCycleTicks <= 0;
    const ledColor = isPoweredReady
      ? lerpColorHex(0x4fa384, 0x87d4b6, effFlash)
      : lerpColorHex(0xdb7e2e, 0xf5b16a, effFlash);
    const ledAlpha = lerp(0.84, 1.0, effFlash);
    const ledX = dep.x - cosA * r * 0.22;
    const ledY = dep.y - sinA * r * 0.22;
    // [R89-F5 · P1] Dark bezel disk (0x0d1015 @ 0.90, +1.85px radial / >= +1.6px edge halo) strictly before LED foreground (CR >= 4.5:1 over 0x4a525d)
    g.fillStyle(0x0d1015, 0.90);
    fillPolyDisk(g, ledX, ledY, ledR + 1.85, 6);
    g.fillStyle(ledColor, ledAlpha);
    fillPolyDisk(g, ledX, ledY, ledR, 6);

    if (effFlash > 0) {
      drawRingOutlineFast(g, ledX, ledY, Math.max(3.6, r * 0.30), 6, 1.1, ledColor, effFlash * 0.42);
    }

    // #55 Wing magazine charge indicator (compact discrete pips or bar strictly inside pedestal via fillRect)
    const hasAmmoInfo =
      (dep.ammoCharges !== undefined && Number.isFinite(dep.ammoCharges)) ||
      (dep.maxAmmoCharges !== undefined &&
        Number.isFinite(dep.maxAmmoCharges) &&
        dep.maxAmmoCharges > 0);
    if (hasAmmoInfo) {
      const rawMax =
        dep.maxAmmoCharges !== undefined &&
        Number.isFinite(dep.maxAmmoCharges) &&
        dep.maxAmmoCharges > 0
          ? Math.trunc(dep.maxAmmoCharges)
          : 4;
      const maxCharges = clamp(rawMax, 1, 16);
      const rawCharges =
        dep.ammoCharges !== undefined && Number.isFinite(dep.ammoCharges)
          ? Math.trunc(dep.ammoCharges)
          : 0;
      const charges = clamp(rawCharges, 0, maxCharges);
      const bgPadX = 0.6;
      const bgPadY = 0.5;
      const borderInset = 0.85;
      const chamferLimit = 2 * padHalf - padCut - borderInset;
      const trayH = Math.max(2.2, Math.min(r * 0.21, padHalf * 0.34));
      const bgH = trayH + bgPadY * 2;
      const bottomInset = Math.max(1.15, r * 0.09);
      const bgBottomDy = Math.max(bgH * 0.5, padHalf - bottomInset);
      const bgTopDy = bgBottomDy - bgH;
      const maxCornerDy = Math.max(Math.abs(bgBottomDy), Math.abs(bgTopDy));
      const maxBgHalfW = Math.min(padHalf - borderInset, chamferLimit - maxCornerDy);
      if (maxBgHalfW > bgPadX + 0.5) {
        const bgW = maxBgHalfW * 2;
        const bgX = dep.x - maxBgHalfW;
        const bgY = dep.y + bgTopDy;
        const trayW = bgW - bgPadX * 2;
        const trayX = dep.x - trayW * 0.5;
        const trayY = bgY + bgPadY;
        const litColor = lerpColorHex(0x36b89e, 0x6ee7cf, effFlash);
        const litAlpha = lerp(0.86, 1.0, effFlash);
        const emptyColor = 0x748296;

        fillStyledRectFastSafe(g, bgX, bgY, bgW, bgH, 0x141820, 0.94);

        const pipGap = 1.2;
        const pipW = (trayW - pipGap * (maxCharges - 1)) / maxCharges;
        if (maxCharges <= 6 && pipW >= 1.5) {
          for (let p = 0; p < maxCharges; p += 1) {
            const isLit = p < charges;
            fillStyledRectFastSafe(
              g,
              trayX + p * (pipW + pipGap),
              trayY,
              pipW,
              trayH,
              isLit ? litColor : emptyColor,
              isLit ? litAlpha : 0.88,
            );
          }
        } else {
          fillStyledRectFastSafe(g, trayX, trayY, trayW, trayH, emptyColor, 0.88);
          if (charges > 0) {
            fillStyledRectFastSafe(
              g,
              trayX,
              trayY,
              Math.min(trayW, Math.max(Math.min(2, trayW), trayW * (charges / maxCharges))),
              trayH,
              litColor,
              litAlpha,
            );
          }
        }
      }
    }
    return;
  }

  if (dep.kind === 'arc_pylon') {
    // #56 公路导电塔: hexagonal steel base + ceramic sulfur-gold insulator rings + top electrode + life arc + relay cooldown cue
    const hasFiniteLife =
      Number.isFinite(dep.maxTicks) &&
      dep.maxTicks > 0 &&
      Number.isFinite(dep.remainingTicks) &&
      dep.remainingTicks >= 0;
    const lifeRatio = hasFiniteLife ? clamp01(dep.remainingTicks / dep.maxTicks) : 1;
    const relayReady = dep.relayCooldownTicks <= 0;

    // 0. Pass-0 dark backing behind outer life ring, hex base rim & 3 grounding struts
    // (clears >= 3.05:1 float & 8-bit over #25282f / #4e5460 / #bc8025 / 2x Warder-ON / #FFFDF7)
    const lifeRingR = r * 1.14;
    const hexR = r * 0.88;
    const hexRimHalfW = 0.8;
    const hexBackR = hexR + (hexRimHalfW + 1.6) * HEX_APOTHEM_INV;
    const strutIn = r * 0.45;
    const strutOut = r * 0.94;
    const strutBackIn = Math.max(0, strutIn - 1.6);
    const strutBackOut = strutOut + 1.6;
    const strutBackHalfW = 0.7 + 1.6;
    const maxExtent = Math.max(
      lifeRingR + 2.1,
      hexBackR,
      Math.hypot(strutBackOut, strutBackHalfW),
    );
    if (
      isWebGL &&
      (!isFastBatchCoord(dep.x - maxExtent) ||
        !isFastBatchCoord(dep.x + maxExtent) ||
        !isFastBatchCoord(dep.y - maxExtent) ||
        !isFastBatchCoord(dep.y + maxExtent))
    ) {
      return;
    }
    const lifeBackAlpha = lerp(0.92, 0.94, effFlash);
    drawRingOutlineFast(g, dep.x, dep.y, lifeRingR, 16, 4.2, 0x0d1015, lifeBackAlpha);

    // [R89-F5 · P1] Pass-0 0x0d1015 @ 0.90 backing beneath hex base rim (>= +1.6px edge & vertex halo) and all 3 protruding grounding struts (+1.6px tip & lateral halo)
    g.fillStyle(0x0d1015, 0.90);
    fillFlatHex(g, dep.x, dep.y, hexBackR);
    for (let i = 0; i < 3; i += 1) {
      const a = -Math.PI * 0.5 + i * (TWO_PI / 3);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const px = -sa * strutBackHalfW;
      const py = ca * strutBackHalfW;
      const sx = dep.x + ca * strutBackIn;
      const sy = dep.y + sa * strutBackIn;
      const ex = dep.x + ca * strutBackOut;
      const ey = dep.y + sa * strutBackOut;
      fillConvexQuad(g, sx + px, sy + py, ex + px, ey + py, ex - px, ey - py, sx - px, sy - py);
    }

    // 1. Outer remaining-lifetime arc track (lifted 0x6a7485 @ 0.96 clears >= 3.2:1 on 0x0d1015 while keeping charged/uncharged hierarchy) + progress ring
    drawRingOutlineFast(g, dep.x, dep.y, lifeRingR, 16, 2.0, 0x6a7485, 0.96);

    if (lifeRatio > 0.01) {
      const isLowLife = lifeRatio <= 0.25;
      const lifeColor = isLowLife
        ? lerpColorHex(0xd1545c, 0xf5959b, effFlash)
        : lerpColorHex(0xb9a83a, 0xe3d474, effFlash);
      const lifeAlpha = isLowLife ? lerp(0.90, 0.98, effFlash) : lerp(0.80, 0.96, effFlash);
      drawArcOutlineFast(
        g,
        dep.x,
        dep.y,
        lifeRingR,
        -Math.PI * 0.5,
        -Math.PI * 0.5 + lifeRatio * TWO_PI,
        Math.max(4, Math.round(lifeRatio * 16)),
        2.2,
        lifeColor,
        lifeAlpha,
      );
    }

    // 2. Hexagonal steel highway base (inset inside hex rim inner edge so it never occludes Pass-0 dark backing beneath 0x7a8697 rim) + 3 grounding struts
    const innerHexR = Math.max(1, hexR - hexRimHalfW);
    g.fillStyle(0x252b34, 0.96);
    fillFlatHex(g, dep.x, dep.y, innerHexR);
    drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, dep.x, dep.y, hexR, 1.6, 0x7a8697, 0.95);

    let strutSegs = 0;
    for (let i = 0; i < 3; i += 1) {
      const a = -Math.PI * 0.5 + i * (TWO_PI / 3);
      strutSegs = appendClippedSeg(
        BATCH2A_SEG_SCRATCH,
        strutSegs,
        dep.x + Math.cos(a) * strutIn,
        dep.y + Math.sin(a) * strutIn,
        dep.x + Math.cos(a) * strutOut,
        dep.y + Math.sin(a) * strutOut,
        false,
        -Infinity,
        Infinity,
        -Infinity,
        Infinity,
      );
    }
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, strutSegs, 1.4, 0x8691a0, 0.86);

    // 3. Stepped sulfur-gold high-voltage ceramic insulator rings
    const insulatorColor = lerpColorHex(0xb29e38, 0xe0d05c, effFlash);
    drawRingOutlineFast(g, dep.x, dep.y, r * 0.58, 8, 1.8, insulatorColor, lerp(0.82, 0.96, effFlash));
    drawRingOutlineFast(g, dep.x, dep.y, r * 0.36, 8, 1.5, insulatorColor, lerp(0.86, 0.99, effFlash));

    // 4. Relay cooldown indicator ring (when relay is recharging)
    if (!relayReady) {
      drawRingOutlineFast(g, dep.x, dep.y, r * 0.74, 8, 1.4, 0x569bc2, lerp(0.78, 0.94, effFlash));
    }

    // 5. Central top pin electrode spire & crown (recharging muted bronze-steel >= 3.50:1 over 0x252b34 base, distinct from ready sulfur-gold & Flash-monotonic)
    const electrodeColor = relayReady
      ? lerpColorHex(0xc8b842, 0xf5ee9e, effFlash)
      : lerpColorHex(0x968f60, 0xbcb376, effFlash);
    const electrodeAlpha = lerp(0.84, 1.0, effFlash);

    drawSegmentQuadFast(
      g,
      dep.x,
      dep.y - r * 0.44,
      dep.x,
      dep.y + r * 0.16,
      1.8,
      electrodeColor,
      electrodeAlpha,
    );

    g.fillStyle(electrodeColor, electrodeAlpha);
    fillPolyDisk(g, dep.x, dep.y - r * 0.14, r * 0.22, 6);

    // Subtle high-voltage pulse ring strictly gated by Flash-ON and relay readiness (< 2.0 Hz; [R89-F6] frozen at steady baseline when reducedMotion)
    if (relayReady && effFlash > 0) {
      const pulse01 = opts.reducedMotion === true ? 0 : 0.5 + 0.5 * Math.sin(timeSec * PYLON_PULSE_HZ * TWO_PI);
      const auraR = r * (0.76 + 0.18 * pulse01);
      drawRingOutlineFast(
        g,
        dep.x,
        dep.y,
        auraR,
        12,
        1.2,
        lerpColorHex(0xb9a83a, 0xf5ee9e, effFlash),
        effFlash * (0.22 + 0.24 * pulse01),
      );
    }
    return;
  }

  if (dep.kind === 'thermal_sink_tower') {
    const auraR =
      dep.auraRadiusPx !== undefined && Number.isFinite(dep.auraRadiusPx) && dep.auraRadiusPx > 0
        ? dep.auraRadiusPx
        : 95 * 0.75;
    const hasLife =
      Number.isFinite(dep.maxTicks) &&
      dep.maxTicks > 0 &&
      Number.isFinite(dep.remainingTicks) &&
      dep.remainingTicks >= 0;
    const lifeRatio = hasLife ? clamp01(dep.remainingTicks / dep.maxTicks) : 1;
    const pulseRatio =
      dep.actionCooldownTicks !== undefined && Number.isFinite(dep.actionCooldownTicks)
        ? clamp01(1 - dep.actionCooldownTicks / 15)
        : 0;
    THERMAL_SINK_DRAW_SCRATCH.x = dep.x;
    THERMAL_SINK_DRAW_SCRATCH.y = dep.y;
    THERMAL_SINK_DRAW_SCRATCH.radiusPx = r;
    THERMAL_SINK_DRAW_SCRATCH.auraRadiusPx = auraR;
    THERMAL_SINK_DRAW_SCRATCH.remainingRatio = lifeRatio;
    THERMAL_SINK_DRAW_SCRATCH.pulseRatio = pulseRatio;
    THERMAL_SINK_DRAW_SCRATCH.timeSec = timeSec;
    THERMAL_SINK_DRAW_SCRATCH.flashEnabled = opts.flashEnabled;
    THERMAL_SINK_DRAW_SCRATCH.flashIntensity = opts.flashIntensity;
    THERMAL_SINK_DRAW_SCRATCH.reducedMotion = opts.reducedMotion;
    drawThermalSinkTower(g, THERMAL_SINK_DRAW_SCRATCH);
    return;
  }

  if (dep.kind === 'gravity_barricade') {
    const maxHp = dep.maxHp !== undefined && Number.isFinite(dep.maxHp) && dep.maxHp > 0 ? dep.maxHp : 95;
    const hp = dep.hp !== undefined && Number.isFinite(dep.hp) ? dep.hp : maxHp;
    const funnelR =
      dep.auraRadiusPx !== undefined && Number.isFinite(dep.auraRadiusPx) && dep.auraRadiusPx > 0
        ? dep.auraRadiusPx
        : 150 * 0.75;
    GRAVITY_BARRICADE_DRAW_SCRATCH.x = dep.x;
    GRAVITY_BARRICADE_DRAW_SCRATCH.y = dep.y;
    GRAVITY_BARRICADE_DRAW_SCRATCH.radiusPx = r;
    GRAVITY_BARRICADE_DRAW_SCRATCH.side = dep.side < 0 ? -1 : 1;
    GRAVITY_BARRICADE_DRAW_SCRATCH.hpRatio = clamp01(hp / maxHp);
    GRAVITY_BARRICADE_DRAW_SCRATCH.funnelRadiusPx = funnelR;
    GRAVITY_BARRICADE_DRAW_SCRATCH.timeSec = timeSec;
    GRAVITY_BARRICADE_DRAW_SCRATCH.flashEnabled = opts.flashEnabled;
    GRAVITY_BARRICADE_DRAW_SCRATCH.flashIntensity = opts.flashIntensity;
    GRAVITY_BARRICADE_DRAW_SCRATCH.reducedMotion = opts.reducedMotion;
    drawGravityBarricadeUnit(g, GRAVITY_BARRICADE_DRAW_SCRATCH);
    return;
  }

  // Graceful fallback for other / future deployable kinds
  const fallbackMaxExtent = r * 0.78 + 0.8;
  if (
    isWebGL &&
    (!isFastBatchCoord(dep.x - fallbackMaxExtent) ||
      !isFastBatchCoord(dep.x + fallbackMaxExtent) ||
      !isFastBatchCoord(dep.y - fallbackMaxExtent) ||
      !isFastBatchCoord(dep.y + fallbackMaxExtent))
  ) {
    return;
  }
  const fallbackColor = lerpColorHex(0x967db8, 0xc6b1e3, effFlash);
  const fallbackAlpha = lerp(0.84, 0.96, effFlash);
  g.fillStyle(0x2a303a, 0.94);
  fillFlatHex(g, dep.x, dep.y, r * 0.78);
  drawRingOutlineFromTableFast(
    g,
    UNIT_CIRCLE_6_FLAT,
    dep.x,
    dep.y,
    r * 0.78,
    1.6,
    fallbackColor,
    fallbackAlpha,
  );
  g.fillStyle(fallbackColor, fallbackAlpha);
  fillDiamond(g, dep.x, dep.y, r * 0.24, r * 0.24);
}

// ---------------------------------------------------------------------------
// Batch 1 High-Voltage Arc Chain Bolt (#42 Arc Conductor & #56 Arc Pylon)
// ---------------------------------------------------------------------------

export function drawArcChainBolt(
  g: ProceduralGraphicsLike,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  opts: ArcChainBoltOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(fromX) ||
    !isSafeCardCoord(fromY) ||
    !isSafeCardCoord(toX) ||
    !isSafeCardCoord(toY) ||
    !Number.isFinite(opts.alpha) ||
    opts.alpha <= 0
  ) {
    return;
  }
  if (opts.clipBounds !== undefined && !hasValidBounds(opts.clipBounds)) {
    return;
  }

  const hasExplicitScale = opts.alphaScale !== undefined && !Number.isNaN(opts.alphaScale);
  const explicitScale = hasExplicitScale ? clamp01(opts.alphaScale!) : 1;
  if (hasExplicitScale && explicitScale <= 0.001) {
    return;
  }
  const baseAlpha = clamp01(opts.alpha) * explicitScale;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;

  if (hasInvalidProvidedBounds(opts.clipBounds)) return;
  const hasClip = hasValidBounds(opts.clipBounds);
  const loX = hasClip ? Math.min(opts.clipBounds.minX, opts.clipBounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.clipBounds.minX, opts.clipBounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.clipBounds.minY, opts.clipBounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.clipBounds.minY, opts.clipBounds.maxY) : Infinity;

  let sx = fromX;
  let sy = fromY;
  let ex = toX;
  let ey = toY;

  if (hasClip) {
    if (!clipSegmentToRect(sx, sy, ex, ey, loX, hiX, loY, hiY)) {
      return;
    }
    sx = CLIP_SEG_SCRATCH[0]!;
    sy = CLIP_SEG_SCRATCH[1]!;
    ex = CLIP_SEG_SCRATCH[2]!;
    ey = CLIP_SEG_SCRATCH[3]!;
  }

  const isStormPylon = opts.stormPylon === true;
  const outerOffColor = isStormPylon ? 0x9368d8 : opts.viaPylon ? 0x569bc2 : 0xa89634;
  // Monotonic Flash-OFF -> Flash-ON colors (strictly componentwise increasing; no high-white spike at 0%)
  const outerColor = isStormPylon
    ? lerpColorHex(0x9368d8, 0xc7a2ff, effFlash)
    : opts.viaPylon
      ? lerpColorHex(0x569bc2, 0x8cd2f2, effFlash)
      : lerpColorHex(0xa89634, 0xe3d474, effFlash);
  const coreColor = isStormPylon
    ? lerpColorHex(0x3ec8e8, 0xa8f6ff, effFlash)
    : opts.viaPylon
      ? lerpColorHex(0xc4b54a, 0xfbf4be, effFlash)
      : lerpColorHex(0xb9a83a, 0xf7eda0, effFlash);

  const detailScale = resolveSecondaryDetailScale(opts.secondaryDetailScale);
  const outerAlpha =
    baseAlpha *
    (isStormPylon
      ? lerp(0.50, 0.76, effFlash)
      : opts.viaPylon
        ? lerp(0.46, 0.72, effFlash)
        : lerp(0.42, 0.68, effFlash));
  const coreAlpha =
    baseAlpha *
    (isStormPylon
      ? lerp(0.84, 0.99, effFlash)
      : opts.viaPylon
        ? lerp(0.80, 0.98, effFlash)
        : lerp(0.78, 0.98, effFlash));
  const baseOuterW = isStormPylon
    ? lerp(5.0, 6.6, effFlash)
    : opts.viaPylon
      ? lerp(4.6, 6.2, effFlash)
      : lerp(3.8, 5.2, effFlash);
  const outerW = resolveTransientFxStrokeWidth(
    detailScale >= 1 ? baseOuterW : baseOuterW * (0.78 + 0.22 * detailScale),
    opts.strokeWidthScale,
  );
  const coreW = resolveTransientFxStrokeWidth(
    isStormPylon
      ? lerp(2.2, 2.9, effFlash)
      : opts.viaPylon
        ? lerp(2.0, 2.6, effFlash)
        : lerp(1.6, 2.2, effFlash),
    opts.strokeWidthScale,
  );
  const backGate = hasExplicitScale
    ? (explicitScale >= 0.99 ? 1 : 0)
    : clamp01((baseAlpha - 0.15) / 0.09);
  const isBright = backGate > 0;
  const backAlpha = baseAlpha * lerp(0.75, 0.76, effFlash) * backGate;

  const dx = ex - sx;
  const dy = ey - sy;
  const dist = Math.hypot(dx, dy);
  if (!Number.isFinite(dist)) {
    return;
  }

  if (!isBright) {
    // [R84-F1 · P1] Throttled single-layer Flash-OFF locked polyline: zero 0x0d1015 dark backing,
    // zero core filament / endpoint diamond overlap, zero miter bend overlap;
    // capped so 1x |ΔL| < 0.045 & 2x |ΔL| < 0.085 across all 57 surfaces + #FFFDF7 (float & 8-bit).
    const throtCap = lerp(0.038, 0.042, effFlash);
    const throttledAlpha = hasExplicitScale
      ? clamp01(opts.alpha) * Math.min(throtCap, explicitScale * lerp(0.165, 0.180, effFlash))
      : Math.min(throtCap, baseAlpha * lerp(0.30, 0.33, effFlash));
    if (throttledAlpha <= 0) {
      return;
    }
    if (dist < 1e-3) {
      const nodeR = isStormPylon || opts.viaPylon ? 3.5 : 2.6;
      fillClippedCenteredDiamond(g, sx, sy, nodeR, hasClip, loX, hiX, loY, hiY, outerOffColor, throttledAlpha, false);
      return;
    }
    const segCount = clamp(Math.round(dist / 26), 3, ARC_BOLT_MAX_SEGS);
    const nx = -dy / dist;
    const ny = dx / dist;
    const maxAmp = Math.min(18, dist * 0.14) * (isStormPylon ? 1.16 : opts.viaPylon ? 1.12 : 1.0);
    ARC_BOLT_SCRATCH_XY[0] = sx;
    ARC_BOLT_SCRATCH_XY[1] = sy;
    for (let i = 1; i < segCount; i += 1) {
      const t = i / segCount;
      const envelope = Math.sin(t * Math.PI);
      const rawRand = deterministicSignedUnit(safeSeed, i * 17 + (isStormPylon ? 149 : opts.viaPylon ? 101 : 37));
      const altSign = (i & 1) === 0 ? 1 : -1;
      const lateral = (rawRand * 0.65 + altSign * (0.35 + Math.abs(rawRand) * 0.25)) * maxAmp * envelope;
      let vx = sx + dx * t + nx * lateral;
      let vy = sy + dy * t + ny * lateral;
      if (hasClip) {
        vx = clamp(vx, loX, hiX);
        vy = clamp(vy, loY, hiY);
      }
      ARC_BOLT_SCRATCH_XY[i * 2] = vx;
      ARC_BOLT_SCRATCH_XY[i * 2 + 1] = vy;
    }
    ARC_BOLT_SCRATCH_XY[segCount * 2] = ex;
    ARC_BOLT_SCRATCH_XY[segCount * 2 + 1] = ey;
    const throtW = Math.min(dist * 0.45, isStormPylon || opts.viaPylon ? lerp(2.6, 3.2, effFlash) : lerp(2.2, 2.8, effFlash));
    drawMiteredPolylineFast(g, ARC_BOLT_SCRATCH_XY, segCount + 1, throtW, outerOffColor, throttledAlpha, opts.clipBounds);
    return;
  }

  if (dist < 1e-3) {
    // Degenerate zero-length discharge: render clipped spark diamond at point
    const nodeR = isStormPylon || opts.viaPylon ? 3.5 : 2.6;
    if (isBright) {
      const backNodeR = nodeR + 1.0;
      fillClippedCenteredDiamond(g, sx, sy, backNodeR, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, false);
    }
    fillClippedCenteredDiamond(g, sx, sy, nodeR, hasClip, loX, hiX, loY, hiY, coreColor, coreAlpha, false);
    return;
  }

  const segCount = clamp(Math.round(dist / 26), 3, ARC_BOLT_MAX_SEGS);
  const nx = -dy / dist;
  const ny = dx / dist;
  const maxAmp = Math.min(18, Math.max(4, dist * 0.14)) * (isStormPylon ? 1.16 : opts.viaPylon ? 1.12 : 1.0);

  // Fill preallocated scratch buffer with deterministic zigzag polyline vertices
  ARC_BOLT_SCRATCH_XY[0] = sx;
  ARC_BOLT_SCRATCH_XY[1] = sy;
  for (let i = 1; i < segCount; i += 1) {
    const t = i / segCount;
    const envelope = Math.sin(t * Math.PI);
    const rawRand = deterministicSignedUnit(safeSeed, i * 17 + (isStormPylon ? 149 : opts.viaPylon ? 101 : 37));
    // Bias alternating zigzag sign for crisp high-voltage silhouette while keeping full seed variety
    const altSign = (i & 1) === 0 ? 1 : -1;
    const lateral = (rawRand * 0.65 + altSign * (0.35 + Math.abs(rawRand) * 0.25)) * maxAmp * envelope;
    let vx = sx + dx * t + nx * lateral;
    let vy = sy + dy * t + ny * lateral;
    if (hasClip) {
      vx = clamp(vx, loX, hiX);
      vy = clamp(vy, loY, hiY);
    }
    ARC_BOLT_SCRATCH_XY[i * 2] = vx;
    ARC_BOLT_SCRATCH_XY[i * 2 + 1] = vy;
  }
  ARC_BOLT_SCRATCH_XY[segCount * 2] = ex;
  ARC_BOLT_SCRATCH_XY[segCount * 2 + 1] = ey;

  // [R58-F4] Pass 0 (bright mode only): +2.0px 0x0d1015 @ 0.75-0.76 dark backing for polyline & endpoint nodes strictly before foreground
  const baseNodeR = isStormPylon ? 3.5 : opts.viaPylon ? 3.4 : 2.6;
  const nodeR = detailScale >= 1 ? baseNodeR : baseNodeR * (0.7 + 0.3 * detailScale);
  if (isBright) {
    drawPolylineFast(g, ARC_BOLT_SCRATCH_XY, segCount + 1, outerW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
    const backNodeR = nodeR + 1.0;
    const backNodeStyle = fillClippedCenteredDiamond(g, sx, sy, backNodeR, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, false);
    fillClippedCenteredDiamond(g, ex, ey, backNodeR, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backNodeStyle);
  }

  // Pass 1: outer electric halo
  drawPolylineFast(g, ARC_BOLT_SCRATCH_XY, segCount + 1, outerW, outerColor, outerAlpha, opts.clipBounds);

  // Pass 2: inner bright filament core
  drawPolylineFast(g, ARC_BOLT_SCRATCH_XY, segCount + 1, coreW, coreColor, coreAlpha, opts.clipBounds);

  // Pass 3: endpoint contact nodes (clamped strictly inside clipBounds)
  const nodeAlpha = baseAlpha * lerp(0.74, 0.96, effFlash);
  const nodeStyle = fillClippedCenteredDiamond(g, sx, sy, nodeR, hasClip, loX, hiX, loY, hiY, coreColor, nodeAlpha, false);
  fillClippedCenteredDiamond(g, ex, ey, nodeR, hasClip, loX, hiX, loY, hiY, coreColor, nodeAlpha, nodeStyle);
}

// ---------------------------------------------------------------------------
// Batch 1 Asher Status Markers (#28 Rupture, #36 Ember Mines, #42 Arc Anchor)
// ---------------------------------------------------------------------------

export function drawAsherExpansionMarkers(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  radius: number,
  markers: AsherExpansionMarkersInput,
  opts: AsherMarkerDrawOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(markers) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(x) ||
    !isSafeCardCoord(y) ||
    !isSafeCardRadius(radius)
  ) {
    return;
  }
  if (opts.clipBounds !== undefined && !hasValidBounds(opts.clipBounds)) {
    return;
  }
  const emberCount = Number.isFinite(markers.emberCharges)
    ? clamp(Math.floor(markers.emberCharges), 0, 4)
    : 0;
  if (!markers.ruptureActive && emberCount <= 0 && !markers.arcAnchorActive) {
    return;
  }

  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  if (hasInvalidProvidedBounds(opts.clipBounds)) return;
  const hasClip = hasValidBounds(opts.clipBounds);
  const loX = hasClip ? Math.min(opts.clipBounds.minX, opts.clipBounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.clipBounds.minX, opts.clipBounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.clipBounds.minY, opts.clipBounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.clipBounds.minY, opts.clipBounds.maxY) : Infinity;
  const isWebGL = typeof g.fillTriangle === 'function';

  // 1. #28 贯裂印记: cold-cyan twin diagonal fracture slashes on right flank (clear of HP bar, strictly clipped)
  if (markers.ruptureActive) {
    const mx = x + radius + 3.5;
    const my = y;
    const ruptureColor = lerpColorHex(0x569bc2, 0x90cbeb, effFlash);
    const ruptureAlpha = lerp(0.86, 0.98, effFlash);

    let segCount = 0;
    segCount = appendClippedSeg(
      MARKER_SEG_SCRATCH,
      segCount,
      mx - 2.2,
      my - 4.2,
      mx + 2.6,
      my + 0.6,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    segCount = appendClippedSeg(
      MARKER_SEG_SCRATCH,
      segCount,
      mx - 2.2,
      my + 0.2,
      mx + 2.6,
      my + 5.0,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    if (segCount > 0) {
      // Subtle dark backing for readability against bright road markings
      strokeScratchSegs(g, MARKER_SEG_SCRATCH, segCount, 3.0, 0x13222a, 0.78, opts.clipBounds);
      // Cold-cyan crisp twin diagonal fracture slashes
      strokeScratchSegs(g, MARKER_SEG_SCRATCH, segCount, 1.6, ruptureColor, ruptureAlpha, opts.clipBounds);
    }
  }

  // 2. #36 延时灰雷: 1–4 crimson ignition diamond pips along outer bottom perimeter arc (clears front shield slabs/arcs with >= 1.5px SAT margin, strictly clipped)
  if (emberCount > 0) {
    const angles = EMBER_SPREAD_TABLES[emberCount - 1]!;
    const isFullStack = emberCount >= 4;
    const pipColor = isFullStack
      ? lerpColorHex(0xe66860, 0xffb8ae, effFlash)
      : lerpColorHex(0xdc5d64, 0xf79ca2, effFlash);
    const pipAlpha = lerp(0.88, 0.99, effFlash);
    const outerR = isFullStack ? 4.0 : 3.5;
    const innerR = isFullStack ? 3.0 : 2.5;
    const baseOrbitR = radius + 15.5;
    const minShieldOrbitR =
      markers.shieldOuterBottomOffsetPx !== undefined &&
      Number.isFinite(markers.shieldOuterBottomOffsetPx) &&
      markers.shieldOuterBottomOffsetPx > 0
        ? markers.shieldOuterBottomOffsetPx + outerR + 1.5
        : 0;
    const orbitR = Math.max(baseOrbitR, minShieldOrbitR);

    for (let i = 0; i < emberCount; i += 1) {
      const a = Math.PI * 0.5 + angles[i]!;
      const px = x + Math.cos(a) * orbitR;
      const py = y + Math.sin(a) * orbitR;
      if (isWebGL && !isDiamondFastBatchEligible(px, py, outerR, outerR, hasClip, loX, hiX, loY, hiY)) {
        continue;
      }
      fillClippedCenteredDiamond(g, px, py, outerR, hasClip, loX, hiX, loY, hiY, 0x2a1618, 0.92);
      fillClippedCenteredDiamond(g, px, py, innerR, hasClip, loX, hiX, loY, hiY, pipColor, pipAlpha);
    }
  }

  // 3. #42 导弧磁锚: sulfur-gold left-flank diamond magnetic beacon (clear of top Bulwark/Law-2 rim sheen & overhead HP bar, symmetric opposite #28 right flank, strictly clipped)
  if (markers.arcAnchorActive) {
    const ax = x - radius - 6.0;
    const ay = y;
    const anchorColor = lerpColorHex(0xb9a83a, 0xe3d474, effFlash);
    const anchorAlpha = lerp(0.86, 0.98, effFlash);
    const prongBackAlpha = lerp(0.84, 0.88, effFlash);

    // Pass-0a: +2.0px 0x0d1015 dark backing behind dual outward antenna prongs (strictly inside diamond Y-band, clears >= 5.20:1 over #4e5460 / #bc8025 / 2x Warder-ON)
    let backTickCount = 0;
    backTickCount = appendClippedSeg(
      MARKER_SEG_SCRATCH,
      backTickCount,
      ax - 7.0,
      ay,
      ax - 2.5,
      ay,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    backTickCount = appendClippedSeg(
      MARKER_SEG_SCRATCH,
      backTickCount,
      ax + 2.5,
      ay,
      ax + 7.0,
      ay,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    if (backTickCount > 0) {
      strokeScratchSegs(g, MARKER_SEG_SCRATCH, backTickCount, 3.3, 0x0d1015, prongBackAlpha, opts.clipBounds);
    }

    // Pass-0b: Dark backing diamond
    if (hasClip) {
      if (
        isDiamondVisibleInRect(ax, ay, 4.4, 4.2, loX, hiX, loY, hiY) &&
        (!isWebGL || isDiamondFastBatchEligible(ax, ay, 4.4, 4.2, true, loX, hiX, loY, hiY))
      ) {
        g.fillStyle(0x262111, 0.92);
        fillClippedDiamondRect(g, ax, ay, 4.4, 4.2, loX, hiX, loY, hiY);
      }
    } else if (!isWebGL || isDiamondFastBatchEligible(ax, ay, 4.4, 4.2, false, loX, hiX, loY, hiY)) {
      g.fillStyle(0x262111, 0.92);
      fillDiamond(g, ax, ay, 4.4, 4.2);
    }

    // Pass-1: Flanking magnetic dipole antenna ticks
    let tickCount = 0;
    tickCount = appendClippedSeg(
      MARKER_SEG_SCRATCH,
      tickCount,
      ax - 6.0,
      ay,
      ax - 3.0,
      ay,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    tickCount = appendClippedSeg(
      MARKER_SEG_SCRATCH,
      tickCount,
      ax + 3.0,
      ay,
      ax + 6.0,
      ay,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    if (tickCount > 0) {
      strokeScratchSegs(g, MARKER_SEG_SCRATCH, tickCount, 1.3, anchorColor, anchorAlpha, opts.clipBounds);
    }

    // Inner sulfur-gold magnetic diamond core
    if (hasClip) {
      if (
        isDiamondVisibleInRect(ax, ay, 3.2, 3.0, loX, hiX, loY, hiY) &&
        (!isWebGL || isDiamondFastBatchEligible(ax, ay, 3.2, 3.0, true, loX, hiX, loY, hiY))
      ) {
        g.fillStyle(anchorColor, anchorAlpha);
        fillClippedDiamondRect(g, ax, ay, 3.2, 3.0, loX, hiX, loY, hiY);
      }
    } else if (!isWebGL || isDiamondFastBatchEligible(ax, ay, 3.2, 3.0, false, loX, hiX, loY, hiY)) {
      g.fillStyle(anchorColor, anchorAlpha);
      fillDiamond(g, ax, ay, 3.2, 3.0);
    }
  }
}

// ---------------------------------------------------------------------------
// Additional Batch 1 Clipped Battlefield FX (#29 Bankshot, #35 Concussion, #36 Ember Detonation)
// ---------------------------------------------------------------------------

function strokeClippedPolyArc(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  segs: number,
  bounds: ClipBoundsRect | undefined,
  lineWidth?: number,
  color?: number,
  alpha?: number,
): void {
  const span = endAngle - startAngle;
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(span) ||
    Math.abs(span) <= 1e-6
  ) {
    return;
  }
  const hasLazyStyle = lineWidth !== undefined && color !== undefined;
  const safeAlpha = alpha === undefined ? 1 : alpha;
  if (
    !g ||
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(r) ||
    (hasLazyStyle &&
      (!isSafeCardRadius(lineWidth) || !Number.isFinite(safeAlpha) || safeAlpha <= 0))
  ) {
    return;
  }
  if (bounds !== undefined && !hasValidBounds(bounds)) {
    return;
  }
  const count = Number.isFinite(segs) ? clamp(Math.trunc(segs), 1, 64) : 8;
  if (hasInvalidProvidedBounds(bounds)) return;
  if (typeof g.fillTriangle === 'function' && hasLazyStyle) {
    drawArcOutlineFast(g, cx, cy, r, startAngle, endAngle, count, lineWidth, color, safeAlpha, bounds);
    return;
  }
  if (!hasValidBounds(bounds)) {
    if (hasLazyStyle) {
      g.lineStyle(lineWidth, color, safeAlpha);
    }
    strokePolyArc(g, cx, cy, r, startAngle, endAngle, count);
    return;
  }
  const loX = Math.min(bounds.minX, bounds.maxX);
  const hiX = Math.max(bounds.minX, bounds.maxX);
  const loY = Math.min(bounds.minY, bounds.maxY);
  const hiY = Math.max(bounds.minY, bounds.maxY);

  const step = span / count;
  const closeLoop = Math.abs(Math.abs(span) - TWO_PI) < 1e-9;
  const firstX = cx + Math.cos(startAngle) * r;
  const firstY = cy + Math.sin(startAngle) * r;
  let prevX = firstX;
  let prevY = firstY;
  let drew = false;
  for (let i = 1; i <= count; i += 1) {
    const a = startAngle + i * step;
    const nextX = closeLoop && i === count ? firstX : cx + Math.cos(a) * r;
    const nextY = closeLoop && i === count ? firstY : cy + Math.sin(a) * r;
    if (clipSegmentToRect(prevX, prevY, nextX, nextY, loX, hiX, loY, hiY)) {
      const cx0 = CLIP_SEG_SCRATCH[0]!;
      const cy0 = CLIP_SEG_SCRATCH[1]!;
      const cx1 = CLIP_SEG_SCRATCH[2]!;
      const cy1 = CLIP_SEG_SCRATCH[3]!;
      if (Math.hypot(cx1 - cx0, cy1 - cy0) > 1e-6) {
        if (!drew) {
          if (hasLazyStyle) {
            g.lineStyle(lineWidth, color, safeAlpha);
          }
          g.beginPath();
          drew = true;
        }
        g.moveTo(cx0, cy0);
        g.lineTo(cx1, cy1);
      }
    }
    prevX = nextX;
    prevY = nextY;
  }
  if (drew) {
    g.strokePath();
  }
}

/** #29 护栏折轨: deterministic inward rail-steel ricochet spark fan, strictly clipped to highway bounds. */
export function drawGuardrailBankshotSpark(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  side: 'left' | 'right',
  opts: BankshotSparkOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(x) ||
    !isSafeCardCoord(y) ||
    !Number.isFinite(opts.alpha) ||
    opts.alpha <= 0
  ) {
    return;
  }
  if (opts.clipBounds !== undefined && !hasValidBounds(opts.clipBounds)) {
    return;
  }
  const hasExplicitScale = opts.alphaScale !== undefined && !Number.isNaN(opts.alphaScale);
  const explicitScale = hasExplicitScale ? clamp01(opts.alphaScale!) : 1;
  if (hasExplicitScale && explicitScale <= 0.001) {
    return;
  }
  const baseAlpha = clamp01(opts.alpha) * explicitScale;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;
  const inwardDir = side === 'left' ? 1 : -1;

  if (hasInvalidProvidedBounds(opts.clipBounds)) return;
  const hasClip = hasValidBounds(opts.clipBounds);
  const loX = hasClip ? Math.min(opts.clipBounds.minX, opts.clipBounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.clipBounds.minX, opts.clipBounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.clipBounds.minY, opts.clipBounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.clipBounds.minY, opts.clipBounds.maxY) : Infinity;

  const outerOffColor = 0x72b8de;
  const outerColor = lerpColorHex(outerOffColor, 0x9cd4f2, effFlash);
  const coreColor = lerpColorHex(0x8ac4e3, 0xdff4ff, effFlash);

  const backGate = hasExplicitScale
    ? (explicitScale >= 0.99 ? 1 : 0)
    : clamp01((baseAlpha - 0.15) / 0.09);
  const isBright = backGate > 0;

  if (!isBright) {
    // [R84-F1 · P1] Throttled single-layer Flash-OFF locked rays: start at rStart = 4.0px in 5 strictly
    // disjoint angular sectors (zero (x,y) convergence overlap, zero ray-ray overlap, zero dark backing,
    // zero center diamond); capped so 1x |ΔL| < 0.045 & 2x |ΔL| < 0.085 across all 57 surfaces + #FFFDF7.
    const throtCap = lerp(0.052, 0.058, effFlash);
    const throttledAlpha = hasExplicitScale
      ? clamp01(opts.alpha) * Math.min(throtCap, explicitScale * lerp(0.22, 0.25, effFlash))
      : Math.min(throtCap, baseAlpha * lerp(0.84, 0.96, effFlash));
    if (throttledAlpha <= 0) {
      return;
    }
    const rStart = 4.0;
    const throtRayW = lerp(1.6, 2.2, effFlash);
    const baseAngle = side === 'left' ? -0.16 : Math.PI + 0.16;
    if (typeof g.fillTriangle === 'function') {
      const halfW = throtRayW * 0.5;
      let styleSet = false;
      for (let i = 0; i < 5; i += 1) {
        const sectorCenter = baseAngle + (i - 2) * 0.34;
        const rayAngle = sectorCenter + deterministicSignedUnit(safeSeed, i * 13) * 0.06;
        const len = 12 + (0.5 + 0.5 * deterministicSignedUnit(safeSeed, i * 29 + 7)) * 14;
        styleSet = emitRadialRibbonFast(
          g,
          x,
          y,
          rayAngle,
          rStart,
          len,
          halfW,
          halfW,
          sectorCenter - 0.16,
          sectorCenter + 0.16,
          hasClip,
          loX,
          hiX,
          loY,
          hiY,
          outerOffColor,
          throttledAlpha,
          styleSet,
        );
      }
      return;
    }
    let throtSegs = 0;
    for (let i = 0; i < 5; i += 1) {
      const sectorCenter = baseAngle + (i - 2) * 0.34;
      const rayAngle = sectorCenter + deterministicSignedUnit(safeSeed, i * 13) * 0.06;
      const len = 12 + (0.5 + 0.5 * deterministicSignedUnit(safeSeed, i * 29 + 7)) * 14;
      const cosA = Math.cos(rayAngle);
      const sinA = Math.sin(rayAngle);
      throtSegs = appendClippedSeg(
        BATCH2A_SEG_SCRATCH,
        throtSegs,
        x + cosA * rStart,
        y + sinA * rStart,
        x + cosA * len,
        y + sinA * len,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
      );
    }
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, throtSegs, throtRayW, outerOffColor, throttledAlpha, opts.clipBounds);
    return;
  }

  let raySegs = 0;
  for (let i = 0; i < 5; i += 1) {
    const spread = (i - 2) * 0.34 + deterministicSignedUnit(safeSeed, i * 13) * 0.14;
    const len = 12 + (0.5 + 0.5 * deterministicSignedUnit(safeSeed, i * 29 + 7)) * 14;
    const rx = x + Math.cos(spread) * inwardDir * len;
    const ry = y + Math.sin(spread) * len - 4;
    raySegs = appendClippedSeg(
      BATCH2A_SEG_SCRATCH,
      raySegs,
      x,
      y,
      rx,
      ry,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
  }
  const backAlpha = baseAlpha * lerp(0.75, 0.76, effFlash) * backGate;
  const rayW = lerp(1.8, 2.5, effFlash);
  const coreR = lerp(3.0, 4.2, effFlash);
  const coreAlpha = baseAlpha * lerp(0.78, 0.98, effFlash);
  const coreVisible =
    !hasClip || isDiamondVisibleInRect(x, y, coreR, coreR, loX, hiX, loY, hiY);

  if (isBright) {
    // [R58-F4] Bright-mode +2.0px 0x0d1015 @ 0.75-0.76 dark backing on ricochet rays & core strictly before foreground
    if (raySegs > 0) {
      strokeScratchSegs(
        g,
        BATCH2A_SEG_SCRATCH,
        raySegs,
        rayW + 2.0,
        0x0d1015,
        backAlpha,
        opts.clipBounds,
      );
    }
    if (coreVisible) {
      fillClippedCenteredDiamond(g, x, y, coreR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, false);
    }
  }
  strokeScratchSegs(
    g,
    BATCH2A_SEG_SCRATCH,
    raySegs,
    rayW,
    outerColor,
    baseAlpha * lerp(0.84, 0.96, effFlash),
    opts.clipBounds,
  );

  if (coreVisible) {
    fillClippedCenteredDiamond(g, x, y, coreR, hasClip, loX, hiX, loY, hiY, coreColor, coreAlpha, false);
  }
}

/** #35 溢伤震爆: clipped directional 90-degree concussion cone (when opts.angle is finite) or full octagonal shock ring, Flash-OFF monotonic. */
export function drawConcussionShockRing(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  radius: number,
  progress: number,
  opts: ConcussionRingOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(x) ||
    !isSafeCardCoord(y) ||
    !isSafeCardRadius(radius) ||
    !Number.isFinite(progress)
  ) {
    return;
  }
  if (opts.clipBounds !== undefined && !hasValidBounds(opts.clipBounds)) {
    return;
  }
  const t = clamp01(progress);
  const fade = 1 - t;
  const alphaScale = opts.alphaScale === undefined || Number.isNaN(opts.alphaScale) ? 1 : clamp01(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) {
    return;
  }
  if (hasInvalidProvidedBounds(opts.clipBounds)) {
    return;
  }
  const baseFade = 1 - t * t;
  const visFade = baseFade * alphaScale;
  const isBright = alphaScale >= 0.99;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const curR = Math.max(4, radius * (0.28 + 0.72 * t));
  const innerR = curR * 0.72;

  const outerOffColor = 0xf88c92;
  const outerColor = lerpColorHex(outerOffColor, 0xffb4ba, effFlash);
  const innerColor = lerpColorHex(0xee9e50, 0xffd596, effFlash);

  if (!isBright) {
    // [R58-F1b / R82-F3 / R86-F2 · P1] Throttled single-layer outer contour: Flash-OFF locked luminance, zero dark backing,
    // zero inner arc/spine overlap, keeping 1x < 0.045 & 2x < 0.085 across all 57 surfaces + #FFFDF7 hit-flash surface
    const throttledAlpha = baseFade * Math.min(lerp(0.044, 0.050, effFlash), alphaScale * lerp(0.22, 0.25, effFlash));
    const throtOuterW = Math.min(curR * 0.45, lerp(2.0, 2.8, effFlash) * (0.55 + 0.45 * fade));
    if (opts.angle !== undefined && isSafeCardCoord(opts.angle)) {
      const halfCone = Math.PI * 0.25;
      const startAngle = opts.angle - halfCone;
      const endAngle = opts.angle + halfCone;
      const hasClip = hasValidBounds(opts.clipBounds);
      const loX = hasClip ? Math.min(opts.clipBounds.minX, opts.clipBounds.maxX) : -Infinity;
      const hiX = hasClip ? Math.max(opts.clipBounds.minX, opts.clipBounds.maxX) : Infinity;
      const loY = hasClip ? Math.min(opts.clipBounds.minY, opts.clipBounds.maxY) : -Infinity;
      const hiY = hasClip ? Math.max(opts.clipBounds.minY, opts.clipBounds.maxY) : Infinity;
      const arcStyle = drawArcOutlineFast(
        g,
        x,
        y,
        curR,
        startAngle,
        endAngle,
        10,
        throtOuterW,
        outerOffColor,
        throttledAlpha,
        opts.clipBounds,
        true,
        false,
      );
      const flankStartR = curR * 0.16;
      const railEndR = curR > 0.25 + 1e-6 ? Math.max(0.25, curR - throtOuterW) * Math.cos(halfCone / 10) : 0;
      if (railEndR > flankStartR + 1e-3) {
        const throtRailW = lerp(1.4, 2.0, effFlash) * (0.55 + 0.45 * fade);
        if (typeof g.fillTriangle === 'function') {
          const rs = emitRadialRibbonFast(
            g,
            x,
            y,
            startAngle,
            flankStartR,
            railEndR,
            0,
            throtRailW,
            startAngle,
            opts.angle,
            hasClip,
            loX,
            hiX,
            loY,
            hiY,
            outerOffColor,
            throttledAlpha,
            arcStyle,
          );
          emitRadialRibbonFast(
            g,
            x,
            y,
            endAngle,
            flankStartR,
            railEndR,
            throtRailW,
            0,
            opts.angle,
            endAngle,
            hasClip,
            loX,
            hiX,
            loY,
            hiY,
            outerOffColor,
            throttledAlpha,
            rs,
          );
        } else {
          let segs = 0;
          segs = appendClippedSeg(
            MARKER_SEG_SCRATCH,
            segs,
            x + Math.cos(startAngle) * flankStartR,
            y + Math.sin(startAngle) * flankStartR,
            x + Math.cos(startAngle) * railEndR,
            y + Math.sin(startAngle) * railEndR,
            hasClip,
            loX,
            hiX,
            loY,
            hiY,
          );
          segs = appendClippedSeg(
            MARKER_SEG_SCRATCH,
            segs,
            x + Math.cos(endAngle) * flankStartR,
            y + Math.sin(endAngle) * flankStartR,
            x + Math.cos(endAngle) * railEndR,
            y + Math.sin(endAngle) * railEndR,
            hasClip,
            loX,
            hiX,
            loY,
            hiY,
          );
          strokeScratchSegs(g, MARKER_SEG_SCRATCH, segs, throtRailW, outerOffColor, throttledAlpha, opts.clipBounds);
        }
      }
      return;
    }
    drawRingOutlineFast(g, x, y, curR, 12, throtOuterW, outerOffColor, throttledAlpha, opts.clipBounds, true);
    return;
  }

  const detailScale = resolveSecondaryDetailScale(opts.secondaryDetailScale);
  const innerDetailFactor = detailScale >= 1 ? 1 : 0.78 + 0.22 * detailScale;
  const outerW = resolveTransientFxStrokeWidth(
    lerp(2.6, 3.8, effFlash) * (0.55 + 0.45 * fade),
    opts.strokeWidthScale,
  );
  const innerW = resolveConcussionInnerStrokeWidth(
    lerp(1.4, 2.2, effFlash) * (0.5 + 0.5 * fade),
    opts.strokeWidthScale,
    innerDetailFactor,
  );

  if (opts.angle !== undefined && isSafeCardCoord(opts.angle)) {
    const halfCone = Math.PI * 0.25; // 45 deg half-angle => 90 deg total directional cone
    const startAngle = opts.angle - halfCone;
    const endAngle = opts.angle + halfCone;
    if (hasInvalidProvidedBounds(opts.clipBounds)) return;
    const hasClip = hasValidBounds(opts.clipBounds);
    const loX = hasClip ? Math.min(opts.clipBounds.minX, opts.clipBounds.maxX) : -Infinity;
    const hiX = hasClip ? Math.max(opts.clipBounds.minX, opts.clipBounds.maxX) : Infinity;
    const loY = hasClip ? Math.min(opts.clipBounds.minY, opts.clipBounds.maxY) : -Infinity;
    const hiY = hasClip ? Math.max(opts.clipBounds.minY, opts.clipBounds.maxY) : Infinity;

    const flankStartR = curR * 0.16;
    const flankW = resolveTransientFxStrokeWidth(
      lerp(1.5, 2.3, effFlash) * (0.5 + 0.5 * fade),
      opts.strokeWidthScale,
    );
    const flankAlpha = visFade * lerp(0.88, 0.96, effFlash);
    const spineW = resolveConcussionInnerStrokeWidth(
      lerp(1.2, 1.9, effFlash) * (0.5 + 0.5 * fade),
      opts.strokeWidthScale,
      innerDetailFactor,
    );
    const spineAlpha = visFade * lerp(0.86, 0.94, effFlash);

    // [R58-F4] Bright-mode unified +2.0px 0x0d1015 @ 0.75-0.76 dark backing underneath cone arcs, rails & spine
    if (isBright) {
      drawArcOutlineFast(g, x, y, curR, startAngle, endAngle, 8, outerW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
      drawArcOutlineFast(g, x, y, innerR, startAngle, endAngle, 6, innerW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
      if (typeof g.fillTriangle === 'function') {
        let bs = false;
        bs = emitRadialRibbonFast(g, x, y, startAngle, flankStartR, curR, 0, flankW + 2.0, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
        bs = emitRadialRibbonFast(g, x, y, endAngle, flankStartR, curR, flankW + 2.0, 0, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
        emitRadialRibbonFast(g, x, y, opts.angle, curR * 0.22, curR * 0.90, (spineW + 2.0) * 0.5, (spineW + 2.0) * 0.5, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
      } else {
        const cosL = Math.cos(startAngle);
        const sinL = Math.sin(startAngle);
        const cosR = Math.cos(endAngle);
        const sinR = Math.sin(endAngle);
        let backFlankSegs = 0;
        backFlankSegs = appendClippedSeg(MARKER_SEG_SCRATCH, backFlankSegs, x + cosL * flankStartR, y + sinL * flankStartR, x + cosL * curR, y + sinL * curR, hasClip, loX, hiX, loY, hiY);
        backFlankSegs = appendClippedSeg(MARKER_SEG_SCRATCH, backFlankSegs, x + cosR * flankStartR, y + sinR * flankStartR, x + cosR * curR, y + sinR * curR, hasClip, loX, hiX, loY, hiY);
        strokeScratchSegs(g, MARKER_SEG_SCRATCH, backFlankSegs, flankW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
        const cosC = Math.cos(opts.angle);
        const sinC = Math.sin(opts.angle);
        drawSegmentQuadFast(g, x + cosC * (curR * 0.22), y + sinC * (curR * 0.22), x + cosC * (curR * 0.90), y + sinC * (curR * 0.90), spineW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
      }
    }

    // 1. Primary 90-degree outer shock front arc
    drawArcOutlineFast(
      g,
      x,
      y,
      curR,
      startAngle,
      endAngle,
      8,
      outerW,
      outerColor,
      visFade * lerp(0.90, 0.98, effFlash),
      opts.clipBounds,
    );

    // 2. Flanking 90-degree directional cone boundary rails
    if (typeof g.fillTriangle === 'function') {
      let flankStyleSet = false;
      flankStyleSet = emitRadialRibbonFast(
        g,
        x,
        y,
        startAngle,
        flankStartR,
        curR,
        0,
        flankW,
        startAngle,
        endAngle,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        outerColor,
        flankAlpha,
        flankStyleSet,
      );
      emitRadialRibbonFast(
        g,
        x,
        y,
        endAngle,
        flankStartR,
        curR,
        flankW,
        0,
        startAngle,
        endAngle,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        outerColor,
        flankAlpha,
        flankStyleSet,
      );
    } else {
      const cosL = Math.cos(startAngle);
      const sinL = Math.sin(startAngle);
      const cosR = Math.cos(endAngle);
      const sinR = Math.sin(endAngle);
      let flankSegs = 0;
      flankSegs = appendClippedSeg(MARKER_SEG_SCRATCH, flankSegs, x + cosL * flankStartR, y + sinL * flankStartR, x + cosL * curR, y + sinL * curR, hasClip, loX, hiX, loY, hiY);
      flankSegs = appendClippedSeg(MARKER_SEG_SCRATCH, flankSegs, x + cosR * flankStartR, y + sinR * flankStartR, x + cosR * curR, y + sinR * curR, hasClip, loX, hiX, loY, hiY);
      strokeScratchSegs(g, MARKER_SEG_SCRATCH, flankSegs, flankW, outerColor, flankAlpha, opts.clipBounds);
    }

    // 3. Secondary inner 90-degree shock front arc
    drawArcOutlineFast(
      g,
      x,
      y,
      innerR,
      startAngle,
      endAngle,
      6,
      innerW,
      innerColor,
      visFade * lerp(0.88, 0.96, effFlash),
      opts.clipBounds,
    );

    // 4. Center directional impulse spine along opts.angle
    if (typeof g.fillTriangle === 'function') {
      emitRadialRibbonFast(
        g,
        x,
        y,
        opts.angle,
        curR * 0.22,
        curR * 0.90,
        spineW * 0.5,
        spineW * 0.5,
        startAngle,
        endAngle,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        innerColor,
        spineAlpha,
        false,
      );
    } else {
      const cosC = Math.cos(opts.angle);
      const sinC = Math.sin(opts.angle);
      drawSegmentQuadFast(
        g,
        x + cosC * (curR * 0.22),
        y + sinC * (curR * 0.22),
        x + cosC * (curR * 0.90),
        y + sinC * (curR * 0.90),
        spineW,
        innerColor,
        spineAlpha,
        opts.clipBounds,
      );
    }
    return;
  }

  if (isBright) {
    drawRingOutlineFast(g, x, y, curR, 12, outerW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
    drawRingOutlineFast(g, x, y, innerR, 8, innerW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
  }

  drawRingOutlineFast(
    g,
    x,
    y,
    curR,
    12,
    outerW,
    outerColor,
    visFade * lerp(0.90, 0.98, effFlash),
    opts.clipBounds,
  );

  drawRingOutlineFast(
    g,
    x,
    y,
    innerR,
    8,
    innerW,
    innerColor,
    visFade * lerp(0.88, 0.96, effFlash),
    opts.clipBounds,
  );
}

/** #36 埋信引燃栓: clipped crimson-amber ember mine detonation ring + shrapnel diamonds. */
export function drawEmberDetonationBurst(
  g: ProceduralGraphicsLike,
  x: number,
  y: number,
  radius: number,
  charges: number,
  progress: number,
  opts: EmberDetonationOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(x) ||
    !isSafeCardCoord(y) ||
    !isSafeCardRadius(radius) ||
    !Number.isFinite(progress)
  ) {
    return;
  }
  if (opts.clipBounds !== undefined && !hasValidBounds(opts.clipBounds)) {
    return;
  }
  const t = clamp01(progress);
  const fade = 1 - t;
  const alphaScale = opts.alphaScale === undefined || Number.isNaN(opts.alphaScale) ? 1 : clamp01(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) {
    return;
  }
  const baseFade = 1 - t * t;
  const visFade = baseFade * alphaScale;
  const isBright = alphaScale >= 0.99;

  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const safeCharges = Number.isFinite(charges) ? clamp(Math.floor(charges), 1, 4) : 1;
  const safeSeed = Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;

  if (hasInvalidProvidedBounds(opts.clipBounds)) return;
  const hasClip = hasValidBounds(opts.clipBounds);
  const loX = hasClip ? Math.min(opts.clipBounds.minX, opts.clipBounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.clipBounds.minX, opts.clipBounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.clipBounds.minY, opts.clipBounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.clipBounds.minY, opts.clipBounds.maxY) : Infinity;

  const detailScale = resolveSecondaryDetailScale(opts.secondaryDetailScale);
  const ringR = Math.max(6, radius * (0.34 + 0.66 * t));
  const ringW = resolveTransientFxStrokeWidth(
    lerp(2.4, 3.6, effFlash) * (0.5 + 0.5 * fade),
    opts.strokeWidthScale,
  );
  const ringOffColor = 0xf88c92;
  const ringColor = lerpColorHex(ringOffColor, 0xffb4ba, effFlash);
  const shardColor = lerpColorHex(0xee9c4a, 0xffd28c, effFlash);

  if (!isBright) {
    // [R58-F1b / R82-F3 / R86-F2 · P1] Throttled single-layer outer blast contour: Flash-OFF locked luminance, zero dark backing,
    // zero overlapping shrapnel diamonds, keeping 1x < 0.045 & 2x < 0.085 across all 57 surfaces + #FFFDF7 hit-flash surface
    const throttledAlpha = baseFade * Math.min(lerp(0.044, 0.050, effFlash), alphaScale * lerp(0.22, 0.25, effFlash));
    const throtRingW = Math.min(ringR * 0.45, lerp(2.0, 2.8, effFlash) * (0.55 + 0.45 * fade));
    drawRingOutlineFast(g, x, y, ringR, 12, throtRingW, ringOffColor, throttledAlpha, opts.clipBounds, true);
    return;
  }

  const baseShardCount = 4 + safeCharges * 2;
  const shardCount =
    detailScale >= 1 ? baseShardCount : Math.max(3, Math.round(baseShardCount * detailScale));
  const shardDist = radius * (0.22 + 0.72 * t);
  const baseShardR = (2.4 + safeCharges * 0.35) * (0.45 + 0.55 * fade);
  const shardR = detailScale >= 1 ? baseShardR : baseShardR * (0.75 + 0.25 * detailScale);

  // [R58-F4] Bright-mode +2.0px 0x0d1015 @ 0.75-0.76 dark backing before ring & shrapnel diamonds
  if (isBright) {
    drawRingOutlineFast(g, x, y, ringR, 12, ringW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
    const backShardR = shardR + 1.0;
    let backShardStyleSet = false;
    for (let i = 0; i < shardCount; i += 1) {
      const baseAngle = (i / shardCount) * TWO_PI;
      const jitter = deterministicSignedUnit(safeSeed, i * 19 + 5) * 0.24;
      const distScale = 0.82 + 0.28 * (0.5 + 0.5 * deterministicSignedUnit(safeSeed, i * 31 + 11));
      const sx = x + Math.cos(baseAngle + jitter) * shardDist * distScale;
      const sy = y + Math.sin(baseAngle + jitter) * shardDist * distScale;
      if (!hasClip || isDiamondVisibleInRect(sx, sy, shardR, shardR, loX, hiX, loY, hiY)) {
        backShardStyleSet = fillClippedCenteredDiamond(
          g,
          sx,
          sy,
          backShardR,
          hasClip,
          loX,
          hiX,
          loY,
          hiY,
          0x0d1015,
          backAlpha,
          backShardStyleSet,
        );
      }
    }
  }

  drawRingOutlineFast(
    g,
    x,
    y,
    ringR,
    12,
    ringW,
    ringColor,
    visFade * lerp(0.90, 0.98, effFlash),
    opts.clipBounds,
  );

  // Charge-scaled deterministic shrapnel diamonds radiating outward
  const shardAlpha = visFade * lerp(0.88, 0.98, effFlash);
  let shardStyleSet = false;
  for (let i = 0; i < shardCount; i += 1) {
    const baseAngle = (i / shardCount) * TWO_PI;
    const jitter = deterministicSignedUnit(safeSeed, i * 19 + 5) * 0.24;
    const distScale = 0.82 + 0.28 * (0.5 + 0.5 * deterministicSignedUnit(safeSeed, i * 31 + 11));
    const sx = x + Math.cos(baseAngle + jitter) * shardDist * distScale;
    const sy = y + Math.sin(baseAngle + jitter) * shardDist * distScale;
    shardStyleSet = fillClippedCenteredDiamond(
      g,
      sx,
      sy,
      shardR,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
      shardColor,
      shardAlpha,
      shardStyleSet,
    );
  }
}

// ---------------------------------------------------------------------------
// Batch 2A Clipped Geometry Helpers (Zero Allocation, Zero Style Leak)
// ---------------------------------------------------------------------------

function appendClippedSeg(
  buf: Float64Array,
  segCount: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
): number {
  const base = segCount * 4;
  if (base + 3 >= buf.length) {
    return segCount;
  }
  if (hasClip) {
    if (!clipSegmentToRect(x0, y0, x1, y1, loX, hiX, loY, hiY)) {
      return segCount;
    }
    const cx0 = CLIP_SEG_SCRATCH[0]!;
    const cy0 = CLIP_SEG_SCRATCH[1]!;
    const cx1 = CLIP_SEG_SCRATCH[2]!;
    const cy1 = CLIP_SEG_SCRATCH[3]!;
    if (Math.hypot(cx1 - cx0, cy1 - cy0) <= 1e-6) {
      return segCount;
    }
    buf[base] = cx0;
    buf[base + 1] = cy0;
    buf[base + 2] = cx1;
    buf[base + 3] = cy1;
    return segCount + 1;
  }
  if (Math.hypot(x1 - x0, y1 - y0) <= 1e-6) {
    return segCount;
  }
  buf[base] = x0;
  buf[base + 1] = y0;
  buf[base + 2] = x1;
  buf[base + 3] = y1;
  return segCount + 1;
}

function strokeScratchSegs(
  g: ProceduralGraphicsLike,
  buf: Float64Array,
  segCount: number,
  lineWidth: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
  initialStyleSet = false,
): boolean {
  if (
    segCount <= 0 ||
    !isSafeCardRadius(lineWidth) ||
    !Number.isFinite(color) ||
    !Number.isFinite(alpha) ||
    alpha <= 0 ||
    (bounds !== undefined && !hasValidBounds(bounds))
  ) {
    return initialStyleSet;
  }
  if (hasInvalidProvidedBounds(bounds)) return initialStyleSet;
  if (typeof g.fillTriangle === 'function') {
    const hasClip = hasValidBounds(bounds);
    const loX = hasClip ? Math.min(bounds.minX, bounds.maxX) : -Infinity;
    const hiX = hasClip ? Math.max(bounds.minX, bounds.maxX) : Infinity;
    const loY = hasClip ? Math.min(bounds.minY, bounds.maxY) : -Infinity;
    const hiY = hasClip ? Math.max(bounds.minY, bounds.maxY) : Infinity;
    let styleSet = initialStyleSet;
    for (let i = 0; i < segCount; i += 1) {
      const base = i * 4;
      styleSet = emitSegmentQuadBatched(
        g,
        buf[base]!,
        buf[base + 1]!,
        buf[base + 2]!,
        buf[base + 3]!,
        lineWidth,
        color,
        alpha,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        styleSet,
      );
    }
    return styleSet;
  }
  if (hasValidBounds(bounds)) {
    const loX = Math.min(bounds.minX, bounds.maxX);
    const hiX = Math.max(bounds.minX, bounds.maxX);
    const loY = Math.min(bounds.minY, bounds.maxY);
    const hiY = Math.max(bounds.minY, bounds.maxY);
    let drew = false;
    for (let i = 0; i < segCount; i += 1) {
      const base = i * 4;
      if (
        clipSegmentToRect(
          buf[base]!,
          buf[base + 1]!,
          buf[base + 2]!,
          buf[base + 3]!,
          loX,
          hiX,
          loY,
          hiY,
        )
      ) {
        const cx0 = CLIP_SEG_SCRATCH[0]!;
        const cy0 = CLIP_SEG_SCRATCH[1]!;
        const cx1 = CLIP_SEG_SCRATCH[2]!;
        const cy1 = CLIP_SEG_SCRATCH[3]!;
        if (Math.hypot(cx1 - cx0, cy1 - cy0) > 1e-6) {
          if (!drew) {
            g.lineStyle(lineWidth, color, alpha);
            g.beginPath();
            drew = true;
          }
          g.moveTo(cx0, cy0);
          g.lineTo(cx1, cy1);
        }
      }
    }
    if (drew) {
      g.strokePath();
    }
    return false;
  }
  for (let i = 0; i < segCount; i += 1) {
    const base = i * 4;
    if (
      !isSafeCardCoord(buf[base]!) ||
      !isSafeCardCoord(buf[base + 1]!) ||
      !isSafeCardCoord(buf[base + 2]!) ||
      !isSafeCardCoord(buf[base + 3]!)
    ) {
      return false;
    }
  }
  g.lineStyle(lineWidth, color, alpha);
  g.beginPath();
  for (let i = 0; i < segCount; i += 1) {
    const base = i * 4;
    g.moveTo(buf[base]!, buf[base + 1]!);
    g.lineTo(buf[base + 2]!, buf[base + 3]!);
  }
  g.strokePath();
  return false;
}

function clipConvexPolyEdge(
  src: Float64Array,
  srcCount: number,
  dst: Float64Array,
  edge: 0 | 1 | 2 | 3,
  limit: number,
): number {
  if (srcCount < 3) return 0;
  const isX = edge < 2;
  const isMin = (edge & 1) === 0;
  const maxDstVerts = dst.length >> 1;
  let dstCount = 0;
  let sx = src[(srcCount - 1) * 2]!;
  let sy = src[(srcCount - 1) * 2 + 1]!;
  let sIn = isMin ? (isX ? sx : sy) >= limit : (isX ? sx : sy) <= limit;

  for (let i = 0; i < srcCount; i += 1) {
    const ex = src[i * 2]!;
    const ey = src[i * 2 + 1]!;
    const eIn = isMin ? (isX ? ex : ey) >= limit : (isX ? ex : ey) <= limit;

    if (eIn !== sIn && dstCount < maxDstVerts) {
      if (isX) {
        const dx = ex - sx;
        const t = Math.abs(dx) > 1e-12 ? (limit - sx) / dx : 0;
        dst[dstCount * 2] = limit;
        dst[dstCount * 2 + 1] = sy + t * (ey - sy);
      } else {
        const dy = ey - sy;
        const t = Math.abs(dy) > 1e-12 ? (limit - sy) / dy : 0;
        dst[dstCount * 2] = sx + t * (ex - sx);
        dst[dstCount * 2 + 1] = limit;
      }
      dstCount += 1;
    }
    if (eIn && dstCount < maxDstVerts) {
      dst[dstCount * 2] = ex;
      dst[dstCount * 2 + 1] = ey;
      dstCount += 1;
    }

    sx = ex;
    sy = ey;
    sIn = eIn;
  }
  return dstCount;
}

function clipConvexPolyRect(
  bufA: Float64Array,
  bufB: Float64Array,
  vertexCount: number,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
): number {
  let n = clipConvexPolyEdge(bufA, vertexCount, bufB, 0, loX);
  if (n < 3) return 0;
  n = clipConvexPolyEdge(bufB, n, bufA, 1, hiX);
  if (n < 3) return 0;
  n = clipConvexPolyEdge(bufA, n, bufB, 2, loY);
  if (n < 3) return 0;
  n = clipConvexPolyEdge(bufB, n, bufA, 3, hiY);
  if (n < 3) return 0;
  for (let i = 0; i < n; i += 1) {
    bufA[i * 2] = clamp(bufA[i * 2]!, loX, hiX);
    bufA[i * 2 + 1] = clamp(bufA[i * 2 + 1]!, loY, hiY);
  }
  return n;
}

function emitTriangleFanFromBufWebGL(
  g: ProceduralGraphicsLike,
  buf: Float64Array,
  n: number,
  color: number,
  alpha: number,
  styleSet: boolean,
): boolean {
  if (n < 3) {
    return styleSet;
  }
  // Atomically validate all N polygon vertices upfront so polygons straddling FAST_BATCH_MAX_COORD
  // never tear into partial triangle fans and out-of-range calls stay 0 SEG_LEGACY / 0 orphan fillStyle.
  for (let i = 0; i < n; i += 1) {
    const vx = buf[i * 2]!;
    const vy = buf[i * 2 + 1]!;
    if (!(Math.abs(vx) <= FAST_BATCH_MAX_COORD && Math.abs(vy) <= FAST_BATCH_MAX_COORD)) {
      return styleSet;
    }
  }
  const x0 = buf[0]!;
  const y0 = buf[1]!;
  let totalArea2 = 0;
  let hasNonDegenerateTri = false;
  let allTrianglesNonDegenerate = true;
  for (let i = 1; i + 1 < n; i += 1) {
    const ax = buf[i * 2]!;
    const ay = buf[i * 2 + 1]!;
    const bx = buf[(i + 1) * 2]!;
    const by = buf[(i + 1) * 2 + 1]!;
    const triArea2 = Math.abs((ax - x0) * (by - y0) - (ay - y0) * (bx - x0));
    if (!Number.isFinite(triArea2)) {
      return styleSet;
    }
    totalArea2 += triArea2;
    if (triArea2 > 1e-6) {
      hasNonDegenerateTri = true;
    } else {
      allTrianglesNonDegenerate = false;
    }
  }
  if (!Number.isFinite(totalArea2) || !(totalArea2 > 1e-6) || !hasNonDegenerateTri) {
    return styleSet;
  }
  if (!styleSet) {
    g.fillStyle(color, alpha);
  }
  if (allTrianglesNonDegenerate && tryFillConvexPolyFanFastBatch(g, buf, n)) {
    return true;
  }
  for (let i = 1; i + 1 < n; i += 1) {
    const ax = buf[i * 2]!;
    const ay = buf[i * 2 + 1]!;
    const bx = buf[(i + 1) * 2]!;
    const by = buf[(i + 1) * 2 + 1]!;
    const triArea2 = Math.abs((ax - x0) * (by - y0) - (ay - y0) * (bx - x0));
    if (triArea2 > 1e-6) {
      g.fillTriangle!(x0, y0, ax, ay, bx, by);
    }
  }
  return true;
}

/**
 * Sutherland-Hodgman clips convex polygon stored in POLY_CLIP_BUF_A against [loX, hiX] x [loY, hiY]
 * and draws it via fillTriangle fan (with fillPath fallback), emitting zero style calls when clipped out.
 */
function fillClippedConvexPolyInBufA(
  g: ProceduralGraphicsLike,
  vertexCount: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
  color: number,
  alpha: number,
  styleSet: boolean,
): boolean {
  if (vertexCount < 3 || vertexCount > 12 || !Number.isFinite(alpha) || alpha <= 0) {
    return styleSet;
  }
  let n = vertexCount;
  if (hasClip) {
    n = clipConvexPolyRect(POLY_CLIP_BUF_A, POLY_CLIP_BUF_B, n, loX, hiX, loY, hiY);
    if (n < 3) {
      return styleSet;
    }
  }

  if (typeof g.fillTriangle === 'function') {
    return emitTriangleFanFromBufWebGL(g, POLY_CLIP_BUF_A, n, color, alpha, styleSet);
  }

  const x0 = POLY_CLIP_BUF_A[0]!;
  const y0 = POLY_CLIP_BUF_A[1]!;
  let totalArea2 = 0;
  for (let i = 1; i + 1 < n; i += 1) {
    const ax = POLY_CLIP_BUF_A[i * 2]!;
    const ay = POLY_CLIP_BUF_A[i * 2 + 1]!;
    const bx = POLY_CLIP_BUF_A[(i + 1) * 2]!;
    const by = POLY_CLIP_BUF_A[(i + 1) * 2 + 1]!;
    totalArea2 += Math.abs((ax - x0) * (by - y0) - (ay - y0) * (bx - x0));
  }
  if (!Number.isFinite(totalArea2) || !(totalArea2 > 1e-6)) {
    return styleSet;
  }

  if (!styleSet) {
    g.fillStyle(color, alpha);
  }
  g.beginPath();
  g.moveTo(x0, y0);
  for (let i = 1; i < n; i += 1) {
    g.lineTo(POLY_CLIP_BUF_A[i * 2]!, POLY_CLIP_BUF_A[i * 2 + 1]!);
  }
  g.closePath();
  g.fillPath();
  return true;
}

// ---------------------------------------------------------------------------
// Batch 2A Clipped Battlefield FX (#23 Quench Cone, #37 Fuel-Air, #43 Pain Shackle, #50 Bulwark Slam)
// ---------------------------------------------------------------------------

/** #23 骤冷卸压弹: crisp directional icy cryo-blast jet with flanking frost rails, twin crystalline arc fronts, central jet plume & frost diamond shards. */
export function drawQuenchCryoCone(
  g: ProceduralGraphicsLike,
  originX: number,
  originY: number,
  angle: number,
  rangePx: number,
  halfAngleRad: number,
  progress: number,
  opts: QuenchCryoConeOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(originX) ||
    !isSafeCardCoord(originY) ||
    !isSafeCardCoord(angle) ||
    !isSafeCardRadius(rangePx) ||
    !isSafeCardCoord(halfAngleRad) ||
    halfAngleRad <= 0 ||
    !Number.isFinite(progress)
  ) {
    return;
  }
  if (opts.clipBounds !== undefined && !hasValidBounds(opts.clipBounds)) {
    return;
  }
  const t = clamp01(progress);
  const fade = 1 - t;
  const alphaScale = opts.alphaScale === undefined || Number.isNaN(opts.alphaScale) ? 1 : clamp01(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) {
    return;
  }
  const visFade = 1 - t * t;
  const isBright = alphaScale >= 0.99;

  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const halfAngle = clamp(halfAngleRad, 0.01, Math.PI * 0.99);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;

  if (hasInvalidProvidedBounds(opts.clipBounds)) return;
  const hasClip = hasValidBounds(opts.clipBounds);
  const loX = hasClip ? Math.min(opts.clipBounds.minX, opts.clipBounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.clipBounds.minX, opts.clipBounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.clipBounds.minY, opts.clipBounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.clipBounds.minY, opts.clipBounds.maxY) : Infinity;

  const easeOut = 1 - fade * fade;
  const curRange = Math.min(rangePx, Math.max(Math.min(8, rangePx), rangePx * (0.28 + 0.72 * easeOut)));
  const nearR = curRange * 0.08;
  const midFrontR = curRange * 0.64;
  const startAngle = angle - halfAngle;
  const endAngle = angle + halfAngle;

  // Monotonic Flash-OFF -> Flash-ON icy cryo palette (componentwise increasing RGB, WCAG >= 3.05:1 over 2x Bulwark aura;
  // [R125-2] 4-step plume macro ramp aligned to 0/1/5/50/100% preserves strict Batch 2A alpha monotonicity with 0 float/8-bit drops)
  const frostOffColor = 0x64bcd8;
  const plumeStep =
    effFlash <= 0 ? 0 : effFlash < 0.05 ? 0.25 : effFlash < 0.5 ? 0.5 : effFlash < 1 ? 0.75 : 1;
  const plumeFillColor = lerpColorHex(0x2b6e85, 0x7ee8ff, plumeStep);
  const frostColor = lerpColorHex(frostOffColor, 0x7ee8ff, effFlash);
  const coreColor = lerpColorHex(0x68bdd6, 0xe8fbff, effFlash);

  if (!isBright) {
    // [R58-F1b / R86-F2 · P1] Throttled single-layer outer cone contour: Flash-OFF locked luminance, zero dark backing,
    // zero translucent body fill, zero triangle self-overlap, ceiling <= 0.054 keeping 1x < 0.045 & 2x < 0.085 across all 57 surfaces + #FFFDF7
    const throttledAlpha = visFade * lerp(0.048, 0.054, effFlash) * clamp01(alphaScale / 0.24);
    const throtArcW = Math.min(curRange * 0.45, lerp(1.8, 2.5, effFlash) * (0.55 + 0.45 * fade));
    const arcStyle = drawArcOutlineFast(g, originX, originY, curRange, startAngle, endAngle, 6, throtArcW, frostOffColor, throttledAlpha, opts.clipBounds, true, false);
    const railEndR = curRange > 0.25 + 1e-6 ? Math.max(0.25, curRange - throtArcW) * Math.cos(halfAngle / 6) : 0;
    if (railEndR > nearR + 1e-3) {
      const throtRailW = lerp(1.4, 2.0, effFlash) * (0.55 + 0.45 * fade);
      if (typeof g.fillTriangle === 'function') {
        const rs = emitRadialRibbonFast(g, originX, originY, startAngle, nearR, railEndR, 0, throtRailW, startAngle, angle, hasClip, loX, hiX, loY, hiY, frostOffColor, throttledAlpha, arcStyle);
        emitRadialRibbonFast(g, originX, originY, endAngle, nearR, railEndR, throtRailW, 0, angle, endAngle, hasClip, loX, hiX, loY, hiY, frostOffColor, throttledAlpha, rs);
      } else {
        let segs = 0;
        segs = appendClippedSeg(BATCH2A_SEG_SCRATCH, segs, originX + Math.cos(startAngle) * nearR, originY + Math.sin(startAngle) * nearR, originX + Math.cos(startAngle) * railEndR, originY + Math.sin(startAngle) * railEndR, hasClip, loX, hiX, loY, hiY);
        segs = appendClippedSeg(BATCH2A_SEG_SCRATCH, segs, originX + Math.cos(endAngle) * nearR, originY + Math.sin(endAngle) * nearR, originX + Math.cos(endAngle) * railEndR, originY + Math.sin(endAngle) * railEndR, hasClip, loX, hiX, loY, hiY);
        strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, segs, throtRailW, frostOffColor, throttledAlpha, opts.clipBounds);
      }
    }
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);

  // 1. Translucent clipped cryo plume wedge split into strictly convex angular slices
  const sliceCount = clamp(Math.ceil((halfAngle * 2) / (Math.PI * 0.35)), 2, 6);
  const sliceStep = (halfAngle * 2) / sliceCount;
  const plumeAlpha = visFade * (0.14 + 0.004 * plumeStep);
  let plumeStyleSet = false;
  for (let s = 0; s < sliceCount; s += 1) {
    const a0 = startAngle + s * sliceStep;
    const a1 = startAngle + (s + 1) * sliceStep;
    const ca0 = Math.cos(a0);
    const sa0 = Math.sin(a0);
    const ca1 = Math.cos(a1);
    const sa1 = Math.sin(a1);
    POLY_CLIP_BUF_A[0] = originX + ca0 * nearR;
    POLY_CLIP_BUF_A[1] = originY + sa0 * nearR;
    POLY_CLIP_BUF_A[2] = originX + ca0 * curRange;
    POLY_CLIP_BUF_A[3] = originY + sa0 * curRange;
    POLY_CLIP_BUF_A[4] = originX + ca1 * curRange;
    POLY_CLIP_BUF_A[5] = originY + sa1 * curRange;
    POLY_CLIP_BUF_A[6] = originX + ca1 * nearR;
    POLY_CLIP_BUF_A[7] = originY + sa1 * nearR;
    if (
      fillClippedConvexPolyInBufA(
        g,
        4,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        plumeFillColor,
        plumeAlpha,
        plumeStyleSet,
      )
    ) {
      plumeStyleSet = true;
    }
  }

  // [R58-F4] Bright-mode unified +2.0px 0x0d1015 @ 0.75-0.76 dark backing underneath rails, arcs, jets & shards
  const railW = lerp(1.6, 2.4, effFlash) * (0.55 + 0.45 * fade);
  const leadArcW = lerp(2.4, 3.6, effFlash) * (0.55 + 0.45 * fade);
  const midArcW = lerp(1.5, 2.3, effFlash) * (0.50 + 0.50 * fade);
  const innerOffset = halfAngle * 0.36;
  const jetW = lerp(1.4, 2.2, effFlash) * (0.55 + 0.45 * fade);

  if (typeof g.fillTriangle === 'function') {
    let bs = false;
    bs = emitRadialRibbonFast(g, originX, originY, startAngle, nearR, curRange, 0, railW + 2.0, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
    bs = emitRadialRibbonFast(g, originX, originY, endAngle, nearR, curRange, railW + 2.0, 0, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
    const hbj = (jetW + 2.0) * 0.5;
    bs = emitRadialRibbonFast(g, originX, originY, angle, nearR, curRange * 0.94, hbj, hbj, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
    bs = emitRadialRibbonFast(g, originX, originY, angle - innerOffset, curRange * 0.18, curRange * 0.80, hbj, hbj, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
    emitRadialRibbonFast(g, originX, originY, angle + innerOffset, curRange * 0.18, curRange * 0.80, hbj, hbj, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
  } else {
    const cosL = Math.cos(startAngle);
    const sinL = Math.sin(startAngle);
    const cosR = Math.cos(endAngle);
    const sinR = Math.sin(endAngle);
    let backRailSegs = 0;
    backRailSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, backRailSegs, originX + cosL * nearR, originY + sinL * nearR, originX + cosL * curRange, originY + sinL * curRange, hasClip, loX, hiX, loY, hiY);
    backRailSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, backRailSegs, originX + cosR * nearR, originY + sinR * nearR, originX + cosR * curRange, originY + sinR * curRange, hasClip, loX, hiX, loY, hiY);
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, backRailSegs, railW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
    const cosC = Math.cos(angle);
    const sinC = Math.sin(angle);
    const cosIL = Math.cos(angle - innerOffset);
    const sinIL = Math.sin(angle - innerOffset);
    const cosIR = Math.cos(angle + innerOffset);
    const sinIR = Math.sin(angle + innerOffset);
    let backJetSegs = 0;
    backJetSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, backJetSegs, originX + cosC * nearR, originY + sinC * nearR, originX + cosC * (curRange * 0.94), originY + sinC * (curRange * 0.94), hasClip, loX, hiX, loY, hiY);
    backJetSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, backJetSegs, originX + cosIL * (curRange * 0.18), originY + sinIL * (curRange * 0.18), originX + cosIL * (curRange * 0.80), originY + sinIL * (curRange * 0.80), hasClip, loX, hiX, loY, hiY);
    backJetSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, backJetSegs, originX + cosIR * (curRange * 0.18), originY + sinIR * (curRange * 0.18), originX + cosIR * (curRange * 0.80), originY + sinIR * (curRange * 0.80), hasClip, loX, hiX, loY, hiY);
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, backJetSegs, jetW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
  }
  drawArcOutlineFast(g, originX, originY, curRange, startAngle, endAngle, 6, leadArcW + 2.0, 0x0d1015, backAlpha, opts.clipBounds, true);
  const midBackW = Math.min(midArcW + 2.0, Math.max(0.5, (curRange - midFrontR) * 2));
  drawArcOutlineFast(g, originX, originY, midFrontR, startAngle + halfAngle * 0.08, endAngle - halfAngle * 0.08, 5, midBackW, 0x0d1015, backAlpha, opts.clipBounds);
  const isWebGL = typeof g.fillTriangle === 'function';
  let backShardStyle = false;
  for (let i = 0; i < 5; i += 1) {
    const distJitter = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 19 + 3) * 0.06 : 0;
    const angJitter = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 31 + 7) * 0.12 : 0;
    const rDist = curRange * clamp(QUENCH_SHARD_SPEC[i * 3]! + distJitter, 0.25, 0.92);
    const angOff = halfAngle * clamp(QUENCH_SHARD_SPEC[i * 3 + 1]! + angJitter, -0.72, 0.72);
    const sx = originX + Math.cos(angle + angOff) * rDist;
    const sy = originY + Math.sin(angle + angOff) * rDist;
    const wallSinDist = rDist * Math.sin(Math.max(0.01, halfAngle - Math.abs(angOff)));
    const shardR = Math.min((2.1 + 0.9 * QUENCH_SHARD_SPEC[i * 3 + 2]!) * (0.45 + 0.55 * fade), Math.max(0.8, wallSinDist * 0.85), Math.max(0, curRange - rDist));
    if (shardR <= 0.5) continue;
    const backShardR = Math.min(shardR + 1.0, Math.max(shardR, wallSinDist * 0.96), Math.max(shardR, curRange - rDist));
    if (
      (!hasClip || isDiamondVisibleInRect(sx, sy, shardR, shardR, loX, hiX, loY, hiY)) &&
      (!isWebGL || isDiamondFastBatchEligible(sx, sy, backShardR, backShardR, hasClip, loX, hiX, loY, hiY))
    ) {
      if (!backShardStyle) { g.fillStyle(0x0d1015, backAlpha); backShardStyle = true; }
      if (hasClip) fillClippedDiamondRect(g, sx, sy, backShardR, backShardR, loX, hiX, loY, hiY);
      else fillDiamond(g, sx, sy, backShardR, backShardR);
    }
  }

  // 2. Twin flanking frost rails along startAngle and endAngle
  const railAlpha = visFade * lerp(0.86, 0.94, effFlash);
  if (typeof g.fillTriangle === 'function') {
    let railStyleSet = false;
    railStyleSet = emitRadialRibbonFast(
      g,
      originX,
      originY,
      startAngle,
      nearR,
      curRange,
      0,
      railW,
      startAngle,
      endAngle,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
      frostColor,
      railAlpha,
      railStyleSet,
    );
    emitRadialRibbonFast(
      g,
      originX,
      originY,
      endAngle,
      nearR,
      curRange,
      railW,
      0,
      startAngle,
      endAngle,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
      frostColor,
      railAlpha,
      railStyleSet,
    );
  } else {
    const cosL = Math.cos(startAngle);
    const sinL = Math.sin(startAngle);
    const cosR = Math.cos(endAngle);
    const sinR = Math.sin(endAngle);
    let railSegs = 0;
    railSegs = appendClippedSeg(
      BATCH2A_SEG_SCRATCH,
      railSegs,
      originX + cosL * nearR,
      originY + sinL * nearR,
      originX + cosL * curRange,
      originY + sinL * curRange,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    railSegs = appendClippedSeg(
      BATCH2A_SEG_SCRATCH,
      railSegs,
      originX + cosR * nearR,
      originY + sinR * nearR,
      originX + cosR * curRange,
      originY + sinR * curRange,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, railSegs, railW, frostColor, railAlpha, opts.clipBounds);
  }

  // 3. Two stepped crystalline arc fronts (leading & trailing) via zero-strokePath annular ribbons
  drawArcOutlineFast(
    g,
    originX,
    originY,
    curRange,
    startAngle,
    endAngle,
    6,
    leadArcW,
    frostColor,
    visFade * lerp(0.88, 0.98, effFlash),
    opts.clipBounds,
    true,
  );
  drawArcOutlineFast(
    g,
    originX,
    originY,
    midFrontR,
    startAngle + halfAngle * 0.08,
    endAngle - halfAngle * 0.08,
    5,
    midArcW,
    coreColor,
    visFade * lerp(0.84, 0.94, effFlash),
    opts.clipBounds,
  );

  // 4. Central cryo jet plume (center spine + twin inner pressure streams)
  const jetAlpha = visFade * lerp(0.84, 0.96, effFlash);
  if (typeof g.fillTriangle === 'function') {
    const halfJetW = jetW * 0.5;
    let jetStyleSet = false;
    jetStyleSet = emitRadialRibbonFast(
      g,
      originX,
      originY,
      angle,
      nearR,
      curRange * 0.94,
      halfJetW,
      halfJetW,
      startAngle,
      endAngle,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
      coreColor,
      jetAlpha,
      jetStyleSet,
    );
    jetStyleSet = emitRadialRibbonFast(
      g,
      originX,
      originY,
      angle - innerOffset,
      curRange * 0.18,
      curRange * 0.80,
      halfJetW,
      halfJetW,
      startAngle,
      endAngle,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
      coreColor,
      jetAlpha,
      jetStyleSet,
    );
    emitRadialRibbonFast(
      g,
      originX,
      originY,
      angle + innerOffset,
      curRange * 0.18,
      curRange * 0.80,
      halfJetW,
      halfJetW,
      startAngle,
      endAngle,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
      coreColor,
      jetAlpha,
      jetStyleSet,
    );
  } else {
    const cosC = Math.cos(angle);
    const sinC = Math.sin(angle);
    const cosIL = Math.cos(angle - innerOffset);
    const sinIL = Math.sin(angle - innerOffset);
    const cosIR = Math.cos(angle + innerOffset);
    const sinIR = Math.sin(angle + innerOffset);
    let jetSegs = 0;
    jetSegs = appendClippedSeg(
      BATCH2A_SEG_SCRATCH,
      jetSegs,
      originX + cosC * nearR,
      originY + sinC * nearR,
      originX + cosC * (curRange * 0.94),
      originY + sinC * (curRange * 0.94),
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    jetSegs = appendClippedSeg(
      BATCH2A_SEG_SCRATCH,
      jetSegs,
      originX + cosIL * (curRange * 0.18),
      originY + sinIL * (curRange * 0.18),
      originX + cosIL * (curRange * 0.80),
      originY + sinIL * (curRange * 0.80),
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    jetSegs = appendClippedSeg(
      BATCH2A_SEG_SCRATCH,
      jetSegs,
      originX + cosIR * (curRange * 0.18),
      originY + sinIR * (curRange * 0.18),
      originX + cosIR * (curRange * 0.80),
      originY + sinIR * (curRange * 0.80),
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, jetSegs, jetW, coreColor, jetAlpha, opts.clipBounds);
  }

  // 5. Icy diamond frost shards dispersed deterministically inside the cone
  const shardAlpha = visFade * lerp(0.84, 0.98, effFlash);
  let shardStyleSet = false;
  for (let i = 0; i < 5; i += 1) {
    const baseDistFrac = QUENCH_SHARD_SPEC[i * 3]!;
    const baseAngFrac = QUENCH_SHARD_SPEC[i * 3 + 1]!;
    const sizeScale = QUENCH_SHARD_SPEC[i * 3 + 2]!;
    const distJitter = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 19 + 3) * 0.06 : 0;
    const angJitter = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 31 + 7) * 0.12 : 0;
    const distFrac = clamp(baseDistFrac + distJitter, 0.25, 0.92);
    const angFrac = clamp(baseAngFrac + angJitter, -0.72, 0.72);
    const rDist = curRange * distFrac;
    const angOff = halfAngle * angFrac;
    const shardAngle = angle + angOff;
    const sx = originX + Math.cos(shardAngle) * rDist;
    const sy = originY + Math.sin(shardAngle) * rDist;
    const rawShardR = (2.1 + 0.9 * sizeScale) * (0.45 + 0.55 * fade);
    const coneWallClearance = rDist * Math.sin(Math.max(0.01, halfAngle - Math.abs(angOff))) * 0.85;
    const shardR = Math.min(rawShardR, Math.max(0.8, coneWallClearance), Math.max(0, curRange - rDist));
    if (shardR <= 0.5) {
      continue;
    }
    shardStyleSet = fillClippedCenteredDiamond(
      g,
      sx,
      sy,
      shardR,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
      coreColor,
      shardAlpha,
      shardStyleSet,
    );
  }
}

/** #37 焦域油气爆: secondary fuel-air thermobaric ignition ring with scorched dark-amber inner core, twin concentric octagonal rings & 6 radial ignition streaks. */
export function drawFuelAirDetonation(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  radiusPx: number,
  progress: number,
  opts: FuelAirDetonationOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(radiusPx) ||
    !Number.isFinite(progress)
  ) {
    return;
  }
  if (opts.clipBounds !== undefined && !hasValidBounds(opts.clipBounds)) {
    return;
  }
  const t = clamp01(progress);
  const fade = 1 - t;
  const alphaScale = opts.alphaScale === undefined || Number.isNaN(opts.alphaScale) ? 1 : clamp01(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) {
    return;
  }
  const baseFade = 1 - t * t;
  const visFade = baseFade * alphaScale;
  const isBright = alphaScale >= 0.99;

  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;

  if (hasInvalidProvidedBounds(opts.clipBounds)) return;
  const hasClip = hasValidBounds(opts.clipBounds);
  const loX = hasClip ? Math.min(opts.clipBounds.minX, opts.clipBounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.clipBounds.minX, opts.clipBounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.clipBounds.minY, opts.clipBounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.clipBounds.minY, opts.clipBounds.maxY) : Infinity;

  const easeOut = 1 - fade * fade;
  const outerR = Math.min(radiusPx, Math.max(Math.min(6, radiusPx), radiusPx * (0.30 + 0.70 * easeOut)));
  const innerR = outerR * 0.68;
  const coreR = outerR * (0.48 - 0.14 * t);
  const phase = Math.PI / 8 + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, 5) * 0.22 : 0);

  // Monotonic Flash-OFF -> Flash-ON thermobaric amber-crimson palette (4 macro steps aligned to 0/1/5/50/100% with
  // ΔR>=15, ΔG>=6, ΔB>=2 vs Δalpha=+0.001 so every channel strictly rises across every progress in [0,1) & every surface, 0 float/8-bit drops)
  const scorchStep =
    effFlash <= 0 ? 0 : effFlash < 0.05 ? 0.25 : effFlash < 0.5 ? 0.5 : effFlash < 1 ? 0.75 : 1;
  const scorchColor = lerpColorHex(0x4d2210, 0x8c3c18, scorchStep);
  const outerOffColor = 0xf69248;
  const outerRingColor = lerpColorHex(outerOffColor, 0xffb86e, effFlash);
  const innerGlowColor = lerpColorHex(0xdca244, 0xffe082, effFlash);

  if (!isBright) {
    // [R58-F1b / R82-F3 / R86-F2 · P1] Throttled single-layer outer shock contour: Flash-OFF locked luminance, zero dark backing,
    // zero scorched/ember body fill, zero inner ring/streak overlap, keeping 1x < 0.045 & 2x < 0.085 across all 57 surfaces + #FFFDF7
    const throttledAlpha = baseFade * Math.min(lerp(0.042, 0.048, effFlash), alphaScale * lerp(0.21, 0.24, effFlash));
    const throtOuterW = Math.min(outerR * 0.45, lerp(2.2, 3.0, effFlash) * (0.52 + 0.48 * fade));
    drawArcOutlineFast(
      g,
      cx,
      cy,
      outerR,
      phase,
      phase + TWO_PI,
      12,
      throtOuterW,
      outerOffColor,
      throttledAlpha,
      opts.clipBounds,
      true,
    );
    return;
  }

  // 1. Scorched dark-amber inner core (clipped octagon via Sutherland-Hodgman + fillTriangle)
  const octStep = TWO_PI / 8;
  for (let i = 0; i < 8; i += 1) {
    const a = phase + i * octStep;
    POLY_CLIP_BUF_A[i * 2] = cx + Math.cos(a) * coreR;
    POLY_CLIP_BUF_A[i * 2 + 1] = cy + Math.sin(a) * coreR;
  }
  fillClippedConvexPolyInBufA(
    g,
    8,
    hasClip,
    loX,
    hiX,
    loY,
    hiY,
    scorchColor,
    visFade * (0.32 + 0.004 * scorchStep),
    false,
  );

  // Tighter central ignition ember octagon inside scorched core
  const emberCoreR = coreR * 0.46;
  const innerPhase = phase + Math.PI / 8;
  for (let i = 0; i < 8; i += 1) {
    const a = innerPhase + i * octStep;
    POLY_CLIP_BUF_A[i * 2] = cx + Math.cos(a) * emberCoreR;
    POLY_CLIP_BUF_A[i * 2 + 1] = cy + Math.sin(a) * emberCoreR;
  }
  fillClippedConvexPolyInBufA(
    g,
    8,
    hasClip,
    loX,
    hiX,
    loY,
    hiY,
    outerRingColor,
    visFade * lerp(0.36, 0.64, effFlash),
    false,
  );

  // 2. Twin concentric octagonal expansion rings via zero-strokePath annular ribbons (+2.0px 0x0d1015 @ 0.75-0.76 bright backing [R58-F4])
  const detailScale = resolveSecondaryDetailScale(opts.secondaryDetailScale);
  const outerRingW = resolveTransientFxStrokeWidth(
    lerp(2.8, 4.4, effFlash) * (0.52 + 0.48 * fade),
    opts.strokeWidthScale,
  );
  const innerRingW = resolveTransientFxStrokeWidth(
    lerp(1.8, 2.8, effFlash) * (0.50 + 0.50 * fade),
    opts.strokeWidthScale,
  );
  const streakCount = detailScale >= 1 ? 6 : Math.max(3, Math.round(6 * detailScale));
  const streakStep = TWO_PI / streakCount;
  const streakInnerR = innerR * 0.48;
  const streakW = resolveTransientFxStrokeWidth(
    lerp(1.6, 2.5, effFlash) * (0.55 + 0.45 * fade),
    opts.strokeWidthScale,
  );
  const streakAlpha = visFade * lerp(0.88, 0.96, effFlash);
  if (isBright) {
    drawArcOutlineFast(g, cx, cy, outerR, phase, phase + TWO_PI, 8, outerRingW + 2.0, 0x0d1015, backAlpha, opts.clipBounds, true);
    const innerBackW = Math.min(innerRingW + 2.0, Math.max(0.5, (outerR - innerR) * 2));
    drawArcOutlineFast(g, cx, cy, innerR, innerPhase, innerPhase + TWO_PI, 8, innerBackW, 0x0d1015, backAlpha, opts.clipBounds);
    if (typeof g.fillTriangle === 'function') {
      const hbs = (streakW + 2.0) * 0.5;
      let bs = false;
      for (let i = 0; i < streakCount; i += 1) {
        const a = phase + i * streakStep + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 17 + 11) * 0.08 : 0);
        bs = emitRadialRibbonFast(g, cx, cy, a, streakInnerR, outerR * ((i & 1) === 0 ? 0.98 : 0.90), hbs, hbs, a - Math.PI * 0.12, a + Math.PI * 0.12, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
      }
    } else {
      let backStreakSegs = 0;
      const backStreakMaxR = Math.max(streakInnerR, outerR - (streakW + 2.0) * 0.5);
      for (let i = 0; i < streakCount; i += 1) {
        const jitter = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 17 + 11) * 0.08 : 0;
        const a = phase + i * streakStep + jitter;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const streakOuterR = Math.min(outerR * ((i & 1) === 0 ? 0.98 : 0.90), backStreakMaxR);
        backStreakSegs = appendClippedSeg(
          BATCH2A_SEG_SCRATCH,
          backStreakSegs,
          cx + ca * streakInnerR,
          cy + sa * streakInnerR,
          cx + ca * streakOuterR,
          cy + sa * streakOuterR,
          hasClip,
          loX,
          hiX,
          loY,
          hiY,
        );
      }
      strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, backStreakSegs, streakW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
    }
  }
  drawArcOutlineFast(
    g,
    cx,
    cy,
    outerR,
    phase,
    phase + TWO_PI,
    8,
    outerRingW,
    outerRingColor,
    visFade * lerp(0.90, 0.98, effFlash),
    opts.clipBounds,
    true,
  );
  drawArcOutlineFast(
    g,
    cx,
    cy,
    innerR,
    innerPhase,
    innerPhase + TWO_PI,
    8,
    innerRingW,
    innerGlowColor,
    visFade * lerp(0.88, 0.96, effFlash),
    opts.clipBounds,
  );

  // 3. Radial ignition pressure streaks strictly inside [0, outerR] & clipped to clipBounds (6 -> 3 under peak congestion)
  if (typeof g.fillTriangle === 'function') {
    const halfStreakW = streakW * 0.5;
    let streakStyleSet = false;
    for (let i = 0; i < streakCount; i += 1) {
      const jitter = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 17 + 11) * 0.08 : 0;
      const a = phase + i * streakStep + jitter;
      const streakOuterR = outerR * ((i & 1) === 0 ? 0.98 : 0.90);
      streakStyleSet = emitRadialRibbonFast(
        g,
        cx,
        cy,
        a,
        streakInnerR,
        streakOuterR,
        halfStreakW,
        halfStreakW,
        a - Math.PI * 0.12,
        a + Math.PI * 0.12,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        innerGlowColor,
        streakAlpha,
        streakStyleSet,
      );
    }
  } else {
    let streakSegs = 0;
    const fgStreakMaxR = Math.max(streakInnerR, outerR - (isBright ? (streakW + 2.0) * 0.5 : streakW * 0.5));
    for (let i = 0; i < streakCount; i += 1) {
      const jitter = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 17 + 11) * 0.08 : 0;
      const a = phase + i * streakStep + jitter;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const streakOuterR = Math.min(outerR * ((i & 1) === 0 ? 0.98 : 0.90), fgStreakMaxR);
      streakSegs = appendClippedSeg(
        BATCH2A_SEG_SCRATCH,
        streakSegs,
        cx + ca * streakInnerR,
        cy + sa * streakInnerR,
        cx + ca * streakOuterR,
        cy + sa * streakOuterR,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
      );
    }
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, streakSegs, streakW, innerGlowColor, streakAlpha, opts.clipBounds);
  }
}

/** #43 痛觉铁链: taut molten-amber & electric-yellow double-strand chain tether with alternating zigzag chain-link chevrons & unclipped endpoint anchor diamonds. */
export function drawPainShackleTether(
  g: ProceduralGraphicsLike,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  tensionRatio: number,
  timeSec: number,
  opts: PainShackleTetherOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(ax) ||
    !isSafeCardCoord(ay) ||
    !isSafeCardCoord(bx) ||
    !isSafeCardCoord(by)
  ) {
    return;
  }
  if (opts.clipBounds !== undefined && !hasValidBounds(opts.clipBounds)) {
    return;
  }
  const baseAlpha =
    opts.alpha === undefined ? 1 : Number.isFinite(opts.alpha) ? clamp01(opts.alpha) : 0;
  if (baseAlpha <= 0) {
    return;
  }

  const tension = Number.isFinite(tensionRatio) ? clamp01(tensionRatio) : 0;
  const safeTimeSec = sanitizePhaseTimeSec(timeSec);
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);

  if (hasInvalidProvidedBounds(opts.clipBounds)) return;
  const hasClip = hasValidBounds(opts.clipBounds);
  const loX = hasClip ? Math.min(opts.clipBounds.minX, opts.clipBounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.clipBounds.minX, opts.clipBounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.clipBounds.minY, opts.clipBounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.clipBounds.minY, opts.clipBounds.maxY) : Infinity;

  const endpointAInside = !hasClip || (ax >= loX && ax <= hiX && ay >= loY && ay <= hiY);
  const endpointBInside = !hasClip || (bx >= loX && bx <= hiX && by >= loY && by <= hiY);

  let sx = ax;
  let sy = ay;
  let ex = bx;
  let ey = by;
  if (hasClip) {
    if (!clipSegmentToRect(sx, sy, ex, ey, loX, hiX, loY, hiY)) {
      return;
    }
    sx = CLIP_SEG_SCRATCH[0]!;
    sy = CLIP_SEG_SCRATCH[1]!;
    ex = CLIP_SEG_SCRATCH[2]!;
    ey = CLIP_SEG_SCRATCH[3]!;
  }

  // Strictly below 2.0 Hz (WCAG 2.1 SC 2.3.1); Flash-OFF or reducedMotion keeps pulse01 = 0 (zero flicker/pulse)
  const pulse01 =
    opts.reducedMotion === true ? 0 : 0.5 + 0.5 * Math.sin(safeTimeSec * 1.4 * TWO_PI);

  // Monotonic Flash-OFF -> Flash-ON molten-amber & electric-yellow chain colors (Flash-OFF rawL < 0.55; WCAG >= 3.91:1 over Pass-0 across #22262e..#FFFDF7)
  const strandOff = lerpColorHex(0xf2a43c, 0xf6b048, tension);
  const strandOn = lerpColorHex(0xf8b654, 0xffca68, tension);
  const strandColor = lerpColorHex(strandOff, strandOn, effFlash);

  const coreOff = lerpColorHex(0xd4bc46, 0xd8c24c, tension);
  const coreOn = lerpColorHex(0xf6e270, 0xfff6a8, tension);
  const coreColor = lerpColorHex(coreOff, coreOn, clamp01(effFlash * (0.85 + 0.15 * pulse01)));

  const pulseAlphaBoost = effFlash * (0.03 + 0.04 * tension) * pulse01;
  const backAlpha = baseAlpha * lerp(0.78, 0.82, effFlash);
  const outerAlpha =
    baseAlpha * clamp01(lerp(0.86 + 0.03 * tension, 0.89 + 0.03 * tension, effFlash) + pulseAlphaBoost);
  const coreAlpha =
    baseAlpha * clamp01(lerp(0.88 + 0.03 * tension, 0.90 + 0.03 * tension, effFlash) + pulseAlphaBoost);
  const anchorAlpha =
    baseAlpha * clamp01(lerp(0.80 + 0.06 * tension, 0.88 + 0.06 * tension, effFlash) + effFlash * 0.05 * pulse01);

  const outerNodeR = lerp(4.0, 4.8, tension);
  const innerNodeR = lerp(2.4, 3.2, tension);
  const backNodeR = outerNodeR + 1.0;

  const dx = ex - sx;
  const dy = ey - sy;
  const dist = Math.hypot(dx, dy);
  if (!Number.isFinite(dist)) {
    return;
  }

  if (dist < 1e-3) {
    // Only render single anchor point when input endpoints were genuinely coincident inside clipBounds
    if (Math.hypot(bx - ax, by - ay) >= 1e-3 || !endpointAInside) {
      return;
    }
    fillClippedCenteredDiamond(g, sx, sy, backNodeR, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha);
    fillClippedCenteredDiamond(g, sx, sy, outerNodeR, hasClip, loX, hiX, loY, hiY, strandColor, outerAlpha);
    fillClippedCenteredDiamond(g, sx, sy, innerNodeR, hasClip, loX, hiX, loY, hiY, coreColor, anchorAlpha);
    return;
  }

  const nx = -dy / dist;
  const ny = dx / dist;

  // Prepare twin parallel strands & zigzag chain-link vertices in preallocated scratch buffers
  const railSep = lerp(2.8, 1.8, tension);
  let strandSegs = 0;
  strandSegs = appendClippedSeg(
    BATCH2A_SEG_SCRATCH,
    strandSegs,
    sx + nx * railSep,
    sy + ny * railSep,
    ex + nx * railSep,
    ey + ny * railSep,
    hasClip,
    loX,
    hiX,
    loY,
    hiY,
  );
  strandSegs = appendClippedSeg(
    BATCH2A_SEG_SCRATCH,
    strandSegs,
    sx - nx * railSep,
    sy - ny * railSep,
    ex - nx * railSep,
    ey - ny * railSep,
    hasClip,
    loX,
    hiX,
    loY,
    hiY,
  );

  const linkCount = clamp(Math.round(dist / 16), 3, SHACKLE_MAX_LINKS);
  const amp = Math.min(7.5, Math.max(1.8, dist * 0.085)) * lerp(1.0, 0.68, tension);
  SHACKLE_SCRATCH_XY[0] = sx;
  SHACKLE_SCRATCH_XY[1] = sy;
  for (let i = 1; i < linkCount; i += 1) {
    const u = i / linkCount;
    const env = Math.min(1, Math.sin(u * Math.PI) * 1.65);
    const altSign = (i & 1) === 0 ? 1 : -1;
    let vx = sx + dx * u + nx * (altSign * amp * env);
    let vy = sy + dy * u + ny * (altSign * amp * env);
    if (hasClip) {
      vx = clamp(vx, loX, hiX);
      vy = clamp(vy, loY, hiY);
    }
    SHACKLE_SCRATCH_XY[i * 2] = vx;
    SHACKLE_SCRATCH_XY[i * 2 + 1] = vy;
  }
  SHACKLE_SCRATCH_XY[linkCount * 2] = ex;
  SHACKLE_SCRATCH_XY[linkCount * 2 + 1] = ey;

  const strandW = lerp(1.9, 2.7, effFlash) * (0.9 + 0.25 * tension);
  const coreW = lerp(1.4, 2.1, effFlash) * (0.9 + 0.2 * tension);
  const zigzagW = lerp(1.3, 2.0, effFlash) * (0.9 + 0.25 * tension);

  // Pass 0 [R71-F1]: +2.0px 0x0d1015 @ baseAlpha * lerp(0.78, 0.82, effFlash) dark backing strictly BEFORE ALL foreground strands, core, zigzag & anchor diamonds
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, strandSegs, strandW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
  drawSegmentQuadFast(g, sx, sy, ex, ey, coreW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
  drawPolylineFast(g, SHACKLE_SCRATCH_XY, linkCount + 1, zigzagW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
  let backDiamStyle = false;
  if (endpointAInside) {
    backDiamStyle = fillClippedCenteredDiamond(g, sx, sy, backNodeR, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backDiamStyle);
  }
  if (endpointBInside) {
    fillClippedCenteredDiamond(g, ex, ey, backNodeR, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backDiamStyle);
  }

  // 1. Twin parallel molten-amber chain strands (tighten inward as tensionRatio approaches 1)
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, strandSegs, strandW, strandColor, outerAlpha, opts.clipBounds);

  // 2. Clipped central segment core
  drawSegmentQuadFast(g, sx, sy, ex, ey, coreW, coreColor, coreAlpha, opts.clipBounds);

  // 3. Deterministic alternating zigzag chain-link chevrons
  drawPolylineFast(g, SHACKLE_SCRATCH_XY, linkCount + 1, zigzagW, coreColor, coreAlpha, opts.clipBounds);

  // 4. Small clamped anchor diamonds strictly for endpoints that lie inside clipBounds
  let outerDiamStyle = false;
  if (endpointAInside) {
    outerDiamStyle = fillClippedCenteredDiamond(g, sx, sy, outerNodeR, hasClip, loX, hiX, loY, hiY, strandColor, outerAlpha, outerDiamStyle);
  }
  if (endpointBInside) {
    fillClippedCenteredDiamond(g, ex, ey, outerNodeR, hasClip, loX, hiX, loY, hiY, strandColor, outerAlpha, outerDiamStyle);
  }
  let innerDiamStyle = false;
  if (endpointAInside) {
    innerDiamStyle = fillClippedCenteredDiamond(g, sx, sy, innerNodeR, hasClip, loX, hiX, loY, hiY, coreColor, anchorAlpha, innerDiamStyle);
  }
  if (endpointBInside) {
    fillClippedCenteredDiamond(g, ex, ey, innerNodeR, hasClip, loX, hiX, loY, hiY, coreColor, anchorAlpha, innerDiamStyle);
  }
}

/** #50 破罩反震壁: heavy upward-sweeping 180-degree semicircular teal-gold defensive shock front with thick leading impact arc, trailing echo arc & 5 upward kinetic struts. */
export function drawBulwarkSlamRing(
  g: ProceduralGraphicsLike,
  originX: number,
  originY: number,
  maxRadiusPx: number,
  progress: number,
  opts: BulwarkSlamRingOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(originX) ||
    !isSafeCardCoord(originY) ||
    !isSafeCardRadius(maxRadiusPx) ||
    !Number.isFinite(progress)
  ) {
    return;
  }
  if (opts.clipBounds !== undefined && !hasValidBounds(opts.clipBounds)) {
    return;
  }
  const t = clamp01(progress);
  const fade = 1 - t;
  const alphaScale = opts.alphaScale === undefined || Number.isNaN(opts.alphaScale) ? 1 : clamp01(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) {
    return;
  }
  const visFade = 1 - t * t;
  const isBright = alphaScale >= 0.99;

  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  if (hasInvalidProvidedBounds(opts.clipBounds)) return;
  const hasClip = hasValidBounds(opts.clipBounds);
  const loX = hasClip ? Math.min(opts.clipBounds.minX, opts.clipBounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.clipBounds.minX, opts.clipBounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.clipBounds.minY, opts.clipBounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.clipBounds.minY, opts.clipBounds.maxY) : Infinity;

  const easeOut = 1 - fade * fade;
  const leadR = Math.min(maxRadiusPx, Math.max(Math.min(10, maxRadiusPx), maxRadiusPx * (0.18 + 0.82 * easeOut)));
  const echoR = leadR * 0.72;
  const strutInnerR = leadR * 0.24;

  // Monotonic Flash-OFF -> Flash-ON teal-gold defensive palette (componentwise increasing RGB, WCAG >= 3.05:1 over 2x Bulwark aura)
  const tealOffColor = 0x4cc4ae;
  const tealColor = lerpColorHex(tealOffColor, 0x52e0c8, effFlash);
  const goldColor = lerpColorHex(0xc9a848, 0xf8d264, effFlash);

  if (!isBright) {
    // [R58-F1b / R86-F2 · P1] Throttled single-layer outer semicircle ring: Flash-OFF locked luminance, zero dark backing,
    // zero triangle self-overlap, ceiling <= 0.054 keeping 1x < 0.045 & 2x < 0.085 across all 57 surfaces + #FFFDF7
    const throttledAlpha = visFade * lerp(0.048, 0.054, effFlash) * clamp01(alphaScale / 0.24);
    drawArcOutlineFast(g, originX, originY, leadR, -Math.PI, 0, 16, lerp(2.4, 3.2, effFlash) * (0.55 + 0.45 * fade), tealOffColor, throttledAlpha, opts.clipBounds, true);
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const leadTealW = lerp(4.0, 5.8, effFlash) * (0.55 + 0.45 * fade);
  const leadGoldW = lerp(1.8, 2.8, effFlash) * (0.55 + 0.45 * fade);
  const echoW = lerp(2.0, 3.0, effFlash) * (0.50 + 0.50 * fade);
  const strutW = lerp(1.7, 2.6, effFlash) * (0.55 + 0.45 * fade);

  // [R58-F4] Bright-mode unified +2.0px 0x0d1015 @ 0.75-0.76 dark backing before leading arc, echo arc & kinetic struts
  drawArcOutlineFast(g, originX, originY, leadR, -Math.PI, 0, 16, leadTealW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
  drawArcOutlineFast(g, originX, originY, echoR, -Math.PI, 0, 12, echoW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
  if (typeof g.fillTriangle === 'function') {
    const hbs = (strutW + 2.0) * 0.5;
    let bs = false;
    for (let i = 0; i < 5; i += 1) {
      bs = emitRadialRibbonFast(g, originX, originY, BULWARK_STRUT_ANGLES[i]!, strutInnerR, leadR * BULWARK_STRUT_SPEC[i * 3 + 2]!, hbs, hbs, -Math.PI, 0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
    }
  } else {
    let backStrutSegs = 0;
    for (let i = 0; i < 5; i += 1) {
      const ca = BULWARK_STRUT_SPEC[i * 3]!;
      const sa = BULWARK_STRUT_SPEC[i * 3 + 1]!;
      const rOuter = leadR * BULWARK_STRUT_SPEC[i * 3 + 2]!;
      backStrutSegs = appendClippedSeg(
        BATCH2A_SEG_SCRATCH,
        backStrutSegs,
        originX + ca * strutInnerR,
        originY + sa * strutInnerR,
        originX + ca * rOuter,
        originY + sa * rOuter,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
      );
    }
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, backStrutSegs, strutW + 2.0, 0x0d1015, backAlpha, opts.clipBounds);
  }

  // 1. Thick leading upward semicircular impact arc (-PI..0) + crisp gold impact rim
  drawArcOutlineFast(
    g,
    originX,
    originY,
    leadR,
    -Math.PI,
    0,
    16,
    leadTealW,
    tealColor,
    visFade * lerp(0.86, 0.96, effFlash),
    opts.clipBounds,
  );
  drawArcOutlineFast(
    g,
    originX,
    originY,
    leadR,
    -Math.PI * 0.94,
    -Math.PI * 0.06,
    14,
    leadGoldW,
    goldColor,
    visFade * lerp(0.88, 0.98, effFlash),
    opts.clipBounds,
  );

  // 2. Trailing secondary echo arc (-PI..0)
  drawArcOutlineFast(
    g,
    originX,
    originY,
    echoR,
    -Math.PI,
    0,
    12,
    echoW,
    tealColor,
    visFade * lerp(0.84, 0.92, effFlash),
    opts.clipBounds,
  );

  // 3. Five upward radial kinetic struts strictly in (-PI, 0) & clipped to clipBounds
  const strutAlpha = visFade * lerp(0.88, 0.96, effFlash);
  if (typeof g.fillTriangle === 'function') {
    const halfStrutW = strutW * 0.5;
    let strutStyleSet = false;
    for (let i = 0; i < 5; i += 1) {
      const a = BULWARK_STRUT_ANGLES[i]!;
      const outerScale = BULWARK_STRUT_SPEC[i * 3 + 2]!;
      const rOuter = leadR * outerScale;
      strutStyleSet = emitRadialRibbonFast(
        g,
        originX,
        originY,
        a,
        strutInnerR,
        rOuter,
        halfStrutW,
        halfStrutW,
        -Math.PI,
        0,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
        goldColor,
        strutAlpha,
        strutStyleSet,
      );
    }
  } else {
    let strutSegs = 0;
    for (let i = 0; i < 5; i += 1) {
      const ca = BULWARK_STRUT_SPEC[i * 3]!;
      const sa = BULWARK_STRUT_SPEC[i * 3 + 1]!;
      const outerScale = BULWARK_STRUT_SPEC[i * 3 + 2]!;
      const rOuter = leadR * outerScale;
      strutSegs = appendClippedSeg(
        BATCH2A_SEG_SCRATCH,
        strutSegs,
        originX + ca * strutInnerR,
        originY + sa * strutInnerR,
        originX + ca * rOuter,
        originY + sa * rOuter,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
      );
    }
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, strutSegs, strutW, goldColor, strutAlpha, opts.clipBounds);
  }
}

// ---------------------------------------------------------------------------
// Batch 2B Clipped Battlefield FX (#24 Furnace Blast, #30 Slipstream, #38 Resonance Crater, #44 Capacitor Strike, #57 Slag Mine Stake)
// ---------------------------------------------------------------------------

function fillClippedOctagon(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  phase: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
  color: number,
  alpha: number,
  styleSet = false,
): boolean {
  if (!Number.isFinite(r) || r <= 1e-6) return styleSet;
  const step = TWO_PI / 8;
  for (let i = 0; i < 8; i += 1) {
    const a = phase + i * step;
    POLY_CLIP_BUF_A[i * 2] = cx + Math.cos(a) * r;
    POLY_CLIP_BUF_A[i * 2 + 1] = cy + Math.sin(a) * r;
  }
  return fillClippedConvexPolyInBufA(g, 8, hasClip, loX, hiX, loY, hiY, color, alpha, styleSet);
}

function fillClippedQuad(
  g: ProceduralGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
  color: number,
  alpha: number,
  styleSet: boolean,
): boolean {
  POLY_CLIP_BUF_A[0] = x0;
  POLY_CLIP_BUF_A[1] = y0;
  POLY_CLIP_BUF_A[2] = x1;
  POLY_CLIP_BUF_A[3] = y1;
  POLY_CLIP_BUF_A[4] = x2;
  POLY_CLIP_BUF_A[5] = y2;
  POLY_CLIP_BUF_A[6] = x3;
  POLY_CLIP_BUF_A[7] = y3;
  return fillClippedConvexPolyInBufA(g, 4, hasClip, loX, hiX, loY, hiY, color, alpha, styleSet);
}

function fillClippedCenteredDiamond(
  g: ProceduralGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
  color: number,
  alpha: number,
  styleSet = false,
): boolean {
  if (
    !g ||
    !isSafeCardCoord(cx) ||
    !isSafeCardCoord(cy) ||
    !isSafeCardRadius(r) ||
    r <= 1e-6 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return styleSet;
  }
  const webgl = typeof g.fillTriangle === 'function';
  if (hasClip) {
    if (isDiamondVisibleInRect(cx, cy, r, r, loX, hiX, loY, hiY)) {
      if (webgl && !isDiamondFastBatchEligible(cx, cy, r, r, true, loX, hiX, loY, hiY)) {
        return styleSet;
      }
      if (!styleSet) g.fillStyle(color, alpha);
      fillClippedDiamondRect(g, cx, cy, r, r, loX, hiX, loY, hiY);
      return true;
    }
    return styleSet;
  }
  if (webgl && !isDiamondFastBatchEligible(cx, cy, r, r, false, loX, hiX, loY, hiY)) {
    return styleSet;
  }
  if (!styleSet) g.fillStyle(color, alpha);
  fillDiamond(g, cx, cy, r, r);
  return true;
}

/** #24 窑压蓄爆膛: molten slag shock ring + radial furnace pressure wedges scaling cleanly by stacks (1..5) and progress (0..1), clipped to bounds. */
export function drawFurnaceOverpressureBlast(
  g: ProceduralGraphicsLike,
  opts: FurnaceOverpressureBlastOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x) ||
    !isSafeCardCoord(opts.y) ||
    !isSafeCardRadius(opts.radiusPx) ||
    !Number.isFinite(opts.progress)
  ) {
    return;
  }
  if (opts.bounds !== undefined && !hasValidBounds(opts.bounds)) {
    return;
  }
  const t = clamp01(opts.progress);
  const fade = 1 - t;
  const alphaScale = opts.alphaScale === undefined || Number.isNaN(opts.alphaScale) ? 1 : clamp01(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;
  const visFade = 1 - t * t;
  const isBright = alphaScale >= 0.99;
  const safeStacks = Number.isFinite(opts.stacks) ? clamp(Math.floor(opts.stacks), 1, 5) : 1;
  const stackRatio = (safeStacks - 1) * 0.25;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;

  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = hasValidBounds(opts.bounds);
  const loX = hasClip ? Math.min(opts.bounds.minX, opts.bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.bounds.minX, opts.bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.bounds.minY, opts.bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.bounds.minY, opts.bounds.maxY) : Infinity;

  const easeOut = 1 - fade * fade;
  const outerR = Math.min(opts.radiusPx, Math.max(Math.min(6, opts.radiusPx), opts.radiusPx * (0.28 + 0.72 * easeOut)));
  const innerR = outerR * (0.56 + 0.08 * stackRatio);
  const coreR = outerR * (0.36 + 0.10 * stackRatio) * (1 - 0.24 * t);
  const phase = Math.PI / 8 + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, 11) * 0.2 : 0);

  // Monotonic thermal slag palette (WCAG >= 3.25:1 vs #22262e across all Flash levels; Flash-OFF lum < 0.55)
  const scorchColor = lerpColorHex(0x562412, 0x943b1a, effFlash);
  const ringOffColor = lerpColorHex(0xf2863a, 0xf89446, stackRatio);
  const ringColor = lerpColorHex(ringOffColor, lerpColorHex(0xffab5a, 0xffc676, stackRatio), effFlash);
  const wedgeColor = lerpColorHex(lerpColorHex(0xe8a044, 0xf2b050, stackRatio), lerpColorHex(0xffd47a, 0xffeaa2, stackRatio), effFlash);

  if (!isBright) {
    // [R51-X1/R53-D1/R56-D2/R86-F2] Throttled single-layer contour: Flash-OFF locked luminance, zero dark backing,
    // tightened ceiling (0.044) keeping 1x < 0.045 & 2x < 0.085 across all 57 surfaces + #FFFDF7
    const throttleNorm = clamp01(alphaScale / 0.24);
    const throttledAlpha = visFade * lerp(0.038, 0.044, effFlash) * throttleNorm;
    drawArcOutlineFast(
      g,
      opts.x,
      opts.y,
      outerR,
      phase,
      phase + TWO_PI,
      12,
      lerp(2.0 + 0.6 * stackRatio, 2.8 + 0.8 * stackRatio, effFlash) * (0.52 + 0.48 * fade),
      ringOffColor,
      throttledAlpha,
      opts.bounds,
      true,
    );
    return;
  }

  // 1. Translucent molten slag scorch bed underneath Pass-0 dark backing (constant alpha prevents dark-wash luminance drop as Flash rises)
  fillClippedOctagon(g, opts.x, opts.y, coreR, phase, hasClip, loX, hiX, loY, hiY, scorchColor, visFade * (0.20 + 0.04 * stackRatio));

  const backAlpha = visFade * 0.74;
  const wedgeCount = 4 + safeStacks;
  const wedgeStep = TWO_PI / wedgeCount;
  const wedgeInR = outerR * 0.30;
  const wedgeOutR = outerR * (0.85 + 0.10 * stackRatio);
  const inHalfA = 0.055 + 0.015 * stackRatio;
  const outHalfA = 0.125 + 0.03 * stackRatio;
  const padOutR = Math.min(outerR, wedgeOutR + 1.0);
  const padInR = Math.min(padOutR, Math.max(0, wedgeInR - 1.0));
  const padA = 1.0 / Math.max(8, wedgeOutR);
  const backInHalfA = inHalfA + padA;
  const backOutHalfA = outHalfA + padA;
  const outerW = lerp(2.6 + 1.0 * stackRatio, 4.0 + 1.4 * stackRatio, effFlash) * (0.52 + 0.48 * fade);
  const innerW = lerp(1.6 + 0.5 * stackRatio, 2.5 + 0.7 * stackRatio, effFlash) * (0.50 + 0.50 * fade);

  // Pass 0 [R82-F2]: Unified 0x0d1015 @ 0.74 dark backing for wedges, outer ring & inner ring strictly before ALL foreground
  let backStyle = false;
  for (let i = 0; i < wedgeCount; i += 1) {
    const jitter = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 23 + 7) * 0.06 : 0;
    const baseA = phase + i * wedgeStep + jitter;
    const aIn0 = baseA - backInHalfA;
    const aIn1 = baseA + backInHalfA;
    const aOut0 = baseA - backOutHalfA;
    const aOut1 = baseA + backOutHalfA;
    if (fillClippedQuad(
      g,
      opts.x + Math.cos(aIn0) * padInR, opts.y + Math.sin(aIn0) * padInR,
      opts.x + Math.cos(aOut0) * padOutR, opts.y + Math.sin(aOut0) * padOutR,
      opts.x + Math.cos(aOut1) * padOutR, opts.y + Math.sin(aOut1) * padOutR,
      opts.x + Math.cos(aIn1) * padInR, opts.y + Math.sin(aIn1) * padInR,
      hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle,
    )) {
      backStyle = true;
    }
  }
  backStyle = drawArcOutlineFast(g, opts.x, opts.y, outerR + 1, phase, phase + TWO_PI, 12, outerW + 2, 0x0d1015, backAlpha, opts.bounds, true, backStyle);
  drawArcOutlineFast(g, opts.x, opts.y, innerR, phase + Math.PI / 8, phase + Math.PI / 8 + TWO_PI, 8, innerW + 1.6, 0x0d1015, backAlpha, opts.bounds, false, backStyle);

  // Pass 1: Foreground radial furnace pressure wedges, outer molten slag shock ring & inner furnace pressure ring
  const wedgeAlpha = visFade * lerp(0.84, 0.98, effFlash);
  let wedgeStyleSet = false;
  for (let i = 0; i < wedgeCount; i += 1) {
    const jitter = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 23 + 7) * 0.06 : 0;
    const baseA = phase + i * wedgeStep + jitter;
    const aIn0 = baseA - inHalfA;
    const aIn1 = baseA + inHalfA;
    const aOut0 = baseA - outHalfA;
    const aOut1 = baseA + outHalfA;
    if (fillClippedQuad(
      g,
      opts.x + Math.cos(aIn0) * wedgeInR, opts.y + Math.sin(aIn0) * wedgeInR,
      opts.x + Math.cos(aOut0) * wedgeOutR, opts.y + Math.sin(aOut0) * wedgeOutR,
      opts.x + Math.cos(aOut1) * wedgeOutR, opts.y + Math.sin(aOut1) * wedgeOutR,
      opts.x + Math.cos(aIn1) * wedgeInR, opts.y + Math.sin(aIn1) * wedgeInR,
      hasClip, loX, hiX, loY, hiY, wedgeColor, wedgeAlpha, wedgeStyleSet,
    )) {
      wedgeStyleSet = true;
    }
  }
  drawArcOutlineFast(g, opts.x, opts.y, outerR, phase, phase + TWO_PI, 12, outerW, ringColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds, true);
  drawArcOutlineFast(g, opts.x, opts.y, innerR, phase + Math.PI / 8, phase + Math.PI / 8 + TWO_PI, 8, innerW, wedgeColor, visFade * lerp(0.82, 0.96, effFlash), opts.bounds);
}

/** #30 穿幕真空槽: oriented translucent cyan-indigo slipstream corridor with crisp side rails and animated inward-pull chevron pairs, clipped to bounds. */
export function drawVacuumSlipstreamLane(
  g: ProceduralGraphicsLike,
  opts: VacuumSlipstreamLaneOptions,
  reducedMotion = false,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x0) ||
    !isSafeCardCoord(opts.y0) ||
    !isSafeCardCoord(opts.x1) ||
    !isSafeCardCoord(opts.y1) ||
    !isSafeCardRadius(opts.halfWidthPx)
  ) {
    return;
  }
  if (opts.bounds !== undefined && !hasValidBounds(opts.bounds)) return;
  if (opts.remainingRatio !== undefined && !Number.isFinite(opts.remainingRatio)) return;
  const rem = opts.remainingRatio === undefined ? 1 : clamp01(opts.remainingRatio);
  const alphaScale = opts.alphaScale === undefined || Number.isNaN(opts.alphaScale) ? 1 : clamp01(opts.alphaScale);
  if (rem <= 0.001 || alphaScale <= 0.001) return;
  const dx = opts.x1 - opts.x0;
  const dy = opts.y1 - opts.y0;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len <= 1e-3) return;

  const visFade = 1 - (1 - rem) * (1 - rem);
  const isBright = alphaScale >= 0.99;
  const safeTimeSec = sanitizePhaseTimeSec(opts.timeSec);
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);

  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = hasValidBounds(opts.bounds);
  const loX = hasClip ? Math.min(opts.bounds.minX, opts.bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.bounds.minX, opts.bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.bounds.minY, opts.bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.bounds.minY, opts.bounds.maxY) : Infinity;

  const tx = dx / len;
  const ty = dy / len;
  const nx = -ty;
  const ny = tx;
  const hw = opts.halfWidthPx;

  // Monotonic cyan-indigo pierce palette (WCAG >= 3.25:1 vs #22262e; Flash-OFF lum < 0.55)
  const corridorColor = lerpColorHex(0x284b7a, 0x467ec4, effFlash);
  const channelColor = lerpColorHex(0x366494, 0x62a4e8, effFlash);
  const railOffColor = 0x6cb8e2;
  const railColor = lerpColorHex(railOffColor, 0xa4e2ff, effFlash);
  const chevronColor = lerpColorHex(0x7ecae8, 0xd4f4ff, effFlash);

  if (!isBright) {
    // [R51-X1/R53-D1/R56-D2/R86-F2] Throttled single-layer flanking rail contour: Flash-OFF locked luminance, zero dark backing,
    // tightened ceiling (0.054) keeping 1x < 0.045 & 2x < 0.085 across all 57 surfaces + #FFFDF7
    let railSegs = 0;
    railSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, railSegs, opts.x0 + nx * hw, opts.y0 + ny * hw, opts.x1 + nx * hw, opts.y1 + ny * hw, hasClip, loX, hiX, loY, hiY);
    railSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, railSegs, opts.x0 - nx * hw, opts.y0 - ny * hw, opts.x1 - nx * hw, opts.y1 - ny * hw, hasClip, loX, hiX, loY, hiY);
    const throttleNorm = clamp01(alphaScale / 0.24);
    strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, railSegs, lerp(1.6, 2.2, effFlash), railOffColor, visFade * lerp(0.048, 0.054, effFlash) * throttleNorm, opts.bounds);
    return;
  }

  // 1. Translucent outer cyan-indigo slipstream corridor & inner suction channel underneath Pass-0 dark backing
  //    [R125-2] Hold constant bed alpha across Flash so dark washes never invert luminance over bright road surfaces
  fillClippedQuad(g, opts.x0 + nx * hw, opts.y0 + ny * hw, opts.x1 + nx * hw, opts.y1 + ny * hw, opts.x1 - nx * hw, opts.y1 - ny * hw, opts.x0 - nx * hw, opts.y0 - ny * hw, hasClip, loX, hiX, loY, hiY, corridorColor, visFade * 0.16, false);
  const coreHw = hw * 0.34;
  fillClippedQuad(g, opts.x0 + nx * coreHw, opts.y0 + ny * coreHw, opts.x1 + nx * coreHw, opts.y1 + ny * coreHw, opts.x1 - nx * coreHw, opts.y1 - ny * coreHw, opts.x0 - nx * coreHw, opts.y0 - ny * coreHw, hasClip, loX, hiX, loY, hiY, channelColor, visFade * 0.14, false);

  // Precompute flanking rails (BATCH2A_SEG_SCRATCH, <= 2 segs) & inward-pull chevrons (BATCH2B_SEG_SCRATCH, <= 24 segs)
  let railSegs = 0;
  railSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, railSegs, opts.x0 + nx * hw, opts.y0 + ny * hw, opts.x1 + nx * hw, opts.y1 + ny * hw, hasClip, loX, hiX, loY, hiY);
  railSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, railSegs, opts.x0 - nx * hw, opts.y0 - ny * hw, opts.x1 - nx * hw, opts.y1 - ny * hw, hasClip, loX, hiX, loY, hiY);
  const railW = lerp(2.0, 2.9, effFlash);
  const centerW = lerp(1.1, 1.7, effFlash);

  const pairCount = clamp(Math.floor(len / 44), 2, 6);
  const isReducedMotion = reducedMotion === true || opts.reducedMotion === true;
  const pullPhase = isReducedMotion ? 0 : ((safeTimeSec * 1.15) % 1 + 1) % 1;
  const wingBack = Math.min(len / (pairCount * 2.6), Math.max(4.0, hw * 0.34));
  let chevSegs = 0;
  for (let i = 0; i < pairCount; i += 1) {
    const u = (i + 0.5) / pairCount;
    const cx = opts.x0 + dx * u;
    const cy = opts.y0 + dy * u;
    const localPhase = (pullPhase + i * 0.25) % 1;
    const tipOff = hw * lerp(0.56, 0.16, localPhase);
    const wingOff = Math.min(hw * 0.92, tipOff + Math.min(hw * 0.36, 9.5));
    for (let s = 0; s < 2; s += 1) {
      const side = s === 0 ? 1 : -1;
      const tipX = cx + nx * side * tipOff;
      const tipY = cy + ny * side * tipOff;
      const baseX = cx + nx * side * wingOff;
      const baseY = cy + ny * side * wingOff;
      chevSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, chevSegs, baseX - tx * wingBack, baseY - ty * wingBack, tipX, tipY, hasClip, loX, hiX, loY, hiY);
      chevSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, chevSegs, baseX + tx * wingBack, baseY + ty * wingBack, tipX, tipY, hasClip, loX, hiX, loY, hiY);
    }
  }
  const chevW = lerp(1.5, 2.2, effFlash);
  const backAlpha = visFade * 0.72;

  // Pass 0 [R82-F2]: Unified 0x0d1015 @ 0.72 dark backing for flanking rails, centerline spine & chevrons strictly before ALL foreground
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, railSegs, railW + 2, 0x0d1015, backAlpha, opts.bounds);
  drawSegmentQuadFast(g, opts.x0, opts.y0, opts.x1, opts.y1, centerW + 1.4, 0x0d1015, backAlpha, opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, chevSegs, chevW + 1.6, 0x0d1015, backAlpha, opts.bounds);

  // Pass 1: Foreground flanking side rails, centerline guide spine & animated inward-pull chevrons (< 2.0 Hz smooth glide)
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, railSegs, railW, railColor, visFade * lerp(0.84, 0.98, effFlash), opts.bounds);
  drawSegmentQuadFast(g, opts.x0, opts.y0, opts.x1, opts.y1, centerW, chevronColor, visFade * lerp(0.80, 0.94, effFlash), opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, chevSegs, chevW, chevronColor, visFade * lerp(0.84, 0.98, effFlash), opts.bounds);
}

/** #38 同点共振坑: concentric seismic crater ring + radial fracture ticks + inner resonance lock reticle (anchor & detonate modes, stacks 1..3), clipped to bounds. */
export function drawResonanceCraterFx(
  g: ProceduralGraphicsLike,
  opts: ResonanceCraterFxOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x) ||
    !isSafeCardCoord(opts.y) ||
    !isSafeCardRadius(opts.radiusPx) ||
    !Number.isFinite(opts.progress)
  ) {
    return;
  }
  if (opts.bounds !== undefined && !hasValidBounds(opts.bounds)) {
    return;
  }
  const t = clamp01(opts.progress);
  const fade = 1 - t;
  const alphaScale = opts.alphaScale === undefined || Number.isNaN(opts.alphaScale) ? 1 : clamp01(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;
  const visFade = 1 - t * t;
  const isBright = alphaScale >= 0.99;
  const isDetonate = opts.mode === 'detonate';
  const isCooldownAnchor = !isDetonate && Number.isFinite(opts.stacks) && Math.floor(opts.stacks) <= 0;
  const safeStacks = isCooldownAnchor ? 0 : (Number.isFinite(opts.stacks) ? clamp(Math.floor(opts.stacks), 1, 3) : 1);
  const stackRatio = safeStacks >= 1 ? (safeStacks - 1) * 0.5 : 0;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;

  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = hasValidBounds(opts.bounds);
  const loX = hasClip ? Math.min(opts.bounds.minX, opts.bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.bounds.minX, opts.bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.bounds.minY, opts.bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.bounds.minY, opts.bounds.maxY) : Infinity;

  const easeOut = 1 - fade * fade;
  const outerR = isDetonate
    ? Math.min(opts.radiusPx, Math.max(Math.min(8, opts.radiusPx), opts.radiusPx * (0.30 + 0.70 * easeOut)))
    : opts.radiusPx;
  const midR = outerR * (isDetonate ? 0.66 : 0.74 - 0.06 * stackRatio);
  const reticleR = outerR * (isDetonate ? 0.34 : 0.42 - 0.05 * stackRatio);

  // Monotonic seismic crimson-amber palette (WCAG >= 3.05:1 over 2x Bulwark aura; Flash-OFF lum < 0.55)
  const bedColor = lerpColorHex(0x4a2022, 0x7e3438, effFlash);
  const ringOffColor = lerpColorHex(0xf89094, 0xfb9a9e, stackRatio);
  const ringColor = lerpColorHex(ringOffColor, lerpColorHex(0xffb6ba, 0xffc8cc, stackRatio), effFlash);
  const reticleColor = lerpColorHex(lerpColorHex(0xec9e4a, 0xf0aa4e, stackRatio), lerpColorHex(0xffd480, 0xffe8a4, stackRatio), effFlash);

  if (!isBright) {
    // [R51-X1/R53-D1/R56-D2/R86-F2] Throttled single-layer outer seismic contour: Flash-OFF locked luminance, zero dark backing,
    // tightened ceiling (0.052) keeping 1x < 0.045 & 2x < 0.085 across all 57 surfaces + #FFFDF7
    const throttleNorm = clamp01(alphaScale / 0.24);
    const throttledAlpha = visFade * lerp(0.046, 0.052, effFlash) * throttleNorm;
    drawRingOutlineFast(
      g,
      opts.x,
      opts.y,
      outerR,
      12,
      lerp(isDetonate ? 2.2 : 1.6, isDetonate ? 3.0 : 2.2, effFlash) * (isDetonate ? 0.52 + 0.48 * fade : 0.76 + 0.24 * fade),
      ringOffColor,
      throttledAlpha,
      opts.bounds,
      true,
    );
    return;
  }

  if (isCooldownAnchor) {
    // [Q5] Active 0-stack cooldown anchor (enforces -18% off-anchor tax): dark-backed cool/dim slate-amber outer contour,
    // 0 inner charge arcs, WCAG >= 3.0:1 over #22262e asphalt, Flash-OFF lum < 0.55, gentle Flash-ON delta (strobe-safe).
    const coolRingColor = lerpColorHex(0xb8a28c, 0xcab6a0, effFlash);
    const coolOuterW = lerp(1.7, 2.3, effFlash) * (0.76 + 0.24 * fade);
    drawRingOutlineFast(g, opts.x, opts.y, outerR + 1, 12, coolOuterW + 2, 0x0d1015, visFade * 0.76, opts.bounds, true);
    drawRingOutlineFast(g, opts.x, opts.y, outerR, 12, coolOuterW, coolRingColor, visFade * lerp(0.78, 0.88, effFlash), opts.bounds, true);
    return;
  }

  // 1. Translucent scorched crater bed octagon underneath Pass-0 dark backing (constant alpha prevents dark-wash luminance drop as Flash rises)
  fillClippedOctagon(g, opts.x, opts.y, outerR * (isDetonate ? 0.56 : 0.48), Math.PI / 8, hasClip, loX, hiX, loY, hiY, bedColor, visFade * (isDetonate ? 0.24 : 0.14));

  const backAlpha = visFade * 0.76;
  const outerW = lerp(isDetonate ? 3.0 : 1.9, isDetonate ? 4.4 : 2.8, effFlash) * (isDetonate ? 0.52 + 0.48 * fade : 0.76 + 0.24 * fade);
  const midW = lerp(1.8, 2.8, effFlash) * (0.50 + 0.50 * fade);
  const sectorSpan = TWO_PI / 3;
  const arcSpan = sectorSpan * 0.72;
  const arcW = lerp(1.7, 2.5, effFlash);

  const tickCount = isDetonate ? 6 + safeStacks * 2 : 3 + safeStacks * 2;
  const tickStep = TWO_PI / tickCount;
  const tickInR = isDetonate ? outerR * 0.44 : outerR * 0.76;
  let tickSegs = 0;
  for (let i = 0; i < tickCount; i += 1) {
    const jitter = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 19 + 5) * 0.08 : 0;
    const a = i * tickStep + Math.PI / 8 + jitter;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const tickOutR = outerR * ((i & 1) === 0 ? 0.98 : 0.90);
    tickSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, tickSegs, opts.x + ca * tickInR, opts.y + sa * tickInR, opts.x + ca * tickOutR, opts.y + sa * tickOutR, hasClip, loX, hiX, loY, hiY);
  }
  const tickW = lerp(isDetonate ? 1.8 : 1.4, isDetonate ? 2.7 : 2.1, effFlash) * (0.58 + 0.42 * fade);

  let lockSegs = 0;
  const armIn = reticleR * 0.44;
  const armOut = reticleR * 1.12;
  lockSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, lockSegs, opts.x - armOut, opts.y, opts.x - armIn, opts.y, hasClip, loX, hiX, loY, hiY);
  lockSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, lockSegs, opts.x + armIn, opts.y, opts.x + armOut, opts.y, hasClip, loX, hiX, loY, hiY);
  lockSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, lockSegs, opts.x, opts.y - armOut, opts.x, opts.y - armIn, hasClip, loX, hiX, loY, hiY);
  lockSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, lockSegs, opts.x, opts.y + armIn, opts.x, opts.y + armOut, hasClip, loX, hiX, loY, hiY);
  const lockW = lerp(1.5, 2.2, effFlash);
  const lockDiamR = Math.max(2.6, Math.min(7.5, reticleR * (0.28 + 0.08 * stackRatio)));

  // Pass 0 [R82-F2]: Unified 0x0d1015 @ 0.76 dark backing for outer ring, inner ring/arcs, radial ticks, reticle arms & central lock diamond strictly before ALL foreground
  let backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_12, opts.x, opts.y, outerR + 1, outerW + 2, 0x0d1015, backAlpha, opts.bounds, true, false);
  if (isDetonate) {
    backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, midR, midW + 1.6, 0x0d1015, backAlpha, opts.bounds, false, backStyle);
  } else {
    for (let s = 0; s < safeStacks; s += 1) {
      const startA = -Math.PI * 0.5 + s * sectorSpan - arcSpan * 0.5;
      backStyle = drawArcOutlineFast(g, opts.x, opts.y, midR, startA, startA + arcSpan, 4, arcW + 1.6, 0x0d1015, backAlpha, opts.bounds, false, backStyle);
    }
  }
  backStyle = strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, tickSegs, tickW + 1.6, 0x0d1015, backAlpha, opts.bounds, backStyle);
  backStyle = strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, lockSegs, lockW + 1.6, 0x0d1015, backAlpha, opts.bounds, backStyle);
  fillClippedCenteredDiamond(g, opts.x, opts.y, lockDiamR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle);

  // Pass 1: Foreground concentric seismic rings/arcs, radial fracture ticks, lock reticle arms & central lock diamond
  drawRingOutlineFast(g, opts.x, opts.y, outerR, 12, outerW, ringColor, visFade * lerp(0.90, 0.98, effFlash), opts.bounds, true);
  const reticleAlpha = visFade * lerp(0.88, 0.98, effFlash);
  if (isDetonate) {
    drawRingOutlineFast(g, opts.x, opts.y, midR, 8, midW, reticleColor, reticleAlpha, opts.bounds);
  } else {
    for (let s = 0; s < safeStacks; s += 1) {
      const startA = -Math.PI * 0.5 + s * sectorSpan - arcSpan * 0.5;
      drawArcOutlineFast(g, opts.x, opts.y, midR, startA, startA + arcSpan, 4, arcW, reticleColor, reticleAlpha, opts.bounds);
    }
  }
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, tickSegs, tickW, reticleColor, reticleAlpha, opts.bounds);
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, lockSegs, lockW, reticleColor, reticleAlpha, opts.bounds);
  fillClippedCenteredDiamond(g, opts.x, opts.y, lockDiamR, hasClip, loX, hiX, loY, hiY, reticleColor, reticleAlpha);
}

/** #44 蓄荷五击雷: high-voltage jagged sky-to-ground strike ribbon from topY to (x, y) + crackling ground paralyze diamond/octagram ring, clipped to bounds. */
export function drawCapacitorStrikeBolt(
  g: ProceduralGraphicsLike,
  opts: CapacitorStrikeBoltOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x) ||
    !isSafeCardCoord(opts.y) ||
    !isSafeCardCoord(opts.topY) ||
    !Number.isFinite(opts.progress)
  ) {
    return;
  }
  if (opts.groundRadiusPx !== undefined && !isSafeCardRadius(opts.groundRadiusPx)) {
    return;
  }
  if (opts.bounds !== undefined && !hasValidBounds(opts.bounds)) {
    return;
  }
  const t = clamp01(opts.progress);
  const fade = 1 - t;
  const alphaScale = opts.alphaScale === undefined || Number.isNaN(opts.alphaScale) ? 1 : clamp01(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;
  const visFade = 1 - t * t;
  const isBright = alphaScale >= 0.99;
  const groundR = opts.groundRadiusPx === undefined ? 28 : opts.groundRadiusPx;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;

  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = hasValidBounds(opts.bounds);
  const loX = hasClip ? Math.min(opts.bounds.minX, opts.bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.bounds.minX, opts.bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.bounds.minY, opts.bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.bounds.minY, opts.bounds.maxY) : Infinity;

  // Monotonic high-voltage sulfur-gold & electric-cyan palette (WCAG >= 3.05:1 over 2x Bulwark aura; Flash-OFF lum < 0.55)
  const haloColor = lerpColorHex(0x76c2e6, 0x9ce2ff, effFlash);
  const boltOffColor = 0xcfbe44;
  const boltColor = lerpColorHex(boltOffColor, 0xfff6a8, effFlash);
  const sparkColor = lerpColorHex(0x72bce0, 0xc4f0ff, effFlash);

  const easeOut = 1 - fade * fade;
  const curGroundR = Math.min(groundR, Math.max(Math.min(6, groundR), groundR * (0.38 + 0.62 * easeOut)));

  if (!isBright) {
    // [R51-X1/R53-D1/R56-D2/R86-F2] Throttled single-layer bolt ribbon + mitered ground diamond: Flash-OFF locked luminance,
    // zero dark backing, zero elbow/corner self-overlap, tightened ceiling (0.056) keeping 1x < 0.045 & 2x < 0.085 across all 57 surfaces + #FFFDF7
    const throttleNorm = clamp01(alphaScale / 0.24);
    const throttledAlpha = visFade * lerp(0.050, 0.056, effFlash) * throttleNorm;
    const rawSpanY = opts.y - opts.topY;
    if (Math.abs(rawSpanY) > curGroundR + 1e-3) {
      const boltEndY = rawSpanY > 0 ? opts.y - curGroundR : opts.y + curGroundR;
      const spanY = boltEndY - opts.topY;
      const absSpan = Math.abs(spanY);
      const segCount = clamp(Math.round(absSpan / 36), 4, 10);
      const maxJitter = Math.min(18, Math.max(5, absSpan * 0.055));
      BATCH2B_BOLT_SCRATCH_XY[0] = opts.x;
      BATCH2B_BOLT_SCRATCH_XY[1] = opts.topY;
      for (let i = 1; i < segCount; i += 1) {
        const u = i / segCount;
        const env = Math.sin(u * Math.PI);
        const raw = deterministicSignedUnit(safeSeed, i * 29 + 13);
        const alt = (i & 1) === 0 ? 1 : -1;
        BATCH2B_BOLT_SCRATCH_XY[i * 2] = opts.x + (raw * 0.55 + alt * (0.45 + Math.abs(raw) * 0.25)) * maxJitter * env;
        BATCH2B_BOLT_SCRATCH_XY[i * 2 + 1] = opts.topY + spanY * u;
      }
      BATCH2B_BOLT_SCRATCH_XY[segCount * 2] = opts.x;
      BATCH2B_BOLT_SCRATCH_XY[segCount * 2 + 1] = boltEndY;
      const throtBoltW = lerp(1.8, 2.5, effFlash) * (0.55 + 0.45 * fade);
      if (typeof g.fillTriangle === 'function') {
        const halfW = throtBoltW * 0.5;
        const stepY = absSpan / segCount;
        let boltStyleSet = false;
        let prevX = BATCH2B_BOLT_SCRATCH_XY[0]!;
        let prevY = BATCH2B_BOLT_SCRATCH_XY[1]!;
        let prevRx = halfW;
        for (let i = 1; i <= segCount; i += 1) {
          const curX = BATCH2B_BOLT_SCRATCH_XY[i * 2]!;
          const curY = BATCH2B_BOLT_SCRATCH_XY[i * 2 + 1]!;
          const curRx = i < segCount
            ? Math.min(halfW * 1.45, halfW * (Math.hypot(curX - prevX, stepY) / Math.max(1e-3, stepY)))
            : halfW;
          boltStyleSet = emitConvexQuadFast(
            g,
            prevX - prevRx, prevY,
            prevX + prevRx, prevY,
            curX + curRx, curY,
            curX - curRx, curY,
            hasClip, loX, hiX, loY, hiY,
            boltOffColor, throttledAlpha, boltStyleSet,
          );
          prevX = curX;
          prevY = curY;
          prevRx = curRx;
        }
      } else {
        drawPolylineFast(g, BATCH2B_BOLT_SCRATCH_XY, segCount + 1, throtBoltW, boltOffColor, throttledAlpha, opts.bounds);
      }
    }
    const throtDiamW = Math.min(curGroundR * 0.65, lerp(1.6, 2.3, effFlash) * (0.55 + 0.45 * fade) * Math.SQRT2);
    drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, opts.x, opts.y, curGroundR, throtDiamW, boltOffColor, throttledAlpha, opts.bounds, true);
    return;
  }

  // Precompute sky-to-ground bolt polyline (BATCH2B_BOLT_SCRATCH_XY), forks (BATCH2A_SEG_SCRATCH) & ground octagram (BATCH2B_SEG_SCRATCH)
  const backAlpha = visFade * 0.76;
  const spanY = opts.y - opts.topY;
  const absSpan = Math.abs(spanY);
  const hasBolt = absSpan >= 1e-3;
  const segCount = hasBolt ? clamp(Math.round(absSpan / 36), 4, 10) : 0;
  const haloW = lerp(5.2, 7.4, effFlash) * (0.55 + 0.45 * fade);
  const boltW = lerp(2.2, 3.2, effFlash) * (0.55 + 0.45 * fade);
  const forkW = lerp(1.4, 2.1, effFlash) * (0.55 + 0.45 * fade);
  let forkSegs = 0;
  if (hasBolt) {
    const maxJitter = Math.min(18, Math.max(5, absSpan * 0.055));
    BATCH2B_BOLT_SCRATCH_XY[0] = opts.x;
    BATCH2B_BOLT_SCRATCH_XY[1] = opts.topY;
    for (let i = 1; i < segCount; i += 1) {
      const u = i / segCount;
      const env = Math.sin(u * Math.PI);
      const raw = deterministicSignedUnit(safeSeed, i * 29 + 13);
      const alt = (i & 1) === 0 ? 1 : -1;
      BATCH2B_BOLT_SCRATCH_XY[i * 2] = opts.x + (raw * 0.55 + alt * (0.45 + Math.abs(raw) * 0.25)) * maxJitter * env;
      BATCH2B_BOLT_SCRATCH_XY[i * 2 + 1] = opts.topY + spanY * u;
    }
    BATCH2B_BOLT_SCRATCH_XY[segCount * 2] = opts.x;
    BATCH2B_BOLT_SCRATCH_XY[segCount * 2 + 1] = opts.y;

    const f1 = clamp(Math.floor(segCount * 0.36), 1, segCount - 1);
    const f2 = clamp(Math.floor(segCount * 0.68), 1, segCount - 1);
    const forkLen = Math.min(22, Math.max(9, absSpan * 0.08));
    const dirY = spanY >= 0 ? 1 : -1;
    const s1 = deterministicSignedUnit(safeSeed, 71) >= 0 ? 1 : -1;
    forkSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, forkSegs, BATCH2B_BOLT_SCRATCH_XY[f1 * 2]!, BATCH2B_BOLT_SCRATCH_XY[f1 * 2 + 1]!, BATCH2B_BOLT_SCRATCH_XY[f1 * 2]! + s1 * forkLen * 0.85, BATCH2B_BOLT_SCRATCH_XY[f1 * 2 + 1]! + dirY * forkLen * 0.72, hasClip, loX, hiX, loY, hiY);
    forkSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, forkSegs, BATCH2B_BOLT_SCRATCH_XY[f2 * 2]!, BATCH2B_BOLT_SCRATCH_XY[f2 * 2 + 1]!, BATCH2B_BOLT_SCRATCH_XY[f2 * 2]! - s1 * forkLen * 0.78, BATCH2B_BOLT_SCRATCH_XY[f2 * 2 + 1]! + dirY * forkLen * 0.68, hasClip, loX, hiX, loY, hiY);
  }

  const diamW = lerp(2.0, 3.0, effFlash) * (0.55 + 0.45 * fade);
  const sqW = lerp(1.6, 2.4, effFlash) * (0.55 + 0.45 * fade);
  const diagOff = curGroundR * 0.88 * Math.SQRT1_2;
  let octBackSegs = 0;
  octBackSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, octBackSegs, opts.x, opts.y - curGroundR, opts.x + curGroundR, opts.y, hasClip, loX, hiX, loY, hiY);
  octBackSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, octBackSegs, opts.x + curGroundR, opts.y, opts.x, opts.y + curGroundR, hasClip, loX, hiX, loY, hiY);
  octBackSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, octBackSegs, opts.x, opts.y + curGroundR, opts.x - curGroundR, opts.y, hasClip, loX, hiX, loY, hiY);
  octBackSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, octBackSegs, opts.x - curGroundR, opts.y, opts.x, opts.y - curGroundR, hasClip, loX, hiX, loY, hiY);
  octBackSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, octBackSegs, opts.x - diagOff, opts.y - diagOff, opts.x + diagOff, opts.y - diagOff, hasClip, loX, hiX, loY, hiY);
  octBackSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, octBackSegs, opts.x + diagOff, opts.y - diagOff, opts.x + diagOff, opts.y + diagOff, hasClip, loX, hiX, loY, hiY);
  octBackSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, octBackSegs, opts.x + diagOff, opts.y + diagOff, opts.x - diagOff, opts.y + diagOff, hasClip, loX, hiX, loY, hiY);
  octBackSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, octBackSegs, opts.x - diagOff, opts.y + diagOff, opts.x - diagOff, opts.y - diagOff, hasClip, loX, hiX, loY, hiY);
  const impactCoreR = Math.max(3.2, Math.min(8.5, curGroundR * 0.28)) * (0.5 + 0.5 * fade);

  // Pass 0 [R82-F2]: Unified 0x0d1015 @ 0.76 dark backing for bolt ribbon, forks, ground octagram & impact core strictly before ALL foreground
  if (hasBolt) {
    drawPolylineFast(g, BATCH2B_BOLT_SCRATCH_XY, segCount + 1, haloW + 2, 0x0d1015, backAlpha, opts.bounds);
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, forkSegs, forkW + 1.6, 0x0d1015, backAlpha, opts.bounds);
  }
  const octBackStyle = strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, octBackSegs, diamW + 2, 0x0d1015, backAlpha, opts.bounds, false);
  fillClippedCenteredDiamond(g, opts.x, opts.y, impactCoreR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, octBackStyle);

  // Pass 1: Foreground jagged sky-to-ground bolt halo/core, forks, crackling ground octagram & central impact diamond core
  if (hasBolt) {
    drawPolylineFast(g, BATCH2B_BOLT_SCRATCH_XY, segCount + 1, haloW, haloColor, visFade * lerp(0.78, 0.86, effFlash), opts.bounds);
    drawPolylineFast(g, BATCH2B_BOLT_SCRATCH_XY, segCount + 1, boltW, boltColor, visFade * lerp(0.88, 0.99, effFlash), opts.bounds);
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, forkSegs, forkW, sparkColor, visFade * lerp(0.84, 0.98, effFlash), opts.bounds);
  }

  BATCH2B_BOLT_SCRATCH_XY[0] = opts.x;
  BATCH2B_BOLT_SCRATCH_XY[1] = opts.y - curGroundR;
  BATCH2B_BOLT_SCRATCH_XY[2] = opts.x + curGroundR;
  BATCH2B_BOLT_SCRATCH_XY[3] = opts.y;
  BATCH2B_BOLT_SCRATCH_XY[4] = opts.x;
  BATCH2B_BOLT_SCRATCH_XY[5] = opts.y + curGroundR;
  BATCH2B_BOLT_SCRATCH_XY[6] = opts.x - curGroundR;
  BATCH2B_BOLT_SCRATCH_XY[7] = opts.y;
  drawPolygonOutlineFast(g, BATCH2B_BOLT_SCRATCH_XY, 4, diamW, boltColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds);

  BATCH2B_BOLT_SCRATCH_XY[0] = opts.x - diagOff;
  BATCH2B_BOLT_SCRATCH_XY[1] = opts.y - diagOff;
  BATCH2B_BOLT_SCRATCH_XY[2] = opts.x + diagOff;
  BATCH2B_BOLT_SCRATCH_XY[3] = opts.y - diagOff;
  BATCH2B_BOLT_SCRATCH_XY[4] = opts.x + diagOff;
  BATCH2B_BOLT_SCRATCH_XY[5] = opts.y + diagOff;
  BATCH2B_BOLT_SCRATCH_XY[6] = opts.x - diagOff;
  BATCH2B_BOLT_SCRATCH_XY[7] = opts.y + diagOff;
  drawPolygonOutlineFast(g, BATCH2B_BOLT_SCRATCH_XY, 4, sqW, sparkColor, visFade * lerp(0.84, 0.96, effFlash), opts.bounds);

  fillClippedCenteredDiamond(g, opts.x, opts.y, impactCoreR, hasClip, loX, hiX, loY, hiY, boltColor, visFade * lerp(0.88, 0.99, effFlash));
}

/** #57 震雷地桩: deployable industrial octagonal stake pedestal + central amber armed fuse core + segmented proximity trigger ring, clipped to bounds. */
export function drawSlagMineStake(
  g: ProceduralGraphicsLike,
  opts: SlagMineStakeOptions,
  reducedMotion = false,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x) ||
    !isSafeCardCoord(opts.y) ||
    !isSafeCardRadius(opts.stakeRadiusPx) ||
    !isSafeCardRadius(opts.triggerRadiusPx)
  ) {
    return;
  }
  if (opts.bounds !== undefined && !hasValidBounds(opts.bounds)) {
    return;
  }
  const armed = Number.isFinite(opts.armedRatio) ? clamp01(opts.armedRatio) : 0;
  const trig = Number.isFinite(opts.triggeredFlash) ? clamp01(opts.triggeredFlash) : 0;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeTimeSec = sanitizePhaseTimeSec(opts.timeSec);
  const isReducedMotion = reducedMotion === true || opts.reducedMotion === true;
  const pulse01 = isReducedMotion ? 0 : 0.5 + 0.5 * Math.sin(safeTimeSec * 1.35 * TWO_PI); // Strictly < 2.0 Hz; Flash-OFF & reducedMotion stay steady-state
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));

  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = hasValidBounds(opts.bounds);
  const loX = hasClip ? Math.min(opts.bounds.minX, opts.bounds.maxX) : -Infinity;
  const hiX = hasClip ? Math.max(opts.bounds.minX, opts.bounds.maxX) : Infinity;
  const loY = hasClip ? Math.min(opts.bounds.minY, opts.bounds.maxY) : -Infinity;
  const hiY = hasClip ? Math.max(opts.bounds.minY, opts.bounds.maxY) : Infinity;

  // Monotonic industrial summon manganese-steel & amber-fuse palette (WCAG >= 3.25:1 vs #22262e; Flash-OFF lum < 0.55)
  const pedestalFillColor = 0x282e38;
  const steelRimColor = lerpColorHex(0x9aa6b8, 0xc2cee0, effFlash);
  const triggerRingColor = lerpColorHex(
    lerpColorHex(lerpColorHex(0xb298d6, 0xee963e, armed), 0xf2ad48, trig),
    lerpColorHex(lerpColorHex(0xd4bef2, 0xffc668, armed), 0xffe89c, trig),
    flashPulse,
  );
  const fuseCoreColor = lerpColorHex(
    lerpColorHex(lerpColorHex(0xdc8c38, 0xee9c40, armed), 0xf4b24e, trig),
    lerpColorHex(lerpColorHex(0xffc264, 0xffdc7e, armed), 0xfff0aa, trig),
    flashPulse,
  );

  // Precompute segmented proximity trigger ring (16 chords -> BATCH2B_SEG_SCRATCH), 4 cardinal ticks (BATCH2A_SEG_SCRATCH)
  // and 4 diagonal clamp fins (CARD_SEG_SCRATCH) for strict 2-Pass rendering with shared fillStyleCalls <= 5 [R51-X3 / R82-F2]
  const segCount = 8;
  const segPitch = TWO_PI / segCount;
  const segArcSpan = segPitch * (0.56 + 0.12 * trig);
  const trigRingW = lerp(1.8 + 0.9 * trig, 2.8 + 1.2 * trig, effFlash);
  const trigRingAlpha = clamp01(lerp(0.84 + 0.06 * armed, 0.94 + 0.05 * armed, effFlash) + trig * 0.04);
  const rTrig = opts.triggerRadiusPx;
  let ringSegs = 0;
  for (let i = 0; i < segCount; i += 1) {
    const a0 = i * segPitch - segArcSpan * 0.5;
    const a1 = a0 + segArcSpan * 0.5;
    const a2 = a0 + segArcSpan;
    const x0 = opts.x + Math.cos(a0) * rTrig;
    const y0 = opts.y + Math.sin(a0) * rTrig;
    const x1 = opts.x + Math.cos(a1) * rTrig;
    const y1 = opts.y + Math.sin(a1) * rTrig;
    const x2 = opts.x + Math.cos(a2) * rTrig;
    const y2 = opts.y + Math.sin(a2) * rTrig;
    ringSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, ringSegs, x0, y0, x1, y1, hasClip, loX, hiX, loY, hiY);
    ringSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, ringSegs, x1, y1, x2, y2, hasClip, loX, hiX, loY, hiY);
  }

  const sr = opts.stakeRadiusPx;
  const rimW = lerp(1.7, 2.4, effFlash);
  const rimAlpha = lerp(0.90, 0.98, effFlash);
  const tickFinW = lerp(1.5, 2.2, effFlash);
  const tickIn = opts.triggerRadiusPx * 0.84;
  const tickOut = opts.triggerRadiusPx;
  let tickSegs = 0;
  tickSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, tickSegs, opts.x - tickOut, opts.y, opts.x - tickIn, opts.y, hasClip, loX, hiX, loY, hiY);
  tickSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, tickSegs, opts.x + tickIn, opts.y, opts.x + tickOut, opts.y, hasClip, loX, hiX, loY, hiY);
  tickSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, tickSegs, opts.x, opts.y - tickOut, opts.x, opts.y - tickIn, hasClip, loX, hiX, loY, hiY);
  tickSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, tickSegs, opts.x, opts.y + tickIn, opts.x, opts.y + tickOut, hasClip, loX, hiX, loY, hiY);

  let clampSegs = 0;
  for (let i = 0; i < 4; i += 1) {
    const cxu = STAKE_DIAG_UNIT[i * 2]!;
    const syu = STAKE_DIAG_UNIT[i * 2 + 1]!;
    clampSegs = appendClippedSeg(CARD_SEG_SCRATCH, clampSegs, opts.x + cxu * sr * 0.62, opts.y + syu * sr * 0.62, opts.x + cxu * sr * 1.04, opts.y + syu * sr * 1.04, hasClip, loX, hiX, loY, hiY);
  }

  const coreAlpha = clamp01(lerp(0.88, 1.0, effFlash));
  const collarW = lerp(1.8 + 0.6 * trig, 2.6 + 0.8 * trig, effFlash);
  const collarSegs = armed > 0.01 ? Math.max(4, Math.round(armed * 12)) : 0;
  const coreR = Math.max(2.6, sr * (0.26 + 0.16 * armed + 0.08 * trig));

  // Base slab [R89-D1]: Solid dark-steel octagonal stake pedestal (0x282e38 @ 0.96) strictly UNDER Pass-0 dark backing
  // so the pedestal plate never occludes the 0x0d1015 @ 0.76 dark backing of steel rim, clamp fins, armed collar, or fuse core.
  fillClippedOctagon(g, opts.x, opts.y, sr, Math.PI / 8, hasClip, loX, hiX, loY, hiY, pedestalFillColor, 0.96);

  // Pass 0 [R82-F2 / R89-D1]: Unified 0x0d1015 @ 0.76 dark backing for ring, rim, ticks, clamp fins, armed collar & core (1 fillStyle in WebGL)
  let backStyle = strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, ringSegs, trigRingW + 2, 0x0d1015, 0.76, opts.bounds, false);
  backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, sr, rimW + 2, 0x0d1015, 0.76, opts.bounds, false, backStyle);
  backStyle = strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, tickSegs, tickFinW + 1.6, 0x0d1015, 0.76, opts.bounds, backStyle);
  backStyle = strokeScratchSegs(g, CARD_SEG_SCRATCH, clampSegs, tickFinW + 1.6, 0x0d1015, 0.76, opts.bounds, backStyle);
  if (armed > 0.01) {
    backStyle = drawArcOutlineFast(g, opts.x, opts.y, sr * 0.58, -Math.PI * 0.5, -Math.PI * 0.5 + armed * TWO_PI, collarSegs, collarW + 2.0, 0x0d1015, 0.76, opts.bounds, false, backStyle);
  }
  fillClippedOctagon(g, opts.x, opts.y, coreR + 1.0, Math.PI / 8, hasClip, loX, hiX, loY, hiY, 0x0d1015, 0.76, backStyle);

  // Pass 1: Foreground trigger ring + cardinal ticks, steel rim + clamp fins, armed collar & central fuse core
  const trigFgStyle = strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, ringSegs, trigRingW, triggerRingColor, trigRingAlpha, opts.bounds, false);
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, tickSegs, tickFinW, triggerRingColor, trigRingAlpha, opts.bounds, trigFgStyle);

  const rimFgStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, sr, rimW, steelRimColor, rimAlpha, opts.bounds, false, false);
  strokeScratchSegs(g, CARD_SEG_SCRATCH, clampSegs, tickFinW, steelRimColor, rimAlpha, opts.bounds, rimFgStyle);

  let coreFgStyle = false;
  if (armed > 0.01) {
    coreFgStyle = drawArcOutlineFast(g, opts.x, opts.y, sr * 0.58, -Math.PI * 0.5, -Math.PI * 0.5 + armed * TWO_PI, collarSegs, collarW, fuseCoreColor, coreAlpha, opts.bounds, false, false);
  }
  fillClippedOctagon(g, opts.x, opts.y, coreR, Math.PI / 8, hasClip, loX, hiX, loY, hiY, fuseCoreColor, coreAlpha, coreFgStyle);
}

// ---------------------------------------------------------------------------
// Batch 3A Clipped Battlefield FX (#26 Cryo Inversion Halo, #33 Terminal Execution, #39 Cluster Cinderlets, #52 Trench Baffle, #59 Weld Drone)
// ---------------------------------------------------------------------------

function resolveAlphaScale(alphaScale: number | undefined): number {
  return alphaScale === undefined || Number.isNaN(alphaScale) ? 1 : clamp01(alphaScale);
}

function loadClipScratch(bounds: ClipBoundsRect | undefined): boolean {
  if (!hasValidBounds(bounds)) {
    CARD_CLIP_SCRATCH.minX = -Infinity;
    CARD_CLIP_SCRATCH.maxX = Infinity;
    CARD_CLIP_SCRATCH.minY = -Infinity;
    CARD_CLIP_SCRATCH.maxY = Infinity;
    return false;
  }
  CARD_CLIP_SCRATCH.minX = Math.min(bounds.minX, bounds.maxX);
  CARD_CLIP_SCRATCH.maxX = Math.max(bounds.minX, bounds.maxX);
  CARD_CLIP_SCRATCH.minY = Math.min(bounds.minY, bounds.maxY);
  CARD_CLIP_SCRATCH.maxY = Math.max(bounds.minY, bounds.maxY);
  return true;
}

function fillClippedHexagon(
  g: ProceduralGraphicsLike,
  table: Float64Array,
  cx: number,
  cy: number,
  r: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
  color: number,
  alpha: number,
  styleSet = false,
): boolean {
  if (!Number.isFinite(r) || r <= 1e-6) return styleSet;
  for (let i = 0; i < 6; i += 1) {
    POLY_CLIP_BUF_A[i * 2] = cx + table[i * 2]! * r;
    POLY_CLIP_BUF_A[i * 2 + 1] = cy + table[i * 2 + 1]! * r;
  }
  return fillClippedConvexPolyInBufA(g, 6, hasClip, loX, hiX, loY, hiY, color, alpha, styleSet);
}

/** #26 逆温淬冷芯: hexagonal crystalline frost halo + 6 inward frost ticks around turret/muzzle, clipped to bounds. */
export function drawCryoInversionHalo(g: ProceduralGraphicsLike, opts: CryoInversionHaloOptions): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardRadius(opts.radiusPx) || !Number.isFinite(opts.activeRatio)) return;
  const active = clamp01(opts.activeRatio);
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (active <= 0.001 || alphaScale <= 0.001) return;

  const visFade = 1 - (1 - active) * (1 - active);
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const rm = opts.reducedMotion === true;
  const safeTimeSec = sanitizePhaseTimeSec(opts.timeSec);
  const pulse01 = rm ? 0 : 0.5 + 0.5 * Math.sin(safeTimeSec * 1.2 * TWO_PI); // Strictly < 2.0 Hz; Flash-OFF & reducedMotion stay steady-state
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));
  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const outerR = opts.radiusPx * (0.90 + 0.10 * active);
  const innerR = outerR * 0.68;

  // Monotonic icy cryo-inversion palette (0x5ec6f2 -> 0x9be6ff bright; Flash-OFF rawL < 0.55)
  const frostBedColor = lerpColorHex(0x1f4b66, 0x3b84ad, effFlash);
  const haloOffColor = 0x5ec6f2;
  const haloColor = lerpColorHex(haloOffColor, 0x9be6ff, flashPulse);
  const tickColor = lerpColorHex(0x66ccf2, 0xc2f2ff, flashPulse);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.050, 0.056, effFlash) * clamp01(alphaScale / 0.24);
    drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6, opts.x, opts.y, outerR, Math.min(outerR * 0.5, lerp(1.8, 2.5, effFlash)), haloOffColor, throttledAlpha, opts.bounds, true);
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const outerW = lerp(2.2, 3.2, effFlash) * (0.82 + 0.18 * active);
  const innerW = lerp(1.5, 2.2, effFlash);
  const tickW = lerp(1.6, 2.4, effFlash);
  const tickOut = outerR * 0.95;
  const tickIn = outerR * (0.56 - 0.10 * active);
  let tickSegs = 0;
  for (let i = 0; i < 6; i += 1) {
    const ux = UNIT_CIRCLE_6[i * 2]!, uy = UNIT_CIRCLE_6[i * 2 + 1]!;
    tickSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, tickSegs, opts.x + ux * tickOut, opts.y + uy * tickOut, opts.x + ux * tickIn, opts.y + uy * tickIn, hasClip, loX, hiX, loY, hiY);
  }

  // Translucent frost bed (< 0.25 alpha) underneath Pass-0 dark backing
  fillClippedHexagon(g, UNIT_CIRCLE_6, opts.x, opts.y, outerR * 0.74, hasClip, loX, hiX, loY, hiY, frostBedColor, visFade * lerp(0.14, 0.24, effFlash));

  // Pass 0: Unified +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before ALL foreground (WebGL & Canvas2D)
  let backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6, opts.x, opts.y, outerR + 1.0, outerW + 2.0, 0x0d1015, backAlpha, opts.bounds, true, false);
  backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, opts.x, opts.y, innerR, innerW + 2.0, 0x0d1015, backAlpha, opts.bounds, false, backStyle);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, tickSegs, tickW + 2.0, 0x0d1015, backAlpha, opts.bounds, backStyle);

  // Pass 1: Foreground crystalline frost rings + 6 inward frost ticks
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6, opts.x, opts.y, outerR, outerW, haloColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds, true);
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, opts.x, opts.y, innerR, innerW, tickColor, visFade * lerp(0.84, 0.96, effFlash), opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, tickSegs, tickW, tickColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds);
}

/** #33 末穿断头刃: guillotine diagonal cleave bars + sharp diamond execute ring (secondary cyan rim on pierce refund), clipped to bounds. */
export function drawTerminalExecutionSlash(g: ProceduralGraphicsLike, opts: TerminalExecutionSlashOptions): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardRadius(opts.radiusPx) || !isSafeCardCoord(opts.angleRad) || !Number.isFinite(opts.progress)) return;
  const refunded = opts.refunded === true;
  const t = clamp01(opts.progress), fade = 1 - t;
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;

  const visFade = 1 - t * t;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;
  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;

  const curR = Math.min(opts.radiusPx, Math.max(Math.min(8, opts.radiusPx), opts.radiusPx * (0.42 + 0.58 * (1 - fade * fade))));
  const cleaveA = opts.angleRad + Math.PI * 0.25 + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, 17) * 0.08 : 0);
  const tx = Math.cos(cleaveA), ty = Math.sin(cleaveA), nx = -ty, ny = tx;

  // Monotonic execution amber-gold palette (0xf08c54 -> 0xffcf6e bright) + cyan refund rim (Flash-OFF rawL < 0.55)
  const slashOffColor = 0xf08c54, slashColor = lerpColorHex(slashOffColor, 0xffcf6e, effFlash);
  const ringColor = lerpColorHex(0xf4a65a, 0xffe494, effFlash);
  const refundOffColor = 0x62c8e8, refundColor = lerpColorHex(refundOffColor, 0xaef0ff, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.042, 0.048, effFlash) * clamp01(alphaScale / 0.24);
    const throtDiamW = Math.min(curR * 0.45, lerp(1.8, 2.5, effFlash) * (0.55 + 0.45 * fade));
    drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, opts.x, opts.y, curR, throtDiamW, refunded ? refundOffColor : slashOffColor, throttledAlpha, opts.bounds, true);
    // Keep inner cleave bar strictly inside diamond inscribed circle (zero single-draw triangle overlap)
    const maxDiagR = Math.max(0.25, curR - throtDiamW) * Math.SQRT1_2 - 0.5;
    const throtBarW = Math.min(curR * 0.22, lerp(1.4, 2.0, effFlash) * (0.55 + 0.45 * fade));
    const halfBarW = throtBarW * 0.5;
    if (maxDiagR > halfBarW + 1.0) {
      const barHalf = Math.sqrt(maxDiagR * maxDiagR - halfBarW * halfBarW);
      drawSegmentQuadFast(g, opts.x - tx * barHalf, opts.y - ty * barHalf, opts.x + tx * barHalf, opts.y + ty * barHalf, throtBarW, slashOffColor, throttledAlpha, opts.bounds);
    }
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const ringW = lerp(2.2, 3.3, effFlash) * (0.55 + 0.45 * fade);
  const refW = lerp(1.7, 2.5, effFlash) * (0.55 + 0.45 * fade);
  const barW = lerp(2.0, 3.0, effFlash) * (0.55 + 0.45 * fade);
  const coreR = Math.max(2.6, Math.min(7.5, curR * 0.24)) * (0.55 + 0.45 * fade);

  // Guillotine diagonal cleave bars (primary + twin staggered edge blades) batched in BATCH2B_SEG_SCRATCH
  const sep = Math.max(3.2, curR * 0.16);
  const mainHalf = curR * 0.96, subHalfA = curR * 0.68, subHalfB = curR * 0.52;
  let barSegs = 0;
  barSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, barSegs, opts.x - tx * mainHalf, opts.y - ty * mainHalf, opts.x + tx * mainHalf, opts.y + ty * mainHalf, hasClip, loX, hiX, loY, hiY);
  barSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, barSegs, opts.x + nx * sep - tx * subHalfA, opts.y + ny * sep - ty * subHalfA, opts.x + nx * sep + tx * subHalfA, opts.y + ny * sep + ty * subHalfA, hasClip, loX, hiX, loY, hiY);
  barSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, barSegs, opts.x - nx * sep - tx * subHalfB, opts.y - ny * sep - ty * subHalfB, opts.x - nx * sep + tx * subHalfB, opts.y - ny * sep + ty * subHalfB, hasClip, loX, hiX, loY, hiY);

  // Pass 0: Unified +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before ALL foreground (WebGL & Canvas2D)
  let backStyle = drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, opts.x, opts.y, curR + 1.0, ringW + 2.0, 0x0d1015, backAlpha, opts.bounds, true, false);
  if (refunded) {
    backStyle = drawRingOutlineFromTableFast(g, STAKE_DIAG_UNIT, opts.x, opts.y, curR * 0.80, refW + 2.0, 0x0d1015, backAlpha, opts.bounds, false, backStyle);
  }
  backStyle = strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, barSegs, barW + 2.0, 0x0d1015, backAlpha, opts.bounds, backStyle);
  fillClippedCenteredDiamond(g, opts.x, opts.y, coreR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle);

  // Pass 1: Foreground execute ring, optional pierce-refund cyan collar, cleave bars & central diamond
  drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, opts.x, opts.y, curR, ringW, ringColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds, true);
  if (refunded) {
    drawRingOutlineFromTableFast(g, STAKE_DIAG_UNIT, opts.x, opts.y, curR * 0.80, refW, refundColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds);
  }
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, barSegs, barW, slashColor, visFade * lerp(0.88, 0.98, effFlash), opts.bounds);
  fillClippedCenteredDiamond(g, opts.x, opts.y, coreR, hasClip, loX, hiX, loY, hiY, refunded ? refundColor : ringColor, visFade * lerp(0.88, 0.99, effFlash));
}

/** #39 集束裂渣子雷: compact glowing hex micro-mine + segmented fuse arc (armed) or fiery blast ring + 6 radial shards (detonate), clipped to bounds. */
export function drawClusterCinderletMine(g: ProceduralGraphicsLike, opts: ClusterCinderletMineOptions): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardRadius(opts.radiusPx)) return;
  const isDetonate = opts.mode === 'detonate';
  if (isDetonate && !Number.isFinite(opts.progress)) return;
  const t = isDetonate ? clamp01(opts.progress) : 0, fade = 1 - t;
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;

  const visFade = isDetonate ? 1 - t * t : 1;
  const fuse = Number.isFinite(opts.fuseRatio) ? clamp01(opts.fuseRatio) : 0;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;
  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;

  const outerR = isDetonate ? Math.min(opts.radiusPx, Math.max(Math.min(6, opts.radiusPx), opts.radiusPx * (0.30 + 0.70 * (1 - fade * fade)))) : opts.radiusPx;
  const phase = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, 23) * 0.24 : 0;

  // Monotonic fiery cinderlet palette (0xf28a3e -> 0xffcb74 bright; Flash-OFF rawL < 0.55)
  const ringOffColor = isDetonate ? 0xf28a3e : lerpColorHex(0xf28a3e, 0xf69846, fuse);
  const ringColor = lerpColorHex(ringOffColor, 0xffcb74, effFlash);
  const shardColor = lerpColorHex(0xefa24a, 0xffe49c, effFlash);
  const scorchColor = lerpColorHex(0x522212, 0x8e3c1a, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.038, 0.044, effFlash) * clamp01(alphaScale / 0.24);
    if (isDetonate) {
      drawArcOutlineFast(g, opts.x, opts.y, outerR, phase, phase + TWO_PI, 12, Math.min(outerR * 0.5, lerp(2.0, 2.8, effFlash) * (0.55 + 0.45 * fade)), ringOffColor, throttledAlpha, opts.bounds, true);
    } else {
      drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, opts.x, opts.y, outerR, Math.min(outerR * 0.5, lerp(1.7, 2.3, effFlash)), ringOffColor, throttledAlpha, opts.bounds, true);
    }
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);

  if (!isDetonate) {
    const mineR = outerR * 0.62;
    const litSlots = fuse > 0.01 ? clamp(Math.ceil(fuse * 6), 1, 6) : 0;
    let fuseSegs = 0;
    if (litSlots > 0) {
      const slotPitch = TWO_PI / 6, slotSpan = slotPitch * 0.64;
      for (let i = 0; i < litSlots; i += 1) {
        const a0 = -Math.PI * 0.5 + i * slotPitch - slotSpan * 0.5, a1 = a0 + slotSpan * 0.5, a2 = a0 + slotSpan;
        const x1 = opts.x + Math.cos(a1) * outerR, y1 = opts.y + Math.sin(a1) * outerR;
        fuseSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, fuseSegs, opts.x + Math.cos(a0) * outerR, opts.y + Math.sin(a0) * outerR, x1, y1, hasClip, loX, hiX, loY, hiY);
        fuseSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, fuseSegs, x1, y1, opts.x + Math.cos(a2) * outerR, opts.y + Math.sin(a2) * outerR, hasClip, loX, hiX, loY, hiY);
      }
    }
    const fuseW = lerp(1.7 + 0.5 * fuse, 2.5 + 0.7 * fuse, effFlash);
    const rimW = lerp(1.7, 2.5, effFlash);
    const coreR = Math.min(mineR * 0.78, Math.max(2.2, mineR * (0.30 + 0.22 * fuse)));

    // Pass 0: Unified +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before chassis & foreground (WebGL & Canvas2D)
    let backStyle = false;
    if (fuseSegs > 0) {
      backStyle = strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, fuseSegs, fuseW + 2.0, 0x0d1015, backAlpha, opts.bounds, backStyle);
    }
    backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, opts.x, opts.y, mineR, rimW + 2.0, 0x0d1015, backAlpha, opts.bounds, false, backStyle);
    fillClippedCenteredDiamond(g, opts.x, opts.y, coreR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle);

    // Pass 1: Dark gunmetal hex chassis + glowing fuse slots, rim & central core diamond
    fillClippedHexagon(g, UNIT_CIRCLE_6_FLAT, opts.x, opts.y, mineR, hasClip, loX, hiX, loY, hiY, 0x2a2422, 0.96);
    if (fuseSegs > 0) {
      strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, fuseSegs, fuseW, ringColor, lerp(0.86, 0.98, effFlash), opts.bounds);
    }
    drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, opts.x, opts.y, mineR, rimW, ringColor, lerp(0.88, 0.98, effFlash), opts.bounds);
    fillClippedCenteredDiamond(g, opts.x, opts.y, coreR, hasClip, loX, hiX, loY, hiY, shardColor, lerp(0.88, 0.99, effFlash));
    return;
  }

  const outerW = lerp(2.5, 3.8, effFlash) * (0.52 + 0.48 * fade);
  const innerR = outerR * 0.64, innerW = lerp(1.6, 2.4, effFlash) * (0.50 + 0.50 * fade);
  const shardStep = TWO_PI / 6, shardInR = outerR * 0.34, shardW = lerp(1.8, 2.7, effFlash) * (0.55 + 0.45 * fade);
  let shardSegs = 0;
  for (let i = 0; i < 6; i += 1) {
    const a = phase + i * shardStep + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 19 + 7) * 0.08 : 0);
    const ca = Math.cos(a), sa = Math.sin(a), shardOutR = outerR * ((i & 1) === 0 ? 0.98 : 0.88);
    shardSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, shardSegs, opts.x + ca * shardInR, opts.y + sa * shardInR, opts.x + ca * shardOutR, opts.y + sa * shardOutR, hasClip, loX, hiX, loY, hiY);
  }

  // Translucent scorch bed (< 0.23 alpha, constant across Flash so wash never darkens brighter asphalt) underneath Pass-0 dark backing
  fillClippedOctagon(g, opts.x, opts.y, outerR * 0.48 * (1 - 0.20 * t), phase + Math.PI / 8, hasClip, loX, hiX, loY, hiY, scorchColor, visFade * 0.22);

  // Pass 0: Unified +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before ALL foreground (WebGL & Canvas2D)
  drawArcOutlineFast(g, opts.x, opts.y, outerR + 1.0, phase, phase + TWO_PI, 12, outerW + 2.0, 0x0d1015, backAlpha, opts.bounds, true);
  drawArcOutlineFast(g, opts.x, opts.y, innerR, phase + Math.PI / 6, phase + Math.PI / 6 + TWO_PI, 8, innerW + 2.0, 0x0d1015, backAlpha, opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, shardSegs, shardW + 2.0, 0x0d1015, backAlpha, opts.bounds);

  // Pass 1: Foreground outer/inner blast rings + 6 radial cinderlet shards
  drawArcOutlineFast(g, opts.x, opts.y, outerR, phase, phase + TWO_PI, 12, outerW, ringColor, visFade * lerp(0.88, 0.98, effFlash), opts.bounds, true);
  drawArcOutlineFast(g, opts.x, opts.y, innerR, phase + Math.PI / 6, phase + Math.PI / 6 + TWO_PI, 8, innerW, shardColor, visFade * lerp(0.86, 0.96, effFlash), opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, shardSegs, shardW, shardColor, visFade * lerp(0.88, 0.98, effFlash), opts.bounds);
}

/** #52 战壕近防闸: upward semicircular anti-melee defense-line baffle pulse + 5 jagged brass-amber spikes, clipped to bounds. */
export function drawTrenchBaffleSpikePulse(g: ProceduralGraphicsLike, opts: TrenchBaffleSpikePulseOptions): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardRadius(opts.radiusPx) || !Number.isFinite(opts.progress)) return;
  const t = clamp01(opts.progress), fade = 1 - t;
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;

  const visFade = 1 - t * t;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;

  const leadR = Math.min(opts.radiusPx, Math.max(Math.min(10, opts.radiusPx), opts.radiusPx * (0.24 + 0.76 * (1 - fade * fade))));
  const innerR = leadR * 0.64;

  // Monotonic brass-amber anti-melee baffle palette (0xd8a84e -> 0xfbe08a bright; Flash-OFF rawL < 0.55)
  const baffleBedColor = lerpColorHex(0x4c3c1e, 0x7c622e, effFlash);
  const arcOffColor = 0xd8a84e, arcColor = lerpColorHex(arcOffColor, 0xfbe08a, effFlash);
  const spikeColor = lerpColorHex(0xe4b85e, 0xfff0b2, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.050, 0.056, effFlash) * clamp01(alphaScale / 0.24);
    drawArcOutlineFast(g, opts.x, opts.y, leadR, -Math.PI, 0, 12, Math.min(leadR * 0.45, lerp(2.0, 2.8, effFlash) * (0.55 + 0.45 * fade)), arcOffColor, throttledAlpha, opts.bounds, true);
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const leadW = lerp(2.8, 4.2, effFlash) * (0.55 + 0.45 * fade);
  const innerW = lerp(1.7, 2.5, effFlash) * (0.50 + 0.50 * fade);
  const baseR = innerR * 0.88, midR = leadR * 0.78, halfA = 0.075;
  const padInR = Math.max(0.25, baseR - 1.0), padHalfA = halfA + 1.0 / Math.max(8, midR);
  const spikeAlpha = visFade * lerp(0.88, 0.98, effFlash);
  const barW = lerp(1.8, 2.6, effFlash) * (0.55 + 0.45 * fade), barBackW = barW + 2.0;
  const barY = opts.y - barBackW * 0.5, barHalfX = leadR * 0.86;

  // Translucent upward baffle apron (constant alpha across Flash so dark wash never drops luminance) underneath Pass-0 dark backing
  const apronIn = leadR * 0.22, apronOut = leadR * 0.70, apronAlpha = visFade * 0.12, sliceStep = Math.PI / 3;
  let apronStyleSet = false;
  for (let s = 0; s < 3; s += 1) {
    const a0 = -Math.PI + s * sliceStep, a1 = a0 + sliceStep;
    if (fillClippedQuad(g, opts.x + Math.cos(a0) * apronIn, opts.y + Math.sin(a0) * apronIn, opts.x + Math.cos(a0) * apronOut, opts.y + Math.sin(a0) * apronOut, opts.x + Math.cos(a1) * apronOut, opts.y + Math.sin(a1) * apronOut, opts.x + Math.cos(a1) * apronIn, opts.y + Math.sin(a1) * apronIn, hasClip, loX, hiX, loY, hiY, baffleBedColor, apronAlpha, apronStyleSet)) apronStyleSet = true;
  }

  // Pass 0: Unified +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before ALL foreground (WebGL & Canvas2D)
  drawArcOutlineFast(g, opts.x, opts.y, leadR + 1.0, -Math.PI, 0, 14, leadW + 2.0, 0x0d1015, backAlpha, opts.bounds, true);
  drawArcOutlineFast(g, opts.x, opts.y, innerR, -Math.PI * 0.96, -Math.PI * 0.04, 10, innerW + 2.0, 0x0d1015, backAlpha, opts.bounds);
  let spikeBackSt = false;
  for (let i = 0; i < 5; i += 1) {
    const a = BULWARK_STRUT_ANGLES[i]!, tipScale = i === 2 ? 0.99 : i === 1 || i === 3 ? 0.96 : 0.92;
    const rTip = Math.min(leadR + 1.0, leadR * tipScale + 1.0);
    if (fillClippedQuad(g, opts.x + Math.cos(a) * padInR, opts.y + Math.sin(a) * padInR, opts.x + Math.cos(a - padHalfA) * midR, opts.y + Math.sin(a - padHalfA) * midR, opts.x + Math.cos(a) * rTip, opts.y + Math.sin(a) * rTip, opts.x + Math.cos(a + padHalfA) * midR, opts.y + Math.sin(a + padHalfA) * midR, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, spikeBackSt)) spikeBackSt = true;
  }
  drawSegmentQuadFast(g, opts.x - barHalfX, barY, opts.x + barHalfX, barY, barBackW, 0x0d1015, backAlpha, opts.bounds);

  // Pass 1: Foreground arcs, 5 jagged brass-amber anti-melee spikes & defense-line horizontal base bar (all y <= opts.y)
  drawArcOutlineFast(g, opts.x, opts.y, leadR, -Math.PI, 0, 14, leadW, arcColor, visFade * lerp(0.88, 0.98, effFlash), opts.bounds, true);
  drawArcOutlineFast(g, opts.x, opts.y, innerR, -Math.PI * 0.96, -Math.PI * 0.04, 10, innerW, spikeColor, visFade * lerp(0.86, 0.96, effFlash), opts.bounds);
  let spikeFgSt = false;
  for (let i = 0; i < 5; i += 1) {
    const a = BULWARK_STRUT_ANGLES[i]!, tipScale = i === 2 ? 0.99 : i === 1 || i === 3 ? 0.96 : 0.92;
    const rTip = leadR * tipScale;
    if (fillClippedQuad(g, opts.x + Math.cos(a) * baseR, opts.y + Math.sin(a) * baseR, opts.x + Math.cos(a - halfA) * midR, opts.y + Math.sin(a - halfA) * midR, opts.x + Math.cos(a) * rTip, opts.y + Math.sin(a) * rTip, opts.x + Math.cos(a + halfA) * midR, opts.y + Math.sin(a + halfA) * midR, hasClip, loX, hiX, loY, hiY, spikeColor, spikeAlpha, spikeFgSt)) spikeFgSt = true;
  }
  drawSegmentQuadFast(g, opts.x - barHalfX, barY, opts.x + barHalfX, barY, barW, arcColor, visFade * lerp(0.88, 0.98, effFlash), opts.bounds);
}

/** #59 焊修机蜂坞: compact octagonal autonomous weld drone + directional emerald-mint weld arc to turret (fillStyleCalls <= 10), clipped to bounds. */
export function drawWeldDroneUnit(g: ProceduralGraphicsLike, opts: WeldDroneUnitOptions): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardCoord(opts.targetX) || !isSafeCardCoord(opts.targetY) || !isSafeCardRadius(opts.radiusPx)) return;
  const tier0Boosted = opts.tier0Boosted === true;
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (alphaScale <= 0.001) return;

  const pulse = Number.isFinite(opts.weldPulse) ? clamp01(opts.weldPulse) : 0;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const rm = opts.reducedMotion === true;
  const safeTimeSec = sanitizePhaseTimeSec(opts.timeSec);
  const pulse01 = rm ? 0 : 0.5 + 0.5 * Math.sin(safeTimeSec * (tier0Boosted ? 1.7 : 1.3) * TWO_PI); // Strictly < 2.0 Hz
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));
  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;

  const dx = opts.targetX - opts.x, dy = opts.targetY - opts.y, dist = Math.hypot(dx, dy);
  const ux = dist > 1e-4 ? dx / dist : 0, uy = dist > 1e-4 ? dy / dist : 1, px = -uy, py = ux, r = opts.radiusPx;

  // Monotonic emerald-mint autonomous weld palette (0x5ad4a8 -> 0x9cf5d2 bright; Flash-OFF rawL < 0.55)
  const rimColor = lerpColorHex(tier0Boosted ? 0x60d6ac : 0x8fa8b8, tier0Boosted ? 0xb4fae0 : 0xc4d8e6, flashPulse);
  const mintOffColor = 0x5ad4a8, mintColor = lerpColorHex(mintOffColor, 0x9cf5d2, flashPulse);

  if (alphaScale < 0.99) {
    const throttledAlpha = lerp(0.050, 0.056, effFlash) * clamp01(alphaScale / 0.24);
    const styleSet = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, r, Math.min(r * 0.5, lerp(1.6, 2.2, effFlash)), mintOffColor, throttledAlpha, opts.bounds, true, false);
    if (pulse > 0.01 && dist > r + 2.5) {
      const startR = r + 1.5;
      const beamSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, 0, opts.x + ux * startR, opts.y + uy * startR, opts.targetX, opts.targetY, hasClip, loX, hiX, loY, hiY);
      strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, beamSegs, lerp(1.3, 1.9, effFlash) * (0.65 + 0.35 * pulse), mintOffColor, throttledAlpha, opts.bounds, styleSet);
    }
    return;
  }

  const backAlpha = lerp(0.75, 0.76, effFlash);
  const rimW = lerp(1.7, 2.4, effFlash), strutW = lerp(1.4, 2.0, effFlash), mintW = lerp(1.7 + 0.6 * pulse, 2.5 + 0.8 * pulse, effFlash);
  const nozzleIn = r * 0.44, nozzleOut = r * 1.16, nozzleTipX = opts.x + ux * nozzleOut, nozzleTipY = opts.y + uy * nozzleOut;
  const hasWeldArc = pulse > 0.01 && dist > nozzleOut + 2.0;
  const arcAmp = rm ? 0 : Math.min(7.5, dist * 0.055) * (0.45 + 0.55 * pulse) * (1 + 0.25 * effFlash * (pulse01 * 2 - 1));
  const arcM1X = lerp(nozzleTipX, opts.targetX, 0.34) + px * arcAmp, arcM1Y = lerp(nozzleTipY, opts.targetY, 0.34) + py * arcAmp;
  const arcM2X = lerp(nozzleTipX, opts.targetX, 0.68) - px * arcAmp * 0.75, arcM2Y = lerp(nozzleTipY, opts.targetY, 0.68) - py * arcAmp * 0.75;
  const coreR = Math.min(r * 0.75, Math.max(2.6, r * (0.30 + (tier0Boosted ? 0.10 : 0) + 0.08 * pulse)));
  const hasSpark = pulse > 0.01 && (!hasClip || (opts.targetX >= loX && opts.targetX <= hiX && opts.targetY >= loY && opts.targetY <= hiY));
  const sparkR = Math.max(2.6, r * (0.26 + 0.22 * pulse));

  let rotorSegs = 0;
  for (let i = 0; i < 4; i += 1) {
    const cxu = STAKE_DIAG_UNIT[i * 2]!, syu = STAKE_DIAG_UNIT[i * 2 + 1]!;
    rotorSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, rotorSegs, opts.x + cxu * r * 0.66, opts.y + syu * r * 0.66, opts.x + cxu * r * 1.10, opts.y + syu * r * 1.10, hasClip, loX, hiX, loY, hiY);
  }
  let allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, rotorSegs, opts.x + ux * nozzleIn, opts.y + uy * nozzleIn, nozzleTipX, nozzleTipY, hasClip, loX, hiX, loY, hiY);
  if (tier0Boosted) {
    allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, opts.x + px * r * 0.84 - ux * r * 0.16, opts.y + py * r * 0.84 - uy * r * 0.16, opts.x + px * r * 1.28 + ux * r * 0.26, opts.y + py * r * 1.28 + uy * r * 0.26, hasClip, loX, hiX, loY, hiY);
    allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, opts.x - px * r * 0.84 - ux * r * 0.16, opts.y - py * r * 0.84 - uy * r * 0.16, opts.x - px * r * 1.28 + ux * r * 0.26, opts.y - py * r * 1.28 + uy * r * 0.26, hasClip, loX, hiX, loY, hiY);
  }
  if (hasWeldArc) {
    allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, nozzleTipX, nozzleTipY, arcM1X, arcM1Y, hasClip, loX, hiX, loY, hiY);
    allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, arcM1X, arcM1Y, arcM2X, arcM2Y, hasClip, loX, hiX, loY, hiY);
    allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, arcM2X, arcM2Y, opts.targetX, opts.targetY, hasClip, loX, hiX, loY, hiY);
  }

  // Pass 0: Unified +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before hull & foreground (WebGL & Canvas2D; 1 fillStyle in WebGL)
  let backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, r, rimW + 2.0, 0x0d1015, backAlpha, opts.bounds, false, false);
  backStyle = strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, allSegs, Math.max(strutW, mintW) + 2.0, 0x0d1015, backAlpha, opts.bounds, backStyle);
  if (fillClippedOctagon(g, opts.x, opts.y, coreR + 1.0, Math.PI / 8, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle)) backStyle = true;
  if (hasSpark) {
    fillClippedCenteredDiamond(g, opts.targetX, opts.targetY, sparkR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle);
  }

  // Pass 1: Dark steel hull + batched rim/rotor, emerald-mint weld arc & core/spark passes (total fillStyleCalls <= 6, strictly <= 10)
  fillClippedOctagon(g, opts.x, opts.y, r, Math.PI / 8, hasClip, loX, hiX, loY, hiY, 0x262e36, 0.96);

  const rimAlpha = lerp(0.90, 0.98, effFlash);
  const rimStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, r, rimW, rimColor, rimAlpha, opts.bounds, false, false);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, rotorSegs, strutW, rimColor, rimAlpha, opts.bounds, rimStyle);

  const mintSegs = allSegs - rotorSegs, mintOffset = rotorSegs * 4;
  for (let i = 0; i < mintSegs * 4; i += 1) BATCH2B_SEG_SCRATCH[i] = BATCH2B_SEG_SCRATCH[mintOffset + i]!;
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, mintSegs, mintW, mintColor, lerp(0.86, 0.98, effFlash), opts.bounds);

  const coreAlpha = clamp01(lerp(0.88, 0.99, effFlash));
  const coreStyle = fillClippedOctagon(g, opts.x, opts.y, coreR, Math.PI / 8, hasClip, loX, hiX, loY, hiY, mintColor, coreAlpha);
  if (hasSpark) {
    fillClippedCenteredDiamond(g, opts.targetX, opts.targetY, sparkR, hasClip, loX, hiX, loY, hiY, mintColor, coreAlpha, coreStyle);
  }
}

// ---------------------------------------------------------------------------
// Batch 3B Clipped Battlefield FX (#25 Slag Bleed Heat Band, #32 Choke Bore Focus Cones, #45 Slag Contagion Link Burst, #46 Shred Resonance Arc, #53 Emergency Bulkhead Shutter)
// ---------------------------------------------------------------------------

function strokeTailScratchSegs(
  g: ProceduralGraphicsLike,
  headSegs: number,
  totalSegs: number,
  width: number,
  color: number,
  alpha: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  const tailSegs = totalSegs - headSegs;
  if (tailSegs <= 0) return;
  const off = headSegs * 4;
  for (let i = 0; i < tailSegs * 4; i += 1) BATCH2B_SEG_SCRATCH[i] = BATCH2B_SEG_SCRATCH[off + i]!;
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, tailSegs, width, color, alpha, bounds);
}

function drawBandRailsThrottled(
  g: ProceduralGraphicsLike,
  x0: number,
  x1: number,
  topY: number,
  botY: number,
  throtW: number,
  color: number,
  alpha: number,
  hasClip: boolean,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
  bounds?: ClipBoundsRect | undefined,
): void {
  const halfW = throtW * 0.5;
  let segs = 0;
  if (botY - topY > 7.0) {
    segs = appendClippedSeg(BATCH2B_SEG_SCRATCH, segs, x0, topY + halfW, x1, topY + halfW, hasClip, loX, hiX, loY, hiY);
    segs = appendClippedSeg(BATCH2B_SEG_SCRATCH, segs, x0, botY - halfW, x1, botY - halfW, hasClip, loX, hiX, loY, hiY);
  } else {
    const midY = (topY + botY) * 0.5;
    segs = appendClippedSeg(BATCH2B_SEG_SCRATCH, segs, x0, midY, x1, midY, hasClip, loX, hiX, loY, hiY);
  }
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, segs, throtW, color, alpha, bounds);
}

/** #25 沥渣导热管: defense-line thermal exhaust heat band with forge-amber/vermilion vented heat ribs & pulsing upward louver bars, clipped to bounds. */
export function drawSlagBleedHeatBand(g: ProceduralGraphicsLike, opts: SlagBleedHeatBandOptions): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.leftX) || !isSafeCardCoord(opts.rightX) || !isSafeCardCoord(opts.defenseY) || !isSafeCardRadius(opts.bandDepthPx) || !Number.isFinite(opts.ventProgress) || !Number.isFinite(opts.heatRatio)) return;
  const x0 = Math.min(opts.leftX, opts.rightX), x1 = Math.max(opts.leftX, opts.rightX), spanX = x1 - x0;
  if (spanX <= 1e-3) return;
  const vent = clamp01(opts.ventProgress), alphaScale = resolveAlphaScale(opts.alphaScale);
  if (vent <= 0.001 || alphaScale <= 0.001) return;

  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const topY = opts.defenseY - opts.bandDepthPx, botY = opts.defenseY;
  if (hasClip && (x1 < loX || x0 > hiX || botY < loY || topY > hiY)) return;

  const heat = clamp01(opts.heatRatio), visFade = 1 - (1 - vent) * (1 - vent);
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const rm = opts.reducedMotion === true;
  const safeTimeSec = sanitizePhaseTimeSec(opts.timeSec);
  const pulse01 = rm ? 0 : 0.5 + 0.5 * Math.sin(safeTimeSec * 1.35 * TWO_PI); // Strictly < 2.0 Hz; Flash-OFF & reducedMotion stay steady-state
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));

  // Monotonic thermal forge-amber/vermilion palette (WCAG >= 3.05:1 over Pass-0 across all vent ratios; Flash-OFF rawL < 0.55)
  const bedColor = lerpColorHex(0x522112, 0x8c3818, effFlash);
  const railOffColor = lerpColorHex(0xf6a64c, 0xf8b054, heat);
  const railColor = lerpColorHex(railOffColor, lerpColorHex(0xffd07a, 0xffe49c, heat), flashPulse);
  const louverColor = lerpColorHex(lerpColorHex(0xf4aa50, 0xf8b458, heat), lerpColorHex(0xffdc88, 0xfff0b2, heat), flashPulse);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.050, 0.056, effFlash) * clamp01(alphaScale / 0.24);
    drawBandRailsThrottled(g, x0, x1, topY, botY, Math.min(opts.bandDepthPx * 0.4, lerp(1.8, 2.5, effFlash)), railOffColor, throttledAlpha, hasClip, loX, hiX, loY, hiY, opts.bounds);
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const depthScale = Math.min(1, opts.bandDepthPx / 5.2);
  const rawRailW = lerp(2.2, 3.2, effFlash);
  const railW = rawRailW * depthScale, louverW = lerp(1.7, 2.5, effFlash) * depthScale, backStrokeW = (rawRailW + 2.0) * depthScale;
  const railInset = 2.6 * depthScale;
  const topRailY = topY + railInset, botRailY = botY - railInset, innerH = Math.max(0, botRailY - topRailY);

  let railSegs = 0;
  if (innerH > 1.0) {
    railSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, railSegs, x0, topRailY, x1, topRailY, hasClip, loX, hiX, loY, hiY);
    railSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, railSegs, x0, botRailY, x1, botRailY, hasClip, loX, hiX, loY, hiY);
  } else {
    const midY = (topY + botY) * 0.5;
    railSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, railSegs, x0, midY, x1, midY, hasClip, loX, hiX, loY, hiY);
  }

  let allSegs = railSegs;
  if (innerH >= 10) {
    const riseShift = !rm && effFlash > 0 ? Math.min(8, innerH * 0.06) * effFlash * pulse01 : 0;
    const dashGap = Math.min(18, spanX * 0.05), dashW = (spanX - dashGap * 4) / 3;
    if (dashW > 2) {
      for (let row = 0; row < 3; row += 1) {
        const ly = Math.max(topRailY + 5.2, botRailY - innerH * (0.24 + row * 0.26) - riseShift);
        for (let col = 0; col < 3; col += 1) {
          const dx0 = x0 + dashGap + col * (dashW + dashGap);
          allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, dx0, ly, dx0 + dashW, ly, hasClip, loX, hiX, loY, hiY);
        }
      }
    }
    for (let rib = 0; rib < 5; rib += 1) {
      const rx = x0 + spanX * ((rib + 0.5) / 5);
      const ribLen = Math.min(innerH * 0.82, innerH * (0.20 + 0.24 * heat) * ((rib & 1) === 0 ? 1.0 : 0.72));
      if (ribLen > 2) allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, rx, botRailY, rx, botRailY - ribLen, hasClip, loX, hiX, loY, hiY);
    }
  }

  // Translucent thermal exhaust bed (constant alpha across Flash so dark wash never drops luminance) underneath Pass-0 dark backing
  fillClippedQuad(g, x0, topY, x1, topY, x1, botY, x0, botY, hasClip, loX, hiX, loY, hiY, bedColor, visFade * (0.14 + 0.05 * heat), false);

  // Pass 0: Unified +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before ALL foreground (WebGL & Canvas2D)
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, allSegs, backStrokeW, 0x0d1015, backAlpha, opts.bounds, false);

  // Pass 1: Foreground thermal frontier/manifold rails + pulsing upward louver bars & exhaust heat ribs
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, railSegs, railW, railColor, visFade * lerp(0.90, 0.99, effFlash), opts.bounds);
  strokeTailScratchSegs(g, railSegs, allSegs, louverW, louverColor, visFade * lerp(0.88, 0.98, effFlash), opts.bounds);
}

/** #32 缩膛收束套: tightened magnetic choke-bore muzzle collar fins + converging precision sightline & focus chevrons along aimAngle, clipped to bounds. */
export function drawChokeBoreFocusCones(g: ProceduralGraphicsLike, opts: ChokeBoreFocusConesOptions): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardCoord(opts.aimAngle) || !isSafeCardRadius(opts.rangePx) || !Number.isFinite(opts.halfAngleRad) || opts.halfAngleRad < 0 || !Number.isFinite(opts.focusRatio)) return;
  const focus = clamp01(opts.focusRatio), alphaScale = resolveAlphaScale(opts.alphaScale);
  if (focus <= 0.001 || alphaScale <= 0.001) return;

  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const visFade = 1 - (1 - focus) * (1 - focus);
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const rm = opts.reducedMotion === true;
  const safeTimeSec = sanitizePhaseTimeSec(opts.timeSec);
  const pulse01 = rm ? 0 : 0.5 + 0.5 * Math.sin(safeTimeSec * 1.45 * TWO_PI); // Strictly < 2.0 Hz
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));

  const ux = Math.cos(opts.aimAngle), uy = Math.sin(opts.aimAngle), px = -uy, py = ux;
  const tightHalf = clamp(opts.halfAngleRad, 0.015, 0.32), wideHalf = Math.min(0.46, Math.max(tightHalf * 2.8, 0.18));

  // Monotonic industrial steel-cyan / cobalt pierce palette (WCAG >= 3.05:1 over Pass-0; Flash-OFF rawL < 0.55)
  const bedColor = lerpColorHex(0x1b3a58, 0x326a9e, effFlash);
  const beamOffColor = 0x6ab8e2, beamColor = lerpColorHex(beamOffColor, 0xa8e6ff, flashPulse);
  const finColor = lerpColorHex(0x7cc8ec, 0xd4f6ff, flashPulse);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.048, 0.054, effFlash) * clamp01(alphaScale / 0.24);
    const throtW = lerp(1.6, 2.3, effFlash), minSepStart = (2.3 + 3.0) / (2 * Math.sin(tightHalf));
    let segs = 0;
    if (opts.rangePx > minSepStart + 4.0) {
      const cL = Math.cos(opts.aimAngle - tightHalf), sL = Math.sin(opts.aimAngle - tightHalf);
      const cR = Math.cos(opts.aimAngle + tightHalf), sR = Math.sin(opts.aimAngle + tightHalf);
      segs = appendClippedSeg(BATCH2B_SEG_SCRATCH, segs, opts.x + cL * minSepStart, opts.y + sL * minSepStart, opts.x + cL * opts.rangePx, opts.y + sL * opts.rangePx, hasClip, loX, hiX, loY, hiY);
      segs = appendClippedSeg(BATCH2B_SEG_SCRATCH, segs, opts.x + cR * minSepStart, opts.y + sR * minSepStart, opts.x + cR * opts.rangePx, opts.y + sR * opts.rangePx, hasClip, loX, hiX, loY, hiY);
    } else {
      const r0 = opts.rangePx * 0.12;
      segs = appendClippedSeg(BATCH2B_SEG_SCRATCH, segs, opts.x + ux * r0, opts.y + uy * r0, opts.x + ux * opts.rangePx, opts.y + uy * opts.rangePx, hasClip, loX, hiX, loY, hiY);
    }
    strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, segs, throtW, beamOffColor, throttledAlpha, opts.bounds);
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const rStart = Math.min(10, opts.rangePx * 0.10);
  const collarEnd = Math.min(opts.rangePx * 0.42, Math.max(Math.min(opts.rangePx * 0.65, 24), opts.rangePx * 0.22));
  const tanTight = Math.tan(tightHalf), w0 = Math.max(2.5, rStart * tanTight);
  const wCollar = Math.max(2.5, collarEnd * tanTight), w1 = Math.max(wCollar + 0.5, opts.rangePx * tanTight);
  const finInStart = Math.max(wCollar + 4.0, rStart * Math.tan(wideHalf) + 6.5 - 1.5 * focus), finInEnd = wCollar + 1.4;
  const finThick = clamp(opts.rangePx * 0.032, 3.0, 6.0);
  const railW = lerp(1.8, 2.6, effFlash), chevW = lerp(1.5, 2.2, effFlash), backStrokeW = railW + 2.0;
  const pipR = clamp(opts.rangePx * 0.022, 2.6, 4.6), pipX = opts.x + ux * collarEnd, pipY = opts.y + uy * collarEnd;

  let beamSegs = 0;
  beamSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, beamSegs, opts.x + ux * collarEnd + px * wCollar, opts.y + uy * collarEnd + py * wCollar, opts.x + ux * opts.rangePx + px * w1, opts.y + uy * opts.rangePx + py * w1, hasClip, loX, hiX, loY, hiY);
  beamSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, beamSegs, opts.x + ux * collarEnd - px * wCollar, opts.y + uy * collarEnd - py * wCollar, opts.x + ux * opts.rangePx - px * w1, opts.y + uy * opts.rangePx - py * w1, hasClip, loX, hiX, loY, hiY);
  beamSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, beamSegs, opts.x + ux * rStart, opts.y + uy * rStart, opts.x + ux * opts.rangePx, opts.y + uy * opts.rangePx, hasClip, loX, hiX, loY, hiY);

  let allSegs = beamSegs;
  const refOut0 = finInStart + finThick + 2.5, refOut1 = finInStart * 0.85 + finThick + 1.0, refEnd = collarEnd * 0.82;
  allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, opts.x + ux * rStart + px * refOut0, opts.y + uy * rStart + py * refOut0, opts.x + ux * refEnd + px * refOut1, opts.y + uy * refEnd + py * refOut1, hasClip, loX, hiX, loY, hiY);
  allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, opts.x + ux * rStart - px * refOut0, opts.y + uy * rStart - py * refOut0, opts.x + ux * refEnd - px * refOut1, opts.y + uy * refEnd - py * refOut1, hasClip, loX, hiX, loY, hiY);

  if (opts.rangePx - collarEnd > 14) {
    const chevBack = Math.min(12, (opts.rangePx - collarEnd) * 0.14), wingDelta = clamp(opts.rangePx * 0.045, 4.5, 9.0);
    for (let i = 0; i < 3; i += 1) {
      const sTip = lerp(collarEnd, opts.rangePx, 0.44 + i * 0.21), sBack = Math.max(collarEnd + 2, sTip - chevBack);
      const tipLatOsc = rm ? 0 : 0.10 * effFlash * pulse01;
      const tipLat = Math.max(1.5, Math.max(2.5, sTip * tanTight) * (0.95 - tipLatOsc)), wingLat = tipLat + wingDelta;
      allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, opts.x + ux * sBack + px * wingLat, opts.y + uy * sBack + py * wingLat, opts.x + ux * sTip + px * tipLat, opts.y + uy * sTip + py * tipLat, hasClip, loX, hiX, loY, hiY);
      allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, opts.x + ux * sBack - px * wingLat, opts.y + uy * sBack - py * wingLat, opts.x + ux * sTip - px * tipLat, opts.y + uy * sTip - py * tipLat, hasClip, loX, hiX, loY, hiY);
    }
  }

  // Translucent tightened focus cone bed (<= 0.24 alpha) underneath Pass-0 dark backing
  fillClippedQuad(g, opts.x + ux * rStart + px * w0, opts.y + uy * rStart + py * w0, opts.x + ux * opts.rangePx + px * w1, opts.y + uy * opts.rangePx + py * w1, opts.x + ux * opts.rangePx - px * w1, opts.y + uy * opts.rangePx - py * w1, opts.x + ux * rStart - px * w0, opts.y + uy * rStart - py * w0, hasClip, loX, hiX, loY, hiY, bedColor, visFade * lerp(0.14, 0.24, effFlash), false);

  // Pass 0: Unified +1.0px/side fin & diamond backing + +2.0px stroke backing strictly before ALL foreground (WebGL & Canvas2D)
  let backStyle = false;
  const bS0 = rStart - 1.0, bS1 = collarEnd + 1.0;
  for (let side = -1; side <= 1; side += 2) {
    const bIn0 = side * (finInStart - 1.0), bIn1 = side * (finInEnd - 1.0), bOut0 = side * (finInStart + finThick + 1.0), bOut1 = side * (finInEnd + finThick + 1.0);
    if (fillClippedQuad(g, opts.x + ux * bS0 + px * bIn0, opts.y + uy * bS0 + py * bIn0, opts.x + ux * bS1 + px * bIn1, opts.y + uy * bS1 + py * bIn1, opts.x + ux * bS1 + px * bOut1, opts.y + uy * bS1 + py * bOut1, opts.x + ux * bS0 + px * bOut0, opts.y + uy * bS0 + py * bOut0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle)) backStyle = true;
  }
  backStyle = strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, allSegs, backStrokeW, 0x0d1015, backAlpha, opts.bounds, backStyle);
  fillClippedCenteredDiamond(g, pipX, pipY, pipR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle);

  // Pass 1: Foreground magnetic choke fins, flanking tight rails + center sightline, converging chevrons & focus lock diamond
  const beamAlpha = visFade * lerp(0.88, 0.98, effFlash);
  let finStyle = false;
  for (let side = -1; side <= 1; side += 2) {
    const fIn0 = side * finInStart, fIn1 = side * finInEnd, fOut0 = side * (finInStart + finThick), fOut1 = side * (finInEnd + finThick);
    if (fillClippedQuad(g, opts.x + ux * rStart + px * fIn0, opts.y + uy * rStart + py * fIn0, opts.x + ux * collarEnd + px * fIn1, opts.y + uy * collarEnd + py * fIn1, opts.x + ux * collarEnd + px * fOut1, opts.y + uy * collarEnd + py * fOut1, opts.x + ux * rStart + px * fOut0, opts.y + uy * rStart + py * fOut0, hasClip, loX, hiX, loY, hiY, beamColor, beamAlpha, finStyle)) finStyle = true;
  }
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, beamSegs, railW, beamColor, beamAlpha, opts.bounds);
  strokeTailScratchSegs(g, beamSegs, allSegs, chevW, finColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds);
  fillClippedCenteredDiamond(g, pipX, pipY, pipR, hasClip, loX, hiX, loY, hiY, finColor, visFade * lerp(0.88, 0.99, effFlash));
}

/** #45 灰疫传裂: infected asher death-spread contagion burst with fractured hexagonal spore-ring + up to 3 segmented contagion transfer tendrils in sulfur-gold, clipped to bounds. */
export function drawSlagContagionLinkBurst(g: ProceduralGraphicsLike, opts: SlagContagionLinkBurstOptions): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardRadius(opts.radiusPx) || !Number.isFinite(opts.progress)) return;
  const t = clamp01(opts.progress), fade = 1 - t, alphaScale = resolveAlphaScale(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;

  const visFade = 1 - t * t, easeOut = 1 - fade * fade, effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;
  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const curR = Math.min(opts.radiusPx, Math.max(Math.min(8, opts.radiusPx), opts.radiusPx * (0.30 + 0.70 * easeOut))), ringR = curR * 0.46;

  // Monotonic toxic sulfur-gold chain palette (WCAG >= 3.05:1 over Pass-0; Flash-OFF rawL < 0.55)
  const bedColor = lerpColorHex(0x423e12, 0x766e1e, effFlash);
  const ringOffColor = 0xc8bc3c, ringColor = lerpColorHex(ringOffColor, 0xfff48c, effFlash);
  const tendrilColor = lerpColorHex(0xb8c644, 0xeaff98, effFlash);

  const targets = opts.targets;
  if (targets !== undefined && !Array.isArray(targets)) {
    return;
  }
  const explicitEmptyTargets =
    (Array.isArray(targets) && targets.length === 0) ||
    (opts.targetCount !== undefined &&
      Number.isFinite(opts.targetCount) &&
      Math.floor(opts.targetCount) <= 0);
  if (explicitEmptyTargets) {
    return;
  }

  // Resolve up to 3 target endpoints into zero-alloc CONTAGION_TARGETS_SCRATCH
  let tCount = 0;
  if (Array.isArray(targets) && targets.length > 0) {
    const maxExplicit =
      opts.targetCount !== undefined && Number.isFinite(opts.targetCount)
        ? clamp(Math.floor(opts.targetCount), 0, 3)
        : 3;
    const scanLen = Math.min(targets.length, 64);
    for (let i = 0; i < scanLen && tCount < maxExplicit; i += 1) {
      const pt = targets[i];
      if (
        pt !== undefined &&
        pt !== null &&
        typeof pt === 'object' &&
        !Array.isArray(pt) &&
        isSafeCardCoord(pt.x) &&
        isSafeCardCoord(pt.y) &&
        Math.hypot(pt.x - opts.x, pt.y - opts.y) > 1e-3
      ) {
        CONTAGION_TARGETS_SCRATCH[tCount * 2] = pt.x; CONTAGION_TARGETS_SCRATCH[tCount * 2 + 1] = pt.y; tCount += 1;
      }
    }
    if (tCount === 0) {
      return;
    }
  } else {
    const maxFlat = opts.targetCount !== undefined && Number.isFinite(opts.targetCount) ? clamp(Math.floor(opts.targetCount), 0, 3) : 3;
    if (maxFlat >= 1 && opts.t0x !== undefined && opts.t0y !== undefined && isSafeCardCoord(opts.t0x) && isSafeCardCoord(opts.t0y) && Math.hypot(opts.t0x - opts.x, opts.t0y - opts.y) > 1e-3) { CONTAGION_TARGETS_SCRATCH[tCount * 2] = opts.t0x; CONTAGION_TARGETS_SCRATCH[tCount * 2 + 1] = opts.t0y; tCount += 1; }
    if (tCount < maxFlat && opts.t1x !== undefined && opts.t1y !== undefined && isSafeCardCoord(opts.t1x) && isSafeCardCoord(opts.t1y) && Math.hypot(opts.t1x - opts.x, opts.t1y - opts.y) > 1e-3) { CONTAGION_TARGETS_SCRATCH[tCount * 2] = opts.t1x; CONTAGION_TARGETS_SCRATCH[tCount * 2 + 1] = opts.t1y; tCount += 1; }
    if (tCount < maxFlat && opts.t2x !== undefined && opts.t2y !== undefined && isSafeCardCoord(opts.t2x) && isSafeCardCoord(opts.t2y) && Math.hypot(opts.t2x - opts.x, opts.t2y - opts.y) > 1e-3) { CONTAGION_TARGETS_SCRATCH[tCount * 2] = opts.t2x; CONTAGION_TARGETS_SCRATCH[tCount * 2 + 1] = opts.t2y; tCount += 1; }
  }

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.050, 0.056, effFlash) * clamp01(alphaScale / 0.24);
    drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6, opts.x, opts.y, ringR, Math.min(ringR * 0.45, lerp(1.8, 2.5, effFlash) * (0.55 + 0.45 * fade)), ringOffColor, throttledAlpha, opts.bounds, true);
    return;
  }

  if (tCount === 0) {
    const synthN = opts.targetCount !== undefined && Number.isFinite(opts.targetCount) ? clamp(Math.floor(opts.targetCount), 1, 3) : 3;
    const baseA = -Math.PI * 0.5 + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, 5) * 0.35 : 0);
    for (let i = 0; i < synthN; i += 1) {
      const a = baseA + i * (TWO_PI / synthN) + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 17 + 3) * 0.14 : 0);
      CONTAGION_TARGETS_SCRATCH[i * 2] = opts.x + Math.cos(a) * opts.radiusPx;
      CONTAGION_TARGETS_SCRATCH[i * 2 + 1] = opts.y + Math.sin(a) * opts.radiusPx;
    }
    tCount = synthN;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const ringW = lerp(2.1, 3.1, effFlash) * (0.55 + 0.45 * fade), tendrilW = lerp(1.7, 2.5, effFlash) * (0.55 + 0.45 * fade);
  const coreR = clamp(ringR * 0.28, 3.0, 6.8) * (0.55 + 0.45 * fade), sporeR = clamp(ringR * 0.24, 2.8, 5.8) * (0.55 + 0.45 * fade);

  let hexSegs = 0;
  for (let i = 0; i < 6; i += 1) {
    const next = i + 1 < 6 ? i + 1 : 0;
    const vx0 = opts.x + UNIT_CIRCLE_6[i * 2]! * ringR, vy0 = opts.y + UNIT_CIRCLE_6[i * 2 + 1]! * ringR;
    const vx1 = opts.x + UNIT_CIRCLE_6[next * 2]! * ringR, vy1 = opts.y + UNIT_CIRCLE_6[next * 2 + 1]! * ringR;
    hexSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, hexSegs, lerp(vx0, vx1, 0.10), lerp(vy0, vy1, 0.10), lerp(vx0, vx1, 0.90), lerp(vy0, vy1, 0.90), hasClip, loX, hiX, loY, hiY);
  }

  const reach = 0.35 + 0.65 * easeOut;
  let allSegs = hexSegs;
  for (let k = 0; k < tCount; k += 1) {
    const ex = opts.x + (CONTAGION_TARGETS_SCRATCH[k * 2]! - opts.x) * reach, ey = opts.y + (CONTAGION_TARGETS_SCRATCH[k * 2 + 1]! - opts.y) * reach;
    CONTAGION_TARGETS_SCRATCH[k * 2] = ex; CONTAGION_TARGETS_SCRATCH[k * 2 + 1] = ey;
    const tdx = ex - opts.x, tdy = ey - opts.y, tlen = Math.hypot(tdx, tdy);
    if (tlen > 1e-3) {
      const sf = tlen > ringR * 0.85 ? (ringR * 0.78) / tlen : 0, sx = opts.x + tdx * sf, sy = opts.y + tdy * sf;
      const pnx = -tdy / tlen, pny = tdx / tlen, amp = Math.min(12, Math.max(3, tlen * 0.11));
      const sDir = deterministicSignedUnit(safeSeed, k * 31 + 7) >= 0 ? 1 : -1;
      const m1x = lerp(sx, ex, 0.36) + pnx * sDir * amp, m1y = lerp(sy, ey, 0.36) + pny * sDir * amp;
      const m2x = lerp(sx, ex, 0.70) - pnx * sDir * amp * 0.75, m2y = lerp(sy, ey, 0.70) - pny * sDir * amp * 0.75;
      allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, sx, sy, m1x, m1y, hasClip, loX, hiX, loY, hiY);
      allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, m1x, m1y, m2x, m2y, hasClip, loX, hiX, loY, hiY);
      allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, m2x, m2y, ex, ey, hasClip, loX, hiX, loY, hiY);
    }
  }

  // Translucent fractured hex spore bed (constant 0.14*visFade alpha across Flash [R125-2]) underneath Pass-0 dark backing
  fillClippedHexagon(g, UNIT_CIRCLE_6, opts.x, opts.y, ringR * 0.80, hasClip, loX, hiX, loY, hiY, bedColor, visFade * 0.14);

  // Pass 0: Unified +2.0px stroke & +1.0px/side diamond 0x0d1015 @ 0.75-0.76 dark backing strictly before ALL foreground (WebGL & Canvas2D)
  let backStyle = strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, allSegs, ringW + 2.0, 0x0d1015, backAlpha, opts.bounds, false);
  backStyle = fillClippedCenteredDiamond(g, opts.x, opts.y, coreR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle);
  for (let k = 0; k < tCount; k += 1) backStyle = fillClippedCenteredDiamond(g, CONTAGION_TARGETS_SCRATCH[k * 2]!, CONTAGION_TARGETS_SCRATCH[k * 2 + 1]!, sporeR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle);

  // Pass 1: Foreground fractured hex spore-ring, segmented contagion transfer tendrils & epicenter/target spore diamonds
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, hexSegs, ringW, ringColor, visFade * lerp(0.88, 0.98, effFlash), opts.bounds);
  strokeTailScratchSegs(g, hexSegs, allSegs, tendrilW, tendrilColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds);
  const diamAlpha = visFade * lerp(0.88, 0.99, effFlash);
  let diamStyle = fillClippedCenteredDiamond(g, opts.x, opts.y, coreR, hasClip, loX, hiX, loY, hiY, ringColor, diamAlpha, false);
  for (let k = 0; k < tCount; k += 1) diamStyle = fillClippedCenteredDiamond(g, CONTAGION_TARGETS_SCRATCH[k * 2]!, CONTAGION_TARGETS_SCRATCH[k * 2 + 1]!, sporeR, hasClip, loX, hiX, loY, hiY, ringColor, diamAlpha, diamStyle);
}

/** #46 蚀甲共鸣链: armor-shred high-voltage gold/white-gold zigzag resonance arc with shredded armor diamond ticks & impact ring at (toX, toY), clipped to bounds. */
export function drawShredResonanceArc(g: ProceduralGraphicsLike, opts: ShredResonanceArcOptions): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.fromX) || !isSafeCardCoord(opts.fromY) || !isSafeCardCoord(opts.toX) || !isSafeCardCoord(opts.toY) || !Number.isFinite(opts.shredRatio) || !Number.isFinite(opts.progress)) return;
  if (opts.impactRadiusPx !== undefined && !isSafeCardRadius(opts.impactRadiusPx)) return;
  const t = clamp01(opts.progress), fade = 1 - t, alphaScale = resolveAlphaScale(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;
  const dx = opts.toX - opts.fromX, dy = opts.toY - opts.fromY, dist = Math.hypot(dx, dy);
  if (dist <= 1e-3) return;

  const shred = clamp01(opts.shredRatio), visFade = 1 - t * t, easeOut = 1 - fade * fade;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;
  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const ux = dx / dist, uy = dy / dist, px = -uy, py = ux;
  const impactBaseR = opts.impactRadiusPx === undefined ? 16 : opts.impactRadiusPx;
  const impactR = Math.min(impactBaseR, Math.max(Math.min(5, impactBaseR), impactBaseR * (0.45 + 0.55 * easeOut)));

  // Monotonic high-voltage gold / white-gold chain palette (WCAG >= 3.05:1 over Pass-0; Flash-OFF rawL < 0.55)
  const boltOffColor = lerpColorHex(0xc8ae3c, 0xd4bc48, shred);
  const boltColor = lerpColorHex(boltOffColor, 0xfff8c8, effFlash);
  const tickColor = lerpColorHex(0xd6be50, 0xfffce0, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.048, 0.054, effFlash) * clamp01(alphaScale / 0.24);
    const throtRingW = Math.min(impactR * 0.45, lerp(1.6 + 0.4 * shred, 2.3 + 0.5 * shred, effFlash) * (0.55 + 0.45 * fade));
    let styleSet = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.toX, opts.toY, impactR, throtRingW, boltOffColor, throttledAlpha, opts.bounds, true, false);
    if (dist > impactR + 4.0) {
      const boltEndDist = dist - impactR - 1.0, segCount = clamp(Math.round(boltEndDist / 26), 3, 7);
      const maxAmp = Math.min(12, Math.max(3.5, boltEndDist * 0.08)) * (0.75 + 0.25 * shred);
      const throtBoltW = lerp(1.6 + 0.5 * shred, 2.3 + 0.7 * shred, effFlash) * (0.55 + 0.45 * fade);
      if (typeof g.fillTriangle === 'function') {
        const halfW = throtBoltW * 0.5, stepS = boltEndDist / segCount;
        let prevS = 0, prevL = 0, prevH = halfW;
        for (let i = 1; i <= segCount; i += 1) {
          const u = i / segCount, curS = boltEndDist * u;
          const curL = i < segCount ? (deterministicSignedUnit(safeSeed, i * 23 + 9) * 0.45 + ((i & 1) === 0 ? 1 : -1) * 0.55) * maxAmp * Math.sin(u * Math.PI) : 0;
          const curH = i < segCount ? Math.min(halfW * 1.45, halfW * (Math.hypot(curL - prevL, stepS) / Math.max(1e-3, stepS))) : halfW;
          styleSet = emitConvexQuadFast(g, opts.fromX + ux * prevS + px * (prevL - prevH), opts.fromY + uy * prevS + py * (prevL - prevH), opts.fromX + ux * prevS + px * (prevL + prevH), opts.fromY + uy * prevS + py * (prevL + prevH), opts.fromX + ux * curS + px * (curL + curH), opts.fromY + uy * curS + py * (curL + curH), opts.fromX + ux * curS + px * (curL - curH), opts.fromY + uy * curS + py * (curL - curH), hasClip, loX, hiX, loY, hiY, boltOffColor, throttledAlpha, styleSet);
          prevS = curS; prevL = curL; prevH = curH;
        }
      } else {
        BATCH2B_BOLT_SCRATCH_XY[0] = opts.fromX; BATCH2B_BOLT_SCRATCH_XY[1] = opts.fromY;
        for (let i = 1; i < segCount; i += 1) {
          const u = i / segCount, curS = boltEndDist * u;
          const curL = (deterministicSignedUnit(safeSeed, i * 23 + 9) * 0.45 + ((i & 1) === 0 ? 1 : -1) * 0.55) * maxAmp * Math.sin(u * Math.PI);
          BATCH2B_BOLT_SCRATCH_XY[i * 2] = opts.fromX + ux * curS + px * curL; BATCH2B_BOLT_SCRATCH_XY[i * 2 + 1] = opts.fromY + uy * curS + py * curL;
        }
        BATCH2B_BOLT_SCRATCH_XY[segCount * 2] = opts.fromX + ux * boltEndDist; BATCH2B_BOLT_SCRATCH_XY[segCount * 2 + 1] = opts.fromY + uy * boltEndDist;
        drawPolylineFast(g, BATCH2B_BOLT_SCRATCH_XY, segCount + 1, throtBoltW, boltOffColor, throttledAlpha, opts.bounds);
      }
    }
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const boltW = lerp(1.8 + 0.9 * shred, 2.8 + 1.2 * shred, effFlash) * (0.55 + 0.45 * fade);
  const ringW = lerp(1.8 + 0.6 * shred, 2.7 + 0.9 * shred, effFlash) * (0.55 + 0.45 * fade);
  const shatterW = lerp(1.4 + 0.4 * shred, 2.1 + 0.5 * shred, effFlash) * (0.55 + 0.45 * fade);
  const segCount = clamp(Math.round(dist / 26), 3, 7), maxAmp = Math.min(14, Math.max(4, dist * 0.085)) * (0.75 + 0.25 * shred);

  BATCH2B_BOLT_SCRATCH_XY[0] = opts.fromX; BATCH2B_BOLT_SCRATCH_XY[1] = opts.fromY;
  for (let i = 1; i < segCount; i += 1) {
    const u = i / segCount, lat = (deterministicSignedUnit(safeSeed, i * 23 + 9) * 0.45 + ((i & 1) === 0 ? 1 : -1) * 0.55) * maxAmp * Math.sin(u * Math.PI);
    BATCH2B_BOLT_SCRATCH_XY[i * 2] = opts.fromX + dx * u + px * lat; BATCH2B_BOLT_SCRATCH_XY[i * 2 + 1] = opts.fromY + dy * u + py * lat;
  }
  BATCH2B_BOLT_SCRATCH_XY[segCount * 2] = opts.toX; BATCH2B_BOLT_SCRATCH_XY[segCount * 2 + 1] = opts.toY;

  let boltSegs = 0;
  for (let i = 0; i < segCount; i += 1) boltSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, boltSegs, BATCH2B_BOLT_SCRATCH_XY[i * 2]!, BATCH2B_BOLT_SCRATCH_XY[i * 2 + 1]!, BATCH2B_BOLT_SCRATCH_XY[(i + 1) * 2]!, BATCH2B_BOLT_SCRATCH_XY[(i + 1) * 2 + 1]!, hasClip, loX, hiX, loY, hiY);
  let allSegs = boltSegs;
  for (let i = 0; i < 4; i += 1) {
    const cxu = STAKE_DIAG_UNIT[i * 2]!, syu = STAKE_DIAG_UNIT[i * 2 + 1]!;
    allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, opts.toX + cxu * impactR * 0.74, opts.toY + syu * impactR * 0.74, opts.toX + cxu * impactR * 1.18, opts.toY + syu * impactR * 1.18, hasClip, loX, hiX, loY, hiY);
  }

  const tickCount = shred >= 0.66 ? 3 : shred >= 0.33 ? 2 : 1;
  const tickR = clamp(3.0 + 2.2 * shred, 2.8, 5.6) * (0.60 + 0.40 * fade), srcR = clamp(2.8 + 1.4 * shred, 2.6, 4.6) * (0.60 + 0.40 * fade);
  for (let k = 0; k < tickCount; k += 1) {
    const pos = ((k + 1) / (tickCount + 1)) * segCount, si = clamp(Math.floor(pos), 0, segCount - 1), frac = pos - si;
    CONTAGION_TARGETS_SCRATCH[k * 2] = lerp(BATCH2B_BOLT_SCRATCH_XY[si * 2]!, BATCH2B_BOLT_SCRATCH_XY[(si + 1) * 2]!, frac);
    CONTAGION_TARGETS_SCRATCH[k * 2 + 1] = lerp(BATCH2B_BOLT_SCRATCH_XY[si * 2 + 1]!, BATCH2B_BOLT_SCRATCH_XY[(si + 1) * 2 + 1]!, frac);
  }

  // Pass 0: Unified +2.0px ring/stroke & +1.0px/side diamond 0x0d1015 @ 0.75-0.76 dark backing strictly before ALL foreground (WebGL & Canvas2D)
  let backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.toX, opts.toY, impactR + 1.0, ringW + 2.0, 0x0d1015, backAlpha, opts.bounds, true, false);
  backStyle = strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, allSegs, Math.max(boltW, shatterW) + 2.0, 0x0d1015, backAlpha, opts.bounds, backStyle);
  backStyle = fillClippedCenteredDiamond(g, opts.fromX, opts.fromY, srcR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle);
  for (let k = 0; k < tickCount; k += 1) backStyle = fillClippedCenteredDiamond(g, CONTAGION_TARGETS_SCRATCH[k * 2]!, CONTAGION_TARGETS_SCRATCH[k * 2 + 1]!, tickR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backStyle);

  // Pass 1: Foreground resonance impact ring, zigzag bolt, shatter ticks & shredded armor diamond ticks
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.toX, opts.toY, impactR, ringW, boltColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds, true);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, boltSegs, boltW, boltColor, visFade * lerp(0.90, 0.99, effFlash), opts.bounds);
  strokeTailScratchSegs(g, boltSegs, allSegs, shatterW, tickColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds);
  const diamAlpha = visFade * lerp(0.90, 0.99, effFlash);
  let diamStyle = fillClippedCenteredDiamond(g, opts.fromX, opts.fromY, srcR, hasClip, loX, hiX, loY, hiY, tickColor, diamAlpha, false);
  for (let k = 0; k < tickCount; k += 1) diamStyle = fillClippedCenteredDiamond(g, CONTAGION_TARGETS_SCRATCH[k * 2]!, CONTAGION_TARGETS_SCRATCH[k * 2 + 1]!, tickR, hasClip, loX, hiX, loY, hiY, tickColor, diamAlpha, diamStyle);
}

/** #53 绝境铁闸: emergency 1-HP invulnerability steel bulkhead shutter across the defense line with interlocking angled hazard blast-plates, cyan-amber shield lock chevrons & remaining invulnerability bar, clipped to bounds. */
export function drawEmergencyBulkheadShutter(g: ProceduralGraphicsLike, opts: EmergencyBulkheadShutterOptions): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || opts.active !== true || !isSafeCardCoord(opts.leftX) || !isSafeCardCoord(opts.rightX) || !isSafeCardCoord(opts.y) || !Number.isFinite(opts.remainingRatio)) return;
  const h = opts.heightPx === undefined ? 24 : opts.heightPx;
  if (!isSafeCardRadius(h)) return;
  const x0 = Math.min(opts.leftX, opts.rightX), x1 = Math.max(opts.leftX, opts.rightX), spanX = x1 - x0;
  if (spanX <= 1e-3) return;
  const rem = clamp01(opts.remainingRatio), alphaScale = resolveAlphaScale(opts.alphaScale);
  if (rem <= 0.001 || alphaScale <= 0.001) return;

  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const topY = opts.y - h, botY = opts.y;
  if (hasClip && (x1 < loX || x0 > hiX || botY < loY || topY > hiY)) return;

  const visFade = rem >= 0.2 ? 1 : 1 - (1 - rem * 5) * (1 - rem * 5);
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const rm = opts.reducedMotion === true;
  const safeTimeSec = sanitizePhaseTimeSec(opts.timeSec);
  const pulse01 = rm ? 0 : 0.5 + 0.5 * Math.sin(safeTimeSec * 1.55 * TWO_PI); // Strictly < 2.0 Hz
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));

  // Monotonic cyan-teal shield & hazard-amber emergency bulkhead palette (WCAG >= 3.05:1 over Pass-0; Flash-OFF rawL < 0.55)
  const shieldOffColor = 0x5cccb0, shieldColor = lerpColorHex(shieldOffColor, 0x9ef7df, flashPulse);
  const amberColor = lerpColorHex(0xe8a648, 0xffdf86, flashPulse);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.050, 0.056, effFlash) * clamp01(alphaScale / 0.24);
    drawBandRailsThrottled(g, x0, x1, topY, botY, Math.min(h * 0.4, lerp(1.8, 2.5, effFlash)), shieldOffColor, throttledAlpha, hasClip, loX, hiX, loY, hiY, opts.bounds);
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.76, effFlash);
  const hScale = Math.min(1, h / 4.7);
  const rawRailW = lerp(1.9, 2.7, effFlash);
  const railW = rawRailW * hScale, seamW = lerp(1.6, 2.3, effFlash) * hScale, backStrokeW = (rawRailW + 2.0) * hScale;
  const insetX = Math.min(1.5, spanX * 0.08), insetY = Math.min(1.5, h * 0.08);
  const ix0 = x0 + insetX, ix1 = x1 - insetX, itop = topY + insetY, ibot = botY - insetY;
  const innerW = Math.max(0, ix1 - ix0), innerH = Math.max(0, ibot - itop), midX = (x0 + x1) * 0.5, midY = (topY + botY) * 0.5;
  const plateCount = clamp(Math.floor(innerW / 76), 2, 5), slotW = innerW / plateCount;
  const gap = Math.min(3.0, slotW * 0.16), skew = Math.min(6.0, innerH * 0.28, (slotW - gap) * 0.28);

  let shieldSegs = 0;
  const railYOff = 2.35 * hScale, topRailY = topY + railYOff, botRailY = botY - railYOff;
  if (botRailY - topRailY > 1.0) {
    shieldSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, shieldSegs, ix0, topRailY, ix1, topRailY, hasClip, loX, hiX, loY, hiY);
    shieldSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, shieldSegs, ix0, botRailY, ix1, botRailY, hasClip, loX, hiX, loY, hiY);
  } else {
    shieldSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, shieldSegs, ix0, midY, ix1, midY, hasClip, loX, hiX, loY, hiY);
  }
  const chevHalfH = Math.min(innerH * 0.34, Math.max(0, (botRailY - topRailY) * 0.38));
  const chevTipOff = Math.min(innerW * 0.16, 12), chevBackOff = Math.min(innerW * 0.28, chevTipOff + Math.max(5, chevHalfH * 1.1));
  if (chevHalfH > 1.5 && chevBackOff > chevTipOff + 1.5) {
    shieldSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, shieldSegs, midX - chevBackOff, midY - chevHalfH, midX - chevTipOff, midY, hasClip, loX, hiX, loY, hiY);
    shieldSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, shieldSegs, midX - chevBackOff, midY + chevHalfH, midX - chevTipOff, midY, hasClip, loX, hiX, loY, hiY);
    shieldSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, shieldSegs, midX + chevBackOff, midY - chevHalfH, midX + chevTipOff, midY, hasClip, loX, hiX, loY, hiY);
    shieldSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, shieldSegs, midX + chevBackOff, midY + chevHalfH, midX + chevTipOff, midY, hasClip, loX, hiX, loY, hiY);
  }
  let allSegs = shieldSegs;
  const seamTop = Math.max(itop, topRailY), seamBot = Math.min(ibot, botRailY);
  if (seamBot > seamTop + 0.5) {
    for (let k = 1; k < plateCount; k += 1) {
      const sx = ix0 + k * slotW;
      allSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, allSegs, sx + skew * 0.5, seamTop, sx - skew * 0.5, seamBot, hasClip, loX, hiX, loY, hiY);
    }
  }

  // Pass 0: Unified bulkhead slab + +2.0px stroke 0x0d1015 @ 0.75-0.76 dark backing strictly before plates & foreground (WebGL & Canvas2D)
  const backStyle = fillClippedQuad(g, x0, topY, x1, topY, x1, botY, x0, botY, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, false);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, allSegs, backStrokeW, 0x0d1015, backAlpha, opts.bounds, backStyle);

  // Pass 1: Interlocking angled steel blast-plates, cyan shield rails/lock chevrons, amber hazard seams & remaining invulnerability bar
  let plateStyle = false;
  for (let i = 0; i < plateCount; i += 1) {
    const tl = i === 0 ? ix0 : ix0 + i * slotW + gap * 0.5 + skew * 0.5, bl = i === 0 ? ix0 : ix0 + i * slotW + gap * 0.5 - skew * 0.5;
    const tr = i === plateCount - 1 ? ix1 : ix0 + (i + 1) * slotW - gap * 0.5 + skew * 0.5, br = i === plateCount - 1 ? ix1 : ix0 + (i + 1) * slotW - gap * 0.5 - skew * 0.5;
    if (tr > tl + 0.5 && br > bl + 0.5 && fillClippedQuad(g, tl, itop, tr, itop, br, ibot, bl, ibot, hasClip, loX, hiX, loY, hiY, 0x242c36, visFade * 0.96, plateStyle)) plateStyle = true;
  }
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, shieldSegs, railW, shieldColor, visFade * lerp(0.88, 0.98, effFlash), opts.bounds);
  strokeTailScratchSegs(g, shieldSegs, allSegs, seamW, amberColor, visFade * lerp(0.88, 0.98, effFlash), opts.bounds);
  const barHalf = innerW * 0.44 * rem, barHalfH = Math.min(innerH * 0.45, clamp(innerH * 0.14, 1.5, 3.0));
  if (barHalf > 0.5) fillClippedQuad(g, midX - barHalf, midY - barHalfH, midX + barHalf, midY - barHalfH, midX + barHalf, midY + barHalfH, midX - barHalf, midY + barHalfH, hasClip, loX, hiX, loY, hiY, amberColor, visFade * lerp(0.90, 0.99, effFlash), false);
}

// ---------------------------------------------------------------------------
// Live Diegetic Combat HUD 5-Pip Strips (#24 Furnace Overpressure & #44 Capacitor Strike)
// ---------------------------------------------------------------------------

export type ExpansionCombatPipKind = 'furnace' | 'capacitor';

export interface ExpansionCombatPipStripOptions {
  readonly kind: ExpansionCombatPipKind;
  readonly x: number;
  readonly y: number;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly filledCount: number;
  readonly maxPips?: number | undefined;
  readonly armed?: boolean | undefined;
  readonly cooling?: boolean | undefined;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
}

/** Zero-GC WebGL-fast-path (fillRect/fillTriangle ONLY) 5-pip diegetic combat HUD strip with Pass-0 0x0d1015@0.85 plate. */
export function drawExpansionCombatPipStrip(
  g: ProceduralGraphicsLike,
  opts: ExpansionCombatPipStripOptions,
): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts)) return;
  const { x, y } = opts;
  const w = opts.width !== undefined && Number.isFinite(opts.width) && opts.width > 0 ? opts.width : 74;
  const h = opts.height !== undefined && Number.isFinite(opts.height) && opts.height > 0 ? opts.height : 16;
  if (!isSafeCardCoord(x) || !isSafeCardCoord(y) || !isSafeCardDimension(w) || !isSafeCardDimension(h)) return;
  if (typeof g.fillTriangle === 'function' && !isFastRectEligibleWebGL(x, y, w, h)) return;

  const maxPips = clamp(
    opts.maxPips !== undefined && Number.isFinite(opts.maxPips) ? Math.trunc(opts.maxPips) : 5,
    1,
    5,
  );
  const filled = clamp(Number.isFinite(opts.filledCount) ? Math.trunc(opts.filledCount) : 0, 0, maxPips);
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const useTri = typeof g.fillTriangle === 'function';

  // Pass 0: Dark backing plate (0x0d1015 @ 0.85) strictly before all rim, glyph & pip geometry
  fillStyledRectFastSafe(g, x, y, w, h, 0x0d1015, 0.85);

  const isFurnace = opts.kind === 'furnace';
  const isArmed = isFurnace && opts.armed === true;
  const isCooling = !isFurnace && opts.cooling === true;

  // 1. Crisp 4-edge frame rim (pure fillRect, zero strokePath); #24 armed uses bold high-contrast gold rim
  const rimColor = isFurnace
    ? isArmed
      ? lerpColorHex(0xf6b846, 0xffe680, effFlash)
      : lerpColorHex(0x9c7a48, 0xb8945e, effFlash)
    : isCooling
      ? lerpColorHex(0x76869a, 0x8c9cb0, effFlash)
      : lerpColorHex(0x469cb8, 0x6cc4de, effFlash);
  const rimAlpha = isArmed ? lerp(0.96, 1.0, effFlash) : lerp(0.92, 0.96, effFlash);
  const rimT = isArmed ? 1.5 : 1.0;
  let rimStyle = fillStyledRectFastSafe(g, x, y, w, rimT, rimColor, rimAlpha, false);
  rimStyle = fillStyledRectFastSafe(g, x, y + h - rimT, w, rimT, rimColor, rimAlpha, rimStyle);
  rimStyle = fillStyledRectFastSafe(g, x, y, isArmed ? 2.5 : rimT, h, rimColor, rimAlpha, rimStyle);
  fillStyledRectFastSafe(g, x + w - rimT, y, rimT, h, rimColor, rimAlpha, rimStyle);

  // 2. Compact diegetic left glyph (forge flame for #24, lightning bolt for #44; fillTriangle/fillRect only)
  const accentColor = isFurnace
    ? isArmed
      ? lerpColorHex(0xf6b846, 0xffe484, effFlash)
      : lerpColorHex(0xf09a38, 0xffbd59, effFlash)
    : isCooling
      ? lerpColorHex(0x649ab8, 0x80b6d4, effFlash)
      : lerpColorHex(0x38d2e8, 0x84f2ff, effFlash);
  const accentAlpha = isFurnace
    ? isArmed
      ? lerp(0.98, 1.0, effFlash)
      : lerp(0.96, 1.0, effFlash)
    : isCooling
      ? lerp(0.94, 0.98, effFlash)
      : lerp(0.96, 1.0, effFlash);

  let accentStyle = false;
  const glyphFastSafe =
    useTri &&
    Math.abs(x + 4.5) <= FAST_BATCH_MAX_COORD &&
    Math.abs(x + 12.5) <= FAST_BATCH_MAX_COORD &&
    Math.abs(y + 2.8) <= FAST_BATCH_MAX_COORD &&
    Math.abs(y + 13.2) <= FAST_BATCH_MAX_COORD;
  if (isFurnace) {
    if (useTri) {
      if (glyphFastSafe) {
        g.fillStyle(accentColor, accentAlpha);
        accentStyle = true;
        g.fillTriangle!(x + 8.5, y + 3.0, x + 4.5, y + 10.4, x + 12.5, y + 10.4);
      }
    } else {
      accentStyle = fillStyledRectFastSafe(g, x + 7.0, y + 3.5, 3.0, 3.5, accentColor, accentAlpha, accentStyle);
      accentStyle = fillStyledRectFastSafe(g, x + 5.0, y + 7.0, 7.0, 3.4, accentColor, accentAlpha, accentStyle);
    }
    accentStyle = fillStyledRectFastSafe(g, x + 5.0, y + 11.2, 7.0, 1.8, accentColor, accentAlpha, accentStyle);
  } else {
    if (useTri) {
      if (glyphFastSafe) {
        g.fillStyle(accentColor, accentAlpha);
        accentStyle = true;
        g.fillTriangle!(x + 10.2, y + 2.8, x + 5.2, y + 8.4, x + 9.2, y + 8.4);
        g.fillTriangle!(x + 7.6, y + 7.4, x + 11.8, y + 7.4, x + 6.8, y + 13.2);
      }
    } else {
      accentStyle = fillStyledRectFastSafe(g, x + 7.2, y + 3.0, 3.2, 4.5, accentColor, accentAlpha, accentStyle);
      accentStyle = fillStyledRectFastSafe(g, x + 6.0, y + 7.2, 4.8, 2.2, accentColor, accentAlpha, accentStyle);
      accentStyle = fillStyledRectFastSafe(g, x + 6.4, y + 9.2, 3.2, 3.8, accentColor, accentAlpha, accentStyle);
    }
  }

  // 3. Five discrete status pips (WCAG >= 3.65:1 for BOTH empty and filled pips vs Pass-0 backing)
  const pipX0 = x + 17;
  const pipY = y + 4;
  const pipW = 8;
  const pipH = 8;
  const pipGap = 3;
  const emptyColor = isFurnace ? 0x768294 : isCooling ? 0x708094 : 0x728498;
  const emptyAlpha = isCooling ? 0.94 : 0.96;

  if (filled > 0) {
    for (let i = 0; i < filled; i += 1) {
      accentStyle = fillStyledRectFastSafe(g, pipX0 + i * (pipW + pipGap), pipY, pipW, pipH, accentColor, accentAlpha, accentStyle);
    }
  }
  if (filled < maxPips) {
    let emptyStyle = false;
    for (let i = filled; i < maxPips; i += 1) {
      emptyStyle = fillStyledRectFastSafe(g, pipX0 + i * (pipW + pipGap), pipY, pipW, pipH, emptyColor, emptyAlpha, emptyStyle);
    }
  }
}

// ---------------------------------------------------------------------------
// Batch 4B Procedural Battlefield Visualizers (#41, #54, #58, #60)
// ---------------------------------------------------------------------------

/** #41 硝灰爆燃潮: crimson glowing volatile shell cue on marked ashers, clipped to bounds. */
export function drawVolatileAshfallShellCue(
  g: ProceduralGraphicsLike,
  opts: VolatileAshfallShellCueOptions,
): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardRadius(opts.radiusPx)) {
    return;
  }
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (alphaScale <= 0.001) return;
  if (hasInvalidProvidedBounds(opts.bounds)) return;

  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const r = opts.radiusPx;
  const shellR = r + 2.2;
  if (hasClip && (opts.x + shellR + 5 < loX || opts.x - shellR - 5 > hiX || opts.y + shellR + 5 < loY || opts.y - shellR - 5 > hiY)) {
    return;
  }

  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const pulse01 =
    opts.reducedMotion === true
      ? 0
      : 0.5 + 0.5 * Math.sin(sanitizePhaseTimeSec(opts.timeSec) * 1.45 * TWO_PI);
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));

  // Monotonic crimson volatile-shell palette (Flash-OFF rawL < 0.55; CR >= 4.4:1 over Pass-0)
  const rimOffColor = 0xd84654;
  const rimColor = lerpColorHex(rimOffColor, 0xff7a82, flashPulse);
  const tickColor = lerpColorHex(0xe86850, 0xffb49a, flashPulse);

  if (alphaScale < 0.99) {
    const throttledAlpha = lerp(0.050, 0.056, effFlash) * clamp01(alphaScale / 0.24);
    drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, shellR, Math.min(shellR * 0.4, lerp(1.6, 2.2, effFlash)), rimOffColor, throttledAlpha, opts.bounds, true);
    return;
  }

  const backAlpha = lerp(0.86, 0.88, effFlash);
  const rimW = lerp(1.8, 2.5, effFlash);
  const innerW = lerp(1.3, 1.9, effFlash);
  const tickW = lerp(1.5, 2.1, effFlash);
  const innerR = Math.max(3.0, r * 0.56);
  const tickIn = r * 0.84;
  const tickOut = shellR + 2.0;

  let tickSegs = 0;
  for (let i = 0; i < 4; i += 1) {
    const ux = STAKE_DIAG_UNIT[i * 2]!;
    const uy = STAKE_DIAG_UNIT[i * 2 + 1]!;
    tickSegs = appendClippedSeg(
      BATCH2A_SEG_SCRATCH,
      tickSegs,
      opts.x + ux * tickIn,
      opts.y + uy * tickIn,
      opts.x + ux * tickOut,
      opts.y + uy * tickOut,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
  }

  // Pass 0: Unified +1.8px 0x0d1015 dark backing strictly before crimson shell foreground
  let backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, shellR, rimW + 1.8, 0x0d1015, backAlpha, opts.bounds, true, false);
  backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6, opts.x, opts.y, innerR, innerW + 1.6, 0x0d1015, backAlpha, opts.bounds, false, backStyle);
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, tickSegs, tickW + 1.6, 0x0d1015, backAlpha, opts.bounds, backStyle);

  // Pass 1: Crimson outer volatile shell, inner ignition hex & 4 diagonal breach prongs
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, shellR, rimW, rimColor, lerp(0.92, 0.98, effFlash), opts.bounds, true);
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6, opts.x, opts.y, innerR, innerW, tickColor, lerp(0.84, 0.96, effFlash), opts.bounds);
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, tickSegs, tickW, tickColor, lerp(0.88, 0.98, effFlash), opts.bounds);
}

/** #41 硝灰爆燃潮: volatile ashfall blast ring & sparks (distinct remote clear vs close turret breach), clipped to bounds. */
export function drawVolatileAshfallBlast(
  g: ProceduralGraphicsLike,
  opts: VolatileAshfallBlastOptions,
): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardRadius(opts.radiusPx) || !Number.isFinite(opts.progress)) {
    return;
  }
  const t = clamp01(opts.progress), fade = 1 - t, alphaScale = resolveAlphaScale(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;

  const visFade = 1 - t * t;
  const easeOut = 1 - fade * fade;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;
  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;

  const isBreach = opts.hitTurret === true;
  const outerR = Math.min(
    opts.radiusPx,
    Math.max(Math.min(8, opts.radiusPx), opts.radiusPx * (isBreach ? 0.34 + 0.66 * easeOut : 0.28 + 0.72 * easeOut)),
  );
  const phase = safeSeed !== 0 ? deterministicSignedUnit(safeSeed, 41) * 0.22 : 0;

  const bedColor = isBreach
    ? lerpColorHex(0x5e1622, 0x9e2438, effFlash)
    : lerpColorHex(0x521c22, 0x8c2e34, effFlash);
  const ringOffColor = isBreach ? 0xe03e4e : 0xd84c44;
  const ringColor = isBreach
    ? lerpColorHex(ringOffColor, 0xff848e, effFlash)
    : lerpColorHex(ringOffColor, 0xff9e70, effFlash);
  const sparkColor = isBreach
    ? lerpColorHex(0xf06e46, 0xffbe88, effFlash)
    : lerpColorHex(0xeb7848, 0xffd494, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.044, 0.050, effFlash) * clamp01(alphaScale / 0.24);
    drawArcOutlineFast(
      g,
      opts.x,
      opts.y,
      outerR,
      phase,
      phase + TWO_PI,
      12,
      Math.min(outerR * 0.45, lerp(2.0, 2.8, effFlash) * (0.55 + 0.45 * fade)),
      ringOffColor,
      throttledAlpha,
      opts.bounds,
      true,
    );
    return;
  }

  const backAlpha = visFade * lerp(0.86, 0.88, effFlash);
  const outerW = lerp(isBreach ? 2.8 : 2.5, isBreach ? 4.0 : 3.7, effFlash) * (0.54 + 0.46 * fade);
  const innerR = outerR * (isBreach ? 0.56 : 0.62);
  const innerW = lerp(1.7, 2.5, effFlash) * (0.50 + 0.50 * fade);
  const sparkW = lerp(1.8, 2.6, effFlash) * (0.54 + 0.46 * fade);

  let sparkSegs = 0;
  const sparkCount = isBreach ? 6 : 8;
  const sparkStep = TWO_PI / sparkCount;
  const sparkIn = outerR * 0.36;
  for (let i = 0; i < sparkCount; i += 1) {
    const a = phase + i * sparkStep + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 13 + 5) * 0.07 : 0);
    const ca = Math.cos(a), sa = Math.sin(a);
    const outScale = (i & 1) === 0 ? 0.98 : 0.84;
    sparkSegs = appendClippedSeg(
      BATCH2B_SEG_SCRATCH,
      sparkSegs,
      opts.x + ca * sparkIn,
      opts.y + sa * sparkIn,
      opts.x + ca * outerR * outScale,
      opts.y + sa * outerR * outScale,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
  }
  if (isBreach) {
    // Downward defense-line breach hazard chevron
    const chevW = Math.min(outerR * 0.52, 26);
    const chevTop = opts.y + outerR * 0.16;
    const chevTip = opts.y + outerR * 0.86;
    sparkSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, sparkSegs, opts.x - chevW, chevTop, opts.x, chevTip, hasClip, loX, hiX, loY, hiY);
    sparkSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, sparkSegs, opts.x + chevW, chevTop, opts.x, chevTip, hasClip, loX, hiX, loY, hiY);
  }

  // Translucent blast bed (constant alpha across Flash so dark wash never drops luminance) underneath Pass-0 dark backing
  fillClippedOctagon(
    g,
    opts.x,
    opts.y,
    outerR * 0.54,
    phase + Math.PI / 8,
    hasClip,
    loX,
    hiX,
    loY,
    hiY,
    bedColor,
    visFade * (isBreach ? 0.16 : 0.14),
  );

  // Pass 0: Unified +2.0px 0x0d1015 dark backing
  drawArcOutlineFast(g, opts.x, opts.y, outerR + 1.0, phase, phase + TWO_PI, 14, outerW + 2.0, 0x0d1015, backAlpha, opts.bounds, true);
  if (isBreach) {
    drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, opts.x, opts.y, innerR, innerW + 2.0, 0x0d1015, backAlpha, opts.bounds);
  } else {
    drawArcOutlineFast(g, opts.x, opts.y, innerR, phase + Math.PI / 8, phase + Math.PI / 8 + TWO_PI, 10, innerW + 2.0, 0x0d1015, backAlpha, opts.bounds);
  }
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, sparkSegs, sparkW + 2.0, 0x0d1015, backAlpha, opts.bounds);

  // Pass 1: Foreground blast rings & sparks
  drawArcOutlineFast(g, opts.x, opts.y, outerR, phase, phase + TWO_PI, 14, outerW, ringColor, visFade * lerp(0.94, 0.98, effFlash), opts.bounds, true);
  if (isBreach) {
    drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, opts.x, opts.y, innerR, innerW, sparkColor, visFade * lerp(0.88, 0.99, effFlash), opts.bounds);
  } else {
    drawArcOutlineFast(g, opts.x, opts.y, innerR, phase + Math.PI / 8, phase + Math.PI / 8 + TWO_PI, 10, innerW, sparkColor, visFade * lerp(0.86, 0.96, effFlash), opts.bounds);
  }
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, sparkSegs, sparkW, sparkColor, visFade * lerp(0.88, 0.99, effFlash), opts.bounds);
}

/** #54 吸热稳盾槽: crisp overheat buyout (emerald-cyan vent pulse) vs partial barrier lock-shave pulse (amber-teal), clipped to bounds. */
export function drawThermalShieldCapacitorPulse(
  g: ProceduralGraphicsLike,
  opts: ThermalShieldCapacitorPulseOptions,
): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardRadius(opts.radiusPx) || !Number.isFinite(opts.progress)) {
    return;
  }
  const t = clamp01(opts.progress), fade = 1 - t, alphaScale = resolveAlphaScale(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;

  const visFade = 1 - t * t;
  const easeOut = 1 - fade * fade;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;

  const cancelled = opts.cancelledOverheat === true;
  const outerR = Math.max(8, opts.radiusPx * (cancelled ? 0.72 + 0.54 * easeOut : 0.68 + 0.36 * easeOut));
  const innerR = outerR * (cancelled ? 0.68 : 0.74);

  const bedColor = cancelled
    ? lerpColorHex(0x16443e, 0x28786e, effFlash)
    : lerpColorHex(0x3a2e18, 0x644c24, effFlash);
  const ringOffColor = cancelled ? 0x46c2a2 : 0xd99e42;
  const ringColor = cancelled
    ? lerpColorHex(ringOffColor, 0x9efbe0, effFlash)
    : lerpColorHex(ringOffColor, 0xffe28a, effFlash);
  const innerColor = cancelled
    ? lerpColorHex(0x5ec6f2, 0xb8f4ff, effFlash)
    : lerpColorHex(0x4fa384, 0x92ead0, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.044, 0.050, effFlash) * clamp01(alphaScale / 0.24);
    drawRingOutlineFromTableFast(
      g,
      cancelled ? UNIT_CIRCLE_6 : UNIT_CIRCLE_8,
      opts.x,
      opts.y,
      outerR,
      Math.min(outerR * 0.45, lerp(1.9, 2.7, effFlash) * (0.55 + 0.45 * fade)),
      ringOffColor,
      throttledAlpha,
      opts.bounds,
      true,
    );
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.78, effFlash);
  const outerW = lerp(cancelled ? 2.5 : 2.1, cancelled ? 3.5 : 3.0, effFlash) * (0.55 + 0.45 * fade);
  const innerW = lerp(1.6, 2.3, effFlash) * (0.52 + 0.48 * fade);
  const tickW = lerp(1.7, 2.4, effFlash) * (0.55 + 0.45 * fade);

  let segs = 0;
  if (cancelled) {
    // 4 diagonal cryo-emerald heat-discharge spikes
    for (let i = 0; i < 4; i += 1) {
      const ux = STAKE_DIAG_UNIT[i * 2]!;
      const uy = STAKE_DIAG_UNIT[i * 2 + 1]!;
      segs = appendClippedSeg(
        BATCH2B_SEG_SCRATCH,
        segs,
        opts.x + ux * innerR * 0.92,
        opts.y + uy * innerR * 0.92,
        opts.x + ux * outerR * 1.18,
        opts.y + uy * outerR * 1.18,
        hasClip,
        loX,
        hiX,
        loY,
        hiY,
      );
    }
  } else {
    // Twin horizontal lock-shave capacitor brackets on left & right chassis flanks
    const bx = outerR * 0.96;
    const bh = outerR * 0.42;
    segs = appendClippedSeg(BATCH2B_SEG_SCRATCH, segs, opts.x - bx, opts.y - bh, opts.x - bx * 1.18, opts.y, hasClip, loX, hiX, loY, hiY);
    segs = appendClippedSeg(BATCH2B_SEG_SCRATCH, segs, opts.x - bx * 1.18, opts.y, opts.x - bx, opts.y + bh, hasClip, loX, hiX, loY, hiY);
    segs = appendClippedSeg(BATCH2B_SEG_SCRATCH, segs, opts.x + bx, opts.y - bh, opts.x + bx * 1.18, opts.y, hasClip, loX, hiX, loY, hiY);
    segs = appendClippedSeg(BATCH2B_SEG_SCRATCH, segs, opts.x + bx * 1.18, opts.y, opts.x + bx, opts.y + bh, hasClip, loX, hiX, loY, hiY);
  }

  // Translucent capacitor discharge bed (constant bed alpha across Flash [R125-2])
  fillClippedHexagon(
    g,
    UNIT_CIRCLE_6,
    opts.x,
    opts.y,
    outerR * 0.72,
    hasClip,
    loX,
    hiX,
    loY,
    hiY,
    bedColor,
    visFade * (cancelled ? 0.14 : 0.12),
  );

  // Pass 0: Unified +2.0px 0x0d1015 dark backing
  let backStyle = drawRingOutlineFromTableFast(g, cancelled ? UNIT_CIRCLE_6 : UNIT_CIRCLE_8, opts.x, opts.y, outerR + 1.0, outerW + 2.0, 0x0d1015, backAlpha, opts.bounds, true, false);
  backStyle = drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, opts.x, opts.y, innerR, innerW + 2.0, 0x0d1015, backAlpha, opts.bounds, false, backStyle);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, segs, tickW + 2.0, 0x0d1015, backAlpha, opts.bounds, backStyle);

  // Pass 1: Foreground buyout / lock-shave discharge pulse
  drawRingOutlineFromTableFast(g, cancelled ? UNIT_CIRCLE_6 : UNIT_CIRCLE_8, opts.x, opts.y, outerR, outerW, ringColor, visFade * lerp(0.88, 0.99, effFlash), opts.bounds, true);
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_6_FLAT, opts.x, opts.y, innerR, innerW, innerColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, segs, tickW, innerColor, visFade * lerp(0.88, 0.99, effFlash), opts.bounds);
}

/** #58 散热导炉桩: industrial furnace-fin cooling pylon + clipped 95u thermal burn aura ring, reducedMotion & Flash-OFF monotonic safe. */
export function drawThermalSinkTower(
  g: ProceduralGraphicsLike,
  opts: ThermalSinkTowerOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x) ||
    !isSafeCardCoord(opts.y) ||
    !isSafeCardRadius(opts.radiusPx) ||
    !isSafeCardRadius(opts.auraRadiusPx)
  ) {
    return;
  }
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (alphaScale <= 0.001) return;
  if (hasInvalidProvidedBounds(opts.bounds)) return;

  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const r = opts.radiusPx;
  const auraR = opts.auraRadiusPx;
  const maxExtent = Math.max(auraR + 2, r * 1.18 + 4);
  if (hasClip && (opts.x + maxExtent < loX || opts.x - maxExtent > hiX || opts.y + maxExtent < loY || opts.y - maxExtent > hiY)) {
    return;
  }

  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const timeSec = sanitizePhaseTimeSec(opts.timeSec);
  const pulse01 = opts.reducedMotion === true ? 0 : 0.5 + 0.5 * Math.sin(timeSec * 1.35 * TWO_PI);
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));
  const lifeRatio = Number.isFinite(opts.remainingRatio) ? clamp01(opts.remainingRatio) : 1;
  const pulseRatio = opts.pulseRatio !== undefined && Number.isFinite(opts.pulseRatio) ? clamp01(opts.pulseRatio) : 0;

  // Monotonic forge-copper / ember thermal palette (Flash-OFF rawL < 0.55; CR >= 3.47:1 vs road, >= 4.13:1 over Pass-0)
  const auraOffColor = 0xd86e34;
  const auraColor = lerpColorHex(auraOffColor, 0xffb468, flashPulse);
  const finColor = lerpColorHex(0xe2823a, 0xffcc7c, flashPulse);
  const coreColor = lerpColorHex(0xee9644, 0xffe69c, flashPulse);
  const isLowLife = lifeRatio <= 0.25;
  const lifeColor = isLowLife
    ? lerpColorHex(0xd1545c, 0xf5959b, effFlash)
    : lerpColorHex(0xe88638, 0xffca74, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = lerp(0.044, 0.050, effFlash) * clamp01(alphaScale / 0.24);
    drawRingOutlineFromTableFast(g, UNIT_CIRCLE_16, opts.x, opts.y, auraR, lerp(1.6, 2.2, effFlash), auraOffColor, throttledAlpha, opts.bounds, true);
    return;
  }

  const auraW = lerp(1.6, 2.3, effFlash);
  const auraAlpha = lerp(0.84, 0.96, effFlash);
  const backAlpha = lerp(0.78, 0.84, effFlash);
  const lifeRingR = r * 1.18;
  const lifeW = lerp(1.8, 2.4, effFlash);
  const rimW = lerp(1.5, 2.1, effFlash);
  const finW = lerp(2.0, 2.7, effFlash);
  const coreR = Math.max(3.2, r * (0.28 + 0.08 * pulseRatio + 0.05 * effFlash * pulse01));

  // 4 cardinal heat-aura ticks on the 95u perimeter (BATCH2A_SEG_SCRATCH)
  let auraTickSegs = 0;
  const tickIn = auraR - Math.min(7, auraR * 0.12);
  auraTickSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, auraTickSegs, opts.x - auraR, opts.y, opts.x - tickIn, opts.y, hasClip, loX, hiX, loY, hiY);
  auraTickSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, auraTickSegs, opts.x + tickIn, opts.y, opts.x + auraR, opts.y, hasClip, loX, hiX, loY, hiY);
  auraTickSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, auraTickSegs, opts.x, opts.y - auraR, opts.x, opts.y - tickIn, hasClip, loX, hiX, loY, hiY);
  auraTickSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, auraTickSegs, opts.x, opts.y + tickIn, opts.x, opts.y + auraR, hasClip, loX, hiX, loY, hiY);

  // 3 stepped radiator fin tiers + central vertical exhaust spine (7 segs <= 24 in BATCH2B_SEG_SCRATCH)
  let finSegs = 0;
  const finHalfWTop = r * 0.86;
  const finHalfWMid = r * 1.06;
  const finHalfWBot = r * 0.86;
  finSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, finSegs, opts.x - finHalfWTop, opts.y - r * 0.42, opts.x + finHalfWTop, opts.y - r * 0.42, hasClip, loX, hiX, loY, hiY);
  finSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, finSegs, opts.x - finHalfWMid, opts.y, opts.x + finHalfWMid, opts.y, hasClip, loX, hiX, loY, hiY);
  finSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, finSegs, opts.x - finHalfWBot, opts.y + r * 0.42, opts.x + finHalfWBot, opts.y + r * 0.42, hasClip, loX, hiX, loY, hiY);
  finSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, finSegs, opts.x, opts.y - r * 0.68, opts.x, opts.y + r * 0.68, hasClip, loX, hiX, loY, hiY);

  // Pass 0: ALL 0x0d1015 dark backings strictly before Pass-1 foreground (aura ring, ticks, life ring, octagonal base, radiator fins & core diamond)
  // Pass initialStyleSet = false whenever alpha changes so WebGL never reuses an earlier alpha across distinct layers.
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_24, opts.x, opts.y, auraR, auraW + 1.8, 0x0d1015, backAlpha, opts.bounds, true, false);
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, auraTickSegs, auraW + 2.0, 0x0d1015, backAlpha, opts.bounds, false);
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_16, opts.x, opts.y, lifeRingR, lifeW + 2.0, 0x0d1015, backAlpha, opts.bounds, false, false);
  fillClippedOctagon(g, opts.x, opts.y, r + 1.6, Math.PI / 8, hasClip, loX, hiX, loY, hiY, 0x0d1015, 0.90, false);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, finSegs, finW + 2.0, 0x0d1015, backAlpha, opts.bounds, false);
  fillClippedCenteredDiamond(g, opts.x, opts.y, coreR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, false);

  // Pass 1a: Clipped 95u thermal burn aura ring & 4 cardinal ticks (distinct alpha -> do NOT share fillStyle flag)
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_24, opts.x, opts.y, auraR, auraW, auraColor, auraAlpha, opts.bounds, true, false);
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, auraTickSegs, auraW + 0.3, auraColor, lerp(0.88, 0.98, effFlash), opts.bounds, false);

  // Pass 1b: Remaining-lifetime track & progress arc
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_16, opts.x, opts.y, lifeRingR, 1.8, 0x6a7485, 0.94, opts.bounds);
  if (lifeRatio > 0.01) {
    drawArcOutlineFast(
      g,
      opts.x,
      opts.y,
      lifeRingR,
      -Math.PI * 0.5,
      -Math.PI * 0.5 + lifeRatio * TWO_PI,
      Math.max(4, Math.round(lifeRatio * 16)),
      lifeW,
      lifeColor,
      lerp(0.86, 0.98, effFlash),
      opts.bounds,
    );
  }

  // Pass 1c: Dark steel furnace housing, stepped cooling fins & glowing central furnace core
  fillClippedOctagon(g, opts.x, opts.y, r * 0.88, Math.PI / 8, hasClip, loX, hiX, loY, hiY, 0x252830, 0.97);
  drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, r * 0.90, rimW, 0x7d8898, 0.95, opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, finSegs, finW, finColor, lerp(0.88, 0.98, effFlash), opts.bounds);
  fillClippedCenteredDiamond(g, opts.x, opts.y, coreR, hasClip, loX, hiX, loY, hiY, coreColor, lerp(0.90, 1.0, effFlash));
}

/** #60 磁阻路障桩: armored twin mag-barricade pylon + HP bar/cracks + subtle 150u funnel field lines, clipped to bounds. */
export function drawGravityBarricadeUnit(
  g: ProceduralGraphicsLike,
  opts: GravityBarricadeUnitOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x) ||
    !isSafeCardCoord(opts.y) ||
    !isSafeCardRadius(opts.radiusPx) ||
    !isSafeCardRadius(opts.funnelRadiusPx)
  ) {
    return;
  }
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (alphaScale <= 0.001) return;
  if (hasInvalidProvidedBounds(opts.bounds)) return;

  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const r = opts.radiusPx;
  const funnelR = opts.funnelRadiusPx;
  const maxExtent = Math.max(funnelR + 3, r * 1.6 + 10);
  if (hasClip && (opts.x + maxExtent < loX || opts.x - maxExtent > hiX || opts.y + maxExtent < loY || opts.y - maxExtent > hiY)) {
    return;
  }

  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const timeSec = sanitizePhaseTimeSec(opts.timeSec);
  const pulse01 = opts.reducedMotion === true ? 0 : 0.5 + 0.5 * Math.sin(timeSec * 1.15 * TWO_PI);
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));
  const hpRatio = Number.isFinite(opts.hpRatio) ? clamp01(opts.hpRatio) : 1;
  const inwardDir = opts.side < 0 ? 1 : -1;

  // Monotonic mag-indigo / cyan palette (Flash-OFF rawL < 0.55; CR >= 3.44:1 vs road, >= 4.09:1 over Pass-0)
  const funnelOffColor = 0x6b84d6;
  const funnelColor = lerpColorHex(funnelOffColor, 0xa6beff, flashPulse);
  const railColor = lerpColorHex(0x4eb8d8, 0x9ef0ff, flashPulse);
  const crackColor = lerpColorHex(0xf09248, 0xffd088, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = lerp(0.044, 0.050, effFlash) * clamp01(alphaScale / 0.24);
    drawRingOutlineFromTableFast(g, UNIT_CIRCLE_16, opts.x, opts.y, funnelR, lerp(1.5, 2.0, effFlash), funnelOffColor, throttledAlpha, opts.bounds, true);
    return;
  }

  // Clipped 150u funnel field arcs + inward funnel chevrons + armored pylon geometry
  const fieldW = lerp(1.4, 2.0, effFlash);
  const fieldAlpha = lerp(0.86, 0.96, effFlash);
  const backAlpha = lerp(0.76, 0.82, effFlash);
  const chevShift = opts.reducedMotion === true ? 0 : effFlash * 3.0 * pulse01;

  let funnelSegs = 0;
  for (let i = 0; i < 3; i += 1) {
    const cy = opts.y + (i - 1) * (funnelR * 0.44);
    const tipX = opts.x + inwardDir * (r * 1.55 + chevShift);
    const backX = opts.x - inwardDir * (funnelR * 0.34);
    const chevHalfH = Math.max(5, r * 0.36);
    funnelSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, funnelSegs, backX, cy - chevHalfH, tipX, cy, hasClip, loX, hiX, loY, hiY);
    funnelSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, funnelSegs, backX, cy + chevHalfH, tipX, cy, hasClip, loX, hiX, loY, hiY);
  }

  const halfW = r * 1.05;
  const halfH = r * 0.72;
  const pylonW = r * 0.42;
  const railW = lerp(1.8, 2.5, effFlash);
  const coreR = Math.max(3.0, r * 0.28);
  const barW = r * 2.1;
  const barH = 3.5;
  const barX0 = opts.x - barW * 0.5;
  const barY0 = opts.y - halfH - 7.0;

  // Pass 0: ALL 0x0d1015 dark backings strictly before Pass-1 foreground (funnel arcs/chevrons, chassis, core diamond & HP bar)
  drawArcOutlineFast(g, opts.x, opts.y, funnelR, -Math.PI * 0.85, -Math.PI * 0.15, 10, fieldW + 1.6, 0x0d1015, backAlpha, opts.bounds);
  drawArcOutlineFast(g, opts.x, opts.y, funnelR, Math.PI * 0.15, Math.PI * 0.85, 10, fieldW + 1.6, 0x0d1015, backAlpha, opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, funnelSegs, fieldW + 1.6, 0x0d1015, backAlpha, opts.bounds, false);
  fillClippedQuad(
    g,
    opts.x - halfW - 1.8, opts.y - halfH - 1.8,
    opts.x + halfW + 1.8, opts.y - halfH - 1.8,
    opts.x + halfW + 1.8, opts.y + halfH + 1.8,
    opts.x - halfW - 1.8, opts.y + halfH + 1.8,
    hasClip, loX, hiX, loY, hiY,
    0x0d1015, 0.90, false,
  );
  fillClippedCenteredDiamond(g, opts.x, opts.y, coreR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, false);
  fillClippedQuad(
    g,
    barX0 - 1.2, barY0 - 1.2,
    barX0 + barW + 1.2, barY0 - 1.2,
    barX0 + barW + 1.2, barY0 + barH + 1.2,
    barX0 - 1.2, barY0 + barH + 1.2,
    hasClip, loX, hiX, loY, hiY,
    0x0d1015, 0.90, false,
  );

  // Pass 1a: High-contrast 150u funnel field arcs & chevrons
  drawArcOutlineFast(g, opts.x, opts.y, funnelR, -Math.PI * 0.85, -Math.PI * 0.15, 10, fieldW, funnelColor, fieldAlpha, opts.bounds);
  drawArcOutlineFast(g, opts.x, opts.y, funnelR, Math.PI * 0.15, Math.PI * 0.85, 10, fieldW, funnelColor, fieldAlpha, opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, funnelSegs, fieldW, funnelColor, lerp(0.88, 0.98, effFlash), opts.bounds, false);

  // Pass 1b: Main steel bulkhead slab + twin left/right armored pylon towers + top/bottom magnetic rails
  fillClippedQuad(
    g,
    opts.x - halfW, opts.y - halfH * 0.76,
    opts.x + halfW, opts.y - halfH * 0.76,
    opts.x + halfW, opts.y + halfH * 0.76,
    opts.x - halfW, opts.y + halfH * 0.76,
    hasClip, loX, hiX, loY, hiY,
    0x262d38, 0.97, false,
  );
  // Left pylon cap
  fillClippedQuad(
    g,
    opts.x - halfW, opts.y - halfH,
    opts.x - halfW + pylonW, opts.y - halfH,
    opts.x - halfW + pylonW, opts.y + halfH,
    opts.x - halfW, opts.y + halfH,
    hasClip, loX, hiX, loY, hiY,
    0x394352, 0.98, false,
  );
  // Right pylon cap
  fillClippedQuad(
    g,
    opts.x + halfW - pylonW, opts.y - halfH,
    opts.x + halfW, opts.y - halfH,
    opts.x + halfW, opts.y + halfH,
    opts.x + halfW - pylonW, opts.y + halfH,
    hasClip, loX, hiX, loY, hiY,
    0x394352, 0.98, false,
  );

  // Twin magnetic emitter bridge rails + central mag-core diamond
  let railSegs = 0;
  railSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, railSegs, opts.x - halfW + pylonW * 0.5, opts.y - halfH * 0.52, opts.x + halfW - pylonW * 0.5, opts.y - halfH * 0.52, hasClip, loX, hiX, loY, hiY);
  railSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, railSegs, opts.x - halfW + pylonW * 0.5, opts.y + halfH * 0.52, opts.x + halfW - pylonW * 0.5, opts.y + halfH * 0.52, hasClip, loX, hiX, loY, hiY);
  strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, railSegs, railW, railColor, lerp(0.88, 0.98, effFlash), opts.bounds);
  fillClippedCenteredDiamond(g, opts.x, opts.y, coreR, hasClip, loX, hiX, loY, hiY, railColor, lerp(0.90, 0.99, effFlash));

  // Structural cracks as HP drops below 75% / 50% / 25%
  if (hpRatio < 0.75) {
    let crackSegs = 0;
    crackSegs = appendClippedSeg(CARD_SEG_SCRATCH, crackSegs, opts.x - r * 0.35, opts.y - halfH * 0.45, opts.x - r * 0.06, opts.y + halfH * 0.18, hasClip, loX, hiX, loY, hiY);
    if (hpRatio < 0.50) {
      crackSegs = appendClippedSeg(CARD_SEG_SCRATCH, crackSegs, opts.x + r * 0.36, opts.y - halfH * 0.35, opts.x + r * 0.08, opts.y + halfH * 0.40, hasClip, loX, hiX, loY, hiY);
    }
    if (hpRatio < 0.25) {
      crackSegs = appendClippedSeg(CARD_SEG_SCRATCH, crackSegs, opts.x - r * 0.55, opts.y + halfH * 0.12, opts.x + r * 0.48, opts.y - halfH * 0.08, hasClip, loX, hiX, loY, hiY);
    }
    strokeScratchSegs(g, CARD_SEG_SCRATCH, crackSegs, lerp(1.5, 2.0, effFlash), crackColor, lerp(0.88, 0.98, effFlash), opts.bounds);
  }

  // Crisp barricade HP bar directly above twin pylon frame (Pass-0 dark backing hoisted above)
  fillClippedQuad(
    g,
    barX0, barY0,
    barX0 + barW, barY0,
    barX0 + barW, barY0 + barH,
    barX0, barY0 + barH,
    hasClip, loX, hiX, loY, hiY,
    0x1c222c, 0.96, false,
  );
  if (hpRatio > 0.005) {
    const fillW = Math.max(1.5, barW * hpRatio);
    const hpOffColor = hpRatio < 0.25 ? 0xe8545c : hpRatio < 0.50 ? 0xe89c3c : 0x52c4e8;
    const hpOnColor = hpRatio < 0.25 ? 0xff8c92 : hpRatio < 0.50 ? 0xffce78 : 0x9ef0ff;
    const hpFillColor = lerpColorHex(hpOffColor, hpOnColor, effFlash);
    fillClippedQuad(
      g,
      barX0, barY0,
      barX0 + fillW, barY0,
      barX0 + fillW, barY0 + barH,
      barX0, barY0 + barH,
      hasClip, loX, hiX, loY, hiY,
      hpFillColor, lerp(0.90, 0.99, effFlash), false,
    );
  }
}

/** #60 磁阻路障桩: shatter blast ring & magnetic shrapnel shards on gravity_barricade_blast, clipped to bounds. */
export function drawGravityBarricadeBlast(
  g: ProceduralGraphicsLike,
  opts: GravityBarricadeBlastOptions,
): void {
  if (!isCallableGraphics(g) || !isPlainOptionsObject(opts) || !isSafeCardCoord(opts.x) || !isSafeCardCoord(opts.y) || !isSafeCardRadius(opts.radiusPx) || !Number.isFinite(opts.progress)) {
    return;
  }
  const t = clamp01(opts.progress), fade = 1 - t, alphaScale = resolveAlphaScale(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;

  const visFade = 1 - t * t;
  const easeOut = 1 - fade * fade;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;
  if (hasInvalidProvidedBounds(opts.bounds)) return;
  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;

  const outerR = Math.min(opts.radiusPx, Math.max(Math.min(8, opts.radiusPx), opts.radiusPx * (0.28 + 0.72 * easeOut)));
  const phase = (opts.side < 0 ? -0.15 : 0.15) + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, 60) * 0.18 : 0);

  const bedColor = lerpColorHex(0x222658, 0x3a4294, effFlash);
  const ringOffColor = 0x7c86ea;
  const ringColor = lerpColorHex(ringOffColor, 0xc6d0ff, effFlash);
  const shardColor = lerpColorHex(0x4cd0e8, 0xaaf8ff, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.044, 0.050, effFlash) * clamp01(alphaScale / 0.24);
    drawArcOutlineFast(
      g,
      opts.x,
      opts.y,
      outerR,
      phase,
      phase + TWO_PI,
      12,
      Math.min(outerR * 0.45, lerp(2.0, 2.8, effFlash) * (0.55 + 0.45 * fade)),
      ringOffColor,
      throttledAlpha,
      opts.bounds,
      true,
    );
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.78, effFlash);
  const outerW = lerp(2.5, 3.6, effFlash) * (0.54 + 0.46 * fade);
  const innerR = outerR * 0.58;
  const innerW = lerp(1.7, 2.5, effFlash) * (0.50 + 0.50 * fade);
  const shardW = lerp(1.8, 2.6, effFlash) * (0.54 + 0.46 * fade);

  let shardSegs = 0;
  const shardStep = TWO_PI / 6;
  const shardIn = outerR * 0.32;
  for (let i = 0; i < 6; i += 1) {
    const a = phase + i * shardStep + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 19 + 11) * 0.06 : 0);
    const ca = Math.cos(a), sa = Math.sin(a);
    const shardOut = outerR * ((i & 1) === 0 ? 0.98 : 0.84);
    shardSegs = appendClippedSeg(
      BATCH2B_SEG_SCRATCH,
      shardSegs,
      opts.x + ca * shardIn,
      opts.y + sa * shardIn,
      opts.x + ca * shardOut,
      opts.y + sa * shardOut,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
    );
  }

  // Translucent mag-indigo shatter bed (constant 0.14*visFade alpha across Flash [R125-2])
  fillClippedOctagon(
    g,
    opts.x,
    opts.y,
    outerR * 0.52,
    phase + Math.PI / 8,
    hasClip,
    loX,
    hiX,
    loY,
    hiY,
    bedColor,
    visFade * 0.14,
  );

  // Pass 0: Unified +2.0px 0x0d1015 dark backing
  drawArcOutlineFast(g, opts.x, opts.y, outerR + 1.0, phase, phase + TWO_PI, 14, outerW + 2.0, 0x0d1015, backAlpha, opts.bounds, true);
  drawArcOutlineFast(g, opts.x, opts.y, innerR, phase + Math.PI / 6, phase + Math.PI / 6 + TWO_PI, 8, innerW + 2.0, 0x0d1015, backAlpha, opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, shardSegs, shardW + 2.0, 0x0d1015, backAlpha, opts.bounds);

  // Pass 1: Foreground outer/inner shatter rings & 6 magnetic shrapnel shards
  drawArcOutlineFast(g, opts.x, opts.y, outerR, phase, phase + TWO_PI, 14, outerW, ringColor, visFade * lerp(0.88, 0.98, effFlash), opts.bounds, true);
  drawArcOutlineFast(g, opts.x, opts.y, innerR, phase + Math.PI / 6, phase + Math.PI / 6 + TWO_PI, 8, innerW, shardColor, visFade * lerp(0.86, 0.96, effFlash), opts.bounds);
  strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, shardSegs, shardW, shardColor, visFade * lerp(0.88, 0.99, effFlash), opts.bounds);
}

// ---------------------------------------------------------------------------
// Batch 4A Procedural Battlefield Visualizers (#27, #34, #40, #47, #51)
// ---------------------------------------------------------------------------

/** #27 灰窑鼓风潮: sweeping amber/heat wind chevrons & edge streaks along left/right highway edges, 0Hz static under reducedMotion, clipped to bounds. */
export function drawKilnDraftWindOverlay(
  g: ProceduralGraphicsLike,
  opts: KilnDraftWindOverlayOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    opts.active !== true ||
    !isSafeCardCoord(opts.leftX) ||
    !isSafeCardCoord(opts.rightX) ||
    !isSafeCardCoord(opts.topY) ||
    !isSafeCardCoord(opts.bottomY) ||
    !Number.isFinite(opts.activeRatio)
  ) {
    return;
  }
  const x0 = Math.min(opts.leftX, opts.rightX);
  const x1 = Math.max(opts.leftX, opts.rightX);
  const y0 = Math.min(opts.topY, opts.bottomY);
  const y1 = Math.max(opts.topY, opts.bottomY);
  const spanX = x1 - x0;
  const spanY = y1 - y0;
  if (spanX <= 16 || spanY <= 24) return;

  const rem = clamp01(opts.activeRatio);
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (rem <= 0.001 || alphaScale <= 0.001) return;
  if (hasInvalidProvidedBounds(opts.bounds)) return;

  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  if (hasClip && (x1 < loX || x0 > hiX || y1 < loY || y0 > hiY)) return;

  const visFade = rem >= 0.15 ? 1 : 1 - (1 - rem / 0.15) * (1 - rem / 0.15);
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const rm = opts.reducedMotion === true;
  const timeSec = rm ? 0 : sanitizePhaseTimeSec(opts.timeSec);
  const pulse01 = rm ? 0 : 0.5 + 0.5 * Math.sin(timeSec * 1.4 * TWO_PI);
  const scroll01 = rm ? 0 : ((timeSec * 0.85) % 1 + 1) % 1;
  const onsetBoost =
    !rm &&
    effFlash > 0 &&
    opts.onsetProgress !== undefined &&
    Number.isFinite(opts.onsetProgress) &&
    opts.onsetProgress > 0 &&
    opts.onsetProgress < 1
      ? Math.sin(clamp01(opts.onsetProgress) * Math.PI)
      : 0;
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));

  // Monotonic kiln-heat amber palette (Flash-OFF rawL < 0.55; CR >= 6.1:1 over Pass-0)
  const edgeOffColor = 0xd97a2e;
  const edgeColor = lerpColorHex(edgeOffColor, 0xffc468, effFlash);
  const chevColor = lerpColorHex(0xe48e38, 0xffe296, flashPulse);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.044, 0.050, effFlash) * clamp01(alphaScale / 0.24);
    const railW = lerp(1.6, 2.2, effFlash);
    let throtSegs = 0;
    throtSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, throtSegs, x0 + 6, y0 + 8, x0 + 6, y1 - 8, hasClip, loX, hiX, loY, hiY);
    throtSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, throtSegs, x1 - 6, y0 + 8, x1 - 6, y1 - 8, hasClip, loX, hiX, loY, hiY);
    strokeScratchSegs(g, BATCH4A_RAIL_SCRATCH, throtSegs, railW, edgeOffColor, throttledAlpha, opts.bounds);
    return;
  }

  const edgeInset = Math.min(10, spanX * 0.06);
  const edgeWashW = Math.min(20, spanX * 0.10);
  const chevCount = 4;
  const laneSpan = Math.max(40, spanY - 28);
  const stepY = laneSpan / chevCount;
  const chevOutX = edgeInset + 3;
  const chevInX = edgeInset + 14 + onsetBoost * 4;
  const chevDropY = 12;

  let railSegs = 0;
  railSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, railSegs, x0 + edgeInset, y0 + 8, x0 + edgeInset, y1 - 8, hasClip, loX, hiX, loY, hiY);
  railSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, railSegs, x1 - edgeInset, y0 + 8, x1 - edgeInset, y1 - 8, hasClip, loX, hiX, loY, hiY);

  let windSegs = 0;
  for (let i = 0; i < chevCount; i += 1) {
    const rawOff = ((i + scroll01) / chevCount) * laneSpan;
    const cy = y0 + 16 + (rawOff % laneSpan);
    // Left edge inward-sweeping heat chevron & diagonal draft streak
    windSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, windSegs, x0 + chevOutX, cy - chevDropY, x0 + chevInX, cy, hasClip, loX, hiX, loY, hiY);
    windSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, windSegs, x0 + chevOutX, cy + chevDropY, x0 + chevInX, cy, hasClip, loX, hiX, loY, hiY);
    windSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, windSegs, x0 + chevInX + 6, cy - 8, x0 + chevInX + 14, cy + 10, hasClip, loX, hiX, loY, hiY);
    // Right edge inward-sweeping heat chevron & diagonal draft streak
    windSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, windSegs, x1 - chevOutX, cy - chevDropY, x1 - chevInX, cy, hasClip, loX, hiX, loY, hiY);
    windSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, windSegs, x1 - chevOutX, cy + chevDropY, x1 - chevInX, cy, hasClip, loX, hiX, loY, hiY);
    windSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, windSegs, x1 - chevInX - 6, cy - 8, x1 - chevInX - 14, cy + 10, hasClip, loX, hiX, loY, hiY);
  }
  if (stepY < 1) return;

  // Translucent edge heat wash (constant alpha across Flash so dark wash never drops luminance) underneath Pass-0 dark backing
  const washAlpha = visFade * 0.06;
  const washColor = lerpColorHex(0x6e3210, 0xb8561c, effFlash);
  const washStyle = fillClippedQuad(g, x0, y0, x0 + edgeWashW, y0, x0 + edgeWashW, y1, x0, y1, hasClip, loX, hiX, loY, hiY, washColor, washAlpha, false);
  fillClippedQuad(g, x1 - edgeWashW, y0, x1, y0, x1, y1, x1 - edgeWashW, y1, hasClip, loX, hiX, loY, hiY, washColor, washAlpha, washStyle);

  // Pass 0: Unified +2.0px 0x0d1015 dark backing strictly before foreground rails & wind chevrons
  const backAlpha = visFade * lerp(0.72, 0.78, effFlash);
  const railW = lerp(1.8, 2.6, effFlash);
  const windW = lerp(1.7, 2.5, effFlash) * (1 + 0.15 * onsetBoost);
  let backStyle = strokeScratchSegs(g, BATCH4A_RAIL_SCRATCH, railSegs, railW + 2.0, 0x0d1015, backAlpha, opts.bounds, false);
  strokeScratchSegs(g, BATCH4A_SEG_SCRATCH, windSegs, windW + 2.0, 0x0d1015, backAlpha, opts.bounds, backStyle);

  // Pass 1: Foreground highway-edge thermal draft rails & sweeping wind chevrons
  strokeScratchSegs(g, BATCH4A_RAIL_SCRATCH, railSegs, railW, edgeColor, visFade * lerp(0.80, 0.94, effFlash), opts.bounds);
  strokeScratchSegs(g, BATCH4A_SEG_SCRATCH, windSegs, windW, chevColor, visFade * lerp(0.84, 0.98, effFlash), opts.bounds);
}

/** #34 铁轨双渠令: subtle twin industrial rail tracks on highway at leftRailX & rightRailX, clipped to bounds. */
export function drawRailCorridorTracks(
  g: ProceduralGraphicsLike,
  opts: RailCorridorTracksOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.leftRailX) ||
    !isSafeCardCoord(opts.rightRailX) ||
    !isSafeCardCoord(opts.topY) ||
    !isSafeCardCoord(opts.bottomY)
  ) {
    return;
  }
  const y0 = Math.min(opts.topY, opts.bottomY);
  const y1 = Math.max(opts.topY, opts.bottomY);
  if (y1 - y0 <= 16) return;

  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (alphaScale <= 0.001) return;
  if (hasInvalidProvidedBounds(opts.bounds)) return;

  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const jitter = opts.halfJitterPx !== undefined && Number.isFinite(opts.halfJitterPx) && opts.halfJitterPx >= 0
    ? opts.halfJitterPx
    : 12;
  const gaugeHalf = clamp(jitter * 0.56, 7, 15);
  const tieHalf = gaugeHalf + 4;
  const minTrackX = Math.min(opts.leftRailX, opts.rightRailX) - tieHalf;
  const maxTrackX = Math.max(opts.leftRailX, opts.rightRailX) + tieHalf;
  if (hasClip && (maxTrackX < loX || minTrackX > hiX || y1 < loY || y0 > hiY)) return;

  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const railOffColor = 0x6e8fa8;
  const railColor = lerpColorHex(railOffColor, 0xa8cee8, effFlash);
  const tieColor = lerpColorHex(0x5c6878, 0x8697ad, effFlash);
  const mutualColor = lerpColorHex(0xd49c48, 0xffe08a, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = lerp(0.044, 0.050, effFlash) * clamp01(alphaScale / 0.24);
    let throtSegs = 0;
    throtSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, throtSegs, opts.leftRailX - gaugeHalf, y0, opts.leftRailX - gaugeHalf, y1, hasClip, loX, hiX, loY, hiY);
    throtSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, throtSegs, opts.leftRailX + gaugeHalf, y0, opts.leftRailX + gaugeHalf, y1, hasClip, loX, hiX, loY, hiY);
    throtSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, throtSegs, opts.rightRailX - gaugeHalf, y0, opts.rightRailX - gaugeHalf, y1, hasClip, loX, hiX, loY, hiY);
    throtSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, throtSegs, opts.rightRailX + gaugeHalf, y0, opts.rightRailX + gaugeHalf, y1, hasClip, loX, hiX, loY, hiY);
    strokeScratchSegs(g, BATCH4A_RAIL_SCRATCH, throtSegs, lerp(1.5, 2.0, effFlash), railOffColor, throttledAlpha, opts.bounds);
    return;
  }

  let railSegs = 0;
  railSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, railSegs, opts.leftRailX - gaugeHalf, y0 + 6, opts.leftRailX - gaugeHalf, y1 - 6, hasClip, loX, hiX, loY, hiY);
  railSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, railSegs, opts.leftRailX + gaugeHalf, y0 + 6, opts.leftRailX + gaugeHalf, y1 - 6, hasClip, loX, hiX, loY, hiY);
  railSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, railSegs, opts.rightRailX - gaugeHalf, y0 + 6, opts.rightRailX - gaugeHalf, y1 - 6, hasClip, loX, hiX, loY, hiY);
  railSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, railSegs, opts.rightRailX + gaugeHalf, y0 + 6, opts.rightRailX + gaugeHalf, y1 - 6, hasClip, loX, hiX, loY, hiY);

  let tieSegs = 0;
  const tieCount = clamp(Math.floor((y1 - y0 - 24) / 48), 4, 16);
  const tieStep = (y1 - y0 - 24) / Math.max(1, tieCount);
  for (let i = 0; i <= tieCount; i += 1) {
    const ty = y0 + 12 + i * tieStep;
    tieSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, tieSegs, opts.leftRailX - tieHalf, ty, opts.leftRailX + tieHalf, ty, hasClip, loX, hiX, loY, hiY);
    tieSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, tieSegs, opts.rightRailX - tieHalf, ty, opts.rightRailX + tieHalf, ty, hasClip, loX, hiX, loY, hiY);
  }

  let mutSegs = 0;
  if (opts.mutualActive === true) {
    const midY = (y0 + y1) * 0.5;
    mutSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, mutSegs, opts.leftRailX + gaugeHalf + 3, midY - 22, opts.leftRailX + gaugeHalf + 3, midY + 22, hasClip, loX, hiX, loY, hiY);
    mutSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, mutSegs, opts.rightRailX - gaugeHalf - 3, midY - 22, opts.rightRailX - gaugeHalf - 3, midY + 22, hasClip, loX, hiX, loY, hiY);
  }

  // Pass 0: Unified +2.0px 0x0d1015 dark backing strictly before ties, steel rails & optional mutual-DR ticks
  const backAlpha = lerp(0.96, 0.98, effFlash);
  const railW = lerp(1.7, 2.3, effFlash);
  const tieW = lerp(1.5, 2.0, effFlash);
  const mutW = lerp(1.8, 2.4, effFlash);
  let backStyle = strokeScratchSegs(g, BATCH4A_SEG_SCRATCH, tieSegs, tieW + 2.0, 0x0d1015, backAlpha, opts.bounds, false);
  backStyle = strokeScratchSegs(g, BATCH4A_RAIL_SCRATCH, railSegs, railW + 2.0, 0x0d1015, backAlpha, opts.bounds, backStyle);
  if (mutSegs > 0) {
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, mutSegs, mutW + 2.0, 0x0d1015, backAlpha, opts.bounds, backStyle);
  }

  // Pass 1: Sleeper crossties, twin steel corridor rails & optional mutual-DR indicator ticks
  strokeScratchSegs(g, BATCH4A_SEG_SCRATCH, tieSegs, tieW, tieColor, lerp(0.96, 0.99, effFlash), opts.bounds);
  strokeScratchSegs(g, BATCH4A_RAIL_SCRATCH, railSegs, railW, railColor, lerp(0.88, 0.96, effFlash), opts.bounds);
  if (mutSegs > 0) {
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, mutSegs, mutW, mutualColor, lerp(0.76, 0.94, effFlash), opts.bounds);
  }
}

/** #40 破盾定向装药: crisp directional amber/cyan shatter cone away from turret on shield break, clipped to bounds. */
export function drawShatterBreachCone(
  g: ProceduralGraphicsLike,
  opts: ShatterBreachConeOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x) ||
    !isSafeCardCoord(opts.y) ||
    !isSafeCardCoord(opts.dirAngle) ||
    !isSafeCardRadius(opts.lengthPx) ||
    !Number.isFinite(opts.halfAngleRad) ||
    opts.halfAngleRad <= 0 ||
    !Number.isFinite(opts.progress)
  ) {
    return;
  }
  const t = clamp01(opts.progress);
  const fade = 1 - t;
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;

  const visFade = 1 - t * t;
  const easeOut = 1 - fade * fade;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const halfAngle = clamp(opts.halfAngleRad, 0.01, Math.PI * 0.99);
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 0;
  if (hasInvalidProvidedBounds(opts.bounds)) return;

  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;

  const curRange = Math.min(opts.lengthPx, Math.max(Math.min(8, opts.lengthPx), opts.lengthPx * (0.30 + 0.70 * easeOut)));
  const nearR = curRange * 0.08;
  const midFrontR = curRange * 0.60;
  const startAngle = opts.dirAngle - halfAngle;
  const endAngle = opts.dirAngle + halfAngle;

  // Monotonic amber/cyan shatter palette (Flash-OFF rawL < 0.55; CR >= 7.5:1 over Pass-0)
  const amberOffColor = 0xe49238;
  const amberColor = lerpColorHex(amberOffColor, 0xffd478, effFlash);
  const cyanColor = lerpColorHex(0x4cc4dc, 0xaaf6ff, effFlash);
  const bedColor = lerpColorHex(0x4a2f14, 0x8a5820, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.048, 0.054, effFlash) * clamp01(alphaScale / 0.24);
    const throtArcW = Math.min(curRange * 0.45, lerp(1.8, 2.5, effFlash) * (0.55 + 0.45 * fade));
    const arcStyle = drawArcOutlineFast(g, opts.x, opts.y, curRange, startAngle, endAngle, 6, throtArcW, amberOffColor, throttledAlpha, opts.bounds, true, false);
    const railEndR = curRange > 0.25 + 1e-6 ? Math.max(0.25, curRange - throtArcW) * Math.cos(halfAngle / 6) : 0;
    if (railEndR > nearR + 1e-3) {
      const throtRailW = lerp(1.4, 2.0, effFlash) * (0.55 + 0.45 * fade);
      if (typeof g.fillTriangle === 'function') {
        const rs = emitRadialRibbonFast(g, opts.x, opts.y, startAngle, nearR, railEndR, 0, throtRailW, startAngle, opts.dirAngle, hasClip, loX, hiX, loY, hiY, amberOffColor, throttledAlpha, arcStyle);
        emitRadialRibbonFast(g, opts.x, opts.y, endAngle, nearR, railEndR, throtRailW, 0, opts.dirAngle, endAngle, hasClip, loX, hiX, loY, hiY, amberOffColor, throttledAlpha, rs);
      } else {
        let segs = 0;
        segs = appendClippedSeg(BATCH2A_SEG_SCRATCH, segs, opts.x + Math.cos(startAngle) * nearR, opts.y + Math.sin(startAngle) * nearR, opts.x + Math.cos(startAngle) * railEndR, opts.y + Math.sin(startAngle) * railEndR, hasClip, loX, hiX, loY, hiY);
        segs = appendClippedSeg(BATCH2A_SEG_SCRATCH, segs, opts.x + Math.cos(endAngle) * nearR, opts.y + Math.sin(endAngle) * nearR, opts.x + Math.cos(endAngle) * railEndR, opts.y + Math.sin(endAngle) * railEndR, hasClip, loX, hiX, loY, hiY);
        strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, segs, throtRailW, amberOffColor, throttledAlpha, opts.bounds);
      }
    }
    return;
  }

  // 1. Translucent clipped directional shatter plume wedge (constant alpha across Flash so dark wash never drops luminance) underneath Pass-0
  const sliceCount = clamp(Math.ceil((halfAngle * 2) / (Math.PI * 0.35)), 2, 6);
  const sliceStep = (halfAngle * 2) / sliceCount;
  const plumeAlpha = visFade * 0.14;
  let plumeStyleSet = false;
  for (let s = 0; s < sliceCount; s += 1) {
    const a0 = startAngle + s * sliceStep;
    const a1 = startAngle + (s + 1) * sliceStep;
    const ca0 = Math.cos(a0), sa0 = Math.sin(a0);
    const ca1 = Math.cos(a1), sa1 = Math.sin(a1);
    POLY_CLIP_BUF_A[0] = opts.x + ca0 * nearR; POLY_CLIP_BUF_A[1] = opts.y + sa0 * nearR;
    POLY_CLIP_BUF_A[2] = opts.x + ca0 * curRange; POLY_CLIP_BUF_A[3] = opts.y + sa0 * curRange;
    POLY_CLIP_BUF_A[4] = opts.x + ca1 * curRange; POLY_CLIP_BUF_A[5] = opts.y + sa1 * curRange;
    POLY_CLIP_BUF_A[6] = opts.x + ca1 * nearR; POLY_CLIP_BUF_A[7] = opts.y + sa1 * nearR;
    if (fillClippedConvexPolyInBufA(g, 4, hasClip, loX, hiX, loY, hiY, bedColor, plumeAlpha, plumeStyleSet)) {
      plumeStyleSet = true;
    }
  }

  const backAlpha = visFade * lerp(0.75, 0.78, effFlash);
  const railW = lerp(1.8, 2.6, effFlash) * (0.55 + 0.45 * fade);
  const leadArcW = lerp(2.5, 3.6, effFlash) * (0.55 + 0.45 * fade);
  const midArcW = lerp(1.6, 2.4, effFlash) * (0.52 + 0.48 * fade);
  const jetW = lerp(1.6, 2.4, effFlash) * (0.55 + 0.45 * fade);
  const innerOffset = halfAngle * 0.40;

  // Pass 0: Unified +2.0px 0x0d1015 dark backing strictly before rails, arcs, jets & shrapnel shards
  if (typeof g.fillTriangle === 'function') {
    let bs = false;
    bs = emitRadialRibbonFast(g, opts.x, opts.y, startAngle, nearR, curRange, 0, railW + 2.0, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
    bs = emitRadialRibbonFast(g, opts.x, opts.y, endAngle, nearR, curRange, railW + 2.0, 0, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
    const hbj = (jetW + 2.0) * 0.5;
    bs = emitRadialRibbonFast(g, opts.x, opts.y, opts.dirAngle, nearR, curRange * 0.94, hbj, hbj, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
    bs = emitRadialRibbonFast(g, opts.x, opts.y, opts.dirAngle - innerOffset, curRange * 0.18, curRange * 0.82, hbj, hbj, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
    emitRadialRibbonFast(g, opts.x, opts.y, opts.dirAngle + innerOffset, curRange * 0.18, curRange * 0.82, hbj, hbj, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, bs);
  } else {
    let backSegs = 0;
    backSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, backSegs, opts.x + Math.cos(startAngle) * nearR, opts.y + Math.sin(startAngle) * nearR, opts.x + Math.cos(startAngle) * curRange, opts.y + Math.sin(startAngle) * curRange, hasClip, loX, hiX, loY, hiY);
    backSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, backSegs, opts.x + Math.cos(endAngle) * nearR, opts.y + Math.sin(endAngle) * nearR, opts.x + Math.cos(endAngle) * curRange, opts.y + Math.sin(endAngle) * curRange, hasClip, loX, hiX, loY, hiY);
    backSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, backSegs, opts.x + Math.cos(opts.dirAngle) * nearR, opts.y + Math.sin(opts.dirAngle) * nearR, opts.x + Math.cos(opts.dirAngle) * (curRange * 0.94), opts.y + Math.sin(opts.dirAngle) * (curRange * 0.94), hasClip, loX, hiX, loY, hiY);
    backSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, backSegs, opts.x + Math.cos(opts.dirAngle - innerOffset) * (curRange * 0.18), opts.y + Math.sin(opts.dirAngle - innerOffset) * (curRange * 0.18), opts.x + Math.cos(opts.dirAngle - innerOffset) * (curRange * 0.82), opts.y + Math.sin(opts.dirAngle - innerOffset) * (curRange * 0.82), hasClip, loX, hiX, loY, hiY);
    backSegs = appendClippedSeg(BATCH2B_SEG_SCRATCH, backSegs, opts.x + Math.cos(opts.dirAngle + innerOffset) * (curRange * 0.18), opts.y + Math.sin(opts.dirAngle + innerOffset) * (curRange * 0.18), opts.x + Math.cos(opts.dirAngle + innerOffset) * (curRange * 0.82), opts.y + Math.sin(opts.dirAngle + innerOffset) * (curRange * 0.82), hasClip, loX, hiX, loY, hiY);
    strokeScratchSegs(g, BATCH2B_SEG_SCRATCH, backSegs, railW + 2.0, 0x0d1015, backAlpha, opts.bounds);
  }
  drawArcOutlineFast(g, opts.x, opts.y, curRange, startAngle, endAngle, 6, leadArcW + 2.0, 0x0d1015, backAlpha, opts.bounds, true);
  drawArcOutlineFast(g, opts.x, opts.y, midFrontR, startAngle + halfAngle * 0.08, endAngle - halfAngle * 0.08, 5, Math.min(midArcW + 2.0, Math.max(0.5, (curRange - midFrontR) * 2)), 0x0d1015, backAlpha, opts.bounds);

  const isWebGL = typeof g.fillTriangle === 'function';
  let backShardStyle = false;
  for (let i = 0; i < 4; i += 1) {
    const rDist = curRange * clamp(QUENCH_SHARD_SPEC[i * 3]! + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 17 + 3) * 0.05 : 0), 0.28, 0.90);
    const angOff = halfAngle * clamp(QUENCH_SHARD_SPEC[i * 3 + 1]! + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 29 + 7) * 0.10 : 0), -0.68, 0.68);
    const sx = opts.x + Math.cos(opts.dirAngle + angOff) * rDist;
    const sy = opts.y + Math.sin(opts.dirAngle + angOff) * rDist;
    const wallSinDist = rDist * Math.sin(Math.max(0.01, halfAngle - Math.abs(angOff)));
    const shardR = Math.min(3.2 * (0.50 + 0.50 * fade), Math.max(0.8, wallSinDist * 0.85), Math.max(0, curRange - rDist));
    if (shardR <= 0.5) continue;
    const backShardR = Math.min(shardR + 1.0, Math.max(shardR, wallSinDist * 0.96), Math.max(shardR, curRange - rDist));
    if (
      (!hasClip || isDiamondVisibleInRect(sx, sy, shardR, shardR, loX, hiX, loY, hiY)) &&
      (!isWebGL || isDiamondFastBatchEligible(sx, sy, backShardR, backShardR, hasClip, loX, hiX, loY, hiY))
    ) {
      if (!backShardStyle) { g.fillStyle(0x0d1015, backAlpha); backShardStyle = true; }
      if (hasClip) fillClippedDiamondRect(g, sx, sy, backShardR, backShardR, loX, hiX, loY, hiY);
      else fillDiamond(g, sx, sy, backShardR, backShardR);
    }
  }

  // Pass 1: Amber outer rails & lead shock arc + cyan inner shield-shatter arc, directional jets & diamond shards
  const amberAlpha = visFade * lerp(0.88, 0.98, effFlash);
  const cyanAlpha = visFade * lerp(0.86, 0.99, effFlash);
  if (typeof g.fillTriangle === 'function') {
    let rs = false;
    rs = emitRadialRibbonFast(g, opts.x, opts.y, startAngle, nearR, curRange, 0, railW, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, amberColor, amberAlpha, rs);
    emitRadialRibbonFast(g, opts.x, opts.y, endAngle, nearR, curRange, railW, 0, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, amberColor, amberAlpha, rs);
    const hj = jetW * 0.5;
    let js = false;
    js = emitRadialRibbonFast(g, opts.x, opts.y, opts.dirAngle, nearR, curRange * 0.94, hj, hj, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, cyanColor, cyanAlpha, js);
    js = emitRadialRibbonFast(g, opts.x, opts.y, opts.dirAngle - innerOffset, curRange * 0.18, curRange * 0.82, hj, hj, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, cyanColor, cyanAlpha, js);
    emitRadialRibbonFast(g, opts.x, opts.y, opts.dirAngle + innerOffset, curRange * 0.18, curRange * 0.82, hj, hj, startAngle, endAngle, hasClip, loX, hiX, loY, hiY, cyanColor, cyanAlpha, js);
  } else {
    let railSegs = 0;
    railSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, railSegs, opts.x + Math.cos(startAngle) * nearR, opts.y + Math.sin(startAngle) * nearR, opts.x + Math.cos(startAngle) * curRange, opts.y + Math.sin(startAngle) * curRange, hasClip, loX, hiX, loY, hiY);
    railSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, railSegs, opts.x + Math.cos(endAngle) * nearR, opts.y + Math.sin(endAngle) * nearR, opts.x + Math.cos(endAngle) * curRange, opts.y + Math.sin(endAngle) * curRange, hasClip, loX, hiX, loY, hiY);
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, railSegs, railW, amberColor, amberAlpha, opts.bounds);
    let jetSegs = 0;
    jetSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, jetSegs, opts.x + Math.cos(opts.dirAngle) * nearR, opts.y + Math.sin(opts.dirAngle) * nearR, opts.x + Math.cos(opts.dirAngle) * (curRange * 0.94), opts.y + Math.sin(opts.dirAngle) * (curRange * 0.94), hasClip, loX, hiX, loY, hiY);
    jetSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, jetSegs, opts.x + Math.cos(opts.dirAngle - innerOffset) * (curRange * 0.18), opts.y + Math.sin(opts.dirAngle - innerOffset) * (curRange * 0.18), opts.x + Math.cos(opts.dirAngle - innerOffset) * (curRange * 0.82), opts.y + Math.sin(opts.dirAngle - innerOffset) * (curRange * 0.82), hasClip, loX, hiX, loY, hiY);
    jetSegs = appendClippedSeg(BATCH2A_SEG_SCRATCH, jetSegs, opts.x + Math.cos(opts.dirAngle + innerOffset) * (curRange * 0.18), opts.y + Math.sin(opts.dirAngle + innerOffset) * (curRange * 0.18), opts.x + Math.cos(opts.dirAngle + innerOffset) * (curRange * 0.82), opts.y + Math.sin(opts.dirAngle + innerOffset) * (curRange * 0.82), hasClip, loX, hiX, loY, hiY);
    strokeScratchSegs(g, BATCH2A_SEG_SCRATCH, jetSegs, jetW, cyanColor, cyanAlpha, opts.bounds);
  }
  drawArcOutlineFast(g, opts.x, opts.y, curRange, startAngle, endAngle, 6, leadArcW, amberColor, amberAlpha, opts.bounds, true);
  drawArcOutlineFast(g, opts.x, opts.y, midFrontR, startAngle + halfAngle * 0.08, endAngle - halfAngle * 0.08, 5, midArcW, cyanColor, cyanAlpha, opts.bounds);

  let fgShardStyle = false;
  for (let i = 0; i < 4; i += 1) {
    const rDist = curRange * clamp(QUENCH_SHARD_SPEC[i * 3]! + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 17 + 3) * 0.05 : 0), 0.28, 0.90);
    const angOff = halfAngle * clamp(QUENCH_SHARD_SPEC[i * 3 + 1]! + (safeSeed !== 0 ? deterministicSignedUnit(safeSeed, i * 29 + 7) * 0.10 : 0), -0.68, 0.68);
    const sx = opts.x + Math.cos(opts.dirAngle + angOff) * rDist;
    const sy = opts.y + Math.sin(opts.dirAngle + angOff) * rDist;
    const wallSinDist = rDist * Math.sin(Math.max(0.01, halfAngle - Math.abs(angOff)));
    const shardR = Math.min(3.2 * (0.50 + 0.50 * fade), Math.max(0.8, wallSinDist * 0.85), Math.max(0, curRange - rDist));
    if (shardR <= 0.5) continue;
    fgShardStyle = fillClippedCenteredDiamond(
      g,
      sx,
      sy,
      shardR,
      hasClip,
      loX,
      hiX,
      loY,
      hiY,
      amberColor,
      cyanAlpha,
      fgShardStyle,
    );
  }
}

/** #47 跨发弧丝: taut high-voltage cyan/amber filament wire with subtle crackle nodes; static clean wire under reducedMotion, clipped to bounds. */
export function drawElectricFilament(
  g: ProceduralGraphicsLike,
  opts: ElectricFilamentOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x1) ||
    !isSafeCardCoord(opts.y1) ||
    !isSafeCardCoord(opts.x2) ||
    !isSafeCardCoord(opts.y2) ||
    !Number.isFinite(opts.remainingRatio)
  ) {
    return;
  }
  const rem = clamp01(opts.remainingRatio);
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (rem <= 0.001 || alphaScale <= 0.001) return;
  if (hasInvalidProvidedBounds(opts.bounds)) return;

  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const endAIn = !hasClip || (opts.x1 >= loX && opts.x1 <= hiX && opts.y1 >= loY && opts.y1 <= hiY);
  const endBIn = !hasClip || (opts.x2 >= loX && opts.x2 <= hiX && opts.y2 >= loY && opts.y2 <= hiY);

  let sx = opts.x1;
  let sy = opts.y1;
  let ex = opts.x2;
  let ey = opts.y2;
  if (hasClip) {
    if (!clipSegmentToRect(sx, sy, ex, ey, loX, hiX, loY, hiY)) return;
    sx = CLIP_SEG_SCRATCH[0]!;
    sy = CLIP_SEG_SCRATCH[1]!;
    ex = CLIP_SEG_SCRATCH[2]!;
    ey = CLIP_SEG_SCRATCH[3]!;
  }
  const dx = ex - sx;
  const dy = ey - sy;
  const dist = Math.hypot(dx, dy);
  if (dist <= 1e-3) return;

  const visFade = rem >= 0.2 ? 1 : 1 - (1 - rem * 5) * (1 - rem * 5);
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const rm = opts.reducedMotion === true;
  const timeSec = rm ? 0 : sanitizePhaseTimeSec(opts.timeSec);
  const pulse01 = rm ? 0 : 0.5 + 0.5 * Math.sin(timeSec * 1.65 * TWO_PI);
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));
  const safeSeed = opts.seed !== undefined && Number.isFinite(opts.seed) ? Math.trunc(opts.seed) : 47;

  // Monotonic cyan/amber high-voltage filament palette (Flash-OFF rawL < 0.55; CR >= 7.9:1 over Pass-0)
  const wireOffColor = 0x3ec8e8;
  const wireColor = lerpColorHex(wireOffColor, 0xa2f6ff, flashPulse);
  const amberColor = lerpColorHex(0xe89c38, 0xffe48a, flashPulse);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.044, 0.050, effFlash) * clamp01(alphaScale / 0.24);
    drawSegmentQuadFast(g, sx, sy, ex, ey, lerp(1.6, 2.2, effFlash), wireOffColor, throttledAlpha, opts.bounds);
    return;
  }

  const nx = -dy / dist;
  const ny = dx / dist;
  const segCount = clamp(Math.round(dist / 24), 3, 8);
  const crackleAmp = Math.min(5.2, Math.max(2.0, dist * 0.045));
  const phaseSign = rm || effFlash <= 0 ? 1 : ((Math.floor(timeSec * 2.5) & 1) === 0 ? 1 : -1);

  SHACKLE_SCRATCH_XY[0] = sx;
  SHACKLE_SCRATCH_XY[1] = sy;
  for (let i = 1; i < segCount; i += 1) {
    const u = i / segCount;
    const env = Math.sin(u * Math.PI);
    const det = deterministicSignedUnit(safeSeed, i * 19 + 5);
    const alt = ((i & 1) === 0 ? 1 : -1) * phaseSign;
    let vx = sx + dx * u + nx * (alt * 0.65 + det * 0.35) * crackleAmp * env;
    let vy = sy + dy * u + ny * (alt * 0.65 + det * 0.35) * crackleAmp * env;
    if (hasClip) {
      vx = clamp(vx, loX, hiX);
      vy = clamp(vy, loY, hiY);
    }
    SHACKLE_SCRATCH_XY[i * 2] = vx;
    SHACKLE_SCRATCH_XY[i * 2 + 1] = vy;
  }
  SHACKLE_SCRATCH_XY[segCount * 2] = ex;
  SHACKLE_SCRATCH_XY[segCount * 2 + 1] = ey;

  const wireW = lerp(1.9, 2.7, effFlash);
  const crackleW = lerp(1.3, 1.9, effFlash);
  const backAlpha = visFade * lerp(0.75, 0.80, effFlash);
  const anchorR = 4.2;
  const nodeR = 2.6;
  const m1x = lerp(sx, ex, 0.33);
  const m1y = lerp(sy, ey, 0.33);
  const m2x = lerp(sx, ex, 0.67);
  const m2y = lerp(sy, ey, 0.67);

  // Pass 0: Unified +2.0px wire/crackle & +1.0px anchor/node 0x0d1015 dark backing strictly before Pass 1
  drawSegmentQuadFast(g, sx, sy, ex, ey, wireW + 2.0, 0x0d1015, backAlpha, opts.bounds);
  drawPolylineFast(g, SHACKLE_SCRATCH_XY, segCount + 1, crackleW + 1.8, 0x0d1015, backAlpha, opts.bounds);
  let backDiamStyle = false;
  if (endAIn) backDiamStyle = fillClippedCenteredDiamond(g, sx, sy, anchorR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backDiamStyle);
  if (endBIn) backDiamStyle = fillClippedCenteredDiamond(g, ex, ey, anchorR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backDiamStyle);
  backDiamStyle = fillClippedCenteredDiamond(g, m1x, m1y, nodeR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backDiamStyle);
  fillClippedCenteredDiamond(g, m2x, m2y, nodeR + 1.0, hasClip, loX, hiX, loY, hiY, 0x0d1015, backAlpha, backDiamStyle);

  // Pass 1: Taut cyan filament wire, amber crackle arc, endpoint anchors & mid-span crackle nodes
  const wireAlpha = visFade * lerp(0.86, 0.98, effFlash);
  const crackleAlpha = visFade * lerp(0.84, 0.96, effFlash);
  drawSegmentQuadFast(g, sx, sy, ex, ey, wireW, wireColor, wireAlpha, opts.bounds);
  drawPolylineFast(g, SHACKLE_SCRATCH_XY, segCount + 1, crackleW, amberColor, crackleAlpha, opts.bounds);

  let amberDiamStyle = false;
  if (endAIn) amberDiamStyle = fillClippedCenteredDiamond(g, sx, sy, anchorR, hasClip, loX, hiX, loY, hiY, amberColor, wireAlpha, amberDiamStyle);
  if (endBIn) fillClippedCenteredDiamond(g, ex, ey, anchorR, hasClip, loX, hiX, loY, hiY, amberColor, wireAlpha, amberDiamStyle);

  let cyanDiamStyle = false;
  cyanDiamStyle = fillClippedCenteredDiamond(g, m1x, m1y, nodeR, hasClip, loX, hiX, loY, hiY, wireColor, crackleAlpha, cyanDiamStyle);
  fillClippedCenteredDiamond(g, m2x, m2y, nodeR, hasClip, loX, hiX, loY, hiY, wireColor, crackleAlpha, cyanDiamStyle);
}

/** #47 跨发弧丝: transient snap-in burst pulse on filament_spawn event, clipped to bounds. */
export function drawFilamentSpawnPulse(
  g: ProceduralGraphicsLike,
  opts: FilamentSpawnPulseOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x1) ||
    !isSafeCardCoord(opts.y1) ||
    !isSafeCardCoord(opts.x2) ||
    !isSafeCardCoord(opts.y2) ||
    !Number.isFinite(opts.progress)
  ) {
    return;
  }
  const t = clamp01(opts.progress);
  const fade = 1 - t;
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (fade <= 0.001 || alphaScale <= 0.001) return;
  if (hasInvalidProvidedBounds(opts.bounds)) return;

  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const endAIn = !hasClip || (opts.x1 >= loX && opts.x1 <= hiX && opts.y1 >= loY && opts.y1 <= hiY);
  const endBIn = !hasClip || (opts.x2 >= loX && opts.x2 <= hiX && opts.y2 >= loY && opts.y2 <= hiY);
  let sx = opts.x1;
  let sy = opts.y1;
  let ex = opts.x2;
  let ey = opts.y2;
  if (hasClip) {
    if (!clipSegmentToRect(sx, sy, ex, ey, loX, hiX, loY, hiY)) return;
    sx = CLIP_SEG_SCRATCH[0]!;
    sy = CLIP_SEG_SCRATCH[1]!;
    ex = CLIP_SEG_SCRATCH[2]!;
    ey = CLIP_SEG_SCRATCH[3]!;
  }

  const visFade = 1 - t * t;
  const easeOut = 1 - fade * fade;
  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const nodeR = 6 + 12 * easeOut;

  const cyanOff = 0x3ec8e8;
  const cyanColor = lerpColorHex(cyanOff, 0xa8f8ff, effFlash);
  const amberColor = lerpColorHex(0xe89c38, 0xffe68e, effFlash);

  if (alphaScale < 0.99) {
    const throttledAlpha = visFade * lerp(0.044, 0.050, effFlash) * clamp01(alphaScale / 0.24);
    const throtW = lerp(1.6, 2.2, effFlash) * (0.55 + 0.45 * fade);
    drawSegmentQuadFast(g, sx, sy, ex, ey, throtW, cyanOff, throttledAlpha, opts.bounds);
    if (endAIn) drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, sx, sy, nodeR, throtW, cyanOff, throttledAlpha, opts.bounds);
    if (endBIn) drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, ex, ey, nodeR, throtW, cyanOff, throttledAlpha, opts.bounds);
    return;
  }

  const backAlpha = visFade * lerp(0.75, 0.78, effFlash);
  const ringW = lerp(1.8, 2.6, effFlash) * (0.55 + 0.45 * fade);
  const beamW = lerp(2.2, 3.2, effFlash) * (0.55 + 0.45 * fade);

  // Pass 0: Dark backing
  drawSegmentQuadFast(g, sx, sy, ex, ey, beamW + 2.0, 0x0d1015, backAlpha, opts.bounds);
  if (endAIn) drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, sx, sy, nodeR, ringW + 2.0, 0x0d1015, backAlpha, opts.bounds);
  if (endBIn) drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, ex, ey, nodeR, ringW + 2.0, 0x0d1015, backAlpha, opts.bounds);

  // Pass 1: Cyan snap-in beam + amber/cyan endpoint burst diamonds (only for unclipped true anchors)
  drawSegmentQuadFast(g, sx, sy, ex, ey, beamW, cyanColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds);
  if (endAIn) drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, sx, sy, nodeR, ringW, amberColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds);
  if (endBIn) drawRingOutlineFromTableFast(g, DIAMOND_UNIT_4, ex, ey, nodeR, ringW, amberColor, visFade * lerp(0.86, 0.98, effFlash), opts.bounds);
}

/** #51 熔壳铸盾炉: subtle industrial slag-plate barrier sheen & +12% cooling vents around turret/defense line when ventBarrierHp > 0, clipped to bounds. */
export function drawSlagPlateBarrierCue(
  g: ProceduralGraphicsLike,
  opts: SlagPlateBarrierCueOptions,
): void {
  if (
    !isCallableGraphics(g) ||
    !isPlainOptionsObject(opts) ||
    !isSafeCardCoord(opts.x) ||
    !isSafeCardCoord(opts.y) ||
    !isSafeCardRadius(opts.radiusPx) ||
    !Number.isFinite(opts.barrierRatio)
  ) {
    return;
  }
  const barrierRatio = clamp01(opts.barrierRatio);
  const alphaScale = resolveAlphaScale(opts.alphaScale);
  if (barrierRatio <= 0.001 || alphaScale <= 0.001) return;
  if (hasInvalidProvidedBounds(opts.bounds)) return;

  const hasClip = loadClipScratch(opts.bounds);
  const loX = CARD_CLIP_SCRATCH.minX, hiX = CARD_CLIP_SCRATCH.maxX, loY = CARD_CLIP_SCRATCH.minY, hiY = CARD_CLIP_SCRATCH.maxY;
  const r = opts.radiusPx;
  if (hasClip && (opts.x + r * 1.6 < loX || opts.x - r * 1.6 > hiX || opts.y + r * 1.6 < loY || opts.y - r * 1.6 > hiY)) {
    return;
  }

  const effFlash = resolveEffectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const rm = opts.reducedMotion === true;
  const timeSec = rm ? 0 : sanitizePhaseTimeSec(opts.timeSec);
  const pulse01 = rm ? 0 : 0.5 + 0.5 * Math.sin(timeSec * 1.25 * TWO_PI);
  const flashPulse = clamp01(effFlash * (0.85 + 0.15 * pulse01));

  // Monotonic forged slag-bronze + active cooling cyan palette (Flash-OFF rawL < 0.55; CR >= 7.1:1 over Pass-0)
  const plateOffColor = 0xd88e3e;
  const plateColor = lerpColorHex(plateOffColor, 0xffd078, effFlash);
  const coolColor = lerpColorHex(0x4cc4c8, 0xa2fafc, flashPulse);

  if (alphaScale < 0.99) {
    const throttledAlpha = lerp(0.044, 0.050, effFlash) * clamp01(alphaScale / 0.24);
    drawRingOutlineFromTableFast(g, UNIT_CIRCLE_8, opts.x, opts.y, r, lerp(1.6, 2.2, effFlash), plateOffColor, throttledAlpha, opts.bounds, true);
    return;
  }

  // 4 chamfered industrial slag-plate brackets around turret chassis
  let plateSegs = 0;
  for (let i = 0; i < 4; i += 1) {
    const baseA = (i * Math.PI) / 2 + Math.PI / 4;
    const a0 = baseA - 0.34;
    const a1 = baseA + 0.34;
    plateSegs = appendClippedSeg(
      BATCH4A_RAIL_SCRATCH,
      plateSegs,
      opts.x + Math.cos(a0) * r,
      opts.y + Math.sin(a0) * r,
      opts.x + Math.cos(a1) * r,
      opts.y + Math.sin(a1) * r,
      hasClip, loX, hiX, loY, hiY,
    );
  }
  const hasDefLine =
    opts.defenseLineY !== undefined &&
    isSafeCardCoord(opts.defenseLineY) &&
    (!hasClip || (opts.defenseLineY >= loY + 2 && opts.defenseLineY <= hiY - 2));
  if (hasDefLine) {
    const defY = opts.defenseLineY!;
    const wingIn = r * 0.92;
    const wingOut = r * 1.48;
    plateSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, plateSegs, opts.x - wingOut, defY, opts.x - wingIn, defY, hasClip, loX, hiX, loY, hiY);
    plateSegs = appendClippedSeg(BATCH4A_RAIL_SCRATCH, plateSegs, opts.x + wingIn, defY, opts.x + wingOut, defY, hasClip, loX, hiX, loY, hiY);
  }

  // Twin flanking +12% shielded-cooling vent chevrons
  let coolSegs = 0;
  const ventXOff = r * 1.12;
  const ventH = 5.5;
  const ventTipOff = 4.5 + (rm ? 0 : 1.5 * pulse01 * effFlash);
  coolSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, coolSegs, opts.x - ventXOff, opts.y - ventH, opts.x - ventXOff - ventTipOff, opts.y, hasClip, loX, hiX, loY, hiY);
  coolSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, coolSegs, opts.x - ventXOff, opts.y + ventH, opts.x - ventXOff - ventTipOff, opts.y, hasClip, loX, hiX, loY, hiY);
  coolSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, coolSegs, opts.x + ventXOff, opts.y - ventH, opts.x + ventXOff + ventTipOff, opts.y, hasClip, loX, hiX, loY, hiY);
  coolSegs = appendClippedSeg(BATCH4A_SEG_SCRATCH, coolSegs, opts.x + ventXOff, opts.y + ventH, opts.x + ventXOff + ventTipOff, opts.y, hasClip, loX, hiX, loY, hiY);

  // Pass 0: Unified +2.0px 0x0d1015 dark backing strictly before foreground slag plates & cooling vents
  const backAlpha = lerp(0.75, 0.80, effFlash);
  const plateW = lerp(2.0, 2.8, effFlash);
  const coolW = lerp(1.6, 2.3, effFlash);
  let backStyle = strokeScratchSegs(g, BATCH4A_RAIL_SCRATCH, plateSegs, plateW + 2.0, 0x0d1015, backAlpha, opts.bounds, false);
  strokeScratchSegs(g, BATCH4A_SEG_SCRATCH, coolSegs, coolW + 2.0, 0x0d1015, backAlpha, opts.bounds, backStyle);

  // Pass 1: Forged slag-plate armor brackets + cool cyan +12% cooling vents
  const fgAlpha = clamp01(lerp(0.76 + 0.14 * barrierRatio, 0.90 + 0.08 * barrierRatio, effFlash));
  strokeScratchSegs(g, BATCH4A_RAIL_SCRATCH, plateSegs, plateW, plateColor, fgAlpha, opts.bounds);
  strokeScratchSegs(g, BATCH4A_SEG_SCRATCH, coolSegs, coolW, coolColor, fgAlpha, opts.bounds);
}

