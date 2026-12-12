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

import Phaser from 'phaser';
import { AshtideScene } from '../src/game/AshtideScene.ts';
import { getFastWebGLGraphicsBatchStats } from '../src/render/fastGraphicsBatch.ts';

interface RecordedDrawBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  drawCount: number;
}

class MockBakedGraphics {
  public visible = true;
  public destroyed = false;
  public clearCalls = 0;
  public scaleX = 1;
  public scaleY = 1;
  public depth = 0;
  public scrollFactorX = 1;
  public scrollFactorY = 1;
  public commandBuffer: number[] = [];
  public readonly bounds: RecordedDrawBounds = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
    drawCount: 0,
  };
  private readonly onGenerateTexture: (
    key: string,
    width: number,
    height: number,
    g: MockBakedGraphics,
  ) => void;

  constructor(
    onGenerateTexture: (key: string, width: number, height: number, g: MockBakedGraphics) => void,
  ) {
    this.onGenerateTexture = onGenerateTexture;
  }

  private recordPt(x: number, y: number): void {
    this.bounds.drawCount += 1;
    if (x < this.bounds.minX) this.bounds.minX = x;
    if (x > this.bounds.maxX) this.bounds.maxX = x;
    if (y < this.bounds.minY) this.bounds.minY = y;
    if (y > this.bounds.maxY) this.bounds.maxY = y;
  }

  clear(): this {
    this.clearCalls += 1;
    this.commandBuffer.length = 0;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(x: number, y?: number): this {
    this.scrollFactorX = x;
    this.scrollFactorY = y ?? x;
    return this;
  }
  setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  setScale(x: number, y?: number): this {
    this.scaleX = x;
    this.scaleY = y ?? x;
    return this;
  }
  fillStyle(): this {
    this.commandBuffer.push(1);
    return this;
  }
  lineStyle(): this {
    this.commandBuffer.push(2);
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.commandBuffer.push(3);
    this.recordPt(x, y);
    this.recordPt(x + w, y + h);
    return this;
  }
  beginPath(): this {
    this.commandBuffer.push(4);
    return this;
  }
  moveTo(x: number, y: number): this {
    this.recordPt(x, y);
    return this;
  }
  lineTo(x: number, y: number): this {
    this.recordPt(x, y);
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.commandBuffer.push(5);
    return this;
  }
  strokePath(): this {
    this.commandBuffer.push(6);
    return this;
  }
  generateTexture(key: string, width: number, height: number): this {
    this.onGenerateTexture(key, width, height, this);
    return this;
  }
  destroy(): void {
    this.destroyed = true;
  }
}

class MockBakedImage {
  public x: number;
  public y: number;
  public textureKey: string;
  public originX = 0.5;
  public originY = 0.5;
  public depth = 0;
  public scrollFactorX = 1;
  public scrollFactorY = 1;
  public displayWidth = 0;
  public displayHeight = 0;
  public visible = true;
  public destroyed = false;
  public readonly setTextureCalls: string[] = [];

  constructor(x: number, y: number, key: string) {
    this.x = x;
    this.y = y;
    this.textureKey = key;
  }

