import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => ({
  default: {
    AUTO: 0,
    CANVAS: 1,
    WEBGL: 2,
    HEADLESS: 3,
  },
}));

import type Phaser from 'phaser';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';

interface FakeGLTex {
  id: number;
  webGLTexture: { handle: number } | null;
  destroyed: boolean;
  pixels: { width: number; height: number; snapshot: string } | null;
}

function createRealisticWebGLDamageScene(opts?: { resolution?: number }) {
  const createdTextures: FakeGLTex[] = [];
  const liveTextures = new Set<FakeGLTex>();
  const restoreListeners = new Set<() => void>();
  let nextTexId = 1;
  let canvasToTextureCalls = 0;
  let updateTextCalls = 0;
  let setStyleCalls = 0;
  let doubleDeletes = 0;
  let contextLost = false;
  let glContextLost = false;
  let nullHandleNextUpload = false;
  let throwOnUpdateText = false;
  let throwOnUpdateTextMatch: ((t: { _text: string }) => boolean) | null = null;

  const makeTex = (canvasSnapshot: { width: number; height: number; snapshot: string }): FakeGLTex => {
    const tex: FakeGLTex = {
      id: nextTexId++,
      webGLTexture: { handle: nextTexId },
      destroyed: false,
      pixels: canvasSnapshot,
    };
    createdTextures.push(tex);
    liveTextures.add(tex);
    return tex;
  };

  const renderer = {
    type: 2, // Phaser.WEBGL
    gl: {
      isContextLost: () => glContextLost,
    },
    get contextLost() {
      return contextLost;
    },
    on(event: string, fn: () => void) {
      if (event === 'restorewebgl') {
        restoreListeners.add(fn);
      }
    },
    off(event: string, fn: () => void) {
      if (event === 'restorewebgl') {
        restoreListeners.delete(fn);
      }
    },
    canvasToTexture(
      canvas: { width: number; height: number; snapshot: string },
      dst: FakeGLTex | null,
    ): FakeGLTex {
      canvasToTextureCalls += 1;
      const forceNullHandle = nullHandleNextUpload;
      nullHandleNextUpload = false;
      if (dst !== null) {
        dst.pixels = canvas;
        if (glContextLost || forceNullHandle) {
          dst.webGLTexture = null;
        }
        return dst;
      }
      const created = makeTex(canvas);
      if (glContextLost || forceNullHandle) {
        created.webGLTexture = null;
      }
      return created;
    },
    deleteTexture(tex: FakeGLTex | null) {
      if (!tex) return;
      if (tex.destroyed) {
        doubleDeletes += 1;
        return;
      }
      tex.destroyed = true;
      tex.webGLTexture = null;
      liveTextures.delete(tex);
    },
  };

  const makeGfx = () => {
    const g = {
      destroyed: false,
      clear() {
        return g;
      },
      fillStyle() {
        return g;
      },
      fillRect() {
        return g;
      },
      fillTriangle() {
        return g;
      },
      lineStyle() {
        return g;
      },
      beginPath() {
        return g;
      },
      moveTo() {
        return g;
      },
      lineTo() {
        return g;
      },
      closePath() {
        return g;
      },
      strokePath() {
        return g;
      },
      setDepth() {
        return g;
      },
      destroy() {
        g.destroyed = true;
      },
    };
    return g;
  };

  const createdTexts: Array<{
    _text: string;
    readonly text: string;
    scene: unknown;
    width: number;
    height: number;
    displayOriginX: number;
    displayOriginY: number;
    originX: number;
    originY: number;
    depth: number;
    visible: boolean;
    renderer: typeof renderer;
    canvas: { width: number; height: number; snapshot: string };
    frame: {
      source: {
        width: number;
        height: number;
        resolution: number;
        glTexture: FakeGLTex | null;
      } | null;
      width: number;
      height: number;
      readonly glTexture: FakeGLTex | null;
      setSize: (w: number, h: number) => void;
    };
    style: {
      fontSize: string;
      fontStyle: string;
      color: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      shadow: unknown;
      metrics: { ascent: number; descent: number; fontSize: number };
      getTextMetrics: () => { ascent: number; descent: number; fontSize: number };
      setStyle: (
        payload: Record<string, unknown>,
        updateText?: boolean,
        setDefaults?: boolean,
      ) => void;
    };
    lastRenderedSnapshot: string;
    updateDisplayOrigin: () => void;
    updateText: () => void;
    setOrigin: (ox: number, oy?: number) => unknown;
    setDepth: (d: number) => unknown;
    setVisible: (v: boolean) => unknown;
    setPosition: () => unknown;
    setRotation: () => unknown;
    setScale: () => unknown;
    setAlpha: () => unknown;
    setText: (t: string) => unknown;
    setResolution: (r: number) => unknown;
    destroy: () => void;
  }> = [];
  const badgeTexts: typeof createdTexts = [];

  const sceneObj = {
    game: { renderer },
    sys: { game: { renderer } },
    add: {
      graphics: () => makeGfx(),
      text(
        _x: number,
        _y: number,
        initialText: string,
        initStyle: {
          fontSize?: string;
          fontStyle?: string;
          color?: string;
          stroke?: string;
          strokeThickness?: number;
          resolution?: number;
          shadow?: unknown;
          metrics?: { ascent: number; descent: number; fontSize: number };
        },
      ) {
        const res = initStyle.resolution ?? opts?.resolution ?? 2;
        const initFs = Number.parseFloat(initStyle.fontSize ?? '26') || 26;
        const canvas = { width: 1, height: 1, snapshot: '' };
        const frameSource: {
          width: number;
          height: number;
          resolution: number;
          glTexture: FakeGLTex | null;
        } = {
          width: 1,
          height: 1,
          resolution: res,
          glTexture: makeTex(canvas),
        };
        const frame = {
          source: frameSource as typeof frameSource | null,
          width: 1,
          height: 1,
          get glTexture() {
            return frame.source?.glTexture ?? null;
          },
          setSize(w: number, h: number) {
            frame.width = w;
            frame.height = h;
          },
        };
        const textObj = {
          _text: initialText,
          get text() {
            return textObj._text;
          },
          scene: sceneObj as unknown,
          width: 1,
          height: 1,
          originX: 0,
          originY: 0,
          displayOriginX: 0,
          displayOriginY: 0,
          depth: 0,
          visible: true,
          renderer,
          canvas,
          frame,
          lastRenderedSnapshot: '',
          style: {
            fontSize: initStyle.fontSize ?? '26px',
            fontStyle: initStyle.fontStyle ?? '800',
            color: initStyle.color ?? '#f8fafc',
            stroke: initStyle.stroke ?? '#090b10',
            strokeThickness: initStyle.strokeThickness ?? 5,
            resolution: res,
            shadow: (initStyle.shadow ?? null) as unknown,
            metrics: initStyle.metrics
              ? { ...initStyle.metrics }
              : { ascent: initFs * 0.8, descent: initFs * 0.2, fontSize: initFs },
            getTextMetrics() {
              return textObj.style.metrics;
            },
            setStyle(payload: Record<string, unknown>, shouldUpdate = true) {
              setStyleCalls += 1;
              if (typeof payload.fontSize === 'string') textObj.style.fontSize = payload.fontSize;
              if (typeof payload.fontStyle === 'string') textObj.style.fontStyle = payload.fontStyle;
              if (typeof payload.color === 'string') textObj.style.color = payload.color;
              if (typeof payload.stroke === 'string') textObj.style.stroke = payload.stroke;
              if (typeof payload.strokeThickness === 'number') {
                textObj.style.strokeThickness = payload.strokeThickness;
              }
              if (typeof payload.resolution === 'number') {
                textObj.style.resolution = payload.resolution;
              }
              if ('shadow' in payload) {
                textObj.style.shadow = payload.shadow;
              }
              if (payload.metrics && typeof payload.metrics === 'object') {
                textObj.style.metrics = {
                  ...(payload.metrics as { ascent: number; descent: number; fontSize: number }),
                };
              } else if (textObj.style.metrics == null) {
                const nextFs = Number.parseFloat(textObj.style.fontSize) || 26;
                textObj.style.metrics = {
                  ascent: nextFs * 0.8,
                  descent: nextFs * 0.2,
                  fontSize: nextFs,
                };
              }
              if (shouldUpdate) {
                textObj.updateText();
              }
            },
          },
          updateDisplayOrigin() {
            textObj.displayOriginX = textObj.originX * textObj.width;
            textObj.displayOriginY = textObj.originY * textObj.height;
          },
          updateText() {
            updateTextCalls += 1;
            if (throwOnUpdateText || (throwOnUpdateTextMatch !== null && throwOnUpdateTextMatch(textObj))) {
              throw new Error('simulated updateText failure');
            }
            const fs = Number.parseFloat(textObj.style.fontSize) || 26;
            const logicalW = Math.max(1, textObj._text.length * Math.round(fs * 0.6));
            const logicalH = Math.max(1, Math.round(fs * 1.2));
            const r = textObj.style.resolution;
            const pixelW = Math.max(1, Math.round(logicalW * r));
            const pixelH = Math.max(1, Math.round(logicalH * r));
            textObj.width = logicalW;
            textObj.height = logicalH;
            textObj.updateDisplayOrigin();
            const snap = `${textObj._text}|${textObj.style.fontSize}|${textObj.style.fontStyle}|${textObj.style.color}|${textObj.style.stroke}|r${r}`;
            textObj.canvas.snapshot = snap;
            textObj.lastRenderedSnapshot = snap;
            // Phaser 3.90 Text.js:1309-1315 parity: ONLY call frame.setSize when canvas dims change,
            // and NEVER mutate frame.source.width/height inside Text.updateText()!
            if (textObj.canvas.width !== pixelW || textObj.canvas.height !== pixelH) {
              textObj.canvas.width = pixelW;
              textObj.canvas.height = pixelH;
              frame.setSize(pixelW, pixelH);
            }
            if (frame.source) {
              frame.source.glTexture = textObj.renderer.canvasToTexture(
                textObj.canvas,
                frame.source.glTexture,
              );
            }
          },
          setOrigin(ox: number, oy = ox) {
            textObj.originX = ox;
            textObj.originY = oy;
            textObj.updateDisplayOrigin();
            return textObj;
          },
          setDepth(d: number) {
            textObj.depth = d;
            return textObj;
          },
          setVisible(v: boolean) {
            textObj.visible = v;
            return textObj;
          },
          setPosition() {
            return textObj;
          },
          setRotation() {
            return textObj;
          },
          setScale() {
            return textObj;
          },
          setAlpha() {
            return textObj;
          },
          setText(t: string) {
            if (t !== textObj._text) {
              textObj._text = t;
              textObj.updateText();
            }
            return textObj;
          },
          setResolution(r: number) {
            textObj.style.resolution = r;
            textObj.updateText();
            return textObj;
          },
          destroy() {
            textObj.scene = undefined;
            if (frame.source?.glTexture) {
              textObj.renderer.deleteTexture(frame.source.glTexture);
              frame.source.glTexture = null;
            }
            frame.source = null;
          },
        };
        if (initialText === '暴击') {
          badgeTexts.push(textObj);
        } else {
          createdTexts.push(textObj);
        }
        return textObj;
      },
    },
  };

  return {
    scene: sceneObj as unknown as Phaser.Scene,
    createdTexts,
    createdTextures,
    liveTextures,
    restoreListeners,
    getCanvasToTextureCalls: () => canvasToTextureCalls,
    getUpdateTextCalls: () => updateTextCalls,
    getSetStyleCalls: () => setStyleCalls,
    getDoubleDeletes: () => doubleDeletes,
    setContextLost: (lost: boolean) => {
      contextLost = lost;
      glContextLost = lost;
    },
    setNullHandleNextUpload: (v: boolean) => {
      nullHandleNextUpload = v;
    },
    setThrowOnUpdateText: (v: boolean) => {
      throwOnUpdateText = v;
    },
    setThrowOnUpdateTextMatch: (pred: ((t: { _text: string }) => boolean) | null) => {
      throwOnUpdateTextMatch = pred;
    },
    mutateAllLiveHandlesSilently: () => {
      // Simulates WebGL handles invalidated before restorewebgl listener runs (e.g. earlier listener calls render())
      for (const tex of liveTextures) {
        tex.webGLTexture = { handle: nextTexId++ };
      }
    },
    emitRestoreWebGL: () => {
      // Phaser 3.90 WebGLRenderer.dispatchContextRestored: WebGLTextureWrapper.createResource()
      // re-uploads each live wrapper's bound `pixels` (its creator slot's current canvas, even if overwritten!).
      contextLost = false;
      glContextLost = false;
      for (const tex of liveTextures) {
        tex.webGLTexture = { handle: nextTexId++ };
        if (tex.pixels) {
          tex.pixels = { ...tex.pixels };
        }
      }
      for (const fn of [...restoreListeners]) {
        fn();
      }
    },
  };
}

