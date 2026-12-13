import type Phaser from 'phaser';

export interface WebGLTextureLike {
  readonly webGLTexture?: unknown;
}

export interface FrameSourceLike {
  width: number;
  height: number;
  resolution?: number;
  glTexture: WebGLTextureLike | null;
}

export interface FrameLike {
  readonly source?: FrameSourceLike | null;
  width: number;
  height: number;
  setSize?: (width: number, height: number) => unknown;
}

export interface WebGLRendererLike {
  readonly gl?: { readonly isContextLost?: () => boolean } | null;
  readonly contextLost?: boolean;
  readonly deleteTexture?: (texture: WebGLTextureLike) => unknown;
  readonly on?: (event: string, fn: () => void) => unknown;
  readonly off?: (event: string, fn: () => void) => unknown;
}

interface TextStyleLike {
  color: string;
  readonly resolution?: number;
  readonly _font?: string;
  readonly fontFamily?: string;
  readonly fontSize?: string | number;
  readonly fontStyle?: string;
  readonly stroke?: string;
  readonly strokeThickness?: number;
  readonly backgroundColor?: string | null;
  readonly shadowOffsetX?: number;
  readonly shadowOffsetY?: number;
  readonly shadowColor?: string;
  readonly shadowBlur?: number;
  readonly shadowStroke?: boolean;
  readonly shadowFill?: boolean;
  readonly align?: string;
  readonly fixedWidth?: number;
  readonly fixedHeight?: number;
  readonly wordWrapWidth?: number | null;
  readonly wordWrapUseAdvanced?: boolean;
  readonly wordWrapCallback?: unknown;
  readonly wordWrapCallbackScope?: unknown;
  readonly maxLines?: number;
  readonly rtl?: boolean;
}

interface TextPaddingLike {
  readonly left?: number;
  readonly right?: number;
  readonly top?: number;
  readonly bottom?: number;
}

interface TextInputLike {
  readonly customHitArea?: boolean;
  readonly hitArea?: { width: number; height: number };
}

interface CanvasLike {
  readonly width?: number;
  readonly height?: number;
}

export interface PhaserTextInternal {
  _text?: string;
  readonly text: string;
  width: number;
  height: number;
  displayOriginX: number;
  displayOriginY: number;
  readonly destroyed?: boolean;
  readonly scene?: unknown;
  readonly renderer?: WebGLRendererLike | null;
  readonly canvas?: CanvasLike | null;
  readonly frame?: FrameLike | null;
  readonly style?: TextStyleLike | null;
  readonly padding?: TextPaddingLike | null;
  readonly lineSpacing?: number;
  readonly letterSpacing?: number;
  readonly input?: TextInputLike | null;
  setText?: (next: string) => unknown;
  setColor?: (color: string) => unknown;
  updateText?: () => unknown;
  updateDisplayOrigin?: () => unknown;
}

export interface CachedWebGLTextGeometry {
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly width: number;
  readonly height: number;
  readonly displayOriginX: number;
  readonly displayOriginY: number;
}

interface CachedWebGLTextEntry extends CachedWebGLTextGeometry {
  readonly glTexture: WebGLTextureLike;
  readonly expectedWebGLTexture: unknown;
  readonly text: string;
  readonly color: string;
}

const MAX_CACHE_ENTRIES_CAP = 128;
const RESTORE_WEBGL_EVENT = 'restorewebgl';

export function isDestroyedText(internal: PhaserTextInternal): boolean {
  if (internal.destroyed === true) {
    return true;
  }
  // Real Phaser 3.90 GameObject.destroy() sets scene=undefined and Text.preDestroy() clears frame.source
  if ('scene' in internal && internal.scene === undefined) {
    return true;
  }
  if (
    'frame' in internal &&
    internal.frame != null &&
    'source' in internal.frame &&
    internal.frame.source == null
  ) {
    return true;
  }
  return false;
}

