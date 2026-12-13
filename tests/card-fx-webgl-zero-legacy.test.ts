import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ARCHETYPE_VISUAL_STYLES,
  BATCH4A_CARD_EMBLEM_IDS,
  BATCH4B_CARD_EMBLEM_IDS,
  CARD_SURFACE_COLORS,
  RARITY_VISUAL_STYLES,
  VISUAL_CARD_ARCHETYPES,
  VISUAL_CARD_RARITIES,
  drawArcChainBolt,
  drawArchetypeVectorIcon,
  drawAsherExpansionMarkers,
  drawBatch4aCardEmblem,
  drawBatch4bCardEmblem,
  drawBulwarkSlamRing,
  drawCapacitorStrikeBolt,
  drawChokeBoreFocusCones,
  drawClusterCinderletMine,
  drawConcussionShockRing,
  drawCryoInversionHalo,
  drawElectricFilament,
  drawEmberDetonationBurst,
  drawEmergencyBulkheadShutter,
  drawExpansionCombatPipStrip,
  drawFilamentSpawnPulse,
  drawFuelAirDetonation,
  drawFurnaceOverpressureBlast,
  drawGravityBarricadeBlast,
  drawGravityBarricadeUnit,
  drawGuardrailBankshotSpark,
  drawKilnDraftWindOverlay,
  drawMiteredPolylineFast,
  drawPainShackleTether,
  drawQuenchCryoCone,
  drawRailCorridorTracks,
  drawResonanceCraterFx,
  drawShatterBreachCone,
  drawShredResonanceArc,
  drawSlagBleedHeatBand,
  drawSlagContagionLinkBurst,
  drawSlagMineStake,
  drawSlagPlateBarrierCue,
  drawTerminalExecutionSlash,
  drawThermalShieldCapacitorPulse,
  drawThermalSinkTower,
  drawTrenchBaffleSpikePulse,
  drawUpgradeCardChrome,
  drawVacuumSlipstreamLane,
  drawVolatileAshfallBlast,
  drawVolatileAshfallShellCue,
  drawWeldDroneUnit,
  drawWorldDeployable,
  fillPolyDisk,
  strokePolyArc,
  strokePolyRing,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';

// ---------------------------------------------------------------------------
// Constants & Real installFastWebGLGraphicsBatch Test Harness
// ---------------------------------------------------------------------------

const HIGHWAY_BOUNDS: ClipBoundsRect = {
  minX: 46,
  maxX: 494,
  minY: 74,
  maxY: 816,
};

const OFF_CLIP_BOUNDS: ClipBoundsRect = {
  minX: 900,
  maxX: 980,
  minY: 900,
  maxY: 980,
};

const INVALID_BOUNDS: ClipBoundsRect = {
  minX: Number.NaN,
  maxX: 494,
  minY: 74,
  maxY: 816,
};

const DARK_BACKING_HEX = 0x0d1015;
const DARK_PEDESTAL_HEXES = new Set<number>([0x282e38]);

interface MockBatch {
  start: number;
  count: number;
}

interface MockPipeline {
  readonly vertexCapacity: number;
  readonly vertexViewF32: Float32Array;
  readonly vertexViewU32: Uint32Array;
  readonly currentShader: {
    vertexComponentCount: number;
    vertexSize: number;
    attributes: ReadonlyArray<{
      readonly name: string;
      readonly size: number;
      readonly type: number;
      readonly normalized: boolean;
      readonly offset: number;
    }>;
  };
  readonly topology: number;
  vertexCount: number;
  currentBatch: MockBatch | null;
  currentUnit: number;
  readonly flushedXY: number[];
  onBatch: () => void;
  shouldFlush(amount?: number): boolean;
  flush(): MockPipeline;
  setTexture2D(): number;
}

