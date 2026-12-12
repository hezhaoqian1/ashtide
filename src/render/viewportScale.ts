export interface ViewportScaleInput {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly devicePixelRatio?: number;
  readonly logicalWidth?: number;
  readonly logicalHeight?: number;
  readonly maxDpr?: number;
  readonly maxBackingHeight?: number;
}

export interface ViewportScaleMetrics {
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly dpr: number;
  readonly cssScale: number;
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly backingWidth: number;
  readonly backingHeight: number;
  readonly zoomX: number;
  readonly zoomY: number;
  readonly textResolution: number;
  readonly horizontalMarginPx: number;
  readonly verticalMarginPx: number;
}

export const DEFAULT_LOGICAL_WIDTH = 540;
export const DEFAULT_LOGICAL_HEIGHT = 960;
export const DEFAULT_MAX_DPR = 3;
export const DEFAULT_MAX_BACKING_HEIGHT = 2880;
const MIN_DIMENSION_PX = 1;
const MAX_LOGICAL_DIMENSION_PX = 16384;
const MAX_VIEWPORT_DIMENSION_PX = 32768;
const MAX_DPR_BOUND = 8;
const MAX_BACKING_DIMENSION_PX = 16384;

function sanitizePositive(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return value;
}

function sanitizePositiveBounded(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return value < min ? min : value > max ? max : value;
}

export function computeTextResolution(zoomX: number, zoomY: number): number {
  const maxZoom = Math.max(
    sanitizePositive(zoomX, 1),
    sanitizePositive(zoomY, 1),
  );
  // Keep glyph backing canvas at least 2x (for crisp thin CJK strokes at 720p/1080p)
  // and strictly >= ceil(maxZoom) on HiDPI/Retina displays, capped at 4x for VRAM safety.
  const target = Math.ceil(Math.max(2, maxZoom * 1.35));
  return Math.max(2, Math.min(4, target));
}

export function computeViewportScale(input: ViewportScaleInput): ViewportScaleMetrics {
  const logicalWidth = sanitizePositiveBounded(
    input.logicalWidth,
    DEFAULT_LOGICAL_WIDTH,
    MIN_DIMENSION_PX,
    MAX_LOGICAL_DIMENSION_PX,
  );
  const logicalHeight = sanitizePositiveBounded(
    input.logicalHeight,
    DEFAULT_LOGICAL_HEIGHT,
    MIN_DIMENSION_PX,
    MAX_LOGICAL_DIMENSION_PX,
  );
  const viewportWidth = sanitizePositiveBounded(
    input.viewportWidth,
    logicalWidth,
    MIN_DIMENSION_PX,
    MAX_VIEWPORT_DIMENSION_PX,
  );
  const viewportHeight = sanitizePositiveBounded(
    input.viewportHeight,
    logicalHeight,
    MIN_DIMENSION_PX,
    MAX_VIEWPORT_DIMENSION_PX,
  );
  const maxDpr = Math.max(
    1,
    sanitizePositiveBounded(input.maxDpr, DEFAULT_MAX_DPR, 1, MAX_DPR_BOUND),
  );
  const rawDpr = sanitizePositiveBounded(input.devicePixelRatio, 1, 0.25, MAX_DPR_BOUND);
  const dpr = Math.max(1, Math.min(maxDpr, rawDpr));
  const maxBackingHeight = Math.max(
    logicalHeight,
    sanitizePositiveBounded(
      input.maxBackingHeight,
      DEFAULT_MAX_BACKING_HEIGHT,
      logicalHeight,
      MAX_BACKING_DIMENSION_PX,
    ),
  );

  // Fill viewport height on landscape/desktop and width on ultra-narrow mobile portrait,
  // preserving the exact portrait aspect ratio with symmetric pillarbox/letterbox margins.
  const cssScale = Math.min(viewportWidth / logicalWidth, viewportHeight / logicalHeight);
  const displayWidth = Math.max(1, Math.min(Math.round(viewportWidth), Math.round(logicalWidth * cssScale)));
  const displayHeight = Math.max(1, Math.min(Math.round(viewportHeight), Math.round(logicalHeight * cssScale)));

  // Match physical screen pixels 1:1 (cssSize * dpr) instead of letting the browser bilinearly
  // stretch a fixed 540x960 bitmap. Cap maximum dimensions for GPU safety while preserving aspect ratio.
  const rawPhysicalScale = cssScale * dpr;
  const maxScaleByBacking = Math.min(
    maxBackingHeight / logicalHeight,
    MAX_BACKING_DIMENSION_PX / logicalWidth,
  );
  const physicalScale = Math.min(rawPhysicalScale, maxScaleByBacking);
  const backingWidth = Math.max(1, Math.min(MAX_BACKING_DIMENSION_PX, Math.round(logicalWidth * physicalScale)));
  const backingHeight = Math.max(1, Math.min(MAX_BACKING_DIMENSION_PX, Math.round(logicalHeight * physicalScale)));

  const zoomX = backingWidth / logicalWidth;
  const zoomY = backingHeight / logicalHeight;
  const textResolution = computeTextResolution(zoomX, zoomY);

  const horizontalMarginPx = Math.max(0, (viewportWidth - displayWidth) * 0.5);
  const verticalMarginPx = Math.max(0, (viewportHeight - displayHeight) * 0.5);

  return {
    logicalWidth,
    logicalHeight,
    viewportWidth,
    viewportHeight,
    dpr,
    cssScale,
    displayWidth,
    displayHeight,
    backingWidth,
    backingHeight,
    zoomX,
    zoomY,
    textResolution,
    horizontalMarginPx,
    verticalMarginPx,
  };
}
