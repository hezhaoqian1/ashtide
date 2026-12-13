import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type Phaser from 'phaser';
import { describe, expect, it, vi } from 'vitest';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { PALETTE } from '../src/render/palette.ts';

interface DirectFastBatchTelemetry {
  quadHits: number;
  quadMisses: number;
  quadTris: number;
  fanHits: number;
  fanMisses: number;
  fanTris: number;
  fanCounts: number[];
  forceRejectDirect: boolean;
}

const directTelemetry: DirectFastBatchTelemetry = {
  quadHits: 0,
  quadMisses: 0,
  quadTris: 0,
  fanHits: 0,
  fanMisses: 0,
  fanTris: 0,
  fanCounts: [],
  forceRejectDirect: false,
};

function resetDirectTelemetry(forceRejectDirect = false): void {
  directTelemetry.quadHits = 0;
  directTelemetry.quadMisses = 0;
  directTelemetry.quadTris = 0;
  directTelemetry.fanHits = 0;
  directTelemetry.fanMisses = 0;
  directTelemetry.fanTris = 0;
  directTelemetry.fanCounts.length = 0;
  directTelemetry.forceRejectDirect = forceRejectDirect;
}

vi.mock('../src/render/fastGraphicsBatch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/render/fastGraphicsBatch.ts')>();
  return {
    ...actual,
    tryFillQuadFastBatch(
      gfx: unknown,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      x3: number,
      y3: number,
    ): boolean {
      if (directTelemetry.forceRejectDirect) {
        directTelemetry.quadMisses += 1;
        return false;
      }
      const ok = actual.tryFillQuadFastBatch(gfx, x0, y0, x1, y1, x2, y2, x3, y3);
      if (ok) {
        directTelemetry.quadHits += 1;
        directTelemetry.quadTris += 2;
      } else {
        directTelemetry.quadMisses += 1;
      }
      return ok;
    },
    tryFillConvexPolyFanFastBatch(gfx: unknown, verts: ArrayLike<number>, count: number): boolean {
      if (directTelemetry.forceRejectDirect) {
        directTelemetry.fanMisses += 1;
        return false;
      }
      const ok = actual.tryFillConvexPolyFanFastBatch(gfx, verts, count);
      if (ok) {
        directTelemetry.fanHits += 1;
        directTelemetry.fanTris += count - 2;
        directTelemetry.fanCounts.push(count);
      } else {
        directTelemetry.fanMisses += 1;
      }
      return ok;
    },
  };
});

import { getFastWebGLGraphicsBatchStats } from '../src/render/fastGraphicsBatch';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers';

// ---------------------------------------------------------------------------
// Shared Constants & Helpers
// ---------------------------------------------------------------------------

const PHASER_WEBGL_TYPE = 2;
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

const COLOR_STROKE = Number.parseInt(PALETTE.damageNumber.stroke.slice(1), 16);
const COLOR_CRIT_PLATE_BG = Number.parseInt(PALETTE.damageNumber.critPlateBg.slice(1), 16);
const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16);
const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16);
const COLOR_ARMORED_TICK = Number.parseInt(PALETTE.damageNumber.armoredTick.slice(1), 16);
const COLOR_NORMAL_FILL = Number.parseInt(PALETTE.damageNumber.normal.slice(1), 16);

interface CapturedVertexBuffer {
  readonly f32: Float32Array;
  readonly u32: Uint32Array;
  readonly vertexCount: number;
  readonly materializedLegacyCmds: Array<number | boolean>;
}

interface GraphicsCounters {
  fillStyleCalls: number;
  lineStyleCalls: number;
  fillTriangleWrapperCalls: number;
  fillRectWrapperCalls: number;
  fillPathCalls: number;
  strokePathCalls: number;
  clearCalls: number;
}

interface WebGLGraphicsMock {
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
  pipeline: unknown;
  hasPostPipeline: boolean;
  defaultFillColor: number;
  defaultFillAlpha: number;
  defaultStrokeWidth: number;
  defaultStrokeColor: number;
  defaultStrokeAlpha: number;
  _lineWidth: number;
  setDepth(depth: number): WebGLGraphicsMock;
  clear(): WebGLGraphicsMock;
  fillStyle(color: number, alpha?: number): WebGLGraphicsMock;
  lineStyle(w: number, color: number, alpha?: number): WebGLGraphicsMock;
  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): WebGLGraphicsMock;
  fillRect?: (x: number, y: number, w: number, h: number) => WebGLGraphicsMock;
  beginPath(): WebGLGraphicsMock;
  moveTo(x: number, y: number): WebGLGraphicsMock;
  lineTo(x: number, y: number): WebGLGraphicsMock;
  closePath(): WebGLGraphicsMock;
  fillPath(): WebGLGraphicsMock;
  strokePath(): WebGLGraphicsMock;
  save(): WebGLGraphicsMock;
  restore(): WebGLGraphicsMock;
  renderWebGL(renderer: unknown, src: unknown, camera: unknown, parentMatrix?: unknown): void;
  renderCanvas(): void;
  preDestroy(): void;
  destroy(): void;
}

interface HarnessOptions {
  readonly forceFillTriangleFallback?: boolean;
  readonly omitFillRect?: boolean;
  readonly camMatrix?: { a: number; b: number; c: number; d: number; e: number; f: number };
  readonly camAlpha?: number;
  readonly vertexCapacity?: number;
}

