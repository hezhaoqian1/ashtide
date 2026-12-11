import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => ({
  default: {
    AUTO: 0,
    CANVAS: 1,
    WEBGL: 2,
    HEADLESS: 3,
  },
}));

import Phaser from 'phaser';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers';
import { getFastWebGLGraphicsBatchStats } from '../src/render/fastGraphicsBatch';
import { PALETTE } from '../src/render/palette';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers';

const CMD_BEGIN_PATH = 1;
const CMD_CLOSE_PATH = 2;
const CMD_FILL_RECT = 3;
const CMD_LINE_TO = 4;
const CMD_MOVE_TO = 5;
const CMD_LINE_STYLE = 6;
const CMD_FILL_STYLE = 7;
const CMD_FILL_PATH = 8;
const CMD_STROKE_PATH = 9;
const CMD_FILL_TRIANGLE = 10;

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
  vertexCapacity = 512,
  shaderOverrides?: {
    readonly vertexSize?: number;
    readonly attributes?: ReadonlyArray<MockPipelineShaderAttribute>;
  },
): MockPipeline {
  const buf = new ArrayBuffer(vertexCapacity * 7 * 4);
  return {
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
}

type RenderWebGLCallback = (
  renderer: unknown,
  src: unknown,
  camera: unknown,
  parentMatrix?: unknown,
) => void;

interface PatchableGraphics {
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
  destroyed: boolean;
  setDepth(depth: number): PatchableGraphics;
  clear(): PatchableGraphics;
  fillStyle(color: number, alpha?: number): PatchableGraphics;
  lineStyle(lineWidth: number, color: number, alpha?: number): PatchableGraphics;
  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): PatchableGraphics;
  fillRect(x: number, y: number, width: number, height: number): PatchableGraphics;
  beginPath(): PatchableGraphics;
  closePath(): PatchableGraphics;
  moveTo(x: number, y: number): PatchableGraphics;
  lineTo(x: number, y: number): PatchableGraphics;
  fillPath(): PatchableGraphics;
  strokePath(): PatchableGraphics;
  renderWebGL(renderer: unknown, src: unknown, camera: unknown, parentMatrix?: unknown): void;
  renderCanvas(renderer: unknown, src: unknown, camera: unknown): void;
  preDestroy(): void;
  destroy(): void;
}

function createPatchableGraphics(
  pipeline: MockPipeline,
  onOrigWebGL?: RenderWebGLCallback,
): PatchableGraphics {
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
    destroyed: false,
    setDepth(depth: number) {
      this.depth = depth;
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
    fillRect(x, y, width, height) {
      this.commandBuffer.push(CMD_FILL_RECT, x, y, width, height);
      return this;
    },
    beginPath() {
      this.commandBuffer.push(CMD_BEGIN_PATH);
      return this;
    },
    closePath() {
      this.commandBuffer.push(CMD_CLOSE_PATH);
      return this;
    },
    moveTo(x, y) {
      this.commandBuffer.push(CMD_MOVE_TO, x, y);
      return this;
    },
    lineTo(x, y) {
      this.commandBuffer.push(CMD_LINE_TO, x, y);
      return this;
    },
    fillPath() {
      this.commandBuffer.push(CMD_FILL_PATH);
      return this;
    },
    strokePath() {
      this.commandBuffer.push(CMD_STROKE_PATH);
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
      if (this.destroyed) {
        return;
      }
      this.destroyed = true;
      this.preDestroy();
    },
  };
}

function createTextStub(): Record<string, unknown> {
  const metrics = { ascent: 18, descent: 4, fontSize: 22 };
  const stub: Record<string, unknown> = {
    style: {
      resolution: 2,
      metrics,
      getTextMetrics() {
        return { ...metrics };
      },
      setStyle() {
        return stub;
      },
    },
    frame: { source: { resolution: 2 } },
  };
  const chain = () => stub;
  stub.getTextMetrics = () => ({ ...metrics });
  stub.setOrigin = chain;
  stub.setDepth = chain;
  stub.setVisible = chain;
  stub.setPosition = chain;
  stub.setRotation = chain;
  stub.setScale = chain;
  stub.setAlpha = chain;
  stub.setStyle = chain;
  stub.setText = chain;
  stub.setResolution = chain;
  stub.destroy = vi.fn();
  return stub;
}

