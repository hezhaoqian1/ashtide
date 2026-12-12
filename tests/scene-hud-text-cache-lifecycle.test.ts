import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      CANVAS: 1,
      WEBGL: 2,
      HEADLESS: 3,
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            R: 82,
            M: 77,
            V: 86,
            B: 66,
            Q: 81,
            E: 69,
            W: 87,
            S: 83,
            UP: 38,
            DOWN: 40,
            ONE: 49,
            TWO: 50,
            THREE: 51,
            FOUR: 52,
            FIVE: 53,
            SIX: 54,
            H: 72,
            P: 80,
            ENTER: 13,
            ESC: 27,
          },
        },
      },
    },
  };
});

import type Phaser from 'phaser';
import { AshtideScene } from '../src/game/AshtideScene.ts';
import type { WebGLTextTextureCache } from '../src/render/cachedWebGLText.ts';

interface TrackedTex {
  webGLTexture: object | null;
  destroyed: boolean;
  destroy(): void;
}

function makeSceneFakeWebGLText(resolution = 2) {
  const created: TrackedTex[] = [];
  const listeners = new Set<() => void>();
  let nextId = 1;
  const makeTex = (): TrackedTex => {
    const t: TrackedTex = {
      webGLTexture: { id: nextId++ },
      destroyed: false,
      destroy() {
        if (t.webGLTexture === null) return;
        t.destroyed = true;
        t.webGLTexture = null;
      },
    };
    created.push(t);
    return t;
  };
  const renderer = {
    gl: { isContextLost: () => false },
    contextLost: false,
    on: (_ev: string, fn: () => void) => listeners.add(fn),
    off: (_ev: string, fn: () => void) => listeners.delete(fn),
    canvasToTexture: (_c: unknown, dst: TrackedTex | null) => dst ?? makeTex(),
    deleteTexture: (tex: TrackedTex | null) => tex?.destroy(),
  };
  const frameSource: {
    width: number;
    height: number;
    glTexture: TrackedTex | null;
    resolution: number;
  } = {
    width: 1,
    height: 1,
    glTexture: makeTex(),
    resolution,
  };
  const frame = {
    source: frameSource as typeof frameSource | null,
    width: 1,
    height: 1,
    setSize(w: number, h: number) {
      frame.width = w;
      frame.height = h;
      return frame;
    },
  };
  const textObj = {
    _text: '',
    get text() {
      return textObj._text;
    },
    scene: { key: 'AshtideScene' } as unknown,
    width: 1,
    height: 1,
    displayOriginX: 0,
    displayOriginY: 0,
    renderer,
    canvas: { width: 1, height: 1 },
    frame,
    style: {
      color: '#fff',
      resolution,
    },
    updateDisplayOrigin() {
      return textObj;
    },
    updateText() {
      const lines = textObj._text.split('\n');
      let maxChars = 0;
      for (const line of lines) {
        if (line.length > maxChars) maxChars = line.length;
      }
      const w = Math.max(1, maxChars * 10);
      const h = Math.max(1, lines.length * 16);
      textObj.width = w;
      textObj.height = h;
      const fw = w * textObj.style.resolution;
      const fh = h * textObj.style.resolution;
      if (textObj.canvas.width !== fw || textObj.canvas.height !== fh) {
        textObj.canvas.width = fw;
        textObj.canvas.height = fh;
        frame.setSize(fw, fh);
      }
      if (frame.source) {
        frame.source.glTexture = renderer.canvasToTexture(textObj.canvas, frame.source.glTexture);
      }
      return textObj;
    },
    setText(next: string) {
      if (next !== textObj._text) {
        textObj._text = next;
        textObj.updateText();
      }
      return textObj;
    },
    setColor(c: string) {
      textObj.style.color = c;
      textObj.updateText();
      return textObj;
    },
    setResolution(res: number) {
      textObj.style.resolution = res;
      if (frame.source) frame.source.resolution = res;
      textObj.updateText();
      return textObj;
    },
    destroy() {
      textObj.scene = undefined;
      if (frame.source?.glTexture) {
        renderer.deleteTexture(frame.source.glTexture);
        frame.source.glTexture = null;
      }
      frame.source = null;
    },
  };
  return {
    obj: textObj as unknown as Phaser.GameObjects.Text,
    created,
    listenerCount: () => listeners.size,
  };
}

