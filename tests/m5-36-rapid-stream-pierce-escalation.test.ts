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

function quadAxialAndWidth(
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
    setScale() {
      return this;
    },
    setStyle() {
      return this;
    },
  };
}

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

function createScene(sim: SimState, flashEnabled = false, flashIntensity = 0): SceneAccess {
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
}

function triKey(t: RecordedTri): string {
  return `${t.color}|${t.alpha.toFixed(6)}|${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)},${t.x2.toFixed(3)},${t.y2.toFixed(3)}`;
}

function renderSceneProjTris(scene: SceneAccess, projs: readonly Projectile[]): readonly RecordedTri[] {
  const saved = scene.sim.projectiles;
  scene.sim.projectiles = [];
  scene.worldGfx = new StrictWebGLSpy();
  scene.fxGfx = new StrictWebGLSpy();
  scene.renderWorld(1);
  const baseTris = scene.fxGfx.triangles.slice();

  scene.sim.projectiles = projs.slice();
  scene.worldGfx = new StrictWebGLSpy();
  scene.fxGfx = new StrictWebGLSpy();
  scene.renderWorld(1);
  scene.sim.projectiles = saved;
  expect(scene.fxGfx.strokePathCalls).toBe(0);
  const fullTris = scene.fxGfx.triangles;

  let prefix = 0;
  while (
    prefix < baseTris.length &&
    prefix < fullTris.length &&
    triKey(baseTris[prefix]!) === triKey(fullTris[prefix]!)
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < baseTris.length - prefix &&
    suffix < fullTris.length - prefix &&
    triKey(baseTris[baseTris.length - 1 - suffix]!) === triKey(fullTris[fullTris.length - 1 - suffix]!)
  ) {
    suffix += 1;
  }
  return fullTris.slice(prefix, fullTris.length - suffix);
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

const DARK_BACKING_HEX = 0x0d1015;
const UNDERLAY_BASE_HEX = 0x4a525d;
const CLIP_BOUNDS: TurretClipBounds = { minX: 50, maxX: 490, minY: 40, maxY: 906 };
const TIGHT_CLIP: TurretClipBounds = { minX: 258, maxX: 282, minY: 424, maxY: 468 };
const PX = 270;
const PY = 440;

// M5-36 locked tier-3 peak thermal endpoints (channel-wise monotonic steady <= flash & base <= peak, maxCh <= 0xfe)
const RAPID_PIERCE_OUTER_STEADY_HEX = 0xfeca66;
const RAPID_PIERCE_OUTER_FLASH_HEX = 0xfee68a;
const RAPID_PIERCE_OUTER_REDLINE_STEADY_HEX = 0xfeca64;
const RAPID_PIERCE_OUTER_REDLINE_FLASH_HEX = 0xfef294;
const RAPID_BOUNCED_PIERCE_OUTER_STEADY_HEX = 0x76dcf8;
const RAPID_BOUNCED_PIERCE_OUTER_FLASH_HEX = 0xa2ecfe;
const RAPID_BOUNCED_PIERCE_OUTER_REDLINE_STEADY_HEX = 0x8ae6fc;
const RAPID_BOUNCED_PIERCE_OUTER_REDLINE_FLASH_HEX = 0xb8f4fe;

function makeRapidSnap(overrides: Partial<DeliveryProjectileSnapshot> = {}): DeliveryProjectileSnapshot {
  return {
    x: PX,
    y: PY,
    vx: 0,
    vy: -1050,
    radius: 4.5,
    delivery: 'rapid_stream',
    weaponId: 'ashrain',
    inRedline: false,
    isCrit: false,
    ...overrides,
  };
}

function makeSceneRapidProj(overrides: Partial<Projectile> = {}): Projectile {
  return {
    id: 36001,
    weaponId: 'ashrain',
    delivery: 'rapid_stream',
    x: 270,
    y: 440,
    prevX: 270,
    prevY: 456,
    vx: 0,
    vy: -1050,
    radius: 4.5,
    damage: 18,
    baseDamage: 18,
    isCrit: false,
    inRedline: false,
    pierceLeft: 4,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hasWallBounced: false,
    hitIds: [],
    lifeTicks: 40,
    traveledDist: 420,
    maxRange: 860,
    ...overrides,
  };
}

describe('[M5-36] rapid_stream (ashrain) Live Multi-Pierce (piercedCount 1..3+) Thermal Bolt Escalation', () => {
  it('1. guarantees 100% bit-exact backward compatibility & fail-closed guards across drawDeliveryProjectile and AshtideScene for non-pierced/corrupted piercedCount, leaves deployable shots untouched, and keeps all other 5 deliveries untouched', () => {
    const nonPiercedValues: ReadonlyArray<unknown> = [
      undefined,
      0,
      0.5,
      0.9,
      0.99,
      0.9999999,
      -1,
      -99,
      -1e308,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '1',
      '3',
      true,
      false,
      null,
      {},
    ];

    // 1A. drawDeliveryProjectile('rapid_stream') bit-exact across normal, redline, crit, deflected, headings, clamps, Flash-OFF/ON
    const headings: ReadonlyArray<readonly [string, number, number]> = [
      ['vertical', 0, -1050],
      ['oblique', 360, -980],
    ];
    for (const [hLabel, vx, vy] of headings) {
      for (const inRedline of [false, true] as const) {
        for (const isCrit of [false, true] as const) {
          for (const deflected of [
            ['unbounced', {}],
            ['ricochet', { bouncedCount: 1 }],
            ['wall-bank', { hasWallBounced: true }],
          ] as const) {
            const [dLabel, dPatch] = deflected;
            for (const [fLabel, fv, fi] of [
              ['Flash-OFF', false, 0],
              ['Flash-ON', true, 1],
            ] as const) {
              const baseProj = makeRapidSnap({ vx, vy, inRedline, isCrit, ...dPatch });
              const baseSpy = new StrictWebGLSpy();
              drawDeliveryProjectile(baseSpy, baseProj, fv, fi, 250);
              expect(baseSpy.triangles.length).toBe(6);
              expect(baseSpy.fillStyles.length).toBe(3);
              expect(baseSpy.forbiddenCalls).toEqual([]);

              for (const rawVal of nonPiercedValues) {
                const spy = new StrictWebGLSpy();
                drawDeliveryProjectile(
                  spy,
                  { ...baseProj, piercedCount: rawVal as number },
                  fv,
                  fi,
                  250,
                );
                expect(
                  spy.triangles,
                  `TV ${hLabel} red=${inRedline} crit=${isCrit} ${dLabel} ${fLabel} pierced=${String(rawVal)} bit-exact`,
                ).toEqual(baseSpy.triangles);
                expect(spy.fillStyles).toEqual(baseSpy.fillStyles);
              }
            }
          }
        }
      }
    }

    // 1B. AshtideScene live batched rapid_stream bit-exact at tier 0 & corrupted values + deployable shots 100% untouched even at piercedCount=1..99
    {
      const sim = createSimState(53601, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashrain) });
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.aimAngle = -Math.PI / 2;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.ashers.length = 0;

      const scene = createScene(sim, false, 0);
      for (const [mLabel, patch] of [
        ['normal', { inRedline: false, isCrit: false, bouncedCount: 0, hasWallBounced: false }],
        ['redline', { inRedline: true, isCrit: false, bouncedCount: 0, hasWallBounced: false }],
        ['crit', { inRedline: false, isCrit: true, bouncedCount: 0, hasWallBounced: false }],
        ['bounced', { inRedline: false, isCrit: false, bouncedCount: 1, hasWallBounced: false }],
        ['wall-bank', { inRedline: false, isCrit: false, bouncedCount: 0, hasWallBounced: true }],
      ] as const) {
        for (const [fLabel, fv, fi] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          scene.accessibility = { ...scene.accessibility, flashEnabled: fv, flashIntensity: fi };
          const baseP = makeSceneRapidProj({ ...patch, piercedCount: 0 });
          sim.projectiles = [baseP];
          scene.worldGfx = new StrictWebGLSpy();
          scene.fxGfx = new StrictWebGLSpy();
          scene.renderWorld(1);
          const baseTris = scene.fxGfx.triangles.slice();
          const baseStyles = scene.fxGfx.fillStyles.slice();
          expect(baseTris.length).toBeGreaterThanOrEqual(6);

          for (const rawVal of nonPiercedValues) {
            sim.projectiles = [makeSceneRapidProj({ ...patch, piercedCount: rawVal as number })];
            scene.worldGfx = new StrictWebGLSpy();
            scene.fxGfx = new StrictWebGLSpy();
            scene.renderWorld(1);
            expect(
              scene.fxGfx.triangles,
              `Scene ${mLabel} ${fLabel} pierced=${String(rawVal)} bit-exact`,
            ).toEqual(baseTris);
            expect(scene.fxGfx.fillStyles).toEqual(baseStyles);
          }
        }
      }

      // Deployable rapid_stream shots stay 100% bit-exact even when piercedCount is 1, 2, 3, or 99
      for (const [fLabel, fv, fi] of [
        ['Flash-OFF', false, 0],
        ['Flash-ON', true, 1],
      ] as const) {
        scene.accessibility = { ...scene.accessibility, flashEnabled: fv, flashIntensity: fi };
        sim.projectiles = [makeSceneRapidProj({ isDeployableShot: true, piercedCount: 0 })];
        scene.worldGfx = new StrictWebGLSpy();
        scene.fxGfx = new StrictWebGLSpy();
        scene.renderWorld(1);
        const depBaseTris = scene.fxGfx.triangles.slice();
        for (const pCount of [1, 2, 3, 99] as const) {
          sim.projectiles = [makeSceneRapidProj({ isDeployableShot: true, piercedCount: pCount })];
          scene.worldGfx = new StrictWebGLSpy();
          scene.fxGfx = new StrictWebGLSpy();
          scene.renderWorld(1);
          expect(
            scene.fxGfx.triangles,
            `Scene deployable ${fLabel} piercedCount=${pCount} 100% untouched`,
          ).toEqual(depBaseTris);
        }
      }
    }

    // 1C. All other 5 deliveries remain 100% untouched at baseline piercedCount=0, and breach_scatter / delayed_mortar ignore piercedCount=3
    const otherSamples: ReadonlyArray<{ readonly label: string; readonly proj: DeliveryProjectileSnapshot; readonly ignoresPierce: boolean }> = [
      {
        label: 'pierce_slug',
        proj: { x: PX, y: PY, vx: 0, vy: -1350, radius: 6, delivery: 'pierce_slug', weaponId: 'ridgebreaker', piercedCount: 0 },
        ignoresPierce: false,
      },
      {
        label: 'breach_scatter',
        proj: { x: PX, y: PY, vx: 0, vy: -980, radius: 5.5, delivery: 'breach_scatter', weaponId: 'mawbore', piercedCount: 0 },
        ignoresPierce: true,
      },
      {
        label: 'escalating_lance',
        proj: { x: PX, y: PY, vx: 0, vy: -1150, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', piercedCount: 0 },
        ignoresPierce: false,
      },
      {
        label: 'delayed_mortar',
        proj: { x: PX, y: PY, vx: 0, vy: -640, radius: 7, delivery: 'delayed_mortar', weaponId: 'cinderlob', targetX: PX, targetY: 260, blastRadius: 67, fuseProgress: 0.45, piercedCount: 0 },
        ignoresPierce: true,
      },
      {
        label: 'returning_blade',
        proj: { x: PX, y: PY, vx: 0, vy: -760, radius: 8, delivery: 'returning_blade', weaponId: 'tidereel', bladePhase: 'outbound', piercedCount: 0 },
        ignoresPierce: false,
      },
    ];
    for (const { label, proj, ignoresPierce } of otherSamples) {
      const baseSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(baseSpy, proj, true, 1, 250);
      expect(baseSpy.triangles.length, `${label} renders baseline`).toBeGreaterThan(0);
      if (ignoresPierce) {
        const p3Spy = new StrictWebGLSpy();
        drawDeliveryProjectile(p3Spy, { ...proj, piercedCount: 3 }, true, 1, 250);
        expect(p3Spy.triangles, `${label} ignores piercedCount=3`).toEqual(baseSpy.triangles);
      }
    }
  });

  it('2. strictly escalates tail length (+4/+8/+12px), outerW (+0.4/+0.8/+1.2px), coreW (+0.25/+0.5/+0.75px), thermal color luminance & dRGB across tier 0 < 1 < 2 < 3 (1.9->1, 2.7->2, plateau 3===4===99===MAX_VALUE) in BOTH drawDeliveryProjectile and AshtideScene, preserves M5-28 deflected dRGB >= 90, and executes 0 extra tris/trig/fillStyle/GC', () => {
    // 2A. drawDeliveryProjectile('rapid_stream') exact geometry, color ramp, monotonicity, plateau, and M5-28 deflected dRGB >= 90
    for (const inRedline of [false, true] as const) {
      for (const isCrit of [false, true] as const) {
        for (const isDeflected of [false, true] as const) {
          for (const [fLabel, fv, fi] of [
            ['Flash-OFF', false, 0],
            ['Flash-ON', true, 1],
          ] as const) {
            const defPatch = isDeflected ? { bouncedCount: 1 } : {};
            const tailLens: number[] = [];
            const outerWs: number[] = [];
            const coreWs: number[] = [];
            const outerColors: number[] = [];
            const outerAlphas: number[] = [];
            const lumsF: number[] = [];
            const lums8: number[] = [];

            for (const tier of [0, 1, 2, 3] as const) {
              const spy = new StrictWebGLSpy();
              drawDeliveryProjectile(
                spy,
                makeRapidSnap({ inRedline, isCrit, ...defPatch, piercedCount: tier }),
                fv,
                fi,
                250,
              );
              // Exact 6 triangles (2 backing + 2 outer + 2 core) & exact 3 fillStyles (0 extra tris, 0 extra fillStyle)
              expect(spy.triangles.length, `TV red=${inRedline} crit=${isCrit} def=${isDeflected} t${tier} exact 6 tris`).toBe(6);
              expect(spy.fillStyles.length, `TV red=${inRedline} crit=${isCrit} def=${isDeflected} t${tier} exact 3 fillStyles`).toBe(3);
              expect(spy.strokePathCalls).toBe(0);
              expect(spy.forbiddenCalls).toEqual([]);

              const bkTris = spy.triangles.slice(0, 2);
              const outerTris = spy.triangles.slice(2, 4);
              const coreTris = spy.triangles.slice(4, 6);
              expect(bkTris.every((t) => t.color === DARK_BACKING_HEX)).toBe(true);

              const bkGeom = quadAxialAndWidth(bkTris, PX, PY, 0, -1);
              const outerGeom = quadAxialAndWidth(outerTris, PX, PY, 0, -1);
              const coreGeom = quadAxialAndWidth(coreTris, PX, PY, 0, -1);

              const expectedFullTail = (inRedline ? 30 : 22) + (isCrit ? 6 : 0) + tier * 4;
              const expectedOuterW = (inRedline ? 6.2 : 4.4) + tier * 0.4;
              const expectedCoreW = (inRedline ? 3.2 : 2.3) + tier * 0.25;

              expect(-outerGeom.minAx, `TV t${tier} tailLen`).toBeCloseTo(expectedFullTail, 5);
              expect(-bkGeom.minAx, `TV t${tier} backing tailLen`).toBeCloseTo(expectedFullTail, 5);
              expect(-coreGeom.minAx, `TV t${tier} coreTailLen`).toBeCloseTo(expectedFullTail * 0.58, 5);
              expect(outerGeom.width, `TV t${tier} outerW`).toBeCloseTo(expectedOuterW, 5);
              expect(bkGeom.width, `TV t${tier} backingW`).toBeCloseTo(expectedOuterW + 2.0, 5);
              expect(coreGeom.width, `TV t${tier} coreW`).toBeCloseTo(expectedCoreW, 5);

              const outerColor = outerTris[0]!.color;
              const outerAlpha = outerTris[0]!.alpha;
              expect(outerAlpha, `TV t${tier} outerAlpha <= 0.98`).toBeLessThanOrEqual(0.98);
              expect(outerAlpha).toBeLessThan(0.99);
              expect(outerColor).not.toBe(0xffffff);
              const [r, g, b] = unpackRgb(outerColor);
              expect(Math.max(r, g, b), `TV t${tier} maxCh <= 254`).toBeLessThanOrEqual(254);

              if (tier === 3) {
                const expectedPeak = isDeflected
                  ? inRedline
                    ? fv
                      ? RAPID_BOUNCED_PIERCE_OUTER_REDLINE_FLASH_HEX
                      : RAPID_BOUNCED_PIERCE_OUTER_REDLINE_STEADY_HEX
                    : fv
                      ? RAPID_BOUNCED_PIERCE_OUTER_FLASH_HEX
                      : RAPID_BOUNCED_PIERCE_OUTER_STEADY_HEX
                  : inRedline
                    ? fv
                      ? RAPID_PIERCE_OUTER_REDLINE_FLASH_HEX
                      : RAPID_PIERCE_OUTER_REDLINE_STEADY_HEX
                    : fv
                      ? RAPID_PIERCE_OUTER_FLASH_HEX
                      : RAPID_PIERCE_OUTER_STEADY_HEX;
                expect(outerColor, `TV red=${inRedline} def=${isDeflected} ${fLabel} t3 exact hex`).toBe(expectedPeak);
                expect(outerAlpha, `TV t3 ${fLabel} exact alpha`).toBeCloseTo(fv ? 0.98 : 0.9, 6);
              }

              const m = compositeMetrics(outerColor, outerAlpha, 0x333845);
              tailLens.push(-outerGeom.minAx);
              outerWs.push(outerGeom.width);
              coreWs.push(coreGeom.width);
              outerColors.push(outerColor);
              outerAlphas.push(outerAlpha);
              lumsF.push(m.lumFloat);
              lums8.push(m.lum8);
            }

            // Strict tier-over-tier monotonic escalation: 0 < 1 < 2 < 3
            for (let i = 1; i <= 3; i += 1) {
              expect(tailLens[i]! - tailLens[i - 1]!, `TV tailLen step ${i}`).toBeCloseTo(4, 5);
              expect(outerWs[i]! - outerWs[i - 1]!, `TV outerW step ${i}`).toBeCloseTo(0.4, 5);
              expect(coreWs[i]! - coreWs[i - 1]!, `TV coreW step ${i}`).toBeCloseTo(0.25, 5);
              expect(outerAlphas[i]!, `TV outerAlpha[${i}] > [${i - 1}]`).toBeGreaterThan(outerAlphas[i - 1]! + 0.01);
              expect(dRGB(outerColors[i]!, outerColors[i - 1]!), `TV color shift step ${i}`).toBeGreaterThan(5);
              expect(lumsF[i]!, `TV red=${inRedline} def=${isDeflected} ${fLabel} lumF[${i}] > [${i - 1}]`).toBeGreaterThan(
                lumsF[i - 1]! + 1e-3,
              );
              expect(lums8[i]!, `TV red=${inRedline} def=${isDeflected} ${fLabel} lum8[${i}] > [${i - 1}]`).toBeGreaterThan(
                lums8[i - 1]! + 1e-3,
              );
            }

            // Fractional truncation (1.9 -> 1, 2.7 -> 2) and plateau clamping (3 === 3.9 === 4 === 99 === Number.MAX_VALUE)
            const t1 = new StrictWebGLSpy();
            const t1f = new StrictWebGLSpy();
            drawDeliveryProjectile(t1, makeRapidSnap({ inRedline, isCrit, ...defPatch, piercedCount: 1 }), fv, fi, 250);
            drawDeliveryProjectile(t1f, makeRapidSnap({ inRedline, isCrit, ...defPatch, piercedCount: 1.9 }), fv, fi, 250);
            expect(t1f.triangles).toEqual(t1.triangles);

            const t2 = new StrictWebGLSpy();
            const t2f = new StrictWebGLSpy();
            drawDeliveryProjectile(t2, makeRapidSnap({ inRedline, isCrit, ...defPatch, piercedCount: 2 }), fv, fi, 250);
            drawDeliveryProjectile(t2f, makeRapidSnap({ inRedline, isCrit, ...defPatch, piercedCount: 2.7 }), fv, fi, 250);
            expect(t2f.triangles).toEqual(t2.triangles);

            const t3 = new StrictWebGLSpy();
            drawDeliveryProjectile(t3, makeRapidSnap({ inRedline, isCrit, ...defPatch, piercedCount: 3 }), fv, fi, 250);
            for (const hi of [3.9, 4, 99, Number.MAX_VALUE] as const) {
              const spy = new StrictWebGLSpy();
              drawDeliveryProjectile(spy, makeRapidSnap({ inRedline, isCrit, ...defPatch, piercedCount: hi }), fv, fi, 250);
              expect(spy.triangles, `TV piercedCount=${hi} clamps cleanly to tier 3`).toEqual(t3.triangles);
            }
          }
        }

        // M5-28 deflected vs unbounced dRGB >= 90 preserved across ALL tiers 0..3 & Flash states
        for (const [fLabel, fv, fi] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          for (const tier of [0, 1, 2, 3] as const) {
            const unb = new StrictWebGLSpy();
            const def = new StrictWebGLSpy();
            drawDeliveryProjectile(unb, makeRapidSnap({ inRedline, isCrit, piercedCount: tier }), fv, fi, 250);
            drawDeliveryProjectile(
              def,
              makeRapidSnap({ inRedline, isCrit, piercedCount: tier, hasWallBounced: true }),
              fv,
              fi,
              250,
            );
            const unbHex = unb.triangles[2]!.color;
            const defHex = def.triangles[2]!.color;
            expect(
              dRGB(defHex, unbHex),
              `TV M5-28 dRGB >= 90 at red=${inRedline} ${fLabel} t${tier}`,
            ).toBeGreaterThanOrEqual(90);
          }
        }
      }
    }

    // 2B. weaponId-only resolution ('ashrain' without delivery) matches explicit delivery='rapid_stream' bit-identically
    {
      const byDel = new StrictWebGLSpy();
      const byWep = new StrictWebGLSpy();
      drawDeliveryProjectile(byDel, makeRapidSnap({ inRedline: true, isCrit: true, piercedCount: 2 }), true, 1, 250);
      drawDeliveryProjectile(
        byWep,
        { x: PX, y: PY, vx: 0, vy: -1050, radius: 4.5, weaponId: 'ashrain', inRedline: true, isCrit: true, piercedCount: 2 },
        true,
        1,
        250,
      );
      expect(byWep.triangles).toEqual(byDel.triangles);
    }

    // 2C. AshtideScene live batched rapid_stream exact geometric escalation + exact M5-36 color/alpha parity with drawDeliveryProjectile at tiers 1..3 + plateau + M5-28 dRGB >= 90
    {
      const sim = createSimState(53602, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashrain) });
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.aimAngle = -Math.PI / 2;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.ashers.length = 0;

      const scene = createScene(sim, false, 0);
      for (const inRedline of [false, true] as const) {
        for (const isCrit of [false, true] as const) {
          for (const isBounced of [false, true] as const) {
            for (const [fLabel, fv, fi] of [
              ['Flash-OFF', false, 0],
              ['Flash-50%', true, 0.5],
              ['Flash-ON', true, 1],
            ] as const) {
              scene.accessibility = { ...scene.accessibility, flashEnabled: fv, flashIntensity: fi };
              const sceneTailLens: number[] = [];
              const sceneOuterWs: number[] = [];
              const sceneCoreWs: number[] = [];
              const sceneLumsF: number[] = [];
              const sceneLums8: number[] = [];

              for (const tier of [0, 1, 2, 3] as const) {
                const fxTris = renderSceneProjTris(scene, [
                  makeSceneRapidProj({
                    x: PX,
                    y: PY,
                    prevX: PX,
                    prevY: PY + 16,
                    inRedline,
                    isCrit,
                    bouncedCount: isBounced ? 1 : 0,
                    piercedCount: tier,
                  }),
                ]);
                expect(fxTris.length, `Scene red=${inRedline} crit=${isCrit} bnc=${isBounced} t${tier} exact 6 fx tris`).toBe(6);
                const bkTris = fxTris.slice(0, 2);
                const outerTris = fxTris.slice(2, 4);
                const coreTris = fxTris.slice(4, 6);
                expect(bkTris.every((t) => t.color === DARK_BACKING_HEX)).toBe(true);

                const outerGeom = quadAxialAndWidth(outerTris, PX, PY, 0, -1);
                const coreGeom = quadAxialAndWidth(coreTris, PX, PY, 0, -1);

                const baseSceneTail = inRedline
                  ? isCrit
                    ? 42
                    : isBounced
                      ? 36
                      : 34
                  : isCrit
                    ? 30
                    : isBounced
                      ? 28
                      : 22;
                const baseSceneOuterW = inRedline
                  ? isCrit
                    ? 8.6
                    : isBounced
                      ? 7.6
                      : 6.6
                  : isBounced
                    ? isCrit
                      ? 7
                      : 5.5
                    : isCrit
                      ? 6
                      : 4;
                const baseSceneCoreW = inRedline
                  ? isCrit
                    ? 4.6
                    : 3.8
                  : isCrit
                    ? 3.4
                    : isBounced
                      ? 2.8
                      : 2.4;

                expect(-outerGeom.minAx, `Scene t${tier} tailLen`).toBeCloseTo(baseSceneTail + tier * 4, 5);
                expect(outerGeom.width, `Scene t${tier} outerW`).toBeCloseTo(baseSceneOuterW + tier * 0.4, 5);
                expect(coreGeom.width, `Scene t${tier} coreW`).toBeCloseTo(baseSceneCoreW + tier * 0.25, 5);

                // Exact color & alpha parity with drawDeliveryProjectile('rapid_stream') at tiers 1..3
                if (tier >= 1) {
                  const tvSpy = new StrictWebGLSpy();
                  drawDeliveryProjectile(
                    tvSpy,
                    makeRapidSnap({
                      inRedline,
                      isCrit,
                      bouncedCount: isBounced ? 1 : 0,
                      piercedCount: tier,
                    }),
                    fv,
                    fi,
                    250,
                  );
                  expect(
                    outerTris[0]!.color,
                    `Scene vs TV color parity red=${inRedline} bnc=${isBounced} ${fLabel} t${tier}`,
                  ).toBe(tvSpy.triangles[2]!.color);
                  expect(
                    outerTris[0]!.alpha,
                    `Scene vs TV alpha parity red=${inRedline} bnc=${isBounced} ${fLabel} t${tier}`,
                  ).toBeCloseTo(tvSpy.triangles[2]!.alpha, 6);
                }

                const m = compositeMetrics(outerTris[0]!.color, outerTris[0]!.alpha, 0x333845);
                sceneTailLens.push(-outerGeom.minAx);
                sceneOuterWs.push(outerGeom.width);
                sceneCoreWs.push(coreGeom.width);
                sceneLumsF.push(m.lumFloat);
                sceneLums8.push(m.lum8);
              }

              for (let i = 1; i <= 3; i += 1) {
                expect(sceneTailLens[i]! - sceneTailLens[i - 1]!).toBeCloseTo(4, 5);
                expect(sceneOuterWs[i]! - sceneOuterWs[i - 1]!).toBeCloseTo(0.4, 5);
                expect(sceneCoreWs[i]! - sceneCoreWs[i - 1]!).toBeCloseTo(0.25, 5);
                expect(
                  sceneLumsF[i]!,
                  `Scene red=${inRedline} bnc=${isBounced} ${fLabel} lumF[${i}] > [${i - 1}]`,
                ).toBeGreaterThan(sceneLumsF[i - 1]! + 1e-3);
                expect(
                  sceneLums8[i]!,
                  `Scene red=${inRedline} bnc=${isBounced} ${fLabel} lum8[${i}] > [${i - 1}]`,
                ).toBeGreaterThan(sceneLums8[i - 1]! + 1e-3);
              }

              // Fractional truncation (1.9 -> 1) & tier-3 plateau (3 === 4 === 99 === Number.MAX_VALUE) in AshtideScene
              sim.projectiles = [makeSceneRapidProj({ x: PX, y: PY, prevX: PX, prevY: PY + 16, inRedline, isCrit, bouncedCount: isBounced ? 1 : 0, piercedCount: 1 })];
              scene.fxGfx = new StrictWebGLSpy();
              scene.renderWorld(1);
              const sT1 = scene.fxGfx.triangles.slice();
              sim.projectiles = [makeSceneRapidProj({ x: PX, y: PY, prevX: PX, prevY: PY + 16, inRedline, isCrit, bouncedCount: isBounced ? 1 : 0, piercedCount: 1.9 })];
              scene.fxGfx = new StrictWebGLSpy();
              scene.renderWorld(1);
              expect(scene.fxGfx.triangles).toEqual(sT1);

              sim.projectiles = [makeSceneRapidProj({ x: PX, y: PY, prevX: PX, prevY: PY + 16, inRedline, isCrit, bouncedCount: isBounced ? 1 : 0, piercedCount: 3 })];
              scene.fxGfx = new StrictWebGLSpy();
              scene.renderWorld(1);
              const sT3 = scene.fxGfx.triangles.slice();
              for (const hi of [4, 99, Number.MAX_VALUE] as const) {
                sim.projectiles = [makeSceneRapidProj({ x: PX, y: PY, prevX: PX, prevY: PY + 16, inRedline, isCrit, bouncedCount: isBounced ? 1 : 0, piercedCount: hi })];
                scene.fxGfx = new StrictWebGLSpy();
                scene.renderWorld(1);
                expect(scene.fxGfx.triangles, `Scene piercedCount=${hi} === tier 3`).toEqual(sT3);
              }
            }
          }
        }
      }
      // M5-28 deflected vs unbounced dRGB >= 90 preserved in AshtideScene across tiers 0..3 & Flash states
      for (const inRedline of [false, true] as const) {
        for (const [fLabel, fv, fi] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          scene.accessibility = { ...scene.accessibility, flashEnabled: fv, flashIntensity: fi };
          for (const tier of [0, 1, 2, 3] as const) {
            const unbTris = renderSceneProjTris(scene, [
              makeSceneRapidProj({ x: PX, y: PY, prevX: PX, prevY: PY + 16, inRedline, bouncedCount: 0, hasWallBounced: false, piercedCount: tier }),
            ]);
            const defTris = renderSceneProjTris(scene, [
              makeSceneRapidProj({ x: PX, y: PY, prevX: PX, prevY: PY + 16, inRedline, bouncedCount: 0, hasWallBounced: true, piercedCount: tier }),
            ]);
            expect(
              dRGB(defTris[2]!.color, unbTris[2]!.color),
              `Scene M5-28 dRGB >= 90 at red=${inRedline} ${fLabel} t${tier}`,
            ).toBeGreaterThanOrEqual(90);
          }
        }
      }
    }

    // 2D. Zero extra trig calls across all pierced tiers & modes
    {
      const cosSpy = vi.spyOn(Math, 'cos');
      const sinSpy = vi.spyOn(Math, 'sin');
      const tanSpy = vi.spyOn(Math, 'tan');
      const atan2Spy = vi.spyOn(Math, 'atan2');
      for (const tier of [0, 1, 2, 3] as const) {
        for (const inRedline of [false, true] as const) {
          for (const isDeflected of [false, true] as const) {
            drawDeliveryProjectile(
              new StrictWebGLSpy(),
              makeRapidSnap({ vx: 280, vy: -960, inRedline, bouncedCount: isDeflected ? 1 : 0, piercedCount: tier }),
              true,
              1,
              250,
            );
          }
        }
      }
      expect(
        cosSpy.mock.calls.length + sinSpy.mock.calls.length + tanSpy.mock.calls.length + atan2Spy.mock.calls.length,
        'rapid_stream multi-pierce executes 0 trig calls',
      ).toBe(0);
      cosSpy.mockRestore();
      sinSpy.mockRestore();
      tanSpy.mockRestore();
      atan2Spy.mockRestore();
    }

    // 2E. Zero GC static source audit of case 'rapid_stream'
    {
      const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
      const drawStart = src.indexOf('export function drawDeliveryProjectile');
      const rapidStart = src.indexOf("case 'rapid_stream':", drawStart);
      const pierceStart = src.indexOf("case 'pierce_slug':", rapidStart);
      expect(rapidStart).toBeGreaterThan(drawStart);
      expect(pierceStart).toBeGreaterThan(rapidStart);
      const rapidCode = src.slice(rapidStart, pierceStart).replace(/\/\/[^\n]*/g, '');
      expect(rapidCode).not.toMatch(/\bnew\s+[A-Z]/);
      expect(rapidCode).not.toMatch(/\[\s*[^\]]*\]/);
    }
  });

  it('3. enforces WCAG 1.4.11 >= 3.05:1 (float & 8-bit), 101-step Flash monotonicity (0 float & 0 8-bit inversions, smooth 0%->1% dL < 0.02), and audit-r22 underlay CR >= 3.0 across piercedCount=1..3 x normal/redline/deflected over all 5 bare asphalt tones & 1x/2x Bulwark peak/trough', () => {
    const surfaces = [0x25282f, 0x2c303a, 0x333845, 0x3b404d, 0x464b56] as const;
    const bulwarkBases = [0x25282f, 0x333845, 0x464b56] as const;
    const auraScratch = createBulwarkAuraToneScratch();

    const probeList: Array<{ readonly label: string; readonly proj: DeliveryProjectileSnapshot }> = [];
    for (const tier of [1, 2, 3] as const) {
      for (const [mLabel, patch] of [
        ['normal', { inRedline: false, bouncedCount: 0 }],
        ['redline', { inRedline: true, bouncedCount: 0 }],
        ['def_normal', { inRedline: false, bouncedCount: 1 }],
        ['def_redline', { inRedline: true, hasWallBounced: true }],
      ] as const) {
        probeList.push({
          label: `rapid:t${tier}:${mLabel}`,
          proj: makeRapidSnap({ ...patch, piercedCount: tier }),
        });
      }
    }

    for (const { label, proj } of probeList) {
      // 3A. 101-step Flash sweep over all 5 bare asphalt tones + audit-r22 underlay CR >= 3.0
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
          expect(m.crFloat, `${label} @${step}% over 0x${bg.toString(16)} float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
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

      // 3B. 1x & 2x Bulwark aura at exact peak (185.19ms) and trough (555.56ms) across all 101 Flash steps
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

    // 3C. AshtideScene 101-step Flash monotonicity & WCAG >= 3.05:1 parity on piercedCount=1..3
    {
      const sim = createSimState(53603, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashrain) });
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.aimAngle = -Math.PI / 2;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.ashers.length = 0;
      const scene = createScene(sim, false, 0);

      for (const tier of [1, 3] as const) {
        for (const [mLabel, patch] of [
          ['normal', { inRedline: false, bouncedCount: 0 }],
          ['redline', { inRedline: true, bouncedCount: 0 }],
          ['deflected', { inRedline: true, hasWallBounced: true }],
        ] as const) {
          const proj = makeSceneRapidProj({ x: PX, y: PY, prevX: PX, prevY: PY + 16, ...patch, piercedCount: tier });
          let prevF = -1;
          let prev8 = -1;
          for (let step = 0; step <= 100; step += 1) {
            scene.accessibility = { ...scene.accessibility, flashEnabled: step > 0, flashIntensity: step / 100 };
            const projTris = renderSceneProjTris(scene, [proj]);
            const outerTri = projTris[2]!;
            const m = compositeMetrics(outerTri.color, outerTri.alpha, 0x464b56);
            expect(m.crFloat, `Scene t${tier}:${mLabel} @${step}% CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
            expect(m.cr8, `Scene t${tier}:${mLabel} @${step}% 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
            if (step === 1) {
              expect(Math.abs(m.lumFloat - prevF), `Scene t${tier}:${mLabel} 0%->1% smooth dL < 0.02`).toBeLessThan(0.02);
            }
            if (prevF >= 0) {
              expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-12);
              expect(m.lum8).toBeGreaterThanOrEqual(prev8 - 1e-12);
            }
            prevF = m.lumFloat;
            prev8 = m.lum8;
          }
        }
      }
    }
  });

  it('4. enforces strict 2-Pass order, WebGL fast-batch vs Canvas2D parity, tight clipBounds, Flash fail-closed hardening, AshtideScene muzzle clearance (minTurretFwd >= 40.0px) & C0 handoff continuity across deg=0/15, and 2,000-draw zero-GC stress', () => {
    const samples: ReadonlyArray<DeliveryProjectileSnapshot> = [
      makeRapidSnap({ vx: -320, vy: -960, inRedline: false, isCrit: false, piercedCount: 2 }),
      makeRapidSnap({ vx: 340, vy: -940, inRedline: true, isCrit: true, piercedCount: 3 }),
      makeRapidSnap({ vx: -280, vy: -980, inRedline: true, isCrit: false, hasWallBounced: true, piercedCount: 3 }),
    ];

    for (const sample of samples) {
      const tag = `red=${sample.inRedline},crit=${sample.isCrit},def=${Boolean(sample.hasWallBounced)},p=${sample.piercedCount}`;

      // 4A. Strict 2-Pass order (backing + foreground === both, all 0x0d1015 strictly before foreground, stack underlay CR >= 3.0)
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

        expect(gBack.triangles.length).toBe(2);
        expect(gFg.triangles.length).toBe(4);
        expect(gBack.triangles.every((t) => t.color === DARK_BACKING_HEX)).toBe(true);
        expect(gFg.triangles.some((t) => t.color === DARK_BACKING_HEX)).toBe(false);
        expect(gBoth.strokePathCalls).toBe(0);

        const merged = [
          ...gBack.triangles.map((t) => ({ ...t, order: 0 })),
          ...gFg.triangles.map((t) => ({ ...t, order: 0 })),
        ];
        expect(merged, `${tag} both === backing + foreground`).toEqual(
          gBoth.triangles.map((t) => ({ ...t, order: 0 })),
        );
        const maxBkOrder = Math.max(...gBoth.triangles.filter((t) => t.color === DARK_BACKING_HEX).map((t) => t.order));
        const minFgOrder = Math.min(...gBoth.triangles.filter((t) => t.color !== DARK_BACKING_HEX).map((t) => t.order));
        expect(maxBkOrder).toBeLessThan(minFgOrder);

        for (let i = 0; i < gBoth.triangles.length; i += 1) {
          const tri = gBoth.triangles[i]!;
          if (tri.color === DARK_BACKING_HEX) continue;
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
            expect(compositeMetrics(tri.color, tri.alpha, underlyingBg).crFloat).toBeGreaterThanOrEqual(3.0);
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
      expect(stats.triCount, `${tag} fast-batch 6 tris`).toBe(6);
      expect(stats.legacyCmdCount, `${tag} fast-batch 0 legacy cmds`).toBe(0);
      expect(fast.counters.fallbackFillTriangle).toBe(0);
      expect(ref.counters.fallbackFillTriangle).toBe(6);
      expect(fastOut.vertexCount).toBe(18);
      expect(Array.from(fastOut.f32)).toEqual(Array.from(refOut.f32));
      expect(Array.from(fastOut.u32)).toEqual(Array.from(refOut.u32));

      // 4C. Canvas2D fallback parity
      const webglRef = new StrictWebGLSpy();
      const c2d = new StrictCanvas2DSpy();
      drawDeliveryProjectile(webglRef, sample, true, 0.75, 250);
      drawDeliveryProjectile(c2d as unknown as GraphicsLike, sample, true, 0.75, 250);
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.polys.length).toBe(webglRef.triangles.length);
      expect(c2d.polys[2]!.color).toBe(webglRef.triangles[2]!.color);
      expect(c2d.polys[2]!.alpha).toBeCloseTo(webglRef.triangles[2]!.alpha, 6);
      expect(c2d.polys[4]!.color).toBe(webglRef.triangles[4]!.color);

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

      // 4E. Flash fail-closed hardening & reducedMotion invariance
      const offSpy = new StrictWebGLSpy();
      const onSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(offSpy, sample, false, 0, 250);
      drawDeliveryProjectile(onSpy, sample, true, 1, 250);
      for (const [fv, fi] of [
        [false, 1],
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
        expect(spy.triangles, `${tag} fail-closed (${fv}, ${fi})`).toEqual(offSpy.triangles);
      }
      for (const hi of [1.5, 100] as const) {
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, sample, true, hi, 250);
        expect(spy.triangles, `${tag} clamp-high (${hi})`).toEqual(onSpy.triangles);
      }
      const rmA = new StrictWebGLSpy();
      const rmB = new StrictWebGLSpy();
      drawDeliveryProjectile(rmA, sample, true, 1, 0, CLIP_BOUNDS, undefined, true);
      drawDeliveryProjectile(rmB, sample, true, 1, 88888, CLIP_BOUNDS, undefined, true);
      expect(rmB.triangles).toEqual(rmA.triangles);
      // drawDeliveryProjectile muzzleTailClampDist with piercedCount=1..3 stays strictly bounded with 0.00px overhang
      for (const tier of [1, 2, 3] as const) {
        const fullTail = 30 + 6 + tier * 4;
        for (const clampDist of [4, 16, 36, fullTail] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(
            spy,
            makeRapidSnap({ inRedline: true, isCrit: true, piercedCount: tier, muzzleTailClampDist: clampDist }),
            true,
            1,
            250,
          );
          const bkGeom = quadAxialAndWidth(spy.triangles.slice(0, 2), PX, PY, 0, -1);
          const outerGeom = quadAxialAndWidth(spy.triangles.slice(2, 4), PX, PY, 0, -1);
          expect(-bkGeom.minAx).toBeCloseTo(clampDist, 5);
          expect(-outerGeom.minAx).toBeCloseTo(clampDist, 5);
        }
      }
    }

    // 4F. AshtideScene fast-batch muzzle clearance (minTurretFwd >= 40.0px) & C0 handoff continuity for piercedCount=1..3 across aimDeg=-165°/-90°/-15° x deg=0°, 15°, 48°
    {
      const sim = createSimState(53604, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashrain) });
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 600;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.ashers.length = 0;
      const scene = createScene(sim, true, 1);

      for (const aimDeg of [-165, -90, -15] as const) {
        sim.turret.aimAngle = aimDeg * (Math.PI / 180);
        const ax = Math.cos(sim.turret.aimAngle);
        const ay = Math.sin(sim.turret.aimAngle);

        for (const deg of [0, 15, 48] as const) {
          const rad = (aimDeg + deg) * (Math.PI / 180);
          const dirX = Math.cos(rad);
          const dirY = Math.sin(rad);
          const vx = dirX * 1050;
          const vy = dirY * 1050;

          for (const tier of [1, 2, 3] as const) {
            for (const inRedline of [false, true] as const) {
              for (const isCrit of [false, true] as const) {
                let prevTailLen = -1;
                for (let fwd = 34; fwd <= 138; fwd += 2) {
                  const px = sim.turret.x + dirX * fwd;
                  const py = sim.turret.y + dirY * fwd;
                  const projTris = renderSceneProjTris(scene, [
                    makeSceneRapidProj({
                      x: px,
                      y: py,
                      prevX: px,
                      prevY: py,
                      vx,
                      vy,
                      inRedline,
                      isCrit,
                      bouncedCount: 0,
                      hasWallBounced: false,
                      piercedCount: tier,
                    }),
                  ]);
                  expect(projTris.length).toBe(6);

                  // Every vertex (Pass-1 backing + Pass-2 outer + Pass-3 core) MUST clear r=40.0px rotary barrel plane
                  let minTurretFwd = Infinity;
                  for (const t of projTris) {
                    for (const [x, y] of [
                      [t.x0, t.y0],
                      [t.x1, t.y1],
                      [t.x2, t.y2],
                    ] as const) {
                      const tf = (x - sim.turret.x) * ax + (y - sim.turret.y) * ay;
                      if (tf < minTurretFwd) minTurretFwd = tf;
                    }
                  }
                  expect(
                    minTurretFwd,
                    `fastBatch aim=${aimDeg} deg=${deg} t${tier} red=${inRedline} crit=${isCrit} fwd=${fwd} minTurretFwd >= 40.0px`,
                  ).toBeGreaterThanOrEqual(40.0 - 1e-4);

                  // Check smooth C0 tail growth (0 jump across handoff & maxFwd boundary)
                  const outerGeom = quadAxialAndWidth(projTris.slice(2, 4), px, py, dirX, dirY);
                  const actualLen = outerGeom.maxAx - outerGeom.minAx;
                  if (prevTailLen > 0) {
                    expect(
                      actualLen - prevTailLen,
                      `fastBatch aim=${aimDeg} deg=${deg} t${tier} red=${inRedline} crit=${isCrit} fwd=${fwd} C0 smooth (step <= 2.2px)`,
                    ).toBeLessThanOrEqual(2.2);
                    expect(
                      actualLen,
                      `fastBatch aim=${aimDeg} deg=${deg} t${tier} red=${inRedline} crit=${isCrit} fwd=${fwd} non-decreasing tail`,
                    ).toBeGreaterThanOrEqual(prevTailLen - 1e-4);
                  }
                  prevTailLen = actualLen;
                }
              }
            }
          }
        }
      }

      // 4F-2. [Audit R58 #1 P2] AshtideScene.fillDeliveryProjScratch + drawDeliveryProjectile parity:
      // rapid_stream piercedCount=1..3 (max fullTailLen=48px, outerW=6.8px) MUST keep minTurretFwd >= 40.0px
      // and 0px C0 tail jump across fwd=34..136 (including exact fwd=83.99 -> 84.0 straddle), aimDeg=-165°/-90°/-15°, deg=0°/15°/48°,
      // while preserving exact tier-0 baseline (fwd=84 -> muzzleTailClampDist === undefined).
      const fillScratch = (
        scene as unknown as {
          fillDeliveryProjScratch: (
            proj: Projectile,
            px: number,
            py: number,
            isRedline: boolean,
          ) => DeliveryProjectileSnapshot;
        }
      ).fillDeliveryProjScratch.bind(scene);

      sim.turret.aimAngle = -Math.PI / 2;
      const tier0At84 = makeSceneRapidProj({
        x: 270,
        y: sim.turret.y - 84,
        prevX: 270,
        prevY: sim.turret.y - 84,
        vx: 0,
        vy: -1050,
        inRedline: true,
        isCrit: true,
        piercedCount: 0,
      });
      expect(
        fillScratch(tier0At84, tier0At84.x, tier0At84.y, true).muzzleTailClampDist,
        'fillDeliveryProjScratch tier-0 at fwd=84 preserves exact baseline undefined clamp',
      ).toBeUndefined();

      for (const aimDeg of [-165, -90, -15] as const) {
        sim.turret.aimAngle = aimDeg * (Math.PI / 180);
        const ax = Math.cos(sim.turret.aimAngle);
        const ay = Math.sin(sim.turret.aimAngle);

        for (const deg of [0, 15, 48] as const) {
          const rad = (aimDeg + deg) * (Math.PI / 180);
          const dirX = Math.cos(rad);
          const dirY = Math.sin(rad);
          const vx = dirX * 1050;
          const vy = dirY * 1050;

          for (const tier of [1, 2, 3] as const) {
            let prevLen = -1;
            const fwds: number[] = [];
            for (let f = 34; f <= 136; f += 2) {
              fwds.push(f);
            }
            fwds.push(83.99, 84.0, 84.01, 87.99, 88.0, 110.0, 112.0, 114.0);
            fwds.sort((a, b) => a - b);

            for (const fwd of fwds) {
              const px = sim.turret.x + dirX * fwd;
              const py = sim.turret.y + dirY * fwd;
              const p = makeSceneRapidProj({
                x: px,
                y: py,
                prevX: px,
                prevY: py,
                vx,
                vy,
                inRedline: true,
                isCrit: true,
                bouncedCount: 0,
                hasWallBounced: false,
                piercedCount: tier,
              });
              const snap = fillScratch(p, px, py, true);
              const spy = new StrictWebGLSpy();
              drawDeliveryProjectile(spy, snap, true, 1, 250);
              expect(spy.triangles.length).toBe(6);

              let minTurretFwd = Infinity;
              for (const t of spy.triangles) {
                for (const [x, y] of [
                  [t.x0, t.y0],
                  [t.x1, t.y1],
                  [t.x2, t.y2],
                ] as const) {
                  const tf = (x - sim.turret.x) * ax + (y - sim.turret.y) * ay;
                  if (tf < minTurretFwd) minTurretFwd = tf;
                }
              }
              expect(
                minTurretFwd,
                `fillScratch aim=${aimDeg} deg=${deg} t${tier} fwd=${fwd} minTurretFwd >= 40.0px`,
              ).toBeGreaterThanOrEqual(40.0 - 1e-4);

              const outerGeom = quadAxialAndWidth(spy.triangles.slice(2, 4), snap.x, snap.y, dirX, dirY);
              const actualLen = outerGeom.maxAx - outerGeom.minAx;
              if (prevLen > 0) {
                expect(
                  actualLen - prevLen,
                  `fillScratch aim=${aimDeg} deg=${deg} t${tier} fwd=${fwd} C0 smooth (step <= 2.2px)`,
                ).toBeLessThanOrEqual(2.2);
                expect(
                  actualLen,
                  `fillScratch aim=${aimDeg} deg=${deg} t${tier} fwd=${fwd} non-decreasing tail`,
                ).toBeGreaterThanOrEqual(prevLen - 1e-4);
              }
              prevLen = actualLen;
            }
          }
        }
      }
    }

    // 4G. 2,000-draw zero-GC stress across all pierce tiers, redline, deflected, and Flash levels
    {
      const sink = new NoAllocGraphicsSink();
      const reusable = {
        x: PX,
        y: PY,
        vx: 220,
        vy: -1020,
        radius: 4.5,
        delivery: 'rapid_stream' as const,
        inRedline: false,
        isCrit: false,
        piercedCount: 0,
        bouncedCount: 0,
        hasWallBounced: false,
      };
      for (let i = 0; i < 2000; i += 1) {
        reusable.piercedCount = i & 3;
        reusable.inRedline = (i & 4) !== 0;
        reusable.isCrit = (i & 8) !== 0;
        reusable.bouncedCount = (i & 16) !== 0 ? 1 : 0;
        reusable.hasWallBounced = (i & 32) !== 0;
        drawDeliveryProjectile(sink, reusable, (i & 64) !== 0, (i & 15) / 15, 250);
      }
      expect(sink.triCount).toBe(2000 * 6);
      expect(Number.isFinite(sink.lastSum)).toBe(true);
    }
  });

  it('5. real stepSim + AshtideScene.renderWorld(1) E2E: live ashrain with pierce punching through 3 lined-up ashers renders escalated pierced bolts on fxGfx with zero visual bleed onto a coexisting piercedCount=0 bolt', () => {
    const sim = createSimState(53605, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashrain) });
    expect(applyUpgradeCard(sim, 'chassis-choke-bore-sabot', ALL_UPGRADE_CARDS)).toBe(true);
    sim.phase = 'combat';
    sim.turret.x = 270;
    sim.turret.y = 860;
    sim.turret.aimAngle = -Math.PI / 2;
    sim.turret.heat = 0;
    sim.turret.inRedlineZone = false;
    sim.turret.overheated = false;
    sim.turret.fireCooldown = 0;
    sim.ashers.length = 0;

    // 3 lined-up high-HP ashers along the straight-up firing lane so one ashrain bolt punches piercedCount 0 -> 1 -> 2 -> 3
    sim.ashers.push(makeTargetAsher(9601, 270, 680));
    sim.ashers.push(makeTargetAsher(9602, 270, 580));
    sim.ashers.push(makeTargetAsher(9603, 270, 480));

    const scene = createScene(sim, false, 0);
    const seenTiers = new Set<number>();

    for (let step = 0; step < 60; step += 1) {
      stepSim(sim, { aimX: 270, aimY: 100, holdFire: step === 0 });
      const liveRapid = sim.projectiles.find(
        (p) => (p.delivery === undefined || p.delivery === 'rapid_stream') && p.piercedCount >= 1,
      );
      if (!liveRapid) continue;
      const tier = Math.min(3, Math.trunc(liveRapid.piercedCount));
      if (seenTiers.has(tier)) continue;
      seenTiers.add(tier);

      // Pair the real pierced bolt with a coexisting unpierced (piercedCount=0) bolt in the EXACT SAME frame
      const cleanBolt: Projectile = {
        ...makeSceneRapidProj({
          id: 99000 + tier,
          x: 180,
          y: 520,
          prevX: 180,
          prevY: 536,
          vx: 0,
          vy: -1050,
          inRedline: false,
          isCrit: false,
          piercedCount: 0,
          bouncedCount: 0,
          hasWallBounced: false,
        }),
      };
      const savedProjs = sim.projectiles.slice();
      liveRapid.inRedline = false;
      liveRapid.isCrit = false;
      sim.projectiles = [cleanBolt, liveRapid];

      for (const [fLabel, fv, fi] of [
        ['Flash-OFF', false, 0],
        ['Flash-ON', true, 1],
      ] as const) {
        scene.accessibility = { ...scene.accessibility, flashEnabled: fv, flashIntensity: fi };
        const projTris = renderSceneProjTris(scene, [cleanBolt, liveRapid]);

        for (const t of projTris) {
          expect(
            Number.isFinite(t.x0) &&
              Number.isFinite(t.y0) &&
              Number.isFinite(t.x1) &&
              Number.isFinite(t.y1) &&
              Number.isFinite(t.x2) &&
              Number.isFinite(t.y2),
            `E2E t${tier} ${fLabel}: finite coords`,
          ).toBe(true);
        }

        // Batched Pass 1 (4 bk tris) -> Pass 2 (4 outer tris: [clean, pierced]) -> Pass 3 (4 core tris: [clean, pierced])
        const bkTris = projTris.filter((t) => t.color === DARK_BACKING_HEX);
        const fgTris = projTris.filter((t) => t.color !== DARK_BACKING_HEX);
        expect(bkTris.length, `E2E t${tier} ${fLabel}: 4 Pass-1 backing tris`).toBe(4);
        expect(fgTris.length, `E2E t${tier} ${fLabel}: 8 Pass-2+Pass-3 fg tris`).toBe(8);
        expect(Math.max(...bkTris.map((t) => t.order))).toBeLessThan(Math.min(...fgTris.map((t) => t.order)));

        // Pass 2 outer sheaths: clean bolt (first 2 fg tris) vs live pierced bolt (next 2 fg tris)
        const cleanOuterTris = fgTris.slice(0, 2);
        const piercedOuterTris = fgTris.slice(2, 4);

        // Zero visual bleed: coexisting piercedCount=0 bolt keeps exact baseline amber 0xfbbf24, 4.0px width, 22px tail
        expect(cleanOuterTris[0]!.color, `E2E t${tier} ${fLabel}: clean bolt stays 0xfbbf24`).toBe(0xfbbf24);
        const cleanGeom = quadAxialAndWidth(cleanOuterTris, cleanBolt.x, cleanBolt.y, 0, -1);
        expect(cleanGeom.width, `E2E t${tier} ${fLabel}: clean bolt stays 4.0px wide`).toBeCloseTo(4.0, 4);
        expect(-cleanGeom.minAx, `E2E t${tier} ${fLabel}: clean bolt stays 22px tail`).toBeCloseTo(22, 4);

        // Live pierced bolt renders exact escalated M5-36 color, widened width & lengthened tail
        const tvRef = new StrictWebGLSpy();
        drawDeliveryProjectile(
          tvRef,
          makeRapidSnap({ inRedline: false, isCrit: false, piercedCount: tier }),
          fv,
          fi,
          250,
        );
        expect(
          piercedOuterTris[0]!.color,
          `E2E t${tier} ${fLabel}: pierced bolt matches M5-36 escalated outer hex`,
        ).toBe(tvRef.triangles[2]!.color);
        expect(piercedOuterTris[0]!.color).not.toBe(0xfbbf24);
        const spd = Math.hypot(liveRapid.vx, liveRapid.vy);
        const piercedGeom = quadAxialAndWidth(
          piercedOuterTris,
          liveRapid.x,
          liveRapid.y,
          liveRapid.vx / spd,
          liveRapid.vy / spd,
        );
        expect(piercedGeom.width, `E2E t${tier} ${fLabel}: pierced bolt width = 4.0 + ${tier}*0.4`).toBeCloseTo(
          4.0 + tier * 0.4,
          4,
        );
        expect(-piercedGeom.minAx, `E2E t${tier} ${fLabel}: pierced bolt tail = 22 + ${tier}*4`).toBeCloseTo(
          22 + tier * 4,
          4,
        );
      }

      sim.projectiles = savedProjs;
      if (seenTiers.size === 3) break;
    }

    expect(Array.from(seenTiers).sort(), 'real stepSim ashrain naturally reached piercedCount 1, 2, and 3').toEqual([
      1,
      2,
      3,
    ]);
  });

  it('6. [Audit R60 #2 & #4 P2] AshtideScene rapid_stream fast-batch rejects corrupted p.radius (parity with drawDeliveryProjectile) & drawDeliveryProjectile gates Flash lerps on effFlash > 0 across all 5 deliveries', () => {
    // 6A. [Audit R60 #2 P2] AshtideScene fast-batch rejects negative / >2048 / non-finite p.radius with 0 tris & 0 styles
    const sim = createSimState(53606, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashrain) });
    sim.phase = 'combat';
    sim.turret.x = 270;
    sim.turret.y = 840;
    sim.turret.aimAngle = -Math.PI / 2;
    sim.ashers.length = 0;
    const scene = createScene(sim, false, 0);

    for (const badRadius of [
      -100,
      -0.01,
      2048.1,
      5000,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e308,
    ] as const) {
      const tris = renderSceneProjTris(scene, [
        makeSceneRapidProj({
          x: 270,
          y: 520,
          prevX: 270,
          prevY: 536,
          vx: 0,
          vy: -1050,
          radius: badRadius,
          piercedCount: 2,
          inRedline: true,
          isCrit: true,
        }),
      ]);
      expect(tris.length, `R60-2 rapid_stream fast-batch rejects radius=${String(badRadius)}`).toBe(0);
    }

    // Valid inclusive boundaries [0, 2048] still render cleanly with 6 finite triangles,
    // and [Audit R62 #3 P3] radius=2048 clamps visual tipR to MAX_DELIVERY_VISUAL_RADIUS=128 (parity with drawDeliveryProjectile)
    for (const okRadius of [0, 4.5, 128, 2048] as const) {
      const tris = renderSceneProjTris(scene, [
        makeSceneRapidProj({
          x: 270,
          y: 520,
          prevX: 270,
          prevY: 536,
          vx: 0,
          vy: -1050,
          radius: okRadius,
          piercedCount: 1,
          inRedline: true,
          isCrit: true,
        }),
      ]);
      expect(tris.length, `R60-2 valid boundary radius=${okRadius} emits 6 tris`).toBe(6);
      for (const t of tris) {
        expect(Number.isFinite(t.x0) && Number.isFinite(t.y0)).toBe(true);
      }
      if (okRadius === 2048) {
        const minY = Math.min(...tris.flatMap((t) => [t.y0, t.y1, t.y2]));
        // With clamped safeRadius=128, Redline+Crit tipR = 128*0.9*1.25 = 144 -> headY = 520 - 144*1.1 = 361.6 (never a -2014px beam!)
        expect(minY, 'R62-3 radius=2048 caps tipR at safeRadius=128 (minY > 340)').toBeGreaterThan(340);
      }
    }

    // [Audit R64 #5 P2] Extreme coordinates (|px| > 1e6 or |py| > 1e6) fail closed with 0 triangles (parity with drawDeliveryProjectile)
    for (const [bx, by] of [
      [1e308, 520],
      [2e6, 520],
      [270, -1e6 - 1],
    ] as const) {
      const tris = renderSceneProjTris(scene, [
        makeSceneRapidProj({
          x: bx,
          y: by,
          prevX: bx,
          prevY: by,
          vx: 0,
          vy: -1050,
          radius: 5,
          piercedCount: 2,
          inRedline: true,
          isCrit: true,
        }),
      ]);
      expect(tris.length, `R64-5 rapid_stream fast-batch rejects extreme coord (${bx}, ${by})`).toBe(0);
    }

    // 6B. [Audit R60 #4 + R62 #2 P2] drawDeliveryProjectile gates Flash color blends on effFlash > 0 across ALL 6/6 deliveries (incl. delayed_mortar & unused terminalPeakColor)
    const tvSrc = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const fnStart = tvSrc.indexOf('export function drawDeliveryProjectile(');
    expect(fnStart).toBeGreaterThan(-1);
    const fnEnd = tvSrc.indexOf('\nexport function ', fnStart + 1);
    const fnBody = fnEnd > -1 ? tvSrc.slice(fnStart, fnEnd) : tvSrc.slice(fnStart);
    expect(fnBody).not.toContain('const outerColor = lerpColorHex(outerSteady, outerFlash, effFlash);');
    expect(fnBody).not.toContain('const wakeColor = lerpColorHex(wakeSteadyColor, wakeFlashColor, effFlash);');
    expect(fnBody).not.toContain('const rimColor = lerpColorHex(rimSteady, rimFlash, effFlash);');
    expect(fnBody).not.toContain('const coreColor = lerpColorHex(coreSteady, coreFlash, effFlash);');
    expect(fnBody).not.toContain('const reticleColor = drawForeground\n          ? lerpColorHex(');
    expect(fnBody).not.toContain('const reticleColor = drawForeground\r\n          ? lerpColorHex(');
    expect(fnBody).not.toContain('const terminalPeakColor = drawForeground\n          ? lerpColorHex(');
    expect(fnBody).not.toContain('const terminalPeakColor = drawForeground\r\n          ? lerpColorHex(');
    // Verify breach_scatter glowFlashColor, delayed_mortar reticleColor/terminalPeakColor & all 6/6 delivery Flash branches are strictly gated on effFlash > 0
    expect(fnBody).toMatch(/if\s*\(\s*effFlash\s*>\s*0\s*\)\s*\{\s*const baseGlowFlash\b/);
    expect(fnBody).toMatch(/const reticleColor\s*=\s*drawForeground\s*&&\s*effFlash\s*>\s*0\b/);
    expect(fnBody).toMatch(
      /const terminalPeakColor\s*=\s*drawForeground\s*&&\s*\(isRedline\s*\|\|\s*critTerminalT\s*>\s*0\)\s*&&\s*effFlash\s*>\s*0\b/,
    );
    expect((fnBody.match(/if\s*\(\s*effFlash\s*>\s*0\s*\)/g) ?? []).length).toBeGreaterThanOrEqual(6);
  });
});