export function syncFrameDimensionsToCanvas(
  internal: PhaserTextInternal,
  frame: FrameLike,
  source: FrameSourceLike,
  resolution: number,
): void {
  // Phaser 3.90 Text.updateText() only calls frame.setSize(w, h) when canvas.width !== w ||
  // canvas.height !== h. After a cache hit shrinks frame/source without resizing label.canvas,
  // a subsequent cache miss whose raster size matches label.canvas skips frame.setSize — leaving
  // frame dimensions stale unless we reconcile them to the actual uploaded canvas size here.
  const canvasW = internal.canvas?.width;
  const canvasH = internal.canvas?.height;
  const actualW =
    typeof canvasW === 'number' && Number.isFinite(canvasW) && canvasW > 0
      ? canvasW
      : Math.max(1, internal.width * resolution);
  const actualH =
    typeof canvasH === 'number' && Number.isFinite(canvasH) && canvasH > 0
      ? canvasH
      : Math.max(1, internal.height * resolution);
  if (
    source.width !== actualW ||
    source.height !== actualH ||
    frame.width !== actualW ||
    frame.height !== actualH
  ) {
    source.width = actualW;
    source.height = actualH;
    if (typeof frame.setSize === 'function') {
      frame.setSize(actualW, actualH);
    } else {
      frame.width = actualW;
      frame.height = actualH;
    }
  }
}

export function applyCachedEntryGeometry(
  internal: PhaserTextInternal,
  frame: FrameLike,
  source: FrameSourceLike,
  entry: CachedWebGLTextGeometry,
): void {
  source.width = entry.frameWidth;
  source.height = entry.frameHeight;
  if (typeof frame.setSize === 'function') {
    frame.setSize(entry.frameWidth, entry.frameHeight);
  } else {
    frame.width = entry.frameWidth;
    frame.height = entry.frameHeight;
  }
  internal.width = entry.width;
  internal.height = entry.height;
  if (typeof internal.updateDisplayOrigin === 'function') {
    internal.updateDisplayOrigin();
  } else {
    internal.displayOriginX = entry.displayOriginX;
    internal.displayOriginY = entry.displayOriginY;
  }
  if (internal.input && !internal.input.customHitArea && internal.input.hitArea) {
    internal.input.hitArea.width = entry.width;
    internal.input.hitArea.height = entry.height;
  }
}

/**
 * Updates a Phaser Text object's string and fill color with at most ONE canvas redraw + GPU upload
 * on real Phaser 3.90 Text instances, while preserving separate setText/setColor calls on mocks.
 */
export function setTextAndColorAtomic(
  label: Phaser.GameObjects.Text,
  nextText: string,
  nextColor: string,
): void {
  const internal = label as unknown as PhaserTextInternal;
  if (isDestroyedText(internal)) {
    return;
  }
  const textChanged = internal.text !== nextText;
  const colorChanged = internal.style?.color !== nextColor;
  if (!textChanged && !colorChanged) {
    return;
  }
  if (textChanged && colorChanged) {
    if (typeof internal.updateText === 'function' && internal.style) {
      // Phaser 3.90 TextStyle.setColor only assigns style.color then triggers updateText();
      // setting style.color first lets setText() perform the single redraw + texImage2D upload.
      const prevColor = internal.style.color;
      internal.style.color = nextColor;
      try {
        label.setText(nextText);
      } catch (err) {
        internal.style.color = prevColor;
        throw err;
      }
      return;
    }
    label.setText(nextText);
    label.setColor(nextColor);
    return;
  }
  if (textChanged) {
    label.setText(nextText);
  } else {
    label.setColor(nextColor);
  }
}

export function isEligibleWebGLText(internal: PhaserTextInternal): boolean {
  if (isDestroyedText(internal)) {
    return false;
  }
  const renderer = internal.renderer;
  if (
    !renderer ||
    !renderer.gl ||
    renderer.contextLost === true ||
    typeof renderer.deleteTexture !== 'function'
  ) {
    return false;
  }
  if (typeof renderer.gl.isContextLost === 'function' && renderer.gl.isContextLost()) {
    return false;
  }
  const frame = internal.frame;
  const style = internal.style;
  if (!frame || !frame.source || !style) {
    return false;
  }
  const res = style.resolution;
  if (typeof res !== 'number' || !Number.isFinite(res) || res <= 0) {
    return false;
  }
  return (
    typeof internal._text === 'string' &&
    typeof internal.setText === 'function' &&
    typeof internal.updateText === 'function'
  );
}

/**
 * Bounded per-label LRU WebGL texture cache for repeating Phaser.GameObjects.Text HUD labels.
 *
 * Eliminates repeated Canvas2D measureText/fillText + gl.texImage2D uploads when a HUD label
 * cycles through a small working set of (text, color) pairs (e.g., heat %, trend arrow, turret tag).
 * Automatically falls back to atomic single-upload on Canvas2D, context loss, or test mocks.
 */
