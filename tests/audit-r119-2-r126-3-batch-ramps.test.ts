import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  drawSettlementMilestoneExtras,
  drawTurretShowcaseModal,
  type SettlementMilestoneExtrasInput,
} from '../src/game/armoryShowcaseRenderer.ts';
import type { OnboardingViewState } from '../src/game/onboardingFlow.ts';
import {
  ONBOARDING_ROAD_HINT_RECT,
  ONBOARDING_TOUCH_COLORS,
  drawOnboardingCue,
} from '../src/game/onboardingTouchRenderer.ts';
import {
  SHOWCASE_TURRET_X,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import {
  BATCH4A_CARD_EMBLEM_IDS,
  BATCH4B_CARD_EMBLEM_IDS,
  VISUAL_CARD_ARCHETYPES,
  drawArchetypeVectorIcon,
  drawAsherExpansionMarkers,
  drawBatch4aCardEmblem,
  drawBatch4bCardEmblem,
  drawChamferedCardOutlineFast,
  drawChokeBoreFocusCones,
  drawClusterCinderletMine,
  drawCryoInversionHalo,
  drawElectricFilament,
  drawEmergencyBulkheadShutter,
  drawExpansionCombatPipStrip,
  drawFilamentSpawnPulse,
  drawGravityBarricadeBlast,
  drawGravityBarricadeUnit,
  drawKilnDraftWindOverlay,
  drawMiteredPolylineFast,
  drawPainShackleTether,
  drawPolygonOutlineFast,
  drawPolylineFast,
  drawQuenchCryoCone,
  drawRailCorridorTracks,
  drawShatterBreachCone,
  drawShredResonanceArc,
  drawSlagBleedHeatBand,
  drawSlagContagionLinkBurst,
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
  type WorldDeployableDrawInput,
} from '../src/render/cardFaceVisuals.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import {
  KNOCKBACK_BACKING_HEX,
  KNOCKBACK_CRIT_RIM_FLASH_HEX,
  KNOCKBACK_CRIT_RIM_STEADY_HEX,
  KNOCKBACK_FILL_DEFAULT_HEX,
  KNOCKBACK_NORMAL_RIM_FLASH_HEX,
  KNOCKBACK_NORMAL_RIM_STEADY_HEX,
  KNOCKBACK_REDLINE_RIM_FLASH_HEX,
  KNOCKBACK_REDLINE_RIM_STEADY_HEX,
  KNOCKBACK_SKID_EMBER_FLASH_HEX,
  KNOCKBACK_SKID_EMBER_STEADY_HEX,
  KNOCKBACK_SKID_NORMAL_FLASH_HEX,
  KNOCKBACK_SKID_NORMAL_STEADY_HEX,
  KnockbackAfterimagePool,
} from '../src/render/knockbackFeedback.ts';
import {
  TURRET_VISUALS_ASPHALT_HEX,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';
import type { AshlingVisualGraphicsLike } from '../src/render/ashlingVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Color, Luminance & Compositing Math
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

function unpackHex(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relLum(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const fg = unpackHex(fgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const f = blendFloat(fgHex, alpha, bg);
  return [Math.round(f[0]), Math.round(f[1]), Math.round(f[2])];
}

function contrastRatio(rgbA: Rgb, rgbB: Rgb): number {
  const la = relLum(rgbA);
  const lb = relLum(rgbB);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const AUDIT_SURFACES_9: ReadonlyArray<readonly [string, Rgb]> = [
  ['#090c11', unpackHex(0x090c11)],
  ['#0d1015', unpackHex(0x0d1015)],
  ['#181c23', unpackHex(0x181c23)],
  ['#25282f', unpackHex(0x25282f)],
  ['#2f343e', unpackHex(0x2f343e)],
  ['#333845', unpackHex(0x333845)],
  ['#4e5460', unpackHex(0x4e5460)],
  ['#685434', unpackHex(0x685434)],
  ['#bc8025', unpackHex(0xbc8025)],
];

const SHOWCASE_SURFACES_12: ReadonlyArray<readonly [string, Rgb]> = [
  ['#0b0e14', unpackHex(0x0b0e14)],
  ['#0d1015', unpackHex(0x0d1015)],
  ['#161922', unpackHex(0x161922)],
  ['#1a1e26', unpackHex(0x1a1e26)],
  ['#25282f', unpackHex(TURRET_VISUALS_ASPHALT_HEX)],
  ['#4b5563', unpackHex(0x4b5563)],
  ['#4e5460', unpackHex(0x4e5460)],
  ['#685434', unpackHex(0x685434)],
  ['#68748a', unpackHex(0x68748a)],
  ['#728196', unpackHex(0x728196)],
  ['#94a3b8', unpackHex(0x94a3b8)],
  ['#bc8025', unpackHex(0xbc8025)],
];

const CARD_BOUNDS: ClipBoundsRect = {
  minX: 46,
  maxX: 494,
  minY: 74,
  maxY: 820,
};

const HIGHWAY_CLIP: TurretClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 820,
};

// ---------------------------------------------------------------------------
// Real installFastWebGLGraphicsBatch Harness & Contract Spies
// ---------------------------------------------------------------------------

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

function createRealFastWebGLHarness() {
  const vertexCapacity = 16384;
  const buf = new ArrayBuffer(vertexCapacity * 7 * 4);
  const flushedXY: number[] = [];
  const pipeline: MockPipeline = {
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
    fillStyle() { return this; },
    fillGradientStyle() { return this; },
    lineStyle() { return this; },
    lineGradientStyle() { return this; },
    fillTriangle() { return this; },
    fillRect() { return this; },
    fillPoint() { return this; },
    strokeTriangle() { return this; },
    beginPath() { return this; },
    closePath() { return this; },
    fillPath() { return this; },
    fill() { return this; },
    strokePath() { return this; },
    stroke() { return this; },
    moveTo() { return this; },
    lineTo() { return this; },
    arc() { return this; },
    slice() { return this; },
    save() { return this; },
    restore() { return this; },
    translateCanvas() { return this; },
    scaleCanvas() { return this; },
    rotateCanvas() { return this; },
    renderWebGL() { legacyRenderCalls += 1; },
    renderCanvas() {},
    preDestroy() {},
  };

  expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);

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
    gfx: gfx as unknown as ProceduralGraphicsLike & { clear(): unknown },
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

class ProceduralSpyGraphics implements ProceduralGraphicsLike {
  public drawCalls = 0;
  public styleCalls = 0;
  public strokePathCalls = 0;
  public nonFiniteCount = 0;
  public maxAbsCoord = 0;
  private pendingFillStyle = false;
  public orphanFillStyles = 0;
  private curColor = 0;
  private curAlpha = 1;
  public readonly drawSignatures: string[] = [];

  public readonly fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  constructor(webgl: boolean) {
    if (webgl) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.recordCoords(x0, y0, x1, y1, x2, y2);
        this.pendingFillStyle = false;
        this.drawCalls += 1;
        this.drawSignatures.push(
          `tri:${this.curColor}:${this.curAlpha.toFixed(5)}:${x0.toFixed(2)},${y0.toFixed(2)},${x1.toFixed(2)},${y1.toFixed(2)},${x2.toFixed(2)},${y2.toFixed(2)}`,
        );
        return this;
      };
    }
  }

  private recordCoords(...vals: number[]): void {
    for (const v of vals) {
      if (!Number.isFinite(v)) {
        this.nonFiniteCount += 1;
      } else {
        const a = Math.abs(v);
        if (a > this.maxAbsCoord) this.maxAbsCoord = a;
      }
    }
  }

  fillStyle(color: number, alpha = 1): this {
    if (this.pendingFillStyle) {
      this.orphanFillStyles += 1;
    }
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteCount += 1;
    }
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.styleCalls += 1;
    this.pendingFillStyle = true;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    if (!Number.isFinite(lineWidth) || !Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteCount += 1;
    }
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.styleCalls += 1;
    return this;
  }

  beginPath(): this { return this; }
  moveTo(x: number, y: number): this { this.recordCoords(x, y); return this; }
  lineTo(x: number, y: number): this { this.recordCoords(x, y); return this; }
  closePath(): this { return this; }

  fillPath(): this {
    this.pendingFillStyle = false;
    this.drawCalls += 1;
    this.drawSignatures.push(`fillPath:${this.curColor}:${this.curAlpha.toFixed(5)}`);
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.drawCalls += 1;
    this.drawSignatures.push(`strokePath:${this.curColor}:${this.curAlpha.toFixed(5)}`);
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.recordCoords(x, y, x + w, y + h);
    this.pendingFillStyle = false;
    this.drawCalls += 1;
    this.drawSignatures.push(
      `rect:${this.curColor}:${this.curAlpha.toFixed(5)}:${x.toFixed(2)},${y.toFixed(2)},${w.toFixed(2)},${h.toFixed(2)}`,
    );
    return this;
  }

  finalizeOrphanCount(): number {
    return this.orphanFillStyles + (this.pendingFillStyle ? 1 : 0);
  }
}

interface RecordedStyleDraw {
  readonly color: number;
  readonly alpha: number;
}

