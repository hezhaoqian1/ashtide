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
import type { Asher, Projectile, SimState } from '../src/sim/types.ts';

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

function ringRadialSpan(tris: readonly RecordedTri[], cx: number, cy: number): { minR: number; maxR: number; width: number } {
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
  return { minR, maxR, width: maxR - minR };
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
const BLADE_OUTBOUND_STEADY_HEX = 0x82bedc;
const BLADE_OUTBOUND_FLASH_HEX = 0xbae6fd;
const BLADE_OUTBOUND_REDLINE_STEADY_HEX = 0x8fd0ee;
const BLADE_OUTBOUND_REDLINE_FLASH_HEX = 0xd0f0ff;
const BLADE_HOT_STEADY_HEX = 0xf5a646;
const BLADE_HOT_FLASH_HEX = 0xfef08a;
const BLADE_HOT_REDLINE_STEADY_HEX = 0xffca5a;
const BLADE_HOT_REDLINE_FLASH_HEX = 0xfff8b8;

// M5-32 expected peak cleave colors (tier 4, cleaveT = 1.0)
const BLADE_OUTBOUND_CLEAVE_STEADY_HEX = 0xb0eee8;
const BLADE_OUTBOUND_CLEAVE_FLASH_HEX = 0xd8f8fe;
const BLADE_OUTBOUND_REDLINE_CLEAVE_STEADY_HEX = 0xc2f0f6;
const BLADE_OUTBOUND_REDLINE_CLEAVE_FLASH_HEX = 0xe4faff;
const BLADE_HOT_CLEAVE_STEADY_HEX = 0xfecc72;
const BLADE_HOT_CLEAVE_FLASH_HEX = 0xfef8be;
const BLADE_HOT_REDLINE_CLEAVE_STEADY_HEX = 0xffe492;
const BLADE_HOT_REDLINE_CLEAVE_FLASH_HEX = 0xfffce4;
const BLADE_HUB_CLEAVE_WARM_HEX = 0xfee08c;

const CLIP_BOUNDS: TurretClipBounds = { minX: 50, maxX: 490, minY: 40, maxY: 906 };
const TIGHT_CLIP: TurretClipBounds = { minX: 254, maxX: 286, minY: 420, maxY: 472 };
const PX = 270;
const PY = 440;

function makeBlade(overrides: Partial<DeliveryProjectileSnapshot> = {}): DeliveryProjectileSnapshot {
  const phase = overrides.bladePhase ?? 'outbound';
  const defaultVy = phase === 'outbound' ? -880 : phase === 'hover' ? 0 : 880;
  return {
    x: PX,
    y: PY,
    vx: 0,
    vy: defaultVy,
    radius: 9,
    delivery: 'returning_blade',
    weaponId: 'tidereel',
    bladePhase: phase,
    inRedline: false,
    isCrit: false,
    ...overrides,
  };
}

/**
 * Slices a returning_blade foreground triangle stream (from passMode='foreground' or filtered != 0x0d1015)
 * into its exact structural components:
 * - wakeOuter (0 or 1), wakeCore (0 or 1)
 * - outerRing (32 tris, UNIT_CIRCLE_16)
 * - teeth (4 tris)
 * - hub (6 tris, UNIT_CIRCLE_8)
 * - darkGroove (16 tris, UNIT_CIRCLE_8)
 * - innerThermalRing (16 tris, UNIT_CIRCLE_8)
 * - arborCutout (6 tris, UNIT_CIRCLE_8)
 */
function dissectBladeForeground(fg: readonly RecordedTri[], hasWake: boolean) {
  const wakeCount = hasWake ? 2 : 0;
  expect(fg.length).toBe(wakeCount + 32 + 4 + 6 + 16 + 16 + 6);
  const wakeOuter = hasWake ? fg[0]! : undefined;
  const wakeCore = hasWake ? fg[1]! : undefined;
  const outerRing = fg.slice(wakeCount, wakeCount + 32);
  const teeth = fg.slice(wakeCount + 32, wakeCount + 36);
  const hub = fg.slice(wakeCount + 36, wakeCount + 42);
  const darkGroove = fg.slice(wakeCount + 42, wakeCount + 58);
  const innerThermalRing = fg.slice(wakeCount + 58, wakeCount + 74);
  const arborCutout = fg.slice(wakeCount + 74, wakeCount + 80);
  return { wakeOuter, wakeCore, outerRing, teeth, hub, darkGroove, innerThermalRing, arborCutout };
}

function expectedRimHex(isHot: boolean, isRedline: boolean, cleaveTier: number, flashOn: boolean): number {
  const cleaveT = cleaveTier * 0.25;
  const base = isHot
    ? isRedline
      ? flashOn
        ? BLADE_HOT_REDLINE_FLASH_HEX
        : BLADE_HOT_REDLINE_STEADY_HEX
      : flashOn
        ? BLADE_HOT_FLASH_HEX
        : BLADE_HOT_STEADY_HEX
    : isRedline
      ? flashOn
        ? BLADE_OUTBOUND_REDLINE_FLASH_HEX
        : BLADE_OUTBOUND_REDLINE_STEADY_HEX
      : flashOn
        ? BLADE_OUTBOUND_FLASH_HEX
        : BLADE_OUTBOUND_STEADY_HEX;
  if (cleaveT <= 0) return base;
  const peak = isHot
    ? isRedline
      ? flashOn
        ? BLADE_HOT_REDLINE_CLEAVE_FLASH_HEX
        : BLADE_HOT_REDLINE_CLEAVE_STEADY_HEX
      : flashOn
        ? BLADE_HOT_CLEAVE_FLASH_HEX
        : BLADE_HOT_CLEAVE_STEADY_HEX
    : isRedline
      ? flashOn
        ? BLADE_OUTBOUND_REDLINE_CLEAVE_FLASH_HEX
        : BLADE_OUTBOUND_REDLINE_CLEAVE_STEADY_HEX
      : flashOn
        ? BLADE_OUTBOUND_CLEAVE_FLASH_HEX
        : BLADE_OUTBOUND_CLEAVE_STEADY_HEX;
  return lerpHex(base, peak, cleaveT);
}

function expectedHubHex(isHot: boolean, isRedline: boolean, isCrit: boolean, cleaveTier: number): number {
  const cleaveT = cleaveTier * 0.25;
  const baseHub = isHot
    ? lerpHex(
        CHASSIS_STEEL_HEX,
        isRedline ? BLADE_HOT_REDLINE_STEADY_HEX : BLADE_HOT_STEADY_HEX,
        isRedline ? 0.58 : 0.45,
      )
    : isRedline
      ? lerpHex(CHASSIS_STEEL_HEX, THERMAL_REDLINE_STEADY_HEX, 0.3)
      : CHASSIS_STEEL_HEX;
  const critHub = isCrit
    ? lerpHex(baseHub, BLADE_HOT_REDLINE_STEADY_HEX, isHot ? 0.42 : 0.35)
    : baseHub;
  return cleaveT > 0 ? lerpHex(critHub, BLADE_HUB_CLEAVE_WARM_HEX, 0.16 + cleaveT * 0.32) : critHub;
}

describe('[M5-32] tidereel (returning_blade) Live Multi-Cleave Thermal Escalation Visual Readability', () => {
  it('1. guarantees 100% bit-exact backward compatibility & fail-closed guards across all blade phases/regimes/passes and leaves the other 5 deliveries 100% untouched', () => {
    const failClosedValues: ReadonlyArray<unknown> = [
      undefined,
      0,
      -1,
      -100,
      0.5,
      0.99,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '3',
      true,
      {},
    ];

    for (const phase of ['outbound', 'hover', 'return'] as const) {
      for (const inRedline of [false, true] as const) {
        for (const isCrit of [false, true] as const) {
          for (const [fLabel, fv, fi] of [
            ['Flash-OFF', false, 0],
            ['Flash-ON', true, 1],
          ] as const) {
            for (const passMode of ['backing', 'foreground', 'both'] as const) {
              const baseProj = makeBlade({ bladePhase: phase, inRedline, isCrit, piercedCount: 0 });
              const baseSpy = new StrictWebGLSpy();
              drawDeliveryProjectile(baseSpy, baseProj, fv, fi, 250, undefined, undefined, false, passMode);
              expect(baseSpy.triangles.length, `${phase} ${passMode} emits tris`).toBeGreaterThan(0);
              expect(baseSpy.forbiddenCalls).toEqual([]);

              for (const rawPierce of failClosedValues) {
                const proj: DeliveryProjectileSnapshot =
                  rawPierce === undefined
                    ? (() => {
                        const copy = { ...baseProj };
                        delete (copy as { piercedCount?: number }).piercedCount;
                        return copy;
                      })()
                    : { ...baseProj, piercedCount: rawPierce as number };
                const spy = new StrictWebGLSpy();
                drawDeliveryProjectile(spy, proj, fv, fi, 250, undefined, undefined, false, passMode);
                expect(
                  spy.triangles,
                  `${phase} red=${inRedline} crit=${isCrit} ${fLabel} ${passMode} pierced=${String(rawPierce)} bit-identical to 0`,
                ).toEqual(baseSpy.triangles);
                expect(spy.fillStyles).toEqual(baseSpy.fillStyles);
              }
            }
          }
        }
      }
    }

    // All other 5 deliveries remain 100% untouched (rapid_stream, breach_scatter, delayed_mortar stay invariant to piercedCount;
    // pierce_slug & escalating_lance keep their exact pre-existing pierce semantics)
    const nonPierceDeliveries: ReadonlyArray<DeliveryProjectileSnapshot> = [
      { x: PX, y: PY, vx: 0, vy: -1050, radius: 4.5, delivery: 'rapid_stream', weaponId: 'ashrain', inRedline: true, isCrit: false },
      { x: PX, y: PY, vx: 0, vy: -980, radius: 5.5, delivery: 'breach_scatter', weaponId: 'mawbore', inRedline: true, isCrit: false },
      {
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
        inRedline: true,
        isCrit: false,
      },
    ];
    for (const sample of nonPierceDeliveries) {
      const s0 = new StrictWebGLSpy();
      const s4 = new StrictWebGLSpy();
      drawDeliveryProjectile(s0, { ...sample, piercedCount: 0 }, true, 1, 250);
      drawDeliveryProjectile(s4, { ...sample, piercedCount: 4 }, true, 1, 250);
      expect(s4.triangles, `${sample.delivery} unaffected by piercedCount=4`).toEqual(s0.triangles);
    }

    // pierce_slug keeps exact M5-23 tier-0 Flash-OFF 0xf5a646 & 14 tris, escalating_lance keeps exact 5-tier cyan->gold ramp
    const slugSpy = new StrictWebGLSpy();
    drawDeliveryProjectile(
      slugSpy,
      { x: PX, y: PY, vx: 0, vy: -1350, radius: 6, delivery: 'pierce_slug', piercedCount: 0 },
      false,
      0,
      250,
    );
    expect(slugSpy.triangles.length).toBe(14);
    expect(slugSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!.color).toBe(0xf5a646);

    const lanceSpy0 = new StrictWebGLSpy();
    const lanceSpy5 = new StrictWebGLSpy();
    drawDeliveryProjectile(
      lanceSpy0,
      { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', piercedCount: 0 },
      false,
      0,
      250,
    );
    drawDeliveryProjectile(
      lanceSpy5,
      { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', piercedCount: 5 },
      false,
      0,
      250,
    );
    expect(lanceSpy0.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!.color).toBe(0x62c2f0);
    expect(lanceSpy5.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!.color).toBe(0xf2a63d);
  });

  it('2. escalates monotonically across cleaveTier 0..4 (fractional trunc, saturation plateau 4===5===12===999, outbound & hot rim/groove/hub/return-wake, additive crit stacking, 0 extra tris/trig/fillStyle/GC)', () => {
    // 2A. Fractional truncation (1.9 -> 1, 3.7 -> 3) & saturation plateau (4 === 5 === 12 === 999)
    for (const phase of ['outbound', 'hover', 'return'] as const) {
      const g1 = new StrictWebGLSpy();
      const g19 = new StrictWebGLSpy();
      const g3 = new StrictWebGLSpy();
      const g37 = new StrictWebGLSpy();
      const g4 = new StrictWebGLSpy();
      drawDeliveryProjectile(g1, makeBlade({ bladePhase: phase, piercedCount: 1 }), true, 1, 250);
      drawDeliveryProjectile(g19, makeBlade({ bladePhase: phase, piercedCount: 1.9 }), true, 1, 250);
      drawDeliveryProjectile(g3, makeBlade({ bladePhase: phase, piercedCount: 3 }), true, 1, 250);
      drawDeliveryProjectile(g37, makeBlade({ bladePhase: phase, piercedCount: 3.7 }), true, 1, 250);
      drawDeliveryProjectile(g4, makeBlade({ bladePhase: phase, piercedCount: 4 }), true, 1, 250);

      expect(g19.triangles, `${phase} 1.9 truncates to 1`).toEqual(g1.triangles);
      expect(g37.triangles, `${phase} 3.7 truncates to 3`).toEqual(g3.triangles);

      for (const sat of [5, 12, 999] as const) {
        const gSat = new StrictWebGLSpy();
        drawDeliveryProjectile(gSat, makeBlade({ bladePhase: phase, piercedCount: sat }), true, 1, 250);
        expect(gSat.triangles, `${phase} plateau ${sat} === 4`).toEqual(g4.triangles);
      }
    }

    // 2B. Monotonic thermal escalation across all phases x inRedline x isCrit x Flash
    for (const phase of ['outbound', 'hover', 'return'] as const) {
      const isHotPhase = phase === 'hover' || phase === 'return';
      const hasWake = phase === 'return';
      const expectedGrooveW = isHotPhase ? 3.8 : 3.0;
      const expectedBaseInnerW = isHotPhase ? 2.2 : 1.5;
      const expectedInnerDelta = isHotPhase ? 0.7 : 0.6;

      for (const inRedline of [false, true] as const) {
        for (const isCrit of [false, true] as const) {
          for (const [fLabel, fv, fi] of [
            ['Flash-OFF', false, 0],
            ['Flash-ON', true, 1],
          ] as const) {
            let prevRimLum = -1;
            let prevHubLum = -1;
            let prevInnerW = -1;
            let prevWakeOuterTipY = Infinity;
            let prevWakeCoreTipY = Infinity;
            let baseTriCount = -1;
            let baseStyleCount = -1;
            let baseOuterRingW = -1;
            let baseOuterRingMaxR = -1;
            let baseToothMaxR = -1;

            for (let tier = 0; tier <= 4; tier += 1) {
              const proj = makeBlade({ bladePhase: phase, inRedline, isCrit, piercedCount: tier });
              const spy = new StrictWebGLSpy();
              drawDeliveryProjectile(spy, proj, fv, fi, 250);
              expect(spy.forbiddenCalls).toEqual([]);
              expect(spy.strokePathCalls).toBe(0);

              if (tier === 0) {
                baseTriCount = spy.triangles.length;
                baseStyleCount = spy.fillStyles.length;
              } else {
                expect(spy.triangles.length, `${phase} red=${inRedline} crit=${isCrit} ${fLabel} t=${tier} 0 extra tris`).toBe(
                  baseTriCount,
                );
                expect(spy.fillStyles.length, `${phase} red=${inRedline} crit=${isCrit} ${fLabel} t=${tier} 0 extra fillStyles`).toBe(
                  baseStyleCount,
                );
              }

              const bk = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
              const fg = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
              const parts = dissectBladeForeground(fg, hasWake);

              // Orthogonal outerRingR, outerRingW, bladeR, toothOuterR remain 100% UNCHANGED across tiers 0..4
              const outerSpan = ringRadialSpan(parts.outerRing, PX, PY);
              const toothMaxR = Math.max(
                ...parts.teeth.flatMap((t) => [
                  Math.hypot(t.x0 - PX, t.y0 - PY),
                  Math.hypot(t.x1 - PX, t.y1 - PY),
                  Math.hypot(t.x2 - PX, t.y2 - PY),
                ]),
              );
              if (tier === 0) {
                baseOuterRingW = outerSpan.width;
                baseOuterRingMaxR = outerSpan.maxR;
                baseToothMaxR = toothMaxR;
              } else {
                expect(outerSpan.width, `${phase} t=${tier} outerRingW unchanged`).toBeCloseTo(baseOuterRingW, 5);
                expect(outerSpan.maxR, `${phase} t=${tier} outerRingMaxR unchanged`).toBeCloseTo(baseOuterRingMaxR, 5);
                expect(toothMaxR, `${phase} t=${tier} toothOuterR unchanged`).toBeCloseTo(baseToothMaxR, 5);
              }

              // Rim color exact progression, alpha <= 0.98, no pure 0xffffff blowout
              const rimTri = parts.outerRing[0]!;
              const expRim = expectedRimHex(isHotPhase, inRedline, tier, fv);
              expect(rimTri.color, `${phase} red=${inRedline} crit=${isCrit} ${fLabel} t=${tier} rim hex`).toBe(expRim);
              expect(rimTri.color, `${phase} t=${tier} no pure white blowout`).not.toBe(0xffffff);
              expect(rimTri.alpha, `${phase} t=${tier} rimAlpha <= 0.98`).toBeLessThanOrEqual(0.98);
              const rimLum = compositeMetrics(rimTri.color, rimTri.alpha, 0x25282f).lumFloat;
              if (tier > 0) {
                expect(rimLum, `${phase} red=${inRedline} crit=${isCrit} ${fLabel} t=${tier} rim lum > prev`).toBeGreaterThan(
                  prevRimLum + 0.004,
                );
              }
              prevRimLum = rimLum;

              // Outbound stays unmistakably distinct from hot-phase baseline (cool R < B vs hot amber R > B, dRGB >= 70)
              if (!isHotPhase) {
                const [rr, , rb] = unpackRgb(rimTri.color);
                expect(rb, `outbound red=${inRedline} ${fLabel} t=${tier} stays cool-toned B > R`).toBeGreaterThan(rr);
                const hotBaselineRim = expectedRimHex(true, inRedline, 0, fv);
                expect(
                  dRGB(rimTri.color, hotBaselineRim),
                  `outbound red=${inRedline} ${fLabel} t=${tier} dRGB >= 70 vs hot baseline`,
                ).toBeGreaterThanOrEqual(70);
              }

              // Dark recessed groove unchanged & inner thermal ring strictly inside groove
              const grooveSpan = ringRadialSpan(parts.darkGroove, PX, PY);
              const innerSpan = ringRadialSpan(parts.innerThermalRing, PX, PY);
              expect(parts.darkGroove[0]!.color).toBe(CHASSIS_DARK_HEX);
              expect(grooveSpan.width, `${phase} darkGrooveW unchanged`).toBeCloseTo(expectedGrooveW, 4);
              const expectedInnerW = expectedBaseInnerW + tier * 0.25 * expectedInnerDelta;
              expect(innerSpan.width, `${phase} t=${tier} innerThermalRingW`).toBeCloseTo(expectedInnerW, 4);
              expect(innerSpan.minR, `${phase} t=${tier} inner thermal ring inset >= 0.4px inside dark groove inner edge`).toBeGreaterThan(
                grooveSpan.minR + 0.4,
              );
              expect(innerSpan.maxR, `${phase} t=${tier} inner thermal ring inset >= 0.4px inside dark groove outer edge`).toBeLessThan(
                grooveSpan.maxR - 0.4,
              );
              expect(parts.innerThermalRing[0]!.color).toBe(rimTri.color);
              if (tier > 0) {
                expect(innerSpan.width).toBeGreaterThan(prevInnerW + 0.14);
              }
              prevInnerW = innerSpan.width;

              // Hub warmth lift, monotonic across tiers 0..4, maxCh <= 0xfe
              const hubTri = parts.hub[0]!;
              const expHub = expectedHubHex(isHotPhase, inRedline, isCrit, tier);
              expect(hubTri.color, `${phase} red=${inRedline} crit=${isCrit} t=${tier} hub hex`).toBe(expHub);
              const [hr, hg, hb] = unpackRgb(hubTri.color);
              expect(Math.max(hr, hg, hb), `${phase} t=${tier} hub maxCh <= 0xfe`).toBeLessThanOrEqual(0xfe);
              const hubLum = compositeMetrics(hubTri.color, hubTri.alpha, 0x25282f).lumFloat;
              if (tier > 0) {
                expect(hubLum, `${phase} red=${inRedline} crit=${isCrit} t=${tier} hub lum > prev`).toBeGreaterThan(
                  prevHubLum + 0.008,
                );
              }
              prevHubLum = hubLum;

              // Moving return wake lengthening (+2.5px outer, +1.75px core per tier) + Pass-1 backing coverage
              if (hasWake) {
                const outerTipY = Math.min(parts.wakeOuter!.y0, parts.wakeOuter!.y1, parts.wakeOuter!.y2);
                const coreTipY = Math.min(parts.wakeCore!.y0, parts.wakeCore!.y1, parts.wakeCore!.y2);
                const bkWakeTipY = Math.min(bk[0]!.y0, bk[0]!.y1, bk[0]!.y2);
                expect(coreTipY, `return t=${tier} core wake strictly shorter than outer wake`).toBeGreaterThan(outerTipY + 4);
                expect(bkWakeTipY, `return t=${tier} Pass-1 wake backing covers lengthened outer wake`).toBeLessThan(
                  outerTipY - 1.0,
                );
                if (tier > 0) {
                  expect(prevWakeOuterTipY - outerTipY, `return red=${inRedline} crit=${isCrit} t=${tier} +2.5px outer wake`).toBeCloseTo(
                    2.5,
                    5,
                  );
                  expect(prevWakeCoreTipY - coreTipY, `return red=${inRedline} crit=${isCrit} t=${tier} +1.75px core wake`).toBeCloseTo(
                    1.75,
                    5,
                  );
                }
                prevWakeOuterTipY = outerTipY;
                prevWakeCoreTipY = coreTipY;
              }
            }
          }
        }
      }
    }

    // 2C. Clean additive stacking of isCrit === true on top of cleaveTier 1..4 (return wake +6/+4px, outerRingW +0.6px, hub warmer)
    for (const tier of [1, 2, 3, 4] as const) {
      const normRet = new StrictWebGLSpy();
      const critRet = new StrictWebGLSpy();
      drawDeliveryProjectile(normRet, makeBlade({ bladePhase: 'return', piercedCount: tier, isCrit: false }), true, 1, 250);
      drawDeliveryProjectile(critRet, makeBlade({ bladePhase: 'return', piercedCount: tier, isCrit: true }), true, 1, 250);

      const normParts = dissectBladeForeground(normRet.triangles.filter((t) => t.color !== DARK_BACKING_HEX), true);
      const critParts = dissectBladeForeground(critRet.triangles.filter((t) => t.color !== DARK_BACKING_HEX), true);

      const normOuterTip = Math.min(normParts.wakeOuter!.y0, normParts.wakeOuter!.y1, normParts.wakeOuter!.y2);
      const critOuterTip = Math.min(critParts.wakeOuter!.y0, critParts.wakeOuter!.y1, critParts.wakeOuter!.y2);
      const normCoreTip = Math.min(normParts.wakeCore!.y0, normParts.wakeCore!.y1, normParts.wakeCore!.y2);
      const critCoreTip = Math.min(critParts.wakeCore!.y0, critParts.wakeCore!.y1, critParts.wakeCore!.y2);

      expect(normOuterTip - critOuterTip, `return tier=${tier} crit adds +6px outer wake`).toBeCloseTo(6, 5);
      expect(normCoreTip - critCoreTip, `return tier=${tier} crit adds +4px core wake`).toBeCloseTo(4, 5);
      expect(
        ringRadialSpan(critParts.outerRing, PX, PY).width - ringRadialSpan(normParts.outerRing, PX, PY).width,
        `return tier=${tier} crit adds +0.6px outerRingW`,
      ).toBeCloseTo(0.6, 4);
      expect(
        compositeMetrics(critParts.hub[0]!.color, 1, 0x25282f).lumFloat,
        `return tier=${tier} crit hub brighter than non-crit`,
      ).toBeGreaterThan(compositeMetrics(normParts.hub[0]!.color, 1, 0x25282f).lumFloat + 0.01);
    }

    // 2D. Stationary return (vx=0, vy=0) emits 0 spurious wake even at piercedCount=4, and weaponId-only matches delivery
    const statRet = new StrictWebGLSpy();
    const hovRef = new StrictWebGLSpy();
    drawDeliveryProjectile(statRet, makeBlade({ bladePhase: 'return', vx: 0, vy: 0, piercedCount: 4 }), true, 1, 250);
    drawDeliveryProjectile(hovRef, makeBlade({ bladePhase: 'hover', vx: 0, vy: 0, piercedCount: 4 }), true, 1, 250);
    expect(statRet.triangles).toEqual(hovRef.triangles);

    const byDelivery = new StrictWebGLSpy();
    const byWeapon = new StrictWebGLSpy();
    drawDeliveryProjectile(byDelivery, makeBlade({ bladePhase: 'return', piercedCount: 3, inRedline: true }), true, 1, 250);
    const weaponOnly = makeBlade({ bladePhase: 'return', piercedCount: 3, inRedline: true });
    delete (weaponOnly as { delivery?: string }).delivery;
    drawDeliveryProjectile(byWeapon, weaponOnly, true, 1, 250);
    expect(byWeapon.triangles).toEqual(byDelivery.triangles);
  });

  it('3. enforces WCAG 1.4.11 >= 3.05:1 (float & 8-bit), 101-step Flash monotonicity (0 float & 0 8-bit inversions, smooth 0%->1% dL < 0.02) over all 5 bare asphalt tones & 1x/2x Bulwark aura (peak/trough), and audit-r22 underlay CR >= 3.0', () => {
    const surfaces = [0x181c23, 0x1e2027, 0x25282f, 0x333845, 0x464b56] as const;
    const auraScratch = createBulwarkAuraToneScratch();

    // 3A + 3B. Exhaustive matrix: outbound/hover/return x inRedline x isCrit x piercedCount (1, 2, 4)
    for (const phase of ['outbound', 'hover', 'return'] as const) {
      const hasWake = phase === 'return';
      for (const inRedline of [false, true] as const) {
        for (const isCrit of [false, true] as const) {
          for (const piercedCount of [1, 2, 4] as const) {
            const proj = makeBlade({ bladePhase: phase, inRedline, isCrit, piercedCount });
            const label = `blade:${phase}:red=${inRedline}:crit=${isCrit}:p=${piercedCount}`;

            // Collect all 101 Flash steps once for this projectile configuration
            const stepRims: RecordedTri[] = [];
            const stepHubs: RecordedTri[] = [];
            const stepWakeCores: RecordedTri[] = [];
            for (let step = 0; step <= 100; step += 1) {
              const spy = new StrictWebGLSpy();
              drawDeliveryProjectile(spy, proj, step > 0, step / 100, 125, undefined, undefined, true, 'foreground');
              const parts = dissectBladeForeground(spy.triangles, hasWake);
              stepRims.push(parts.outerRing[0]!);
              stepHubs.push(parts.hub[0]!);
              if (hasWake) {
                stepWakeCores.push(parts.wakeCore!);
              }
            }

            // 5 bare asphalt tones: CR >= 3.05 (float & 8-bit), 0 float & 0 8-bit inversions, 0%->1% dL < 0.02
            for (const bg of surfaces) {
              let prevRimF = -1;
              let prevRim8 = -1;
              let prevHubF = -1;
              let prevHub8 = -1;
              let prevCoreF = -1;
              let prevCore8 = -1;
              for (let step = 0; step <= 100; step += 1) {
                const rm = compositeMetrics(stepRims[step]!.color, stepRims[step]!.alpha, bg);
                const hm = compositeMetrics(stepHubs[step]!.color, stepHubs[step]!.alpha, bg);

                expect(rm.crFloat, `${label} rim @${step}% over 0x${bg.toString(16)} float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
                expect(rm.cr8, `${label} rim @${step}% over 0x${bg.toString(16)} 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
                expect(hm.crFloat, `${label} hub @${step}% over 0x${bg.toString(16)} float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
                expect(hm.cr8, `${label} hub @${step}% over 0x${bg.toString(16)} 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);

                if (step === 1) {
                  expect(Math.abs(rm.lumFloat - prevRimF), `${label} rim 0%->1% dL < 0.02`).toBeLessThan(0.02);
                  expect(Math.abs(hm.lumFloat - prevHubF), `${label} hub 0%->1% dL < 0.02`).toBeLessThan(0.02);
                }
                if (prevRimF >= 0) {
                  expect(rm.lumFloat, `${label} rim @${step}% float mono`).toBeGreaterThanOrEqual(prevRimF - 1e-12);
                  expect(rm.lum8, `${label} rim @${step}% 8-bit mono`).toBeGreaterThanOrEqual(prevRim8 - 1e-12);
                  expect(hm.lumFloat, `${label} hub @${step}% float mono`).toBeGreaterThanOrEqual(prevHubF - 1e-12);
                  expect(hm.lum8, `${label} hub @${step}% 8-bit mono`).toBeGreaterThanOrEqual(prevHub8 - 1e-12);
                }
                prevRimF = rm.lumFloat;
                prevRim8 = rm.lum8;
                prevHubF = hm.lumFloat;
                prevHub8 = hm.lum8;

                if (hasWake) {
                  const cm = compositeMetrics(stepWakeCores[step]!.color, stepWakeCores[step]!.alpha, bg);
                  expect(cm.crFloat, `${label} wakeCore @${step}% over 0x${bg.toString(16)} float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
                  expect(cm.cr8, `${label} wakeCore @${step}% over 0x${bg.toString(16)} 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
                  if (step === 1) {
                    expect(Math.abs(cm.lumFloat - prevCoreF), `${label} wakeCore 0%->1% dL < 0.02`).toBeLessThan(0.02);
                  }
                  if (prevCoreF >= 0) {
                    expect(cm.lumFloat, `${label} wakeCore @${step}% float mono`).toBeGreaterThanOrEqual(prevCoreF - 1e-12);
                    expect(cm.lum8, `${label} wakeCore @${step}% 8-bit mono`).toBeGreaterThanOrEqual(prevCore8 - 1e-12);
                  }
                  prevCoreF = cm.lumFloat;
                  prevCore8 = cm.lum8;
                }
              }
            }

            // 1x & 2x Bulwark aura (peak 185.19ms & trough 555.56ms) over all 5 asphalt tones
            for (const baseSurf of surfaces) {
              for (const timeMs of [185.19, 555.56] as const) {
                let prevRim1BkF = -1;
                let prevRim1Bk8 = -1;
                let prevRim2BkF = -1;
                let prevRim2Bk8 = -1;
                for (let step = 0; step <= 100; step += 1) {
                  fillBulwarkAuraVisualTone(auraScratch, step > 0, step / 100, timeMs);
                  const over1x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, baseSurf);
                  const over2x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, over1x);
                  const rimBk1x = compositeHexOver(DARK_BACKING_HEX, 0.85, over1x);
                  const rimBk2x = compositeHexOver(DARK_BACKING_HEX, 0.85, over2x);
                  const hubBk2x = compositeHexOver(DARK_BACKING_HEX, 1.0, over2x);

                  const rimTri = stepRims[step]!;
                  const hubTri = stepHubs[step]!;

                  // Bare 1x/2x Bulwark CR >= 3.05 on rim
                  const rBare1 = compositeMetrics(rimTri.color, rimTri.alpha, over1x);
                  const rBare2 = compositeMetrics(rimTri.color, rimTri.alpha, over2x);
                  expect(rBare1.crFloat, `${label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+1x bare float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
                  expect(rBare1.cr8, `${label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+1x bare 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
                  expect(rBare2.crFloat, `${label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+2x bare float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
                  expect(rBare2.cr8, `${label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+2x bare 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);

                  // Pass-1 backed 1x/2x Bulwark CR >= 3.05 & 101-step monotonicity on rim & hub
                  const rBk1 = compositeMetrics(rimTri.color, rimTri.alpha, rimBk1x);
                  const rBk2 = compositeMetrics(rimTri.color, rimTri.alpha, rimBk2x);
                  const hBk2 = compositeMetrics(hubTri.color, hubTri.alpha, hubBk2x);
                  expect(rBk1.crFloat).toBeGreaterThanOrEqual(3.05);
                  expect(rBk1.cr8).toBeGreaterThanOrEqual(3.05);
                  expect(rBk2.crFloat).toBeGreaterThanOrEqual(3.05);
                  expect(rBk2.cr8).toBeGreaterThanOrEqual(3.05);
                  expect(hBk2.crFloat).toBeGreaterThanOrEqual(3.05);
                  expect(hBk2.cr8).toBeGreaterThanOrEqual(3.05);

                  if (prevRim1BkF >= 0) {
                    expect(rBk1.lumFloat).toBeGreaterThanOrEqual(prevRim1BkF - 1e-12);
                    expect(rBk1.lum8).toBeGreaterThanOrEqual(prevRim1Bk8 - 1e-12);
                    expect(rBk2.lumFloat).toBeGreaterThanOrEqual(prevRim2BkF - 1e-12);
                    expect(rBk2.lum8).toBeGreaterThanOrEqual(prevRim2Bk8 - 1e-12);
                  }
                  prevRim1BkF = rBk1.lumFloat;
                  prevRim1Bk8 = rBk1.lum8;
                  prevRim2BkF = rBk2.lumFloat;
                  prevRim2Bk8 = rBk2.lum8;
                }
              }
            }
          }
        }
      }
    }

    // 3C. audit-r22 stack underlay CR >= 3.0 across outbound/hover/return x piercedCount (1, 2, 4) x redline x crit x 0%/50%/100% Flash
    const structuralSkip = new Set([0x11151d, 0x181c24, 0x5d6775, 0x687382, 0x7e8896, 0x9aa4b2, 0xd9cbb5]);
    for (const phase of ['outbound', 'hover', 'return'] as const) {
      for (const piercedCount of [1, 2, 4] as const) {
        for (const inRedline of [false, true] as const) {
          for (const isCrit of [false, true] as const) {
            for (const [fv, fi] of [
              [false, 0],
              [true, 0.5],
              [true, 1.0],
            ] as const) {
              const g = new StrictWebGLSpy();
              drawDeliveryProjectile(g, makeBlade({ bladePhase: phase, piercedCount, inRedline, isCrit }), fv, fi, 250);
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
                    `r22 ${phase} p=${piercedCount} red=${inRedline} crit=${isCrit} tri#${i} (0x${tri.color.toString(16)}@${tri.alpha.toFixed(2)}) over 0x${underlyingBg.toString(16)} CR >= 3.0`,
                  ).toBeGreaterThanOrEqual(3.0);
                }
              }
              expect(checked, `r22 ${phase} p=${piercedCount} inspected opaque-backed hub & recessed thermal ring`).toBeGreaterThan(0);
            }
          }
        }
      }
    }
  });

  it('4. enforces strict 2-Pass ordering, WebGL fast-batch & Canvas2D parity, tight clipBounds safety, <= 24 trig calls, Flash fail-closed, reducedMotion invariance, and 2,000-draw zero-GC stress', () => {
    const samples: ReadonlyArray<DeliveryProjectileSnapshot> = [
      makeBlade({ bladePhase: 'outbound', vx: -220, vy: -760, piercedCount: 2, inRedline: false, isCrit: false }),
      makeBlade({ bladePhase: 'outbound', vx: 180, vy: -820, piercedCount: 4, inRedline: true, isCrit: true }),
      makeBlade({ bladePhase: 'hover', vx: 0, vy: 0, piercedCount: 3, inRedline: false, isCrit: true }),
      makeBlade({ bladePhase: 'return', vx: 210, vy: 780, piercedCount: 4, inRedline: true, isCrit: true }),
    ];

    for (const proj of samples) {
      const label = `${proj.bladePhase}:p=${proj.piercedCount}:red=${proj.inRedline}:crit=${proj.isCrit}`;

      // 4A. Strict 2-Pass backing + foreground === both
      for (const [fv, fi] of [
        [false, 0],
        [true, 1],
      ] as const) {
        const gBoth = new StrictWebGLSpy();
        const gBack = new StrictWebGLSpy();
        const gFg = new StrictWebGLSpy();
        drawDeliveryProjectile(gBoth, proj, fv, fi, 320, CLIP_BOUNDS, undefined, false, 'both');
        drawDeliveryProjectile(gBack, proj, fv, fi, 320, CLIP_BOUNDS, undefined, false, 'backing');
        drawDeliveryProjectile(gFg, proj, fv, fi, 320, CLIP_BOUNDS, undefined, false, 'foreground');

        expect(gBoth.strokePathCalls + gBack.strokePathCalls + gFg.strokePathCalls).toBe(0);
        expect(gBack.triangles.every((t) => t.color === DARK_BACKING_HEX)).toBe(true);
        expect(gFg.triangles.some((t) => t.color === DARK_BACKING_HEX)).toBe(false);
        expect([...gBack.triangles, ...gFg.triangles].map(triSig)).toEqual(gBoth.triangles.map(triSig));

        const maxBkOrder = Math.max(...gBoth.triangles.filter((t) => t.color === DARK_BACKING_HEX).map((t) => t.order));
        const minFgOrder = Math.min(...gBoth.triangles.filter((t) => t.color !== DARK_BACKING_HEX).map((t) => t.order));
        expect(maxBkOrder, `${label} Pass-1 strictly before Pass-2`).toBeLessThan(minFgOrder);
      }

      // 4B. WebGL fast-batch exact vertex-buffer parity
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);
      drawDeliveryProjectile(fast.gfx, proj, true, 0.75, 320, CLIP_BOUNDS);
      drawDeliveryProjectile(ref.gfx, proj, true, 0.75, 320, CLIP_BOUNDS);
      const stats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
      const fastOut = fast.render();
      const refOut = ref.render();
      expect(stats.legacyCmdCount, `${label} fast-batch 0 legacy cmds`).toBe(0);
      expect(fast.counters.fallbackFillTriangle, `${label} fast-batch 0 fallback fillTriangle`).toBe(0);
      expect(ref.counters.fallbackFillTriangle).toBe(stats.triCount);
      expect(fastOut.vertexCount).toBe(refOut.vertexCount);
      expect(Array.from(fastOut.f32)).toEqual(Array.from(refOut.f32));
      expect(Array.from(fastOut.u32)).toEqual(Array.from(refOut.u32));

      // 4C. Canvas2D parity (0 strokePath, exact same fg palette)
      const glRef = new StrictWebGLSpy();
      const c2d = new StrictCanvas2DSpy();
      drawDeliveryProjectile(glRef, proj, true, 0.75, 320);
      drawDeliveryProjectile(c2d as unknown as GraphicsLike, proj, true, 0.75, 320);
      expect(c2d.strokePathCalls).toBe(0);
      const glFgColors = new Set(glRef.triangles.filter((t) => t.color !== DARK_BACKING_HEX).map((t) => t.color));
      const c2dFgColors = new Set(c2d.polys.filter((p) => p.color !== DARK_BACKING_HEX).map((p) => p.color));
      expect(c2dFgColors, `${label} Canvas2D fg palette === WebGL`).toEqual(glFgColors);

      // 4D. Tight clipBounds safety on WebGL & Canvas2D (no NaN, no OOB) + invalid clipBounds fail-closed
      const glClip = new StrictWebGLSpy();
      const c2dClip = new StrictCanvas2DSpy();
      drawDeliveryProjectile(glClip, proj, true, 1, 320, TIGHT_CLIP);
      drawDeliveryProjectile(c2dClip as unknown as GraphicsLike, proj, true, 1, 320, TIGHT_CLIP);
      expect(glClip.triangles.length).toBeGreaterThan(0);
      expect(c2dClip.polys.length).toBeGreaterThan(0);
      for (const t of glClip.triangles) {
        for (const x of [t.x0, t.x1, t.x2]) {
          expect(Number.isFinite(x)).toBe(true);
          expect(x).toBeGreaterThanOrEqual(TIGHT_CLIP.minX - 1e-4);
          expect(x).toBeLessThanOrEqual(TIGHT_CLIP.maxX + 1e-4);
        }
        for (const y of [t.y0, t.y1, t.y2]) {
          expect(Number.isFinite(y)).toBe(true);
          expect(y).toBeGreaterThanOrEqual(TIGHT_CLIP.minY - 1e-4);
          expect(y).toBeLessThanOrEqual(TIGHT_CLIP.maxY + 1e-4);
        }
      }
      for (const poly of c2dClip.polys) {
        for (const [vx, vy] of poly.points) {
          expect(Number.isFinite(vx) && Number.isFinite(vy)).toBe(true);
          expect(vx).toBeGreaterThanOrEqual(TIGHT_CLIP.minX - 1e-4);
          expect(vx).toBeLessThanOrEqual(TIGHT_CLIP.maxX + 1e-4);
          expect(vy).toBeGreaterThanOrEqual(TIGHT_CLIP.minY - 1e-4);
          expect(vy).toBeLessThanOrEqual(TIGHT_CLIP.maxY + 1e-4);
        }
      }
      const badClipSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(badClipSpy, proj, true, 1, 320, { minX: 400, maxX: 100, minY: 40, maxY: 900 });
      expect(badClipSpy.triangles.length).toBe(0);

      // 4E. Trig count unchanged (<= 24 Math.cos + Math.sin), reducedMotion timestamp-invariant, Flash fail-closed
      const cosSpy = vi.spyOn(Math, 'cos');
      const sinSpy = vi.spyOn(Math, 'sin');
      drawDeliveryProjectile(new StrictWebGLSpy(), proj, true, 1, 320);
      expect(cosSpy.mock.calls.length + sinSpy.mock.calls.length, `${label} trig <= 24`).toBeLessThanOrEqual(24);
      cosSpy.mockRestore();
      sinSpy.mockRestore();

      const rmA = new StrictWebGLSpy();
      const rmB = new StrictWebGLSpy();
      drawDeliveryProjectile(rmA, proj, true, 1, 0, CLIP_BOUNDS, undefined, true);
      drawDeliveryProjectile(rmB, proj, true, 1, 87654, CLIP_BOUNDS, undefined, true);
      expect(rmB.triangles, `${label} reducedMotion invariant`).toEqual(rmA.triangles);

      const offSpy = new StrictWebGLSpy();
      const onSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(offSpy, proj, false, 0, 250);
      drawDeliveryProjectile(onSpy, proj, true, 1, 250);
      for (const [fv, fi] of [
        [false, 1.0],
        [true, 0],
        [true, -0.5],
        [true, Number.NaN],
        [true, Number.POSITIVE_INFINITY],
        [true, Number.NEGATIVE_INFINITY],
        [true, 1e7],
      ] as const) {
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, proj, fv, fi, 250);
        expect(spy.triangles, `${label} fail-closed (${fv}, ${fi})`).toEqual(offSpy.triangles);
      }
      const hiSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(hiSpy, proj, true, 1.5, 250);
      expect(hiSpy.triangles, `${label} clamp-high`).toEqual(onSpy.triangles);
    }

    // 4F. Source-level zero-GC audit on case 'returning_blade' + 2,000-draw stress test
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const drawProjStart = src.indexOf('export function drawDeliveryProjectile');
    const bladeCaseStart = src.indexOf("case 'returning_blade':", drawProjStart);
    const burnStart = src.indexOf('function populateBurnSlagVeins', bladeCaseStart);
    expect(bladeCaseStart).toBeGreaterThan(drawProjStart);
    expect(burnStart).toBeGreaterThan(bladeCaseStart);
    const bladeCode = src.slice(bladeCaseStart, burnStart).replace(/\/\/[^\n]*/g, '');
    expect(bladeCode).not.toMatch(/\bnew\s+[A-Z]/);
    expect(bladeCode).not.toMatch(/=\s*\[/);

    const sink = new NoAllocGraphicsSink();
    const reusable = {
      x: PX,
      y: PY,
      vx: 160,
      vy: 820,
      radius: 9,
      delivery: 'returning_blade' as const,
      weaponId: 'tidereel',
      bladePhase: 'return' as 'outbound' | 'hover' | 'return',
      inRedline: false,
      isCrit: false,
      piercedCount: 0,
    };
    const phases = ['outbound', 'hover', 'return'] as const;
    for (let i = 0; i < 2_000; i += 1) {
      reusable.bladePhase = phases[i % 3]!;
      reusable.piercedCount = i % 6;
      reusable.inRedline = (i & 4) !== 0;
      reusable.isCrit = (i & 8) !== 0;
      drawDeliveryProjectile(sink, reusable, (i & 16) !== 0, (i & 15) / 15, 250 + i);
    }
    expect(sink.triCount).toBeGreaterThan(240_000);
    expect(Number.isFinite(sink.lastSum)).toBe(true);
  });

  it('5. real stepSim + AshtideScene.renderWorld(1) E2E: tidereel outbound multi-cleave (0->1->2+), apex piercedCount reset, return behind-shield multi-cleave (0->1->2+), and zero visual bleed onto coexisting piercedCount=0 blades', () => {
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

    const createScene = (sim: SimState): SceneAccess => {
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
        flashEnabled: false,
        flashIntensity: 0,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };
      return scene;
    };

    const makeAsher = (id: number, x: number, y: number, shielded: boolean): Asher =>
      ({
        id,
        kind: shielded ? 'ash-shieldbearer' : 'ash-runner',
        name: shielded ? 'Shieldbearer' : 'Runner',
        archetype: shielded ? 'shielded' : 'fast',
        x,
        y,
        vx: 0,
        vy: 0,
        radius: shielded ? 26 : 18,
        hp: shielded ? 5000 : 15,
        maxHp: shielded ? 5000 : 15,
        shield: shielded ? 600 : 0,
        maxShield: shielded ? 600 : 0,
        armor: 0,
        hardness: 0,
        shieldBlocksPierce: shielded,
        speed: 0,
        contactDamage: 1,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      }) as unknown as Asher;

    const baseSpec = turretDefToSimSpec(TURRET_BY_ID.tidereel);
    const sim = createSimState(5321, {
      turretSpec: { ...baseSpec, critChance: 0, spreadRad: 0, heatSpreadRad: 0 },
    });
    sim.phase = 'combat';
    const tx = 270;
    const ty = 860;
    sim.turret.x = tx;
    sim.turret.y = ty;
    sim.turret.aimAngle = -Math.PI / 2;
    sim.turret.heat = 0;
    sim.turret.inRedlineZone = false;
    sim.turret.overheated = false;
    sim.turret.fireCooldown = 0;
    sim.ashers.length = 0;

    // 3 fragile unshielded ashers along outbound lane (die on outbound hit, incrementing piercedCount 0 -> 1 -> 2 -> 3)
    sim.ashers.push(makeAsher(9501, tx, 660, false));
    sim.ashers.push(makeAsher(9502, tx, 520, false));
    sim.ashers.push(makeAsher(9503, tx, 380, false));

    const scene = createScene(sim);
    const outboundObserved = new Map<number, { rimHex: number; hubHex: number }>();
    const returnObserved = new Map<number, { rimHex: number; hubHex: number; wakeRear: number }>();
    let spawnedReturnShieldbearers = false;
    let sawEscalatedHoverAtApex = false;
    let sawApexReturnResetToZero = false;

    for (let step = 0; step < 260; step += 1) {
      stepSim(sim, { aimX: tx, aimY: 220, holdFire: step === 0 });
      const blade = sim.projectiles.find((p) => p.delivery === 'returning_blade');
      if (!blade) break;

      const phase = blade.bladePhase ?? 'outbound';

      // Once blade hovers at apex (y=220), verify carried outbound piercedCount escalates hot hover rendering,
      // then deploy 3 shielded ashers (shieldBlocksPierce: true) in the return lane
      if (phase === 'hover' && !spawnedReturnShieldbearers) {
        const hoverTier = Math.min(4, Math.trunc(blade.piercedCount));
        if (hoverTier >= 2) {
          scene.worldGfx = new StrictWebGLSpy();
          scene.fxGfx = new StrictWebGLSpy();
          scene.renderWorld(1);
          expect(scene.fxGfx.strokePathCalls).toBe(0);
          const expHoverRim = expectedRimHex(true, blade.inRedline === true, hoverTier, false);
          const expHoverHub = expectedHubHex(true, blade.inRedline === true, blade.isCrit === true, hoverTier);
          expect(
            scene.fxGfx.triangles.some((t) => t.color === expHoverRim),
            `real stepSim hover tier=${hoverTier} paints hot escalated rim 0x${expHoverRim.toString(16)}`,
          ).toBe(true);
          expect(
            scene.fxGfx.triangles.some((t) => t.color === expHoverHub),
            `real stepSim hover tier=${hoverTier} paints hot escalated hub 0x${expHoverHub.toString(16)}`,
          ).toBe(true);
          sawEscalatedHoverAtApex = true;
        }
        spawnedReturnShieldbearers = true;
        sim.ashers.length = 0;
        sim.ashers.push(makeAsher(9601, tx, 360, true));
        sim.ashers.push(makeAsher(9602, tx, 500, true));
        sim.ashers.push(makeAsher(9603, tx, 640, true));
      }

      if (phase === 'outbound') {
        const tier = Math.min(4, Math.trunc(blade.piercedCount));
        if (!outboundObserved.has(tier) && ty - blade.y >= 120) {
          scene.worldGfx = new StrictWebGLSpy();
          scene.fxGfx = new StrictWebGLSpy();
          scene.renderWorld(1);
          expect(scene.fxGfx.strokePathCalls).toBe(0);
          for (const t of scene.fxGfx.triangles) {
            expect(Number.isFinite(t.x0) && Number.isFinite(t.y0) && Number.isFinite(t.x1) && Number.isFinite(t.y1) && Number.isFinite(t.x2) && Number.isFinite(t.y2)).toBe(true);
          }
          const expRim = expectedRimHex(false, blade.inRedline === true, tier, false);
          const expHub = expectedHubHex(false, blade.inRedline === true, blade.isCrit === true, tier);
          expect(
            scene.fxGfx.triangles.some((t) => t.color === expRim),
            `real stepSim outbound tier=${tier} paints rim 0x${expRim.toString(16)}`,
          ).toBe(true);
          expect(
            scene.fxGfx.triangles.some((t) => t.color === expHub),
            `real stepSim outbound tier=${tier} paints hub 0x${expHub.toString(16)}`,
          ).toBe(true);
          outboundObserved.set(tier, { rimHex: expRim, hubHex: expHub });
        }
      } else if (phase === 'return') {
        const tier = Math.min(4, Math.trunc(blade.piercedCount));
        if (tier === 0) {
          sawApexReturnResetToZero = true;
        }
        const spd = Math.hypot(blade.vx, blade.vy);
        if (!returnObserved.has(tier) && spd > 1e-4) {
          scene.worldGfx = new StrictWebGLSpy();
          scene.fxGfx = new StrictWebGLSpy();
          scene.renderWorld(1);
          expect(scene.fxGfx.strokePathCalls).toBe(0);
          for (const t of scene.fxGfx.triangles) {
            expect(Number.isFinite(t.x0) && Number.isFinite(t.y0) && Number.isFinite(t.x1) && Number.isFinite(t.y1) && Number.isFinite(t.x2) && Number.isFinite(t.y2)).toBe(true);
          }
          const expRim = expectedRimHex(true, blade.inRedline === true, tier, false);
          const expHub = expectedHubHex(true, blade.inRedline === true, blade.isCrit === true, tier);
          const rimTris = scene.fxGfx.triangles.filter((t) => t.color === expRim);
          expect(
            rimTris.length,
            `real stepSim return tier=${tier} paints rim/wake 0x${expRim.toString(16)}`,
          ).toBeGreaterThan(0);
          expect(
            scene.fxGfx.triangles.some((t) => t.color === expHub),
            `real stepSim return tier=${tier} paints hub 0x${expHub.toString(16)}`,
          ).toBe(true);
          const dx = blade.vx / spd;
          const dy = blade.vy / spd;
          let maxRear = -Infinity;
          for (const t of rimTris) {
            for (const [vxPt, vyPt] of [
              [t.x0, t.y0],
              [t.x1, t.y1],
              [t.x2, t.y2],
            ] as const) {
              const rear = -((vxPt - blade.x) * dx + (vyPt - blade.y) * dy);
              if (rear > maxRear) maxRear = rear;
            }
          }
          returnObserved.set(tier, { rimHex: expRim, hubHex: expHub, wakeRear: maxRear });
        }
      }
    }

    // Verify outbound progressed 0 -> 1 -> 2 -> 3, hover carried outbound cleave at apex, apex reset to 0 on return, and return progressed 0 -> 1 -> 2+ through shielded ashers
    expect(outboundObserved.has(0) && outboundObserved.has(1) && outboundObserved.has(2)).toBe(true);
    expect(sawEscalatedHoverAtApex, 'hover at apex carried outbound piercedCount >= 2 with hot escalated rim & hub').toBe(true);
    expect(sawApexReturnResetToZero, 'blade piercedCount reset to 0 on hover -> return transition').toBe(true);
    expect(returnObserved.has(0) && returnObserved.has(1) && returnObserved.has(2)).toBe(true);

    // Return wake rear extent increases by exact +2.5px per cleave tier
    expect(returnObserved.get(1)!.wakeRear - returnObserved.get(0)!.wakeRear).toBeCloseTo(2.5, 2);
    expect(returnObserved.get(2)!.wakeRear - returnObserved.get(1)!.wakeRear).toBeCloseTo(2.5, 2);

    // Coexisting cleaved (piercedCount=4) + fresh (piercedCount=0) blades in one AshtideScene.renderWorld(1) frame: ZERO bleed!
    const mkLiveBlade = (id: number, x: number, bladePhase: 'outbound' | 'return', piercedCount: number): Projectile => ({
      id,
      x,
      y: 440,
      prevX: x,
      prevY: bladePhase === 'outbound' ? 460 : 420,
      vx: 0,
      vy: bladePhase === 'outbound' ? -880 : 880,
      radius: 9,
      damage: 40,
      baseDamage: 40,
      isCrit: false,
      inRedline: false,
      delivery: 'returning_blade',
      weaponId: 'tidereel',
      bladePhase,
      pierceLeft: 4 - piercedCount,
      piercedCount,
      bouncedCount: 0,
      bouncesLeft: 0,
      hitIds: [],
      traveledDist: 420,
      maxRange: 900,
      lifeTicks: 12,
    });

    sim.ashers.length = 0;
    sim.projectiles = [
      mkLiveBlade(9701, 180, 'outbound', 4),
      mkLiveBlade(9702, 360, 'outbound', 0),
    ];
    scene.worldGfx = new StrictWebGLSpy();
    scene.fxGfx = new StrictWebGLSpy();
    scene.renderWorld(1);
    expect(
      scene.fxGfx.triangles.some((t) => t.color === BLADE_OUTBOUND_CLEAVE_STEADY_HEX && Math.abs(t.x0 - 180) < 30),
      'coexisting outbound p=4 blade at x=180 paints escalated cyan-aqua rim',
    ).toBe(true);
    expect(
      scene.fxGfx.triangles.some((t) => t.color === BLADE_OUTBOUND_STEADY_HEX && Math.abs(t.x0 - 360) < 30),
      'coexisting outbound p=0 blade at x=360 keeps baseline rim (0 scratch.piercedCount bleed)',
    ).toBe(true);
    expect(
      scene.fxGfx.triangles.some((t) => t.color === BLADE_OUTBOUND_CLEAVE_STEADY_HEX && Math.abs(t.x0 - 360) < 30),
      'coexisting outbound p=0 blade at x=360 has zero escalated rim bleed',
    ).toBe(false);

    sim.projectiles = [
      mkLiveBlade(9703, 180, 'return', 4),
      mkLiveBlade(9704, 360, 'return', 0),
    ];
    scene.worldGfx = new StrictWebGLSpy();
    scene.fxGfx = new StrictWebGLSpy();
    scene.renderWorld(1);
    expect(
      scene.fxGfx.triangles.some((t) => t.color === BLADE_HOT_CLEAVE_STEADY_HEX && Math.abs(t.x0 - 180) < 30),
      'coexisting return p=4 blade at x=180 paints escalated incandescent rim',
    ).toBe(true);
    expect(
      scene.fxGfx.triangles.some((t) => t.color === BLADE_HOT_STEADY_HEX && Math.abs(t.x0 - 360) < 30),
      'coexisting return p=0 blade at x=360 keeps baseline amber rim (0 scratch.piercedCount bleed)',
    ).toBe(true);
    expect(
      scene.fxGfx.triangles.some((t) => t.color === BLADE_HOT_CLEAVE_STEADY_HEX && Math.abs(t.x0 - 360) < 30),
      'coexisting return p=0 blade at x=360 has zero escalated rim bleed',
    ).toBe(false);
  });
});