type GameStub =
  | undefined
  | {
      readonly renderer?: { readonly type?: number | undefined } | undefined;
    };

function createDamageSceneHarness(
  pipeline: MockPipeline,
  game: GameStub,
  onOrigWebGL?: RenderWebGLCallback,
): {
  readonly scene: Phaser.Scene;
  readonly graphics: PatchableGraphics[];
} {
  const graphics: PatchableGraphics[] = [];
  const sceneLike = {
    game,
    add: {
      graphics() {
        const g = createPatchableGraphics(pipeline, onOrigWebGL);
        graphics.push(g);
        return g;
      },
      text() {
        return createTextStub();
      },
    },
  };
  return {
    scene: sceneLike as unknown as Phaser.Scene,
    graphics,
  };
}

function makeDamageItem(overrides: Partial<DamageNumberItem>): DamageNumberItem {
  return {
    id: 1,
    text: '42',
    damage: 42,
    tier: 'normal',
    x: 260,
    y: 420,
    originX: 240,
    originY: 450,
    alpha: 1,
    scale: 1,
    tiltRad: 0,
    slashAlpha: 0,
    fontSizePx: 26,
    boxWidth: 52,
    boxHeight: 36,
    ageMs: 20,
    lifetimeMs: 680,
    targetId: 'asher-1',
    comboIndex: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    ...overrides,
  };
}

