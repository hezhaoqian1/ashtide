import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createBulwarkAuraToneScratch,
  DamageNumberPool,
  drawDeliveryProjectile,
  fillBulwarkAuraVisualTone,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  createSimState,
  stepSim,
  turretDefToSimSpec,
} from '../src/sim/index.ts';
import type { Projectile, SimState } from '../src/sim/types.ts';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32, R: 82, M: 77, V: 86, B: 66, Q: 81, E: 69,
            ONE: 49, TWO: 50, THREE: 51, FOUR: 52,
            NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedStyle {
  readonly color: number;
  readonly alpha: number;
}

class StrictWebGLSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly fillStyles: RecordedStyle[] = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }

  lineStyle(): this {
    this.forbiddenCalls.push('lineStyle');
    return this;
  }

  fillRect(): this {
    this.forbiddenCalls.push('fillRect');
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  clear(): this {
    this.triangles.length = 0;
    this.fillStyles.length = 0;
    this.forbiddenCalls.length = 0;
    this.strokePathCalls = 0;
    this.seq = 0;
    return this;
  }
}

class StrictCanvas2DSpy {
  readonly polys: Array<{ color: number; alpha: number; points: Array<readonly [number, number]> }> = [];
  readonly fillStyles: RecordedStyle[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private pts: Array<readonly [number, number]> = [];

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(): this {
    return this;
  }
  beginPath(): this {
    this.pts = [];
    return this;
  }
  moveTo(x: number, y: number): this {
    this.pts.push([x, y]);
    return this;
  }
  lineTo(x: number, y: number): this {
    this.pts.push([x, y]);
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.polys.push({ color: this.fillColor, alpha: this.fillAlpha, points: this.pts.slice() });
    this.pts = [];
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class NoAllocGraphicsSink implements GraphicsLike {
  triCount = 0;
  lastSum = 0;

  fillStyle(color: number, alpha = 1): this {
    this.lastSum += color * 1e-7 + alpha;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(): this {
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triCount += 1;
    this.lastSum += (x0 + y0 + x1 + y1 + x2 + y2) * 1e-6;
    return this;
  }
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  strokePath(): this {
    return this;
  }
}

function createFastBatchHarness(forceFallback = false) {
  const vertexCapacity = 8_192;
  const buf = new ArrayBuffer(vertexCapacity * 28);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  const flushed: Array<{ f32: Float32Array; u32: Uint32Array; vertexCount: number }> = [];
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
        flushed.push({
          f32: new Float32Array(f32.slice(0, words)),
          u32: new Uint32Array(u32.slice(0, words)),
          vertexCount: pipeline.vertexCount,
        });
      }
      pipeline.vertexCount = 0;
      pipeline.currentBatch = null;
    },
  };
  const renderer = {
    pipelines: { set: () => pipeline, preBatch: () => {}, postBatch: () => {} },
  };
  const camera = {
    alpha: 1,
    scrollX: 0,
    scrollY: 0,
    matrix: { matrix: [1, 0, 0, 1, 0, 0] },
    addToRenderList: () => {},
  };
  const cmds: number[] = [];
  const counters = { fallbackFillTriangle: 0 };
  const gfx: Record<string, unknown> = {
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    scrollFactorX: 1,
    scrollFactorY: 1,
    alpha: 1,
    visible: true,
    pipeline,
    defaultFillColor: -1,
    defaultFillAlpha: 1,
    defaultStrokeColor: -1,
    defaultStrokeAlpha: 1,
    defaultStrokeWidth: 1,
    _lineWidth: 1,
    commandBuffer: cmds,
    clear() {
      cmds.length = 0;
      return gfx;
    },
    fillStyle(color: number, alpha = 1) {
      cmds.push(7, color, alpha);
      return gfx;
    },
    lineStyle(w: number, c: number, a = 1) {
      cmds.push(6, w, c, a);
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      cmds.push(3, x, y, w, h);
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      counters.fallbackFillTriangle += 1;
      cmds.push(10, x0, y0, x1, y1, x2, y2);
      return gfx;
    },
    beginPath() {
      cmds.push(1);
      return gfx;
    },
    moveTo(x: number, y: number) {
      cmds.push(5, x, y);
      return gfx;
    },
    lineTo(x: number, y: number) {
      cmds.push(4, x, y);
      return gfx;
    },
    closePath() {
      cmds.push(2);
      return gfx;
    },
    fillPath() {
      cmds.push(8);
      return gfx;
    },
    strokePath() {
      cmds.push(9);
      return gfx;
    },
    renderWebGL() {},
    renderCanvas() {},
    preDestroy() {},
  };
  expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);
  if (forceFallback) {
    const installedFillTriangle = gfx.fillTriangle as (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => unknown;
    gfx.fillTriangle = function fallbackFillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) {
      counters.fallbackFillTriangle += 1;
      return installedFillTriangle.call(gfx, x0, y0, x1, y1, x2, y2);
    };
  }
  return {
    gfx: gfx as unknown as GraphicsLike,
    counters,
    render() {
      flushed.length = 0;
      (gfx.renderWebGL as (r: unknown, s: unknown, c: unknown) => void)(renderer, gfx, camera);
      pipeline.flush();
      expect(flushed.length).toBe(1);
      return flushed[0]!;
    },
  };
}