export class WebGLTextTextureCache {
  private readonly maxEntries: number;
  private readonly entries = new Map<string, CachedWebGLTextEntry>();
  private readonly ownedTextures = new Set<WebGLTextureLike>();
  private boundLabel: PhaserTextInternal | null = null;
  private boundResolution = 0;
  private boundFont: string | undefined = undefined;
  private boundFontFamily: string | undefined = undefined;
  private boundFontSize: string | number | undefined = undefined;
  private boundFontStyle: string | undefined = undefined;
  private boundStroke: string | undefined = undefined;
  private boundStrokeThickness: number | undefined = undefined;
  private boundBackgroundColor: string | null | undefined = undefined;
  private boundShadowOffsetX: number | undefined = undefined;
  private boundShadowOffsetY: number | undefined = undefined;
  private boundShadowColor: string | undefined = undefined;
  private boundShadowBlur: number | undefined = undefined;
  private boundShadowStroke: boolean | undefined = undefined;
  private boundShadowFill: boolean | undefined = undefined;
  private boundAlign: string | undefined = undefined;
  private boundFixedWidth: number | undefined = undefined;
  private boundFixedHeight: number | undefined = undefined;
  private boundWordWrapWidth: number | null | undefined = undefined;
  private boundWordWrapUseAdvanced: boolean | undefined = undefined;
  private boundWordWrapCallback: unknown = undefined;
  private boundWordWrapCallbackScope: unknown = undefined;
  private boundMaxLines: number | undefined = undefined;
  private boundRtl: boolean | undefined = undefined;
  private boundLineSpacing: number | undefined = undefined;
  private boundLetterSpacing: number | undefined = undefined;
  private boundPadLeft: number | undefined = undefined;
  private boundPadRight: number | undefined = undefined;
  private boundPadTop: number | undefined = undefined;
  private boundPadBottom: number | undefined = undefined;
  private activeEntry: CachedWebGLTextEntry | null = null;
  private lastRenderedCanvasEntry: CachedWebGLTextEntry | null = null;
  private restoreListenerRenderer: WebGLRendererLike | null = null;
  private onRestoreWebGL: (() => void) | null = null;

  constructor(maxEntries: number) {
    const safe = Number.isFinite(maxEntries) ? Math.floor(maxEntries) : 8;
    this.maxEntries = Math.max(1, Math.min(MAX_CACHE_ENTRIES_CAP, safe));
  }

  public get size(): number {
    return this.entries.size;
  }

  private attachRestoreListener(renderer: WebGLRendererLike): void {
    if (this.restoreListenerRenderer === renderer || typeof renderer.on !== 'function') {
      return;
    }
    this.detachRestoreListener();
    const handler = (): void => {
      this.handleContextRestored();
    };
    this.restoreListenerRenderer = renderer;
    this.onRestoreWebGL = handler;
    try {
      renderer.on(RESTORE_WEBGL_EVENT, handler);
    } catch {
      this.restoreListenerRenderer = null;
      this.onRestoreWebGL = null;
    }
  }

  private detachRestoreListener(): void {
    const renderer = this.restoreListenerRenderer;
    const handler = this.onRestoreWebGL;
    this.restoreListenerRenderer = null;
    this.onRestoreWebGL = null;
    if (renderer && handler && typeof renderer.off === 'function') {
      try {
        renderer.off(RESTORE_WEBGL_EVENT, handler);
      } catch {
        // Isolate teardown errors
      }
    }
  }

  private captureBoundStyleSnapshot(internal: PhaserTextInternal, resolution: number): void {
    const style = internal.style;
    const pad = internal.padding;
    this.boundResolution = resolution;
    this.boundFont = style?._font;
    this.boundFontFamily = style?.fontFamily;
    this.boundFontSize = style?.fontSize;
    this.boundFontStyle = style?.fontStyle;
    this.boundStroke = style?.stroke;
    this.boundStrokeThickness = style?.strokeThickness;
    this.boundBackgroundColor = style?.backgroundColor;
    this.boundShadowOffsetX = style?.shadowOffsetX;
    this.boundShadowOffsetY = style?.shadowOffsetY;
    this.boundShadowColor = style?.shadowColor;
    this.boundShadowBlur = style?.shadowBlur;
    this.boundShadowStroke = style?.shadowStroke;
    this.boundShadowFill = style?.shadowFill;
    this.boundAlign = style?.align;
    this.boundFixedWidth = style?.fixedWidth;
    this.boundFixedHeight = style?.fixedHeight;
    this.boundWordWrapWidth = style?.wordWrapWidth;
    this.boundWordWrapUseAdvanced = style?.wordWrapUseAdvanced;
    this.boundWordWrapCallback = style?.wordWrapCallback;
    this.boundWordWrapCallbackScope = style?.wordWrapCallbackScope;
    this.boundMaxLines = style?.maxLines;
    this.boundRtl = style?.rtl;
    this.boundLineSpacing = internal.lineSpacing;
    this.boundLetterSpacing = internal.letterSpacing;
    this.boundPadLeft = pad?.left;
    this.boundPadRight = pad?.right;
    this.boundPadTop = pad?.top;
    this.boundPadBottom = pad?.bottom;
  }