const PHASER_MULTI_PIPELINE_ATTRIBUTES = [
  { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
  { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
  { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
  { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
  { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
] as const;

function createMockPipeline(vertexCapacity = 16384): MockPipeline {
  const buf = new ArrayBuffer(vertexCapacity * 7 * 4);
  const flushedXY: number[] = [];
  return {
    vertexCapacity,
    vertexViewF32: new Float32Array(buf),
    vertexViewU32: new Uint32Array(buf),
    currentShader: {
      vertexComponentCount: 7,
      vertexSize: 28,
      attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
    },
    topology: 4,
    vertexCount: 0,
    currentBatch: null,
    currentUnit: 0,
    flushedXY,
    onBatch() {},
    shouldFlush(amount = 0): boolean {
      return this.vertexCount + amount > this.vertexCapacity;
    },
    flush(): MockPipeline {
      for (let v = 0; v < this.vertexCount; v += 1) {
        flushedXY.push(this.vertexViewF32[v * 7]!, this.vertexViewF32[v * 7 + 1]!);
      }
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

interface RealFastWebGLHarness {
  readonly gfx: ProceduralGraphicsLike & {
    clear(): unknown;
    renderWebGL(renderer: unknown, src: unknown, camera: unknown): void;
  };
  readonly pipeline: MockPipeline;
  readonly getLegacyRenderCalls: () => number;
  readonly flushAndCollectXY: () => number[];
}

function createRealFastWebGLHarness(): RealFastWebGLHarness {
  const pipeline = createMockPipeline();
  let legacyRenderCalls = 0;

  const gfx: Record<string, unknown> = {
    commandBuffer: [] as Array<number | boolean>,
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    scrollFactorX: 1,
    scrollFactorY: 1,
    alpha: 1,
    pipeline,
    hasPostPipeline: false,
    defaultFillColor: -1,
    defaultFillAlpha: 1,
    defaultStrokeWidth: 1,
    defaultStrokeColor: -1,
    defaultStrokeAlpha: 1,
    _lineWidth: 1,
    clear() {
      (this.commandBuffer as Array<number | boolean>).length = 0;
      return this;
    },
    fillStyle() {
      return this;
    },
    fillGradientStyle() {
      return this;
    },
    lineStyle() {
      return this;
    },
    lineGradientStyle() {
      return this;
    },
    fillTriangle() {
      return this;
    },
    fillRect() {
      return this;
    },
    fillPoint() {
      return this;
    },
    strokeTriangle() {
      return this;
    },
    beginPath() {
      return this;
    },
    closePath() {
      return this;
    },
    fillPath() {
      return this;
    },
    fill() {
      return this;
    },
    strokePath() {
      return this;
    },
    stroke() {
      return this;
    },
    moveTo() {
      return this;
    },
    lineTo() {
      return this;
    },
    arc() {
      return this;
    },
    slice() {
      return this;
    },
    save() {
      return this;
    },
    restore() {
      return this;
    },
    translateCanvas() {
      return this;
    },
    scaleCanvas() {
      return this;
    },
    rotateCanvas() {
      return this;
    },
    renderWebGL() {
      legacyRenderCalls += 1;
    },
    renderCanvas() {},
    preDestroy() {},
  };

  const installed = installFastWebGLGraphicsBatch(gfx);
  expect(installed).toBe(true);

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

  return {
    gfx: gfx as unknown as RealFastWebGLHarness['gfx'],
    pipeline,
    getLegacyRenderCalls: () => legacyRenderCalls,
    flushAndCollectXY: () => {
      pipeline.flushedXY.length = 0;
      pipeline.vertexCount = 0;
      (gfx.renderWebGL as (r: unknown, s: unknown, c: unknown) => void)(renderer, gfx, camera);
      pipeline.flush();
      return [...pipeline.flushedXY];
    },
  };
}

// ---------------------------------------------------------------------------
// Instrumenting Spy (WebGL fillTriangle + Canvas2D Fallback)
// ---------------------------------------------------------------------------

interface RecordedOp {
  readonly order: number;
  readonly kind: 'fillTriangle' | 'fillRect' | 'strokePath' | 'fillPath';
  readonly color: number;
  readonly alpha: number;
  readonly vertices: readonly { readonly x: number; readonly y: number }[];
}

class ContractGraphicsSpy implements ProceduralGraphicsLike {
  public readonly ops: RecordedOp[] = [];
  public readonly vertices: Array<{ readonly x: number; readonly y: number }> = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  public beginPathCalls = 0;
  public nanCount = 0;
  public degenerateTriCount = 0;
  public fillStyleCalls = 0;
  public orphanFillStyleCount = 0;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private lineColor = 0xffffff;
  private lineAlpha = 1;
  private pendingFillStyle = false;
  private currentPath: Array<{ readonly x: number; readonly y: number }> = [];
  private seq = 0;

  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  public constructor(withFastTriangle: boolean) {
    if (withFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2): this => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        this.pendingFillStyle = false;
        const area2 = Math.abs((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0));
        if (!(area2 > 1e-6)) {
          this.degenerateTriCount += 1;
        }
        const verts = [
          { x: x0, y: y0 },
          { x: x1, y: y1 },
          { x: x2, y: y2 },
        ];
        this.vertices.push(...verts);
        this.ops.push({
          order: this.seq++,
          kind: 'fillTriangle',
          color: this.fillColor,
          alpha: this.fillAlpha,
          vertices: verts,
        });
        return this;
      };
    }
  }

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nanCount += 1;
      }
    }
  }

  public fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    if (this.pendingFillStyle) {
      this.orphanFillStyleCount += 1;
    }
    this.fillStyleCalls += 1;
    this.pendingFillStyle = true;
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.checkFinite(lineWidth, color, alpha);
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }

  public beginPath(): this {
    this.beginPathCalls += 1;
    this.currentPath = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.currentPath.push({ x, y });
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.currentPath.push({ x, y });
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.fillPathCalls += 1;
    this.pendingFillStyle = false;
    const verts = [...this.currentPath];
    this.vertices.push(...verts);
    this.ops.push({
      order: this.seq++,
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      vertices: verts,
    });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    const verts = [...this.currentPath];
    this.vertices.push(...verts);
    this.ops.push({
      order: this.seq++,
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      vertices: verts,
    });
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.pendingFillStyle = false;
    const verts = [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ];
    this.vertices.push(...verts);
    this.ops.push({
      order: this.seq++,
      kind: 'fillRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      vertices: verts,
    });
    return this;
  }

  public finalizeOrphanCount(): number {
    return this.orphanFillStyleCount + (this.pendingFillStyle ? 1 : 0);
  }
}

// ---------------------------------------------------------------------------
// Complete Battlefield FX & Deployable Fixture Catalog
// ---------------------------------------------------------------------------

interface BattlefieldFxEntry {
  readonly name: string;
  readonly hasClipBounds: boolean;
  readonly checkPlanA2Pass?: boolean;
  readonly draw: (g: ProceduralGraphicsLike, bounds?: ClipBoundsRect) => void;
  readonly drawThrottled?: (g: ProceduralGraphicsLike, bounds?: ClipBoundsRect) => void;
  readonly drawInvalid: (g: ProceduralGraphicsLike) => void;
}

const BATTLEFIELD_FX_CATALOG: readonly BattlefieldFxEntry[] = [
  {
    name: 'drawWorldDeployable(shoulder_autocannon)',
    hasClipBounds: false,
    draw: (g) =>
      drawWorldDeployable(
        g,
        {
          kind: 'shoulder_autocannon',
          x: 68,
          y: 520,
          radius: 16,
          side: -1,
          remainingTicks: 180,
          maxTicks: 300,
          relayCooldownTicks: 0,
          actionCooldownTicks: 0,
          ammoCharges: 3,
          maxAmmoCharges: 4,
        },
        { flashEnabled: true, flashIntensity: 0.75, visualTimeMs: 450 },
      ),
    drawInvalid: (g) =>
      drawWorldDeployable(
        g,
        {
          kind: 'shoulder_autocannon',
          x: Number.NaN,
          y: 520,
          radius: 16,
          side: -1,
          remainingTicks: 180,
          maxTicks: 300,
          relayCooldownTicks: 0,
        },
        { flashEnabled: true, flashIntensity: 1, visualTimeMs: 0 },
      ),
  },
  {
    name: 'drawWorldDeployable(arc_pylon)',
    hasClipBounds: false,
    draw: (g) =>
      drawWorldDeployable(
        g,
        {
          kind: 'arc_pylon',
          x: 270,
          y: 440,
          radius: 16,
          side: 0,
          remainingTicks: 120,
          maxTicks: 300,
          relayCooldownTicks: 0,
        },
        { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 620 },
      ),
    drawInvalid: (g) =>
      drawWorldDeployable(
        g,
        {
          kind: 'arc_pylon',
          x: 270,
          y: Number.POSITIVE_INFINITY,
          radius: 16,
          side: 0,
          remainingTicks: 120,
          maxTicks: 300,
          relayCooldownTicks: 0,
        },
        { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
      ),
  },
  {
    name: 'drawWorldDeployable(thermal_sink_tower)',
    hasClipBounds: false,
    draw: (g) =>
      drawWorldDeployable(
        g,
        {
          kind: 'thermal_sink_tower',
          x: 220,
          y: 500,
          radius: 15,
          side: -1,
          remainingTicks: 200,
          maxTicks: 300,
          relayCooldownTicks: 0,
          actionCooldownTicks: 5,
          auraRadiusPx: 72,
        },
        { flashEnabled: true, flashIntensity: 0.6, visualTimeMs: 300 },
      ),
    drawInvalid: (g) =>
      drawWorldDeployable(
        g,
        {
          kind: 'thermal_sink_tower',
          x: Number.NaN,
          y: 500,
          radius: 15,
          side: -1,
          remainingTicks: 200,
          maxTicks: 300,
          relayCooldownTicks: 0,
        },
        { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
      ),
  },
  {
    name: 'drawWorldDeployable(gravity_barricade)',
    hasClipBounds: false,
    draw: (g) =>
      drawWorldDeployable(
        g,
        {
          kind: 'gravity_barricade',
          x: 340,
          y: 540,
          radius: 16,
          side: 1,
          remainingTicks: 200,
          maxTicks: 300,
          relayCooldownTicks: 0,
          hp: 40,
          maxHp: 95,
          auraRadiusPx: 112,
        },
        { flashEnabled: true, flashIntensity: 0.6, visualTimeMs: 500 },
      ),
    drawInvalid: (g) =>
      drawWorldDeployable(
        g,
        {
          kind: 'gravity_barricade',
          x: 340,
          y: Number.NaN,
          radius: 16,
          side: 1,
          remainingTicks: 200,
          maxTicks: 300,
          relayCooldownTicks: 0,
        },
        { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
      ),
  },
  {
    name: 'drawWorldDeployable(fallback)',
    hasClipBounds: false,
    draw: (g) =>
      drawWorldDeployable(
        g,
        {
          kind: 'future_beacon',
          x: 270,
          y: 480,
          radius: 16,
          side: 0,
          remainingTicks: 100,
          maxTicks: 200,
          relayCooldownTicks: 0,
        },
        { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 200 },
      ),
    drawInvalid: (g) =>
      drawWorldDeployable(
        g,
        {
          kind: 'future_beacon',
          x: Number.NaN,
          y: 480,
          radius: 16,
          side: 0,
          remainingTicks: 100,
          maxTicks: 200,
          relayCooldownTicks: 0,
        },
        { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
      ),
  },
  {
    name: 'drawArcChainBolt',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawArcChainBolt(g, 140, 260, 420, 460, {
        viaPylon: true,
        stormPylon: true,
        alpha: 0.9,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 42,
        clipBounds: bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawArcChainBolt(g, 140, 260, 420, 460, {
        viaPylon: false,
        alpha: 0.9,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 42,
        clipBounds: bounds,
      }),
    drawInvalid: (g) =>
      drawArcChainBolt(g, Number.NaN, 260, 420, 460, {
        viaPylon: false,
        alpha: 0.9,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 1,
        clipBounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawAsherExpansionMarkers',
    hasClipBounds: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawAsherExpansionMarkers(
        g,
        260,
        360,
        16,
        { ruptureActive: true, emberCharges: 4, arcAnchorActive: true, shieldOuterBottomOffsetPx: 20 },
        { flashEnabled: true, flashIntensity: 0.8, clipBounds: bounds },
      ),
    drawInvalid: (g) =>
      drawAsherExpansionMarkers(
        g,
        260,
        360,
        0,
        { ruptureActive: true, emberCharges: 4, arcAnchorActive: true },
        { flashEnabled: true, flashIntensity: 0.8, clipBounds: HIGHWAY_BOUNDS },
      ),
  },
  {
    name: 'drawGuardrailBankshotSpark',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawGuardrailBankshotSpark(g, 52, 360, 'left', {
        alpha: 0.9,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 29,
        clipBounds: bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawGuardrailBankshotSpark(g, 488, 360, 'right', {
        alpha: 0.9,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 29,
        clipBounds: bounds,
      }),
    drawInvalid: (g) =>
      drawGuardrailBankshotSpark(g, 52, Number.NaN, 'left', {
        alpha: 0.9,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 29,
        clipBounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawConcussionShockRing(cone)',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawConcussionShockRing(g, 260, 400, 74, 0.35, {
        angle: -Math.PI * 0.5,
        flashEnabled: true,
        flashIntensity: 0.8,
        clipBounds: bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawConcussionShockRing(g, 260, 400, 74, 0.35, {
        angle: -Math.PI * 0.5,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: bounds,
      }),
    drawInvalid: (g) =>
      drawConcussionShockRing(g, 260, 400, -10, 0.35, {
        angle: -Math.PI * 0.5,
        flashEnabled: true,
        flashIntensity: 0.8,
        clipBounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawConcussionShockRing(ring)',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawConcussionShockRing(g, 260, 400, 74, 0.35, {
        flashEnabled: true,
        flashIntensity: 0.8,
        clipBounds: bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawConcussionShockRing(g, 260, 400, 74, 0.35, {
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: bounds,
      }),
    drawInvalid: (g) =>
      drawConcussionShockRing(g, 260, 400, 74, Number.NaN, {
        flashEnabled: true,
        flashIntensity: 0.8,
        clipBounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawEmberDetonationBurst',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawEmberDetonationBurst(g, 260, 380, 68, 4, 0.3, {
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 36,
        clipBounds: bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawEmberDetonationBurst(g, 260, 380, 68, 4, 0.3, {
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 36,
        clipBounds: bounds,
      }),
    drawInvalid: (g) =>
      drawEmberDetonationBurst(g, 260, 380, 0, 4, 0.3, {
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 36,
        clipBounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawQuenchCryoCone',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawQuenchCryoCone(g, 270, 760, -Math.PI * 0.5, 170, 0.42, 0.32, {
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 23,
        clipBounds: bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawQuenchCryoCone(g, 270, 760, -Math.PI * 0.5, 170, 0.42, 0.32, {
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 23,
        clipBounds: bounds,
      }),
    drawInvalid: (g) =>
      drawQuenchCryoCone(g, 270, 760, Number.NaN, 170, 0.42, 0.32, {
        flashEnabled: true,
        flashIntensity: 0.8,
        clipBounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawFuelAirDetonation',
    hasClipBounds: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawFuelAirDetonation(g, 270, 420, 84, 0.35, {
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 37,
        clipBounds: bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawFuelAirDetonation(g, 270, 420, 84, 0.35, {
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 37,
        clipBounds: bounds,
      }),
    drawInvalid: (g) =>
      drawFuelAirDetonation(g, 270, 420, -5, 0.35, {
        flashEnabled: true,
        flashIntensity: 0.8,
        clipBounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawPainShackleTether',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawPainShackleTether(g, 160, 320, 380, 480, 0.65, 1.2, {
        flashEnabled: true,
        flashIntensity: 0.8,
        clipBounds: bounds,
      }),
    drawInvalid: (g) =>
      drawPainShackleTether(g, Number.NaN, 320, 380, 480, 0.65, 1.2, {
        flashEnabled: true,
        flashIntensity: 0.8,
        clipBounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawBulwarkSlamRing',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawBulwarkSlamRing(g, 270, 810, 140, 0.3, {
        flashEnabled: true,
        flashIntensity: 0.8,
        clipBounds: bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawBulwarkSlamRing(g, 270, 810, 140, 0.3, {
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: bounds,
      }),
    drawInvalid: (g) =>
      drawBulwarkSlamRing(g, 270, 810, 0, 0.3, {
        flashEnabled: true,
        flashIntensity: 0.8,
        clipBounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawFurnaceOverpressureBlast',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawFurnaceOverpressureBlast(g, {
        x: 270,
        y: 420,
        radiusPx: 76,
        stacks: 5,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 24,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawFurnaceOverpressureBlast(g, {
        x: 270,
        y: 420,
        radiusPx: 76,
        stacks: 5,
        progress: 0.3,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 24,
        bounds,
      }),
    drawInvalid: (g) =>
      drawFurnaceOverpressureBlast(g, {
        x: Number.NaN,
        y: 420,
        radiusPx: 76,
        stacks: 5,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawVacuumSlipstreamLane',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawVacuumSlipstreamLane(g, {
        x0: 270,
        y0: 760,
        x1: 270,
        y1: 220,
        halfWidthPx: 26,
        remainingRatio: 0.8,
        timeSec: 0.7,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawVacuumSlipstreamLane(g, {
        x0: 270,
        y0: 760,
        x1: 270,
        y1: 220,
        halfWidthPx: 26,
        remainingRatio: 0.8,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawVacuumSlipstreamLane(g, {
        x0: 270,
        y0: 760,
        x1: 270,
        y1: 220,
        halfWidthPx: 0,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawResonanceCraterFx(detonate)',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawResonanceCraterFx(g, {
        x: 270,
        y: 400,
        radiusPx: 68,
        mode: 'detonate',
        stacks: 3,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 38,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawResonanceCraterFx(g, {
        x: 270,
        y: 400,
        radiusPx: 68,
        mode: 'anchor',
        stacks: 2,
        progress: 0.2,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 38,
        bounds,
      }),
    drawInvalid: (g) =>
      drawResonanceCraterFx(g, {
        x: 270,
        y: 400,
        radiusPx: 0,
        mode: 'detonate',
        stacks: 3,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawResonanceCraterFx(cooldown-anchor)',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawResonanceCraterFx(g, {
        x: 270,
        y: 400,
        radiusPx: 68,
        mode: 'anchor',
        stacks: 0,
        progress: 0.25,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 38,
        bounds,
      }),
    drawInvalid: (g) =>
      drawResonanceCraterFx(g, {
        x: 270,
        y: 400,
        radiusPx: 68,
        mode: 'anchor',
        stacks: 0,
        progress: Number.NaN,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawCapacitorStrikeBolt',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawCapacitorStrikeBolt(g, {
        x: 270,
        y: 520,
        topY: 90,
        groundRadiusPx: 34,
        progress: 0.25,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 44,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawCapacitorStrikeBolt(g, {
        x: 270,
        y: 520,
        topY: 90,
        groundRadiusPx: 34,
        progress: 0.25,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 44,
        bounds,
      }),
    drawInvalid: (g) =>
      drawCapacitorStrikeBolt(g, {
        x: 270,
        y: 520,
        topY: Number.NaN,
        progress: 0.25,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawSlagMineStake',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawSlagMineStake(g, {
        x: 270,
        y: 480,
        stakeRadiusPx: 14,
        triggerRadiusPx: 54,
        armedRatio: 0.8,
        triggeredFlash: 0.5,
        timeSec: 0.9,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawInvalid: (g) =>
      drawSlagMineStake(g, {
        x: 270,
        y: 480,
        stakeRadiusPx: 0,
        triggerRadiusPx: 54,
        armedRatio: 0.8,
        triggeredFlash: 0.5,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawCryoInversionHalo',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawCryoInversionHalo(g, {
        x: 270,
        y: 780,
        radiusPx: 46,
        activeRatio: 0.85,
        timeSec: 0.5,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawCryoInversionHalo(g, {
        x: 270,
        y: 780,
        radiusPx: 46,
        activeRatio: 0.85,
        timeSec: 0.5,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawCryoInversionHalo(g, {
        x: 270,
        y: 780,
        radiusPx: -1,
        activeRatio: 0.85,
        timeSec: 0.5,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawTerminalExecutionSlash',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawTerminalExecutionSlash(g, {
        x: 270,
        y: 420,
        radiusPx: 42,
        angleRad: -0.6,
        progress: 0.25,
        refunded: true,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 33,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawTerminalExecutionSlash(g, {
        x: 270,
        y: 420,
        radiusPx: 42,
        angleRad: -0.6,
        progress: 0.25,
        refunded: false,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 33,
        bounds,
      }),
    drawInvalid: (g) =>
      drawTerminalExecutionSlash(g, {
        x: 270,
        y: 420,
        radiusPx: 42,
        angleRad: Number.NaN,
        progress: 0.25,
        refunded: true,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawClusterCinderletMine(armed+detonate)',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawClusterCinderletMine(g, {
        x: 270,
        y: 440,
        radiusPx: 38,
        fuseRatio: 0.75,
        mode: 'detonate',
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 39,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawClusterCinderletMine(g, {
        x: 270,
        y: 440,
        radiusPx: 22,
        fuseRatio: 0.75,
        mode: 'armed',
        progress: 0,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 39,
        bounds,
      }),
    drawInvalid: (g) =>
      drawClusterCinderletMine(g, {
        x: Number.NaN,
        y: 440,
        radiusPx: 38,
        fuseRatio: 0.75,
        mode: 'armed',
        progress: 0,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawClusterCinderletMine(armed)',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawClusterCinderletMine(g, {
        x: 270,
        y: 440,
        radiusPx: 22,
        fuseRatio: 0.75,
        mode: 'armed',
        progress: 0,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 39,
        bounds,
      }),
    drawInvalid: (g) =>
      drawClusterCinderletMine(g, {
        x: 270,
        y: 440,
        radiusPx: 0,
        fuseRatio: 0.75,
        mode: 'armed',
        progress: 0,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawTrenchBaffleSpikePulse',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawTrenchBaffleSpikePulse(g, {
        x: 270,
        y: 800,
        radiusPx: 88,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawTrenchBaffleSpikePulse(g, {
        x: 270,
        y: 800,
        radiusPx: 88,
        progress: 0.3,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawTrenchBaffleSpikePulse(g, {
        x: 270,
        y: 800,
        radiusPx: 0,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawWeldDroneUnit',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawWeldDroneUnit(g, {
        x: 220,
        y: 720,
        targetX: 270,
        targetY: 790,
        radiusPx: 14,
        tier0Boosted: true,
        weldPulse: 0.8,
        timeSec: 0.6,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawWeldDroneUnit(g, {
        x: 220,
        y: 720,
        targetX: 270,
        targetY: 790,
        radiusPx: 14,
        tier0Boosted: false,
        weldPulse: 0.8,
        timeSec: 0.6,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawWeldDroneUnit(g, {
        x: 220,
        y: 720,
        targetX: Number.NaN,
        targetY: 790,
        radiusPx: 14,
        tier0Boosted: true,
        weldPulse: 0.8,
        timeSec: 0.6,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawSlagBleedHeatBand',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawSlagBleedHeatBand(g, {
        leftX: 60,
        rightX: 480,
        defenseY: 808,
        bandDepthPx: 72,
        ventProgress: 0.7,
        heatRatio: 0.85,
        timeSec: 0.4,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawSlagBleedHeatBand(g, {
        leftX: 60,
        rightX: 480,
        defenseY: 808,
        bandDepthPx: 72,
        ventProgress: 0.7,
        heatRatio: 0.85,
        timeSec: 0.4,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawSlagBleedHeatBand(g, {
        leftX: 60,
        rightX: 480,
        defenseY: 808,
        bandDepthPx: 0,
        ventProgress: 0.7,
        heatRatio: 0.85,
        timeSec: 0.4,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawChokeBoreFocusCones',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawChokeBoreFocusCones(g, {
        x: 270,
        y: 780,
        aimAngle: -Math.PI * 0.5,
        rangePx: 220,
        halfAngleRad: 0.08,
        focusRatio: 0.85,
        timeSec: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawChokeBoreFocusCones(g, {
        x: 270,
        y: 780,
        aimAngle: -Math.PI * 0.5,
        rangePx: 220,
        halfAngleRad: 0.08,
        focusRatio: 0.85,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawChokeBoreFocusCones(g, {
        x: 270,
        y: 780,
        aimAngle: Number.NaN,
        rangePx: 220,
        halfAngleRad: 0.08,
        focusRatio: 0.85,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawSlagContagionLinkBurst',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawSlagContagionLinkBurst(g, {
        x: 260,
        y: 380,
        radiusPx: 76,
        progress: 0.35,
        targets: [
          { x: 190, y: 310 },
          { x: 340, y: 330 },
          { x: 290, y: 460 },
        ],
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 45,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawSlagContagionLinkBurst(g, {
        x: 260,
        y: 380,
        radiusPx: 76,
        progress: 0.35,
        targetCount: 2,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 45,
        bounds,
      }),
    drawInvalid: (g) =>
      drawSlagContagionLinkBurst(g, {
        x: 260,
        y: 380,
        radiusPx: -1,
        progress: 0.35,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawShredResonanceArc',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawShredResonanceArc(g, {
        fromX: 160,
        fromY: 320,
        toX: 380,
        toY: 460,
        shredRatio: 0.85,
        progress: 0.3,
        impactRadiusPx: 22,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 46,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawShredResonanceArc(g, {
        fromX: 160,
        fromY: 320,
        toX: 380,
        toY: 460,
        shredRatio: 0.85,
        progress: 0.3,
        impactRadiusPx: 22,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 46,
        bounds,
      }),
    drawInvalid: (g) =>
      drawShredResonanceArc(g, {
        fromX: 160,
        fromY: 320,
        toX: 160,
        toY: 320,
        shredRatio: 0.85,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawEmergencyBulkheadShutter',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawEmergencyBulkheadShutter(g, {
        leftX: 54,
        rightX: 486,
        y: 810,
        heightPx: 24,
        active: true,
        remainingRatio: 0.75,
        timeSec: 0.5,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawEmergencyBulkheadShutter(g, {
        leftX: 54,
        rightX: 486,
        y: 810,
        heightPx: 24,
        active: true,
        remainingRatio: 0.75,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawEmergencyBulkheadShutter(g, {
        leftX: 54,
        rightX: 486,
        y: 810,
        heightPx: 0,
        active: true,
        remainingRatio: 0.75,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawExpansionCombatPipStrip',
    hasClipBounds: false,
    checkPlanA2Pass: true,
    draw: (g) =>
      drawExpansionCombatPipStrip(g, {
        kind: 'furnace',
        x: 200,
        y: 840,
        width: 74,
        height: 16,
        filledCount: 4,
        maxPips: 5,
        armed: true,
        flashEnabled: true,
        flashIntensity: 0.8,
      }),
    drawInvalid: (g) =>
      drawExpansionCombatPipStrip(g, {
        kind: 'capacitor',
        x: Number.NaN,
        y: 840,
        filledCount: 3,
        flashEnabled: true,
        flashIntensity: 0.8,
      }),
  },
  {
    name: 'drawVolatileAshfallShellCue',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawVolatileAshfallShellCue(g, {
        x: 260,
        y: 360,
        radiusPx: 18,
        timeSec: 0.4,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawVolatileAshfallShellCue(g, {
        x: 260,
        y: 360,
        radiusPx: 18,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawVolatileAshfallShellCue(g, {
        x: 260,
        y: 360,
        radiusPx: 0,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawVolatileAshfallBlast',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawVolatileAshfallBlast(g, {
        x: 260,
        y: 360,
        radiusPx: 72,
        hitTurret: true,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 41,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawVolatileAshfallBlast(g, {
        x: 260,
        y: 360,
        radiusPx: 72,
        hitTurret: false,
        progress: 0.3,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 41,
        bounds,
      }),
    drawInvalid: (g) =>
      drawVolatileAshfallBlast(g, {
        x: 260,
        y: 360,
        radiusPx: 72,
        hitTurret: false,
        progress: Number.NaN,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawThermalShieldCapacitorPulse',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawThermalShieldCapacitorPulse(g, {
        x: 270,
        y: 780,
        radiusPx: 42,
        cancelledOverheat: true,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawThermalShieldCapacitorPulse(g, {
        x: 270,
        y: 780,
        radiusPx: 42,
        cancelledOverheat: false,
        progress: 0.3,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawThermalShieldCapacitorPulse(g, {
        x: Number.NaN,
        y: 780,
        radiusPx: 42,
        cancelledOverheat: true,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawThermalSinkTower',
    hasClipBounds: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawThermalSinkTower(g, {
        x: 210,
        y: 520,
        radiusPx: 15,
        auraRadiusPx: 72,
        remainingRatio: 0.7,
        pulseRatio: 0.5,
        timeSec: 0.6,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawThermalSinkTower(g, {
        x: 210,
        y: 520,
        radiusPx: 15,
        auraRadiusPx: 72,
        remainingRatio: 0.7,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawThermalSinkTower(g, {
        x: 210,
        y: 520,
        radiusPx: 15,
        auraRadiusPx: 0,
        remainingRatio: 0.7,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawGravityBarricadeUnit',
    hasClipBounds: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawGravityBarricadeUnit(g, {
        x: 340,
        y: 520,
        radiusPx: 16,
        side: 1,
        hpRatio: 0.2,
        funnelRadiusPx: 112,
        timeSec: 0.5,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawGravityBarricadeUnit(g, {
        x: 340,
        y: 520,
        radiusPx: 16,
        side: -1,
        hpRatio: 0.9,
        funnelRadiusPx: 112,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawGravityBarricadeUnit(g, {
        x: 340,
        y: 520,
        radiusPx: 0,
        side: 1,
        hpRatio: 0.5,
        funnelRadiusPx: 112,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawGravityBarricadeBlast',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawGravityBarricadeBlast(g, {
        x: 340,
        y: 520,
        radiusPx: 74,
        side: 1,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 60,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawGravityBarricadeBlast(g, {
        x: 340,
        y: 520,
        radiusPx: 74,
        side: -1,
        progress: 0.3,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 60,
        bounds,
      }),
    drawInvalid: (g) =>
      drawGravityBarricadeBlast(g, {
        x: 340,
        y: 520,
        radiusPx: 74,
        side: 1,
        progress: 1.0,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawKilnDraftWindOverlay',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawKilnDraftWindOverlay(g, {
        active: true,
        leftX: 52,
        rightX: 488,
        topY: 88,
        bottomY: 804,
        activeRatio: 0.85,
        onsetProgress: 0.4,
        timeSec: 0.6,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawKilnDraftWindOverlay(g, {
        active: true,
        leftX: 52,
        rightX: 488,
        topY: 88,
        bottomY: 804,
        activeRatio: 0.85,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawKilnDraftWindOverlay(g, {
        active: false,
        leftX: 52,
        rightX: 488,
        topY: 88,
        bottomY: 804,
        activeRatio: 0.85,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawRailCorridorTracks',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawRailCorridorTracks(g, {
        leftRailX: 165,
        rightRailX: 375,
        topY: 96,
        bottomY: 796,
        halfJitterPx: 14,
        mutualActive: true,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawRailCorridorTracks(g, {
        leftRailX: 165,
        rightRailX: 375,
        topY: 96,
        bottomY: 796,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawRailCorridorTracks(g, {
        leftRailX: Number.NaN,
        rightRailX: 375,
        topY: 96,
        bottomY: 796,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawShatterBreachCone',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawShatterBreachCone(g, {
        x: 270,
        y: 780,
        dirAngle: -Math.PI * 0.5,
        lengthPx: 160,
        halfAngleRad: 0.44,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        seed: 40,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawShatterBreachCone(g, {
        x: 270,
        y: 780,
        dirAngle: -Math.PI * 0.5,
        lengthPx: 160,
        halfAngleRad: 0.44,
        progress: 0.3,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 40,
        bounds,
      }),
    drawInvalid: (g) =>
      drawShatterBreachCone(g, {
        x: 270,
        y: 780,
        dirAngle: -Math.PI * 0.5,
        lengthPx: 0,
        halfAngleRad: 0.44,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawElectricFilament',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawElectricFilament(g, {
        x1: 140,
        y1: 300,
        x2: 400,
        y2: 440,
        remainingRatio: 0.8,
        timeSec: 0.5,
        seed: 47,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawElectricFilament(g, {
        x1: 140,
        y1: 300,
        x2: 400,
        y2: 440,
        remainingRatio: 0.8,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawElectricFilament(g, {
        x1: 140,
        y1: 300,
        x2: 140,
        y2: 300,
        remainingRatio: 0.8,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawFilamentSpawnPulse',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawFilamentSpawnPulse(g, {
        x1: 140,
        y1: 300,
        x2: 400,
        y2: 440,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawFilamentSpawnPulse(g, {
        x1: 140,
        y1: 300,
        x2: 400,
        y2: 440,
        progress: 0.3,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawFilamentSpawnPulse(g, {
        x1: Number.NaN,
        y1: 300,
        x2: 400,
        y2: 440,
        progress: 0.3,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
  {
    name: 'drawSlagPlateBarrierCue',
    hasClipBounds: true,
    checkPlanA2Pass: true,
    draw: (g, bounds = HIGHWAY_BOUNDS) =>
      drawSlagPlateBarrierCue(g, {
        x: 270,
        y: 780,
        radiusPx: 28,
        barrierRatio: 0.75,
        defenseLineY: 808,
        timeSec: 0.5,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds,
      }),
    drawThrottled: (g, bounds = HIGHWAY_BOUNDS) =>
      drawSlagPlateBarrierCue(g, {
        x: 270,
        y: 780,
        radiusPx: 28,
        barrierRatio: 0.75,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1,
        bounds,
      }),
    drawInvalid: (g) =>
      drawSlagPlateBarrierCue(g, {
        x: 270,
        y: 780,
        radiusPx: 28,
        barrierRatio: 0,
        flashEnabled: true,
        flashIntensity: 0.8,
        bounds: HIGHWAY_BOUNDS,
      }),
  },
];

function assertPlanA2PassBackingBeforeForeground(ops: readonly RecordedOp[], label: string): void {
  let maxDarkOrder = -1;
  let minBrightOrder = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (op.color === DARK_BACKING_HEX) {
      if (op.order > maxDarkOrder) maxDarkOrder = op.order;
    } else if (!DARK_PEDESTAL_HEXES.has(op.color) && op.alpha >= 0.55) {
      // Translucent bed washes (< 0.55 alpha) & dark steel base pedestals intentionally sit beneath Pass-0 dark backing
      if (op.order < minBrightOrder) minBrightOrder = op.order;
    }
  }
  expect(maxDarkOrder, `${label}: expected Pass-0 0x0d1015 backing ops`).toBeGreaterThanOrEqual(0);
  expect(minBrightOrder, `${label}: expected Pass-1 bright foreground ops`).toBeLessThan(
    Number.POSITIVE_INFINITY,
  );
  expect(maxDarkOrder, `${label}: Pass-0 backing must precede Pass-1 bright foreground`).toBeLessThan(
    minBrightOrder,
  );
}

// ---------------------------------------------------------------------------
// Test Suites
// ---------------------------------------------------------------------------

describe('CardFX WebGL Zero-Legacy & Canvas2D Parity Contract', () => {
  it('runs every exported battlefield FX & deployable with 0 strokePath, hasLegacySeg===false, legacyCmdCount===0, 0 NaN, strict clipBounds, and Plan-A 2-Pass', () => {
    for (const entry of BATTLEFIELD_FX_CATALOG) {
      // 1. Real installFastWebGLGraphicsBatch verification (bright + throttled)
      const harness = createRealFastWebGLHarness();
      entry.draw(harness.gfx);
      const statsBright = getFastWebGLGraphicsBatchStats(harness.gfx);
      expect(statsBright, `${entry.name} bright stats`).not.toBeNull();
      expect(statsBright!.hasLegacySeg, `${entry.name} bright hasLegacySeg`).toBe(false);
      expect(statsBright!.legacyCmdCount, `${entry.name} bright legacyCmdCount`).toBe(0);
      expect(statsBright!.triCount, `${entry.name} bright triCount`).toBeGreaterThan(0);

      const gpuXY = harness.flushAndCollectXY();
      expect(harness.getLegacyRenderCalls(), `${entry.name} bright legacyRenderCalls`).toBe(0);
      expect(gpuXY.length, `${entry.name} bright GPU vertices`).toBeGreaterThan(0);
      for (let i = 0; i < gpuXY.length; i += 2) {
        const vx = gpuXY[i]!;
        const vy = gpuXY[i + 1]!;
        expect(Number.isFinite(vx), `${entry.name} bright finite X`).toBe(true);
        expect(Number.isFinite(vy), `${entry.name} bright finite Y`).toBe(true);
        if (entry.hasClipBounds) {
          expect(vx, `${entry.name} GPU X >= minX`).toBeGreaterThanOrEqual(HIGHWAY_BOUNDS.minX - 0.02);
          expect(vx, `${entry.name} GPU X <= maxX`).toBeLessThanOrEqual(HIGHWAY_BOUNDS.maxX + 0.02);
          expect(vy, `${entry.name} GPU Y >= minY`).toBeGreaterThanOrEqual(HIGHWAY_BOUNDS.minY - 0.02);
          expect(vy, `${entry.name} GPU Y <= maxY`).toBeLessThanOrEqual(HIGHWAY_BOUNDS.maxY + 0.02);
        }
      }

      if (entry.drawThrottled) {
        harness.gfx.clear();
        entry.drawThrottled(harness.gfx);
        const statsThrot = getFastWebGLGraphicsBatchStats(harness.gfx);
        expect(statsThrot!.hasLegacySeg, `${entry.name} throttled hasLegacySeg`).toBe(false);
        expect(statsThrot!.legacyCmdCount, `${entry.name} throttled legacyCmdCount`).toBe(0);
        expect(statsThrot!.triCount, `${entry.name} throttled triCount`).toBeGreaterThan(0);
        harness.flushAndCollectXY();
        expect(harness.getLegacyRenderCalls(), `${entry.name} throttled legacyRenderCalls`).toBe(0);
      }

      // 2. Instrumenting WebGL spy (0 strokePath, 0 fillPath, 0 orphan fillStyle, Plan-A 2-Pass)
      const spyWebGL = new ContractGraphicsSpy(true);
      entry.draw(spyWebGL);
      expect(spyWebGL.strokePathCalls, `${entry.name} WebGL strokePath`).toBe(0);
      expect(spyWebGL.fillPathCalls, `${entry.name} WebGL fillPath`).toBe(0);
      expect(spyWebGL.beginPathCalls, `${entry.name} WebGL beginPath`).toBe(0);
      expect(spyWebGL.nanCount, `${entry.name} WebGL nanCount`).toBe(0);
      expect(spyWebGL.finalizeOrphanCount(), `${entry.name} WebGL orphanFillStyle`).toBe(0);
      expect(spyWebGL.ops.length, `${entry.name} WebGL ops`).toBeGreaterThan(0);
      if (entry.checkPlanA2Pass) {
        assertPlanA2PassBackingBeforeForeground(spyWebGL.ops, entry.name);
      }

      // 3. Canvas2D fallback parity (fillTriangle absent)
      const spyCanvas = new ContractGraphicsSpy(false);
      entry.draw(spyCanvas);
      expect(spyCanvas.nanCount, `${entry.name} Canvas2D nanCount`).toBe(0);
      expect(spyCanvas.ops.length, `${entry.name} Canvas2D ops`).toBeGreaterThan(0);
      if (entry.hasClipBounds) {
        for (const v of spyCanvas.vertices) {
          expect(v.x, `${entry.name} Canvas2D X >= minX`).toBeGreaterThanOrEqual(HIGHWAY_BOUNDS.minX - 0.02);
          expect(v.x, `${entry.name} Canvas2D X <= maxX`).toBeLessThanOrEqual(HIGHWAY_BOUNDS.maxX + 0.02);
          expect(v.y, `${entry.name} Canvas2D Y >= minY`).toBeGreaterThanOrEqual(HIGHWAY_BOUNDS.minY - 0.02);
          expect(v.y, `${entry.name} Canvas2D Y <= maxY`).toBeLessThanOrEqual(HIGHWAY_BOUNDS.maxY + 0.02);
        }
      }
    }
  });

  it('keeps a single intense multi-card synergy frame on shared fxGfx/worldGfx at 0 legacyCmdCount and hasLegacySeg===false', () => {
    const harness = createRealFastWebGLHarness();
    for (const entry of BATTLEFIELD_FX_CATALOG) {
      entry.draw(harness.gfx);
      if (entry.drawThrottled) {
        entry.drawThrottled(harness.gfx);
      }
    }
    const stats = getFastWebGLGraphicsBatchStats(harness.gfx);
    expect(stats).not.toBeNull();
    expect(stats!.hasLegacySeg).toBe(false);
    expect(stats!.legacyCmdCount).toBe(0);
    expect(stats!.triCount).toBeGreaterThan(500);

    const xy = harness.flushAndCollectXY();
    expect(harness.getLegacyRenderCalls()).toBe(0);
    expect(xy.length).toBe(stats!.triCount * 6);
    for (let i = 0; i < xy.length; i += 1) {
      expect(Number.isFinite(xy[i])).toBe(true);
    }
  });

  it('emits 0 orphan fillStyle and 0 legacy on off-clip and grazing-clip inputs across all clipped FX', () => {
    for (const entry of BATTLEFIELD_FX_CATALOG) {
      if (!entry.hasClipBounds) continue;

      // Completely off-clip bounds
      const spyOff = new ContractGraphicsSpy(true);
      entry.draw(spyOff, OFF_CLIP_BOUNDS);
      expect(spyOff.ops.length, `${entry.name} off-clip ops`).toBe(0);
      expect(spyOff.finalizeOrphanCount(), `${entry.name} off-clip orphan fillStyle`).toBe(0);
      expect(spyOff.strokePathCalls, `${entry.name} off-clip strokePath`).toBe(0);

      const harnessOff = createRealFastWebGLHarness();
      entry.draw(harnessOff.gfx, OFF_CLIP_BOUNDS);
      const offStats = getFastWebGLGraphicsBatchStats(harnessOff.gfx)!;
      expect(offStats.hasLegacySeg, `${entry.name} off-clip hasLegacySeg`).toBe(false);
      expect(offStats.legacyCmdCount, `${entry.name} off-clip legacyCmdCount`).toBe(0);
      expect(offStats.triCount, `${entry.name} off-clip triCount`).toBe(0);

      // Invalid (NaN) clipBounds must fail closed on BOTH WebGL and Canvas2D
      const spyBadWebGL = new ContractGraphicsSpy(true);
      entry.draw(spyBadWebGL, INVALID_BOUNDS);
      expect(spyBadWebGL.ops.length, `${entry.name} invalid bounds WebGL ops`).toBe(0);
      expect(spyBadWebGL.finalizeOrphanCount(), `${entry.name} invalid bounds WebGL orphan fillStyle`).toBe(0);

      const spyBadCanvas = new ContractGraphicsSpy(false);
      entry.draw(spyBadCanvas, INVALID_BOUNDS);
      expect(spyBadCanvas.ops.length, `${entry.name} invalid bounds Canvas2D ops`).toBe(0);

      if (entry.drawThrottled) {
        const spyBadThrot = new ContractGraphicsSpy(true);
        entry.drawThrottled(spyBadThrot, INVALID_BOUNDS);
        expect(spyBadThrot.ops.length, `${entry.name} throttled invalid bounds WebGL ops`).toBe(0);
        expect(spyBadThrot.finalizeOrphanCount(), `${entry.name} throttled invalid bounds orphan fillStyle`).toBe(0);
      }

      // Grazing / zero-width slit clipBounds: 0 orphan fillStyle, 0 degenerate tris, 0 legacy, strict containment
      const slitBounds: ClipBoundsRect = { minX: 270, maxX: 270, minY: 74, maxY: 816 };
      const spySlit = new ContractGraphicsSpy(true);
      entry.draw(spySlit, slitBounds);
      expect(spySlit.strokePathCalls, `${entry.name} slit strokePath`).toBe(0);
      expect(spySlit.degenerateTriCount, `${entry.name} slit degenerateTri`).toBe(0);
      expect(spySlit.finalizeOrphanCount(), `${entry.name} slit orphan fillStyle`).toBe(0);
      expect(spySlit.nanCount, `${entry.name} slit nanCount`).toBe(0);

      const harnessSlit = createRealFastWebGLHarness();
      entry.draw(harnessSlit.gfx, slitBounds);
      const slitStats = getFastWebGLGraphicsBatchStats(harnessSlit.gfx)!;
      expect(slitStats.hasLegacySeg, `${entry.name} slit hasLegacySeg`).toBe(false);
      expect(slitStats.legacyCmdCount, `${entry.name} slit legacyCmdCount`).toBe(0);
    }
  });

  it('prevents degenerate zero-area triangles and orphan fillStyle on razor-thin grazing clips in ArcChain, Bankshot & EmberDetonation', () => {
    // 1. Vertical ArcChainBolt on zero-width clip bounds (line lies on edge, clipped quad area === 0)
    const zeroWidthClip: ClipBoundsRect = { minX: 200, maxX: 200, minY: 120, maxY: 320 };
    const spyArc = new ContractGraphicsSpy(true);
    drawArcChainBolt(spyArc, 200, 140, 200, 300, {
      viaPylon: false,
      alpha: 0.9,
      flashEnabled: true,
      flashIntensity: 0.8,
      seed: 7,
      clipBounds: zeroWidthClip,
    });
    expect(spyArc.degenerateTriCount).toBe(0);
    expect(spyArc.finalizeOrphanCount()).toBe(0);
    expect(spyArc.strokePathCalls).toBe(0);

    // 2. Degenerate zero-length ArcChainBolt on grazing edge (x = minX - coreR + 1e-7)
    const grazingArcBounds: ClipBoundsRect = { minX: 100, maxX: 300, minY: 100, maxY: 300 };
    const spyArcDeg = new ContractGraphicsSpy(true);
    drawArcChainBolt(spyArcDeg, 100, 200, 100, 200, {
      viaPylon: false,
      alpha: 0.9,
      alphaScale: 0.24,
      flashEnabled: false,
      flashIntensity: 0,
      seed: 7,
      clipBounds: zeroWidthClip,
    });
    expect(spyArcDeg.degenerateTriCount).toBe(0);
    expect(spyArcDeg.finalizeOrphanCount()).toBe(0);

    // 3. Bankshot spark grazing left clip wall so core diamond area is <= 1e-6
    const coreRAtFlash0 = 3.0;
    const spyBank = new ContractGraphicsSpy(true);
    drawGuardrailBankshotSpark(spyBank, grazingArcBounds.minX - coreRAtFlash0 + 1e-7, 200, 'left', {
      alpha: 0.9,
      flashEnabled: false,
      flashIntensity: 0,
      seed: 1,
      clipBounds: grazingArcBounds,
    });
    expect(spyBank.degenerateTriCount).toBe(0);
    expect(spyBank.finalizeOrphanCount()).toBe(0);
    expect(spyBank.strokePathCalls).toBe(0);

    // 4. Ember detonation burst on grazing clip bounds
    const spyEmber = new ContractGraphicsSpy(true);
    drawEmberDetonationBurst(spyEmber, 99.99999, 200, 40, 4, 0.4, {
      flashEnabled: true,
      flashIntensity: 0.5,
      seed: 13,
      clipBounds: zeroWidthClip,
    });
    expect(spyEmber.degenerateTriCount).toBe(0);
    expect(spyEmber.finalizeOrphanCount()).toBe(0);
  });

  it('eliminates WebGL strokePath and SEG_LEGACY on strokePolyRing, strokePolyArc & drawMiteredPolylineFast while preserving Canvas2D fallback', () => {
    const ringFn = strokePolyRing as (
      g: ProceduralGraphicsLike,
      cx: number,
      cy: number,
      r: number,
      segs: number,
      lineWidth?: number,
      color?: number,
      alpha?: number,
      bounds?: ClipBoundsRect,
    ) => void;
    const arcFn = strokePolyArc as (
      g: ProceduralGraphicsLike,
      cx: number,
      cy: number,
      r: number,
      startAngle: number,
      endAngle: number,
      segs: number,
      lineWidth?: number,
      color?: number,
      alpha?: number,
      bounds?: ClipBoundsRect,
    ) => void;

    // WebGL fast-batch path
    const harness = createRealFastWebGLHarness();
    ringFn(harness.gfx, 260, 320, 42, 16, 2.4, 0xf2b050, 0.9, HIGHWAY_BOUNDS);
    arcFn(harness.gfx, 260, 320, 48, -Math.PI * 0.75, -Math.PI * 0.25, 10, 2.2, 0x5ec6f2, 0.88, HIGHWAY_BOUNDS);
    const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
    expect(stats.hasLegacySeg).toBe(false);
    expect(stats.legacyCmdCount).toBe(0);
    expect(stats.triCount).toBeGreaterThan(0);
    harness.flushAndCollectXY();
    expect(harness.getLegacyRenderCalls()).toBe(0);

    const spyWebGL = new ContractGraphicsSpy(true);
    ringFn(spyWebGL, 260, 320, 42, 16, 2.4, 0xf2b050, 0.9, HIGHWAY_BOUNDS);
    arcFn(spyWebGL, 260, 320, 48, -Math.PI * 0.75, -Math.PI * 0.25, 10, 2.2, 0x5ec6f2, 0.88, HIGHWAY_BOUNDS);
    expect(spyWebGL.strokePathCalls).toBe(0);
    expect(spyWebGL.nanCount).toBe(0);
    expect(spyWebGL.finalizeOrphanCount()).toBe(0);

    // Canvas2D fallback preserves strokePath parity & invalid bounds fail closed
    const spyCanvas = new ContractGraphicsSpy(false);
    ringFn(spyCanvas, 260, 320, 42, 16, 2.4, 0xf2b050, 0.9, HIGHWAY_BOUNDS);
    arcFn(spyCanvas, 260, 320, 48, -Math.PI * 0.75, -Math.PI * 0.25, 10, 2.2, 0x5ec6f2, 0.88, HIGHWAY_BOUNDS);
    expect(spyCanvas.strokePathCalls).toBe(2);
    expect(spyCanvas.nanCount).toBe(0);

    const spyBadRing = new ContractGraphicsSpy(true);
    ringFn(spyBadRing, 260, 320, 42, 16, 2.4, 0xf2b050, 0.9, INVALID_BOUNDS);
    arcFn(spyBadRing, 260, 320, 48, -Math.PI * 0.75, -Math.PI * 0.25, 10, 2.2, 0x5ec6f2, 0.88, INVALID_BOUNDS);
    expect(spyBadRing.ops.length).toBe(0);
    expect(spyBadRing.finalizeOrphanCount()).toBe(0);

    // Off-clip strokePolyRing & strokePolyArc emit 0 ops, 0 orphan fillStyle, 0 legacy
    const spyOffRing = new ContractGraphicsSpy(true);
    ringFn(spyOffRing, 260, 320, 42, 16, 2.4, 0xf2b050, 0.9, OFF_CLIP_BOUNDS);
    arcFn(spyOffRing, 260, 320, 48, -Math.PI * 0.75, -Math.PI * 0.25, 10, 2.2, 0x5ec6f2, 0.88, OFF_CLIP_BOUNDS);
    expect(spyOffRing.ops.length).toBe(0);
    expect(spyOffRing.finalizeOrphanCount()).toBe(0);
    expect(spyOffRing.strokePathCalls).toBe(0);

    // drawMiteredPolylineFast WebGL fast-batch on acute turns & 180-deg fold
    const foldPts = new Float64Array([100, 200, 220, 200, 120, 200, 260, 260]);
    const miterHarness = createRealFastWebGLHarness();
    drawMiteredPolylineFast(miterHarness.gfx, foldPts, 4, 2.5, 0xe3d474, 0.85, HIGHWAY_BOUNDS);
    const miterStats = getFastWebGLGraphicsBatchStats(miterHarness.gfx)!;
    expect(miterStats.hasLegacySeg).toBe(false);
    expect(miterStats.legacyCmdCount).toBe(0);
    expect(miterStats.triCount).toBeGreaterThan(0);
    miterHarness.flushAndCollectXY();
    expect(miterHarness.getLegacyRenderCalls()).toBe(0);

    // Canvas2D parity for Batch 4A shatter breach emblem (renders fillPath triangle on Canvas2D)
    const emblemCanvas = new ContractGraphicsSpy(false);
    expect(drawBatch4aCardEmblem(emblemCanvas, 'ballistics-shatter-breach-charge', 100, 100, 24, 0xd9cbb5)).toBe(true);
    expect(emblemCanvas.fillPathCalls).toBeGreaterThanOrEqual(2);
    expect(emblemCanvas.nanCount).toBe(0);

    // fillPolyDisk WebGL + Canvas2D parity
    const diskHarness = createRealFastWebGLHarness();
    diskHarness.gfx.fillStyle(0xf2b050, 0.9);
    fillPolyDisk(diskHarness.gfx, 260, 320, 18, 12);
    expect(getFastWebGLGraphicsBatchStats(diskHarness.gfx)!.hasLegacySeg).toBe(false);
    expect(getFastWebGLGraphicsBatchStats(diskHarness.gfx)!.legacyCmdCount).toBe(0);

    // drawMiteredPolylineFast fails closed on invalid NaN bounds on BOTH WebGL and Canvas2D
    const pts = new Float64Array([100, 200, 180, 260, 260, 210, 340, 280]);
    const miterWebGL = new ContractGraphicsSpy(true);
    drawMiteredPolylineFast(miterWebGL, pts, 4, 2.5, 0xe3d474, 0.8, INVALID_BOUNDS);
    expect(miterWebGL.ops.length).toBe(0);
    expect(miterWebGL.finalizeOrphanCount()).toBe(0);

    const miterCanvas = new ContractGraphicsSpy(false);
    drawMiteredPolylineFast(miterCanvas, pts, 4, 2.5, 0xe3d474, 0.8, INVALID_BOUNDS);
    expect(miterCanvas.ops.length).toBe(0);
  });

  it('prevents Math.fround sub-ULP fillRect SEG_LEGACY fallbacks on pip strip, card chrome, archetype icons & batch4 emblems', () => {
    const harness = createRealFastWebGLHarness();

    // 1. Sub-ULP width/height on ExpansionCombatPipStrip at x=500, y=500
    drawExpansionCombatPipStrip(harness.gfx, {
      kind: 'furnace',
      x: 500,
      y: 500,
      width: 1e-6,
      height: 16,
      filledCount: 3,
      flashEnabled: true,
      flashIntensity: 0.5,
    });
    drawExpansionCombatPipStrip(harness.gfx, {
      kind: 'capacitor',
      x: 500,
      y: 500,
      width: 74,
      height: 1e-6,
      filledCount: 2,
      flashEnabled: false,
      flashIntensity: 0,
    });

    // 2. Sub-ULP tiny UpgradeCardChrome at x=500, y=500
    drawUpgradeCardChrome(harness.gfx, {
      x: 500,
      y: 500,
      w: 1e-5,
      h: 1e-5,
      chamfer: 0,
      archetype: 'thermal',
      rarity: 'relic',
      isHovered: true,
      isFieldTuning: false,
      hasSynergy: true,
      flashEnabled: true,
      flashIntensity: 0.5,
      visualTimeMs: 300,
    });

    // 3. Sub-ULP tiny icons & Batch 4A/4B emblems at cx=500, cy=500
    for (const arch of VISUAL_CARD_ARCHETYPES) {
      drawArchetypeVectorIcon(harness.gfx, arch, 500, 500, 1e-5, 0xd9cbb5);
    }
    for (const id of BATCH4A_CARD_EMBLEM_IDS) {
      drawBatch4aCardEmblem(harness.gfx, id, 500, 500, 1e-5, 0xd9cbb5);
    }
    for (const id of BATCH4B_CARD_EMBLEM_IDS) {
      drawBatch4bCardEmblem(harness.gfx, id, 500, 500, 1e-5, 0xd9cbb5);
    }

    // 4. Normal full card chrome + all emblems + icons (WebGL fast path)
    for (const arch of VISUAL_CARD_ARCHETYPES) {
      for (const rarity of VISUAL_CARD_RARITIES) {
        drawUpgradeCardChrome(harness.gfx, {
          x: 60,
          y: 120,
          w: 220,
          h: 164,
          chamfer: 10,
          archetype: arch,
          rarity,
          isHovered: rarity === 'relic',
          isFieldTuning: rarity === 'common',
          hasSynergy: rarity !== 'common',
          hasSameArchetype: true,
          flashEnabled: true,
          flashIntensity: 0.75,
          visualTimeMs: 420,
        });
      }
      drawArchetypeVectorIcon(harness.gfx, arch, 200, 200, 24, 0xd9cbb5);
    }
    for (const id of BATCH4A_CARD_EMBLEM_IDS) {
      drawBatch4aCardEmblem(harness.gfx, id, 200, 200, 24, 0xd9cbb5);
    }
    for (const id of BATCH4B_CARD_EMBLEM_IDS) {
      drawBatch4bCardEmblem(harness.gfx, id, 200, 200, 24, 0xd9cbb5);
    }

    const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
    expect(stats.hasLegacySeg).toBe(false);
    expect(stats.legacyCmdCount).toBe(0);
    expect(stats.triCount).toBeGreaterThan(0);
    harness.flushAndCollectXY();
    expect(harness.getLegacyRenderCalls()).toBe(0);
  });

  it('fails closed with 0 ops, 0 NaN, and 0 legacy on non-finite/degenerate inputs in both WebGL and Canvas2D', () => {
    for (const entry of BATTLEFIELD_FX_CATALOG) {
      const harness = createRealFastWebGLHarness();
      entry.drawInvalid(harness.gfx);
      const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
      expect(stats.hasLegacySeg, `${entry.name} invalid WebGL hasLegacySeg`).toBe(false);
      expect(stats.legacyCmdCount, `${entry.name} invalid WebGL legacyCmdCount`).toBe(0);
      expect(stats.triCount, `${entry.name} invalid WebGL triCount`).toBe(0);

      const spyWebGL = new ContractGraphicsSpy(true);
      entry.drawInvalid(spyWebGL);
      expect(spyWebGL.ops.length, `${entry.name} invalid WebGL ops`).toBe(0);
      expect(spyWebGL.nanCount, `${entry.name} invalid WebGL nanCount`).toBe(0);
      expect(spyWebGL.finalizeOrphanCount(), `${entry.name} invalid WebGL orphan`).toBe(0);

      const spyCanvas = new ContractGraphicsSpy(false);
      entry.drawInvalid(spyCanvas);
      expect(spyCanvas.ops.length, `${entry.name} invalid Canvas2D ops`).toBe(0);
      expect(spyCanvas.nanCount, `${entry.name} invalid Canvas2D nanCount`).toBe(0);
    }
  });

  it('[R8-P2] emits 0 orphan fillStyle and 0 SEG_LEGACY when fillClippedConvexPolyInBufA grazes a corner or exceeds 65536', () => {
    // [46, 46.0008] x [74, 74.0008]: each fan triangle has triArea2 = 6.4e-7 <= 1e-6 while totalArea2 = 1.28e-6 > 1e-6
    const cornerGrazingClip: ClipBoundsRect = {
      minX: 46,
      maxX: 46.0008,
      minY: 74,
      maxY: 74.0008,
    };

    const spySlip = new ContractGraphicsSpy(true);
    drawVacuumSlipstreamLane(spySlip, {
      x0: 46,
      y0: 74,
      x1: 346,
      y1: 74,
      halfWidthPx: 40,
      remainingRatio: 1,
      flashEnabled: false,
      flashIntensity: 0,
      timeSec: 0,
      bounds: cornerGrazingClip,
    });
    expect(spySlip.finalizeOrphanCount()).toBe(0);
    expect(spySlip.degenerateTriCount).toBe(0);
    expect(spySlip.nanCount).toBe(0);
    expect(spySlip.strokePathCalls).toBe(0);

    const slipHarness = createRealFastWebGLHarness();
    drawVacuumSlipstreamLane(slipHarness.gfx, {
      x0: 46,
      y0: 74,
      x1: 346,
      y1: 74,
      halfWidthPx: 40,
      remainingRatio: 1,
      flashEnabled: false,
      flashIntensity: 0,
      timeSec: 0,
      bounds: cornerGrazingClip,
    });
    const slipStats = getFastWebGLGraphicsBatchStats(slipHarness.gfx)!;
    expect(slipStats.hasLegacySeg).toBe(false);
    expect(slipStats.legacyCmdCount).toBe(0);

    const spySlag = new ContractGraphicsSpy(true);
    drawSlagBleedHeatBand(spySlag, {
      leftX: 46,
      rightX: 494,
      defenseY: 200,
      bandDepthPx: 126,
      ventProgress: 0.9,
      heatRatio: 0.7,
      flashEnabled: false,
      flashIntensity: 0,
      timeSec: 0,
      bounds: cornerGrazingClip,
    });
    expect(spySlag.finalizeOrphanCount()).toBe(0);
    expect(spySlag.degenerateTriCount).toBe(0);
    expect(spySlag.nanCount).toBe(0);
    expect(spySlag.strokePathCalls).toBe(0);

    // Canvas2D keeps totalArea2 > 1e-6 fillPath parity with zero orphan fillStyle
    const spySlagCanvas = new ContractGraphicsSpy(false);
    drawSlagBleedHeatBand(spySlagCanvas, {
      leftX: 46,
      rightX: 494,
      defenseY: 200,
      bandDepthPx: 126,
      ventProgress: 0.9,
      heatRatio: 0.7,
      flashEnabled: false,
      flashIntensity: 0,
      timeSec: 0,
      bounds: cornerGrazingClip,
    });
    expect(spySlagCanvas.fillPathCalls).toBeGreaterThan(0);
    expect(spySlagCanvas.finalizeOrphanCount()).toBe(0);
    expect(spySlagCanvas.nanCount).toBe(0);

    // Coordinates beyond FAST_BATCH_MAX_COORD (65_536) in fillClippedConvexPolyInBufA must emit 0 SEG_LEGACY and 0 orphan fillStyle
    const outOfRangeClip: ClipBoundsRect = {
      minX: 70000,
      maxX: 70200,
      minY: 74,
      maxY: 75,
    };
    const oobHarness = createRealFastWebGLHarness();
    drawSlagBleedHeatBand(oobHarness.gfx, {
      leftX: 70000,
      rightX: 70200,
      defenseY: 200,
      bandDepthPx: 126,
      ventProgress: 0.9,
      heatRatio: 0.7,
      flashEnabled: false,
      flashIntensity: 0,
      timeSec: 0,
      bounds: outOfRangeClip,
    });
    const oobStats = getFastWebGLGraphicsBatchStats(oobHarness.gfx)!;
    expect(oobStats.hasLegacySeg).toBe(false);
    expect(oobStats.legacyCmdCount).toBe(0);
    expect(oobStats.triCount).toBe(0);

    const spyOob = new ContractGraphicsSpy(true);
    drawSlagBleedHeatBand(spyOob, {
      leftX: 70000,
      rightX: 70200,
      defenseY: 200,
      bandDepthPx: 126,
      ventProgress: 0.9,
      heatRatio: 0.7,
      flashEnabled: false,
      flashIntensity: 0,
      timeSec: 0,
      bounds: outOfRangeClip,
    });
    expect(spyOob.finalizeOrphanCount()).toBe(0);
    expect(spyOob.ops.length).toBe(0);
  });

  it('[R8-P3-1] guards drawExpansionCombatPipStrip glyph vertices against 65536 overflow with 0 SEG_LEGACY and 0 orphan fillStyle', () => {
    const kinds: ReadonlyArray<'furnace' | 'capacitor'> = ['furnace', 'capacitor'];
    const filledCounts = [0, 3] as const;

    for (const kind of kinds) {
      for (const filledCount of filledCounts) {
        const harness = createRealFastWebGLHarness();
        drawExpansionCombatPipStrip(harness.gfx, {
          kind,
          x: 65530,
          y: 100,
          width: 5,
          height: 16,
          filledCount,
          armed: kind === 'furnace',
          cooling: false,
          flashEnabled: true,
          flashIntensity: 0.6,
        });
        const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
        expect(stats.hasLegacySeg, `${kind} filled=${filledCount} x=65530 hasLegacySeg`).toBe(false);
        expect(stats.legacyCmdCount, `${kind} filled=${filledCount} x=65530 legacyCmdCount`).toBe(0);
        harness.flushAndCollectXY();
        expect(harness.getLegacyRenderCalls(), `${kind} filled=${filledCount} legacyRenderCalls`).toBe(0);

        const spy = new ContractGraphicsSpy(true);
        drawExpansionCombatPipStrip(spy, {
          kind,
          x: 65530,
          y: 100,
          width: 5,
          height: 16,
          filledCount,
          armed: kind === 'furnace',
          cooling: false,
          flashEnabled: true,
          flashIntensity: 0.6,
        });
        expect(spy.finalizeOrphanCount(), `${kind} filled=${filledCount} x=65530 orphan`).toBe(0);
        expect(spy.nanCount, `${kind} filled=${filledCount} x=65530 nan`).toBe(0);

        // Also guard Y-edge overflow where y+h <= 65536 but glyph bottom y+13.2 > 65536
        const yHarness = createRealFastWebGLHarness();
        drawExpansionCombatPipStrip(yHarness.gfx, {
          kind,
          x: 100,
          y: 65525,
          width: 74,
          height: 5,
          filledCount,
          armed: kind === 'furnace',
          cooling: false,
          flashEnabled: false,
          flashIntensity: 0,
        });
        const yStats = getFastWebGLGraphicsBatchStats(yHarness.gfx)!;
        expect(yStats.hasLegacySeg, `${kind} filled=${filledCount} y=65525 hasLegacySeg`).toBe(false);
        expect(yStats.legacyCmdCount, `${kind} filled=${filledCount} y=65525 legacyCmdCount`).toBe(0);

        const ySpy = new ContractGraphicsSpy(true);
        drawExpansionCombatPipStrip(ySpy, {
          kind,
          x: 100,
          y: 65525,
          width: 74,
          height: 5,
          filledCount,
          armed: kind === 'furnace',
          cooling: false,
          flashEnabled: false,
          flashIntensity: 0,
        });
        expect(ySpy.finalizeOrphanCount(), `${kind} filled=${filledCount} y=65525 orphan`).toBe(0);
        expect(ySpy.nanCount, `${kind} filled=${filledCount} y=65525 nan`).toBe(0);
      }
    }
  });

  it('[R8-P3-2] enforces 6-bound 65536 width/height overflow guard on drawExpansionCombatPipStrip and drawUpgradeCardChrome', () => {
    const pipHarness = createRealFastWebGLHarness();
    drawExpansionCombatPipStrip(pipHarness.gfx, {
      kind: 'furnace',
      x: -40000,
      y: 100,
      width: 80000,
      height: 16,
      filledCount: 3,
      armed: true,
      flashEnabled: true,
      flashIntensity: 0.5,
    });
    drawExpansionCombatPipStrip(pipHarness.gfx, {
      kind: 'capacitor',
      x: 100,
      y: -40000,
      width: 74,
      height: 80000,
      filledCount: 2,
      cooling: false,
      flashEnabled: false,
      flashIntensity: 0,
    });
    const pipStats = getFastWebGLGraphicsBatchStats(pipHarness.gfx)!;
    expect(pipStats.hasLegacySeg).toBe(false);
    expect(pipStats.legacyCmdCount).toBe(0);
    expect(pipStats.triCount).toBe(0);

    const chromeHarness = createRealFastWebGLHarness();
    drawUpgradeCardChrome(chromeHarness.gfx, {
      x: -40000,
      y: 100,
      w: 80000,
      h: 164,
      chamfer: 10,
      archetype: 'thermal',
      rarity: 'relic',
      isHovered: true,
      isFieldTuning: false,
      hasSynergy: true,
      flashEnabled: true,
      flashIntensity: 0.7,
      visualTimeMs: 300,
    });
    drawUpgradeCardChrome(chromeHarness.gfx, {
      x: 100,
      y: -40000,
      w: 220,
      h: 80000,
      chamfer: 10,
      archetype: 'chain',
      rarity: 'rare',
      isHovered: false,
      isFieldTuning: false,
      hasSynergy: false,
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
    });
    const chromeStats = getFastWebGLGraphicsBatchStats(chromeHarness.gfx)!;
    expect(chromeStats.hasLegacySeg).toBe(false);
    expect(chromeStats.legacyCmdCount).toBe(0);
    expect(chromeStats.triCount).toBe(0);
  });

  it('[R8-P3-3] preserves styleSet on tiny/NaN radius in fillClippedOctagon and fillClippedHexagon and keeps exported constants frozen', () => {
    // Runtime tiny-radius callers hitting fillClippedOctagon & fillClippedHexagon (r <= 1e-6)
    const tinyOctHarness = createRealFastWebGLHarness();
    drawWeldDroneUnit(tinyOctHarness.gfx, {
      x: 200,
      y: 200,
      targetX: 280,
      targetY: 200,
      radiusPx: 1e-7,
      weldPulse: 0.5,
      tier0Boosted: false,
      timeSec: 0,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: HIGHWAY_BOUNDS,
    });
    drawCryoInversionHalo(tinyOctHarness.gfx, {
      x: 200,
      y: 200,
      radiusPx: 1e-7,
      activeRatio: 0.8,
      timeSec: 0,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: HIGHWAY_BOUNDS,
    });
    const tinyStats = getFastWebGLGraphicsBatchStats(tinyOctHarness.gfx)!;
    expect(tinyStats.hasLegacySeg).toBe(false);
    expect(tinyStats.legacyCmdCount).toBe(0);

    const tinySpy = new ContractGraphicsSpy(true);
    drawWeldDroneUnit(tinySpy, {
      x: 200,
      y: 200,
      targetX: 280,
      targetY: 200,
      radiusPx: 1e-7,
      weldPulse: 0.5,
      tier0Boosted: false,
      timeSec: 0,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: HIGHWAY_BOUNDS,
    });
    drawCryoInversionHalo(tinySpy, {
      x: 200,
      y: 200,
      radiusPx: 1e-7,
      activeRatio: 0.8,
      timeSec: 0,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: HIGHWAY_BOUNDS,
    });
    expect(tinySpy.finalizeOrphanCount()).toBe(0);
    expect(tinySpy.nanCount).toBe(0);

    // Direct helper contract verification: both fillClippedOctagon and fillClippedHexagon guard !Number.isFinite(r) || r <= 1e-6 and return styleSet
    const src = readFileSync(resolve(process.cwd(), 'src/render/cardFaceVisuals.ts'), 'utf8');
    const octMatch = src.match(/function fillClippedOctagon\([\s\S]*?return fillClippedConvexPolyInBufA/);
    const hexMatch = src.match(/function fillClippedHexagon\([\s\S]*?return fillClippedConvexPolyInBufA/);
    expect(octMatch, 'fillClippedOctagon definition found').not.toBeNull();
    expect(hexMatch, 'fillClippedHexagon definition found').not.toBeNull();
    expect(octMatch![0]).toMatch(/if\s*\(\s*!Number\.isFinite\(r\)\s*\|\|\s*r\s*<=\s*1e-6\s*\)\s*return\s+styleSet\s*;/);
    expect(hexMatch![0]).toMatch(/if\s*\(\s*!Number\.isFinite\(r\)\s*\|\|\s*r\s*<=\s*1e-6\s*\)\s*return\s+styleSet\s*;/);

    // Verify /*#__PURE__*/ Object.freeze(...) annotations preserve runtime immutability
    expect(Object.isFrozen(CARD_SURFACE_COLORS)).toBe(true);
    expect(Object.isFrozen(VISUAL_CARD_ARCHETYPES)).toBe(true);
    expect(Object.isFrozen(VISUAL_CARD_RARITIES)).toBe(true);
    expect(Object.isFrozen(ARCHETYPE_VISUAL_STYLES)).toBe(true);
    expect(Object.isFrozen(RARITY_VISUAL_STYLES)).toBe(true);
    expect(Object.isFrozen(BATCH4A_CARD_EMBLEM_IDS)).toBe(true);
    expect(Object.isFrozen(BATCH4B_CARD_EMBLEM_IDS)).toBe(true);
  });
});