class KnockbackSpyGraphics implements AshlingVisualGraphicsLike {
  public readonly shapes: RecordedStyleDraw[] = [];
  public strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    return this;
  }
  lineStyle(): this { return this; }
  fillRect(): this { return this; }
  fillTriangle(): this {
    this.shapes.push({ color: this.curColor, alpha: this.curAlpha });
    return this;
  }
  beginPath(): this { return this; }
  moveTo(): this { return this; }
  lineTo(): this { return this; }
  closePath(): this { return this; }
  fillPath(): this {
    this.shapes.push({ color: this.curColor, alpha: this.curAlpha });
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedTri {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

function createShowcaseRecorder() {
  let curColor = 0;
  let curAlpha = 1;
  let strokePathCalls = 0;
  let nonFiniteArgs = 0;
  const rects: RecordedRect[] = [];
  const tris: RecordedTri[] = [];
  const check = (...vals: number[]): void => {
    for (const v of vals) {
      if (!Number.isFinite(v)) nonFiniteArgs += 1;
    }
  };
  const g: GraphicsLike = {
    fillStyle(color: number, alpha = 1) {
      check(color, alpha);
      curColor = color >>> 0;
      curAlpha = alpha;
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      check(lineWidth, color, alpha);
    },
    fillRect(x: number, y: number, w: number, h: number) {
      check(x, y, w, h);
      rects.push({ x, y, w, h, color: curColor, alpha: curAlpha });
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      check(x0, y0, x1, y1, x2, y2);
      tris.push({ x0, y0, x1, y1, x2, y2, color: curColor, alpha: curAlpha });
    },
    beginPath() {},
    moveTo(x: number, y: number) { check(x, y); },
    lineTo(x: number, y: number) { check(x, y); },
    strokePath() { strokePathCalls += 1; },
  };
  return {
    g,
    rects,
    tris,
    getStrokePathCalls: () => strokePathCalls,
    getNonFiniteArgs: () => nonFiniteArgs,
  };
}

function diffAddedTris(
  baseline: readonly RecordedTri[],
  target: readonly RecordedTri[],
): RecordedTri[] {
  const baseKeys = new Set(
    baseline.map(
      (t) =>
        `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.x2.toFixed(2)},${t.y2.toFixed(2)},${t.color},${t.alpha.toFixed(5)}`,
    ),
  );
  const added: RecordedTri[] = [];
  for (const t of target) {
    const key = `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.x2.toFixed(2)},${t.y2.toFixed(2)},${t.color},${t.alpha.toFixed(5)}`;
    if (!baseKeys.has(key)) added.push(t);
  }
  return added;
}

function makeShowcaseState(overrides: Partial<TurretShowcaseRenderState> = {}): TurretShowcaseRenderState {
  return {
    open: true,
    mode: 'preview',
    turretDef: TURRET_BY_ID.ashrain,
    aimAngle: -Math.PI * 0.5,
    recoilPx: 0,
    heatRatio: 0.4,
    muzzleFlashAlpha: 0,
    elapsedMs: 300,
    dummies: [
      {
        id: 1,
        x: SHOWCASE_TURRET_X,
        y: 320,
        radius: 16,
        hpRatio: 0.7,
        shieldRatio: 0,
        flashAlpha: 0,
        alive: true,
        armored: false,
      },
    ],
    projectiles: [],
    burnZones: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    statBars: [],
    deliveryBadgeText: '高速弹幕',
    ...overrides,
  };
}

function assert101StepZeroDrops(
  label: string,
  sampleAtPct: (pct: number) => RecordedStyleDraw,
  surfaces: ReadonlyArray<readonly [string, Rgb]>,
  endpoints?: { readonly color0: number; readonly color100: number },
): void {
  let prevRaw = -1;
  const prevF = surfaces.map(() => -1);
  const prev8 = surfaces.map(() => -1);
  for (let pct = 0; pct <= 100; pct += 1) {
    const s = sampleAtPct(pct);
    if (endpoints && pct === 0) {
      expect(s.color, `${label} @0% color`).toBe(endpoints.color0);
    }
    if (endpoints && pct === 100) {
      expect(s.color, `${label} @100% color`).toBe(endpoints.color100);
    }
    const rawL = relLum(unpackHex(s.color));
    if (pct > 0) {
      expect(rawL, `${label} raw monotonic @${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prevRaw - 1e-12);
    }
    prevRaw = rawL;
    for (let si = 0; si < surfaces.length; si += 1) {
      const [sName, bg] = surfaces[si]!;
      const lF = relLum(blendFloat(s.color, s.alpha, bg));
      const l8 = relLum(blend8Bit(s.color, s.alpha, bg));
      if (pct > 0) {
        expect(lF, `${label} float monotonic over ${sName} @${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(
          prevF[si]! - 1e-12,
        );
        expect(l8, `${label} 8-bit monotonic over ${sName} @${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(
          prev8[si]! - 1e-12,
        );
      }
      prevF[si] = lF;
      prev8[si] = l8;
    }
  }
}

// ---------------------------------------------------------------------------
// 1. R119-2 [P1]: cardFaceVisuals.ts Fast-Batch 65_536 Atomic Guards & Batch 3/4 Coord Guards
// ---------------------------------------------------------------------------

describe('[R119-2 · P1] cardFaceVisuals.ts lower-level fast-batch atomic 65_536 guards & Batch 3/4 coord/radius guards', () => {
  it('1.1 enforces atomic 65_536 fast-batch rejection across fillPolyDisk, strokePolyRing, strokePolyArc, archetype icons, and Batch 4A/4B emblems (0 partial tris, 0 SEG_LEGACY, 0 orphan fillStyle)', () => {
    // A. fillPolyDisk straddling 65_536 (cx=65_530, r=20 -> cx+r=65_550 > 65_536) & >65_536 inside 1e6 (cx=100_000)
    for (const [label, cx, cy, r] of [
      ['straddle+X', 65_530, 100, 20],
      ['straddle-X', -65_530, 100, 20],
      ['straddle+Y', 100, 65_530, 20],
      ['beyond65536', 100_000, 100, 16],
    ] as const) {
      const harness = createRealFastWebGLHarness();
      harness.gfx.fillStyle(0xf59e0b, 0.9);
      fillPolyDisk(harness.gfx, cx, cy, r, 12);
      const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
      expect(stats.triCount, `fillPolyDisk ${label}: atomic 0 tris`).toBe(0);
      expect(stats.hasLegacySeg, `fillPolyDisk ${label}: 0 SEG_LEGACY`).toBe(false);
      expect(stats.legacyCmdCount, `fillPolyDisk ${label}: 0 legacyCmds`).toBe(0);
      harness.flushAndCollectXY();
      expect(harness.getLegacyRenderCalls(), `fillPolyDisk ${label}: 0 legacy renders`).toBe(0);

      const spy = new ProceduralSpyGraphics(true);
      fillPolyDisk(spy, cx, cy, r, 12);
      expect(spy.drawCalls, `fillPolyDisk spy ${label}: atomic 0 fallback triangles`).toBe(0);
      expect(spy.nonFiniteCount).toBe(0);
    }

    // Control: valid interior fillPolyDisk still hits pure SEG_FAST with exact 10 triangles
    {
      const harness = createRealFastWebGLHarness();
      harness.gfx.fillStyle(0xf59e0b, 0.9);
      fillPolyDisk(harness.gfx, 270, 360, 16, 12);
      const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
      expect(stats.triCount).toBe(10);
      expect(stats.hasLegacySeg).toBe(false);
      expect(stats.legacyCmdCount).toBe(0);
    }

    // B. strokePolyRing & strokePolyArc straddling 65_536 (unclipped & clipped with bounds=[65_500, 65_600]): atomic 0 draws, 0 half-ring tear, 0 SEG_LEGACY
    {
      const straddleBounds: ClipBoundsRect = { minX: 65_500, maxX: 65_600, minY: 0, maxY: 200 };
      for (const [label, b] of [
        ['unclipped', undefined],
        ['clipped[65500..65600]', straddleBounds],
      ] as const) {
        const harness = createRealFastWebGLHarness();
        strokePolyRing(harness.gfx, 65_530, 100, 20, 12, 2, 0xf59e0b, 0.9, b);
        strokePolyArc(harness.gfx, 65_530, 100, 20, -Math.PI * 0.5, Math.PI * 0.5, 8, 2, 0xf59e0b, 0.9, b);
        const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
        expect(stats.triCount, `straddling ${label} ring/arc emits 0 partial tris`).toBe(0);
        expect(stats.hasLegacySeg, `straddling ${label} ring/arc 0 SEG_LEGACY`).toBe(false);
        expect(stats.legacyCmdCount, `straddling ${label} ring/arc 0 legacyCmds`).toBe(0);

        const spy = new ProceduralSpyGraphics(true);
        strokePolyRing(spy, 65_530, 100, 20, 12, 2, 0xf59e0b, 0.9, b);
        strokePolyArc(spy, 65_530, 100, 20, -Math.PI * 0.5, Math.PI * 0.5, 8, 2, 0xf59e0b, 0.9, b);
        expect(spy.drawCalls, `straddling ${label} ring/arc spy emits 0 draws`).toBe(0);
        expect(spy.finalizeOrphanCount(), `straddling ${label} ring/arc 0 orphan fillStyle`).toBe(0);
        expect(spy.strokePathCalls).toBe(0);
      }

      // Control: clip rect strictly within [-65_536, 65_536] still clips and renders ring/arc in pure SEG_FAST
      const safeClipBounds: ClipBoundsRect = { minX: 65_400, maxX: 65_536, minY: 0, maxY: 200 };
      const okClipHarness = createRealFastWebGLHarness();
      strokePolyRing(okClipHarness.gfx, 65_530, 100, 20, 12, 2, 0xf59e0b, 0.9, safeClipBounds);
      strokePolyArc(okClipHarness.gfx, 65_530, 100, 20, -Math.PI * 0.5, Math.PI * 0.5, 8, 2, 0xf59e0b, 0.9, safeClipBounds);
      const okClipStats = getFastWebGLGraphicsBatchStats(okClipHarness.gfx)!;
      expect(okClipStats.triCount).toBeGreaterThan(0);
      expect(okClipStats.hasLegacySeg).toBe(false);
      expect(okClipStats.legacyCmdCount).toBe(0);

      // Control: ring fully <= 65_536 inside [65_500, 65_600] renders cleanly in pure SEG_FAST
      const okInsideHarness = createRealFastWebGLHarness();
      strokePolyRing(okInsideHarness.gfx, 65_516, 100, 10, 12, 2, 0xf59e0b, 0.9, straddleBounds);
      const okInsideStats = getFastWebGLGraphicsBatchStats(okInsideHarness.gfx)!;
      expect(okInsideStats.triCount).toBeGreaterThan(0);
      expect(okInsideStats.hasLegacySeg).toBe(false);
    }

    // C. drawArchetypeVectorIcon across all 6 archetypes straddling 65_536 (including small-size strokeW overhang: size=4 @ cy=65_534 & size=2 @ cx=65_535)
    for (const arch of VISUAL_CARD_ARCHETYPES) {
      for (const [label, cx, cy, sz] of [
        ['size24@65_530', 65_530, 100, 24],
        ['size4@cy=65_534', 200, 65_534, 4],
        ['size2@cx=65_535', 65_535, 200, 2],
      ] as const) {
        const harness = createRealFastWebGLHarness();
        drawArchetypeVectorIcon(harness.gfx, arch, cx, cy, sz, 0xd1545c);
        const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
        expect(stats.triCount, `icon ${arch} ${label}: atomic 0 tris`).toBe(0);
        expect(stats.hasLegacySeg, `icon ${arch} ${label}: 0 SEG_LEGACY`).toBe(false);
        expect(stats.legacyCmdCount, `icon ${arch} ${label}: 0 legacyCmds`).toBe(0);

        const spy = new ProceduralSpyGraphics(true);
        drawArchetypeVectorIcon(spy, arch, cx, cy, sz, 0xd1545c);
        expect(spy.drawCalls, `icon spy ${arch} ${label}: 0 draws`).toBe(0);
        expect(spy.finalizeOrphanCount(), `icon spy ${arch} ${label}: 0 orphan fillStyle`).toBe(0);
        expect(spy.strokePathCalls).toBe(0);
      }

      // Control: normal coord still emits triangles cleanly in pure SEG_FAST
      const okHarness = createRealFastWebGLHarness();
      drawArchetypeVectorIcon(okHarness.gfx, arch, 200, 200, 24, 0xd1545c);
      const okStats = getFastWebGLGraphicsBatchStats(okHarness.gfx)!;
      expect(okStats.triCount, `icon ${arch} valid emits tris`).toBeGreaterThan(0);
      expect(okStats.hasLegacySeg, `icon ${arch} valid 0 SEG_LEGACY`).toBe(false);
    }

    // D. drawBatch4aCardEmblem & drawBatch4bCardEmblem straddling 65_536 (including small-size strokeW overhang: size=4 @ cy=65_534 & size=2 @ cx=65_535)
    for (const [label, cx, cy, sz] of [
      ['size24@65_530', 65_530, 100, 24],
      ['size4@cy=65_534', 200, 65_534, 4],
      ['size2@cx=65_535', 65_535, 200, 2],
    ] as const) {
      for (const id of BATCH4A_CARD_EMBLEM_IDS) {
        const harness = createRealFastWebGLHarness();
        expect(drawBatch4aCardEmblem(harness.gfx, id, cx, cy, sz, 0x569bc2), `4A ${id} ${label}`).toBe(false);
        const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
        expect(stats.triCount, `4A ${id} ${label}: 0 tris`).toBe(0);
        expect(stats.hasLegacySeg, `4A ${id} ${label}: 0 SEG_LEGACY`).toBe(false);

        const spy = new ProceduralSpyGraphics(true);
        expect(drawBatch4aCardEmblem(spy, id, cx, cy, sz, 0x569bc2)).toBe(false);
        expect(spy.drawCalls, `4A spy ${id} ${label}: 0 draws`).toBe(0);
        expect(spy.finalizeOrphanCount(), `4A spy ${id} ${label}: 0 orphan fillStyle`).toBe(0);
      }
      for (const id of BATCH4B_CARD_EMBLEM_IDS) {
        const harness = createRealFastWebGLHarness();
        expect(drawBatch4bCardEmblem(harness.gfx, id, cx, cy, sz, 0xd1545c), `4B ${id} ${label}`).toBe(false);
        const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
        expect(stats.triCount, `4B ${id} ${label}: 0 tris`).toBe(0);
        expect(stats.hasLegacySeg, `4B ${id} ${label}: 0 SEG_LEGACY`).toBe(false);

        const spy = new ProceduralSpyGraphics(true);
        expect(drawBatch4bCardEmblem(spy, id, cx, cy, sz, 0xd1545c)).toBe(false);
        expect(spy.drawCalls, `4B spy ${id} ${label}: 0 draws`).toBe(0);
        expect(spy.finalizeOrphanCount(), `4B spy ${id} ${label}: 0 orphan fillStyle`).toBe(0);
      }
    }

    // E. drawUpgradeCardChrome at normal coords stays pure SEG_FAST (covers fillChamferedCard & fillChamferedPill)
    {
      const harness = createRealFastWebGLHarness();
      drawUpgradeCardChrome(harness.gfx, {
        x: 48,
        y: 216,
        w: 444,
        h: 164,
        chamfer: 10,
        archetype: 'thermal',
        rarity: 'relic',
        isHovered: true,
        isFieldTuning: false,
        hasSynergy: true,
        flashEnabled: true,
        flashIntensity: 0.75,
        visualTimeMs: 250,
      });
      const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
      expect(stats.triCount).toBeGreaterThan(0);
      expect(stats.hasLegacySeg).toBe(false);
      expect(stats.legacyCmdCount).toBe(0);
    }

    // F. drawChamferedCardOutlineFast, drawPolygonOutlineFast, drawPolylineFast & drawMiteredPolylineFast straddling 65_536 -> 0 partial quads, 0 orphan fillStyle, 0 SEG_LEGACY
    {
      const straddleBounds: ClipBoundsRect = { minX: 65_500, maxX: 65_600, minY: 0, maxY: 200 };
      const outlineProbes: ReadonlyArray<{ readonly name: string; readonly run: (g: ProceduralGraphicsLike) => void }> = [
        {
          name: 'drawChamferedCardOutlineFast(normal 6-quad straddle)',
          run: (g) => drawChamferedCardOutlineFast(g, 65_520, 100, 40, 40, 6, 2, 0xd9b25f, 0.96, false),
        },
        {
          name: 'drawChamferedCardOutlineFast(outExp overhang)',
          run: (g) => drawChamferedCardOutlineFast(g, 65_500, 100, 36, 40, 6, 2, 0xd9b25f, 0.96, false),
        },
        {
          name: 'drawChamferedCardOutlineFast(degenerate fill straddle)',
          run: (g) => drawChamferedCardOutlineFast(g, 65_530, 100, 10, 10, 2, 12, 0xd9b25f, 0.96, false),
        },
        {
          name: 'drawPolygonOutlineFast(unclipped straddle)',
          run: (g) => drawPolygonOutlineFast(g, new Float64Array([65_510, 80, 65_550, 80, 65_550, 120, 65_510, 120]), 4, 2, 0x569bc2, 0.9),
        },
        {
          name: 'drawPolygonOutlineFast(clipped[65500..65600] straddle)',
          run: (g) => drawPolygonOutlineFast(g, new Float64Array([65_510, 80, 65_550, 80, 65_550, 120, 65_510, 120]), 4, 2, 0x569bc2, 0.9, straddleBounds),
        },
        {
          name: 'drawPolylineFast(unclipped straddle)',
          run: (g) => drawPolylineFast(g, new Float64Array([65_510, 100, 65_530, 100, 65_550, 120]), 3, 2, 0xf59e0b, 0.9),
        },
        {
          name: 'drawPolylineFast(clipped[65500..65600] straddle)',
          run: (g) => drawPolylineFast(g, new Float64Array([65_510, 100, 65_530, 100, 65_550, 120]), 3, 2, 0xf59e0b, 0.9, straddleBounds),
        },
        {
          name: 'drawMiteredPolylineFast(unclipped straddle)',
          run: (g) => drawMiteredPolylineFast(g, new Float64Array([65_510, 100, 65_530, 100, 65_550, 120]), 3, 2, 0x3ec8e8, 0.9),
        },
        {
          name: 'drawMiteredPolylineFast(miter-expand overhang)',
          run: (g) => drawMiteredPolylineFast(g, new Float64Array([65_510, 100, 65_535.5, 100, 65_520, 120]), 3, 2, 0x3ec8e8, 0.9),
        },
        {
          name: 'drawMiteredPolylineFast(clipped[65500..65600] straddle)',
          run: (g) => drawMiteredPolylineFast(g, new Float64Array([65_510, 100, 65_530, 100, 65_550, 120]), 3, 2, 0x3ec8e8, 0.9, straddleBounds),
        },
      ];

      for (const p of outlineProbes) {
        const harness = createRealFastWebGLHarness();
        p.run(harness.gfx);
        const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
        expect(stats.triCount, `${p.name}: 0 partial quads`).toBe(0);
        expect(stats.hasLegacySeg, `${p.name}: 0 SEG_LEGACY`).toBe(false);
        expect(stats.legacyCmdCount, `${p.name}: 0 legacyCmds`).toBe(0);

        const spy = new ProceduralSpyGraphics(true);
        p.run(spy);
        expect(spy.drawCalls, `${p.name} spy: 0 draws`).toBe(0);
        expect(spy.finalizeOrphanCount(), `${p.name} spy: 0 orphan fillStyle`).toBe(0);
        expect(spy.strokePathCalls, `${p.name} spy: 0 strokePath`).toBe(0);
      }

      // Control: all 4 outline/polyline helpers render cleanly inside 65_536 in pure SEG_FAST
      const okHarness = createRealFastWebGLHarness();
      drawChamferedCardOutlineFast(okHarness.gfx, 100, 100, 80, 50, 6, 2, 0xd9b25f, 0.96, false);
      drawPolygonOutlineFast(okHarness.gfx, new Float64Array([100, 80, 140, 80, 140, 120, 100, 120]), 4, 2, 0x569bc2, 0.9);
      drawPolylineFast(okHarness.gfx, new Float64Array([100, 100, 120, 100, 140, 120]), 3, 2, 0xf59e0b, 0.9);
      drawMiteredPolylineFast(okHarness.gfx, new Float64Array([100, 100, 120, 100, 140, 120]), 3, 2, 0x3ec8e8, 0.9);
      const okStats = getFastWebGLGraphicsBatchStats(okHarness.gfx)!;
      expect(okStats.triCount).toBeGreaterThan(0);
      expect(okStats.hasLegacySeg).toBe(false);
      expect(okStats.legacyCmdCount).toBe(0);
    }

    // G. drawShatterBreachCone, drawWorldDeployable (65_530 & 70_000), drawQuenchCryoCone, drawPainShackleTether & drawAsherExpansionMarkers on (65_536, 1e6] -> 0 orphan fillStyle, 0 partial tris, 0 SEG_LEGACY
    {
      const highClip: ClipBoundsRect = { minX: 69_800, maxX: 70_400, minY: 200, maxY: 800 };
      const depOpts = { flashEnabled: true, flashIntensity: 1, visualTimeMs: 250, reducedMotion: false } as const;
      const makeDep = (kind: WorldDeployableDrawInput['kind'], x: number): WorldDeployableDrawInput => ({
        kind,
        x,
        y: 500,
        radius: 14,
        side: -1,
        remainingTicks: 300,
        maxTicks: 600,
        relayCooldownTicks: 0,
        actionCooldownTicks: 0,
        ammoCharges: 3,
        maxAmmoCharges: 4,
      });

      const highCoordProbes: ReadonlyArray<{ readonly name: string; readonly run: (g: ProceduralGraphicsLike) => void }> = [
        {
          name: 'drawShatterBreachCone@70_000(unclipped)',
          run: (g) => drawShatterBreachCone(g, { x: 70_000, y: 500, dirAngle: -Math.PI * 0.5, lengthPx: 110, halfAngleRad: 0.55, progress: 0.25, flashEnabled: true, flashIntensity: 1, seed: 40 }),
        },
        {
          name: 'drawShatterBreachCone@70_000(clipped)',
          run: (g) => drawShatterBreachCone(g, { x: 70_000, y: 500, dirAngle: -Math.PI * 0.5, lengthPx: 110, halfAngleRad: 0.55, progress: 0.25, flashEnabled: true, flashIntensity: 1, seed: 40, bounds: highClip }),
        },
        {
          name: 'drawWorldDeployable(shoulder_autocannon@65_530)',
          run: (g) => drawWorldDeployable(g, makeDep('shoulder_autocannon', 65_530), depOpts),
        },
        {
          name: 'drawWorldDeployable(shoulder_autocannon@70_000)',
          run: (g) => drawWorldDeployable(g, makeDep('shoulder_autocannon', 70_000), depOpts),
        },
        {
          name: 'drawWorldDeployable(arc_pylon@65_530)',
          run: (g) => drawWorldDeployable(g, makeDep('arc_pylon', 65_530), depOpts),
        },
        {
          name: 'drawWorldDeployable(arc_pylon@70_000)',
          run: (g) => drawWorldDeployable(g, makeDep('arc_pylon', 70_000), depOpts),
        },
        {
          name: 'drawWorldDeployable(fallback@65_530)',
          run: (g) => drawWorldDeployable(g, makeDep('unknown_fallback' as WorldDeployableDrawInput['kind'], 65_530), depOpts),
        },
        {
          name: 'drawWorldDeployable(fallback@70_000)',
          run: (g) => drawWorldDeployable(g, makeDep('unknown_fallback' as WorldDeployableDrawInput['kind'], 70_000), depOpts),
        },
        {
          name: 'drawQuenchCryoCone@70_000(unclipped)',
          run: (g) => drawQuenchCryoCone(g, 70_000, 500, -Math.PI * 0.5, 120, 0.55, 0.25, { flashEnabled: true, flashIntensity: 1, seed: 23 }),
        },
        {
          name: 'drawQuenchCryoCone@70_000(clipped)',
          run: (g) => drawQuenchCryoCone(g, 70_000, 500, -Math.PI * 0.5, 120, 0.55, 0.25, { flashEnabled: true, flashIntensity: 1, seed: 23, clipBounds: highClip }),
        },
        {
          name: 'drawPainShackleTether@70_000(unclipped)',
          run: (g) => drawPainShackleTether(g, 70_000, 500, 70_120, 540, 0.6, 0.3, { flashEnabled: true, flashIntensity: 1 }),
        },
        {
          name: 'drawPainShackleTether@70_000(clipped)',
          run: (g) => drawPainShackleTether(g, 70_000, 500, 70_120, 540, 0.6, 0.3, { flashEnabled: true, flashIntensity: 1, clipBounds: highClip }),
        },
        {
          name: 'drawPainShackleTether@70_000(coincident)',
          run: (g) => drawPainShackleTether(g, 70_000, 500, 70_000, 500, 0.6, 0.3, { flashEnabled: true, flashIntensity: 1 }),
        },
        {
          name: 'drawAsherExpansionMarkers@70_000(unclipped)',
          run: (g) => drawAsherExpansionMarkers(g, 70_000, 500, 16, { ruptureActive: true, emberCharges: 4, arcAnchorActive: true }, { flashEnabled: true, flashIntensity: 1 }),
        },
        {
          name: 'drawAsherExpansionMarkers@70_000(clipped)',
          run: (g) => drawAsherExpansionMarkers(g, 70_000, 500, 16, { ruptureActive: true, emberCharges: 4, arcAnchorActive: true }, { flashEnabled: true, flashIntensity: 1, clipBounds: highClip }),
        },
      ];

      for (const p of highCoordProbes) {
        const harness = createRealFastWebGLHarness();
        p.run(harness.gfx);
        const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
        expect(stats.triCount, `${p.name}: 0 partial tris`).toBe(0);
        expect(stats.hasLegacySeg, `${p.name}: 0 SEG_LEGACY`).toBe(false);
        expect(stats.legacyCmdCount, `${p.name}: 0 legacyCmds`).toBe(0);

        const spy = new ProceduralSpyGraphics(true);
        p.run(spy);
        expect(spy.drawCalls, `${p.name} spy: 0 draws`).toBe(0);
        expect(spy.styleCalls, `${p.name} spy: 0 styleCalls`).toBe(0);
        expect(spy.finalizeOrphanCount(), `${p.name} spy: 0 orphan fillStyle`).toBe(0);
        expect(spy.strokePathCalls, `${p.name} spy: 0 strokePath`).toBe(0);
      }
    }
  });

  it('1.2 guards all Batch 3/4 public card-face draw functions & emblems against ±1e308 / ±1e7 coords, extreme/negative/NaN radii, and null g/opts (0 throws, 0 draws, 0 style calls, 0 NaN, 0 SEG_LEGACY)', () => {
    const nullG = null as unknown as ProceduralGraphicsLike;
    const validBase = {
      flashEnabled: true,
      flashIntensity: 1,
    } as const;

    const nullCalls: ReadonlyArray<{ readonly name: string; readonly run: () => void }> = [
      { name: 'drawBatch4bCardEmblem(null g)', run: () => drawBatch4bCardEmblem(nullG, 'tide-volatile-ashfall', 100, 100, 24, 0xd1545c) },
      { name: 'drawBatch4aCardEmblem(null g)', run: () => drawBatch4aCardEmblem(nullG, 'tide-kiln-draft-bellows', 100, 100, 24, 0xdb7e2e) },
      { name: 'drawCryoInversionHalo(null)', run: () => { drawCryoInversionHalo(nullG, { x: 270, y: 500, radiusPx: 30, activeRatio: 1, timeSec: 0, ...validBase }); drawCryoInversionHalo(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawTerminalExecutionSlash(null)', run: () => { drawTerminalExecutionSlash(nullG, { x: 270, y: 500, radiusPx: 30, angleRad: 0, progress: 0.3, refunded: true, ...validBase }); drawTerminalExecutionSlash(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawClusterCinderletMine(null)', run: () => { drawClusterCinderletMine(nullG, { x: 270, y: 500, radiusPx: 30, fuseRatio: 0.8, mode: 'detonate', progress: 0.3, ...validBase }); drawClusterCinderletMine(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawTrenchBaffleSpikePulse(null)', run: () => { drawTrenchBaffleSpikePulse(nullG, { x: 270, y: 800, radiusPx: 70, progress: 0.3, ...validBase }); drawTrenchBaffleSpikePulse(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawWeldDroneUnit(null)', run: () => { drawWeldDroneUnit(nullG, { x: 200, y: 700, targetX: 270, targetY: 820, radiusPx: 14, tier0Boosted: true, weldPulse: 0.8, timeSec: 0, ...validBase }); drawWeldDroneUnit(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawSlagBleedHeatBand(null)', run: () => { drawSlagBleedHeatBand(nullG, { leftX: 50, rightX: 490, defenseY: 820, bandDepthPx: 90, ventProgress: 0.5, heatRatio: 0.8, timeSec: 0, ...validBase }); drawSlagBleedHeatBand(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawChokeBoreFocusCones(null)', run: () => { drawChokeBoreFocusCones(nullG, { x: 270, y: 820, aimAngle: -Math.PI / 2, rangePx: 200, halfAngleRad: 0.12, focusRatio: 0.9, ...validBase }); drawChokeBoreFocusCones(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawSlagContagionLinkBurst(null)', run: () => { drawSlagContagionLinkBurst(nullG, { x: 270, y: 400, radiusPx: 90, progress: 0.3, ...validBase }); drawSlagContagionLinkBurst(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawShredResonanceArc(null)', run: () => { drawShredResonanceArc(nullG, { fromX: 200, fromY: 400, toX: 340, toY: 360, shredRatio: 0.8, progress: 0.3, ...validBase }); drawShredResonanceArc(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawEmergencyBulkheadShutter(null)', run: () => { drawEmergencyBulkheadShutter(nullG, { leftX: 50, rightX: 490, y: 820, active: true, remainingRatio: 0.8, ...validBase }); drawEmergencyBulkheadShutter(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawExpansionCombatPipStrip(null)', run: () => { drawExpansionCombatPipStrip(nullG, { kind: 'furnace', x: 100, y: 840, filledCount: 3, ...validBase }); drawExpansionCombatPipStrip(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawVolatileAshfallShellCue(null)', run: () => { drawVolatileAshfallShellCue(nullG, { x: 270, y: 400, radiusPx: 16, ...validBase }); drawVolatileAshfallShellCue(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawVolatileAshfallBlast(null)', run: () => { drawVolatileAshfallBlast(nullG, { x: 270, y: 400, radiusPx: 72, hitTurret: true, progress: 0.2, ...validBase }); drawVolatileAshfallBlast(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawThermalShieldCapacitorPulse(null)', run: () => { drawThermalShieldCapacitorPulse(nullG, { x: 270, y: 780, radiusPx: 30, cancelledOverheat: true, progress: 0.2, ...validBase }); drawThermalShieldCapacitorPulse(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawThermalSinkTower(null)', run: () => { drawThermalSinkTower(nullG, { x: 270, y: 500, radiusPx: 16, auraRadiusPx: 95, remainingRatio: 0.8, ...validBase }); drawThermalSinkTower(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawGravityBarricadeUnit(null)', run: () => { drawGravityBarricadeUnit(nullG, { x: 160, y: 500, radiusPx: 16, side: -1, hpRatio: 0.8, funnelRadiusPx: 150, ...validBase }); drawGravityBarricadeUnit(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawGravityBarricadeBlast(null)', run: () => { drawGravityBarricadeBlast(nullG, { x: 160, y: 500, radiusPx: 80, side: -1, progress: 0.2, ...validBase }); drawGravityBarricadeBlast(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawKilnDraftWindOverlay(null)', run: () => { drawKilnDraftWindOverlay(nullG, { active: true, leftX: 50, rightX: 490, topY: 100, bottomY: 820, activeRatio: 0.8, ...validBase }); drawKilnDraftWindOverlay(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawRailCorridorTracks(null)', run: () => { drawRailCorridorTracks(nullG, { leftRailX: 160, rightRailX: 380, topY: 120, bottomY: 800, ...validBase }); drawRailCorridorTracks(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawShatterBreachCone(null)', run: () => { drawShatterBreachCone(nullG, { x: 270, y: 500, dirAngle: -Math.PI / 2, lengthPx: 110, halfAngleRad: 0.5, progress: 0.2, ...validBase }); drawShatterBreachCone(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawElectricFilament(null)', run: () => { drawElectricFilament(nullG, { x1: 160, y1: 300, x2: 380, y2: 400, remainingRatio: 0.8, ...validBase }); drawElectricFilament(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawFilamentSpawnPulse(null)', run: () => { drawFilamentSpawnPulse(nullG, { x1: 160, y1: 300, x2: 380, y2: 400, progress: 0.2, ...validBase }); drawFilamentSpawnPulse(new ProceduralSpyGraphics(true), null as never); } },
      { name: 'drawSlagPlateBarrierCue(null)', run: () => { drawSlagPlateBarrierCue(nullG, { x: 270, y: 800, radiusPx: 26, barrierRatio: 0.8, ...validBase }); drawSlagPlateBarrierCue(new ProceduralSpyGraphics(true), null as never); } },
    ];
    for (const c of nullCalls) {
      expect(c.run, `${c.name} does not throw`).not.toThrow();
    }

    const extremeProbes: ReadonlyArray<{ readonly name: string; readonly run: (g: ProceduralGraphicsLike) => void }> = [
      {
        name: 'drawBatch4bCardEmblem(±1e308/±1e7/huge size)',
        run: (g) => {
          expect(drawBatch4bCardEmblem(g, 'tide-volatile-ashfall', 1e308, 120, 24, 0xd1545c)).toBe(false);
          expect(drawBatch4bCardEmblem(g, 'tide-volatile-ashfall', 120, -1e7, 24, 0xd1545c)).toBe(false);
          expect(drawBatch4bCardEmblem(g, 'tide-volatile-ashfall', 120, 120, 1e308, 0xd1545c)).toBe(false);
          expect(drawBatch4bCardEmblem(g, 'tide-volatile-ashfall', 120, 120, -5, 0xd1545c)).toBe(false);
        },
      },
      {
        name: 'drawBatch4aCardEmblem(±1e308/±1e7/huge size)',
        run: (g) => {
          expect(drawBatch4aCardEmblem(g, 'tide-kiln-draft-bellows', -1e308, 120, 24, 0xdb7e2e)).toBe(false);
          expect(drawBatch4aCardEmblem(g, 'tide-kiln-draft-bellows', 120, 1e7, 24, 0xdb7e2e)).toBe(false);
          expect(drawBatch4aCardEmblem(g, 'tide-kiln-draft-bellows', 120, 120, 1e5, 0xdb7e2e)).toBe(false);
          expect(drawBatch4aCardEmblem(g, 'tide-kiln-draft-bellows', 120, 120, Number.NaN, 0xdb7e2e)).toBe(false);
        },
      },
      {
        name: 'drawVacuumSlipstreamLane(±1e308/±1e7/bad halfWidthPx)',
        run: (g) => {
          drawVacuumSlipstreamLane(g, { x0: 1e7, y0: 200, x1: 360, y1: 400, halfWidthPx: 24, ...validBase });
          drawVacuumSlipstreamLane(g, { x0: 140, y0: -1e308, x1: 360, y1: 400, halfWidthPx: 24, ...validBase });
          drawVacuumSlipstreamLane(g, { x0: 140, y0: 200, x1: 360, y1: 400, halfWidthPx: 1e308, ...validBase });
          drawVacuumSlipstreamLane(g, { x0: 140, y0: 200, x1: 360, y1: 400, halfWidthPx: -5, ...validBase });
          drawVacuumSlipstreamLane(g, { x0: 140, y0: 200, x1: 360, y1: 400, halfWidthPx: Number.NaN, ...validBase });
        },
      },
      {
        name: 'drawCryoInversionHalo(±1e308/±1e7/bad radius)',
        run: (g) => {
          drawCryoInversionHalo(g, { x: 1e7, y: 500, radiusPx: 30, activeRatio: 1, timeSec: 0, ...validBase });
          drawCryoInversionHalo(g, { x: 270, y: -1e308, radiusPx: 30, activeRatio: 1, timeSec: 0, ...validBase });
          drawCryoInversionHalo(g, { x: 270, y: 500, radiusPx: 1e308, activeRatio: 1, timeSec: 0, ...validBase });
          drawCryoInversionHalo(g, { x: 270, y: 500, radiusPx: -5, activeRatio: 1, timeSec: 0, ...validBase });
        },
      },
      {
        name: 'drawTerminalExecutionSlash(±1e308/±1e7/bad radius/angle)',
        run: (g) => {
          drawTerminalExecutionSlash(g, { x: 1e7, y: 500, radiusPx: 30, angleRad: 0, progress: 0.2, refunded: true, ...validBase });
          drawTerminalExecutionSlash(g, { x: 270, y: 500, radiusPx: 1e5, angleRad: 0, progress: 0.2, refunded: false, ...validBase });
          drawTerminalExecutionSlash(g, { x: 270, y: 500, radiusPx: 30, angleRad: 1e308, progress: 0.2, refunded: true, ...validBase });
        },
      },
      {
        name: 'drawClusterCinderletMine(±1e308/±1e7/bad radius)',
        run: (g) => {
          drawClusterCinderletMine(g, { x: -1e7, y: 500, radiusPx: 30, fuseRatio: 0.8, mode: 'armed', progress: 0, ...validBase });
          drawClusterCinderletMine(g, { x: 270, y: 1e308, radiusPx: 30, fuseRatio: 1, mode: 'detonate', progress: 0.2, ...validBase });
          drawClusterCinderletMine(g, { x: 270, y: 500, radiusPx: 1e308, fuseRatio: 1, mode: 'detonate', progress: 0.2, ...validBase });
        },
      },
      {
        name: 'drawTrenchBaffleSpikePulse(±1e308/±1e7/bad radius)',
        run: (g) => {
          drawTrenchBaffleSpikePulse(g, { x: 1e7, y: 800, radiusPx: 70, progress: 0.2, ...validBase });
          drawTrenchBaffleSpikePulse(g, { x: 270, y: 800, radiusPx: 1e308, progress: 0.2, ...validBase });
        },
      },
      {
        name: 'drawWeldDroneUnit(±1e308/±1e7/bad radius)',
        run: (g) => {
          drawWeldDroneUnit(g, { x: 1e7, y: 700, targetX: 270, targetY: 820, radiusPx: 14, tier0Boosted: true, weldPulse: 0.8, timeSec: 0, ...validBase });
          drawWeldDroneUnit(g, { x: 200, y: 700, targetX: -1e308, targetY: 820, radiusPx: 14, tier0Boosted: true, weldPulse: 0.8, timeSec: 0, ...validBase });
          drawWeldDroneUnit(g, { x: 200, y: 700, targetX: 270, targetY: 820, radiusPx: 1e5, tier0Boosted: true, weldPulse: 0.8, timeSec: 0, ...validBase });
        },
      },
      {
        name: 'drawSlagBleedHeatBand(±1e308/±1e7/bad depth)',
        run: (g) => {
          drawSlagBleedHeatBand(g, { leftX: -1e7, rightX: 490, defenseY: 820, bandDepthPx: 90, ventProgress: 0.5, heatRatio: 0.8, timeSec: 0, ...validBase });
          drawSlagBleedHeatBand(g, { leftX: 50, rightX: 490, defenseY: 1e308, bandDepthPx: 90, ventProgress: 0.5, heatRatio: 0.8, timeSec: 0, ...validBase });
          drawSlagBleedHeatBand(g, { leftX: 50, rightX: 490, defenseY: 820, bandDepthPx: 1e308, ventProgress: 0.5, heatRatio: 0.8, timeSec: 0, ...validBase });
        },
      },
      {
        name: 'drawChokeBoreFocusCones(±1e308/±1e7/bad range/angle)',
        run: (g) => {
          drawChokeBoreFocusCones(g, { x: 1e7, y: 820, aimAngle: -Math.PI / 2, rangePx: 200, halfAngleRad: 0.12, focusRatio: 0.9, ...validBase });
          drawChokeBoreFocusCones(g, { x: 270, y: 820, aimAngle: 1e308, rangePx: 200, halfAngleRad: 0.12, focusRatio: 0.9, ...validBase });
          drawChokeBoreFocusCones(g, { x: 270, y: 820, aimAngle: -Math.PI / 2, rangePx: 1e308, halfAngleRad: 0.12, focusRatio: 0.9, ...validBase });
        },
      },
      {
        name: 'drawSlagContagionLinkBurst(±1e308/±1e7/bad radius & bad target)',
        run: (g) => {
          drawSlagContagionLinkBurst(g, { x: 1e7, y: 400, radiusPx: 90, progress: 0.2, ...validBase });
          drawSlagContagionLinkBurst(g, { x: 270, y: -1e308, radiusPx: 90, progress: 0.2, ...validBase });
          drawSlagContagionLinkBurst(g, { x: 270, y: 400, radiusPx: 1e308, progress: 0.2, ...validBase });
          drawSlagContagionLinkBurst(g, { x: 270, y: 400, radiusPx: 90, progress: 0.2, targets: [{ x: 1e308, y: 400 }], ...validBase });
        },
      },
      {
        name: 'drawShredResonanceArc(±1e308/±1e7/bad impactRadiusPx)',
        run: (g) => {
          drawShredResonanceArc(g, { fromX: -1e308, fromY: 400, toX: 340, toY: 360, shredRatio: 0.8, progress: 0.2, ...validBase });
          drawShredResonanceArc(g, { fromX: 200, fromY: 400, toX: 1e7, toY: 360, shredRatio: 0.8, progress: 0.2, ...validBase });
          drawShredResonanceArc(g, { fromX: 200, fromY: 400, toX: 340, toY: 360, impactRadiusPx: 1e308, shredRatio: 0.8, progress: 0.2, ...validBase });
        },
      },
      {
        name: 'drawEmergencyBulkheadShutter(±1e308/±1e7/bad height/non-bool active)',
        run: (g) => {
          drawEmergencyBulkheadShutter(g, { leftX: -1e7, rightX: 490, y: 820, active: true, remainingRatio: 0.8, ...validBase });
          drawEmergencyBulkheadShutter(g, { leftX: 50, rightX: 490, y: 820, heightPx: 1e308, active: true, remainingRatio: 0.8, ...validBase });
          drawEmergencyBulkheadShutter(g, { leftX: 50, rightX: 490, y: 820, active: 'true' as unknown as boolean, remainingRatio: 0.8, ...validBase });
        },
      },
      {
        name: 'drawExpansionCombatPipStrip(±1e308/±1e7)',
        run: (g) => {
          drawExpansionCombatPipStrip(g, { kind: 'furnace', x: 1e7, y: 840, filledCount: 3, ...validBase });
          drawExpansionCombatPipStrip(g, { kind: 'capacitor', x: 100, y: -1e308, filledCount: 3, ...validBase });
          drawExpansionCombatPipStrip(g, { kind: 'furnace', x: 100, y: 840, width: 1e308, height: 16, filledCount: 3, ...validBase });
        },
      },
      {
        name: 'drawVolatileAshfallShellCue(±1e308/±1e7/bad radius)',
        run: (g) => {
          drawVolatileAshfallShellCue(g, { x: 1e7, y: 400, radiusPx: 16, ...validBase });
          drawVolatileAshfallShellCue(g, { x: 270, y: 400, radiusPx: 1e308, ...validBase });
        },
      },
      {
        name: 'drawVolatileAshfallBlast(±1e308/±1e7/bad radius)',
        run: (g) => {
          drawVolatileAshfallBlast(g, { x: -1e7, y: 400, radiusPx: 72, hitTurret: true, progress: 0.2, ...validBase });
          drawVolatileAshfallBlast(g, { x: 270, y: 400, radiusPx: 1e308, hitTurret: false, progress: 0.2, ...validBase });
        },
      },
      {
        name: 'drawThermalShieldCapacitorPulse(±1e308/±1e7/bad radius)',
        run: (g) => {
          drawThermalShieldCapacitorPulse(g, { x: 1e7, y: 780, radiusPx: 30, cancelledOverheat: true, progress: 0.2, ...validBase });
          drawThermalShieldCapacitorPulse(g, { x: 270, y: -1e308, radiusPx: 30, cancelledOverheat: false, progress: 0.2, ...validBase });
          drawThermalShieldCapacitorPulse(g, { x: 270, y: 780, radiusPx: 1e308, cancelledOverheat: true, progress: 0.2, ...validBase });
        },
      },
      {
        name: 'drawThermalSinkTower(±1e308/±1e7/bad radius/aura)',
        run: (g) => {
          drawThermalSinkTower(g, { x: 1e7, y: 500, radiusPx: 16, auraRadiusPx: 95, remainingRatio: 0.8, ...validBase });
          drawThermalSinkTower(g, { x: 270, y: 500, radiusPx: 1e5, auraRadiusPx: 95, remainingRatio: 0.8, ...validBase });
          drawThermalSinkTower(g, { x: 270, y: 500, radiusPx: 16, auraRadiusPx: 1e308, remainingRatio: 0.8, ...validBase });
        },
      },
      {
        name: 'drawGravityBarricadeUnit(±1e308/±1e7/bad radius/funnel)',
        run: (g) => {
          drawGravityBarricadeUnit(g, { x: -1e7, y: 500, radiusPx: 16, side: -1, hpRatio: 0.8, funnelRadiusPx: 150, ...validBase });
          drawGravityBarricadeUnit(g, { x: 160, y: 500, radiusPx: 1e308, side: 1, hpRatio: 0.8, funnelRadiusPx: 150, ...validBase });
          drawGravityBarricadeUnit(g, { x: 160, y: 500, radiusPx: 16, side: -1, hpRatio: 0.8, funnelRadiusPx: 1e5, ...validBase });
        },
      },
      {
        name: 'drawGravityBarricadeBlast(±1e308/±1e7/bad radius)',
        run: (g) => {
          drawGravityBarricadeBlast(g, { x: 1e7, y: 500, radiusPx: 80, side: -1, progress: 0.2, ...validBase });
          drawGravityBarricadeBlast(g, { x: 160, y: 500, radiusPx: 1e308, side: 1, progress: 0.2, ...validBase });
        },
      },
      {
        name: 'drawKilnDraftWindOverlay(±1e308/±1e7/non-bool active)',
        run: (g) => {
          drawKilnDraftWindOverlay(g, { active: true, leftX: -1e7, rightX: 490, topY: 100, bottomY: 820, activeRatio: 0.8, ...validBase });
          drawKilnDraftWindOverlay(g, { active: true, leftX: 50, rightX: 490, topY: 100, bottomY: 1e308, activeRatio: 0.8, ...validBase });
          drawKilnDraftWindOverlay(g, { active: 'true' as unknown as boolean, leftX: 50, rightX: 490, topY: 100, bottomY: 820, activeRatio: 0.8, ...validBase });
        },
      },
      {
        name: 'drawRailCorridorTracks(±1e308/±1e7)',
        run: (g) => {
          drawRailCorridorTracks(g, { leftRailX: 1e7, rightRailX: 380, topY: 120, bottomY: 800, ...validBase });
          drawRailCorridorTracks(g, { leftRailX: 160, rightRailX: 380, topY: -1e308, bottomY: 800, ...validBase });
        },
      },
      {
        name: 'drawShatterBreachCone(±1e308/±1e7/bad length/angle)',
        run: (g) => {
          drawShatterBreachCone(g, { x: 1e7, y: 500, dirAngle: -Math.PI / 2, lengthPx: 110, halfAngleRad: 0.5, progress: 0.2, ...validBase });
          drawShatterBreachCone(g, { x: 270, y: 500, dirAngle: 1e308, lengthPx: 110, halfAngleRad: 0.5, progress: 0.2, ...validBase });
          drawShatterBreachCone(g, { x: 270, y: 500, dirAngle: -Math.PI / 2, lengthPx: 1e308, halfAngleRad: 0.5, progress: 0.2, ...validBase });
        },
      },
      {
        name: 'drawElectricFilament(±1e308/±1e7)',
        run: (g) => {
          drawElectricFilament(g, { x1: -1e308, y1: 300, x2: 380, y2: 400, remainingRatio: 0.8, ...validBase });
          drawElectricFilament(g, { x1: 160, y1: 300, x2: 1e7, y2: 400, remainingRatio: 0.8, ...validBase });
        },
      },
      {
        name: 'drawFilamentSpawnPulse(±1e308/±1e7)',
        run: (g) => {
          drawFilamentSpawnPulse(g, { x1: 1e7, y1: 300, x2: 380, y2: 400, progress: 0.2, ...validBase });
          drawFilamentSpawnPulse(g, { x1: 160, y1: -1e308, x2: 380, y2: 400, progress: 0.2, ...validBase });
        },
      },
      {
        name: 'drawSlagPlateBarrierCue(±1e308/±1e7/bad radius)',
        run: (g) => {
          drawSlagPlateBarrierCue(g, { x: 1e7, y: 800, radiusPx: 26, barrierRatio: 0.8, ...validBase });
          drawSlagPlateBarrierCue(g, { x: 270, y: 800, radiusPx: 1e308, barrierRatio: 0.8, ...validBase });
        },
      },
    ];

    for (const probe of extremeProbes) {
      for (const webgl of [true, false]) {
        const spy = new ProceduralSpyGraphics(webgl);
        probe.run(spy);
        expect(spy.drawCalls, `${probe.name} (webgl=${webgl}) emits 0 draws`).toBe(0);
        expect(spy.styleCalls, `${probe.name} (webgl=${webgl}) emits 0 style calls`).toBe(0);
        expect(spy.nonFiniteCount, `${probe.name} (webgl=${webgl}) emits 0 NaN`).toBe(0);
      }

      const harness = createRealFastWebGLHarness();
      probe.run(harness.gfx);
      const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
      expect(stats.triCount, `${probe.name} fast-batch 0 tris`).toBe(0);
      expect(stats.hasLegacySeg, `${probe.name} fast-batch 0 SEG_LEGACY`).toBe(false);
    }

    // Malformed g ('bad', 42, {}), primitive & expando-array opts ('bad', 42, true, [], Object.assign([], validOpts)),
    // drawSlagContagionLinkBurst({ targets: [null] }), and strict boolean 'false' for refunded & tier0Boosted
    {
      const malformedGs: ReadonlyArray<readonly [string, unknown]> = [
        ['string', 'bad'],
        ['number', 42],
        ['emptyObj', {}],
      ];
      const primitiveOpts: ReadonlyArray<readonly [string, unknown]> = [
        ['string', 'bad'],
        ['number', 42],
        ['bool', true],
        ['emptyArray', []],
      ];

      for (const [gLabel, badG] of malformedGs) {
        const g = badG as ProceduralGraphicsLike;
        expect(() => drawArchetypeVectorIcon(g, 'thermal', 200, 200, 24, 0xd1545c), `drawArchetypeVectorIcon(${gLabel})`).not.toThrow();
        expect(drawBatch4bCardEmblem(g, 'tide-volatile-ashfall', 200, 200, 24, 0xd1545c), `drawBatch4bCardEmblem(${gLabel})`).toBe(false);
        expect(drawBatch4aCardEmblem(g, 'tide-kiln-draft-bellows', 200, 200, 24, 0xdb7e2e), `drawBatch4aCardEmblem(${gLabel})`).toBe(false);
      }

      const optsFns: ReadonlyArray<{
        readonly name: string;
        readonly validOpts: Record<string, unknown>;
        readonly call: (g: ProceduralGraphicsLike, opts: unknown) => void;
      }> = [
        { name: 'drawCryoInversionHalo', validOpts: { x: 270, y: 500, radiusPx: 30, activeRatio: 1, timeSec: 0, ...validBase }, call: (g, o) => drawCryoInversionHalo(g, o as never) },
        { name: 'drawTerminalExecutionSlash', validOpts: { x: 270, y: 500, radiusPx: 30, angleRad: 0, progress: 0.3, refunded: true, ...validBase }, call: (g, o) => drawTerminalExecutionSlash(g, o as never) },
        { name: 'drawClusterCinderletMine', validOpts: { x: 270, y: 500, radiusPx: 30, fuseRatio: 0.8, mode: 'detonate', progress: 0.3, ...validBase }, call: (g, o) => drawClusterCinderletMine(g, o as never) },
        { name: 'drawTrenchBaffleSpikePulse', validOpts: { x: 270, y: 800, radiusPx: 70, progress: 0.3, ...validBase }, call: (g, o) => drawTrenchBaffleSpikePulse(g, o as never) },
        { name: 'drawWeldDroneUnit', validOpts: { x: 200, y: 700, targetX: 270, targetY: 820, radiusPx: 14, tier0Boosted: true, weldPulse: 0.8, timeSec: 0, ...validBase }, call: (g, o) => drawWeldDroneUnit(g, o as never) },
        { name: 'drawSlagBleedHeatBand', validOpts: { leftX: 50, rightX: 490, defenseY: 820, bandDepthPx: 90, ventProgress: 0.5, heatRatio: 0.8, timeSec: 0, ...validBase }, call: (g, o) => drawSlagBleedHeatBand(g, o as never) },
        { name: 'drawChokeBoreFocusCones', validOpts: { x: 270, y: 820, aimAngle: -Math.PI / 2, rangePx: 200, halfAngleRad: 0.12, focusRatio: 0.9, ...validBase }, call: (g, o) => drawChokeBoreFocusCones(g, o as never) },
        { name: 'drawSlagContagionLinkBurst', validOpts: { x: 270, y: 400, radiusPx: 90, progress: 0.3, ...validBase }, call: (g, o) => drawSlagContagionLinkBurst(g, o as never) },
        { name: 'drawShredResonanceArc', validOpts: { fromX: 200, fromY: 400, toX: 340, toY: 360, shredRatio: 0.8, progress: 0.3, ...validBase }, call: (g, o) => drawShredResonanceArc(g, o as never) },
        { name: 'drawEmergencyBulkheadShutter', validOpts: { leftX: 50, rightX: 490, y: 820, active: true, remainingRatio: 0.8, ...validBase }, call: (g, o) => drawEmergencyBulkheadShutter(g, o as never) },
        { name: 'drawExpansionCombatPipStrip', validOpts: { kind: 'furnace', x: 100, y: 840, filledCount: 3, ...validBase }, call: (g, o) => drawExpansionCombatPipStrip(g, o as never) },
        { name: 'drawVolatileAshfallShellCue', validOpts: { x: 270, y: 400, radiusPx: 16, ...validBase }, call: (g, o) => drawVolatileAshfallShellCue(g, o as never) },
        { name: 'drawVolatileAshfallBlast', validOpts: { x: 270, y: 400, radiusPx: 72, hitTurret: true, progress: 0.2, ...validBase }, call: (g, o) => drawVolatileAshfallBlast(g, o as never) },
        { name: 'drawThermalShieldCapacitorPulse', validOpts: { x: 270, y: 780, radiusPx: 30, cancelledOverheat: true, progress: 0.2, ...validBase }, call: (g, o) => drawThermalShieldCapacitorPulse(g, o as never) },
        { name: 'drawThermalSinkTower', validOpts: { x: 270, y: 500, radiusPx: 16, auraRadiusPx: 95, remainingRatio: 0.8, ...validBase }, call: (g, o) => drawThermalSinkTower(g, o as never) },
        { name: 'drawGravityBarricadeUnit', validOpts: { x: 160, y: 500, radiusPx: 16, side: -1, hpRatio: 0.8, funnelRadiusPx: 150, ...validBase }, call: (g, o) => drawGravityBarricadeUnit(g, o as never) },
        { name: 'drawGravityBarricadeBlast', validOpts: { x: 160, y: 500, radiusPx: 80, side: -1, progress: 0.2, ...validBase }, call: (g, o) => drawGravityBarricadeBlast(g, o as never) },
        { name: 'drawKilnDraftWindOverlay', validOpts: { active: true, leftX: 50, rightX: 490, topY: 100, bottomY: 820, activeRatio: 0.8, ...validBase }, call: (g, o) => drawKilnDraftWindOverlay(g, o as never) },
        { name: 'drawRailCorridorTracks', validOpts: { leftRailX: 160, rightRailX: 380, topY: 120, bottomY: 800, ...validBase }, call: (g, o) => drawRailCorridorTracks(g, o as never) },
        { name: 'drawShatterBreachCone', validOpts: { x: 270, y: 500, dirAngle: -Math.PI / 2, lengthPx: 110, halfAngleRad: 0.5, progress: 0.2, ...validBase }, call: (g, o) => drawShatterBreachCone(g, o as never) },
        { name: 'drawElectricFilament', validOpts: { x1: 160, y1: 300, x2: 380, y2: 400, remainingRatio: 0.8, ...validBase }, call: (g, o) => drawElectricFilament(g, o as never) },
        { name: 'drawFilamentSpawnPulse', validOpts: { x1: 160, y1: 300, x2: 380, y2: 400, progress: 0.2, ...validBase }, call: (g, o) => drawFilamentSpawnPulse(g, o as never) },
        { name: 'drawSlagPlateBarrierCue', validOpts: { x: 270, y: 800, radiusPx: 26, barrierRatio: 0.8, ...validBase }, call: (g, o) => drawSlagPlateBarrierCue(g, o as never) },
      ];

      for (const fn of optsFns) {
        for (const [gLabel, badG] of malformedGs) {
          expect(() => fn.call(badG as ProceduralGraphicsLike, fn.validOpts), `${fn.name}(g=${gLabel})`).not.toThrow();
        }
        const expandoOpts = Object.assign([], fn.validOpts);
        for (const [oLabel, badOpts] of [...primitiveOpts, ['expandoArray', expandoOpts] as const]) {
          const spy = new ProceduralSpyGraphics(true);
          expect(() => fn.call(spy, badOpts), `${fn.name}(opts=${oLabel})`).not.toThrow();
          expect(spy.drawCalls, `${fn.name}(opts=${oLabel}) 0 draws`).toBe(0);
          expect(spy.styleCalls, `${fn.name}(opts=${oLabel}) 0 styleCalls`).toBe(0);
        }
      }

      // drawSlagContagionLinkBurst malformed targets ([null], non-array, primitive/array elements) -> 0 throws, 0 draws
      for (const [tLabel, badTargets] of [
        ['[null]', [null]],
        ['[42,[]]', [42, []]],
        ['null', null],
        ['string', 'bad'],
      ] as const) {
        const spy = new ProceduralSpyGraphics(true);
        expect(
          () =>
            drawSlagContagionLinkBurst(spy, {
              x: 270,
              y: 400,
              radiusPx: 90,
              progress: 0.3,
              targets: badTargets as never,
              ...validBase,
            }),
          `drawSlagContagionLinkBurst(targets=${tLabel})`,
        ).not.toThrow();
        expect(spy.drawCalls, `drawSlagContagionLinkBurst(targets=${tLabel}) 0 draws`).toBe(0);
        expect(spy.styleCalls, `drawSlagContagionLinkBurst(targets=${tLabel}) 0 styleCalls`).toBe(0);
      }

      // Strict boolean 'false' for refunded in drawTerminalExecutionSlash (bright & throttled)
      for (const alphaScale of [1, 0.24] as const) {
        const falseSpy = new ProceduralSpyGraphics(true);
        const trueSpy = new ProceduralSpyGraphics(true);
        const strFalseSpy = new ProceduralSpyGraphics(true);
        const baseSlash = {
          x: 270,
          y: 500,
          radiusPx: 30,
          angleRad: 0.4,
          progress: 0.25,
          bounds: CARD_BOUNDS,
          alphaScale,
          ...validBase,
        };
        drawTerminalExecutionSlash(falseSpy, { ...baseSlash, refunded: false });
        drawTerminalExecutionSlash(trueSpy, { ...baseSlash, refunded: true });
        drawTerminalExecutionSlash(strFalseSpy, { ...baseSlash, refunded: 'false' as unknown as boolean });
        expect(strFalseSpy.drawSignatures.length).toBeGreaterThan(0);
        expect(strFalseSpy.drawSignatures, `drawTerminalExecutionSlash(alphaScale=${alphaScale}) refunded='false' === false`).toEqual(falseSpy.drawSignatures);
        expect(strFalseSpy.drawSignatures, `drawTerminalExecutionSlash(alphaScale=${alphaScale}) refunded='false' !== true`).not.toEqual(trueSpy.drawSignatures);
      }

      // Strict boolean 'false' for tier0Boosted in drawWeldDroneUnit
      {
        const falseSpy = new ProceduralSpyGraphics(true);
        const trueSpy = new ProceduralSpyGraphics(true);
        const strFalseSpy = new ProceduralSpyGraphics(true);
        const baseDrone = {
          x: 200,
          y: 700,
          targetX: 270,
          targetY: 820,
          radiusPx: 14,
          weldPulse: 0.8,
          timeSec: 0.23,
          bounds: CARD_BOUNDS,
          ...validBase,
        };
        drawWeldDroneUnit(falseSpy, { ...baseDrone, tier0Boosted: false });
        drawWeldDroneUnit(trueSpy, { ...baseDrone, tier0Boosted: true });
        drawWeldDroneUnit(strFalseSpy, { ...baseDrone, tier0Boosted: 'false' as unknown as boolean });
        expect(strFalseSpy.drawSignatures.length).toBeGreaterThan(0);
        expect(strFalseSpy.drawSignatures, "drawWeldDroneUnit tier0Boosted='false' === false").toEqual(falseSpy.drawSignatures);
        expect(strFalseSpy.drawSignatures, "drawWeldDroneUnit tier0Boosted='false' !== true").not.toEqual(trueSpy.drawSignatures);
      }
    }

    // Control: valid Batch 3/4 calls still emit non-empty geometry in pure SEG_FAST
    {
      const harness = createRealFastWebGLHarness();
      drawSlagContagionLinkBurst(harness.gfx, {
        x: 270,
        y: 420,
        radiusPx: 90,
        progress: 0.2,
        bounds: CARD_BOUNDS,
        ...validBase,
      });
      drawThermalShieldCapacitorPulse(harness.gfx, {
        x: 270,
        y: 780,
        radiusPx: 30,
        cancelledOverheat: true,
        progress: 0.2,
        bounds: CARD_BOUNDS,
        ...validBase,
      });
      drawGravityBarricadeBlast(harness.gfx, {
        x: 160,
        y: 500,
        radiusPx: 80,
        side: -1,
        progress: 0.2,
        bounds: CARD_BOUNDS,
        ...validBase,
      });
      const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
      expect(stats.triCount).toBeGreaterThan(0);
      expect(stats.hasLegacySeg).toBe(false);
      expect(stats.legacyCmdCount).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. R126-3 [P1]: Eliminate 0% === 5% Dead Zones in knockbackFeedback, armoryShowcaseRenderer & onboardingTouchRenderer
// ---------------------------------------------------------------------------

describe('[R126-3 · P1] Eliminate 0% === 5% flash quantization dead zones while preserving 101-step 0 float & 0 8-bit inversions', () => {
  const asphaltBg = unpackHex(TURRET_VISUALS_ASPHALT_HEX);
  const backingBg = unpackHex(KNOCKBACK_BACKING_HEX);

  it('2A knockbackFeedback.ts: 0% < 5% strictly across all variants (normal/crit/redline/custom) for both rim & skid, 0% === 1%, and 0 float/8-bit drops across 101 Flash x 7 fades x 9 surfaces', () => {
    const variants: ReadonlyArray<{
      readonly label: string;
      readonly params: { readonly isCrit?: boolean; readonly isRedline?: boolean; readonly rimHex?: number };
      readonly rimEndpoints?: { readonly color0: number; readonly color100: number };
      readonly skidEndpoints: { readonly color0: number; readonly color100: number };
    }> = [
      {
        label: 'normal',
        params: {},
        rimEndpoints: { color0: KNOCKBACK_NORMAL_RIM_STEADY_HEX, color100: KNOCKBACK_NORMAL_RIM_FLASH_HEX },
        skidEndpoints: { color0: KNOCKBACK_SKID_NORMAL_STEADY_HEX, color100: KNOCKBACK_SKID_NORMAL_FLASH_HEX },
      },
      {
        label: 'crit',
        params: { isCrit: true },
        rimEndpoints: { color0: KNOCKBACK_CRIT_RIM_STEADY_HEX, color100: KNOCKBACK_CRIT_RIM_FLASH_HEX },
        skidEndpoints: { color0: KNOCKBACK_SKID_EMBER_STEADY_HEX, color100: KNOCKBACK_SKID_EMBER_FLASH_HEX },
      },
      {
        label: 'redline',
        params: { isRedline: true },
        rimEndpoints: { color0: KNOCKBACK_REDLINE_RIM_STEADY_HEX, color100: KNOCKBACK_REDLINE_RIM_FLASH_HEX },
        skidEndpoints: { color0: KNOCKBACK_SKID_EMBER_STEADY_HEX, color100: KNOCKBACK_SKID_EMBER_FLASH_HEX },
      },
      {
        label: 'custom-cyan',
        params: { rimHex: 0x38bdf8 },
        skidEndpoints: { color0: KNOCKBACK_SKID_NORMAL_STEADY_HEX, color100: KNOCKBACK_SKID_NORMAL_FLASH_HEX },
      },
    ];

    const fadeAgeRatios = [0, 0.15, 0.35, 0.55, 0.65, 0.72, 0.82] as const;

    for (const variant of variants) {
      for (const ageRatio of fadeAgeRatios) {
        const pool = new KnockbackAfterimagePool();
        expect(
          pool.recordKnockback({
            fromX: 270,
            fromY: 400,
            toX: 270,
            toY: 370,
            radius: 14,
            ...variant.params,
          }),
        ).toBe(true);
        const lifeMs = pool.getActiveSnapshots()[0]!.lifeMs;
        if (ageRatio > 0) {
          pool.update(lifeMs * ageRatio);
        }

        const sampleAtPct = (pct: number) => {
          const g = new KnockbackSpyGraphics();
          pool.render(g, HIGHWAY_CLIP, {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: pct > 0,
            flashIntensity: pct / 100,
          });
          expect(g.strokePathCalls).toBe(0);
          const fg = g.shapes.filter((s) => s.color !== KNOCKBACK_BACKING_HEX);
          const skid = fg[0]!;
          const rims = fg.slice(4).filter((s) => s.color !== KNOCKBACK_FILL_DEFAULT_HEX);
          const peakRim = rims.reduce((best, cur) => (cur.alpha > best.alpha ? cur : best));
          return { skid, peakRim };
        };

        assert101StepZeroDrops(
          `kb.${variant.label}.skid(age=${ageRatio})`,
          (pct) => sampleAtPct(pct).skid,
          AUDIT_SURFACES_9,
          variant.skidEndpoints,
        );
        assert101StepZeroDrops(
          `kb.${variant.label}.rim(age=${ageRatio})`,
          (pct) => sampleAtPct(pct).peakRim,
          AUDIT_SURFACES_9,
          variant.rimEndpoints,
        );

        if (ageRatio === 0) {
          const s0 = sampleAtPct(0);
          const s1 = sampleAtPct(1);
          const s5 = sampleAtPct(5);
          const s100 = sampleAtPct(100);

          // 0% === 1% gentle micro-ramp guard (|ΔL(0%->1%)| === 0)
          expect(s1.skid).toEqual(s0.skid);
          expect(s1.peakRim).toEqual(s0.peakRim);

          // 0% < 5% strictly (eliminates 0..12% dead zone) in BOTH float & 8-bit over asphalt & dark backing
          for (const [bgName, bg] of [
            ['asphalt', asphaltBg],
            ['backing', backingBg],
          ] as const) {
            expect(
              relLum(blendFloat(s5.skid.color, s5.skid.alpha, bg)),
              `kb.${variant.label}.skid 0% < 5% float over ${bgName}`,
            ).toBeGreaterThan(relLum(blendFloat(s0.skid.color, s0.skid.alpha, bg)));
            expect(
              relLum(blend8Bit(s5.skid.color, s5.skid.alpha, bg)),
              `kb.${variant.label}.skid 0% < 5% 8-bit over ${bgName}`,
            ).toBeGreaterThan(relLum(blend8Bit(s0.skid.color, s0.skid.alpha, bg)));
            expect(
              relLum(blendFloat(s5.peakRim.color, s5.peakRim.alpha, bg)),
              `kb.${variant.label}.rim 0% < 5% float over ${bgName}`,
            ).toBeGreaterThan(relLum(blendFloat(s0.peakRim.color, s0.peakRim.alpha, bg)));
            expect(
              relLum(blend8Bit(s5.peakRim.color, s5.peakRim.alpha, bg)),
              `kb.${variant.label}.rim 0% < 5% 8-bit over ${bgName}`,
            ).toBeGreaterThan(relLum(blend8Bit(s0.peakRim.color, s0.peakRim.alpha, bg)));
          }

          // WCAG 1.4.11 >= 3.0:1 over #25282f asphalt at 0% & 100%
          expect(contrastRatio(blend8Bit(s0.peakRim.color, s0.peakRim.alpha, asphaltBg), asphaltBg)).toBeGreaterThanOrEqual(3.0);
          expect(contrastRatio(blend8Bit(s100.peakRim.color, s100.peakRim.alpha, asphaltBg), asphaltBg)).toBeGreaterThanOrEqual(3.0);
        }
      }
    }
  });

  it('2B armoryShowcaseRenderer.ts: 0% < 5% < 50% < 100% across milestone border, dummy hit-flash rim, and muzzle plume (outer + core-over-outer) with 0 float & 0 8-bit inversions across 101 Flash x 12 surfaces', () => {
    // 1. Settlement milestone border (reducedMotion=true pulse01=0 AND reducedMotion=false)
    for (const reducedMotion of [true, false] as const) {
      const sampleMilestone = (pct: number): RecordedStyleDraw => {
        const rec = createShowcaseRecorder();
        const input: SettlementMilestoneExtrasInput = {
          hasNewBest: false,
          hasAffordableUnlock: true,
          unlockProgressRatio: 1,
          showMilestoneBar: true,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
          visualTimeMs: 178,
          reducedMotion,
        };
        drawSettlementMilestoneExtras(rec.g, input);
        expect(rec.getStrokePathCalls()).toBe(0);
        expect(rec.getNonFiniteArgs()).toBe(0);
        const border = rec.rects[rec.rects.length - 1]!;
        return { color: border.color, alpha: border.alpha };
      };

      assert101StepZeroDrops(
        `showcase.milestone(rm=${reducedMotion})`,
        sampleMilestone,
        SHOWCASE_SURFACES_12,
      );

      const m0 = sampleMilestone(0);
      const m1 = sampleMilestone(1);
      const m5 = sampleMilestone(5);
      const m50 = sampleMilestone(50);
      const m100 = sampleMilestone(100);
      expect(m1, `milestone(rm=${reducedMotion}) 0% === 1%`).toEqual(m0);
      expect(relLum(blend8Bit(m5.color, m5.alpha, asphaltBg)), `milestone(rm=${reducedMotion}) 0% < 5%`).toBeGreaterThan(
        relLum(blend8Bit(m0.color, m0.alpha, asphaltBg)),
      );
      expect(relLum(blend8Bit(m50.color, m50.alpha, asphaltBg))).toBeGreaterThan(
        relLum(blend8Bit(m5.color, m5.alpha, asphaltBg)),
      );
      expect(relLum(blend8Bit(m100.color, m100.alpha, asphaltBg))).toBeGreaterThan(
        relLum(blend8Bit(m50.color, m50.alpha, asphaltBg)),
      );
    }

    // 2. Showcase dummy hit-flash rim (eliminates 0..19% 5-step dead zone)
    const baseDummyState = makeShowcaseState();
    for (const hitAlpha of [0.02, 0.06, 0.1, 0.25, 0.55, 0.9, 1.0] as const) {
      const hitState = makeShowcaseState({
        dummies: [{ ...baseDummyState.dummies[0]!, flashAlpha: hitAlpha }],
      });
      const sampleRim = (pct: number): RecordedStyleDraw => {
        const baseRec = createShowcaseRecorder();
        const hitRec = createShowcaseRecorder();
        const opts = { flashEnabled: pct > 0, flashIntensity: pct / 100, visualTimeMs: 200, showTurretSwitchers: false };
        drawTurretShowcaseModal(baseRec.g, baseDummyState, opts);
        drawTurretShowcaseModal(hitRec.g, hitState, opts);
        expect(hitRec.getStrokePathCalls()).toBe(0);
        expect(hitRec.getNonFiniteArgs()).toBe(0);
        const rim = diffAddedTris(baseRec.tris, hitRec.tris).find((t) => t.color !== 0xfffbeb)!;
        expect(rim).toBeDefined();
        return { color: rim.color, alpha: rim.alpha };
      };

      assert101StepZeroDrops(`showcase.dummyRim(hitA=${hitAlpha})`, sampleRim, SHOWCASE_SURFACES_12);

      const r0 = sampleRim(0);
      const r1 = sampleRim(1);
      const r5 = sampleRim(5);
      const r50 = sampleRim(50);
      const r100 = sampleRim(100);
      expect(r1, `dummyRim(hitA=${hitAlpha}) 0% === 1%`).toEqual(r0);
      expect(
        relLum(blendFloat(r5.color, r5.alpha, asphaltBg)),
        `dummyRim(hitA=${hitAlpha}) 0% < 5% float`,
      ).toBeGreaterThan(relLum(blendFloat(r0.color, r0.alpha, asphaltBg)));
      if (hitAlpha >= 0.1) {
        expect(
          relLum(blend8Bit(r5.color, r5.alpha, asphaltBg)),
          `dummyRim(hitA=${hitAlpha}) 0% < 5% 8-bit`,
        ).toBeGreaterThan(relLum(blend8Bit(r0.color, r0.alpha, asphaltBg)));
      }
      expect(relLum(blend8Bit(r50.color, r50.alpha, asphaltBg))).toBeGreaterThan(
        relLum(blend8Bit(r5.color, r5.alpha, asphaltBg)),
      );
      expect(relLum(blend8Bit(r100.color, r100.alpha, asphaltBg))).toBeGreaterThan(
        relLum(blend8Bit(r50.color, r50.alpha, asphaltBg)),
      );
    }

    // 3. Showcase turret muzzle outer plume + core-over-outer composite (eliminates 0..24% 4-step dead zone)
    const baseMuzzleState = makeShowcaseState({ dummies: [], muzzleFlashAlpha: 0 });
    for (const muzzleA of [0.03, 0.06, 0.1, 0.25, 0.5, 0.85, 1.0] as const) {
      const muzzleState = makeShowcaseState({ dummies: [], muzzleFlashAlpha: muzzleA });
      const prevF = SHOWCASE_SURFACES_12.map(() => -1);
      const prev8 = SHOWCASE_SURFACES_12.map(() => -1);
      const prevCompF = SHOWCASE_SURFACES_12.map(() => -1);
      const prevComp8 = SHOWCASE_SURFACES_12.map(() => -1);
      let outer0: RecordedStyleDraw | null = null;
      let outer1: RecordedStyleDraw | null = null;
      let outer5: RecordedStyleDraw | null = null;
      let outer50: RecordedStyleDraw | null = null;
      let outer100: RecordedStyleDraw | null = null;

      for (let pct = 0; pct <= 100; pct += 1) {
        const baseRec = createShowcaseRecorder();
        const muzzleRec = createShowcaseRecorder();
        const opts = { flashEnabled: pct > 0, flashIntensity: pct / 100, visualTimeMs: 200, showTurretSwitchers: false };
        drawTurretShowcaseModal(baseRec.g, baseMuzzleState, opts);
        drawTurretShowcaseModal(muzzleRec.g, muzzleState, opts);
        expect(muzzleRec.getStrokePathCalls()).toBe(0);
        expect(muzzleRec.getNonFiniteArgs()).toBe(0);

        const delta = diffAddedTris(baseRec.tris, muzzleRec.tris);
        expect(delta.length).toBeGreaterThanOrEqual(1);
        const outer = delta[0]!;
        const core = delta.length >= 2 ? delta[1]! : null;
        if (pct === 0) outer0 = { color: outer.color, alpha: outer.alpha };
        if (pct === 1) outer1 = { color: outer.color, alpha: outer.alpha };
        if (pct === 5) outer5 = { color: outer.color, alpha: outer.alpha };
        if (pct === 50) outer50 = { color: outer.color, alpha: outer.alpha };
        if (pct === 100) outer100 = { color: outer.color, alpha: outer.alpha };

        for (let si = 0; si < SHOWCASE_SURFACES_12.length; si += 1) {
          const [sName, bg] = SHOWCASE_SURFACES_12[si]!;
          const outF = blendFloat(outer.color, outer.alpha, bg);
          const out8 = blend8Bit(outer.color, outer.alpha, bg);
          const lF = relLum(outF);
          const l8 = relLum(out8);
          const compF = core ? blendFloat(core.color, core.alpha, outF) : outF;
          const comp8 = core ? blend8Bit(core.color, core.alpha, out8) : out8;
          const lCompF = relLum(compF);
          const lComp8 = relLum(comp8);
          if (pct > 0) {
            expect(lF, `muzzle outer float m=${muzzleA} over ${sName} @${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prevF[si]! - 1e-12);
            expect(l8, `muzzle outer 8-bit m=${muzzleA} over ${sName} @${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prev8[si]! - 1e-12);
            expect(lCompF, `muzzle comp float m=${muzzleA} over ${sName} @${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prevCompF[si]! - 1e-12);
            expect(lComp8, `muzzle comp 8-bit m=${muzzleA} over ${sName} @${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prevComp8[si]! - 1e-12);
          }
          prevF[si] = lF;
          prev8[si] = l8;
          prevCompF[si] = lCompF;
          prevComp8[si] = lComp8;
        }
      }

      expect(outer1!, `muzzle(m=${muzzleA}) outer 0% === 1%`).toEqual(outer0!);
      expect(
        relLum(blendFloat(outer5!.color, outer5!.alpha, asphaltBg)),
        `muzzle(m=${muzzleA}) outer 0% < 5% float`,
      ).toBeGreaterThan(relLum(blendFloat(outer0!.color, outer0!.alpha, asphaltBg)));
      if (muzzleA >= 0.1) {
        expect(
          relLum(blend8Bit(outer5!.color, outer5!.alpha, asphaltBg)),
          `muzzle(m=${muzzleA}) outer 0% < 5% 8-bit`,
        ).toBeGreaterThan(relLum(blend8Bit(outer0!.color, outer0!.alpha, asphaltBg)));
      }
      expect(relLum(blend8Bit(outer50!.color, outer50!.alpha, asphaltBg))).toBeGreaterThan(
        relLum(blend8Bit(outer5!.color, outer5!.alpha, asphaltBg)),
      );
      expect(relLum(blend8Bit(outer100!.color, outer100!.alpha, asphaltBg))).toBeGreaterThan(
        relLum(blend8Bit(outer50!.color, outer50!.alpha, asphaltBg)),
      );
    }
  });

  it('2C onboardingTouchRenderer.ts: 0% < 5% strictly even at pulseAlpha=0 (reducedMotion/trough), 0% === 1%, 0 float/8-bit inversions across 101 Flash x 9 surfaces, and <= 340 line lock', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/game/onboardingTouchRenderer.ts'), 'utf8');
    const lineCount = src.split(/\r?\n/).length;
    expect(lineCount, 'onboardingTouchRenderer.ts hard lock <= 340 lines').toBeLessThanOrEqual(340);

    const c = ONBOARDING_TOUCH_COLORS;

    for (const pulseAlpha of [0, 0.25, 0.5, 0.75, 1] as const) {
      const view: OnboardingViewState = {
        active: true,
        bannerVisible: true,
        step: 'aim',
        cueTarget: 'road_aim',
        promptText: '移动瞄准 · 自动开火',
        stepTag: '1/3',
        confirmText: '',
        confirmAlpha: 0,
        pulseAlpha,
        aimGuideOffset: 0,
      };

      const sampleRoadCue = (pct: number) => {
        const rec = createShowcaseRecorder();
        drawOnboardingCue(rec.g, {
          view,
          bossBarActive: false,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
          deferBanner: true,
          showRoadHint: true,
        });
        expect(rec.getStrokePathCalls()).toBe(0);
        expect(rec.getNonFiniteArgs()).toBe(0);
        const chev = rec.tris.find((t) => t.color !== c.touchTetherBacking)!;
        const hintBorder = rec.rects.find(
          (r) =>
            r.color !== c.bannerFill &&
            r.x >= ONBOARDING_ROAD_HINT_RECT.x - 1e-6 &&
            r.y >= ONBOARDING_ROAD_HINT_RECT.y - 1e-6 &&
            r.x + r.w <= ONBOARDING_ROAD_HINT_RECT.x + ONBOARDING_ROAD_HINT_RECT.w + 1e-6 &&
            r.y + r.h <= ONBOARDING_ROAD_HINT_RECT.y + ONBOARDING_ROAD_HINT_RECT.h + 1e-6,
        )!;
        return {
          chevron: { color: chev.color, alpha: chev.alpha },
          hintBorder: { color: hintBorder.color, alpha: hintBorder.alpha },
        };
      };

      assert101StepZeroDrops(
        `onboarding.chevron(pulse=${pulseAlpha})`,
        (pct) => sampleRoadCue(pct).chevron,
        AUDIT_SURFACES_9,
      );
      assert101StepZeroDrops(
        `onboarding.hintBorder(pulse=${pulseAlpha})`,
        (pct) => sampleRoadCue(pct).hintBorder,
        AUDIT_SURFACES_9,
      );

      const q0 = sampleRoadCue(0);
      const q1 = sampleRoadCue(1);
      const q5 = sampleRoadCue(5);
      const q50 = sampleRoadCue(50);
      const q100 = sampleRoadCue(100);

      // Exact endpoints & gentle 1% floor
      expect(q0.chevron.color).toBe(c.aimChevronSteady);
      expect(q1.chevron, `onboarding chevron(pulse=${pulseAlpha}) 0% === 1%`).toEqual(q0.chevron);
      expect(q1.hintBorder, `onboarding hintBorder(pulse=${pulseAlpha}) 0% === 1%`).toEqual(q0.hintBorder);
      if (pulseAlpha === 1) {
        expect(q100.chevron.color).toBe(c.aimChevronFlash);
        expect(q100.hintBorder.color).toBe(c.aimChevronFlash);
      }

      // 0% < 5% < 50% < 100% strictly in BOTH float & 8-bit even when pulseAlpha === 0 (eliminating 0..23.8% dead zone!)
      for (const [elName, s0, s5, s50, s100] of [
        ['chevron', q0.chevron, q5.chevron, q50.chevron, q100.chevron],
        ['hintBorder', q0.hintBorder, q5.hintBorder, q50.hintBorder, q100.hintBorder],
      ] as const) {
        expect(
          relLum(blendFloat(s5.color, s5.alpha, asphaltBg)),
          `onboarding.${elName}(pulse=${pulseAlpha}) 0% < 5% float`,
        ).toBeGreaterThan(relLum(blendFloat(s0.color, s0.alpha, asphaltBg)));
        expect(
          relLum(blend8Bit(s5.color, s5.alpha, asphaltBg)),
          `onboarding.${elName}(pulse=${pulseAlpha}) 0% < 5% 8-bit`,
        ).toBeGreaterThan(relLum(blend8Bit(s0.color, s0.alpha, asphaltBg)));
        expect(
          relLum(blend8Bit(s50.color, s50.alpha, asphaltBg)),
          `onboarding.${elName}(pulse=${pulseAlpha}) 5% < 50% 8-bit`,
        ).toBeGreaterThan(relLum(blend8Bit(s5.color, s5.alpha, asphaltBg)));
        expect(
          relLum(blend8Bit(s100.color, s100.alpha, asphaltBg)),
          `onboarding.${elName}(pulse=${pulseAlpha}) 50% < 100% 8-bit`,
        ).toBeGreaterThan(relLum(blend8Bit(s50.color, s50.alpha, asphaltBg)));
      }
    }
  });
});
