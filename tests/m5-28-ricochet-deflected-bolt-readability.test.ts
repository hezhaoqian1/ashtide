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
import { ALL_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  applyUpgradeCard,
  createSimState,
  stepSim,
  turretDefToSimSpec,
} from '../src/sim/index.ts';
import { DEFAULT_TURRET_SPEC } from '../src/sim/constants.ts';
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

function geomOnly(tris: readonly RecordedTri[]): Array<readonly [number, number, number, number, number, number]> {
  return tris.map((t) => [t.x0, t.y0, t.x1, t.y1, t.x2, t.y2] as const);
}

const DARK_BACKING_HEX = 0x0d1015;
const CHASSIS_DARK_HEX = 0x11151d;
const DART_ALLOY_HEX = 0xb6c0ce;
const UNDERLAY_BASE_HEX = 0x4a525d;
const CLIP_BOUNDS: TurretClipBounds = { minX: 50, maxX: 490, minY: 40, maxY: 906 };
const TIGHT_CLIP: TurretClipBounds = { minX: 256, maxX: 284, minY: 422, maxY: 472 };
const PX = 270;
const PY = 440;

// M5-28 locked electric deflected palette constants (max channel <= 0xfe, alpha <= 0.98)
const RAPID_BOUNCED_OUTER_STEADY_HEX = 0x56c8f2;
const RAPID_BOUNCED_OUTER_FLASH_HEX = 0x7ce0fc;
const RAPID_BOUNCED_OUTER_REDLINE_STEADY_HEX = 0x6ad6fa;
const RAPID_BOUNCED_OUTER_REDLINE_FLASH_HEX = 0x98ecfe;
const RAPID_BOUNCED_CORE_STEADY_HEX = 0xf6e6b8;
const RAPID_BOUNCED_CORE_FLASH_HEX = 0xfef4c8;

const PIERCE_BOUNCED_WAKE_STEADY_HEX = 0x54c6f0;
const PIERCE_BOUNCED_WAKE_TIER3_STEADY_HEX = 0x72daf8;
const PIERCE_BOUNCED_WAKE_FLASH_HEX = 0x7ee0fc;
const PIERCE_BOUNCED_WAKE_TIER3_FLASH_HEX = 0x8ce8fe;
const PIERCE_BOUNCED_WAKE_REDLINE_FLASH_HEX = 0x8ee6fe;
const PIERCE_BOUNCED_WAKE_TIER3_REDLINE_FLASH_HEX = 0xa0f0fe;

const LANCE_BOUNCED_VIOLET_STEADY_HEX = 0xe8a6fe;
const LANCE_BOUNCED_VIOLET_FLASH_HEX = 0xfeb2fe;
const LANCE_BOUNCED_ROSE_STEADY_HEX = 0xfeacdc;
const LANCE_BOUNCED_ROSE_FLASH_HEX = 0xfebce6;
const LANCE_BOUNCED_ROSE_REDLINE_STEADY_HEX = 0xfeb0f0;
const LANCE_BOUNCED_ROSE_REDLINE_FLASH_HEX = 0xfebcf4;

const SCENE_RAPID_BOUNCED_OUTER_STEADY_HEX = 0x68c4e4;
const SCENE_RAPID_BOUNCED_CORE_STEADY_HEX = 0x7dd3fc;

function makeBaseSamples(): ReadonlyArray<{ readonly label: string; readonly proj: DeliveryProjectileSnapshot }> {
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
      label: 'returning_blade',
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
  ];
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

function makeTargetAsher(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'ash-runner',
    archetype: 'fast',
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 18,
    hp: 5000,
    maxHp: 5000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    speed: 0,
    contactDamage: 1,
    threatWeight: 1,
    isBoss: false,
    hitFlashMs: 0,
    burnTicks: 0,
    burnDps: 0,
    slowTicks: 0,
    slowFactor: 1,
  } as unknown as Asher;
}

