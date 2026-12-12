import type Phaser from 'phaser';

interface WebGLTextureLike {
  readonly webGLTexture?: unknown;
}

interface FrameSourceLike {
  width: number;
  height: number;
  glTexture: WebGLTextureLike | null;
}

interface FrameLike {
  readonly source?: FrameSourceLike | null;
  width: number;
  height: number;
  setSize?: (width: number, height: number) => unknown;
}

interface WebGLRendererLike {
  readonly gl?: { readonly isContextLost?: () => boolean } | null;
  readonly contextLost?: boolean;
  readonly deleteTexture?: (texture: WebGLTextureLike) => unknown;
  readonly on?: (event: string, fn: () => void) => unknown;
  readonly off?: (event: string, fn: () => void) => unknown;
}

interface TextStyleLike {
  color: string;
  readonly resolution?: number;
}

interface TextInputLike {
  readonly customHitArea?: boolean;
  readonly hitArea?: { width: number; height: number };
}

interface CanvasLike {
  readonly width?: number;
  readonly height?: number;
}

interface PhaserTextInternal {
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
  readonly input?: TextInputLike | null;
  setText?: (next: string) => unknown;
  setColor?: (color: string) => unknown;
  updateText?: () => unknown;
  updateDisplayOrigin?: () => unknown;
}

interface CachedWebGLTextEntry {
  readonly glTexture: WebGLTextureLike;
  readonly expectedWebGLTexture: unknown;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly width: number;
  readonly height: number;
  readonly displayOriginX: number;
  readonly displayOriginY: number;
  readonly text: string;
  readonly color: string;
}

const MAX_CACHE_ENTRIES_CAP = 128;
const RESTORE_WEBGL_EVENT = 'restorewebgl';

function isDestroyedText(internal: PhaserTextInternal): boolean {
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

function syncFrameDimensionsToCanvas(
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

function applyCachedEntryGeometry(
  internal: PhaserTextInternal,
  frame: FrameLike,
  source: FrameSourceLike,
  entry: CachedWebGLTextEntry,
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

function isEligibleWebGLText(internal: PhaserTextInternal): boolean {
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
  private activeEntry: CachedWebGLTextEntry | null = null;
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

  private handleContextRestored(): void {
    const label = this.boundLabel;
    const active = this.activeEntry;
    this.clear();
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
        this.clear();
      }
      return false;
    }
    if (this.boundLabel !== null && this.boundLabel !== internal) {
      this.clear();
    }

    if (!isEligibleWebGLText(internal)) {
      const hadCachedEntry = this.boundLabel === internal && this.activeEntry !== null;
      if (this.entries.size > 0 || this.boundLabel !== null) {
        this.clear();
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

    // Detect resolution change, WebGL context restore, or external mutation of the label.
    if (this.boundResolution !== 0 && this.boundResolution !== resolution) {
      this.clear();
    } else if (this.activeEntry !== null) {
      const handleChanged =
        this.activeEntry.glTexture.webGLTexture !== this.activeEntry.expectedWebGLTexture;
      const externallyMutated =
        internal.text !== this.activeEntry.text ||
        style.color !== this.activeEntry.color ||
        source.glTexture !== this.activeEntry.glTexture;
      if (handleChanged || externallyMutated) {
        this.clear();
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

        internal._text = nextText;
        style.color = nextColor;
        source.glTexture = hit.glTexture;
        applyCachedEntryGeometry(internal, frame, source, hit);
        this.activeEntry = hit;
        return true;
      }
      // Cached texture handle was invalidated (e.g. context restore); flush all stale entries.
      this.clear();
    }

    // Cache miss: protect cached textures, reuse either an unowned initial texture or the
    // LRU-evicted texture in-place (avoiding gl.createTexture/deleteTexture churn).
    const prevText = internal._text;
    const prevColor = style.color;
    const prevGlTex = source.glTexture;
    let evictedEntry: CachedWebGLTextEntry | undefined;

    if (prevGlTex !== null && !this.ownedTextures.has(prevGlTex)) {
      // Unowned texture (initial blank texture from new Text or post-clear active texture):
      // let Phaser's updateText() reuse it in-place.
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        evictedEntry = this.entries.get(oldestKey);
        this.entries.delete(oldestKey);
        if (evictedEntry) {
          this.ownedTextures.delete(evictedEntry.glTexture);
          if (this.activeEntry === evictedEntry) {
            this.activeEntry = null;
          }
          source.glTexture = evictedEntry.glTexture;
        } else {
          source.glTexture = null;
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
      // Roll back text/color and texture attachment so label never holds stale color or leaks VRAM.
      style.color = prevColor;
      internal._text = prevText;
      const currentTex = source.glTexture;
      if (evictedEntry !== undefined) {
        if (prevGlTex !== null && prevGlTex !== evictedEntry.glTexture) {
          source.glTexture = prevGlTex;
          if (currentTex !== null && currentTex !== prevGlTex && !this.ownedTextures.has(currentTex)) {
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
        source.glTexture = prevGlTex;
      } else if (currentTex !== prevGlTex && prevGlTex !== null && this.ownedTextures.has(prevGlTex)) {
        source.glTexture = prevGlTex;
        try {
          renderer.deleteTexture!(currentTex);
        } catch {
          // Isolate cleanup error during throw rollback
        }
      }
      if (this.activeEntry !== null && source.glTexture === this.activeEntry.glTexture) {
        applyCachedEntryGeometry(internal, frame, source, this.activeEntry);
      }
      throw err;
    }

    // Reconcile frame/source dimensions with the actual uploaded canvas size (fixes Phaser Text.js:1309
    // skipping frame.setSize when canvas dimensions already matched from an earlier miss).
    syncFrameDimensionsToCanvas(internal, frame, source, resolution);

    const producedTex = source.glTexture;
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
      this.boundResolution = resolution;
      this.activeEntry = entry;
      this.attachRestoreListener(renderer);
    } else {
      this.boundLabel = internal;
      this.boundResolution = resolution;
      this.activeEntry = null;
    }

    return false;
  }

  /**
   * Releases all non-active cached WebGL textures while preserving the single texture currently
   * bound to `label.frame.source.glTexture` (so Phaser's own Text.setResolution or Text.destroy
   * can safely update or delete it with zero leaks and zero double-deletes).
   */
  public clear(): void {
    this.detachRestoreListener();
    const label = this.boundLabel;
    const activeGlTex =
      label !== null && !isDestroyedText(label) ? (label.frame?.source?.glTexture ?? null) : null;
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
    this.activeEntry = null;
  }
}