function createTextStub(): Record<string, unknown> {
  const metrics = { ascent: 18, descent: 4, fontSize: 22 };
  const stub: Record<string, unknown> = {
    x: 0,
    y: 0,
    rotation: 0,
    scale: 1,
    alpha: 1,
    visible: false,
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
  stub.setVisible = (v: boolean) => {
    stub.visible = v;
    return stub;
  };
  stub.setPosition = (x: number, y: number) => {
    stub.x = x;
    stub.y = y;
    return stub;
  };
  stub.setRotation = (r: number) => {
    stub.rotation = r;
    return stub;
  };
  stub.setScale = (s: number) => {
    stub.scale = s;
    return stub;
  };
  stub.setAlpha = (a: number) => {
    stub.alpha = a;
    return stub;
  };
  stub.setStyle = chain;
  stub.setText = chain;
  stub.setResolution = chain;
  stub.destroy = () => {};
  return stub;
}

function createWebGLDamageHarness(opts?: HarnessOptions) {
  const mat = opts?.camMatrix ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const camAlpha = opts?.camAlpha ?? 1;
  const vertexCapacity = opts?.vertexCapacity ?? 32_000;
  const buf = new ArrayBuffer(vertexCapacity * 28);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  const flushedChunks: Array<{ f32: Float32Array; u32: Uint32Array; vertexCount: number }> = [];

  const pipeline = {
    vertexViewF32: f32,
    vertexViewU32: u32,
    vertexCapacity,
    vertexCount: 0,
    currentBatch: null as { start: number; count: number } | null,
    currentUnit: 0,
    topology: 4,
    currentShader: {
      vertexComponentCount: 7,
      vertexSize: 28,
      attributes: [
        { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
        { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
        { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
        { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
        { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
      ],
    },
    shouldFlush(amount = 0) {
      return pipeline.vertexCount + amount > vertexCapacity;
    },
    setTexture2D() {
      pipeline.currentBatch = { start: pipeline.vertexCount, count: 0 };
      pipeline.currentUnit = 0;
      return 0;
    },
    flush() {
      if (pipeline.vertexCount > 0) {
        const words = pipeline.vertexCount * 7;
        flushedChunks.push({
          f32: new Float32Array(f32.slice(0, words)),
          u32: new Uint32Array(u32.slice(0, words)),
          vertexCount: pipeline.vertexCount,
        });
      }
      pipeline.vertexCount = 0;
      pipeline.currentBatch = null;
    },
  };

  const webglRenderer = {
    pipelines: {
      set: () => pipeline,
      preBatch: () => {},
      postBatch: () => {},
    },
  };

  const camera = {
    alpha: camAlpha,
    scrollX: 0,
    scrollY: 0,
    matrix: {
      matrix: [mat.a, mat.b, mat.c, mat.d, mat.e, mat.f],
    },
    addToRenderList: () => {},
  };

  const graphicsList: WebGLGraphicsMock[] = [];
  const countersList: GraphicsCounters[] = [];
  const materializedList: Array<Array<number | boolean>> = [];

  const createLayerGfx = (): WebGLGraphicsMock => {
    const counters: GraphicsCounters = {
      fillStyleCalls: 0,
      lineStyleCalls: 0,
      fillTriangleWrapperCalls: 0,
      fillRectWrapperCalls: 0,
      fillPathCalls: 0,
      strokePathCalls: 0,
      clearCalls: 0,
    };
    const materialized: Array<number | boolean> = [];
    countersList.push(counters);
    materializedList.push(materialized);

    const g: WebGLGraphicsMock = {
      commandBuffer: [],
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
      setDepth(d: number) {
        g.depth = d;
        return g;
      },
      clear() {
        counters.clearCalls += 1;
        g.commandBuffer.length = 0;
        return g;
      },
      fillStyle(c: number, a = 1) {
        g.commandBuffer.push(CMD_FILL_STYLE, c, a);
        return g;
      },
      lineStyle(w: number, c: number, a = 1) {
        counters.lineStyleCalls += 1;
        g.commandBuffer.push(CMD_LINE_STYLE, w, c, a);
        return g;
      },
      fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
        g.commandBuffer.push(CMD_FILL_TRIANGLE, x0, y0, x1, y1, x2, y2);
        return g;
      },
      fillRect(x: number, y: number, w: number, h: number) {
        g.commandBuffer.push(CMD_FILL_RECT, x, y, w, h);
        return g;
      },
      beginPath() {
        g.commandBuffer.push(CMD_BEGIN_PATH);
        return g;
      },
      moveTo(x: number, y: number) {
        g.commandBuffer.push(CMD_MOVE_TO, x, y);
        return g;
      },
      lineTo(x: number, y: number) {
        g.commandBuffer.push(CMD_LINE_TO, x, y);
        return g;
      },
      closePath() {
        g.commandBuffer.push(CMD_CLOSE_PATH);
        return g;
      },
      fillPath() {
        counters.fillPathCalls += 1;
        g.commandBuffer.push(CMD_FILL_PATH);
        return g;
      },
      strokePath() {
        counters.strokePathCalls += 1;
        g.commandBuffer.push(CMD_STROKE_PATH);
        return g;
      },
      save() {
        g.commandBuffer.push(14);
        return g;
      },
      restore() {
        g.commandBuffer.push(15);
        return g;
      },
      renderWebGL() {
        for (let i = 0; i < g.commandBuffer.length; i += 1) {
          materialized.push(g.commandBuffer[i]!);
        }
      },
      renderCanvas() {},
      preDestroy() {},
      destroy() {
        g.preDestroy();
      },
    };
    graphicsList.push(g);
    return g;
  };

  const scene = {
    game: { renderer: { type: PHASER_WEBGL_TYPE } },
    add: {
      graphics: createLayerGfx,
      text: createTextStub,
    },
  } as unknown as Phaser.Scene;

  const renderer = new PhaserDamageNumberRenderer(scene, 48, 2);
  expect(graphicsList).toHaveLength(2);
  const baseGfx = graphicsList[0]!;
  const critGfx = graphicsList[1]!;
  const baseCounters = countersList[0]!;
  const critCounters = countersList[1]!;

  // Wrap fillStyle, fillRect, and (when testing baseline fallback) fillTriangle AFTER
  // PhaserDamageNumberRenderer installs fastGraphicsBatch in its constructor.
  for (let idx = 0; idx < 2; idx += 1) {
    const g = graphicsList[idx]!;
    const c = countersList[idx]!;

    const installedFillStyle = g.fillStyle;
    g.fillStyle = function trackedFillStyle(color: number, alpha = 1) {
      c.fillStyleCalls += 1;
      return installedFillStyle.call(g, color, alpha);
    };

    const installedFillRect = g.fillRect!;
    if (opts?.omitFillRect) {
      delete g.fillRect;
    } else {
      g.fillRect = function trackedFillRect(x: number, y: number, w: number, h: number) {
        c.fillRectWrapperCalls += 1;
        return installedFillRect.call(g, x, y, w, h);
      };
    }

    if (opts?.forceFillTriangleFallback) {
      const installedFillTriangle = g.fillTriangle;
      g.fillTriangle = function fallbackTrackedFillTriangle(
        x0: number,
        y0: number,
        x1: number,
        y1: number,
        x2: number,
        y2: number,
      ) {
        c.fillTriangleWrapperCalls += 1;
        return installedFillTriangle.call(g, x0, y0, x1, y1, x2, y2);
      };
    }
  }

  const resetCounters = (): void => {
    for (const c of countersList) {
      c.fillStyleCalls = 0;
      c.lineStyleCalls = 0;
      c.fillTriangleWrapperCalls = 0;
      c.fillRectWrapperCalls = 0;
      c.fillPathCalls = 0;
      c.strokePathCalls = 0;
      c.clearCalls = 0;
    }
  };

  const renderLayerAndCollect = (layerIndex: 0 | 1): CapturedVertexBuffer => {
    const g = graphicsList[layerIndex]!;
    const materialized = materializedList[layerIndex]!;
    flushedChunks.length = 0;
    materialized.length = 0;
    pipeline.vertexCount = 0;
    pipeline.currentBatch = null;
    g.renderWebGL(webglRenderer, g, camera);
    pipeline.flush();
    let totalVerts = 0;
    for (const chunk of flushedChunks) {
      totalVerts += chunk.vertexCount;
    }
    const mergedF32 = new Float32Array(totalVerts * 7);
    const mergedU32 = new Uint32Array(totalVerts * 7);
    let offset = 0;
    for (const chunk of flushedChunks) {
      mergedF32.set(chunk.f32, offset);
      mergedU32.set(chunk.u32, offset);
      offset += chunk.vertexCount * 7;
    }
    return {
      f32: mergedF32,
      u32: mergedU32,
      vertexCount: totalVerts,
      materializedLegacyCmds: materialized.slice(),
    };
  };

  return {
    renderer,
    baseGfx,
    critGfx,
    baseCounters,
    critCounters,
    pipeline,
    resetCounters,
    renderLayerAndCollect,
    destroy: () => renderer.destroy(),
  };
}

function createCanvas2DDamageHarness(opts?: { readonly omitFillRect?: boolean }) {
  const createLayer = () => {
    const stats = {
      fillStyleCalls: 0,
      lineStyleCalls: 0,
      fillRectCalls: 0,
      fillPathCalls: 0,
      strokePathCalls: 0,
      hasNonFinite: false,
      hasOutOfBounds: false,
      fillColors: new Set<number>(),
      strokeColors: new Set<number>(),
      minX: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      minY: Number.POSITIVE_INFINITY,
      maxY: Number.NEGATIVE_INFINITY,
    };
    let activeFillColor = -1;
    let activeStrokeColor = -1;
    const checkVal = (v: number) => {
      if (!Number.isFinite(v)) stats.hasNonFinite = true;
    };
    const trackPt = (x: number, y: number) => {
      checkVal(x);
      checkVal(y);
      if (Math.abs(x) > 1_010_000 || Math.abs(y) > 1_010_000) {
        stats.hasOutOfBounds = true;
      }
      if (x < stats.minX) stats.minX = x;
      if (x > stats.maxX) stats.maxX = x;
      if (y < stats.minY) stats.minY = y;
      if (y > stats.maxY) stats.maxY = y;
    };
    const g: Record<string, unknown> = {
      setDepth() {
        return g;
      },
      clear() {
        return g;
      },
      fillStyle(c: number, a = 1) {
        checkVal(c);
        checkVal(a);
        activeFillColor = c >>> 0;
        stats.fillStyleCalls += 1;
        return g;
      },
      lineStyle(w: number, c: number, a = 1) {
        checkVal(w);
        checkVal(c);
        checkVal(a);
        activeStrokeColor = c >>> 0;
        stats.lineStyleCalls += 1;
        return g;
      },
      beginPath() {
        return g;
      },
      moveTo(x: number, y: number) {
        trackPt(x, y);
        return g;
      },
      lineTo(x: number, y: number) {
        trackPt(x, y);
        return g;
      },
      closePath() {
        return g;
      },
      fillPath() {
        stats.fillPathCalls += 1;
        stats.fillColors.add(activeFillColor);
        return g;
      },
      strokePath() {
        stats.strokePathCalls += 1;
        stats.strokeColors.add(activeStrokeColor);
        return g;
      },
      destroy() {},
    };
    if (!opts?.omitFillRect) {
      g.fillRect = (x: number, y: number, w: number, h: number) => {
        trackPt(x, y);
        trackPt(x + w, y + h);
        checkVal(w);
        checkVal(h);
        stats.fillRectCalls += 1;
        stats.fillColors.add(activeFillColor);
        return g;
      };
    }
    expect('fillTriangle' in g).toBe(false);
    return { g, stats };
  };

  const layers = [createLayer(), createLayer()] as const;
  let idx = 0;
  const scene = {
    game: { renderer: { type: 1 } }, // Phaser.CANVAS
    add: {
      graphics: () => layers[idx++]!.g,
      text: createTextStub,
    },
  } as unknown as Phaser.Scene;

  const renderer = new PhaserDamageNumberRenderer(scene, 48, 2);
  return {
    renderer,
    baseStats: layers[0].stats,
    critStats: layers[1].stats,
    destroy: () => renderer.destroy(),
  };
}

function makeItem(overrides: Partial<DamageNumberItem>): DamageNumberItem {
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
    ageMs: 25,
    lifetimeMs: 680,
    targetId: 'asher-1',
    comboIndex: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    ...overrides,
  };
}

function buildRealisticDenseCombatFrame(): {
  readonly items: DamageNumberItem[];
  readonly pendingSlashes: PendingImpactSlash[];
} {
  const items: DamageNumberItem[] = [
    // Hold-plateau crits (alpha >= 0.75): solid outer contour + obsidian plate + gold border + orange bar + gleams + '暴击' pill tab + X-slash
    makeItem({
      id: 101,
      text: '9999',
      damage: 9999,
      tier: 'crit',
      x: 180,
      y: 260,
      originX: 150,
      originY: 295,
      alpha: 1,
      scale: 1.24,
      tiltRad: -0.09,
      slashAlpha: 1,
      fontSizePx: 30,
      ageMs: 20,
      lifetimeMs: 720,
      color: PALETTE.damageNumber.crit,
      strokeColor: PALETTE.damageNumber.critStroke,
    }),
    makeItem({
      id: 102,
      text: '480×3',
      damage: 1440,
      tier: 'crit',
      x: 340,
      y: 240,
      originX: 338,
      originY: 242,
      alpha: 0.92,
      scale: 1.08,
      tiltRad: 0.07,
      slashAlpha: 0.9,
      fontSizePx: 28,
      ageMs: 80,
      lifetimeMs: 720,
      color: PALETTE.damageNumber.crit,
      strokeColor: PALETTE.damageNumber.critStroke,
    }),
    // Dissolving fade-tail crits (0.65 < alpha < 0.75): hollow mitered 8-quad perimeter + dissolving inner backing + dissolving plate + energy bar + tab
    makeItem({
      id: 103,
      text: '312',
      damage: 312,
      tier: 'crit',
      x: 255,
      y: 330,
      originX: 230,
      originY: 365,
      alpha: 0.7,
      scale: 1.0,
      tiltRad: -0.05,
      slashAlpha: 0.4,
      fontSizePx: 28,
      ageMs: 120,
      lifetimeMs: 720,
      color: PALETTE.damageNumber.crit,
      strokeColor: PALETTE.damageNumber.critStroke,
    }),
    makeItem({
      id: 104,
      text: '640×2',
      damage: 1280,
      tier: 'crit',
      x: 390,
      y: 370,
      originX: 375,
      originY: 395,
      alpha: 0.68,
      scale: 0.96,
      tiltRad: 0.04,
      slashAlpha: 0.25,
      fontSizePx: 28,
      ageMs: 100,
      lifetimeMs: 720,
      color: PALETTE.damageNumber.crit,
      strokeColor: PALETTE.damageNumber.critStroke,
    }),
    // Deep-fade hollow crits (0.32 <= alpha <= 0.65): hollow 8-quad perimeter + gold border + gleams + tab (0 muddy interior plate)
    makeItem({
      id: 105,
      text: '195',
      damage: 195,
      tier: 'crit',
      x: 145,
      y: 410,
      originX: 135,
      originY: 430,
      alpha: 0.52,
      scale: 0.92,
      tiltRad: -0.06,
      slashAlpha: 0,
      fontSizePx: 28,
      ageMs: 60,
      lifetimeMs: 720,
      color: PALETTE.damageNumber.crit,
      strokeColor: PALETTE.damageNumber.critStroke,
    }),
    makeItem({
      id: 106,
      text: '88',
      damage: 88,
      tier: 'crit',
      x: 425,
      y: 460,
      originX: 415,
      originY: 480,
      alpha: 0.36,
      scale: 0.88,
      tiltRad: 0.11,
      slashAlpha: 0,
      fontSizePx: 26,
      ageMs: 50,
      lifetimeMs: 720,
      color: PALETTE.damageNumber.crit,
      strokeColor: PALETTE.damageNumber.critStroke,
    }),
    // Armored / mitigated / resisted hits (// double-slash icon accents)
    makeItem({
      id: 201,
      text: '14',
      damage: 14,
      tier: 'armored',
      x: 165,
      y: 520,
      alpha: 1,
      scale: 1,
      fontSizePx: 20,
      ageMs: 30,
      lifetimeMs: 540,
      color: PALETTE.damageNumber.armored,
    }),
    makeItem({
      id: 202,
      text: '27×4',
      damage: 108,
      tier: 'armored',
      x: 290,
      y: 545,
      alpha: 0.85,
      scale: 1.15,
      fontSizePx: 22,
      ageMs: 90,
      lifetimeMs: 540,
      color: PALETTE.damageNumber.armored,
    }),
    makeItem({
      id: 203,
      text: '9',
      damage: 9,
      tier: 'armored',
      x: 395,
      y: 575,
      alpha: 0.6,
      scale: 0.85,
      fontSizePx: 20,
      ageMs: 140,
      lifetimeMs: 540,
      color: PALETTE.damageNumber.armored,
    }),
    makeItem({
      id: 204,
      text: '52',
      damage: 52,
      tier: 'armored',
      x: 215,
      y: 615,
      alpha: 0.95,
      scale: 1.05,
      fontSizePx: 20,
      ageMs: 45,
      lifetimeMs: 540,
      color: PALETTE.damageNumber.armored,
    }),
    // Normal / shield / aggregated standard hits (fresh baseline < 100ms + mid-life)
    makeItem({
      id: 301,
      text: '64',
      damage: 64,
      tier: 'normal',
      x: 240,
      y: 470,
      alpha: 1,
      scale: 1.18,
      fontSizePx: 26,
      ageMs: 18,
      lifetimeMs: 680,
      color: PALETTE.damageNumber.normal,
    }),
    makeItem({
      id: 302,
      text: '128×5',
      damage: 640,
      tier: 'normal',
      x: 345,
      y: 495,
      alpha: 0.94,
      scale: 1.05,
      fontSizePx: 26,
      ageMs: 42,
      lifetimeMs: 680,
      color: PALETTE.damageNumber.normal,
    }),
    makeItem({
      id: 303,
      text: '38',
      damage: 38,
      tier: 'normal',
      x: 130,
      y: 590,
      alpha: 0.78,
      scale: 0.95,
      fontSizePx: 24,
      ageMs: 210,
      lifetimeMs: 680,
      color: PALETTE.damageNumber.normal,
    }),
  ];

  const pendingSlashes: PendingImpactSlash[] = [
    {
      id: 901,
      originX: 210,
      originY: 310,
      targetX: 255,
      targetY: 270,
      alpha: 0.96,
    },
    {
      id: 902,
      originX: 330,
      originY: 350,
      targetX: 332,
      targetY: 351,
      alpha: 0.85,
    },
  ];

  return { items, pendingSlashes };
}

function assertBackingBeforeForeground(
  label: string,
  snap: CapturedVertexBuffer,
  backingHexes: ReadonlySet<number>,
): void {
  let seenForeground = false;
  let backingVerts = 0;
  let foregroundVerts = 0;
  for (let v = 0; v < snap.vertexCount; v += 1) {
    const rgb = snap.u32[v * 7 + 6]! & 0x00ffffff;
    if (backingHexes.has(rgb)) {
      expect(
        seenForeground,
        `${label}: backing vertex ${v} (0x${rgb.toString(16)}) appeared AFTER foreground`,
      ).toBe(false);
      backingVerts += 1;
    } else {
      seenForeground = true;
      foregroundVerts += 1;
    }
  }
  expect(backingVerts, `${label}: Pass-1 backing emitted`).toBeGreaterThan(0);
  expect(foregroundVerts, `${label}: Pass-2 foreground emitted`).toBeGreaterThan(0);
}

function assertCapturedVerticesValid(label: string, snap: CapturedVertexBuffer): void {
  expect(snap.vertexCount % 3, `${label}: vertexCount multiple of 3`).toBe(0);
  const f32 = snap.f32;
  for (let v = 0; v < snap.vertexCount; v += 3) {
    const o0 = v * 7;
    const o1 = (v + 1) * 7;
    const o2 = (v + 2) * 7;
    const x0 = f32[o0]!;
    const y0 = f32[o0 + 1]!;
    const x1 = f32[o1]!;
    const y1 = f32[o1 + 1]!;
    const x2 = f32[o2]!;
    const y2 = f32[o2 + 1]!;
    expect(Number.isFinite(x0) && Number.isFinite(y0), `${label}: tri ${v / 3} v0 finite`).toBe(true);
    expect(Number.isFinite(x1) && Number.isFinite(y1), `${label}: tri ${v / 3} v1 finite`).toBe(true);
    expect(Number.isFinite(x2) && Number.isFinite(y2), `${label}: tri ${v / 3} v2 finite`).toBe(true);
    expect(Math.abs(x0) <= 1_010_000 && Math.abs(y0) <= 1_010_000, `${label}: v0 <= 1_010_000`).toBe(true);
    expect(Math.abs(x1) <= 1_010_000 && Math.abs(y1) <= 1_010_000, `${label}: v1 <= 1_010_000`).toBe(true);
    expect(Math.abs(x2) <= 1_010_000 && Math.abs(y2) <= 1_010_000, `${label}: v2 <= 1_010_000`).toBe(true);
    const area2 = Math.abs((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0));
    expect(area2, `${label}: tri ${v / 3} non-degenerate area2`).toBeGreaterThan(1e-6);
  }
}

function computeCapturedBBox(snap: CapturedVertexBuffer) {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let v = 0; v < snap.vertexCount; v += 1) {
    const x = snap.f32[v * 7]!;
    const y = snap.f32[v * 7 + 1]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

function extractFunctionBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `signature "${signature}" must exist`).toBeGreaterThan(-1);
  const openBrace = source.indexOf('{', start);
  expect(openBrace, `opening brace for "${signature}"`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed body for ${signature}`);
}

// ---------------------------------------------------------------------------
// Test Suite
// ---------------------------------------------------------------------------

describe('[#361] WebGL Fast-Batch Part 4: phaserDamageNumbers', () => {
  it('1. Dense combat benchmark delta: reduces fillTriangle wrapper calls 100% (N -> 0) across hold/dissolve/hollow crits, armored ticks, normal baselines & impact slashes with bit-for-bit vertex parity and strict 2-Pass order', () => {
    const { items, pendingSlashes } = buildRealisticDenseCombatFrame();

    const fastH = createWebGLDamageHarness();
    const refH = createWebGLDamageHarness({ forceFillTriangleFallback: true });

    try {
      resetDirectTelemetry(false);
      fastH.renderer.render(items, pendingSlashes, 1, 16);
      const fastTelemetry = {
        quadHits: directTelemetry.quadHits,
        quadMisses: directTelemetry.quadMisses,
        quadTris: directTelemetry.quadTris,
        fanHits: directTelemetry.fanHits,
        fanMisses: directTelemetry.fanMisses,
        fanTris: directTelemetry.fanTris,
        fanCounts: [...directTelemetry.fanCounts],
      };

      resetDirectTelemetry(false);
      refH.renderer.render(items, pendingSlashes, 1, 16);
      const refTelemetry = {
        quadHits: directTelemetry.quadHits,
        fanHits: directTelemetry.fanHits,
      };

      const fastBaseStats = getFastWebGLGraphicsBatchStats(fastH.baseGfx)!;
      const fastCritStats = getFastWebGLGraphicsBatchStats(fastH.critGfx)!;
      const refBaseStats = getFastWebGLGraphicsBatchStats(refH.baseGfx)!;
      const refCritStats = getFastWebGLGraphicsBatchStats(refH.critGfx)!;

      // Dense frame triangle expectations:
      // - baseGfx: 1 bright pendingSlash (16 tris) + 4 armored items (32 tris) + 1 bright normal baseline (4 tris via fillRect) = 52 tris
      // - critGfx: 2 hold crits (2*44=88) + 2 dissolve crits (2*60=120) + 2 hollow crits (2*46=92) = 300 tris
      expect(fastBaseStats.triCount).toBe(52);
      expect(fastCritStats.triCount).toBe(300);
      expect(fastBaseStats.triCount).toBe(refBaseStats.triCount);
      expect(fastCritStats.triCount).toBe(refCritStats.triCount);

      // 100% reduction in fillTriangle wrapper calls: baseline N=348 -> fast-batch 0!
      // (The remaining 4 tris are the normal baseline's 2 fast fillRect calls.)
      const baselineFillTriangleCalls =
        refH.baseCounters.fillTriangleWrapperCalls + refH.critCounters.fillTriangleWrapperCalls;
      const fastFillTriangleCalls =
        fastH.baseCounters.fillTriangleWrapperCalls + fastH.critCounters.fillTriangleWrapperCalls;
      expect(baselineFillTriangleCalls).toBe(348);
      expect(fastFillTriangleCalls).toBe(0);

      // Every non-rect triangle was emitted directly via tryFillQuadFastBatch or tryFillConvexPolyFanFastBatch
      expect(fastTelemetry.quadHits).toBeGreaterThan(0);
      expect(fastTelemetry.fanHits).toBeGreaterThan(0);
      expect(fastTelemetry.quadMisses).toBe(0);
      expect(fastTelemetry.fanMisses).toBe(0);
      expect(fastTelemetry.quadTris + fastTelemetry.fanTris).toBe(348);
      expect(fastTelemetry.fanCounts).toContain(8);
      expect(fastTelemetry.fanCounts).toContain(4);
      expect(refTelemetry.quadHits + refTelemetry.fanHits).toBe(0);

      // Zero commandBuffer churn, zero legacy segments, zero fillPath/strokePath on WebGL
      expect(fastH.baseGfx.commandBuffer.length).toBe(0);
      expect(fastH.critGfx.commandBuffer.length).toBe(0);
      expect(fastBaseStats.hasFastSeg).toBe(true);
      expect(fastCritStats.hasFastSeg).toBe(true);
      expect(fastBaseStats.hasLegacySeg).toBe(false);
      expect(fastCritStats.hasLegacySeg).toBe(false);
      expect(fastBaseStats.legacyCmdCount).toBe(0);
      expect(fastCritStats.legacyCmdCount).toBe(0);
      expect(fastH.baseCounters.fillPathCalls + fastH.critCounters.fillPathCalls).toBe(0);
      expect(fastH.baseCounters.strokePathCalls + fastH.critCounters.strokePathCalls).toBe(0);

      // Exact fillStyle & fillRect call count parity
      expect(fastH.baseCounters.fillStyleCalls).toBe(refH.baseCounters.fillStyleCalls);
      expect(fastH.critCounters.fillStyleCalls).toBe(refH.critCounters.fillStyleCalls);
      expect(fastH.baseCounters.fillRectWrapperCalls).toBe(refH.baseCounters.fillRectWrapperCalls);
      expect(fastH.baseCounters.fillRectWrapperCalls).toBe(2);

      // Exact bit-for-bit Float32 & Uint32 MultiPipeline vertex parity on both layers
      const fastBaseSnap = fastH.renderLayerAndCollect(0);
      const refBaseSnap = refH.renderLayerAndCollect(0);
      const fastCritSnap = fastH.renderLayerAndCollect(1);
      const refCritSnap = refH.renderLayerAndCollect(1);

      expect(fastBaseSnap.vertexCount).toBe(fastBaseStats.triCount * 3);
      expect(fastCritSnap.vertexCount).toBe(fastCritStats.triCount * 3);
      expect(Array.from(fastBaseSnap.u32)).toEqual(Array.from(refBaseSnap.u32));
      expect(Array.from(fastBaseSnap.f32)).toEqual(Array.from(refBaseSnap.f32));
      expect(Array.from(fastCritSnap.u32)).toEqual(Array.from(refCritSnap.u32));
      expect(Array.from(fastCritSnap.f32)).toEqual(Array.from(refCritSnap.f32));

      assertCapturedVerticesValid('dense:baseGfx', fastBaseSnap);
      assertCapturedVerticesValid('dense:critGfx', fastCritSnap);
      assertBackingBeforeForeground('dense:baseGfx', fastBaseSnap, new Set([COLOR_STROKE]));
      assertBackingBeforeForeground(
        'dense:critGfx',
        fastCritSnap,
        new Set([COLOR_STROKE, COLOR_CRIT_PLATE_BG]),
      );
    } finally {
      fastH.destroy();
      refH.destroy();
    }
  });

  it('2. Bit-for-bit vertex equivalence across rotated camera matrix, half camera alpha, fillRect-absent baseline fallback, pass="both" projScratch reuse, Flash-ON/OFF & multi-frame refractory lifecycle', () => {
    const rotatedMat = { a: 0.92, b: 0.39, c: -0.39, d: 0.92, e: 18.5, f: -11.25 };

    // 2A. Rotated camera + half alpha + no fillRect (forces drawNormalBaseline through fillThickSegment -> tryFillQuadFastBatch)
    const fastNoRect = createWebGLDamageHarness({
      omitFillRect: true,
      camMatrix: rotatedMat,
      camAlpha: 0.5,
    });
    const refNoRect = createWebGLDamageHarness({
      forceFillTriangleFallback: true,
      omitFillRect: true,
      camMatrix: rotatedMat,
      camAlpha: 0.5,
    });

    try {
      // Test 2A: Real multi-frame refractory lifecycle with FRESH item/slash IDs across frames:
      // Frame 1 (flash=1, dt=16): fresh pendingSlash (hasGuide=false) + fresh normal baseline open burst (12 slash tris + 4 normal baseline tris = 16)
      // Frame 2 (flash=0.45, dt=100 < 340): fresh crit item slash & fresh normal baseline throttled by refractory cooldown
      // Frame 3 (flash=0, dt=400 >= 340): refractory recovered -> fresh crit item slash (via drawCritBackdrop enqueueBaseSlash) emits WITHOUT spark cores (-4 tris vs flash=1!)
      const frame1Items = [
        makeItem({ id: 2101, tier: 'normal', text: '60', x: 250, y: 460, ageMs: 10, scale: 1.0, alpha: 1 }),
      ];
      const frame1Slashes: PendingImpactSlash[] = [
        // hasGuide === false (guideDist = Math.hypot(2, 1) = 2.24 <= 6)
        { id: 2901, originX: 330, originY: 350, targetX: 332, targetY: 351, alpha: 0.9 },
      ];
      const frame2Items = [
        makeItem({ id: 2102, tier: 'normal', text: '70', x: 260, y: 470, ageMs: 10, scale: 1.0, alpha: 1 }),
        makeItem({
          id: 2202,
          tier: 'crit',
          text: '420',
          x: 280,
          y: 340,
          originX: 250,
          originY: 370,
          slashAlpha: 0.95,
          scale: 1.1,
          alpha: 1,
        }),
      ];
      const frame3Items = [
        makeItem({
          id: 2203,
          tier: 'crit',
          text: '888',
          x: 290,
          y: 330,
          originX: 250,
          originY: 370,
          slashAlpha: 0.95,
          scale: 1.1,
          alpha: 1,
        }),
      ];
      const frame4Items = [
        makeItem({
          id: 2204,
          tier: 'crit',
          text: '999',
          x: 290,
          y: 330,
          originX: 250,
          originY: 370,
          slashAlpha: 0.95,
          scale: 1.1,
          alpha: 1,
        }),
      ];

      const frames: ReadonlyArray<{
        label: string;
        items: DamageNumberItem[];
        slashes: PendingImpactSlash[];
        flash: number;
        dtMs: number;
        expectBaseTris: number;
      }> = [
        // Frame 1: no-guide slash (2 dark + 2 bright + 2 spark = 6 segments = 12 tris) + normal baseline (2 segments = 4 tris) = 16 tris
        { label: 'f1_noGuide_flashOn', items: frame1Items, slashes: frame1Slashes, flash: 1, dtMs: 16, expectBaseTris: 16 },
        // Frame 2: dt=100 < 340ms -> both fresh crit slash & fresh normal baseline throttled -> 0 base tris
        { label: 'f2_throttled', items: frame2Items, slashes: [], flash: 0.45, dtMs: 100, expectBaseTris: 0 },
        // Frame 3: dt=400 >= 340ms -> refractory recovered; crit item slash (with guide, flash=0 suppresses 2 spark cores = -4 tris => 6 segs = 12 tris)
        { label: 'f3_critSlash_flashOff', items: frame3Items, slashes: [], flash: 0, dtMs: 400, expectBaseTris: 12 },
        // Frame 4: dt=400 >= 340ms -> refractory recovered; identical crit item slash at flash=1 adds 2 spark cores (+4 tris => 8 segs = 16 tris)
        { label: 'f4_critSlash_flashOn', items: frame4Items, slashes: [], flash: 1, dtMs: 400, expectBaseTris: 16 },
      ];

      for (const fr of frames) {
        resetDirectTelemetry(false);
        fastNoRect.renderer.render(fr.items, fr.slashes, fr.flash, fr.dtMs);
        const directTris = directTelemetry.quadTris + directTelemetry.fanTris;
        const fBaseStats = getFastWebGLGraphicsBatchStats(fastNoRect.baseGfx)!;
        const fCritStats = getFastWebGLGraphicsBatchStats(fastNoRect.critGfx)!;
        expect(fBaseStats.triCount, `${fr.label}: exact baseGfx triCount`).toBe(fr.expectBaseTris);
        expect(directTris, `${fr.label}: 100% direct`).toBe(
          fBaseStats.triCount + fCritStats.triCount,
        );

        resetDirectTelemetry(false);
        refNoRect.renderer.render(fr.items, fr.slashes, fr.flash, fr.dtMs);
        if (fBaseStats.triCount + fCritStats.triCount > 0) {
          expect(
            refNoRect.baseCounters.fillTriangleWrapperCalls +
              refNoRect.critCounters.fillTriangleWrapperCalls,
          ).toBeGreaterThan(0);
        }

        for (const layer of [0, 1] as const) {
          const fSnap = fastNoRect.renderLayerAndCollect(layer);
          const rSnap = refNoRect.renderLayerAndCollect(layer);
          expect(fSnap.vertexCount).toBe(rSnap.vertexCount);
          expect(Array.from(fSnap.u32)).toEqual(Array.from(rSnap.u32));
          expect(Array.from(fSnap.f32)).toEqual(Array.from(rSnap.f32));
        }
      }

      // 2B. Direct drawCritBackdrop pass="both" vs split ("backing" + "foreground") across all 3 interiorScale regimes
      for (const testAlpha of [1.0, 0.75, 0.7, 0.65, 0.45] as const) {
        const crit = makeItem({
          id: 500 + Math.round(testAlpha * 100),
          text: '777',
          damage: 777,
          tier: 'crit',
          x: 265,
          y: 350,
          originX: 245,
          originY: 380,
          alpha: testAlpha,
          scale: 1.15,
          tiltRad: -0.12,
          slashAlpha: 0,
          fontSizePx: 28,
          ageMs: 20,
          lifetimeMs: 720,
          color: PALETTE.damageNumber.crit,
          strokeColor: PALETTE.damageNumber.critStroke,
        });

        const hBoth = createWebGLDamageHarness();
        const hSplit = createWebGLDamageHarness();
        const hRefBoth = createWebGLDamageHarness({ forceFillTriangleFallback: true });
        try {
          // Initialize badge slots via a primer render, then compare direct drawCritBackdrop pass="both" vs split
          hBoth.renderer.render([crit], [], 1, 0);
          hSplit.renderer.render([crit], [], 1, 0);
          hRefBoth.renderer.render([crit], [], 1, 0);

          const bothInt = hBoth.renderer as unknown as {
            critBadges: unknown[];
            drawCritBackdrop: (
              item: DamageNumberItem,
              fontSizePx: number,
              cx: number,
              cy: number,
              scale: number,
              alpha: number,
              tiltRad: number,
              badge: unknown,
              outText: { x: number; y: number },
              pass?: 'both' | 'backing' | 'foreground',
            ) => void;
          };
          const refInt = hRefBoth.renderer as unknown as typeof bothInt;

          hBoth.critGfx.clear();
          hRefBoth.critGfx.clear();
          resetDirectTelemetry(false);
          bothInt.drawCritBackdrop(
            crit,
            28,
            crit.x,
            crit.y,
            crit.scale,
            testAlpha,
            crit.tiltRad,
            bothInt.critBadges[0],
            { x: 0, y: 0 },
            'both',
          );
          const bothDirectTris = directTelemetry.quadTris + directTelemetry.fanTris;
          const bothStats = getFastWebGLGraphicsBatchStats(hBoth.critGfx)!;
          expect(bothDirectTris, `alpha=${testAlpha} pass=both 100% direct`).toBe(bothStats.triCount);

          refInt.drawCritBackdrop(
            crit,
            28,
            crit.x,
            crit.y,
            crit.scale,
            testAlpha,
            crit.tiltRad,
            refInt.critBadges[0],
            { x: 0, y: 0 },
            'both',
          );

          const snapBoth = hBoth.renderLayerAndCollect(1);
          const snapSplit = hSplit.renderLayerAndCollect(1);
          const snapRefBoth = hRefBoth.renderLayerAndCollect(1);

          expect(Array.from(snapBoth.u32), `alpha=${testAlpha} both===ref u32`).toEqual(
            Array.from(snapRefBoth.u32),
          );
          expect(Array.from(snapBoth.f32), `alpha=${testAlpha} both===ref f32`).toEqual(
            Array.from(snapRefBoth.f32),
          );
          expect(Array.from(snapSplit.u32), `alpha=${testAlpha} split===both u32`).toEqual(
            Array.from(snapBoth.u32),
          );
          expect(Array.from(snapSplit.f32), `alpha=${testAlpha} split===both f32`).toEqual(
            Array.from(snapBoth.f32),
          );
        } finally {
          hBoth.destroy();
          hSplit.destroy();
          hRefBoth.destroy();
        }
      }
    } finally {
      fastNoRect.destroy();
      refNoRect.destroy();
    }
  });

  it('3. Coordinate/area/overflow safety: preserves 65536..1_000_000 legacy fallback parity, rejects >1_000_000/non-finite/sub-epsilon/f32-collapse with 0 orphan styles & 0 degenerate tris, and verifies real vertexCapacity multi-flush & shader-mismatch fallback', () => {
    // 3A. Large-world coordinates (65_499, 65_530, 70_000 <= 1_000_000) MUST render complete shapes via legacyCmds with WebGL/Canvas2D parity & consistent badge visibility;
    //     extreme (> 1_000_000), non-finite, scale<=0 & Float32-collapse scales MUST fail closed cleanly!
    const fastH = createWebGLDamageHarness();
    const refH = createWebGLDamageHarness({ forceFillTriangleFallback: true });
    const c2dH = createCanvas2DDamageHarness();

    try {
      // 3A-1. x = 70_000 (inside MAX_DAMAGE_COORD_PX=1_000_000, outside fast-batch 65_536):
      //       MUST emit full crit plate/border/tab via real fastGraphicsBatch legacyCmds (not dropped, no orphan '暴击' badge!)
      const farValidCrit = makeItem({
        id: 701,
        tier: 'crit',
        text: '999',
        x: 70_000,
        y: 300,
        fontSizePx: 26,
        scale: 1,
        alpha: 1,
        tiltRad: 0,
        slashAlpha: 0,
      });
      fastH.renderer.render([farValidCrit], [], 1, 16);
      refH.renderer.render([farValidCrit], [], 1, 16);
      c2dH.renderer.render([farValidCrit], [], 1, 16);
      const farCritSnap = fastH.renderLayerAndCollect(1);
      const farRefSnap = refH.renderLayerAndCollect(1);
      expect(
        farCritSnap.materializedLegacyCmds.length,
        'x=70_000 crit must fall back cleanly to fastGraphicsBatch legacyCmds (never silently dropped)',
      ).toBeGreaterThan(0);
      expect(farCritSnap.materializedLegacyCmds).toEqual(farRefSnap.materializedLegacyCmds);
      expect(c2dH.critStats.fillPathCalls, 'x=70_000 Canvas2D crit emits full plates/tab').toBeGreaterThanOrEqual(4);
      expect(c2dH.critStats.strokePathCalls, 'x=70_000 Canvas2D crit emits gold border').toBeGreaterThanOrEqual(1);
      expect(c2dH.critStats.hasOutOfBounds).toBe(false);

      // 3A-2. x = 65_499 & x = 65_530 (straddling 65_536 fast-batch threshold):
      //       WebGL must emit ALL 44 crit triangles (including all 8/8 gold border edges & outer contour), zero partial tearing!
      for (const bx of [65_499, 65_530] as const) {
        fastH.baseGfx.clear();
        fastH.critGfx.clear();
        refH.baseGfx.clear();
        refH.critGfx.clear();
        c2dH.critStats.fillPathCalls = 0;
        c2dH.critStats.strokePathCalls = 0;
        const borderCrit = makeItem({
          id: bx,
          tier: 'crit',
          text: '999',
          x: bx,
          y: 300,
          fontSizePx: 26,
          scale: 1,
          alpha: 1,
          tiltRad: 0,
          slashAlpha: 0,
        });
        fastH.renderer.render([borderCrit], [], 1, 16);
        refH.renderer.render([borderCrit], [], 1, 16);
        c2dH.renderer.render([borderCrit], [], 1, 16);
        const fSnap = fastH.renderLayerAndCollect(1);
        const rSnap = refH.renderLayerAndCollect(1);
        // Count total triangles across fast vertex buffer + materialized legacy CMD_FILL_TRIANGLE
        const countLegacyTris = (cmds: Array<number | boolean>): number => {
          let tris = 0;
          let idx = 0;
          while (idx < cmds.length) {
            const cmd = cmds[idx];
            if (cmd === CMD_FILL_TRIANGLE) {
              tris += 1;
              idx += 7;
            } else if (cmd === CMD_FILL_STYLE) {
              idx += 3;
            } else if (cmd === CMD_LINE_STYLE) {
              idx += 4;
            } else {
              idx += 1;
            }
          }
          return tris;
        };
        const totalFastTris = fSnap.vertexCount / 3 + countLegacyTris(fSnap.materializedLegacyCmds);
        const totalRefTris = rSnap.vertexCount / 3 + countLegacyTris(rSnap.materializedLegacyCmds);
        expect(totalFastTris, `x=${bx}: complete 44 crit tris (all 8/8 gold border edges + outer contour)`).toBe(44);
        expect(totalFastTris).toBe(totalRefTris);
        expect(c2dH.critStats.strokePathCalls, `x=${bx}: Canvas2D emits full gold border + gleams`).toBeGreaterThanOrEqual(4);
      }

      // Primer to ensure badge slot exists for direct internal hostile calls
      const validCrit = makeItem({ id: 1, tier: 'crit', text: '100', x: 250, y: 300, alpha: 1 });
      fastH.renderer.render([validCrit], [], 1, 0);
      refH.renderer.render([validCrit], [], 1, 0);
      c2dH.renderer.render([validCrit], [], 1, 0);

      // Strictly out-of-world (> 1_000_000) / non-finite / zero-scale / zero-area direct calls MUST emit 0 tris, 0 orphan styles, AND never show/corrupt badgeObj
      const assertZeroOrphanOnHostile = (
        label: string,
        invoke: (r: PhaserDamageNumberRenderer) => void,
      ) => {
        fastH.baseGfx.clear();
        fastH.critGfx.clear();
        refH.baseGfx.clear();
        refH.critGfx.clear();
        fastH.resetCounters();
        refH.resetCounters();
        c2dH.baseStats.fillStyleCalls = 0;
        c2dH.baseStats.lineStyleCalls = 0;
        c2dH.critStats.fillStyleCalls = 0;
        c2dH.critStats.lineStyleCalls = 0;

        expect(() => invoke(fastH.renderer)).not.toThrow();
        expect(() => invoke(refH.renderer)).not.toThrow();
        expect(() => invoke(c2dH.renderer)).not.toThrow();

        expect(getFastWebGLGraphicsBatchStats(fastH.baseGfx)!.triCount, `${label}: fast base 0 tris`).toBe(0);
        expect(getFastWebGLGraphicsBatchStats(fastH.critGfx)!.triCount, `${label}: fast crit 0 tris`).toBe(0);
        expect(getFastWebGLGraphicsBatchStats(fastH.baseGfx)!.hasLegacySeg, `${label}: fast base 0 legacy spill`).toBe(false);
        expect(getFastWebGLGraphicsBatchStats(fastH.critGfx)!.hasLegacySeg, `${label}: fast crit 0 legacy spill`).toBe(false);
        expect(getFastWebGLGraphicsBatchStats(refH.baseGfx)!.triCount, `${label}: ref base 0 tris`).toBe(0);
        expect(getFastWebGLGraphicsBatchStats(refH.critGfx)!.triCount, `${label}: ref crit 0 tris`).toBe(0);
        expect(fastH.baseCounters.fillStyleCalls, `${label}: fast base 0 orphan fillStyle`).toBe(0);
        expect(fastH.critCounters.fillStyleCalls, `${label}: fast crit 0 orphan fillStyle`).toBe(0);
        expect(refH.baseCounters.fillStyleCalls, `${label}: ref base 0 orphan fillStyle`).toBe(0);
        expect(refH.critCounters.fillStyleCalls, `${label}: ref crit 0 orphan fillStyle`).toBe(0);
        expect(c2dH.baseStats.fillStyleCalls + c2dH.baseStats.lineStyleCalls, `${label}: c2d base 0 orphan styles`).toBe(0);
        expect(c2dH.critStats.fillStyleCalls + c2dH.critStats.lineStyleCalls, `${label}: c2d crit 0 orphan styles`).toBe(0);
      };

      interface InternalBadgeSlot {
        visible: boolean;
        obj: { x: number; y: number; scale: number; alpha: number; visible: boolean };
      }

      interface InternalDrawApi {
        critBadges: InternalBadgeSlot[];
        drawCritBackdrop: (
          item: DamageNumberItem,
          fontSizePx: number,
          cx: number,
          cy: number,
          scale: number,
          alpha: number,
          tiltRad: number,
          badge: unknown,
          outText: { x: number; y: number },
          pass?: 'both' | 'backing' | 'foreground',
        ) => void;
        drawArmoredAccent: (
          textLen: number,
          fontSizePx: number,
          cx: number,
          cy: number,
          scale: number,
          alpha: number,
          pass?: 'both' | 'backing' | 'foreground',
        ) => void;
        drawNormalBaseline: (
          textLen: number,
          fontSizePx: number,
          ageMs: number,
          cx: number,
          cy: number,
          scale: number,
          alpha: number,
          pass?: 'both' | 'backing' | 'foreground',
        ) => void;
        drawCritImpactSlash: (
          ox: number,
          oy: number,
          cx: number,
          cy: number,
          slashAlpha: number,
          flashIntensity?: number,
          pass?: 'both' | 'backing' | 'foreground',
        ) => void;
      }

      const hostileCases: ReadonlyArray<{
        readonly label: string;
        readonly cx: number;
        readonly cy: number;
        readonly scale: number;
        readonly alpha: number;
        readonly tilt: number;
        readonly critOnly?: boolean;
        readonly skipImpactSlash?: boolean;
      }> = [
        { label: 'over1M', cx: 1_500_000, cy: 300, scale: 1, alpha: 1, tilt: 0 },
        { label: 'underNeg1M', cx: -1_500_000, cy: 300, scale: 1, alpha: 0.7, tilt: 0 },
        { label: 'over1MY', cx: 250, cy: 1_500_000, scale: 1, alpha: 0.5, tilt: 0 },
        { label: 'extreme1e308', cx: 1e308, cy: 300, scale: 1, alpha: 1, tilt: 0 },
        { label: 'NaN_cx', cx: Number.NaN, cy: 300, scale: 1, alpha: 1, tilt: 0 },
        { label: 'Inf_cy', cx: 250, cy: Number.POSITIVE_INFINITY, scale: 1, alpha: 1, tilt: 0 },
        { label: 'NegInf_tilt', cx: 250, cy: 300, scale: 1, alpha: 1, tilt: Number.NEGATIVE_INFINITY, critOnly: true },
        { label: 'NaN_tilt', cx: 250, cy: 300, scale: 1, alpha: 0.7, tilt: Number.NaN, critOnly: true },
        { label: 'zeroScale', cx: 250, cy: 300, scale: 0, alpha: 1, tilt: 0, skipImpactSlash: true },
        { label: 'negScale', cx: 250, cy: 300, scale: -1, alpha: 0.7, tilt: 0, skipImpactSlash: true },
        { label: 'tinyZeroAreaScale', cx: 250, cy: 300, scale: 1e-9, alpha: 1, tilt: 0, skipImpactSlash: true },
        { label: 'zeroAlpha', cx: 250, cy: 300, scale: 1, alpha: 0, tilt: 0 },
        { label: 'NaN_alpha', cx: 250, cy: 300, scale: 1, alpha: Number.NaN, tilt: 0 },
      ];

      for (const tc of hostileCases) {
        assertZeroOrphanOnHostile(tc.label, (r) => {
          const api = r as unknown as InternalDrawApi;
          const badge = api.critBadges[0]!;
          api.drawCritBackdrop(
            validCrit,
            28,
            tc.cx,
            tc.cy,
            tc.scale,
            tc.alpha,
            tc.tilt,
            badge,
            { x: 0, y: 0 },
            'both',
          );
          expect(badge.visible, `${tc.label}: badgeSlot hidden on hostile drawCritBackdrop`).toBe(false);
          expect(badge.obj.visible, `${tc.label}: badgeObj hidden on hostile drawCritBackdrop`).toBe(false);
          expect(Number.isFinite(badge.obj.x) && Number.isFinite(badge.obj.y), `${tc.label}: badgeObj coords finite`).toBe(true);
          expect(badge.obj.scale, `${tc.label}: badgeObj scale non-negative`).toBeGreaterThanOrEqual(0);
          if (!tc.critOnly) {
            api.drawArmoredAccent(3, 20, tc.cx, tc.cy, tc.scale, tc.alpha, 'both');
            api.drawNormalBaseline(3, 26, 20, tc.cx, tc.cy, tc.scale, tc.alpha, 'both');
            if (!tc.skipImpactSlash) {
              api.drawCritImpactSlash(tc.cx, tc.cy, tc.cx + 20, tc.cy + 20, tc.alpha, 1, 'both');
            }
          }
        });
      }

      // 3A-3. Audit R27 #2: factor-of-2 area guard, Float32 ULP collapse in drawNormalBaseline/tryEmitThickSegment/innerProjScratch
      const noRectH = createWebGLDamageHarness({ omitFillRect: true });
      try {
        const fastApi = fastH.renderer as unknown as InternalDrawApi;
        const noRectApi = noRectH.renderer as unknown as InternalDrawApi;
        const subPixelChecks: ReadonlyArray<{ label: string; run: () => void; h: ReturnType<typeof createWebGLDamageHarness> }> = [
          {
            label: 'armored_scale_1e-4',
            h: fastH,
            run: () => fastApi.drawArmoredAccent(3, 20, 250, 300, 1e-4, 1, 'both'),
          },
          {
            label: 'baseline_fillRect_f32_collapse_1e-7',
            h: fastH,
            run: () => fastApi.drawNormalBaseline(3, 26, 20, 250, 300, 1e-7, 1, 'both'),
          },
          {
            label: 'baseline_thickSeg_f32_collapse_2e-6_at_2000',
            h: noRectH,
            run: () => noRectApi.drawNormalBaseline(3, 26, 20, 2000, 300, 2e-6, 1, 'both'),
          },
          {
            label: 'crit_hollow_f32_collapse_0.001_at_60000',
            h: fastH,
            run: () =>
              fastApi.drawCritBackdrop(
                validCrit,
                28,
                60_000,
                300,
                0.001,
                0.7,
                0,
                fastApi.critBadges[0]!,
                { x: 0, y: 0 },
                'both',
              ),
          },
        ];

        for (const sp of subPixelChecks) {
          sp.h.baseGfx.clear();
          sp.h.critGfx.clear();
          sp.h.resetCounters();
          sp.run();
          expect(getFastWebGLGraphicsBatchStats(sp.h.baseGfx)!.hasLegacySeg, `${sp.label}: base hasLegacySeg=false`).toBe(false);
          expect(getFastWebGLGraphicsBatchStats(sp.h.critGfx)!.hasLegacySeg, `${sp.label}: crit hasLegacySeg=false`).toBe(false);
          const bSnap = sp.h.renderLayerAndCollect(0);
          const cSnap = sp.h.renderLayerAndCollect(1);
          assertCapturedVerticesValid(`${sp.label}:base`, bSnap);
          assertCapturedVerticesValid(`${sp.label}:crit`, cSnap);
          if (bSnap.vertexCount === 0) {
            expect(sp.h.baseCounters.fillStyleCalls, `${sp.label}: 0 orphan base fillStyle`).toBe(0);
          }
          if (cSnap.vertexCount === 0) {
            expect(sp.h.critCounters.fillStyleCalls, `${sp.label}: 0 orphan crit fillStyle`).toBe(0);
          }
        }
      } finally {
        noRectH.destroy();
      }

      // 3A-4. Audit R27-R2 #1 [P1] & #2 [P2]:
      //   - Pass-1/Pass-2 survival alignment: active crit moving to x=1_500_000 or NaN on Frame 2 releases & hides BOTH mainText and critBadge
      //   - Out-of-world pendingSlash (originX=1_500_000) does NOT burn 340ms refractory cooldown before drawCritImpactSlash drops it
      for (const badX of [1_500_000, Number.NaN] as const) {
        const transH = createWebGLDamageHarness();
        try {
          const tApi = transH.renderer as unknown as {
            mainTexts: Array<{ visible: boolean; obj: { visible: boolean } }>;
            critBadges: Array<{ visible: boolean; obj: { visible: boolean } }>;
          };
          transH.renderer.render(
            [makeItem({ id: 8801, tier: 'crit', text: '999', x: 250, y: 300, alpha: 1, slashAlpha: 0 })],
            [],
            1,
            16,
          );
          expect(tApi.mainTexts[0]!.visible).toBe(true);
          expect(tApi.critBadges[0]!.visible).toBe(true);
          transH.renderer.render(
            [makeItem({ id: 8801, tier: 'crit', text: '999', x: badX, y: 300, alpha: 1, slashAlpha: 0 })],
            [],
            1,
            16,
          );
          expect(tApi.mainTexts[0]!.visible, `badX=${badX}: mainText hidden & released`).toBe(false);
          expect(tApi.mainTexts[0]!.obj.visible, `badX=${badX}: mainText obj hidden`).toBe(false);
          expect(tApi.critBadges[0]!.visible, `badX=${badX}: critBadge hidden & released`).toBe(false);
          expect(tApi.critBadges[0]!.obj.visible, `badX=${badX}: critBadge obj hidden`).toBe(false);
        } finally {
          transH.destroy();
        }
      }

      const slashCdH = createWebGLDamageHarness();
      try {
        slashCdH.renderer.render(
          [],
          [
            { id: 9901, originX: 1_500_000, originY: 300, targetX: 1_500_020, targetY: 300, alpha: 1 },
            { id: 9902, originX: 220, originY: 310, targetX: 260, targetY: 270, alpha: 1 },
          ],
          1,
          16,
        );
        expect(
          getFastWebGLGraphicsBatchStats(slashCdH.baseGfx)!.triCount,
          'out-of-world pendingSlash must NOT burn 340ms cooldown and starve valid slash 9902 (16 tris)',
        ).toBe(16);
      } finally {
        slashCdH.destroy();
      }
    } finally {
      fastH.destroy();
      refH.destroy();
      c2dH.destroy();
    }

    // 3B. Real tight vertexCapacity multi-flush, real shader-mismatch materialization, direct rejection & canvas-transform fallback
    const { items, pendingSlashes } = buildRealisticDenseCombatFrame();
    const normalH = createWebGLDamageHarness();
    const tightCapH = createWebGLDamageHarness({ vertexCapacity: 96 });
    const shaderMismatchH = createWebGLDamageHarness();
    const rejectedH = createWebGLDamageHarness();
    const legacyFallbackH = createWebGLDamageHarness();
    try {
      resetDirectTelemetry(false);
      normalH.renderer.render(items, pendingSlashes, 1, 16);

      // 3B-1. Real multi-flush under tight vertexCapacity=96 matches full-buffer f32/u32 bit-for-bit
      tightCapH.renderer.render(items, pendingSlashes, 1, 16);
      for (const layer of [0, 1] as const) {
        const normalSnap = normalH.renderLayerAndCollect(layer);
        const tightSnap = tightCapH.renderLayerAndCollect(layer);
        expect(tightSnap.vertexCount, `tightCap layer ${layer}: exact vertexCount`).toBe(normalSnap.vertexCount);
        expect(Array.from(tightSnap.u32)).toEqual(Array.from(normalSnap.u32));
        expect(Array.from(tightSnap.f32)).toEqual(Array.from(normalSnap.f32));
      }

      // 3B-2. Real shader-mismatch fallback (vertexComponentCount=6 !== 7) materializes legacyCmds without crashing
      shaderMismatchH.pipeline.currentShader.vertexComponentCount = 6;
      shaderMismatchH.renderer.render(items, pendingSlashes, 1, 16);
      for (const layer of [0, 1] as const) {
        const mmSnap = shaderMismatchH.renderLayerAndCollect(layer);
        expect(mmSnap.vertexCount, `shaderMismatch layer ${layer}: 0 fast vertices`).toBe(0);
        expect(
          mmSnap.materializedLegacyCmds.length,
          `shaderMismatch layer ${layer}: materialized legacy commands`,
        ).toBeGreaterThan(0);
      }

      // 3B-3. Simulate direct-batch rejection so every quad/fan returns false and falls back to g.fillTriangle(...)
      resetDirectTelemetry(true);
      rejectedH.renderer.render(items, pendingSlashes, 1, 16);
      expect(directTelemetry.quadMisses).toBeGreaterThan(0);
      expect(directTelemetry.fanMisses).toBeGreaterThan(0);
      expect(directTelemetry.quadHits + directTelemetry.fanHits).toBe(0);
      resetDirectTelemetry(false);

      // Vertex output MUST match fast-batch bit-for-bit despite 100% fallback!
      for (const layer of [0, 1] as const) {
        const normalSnap = normalH.renderLayerAndCollect(layer);
        const rejSnap = rejectedH.renderLayerAndCollect(layer);
        expect(rejSnap.vertexCount).toBe(normalSnap.vertexCount);
        expect(Array.from(rejSnap.u32)).toEqual(Array.from(normalSnap.u32));
        expect(Array.from(rejSnap.f32)).toEqual(Array.from(normalSnap.f32));
      }

      // Trigger canvas-transform legacy commandBuffer mode via save() on both layers -> forces legacy command-buffer fallback
      const origClearBase = legacyFallbackH.baseGfx.clear;
      legacyFallbackH.baseGfx.clear = function clearWithTransform() {
        origClearBase.call(legacyFallbackH.baseGfx);
        legacyFallbackH.baseGfx.save();
        return legacyFallbackH.baseGfx;
      };
      const origClearCrit = legacyFallbackH.critGfx.clear;
      legacyFallbackH.critGfx.clear = function clearWithTransform() {
        origClearCrit.call(legacyFallbackH.critGfx);
        legacyFallbackH.critGfx.save();
        return legacyFallbackH.critGfx;
      };

      resetDirectTelemetry(false);
      legacyFallbackH.renderer.render(items, pendingSlashes, 1, 16);
      // Direct emitters saw !canFastWrite and cleanly declined -> every triangle materialized in legacy command buffer
      expect(directTelemetry.quadHits + directTelemetry.fanHits).toBe(0);
      expect(directTelemetry.quadMisses).toBeGreaterThan(0);
      expect(directTelemetry.fanMisses).toBeGreaterThan(0);

      const legacyBaseSnap = legacyFallbackH.renderLayerAndCollect(0);
      const legacyCritSnap = legacyFallbackH.renderLayerAndCollect(1);
      const countMaterializedTris = (cmds: readonly (number | boolean)[]) => {
        let tris = 0;
        let rects = 0;
        for (let i = 0; i < cmds.length; ) {
          const op = cmds[i];
          if (op === CMD_FILL_TRIANGLE) {
            tris += 1;
            i += 7;
          } else if (op === CMD_FILL_RECT) {
            rects += 1;
            i += 5;
          } else if (op === CMD_FILL_STYLE) {
            i += 3;
          } else if (op === CMD_LINE_STYLE) {
            i += 4;
          } else {
            i += 1;
          }
        }
        return { tris, rects };
      };
      const baseMat = countMaterializedTris(legacyBaseSnap.materializedLegacyCmds);
      const critMat = countMaterializedTris(legacyCritSnap.materializedLegacyCmds);
      expect(baseMat.tris + baseMat.rects * 2).toBe(52);
      expect(critMat.tris).toBe(300);
    } finally {
      resetDirectTelemetry(false);
      normalH.destroy();
      tightCapH.destroy();
      shaderMismatchH.destroy();
      rejectedH.destroy();
      legacyFallbackH.destroy();
    }
  });

  it('4. Canvas2D parity (fillPath/strokePath untouched, bbox & palette alignment, hollow fade contract) and partial/null Graphics safety (0 throws, 0 orphan fillStyle/lineStyle)', () => {
    const { items, pendingSlashes } = buildRealisticDenseCombatFrame();
    const wglH = createWebGLDamageHarness();
    const c2dH = createCanvas2DDamageHarness();

    try {
      wglH.renderer.render(items, pendingSlashes, 1, 16);
      c2dH.renderer.render(items, pendingSlashes, 1, 16);

      // Canvas2D exercises fillPath, strokePath, and fillRect with 0 non-finite / out-of-bounds coords
      expect(c2dH.baseStats.hasNonFinite).toBe(false);
      expect(c2dH.baseStats.hasOutOfBounds).toBe(false);
      expect(c2dH.critStats.hasNonFinite).toBe(false);
      expect(c2dH.critStats.hasOutOfBounds).toBe(false);
      expect(c2dH.baseStats.strokePathCalls).toBeGreaterThan(0);
      expect(c2dH.baseStats.fillRectCalls).toBe(2);
      expect(c2dH.critStats.fillPathCalls).toBeGreaterThan(0);
      expect(c2dH.critStats.strokePathCalls).toBeGreaterThan(0);

      // Palette parity across WebGL and Canvas2D
      expect(c2dH.baseStats.strokeColors.has(COLOR_STROKE)).toBe(true);
      expect(c2dH.baseStats.strokeColors.has(COLOR_ARMORED_TICK)).toBe(true);
      expect(c2dH.baseStats.fillColors.has(COLOR_NORMAL_FILL)).toBe(true);
      expect(c2dH.critStats.fillColors.has(COLOR_STROKE)).toBe(true);
      expect(c2dH.critStats.fillColors.has(COLOR_CRIT_PLATE_BG)).toBe(true);
      expect(c2dH.critStats.fillColors.has(COLOR_CRIT_ACCENT)).toBe(true);
      expect(c2dH.critStats.strokeColors.has(COLOR_CRIT_GOLD)).toBe(true);

      // Crit bbox alignment between WebGL & Canvas2D (within stroke half-width tolerance)
      const wglCritSnap = wglH.renderLayerAndCollect(1);
      const wglCritBBox = computeCapturedBBox(wglCritSnap);
      expect(Math.abs(c2dH.critStats.minX - wglCritBBox.minX)).toBeLessThan(6);
      expect(Math.abs(c2dH.critStats.maxX - wglCritBBox.maxX)).toBeLessThan(6);
      expect(Math.abs(c2dH.critStats.minY - wglCritBBox.minY)).toBeLessThan(6);
      expect(Math.abs(c2dH.critStats.maxY - wglCritBBox.maxY)).toBeLessThan(6);

      // Hollow crit (alpha <= 0.65) Canvas2D parity: 0 muddy #120D0A plate fillPath, perimeter strokePath emitted
      const hollowC2D = createCanvas2DDamageHarness();
      try {
        hollowC2D.renderer.render(
          [
            makeItem({
              id: 801,
              tier: 'crit',
              text: '250',
              x: 270,
              y: 350,
              alpha: 0.5,
              ageMs: 20,
              lifetimeMs: 720,
            }),
          ],
          [],
          1,
          16,
        );
        expect(hollowC2D.critStats.fillColors.has(COLOR_CRIT_PLATE_BG)).toBe(false);
        expect(hollowC2D.critStats.strokeColors.has(COLOR_STROKE)).toBe(true);
        expect(hollowC2D.critStats.strokeColors.has(COLOR_CRIT_GOLD)).toBe(true);
        expect(hollowC2D.critStats.strokePathCalls).toBeGreaterThanOrEqual(2);
      } finally {
        hollowC2D.destroy();
      }
    } finally {
      wglH.destroy();
      c2dH.destroy();
    }

    // Partial & null Graphics safety: ZERO throws, ZERO orphan fillStyle/lineStyle, ZERO unstyled fillTriangle
    const partialCounters = {
      fillStyle: 0,
      lineStyle: 0,
      fillTriangle: 0,
      fillRect: 0,
    };

    const partialSpecs: ReadonlyArray<() => unknown> = [
      () => null,
      () => undefined,
      () => ({}),
      () => ({
        clear() {},
        fillStyle() {
          partialCounters.fillStyle += 1;
        },
      }),
      () => ({
        clear() {},
        fillStyle() {
          partialCounters.fillStyle += 1;
        },
        lineStyle() {
          partialCounters.lineStyle += 1;
        },
        beginPath() {},
        moveTo() {},
        lineTo() {},
      }),
      () => ({
        clear() {},
        fillTriangle() {
          partialCounters.fillTriangle += 1;
        },
        fillRect() {
          partialCounters.fillRect += 1;
        },
      }),
    ];

    for (const makePartialGfx of partialSpecs) {
      const partialScene = {
        game: { renderer: { type: PHASER_WEBGL_TYPE } },
        add: {
          graphics: makePartialGfx,
          text: createTextStub,
        },
      } as unknown as Phaser.Scene;
      const dmg = new PhaserDamageNumberRenderer(partialScene, 16, 2);
      expect(() => dmg.render(items, pendingSlashes, 1, 16)).not.toThrow();
      expect(() => dmg.clear()).not.toThrow();
      expect(() => dmg.destroy()).not.toThrow();
    }

    expect(partialCounters.fillStyle, 'partial/null Graphics emitted 0 orphan fillStyle').toBe(0);
    expect(partialCounters.lineStyle, 'partial/null Graphics emitted 0 orphan lineStyle').toBe(0);
    expect(partialCounters.fillTriangle, 'fillStyle-less Graphics emitted 0 fillTriangle').toBe(0);
    expect(partialCounters.fillRect, 'fillStyle-less Graphics emitted 0 fillRect').toBe(0);
  });

  it('5. Zero-GC hot-path hygiene: pre-allocated Float64Array scratch buffers and zero per-frame allocations across geometry helpers', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/phaserDamageNumbers.ts'), 'utf8');
    expect(src).toContain('tryFillQuadFastBatch');
    expect(src).toContain('tryFillConvexPolyFanFastBatch');
    expect(src).toMatch(/FAN_PROJ_SCRATCH\s*=\s*new\s+Float64Array\(16\)/);
    expect(src).toMatch(/projScratch\s*=\s*new\s+Float64Array\(16\)/);
    expect(src).toMatch(/innerProjScratch\s*=\s*new\s+Float64Array\(16\)/);

    for (const sig of [
      'function projectLocalRing(',
      'function fillProjectedConvexPoly(',
      'function fillFlatPolyFan(',
      'function strokeFlatPoly(',
      'function tryEmitThickSegment(',
      'function fillThickSegment(',
      'private drawCritBackdrop(',
      'private drawArmoredAccent(',
      'private drawNormalBaseline(',
      'private drawCritImpactSlash(',
    ]) {
      const body = extractFunctionBody(src, sig);
      expect(body, `${sig}: zero constructor allocations`).not.toMatch(/\bnew\s+[A-Za-z_$]/);
      expect(body, `${sig}: zero closure allocations`).not.toContain('=>');
      expect(body, `${sig}: zero array literals`).not.toMatch(/[=:(,]\s*\[/);
    }
  });
});
