import type Phaser from 'phaser';
import {
  type CachedWebGLTextGeometry,
  type PhaserTextInternal,
  type WebGLRendererLike,
  type WebGLTextureLike,
  applyCachedEntryGeometry,
  isDestroyedText,
  isEligibleWebGLText,
  syncFrameDimensionsToCanvas,
} from './cachedWebGLText';
import {
  DEFAULT_FEEL_CONFIG,
  MAX_DAMAGE_NUMBERS_ACTIVE,
  MAX_SAFE_VISUAL_TIME_MS,
  clamp01,
  resolveSafeIntensity01,
  sanitizeCooldownDtMs,
} from './config';
import type { DamageNumberItem, DamageNumberTier, PendingImpactSlash } from './damageNumbers';
import {
  installFastWebGLGraphicsBatch,
  tryFillConvexPolyFanFastBatch,
  tryFillQuadFastBatch,
} from './fastGraphicsBatch';
import { PALETTE } from './palette';

// Phaser 3.90 CONST.WEBGL === 2 (verified against node_modules/phaser/src/const.js).
// Keep `import type Phaser` type-only so Node unit tests without vi.mock('phaser')
// and the render-audio bundle stay free of runtime Phaser imports.
const PHASER_WEBGL_RENDERER_TYPE = 2;

function isWebGLRendererScene(scene: Phaser.Scene): boolean {
  const sceneLike = scene as unknown as {
    readonly game?: { readonly renderer?: { readonly type?: unknown } };
    readonly sys?: { readonly game?: { readonly renderer?: { readonly type?: unknown } } };
  };
  const rendererType = sceneLike.game?.renderer?.type ?? sceneLike.sys?.game?.renderer?.type;
  return typeof rendererType === 'number' && rendererType === PHASER_WEBGL_RENDERER_TYPE;
}

/** WCAG 2.1 SC 2.3.1 refractory cooldown (340 ms => <= 2.94 Hz < 3.0 Hz) for transient impact slashes & normal baselines. */
export const DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS = 340;

function tickRenderBrightCooldown(cd: number, frameDt: number): number {
  if (!Number.isFinite(cd) || cd < 0) {
    return DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
  }
  const clamped = cd > DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS ? DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS : cd;
  if (frameDt <= 0 || clamped <= 0) {
    return clamped === 0 ? 0 : clamped;
  }
  const next = clamped - frameDt;
  return next <= 0 ? 0 : next;
}

const DAMAGE_TAIL_FADE_START_NORMAL = DEFAULT_FEEL_CONFIG.damageNumbers.fadeOutStartRatio;
const DAMAGE_TAIL_FADE_START_CRIT = clamp01(DAMAGE_TAIL_FADE_START_NORMAL + 0.03);
const DAMAGE_TAIL_FADE_EXTRA_EXP_NON_CRIT = 0.44;
const DAMAGE_TAIL_FADE_EXTRA_EXP_CRIT = 0.85;
const DAMAGE_TAIL_FADE_CUTOFF_ALPHA = 0.312;
const DAMAGE_TAIL_FADE_CUTOFF_ALPHA_CRIT = 0.32;
const CRIT_PLATE_INTERIOR_FADE_END_ALPHA = 0.65;
const CRIT_PLATE_INTERIOR_FADE_START_ALPHA = 0.75;

/**
 * Decouples the heavy solid crit-plate interior slab (~95x42px obsidian fill +
 * solid dark backing + interior energy bar) from the crisp stroked gold digits
 * and chamfered perimeter frame during the fadeout tail. Holds full `1` for
 * `alpha >= 0.75` (exact hold-window parity), dissolves smoothly across
 * `(0.65, 0.75)`, and snaps cleanly to `0` for `alpha <= 0.65` so the entire
 * `0.32..0.65` fade window renders with zero muddy dark-brown filled box over
 * asphalt/reticle while preserving strict 2-Pass hollow framing until 0.32.
 */
export function resolveCritPlateInteriorFillScale(alpha: number): number {
  const safeAlpha = clamp01(finiteOr(alpha, 1));
  if (safeAlpha >= CRIT_PLATE_INTERIOR_FADE_START_ALPHA) {
    return 1;
  }
  if (safeAlpha <= CRIT_PLATE_INTERIOR_FADE_END_ALPHA) {
    return 0;
  }
  const t =
    (safeAlpha - CRIT_PLATE_INTERIOR_FADE_END_ALPHA) /
    (CRIT_PLATE_INTERIOR_FADE_START_ALPHA - CRIT_PLATE_INTERIOR_FADE_END_ALPHA);
  return t * t;
}

/**
 * Computes the concave `#0E1116` dark backing alpha behind the protruding `'暴击'` tab.
 * Preserves exact `0.90` peak parity at `alpha = 1` while holding firmer tail opacity
 * (`0.90 * sqrt(alpha)`) across `[0.32, 1)` to cut bright tracer/lane-line bleed-through
 * and keep `'暴击'` halo contrast >= 3.0:1 even directly over white tracer cores.
 */
export function resolveCritTabBackingAlpha(alpha: number): number {
  if (!Number.isFinite(alpha) || alpha <= 0) {
    return 0;
  }
  const safeAlpha = alpha >= 1 ? 1 : alpha;
  return 0.9 * Math.sqrt(safeAlpha);
}

function hasValidWebGLTexture(
  tex: WebGLTextureLike | null | undefined,
): tex is WebGLTextureLike {
  return tex != null && tex.webGLTexture != null;
}

/**
 * Shapes combat damage-number tail alpha strictly within the final fadeout tail
 * (`progress > fadeStart`), using a crisp `1.44` power and `0.312` snap cutoff for
 * non-crit popups (lifting `580/680` glance opacity while vanishing muddy `0.26..0.31` ghosts)
 * and preserving `1.85` power with `0.32` cutoff for crit plates/tabs.
 * Hold-window (`progress <= fadeStart`) and non-aging synthetic items preserve linear `rawAlpha`.
 */
export function resolveCrispDamageNumberAlpha(
  rawAlpha: number,
  ageMs: number,
  lifetimeMs: number,
  tier: DamageNumberTier,
): number {
  const safeAlpha = clamp01(finiteOr(rawAlpha, 1));
  if (!(safeAlpha > 0)) {
    return 0;
  }
  const safeAge = finiteOr(ageMs, 0);
  const safeLife = finiteOr(lifetimeMs, 0);
  if (!(safeLife > 0) || !(safeAge > 0)) {
    return safeAlpha;
  }
  const fadeStart = tier === 'crit' ? DAMAGE_TAIL_FADE_START_CRIT : DAMAGE_TAIL_FADE_START_NORMAL;
  const progress = clamp01(safeAge / safeLife);
  if (progress <= fadeStart || fadeStart >= 1) {
    return safeAlpha;
  }
  const tailT = clamp01((progress - fadeStart) / (1 - fadeStart));
  const extraExp =
    tier === 'crit' ? DAMAGE_TAIL_FADE_EXTRA_EXP_CRIT : DAMAGE_TAIL_FADE_EXTRA_EXP_NON_CRIT;
  const shaped = safeAlpha * Math.pow(1 - tailT, extraExp);
  const cutoff = tier === 'crit' ? DAMAGE_TAIL_FADE_CUTOFF_ALPHA_CRIT : DAMAGE_TAIL_FADE_CUTOFF_ALPHA;
  return shaped < cutoff ? 0 : clamp01(shaped);
}

const NUMBER_FONT_FAMILY =
  '"Bahnschrift", "DIN Alternate", "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';

const TIER_RENDER_ORDER: readonly DamageNumberTier[] = ['armored', 'normal', 'crit'];
const TIER_OVERFLOW_ORDER: readonly DamageNumberTier[] = ['crit', 'normal', 'armored'];
const EMPTY_SLASHES: readonly PendingImpactSlash[] = Object.freeze([]);