describe('AshtideScene HUD WebGLTextTextureCache lifecycle & resize cleanup (Commit C2)', () => {
  it('clears all 5 HUD text caches before setResolution on viewport zoom change and before destroySceneDisplayObjects with 0 VRAM or listener leaks', () => {
    const scene = new AshtideScene() as unknown as {
      textResolution: number;
      scale: { width: number; height: number };
      cameras: {
        main: {
          setViewport: ReturnType<typeof vi.fn>;
          setZoom: ReturnType<typeof vi.fn>;
          centerOn: ReturnType<typeof vi.fn>;
        };
      };
      managedTexts: Phaser.GameObjects.Text[];
      heatStatusTextCache: WebGLTextTextureCache;
      redlineBadgeTextCache: WebGLTextTextureCache;
      heatTrendTextCache: WebGLTextTextureCache;
      turretTagTextCache: WebGLTextTextureCache;
      throttleTierTextCache: WebGLTextTextureCache;
      syncCameraViewport: () => void;
      destroySceneDisplayObjects: () => void;
    };

    const tHeat = makeSceneFakeWebGLText(2);
    const tBadge = makeSceneFakeWebGLText(2);
    const tTrend = makeSceneFakeWebGLText(2);
    const tTag = makeSceneFakeWebGLText(2);
    const tThrottle = makeSceneFakeWebGLText(2);

    scene.textResolution = 2;
    scene.managedTexts = [tHeat.obj, tBadge.obj, tTrend.obj, tTag.obj, tThrottle.obj];
    scene.cameras = {
      main: {
        setViewport: vi.fn(),
        setZoom: vi.fn(),
        centerOn: vi.fn(),
      },
    };

    // Populate 2 entries in each of the 5 HUD caches (10 WebGL textures total, 5 restorewebgl listeners)
    scene.heatStatusTextCache.apply(tHeat.obj, '骤雨 · 热量 75%', '#fbbf24');
    scene.heatStatusTextCache.apply(tHeat.obj, '骤雨 · 热量 76%', '#fbbf24');
    scene.redlineBadgeTextCache.apply(tBadge.obj, '红线 +45%', '#fbbf24');
    scene.redlineBadgeTextCache.apply(tBadge.obj, '危急 +45%', '#f87171');
    scene.heatTrendTextCache.apply(tTrend.obj, '▲', '#fbbf24');
    scene.heatTrendTextCache.apply(tTrend.obj, '▼', '#60a5fa');
    scene.turretTagTextCache.apply(tTag.obj, '标准 ▲', '#fbbf24');
    scene.turretTagTextCache.apply(tTag.obj, '标准 ▼', '#60a5fa');
    scene.throttleTierTextCache.apply(tThrottle.obj, 'T1', '#e2e8f0');
    scene.throttleTierTextCache.apply(tThrottle.obj, 'T2', '#e2e8f0');

    expect(scene.heatStatusTextCache.size).toBe(2);
    expect(scene.redlineBadgeTextCache.size).toBe(2);
    expect(scene.heatTrendTextCache.size).toBe(2);
    expect(scene.turretTagTextCache.size).toBe(2);
    expect(scene.throttleTierTextCache.size).toBe(2);

    // 1. Viewport resize shifting textResolution (HiDPI 1620x2880 -> zoom 3 -> res=4) must clear all 5 caches
    //    BEFORE calling setResolution(), deleting all inactive cached textures and detaching all listeners
    scene.scale = { width: 1620, height: 2880 };
    scene.syncCameraViewport();
    expect(scene.textResolution).toBe(4);
    expect(scene.heatStatusTextCache.size).toBe(0);
    expect(scene.redlineBadgeTextCache.size).toBe(0);
    expect(scene.heatTrendTextCache.size).toBe(0);
    expect(scene.turretTagTextCache.size).toBe(0);
    expect(scene.throttleTierTextCache.size).toBe(0);
    expect(tHeat.listenerCount()).toBe(0);
    expect(tBadge.listenerCount()).toBe(0);
    expect(tTrend.listenerCount()).toBe(0);
    expect(tTag.listenerCount()).toBe(0);
    expect(tThrottle.listenerCount()).toBe(0);
    // Inactive textures from pre-resize destroyed; active textures preserved & reused by setResolution
    expect(tHeat.created[0]!.destroyed).toBe(true);
    expect(tHeat.created[1]!.destroyed).toBe(false);

    // 2. Repopulate at new resolution then run destroySceneDisplayObjects() (SHUTDOWN/DESTROY/rollback)
    scene.heatStatusTextCache.apply(tHeat.obj, '骤雨 · 热量 80%', '#fbbf24');
    scene.heatStatusTextCache.apply(tHeat.obj, '骤雨 · 热量 81%', '#fbbf24');
    scene.heatTrendTextCache.apply(tTrend.obj, '▲', '#fbbf24');
    scene.heatTrendTextCache.apply(tTrend.obj, '◆', '#cbd5e1');
    scene.throttleTierTextCache.apply(tThrottle.obj, 'T3', '#e2e8f0');
    scene.throttleTierTextCache.apply(tThrottle.obj, 'T4', '#e2e8f0');
    expect(scene.heatStatusTextCache.size).toBe(2);
    expect(scene.heatTrendTextCache.size).toBe(2);
    expect(scene.throttleTierTextCache.size).toBe(2);

    scene.destroySceneDisplayObjects();
    expect(scene.heatStatusTextCache.size).toBe(0);
    expect(scene.heatTrendTextCache.size).toBe(0);
    expect(scene.throttleTierTextCache.size).toBe(0);
    expect(tHeat.listenerCount()).toBe(0);
    expect(tTrend.listenerCount()).toBe(0);
    expect(tThrottle.listenerCount()).toBe(0);
    expect(tHeat.created.every((t) => t.destroyed)).toBe(true);
    expect(tBadge.created.every((t) => t.destroyed)).toBe(true);
    expect(tTrend.created.every((t) => t.destroyed)).toBe(true);
    expect(tTag.created.every((t) => t.destroyed)).toBe(true);
    expect(tThrottle.created.every((t) => t.destroyed)).toBe(true);
  });

  it('[Audit b934d508 · P2 #1 & #3] clears HUD caches on rollbackManagedTexts(0) and preserves crisp frame dims on resize after a size-shrinking cache hit', () => {
    const scene = new AshtideScene() as unknown as {
      textResolution: number;
      scale: { width: number; height: number };
      cameras: {
        main: {
          setViewport: ReturnType<typeof vi.fn>;
          setZoom: ReturnType<typeof vi.fn>;
          centerOn: ReturnType<typeof vi.fn>;
        };
      };
      managedTexts: Phaser.GameObjects.Text[];
      heatStatusTextCache: WebGLTextTextureCache;
      redlineBadgeTextCache: WebGLTextTextureCache;
      heatTrendTextCache: WebGLTextTextureCache;
      turretTagTextCache: WebGLTextTextureCache;
      throttleTierTextCache: WebGLTextTextureCache;
      syncCameraViewport: () => void;
      rollbackManagedTexts: (startLen: number) => void;
    };

    const tHeat = makeSceneFakeWebGLText(2);
    const tTrend = makeSceneFakeWebGLText(2);
    const tThrottle = makeSceneFakeWebGLText(2);
    scene.textResolution = 2;
    scene.managedTexts = [tHeat.obj, tTrend.obj, tThrottle.obj];
    scene.cameras = {
      main: {
        setViewport: vi.fn(),
        setZoom: vi.fn(),
        centerOn: vi.fn(),
      },
    };

    // Populate 1-line '▲' (10x16 -> 20x32 at res=2) -> 2-line '▲▲\n▲▲' (20x32 -> 40x64 at res=2)
    // -> HIT '▲' (frame=20x32, stale canvas=40x64!), then resize res=2 -> res=4 where '▲' ALSO targets 40x64!
    // Without clear(false) re-syncing label.canvas before setResolution(4), Text.js:1309 sees canvas===40x64
    // and SKIPS frame.setSize(), leaving frame squashed at 20x32!
    scene.heatTrendTextCache.apply(tTrend.obj, '▲', '#fbbf24');
    scene.heatTrendTextCache.apply(tTrend.obj, '▲▲\n▲▲', '#60a5fa');
    expect(scene.heatTrendTextCache.apply(tTrend.obj, '▲', '#fbbf24')).toBe(true);
    const trendInternal = tTrend.obj as unknown as {
      canvas: { width: number; height: number };
      frame: { width: number; height: number };
    };
    expect(trendInternal.canvas.width).toBe(40);
    expect(trendInternal.canvas.height).toBe(64);
    expect(trendInternal.frame.width).toBe(20);
    expect(trendInternal.frame.height).toBe(32);

    scene.scale = { width: 1620, height: 2880 };
    scene.syncCameraViewport();
    expect(scene.textResolution).toBe(4);
    expect(scene.heatTrendTextCache.size).toBe(0);
    expect(tTrend.listenerCount()).toBe(0);
    // At res=4, 1-line '▲' MUST have exact 40x64 canvas AND 40x64 frame (NOT squashed 20x32!)
    expect(trendInternal.canvas.width).toBe(40);
    expect(trendInternal.canvas.height).toBe(64);
    expect(trendInternal.frame.width).toBe(40);
    expect(trendInternal.frame.height).toBe(64);

    // Repopulate caches then invoke rollbackManagedTexts(0) -> MUST clear caches & detach listeners with 0 leaked inactive textures!
    scene.heatStatusTextCache.apply(tHeat.obj, '热量 10%', '#fbbf24');
    scene.heatStatusTextCache.apply(tHeat.obj, '热量 20%', '#fbbf24');
    scene.heatTrendTextCache.apply(tTrend.obj, '▲', '#fbbf24');
    scene.heatTrendTextCache.apply(tTrend.obj, '◆', '#cbd5e1');
    scene.throttleTierTextCache.apply(tThrottle.obj, 'T1', '#e2e8f0');
    scene.throttleTierTextCache.apply(tThrottle.obj, 'T2', '#e2e8f0');
    expect(scene.heatStatusTextCache.size).toBe(2);
    expect(scene.heatTrendTextCache.size).toBe(2);
    expect(scene.throttleTierTextCache.size).toBe(2);

    scene.rollbackManagedTexts(0);
    expect(scene.managedTexts.length).toBe(0);
    expect(scene.heatStatusTextCache.size).toBe(0);
    expect(scene.heatTrendTextCache.size).toBe(0);
    expect(scene.throttleTierTextCache.size).toBe(0);
    expect(tHeat.listenerCount()).toBe(0);
    expect(tTrend.listenerCount()).toBe(0);
    expect(tThrottle.listenerCount()).toBe(0);
    expect(tHeat.created.every((t) => t.destroyed)).toBe(true);
    expect(tTrend.created.every((t) => t.destroyed)).toBe(true);
    expect(tThrottle.created.every((t) => t.destroyed)).toBe(true);
  });

  it('[Audit a9af5c96 · P2 #5] drawBottomBarThrottleControls routes throttleTierLabel through throttleTierTextCache with constant #e2e8f0 color', () => {
    const scene = new AshtideScene() as unknown as {
      throttleTierLabel: Phaser.GameObjects.Text;
      throttleTierTextCache: WebGLTextTextureCache;
      throttleSwitchFlashMs: number;
      touchThrottleDownPointerId: number | null;
      touchThrottleDownDir: string | null;
      armoryOpen: boolean;
      getEffectiveUiFlashIntensity: () => number;
      drawBottomBarThrottleControls: (
        g: Phaser.GameObjects.Graphics,
        state: {
          hasSimThrottle: boolean;
          tier: number;
          tierLabel: string;
          turretTierColor: number;
          switchFlashAlpha: number;
        },
      ) => void;
    };
    const tThrottle = makeSceneFakeWebGLText(2);
    const setVisibleSpy = vi.fn(() => tThrottle.obj);
    (tThrottle.obj as unknown as { setVisible: typeof setVisibleSpy }).setVisible = setVisibleSpy;
    // Deliberately seed a non-default style.color to prove drawBottomBarThrottleControls passes constant '#e2e8f0'
    (tThrottle.obj as unknown as { style: { color: string } }).style.color = '#ff0000';
    scene.throttleTierLabel = tThrottle.obj;
    (scene as unknown as { sim: { expansionMods?: unknown } }).sim = { expansionMods: undefined };
    scene.throttleSwitchFlashMs = 9999;
    scene.touchThrottleDownPointerId = null;
    scene.touchThrottleDownDir = null;
    scene.armoryOpen = false;
    scene.getEffectiveUiFlashIntensity = () => 0;

    const mockGfx = {
      fillStyle() { return mockGfx; },
      fillRect() { return mockGfx; },
      fillTriangle() { return mockGfx; },
      lineStyle() { return mockGfx; },
    } as unknown as Phaser.GameObjects.Graphics;

    scene.drawBottomBarThrottleControls(mockGfx, {
      hasSimThrottle: true,
      tier: 1,
      tierLabel: '标准',
      turretTierColor: 0xfbbf24,
      switchFlashAlpha: 0,
    });
    expect(scene.throttleTierTextCache.size).toBe(1);
    expect((tThrottle.obj as unknown as { style: { color: string } }).style.color).toBe('#e2e8f0');
    expect(setVisibleSpy).toHaveBeenCalledWith(true);
    scene.throttleTierTextCache.clear(true);
  });
});