  private hasExternalStyleMutation(internal: PhaserTextInternal, resolution: number): boolean {
    if (this.boundResolution === 0) {
      return false;
    }
    const style = internal.style;
    const pad = internal.padding;
    return (
      this.boundResolution !== resolution ||
      this.boundFont !== style?._font ||
      this.boundFontFamily !== style?.fontFamily ||
      this.boundFontSize !== style?.fontSize ||
      this.boundFontStyle !== style?.fontStyle ||
      this.boundStroke !== style?.stroke ||
      this.boundStrokeThickness !== style?.strokeThickness ||
      this.boundBackgroundColor !== style?.backgroundColor ||
      this.boundShadowOffsetX !== style?.shadowOffsetX ||
      this.boundShadowOffsetY !== style?.shadowOffsetY ||
      this.boundShadowColor !== style?.shadowColor ||
      this.boundShadowBlur !== style?.shadowBlur ||
      this.boundShadowStroke !== style?.shadowStroke ||
      this.boundShadowFill !== style?.shadowFill ||
      this.boundAlign !== style?.align ||
      this.boundFixedWidth !== style?.fixedWidth ||
      this.boundFixedHeight !== style?.fixedHeight ||
      this.boundWordWrapWidth !== style?.wordWrapWidth ||
      this.boundWordWrapUseAdvanced !== style?.wordWrapUseAdvanced ||
      this.boundWordWrapCallback !== style?.wordWrapCallback ||
      this.boundWordWrapCallbackScope !== style?.wordWrapCallbackScope ||
      this.boundMaxLines !== style?.maxLines ||
      this.boundRtl !== style?.rtl ||
      this.boundLineSpacing !== internal.lineSpacing ||
      this.boundLetterSpacing !== internal.letterSpacing ||
      this.boundPadLeft !== pad?.left ||
      this.boundPadRight !== pad?.right ||
      this.boundPadTop !== pad?.top ||
      this.boundPadBottom !== pad?.bottom
    );
  }

  private handleContextRestored(): void {
    const label = this.boundLabel;
    const active = this.activeEntry;
    this.clear(true);
    if (!label || !active || isDestroyedText(label)) {
      return;
    }
    const style = label.style;
    const frame = label.frame;
    const source = frame?.source;
    if (!style || !frame || !source || typeof label.updateText !== 'function') {
      return;
    }
    const resolution =
      typeof style.resolution === 'number' && Number.isFinite(style.resolution) && style.resolution > 0
        ? style.resolution
        : 1;
    try {
      // Phaser's WebGLRenderer.dispatchContextRestored re-uploads the shared label.canvas into every
      // wrapper; immediately re-render the stationary label's true (text, color) so it never shows stale pixels.
      label._text = active.text;
      style.color = active.color;
      label.updateText();
      syncFrameDimensionsToCanvas(label, frame, source, resolution);
    } catch {
      // Keep restore handler fail-safe
    }
  }

