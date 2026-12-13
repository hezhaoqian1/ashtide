/**
 * Procedural visuals & shield-shatter FX for expansion Ashlings (6 -> 12 roster).
 * Pure framework-light TypeScript: zero Phaser/DOM imports, zero strokePath on WebGL,
 * zero per-frame allocations, WCAG 1.4.11 (>= 3.0:1 vs #25282f), WCAG 2.1 SC 2.3.1 (< 2.0 Hz).
 */

import {
  ASHLING_ELITE_AFFIX_BY_ID,
  type AshlingEliteAffixId,
} from '../data/ashlingsExpansion.ts';
import { clamp, clamp01, sanitizeDtMs } from './config';
import {
  tryFillConvexPolyFanFastBatch,
  tryFillQuadFastBatch,
  tryFillStarPolyFastBatch,
} from './fastGraphicsBatch';
import {
  VOLATILE_CORE_PULSE_HZ,
  createVolatileCoreToneScratch,
  fillVolatileCoreVisualTone,
  type VolatileCoreTone,
} from './hordeSpecialFx';
import {
  fillClippedTriangle,
  type GraphicsLike,
  type TurretClipBounds,
} from './turretVisuals';

export interface AshlingVisualGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle(lineWidth: number, color: number, alpha?: number): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
  fillTriangle?(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  closePath?(): unknown;
  fillPath?(): unknown;
  strokePath(): unknown;
}

export interface AshlingVisualSnapshot {
  readonly kind: string;
  readonly shield: number;
  readonly maxShield: number;
  readonly hp?: number;
  readonly maxHp?: number;
  readonly enraged?: boolean;
  readonly y?: number;
  readonly vy?: number;
  readonly stopRange?: number;
  readonly stunTicksLeft?: number;
  readonly rangedCooldownTicks?: number;
}

export const ASHLING_VISUALS_ASPHALT_HEX = 0x25282f;
export const SLAG_AEGIS_CORE_PULSE_HZ = 1.5;
export const SLAG_AEGIS_SHIELD_CRACK_RATIO = 0.3;
export const SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ = 1.8;
export const SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX = 0xd99226;
export const SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX = 0xfde68a;
export const SCORCH_HEXER_IDLE_PULSE_HZ = 1.4;
export const SCORCH_HEXER_STEADY_HEX = 0xd99226;
export const SCORCH_HEXER_FLASH_OUTER_HEX = 0xfba83c;
export const SCORCH_HEXER_FLASH_CORE_HEX = 0xfef08a;
export const SCORCH_HEXER_SIGHTLINE_BACKING_HEX = 0x0d1015;
export const SCORCH_HEXER_SIGHTLINE_STEADY_HEX = 0xe66e4c;
export const SCORCH_HEXER_SIGHTLINE_FLASH_HEX = 0xff7a59;
export const SCORCH_HEXER_SIGHTLINE_LOCK_FLASH_HEX = 0xffb4a2;
export const SCORCH_HEXER_SIGHTLINE_PULSE_HZ = 1.8;
export const SCORCH_HEXER_SIGHTLINE_LOCK_THRESHOLD = 0.65;
export const SCORCH_HEXER_SIGHTLINE_BACKING_PAD_PX = 1.25;
export const SCORCH_HEXER_SIGHTLINE_MIN_LEN_PX = 4;
export const SCORCH_HEXER_SIGHTLINE_DASH_COUNT = 5;
export const SCORCH_HEXER_SIGHTLINE_DASH_DUTY = 0.66;
export const SCORCH_HEXER_APPROACH_WINDOW_PX = 195;
export const SCORCH_HEXER_APPROACH_MIN_RATIO = 0.05;
export const SCORCH_HEXER_APPROACH_STOP_TOLERANCE_PX = 1;
export const SCORCH_HEXER_APPROACH_PULSE_HZ = 1.6;
export const SCORCH_HEXER_CHARGE_WINDOW_TICKS = 39;
export type ScorchHexerSightlinePassMode = 'both' | 'backing' | 'core';
export type AshWarderBulwarkPassMode = 'both' | 'backing' | 'core';
export type AshlingFxPoolPassMode = 'both' | 'backing' | 'core';

export const ASH_WARDER_AURA_PULSE_HZ = 1.35;
export const ASH_WARDER_AURA_MAX_FILL_ALPHA = 0.14;
export const ASH_WARDER_STEADY_TEAL_HEX = 0x38a89d;
export const ASH_WARDER_FLASH_TEAL_HEX = 0x2dd4bf;
export const ASH_WARDER_FLASH_MACRO_STEPS = 20;
const ASH_WARDER_LOW_ALPHA_FLASH_MACRO_STEPS = 4;
export const ASH_WARDER_STEADY_CREST_HEX = 0x74cfc4;
export const ASH_WARDER_FLASH_CREST_HEX = 0xccfbf1;
export const ASH_WARDER_CRIT_HP_RATIO = 0.4;
export const ASH_WARDER_CRIT_PULSE_HZ = 1.85;
export const ASH_WARDER_CRIT_BACK_HEX = 0x101c24;
export const ASH_WARDER_CRIT_VOID_HEX = 0x0d151d;
export const ASH_WARDER_CRIT_STEADY_HEX = 0x38c9bc;
export const ASH_WARDER_CRIT_FLASH_HEX = 0x99f6e4;
export const MAX_AURA_COLLAPSE_BURSTS = 6;
export const AURA_COLLAPSE_LIFE_MS = 280;
/**
 * WCAG 2.1 SC 2.3.1 anti-strobe refractory spacing (`>= 340ms` => `<= 2.94 Hz < 3.0 Hz`) between
 * full-bright `#9 ash-warder` aura-collapse rings during dense T12–T20 multi-kill cascades.
 */
export const ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS = 340;
export const AURA_COLLAPSE_THROTTLED_RING_STEADY_HEX = 0x2ea89a;
export const AURA_COLLAPSE_THROTTLED_RING_FLASH_HEX = 0x5eead4;
export const AURA_COLLAPSE_THROTTLED_SHARD_STEADY_HEX = 0x46bfb1;
export const AURA_COLLAPSE_THROTTLED_SHARD_FLASH_HEX = 0x6ee7d8;

export const FLARE_SKITTER_CORE_PULSE_HZ = VOLATILE_CORE_PULSE_HZ;
export const FLARE_SKITTER_STEADY_HEX = 0xd99226;
export const FLARE_SKITTER_FLASH_OUTER_HEX = 0xfba83c;
export const FLARE_SKITTER_STEADY_EYE_HEX = 0xd99226;
export const FLARE_SKITTER_FLASH_EYE_HEX = 0xfdba74;
export const FLARE_SKITTER_POUNCE_PULSE_HZ = FLARE_SKITTER_CORE_PULSE_HZ;
export const FLARE_SKITTER_POUNCE_STEADY_HEX = FLARE_SKITTER_STEADY_HEX;
export const FLARE_SKITTER_POUNCE_FLASH_HEX = FLARE_SKITTER_FLASH_OUTER_HEX;
export const FLARE_SKITTER_POUNCE_BACKING_HEX = 0x0d1015;
export const FLARE_SKITTER_POUNCE_BACKING_ALPHA = 0.84;
export const FLARE_SKITTER_APPROACH_MIN_Y = 360;
export const FLARE_SKITTER_APPROACH_MAX_Y = 600;
export const FLARE_SKITTER_APPROACH_BASE_RATIO = 0.15;
export const FLARE_SKITTER_APPROACH_PULSE_HZ = 1.6;
export const FLARE_SKITTER_APPROACH_BACKING_HEX = 0x181014;
export const FLARE_SKITTER_APPROACH_STEADY_LOW_HEX = FLARE_SKITTER_STEADY_HEX;
export const FLARE_SKITTER_APPROACH_STEADY_HIGH_HEX = 0xeaa62e;
export const FLARE_SKITTER_APPROACH_FLASH_LOW_HEX = FLARE_SKITTER_FLASH_OUTER_HEX;
export const FLARE_SKITTER_APPROACH_FLASH_HIGH_HEX = 0xfde047;
const FLARE_SKITTER_APPROACH_BACKING_PAD_PX = 1.15;
const FLARE_SKITTER_APPROACH_MAX_PULSE_SCALE = 1.12;
const FLARE_SKITTER_APPROACH_MIN_ADVANCE_DY = 1e-6;

export const CINDER_BROOD_PULSE_HZ = 1.6;
export const CINDER_BROOD_HULL_FILL_HEX = 0x36243d;
export const CINDER_BROOD_SPINE_HEX = 0x1b1222;
export const CINDER_BROOD_RIM_STEADY_HEX = 0xcf7ce6;
export const CINDER_BROOD_RIM_FLASH_HEX = 0xf0abfc;
export const CINDER_BROOD_SHIELD_BACK_HEX = 0x1e1629;
export const CINDER_BROOD_SHIELD_STEADY_HEX = 0xd482ec;
export const CINDER_BROOD_SHIELD_FLASH_HEX = 0xf5c2ff;
export const CINDER_BROOD_POD_STEADY_HEX = 0xd99226;
export const CINDER_BROOD_POD_SHIELDED_FLASH_HEX = 0xfbbf24;
export const CINDER_BROOD_POD_BROKEN_STEADY_HEX = 0xe5a432;
export const CINDER_BROOD_POD_BROKEN_FLASH_HEX = 0xfde047;
export const CINDER_BROOD_POD_CORE_STEADY_HEX = 0xead87a;
export const CINDER_BROOD_POD_CORE_FLASH_HEX = 0xfef9c3;
export const CINDER_BROOD_EYE_STEADY_HEX = 0xd99226;
export const CINDER_BROOD_EYE_FLASH_HEX = 0xfde047;
export const CINDER_BROOD_PRESPLIT_HP_RATIO = 0.35;
export const CINDER_BROOD_PRESPLIT_PULSE_HZ = 1.7;
export const CINDER_BROOD_PRESPLIT_BACKING_HEX = 0x181014;
export const CINDER_BROOD_PRESPLIT_STEADY_HEX = 0xe58a35;
export const CINDER_BROOD_PRESPLIT_FLASH_HEX = 0xfdba74;
const CINDER_BROOD_PRESPLIT_BACKING_PAD_PX = 1.15;
const CINDER_BROOD_PRESPLIT_MAX_PULSE_SCALE = 1.08;
// Exact analytical unit-pad outward miter offsets for right-side pre-split sac rupture cusp
// (Commit 35CA-R2 compact angled shell-hugging cusp: V0=(+0.20,+0.08), V1=(-0.07,-0.13), V2=(-0.14,+0.14)
// in units of r*pulseScale; left mirrors X)
const CINDER_BROOD_PRESPLIT_MITER = (() => {
  const l10 = Math.hypot(0.27, 0.21);
  const n10x = 0.21 / l10;
  const n10y = -0.27 / l10;
  const l02 = Math.hypot(0.34, 0.06);
  const n02x = 0.06 / l02;
  const n02y = 0.34 / l02;
  const l21 = Math.hypot(0.07, 0.27);
  const n21x = -0.27 / l21;
  const n21y = -0.07 / l21;
  const d0 = 1 + n10x * n02x + n10y * n02y;
  const d1 = 1 + n21x * n10x + n21y * n10y;
  const d2 = 1 + n02x * n21x + n02y * n21y;
  return new Float64Array([
    (n10x + n02x) / d0,
    (n10y + n02y) / d0,
    (n21x + n10x) / d1,
    (n21y + n10y) / d1,
    (n02x + n21x) / d2,
    (n02y + n21y) / d2,
  ]);
})();

export const KILN_RAM_ENRAGE_PULSE_HZ = 1.8;
export const KILN_RAM_PRE_ENRAGE_UPPER_RATIO = 0.65;
export const KILN_RAM_PRE_ENRAGE_LOWER_RATIO = 0.5;
export const KILN_RAM_PRE_ENRAGE_PULSE_HZ = 1.5;
export const KILN_RAM_HULL_CALM_HEX = 0x261d1b;
export const KILN_RAM_HULL_ENRAGED_HEX = 0x381c18;
export const KILN_RAM_PROW_BACK_HEX = 0x181312;
export const KILN_RAM_RIM_CALM_STEADY_HEX = 0xd99226;
export const KILN_RAM_RIM_CALM_FLASH_HEX = 0xfb923c;
export const KILN_RAM_RIM_ENRAGED_STEADY_HEX = 0xe5a432;
export const KILN_RAM_RIM_ENRAGED_FLASH_HEX = 0xfba83c;
export const KILN_RAM_PROW_BEVEL_CALM_STEADY_HEX = 0x94a3b8;
export const KILN_RAM_PROW_BEVEL_CALM_FLASH_HEX = 0xcbd5e1;
export const KILN_RAM_PROW_BEVEL_ENRAGED_STEADY_HEX = 0xe5a432;
export const KILN_RAM_PROW_BEVEL_ENRAGED_FLASH_HEX = 0xfde68a;
export const KILN_RAM_GRATE_CALM_STEADY_HEX = 0xd99226;
export const KILN_RAM_GRATE_CALM_FLASH_HEX = 0xfba83c;
export const KILN_RAM_GRATE_ENRAGED_OUTER_STEADY_HEX = 0xe5a432;
export const KILN_RAM_GRATE_ENRAGED_OUTER_FLASH_HEX = 0xfba83c;
export const KILN_RAM_GRATE_ENRAGED_CORE_STEADY_HEX = 0xead87a;
export const KILN_RAM_GRATE_ENRAGED_CORE_FLASH_HEX = 0xfde68a;
export const KILN_RAM_VENT_CALM_STEADY_HEX = 0xd99226;
export const KILN_RAM_VENT_CALM_FLASH_HEX = 0xfba83c;
export const KILN_RAM_VENT_ENRAGED_STEADY_HEX = 0xe5a432;
export const KILN_RAM_VENT_ENRAGED_FLASH_HEX = 0xfde68a;
export const KILN_RAM_EYE_CALM_STEADY_HEX = 0xd99226;
export const KILN_RAM_EYE_CALM_FLASH_HEX = 0xfb923c;
export const KILN_RAM_EYE_ENRAGED_STEADY_HEX = 0xe5a432;
export const KILN_RAM_EYE_ENRAGED_FLASH_HEX = 0xfde047;

/**
 * 8-vert strictly convex CW blunt square-nosed anvil / battering-ram hull for `#12 kiln-ram`
 * in radius-normalized coordinates (`width = 2.36r`, `height = 2.02r`, flat front ram face = `1.56r`
 * at `maxY = +1.14r`, tapered rear furnace block at `minY = -0.88r > -1.00r` so hull stroke clears
 * both the `-1.05r` enraged wake zone and C2-2 Bulwark crown arc).
 */
export const KILN_RAM_HULL_UNIT_8 = new Float32Array([
  -0.76, -0.88,
  0.76, -0.88,
  1.12, -0.44,
  1.18, 0.54,
  0.78, 1.14,
  -0.78, 1.14,
  -1.18, 0.54,
  -1.12, -0.44,
]);

export const MAX_SHIELD_SHATTER_BURSTS = 8;
export const SHIELD_SHATTER_SHARD_COUNT = 4;
export const SHIELD_SHATTER_LIFE_MS = 300;
export const SHIELD_SHATTER_RING_LIFE_MS = 240;
/**
 * Minimum spacing (ms) between full-bright shield-shatter bursts (`1000 / 340 = 2.94 Hz < 3 Hz`
 * WCAG 2.3.1 safety ceiling, aligned with `AshlingAuraCollapsePool` & `HordeSpecialFxController`).
 */
export const ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS = 340;
export const SHIELD_SHATTER_THROTTLED_AEGIS_STEADY_HEX = 0x5ea3cc;
export const SHIELD_SHATTER_THROTTLED_AEGIS_FLASH_HEX = 0x67e8f9;
export const SHIELD_SHATTER_THROTTLED_BROOD_STEADY_HEX = 0xa892cc;
export const SHIELD_SHATTER_THROTTLED_BROOD_FLASH_HEX = 0xc4b5fd;

export const SHIELD_SHATTER_FLASH_EDGE_COLOR = 0x67e8f9;
export const SHIELD_SHATTER_STEADY_EDGE_COLOR = 0x5ea3cc;
export const SHIELD_SHATTER_DARK_STEEL_COLOR = 0x1e293b;
export const SHIELD_SHATTER_MID_STEEL_COLOR = 0x475569;
export const SHIELD_SHATTER_WARDER_DARK_PLATE_HEX = 0x122229;
export const SHIELD_SHATTER_WARDER_MID_PLATE_HEX = 0x24424d;
export const SLAG_AEGIS_NON_FLASH_CUE_HEX = 0xd9b36c;

export const SCORCH_WAKE_NEAR_ZONE_PULSE_HZ = 1.5;
export const SCORCH_WAKE_NEAR_ZONE_STEADY_HEX = 0xff623e;
export const SCORCH_WAKE_NEAR_ZONE_FLASH_HEX = 0xff734e;
export const SCORCH_WAKE_NEAR_ZONE_CORE_STEADY_HEX = 0xd99226;
export const SCORCH_WAKE_NEAR_ZONE_CORE_FLASH_HEX = 0xfef08a;

const SLAG_AEGIS_CORE_STEADY_OUTER = 0xd99226;
const SLAG_AEGIS_CORE_FLASH_OUTER = 0xfde68a;
const SLAG_AEGIS_CORE_STEADY_INNER = 0xeab34c;
const SLAG_AEGIS_CORE_FLASH_INNER = 0xfffbeb;

const TWO_PI = Math.PI * 2;

function buildUnitCircleTable(segments: number): Float32Array {
  const table = new Float32Array(segments * 2);
  const step = TWO_PI / segments;
  for (let i = 0; i < segments; i += 1) {
    const a = i * step;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  return table;
}

function buildOpenArcUnitTable(startRad: number, endRad: number, segments: number): Float32Array {
  const table = new Float32Array((segments + 1) * 2);
  const span = endRad - startRad;
  for (let i = 0; i <= segments; i += 1) {
    const a = startRad + (span * i) / segments;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  return table;
}

/**
 * Computes unit-length (miter-scaled at corners) outward normals pointing toward the advancing
 * front (+y) for a left-to-right polyline in radius-normalized coordinates.
 */
function buildPolylineOutwardMiterNormals(pos: Float32Array): Float32Array {
  const pts = pos.length >> 1;
  const norms = new Float32Array(pts * 2);
  if (pts < 2) {
    return norms;
  }
  const segCount = pts - 1;
  const segNx = new Float64Array(segCount);
  const segNy = new Float64Array(segCount);
  for (let s = 0; s < segCount; s += 1) {
    const dx = pos[(s + 1) * 2]! - pos[s * 2]!;
    const dy = pos[(s + 1) * 2 + 1]! - pos[s * 2 + 1]!;
    const len = Math.hypot(dx, dy);
    if (len > 1e-9) {
      segNx[s] = -dy / len;
      segNy[s] = dx / len;
    } else {
      segNx[s] = 0;
      segNy[s] = 1;
    }
  }

  norms[0] = segNx[0]!;
  norms[1] = segNy[0]!;
  norms[(pts - 1) * 2] = segNx[segCount - 1]!;
  norms[(pts - 1) * 2 + 1] = segNy[segCount - 1]!;

  for (let i = 1; i < pts - 1; i += 1) {
    const nxA = segNx[i - 1]!;
    const nyA = segNy[i - 1]!;
    const nxB = segNx[i]!;
    const nyB = segNy[i]!;
    const bx = nxA + nxB;
    const by = nyA + nyB;
    const bLen = Math.hypot(bx, by);
    if (bLen > 1e-9) {
      const ux = bx / bLen;
      const uy = by / bLen;
      const dot = Math.max(0.5, ux * nxA + uy * nyA);
      const scale = Math.min(1.4, 1 / dot);
      norms[i * 2] = ux * scale;
      norms[i * 2 + 1] = uy * scale;
    } else {
      norms[i * 2] = nxA;
      norms[i * 2 + 1] = nyA;
    }
  }
  return norms;
}

// Broad flat-chamfered 6-segment siege-barricade prow wall (7 precomputed verts, span = 2.72r):
// angled left wing -> wide flat front ram face -> angled right wing; all 12 tris sit below cy + 0.5r.
const BARRICADE_PROW_POS_7 = new Float32Array([
  -1.36, 0.58,
  -1.12, 0.88,
  -0.74, 1.12,
  0.0, 1.12,
  0.74, 1.12,
  1.12, 0.88,
  1.36, 0.58,
]);
const BARRICADE_PROW_NORM_7 = buildPolylineOutwardMiterNormals(BARRICADE_PROW_POS_7);
// 4-segment front metallic-violet carapace shield prow for #11 cinder-brood (5 precomputed verts, span = 2.16r)
const CINDER_BROOD_PROW_POS_5 = new Float32Array([
  -1.08, 0.44,
  -0.66, 0.92,
  0.0, 1.04,
  0.66, 0.92,
  1.08, 0.44,
]);
const CINDER_BROOD_PROW_NORM_5 = buildPolylineOutwardMiterNormals(CINDER_BROOD_PROW_POS_5);
// 3-segment heavy flat-faced battering-ram prow plate for #12 kiln-ram (4 precomputed verts, span = 2.16r)
const KILN_RAM_PROW_POS_4 = new Float32Array([
  -1.08, 0.62,
  -0.76, 1.06,
  0.76, 1.06,
  1.08, 0.62,
]);
const KILN_RAM_PROW_NORM_4 = buildPolylineOutwardMiterNormals(KILN_RAM_PROW_POS_4);
const SHATTER_RING_UNIT_16 = buildUnitCircleTable(16);
const BULWARK_CIRCLE_UNIT_24 = buildUnitCircleTable(24);
const CORE_DISK_UNIT_8 = buildUnitCircleTable(8);
const HEX_UNIT_6 = buildUnitCircleTable(6);
// Aligned lower-prow outer warning arc tables for #10 flare-skitter near-detonation (y >= 600):
// backing shares every interior vertex angle of foreground [+9°, +171°] (8 segs, step 20.25°)
// plus [+5°, +175°] end-cap wings (11 pts / 10 segs) with w=3.8 vs fg w=1.6 so radial & cap
// dark contour margin stays strictly >= 1.08px across ALL radii r = 10..24 (zero chord mismatch),
// while staying strictly below all bilateral upper-shoulder elite affix sigils (y <= cy - 0.52r),
// all 4 top protection crowns, overhead HP bar, hull dark backing, pincers, eyes & front shield arc.
function buildFlareSkitterPounceBackArc11(): Float32Array {
  const table = new Float32Array(22);
  const degToRad = Math.PI / 180;
  table[0] = Math.cos(5 * degToRad);
  table[1] = Math.sin(5 * degToRad);
  for (let i = 0; i <= 8; i += 1) {
    const rad = (9 + (162 * i) / 8) * degToRad;
    table[(i + 1) * 2] = Math.cos(rad);
    table[(i + 1) * 2 + 1] = Math.sin(rad);
  }
  table[20] = Math.cos(175 * degToRad);
  table[21] = Math.sin(175 * degToRad);
  return table;
}
const FLARE_SKITTER_POUNCE_BACK_ARC_11 = buildFlareSkitterPounceBackArc11();
const FLARE_SKITTER_POUNCE_FG_ARC_9 = buildOpenArcUnitTable(
  (9 * Math.PI) / 180,
  (171 * Math.PI) / 180,
  8,
);
const POLY_SCRATCH = new Float64Array(16);
const SHARD_TRIG_SCRATCH = new Float64Array(SHIELD_SHATTER_SHARD_COUNT * 2);
const CANVAS_CLIP_BUF_A = new Float64Array(64);
const CANVAS_CLIP_BUF_B = new Float64Array(64);
const CANVAS_DISK_SCRATCH = new Float64Array(64);
const FLARE_SKITTER_TONE_SCRATCH: VolatileCoreTone = createVolatileCoreToneScratch();

const SHARD_BASE_ANGLES_4 = new Float32Array([
  0.2 * Math.PI,
  0.4 * Math.PI,
  0.6 * Math.PI,
  0.8 * Math.PI,
]);
const SHARD_DIST_MULTS_4 = new Float32Array([1.55, 1.32, 1.32, 1.55]);
const SHARD_SPINS_4 = new Float32Array([-2.4, -1.35, 1.35, 2.4]);
const SHARD_LEN_MULTS_4 = new Float32Array([0.46, 0.54, 0.54, 0.46]);

function lerpColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r1 = (a >>> 16) & 0xff;
  const g1 = (a >>> 8) & 0xff;
  const b1 = a & 0xff;
  const r2 = (b >>> 16) & 0xff;
  const g2 = (b >>> 8) & 0xff;
  const b2 = b & 0xff;
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const bl = Math.round(b1 + (b2 - b1) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function resolveEffectiveFlash(flashVisible: boolean, flashIntensity: number): number {
  if (!flashVisible || !Number.isFinite(flashIntensity) || flashIntensity <= 0) {
    return 0;
  }
  return clamp01(flashIntensity);
}

export function quantizeAshWarderFlash(effFlash: number): number {
  if (effFlash <= 0) {
    return 0;
  }
  if (effFlash >= 1) {
    return 1;
  }
  return Math.round(effFlash * ASH_WARDER_FLASH_MACRO_STEPS) / ASH_WARDER_FLASH_MACRO_STEPS;
}

function quantizeAshWarderLowAlphaFlash(effFlash: number): number {
  if (effFlash <= 0) {
    return 0;
  }
  if (effFlash >= 1) {
    return 1;
  }
  return (
    Math.round(effFlash * ASH_WARDER_LOW_ALPHA_FLASH_MACRO_STEPS) /
    ASH_WARDER_LOW_ALPHA_FLASH_MACRO_STEPS
  );
}

function easeOutQuad(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv;
}

function isFastTriangleGraphics(
  g: AshlingVisualGraphicsLike,
): g is AshlingVisualGraphicsLike & GraphicsLike {
  return typeof g.fillTriangle === 'function';
}

function hasInvalidBoundsScalars(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  return (
    !Number.isFinite(minX) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxY) ||
    !(minX < maxX) ||
    !(minY < maxY)
  );
}

function hasInvalidClipBounds(clipBounds: TurretClipBounds): boolean {
  return hasInvalidBoundsScalars(
    clipBounds.minX,
    clipBounds.maxX,
    clipBounds.minY,
    clipBounds.maxY,
  );
}

function clampBetween(value: number, a: number, b: number): number {
  return a <= b ? clamp(value, a, b) : clamp(value, b, a);
}

function safeEdgeT(bound: number, p: number, c: number): number {
  const denom = c - p;
  if (Number.isFinite(denom)) {
    const num = bound - p;
    if (Number.isFinite(num)) {
      return clamp01(num / denom);
    }
    return clamp01((bound * 0.5 - p * 0.5) / (denom * 0.5));
  }
  return clamp01((bound * 0.5 - p * 0.5) / (c * 0.5 - p * 0.5));
}

function safeEdgeLerp(p: number, c: number, t: number): number {
  const diff = c - p;
  const v = Number.isFinite(diff) ? p + diff * t : p * (1 - t) + c * t;
  return clampBetween(v, p, c);
}

function clipPolyMinX(
  inBuf: Float64Array,
  inCount: number,
  boundX: number,
  outBuf: Float64Array,
): number {
  let outCount = 0;
  let px = inBuf[(inCount - 1) * 2]!;
  let py = inBuf[(inCount - 1) * 2 + 1]!;
  let pIn = px >= boundX;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inBuf[i * 2]!;
    const cy = inBuf[i * 2 + 1]!;
    const cIn = cx >= boundX;
    if (cIn) {
      if (!pIn && cx > boundX) {
        const t = safeEdgeT(boundX, px, cx);
        outBuf[outCount * 2] = boundX;
        outBuf[outCount * 2 + 1] = safeEdgeLerp(py, cy, t);
        outCount += 1;
      }
      outBuf[outCount * 2] = cx;
      outBuf[outCount * 2 + 1] = cy;
      outCount += 1;
    } else if (pIn && px > boundX) {
      const t = safeEdgeT(boundX, px, cx);
      outBuf[outCount * 2] = boundX;
      outBuf[outCount * 2 + 1] = safeEdgeLerp(py, cy, t);
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function clipPolyMaxX(
  inBuf: Float64Array,
  inCount: number,
  boundX: number,
  outBuf: Float64Array,
): number {
  let outCount = 0;
  let px = inBuf[(inCount - 1) * 2]!;
  let py = inBuf[(inCount - 1) * 2 + 1]!;
  let pIn = px <= boundX;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inBuf[i * 2]!;
    const cy = inBuf[i * 2 + 1]!;
    const cIn = cx <= boundX;
    if (cIn) {
      if (!pIn && cx < boundX) {
        const t = safeEdgeT(boundX, px, cx);
        outBuf[outCount * 2] = boundX;
        outBuf[outCount * 2 + 1] = safeEdgeLerp(py, cy, t);
        outCount += 1;
      }
      outBuf[outCount * 2] = cx;
      outBuf[outCount * 2 + 1] = cy;
      outCount += 1;
    } else if (pIn && px < boundX) {
      const t = safeEdgeT(boundX, px, cx);
      outBuf[outCount * 2] = boundX;
      outBuf[outCount * 2 + 1] = safeEdgeLerp(py, cy, t);
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function clipPolyMinY(
  inBuf: Float64Array,
  inCount: number,
  boundY: number,
  outBuf: Float64Array,
): number {
  let outCount = 0;
  let px = inBuf[(inCount - 1) * 2]!;
  let py = inBuf[(inCount - 1) * 2 + 1]!;
  let pIn = py >= boundY;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inBuf[i * 2]!;
    const cy = inBuf[i * 2 + 1]!;
    const cIn = cy >= boundY;
    if (cIn) {
      if (!pIn && cy > boundY) {
        const t = safeEdgeT(boundY, py, cy);
        outBuf[outCount * 2] = safeEdgeLerp(px, cx, t);
        outBuf[outCount * 2 + 1] = boundY;
        outCount += 1;
      }
      outBuf[outCount * 2] = cx;
      outBuf[outCount * 2 + 1] = cy;
      outCount += 1;
    } else if (pIn && py > boundY) {
      const t = safeEdgeT(boundY, py, cy);
      outBuf[outCount * 2] = safeEdgeLerp(px, cx, t);
      outBuf[outCount * 2 + 1] = boundY;
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function clipPolyMaxY(
  inBuf: Float64Array,
  inCount: number,
  boundY: number,
  outBuf: Float64Array,
): number {
  let outCount = 0;
  let px = inBuf[(inCount - 1) * 2]!;
  let py = inBuf[(inCount - 1) * 2 + 1]!;
  let pIn = py <= boundY;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inBuf[i * 2]!;
    const cy = inBuf[i * 2 + 1]!;
    const cIn = cy <= boundY;
    if (cIn) {
      if (!pIn && cy < boundY) {
        const t = safeEdgeT(boundY, py, cy);
        outBuf[outCount * 2] = safeEdgeLerp(px, cx, t);
        outBuf[outCount * 2 + 1] = boundY;
        outCount += 1;
      }
      outBuf[outCount * 2] = cx;
      outBuf[outCount * 2 + 1] = cy;
      outCount += 1;
    } else if (pIn && py < boundY) {
      const t = safeEdgeT(boundY, py, cy);
      outBuf[outCount * 2] = safeEdgeLerp(px, cx, t);
      outBuf[outCount * 2 + 1] = boundY;
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function emitCanvasPolyPath(
  g: AshlingVisualGraphicsLike,
  verts: Float64Array,
  count: number,
): void {
  if (count < 3) {
    return;
  }
  g.beginPath();
  g.moveTo(verts[0]!, verts[1]!);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(verts[i * 2]!, verts[i * 2 + 1]!);
  }
  g.closePath?.();
  g.fillPath?.();
}

function clipCanvasScratchAAndFill(
  g: AshlingVisualGraphicsLike,
  inCount: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  pMinX: number,
  pMaxX: number,
  pMinY: number,
  pMaxY: number,
): boolean {
  let count = inCount;
  let cur = CANVAS_CLIP_BUF_A;
  let next = CANVAS_CLIP_BUF_B;

  if (pMinX < minX) {
    count = clipPolyMinX(cur, count, minX, next);
    if (count < 3) {
      return false;
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (pMaxX > maxX) {
    count = clipPolyMaxX(cur, count, maxX, next);
    if (count < 3) {
      return false;
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (pMinY < minY) {
    count = clipPolyMinY(cur, count, minY, next);
    if (count < 3) {
      return false;
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (pMaxY > maxY) {
    count = clipPolyMaxY(cur, count, maxY, next);
    if (count < 3) {
      return false;
    }
    cur = next;
  }
  if (count < 3) {
    return false;
  }
  emitCanvasPolyPath(g, cur, count);
  return true;
}

/**
 * Zero-GC Sutherland-Hodgman triangle clipper for Canvas2D fallback (100% WebGL parity).
 * Emits 0 calls when outside `clipBounds`; otherwise fills ONLY clipped in-bounds vertices.
 */
export function fillClippedTriangleCanvas2D(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  if (
    hasInvalidBoundsScalars(minX, maxX, minY, maxY) ||
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return false;
  }
  const tMinX = x0 < x1 ? (x0 < x2 ? x0 : x2) : x1 < x2 ? x1 : x2;
  const tMaxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : x1 > x2 ? x1 : x2;
  const tMinY = y0 < y1 ? (y0 < y2 ? y0 : y2) : y1 < y2 ? y1 : y2;
  const tMaxY = y0 > y1 ? (y0 > y2 ? y0 : y2) : y1 > y2 ? y1 : y2;

  if (tMaxX <= minX || tMinX >= maxX || tMaxY <= minY || tMinY >= maxY) {
    return false;
  }
  if (tMinX >= minX && tMaxX <= maxX && tMinY >= minY && tMaxY <= maxY) {
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.lineTo(x2, y2);
    g.closePath?.();
    g.fillPath?.();
    return true;
  }
  CANVAS_CLIP_BUF_A[0] = x0;
  CANVAS_CLIP_BUF_A[1] = y0;
  CANVAS_CLIP_BUF_A[2] = x1;
  CANVAS_CLIP_BUF_A[3] = y1;
  CANVAS_CLIP_BUF_A[4] = x2;
  CANVAS_CLIP_BUF_A[5] = y2;
  return clipCanvasScratchAAndFill(g, 3, minX, maxX, minY, maxY, tMinX, tMaxX, tMinY, tMaxY);
}

/**
 * Zero-GC Sutherland-Hodgman quad clipper for Canvas2D fallback (100% WebGL parity).
 * Emits 0 calls when outside `clipBounds`; otherwise fills ONLY clipped in-bounds vertices.
 */
export function fillClippedQuadCanvas2D(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  if (
    hasInvalidBoundsScalars(minX, maxX, minY, maxY) ||
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(x3) ||
    !Number.isFinite(y3)
  ) {
    return false;
  }
  let qMinX = x0;
  let qMaxX = x0;
  if (x1 < qMinX) qMinX = x1;
  else if (x1 > qMaxX) qMaxX = x1;
  if (x2 < qMinX) qMinX = x2;
  else if (x2 > qMaxX) qMaxX = x2;
  if (x3 < qMinX) qMinX = x3;
  else if (x3 > qMaxX) qMaxX = x3;
  let qMinY = y0;
  let qMaxY = y0;
  if (y1 < qMinY) qMinY = y1;
  else if (y1 > qMaxY) qMaxY = y1;
  if (y2 < qMinY) qMinY = y2;
  else if (y2 > qMaxY) qMaxY = y2;
  if (y3 < qMinY) qMinY = y3;
  else if (y3 > qMaxY) qMaxY = y3;

  if (qMaxX <= minX || qMinX >= maxX || qMaxY <= minY || qMinY >= maxY) {
    return false;
  }
  if (qMinX >= minX && qMaxX <= maxX && qMinY >= minY && qMaxY <= maxY) {
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.lineTo(x2, y2);
    g.lineTo(x3, y3);
    g.closePath?.();
    g.fillPath?.();
    return true;
  }
  CANVAS_CLIP_BUF_A[0] = x0;
  CANVAS_CLIP_BUF_A[1] = y0;
  CANVAS_CLIP_BUF_A[2] = x1;
  CANVAS_CLIP_BUF_A[3] = y1;
  CANVAS_CLIP_BUF_A[4] = x2;
  CANVAS_CLIP_BUF_A[5] = y2;
  CANVAS_CLIP_BUF_A[6] = x3;
  CANVAS_CLIP_BUF_A[7] = y3;
  return clipCanvasScratchAAndFill(g, 4, minX, maxX, minY, maxY, qMinX, qMaxX, qMinY, qMaxY);
}

/**
 * Zero-GC Sutherland-Hodgman triangle clipper with lazy `fillStyle` for Canvas2D fallback:
 * emits 0 calls (including 0 `fillStyle`) if triangle clips to empty (< 3 verts).
 */
export function fillClippedStyledTriangleCanvas2D(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  color: number,
  alpha: number,
  alreadyStyled: boolean,
): boolean {
  if (
    hasInvalidBoundsScalars(minX, maxX, minY, maxY) ||
    !Number.isFinite(alpha) ||
    alpha <= 0 ||
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return false;
  }
  const tMinX = x0 < x1 ? (x0 < x2 ? x0 : x2) : x1 < x2 ? x1 : x2;
  const tMaxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : x1 > x2 ? x1 : x2;
  const tMinY = y0 < y1 ? (y0 < y2 ? y0 : y2) : y1 < y2 ? y1 : y2;
  const tMaxY = y0 > y1 ? (y0 > y2 ? y0 : y2) : y1 > y2 ? y1 : y2;

  if (tMaxX <= minX || tMinX >= maxX || tMaxY <= minY || tMinY >= maxY) {
    return false;
  }
  if (tMinX >= minX && tMaxX <= maxX && tMinY >= minY && tMaxY <= maxY) {
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.lineTo(x2, y2);
    g.closePath?.();
    g.fillPath?.();
    return true;
  }
  CANVAS_CLIP_BUF_A[0] = x0;
  CANVAS_CLIP_BUF_A[1] = y0;
  CANVAS_CLIP_BUF_A[2] = x1;
  CANVAS_CLIP_BUF_A[3] = y1;
  CANVAS_CLIP_BUF_A[4] = x2;
  CANVAS_CLIP_BUF_A[5] = y2;
  let count = 3;
  let cur = CANVAS_CLIP_BUF_A;
  let next = CANVAS_CLIP_BUF_B;
  if (tMinX < minX) {
    count = clipPolyMinX(cur, count, minX, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMaxX > maxX) {
    count = clipPolyMaxX(cur, count, maxX, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMinY < minY) {
    count = clipPolyMinY(cur, count, minY, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMaxY > maxY) {
    count = clipPolyMaxY(cur, count, maxY, next);
    if (count < 3) return false;
    cur = next;
  }
  if (count < 3) {
    return false;
  }
  if (!alreadyStyled) {
    g.fillStyle(color, alpha);
  }
  emitCanvasPolyPath(g, cur, count);
  return true;
}

/**
 * Zero-GC Sutherland-Hodgman quad clipper with lazy `fillStyle` for Canvas2D thick lines,
 * strips, arcs & rings: emits 0 calls (including 0 `fillStyle`) if quad clips to empty.
 */
export function fillClippedStyledQuadCanvas2D(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  color: number,
  alpha: number,
  alreadyStyled: boolean,
): boolean {
  if (
    hasInvalidBoundsScalars(minX, maxX, minY, maxY) ||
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
    return false;
  }
  let qMinX = x0;
  let qMaxX = x0;
  if (x1 < qMinX) qMinX = x1;
  else if (x1 > qMaxX) qMaxX = x1;
  if (x2 < qMinX) qMinX = x2;
  else if (x2 > qMaxX) qMaxX = x2;
  if (x3 < qMinX) qMinX = x3;
  else if (x3 > qMaxX) qMaxX = x3;
  let qMinY = y0;
  let qMaxY = y0;
  if (y1 < qMinY) qMinY = y1;
  else if (y1 > qMaxY) qMaxY = y1;
  if (y2 < qMinY) qMinY = y2;
  else if (y2 > qMaxY) qMaxY = y2;
  if (y3 < qMinY) qMinY = y3;
  else if (y3 > qMaxY) qMaxY = y3;

  if (qMaxX <= minX || qMinX >= maxX || qMaxY <= minY || qMinY >= maxY) {
    return false;
  }
  if (qMinX >= minX && qMaxX <= maxX && qMinY >= minY && qMaxY <= maxY) {
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.lineTo(x2, y2);
    g.lineTo(x3, y3);
    g.closePath?.();
    g.fillPath?.();
    return true;
  }
  CANVAS_CLIP_BUF_A[0] = x0;
  CANVAS_CLIP_BUF_A[1] = y0;
  CANVAS_CLIP_BUF_A[2] = x1;
  CANVAS_CLIP_BUF_A[3] = y1;
  CANVAS_CLIP_BUF_A[4] = x2;
  CANVAS_CLIP_BUF_A[5] = y2;
  CANVAS_CLIP_BUF_A[6] = x3;
  CANVAS_CLIP_BUF_A[7] = y3;
  let count = 4;
  let cur = CANVAS_CLIP_BUF_A;
  let next = CANVAS_CLIP_BUF_B;
  if (qMinX < minX) {
    count = clipPolyMinX(cur, count, minX, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (qMaxX > maxX) {
    count = clipPolyMaxX(cur, count, maxX, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (qMinY < minY) {
    count = clipPolyMinY(cur, count, minY, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (qMaxY > maxY) {
    count = clipPolyMaxY(cur, count, maxY, next);
    if (count < 3) return false;
    cur = next;
  }
  if (count < 3) {
    return false;
  }
  if (!alreadyStyled) {
    g.fillStyle(color, alpha);
  }
  emitCanvasPolyPath(g, cur, count);
  return true;
}

/**
 * Zero-GC Sutherland-Hodgman convex polygon clipper for Canvas2D fallback (100% WebGL parity).
 * Emits 0 calls when outside `clipBounds`; otherwise fills ONLY clipped in-bounds vertices.
 */
export function fillClippedConvexPolyCanvas2D(
  g: AshlingVisualGraphicsLike,
  verts: Float64Array,
  count: number,
  clipBounds: TurretClipBounds,
): boolean {
  if (
    !Number.isInteger(count) ||
    count < 3 ||
    verts.length < count * 2 ||
    hasInvalidClipBounds(clipBounds)
  ) {
    return false;
  }
  const minX = clipBounds.minX;
  const maxX = clipBounds.maxX;
  const minY = clipBounds.minY;
  const maxY = clipBounds.maxY;
  const x0 = verts[0]!;
  const y0 = verts[1]!;
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) {
    return false;
  }
  let pMinX = x0;
  let pMaxX = x0;
  let pMinY = y0;
  let pMaxY = y0;
  for (let i = 1; i < count; i += 1) {
    const vx = verts[i * 2]!;
    const vy = verts[i * 2 + 1]!;
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
      return false;
    }
    if (vx < pMinX) pMinX = vx;
    else if (vx > pMaxX) pMaxX = vx;
    if (vy < pMinY) pMinY = vy;
    else if (vy > pMaxY) pMaxY = vy;
  }
  if (pMaxX <= minX || pMinX >= maxX || pMaxY <= minY || pMinY >= maxY) {
    return false;
  }
  if (pMinX >= minX && pMaxX <= maxX && pMinY >= minY && pMaxY <= maxY) {
    emitCanvasPolyPath(g, verts, count);
    return true;
  }
  if (count <= 28) {
    for (let i = 0; i < count * 2; i += 1) {
      CANVAS_CLIP_BUF_A[i] = verts[i]!;
    }
    return clipCanvasScratchAAndFill(
      g,
      count,
      minX,
      maxX,
      minY,
      maxY,
      pMinX,
      pMaxX,
      pMinY,
      pMaxY,
    );
  }
  let drewAny = false;
  for (let i = 1; i < count - 1; i += 1) {
    if (
      fillClippedTriangleCanvas2D(
        g,
        x0,
        y0,
        verts[i * 2]!,
        verts[i * 2 + 1]!,
        verts[(i + 1) * 2]!,
        verts[(i + 1) * 2 + 1]!,
        minX,
        maxX,
        minY,
        maxY,
      )
    ) {
      drewAny = true;
    }
  }
  return drewAny;
}

export function fillClippedStyledTriangleWebGL(
  g: AshlingVisualGraphicsLike & {
    fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): unknown;
  },
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  color: number,
  alpha: number,
  alreadyStyled: boolean,
): boolean {
  const tMinX = x0 < x1 ? (x0 < x2 ? x0 : x2) : x1 < x2 ? x1 : x2;
  const tMaxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : x1 > x2 ? x1 : x2;
  const tMinY = y0 < y1 ? (y0 < y2 ? y0 : y2) : y1 < y2 ? y1 : y2;
  const tMaxY = y0 > y1 ? (y0 > y2 ? y0 : y2) : y1 > y2 ? y1 : y2;
  if (tMaxX <= minX || tMinX >= maxX || tMaxY <= minY || tMinY >= maxY) {
    return false;
  }
  if (tMinX >= minX && tMaxX <= maxX && tMinY >= minY && tMaxY <= maxY) {
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    g.fillTriangle(x0, y0, x1, y1, x2, y2);
    return true;
  }
  CANVAS_CLIP_BUF_A[0] = x0;
  CANVAS_CLIP_BUF_A[1] = y0;
  CANVAS_CLIP_BUF_A[2] = x1;
  CANVAS_CLIP_BUF_A[3] = y1;
  CANVAS_CLIP_BUF_A[4] = x2;
  CANVAS_CLIP_BUF_A[5] = y2;
  let count = 3;
  let cur = CANVAS_CLIP_BUF_A;
  let next = CANVAS_CLIP_BUF_B;
  if (tMinX < minX) {
    count = clipPolyMinX(cur, count, minX, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMaxX > maxX) {
    count = clipPolyMaxX(cur, count, maxX, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMinY < minY) {
    count = clipPolyMinY(cur, count, minY, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMaxY > maxY) {
    count = clipPolyMaxY(cur, count, maxY, next);
    if (count < 3) return false;
    cur = next;
  }
  if (count < 3) {
    return false;
  }
  if (!alreadyStyled) {
    g.fillStyle(color, alpha);
  }
  const ax = cur[0]!;
  const ay = cur[1]!;
  for (let i = 1; i + 1 < count; i += 1) {
    g.fillTriangle(
      ax,
      ay,
      cur[i * 2]!,
      cur[i * 2 + 1]!,
      cur[(i + 1) * 2]!,
      cur[(i + 1) * 2 + 1]!,
    );
  }
  return true;
}

export function fillStyledClippedRectFast(
  g: AshlingVisualGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  color: number,
  alpha: number,
  clipBounds: TurretClipBounds | undefined,
  alreadyStyled: boolean,
): boolean {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    w <= 0 ||
    h <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  if (clipBounds === undefined) {
    const ux1 = x + w;
    const uy1 = y + h;
    if (
      !Number.isFinite(ux1) ||
      !Number.isFinite(uy1) ||
      Math.fround(ux1) === Math.fround(x) ||
      Math.fround(uy1) === Math.fround(y)
    ) {
      return false;
    }
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    g.fillRect(x, y, w, h);
    return true;
  }
  if (hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  const x0 = x < clipBounds.minX ? clipBounds.minX : x;
  const y0 = y < clipBounds.minY ? clipBounds.minY : y;
  const x1 = x + w > clipBounds.maxX ? clipBounds.maxX : x + w;
  const y1 = y + h > clipBounds.maxY ? clipBounds.maxY : y + h;
  const cw = x1 - x0;
  const ch = y1 - y0;
  if (
    !(cw > 0 && ch > 0) ||
    !Number.isFinite(cw) ||
    !Number.isFinite(ch) ||
    Math.fround(x1) === Math.fround(x0) ||
    Math.fround(y1) === Math.fround(y0) ||
    Math.fround(x0 + cw) === Math.fround(x0) ||
    Math.fround(y0 + ch) === Math.fround(y0)
  ) {
    return false;
  }
  if (!alreadyStyled) {
    g.fillStyle(color, alpha);
  }
  g.fillRect(x0, y0, cw, ch);
  return true;
}

export function fillStyledQuadFast(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  color: number,
  alpha: number,
  clipBounds: TurretClipBounds | undefined,
  alreadyStyled: boolean,
): boolean {
  if (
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
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  if (isFastTriangleGraphics(g)) {
    if (clipBounds !== undefined) {
      let qMinX = x0;
      let qMaxX = x0;
      if (x1 < qMinX) qMinX = x1;
      else if (x1 > qMaxX) qMaxX = x1;
      if (x2 < qMinX) qMinX = x2;
      else if (x2 > qMaxX) qMaxX = x2;
      if (x3 < qMinX) qMinX = x3;
      else if (x3 > qMaxX) qMaxX = x3;
      let qMinY = y0;
      let qMaxY = y0;
      if (y1 < qMinY) qMinY = y1;
      else if (y1 > qMaxY) qMaxY = y1;
      if (y2 < qMinY) qMinY = y2;
      else if (y2 > qMaxY) qMaxY = y2;
      if (y3 < qMinY) qMinY = y3;
      else if (y3 > qMaxY) qMaxY = y3;
      if (
        qMaxX <= clipBounds.minX ||
        qMinX >= clipBounds.maxX ||
        qMaxY <= clipBounds.minY ||
        qMinY >= clipBounds.maxY
      ) {
        return false;
      }
      if (
        qMinX > clipBounds.minX &&
        qMaxX < clipBounds.maxX &&
        qMinY > clipBounds.minY &&
        qMaxY < clipBounds.maxY
      ) {
        if (!alreadyStyled) {
          g.fillStyle(color, alpha);
        }
        if (!tryFillQuadFastBatch(g, x0, y0, x1, y1, x2, y2, x3, y3)) {
          g.fillTriangle(x0, y0, x1, y1, x2, y2);
          g.fillTriangle(x0, y0, x2, y2, x3, y3);
        }
        return true;
      }
      let styled = alreadyStyled;
      let drewAny = false;
      if (
        fillClippedStyledTriangleWebGL(
          g,
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          clipBounds.minX,
          clipBounds.maxX,
          clipBounds.minY,
          clipBounds.maxY,
          color,
          alpha,
          styled,
        )
      ) {
        styled = true;
        drewAny = true;
      }
      if (
        fillClippedStyledTriangleWebGL(
          g,
          x0,
          y0,
          x2,
          y2,
          x3,
          y3,
          clipBounds.minX,
          clipBounds.maxX,
          clipBounds.minY,
          clipBounds.maxY,
          color,
          alpha,
          styled,
        )
      ) {
        drewAny = true;
      }
      return drewAny;
    }
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    if (!tryFillQuadFastBatch(g, x0, y0, x1, y1, x2, y2, x3, y3)) {
      g.fillTriangle(x0, y0, x1, y1, x2, y2);
      g.fillTriangle(x0, y0, x2, y2, x3, y3);
    }
    return true;
  }
  if (clipBounds !== undefined) {
    return fillClippedStyledQuadCanvas2D(
      g,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      x3,
      y3,
      clipBounds.minX,
      clipBounds.maxX,
      clipBounds.minY,
      clipBounds.maxY,
      color,
      alpha,
      alreadyStyled,
    );
  }
  if (!alreadyStyled) {
    g.fillStyle(color, alpha);
  }
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.lineTo(x2, y2);
  g.lineTo(x3, y3);
  g.closePath?.();
  g.fillPath?.();
  return true;
}

function triSurvivesClipBounds(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  clipBounds: TurretClipBounds,
): boolean {
  const minX = clipBounds.minX;
  const maxX = clipBounds.maxX;
  const minY = clipBounds.minY;
  const maxY = clipBounds.maxY;
  const tMinX = x0 < x1 ? (x0 < x2 ? x0 : x2) : x1 < x2 ? x1 : x2;
  const tMaxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : x1 > x2 ? x1 : x2;
  const tMinY = y0 < y1 ? (y0 < y2 ? y0 : y2) : y1 < y2 ? y1 : y2;
  const tMaxY = y0 > y1 ? (y0 > y2 ? y0 : y2) : y1 > y2 ? y1 : y2;
  if (tMaxX <= minX || tMinX >= maxX || tMaxY <= minY || tMinY >= maxY) {
    return false;
  }
  if (tMinX >= minX && tMaxX <= maxX && tMinY >= minY && tMaxY <= maxY) {
    return true;
  }
  CANVAS_CLIP_BUF_A[0] = x0;
  CANVAS_CLIP_BUF_A[1] = y0;
  CANVAS_CLIP_BUF_A[2] = x1;
  CANVAS_CLIP_BUF_A[3] = y1;
  CANVAS_CLIP_BUF_A[4] = x2;
  CANVAS_CLIP_BUF_A[5] = y2;
  let count = 3;
  let cur = CANVAS_CLIP_BUF_A;
  let next = CANVAS_CLIP_BUF_B;
  if (tMinX < minX) {
    count = clipPolyMinX(cur, count, minX, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMaxX > maxX) {
    count = clipPolyMaxX(cur, count, maxX, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMinY < minY) {
    count = clipPolyMinY(cur, count, minY, next);
    if (count < 3) return false;
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMaxY > maxY) {
    count = clipPolyMaxY(cur, count, maxY, next);
    if (count < 3) return false;
  }
  return count >= 3;
}

function fillStyledTriFast(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: number,
  alpha: number,
  clipBounds: TurretClipBounds | undefined,
  alreadyStyled: boolean,
): boolean {
  if (
    !Number.isFinite(alpha) ||
    alpha <= 0 ||
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  if (isFastTriangleGraphics(g)) {
    if (clipBounds !== undefined) {
      return fillClippedStyledTriangleWebGL(
        g,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
        color,
        alpha,
        alreadyStyled,
      );
    }
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    g.fillTriangle(x0, y0, x1, y1, x2, y2);
    return true;
  }
  if (clipBounds !== undefined) {
    return fillClippedStyledTriangleCanvas2D(
      g,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      clipBounds.minX,
      clipBounds.maxX,
      clipBounds.minY,
      clipBounds.maxY,
      color,
      alpha,
      alreadyStyled,
    );
  }
  if (!alreadyStyled) {
    g.fillStyle(color, alpha);
  }
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.lineTo(x2, y2);
  g.closePath?.();
  g.fillPath?.();
  return true;
}

export function fillStyledConvexPolyFast(
  g: AshlingVisualGraphicsLike,
  verts: Float64Array,
  count: number,
  color: number,
  alpha: number,
  clipBounds: TurretClipBounds | undefined,
  alreadyStyled: boolean,
): boolean {
  if (
    !Number.isInteger(count) ||
    count < 3 ||
    verts.length < count * 2 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  const x0 = verts[0]!;
  const y0 = verts[1]!;
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) {
    return false;
  }
  let pMinX = x0;
  let pMaxX = x0;
  let pMinY = y0;
  let pMaxY = y0;
  for (let i = 1; i < count; i += 1) {
    const vx = verts[i * 2]!;
    const vy = verts[i * 2 + 1]!;
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
      return false;
    }
    if (vx < pMinX) pMinX = vx;
    else if (vx > pMaxX) pMaxX = vx;
    if (vy < pMinY) pMinY = vy;
    else if (vy > pMaxY) pMaxY = vy;
  }
  if (isFastTriangleGraphics(g)) {
    if (clipBounds !== undefined) {
      const minX = clipBounds.minX;
      const maxX = clipBounds.maxX;
      const minY = clipBounds.minY;
      const maxY = clipBounds.maxY;
      if (pMaxX <= minX || pMinX >= maxX || pMaxY <= minY || pMinY >= maxY) {
        return false;
      }
      if (pMinX > minX && pMaxX < maxX && pMinY > minY && pMaxY < maxY) {
        if (!alreadyStyled) {
          g.fillStyle(color, alpha);
        }
        if (!tryFillConvexPolyFanFastBatch(g, verts, count)) {
          for (let i = 1; i < count - 1; i += 1) {
            g.fillTriangle(
              x0,
              y0,
              verts[i * 2]!,
              verts[i * 2 + 1]!,
              verts[(i + 1) * 2]!,
              verts[(i + 1) * 2 + 1]!,
            );
          }
        }
        return true;
      }
      let styled = alreadyStyled;
      let drewAny = false;
      for (let i = 1; i < count - 1; i += 1) {
        if (
          fillClippedStyledTriangleWebGL(
            g,
            x0,
            y0,
            verts[i * 2]!,
            verts[i * 2 + 1]!,
            verts[(i + 1) * 2]!,
            verts[(i + 1) * 2 + 1]!,
            minX,
            maxX,
            minY,
            maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
      }
      return drewAny;
    }
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    if (!tryFillConvexPolyFanFastBatch(g, verts, count)) {
      for (let i = 1; i < count - 1; i += 1) {
        g.fillTriangle(
          x0,
          y0,
          verts[i * 2]!,
          verts[i * 2 + 1]!,
          verts[(i + 1) * 2]!,
          verts[(i + 1) * 2 + 1]!,
        );
      }
    }
    return true;
  }
  if (clipBounds !== undefined) {
    const minX = clipBounds.minX;
    const maxX = clipBounds.maxX;
    const minY = clipBounds.minY;
    const maxY = clipBounds.maxY;
    if (pMaxX <= minX || pMinX >= maxX || pMaxY <= minY || pMinY >= maxY) {
      return false;
    }
    if (pMinX >= minX && pMaxX <= maxX && pMinY >= minY && pMaxY <= maxY) {
      if (!alreadyStyled) {
        g.fillStyle(color, alpha);
      }
      emitCanvasPolyPath(g, verts, count);
      return true;
    }
    if (count <= 28) {
      for (let i = 0; i < count * 2; i += 1) {
        CANVAS_CLIP_BUF_A[i] = verts[i]!;
      }
      let c = count;
      let cur = CANVAS_CLIP_BUF_A;
      let next = CANVAS_CLIP_BUF_B;
      if (pMinX < minX) {
        c = clipPolyMinX(cur, c, minX, next);
        if (c < 3) return false;
        const tmp = cur;
        cur = next;
        next = tmp;
      }
      if (pMaxX > maxX) {
        c = clipPolyMaxX(cur, c, maxX, next);
        if (c < 3) return false;
        const tmp = cur;
        cur = next;
        next = tmp;
      }
      if (pMinY < minY) {
        c = clipPolyMinY(cur, c, minY, next);
        if (c < 3) return false;
        const tmp = cur;
        cur = next;
        next = tmp;
      }
      if (pMaxY > maxY) {
        c = clipPolyMaxY(cur, c, maxY, next);
        if (c < 3) return false;
        cur = next;
      }
      if (c < 3) {
        return false;
      }
      if (!alreadyStyled) {
        g.fillStyle(color, alpha);
      }
      emitCanvasPolyPath(g, cur, c);
      return true;
    }
    let styled = alreadyStyled;
    let drewAny = false;
    const x0 = verts[0]!;
    const y0 = verts[1]!;
    for (let i = 1; i < count - 1; i += 1) {
      if (
        fillClippedStyledTriangleCanvas2D(
          g,
          x0,
          y0,
          verts[i * 2]!,
          verts[i * 2 + 1]!,
          verts[(i + 1) * 2]!,
          verts[(i + 1) * 2 + 1]!,
          minX,
          maxX,
          minY,
          maxY,
          color,
          alpha,
          styled,
        )
      ) {
        styled = true;
        drewAny = true;
      }
    }
    return drewAny;
  }
  if (!alreadyStyled) {
    g.fillStyle(color, alpha);
  }
  emitCanvasPolyPath(g, verts, count);
  return true;
}

/**
 * Zero-GC star-shaped polygon fan centered on `(cx, cy)`, optionally clipped triangle-by-triangle
 * against `clipBounds` via `fillClippedTriangle`. Required for concave star-shaped silhouettes
 * (such as `scorch-hexer`'s 11-vert tuning-fork hull) where convex fanning from `verts[0]` would
 * corrupt concave prongs.
 */
export function fillStarPolyFast(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  verts: Float64Array,
  count: number,
  clipBounds?: TurretClipBounds,
): void {
  if (
    !Number.isInteger(count) ||
    count < 3 ||
    verts.length < count * 2 ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy)
  ) {
    return;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return;
  }
  if (isFastTriangleGraphics(g)) {
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      let pMinX = cx;
      let pMaxX = cx;
      let pMinY = cy;
      let pMaxY = cy;
      for (let i = 0; i < count; i += 1) {
        const vx = verts[i * 2]!;
        const vy = verts[i * 2 + 1]!;
        if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
          return;
        }
        if (vx < pMinX) pMinX = vx;
        else if (vx > pMaxX) pMaxX = vx;
        if (vy < pMinY) pMinY = vy;
        else if (vy > pMaxY) pMaxY = vy;
      }
      if (pMaxX <= minX || pMinX >= maxX || pMaxY <= minY || pMinY >= maxY) {
        return;
      }
      useClip = pMinX < minX || pMaxX > maxX || pMinY < minY || pMaxY > maxY;
    } else {
      for (let i = 0; i < count; i += 1) {
        if (!Number.isFinite(verts[i * 2]!) || !Number.isFinite(verts[i * 2 + 1]!)) {
          return;
        }
      }
    }
    let px = verts[0]!;
    let py = verts[1]!;
    const firstX = px;
    const firstY = py;
    if (useClip) {
      for (let i = 1; i < count; i += 1) {
        const nx = verts[i * 2]!;
        const ny = verts[i * 2 + 1]!;
        fillClippedTriangle(g, cx, cy, px, py, nx, ny, minX, maxX, minY, maxY);
        px = nx;
        py = ny;
      }
      fillClippedTriangle(g, cx, cy, px, py, firstX, firstY, minX, maxX, minY, maxY);
      return;
    }
    if (tryFillStarPolyFastBatch(g, cx, cy, verts, count)) {
      return;
    }
    for (let i = 1; i < count; i += 1) {
      const nx = verts[i * 2]!;
      const ny = verts[i * 2 + 1]!;
      g.fillTriangle(cx, cy, px, py, nx, ny);
      px = nx;
      py = ny;
    }
    g.fillTriangle(cx, cy, px, py, firstX, firstY);
    return;
  }
  if (clipBounds !== undefined) {
    const minX = clipBounds.minX;
    const maxX = clipBounds.maxX;
    const minY = clipBounds.minY;
    const maxY = clipBounds.maxY;
    let pMinX = cx;
    let pMaxX = cx;
    let pMinY = cy;
    let pMaxY = cy;
    for (let i = 0; i < count; i += 1) {
      const vx = verts[i * 2]!;
      const vy = verts[i * 2 + 1]!;
      if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
        return;
      }
      if (vx < pMinX) pMinX = vx;
      else if (vx > pMaxX) pMaxX = vx;
      if (vy < pMinY) pMinY = vy;
      else if (vy > pMaxY) pMaxY = vy;
    }
    if (pMaxX <= minX || pMinX >= maxX || pMaxY <= minY || pMinY >= maxY) {
      return;
    }
    if (pMinX < minX || pMaxX > maxX || pMinY < minY || pMaxY > maxY) {
      let px = verts[0]!;
      let py = verts[1]!;
      const firstX = px;
      const firstY = py;
      for (let i = 1; i < count; i += 1) {
        const nx = verts[i * 2]!;
        const ny = verts[i * 2 + 1]!;
        fillClippedTriangleCanvas2D(g, cx, cy, px, py, nx, ny, minX, maxX, minY, maxY);
        px = nx;
        py = ny;
      }
      fillClippedTriangleCanvas2D(g, cx, cy, px, py, firstX, firstY, minX, maxX, minY, maxY);
      return;
    }
  } else {
    for (let i = 0; i < count; i += 1) {
      if (!Number.isFinite(verts[i * 2]!) || !Number.isFinite(verts[i * 2 + 1]!)) {
        return;
      }
    }
  }
  g.beginPath();
  g.moveTo(verts[0]!, verts[1]!);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(verts[i * 2]!, verts[i * 2 + 1]!);
  }
  g.closePath?.();
  g.fillPath?.();
}

/**
 * Lazy-styled zero-GC star-shaped polygon fan centered on `(cx, cy)`, optionally clipped
 * triangle-by-triangle against `clipBounds`. Calls `g.fillStyle(color, alpha)` ONLY when at
 * least one clipped triangle/polygon survives, supports `alreadyStyled` batching, and returns
 * `true` iff any geometry was emitted (100% WebGL & Canvas2D unclipped parity with `fillStarPolyFast`).
 */
export function fillStyledStarPolyFast(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  verts: Float64Array,
  count: number,
  color: number,
  alpha: number,
  clipBounds: TurretClipBounds | undefined,
  alreadyStyled = false,
): boolean {
  if (
    !Number.isInteger(count) ||
    count < 3 ||
    verts.length < count * 2 ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  let useClip = false;
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  if (clipBounds !== undefined) {
    if (hasInvalidClipBounds(clipBounds)) {
      return false;
    }
    minX = clipBounds.minX;
    maxX = clipBounds.maxX;
    minY = clipBounds.minY;
    maxY = clipBounds.maxY;
    let pMinX = cx;
    let pMaxX = cx;
    let pMinY = cy;
    let pMaxY = cy;
    for (let i = 0; i < count; i += 1) {
      const vx = verts[i * 2]!;
      const vy = verts[i * 2 + 1]!;
      if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
        return false;
      }
      if (vx < pMinX) pMinX = vx;
      else if (vx > pMaxX) pMaxX = vx;
      if (vy < pMinY) pMinY = vy;
      else if (vy > pMaxY) pMaxY = vy;
    }
    if (pMaxX <= minX || pMinX >= maxX || pMaxY <= minY || pMinY >= maxY) {
      return false;
    }
    useClip = pMinX < minX || pMaxX > maxX || pMinY < minY || pMaxY > maxY;
  } else {
    for (let i = 0; i < count; i += 1) {
      if (!Number.isFinite(verts[i * 2]!) || !Number.isFinite(verts[i * 2 + 1]!)) {
        return false;
      }
    }
  }
  if (isFastTriangleGraphics(g)) {
    let px = verts[0]!;
    let py = verts[1]!;
    const firstX = px;
    const firstY = py;
    if (useClip) {
      let styled = alreadyStyled;
      let drewAny = false;
      for (let i = 1; i < count; i += 1) {
        const nx = verts[i * 2]!;
        const ny = verts[i * 2 + 1]!;
        if (
          fillClippedStyledTriangleWebGL(
            g,
            cx,
            cy,
            px,
            py,
            nx,
            ny,
            minX,
            maxX,
            minY,
            maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
        px = nx;
        py = ny;
      }
      if (
        fillClippedStyledTriangleWebGL(
          g,
          cx,
          cy,
          px,
          py,
          firstX,
          firstY,
          minX,
          maxX,
          minY,
          maxY,
          color,
          alpha,
          styled,
        )
      ) {
        drewAny = true;
      }
      return drewAny;
    }
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    if (!tryFillStarPolyFastBatch(g, cx, cy, verts, count)) {
      for (let i = 1; i < count; i += 1) {
        const nx = verts[i * 2]!;
        const ny = verts[i * 2 + 1]!;
        g.fillTriangle(cx, cy, px, py, nx, ny);
        px = nx;
        py = ny;
      }
      g.fillTriangle(cx, cy, px, py, firstX, firstY);
    }
    return true;
  }
  if (useClip) {
    let styled = alreadyStyled;
    let drewAny = false;
    let px = verts[0]!;
    let py = verts[1]!;
    const firstX = px;
    const firstY = py;
    for (let i = 1; i < count; i += 1) {
      const nx = verts[i * 2]!;
      const ny = verts[i * 2 + 1]!;
      if (
        fillClippedStyledTriangleCanvas2D(
          g,
          cx,
          cy,
          px,
          py,
          nx,
          ny,
          minX,
          maxX,
          minY,
          maxY,
          color,
          alpha,
          styled,
        )
      ) {
        styled = true;
        drewAny = true;
      }
      px = nx;
      py = ny;
    }
    if (
      fillClippedStyledTriangleCanvas2D(
        g,
        cx,
        cy,
        px,
        py,
        firstX,
        firstY,
        minX,
        maxX,
        minY,
        maxY,
        color,
        alpha,
        styled,
      )
    ) {
      drewAny = true;
    }
    return drewAny;
  }
  if (!alreadyStyled) {
    g.fillStyle(color, alpha);
  }
  emitCanvasPolyPath(g, verts, count);
  return true;
}

export function fillThickLineFast(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  skipFillStyle = false,
): boolean {
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  let nx: number;
  let ny: number;
  if (Number.isFinite(len) && len > 3.1622776601683795e-5) {
    const invLen = (width * 0.5) / len;
    nx = -dy * invLen;
    ny = dx * invLen;
  } else if (!Number.isFinite(len)) {
    const halfDx = x1 * 0.5 - x0 * 0.5;
    const halfDy = y1 * 0.5 - y0 * 0.5;
    const halfLen = Math.hypot(halfDx, halfDy);
    if (!Number.isFinite(halfLen) || !(halfLen > 0)) {
      return false;
    }
    const invHalfLen = (width * 0.5) / halfLen;
    nx = -halfDy * invHalfLen;
    ny = halfDx * invHalfLen;
  } else {
    return false;
  }
  if (isFastTriangleGraphics(g)) {
    const ax = x0 + nx;
    const ay = y0 + ny;
    const bx = x1 + nx;
    const by = y1 + ny;
    const cx = x1 - nx;
    const cy = y1 - ny;
    const ex = x0 - nx;
    const ey = y0 - ny;
    if (
      !Number.isFinite(ax) ||
      !Number.isFinite(ay) ||
      !Number.isFinite(bx) ||
      !Number.isFinite(by) ||
      !Number.isFinite(cx) ||
      !Number.isFinite(cy) ||
      !Number.isFinite(ex) ||
      !Number.isFinite(ey)
    ) {
      return false;
    }
    return fillStyledQuadFast(
      g,
      ax,
      ay,
      bx,
      by,
      cx,
      cy,
      ex,
      ey,
      color,
      alpha,
      clipBounds,
      skipFillStyle,
    );
  }
  if (clipBounds !== undefined) {
    const ax = x0 + nx;
    const ay = y0 + ny;
    const bx = x1 + nx;
    const by = y1 + ny;
    const cx = x1 - nx;
    const cy = y1 - ny;
    const ex = x0 - nx;
    const ey = y0 - ny;
    if (
      !Number.isFinite(ax) ||
      !Number.isFinite(ay) ||
      !Number.isFinite(bx) ||
      !Number.isFinite(by) ||
      !Number.isFinite(cx) ||
      !Number.isFinite(cy) ||
      !Number.isFinite(ex) ||
      !Number.isFinite(ey)
    ) {
      return false;
    }
    return fillClippedStyledQuadCanvas2D(
      g,
      ax,
      ay,
      bx,
      by,
      cx,
      cy,
      ex,
      ey,
      clipBounds.minX,
      clipBounds.maxX,
      clipBounds.minY,
      clipBounds.maxY,
      color,
      alpha,
      skipFillStyle,
    );
  }
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.strokePath();
  return true;
}

function drawBarricadeStripFast(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  posTable: Float32Array,
  normTable: Float32Array,
  innerOffsetPx: number,
  outerOffsetPx: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  alreadyStyled = false,
): boolean {
  const pts = posTable.length >> 1;
  if (
    pts < 2 ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(innerOffsetPx) ||
    !Number.isFinite(outerOffsetPx) ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  if (isFastTriangleGraphics(g)) {
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      if (posTable === BARRICADE_PROW_POS_7) {
        const maxOff = Math.max(Math.abs(innerOffsetPx), Math.abs(outerOffsetPx));
        const reachX = r * 1.4 + maxOff * 1.5;
        const minLocalY = r * 0.55 - maxOff * 1.5;
        const maxLocalY = r * 1.15 + maxOff * 1.5;
        if (
          cx + reachX <= minX ||
          cx - reachX >= maxX ||
          cy + maxLocalY <= minY ||
          cy + minLocalY >= maxY
        ) {
          return false;
        }
        useClip =
          cx - reachX < minX ||
          cx + reachX > maxX ||
          cy + minLocalY < minY ||
          cy + maxLocalY > maxY;
      } else if (posTable === CINDER_BROOD_PROW_POS_5) {
        // Tight AABB bounds verified over all 5 vertices & normals of CINDER_BROOD_PROW_POS_5:
        // |x| <= 1.08r, y in [0.44r, 1.04r], |nx| <= 0.753, ny in [0.658, 1.017].
        const maxOff = Math.max(Math.abs(innerOffsetPx), Math.abs(outerOffsetPx));
        const reachX = r * 1.12 + maxOff * 1.5;
        const minLocalY = r * 0.42 - maxOff * 1.5;
        const maxLocalY = r * 1.08 + maxOff * 1.5;
        if (
          cx + reachX <= minX ||
          cx - reachX >= maxX ||
          cy + maxLocalY <= minY ||
          cy + minLocalY >= maxY
        ) {
          return false;
        }
        useClip =
          cx - reachX < minX ||
          cx + reachX > maxX ||
          cy + minLocalY < minY ||
          cy + maxLocalY > maxY;
      } else if (posTable === KILN_RAM_PROW_POS_4) {
        // Tight AABB bounds verified over all 4 vertices & normals of KILN_RAM_PROW_POS_4:
        // |x| <= 1.08r, y in [0.62r, 1.06r], |nx| <= 0.809, ny in [0.588, 1.000].
        const maxOff = Math.max(Math.abs(innerOffsetPx), Math.abs(outerOffsetPx));
        const reachX = r * 1.12 + maxOff * 1.5;
        const minLocalY = r * 0.58 - maxOff * 1.5;
        const maxLocalY = r * 1.1 + maxOff * 1.5;
        if (
          cx + reachX <= minX ||
          cx - reachX >= maxX ||
          cy + maxLocalY <= minY ||
          cy + minLocalY >= maxY
        ) {
          return false;
        }
        useClip =
          cx - reachX < minX ||
          cx + reachX > maxX ||
          cy + minLocalY < minY ||
          cy + maxLocalY > maxY;
      } else {
        useClip = true;
      }
    }
    const x0 = cx + posTable[0]! * r;
    const y0 = cy + posTable[1]! * r;
    const nx0 = normTable[0]!;
    const ny0 = normTable[1]!;
    let prevInX = x0 + nx0 * innerOffsetPx;
    let prevInY = y0 + ny0 * innerOffsetPx;
    let prevOutX = x0 + nx0 * outerOffsetPx;
    let prevOutY = y0 + ny0 * outerOffsetPx;
    if (useClip) {
      let styled = alreadyStyled;
      let drewAny = false;
      for (let i = 1; i < pts; i += 1) {
        const px = cx + posTable[i * 2]! * r;
        const py = cy + posTable[i * 2 + 1]! * r;
        const nx = normTable[i * 2]!;
        const ny = normTable[i * 2 + 1]!;
        const inX = px + nx * innerOffsetPx;
        const inY = py + ny * innerOffsetPx;
        const outX = px + nx * outerOffsetPx;
        const outY = py + ny * outerOffsetPx;
        if (
          fillClippedStyledTriangleWebGL(
            g,
            prevInX,
            prevInY,
            prevOutX,
            prevOutY,
            outX,
            outY,
            minX,
            maxX,
            minY,
            maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
        if (
          fillClippedStyledTriangleWebGL(
            g,
            prevInX,
            prevInY,
            outX,
            outY,
            inX,
            inY,
            minX,
            maxX,
            minY,
            maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
        prevInX = inX;
        prevInY = inY;
        prevOutX = outX;
        prevOutY = outY;
      }
      return drewAny;
    }
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    for (let i = 1; i < pts; i += 1) {
      const px = cx + posTable[i * 2]! * r;
      const py = cy + posTable[i * 2 + 1]! * r;
      const nx = normTable[i * 2]!;
      const ny = normTable[i * 2 + 1]!;
      const inX = px + nx * innerOffsetPx;
      const inY = py + ny * innerOffsetPx;
      const outX = px + nx * outerOffsetPx;
      const outY = py + ny * outerOffsetPx;
      if (
        !tryFillQuadFastBatch(
          g,
          prevInX,
          prevInY,
          prevOutX,
          prevOutY,
          outX,
          outY,
          inX,
          inY,
        )
      ) {
        g.fillTriangle(prevInX, prevInY, prevOutX, prevOutY, outX, outY);
        g.fillTriangle(prevInX, prevInY, outX, outY, inX, inY);
      }
      prevInX = inX;
      prevInY = inY;
      prevOutX = outX;
      prevOutY = outY;
    }
    return true;
  }
  if (clipBounds !== undefined) {
    const minX = clipBounds.minX;
    const maxX = clipBounds.maxX;
    const minY = clipBounds.minY;
    const maxY = clipBounds.maxY;
    if (posTable === BARRICADE_PROW_POS_7) {
      const maxOff = Math.max(Math.abs(innerOffsetPx), Math.abs(outerOffsetPx));
      const reachX = r * 1.4 + maxOff * 1.5;
      const minLocalY = r * 0.55 - maxOff * 1.5;
      const maxLocalY = r * 1.15 + maxOff * 1.5;
      if (
        cx + reachX <= minX ||
        cx - reachX >= maxX ||
        cy + maxLocalY <= minY ||
        cy + minLocalY >= maxY
      ) {
        return false;
      }
    } else if (posTable === CINDER_BROOD_PROW_POS_5) {
      const maxOff = Math.max(Math.abs(innerOffsetPx), Math.abs(outerOffsetPx));
      const reachX = r * 1.12 + maxOff * 1.5;
      const minLocalY = r * 0.42 - maxOff * 1.5;
      const maxLocalY = r * 1.08 + maxOff * 1.5;
      if (
        cx + reachX <= minX ||
        cx - reachX >= maxX ||
        cy + maxLocalY <= minY ||
        cy + minLocalY >= maxY
      ) {
        return false;
      }
    } else if (posTable === KILN_RAM_PROW_POS_4) {
      const maxOff = Math.max(Math.abs(innerOffsetPx), Math.abs(outerOffsetPx));
      const reachX = r * 1.12 + maxOff * 1.5;
      const minLocalY = r * 0.58 - maxOff * 1.5;
      const maxLocalY = r * 1.1 + maxOff * 1.5;
      if (
        cx + reachX <= minX ||
        cx - reachX >= maxX ||
        cy + maxLocalY <= minY ||
        cy + minLocalY >= maxY
      ) {
        return false;
      }
    }
    const x0 = cx + posTable[0]! * r;
    const y0 = cy + posTable[1]! * r;
    const nx0 = normTable[0]!;
    const ny0 = normTable[1]!;
    let prevInX = x0 + nx0 * innerOffsetPx;
    let prevInY = y0 + ny0 * innerOffsetPx;
    let prevOutX = x0 + nx0 * outerOffsetPx;
    let prevOutY = y0 + ny0 * outerOffsetPx;
    let styled = alreadyStyled;
    let drewAny = false;
    for (let i = 1; i < pts; i += 1) {
      const px = cx + posTable[i * 2]! * r;
      const py = cy + posTable[i * 2 + 1]! * r;
      const nx = normTable[i * 2]!;
      const ny = normTable[i * 2 + 1]!;
      const inX = px + nx * innerOffsetPx;
      const inY = py + ny * innerOffsetPx;
      const outX = px + nx * outerOffsetPx;
      const outY = py + ny * outerOffsetPx;
      if (
        fillClippedStyledQuadCanvas2D(
          g,
          prevInX,
          prevInY,
          prevOutX,
          prevOutY,
          outX,
          outY,
          inX,
          inY,
          minX,
          maxX,
          minY,
          maxY,
          color,
          alpha,
          styled,
        )
      ) {
        styled = true;
        drewAny = true;
      }
      prevInX = inX;
      prevInY = inY;
      prevOutX = outX;
      prevOutY = outY;
    }
    return drewAny;
  }
  const midOff = (innerOffsetPx + outerOffsetPx) * 0.5;
  const width = Math.max(1, Math.abs(outerOffsetPx - innerOffsetPx));
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(cx + posTable[0]! * r + normTable[0]! * midOff, cy + posTable[1]! * r + normTable[1]! * midOff);
  for (let i = 1; i < pts; i += 1) {
    g.lineTo(
      cx + posTable[i * 2]! * r + normTable[i * 2]! * midOff,
      cy + posTable[i * 2 + 1]! * r + normTable[i * 2 + 1]! * midOff,
    );
  }
  g.strokePath();
  return false;
}

export function drawRingFast(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  table: Float32Array,
  width: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  skipFillStyle = false,
): boolean {
  const count = table.length >> 1;
  if (
    count < 3 ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  if (isFastTriangleGraphics(g)) {
    const halfW = width * 0.5;
    const innerR = Math.max(0.5, r - halfW);
    const outerR = r + halfW;
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      if (
        cx + outerR <= minX ||
        cx - outerR >= maxX ||
        cy + outerR <= minY ||
        cy - outerR >= maxY
      ) {
        return false;
      }
      useClip =
        cx - outerR < minX || cx + outerR > maxX || cy - outerR < minY || cy + outerR > maxY;
    }
    let prevInX = cx + table[0]! * innerR;
    let prevInY = cy + table[1]! * innerR;
    let prevOutX = cx + table[0]! * outerR;
    let prevOutY = cy + table[1]! * outerR;
    const firstInX = prevInX;
    const firstInY = prevInY;
    const firstOutX = prevOutX;
    const firstOutY = prevOutY;
    if (useClip) {
      let styled = skipFillStyle;
      let drewAny = false;
      for (let i = 1; i < count; i += 1) {
        const ux = table[i * 2]!;
        const uy = table[i * 2 + 1]!;
        const inX = cx + ux * innerR;
        const inY = cy + uy * innerR;
        const outX = cx + ux * outerR;
        const outY = cy + uy * outerR;
        if (
          fillClippedStyledTriangleWebGL(
            g,
            prevInX,
            prevInY,
            prevOutX,
            prevOutY,
            outX,
            outY,
            minX,
            maxX,
            minY,
            maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
        if (
          fillClippedStyledTriangleWebGL(
            g,
            prevInX,
            prevInY,
            outX,
            outY,
            inX,
            inY,
            minX,
            maxX,
            minY,
            maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
        prevInX = inX;
        prevInY = inY;
        prevOutX = outX;
        prevOutY = outY;
      }
      if (
        fillClippedStyledTriangleWebGL(
          g,
          prevInX,
          prevInY,
          prevOutX,
          prevOutY,
          firstOutX,
          firstOutY,
          minX,
          maxX,
          minY,
          maxY,
          color,
          alpha,
          styled,
        )
      ) {
        styled = true;
        drewAny = true;
      }
      if (
        fillClippedStyledTriangleWebGL(
          g,
          prevInX,
          prevInY,
          firstOutX,
          firstOutY,
          firstInX,
          firstInY,
          minX,
          maxX,
          minY,
          maxY,
          color,
          alpha,
          styled,
        )
      ) {
        drewAny = true;
      }
      return drewAny;
    }
    if (!skipFillStyle) {
      g.fillStyle(color, alpha);
    }
    for (let i = 1; i < count; i += 1) {
      const ux = table[i * 2]!;
      const uy = table[i * 2 + 1]!;
      const inX = cx + ux * innerR;
      const inY = cy + uy * innerR;
      const outX = cx + ux * outerR;
      const outY = cy + uy * outerR;
      if (
        !tryFillQuadFastBatch(
          g,
          prevInX,
          prevInY,
          prevOutX,
          prevOutY,
          outX,
          outY,
          inX,
          inY,
        )
      ) {
        g.fillTriangle(prevInX, prevInY, prevOutX, prevOutY, outX, outY);
        g.fillTriangle(prevInX, prevInY, outX, outY, inX, inY);
      }
      prevInX = inX;
      prevInY = inY;
      prevOutX = outX;
      prevOutY = outY;
    }
    if (
      !tryFillQuadFastBatch(
        g,
        prevInX,
        prevInY,
        prevOutX,
        prevOutY,
        firstOutX,
        firstOutY,
        firstInX,
        firstInY,
      )
    ) {
      g.fillTriangle(prevInX, prevInY, prevOutX, prevOutY, firstOutX, firstOutY);
      g.fillTriangle(prevInX, prevInY, firstOutX, firstOutY, firstInX, firstInY);
    }
    return true;
  }
  if (clipBounds !== undefined) {
    const halfW = width * 0.5;
    const innerR = Math.max(0.5, r - halfW);
    const outerR = r + halfW;
    const minX = clipBounds.minX;
    const maxX = clipBounds.maxX;
    const minY = clipBounds.minY;
    const maxY = clipBounds.maxY;
    if (cx + outerR <= minX || cx - outerR >= maxX || cy + outerR <= minY || cy - outerR >= maxY) {
      return false;
    }
    let prevInX = cx + table[0]! * innerR;
    let prevInY = cy + table[1]! * innerR;
    let prevOutX = cx + table[0]! * outerR;
    let prevOutY = cy + table[1]! * outerR;
    const firstInX = prevInX;
    const firstInY = prevInY;
    const firstOutX = prevOutX;
    const firstOutY = prevOutY;
    let styled = skipFillStyle;
    let drewAny = false;
    for (let i = 1; i < count; i += 1) {
      const ux = table[i * 2]!;
      const uy = table[i * 2 + 1]!;
      const inX = cx + ux * innerR;
      const inY = cy + uy * innerR;
      const outX = cx + ux * outerR;
      const outY = cy + uy * outerR;
      if (
        fillClippedStyledQuadCanvas2D(
          g,
          prevInX,
          prevInY,
          prevOutX,
          prevOutY,
          outX,
          outY,
          inX,
          inY,
          minX,
          maxX,
          minY,
          maxY,
          color,
          alpha,
          styled,
        )
      ) {
        styled = true;
        drewAny = true;
      }
      prevInX = inX;
      prevInY = inY;
      prevOutX = outX;
      prevOutY = outY;
    }
    if (
      fillClippedStyledQuadCanvas2D(
        g,
        prevInX,
        prevInY,
        prevOutX,
        prevOutY,
        firstOutX,
        firstOutY,
        firstInX,
        firstInY,
        minX,
        maxX,
        minY,
        maxY,
        color,
        alpha,
        styled,
      )
    ) {
      styled = true;
      drewAny = true;
    }
    return drewAny;
  }
  const halfW = width * 0.5;
  const innerR = Math.max(0.5, r - halfW);
  const outerR = r + halfW;
  let prevInX = cx + table[0]! * innerR;
  let prevInY = cy + table[1]! * innerR;
  let prevOutX = cx + table[0]! * outerR;
  let prevOutY = cy + table[1]! * outerR;
  const firstInX = prevInX;
  const firstInY = prevInY;
  const firstOutX = prevOutX;
  const firstOutY = prevOutY;
  if (!skipFillStyle) {
    g.fillStyle(color, alpha);
  }
  for (let i = 1; i < count; i += 1) {
    const ux = table[i * 2]!;
    const uy = table[i * 2 + 1]!;
    const inX = cx + ux * innerR;
    const inY = cy + uy * innerR;
    const outX = cx + ux * outerR;
    const outY = cy + uy * outerR;
    g.beginPath();
    g.moveTo(prevInX, prevInY);
    g.lineTo(prevOutX, prevOutY);
    g.lineTo(outX, outY);
    g.lineTo(inX, inY);
    g.closePath?.();
    g.fillPath?.();
    prevInX = inX;
    prevInY = inY;
    prevOutX = outX;
    prevOutY = outY;
  }
  g.beginPath();
  g.moveTo(prevInX, prevInY);
  g.lineTo(prevOutX, prevOutY);
  g.lineTo(firstOutX, firstOutY);
  g.lineTo(firstInX, firstInY);
  g.closePath?.();
  g.fillPath?.();
  return true;
}

function drawOpenArcFast(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  table: Float32Array,
  width: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  skipFillStyle = false,
): boolean {
  const count = table.length >> 1;
  if (
    count < 2 ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  const halfW = width * 0.5;
  const innerR = Math.max(0.5, r - halfW);
  const outerR = r + halfW;
  if (isFastTriangleGraphics(g)) {
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      if (
        cx + outerR <= minX ||
        cx - outerR >= maxX ||
        cy + outerR <= minY ||
        cy - outerR >= maxY
      ) {
        return false;
      }
      useClip =
        cx - outerR < minX || cx + outerR > maxX || cy - outerR < minY || cy + outerR > maxY;
    }
    let prevInX = cx + table[0]! * innerR;
    let prevInY = cy + table[1]! * innerR;
    let prevOutX = cx + table[0]! * outerR;
    let prevOutY = cy + table[1]! * outerR;
    if (useClip) {
      let styled = skipFillStyle;
      let drewAny = false;
      for (let i = 1; i < count; i += 1) {
        const ux = table[i * 2]!;
        const uy = table[i * 2 + 1]!;
        const inX = cx + ux * innerR;
        const inY = cy + uy * innerR;
        const outX = cx + ux * outerR;
        const outY = cy + uy * outerR;
        if (
          fillClippedStyledTriangleWebGL(
            g,
            prevInX,
            prevInY,
            prevOutX,
            prevOutY,
            outX,
            outY,
            minX,
            maxX,
            minY,
            maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
        if (
          fillClippedStyledTriangleWebGL(
            g,
            prevInX,
            prevInY,
            outX,
            outY,
            inX,
            inY,
            minX,
            maxX,
            minY,
            maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
        prevInX = inX;
        prevInY = inY;
        prevOutX = outX;
        prevOutY = outY;
      }
      return drewAny;
    }
    if (!skipFillStyle) {
      g.fillStyle(color, alpha);
    }
    for (let i = 1; i < count; i += 1) {
      const ux = table[i * 2]!;
      const uy = table[i * 2 + 1]!;
      const inX = cx + ux * innerR;
      const inY = cy + uy * innerR;
      const outX = cx + ux * outerR;
      const outY = cy + uy * outerR;
      if (
        !tryFillQuadFastBatch(
          g,
          prevInX,
          prevInY,
          prevOutX,
          prevOutY,
          outX,
          outY,
          inX,
          inY,
        )
      ) {
        g.fillTriangle(prevInX, prevInY, prevOutX, prevOutY, outX, outY);
        g.fillTriangle(prevInX, prevInY, outX, outY, inX, inY);
      }
      prevInX = inX;
      prevInY = inY;
      prevOutX = outX;
      prevOutY = outY;
    }
    return true;
  }
  if (clipBounds !== undefined) {
    const minX = clipBounds.minX;
    const maxX = clipBounds.maxX;
    const minY = clipBounds.minY;
    const maxY = clipBounds.maxY;
    if (cx + outerR <= minX || cx - outerR >= maxX || cy + outerR <= minY || cy - outerR >= maxY) {
      return false;
    }
    let prevInX = cx + table[0]! * innerR;
    let prevInY = cy + table[1]! * innerR;
    let prevOutX = cx + table[0]! * outerR;
    let prevOutY = cy + table[1]! * outerR;
    let styled = skipFillStyle;
    let drewAny = false;
    for (let i = 1; i < count; i += 1) {
      const ux = table[i * 2]!;
      const uy = table[i * 2 + 1]!;
      const inX = cx + ux * innerR;
      const inY = cy + uy * innerR;
      const outX = cx + ux * outerR;
      const outY = cy + uy * outerR;
      if (
        fillClippedStyledQuadCanvas2D(
          g,
          prevInX,
          prevInY,
          prevOutX,
          prevOutY,
          outX,
          outY,
          inX,
          inY,
          minX,
          maxX,
          minY,
          maxY,
          color,
          alpha,
          styled,
        )
      ) {
        styled = true;
        drewAny = true;
      }
      prevInX = inX;
      prevInY = inY;
      prevOutX = outX;
      prevOutY = outY;
    }
    return drewAny;
  }
  let prevInX = cx + table[0]! * innerR;
  let prevInY = cy + table[1]! * innerR;
  let prevOutX = cx + table[0]! * outerR;
  let prevOutY = cy + table[1]! * outerR;
  if (!skipFillStyle) {
    g.fillStyle(color, alpha);
  }
  for (let i = 1; i < count; i += 1) {
    const ux = table[i * 2]!;
    const uy = table[i * 2 + 1]!;
    const inX = cx + ux * innerR;
    const inY = cy + uy * innerR;
    const outX = cx + ux * outerR;
    const outY = cy + uy * outerR;
    g.beginPath();
    g.moveTo(prevInX, prevInY);
    g.lineTo(prevOutX, prevOutY);
    g.lineTo(outX, outY);
    g.lineTo(inX, inY);
    g.closePath?.();
    g.fillPath?.();
    prevInX = inX;
    prevInY = inY;
    prevOutX = outX;
    prevOutY = outY;
  }
  return true;
}

function fillStyledDiskFast(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  table: Float32Array,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  alreadyStyled = false,
): boolean {
  const count = table.length >> 1;
  if (
    count < 3 ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  if (isFastTriangleGraphics(g)) {
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      if (cx + r <= minX || cx - r >= maxX || cy + r <= minY || cy - r >= maxY) {
        return false;
      }
      useClip = cx - r < minX || cx + r > maxX || cy - r < minY || cy + r > maxY;
    }
    let px = cx + table[0]! * r;
    let py = cy + table[1]! * r;
    const firstX = px;
    const firstY = py;
    if (useClip) {
      let styled = alreadyStyled;
      let drewAny = false;
      for (let i = 1; i < count; i += 1) {
        const nx = cx + table[i * 2]! * r;
        const ny = cy + table[i * 2 + 1]! * r;
        if (
          fillClippedStyledTriangleWebGL(
            g,
            cx,
            cy,
            px,
            py,
            nx,
            ny,
            minX,
            maxX,
            minY,
            maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
        px = nx;
        py = ny;
      }
      if (
        fillClippedStyledTriangleWebGL(
          g,
          cx,
          cy,
          px,
          py,
          firstX,
          firstY,
          minX,
          maxX,
          minY,
          maxY,
          color,
          alpha,
          styled,
        )
      ) {
        drewAny = true;
      }
      return drewAny;
    }
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    let batched = false;
    if (count * 2 <= CANVAS_DISK_SCRATCH.length) {
      for (let i = 0; i < count; i += 1) {
        CANVAS_DISK_SCRATCH[i * 2] = cx + table[i * 2]! * r;
        CANVAS_DISK_SCRATCH[i * 2 + 1] = cy + table[i * 2 + 1]! * r;
      }
      batched = tryFillStarPolyFastBatch(g, cx, cy, CANVAS_DISK_SCRATCH, count);
    }
    if (!batched) {
      for (let i = 1; i < count; i += 1) {
        const nx = cx + table[i * 2]! * r;
        const ny = cy + table[i * 2 + 1]! * r;
        g.fillTriangle(cx, cy, px, py, nx, ny);
        px = nx;
        py = ny;
      }
      g.fillTriangle(cx, cy, px, py, firstX, firstY);
    }
    return true;
  }
  if (clipBounds !== undefined) {
    const minX = clipBounds.minX;
    const maxX = clipBounds.maxX;
    const minY = clipBounds.minY;
    const maxY = clipBounds.maxY;
    if (cx + r <= minX || cx - r >= maxX || cy + r <= minY || cy - r >= maxY) {
      return false;
    }
    if (cx - r < minX || cx + r > maxX || cy - r < minY || cy + r > maxY) {
      if (count <= 28) {
        for (let i = 0; i < count; i += 1) {
          CANVAS_DISK_SCRATCH[i * 2] = cx + table[i * 2]! * r;
          CANVAS_DISK_SCRATCH[i * 2 + 1] = cy + table[i * 2 + 1]! * r;
        }
        return fillStyledConvexPolyFast(
          g,
          CANVAS_DISK_SCRATCH,
          count,
          color,
          alpha,
          clipBounds,
          alreadyStyled,
        );
      }
      let px = cx + table[0]! * r;
      let py = cy + table[1]! * r;
      const firstX = px;
      const firstY = py;
      let styled = alreadyStyled;
      let drewAny = false;
      for (let i = 1; i < count; i += 1) {
        const nx = cx + table[i * 2]! * r;
        const ny = cy + table[i * 2 + 1]! * r;
        if (
          fillClippedStyledTriangleCanvas2D(
            g,
            cx,
            cy,
            px,
            py,
            nx,
            ny,
            minX,
            maxX,
            minY,
            maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
        px = nx;
        py = ny;
      }
      if (
        fillClippedStyledTriangleCanvas2D(
          g,
          cx,
          cy,
          px,
          py,
          firstX,
          firstY,
          minX,
          maxX,
          minY,
          maxY,
          color,
          alpha,
          styled,
        )
      ) {
        drewAny = true;
      }
      return drewAny;
    }
  }
  if (!alreadyStyled) {
    g.fillStyle(color, alpha);
  }
  g.beginPath();
  g.moveTo(cx + table[0]! * r, cy + table[1]! * r);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(cx + table[i * 2]! * r, cy + table[i * 2 + 1]! * r);
  }
  g.closePath?.();
  g.fillPath?.();
  return true;
}

/**
 * Writes expansion Ashling hull vertices into `out` (x0, y0, x1, y1, ...).
 * Returns vertex count if handled, or 0 to delegate back to default archetype hull logic.
 * - `slag-aegis` returns strictly convex clockwise polygons for fillConvexPolyFan.
 * - `ash-warder` returns an 8-vert strictly convex clockwise diamond beacon-altar monolith for fillConvexPolyFan.
 * - `flare-skitter` returns an 8-vert strictly convex clockwise bulbous powder-sac beetle hull (2.36r wide)
 *   for fillTriangleFan / fillConvexPolyFan, unmistakably distinct from `cinder-dart`'s slender dart wedge.
 * - `cinder-brood` returns an 8-vert strictly convex clockwise twin-incubator heavy brood hull (2.48r x 1.84r)
 *   for fillConvexPolyFan, clearly distinct from slender `fissure-husk` and armored `slag-aegis` / `ash-warder`.
 * - `kiln-ram` returns an 8-vert strictly convex clockwise blunt square-nosed anvil / battering-ram hull
 *   (`KILN_RAM_HULL_UNIT_8`, 2.36r x 2.02r, flat 1.56r front face at `+1.14r`, rear `-0.88r > -1.00r`)
 *   for fillConvexPolyFan.
 * - `scorch-hexer` returns a strictly star-shaped clockwise 11-vert tuning-fork hull around (cx, cy)
 *   for fillStarPolyFast.
 */
export function writeExpansionAshlingHullVerts(
  asher: AshlingVisualSnapshot,
  cx: number,
  cy: number,
  r: number,
  stride: number,
  out: Float64Array,
): number {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
    return 0;
  }
  const safeStride = Number.isFinite(stride) ? stride : 0;

  if (asher.kind === 'kiln-ram') {
    if (out.length < 16) {
      return 0;
    }
    // Kiln-Ram (#12): 8-vert strictly convex CW blunt anvil battering-ram hull (KILN_RAM_HULL_UNIT_8)
    // Apply subtle piston sway ONLY to side shoulders (verts 2,3,6,7) so flat rear (-0.88r) & blunt prow (+1.14r) stay rock-solid
    const sway = clamp(safeStride * 0.08, -r * 0.08, r * 0.08);
    out[0] = cx + KILN_RAM_HULL_UNIT_8[0]! * r;
    out[1] = cy + KILN_RAM_HULL_UNIT_8[1]! * r;
    out[2] = cx + KILN_RAM_HULL_UNIT_8[2]! * r;
    out[3] = cy + KILN_RAM_HULL_UNIT_8[3]! * r;
    out[4] = cx + KILN_RAM_HULL_UNIT_8[4]! * r;
    out[5] = cy + KILN_RAM_HULL_UNIT_8[5]! * r + sway;
    out[6] = cx + KILN_RAM_HULL_UNIT_8[6]! * r;
    out[7] = cy + KILN_RAM_HULL_UNIT_8[7]! * r + sway;
    out[8] = cx + KILN_RAM_HULL_UNIT_8[8]! * r;
    out[9] = cy + KILN_RAM_HULL_UNIT_8[9]! * r;
    out[10] = cx + KILN_RAM_HULL_UNIT_8[10]! * r;
    out[11] = cy + KILN_RAM_HULL_UNIT_8[11]! * r;
    out[12] = cx + KILN_RAM_HULL_UNIT_8[12]! * r;
    out[13] = cy + KILN_RAM_HULL_UNIT_8[13]! * r - sway;
    out[14] = cx + KILN_RAM_HULL_UNIT_8[14]! * r;
    out[15] = cy + KILN_RAM_HULL_UNIT_8[15]! * r - sway;
    return 8;
  }

  if (asher.kind === 'cinder-brood') {
    if (out.length < 16) {
      return 0;
    }
    // Cinder-Brood (#11): broad 8-vert strictly convex CW twin-incubator heavy brood hull (2.48r x 1.84r)
    const sway = clamp(safeStride * 0.1, -r * 0.08, r * 0.08);
    out[0] = cx - r * 0.68;
    out[1] = cy - r * 0.94;
    out[2] = cx + r * 0.68;
    out[3] = cy - r * 0.94;
    out[4] = cx + r * 1.24;
    out[5] = cy - r * 0.3 + sway;
    out[6] = cx + r * 1.18;
    out[7] = cy + r * 0.34 + sway;
    out[8] = cx + r * 0.62;
    out[9] = cy + r * 0.9;
    out[10] = cx - r * 0.62;
    out[11] = cy + r * 0.9;
    out[12] = cx - r * 1.18;
    out[13] = cy + r * 0.34 - sway;
    out[14] = cx - r * 1.24;
    out[15] = cy - r * 0.3 - sway;
    return 8;
  }

  if (asher.kind === 'flare-skitter') {
    if (out.length < 16) {
      return 0;
    }
    // Flare-Skitter (#10): wide 8-vert strictly convex CW bulbous powder-sac beetle silhouette (2.36r x 1.78r)
    const sway = clamp(safeStride * 0.12, -r * 0.08, r * 0.08);
    out[0] = cx - r * 0.34;
    out[1] = cy - r * 0.92;
    out[2] = cx + r * 0.34;
    out[3] = cy - r * 0.92;
    out[4] = cx + r * 1.08;
    out[5] = cy - r * 0.44 + sway;
    out[6] = cx + r * 1.18;
    out[7] = cy + r * 0.2 + sway;
    out[8] = cx + r * 0.56;
    out[9] = cy + r * 0.86;
    out[10] = cx - r * 0.56;
    out[11] = cy + r * 0.86;
    out[12] = cx - r * 1.18;
    out[13] = cy + r * 0.2 - sway;
    out[14] = cx - r * 1.08;
    out[15] = cy - r * 0.44 - sway;
    return 8;
  }

  if (asher.kind === 'ash-warder') {
    if (out.length < 16) {
      return 0;
    }
    // Ash-Warder (#9): tall faceted 8-vert strictly convex CW diamond beacon-altar monolith (1.88r x 2.06r)
    const sway = clamp(safeStride * 0.14, -r * 0.12, r * 0.12);
    out[0] = cx;
    out[1] = cy - r * 0.94;
    out[2] = cx + r * 0.62;
    out[3] = cy - r * 0.66;
    out[4] = cx + r * 0.94;
    out[5] = cy - r * 0.12 + sway;
    out[6] = cx + r * 0.72;
    out[7] = cy + r * 0.56;
    out[8] = cx;
    out[9] = cy + r * 1.12;
    out[10] = cx - r * 0.72;
    out[11] = cy + r * 0.56;
    out[12] = cx - r * 0.94;
    out[13] = cy - r * 0.12 - sway;
    out[14] = cx - r * 0.62;
    out[15] = cy - r * 0.66;
    return 8;
  }

  if (asher.kind === 'scorch-hexer') {
    if (out.length < 22) {
      return 0;
    }
    // Scorch-Hexer: narrow elongated triple-prong tuning-fork silhouette (1.44r x 2.16r, 11 star-CW verts)
    out[0] = cx - r * 0.5;
    out[1] = cy - r * 0.96;
    out[2] = cx + r * 0.5;
    out[3] = cy - r * 0.96;
    out[4] = cx + r * 0.72;
    out[5] = cy - r * 0.26 + safeStride * 0.3;
    out[6] = cx + r * 0.68;
    out[7] = cy + r * 0.42;
    out[8] = cx + r * 0.56;
    out[9] = cy + r * 1.08;
    out[10] = cx + r * 0.26;
    out[11] = cy + r * 0.64;
    out[12] = cx;
    out[13] = cy + r * 1.2;
    out[14] = cx - r * 0.26;
    out[15] = cy + r * 0.64;
    out[16] = cx - r * 0.56;
    out[17] = cy + r * 1.08;
    out[18] = cx - r * 0.68;
    out[19] = cy + r * 0.42;
    out[20] = cx - r * 0.72;
    out[21] = cy - r * 0.26 - safeStride * 0.3;
    return 11;
  }

  if (asher.kind !== 'slag-aegis') {
    return 0;
  }

  if (asher.shield > 0) {
    if (out.length < 12) {
      return 0;
    }
    // Shielded Slag-Aegis: broad flat-prow hexagonal bastion chassis (width = 2.40r, 6 strictly convex clockwise verts)
    out[0] = cx - r * 0.92;
    out[1] = cy - r * 0.86;
    out[2] = cx + r * 0.92;
    out[3] = cy - r * 0.86;
    out[4] = cx + r * 1.2;
    out[5] = cy - r * 0.16 + safeStride * 0.18;
    out[6] = cx + r * 0.96;
    out[7] = cy + r * 0.82;
    out[8] = cx - r * 0.96;
    out[9] = cy + r * 0.82;
    out[10] = cx - r * 1.2;
    out[11] = cy - r * 0.16 - safeStride * 0.18;
    return 6;
  }

  if (out.length < 16) {
    return 0;
  }

  // Unshielded Slag-Aegis: dramatically contracted fragile inner endoskeleton (8 convex verts)
  out[0] = cx;
  out[1] = cy - r * 0.84;
  out[2] = cx + r * 0.48;
  out[3] = cy - r * 0.68;
  out[4] = cx + r * 0.72;
  out[5] = cy - r * 0.16 + safeStride * 0.3;
  out[6] = cx + r * 0.58;
  out[7] = cy + r * 0.42 + safeStride * 0.2;
  out[8] = cx;
  out[9] = cy + r * 0.92;
  out[10] = cx - r * 0.58;
  out[11] = cy + r * 0.42 - safeStride * 0.2;
  out[12] = cx - r * 0.72;
  out[13] = cy - r * 0.16 - safeStride * 0.3;
  out[14] = cx - r * 0.48;
  out[15] = cy - r * 0.68;
  return 8;
}

/**
 * Pure read-only low-shield imminent-shatter predicate for `#7 slag-aegis`:
 * returns `true` iff `0 < shield && maxShield > 0 && shield / maxShield <= 0.30`
 * (and `kind === 'slag-aegis'` when `kind` is provided).
 */
export function isSlagAegisShieldCracking(
  asher: Pick<AshlingVisualSnapshot, 'shield' | 'maxShield'> & { readonly kind?: string },
): boolean {
  if (asher.kind !== undefined && asher.kind !== 'slag-aegis') {
    return false;
  }
  const shield = asher.shield;
  const maxShield = asher.maxShield;
  return (
    Number.isFinite(shield) &&
    Number.isFinite(maxShield) &&
    maxShield > 0 &&
    shield > 0 &&
    shield / maxShield <= SLAG_AEGIS_SHIELD_CRACK_RATIO
  );
}

function fillStyledThickLineQuadFast(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: number,
  alpha: number,
  clipBounds: TurretClipBounds | undefined,
  alreadyStyled: boolean,
): boolean {
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (!(lenSq > 1e-9)) {
    return false;
  }
  const invLen = (width * 0.5) / Math.sqrt(lenSq);
  const nx = -dy * invLen;
  const ny = dx * invLen;
  return fillStyledQuadFast(
    g,
    x0 + nx,
    y0 + ny,
    x1 + nx,
    y1 + ny,
    x1 - nx,
    y1 - ny,
    x0 - nx,
    y0 - ny,
    color,
    alpha,
    clipBounds,
    alreadyStyled,
  );
}

/**
 * Draws full-detail Slag-Aegis armor overlay:
 * - Shielded (shield > 0): twin forged iron flank bastion clamps + twin vertical gold bastion stripes +
 *   bold warm-gold ocular visors + broad flat-chamfered 6-segment siege-barricade prow wall (width = 2.72r,
 *   30 overlay triangles healthy: 12 dark-steel + 12 cyan energy bevel + 6 gold barricade bolts;
 *   34 overlay triangles <= 38 when low-shield cracking <= 30%: +4 tris for twin warm-amber diagonal stress fractures
 *   strictly inside the dark-steel barricade backing with 0.00px overlap against bolts, cyan bevel, visors, or bars).
 * - Unshielded (shield <= 0): exposed dark furnace cavity + < 1.7 Hz pulsing warm-gold fragile core
 *   + jagged broken-armor flank cracks + slender visors (strictly ZERO 0x67e8f9 triangles).
 */
export function drawSlagAegisDetailOverlay(
  g: AshlingVisualGraphicsLike,
  asher: AshlingVisualSnapshot,
  cx: number,
  cy: number,
  r: number,
  stride: number,
  flashVisible: boolean,
  flashIntensity: number,
  visualTimeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
): void {
  if (!Number.isFinite(r) || r <= 0 || !Number.isFinite(cx) || !Number.isFinite(cy)) {
    return;
  }
  const safeStride = Number.isFinite(stride) ? stride : 0;
  if (clipBounds !== undefined) {
    if (hasInvalidClipBounds(clipBounds)) {
      return;
    }
    const reachX = r * 1.5 + 10;
    const reachY = r * 1.3 + Math.abs(safeStride) * 0.2 + 10;
    if (
      cx + reachX <= clipBounds.minX ||
      cx - reachX >= clipBounds.maxX ||
      cy + reachY <= clipBounds.minY ||
      cy - reachY >= clipBounds.maxY
    ) {
      return;
    }
  }

  if (asher.shield > 0) {
    const shieldFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
    const shieldRimColor =
      shieldFlash > 0
        ? lerpColorHex(SHIELD_SHATTER_STEADY_EDGE_COLOR, SHIELD_SHATTER_FLASH_EDGE_COLOR, shieldFlash)
        : SHIELD_SHATTER_STEADY_EDGE_COLOR;
    const shieldRimAlpha = 0.88 + 0.07 * shieldFlash;
    const shieldStudColor =
      shieldFlash > 0
        ? lerpColorHex(SLAG_AEGIS_CORE_STEADY_OUTER, SLAG_AEGIS_CORE_FLASH_OUTER, shieldFlash)
        : SLAG_AEGIS_CORE_STEADY_OUTER;
    const shieldStudAlpha = 0.9 + 0.06 * shieldFlash;

    // 1. Twin forged iron flank bastion clamps (2 clean lazy fillRect pairs, zero orphan fillStyle)
    const clampW = r * 0.3;
    const clampH = r * 0.82;
    const leftClampX = cx - r * 1.24;
    const leftClampY = cy - r * 0.44 - safeStride * 0.18;
    const rightClampX = cx + r * 0.94;
    const rightClampY = cy - r * 0.44 + safeStride * 0.18;
    let clampBackStyled = false;
    clampBackStyled =
      fillStyledClippedRectFast(
        g,
        leftClampX - 1.4,
        leftClampY - 1.4,
        clampW + 2.8,
        clampH + 2.8,
        0x1e293b,
        1,
        clipBounds,
        clampBackStyled,
      ) || clampBackStyled;
    fillStyledClippedRectFast(
      g,
      rightClampX - 1.4,
      rightClampY - 1.4,
      clampW + 2.8,
      clampH + 2.8,
      0x1e293b,
      1,
      clipBounds,
      clampBackStyled,
    );
    let clampPlateStyled = false;
    clampPlateStyled =
      fillStyledClippedRectFast(
        g,
        leftClampX,
        leftClampY,
        clampW,
        clampH,
        0x475569,
        0.96,
        clipBounds,
        clampPlateStyled,
      ) || clampPlateStyled;
    fillStyledClippedRectFast(
      g,
      rightClampX,
      rightClampY,
      clampW,
      clampH,
      0x475569,
      0.96,
      clipBounds,
      clampPlateStyled,
    );

    // 2. Twin vertical gold bastion stripes (unmistakable dorsal signature vs slag-carapace)
    const stripeW = Math.max(2.6, r * 0.14);
    const stripeH = r * 0.88;
    let stripeStyled = false;
    stripeStyled =
      fillStyledClippedRectFast(
        g,
        cx - r * 0.56,
        cy - r * 0.66,
        stripeW,
        stripeH,
        shieldStudColor,
        shieldStudAlpha,
        clipBounds,
        stripeStyled,
      ) || stripeStyled;
    fillStyledClippedRectFast(
      g,
      cx + r * 0.56 - stripeW,
      cy - r * 0.66,
      stripeW,
      stripeH,
      shieldStudColor,
      shieldStudAlpha,
      clipBounds,
      stripeStyled,
    );

    // 3. Bold twin Flash-modulated warm-gold ocular visors (0xd99226 -> 0xfde68a, matching swarm_lod)
    const visorH = Math.max(3.6, r * 0.2);
    let visorStyled = false;
    visorStyled =
      fillStyledClippedRectFast(
        g,
        cx - r * 0.48,
        cy + r * 0.28,
        r * 0.36,
        visorH,
        shieldStudColor,
        1,
        clipBounds,
        visorStyled,
      ) || visorStyled;
    fillStyledClippedRectFast(
      g,
      cx + r * 0.12,
      cy + r * 0.28,
      r * 0.36,
      visorH,
      shieldStudColor,
      1,
      clipBounds,
      visorStyled,
    );

    // 4. Broad flat-chamfered 6-segment siege-barricade prow wall (width = 2.72r centerline, > 3.0r outer bevel)
    // Layer 1 (forged dark-steel wall backing 0x1e293b, extended +1.6px past 5.2px bevel outer edge): exact 12 tris strictly below cy + 0.5r
    drawBarricadeStripFast(
      g,
      cx,
      cy,
      r,
      BARRICADE_PROW_POS_7,
      BARRICADE_PROW_NORM_7,
      -4.0,
      6.8,
      0x1e293b,
      0.96,
      clipBounds,
    );
    // Layer 2 (2.8px high-contrast cyan energy front bevel #5ea3cc -> #67e8f9): exact 12 tris strictly below cy + 0.5r
    drawBarricadeStripFast(
      g,
      cx,
      cy,
      r,
      BARRICADE_PROW_POS_7,
      BARRICADE_PROW_NORM_7,
      2.4,
      5.2,
      shieldRimColor,
      shieldRimAlpha,
      clipBounds,
    );

    // 5. Three bold diamond gold barricade bolts along the flat wide front ram face (6 tris, lazy fillStyle)
    const prowBaseY = cy + r * 1.12;
    const boltY = prowBaseY + 0.4;
    const flankBoltOffX = r * 0.68;
    let boltsStyled = false;
    boltsStyled =
      fillStyledQuadFast(
        g,
        cx,
        boltY - 3.4,
        cx + 3.4,
        boltY,
        cx,
        boltY + 3.4,
        cx - 3.4,
        boltY,
        shieldStudColor,
        shieldStudAlpha,
        clipBounds,
        boltsStyled,
      ) || boltsStyled;
    boltsStyled =
      fillStyledQuadFast(
        g,
        cx - flankBoltOffX,
        boltY - 2.5,
        cx - flankBoltOffX + 2.5,
        boltY,
        cx - flankBoltOffX,
        boltY + 2.5,
        cx - flankBoltOffX - 2.5,
        boltY,
        shieldStudColor,
        shieldStudAlpha,
        clipBounds,
        boltsStyled,
      ) || boltsStyled;
    boltsStyled =
      fillStyledQuadFast(
        g,
        cx + flankBoltOffX,
        boltY - 2.5,
        cx + flankBoltOffX + 2.5,
        boltY,
        cx + flankBoltOffX,
        boltY + 2.5,
        cx + flankBoltOffX - 2.5,
        boltY,
        shieldStudColor,
        shieldStudAlpha,
        clipBounds,
        boltsStyled,
      ) || boltsStyled;

    // 6. [Commit 35BB] Low-shield imminent-shatter fracture cue (<= 30% shield):
    //    Twin symmetric warm-amber diagonal stress fractures (+4 tris, total 34 <= 38) strictly inside the
    //    0x1e293b dark-steel barricade backing between the center & flank bolts and strictly above the cyan bevel.
    if (isSlagAegisShieldCracking(asher)) {
      const timeSec = Number.isFinite(visualTimeMs) ? visualTimeMs * 0.001 : 0;
      const crackPulse01 =
        shieldFlash > 0 && !reducedMotion
          ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ)
          : 0;
      const crackColor =
        shieldFlash > 0
          ? lerpColorHex(
              SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX,
              SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX,
              shieldFlash,
            )
          : SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX;
      const crackAlpha = clamp(0.9 + (0.05 + 0.04 * crackPulse01) * shieldFlash, 0.9, 0.99);
      const crackW = 1.7 + 0.3 * crackPulse01 * shieldFlash;
      const compactCrack = r < 12.2;
      const crackTopY = prowBaseY - (compactCrack ? 2.8 : 2.6);
      const crackBotY = compactCrack ? prowBaseY - 1.4 : prowBaseY + 1.0;
      const crackOuterX = compactCrack
        ? r * 0.46
        : Math.max(4.45, Math.min(r * 0.46, r * 0.68 - 3.65));
      const crackInnerX = compactCrack
        ? r * 0.28
        : Math.min(crackOuterX, Math.max(r * 0.28, 4.45));
      let crackStyled =
        boltsStyled &&
        crackColor === shieldStudColor &&
        Math.abs(crackAlpha - shieldStudAlpha) < 1e-9;
      crackStyled =
        fillStyledThickLineQuadFast(
          g,
          cx - crackOuterX,
          crackTopY,
          cx - crackInnerX,
          crackBotY,
          crackW,
          crackColor,
          crackAlpha,
          clipBounds,
          crackStyled,
        ) || crackStyled;
      fillStyledThickLineQuadFast(
        g,
        cx + crackOuterX,
        crackTopY,
        cx + crackInnerX,
        crackBotY,
        crackW,
        crackColor,
        crackAlpha,
        clipBounds,
        crackStyled,
      );
    }
    return;
  }

  // Unshielded (shield <= 0): slender exposed inner furnace frame + pulsing warm-gold fragile core
  // Strictly ZERO 0x67e8f9 primitives so broken-shield state reads unmistakably vulnerable.
  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const timeSec = Number.isFinite(visualTimeMs) ? visualTimeMs * 0.001 : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * SLAG_AEGIS_CORE_PULSE_HZ)
      : 0;

  // Track the most recently emitted fillStyle dynamically so clipped-out sub-parts emit
  // 0 orphan fillStyle calls AND skipped intermediate steps never cause consecutive duplicate fillStyle calls.
  let lastFillColor = 0;
  let lastFillAlpha = -1;
  let lastFillKnown = false;

  // Exposed dark furnace cavity inside slender hull
  POLY_SCRATCH[0] = cx;
  POLY_SCRATCH[1] = cy - r * 0.56;
  POLY_SCRATCH[2] = cx + r * 0.44;
  POLY_SCRATCH[3] = cy - r * 0.1;
  POLY_SCRATCH[4] = cx + r * 0.34;
  POLY_SCRATCH[5] = cy + r * 0.32;
  POLY_SCRATCH[6] = cx;
  POLY_SCRATCH[7] = cy + r * 0.56;
  POLY_SCRATCH[8] = cx - r * 0.34;
  POLY_SCRATCH[9] = cy + r * 0.32;
  POLY_SCRATCH[10] = cx - r * 0.44;
  POLY_SCRATCH[11] = cy - r * 0.1;
  if (fillStyledConvexPolyFast(g, POLY_SCRATCH, 6, 0x1b1412, 0.96, clipBounds, false)) {
    lastFillColor = 0x1b1412;
    lastFillAlpha = 0.96;
    lastFillKnown = true;
  }

  // Pulsing warm-gold fragile core (WCAG >= 5.0:1 vs #25282f, steady Flash-OFF, strictly monotonic 0/25/50/100%)
  const coreOuterColor =
    effFlash > 0
      ? lerpColorHex(
          SLAG_AEGIS_CORE_STEADY_OUTER,
          SLAG_AEGIS_CORE_FLASH_OUTER,
          effFlash * (0.55 + 0.45 * pulse01),
        )
      : SLAG_AEGIS_CORE_STEADY_OUTER;
  const coreOuterAlpha = clamp(0.9 + 0.08 * effFlash, 0, 0.98);
  const coreInnerColor =
    effFlash > 0
      ? lerpColorHex(SLAG_AEGIS_CORE_STEADY_INNER, SLAG_AEGIS_CORE_FLASH_INNER, effFlash)
      : SLAG_AEGIS_CORE_STEADY_INNER;
  const coreInnerAlpha = clamp(0.86 + 0.12 * effFlash, 0, 0.98);
  const coreScale = 1 + (0.04 + 0.1 * pulse01) * effFlash;
  const coreR = Math.max(3.8, r * 0.26) * coreScale;

  if (
    fillStyledDiskFast(
      g,
      cx,
      cy - r * 0.04,
      coreR,
      CORE_DISK_UNIT_8,
      coreOuterColor,
      coreOuterAlpha,
      clipBounds,
      lastFillKnown &&
        lastFillColor === coreOuterColor &&
        Math.abs(lastFillAlpha - coreOuterAlpha) < 1e-9,
    )
  ) {
    lastFillColor = coreOuterColor;
    lastFillAlpha = coreOuterAlpha;
    lastFillKnown = true;
  }
  if (
    fillStyledDiskFast(
      g,
      cx,
      cy - r * 0.04,
      coreR * 0.52,
      CORE_DISK_UNIT_8,
      coreInnerColor,
      coreInnerAlpha,
      clipBounds,
      lastFillKnown &&
        lastFillColor === coreInnerColor &&
        Math.abs(lastFillAlpha - coreInnerAlpha) < 1e-9,
    )
  ) {
    lastFillColor = coreInnerColor;
    lastFillAlpha = coreInnerAlpha;
    lastFillKnown = true;
  }

  // Bilateral jagged armor-shatter fracture lines along exposed flanks (batched lazy fillStyle: 4 -> 1; 0 orphan/dup on WebGL & Canvas2D)
  const crackColor =
    effFlash > 0
      ? lerpColorHex(SLAG_AEGIS_CORE_STEADY_OUTER, SLAG_AEGIS_CORE_FLASH_OUTER, effFlash)
      : SLAG_AEGIS_CORE_STEADY_OUTER;
  const crackAlpha = clamp(0.88 + 0.08 * effFlash, 0, 0.96);
  let crackStyled =
    lastFillKnown && lastFillColor === crackColor && Math.abs(lastFillAlpha - crackAlpha) < 1e-9;
  // Left jagged fracture
  if (
    fillStyledThickSegmentFast(
      g,
      cx - r * 0.62,
      cy - r * 0.24,
      cx - r * 0.38,
      cy - r * 0.04,
      1.8,
      crackColor,
      crackAlpha,
      clipBounds,
      crackStyled,
    )
  ) {
    crackStyled = true;
    lastFillColor = crackColor;
    lastFillAlpha = crackAlpha;
    lastFillKnown = true;
  }
  if (
    fillStyledThickSegmentFast(
      g,
      cx - r * 0.38,
      cy - r * 0.04,
      cx - r * 0.54,
      cy + r * 0.24,
      1.8,
      crackColor,
      crackAlpha,
      clipBounds,
      crackStyled,
    )
  ) {
    crackStyled = true;
    lastFillColor = crackColor;
    lastFillAlpha = crackAlpha;
    lastFillKnown = true;
  }
  // Right jagged fracture
  if (
    fillStyledThickSegmentFast(
      g,
      cx + r * 0.62,
      cy - r * 0.24,
      cx + r * 0.38,
      cy - r * 0.04,
      1.8,
      crackColor,
      crackAlpha,
      clipBounds,
      crackStyled,
    )
  ) {
    crackStyled = true;
    lastFillColor = crackColor;
    lastFillAlpha = crackAlpha;
    lastFillKnown = true;
  }
  if (
    fillStyledThickSegmentFast(
      g,
      cx + r * 0.38,
      cy - r * 0.04,
      cx + r * 0.54,
      cy + r * 0.24,
      1.8,
      crackColor,
      crackAlpha,
      clipBounds,
      crackStyled,
    )
  ) {
    crackStyled = true;
    lastFillColor = crackColor;
    lastFillAlpha = crackAlpha;
    lastFillKnown = true;
  }

  // Slender exposed Flash-modulated warm-gold twin ocular slits (matching swarm_lod 0xd99226 -> 0xfde68a)
  const outerVisorH = Math.max(3.0, r * 0.15);
  let outerVisorStyled =
    lastFillKnown && lastFillColor === crackColor && Math.abs(lastFillAlpha - 1) < 1e-9;
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 0.34,
      cy + r * 0.36,
      r * 0.24,
      outerVisorH,
      crackColor,
      1,
      clipBounds,
      outerVisorStyled,
    )
  ) {
    outerVisorStyled = true;
    lastFillColor = crackColor;
    lastFillAlpha = 1;
    lastFillKnown = true;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx + r * 0.1,
      cy + r * 0.36,
      r * 0.24,
      outerVisorH,
      crackColor,
      1,
      clipBounds,
      outerVisorStyled,
    )
  ) {
    outerVisorStyled = true;
    lastFillColor = crackColor;
    lastFillAlpha = 1;
    lastFillKnown = true;
  }
  const innerVisorH = Math.max(1.6, r * 0.07);
  let innerVisorStyled =
    lastFillKnown && lastFillColor === coreInnerColor && Math.abs(lastFillAlpha - 0.95) < 1e-9;
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 0.26,
      cy + r * 0.4,
      r * 0.1,
      innerVisorH,
      coreInnerColor,
      0.95,
      clipBounds,
      innerVisorStyled,
    )
  ) {
    innerVisorStyled = true;
    lastFillColor = coreInnerColor;
    lastFillAlpha = 0.95;
    lastFillKnown = true;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx + r * 0.16,
      cy + r * 0.4,
      r * 0.1,
      innerVisorH,
      coreInnerColor,
      0.95,
      clipBounds,
      innerVisorStyled,
    )
  ) {
    lastFillColor = coreInnerColor;
    lastFillAlpha = 0.95;
    lastFillKnown = true;
  }
}

/**
 * Draws a zero-GC clipped white hit-flash overlay (0xfffdf7) across Slag-Aegis's protruding
 * 2.72r flat-chamfered siege-barricade prow wall so tower-shield impacts visually flash the
 * entire shield face in unison with the hexagonal bastion chassis.
 */
export function drawSlagAegisShieldHitFlash(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  alreadyStyled = false,
): boolean {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0.01
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  return drawBarricadeStripFast(
    g,
    cx,
    cy,
    r,
    BARRICADE_PROW_POS_7,
    BARRICADE_PROW_NORM_7,
    -4.0,
    5.2,
    0xfffdf7,
    clamp01(alpha),
    clipBounds,
    alreadyStyled,
  );
}

/**
 * Draws a zero-GC clipped dark-backed (0x0d1015) + steady warm amber-ivory (0xd9b36c, WCAG >= 3.0:1 vs #25282f)
 * non-flashing hit contour along Slag-Aegis's protruding 2.72r flat-chamfered siege-barricade prow wall
 * when Flash-OFF non-flash cues are active.
 */
export function drawSlagAegisShieldNonFlashCue(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  passMode: AshlingFxPoolPassMode = 'both',
  alreadyStyled = false,
): boolean {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0.01
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  const safeAlpha = clamp01(alpha);
  let drewAny = false;
  if (passMode !== 'core') {
    if (
      drawBarricadeStripFast(
        g,
        cx,
        cy,
        r,
        BARRICADE_PROW_POS_7,
        BARRICADE_PROW_NORM_7,
        3.2,
        7.4,
        0x0d1015,
        safeAlpha * 0.72,
        clipBounds,
        alreadyStyled,
      )
    ) {
      drewAny = true;
    }
  }
  if (passMode !== 'backing') {
    if (
      drawBarricadeStripFast(
        g,
        cx,
        cy,
        r,
        BARRICADE_PROW_POS_7,
        BARRICADE_PROW_NORM_7,
        4.2,
        6.4,
        SLAG_AEGIS_NON_FLASH_CUE_HEX,
        safeAlpha,
        clipBounds,
        passMode === 'core' ? alreadyStyled : false,
      )
    ) {
      drewAny = true;
    }
  }
  return drewAny;
}

/**
 * Pure read-only approaching-to-brace ratio `[0, 1]` for `#8 scorch-hexer` as it advances
 * through the final `195px` ahead of its `stopY = defenseLineY - stopRange` firing line.
 * Returns `0` when charging (`chargeRatio > 0.01`), dead, stunned, stationary/knocked back,
 * at/past the brace line, above the approach window, or when optional pose fields are omitted
 * (preserving 100% backward-compatible bit-identical rendering for bare visual snapshots).
 */
export function computeScorchHexerApproachRatio(
  asher: AshlingVisualSnapshot,
  chargeRatio = 0,
  defenseLineY = 820,
): number {
  if (asher.kind !== 'scorch-hexer') {
    return 0;
  }
  if (!Number.isFinite(chargeRatio) || chargeRatio > 0.01) {
    return 0;
  }
  if (asher.hp !== undefined && (!Number.isFinite(asher.hp) || asher.hp <= 0)) {
    return 0;
  }
  if (
    asher.stunTicksLeft !== undefined &&
    Number.isFinite(asher.stunTicksLeft) &&
    asher.stunTicksLeft > 0
  ) {
    return 0;
  }
  const y = asher.y;
  const stopRange = asher.stopRange;
  if (
    y === undefined ||
    !Number.isFinite(y) ||
    stopRange === undefined ||
    !Number.isFinite(stopRange) ||
    stopRange <= 0 ||
    !Number.isFinite(defenseLineY)
  ) {
    return 0;
  }
  const stopY = defenseLineY - stopRange;
  if (y >= stopY - SCORCH_HEXER_APPROACH_STOP_TOLERANCE_PX) {
    // [Commit 35AV / 6bce84e5 #3] Seamless braced pre-charge hold: live `#8` entities stationed at/past
    // `stopY` while counting down `rangedCooldownTicks > 39` hold full braced thermal readiness (`1.0`)
    // right into `chargeRatio > 0.01` at `cd = 39`, eliminating the 41-tick deflation & sight-pip blackout.
    // Knocked-back (`vy < 0`), non-finite `vy`, `cd <= 39`, and bare synthetic snapshots still return `0`.
    if (
      asher.rangedCooldownTicks !== undefined &&
      Number.isFinite(asher.rangedCooldownTicks) &&
      asher.rangedCooldownTicks > SCORCH_HEXER_CHARGE_WINDOW_TICKS &&
      (asher.vy === undefined || (Number.isFinite(asher.vy) && asher.vy >= 0))
    ) {
      return 1;
    }
    return 0;
  }
  if (asher.vy !== undefined && (!Number.isFinite(asher.vy) || asher.vy <= 0)) {
    return 0;
  }
  const startY = stopY - SCORCH_HEXER_APPROACH_WINDOW_PX;
  if (y <= startY) {
    return 0;
  }
  return clamp01((y - startY) / SCORCH_HEXER_APPROACH_WINDOW_PX);
}

/**
 * Reusable zero-GC output buffer for `#8 scorch-hexer` / `E6 scorch-hexer-bastion` approaching
 * calibration sight-pip diamond coordinates and backing half-extents.
 */
export interface MutableScorchHexerSightPipGeometry {
  pipY: number;
  pipRx: number;
  pipRy: number;
  bkRx: number;
  bkRy: number;
}

const SCORCH_HEXER_PIP_SCRATCH: MutableScorchHexerSightPipGeometry = {
  pipY: 0,
  pipRx: 0,
  pipRy: 0,
  bkRx: 0,
  bkRy: 0,
};

/**
 * Pure zero-GC geometry resolver for `#8 scorch-hexer` / `E6 scorch-hexer-bastion` approaching
 * calibration sight-pip (shared by `drawScorchHexerDetailOverlay` and `AshtideScene` `swarm_lod`):
 * - Unshielded `#8` (`!isShielded`): compact forward muzzle diamond positioned strictly `>= +1.0px`
 *   ahead of BOTH full-detail hull backing `(r+3)*1.2` / hull stroke `(r+2)*1.2` / center prong backing
 *   AND `swarm_lod` hull backing `(r+3.4)*1.14` / prow stroke `(r+1.8)*1.14`, pulling in linearly as
 *   `approach` rises with zero Flash vertical jitter.
 * - Shielded `E6` (`isShielded`): compact dorsal cradle diamond centered strictly between the twin
 *   smokestacks, above the dorsal thermal sac (`cy - 0.16r - sacR`) / `swarm_lod` dorsal square,
 *   below Bulwark/Law-2 crowns & overhead HP/shield bars, and strictly clear of the preserved
 *   `r * 1.35 + 4.0` front shield arc and `botClear = 29` flipped-below bars across `r ∈ [10, 18]`.
 * - Non-negative `0.5 + 0.5 * sin` breathing (`1.00x..1.06x` at 1.6 Hz < 2.0 Hz), frozen 0 Hz under
 *   `reducedMotion` or `effFlash <= 0`.
 */
export function computeScorchHexerSightPipGeometry(
  cy: number,
  r: number,
  approach: number,
  effFlash: number,
  visualTimeMs: number,
  reducedMotion: boolean,
  isShielded: boolean,
  isSwarmLod: boolean,
  out: MutableScorchHexerSightPipGeometry = SCORCH_HEXER_PIP_SCRATCH,
): MutableScorchHexerSightPipGeometry {
  const safeApproach = clamp01(Number.isFinite(approach) ? approach : 0);
  const safeFlash = clamp01(Number.isFinite(effFlash) ? effFlash : 0);
  const timeSec = Number.isFinite(visualTimeMs) ? visualTimeMs * 0.001 : 0;
  const approachPulse =
    safeFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * SCORCH_HEXER_APPROACH_PULSE_HZ)
      : 0;
  const pipPulseScale = 1 + 0.06 * approachPulse * safeFlash;

  if (isShielded) {
    // [Commit 35AZ-R3] Shielded E6 inner dorsal smokestack targeting cradle: strictly inside dark hull fill
    // ([topBound, botBound]) with 0.00px 2D SAT overlap vs orange hull top stroke band, dorsal sac,
    // twin smokestacks, Bulwark/Law-2 crowns, overhead & flipped-below bars, and r*1.35+4.0 shield arc across r=10..18.
    const topBound = isSwarmLod ? cy - r * 0.82 : cy - r * 0.96;
    const botBound = isSwarmLod
      ? cy - r * 0.32 - Math.max(3, r * 0.34) * 0.08
      : cy - r * 0.16 - Math.max(3.8, r * 0.34) * 1.21;
    const corridorH = botBound - topBound;
    const midY = (topBound + botBound) * 0.5;
    const bkPadY = Math.min(0.85, Math.max(0.45, corridorH * 0.14));
    const bkPadX = 1.0;
    const maxRyRoom = Math.max(0.9, (corridorH - 0.45) * 0.5 - bkPadY) / 1.06;
    const baseRy = Math.min(Math.max(1.2, r * (0.075 + 0.025 * safeApproach)), maxRyRoom);
    const maxBaseRy = Math.min(Math.max(1.2, r * 0.1), maxRyRoom);
    const maxBkRy = maxBaseRy * 1.06 + bkPadY;
    const stackInnerX = r * 0.56 - Math.max(3.2, r * 0.24) * 0.5 - 1.1;
    const maxRxRoom = Math.max(1.2, (stackInnerX - 0.3 - bkPadX) / 1.06);
    const baseRx = Math.min(Math.max(1.4, r * (0.1 + 0.04 * safeApproach)), maxRxRoom);
    const travel = Math.max(0, Math.min(r * 0.015, (corridorH * 0.5 - maxBkRy - 0.15) * 0.8));
    const pipRx = baseRx * pipPulseScale;
    const pipRy = baseRy * pipPulseScale;
    out.pipY = midY - travel * (1 - safeApproach);
    out.pipRx = pipRx;
    out.pipRy = pipRy;
    out.bkRx = pipRx + bkPadX;
    out.bkRy = pipRy + bkPadY;
    return out;
  }

  // [Commit 35AZ-R2] Unshielded #8 forward muzzle sight-pip: strictly >= +1.0px ahead of BOTH
  // full-detail hull backing (r+3)*1.2 / center prong backing 1.16*r+1.0 AND swarm_lod prow stroke (r+1.8)*1.14 / backing (r+3.4)*1.14.
  const pipRx = Math.max(1.8, r * (0.12 + 0.06 * safeApproach)) * pipPulseScale;
  const pipRy = Math.max(2.0, r * (0.14 + 0.05 * safeApproach)) * pipPulseScale;
  const bkPad = 1.3;
  const maxBkRy = Math.max(2.0, r * 0.19) * 1.06 + bkPad;
  const minPipTop = cy + (r + 3) * 1.2 + 1.0;
  out.pipY = minPipTop + maxBkRy + r * 0.08 * (1 - safeApproach);
  out.pipRx = pipRx;
  out.pipRy = pipRy;
  out.bkRx = pipRx + bkPad;
  out.bkRy = pipRy + bkPad;
  return out;
}

/**
 * Pure flipped-below HP bar offset (px below `cy + r`) for UNSHIELDED `#8 scorch-hexer`,
 * guaranteeing `>= +1.5px` clearance between the forward sight-pip dark backing bottom
 * (`pipY + bkRy` at `approach -> 0.05+`, peak 1.06x) and the flipped-below HP bar rim (`cy + r + offset - 1.5`).
 */
export function computeScorchHexerUnshieldedBelowBarOffset(r: number): number {
  const safeR = Number.isFinite(r) && r > 0 ? r : 14;
  const maxBkRy = Math.max(2.0, safeR * 0.19) * 1.06 + 1.3;
  const maxBottomFromCy = (safeR + 3) * 1.2 + 1.0 + maxBkRy * 2 + safeR * 0.08;
  return Math.max(16, Math.ceil(maxBottomFromCy - safeR + 3.0));
}

/**
 * Draws full-detail Scorch-Hexer (#8) thermal overlay:
 * - Dark-iron dorsal backplate (3 tris) + twin vertical cast-iron smokestacks with approaching/charging vent lips (0 tris)
 * - Triple-prong tuning-fork thermal conduits (Pass-0 0x0d1015 @ 0.84 dark contour backing + Pass-1 colored prongs => 6 backing + 6 colored tris)
 * - Expanding dorsal thermal sac (12 tris, 1.0x -> 1.16x approaching, 1.0x -> 1.48x during 0.65s charge; strictly steady at Flash-OFF idle)
 * - Approaching-to-brace 2-Pass dark-backed calibration sight-pip diamond ONLY while approach > 0.05 & charge <= 0.01 (+2 backing + 2 colored tris => 23 colored <= 34, 31 total approaching; unshielded forward muzzle ahead of prow/prong, shielded E6 dorsal smokestack cradle)
 * - Charging convergence ring around muzzle ONLY while chargeRatio > 0.01 (+12 backing + 12 colored tris => 33 colored <= 34, 51 total charging)
 * - Forward glowing twin thermal eyes (0 tris)
 * Total: 27 tris idle (21 colored + 6 backing) / 31 tris approaching (23 colored + 8 backing) / 51 tris charging (33 colored + 18 backing), zero strokePath, WCAG >= 3.05:1, monotonic 0..100%, clipped via clipBounds.
 */
export function drawScorchHexerDetailOverlay(
  g: AshlingVisualGraphicsLike,
  asher: AshlingVisualSnapshot,
  cx: number,
  cy: number,
  r: number,
  stride: number,
  chargeRatio: number,
  flashVisible: boolean,
  flashIntensity: number,
  visualTimeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
  defenseLineY = 820,
): void {
  if (!Number.isFinite(r) || r <= 0 || !Number.isFinite(cx) || !Number.isFinite(cy)) {
    return;
  }
  const safeStride = Number.isFinite(stride) ? stride : 0;
  if (clipBounds !== undefined) {
    if (hasInvalidClipBounds(clipBounds)) {
      return;
    }
    const reachX = r * 1.1 + 8;
    const reachY = r * 2.0 + Math.abs(safeStride) * 0.15 + 14;
    if (
      cx + reachX <= clipBounds.minX ||
      cx - reachX >= clipBounds.maxX ||
      cy + reachY <= clipBounds.minY ||
      cy - reachY >= clipBounds.maxY
    ) {
      return;
    }
  }
  const charge = clamp01(Number.isFinite(chargeRatio) ? chargeRatio : 0);
  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const rawApproach = computeScorchHexerApproachRatio(asher, charge, defenseLineY);
  const approach = rawApproach > SCORCH_HEXER_APPROACH_MIN_RATIO ? rawApproach : 0;
  const timeSec = Number.isFinite(visualTimeMs) ? visualTimeMs * 0.001 : 0;
  let pipY = 0;
  let pipRx = 0;
  let pipRy = 0;
  let pipBkRx = 0;
  let pipBkRy = 0;
  if (approach > 0) {
    const isShieldedHexer = Number.isFinite(asher.shield) && asher.shield > 0;
    const pipGeom = computeScorchHexerSightPipGeometry(
      cy,
      r,
      approach,
      effFlash,
      visualTimeMs,
      reducedMotion,
      isShieldedHexer,
      false,
      SCORCH_HEXER_PIP_SCRATCH,
    );
    pipY = pipGeom.pipY;
    pipRx = pipGeom.pipRx;
    pipRy = pipGeom.pipRy;
    pipBkRx = pipGeom.bkRx;
    pipBkRy = pipGeom.bkRy;
  }
  const outerColor =
    effFlash > 0
      ? lerpColorHex(SCORCH_HEXER_STEADY_HEX, SCORCH_HEXER_FLASH_OUTER_HEX, effFlash)
      : SCORCH_HEXER_STEADY_HEX;
  const coreColor =
    effFlash > 0
      ? lerpColorHex(SCORCH_HEXER_STEADY_HEX, SCORCH_HEXER_FLASH_CORE_HEX, effFlash)
      : SCORCH_HEXER_STEADY_HEX;

  // Track the most recently emitted fillStyle dynamically so clipped-out sub-parts emit
  // 0 orphan fillStyle calls AND skipped intermediate steps never cause consecutive duplicate fillStyle calls.
  let lastFillColor = 0;
  let lastFillAlpha = -1;
  let lastFillKnown = false;

  // 1. Dark-iron dorsal backplate (5-vert convex CW polygon => 3 tris)
  POLY_SCRATCH[0] = cx - r * 0.46;
  POLY_SCRATCH[1] = cy - r * 0.74;
  POLY_SCRATCH[2] = cx + r * 0.46;
  POLY_SCRATCH[3] = cy - r * 0.74;
  POLY_SCRATCH[4] = cx + r * 0.5;
  POLY_SCRATCH[5] = cy + r * 0.12;
  POLY_SCRATCH[6] = cx;
  POLY_SCRATCH[7] = cy + r * 0.52;
  POLY_SCRATCH[8] = cx - r * 0.5;
  POLY_SCRATCH[9] = cy + r * 0.12;
  if (fillStyledConvexPolyFast(g, POLY_SCRATCH, 5, 0x3b231e, 1, clipBounds, false)) {
    lastFillColor = 0x3b231e;
    lastFillAlpha = 1;
    lastFillKnown = true;
  }

  // 2. Twin vertical dark-iron smokestacks (pure clipped rects, 0 tris)
  const stackW = Math.max(3.2, r * 0.24);
  const stackH = r * 0.72;
  const leftStackX = cx - r * 0.56 - stackW * 0.5;
  const rightStackX = cx + r * 0.56 - stackW * 0.5;
  const leftStackY = cy - r * 0.88 - safeStride * 0.12;
  const rightStackY = cy - r * 0.88 + safeStride * 0.12;
  const ventLift = 2.0 * charge + 1.15 * approach;
  const ventLipH = 2.4 + ventLift;
  let stackBackStyled =
    lastFillKnown && lastFillColor === 0x1e1412 && Math.abs(lastFillAlpha - 1) < 1e-9;
  if (
    fillStyledClippedRectFast(
      g,
      leftStackX - 1.1,
      leftStackY - ventLift - 1.2,
      stackW + 2.2,
      stackH + ventLift + 2.4,
      0x1e1412,
      1,
      clipBounds,
      stackBackStyled,
    )
  ) {
    stackBackStyled = true;
    lastFillColor = 0x1e1412;
    lastFillAlpha = 1;
    lastFillKnown = true;
  }
  if (
    fillStyledClippedRectFast(
      g,
      rightStackX - 1.1,
      rightStackY - ventLift - 1.2,
      stackW + 2.2,
      stackH + ventLift + 2.4,
      0x1e1412,
      1,
      clipBounds,
      stackBackStyled,
    )
  ) {
    lastFillColor = 0x1e1412;
    lastFillAlpha = 1;
    lastFillKnown = true;
  }
  let stackBodyStyled =
    lastFillKnown && lastFillColor === 0x3b231e && Math.abs(lastFillAlpha - 0.96) < 1e-9;
  if (
    fillStyledClippedRectFast(
      g,
      leftStackX,
      leftStackY,
      stackW,
      stackH,
      0x3b231e,
      0.96,
      clipBounds,
      stackBodyStyled,
    )
  ) {
    stackBodyStyled = true;
    lastFillColor = 0x3b231e;
    lastFillAlpha = 0.96;
    lastFillKnown = true;
  }
  if (
    fillStyledClippedRectFast(
      g,
      rightStackX,
      rightStackY,
      stackW,
      stackH,
      0x3b231e,
      0.96,
      clipBounds,
      stackBodyStyled,
    )
  ) {
    lastFillColor = 0x3b231e;
    lastFillAlpha = 0.96;
    lastFillKnown = true;
  }
  const ventLipAlpha = 0.88 + 0.1 * effFlash;
  let stackLipStyled =
    lastFillKnown &&
    lastFillColor === outerColor &&
    Math.abs(lastFillAlpha - ventLipAlpha) < 1e-9;
  if (
    fillStyledClippedRectFast(
      g,
      leftStackX,
      leftStackY - ventLift,
      stackW,
      ventLipH,
      outerColor,
      ventLipAlpha,
      clipBounds,
      stackLipStyled,
    )
  ) {
    stackLipStyled = true;
    lastFillColor = outerColor;
    lastFillAlpha = ventLipAlpha;
    lastFillKnown = true;
  }
  if (
    fillStyledClippedRectFast(
      g,
      rightStackX,
      rightStackY - ventLift,
      stackW,
      ventLipH,
      outerColor,
      ventLipAlpha,
      clipBounds,
      stackLipStyled,
    )
  ) {
    lastFillColor = outerColor;
    lastFillAlpha = ventLipAlpha;
    lastFillKnown = true;
  }

  // 3. Triple-prong tuning-fork thermal conduits:
  //    Pass-0 batched 0x0d1015 @ 0.84 dark contour backing (+2.2px width, +1.0px coaxial tip pad => WCAG >= 3.05:1 over #464b56 & #bc8025)
  //    followed by Pass-1 colored prongs (6 backing + 6 colored tris, lazy clip-guarded fillStyle, 0 strokePath on WebGL & clipped Canvas2D)
  const sideProngW = 1.7 + 0.5 * charge;
  const centerProngW = 1.9 + 0.6 * charge;
  const sideProngAlpha = 0.88 + 0.1 * effFlash;
  const centerProngAlpha = 0.92 + 0.06 * effFlash;
  const prongUsesFillStyle = isFastTriangleGraphics(g) || clipBounds !== undefined;
  let prongBackStyled =
    prongUsesFillStyle &&
    lastFillKnown &&
    lastFillColor === 0x0d1015 &&
    Math.abs(lastFillAlpha - 0.84) < 1e-9;
  if (
    fillThickLineFast(
      g,
      cx - r * 0.48 + 0.07,
      cy + r * 0.36 - 0.8,
      cx - r * 0.54 - 0.09,
      cy + r * 1.04 + 1.0,
      sideProngW + 2.2,
      0x0d1015,
      0.84,
      clipBounds,
      prongBackStyled,
    ) &&
    prongUsesFillStyle
  ) {
    prongBackStyled = true;
    lastFillColor = 0x0d1015;
    lastFillAlpha = 0.84;
    lastFillKnown = true;
  }
  if (
    fillThickLineFast(
      g,
      cx + r * 0.48 - 0.07,
      cy + r * 0.36 - 0.8,
      cx + r * 0.54 + 0.09,
      cy + r * 1.04 + 1.0,
      sideProngW + 2.2,
      0x0d1015,
      0.84,
      clipBounds,
      prongBackStyled,
    ) &&
    prongUsesFillStyle
  ) {
    prongBackStyled = true;
    lastFillColor = 0x0d1015;
    lastFillAlpha = 0.84;
    lastFillKnown = true;
  }
  if (
    fillThickLineFast(
      g,
      cx,
      cy + r * 0.42 - 0.8,
      cx,
      cy + r * 1.16 + 1.0,
      centerProngW + 2.2,
      0x0d1015,
      0.84,
      clipBounds,
      prongBackStyled,
    ) &&
    prongUsesFillStyle
  ) {
    prongBackStyled = true;
    lastFillColor = 0x0d1015;
    lastFillAlpha = 0.84;
    lastFillKnown = true;
  }
  // [R84-F5] Emit charging convergence ring's (or approaching sight-pip's) Pass-0 0x0d1015 @ 0.84 dark contour
  // strictly before foreground prongs & dorsal sac (reusing active 0x0d1015@0.84 fillStyle; <= 34 colored tri budget)
  const chargeRingR = charge > 0.01 ? r * (0.52 - 0.2 * charge) : 0;
  const chargeRingW = charge > 0.01 ? 1.6 + 1.0 * charge : 0;
  if (charge > 0.01) {
    if (
      drawRingFast(
        g,
        cx,
        cy + r * 0.88,
        chargeRingR,
        HEX_UNIT_6,
        chargeRingW + 2.0,
        0x0d1015,
        0.84,
        clipBounds,
        lastFillKnown && lastFillColor === 0x0d1015 && Math.abs(lastFillAlpha - 0.84) < 1e-9,
      )
    ) {
      lastFillColor = 0x0d1015;
      lastFillAlpha = 0.84;
      lastFillKnown = true;
    }
  } else if (approach > 0) {
    POLY_SCRATCH[0] = cx;
    POLY_SCRATCH[1] = pipY - pipBkRy;
    POLY_SCRATCH[2] = cx + pipBkRx;
    POLY_SCRATCH[3] = pipY;
    POLY_SCRATCH[4] = cx;
    POLY_SCRATCH[5] = pipY + pipBkRy;
    POLY_SCRATCH[6] = cx - pipBkRx;
    POLY_SCRATCH[7] = pipY;
    if (
      fillStyledConvexPolyFast(
        g,
        POLY_SCRATCH,
        4,
        0x0d1015,
        0.84,
        clipBounds,
        lastFillKnown && lastFillColor === 0x0d1015 && Math.abs(lastFillAlpha - 0.84) < 1e-9,
      )
    ) {
      lastFillColor = 0x0d1015;
      lastFillAlpha = 0.84;
      lastFillKnown = true;
    }
  }
  let sideProngStyled =
    prongUsesFillStyle &&
    lastFillKnown &&
    lastFillColor === outerColor &&
    Math.abs(lastFillAlpha - sideProngAlpha) < 1e-9;
  if (
    fillThickLineFast(
      g,
      cx - r * 0.48,
      cy + r * 0.36,
      cx - r * 0.54,
      cy + r * 1.04,
      sideProngW,
      outerColor,
      sideProngAlpha,
      clipBounds,
      sideProngStyled,
    ) &&
    prongUsesFillStyle
  ) {
    sideProngStyled = true;
    lastFillColor = outerColor;
    lastFillAlpha = sideProngAlpha;
    lastFillKnown = true;
  }
  if (
    fillThickLineFast(
      g,
      cx + r * 0.48,
      cy + r * 0.36,
      cx + r * 0.54,
      cy + r * 1.04,
      sideProngW,
      outerColor,
      sideProngAlpha,
      clipBounds,
      sideProngStyled,
    ) &&
    prongUsesFillStyle
  ) {
    lastFillColor = outerColor;
    lastFillAlpha = sideProngAlpha;
    lastFillKnown = true;
  }
  if (
    fillThickLineFast(
      g,
      cx,
      cy + r * 0.42,
      cx,
      cy + r * 1.16,
      centerProngW,
      coreColor,
      centerProngAlpha,
      clipBounds,
      prongUsesFillStyle &&
        lastFillKnown &&
        lastFillColor === coreColor &&
        Math.abs(lastFillAlpha - centerProngAlpha) < 1e-9,
    ) &&
    prongUsesFillStyle
  ) {
    lastFillColor = coreColor;
    lastFillAlpha = centerProngAlpha;
    lastFillKnown = true;
  }

  // 4. Expanding dorsal thermal sac (2 x fillStyledDiskFast with HEX_UNIT_6 => 12 tris)
  const idlePulse =
    effFlash > 0 && !reducedMotion && charge <= 0.01
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * SCORCH_HEXER_IDLE_PULSE_HZ)
      : 0;
  const sacScale = 1 + 0.48 * charge + 0.16 * approach + 0.05 * idlePulse * effFlash;
  const sacR = Math.max(3.8, r * 0.34) * sacScale;
  const sacOuterAlpha = 0.88 + 0.1 * effFlash;
  if (
    fillStyledDiskFast(
      g,
      cx,
      cy - r * 0.16,
      sacR,
      HEX_UNIT_6,
      outerColor,
      sacOuterAlpha,
      clipBounds,
      lastFillKnown &&
        lastFillColor === outerColor &&
        Math.abs(lastFillAlpha - sacOuterAlpha) < 1e-9,
    )
  ) {
    lastFillColor = outerColor;
    lastFillAlpha = sacOuterAlpha;
    lastFillKnown = true;
  }
  const sacCoreAlpha = 0.92 + 0.06 * effFlash;
  if (
    fillStyledDiskFast(
      g,
      cx,
      cy - r * 0.18,
      sacR * (0.48 + 0.12 * charge),
      HEX_UNIT_6,
      coreColor,
      sacCoreAlpha,
      clipBounds,
      lastFillKnown &&
        lastFillColor === coreColor &&
        Math.abs(lastFillAlpha - sacCoreAlpha) < 1e-9,
    )
  ) {
    lastFillColor = coreColor;
    lastFillAlpha = sacCoreAlpha;
    lastFillKnown = true;
  }

  // 5. Charging convergence ring foreground around muzzle (ONLY while charging => +12 colored tris),
  //    or approaching-to-brace calibration sight-pip diamond (+2 colored tris, lazily reusing active coreColor @ sacCoreAlpha fillStyle).
  //    Both Pass-0 0x0d1015 @ 0.84 dark contours were emitted above before foreground prongs & dorsal sac.
  if (charge > 0.01) {
    const chargeRingColor =
      effFlash > 0
        ? lerpColorHex(SCORCH_HEXER_STEADY_HEX, FLARE_SKITTER_FLASH_OUTER_HEX, effFlash)
        : SCORCH_HEXER_STEADY_HEX;
    const chargeRingAlpha = 0.92 + 0.08 * effFlash;
    const skipChargeRingStyle =
      lastFillKnown &&
      lastFillColor === chargeRingColor &&
      Math.abs(lastFillAlpha - chargeRingAlpha) < 1e-9;
    if (
      drawRingFast(
        g,
        cx,
        cy + r * 0.88,
        chargeRingR,
        HEX_UNIT_6,
        chargeRingW,
        chargeRingColor,
        chargeRingAlpha,
        clipBounds,
        skipChargeRingStyle,
      )
    ) {
      lastFillColor = chargeRingColor;
      lastFillAlpha = chargeRingAlpha;
      lastFillKnown = true;
    }
  } else if (approach > 0) {
    POLY_SCRATCH[0] = cx;
    POLY_SCRATCH[1] = pipY - pipRy;
    POLY_SCRATCH[2] = cx + pipRx;
    POLY_SCRATCH[3] = pipY;
    POLY_SCRATCH[4] = cx;
    POLY_SCRATCH[5] = pipY + pipRy;
    POLY_SCRATCH[6] = cx - pipRx;
    POLY_SCRATCH[7] = pipY;
    if (
      fillStyledConvexPolyFast(
        g,
        POLY_SCRATCH,
        4,
        coreColor,
        sacCoreAlpha,
        clipBounds,
        lastFillKnown &&
          lastFillColor === coreColor &&
          Math.abs(lastFillAlpha - sacCoreAlpha) < 1e-9,
      )
    ) {
      lastFillColor = coreColor;
      lastFillAlpha = sacCoreAlpha;
      lastFillKnown = true;
    }
  }

  // 6. Forward Flash-modulated twin eyes (0xd99226 -> 0xfb923c matching swarm_lod; 0xeab34c -> 0xffedd5 highlight; pure clipped rects, 0 tris)
  const eyeColor =
    effFlash > 0 ? lerpColorHex(SCORCH_HEXER_STEADY_HEX, 0xfb923c, effFlash) : SCORCH_HEXER_STEADY_HEX;
  const eyeHighlightColor =
    effFlash > 0
      ? lerpColorHex(SLAG_AEGIS_CORE_STEADY_INNER, 0xffedd5, effFlash)
      : SLAG_AEGIS_CORE_STEADY_INNER;
  const eyeR = Math.max(2.2, r * 0.15);
  const eyeD = eyeR * 2;
  let eyeOuterStyled =
    lastFillKnown && lastFillColor === eyeColor && Math.abs(lastFillAlpha - 1) < 1e-9;
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 0.3 - eyeR,
      cy + r * 0.34 - eyeR,
      eyeD,
      eyeD,
      eyeColor,
      1,
      clipBounds,
      eyeOuterStyled,
    )
  ) {
    eyeOuterStyled = true;
    lastFillColor = eyeColor;
    lastFillAlpha = 1;
    lastFillKnown = true;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx + r * 0.3 - eyeR,
      cy + r * 0.34 - eyeR,
      eyeD,
      eyeD,
      eyeColor,
      1,
      clipBounds,
      eyeOuterStyled,
    )
  ) {
    lastFillColor = eyeColor;
    lastFillAlpha = 1;
    lastFillKnown = true;
  }
  let eyeHiStyled =
    lastFillKnown && lastFillColor === eyeHighlightColor && Math.abs(lastFillAlpha - 1) < 1e-9;
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 0.3 - 1,
      cy + r * 0.34 - 1,
      2,
      2,
      eyeHighlightColor,
      1,
      clipBounds,
      eyeHiStyled,
    )
  ) {
    eyeHiStyled = true;
    lastFillColor = eyeHighlightColor;
    lastFillAlpha = 1;
    lastFillKnown = true;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx + r * 0.3 - 1,
      cy + r * 0.34 - 1,
      2,
      2,
      eyeHighlightColor,
      1,
      clipBounds,
      eyeHiStyled,
    )
  ) {
    lastFillColor = eyeHighlightColor;
    lastFillAlpha = 1;
    lastFillKnown = true;
  }
}

/**
 * Draws a 2-pass zero-GC, zero-`strokePath` segmented Thermal Lock-On Sightline telegraph from a
 * charging `#8 scorch-hexer` (or `E6 scorch-hexer-bastion`) muzzle `(cx, cy + r * 0.95)`
 * to `(targetX, targetY)` during its `0.65s` pre-fire charge window (`chargeRatio > 0`).
 * Drawn in the ground/pre-hull layer strictly BEFORE enemy hulls, shields, bars, and crowns,
 * and visually separated from Boss `ranged_barrage` solid gold lasers via both segmented
 * 5-dash geometry + terminal twin-wing V-chevron and a molten coral-vermilion thermal spectrum.
 *
 * - Pass 1 (Dark Backing): `0x0d1015` @ `0.80 -> 0.90`, padded `1.25px` on all sides & caps
 *   (`>= 1.1px` exact margin per dash) so WCAG `>= 3.05:1` (float & 8-bit) holds across all
 *   5 surfaces (`#25282f`, `#333845`, `#464b56`, `#2d5c5c`, `#bc8025`) x 8 Flash tiers.
 * - Pass 2 (Molten Coral-Vermilion Dashes + Terminal V-Chevron): steady `#E66E4C` (`rawL <= 0.55`)
 *   when Flash-OFF (time-invariant), monotonically interpolating toward `#FF7A59` / `#FFB4A2`
 *   across all 8 Flash tiers with a subtle `<= 1.8 Hz` (`|ΔL| <= 0.04`) pulse that freezes
 *   bit-identically when `reducedMotion === true`.
 * - `passMode` (`'both' | 'backing' | 'core'`, default `'both'`) allows callers with multiple
 *   concurrent `#8` chargers to draw all dark backings globally before all luminous cores.
 */
export function drawScorchHexerThermalSightline(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  targetX: number,
  targetY: number,
  chargeRatio: number,
  flashEnabled: boolean,
  flashIntensity: number,
  visualTimeMs: number,
  reducedMotion = false,
  clipBounds?: TurretClipBounds,
  passMode: ScorchHexerSightlinePassMode = 'both',
): void {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(targetX) ||
    !Number.isFinite(targetY) ||
    !Number.isFinite(chargeRatio) ||
    chargeRatio <= 0
  ) {
    return;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return;
  }
  const startX = cx;
  const startY = cy + r * 0.95;
  const dx = targetX - startX;
  const dy = targetY - startY;
  const lenSq = dx * dx + dy * dy;
  if (
    !Number.isFinite(lenSq) ||
    lenSq < SCORCH_HEXER_SIGHTLINE_MIN_LEN_PX * SCORCH_HEXER_SIGHTLINE_MIN_LEN_PX
  ) {
    return;
  }
  const len = Math.sqrt(lenSq);
  const charge = clamp01(chargeRatio);
  const effFlash = resolveEffectiveFlash(flashEnabled, flashIntensity);
  const safeTimeMs = Number.isFinite(visualTimeMs) ? visualTimeMs : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(safeTimeMs * 0.001 * TWO_PI * SCORCH_HEXER_SIGHTLINE_PULSE_HZ)
      : 0;
  const widthPulse = 1 + 0.08 * pulse01 * effFlash;
  const fgStartHalf = (1.0 + 0.6 * charge) * widthPulse;
  const fgEndHalf = (0.6 + 0.3 * charge) * widthPulse;
  const pad = SCORCH_HEXER_SIGHTLINE_BACKING_PAD_PX;
  const bkStartHalf = fgStartHalf + pad;
  const bkEndHalf = fgEndHalf + pad;
  const hasChevron = charge >= SCORCH_HEXER_SIGHTLINE_LOCK_THRESHOLD && len >= 22;
  const drawBacking = passMode !== 'core';
  const drawCore = passMode !== 'backing';

  if (clipBounds !== undefined) {
    const envPad = (drawBacking ? bkStartHalf + pad : fgStartHalf) + (hasChevron ? 10.5 : 0);
    const bMinX = (startX < targetX ? startX : targetX) - envPad;
    const bMaxX = (startX > targetX ? startX : targetX) + envPad;
    const bMinY = (startY < targetY ? startY : targetY) - envPad;
    const bMaxY = (startY > targetY ? startY : targetY) + envPad;
    if (
      bMaxX <= clipBounds.minX ||
      bMinX >= clipBounds.maxX ||
      bMaxY <= clipBounds.minY ||
      bMinY >= clipBounds.maxY
    ) {
      return;
    }
  }

  const invLen = 1 / len;
  const ux = dx * invLen;
  const uy = dy * invLen;
  const nx = -uy;
  const ny = ux;

  const dashCount =
    len >= 48 ? SCORCH_HEXER_SIGHTLINE_DASH_COUNT : len >= 22 ? 3 : 1;
  const segFrac =
    dashCount === 1 ? 1 : SCORCH_HEXER_SIGHTLINE_DASH_DUTY / dashCount;
  const gapFrac =
    dashCount === 1 ? 0 : (1 - SCORCH_HEXER_SIGHTLINE_DASH_DUTY) / (dashCount - 1);
  const stepFrac = segFrac + gapFrac;

  let lTipX = 0;
  let lTipY = 0;
  let lEndX = 0;
  let lEndY = 0;
  let lUx = 0;
  let lUy = 0;
  let lNx = 0;
  let lNy = 0;
  let rEndX = 0;
  let rEndY = 0;
  let rUx = 0;
  let rUy = 0;
  let rNx = 0;
  let rNy = 0;
  let fgWingHalf = 0;
  let bkWingHalf = 0;
  if (hasChevron) {
    const lockT = clamp01(
      (charge - SCORCH_HEXER_SIGHTLINE_LOCK_THRESHOLD) /
        (1 - SCORCH_HEXER_SIGHTLINE_LOCK_THRESHOLD),
    );
    const maxPullBack = len * 0.14;
    const pullBack = (1 - lockT) * (12 < maxPullBack ? 12 : maxPullBack);
    const tipDist = len - pullBack;
    const backSpan = 8.0 - 1.5 * lockT;
    const wingSpread = 8.0 - 2.0 * lockT;
    lTipX = startX + ux * tipDist;
    lTipY = startY + uy * tipDist;
    lEndX = lTipX - ux * backSpan - nx * wingSpread;
    lEndY = lTipY - uy * backSpan - ny * wingSpread;
    rEndX = lTipX - ux * backSpan + nx * wingSpread;
    rEndY = lTipY - uy * backSpan + ny * wingSpread;
    const lDx = lTipX - lEndX;
    const lDy = lTipY - lEndY;
    const lInv = 1 / Math.hypot(lDx, lDy);
    lUx = lDx * lInv;
    lUy = lDy * lInv;
    lNx = -lUy;
    lNy = lUx;
    const rDx = lTipX - rEndX;
    const rDy = lTipY - rEndY;
    const rInv = 1 / Math.hypot(rDx, rDy);
    rUx = rDx * rInv;
    rUy = rDy * rInv;
    rNx = -rUy;
    rNy = rUx;
    fgWingHalf = (0.8 + 0.2 * lockT) * widthPulse;
    bkWingHalf = fgWingHalf + pad;
  }

  // Pass 1: Dark Contour Backing across all dashes + terminal V-chevron (<= 1 lazy fillStyle call)
  if (drawBacking) {
    const backAlpha = 0.8 + 0.1 * charge;
    let backStyled = false;
    for (let d = 0; d < dashCount; d += 1) {
      const t0 = d * stepFrac;
      const t1 = d === dashCount - 1 ? 1 : t0 + segFrac;
      const segSx = startX + dx * t0 - ux * pad;
      const segSy = startY + dy * t0 - uy * pad;
      const segEx = startX + dx * t1 + ux * pad;
      const segEy = startY + dy * t1 + uy * pad;
      const segHalf0 = bkStartHalf + (bkEndHalf - bkStartHalf) * t0;
      const segHalf1 = bkStartHalf + (bkEndHalf - bkStartHalf) * t1;
      backStyled =
        fillStyledQuadFast(
          g,
          segSx + nx * segHalf0,
          segSy + ny * segHalf0,
          segEx + nx * segHalf1,
          segEy + ny * segHalf1,
          segEx - nx * segHalf1,
          segEy - ny * segHalf1,
          segSx - nx * segHalf0,
          segSy - ny * segHalf0,
          SCORCH_HEXER_SIGHTLINE_BACKING_HEX,
          backAlpha,
          clipBounds,
          backStyled,
        ) || backStyled;
    }
    if (hasChevron) {
      const lbSx = lEndX - lUx * pad;
      const lbSy = lEndY - lUy * pad;
      const lbEx = lTipX + lUx * pad;
      const lbEy = lTipY + lUy * pad;
      backStyled =
        fillStyledQuadFast(
          g,
          lbSx + lNx * bkWingHalf,
          lbSy + lNy * bkWingHalf,
          lbEx + lNx * bkWingHalf,
          lbEy + lNy * bkWingHalf,
          lbEx - lNx * bkWingHalf,
          lbEy - lNy * bkWingHalf,
          lbSx - lNx * bkWingHalf,
          lbSy - lNy * bkWingHalf,
          SCORCH_HEXER_SIGHTLINE_BACKING_HEX,
          backAlpha,
          clipBounds,
          backStyled,
        ) || backStyled;
      const rbSx = rEndX - rUx * pad;
      const rbSy = rEndY - rUy * pad;
      const rbEx = lTipX + rUx * pad;
      const rbEy = lTipY + rUy * pad;
      fillStyledQuadFast(
        g,
        rbSx + rNx * bkWingHalf,
        rbSy + rNy * bkWingHalf,
        rbEx + rNx * bkWingHalf,
        rbEy + rNy * bkWingHalf,
        rbEx - rNx * bkWingHalf,
        rbEy - rNy * bkWingHalf,
        rbSx - rNx * bkWingHalf,
        rbSy - rNy * bkWingHalf,
        SCORCH_HEXER_SIGHTLINE_BACKING_HEX,
        backAlpha,
        clipBounds,
        backStyled,
      );
    }
  }

  // Pass 2: Segmented Molten Coral-Vermilion Dashes + Terminal V-Chevron (<= 1 lazy fillStyle call)
  if (drawCore) {
    const flashPeakHex = lerpColorHex(
      SCORCH_HEXER_SIGHTLINE_FLASH_HEX,
      SCORCH_HEXER_SIGHTLINE_LOCK_FLASH_HEX,
      charge * 0.6,
    );
    const fgColor =
      effFlash > 0
        ? lerpColorHex(SCORCH_HEXER_SIGHTLINE_STEADY_HEX, flashPeakHex, effFlash)
        : SCORCH_HEXER_SIGHTLINE_STEADY_HEX;
    const fgAlpha = clamp(
      0.78 + 0.12 * charge + (0.035 + 0.025 * pulse01) * effFlash,
      0.78,
      0.96,
    );
    let fgStyled = false;
    for (let d = 0; d < dashCount; d += 1) {
      const t0 = d * stepFrac;
      const t1 = d === dashCount - 1 ? 1 : t0 + segFrac;
      const segSx = startX + dx * t0;
      const segSy = startY + dy * t0;
      const segEx = startX + dx * t1;
      const segEy = startY + dy * t1;
      const segHalf0 = fgStartHalf + (fgEndHalf - fgStartHalf) * t0;
      const segHalf1 = fgStartHalf + (fgEndHalf - fgStartHalf) * t1;
      fgStyled =
        fillStyledQuadFast(
          g,
          segSx + nx * segHalf0,
          segSy + ny * segHalf0,
          segEx + nx * segHalf1,
          segEy + ny * segHalf1,
          segEx - nx * segHalf1,
          segEy - ny * segHalf1,
          segSx - nx * segHalf0,
          segSy - ny * segHalf0,
          fgColor,
          fgAlpha,
          clipBounds,
          fgStyled,
        ) || fgStyled;
    }
    if (hasChevron) {
      fgStyled =
        fillStyledQuadFast(
          g,
          lEndX + lNx * fgWingHalf,
          lEndY + lNy * fgWingHalf,
          lTipX + lNx * fgWingHalf,
          lTipY + lNy * fgWingHalf,
          lTipX - lNx * fgWingHalf,
          lTipY - lNy * fgWingHalf,
          lEndX - lNx * fgWingHalf,
          lEndY - lNy * fgWingHalf,
          fgColor,
          fgAlpha,
          clipBounds,
          fgStyled,
        ) || fgStyled;
      fillStyledQuadFast(
        g,
        rEndX + rNx * fgWingHalf,
        rEndY + rNy * fgWingHalf,
        lTipX + rNx * fgWingHalf,
        lTipY + rNy * fgWingHalf,
        lTipX - rNx * fgWingHalf,
        lTipY - rNy * fgWingHalf,
        rEndX - rNx * fgWingHalf,
        rEndY - rNy * fgWingHalf,
        fgColor,
        fgAlpha,
        clipBounds,
        fgStyled,
      );
    }
  }
}

export type AshlingShieldShatterVariant = 'aegis' | 'brood' | 'warder';

interface MutableShieldShard {
  x: number;
  y: number;
  angle: number;
  halfLen: number;
  halfThick: number;
  baseAngle: number;
  travelDist: number;
  spin: number;
}

interface MutableShieldShatterSlot {
  active: boolean;
  bright: boolean;
  variant: AshlingShieldShatterVariant;
  x: number;
  y: number;
  radius: number;
  elapsedMs: number;
  spawnSeq: number;
  ringRadius: number;
  readonly shards: readonly [
    MutableShieldShard,
    MutableShieldShard,
    MutableShieldShard,
    MutableShieldShard,
  ];
}

function createEmptyShard(): MutableShieldShard {
  return {
    x: 0,
    y: 0,
    angle: 0,
    halfLen: 4,
    halfThick: 2,
    baseAngle: 0,
    travelDist: 24,
    spin: 0,
  };
}

function createEmptyShatterSlot(): MutableShieldShatterSlot {
  return {
    active: false,
    bright: true,
    variant: 'aegis',
    x: 0,
    y: 0,
    radius: 20,
    elapsedMs: 0,
    spawnSeq: 0,
    ringRadius: 14,
    shards: [createEmptyShard(), createEmptyShard(), createEmptyShard(), createEmptyShard()],
  };
}

/**
 * Fixed-capacity (8 slots x 4 flying arc-shield shards) zero-allocation shield-shatter FX pool
 * with 340ms (`<= 2.94 Hz < 3 Hz`) WCAG 2.3.1 anti-strobe bright cooldown gating.
 * Pure kinematics in update(); accessibility/flash tone resolved cleanly in draw().
 */
export class AshlingShieldShatterPool {
  private readonly slots: MutableShieldShatterSlot[];
  private activeCount = 0;
  private spawnCounter = 0;
  private brightCooldownMs = 0;

  public constructor() {
    this.slots = [];
    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      this.slots.push(createEmptyShatterSlot());
    }
  }

  public triggerShieldShatter(
    x: number,
    y: number,
    radius: number,
    variant: AshlingShieldShatterVariant = 'aegis',
  ): void {
    const safeX = Number.isFinite(x) ? x : 0;
    const safeY = Number.isFinite(y) ? y : 0;
    const safeR = clamp(Number.isFinite(radius) ? radius : 20, 8, 60);

    const isBright = this.brightCooldownMs <= 0;
    if (isBright) {
      this.brightCooldownMs = ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS;
    }

    // [R71-F4] Bright-preserving zero-GC slot eviction: prefer inactive slot; when full and
    // incoming !isBright, evict oldest !bright slot so an active bright burst keeps its full 300ms fade.
    let chosenIdx = -1;
    let oldestAnyIdx = 0;
    let oldestAnyElapsed = -1;
    let oldestAnySeq = Number.POSITIVE_INFINITY;
    let oldestDimIdx = -1;
    let oldestDimElapsed = -1;
    let oldestDimSeq = Number.POSITIVE_INFINITY;
    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active) {
        chosenIdx = i;
        break;
      }
      if (
        slot.elapsedMs > oldestAnyElapsed ||
        (slot.elapsedMs === oldestAnyElapsed && slot.spawnSeq < oldestAnySeq)
      ) {
        oldestAnyElapsed = slot.elapsedMs;
        oldestAnySeq = slot.spawnSeq;
        oldestAnyIdx = i;
      }
      if (
        !isBright &&
        !slot.bright &&
        (slot.elapsedMs > oldestDimElapsed ||
          (slot.elapsedMs === oldestDimElapsed && slot.spawnSeq < oldestDimSeq))
      ) {
        oldestDimElapsed = slot.elapsedMs;
        oldestDimSeq = slot.spawnSeq;
        oldestDimIdx = i;
      }
    }
    if (chosenIdx === -1) {
      chosenIdx = !isBright && oldestDimIdx !== -1 ? oldestDimIdx : oldestAnyIdx;
    }

    const slot = this.slots[chosenIdx]!;
    if (!slot.active) {
      this.activeCount += 1;
    }
    this.spawnCounter += 1;
    slot.active = true;
    slot.bright = isBright;
    slot.variant = variant === 'brood' ? 'brood' : variant === 'warder' ? 'warder' : 'aegis';
    slot.x = safeX;
    slot.y = safeY;
    slot.radius = safeR;
    slot.elapsedMs = 0;
    slot.spawnSeq = this.spawnCounter;

    for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
      const shard = slot.shards[s]!;
      shard.baseAngle = SHARD_BASE_ANGLES_4[s]!;
      shard.travelDist = safeR * SHARD_DIST_MULTS_4[s]!;
      shard.spin = SHARD_SPINS_4[s]!;
    }

    this.syncSlotKinematics(slot);
  }

  public update(effDtMs: number): void {
    const dt = sanitizeDtMs(effDtMs);
    if (this.brightCooldownMs > 0) {
      this.brightCooldownMs = Math.max(0, this.brightCooldownMs - dt);
    }
    if (this.activeCount <= 0) {
      return;
    }
    let live = 0;

    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active) {
        continue;
      }
      slot.elapsedMs += dt;
      if (slot.elapsedMs >= SHIELD_SHATTER_LIFE_MS) {
        slot.active = false;
        slot.bright = false;
        continue;
      }
      this.syncSlotKinematics(slot);
      live += 1;
    }
    this.activeCount = live;
  }

  public draw(
    g: AshlingVisualGraphicsLike,
    flashVisible: boolean,
    flashIntensity: number,
    clipBounds?: TurretClipBounds,
    passMode: AshlingFxPoolPassMode = 'both',
  ): void {
    if (this.activeCount <= 0) {
      return;
    }
    if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
      return;
    }
    const drawBacking = passMode !== 'core';
    const drawCore = passMode !== 'backing';
    const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
    const qWarderFlash = quantizeAshWarderFlash(effFlash);
    const ringPeakAlpha = 0.88 + 0.1 * effFlash;
    const edgePeakAlpha = 0.88 + 0.08 * effFlash;
    const warderRingPeakAlpha = 0.88 + 0.1 * qWarderFlash;
    const warderEdgePeakAlpha = 0.88 + 0.08 * qWarderFlash;

    // [ed7431e1 #3 / Commit 35AN 0b21e97d #2] Pass-0 (pool-wide bright-only): emit ALL 0x0d1015 dark contour
    // backings across every active bright slot strictly BEFORE Pass-1 foregrounds (and cross-pool when paired
    // with AshlingAuraCollapsePool via passMode = 'backing' -> 'core').
    if (drawBacking) {
      for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
        const slot = this.slots[i]!;
        if (!slot.active || !slot.bright) {
          continue;
        }
        const isWarder = slot.variant === 'warder';
        const lifeT = clamp01(slot.elapsedMs / SHIELD_SHATTER_LIFE_MS);
        const shardFade = Math.pow(1 - lifeT, 1.15);
        const slotRingPeakAlpha = isWarder ? warderRingPeakAlpha : ringPeakAlpha;

        // 1a. [R84-F5] Pass-0 (bright-only): 0x0d1015 dark contour backing behind shield-shatter impact ring (<= 240ms)
        let ringBackAlpha = 0;
        let ringBackStyled = false;
        if (slot.elapsedMs < SHIELD_SHATTER_RING_LIFE_MS) {
          const ringT = clamp01(slot.elapsedMs / SHIELD_SHATTER_RING_LIFE_MS);
          const ringFade = Math.pow(1 - ringT, 1.15);
          const ringAlpha = slotRingPeakAlpha * ringFade;
          if (ringAlpha > 0.02) {
            const ringWidth = 2.6 - 0.8 * ringT;
            ringBackAlpha = 0.86 * ringFade;
            ringBackStyled = drawRingFast(
              g,
              slot.x,
              slot.y + slot.radius * 0.1,
              slot.ringRadius,
              SHATTER_RING_UNIT_16,
              ringWidth + 2.2,
              0x0d1015,
              ringBackAlpha,
              clipBounds,
            );
          }
        }

        // 1b. [R84-F5 / R91-F2 / R91-F4] Pass-0 (bright-only): 4 flying shards' 0x0d1015 dark contour backing quads
        //     Uses flash-invariant `0.86 * shardFade` (aligned with `ringBackAlpha` & `AshlingAuraCollapsePool`) so
        //     shard backing never darkens with rising flashIntensity (zero 101-step inversions at 51..286ms), and
        //     defers fillStyle via fillStyledQuadFast so fully clipped bursts emit 0 orphan fillStyle calls.
        if (shardFade > 0.02) {
          const shardBackAlpha = 0.86 * shardFade;

          for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
            const shard = slot.shards[s]!;
            SHARD_TRIG_SCRATCH[s * 2] = Math.cos(shard.angle);
            SHARD_TRIG_SCRATCH[s * 2 + 1] = Math.sin(shard.angle);
          }

          let shardBackStyled = ringBackStyled && Math.abs(ringBackAlpha - shardBackAlpha) <= 1e-9;
          for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
            const shard = slot.shards[s]!;
            const cos = SHARD_TRIG_SCRATCH[s * 2]!;
            const sin = SHARD_TRIG_SCRATCH[s * 2 + 1]!;
            const tx = -sin;
            const ty = cos;
            const bhl = shard.halfLen + 1.2;
            const bInner = -(shard.halfThick + 1.0);
            const bOuter = shard.halfThick + 3.1;
            if (
              fillStyledQuadFast(
                g,
                shard.x - tx * bhl + cos * bInner,
                shard.y - ty * bhl + sin * bInner,
                shard.x + tx * bhl + cos * bInner,
                shard.y + ty * bhl + sin * bInner,
                shard.x + tx * bhl + cos * bOuter,
                shard.y + ty * bhl + sin * bOuter,
                shard.x - tx * bhl + cos * bOuter,
                shard.y - ty * bhl + sin * bOuter,
                0x0d1015,
                shardBackAlpha,
                clipBounds,
                shardBackStyled,
              )
            ) {
              shardBackStyled = true;
            }
          }
        }
      }
    }

    if (!drawCore) {
      return;
    }

    const qWarderLowAlphaFlash = quantizeAshWarderLowAlphaFlash(effFlash);
    const aegisEdgeColor =
      effFlash > 0
        ? lerpColorHex(SHIELD_SHATTER_STEADY_EDGE_COLOR, SHIELD_SHATTER_FLASH_EDGE_COLOR, effFlash)
        : SHIELD_SHATTER_STEADY_EDGE_COLOR;
    const broodEdgeColor =
      effFlash > 0
        ? lerpColorHex(CINDER_BROOD_SHIELD_STEADY_HEX, CINDER_BROOD_SHIELD_FLASH_HEX, effFlash)
        : CINDER_BROOD_SHIELD_STEADY_HEX;
    const warderEdgeColor =
      qWarderFlash > 0
        ? lerpColorHex(ASH_WARDER_STEADY_TEAL_HEX, ASH_WARDER_FLASH_TEAL_HEX, qWarderFlash)
        : ASH_WARDER_STEADY_TEAL_HEX;
    const warderThrottledColor =
      qWarderLowAlphaFlash > 0
        ? lerpColorHex(ASH_WARDER_STEADY_TEAL_HEX, ASH_WARDER_FLASH_TEAL_HEX, qWarderLowAlphaFlash)
        : ASH_WARDER_STEADY_TEAL_HEX;
    const broodThrottledColor =
      effFlash > 0
        ? lerpColorHex(
            SHIELD_SHATTER_THROTTLED_BROOD_STEADY_HEX,
            SHIELD_SHATTER_THROTTLED_BROOD_FLASH_HEX,
            effFlash,
          )
        : SHIELD_SHATTER_THROTTLED_BROOD_STEADY_HEX;

    // Count active throttled slots so overlapping rapid shatters share the <= 0.085 |ΔL| WCAG 2.3.1 budget.
    let activeThrottledCount = 0;
    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active || slot.bright) {
        continue;
      }
      const lifeT = clamp01(slot.elapsedMs / SHIELD_SHATTER_LIFE_MS);
      if (slot.elapsedMs < SHIELD_SHATTER_RING_LIFE_MS || Math.pow(1 - lifeT, 1.15) > 0.02) {
        activeThrottledCount += 1;
      }
    }
    const throttledInvCount = activeThrottledCount > 1 ? 1 / activeThrottledCount : 1;
    const throttledRingPeakAlpha = (0.1 + 0.03 * effFlash) * throttledInvCount;
    const throttledEdgePeakAlpha = (0.07 + 0.02 * effFlash) * throttledInvCount;
    const warderThrottledRingPeakAlpha = (0.1 + 0.03 * qWarderLowAlphaFlash) * throttledInvCount;
    const warderThrottledEdgePeakAlpha = (0.07 + 0.02 * qWarderLowAlphaFlash) * throttledInvCount;

    // Pass-1 (pool-wide foregrounds): throttled soft cues + bright shatter rings & 3-pass shard plates
    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active) {
        continue;
      }
      const isBrood = slot.variant === 'brood';
      const isWarder = slot.variant === 'warder';
      const lifeT = clamp01(slot.elapsedMs / SHIELD_SHATTER_LIFE_MS);
      const shardFade = Math.pow(1 - lifeT, 1.15);

      if (!slot.bright) {
        // Throttled anti-strobe cue (< 340ms cooldown): skip dark/mid steel plates (avoids dark flash on #bc8025)
        // and emit only a soft low-opacity ring + single-layer bevel strip cue capped <= 0.085 |ΔL| even when stacked.
        const softColor = isBrood
          ? broodThrottledColor
          : isWarder
            ? warderThrottledColor
            : aegisEdgeColor;
        const slotThrottledRingPeak = isWarder
          ? warderThrottledRingPeakAlpha
          : throttledRingPeakAlpha;
        const slotThrottledEdgePeak = isWarder
          ? warderThrottledEdgePeakAlpha
          : throttledEdgePeakAlpha;
        let softRingStyled = false;
        let softRingAlpha = 0;
        if (slot.elapsedMs < SHIELD_SHATTER_RING_LIFE_MS) {
          const ringT = clamp01(slot.elapsedMs / SHIELD_SHATTER_RING_LIFE_MS);
          const ringFade = Math.pow(1 - ringT, 1.15);
          const ringAlpha = slotThrottledRingPeak * ringFade;
          if (ringAlpha > 0.004) {
            softRingAlpha = ringAlpha;
            softRingStyled = drawRingFast(
              g,
              slot.x,
              slot.y + slot.radius * 0.1,
              slot.ringRadius,
              SHATTER_RING_UNIT_16,
              2.2 - 0.6 * ringT,
              softColor,
              ringAlpha,
              clipBounds,
            );
          }
        }
        if (shardFade <= 0.02) {
          continue;
        }
        const softEdgeAlpha = slotThrottledEdgePeak * shardFade;
        if (softEdgeAlpha <= 0.004) {
          continue;
        }
        for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
          const shard = slot.shards[s]!;
          SHARD_TRIG_SCRATCH[s * 2] = Math.cos(shard.angle);
          SHARD_TRIG_SCRATCH[s * 2 + 1] = Math.sin(shard.angle);
        }
        let softEdgeStyled =
          softRingStyled && Math.abs(softRingAlpha - softEdgeAlpha) <= 1e-9;
        for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
          const shard = slot.shards[s]!;
          const cos = SHARD_TRIG_SCRATCH[s * 2]!;
          const sin = SHARD_TRIG_SCRATCH[s * 2 + 1]!;
          const tx = -sin;
          const ty = cos;
          const hl = shard.halfLen;
          const rimInner = shard.halfThick * 0.55;
          const rimOuter = shard.halfThick + 1.9;
          if (
            fillStyledQuadFast(
              g,
              shard.x - tx * hl + cos * rimInner,
              shard.y - ty * hl + sin * rimInner,
              shard.x + tx * hl + cos * rimInner,
              shard.y + ty * hl + sin * rimInner,
              shard.x + tx * hl + cos * rimOuter,
              shard.y + ty * hl + sin * rimOuter,
              shard.x - tx * hl + cos * rimOuter,
              shard.y - ty * hl + sin * rimOuter,
              softColor,
              softEdgeAlpha,
              clipBounds,
              softEdgeStyled,
            )
          ) {
            softEdgeStyled = true;
          }
        }
        continue;
      }

      const edgeColor = isBrood ? broodEdgeColor : isWarder ? warderEdgeColor : aegisEdgeColor;
      const slotRingPeakAlpha = isWarder ? warderRingPeakAlpha : ringPeakAlpha;
      const slotEdgePeakAlpha = isWarder ? warderEdgePeakAlpha : edgePeakAlpha;
      const darkPlateColor = isBrood
        ? CINDER_BROOD_SHIELD_BACK_HEX
        : isWarder
          ? SHIELD_SHATTER_WARDER_DARK_PLATE_HEX
          : SHIELD_SHATTER_DARK_STEEL_COLOR;
      const midPlateColor = isBrood
        ? CINDER_BROOD_HULL_FILL_HEX
        : isWarder
          ? SHIELD_SHATTER_WARDER_MID_PLATE_HEX
          : SHIELD_SHATTER_MID_STEEL_COLOR;

      // 2. Pass-1 foreground: crisp shield-shatter impact ring (drawn strictly AFTER all pool Pass-0 0x0d1015 dark backings)
      let brightRingStyled = false;
      let brightRingAlpha = 0;
      if (slot.elapsedMs < SHIELD_SHATTER_RING_LIFE_MS) {
        const ringT = clamp01(slot.elapsedMs / SHIELD_SHATTER_RING_LIFE_MS);
        const ringFade = Math.pow(1 - ringT, 1.15);
        const ringAlpha = slotRingPeakAlpha * ringFade;
        if (ringAlpha > 0.02) {
          brightRingAlpha = ringAlpha;
          brightRingStyled = drawRingFast(
            g,
            slot.x,
            slot.y + slot.radius * 0.1,
            slot.ringRadius,
            SHATTER_RING_UNIT_16,
            2.6 - 0.8 * ringT,
            edgeColor,
            ringAlpha,
            clipBounds,
          );
        }
      }

      // 3. Four flying carapace/barricade plate fragments, batched by color pass
      //    (Pass-1 dark plate -> Pass-2 mid plate -> Pass-3 bright bevel; Pass-0 dark contour emitted in pool Pass-0 above)
      if (shardFade <= 0.02) {
        continue;
      }
      const steelAlpha = 0.92 * shardFade;
      const midSteelAlpha = steelAlpha * 0.94;
      const edgeAlpha = slotEdgePeakAlpha * shardFade;
      for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
        const shard = slot.shards[s]!;
        SHARD_TRIG_SCRATCH[s * 2] = Math.cos(shard.angle);
        SHARD_TRIG_SCRATCH[s * 2 + 1] = Math.sin(shard.angle);
      }

      // Pass 1: all 4 dark outer backing plates (lazy fillStyle => 0 orphan fillStyle when clipped)
      let darkPlateStyled = false;
      for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
        const shard = slot.shards[s]!;
        const cos = SHARD_TRIG_SCRATCH[s * 2]!;
        const sin = SHARD_TRIG_SCRATCH[s * 2 + 1]!;
        const tx = -sin;
        const ty = cos;
        const hl = shard.halfLen;
        const ht = shard.halfThick;
        if (
          fillStyledQuadFast(
            g,
            shard.x - tx * hl - cos * ht,
            shard.y - ty * hl - sin * ht,
            shard.x + tx * hl - cos * ht,
            shard.y + ty * hl - sin * ht,
            shard.x + tx * hl + cos * ht,
            shard.y + ty * hl + sin * ht,
            shard.x - tx * hl + cos * ht,
            shard.y - ty * hl + sin * ht,
            darkPlateColor,
            steelAlpha,
            clipBounds,
            darkPlateStyled,
          )
        ) {
          darkPlateStyled = true;
        }
      }

      // Pass 2: all 4 mid inner bevel plates (lazy fillStyle => 0 orphan fillStyle when clipped)
      let midPlateStyled = false;
      for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
        const shard = slot.shards[s]!;
        const cos = SHARD_TRIG_SCRATCH[s * 2]!;
        const sin = SHARD_TRIG_SCRATCH[s * 2 + 1]!;
        const tx = -sin;
        const ty = cos;
        const ihl = shard.halfLen * 0.72;
        const iht = shard.halfThick * 0.56;
        if (
          fillStyledQuadFast(
            g,
            shard.x - tx * ihl - cos * iht,
            shard.y - ty * ihl - sin * iht,
            shard.x + tx * ihl - cos * iht,
            shard.y + ty * ihl - sin * iht,
            shard.x + tx * ihl + cos * iht,
            shard.y + ty * ihl + sin * iht,
            shard.x - tx * ihl + cos * iht,
            shard.y - ty * ihl + sin * iht,
            midPlateColor,
            midSteelAlpha,
            clipBounds,
            midPlateStyled,
          )
        ) {
          midPlateStyled = true;
        }
      }

      // Pass 3: all 4 high-contrast cyan (#7 slag-aegis) or metallic-violet (#11 cinder-brood) outer bevel strips
      let edgeStyled =
        !darkPlateStyled &&
        !midPlateStyled &&
        brightRingStyled &&
        Math.abs(brightRingAlpha - edgeAlpha) <= 1e-9;
      for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
        const shard = slot.shards[s]!;
        const cos = SHARD_TRIG_SCRATCH[s * 2]!;
        const sin = SHARD_TRIG_SCRATCH[s * 2 + 1]!;
        const tx = -sin;
        const ty = cos;
        const hl = shard.halfLen;
        const rimInner = shard.halfThick * 0.55;
        const rimOuter = shard.halfThick + 1.9;
        if (
          fillStyledQuadFast(
            g,
            shard.x - tx * hl + cos * rimInner,
            shard.y - ty * hl + sin * rimInner,
            shard.x + tx * hl + cos * rimInner,
            shard.y + ty * hl + sin * rimInner,
            shard.x + tx * hl + cos * rimOuter,
            shard.y + ty * hl + sin * rimOuter,
            shard.x - tx * hl + cos * rimOuter,
            shard.y - ty * hl + sin * rimOuter,
            edgeColor,
            edgeAlpha,
            clipBounds,
            edgeStyled,
          )
        ) {
          edgeStyled = true;
        }
      }
    }
  }

  public reset(preserveCooldown = false): void {
    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      slot.active = false;
      slot.bright = false;
      slot.variant = 'aegis';
      slot.elapsedMs = 0;
      slot.spawnSeq = 0;
    }
    this.activeCount = 0;
    this.brightCooldownMs =
      preserveCooldown && Number.isFinite(this.brightCooldownMs) && this.brightCooldownMs > 0
        ? Math.min(this.brightCooldownMs, ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS)
        : 0;
  }

  /**
   * [R71-F4] Cross-channel WCAG 2.3.1 anti-strobe bright-gate interlock hook:
   * monotonically raises this pool's bright refractory cooldown (clamped to `[0, 340]ms`,
   * ignoring non-finite or `<= 0` inputs, zero heap allocations).
   */
  public notifyExternalBrightBurst(
    cooldownMs = ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS,
  ): void {
    if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) {
      return;
    }
    const clamped = Math.min(ASHLING_SHIELD_SHATTER_BRIGHT_COOLDOWN_MS, cooldownMs);
    if (clamped > this.brightCooldownMs) {
      this.brightCooldownMs = clamped;
    }
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public getBrightActiveCount(): number {
    let count = 0;
    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (slot.active && slot.bright) {
        count += 1;
      }
    }
    return count;
  }

  public hasActiveBrightCooldown(): boolean {
    return this.brightCooldownMs > 0;
  }

  public getBrightCooldownMs(): number {
    return this.brightCooldownMs;
  }

  public getBrightCooldownRemainingMs(): number {
    return this.brightCooldownMs;
  }

  public isActive(): boolean {
    return this.activeCount > 0;
  }

  private syncSlotKinematics(slot: MutableShieldShatterSlot): void {
    const lifeT = clamp01(slot.elapsedMs / SHIELD_SHATTER_LIFE_MS);
    const eased = easeOutQuad(lifeT);
    const ringT = clamp01(slot.elapsedMs / SHIELD_SHATTER_RING_LIFE_MS);
    const ringEased = easeOutQuad(ringT);

    slot.ringRadius = slot.radius * (0.72 + 1.43 * ringEased);

    const startR = slot.radius + 4;
    const scale = 1 - 0.52 * lifeT;
    const baseCy = slot.y + slot.radius * 0.1;

    for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
      const shard = slot.shards[s]!;
      const dist = startR + shard.travelDist * eased;
      shard.x = slot.x + Math.cos(shard.baseAngle) * dist;
      shard.y = baseCy + Math.sin(shard.baseAngle) * dist;
      shard.angle = shard.baseAngle + shard.spin * lifeT;
      shard.halfLen = Math.max(2.6, slot.radius * SHARD_LEN_MULTS_4[s]! * 0.5 * scale);
      shard.halfThick = Math.max(1.5, 3.2 * scale);
    }
  }
}

/**
 * Draws the dual-layer teal-emerald hexagonal bulwark field projected under `#9 ash-warder`:
 * 1. 24-seg soft teal ground disc (`alpha <= 0.14`, 24 tris)
 * 2. Thin `1.5px` 16-seg outer containment ring (`0x38a89d -> 0x2dd4bf`, `alpha >= 0.88`, CR >= 3.01:1 vs double-aura `#333845`, 32 tris)
 * 3. Bold `2.4px` 6-sided inscribed hex lattice (`HEX_UNIT_6`, `alpha >= 0.90`, CR >= 3.08:1 vs double-aura `#333845`, 12 tris)
 * 4. Six bright mint-teal vertex diamonds at `HEX_UNIT_6 * auraR` (`0x74cfc4 -> 0xccfbf1`, `alpha >= 0.74`, CR >= 3.75:1 vs double-aura `#333845`, 12 tris)
 * Zero WebGL strokePath, zero per-call allocations, WCAG >= 3.0:1 vs asphalt & road lines, < 2.0 Hz pulse, strictly monotonic 0/25/50/100%.
 * - `passMode` (`'both' | 'backing' | 'core'`, default `'both'`) allows multi-emitter callers to emit
 *   all Pass-1 ground discs & `0x0d1015@0.78` dark backings (outer ring, 6 diamonds, inscribed hex)
 *   strictly before all Pass-2 glowing teal foregrounds.
 */
export function drawAshWarderBulwarkField(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  auraR: number,
  flashVisible: boolean,
  flashIntensity: number,
  visualTimeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
  passMode: AshWarderBulwarkPassMode = 'both',
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(auraR) || auraR <= 0) {
    return;
  }
  const dRad = clamp(auraR * 0.052, 3.2, 5.4);
  if (clipBounds !== undefined) {
    if (hasInvalidClipBounds(clipBounds)) {
      return;
    }
    const maxReach = auraR + dRad + 2.4;
    if (
      cx + maxReach <= clipBounds.minX ||
      cx - maxReach >= clipBounds.maxX ||
      cy + maxReach <= clipBounds.minY ||
      cy - maxReach >= clipBounds.maxY
    ) {
      return;
    }
  }

  const drawBacking = passMode !== 'core';
  const drawCore = passMode !== 'backing';
  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const timeSec = Number.isFinite(visualTimeMs) ? visualTimeMs * 0.001 : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * ASH_WARDER_AURA_PULSE_HZ)
      : 0;

  if (drawBacking) {
    // 1a. [R49-X2 / R71-F3 / AUD4-C3-02 / 6bce84e5 #4] Pass-1 pre-disc dark contour backing (0x0d1015 @ 0.78)
    //     for the outer containment ring (+2px) & 6 vertex diamonds (+1.4px). Lazy fillStyledQuadFast reuses the
    //     ring's active fillStyle without emitting duplicate or clipped orphan fillStyle calls.
    let outerBackStyled = drawRingFast(
      g,
      cx,
      cy,
      auraR,
      SHATTER_RING_UNIT_16,
      3.5,
      0x0d1015,
      0.78,
      clipBounds,
    );
    const dBackRad = dRad + 1.4;
    for (let i = 0; i < 6; i += 1) {
      const vx = cx + HEX_UNIT_6[i * 2]! * auraR;
      const vy = cy + HEX_UNIT_6[i * 2 + 1]! * auraR;
      if (
        fillStyledQuadFast(
          g,
          vx,
          vy - dBackRad,
          vx + dBackRad,
          vy,
          vx,
          vy + dBackRad,
          vx - dBackRad,
          vy,
          0x0d1015,
          0.78,
          clipBounds,
          outerBackStyled,
        )
      ) {
        outerBackStyled = true;
      }
    }

    // 1b. 24-seg soft teal ground disc (strictly capped <= 0.14; 4-step macro-quantized; lazy fillStyle)
    const qDiscFlash = quantizeAshWarderLowAlphaFlash(effFlash);
    const discColor =
      qDiscFlash > 0 ? lerpColorHex(0x2ea89a, ASH_WARDER_FLASH_TEAL_HEX, qDiscFlash) : 0x2ea89a;
    const discAlpha = clamp(
      0.06 + (0.04 + 0.04 * pulse01) * qDiscFlash,
      0,
      ASH_WARDER_AURA_MAX_FILL_ALPHA,
    );
    const discStyled = fillStyledDiskFast(
      g,
      cx,
      cy,
      auraR,
      BULWARK_CIRCLE_UNIT_24,
      discColor,
      discAlpha,
      clipBounds,
    );

    // 1c. [R71-F3] Pass-1 post-disc dark contour backing (0x0d1015 @ 0.78, +2px) for the inscribed 6-sided
    //     hex lattice — drawn strictly on top of the soft teal disc and before colored pass-2 so the disc
    //     never washes out inner-hex dark-halo CR (>= 4.18:1 float & 8-bit over #bc8025 + disc, 0 extra draw calls).
    drawRingFast(
      g,
      cx,
      cy,
      auraR,
      HEX_UNIT_6,
      4.4,
      0x0d1015,
      0.78,
      clipBounds,
      outerBackStyled && !discStyled,
    );
  }

  if (!drawCore) {
    return;
  }

  const qWarderFlash = quantizeAshWarderFlash(effFlash);

  // 2. Thin 1.5px 16-seg outer containment ring (steady alpha >= 0.94 => CR >= 3.24:1 float & 8-bit over #bc8025, 32 tris)
  const ringColor =
    qWarderFlash > 0
      ? lerpColorHex(ASH_WARDER_STEADY_TEAL_HEX, ASH_WARDER_FLASH_TEAL_HEX, qWarderFlash)
      : ASH_WARDER_STEADY_TEAL_HEX;
  const ringAlpha = clamp(0.94 + (0.03 + 0.03 * pulse01) * qWarderFlash, 0, 1);
  const outerRingStyled = drawRingFast(
    g,
    cx,
    cy,
    auraR,
    SHATTER_RING_UNIT_16,
    1.5,
    ringColor,
    ringAlpha,
    clipBounds,
  );

  // 3. Bold 2.4px 6-sided inscribed hex lattice (12 tris, steady alpha >= 0.95 => CR >= 3.28:1 over #bc8025)
  const hexAlpha = clamp(0.95 + (0.025 + 0.025 * pulse01) * qWarderFlash, 0, 1);
  const hexSkipStyle = outerRingStyled && hexAlpha === ringAlpha;
  const hexRingStyled = drawRingFast(
    g,
    cx,
    cy,
    auraR,
    HEX_UNIT_6,
    2.4,
    ringColor,
    hexAlpha,
    clipBounds,
    hexSkipStyle,
  );

  // 4. Six vertex diamonds at HEX_UNIT_6 * auraR (12 tris, CR >= 3.71:1 over #bc8025; lazy fillStyle => 0 orphan fillStyle)
  const diamondColor =
    qWarderFlash > 0
      ? lerpColorHex(ASH_WARDER_STEADY_CREST_HEX, ASH_WARDER_FLASH_CREST_HEX, qWarderFlash)
      : ASH_WARDER_STEADY_CREST_HEX;
  const diamondAlpha = clamp(0.74 + (0.1 + 0.08 * pulse01) * qWarderFlash, 0, 0.96);
  const activeTealStyled = hexRingStyled || outerRingStyled;
  const activeTealAlpha = hexRingStyled ? hexAlpha : ringAlpha;
  let diamondStyled =
    activeTealStyled && diamondColor === ringColor && diamondAlpha === activeTealAlpha;
  for (let i = 0; i < 6; i += 1) {
    const vx = cx + HEX_UNIT_6[i * 2]! * auraR;
    const vy = cy + HEX_UNIT_6[i * 2 + 1]! * auraR;
    if (
      fillStyledQuadFast(
        g,
        vx,
        vy - dRad,
        vx + dRad,
        vy,
        vx,
        vy + dRad,
        vx - dRad,
        vy,
        diamondColor,
        diamondAlpha,
        clipBounds,
        diamondStyled,
      )
    ) {
      diamondStyled = true;
    }
  }
}

/**
 * Pure read-only predicate for `#9 ash-warder` Broken-Shield Critical Aura-Instability telegraph:
 * returns `true` iff the Warder's front shield is broken (`shield <= 0`) AND its remaining HP is
 * critically low (`0 < hp / maxHp <= 0.40`). Fails closed (`false`) for shielded, healthy
 * (`hp / maxHp > 0.40`), dead (`hp <= 0`), non-`ash-warder`, bare (missing `hp`/`maxHp`), or
 * non-finite snapshots so healthy/baseline rendering stays 100% bit-for-bit identical.
 */
export function isAshWarderCriticalAuraUnstable(
  asher: Pick<AshlingVisualSnapshot, 'shield' | 'hp' | 'maxHp'> & { readonly kind?: string },
): boolean {
  if (asher.kind !== undefined && asher.kind !== 'ash-warder') {
    return false;
  }
  const hp = asher.hp;
  const maxHp = asher.maxHp;
  if (
    hp === undefined ||
    maxHp === undefined ||
    !Number.isFinite(hp) ||
    !Number.isFinite(maxHp) ||
    maxHp <= 0 ||
    hp <= 0
  ) {
    return false;
  }
  if (!Number.isFinite(asher.shield) || asher.shield > 0) {
    return false;
  }
  return hp / maxHp <= ASH_WARDER_CRIT_HP_RATIO;
}

function fillStyledThickSegmentFast(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: number,
  alpha: number,
  clipBounds: TurretClipBounds | undefined,
  alreadyStyled: boolean,
): boolean {
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (!(lenSq > 1e-9)) {
    return false;
  }
  const invLen = (width * 0.5) / Math.sqrt(lenSq);
  const nx = -dy * invLen;
  const ny = dx * invLen;
  return fillStyledQuadFast(
    g,
    x0 + nx,
    y0 + ny,
    x1 + nx,
    y1 + ny,
    x1 - nx,
    y1 - ny,
    x0 - nx,
    y0 - ny,
    color,
    alpha,
    clipBounds,
    alreadyStyled,
  );
}

/**
 * Draws full-detail Ash-Warder (#9) beacon-altar overlay:
 * - Recessed dark slate-teal sanctum plate (4 tris)
 * - Twin lateral wing antenna pylons extending to ±1.28r with glowing teal outer blades,
 *   horizontal core conduits, and mint-teal tip diamonds (20 tris including backing)
 * - Central floating diamond beacon crystal:
 *   - Healthy / shielded / >40% HP: solid mint-teal diamond (`0x74cfc4 -> 0xccfbf1`, 1.35 Hz pulse,
 *     4 tris including dark backing, 32 total overlay tris)
 *   - Broken-shield critical (`shield <= 0 && 0 < hp / maxHp <= 0.40`): hollowed/fractured pulsing
 *     cyan-teal crystal (`◆ -> ◇`, `0x38c9bc -> 0x99f6e4`, 1.85 Hz < 2.0 Hz non-negative pulse,
 *     steady `L <= 0.55` at Flash-OFF, `0 Hz` under `reducedMotion`, 6 tris: Pass-1 `0x101c24@1.0`
 *     backing + Pass-2 outer crystal + Pass-3 `0x0d151d@0.96` fracture void, 34 total overlay tris)
 * - Lower prow altar chevron ribs (4 tris)
 * - Clipped twin teal ocular visors (`fillStyledClippedRectFast`, 4 rects / 0 tris)
 * Total: 32 tris healthy / 34 tris critical (<= 34), EVERY emitted crystal vertex strictly satisfies
 * `y >= cy - 0.70 * r`, zero strokePath, zero allocations, zero orphan/duplicate fillStyle under
 * partial clipping, WCAG >= 3.05:1 vs backing & fracture void, monotonic 0%..100%.
 */
export function drawAshWarderDetailOverlay(
  g: AshlingVisualGraphicsLike,
  asher: AshlingVisualSnapshot,
  cx: number,
  cy: number,
  r: number,
  stride: number,
  flashVisible: boolean,
  flashIntensity: number,
  visualTimeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
    return;
  }
  if (clipBounds !== undefined) {
    if (hasInvalidClipBounds(clipBounds)) {
      return;
    }
    const reachX = r * 1.55 + 6;
    const reachY = r * 1.1 + 6;
    if (
      cx + reachX <= clipBounds.minX ||
      cx - reachX >= clipBounds.maxX ||
      cy + reachY <= clipBounds.minY ||
      cy - reachY >= clipBounds.maxY
    ) {
      return;
    }
  }

  const safeStride = Number.isFinite(stride) ? stride : 0;
  const wingSway = clamp(safeStride * 0.14, -r * 0.08, r * 0.08);
  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const qWarderFlash = quantizeAshWarderFlash(effFlash);
  const timeSec = Number.isFinite(visualTimeMs) ? visualTimeMs * 0.001 : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * ASH_WARDER_AURA_PULSE_HZ)
      : 0;
  const isCriticalUnstable = isAshWarderCriticalAuraUnstable(asher);

  const wingTealColor =
    qWarderFlash > 0
      ? lerpColorHex(ASH_WARDER_STEADY_TEAL_HEX, ASH_WARDER_FLASH_TEAL_HEX, qWarderFlash)
      : ASH_WARDER_STEADY_TEAL_HEX;
  const wingTealAlpha = clamp(0.94 + 0.06 * qWarderFlash, 0, 1);
  const crystalColor =
    effFlash > 0
      ? lerpColorHex(ASH_WARDER_STEADY_CREST_HEX, ASH_WARDER_FLASH_CREST_HEX, effFlash)
      : ASH_WARDER_STEADY_CREST_HEX;
  const crystalAlpha = clamp(0.88 + (0.06 + 0.04 * pulse01) * effFlash, 0, 0.98);

  // 1. Recessed dark slate-teal sanctum plate (6-vert convex CW poly => 4 tris; min y = cy - 0.60r)
  POLY_SCRATCH[0] = cx;
  POLY_SCRATCH[1] = cy - r * 0.6;
  POLY_SCRATCH[2] = cx + r * 0.54;
  POLY_SCRATCH[3] = cy - r * 0.24;
  POLY_SCRATCH[4] = cx + r * 0.48;
  POLY_SCRATCH[5] = cy + r * 0.24;
  POLY_SCRATCH[6] = cx;
  POLY_SCRATCH[7] = cy + r * 0.56;
  POLY_SCRATCH[8] = cx - r * 0.48;
  POLY_SCRATCH[9] = cy + r * 0.24;
  POLY_SCRATCH[10] = cx - r * 0.54;
  POLY_SCRATCH[11] = cy - r * 0.24;
  fillStyledConvexPolyFast(g, POLY_SCRATCH, 6, 0x16222d, 0.96, clipBounds, false);

  // 2. Twin lateral wing antenna pylons extending to ±(1.26r + 2.4) (4 fin + 4 tipBack + 4 blades + 4 conduits + 4 tips = 20 tris)
  const tipR = Math.min(r * 0.2, Math.max(2.2, r * 0.13));
  const tipBackR = tipR + 1.4;
  const rightTipX = cx + r * 1.24;
  const rightTipY = cy - r * 0.04 + wingSway;
  const leftTipX = cx - r * 1.24;
  const leftTipY = cy - r * 0.04 - wingSway;
  let wingFinStyled = false;
  // Right dark-steel wing fin backing (widened +2.4px outer to enclose 2.2px teal blade with zero overhang)
  wingFinStyled =
    fillStyledQuadFast(
      g,
      cx + r * 0.78,
      cy - r * 0.36 + wingSway,
      cx + r * 1.26 + 2.4,
      cy - r * 0.22 - 1.2 + wingSway,
      cx + r * 1.16 + 2.4,
      cy + r * 0.26 + 1.4 + wingSway,
      cx + r * 0.72,
      cy + r * 0.32 + wingSway,
      0x16222d,
      0.98,
      clipBounds,
      wingFinStyled,
    ) || wingFinStyled;
  // Left dark-steel wing fin backing
  wingFinStyled =
    fillStyledQuadFast(
      g,
      cx - r * 0.78,
      cy - r * 0.36 - wingSway,
      cx - r * 0.72,
      cy + r * 0.32 - wingSway,
      cx - r * 1.16 - 2.4,
      cy + r * 0.26 + 1.4 - wingSway,
      cx - r * 1.26 - 2.4,
      cy - r * 0.22 - 1.2 - wingSway,
      0x16222d,
      0.98,
      clipBounds,
      wingFinStyled,
    ) || wingFinStyled;
  // Pass-1 dark backing diamonds behind wing-tip emitters (0 extra fillStyle calls; total overlay 32 healthy / 34 critical <= 34 tris)
  wingFinStyled =
    fillStyledQuadFast(
      g,
      rightTipX,
      rightTipY - tipBackR,
      rightTipX + tipBackR,
      rightTipY,
      rightTipX,
      rightTipY + tipBackR,
      rightTipX - tipBackR,
      rightTipY,
      0x16222d,
      0.98,
      clipBounds,
      wingFinStyled,
    ) || wingFinStyled;
  fillStyledQuadFast(
    g,
    leftTipX,
    leftTipY - tipBackR,
    leftTipX + tipBackR,
    leftTipY,
    leftTipX,
    leftTipY + tipBackR,
    leftTipX - tipBackR,
    leftTipY,
    0x16222d,
    0.98,
    clipBounds,
    wingFinStyled,
  );

  // Glowing teal outer wing antenna blades & horizontal conduits (batched lazy fillStyle: 4 -> 1; 0 orphan fillStyle; 8 tris)
  let wingTealStyled = false;
  wingTealStyled =
    fillStyledThickSegmentFast(
      g,
      cx + r * 1.26,
      cy - r * 0.2 + wingSway,
      cx + r * 1.16,
      cy + r * 0.24 + wingSway,
      2.2,
      wingTealColor,
      wingTealAlpha,
      clipBounds,
      wingTealStyled,
    ) || wingTealStyled;
  wingTealStyled =
    fillStyledThickSegmentFast(
      g,
      cx - r * 1.26,
      cy - r * 0.2 - wingSway,
      cx - r * 1.16,
      cy + r * 0.24 - wingSway,
      2.2,
      wingTealColor,
      wingTealAlpha,
      clipBounds,
      wingTealStyled,
    ) || wingTealStyled;

  // Horizontal antenna conduits linking wings to central altar core (4 tris)
  wingTealStyled =
    fillStyledThickSegmentFast(
      g,
      cx + r * 0.42,
      cy - r * 0.14,
      cx + r * 1.18,
      cy - r * 0.06 + wingSway,
      1.8,
      wingTealColor,
      wingTealAlpha,
      clipBounds,
      wingTealStyled,
    ) || wingTealStyled;
  wingTealStyled =
    fillStyledThickSegmentFast(
      g,
      cx - r * 0.42,
      cy - r * 0.14,
      cx - r * 1.18,
      cy - r * 0.06 - wingSway,
      1.8,
      wingTealColor,
      wingTealAlpha,
      clipBounds,
      wingTealStyled,
    ) || wingTealStyled;
  let lastStyleWasWingTeal = wingTealStyled;

  // Glowing wing-tip emitter diamonds at ±1.24r (4 tris)
  let wingTipStyled = false;
  wingTipStyled =
    fillStyledQuadFast(
      g,
      rightTipX,
      rightTipY - tipR,
      rightTipX + tipR,
      rightTipY,
      rightTipX,
      rightTipY + tipR,
      rightTipX - tipR,
      rightTipY,
      crystalColor,
      wingTealAlpha,
      clipBounds,
      wingTipStyled,
    ) || wingTipStyled;
  wingTipStyled =
    fillStyledQuadFast(
      g,
      leftTipX,
      leftTipY - tipR,
      leftTipX + tipR,
      leftTipY,
      leftTipX,
      leftTipY + tipR,
      leftTipX - tipR,
      leftTipY,
      crystalColor,
      wingTealAlpha,
      clipBounds,
      wingTipStyled,
    ) || wingTipStyled;
  if (wingTipStyled) {
    lastStyleWasWingTeal = false;
  }

  // 3. Central floating diamond beacon crystal at (cx, cy - r * 0.14) (4 tris healthy / 6 tris critical; strictly y >= cy - 0.70r)
  const emitCy = cy - r * 0.14;
  let crystalDrewAny = false;
  if (isCriticalUnstable) {
    const critPulse01 =
      effFlash > 0 && !reducedMotion
        ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * ASH_WARDER_CRIT_PULSE_HZ)
        : 0;
    const critOuterColor =
      effFlash > 0
        ? lerpColorHex(ASH_WARDER_CRIT_STEADY_HEX, ASH_WARDER_CRIT_FLASH_HEX, effFlash)
        : ASH_WARDER_CRIT_STEADY_HEX;
    const critOuterAlpha = clamp(0.9 + (0.05 + 0.04 * critPulse01) * effFlash, 0.9, 0.99);
    const critEmitR =
      Math.min(r * 0.36, Math.max(3.6, r * 0.25)) *
      (1 + (0.04 + 0.08 * critPulse01) * effFlash);
    const backR = Math.min(critEmitR + 2.2, r * 0.56);
    const crackR = Math.min(
      critEmitR - 1.4,
      Math.max(1.8, critEmitR * (0.44 + 0.06 * critPulse01 * effFlash)),
    );
    // Pass-1 dark backing diamond (2 tris)
    crystalDrewAny =
      fillStyledQuadFast(
        g,
        cx,
        emitCy - backR,
        cx + backR,
        emitCy,
        cx,
        emitCy + backR,
        cx - backR,
        emitCy,
        ASH_WARDER_CRIT_BACK_HEX,
        1,
        clipBounds,
        false,
      ) || crystalDrewAny;
    // Pass-2 outer glowing fractured cyan-teal crystal (2 tris)
    crystalDrewAny =
      fillStyledQuadFast(
        g,
        cx,
        emitCy - critEmitR,
        cx + critEmitR,
        emitCy,
        cx,
        emitCy + critEmitR,
        cx - critEmitR,
        emitCy,
        critOuterColor,
        critOuterAlpha,
        clipBounds,
        false,
      ) || crystalDrewAny;
    // Pass-3 inner dark-obsidian stress-fracture void diamond (◆ -> ◇; 2 tris)
    if (crackR > 0) {
      crystalDrewAny =
        fillStyledQuadFast(
          g,
          cx,
          emitCy - crackR,
          cx + crackR,
          emitCy,
          cx,
          emitCy + crackR,
          cx - crackR,
          emitCy,
          ASH_WARDER_CRIT_VOID_HEX,
          0.96,
          clipBounds,
          false,
        ) || crystalDrewAny;
    }
  } else {
    const pulseScale = 1 + (0.04 + 0.07 * pulse01) * effFlash;
    const emitR = Math.min(r * 0.36, Math.max(3.6, r * 0.25)) * pulseScale;
    const backR = Math.min(emitR + 2.2, r * 0.56);
    crystalDrewAny =
      fillStyledQuadFast(
        g,
        cx,
        emitCy - backR,
        cx + backR,
        emitCy,
        cx,
        emitCy + backR,
        cx - backR,
        emitCy,
        0x243442,
        1,
        clipBounds,
        false,
      ) || crystalDrewAny;
    crystalDrewAny =
      fillStyledQuadFast(
        g,
        cx,
        emitCy - emitR,
        cx + emitR,
        emitCy,
        cx,
        emitCy + emitR,
        cx - emitR,
        emitCy,
        crystalColor,
        crystalAlpha,
        clipBounds,
        false,
      ) || crystalDrewAny;
  }
  if (crystalDrewAny) {
    lastStyleWasWingTeal = false;
  }

  // 4. Lower prow altar chevron ribs (batched lazy fillStyle: 2 -> 1; 0 orphan/dup fillStyle; 4 tris)
  let prowRibStyled = lastStyleWasWingTeal;
  prowRibStyled =
    fillStyledThickSegmentFast(
      g,
      cx - r * 0.64,
      cy + r * 0.46,
      cx,
      cy + r * 0.88,
      1.8,
      wingTealColor,
      wingTealAlpha,
      clipBounds,
      prowRibStyled,
    ) || prowRibStyled;
  fillStyledThickSegmentFast(
    g,
    cx + r * 0.64,
    cy + r * 0.46,
    cx,
    cy + r * 0.88,
    1.8,
    wingTealColor,
    wingTealAlpha,
    clipBounds,
    prowRibStyled,
  );

  // 5. Clipped twin teal ocular visors (4 clipped rects / 0 tris; WCAG >= 3.0:1 vs hull & asphalt)
  const visorOuterColor =
    qWarderFlash > 0 ? lerpColorHex(0x67ccc0, 0x5eead4, qWarderFlash) : 0x67ccc0;
  const visorOuterAlpha = clamp(0.9 + 0.1 * qWarderFlash, 0, 1);
  const visorInnerColor =
    effFlash > 0 ? lerpColorHex(0x9be3da, ASH_WARDER_FLASH_CREST_HEX, effFlash) : 0x9be3da;
  const visorInnerAlpha = clamp(0.92 + 0.08 * effFlash, 0, 1);
  const visorW = r * 0.34;
  const visorH = Math.max(3.5, r * 0.18);
  const innerW = r * 0.14;
  const innerH = Math.max(1.8, r * 0.08);
  let visorOuterStyled = false;
  visorOuterStyled =
    fillStyledClippedRectFast(
      g,
      cx - r * 0.46,
      cy + r * 0.32,
      visorW,
      visorH,
      visorOuterColor,
      visorOuterAlpha,
      clipBounds,
      visorOuterStyled,
    ) || visorOuterStyled;
  fillStyledClippedRectFast(
    g,
    cx + r * 0.12,
    cy + r * 0.32,
    visorW,
    visorH,
    visorOuterColor,
    visorOuterAlpha,
    clipBounds,
    visorOuterStyled,
  );
  let visorInnerStyled = false;
  visorInnerStyled =
    fillStyledClippedRectFast(
      g,
      cx - r * 0.36,
      cy + r * 0.36,
      innerW,
      innerH,
      visorInnerColor,
      visorInnerAlpha,
      clipBounds,
      visorInnerStyled,
    ) || visorInnerStyled;
  fillStyledClippedRectFast(
    g,
    cx + r * 0.22,
    cy + r * 0.36,
    innerW,
    innerH,
    visorInnerColor,
    visorInnerAlpha,
    clipBounds,
    visorInnerStyled,
  );
}

interface MutableAuraCollapseSlot {
  active: boolean;
  bright: boolean;
  x: number;
  y: number;
  auraRadius: number;
  elapsedMs: number;
  spawnSeq: number;
  ringRadius: number;
  shardRadius: number;
  shardHalfSize: number;
}

function createEmptyAuraCollapseSlot(): MutableAuraCollapseSlot {
  return {
    active: false,
    bright: true,
    x: 0,
    y: 0,
    auraRadius: 101.25,
    elapsedMs: 0,
    spawnSeq: 0,
    ringRadius: 101.25,
    shardRadius: 101.25,
    shardHalfSize: 5,
  };
}

/**
 * Fixed-capacity (6 slots) zero-allocation Bulwark Aura collapse burst pool triggered on `#9 ash-warder`
 * death. Renders an inward-collapsing 6-sided hex ring (`1.0 -> 0.25`) + 6 inward-collapsing radial
 * vertex shards over `280ms`, clipped to highway bounds, zero WebGL strokePath, Flash-OFF..ON monotonic,
 * with a `340ms` WCAG 2.1 SC 2.3.1 bright-ring refractory gate (`<= 2.94 Hz`) that downgrades rapid
 * repeat spawns to a soft non-strobe teal-slate cue (`|ΔL| <= 0.0782 < 0.085` including ring+shard
 * vertex overlap across asphalt, lane stripe, centerline, hazard stripe, and `2x #9` peak teal aura).
 */
export class AshlingAuraCollapsePool {
  private readonly slots: MutableAuraCollapseSlot[];
  private activeCount = 0;
  private spawnCounter = 0;
  private brightCooldownMs = 0;

  public constructor() {
    this.slots = [];
    for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
      this.slots.push(createEmptyAuraCollapseSlot());
    }
  }

  public triggerAuraCollapse(x: number, y: number, auraRadius: number): void {
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(auraRadius) ||
      auraRadius <= 0
    ) {
      return;
    }
    const safeR = clamp(auraRadius, 24, 320);

    const isBright = this.brightCooldownMs <= 0;
    if (isBright) {
      this.brightCooldownMs = ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS;
    }

    // [R71-F4] Bright-preserving zero-GC slot eviction: prefer inactive slot; when full and
    // incoming !isBright, evict oldest !bright slot so an active bright burst keeps its full 280ms fade.
    let chosenIdx = -1;
    let oldestAnyIdx = 0;
    let oldestAnyElapsed = -1;
    let oldestAnySeq = Number.POSITIVE_INFINITY;
    let oldestDimIdx = -1;
    let oldestDimElapsed = -1;
    let oldestDimSeq = Number.POSITIVE_INFINITY;
    for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active) {
        chosenIdx = i;
        break;
      }
      if (
        slot.elapsedMs > oldestAnyElapsed ||
        (slot.elapsedMs === oldestAnyElapsed && slot.spawnSeq < oldestAnySeq)
      ) {
        oldestAnyElapsed = slot.elapsedMs;
        oldestAnySeq = slot.spawnSeq;
        oldestAnyIdx = i;
      }
      if (
        !isBright &&
        !slot.bright &&
        (slot.elapsedMs > oldestDimElapsed ||
          (slot.elapsedMs === oldestDimElapsed && slot.spawnSeq < oldestDimSeq))
      ) {
        oldestDimElapsed = slot.elapsedMs;
        oldestDimSeq = slot.spawnSeq;
        oldestDimIdx = i;
      }
    }
    if (chosenIdx === -1) {
      chosenIdx = !isBright && oldestDimIdx !== -1 ? oldestDimIdx : oldestAnyIdx;
    }

    const slot = this.slots[chosenIdx]!;
    if (!slot.active) {
      this.activeCount += 1;
    }
    this.spawnCounter += 1;
    slot.active = true;
    slot.bright = isBright;
    slot.x = x;
    slot.y = y;
    slot.auraRadius = safeR;
    slot.elapsedMs = 0;
    slot.spawnSeq = this.spawnCounter;
    this.syncSlotKinematics(slot);
  }

  public update(effDtMs: number): void {
    const dt = sanitizeDtMs(effDtMs);
    if (this.brightCooldownMs > 0) {
      this.brightCooldownMs = Math.max(0, this.brightCooldownMs - dt);
    }
    if (this.activeCount <= 0) {
      return;
    }
    let live = 0;
    for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active) {
        continue;
      }
      slot.elapsedMs += dt;
      if (slot.elapsedMs >= AURA_COLLAPSE_LIFE_MS) {
        slot.active = false;
        slot.bright = false;
        continue;
      }
      this.syncSlotKinematics(slot);
      live += 1;
    }
    this.activeCount = live;
  }

  public draw(
    g: AshlingVisualGraphicsLike,
    flashVisible: boolean,
    flashIntensity: number,
    clipBounds?: TurretClipBounds,
    passMode: AshlingFxPoolPassMode = 'both',
  ): void {
    if (this.activeCount <= 0) {
      return;
    }
    if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
      return;
    }

    const drawBacking = passMode !== 'core';
    const drawCore = passMode !== 'backing';

    // [ed7431e1 #3 / Commit 35AN 0b21e97d #2] Pass 1 (pool-wide bright-only): emit ALL 0x0d1015 dark contour
    // backings across every active bright slot strictly BEFORE Pass 2 foregrounds (and cross-pool when paired
    // with AshlingShieldShatterPool via passMode = 'backing' -> 'core').
    // (!bright stays 100% single-pass unbacked so WCAG 2.3.1 |ΔL| <= 0.085 remains strictly intact)
    if (drawBacking) {
      for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
        const slot = this.slots[i]!;
        if (!slot.active || !slot.bright) {
          continue;
        }
        const lifeT = clamp01(slot.elapsedMs / AURA_COLLAPSE_LIFE_MS);
        const fade = Math.pow(1 - lifeT, 1.1);
        if (fade <= 0.02) {
          continue;
        }
        const ringWidth = 2.8 - 1.0 * lifeT;
        const radialLen = slot.shardHalfSize * 1.45;
        const perpHalf = slot.shardHalfSize * 0.62;
        const backAlpha = 0.86 * fade;
        let backStyled = drawRingFast(
          g,
          slot.x,
          slot.y,
          slot.ringRadius,
          HEX_UNIT_6,
          ringWidth + 2.2,
          0x0d1015,
          backAlpha,
          clipBounds,
        );
        const backRadialLen = radialLen + 2.6;
        const backPerpHalf = perpHalf + 1.4;
        for (let k = 0; k < 6; k += 1) {
          const ux = HEX_UNIT_6[k * 2]!;
          const uy = HEX_UNIT_6[k * 2 + 1]!;
          const sx = slot.x + ux * slot.shardRadius;
          const sy = slot.y + uy * slot.shardRadius;
          const px = -uy * backPerpHalf;
          const py = ux * backPerpHalf;
          if (
            fillStyledQuadFast(
              g,
              sx - ux * backRadialLen,
              sy - uy * backRadialLen,
              sx + px,
              sy + py,
              sx + ux * backRadialLen,
              sy + uy * backRadialLen,
              sx - px,
              sy - py,
              0x0d1015,
              backAlpha,
              clipBounds,
              backStyled,
            )
          ) {
            backStyled = true;
          }
        }
      }
    }

    if (!drawCore) {
      return;
    }

    const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
    const qWarderFlash = quantizeAshWarderFlash(effFlash);
    const brightRingColor =
      qWarderFlash > 0
        ? lerpColorHex(ASH_WARDER_STEADY_TEAL_HEX, ASH_WARDER_FLASH_TEAL_HEX, qWarderFlash)
        : ASH_WARDER_STEADY_TEAL_HEX;
    const brightShardColor =
      effFlash > 0
        ? lerpColorHex(ASH_WARDER_STEADY_CREST_HEX, ASH_WARDER_FLASH_CREST_HEX, effFlash)
        : ASH_WARDER_STEADY_CREST_HEX;
    const brightRingPeakAlpha = 0.88 + 0.08 * qWarderFlash;
    const brightShardPeakAlpha = 0.8 + 0.16 * effFlash;

    const throttledRingColor =
      effFlash > 0
        ? lerpColorHex(
            AURA_COLLAPSE_THROTTLED_RING_STEADY_HEX,
            AURA_COLLAPSE_THROTTLED_RING_FLASH_HEX,
            effFlash,
          )
        : AURA_COLLAPSE_THROTTLED_RING_STEADY_HEX;
    const throttledShardColor =
      effFlash > 0
        ? lerpColorHex(
            AURA_COLLAPSE_THROTTLED_SHARD_STEADY_HEX,
            AURA_COLLAPSE_THROTTLED_SHARD_FLASH_HEX,
            effFlash,
          )
        : AURA_COLLAPSE_THROTTLED_SHARD_STEADY_HEX;
    // Count active throttled bursts so 2..6 overlapping rapid #9 collapses share the <= 0.085 |ΔL| WCAG 2.3.1 budget
    // while keeping a single throttled burst (activeThrottledCount === 1) 100% bit-identical.
    let activeThrottledCount = 0;
    for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active || slot.bright) {
        continue;
      }
      const lifeT = clamp01(slot.elapsedMs / AURA_COLLAPSE_LIFE_MS);
      if (Math.pow(1 - lifeT, 1.1) > 0.02) {
        activeThrottledCount += 1;
      }
    }
    const throttledInvCount = activeThrottledCount > 1 ? 1 / activeThrottledCount : 1;
    const throttledRingPeakAlpha = (0.11 + 0.03 * effFlash) * throttledInvCount;
    const throttledShardPeakAlpha = (0.08 + 0.02 * effFlash) * throttledInvCount;

    // Pass 2 (pool-wide foregrounds): inward-collapsing 6-sided hex ring & 6 vertex diamond shards
    for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active) {
        continue;
      }
      const lifeT = clamp01(slot.elapsedMs / AURA_COLLAPSE_LIFE_MS);
      const fade = Math.pow(1 - lifeT, 1.1);
      if (fade <= 0.02) {
        continue;
      }

      const ringColor = slot.bright ? brightRingColor : throttledRingColor;
      const shardColor = slot.bright ? brightShardColor : throttledShardColor;
      const ringPeakAlpha = slot.bright ? brightRingPeakAlpha : throttledRingPeakAlpha;
      const shardPeakAlpha = slot.bright ? brightShardPeakAlpha : throttledShardPeakAlpha;

      const ringWidth = 2.8 - 1.0 * lifeT;
      const radialLen = slot.shardHalfSize * 1.45;
      const perpHalf = slot.shardHalfSize * 0.62;

      // Inward-collapsing 6-sided hex ring (1.0 -> 0.25 auraRadius)
      drawRingFast(
        g,
        slot.x,
        slot.y,
        slot.ringRadius,
        HEX_UNIT_6,
        ringWidth,
        ringColor,
        ringPeakAlpha * fade,
        clipBounds,
      );

      // Six inward-collapsing vertex diamond shards along HEX_UNIT_6 (lazy batched fillStyle => 0 orphan fillStyle)
      const shardAlpha = shardPeakAlpha * fade;
      let shardStyled = false;
      for (let k = 0; k < 6; k += 1) {
        const ux = HEX_UNIT_6[k * 2]!;
        const uy = HEX_UNIT_6[k * 2 + 1]!;
        const sx = slot.x + ux * slot.shardRadius;
        const sy = slot.y + uy * slot.shardRadius;
        const px = -uy * perpHalf;
        const py = ux * perpHalf;
        if (
          fillStyledQuadFast(
            g,
            sx - ux * radialLen,
            sy - uy * radialLen,
            sx + px,
            sy + py,
            sx + ux * radialLen,
            sy + uy * radialLen,
            sx - px,
            sy - py,
            shardColor,
            shardAlpha,
            clipBounds,
            shardStyled,
          )
        ) {
          shardStyled = true;
        }
      }
    }
  }

  public reset(preserveCooldown = false): void {
    for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      slot.active = false;
      slot.bright = false;
      slot.elapsedMs = 0;
      slot.spawnSeq = 0;
    }
    this.activeCount = 0;
    this.brightCooldownMs =
      preserveCooldown && Number.isFinite(this.brightCooldownMs) && this.brightCooldownMs > 0
        ? Math.min(this.brightCooldownMs, ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS)
        : 0;
  }

  /**
   * [R71-F4] Cross-channel WCAG 2.3.1 anti-strobe bright-gate interlock hook:
   * monotonically raises this pool's bright refractory cooldown (clamped to `[0, 340]ms`,
   * ignoring non-finite or `<= 0` inputs, zero heap allocations).
   */
  public notifyExternalBrightBurst(
    cooldownMs = ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS,
  ): void {
    if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) {
      return;
    }
    const clamped = Math.min(ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS, cooldownMs);
    if (clamped > this.brightCooldownMs) {
      this.brightCooldownMs = clamped;
    }
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public getBrightActiveCount(): number {
    let count = 0;
    for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (slot.active && slot.bright) {
        count += 1;
      }
    }
    return count;
  }

  public hasActiveBrightCooldown(): boolean {
    return this.brightCooldownMs > 0;
  }

  public getBrightCooldownMs(): number {
    return this.brightCooldownMs;
  }

  public getBrightCooldownRemainingMs(): number {
    return this.brightCooldownMs;
  }

  public isActive(): boolean {
    return this.activeCount > 0;
  }

  private syncSlotKinematics(slot: MutableAuraCollapseSlot): void {
    const lifeT = clamp01(slot.elapsedMs / AURA_COLLAPSE_LIFE_MS);
    const eased = easeOutQuad(lifeT);
    slot.ringRadius = slot.auraRadius * (1 - 0.75 * eased);
    slot.shardRadius = slot.auraRadius * (1 - 0.78 * eased);
    const baseHalf = clamp(slot.auraRadius * 0.06, 3.6, 6.2);
    slot.shardHalfSize = Math.max(1.6, baseHalf * (1 - 0.55 * lifeT));
  }
}

/**
 * Computes the maximum outer radial extent (from unit center `(cx, cy)`) of `#10 flare-skitter`'s
 * near-detonation pounce warning arc (including max 1.8 Hz pulse +0.45 px and dark backing half-width +1.9 px).
 */
export function computeFlareSkitterPounceArcOuterRadius(
  r: number,
  hasShield: boolean,
  hasHeavyFrontShield = false,
): number {
  if (!Number.isFinite(r) || r <= 0) {
    return 0;
  }
  const pounceArcBaseR = hasHeavyFrontShield
    ? Math.max(r * 1.46 + 4.0, r * 1.12 + 12.6)
    : hasShield
      ? Math.max(r * 1.46 + 4.0, r * 1.12 + 10.6)
      : r * 1.46 + 4.0;
  return pounceArcBaseR + 0.45 + 1.9;
}

/**
 * Draws full-detail `#10 flare-skitter` bulbous powder-sac beetle overlay:
 * 1. Dorsal ribbed dark carapace brackets (`0x2c313c` + `0x1b1f27` rib seams, 4 tris)
 * 2. Short rear tail ignition vent strictly at `y < cy - 0.72r` (`0x1b1f27` housing + Flash-modulated `0xd99226 -> 0xfba83c` vent, 2 tris)
 * 3. Twin serrated dark-chitin forward pincers strictly at `y > cy + 0.55r` (`0x1b1f27`, 4 tris) with Flash-modulated glowing amber inner tips (`0xd99226 -> 0xfba83c`, 2 tris) + twin Flash-modulated forward eyes (`fillClippedRectFast`, 0 tris)
 * 4. Pulsing volatile dorsal powder-sac core centered at `(cx, cy - r * 0.08)` driven by `fillVolatileCoreVisualTone`
 *    (`1.8 Hz < 2.0 Hz`, steady `scale = 1.0` when Flash-OFF): outer hex ring (12 tris) + volatile hex sac (4 tris) in `amberAccentColor` (`0xd99226 -> 0xfba83c`) + bright inner core diamond (2 tris)
 * Total: 30 tris (<= 32), zero WebGL strokePath, zero per-frame allocations, strictly clipped to `clipBounds` (both WebGL and Canvas2D fallback),
 * WCAG >= 3.01:1 across ALL 4 dark road surfaces (`#1e2128`, `#25282f`, `#2c303a`, `#333845`) PLUS 1x & 2x `#9 ash-warder` peak teal aura at matching flash levels,
 * strictly per-layer monotonic `0% < 5% < 25% < 50% < 75% < 100%`.
 */
export function drawFlareSkitterDetailOverlay(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  flashEnabled: boolean,
  flashIntensity: number,
  visualTimeMs: number,
  clipBounds?: TurretClipBounds,
  compactRearVent = false,
  nearDetonation = false,
  hasShield = false,
  reducedMotion = false,
  hasHeavyFrontShield = false,
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
    return;
  }
  const pounceArcBaseR = hasHeavyFrontShield
    ? Math.max(r * 1.46 + 4.0, r * 1.12 + 12.6)
    : hasShield
      ? Math.max(r * 1.46 + 4.0, r * 1.12 + 10.6)
      : r * 1.46 + 4.0;
  if (clipBounds !== undefined) {
    if (hasInvalidClipBounds(clipBounds)) {
      return;
    }
    const maxReach = nearDetonation
      ? Math.max(pounceArcBaseR + 2.6, r + 6.5)
      : Math.max(r * 1.25 + 2.5, Math.max(4.0, r * 0.42) * 1.2 + 3.0);
    if (
      cx + maxReach <= clipBounds.minX ||
      cx - maxReach >= clipBounds.maxX ||
      cy + maxReach <= clipBounds.minY ||
      cy - maxReach >= clipBounds.maxY
    ) {
      return;
    }
  }

  const effFlash = resolveEffectiveFlash(flashEnabled, flashIntensity);
  const effectiveTimeMs = reducedMotion ? 0 : visualTimeMs;
  const vTone = fillVolatileCoreVisualTone(
    FLARE_SKITTER_TONE_SCRATCH,
    flashEnabled && effFlash > 0,
    effFlash,
    effectiveTimeMs,
  );
  const safeTimeSec = Number.isFinite(effectiveTimeMs) ? effectiveTimeMs * 0.001 : 0;
  const pouncePulse01 =
    nearDetonation && effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * FLARE_SKITTER_POUNCE_PULSE_HZ)
      : 0;
  // Lift alphas cleanly & use warm golden-amber (0xd99226 -> 0xfba83c) so every glowing primitive clears
  // WCAG >= 3.01:1 over ALL 4 dark road surfaces (#1e2128, #25282f, #2c303a, #333845) PLUS 1x and 2x
  // #9 ash-warder peak teal aura (0.06 + 0.08 * effFlash), while staying time-invariant at Flash-OFF
  // and strictly per-layer monotonic across 0/5/25/50/75/100%.
  const outerAlpha = clamp(0.84 + (vTone.outerAlpha - 0.7) * 0.65, 0.84, 1);
  const coreAlpha = clamp(0.84 + (vTone.coreAlpha - 0.44) * 1.2, 0.84, 0.98);
  const amberAccentColor =
    effFlash > 0
      ? lerpColorHex(FLARE_SKITTER_STEADY_HEX, FLARE_SKITTER_FLASH_OUTER_HEX, effFlash)
      : FLARE_SKITTER_STEADY_HEX;
  const pounceRingAlpha = clamp(0.9 + (0.04 + 0.03 * pouncePulse01) * effFlash, 0.9, 0.97);
  const ventAlpha = nearDetonation ? pounceRingAlpha : clamp(0.86 + 0.14 * effFlash, 0.86, 1);
  const tipAlpha = clamp(0.88 + 0.12 * effFlash, 0.88, 1);

  let activeColor = -1;
  let activeAlpha = -1;

  // 1. Dorsal ribbed dark carapace brackets framing the bulbous powder sac (4 tris + clipped rib seams)
  if (
    fillStyledQuadFast(
      g,
      cx - r * 1.04,
      cy - r * 0.34,
      cx - r * 0.6,
      cy - r * 0.4,
      cx - r * 0.64,
      cy + r * 0.36,
      cx - r * 1.06,
      cy + r * 0.22,
      0x2c313c,
      0.98,
      clipBounds,
      activeColor === 0x2c313c && activeAlpha === 0.98,
    )
  ) {
    activeColor = 0x2c313c;
    activeAlpha = 0.98;
  }
  if (
    fillStyledQuadFast(
      g,
      cx + r * 0.6,
      cy - r * 0.4,
      cx + r * 1.04,
      cy - r * 0.34,
      cx + r * 1.06,
      cy + r * 0.22,
      cx + r * 0.64,
      cy + r * 0.36,
      0x2c313c,
      0.98,
      clipBounds,
      activeColor === 0x2c313c && activeAlpha === 0.98,
    )
  ) {
    activeColor = 0x2c313c;
    activeAlpha = 0.98;
  }
  // Ribbed chitin groove lines across both dorsal brackets (0 tris)
  const ribH = Math.max(1.2, r * 0.11);
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 1.0,
      cy - r * 0.18,
      r * 0.36,
      ribH,
      0x1b1f27,
      0.96,
      clipBounds,
      activeColor === 0x1b1f27 && activeAlpha === 0.96,
    )
  ) {
    activeColor = 0x1b1f27;
    activeAlpha = 0.96;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 1.02,
      cy + r * 0.04,
      r * 0.36,
      ribH,
      0x1b1f27,
      0.96,
      clipBounds,
      activeColor === 0x1b1f27 && activeAlpha === 0.96,
    )
  ) {
    activeColor = 0x1b1f27;
    activeAlpha = 0.96;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx + r * 0.64,
      cy - r * 0.18,
      r * 0.36,
      ribH,
      0x1b1f27,
      0.96,
      clipBounds,
      activeColor === 0x1b1f27 && activeAlpha === 0.96,
    )
  ) {
    activeColor = 0x1b1f27;
    activeAlpha = 0.96;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx + r * 0.66,
      cy + r * 0.04,
      r * 0.36,
      ribH,
      0x1b1f27,
      0.96,
      clipBounds,
      activeColor === 0x1b1f27 && activeAlpha === 0.96,
    )
  ) {
    activeColor = 0x1b1f27;
    activeAlpha = 0.96;
  }

  // 2. Short rear tail ignition vent strictly at y < cy - 0.72r (0-tri dark backing + housing + 2-tri vent)
  // [AUD2-C2-01] When an active Bulwark / Law-2 top protection crown sits above the dorsal edge (`compactRearVent`),
  // tuck the ignition vent & its dark backing cleanly inside cy - r * 0.98 - 1.25 so it clears the crown inner arc with 0 SAT overlap.
  // [Commit 35U] When `nearDetonation` (y >= 600) and `!compactRearVent`, elongate the incandescent gold tail fuse flame
  // up to `cy - r - 4.50` (backing <= `cy - r - 5.90`, strictly clearing overhead HP bar `cy - r - 7.50` by >= 1.60px across all r).
  const normalVentTipY = cy - r * (1.02 + 0.08 * effFlash);
  const pounceFuseTipY = cy - r - (3.6 + 0.6 * effFlash + 0.3 * pouncePulse01 * effFlash);
  const ventTipY = compactRearVent
    ? cy - r * (0.94 + 0.04 * effFlash)
    : nearDetonation
      ? Math.min(normalVentTipY, pounceFuseTipY)
      : normalVentTipY;
  const ventBackTopPad = compactRearVent ? 1.25 : nearDetonation ? 1.4 : 1.6;
  const ventTipHalfW = nearDetonation && !compactRearVent ? r * 0.11 : r * 0.14;
  const ventBaseHalfW = nearDetonation && !compactRearVent ? r * 0.24 : r * 0.22;
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 0.3 - 1.2,
      ventTipY - ventBackTopPad,
      r * 0.6 + 2.4,
      cy - r * 0.74 - ventTipY + ventBackTopPad + 0.6,
      0x0d1015,
      0.84,
      clipBounds,
      activeColor === 0x0d1015 && activeAlpha === 0.84,
    )
  ) {
    activeColor = 0x0d1015;
    activeAlpha = 0.84;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 0.3,
      cy - r * 0.94,
      r * 0.6,
      r * 0.2,
      0x1b1f27,
      0.98,
      clipBounds,
      activeColor === 0x1b1f27 && activeAlpha === 0.98,
    )
  ) {
    activeColor = 0x1b1f27;
    activeAlpha = 0.98;
  }
  if (
    fillStyledQuadFast(
      g,
      cx - ventTipHalfW,
      ventTipY,
      cx + ventTipHalfW,
      ventTipY,
      cx + ventBaseHalfW,
      cy - r * 0.74,
      cx - ventBaseHalfW,
      cy - r * 0.74,
      amberAccentColor,
      ventAlpha,
      clipBounds,
      activeColor === amberAccentColor && activeAlpha === ventAlpha,
    )
  ) {
    activeColor = amberAccentColor;
    activeAlpha = ventAlpha;
  }

  // 3. Twin serrated dark-chitin forward pincers strictly at y > cy + 0.55r (4 dark tris + 2 glowing amber tips)
  if (
    fillStyledQuadFast(
      g,
      cx - r * 0.74,
      cy + r * 0.58,
      cx - r * 0.42,
      cy + r * 0.62,
      cx - r * 0.18,
      cy + r * 1.18,
      cx - r * 0.52,
      cy + r * 1.06,
      0x1b1f27,
      0.98,
      clipBounds,
      activeColor === 0x1b1f27 && activeAlpha === 0.98,
    )
  ) {
    activeColor = 0x1b1f27;
    activeAlpha = 0.98;
  }
  if (
    fillStyledQuadFast(
      g,
      cx + r * 0.42,
      cy + r * 0.62,
      cx + r * 0.74,
      cy + r * 0.58,
      cx + r * 0.52,
      cy + r * 1.06,
      cx + r * 0.18,
      cy + r * 1.18,
      0x1b1f27,
      0.98,
      clipBounds,
      activeColor === 0x1b1f27 && activeAlpha === 0.98,
    )
  ) {
    activeColor = 0x1b1f27;
    activeAlpha = 0.98;
  }
  if (
    fillStyledTriFast(
      g,
      cx - r * 0.44,
      cy + r * 0.72,
      cx - r * 0.26,
      cy + r * 0.78,
      cx - r * 0.16,
      cy + r * 1.16,
      amberAccentColor,
      tipAlpha,
      clipBounds,
      activeColor === amberAccentColor && activeAlpha === tipAlpha,
    )
  ) {
    activeColor = amberAccentColor;
    activeAlpha = tipAlpha;
  }
  if (
    fillStyledTriFast(
      g,
      cx + r * 0.26,
      cy + r * 0.78,
      cx + r * 0.44,
      cy + r * 0.72,
      cx + r * 0.16,
      cy + r * 1.16,
      amberAccentColor,
      tipAlpha,
      clipBounds,
      activeColor === amberAccentColor && activeAlpha === tipAlpha,
    )
  ) {
    activeColor = amberAccentColor;
    activeAlpha = tipAlpha;
  }

  // Twin Flash-modulated forward eyes behind the pincers (clipped rects, 0 tris)
  const eyeColor =
    effFlash > 0
      ? lerpColorHex(FLARE_SKITTER_STEADY_EYE_HEX, FLARE_SKITTER_FLASH_EYE_HEX, effFlash)
      : FLARE_SKITTER_STEADY_EYE_HEX;
  const eyeAlpha = clamp(0.9 + 0.1 * effFlash, 0.9, 1);
  const eyeSize = Math.max(2.4, r * 0.22);
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 0.34 - eyeSize * 0.5,
      cy + r * 0.48 - eyeSize * 0.5,
      eyeSize,
      eyeSize,
      eyeColor,
      eyeAlpha,
      clipBounds,
      activeColor === eyeColor && activeAlpha === eyeAlpha,
    )
  ) {
    activeColor = eyeColor;
    activeAlpha = eyeAlpha;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx + r * 0.34 - eyeSize * 0.5,
      cy + r * 0.48 - eyeSize * 0.5,
      eyeSize,
      eyeSize,
      eyeColor,
      eyeAlpha,
      clipBounds,
      activeColor === eyeColor && activeAlpha === eyeAlpha,
    )
  ) {
    activeColor = eyeColor;
    activeAlpha = eyeAlpha;
  }

  // 4. Pulsing volatile dorsal powder-sac core centered at (cx, cy - r * 0.08):
  //    outer hex ring (12 tris) + bulbous outer hex sac (4 tris) + bright inner core diamond (2 tris) = 18 tris
  //    [AUD4-C3-02] Reuse active (amberAccentColor, outerAlpha) fillStyle from outer hex ring onto outer hex sac.
  const sacCy = cy - r * 0.08;
  const sacR = Math.max(4.0, r * 0.42) * vTone.pulseScale;
  if (
    drawRingFast(
      g,
      cx,
      sacCy,
      sacR + 1.4,
      HEX_UNIT_6,
      1.5,
      amberAccentColor,
      outerAlpha,
      clipBounds,
      activeColor === amberAccentColor && activeAlpha === outerAlpha,
    )
  ) {
    activeColor = amberAccentColor;
    activeAlpha = outerAlpha;
  }

  const hexR = sacR * 0.88;
  for (let i = 0; i < 6; i += 1) {
    POLY_SCRATCH[i * 2] = cx + HEX_UNIT_6[i * 2]! * hexR;
    POLY_SCRATCH[i * 2 + 1] = sacCy + HEX_UNIT_6[i * 2 + 1]! * hexR;
  }
  if (
    fillStyledConvexPolyFast(
      g,
      POLY_SCRATCH,
      6,
      amberAccentColor,
      outerAlpha,
      clipBounds,
      activeColor === amberAccentColor && activeAlpha === outerAlpha,
    )
  ) {
    activeColor = amberAccentColor;
    activeAlpha = outerAlpha;
  }

  const innerR = sacR * 0.5;
  if (
    fillStyledQuadFast(
      g,
      cx,
      sacCy - innerR,
      cx + innerR,
      sacCy,
      cx,
      sacCy + innerR,
      cx - innerR,
      sacCy,
      vTone.coreColor,
      coreAlpha,
      clipBounds,
      activeColor === vTone.coreColor && activeAlpha === coreAlpha,
    )
  ) {
    activeColor = vTone.coreColor;
    activeAlpha = coreAlpha;
  }

  // 5. [Commit 35U / 35Z-B] Near-detonation (y >= 600) outer high-contrast lower-prow warning arc:
  //    Pass-1 dark contour backing (0x0d1015 @ 0.84, w=3.8, aligned 11-pt [+5°, +9°..+171°, +175°]) +
  //    Pass-2 incandescent amber-gold arc (0xd99226 -> 0xfba83c @ pounceRingAlpha, w=1.6, [+9°, +171°],
  //    1.8 Hz gentle pulse frozen under reducedMotion, |ΔL| <= 0.04, >= 1.08px contour margin across r=10..24,
  //    clears front shield arc with 0.000px 2D SAT overlap when hasShield === true, 0 strokePath, 0 wasted fillStyle).
  if (nearDetonation) {
    const pounceArcR = pounceArcBaseR + 0.45 * pouncePulse01 * effFlash;
    if (
      drawOpenArcFast(
        g,
        cx,
        cy,
        pounceArcR,
        FLARE_SKITTER_POUNCE_BACK_ARC_11,
        3.8,
        FLARE_SKITTER_POUNCE_BACKING_HEX,
        FLARE_SKITTER_POUNCE_BACKING_ALPHA,
        clipBounds,
        activeColor === FLARE_SKITTER_POUNCE_BACKING_HEX &&
          activeAlpha === FLARE_SKITTER_POUNCE_BACKING_ALPHA,
      )
    ) {
      activeColor = FLARE_SKITTER_POUNCE_BACKING_HEX;
      activeAlpha = FLARE_SKITTER_POUNCE_BACKING_ALPHA;
    }
    if (
      drawOpenArcFast(
        g,
        cx,
        cy,
        pounceArcR,
        FLARE_SKITTER_POUNCE_FG_ARC_9,
        1.6,
        amberAccentColor,
        pounceRingAlpha,
        clipBounds,
        activeColor === amberAccentColor && activeAlpha === pounceRingAlpha,
      )
    ) {
      activeColor = amberAccentColor;
      activeAlpha = pounceRingAlpha;
    }
  }
}

export interface FlareSkitterApproachSnapshot {
  readonly kind?: string;
  readonly hp: number;
  readonly y: number;
  readonly vy?: number;
  readonly stunTicksLeft?: number;
  readonly isBoss?: boolean;
  readonly isWarden?: boolean;
  readonly archetype?: string;
}

/**
 * Pure read-only SSOT progress ratio for `#10 flare-skitter` (and `E3 flare-skitter-surge`)
 * mid-highway thermal fuse approach cue (`Commit 35BS` / `35CB`):
 * - Active strictly inside `y ∈ [360, 600)` (`[FLARE_SKITTER_APPROACH_MIN_Y, FLARE_SKITTER_POUNCE_MIN_Y)`),
 *   handing off cleanly to `Commit 35U` pounce visuals at `y >= 600` with zero overlap/duplication.
 * - Fails closed on non-`flare-skitter`, Boss/Warden, non-finite/`hp <= 0`, non-finite/`y < 360 || y >= 600`,
 *   non-finite/`vy <= 0` (when provided), non-finite/`stunTicksLeft > 0` (when provided), or
 *   non-finite/`y - prevY <= 1e-6` when previous fixed-tick `prevY` is supplied (closes `2b2af8c5 #3`
 *   knockback/stall false-positive thermal fuse lighting while staying backwards-compatible when omitted).
 * - Returns a smooth monotonic ratio in `[0.15, 1]` (non-zero visible onset at `y === 360`, ramping linearly toward `1` at `y -> 600`).
 */
export function computeFlareSkitterApproachRatio(
  asher: FlareSkitterApproachSnapshot,
  prevY?: number,
): number {
  if (
    asher.kind !== 'flare-skitter' ||
    asher.isBoss === true ||
    asher.isWarden === true ||
    asher.archetype === 'warden'
  ) {
    return 0;
  }
  const hp = asher.hp;
  const y = asher.y;
  if (
    !Number.isFinite(hp) ||
    hp <= 0 ||
    !Number.isFinite(y) ||
    y < FLARE_SKITTER_APPROACH_MIN_Y ||
    y >= FLARE_SKITTER_APPROACH_MAX_Y
  ) {
    return 0;
  }
  const stun = asher.stunTicksLeft;
  if (stun !== undefined && (!Number.isFinite(stun) || stun > 0)) {
    return 0;
  }
  const vy = asher.vy;
  if (vy !== undefined && (!Number.isFinite(vy) || vy <= 0)) {
    return 0;
  }
  if (
    prevY !== undefined &&
    (!Number.isFinite(prevY) || !(y - prevY > FLARE_SKITTER_APPROACH_MIN_ADVANCE_DY))
  ) {
    return 0;
  }
  const span = FLARE_SKITTER_APPROACH_MAX_Y - FLARE_SKITTER_APPROACH_MIN_Y;
  const linearT = clamp01((y - FLARE_SKITTER_APPROACH_MIN_Y) / span);
  return clamp01(
    FLARE_SKITTER_APPROACH_BASE_RATIO + (1 - FLARE_SKITTER_APPROACH_BASE_RATIO) * linearT,
  );
}

/**
 * Pure read-only zero-GC SSOT helper returning the conservative outer bottom vertical offset
 * (`bkTipY - cy`, evaluated at peak `pulseScale = 1.12` so `#36` ember orbits never jitter with pulse)
 * of `#10 flare-skitter`'s mid-highway forward thermal fuse approach chevron (`Commit 35BS-R2` / `35CB`).
 * Accounts for shielded front arc outer backing (`r * 1.08 + 7.3` when `hasShield = true`) so bottom `#36`
 * ember diamonds keep `>= 1.5px` exact 2D SAT clearance across `r = 9..16` and `emberCharges = 1..4`.
 * Fails closed to `0` on non-finite / `r <= 0` or explicitly provided non-finite / `approachRatio <= 0`.
 */
export function computeFlareSkitterApproachFuseOuterBottomOffset(
  r: number,
  approachRatio?: number,
  hasShield = false,
  hasHeavyFrontShield = false,
): number {
  if (!Number.isFinite(r) || r <= 0) {
    return 0;
  }
  let safeRatio = 1;
  if (approachRatio !== undefined) {
    if (!Number.isFinite(approachRatio) || approachRatio <= 0) {
      return 0;
    }
    safeRatio = clamp01(approachRatio);
  }
  const ratioScale = 0.72 + 0.28 * safeRatio;
  const fgHalfW =
    Math.max(3.6, Math.min(6.4, r * 0.44)) * ratioScale * FLARE_SKITTER_APPROACH_MAX_PULSE_SCALE;
  const fgLenY =
    Math.max(4.4, Math.min(7.6, r * 0.48)) * ratioScale * FLARE_SKITTER_APPROACH_MAX_PULSE_SCALE;
  const fgNotchDrop = fgLenY * 0.3;
  const stemH = fgLenY - fgNotchDrop;
  const lenOuter = Math.hypot(fgHalfW, fgLenY);
  const lenInner = Math.hypot(fgHalfW, fgNotchDrop);
  const pad = FLARE_SKITTER_APPROACH_BACKING_PAD_PX;
  const bkArmW = fgHalfW + (pad * (lenOuter + lenInner)) / stemH;
  const trailDropFromBk = (fgNotchDrop * bkArmW + pad * lenInner) / fgHalfW - fgNotchDrop;
  const prowObstacleMaxY = Math.max(
    r * 1.18,
    (r + 3.4) * 1.14,
    hasHeavyFrontShield ? r * 1.1 + 9.4 : hasShield ? r * 1.08 + 7.3 : 0,
  );
  const bkTrailOffsetY = prowObstacleMaxY + 1.35 + (1 - safeRatio) * 0.65;
  const fgTipOffsetY = bkTrailOffsetY + trailDropFromBk + fgLenY;
  return fgTipOffsetY + (pad * lenOuter) / fgHalfW;
}

/**
 * Pure zero-GC strict 2-Pass forward thermal fuse approach chevron (`Commit 35BS`) synchronized
 * across full-detail and `swarm_lod` for `#10 flare-skitter` & `E3 flare-skitter-surge` in `y ∈ [360, 600)`:
 * - Anchored strictly ahead of BOTH full-detail prow pincers (`cy + 1.18r`) and `swarm_lod` wedge
 *   backing prow (`cy + (r + 3.4) * 1.14`) with `>= 1.35px` vertical clearance (`>= 1.0px` exact 2D SAT gap
 *   against bulbous hull, eyes, pincers, HP bar, all 4 crown modes, `E3` surge shoulder sigil, and `35BO`/`35BR`
 *   bilateral slipstream wake across `r = 9..16`).
 * - Pass-1 exact analytical miter-offset obsidian backing (`0x181014 @ 0.92..0.96`, 2 tris, `1.15px` uniform
 *   perpendicular margin) strictly BEFORE Pass-2 warm amber foreground (`#D99226 -> #EAA62E` steady, warming
 *   toward `#FBA83C -> #FDE047` with `approachRatio` & `flashIntensity`, 2 tris = 4 tris total <= 6).
 * - Per-wing `triSurvivesClipBounds` foreground gating (`fgWingMask`, 0-alloc) ensures 0 unbacked `0x181014`
 *   clip-edge slivers across all 5 clip directions, 0 orphan/duplicate `fillStyle`, 0 WebGL `strokePath`,
 *   WCAG >= 5.9:1 (>= 3.05:1) across all 5 combat road surfaces, `rawL <= 0.55` at Flash-OFF, strict 8-tier
 *   monotonicity, `1.6 Hz < 2.0 Hz` pulse (`|ΔL| <= 0.04`) frozen at `0 Hz` under Flash-OFF / `reducedMotion`.
 */
export function drawFlareSkitterApproachFuseOverlay(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  approachRatio: number,
  flashEnabled: boolean,
  flashIntensity: number,
  timeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
  hasShield = false,
  hasHeavyFrontShield = false,
): void {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(approachRatio) ||
    approachRatio <= 0
  ) {
    return;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return;
  }

  const safeRatio = clamp01(approachRatio);
  const effFlash = resolveEffectiveFlash(flashEnabled, flashIntensity);
  const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(safeTimeMs * 0.001 * TWO_PI * FLARE_SKITTER_APPROACH_PULSE_HZ)
      : 0;

  const ratioScale = 0.72 + 0.28 * safeRatio;
  const pulseScale = 1 + (FLARE_SKITTER_APPROACH_MAX_PULSE_SCALE - 1) * pulse01 * effFlash;
  const fgHalfW = Math.max(3.6, Math.min(6.4, r * 0.44)) * ratioScale * pulseScale;
  const fgLenY = Math.max(4.4, Math.min(7.6, r * 0.48)) * ratioScale * pulseScale;
  const fgNotchDrop = fgLenY * 0.3;
  const stemH = fgLenY - fgNotchDrop;
  const lenOuter = Math.hypot(fgHalfW, fgLenY);
  const lenInner = Math.hypot(fgHalfW, fgNotchDrop);

  const pad = FLARE_SKITTER_APPROACH_BACKING_PAD_PX;
  const bkArmW = fgHalfW + (pad * (lenOuter + lenInner)) / stemH;
  const trailDropFromBk = (fgNotchDrop * bkArmW + pad * lenInner) / fgHalfW - fgNotchDrop;

  const prowObstacleMaxY =
    cy +
    Math.max(
      r * 1.18,
      (r + 3.4) * 1.14,
      hasHeavyFrontShield ? r * 1.1 + 9.4 : hasShield ? r * 1.08 + 7.3 : 0,
    );
  const bkTrailY = prowObstacleMaxY + 1.35 + (1 - safeRatio) * 0.65;
  const fgTrailY = bkTrailY + trailDropFromBk;
  const fgNotchY = fgTrailY + fgNotchDrop;
  const fgTipY = fgTrailY + fgLenY;

  // Per-wing exact Pass-2 foreground clip bitmask (0-alloc): emit Pass-1 backing for a wing
  // IFF that wing's Pass-2 foreground triangle survives `clipBounds` (0 unbacked 0x181014 slivers).
  let fgWingMask = 3;
  if (clipBounds !== undefined) {
    if (
      cx + fgHalfW <= clipBounds.minX ||
      cx - fgHalfW >= clipBounds.maxX ||
      fgTipY <= clipBounds.minY ||
      fgTrailY >= clipBounds.maxY
    ) {
      return;
    }
    fgWingMask = 0;
    if (triSurvivesClipBounds(cx, fgTipY, cx - fgHalfW, fgTrailY, cx, fgNotchY, clipBounds)) {
      fgWingMask |= 1;
    }
    if (triSurvivesClipBounds(cx, fgTipY, cx, fgNotchY, cx + fgHalfW, fgTrailY, clipBounds)) {
      fgWingMask |= 2;
    }
    if (fgWingMask === 0) {
      return;
    }
  }

  const bkTipY = fgTipY + (pad * lenOuter) / fgHalfW;
  const bkNotchY = fgNotchY - (pad * lenInner) / fgHalfW;

  const backAlpha = clamp(0.92 + 0.04 * effFlash, 0.92, 0.96);
  const steadyColor = lerpColorHex(
    FLARE_SKITTER_APPROACH_STEADY_LOW_HEX,
    FLARE_SKITTER_APPROACH_STEADY_HIGH_HEX,
    safeRatio,
  );
  const fgColor =
    effFlash > 0
      ? lerpColorHex(
          steadyColor,
          lerpColorHex(
            FLARE_SKITTER_APPROACH_FLASH_LOW_HEX,
            FLARE_SKITTER_APPROACH_FLASH_HIGH_HEX,
            safeRatio,
          ),
          effFlash,
        )
      : steadyColor;
  const fgAlpha = clamp(
    0.92 + 0.02 * safeRatio + (0.035 + 0.025 * pulse01) * effFlash,
    0.92,
    1,
  );

  // Pass 1: Deep obsidian miter-backed chevron contour (strictly before Pass 2, lazy batched fillStyle)
  let pass1Styled = false;
  if ((fgWingMask & 1) !== 0) {
    if (
      fillStyledTriFast(
        g,
        cx,
        bkTipY,
        cx - bkArmW,
        bkTrailY,
        cx,
        bkNotchY,
        FLARE_SKITTER_APPROACH_BACKING_HEX,
        backAlpha,
        clipBounds,
        pass1Styled,
      )
    ) {
      pass1Styled = true;
    }
  }
  if ((fgWingMask & 2) !== 0) {
    fillStyledTriFast(
      g,
      cx,
      bkTipY,
      cx,
      bkNotchY,
      cx + bkArmW,
      bkTrailY,
      FLARE_SKITTER_APPROACH_BACKING_HEX,
      backAlpha,
      clipBounds,
      pass1Styled,
    );
  }

  // Pass 2: Warm amber -> incandescent gold forward fuse chevron core (lazy batched fillStyle)
  let pass2Styled = false;
  if ((fgWingMask & 1) !== 0) {
    if (
      fillStyledTriFast(
        g,
        cx,
        fgTipY,
        cx - fgHalfW,
        fgTrailY,
        cx,
        fgNotchY,
        fgColor,
        fgAlpha,
        clipBounds,
        pass2Styled,
      )
    ) {
      pass2Styled = true;
    }
  }
  if ((fgWingMask & 2) !== 0) {
    fillStyledTriFast(
      g,
      cx,
      fgTipY,
      cx,
      fgNotchY,
      cx + fgHalfW,
      fgTrailY,
      fgColor,
      fgAlpha,
      clipBounds,
      pass2Styled,
    );
  }
}

function fillStyledDirectedSegmentFast(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  tx: number,
  ty: number,
  width: number,
  capPad: number,
  color: number,
  alpha: number,
  clipBounds: TurretClipBounds | undefined,
  alreadyStyled: boolean,
): boolean {
  const halfW = width * 0.5;
  const nx = -ty * halfW;
  const ny = tx * halfW;
  const ax = capPad > 0 ? x0 - tx * capPad : x0;
  const ay = capPad > 0 ? y0 - ty * capPad : y0;
  const bx = capPad > 0 ? x1 + tx * capPad : x1;
  const by = capPad > 0 ? y1 + ty * capPad : y1;
  return fillStyledQuadFast(
    g,
    ax + nx,
    ay + ny,
    bx + nx,
    by + ny,
    bx - nx,
    by - ny,
    ax - nx,
    ay - ny,
    color,
    alpha,
    clipBounds,
    alreadyStyled,
  );
}

function fillStyledProwStripFast(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  posTable: Float32Array,
  normTable: Float32Array,
  innerOffsetPx: number,
  outerOffsetPx: number,
  color: number,
  alpha: number,
  clipBounds: TurretClipBounds | undefined,
  alreadyStyled: boolean,
): boolean {
  const pts = posTable.length >> 1;
  if (
    pts < 2 ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(innerOffsetPx) ||
    !Number.isFinite(outerOffsetPx) ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  const x0 = cx + posTable[0]! * r;
  const y0 = cy + posTable[1]! * r;
  const nx0 = normTable[0]!;
  const ny0 = normTable[1]!;
  let prevInX = x0 + nx0 * innerOffsetPx;
  let prevInY = y0 + ny0 * innerOffsetPx;
  let prevOutX = x0 + nx0 * outerOffsetPx;
  let prevOutY = y0 + ny0 * outerOffsetPx;
  let styled = alreadyStyled;
  let drewAny = false;
  for (let i = 1; i < pts; i += 1) {
    const px = cx + posTable[i * 2]! * r;
    const py = cy + posTable[i * 2 + 1]! * r;
    const nx = normTable[i * 2]!;
    const ny = normTable[i * 2 + 1]!;
    const inX = px + nx * innerOffsetPx;
    const inY = py + ny * innerOffsetPx;
    const outX = px + nx * outerOffsetPx;
    const outY = py + ny * outerOffsetPx;
    if (
      fillStyledQuadFast(
        g,
        prevInX,
        prevInY,
        prevOutX,
        prevOutY,
        outX,
        outY,
        inX,
        inY,
        color,
        alpha,
        clipBounds,
        styled,
      )
    ) {
      styled = true;
      drewAny = true;
    }
    prevInX = inX;
    prevInY = inY;
    prevOutX = outX;
    prevOutY = outY;
  }
  return drewAny;
}

/**
 * Draws full-detail `#11 cinder-brood` twin-incubator heavy brood overlay:
 * 1. Recessed dark dorsal incubator cradle (`0x1b1222`, 4 tris) + dark dorsal spine ridge (`fillClippedRectFast`, 0 tris)
 * 1b. Broken-shield low-HP imminent-rupture telegraph (`!hasShield && hp/maxHp <= 0.45`): strict 2-Pass diagonal
 *     dorsal fissures inside `[cx ± 0.56r] × [cy - 0.58r, cy + 0.46r]` (`0x0d1015 @ 0.86` 4-tri dark backing strictly
 *     before `0xf59e0b -> 0xfef08a` 20-step quantized molten-gold 4-tri cracks) + pod core expansion (`0.60 -> 0.72`)
 * 2. 2 (or 3 when `podCount >= 3` for `tide-split-harvest` parity) amber-gold diamond brood pods
 *    (outer diamond + bright inner core diamond: 8 tris for 2 pods / 12 tris for 3 pods),
 *    pulsing gently (`1.6 Hz < 2.0 Hz`) while shielded and flaring brightly & swelling when shield breaks (`shield <= 0`)
 * 3. Shielded (`shield > 0`): protruding 4-segment front metallic-violet carapace shield plate
 *    (`0x1e1629` backing 8 tris + `0xd482ec -> 0xf5c2ff` high-contrast bevel 8 tris = 16 tris);
 *    vanishes completely when `shield <= 0`, replaced by twin glowing exposed prow fracture cracks (4 tris)
 * 4. Fierce Flash-modulated amber-gold twin eyes (`0xd99226 -> 0xfde047`, `fillClippedRectFast`, 0 tris)
 * Total: 28/32 tris (shielded, 2/3 pods) / 16/20 tris (broken, 2/3 pods) / 24/28 tris (imminent rupture, 2/3 pods) — all `<= 34` tris.
 * Zero WebGL strokePath, zero per-frame allocations, 100% WebGL & Canvas2D highway clipping parity,
 * WCAG >= 3.01:1 across ALL 4 dark road surfaces + 1x & 2x `#9 ash-warder` peak teal aura at matching flash levels,
 * time-invariant at Flash-OFF, strictly per-layer monotonic across `{0, 5, 25, 50, 75, 100}%`.
 */
export function drawCinderBroodDetailOverlay(
  g: AshlingVisualGraphicsLike,
  asher: AshlingVisualSnapshot,
  cx: number,
  cy: number,
  r: number,
  stride: number,
  podCount: number,
  flashVisible: boolean,
  flashIntensity: number,
  visualTimeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
    return;
  }
  if (clipBounds !== undefined) {
    if (hasInvalidClipBounds(clipBounds)) {
      return;
    }
    // Conservative entry AABB cull dominating every primitive in drawCinderBroodDetailOverlay for all r > 0:
    // max |dx| <= max(1.08r + 0.753*5.8, 0.54r + max(4.824, 0.335r)) <= 1.08r + 4.83,
    // max -dy <= max(0.72r, 0.332r + max(4.288, 0.2948r)) <= 0.72r + 4.29,
    // max +dy <= 1.04r + 1.017*5.8 <= 1.04r + 5.90.
    const maxReach = r * 1.35 + 7;
    if (
      cx + maxReach <= clipBounds.minX ||
      cx - maxReach >= clipBounds.maxX ||
      cy + maxReach <= clipBounds.minY ||
      cy - maxReach >= clipBounds.maxY
    ) {
      return;
    }
  }

  const safeStride = Number.isFinite(stride) ? stride : 0;
  const podSway = clamp(safeStride * 0.1, -r * 0.08, r * 0.08) * 0.4;
  const hasShield = Number.isFinite(asher.shield) && asher.shield > 0;
  const maxHpSafe =
    asher.maxHp !== undefined && Number.isFinite(asher.maxHp) && asher.maxHp > 0
      ? asher.maxHp
      : 0;
  const hpAlive =
    asher.hp !== undefined && Number.isFinite(asher.hp) && asher.hp > 0;
  const hpRatio = maxHpSafe > 0 && hpAlive ? clamp01(asher.hp! / maxHpSafe) : 1;
  const imminentRupture = !hasShield && maxHpSafe > 0 && hpAlive && hpRatio <= 0.45;
  const resolvedPodCount = Number.isFinite(podCount) && Math.trunc(podCount) >= 3 ? 3 : 2;
  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const qBroodFlash = quantizeAshWarderFlash(effFlash);
  const timeSec = Number.isFinite(visualTimeMs) ? visualTimeMs * 0.001 : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * CINDER_BROOD_PULSE_HZ)
      : 0;

  // Track the most recently emitted fillStyle dynamically so clipped-out sub-parts emit
  // 0 orphan fillStyle calls AND skipped intermediate steps never cause consecutive duplicate fillStyle calls.
  let lastFillColor = 0;
  let lastFillAlpha = -1;
  let lastFillKnown = false;

  // 1. Recessed dark dorsal incubator cradle (6-vert convex CW poly => 4 tris) + dark spine ridge (0 tris)
  POLY_SCRATCH[0] = cx - r * 0.52;
  POLY_SCRATCH[1] = cy - r * 0.68;
  POLY_SCRATCH[2] = cx + r * 0.52;
  POLY_SCRATCH[3] = cy - r * 0.68;
  POLY_SCRATCH[4] = cx + r * 0.88;
  POLY_SCRATCH[5] = cy - r * 0.06;
  POLY_SCRATCH[6] = cx + r * 0.54;
  POLY_SCRATCH[7] = cy + r * 0.52;
  POLY_SCRATCH[8] = cx - r * 0.54;
  POLY_SCRATCH[9] = cy + r * 0.52;
  POLY_SCRATCH[10] = cx - r * 0.88;
  POLY_SCRATCH[11] = cy - r * 0.06;
  if (fillStyledConvexPolyFast(g, POLY_SCRATCH, 6, CINDER_BROOD_SPINE_HEX, 0.96, clipBounds, false)) {
    lastFillColor = CINDER_BROOD_SPINE_HEX;
    lastFillAlpha = 0.96;
    lastFillKnown = true;
  }

  const ridgeW = Math.max(2.6, r * 0.2);
  const ridgeAlreadyStyled =
    lastFillKnown && lastFillColor === CINDER_BROOD_SPINE_HEX && lastFillAlpha === 1;
  if (
    fillStyledClippedRectFast(
      g,
      cx - ridgeW * 0.5,
      cy - r * 0.72,
      ridgeW,
      r * 1.18,
      CINDER_BROOD_SPINE_HEX,
      1,
      clipBounds,
      ridgeAlreadyStyled,
    )
  ) {
    lastFillColor = CINDER_BROOD_SPINE_HEX;
    lastFillAlpha = 1;
    lastFillKnown = true;
  }

  // 1b. Broken-shield low-HP imminent-rupture dorsal fissure telegraph (<= 45% HP):
  //     Strict 2-Pass: Pass-1 0x0d1015@0.86 dark backing (4 tris) strictly precedes Pass-2 20-step quantized
  //     molten-gold fissures (0xf59e0b -> 0xfef08a, 4 tris) connecting left/right pods to the central dorsal cleft,
  //     strictly bounded within [cx ± 0.56r] × [cy - 0.58r, cy + 0.46r] (0 SAT overlap with bars/crowns/sigils).
  if (imminentRupture) {
    const rupOuterOffX = r * 0.4;
    const rupOuterY = cy - r * 0.24;
    const rupCenterY = cy + r * 0.22;
    const rupTx = 0.6561787266586369; // 0.40 / hypot(0.40, 0.46)
    const rupTy = 0.7546055356574325; // 0.46 / hypot(0.40, 0.46)
    const rupFgW = Math.max(1.4, r * 0.115);
    const rupBackW = Math.max(rupFgW + 1.4, r * 0.255);
    const rupCapPad = Math.max(0.6, r * 0.075);

    let ruptureBackStyled = lastFillKnown && lastFillColor === 0x0d1015 && lastFillAlpha === 0.86;
    if (
      fillStyledDirectedSegmentFast(
        g,
        cx - rupOuterOffX,
        rupOuterY,
        cx,
        rupCenterY,
        rupTx,
        rupTy,
        rupBackW,
        rupCapPad,
        0x0d1015,
        0.86,
        clipBounds,
        ruptureBackStyled,
      )
    ) {
      ruptureBackStyled = true;
      lastFillColor = 0x0d1015;
      lastFillAlpha = 0.86;
      lastFillKnown = true;
    }
    if (
      fillStyledDirectedSegmentFast(
        g,
        cx + rupOuterOffX,
        rupOuterY,
        cx,
        rupCenterY,
        -rupTx,
        rupTy,
        rupBackW,
        rupCapPad,
        0x0d1015,
        0.86,
        clipBounds,
        ruptureBackStyled,
      )
    ) {
      ruptureBackStyled = true;
      lastFillColor = 0x0d1015;
      lastFillAlpha = 0.86;
      lastFillKnown = true;
    }

    const ruptureFgColor =
      qBroodFlash > 0 ? lerpColorHex(0xf59e0b, 0xfef08a, qBroodFlash) : 0xf59e0b;
    const ruptureFgAlpha = clamp(0.92 + (0.05 + 0.03 * pulse01) * qBroodFlash, 0.92, 1);
    let ruptureFgStyled =
      lastFillKnown && lastFillColor === ruptureFgColor && lastFillAlpha === ruptureFgAlpha;
    if (
      fillStyledDirectedSegmentFast(
        g,
        cx - rupOuterOffX,
        rupOuterY,
        cx,
        rupCenterY,
        rupTx,
        rupTy,
        rupFgW,
        0,
        ruptureFgColor,
        ruptureFgAlpha,
        clipBounds,
        ruptureFgStyled,
      )
    ) {
      ruptureFgStyled = true;
      lastFillColor = ruptureFgColor;
      lastFillAlpha = ruptureFgAlpha;
      lastFillKnown = true;
    }
    if (
      fillStyledDirectedSegmentFast(
        g,
        cx + rupOuterOffX,
        rupOuterY,
        cx,
        rupCenterY,
        -rupTx,
        rupTy,
        rupFgW,
        0,
        ruptureFgColor,
        ruptureFgAlpha,
        clipBounds,
        ruptureFgStyled,
      )
    ) {
      ruptureFgStyled = true;
      lastFillColor = ruptureFgColor;
      lastFillAlpha = ruptureFgAlpha;
      lastFillKnown = true;
    }
  }

  // 2. 2 (or 3 for tide-split-harvest) amber-gold diamond brood pods
  //    Synchronized 20-step macro-quantized ramp preserves exact 0/5/25/50/75/100% endpoints
  //    while eliminating 1-LSB raw/8-bit inversions (e.g., 0xd99226 -> 0xfbbf24 dB = -2 at 75%->76%).
  const podOuterColor = hasShield
    ? qBroodFlash > 0
      ? lerpColorHex(CINDER_BROOD_POD_STEADY_HEX, CINDER_BROOD_POD_SHIELDED_FLASH_HEX, qBroodFlash)
      : CINDER_BROOD_POD_STEADY_HEX
    : qBroodFlash > 0
      ? lerpColorHex(CINDER_BROOD_POD_BROKEN_STEADY_HEX, CINDER_BROOD_POD_BROKEN_FLASH_HEX, qBroodFlash)
      : CINDER_BROOD_POD_BROKEN_STEADY_HEX;
  const podOuterAlpha = hasShield
    ? clamp(0.88 + (0.06 + 0.04 * pulse01) * qBroodFlash, 0.88, 0.98)
    : clamp(0.9 + (0.06 + 0.03 * pulse01) * qBroodFlash, 0.9, 0.99);
  const podCoreColor =
    qBroodFlash > 0
      ? lerpColorHex(CINDER_BROOD_POD_CORE_STEADY_HEX, CINDER_BROOD_POD_CORE_FLASH_HEX, qBroodFlash)
      : CINDER_BROOD_POD_CORE_STEADY_HEX;
  const podCoreAlpha = hasShield
    ? clamp(0.9 + (0.05 + 0.03 * pulse01) * qBroodFlash, 0.9, 0.98)
    : clamp(0.92 + (0.05 + 0.03 * pulse01) * qBroodFlash, 0.92, 1);
  const podScale = hasShield
    ? 1 + (0.03 + 0.06 * pulse01) * effFlash
    : 1.14 + (0.06 + 0.14 * pulse01) * effFlash;

  const basePodR = resolvedPodCount === 3 ? Math.max(3.2, r * 0.22) : Math.max(3.6, r * 0.25);
  const podR = basePodR * podScale;
  const coreR = podR * (hasShield ? 0.52 : imminentRupture ? 0.72 : 0.6);

  const leftPodX = cx - r * 0.54;
  const rightPodX = cx + r * 0.54;
  const twinPodBaseY = resolvedPodCount === 3 ? cy - r * 0.3 : cy - r * 0.14;
  const leftPodY = twinPodBaseY - podSway;
  const rightPodY = twinPodBaseY + podSway;
  const centerPodY = cy + r * 0.04;

  // Batched outer amber-gold pod diamonds (4 tris for 2 pods / 6 tris for 3 pods)
  let podOuterStyled =
    lastFillKnown && lastFillColor === podOuterColor && lastFillAlpha === podOuterAlpha;
  if (
    fillStyledQuadFast(
      g,
      leftPodX,
      leftPodY - podR,
      leftPodX + podR,
      leftPodY,
      leftPodX,
      leftPodY + podR,
      leftPodX - podR,
      leftPodY,
      podOuterColor,
      podOuterAlpha,
      clipBounds,
      podOuterStyled,
    )
  ) {
    podOuterStyled = true;
    lastFillColor = podOuterColor;
    lastFillAlpha = podOuterAlpha;
    lastFillKnown = true;
  }
  if (
    fillStyledQuadFast(
      g,
      rightPodX,
      rightPodY - podR,
      rightPodX + podR,
      rightPodY,
      rightPodX,
      rightPodY + podR,
      rightPodX - podR,
      rightPodY,
      podOuterColor,
      podOuterAlpha,
      clipBounds,
      podOuterStyled,
    )
  ) {
    podOuterStyled = true;
    lastFillColor = podOuterColor;
    lastFillAlpha = podOuterAlpha;
    lastFillKnown = true;
  }
  if (resolvedPodCount === 3) {
    if (
      fillStyledQuadFast(
        g,
        cx,
        centerPodY - podR,
        cx + podR,
        centerPodY,
        cx,
        centerPodY + podR,
        cx - podR,
        centerPodY,
        podOuterColor,
        podOuterAlpha,
        clipBounds,
        podOuterStyled,
      )
    ) {
      podOuterStyled = true;
      lastFillColor = podOuterColor;
      lastFillAlpha = podOuterAlpha;
      lastFillKnown = true;
    }
  }

  // Batched bright inner core diamonds (4 tris for 2 pods / 6 tris for 3 pods)
  let podCoreStyled =
    lastFillKnown && lastFillColor === podCoreColor && lastFillAlpha === podCoreAlpha;
  if (
    fillStyledQuadFast(
      g,
      leftPodX,
      leftPodY - coreR,
      leftPodX + coreR,
      leftPodY,
      leftPodX,
      leftPodY + coreR,
      leftPodX - coreR,
      leftPodY,
      podCoreColor,
      podCoreAlpha,
      clipBounds,
      podCoreStyled,
    )
  ) {
    podCoreStyled = true;
    lastFillColor = podCoreColor;
    lastFillAlpha = podCoreAlpha;
    lastFillKnown = true;
  }
  if (
    fillStyledQuadFast(
      g,
      rightPodX,
      rightPodY - coreR,
      rightPodX + coreR,
      rightPodY,
      rightPodX,
      rightPodY + coreR,
      rightPodX - coreR,
      rightPodY,
      podCoreColor,
      podCoreAlpha,
      clipBounds,
      podCoreStyled,
    )
  ) {
    podCoreStyled = true;
    lastFillColor = podCoreColor;
    lastFillAlpha = podCoreAlpha;
    lastFillKnown = true;
  }
  if (resolvedPodCount === 3) {
    if (
      fillStyledQuadFast(
        g,
        cx,
        centerPodY - coreR,
        cx + coreR,
        centerPodY,
        cx,
        centerPodY + coreR,
        cx - coreR,
        centerPodY,
        podCoreColor,
        podCoreAlpha,
        clipBounds,
        podCoreStyled,
      )
    ) {
      podCoreStyled = true;
      lastFillColor = podCoreColor;
      lastFillAlpha = podCoreAlpha;
      lastFillKnown = true;
    }
  }

  // 3. Shielded: protruding 4-segment front metallic-violet carapace shield plate (16 tris);
  //    Broken (shield <= 0): vanishes completely, replaced by exposed front prow fissure cracks (4 tris)
  if (hasShield) {
    const shieldRimColor =
      qBroodFlash > 0
        ? lerpColorHex(CINDER_BROOD_SHIELD_STEADY_HEX, CINDER_BROOD_SHIELD_FLASH_HEX, qBroodFlash)
        : CINDER_BROOD_SHIELD_STEADY_HEX;
    const shieldRimAlpha = clamp(0.9 + 0.08 * qBroodFlash, 0.9, 0.98);
    const shieldBackStyled =
      lastFillKnown && lastFillColor === CINDER_BROOD_SHIELD_BACK_HEX && lastFillAlpha === 0.96;
    if (
      fillStyledProwStripFast(
        g,
        cx,
        cy,
        r,
        CINDER_BROOD_PROW_POS_5,
        CINDER_BROOD_PROW_NORM_5,
        -3.2,
        5.8,
        CINDER_BROOD_SHIELD_BACK_HEX,
        0.96,
        clipBounds,
        shieldBackStyled,
      )
    ) {
      lastFillColor = CINDER_BROOD_SHIELD_BACK_HEX;
      lastFillAlpha = 0.96;
      lastFillKnown = true;
    }
    const shieldRimStyled =
      lastFillKnown && lastFillColor === shieldRimColor && lastFillAlpha === shieldRimAlpha;
    if (
      fillStyledProwStripFast(
        g,
        cx,
        cy,
        r,
        CINDER_BROOD_PROW_POS_5,
        CINDER_BROOD_PROW_NORM_5,
        1.8,
        4.2,
        shieldRimColor,
        shieldRimAlpha,
        clipBounds,
        shieldRimStyled,
      )
    ) {
      lastFillColor = shieldRimColor;
      lastFillAlpha = shieldRimAlpha;
      lastFillKnown = true;
    }
  } else {
    // [AUD4-C3-02 / 35BC] Batch both prow fracture cracks lazily onto a single fillStyle (0 orphan, 0 strokePath).
    const crackAlpha = clamp(0.9 + 0.08 * qBroodFlash, 0.9, 0.98);
    let crackStyled =
      lastFillKnown && lastFillColor === podOuterColor && lastFillAlpha === crackAlpha;
    if (
      fillStyledThickSegmentFast(
        g,
        cx - r * 0.78,
        cy + r * 0.38,
        cx - r * 0.22,
        cy + r * 0.8,
        1.9,
        podOuterColor,
        crackAlpha,
        clipBounds,
        crackStyled,
      )
    ) {
      crackStyled = true;
      lastFillColor = podOuterColor;
      lastFillAlpha = crackAlpha;
      lastFillKnown = true;
    }
    if (
      fillStyledThickSegmentFast(
        g,
        cx + r * 0.78,
        cy + r * 0.38,
        cx + r * 0.22,
        cy + r * 0.8,
        1.9,
        podOuterColor,
        crackAlpha,
        clipBounds,
        crackStyled,
      )
    ) {
      crackStyled = true;
      lastFillColor = podOuterColor;
      lastFillAlpha = crackAlpha;
      lastFillKnown = true;
    }
  }

  // 4. Fierce amber-gold twin eyes (clipped rects, 0 tris)
  const eyeColor =
    qBroodFlash > 0
      ? lerpColorHex(CINDER_BROOD_EYE_STEADY_HEX, CINDER_BROOD_EYE_FLASH_HEX, qBroodFlash)
      : CINDER_BROOD_EYE_STEADY_HEX;
  const eyeAlpha = clamp(0.9 + 0.1 * qBroodFlash, 0.9, 1);
  const eyeW = Math.max(3.2, r * 0.22);
  const eyeH = Math.max(2.6, r * 0.17);
  let eyeStyled = lastFillKnown && lastFillColor === eyeColor && lastFillAlpha === eyeAlpha;
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 0.34 - eyeW * 0.5,
      cy + r * 0.46 - eyeH * 0.5,
      eyeW,
      eyeH,
      eyeColor,
      eyeAlpha,
      clipBounds,
      eyeStyled,
    )
  ) {
    eyeStyled = true;
  }
  fillStyledClippedRectFast(
    g,
    cx + r * 0.34 - eyeW * 0.5,
    cy + r * 0.46 - eyeH * 0.5,
    eyeW,
    eyeH,
    eyeColor,
    eyeAlpha,
    clipBounds,
    eyeStyled,
  );
}

export interface CinderBroodPreSplitSnapshot {
  readonly kind?: string;
  readonly eliteAffix?: AshlingEliteAffixId | string;
  readonly hp?: number;
  readonly maxHp?: number;
  readonly isBoss?: boolean;
  readonly isWarden?: boolean;
  readonly archetype?: string;
}

/**
 * Pure read-only SSOT predicate for base `#11 cinder-brood` pre-split sac rupture cue (`Commit 35BY`):
 * - Active strictly on alive non-Boss / non-Warden `#11 cinder-brood` units WITHOUT `eliteAffix === 'fission'`
 *   once HP drops to `0 < hp / maxHp <= 0.35` (`CINDER_BROOD_PRESPLIT_HP_RATIO + 1e-9`).
 * - Strictly mutually exclusive with `E1 fission`'s purple/cream wing-fissure telegraph (`Commit 35BJ`)
 *   so players never confuse regular 2-dart brood splits with E1 fission splits.
 * - Fails closed on any non-finite, missing, zero/negative `hp` or `maxHp`, other species, `fission` affix,
 *   or Boss/Warden snapshot.
 */
export function isCinderBroodPreSplitActive(
  asher: CinderBroodPreSplitSnapshot,
): boolean {
  if (
    asher.kind !== 'cinder-brood' ||
    asher.eliteAffix === 'fission' ||
    asher.isBoss === true ||
    asher.isWarden === true ||
    asher.archetype === 'warden'
  ) {
    return false;
  }
  const hp = asher.hp;
  const maxHp = asher.maxHp;
  if (
    hp === undefined ||
    maxHp === undefined ||
    !Number.isFinite(hp) ||
    !Number.isFinite(maxHp) ||
    maxHp <= 0 ||
    hp <= 0
  ) {
    return false;
  }
  return hp / maxHp <= CINDER_BROOD_PRESPLIT_HP_RATIO + 1e-9;
}

/**
 * Pure zero-GC strict 2-Pass twin sac-rupture flare cusp warning (`Commit 35BY` / `Commit 35CA-R2`) shared across
 * full-detail and `swarm_lod` for non-fission `#11 cinder-brood` at `hp / maxHp <= 0.35`:
 * - Twin symmetric compact outward-downward angled shell-hugging rupture cusps anchored tightly outside the
 *   lower-outer carapace bevel (`bk->hullBack = 2.44..2.89px <= 3.0px` & `outerBkX = 33.33px = 2.08r <= 2.18r`
 *   at `r=16`), strictly clear of 2-pod/3-pod dorsal brood sacs, `imminentRupture` molten V-fissures,
 *   front prow shield, and hit-flash contour (`<= 4 tris`: 2 Pass-1 `0x181014` analytical miter-offset
 *   obsidian backing tris strictly BEFORE 2 Pass-2 warm molten-amber `#E58A35 -> #FDBA74` foreground tris).
 * - Exact per-side `triSurvivesClipBounds` foreground bitmask (`fgSideMask`, 0-alloc) eliminates unbacked
 *   `0x181014` clip-edge slivers across all 5 clip directions + diagonal corners, 0 orphan/duplicate `fillStyle`,
 *   0 WebGL `strokePath`, WCAG >= 5.82:1 (>= 5.5:1) across all 5 combat road surfaces, `rawL <= 0.55` at Flash-OFF,
 *   strict 8-tier monotonicity, `1.7 Hz < 2.0 Hz` pulse (`|ΔL| <= 0.04`) frozen at `0 Hz` under Flash-OFF / `reducedMotion`.
 * - Maintains `>= 1.24px` exact 2D SAT clearance across `r = 14..22 × sway = ±0.08r × pulse = 1.08` against
 *   non-flash hit contour (`>= 2.39px` vs hull backing), `>= 12.5px` vs 2-pod/3-pod dorsal pods,
 *   `>= 17.3px` vs `imminentRupture` molten V-fissures, `>= 2.05px` vs `#11` prow shield (`>= 1.51px` non-flash prow),
 *   `>= 1.64px` vs `#36` ember charges (`EMBER_SPREAD_1..4 ±0.90 rad`), `>= 7.43px` vs flipped/overhead bars,
 *   `>= 2.28px` vs `#28`, `>= 2.89px` vs `#42` diamond (`>= 1.37px` AABB), and `>= 8.0px` vs crowns & elite sigils.
 */
export function drawCinderBroodPreSplitOverlay(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
    return;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return;
  }

  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(safeTimeMs * 0.001 * TWO_PI * CINDER_BROOD_PRESPLIT_PULSE_HZ)
      : 0;
  const pulseScale = 1 + (CINDER_BROOD_PRESPLIT_MAX_PULSE_SCALE - 1) * pulse01 * effFlash;
  const s = r * pulseScale;

  // [Commit 35CA-R2] Tight shell-hugging lower-outer angled cusp (bk->hullBack = 2.44..2.89px <= 3.0px &
  // outerBkX = 33.33px = 2.08r <= 2.18r at r=16): clears non-flash contour (>= 1.24px), prow shield (>= 2.05px),
  // #36 EMBER_SPREAD_1..4 (>= 1.64px), #42 diamond (>= 2.89px / AABB >= 1.37px), #28 (>= 2.28px),
  // flipped bars (>= 7.43px), 2/3 dorsal pods (>= 12.5px) & imminentRupture molten V-fissures (>= 17.3px).
  const anchorOffX = r * 1.32 + 6.0;
  const anchorY = cy + r * 0.28 + 5.6;
  const fgTipOffX = anchorOffX + s * 0.2;
  const fgTopOffX = anchorOffX - s * 0.07;
  const fgBotOffX = anchorOffX - s * 0.14;
  const fgTipY = anchorY + s * 0.08;
  const fgTopY = anchorY - s * 0.13;
  const fgBotY = anchorY + s * 0.14;

  const fgLeftTipX = cx - fgTipOffX;
  const fgRightTipX = cx + fgTipOffX;
  const fgLeftTopX = cx - fgTopOffX;
  const fgRightTopX = cx + fgTopOffX;
  const fgLeftBotX = cx - fgBotOffX;
  const fgRightBotX = cx + fgBotOffX;

  // Per-side exact Pass-2 foreground clip bitmask (0-alloc): emit Pass-1 backing for a side
  // IFF that side's Pass-2 foreground triangle survives `clipBounds` (0 unbacked 0x181014 slivers).
  let fgSideMask = 3;
  if (clipBounds !== undefined) {
    if (
      fgRightTipX <= clipBounds.minX ||
      fgLeftTipX >= clipBounds.maxX ||
      fgBotY <= clipBounds.minY ||
      fgTopY >= clipBounds.maxY
    ) {
      return;
    }
    fgSideMask = 0;
    if (
      triSurvivesClipBounds(
        fgLeftTipX,
        fgTipY,
        fgLeftTopX,
        fgTopY,
        fgLeftBotX,
        fgBotY,
        clipBounds,
      )
    ) {
      fgSideMask |= 1;
    }
    if (
      triSurvivesClipBounds(
        fgRightTipX,
        fgTipY,
        fgRightBotX,
        fgBotY,
        fgRightTopX,
        fgTopY,
        clipBounds,
      )
    ) {
      fgSideMask |= 2;
    }
    if (fgSideMask === 0) {
      return;
    }
  }

  const pad = CINDER_BROOD_PRESPLIT_BACKING_PAD_PX;
  const m0x = CINDER_BROOD_PRESPLIT_MITER[0]! * pad;
  const m0y = CINDER_BROOD_PRESPLIT_MITER[1]! * pad;
  const m1x = CINDER_BROOD_PRESPLIT_MITER[2]! * pad;
  const m1y = CINDER_BROOD_PRESPLIT_MITER[3]! * pad;
  const m2x = CINDER_BROOD_PRESPLIT_MITER[4]! * pad;
  const m2y = CINDER_BROOD_PRESPLIT_MITER[5]! * pad;

  const backAlpha = clamp(0.92 + 0.04 * effFlash, 0.92, 0.96);
  const fgColor =
    effFlash > 0
      ? lerpColorHex(
          CINDER_BROOD_PRESPLIT_STEADY_HEX,
          CINDER_BROOD_PRESPLIT_FLASH_HEX,
          effFlash,
        )
      : CINDER_BROOD_PRESPLIT_STEADY_HEX;
  const fgAlpha = clamp(0.93 + (0.05 + 0.02 * pulse01) * effFlash, 0.93, 1);

  // Pass 1: Deep obsidian analytical miter-backed contour (strictly before Pass 2, lazy batched fillStyle)
  let pass1Styled = false;
  if ((fgSideMask & 1) !== 0) {
    if (
      fillStyledTriFast(
        g,
        fgLeftTipX - m0x,
        fgTipY + m0y,
        fgLeftTopX - m1x,
        fgTopY + m1y,
        fgLeftBotX - m2x,
        fgBotY + m2y,
        CINDER_BROOD_PRESPLIT_BACKING_HEX,
        backAlpha,
        clipBounds,
        pass1Styled,
      )
    ) {
      pass1Styled = true;
    }
  }
  if ((fgSideMask & 2) !== 0) {
    fillStyledTriFast(
      g,
      fgRightTipX + m0x,
      fgTipY + m0y,
      fgRightBotX + m2x,
      fgBotY + m2y,
      fgRightTopX + m1x,
      fgTopY + m1y,
      CINDER_BROOD_PRESPLIT_BACKING_HEX,
      backAlpha,
      clipBounds,
      pass1Styled,
    );
  }

  // Pass 2: Warm molten-amber -> incandescent gold twin sac rupture cusps (lazy batched fillStyle)
  let pass2Styled = false;
  if ((fgSideMask & 1) !== 0) {
    if (
      fillStyledTriFast(
        g,
        fgLeftTipX,
        fgTipY,
        fgLeftTopX,
        fgTopY,
        fgLeftBotX,
        fgBotY,
        fgColor,
        fgAlpha,
        clipBounds,
        pass2Styled,
      )
    ) {
      pass2Styled = true;
    }
  }
  if ((fgSideMask & 2) !== 0) {
    fillStyledTriFast(
      g,
      fgRightTipX,
      fgTipY,
      fgRightBotX,
      fgBotY,
      fgRightTopX,
      fgTopY,
      fgColor,
      fgAlpha,
      clipBounds,
      pass2Styled,
    );
  }
}

/**
 * Draws a zero-GC clipped white hit-flash overlay (0xfffdf7) across `#11 cinder-brood`'s
 * protruding 4-segment front metallic-violet carapace shield plate (`CINDER_BROOD_PROW_POS_5`)
 * so shield impacts illuminate the protruding prow in unison with the twin-incubator hull.
 */
export function drawCinderBroodShieldHitFlash(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  alreadyStyled = false,
): boolean {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0.01
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  return drawBarricadeStripFast(
    g,
    cx,
    cy,
    r,
    CINDER_BROOD_PROW_POS_5,
    CINDER_BROOD_PROW_NORM_5,
    -3.2,
    4.2,
    0xfffdf7,
    clamp01(alpha),
    clipBounds,
    alreadyStyled,
  );
}

/**
 * Draws a zero-GC clipped dark-backed (0x0d1015) + steady warm amber-ivory (0xd9b36c,
 * WCAG >= 3.01:1 vs #25282f) non-flashing hit contour along `#11 cinder-brood`'s protruding
 * 4-segment front carapace shield plate when Flash-OFF non-flash cues are active.
 */
export function drawCinderBroodShieldNonFlashCue(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  passMode: AshlingFxPoolPassMode = 'both',
  alreadyStyled = false,
): boolean {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0.01
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  const safeAlpha = clamp01(alpha);
  let drewAny = false;
  if (passMode !== 'core') {
    if (
      drawBarricadeStripFast(
        g,
        cx,
        cy,
        r,
        CINDER_BROOD_PROW_POS_5,
        CINDER_BROOD_PROW_NORM_5,
        2.2,
        6.4,
        0x0d1015,
        safeAlpha * 0.72,
        clipBounds,
        alreadyStyled,
      )
    ) {
      drewAny = true;
    }
  }
  if (passMode !== 'backing') {
    if (
      drawBarricadeStripFast(
        g,
        cx,
        cy,
        r,
        CINDER_BROOD_PROW_POS_5,
        CINDER_BROOD_PROW_NORM_5,
        3.2,
        5.4,
        SLAG_AEGIS_NON_FLASH_CUE_HEX,
        safeAlpha,
        clipBounds,
        passMode === 'core' ? alreadyStyled : false,
      )
    ) {
      drewAny = true;
    }
  }
  return drewAny;
}

/**
 * Pure read-only enraged visual state predicate for `#12 kiln-ram`, shared across
 * `drawKilnRamDetailOverlay`, `AshtideScene`, `CanvasRenderer`, and `simAdapter`.
 * Explicit `enraged: true` returns `true` (preserving bare/explicit snapshots);
 * explicit `enraged: false` stays calm; when `enraged` is omitted (`undefined`),
 * falls back to alive half-HP (`0 < hp <= maxHp * 0.5`) so dead (`hp <= 0`) or
 * non-finite snapshots fail closed to `false`. Non-`kiln-ram` snapshots return `false`.
 */
export function isKilnRamVisualEnraged(
  asher: Pick<AshlingVisualSnapshot, 'kind' | 'enraged' | 'hp' | 'maxHp'>,
): boolean {
  if (asher.kind !== 'kiln-ram') {
    return false;
  }
  return (
    asher.enraged === true ||
    (asher.enraged === undefined &&
      asher.hp !== undefined &&
      asher.maxHp !== undefined &&
      Number.isFinite(asher.hp) &&
      Number.isFinite(asher.maxHp) &&
      asher.maxHp > 0 &&
      asher.hp > 0 &&
      asher.hp <= asher.maxHp * 0.5)
  );
}

/**
 * Pure read-only pre-boil / approaching-enrage anticipation ratio `[0, 1]` for `#12 kiln-ram`
 * as its HP falls across `(50%, 65%]` right before crossing the `50%` HP `2.2x` Berserk threshold.
 * Returns `0` when already enraged, calm (`hp / maxHp > 0.65`), at/below `50%`, dead,
 * non-`kiln-ram`, non-finite, or missing `hp`/`maxHp` (preserving 100% backward-compatible
 * bit-identical rendering for bare visual snapshots).
 */
export function computeKilnRamPreEnrageRatio(asher: AshlingVisualSnapshot): number {
  if (asher.kind !== 'kiln-ram' || asher.enraged === true) {
    return 0;
  }
  const hp = asher.hp;
  const maxHp = asher.maxHp;
  if (
    hp === undefined ||
    maxHp === undefined ||
    !Number.isFinite(hp) ||
    !Number.isFinite(maxHp) ||
    maxHp <= 0 ||
    hp <= 0
  ) {
    return 0;
  }
  const ratio = hp / maxHp;
  if (ratio <= KILN_RAM_PRE_ENRAGE_LOWER_RATIO || ratio > KILN_RAM_PRE_ENRAGE_UPPER_RATIO) {
    return 0;
  }
  return clamp01(
    (KILN_RAM_PRE_ENRAGE_UPPER_RATIO - ratio) /
      (KILN_RAM_PRE_ENRAGE_UPPER_RATIO - KILN_RAM_PRE_ENRAGE_LOWER_RATIO),
  );
}

/**
 * Draws full-detail `#12 kiln-ram` cast-iron blast-furnace battering-ram overlay:
 * 1. Armored dark cast-iron prow battering plate (`0x181312`, 6 tris) + high-contrast prow bevel highlight edge
 *    (calm/pre-boil forged steel `0x94a3b8 -> 0xcbd5e1`, enraged incandescent orange-gold `0xe5a432 -> 0xfde68a`, 6 tris)
 * 2. Twin dark cast-iron anvil shoulder cheek gussets (`0x181312`, 4 tris) + recessed dorsal furnace chamber (`fillClippedRectFast`, 0 tris)
 * 3. 3 horizontal furnace slag grate bars across the torso:
 *    - Calm (`!enraged`, `hp/maxHp > 0.65`): 3 smoldering amber bars (`0xd99226 -> 0xfba83c`, 6 tris)
 *    - Pre-boil (`!enraged`, `hp/maxHp ∈ (0.50, 0.65]`): 3 calm amber bars + 1 widening molten inner core bar on `gY1`
 *      (`0xead87a -> 0xfde68a`, +2 tris via `fillStyledQuadFast`, pulsing at `1.5 Hz < 2.0 Hz` when Flash-ON, steady at Flash-OFF)
 *    - Enraged (`enraged === true`): 3 swollen incandescent orange-gold outer bars (`0xe5a432 -> 0xfba83c`, 6 tris) +
 *      3 white-hot inner furnace core bars (`0xead87a -> 0xfde68a`, 6 tris), pulsing at `1.8 Hz < 2.0 Hz` when Flash-ON
 *      and strictly steady when Flash-OFF
 * 4. Twin rear furnace vent slits strictly terminating at `y >= cy - 0.82 * r` (0-tri housings + 4-tri glowing slits,
 *    leaving the `y < cy - 1.05 * r` enraged wake-chevron zone 100% isolated)
 * 5. Forward furnace ocular visors (`fillClippedRectFast`, 0 tris; calm `0xd99226 -> 0xfb923c`, enraged `0xe5a432 -> 0xfde047`)
 * Total: 26 tris calm / 28 tris pre-boil / 32 tris enraged (`<= 34` tris), zero WebGL strokePath, zero per-frame allocations,
 * 100% WebGL & Canvas2D highway clipping parity, WCAG >= 3.01:1 across ALL 4 dark road surfaces + 1x & 2x `#9` aura,
 * time-invariant at Flash-OFF, strictly per-layer monotonic across `{0, 5, 25, 50, 75, 100}%`.
 */
export function drawKilnRamDetailOverlay(
  g: AshlingVisualGraphicsLike,
  asher: AshlingVisualSnapshot,
  cx: number,
  cy: number,
  r: number,
  stride: number,
  flashVisible: boolean,
  flashIntensity: number,
  visualTimeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
    return;
  }
  if (clipBounds !== undefined) {
    if (hasInvalidClipBounds(clipBounds)) {
      return;
    }
    const maxReach = r * 1.25 + 7;
    if (
      cx + maxReach <= clipBounds.minX ||
      cx - maxReach >= clipBounds.maxX ||
      cy + maxReach <= clipBounds.minY ||
      cy - maxReach >= clipBounds.maxY
    ) {
      return;
    }
  }

  const safeStride = Number.isFinite(stride) ? stride : 0;
  const cheekSway = clamp(safeStride * 0.08, -r * 0.08, r * 0.08) * 0.5;
  const isEnraged = isKilnRamVisualEnraged(asher);
  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const preEnrage = isEnraged ? 0 : computeKilnRamPreEnrageRatio(asher);
  const timeSec = Number.isFinite(visualTimeMs) ? visualTimeMs * 0.001 : 0;
  const pulse01 =
    isEnraged && effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * KILN_RAM_ENRAGE_PULSE_HZ)
      : 0;

  // 1. Armored dark cast-iron prow battering plate (6 tris) + high-contrast bevel highlight edge (6 tris)
  const prowBevelColor = isEnraged
    ? effFlash > 0
      ? lerpColorHex(
          KILN_RAM_PROW_BEVEL_ENRAGED_STEADY_HEX,
          KILN_RAM_PROW_BEVEL_ENRAGED_FLASH_HEX,
          effFlash,
        )
      : KILN_RAM_PROW_BEVEL_ENRAGED_STEADY_HEX
    : effFlash > 0
      ? lerpColorHex(
          KILN_RAM_PROW_BEVEL_CALM_STEADY_HEX,
          KILN_RAM_PROW_BEVEL_CALM_FLASH_HEX,
          effFlash,
        )
      : KILN_RAM_PROW_BEVEL_CALM_STEADY_HEX;
  const prowBevelAlpha = isEnraged
    ? clamp(0.92 + (0.04 + 0.04 * pulse01) * effFlash, 0.92, 1)
    : clamp(0.9 + 0.08 * effFlash, 0.9, 0.98);

  let lastFillKnown = false;
  let lastFillColor = -1;
  let lastFillAlpha = -1;

  if (
    drawBarricadeStripFast(
      g,
      cx,
      cy,
      r,
      KILN_RAM_PROW_POS_4,
      KILN_RAM_PROW_NORM_4,
      -3.4,
      5.4,
      KILN_RAM_PROW_BACK_HEX,
      0.98,
      clipBounds,
    )
  ) {
    lastFillKnown = true;
    lastFillColor = KILN_RAM_PROW_BACK_HEX;
    lastFillAlpha = 0.98;
  }
  if (
    drawBarricadeStripFast(
      g,
      cx,
      cy,
      r,
      KILN_RAM_PROW_POS_4,
      KILN_RAM_PROW_NORM_4,
      1.6,
      3.8,
      prowBevelColor,
      prowBevelAlpha,
      clipBounds,
    )
  ) {
    lastFillKnown = true;
    lastFillColor = prowBevelColor;
    lastFillAlpha = prowBevelAlpha;
  }

  // 2. Twin dark cast-iron anvil shoulder cheek gussets (4 tris) + recessed blast-furnace chamber (0 tris)
  //    Lazy clip-guarded fillStyle prevents orphan & consecutive-duplicate fillStyle under partial clipping.
  let cheekStyled =
    lastFillKnown && lastFillColor === KILN_RAM_PROW_BACK_HEX && lastFillAlpha === 0.96;
  let cheekDrew = false;
  if (
    fillStyledQuadFast(
      g,
      cx - r * 1.06,
      cy - r * 0.36 - cheekSway,
      cx - r * 0.78,
      cy - r * 0.44,
      cx - r * 0.8,
      cy + r * 0.48,
      cx - r * 1.12,
      cy + r * 0.42 - cheekSway,
      KILN_RAM_PROW_BACK_HEX,
      0.96,
      clipBounds,
      cheekStyled,
    )
  ) {
    cheekStyled = true;
    cheekDrew = true;
  }
  if (
    fillStyledQuadFast(
      g,
      cx + r * 0.78,
      cy - r * 0.44,
      cx + r * 1.06,
      cy - r * 0.36 + cheekSway,
      cx + r * 1.12,
      cy + r * 0.42 + cheekSway,
      cx + r * 0.8,
      cy + r * 0.48,
      KILN_RAM_PROW_BACK_HEX,
      0.96,
      clipBounds,
      cheekStyled,
    )
  ) {
    cheekStyled = true;
    cheekDrew = true;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 0.68,
      cy - r * 0.54,
      r * 1.36,
      r * 0.92,
      KILN_RAM_PROW_BACK_HEX,
      0.96,
      clipBounds,
      cheekStyled,
    )
  ) {
    cheekDrew = true;
  }
  if (cheekDrew) {
    lastFillKnown = true;
    lastFillColor = KILN_RAM_PROW_BACK_HEX;
    lastFillAlpha = 0.96;
  }

  // 3. Three horizontal furnace slag grate bars across the torso (y = -0.40r, -0.10r, +0.20r)
  //    Calm: 3 smoldering amber bars (6 tris); Enraged: 3 swollen orange-gold outer bars + 3 white-hot inner core bars (12 tris)
  const grateScale = isEnraged ? 1 + (0.04 + 0.12 * pulse01) * effFlash : 1;
  const grateHalfW = r * (isEnraged ? 0.6 : 0.56);
  const grateHalfH = Math.max(1.3, r * (isEnraged ? 0.092 : 0.074) * grateScale);
  const grateOuterColor = isEnraged
    ? effFlash > 0
      ? lerpColorHex(
          KILN_RAM_GRATE_ENRAGED_OUTER_STEADY_HEX,
          KILN_RAM_GRATE_ENRAGED_OUTER_FLASH_HEX,
          effFlash,
        )
      : KILN_RAM_GRATE_ENRAGED_OUTER_STEADY_HEX
    : effFlash > 0
      ? lerpColorHex(KILN_RAM_GRATE_CALM_STEADY_HEX, KILN_RAM_GRATE_CALM_FLASH_HEX, effFlash)
      : KILN_RAM_GRATE_CALM_STEADY_HEX;
  const grateOuterAlpha = isEnraged
    ? clamp(0.92 + (0.04 + 0.04 * pulse01) * effFlash, 0.92, 1)
    : clamp(0.9 + 0.08 * effFlash, 0.9, 0.98);

  const gY0 = cy - r * 0.4;
  const gY1 = cy - r * 0.1;
  const gY2 = cy + r * 0.2;

  let grateOuterStyled =
    lastFillKnown && lastFillColor === grateOuterColor && lastFillAlpha === grateOuterAlpha;
  let grateOuterDrew = false;
  if (
    fillStyledQuadFast(
      g,
      cx - grateHalfW,
      gY0 - grateHalfH,
      cx + grateHalfW,
      gY0 - grateHalfH,
      cx + grateHalfW,
      gY0 + grateHalfH,
      cx - grateHalfW,
      gY0 + grateHalfH,
      grateOuterColor,
      grateOuterAlpha,
      clipBounds,
      grateOuterStyled,
    )
  ) {
    grateOuterStyled = true;
    grateOuterDrew = true;
  }
  if (
    fillStyledQuadFast(
      g,
      cx - grateHalfW,
      gY1 - grateHalfH,
      cx + grateHalfW,
      gY1 - grateHalfH,
      cx + grateHalfW,
      gY1 + grateHalfH,
      cx - grateHalfW,
      gY1 + grateHalfH,
      grateOuterColor,
      grateOuterAlpha,
      clipBounds,
      grateOuterStyled,
    )
  ) {
    grateOuterStyled = true;
    grateOuterDrew = true;
  }
  if (
    fillStyledQuadFast(
      g,
      cx - grateHalfW,
      gY2 - grateHalfH,
      cx + grateHalfW,
      gY2 - grateHalfH,
      cx + grateHalfW,
      gY2 + grateHalfH,
      cx - grateHalfW,
      gY2 + grateHalfH,
      grateOuterColor,
      grateOuterAlpha,
      clipBounds,
      grateOuterStyled,
    )
  ) {
    grateOuterDrew = true;
  }
  if (grateOuterDrew) {
    lastFillKnown = true;
    lastFillColor = grateOuterColor;
    lastFillAlpha = grateOuterAlpha;
  }

  if (isEnraged) {
    const coreColor =
      effFlash > 0
        ? lerpColorHex(
            KILN_RAM_GRATE_ENRAGED_CORE_STEADY_HEX,
            KILN_RAM_GRATE_ENRAGED_CORE_FLASH_HEX,
            effFlash,
          )
        : KILN_RAM_GRATE_ENRAGED_CORE_STEADY_HEX;
    const coreAlpha = clamp(0.92 + (0.04 + 0.04 * pulse01) * effFlash, 0.92, 1);
    const coreHalfW = grateHalfW * 0.72;
    const coreHalfH = grateHalfH * 0.48;
    let coreStyled = lastFillKnown && lastFillColor === coreColor && lastFillAlpha === coreAlpha;
    let coreDrew = false;
    if (
      fillStyledQuadFast(
        g,
        cx - coreHalfW,
        gY0 - coreHalfH,
        cx + coreHalfW,
        gY0 - coreHalfH,
        cx + coreHalfW,
        gY0 + coreHalfH,
        cx - coreHalfW,
        gY0 + coreHalfH,
        coreColor,
        coreAlpha,
        clipBounds,
        coreStyled,
      )
    ) {
      coreStyled = true;
      coreDrew = true;
    }
    if (
      fillStyledQuadFast(
        g,
        cx - coreHalfW,
        gY1 - coreHalfH,
        cx + coreHalfW,
        gY1 - coreHalfH,
        cx + coreHalfW,
        gY1 + coreHalfH,
        cx - coreHalfW,
        gY1 + coreHalfH,
        coreColor,
        coreAlpha,
        clipBounds,
        coreStyled,
      )
    ) {
      coreStyled = true;
      coreDrew = true;
    }
    if (
      fillStyledQuadFast(
        g,
        cx - coreHalfW,
        gY2 - coreHalfH,
        cx + coreHalfW,
        gY2 - coreHalfH,
        cx + coreHalfW,
        gY2 + coreHalfH,
        cx - coreHalfW,
        gY2 + coreHalfH,
        coreColor,
        coreAlpha,
        clipBounds,
        coreStyled,
      )
    ) {
      coreDrew = true;
    }
    if (coreDrew) {
      lastFillKnown = true;
      lastFillColor = coreColor;
      lastFillAlpha = coreAlpha;
    }
  } else if (preEnrage > 0.01) {
    const prePulse01 =
      effFlash > 0 && !reducedMotion
        ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * KILN_RAM_PRE_ENRAGE_PULSE_HZ)
        : 0;
    const preCoreHalfW =
      grateHalfW * (0.36 + 0.22 * preEnrage) * (1 + 0.04 * prePulse01 * effFlash);
    const preCoreHalfH = Math.max(1.0, grateHalfH * (0.38 + 0.08 * preEnrage));
    const preCoreColor =
      effFlash > 0
        ? lerpColorHex(
            KILN_RAM_GRATE_ENRAGED_CORE_STEADY_HEX,
            KILN_RAM_GRATE_ENRAGED_CORE_FLASH_HEX,
            effFlash,
          )
        : KILN_RAM_GRATE_ENRAGED_CORE_STEADY_HEX;
    const preCoreAlpha = clamp(0.88 + (0.06 + 0.04 * prePulse01) * effFlash, 0.88, 0.98);
    const preCoreAlreadyStyled =
      lastFillKnown && lastFillColor === preCoreColor && lastFillAlpha === preCoreAlpha;
    if (
      fillStyledQuadFast(
        g,
        cx - preCoreHalfW,
        gY1 - preCoreHalfH,
        cx + preCoreHalfW,
        gY1 - preCoreHalfH,
        cx + preCoreHalfW,
        gY1 + preCoreHalfH,
        cx - preCoreHalfW,
        gY1 + preCoreHalfH,
        preCoreColor,
        preCoreAlpha,
        clipBounds,
        preCoreAlreadyStyled,
      )
    ) {
      lastFillKnown = true;
      lastFillColor = preCoreColor;
      lastFillAlpha = preCoreAlpha;
    }
  }

  // 4. Twin rear furnace vent slits strictly terminating at y >= cy - 0.82 * r
  //    (strictly outside the y < cy - 1.05 * r enraged wake-chevron zone; 0-tri housings + 4-tri glowing slits)
  const ventOffX = r * 0.42;
  const ventHousingHalfW = Math.max(2.6, r * 0.17);
  const ventTopY = cy - r * 0.82;
  const ventBotY = cy - r * 0.6;
  let ventHousingStyled =
    lastFillKnown && lastFillColor === KILN_RAM_PROW_BACK_HEX && lastFillAlpha === 0.96;
  let ventHousingDrew = false;
  if (
    fillStyledClippedRectFast(
      g,
      cx - ventOffX - ventHousingHalfW,
      ventTopY,
      ventHousingHalfW * 2,
      ventBotY - ventTopY,
      KILN_RAM_PROW_BACK_HEX,
      0.96,
      clipBounds,
      ventHousingStyled,
    )
  ) {
    ventHousingStyled = true;
    ventHousingDrew = true;
  }
  if (
    fillStyledClippedRectFast(
      g,
      cx + ventOffX - ventHousingHalfW,
      ventTopY,
      ventHousingHalfW * 2,
      ventBotY - ventTopY,
      KILN_RAM_PROW_BACK_HEX,
      0.96,
      clipBounds,
      ventHousingStyled,
    )
  ) {
    ventHousingDrew = true;
  }
  if (ventHousingDrew) {
    lastFillKnown = true;
    lastFillColor = KILN_RAM_PROW_BACK_HEX;
    lastFillAlpha = 0.96;
  }

  const ventColor = isEnraged
    ? effFlash > 0
      ? lerpColorHex(KILN_RAM_VENT_ENRAGED_STEADY_HEX, KILN_RAM_VENT_ENRAGED_FLASH_HEX, effFlash)
      : KILN_RAM_VENT_ENRAGED_STEADY_HEX
    : effFlash > 0
      ? lerpColorHex(KILN_RAM_VENT_CALM_STEADY_HEX, KILN_RAM_VENT_CALM_FLASH_HEX, effFlash)
      : KILN_RAM_VENT_CALM_STEADY_HEX;
  const ventAlpha = isEnraged
    ? clamp(0.92 + (0.04 + 0.04 * pulse01) * effFlash, 0.92, 1)
    : clamp(0.88 + 0.08 * effFlash, 0.88, 0.96);
  const slitHalfW = Math.max(1.5, r * (isEnraged ? 0.115 : 0.085));
  const slitTopY = isEnraged ? cy - r * 0.82 : cy - r * 0.79;
  const slitBotY = isEnraged ? cy - r * 0.62 : cy - r * 0.64;

  let ventSlitStyled =
    lastFillKnown && lastFillColor === ventColor && lastFillAlpha === ventAlpha;
  let ventSlitDrew = false;
  if (
    fillStyledQuadFast(
      g,
      cx - ventOffX - slitHalfW,
      slitTopY,
      cx - ventOffX + slitHalfW,
      slitTopY,
      cx - ventOffX + slitHalfW,
      slitBotY,
      cx - ventOffX - slitHalfW,
      slitBotY,
      ventColor,
      ventAlpha,
      clipBounds,
      ventSlitStyled,
    )
  ) {
    ventSlitStyled = true;
    ventSlitDrew = true;
  }
  if (
    fillStyledQuadFast(
      g,
      cx + ventOffX - slitHalfW,
      slitTopY,
      cx + ventOffX + slitHalfW,
      slitTopY,
      cx + ventOffX + slitHalfW,
      slitBotY,
      cx + ventOffX - slitHalfW,
      slitBotY,
      ventColor,
      ventAlpha,
      clipBounds,
      ventSlitStyled,
    )
  ) {
    ventSlitDrew = true;
  }
  if (ventSlitDrew) {
    lastFillKnown = true;
    lastFillColor = ventColor;
    lastFillAlpha = ventAlpha;
  }

  // 5. Forward furnace ocular visors above the blunt prow plate (clipped rects, 0 tris)
  const eyeColor = isEnraged
    ? effFlash > 0
      ? lerpColorHex(KILN_RAM_EYE_ENRAGED_STEADY_HEX, KILN_RAM_EYE_ENRAGED_FLASH_HEX, effFlash)
      : KILN_RAM_EYE_ENRAGED_STEADY_HEX
    : effFlash > 0
      ? lerpColorHex(KILN_RAM_EYE_CALM_STEADY_HEX, KILN_RAM_EYE_CALM_FLASH_HEX, effFlash)
      : KILN_RAM_EYE_CALM_STEADY_HEX;
  const eyeAlpha = clamp(0.92 + 0.08 * effFlash, 0.92, 1);
  const eyeW = Math.max(3.6, r * 0.25);
  const eyeH = Math.max(2.6, r * 0.16);
  let eyeStyled = lastFillKnown && lastFillColor === eyeColor && lastFillAlpha === eyeAlpha;
  if (
    fillStyledClippedRectFast(
      g,
      cx - r * 0.38 - eyeW * 0.5,
      cy + r * 0.56 - eyeH * 0.5,
      eyeW,
      eyeH,
      eyeColor,
      eyeAlpha,
      clipBounds,
      eyeStyled,
    )
  ) {
    eyeStyled = true;
  }
  fillStyledClippedRectFast(
    g,
    cx + r * 0.38 - eyeW * 0.5,
    cy + r * 0.56 - eyeH * 0.5,
    eyeW,
    eyeH,
    eyeColor,
    eyeAlpha,
    clipBounds,
    eyeStyled,
  );
}

// ---------------------------------------------------------------------------
// Shared T10+ Elite Affix Crown/Shoulder Sigil (Commit E0)
// ---------------------------------------------------------------------------

export const ASHLING_ELITE_AFFIX_PULSE_HZ = 1.5;
export const ASHLING_ELITE_BACKING_HEX = 0x0d1015;
export const ASHLING_ELITE_BACKING_ALPHA = 0.84;

export const FISSION_IMMINENT_SPLIT_HP_RATIO = 0.4;
export const FISSION_IMMINENT_SPLIT_PULSE_HZ = 2.0;
export const FISSION_IMMINENT_SPLIT_BACKING_HEX = 0x181014;
export const FISSION_IMMINENT_SPLIT_STEADY_HEX = 0xdcc05c;
export const FISSION_IMMINENT_SPLIT_FLASH_HEX = 0xfff7d6;

export interface FissionEliteImminentSplitSnapshot {
  readonly eliteAffix?: AshlingEliteAffixId | string;
  readonly hp?: number;
  readonly maxHp?: number;
  readonly shield: number;
  readonly isBoss?: boolean;
  readonly archetype?: string;
  readonly isWarden?: boolean;
}

/**
 * Pure read-only SSOT predicate for Fission Elite Imminent-Split telegraph (`Commit 35BJ`):
 * returns `true` iff a non-Boss / non-Warden unit carrying `eliteAffix === 'fission'` has lost its
 * shield (`shield <= 0`) AND dropped to `0 < hp / maxHp <= 0.40`. Fails closed on any non-finite,
 * missing, dead, shielded, non-fission, or Boss/Warden snapshot.
 */
export function isFissionEliteImminentSplit(
  asher: FissionEliteImminentSplitSnapshot,
): boolean {
  if (
    asher.eliteAffix !== 'fission' ||
    asher.isBoss === true ||
    asher.isWarden === true ||
    asher.archetype === 'warden'
  ) {
    return false;
  }
  const hp = asher.hp;
  const maxHp = asher.maxHp;
  const shield = asher.shield;
  if (
    hp === undefined ||
    maxHp === undefined ||
    !Number.isFinite(hp) ||
    !Number.isFinite(maxHp) ||
    !Number.isFinite(shield) ||
    maxHp <= 0 ||
    hp <= 0 ||
    shield > 0
  ) {
    return false;
  }
  return hp / maxHp <= FISSION_IMMINENT_SPLIT_HP_RATIO;
}

/**
 * Pure zero-GC 2-Pass shape-coded imminent-split wing-fissure telegraph (`Commit 35BJ`) shared
 * across full-detail and `swarm_lod` for unshielded `<= 40%` HP fission elites:
 * - Pass-0 (`0x181014` deep obsidian backing, 4 tris) strictly before Pass-1 (`0xdcc05c -> 0xfff7d6`
 *   bright fracture-cream twin outward-pointing notched split-chevrons `◄` / `►`, 4 tris = 8 tris total <= 12).
 * - Anchored cleanly onto the outer cleft of the bilateral fission wing-sigil with 0.00px 2D SAT
 *   overlap against hulls, eyes, crowns, HP/shield bars, and calm fission diamonds across `r = 8..24`.
 * - Non-negative monotonic `2.0 Hz` (`<= 2.2 Hz` WCAG 2.3.1 safe) pulse (`0.5 + 0.5*sin`), frozen at
 *   `0 Hz` under `reducedMotion` or `Flash-OFF`, smooth `0% -> 1%` Flash ramp, WCAG `>= 6.0:1` vs backing,
 *   lazy clip-styled via `fillStyledTriFast` (0 orphan / 0 duplicate `fillStyle`, 0 `strokePath`).
 */
export function drawFissionEliteImminentSplitTelegraph(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  flashEnabled: boolean,
  flashIntensity: number,
  timeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
    return;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return;
  }

  const effFlash = resolveEffectiveFlash(flashEnabled, flashIntensity);
  const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(safeTimeMs * 0.001 * TWO_PI * FISSION_IMMINENT_SPLIT_PULSE_HZ)
      : 0;
  const pulseScale = 1 + 0.18 * pulse01 * effFlash;
  const pulseOutShift = 1.2 * pulse01 * effFlash;

  const inX = r * 1.28 + 4.4;
  const outX = r * 1.68 + 5.2;
  const cellCenterOff = (inX + outX) * 0.5;
  const halfW = (outX - inX) * 0.42;
  const topY = cy - r - 2.2;
  const botY = cy - r * 0.52;
  const midY = (topY + botY) * 0.5;

  const fgBaseX = cellCenterOff + halfW + 2.1 + pulseOutShift;
  const fgLen = Math.max(3.6, Math.min(6.4, r * 0.3)) * pulseScale;
  const fgTipX = fgBaseX + fgLen;
  const fgNotchX = fgBaseX + fgLen * 0.38;
  const fgArmH = Math.max(2.6, Math.min(5.2, r * 0.24)) * pulseScale;

  const bkBaseX = fgBaseX - 1.95;
  const bkTipX = fgTipX + 2.3;
  const bkNotchX = fgNotchX - 1.95;
  const bkArmH = fgArmH + 2.75;

  if (
    clipBounds !== undefined &&
    (cx + bkTipX <= clipBounds.minX ||
      cx - bkTipX >= clipBounds.maxX ||
      midY + bkArmH <= clipBounds.minY ||
      midY - bkArmH >= clipBounds.maxY)
  ) {
    return;
  }

  const backAlpha = clamp(0.9 + 0.06 * effFlash, 0.9, 0.96);
  const fgColor =
    effFlash > 0
      ? lerpColorHex(
          FISSION_IMMINENT_SPLIT_STEADY_HEX,
          FISSION_IMMINENT_SPLIT_FLASH_HEX,
          effFlash,
        )
      : FISSION_IMMINENT_SPLIT_STEADY_HEX;
  const fgAlpha = clamp(0.95 + (0.025 + 0.025 * pulse01) * effFlash, 0.95, 1);

  // Pass-0: Deep obsidian chevron backing (strictly before Pass-1, lazy batched fillStyle)
  let pass0Styled = false;
  for (let side = -1; side <= 1; side += 2) {
    const tipX = cx + side * bkTipX;
    const baseX = cx + side * bkBaseX;
    const notchX = cx + side * bkNotchX;
    if (
      fillStyledTriFast(
        g,
        tipX,
        midY,
        baseX,
        midY - bkArmH,
        notchX,
        midY,
        FISSION_IMMINENT_SPLIT_BACKING_HEX,
        backAlpha,
        clipBounds,
        pass0Styled,
      )
    ) {
      pass0Styled = true;
    }
    if (
      fillStyledTriFast(
        g,
        tipX,
        midY,
        notchX,
        midY,
        baseX,
        midY + bkArmH,
        FISSION_IMMINENT_SPLIT_BACKING_HEX,
        backAlpha,
        clipBounds,
        pass0Styled,
      )
    ) {
      pass0Styled = true;
    }
  }

  // Pass-1: Bright pale-gold outward split-chevron core (lazy batched fillStyle)
  let pass1Styled = false;
  for (let side = -1; side <= 1; side += 2) {
    const tipX = cx + side * fgTipX;
    const baseX = cx + side * fgBaseX;
    const notchX = cx + side * fgNotchX;
    if (
      fillStyledTriFast(
        g,
        tipX,
        midY,
        baseX,
        midY - fgArmH,
        notchX,
        midY,
        fgColor,
        fgAlpha,
        clipBounds,
        pass1Styled,
      )
    ) {
      pass1Styled = true;
    }
    if (
      fillStyledTriFast(
        g,
        tipX,
        midY,
        notchX,
        midY,
        baseX,
        midY + fgArmH,
        fgColor,
        fgAlpha,
        clipBounds,
        pass1Styled,
      )
    ) {
      pass1Styled = true;
    }
  }
}

export const BASTION_ELITE_SHIELD_CRACK_RATIO = 0.3;
export const BASTION_ELITE_SHIELD_CRACK_PULSE_HZ = 1.8;
export const BASTION_ELITE_SHIELD_CRACK_BACKING_HEX = 0x181014;
export const BASTION_ELITE_SHIELD_CRACK_STEADY_HEX = SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX;
export const BASTION_ELITE_SHIELD_CRACK_FLASH_HEX = SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX;

const BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD = (28 * Math.PI) / 180;
const BASTION_ELITE_SHIELD_CRACK_SIN = Math.sin(BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD);
const BASTION_ELITE_SHIELD_CRACK_COS = Math.cos(BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD);

export interface BastionEliteShieldCrackSnapshot {
  readonly kind?: string;
  readonly eliteAffix?: AshlingEliteAffixId | string;
  readonly shield: number;
  readonly maxShield: number;
  readonly hp?: number;
  readonly isBoss?: boolean;
  readonly archetype?: string;
  readonly isWarden?: boolean;
}

/**
 * Pure read-only SSOT predicate for non-`#7` Bastion Elite low-shield fracture telegraph
 * (`Commit 35BL`): returns `true` iff a living non-Boss / non-Warden unit carrying
 * `eliteAffix === 'bastion'` (excluding `#7 slag-aegis`, which renders dedicated barricade
 * fractures via `isSlagAegisShieldCracking`) has `maxShield > 0 && 0 < shield <= maxShield * 0.30`.
 * Fails closed on missing/non-finite `shield`/`maxShield`/`hp`, `hp <= 0`, `shield <= 0`,
 * `maxShield <= 0`, non-bastion, `#7 slag-aegis`, or Boss/Warden snapshots.
 */
export function isBastionEliteShieldCracking(
  asher: BastionEliteShieldCrackSnapshot,
): boolean {
  if (
    asher.eliteAffix !== 'bastion' ||
    asher.kind === 'slag-aegis' ||
    asher.isBoss === true ||
    asher.isWarden === true ||
    asher.archetype === 'warden'
  ) {
    return false;
  }
  const shield = asher.shield;
  const maxShield = asher.maxShield;
  const hp = asher.hp;
  if (
    hp === undefined ||
    !Number.isFinite(hp) ||
    hp <= 0 ||
    !Number.isFinite(shield) ||
    !Number.isFinite(maxShield) ||
    maxShield <= 0 ||
    shield <= 0
  ) {
    return false;
  }
  return shield <= maxShield * BASTION_ELITE_SHIELD_CRACK_RATIO;
}

/**
 * Pure zero-GC 2-Pass low-shield Bastion stress-fracture telegraph (`Commit 35BL`) synchronized
 * across full-detail and `swarm_lod` for non-`#7` `bastion` elites (`E6 scorch-hexer-bastion`,
 * `E11/E8 ash-dragger-bastion`, etc.):
 * - Twin symmetric angular inward-biting fracture V-notches anchored on the front Bastion shield
 *   arc at `±28°` from `+Y` prow, staying strictly inside the `[shieldRadius - 2.3, shieldRadius + 2.3]`
 *   envelope so `E6 botClear = 29` is 100% preserved with 0.00px 2D SAT overlap against hulls,
 *   prongs, sight-pip, eyes, crowns, and HP/shield bars across `r = 10..20`.
 * - Pass-0 (`0x181014` deep obsidian backing, 4 tris) strictly before Pass-1 (`0xd99226 -> 0xfde68a`
 *   fracture-amber/gold core matching `#7`, 4 tris = 8 tris total <= 10), WCAG `>= 6.0:1` across all
 *   combat surfaces & Flash tiers, monotonic `1.8 Hz` (`<= 2.2 Hz`) non-negative `0.5 + 0.5*sin`
 *   pulse, `0 Hz` freeze under `reducedMotion || !flashEnabled || flashIntensity <= 0`, smooth
 *   `0% -> 1%` Flash ramp, lazy clip-styled via `fillStyledTriFast` (0 `strokePath`, 0 orphan / 0 dup `fillStyle`).
 */
export function drawBastionEliteShieldCrackOverlay(
  g: AshlingVisualGraphicsLike,
  cx: number,
  shieldCy: number,
  shieldRadius: number,
  r: number,
  flashEnabled: boolean,
  flashIntensity: number,
  timeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
): void {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(shieldCy) ||
    !Number.isFinite(shieldRadius) ||
    shieldRadius <= 0 ||
    !Number.isFinite(r) ||
    r <= 0
  ) {
    return;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return;
  }

  const effFlash = resolveEffectiveFlash(flashEnabled, flashIntensity);
  const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(safeTimeMs * 0.001 * TWO_PI * BASTION_ELITE_SHIELD_CRACK_PULSE_HZ)
      : 0;
  const pulseScale = 1 + 0.14 * pulse01 * effFlash;
  const pDepth = 0.2 * pulse01 * effFlash;

  const fgHalfArc = Math.max(2.6, Math.min(4.0, r * 0.22)) * pulseScale;
  const bkHalfArc = fgHalfArc + 1.25;
  const fgDTheta = fgHalfArc / shieldRadius;
  const bkDTheta = bkHalfArc / shieldRadius;

  const fApexR = Math.max(0.5, shieldRadius - 0.45 - pDepth * 0.5);
  const fNotchR = shieldRadius + 0.45 - pDepth * 0.2;
  const fWingR = shieldRadius + 1.5 + pDepth * 0.35;

  const fgInnerAng = BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD - fgDTheta;
  const fgOuterAng = BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD + fgDTheta;
  const fApexOffX = BASTION_ELITE_SHIELD_CRACK_SIN * fApexR;
  const fApexY = shieldCy + BASTION_ELITE_SHIELD_CRACK_COS * fApexR;
  const fNotchOffX = BASTION_ELITE_SHIELD_CRACK_SIN * fNotchR;
  const fNotchY = shieldCy + BASTION_ELITE_SHIELD_CRACK_COS * fNotchR;
  const fWLOffX = Math.sin(fgInnerAng) * fWingR;
  const fWLY = shieldCy + Math.cos(fgInnerAng) * fWingR;
  const fWROffX = Math.sin(fgOuterAng) * fWingR;
  const fWRY = shieldCy + Math.cos(fgOuterAng) * fWingR;

  // [Commit 35BR / d51c763c #3] Per-side exact Pass-1 foreground clip bitmask (0-alloc):
  // emit Pass-0 obsidian backing for side `side` IFF that side's Pass-1 foreground wedge survives `clipBounds`.
  let fgSideMask = 3;
  if (clipBounds !== undefined) {
    const fgMaxSpanX = Math.max(
      Math.abs(fApexOffX),
      Math.abs(fNotchOffX),
      Math.abs(fWLOffX),
      Math.abs(fWROffX),
    );
    const fgMinY = Math.min(fApexY, fNotchY, fWLY, fWRY);
    const fgMaxY = Math.max(fApexY, fNotchY, fWLY, fWRY);
    if (
      cx + fgMaxSpanX <= clipBounds.minX ||
      cx - fgMaxSpanX >= clipBounds.maxX ||
      fgMaxY <= clipBounds.minY ||
      fgMinY >= clipBounds.maxY
    ) {
      return;
    }
    fgSideMask = 0;
    for (let sideIdx = 0; sideIdx < 2; sideIdx += 1) {
      const side = sideIdx === 0 ? -1 : 1;
      const apexX = cx + side * fApexOffX;
      const notchX = cx + side * fNotchOffX;
      if (
        triSurvivesClipBounds(
          apexX,
          fApexY,
          cx + side * fWLOffX,
          fWLY,
          notchX,
          fNotchY,
          clipBounds,
        ) ||
        triSurvivesClipBounds(
          apexX,
          fApexY,
          notchX,
          fNotchY,
          cx + side * fWROffX,
          fWRY,
          clipBounds,
        )
      ) {
        fgSideMask |= 1 << sideIdx;
      }
    }
    if (fgSideMask === 0) {
      return;
    }
  }

  const bApexR = Math.max(0.5, fApexR - 0.75);
  const bNotchR = fNotchR + 0.65;
  const bWingR = Math.min(shieldRadius + 2.25, fWingR + 0.65);

  const bkInnerAng = BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD - bkDTheta;
  const bkOuterAng = BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD + bkDTheta;
  const bSinIn = Math.sin(bkInnerAng);
  const bCosIn = Math.cos(bkInnerAng);
  const bSinOut = Math.sin(bkOuterAng);
  const bCosOut = Math.cos(bkOuterAng);

  const backAlpha = clamp(0.96 + 0.03 * effFlash, 0.96, 0.99);
  const fgColor =
    effFlash > 0
      ? lerpColorHex(
          BASTION_ELITE_SHIELD_CRACK_STEADY_HEX,
          BASTION_ELITE_SHIELD_CRACK_FLASH_HEX,
          effFlash,
        )
      : BASTION_ELITE_SHIELD_CRACK_STEADY_HEX;
  const fgAlpha = clamp(0.96 + (0.02 + 0.02 * pulse01) * effFlash, 0.96, 1);

  // Pass-0: Deep obsidian V-notch backing (strictly before Pass-1, lazy batched fillStyle, gated per-side on fgSideMask)
  let pass0Styled = false;
  const bApexOffX = BASTION_ELITE_SHIELD_CRACK_SIN * bApexR;
  const bApexY = shieldCy + BASTION_ELITE_SHIELD_CRACK_COS * bApexR;
  const bNotchOffX = BASTION_ELITE_SHIELD_CRACK_SIN * bNotchR;
  const bNotchY = shieldCy + BASTION_ELITE_SHIELD_CRACK_COS * bNotchR;
  const bWLOffX = bSinIn * bWingR;
  const bWLY = shieldCy + bCosIn * bWingR;
  const bWROffX = bSinOut * bWingR;
  const bWRY = shieldCy + bCosOut * bWingR;

  for (let sideIdx = 0; sideIdx < 2; sideIdx += 1) {
    if ((fgSideMask & (1 << sideIdx)) === 0) {
      continue;
    }
    const side = sideIdx === 0 ? -1 : 1;
    const apexX = cx + side * bApexOffX;
    const notchX = cx + side * bNotchOffX;
    if (
      fillStyledTriFast(
        g,
        apexX,
        bApexY,
        cx + side * bWLOffX,
        bWLY,
        notchX,
        bNotchY,
        BASTION_ELITE_SHIELD_CRACK_BACKING_HEX,
        backAlpha,
        clipBounds,
        pass0Styled,
      )
    ) {
      pass0Styled = true;
    }
    if (
      fillStyledTriFast(
        g,
        apexX,
        bApexY,
        notchX,
        bNotchY,
        cx + side * bWROffX,
        bWRY,
        BASTION_ELITE_SHIELD_CRACK_BACKING_HEX,
        backAlpha,
        clipBounds,
        pass0Styled,
      )
    ) {
      pass0Styled = true;
    }
  }

  // Pass-1: Glowing fracture-amber/gold V-notch core (lazy batched fillStyle)
  let pass1Styled = false;
  for (let sideIdx = 0; sideIdx < 2; sideIdx += 1) {
    if ((fgSideMask & (1 << sideIdx)) === 0) {
      continue;
    }
    const side = sideIdx === 0 ? -1 : 1;
    const apexX = cx + side * fApexOffX;
    const notchX = cx + side * fNotchOffX;
    if (
      fillStyledTriFast(
        g,
        apexX,
        fApexY,
        cx + side * fWLOffX,
        fWLY,
        notchX,
        fNotchY,
        fgColor,
        fgAlpha,
        clipBounds,
        pass1Styled,
      )
    ) {
      pass1Styled = true;
    }
    if (
      fillStyledTriFast(
        g,
        apexX,
        fApexY,
        notchX,
        fNotchY,
        cx + side * fWROffX,
        fWRY,
        fgColor,
        fgAlpha,
        clipBounds,
        pass1Styled,
      )
    ) {
      pass1Styled = true;
    }
  }
}

export const SURGE_ELITE_RUSH_MIN_Y = 74;
export const SURGE_ELITE_RUSH_PULSE_HZ = 2.0;
export const SURGE_ELITE_RUSH_BACKING_HEX = 0x181014;
export const SURGE_ELITE_RUSH_STEADY_HEX = 0xfd8a9c;
export const SURGE_ELITE_RUSH_FLASH_HEX = 0xfecdd3;

const SURGE_ELITE_RUSH_BACKING_PAD_PX = 1.15;
const SURGE_ELITE_AFFIX_SPEED_MULT = ASHLING_ELITE_AFFIX_BY_ID.surge.speedMultiplier ?? 1.22;
const SURGE_ELITE_AFFIX_KB_RESIST_FLOOR = ASHLING_ELITE_AFFIX_BY_ID.surge.kbResistFloor ?? 0.35;
const SURGE_ELITE_POUNCE_MIN_Y = 600;
const SURGE_ELITE_POUNCE_KB_RESIST_FLOOR = 0.6;
const SURGE_ELITE_RUSH_MIN_ADVANCE_DY = 1e-6;
const SURGE_ELITE_RUSH_SLOW_EPS = 1e-9;

/**
 * Minimum effective soft-control speed multiplier (`1 / 1.22`) required for a `surge` elite
 * (`+22%` haste) to keep net speed strictly above `1.0×` baseline non-elite speed (`275c828a #4`).
 */
export const SURGE_ELITE_RUSH_MIN_EFFECTIVE_SLOW_MULT = 1 / SURGE_ELITE_AFFIX_SPEED_MULT;

export interface SurgeEliteRedZoneRushSnapshot {
  readonly eliteAffix?: AshlingEliteAffixId | string | null;
  readonly hp: number;
  readonly y: number;
  readonly vy?: number;
  readonly stunTicksLeft?: number;
  readonly isBoss?: boolean;
  readonly isWarden?: boolean;
  readonly archetype?: string;
  readonly kbResist?: number;
  readonly hardness?: number;
  readonly selfDestructOnAttack?: boolean;
  readonly snareTicksLeft?: number;
  readonly snareSpeedMult?: number;
  readonly quenchSlowTicksLeft?: number;
  readonly quenchSlowSpeedMult?: number;
  readonly slagBleedSlowTicksLeft?: number;
  readonly slagBleedSlowSpeedMult?: number;
  readonly barricadeSlowTicksLeft?: number;
  readonly barricadeSlowSpeedMult?: number;
  readonly filamentSlowTicksLeft?: number;
  readonly filamentSlowSpeedMult?: number;
}

/**
 * Pure zero-GC read-only mirror of sim `computeEffectiveSnareMult` (`src/sim/engine.ts:7940-8043`)
 * across all 5 non-Boss soft-control channels (`snare`, `quenchSlow`, `slagBleedSlow`,
 * `barricadeSlow`, `filamentSlow`). Returns `Number.NaN` (fail-closed) if any provided slow or
 * resist field is non-finite.
 */
export function computeSurgeEliteEffectiveSlowMult(
  asher: SurgeEliteRedZoneRushSnapshot,
): number {
  const rawSnareTicks = asher.snareTicksLeft;
  const rawQuenchTicks = asher.quenchSlowTicksLeft;
  const rawSlagTicks = asher.slagBleedSlowTicksLeft;
  const rawBarricadeTicks = asher.barricadeSlowTicksLeft;
  const rawFilamentTicks = asher.filamentSlowTicksLeft;
  const rawSnareMult = asher.snareSpeedMult;
  const rawQuenchMult = asher.quenchSlowSpeedMult;
  const rawSlagMult = asher.slagBleedSlowSpeedMult;
  const rawBarricadeMult = asher.barricadeSlowSpeedMult;
  const rawFilamentMult = asher.filamentSlowSpeedMult;
  const rawKbResist = asher.kbResist;
  const rawHardness = asher.hardness;

  if (
    (rawSnareTicks !== undefined && !Number.isFinite(rawSnareTicks)) ||
    (rawQuenchTicks !== undefined && !Number.isFinite(rawQuenchTicks)) ||
    (rawSlagTicks !== undefined && !Number.isFinite(rawSlagTicks)) ||
    (rawBarricadeTicks !== undefined && !Number.isFinite(rawBarricadeTicks)) ||
    (rawFilamentTicks !== undefined && !Number.isFinite(rawFilamentTicks)) ||
    (rawSnareMult !== undefined && !Number.isFinite(rawSnareMult)) ||
    (rawQuenchMult !== undefined && !Number.isFinite(rawQuenchMult)) ||
    (rawSlagMult !== undefined && !Number.isFinite(rawSlagMult)) ||
    (rawBarricadeMult !== undefined && !Number.isFinite(rawBarricadeMult)) ||
    (rawFilamentMult !== undefined && !Number.isFinite(rawFilamentMult)) ||
    (rawKbResist !== undefined && !Number.isFinite(rawKbResist)) ||
    (rawHardness !== undefined && !Number.isFinite(rawHardness))
  ) {
    return Number.NaN;
  }

  const snareTicks = rawSnareTicks !== undefined && rawSnareTicks > 0 ? Math.trunc(rawSnareTicks) : 0;
  const quenchTicks =
    rawQuenchTicks !== undefined && rawQuenchTicks > 0 ? Math.trunc(rawQuenchTicks) : 0;
  const slagTicks = rawSlagTicks !== undefined && rawSlagTicks > 0 ? Math.trunc(rawSlagTicks) : 0;
  const barricadeTicks =
    rawBarricadeTicks !== undefined && rawBarricadeTicks > 0 ? Math.trunc(rawBarricadeTicks) : 0;
  const filamentTicks =
    rawFilamentTicks !== undefined && rawFilamentTicks > 0 ? Math.trunc(rawFilamentTicks) : 0;

  if (
    snareTicks <= 0 &&
    quenchTicks <= 0 &&
    slagTicks <= 0 &&
    barricadeTicks <= 0 &&
    filamentTicks <= 0
  ) {
    return 1;
  }

  const baseKbResist =
    rawKbResist !== undefined ? clamp(rawKbResist, 0, 1) : SURGE_ELITE_AFFIX_KB_RESIST_FLOOR;
  const kbResist =
    asher.isBoss !== true &&
    asher.selfDestructOnAttack === true &&
    Number.isFinite(asher.y) &&
    asher.y >= SURGE_ELITE_POUNCE_MIN_Y
      ? Math.max(baseKbResist, SURGE_ELITE_POUNCE_KB_RESIST_FLOOR)
      : baseKbResist;

  let mult = 1;
  if (snareTicks > 0) {
    const safeSnare = clamp(rawSnareMult ?? 1, 0.01, 1);
    mult = Math.min(mult, 1 - (1 - safeSnare) * (1 - 0.5 * kbResist));
  }
  if (quenchTicks > 0) {
    const safeQuench = clamp(rawQuenchMult ?? 1, 0.01, 1);
    mult = Math.min(mult, 1 - (1 - safeQuench) * (1 - 0.5 * kbResist));
  }
  if (slagTicks > 0) {
    const safeSlag = clamp(rawSlagMult ?? 1, 0.01, 1);
    const safeHardness = rawHardness !== undefined ? clamp(rawHardness, 0, 1) : 0;
    const heavyResist = Math.max(kbResist, safeHardness * 0.5);
    mult = Math.min(mult, 1 - (1 - safeSlag) * (1 - 0.5 * heavyResist));
  }
  if (barricadeTicks > 0) {
    const safeBar = clamp(rawBarricadeMult ?? 1, 0.01, 1);
    mult = Math.min(mult, 1 - (1 - safeBar) * (1 - 0.5 * kbResist));
  }
  if (filamentTicks > 0) {
    const safeFil = clamp(rawFilamentMult ?? 1, 0.01, 1);
    mult = Math.min(mult, 1 - (1 - safeFil) * (1 - 0.5 * kbResist));
  }
  return mult;
}

/**
 * Pure read-only SSOT predicate for `surge` Elite active-motion slipstream wake (`Commit 35BO` /
 * `35BR` / `35BX`): returns `true` iff a living non-Boss / non-Warden unit carrying
 * `eliteAffix === 'surge'` has entered the visible highway (`y >= SURGE_ELITE_RUSH_MIN_Y = 74`,
 * matching `TOP_ENGAGE_Y`), is unstunned (`stunTicksLeft <= 0`), is actively advancing downward
 * (`y - prevY > 1e-6` when previous tick `prevY` is supplied, falling back to `vy > 0` when omitted;
 * closes `@tide-core R121b-2` knockback/stall wake leak), and retains strictly `> 1.0×` baseline
 * non-elite speed after all 5 sim soft-control slow channels (`effectiveSlowMult > 1 / 1.22`;
 * closes `275c828a #4`). Fails closed on any invalid or non-finite field.
 */
export function isSurgeEliteRedZoneRushing(
  asher: SurgeEliteRedZoneRushSnapshot,
  prevY?: number,
): boolean {
  if (
    asher.eliteAffix !== 'surge' ||
    asher.isBoss === true ||
    asher.isWarden === true ||
    asher.archetype === 'warden'
  ) {
    return false;
  }
  const hp = asher.hp;
  const y = asher.y;
  if (
    !Number.isFinite(hp) ||
    hp <= 0 ||
    !Number.isFinite(y) ||
    y < SURGE_ELITE_RUSH_MIN_Y
  ) {
    return false;
  }
  const stun = asher.stunTicksLeft;
  if (stun !== undefined && (!Number.isFinite(stun) || stun > 0)) {
    return false;
  }
  const vy = asher.vy;
  if (vy !== undefined && (!Number.isFinite(vy) || vy <= 0)) {
    return false;
  }
  if (
    prevY !== undefined &&
    (!Number.isFinite(prevY) || !(y - prevY > SURGE_ELITE_RUSH_MIN_ADVANCE_DY))
  ) {
    return false;
  }
  const effectiveSlowMult = computeSurgeEliteEffectiveSlowMult(asher);
  if (
    !Number.isFinite(effectiveSlowMult) ||
    !(effectiveSlowMult > SURGE_ELITE_RUSH_MIN_EFFECTIVE_SLOW_MULT + SURGE_ELITE_RUSH_SLOW_EPS)
  ) {
    return false;
  }
  return true;
}

export const isSurgeEliteActivelySurging = isSurgeEliteRedZoneRushing;

/**
 * Pure zero-GC 2-Pass active-motion slipstream wake renderer (`Commit 35BO` / `35BR`) synchronized
 * across full-detail and `swarm_lod` for all 4 `surge` elites (`E3 flare-skitter-surge`,
 * `E4 ash-warder-surge`, `E7 fissure-husk-surge`, `E8 slag-carapace-surge`):
 * - Twin bilateral downward-swept trailing slipstream chevrons anchored strictly outboard of the
 *   `surge` outer-shoulder sigil (including its dark backing cap) in an exact 0-SAT corridor with
 *   `>= 1.0px` Euclidean clearance from the `surge` sigil, all 4 species' hulls/wings/armor pads,
 *   `E3` flare-skitter pounce arc, overhead HP/shield bars, and Bulwark/Law-2 crowns across `r = 10..20`.
 * - Exact analytical miter-offset Pass-1 dark backing (`0x181014 @ 0.92..0.96`, 4 tris, uniform `1.15px`
 *   perpendicular margin) emitted strictly BEFORE Pass-2 rose-crimson -> rose-coral foreground
 *   (`0xfd8a9c -> 0xfecdd3`, 4 tris = 8 tris total), gated per-side on exact Pass-2 foreground
 *   `clipBounds` survival (`fgSideMask`, 0 alloc) so clipped flanks emit 0 unbacked dark slivers.
 * - WCAG `>= 6.21:1` across all combat surfaces & Flash tiers (`rawL = 0.4146 <= 0.55` when Flash-OFF),
 *   calm `2.0 Hz` pulse (`|ΔL| < 0.05`) frozen at `0 Hz` under `reducedMotion || !flashEnabled || flashIntensity <= 0`,
 *   lazy clip-styled via `fillStyledTriFast` (0 `strokePath`, 0 orphan / 0 duplicate `fillStyle`, 0 heap allocations).
 */
export function drawSurgeEliteRushWakeOverlay(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  flashEnabled: boolean,
  flashIntensity: number,
  timeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
    return;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return;
  }

  const effFlash = resolveEffectiveFlash(flashEnabled, flashIntensity);
  const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(safeTimeMs * 0.001 * TWO_PI * SURGE_ELITE_RUSH_PULSE_HZ)
      : 0;
  const pulseScale = 1 + 0.14 * pulse01 * effFlash;

  const fgHalfW = Math.max(2.6, Math.min(4.6, r * 0.24)) * pulseScale;
  const fgLenY = Math.max(5.2, Math.min(8.8, r * 0.45)) * pulseScale;
  const fgNotchDrop = fgLenY * 0.36;
  const stemH = fgLenY - fgNotchDrop;
  const lenOuter = Math.hypot(fgHalfW, fgLenY);
  const lenInner = Math.hypot(fgHalfW, fgNotchDrop);

  const bkArmW = fgHalfW + (SURGE_ELITE_RUSH_BACKING_PAD_PX * (lenOuter + lenInner)) / stemH;
  const bkInnerX = r * 1.68 + 8.6 + 0.6 * pulse01 * effFlash;
  const midX = bkInnerX + bkArmW;

  const fgTrailY = cy - r * 1.02 - 0.8 - 0.5 * pulse01 * effFlash;
  const fgTipY = fgTrailY + fgLenY;
  const fgNotchY = fgTrailY + fgNotchDrop;

  // [Commit 35BR / d51c763c #3] Per-side exact Pass-2 foreground clip bitmask (0-alloc):
  // emit Pass-1 obsidian backing for side `side` IFF that side's Pass-2 foreground chevron survives `clipBounds`.
  let fgSideMask = 3;
  if (clipBounds !== undefined) {
    const fgMaxReachX = midX + fgHalfW;
    if (
      cx + fgMaxReachX <= clipBounds.minX ||
      cx - fgMaxReachX >= clipBounds.maxX ||
      fgTipY <= clipBounds.minY ||
      fgTrailY >= clipBounds.maxY
    ) {
      return;
    }
    fgSideMask = 0;
    for (let sideIdx = 0; sideIdx < 2; sideIdx += 1) {
      const side = sideIdx === 0 ? -1 : 1;
      const mx = cx + side * midX;
      const fInX = cx + side * (midX - fgHalfW);
      const fOutX = cx + side * (midX + fgHalfW);
      if (
        triSurvivesClipBounds(mx, fgTipY, fInX, fgTrailY, mx, fgNotchY, clipBounds) ||
        triSurvivesClipBounds(mx, fgTipY, mx, fgNotchY, fOutX, fgTrailY, clipBounds)
      ) {
        fgSideMask |= 1 << sideIdx;
      }
    }
    if (fgSideMask === 0) {
      return;
    }
  }

  const bkTipY = fgTipY + (SURGE_ELITE_RUSH_BACKING_PAD_PX * lenOuter) / fgHalfW;
  const bkNotchY = fgNotchY - (SURGE_ELITE_RUSH_BACKING_PAD_PX * lenInner) / fgHalfW;
  const bkTrailY =
    fgNotchY - (fgNotchDrop * bkArmW + SURGE_ELITE_RUSH_BACKING_PAD_PX * lenInner) / fgHalfW;

  const backAlpha = clamp(0.92 + 0.04 * effFlash, 0.92, 0.96);
  const fgColor =
    effFlash > 0
      ? lerpColorHex(SURGE_ELITE_RUSH_STEADY_HEX, SURGE_ELITE_RUSH_FLASH_HEX, effFlash)
      : SURGE_ELITE_RUSH_STEADY_HEX;
  const fgAlpha = clamp(0.94 + (0.03 + 0.03 * pulse01) * effFlash, 0.94, 1);

  // Pass 1: Deep obsidian miter-backed slipstream chevron contour (strictly before Pass 2, lazy batched fillStyle, gated per-side on fgSideMask)
  let pass1Styled = false;
  for (let sideIdx = 0; sideIdx < 2; sideIdx += 1) {
    if ((fgSideMask & (1 << sideIdx)) === 0) {
      continue;
    }
    const side = sideIdx === 0 ? -1 : 1;
    const mx = cx + side * midX;
    const bInX = cx + side * (midX - bkArmW);
    const bOutX = cx + side * (midX + bkArmW);
    if (
      fillStyledTriFast(
        g,
        mx,
        bkTipY,
        bInX,
        bkTrailY,
        mx,
        bkNotchY,
        SURGE_ELITE_RUSH_BACKING_HEX,
        backAlpha,
        clipBounds,
        pass1Styled,
      )
    ) {
      pass1Styled = true;
    }
    if (
      fillStyledTriFast(
        g,
        mx,
        bkTipY,
        mx,
        bkNotchY,
        bOutX,
        bkTrailY,
        SURGE_ELITE_RUSH_BACKING_HEX,
        backAlpha,
        clipBounds,
        pass1Styled,
      )
    ) {
      pass1Styled = true;
    }
  }

  // Pass 2: Rose-crimson -> rose-coral trailing slipstream chevron core (lazy batched fillStyle)
  let pass2Styled = false;
  for (let sideIdx = 0; sideIdx < 2; sideIdx += 1) {
    if ((fgSideMask & (1 << sideIdx)) === 0) {
      continue;
    }
    const side = sideIdx === 0 ? -1 : 1;
    const mx = cx + side * midX;
    const fInX = cx + side * (midX - fgHalfW);
    const fOutX = cx + side * (midX + fgHalfW);
    if (
      fillStyledTriFast(
        g,
        mx,
        fgTipY,
        fInX,
        fgTrailY,
        mx,
        fgNotchY,
        fgColor,
        fgAlpha,
        clipBounds,
        pass2Styled,
      )
    ) {
      pass2Styled = true;
    }
    if (
      fillStyledTriFast(
        g,
        mx,
        fgTipY,
        mx,
        fgNotchY,
        fOutX,
        fgTrailY,
        fgColor,
        fgAlpha,
        clipBounds,
        pass2Styled,
      )
    ) {
      pass2Styled = true;
    }
  }
}

const eliteHasOwn = Object.prototype.hasOwnProperty;
const AFFIX_MITER_SCRATCH = new Float64Array(12);

function fillAffixQuadNoStroke(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  alreadyStyled = false,
): boolean {
  return fillStyledQuadFast(
    g,
    x0,
    y0,
    x1,
    y1,
    x2,
    y2,
    x3,
    y3,
    color,
    alpha,
    clipBounds,
    alreadyStyled,
  );
}

function fillAffixDirectedSegmentNoStroke(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  tx: number,
  ty: number,
  width: number,
  capPad: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  alreadyStyled = false,
): boolean {
  const halfW = width * 0.5;
  const nx = -ty * halfW;
  const ny = tx * halfW;
  const ax = capPad > 0 ? x0 - tx * capPad : x0;
  const ay = capPad > 0 ? y0 - ty * capPad : y0;
  const bx = capPad > 0 ? x1 + tx * capPad : x1;
  const by = capPad > 0 ? y1 + ty * capPad : y1;
  return fillAffixQuadNoStroke(
    g,
    ax + nx,
    ay + ny,
    bx + nx,
    by + ny,
    bx - nx,
    by - ny,
    ax - nx,
    ay - ny,
    color,
    alpha,
    clipBounds,
    alreadyStyled,
  );
}

function fillAffixTriNoStroke(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  alreadyStyled = false,
): boolean {
  return fillStyledTriFast(
    g,
    x0,
    y0,
    x1,
    y1,
    x2,
    y2,
    color,
    alpha,
    clipBounds,
    alreadyStyled,
  );
}

function appendMiterCornerToScratch(
  vx: number,
  vy: number,
  n1x: number,
  n1y: number,
  n2x: number,
  n2y: number,
  pad: number,
  maxMiterSq: number,
  bevelDist: number,
  vCount: number,
): number {
  const bx = n1x + n2x;
  const by = n1y + n2y;
  const bLenSq = bx * bx + by * by;
  const denom = 1 + n1x * n2x + n1y * n2y;
  if (denom > 1e-6 && bLenSq > 1e-12) {
    const s = pad / denom;
    const mx = bx * s;
    const my = by * s;
    if (mx * mx + my * my <= maxMiterSq) {
      AFFIX_MITER_SCRATCH[vCount * 2] = vx + mx;
      AFFIX_MITER_SCRATCH[vCount * 2 + 1] = vy + my;
      return vCount + 1;
    }
    const invBLen = 1 / Math.sqrt(bLenSq);
    const ux = bx * invBLen;
    const uy = by * invBLen;
    const det1 = n1x * uy - n1y * ux;
    const det2 = n2x * uy - n2y * ux;
    if (Math.abs(det1) > 1e-6 && Math.abs(det2) > 1e-6) {
      AFFIX_MITER_SCRATCH[vCount * 2] = vx + (pad * uy - n1y * bevelDist) / det1;
      AFFIX_MITER_SCRATCH[vCount * 2 + 1] = vy + (n1x * bevelDist - pad * ux) / det1;
      AFFIX_MITER_SCRATCH[(vCount + 1) * 2] = vx + (pad * uy - n2y * bevelDist) / det2;
      AFFIX_MITER_SCRATCH[(vCount + 1) * 2 + 1] = vy + (n2x * bevelDist - pad * ux) / det2;
      return vCount + 2;
    }
    AFFIX_MITER_SCRATCH[vCount * 2] = vx + ux * bevelDist;
    AFFIX_MITER_SCRATCH[vCount * 2 + 1] = vy + uy * bevelDist;
    return vCount + 1;
  }
  AFFIX_MITER_SCRATCH[vCount * 2] = vx + n1x * pad;
  AFFIX_MITER_SCRATCH[vCount * 2 + 1] = vy + n1y * pad;
  AFFIX_MITER_SCRATCH[(vCount + 1) * 2] = vx + n2x * pad;
  AFFIX_MITER_SCRATCH[(vCount + 1) * 2 + 1] = vy + n2y * pad;
  return vCount + 2;
}

/**
 * Outward edge-normal miter offset for acute triangles (zero-GC scalar math into `AFFIX_MITER_SCRATCH`).
 * Intersects adjacent outward-offset edges (`pad`), beveling sharp corners whose miter exceeds
 * `2.2 * pad` at `1.05 * pad` along the outward bisector so ALL 3 edges AND ALL 3 vertices keep
 * exact `>= pad` perpendicular dark backing without spiky overshoot or SAT overlap.
 */
function fillExpandedAffixTriNoStroke(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  pad: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  alreadyStyled = false,
): boolean {
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(pad) ||
    pad <= 0 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    return false;
  }
  if (clipBounds !== undefined && hasInvalidClipBounds(clipBounds)) {
    return false;
  }
  const cross = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
  if (Math.abs(cross) < 1e-9) {
    return fillAffixTriNoStroke(g, x0, y0, x1, y1, x2, y2, color, alpha, clipBounds, alreadyStyled);
  }
  const sign = cross > 0 ? 1 : -1;
  const dx0 = x1 - x0;
  const dy0 = y1 - y0;
  const len0 = Math.hypot(dx0, dy0);
  const dx1 = x2 - x1;
  const dy1 = y2 - y1;
  const len1 = Math.hypot(dx1, dy1);
  const dx2 = x0 - x2;
  const dy2 = y0 - y2;
  const len2 = Math.hypot(dx2, dy2);
  if (len0 <= 1e-6 || len1 <= 1e-6 || len2 <= 1e-6) {
    return fillAffixTriNoStroke(g, x0, y0, x1, y1, x2, y2, color, alpha, clipBounds, alreadyStyled);
  }
  const nx0 = (dy0 * sign) / len0;
  const ny0 = (-dx0 * sign) / len0;
  const nx1 = (dy1 * sign) / len1;
  const ny1 = (-dx1 * sign) / len1;
  const nx2 = (dy2 * sign) / len2;
  const ny2 = (-dx2 * sign) / len2;

  const maxMiter = pad * 2.2;
  const maxMiterSq = maxMiter * maxMiter;
  const bevelDist = pad * 1.05;
  let vCount = 0;
  vCount = appendMiterCornerToScratch(x0, y0, nx2, ny2, nx0, ny0, pad, maxMiterSq, bevelDist, vCount);
  vCount = appendMiterCornerToScratch(x1, y1, nx0, ny0, nx1, ny1, pad, maxMiterSq, bevelDist, vCount);
  vCount = appendMiterCornerToScratch(x2, y2, nx1, ny1, nx2, ny2, pad, maxMiterSq, bevelDist, vCount);
  if (vCount < 3) {
    return false;
  }

  let pMinX = AFFIX_MITER_SCRATCH[0]!;
  let pMaxX = pMinX;
  let pMinY = AFFIX_MITER_SCRATCH[1]!;
  let pMaxY = pMinY;
  for (let i = 1; i < vCount; i += 1) {
    const vx = AFFIX_MITER_SCRATCH[i * 2]!;
    const vy = AFFIX_MITER_SCRATCH[i * 2 + 1]!;
    if (vx < pMinX) pMinX = vx;
    else if (vx > pMaxX) pMaxX = vx;
    if (vy < pMinY) pMinY = vy;
    else if (vy > pMaxY) pMaxY = vy;
  }

  if (clipBounds !== undefined) {
    if (
      pMaxX <= clipBounds.minX ||
      pMinX >= clipBounds.maxX ||
      pMaxY <= clipBounds.minY ||
      pMinY >= clipBounds.maxY
    ) {
      return false;
    }
  }

  if (isFastTriangleGraphics(g)) {
    const ax = AFFIX_MITER_SCRATCH[0]!;
    const ay = AFFIX_MITER_SCRATCH[1]!;
    if (
      clipBounds !== undefined &&
      !(
        pMinX >= clipBounds.minX &&
        pMaxX <= clipBounds.maxX &&
        pMinY >= clipBounds.minY &&
        pMaxY <= clipBounds.maxY
      )
    ) {
      let styled = alreadyStyled;
      let drewAny = false;
      for (let i = 1; i < vCount - 1; i += 1) {
        if (
          fillClippedStyledTriangleWebGL(
            g,
            ax,
            ay,
            AFFIX_MITER_SCRATCH[i * 2]!,
            AFFIX_MITER_SCRATCH[i * 2 + 1]!,
            AFFIX_MITER_SCRATCH[(i + 1) * 2]!,
            AFFIX_MITER_SCRATCH[(i + 1) * 2 + 1]!,
            clipBounds.minX,
            clipBounds.maxX,
            clipBounds.minY,
            clipBounds.maxY,
            color,
            alpha,
            styled,
          )
        ) {
          styled = true;
          drewAny = true;
        }
      }
      return drewAny;
    }
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    if (!tryFillConvexPolyFanFastBatch(g, AFFIX_MITER_SCRATCH, vCount)) {
      for (let i = 1; i < vCount - 1; i += 1) {
        g.fillTriangle(
          ax,
          ay,
          AFFIX_MITER_SCRATCH[i * 2]!,
          AFFIX_MITER_SCRATCH[i * 2 + 1]!,
          AFFIX_MITER_SCRATCH[(i + 1) * 2]!,
          AFFIX_MITER_SCRATCH[(i + 1) * 2 + 1]!,
        );
      }
    }
    return true;
  }

  if (clipBounds !== undefined) {
    const minX = clipBounds.minX;
    const maxX = clipBounds.maxX;
    const minY = clipBounds.minY;
    const maxY = clipBounds.maxY;
    if (pMinX >= minX && pMaxX <= maxX && pMinY >= minY && pMaxY <= maxY) {
      if (!alreadyStyled) {
        g.fillStyle(color, alpha);
      }
      emitCanvasPolyPath(g, AFFIX_MITER_SCRATCH, vCount);
      return true;
    }
    for (let i = 0; i < vCount * 2; i += 1) {
      CANVAS_CLIP_BUF_A[i] = AFFIX_MITER_SCRATCH[i]!;
    }
    let count = vCount;
    let cur = CANVAS_CLIP_BUF_A;
    let next = CANVAS_CLIP_BUF_B;
    if (pMinX < minX) {
      count = clipPolyMinX(cur, count, minX, next);
      if (count < 3) return false;
      const tmp = cur;
      cur = next;
      next = tmp;
    }
    if (pMaxX > maxX) {
      count = clipPolyMaxX(cur, count, maxX, next);
      if (count < 3) return false;
      const tmp = cur;
      cur = next;
      next = tmp;
    }
    if (pMinY < minY) {
      count = clipPolyMinY(cur, count, minY, next);
      if (count < 3) return false;
      const tmp = cur;
      cur = next;
      next = tmp;
    }
    if (pMaxY > maxY) {
      count = clipPolyMaxY(cur, count, maxY, next);
      if (count < 3) return false;
      cur = next;
    }
    if (count < 3) {
      return false;
    }
    if (!alreadyStyled) {
      g.fillStyle(color, alpha);
    }
    emitCanvasPolyPath(g, cur, count);
    return true;
  }

  if (!alreadyStyled) {
    g.fillStyle(color, alpha);
  }
  emitCanvasPolyPath(g, AFFIX_MITER_SCRATCH, vCount);
  return true;
}

/**
 * Pure zero-GC procedural elite affix outer-shoulder sigil renderer shared across all 12 Ashling species.
 * - Placed in the dedicated bilateral upper-outer-shoulder corridor `|dx| ∈ [1.28r + 4.4, 1.68r + 5.2]`,
 *   `dy ∈ [-r - 2.2, -0.52r]` proven 0-overlap by exact 2D SAT across all radii `r = 10..20` against
 *   overhead HP bar, `#9`/Boss Bulwark crown, T20 Law-2 rim/chevron, `getEliteVisualMarker`, `#8` smokestacks,
 *   `#9` wings + sway tips, `#7` clamps/prow, `#12` vents/hull, `#11` hull, and `SHIELD_ARC_UNIT_6`.
 * - Zero `strokePath` on BOTH WebGL (`fillTriangle`) and Canvas2D (`fillClippedStyledQuadCanvas2D` / `fillClippedStyledTriangleCanvas2D`).
 * - Batches `g.fillStyle` AT MOST ONCE per pass (`<= 2` calls total on WebGL & Canvas2D), with lazy Canvas2D 0 phantom calls on culled geometry.
 * - Strictly clipped to `clipBounds` (Boss-HUD-safe `>= 110 / >= 131 / >= 74`).
 * - Pass-1 dark contour backing (`0x0d1015 @ 0.84`) emitted strictly BEFORE Pass-2 affix-distinct geometry
 *   with `>= 1.0px` perpendicular margin on all edges/caps so every affix clears WCAG >= 3.05:1 over
 *   `#25282f`, `#333845`, `#464b56`, `2×Warder ON`, and `#bc8025` with strictly monotonic luminance
 *   across `{0, 0.01, 0.05, 0.25, 0.5, 1.0}`, `< 1.8 Hz` pulse, and `|ΔL| < 0.08`.
 */
export function drawAshlingEliteAffixSigil(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  affixId: AshlingEliteAffixId,
  flashEnabled: boolean,
  flashIntensity: number,
  timeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
  fissionImminentSplit = false,
): void {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(r) ||
    r <= 0 ||
    typeof affixId !== 'string' ||
    !eliteHasOwn.call(ASHLING_ELITE_AFFIX_BY_ID, affixId)
  ) {
    return;
  }
  const showFissionSplit = affixId === 'fission' && fissionImminentSplit;
  if (clipBounds !== undefined) {
    if (hasInvalidClipBounds(clipBounds)) {
      return;
    }
    const maxSpanX = showFissionSplit ? r * 1.75 + 19.0 : r * 1.75 + 7.5;
    const minTopY = cy - r - 7.5;
    const maxBotY = showFissionSplit
      ? Math.max(cy - r * 0.52 + 2.5, (cy - r - 2.2 + (cy - r * 0.52)) * 0.5 + 9.5)
      : cy - r * 0.52 + 2.5;
    if (
      cx + maxSpanX <= clipBounds.minX ||
      cx - maxSpanX >= clipBounds.maxX ||
      maxBotY <= clipBounds.minY ||
      minTopY >= clipBounds.maxY
    ) {
      return;
    }
  }

  const affix = ASHLING_ELITE_AFFIX_BY_ID[affixId];
  const effFlash = resolveEffectiveFlash(flashEnabled, flashIntensity);
  const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(safeTimeMs * 0.001 * TWO_PI * ASHLING_ELITE_AFFIX_PULSE_HZ)
      : 0;
  const steadyHex = affix.sigilSteadyAccentHex ?? affix.steadyAccentHex;
  const flashHex = affix.sigilAccentHex ?? affix.accentHex;
  const sigilColor =
    effFlash > 0 ? lerpColorHex(steadyHex, flashHex, effFlash) : steadyHex;
  const sigilAlpha = clamp(0.92 + (0.04 + 0.04 * pulse01) * effFlash, 0.92, 1);

  // Shared 0-overlap bilateral outer-shoulder corridor
  const inX = r * 1.28 + 4.4;
  const outX = r * 1.68 + 5.2;
  const spanX = outX - inX;
  const topY = cy - r - 2.2;
  const botY = cy - r * 0.52;
  const midY = (topY + botY) * 0.5;
  let pass1Styled = false;
  let pass2Styled = false;

  if (affixId === 'surge') {
    // Twin swept forward-angled diagonal speed chevrons on outer flanks.
    // Hoist unit tangents ONCE per chevron arm (2 sqrt total instead of 8 across Pass 1 + Pass 2)
    // and extend Pass-1 backing end-caps by +1.1px lengthwise so sides, caps & outer apex keep >= 1.1px backing.
    const fgW = Math.max(1.8, r * 0.12);
    const backW = Math.max(3.8, fgW + 2.2);
    const capPad = 1.1;
    const tipOffX = outX - 0.6;
    const upperInOffX = inX + 1.4;
    const lowerInOffX = inX + 1.0;
    const upperY0 = topY + 1.2;
    const lowerY1 = botY - 1.0;

    const uDxMag = tipOffX - upperInOffX;
    const uDy = midY - upperY0;
    const uLenSq = uDxMag * uDxMag + uDy * uDy;
    const lDxMag = lowerInOffX - tipOffX;
    const lDy = lowerY1 - midY;
    const lLenSq = lDxMag * lDxMag + lDy * lDy;
    if (!(uLenSq > 1e-9) || !(lLenSq > 1e-9)) {
      return;
    }
    const uInvLen = 1 / Math.sqrt(uLenSq);
    const uTxMag = uDxMag * uInvLen;
    const uTy = uDy * uInvLen;
    const lInvLen = 1 / Math.sqrt(lLenSq);
    const lTxMag = lDxMag * lInvLen;
    const lTy = lDy * lInvLen;

    // Pass 1: Dark contour backing (1 batched fillStyle call)
    for (let side = -1; side <= 1; side += 2) {
      const tipX = cx + side * tipOffX;
      if (
        fillAffixDirectedSegmentNoStroke(
          g,
          cx + side * upperInOffX,
          upperY0,
          tipX,
          midY,
          side * uTxMag,
          uTy,
          backW,
          capPad,
          ASHLING_ELITE_BACKING_HEX,
          ASHLING_ELITE_BACKING_ALPHA,
          clipBounds,
          pass1Styled,
        )
      ) {
        pass1Styled = true;
      }
      if (
        fillAffixDirectedSegmentNoStroke(
          g,
          tipX,
          midY,
          cx + side * lowerInOffX,
          lowerY1,
          side * lTxMag,
          lTy,
          backW,
          capPad,
          ASHLING_ELITE_BACKING_HEX,
          ASHLING_ELITE_BACKING_ALPHA,
          clipBounds,
          pass1Styled,
        )
      ) {
        pass1Styled = true;
      }
    }
    // Pass 2: Vivid rose-crimson speed chevrons (1 batched fillStyle call)
    for (let side = -1; side <= 1; side += 2) {
      const tipX = cx + side * tipOffX;
      if (
        fillAffixDirectedSegmentNoStroke(
          g,
          cx + side * upperInOffX,
          upperY0,
          tipX,
          midY,
          side * uTxMag,
          uTy,
          fgW,
          0,
          sigilColor,
          sigilAlpha,
          clipBounds,
          pass2Styled,
        )
      ) {
        pass2Styled = true;
      }
      if (
        fillAffixDirectedSegmentNoStroke(
          g,
          tipX,
          midY,
          cx + side * lowerInOffX,
          lowerY1,
          side * lTxMag,
          lTy,
          fgW,
          0,
          sigilColor,
          sigilAlpha,
          clipBounds,
          pass2Styled,
        )
      ) {
        pass2Styled = true;
      }
    }
    return;
  }

  if (affixId === 'bastion') {
    // Twin 2-tier riveted heavy armor pauldrons (stepped shoulder plates + dark articulation seam)
    // Pass 1: Dark contour backing trapezoid per flank (1 batched fillStyle call)
    for (let side = -1; side <= 1; side += 2) {
      const ix = cx + side * inX;
      const ox = cx + side * outX;
      if (
        fillAffixQuadNoStroke(
          g,
          ix,
          topY,
          ox,
          topY + 1.0,
          ox,
          botY - 1.0,
          ix,
          botY,
          ASHLING_ELITE_BACKING_HEX,
          ASHLING_ELITE_BACKING_ALPHA,
          clipBounds,
          pass1Styled,
        )
      ) {
        pass1Styled = true;
      }
    }
    // Pass 2: Two-tier burnished gold armor plates inset inside backing (1 batched fillStyle call)
    for (let side = -1; side <= 1; side += 2) {
      const ix = cx + side * (inX + 1.0);
      const ox = cx + side * (outX - 1.0);
      // Upper pauldron crest
      if (
        fillAffixQuadNoStroke(
          g,
          ix,
          topY + 1.0,
          ox,
          topY + 1.8,
          ox,
          midY - 0.55,
          ix,
          midY - 0.55,
          sigilColor,
          sigilAlpha,
          clipBounds,
          pass2Styled,
        )
      ) {
        pass2Styled = true;
      }
      // Lower pauldron lame
      if (
        fillAffixQuadNoStroke(
          g,
          ix,
          midY + 0.55,
          ox,
          midY + 0.55,
          ox,
          botY - 1.8,
          ix,
          botY - 1.0,
          sigilColor,
          sigilAlpha,
          clipBounds,
          pass2Styled,
        )
      ) {
        pass2Styled = true;
      }
    }
    return;
  }

  if (affixId === 'fission') {
    // Twin stacked split-cell diamond nodes with crisp division cleft per flank
    const cellCenterOff = (inX + outX) * 0.5;
    const halfW = spanX * 0.42;
    const cellH = (botY - topY) * 0.42;
    const yUpper = topY + cellH * 0.5 + 0.5;
    const yLower = botY - cellH * 0.5 - 0.5;
    const backHalfW = halfW + 1.2;
    const backHalfH = cellH * 0.36 + 1.2;
    const fgHalfH = cellH * 0.36;

    // Pass 1: Dark contour backing (1 batched fillStyle call)
    for (let side = -1; side <= 1; side += 2) {
      const px = cx + side * cellCenterOff;
      if (
        fillAffixQuadNoStroke(
          g,
          px,
          yUpper - backHalfH,
          px + backHalfW,
          yUpper,
          px,
          yUpper + backHalfH,
          px - backHalfW,
          yUpper,
          ASHLING_ELITE_BACKING_HEX,
          ASHLING_ELITE_BACKING_ALPHA,
          clipBounds,
          pass1Styled,
        )
      ) {
        pass1Styled = true;
      }
      if (
        fillAffixQuadNoStroke(
          g,
          px,
          yLower - backHalfH,
          px + backHalfW,
          yLower,
          px,
          yLower + backHalfH,
          px - backHalfW,
          yLower,
          ASHLING_ELITE_BACKING_HEX,
          ASHLING_ELITE_BACKING_ALPHA,
          clipBounds,
          pass1Styled,
        )
      ) {
        pass1Styled = true;
      }
    }
    // Pass 2: Vivid violet-magenta split-cell diamond pairs (1 batched fillStyle call)
    for (let side = -1; side <= 1; side += 2) {
      const px = cx + side * cellCenterOff;
      if (
        fillAffixQuadNoStroke(
          g,
          px,
          yUpper - fgHalfH,
          px + halfW,
          yUpper,
          px,
          yUpper + fgHalfH,
          px - halfW,
          yUpper,
          sigilColor,
          sigilAlpha,
          clipBounds,
          pass2Styled,
        )
      ) {
        pass2Styled = true;
      }
      if (
        fillAffixQuadNoStroke(
          g,
          px,
          yLower - fgHalfH,
          px + halfW,
          yLower,
          px,
          yLower + fgHalfH,
          px - halfW,
          yLower,
          sigilColor,
          sigilAlpha,
          clipBounds,
          pass2Styled,
        )
      ) {
        pass2Styled = true;
      }
    }
    if (showFissionSplit) {
      drawFissionEliteImminentSplitTelegraph(
        g,
        cx,
        cy,
        r,
        flashEnabled,
        flashIntensity,
        safeTimeMs,
        clipBounds,
        reducedMotion,
      );
    }
    return;
  }

  // 'scorch-wake': Bold, hull-tucked twin swept vermilion flame-crest fins per outer flank
  // [AUD4-C2-03] Clears ELITE_BRACKET (1.1328r + 1.9), AEGIS_CLAMP (-0.44r - 1.73), and HP_BAR (-r - 7.5)
  // with >= 1.21px overhead HP-bar vertical gap across r = 10..24, >= 2.46px perpendicular altitude on
  // both fangs, >= 1.0px beveled backing, and outer |dx| <= r * 1.56 (including dark backing) for r >= 18.
  const backPad = 1.08;
  const fgIn = r * 1.1328 + 3.25 + Math.max(0, (r - 18) * 0.35);
  const fgOut = Math.max(fgIn + 2.65, r * 1.56 - 2.05);
  const scorchSpan = fgOut - fgIn;
  const sTopY = cy - r - 4.15;
  const sBotY = cy - r * 0.72 - 0.6;
  const sMidY = (sTopY + sBotY) * 0.5;
  const sHalfH = (sBotY - sTopY) * 0.5;
  const p0y = sBotY;
  const p1y = sMidY + 0.1;
  const p2y = sMidY + sHalfH * 0.38;
  const s0y = sMidY - 0.1;
  const s1y = sTopY;
  const s2y = sTopY + sHalfH * 0.4;
  const s1OffX = fgIn + scorchSpan * 0.04;
  const s2OffX = fgOut - scorchSpan * 0.04;
  // Pass 1: Outward edge-normal beveled-miter dark contour backing (1 batched fillStyle call)
  for (let side = -1; side <= 1; side += 2) {
    // Primary lower flame-crest
    if (
      fillExpandedAffixTriNoStroke(
        g,
        cx + side * fgIn,
        p0y,
        cx + side * fgIn,
        p1y,
        cx + side * fgOut,
        p2y,
        backPad,
        ASHLING_ELITE_BACKING_HEX,
        ASHLING_ELITE_BACKING_ALPHA,
        clipBounds,
        pass1Styled,
      )
    ) {
      pass1Styled = true;
    }
    // Secondary upper flame-crest
    if (
      fillExpandedAffixTriNoStroke(
        g,
        cx + side * fgIn,
        s0y,
        cx + side * s1OffX,
        s1y,
        cx + side * s2OffX,
        s2y,
        backPad,
        ASHLING_ELITE_BACKING_HEX,
        ASHLING_ELITE_BACKING_ALPHA,
        clipBounds,
        pass1Styled,
      )
    ) {
      pass1Styled = true;
    }
  }
  // Pass 2: Blazing vermilion flame-crest fins (1 batched fillStyle call)
  for (let side = -1; side <= 1; side += 2) {
    if (
      fillAffixTriNoStroke(
        g,
        cx + side * fgIn,
        p0y,
        cx + side * fgIn,
        p1y,
        cx + side * fgOut,
        p2y,
        sigilColor,
        sigilAlpha,
        clipBounds,
        pass2Styled,
      )
    ) {
      pass2Styled = true;
    }
    if (
      fillAffixTriNoStroke(
        g,
        cx + side * fgIn,
        s0y,
        cx + side * s1OffX,
        s1y,
        cx + side * s2OffX,
        s2y,
        sigilColor,
        sigilAlpha,
        clipBounds,
        pass2Styled,
      )
    ) {
      pass2Styled = true;
    }
  }
}

/**
 * [AUD3-C2-01] Subtle, zero-GC interior diegetic thermal-core pulse rendered on `scorch-wake`
 * elites once `asher.y >= nearDeathMinY` (560). Drawn strictly inside the hull center so it
 * never overlaps Bulwark/Law-2 crowns, HP/shield bars, or bilateral outer-shoulder affix sigils.
 * Emits 6 filled triangles (3 batched fillStyle passes: 0x0d1015@0.86 backing, vermilion outer
 * diamond, incandescent core diamond), zero strokePath, steady when Flash-OFF (`rawL <= 0.55`),
 * strictly monotonic across Flash tiers, and calm 1.5 Hz pulse (`|ΔL| < 0.04`).
 */
export function drawScorchWakeNearDeathCorePulse(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  flashEnabled: boolean,
  flashIntensity: number,
  timeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
    return;
  }
  const effFlash = resolveEffectiveFlash(flashEnabled, flashIntensity);
  const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(safeTimeMs * 0.001 * TWO_PI * SCORCH_WAKE_NEAR_ZONE_PULSE_HZ)
      : 0;
  const pulseScale = 1 + 0.08 * pulse01 * effFlash;
  // [35O-F2] Shift upward to the mid-dorsal corridor (cy - 0.21r) and bound compact (r <= 12)
  // outer radius so E9 #5 cinder-dart-scorch-wake (r = 11) retains >= 0.5px clearance from BOTH
  // forward headlight eyes (cy + 1.74 / swarm_lod cy + 2.20) & rear thruster (cy - 6.38) at Flash=1.0 peak,
  // while keeping >= 1.0px perpendicular dark backing contour (1.42 / sqrt(2) = 1.004px).
  const isCompact = r <= 12;
  const coreCy = cy - r * 0.21;
  const baseOuterR = isCompact
    ? Math.min(1.95, Math.max(1.25, r * 0.178))
    : Math.min(r * 0.28, Math.max(2.6, r * 0.22));
  const outerR = baseOuterR * pulseScale;
  const backR = outerR + 1.42;
  if (clipBounds !== undefined) {
    if (hasInvalidClipBounds(clipBounds)) {
      return;
    }
    if (
      cx + backR <= clipBounds.minX ||
      cx - backR >= clipBounds.maxX ||
      coreCy + backR <= clipBounds.minY ||
      coreCy - backR >= clipBounds.maxY
    ) {
      return;
    }
  }
  const innerR = outerR * 0.5;
  const outerColor =
    effFlash > 0
      ? lerpColorHex(SCORCH_WAKE_NEAR_ZONE_STEADY_HEX, SCORCH_WAKE_NEAR_ZONE_FLASH_HEX, effFlash)
      : SCORCH_WAKE_NEAR_ZONE_STEADY_HEX;
  const outerAlpha = clamp(0.9 + (0.04 + 0.05 * pulse01) * effFlash, 0.9, 0.99);
  const coreColor =
    effFlash > 0
      ? lerpColorHex(
          SCORCH_WAKE_NEAR_ZONE_CORE_STEADY_HEX,
          SCORCH_WAKE_NEAR_ZONE_CORE_FLASH_HEX,
          effFlash,
        )
      : SCORCH_WAKE_NEAR_ZONE_CORE_STEADY_HEX;
  const coreAlpha = clamp(0.92 + (0.04 + 0.04 * pulse01) * effFlash, 0.92, 1);

  // [35AZ · a37a479b NEW-4] Use lazy clip-guarded fillStyledQuadFast per diamond so partial clips emit 0 orphan fillStyle
  fillStyledQuadFast(
    g,
    cx,
    coreCy - backR,
    cx + backR,
    coreCy,
    cx,
    coreCy + backR,
    cx - backR,
    coreCy,
    0x0d1015,
    0.86,
    clipBounds,
    false,
  );
  fillStyledQuadFast(
    g,
    cx,
    coreCy - outerR,
    cx + outerR,
    coreCy,
    cx,
    coreCy + outerR,
    cx - outerR,
    coreCy,
    outerColor,
    outerAlpha,
    clipBounds,
    false,
  );
  fillStyledQuadFast(
    g,
    cx,
    coreCy - innerR,
    cx + innerR,
    coreCy,
    cx,
    coreCy + innerR,
    cx - innerR,
    coreCy,
    coreColor,
    coreAlpha,
    clipBounds,
    false,
  );
}
