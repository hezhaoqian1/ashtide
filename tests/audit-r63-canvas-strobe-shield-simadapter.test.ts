import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
} from '../src/render/ashlingVisuals.ts';
import {
  CANVAS_BRIGHT_COOLDOWN_MS,
  CanvasRenderer,
} from '../src/render/canvasRenderer.ts';
import type {
  EnemyArchetype,
  RenderEnemySnapshot,
  RenderProjectileSnapshot,
  RenderSimEvent,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  BULWARK_AURA_PULSE_HZ,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx.ts';
import { PALETTE } from '../src/render/palette.ts';
import { createSimPresentationAdapter } from '../src/render/simAdapter.ts';
import { createSimState } from '../src/sim/engine.ts';
import type { Asher, AsherArchetype, SimEvent, SimState } from '../src/sim/types.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Exact Float & 8-Bit sRGB Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const DARK_BACKING_HEX = 0x0d1015;
const DARK_BACKING_CSS = '#0D1015';
const DARK_BACKING_ALPHA = 0.85;
const HAZARD_STRIPE_HEX = 0xbc8025;
const FLASH_FLOOR_HEX = 0xfffdf7;
const WARDER_OFF_DISC_HEX = 0x2ea89a;
const WARDER_OFF_DISC_ALPHA = 0.06;
const MIN_WCAG_CR = 3.05;
const MAX_SUPPRESSED_DELTA_L = 0.09;

const BASE_SURFACES = [
  { label: '#0b0e14', hex: 0x0b0e14 },
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
  { label: '#464b56', hex: 0x464b56 },
  { label: '#4e5460', hex: 0x4e5460 },
] as const;

interface AuditSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function parseCssHex(css: string): number | null {
  const clean = css.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(clean)) {
    return null;
  }
  return Number.parseInt(clean.slice(1), 16) >>> 0;
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function buildAuditSurfaces(includeFlashFloor = true): AuditSurface[] {
  const out: AuditSurface[] = [];
  const bulwarkOff = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 0);
  const bulwarkOnPeak = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    true,
    1.0,
    (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
  );
  const auraSpecs = [
    { label: 'bulwark-OFF', hex: bulwarkOff.fillColor, alpha: bulwarkOff.fillAlpha },
    { label: 'bulwark-ON', hex: bulwarkOnPeak.fillColor, alpha: bulwarkOnPeak.fillAlpha },
    { label: 'warder-OFF', hex: WARDER_OFF_DISC_HEX, alpha: WARDER_OFF_DISC_ALPHA },
    { label: 'warder-ON', hex: ASH_WARDER_FLASH_TEAL_HEX, alpha: ASH_WARDER_AURA_MAX_FILL_ALPHA },
  ] as const;

  for (const base of BASE_SURFACES) {
    const baseRgb = unpackHex(base.hex);
    out.push({ label: base.label, f: baseRgb, b8: baseRgb });
    for (const aura of auraSpecs) {
      const auraRgb = unpackHex(aura.hex);
      let cf = baseRgb;
      let c8 = baseRgb;
      for (let layers = 1; layers <= 2; layers += 1) {
        cf = blendFloat(auraRgb, aura.alpha, cf);
        c8 = blend8Bit(auraRgb, aura.alpha, c8);
        out.push({ label: `${base.label}+${layers}x-${aura.label}`, f: cf, b8: c8 });
      }
    }
  }
  const hazardRgb = unpackHex(HAZARD_STRIPE_HEX);
  out.push({ label: '#bc8025', f: hazardRgb, b8: hazardRgb });
  if (includeFlashFloor) {
    const flashRgb = unpackHex(FLASH_FLOOR_HEX);
    out.push({ label: '#fffdf7', f: flashRgb, b8: flashRgb });
  }
  return out;
}

function compositeStackDeltaL(
  layers: ReadonlyArray<{ readonly hex: number; readonly alpha: number }>,
  surfaces: readonly AuditSurface[],
): { readonly maxFloat: number; readonly max8Bit: number; readonly worstLabel: string } {
  let maxFloat = 0;
  let max8Bit = 0;
  let worstLabel = '';
  for (let s = 0; s < surfaces.length; s += 1) {
    const surf = surfaces[s]!;
    let cf = surf.f;
    let c8 = surf.b8;
    for (let i = 0; i < layers.length; i += 1) {
      const fg = unpackHex(layers[i]!.hex);
      cf = blendFloat(fg, layers[i]!.alpha, cf);
      c8 = blend8Bit(fg, layers[i]!.alpha, c8);
    }
    const dlF = Math.abs(rgbLum(cf) - rgbLum(surf.f));
    const dl8 = Math.abs(rgbLum(c8) - rgbLum(surf.b8));
    if (dlF > maxFloat) {
      maxFloat = dlF;
      worstLabel = surf.label;
    }
    if (dl8 > max8Bit) {
      max8Bit = dl8;
    }
  }
  return { maxFloat, max8Bit, worstLabel };
}

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy
// ---------------------------------------------------------------------------