  /**
   * Applies `(nextText, nextColor)` to `label`.
   * Returns `true` when satisfied from the WebGL texture cache (zero redraw/upload),
   * or `false` when Phaser rendered & uploaded the text (or when the label is destroyed).
   */
  public apply(label: Phaser.GameObjects.Text, nextText: string, nextColor: string): boolean {
    const internal = label as unknown as PhaserTextInternal;
    if (isDestroyedText(internal)) {
      if (this.boundLabel === internal || this.entries.size > 0) {
        this.clear(true);
      }
      return false;
    }
    if (this.boundLabel !== null && this.boundLabel !== internal) {
      this.clear();
    }

    if (!isEligibleWebGLText(internal)) {
      const hadCachedEntry = this.boundLabel === internal && this.activeEntry !== null;
      if (this.entries.size > 0 || this.boundLabel !== null) {
        this.clear(true);
      }
      if (
        hadCachedEntry &&
        internal.text === nextText &&
        internal.style?.color === nextColor &&
        typeof internal.updateText === 'function'
      ) {
        // Re-sync label.canvas to the active hit's true (text, color) before context restore
        // so Phaser's WebGLTextureWrapper.createResource() never re-uploads an older miss's canvas.
        internal.updateText();
      } else {
        setTextAndColorAtomic(label, nextText, nextColor);
      }
      if (hadCachedEntry && internal.frame && internal.frame.source) {
        const rawRes = internal.style?.resolution;
        const res =
          typeof rawRes === 'number' && Number.isFinite(rawRes) && rawRes > 0 ? rawRes : 1;
        syncFrameDimensionsToCanvas(internal, internal.frame, internal.frame.source, res);
      }
      return false;
    }

    const renderer = internal.renderer!;
    const frame = internal.frame!;
    const source = frame.source!;
    const style = internal.style!;
    const resolution = style.resolution!;

    // Detect resolution change, external style/geometry mutation, WebGL context restore, or external text/color mutation.
    if (this.hasExternalStyleMutation(internal, resolution)) {
      // External style/resolution mutation already rendered label.canvas & source.glTexture; flush stale entries without overwriting it.
      this.clear(true);
    } else if (this.activeEntry !== null) {
      const handleChanged =
        this.activeEntry.glTexture.webGLTexture !== this.activeEntry.expectedWebGLTexture;
      const externallyMutated =
        internal.text !== this.activeEntry.text ||
        style.color !== this.activeEntry.color ||
        source.glTexture !== this.activeEntry.glTexture ||
        frame.width !== this.activeEntry.frameWidth ||
        frame.height !== this.activeEntry.frameHeight ||
        internal.width !== this.activeEntry.width ||
        internal.height !== this.activeEntry.height;
      if (handleChanged || externallyMutated) {
        this.clear(true);
      }
    }

    // Fast path: already displaying exact cached entry.
    if (
      this.activeEntry !== null &&
      this.activeEntry.text === nextText &&
      this.activeEntry.color === nextColor
    ) {
      return true;
    }

    const key = `${nextColor}\u0000${nextText}`;
    const hit = this.entries.get(key);
    if (hit !== undefined) {
      if (
        hit.glTexture.webGLTexture != null &&
        hit.glTexture.webGLTexture === hit.expectedWebGLTexture
      ) {
        // Promote to MRU
        this.entries.delete(key);
        this.entries.set(key, hit);

        if (
          source.glTexture !== null &&
          source.glTexture !== hit.glTexture &&
          !this.ownedTextures.has(source.glTexture)
        ) {
          try {
            renderer.deleteTexture!(source.glTexture);
          } catch {
            // Isolate cleanup error on displaced unowned wrapper
          }
        }
        internal._text = nextText;
        style.color = nextColor;
        source.glTexture = hit.glTexture;
        applyCachedEntryGeometry(internal, frame, source, hit);
        this.activeEntry = hit;
        return true;
      }
      // Cached texture handle was invalidated (e.g. context restore); flush all stale entries.
      this.clear(true);
    }

    // Cache miss: protect cached textures, reuse either an unowned initial texture or an
    // inactive LRU-evicted texture in-place (avoiding gl.createTexture/deleteTexture churn).
    // When maxEntries === 1 (oldest entry IS activeEntry), render into a fresh texture first
    // and delete the displaced active texture only AFTER updateText() succeeds so any throw
    // rolls back both GPU pixels and geometry atomically.
    const prevText = internal._text;
    const prevColor = style.color;
    const prevGlTex = source.glTexture;
    const prevActiveEntry = this.activeEntry;
    let rollbackGlTex = prevGlTex;
    let evictedEntry: CachedWebGLTextEntry | undefined;
    let deferredEvictKey: string | undefined;
    let deferredEvictEntry: CachedWebGLTextEntry | undefined;

    // Never feed a dead wrapper (webGLTexture == null) back to Phaser 3.90 canvasToTexture(canvas, dst):
    // WebGLTextureWrapper.update() never calls createResource(), which would permanently brick the label.
    if (
      prevGlTex !== null &&
      !this.ownedTextures.has(prevGlTex) &&
      prevGlTex.webGLTexture == null
    ) {
      try {
        renderer.deleteTexture!(prevGlTex);
      } catch {
        // Isolate cleanup error on dead null-handle unowned wrapper
      }
      source.glTexture = null;
      rollbackGlTex = null;
    }

    if (rollbackGlTex !== null && !this.ownedTextures.has(rollbackGlTex)) {
      // Live unowned texture (initial blank texture from new Text or post-clear active texture):
      // let Phaser's updateText() reuse it in-place.
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        const oldestEntry = this.entries.get(oldestKey);
        if (oldestEntry !== undefined && oldestEntry === prevActiveEntry) {
          deferredEvictKey = oldestKey;
          deferredEvictEntry = oldestEntry;
          source.glTexture = null;
        } else {
          evictedEntry = oldestEntry;
          this.entries.delete(oldestKey);
          if (evictedEntry) {
            this.ownedTextures.delete(evictedEntry.glTexture);
            if (evictedEntry.glTexture.webGLTexture != null) {
              source.glTexture = evictedEntry.glTexture;
            } else {
              try {
                renderer.deleteTexture!(evictedEntry.glTexture);
              } catch {
                // Isolate cleanup error on dead evicted wrapper
              }
              evictedEntry = undefined;
              source.glTexture = null;
            }
          } else {
            source.glTexture = null;
          }
        }
      } else {
        source.glTexture = null;
      }
    } else {
      source.glTexture = null;
    }

