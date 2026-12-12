import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import type { DamageNumberItem } from '../src/render/damageNumbers';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers';
import { WebGLTextTextureCache, setTextAndColorAtomic } from '../src/render/cachedWebGLText';

interface FakeWebGLTextureWrapper {
  readonly id: number;
  webGLTexture: object | null;
  destroyed: boolean;
  updates: number;
  lastText: string;
  lastColor: string;
  destroy(): void;
}

interface FakeWebGLRenderer {
  readonly gl: { readonly isContextLost: () => boolean };
  contextLost: boolean;
  on(event: string, fn: () => void): void;
  off(event: string, fn: () => void): void;
  emitRestoreWebGL(): void;
  listenerCount(event: string): number;
  canvasToTexture(
    canvas: unknown,
    dst: FakeWebGLTextureWrapper | null | undefined,
  ): FakeWebGLTextureWrapper;
  deleteTexture(tex: FakeWebGLTextureWrapper | null | undefined): void;
}

interface FakeCanvasRenderer {
  readonly gl: null;
}

function isFakeWebGLRenderer(
  r: FakeWebGLRenderer | FakeCanvasRenderer,
): r is FakeWebGLRenderer {
  return r.gl !== null;
}

function createFakePhaserWebGLText(options?: {
  webgl?: boolean;
  contextLost?: boolean;
  resolution?: number;
  originX?: number;
  originY?: number;
  failOnSetText?: boolean;
  failAfterCanvasUpload?: boolean;
}) {
  const isWebGL = options?.webgl ?? true;
  let nextTexId = 1;
  const createdTextures: FakeWebGLTextureWrapper[] = [];
  const deletedTextures: FakeWebGLTextureWrapper[] = [];
  const rendererListeners = new Map<string, Set<() => void>>();
  let updateTextCalls = 0;
  let setTextCalls = 0;
  let setColorCalls = 0;
  let throwOnSetText = options?.failOnSetText ?? false;
  let throwAfterUpload = options?.failAfterCanvasUpload ?? false;

  const makeWrapper = (text: string, color: string): FakeWebGLTextureWrapper => {
    const w: FakeWebGLTextureWrapper = {
      id: nextTexId++,
      webGLTexture: { handle: nextTexId },
      destroyed: false,
      updates: 1,
      lastText: text,
      lastColor: color,
      destroy() {
        if (w.webGLTexture === null) return;
        w.destroyed = true;
        w.webGLTexture = null;
      },
    };
    createdTextures.push(w);
    return w;
  };

  const renderer: FakeWebGLRenderer | FakeCanvasRenderer = isWebGL
    ? {
        gl: {
          isContextLost: () => (renderer as FakeWebGLRenderer).contextLost,
        },
        contextLost: options?.contextLost ?? false,
        on(event: string, fn: () => void) {
          let set = rendererListeners.get(event);
          if (!set) {
            set = new Set();
            rendererListeners.set(event, set);
          }
          set.add(fn);
        },
        off(event: string, fn: () => void) {
          rendererListeners.get(event)?.delete(fn);
        },
        emitRestoreWebGL() {
          // Mimic Phaser WebGLRenderer.dispatchContextRestored: every live wrapper re-uploads the shared canvas!
          for (const w of createdTextures) {
            if (!w.destroyed) {
              w.webGLTexture = { restoredHandle: w.id };
              w.lastText = textObj.canvas.lastPaintedText;
              w.lastColor = textObj.canvas.lastPaintedColor;
            }
          }
          const listeners = [...(rendererListeners.get('restorewebgl') ?? [])];
          for (const fn of listeners) {
            fn();
          }
        },
        listenerCount(event: string) {
          return rendererListeners.get(event)?.size ?? 0;
        },
        canvasToTexture(
          _canvas: unknown,
          dst: FakeWebGLTextureWrapper | null | undefined,
        ): FakeWebGLTextureWrapper {
          if (dst) {
            dst.updates += 1;
            dst.lastText = textObj._text;
            dst.lastColor = textObj.style.color;
            return dst;
          }
          return makeWrapper(textObj._text, textObj.style.color);
        },
        deleteTexture(tex: FakeWebGLTextureWrapper | null | undefined): void {
          if (!tex) return;
          deletedTextures.push(tex);
          tex.destroy();
        },
      }
    : { gl: null };

  const initialWrapper = isWebGL ? makeWrapper('', '#ffffff') : null;
  const frameSource: {
    width: number;
    height: number;
    glTexture: FakeWebGLTextureWrapper | null;
    resolution: number;
  } = {
    width: 1,
    height: 1,
    glTexture: initialWrapper,
    resolution: options?.resolution ?? 2,
  };
  const frame: {
    source: typeof frameSource | null;
    width: number;
    height: number;
    cutWidth: number;
    cutHeight: number;
    readonly glTexture: FakeWebGLTextureWrapper | null;
    setSize(w: number, h: number): typeof frame;
  } = {
    source: frameSource,
    width: 1,
    height: 1,
    cutWidth: 1,
    cutHeight: 1,
    get glTexture() {
      return frame.source?.glTexture ?? null;
    },
    setSize(w: number, h: number) {
      frame.width = w;
      frame.height = h;
      frame.cutWidth = w;
      frame.cutHeight = h;
      return frame;
    },
  };

  const textObj = {
    _text: '',
    get text() {
      return textObj._text;
    },
    scene: { key: 'AshtideScene' } as unknown,
    active: true,
    visible: true,
    width: 1,
    height: 1,
    originX: options?.originX ?? 0,
    originY: options?.originY ?? 0,
    displayOriginX: 0,
    displayOriginY: 0,
    renderer,
    canvas: { width: 1, height: 1, lastPaintedText: '', lastPaintedColor: '' },
    frame,
    input: {
      customHitArea: false,
      hitArea: { width: 1, height: 1 },
    },
    style: {
      color: '#ffffff',
      resolution: options?.resolution ?? 2,
      setColor(c: string) {
        textObj.style.color = c;
        textObj.updateText();
        return textObj.style;
      },
    },
    updateDisplayOrigin() {
      textObj.displayOriginX = textObj.width * textObj.originX;
      textObj.displayOriginY = textObj.height * textObj.originY;
      return textObj;
    },
    updateText() {
      if (!frame.source) {
        throw new TypeError("Cannot read properties of null (reading 'glTexture')");
      }
      updateTextCalls += 1;
      const res = textObj.style.resolution;
      textObj.width = Math.max(1, textObj._text.length * 10);
      textObj.height = 16;
      textObj.updateDisplayOrigin();
      const fw = Math.max(1, textObj.width * res);
      const fh = Math.max(1, textObj.height * res);
      // Phaser 3.90 Text.js:1309-1327: ONLY calls frame.setSize when canvas dims actually change!
      if (textObj.canvas.width !== fw || textObj.canvas.height !== fh) {
        textObj.canvas.width = fw;
        textObj.canvas.height = fh;
        frame.setSize(fw, fh);
      }
      textObj.canvas.lastPaintedText = textObj._text;
      textObj.canvas.lastPaintedColor = textObj.style.color;
      if (isFakeWebGLRenderer(renderer)) {
        frame.source.glTexture = renderer.canvasToTexture(textObj.canvas, frame.source.glTexture);
      }
      if (throwAfterUpload) {
        throw new Error('simulated post-upload updateText failure');
      }
      if (textObj.input && !textObj.input.customHitArea) {
        textObj.input.hitArea.width = textObj.width;
        textObj.input.hitArea.height = textObj.height;
      }
      return textObj;
    },
    setText(next: string) {
      setTextCalls += 1;
      if (throwOnSetText) {
        throw new Error('simulated Text.setText failure');
      }
      if (next !== textObj._text) {
        textObj._text = next;
        textObj.updateText();
      }
      return textObj;
    },
    setColor(color: string) {
      setColorCalls += 1;
      textObj.style.setColor(color);
      return textObj;
    },
    setResolution(res: number) {
      textObj.style.resolution = res;
      if (frame.source) {
        frame.source.resolution = res;
      }
      textObj.updateText();
      return textObj;
    },
    // Matches real Phaser 3.90 GameObject.destroy() + Text.preDestroy(): NO `.destroyed` flag!
    destroy() {
      if (textObj.scene === undefined) return;
      textObj.active = false;
      textObj.visible = false;
      textObj.scene = undefined;
      if (isFakeWebGLRenderer(renderer) && frame.source?.glTexture) {
        renderer.deleteTexture(frame.source.glTexture);
        frame.source.glTexture = null;
      }
      frame.source = null;
    },
  };

  return {
    label: textObj as unknown as Phaser.GameObjects.Text,
    raw: textObj,
    renderer,
    createdTextures,
    deletedTextures,
    getUpdateTextCalls: () => updateTextCalls,
    getSetTextCalls: () => setTextCalls,
    getSetColorCalls: () => setColorCalls,
    setThrowOnSetText: (v: boolean) => {
      throwOnSetText = v;
    },
    setThrowAfterUpload: (v: boolean) => {
      throwAfterUpload = v;
    },
  };
}