function parseHexColor(hex: string): number {
  const normalized = hex.startsWith('#') ? hex.slice(1) : hex;
  const parsed = Number.parseInt(normalized, 16);
  return Number.isFinite(parsed) ? parsed : 0xffffff;
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

const COLOR_CRIT_PLATE_BG = parseHexColor(PALETTE.damageNumber.critPlateBg);
const COLOR_CRIT_GOLD = parseHexColor(PALETTE.damageNumber.critGold);
const COLOR_CRIT_ACCENT = parseHexColor(PALETTE.damageNumber.critAccent);
const COLOR_CRIT_SPARK_CORE = parseHexColor(PALETTE.damageNumber.crit);
const COLOR_ARMORED_TICK = parseHexColor(PALETTE.damageNumber.armoredTick);
const COLOR_NORMAL_FILL = parseHexColor(PALETTE.damageNumber.normal);
const COLOR_STROKE = parseHexColor(PALETTE.damageNumber.stroke);

const CRIT_TEXT_SHADOW: Readonly<Phaser.Types.GameObjects.Text.TextShadow> = Object.freeze({
  offsetX: 0,
  offsetY: 2.5,
  color: PALETTE.damageNumber.critShadow,
  blur: 0,
  stroke: true,
  fill: true,
});

const ARMORED_TEXT_SHADOW: Readonly<Phaser.Types.GameObjects.Text.TextShadow> = Object.freeze({
  offsetX: 0,
  offsetY: 2,
  color: PALETTE.damageNumber.stroke,
  blur: 0,
  stroke: true,
  fill: true,
});

const DEFAULT_TEXT_SHADOW: Readonly<Phaser.Types.GameObjects.Text.TextShadow> = Object.freeze({
  offsetX: 0,
  offsetY: 0,
  color: PALETTE.damageNumber.stroke,
  blur: 0,
  stroke: false,
  fill: false,
});

const FONT_SIZE_PX_CACHE = new Map<number, string>();
for (let px = 8; px <= 48; px += 1) {
  FONT_SIZE_PX_CACHE.set(px, `${px}px`);
}

function resolveFontSizeStr(fontSizePx: number): string {
  let cached = FONT_SIZE_PX_CACHE.get(fontSizePx);
  if (cached === undefined) {
    cached = `${fontSizePx}px`;
    if (FONT_SIZE_PX_CACHE.size < 128) {
      FONT_SIZE_PX_CACHE.set(fontSizePx, cached);
    }
  }
  return cached;
}

type TierIndex = 0 | 1 | 2;
type BaseGfxPass = 'both' | 'backing' | 'foreground';

const BASE_OP_SLASH = 0;
const BASE_OP_ARMORED = 1;
const BASE_OP_BASELINE = 2;
const BASE_OP_STRIDE = 7;
const CRIT_OP_STRIDE = 6;

function tierToIndex(tier: DamageNumberTier): TierIndex {
  return tier === 'crit' ? 2 : tier === 'armored' ? 1 : 0;
}

interface SharedDamageGlyphEntry extends CachedWebGLTextGeometry {
  readonly key: string;
  readonly glTexture: WebGLTextureLike;
  readonly expectedWebGLTexture: unknown;
  pinCount: number;
}

const MAX_SHARED_GLYPH_ENTRIES = 96;
const MAX_RECYCLABLE_GL_TEXTURES = 16;
const RESTORE_WEBGL_EVENT = 'restorewebgl';

interface PooledMainText {
  readonly obj: Phaser.GameObjects.Text;
  readonly stylePayload: Phaser.Types.GameObjects.Text.TextStyle;
  boundItemId: number | null;
  seenGen: number;
  pendingTier: TierIndex;
  text: string;
  lastTier: TierIndex;
  lastFontSizePx: number;
  color: string;
  strokeColor: string;
  depth: number;
  appliedResolution: number;
  visible: boolean;
  lastX: number;
  lastY: number;
  lastRotation: number;
  lastScale: number;
  lastAlpha: number;
  lastAgeMs: number;
  lastUsedSeq: number;
  reuseCount: number;
  brightBaseline: boolean;
  baselineEvaluated: boolean;
  sharedGlyphEntry: SharedDamageGlyphEntry | null;
  detachedFromShared: boolean;
  styleSynced: boolean;
  renderedInPassGen: number;
}

type CritBadgeDisplayObj = Phaser.GameObjects.Text | Phaser.GameObjects.Image;

interface PooledCritBadge {
  readonly obj: CritBadgeDisplayObj;
  readonly isBakedImage: boolean;
  boundItemId: number | null;
  seenGen: number;
  appliedResolution: number;
  visible: boolean;
  lastX: number;
  lastY: number;
  lastRotation: number;
  lastScale: number;
  lastAlpha: number;
}

function setPhaserTextResolutionFieldsOnly(
  obj: Phaser.GameObjects.Text,
  resolution: number,
): void {
  const styleRef = obj.style as unknown as { resolution?: number } | undefined;
  if (styleRef) {
    styleRef.resolution = resolution;
  }
  const frameSource = (obj as unknown as { frame?: { source?: { resolution: number } } }).frame?.source;
  if (frameSource) {
    frameSource.resolution = resolution;
  }
}

const CRIT_BADGE_LOGICAL_W = 34;
const CRIT_BADGE_LOGICAL_H = 16;
const CRIT_BADGE_TEX_PREFIX = 'ashtide-crit-badge-r';
const MAX_TIER_METRICS_CACHE_ENTRIES = 64;

interface BakedCritBadgeResult {
  readonly key: string;
  readonly created: boolean;
}

function ensureBakedCritBadgeTexture(
  scene: Phaser.Scene,
  resolution: number,
): BakedCritBadgeResult | null {
  const textures = scene.textures as
    | {
        exists?: (key: string) => boolean;
        createCanvas?: (
          key: string,
          width: number,
          height: number,
        ) => { getContext?: () => CanvasRenderingContext2D | null; refresh?: () => void } | null;
        remove?: (key: string) => unknown;
      }
    | undefined;
  const add = scene.add as { image?: Phaser.GameObjects.GameObjectFactory['image'] } | undefined;
  if (
    !textures ||
    typeof textures.createCanvas !== 'function' ||
    typeof textures.exists !== 'function' ||
    !add ||
    typeof add.image !== 'function'
  ) {
    return null;
  }
  const key = `${CRIT_BADGE_TEX_PREFIX}${resolution}`;
  if (textures.exists(key)) {
    return { key, created: false };
  }
  const canvasTex = textures.createCanvas(
    key,
    Math.max(1, Math.round(CRIT_BADGE_LOGICAL_W * resolution)),
    Math.max(1, Math.round(CRIT_BADGE_LOGICAL_H * resolution)),
  );
  const ctx = canvasTex?.getContext?.();
  if (!ctx) {
    if (typeof textures.remove === 'function' && textures.exists(key)) {
      textures.remove(key);
    }
    return null;
  }
  const centerX = CRIT_BADGE_LOGICAL_W * resolution * 0.5;
  const centerY = CRIT_BADGE_LOGICAL_H * resolution * 0.52;
  ctx.clearRect(0, 0, CRIT_BADGE_LOGICAL_W * resolution, CRIT_BADGE_LOGICAL_H * resolution);
  ctx.font = `bold ${11 * resolution}px ${NUMBER_FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (typeof ctx.strokeText === 'function') {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.strokeStyle = PALETTE.damageNumber.crit;
    ctx.lineWidth = Math.max(1.6, 1.6 * resolution);
    ctx.strokeText('暴击', centerX, centerY);
  }
  ctx.fillStyle = PALETTE.damageNumber.critPlateBg;
  ctx.fillText('暴击', centerX, centerY);
  canvasTex?.refresh?.();
  return { key, created: true };
}

function syncPhaserTextResolution(obj: Phaser.GameObjects.Text, resolution: number): void {
  if (typeof obj.setResolution === 'function') {
    obj.setResolution(resolution);
  }
  // Phaser 3.90 TextStyle.setResolution skips frame.source.resolution, causing 2x oversized text in Canvas fallback
  const frameSource = (obj as unknown as { frame?: { source?: { resolution: number } } }).frame?.source;
  if (frameSource) {
    frameSource.resolution = resolution;
  }
}

function readTextMetrics(
  obj: Phaser.GameObjects.Text,
): Phaser.Types.GameObjects.Text.TextMetrics | undefined {
  let raw: Phaser.Types.GameObjects.Text.TextMetrics | null | undefined;
  if (typeof obj.style?.getTextMetrics === 'function') {
    raw = obj.style.getTextMetrics();
  } else if (typeof obj.getTextMetrics === 'function') {
    raw = obj.getTextMetrics();
  }
  return raw != null && Number.isFinite(raw.fontSize) && raw.fontSize > 0 ? raw : undefined;
}

interface Point2D {
  x: number;
  y: number;
}

const MAX_SAFE_CENTER_COORD = 1_000_000;
const MAX_SAFE_DRAW_COORD = 1_010_000;
const FAST_BATCH_MAX_COORD = 65_536;
const MIN_POLY_AREA2 = 1e-6;
const FAN_PROJ_SCRATCH = new Float64Array(16);

function isSafeCenterCoord(v: number): boolean {
  return Math.abs(v) <= MAX_SAFE_CENTER_COORD;
}

function isSafeCoord(v: number): boolean {
  return Math.abs(v) <= MAX_SAFE_DRAW_COORD;
}

function triArea2(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  return Math.abs((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0));
}

function isValidWebGLTri(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): boolean {
  if (!(triArea2(x0, y0, x1, y1, x2, y2) > MIN_POLY_AREA2)) {
    return false;
  }
  if (
    Math.abs(x0) <= FAST_BATCH_MAX_COORD &&
    Math.abs(y0) <= FAST_BATCH_MAX_COORD &&
    Math.abs(x1) <= FAST_BATCH_MAX_COORD &&
    Math.abs(y1) <= FAST_BATCH_MAX_COORD &&
    Math.abs(x2) <= FAST_BATCH_MAX_COORD &&
    Math.abs(y2) <= FAST_BATCH_MAX_COORD
  ) {
    const fx0 = Math.fround(x0);
    const fy0 = Math.fround(y0);
    return (
      triArea2(fx0, fy0, Math.fround(x1), Math.fround(y1), Math.fround(x2), Math.fround(y2)) >
      MIN_POLY_AREA2
    );
  }
  return true;
}

function hasCanvas2DPath(g: Phaser.GameObjects.Graphics): boolean {
  return (
    typeof g.beginPath === 'function' &&
    typeof g.moveTo === 'function' &&
    typeof g.lineTo === 'function'
  );
}

function projectLocal(
  cx: number,
  cy: number,
  lx: number,
  ly: number,
  cos: number,
  sin: number,
  scale: number,
  out: Point2D,
): Point2D {
  const sx = lx * scale;
  const sy = ly * scale;
  out.x = cx + sx * cos - sy * sin;
  out.y = cy + sx * sin + sy * cos;
  return out;
}

function writeChamferedOctagon(
  buf: Float64Array,
  halfW: number,
  halfH: number,
  cSmall: number,
  cBig: number,
): void {
  buf[0] = -halfW + cSmall;
  buf[1] = -halfH;
  buf[2] = halfW - cBig;
  buf[3] = -halfH;
  buf[4] = halfW;
  buf[5] = -halfH + cBig;
  buf[6] = halfW;
  buf[7] = halfH - cSmall;
  buf[8] = halfW - cSmall;
  buf[9] = halfH;
  buf[10] = -halfW + cBig;
  buf[11] = halfH;
  buf[12] = -halfW;
  buf[13] = halfH - cBig;
  buf[14] = -halfW;
  buf[15] = -halfH + cSmall;
}

function projectLocalRing(
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  scale: number,
  coords: Float64Array,
  vertexCount: number,
  out: Float64Array,
): boolean {
  if (
    vertexCount < 3 ||
    vertexCount * 2 > coords.length ||
    vertexCount * 2 > out.length ||
    !isSafeCenterCoord(cx) ||
    !isSafeCenterCoord(cy) ||
    !Number.isFinite(cos) ||
    !Number.isFinite(sin) ||
    !(scale > 0) ||
    !Number.isFinite(scale)
  ) {
    return false;
  }
  for (let i = 0; i < vertexCount; i += 1) {
    const lx = coords[i * 2]!;
    const ly = coords[i * 2 + 1]!;
    const sx = lx * scale;
    const sy = ly * scale;
    const px = cx + sx * cos - sy * sin;
    const py = cy + sx * sin + sy * cos;
    if (!isSafeCoord(px) || !isSafeCoord(py)) {
      return false;
    }
    out[i * 2] = px;
    out[i * 2 + 1] = py;
  }
  const p0x = out[0]!;
  const p0y = out[1]!;
  let area2 = 0;
  for (let i = 1; i < vertexCount - 1; i += 1) {
    area2 +=
      (out[i * 2]! - p0x) * (out[(i + 1) * 2 + 1]! - p0y) -
      (out[i * 2 + 1]! - p0y) * (out[(i + 1) * 2]! - p0x);
  }
  return Math.abs(area2) > MIN_POLY_AREA2;
}

function emitQuadFastOrFallback(
  g: Phaser.GameObjects.Graphics,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  if (!tryFillQuadFastBatch(g, x0, y0, x1, y1, x2, y2, x3, y3)) {
    g.fillTriangle(x0, y0, x1, y1, x2, y2);
    g.fillTriangle(x0, y0, x2, y2, x3, y3);
  }
}

function traceProjectedPoly(
  g: Phaser.GameObjects.Graphics,
  verts: Float64Array,
  vertexCount: number,
): void {
  g.beginPath();
  g.moveTo(verts[0]!, verts[1]!);
  for (let i = 1; i < vertexCount; i += 1) {
    g.lineTo(verts[i * 2]!, verts[i * 2 + 1]!);
  }
  if (typeof g.closePath === 'function') {
    g.closePath();
  }
}

function fillProjectedConvexPoly(
  g: Phaser.GameObjects.Graphics,
  verts: Float64Array,
  vertexCount: number,
  color: number,
  alpha: number,
): boolean {
  if (
    !g ||
    typeof g !== 'object' ||
    typeof g.fillStyle !== 'function' ||
    !Number.isFinite(color) ||
    !(alpha > 0) ||
    !Number.isFinite(alpha)
  ) {
    return false;
  }
  if (typeof g.fillTriangle === 'function') {
    const p0x = verts[0]!;
    const p0y = verts[1]!;
    for (let i = 1; i < vertexCount - 1; i += 1) {
      if (
        !isValidWebGLTri(
          p0x,
          p0y,
          verts[i * 2]!,
          verts[i * 2 + 1]!,
          verts[(i + 1) * 2]!,
          verts[(i + 1) * 2 + 1]!,
        )
      ) {
        return false;
      }
    }
    g.fillStyle(color, alpha);
    if (!tryFillConvexPolyFanFastBatch(g, verts, vertexCount)) {
      for (let i = 1; i < vertexCount - 1; i += 1) {
        g.fillTriangle(
          p0x,
          p0y,
          verts[i * 2]!,
          verts[i * 2 + 1]!,
          verts[(i + 1) * 2]!,
          verts[(i + 1) * 2 + 1]!,
        );
      }
    }
    return true;
  }
  if (!hasCanvas2DPath(g) || typeof g.fillPath !== 'function') {
    return false;
  }
  g.fillStyle(color, alpha);
  traceProjectedPoly(g, verts, vertexCount);
  g.fillPath();
  return true;
}

function fillFlatPolyFan(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  scale: number,
  coords: Float64Array,
  vertexCount: number,
  color: number,
  alpha: number,
  projOut: Float64Array = FAN_PROJ_SCRATCH,
): boolean {
  return (
    projectLocalRing(cx, cy, cos, sin, scale, coords, vertexCount, projOut) &&
    fillProjectedConvexPoly(g, projOut, vertexCount, color, alpha)
  );
}

function strokeFlatPoly(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  scale: number,
  coords: Float64Array,
  vertexCount: number,
  lineWidth: number,
  color: number,
  alpha: number,
): boolean {
  if (
    !g ||
    typeof g !== 'object' ||
    typeof g.lineStyle !== 'function' ||
    !hasCanvas2DPath(g) ||
    typeof g.strokePath !== 'function' ||
    !(lineWidth > 0) ||
    !Number.isFinite(lineWidth) ||
    !Number.isFinite(color) ||
    !(alpha > 0) ||
    !Number.isFinite(alpha) ||
    !projectLocalRing(cx, cy, cos, sin, scale, coords, vertexCount, FAN_PROJ_SCRATCH)
  ) {
    return false;
  }
  g.lineStyle(lineWidth, color, alpha);
  traceProjectedPoly(g, FAN_PROJ_SCRATCH, vertexCount);
  g.strokePath();
  return true;
}

function strokeOpenTopClippedPoly(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  scale: number,
  coords: Float64Array,
  vertexCount: number,
  edge0StartU: number,
  lineWidth: number,
  color: number,
  alpha: number,
): boolean {
  if (
    !g ||
    typeof g !== 'object' ||
    typeof g.lineStyle !== 'function' ||
    !hasCanvas2DPath(g) ||
    typeof g.strokePath !== 'function' ||
    !(lineWidth > 0) ||
    !Number.isFinite(lineWidth) ||
    !Number.isFinite(color) ||
    !(alpha > 0) ||
    !Number.isFinite(alpha) ||
    !projectLocalRing(cx, cy, cos, sin, scale, coords, vertexCount, FAN_PROJ_SCRATCH)
  ) {
    return false;
  }
  const verts = FAN_PROJ_SCRATCH;
  const u = Number.isFinite(edge0StartU) ? Math.min(0.95, clamp01(edge0StartU)) : 0;
  const startX = verts[0]! + (verts[2]! - verts[0]!) * u;
  const startY = verts[1]! + (verts[3]! - verts[1]!) * u;
  if (!isSafeCoord(startX) || !isSafeCoord(startY)) {
    return false;
  }
  g.lineStyle(lineWidth, color, alpha);
  g.beginPath();
  g.moveTo(startX, startY);
  for (let i = 1; i < vertexCount; i += 1) {
    g.lineTo(verts[i * 2]!, verts[i * 2 + 1]!);
  }
  g.lineTo(verts[0]!, verts[1]!);
  g.strokePath();
  return true;
}

function tryEmitThickSegment(
  g: Phaser.GameObjects.Graphics,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: number,
  alpha: number,
  styled: boolean,
): boolean {
  if (
    !g ||
    typeof g !== 'object' ||
    !(width > 0) ||
    !Number.isFinite(width) ||
    !Number.isFinite(color) ||
    !(alpha > 0) ||
    !Number.isFinite(alpha)
  ) {
    return styled;
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (!(lenSq > 1e-9) || !Number.isFinite(lenSq)) {
    return styled;
  }
  const len = Math.sqrt(lenSq);
  if (!(len * width > MIN_POLY_AREA2)) {
    return styled;
  }
  const invLen = (width * 0.5) / len;
  const nx = -dy * invLen;
  const ny = dx * invLen;
  const anx = Math.abs(nx);
  const any = Math.abs(ny);
  if (
    !(Math.abs(x0) + anx <= MAX_SAFE_DRAW_COORD) ||
    !(Math.abs(y0) + any <= MAX_SAFE_DRAW_COORD) ||
    !(Math.abs(x1) + anx <= MAX_SAFE_DRAW_COORD) ||
    !(Math.abs(y1) + any <= MAX_SAFE_DRAW_COORD)
  ) {
    return styled;
  }
  if (typeof g.fillTriangle === 'function') {
    const ax = x0 + nx;
    const ay = y0 + ny;
    const bx = x1 + nx;
    const by = y1 + ny;
    const cx = x1 - nx;
    const cy = y1 - ny;
    const dx2 = x0 - nx;
    const dy2 = y0 - ny;
    if (
      !isValidWebGLTri(ax, ay, bx, by, cx, cy) ||
      !isValidWebGLTri(ax, ay, cx, cy, dx2, dy2)
    ) {
      return styled;
    }
    if (!styled) {
      if (typeof g.fillStyle !== 'function') {
        return false;
      }
      g.fillStyle(color, alpha);
    }
    emitQuadFastOrFallback(g, ax, ay, bx, by, cx, cy, dx2, dy2);
    return true;
  }
  if (typeof g.lineStyle !== 'function' || !hasCanvas2DPath(g) || typeof g.strokePath !== 'function') {
    return styled;
  }
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.strokePath();
  return true;
}

function fillThickSegment(
  g: Phaser.GameObjects.Graphics,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: number,
  alpha: number,
): void {
  tryEmitThickSegment(g, x0, y0, x1, y1, width, color, alpha, false);
}

export class PhaserDamageNumberRenderer {
  // Strict Z-order matching canvasRenderer:
  // baseGfx (36: X-slashes, armored //, normal baseline) -> non-crit texts (37)
  // -> critGfx (38: compact chamfered crit plates & tab fills) -> crit texts & '暴击' badges (39)
  private readonly scene: Phaser.Scene;
  private readonly baseGfx: Phaser.GameObjects.Graphics;
  private readonly critGfx: Phaser.GameObjects.Graphics;
  private readonly mainTexts: PooledMainText[];
  private readonly critBadges: PooledCritBadge[];
  private readonly mainSlotById = new Map<number, number>();
  private readonly badgeSlotById = new Map<number, number>();
  private readonly slashDecisionIds: Float64Array;
  private readonly slashDecisionBright: Uint8Array;
  private readonly slashDecisionSeenGen: Uint32Array;
  private slashDecisionCount = 0;
  private slashDecisionCursor = 0;
  private baseOpKinds: Uint8Array;
  private baseOpData: Float64Array;
  private baseOpCount = 0;
  private critOpItems: Array<DamageNumberItem | undefined>;
  private critOpBadges: Array<PooledCritBadge | undefined>;
  private critOpMainSlots: Array<PooledMainText | undefined>;
  private critOpData: Float64Array;
  private critOpCount = 0;
  private renderFrameGen = 0;
  private mainSlotUseSeq = 0;
  private globalBrightCdMs = 0;
  private pendingExternalBrightCdMs = 0;
  private globalBrightBurstOpenedThisFrame = false;
  private critSlashBrightCdMs = 0;
  private normalBaselineBrightCdMs = 0;
  private lastSceneTimeNow = Number.NaN;
  private readonly metricsCacheByTier: readonly [
    Map<number, Phaser.Types.GameObjects.Text.TextMetrics>,
    Map<number, Phaser.Types.GameObjects.Text.TextMetrics>,
    Map<number, Phaser.Types.GameObjects.Text.TextMetrics>,
  ] = [new Map(), new Map(), new Map()];
  private readonly capacity: number;
  private textResolution: number;
  private bakedBadgeTexKey: string | null = null;
  private bakedBadgeTexRes: number;
  private sharedBadgeMetrics: Phaser.Types.GameObjects.Text.TextMetrics | undefined;
  private readonly ptA: Point2D = { x: 0, y: 0 };
  private readonly ptB: Point2D = { x: 0, y: 0 };
  private readonly ptScratch: Point2D = { x: 0, y: 0 };
  private readonly ptTextOut: Point2D = { x: 0, y: 0 };
  private readonly polyScratch = new Float64Array(16);
  private readonly projScratch = new Float64Array(16);
  private readonly innerProjScratch = new Float64Array(16);
  private readonly ownedCritBadgeKeys = new Set<string>();
  private readonly sharedGlyphEntries = new Map<string, SharedDamageGlyphEntry>();
  private readonly ownedSharedGlyphTextures = new Set<WebGLTextureLike>();
  private readonly freeSharedGlyphTextures: WebGLTextureLike[] = [];
  private sharedGlyphRenderer: WebGLRendererLike | null = null;
  private sharedGlyphResolution = 0;
  private onSharedGlyphRestoreWebGL: (() => void) | null = null;
  private invalidatingSharedGlyphCacheMidPass = false;
  private inRenderPass2 = false;
  private destroyed = false;

  constructor(
    scene: Phaser.Scene,
    capacity = DEFAULT_FEEL_CONFIG.damageNumbers.maxActive,
    textResolution = 2,
    initialPrewarmCount?: number,
  ) {
    this.scene = scene;
    this.capacity = Math.max(
      1,
      Math.min(MAX_DAMAGE_NUMBERS_ACTIVE, Math.floor(Number.isFinite(capacity) ? capacity : 64)),
    );
    const slashDecisionCap = Math.max(64, this.capacity * 2);
    this.slashDecisionIds = new Float64Array(slashDecisionCap).fill(-1);
    this.slashDecisionBright = new Uint8Array(slashDecisionCap);
    this.slashDecisionSeenGen = new Uint32Array(slashDecisionCap);
    this.baseOpKinds = new Uint8Array(slashDecisionCap);
    this.baseOpData = new Float64Array(slashDecisionCap * BASE_OP_STRIDE);
    const critOpCap = Math.max(16, this.capacity);
    this.critOpItems = new Array<DamageNumberItem | undefined>(critOpCap);
    this.critOpBadges = new Array<PooledCritBadge | undefined>(critOpCap);
    this.critOpMainSlots = new Array<PooledMainText | undefined>(critOpCap);
    this.critOpData = new Float64Array(critOpCap * CRIT_OP_STRIDE);
    this.textResolution = Math.max(
      1,
      Math.min(4, Math.round(Number.isFinite(textResolution) ? textResolution : 2)),
    );
    const resolvedPrewarm =
      initialPrewarmCount === undefined
        ? this.capacity
        : Number.isFinite(initialPrewarmCount)
          ? initialPrewarmCount
          : this.capacity;
    const prewarmCount = Math.max(0, Math.min(this.capacity, Math.floor(resolvedPrewarm)));
    this.bakedBadgeTexRes = this.textResolution;
    this.mainTexts = [];
    this.critBadges = [];

    try {
      const baseGfx = scene.add.graphics();
      this.baseGfx = baseGfx;
      if (typeof baseGfx?.setDepth === 'function') {
        baseGfx.setDepth(36);
      }
      const critGfx = scene.add.graphics();
      this.critGfx = critGfx;
      if (typeof critGfx?.setDepth === 'function') {
        critGfx.setDepth(38);
      }
      this.installFastGraphicsOnWebGL();
      const bakedBadge = ensureBakedCritBadgeTexture(scene, this.textResolution);
      this.bakedBadgeTexKey = bakedBadge !== null ? bakedBadge.key : null;
      if (bakedBadge !== null && bakedBadge.created) {
        this.ownedCritBadgeKeys.add(bakedBadge.key);
      }

      for (let i = 0; i < prewarmCount; i += 1) {
        this.allocateMainSlot();
        this.allocateCritBadgeSlot();
      }
    } catch (err) {
      this.destroy();
      throw err;
    }
  }

  private allocateMainSlot(): PooledMainText | null {
    if (this.destroyed || this.mainTexts.length >= this.capacity) {
      return null;
    }
    const add = this.scene?.add;
    if (!add || typeof add.text !== 'function') {
      return null;
    }
    const cachedNormalMetrics = this.metricsCacheByTier[0].get(26);
    const mainStyle: Phaser.Types.GameObjects.Text.TextStyle = {
      fontFamily: NUMBER_FONT_FAMILY,
      fontSize: '26px',
      fontStyle: '800',
      color: PALETTE.damageNumber.normal,
      stroke: PALETTE.damageNumber.stroke,
      strokeThickness: 5,
      resolution: this.textResolution,
      padding: { left: 4, right: 4, top: 2, bottom: 2 },
    };
    if (cachedNormalMetrics !== undefined) {
      mainStyle.metrics = cachedNormalMetrics;
    }
    const mainObj = add.text(0, 0, '', mainStyle);
    try {
      mainObj.setOrigin(0.5, 0.5).setDepth(37).setVisible(false);
    } catch (err) {
      try {
        mainObj?.destroy();
      } catch {
        // Ignore partial destroy error on rollback
      }
      throw err;
    }

    let resolvedMetrics = cachedNormalMetrics;
    if (resolvedMetrics === undefined) {
      const measured = readTextMetrics(mainObj);
      if (measured !== undefined && measured.fontSize > 0) {
        resolvedMetrics = measured;
        this.cacheTierMetrics(0, 26, measured);
      }
    }

    const slotStylePayload: Phaser.Types.GameObjects.Text.TextStyle = {
      fontFamily: NUMBER_FONT_FAMILY,
      fontSize: resolveFontSizeStr(26),
      fontStyle: '800',
      color: PALETTE.damageNumber.normal,
      stroke: PALETTE.damageNumber.stroke,
      strokeThickness: 5,
      resolution: this.textResolution,
      shadow: DEFAULT_TEXT_SHADOW,
      metrics: resolvedMetrics,
    };

    const slot: PooledMainText = {
      obj: mainObj,
      stylePayload: slotStylePayload,
      boundItemId: null,
      seenGen: 0,
      pendingTier: 0,
      text: '',
      lastTier: 0,
      lastFontSizePx: 26,
      color: PALETTE.damageNumber.normal,
      strokeColor: PALETTE.damageNumber.stroke,
      depth: 37,
      appliedResolution: this.textResolution,
      visible: false,
      lastX: Number.NaN,
      lastY: Number.NaN,
      lastRotation: Number.NaN,
      lastScale: Number.NaN,
      lastAlpha: Number.NaN,
      lastAgeMs: Number.NaN,
      lastUsedSeq: 0,
      reuseCount: 0,
      brightBaseline: false,
      baselineEvaluated: false,
      sharedGlyphEntry: null,
      detachedFromShared: false,
      styleSynced: true,
      renderedInPassGen: 0,
    };
    this.mainTexts.push(slot);
    return slot;
  }

  private allocateCritBadgeSlot(): PooledCritBadge | null {
    if (this.destroyed || this.critBadges.length >= this.capacity) {
      return null;
    }
    const add = this.scene?.add;
    if (!add) {
      return null;
    }
    if (this.bakedBadgeTexKey !== null) {
      if (typeof add.image !== 'function') {
        return null;
      }
      const badgeImg = add.image(0, 0, this.bakedBadgeTexKey);
      try {
        badgeImg.setOrigin(0.5, 0.5).setDepth(39).setVisible(false);
      } catch (err) {
        try {
          badgeImg?.destroy();
        } catch {
          // Ignore partial destroy error on rollback
        }
        throw err;
      }
      const badge: PooledCritBadge = {
        obj: badgeImg,
        isBakedImage: true,
        boundItemId: null,
        seenGen: 0,
        appliedResolution: this.bakedBadgeTexRes,
        visible: false,
        lastX: Number.NaN,
        lastY: Number.NaN,
        lastRotation: Number.NaN,
        lastScale: Number.NaN,
        lastAlpha: Number.NaN,
      };
      this.critBadges.push(badge);
      return badge;
    }
    if (typeof add.text !== 'function') {
      return null;
    }
    const badgeStyle: Phaser.Types.GameObjects.Text.TextStyle = {
      fontFamily: NUMBER_FONT_FAMILY,
      fontSize: '11px',
      fontStyle: 'bold',
      color: PALETTE.damageNumber.critPlateBg,
      stroke: PALETTE.damageNumber.crit,
      strokeThickness: 2,
      resolution: this.textResolution,
      padding: { left: 2, right: 2, top: 1, bottom: 1 },
    };
    if (this.sharedBadgeMetrics !== undefined) {
      badgeStyle.metrics = this.sharedBadgeMetrics;
    }
    const badgeObj = add.text(0, 0, '暴击', badgeStyle);
    try {
      badgeObj.setOrigin(0.5, 0.5).setDepth(39).setVisible(false);
    } catch (err) {
      try {
        badgeObj?.destroy();
      } catch {
        // Ignore partial destroy error on rollback
      }
      throw err;
    }
    if (this.sharedBadgeMetrics === undefined) {
      const measured = readTextMetrics(badgeObj);
      if (measured !== undefined && measured.fontSize > 0) {
        this.sharedBadgeMetrics = measured;
      }
    }
    const badge: PooledCritBadge = {
      obj: badgeObj,
      isBakedImage: false,
      boundItemId: null,
      seenGen: 0,
      appliedResolution: this.textResolution,
      visible: false,
      lastX: Number.NaN,
      lastY: Number.NaN,
      lastRotation: Number.NaN,
      lastScale: Number.NaN,
      lastAlpha: Number.NaN,
    };
    this.critBadges.push(badge);
    return badge;
  }

  private installFastGraphicsOnWebGL(): number {
    if (!isWebGLRendererScene(this.scene)) {
      return 0;
    }
    let installed = 0;
    if (installFastWebGLGraphicsBatch(this.baseGfx)) {
      installed += 1;
    }
    if (installFastWebGLGraphicsBatch(this.critGfx)) {
      installed += 1;
    }
    return installed;
  }

  private cacheTierMetrics(
    tierIdx: 0 | 1 | 2,
    fontSizePx: number,
    metrics: Phaser.Types.GameObjects.Text.TextMetrics,
  ): void {
    const map = this.metricsCacheByTier[tierIdx];
    if (!map.has(fontSizePx) && map.size >= MAX_TIER_METRICS_CACHE_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) {
        map.delete(oldestKey);
      }
    }
    map.set(fontSizePx, metrics);
  }

  private syncBadgeResolution(badge: PooledCritBadge): void {
    if (badge.isBakedImage) {
      if (this.bakedBadgeTexKey === null || badge.appliedResolution === this.bakedBadgeTexRes) {
        return;
      }
      const prevRes = badge.appliedResolution;
      (badge.obj as Phaser.GameObjects.Image).setTexture(this.bakedBadgeTexKey);
      badge.appliedResolution = this.bakedBadgeTexRes;
      if (Number.isFinite(badge.lastScale) && prevRes > 0 && this.bakedBadgeTexRes > 0) {
        const nextScale = (badge.lastScale * prevRes) / this.bakedBadgeTexRes;
        badge.obj.setScale(nextScale);
        badge.lastScale = nextScale;
      }
      return;
    }
    if (badge.appliedResolution === this.textResolution) {
      return;
    }
    syncPhaserTextResolution(badge.obj as Phaser.GameObjects.Text, this.textResolution);
    badge.appliedResolution = this.textResolution;
  }

  private attachSharedGlyphRestoreListener(renderer: WebGLRendererLike): void {
    if (this.sharedGlyphRenderer === renderer && this.onSharedGlyphRestoreWebGL !== null) {
      return;
    }
    this.detachSharedGlyphRestoreListener();
    this.sharedGlyphRenderer = renderer;
    if (typeof renderer.on !== 'function') {
      return;
    }
    const handler = (): void => {
      this.handleSharedGlyphContextRestored();
    };
    this.onSharedGlyphRestoreWebGL = handler;
    try {
      renderer.on(RESTORE_WEBGL_EVENT, handler);
    } catch {
      this.onSharedGlyphRestoreWebGL = null;
    }
  }

  private detachSharedGlyphRestoreListener(): void {
    const renderer = this.sharedGlyphRenderer;
    const handler = this.onSharedGlyphRestoreWebGL;
    this.onSharedGlyphRestoreWebGL = null;
    if (renderer && handler && typeof renderer.off === 'function') {
      try {
        renderer.off(RESTORE_WEBGL_EVENT, handler);
      } catch {
        // Isolate teardown errors
      }
    }
  }

  private detachSlotSharedGlyph(slot: PooledMainText): void {
    const entry = slot.sharedGlyphEntry;
    if (entry === null) {
      return;
    }
    if (entry.pinCount > 0) {
      entry.pinCount -= 1;
    }
    slot.sharedGlyphEntry = null;
    const internal = slot.obj as unknown as PhaserTextInternal;
    if (!isDestroyedText(internal)) {
      const source = internal.frame?.source;
      if (source && source.glTexture === entry.glTexture) {
        source.glTexture = null;
        slot.detachedFromShared = true;
      }
    }
  }

  private isMissingWebGLTexture(internal: PhaserTextInternal): boolean {
    if (internal.renderer?.gl == null) {
      return false;
    }
    const source = internal.frame?.source;
    if (source == null) {
      return false;
    }
    return !hasValidWebGLTexture(source.glTexture);
  }

  private recycleOrDeleteUnsharedTexture(
    renderer: WebGLRendererLike,
    tex: WebGLTextureLike | null,
  ): void {
    if (tex === null || this.ownedSharedGlyphTextures.has(tex)) {
      return;
    }
    if (
      tex.webGLTexture != null &&
      this.sharedGlyphRenderer === renderer &&
      this.freeSharedGlyphTextures.length < MAX_RECYCLABLE_GL_TEXTURES &&
      !this.freeSharedGlyphTextures.includes(tex)
    ) {
      this.freeSharedGlyphTextures.push(tex);
      return;
    }
    if (typeof renderer.deleteTexture === 'function') {
      try {
        renderer.deleteTexture(tex);
      } catch {
        // Isolate texture deletion failure
      }
    }
  }

  private clearSharedGlyphCache(): void {
    this.detachSharedGlyphRestoreListener();
    for (let i = 0; i < this.mainTexts.length; i += 1) {
      const slot = this.mainTexts[i];
      if (slot && slot.sharedGlyphEntry !== null) {
        this.detachSlotSharedGlyph(slot);
      }
    }
    const renderer = this.sharedGlyphRenderer;
    if (renderer && typeof renderer.deleteTexture === 'function') {
      for (const entry of this.sharedGlyphEntries.values()) {
        try {
          renderer.deleteTexture(entry.glTexture);
        } catch {
          // Isolate texture deletion failure so remaining textures still free
        }
      }
      for (let i = 0; i < this.freeSharedGlyphTextures.length; i += 1) {
        const tex = this.freeSharedGlyphTextures[i];
        if (tex) {
          try {
            renderer.deleteTexture(tex);
          } catch {
            // Isolate texture deletion failure
          }
        }
      }
    }
    this.sharedGlyphEntries.clear();
    this.ownedSharedGlyphTextures.clear();
    this.freeSharedGlyphTextures.length = 0;
    this.sharedGlyphRenderer = null;
    this.sharedGlyphResolution = 0;
  }

  private validateSharedGlyphCacheBeforeRender(): void {
    if (this.sharedGlyphEntries.size === 0 && this.freeSharedGlyphTextures.length === 0) {
      return;
    }
    const renderer = this.sharedGlyphRenderer;
    let valid =
      renderer !== null &&
      renderer.gl != null &&
      renderer.contextLost !== true &&
      (typeof renderer.gl.isContextLost !== 'function' || !renderer.gl.isContextLost()) &&
      (this.sharedGlyphResolution === 0 || this.sharedGlyphResolution === this.textResolution);
    if (valid) {
      for (const entry of this.sharedGlyphEntries.values()) {
        if (
          entry.glTexture.webGLTexture == null ||
          entry.glTexture.webGLTexture !== entry.expectedWebGLTexture
        ) {
          valid = false;
          break;
        }
      }
    }
    if (valid) {
      for (let i = 0; i < this.freeSharedGlyphTextures.length; i += 1) {
        const tex = this.freeSharedGlyphTextures[i];
        if (!tex || tex.webGLTexture == null) {
          valid = false;
          break;
        }
      }
    }
    if (!valid) {
      this.clearSharedGlyphCache();
    }
  }

  private invalidateSharedGlyphCacheMidPass(currentSlot: PooledMainText): void {
    this.clearSharedGlyphCache();
    if (this.invalidatingSharedGlyphCacheMidPass) {
      // Prevent mutual recursion across mixed renderer instances: simply hide any detached/null-handle visible WebGL slots.
      for (let i = 0; i < this.mainTexts.length; i += 1) {
        const s = this.mainTexts[i];
        if (!s || s === currentSlot || !s.visible) {
          continue;
        }
        const sInternal = s.obj as unknown as PhaserTextInternal;
        if (isDestroyedText(sInternal)) {
          s.visible = false;
          continue;
        }
        if (this.isMissingWebGLTexture(sInternal)) {
          s.obj.setVisible(false);
          s.visible = false;
        }
      }
      return;
    }
    this.invalidatingSharedGlyphCacheMidPass = true;
    try {
      for (let i = 0; i < this.mainTexts.length; i += 1) {
        const s = this.mainTexts[i];
        if (!s || s === currentSlot || !s.visible) {
          continue;
        }
        const sInternal = s.obj as unknown as PhaserTextInternal;
        if (isDestroyedText(sInternal)) {
          s.visible = false;
          continue;
        }
        if (this.isMissingWebGLTexture(sInternal)) {
          // Inside render() Pass 2, only eagerly repair slots already rendered in the current frame;
          // hide upcoming Pass-2 slots (zero wasted stale upload, and safe even if Pass 2 throws early;
          // Pass 2 will render and re-show them moments later with current-frame values).
          if (this.inRenderPass2 && s.renderedInPassGen !== this.renderFrameGen) {
            s.obj.setVisible(false);
            s.visible = false;
            continue;
          }
          if (s.boundItemId !== null && isEligibleWebGLText(sInternal)) {
            try {
              this.applyMainTextStyleFields(
                s,
                s.lastTier,
                s.lastFontSizePx,
                s.color,
                s.strokeColor,
                s.text,
              );
            } catch {
              // Fall through to hide below if re-render failed
            }
          }
          if (this.isMissingWebGLTexture(sInternal)) {
            s.obj.setVisible(false);
            s.visible = false;
          }
        }
      }
    } finally {
      this.invalidatingSharedGlyphCacheMidPass = false;
    }
  }

  private handleSharedGlyphContextRestored(): void {
    this.clearSharedGlyphCache();
    if (this.destroyed) {
      return;
    }
    for (let i = 0; i < this.mainTexts.length; i += 1) {
      const slot = this.mainTexts[i];
      if (!slot) {
        continue;
      }
      const internal = slot.obj as unknown as PhaserTextInternal;
      if (isDestroyedText(internal)) {
        slot.visible = false;
        continue;
      }
      if (slot.boundItemId !== null) {
        try {
          this.applyMainTextStyleFields(
            slot,
            slot.lastTier,
            slot.lastFontSizePx,
            slot.color,
            slot.strokeColor,
            slot.text,
          );
        } catch {
          // Isolate restorewebgl error; hide below if slot has no valid WebGL texture
        }
      }
      if (slot.visible && this.isMissingWebGLTexture(internal)) {
        slot.obj.setVisible(false);
        slot.visible = false;
      }
    }
  }

  setTextResolution(resolution: number): void {
    if (this.destroyed || !Number.isFinite(resolution)) {
      return;
    }
    const next = Math.max(1, Math.min(4, Math.round(resolution)));
    if (next === this.textResolution) {
      return;
    }
    this.textResolution = next;
    this.metricsCacheByTier[0].clear();
    this.metricsCacheByTier[1].clear();
    this.metricsCacheByTier[2].clear();
    this.sharedBadgeMetrics = undefined;
    this.clearSharedGlyphCache();
    if (this.bakedBadgeTexKey !== null) {
      const prevKey = this.bakedBadgeTexKey;
      const nextBaked = ensureBakedCritBadgeTexture(this.scene, next);
      if (nextBaked !== null) {
        this.bakedBadgeTexKey = nextBaked.key;
        this.bakedBadgeTexRes = next;
        if (nextBaked.created) {
          this.ownedCritBadgeKeys.add(nextBaked.key);
        }
        if (prevKey !== nextBaked.key) {
          // Retarget ALL pooled baked-image badges (cheap texture pointer swap + immediate scale preservation)
          // before removing the superseded CanvasTexture so no pooled sprite keeps a stale key or wrong scale.
          for (let i = 0; i < this.critBadges.length; i += 1) {
            const badge = this.critBadges[i];
            if (badge && badge.isBakedImage) {
              this.syncBadgeResolution(badge);
            }
          }
          if (this.ownedCritBadgeKeys.has(prevKey)) {
            this.removeCritBadgeTexture(prevKey);
          }
        }
      }
    }
    // Lazily update only currently visible slots now; hidden slots upgrade when acquired, avoiding 128-texture stalls.
    // Isolate per-slot errors and hide any WebGL slot left with glTexture === null so a single failure
    // never strands a visible null-texture Text or aborts critBadges / syncCameraViewport().
    for (let i = 0; i < this.mainTexts.length; i += 1) {
      const slot = this.mainTexts[i];
      if (!slot) {
        continue;
      }
      const internal = slot.obj as unknown as PhaserTextInternal;
      if (isDestroyedText(internal)) {
        slot.visible = false;
        continue;
      }
      if (slot.boundItemId !== null && (slot.appliedResolution !== next || slot.detachedFromShared || !slot.styleSynced)) {
        try {
          if (slot.detachedFromShared || !slot.styleSynced) {
            this.applyMainTextStyleFields(
              slot,
              slot.lastTier,
              slot.lastFontSizePx,
              slot.color,
              slot.strokeColor,
              slot.text,
            );
          } else {
            const srcTex = internal.frame?.source?.glTexture;
            if (
              internal.renderer?.gl != null &&
              srcTex != null &&
              srcTex.webGLTexture == null &&
              !this.ownedSharedGlyphTextures.has(srcTex)
            ) {
              if (typeof internal.renderer.deleteTexture === 'function') {
                try {
                  internal.renderer.deleteTexture(srcTex);
                } catch {
                  // Isolate deletion failure on dead null-handle wrapper
                }
              }
              internal.frame!.source!.glTexture = null;
            }
            syncPhaserTextResolution(slot.obj, next);
            slot.appliedResolution = next;
          }
        } catch {
          // Isolate per-slot resize failure; hide below if WebGL texture is null
        }
      }
      if (slot.visible && this.isMissingWebGLTexture(internal)) {
        slot.obj.setVisible(false);
        slot.visible = false;
      }
    }
    for (let i = 0; i < this.critBadges.length; i += 1) {
      const badge = this.critBadges[i];
      if (badge && badge.boundItemId !== null) {
        this.syncBadgeResolution(badge);
      }
    }
  }

  private touchMainSlot(
    slot: PooledMainText,
    mode: 'keep' | 'exact_reuse' | 'miss',
  ): void {
    if (mode !== 'keep') {
      this.mainSlotUseSeq += 1;
      if (this.mainSlotUseSeq >= 0x7fffffff) {
        this.mainSlotUseSeq = 1;
        for (let i = 0; i < this.mainTexts.length; i += 1) {
          const s = this.mainTexts[i];
          if (s) {
            s.lastUsedSeq = 0;
          }
        }
      }
    }
    slot.lastUsedSeq = this.mainSlotUseSeq;
    if (mode === 'exact_reuse') {
      if (slot.reuseCount < 0x7fffffff) {
        slot.reuseCount += 1;
      }
    } else if (mode === 'miss') {
      slot.reuseCount = 0;
    }
  }

  private acquireMainSlot(
    itemId: number,
    tier: DamageNumberTier,
    fontSizePx: number,
    color: string,
    strokeColor: string,
    text: string,
  ): PooledMainText | null {
    const existingIdx = this.mainSlotById.get(itemId);
    if (existingIdx !== undefined) {
      const existing = this.mainTexts[existingIdx] ?? null;
      if (existing) {
        this.touchMainSlot(existing, 'keep');
      }
      return existing;
    }

    const tierIdx = tierToIndex(tier);
    const hotProtectWindow = Math.max(16, this.capacity * 4);
    const nowSeq = this.mainSlotUseSeq;
    let exactMatchIdx = -1;
    let emptyStyleMatchIdx = -1;
    let probationStyleMatchIdx = -1;
    let probationStyleMatchSeq = Number.POSITIVE_INFINITY;
    let protectedStyleMatchIdx = -1;
    let protectedStyleMatchSeq = Number.POSITIVE_INFINITY;
    let emptyFreeIdx = -1;
    let probationFreeIdx = -1;
    let probationFreeSeq = Number.POSITIVE_INFINITY;
    let protectedFreeIdx = -1;
    let protectedFreeSeq = Number.POSITIVE_INFINITY;

    for (let i = 0; i < this.mainTexts.length; i += 1) {
      const candidate = this.mainTexts[i];
      if (!candidate || candidate.boundItemId !== null) {
        continue;
      }
      const isEmpty = candidate.text === '';
      if (isEmpty && emptyFreeIdx === -1) {
        emptyFreeIdx = i;
      }
      const seq = candidate.lastUsedSeq;
      const isHotProtected =
        !isEmpty && candidate.reuseCount > 0 && nowSeq - seq <= hotProtectWindow;
      if (!isEmpty) {
        if (!isHotProtected) {
          if (seq < probationFreeSeq) {
            probationFreeSeq = seq;
            probationFreeIdx = i;
          }
        } else if (seq < protectedFreeSeq) {
          protectedFreeSeq = seq;
          protectedFreeIdx = i;
        }
      }
      if (
        candidate.lastTier === tierIdx &&
        candidate.lastFontSizePx === fontSizePx &&
        candidate.color === color &&
        candidate.strokeColor === strokeColor
      ) {
        if (candidate.text === text) {
          exactMatchIdx = i;
          break;
        }
        if (isEmpty && emptyStyleMatchIdx === -1) {
          emptyStyleMatchIdx = i;
        } else if (!isEmpty) {
          if (!isHotProtected) {
            if (seq < probationStyleMatchSeq) {
              probationStyleMatchSeq = seq;
              probationStyleMatchIdx = i;
            }
          } else if (seq < protectedStyleMatchSeq) {
            protectedStyleMatchSeq = seq;
            protectedStyleMatchIdx = i;
          }
        }
      }
    }

    let chosenIdx =
      exactMatchIdx !== -1
        ? exactMatchIdx
        : emptyStyleMatchIdx !== -1
          ? emptyStyleMatchIdx
          : emptyFreeIdx !== -1
            ? emptyFreeIdx
            : probationStyleMatchIdx !== -1
              ? probationStyleMatchIdx
              : probationFreeIdx !== -1
                ? probationFreeIdx
                : protectedStyleMatchIdx !== -1
                  ? protectedStyleMatchIdx
                  : protectedFreeIdx;
    if (chosenIdx === -1 && this.mainTexts.length < this.capacity) {
      if (this.allocateMainSlot() !== null) {
        chosenIdx = this.mainTexts.length - 1;
      }
    }
    if (chosenIdx === -1 && tierIdx !== 1) {
      // Pool saturated by surviving lower-priority items: crit evicts armored then normal; normal evicts armored
      let armoredVictimIdx = -1;
      let armoredVictimAge = Number.NEGATIVE_INFINITY;
      let normalVictimIdx = -1;
      let normalVictimAge = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < this.mainTexts.length; i += 1) {
        const candidate = this.mainTexts[i];
        if (!candidate || candidate.boundItemId === null) {
          continue;
        }
        const age =
          Number.isFinite(candidate.lastAgeMs) && candidate.lastAgeMs >= 0
            ? candidate.lastAgeMs
            : Number.POSITIVE_INFINITY;
        if (candidate.pendingTier === 1) {
          if (armoredVictimIdx === -1 || age > armoredVictimAge) {
            armoredVictimIdx = i;
            armoredVictimAge = age;
          }
        } else if (tierIdx === 2 && candidate.pendingTier === 0) {
          if (normalVictimIdx === -1 || age > normalVictimAge) {
            normalVictimIdx = i;
            normalVictimAge = age;
          }
        }
      }
      const victimIdx = armoredVictimIdx !== -1 ? armoredVictimIdx : normalVictimIdx;
      if (victimIdx !== -1) {
        const victim = this.mainTexts[victimIdx];
        if (victim && victim.boundItemId !== null) {
          this.detachSlotSharedGlyph(victim);
          if (victim.visible) {
            victim.obj.setVisible(false);
            victim.visible = false;
          }
          this.mainSlotById.delete(victim.boundItemId);
          victim.boundItemId = null;
          victim.lastAgeMs = Number.NaN;
          victim.brightBaseline = false;
          victim.baselineEvaluated = false;
          chosenIdx = victimIdx;
        }
      }
    }
    if (chosenIdx === -1) {
      return null;
    }
    const chosen = this.mainTexts[chosenIdx];
    if (!chosen) {
      return null;
    }
    chosen.boundItemId = itemId;
    chosen.seenGen = this.renderFrameGen;
    chosen.pendingTier = tierIdx;
    this.touchMainSlot(chosen, exactMatchIdx !== -1 ? 'exact_reuse' : 'miss');
    this.mainSlotById.set(itemId, chosenIdx);
    if (chosen.appliedResolution !== this.textResolution) {
      const chosenInternal = chosen.obj as unknown as PhaserTextInternal;
      const willRedraw =
        chosen.detachedFromShared ||
        !chosen.styleSynced ||
        isEligibleWebGLText(chosenInternal) ||
        chosen.lastTier !== tierIdx ||
        chosen.lastFontSizePx !== fontSizePx ||
        chosen.color !== color ||
        chosen.strokeColor !== strokeColor ||
        chosen.text !== text;
      if (willRedraw) {
        // Defer GPU upload to applyMainTextStyleFields(); leave appliedResolution unchanged so
        // unshared overflow slots cannot mistake the un-redrawn texture for the new resolution.
        setPhaserTextResolutionFieldsOnly(chosen.obj, this.textResolution);
      } else {
        syncPhaserTextResolution(chosen.obj, this.textResolution);
        chosen.appliedResolution = this.textResolution;
      }
    }
    return chosen;
  }

  private acquireCritBadge(itemId: number): PooledCritBadge | null {
    const existingIdx = this.badgeSlotById.get(itemId);
    if (existingIdx !== undefined) {
      return this.critBadges[existingIdx] ?? null;
    }
    for (let i = 0; i < this.critBadges.length; i += 1) {
      const candidate = this.critBadges[i];
      if (candidate && candidate.boundItemId === null) {
        candidate.boundItemId = itemId;
        candidate.seenGen = this.renderFrameGen;
        this.badgeSlotById.set(itemId, i);
        this.syncBadgeResolution(candidate);
        return candidate;
      }
    }
    const created = this.allocateCritBadgeSlot();
    if (!created) {
      return null;
    }
    const createdIdx = this.critBadges.length - 1;
    created.boundItemId = itemId;
    created.seenGen = this.renderFrameGen;
    this.badgeSlotById.set(itemId, createdIdx);
    this.syncBadgeResolution(created);
    return created;
  }

  private reserveBaseOpSlot(kind: number): number {
    const idx = this.baseOpCount;
    const cap = this.baseOpKinds.length;
    if (idx >= cap) {
      const nextCap = Math.max(cap * 2, idx + 16);
      const nextKinds = new Uint8Array(nextCap);
      nextKinds.set(this.baseOpKinds);
      this.baseOpKinds = nextKinds;
      const nextData = new Float64Array(nextCap * BASE_OP_STRIDE);
      nextData.set(this.baseOpData);
      this.baseOpData = nextData;
    }
    this.baseOpKinds[idx] = kind;
    this.baseOpCount = idx + 1;
    return idx * BASE_OP_STRIDE;
  }

  private enqueueBaseSlash(ox: number, oy: number, cx: number, cy: number, slashAlpha: number): void {
    const off = this.reserveBaseOpSlot(BASE_OP_SLASH);
    const data = this.baseOpData;
    data[off] = ox;
    data[off + 1] = oy;
    data[off + 2] = cx;
    data[off + 3] = cy;
    data[off + 4] = slashAlpha;
  }

  private enqueueBaseArmored(
    textLen: number,
    fontSizePx: number,
    cx: number,
    cy: number,
    scale: number,
    alpha: number,
  ): void {
    const off = this.reserveBaseOpSlot(BASE_OP_ARMORED);
    const data = this.baseOpData;
    data[off] = textLen;
    data[off + 1] = fontSizePx;
    data[off + 2] = cx;
    data[off + 3] = cy;
    data[off + 4] = scale;
    data[off + 5] = alpha;
  }

  private enqueueBaseNormalBaseline(
    textLen: number,
    fontSizePx: number,
    ageMs: number,
    cx: number,
    cy: number,
    scale: number,
    alpha: number,
  ): void {
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs >= 100) {
      return;
    }
    if (clamp01(1 - ageMs / 100) * alpha <= 0.01) {
      return;
    }
    const off = this.reserveBaseOpSlot(BASE_OP_BASELINE);
    const data = this.baseOpData;
    data[off] = textLen;
    data[off + 1] = fontSizePx;
    data[off + 2] = ageMs;
    data[off + 3] = cx;
    data[off + 4] = cy;
    data[off + 5] = scale;
    data[off + 6] = alpha;
  }

  private flushBaseGfx(safeFlashIntensity: number): void {
    const count = this.baseOpCount;
    if (count === 0) {
      return;
    }
    const kinds = this.baseOpKinds;
    const data = this.baseOpData;
    // Pass 1: Paint ALL dark COLOR_STROKE (0x0E1116) backings across all queued baseGfx ops
    for (let i = 0; i < count; i += 1) {
      const kind = kinds[i]!;
      const off = i * BASE_OP_STRIDE;
      if (kind === BASE_OP_SLASH) {
        this.drawCritImpactSlash(
          data[off]!,
          data[off + 1]!,
          data[off + 2]!,
          data[off + 3]!,
          data[off + 4]!,
          safeFlashIntensity,
          'backing',
        );
      } else if (kind === BASE_OP_ARMORED) {
        this.drawArmoredAccent(
          data[off]!,
          data[off + 1]!,
          data[off + 2]!,
          data[off + 3]!,
          data[off + 4]!,
          data[off + 5]!,
          'backing',
        );
      } else {
        this.drawNormalBaseline(
          data[off]!,
          data[off + 1]!,
          data[off + 2]!,
          data[off + 3]!,
          data[off + 4]!,
          data[off + 5]!,
          data[off + 6]!,
          'backing',
        );
      }
    }
    // Pass 2: Paint ALL bright foregrounds strictly after ALL Pass-1 dark backings
    for (let i = 0; i < count; i += 1) {
      const kind = kinds[i]!;
      const off = i * BASE_OP_STRIDE;
      if (kind === BASE_OP_SLASH) {
        this.drawCritImpactSlash(
          data[off]!,
          data[off + 1]!,
          data[off + 2]!,
          data[off + 3]!,
          data[off + 4]!,
          safeFlashIntensity,
          'foreground',
        );
      } else if (kind === BASE_OP_ARMORED) {
        this.drawArmoredAccent(
          data[off]!,
          data[off + 1]!,
          data[off + 2]!,
          data[off + 3]!,
          data[off + 4]!,
          data[off + 5]!,
          'foreground',
        );
      } else {
        this.drawNormalBaseline(
          data[off]!,
          data[off + 1]!,
          data[off + 2]!,
          data[off + 3]!,
          data[off + 4]!,
          data[off + 5]!,
          data[off + 6]!,
          'foreground',
        );
      }
    }
    this.baseOpCount = 0;
  }

  private enqueueCritOp(
    item: DamageNumberItem,
    fontSizePx: number,
    cx: number,
    cy: number,
    scale: number,
    alpha: number,
    tiltRad: number,
    badge: PooledCritBadge,
    mainSlot: PooledMainText,
  ): void {
    const idx = this.critOpCount;
    if (idx >= this.critOpItems.length) {
      const nextCap = Math.max(this.critOpItems.length * 2, idx + 16);
      this.critOpItems.length = nextCap;
      this.critOpBadges.length = nextCap;
      this.critOpMainSlots.length = nextCap;
      const nextData = new Float64Array(nextCap * CRIT_OP_STRIDE);
      nextData.set(this.critOpData);
      this.critOpData = nextData;
    }
    this.critOpItems[idx] = item;
    this.critOpBadges[idx] = badge;
    this.critOpMainSlots[idx] = mainSlot;
    const off = idx * CRIT_OP_STRIDE;
    const data = this.critOpData;
    data[off] = fontSizePx;
    data[off + 1] = cx;
    data[off + 2] = cy;
    data[off + 3] = scale;
    data[off + 4] = alpha;
    data[off + 5] = tiltRad;
    this.critOpCount = idx + 1;
  }

  private resetCritOps(): void {
    const count = this.critOpCount;
    for (let i = 0; i < count; i += 1) {
      this.critOpItems[i] = undefined;
      this.critOpBadges[i] = undefined;
      this.critOpMainSlots[i] = undefined;
    }
    this.critOpCount = 0;
  }

  private flushCritGfx(): void {
    const count = this.critOpCount;
    if (count === 0) {
      return;
    }
    const items = this.critOpItems;
    const badges = this.critOpBadges;
    const mainSlots = this.critOpMainSlots;
    const data = this.critOpData;

    // Pass 1: Emit ALL #0E1116 dark backings & #120D0A obsidian fills ONLY for crit slots that
    // survived the entire Pass-2 glyph-cache pass (closing R113-3 empty-plate & orphan-badge leaks).
    for (let i = 0; i < count; i += 1) {
      const item = items[i];
      const badge = badges[i];
      const mainSlot = mainSlots[i];
      if (!item || !badge || !mainSlot) {
        continue;
      }
      if (!mainSlot.visible || this.isMissingWebGLTexture(mainSlot.obj as unknown as PhaserTextInternal)) {
        if (mainSlot.visible) {
          mainSlot.obj.setVisible(false);
          mainSlot.visible = false;
        }
        if (badge.visible) {
          badge.obj.setVisible(false);
          badge.visible = false;
        }
        if (badge.boundItemId === item.id) {
          badge.boundItemId = null;
          badge.seenGen = 0;
          this.badgeSlotById.delete(item.id);
        }
        items[i] = undefined;
        badges[i] = undefined;
        mainSlots[i] = undefined;
        continue;
      }
      const off = i * CRIT_OP_STRIDE;
      this.drawCritBackdrop(
        item,
        data[off]!,
        data[off + 1]!,
        data[off + 2]!,
        data[off + 3]!,
        data[off + 4]!,
        data[off + 5]!,
        badge,
        this.ptTextOut,
        'backing',
      );
    }

    // Pass 2: Emit ALL bright gold/orange foregrounds + '暴击' badges strictly after Pass 1
    for (let i = 0; i < count; i += 1) {
      const item = items[i];
      const badge = badges[i];
      if (item && badge) {
        const off = i * CRIT_OP_STRIDE;
        this.drawCritBackdrop(
          item,
          data[off]!,
          data[off + 1]!,
          data[off + 2]!,
          data[off + 3]!,
          data[off + 4]!,
          data[off + 5]!,
          badge,
          this.ptTextOut,
          'foreground',
        );
      }
      items[i] = undefined;
      badges[i] = undefined;
      mainSlots[i] = undefined;
    }
    this.critOpCount = 0;
  }

  private drawArmoredAccent(
    textLen: number,
    fontSizePx: number,
    cx: number,
    cy: number,
    scale: number,
    alpha: number,
    pass: BaseGfxPass = 'both',
  ): void {
    if (!isSafeCenterCoord(cx) || !isSafeCenterCoord(cy) || !(scale > 0) || !Number.isFinite(scale)) {
      return;
    }
    const g = this.baseGfx;
    const numHalfW = Math.max(12, textLen * fontSizePx * 0.31);
    const baseX = cx - (numHalfW + 6) * scale;
    const slashH = 6.8 * scale;
    const slashSkew = 2.6 * scale;
    const gap = 4.2 * scale;

    if (pass !== 'foreground') {
      fillThickSegment(
        g,
        baseX - gap - slashSkew,
        cy + slashH,
        baseX - gap + slashSkew,
        cy - slashH,
        4.6 * scale,
        COLOR_STROKE,
        alpha * 0.95,
      );
      fillThickSegment(
        g,
        baseX - slashSkew,
        cy + slashH,
        baseX + slashSkew,
        cy - slashH,
        4.6 * scale,
        COLOR_STROKE,
        alpha * 0.95,
      );
    }
    if (pass !== 'backing') {
      fillThickSegment(
        g,
        baseX - gap - slashSkew,
        cy + slashH,
        baseX - gap + slashSkew,
        cy - slashH,
        2.3 * scale,
        COLOR_ARMORED_TICK,
        alpha * 0.98,
      );
      fillThickSegment(
        g,
        baseX - slashSkew,
        cy + slashH,
        baseX + slashSkew,
        cy - slashH,
        2.3 * scale,
        COLOR_ARMORED_TICK,
        alpha * 0.98,
      );
    }
  }

  private drawNormalBaseline(
    textLen: number,
    fontSizePx: number,
    ageMs: number,
    cx: number,
    cy: number,
    scale: number,
    alpha: number,
    pass: BaseGfxPass = 'both',
  ): void {
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs >= 100) {
      return;
    }
    const g = this.baseGfx;
    if (
      !g ||
      typeof g !== 'object' ||
      !isSafeCenterCoord(cx) ||
      !isSafeCenterCoord(cy) ||
      !Number.isFinite(scale) ||
      !(scale > 0)
    ) {
      return;
    }
    const baseAlpha = clamp01(1 - ageMs / 100) * alpha;
    if (!Number.isFinite(baseAlpha) || baseAlpha <= 0.01) {
      return;
    }
    const halfLineW = Math.max(10, textLen * fontSizePx * 0.25) * scale;
    const lineY = cy + fontSizePx * 0.54 * scale;
    if (!Number.isFinite(halfLineW) || !(halfLineW > 0) || !Number.isFinite(lineY)) {
      return;
    }

    if (typeof g.fillRect === 'function') {
      if (typeof g.fillStyle !== 'function') {
        return;
      }
      const rx = cx - halfLineW;
      const rw = halfLineW * 2;
      const isWebGL = typeof g.fillTriangle === 'function';
      if (pass !== 'foreground') {
        const by0 = lineY - 1.7;
        const inF32Band =
          isWebGL &&
          Math.abs(rx) <= FAST_BATCH_MAX_COORD &&
          Math.abs(rx + rw) <= FAST_BATCH_MAX_COORD &&
          Math.abs(by0) <= FAST_BATCH_MAX_COORD &&
          Math.abs(by0 + 3.4) <= FAST_BATCH_MAX_COORD;
        if (
          isSafeCoord(rx) &&
          isSafeCoord(rx + rw) &&
          isSafeCoord(by0) &&
          isSafeCoord(by0 + 3.4) &&
          rw * 3.4 > MIN_POLY_AREA2 &&
          (!inF32Band ||
            (Math.fround(rx + rw) !== Math.fround(rx) &&
              Math.fround(by0 + 3.4) !== Math.fround(by0)))
        ) {
          g.fillStyle(COLOR_STROKE, baseAlpha * 0.85);
          if (inF32Band && rw > FAST_BATCH_MAX_COORD) {
            emitQuadFastOrFallback(g, rx, by0, rx + rw, by0, rx + rw, by0 + 3.4, rx, by0 + 3.4);
          } else {
            g.fillRect(rx, by0, rw, 3.4);
          }
        }
      }
      if (pass !== 'backing') {
        const fy0 = lineY - 1;
        const inF32Band =
          isWebGL &&
          Math.abs(rx) <= FAST_BATCH_MAX_COORD &&
          Math.abs(rx + rw) <= FAST_BATCH_MAX_COORD &&
          Math.abs(fy0) <= FAST_BATCH_MAX_COORD &&
          Math.abs(fy0 + 2) <= FAST_BATCH_MAX_COORD;
        if (
          isSafeCoord(rx) &&
          isSafeCoord(rx + rw) &&
          isSafeCoord(fy0) &&
          isSafeCoord(fy0 + 2) &&
          rw * 2 > MIN_POLY_AREA2 &&
          (!inF32Band ||
            (Math.fround(rx + rw) !== Math.fround(rx) &&
              Math.fround(fy0 + 2) !== Math.fround(fy0)))
        ) {
          g.fillStyle(COLOR_NORMAL_FILL, baseAlpha * 0.95);
          if (inF32Band && rw > FAST_BATCH_MAX_COORD) {
            emitQuadFastOrFallback(g, rx, fy0, rx + rw, fy0, rx + rw, fy0 + 2, rx, fy0 + 2);
          } else {
            g.fillRect(rx, fy0, rw, 2);
          }
        }
      }
      return;
    }

    if (pass !== 'foreground') {
      fillThickSegment(g, cx - halfLineW, lineY, cx + halfLineW, lineY, 3.4, COLOR_STROKE, baseAlpha * 0.85);
    }
    if (pass !== 'backing') {
      fillThickSegment(g, cx - halfLineW, lineY, cx + halfLineW, lineY, 2, COLOR_NORMAL_FILL, baseAlpha * 0.95);
    }
  }

  private drawCritImpactSlash(
    ox: number,
    oy: number,
    cx: number,
    cy: number,
    slashAlpha: number,
    flashIntensity = 1,
    pass: BaseGfxPass = 'both',
  ): void {
    if (
      slashAlpha <= 0.01 ||
      !isSafeCenterCoord(ox) ||
      !isSafeCenterCoord(oy) ||
      !isSafeCenterCoord(cx) ||
      !isSafeCenterCoord(cy)
    ) {
      return;
    }
    const g = this.baseGfx;

    const guideDx = cx - ox;
    const guideDy = cy - oy;
    const guideDist = Math.hypot(guideDx, guideDy);
    const hasGuide = guideDist > 6;
    let gx0 = 0;
    let gy0 = 0;
    let gx1 = 0;
    let gy1 = 0;
    if (hasGuide) {
      const leadLen = Math.min(10, guideDist * 0.38);
      const ux = guideDx / guideDist;
      const uy = guideDy / guideDist;
      gx0 = ox + ux * 3;
      gy0 = oy + uy * 3;
      gx1 = ox + ux * (3 + leadLen);
      gy1 = oy + uy * (3 + leadLen);
    }

    // Compact diagonal X-fracture at struck entity edge (precomputed trig constants)
    const c1 = 10.8739; // cos(-0.58) * 13
    const s1 = -7.1257; // sin(-0.58) * 13
    const c2 = 6.0582; // cos(0.92) * 10
    const s2 = 7.956; // sin(0.92) * 10

    // Pass 1: Paint ALL dark COLOR_STROKE backings (optional lead-in guide + both X-slash arms)
    // strictly before ANY bright foreground so arm backings never slice over the orange guide line
    if (pass !== 'foreground') {
      const backAlpha = slashAlpha * 0.88;
      if (hasGuide) {
        fillThickSegment(g, gx0, gy0, gx1, gy1, 3.8, COLOR_STROKE, backAlpha);
      }
      fillThickSegment(g, ox - c1, oy - s1, ox + c1, oy + s1, 4.8, COLOR_STROKE, backAlpha);
      fillThickSegment(g, ox - c2, oy - s2, ox + c2, oy + s2, 4.4, COLOR_STROKE, backAlpha);
    }

    // Pass 2: Paint ALL bright foregrounds (optional lead-in guide + gold arm 1 + accent arm 2 + optional spark cores)
    if (pass !== 'backing') {
      if (hasGuide) {
        fillThickSegment(g, gx0, gy0, gx1, gy1, 1.8, COLOR_CRIT_ACCENT, slashAlpha * 0.78);
      }
      fillThickSegment(g, ox - c1, oy - s1, ox + c1, oy + s1, 2.8, COLOR_CRIT_GOLD, slashAlpha * 0.85);
      fillThickSegment(g, ox - c2, oy - s2, ox + c2, oy + s2, 2.4, COLOR_CRIT_ACCENT, slashAlpha * 0.82);
      const safeFlash = resolveSafeIntensity01(true, flashIntensity);
      if (safeFlash > 0) {
        const coreAlpha = slashAlpha * safeFlash;
        fillThickSegment(
          g,
          ox - c1 * 0.85,
          oy - s1 * 0.85,
          ox + c1 * 0.85,
          oy + s1 * 0.85,
          1.3,
          COLOR_CRIT_SPARK_CORE,
          coreAlpha,
        );
        fillThickSegment(
          g,
          ox - c2 * 0.85,
          oy - s2 * 0.85,
          ox + c2 * 0.85,
          oy + s2 * 0.85,
          1.3,
          COLOR_CRIT_SPARK_CORE,
          coreAlpha,
        );
      }
    }
  }

  private markSlashDecisionSeen(itemId: number, frameGen: number): void {
    const count = this.slashDecisionCount;
    if (count === 0) {
      return;
    }
    const ids = this.slashDecisionIds;
    for (let i = 0; i < count; i += 1) {
      if (ids[i] === itemId) {
        this.slashDecisionSeenGen[i] = frameGen;
        return;
      }
    }
  }

  private consumeGlobalBrightBurst(): boolean {
    if (this.globalBrightBurstOpenedThisFrame) {
      return true;
    }
    if (
      !Number.isFinite(this.globalBrightCdMs) ||
      this.globalBrightCdMs < 0 ||
      this.globalBrightCdMs > DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
    ) {
      this.globalBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
      return false;
    }
    if (this.globalBrightCdMs === 0) {
      this.globalBrightCdMs = 0;
    }
    if (this.globalBrightCdMs > 0) {
      return false;
    }
    this.globalBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
    this.globalBrightBurstOpenedThisFrame = true;
    return true;
  }

  private resolveCritSlashBright(itemId: number): boolean {
    const frameGen = this.renderFrameGen;
    for (let i = 0; i < this.slashDecisionCount; i += 1) {
      if (this.slashDecisionIds[i] === itemId) {
        this.slashDecisionSeenGen[i] = frameGen;
        return this.slashDecisionBright[i] === 1;
      }
    }
    let isBright = false;
    if (
      !Number.isFinite(this.critSlashBrightCdMs) ||
      this.critSlashBrightCdMs < 0 ||
      this.critSlashBrightCdMs > DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
    ) {
      this.critSlashBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
    } else if (this.critSlashBrightCdMs <= 0) {
      this.critSlashBrightCdMs = 0;
      if (this.consumeGlobalBrightBurst()) {
        isBright = true;
        this.critSlashBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
      }
    }
    const cap = this.slashDecisionIds.length;
    let writeIdx: number;
    if (this.slashDecisionCount < cap) {
      writeIdx = this.slashDecisionCount;
      this.slashDecisionCount += 1;
    } else {
      writeIdx = this.slashDecisionCursor;
      this.slashDecisionCursor = (this.slashDecisionCursor + 1) % cap;
    }
    this.slashDecisionIds[writeIdx] = itemId;
    this.slashDecisionBright[writeIdx] = isBright ? 1 : 0;
    this.slashDecisionSeenGen[writeIdx] = frameGen;
    return isBright;
  }

  private drawCritBackdrop(
    item: DamageNumberItem,
    fontSizePx: number,
    cx: number,
    cy: number,
    scale: number,
    alpha: number,
    tiltRad: number,
    badgeSlot: PooledCritBadge,
    outTextPos: Point2D,
    pass: BaseGfxPass = 'both',
  ): void {
    const g = this.critGfx;
    const buf = this.polyScratch;
    const cos = Math.cos(tiltRad);
    const sin = Math.sin(tiltRad);
    // Lean translucent chamfered crit plate without any '+' lookalike, wide enough for 900-weight 28px + 6px stroke
    const plateW = Math.max(58, item.text.length * fontSizePx * 0.68 + 20);
    const plateH = Math.max(30, fontSizePx + 4);
    const halfW = plateW * 0.5;
    const halfH = plateH * 0.5;
    const validDraw =
      isSafeCenterCoord(cx) &&
      isSafeCenterCoord(cy) &&
      Number.isFinite(tiltRad) &&
      Number.isFinite(alpha) &&
      alpha > 0 &&
      Number.isFinite(scale) &&
      scale > 0 &&
      plateW * plateH * scale * scale > MIN_POLY_AREA2;

    // 1. Entity-edge X-impact slash queued ONCE (in Pass 1 / 'both') for pool-level 2-Pass baseGfx flush
    //    (gated by validDraw + safe origin coords before consuming >= 340ms bright refractory cooldown)
    if (pass !== 'foreground' && validDraw) {
      const slashAlpha = clamp01(finiteOr(item.slashAlpha, 0)) * alpha;
      const ox = finiteOr(item.originX, cx);
      const oy = finiteOr(item.originY, cy);
      if (
        slashAlpha > 0.01 &&
        isSafeCenterCoord(ox) &&
        isSafeCenterCoord(oy) &&
        this.resolveCritSlashBright(item.id)
      ) {
        this.enqueueBaseSlash(ox, oy, cx, cy, slashAlpha);
      }
    }

    // 2. Strict 2-Pass crit plate + corner gleams + protruding '暴击' tab:
    //    Pass 1 ('backing') paints ALL #0E1116 dark contours/backings and #120D0A obsidian plate fill
    //    BEFORE Pass 2 ('foreground') paints ANY #FFE066 gold or #FF6B2B orange foregrounds (zero cutouts, zero strokePath).
    const cSmall = 4;
    const cBig = 7.5;
    const borderW = Math.max(1.5, 1.8 * Math.min(scale, 1.25));
    const hasFastTri = g != null && typeof g === 'object' && typeof g.fillTriangle === 'function';
    const proj = this.projScratch;
    let hasPlateProj = false;

    projectLocal(cx, cy, halfW - 3.5, -halfH + 3.5, cos, sin, scale, this.ptA);
    projectLocal(cx, cy, halfW + 4.5, -halfH - 3, cos, sin, scale, this.ptB);
    const trX0 = this.ptA.x;
    const trY0 = this.ptA.y;
    const trX1 = this.ptB.x;
    const trY1 = this.ptB.y;

    projectLocal(cx, cy, -halfW + 3.5, halfH - 3.5, cos, sin, scale, this.ptA);
    projectLocal(cx, cy, -halfW - 4.5, halfH + 3, cos, sin, scale, this.ptB);
    const blX0 = this.ptA.x;
    const blY0 = this.ptA.y;
    const blX1 = this.ptB.x;
    const blY1 = this.ptB.y;

    const tabLeft = -halfW + 3;
    const tabRight = -halfW + 39;
    const tabTop = -halfH - 11;
    const tabBottom = -halfH + 3.5;
    const interiorScale = resolveCritPlateInteriorFillScale(alpha);

    if (pass !== 'foreground' && validDraw) {
      const plateBackPad = Math.max(2.0, (borderW * 0.5 + 1.0) / scale);
      const chamferPad = plateBackPad * (2 - Math.SQRT2);
      const oHalfW = halfW + plateBackPad;
      const oHalfH = halfH + plateBackPad;
      const oCSmall = cSmall + chamferPad;
      const oCBig = cBig + chamferPad;

      if (interiorScale >= 1) {
        // Hold plateau (alpha >= 0.75): full solid outer contour + obsidian plate slab
        // Pass 1A: +2.0px expanded #0E1116 fill-only outer plate dark contour (WCAG >= 3.05:1)
        writeChamferedOctagon(buf, oHalfW, oHalfH, oCSmall, oCBig);
        fillFlatPolyFan(g, cx, cy, cos, sin, scale, buf, 8, COLOR_STROKE, 0.9 * alpha);

        // Pass 1B: Slim translucent 45-degree chamfered obsidian plate fill (#120D0A, 0.72 alpha)
        // Projected once into projScratch and reused in Pass 2 when pass === 'both'.
        writeChamferedOctagon(buf, halfW, halfH, cSmall, cBig);
        hasPlateProj = projectLocalRing(cx, cy, cos, sin, scale, buf, 8, proj);
        if (hasPlateProj) {
          fillProjectedConvexPoly(g, proj, 8, COLOR_CRIT_PLATE_BG, 0.72 * alpha);
        }
      } else {
        // Fade tail (alpha < 0.75): hollow mitered #0E1116 perimeter frame so interior slab
        // dissolves cleanly across (0.65, 0.75) and vanishes completely for alpha <= 0.65
        const iHalfW = Math.max(2, halfW - plateBackPad);
        const iHalfH = Math.max(2, halfH - plateBackPad);
        const iCSmall = Math.max(0.5, cSmall - chamferPad);
        const iCBig = Math.max(1.0, cBig - chamferPad);

        if (hasFastTri) {
          const innerProj = this.innerProjScratch;
          writeChamferedOctagon(buf, oHalfW, oHalfH, oCSmall, oCBig);
          const hasOuter = projectLocalRing(cx, cy, cos, sin, scale, buf, 8, proj);
          writeChamferedOctagon(buf, iHalfW, iHalfH, iCSmall, iCBig);
          const hasInner = projectLocalRing(cx, cy, cos, sin, scale, buf, 8, innerProj);

          // Pass 1A (hollow): 8 mitered perimeter dark-backing quads (16 tris, 0 interior cover)
          if (
            hasOuter &&
            hasInner &&
            typeof g.fillStyle === 'function' &&
            Number.isFinite(alpha) &&
            alpha > 0
          ) {
            let ringStyled = false;
            for (let i = 0; i < 8; i += 1) {
              const nextIdx = (i + 1) & 7;
              const ox0 = proj[i * 2]!;
              const oy0 = proj[i * 2 + 1]!;
              const ox1 = proj[nextIdx * 2]!;
              const oy1 = proj[nextIdx * 2 + 1]!;
              const ix0 = innerProj[i * 2]!;
              const iy0 = innerProj[i * 2 + 1]!;
              const ix1 = innerProj[nextIdx * 2]!;
              const iy1 = innerProj[nextIdx * 2 + 1]!;
              if (
                !isValidWebGLTri(ox0, oy0, ox1, oy1, ix1, iy1) ||
                !isValidWebGLTri(ox0, oy0, ix1, iy1, ix0, iy0)
              ) {
                continue;
              }
              if (!ringStyled) {
                g.fillStyle(COLOR_STROKE, 0.9 * alpha);
                ringStyled = true;
              }
              emitQuadFastOrFallback(g, ox0, oy0, ox1, oy1, ix1, iy1, ix0, iy0);
            }
          }

          // Pass 1A-interior + Pass 1B (C0-continuous dissolve across 0.65 < alpha < 0.75; completely omitted for alpha <= 0.65):
          // 1) Dissolve interior #0E1116 backing inside [0..iHalf] (disjoint from [iHalf..oHalf] perimeter ring, 0 overlap)
          // 2) Dissolve #120D0A obsidian slab across full [0..half] (matching alpha >= 0.75 inner border skirt, 0 cliff!)
          if (interiorScale > 0) {
            if (hasInner) {
              fillProjectedConvexPoly(g, innerProj, 8, COLOR_STROKE, 0.9 * alpha * interiorScale);
            }
            writeChamferedOctagon(buf, halfW, halfH, cSmall, cBig);
            hasPlateProj = projectLocalRing(cx, cy, cos, sin, scale, buf, 8, proj);
            if (hasPlateProj) {
              fillProjectedConvexPoly(
                g,
                proj,
                8,
                COLOR_CRIT_PLATE_BG,
                0.72 * alpha * interiorScale,
              );
            }
          }
        } else {
          // Canvas2D hollow perimeter dark backing stroke (0 interior fillPath when alpha <= 0.65)
          writeChamferedOctagon(buf, halfW, halfH, cSmall, cBig);
          strokeFlatPoly(
            g,
            cx,
            cy,
            cos,
            sin,
            scale,
            buf,
            8,
            Math.max(4.0 * scale, borderW + 2.0),
            COLOR_STROKE,
            0.9 * alpha,
          );

          if (interiorScale > 0) {
            // Pass 1A-interior dissolving #0E1116 inside [0..iHalf] (disjoint from perimeter stroke)
            writeChamferedOctagon(buf, iHalfW, iHalfH, iCSmall, iCBig);
            fillFlatPolyFan(
              g,
              cx,
              cy,
              cos,
              sin,
              scale,
              buf,
              8,
              COLOR_STROKE,
              0.9 * alpha * interiorScale,
            );

            // Pass 1B dissolving #120D0A obsidian slab across full [0..half] (C0-continuous with alpha >= 0.75)
            writeChamferedOctagon(buf, halfW, halfH, cSmall, cBig);
            fillFlatPolyFan(
              g,
              cx,
              cy,
              cos,
              sin,
              scale,
              buf,
              8,
              COLOR_CRIT_PLATE_BG,
              0.72 * alpha * interiorScale,
            );
          }
        }
      }

      // Pass 1C: Diagonal corner gleam dark backings (WCAG >= 4.1:1 over Bulwark aura)
      const gleamBackAlpha = alpha * 0.88;
      fillThickSegment(g, trX0, trY0, trX1, trY1, 3.6, COLOR_STROKE, gleamBackAlpha);
      fillThickSegment(g, blX0, blY0, blX1, blY1, 3.6, COLOR_STROKE, gleamBackAlpha);

      // Pass 1D: Protruding '暴击' tab +2.0px expanded #0E1116 fill-only outer dark contour
      const tabBackPad = Math.max(2.0, 1.7 / scale);
      buf[0] = tabLeft + 3 - tabBackPad;
      buf[1] = tabTop - tabBackPad;
      buf[2] = tabRight + tabBackPad;
      buf[3] = tabTop - tabBackPad;
      buf[4] = tabRight - 3 + tabBackPad;
      buf[5] = tabBottom + tabBackPad;
      buf[6] = tabLeft - tabBackPad;
      buf[7] = tabBottom + tabBackPad;
      fillFlatPolyFan(g, cx, cy, cos, sin, scale, buf, 4, COLOR_STROKE, resolveCritTabBackingAlpha(alpha));
    }

    if (pass !== 'backing') {
      if (validDraw) {
        // Pass 2A: Outer scorching gold border (#FFE066) strictly after all Pass-1 dark backings.
        // Clip top Edge 0 to begin cleanly at the slanted right edge of the '暴击' tab so the
        // gold border never bleeds horizontally across the lower third of '暴击' during fade tails.
        const tabRightAtTopEdge =
          tabRight - 3 * ((-halfH - tabTop) / Math.max(1e-6, tabBottom - tabTop)) - 0.35;
        const topEdgeLen = halfW - cBig - (-halfW + cSmall);
        const edge0StartU =
          topEdgeLen > 1e-6
            ? Math.min(0.95, clamp01((tabRightAtTopEdge - (-halfW + cSmall)) / topEdgeLen))
            : 0;
        if (hasFastTri) {
          if (!hasPlateProj) {
            writeChamferedOctagon(buf, halfW, halfH, cSmall, cBig);
            hasPlateProj = projectLocalRing(cx, cy, cos, sin, scale, buf, 8, proj);
          }
          if (hasPlateProj) {
            let borderStyled = false;
            for (let i = 0; i < 8; i += 1) {
              const nextIdx = (i + 1) & 7;
              const x0 = i === 0 ? proj[0]! + (proj[2]! - proj[0]!) * edge0StartU : proj[i * 2]!;
              const y0 = i === 0 ? proj[1]! + (proj[3]! - proj[1]!) * edge0StartU : proj[i * 2 + 1]!;
              borderStyled = tryEmitThickSegment(
                g,
                x0,
                y0,
                proj[nextIdx * 2]!,
                proj[nextIdx * 2 + 1]!,
                borderW,
                COLOR_CRIT_GOLD,
                alpha,
                borderStyled,
              );
            }
          }
        } else {
          writeChamferedOctagon(buf, halfW, halfH, cSmall, cBig);
          strokeOpenTopClippedPoly(
            g,
            cx,
            cy,
            cos,
            sin,
            scale,
            buf,
            8,
            edge0StartU,
            borderW,
            COLOR_CRIT_GOLD,
            alpha,
          );
        }

        // Pass 2B: Left 2.8px incandescent orange energy bar (#FF6B2B); dissolves with interior slab
        if (interiorScale > 0) {
          buf[0] = -halfW + 2.5;
          buf[1] = -halfH + 4.5;
          buf[2] = -halfW + 5.3;
          buf[3] = -halfH + 4.5;
          buf[4] = -halfW + 5.3;
          buf[5] = halfH - 7;
          buf[6] = -halfW + 2.5;
          buf[7] = halfH - 7;
          fillFlatPolyFan(g, cx, cy, cos, sin, scale, buf, 4, COLOR_CRIT_ACCENT, alpha * interiorScale);
        }

        // Pass 2C: Crisp diagonal corner gleam foreground strokes
        fillThickSegment(g, trX0, trY0, trX1, trY1, 1.6, COLOR_CRIT_GOLD, alpha * 0.88);
        fillThickSegment(g, blX0, blY0, blX1, blY1, 1.6, COLOR_CRIT_ACCENT, alpha * 0.88);

        // Pass 2D: Top-left slanted '暴击' orange-red micro-tab + gold top edge (WCAG AA dark ink)
        buf[0] = tabLeft + 3;
        buf[1] = tabTop;
        buf[2] = tabRight;
        buf[3] = tabTop;
        buf[4] = tabRight - 3;
        buf[5] = tabBottom;
        buf[6] = tabLeft;
        buf[7] = tabBottom;
        const tabDrawn = fillFlatPolyFan(g, cx, cy, cos, sin, scale, buf, 4, COLOR_CRIT_ACCENT, 0.96 * alpha);

        if (tabDrawn) {
          projectLocal(cx, cy, tabLeft + 3, tabTop, cos, sin, scale, this.ptA);
          projectLocal(cx, cy, tabRight, tabTop, cos, sin, scale, this.ptB);
          fillThickSegment(g, this.ptA.x, this.ptA.y, this.ptB.x, this.ptB.y, 1.4, COLOR_CRIT_GOLD, alpha);
        }

        projectLocal(
          cx,
          cy,
          (tabLeft + tabRight) * 0.5,
          (tabTop + tabBottom) * 0.5 + (badgeSlot.isBakedImage ? 0 : 0.4),
          cos,
          sin,
          scale,
          this.ptScratch,
        );
        const bx = this.ptScratch.x;
        const by = this.ptScratch.y;
        if (tabDrawn && isSafeCoord(bx) && isSafeCoord(by)) {
          const badgeScale = badgeSlot.isBakedImage ? scale / badgeSlot.appliedResolution : scale;
          const badgeObj = badgeSlot.obj;
          if (badgeSlot.lastX !== bx || badgeSlot.lastY !== by) {
            badgeObj.setPosition(bx, by);
            badgeSlot.lastX = bx;
            badgeSlot.lastY = by;
          }
          if (badgeSlot.lastRotation !== tiltRad) {
            badgeObj.setRotation(tiltRad);
            badgeSlot.lastRotation = tiltRad;
          }
          if (badgeSlot.lastScale !== badgeScale) {
            badgeObj.setScale(badgeScale);
            badgeSlot.lastScale = badgeScale;
          }
          if (badgeSlot.lastAlpha !== alpha) {
            badgeObj.setAlpha(alpha);
            badgeSlot.lastAlpha = alpha;
          }
          if (!badgeSlot.visible) {
            badgeObj.setVisible(true);
            badgeSlot.visible = true;
          }
        } else if (badgeSlot.visible) {
          badgeSlot.obj.setVisible(false);
          badgeSlot.visible = false;
        }
      } else if (badgeSlot.visible) {
        badgeSlot.obj.setVisible(false);
        badgeSlot.visible = false;
      }
    }

    // Center main crit integer cleanly inside compact plate (2px right to balance left orange bar)
    projectLocal(cx, cy, 2, 1, cos, sin, scale, outTextPos);
  }

  private applyMainTextStyle(
    slot: PooledMainText,
    item: DamageNumberItem,
    fontSizePx: number,
  ): void {
    this.applyMainTextStyleFields(
      slot,
      tierToIndex(item.tier),
      fontSizePx,
      item.color,
      item.strokeColor,
      item.text,
    );
  }

  private applyMainTextStyleFields(
    slot: PooledMainText,
    tierIdx: TierIndex,
    fontSizePx: number,
    color: string,
    strokeColor: string,
    text: string,
  ): void {
    const obj = slot.obj;
    const internal = obj as unknown as PhaserTextInternal;
    const targetDepth = tierIdx === 2 ? 39 : 37;

    if (isEligibleWebGLText(internal)) {
      const renderer = internal.renderer!;
      const frame = internal.frame!;
      const source = frame.source!;
      const style = internal.style!;
      const resolution = this.textResolution;

      if (
        (this.sharedGlyphRenderer !== null && this.sharedGlyphRenderer !== renderer) ||
        (this.sharedGlyphResolution !== 0 && this.sharedGlyphResolution !== resolution)
      ) {
        this.invalidateSharedGlyphCacheMidPass(slot);
      }

      // While repairing earlier slots inside invalidateSharedGlyphCacheMidPass (or if cache is
      // bound to another renderer/resolution), render this slot unshared on its own renderer so
      // sharedGlyphEntries/freeSharedGlyphTextures/sharedGlyphRenderer remain strictly homogeneous.
      const allowSharedCache =
        !this.invalidatingSharedGlyphCacheMidPass &&
        (this.sharedGlyphRenderer === null || this.sharedGlyphRenderer === renderer) &&
        (this.sharedGlyphResolution === 0 || this.sharedGlyphResolution === resolution);

      const boundEntry = slot.sharedGlyphEntry;
      // Zero-allocation stationary fast path (~97% of damage-number frames): check scalars BEFORE allocating cache key
      if (
        allowSharedCache &&
        boundEntry !== null &&
        slot.lastTier === tierIdx &&
        slot.lastFontSizePx === fontSizePx &&
        slot.color === color &&
        slot.strokeColor === strokeColor &&
        slot.text === text &&
        slot.appliedResolution === resolution &&
        style.resolution === resolution &&
        source.glTexture === boundEntry.glTexture &&
        boundEntry.glTexture.webGLTexture != null &&
        boundEntry.glTexture.webGLTexture === boundEntry.expectedWebGLTexture
      ) {
        if (slot.depth !== targetDepth) {
          obj.setDepth(targetDepth);
          slot.depth = targetDepth;
        }
        return;
      }

      // Zero-allocation fast path for unshared overflow slots (e.g. >96 distinct pinned glyphs): avoid 60 FPS redraws
      if (
        boundEntry === null &&
        !slot.detachedFromShared &&
        slot.styleSynced &&
        slot.appliedResolution === resolution &&
        style.resolution === resolution &&
        slot.lastTier === tierIdx &&
        slot.lastFontSizePx === fontSizePx &&
        slot.color === color &&
        slot.strokeColor === strokeColor &&
        slot.text === text &&
        source.glTexture !== null &&
        !this.ownedSharedGlyphTextures.has(source.glTexture) &&
        source.glTexture.webGLTexture != null
      ) {
        if (slot.depth !== targetDepth) {
          obj.setDepth(targetDepth);
          slot.depth = targetDepth;
        }
        return;
      }

      let key = '';
      if (allowSharedCache) {
        key = `${tierIdx}\u0000${fontSizePx}\u0000${color}\u0000${strokeColor}\u0000${text}`;

        let hit = this.sharedGlyphEntries.get(key);
        if (hit !== undefined) {
          if (
            hit.glTexture.webGLTexture != null &&
            hit.glTexture.webGLTexture === hit.expectedWebGLTexture
          ) {
            // Promote to MRU in shared glyph LRU
            this.sharedGlyphEntries.delete(key);
            this.sharedGlyphEntries.set(key, hit);

            if (slot.sharedGlyphEntry !== hit) {
              this.detachSlotSharedGlyph(slot);
            }
            if (
              source.glTexture !== null &&
              source.glTexture !== hit.glTexture &&
              !this.ownedSharedGlyphTextures.has(source.glTexture)
            ) {
              this.recycleOrDeleteUnsharedTexture(renderer, source.glTexture);
            }
            if (slot.appliedResolution !== resolution || style.resolution !== resolution) {
              setPhaserTextResolutionFieldsOnly(obj, resolution);
              slot.appliedResolution = resolution;
            }
            internal._text = text;
            style.color = color;
            // Bind texture + pin ownership BEFORE applyCachedEntryGeometry so any throw cannot orphan an unpinned alias
            source.glTexture = hit.glTexture;
            if (slot.sharedGlyphEntry !== hit) {
              hit.pinCount += 1;
              slot.sharedGlyphEntry = hit;
            }
            applyCachedEntryGeometry(internal, frame, source, hit);
            const styleDiffers =
              slot.lastTier !== tierIdx ||
              slot.lastFontSizePx !== fontSizePx ||
              slot.color !== color ||
              slot.strokeColor !== strokeColor;
            if (styleDiffers) {
              slot.styleSynced = false;
            }
            slot.lastTier = tierIdx;
            slot.lastFontSizePx = fontSizePx;
            slot.color = color;
            slot.strokeColor = strokeColor;
            slot.text = text;
            slot.detachedFromShared = false;
            if (slot.depth !== targetDepth) {
              obj.setDepth(targetDepth);
              slot.depth = targetDepth;
            }
            return;
          }
          // Handle was invalidated mid-pass; flush stale pool and repair/hide any earlier visible slots
          this.invalidateSharedGlyphCacheMidPass(slot);
          hit = undefined;
        }
      }

      // Shared WebGL glyph cache miss:
      // Step 1: Decouple MAX_SHARED_GLYPH_ENTRIES capacity enforcement from destination texture selection
      //         so newly allocated / recycled textures can NEVER grow sharedGlyphEntries beyond 96!
      this.detachSlotSharedGlyph(slot);
      let canCache =
        allowSharedCache &&
        (this.sharedGlyphRenderer === null || this.sharedGlyphRenderer === renderer) &&
        (this.sharedGlyphResolution === 0 || this.sharedGlyphResolution === resolution);
      let evictedTex: WebGLTextureLike | null = null;
      if (canCache && this.sharedGlyphEntries.size >= MAX_SHARED_GLYPH_ENTRIES) {
        let victimKey: string | undefined;
        let victimEntry: SharedDamageGlyphEntry | undefined;
        for (const [candidateKey, candidate] of this.sharedGlyphEntries) {
          if (candidate.pinCount === 0) {
            victimKey = candidateKey;
            victimEntry = candidate;
            break;
          }
        }
        if (victimKey !== undefined && victimEntry !== undefined) {
          this.sharedGlyphEntries.delete(victimKey);
          this.ownedSharedGlyphTextures.delete(victimEntry.glTexture);
          evictedTex = victimEntry.glTexture;
        } else {
          // All MAX_SHARED_GLYPH_ENTRIES cached glyphs are actively pinned: keep slot unshared
          canCache = false;
        }
      }

      // Step 2: Independently pick destination texture (never reuse a dead webGLTexture == null wrapper in-place)
      if (
        source.glTexture !== null &&
        !this.ownedSharedGlyphTextures.has(source.glTexture) &&
        source.glTexture.webGLTexture == null
      ) {
        this.recycleOrDeleteUnsharedTexture(renderer, source.glTexture);
        source.glTexture = null;
      }
      if (evictedTex !== null && evictedTex.webGLTexture == null) {
        this.recycleOrDeleteUnsharedTexture(renderer, evictedTex);
        evictedTex = null;
      }
      let borrowedTex: WebGLTextureLike | null = null;
      if (source.glTexture !== null && !this.ownedSharedGlyphTextures.has(source.glTexture)) {
        // Keep slot's own live unowned texture in-place; recycle/delete any evicted texture so 0 textures leak
        if (evictedTex !== null) {
          this.recycleOrDeleteUnsharedTexture(renderer, evictedTex);
        }
      } else if (evictedTex !== null && evictedTex.webGLTexture != null) {
        borrowedTex = evictedTex;
        source.glTexture = evictedTex;
      } else {
        while (
          allowSharedCache &&
          (this.sharedGlyphRenderer === null || this.sharedGlyphRenderer === renderer) &&
          this.freeSharedGlyphTextures.length > 0
        ) {
          const candidate = this.freeSharedGlyphTextures.pop()!;
          if (candidate.webGLTexture != null) {
            borrowedTex = candidate;
            break;
          }
          this.recycleOrDeleteUnsharedTexture(renderer, candidate);
        }
        source.glTexture = borrowedTex;
      }

      const resolutionChanged =
        slot.appliedResolution !== resolution || style.resolution !== resolution;
      if (resolutionChanged) {
        setPhaserTextResolutionFieldsOnly(obj, resolution);
        slot.appliedResolution = resolution;
      }

      const styleChanged =
        !slot.styleSynced ||
        slot.lastTier !== tierIdx ||
        slot.lastFontSizePx !== fontSizePx ||
        slot.color !== color ||
        slot.strokeColor !== strokeColor;

      try {
        let rendered = false;
        if (styleChanged) {
          const isCrit = tierIdx === 2;
          const fontWeight = isCrit ? '900' : '800';
          const strokeW = isCrit ? 6 : 5;
          const stylePayload = slot.stylePayload;
          stylePayload.fontSize = resolveFontSizeStr(fontSizePx);
          stylePayload.fontStyle = fontWeight;
          stylePayload.color = color;
          stylePayload.stroke = strokeColor;
          stylePayload.strokeThickness = strokeW;
          stylePayload.resolution = resolution;
          stylePayload.shadow = isCrit
            ? CRIT_TEXT_SHADOW
            : tierIdx === 1
              ? ARMORED_TEXT_SHADOW
              : DEFAULT_TEXT_SHADOW;
          const tierMetrics = this.metricsCacheByTier[tierIdx];
          const cachedMetrics = tierMetrics.get(fontSizePx);
          stylePayload.metrics = cachedMetrics;
          if (typeof obj.style?.setStyle === 'function') {
            const needsTextCall = internal._text !== text;
            if (cachedMetrics === undefined && needsTextCall) {
              (obj.style as unknown as { metrics?: unknown }).metrics = null;
              obj.style.setStyle(stylePayload, false, false);
            } else {
              obj.style.setStyle(stylePayload, !needsTextCall, false);
              if (!needsTextCall) {
                rendered = true;
              }
            }
            if (cachedMetrics === undefined) {
              const measured = readTextMetrics(obj);
              if (measured !== undefined && measured.fontSize > 0) {
                this.cacheTierMetrics(tierIdx, fontSizePx, measured);
              }
            }
          } else {
            obj.setStyle(stylePayload);
            rendered = true;
          }
          slot.styleSynced = true;
          slot.lastTier = tierIdx;
          slot.lastFontSizePx = fontSizePx;
          slot.color = color;
          slot.strokeColor = strokeColor;
        }
        if (internal._text !== text) {
          obj.setText(text);
          rendered = true;
        } else if (!rendered) {
          internal.updateText!();
        }
        slot.text = text;
      } catch (err) {
        slot.styleSynced = false;
        slot.text = '';
        const hasValidTex = hasValidWebGLTexture(source.glTexture);
        slot.detachedFromShared = !hasValidTex;
        if (!hasValidTex && slot.visible) {
          obj.setVisible(false);
          slot.visible = false;
        }
        if (borrowedTex !== null && source.glTexture !== borrowedTex) {
          this.recycleOrDeleteUnsharedTexture(renderer, borrowedTex);
        }
        throw err;
      }

      // Reconcile frame/source dimensions with actual uploaded canvas (Phaser 3.90 Text.js:1309 parity)
      syncFrameDimensionsToCanvas(internal, frame, source, resolution);
      const producedTex = source.glTexture;
      slot.detachedFromShared = !hasValidWebGLTexture(producedTex);

      if (canCache && hasValidWebGLTexture(producedTex)) {
        const entry: SharedDamageGlyphEntry = {
          key,
          glTexture: producedTex,
          expectedWebGLTexture: producedTex.webGLTexture,
          frameWidth: frame.width,
          frameHeight: frame.height,
          width: internal.width,
          height: internal.height,
          displayOriginX: internal.displayOriginX,
          displayOriginY: internal.displayOriginY,
          pinCount: 1,
        };
        this.sharedGlyphEntries.set(key, entry);
        this.ownedSharedGlyphTextures.add(producedTex);
        slot.sharedGlyphEntry = entry;
        this.sharedGlyphResolution = resolution;
        this.attachSharedGlyphRestoreListener(renderer);
      }

      if (slot.depth !== targetDepth) {
        obj.setDepth(targetDepth);
        slot.depth = targetDepth;
      }
      return;
    }

    // Canvas2D / Headless / Node-mock / WebGL contextLost fallback path
    if (
      this.sharedGlyphEntries.size > 0 ||
      this.freeSharedGlyphTextures.length > 0 ||
      slot.sharedGlyphEntry !== null
    ) {
      this.invalidateSharedGlyphCacheMidPass(slot);
    }

    const resolutionChanged = slot.appliedResolution !== this.textResolution;
    const styleChanged =
      !slot.styleSynced ||
      slot.lastTier !== tierIdx ||
      slot.lastFontSizePx !== fontSizePx ||
      slot.color !== color ||
      slot.strokeColor !== strokeColor;
    const objTextDiffers =
      typeof internal._text === 'string' ? internal._text !== text : slot.text !== text;
    const textChanged = slot.text !== text || objTextDiffers;
    const needsRebindRedraw =
      slot.detachedFromShared ||
      (internal.renderer?.gl != null &&
        internal.frame?.source != null &&
        !hasValidWebGLTexture(internal.frame.source.glTexture));

    if (!resolutionChanged && !styleChanged && !textChanged && !needsRebindRedraw) {
      if (slot.depth !== targetDepth) {
        obj.setDepth(targetDepth);
        slot.depth = targetDepth;
      }
      return;
    }

    if (!styleChanged && !textChanged && !needsRebindRedraw) {
      // Exact cached text & style reused after resize: perform 1 resolution sync upload
      syncPhaserTextResolution(obj, this.textResolution);
      slot.appliedResolution = this.textResolution;
      if (slot.depth !== targetDepth) {
        obj.setDepth(targetDepth);
        slot.depth = targetDepth;
      }
      return;
    }

    if (internal.renderer?.gl != null && internal.frame?.source != null) {
      const srcTex = internal.frame.source.glTexture;
      if (srcTex != null && !hasValidWebGLTexture(srcTex)) {
        if (
          !this.ownedSharedGlyphTextures.has(srcTex) &&
          typeof internal.renderer.deleteTexture === 'function'
        ) {
          try {
            internal.renderer.deleteTexture(srcTex);
          } catch {
            // Isolate deletion failure on dead null-handle wrapper
          }
        }
        internal.frame.source.glTexture = null;
      }
    }

    if (resolutionChanged) {
      // Update style.resolution + frame.source.resolution directly (zero premature upload);
      // the single GPU texture upload occurs below in setStyle(..., true) or setText(text).
      setPhaserTextResolutionFieldsOnly(obj, this.textResolution);
      slot.appliedResolution = this.textResolution;
    }

    let rendered = false;
    if (styleChanged) {
      const isCrit = tierIdx === 2;
      const fontWeight = isCrit ? '900' : '800';
      const strokeW = isCrit ? 6 : 5;
      const stylePayload = slot.stylePayload;
      stylePayload.fontSize = resolveFontSizeStr(fontSizePx);
      stylePayload.fontStyle = fontWeight;
      stylePayload.color = color;
      stylePayload.stroke = strokeColor;
      stylePayload.strokeThickness = strokeW;
      stylePayload.resolution = this.textResolution;
      stylePayload.shadow = isCrit
        ? CRIT_TEXT_SHADOW
        : tierIdx === 1
          ? ARMORED_TEXT_SHADOW
          : DEFAULT_TEXT_SHADOW;
      const tierMetrics = this.metricsCacheByTier[tierIdx];
      const cachedMetrics = tierMetrics.get(fontSizePx);
      stylePayload.metrics = cachedMetrics;
      if (typeof obj.style?.setStyle === 'function') {
        if (cachedMetrics === undefined && objTextDiffers) {
          // Null style.metrics so Phaser 3.90 TextStyle.js:438 calls MeasureText(this) with
          // updateText=false (0 uploads here), deferring the single GPU upload to obj.setText().
          (obj.style as unknown as { metrics?: unknown }).metrics = null;
          obj.style.setStyle(stylePayload, false, false);
        } else {
          const shouldUpdateText = !objTextDiffers;
          obj.style.setStyle(stylePayload, shouldUpdateText, false);
          if (shouldUpdateText) {
            rendered = true;
          }
        }
        if (cachedMetrics === undefined) {
          const measured = readTextMetrics(obj);
          if (measured !== undefined && measured.fontSize > 0) {
            this.cacheTierMetrics(tierIdx, fontSizePx, measured);
          }
        }
      } else {
        obj.setStyle(stylePayload);
        rendered = true;
      }
      slot.styleSynced = true;
      slot.lastTier = tierIdx;
      slot.lastFontSizePx = fontSizePx;
      slot.color = color;
      slot.strokeColor = strokeColor;
    }

    if (objTextDiffers) {
      obj.setText(text);
      slot.text = text;
      rendered = true;
    } else if (!rendered && (textChanged || needsRebindRedraw) && typeof internal.updateText === 'function') {
      internal.updateText();
      slot.text = text;
      rendered = true;
    } else if (slot.text !== text) {
      slot.text = text;
    }

    if (needsRebindRedraw && internal.frame?.source) {
      syncFrameDimensionsToCanvas(internal, internal.frame, internal.frame.source, this.textResolution);
    }
    slot.detachedFromShared =
      internal.renderer?.gl != null &&
      internal.frame?.source != null &&
      !hasValidWebGLTexture(internal.frame.source.glTexture);

    if (slot.depth !== targetDepth) {
      obj.setDepth(targetDepth);
      slot.depth = targetDepth;
    }
  }

  render(
    items: readonly DamageNumberItem[],
    pendingSlashes: readonly PendingImpactSlash[] = EMPTY_SLASHES,
    flashIntensity = 1,
    dtMs?: number,
  ): void {
    if (this.destroyed) {
      return;
    }

    this.globalBrightBurstOpenedThisFrame = false;
    this.renderFrameGen = (this.renderFrameGen + 1) >>> 0;
    if (this.renderFrameGen === 0) {
      this.renderFrameGen = 1;
      for (let i = 0; i < this.mainTexts.length; i += 1) {
        const slot = this.mainTexts[i];
        if (slot) {
          slot.seenGen = 0;
          slot.renderedInPassGen = 0;
        }
      }
      for (let i = 0; i < this.critBadges.length; i += 1) {
        const badge = this.critBadges[i];
        if (badge) {
          badge.seenGen = 0;
        }
      }
      this.slashDecisionSeenGen.fill(0);
    }
    const frameGen = this.renderFrameGen;

    // Advance shared + per-channel >= 340ms bright refractory cooldowns (explicit dtMs -> monotonic scene.time.now -> surviving item ageMs delta)
    const sceneTimeNow = (this.scene as unknown as { time?: { now?: number } }).time?.now;
    const hasFiniteSceneTime =
      typeof sceneTimeNow === 'number' &&
      Number.isFinite(sceneTimeNow) &&
      sceneTimeNow >= 0 &&
      sceneTimeNow <= MAX_SAFE_VISUAL_TIME_MS;
    const hasLastSceneTime =
      Number.isFinite(this.lastSceneTimeNow) &&
      this.lastSceneTimeNow >= 0 &&
      this.lastSceneTimeNow <= MAX_SAFE_VISUAL_TIME_MS;
    const hasCorruptedLastSceneTime = !hasLastSceneTime && !Number.isNaN(this.lastSceneTimeNow);
    const isBackwardsSceneClock =
      hasFiniteSceneTime && hasLastSceneTime && sceneTimeNow < this.lastSceneTimeNow;
    let isInvalidSceneJump = sceneTimeNow !== undefined && !hasFiniteSceneTime;
    let sceneDt = 0;
    if (hasCorruptedLastSceneTime) {
      this.lastSceneTimeNow = hasFiniteSceneTime ? sceneTimeNow : Number.NaN;
    } else if (hasFiniteSceneTime) {
      if (hasLastSceneTime) {
        if (sceneTimeNow > this.lastSceneTimeNow) {
          const safeDelta = sanitizeCooldownDtMs(sceneTimeNow - this.lastSceneTimeNow);
          if (safeDelta > 0) {
            sceneDt = safeDelta;
            this.lastSceneTimeNow = sceneTimeNow;
          } else {
            isInvalidSceneJump = true;
          }
        }
      } else {
        this.lastSceneTimeNow = sceneTimeNow;
      }
    }

    let frameDt = 0;
    if (dtMs !== undefined) {
      // Authoritative explicit dtMs: zero/negative/non-finite/>MAX_SAFE_COOLDOWN_DT_MS fail closed with NO fallthrough
      frameDt = sanitizeCooldownDtMs(dtMs);
    } else if (sceneDt > 0) {
      frameDt = sceneDt;
    } else if (
      !hasCorruptedLastSceneTime &&
      !isBackwardsSceneClock &&
      !isInvalidSceneJump &&
      this.mainSlotById.size > 0
    ) {
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (!item) {
          continue;
        }
        const idx = this.mainSlotById.get(item.id);
        if (idx === undefined) {
          continue;
        }
        const existingSlot = this.mainTexts[idx];
        if (
          existingSlot &&
          Number.isFinite(existingSlot.lastAgeMs) &&
          Number.isFinite(item.ageMs) &&
          item.ageMs > existingSlot.lastAgeMs
        ) {
          const delta = sanitizeCooldownDtMs(item.ageMs - existingSlot.lastAgeMs);
          if (delta > frameDt) {
            frameDt = delta;
          }
        }
      }
    }
    this.globalBrightCdMs = tickRenderBrightCooldown(this.globalBrightCdMs, frameDt);
    this.critSlashBrightCdMs = tickRenderBrightCooldown(this.critSlashBrightCdMs, frameDt);
    this.normalBaselineBrightCdMs = tickRenderBrightCooldown(
      this.normalBaselineBrightCdMs,
      frameDt,
    );
    const safePendingExternalCd =
      !Number.isFinite(this.pendingExternalBrightCdMs) || this.pendingExternalBrightCdMs < 0
        ? DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
        : Math.min(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS, this.pendingExternalBrightCdMs);
    if (safePendingExternalCd > this.globalBrightCdMs) {
      this.globalBrightCdMs = safePendingExternalCd;
    }
    this.pendingExternalBrightCdMs = 0;

    const safeFlashIntensity = resolveSafeIntensity01(true, flashIntensity);
    if (typeof this.baseGfx?.clear === 'function') {
      this.baseGfx.clear();
    }
    if (typeof this.critGfx?.clear === 'function') {
      this.critGfx.clear();
    }
    this.baseOpCount = 0;
    this.resetCritOps();

    // Queue immediate frame-0 crit X-slashes for pool-level 2-Pass baseGfx flush
    // (gated by >= 340ms bright refractory cooldown; active bright slashes finish uninterrupted)
    for (let i = 0; i < pendingSlashes.length; i += 1) {
      const slash = pendingSlashes[i];
      if (!slash) {
        continue;
      }
      const slashAlpha = clamp01(finiteOr(slash.alpha, 1));
      const ox = finiteOr(slash.originX, 0);
      const oy = finiteOr(slash.originY, 0);
      const tx = finiteOr(slash.targetX, 0);
      const ty = finiteOr(slash.targetY, 0);
      if (
        slashAlpha > 0.01 &&
        isSafeCenterCoord(ox) &&
        isSafeCenterCoord(oy) &&
        isSafeCenterCoord(tx) &&
        isSafeCenterCoord(ty)
      ) {
        if (this.resolveCritSlashBright(slash.id)) {
          this.enqueueBaseSlash(ox, oy, tx, ty, slashAlpha);
        }
      } else {
        this.markSlashDecisionSeen(slash.id, frameGen);
      }
    }

    // Pass 1: stamp seenGen on surviving visible slots/badges/slashes and release expired or tail-snapped ones (zero Set GC)
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item) {
        continue;
      }
      const visibleAlpha = resolveCrispDamageNumberAlpha(
        item.alpha,
        item.ageMs,
        item.lifetimeMs,
        item.tier,
      );
      if (visibleAlpha > 0 && isSafeCenterCoord(item.x) && isSafeCenterCoord(item.y)) {
        const mainIdx = this.mainSlotById.get(item.id);
        if (mainIdx !== undefined) {
          const existingSlot = this.mainTexts[mainIdx];
          if (existingSlot) {
            existingSlot.seenGen = frameGen;
            existingSlot.pendingTier = tierToIndex(item.tier);
          }
        }
        if (item.tier === 'crit') {
          const badgeIdx = this.badgeSlotById.get(item.id);
          if (badgeIdx !== undefined) {
            const existingBadge = this.critBadges[badgeIdx];
            if (existingBadge) {
              existingBadge.seenGen = frameGen;
            }
          }
        }
      }
      if (item.tier === 'crit') {
        this.markSlashDecisionSeen(item.id, frameGen);
      }
    }

    if (this.mainSlotById.size > 0) {
      for (let i = 0; i < this.mainTexts.length; i += 1) {
        const slot = this.mainTexts[i];
        if (!slot) {
          continue;
        }
        const id = slot.boundItemId;
        if (id !== null && slot.seenGen !== frameGen) {
          this.detachSlotSharedGlyph(slot);
          slot.boundItemId = null;
          slot.seenGen = 0;
          slot.renderedInPassGen = 0;
          slot.pendingTier = 0;
          slot.lastAgeMs = Number.NaN;
          slot.brightBaseline = false;
          slot.baselineEvaluated = false;
          if (slot.visible) {
            slot.obj.setVisible(false);
            slot.visible = false;
          }
          this.mainSlotById.delete(id);
        }
      }
    }

    if (this.badgeSlotById.size > 0) {
      for (let i = 0; i < this.critBadges.length; i += 1) {
        const badge = this.critBadges[i];
        if (!badge) {
          continue;
        }
        const id = badge.boundItemId;
        if (id !== null && badge.seenGen !== frameGen) {
          badge.boundItemId = null;
          badge.seenGen = 0;
          if (badge.visible) {
            badge.obj.setVisible(false);
            badge.visible = false;
          }
          this.badgeSlotById.delete(id);
        }
      }
    }

    // Pre-validate shared WebGL glyph cache health BEFORE Pass 2 iterates items so stale handles
    // or context loss can never invalidate already-rendered slots mid-frame.
    this.validateSharedGlyphCacheBeforeRender();

    // Pass 2: render using stable id-bound slots; prioritize crit -> normal -> armored when saturated
    const tierOrder = items.length > this.capacity ? TIER_OVERFLOW_ORDER : TIER_RENDER_ORDER;
    this.inRenderPass2 = true;
    try {
      for (let t = 0; t < tierOrder.length; t += 1) {
        const targetTier = tierOrder[t];
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i];
          if (!item || item.tier !== targetTier) {
            continue;
          }

          const rawAlpha = clamp01(finiteOr(item.alpha, 1));
          const ageMs = finiteOr(item.ageMs, 0);
          const lifetimeMs = finiteOr(item.lifetimeMs, 0);
          const alpha = resolveCrispDamageNumberAlpha(rawAlpha, ageMs, lifetimeMs, item.tier);

          if (
            !(alpha > 0) ||
            !isSafeCenterCoord(item.x) ||
            !isSafeCenterCoord(item.y)
          ) {
            continue;
          }

          const fontSizePx = Math.min(48, Math.max(8, Math.round(finiteOr(item.fontSizePx, 26))));
          const slot = this.acquireMainSlot(
            item.id,
            item.tier,
            fontSizePx,
            item.color,
            item.strokeColor,
            item.text,
          );
          if (!slot) {
            continue;
          }

          const cx = finiteOr(item.x, 0);
          const cy = finiteOr(item.y, 0);
          const scale = Math.min(2.5, Math.max(0.5, finiteOr(item.scale, 1)));
          const tiltRad = finiteOr(item.tiltRad, 0);
          slot.lastAgeMs = ageMs;

          // Validate & upload main text texture BEFORE emitting any tier backing/badge or consuming bright cooldowns
          // so a missing/broken WebGL glyph never leaves an empty crit plate, orphan '暴击' badge, or burned refractory window.
          this.applyMainTextStyle(slot, item, fontSizePx);
          const obj = slot.obj;
          const objInternal = obj as unknown as PhaserTextInternal;
          if (this.isMissingWebGLTexture(objInternal)) {
            if (slot.visible) {
              obj.setVisible(false);
              slot.visible = false;
            }
            if (item.tier === 'crit') {
              const existingBadgeIdx = this.badgeSlotById.get(item.id);
              if (existingBadgeIdx !== undefined) {
                const existingBadge = this.critBadges[existingBadgeIdx];
                if (existingBadge) {
                  existingBadge.boundItemId = null;
                  existingBadge.seenGen = 0;
                  if (existingBadge.visible) {
                    existingBadge.obj.setVisible(false);
                    existingBadge.visible = false;
                  }
                }
                this.badgeSlotById.delete(item.id);
              }
            }
            continue;
          }
          slot.renderedInPassGen = frameGen;

          let textX = cx;
          let textY = cy;

          if (item.tier === 'armored') {
            this.enqueueBaseArmored(item.text.length, fontSizePx, cx, cy, scale, alpha);
            textX = cx + 4 * scale;
          } else if (item.tier === 'normal') {
            if (
              !slot.baselineEvaluated &&
              ageMs >= 0 &&
              ageMs < 100 &&
              clamp01(1 - ageMs / 100) * alpha > 0.01
            ) {
              slot.baselineEvaluated = true;
              let isBright = false;
              if (
                !Number.isFinite(this.normalBaselineBrightCdMs) ||
                this.normalBaselineBrightCdMs < 0 ||
                this.normalBaselineBrightCdMs > DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
              ) {
                this.normalBaselineBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
              } else if (this.normalBaselineBrightCdMs <= 0) {
                this.normalBaselineBrightCdMs = 0;
                if (this.consumeGlobalBrightBurst()) {
                  isBright = true;
                  this.normalBaselineBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
                }
              }
              slot.brightBaseline = isBright;
            }
            if (slot.brightBaseline) {
              this.enqueueBaseNormalBaseline(item.text.length, fontSizePx, ageMs, cx, cy, scale, alpha);
            }
          } else {
            const badge = this.acquireCritBadge(item.id);
            if (badge) {
              const cos = Math.cos(tiltRad);
              const sin = Math.sin(tiltRad);
              projectLocal(cx, cy, 2, 1, cos, sin, scale, this.ptTextOut);
              this.enqueueCritOp(item, fontSizePx, cx, cy, scale, alpha, tiltRad, badge, slot);
              textX = this.ptTextOut.x;
              textY = this.ptTextOut.y;
            }
          }

          if (slot.lastX !== textX || slot.lastY !== textY) {
            obj.setPosition(textX, textY);
            slot.lastX = textX;
            slot.lastY = textY;
          }
          if (slot.lastRotation !== tiltRad) {
            obj.setRotation(tiltRad);
            slot.lastRotation = tiltRad;
          }
          if (slot.lastScale !== scale) {
            obj.setScale(scale);
            slot.lastScale = scale;
          }
          if (slot.lastAlpha !== alpha) {
            obj.setAlpha(alpha);
            slot.lastAlpha = alpha;
          }
          if (!slot.visible) {
            obj.setVisible(true);
            slot.visible = true;
          }
        }
      }
    } finally {
      this.inRenderPass2 = false;
    }

    // Flush ALL queued critGfx ops in strict pool-level 2-Pass (Pass 1 dark backings -> Pass 2 bright foregrounds + badges)
    // strictly after Pass-2 glyph validation finishes so mid-pass cache invalidation never leaves empty crit plates.
    this.flushCritGfx();

    // Flush ALL queued baseGfx ops in strict pool-level 2-Pass (Pass 1 dark COLOR_STROKE -> Pass 2 bright foregrounds)
    this.flushBaseGfx(safeFlashIntensity);

    // Prune expired crit slash decisions in-place (zero allocations) so tracked IDs stay bounded to active crits
    let k = 0;
    while (k < this.slashDecisionCount) {
      if (this.slashDecisionSeenGen[k] === frameGen) {
        k += 1;
      } else {
        this.slashDecisionCount -= 1;
        if (k < this.slashDecisionCount) {
          this.slashDecisionIds[k] = this.slashDecisionIds[this.slashDecisionCount]!;
          this.slashDecisionBright[k] = this.slashDecisionBright[this.slashDecisionCount]!;
          this.slashDecisionSeenGen[k] = this.slashDecisionSeenGen[this.slashDecisionCount]!;
        }
        this.slashDecisionIds[this.slashDecisionCount] = -1;
        this.slashDecisionBright[this.slashDecisionCount] = 0;
        this.slashDecisionSeenGen[this.slashDecisionCount] = 0;
      }
    }
  }

  notifyExternalBrightBurst(cooldownMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS): void {
    if (this.destroyed) {
      return;
    }
    const safeCooldown =
      Number.isFinite(cooldownMs) && cooldownMs > 0
        ? Math.min(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS, cooldownMs)
        : 0;
    if (
      Number.isFinite(this.globalBrightCdMs) &&
      this.globalBrightCdMs > DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
    ) {
      this.globalBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
    }
    if (
      !Number.isFinite(this.pendingExternalBrightCdMs) ||
      this.pendingExternalBrightCdMs < 0 ||
      this.pendingExternalBrightCdMs > DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
    ) {
      this.pendingExternalBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
    } else if (safeCooldown > this.pendingExternalBrightCdMs) {
      this.pendingExternalBrightCdMs = safeCooldown;
    } else if (this.pendingExternalBrightCdMs === 0) {
      this.pendingExternalBrightCdMs = 0;
    }
  }

  get globalBrightCooldownRemainingMs(): number {
    const safeGlobal =
      !Number.isFinite(this.globalBrightCdMs) ||
      this.globalBrightCdMs < 0 ||
      this.globalBrightCdMs > DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
        ? DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
        : this.globalBrightCdMs === 0
          ? 0
          : this.globalBrightCdMs;
    const safePending =
      !Number.isFinite(this.pendingExternalBrightCdMs) ||
      this.pendingExternalBrightCdMs < 0 ||
      this.pendingExternalBrightCdMs > DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
        ? DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
        : this.pendingExternalBrightCdMs === 0
          ? 0
          : this.pendingExternalBrightCdMs;
    return Math.max(safeGlobal, safePending);
  }

  get openedBrightBurstThisFrame(): boolean {
    return this.globalBrightBurstOpenedThisFrame;
  }

  /**
   * Drains active bright refractory timers by a validated wall-clock dt without
   * issuing any draw calls (used when non-combat steady settlement frames skip render()).
   */
  decayBrightCooldowns(dtMs: number): void {
    const safeDt = sanitizeCooldownDtMs(dtMs);
    if (this.destroyed || safeDt <= 0) {
      return;
    }

    const rawPending = this.pendingExternalBrightCdMs;
    const pendingFailClosed =
      !Number.isNaN(rawPending) && (!Number.isFinite(rawPending) || rawPending < 0);
    const safePending =
      Number.isFinite(rawPending) && rawPending > 0
        ? Math.min(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS, rawPending)
        : 0;
    this.pendingExternalBrightCdMs = 0;

    const rawGlobal = this.globalBrightCdMs;
    const globalFailClosed =
      !Number.isNaN(rawGlobal) && (!Number.isFinite(rawGlobal) || rawGlobal < 0);
    if (globalFailClosed || pendingFailClosed) {
      this.globalBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
    } else {
      const safeGlobal =
        Number.isFinite(rawGlobal) && rawGlobal > 0
          ? Math.min(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS, rawGlobal)
          : 0;
      const mergedGlobal = safePending > safeGlobal ? safePending : safeGlobal;
      const nextGlobal = mergedGlobal > 0 ? mergedGlobal - safeDt : 0;
      this.globalBrightCdMs = nextGlobal > 0 ? nextGlobal : 0;
    }

    const rawCrit = this.critSlashBrightCdMs;
    if (!Number.isNaN(rawCrit) && (!Number.isFinite(rawCrit) || rawCrit < 0)) {
      this.critSlashBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
    } else if (Number.isFinite(rawCrit) && rawCrit > 0) {
      const nextCrit = Math.min(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS, rawCrit) - safeDt;
      this.critSlashBrightCdMs = nextCrit > 0 ? nextCrit : 0;
    } else {
      this.critSlashBrightCdMs = 0;
    }

    const rawBase = this.normalBaselineBrightCdMs;
    if (!Number.isNaN(rawBase) && (!Number.isFinite(rawBase) || rawBase < 0)) {
      this.normalBaselineBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
    } else if (Number.isFinite(rawBase) && rawBase > 0) {
      const nextBase = Math.min(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS, rawBase) - safeDt;
      this.normalBaselineBrightCdMs = nextBase > 0 ? nextBase : 0;
    } else {
      this.normalBaselineBrightCdMs = 0;
    }
  }

  clear(preserveCooldown = false): void {
    if (this.destroyed) {
      return;
    }
    if (typeof this.baseGfx?.clear === 'function') {
      this.baseGfx.clear();
    }
    if (typeof this.critGfx?.clear === 'function') {
      this.critGfx.clear();
    }
    if (preserveCooldown) {
      const safeGlobal =
        !Number.isFinite(this.globalBrightCdMs) || this.globalBrightCdMs < 0
          ? DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
          : Math.min(this.globalBrightCdMs, DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      const safePending =
        !Number.isFinite(this.pendingExternalBrightCdMs) || this.pendingExternalBrightCdMs < 0
          ? DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
          : Math.min(this.pendingExternalBrightCdMs, DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      this.globalBrightCdMs = Math.max(safeGlobal, safePending);
      this.pendingExternalBrightCdMs = 0;
      this.critSlashBrightCdMs =
        !Number.isFinite(this.critSlashBrightCdMs) || this.critSlashBrightCdMs < 0
          ? DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
          : Math.min(this.critSlashBrightCdMs, DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      this.normalBaselineBrightCdMs =
        !Number.isFinite(this.normalBaselineBrightCdMs) || this.normalBaselineBrightCdMs < 0
          ? DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS
          : Math.min(this.normalBaselineBrightCdMs, DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    } else {
      this.globalBrightCdMs = 0;
      this.pendingExternalBrightCdMs = 0;
      this.critSlashBrightCdMs = 0;
      this.normalBaselineBrightCdMs = 0;
    }
    this.globalBrightBurstOpenedThisFrame = false;
    this.lastSceneTimeNow = Number.NaN;
    this.renderFrameGen = 0;
    this.slashDecisionIds.fill(-1);
    this.slashDecisionBright.fill(0);
    this.slashDecisionSeenGen.fill(0);
    this.slashDecisionCount = 0;
    this.slashDecisionCursor = 0;
    this.baseOpCount = 0;
    this.resetCritOps();
    this.mainSlotById.clear();
    this.badgeSlotById.clear();
    for (let i = 0; i < this.mainTexts.length; i += 1) {
      const slot = this.mainTexts[i];
      if (!slot) {
        continue;
      }
      this.detachSlotSharedGlyph(slot);
      slot.boundItemId = null;
      slot.seenGen = 0;
      slot.renderedInPassGen = 0;
      slot.pendingTier = 0;
      slot.lastAgeMs = Number.NaN;
      slot.brightBaseline = false;
      slot.baselineEvaluated = false;
      if (slot.visible) {
        slot.obj.setVisible(false);
        slot.visible = false;
      }
    }
    for (let i = 0; i < this.critBadges.length; i += 1) {
      const badge = this.critBadges[i];
      if (!badge) {
        continue;
      }
      badge.boundItemId = null;
      badge.seenGen = 0;
      if (badge.visible) {
        badge.obj.setVisible(false);
        badge.visible = false;
      }
    }
  }

  private removeCritBadgeTexture(key: string): void {
    const textures = this.scene.textures as
      | { exists?: (k: string) => boolean; remove?: (k: string) => unknown }
      | undefined;
    if (textures && typeof textures.remove === 'function') {
      if (typeof textures.exists !== 'function' || textures.exists(key)) {
        textures.remove(key);
      }
    }
    this.ownedCritBadgeKeys.delete(key);
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.globalBrightCdMs = 0;
    this.pendingExternalBrightCdMs = 0;
    this.globalBrightBurstOpenedThisFrame = false;
    this.critSlashBrightCdMs = 0;
    this.normalBaselineBrightCdMs = 0;
    this.lastSceneTimeNow = Number.NaN;
    this.renderFrameGen = 0;
    this.slashDecisionIds.fill(-1);
    this.slashDecisionBright.fill(0);
    this.slashDecisionSeenGen.fill(0);
    this.slashDecisionCount = 0;
    this.slashDecisionCursor = 0;
    this.baseOpCount = 0;
    this.resetCritOps();
    this.mainSlotById.clear();
    this.badgeSlotById.clear();
    this.metricsCacheByTier[0].clear();
    this.metricsCacheByTier[1].clear();
    this.metricsCacheByTier[2].clear();
    this.sharedBadgeMetrics = undefined;
    this.clearSharedGlyphCache();
    try {
      this.baseGfx?.destroy();
    } catch {
      // Ignore partial destroy failure during teardown/rollback
    }
    try {
      this.critGfx?.destroy();
    } catch {
      // Ignore partial destroy failure during teardown/rollback
    }
    for (let i = 0; i < this.mainTexts.length; i += 1) {
      try {
        this.mainTexts[i]?.obj.destroy();
      } catch {
        // Ignore partial destroy failure during teardown/rollback
      }
    }
    for (let i = 0; i < this.critBadges.length; i += 1) {
      try {
        this.critBadges[i]?.obj.destroy();
      } catch {
        // Ignore partial destroy failure during teardown/rollback
      }
    }
    this.mainTexts.length = 0;
    this.critBadges.length = 0;
    this.critOpItems.length = 0;
    this.critOpBadges.length = 0;
    this.critOpMainSlots.length = 0;
    for (const key of [...this.ownedCritBadgeKeys]) {
      this.removeCritBadgeTexture(key);
    }
    this.ownedCritBadgeKeys.clear();
    this.bakedBadgeTexKey = null;
  }
}