describe('PhaserDamageNumberRenderer FastGraphicsBatch WebGL wiring', () => {
  it('installs FastGraphicsBatch on baseGfx (depth 36) and critGfx (depth 38) on WebGL, batches real crit/normal/armored geometry into MultiPipeline with zero commandBuffer growth, and zeroes capacities on destroy()', () => {
    const pipeline = createMockPipeline(512);
    const origWebGL = vi.fn<RenderWebGLCallback>();
    const { scene, graphics } = createDamageSceneHarness(
      pipeline,
      { renderer: { type: Phaser.WEBGL } },
      origWebGL,
    );

    const dmgRenderer = new PhaserDamageNumberRenderer(scene, 8, 2);

    expect(graphics).toHaveLength(2);
    const baseGfx = graphics[0]!;
    const critGfx = graphics[1]!;
    expect(baseGfx.depth).toBe(36);
    expect(critGfx.depth).toBe(38);

    const initBaseStats = getFastWebGLGraphicsBatchStats(baseGfx);
    const initCritStats = getFastWebGLGraphicsBatchStats(critGfx);
    expect(initBaseStats).not.toBeNull();
    expect(initCritStats).not.toBeNull();
    expect(initBaseStats!.triCapacity).toBeGreaterThan(0);
    expect(initCritStats!.triCapacity).toBeGreaterThan(0);

    // Render a real mixed frame exercising fillTriangle + fillRect across both layers:
    // - pending crit slash -> baseGfx (fillTriangle)
    // - armored item // ticks -> baseGfx (fillTriangle)
    // - fresh normal item baseline (ageMs < 100) -> baseGfx (fillRect)
    // - crit item impact X-slash -> baseGfx (fillTriangle) + chamfered plate/border/gleams/tab -> critGfx (fillTriangle)
    const armoredItem = makeDamageItem({
      id: 10,
      text: '18',
      damage: 18,
      tier: 'armored',
      x: 190,
      y: 360,
      color: PALETTE.damageNumber.armored,
    });
    const normalItem = makeDamageItem({
      id: 11,
      text: '32',
      damage: 32,
      tier: 'normal',
      x: 270,
      y: 410,
      ageMs: 24,
    });
    const critItem = makeDamageItem({
      id: 12,
      text: '128',
      damage: 128,
      tier: 'crit',
      x: 330,
      y: 340,
      originX: 300,
      originY: 375,
      tiltRad: -0.08,
      slashAlpha: 1,
      fontSizePx: 30,
      color: PALETTE.damageNumber.crit,
      strokeColor: PALETTE.damageNumber.critStroke,
    });
    const pendingSlash: PendingImpactSlash = {
      id: 99,
      originX: 220,
      originY: 310,
      targetX: 250,
      targetY: 280,
      alpha: 0.95,
    };

    dmgRenderer.render([armoredItem, normalItem, critItem], [pendingSlash], 1);

    // Zero commandBuffer growth on WebGL fast path
    expect(baseGfx.commandBuffer.length).toBe(0);
    expect(critGfx.commandBuffer.length).toBe(0);

    const baseStats = getFastWebGLGraphicsBatchStats(baseGfx)!;
    const critStats = getFastWebGLGraphicsBatchStats(critGfx)!;
    // With main's 340ms WCAG anti-strobe cooldown, pendingSlash (16 tris) + armored (8) + normal (4) = 28 tris
    // on the simultaneous frame while critItem's second same-frame slash defers to refractory cooldown.
    expect(baseStats.triCount).toBe(28);
    expect(baseStats.hasFastSeg).toBe(true);
    expect(baseStats.hasLegacySeg).toBe(false);
    expect(baseStats.legacyCmdCount).toBe(0);

    expect(critStats.triCount).toBe(44);
    expect(critStats.hasFastSeg).toBe(true);
    expect(critStats.hasLegacySeg).toBe(false);
    expect(critStats.legacyCmdCount).toBe(0);

    const webglRenderer = {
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

    baseGfx.renderWebGL(webglRenderer, baseGfx, camera);
    critGfx.renderWebGL(webglRenderer, critGfx, camera);

    expect(origWebGL).not.toHaveBeenCalled();
    expect(pipeline.currentShader.vertexSize).toBe(28);
    expect(pipeline.currentShader.attributes).toHaveLength(5);
    expect(pipeline.vertexCount).toBe((baseStats.triCount + critStats.triCount) * 3);
    expect(camera.addToRenderList).toHaveBeenCalledTimes(2);

    // Verify MultiPipeline vertex positions, packed ABGR tints, and exact sample geometry
    let finiteCoords = 0;
    let nonZeroTints = 0;
    for (let v = 0; v < pipeline.vertexCount; v += 1) {
      const baseOffset = v * 7;
      const vx = pipeline.vertexViewF32[baseOffset]!;
      const vy = pipeline.vertexViewF32[baseOffset + 1]!;
      if (Number.isFinite(vx) && Number.isFinite(vy) && (vx !== 0 || vy !== 0)) {
        finiteCoords += 1;
      }
      if (pipeline.vertexViewU32[baseOffset + 6]! !== 0) {
        nonZeroTints += 1;
      }
    }
    expect(finiteCoords).toBe(pipeline.vertexCount);
    expect(nonZeroTints).toBe(pipeline.vertexCount);
    // [Audit-85a3a44 · P3] Spot-check exact packed tint matching Phaser `Utils.getTintAppendFloatAlpha`
    // (`((ua << 24) | (rgb & 0xffffff)) >>> 0`, little-endian bytes [B,G,R,A] read as `outTint.bgr`):
    // drawArmoredAccent draws 2 stroke segments (4 tris = 12 verts, COLOR_STROKE) then 2 tick segments (COLOR_ARMORED_TICK)
    const parseHex = (hex: string): number => Number.parseInt(hex.replace('#', ''), 16);
    const packPhaserTint = (rgb: number, alpha: number): number => {
      const clamped = alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha;
      const ua = ((clamped * 255) | 0) & 0xff;
      return (((ua << 24) | (rgb & 0xffffff)) >>> 0);
    };
    const strokeRgb = parseHex(PALETTE.damageNumber.stroke);
    const armoredTickRgb = parseHex(PALETTE.damageNumber.armoredTick);
    const normalFillRgb = parseHex(PALETTE.damageNumber.normal);
    const critPlateBgRgb = parseHex(PALETTE.damageNumber.critPlateBg);
    const critGoldRgb = parseHex(PALETTE.damageNumber.critGold);
    const critAccentRgb = parseHex(PALETTE.damageNumber.critAccent);
    const baseVertCount = baseStats.triCount * 3;
    const baseRgbs = new Set<number>();
    for (let v = 0; v < baseVertCount; v += 1) {
      baseRgbs.add(pipeline.vertexViewU32[v * 7 + 6]! & 0x00ffffff);
    }
    expect(pipeline.vertexViewU32[6]! & 0x00ffffff).toBe(strokeRgb);
    expect((pipeline.vertexViewU32[6]! >>> 24) & 0xff).toBeGreaterThan(0);
    expect(baseRgbs.has(strokeRgb)).toBe(true);
    expect(baseRgbs.has(armoredTickRgb)).toBe(true);
    expect(baseRgbs.has(normalFillRgb)).toBe(true);
    // First baseGfx vertex lies inside the rendered combat damage zone (pendingSlash / armoredItem)
    expect(pipeline.vertexViewF32[0]!).toBeGreaterThan(150);
    expect(pipeline.vertexViewF32[0]!).toBeLessThan(360);
    expect(pipeline.vertexViewF32[1]!).toBeGreaterThan(220);
    expect(pipeline.vertexViewF32[1]!).toBeLessThan(400);
    // critGfx vertices start at baseVertCount:
    // Pass 1A: 6 dark contour tris (18 verts, COLOR_STROKE @ 0.9)
    // Pass 1B: 6 plate tris (18 verts, COLOR_CRIT_PLATE_BG @ 0.72)
    // Pass 2: border (COLOR_CRIT_GOLD @ 1.0) + accents (COLOR_CRIT_ACCENT)
    const critRgbs = new Set<number>();
    for (let v = baseVertCount; v < pipeline.vertexCount; v += 1) {
      critRgbs.add(pipeline.vertexViewU32[v * 7 + 6]! & 0x00ffffff);
    }
    const critFirstVertOffset = baseVertCount * 7;
    const firstCritContourTint = pipeline.vertexViewU32[critFirstVertOffset + 6]!;
    expect(firstCritContourTint & 0x00ffffff).toBe(strokeRgb);
    expect((firstCritContourTint >>> 24) & 0xff).toBeGreaterThan(0);
    const critPlateTint = pipeline.vertexViewU32[(baseVertCount + 18) * 7 + 6]!;
    expect(critPlateTint & 0x00ffffff).toBe(critPlateBgRgb);
    expect((critPlateTint >>> 24) & 0xff).toBeGreaterThan(0);
    const critBorderTint = pipeline.vertexViewU32[(baseVertCount + 54) * 7 + 6]!;
    expect(critBorderTint & 0x00ffffff).toBe(critGoldRgb);
    expect((critBorderTint >>> 24) & 0xff).toBeGreaterThan(0);
    expect(critRgbs.has(strokeRgb)).toBe(true);
    expect(critRgbs.has(critPlateBgRgb)).toBe(true);
    expect(critRgbs.has(critGoldRgb)).toBe(true);
    expect(critRgbs.has(critAccentRgb)).toBe(true);
    expect(Math.abs(pipeline.vertexViewF32[critFirstVertOffset]! - critItem.x)).toBeLessThan(120);
    expect(Math.abs(pipeline.vertexViewF32[critFirstVertOffset + 1]! - critItem.y)).toBeLessThan(120);

    // [Audit-a0879b4 · P2] Verify FULL 32-bit packed tint (RGB + exact alpha byte = ((runAlpha * camera.alpha * 255) | 0))
    // under non-unit camera.alpha = 0.5 so alpha-channel packing & camera.alpha multiplication are non-vacuously validated.
    pipeline.flush();
    const halfAlphaCamera = { ...camera, alpha: 0.5 };
    critGfx.renderWebGL(webglRenderer, critGfx, halfAlphaCamera);
    // drawCritBackdrop uses alpha=1.0 for ageMs=25ms (< fade start): contour=0.9 * 0.5, plate=0.72 * 0.5, border=1.0 * 0.5
    expect(pipeline.vertexViewU32[6]!).toBe(packPhaserTint(strokeRgb, 0.9 * 0.5));
    expect(pipeline.vertexViewU32[18 * 7 + 6]!).toBe(packPhaserTint(critPlateBgRgb, 0.72 * 0.5));
    expect(pipeline.vertexViewU32[54 * 7 + 6]!).toBe(packPhaserTint(critGoldRgb, 1.0 * 0.5));

    // Frame 2: expiring crit & aging normal past 100ms clears previous frame geometry with zero commandBuffer growth
    pipeline.flush();
    dmgRenderer.render([armoredItem, { ...normalItem, ageMs: 140 }], [], 1);
    expect(baseGfx.commandBuffer.length).toBe(0);
    expect(critGfx.commandBuffer.length).toBe(0);
    expect(getFastWebGLGraphicsBatchStats(baseGfx)!.triCount).toBe(8);
    expect(getFastWebGLGraphicsBatchStats(critGfx)!.triCount).toBe(0);

    // Incompatible MultiPipeline shader layout must fail closed to origRenderWebGL
    // AND materialize the full crit backdrop triangles into commandBuffer during fallback, then clear it after
    let materializedFillTriangleCount = 0;
    let materializedCmdLen = 0;
    origWebGL.mockImplementationOnce((_renderer: unknown, src: unknown) => {
      const cmdBuf = (src as { readonly commandBuffer: readonly number[] }).commandBuffer;
      materializedCmdLen = cmdBuf.length;
      for (let i = 0; i < cmdBuf.length; ) {
        const op = cmdBuf[i]!;
        if (op === CMD_FILL_TRIANGLE) {
          materializedFillTriangleCount += 1;
          i += 7;
        } else if (op === CMD_FILL_STYLE) {
          i += 3;
        } else if (op === CMD_FILL_RECT) {
          i += 5;
        } else {
          i += 1;
        }
      }
    });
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
    dmgRenderer.render([critItem], [], 1);
    critGfx.pipeline = mismatchedPipeline;
    critGfx.renderWebGL(mismatchedRenderer, critGfx, camera);
    expect(origWebGL).toHaveBeenCalledTimes(1);
    expect(materializedCmdLen).toBeGreaterThan(0);
    expect(materializedFillTriangleCount).toBe(44);
    expect(critGfx.commandBuffer.length).toBe(0);
    expect(mismatchedPipeline.vertexCount).toBe(0);
    expect(mismatchedRenderer.pipelines.set).not.toHaveBeenCalled();

    // destroy() triggers preDestroy() on both layers, releasing TypedArrays to 0 capacity with no revival
    dmgRenderer.destroy();
    const postBaseStats = getFastWebGLGraphicsBatchStats(baseGfx);
    const postCritStats = getFastWebGLGraphicsBatchStats(critGfx);
    expect(postBaseStats).not.toBeNull();
    expect(postCritStats).not.toBeNull();
    expect(postBaseStats!.triCapacity).toBe(0);
    expect(postBaseStats!.runCapacity).toBe(0);
    expect(postBaseStats!.segCapacity).toBe(0);
    expect(postCritStats!.triCapacity).toBe(0);
    expect(postCritStats!.runCapacity).toBe(0);
    expect(postCritStats!.segCapacity).toBe(0);

    // Post-destroy render / idempotent destroy / stray draw calls must never revive buffers
    dmgRenderer.render([armoredItem, normalItem, critItem], [pendingSlash], 1);
    dmgRenderer.destroy();
    baseGfx.fillStyle(0xffffff, 1);
    baseGfx.fillRect(10, 10, 20, 20);
    critGfx.fillStyle(0xffd84a, 1);
    critGfx.fillTriangle(0, 0, 10, 0, 0, 10);

    expect(getFastWebGLGraphicsBatchStats(baseGfx)!.triCapacity).toBe(0);
    expect(getFastWebGLGraphicsBatchStats(baseGfx)!.triCount).toBe(0);
    expect(getFastWebGLGraphicsBatchStats(critGfx)!.triCapacity).toBe(0);
    expect(getFastWebGLGraphicsBatchStats(critGfx)!.triCount).toBe(0);
  });

  it('strictly skips FastGraphicsBatch on Phaser.CANVAS, Phaser.HEADLESS, Phaser.AUTO, missing game/renderer, and partial mocks where Phaser.WEBGL is undefined', () => {
    const pipeline = createMockPipeline(64);
    const nonWebGLCases: ReadonlyArray<GameStub> = [
      { renderer: { type: Phaser.CANVAS } },
      { renderer: { type: Phaser.HEADLESS } },
      { renderer: { type: Phaser.AUTO } },
      undefined,
      {},
      { renderer: undefined },
      { renderer: {} },
      { renderer: { type: Number.NaN } },
    ];

    for (const gameStub of nonWebGLCases) {
      const { scene, graphics } = createDamageSceneHarness(pipeline, gameStub);
      const dmgRenderer = new PhaserDamageNumberRenderer(scene, 4, 2);
      expect(graphics).toHaveLength(2);
      expect(getFastWebGLGraphicsBatchStats(graphics[0]!)).toBeNull();
      expect(getFastWebGLGraphicsBatchStats(graphics[1]!)).toBeNull();
      // [Audit-85a3a44 · P3] Verify non-WebGL (e.g. Phaser.CANVAS) still populates native commandBuffers end-to-end
      if (gameStub?.renderer?.type === Phaser.CANVAS) {
        dmgRenderer.render(
          [
            makeDamageItem({ id: 21, tier: 'armored', x: 210, y: 340, ageMs: 30 }),
            makeDamageItem({ id: 22, tier: 'normal', x: 260, y: 310, ageMs: 40 }),
            makeDamageItem({ id: 23, tier: 'crit', x: 310, y: 290, ageMs: 25 }),
          ],
          [{ id: 100, originX: 220, originY: 310, targetX: 250, targetY: 280, alpha: 0.95 }],
          1,
        );
        expect(graphics[0]!.commandBuffer.length).toBeGreaterThan(0);
        expect(graphics[1]!.commandBuffer.length).toBeGreaterThan(0);
      }
      dmgRenderer.destroy();
    }

    // Regression guard: partial vi.mock('phaser') omitting Phaser.WEBGL must NEVER fail-open
    // when rendererType is also undefined (undefined === undefined).
    const mutablePhaser = Phaser as unknown as { WEBGL: number | undefined };
    const origWebGLConst = mutablePhaser.WEBGL;
    try {
      mutablePhaser.WEBGL = undefined;
      const partialMockCases: ReadonlyArray<GameStub> = [
        undefined,
        { renderer: undefined },
        { renderer: { type: mutablePhaser.WEBGL } },
      ];
      for (const gameStub of partialMockCases) {
        const { scene, graphics } = createDamageSceneHarness(pipeline, gameStub);
        const dmgRenderer = new PhaserDamageNumberRenderer(scene, 4, 2);
        expect(graphics).toHaveLength(2);
        expect(getFastWebGLGraphicsBatchStats(graphics[0]!)).toBeNull();
        expect(getFastWebGLGraphicsBatchStats(graphics[1]!)).toBeNull();
        dmgRenderer.destroy();
      }

      // Real numeric WebGL renderer type (2) still installs safely even when mock omits Phaser.WEBGL
      const { scene, graphics } = createDamageSceneHarness(pipeline, { renderer: { type: 2 } });
      const dmgRenderer = new PhaserDamageNumberRenderer(scene, 4, 2);
      expect(getFastWebGLGraphicsBatchStats(graphics[0]!)).not.toBeNull();
      expect(getFastWebGLGraphicsBatchStats(graphics[1]!)).not.toBeNull();
      dmgRenderer.destroy();
      expect(getFastWebGLGraphicsBatchStats(graphics[0]!)!.triCapacity).toBe(0);
      expect(getFastWebGLGraphicsBatchStats(graphics[1]!)!.triCapacity).toBe(0);
    } finally {
      mutablePhaser.WEBGL = origWebGLConst;
    }
  });

  it('falls back cleanly without throwing when WebGL scene graphics lack Phaser commandBuffer/renderWebGL', () => {
    const minimalGraphics: Array<{ readonly cleared: number; readonly destroyed: boolean }> = [];
    const sceneLike = {
      game: { renderer: { type: Phaser.WEBGL } },
      add: {
        graphics() {
          const g = {
            cleared: 0,
            destroyed: false,
            setDepth() {
              return this;
            },
            clear() {
              this.cleared += 1;
              return this;
            },
            fillStyle() {
              return this;
            },
            fillRect() {
              return this;
            },
            fillTriangle() {
              return this;
            },
            destroy() {
              this.destroyed = true;
            },
          };
          minimalGraphics.push(g);
          return g;
        },
        text() {
          return createTextStub();
        },
      },
    };

    const dmgRenderer = new PhaserDamageNumberRenderer(sceneLike as unknown as Phaser.Scene, 4, 2);
    expect(minimalGraphics).toHaveLength(2);
    expect(getFastWebGLGraphicsBatchStats(minimalGraphics[0]!)).toBeNull();
    expect(getFastWebGLGraphicsBatchStats(minimalGraphics[1]!)).toBeNull();

    dmgRenderer.render([makeDamageItem({ id: 1, tier: 'normal', ageMs: 10 })]);
    expect(minimalGraphics[0]!.cleared).toBe(1);
    expect(minimalGraphics[1]!.cleared).toBe(1);

    dmgRenderer.destroy();
    expect(minimalGraphics[0]!.destroyed).toBe(true);
    expect(minimalGraphics[1]!.destroyed).toBe(true);
  });
});