    try {
      style.color = nextColor;
      if (internal._text !== nextText) {
        label.setText(nextText);
      } else {
        internal.updateText!();
      }
    } catch (err) {
      // Roll back text/color, texture attachment, and geometry so label never holds stale pixels or leaks VRAM.
      style.color = prevColor;
      internal._text = prevText;
      const currentTex = source.glTexture;
      if (evictedEntry !== undefined) {
        if (rollbackGlTex !== null && rollbackGlTex !== evictedEntry.glTexture) {
          source.glTexture = rollbackGlTex;
          if (currentTex !== null && currentTex !== rollbackGlTex && !this.ownedTextures.has(currentTex)) {
            try {
              renderer.deleteTexture!(currentTex);
            } catch {
              // Isolate cleanup error during throw rollback
            }
          }
          if (evictedEntry.glTexture !== currentTex) {
            try {
              renderer.deleteTexture!(evictedEntry.glTexture);
            } catch {
              // Isolate cleanup error during throw rollback
            }
          }
        } else if (currentTex === null) {
          source.glTexture = evictedEntry.glTexture;
        }
      } else if (currentTex === null) {
        source.glTexture = rollbackGlTex;
      } else if (currentTex !== rollbackGlTex && rollbackGlTex !== null && this.ownedTextures.has(rollbackGlTex)) {
        source.glTexture = rollbackGlTex;
        try {
          renderer.deleteTexture!(currentTex);
        } catch {
          // Isolate cleanup error during throw rollback
        }
      }
      if (prevActiveEntry !== null && source.glTexture === prevActiveEntry.glTexture) {
        applyCachedEntryGeometry(internal, frame, source, prevActiveEntry);
        this.activeEntry = prevActiveEntry;
      }
      // Canvas pixels were mutated by the failed miss; mark canvas out-of-sync with prevActiveEntry.
      this.lastRenderedCanvasEntry = null;
      throw err;
    }

    // Reconcile frame/source dimensions with the actual uploaded canvas size (fixes Phaser Text.js:1309
    // skipping frame.setSize when canvas dimensions already matched from an earlier miss).
    syncFrameDimensionsToCanvas(internal, frame, source, resolution);

    const producedTex = source.glTexture;
    if (deferredEvictKey !== undefined && deferredEvictEntry !== undefined) {
      this.entries.delete(deferredEvictKey);
      this.ownedTextures.delete(deferredEvictEntry.glTexture);
      if (deferredEvictEntry.glTexture !== producedTex) {
        try {
          renderer.deleteTexture!(deferredEvictEntry.glTexture);
        } catch {
          // Isolate old texture deletion failure
        }
      }
    }

