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
            ESC: 27,
            P: 80,
            F: 70,
            G: 71,
            H: 72,
            K: 75,
            T: 84,
            ENTER: 13,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import Phaser from 'phaser';
import { AshtideScene } from '../src/game/AshtideScene';
import { getFastWebGLGraphicsBatchStats } from '../src/render/fastGraphicsBatch';

const CMD_FILL_RECT = 3;
const CMD_FILL_STYLE = 7;
const CMD_FILL_TRIANGLE = 10;
const CMD_LINE_STYLE = 6;

interface MockBatch {
  start: number;
  count: number;
}

interface MockPipelineShaderAttribute {
  readonly name: string;
  readonly size: number;
  readonly type: number;
  readonly normalized: boolean;
  readonly offset: number;
}

const PHASER_MULTI_PIPELINE_ATTRIBUTES: ReadonlyArray<MockPipelineShaderAttribute> = [
  { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
  { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
  { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
  { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
  { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
];

interface MockPipeline {
  readonly vertexCapacity: number;
  readonly vertexViewF32: Float32Array;
  readonly vertexViewU32: Uint32Array;
  readonly currentShader: {
    vertexComponentCount: number;
    vertexSize: number;
    attributes: ReadonlyArray<MockPipelineShaderAttribute>;
  };
  readonly topology: number;
  vertexCount: number;
  currentBatch: MockBatch | null;
  currentUnit: number;
  onBatch: () => void;
  shouldFlush(amount?: number): boolean;
  flush(): MockPipeline;
  setTexture2D(): number;
}

function createMockPipeline(
  vertexCapacity = 256,
  shaderOverrides?: {
    readonly vertexSize?: number;
    readonly attributes?: ReadonlyArray<MockPipelineShaderAttribute>;
  },
): MockPipeline {
  const buf = new ArrayBuffer(vertexCapacity * 7 * 4);
  const pipeline: MockPipeline = {
    vertexCapacity,
    vertexViewF32: new Float32Array(buf),
    vertexViewU32: new Uint32Array(buf),
    currentShader: {
      vertexComponentCount: 7,
      vertexSize: shaderOverrides?.vertexSize ?? 28,
      attributes: shaderOverrides?.attributes ?? PHASER_MULTI_PIPELINE_ATTRIBUTES,
    },
    topology: 4,
    vertexCount: 0,
    currentBatch: null,
    currentUnit: 0,
    onBatch() {},
    shouldFlush(amount = 0): boolean {
      return this.vertexCount + amount > this.vertexCapacity;
    },
    flush(): MockPipeline {
      this.vertexCount = 0;
      this.currentBatch = null;
      this.currentUnit = 0;
      return this;
    },
    setTexture2D(): number {
      this.currentBatch = { start: this.vertexCount, count: 0 };
      this.currentUnit = 0;
      return 0;
    },
  };
  return pipeline;
}

interface PatchableSceneGraphics {
  commandBuffer: Array<number | boolean>;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  scrollFactorX: number;
  scrollFactorY: number;
  alpha: number;
  depth: number;
  pipeline: MockPipeline;
  hasPostPipeline: boolean;
  defaultFillColor: number;
  defaultFillAlpha: number;
  defaultStrokeWidth: number;
  defaultStrokeColor: number;
  defaultStrokeAlpha: number;
  _lineWidth: number;
  setDepth: (depth: number) => PatchableSceneGraphics;
  setScrollFactor: (x: number, y?: number) => PatchableSceneGraphics;
  clear: () => PatchableSceneGraphics;
  fillStyle: (color: number, alpha?: number) => PatchableSceneGraphics;
  lineStyle: (lineWidth: number, color: number, alpha?: number) => PatchableSceneGraphics;
  fillTriangle: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => PatchableSceneGraphics;
  fillRect: (x: number, y: number, w: number, h: number) => PatchableSceneGraphics;
  beginPath: () => PatchableSceneGraphics;
  moveTo: (x: number, y: number) => PatchableSceneGraphics;
  lineTo: (x: number, y: number) => PatchableSceneGraphics;
  strokePath: () => PatchableSceneGraphics;
  renderWebGL: (renderer: unknown, src: unknown, camera: unknown, parentMatrix?: unknown) => void;
  renderCanvas: (renderer: unknown, src: unknown, camera: unknown) => void;
  preDestroy: () => void;
  destroy: () => void;
}

type RenderWebGLCallback = (
  renderer: unknown,
  src: unknown,
  camera: unknown,
  parentMatrix?: unknown,
) => void;

function createFakeGraphics(
  pipeline: MockPipeline,
  onOrigWebGL?: RenderWebGLCallback,
): PatchableSceneGraphics {
  return {
    commandBuffer: [CMD_LINE_STYLE, 1, 0, 0, CMD_FILL_STYLE, 0, 0],
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    scrollFactorX: 1,
    scrollFactorY: 1,
    alpha: 1,
    depth: 0,
    pipeline,
    hasPostPipeline: false,
    defaultFillColor: -1,
    defaultFillAlpha: 1,
    defaultStrokeWidth: 1,
    defaultStrokeColor: -1,
    defaultStrokeAlpha: 1,
    _lineWidth: 1,
    setDepth(depth: number) {
      this.depth = depth;
      return this;
    },
    setScrollFactor(x: number, y?: number) {
      this.scrollFactorX = x;
      this.scrollFactorY = y ?? x;
      return this;
    },
    clear() {
      this.commandBuffer.length = 0;
      return this;
    },
    fillStyle(color: number, alpha = 1) {
      this.commandBuffer.push(CMD_FILL_STYLE, color, alpha);
      return this;
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      this.commandBuffer.push(CMD_LINE_STYLE, lineWidth, color, alpha);
      this._lineWidth = lineWidth;
      return this;
    },
    fillTriangle(x0, y0, x1, y1, x2, y2) {
      this.commandBuffer.push(CMD_FILL_TRIANGLE, x0, y0, x1, y1, x2, y2);
      return this;
    },
    fillRect(x, y, w, h) {
      this.commandBuffer.push(CMD_FILL_RECT, x, y, w, h);
      return this;
    },
    beginPath() {
      this.commandBuffer.push(1);
      return this;
    },
    moveTo(x, y) {
      this.commandBuffer.push(5, x, y);
      return this;
    },
    lineTo(x, y) {
      this.commandBuffer.push(4, x, y);
      return this;
    },
    strokePath() {
      this.commandBuffer.push(9);
      return this;
    },
    renderWebGL(renderer, src, camera, parentMatrix) {
      onOrigWebGL?.(renderer, src, camera, parentMatrix);
    },
    renderCanvas() {},
    preDestroy() {
      this.commandBuffer = [];
    },
    destroy() {
      this.preDestroy();
    },
  };
}

function createMinimalTextStub(): Record<string, unknown> {
  const stub: Record<string, unknown> = {
    style: { metrics: { ascent: 10, descent: 3, fontSize: 13 } },
  };
  const chain = () => stub;
  stub.setOrigin = chain;
  stub.setDepth = chain;
  stub.setScrollFactor = chain;
  stub.setVisible = chain;
  stub.setActive = chain;
  stub.setAlpha = chain;
  stub.setScale = chain;
  stub.setPosition = chain;
  stub.setText = chain;
  stub.setStyle = chain;
  stub.destroy = vi.fn();
  return stub;
}

interface SceneFastGraphicsAccess {
  game: { renderer?: { type: number } } | undefined;
  cameras: { main: { setBackgroundColor: ReturnType<typeof vi.fn> } };
  textures: { exists: ReturnType<typeof vi.fn> };
  add: {
    graphics: ReturnType<typeof vi.fn>;
    text: ReturnType<typeof vi.fn>;
    image: ReturnType<typeof vi.fn>;
  };
  worldGfx: PatchableSceneGraphics;
  fxGfx: PatchableSceneGraphics;
  hudGfx: PatchableSceneGraphics;
  a11yPillsGfx: PatchableSceneGraphics;
  overlayGfx: PatchableSceneGraphics;
  create: () => void;
  installFastGraphicsOnWebGL: () => number;
  destroySceneDisplayObjects: () => void;
  initTouchTrackerForEnvironment: () => void;
  readStressQueryConfig: () => void;
  syncCameraViewport: () => void;
  bindViewportResize: () => void;
  createStaticHighway: () => void;
  createHud: () => void;
  createParticlePool: () => void;
  createImpactRingPool: () => void;
  createBlastBandPool: () => void;
  createChainSweepPool: () => void;
  createExpansionFxPools: () => void;
  bindInput: () => void;
  startNewRun: () => void;
  mountReadonlyTelemetry: () => void;
}

function createSceneHarnessForRealCreate(
  pipeline: MockPipeline,
  rendererType: number | undefined,
  onOrigWebGL?: RenderWebGLCallback,
): { scene: SceneFastGraphicsAccess; createdGraphics: PatchableSceneGraphics[] } {
  const createdGraphics: PatchableSceneGraphics[] = [];
  const scene = new AshtideScene() as unknown as SceneFastGraphicsAccess;
  scene.game = rendererType === undefined ? undefined : { renderer: { type: rendererType } };
  scene.cameras = { main: { setBackgroundColor: vi.fn() } };
  scene.textures = { exists: vi.fn(() => false) };
  scene.add = {
    graphics: vi.fn(() => {
      const g = createFakeGraphics(pipeline, onOrigWebGL);
      createdGraphics.push(g);
      return g;
    }),
    text: vi.fn(() => createMinimalTextStub()),
    image: vi.fn(() => createMinimalTextStub()),
  };
  // Stub only unrelated setup steps; preserve real create() Graphics creation,
  // installFastGraphicsOnWebGL(), and destroySceneDisplayObjects().
  scene.initTouchTrackerForEnvironment = vi.fn();
  scene.readStressQueryConfig = vi.fn();
  scene.syncCameraViewport = vi.fn();
  scene.bindViewportResize = vi.fn();
  scene.createStaticHighway = vi.fn();
  scene.createHud = vi.fn();
  scene.createParticlePool = vi.fn();
  scene.createImpactRingPool = vi.fn();
  scene.createBlastBandPool = vi.fn();
  scene.createChainSweepPool = vi.fn();
  scene.createExpansionFxPools = vi.fn();
  scene.bindInput = vi.fn();
  scene.startNewRun = vi.fn();
  scene.mountReadonlyTelemetry = vi.fn();
  return { scene, createdGraphics };
}

describe('AshtideScene FastGraphicsBatch wiring', () => {
  it('wires FastWebGLGraphicsBatch through real create() on the 4 dynamic WebGL layers, skips a11yPillsGfx, batches to pipeline vertices, and releases buffers via destroySceneDisplayObjects() + create() re-entry', () => {
    const pipeline = createMockPipeline(256);
    const origWebGL = vi.fn<RenderWebGLCallback>();
    const { scene } = createSceneHarnessForRealCreate(pipeline, Phaser.WEBGL, origWebGL);

    // Run REAL AshtideScene.prototype.create() — removing L4391 installFastGraphicsOnWebGL() MUST fail this test
    scene.create();

    const firstDynamicLayers = [
      scene.worldGfx,
      scene.fxGfx,
      scene.hudGfx,
      scene.overlayGfx,
    ];
    for (const layer of firstDynamicLayers) {
      expect(getFastWebGLGraphicsBatchStats(layer)).not.toBeNull();
    }
    // Static 3-pill a11yPillsGfx stays unpatched to avoid mixed-segment overhead
    expect(getFastWebGLGraphicsBatchStats(scene.a11yPillsGfx)).toBeNull();

    // Idempotent second call does not double-wrap
    const worldRenderRef = scene.worldGfx.renderWebGL;
    expect(scene.installFastGraphicsOnWebGL()).toBe(4);
    expect(scene.worldGfx.renderWebGL).toBe(worldRenderRef);

    // Hot-path draw on worldGfx batches directly into pipeline vertex buffer with zero commandBuffer growth
    scene.worldGfx.clear();
    scene.worldGfx.fillStyle(0x38bdf8, 0.9);
    scene.worldGfx.fillTriangle(10, 20, 30, 40, 50, 20);
    scene.worldGfx.fillRect(100, 120, 24, 12);
    expect(scene.worldGfx.commandBuffer.length).toBe(0);

    const stats = getFastWebGLGraphicsBatchStats(scene.worldGfx);
    expect(stats).not.toBeNull();
    expect(stats!.triCount).toBe(3);
    expect(stats!.hasFastSeg).toBe(true);
    expect(stats!.hasLegacySeg).toBe(false);

    const renderer = {
      pipelines: {
        set: vi.fn(() => pipeline),
        preBatch: vi.fn(),
        postBatch: vi.fn(),
      },
    };
    const camera = {
      alpha: 1,
      scrollX: 0,
      scrollY: 0,
      matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      addToRenderList: vi.fn(),
    };

    scene.worldGfx.renderWebGL(renderer, scene.worldGfx, camera);
    expect(origWebGL).not.toHaveBeenCalled();
    expect(pipeline.currentShader.vertexSize).toBe(28);
    expect(pipeline.currentShader.attributes).toHaveLength(5);
    expect(pipeline.vertexCount).toBe(9);
    expect(camera.addToRenderList).toHaveBeenCalledTimes(1);

    // Mismatched MultiPipeline attribute layout on a wired scene layer must fail closed via hasCompatibleMultiPipelineAttributes
    const mismatchedPipeline = createMockPipeline(256, {
      attributes: [
        { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
        { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
        { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
        { name: 'inCustom', size: 1, type: 5126, normalized: false, offset: 20 },
        { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
      ],
    });
    const mismatchedRenderer = {
      pipelines: {
        set: vi.fn(() => mismatchedPipeline),
        preBatch: vi.fn(),
        postBatch: vi.fn(),
      },
    };
    scene.fxGfx.pipeline = mismatchedPipeline;
    scene.fxGfx.clear();
    scene.fxGfx.fillStyle(0xf97316, 1);
    scene.fxGfx.fillRect(10, 10, 20, 20);
    scene.fxGfx.renderWebGL(mismatchedRenderer, scene.fxGfx, camera);
    expect(origWebGL).toHaveBeenCalledTimes(1);
    expect(mismatchedPipeline.vertexCount).toBe(0);
    expect(mismatchedRenderer.pipelines.set).not.toHaveBeenCalled();

    // Real scene cleanup path destroySceneDisplayObjects() destroys all 4 layers and zeros TypedArray capacities
    scene.destroySceneDisplayObjects();
    for (const layer of firstDynamicLayers) {
      const postDestroyStats = getFastWebGLGraphicsBatchStats(layer);
      expect(postDestroyStats).not.toBeNull();
      expect(postDestroyStats!.triCapacity).toBe(0);
    }

    // Re-entering create() constructs fresh Graphics layers and wires FastWebGLGraphicsBatch cleanly
    scene.create();
    expect(scene.worldGfx).not.toBe(firstDynamicLayers[0]);
    expect(getFastWebGLGraphicsBatchStats(scene.worldGfx)).not.toBeNull();
    expect(getFastWebGLGraphicsBatchStats(scene.worldGfx)!.triCapacity).toBeGreaterThan(0);
    expect(getFastWebGLGraphicsBatchStats(scene.a11yPillsGfx)).toBeNull();
    scene.destroySceneDisplayObjects();
  });

  it('skips installation cleanly on Phaser.CANVAS, Phaser.HEADLESS, missing game/renderer, and partial Phaser mocks where Phaser.WEBGL is undefined', () => {
    const pipeline = createMockPipeline(64);
    for (const rendererType of [Phaser.CANVAS, Phaser.HEADLESS, undefined]) {
      const { scene } = createSceneHarnessForRealCreate(pipeline, rendererType);
      scene.create();
      expect(getFastWebGLGraphicsBatchStats(scene.worldGfx)).toBeNull();
      expect(getFastWebGLGraphicsBatchStats(scene.fxGfx)).toBeNull();
      expect(getFastWebGLGraphicsBatchStats(scene.hudGfx)).toBeNull();
      expect(getFastWebGLGraphicsBatchStats(scene.a11yPillsGfx)).toBeNull();
      expect(getFastWebGLGraphicsBatchStats(scene.overlayGfx)).toBeNull();
      scene.destroySceneDisplayObjects();
    }

    // [P2-1] Regression: partial vi.mock('phaser') omitting Phaser.WEBGL must NEVER fail-open on undefined === undefined!
    const mutablePhaser = Phaser as unknown as { WEBGL: number | undefined };
    const origWebGLConst = mutablePhaser.WEBGL;
    try {
      mutablePhaser.WEBGL = undefined;
      for (const gameStub of [undefined, { renderer: undefined }]) {
        const scene = new AshtideScene() as unknown as SceneFastGraphicsAccess;
        scene.game = gameStub;
        scene.worldGfx = createFakeGraphics(pipeline);
        scene.fxGfx = createFakeGraphics(pipeline);
        scene.hudGfx = createFakeGraphics(pipeline);
        scene.a11yPillsGfx = createFakeGraphics(pipeline);
        scene.overlayGfx = createFakeGraphics(pipeline);

        expect(scene.installFastGraphicsOnWebGL()).toBe(0);
        expect(getFastWebGLGraphicsBatchStats(scene.worldGfx)).toBeNull();
        expect(getFastWebGLGraphicsBatchStats(scene.fxGfx)).toBeNull();
        expect(getFastWebGLGraphicsBatchStats(scene.hudGfx)).toBeNull();
        expect(getFastWebGLGraphicsBatchStats(scene.overlayGfx)).toBeNull();
      }
      // Even if Phaser.WEBGL is undefined in a mock, real numeric rendererType === 2 still installs safely
      const sceneNum = new AshtideScene() as unknown as SceneFastGraphicsAccess;
      sceneNum.game = { renderer: { type: 2 } };
      sceneNum.worldGfx = createFakeGraphics(pipeline);
      sceneNum.fxGfx = createFakeGraphics(pipeline);
      sceneNum.hudGfx = createFakeGraphics(pipeline);
      sceneNum.a11yPillsGfx = createFakeGraphics(pipeline);
      sceneNum.overlayGfx = createFakeGraphics(pipeline);
      expect(sceneNum.installFastGraphicsOnWebGL()).toBe(4);
      expect(getFastWebGLGraphicsBatchStats(sceneNum.worldGfx)).not.toBeNull();
    } finally {
      mutablePhaser.WEBGL = origWebGLConst;
    }
  });
});