function makeDamageItem(
  id: number,
  text: string,
  tier: 'normal' | 'crit' | 'armored' = 'normal',
): DamageNumberItem {
  return {
    id,
    text,
    damage: Number.parseInt(text, 10) || 17,
    x: 220 + (id % 5) * 18,
    y: 360 + (id % 4) * 14,
    tier,
    fontSizePx: 26,
    color: '#f8fafc',
    strokeColor: '#090b0f',
    scale: 1,
    alpha: 1,
    ageMs: 20,
    lifetimeMs: 520,
    targetId: `target-${id}`,
    originX: 220,
    originY: 360,
    comboIndex: 0,
    boxWidth: 44,
    boxHeight: 28,
    tiltRad: 0,
    slashAlpha: 0,
  };
}

describe('Commit C2: WebGLTextTextureCache, atomic text+color update, and DamageNumber SLRU', () => {
  it('reuses initial unowned texture, serves WebGL cache hits with 0 upload, and reconciles frame size on canvas-size-matched misses ([Audit P0 #1])', () => {
    const mock = createFakePhaserWebGLText({ webgl: true, resolution: 2, originX: 1, originY: 0.5 });
    const cache = new WebGLTextTextureCache(8);

    // 1. Miss #1 ('▲', 20x32) reuses initial unowned blank glTexture
    expect(cache.apply(mock.label, '▲', '#fbbf24')).toBe(false);
    expect(mock.getUpdateTextCalls()).toBe(1);
    expect(mock.createdTextures).toHaveLength(1);
    const texUp = mock.raw.frame.glTexture!;
    expect(texUp.lastText).toBe('▲');
    expect(mock.raw.frame.width).toBe(20);
    expect(mock.raw.frame.source!.width).toBe(20);

    // 2. Miss #2 ('▼ 散热', 80x32) preserves texUp and allocates texDown (1 updateText, NOT 2!)
    expect(cache.apply(mock.label, '▼ 散热', '#60a5fa')).toBe(false);
    expect(mock.getUpdateTextCalls()).toBe(2);
    expect(mock.createdTextures).toHaveLength(2);
    const texDown = mock.raw.frame.glTexture!;
    expect(texDown).not.toBe(texUp);
    expect(texUp.lastText).toBe('▲');
    expect(mock.raw.frame.width).toBe(80);
    expect(mock.raw.frame.source!.width).toBe(80);

    // 3. [Audit P0 #1] Hit #1 ('▲', 20x32) shrinks frame to 20x32 while label.canvas stays 80x32;
    //    then Miss #3 ('▲ 过热', ALSO 80x32!) hits Phaser's Text.js:1309 else-branch (skipping frame.setSize).
    //    WebGLTextTextureCache MUST reconcile frame.width and source.width back to 80!
    expect(cache.apply(mock.label, '▲', '#fbbf24')).toBe(true);
    expect(mock.raw.frame.width).toBe(20);
    expect(mock.raw.canvas.width).toBe(80);

    expect(cache.apply(mock.label, '▲ 过热', '#f87171')).toBe(false);
    expect(mock.getUpdateTextCalls()).toBe(3);
    expect(mock.raw.frame.width).toBe(80);
    expect(mock.raw.frame.source!.width).toBe(80);
    expect(mock.raw.width).toBe(40);
    expect(mock.raw.displayOriginX).toBe(40);

    // Re-hitting '▲ 过热' after another small hit must STILL carry exact 80x32 frame size!
    expect(cache.apply(mock.label, '▲', '#fbbf24')).toBe(true);
    expect(mock.raw.frame.width).toBe(20);
    expect(cache.apply(mock.label, '▲ 过热', '#f87171')).toBe(true);
    expect(mock.raw.frame.width).toBe(80);
    expect(mock.raw.frame.source!.width).toBe(80);
    expect(mock.getUpdateTextCalls()).toBe(3);

    // Clean teardown: clear() detaches restorewebgl listener and deletes non-active textures; destroy() deletes active
    cache.clear();
    expect(isFakeWebGLRenderer(mock.renderer) && mock.renderer.listenerCount('restorewebgl')).toBe(0);
    mock.raw.destroy();
    expect(mock.createdTextures.every((t) => t.destroyed)).toBe(true);
  });

  it('handles LRU in-place reuse, stationary RESTORE_WEBGL redraw, Phaser-faithful destroyed Text, and throw rollback ([Audit P1 #2])', () => {
    const mock = createFakePhaserWebGLText({ webgl: true, resolution: 2 });
    const cache = new WebGLTextTextureCache(3);

    cache.apply(mock.label, 'A', '#fff');
    const texA = mock.raw.frame.glTexture!;
    cache.apply(mock.label, 'BB', '#fff');
    const texB = mock.raw.frame.glTexture!;
    cache.apply(mock.label, 'CCC', '#fff');
    const texC = mock.raw.frame.glTexture!;
    expect(mock.createdTextures).toHaveLength(3);

    // Touch A -> order is [B (LRU), C, A (MRU)]
    expect(cache.apply(mock.label, 'A', '#fff')).toBe(true);

    // Insert D -> evicts B (LRU) and reuses texB in-place (0 new texture, 0 deleted!)
    expect(cache.apply(mock.label, 'DDDD', '#fbbf24')).toBe(false);
    expect(mock.createdTextures).toHaveLength(3);
    expect(mock.deletedTextures).toHaveLength(0);
    expect(mock.raw.frame.glTexture).toBe(texB);
    expect(texB.lastText).toBe('DDDD');

    // Switch back to cached hit 'A' (so canvas still holds 'DDDD' while active label shows 'A')
    expect(cache.apply(mock.label, 'A', '#fff')).toBe(true);
    expect(mock.raw.frame.glTexture).toBe(texA);
    expect(mock.raw.canvas.lastPaintedText).toBe('DDDD');

    // [Audit P1 #2b] RESTORE_WEBGL fires while stationary on 'A' (WITHOUT caller invoking apply()!):
    // restore listener MUST immediately clear stale wrappers AND redraw 'A' with '#fff' so pixels aren't 'DDDD'!
    const updatesBeforeRestore = mock.getUpdateTextCalls();
    if (isFakeWebGLRenderer(mock.renderer)) {
      mock.renderer.emitRestoreWebGL();
    }
    expect(mock.getUpdateTextCalls()).toBe(updatesBeforeRestore + 1);
    expect(mock.raw.frame.glTexture!.lastText).toBe('A');
    expect(mock.raw.frame.glTexture!.lastColor).toBe('#fff');
    expect(texB.destroyed).toBe(true);
    expect(texC.destroyed).toBe(true);
    expect(cache.size).toBe(0);

    // Refill cache to capacity 3, then simulate throw BEFORE upload & AFTER upload (evicting LRU):
    cache.apply(mock.label, 'A', '#fff');
    cache.apply(mock.label, 'X', '#111');
    cache.apply(mock.label, 'Y', '#222');
    const activeBeforeThrow = mock.raw.frame.glTexture!;

    // [Audit P1 #2c] Pre-upload throw must roll back style.color, _text, and active glTexture with 0 leaks
    mock.setThrowOnSetText(true);
    expect(() => cache.apply(mock.label, 'BOOM1', '#f87171')).toThrow('simulated Text.setText failure');
    expect(mock.raw.style.color).toBe('#222');
    expect(mock.raw.text).toBe('Y');
    expect(mock.raw.frame.glTexture).toBe(activeBeforeThrow);
    mock.setThrowOnSetText(false);

    // [Audit P1 #2c + P2] Post-upload throw on LRU eviction must roll back style.color, _text, active glTexture,
    // AND frame/text geometry (so 'Z' is not left stretched to 'BOOM2' width!) with 0 leaks
    cache.apply(mock.label, 'Z', '#333'); // fills capacity 3 again (width=10, frameWidth=20)
    const activeBeforePostThrow = mock.raw.frame.glTexture!;
    expect(mock.raw.width).toBe(10);
    expect(mock.raw.frame.width).toBe(20);
    mock.setThrowAfterUpload(true);
    expect(() => cache.apply(mock.label, 'BOOM2', '#ff0000')).toThrow(
      'simulated post-upload updateText failure',
    );
    expect(mock.raw.style.color).toBe('#333');
    expect(mock.raw.text).toBe('Z');
    expect(mock.raw.frame.glTexture).toBe(activeBeforePostThrow);
    expect(mock.raw.width).toBe(10);
    expect(mock.raw.frame.width).toBe(20);
    expect(mock.raw.frame.source!.width).toBe(20);
    mock.setThrowAfterUpload(false);

    // [Audit P1 #2a] Phaser-faithful destroy() (scene=undefined, frame.source=null, NO `.destroyed` field):
    // subsequent cache.apply() and setTextAndColorAtomic() must safely no-op without TypeError!
    cache.clear();
    mock.raw.destroy();
    expect(mock.createdTextures.every((t) => t.destroyed)).toBe(true);
    expect(() => cache.apply(mock.label, 'AFTER_DESTROY', '#fff')).not.toThrow();
    expect(() => setTextAndColorAtomic(mock.label, 'AFTER_DESTROY', '#fff')).not.toThrow();
  });

  it('re-syncs stale canvas pixels and frame dimensions when apply() runs during WebGL contextLost ([Audit C2 P1])', () => {
    // Mode 1: same (text, color) applied during contextLost after cache hit -> must repaint label.canvas
    // to active hit ('A') before RESTORE_WEBGL re-uploads shared canvas!
    {
      const m1 = createFakePhaserWebGLText({ webgl: true, resolution: 2 });
      const c1 = new WebGLTextTextureCache(4);
      c1.apply(m1.label, 'A', '#fff');       // miss: canvas='A' (20x32), frame=20x32
      c1.apply(m1.label, 'DDDD', '#f87171'); // miss: canvas='DDDD' (80x32), frame=80x32
      expect(c1.apply(m1.label, 'A', '#fff')).toBe(true); // hit: frame=20x32, canvas STILL 'DDDD' (80x32)

      if (isFakeWebGLRenderer(m1.renderer)) {
        m1.renderer.contextLost = true;
      }
      expect(c1.apply(m1.label, 'A', '#fff')).toBe(false);
      expect(m1.raw.canvas.lastPaintedText).toBe('A');
      expect(m1.raw.canvas.lastPaintedColor).toBe('#fff');
      expect(m1.raw.frame.width).toBe(20);
      expect(m1.raw.frame.source!.width).toBe(20);

      if (isFakeWebGLRenderer(m1.renderer)) {
        m1.renderer.contextLost = false;
        m1.renderer.emitRestoreWebGL();
      }
      expect(m1.raw.frame.glTexture!.lastText).toBe('A');
      expect(m1.raw.frame.glTexture!.lastColor).toBe('#fff');
      c1.clear();
      m1.raw.destroy();
      expect(m1.createdTextures.every((t) => t.destroyed)).toBe(true);
    }

    // Mode 2: canvas-size-matched different text ('EEEE', 80x32) applied during contextLost after small hit ('A', 20x32)
    // must reconcile frame.width and source.width back to 80 (preventing 4x squash on restore!)
    {
      const m2 = createFakePhaserWebGLText({ webgl: true, resolution: 2 });
      const c2 = new WebGLTextTextureCache(4);
      c2.apply(m2.label, 'A', '#fff');       // 20x32
      c2.apply(m2.label, 'DDDD', '#f87171'); // 80x32
      expect(c2.apply(m2.label, 'A', '#fff')).toBe(true); // frame=20x32, canvas=80x32

      if (isFakeWebGLRenderer(m2.renderer)) {
        m2.renderer.contextLost = true;
      }
      expect(c2.apply(m2.label, 'EEEE', '#60a5fa')).toBe(false);
      expect(m2.raw.canvas.lastPaintedText).toBe('EEEE');
      expect(m2.raw.canvas.lastPaintedColor).toBe('#60a5fa');
      expect(m2.raw.frame.width).toBe(80);
      expect(m2.raw.frame.source!.width).toBe(80);
      c2.clear();
      m2.raw.destroy();
      expect(m2.createdTextures.every((t) => t.destroyed)).toBe(true);
    }
  });

  it('performs atomic single-upload via setTextAndColorAtomic on real Text and falls back cleanly on Canvas2D or lightweight mocks', () => {
    const canvasMock = createFakePhaserWebGLText({ webgl: false });
    const cache = new WebGLTextTextureCache(8);
    expect(cache.apply(canvasMock.label, '标准 ▲', '#fbbf24')).toBe(false);
    expect(canvasMock.getUpdateTextCalls()).toBe(1);
    expect(canvasMock.raw.text).toBe('标准 ▲');
    expect(canvasMock.raw.style.color).toBe('#fbbf24');

    setTextAndColorAtomic(canvasMock.label, '标准 ▲', '#fbbf24');
    expect(canvasMock.getUpdateTextCalls()).toBe(1);

    setTextAndColorAtomic(canvasMock.label, '标准 ▲', '#60a5fa');
    expect(canvasMock.getUpdateTextCalls()).toBe(2);
    expect(canvasMock.raw.style.color).toBe('#60a5fa');

    setTextAndColorAtomic(canvasMock.label, '超频 ▼', '#f87171');
    expect(canvasMock.getUpdateTextCalls()).toBe(3);
    expect(canvasMock.raw.text).toBe('超频 ▼');
    expect(canvasMock.raw.style.color).toBe('#f87171');

    // Lightweight unit-test mock without updateText(): preserves setText + setColor spy calls
    const setTextSpy = vi.fn((t: string) => {
      liteMock.text = t;
      return liteMock;
    });
    const setColorSpy = vi.fn((c: string) => {
      liteMock.style.color = c;
      return liteMock;
    });
    const liteMock = {
      text: 'old',
      style: { color: '#111' },
      setText: setTextSpy,
      setColor: setColorSpy,
    };
    setTextAndColorAtomic(liteMock as unknown as Phaser.GameObjects.Text, 'new', '#222');
    expect(setTextSpy).toHaveBeenCalledWith('new');
    expect(setColorSpy).toHaveBeenCalledWith('#222');
  });

  it('PhaserDamageNumberRenderer acquireMainSlot uses scan-resistant SLRU eviction so transient merged numbers never thrash hot base numbers', () => {
    let setTextCalls = 0;
    const setTextLog: string[] = [];
    const stubScene = {
      game: { renderer: { type: 1 } },
      add: {
        graphics() {
          const g = {
            clear: () => g,
            fillStyle: () => g,
            fillRect: () => g,
            fillTriangle: () => g,
            lineStyle: () => g,
            beginPath: () => g,
            moveTo: () => g,
            lineTo: () => g,
            closePath: () => g,
            strokePath: () => g,
            setDepth: () => g,
            destroy: () => {},
          };
          return g;
        },
        text(_x: number, _y: number, initial: string) {
          const obj = {
            text: initial,
            style: {
              resolution: 2,
              fontSize: '26px',
              metrics: { ascent: 20, descent: 6, fontSize: 26 },
              getTextMetrics: () => obj.style.metrics,
              setStyle: () => {},
            },
            setOrigin: () => obj,
            setDepth: () => obj,
            setVisible: () => obj,
            setPosition: () => obj,
            setRotation: () => obj,
            setScale: () => obj,
            setAlpha: () => obj,
            setResolution: () => obj,
            setText(next: string) {
              setTextCalls += 1;
              setTextLog.push(next);
              obj.text = next;
              return obj;
            },
            destroy: () => {},
          };
          return obj;
        },
      },
    };

    const renderer = new PhaserDamageNumberRenderer(
      stubScene as unknown as Phaser.Scene,
      4,
      2,
      4,
    );

    renderer.render([
      makeDamageItem(1, '17'),
      makeDamageItem(2, '24'),
      makeDamageItem(3, '34'),
      makeDamageItem(4, '51'),
    ]);
    expect(setTextCalls).toBe(4);

    renderer.render([]);
    renderer.render([makeDamageItem(11, '17')]);
    renderer.render([makeDamageItem(12, '24')]);
    renderer.render([makeDamageItem(13, '34')]);
    expect(setTextCalls).toBe(4);

    // [Audit P1 #5] Multi-frame one-shot merged numbers surviving > hotProtectWindow frames (20 frames for cap=4 -> window=16)
    // must NOT advance mainSlotUseSeq on 'keep' frames or promote to protected — hot '17', '24', '34' stay protected!
    const m1 = makeDamageItem(21, '57×3');
    for (let f = 0; f < 20; f += 1) {
      renderer.render([{ ...m1, ageMs: 20 + f * 16 }]);
    }
    const m2 = makeDamageItem(22, '88×4');
    for (let f = 0; f < 10; f += 1) {
      renderer.render([{ ...m2, ageMs: 20 + f * 16 }]);
    }
    renderer.render([makeDamageItem(23, '119×5')]);
    expect(setTextCalls).toBe(7);

    renderer.render([
      makeDamageItem(31, '17'),
      makeDamageItem(32, '24'),
      makeDamageItem(33, '34'),
    ]);
    expect(
      setTextCalls,
      `expected 0 setText misses for hot numbers, log=${JSON.stringify(setTextLog)}`,
    ).toBe(7);

    // [Audit 83c66efb · P1 #1] Mixed tiers: slots 0..2 hold hot-protected 'normal' ('17','24','34'),
    // slot 3 holds a cold probation 'crit' ('99×4'). When a transient 'normal' merged hit ('142×5') arrives,
    // SLRU MUST evict cold probation slot 3 (different tier) instead of hot-protected 'normal' slot 0 ('17')!
    renderer.render([]);
    renderer.render([
      {
        ...makeDamageItem(40, '99×4', 'crit'),
        fontSizePx: 28,
        color: '#ffe066',
      },
    ]);
    expect(setTextCalls).toBe(8);
    renderer.render([]);
    renderer.render([makeDamageItem(41, '142×5', 'normal')]);
    expect(setTextCalls).toBe(9);
    renderer.render([
      makeDamageItem(42, '17', 'normal'),
      makeDamageItem(43, '24', 'normal'),
      makeDamageItem(44, '34', 'normal'),
    ]);
    expect(
      setTextCalls,
      `expected 0 setText misses after mixed-tier eviction, log=${JSON.stringify(setTextLog)}`,
    ).toBe(9);

    renderer.destroy();
  });
});