  setOrigin(x: number, y?: number): this {
    this.originX = x;
    this.originY = y ?? x;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(x: number, y?: number): this {
    this.scrollFactorX = x;
    this.scrollFactorY = y ?? x;
    return this;
  }
  setDisplaySize(w: number, h: number): this {
    this.displayWidth = w;
    this.displayHeight = h;
    return this;
  }
  setTexture(key: string): this {
    this.textureKey = key;
    this.setTextureCalls.push(key);
    return this;
  }
  setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  destroy(): void {
    this.destroyed = true;
  }
}

interface SceneA11yAccess {
  game: { renderer: { type: number } };
  textures: {
    exists: (key: string) => boolean;
    remove: (key: string) => void;
  };
  events: {
    once: (ev: string, fn: () => void) => void;
    off: (ev: string, fn: () => void) => void;
    emit: (ev: string) => void;
  };
  input: {
    on: ReturnType<typeof vi.fn>;
    off: ReturnType<typeof vi.fn>;
    keyboard: null;
  };
  add: {
    graphics: () => MockBakedGraphics;
    image: (x: number, y: number, key: string) => MockBakedImage;
  };
  a11yPillsGfx: MockBakedGraphics;
  a11yPillsImage?: MockBakedImage | null;
  audioMuted: boolean;
  accessibility: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  bindInput: () => void;
  syncAccessibilityIconPills: () => void;
}

function createHarness(options: {
  rendererType: number;
  preExistingKeys?: string[];
  failBakeMode?: 'throw' | 'no-register';
}) {
  const registeredTextures = new Set<string>(options.preExistingKeys ?? []);
  const generatedLog: Array<{
    key: string;
    width: number;
    height: number;
    bounds: RecordedDrawBounds;
    scaleX: number;
  }> = [];
  const removedKeys: string[] = [];
  const createdTempGfx: MockBakedGraphics[] = [];
  const createdImages: MockBakedImage[] = [];
  let dynamicFailMode: 'throw' | 'no-register' | undefined = options.failBakeMode;
  const listeners: Record<string, Array<() => void>> = {};

  const scene = new AshtideScene() as unknown as SceneA11yAccess;
  scene.game = { renderer: { type: options.rendererType } };
  scene.textures = {
    exists: vi.fn((key: string) => registeredTextures.has(key)),
    remove: vi.fn((key: string) => {
      registeredTextures.delete(key);
      removedKeys.push(key);
    }),
  };
  scene.events = {
    once: (ev: string, fn: () => void) => {
      (listeners[ev] ??= []).push(fn);
    },
    off: (ev: string, fn: () => void) => {
      const list = listeners[ev];
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    emit: (ev: string) => {
      const list = [...(listeners[ev] ?? [])];
      for (const fn of list) {
        scene.events.off(ev, fn);
        fn();
      }
    },
  };
  scene.input = {
    on: vi.fn(),
    off: vi.fn(),
    keyboard: null,
  };

  const onGen = (key: string, width: number, height: number, g: MockBakedGraphics) => {
    if (dynamicFailMode === 'throw') {
      throw new Error('simulated WebGL generateTexture failure');
    }
    generatedLog.push({
      key,
      width,
      height,
      bounds: { ...g.bounds },
      scaleX: g.scaleX,
    });
    if (dynamicFailMode !== 'no-register') {
      registeredTextures.add(key);
    }
  };

  scene.add = {
    graphics: vi.fn(() => {
      const g = new MockBakedGraphics(onGen);
      createdTempGfx.push(g);
      return g;
    }),
    image: vi.fn((x: number, y: number, key: string) => {
      const img = new MockBakedImage(x, y, key);
      createdImages.push(img);
      return img;
    }),
  };
  scene.a11yPillsGfx = new MockBakedGraphics(onGen);
  scene.audioMuted = false;
  scene.accessibility = {
    shakeEnabled: true,
    shakeIntensity: 1,
    flashEnabled: true,
    flashIntensity: 1,
  };

  return {
    scene,
    registeredTextures,
    generatedLog,
    removedKeys,
    createdTempGfx,
    createdImages,
    setFailBakeMode: (m: 'throw' | 'no-register' | undefined) => {
      dynamicFailMode = m;
    },
  };
}

describe('AshtideScene baked static WebGL a11y pills texture (Commit C1)', () => {
  it('bakes 2x static texture on WebGL with local translated coords, hides a11yPillsGfx, and skips steady frames', () => {
    const h = createHarness({ rendererType: Phaser.WEBGL });

    h.scene.syncAccessibilityIconPills();

    expect(h.generatedLog).toHaveLength(1);
    const baked = h.generatedLog[0]!;
    expect(baked.key).toMatch(/^ashtide-a11y-pills-v1-\d+$/);
    expect(baked.scaleX).toBe(2);
    expect(baked.width).toBe(296);
    expect(baked.height).toBe(80);
    // Translated local coordinates strictly inside [0..148, 0..40] with margin
    expect(baked.bounds.drawCount).toBeGreaterThan(20);
    expect(baked.bounds.minX).toBeGreaterThanOrEqual(2);
    expect(baked.bounds.maxX).toBeLessThanOrEqual(146);
    expect(baked.bounds.minY).toBeGreaterThanOrEqual(2);
    expect(baked.bounds.maxY).toBeLessThanOrEqual(38);
    // Temporary bake Graphics destroyed cleanly in finally
    expect(h.createdTempGfx).toHaveLength(1);
    expect(h.createdTempGfx[0]!.destroyed).toBe(true);

    // 1-quad baked Image mounted at exact world coordinates with depth 41 & scrollFactor 0
    expect(h.createdImages).toHaveLength(1);
    const img = h.createdImages[0]!;
    expect(img.x).toBe(386);
    expect(img.y).toBe(913);
    expect(img.originX).toBe(0);
    expect(img.originY).toBe(0);
    expect(img.depth).toBe(41);
    expect(img.scrollFactorX).toBe(0);
    expect(img.displayWidth).toBe(148);
    expect(img.displayHeight).toBe(40);
    expect(img.visible).toBe(true);

    // Raw Graphics hidden & cleared so GraphicsWebGLRenderer / batchLine / earcut never run per-frame
    expect(h.scene.a11yPillsGfx.visible).toBe(false);
    expect(h.scene.a11yPillsGfx.commandBuffer.length).toBe(0);
    expect(getFastWebGLGraphicsBatchStats(h.scene.a11yPillsGfx)).toBeNull();

    // Steady-frame sync is a 0-op
    h.scene.syncAccessibilityIconPills();
    expect(h.generatedLog).toHaveLength(1);
    expect(h.createdImages).toHaveLength(1);
  });

  it('swaps baked texture on toggle, evicts superseded owned texture, preserves non-owned textures, and obeys SHUTDOWN vs DESTROY lifecycle', () => {
    // 7-bit key: (bgmMutedOnly<<6)|(touch<<5)|(audioMuted<<4)|(shakeTier<<2)|flashTier
    // For bgmMutedOnly=0, touch=0, audioMuted=0, shakeTier=2, flashTier=2 -> key = 10
    const h = createHarness({
      rendererType: Phaser.WEBGL,
      preExistingKeys: ['ashtide-a11y-pills-v1-10'],
    });
    h.scene.bindInput();

    h.scene.syncAccessibilityIconPills();
    // Pre-existing key 10 must be reused without baking
    expect(h.generatedLog).toHaveLength(0);
    expect(h.createdImages).toHaveLength(1);
    expect(h.createdImages[0]!.textureKey).toBe('ashtide-a11y-pills-v1-10');

    // Toggle audio muted -> key becomes 26 (scene-owned!)
    h.scene.audioMuted = true;
    h.scene.syncAccessibilityIconPills();
    expect(h.generatedLog).toHaveLength(1);
    expect(h.generatedLog[0]!.key).toBe('ashtide-a11y-pills-v1-26');
    expect(h.createdImages).toHaveLength(1); // reuses same Image instance via setTexture
    expect(h.createdImages[0]!.textureKey).toBe('ashtide-a11y-pills-v1-26');
    // Pre-existing non-owned key 10 was NOT removed
    expect(h.removedKeys).toEqual([]);
    expect(h.registeredTextures.has('ashtide-a11y-pills-v1-10')).toBe(true);

    // Toggle flash off -> key becomes 24; previous owned key 26 MUST be evicted!
    h.scene.accessibility.flashEnabled = false;
    h.scene.syncAccessibilityIconPills();
    expect(h.generatedLog).toHaveLength(2);
    expect(h.createdImages[0]!.textureKey).toBe('ashtide-a11y-pills-v1-24');
    expect(h.removedKeys).toEqual(['ashtide-a11y-pills-v1-26']);
    expect(h.registeredTextures.has('ashtide-a11y-pills-v1-26')).toBe(false);
    expect(h.registeredTextures.has('ashtide-a11y-pills-v1-24')).toBe(true);

    // [Audit a9af5c96 · P2 #5] M5.15 bgmMutedOnly (bit 6): unmute master audio & mute BGM only -> key = (1<<6)|(2<<2) = 72!
    // Must bake new texture within local bounds, swap cleanly, and evict superseded owned key 24!
    h.scene.audioMuted = false;
    (h.scene as unknown as { musicEnabled: boolean }).musicEnabled = false;
    h.scene.syncAccessibilityIconPills();
    expect(h.generatedLog).toHaveLength(3);
    expect(h.generatedLog[2]!.key).toBe('ashtide-a11y-pills-v1-72');
    expect(h.createdImages[0]!.textureKey).toBe('ashtide-a11y-pills-v1-72');
    expect(h.removedKeys).toEqual(['ashtide-a11y-pills-v1-26', 'ashtide-a11y-pills-v1-24']);
    expect(h.registeredTextures.has('ashtide-a11y-pills-v1-24')).toBe(false);
    expect(h.registeredTextures.has('ashtide-a11y-pills-v1-72')).toBe(true);
    // M5.15 amber indicator dot must stay strictly inside baked local texture bounds [0..148, 0..40]
    expect(h.generatedLog[2]!.bounds.minX).toBeGreaterThanOrEqual(0);
    expect(h.generatedLog[2]!.bounds.minY).toBeGreaterThanOrEqual(0);
    expect(h.generatedLog[2]!.bounds.maxX).toBeLessThanOrEqual(148);
    expect(h.generatedLog[2]!.bounds.maxY).toBeLessThanOrEqual(40);

    // Real SHUTDOWN destroys Image display object while preserving owned key 72 for quick restart
    h.scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);
    expect(h.createdImages[0]!.destroyed).toBe(true);
    expect(h.registeredTextures.has('ashtide-a11y-pills-v1-72')).toBe(true);

    // Re-bind & direct DESTROY removes scene-owned key 72 while leaving non-owned key 10 untouched
    h.scene.bindInput();
    h.scene.syncAccessibilityIconPills();
    expect(h.createdImages).toHaveLength(2);
    expect(h.generatedLog).toHaveLength(3); // reused cached key 72 across restart!
    h.scene.events.emit(Phaser.Scenes.Events.DESTROY);
    expect(h.createdImages[1]!.destroyed).toBe(true);
    expect(h.removedKeys).toEqual([
      'ashtide-a11y-pills-v1-26',
      'ashtide-a11y-pills-v1-24',
      'ashtide-a11y-pills-v1-72',
    ]);
    expect(h.registeredTextures.has('ashtide-a11y-pills-v1-72')).toBe(false);
    expect(h.registeredTextures.has('ashtide-a11y-pills-v1-10')).toBe(true);
  });

  it('stays on direct a11yPillsGfx on Canvas2D, falls back cleanly on initial or mid-run WebGL bake failure, and destroys stale baked image', () => {
    const canvasH = createHarness({ rendererType: Phaser.CANVAS });
    canvasH.scene.syncAccessibilityIconPills();
    expect(canvasH.generatedLog).toHaveLength(0);
    expect(canvasH.createdImages).toHaveLength(0);
    expect(canvasH.scene.a11yPillsGfx.visible).toBe(true);
    expect(canvasH.scene.a11yPillsGfx.bounds.minX).toBeGreaterThanOrEqual(389);

    const throwH = createHarness({ rendererType: Phaser.WEBGL, failBakeMode: 'throw' });
    expect(() => throwH.scene.syncAccessibilityIconPills()).not.toThrow();
    expect(throwH.createdTempGfx[0]!.destroyed).toBe(true);
    expect(throwH.createdImages).toHaveLength(0);
    expect(throwH.scene.a11yPillsGfx.visible).toBe(true);
    expect(throwH.scene.a11yPillsGfx.bounds.drawCount).toBeGreaterThan(20);

    // Mid-run toggle where initial bake succeeded (key 10) then second bake throws (key 26):
    // must destroy stale baked image (key 10), release stale owned texture, and restore visible a11yPillsGfx!
    const midFailH = createHarness({ rendererType: Phaser.WEBGL });
    midFailH.scene.syncAccessibilityIconPills();
    expect(midFailH.createdImages).toHaveLength(1);
    expect(midFailH.scene.a11yPillsGfx.visible).toBe(false);

    midFailH.setFailBakeMode('throw');
    midFailH.scene.audioMuted = true;
    expect(() => midFailH.scene.syncAccessibilityIconPills()).not.toThrow();
    expect(midFailH.createdImages[0]!.destroyed).toBe(true);
    expect(midFailH.removedKeys).toEqual(['ashtide-a11y-pills-v1-10']);
    expect(midFailH.scene.a11yPillsGfx.visible).toBe(true);
    expect(midFailH.scene.a11yPillsGfx.bounds.minX).toBeGreaterThanOrEqual(389);

    // Mid-run no-register failure & mid-run setTexture() throw after baking new texKey:
    const noRegH = createHarness({ rendererType: Phaser.WEBGL, failBakeMode: 'no-register' });
    expect(() => noRegH.scene.syncAccessibilityIconPills()).not.toThrow();
    expect(noRegH.createdImages).toHaveLength(0);
    expect(noRegH.scene.a11yPillsGfx.visible).toBe(true);

    const setTexThrowH = createHarness({ rendererType: Phaser.WEBGL });
    setTexThrowH.scene.syncAccessibilityIconPills();
    expect(setTexThrowH.createdImages).toHaveLength(1);
    setTexThrowH.createdImages[0]!.setTexture = () => {
      throw new Error('simulated setTexture failure');
    };
    setTexThrowH.scene.audioMuted = true;
    expect(() => setTexThrowH.scene.syncAccessibilityIconPills()).not.toThrow();
    expect(setTexThrowH.createdImages[0]!.destroyed).toBe(true);
    expect(setTexThrowH.registeredTextures.has('ashtide-a11y-pills-v1-10')).toBe(false);
    expect(setTexThrowH.registeredTextures.has('ashtide-a11y-pills-v1-26')).toBe(false);
    expect(setTexThrowH.scene.a11yPillsGfx.visible).toBe(true);

    // [Audit Finding #4] Throwing during initial Image setup (e.g. setDisplaySize/setDepth after add.image)
    // MUST still destroy the newly added Image before removing the owned texture (zero orphaned DisplayObject!)
    const initImgSetupThrowH = createHarness({ rendererType: Phaser.WEBGL });
    const origAddImage = initImgSetupThrowH.scene.add.image;
    initImgSetupThrowH.scene.add.image = vi.fn((x: number, y: number, key: string) => {
      const img = origAddImage(x, y, key);
      img.setDisplaySize = () => {
        throw new Error('simulated initial setDisplaySize failure');
      };
      return img;
    });
    expect(() => initImgSetupThrowH.scene.syncAccessibilityIconPills()).not.toThrow();
    expect(initImgSetupThrowH.createdImages).toHaveLength(1);
    expect(initImgSetupThrowH.createdImages[0]!.destroyed).toBe(true);
    expect(initImgSetupThrowH.registeredTextures.has('ashtide-a11y-pills-v1-10')).toBe(false);
    expect(initImgSetupThrowH.scene.a11yPillsGfx.visible).toBe(true);
  });

  it('releases owned a11yPillsImage and texture when create() throws after baking', () => {
    const h = createHarness({ rendererType: Phaser.WEBGL });
    const raw = h.scene as unknown as {
      create: () => void;
      cameras: { main: { setBackgroundColor: ReturnType<typeof vi.fn> } };
      initTouchTrackerForEnvironment: ReturnType<typeof vi.fn>;
      readStressQueryConfig: ReturnType<typeof vi.fn>;
      syncCameraViewport: ReturnType<typeof vi.fn>;
      bindViewportResize: ReturnType<typeof vi.fn>;
      createStaticHighway: ReturnType<typeof vi.fn>;
      createHud: ReturnType<typeof vi.fn>;
      createParticlePool: ReturnType<typeof vi.fn>;
      createImpactRingPool: ReturnType<typeof vi.fn>;
      createBlastBandPool: ReturnType<typeof vi.fn>;
      createChainSweepPool: ReturnType<typeof vi.fn>;
      createExpansionFxPools: ReturnType<typeof vi.fn>;
      bindShowcaseKeyboardInput: ReturnType<typeof vi.fn>;
      bindInput: ReturnType<typeof vi.fn>;
      startNewRun: ReturnType<typeof vi.fn>;
      mountReadonlyTelemetry: ReturnType<typeof vi.fn>;
    };
    raw.cameras = { main: { setBackgroundColor: vi.fn() } };
    raw.initTouchTrackerForEnvironment = vi.fn();
    raw.readStressQueryConfig = vi.fn();
    raw.syncCameraViewport = vi.fn();
    raw.bindViewportResize = vi.fn();
    raw.createStaticHighway = vi.fn();
    raw.createHud = vi.fn(() => {
      h.scene.syncAccessibilityIconPills();
    });
    raw.createParticlePool = vi.fn();
    raw.createImpactRingPool = vi.fn();
    raw.createBlastBandPool = vi.fn();
    raw.createChainSweepPool = vi.fn();
    raw.createExpansionFxPools = vi.fn();
    raw.bindShowcaseKeyboardInput = vi.fn();
    raw.bindInput = vi.fn(() => {
      throw new Error('simulated post-bake create failure');
    });
    raw.startNewRun = vi.fn();
    raw.mountReadonlyTelemetry = vi.fn();

    expect(() => raw.create()).toThrow('simulated post-bake create failure');
    expect(h.createdImages).toHaveLength(1);
    expect(h.createdImages[0]!.destroyed).toBe(true);
    expect(h.removedKeys).toEqual(['ashtide-a11y-pills-v1-10']);
    expect(h.registeredTextures.has('ashtide-a11y-pills-v1-10')).toBe(false);

    // [Audit b934d508 · P2 #1] Re-entrant create() without prior destroySceneDisplayObjects()
    // must destroy any pre-existing stale a11yPillsImage before nulling it!
    const staleImg = { destroy: vi.fn() };
    (raw as unknown as { a11yPillsImage: unknown }).a11yPillsImage = staleImg;
    expect(() => raw.create()).toThrow('simulated post-bake create failure');
    expect(staleImg.destroy).toHaveBeenCalledTimes(1);
  });
});