function makeItem(
  id: number,
  text: string,
  overrides?: Partial<DamageNumberItem>,
): DamageNumberItem {
  return {
    id,
    text,
    damage: Number.parseInt(text, 10) || 24,
    tier: 'normal',
    color: '#f8fafc',
    strokeColor: '#090b10',
    fontSizePx: 22,
    x: 160 + (id % 5) * 20,
    y: 260 + (id % 3) * 18,
    scale: 1,
    alpha: 1,
    tiltRad: 0,
    ageMs: 20,
    lifetimeMs: 650,
    targetId: `e-${id}`,
    originX: 160 + (id % 5) * 20,
    originY: 260 + (id % 3) * 18,
    comboIndex: 0,
    boxWidth: 44,
    boxHeight: 28,
    slashAlpha: 0,
    ...overrides,
  };
}

describe('Commit C4a: PhaserDamageNumberRenderer shared WebGL glyph texture cache', () => {
  it('shares 1 GPU texture across concurrent duplicate damage numbers with 0 redundant uploads and 0 VRAM leaks', () => {
    const h = createRealisticWebGLDamageScene({ resolution: 2 });
    const dmgr = new PhaserDamageNumberRenderer(h.scene, 16, 2, 4);

    // 5 simultaneous active hits all displaying "24"
    const items = [
      makeItem(1, '24'),
      makeItem(2, '24'),
      makeItem(3, '24'),
      makeItem(4, '24'),
      makeItem(5, '24'),
    ];
    dmgr.render(items, [], 1, 16);

    // Only 1 rasterize + upload for "24" across all 5 simultaneous Text objects!
    expect(h.getCanvasToTextureCalls()).toBe(1);
    expect(h.getUpdateTextCalls()).toBe(1);
    expect(h.createdTexts.length).toBe(5);

    const sharedTex = h.createdTexts[0]!.frame.glTexture;
    expect(sharedTex).not.toBeNull();
    for (let i = 0; i < 5; i += 1) {
      const t = h.createdTexts[i]!;
      expect(t.visible).toBe(true);
      expect(t.text).toBe('24');
      expect(t.frame.glTexture).toBe(sharedTex);
      expect(t.frame.width).toBe(h.createdTexts[0]!.frame.width);
      expect(t.frame.height).toBe(h.createdTexts[0]!.frame.height);
      expect(t.width).toBe(h.createdTexts[0]!.width);
      expect(t.height).toBe(h.createdTexts[0]!.height);
      expect(t.displayOriginX).toBe(h.createdTexts[0]!.displayOriginX);
      expect(t.displayOriginY).toBe(h.createdTexts[0]!.displayOriginY);
    }

    // Expire all 5 items -> slots unbind & detach shared glTexture (so Phaser destroy cannot double-free),
    // then re-bind a new "24" item -> MUST reattach the cached shared texture with 0 new uploads!
    dmgr.render([], [], 1, 16);
    for (let i = 0; i < 5; i += 1) {
      expect(h.createdTexts[i]!.visible).toBe(false);
      expect(h.createdTexts[i]!.frame.glTexture).toBeNull();
    }

    dmgr.render([makeItem(99, '24')], [], 1, 16);
    expect(h.getCanvasToTextureCalls()).toBe(1);
    const activeSlot = h.createdTexts.find((t) => t.visible);
    expect(activeSlot).toBeDefined();
    expect(activeSlot!.frame.glTexture).toBe(sharedTex);

    dmgr.destroy();
    expect(h.liveTextures.size).toBe(0);
    expect(h.getDoubleDeletes()).toBe(0);
    expect(h.restoreListeners.size).toBe(0);
  });

  it('syncs style on cache-hit -> cache-miss transition and reconciles frame size on Text.js:1309 canvas-matched misses', () => {
    const h = createRealisticWebGLDamageScene({ resolution: 2 });
    const dmgr = new PhaserDamageNumberRenderer(h.scene, 4, 2);

    // Frame 1: Slot 0 renders 4-char normal white "1000" (22px -> canvas pixelW = 4*13*2 = 104)
    //          Slot 1 renders 1-char crit gold "9" (30px -> narrow shared entry)
    //          Slot 2 renders 4-char crit gold "8888" (30px -> shared crit entry)
    dmgr.render(
      [
        makeItem(1, '1000', { tier: 'normal', color: '#f8fafc', fontSizePx: 22 }),
        makeItem(2, '9', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 }),
        makeItem(3, '8888', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 }),
      ],
      [],
      1,
      16,
    );
    const slot0 = h.createdTexts[0]!;
    const initialSlot0PixelW = slot0.canvas.width;
    expect(initialSlot0PixelW).toBeGreaterThan(0);

    // Frame 2: Expire item 1 & 2, bind Slot 0 to "9" via shared cache HIT (shrinks slot0.frame.width without resizing slot0.canvas!)
    dmgr.render(
      [
        makeItem(3, '8888', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 }),
        makeItem(4, '9', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 }),
      ],
      [],
      1,
      16,
    );
    const uploadsBeforeHitMiss = h.getCanvasToTextureCalls();
    expect(uploadsBeforeHitMiss).toBe(3);

    // Frame 3: Switch item 4's slot (which got crit "9" via cache hit -> styleSynced=false!) to a brand-new
    //          same-style crit miss "7777", AND another slot to a 4-char normal "2000" whose pixel size
    //          matches slot0.canvas.width (triggering Text.js:1309 conditional frame.setSize skip!).
    dmgr.render([], [], 1, 16);
    // Rebind slot 0 first to "9" (crit, hit -> narrows frame.width & marks styleSynced=false)
    dmgr.render(
      [makeItem(10, '9', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 })],
      [],
      1,
      16,
    );
    const hitSlot = h.createdTexts.find((t) => t.visible)!;
    expect(hitSlot.frame.width).toBeLessThan(initialSlot0PixelW);

    // Now render brand-new crit "7777" (same tier/color/size as the cache hit "9"!)
    dmgr.render([], [], 1, 16);
    dmgr.render(
      [makeItem(11, '7777', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 })],
      [],
      1,
      16,
    );
    const critMissSlot = h.createdTexts.find((t) => t.visible)!;
    // MUST have applied crit gold 30px 900 style, NOT stale normal white 22px style!
    expect(critMissSlot.lastRenderedSnapshot).toContain('7777|30px|900|#fde047|#451a03|r2');

    // Now force Text.js:1309 canvas-matched miss on slot0 specifically:
    // Give slot0 normal "1000" (sets slot0.canvas.width = initialSlot0PixelW),
    // then narrow hit "9" (shrinks frame.width < slot0.canvas.width),
    // then normal miss "2000" (exact same pixel width as "1000" -> canvas dims unchanged!).
    dmgr.render([], [], 1, 16);
    dmgr.render(
      [
        makeItem(20, '1000', { tier: 'normal', color: '#f8fafc', fontSizePx: 22 }),
        makeItem(21, '1000', { tier: 'normal', color: '#f8fafc', fontSizePx: 22 }),
        makeItem(22, '1000', { tier: 'normal', color: '#f8fafc', fontSizePx: 22 }),
        makeItem(23, '1000', { tier: 'normal', color: '#f8fafc', fontSizePx: 22 }),
      ],
      [],
      1,
      16,
    );
    // Shrink every slot's frame via hit on "9"
    dmgr.render([], [], 1, 16);
    dmgr.render(
      [
        makeItem(30, '9', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 }),
        makeItem(31, '9', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 }),
        makeItem(32, '9', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 }),
        makeItem(33, '9', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 }),
      ],
      [],
      1,
      16,
    );
    // Now render brand-new 4-char normal "2000" (matches initialSlot0PixelW so Text.js:1309 skips frame.setSize)
    dmgr.render([], [], 1, 16);
    dmgr.render(
      [makeItem(40, '2000', { tier: 'normal', color: '#f8fafc', fontSizePx: 22 })],
      [],
      1,
      16,
    );
    const reconciled = h.createdTexts.find((t) => t.visible)!;
    expect(reconciled.frame.width).toBe(reconciled.canvas.width);
    expect(reconciled.frame.height).toBe(reconciled.canvas.height);
    expect(reconciled.frame.source!.width).toBe(reconciled.canvas.width);
    expect(reconciled.frame.source!.height).toBe(reconciled.canvas.height);

    dmgr.destroy();
    expect(h.liveTextures.size).toBe(0);
    expect(h.getDoubleDeletes()).toBe(0);
  });

  it('never evicts pinned active glyphs under LRU saturation and bounds VRAM cleanly', () => {
    const h = createRealisticWebGLDamageScene({ resolution: 2 });
    const dmgr = new PhaserDamageNumberRenderer(h.scene, 8, 2);

    // Pin item 1 ("PIN1") across 120 distinct unpinned sequential glyphs (> 96 cache cap)
    const pinned = makeItem(1, 'PIN1');
    dmgr.render([pinned], [], 1, 16);
    const pinnedTex = h.createdTexts[0]!.frame.glTexture!;
    expect(pinnedTex).not.toBeNull();

    for (let k = 1; k <= 120; k += 1) {
      dmgr.render([pinned, makeItem(100 + k, `V${k}`)], [], 1, 16);
    }

    // Pinned texture MUST still be alive & attached to slot 0!
    expect(pinnedTex.destroyed).toBe(false);
    expect(h.createdTexts[0]!.frame.glTexture).toBe(pinnedTex);
    // Recent unpinned glyph ("V120") MUST stay warm in the shared cache (0 new uploads even across 3 concurrent hits!)
    const uploadsBeforeWarmReplay = h.getCanvasToTextureCalls();
    dmgr.render(
      [pinned, makeItem(501, 'V120'), makeItem(502, 'V120'), makeItem(503, 'V120')],
      [],
      1,
      16,
    );
    expect(h.getCanvasToTextureCalls()).toBe(uploadsBeforeWarmReplay);
    // VRAM must stay strictly bounded (<= 96 cached + <= 16 free pool + <= 8 slots)
    expect(h.liveTextures.size).toBeLessThanOrEqual(120);

    dmgr.destroy();
    expect(h.liveTextures.size).toBe(0);
    expect(h.getDoubleDeletes()).toBe(0);
  });

  it('handles setTextResolution resize, WebGL contextLost fallback, and restorewebgl stationary recovery with 0 leaks', () => {
    const h = createRealisticWebGLDamageScene({ resolution: 2 });
    const dmgr = new PhaserDamageNumberRenderer(h.scene, 8, 2);

    // Active crit items sharing "64" at res=2
    const critA = makeItem(1, '64', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 });
    const critB = makeItem(2, '64', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 });
    dmgr.render([critA, critB], [], 1, 16);
    const oldTex = h.createdTexts[0]!.frame.glTexture!;
    expect(h.createdTexts[1]!.frame.glTexture).toBe(oldTex);

    // 1. Viewport resize -> setTextResolution(4): must delete old res=2 shared texture ONCE & redraw visible slots cleanly at res=4 (sharing 1 r4 texture)!
    dmgr.setTextResolution(4);
    expect(oldTex.destroyed).toBe(true);
    expect(h.getDoubleDeletes()).toBe(0);
    const newResTex = h.createdTexts[0]!.frame.glTexture!;
    expect(newResTex).not.toBeNull();
    expect(newResTex.destroyed).toBe(false);
    expect(h.createdTexts[1]!.frame.glTexture).toBe(newResTex);
    for (let i = 0; i < 2; i += 1) {
      const t = h.createdTexts[i]!;
      expect(t.style.resolution).toBe(4);
      expect(t.frame.source!.resolution).toBe(4);
      expect(t.frame.glTexture!.pixels!.snapshot).toContain('64|30px|900|#fde047|#451a03|r4');
    }

    // 2. Stationary WebGL restorewebgl recovery:
    //    Slot 0 renders "88" (creates entry_88), Slot 1 joins "88" (shared), then Slot 0 switches to "99"
    //    (overwriting Slot 0's canvas!), then WebGL context is lost and restored while Slot 1 still shows "88"!
    const n88a = makeItem(10, '88', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 });
    const n88b = makeItem(11, '88', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 });
    dmgr.render([n88a, n88b], [], 1, 16);
    const n99 = makeItem(12, '99', { tier: 'normal', color: '#f8fafc', fontSizePx: 22 });
    dmgr.render([n99, n88b], [], 1, 16);

    h.emitRestoreWebGL();
    // Both active slots must have fresh valid textures matching their TRUE text & style!
    const visibleSlots = h.createdTexts.filter((t) => t.visible);
    expect(visibleSlots.length).toBe(2);
    const slot88 = visibleSlots.find((t) => t.text === '88')!;
    const slot99 = visibleSlots.find((t) => t.text === '99')!;
    expect(slot88).toBeDefined();
    expect(slot99).toBeDefined();
    expect(slot88.frame.glTexture).not.toBeNull();
    expect(slot88.frame.glTexture!.destroyed).toBe(false);
    expect(slot88.lastRenderedSnapshot).toContain('88|30px|900|#fde047|#451a03|r4');
    expect(slot99.lastRenderedSnapshot).toContain('99|22px|800|#f8fafc|#090b10|r4');

    // 3. Context-lost fallback while rendering, followed by restorewebgl + subsequent WebGL render recovery
    h.setContextLost(true);
    dmgr.render([n99, n88b], [], 1, 16);
    expect(h.getDoubleDeletes()).toBe(0);
    h.emitRestoreWebGL();
    dmgr.render([n99, n88b], [], 1, 16);
    for (const t of h.createdTexts.filter((x) => x.visible)) {
      expect(t.frame.glTexture).not.toBeNull();
      expect(t.frame.glTexture!.destroyed).toBe(false);
      expect(t.frame.glTexture!.webGLTexture).not.toBeNull();
    }

    dmgr.destroy();
    expect(h.liveTextures.size).toBe(0);
    expect(h.getDoubleDeletes()).toBe(0);
    expect(h.restoreListeners.size).toBe(0);
  });

  it('[Audit 17e0f000 · P1 #2 & #3] strictly caps sharedGlyphEntries <= 96 under 100 pinned distinct items and avoids 60 FPS overflow re-uploads', () => {
    const h = createRealisticWebGLDamageScene({ resolution: 2 });
    const dmgr = new PhaserDamageNumberRenderer(h.scene, 100, 2, 4);
    const internals = dmgr as unknown as {
      sharedGlyphEntries: Map<string, unknown>;
      mainTexts: Array<{ sharedGlyphEntry: unknown }>;
    };

    // Frame 1: 100 simultaneously visible DISTINCT damage numbers (> MAX_SHARED_GLYPH_ENTRIES = 96)
    const items = Array.from({ length: 100 }, (_, i) => makeItem(i + 1, `${1000 + i}`));
    dmgr.render(items, [], 1, 16);

    expect(h.createdTexts).toHaveLength(100);
    expect(internals.sharedGlyphEntries.size).toBe(96);
    let unsharedCount = 0;
    const seenTextures = new Set<object>();
    for (let i = 0; i < 100; i += 1) {
      const tex = h.createdTexts[i]!.frame.glTexture;
      expect(tex).not.toBeNull();
      expect(tex!.destroyed).toBe(false);
      seenTextures.add(tex!);
      if (internals.mainTexts[i]!.sharedGlyphEntry === null) {
        unsharedCount += 1;
      }
    }
    expect(seenTextures.size).toBe(100);
    expect(unsharedCount).toBe(4);

    // Frame 2: Rendering the exact same 100 items MUST perform 0 redundant uploads (including the 4 unshared overflow slots!)
    // and MUST keep sharedGlyphEntries.size strictly capped at 96!
    const uploadsAfterFrame1 = h.getCanvasToTextureCalls();
    dmgr.render(items, [], 1, 16);
    expect(h.getCanvasToTextureCalls()).toBe(uploadsAfterFrame1);
    expect(internals.sharedGlyphEntries.size).toBe(96);

    // clear() unbinds all slots while keeping the 96 shared entries warm (0 new uploads for cached '1000')
    dmgr.clear();
    expect(internals.sharedGlyphEntries.size).toBe(96);
    dmgr.render([makeItem(201, '1000'), makeItem(202, '1000')], [], 1, 16);
    expect(h.getCanvasToTextureCalls()).toBe(uploadsAfterFrame1);

    dmgr.destroy();
    expect(h.liveTextures.size).toBe(0);
    expect(h.getDoubleDeletes()).toBe(0);
    expect(h.restoreListeners.size).toBe(0);
  });

  it('[Audit 17e0f000 · P0 #1 & P1 #4] prevents visible frame.glTexture===null on mid-frame handle invalidation, empty-string restorewebgl, and throw-rollback -> fallback recovery', () => {
    // 1. P0 #1: Mid-frame stale handle invalidation (new armored miss processed BEFORE surviving stale normal hit)
    //    must NEVER leave any visible slot with frame.glTexture === null!
    {
      const h = createRealisticWebGLDamageScene({ resolution: 2 });
      const dmgr = new PhaserDamageNumberRenderer(h.scene, 8, 2, 4);
      const itemB = makeItem(1, '24', { tier: 'normal' });
      dmgr.render([itemB], [], 1, 16);
      // Silently invalidate live handles (simulating restorewebgl ordering where render() runs first)
      h.mutateAllLiveHandlesSilently();
      // Frame 2: armored '15' runs BEFORE normal '24' in TIER_RENDER_ORDER!
      const itemA = makeItem(2, '15', { tier: 'armored', color: '#cbd5e1' });
      dmgr.render([itemA, itemB], [], 1, 16);
      const visible = h.createdTexts.filter((t) => t.visible);
      expect(visible).toHaveLength(2);
      for (const t of visible) {
        expect(t.frame.glTexture, `visible slot "${t.text}" must have non-null glTexture`).not.toBeNull();
        expect(t.frame.glTexture!.destroyed).toBe(false);
        expect(t.frame.glTexture!.webGLTexture).not.toBeNull();
      }
      dmgr.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }

    // 2. P1 #4A: Active empty-string slot across restorewebgl must NEVER remain visible with glTexture === null
    {
      const h = createRealisticWebGLDamageScene({ resolution: 2 });
      const dmgr = new PhaserDamageNumberRenderer(h.scene, 4, 2, 2);
      const emptyItem = makeItem(1, '');
      dmgr.render([emptyItem], [], 1, 16);
      h.emitRestoreWebGL();
      for (const t of h.createdTexts.filter((x) => x.visible)) {
        expect(t.frame.glTexture).not.toBeNull();
        expect(t.frame.glTexture!.destroyed).toBe(false);
      }
      // Also if restorewebgl redraw throws, slot must be hidden (never visible with glTexture === null)
      h.setThrowOnUpdateText(true);
      h.emitRestoreWebGL();
      h.setThrowOnUpdateText(false);
      for (const t of h.createdTexts.filter((x) => x.visible)) {
        expect(t.frame.glTexture).not.toBeNull();
      }
      dmgr.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }

    // 3. P1 #4B: Throw during WebGL miss after obj.setText('555') mutated internal._text must hide the slot
    //    (never visible with glTexture === null) and cleanly redraw on subsequent fallback render for '555'!
    {
      const h = createRealisticWebGLDamageScene({ resolution: 2 });
      const dmgr = new PhaserDamageNumberRenderer(h.scene, 4, 2, 2);
      const itemA = makeItem(1, '24');
      dmgr.render([itemA], [], 1, 16);
      // Force throw during miss on same bound item (which is currently visible!) -> setText('555') mutates _text='555' then updateText throws
      h.setThrowOnUpdateText(true);
      const item555 = makeItem(1, '555');
      expect(() => dmgr.render([item555], [], 1, 16)).toThrow('simulated updateText failure');
      h.setThrowOnUpdateText(false);
      // No visible slot may have glTexture === null after throw!
      for (const t of h.createdTexts.filter((x) => x.visible)) {
        expect(t.frame.glTexture).not.toBeNull();
      }
      // Next render enters fallback path (contextLost = true) with same text '555' (internal._text is already '555'!)
      // Fallback MUST STILL invoke updateText() so glTexture & canvas snapshot are restored!
      const updatesBeforeFallback = h.getUpdateTextCalls();
      h.setContextLost(true);
      dmgr.render([item555], [], 1, 16);
      expect(h.getUpdateTextCalls()).toBeGreaterThan(updatesBeforeFallback);
      const recovered = h.createdTexts.find((x) => x.text === '555')!;
      expect(recovered.lastRenderedSnapshot).toContain('555|');
      expect(recovered.frame.glTexture).not.toBeNull();
      dmgr.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }
  });

  it('[Audit a9af5c96 · P1 #1 & P1 #3] isolates per-slot throws/contextLost inside setTextResolution() and prevents mutual recursion in invalidateSharedGlyphCacheMidPass()', () => {
    // 1. P1 #1: setTextResolution() with mid-loop throw on slot 0 MUST NOT abort setTextResolution,
    //    MUST hide slot 0 (never visible with glTexture===null), and MUST still resize slot 1 cleanly!
    {
      const h = createRealisticWebGLDamageScene({ resolution: 2 });
      const dmgr = new PhaserDamageNumberRenderer(h.scene, 8, 2, 4);
      const itemA = makeItem(1, '64', { tier: 'crit', color: '#fde047', strokeColor: '#451a03', fontSizePx: 30 });
      const itemB = makeItem(2, '88', { tier: 'normal', color: '#f8fafc', fontSizePx: 22 });
      dmgr.render([itemA, itemB], [], 1, 16);

      // Simulate slot0 throwing during setTextResolution(4)
      h.setThrowOnUpdateTextMatch((t) => t._text === '64');
      expect(() => dmgr.setTextResolution(4)).not.toThrow();
      h.setThrowOnUpdateTextMatch(null);

      // Slot 0 failed redraw -> must NOT remain visible with glTexture === null!
      // Slot 1 ('88') MUST have been resized cleanly to r4 with valid non-null glTexture!
      const slot64 = h.createdTexts.find((t) => t.text === '64')!;
      const slot88 = h.createdTexts.find((t) => t.text === '88')!;
      expect(slot64.visible).toBe(false);
      expect(slot88.visible).toBe(true);
      expect(slot88.style.resolution).toBe(4);
      expect(slot88.frame.glTexture).not.toBeNull();
      expect(slot88.frame.glTexture!.destroyed).toBe(false);
      expect(slot88.frame.glTexture!.pixels!.snapshot).toContain('88|22px|800|#f8fafc|#090b10|r4');

      // Also test setTextResolution during contextLost: no visible WebGL slot may end with glTexture === null OR webGLTexture === null
      h.setContextLost(true);
      expect(() => dmgr.setTextResolution(3)).not.toThrow();
      for (const t of h.createdTexts.filter((x) => x.visible)) {
        expect(t.frame.glTexture).not.toBeNull();
        expect(t.frame.glTexture!.webGLTexture).not.toBeNull();
      }
      dmgr.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }

    // 2. [Audit a9af5c96 · P1 #3 + Audit 7a7426b9 · P1 #3]: Distinct renderer instances across >= 3 visible slots
    //    must NOT trigger unbounded mutual recursion, must NEVER alias textures across WebGL contexts (duplicate text),
    //    and must leave 0 leaked textures on BOTH h1 and h2 after destroy()!
    {
      const h1 = createRealisticWebGLDamageScene({ resolution: 2 });
      const h2 = createRealisticWebGLDamageScene({ resolution: 2 });
      const dmgr = new PhaserDamageNumberRenderer(h1.scene, 8, 2, 4);
      const item1 = makeItem(1, '11');
      const item2 = makeItem(2, '22');
      const item3 = makeItem(3, '33');
      dmgr.render([item1, item2, item3], [], 1, 16);

      // Mutate slots 1 & 2 to reference a second WebGL renderer R2 while slot 0 stays on R1
      const r2 = (h2.scene as unknown as { game: { renderer: typeof h1.createdTexts[0]['renderer'] } }).game.renderer;
      h1.createdTexts[1]!.renderer = r2;
      h1.createdTexts[2]!.renderer = r2;

      const updatesBefore = h1.getUpdateTextCalls();
      expect(() => dmgr.render([item1, item2, item3], [], 1, 16)).not.toThrow();
      // Bounded work (NOT stack-exhausting thousands of recursive redraws!)
      expect(h1.getUpdateTextCalls() - updatesBefore).toBeLessThan(15);
      for (const t of h1.createdTexts.filter((x) => x.visible)) {
        expect(t.frame.glTexture).not.toBeNull();
        expect(t.frame.glTexture!.webGLTexture).not.toBeNull();
        expect(t.frame.glTexture!.destroyed).toBe(false);
      }

      // Duplicate text across R1 (item1 '11') and R2 (item2 '11', item3 '11'):
      // MUST NEVER alias an R1 texture onto an R2 slot!
      const dup1 = makeItem(1, '11');
      const dup2 = makeItem(2, '11');
      const dup3 = makeItem(3, '11');
      dmgr.render([dup1, dup2, dup3], [], 1, 16);
      const slot0 = h1.createdTexts[0]!;
      const slot1 = h1.createdTexts[1]!;
      const slot2 = h1.createdTexts[2]!;
      expect(slot0.visible).toBe(true);
      expect(slot1.visible).toBe(true);
      expect(slot2.visible).toBe(true);
      expect(slot0.frame.glTexture).not.toBeNull();
      expect(slot1.frame.glTexture).not.toBeNull();
      expect(slot0.frame.glTexture).not.toBe(slot1.frame.glTexture);
      expect(h1.liveTextures.has(slot0.frame.glTexture!)).toBe(true);
      expect(h2.liveTextures.has(slot1.frame.glTexture!)).toBe(true);
      expect(slot2.frame.glTexture).toBe(slot1.frame.glTexture);

      dmgr.destroy();
      expect(h1.liveTextures.size).toBe(0);
      expect(h2.liveTextures.size).toBe(0);
      expect(h1.getDoubleDeletes()).toBe(0);
      expect(h2.getDoubleDeletes()).toBe(0);
    }

    // 3. [Audit 7a7426b9 · P1 #3 direct 2-frame trigger]: slot0 ('11') & slot1 ('22') both cached on R1 in Frame 1,
    //    then slot1 switches to R2 and renders SAME text '11' in Frame 2 -> invalidateSharedGlyphCacheMidPass
    //    repairs slot0 unshared on R1, and slot1 renders its own R2 texture (0 cross-context aliasing, 0 leaks)!
    {
      const h1 = createRealisticWebGLDamageScene({ resolution: 2 });
      const h2 = createRealisticWebGLDamageScene({ resolution: 2 });
      const dmgr = new PhaserDamageNumberRenderer(h1.scene, 8, 2, 4);
      dmgr.render([makeItem(1, '11'), makeItem(2, '22')], [], 1, 16);

      const r2 = (h2.scene as unknown as { game: { renderer: typeof h1.createdTexts[0]['renderer'] } }).game.renderer;
      h1.createdTexts[1]!.renderer = r2;

      dmgr.render([makeItem(1, '11'), makeItem(2, '11')], [], 1, 16);
      const slot0 = h1.createdTexts[0]!;
      const slot1 = h1.createdTexts[1]!;
      expect(slot0.visible).toBe(true);
      expect(slot1.visible).toBe(true);
      expect(slot0.frame.glTexture).not.toBeNull();
      expect(slot1.frame.glTexture).not.toBeNull();
      expect(slot0.frame.glTexture).not.toBe(slot1.frame.glTexture);
      expect(h1.liveTextures.has(slot0.frame.glTexture!)).toBe(true);
      expect(h2.liveTextures.has(slot1.frame.glTexture!)).toBe(true);

      dmgr.destroy();
      expect(h1.liveTextures.size).toBe(0);
      expect(h2.liveTextures.size).toBe(0);
      expect(h1.getDoubleDeletes()).toBe(0);
      expect(h2.getDoubleDeletes()).toBe(0);
    }
  });

  it('[Audit 7a7426b9 · P1 #2] deletes dead webGLTexture===null wrappers instead of poisoning freeSharedGlyphTextures or reusing them in-place, and hides null-handle slots', () => {
    // 2a. Transient null-handle upload on slot A -> slot A is hidden, then next healthy miss deletes dead wrapper & recovers caching
    {
      const h = createRealisticWebGLDamageScene({ resolution: 2 });
      const dmgr = new PhaserDamageNumberRenderer(h.scene, 8, 2, 4);

      h.setNullHandleNextUpload(true);
      dmgr.render([makeItem(1, '77')], [], 1, 16);
      const slotA = h.createdTexts[0]!;
      const deadTexA = slotA.frame.glTexture!;
      expect(deadTexA).not.toBeNull();
      expect(deadTexA.webGLTexture).toBeNull();
      expect(slotA.visible).toBe(false);

      // Next frame healthy miss ('88'): must delete deadTexA, allocate fresh valid wrapper, show slotA, and share with concurrent '88'
      dmgr.render([makeItem(1, '88'), makeItem(2, '88')], [], 1, 16);
      expect(deadTexA.destroyed).toBe(true);
      expect(slotA.visible).toBe(true);
      expect(slotA.frame.glTexture).not.toBeNull();
      expect(slotA.frame.glTexture).not.toBe(deadTexA);
      expect(slotA.frame.glTexture!.webGLTexture).not.toBeNull();
      const slotB = h.createdTexts[1]!;
      expect(slotB.visible).toBe(true);
      expect(slotB.frame.glTexture).toBe(slotA.frame.glTexture);

      dmgr.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }

    // 2b. Dead null-handle wrapper on slot B followed by shared cache hit MUST delete dead wrapper immediately
    //     (NEVER push it into freeSharedGlyphTextures to poison subsequent slot C!)
    {
      const h = createRealisticWebGLDamageScene({ resolution: 2 });
      const dmgr = new PhaserDamageNumberRenderer(h.scene, 8, 2, 4);

      // Seed cached glyph '99' on slot 0
      dmgr.render([makeItem(1, '99')], [], 1, 16);
      const cachedTex99 = h.createdTexts[0]!.frame.glTexture!;
      expect(cachedTex99.webGLTexture).not.toBeNull();

      // Inject transient null-handle upload on slot 1 ('55')
      h.setNullHandleNextUpload(true);
      dmgr.render([makeItem(1, '99'), makeItem(2, '55')], [], 1, 16);
      const slot1 = h.createdTexts[1]!;
      const deadTexB = slot1.frame.glTexture!;
      expect(deadTexB).not.toBeNull();
      expect(deadTexB.webGLTexture).toBeNull();
      expect(slot1.visible).toBe(false);

      // Now slot 1 hits cached '99', and brand-new slot 2 misses with '66':
      // deadTexB MUST be deleted (not recycled into freeSharedGlyphTextures), so slot 2 gets a live wrapper!
      dmgr.render([makeItem(1, '99'), makeItem(2, '99'), makeItem(3, '66')], [], 1, 16);
      expect(deadTexB.destroyed).toBe(true);
      expect(slot1.visible).toBe(true);
      expect(slot1.frame.glTexture).toBe(cachedTex99);
      const slot2 = h.createdTexts[2]!;
      expect(slot2.visible).toBe(true);
      expect(slot2.frame.glTexture).not.toBeNull();
      expect(slot2.frame.glTexture).not.toBe(deadTexB);
      expect(slot2.frame.glTexture!.webGLTexture).not.toBeNull();

      dmgr.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }
  });
});