interface SpyArc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly startAngle: number;
  readonly endAngle: number;
}

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly points: readonly (readonly [number, number])[];
  readonly arcs: readonly SpyArc[];
  readonly ellipses: readonly (readonly [number, number, number, number])[];
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly getNanCalls: () => number;
} {
  const ops: SpyOp[] = [];
  let seq = 0;
  let nanCalls = 0;

  interface State {
    fillStyle: string;
    strokeStyle: string;
    globalAlpha: number;
    lineWidth: number;
    lineCap: string;
    lineJoin: string;
    font: string;
    textAlign: string;
    textBaseline: string;
    tx: number;
    ty: number;
    rot: number;
  }

  let st: State = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    tx: 0,
    ty: 0,
    rot: 0,
  };
  const stack: State[] = [];
  let curPts: Array<readonly [number, number]> = [];
  let curArcs: SpyArc[] = [];
  let curEllipses: Array<readonly [number, number, number, number]> = [];

  const checkFinite = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        nanCalls += 1;
      }
    }
  };

  const stub = {
    get fillStyle(): string {
      return st.fillStyle;
    },
    set fillStyle(v: string) {
      st.fillStyle = v;
    },
    get strokeStyle(): string {
      return st.strokeStyle;
    },
    set strokeStyle(v: string) {
      st.strokeStyle = v;
    },
    get globalAlpha(): number {
      return st.globalAlpha;
    },
    set globalAlpha(v: number) {
      checkFinite(v);
      st.globalAlpha = v;
    },
    get lineWidth(): number {
      return st.lineWidth;
    },
    set lineWidth(v: number) {
      checkFinite(v);
      st.lineWidth = v;
    },
    get lineCap(): string {
      return st.lineCap;
    },
    set lineCap(v: string) {
      st.lineCap = v;
    },
    get lineJoin(): string {
      return st.lineJoin;
    },
    set lineJoin(v: string) {
      st.lineJoin = v;
    },
    get font(): string {
      return st.font;
    },
    set font(v: string) {
      st.font = v;
    },
    get textAlign(): string {
      return st.textAlign;
    },
    set textAlign(v: string) {
      st.textAlign = v;
    },
    get textBaseline(): string {
      return st.textBaseline;
    },
    set textBaseline(v: string) {
      st.textBaseline = v;
    },
    save(): void {
      stack.push({ ...st });
    },
    restore(): void {
      const prev = stack.pop();
      if (prev) {
        st = prev;
      }
    },
    translate(x: number, y: number): void {
      checkFinite(x, y);
      const c = Math.cos(st.rot);
      const s = Math.sin(st.rot);
      st.tx += x * c - y * s;
      st.ty += x * s + y * c;
    },
    rotate(rad: number): void {
      checkFinite(rad);
      st.rot += rad;
    },
    scale(x: number, y: number): void {
      checkFinite(x, y);
    },
    beginPath(): void {
      curPts = [];
      curArcs = [];
      curEllipses = [];
    },
    closePath(): void {},
    moveTo(x: number, y: number): void {
      checkFinite(x, y);
      curPts.push([x, y]);
    },
    lineTo(x: number, y: number): void {
      checkFinite(x, y);
      curPts.push([x, y]);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      checkFinite(cpx, cpy, x, y);
      curPts.push([x, y]);
    },
    arc(x: number, y: number, r: number, startAngle: number, endAngle: number): void {
      checkFinite(x, y, r, startAngle, endAngle);
      curArcs.push({ x, y, r, startAngle, endAngle });
    },
    ellipse(
      x: number,
      y: number,
      rx: number,
      ry: number,
      rotation: number,
      startAngle: number,
      endAngle: number,
    ): void {
      checkFinite(x, y, rx, ry, rotation, startAngle, endAngle);
      curEllipses.push([x, y, rx, ry]);
    },
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    setLineDash(): void {},
    fill(): void {
      ops.push({
        order: seq++,
        op: 'fill',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: curPts.slice(),
        arcs: curArcs.slice(),
        ellipses: curEllipses.slice(),
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    stroke(): void {
      ops.push({
        order: seq++,
        op: 'stroke',
        color: st.strokeStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: curPts.slice(),
        arcs: curArcs.slice(),
        ellipses: curEllipses.slice(),
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      ops.push({
        order: seq++,
        op: 'fillRect',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [
          [x, y],
          [x + w, y + h],
        ],
        arcs: [],
        ellipses: [],
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    strokeRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    fillText(): void {},
    strokeText(): void {},
    measureText(text: string): { readonly width: number } {
      return { width: text.length * 8 };
    },
    createLinearGradient(): { addColorStop(): void } {
      return { addColorStop() {} };
    },
    createRadialGradient(): { addColorStop(): void } {
      return { addColorStop() {} };
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    getNanCalls: () => nanCalls,
  };
}

// ---------------------------------------------------------------------------
// Snapshot & Sim Factories
// ---------------------------------------------------------------------------

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'e-1',
    kind: 'crawler',
    x: 640,
    y: 340,
    vx: 0,
    vy: 60,
    radius: 18,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    hardness: 0.2,
    ...overrides,
  };
}

function makeSnapshot(
  elapsedMs: number,
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  return {
    tick: Math.round(elapsedMs / 16.67),
    elapsedMs,
    width: 1280,
    height: 720,
    road: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    phase: 'combat',
    tide: 4,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 10,
    turret: {
      x: 640,
      y: 650,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 25,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
    ...overrides,
  };
}

function makeSimAsher(
  id: number,
  kind: string,
  archetype: AsherArchetype,
  overrides: Partial<Asher> = {},
): Asher {
  return {
    id,
    kind,
    name: kind,
    archetype,
    isBoss: archetype === 'warden',
    x: 520,
    y: 300,
    vx: 0,
    vy: 40,
    radius: 16,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 40,
    contactDamage: 10,
    reward: 5,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function renderIsolatedEnemyOps(
  enemy: RenderEnemySnapshot,
  flashEnabled: boolean,
  flashIntensity: number,
): readonly SpyOp[] {
  const emptyPipe = new FeedbackPipeline({
    seed: 6301,
    accessibility: {
      flashEnabled,
      flashIntensity,
      shakeEnabled: false,
      shakeIntensity: 0,
    },
    roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
  });
  const baseSpy = createCanvasSpy();
  new CanvasRenderer().render(baseSpy.ctx, makeSnapshot(1000), emptyPipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
  });

  const targetSpy = createCanvasSpy();
  new CanvasRenderer().render(
    targetSpy.ctx,
    makeSnapshot(1000, { enemies: [enemy] }),
    emptyPipe,
    {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
    },
  );
  expect(targetSpy.getNanCalls()).toBe(0);

  // Exclude trailing turret + post-enemy ops by slicing out the exact enemy delta.
  // Since turret/road are identical, find first divergence index and trailing match count.
  let prefix = 0;
  while (
    prefix < baseSpy.ops.length &&
    prefix < targetSpy.ops.length &&
    baseSpy.ops[prefix]!.op === targetSpy.ops[prefix]!.op &&
    baseSpy.ops[prefix]!.color === targetSpy.ops[prefix]!.color
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < baseSpy.ops.length - prefix &&
    suffix < targetSpy.ops.length - prefix &&
    baseSpy.ops[baseSpy.ops.length - 1 - suffix]!.op ===
      targetSpy.ops[targetSpy.ops.length - 1 - suffix]!.op &&
    baseSpy.ops[baseSpy.ops.length - 1 - suffix]!.color ===
      targetSpy.ops[targetSpy.ops.length - 1 - suffix]!.color
  ) {
    suffix += 1;
  }
  return targetSpy.ops.slice(prefix, targetSpy.ops.length - suffix);
}

// ---------------------------------------------------------------------------
// R63 Canvas Strobe / Shield / SimAdapter Regression Suite (ALL 7 Defects)
// ---------------------------------------------------------------------------

describe('R63 Canvas Strobe, Shield Contrast/Geometry & SimAdapter Regression Suite', () => {
  // -------------------------------------------------------------------------
  // 1. [R62-F1 · P0 · 闪白刺眼] Canonical ingest() -> step(16.67) -> render()
  // -------------------------------------------------------------------------
  it('[R62-F1 · P0] locks external bright burst in canonical ingest()->step(16.67)->render() loop (<= 3 bright onsets/1000ms, >= 340ms spacing) while preserving same-batch [fire, hit]', () => {
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({
      seed: 6301,
      accessibility: {
        flashEnabled: true,
        flashIntensity: 1.0,
        shakeEnabled: false,
        shakeIntensity: 0,
      },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });

    const dtMs = 16.67;
    const brightOnsetTimesMs: number[] = [];
    let elapsedMs = 0;

    // Canonical 60Hz loop: ingest -> step(16.67) -> render
    // Frame 0: kill triggers ash_ring (CanvasRenderer opens bright burst at clockMs=16.67)
    // Subsequent frames: distinct target hits every frame + periodic kills.
    for (let frame = 0; frame < 60; frame += 1) {
      const targetId = `e-${frame}`;
      const batch: RenderSimEvent[] =
        frame % 20 === 0
          ? [
              {
                type: 'kill',
                targetId: `k-${frame}`,
                kind: 'crawler',
                x: 640,
                y: 340,
                radius: 18,
                angle: -Math.PI / 2,
                overkillDamage: 20,
                isBoss: false,
                isSplit: false,
              },
            ]
          : [
              {
                type: 'hit',
                targetId,
                x: 640,
                y: 340,
                damage: 45,
                isCrit: false,
                shieldDamage: 0,
                hpDamage: 45,
                armorMitigated: false,
                hardness: 0.2,
                piercedCount: 0,
                angle: -Math.PI / 2,
              },
            ];

      const hadBrightHitBefore = pipe.hitFlash.ownBrightCooldownRemainingMs >= 339.9;
      pipe.ingest(batch);
      const hitBurstThisTick =
        batch[0]!.type === 'hit' &&
        !pipe.hitFlash.getFlashState(targetId, pipe.accessibility).suppressedStrobe;

      pipe.step(dtMs);
      elapsedMs += dtMs;

      const spy = createCanvasSpy();
      const enemies =
        batch[0]!.type === 'hit' ? [makeEnemy({ id: targetId, x: 640, y: 340 })] : [];
      renderer.render(spy.ctx, makeSnapshot(elapsedMs, { enemies }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs,
      });

      const canvasOpenedBright =
        !hadBrightHitBefore &&
        renderer.globalBrightCooldownMs >= CANVAS_BRIGHT_COOLDOWN_MS - 1e-3;
      if (hitBurstThisTick || canvasOpenedBright) {
        brightOnsetTimesMs.push(elapsedMs);
      }
    }

    // Strictly <= 3 bright onsets across 1000ms (WCAG 2.3.1 <= 2.94 Hz) and >= 340ms spacing!
    expect(brightOnsetTimesMs.length).toBeGreaterThanOrEqual(2);
    expect(brightOnsetTimesMs.length).toBeLessThanOrEqual(3);
    for (let i = 1; i < brightOnsetTimesMs.length; i += 1) {
      expect(
        brightOnsetTimesMs[i]! - brightOnsetTimesMs[i - 1]!,
        `gap between onset #${i - 1} and #${i} must be >= ${CANVAS_BRIGHT_COOLDOWN_MS}ms`,
      ).toBeGreaterThanOrEqual(CANVAS_BRIGHT_COOLDOWN_MS);
    }

    // Verify same-batch [fire, hit] STILL shares a single bright burst on tick 0!
    const coPipe = new FeedbackPipeline({
      seed: 6302,
      accessibility: { flashEnabled: true, flashIntensity: 1.0 },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });
    coPipe.ingest([
      { type: 'fire', weaponId: 'heavy_cannon', x: 640, y: 610, angle: -Math.PI / 2 },
      {
        type: 'hit',
        targetId: 'co-e1',
        x: 640,
        y: 340,
        damage: 90,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 90,
        armorMitigated: false,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
    ]);
    expect(coPipe.particles.getActiveView().some((p) => p.kind === 'muzzle_flash')).toBe(true);
    const coHit = coPipe.hitFlash.getFlashState('co-e1', coPipe.accessibility);
    expect(coHit.suppressedStrobe).toBe(false);
    expect(coHit.alpha).toBeGreaterThan(0.5);

    // Verify fire at same clockMs AFTER CanvasRenderer.render() external lock is suppressed!
    const lockRenderer = new CanvasRenderer();
    const lockPipe = new FeedbackPipeline({
      seed: 6303,
      accessibility: { flashEnabled: true, flashIntensity: 1.0 },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });
    lockPipe.particles.emitKillBurst(640, 340, 18, -Math.PI / 2, { isBoss: false });
    lockPipe.step(16.67);
    lockRenderer.render(createCanvasSpy().ctx, makeSnapshot(16.67), lockPipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(lockPipe.hitFlash.isBrightBurstActiveThisTick).toBe(false);
    lockPipe.ingest([
      { type: 'fire', weaponId: 'heavy_cannon', x: 640, y: 610, angle: -Math.PI / 2 },
      {
        type: 'hit',
        targetId: 'locked-e1',
        x: 640,
        y: 340,
        damage: 80,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 80,
        armorMitigated: false,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
    ]);
    expect(lockPipe.particles.getActiveView().some((p) => p.kind === 'muzzle_flash')).toBe(false);
    expect(lockPipe.hitFlash.getFlashState('locked-e1', lockPipe.accessibility).suppressedStrobe).toBe(
      true,
    );

    // [R64-D1 · P1] Canonical ingest([fire, hit]) -> step(16.67) -> render() keeps Frame 0
    // muzzle_flash + hit_spark + hitFlash ALL bright together AND still suppresses Frame 1 hit!
    const d1Renderer = new CanvasRenderer();
    const d1Pipe = new FeedbackPipeline({
      seed: 6401,
      accessibility: {
        flashEnabled: true,
        flashIntensity: 1.0,
        shakeEnabled: false,
        shakeIntensity: 0,
      },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });
    d1Pipe.ingest([
      { type: 'fire', weaponId: 'heavy_cannon', x: 640, y: 610, angle: -Math.PI / 2 },
      {
        type: 'hit',
        targetId: 'd1-e0',
        x: 640,
        y: 340,
        damage: 140,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 140,
        armorMitigated: false,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
    ]);
    d1Pipe.step(16.67);
    const d1Spy0 = createCanvasSpy();
    d1Renderer.render(
      d1Spy0.ctx,
      makeSnapshot(16.67, { enemies: [makeEnemy({ id: 'd1-e0', x: 640, y: 340 })] }),
      d1Pipe,
      { showAimReticle: false, showMinimalHud: false, showEnemyBars: false, dtMs: 16.67 },
    );
    const PROJ_CORE = PALETTE.projectile.core.toUpperCase();
    const PROJ_EMBER = PALETTE.projectile.ember.toUpperCase();
    expect(
      d1Spy0.ops.some(
        (op) =>
          op.op === 'fill' &&
          op.points.length === 3 &&
          (op.color.toUpperCase() === PROJ_CORE || op.color.toUpperCase() === PROJ_EMBER) &&
          op.alpha > 0.5,
      ),
      '[R64-D1] Frame 0 canonical step(16.67) muzzle_flash must stay bright',
    ).toBe(true);
    expect(
      d1Spy0.ops.some(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === PALETTE.feedback.hitFlash.toUpperCase() &&
          op.alpha > 0.5,
      ),
      '[R64-D1] Frame 0 canonical step(16.67) hitFlash must stay bright',
    ).toBe(true);
    expect(
      d1Spy0.ops.some(
        (op) =>
          op.op === 'stroke' &&
          op.points.length === 2 &&
          Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 340) < 2 &&
          op.alpha > 0.5,
      ),
      '[R64-D1] Frame 0 canonical step(16.67) hit_spark must stay bright',
    ).toBe(true);

    // Frame 1 staggered hit right after Frame 0 render MUST still be suppressed!
    d1Pipe.ingest([
      {
        type: 'hit',
        targetId: 'd1-e1',
        x: 640,
        y: 340,
        damage: 90,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 90,
        armorMitigated: false,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
    ]);
    expect(
      d1Pipe.hitFlash.getFlashState('d1-e1', d1Pipe.accessibility).suppressedStrobe,
      '[R64-D1 + R62-F1] Frame 1 staggered hit after Frame 0 bright render must be suppressed',
    ).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 1b. [R63-REV-1 · P1 · 闪白刺眼] Variable-dt (34ms/17ms) & multi-Hz visual onset spacing
  // -------------------------------------------------------------------------
  it('[R63-REV-1 · P1] anchors global bright cooldown to render onset time so variable-dt (34ms burst / 17ms steady) and 30Hz/60Hz/120Hz loops strictly keep >= 340ms spacing and <= 3 bright frames per 1000ms window', () => {
    const HIT_FLASH_CSS = PALETTE.feedback.hitFlash.toUpperCase();
    const PROJ_CORE = PALETTE.projectile.core.toUpperCase();
    const PROJ_EMBER = PALETTE.projectile.ember.toUpperCase();

    const maxInSliding1000MsWindow = (times: readonly number[]): number => {
      let best = 0;
      let left = 0;
      for (let right = 0; right < times.length; right += 1) {
        while (times[right]! - times[left]! >= 1000) {
          left += 1;
        }
        const count = right - left + 1;
        if (count > best) {
          best = count;
        }
      }
      return best;
    };

    const runCanonicalSequence = (
      mode: 'hit-ownRemaining' | 'fire-globalRemaining',
      seed: number,
    ): number[] => {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed,
        accessibility: {
          flashEnabled: true,
          flashIntensity: 1.0,
          shakeEnabled: false,
          shakeIntensity: 0,
        },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });

      // Exact [34, 340, 714, 1020]ms variable-dt stress schedule:
      // Frame 0 (34ms burst), Frames 1..18 (18x17ms -> 340ms), Frames 19..38 (20x17ms -> 680ms,
      // idle on Frame 38), Frame 39 (34ms burst -> 714ms), Frames 40..61 (22x17ms -> 1088ms).
      const brightVisualOnsetTimesMs: number[] = [];
      let elapsedMs = 0;
      let maxSeenParticleId = -1;
      const seenDamageAndSlashIds = new Set<number>();

      for (let frame = 0; frame < 62; frame += 1) {
        const isBurstFrame = frame === 0 || frame === 39;
        const isIdleFrame = frame >= 28 && frame <= 38;
        const isCritProbeFrame = frame === 18 || frame === 57;
        const dtMs = isBurstFrame ? 34 : 17;
        const targetId = `v-${mode}-${frame}`;

        let batch: RenderSimEvent[] = [];
        let enemies: RenderEnemySnapshot[] = [];
        if (!isIdleFrame) {
          if (isBurstFrame && mode === 'fire-globalRemaining') {
            batch = [
              { type: 'fire', weaponId: 'heavy_cannon', x: 640, y: 610, angle: -Math.PI / 2 },
            ];
          } else {
            batch = [
              {
                type: 'hit',
                targetId,
                x: 640,
                y: 340,
                damage: isCritProbeFrame ? 220 : 65,
                isCrit: isCritProbeFrame,
                shieldDamage: 0,
                hpDamage: isCritProbeFrame ? 220 : 65,
                armorMitigated: false,
                hardness: 0.2,
                piercedCount: 0,
                angle: -Math.PI / 2,
              },
            ];
            enemies = [makeEnemy({ id: targetId, x: 640, y: 340 })];
          }
        }

        if (batch.length > 0) {
          pipe.ingest(batch);
        }
        pipe.step(dtMs);
        elapsedMs += dtMs;

        const newParticleIds: number[] = [];
        const newMuzzleIds: number[] = [];
        for (const p of pipe.particles.getActiveView()) {
          if (p.id > maxSeenParticleId) {
            maxSeenParticleId = p.id;
            if (p.kind === 'muzzle_flash') {
              newMuzzleIds.push(p.id);
            } else if (
              p.kind === 'hit_spark' ||
              p.kind === 'ash_ring' ||
              p.kind === 'overpen_trail' ||
              p.kind === 'shell_shard'
            ) {
              newParticleIds.push(p.id);
            }
          }
        }
        const newNormalDamageIds: number[] = [];
        const newCritSlashIds: number[] = [];
        for (const d of pipe.damageNumbers.getActiveView()) {
          if (!seenDamageAndSlashIds.has(d.id)) {
            seenDamageAndSlashIds.add(d.id);
            if (d.tier === 'crit') {
              newCritSlashIds.push(d.id);
            } else {
              newNormalDamageIds.push(d.id);
            }
          }
        }
        for (const s of pipe.damageNumbers.getPendingCritSlashesView()) {
          if (!seenDamageAndSlashIds.has(s.id)) {
            seenDamageAndSlashIds.add(s.id);
            newCritSlashIds.push(s.id);
          }
        }

        const spy = createCanvasSpy();
        renderer.render(spy.ctx, makeSnapshot(elapsedMs, { enemies }), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
          showEnemyBars: false,
          dtMs,
        });

        const hasBrightHitFlash = spy.ops.some(
          (op) =>
            op.op === 'fill' && op.color.toUpperCase() === HIT_FLASH_CSS && op.alpha > 0.25,
        );
        const hasBrightNewMuzzle =
          newMuzzleIds.some((id) => renderer.resolveMuzzleFlashBright(id)) &&
          spy.ops.some(
            (op) =>
              op.op === 'fill' &&
              op.points.length === 3 &&
              (op.color.toUpperCase() === PROJ_CORE || op.color.toUpperCase() === PROJ_EMBER) &&
              op.alpha > 0.3,
          );
        const hasBrightNewParticle = newParticleIds.some((id) => renderer.resolveParticleBright(id));
        const hasBrightNewBaseline = newNormalDamageIds.some((id) =>
          renderer.resolveNormalBaselineBright(id),
        );
        const hasBrightNewCritSlash = newCritSlashIds.some((id) =>
          renderer.resolveCritSlashBright(id),
        );

        if (
          hasBrightHitFlash ||
          hasBrightNewMuzzle ||
          hasBrightNewParticle ||
          hasBrightNewBaseline ||
          hasBrightNewCritSlash
        ) {
          brightVisualOnsetTimesMs.push(elapsedMs);
        }
      }

      return brightVisualOnsetTimesMs;
    };

    for (const [mode, seed] of [
      ['hit-ownRemaining', 6391],
      ['fire-globalRemaining', 6392],
    ] as const) {
      const onsets = runCanonicalSequence(mode, seed);
      expect(onsets.length, `${mode} should produce >= 3 bright onsets across 1088ms`).toBeGreaterThanOrEqual(3);
      expect(
        maxInSliding1000MsWindow(onsets),
        `${mode} onsets [${onsets.join(', ')}]ms must NEVER exceed 3 bright frames in any 1000ms window`,
      ).toBeLessThanOrEqual(3);
      for (let i = 1; i < onsets.length; i += 1) {
        expect(
          onsets[i]! - onsets[i - 1]!,
          `${mode} gap #${i - 1}->#${i} (${onsets[i - 1]}ms -> ${onsets[i]}ms) must be >= ${CANVAS_BRIGHT_COOLDOWN_MS}ms`,
        ).toBeGreaterThanOrEqual(CANVAS_BRIGHT_COOLDOWN_MS);
      }
    }

    // Steady cadence sweep: 30Hz (33.33ms), 60Hz (16.67ms), 120Hz (8.333ms) starting with Frame 0 hit
    for (const cadence of [
      { label: '30Hz', dtMs: 33.33, frames: 36, seed: 6393 },
      { label: '60Hz', dtMs: 16.67, frames: 72, seed: 6394 },
      { label: '120Hz', dtMs: 8.333, frames: 144, seed: 6395 },
    ] as const) {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: cadence.seed,
        accessibility: {
          flashEnabled: true,
          flashIntensity: 1.0,
          shakeEnabled: false,
          shakeIntensity: 0,
        },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const onsets: number[] = [];
      let elapsedMs = 0;
      let maxSeenParticleId = -1;
      let maxSeenDamageId = -1;

      for (let f = 0; f < cadence.frames; f += 1) {
        const targetId = `hz-${cadence.label}-${f}`;
        pipe.ingest([
          {
            type: 'hit',
            targetId,
            x: 640,
            y: 340,
            damage: 55,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 55,
            armorMitigated: false,
            hardness: 0.2,
            piercedCount: 0,
            angle: -Math.PI / 2,
          },
        ]);
        pipe.step(cadence.dtMs);
        elapsedMs += cadence.dtMs;

        const newParticleIds: number[] = [];
        for (const p of pipe.particles.getActiveView()) {
          if (p.id > maxSeenParticleId) {
            maxSeenParticleId = p.id;
            if (p.kind === 'hit_spark') {
              newParticleIds.push(p.id);
            }
          }
        }
        const newDamageIds: number[] = [];
        for (const d of pipe.damageNumbers.getActiveView()) {
          if (d.id > maxSeenDamageId) {
            maxSeenDamageId = d.id;
            newDamageIds.push(d.id);
          }
        }

        const spy = createCanvasSpy();
        renderer.render(
          spy.ctx,
          makeSnapshot(elapsedMs, { enemies: [makeEnemy({ id: targetId, x: 640, y: 340 })] }),
          pipe,
          { showAimReticle: false, showMinimalHud: false, showEnemyBars: false, dtMs: cadence.dtMs },
        );

        const hasBrightHit = spy.ops.some(
          (op) =>
            op.op === 'fill' && op.color.toUpperCase() === HIT_FLASH_CSS && op.alpha > 0.25,
        );
        const hasBrightCanvas =
          newParticleIds.some((id) => renderer.resolveParticleBright(id)) ||
          newDamageIds.some((id) => renderer.resolveNormalBaselineBright(id));
        if (hasBrightHit || hasBrightCanvas) {
          onsets.push(elapsedMs);
        }
      }

      expect(onsets.length, `${cadence.label} onset count`).toBeGreaterThanOrEqual(3);
      expect(
        maxInSliding1000MsWindow(onsets),
        `${cadence.label} sliding 1000ms window must stay <= 3 bright onsets`,
      ).toBeLessThanOrEqual(3);
      for (let i = 1; i < onsets.length; i += 1) {
        expect(
          onsets[i]! - onsets[i - 1]!,
          `${cadence.label} onset gap #${i - 1}->#${i} must be >= ${CANVAS_BRIGHT_COOLDOWN_MS}ms`,
        ).toBeGreaterThanOrEqual(CANVAS_BRIGHT_COOLDOWN_MS);
      }
    }
  });

  // -------------------------------------------------------------------------
  // 1c. [R63-REV-2 · P1 · 闪白刺眼] Stutter / catch-up dt > 35ms unanchored own-burst
  // -------------------------------------------------------------------------
  it('[R63-REV-2 · P1] anchors unanchored hitFlash own-burst on stutter/catch-up frames (dt > 35ms) and clock-skew in Flash-ON & Flash-OFF while preserving expired-primer and multi-renderer lock', () => {
    const HIT_FLASH_CSS = PALETTE.feedback.hitFlash.toUpperCase();
    const NON_FLASH_SOFT_CSS = PALETTE.feedback.nonFlashSoftCue.toUpperCase();
    const NON_FLASH_HARD_CSS = PALETTE.feedback.nonFlashHardCue.toUpperCase();
    const PROJ_CORE = PALETTE.projectile.core.toUpperCase();
    const PROJ_EMBER = PALETTE.projectile.ember.toUpperCase();

    const maxInSliding1000MsWindow = (times: readonly number[]): number => {
      let best = 0;
      let left = 0;
      for (let right = 0; right < times.length; right += 1) {
        while (times[right]! - times[left]! >= 1000) {
          left += 1;
        }
        const count = right - left + 1;
        if (count > best) {
          best = count;
        }
      }
      return best;
    };

    const detectVisualBrightFrame = (
      spyOps: readonly SpyOp[],
      renderer: CanvasRenderer,
      newParticleIds: readonly number[],
      newMuzzleIds: readonly number[],
      newNormalDamageIds: readonly number[],
      newCritSlashIds: readonly number[],
      flashEnabled: boolean,
    ): boolean => {
      const hasUnsuppressedEnemyCue = flashEnabled
        ? spyOps.some(
            (op) =>
              op.op === 'fill' &&
              op.color.toUpperCase() === HIT_FLASH_CSS &&
              op.alpha > 0.2,
          )
        : spyOps.some(
            (op) =>
              op.op === 'stroke' &&
              (op.color.toUpperCase() === NON_FLASH_SOFT_CSS ||
                op.color.toUpperCase() === NON_FLASH_HARD_CSS) &&
              op.alpha > 0.15,
          );
      const hasBrightMuzzle =
        flashEnabled &&
        newMuzzleIds.some((id) => renderer.resolveMuzzleFlashBright(id)) &&
        spyOps.some(
          (op) =>
            op.op === 'fill' &&
            op.points.length === 3 &&
            (op.color.toUpperCase() === PROJ_CORE || op.color.toUpperCase() === PROJ_EMBER) &&
            op.alpha > 0.3,
        );
      const hasBrightParticle = newParticleIds.some((id) => renderer.resolveParticleBright(id));
      const hasBrightBaseline = newNormalDamageIds.some((id) =>
        renderer.resolveNormalBaselineBright(id),
      );
      const hasBrightCritSlash = newCritSlashIds.some((id) =>
        renderer.resolveCritSlashBright(id),
      );
      return (
        hasUnsuppressedEnemyCue ||
        hasBrightMuzzle ||
        hasBrightParticle ||
        hasBrightBaseline ||
        hasBrightCritSlash
      );
    };

    const collectNewFxIds = (
      pipe: FeedbackPipeline,
      state: { maxParticleId: number; seenDamageIds: Set<number> },
    ): {
      readonly newParticleIds: number[];
      readonly newMuzzleIds: number[];
      readonly newNormalDamageIds: number[];
      readonly newCritSlashIds: number[];
    } => {
      const newParticleIds: number[] = [];
      const newMuzzleIds: number[] = [];
      for (const p of pipe.particles.getActiveView()) {
        if (p.id > state.maxParticleId) {
          state.maxParticleId = p.id;
          if (p.kind === 'muzzle_flash') {
            newMuzzleIds.push(p.id);
          } else if (
            p.kind === 'hit_spark' ||
            p.kind === 'ash_ring' ||
            p.kind === 'overpen_trail' ||
            p.kind === 'shell_shard'
          ) {
            newParticleIds.push(p.id);
          }
        }
      }
      const newNormalDamageIds: number[] = [];
      const newCritSlashIds: number[] = [];
      for (const d of pipe.damageNumbers.getActiveView()) {
        if (!state.seenDamageIds.has(d.id)) {
          state.seenDamageIds.add(d.id);
          if (d.tier === 'crit') {
            newCritSlashIds.push(d.id);
          } else {
            newNormalDamageIds.push(d.id);
          }
        }
      }
      for (const s of pipe.damageNumbers.getPendingCritSlashesView()) {
        if (!state.seenDamageIds.has(s.id)) {
          state.seenDamageIds.add(s.id);
          newCritSlashIds.push(s.id);
        }
      }
      return { newParticleIds, newMuzzleIds, newNormalDamageIds, newCritSlashIds };
    };

    // Matrix A: single-step stutter bursts (> 35ms) + steady cadences across Flash-ON/OFF & hardness 0.2/0.0
    const stutterCases = [
      { label: '36ms/17ms ingest', burstDtMs: 36, steadyDtMs: 17, mode: 'ingest' as const, durationMs: 1400 },
      { label: '50ms/16.67ms (60Hz) ingest', burstDtMs: 50, steadyDtMs: 16.67, mode: 'ingest' as const, durationMs: 1400 },
      { label: '50ms/8.333ms (120Hz) ingest', burstDtMs: 50, steadyDtMs: 8.333, mode: 'ingest' as const, durationMs: 1400 },
      { label: '51ms/17ms hitFlash-only (0 particles)', burstDtMs: 51, steadyDtMs: 17, mode: 'hitflash-only' as const, durationMs: 1400 },
    ] as const;

    let seedCounter = 6350;
    for (const sc of stutterCases) {
      for (const flashEnabled of [true, false] as const) {
        for (const hardness of [0.2, 0.0] as const) {
          seedCounter += 1;
          const renderer = new CanvasRenderer();
          const pipe = new FeedbackPipeline({
            seed: seedCounter,
            accessibility: {
              flashEnabled,
              flashIntensity: flashEnabled ? 1.0 : 0,
              shakeEnabled: false,
              shakeIntensity: 0,
            },
            roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
          });

          const onsets: number[] = [];
          const fxState = { maxParticleId: -1, seenDamageIds: new Set<number>() };
          let elapsedMs = 0;
          let frame = 0;
          let stutterBurstsUsed = 0;

          while (elapsedMs < sc.durationMs) {
            const targetId = `st-${seedCounter}-${frame}`;
            const hitFlashReady = pipe.hitFlash.globalBrightCooldownRemainingMs <= 0;
            // Apply stutter dt on bursts 0, 1, 2 (when hitFlash is ready) and steady dt on burst 3 & all non-ready frames
            const useStutter = hitFlashReady && stutterBurstsUsed < 3;
            const dtMs = useStutter ? sc.burstDtMs : sc.steadyDtMs;
            if (useStutter) {
              stutterBurstsUsed += 1;
            }

            if (sc.mode === 'hitflash-only') {
              pipe.hitFlash.trigger(targetId, hardness, false);
            } else {
              pipe.ingest([
                {
                  type: 'hit',
                  targetId,
                  x: 640,
                  y: 340,
                  damage: 65,
                  isCrit: false,
                  shieldDamage: 0,
                  hpDamage: 65,
                  armorMitigated: false,
                  hardness,
                  piercedCount: 0,
                  angle: -Math.PI / 2,
                },
              ]);
            }
            pipe.step(dtMs);
            elapsedMs += dtMs;

            const fx = collectNewFxIds(pipe, fxState);
            const spy = createCanvasSpy();
            renderer.render(
              spy.ctx,
              makeSnapshot(elapsedMs, {
                enemies: [makeEnemy({ id: targetId, x: 640, y: 340, hardness })],
              }),
              pipe,
              { showAimReticle: false, showMinimalHud: false, showEnemyBars: false, dtMs },
            );

            if (
              detectVisualBrightFrame(
                spy.ops,
                renderer,
                fx.newParticleIds,
                fx.newMuzzleIds,
                fx.newNormalDamageIds,
                fx.newCritSlashIds,
                flashEnabled,
              )
            ) {
              onsets.push(elapsedMs);
            }
            frame += 1;
          }

          const tag = `${sc.label} flash=${flashEnabled ? 'ON' : 'OFF'} hardness=${hardness}`;
          expect(onsets.length, `${tag}: expected >= 3 bright frames`).toBeGreaterThanOrEqual(3);
          expect(
            maxInSliding1000MsWindow(onsets),
            `${tag}: onsets [${onsets.map((t) => t.toFixed(2)).join(', ')}]ms must keep <= 3 bright frames per 1000ms`,
          ).toBeLessThanOrEqual(3);
          for (let i = 1; i < onsets.length; i += 1) {
            expect(
              onsets[i]! - onsets[i - 1]!,
              `${tag}: gap #${i - 1}->#${i} (${onsets[i - 1]!.toFixed(2)}ms -> ${onsets[i]!.toFixed(2)}ms) must be >= ${CANVAS_BRIGHT_COOLDOWN_MS}ms`,
            ).toBeGreaterThanOrEqual(CANVAS_BRIGHT_COOLDOWN_MS - 1e-6);
          }
        }
      }
    }

    // Matrix B: 3 x 16.67ms multi-step sim catch-up before a single render(50.01ms)
    for (const flashEnabled of [true, false] as const) {
      for (const hardness of [0.2, 0.0] as const) {
        seedCounter += 1;
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: seedCounter,
          accessibility: {
            flashEnabled,
            flashIntensity: flashEnabled ? 1.0 : 0,
            shakeEnabled: false,
            shakeIntensity: 0,
          },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });

        const onsets: number[] = [];
        const fxState = { maxParticleId: -1, seenDamageIds: new Set<number>() };
        let elapsedMs = 0;
        let stepSeq = 0;
        let catchupBurstsUsed = 0;

        while (elapsedMs < 1400) {
          const hitFlashReady = pipe.hitFlash.globalBrightCooldownRemainingMs <= 0;
          const subSteps = hitFlashReady && catchupBurstsUsed < 3 ? 3 : 1;
          if (subSteps === 3) {
            catchupBurstsUsed += 1;
          }

          const frameEnemies: RenderEnemySnapshot[] = [];
          let renderDtMs = 0;
          for (let s = 0; s < subSteps; s += 1) {
            const targetId = `cu-${seedCounter}-${stepSeq}`;
            stepSeq += 1;
            pipe.ingest([
              {
                type: 'hit',
                targetId,
                x: 640 + s * 6,
                y: 340,
                damage: 65,
                isCrit: false,
                shieldDamage: 0,
                hpDamage: 65,
                armorMitigated: false,
                hardness,
                piercedCount: 0,
                angle: -Math.PI / 2,
              },
            ]);
            pipe.step(16.67);
            elapsedMs += 16.67;
            renderDtMs += 16.67;
            frameEnemies.push(makeEnemy({ id: targetId, x: 640 + s * 6, y: 340, hardness }));
          }

          const fx = collectNewFxIds(pipe, fxState);
          const spy = createCanvasSpy();
          renderer.render(
            spy.ctx,
            makeSnapshot(elapsedMs, { enemies: frameEnemies }),
            pipe,
            { showAimReticle: false, showMinimalHud: false, showEnemyBars: false, dtMs: renderDtMs },
          );

          if (
            detectVisualBrightFrame(
              spy.ops,
              renderer,
              fx.newParticleIds,
              fx.newMuzzleIds,
              fx.newNormalDamageIds,
              fx.newCritSlashIds,
              flashEnabled,
            )
          ) {
            onsets.push(elapsedMs);
          }
        }

        const tag = `3x16.67ms catch-up flash=${flashEnabled ? 'ON' : 'OFF'} hardness=${hardness}`;
        expect(onsets.length, `${tag}: expected >= 3 bright frames`).toBeGreaterThanOrEqual(3);
        expect(
          maxInSliding1000MsWindow(onsets),
          `${tag}: onsets [${onsets.map((t) => t.toFixed(2)).join(', ')}]ms must keep <= 3 bright frames per 1000ms`,
        ).toBeLessThanOrEqual(3);
        for (let i = 1; i < onsets.length; i += 1) {
          expect(
            onsets[i]! - onsets[i - 1]!,
            `${tag}: gap #${i - 1}->#${i} (${onsets[i - 1]!.toFixed(2)}ms -> ${onsets[i]!.toFixed(2)}ms) must be >= ${CANVAS_BRIGHT_COOLDOWN_MS}ms`,
          ).toBeGreaterThanOrEqual(CANVAS_BRIGHT_COOLDOWN_MS - 1e-6);
        }
      }
    }

    // Invariant 1: [R63-F1] expired-primer case (hasUnsuppressedEnemyFlash === false) must NOT extend cooldown or block Canvas burst at t=340ms
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 6380,
        accessibility: { flashEnabled: true, flashIntensity: 1.0, shakeEnabled: false, shakeIntensity: 0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      pipe.hitFlash.trigger('expired-primer', 0.2, false);
      pipe.step(100);
      renderer.render(createCanvasSpy().ctx, makeSnapshot(100, { enemies: [] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 100,
      });
      expect(renderer.globalBrightCooldownMs).toBeCloseTo(240, 4);
      expect(pipe.hitFlash.isGlobalBurstLocked).toBe(false);

      pipe.step(240);
      pipe.particles.emitKillBurst(640, 340, 18, -Math.PI / 2, { isBoss: false });
      const activeIds = pipe.particles
        .getActiveView()
        .filter((p) => p.kind === 'ash_ring' || p.kind === 'shell_shard')
        .map((p) => p.id);
      renderer.render(createCanvasSpy().ctx, makeSnapshot(340, { enemies: [] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 240,
      });
      expect(
        activeIds.some((id) => renderer.resolveParticleBright(id)),
        'Canvas burst must fire cleanly once expired primer cooldown finishes at t=340ms',
      ).toBe(true);
      expect(renderer.globalBrightCooldownMs).toBeCloseTo(CANVAS_BRIGHT_COOLDOWN_MS, 4);
    }

    // Invariant 2: Live target still flashing on Frame 1 (same burstGen) must NOT re-anchor 340ms infinitely
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 6381,
        accessibility: { flashEnabled: true, flashIntensity: 1.0, shakeEnabled: false, shakeIntensity: 0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const liveEnemy = makeEnemy({ id: 'live-e0', x: 640, y: 340, hardness: 0.2 });
      pipe.hitFlash.trigger(liveEnemy.id, 0.2, false);
      pipe.step(50);
      renderer.render(createCanvasSpy().ctx, makeSnapshot(50, { enemies: [liveEnemy] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 50,
      });
      expect(renderer.globalBrightCooldownMs).toBeCloseTo(CANVAS_BRIGHT_COOLDOWN_MS, 4);
      expect(pipe.hitFlash.globalBrightCooldownRemainingMs).toBeCloseTo(CANVAS_BRIGHT_COOLDOWN_MS, 4);

      pipe.step(16.67);
      expect(pipe.hitFlash.getFlashState(liveEnemy.id, pipe.accessibility).active).toBe(true);
      expect(pipe.hitFlash.getFlashState(liveEnemy.id, pipe.accessibility).suppressedStrobe).toBe(false);
      renderer.render(
        createCanvasSpy().ctx,
        makeSnapshot(66.67, { enemies: [liveEnemy] }),
        pipe,
        { showAimReticle: false, showMinimalHud: false, showEnemyBars: false, dtMs: 16.67 },
      );
      expect(renderer.globalBrightCooldownMs).toBeCloseTo(CANVAS_BRIGHT_COOLDOWN_MS - 16.67, 4);
      expect(pipe.hitFlash.globalBrightCooldownRemainingMs).toBeCloseTo(
        CANVAS_BRIGHT_COOLDOWN_MS - 16.67,
        4,
      );
    }

    // Invariant 3: Multi-renderer [R62-F2] on dt > 35ms stutter locks Renderer B at 340ms with zero spurious co-burst
    {
      const rendererA = new CanvasRenderer();
      const rendererB = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 6382,
        accessibility: { flashEnabled: true, flashIntensity: 1.0, shakeEnabled: false, shakeIntensity: 0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const enemy = makeEnemy({ id: 'mr-e0', x: 640, y: 340, hardness: 0.2 });
      pipe.ingest([
        {
          type: 'hit',
          targetId: enemy.id,
          x: 640,
          y: 340,
          damage: 80,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 80,
          armorMitigated: false,
          hardness: 0.2,
          piercedCount: 0,
          angle: -Math.PI / 2,
        },
      ]);
      pipe.step(50);

      const sparkIds = pipe.particles
        .getActiveView()
        .filter((p) => p.kind === 'hit_spark')
        .map((p) => p.id);
      expect(sparkIds.length).toBeGreaterThan(0);

      rendererA.render(createCanvasSpy().ctx, makeSnapshot(50, { enemies: [enemy] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 50,
      });
      expect(rendererA.globalBrightCooldownMs).toBeCloseTo(CANVAS_BRIGHT_COOLDOWN_MS, 4);
      expect(pipe.hitFlash.isGlobalBurstLocked).toBe(true);
      expect(sparkIds.some((id) => rendererA.resolveParticleBright(id))).toBe(false);

      rendererB.render(createCanvasSpy().ctx, makeSnapshot(50, { enemies: [enemy] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 50,
      });
      expect(rendererB.globalBrightCooldownMs).toBeCloseTo(CANVAS_BRIGHT_COOLDOWN_MS, 4);
      expect(
        sparkIds.some((id) => rendererB.resolveParticleBright(id)),
        'Renderer B on same stutter frame must stay locked with zero spurious bright Canvas FX',
      ).toBe(false);
    }

    // Invariant 4: Clock-skew (_globalBrightCooldownMs > 0 when hitFlash opens a new unsuppressed burst) anchors 340ms
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 6383,
        accessibility: { flashEnabled: true, flashIntensity: 1.0, shakeEnabled: false, shakeIntensity: 0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      pipe.particles.emitKillBurst(640, 340, 18, -Math.PI / 2, { isBoss: false });
      renderer.render(createCanvasSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 0,
      });
      expect(renderer.globalBrightCooldownMs).toBeCloseTo(CANVAS_BRIGHT_COOLDOWN_MS, 4);

      // Pipeline advances full 340ms while renderer lags behind by 5ms (clock skew)
      pipe.step(340);
      renderer.render(createCanvasSpy().ctx, makeSnapshot(335), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 335,
      });
      expect(renderer.globalBrightCooldownMs).toBeCloseTo(5, 4);

      const skewEnemy = makeEnemy({ id: 'skew-e1', x: 640, y: 340, hardness: 0.2 });
      pipe.hitFlash.trigger(skewEnemy.id, 0.2, false);
      expect(pipe.hitFlash.getFlashState(skewEnemy.id, pipe.accessibility).suppressedStrobe).toBe(
        false,
      );
      pipe.step(16.67);
      renderer.render(
        createCanvasSpy().ctx,
        makeSnapshot(356.67, { enemies: [skewEnemy] }),
        pipe,
        { showAimReticle: false, showMinimalHud: false, showEnemyBars: false, dtMs: 1 },
      );
      expect(renderer.globalBrightCooldownMs).toBeCloseTo(CANVAS_BRIGHT_COOLDOWN_MS, 4);
      expect(pipe.hitFlash.globalBrightCooldownRemainingMs).toBeCloseTo(
        CANVAS_BRIGHT_COOLDOWN_MS,
        4,
      );
      expect(pipe.hitFlash.isGlobalBurstLocked).toBe(true);
    }
  });

  // -------------------------------------------------------------------------
  // 2. [R62-F2 · P1 · 闪白刺眼] Multi-renderer shared FeedbackPipeline 5.88Hz leak
  // -------------------------------------------------------------------------
  it('[R62-F2 · P1] synchronizes globalBrightBurstGeneration across multiple CanvasRenderer instances sharing one FeedbackPipeline (zero 5.88Hz alternating leak)', () => {
    const rendererA = new CanvasRenderer();
    const rendererB = new CanvasRenderer();
    const pipe = new FeedbackPipeline({
      seed: 6304,
      accessibility: {
        flashEnabled: true,
        flashIntensity: 1.0,
        shakeEnabled: false,
        shakeIntensity: 0,
      },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });

    const PROJ_CORE = PALETTE.projectile.core.toUpperCase();
    const PROJ_EMBER = PALETTE.projectile.ember.toUpperCase();

    let brightFrames = 0;
    const brightTimes: number[] = [];

    // Alternate rendererA and rendererB every 170ms (5.88 Hz) for 1020ms with fresh muzzle flashes
    for (let stepIdx = 0; stepIdx <= 6; stepIdx += 1) {
      const tMs = stepIdx * 170;
      if (stepIdx > 0) {
        pipe.step(170);
      }
      pipe.particles.emitMuzzleFlash(640, 610, -Math.PI / 2, true);
      const activeRenderer = stepIdx % 2 === 0 ? rendererA : rendererB;
      const spy = createCanvasSpy();
      activeRenderer.render(spy.ctx, makeSnapshot(tMs), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const hasBrightMuzzle = spy.ops.some(
        (op) =>
          op.op === 'fill' &&
          op.points.length === 3 &&
          (op.color.toUpperCase() === PROJ_CORE || op.color.toUpperCase() === PROJ_EMBER) &&
          op.alpha > 0.5,
      );
      if (hasBrightMuzzle) {
        brightFrames += 1;
        brightTimes.push(tMs);
      }
    }

    // Must fire only at t=0, 340, 680, 1020 (spacing >= 340ms), NEVER at t=170, 510, 850!
    expect(brightFrames).toBe(4);
    expect(brightTimes).toEqual([0, 340, 680, 1020]);
    expect(pipe.hitFlash.globalBrightBurstGeneration).toBeGreaterThanOrEqual(4);
  });

  // -------------------------------------------------------------------------
  // 3. [R62-F3 · P2 · 颜色对比不足] Two-pass drawProjectiles (all backings before foregrounds)
  // -------------------------------------------------------------------------
  it('[R62-F3 · P2] renders ALL projectile #0D1015 dark backings before ANY foreground tracer/head so overlapping projectiles never slice dark bands over prior cores', () => {
    const projectiles: readonly RenderProjectileSnapshot[] = [
      {
        id: 'p-1',
        weaponId: 'autocannon',
        x: 640,
        y: 340,
        prevX: 640,
        prevY: 380,
        radius: 4.5,
        piercedCount: 0,
        isCrit: false,
      },
      {
        id: 'p-2',
        weaponId: 'pierce_lance',
        x: 641,
        y: 341,
        prevX: 641,
        prevY: 381,
        radius: 4.5,
        piercedCount: 2,
        isCrit: true,
      },
      {
        id: 'p-3',
        weaponId: 'boomerang_blade',
        x: 642,
        y: 342,
        prevX: 642,
        prevY: 382,
        radius: 5,
        piercedCount: 1,
        isCrit: false,
      },
      {
        id: 'p-4',
        weaponId: 'incendiary_mortar',
        x: 643,
        y: 343,
        prevX: 643,
        prevY: 383,
        radius: 6,
        piercedCount: 0,
        isCrit: false,
      },
    ];

    const pipe = new FeedbackPipeline({
      seed: 6305,
      accessibility: {
        flashEnabled: true,
        flashIntensity: 1.0,
        shakeEnabled: false,
        shakeIntensity: 0,
      },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });

    const baseSpy = createCanvasSpy();
    new CanvasRenderer().render(baseSpy.ctx, makeSnapshot(500), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });

    const projSpy = createCanvasSpy();
    new CanvasRenderer().render(projSpy.ctx, makeSnapshot(500, { projectiles }), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });

    const projOps = projSpy.ops.slice(baseSpy.ops.length);
    expect(projOps.length).toBeGreaterThanOrEqual(16);

    // Identify mortar nose-dot backing (filled circle arc at (r*0.95, 0) in Pass 1)
    const isMortarNoseBacking = (op: SpyOp): boolean =>
      op.op === 'fill' &&
      op.color.toUpperCase() === DARK_BACKING_CSS &&
      op.arcs.length === 1 &&
      Math.abs(op.arcs[0]!.x - 6 * 0.95) < 0.2;

    const outerBackingOrders: number[] = [];
    const fgOrders: number[] = [];
    let mortarNoseBackingOrder = -1;
    let mortarNoseDotOrder = -1;

    for (const op of projOps) {
      if (isMortarNoseBacking(op)) {
        mortarNoseBackingOrder = op.order;
        outerBackingOrders.push(op.order);
      } else if (op.color.toUpperCase() === DARK_BACKING_CSS) {
        outerBackingOrders.push(op.order);
      } else {
        fgOrders.push(op.order);
        if (op.op === 'fill' && op.color.toUpperCase() === PALETTE.heat.hot.toUpperCase()) {
          mortarNoseDotOrder = op.order;
        }
      }
    }

    expect(outerBackingOrders.length).toBeGreaterThanOrEqual(9);
    expect(fgOrders.length).toBeGreaterThanOrEqual(8);
    const lastOuterBackingOrder = Math.max(...outerBackingOrders);
    const firstFgOrder = Math.min(...fgOrders);
    expect(
      lastOuterBackingOrder,
      'every Pass-1 projectile dark backing (including mortar nose-dot) must execute strictly before the first Pass-2 foreground draw',
    ).toBeLessThan(firstFgOrder);

    // Mortar nose-dot dark backing executes in Pass 1 (before any Pass-2 foreground) and strictly before its hot nose dot
    expect(mortarNoseBackingOrder).toBeGreaterThanOrEqual(0);
    expect(mortarNoseBackingOrder).toBeLessThan(firstFgOrder);
    expect(mortarNoseDotOrder).toBeGreaterThan(mortarNoseBackingOrder);
  });

  // -------------------------------------------------------------------------
  // 4. [R63-F1 · P1 · 闪白刺眼] 3 overlapping suppressed enemies (+ throttled FX) |ΔL| < 0.09
  // -------------------------------------------------------------------------
  it('[R63-F1 · P1] budgets suppressed enemy hit-flashes inside prepareStrobeDecisionsAndBudgets (7 categories), removes 0.01 white cliff, and keeps 3 overlapping suppressed enemies strictly |ΔL| < 0.09 (float & 8-bit) on ALL surfaces', () => {
    const surfaces = buildAuditSurfaces(true);
    const overlappingEnemies: readonly RenderEnemySnapshot[] = [
      makeEnemy({ id: 'sup-a', kind: 'crawler', x: 640, y: 340, radius: 18 }),
      makeEnemy({ id: 'sup-b', kind: 'rusher', x: 642, y: 340, radius: 18 }),
      makeEnemy({ id: 'sup-c', kind: 'armored', x: 644, y: 340, radius: 18 }),
    ];

    for (const tier of [
      { label: 'Flash-OFF (0%)', flashEnabled: false, flashIntensity: 0 },
      { label: 'Flash-11.5% (below 0.01 white cutoff)', flashEnabled: true, flashIntensity: 0.115 },
      { label: 'Flash-ON (100%)', flashEnabled: true, flashIntensity: 1.0 },
    ] as const) {
      // Scenario A: 3 overlapping suppressed enemies alone
      {
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: 6310,
          accessibility: {
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
            shakeEnabled: false,
            shakeIntensity: 0,
          },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });
        // Prime burst at t=0, step 100ms (< 340ms), then trigger 3 suppressed enemy flashes
        pipe.hitFlash.trigger('primer', 0.2, false);
        pipe.hitFlash.update(100);
        for (const e of overlappingEnemies) {
          pipe.hitFlash.trigger(e.id, 0.2, false);
          expect(pipe.hitFlash.getFlashState(e.id, pipe.accessibility).suppressedStrobe).toBe(true);
        }

        const spy = createCanvasSpy();
        renderer.render(spy.ctx, makeSnapshot(100, { enemies: overlappingEnemies }), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
          showEnemyBars: false,
        });

        const whiteFills = spy.ops.filter(
          (op) =>
            op.op === 'fill' &&
            op.color.toUpperCase() === PALETTE.feedback.hitFlash.toUpperCase(),
        );
        const cueStrokes = spy.ops.filter(
          (op) =>
            op.op === 'stroke' &&
            (op.color.toUpperCase() === PALETTE.feedback.nonFlashSoftCue.toUpperCase() ||
              op.color.toUpperCase() === PALETTE.feedback.nonFlashHardCue.toUpperCase()),
        );

        expect(cueStrokes, `${tier.label}: 3 suppressed cue strokes`).toHaveLength(3);
        if (tier.flashIntensity <= 0.115) {
          // Eliminates 0.01 step cliff: no suppressed white fill when flash.alpha <= 0.01
          expect(whiteFills, `${tier.label}: zero suppressed white fill <= 0.01`).toHaveLength(0);
        } else {
          expect(whiteFills, `${tier.label}: 3 suppressed white fills`).toHaveLength(3);
        }

        // Physical pixel worst case: 1 visible hull's suppressed white fill + all 3 overlapping perimeter cue rings
        const stackLayers: Array<{ hex: number; alpha: number }> = [];
        if (whiteFills.length > 0) {
          stackLayers.push({ hex: FLASH_FLOOR_HEX, alpha: whiteFills[0]!.alpha });
        }
        for (const cue of cueStrokes) {
          stackLayers.push({ hex: parseCssHex(cue.color)!, alpha: cue.alpha });
        }
        const dl = compositeStackDeltaL(stackLayers, surfaces);
        expect(
          dl.maxFloat,
          `${tier.label} alone float |ΔL| (${dl.worstLabel})`,
        ).toBeLessThan(MAX_SUPPRESSED_DELTA_L);
        expect(
          dl.max8Bit,
          `${tier.label} alone 8-bit |ΔL| (${dl.worstLabel})`,
        ).toBeLessThan(MAX_SUPPRESSED_DELTA_L);
      }

      // Scenario B: 3 overlapping suppressed enemies + throttled particles + throttled damage numbers (cross-category inv)
      {
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: 6311,
          accessibility: {
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
            shakeEnabled: false,
            shakeIntensity: 0,
          },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });
        // Frame 0: open global bright burst on renderer so Frame 1 particles & numbers are throttled
        pipe.particles.emitKillBurst(640, 340, 18, -Math.PI / 2, { isBoss: false });
        renderer.render(createCanvasSpy().ctx, makeSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
          showEnemyBars: false,
        });

        // Frame 1 (t=100ms < 340ms): 3 suppressed enemies + throttled sparks + throttled normal/crit numbers
        pipe.step(100);
        for (const e of overlappingEnemies) {
          pipe.hitFlash.trigger(e.id, 0.2, false);
        }
        pipe.particles.emitHitSparks(640, 340, -Math.PI / 2, { isCrit: true });
        pipe.particles.emitOverPenTrail(640, 380, 640, 300, 2);
        pipe.damageNumbers.spawn({
          x: 640,
          y: 340,
          entityX: 640,
          entityY: 340,
          entityRadius: 18,
          damage: 60,
          isCrit: false,
          armorMitigated: false,
          targetId: 'sup-a',
          revealDelayMs: 0,
        });
        pipe.damageNumbers.spawn({
          x: 640,
          y: 340,
          entityX: 640,
          entityY: 340,
          entityRadius: 18,
          damage: 240,
          isCrit: true,
          armorMitigated: false,
          targetId: 'sup-b',
          revealDelayMs: 0,
        });

        const spy = createCanvasSpy();
        renderer.render(spy.ctx, makeSnapshot(100, { enemies: overlappingEnemies }), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
          showEnemyBars: false,
        });

        // Cross-category inv MUST include suppressed flashes as an active category (<= 1/5)
        expect(renderer.throttledCategoryInv).toBeLessThanOrEqual(1 / 5 + 1e-9);

        const whiteFills = spy.ops.filter(
          (op) =>
            op.op === 'fill' &&
            op.color.toUpperCase() === PALETTE.feedback.hitFlash.toUpperCase(),
        );
        const cueStrokes = spy.ops.filter(
          (op) =>
            op.op === 'stroke' &&
            (op.color.toUpperCase() === PALETTE.feedback.nonFlashSoftCue.toUpperCase() ||
              op.color.toUpperCase() === PALETTE.feedback.nonFlashHardCue.toUpperCase()),
        );
        expect(cueStrokes).toHaveLength(3);
        const stackLayers: Array<{ hex: number; alpha: number }> = [];
        if (whiteFills.length > 0) {
          // Suppressed white fill MUST be scaled by throttledCategoryInv!
          expect(whiteFills[0]!.alpha).toBeLessThanOrEqual(
            0.085 * renderer.throttledCategoryInv + 1e-6,
          );
          stackLayers.push({ hex: FLASH_FLOOR_HEX, alpha: whiteFills[0]!.alpha });
        }
        for (const cue of cueStrokes) {
          stackLayers.push({ hex: parseCssHex(cue.color)!, alpha: cue.alpha });
        }
        // Add worst-case throttled overPen + hitSpark + critSlash + normalBaseline layers
        stackLayers.push(
          { hex: 0x8fa8be, alpha: renderer.throttledOverPenAlpha },
          { hex: 0xd99226, alpha: renderer.throttledHitSparkAlpha },
          { hex: 0xffe066, alpha: renderer.throttledCritSlashAlpha },
          { hex: 0xf7f2e8, alpha: renderer.throttledNormalBaselineAlpha },
        );
        const dl = compositeStackDeltaL(stackLayers, surfaces);
        expect(
          dl.maxFloat,
          `${tier.label} cross-category float |ΔL| (${dl.worstLabel})`,
        ).toBeLessThan(MAX_SUPPRESSED_DELTA_L);
        expect(
          dl.max8Bit,
          `${tier.label} cross-category 8-bit |ΔL| (${dl.worstLabel})`,
        ).toBeLessThan(MAX_SUPPRESSED_DELTA_L);
      }
    }
  });

  // -------------------------------------------------------------------------
  // 5. [R63-F2 · P1 · 颜色对比不足] Base #1..#6 & Boss dark-backed shield arc >= 3.87:1
  // -------------------------------------------------------------------------
  it('[R63-F2 · P1] dark-backs base #1..#6 & Boss shield arcs (#0D1015 @ 0.85 + aegisCyan) with maxShield<=0 fallback, lifting CR >= 3.87:1 across ALL surfaces', () => {
    const surfaces = buildAuditSurfaces(true);
    const archetypes: readonly EnemyArchetype[] = [
      'crawler',
      'rusher',
      'armored',
      'splitter',
      'spitter',
      'boss',
    ];

    for (const mode of [
      { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 0, expectedHex: '#5EA3CC' },
      { label: 'Flash-ON', flashEnabled: true, flashIntensity: 1, expectedHex: '#67E8F9' },
    ] as const) {
      for (const kind of archetypes) {
        for (const shieldCase of [
          { label: 'low-ratio', shield: 5, maxShield: 100 },
          { label: 'maxShield=0 fallback', shield: 40, maxShield: 0 },
        ] as const) {
          const r = kind === 'boss' ? 36 : 18;
          const enemy = makeEnemy({
            id: `sh-${kind}-${shieldCase.label}`,
            kind,
            radius: r,
            isBoss: kind === 'boss',
            shield: shieldCase.shield,
            maxShield: shieldCase.maxShield,
          });
          const ops = renderIsolatedEnemyOps(enemy, mode.flashEnabled, mode.flashIntensity);

          const shieldArcStrokes = ops.filter(
            (op) =>
              op.op === 'stroke' &&
              op.arcs.some(
                (a) =>
                  Math.abs(a.x) < 1e-3 &&
                  Math.abs(a.y) < 1e-3 &&
                  Math.abs(a.r - (r + 5)) < 0.25 &&
                  Math.abs(a.endAngle - Math.PI * 0.62) < 0.05,
              ),
          );

          expect(
            shieldArcStrokes.length,
            `${mode.label} ${kind} ${shieldCase.label}: backing + fg shield arc strokes`,
          ).toBeGreaterThanOrEqual(2);

          const bk = shieldArcStrokes[0]!;
          const fg = shieldArcStrokes[1]!;
          expect(bk.color.toUpperCase()).toBe(DARK_BACKING_CSS);
          expect(bk.alpha).toBeCloseTo(DARK_BACKING_ALPHA, 4);
          expect(bk.lineWidth).toBeCloseTo(fg.lineWidth + 2.0, 4);
          expect(bk.order).toBeLessThan(fg.order);

          expect(fg.color.toUpperCase()).toBe(mode.expectedHex);
          const expectedFgAlpha = mode.flashEnabled ? 1.0 : 0.88;
          expect(fg.alpha).toBeCloseTo(expectedFgAlpha, 4);

          const fgRgb = unpackHex(parseCssHex(fg.color)!);
          const bkRgb = unpackHex(DARK_BACKING_HEX);
          for (const surf of surfaces) {
            const effBgF = blendFloat(bkRgb, bk.alpha, surf.f);
            const effBg8 = blend8Bit(bkRgb, bk.alpha, surf.b8);
            const outF = blendFloat(fgRgb, fg.alpha, effBgF);
            const out8 = blend8Bit(fgRgb, fg.alpha, effBg8);
            const crF = contrastRatio(rgbLum(outF), rgbLum(effBgF));
            const cr8 = contrastRatio(rgbLum(out8), rgbLum(effBg8));
            expect(
              crF,
              `${mode.label} ${kind} float CR over ${surf.label}`,
            ).toBeGreaterThanOrEqual(3.87);
            expect(
              cr8,
              `${mode.label} ${kind} 8-bit CR over ${surf.label}`,
            ).toBeGreaterThanOrEqual(3.87);
            expect(crF).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          }
        }
      }
    }
  });

  // -------------------------------------------------------------------------
  // 6. [R63-F3 · P2 · 几何遮挡] Species-aware drawExpansionBastionShieldArc radius
  // -------------------------------------------------------------------------
  it('[R63-F3 · P2] uses species-aware shieldR in drawExpansionBastionShieldArc so #12 kiln-ram plow corners and #8 scorch-hexer charge telegraph are cleanly cleared', () => {
    const cases = [
      {
        species: 'kiln-ram',
        kind: 'crawler' as const,
        r: 18.2,
        // Plow corner outer fg edge at (1.16r, ±0.76r) + 1.3px fg half-width + 2.75px shield bk half-width
        minRequiredR: 18.2 * Math.hypot(1.16, 0.76) + 1.3 + 2.75,
        expectedR: Math.max(18.2 + 12, 18.2 * 1.62),
      },
      {
        species: 'scorch-hexer',
        kind: 'spitter' as const,
        r: 14,
        // Charge telegraph outer reach at charge->0.01 (0.92r + 0.58r + 0.9px) + 2.75px shield bk half-width
        minRequiredR: 14 * 1.5 + 0.9 + 2.75,
        expectedR: Math.max(14 + 12, 14 * 1.85),
      },
      {
        species: 'flare-skitter',
        kind: 'rusher' as const,
        r: 12,
        minRequiredR: 12 + 5.5,
        expectedR: 12 + 6,
      },
    ] as const;

    for (const c of cases) {
      const enemy = makeEnemy({
        id: `bastion-${c.species}`,
        kind: c.kind,
        species: c.species,
        radius: c.r,
        shield: 45,
        maxShield: 60,
        chargeRatio: c.species === 'scorch-hexer' ? 0.02 : undefined,
        enraged: c.species === 'kiln-ram' ? true : undefined,
        eliteAffix: 'bastion',
      });
      const ops = renderIsolatedEnemyOps(enemy, true, 1.0);
      const bastionArcs = ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === '#67E8F9' &&
          op.arcs.some(
            (a) =>
              Math.abs(a.x) < 1e-3 &&
              Math.abs(a.y) < 1e-3 &&
              Math.abs(a.endAngle - Math.PI * 0.58) < 0.05,
          ),
      );
      expect(bastionArcs, `${c.species} bastion arc rendered`).toHaveLength(1);
      const actualR = bastionArcs[0]!.arcs[0]!.r;
      expect(actualR, `${c.species} shieldR clears foreground geometry`).toBeGreaterThan(
        c.minRequiredR,
      );
      expect(actualR).toBeCloseTo(c.expectedR, 4);
    }
  });

  // -------------------------------------------------------------------------
  // 7. [R63-F4 · P2 · 掉帧/状态] SimPresentationAdapter 120Hz double-render & fire-only fast-path
  // -------------------------------------------------------------------------
  it('[R63-F4 · P2] preserves prevSlot across same-tick 120Hz double-render and skips mergedKinds/mergedAnchors copies on fire-only ticks while preserving Commit #70 flat table & LAW_TELEGRAPH_POOL', () => {
    const adapter = createSimPresentationAdapter();
    const stateT10: SimState = createSimState(6320);
    stateT10.tick = 10;
    stateT10.ashers.push(
      makeSimAsher(77, 'mystery-drifter', 'sprinter', { x: 412, y: 268, radius: 19 }),
    );
    adapter.toRenderSnapshot(stateT10);

    // Tick 11: enemy 77 died and is gone from stateT11.ashers
    const stateT11: SimState = createSimState(6320);
    stateT11.tick = 11;
    // 120Hz double-render: toRenderSnapshot called TWICE on tick 11 before events are drained!
    adapter.toRenderSnapshot(stateT11);
    adapter.toRenderSnapshot(stateT11);

    // First same-tick event drain with simSnapshot=stateT11: MUST still resolve id=77 from prevSlot (tick 10)!
    const tick11HitEvents: readonly SimEvent[] = [
      {
        type: 'hit',
        tick: 11,
        targetId: 77,
        x: 410,
        y: 266,
        damage: 120,
        isCrit: true,
        shieldDamage: 0,
        hpDamage: 120,
        armorMitigated: 0,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 48,
      },
    ];
    const renderedHit = adapter.toRenderEvents(tick11HitEvents, stateT11);
    expect(renderedHit).toHaveLength(1);
    expect(renderedHit[0]).toMatchObject({
      type: 'hit',
      targetId: '77',
      entityX: 412,
      entityY: 268,
      entityRadius: 19,
    });

    // Second same-tick event drain on tick 11: prevSlot MUST STILL NOT be clobbered!
    const tick11KillEvents: readonly SimEvent[] = [
      {
        type: 'kill',
        tick: 11,
        targetId: 77,
        kind: 'mystery-drifter',
        x: 412,
        y: 268,
        radius: 19,
        angle: -Math.PI / 2,
        overkillDamage: 20,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 5,
      },
    ];
    const renderedKill = adapter.toRenderEvents(tick11KillEvents, stateT11);
    expect(renderedKill).toHaveLength(1);
    expect(renderedKill[0]).toMatchObject({
      type: 'kill',
      targetId: '77',
      kind: 'rusher',
    });

    // Fire-only tick fast-path: spy on Map.prototype.forEach to prove ZERO mergedKinds/mergedAnchors copies occur!
    const stateT12: SimState = createSimState(6321);
    stateT12.tick = 12;
    for (let i = 0; i < 40; i += 1) {
      stateT12.ashers.push(makeSimAsher(200 + i, 'ash-dragger', 'crawler'));
    }
    adapter.toRenderSnapshot(stateT12);

    const origMapForEach = Map.prototype.forEach;
    let mapForEachCalls = 0;
    Map.prototype.forEach = function <K, V>(
      this: Map<K, V>,
      cb: (value: V, key: K, map: Map<K, V>) => void,
      thisArg?: unknown,
    ): void {
      mapForEachCalls += 1;
      origMapForEach.call(this, cb, thisArg);
    };
    try {
      const fireOnly: readonly SimEvent[] = [
        {
          type: 'fire',
          tick: 12,
          weaponId: 'ashrain',
          muzzleX: 640,
          muzzleY: 610,
          angle: -Math.PI / 2,
          heatRatio: 0.25,
          inRedline: false,
        },
      ];
      const out = adapter.toRenderEvents(fireOnly, stateT12);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ type: 'fire', weaponId: 'autocannon' });
      expect(
        mapForEachCalls,
        'fire-only tick must skip ALL mergedKinds/mergedAnchors Map.forEach copies',
      ).toBe(0);
    } finally {
      Map.prototype.forEach = origMapForEach;
    }

    // Source check: Commit #70's 65536-slot flat table & LAW_TELEGRAPH_POOL preserved 100%
    const simAdapterSrc = readFileSync(resolve(process.cwd(), 'src/render/simAdapter.ts'), 'utf8');
    expect(simAdapterSrc).toContain('EVENT_FLAT_LOOKUP_MAX_ID = 65536');
    expect(simAdapterSrc).toContain('LAW_TELEGRAPH_POOL');
  });
});