describe('[M5-28] Ricochet & Wall-Bankshot Deflected-Bolt Visual Readability', () => {
  it('1. guarantees 100% bit-exact backward compatibility across all 6 deliveries for non-deflected/corrupted bouncedCount & hasWallBounced, keeps breach_scatter/delayed_mortar/returning_blade untouched even when deflected, and normalizes all deflected triggers identically', () => {
    const nonBouncedValues: ReadonlyArray<unknown> = [
      undefined,
      0,
      0.9,
      0.9999999,
      -1,
      -99,
      -1e308,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '1',
      null,
      {},
      true,
    ];
    const nonWallBouncedValues: ReadonlyArray<unknown> = [
      undefined,
      false,
      0,
      1,
      'true',
      null,
      {},
    ];

    for (const { label, proj } of makeBaseSamples()) {
      for (const inRedline of [false, true] as const) {
        for (const [fLabel, flashVisible, flashIntensity] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          const base: DeliveryProjectileSnapshot = { ...proj, inRedline };
          const baseSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(baseSpy, base, flashVisible, flashIntensity, 250);
          expect(baseSpy.triangles.length, `${label} baseline emits triangles`).toBeGreaterThan(0);
          expect(baseSpy.forbiddenCalls).toEqual([]);

          for (const rawB of nonBouncedValues) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(
              spy,
              { ...base, bouncedCount: rawB as number },
              flashVisible,
              flashIntensity,
              250,
            );
            expect(
              spy.triangles,
              `${label} red=${inRedline} ${fLabel} bouncedCount=${String(rawB)} bit-identical`,
            ).toEqual(baseSpy.triangles);
            expect(spy.fillStyles).toEqual(baseSpy.fillStyles);
          }

          for (const rawWall of nonWallBouncedValues) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(
              spy,
              { ...base, hasWallBounced: rawWall as boolean },
              flashVisible,
              flashIntensity,
              250,
            );
            expect(
              spy.triangles,
              `${label} red=${inRedline} ${fLabel} hasWallBounced=${String(rawWall)} fails closed bit-identically`,
            ).toEqual(baseSpy.triangles);
            expect(spy.fillStyles).toEqual(baseSpy.fillStyles);
          }
        }
      }
    }

    // breach_scatter, delayed_mortar, and returning_blade (all 3 phases) stay 100% untouched even when bouncedCount >= 1 or hasWallBounced === true
    const untouchedSamples: ReadonlyArray<{ readonly label: string; readonly proj: DeliveryProjectileSnapshot }> = [
      makeBaseSamples().find((s) => s.label === 'breach_scatter')!,
      makeBaseSamples().find((s) => s.label === 'delayed_mortar')!,
      { ...makeBaseSamples().find((s) => s.label === 'returning_blade')!, label: 'returning_blade:outbound' },
      {
        label: 'returning_blade:hover',
        proj: { ...makeBaseSamples().find((s) => s.label === 'returning_blade')!.proj, bladePhase: 'hover' },
      },
      {
        label: 'returning_blade:return',
        proj: { ...makeBaseSamples().find((s) => s.label === 'returning_blade')!.proj, bladePhase: 'return' },
      },
    ];
    for (const { label, proj } of untouchedSamples) {
      for (const inRedline of [false, true] as const) {
        for (const [fv, fi] of [
          [false, 0],
          [true, 1],
        ] as const) {
          const baseSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(baseSpy, { ...proj, inRedline }, fv, fi, 250);
          for (const patch of [
            { bouncedCount: 1 },
            { bouncedCount: 2 },
            { hasWallBounced: true },
            { bouncedCount: 1, hasWallBounced: true },
          ] as const) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, { ...proj, inRedline, ...patch }, fv, fi, 250);
            expect(spy.triangles, `${label} red=${inRedline} patch=${JSON.stringify(patch)} untouched`).toEqual(
              baseSpy.triangles,
            );
          }
        }
      }
    }

    // All valid deflected triggers (bouncedCount=1, 1.9, 2, 99, 1e308, hasWallBounced=true, both) normalize bit-identically
    for (const delivery of ['rapid_stream', 'pierce_slug', 'escalating_lance'] as const) {
      const sample = makeBaseSamples().find((s) => s.label === delivery)!.proj;
      const refSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(refSpy, { ...sample, bouncedCount: 1 }, true, 1, 250);
      for (const patch of [
        { bouncedCount: 1.9 },
        { bouncedCount: 2 },
        { bouncedCount: 99 },
        { bouncedCount: 1e308 },
        { bouncedCount: 0, hasWallBounced: true },
        { hasWallBounced: true },
        { bouncedCount: 2, hasWallBounced: true },
      ] as const) {
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, { ...sample, ...patch }, true, 1, 250);
        expect(spy.triangles, `${delivery} trigger ${JSON.stringify(patch)} === bouncedCount=1`).toEqual(
          refSpy.triangles,
        );
      }
    }
  });

  it('2. renders crisp deflected electric palettes on rapid_stream, pierce_slug (tier 0..3), and escalating_lance (pierced 0..5) with exact geometry identity, 0 extra tris, 0 extra trig, 0 GC, max channel <= 0xfe, alpha <= 0.98 < 0.99, and dRGB >= 90 separation', () => {
    // 2A. rapid_stream
    for (const inRedline of [false, true] as const) {
      for (const isCrit of [false, true] as const) {
        for (const [fLabel, fv, fi] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          const baseProj: DeliveryProjectileSnapshot = {
            x: PX,
            y: PY,
            vx: 320,
            vy: -980,
            radius: 4.5,
            delivery: 'rapid_stream',
            inRedline,
            isCrit,
          };
          const unbSpy = new StrictWebGLSpy();
          const defSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(unbSpy, baseProj, fv, fi, 250);
          drawDeliveryProjectile(defSpy, { ...baseProj, bouncedCount: 1 }, fv, fi, 250);

          expect(defSpy.triangles.length).toBe(unbSpy.triangles.length);
          expect(defSpy.triangles.length).toBe(6);
          expect(geomOnly(defSpy.triangles), `rapid red=${inRedline} crit=${isCrit} ${fLabel} exact geometry`).toEqual(
            geomOnly(unbSpy.triangles),
          );

          const unbOuter = unbSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
          const defFg = defSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const defOuter = defFg[0]!;
          const defCore = defFg[2]!;

          const expectedOuter = inRedline
            ? fv
              ? RAPID_BOUNCED_OUTER_REDLINE_FLASH_HEX
              : RAPID_BOUNCED_OUTER_REDLINE_STEADY_HEX
            : fv
              ? RAPID_BOUNCED_OUTER_FLASH_HEX
              : RAPID_BOUNCED_OUTER_STEADY_HEX;
          const expectedCore = fv ? RAPID_BOUNCED_CORE_FLASH_HEX : RAPID_BOUNCED_CORE_STEADY_HEX;
          expect(defOuter.color, `rapid red=${inRedline} ${fLabel} outer hex`).toBe(expectedOuter);
          expect(defCore.color, `rapid red=${inRedline} ${fLabel} core hex`).toBe(expectedCore);
          expect(defOuter.alpha).toBeLessThanOrEqual(0.98);
          expect(defOuter.alpha).toBeLessThan(0.99);
          expect(defCore.alpha).toBeLessThanOrEqual(0.98);
          expect(defCore.alpha).toBeLessThan(0.99);
          expect(dRGB(defOuter.color, unbOuter.color), `rapid red=${inRedline} ${fLabel} dRGB >= 90`).toBeGreaterThanOrEqual(
            90,
          );
          for (const hex of [defOuter.color, defCore.color]) {
            const [r, g, b] = unpackRgb(hex);
            expect(Math.max(r, g, b), `rapid hex 0x${hex.toString(16)} maxCh <= 254`).toBeLessThanOrEqual(254);
          }
        }
      }
    }

    // 2B. pierce_slug across pierceTier = 0..3
    for (const inRedline of [false, true] as const) {
      for (const isCrit of [false, true] as const) {
        for (const [fLabel, fv, fi] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          let prevWakeF = -1;
          let prevWake8 = -1;
          for (const tier of [0, 1, 2, 3] as const) {
            const baseProj: DeliveryProjectileSnapshot = {
              x: PX,
              y: PY,
              vx: 360,
              vy: -940,
              radius: 6,
              delivery: 'pierce_slug',
              inRedline,
              isCrit,
              piercedCount: tier,
            };
            const unbSpy = new StrictWebGLSpy();
            const defSpy = new StrictWebGLSpy();
            drawDeliveryProjectile(unbSpy, baseProj, fv, fi, 250);
            drawDeliveryProjectile(defSpy, { ...baseProj, hasWallBounced: true }, fv, fi, 250);

            expect(defSpy.triangles.length).toBe(14);
            expect(
              geomOnly(defSpy.triangles),
              `pierce tier=${tier} red=${inRedline} crit=${isCrit} ${fLabel} exact geometry`,
            ).toEqual(geomOnly(unbSpy.triangles));

            const unbFg = unbSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
            const defFg = defSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
            const unbWake = unbFg[0]!;
            const defWake = defFg[0]!;

            // Alloy body, dark channel, and tungsten nose/spine stay bit-identical to unbounced
            expect(defFg[1]!.color).toBe(DART_ALLOY_HEX);
            expect(defFg[3]!.color).toBe(CHASSIS_DARK_HEX);
            expect(defFg[5]!.color).toBe(unbFg[5]!.color);
            expect(defFg[6]!.color).toBe(unbFg[6]!.color);

            if (tier === 0) {
              const exp0 = fv
                ? inRedline
                  ? PIERCE_BOUNCED_WAKE_REDLINE_FLASH_HEX
                  : PIERCE_BOUNCED_WAKE_FLASH_HEX
                : PIERCE_BOUNCED_WAKE_STEADY_HEX;
              expect(defWake.color, `pierce t0 red=${inRedline} ${fLabel}`).toBe(exp0);
            }
            if (tier === 3) {
              const exp3 = fv
                ? inRedline
                  ? PIERCE_BOUNCED_WAKE_TIER3_REDLINE_FLASH_HEX
                  : PIERCE_BOUNCED_WAKE_TIER3_FLASH_HEX
                : PIERCE_BOUNCED_WAKE_TIER3_STEADY_HEX;
              expect(defWake.color, `pierce t3 red=${inRedline} ${fLabel}`).toBe(exp3);
            }

            expect(defWake.alpha).toBeLessThanOrEqual(0.98);
            expect(defWake.alpha).toBeLessThan(0.99);
            const [wr, wg, wb] = unpackRgb(defWake.color);
            expect(Math.max(wr, wg, wb), `pierce t${tier} wake maxCh <= 254`).toBeLessThanOrEqual(254);
            expect(
              dRGB(defWake.color, unbWake.color),
              `pierce t${tier} red=${inRedline} ${fLabel} dRGB >= 90`,
            ).toBeGreaterThanOrEqual(90);

            const m = compositeMetrics(defWake.color, defWake.alpha, 0x333845);
            if (prevWakeF >= 0) {
              expect(m.lumFloat, `pierce deflected tier ${tier} > ${tier - 1} float lum`).toBeGreaterThan(
                prevWakeF + 1e-4,
              );
              expect(m.lum8, `pierce deflected tier ${tier} > ${tier - 1} 8-bit lum`).toBeGreaterThan(
                prevWake8 + 1e-4,
              );
            }
            prevWakeF = m.lumFloat;
            prevWake8 = m.lum8;
          }
        }
      }
    }

    // 2C. escalating_lance across piercedCount = 0..5
    for (const inRedline of [false, true] as const) {
      for (const [fLabel, fv, fi] of [
        ['Flash-OFF', false, 0],
        ['Flash-ON', true, 1],
      ] as const) {
        let prevLumF = -1;
        let prevLum8 = -1;
        for (const pierced of [0, 1, 2, 3, 4, 5] as const) {
          const baseProj: DeliveryProjectileSnapshot = {
            x: PX,
            y: PY,
            vx: -380,
            vy: -920,
            radius: 5,
            delivery: 'escalating_lance',
            inRedline,
            piercedCount: pierced,
          };
          const unbSpy = new StrictWebGLSpy();
          const defSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(unbSpy, baseProj, fv, fi, 250);
          drawDeliveryProjectile(defSpy, { ...baseProj, hasWallBounced: true }, fv, fi, 250);

          expect(defSpy.triangles.length).toBe(unbSpy.triangles.length);
          expect(
            geomOnly(defSpy.triangles),
            `lance p=${pierced} red=${inRedline} ${fLabel} exact geometry`,
          ).toEqual(geomOnly(unbSpy.triangles));

          const unbFg = unbSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const defFg = defSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const unbOuter = unbFg[0]!;
          const defOuter = defFg[0]!;
          const defCore = defFg[2]!;

          if (pierced === 0 && !inRedline) {
            expect(defOuter.color).toBe(fv ? LANCE_BOUNCED_VIOLET_FLASH_HEX : LANCE_BOUNCED_VIOLET_STEADY_HEX);
          }
          if (pierced === 5) {
            expect(defOuter.color).toBe(
              inRedline
                ? fv
                  ? LANCE_BOUNCED_ROSE_REDLINE_FLASH_HEX
                  : LANCE_BOUNCED_ROSE_REDLINE_STEADY_HEX
                : fv
                  ? LANCE_BOUNCED_ROSE_FLASH_HEX
                  : LANCE_BOUNCED_ROSE_STEADY_HEX,
            );
          }

          // Chevrons share exact defOuter color & alpha
          const chevTri = defFg[3]!;
          expect(chevTri.color).toBe(defOuter.color);
          expect(chevTri.alpha).toBe(defOuter.alpha);

          expect(defOuter.alpha).toBeLessThanOrEqual(0.98);
          expect(defOuter.alpha).toBeLessThan(0.99);
          expect(defCore.alpha).toBeLessThanOrEqual(0.98);
          expect(defCore.alpha).toBeLessThan(0.99);
          expect(
            dRGB(defOuter.color, unbOuter.color),
            `lance p=${pierced} red=${inRedline} ${fLabel} dRGB >= 90`,
          ).toBeGreaterThanOrEqual(90);

          for (const hex of [defOuter.color, defCore.color]) {
            const [r, g, b] = unpackRgb(hex);
            expect(Math.max(r, g, b), `lance p=${pierced} hex 0x${hex.toString(16)} maxCh <= 254`).toBeLessThanOrEqual(
              254,
            );
          }

          const m = compositeMetrics(defOuter.color, defOuter.alpha, 0x333845);
          if (prevLumF >= 0) {
            expect(m.lumFloat, `lance p=${pierced} red=${inRedline} ${fLabel} non-decreasing float lum`).toBeGreaterThanOrEqual(
              prevLumF - 1e-12,
            );
            expect(m.lum8, `lance p=${pierced} red=${inRedline} ${fLabel} non-decreasing 8-bit lum`).toBeGreaterThanOrEqual(
              prevLum8 - 1e-12,
            );
          }
          prevLumF = m.lumFloat;
          prevLum8 = m.lum8;
        }
      }
    }

    // 2D. weaponId-only resolution matches explicit delivery bit-identically
    for (const [weaponId, delivery] of [
      ['ashrain', 'rapid_stream'],
      ['ridgebreaker', 'pierce_slug'],
      ['ashlance', 'escalating_lance'],
    ] as const) {
      const byDelivery = new StrictWebGLSpy();
      const byWeapon = new StrictWebGLSpy();
      drawDeliveryProjectile(
        byDelivery,
        { x: PX, y: PY, vx: 0, vy: -960, radius: 6, delivery, bouncedCount: 1, piercedCount: 2, inRedline: true },
        true,
        1,
        250,
      );
      drawDeliveryProjectile(
        byWeapon,
        { x: PX, y: PY, vx: 0, vy: -960, radius: 6, weaponId, bouncedCount: 1, piercedCount: 2, inRedline: true },
        true,
        1,
        250,
      );
      expect(byWeapon.triangles, `weaponId=${weaponId} parity`).toEqual(byDelivery.triangles);
    }

    // 2E. Zero extra trig calls across all 3 deflected deliveries
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    const tanSpy = vi.spyOn(Math, 'tan');
    const atan2Spy = vi.spyOn(Math, 'atan2');
    for (const delivery of ['rapid_stream', 'pierce_slug', 'escalating_lance'] as const) {
      for (const inRedline of [false, true] as const) {
        drawDeliveryProjectile(
          new StrictWebGLSpy(),
          { x: PX, y: PY, vx: 220, vy: -920, radius: 6, delivery, bouncedCount: 1, piercedCount: 2, inRedline },
          true,
          1,
          250,
        );
      }
    }
    expect(
      cosSpy.mock.calls.length + sinSpy.mock.calls.length + tanSpy.mock.calls.length + atan2Spy.mock.calls.length,
      'all 3 deflected deliveries execute 0 trig calls',
    ).toBe(0);
    cosSpy.mockRestore();
    sinSpy.mockRestore();
    tanSpy.mockRestore();
    atan2Spy.mockRestore();

    // 2F. Zero heap allocations (0 GC): source audit of drawDeliveryProjectile cases + 3000-call zero-alloc sink
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const drawProjStart = src.indexOf('export function drawDeliveryProjectile');
    expect(drawProjStart).toBeGreaterThan(0);
    const rapidStart = src.indexOf("case 'rapid_stream':", drawProjStart);
    const scatterStart = src.indexOf("case 'breach_scatter':", rapidStart);
    const lanceStart = src.indexOf("case 'escalating_lance':", scatterStart);
    const mortarStart = src.indexOf("case 'delayed_mortar':", lanceStart);
    expect(rapidStart).toBeGreaterThan(drawProjStart);
    expect(scatterStart).toBeGreaterThan(rapidStart);
    expect(lanceStart).toBeGreaterThan(scatterStart);
    expect(mortarStart).toBeGreaterThan(lanceStart);
    const stripComments = (code: string) => code.replace(/\/\/[^\n]*/g, '');
    const deflectedCasesCode =
      stripComments(src.slice(rapidStart, scatterStart)) +
      stripComments(src.slice(lanceStart, mortarStart));
    expect(deflectedCasesCode).not.toMatch(/\bnew\s+[A-Z]/);
    expect(deflectedCasesCode).not.toMatch(/\[\s*[^\]]*\]/);

    const sink = new NoAllocGraphicsSink();
    const reusable = {
      x: PX,
      y: PY,
      vx: 200,
      vy: -940,
      radius: 6,
      delivery: 'pierce_slug' as 'rapid_stream' | 'pierce_slug' | 'escalating_lance',
      inRedline: false,
      isCrit: false,
      piercedCount: 0,
      bouncedCount: 1,
      hasWallBounced: false,
    };
    const deliveries = ['rapid_stream', 'pierce_slug', 'escalating_lance'] as const;
    for (let i = 0; i < 3000; i += 1) {
      reusable.delivery = deliveries[i % 3]!;
      reusable.piercedCount = i % 6;
      reusable.inRedline = (i & 4) !== 0;
      reusable.bouncedCount = (i & 1) === 0 ? 1 : 0;
      reusable.hasWallBounced = (i & 1) === 1;
      drawDeliveryProjectile(sink, reusable, (i & 8) !== 0, (i & 15) / 15, 250);
    }
    expect(sink.triCount).toBeGreaterThan(20_000);
    expect(Number.isFinite(sink.lastSum)).toBe(true);
  });

  it('3. enforces 101-step Flash monotonicity (0 float & 0 8-bit inversions, smooth 0%->1% dL < 0.02), WCAG >= 3.05:1 over all 5 bare asphalt tones & 1x/2x Bulwark peak/trough, and audit-r22 underlay CR >= 3.0', () => {
    const surfaces = [0x25282f, 0x2c303a, 0x333845, 0x3b404d, 0x464b56] as const;
    const bulwarkBases = [0x25282f, 0x333845, 0x464b56] as const;
    const auraScratch = createBulwarkAuraToneScratch();

    const probes: ReadonlyArray<{ readonly label: string; readonly proj: DeliveryProjectileSnapshot }> = [
      {
        label: 'rapid_stream:cold',
        proj: { x: PX, y: PY, vx: 0, vy: -1050, radius: 4.5, delivery: 'rapid_stream', inRedline: false, bouncedCount: 1 },
      },
      {
        label: 'rapid_stream:red',
        proj: { x: PX, y: PY, vx: 0, vy: -1050, radius: 4.5, delivery: 'rapid_stream', inRedline: true, bouncedCount: 1 },
      },
      {
        label: 'pierce_slug:t0:cold',
        proj: { x: PX, y: PY, vx: 0, vy: -1350, radius: 6, delivery: 'pierce_slug', inRedline: false, piercedCount: 0, bouncedCount: 1 },
      },
      {
        label: 'pierce_slug:t3:cold',
        proj: { x: PX, y: PY, vx: 0, vy: -1350, radius: 6, delivery: 'pierce_slug', inRedline: false, piercedCount: 3, hasWallBounced: true },
      },
      {
        label: 'pierce_slug:t0:red',
        proj: { x: PX, y: PY, vx: 0, vy: -1350, radius: 6, delivery: 'pierce_slug', inRedline: true, piercedCount: 0, hasWallBounced: true },
      },
      {
        label: 'pierce_slug:t3:red',
        proj: { x: PX, y: PY, vx: 0, vy: -1350, radius: 6, delivery: 'pierce_slug', inRedline: true, piercedCount: 3, bouncedCount: 1 },
      },
      {
        label: 'escalating_lance:p0:cold',
        proj: { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', inRedline: false, piercedCount: 0, hasWallBounced: true },
      },
      {
        label: 'escalating_lance:p2:cold',
        proj: { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', inRedline: false, piercedCount: 2, hasWallBounced: true },
      },
      {
        label: 'escalating_lance:p5:cold',
        proj: { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', inRedline: false, piercedCount: 5, hasWallBounced: true },
      },
      {
        label: 'escalating_lance:p0:red',
        proj: { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', inRedline: true, piercedCount: 0, hasWallBounced: true },
      },
      {
        label: 'escalating_lance:p5:red',
        proj: { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', inRedline: true, piercedCount: 5, hasWallBounced: true },
      },
    ];

    for (const { label, proj } of probes) {
      // 3A. 101-step Flash monotonicity & WCAG >= 3.05:1 over all 5 bare asphalt surfaces + audit-r22 underlay CR >= 3.0
      for (const bg of surfaces) {
        let prevF = -1;
        let prev8 = -1;
        for (let step = 0; step <= 100; step += 1) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, proj, step > 0, step / 100, 125, undefined, undefined, true, 'foreground');
          const primary = spy.triangles[0]!;
          expect(primary.alpha).toBeLessThanOrEqual(0.98);
          expect(primary.alpha).toBeLessThan(0.99);
          const [r, g, b] = unpackRgb(primary.color);
          expect(Math.max(r, g, b)).toBeLessThanOrEqual(254);

          const m = compositeMetrics(primary.color, primary.alpha, bg);
          expect(m.crFloat, `${label} @${step}% over 0x${bg.toString(16)} float CR >= 3.05`).toBeGreaterThanOrEqual(
            3.05,
          );
          expect(m.cr8, `${label} @${step}% over 0x${bg.toString(16)} 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
          if (step === 1) {
            expect(Math.abs(m.lumFloat - prevF), `${label} 0%->1% smooth dL < 0.02`).toBeLessThan(0.02);
          }
          if (prevF >= 0) {
            expect(m.lumFloat, `${label} @${step}% over 0x${bg.toString(16)} float monotonic`).toBeGreaterThanOrEqual(
              prevF - 1e-12,
            );
            expect(m.lum8, `${label} @${step}% over 0x${bg.toString(16)} 8-bit monotonic`).toBeGreaterThanOrEqual(
              prev8 - 1e-12,
            );
          }
          prevF = m.lumFloat;
          prev8 = m.lum8;

          if (step === 0 && bg === surfaces[0]) {
            const u = compositeMetrics(primary.color, primary.alpha, UNDERLAY_BASE_HEX);
            expect(u.crFloat, `${label} underlay 0x4a525d float CR >= 3.0`).toBeGreaterThanOrEqual(3.0);
            expect(u.cr8, `${label} underlay 0x4a525d 8-bit CR >= 3.0`).toBeGreaterThanOrEqual(3.0);
          }
        }
      }

      // 3B. 1x & 2x Bulwark aura at exact peak (185.19ms) and trough (555.56ms) over #25282f, #333845, #464b56
      for (const baseSurf of bulwarkBases) {
        for (const timeMs of [185.19, 555.56] as const) {
          let prev1xF = -1;
          let prev1x8 = -1;
          let prev2xF = -1;
          let prev2x8 = -1;
          for (let step = 0; step <= 100; step += 1) {
            const flashOn = step > 0;
            const flashVal = step / 100;
            fillBulwarkAuraVisualTone(auraScratch, flashOn, flashVal, timeMs);
            const over1x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, baseSurf);
            const over2x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, over1x);
            const backed2x = compositeHexOver(DARK_BACKING_HEX, 0.85, over2x);

            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, proj, flashOn, flashVal, timeMs, undefined, undefined, true, 'foreground');
            const primary = spy.triangles[0]!;
            const m1x = compositeMetrics(primary.color, primary.alpha, over1x);
            const m2x = compositeMetrics(primary.color, primary.alpha, over2x);
            const mBk2 = compositeMetrics(primary.color, primary.alpha, backed2x);

            expect(
              m1x.crFloat,
              `${label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+1x float CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              m1x.cr8,
              `${label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+1x 8-bit CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              m2x.crFloat,
              `${label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+2x float CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              m2x.cr8,
              `${label} @${step}% t=${timeMs} 0x${baseSurf.toString(16)}+2x 8-bit CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              mBk2.crFloat,
              `${label} @${step}% t=${timeMs} Pass-1 backed over 2x float CR >= 5.0`,
            ).toBeGreaterThanOrEqual(5.0);

            if (prev1xF >= 0) {
              expect(m1x.lumFloat).toBeGreaterThanOrEqual(prev1xF - 1e-12);
              expect(m1x.lum8).toBeGreaterThanOrEqual(prev1x8 - 1e-12);
              expect(m2x.lumFloat).toBeGreaterThanOrEqual(prev2xF - 1e-12);
              expect(m2x.lum8).toBeGreaterThanOrEqual(prev2x8 - 1e-12);
            }
            prev1xF = m1x.lumFloat;
            prev1x8 = m1x.lum8;
            prev2xF = m2x.lumFloat;
            prev2x8 = m2x.lum8;
          }
        }
      }
    }
  });

  it('4. enforces strict 2-Pass order, audit-r22 stack underlay CR >= 3.0, WebGL fast-batch parity, Canvas2D fallback parity, tight clipBounds parity, and Flash fail-closed hardening across all 3 deflected deliveries', () => {
    const structuralSkip = new Set([0x11151d, 0x181c24, 0x5d6775, 0x7e8896, 0x9aa4b2, 0xd9cbb5]);
    const deflectedSamples: ReadonlyArray<DeliveryProjectileSnapshot> = [
      { x: PX, y: PY, vx: -320, vy: -960, radius: 4.5, delivery: 'rapid_stream', inRedline: true, isCrit: true, bouncedCount: 1 },
      { x: PX, y: PY, vx: -360, vy: -825, radius: 6, delivery: 'pierce_slug', inRedline: true, isCrit: true, piercedCount: 2, hasWallBounced: true },
      { x: PX, y: PY, vx: 340, vy: -860, radius: 5, delivery: 'escalating_lance', inRedline: true, piercedCount: 3, hasWallBounced: true },
    ];

    for (const sample of deflectedSamples) {
      const tag = sample.delivery!;

      // 4A. Strict 2-Pass order (both === backing + foreground, all 0x0d1015 strictly before foreground)
      for (const [fv, fi] of [
        [false, 0],
        [true, 1],
      ] as const) {
        const gBoth = new StrictWebGLSpy();
        const gBack = new StrictWebGLSpy();
        const gFg = new StrictWebGLSpy();
        drawDeliveryProjectile(gBoth, sample, fv, fi, 250, CLIP_BOUNDS, undefined, false, 'both');
        drawDeliveryProjectile(gBack, sample, fv, fi, 250, CLIP_BOUNDS, undefined, false, 'backing');
        drawDeliveryProjectile(gFg, sample, fv, fi, 250, CLIP_BOUNDS, undefined, false, 'foreground');

        expect(gBack.triangles.length).toBeGreaterThan(0);
        expect(gFg.triangles.length).toBeGreaterThan(0);
        expect(gBack.triangles.every((t) => t.color === DARK_BACKING_HEX)).toBe(true);
        expect(gFg.triangles.some((t) => t.color === DARK_BACKING_HEX)).toBe(false);
        expect(gBoth.strokePathCalls).toBe(0);

        const merged = [
          ...gBack.triangles.map((t) => ({ ...t, order: 0 })),
          ...gFg.triangles.map((t) => ({ ...t, order: 0 })),
        ];
        expect(merged, `${tag} fv=${fv} both === backing + foreground`).toEqual(
          gBoth.triangles.map((t) => ({ ...t, order: 0 })),
        );

        const maxBkOrder = Math.max(...gBoth.triangles.filter((t) => t.color === DARK_BACKING_HEX).map((t) => t.order));
        const minFgOrder = Math.min(...gBoth.triangles.filter((t) => t.color !== DARK_BACKING_HEX).map((t) => t.order));
        expect(maxBkOrder, `${tag} Pass-1 strictly before Pass-2`).toBeLessThan(minFgOrder);

        // Stack-order opaque-underlay check (audit-r22)
        for (let i = 0; i < gBoth.triangles.length; i += 1) {
          const tri = gBoth.triangles[i]!;
          if (tri.color === DARK_BACKING_HEX || structuralSkip.has(tri.color)) continue;
          if (tri.alpha >= 0.99 && relLumFloat(...unpackRgb(tri.color)) < 0.25) continue;
          const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
          const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
          let underlyingBg: number | null = null;
          for (let j = i - 1; j >= 0; j -= 1) {
            const bg = gBoth.triangles[j]!;
            if (bg.alpha >= 0.99 && pointInTri(cx, cy, bg)) {
              underlyingBg = bg.color;
              break;
            }
          }
          if (underlyingBg !== null) {
            expect(
              compositeMetrics(tri.color, tri.alpha, underlyingBg).crFloat,
              `${tag} tri#${i} over 0x${underlyingBg.toString(16)} CR >= 3.0`,
            ).toBeGreaterThanOrEqual(3.0);
          }
        }
      }

      // 4B. WebGL fast-batch exact vertex-buffer parity
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);
      drawDeliveryProjectile(fast.gfx, sample, true, 0.75, 250);
      drawDeliveryProjectile(ref.gfx, sample, true, 0.75, 250);
      const stats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
      const fastOut = fast.render();
      const refOut = ref.render();
      expect(stats.legacyCmdCount, `${tag} fast-batch 0 legacy cmds`).toBe(0);
      expect(fast.counters.fallbackFillTriangle, `${tag} fast-batch 0 fallback fillTriangle`).toBe(0);
      expect(ref.counters.fallbackFillTriangle).toBe(stats.triCount);
      expect(fastOut.vertexCount).toBe(refOut.vertexCount);
      expect(Array.from(fastOut.f32)).toEqual(Array.from(refOut.f32));
      expect(Array.from(fastOut.u32)).toEqual(Array.from(refOut.u32));

      // 4C. Canvas2D fallback parity
      const webglRef = new StrictWebGLSpy();
      const c2d = new StrictCanvas2DSpy();
      drawDeliveryProjectile(webglRef, sample, true, 0.75, 250);
      drawDeliveryProjectile(c2d as unknown as GraphicsLike, sample, true, 0.75, 250);
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.polys.length).toBe(webglRef.triangles.length);
      const glFg0 = webglRef.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
      const c2dFg0 = c2d.polys.filter((p) => p.color !== DARK_BACKING_HEX)[0]!;
      expect(c2dFg0.color).toBe(glFg0.color);
      expect(c2dFg0.alpha).toBeCloseTo(glFg0.alpha, 6);

      // 4D. Tight clipBounds parity on WebGL & Canvas2D + invalid clipBounds fail-closed
      const glClip = new StrictWebGLSpy();
      const c2dClip = new StrictCanvas2DSpy();
      drawDeliveryProjectile(glClip, sample, true, 1, 250, TIGHT_CLIP);
      drawDeliveryProjectile(c2dClip as unknown as GraphicsLike, sample, true, 1, 250, TIGHT_CLIP);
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
        drawDeliveryProjectile(badSpy, sample, true, 1, 250, badClip);
        expect(badSpy.triangles.length).toBe(0);
      }

      // 4E. Flash fail-closed hardening + reducedMotion timestamp invariance
      const offSpy = new StrictWebGLSpy();
      const onSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(offSpy, sample, false, 0, 250);
      drawDeliveryProjectile(onSpy, sample, true, 1, 250);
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
        drawDeliveryProjectile(spy, sample, fv, fi, 250);
        expect(spy.triangles, `${tag} fail-closed (${fv}, ${fi}) === Flash-OFF`).toEqual(offSpy.triangles);
      }
      for (const hi of [1.5, 100] as const) {
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, sample, true, hi, 250);
        expect(spy.triangles, `${tag} clamp-high (${hi}) === Flash-ON`).toEqual(onSpy.triangles);
      }
      const rmA = new StrictWebGLSpy();
      const rmB = new StrictWebGLSpy();
      drawDeliveryProjectile(rmA, sample, true, 1, 0, CLIP_BOUNDS, undefined, true);
      drawDeliveryProjectile(rmB, sample, true, 1, 98765, CLIP_BOUNDS, undefined, true);
      expect(rmB.triangles).toEqual(rmA.triangles);
    }
  });

  it('5. real stepSim + AshtideScene.renderWorld(1) E2E: #05 ricochet (ridgebreaker & ashrain) and #28 guardrail bankshot (ridgebreaker & ashlance) paint exact deflected cyan/violet wake/tracer/sheath onto fxGfx', () => {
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
      fillDeliveryProjScratch: (
        p: Projectile,
        px: number,
        py: number,
        isRedline: boolean,
      ) => DeliveryProjectileSnapshot;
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

    const assertAllFinite = (spy: StrictWebGLSpy, label: string) => {
      expect(spy.strokePathCalls, `${label}: 0 strokePath`).toBe(0);
      for (const t of spy.triangles) {
        expect(
          Number.isFinite(t.x0) &&
            Number.isFinite(t.y0) &&
            Number.isFinite(t.x1) &&
            Number.isFinite(t.y1) &&
            Number.isFinite(t.x2) &&
            Number.isFinite(t.y2),
          `${label}: finite triangle coords`,
        ).toBe(true);
      }
    };

    // 5A. fillDeliveryProjScratch forwards hasWallBounced strictly fail-closed (boolean === true only)
    {
      const sim = createSimState(5280, { turretSpec: DEFAULT_TURRET_SPEC });
      sim.phase = 'combat';
      const scene = createScene(sim);
      const baseProj: Projectile = {
        id: 1001,
        weaponId: 'ridgebreaker',
        delivery: 'pierce_slug',
        x: 270,
        y: 420,
        prevX: 270,
        prevY: 440,
        vx: 0,
        vy: -1350,
        radius: 6,
        damage: 80,
        baseDamage: 80,
        isCrit: false,
        inRedline: false,
        pierceLeft: 6,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 10,
      };
      expect(scene.fillDeliveryProjScratch(baseProj, 270, 420, false).hasWallBounced).toBe(false);
      expect(scene.fillDeliveryProjScratch({ ...baseProj, hasWallBounced: true }, 270, 420, false).hasWallBounced).toBe(
        true,
      );
      expect(
        scene.fillDeliveryProjScratch(
          { ...baseProj, hasWallBounced: 'true' as unknown as boolean },
          270,
          420,
          false,
        ).hasWallBounced,
      ).toBe(false);
    }

    // 5B. Real stepSim #05 ballistics-ricochet-edge on ridgebreaker (pierce_slug) -> bouncedCount >= 1 paints 0x54c6f0 cyan wake
    {
      const sim = createSimState(5281, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ridgebreaker) });
      expect(applyUpgradeCard(sim, 'ballistics-ricochet-edge', ALL_UPGRADE_CARDS)).toBe(true);
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.aimAngle = -Math.PI / 2;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.turret.fireCooldown = 0;
      sim.ashers.length = 0;
      sim.ashers.push(makeTargetAsher(8101, 270, 560));
      sim.ashers.push(makeTargetAsher(8102, 330, 540));

      const scene = createScene(sim, false, 0);
      let sawDeflected = false;
      for (let step = 0; step < 30; step += 1) {
        stepSim(sim, { aimX: 270, aimY: 100, holdFire: step === 0 });
        const bounced = sim.projectiles.find((p) => p.delivery === 'pierce_slug' && p.bouncedCount >= 1);
        if (!bounced) continue;
        sawDeflected = true;
        sim.projectiles = [bounced];
        scene.worldGfx = new StrictWebGLSpy();
        scene.fxGfx = new StrictWebGLSpy();
        scene.renderWorld(1);
        assertAllFinite(scene.fxGfx, '#05 ridgebreaker');
        const wakeTri = scene.fxGfx.triangles.find((t) => t.color === PIERCE_BOUNCED_WAKE_STEADY_HEX);
        expect(wakeTri, '#05 ridgebreaker bounced slug paints 0x54c6f0 cyan wake onto fxGfx').toBeDefined();
        break;
      }
      expect(sawDeflected, 'real stepSim #05 ridgebreaker produced bouncedCount >= 1').toBe(true);
    }

    // 5C. Real stepSim #05 ballistics-ricochet-edge on ashrain (rapid_stream) -> bouncedCount >= 1 paints scene cyan tracer (0x68c4e4 / 0x7dd3fc)
    {
      const sim = createSimState(5282, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashrain) });
      expect(applyUpgradeCard(sim, 'ballistics-ricochet-edge', ALL_UPGRADE_CARDS)).toBe(true);
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.aimAngle = -Math.PI / 2;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.turret.fireCooldown = 0;
      sim.ashers.length = 0;
      sim.ashers.push(makeTargetAsher(8201, 270, 580));
      sim.ashers.push(makeTargetAsher(8202, 326, 565));

      const scene = createScene(sim, false, 0);
      let sawDeflected = false;
      for (let step = 0; step < 30; step += 1) {
        stepSim(sim, { aimX: 270, aimY: 100, holdFire: step === 0 });
        const bounced = sim.projectiles.find(
          (p) => (p.delivery === undefined || p.delivery === 'rapid_stream') && p.bouncedCount >= 1,
        );
        if (!bounced) continue;
        sawDeflected = true;
        sim.projectiles = [bounced];
        scene.worldGfx = new StrictWebGLSpy();
        scene.fxGfx = new StrictWebGLSpy();
        scene.renderWorld(1);
        assertAllFinite(scene.fxGfx, '#05 ashrain');
        expect(
          scene.fxGfx.triangles.some((t) => t.color === SCENE_RAPID_BOUNCED_OUTER_STEADY_HEX),
          '#05 ashrain bounced bolt paints 0x68c4e4 cyan outer tracer onto fxGfx',
        ).toBe(true);
        expect(
          scene.fxGfx.triangles.some((t) => t.color === SCENE_RAPID_BOUNCED_CORE_STEADY_HEX),
          '#05 ashrain bounced bolt paints 0x7dd3fc cyan core onto fxGfx',
        ).toBe(true);
        break;
      }
      expect(sawDeflected, 'real stepSim #05 ashrain produced bouncedCount >= 1').toBe(true);
    }

    // 5D. Real stepSim #28 ballistics-guardrail-bankshot on ridgebreaker (pierce_slug) -> hasWallBounced === true paints 0x54c6f0 / 0x7ee0fc cyan wake
    {
      const sim = createSimState(5283, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ridgebreaker) });
      expect(applyUpgradeCard(sim, 'ballistics-guardrail-bankshot', ALL_UPGRADE_CARDS)).toBe(true);
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.turret.fireCooldown = 0;
      sim.ashers.length = 0;

      const scene = createScene(sim, false, 0);
      let sawWallBanked = false;
      for (let step = 0; step < 40; step += 1) {
        stepSim(sim, { aimX: 20, aimY: 660, holdFire: step === 0 });
        const banked = sim.projectiles.find((p) => p.delivery === 'pierce_slug' && p.hasWallBounced === true);
        if (!banked) continue;
        sawWallBanked = true;
        expect(banked.bouncedCount, '#28 wall-bankshot leaves bouncedCount=0 and relies on hasWallBounced=true').toBe(0);
        sim.projectiles = [banked];

        scene.accessibility = { ...scene.accessibility, flashEnabled: false, flashIntensity: 0 };
        scene.worldGfx = new StrictWebGLSpy();
        scene.fxGfx = new StrictWebGLSpy();
        scene.renderWorld(1);
        assertAllFinite(scene.fxGfx, '#28 ridgebreaker Flash-OFF');
        expect(
          scene.fxGfx.triangles.some((t) => t.color === PIERCE_BOUNCED_WAKE_STEADY_HEX),
          '#28 ridgebreaker wall-banked slug paints 0x54c6f0 cyan wake (Flash-OFF)',
        ).toBe(true);

        scene.accessibility = { ...scene.accessibility, flashEnabled: true, flashIntensity: 1 };
        scene.worldGfx = new StrictWebGLSpy();
        scene.fxGfx = new StrictWebGLSpy();
        scene.renderWorld(1);
        assertAllFinite(scene.fxGfx, '#28 ridgebreaker Flash-ON');
        expect(
          scene.fxGfx.triangles.some(
            (t) =>
              t.color === PIERCE_BOUNCED_WAKE_FLASH_HEX || t.color === PIERCE_BOUNCED_WAKE_REDLINE_FLASH_HEX,
          ),
          '#28 ridgebreaker wall-banked slug paints electric-cyan Flash-ON wake',
        ).toBe(true);
        break;
      }
      expect(sawWallBanked, 'real stepSim #28 ridgebreaker produced wall-banked hasWallBounced=true').toBe(true);
    }

    // 5E. Real stepSim #28 ballistics-guardrail-bankshot on ashlance (escalating_lance) -> hasWallBounced === true paints electric-violet sheath & chevrons
    {
      const sim = createSimState(5284, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashlance) });
      expect(applyUpgradeCard(sim, 'ballistics-guardrail-bankshot', ALL_UPGRADE_CARDS)).toBe(true);
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.turret.fireCooldown = 0;
      sim.ashers.length = 0;

      const scene = createScene(sim, false, 0);
      let sawWallBanked = false;
      for (let step = 0; step < 40; step += 1) {
        stepSim(sim, { aimX: 520, aimY: 660, holdFire: step === 0 });
        const banked = sim.projectiles.find((p) => p.delivery === 'escalating_lance' && p.hasWallBounced === true);
        if (!banked) continue;
        sawWallBanked = true;
        expect(banked.bouncedCount).toBe(0);
        expect(banked.piercedCount).toBe(0);
        banked.inRedline = false;
        sim.projectiles = [banked];

        scene.accessibility = { ...scene.accessibility, flashEnabled: false, flashIntensity: 0 };
        scene.worldGfx = new StrictWebGLSpy();
        scene.fxGfx = new StrictWebGLSpy();
        scene.renderWorld(1);
        assertAllFinite(scene.fxGfx, '#28 ashlance Flash-OFF');
        expect(
          scene.fxGfx.triangles.some((t) => t.color === LANCE_BOUNCED_VIOLET_STEADY_HEX),
          '#28 ashlance wall-banked lance paints 0xe8a6fe electric-violet sheath/chevrons (Flash-OFF)',
        ).toBe(true);

        scene.accessibility = { ...scene.accessibility, flashEnabled: true, flashIntensity: 1 };
        scene.worldGfx = new StrictWebGLSpy();
        scene.fxGfx = new StrictWebGLSpy();
        scene.renderWorld(1);
        assertAllFinite(scene.fxGfx, '#28 ashlance Flash-ON');
        expect(
          scene.fxGfx.triangles.some((t) => t.color === LANCE_BOUNCED_VIOLET_FLASH_HEX),
          '#28 ashlance wall-banked lance paints 0xfeb2fe electric-violet sheath/chevrons (Flash-ON)',
        ).toBe(true);
        break;
      }
      expect(sawWallBanked, 'real stepSim #28 ashlance produced wall-banked hasWallBounced=true').toBe(true);
    }

    // 5F. Live AshtideScene rapid_stream fast-batch parity:
    // hasWallBounced === true (with bouncedCount === 0) MUST paint deflected cyan outer/core (0x68c4e4/0x7dd3fc),
    // NOT plain amber 0xfbbf24; fractional bouncedCount=0.5 with hasWallBounced=false MUST fail closed to amber!
    {
      const sim = createSimState(5285, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashrain) });
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.turret.fireCooldown = 0;
      sim.ashers.length = 0;
      stepSim(sim, { aimX: 270, aimY: 500, holdFire: true });
      const bolt = sim.projectiles.find((p) => p.delivery === 'rapid_stream');
      expect(bolt, 'real stepSim ashrain spawned rapid_stream bolt').toBeDefined();
      bolt!.x = 270;
      bolt!.y = 500;
      bolt!.prevX = 270;
      bolt!.prevY = 516;
      bolt!.vx = 420;
      bolt!.vy = -780;
      bolt!.inRedline = false;
      bolt!.bouncedCount = 0;
      bolt!.hasWallBounced = true;
      sim.projectiles = [bolt!];

      const scene = createScene(sim, false, 0);
      scene.accessibility = { ...scene.accessibility, flashEnabled: false, flashIntensity: 0 };
      scene.worldGfx = new StrictWebGLSpy();
      scene.fxGfx = new StrictWebGLSpy();
      scene.renderWorld(1);
      assertAllFinite(scene.fxGfx, 'rapid_stream hasWallBounced Flash-OFF');
      expect(
        scene.fxGfx.triangles.some((t) => t.color === 0x68c4e4),
        'live rapid_stream fast-batch hasWallBounced=true paints 0x68c4e4 deflected cyan outer sheath (Flash-OFF)',
      ).toBe(true);
      expect(
        scene.fxGfx.triangles.some((t) => t.color === 0xfbbf24),
        'live rapid_stream fast-batch hasWallBounced=true emits 0 unbounced amber 0xfbbf24',
      ).toBe(false);

      scene.accessibility = { ...scene.accessibility, flashEnabled: true, flashIntensity: 1 };
      scene.worldGfx = new StrictWebGLSpy();
      scene.fxGfx = new StrictWebGLSpy();
      scene.renderWorld(1);
      assertAllFinite(scene.fxGfx, 'rapid_stream hasWallBounced Flash-ON');
      expect(
        scene.fxGfx.triangles.some((t) => t.color === 0x7dd3fc),
        'live rapid_stream fast-batch hasWallBounced=true paints 0x7dd3fc deflected cyan outer sheath (Flash-ON)',
      ).toBe(true);

      // Fractional bouncedCount=0.5 without wall bounce MUST fail closed to normal unbounced amber
      bolt!.hasWallBounced = false;
      bolt!.bouncedCount = 0.5;
      scene.accessibility = { ...scene.accessibility, flashEnabled: false, flashIntensity: 0 };
      scene.worldGfx = new StrictWebGLSpy();
      scene.fxGfx = new StrictWebGLSpy();
      scene.renderWorld(1);
      expect(
        scene.fxGfx.triangles.some((t) => t.color === 0xfbbf24),
        'rapid_stream fast-batch bouncedCount=0.5 fails closed to normal unbounced amber 0xfbbf24',
      ).toBe(true);
      expect(
        scene.fxGfx.triangles.some((t) => t.color === 0x68c4e4),
        'rapid_stream fast-batch bouncedCount=0.5 does NOT trigger deflected cyan',
      ).toBe(false);

      // [Audit R50-3 P2] Muzzle-clearance projection guard parity between fillDeliveryProjScratch & rapid_stream fast-batch:
      // #28 wall-banked (bouncedCount=0, hasWallBounced=true) inside near-barrel band MUST skip forward projection & tail clamp!
      const nearSlug: Projectile = {
        id: 92891,
        x: 270,
        y: 860 - 36,
        prevX: 270,
        prevY: 860 - 20,
        vx: 0,
        vy: -920,
        radius: 5,
        damage: 45,
        baseDamage: 45,
        isCrit: false,
        inRedline: false,
        delivery: 'pierce_slug',
        weaponId: 'ridgebreaker',
        pierceLeft: 1,
        piercedCount: 0,
        bouncedCount: 0,
        bouncesLeft: 0,
        hitIds: [],
        hasWallBounced: true,
        traveledDist: 420,
        maxRange: 900,
        lifeTicks: 30,
      };
      const snapBanked = scene.fillDeliveryProjScratch(nearSlug, nearSlug.x, nearSlug.y, false);
      expect(snapBanked.y, 'R50-3 fillDeliveryProjScratch skips muzzle projection when hasWallBounced=true').toBe(860 - 36);
      expect(snapBanked.muzzleTailClampDist, 'R50-3 fillDeliveryProjScratch skips tail clamp when hasWallBounced=true').toBeUndefined();

      // Unbanked normal birth slug (bouncedCount=0, hasWallBounced=false) still receives muzzle-clearance projection & tail clamp
      const snapNormal = scene.fillDeliveryProjScratch({ ...nearSlug, hasWallBounced: false }, nearSlug.x, nearSlug.y, false);
      expect(snapNormal.y, 'R50-3 normal birth slug still projects forward past muzzle').toBeLessThan(860 - 36);
      expect(snapNormal.muzzleTailClampDist, 'R50-3 normal birth slug still gets muzzleTailClampDist').toBeDefined();
    }
  });
});