function unpackRgb(hex: number): readonly [number, number, number] {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function packRgb(r: number, g: number, b: number): number {
  return ((Math.round(r) & 0xff) << 16) | ((Math.round(g) & 0xff) << 8) | (Math.round(b) & 0xff);
}

function lerpHex(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = unpackRgb(a);
  const [r2, g2, b2] = unpackRgb(b);
  return packRgb(r1 + (r2 - r1) * k, g1 + (g2 - g1) * k, b1 + (b2 - b1) * k);
}

function relLumFloat(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function compositeHexOver(fgHex: number, fgAlpha: number, bgHex: number): number {
  const [fr, fg, fb] = unpackRgb(fgHex);
  const [br, bg, bb] = unpackRgb(bgHex);
  const a = Math.max(0, Math.min(1, fgAlpha));
  return packRgb(fr * a + br * (1 - a), fg * a + bg * (1 - a), fb * a + bb * (1 - a));
}

function compositeMetrics(
  fgHex: number,
  fgAlpha: number,
  bgHex: number,
): { lumFloat: number; lum8: number; crFloat: number; cr8: number } {
  const [fr, fg, fb] = unpackRgb(fgHex);
  const [br, bg, bb] = unpackRgb(bgHex);
  const a = Math.max(0, Math.min(1, fgAlpha));
  const rf = fr * a + br * (1 - a);
  const gf = fg * a + bg * (1 - a);
  const bf = fb * a + bb * (1 - a);
  const bgL = relLumFloat(br, bg, bb);
  const lumFloat = relLumFloat(rf, gf, bf);
  const lum8 = relLumFloat(Math.round(rf), Math.round(gf), Math.round(bf));
  return {
    lumFloat,
    lum8,
    crFloat: (Math.max(lumFloat, bgL) + 0.05) / (Math.min(lumFloat, bgL) + 0.05),
    cr8: (Math.max(lum8, bgL) + 0.05) / (Math.min(lum8, bgL) + 0.05),
  };
}

function dRGB(hexA: number, hexB: number): number {
  const [ar, ag, ab] = unpackRgb(hexA);
  const [br, bg, bb] = unpackRgb(hexB);
  return Math.hypot(ar - br, ag - bg, ab - bb);
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

function triSig(t: RecordedTri): string {
  return `${t.color}|${t.alpha.toFixed(5)}|${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)},${t.x2.toFixed(3)},${t.y2.toFixed(3)}`;
}

function ringRadialThickness(tris: readonly RecordedTri[], cx: number, cy: number): number {
  let minR = Infinity;
  let maxR = -Infinity;
  for (const t of tris) {
    for (const [x, y] of [
      [t.x0, t.y0],
      [t.x1, t.y1],
      [t.x2, t.y2],
    ] as const) {
      const r = Math.hypot(x - cx, y - cy);
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
    }
  }
  return maxR - minR;
}

function diskRadius(tris: readonly RecordedTri[], cx: number, cy: number): number {
  let maxR = 0;
  for (const t of tris) {
    for (const [x, y] of [
      [t.x0, t.y0],
      [t.x1, t.y1],
      [t.x2, t.y2],
    ] as const) {
      const r = Math.hypot(x - cx, y - cy);
      if (r > maxR) maxR = r;
    }
  }
  return maxR;
}

function quadAxialAndLateralSpan(
  tris: readonly RecordedTri[],
  px: number,
  py: number,
  dirX: number,
  dirY: number,
): { minAx: number; maxAx: number; width: number } {
  const perpX = -dirY;
  const perpY = dirX;
  let minAx = Infinity;
  let maxAx = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const t of tris) {
    for (const [x, y] of [
      [t.x0, t.y0],
      [t.x1, t.y1],
      [t.x2, t.y2],
    ] as const) {
      const ax = (x - px) * dirX + (y - py) * dirY;
      const lat = (x - px) * perpX + (y - py) * perpY;
      if (ax < minAx) minAx = ax;
      if (ax > maxAx) maxAx = ax;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }
  return { minAx, maxAx, width: maxLat - minLat };
}

function makeLabel() {
  return {
    visible: false,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    setVisible(v: boolean) {
      this.visible = v;
      return this;
    },
    setPosition(x: number, y: number) {
      this.x = x;
      this.y = y;
      return this;
    },
    setText() {
      return this;
    },
    setColor() {
      return this;
    },
    setAlpha() {
      return this;
    },
  };
}

const DARK_BACKING_HEX = 0x0d1015;
const CHASSIS_DARK_HEX = 0x11151d;
const CHASSIS_STEEL_HEX = 0x7e8896;
const THERMAL_REDLINE_STEADY_HEX = 0xf2a33c;
const BLADE_HOT_STEADY_HEX = 0xf5a646;
const BLADE_HOT_REDLINE_STEADY_HEX = 0xffca5a;
const LANCE_CYAN_STEADY_HEX = 0x62c2f0;
const LANCE_CYAN_FLASH_HEX = 0x9be5ff;
const LANCE_GOLD_STEADY_HEX = 0xf2a63d;
const LANCE_GOLD_FLASH_HEX = 0xfde047;
const LANCE_GOLD_REDLINE_STEADY_HEX = 0xffc652;
const LANCE_GOLD_REDLINE_FLASH_HEX = 0xfff282;
const MORTAR_RETICLE_STEADY_HEX = 0xf5a646;
const MORTAR_RETICLE_FLASH_HEX = 0xfde047;
const MORTAR_RETICLE_REDLINE_STEADY_HEX = 0xffbe4f;
const MORTAR_RETICLE_REDLINE_FLASH_HEX = 0xfff078;
const MORTAR_TERMINAL_STEADY_HEX = 0xffcf5c;
const MORTAR_TERMINAL_FLASH_HEX = 0xfff099;
const MORTAR_TERMINAL_REDLINE_STEADY_HEX = 0xffe07d;
const MORTAR_TERMINAL_REDLINE_FLASH_HEX = 0xfff9c2;

const CLIP_BOUNDS: TurretClipBounds = { minX: 50, maxX: 490, minY: 40, maxY: 906 };
const HIGHWAY_CLIP: TurretClipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };
const TIGHT_CLIP: TurretClipBounds = { minX: 254, maxX: 286, minY: 420, maxY: 472 };
const PX = 270;
const PY = 440;

function makeAll6Samples(): ReadonlyArray<{ readonly label: string; readonly proj: DeliveryProjectileSnapshot }> {
  return [
    {
      label: 'rapid_stream',
      proj: {
        x: PX,
        y: PY,
        vx: 0,
        vy: -1050,
        radius: 4.5,
        delivery: 'rapid_stream',
        weaponId: 'ashrain',
        inRedline: false,
        isCrit: false,
      },
    },
    {
      label: 'pierce_slug',
      proj: {
        x: PX,
        y: PY,
        vx: 0,
        vy: -1350,
        radius: 6,
        delivery: 'pierce_slug',
        weaponId: 'ridgebreaker',
        inRedline: false,
        isCrit: false,
        piercedCount: 0,
      },
    },
    {
      label: 'breach_scatter',
      proj: {
        x: PX,
        y: PY,
        vx: 0,
        vy: -980,
        radius: 5.5,
        delivery: 'breach_scatter',
        weaponId: 'mawbore',
        inRedline: false,
        isCrit: false,
      },
    },
    {
      label: 'escalating_lance',
      proj: {
        x: PX,
        y: PY,
        vx: 0,
        vy: -1150,
        radius: 5,
        delivery: 'escalating_lance',
        weaponId: 'ashlance',
        inRedline: false,
        isCrit: false,
        piercedCount: 0,
      },
    },
    {
      label: 'delayed_mortar',
      proj: {
        x: PX,
        y: PY,
        vx: 0,
        vy: -640,
        radius: 7,
        delivery: 'delayed_mortar',
        weaponId: 'cinderlob',
        targetX: PX,
        targetY: 260,
        blastRadius: 67,
        fuseProgress: 0.45,
        inRedline: false,
        isCrit: false,
      },
    },
    {
      label: 'returning_blade:outbound',
      proj: {
        x: PX,
        y: PY,
        vx: 0,
        vy: -760,
        radius: 8,
        delivery: 'returning_blade',
        weaponId: 'tidereel',
        bladePhase: 'outbound',
        inRedline: false,
        isCrit: false,
      },
    },
    {
      label: 'returning_blade:hover',
      proj: {
        x: PX,
        y: PY,
        vx: 0,
        vy: 0,
        radius: 8,
        delivery: 'returning_blade',
        weaponId: 'tidereel',
        bladePhase: 'hover',
        inRedline: false,
        isCrit: false,
      },
    },
    {
      label: 'returning_blade:return',
      proj: {
        x: PX,
        y: PY,
        vx: 0,
        vy: 760,
        radius: 8,
        delivery: 'returning_blade',
        weaponId: 'tidereel',
        bladePhase: 'return',
        inRedline: false,
        isCrit: false,
      },
    },
  ];
}

describe('[M5-30] Critical-Strike Projectile Visual Readability (Hero Turrets: ashlance, cinderlob, tidereel)', () => {
  it('1. guarantees 100% bit-exact backward compatibility across all 6 deliveries for non-true/corrupted isCrit values (strict === true fail-closed on hero deliveries) and leaves rapid_stream, pierce_slug, and breach_scatter 100% untouched', () => {
    const heroFailClosedValues: ReadonlyArray<unknown> = [
      undefined,
      false,
      null,
      0,
      1,
      'true',
      {},
      Number.NaN,
    ];
    const falsyValues: ReadonlyArray<unknown> = [undefined, false, null];

    for (const { label, proj } of makeAll6Samples()) {
      const isHero =
        proj.delivery === 'escalating_lance' ||
        proj.delivery === 'delayed_mortar' ||
        proj.delivery === 'returning_blade';
      const checkValues = isHero ? heroFailClosedValues : falsyValues;

      for (const inRedline of [false, true] as const) {
        for (const [fLabel, fv, fi] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          const base: DeliveryProjectileSnapshot = { ...proj, inRedline, isCrit: false };
          const baseSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(baseSpy, base, fv, fi, 250);
          expect(baseSpy.triangles.length, `${label} baseline emits tris`).toBeGreaterThan(0);
          expect(baseSpy.forbiddenCalls).toEqual([]);

          for (const rawCrit of checkValues) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(
              spy,
              { ...base, isCrit: rawCrit as boolean },
              fv,
              fi,
              250,
            );
            expect(
              spy.triangles,
              `${label} red=${inRedline} ${fLabel} isCrit=${String(rawCrit)} bit-identical to false`,
            ).toEqual(baseSpy.triangles);
            expect(spy.fillStyles).toEqual(baseSpy.fillStyles);
          }
        }
      }
    }

    // rapid_stream, pierce_slug, and breach_scatter remain 100% untouched:
    // - breach_scatter stays bit-identical even for isCrit: true / 1 / 'true' / {}
    const scatterBase = makeAll6Samples().find((s) => s.label === 'breach_scatter')!.proj;
    for (const inRedline of [false, true] as const) {
      for (const [fv, fi] of [
        [false, 0],
        [true, 1],
      ] as const) {
        const refSpy = new StrictWebGLSpy();
        drawDeliveryProjectile(refSpy, { ...scatterBase, inRedline, isCrit: false }, fv, fi, 250);
        for (const rawCrit of [true, 1, 'true', {}] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, { ...scatterBase, inRedline, isCrit: rawCrit as boolean }, fv, fi, 250);
          expect(spy.triangles, `breach_scatter red=${inRedline} isCrit=${String(rawCrit)} untouched`).toEqual(
            refSpy.triangles,
          );
        }
      }
    }

    // - rapid_stream retains exact +6px tail on isCrit: true (and Boolean parity for 1/'true'/{})
    const rapidBase = makeAll6Samples().find((s) => s.label === 'rapid_stream')!.proj;
    {
      const nonCritSpy = new StrictWebGLSpy();
      const critSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(nonCritSpy, { ...rapidBase, isCrit: false }, true, 1, 250);
      drawDeliveryProjectile(critSpy, { ...rapidBase, isCrit: true }, true, 1, 250);
      expect(critSpy.triangles.length).toBe(nonCritSpy.triangles.length);
      const nonCritOuter = quadAxialAndLateralSpan(
        nonCritSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX).slice(0, 2),
        PX,
        PY,
        0,
        -1,
      );
      const critOuter = quadAxialAndLateralSpan(
        critSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX).slice(0, 2),
        PX,
        PY,
        0,
        -1,
      );
      expect(nonCritOuter.minAx - critOuter.minAx, 'rapid_stream keeps exact +6px crit tail').toBeCloseTo(6, 5);
      for (const rawCrit of [1, 'true', {}] as const) {
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, { ...rapidBase, isCrit: rawCrit as boolean }, true, 1, 250);
        expect(spy.triangles, `rapid_stream untouched Boolean(${String(rawCrit)})`).toEqual(critSpy.triangles);
      }
    }

    // - pierce_slug retains exact +10px wake on isCrit: true (and Boolean parity for 1/'true'/{})
    const pierceBase = makeAll6Samples().find((s) => s.label === 'pierce_slug')!.proj;
    {
      const nonCritSpy = new StrictWebGLSpy();
      const critSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(nonCritSpy, { ...pierceBase, isCrit: false }, true, 1, 250);
      drawDeliveryProjectile(critSpy, { ...pierceBase, isCrit: true }, true, 1, 250);
      expect(critSpy.triangles.length).toBe(nonCritSpy.triangles.length);
      const nonCritWake = nonCritSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
      const critWake = critSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
      const nonCritTail = Math.max(nonCritWake.y0, nonCritWake.y1, nonCritWake.y2);
      const critTail = Math.max(critWake.y0, critWake.y1, critWake.y2);
      expect(critTail - nonCritTail, 'pierce_slug keeps exact +10px crit wake').toBeCloseTo(10, 5);
      for (const rawCrit of [1, 'true', {}] as const) {
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, { ...pierceBase, isCrit: rawCrit as boolean }, true, 1, 250);
        expect(spy.triangles, `pierce_slug untouched Boolean(${String(rawCrit)})`).toEqual(critSpy.triangles);
      }
    }
  });

  it('2. renders exact M5-30 geometry & thermal deltas on escalating_lance, delayed_mortar, and returning_blade with 0 extra tris, 0 extra trig, 0 GC, 0 strokePath, channel/alpha safety, and M5-28 deflected lance dRGB >= 90 preserved', () => {
    // 2A. escalating_lance: +8px spearLen, +0.8px sheathW & coreW, spearhead at fgTris[2], !isDeflected colorRamp +0.25, isDeflected dRGB >= 90 preserved
    for (const inRedline of [false, true] as const) {
      for (const [fLabel, fv, fi] of [
        ['Flash-OFF', false, 0],
        ['Flash-ON', true, 1],
      ] as const) {
        for (const pierced of [0, 1, 2, 5] as const) {
          const baseProj: DeliveryProjectileSnapshot = {
            x: PX,
            y: PY,
            vx: 0,
            vy: -1150,
            radius: 5,
            delivery: 'escalating_lance',
            inRedline,
            piercedCount: pierced,
            isCrit: false,
          };
          const normSpy = new StrictWebGLSpy();
          const critSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(normSpy, baseProj, fv, fi, 250);
          drawDeliveryProjectile(critSpy, { ...baseProj, isCrit: true }, fv, fi, 250);

          expect(critSpy.triangles.length, `lance p=${pierced} red=${inRedline} ${fLabel} 0 extra tris`).toBe(
            normSpy.triangles.length,
          );
          expect(critSpy.fillStyles.length, `lance p=${pierced} red=${inRedline} ${fLabel} 0 extra fillStyles`).toBe(
            normSpy.fillStyles.length,
          );
          expect(critSpy.strokePathCalls).toBe(0);

          const normBk = normSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const critBk = critSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const normFg = normSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const critFg = critSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);

          // Pass-1 sheath backing (bk[0..1]) & Pass-2 sheath (fg[0..1])
          const normBkSheath = quadAxialAndLateralSpan(normBk.slice(0, 2), PX, PY, 0, -1);
          const critBkSheath = quadAxialAndLateralSpan(critBk.slice(0, 2), PX, PY, 0, -1);
          const normFgSheath = quadAxialAndLateralSpan(normFg.slice(0, 2), PX, PY, 0, -1);
          const critFgSheath = quadAxialAndLateralSpan(critFg.slice(0, 2), PX, PY, 0, -1);

          expect(normFgSheath.minAx - critFgSheath.minAx, `lance p=${pierced} +8px spearLen`).toBeCloseTo(8, 5);
          expect(normBkSheath.minAx - critBkSheath.minAx, `lance p=${pierced} +8px backing spearLen`).toBeCloseTo(8, 5);
          expect(critFgSheath.width - normFgSheath.width, `lance p=${pierced} +0.8px sheathW`).toBeCloseTo(0.8, 5);
          expect(critBkSheath.width - normBkSheath.width, `lance p=${pierced} +0.8px backing sheathW`).toBeCloseTo(0.8, 5);
          expect(critBkSheath.width - critFgSheath.width, `lance p=${pierced} backing pad = +2.0px`).toBeCloseTo(2.0, 5);

          // Spearhead stays at fgTris[2] (nose tip at +21 along dir)
          const critSpearhead = critFg[2]!;
          expect(Math.min(critSpearhead.y0, critSpearhead.y1, critSpearhead.y2)).toBeCloseTo(PY - 21, 5);
          expect(
            Math.max(critSpearhead.x0, critSpearhead.x1, critSpearhead.x2) -
              Math.min(critSpearhead.x0, critSpearhead.x1, critSpearhead.x2),
          ).toBeCloseTo((5.2 + (pierced / 5) * 2.6 + 0.8) * 0.84 * 2, 4);

          // Incandescent core spine is the last 2 foreground triangles
          const normCore = quadAxialAndLateralSpan(normFg.slice(-2), PX, PY, 0, -1);
          const critCore = quadAxialAndLateralSpan(critFg.slice(-2), PX, PY, 0, -1);
          expect(critCore.width - normCore.width, `lance p=${pierced} +0.8px coreW`).toBeCloseTo(0.8, 5);
          expect(normCore.minAx - critCore.minAx, `lance p=${pierced} +6.4px spineTailLen`).toBeCloseTo(6.4, 5);

          // Color ramp lifted by +0.25 (clamped <= 1) for !isDeflected
          const ramp = pierced / 5;
          const expectedRamp = Math.min(1, (inRedline ? 0.35 + ramp * 0.65 : ramp) + 0.25);
          const expOuterSteady = lerpHex(
            LANCE_CYAN_STEADY_HEX,
            inRedline ? LANCE_GOLD_REDLINE_STEADY_HEX : LANCE_GOLD_STEADY_HEX,
            expectedRamp,
          );
          const expOuterFlash = lerpHex(
            LANCE_CYAN_FLASH_HEX,
            inRedline ? LANCE_GOLD_REDLINE_FLASH_HEX : LANCE_GOLD_FLASH_HEX,
            expectedRamp,
          );
          const expOuter = fv ? expOuterFlash : expOuterSteady;
          expect(critFg[0]!.color, `lance p=${pierced} red=${inRedline} ${fLabel} crit colorRamp+0.25`).toBe(expOuter);
          expect(critFg[0]!.alpha).toBeLessThanOrEqual(0.98);
          if (!inRedline) {
            const [r, g, b] = unpackRgb(critFg[0]!.color);
            expect(Math.max(r, g, b), `lance cold crit maxCh <= 0xfe`).toBeLessThanOrEqual(0xfe);
          }
          if (pierced === 0) {
            expect(critFg[0]!.color, `lance p=0 crit shifts visibly warmer than non-crit`).not.toBe(normFg[0]!.color);
            expect(dRGB(critFg[0]!.color, normFg[0]!.color)).toBeGreaterThanOrEqual(20);
          }

          // Deflected crit lance keeps exact M5-28 electric-violet/magenta-rose color & dRGB >= 90 vs non-deflected crit lance
          const defNormSpy = new StrictWebGLSpy();
          const defCritSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(defNormSpy, { ...baseProj, hasWallBounced: true, isCrit: false }, fv, fi, 250);
          drawDeliveryProjectile(defCritSpy, { ...baseProj, hasWallBounced: true, isCrit: true }, fv, fi, 250);
          expect(defCritSpy.triangles.length).toBe(defNormSpy.triangles.length);
          const defNormFg = defNormSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const defCritFg = defCritSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          expect(defCritFg[0]!.color, `deflected crit lance keeps M5-28 outer hex`).toBe(defNormFg[0]!.color);
          expect(defCritFg[2]!.color, `deflected crit lance keeps M5-28 core hex`).toBe(defNormFg[2]!.color);
          expect(defCritFg[0]!.alpha).toBeLessThanOrEqual(0.98);
          expect(defCritFg[2]!.alpha).toBeLessThanOrEqual(0.98);
          for (const hex of [defCritFg[0]!.color, defCritFg[2]!.color]) {
            const [r, g, b] = unpackRgb(hex);
            expect(Math.max(r, g, b)).toBeLessThanOrEqual(0xfe);
          }
          expect(
            dRGB(defCritFg[0]!.color, critFg[0]!.color),
            `deflected crit vs non-deflected crit lance p=${pierced} red=${inRedline} ${fLabel} dRGB >= 90`,
          ).toBeGreaterThanOrEqual(90);
        }
      }
    }

    // 2B. delayed_mortar: +0.6px innerRingW, critTerminalT = max(terminalT, 0.45) on inner ring & warhead cap, 0.62*shellR cap strictly inside 0.66*shellR collar
    for (const inRedline of [false, true] as const) {
      for (const [fLabel, fv, fi] of [
        ['Flash-OFF', false, 0],
        ['Flash-ON', true, 1],
      ] as const) {
        for (const fuseProgress of [0.2, 0.45, 0.7, 0.85, 1.0] as const) {
          const baseProj: DeliveryProjectileSnapshot = {
            x: PX,
            y: PY,
            vx: 0,
            vy: -640,
            radius: 7,
            delivery: 'delayed_mortar',
            targetX: PX,
            targetY: 260,
            blastRadius: 67,
            fuseProgress,
            inRedline,
            isCrit: false,
          };
          const normSpy = new StrictWebGLSpy();
          const critSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(normSpy, baseProj, fv, fi, 250);
          drawDeliveryProjectile(critSpy, { ...baseProj, isCrit: true }, fv, fi, 250);

          expect(critSpy.triangles.length, `mortar p=${fuseProgress} red=${inRedline} ${fLabel} 0 extra tris`).toBe(
            normSpy.triangles.length,
          );
          expect(critSpy.fillStyles.length, `mortar p=${fuseProgress} red=${inRedline} ${fLabel} 0 extra fillStyles`).toBe(
            normSpy.fillStyles.length,
          );
          expect(critSpy.strokePathCalls).toBe(0);

          // In 'both' mode:
          // Reticle backing: outerRing (20 tris, step=2 -> 10 segs * 2 = 20 tris), innerRing (32 tris), 4 ticks (8 tris) = 60 backing tris
          // Reticle fg: outerRing (20 tris), 4 ticks (8 tris), innerRing (32 tris)
          // Shell backing: shadow (6 tris), casing (10 tris), finBk (1 tri)
          // Shell fg: fin (1 tri), body (10 tris), dark collar (6 tris), warhead cap (6 tris)
          const normFg = normSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const critFg = critSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const normBkReticleInner = normSpy.triangles.slice(20, 52);
          const critBkReticleInner = critSpy.triangles.slice(20, 52);
          // Filter out shadow (0x11151d@0.42) when picking reticle/shell fg by exact indices from Pass-2 foreground
          const normFgOnly = new StrictWebGLSpy();
          const critFgOnly = new StrictWebGLSpy();
          drawDeliveryProjectile(normFgOnly, baseProj, fv, fi, 250, undefined, undefined, false, 'foreground');
          drawDeliveryProjectile(critFgOnly, { ...baseProj, isCrit: true }, fv, fi, 250, undefined, undefined, false, 'foreground');

          const normOuterRing = normFgOnly.triangles.slice(0, 20);
          const critOuterRing = critFgOnly.triangles.slice(0, 20);
          const normInnerRing = normFgOnly.triangles.slice(28, 60);
          const critInnerRing = critFgOnly.triangles.slice(28, 60);
          const critCollar = critFgOnly.triangles.slice(-12, -6);
          const normWarhead = normFgOnly.triangles.slice(-6);
          const critWarhead = critFgOnly.triangles.slice(-6);

          // Outer ring unchanged
          expect(ringRadialThickness(critOuterRing, PX, 260)).toBeCloseTo(
            ringRadialThickness(normOuterRing, PX, 260),
            5,
          );
          // Inner ring widened by exact +0.6px (both Pass-2 fg & Pass-1 backing)
          const normInnerW = ringRadialThickness(normInnerRing, PX, 260);
          const critInnerW = ringRadialThickness(critInnerRing, PX, 260);
          const normBkInnerW = ringRadialThickness(normBkReticleInner, PX, 260);
          const critBkInnerW = ringRadialThickness(critBkReticleInner, PX, 260);
          expect(critInnerW - normInnerW, `mortar p=${fuseProgress} +0.6px innerRingW`).toBeCloseTo(0.6, 4);
          expect(critBkInnerW - normBkInnerW, `mortar p=${fuseProgress} +0.6px backing innerRingW`).toBeCloseTo(0.6, 4);
          expect(critBkInnerW - critInnerW, `mortar p=${fuseProgress} backing pad = +2.0px`).toBeCloseTo(2.0, 4);

          // Thermal shift: critTerminalT = Math.max(terminalT, 0.45)
          const terminalT = fuseProgress > 0.7 ? Math.min(1, (fuseProgress - 0.7) / 0.3) : 0;
          const critTerminalT = Math.max(terminalT, 0.45);
          const expReticle = inRedline
            ? fv
              ? MORTAR_RETICLE_REDLINE_FLASH_HEX
              : MORTAR_RETICLE_REDLINE_STEADY_HEX
            : fv
              ? MORTAR_RETICLE_FLASH_HEX
              : MORTAR_RETICLE_STEADY_HEX;
          const expTermPeak = inRedline
            ? fv
              ? MORTAR_TERMINAL_REDLINE_FLASH_HEX
              : MORTAR_TERMINAL_REDLINE_STEADY_HEX
            : fv
              ? MORTAR_TERMINAL_FLASH_HEX
              : MORTAR_TERMINAL_STEADY_HEX;
          const expTermColor = lerpHex(expReticle, expTermPeak, critTerminalT);

          expect(critInnerRing[0]!.color, `mortar p=${fuseProgress} red=${inRedline} ${fLabel} inner ring color`).toBe(
            expTermColor,
          );
          expect(critInnerRing[0]!.alpha, `mortar innerReticleAlpha <= 0.98`).toBeLessThanOrEqual(0.98);
          if (!inRedline) {
            expect(critWarhead[0]!.color, `mortar cold warhead uses crit terminalColor`).toBe(expTermColor);
            expect(critWarhead[0]!.alpha).toBeLessThanOrEqual(0.98);
          } else {
            expect(critWarhead[0]!.color, `mortar redline warhead stays peak molten`).toBe(expTermPeak);
          }
          if (fuseProgress <= 0.7) {
            expect(critInnerRing[0]!.color, `early-flight crit inner ring visibly hotter than non-crit`).not.toBe(
              normInnerRing[0]!.color,
            );
            expect(critInnerRing[0]!.alpha).toBeGreaterThan(normInnerRing[0]!.alpha + 0.03);
            if (!inRedline) {
              expect(critWarhead[0]!.color, `early-flight cold crit warhead visibly hotter than non-crit`).not.toBe(
                normWarhead[0]!.color,
              );
            }
          }

          // Airborne warhead cap radius = 0.62*shellR strictly inside 0.66*shellR dark recessed collar
          const arcLift = Math.sin(Math.PI * fuseProgress);
          const shellR = Math.max(5.5, 7 * 0.95) * (1 + 0.48 * arcLift);
          const warheadX = PX;
          const warheadY = PY - shellR * 0.28;
          const collarR = diskRadius(critCollar, warheadX, warheadY);
          const normCapR = diskRadius(normWarhead, warheadX, warheadY);
          const critCapR = diskRadius(critWarhead, warheadX, warheadY);
          expect(collarR).toBeCloseTo(shellR * 0.66, 4);
          expect(normCapR).toBeCloseTo(shellR * (inRedline ? 0.56 : 0.5), 4);
          expect(critCapR, `mortar p=${fuseProgress} red=${inRedline} capR = 0.62*shellR`).toBeCloseTo(
            shellR * 0.62,
            4,
          );
          expect(critCapR, `warhead cap strictly inside 0.66*shellR dark collar`).toBeLessThan(collarR - 0.15);
          expect(normFg.length).toBe(critFg.length);
        }
      }
    }

    // 2C. returning_blade: +0.6px outerRingW, +6/+4px return wake, hubFill shifted toward BLADE_HOT_REDLINE_STEADY (maxCh <= 0xfe)
    for (const phase of ['outbound', 'hover', 'return'] as const) {
      const isHotPhase = phase === 'hover' || phase === 'return';
      const vy = phase === 'outbound' ? -760 : phase === 'hover' ? 0 : 760;
      for (const inRedline of [false, true] as const) {
        for (const [fLabel, fv, fi] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          const baseProj: DeliveryProjectileSnapshot = {
            x: PX,
            y: PY,
            vx: 0,
            vy,
            radius: 8,
            delivery: 'returning_blade',
            bladePhase: phase,
            inRedline,
            isCrit: false,
          };
          const normSpy = new StrictWebGLSpy();
          const critSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(normSpy, baseProj, fv, fi, 250);
          drawDeliveryProjectile(critSpy, { ...baseProj, isCrit: true }, fv, fi, 250);

          expect(critSpy.triangles.length, `blade ${phase} red=${inRedline} ${fLabel} 0 extra tris`).toBe(
            normSpy.triangles.length,
          );
          expect(critSpy.fillStyles.length, `blade ${phase} red=${inRedline} ${fLabel} 0 extra fillStyles`).toBe(
            normSpy.fillStyles.length,
          );
          expect(critSpy.strokePathCalls).toBe(0);

          const normBk = normSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const critBk = critSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const normFg = normSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const critFg = critSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);

          const wakeBkCount = phase === 'return' ? 1 : 0;
          const wakeFgCount = phase === 'return' ? 2 : 0;

          // Outer cutting-arc ring (32 tris) widened by exact +0.6px on both Pass-2 fg & Pass-1 backing
          const normOuterRingFg = normFg.slice(wakeFgCount, wakeFgCount + 32);
          const critOuterRingFg = critFg.slice(wakeFgCount, wakeFgCount + 32);
          const normOuterRingBk = normBk.slice(wakeBkCount, wakeBkCount + 32);
          const critOuterRingBk = critBk.slice(wakeBkCount, wakeBkCount + 32);

          const normOuterW = ringRadialThickness(normOuterRingFg, PX, PY);
          const critOuterW = ringRadialThickness(critOuterRingFg, PX, PY);
          const normBkOuterW = ringRadialThickness(normOuterRingBk, PX, PY);
          const critBkOuterW = ringRadialThickness(critOuterRingBk, PX, PY);

          expect(critOuterW - normOuterW, `blade ${phase} +0.6px outerRingW`).toBeCloseTo(0.6, 4);
          expect(critBkOuterW - normBkOuterW, `blade ${phase} +0.6px backing outerRingW`).toBeCloseTo(0.6, 4);
          expect(critBkOuterW - critOuterW, `blade ${phase} backing pad = +2.0px`).toBeCloseTo(2.0, 4);
          expect(critOuterRingFg[0]!.alpha, `blade rimAlpha <= 0.98`).toBeLessThanOrEqual(0.98);

          // Return wake extended by exact +6px outer and +4px core (direction is +Y, wake trails toward -Y)
          if (phase === 'return') {
            const normWakeOuter = normFg[0]!;
            const critWakeOuter = critFg[0]!;
            const normWakeCore = normFg[1]!;
            const critWakeCore = critFg[1]!;
            const normWakeBk = normBk[0]!;
            const critWakeBk = critBk[0]!;

            const normOuterTipY = Math.min(normWakeOuter.y0, normWakeOuter.y1, normWakeOuter.y2);
            const critOuterTipY = Math.min(critWakeOuter.y0, critWakeOuter.y1, critWakeOuter.y2);
            const normCoreTipY = Math.min(normWakeCore.y0, normWakeCore.y1, normWakeCore.y2);
            const critCoreTipY = Math.min(critWakeCore.y0, critWakeCore.y1, critWakeCore.y2);
            const normBkTipY = Math.min(normWakeBk.y0, normWakeBk.y1, normWakeBk.y2);
            const critBkTipY = Math.min(critWakeBk.y0, critWakeBk.y1, critWakeBk.y2);

            expect(normOuterTipY - critOuterTipY, `blade return +6px wakeTailDist`).toBeCloseTo(6, 5);
            expect(normCoreTipY - critCoreTipY, `blade return +4px wakeCoreTailDist`).toBeCloseTo(4, 5);
            expect(critCoreTipY, `blade return wakeCoreTailDist < wakeTailDist`).toBeGreaterThan(critOuterTipY + 4);
            expect(critBkTipY, `blade return Pass-1 wake backing extends past crit outer tip`).toBeLessThan(
              critOuterTipY - 1,
            );
            expect(normBkTipY - critBkTipY, `blade return Pass-1 wake backing advances with +6px wake`).toBeGreaterThan(
              5.5,
            );
            expect(critWakeCore.alpha, `blade wakeCoreAlpha <= 0.98`).toBeLessThanOrEqual(0.98);
          }

          // Inner hub disc (6 tris starting right after wake + 32 outerRing + 4 teeth)
          const hubIdx = wakeFgCount + 32 + 4;
          const normHub = normFg[hubIdx]!;
          const critHub = critFg[hubIdx]!;
          const baseHub = isHotPhase
            ? lerpHex(
                CHASSIS_STEEL_HEX,
                inRedline ? BLADE_HOT_REDLINE_STEADY_HEX : BLADE_HOT_STEADY_HEX,
                inRedline ? 0.58 : 0.45,
              )
            : inRedline
              ? lerpHex(CHASSIS_STEEL_HEX, THERMAL_REDLINE_STEADY_HEX, 0.3)
              : CHASSIS_STEEL_HEX;
          const expectedCritHub = lerpHex(baseHub, BLADE_HOT_REDLINE_STEADY_HEX, isHotPhase ? 0.42 : 0.35);

          expect(normHub.color).toBe(baseHub);
          expect(critHub.color, `blade ${phase} red=${inRedline} crit hubFill hex`).toBe(expectedCritHub);
          expect(critHub.color).not.toBe(normHub.color);
          const [hr, hg, hb] = unpackRgb(critHub.color);
          expect(Math.max(hr, hg, hb), `blade ${phase} red=${inRedline} crit hubFill maxCh <= 0xfe`).toBeLessThanOrEqual(
            0xfe,
          );
          expect(
            compositeMetrics(critHub.color, critHub.alpha, 0x25282f).lumFloat,
            `blade ${phase} red=${inRedline} crit hubFill strictly brighter`,
          ).toBeGreaterThan(compositeMetrics(normHub.color, normHub.alpha, 0x25282f).lumFloat + 0.03);
        }
      }
    }

    // 2D. weaponId-only resolution matches explicit delivery bit-identically under isCrit: true
    for (const [weaponId, delivery, extra] of [
      ['ashlance', 'escalating_lance', { piercedCount: 1 }],
      ['cinderlob', 'delayed_mortar', { targetX: PX, targetY: 260, blastRadius: 67, fuseProgress: 0.45 }],
      ['tidereel', 'returning_blade', { bladePhase: 'return' as const, vy: 760 }],
    ] as const) {
      const byDelivery = new StrictWebGLSpy();
      const byWeapon = new StrictWebGLSpy();
      const common = { x: PX, y: PY, vx: 0, vy: -820, radius: 7, inRedline: true, isCrit: true, ...extra };
      drawDeliveryProjectile(byDelivery, { ...common, delivery }, true, 1, 250);
      drawDeliveryProjectile(byWeapon, { ...common, weaponId }, true, 1, 250);
      expect(byWeapon.triangles, `weaponId=${weaponId} crit parity`).toEqual(byDelivery.triangles);
    }

    // 2E. Zero extra trig calls on all 3 hero crit deliveries vs non-crit
    for (const sample of [
      { x: PX, y: PY, vx: 220, vy: -920, radius: 5, delivery: 'escalating_lance' as const, piercedCount: 2, inRedline: true },
      { x: PX, y: PY, vx: 120, vy: -600, radius: 7, delivery: 'delayed_mortar' as const, targetX: PX, targetY: 260, blastRadius: 67, fuseProgress: 0.45, inRedline: true },
      { x: PX, y: PY, vx: 140, vy: 740, radius: 8, delivery: 'returning_blade' as const, bladePhase: 'return' as const, inRedline: true },
    ]) {
      const countTrig = (isCrit: boolean): number => {
        const c = vi.spyOn(Math, 'cos');
        const s = vi.spyOn(Math, 'sin');
        const t = vi.spyOn(Math, 'tan');
        const a = vi.spyOn(Math, 'atan2');
        drawDeliveryProjectile(new StrictWebGLSpy(), { ...sample, isCrit }, true, 1, 250);
        const total = c.mock.calls.length + s.mock.calls.length + t.mock.calls.length + a.mock.calls.length;
        c.mockRestore();
        s.mockRestore();
        t.mockRestore();
        a.mockRestore();
        return total;
      };
      const baseTrig = countTrig(false);
      const critTrig = countTrig(true);
      expect(critTrig, `${sample.delivery} 0 extra trig calls`).toBe(baseTrig);
      if (sample.delivery === 'escalating_lance') {
        expect(critTrig, 'escalating_lance executes 0 trig calls').toBe(0);
      }
    }

    // 2F. Zero heap allocations (0 GC): source audit of the 3 hero cases + 3000-call zero-alloc sink
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const drawProjStart = src.indexOf('export function drawDeliveryProjectile');
    const lanceStart = src.indexOf("case 'escalating_lance':", drawProjStart);
    const burnStart = src.indexOf('function populateBurnSlagVeins', lanceStart);
    expect(lanceStart).toBeGreaterThan(drawProjStart);
    expect(burnStart).toBeGreaterThan(lanceStart);
    const stripComments = (code: string) => code.replace(/\/\/[^\n]*/g, '');
    const heroCasesCode = stripComments(src.slice(lanceStart, burnStart));
    expect(heroCasesCode).not.toMatch(/\bnew\s+[A-Z]/);
    // Allow BLADE_TOOTH_VERT_SCRATCH[...] indexing, reject array literal construction `= [`
    expect(heroCasesCode).not.toMatch(/=\s*\[/);

    const sink = new NoAllocGraphicsSink();
    const reusable = {
      x: PX,
      y: PY,
      vx: 200,
      vy: -800,
      radius: 7,
      delivery: 'escalating_lance' as 'escalating_lance' | 'delayed_mortar' | 'returning_blade',
      inRedline: false,
      isCrit: true,
      piercedCount: 0,
      targetX: PX,
      targetY: 260,
      blastRadius: 67,
      fuseProgress: 0.45,
      bladePhase: 'return' as 'outbound' | 'hover' | 'return',
    };
    const deliveries = ['escalating_lance', 'delayed_mortar', 'returning_blade'] as const;
    const phases = ['outbound', 'hover', 'return'] as const;
    for (let i = 0; i < 3000; i += 1) {
      reusable.delivery = deliveries[i % 3]!;
      reusable.piercedCount = i % 6;
      reusable.inRedline = (i & 4) !== 0;
      reusable.fuseProgress = (i % 10) / 10;
      reusable.bladePhase = phases[i % 3]!;
      drawDeliveryProjectile(sink, reusable, (i & 8) !== 0, (i & 15) / 15, 250);
    }
    expect(sink.triCount).toBeGreaterThan(60_000);
    expect(Number.isFinite(sink.lastSum)).toBe(true);
  });

  it('3. enforces 101-step Flash monotonicity (0 float & 0 8-bit inversions, smooth 0%->1% dL < 0.02), WCAG 1.4.11 >= 3.05:1 over all 5 bare asphalt tones & 1x/2x Bulwark peak/trough, and audit-r22 underlay CR >= 3.0', () => {
    const surfaces = [0x25282f, 0x2c303a, 0x333845, 0x3b404d, 0x464b56] as const;
    const bulwarkBases = [0x25282f, 0x333845, 0x464b56] as const;
    const auraScratch = createBulwarkAuraToneScratch();

    const probes: ReadonlyArray<{
      readonly label: string;
      readonly proj: DeliveryProjectileSnapshot;
      readonly pickTri: (fg: readonly RecordedTri[]) => RecordedTri;
      readonly backingAlpha: number;
      readonly checkBareBulwark: boolean;
    }> = [
      {
        label: 'escalating_lance:p0:cold:crit',
        proj: { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', piercedCount: 0, inRedline: false, isCrit: true },
        pickTri: (fg) => fg[0]!,
        backingAlpha: 0.85,
        checkBareBulwark: false,
      },
      {
        label: 'escalating_lance:p2:cold:crit',
        proj: { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', piercedCount: 2, inRedline: false, isCrit: true },
        pickTri: (fg) => fg[0]!,
        backingAlpha: 0.85,
        checkBareBulwark: false,
      },
      {
        label: 'escalating_lance:p0:red:crit',
        proj: { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', piercedCount: 0, inRedline: true, isCrit: true },
        pickTri: (fg) => fg[0]!,
        backingAlpha: 0.85,
        checkBareBulwark: true,
      },
      {
        label: 'escalating_lance:p5:red:crit',
        proj: { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', piercedCount: 5, inRedline: true, isCrit: true },
        pickTri: (fg) => fg[0]!,
        backingAlpha: 0.85,
        checkBareBulwark: true,
      },
      {
        label: 'delayed_mortar:early:cold:crit:inner',
        proj: { x: PX, y: PY, vx: 0, vy: -640, radius: 7, delivery: 'delayed_mortar', targetX: PX, targetY: 260, blastRadius: 67, fuseProgress: 0.35, inRedline: false, isCrit: true },
        pickTri: (fg) => fg[28]!,
        backingAlpha: 0.85,
        checkBareBulwark: true,
      },
      {
        label: 'delayed_mortar:terminal:red:crit:inner',
        proj: { x: PX, y: PY, vx: 0, vy: -640, radius: 7, delivery: 'delayed_mortar', targetX: PX, targetY: 260, blastRadius: 67, fuseProgress: 0.92, inRedline: true, isCrit: true },
        pickTri: (fg) => fg[28]!,
        backingAlpha: 0.85,
        checkBareBulwark: true,
      },
      {
        label: 'delayed_mortar:early:cold:crit:warhead',
        proj: { x: PX, y: PY, vx: 0, vy: -640, radius: 7, delivery: 'delayed_mortar', targetX: PX, targetY: 260, blastRadius: 67, fuseProgress: 0.35, inRedline: false, isCrit: true },
        pickTri: (fg) => fg[fg.length - 1]!,
        backingAlpha: 1.0,
        checkBareBulwark: true,
      },
      {
        label: 'returning_blade:outbound:cold:crit:hub',
        proj: { x: PX, y: PY, vx: 0, vy: -760, radius: 8, delivery: 'returning_blade', bladePhase: 'outbound', inRedline: false, isCrit: true },
        pickTri: (fg) => fg[36]!,
        backingAlpha: 1.0,
        checkBareBulwark: false,
      },
      {
        label: 'returning_blade:outbound:red:crit:hub',
        proj: { x: PX, y: PY, vx: 0, vy: -760, radius: 8, delivery: 'returning_blade', bladePhase: 'outbound', inRedline: true, isCrit: true },
        pickTri: (fg) => fg[36]!,
        backingAlpha: 1.0,
        checkBareBulwark: false,
      },
      {
        label: 'returning_blade:hover:cold:crit:hub',
        proj: { x: PX, y: PY, vx: 0, vy: 0, radius: 8, delivery: 'returning_blade', bladePhase: 'hover', inRedline: false, isCrit: true },
        pickTri: (fg) => fg[36]!,
        backingAlpha: 1.0,
        checkBareBulwark: false,
      },
      {
        label: 'returning_blade:return:red:crit:hub',
        proj: { x: PX, y: PY, vx: 0, vy: 760, radius: 8, delivery: 'returning_blade', bladePhase: 'return', inRedline: true, isCrit: true },
        pickTri: (fg) => fg[38]!,
        backingAlpha: 1.0,
        checkBareBulwark: false,
      },
      {
        label: 'returning_blade:return:red:crit:rim',
        proj: { x: PX, y: PY, vx: 0, vy: 760, radius: 8, delivery: 'returning_blade', bladePhase: 'return', inRedline: true, isCrit: true },
        pickTri: (fg) => fg[2]!,
        backingAlpha: 0.85,
        checkBareBulwark: true,
      },
    ];

    for (const probe of probes) {
      // 3A. 101-step Flash monotonicity (0 float & 0 8-bit inversions, 0%->1% dL < 0.02) & WCAG >= 3.05:1 over all 5 bare asphalt tones
      for (const bg of surfaces) {
        let prevF = -1;
        let prev8 = -1;
        for (let step = 0; step <= 100; step += 1) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, probe.proj, step > 0, step / 100, 125, undefined, undefined, true, 'foreground');
          const tri = probe.pickTri(spy.triangles);
          const m = compositeMetrics(tri.color, tri.alpha, bg);
          expect(m.crFloat, `${probe.label} @${step}% over 0x${bg.toString(16)} float CR >= 3.05`).toBeGreaterThanOrEqual(
            3.05,
          );
          expect(m.cr8, `${probe.label} @${step}% over 0x${bg.toString(16)} 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(
            3.05,
          );
          if (step === 1) {
            expect(Math.abs(m.lumFloat - prevF), `${probe.label} 0%->1% smooth dL < 0.02`).toBeLessThan(0.02);
          }
          if (prevF >= 0) {
            expect(m.lumFloat, `${probe.label} @${step}% over 0x${bg.toString(16)} float monotonic`).toBeGreaterThanOrEqual(
              prevF - 1e-12,
            );
            expect(m.lum8, `${probe.label} @${step}% over 0x${bg.toString(16)} 8-bit monotonic`).toBeGreaterThanOrEqual(
              prev8 - 1e-12,
            );
          }
          prevF = m.lumFloat;
          prev8 = m.lum8;
        }
      }

      // 3B. 1x & 2x Bulwark aura at exact peak (185.19ms) and trough (555.56ms) over #25282f, #333845, #464b56
      for (const baseSurf of bulwarkBases) {
        for (const timeMs of [185.19, 555.56] as const) {
          let prev1xBkF = -1;
          let prev1xBk8 = -1;
          let prev2xBkF = -1;
          let prev2xBk8 = -1;
          for (let step = 0; step <= 100; step += 1) {
            const flashOn = step > 0;
            const flashVal = step / 100;
            fillBulwarkAuraVisualTone(auraScratch, flashOn, flashVal, timeMs);
            const over1x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, baseSurf);
            const over2x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, over1x);
            const backed1x = compositeHexOver(DARK_BACKING_HEX, probe.backingAlpha, over1x);
            const backed2x = compositeHexOver(DARK_BACKING_HEX, probe.backingAlpha, over2x);

            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, probe.proj, flashOn, flashVal, timeMs, undefined, undefined, true, 'foreground');
            const tri = probe.pickTri(spy.triangles);
            const m1xBk = compositeMetrics(tri.color, tri.alpha, backed1x);
            const m2xBk = compositeMetrics(tri.color, tri.alpha, backed2x);

            expect(
              m1xBk.crFloat,
              `${probe.label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+1x+Pass1 float CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              m1xBk.cr8,
              `${probe.label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+1x+Pass1 8-bit CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              m2xBk.crFloat,
              `${probe.label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+2x+Pass1 float CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              m2xBk.cr8,
              `${probe.label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+2x+Pass1 8-bit CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);

            if (probe.checkBareBulwark) {
              const m1x = compositeMetrics(tri.color, tri.alpha, over1x);
              const m2x = compositeMetrics(tri.color, tri.alpha, over2x);
              expect(m1x.crFloat, `${probe.label} bare 1x Bulwark float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
              expect(m2x.crFloat, `${probe.label} bare 2x Bulwark float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
            }

            if (prev1xBkF >= 0) {
              expect(m1xBk.lumFloat).toBeGreaterThanOrEqual(prev1xBkF - 1e-12);
              expect(m1xBk.lum8).toBeGreaterThanOrEqual(prev1xBk8 - 1e-12);
              expect(m2xBk.lumFloat).toBeGreaterThanOrEqual(prev2xBkF - 1e-12);
              expect(m2xBk.lum8).toBeGreaterThanOrEqual(prev2xBk8 - 1e-12);
            }
            prev1xBkF = m1xBk.lumFloat;
            prev1xBk8 = m1xBk.lum8;
            prev2xBkF = m2xBk.lumFloat;
            prev2xBk8 = m2xBk.lum8;
          }
        }
      }
    }

    // 3D. [Audit R52 #2 P2] delayed_mortar crit non-RM pulsing (peak 172.41ms / trough 517.24ms) & progress [0..1] monotonicity
    for (const inRedline of [false, true] as const) {
      for (const timeMs of [172.41, 517.24] as const) {
        let prevLum = -1;
        for (let step = 0; step <= 10; step += 1) {
          const fuseProgress = step / 10;
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(
            spy,
            {
              x: PX,
              y: PY,
              vx: 0,
              vy: -640,
              radius: 7,
              delivery: 'delayed_mortar',
              targetX: PX,
              targetY: 260,
              blastRadius: 67,
              fuseProgress,
              inRedline,
              isCrit: true,
            },
            true,
            1,
            timeMs,
            undefined,
            undefined,
            false,
            'foreground',
          );
          const innerTri = spy.triangles[28]!;
          expect(innerTri.alpha, `mortar crit non-RM t=${timeMs} p=${fuseProgress} alpha <= 0.98`).toBeLessThanOrEqual(
            0.98,
          );
          const m = compositeMetrics(innerTri.color, innerTri.alpha, 0x333845);
          expect(m.crFloat, `mortar crit non-RM t=${timeMs} p=${fuseProgress} CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
          if (prevLum >= 0) {
            expect(
              m.lumFloat,
              `mortar crit non-RM t=${timeMs} red=${inRedline} progress ${fuseProgress} monotonic`,
            ).toBeGreaterThanOrEqual(prevLum - 1e-12);
          }
          prevLum = m.lumFloat;
        }
      }
    }

    // 3C. audit-r22 stack underlay CR >= 3.0 across all 3 hero crit deliveries (cold & redline, 0%/50%/100% Flash)
    const structuralSkip = new Set([0x11151d, 0x181c24, 0x5d6775, 0x687382, 0x7e8896, 0x9aa4b2, 0xd9cbb5]);
    const r22Samples: ReadonlyArray<DeliveryProjectileSnapshot> = [
      { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', piercedCount: 0, inRedline: false, isCrit: true },
      { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', piercedCount: 3, inRedline: true, isCrit: true },
      { x: PX, y: PY, vx: 0, vy: -640, radius: 7, delivery: 'delayed_mortar', targetX: PX, targetY: 260, blastRadius: 67, fuseProgress: 0.45, inRedline: false, isCrit: true },
      { x: PX, y: PY, vx: 0, vy: -640, radius: 7, delivery: 'delayed_mortar', targetX: PX, targetY: 260, blastRadius: 67, fuseProgress: 0.92, inRedline: true, isCrit: true },
      { x: PX, y: PY, vx: 0, vy: -760, radius: 8, delivery: 'returning_blade', bladePhase: 'outbound', inRedline: false, isCrit: true },
      { x: PX, y: PY, vx: 0, vy: 0, radius: 8, delivery: 'returning_blade', bladePhase: 'hover', inRedline: false, isCrit: true },
      { x: PX, y: PY, vx: 0, vy: 760, radius: 8, delivery: 'returning_blade', bladePhase: 'return', inRedline: true, isCrit: true },
    ];
    for (const sample of r22Samples) {
      for (const [fv, fi] of [
        [false, 0],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        const g = new StrictWebGLSpy();
        drawDeliveryProjectile(g, sample, fv, fi, 250);
        let checked = 0;
        for (let i = 0; i < g.triangles.length; i += 1) {
          const tri = g.triangles[i]!;
          if (tri.color === DARK_BACKING_HEX || structuralSkip.has(tri.color)) continue;
          if (tri.alpha >= 0.99 && relLumFloat(...unpackRgb(tri.color)) < 0.25) continue;
          const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
          const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
          let underlyingBg: number | null = null;
          for (let j = i - 1; j >= 0; j -= 1) {
            const bg = g.triangles[j]!;
            if (bg.alpha >= 0.99 && pointInTri(cx, cy, bg)) {
              underlyingBg = bg.color;
              break;
            }
          }
          if (underlyingBg !== null) {
            checked += 1;
            const m = compositeMetrics(tri.color, tri.alpha, underlyingBg);
            expect(
              m.crFloat,
              `${sample.delivery} tri#${i} (0x${tri.color.toString(16)}@${tri.alpha.toFixed(2)}) over 0x${underlyingBg.toString(16)} CR >= 3.0`,
            ).toBeGreaterThanOrEqual(3.0);
          }
        }
        if (sample.delivery !== 'escalating_lance') {
          expect(checked, `${sample.delivery} inspected opaque-backed emissives/hub`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('4. enforces strict 2-Pass order, WebGL fast-batch parity, Canvas2D fallback parity, tight clipBounds parity, escalating_lance muzzleTailClampDist birth-frame clamp parity, Flash fail-closed hardening, and reducedMotion invariance', () => {
    const heroCritSamples: ReadonlyArray<{ readonly label: string; readonly proj: DeliveryProjectileSnapshot; readonly retClip?: TurretClipBounds }> = [
      {
        label: 'escalating_lance:crit',
        proj: { x: PX, y: PY, vx: -340, vy: -860, radius: 5, delivery: 'escalating_lance', piercedCount: 2, inRedline: true, isCrit: true },
      },
      {
        label: 'delayed_mortar:crit',
        proj: { x: PX, y: PY, vx: 120, vy: -600, radius: 7, delivery: 'delayed_mortar', targetX: PX, targetY: 260, blastRadius: 67, fuseProgress: 0.45, inRedline: true, isCrit: true },
        retClip: HIGHWAY_CLIP,
      },
      {
        label: 'returning_blade:outbound:crit',
        proj: { x: PX, y: PY, vx: -220, vy: -720, radius: 8, delivery: 'returning_blade', bladePhase: 'outbound', inRedline: false, isCrit: true },
      },
      {
        label: 'returning_blade:return:crit',
        proj: { x: PX, y: PY, vx: 180, vy: 740, radius: 8, delivery: 'returning_blade', bladePhase: 'return', inRedline: true, isCrit: true },
      },
    ];

    for (const { label, proj, retClip } of heroCritSamples) {
      // 4A. Strict 2-Pass backing/foreground order
      for (const [fv, fi] of [
        [false, 0],
        [true, 1],
      ] as const) {
        const gBoth = new StrictWebGLSpy();
        const gBack = new StrictWebGLSpy();
        const gFg = new StrictWebGLSpy();
        drawDeliveryProjectile(gBoth, proj, fv, fi, 250, CLIP_BOUNDS, retClip, false, 'both');
        drawDeliveryProjectile(gBack, proj, fv, fi, 250, CLIP_BOUNDS, retClip, false, 'backing');
        drawDeliveryProjectile(gFg, proj, fv, fi, 250, CLIP_BOUNDS, retClip, false, 'foreground');

        expect(gBoth.strokePathCalls + gBack.strokePathCalls + gFg.strokePathCalls).toBe(0);
        expect(gBack.triangles.length).toBeGreaterThan(0);
        expect(gFg.triangles.length).toBeGreaterThan(0);
        expect(gBack.triangles.length + gFg.triangles.length).toBe(gBoth.triangles.length);
        expect(gFg.triangles.some((t) => t.color === DARK_BACKING_HEX), `${label} zero 0x0d1015 in fg`).toBe(false);

        if (proj.delivery === 'delayed_mortar') {
          expect([...gBack.triangles, ...gFg.triangles].map(triSig).sort()).toEqual(gBoth.triangles.map(triSig).sort());
          expect(gBack.triangles.every((t) => t.color === DARK_BACKING_HEX || t.color === CHASSIS_DARK_HEX)).toBe(true);
        } else {
          expect([...gBack.triangles, ...gFg.triangles].map(triSig)).toEqual(gBoth.triangles.map(triSig));
          expect(gBack.triangles.every((t) => t.color === DARK_BACKING_HEX)).toBe(true);
          const maxBkOrder = Math.max(...gBoth.triangles.filter((t) => t.color === DARK_BACKING_HEX).map((t) => t.order));
          const minFgOrder = Math.min(...gBoth.triangles.filter((t) => t.color !== DARK_BACKING_HEX).map((t) => t.order));
          expect(maxBkOrder, `${label} Pass-1 strictly before Pass-2`).toBeLessThan(minFgOrder);
        }
      }

      // 4B. WebGL fast-batch exact vertex-buffer parity
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);
      drawDeliveryProjectile(fast.gfx, proj, true, 0.75, 250, CLIP_BOUNDS, retClip);
      drawDeliveryProjectile(ref.gfx, proj, true, 0.75, 250, CLIP_BOUNDS, retClip);
      const stats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
      const fastOut = fast.render();
      const refOut = ref.render();
      expect(stats.legacyCmdCount, `${label} fast-batch 0 legacy cmds`).toBe(0);
      expect(fast.counters.fallbackFillTriangle, `${label} fast-batch 0 fallback fillTriangle`).toBe(0);
      expect(ref.counters.fallbackFillTriangle).toBe(stats.triCount);
      expect(fastOut.vertexCount).toBe(refOut.vertexCount);
      expect(Array.from(fastOut.f32)).toEqual(Array.from(refOut.f32));
      expect(Array.from(fastOut.u32)).toEqual(Array.from(refOut.u32));

      // 4C. Canvas2D fallback parity (0 strokePath, exact fg colors & finite clipped polygons)
      const glRef = new StrictWebGLSpy();
      const c2d = new StrictCanvas2DSpy();
      drawDeliveryProjectile(glRef, proj, true, 0.75, 250);
      drawDeliveryProjectile(c2d as unknown as GraphicsLike, proj, true, 0.75, 250);
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.polys.length).toBeGreaterThan(0);
      const glFgColors = new Set(glRef.triangles.filter((t) => t.color !== DARK_BACKING_HEX).map((t) => t.color));
      const c2dFgColors = new Set(c2d.polys.filter((p) => p.color !== DARK_BACKING_HEX).map((p) => p.color));
      expect(c2dFgColors, `${label} Canvas2D emits exact same foreground palette`).toEqual(glFgColors);

      // 4D. Tight clipBounds parity on BOTH WebGL & Canvas2D + invalid clipBounds fail-closed
      const glClip = new StrictWebGLSpy();
      const c2dClip = new StrictCanvas2DSpy();
      drawDeliveryProjectile(glClip, proj, true, 1, 250, TIGHT_CLIP, TIGHT_CLIP);
      drawDeliveryProjectile(c2dClip as unknown as GraphicsLike, proj, true, 1, 250, TIGHT_CLIP, TIGHT_CLIP);
      expect(glClip.strokePathCalls).toBe(0);
      expect(c2dClip.strokePathCalls).toBe(0);
      expect(glClip.triangles.length).toBeGreaterThan(0);
      expect(c2dClip.polys.length).toBeGreaterThan(0);
      for (const t of glClip.triangles) {
        for (const x of [t.x0, t.x1, t.x2]) {
          expect(x).toBeGreaterThanOrEqual(TIGHT_CLIP.minX - 1e-4);
          expect(x).toBeLessThanOrEqual(TIGHT_CLIP.maxX + 1e-4);
        }
        for (const y of [t.y0, t.y1, t.y2]) {
          expect(y).toBeGreaterThanOrEqual(TIGHT_CLIP.minY - 1e-4);
          expect(y).toBeLessThanOrEqual(TIGHT_CLIP.maxY + 1e-4);
        }
      }
      for (const poly of c2dClip.polys) {
        for (const [vx, vy] of poly.points) {
          expect(vx).toBeGreaterThanOrEqual(TIGHT_CLIP.minX - 1e-4);
          expect(vx).toBeLessThanOrEqual(TIGHT_CLIP.maxX + 1e-4);
          expect(vy).toBeGreaterThanOrEqual(TIGHT_CLIP.minY - 1e-4);
          expect(vy).toBeLessThanOrEqual(TIGHT_CLIP.maxY + 1e-4);
        }
      }
      for (const badClip of [
        { minX: 300, maxX: 200, minY: 40, maxY: 900 },
        { minX: Number.NaN, maxX: 490, minY: 40, maxY: 900 },
      ] as const) {
        const badSpy = new StrictWebGLSpy();
        drawDeliveryProjectile(badSpy, proj, true, 1, 250, badClip);
        expect(badSpy.triangles.length).toBe(0);
      }

      // 4E. Flash fail-closed hardening + reducedMotion timestamp invariance
      const offSpy = new StrictWebGLSpy();
      const onSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(offSpy, proj, false, 0, 250);
      drawDeliveryProjectile(onSpy, proj, true, 1, 250);
      for (const [fv, fi] of [
        [false, 1.0],
        [false, 0.5],
        [true, 0],
        [true, -0.5],
        [true, Number.NaN],
        [true, Number.POSITIVE_INFINITY],
        [true, Number.NEGATIVE_INFINITY],
        [true, 1e7],
        [true, 1e308],
      ] as const) {
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, proj, fv, fi, 250);
        expect(spy.triangles, `${label} fail-closed (${fv}, ${fi}) === Flash-OFF`).toEqual(offSpy.triangles);
      }
      for (const hi of [1.5, 100] as const) {
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, proj, true, hi, 250);
        expect(spy.triangles, `${label} clamp-high (${hi}) === Flash-ON`).toEqual(onSpy.triangles);
      }

      const rmA = new StrictWebGLSpy();
      const rmB = new StrictWebGLSpy();
      drawDeliveryProjectile(rmA, proj, true, 1, 0, CLIP_BOUNDS, retClip, true);
      drawDeliveryProjectile(rmB, proj, true, 1, 98765, CLIP_BOUNDS, retClip, true);
      expect(rmB.triangles, `${label} reducedMotion timestamp-invariant`).toEqual(rmA.triangles);
    }

    // 4F. escalating_lance muzzleTailClampDist birth-frame clamp parity (+8px crit NEVER leaks behind muzzle!)
    for (const [vx, vy] of [
      [0, -1150],
      [420, -1070],
    ] as const) {
      const speed = Math.hypot(vx, vy);
      const dirX = vx / speed;
      const dirY = vy / speed;
      for (const clampDist of [6, 12, 24, 38, 44, 52] as const) {
        for (const piercedCount of [0, 3] as const) {
          for (const inRedline of [false, true] as const) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(
              spy,
              {
                x: PX,
                y: PY,
                vx,
                vy,
                radius: 5,
                delivery: 'escalating_lance',
                piercedCount,
                inRedline,
                isCrit: true,
                muzzleTailClampDist: clampDist,
              },
              true,
              1,
              250,
            );
            expect(spy.triangles.length).toBeGreaterThan(0);
            for (const t of spy.triangles) {
              for (const [x, y] of [
                [t.x0, t.y0],
                [t.x1, t.y1],
                [t.x2, t.y2],
              ] as const) {
                const rearDist = -((x - PX) * dirX + (y - PY) * dirY);
                expect(
                  rearDist,
                  `lance crit clamp=${clampDist} p=${piercedCount} red=${inRedline} rearDist <= clampDist`,
                ).toBeLessThanOrEqual(clampDist + 1e-4);
              }
            }
          }
        }
      }
    }
  });

  it('5. real stepSim + AshtideScene.renderWorld(1) E2E across ashlance, cinderlob, and tidereel (outbound + return) with critChance 1 vs 0 paints live crit geometry & color uplift onto fxGfx with 0 strokePath and 0 NaN', () => {
    interface SceneAccess {
      sim: SimState;
      fxGfx: StrictWebGLSpy;
      worldGfx: StrictWebGLSpy;
      hudGfx: StrictWebGLSpy;
      overlayGfx: StrictWebGLSpy;
      accessibility: {
        flashEnabled: boolean;
        flashIntensity: number;
        shakeEnabled: boolean;
        shakeIntensity: number;
        reducedMotion?: boolean;
      };
      damageNumberPool: DamageNumberPool;
      damageNumberRenderer: { render: () => void };
      overheatReticleLabel: ReturnType<typeof makeLabel>;
      sweepCalloutLabel: ReturnType<typeof makeLabel>;
      onboardingHintLabel: ReturnType<typeof makeLabel>;
      renderWorld: (alpha: number) => void;
    }

    const createScene = (sim: SimState, flashEnabled = false, flashIntensity = 0): SceneAccess => {
      const scene = new AshtideScene() as unknown as SceneAccess;
      scene.sim = sim;
      scene.worldGfx = new StrictWebGLSpy();
      scene.fxGfx = new StrictWebGLSpy();
      scene.hudGfx = new StrictWebGLSpy();
      scene.overlayGfx = new StrictWebGLSpy();
      scene.damageNumberPool = new DamageNumberPool();
      scene.damageNumberRenderer = { render: () => {} };
      scene.overheatReticleLabel = makeLabel();
      scene.sweepCalloutLabel = makeLabel();
      scene.onboardingHintLabel = makeLabel();
      scene.accessibility = {
        flashEnabled,
        flashIntensity,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };
      return scene;
    };

    const assertCleanFx = (spy: StrictWebGLSpy, label: string) => {
      expect(spy.strokePathCalls, `${label}: 0 strokePath`).toBe(0);
      expect(spy.triangles.length, `${label}: renders triangles`).toBeGreaterThan(0);
      for (const t of spy.triangles) {
        expect(
          Number.isFinite(t.x0) &&
            Number.isFinite(t.y0) &&
            Number.isFinite(t.x1) &&
            Number.isFinite(t.y1) &&
            Number.isFinite(t.x2) &&
            Number.isFinite(t.y2),
          `${label}: 0 NaN coords`,
        ).toBe(true);
      }
    };

    const spawnAndCapture = (
      turretId: 'ashlance' | 'cinderlob' | 'tidereel',
      critChance: 0 | 1,
      minStepsAfterSpawn: number,
      waitForPhase?: 'outbound' | 'return',
    ): { proj: Projectile; fx: StrictWebGLSpy } => {
      const baseSpec = turretDefToSimSpec(TURRET_BY_ID[turretId]);
      const sim = createSimState(5300 + (turretId === 'ashlance' ? 1 : turretId === 'cinderlob' ? 2 : 3), {
        turretSpec: { ...baseSpec, critChance, spreadRad: 0 },
      });
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.aimAngle = -Math.PI / 2;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.turret.fireCooldown = 0;
      sim.ashers.length = 0;

      let stepsAfterSpawn = -1;
      let stepsInPhase = 0;
      for (let step = 0; step < 240; step += 1) {
        stepSim(sim, { aimX: 270, aimY: 220, holdFire: step === 0 });
        const p = sim.projectiles[0];
        if (!p) continue;
        if (stepsAfterSpawn < 0) stepsAfterSpawn = 0;
        else stepsAfterSpawn += 1;
        const phaseOk = waitForPhase === undefined || p.bladePhase === waitForPhase;
        if (phaseOk) stepsInPhase += 1;
        else stepsInPhase = 0;
        if (stepsAfterSpawn >= minStepsAfterSpawn && phaseOk && (waitForPhase !== 'return' || stepsInPhase >= 8)) {
          sim.projectiles = [p];
          const scene = createScene(sim, false, 0);
          scene.renderWorld(1);
          assertCleanFx(scene.fxGfx, `${turretId} crit=${critChance} phase=${waitForPhase ?? 'any'}`);
          return { proj: p, fx: scene.fxGfx };
        }
      }
      throw new Error(`Failed to capture ${turretId} (crit=${critChance}, phase=${waitForPhase ?? 'any'})`);
    };

    // 5A. ashlance (escalating_lance): critChance=1 vs 0 -> longer & warmer solar-gold-shifted lance on fxGfx
    {
      const norm = spawnAndCapture('ashlance', 0, 5);
      const crit = spawnAndCapture('ashlance', 1, 5);
      expect(norm.proj.isCrit).toBe(false);
      expect(crit.proj.isCrit).toBe(true);
      expect(crit.proj.x).toBeCloseTo(norm.proj.x, 4);
      expect(crit.proj.y).toBeCloseTo(norm.proj.y, 4);

      const expectedCritOuter = lerpHex(LANCE_CYAN_STEADY_HEX, LANCE_GOLD_STEADY_HEX, 0.25);
      expect(
        norm.fx.triangles.some((t) => t.color === LANCE_CYAN_STEADY_HEX),
        'ashlance non-crit paints cool cyan outer sheath',
      ).toBe(true);
      expect(
        crit.fx.triangles.some((t) => t.color === expectedCritOuter),
        'ashlance crit paints warm solar-gold-shifted outer sheath',
      ).toBe(true);

      const normSheath = norm.fx.triangles.filter((t) => t.color === LANCE_CYAN_STEADY_HEX);
      const critSheath = crit.fx.triangles.filter((t) => t.color === expectedCritOuter);
      const normMaxY = Math.max(...normSheath.flatMap((t) => [t.y0, t.y1, t.y2]));
      const critMaxY = Math.max(...critSheath.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(critMaxY - normMaxY, 'ashlance live crit sheath extends +8px farther').toBeCloseTo(8, 3);
    }

    // 5B. cinderlob (delayed_mortar): critChance=1 vs 0 -> molten-gold inner ring & larger warhead cap on fxGfx
    {
      const norm = spawnAndCapture('cinderlob', 0, 4);
      const crit = spawnAndCapture('cinderlob', 1, 4);
      expect(norm.proj.isCrit).toBe(false);
      expect(crit.proj.isCrit).toBe(true);
      expect(crit.proj.x).toBeCloseTo(norm.proj.x, 4);
      expect(crit.proj.y).toBeCloseTo(norm.proj.y, 4);

      const expectedCritTerm = lerpHex(MORTAR_RETICLE_STEADY_HEX, MORTAR_TERMINAL_STEADY_HEX, 0.45);
      expect(
        norm.fx.triangles.some((t) => t.color === expectedCritTerm),
        'cinderlob early non-crit does not paint crit terminal color',
      ).toBe(false);
      expect(
        crit.fx.triangles.some((t) => t.color === expectedCritTerm),
        'cinderlob early crit paints molten-gold critTerminalT=0.45 on fxGfx',
      ).toBe(true);

      const critTermTris = crit.fx.triangles.filter((t) => t.color === expectedCritTerm);
      // Both inner reticle ring (near targetY) AND airborne warhead cap (near proj.y) receive critTermColor
      expect(critTermTris.some((t) => Math.abs((t.y0 + t.y1 + t.y2) / 3 - crit.proj.targetY!) < 80)).toBe(true);
      expect(critTermTris.some((t) => Math.abs((t.y0 + t.y1 + t.y2) / 3 - crit.proj.y) < 25)).toBe(true);
    }

    // 5C. tidereel (returning_blade): critChance=1 vs 0 across BOTH outbound AND return phases
    {
      const outNorm = spawnAndCapture('tidereel', 0, 4, 'outbound');
      const outCrit = spawnAndCapture('tidereel', 1, 4, 'outbound');
      expect(outNorm.proj.isCrit).toBe(false);
      expect(outCrit.proj.isCrit).toBe(true);

      const expOutHubCrit = lerpHex(CHASSIS_STEEL_HEX, BLADE_HOT_REDLINE_STEADY_HEX, 0.35);
      expect(
        outNorm.fx.triangles.some((t) => t.color === CHASSIS_STEEL_HEX),
        'tidereel outbound non-crit paints steel hub',
      ).toBe(true);
      expect(
        outCrit.fx.triangles.some((t) => t.color === expOutHubCrit),
        'tidereel outbound crit paints solar-gold-shifted hub',
      ).toBe(true);

      const retNorm = spawnAndCapture('tidereel', 0, 5, 'return');
      const retCrit = spawnAndCapture('tidereel', 1, 5, 'return');
      expect(retNorm.proj.isCrit).toBe(false);
      expect(retCrit.proj.isCrit).toBe(true);
      expect(retCrit.proj.bladePhase).toBe('return');

      const baseHotHub = lerpHex(CHASSIS_STEEL_HEX, BLADE_HOT_STEADY_HEX, 0.45);
      const expRetHubCrit = lerpHex(baseHotHub, BLADE_HOT_REDLINE_STEADY_HEX, 0.42);
      expect(
        retNorm.fx.triangles.some((t) => t.color === baseHotHub),
        'tidereel return non-crit paints hot hub',
      ).toBe(true);
      expect(
        retCrit.fx.triangles.some((t) => t.color === expRetHubCrit),
        'tidereel return crit paints solar-gold-shifted hot hub',
      ).toBe(true);

      // Return wake trails along -dir (opposite returning velocity) and extends exact +6px farther
      const retSpeed = Math.hypot(retCrit.proj.vx, retCrit.proj.vy);
      const retDirX = retCrit.proj.vx / retSpeed;
      const retDirY = retCrit.proj.vy / retSpeed;
      const maxRearProj = (tris: readonly RecordedTri[], bx: number, by: number): number => {
        let maxD = -Infinity;
        for (const t of tris) {
          for (const [x, y] of [
            [t.x0, t.y0],
            [t.x1, t.y1],
            [t.x2, t.y2],
          ] as const) {
            const rear = -((x - bx) * retDirX + (y - by) * retDirY);
            if (rear > maxD) maxD = rear;
          }
        }
        return maxD;
      };
      const retNormWakeRear = maxRearProj(
        retNorm.fx.triangles.filter((t) => t.color === BLADE_HOT_STEADY_HEX),
        retNorm.proj.x,
        retNorm.proj.y,
      );
      const retCritWakeRear = maxRearProj(
        retCrit.fx.triangles.filter((t) => t.color === BLADE_HOT_STEADY_HEX),
        retCrit.proj.x,
        retCrit.proj.y,
      );
      expect(retCritWakeRear - retNormWakeRear, 'tidereel live return crit wake extends +6px farther along -dir').toBeCloseTo(
        6,
        3,
      );
    }

    // 5D. [Audit R52 #1 P1 & #2 P2] AshtideScene.fillDeliveryProjScratch escalating_lance crit straddle C0 & barrel-clearance regression:
    // piercedCount=4,5 + inRedline=true + isCrit=true (max spearLen=74px, halfW=5.3px) MUST NOT snap tail or back-bite <= 57.5px
    // across fwd=125.49->125.51 or 133.49->133.51 (deg=0° & 15°), and coexisting crit + non-crit bolts MUST have zero scratch.isCrit bleed!
    {
      const sim = createSimState(5309, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashlance) });
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.aimAngle = -Math.PI / 2;
      const scene = createScene(sim, false, 0);
      const tx = sim.turret.x;
      const ty = sim.turret.y;

      for (const piercedCount of [0, 1, 4, 5] as const) {
        for (const deg of [0, 15, 25, 45] as const) {
          const rad = (-90 + deg) * (Math.PI / 180);
          const dx = Math.cos(rad);
          const dy = Math.sin(rad);
          const ax = Math.cos(sim.turret.aimAngle);
          const ay = Math.sin(sim.turret.aimAngle);

          const measureAtFwd = (fwd: number) => {
            const p: Projectile = {
              id: 93000 + piercedCount * 10 + deg,
              x: tx + dx * fwd,
              y: ty + dy * fwd,
              prevX: tx + dx * (fwd - 12),
              prevY: ty + dy * (fwd - 12),
              vx: dx * 1150,
              vy: dy * 1150,
              radius: 5,
              damage: 90,
              baseDamage: 90,
              isCrit: true,
              inRedline: true,
              delivery: 'escalating_lance',
              weaponId: 'ashlance',
              pierceLeft: 1,
              piercedCount,
              bouncedCount: 0,
              bouncesLeft: 0,
              hitIds: [],
              traveledDist: fwd,
              maxRange: 980,
              lifeTicks: 30,
            };
            const snap = (
              scene as unknown as {
                fillDeliveryProjScratch: (
                  proj: Projectile,
                  px: number,
                  py: number,
                  isRedline: boolean,
                ) => DeliveryProjectileSnapshot;
              }
            ).fillDeliveryProjScratch(p, p.x, p.y, true);
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, snap, true, 1, 250);
            let minTurretFwd = Infinity;
            let maxRear = -Infinity;
            for (const t of spy.triangles) {
              for (const [vxPt, vyPt] of [
                [t.x0, t.y0],
                [t.x1, t.y1],
                [t.x2, t.y2],
              ] as const) {
                const tf = (vxPt - tx) * ax + (vyPt - ty) * ay;
                if (tf < minTurretFwd) minTurretFwd = tf;
                const rear = -((vxPt - snap.x) * dx + (vyPt - snap.y) * dy);
                if (rear > maxRear) maxRear = rear;
              }
            }
            return { minTurretFwd, maxRear };
          };

          // [Audit R56 #2 P1] Sweep full emergence window fwd=34..140 so angled chevron backing wings NEVER back-bite past 57.5px!
          for (const fwdProbe of [34, 55, 65, 75, 85, 100, 120, 140] as const) {
            const mProbe = measureAtFwd(fwdProbe);
            expect(
              mProbe.minTurretFwd,
              `R56-2 lance crit p=${piercedCount} deg=${deg} fwd=${fwdProbe} clears muzzle 57.5px (no chevron back-bite)`,
            ).toBeGreaterThanOrEqual(57.5 - 1e-3);
          }

          for (const [fA, fB] of [
            [125.49, 125.51],
            [133.49, 133.51],
          ] as const) {
            const mA = measureAtFwd(fA);
            const mB = measureAtFwd(fB);
            expect(
              mA.minTurretFwd,
              `R52-1 lance crit p=${piercedCount} deg=${deg} fwd=${fA} clears muzzle 57.5px`,
            ).toBeGreaterThanOrEqual(57.5 - 1e-3);
            expect(
              mB.minTurretFwd,
              `R52-1 lance crit p=${piercedCount} deg=${deg} fwd=${fB} clears muzzle 57.5px (no barrel back-bite)`,
            ).toBeGreaterThanOrEqual(57.5 - 1e-3);
            expect(
              Math.abs(mB.maxRear - mA.maxRear),
              `R52-1 lance crit p=${piercedCount} deg=${deg} fwd=${fA}->${fB} C0 continuous (|Δtail| <= 0.1px)`,
            ).toBeLessThanOrEqual(0.1);
          }
        }
      }

      // Coexisting crit + non-crit lances in one renderWorld(1) call: zero scratch.isCrit bleed!
      const mkLance = (id: number, x: number, isCrit: boolean): Projectile => ({
        id,
        x,
        y: 420,
        prevX: x,
        prevY: 440,
        vx: 0,
        vy: -1150,
        radius: 5,
        damage: 70,
        baseDamage: 70,
        isCrit,
        inRedline: false,
        delivery: 'escalating_lance',
        weaponId: 'ashlance',
        pierceLeft: 2,
        piercedCount: 0,
        bouncedCount: 0,
        bouncesLeft: 0,
        hitIds: [],
        traveledDist: 440,
        maxRange: 980,
        lifeTicks: 30,
      });
      sim.projectiles = [mkLance(93101, 220, true), mkLance(93102, 320, false)];
      scene.worldGfx = new StrictWebGLSpy();
      scene.fxGfx = new StrictWebGLSpy();
      scene.renderWorld(1);
      const critColor = lerpHex(LANCE_CYAN_STEADY_HEX, LANCE_GOLD_STEADY_HEX, 0.25);
      expect(
        scene.fxGfx.triangles.some((t) => t.color === critColor && Math.abs(t.x0 - 220) < 30),
        'coexisting crit lance at x=220 paints warm crit color',
      ).toBe(true);
      expect(
        scene.fxGfx.triangles.some((t) => t.color === LANCE_CYAN_STEADY_HEX && Math.abs(t.x0 - 320) < 30),
        'coexisting non-crit lance at x=320 stays pure unshifted cyan (0 scratch.isCrit bleed)',
      ).toBe(true);
    }
  });
});