    if (producedTex !== null && producedTex.webGLTexture != null) {
      const entry: CachedWebGLTextEntry = {
        glTexture: producedTex,
        expectedWebGLTexture: producedTex.webGLTexture,
        frameWidth: frame.width,
        frameHeight: frame.height,
        width: internal.width,
        height: internal.height,
        displayOriginX: internal.displayOriginX,
        displayOriginY: internal.displayOriginY,
        text: nextText,
        color: nextColor,
      };
      this.entries.set(key, entry);
      this.ownedTextures.add(producedTex);
      this.boundLabel = internal;
      this.captureBoundStyleSnapshot(internal, resolution);
      this.activeEntry = entry;
      this.lastRenderedCanvasEntry = entry;
      this.attachRestoreListener(renderer);
    } else {
      // producedTex is null or has null webGLTexture (e.g. mid-updateText GL failure):
      // clear all previously cached entries (preserving producedTex on source.glTexture)
      // so entries is never non-empty while activeEntry === null and producedTex cannot leak.
      this.clear(true);
    }

    return false;
  }

  /**
   * Releases all non-active cached WebGL textures while preserving the single texture currently
   * bound to `label.frame.source.glTexture` (so Phaser's own Text.setResolution or Text.destroy
   * can safely update or delete it with zero leaks and zero double-deletes).
   *
   * When `forDestroy` is `false` (default) and `label.canvas` still holds an older cache miss's
   * pixels/dimensions after a cache hit, re-syncs `label.canvas` and `label.frame` to the active
   * entry so subsequent `restorewebgl` or direct `setText()` calls never render stale/squashed pixels.
   */
  public clear(forDestroy = false): void {
    this.detachRestoreListener();
    const label = this.boundLabel;
    const active = this.activeEntry;
    const lastCanvasEntry = this.lastRenderedCanvasEntry;
    const labelAlive = label !== null && !isDestroyedText(label);
    const activeGlTex = labelAlive ? (label.frame?.source?.glTexture ?? null) : null;
    const renderer = label?.renderer;
    if (this.entries.size > 0 && renderer && typeof renderer.deleteTexture === 'function') {
      for (const entry of this.entries.values()) {
        if (entry.glTexture !== activeGlTex) {
          try {
            renderer.deleteTexture(entry.glTexture);
          } catch {
            // Isolate individual texture deletion failures so remaining textures still free.
          }
        }
      }
    }
    this.entries.clear();
    this.ownedTextures.clear();
    this.boundLabel = null;
    this.boundResolution = 0;
    this.boundFont = undefined;
    this.boundFontFamily = undefined;
    this.boundFontSize = undefined;
    this.boundFontStyle = undefined;
    this.boundStroke = undefined;
    this.boundStrokeThickness = undefined;
    this.boundBackgroundColor = undefined;
    this.boundShadowOffsetX = undefined;
    this.boundShadowOffsetY = undefined;
    this.boundShadowColor = undefined;
    this.boundShadowBlur = undefined;
    this.boundShadowStroke = undefined;
    this.boundShadowFill = undefined;
    this.boundAlign = undefined;
    this.boundFixedWidth = undefined;
    this.boundFixedHeight = undefined;
    this.boundWordWrapWidth = undefined;
    this.boundWordWrapUseAdvanced = undefined;
    this.boundWordWrapCallback = undefined;
    this.boundWordWrapCallbackScope = undefined;
    this.boundMaxLines = undefined;
    this.boundRtl = undefined;
    this.boundLineSpacing = undefined;
    this.boundLetterSpacing = undefined;
    this.boundPadLeft = undefined;
    this.boundPadRight = undefined;
    this.boundPadTop = undefined;
    this.boundPadBottom = undefined;
    this.activeEntry = null;
    this.lastRenderedCanvasEntry = null;

    if (
      !forDestroy &&
      labelAlive &&
      active !== null &&
      active !== lastCanvasEntry &&
      label.frame?.source &&
      label.frame.source.glTexture === active.glTexture &&
      typeof label.updateText === 'function'
    ) {
      const src = label.frame.source;
      if (src.glTexture != null && src.glTexture.webGLTexture == null) {
        if (renderer && typeof renderer.deleteTexture === 'function') {
          try {
            renderer.deleteTexture(src.glTexture);
          } catch {
            // Isolate deletion failure on dead null-handle wrapper
          }
        }
        src.glTexture = null;
      }
      const rawRes = label.style?.resolution;
      const res =
        typeof rawRes === 'number' && Number.isFinite(rawRes) && rawRes > 0 ? rawRes : 1;
      try {
        label.updateText();
        syncFrameDimensionsToCanvas(label, label.frame, label.frame.source, res);
      } catch {
        // Keep clear() fail-safe
      }
    }
  }
}
