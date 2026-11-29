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

function sanitizePositive(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return value;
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
  const logicalWidth = sanitizePositive(input.logicalWidth, DEFAULT_LOGICAL_WIDTH);
  const logicalHeight = sanitizePositive(input.logicalHeight, DEFAULT_LOGICAL_HEIGHT);
  const viewportWidth = sanitizePositive(input.viewportWidth, logicalWidth);
  const viewportHeight = sanitizePositive(input.viewportHeight, logicalHeight);
  const maxDpr = Math.max(1, sanitizePositive(input.maxDpr, DEFAULT_MAX_DPR));
  const rawDpr = sanitizePositive(input.devicePixelRatio, 1);
  const dpr = Math.max(1, Math.min(maxDpr, rawDpr));
  const maxBackingHeight = Math.max(
    logicalHeight,
    sanitizePositive(input.maxBackingHeight, DEFAULT_MAX_BACKING_HEIGHT),
  );

  // Fill viewport height on landscape/desktop and width on ultra-narrow mobile portrait,
  // preserving the exact portrait aspect ratio with symmetric pillarbox/letterbox margins.
  const cssScale = Math.min(viewportWidth / logicalWidth, viewportHeight / logicalHeight);
  const displayWidth = Math.max(1, Math.min(Math.round(viewportWidth), Math.round(logicalWidth * cssScale)));
  const displayHeight = Math.max(1, Math.min(Math.round(viewportHeight), Math.round(logicalHeight * cssScale)));

  // Match physical screen pixels 1:1 (cssSize * dpr) instead of letting the browser bilinearly
  // stretch a fixed 540x960 bitmap. Cap maximum height at maxBackingHeight for GPU safety.
  const rawPhysicalScale = cssScale * dpr;
  const maxScaleByHeight = maxBackingHeight / logicalHeight;
  const physicalScale = Math.min(rawPhysicalScale, maxScaleByHeight);
  const backingWidth = Math.max(1, Math.round(logicalWidth * physicalScale));
  const backingHeight = Math.max(1, Math.round(logicalHeight * physicalScale));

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
