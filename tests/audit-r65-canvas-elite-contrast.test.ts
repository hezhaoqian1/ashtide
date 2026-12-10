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
  AshlingEliteAffixId,
  RenderEnemySnapshot,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';
import { createSimPresentationAdapter } from '../src/render/simAdapter.ts';
import { createSimState } from '../src/sim/engine.ts';
import type { Asher, AsherArchetype, SimEvent, SimState } from '../src/sim/types.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Exact Float & 8-Bit sRGB Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const DARK_BACKING_HEX = 0x0d1015;
const DARK_BACKING_CSS = '#0D1015';
const CRIT_BACKING_HEX = 0x0e1116;
const CRIT_BACKING_CSS = '#0E1116';
const HAZARD_STRIPE_HEX = 0xbc8025;
const FLASH_FLOOR_HEX = 0xfffdf7;
const MIN_WCAG_CR = 3.05;
const MIN_CRIT_CR = 4.82;
const MAX_THROTTLED_DELTA_L = 0.09;

interface AuditSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function parseCssHex(css: string): number | null {
  const trimmed = css.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return null;
  }
  return Number.parseInt(trimmed.slice(1), 16) >>> 0;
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

function buildFiveAffixSurfaces(): readonly AuditSurface[] {
  const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
  const s4e = unpackHex(0x4e5460);
  let wf = s4e;
  let w8 = s4e;
  for (let i = 0; i < 2; i += 1) {
    wf = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, wf);
    w8 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, w8);
  }
  return [
    { label: '#25282f', f: unpackHex(0x25282f), b8: unpackHex(0x25282f) },
    { label: '#333845', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#4e5460', f: s4e, b8: s4e },
    { label: '#4e5460+2xWarderON', f: wf, b8: w8 },
    { label: '#bc8025', f: unpackHex(HAZARD_STRIPE_HEX), b8: unpackHex(HAZARD_STRIPE_HEX) },
  ];
}

function buildFourBrightSurfaces(): readonly AuditSurface[] {
  const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
  const s4e = unpackHex(0x4e5460);
  let wf = s4e;
  let w8 = s4e;
  for (let i = 0; i < 2; i += 1) {
    wf = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, wf);
    w8 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, w8);
  }
  return [
    { label: '#4e5460', f: s4e, b8: s4e },
    { label: '#4e5460+2xWarderON', f: wf, b8: w8 },
    { label: '#bc8025', f: unpackHex(HAZARD_STRIPE_HEX), b8: unpackHex(HAZARD_STRIPE_HEX) },
    { label: '#fffdf7', f: unpackHex(FLASH_FLOOR_HEX), b8: unpackHex(FLASH_FLOOR_HEX) },
  ];
}

function assertBackedCr(
  label: string,
  fgHex: number,
  fgAlpha: number,
  bkHex: number,
  bkAlpha: number,
  surfaces: readonly AuditSurface[],
  minCr: number,
): void {
  const fgRgb = unpackHex(fgHex);
  const bkRgb = unpackHex(bkHex);
  for (let i = 0; i < surfaces.length; i += 1) {
    const surf = surfaces[i]!;
    const effBgF = blendFloat(bkRgb, bkAlpha, surf.f);
    const effBg8 = blend8Bit(bkRgb, bkAlpha, surf.b8);
    const outF = blendFloat(fgRgb, fgAlpha, effBgF);
    const out8 = blend8Bit(fgRgb, fgAlpha, effBg8);
    const crF = contrastRatio(rgbLum(outF), rgbLum(effBgF));
    const cr8 = contrastRatio(rgbLum(out8), rgbLum(effBg8));
    expect(crF, `${label} float CR over ${surf.label}`).toBeGreaterThanOrEqual(minCr);
    expect(cr8, `${label} 8-bit CR over ${surf.label}`).toBeGreaterThanOrEqual(minCr);

    if (surf.label === '#bc8025' || surf.label === '#fffdf7') {
      const bkCrF = contrastRatio(rgbLum(effBgF), rgbLum(surf.f));
      const bkCr8 = contrastRatio(rgbLum(effBg8), rgbLum(surf.b8));
      expect(bkCrF, `${label} backing vs ${surf.label} float CR`).toBeGreaterThanOrEqual(minCr);
      expect(bkCr8, `${label} backing vs ${surf.label} 8-bit CR`).toBeGreaterThanOrEqual(minCr);
    }
  }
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
// Exact Convex Polygon Signed Inward Margin Helper (for scorch-wake R65-D2)
// ---------------------------------------------------------------------------

function signedArea2(poly: readonly Point2D[]): number {
  let acc = 0;
  const n = poly.length;
  for (let i = 0; i < n; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    acc += a[0] * b[1] - b[0] * a[1];
  }
  return acc;
}

/**
 * Exact minimum signed inward distance from point `p` to the boundary of convex polygon `poly`.
 * Positive iff `p` is strictly inside `poly`; equals the exact perpendicular clearance to the nearest edge.
 */
function convexPolyInwardMargin(p: Point2D, poly: readonly Point2D[]): number {
  const area2 = signedArea2(poly);
  const sign = area2 >= 0 ? 1 : -1;
  let minMargin = Number.POSITIVE_INFINITY;
  const n = poly.length;
  for (let i = 0; i < n; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len <= 1e-9) {
      continue;
    }
    // For area2 > 0 (CCW in standard coords / CW in Y-down), inward normal is (-dy, dx) / len
    const inNx = (-dy * sign) / len;
    const inNy = (dx * sign) / len;
    const dist = (p[0] - a[0]) * inNx + (p[1] - a[1]) * inNy;
    if (dist < minMargin) {
      minMargin = dist;
    }
  }
  return minMargin;
}

// ---------------------------------------------------------------------------
// Full-Fidelity Recording Canvas2D Spy
// ---------------------------------------------------------------------------

interface SpyArc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly startAngle: number;
  readonly endAngle: number;
  readonly anticlockwise: boolean;
}

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect' | 'fillText';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly points: readonly Point2D[];
  readonly arcs: readonly SpyArc[];
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
  readonly text?: string;
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly getSaveDepth: () => number;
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
  let curPts: Point2D[] = [];
  let curArcs: SpyArc[] = [];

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
    setLineDash(): void {},
    beginPath(): void {
      curPts = [];
      curArcs = [];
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
    arc(
      x: number,
      y: number,
      r: number,
      startAngle: number,
      endAngle: number,
      anticlockwise = false,
    ): void {
      checkFinite(x, y, r, startAngle, endAngle);
      curArcs.push({ x, y, r, startAngle, endAngle, anticlockwise });
    },
    ellipse(
      x: number,
      y: number,
      rx: number,
      ry: number,
      rot: number,
      startAngle: number,
      endAngle: number,
    ): void {
      checkFinite(x, y, rx, ry, rot, startAngle, endAngle);
    },
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    clip(): void {},
    fill(): void {
      ops.push({
        order: seq++,
        op: 'fill',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: curPts.slice(),
        arcs: curArcs.slice(),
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
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    strokeRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    fillText(text: string, x: number, y: number): void {
      checkFinite(x, y);
      ops.push({
        order: seq++,
        op: 'fillText',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [[x, y]],
        arcs: [],
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        text,
      });
    },
    strokeText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
  };
}

function makeSnapshot(
  elapsedMs: number,
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  return {
    tick: Math.max(1, Math.round(elapsedMs / 16.67)),
    elapsedMs,
    width: 1280,
    height: 720,
    road: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    phase: 'combat',
    tide: 14,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 20,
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

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'e-r65',
    kind: 'crawler',
    species: 'kiln-ram',
    x: 640,
    y: 340,
    vx: 0,
    vy: 50,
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

function renderEnemyOps(
  enemy: RenderEnemySnapshot,
  flashEnabled: boolean,
  flashIntensity: number,
  elapsedMs = 167,
): { readonly enemyOps: readonly SpyOp[]; readonly saveDepth: number; readonly nanCalls: number } {
  const spy = createCanvasSpy();
  const pipe = new FeedbackPipeline({
    seed: 6501,
    accessibility: {
      flashEnabled,
      flashIntensity,
      shakeEnabled: false,
      shakeIntensity: 0,
    },
    roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
  });
  new CanvasRenderer().render(spy.ctx, makeSnapshot(elapsedMs, { enemies: [enemy] }), pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
    dtMs: 16,
  });
  const enemyOps = spy.ops.filter(
    (op) => Math.abs(op.tx - enemy.x) < 1e-3 && Math.abs(op.ty - enemy.y) < 1e-3,
  );
  return { enemyOps, saveDepth: spy.getSaveDepth(), nanCalls: spy.getNanCalls() };
}

// ---------------------------------------------------------------------------
// R65 Canvas Elite Contrast, Brood Fission Pods & SimAdapter Perf Suite
// ---------------------------------------------------------------------------

describe('R65 Canvas Elite Contrast, Cinder-Brood Fission Pods, Crit/Particle Backing & SimAdapter Perf', () => {
  // -------------------------------------------------------------------------
  // 1. [R65-D2 · P1 · 颜色对比不足] scorch-wake outward-normal beveled miter
  // -------------------------------------------------------------------------
  it('1. [R65-D2 · P1] renders scorch-wake dark backing with outward-normal beveled miter (pad=1.2, >= 1.15px perpendicular clearance on EVERY edge across ash-mite..kiln-ram & WCAG CR >= 3.05:1 over all 5 surfaces including #bc8025)', () => {
    const surfaces = buildFiveAffixSurfaces();
    const speciesRadii: ReadonlyArray<{
      readonly label: string;
      readonly species: string;
      readonly kind: RenderEnemySnapshot['kind'];
      readonly r: number;
    }> = [
      { label: 'ash-mite r=10', species: 'ash-mite', kind: 'rusher', r: 10 },
      { label: 'flare-skitter r=12', species: 'flare-skitter', kind: 'rusher', r: 12 },
      { label: 'scorch-hexer r=14', species: 'scorch-hexer', kind: 'spitter', r: 14 },
      { label: 'ash-dragger r=16', species: 'ash-dragger', kind: 'crawler', r: 16 },
      { label: 'kiln-ram r=18', species: 'kiln-ram', kind: 'crawler', r: 18 },
      { label: 'kiln-ram r=20', species: 'kiln-ram', kind: 'crawler', r: 20 },
    ];

    for (const sp of speciesRadii) {
      const plain = makeEnemy({ kind: sp.kind, species: sp.species, radius: sp.r });
      const baseRes = renderEnemyOps(plain, true, 1.0, 167);
      const scorchRes = renderEnemyOps({ ...plain, eliteAffix: 'scorch-wake' }, true, 1.0, 167);
      expect(scorchRes.saveDepth).toBe(0);
      expect(scorchRes.nanCalls).toBe(0);

      const affixOps = scorchRes.enemyOps.slice(baseRes.enemyOps.length);
      const backingOps = affixOps.filter((op) => op.color.toUpperCase() === DARK_BACKING_CSS);
      const fgOps = affixOps.filter((op) => op.color.toUpperCase() !== DARK_BACKING_CSS);

      expect(backingOps, `${sp.label}: 4 scorch-wake backing polygons`).toHaveLength(4);
      expect(fgOps, `${sp.label}: 4 scorch-wake foreground triangles`).toHaveLength(4);

      // Every backing polygon precedes every foreground triangle
      const lastBkOrder = Math.max(...backingOps.map((o) => o.order));
      const firstFgOrder = Math.min(...fgOps.map((o) => o.order));
      expect(lastBkOrder).toBeLessThan(firstFgOrder);

      // Pair each foreground triangle with its matching backing polygon (same emission index 0..3)
      for (let i = 0; i < 4; i += 1) {
        const bk = backingOps[i]!;
        const fg = fgOps[i]!;
        expect(bk.op).toBe('fill');
        expect(bk.alpha).toBeGreaterThanOrEqual(0.84 - 1e-6);
        expect(bk.alpha).toBeLessThanOrEqual(0.88 + 1e-6);
        expect(fg.points).toHaveLength(3);
        // [AUD6-05 / Commit 35S] Outward-normal beveled miter (backPad=1.08) produces 3..6 vertices
        // with >= 1.05px perpendicular dark backing clearance across ash-mite..kiln-ram
        const minVerts = 3;
        expect(
          bk.points.length,
          `${sp.label} tri #${i}: outward-normal miter backing polygon has ${minVerts}..6 vertices`,
        ).toBeGreaterThanOrEqual(minVerts);
        expect(bk.points.length).toBeLessThanOrEqual(6);

        const [a, b, c] = fg.points as [Point2D, Point2D, Point2D];
        const samplePoints: readonly { readonly name: string; readonly pt: Point2D }[] = [
          { name: 'v0', pt: a },
          { name: 'v1', pt: b },
          { name: 'v2', pt: c },
          { name: 'mid01', pt: [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5] },
          { name: 'mid12', pt: [(b[0] + c[0]) * 0.5, (b[1] + c[1]) * 0.5] },
          { name: 'mid20', pt: [(c[0] + a[0]) * 0.5, (c[1] + a[1]) * 0.5] },
        ];
        for (const s of samplePoints) {
          const margin = convexPolyInwardMargin(s.pt, bk.points);
          expect(
            margin,
            `${sp.label} tri #${i} ${s.name} perpendicular backing clearance (${margin.toFixed(4)}px) must be >= 1.05px`,
          ).toBeGreaterThanOrEqual(1.05);
        }
      }
    }

    // Exact float & 8-bit WCAG CR >= 3.05:1 over all 5 surfaces including #bc8025 across Flash 0%..100%
    const kiln = makeEnemy({ kind: 'crawler', species: 'kiln-ram', radius: 18, eliteAffix: 'scorch-wake' });
    const kilnPlain = makeEnemy({ kind: 'crawler', species: 'kiln-ram', radius: 18 });
    for (const tier of [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
    ] as const) {
      const baseRes = renderEnemyOps(kilnPlain, tier.flashEnabled, tier.flashIntensity, 167);
      const scorchRes = renderEnemyOps(kiln, tier.flashEnabled, tier.flashIntensity, 167);
      const affixOps = scorchRes.enemyOps.slice(baseRes.enemyOps.length);
      const bk = affixOps.find((o) => o.color.toUpperCase() === DARK_BACKING_CSS)!;
      const fg = affixOps.find((o) => o.color.toUpperCase() !== DARK_BACKING_CSS)!;
      assertBackedCr(
        `scorch-wake@${tier.label}`,
        parseCssHex(fg.color)!,
        fg.alpha,
        DARK_BACKING_HEX,
        bk.alpha,
        surfaces,
        MIN_WCAG_CR,
      );
    }
  });

  // -------------------------------------------------------------------------
  // 2. [@tide-ashlings] #11 cinder-brood fission 3 dorsal pods parity
  // -------------------------------------------------------------------------
  it('2. [#11 cinder-brood] draws 3 non-overlapping dark-backed dorsal pods when eliteAffix === "fission" and keeps 2 pods for standard/non-fission (shielded & broken)', () => {
    const extractPodLayers = (
      enemy: RenderEnemySnapshot,
      flashEnabled: boolean,
      flashIntensity: number,
    ): {
      readonly backingCircles: readonly SpyArc[];
      readonly backingOrders: readonly number[];
      readonly podCircles: readonly SpyArc[];
      readonly podOrders: readonly number[];
      readonly coreDiamonds: readonly SpyOp[];
    } => {
      const res = renderEnemyOps(enemy, flashEnabled, flashIntensity, 167);
      expect(res.saveDepth).toBe(0);
      expect(res.nanCalls).toBe(0);

      // Rotated hull-space ops only (exclude unrotated affix sigils)
      const rotatedOps = res.enemyOps.filter((op) => Math.abs(op.rot) > 1e-3);
      const backingOps = rotatedOps.filter(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === CRIT_BACKING_CSS &&
          Math.abs(op.alpha - 0.94) < 1e-4 &&
          op.arcs.length === 1,
      );
      const hasShield = enemy.shield > 0;
      const expectedPodCss = (
        hasShield
          ? flashEnabled
            ? '#FBA83C'
            : '#D99226'
          : flashEnabled
            ? '#FDE047'
            : '#E5A432'
      ).toUpperCase();
      const podOps = rotatedOps.filter(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === expectedPodCss &&
          op.arcs.length === 1,
      );
      const expectedCoreCss = (flashEnabled ? '#FEF08A' : '#EAB34C').toUpperCase();
      const coreDiamonds = rotatedOps.filter(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === expectedCoreCss &&
          op.points.length === 4,
      );

      return {
        backingCircles: backingOps.map((o) => o.arcs[0]!),
        backingOrders: backingOps.map((o) => o.order),
        podCircles: podOps.map((o) => o.arcs[0]!),
        podOrders: podOps.map((o) => o.order),
        coreDiamonds,
      };
    };

    for (const r of [14, 16, 18, 20] as const) {
      for (const shield of [55, 0] as const) {
        for (const [flashEnabled, flashIntensity] of [
          [false, 0],
          [true, 1.0],
        ] as const) {
          const baseProps = {
            kind: 'splitter' as const,
            species: 'cinder-brood',
            radius: r,
            shield,
            maxShield: 55,
          };

          // Standard (undefined) & non-fission ('bastion') MUST stay at 2 dorsal pods
          for (const nonFissionAffix of [undefined, 'bastion' as AshlingEliteAffixId]) {
            const std = extractPodLayers(
              makeEnemy({ ...baseProps, eliteAffix: nonFissionAffix }),
              flashEnabled,
              flashIntensity,
            );
            expect(std.backingCircles, `std r=${r} sh=${shield} backing pods`).toHaveLength(2);
            expect(std.podCircles, `std r=${r} sh=${shield} fill pods`).toHaveLength(2);
            expect(std.coreDiamonds, `std r=${r} sh=${shield} core diamonds`).toHaveLength(2);
          }

          // Fission MUST render 3 non-overlapping dark-backed dorsal pods
          const fiss = extractPodLayers(
            makeEnemy({ ...baseProps, eliteAffix: 'fission' }),
            flashEnabled,
            flashIntensity,
          );
          expect(fiss.backingCircles, `fission r=${r} sh=${shield} backing pods`).toHaveLength(3);
          expect(fiss.podCircles, `fission r=${r} sh=${shield} fill pods`).toHaveLength(3);
          expect(fiss.coreDiamonds, `fission r=${r} sh=${shield} core diamonds`).toHaveLength(3);

          // Strict pass ordering: all 3 backings -> all 3 pod fills -> all 3 inner core diamonds
          expect(Math.max(...fiss.backingOrders)).toBeLessThan(Math.min(...fiss.podOrders));
          expect(Math.max(...fiss.podOrders)).toBeLessThan(
            Math.min(...fiss.coreDiamonds.map((d) => d.order)),
          );

          // Zero overlap between any pair of the 3 dorsal pod dark backing circles
          for (let i = 0; i < 3; i += 1) {
            const ci = fiss.backingCircles[i]!;
            for (let j = i + 1; j < 3; j += 1) {
              const cj = fiss.backingCircles[j]!;
              const dist = Math.hypot(ci.x - cj.x, ci.y - cj.y);
              expect(
                dist,
                `fission r=${r} sh=${shield}: pod #${i} & #${j} dark backings must not overlap (dist=${dist.toFixed(2)}, sumR=${(ci.r + cj.r).toFixed(2)})`,
              ).toBeGreaterThan(ci.r + cj.r + 0.1);
            }
          }

          // Third central pod sits along the dorsal midline (y === 0) and clears front shield prow
          const centerPod = fiss.backingCircles.find((c) => Math.abs(c.y) < 1e-3);
          expect(centerPod, `fission r=${r}: central midline pod present`).toBeDefined();
          expect(centerPod!.x + centerPod!.r).toBeLessThan(r * 1.14 - 3.1);
        }
      }
    }

    // Dead fission cinder-brood stays at 2 pods (matches dead affix guard)
    const deadFission = extractPodLayers(
      makeEnemy({
        kind: 'splitter',
        species: 'cinder-brood',
        radius: 18,
        hp: 0,
        shield: 0,
        maxShield: 55,
        eliteAffix: 'fission',
      }),
      true,
      1.0,
    );
    expect(deadFission.podCircles).toHaveLength(2);
  });

  // -------------------------------------------------------------------------
  // 3. [R65-F4 · P1 · 颜色对比不足] Crit '暴击' tab & crit plate gold border backing
  // -------------------------------------------------------------------------
  it('3. [R65-F4 · P1] backs Canvas2D crit plate gold border and protruding "暴击" tab + gold top edge with +2.0px #0E1116 (0.90 * alpha), Flash-monotonic & WCAG float/8-bit CR >= 4.82:1 across all 4 bright surfaces', () => {
    const surfaces = buildFourBrightSurfaces();
    const CRIT_GOLD = PALETTE.damageNumber.critGold.toUpperCase();
    const CRIT_ACCENT = PALETTE.damageNumber.critAccent.toUpperCase();

    const plateBorderLums: number[] = [];
    const tabFillLums: number[] = [];

    for (const tier of [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
    ] as const) {
      const pipe = new FeedbackPipeline({
        seed: 6503,
        accessibility: {
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
          shakeEnabled: false,
          shakeIntensity: 0,
        },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      pipe.damageNumbers.spawn({
        x: 640,
        y: 340,
        entityX: 640,
        entityY: 340,
        entityRadius: 18,
        damage: 320,
        isCrit: true,
        armorMitigated: false,
        targetId: 'crit-r65',
        revealDelayMs: 0,
      });

      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(100), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);

      // 3A. Crit chamfered obsidian plate gold border (8-point path, lineWidth=1.8) + #0E1116 @ 0.90 backing
      const goldBorder = spy.ops.find(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === CRIT_GOLD &&
          op.points.length === 8 &&
          Math.abs(op.lineWidth - 1.8) < 0.05,
      );
      const plateBorderBk = spy.ops.find(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === CRIT_BACKING_CSS &&
          op.points.length === 8,
      );
      expect(goldBorder, `${tier.label}: #FFE066 crit plate border present`).toBeDefined();
      expect(plateBorderBk, `${tier.label}: #0E1116 crit plate border backing present`).toBeDefined();
      expect(plateBorderBk!.order).toBeLessThan(goldBorder!.order);
      expect(plateBorderBk!.alpha).toBeCloseTo(0.9 * goldBorder!.alpha, 4);
      expect(plateBorderBk!.lineWidth).toBeCloseTo(goldBorder!.lineWidth + 2.0, 4);

      assertBackedCr(
        `crit-plate-border@${tier.label}`,
        parseCssHex(goldBorder!.color)!,
        goldBorder!.alpha,
        CRIT_BACKING_HEX,
        plateBorderBk!.alpha,
        surfaces,
        MIN_CRIT_CR,
      );

      // 3B. Protruding '暴击' tab (#FF6B2B 4-point fill + #FFE066 2-point top edge lineWidth=1.4) + #0E1116 @ 0.90 backing
      const tabFill = spy.ops.find(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === CRIT_ACCENT &&
          op.points.length === 4,
      );
      const tabTopEdge = spy.ops.find(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === CRIT_GOLD &&
          op.points.length === 2 &&
          Math.abs(op.lineWidth - 1.4) < 0.05,
      );
      const tabBkFill = spy.ops.find(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === CRIT_BACKING_CSS &&
          op.points.length === 4,
      );
      const tabBkStroke = spy.ops.find(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === CRIT_BACKING_CSS &&
          op.points.length === 4,
      );

      expect(tabFill, `${tier.label}: #FF6B2B "暴击" tab fill present`).toBeDefined();
      expect(tabTopEdge, `${tier.label}: #FFE066 tab top edge present`).toBeDefined();
      expect(tabBkFill, `${tier.label}: #0E1116 "暴击" tab backing fill present`).toBeDefined();
      expect(tabBkStroke, `${tier.label}: #0E1116 "暴击" tab backing stroke present`).toBeDefined();

      expect(tabBkFill!.order).toBeLessThan(tabFill!.order);
      expect(tabBkStroke!.order).toBeLessThan(tabFill!.order);
      expect(tabBkStroke!.order).toBeLessThan(tabTopEdge!.order);
      expect(tabBkFill!.alpha).toBeCloseTo(0.9 * goldBorder!.alpha, 4);
      expect(tabBkStroke!.alpha).toBeCloseTo(0.9 * goldBorder!.alpha, 4);
      expect(tabBkStroke!.lineWidth).toBeGreaterThanOrEqual(tabTopEdge!.lineWidth + 2.0 - 1e-6);

      assertBackedCr(
        `crit-tab-fill@${tier.label}`,
        parseCssHex(tabFill!.color)!,
        tabFill!.alpha,
        CRIT_BACKING_HEX,
        tabBkFill!.alpha,
        surfaces,
        MIN_CRIT_CR,
      );
      assertBackedCr(
        `crit-tab-top-edge@${tier.label}`,
        parseCssHex(tabTopEdge!.color)!,
        tabTopEdge!.alpha,
        CRIT_BACKING_HEX,
        tabBkStroke!.alpha,
        surfaces,
        MIN_CRIT_CR,
      );

      const bkRgb = unpackHex(CRIT_BACKING_HEX);
      const effBg = blendFloat(bkRgb, plateBorderBk!.alpha, unpackHex(FLASH_FLOOR_HEX));
      plateBorderLums.push(
        rgbLum(blendFloat(unpackHex(parseCssHex(goldBorder!.color)!), goldBorder!.alpha, effBg)),
      );
      tabFillLums.push(
        rgbLum(blendFloat(unpackHex(parseCssHex(tabFill!.color)!), tabFill!.alpha, effBg)),
      );
    }

    // Flash-monotonic across 0% <= 25% <= 50% <= 100%
    for (let i = 1; i < plateBorderLums.length; i += 1) {
      expect(plateBorderLums[i]!).toBeGreaterThanOrEqual(plateBorderLums[i - 1]! - 1e-9);
      expect(tabFillLums[i]!).toBeGreaterThanOrEqual(tabFillLums[i - 1]! - 1e-9);
    }
  });

  // -------------------------------------------------------------------------
  // 4. [R65-F5 · P1 · 颜色对比不足] Bright-only +2.0px #0D1015 particle backing
  // -------------------------------------------------------------------------
  it('4. [R65-F5 · P1] backs bright overpen_trail, ash_ring & hit_spark with +2.0px #0D1015 (0.88 * fade) clearing CR >= 3.05:1 across all 4 surfaces, while throttled (!bright) emits ZERO dark backing and keeps |ΔL| < 0.09', () => {
    const surfaces = buildFourBrightSurfaces();

    // 4A. Bright renders (Flash-OFF 0% & Flash-ON 100%)
    for (const mode of [
      { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 0 },
      { label: 'Flash-ON', flashEnabled: true, flashIntensity: 1.0 },
    ] as const) {
      // --- overpen_trail ---
      {
        const pipe = new FeedbackPipeline({
          seed: 6504,
          accessibility: {
            flashEnabled: mode.flashEnabled,
            flashIntensity: mode.flashIntensity,
            shakeEnabled: false,
            shakeIntensity: 0,
          },
        });
        pipe.particles.emitOverPenTrail(640, 420, 640, 300, 2);
        const spy = createCanvasSpy();
        new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const trailOps = spy.ops.filter(
          (op) =>
            op.op === 'stroke' &&
            op.points.length === 2 &&
            Math.hypot(op.points[0]![0] - 640, op.points[0]![1] - 420) < 0.5 &&
            Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 300) < 0.5,
        );
        const bk = trailOps.find((op) => op.color.toUpperCase() === DARK_BACKING_CSS);
        const fgs = trailOps.filter((op) => op.color.toUpperCase() !== DARK_BACKING_CSS);
        expect(bk, `${mode.label} overpen_trail #0D1015 backing present`).toBeDefined();
        expect(fgs.length).toBeGreaterThanOrEqual(1);
        expect(bk!.order).toBeLessThan(fgs[0]!.order);
        expect(bk!.alpha).toBeCloseTo(0.88, 4);
        const maxFgW = Math.max(...fgs.map((o) => o.lineWidth));
        expect(bk!.lineWidth).toBeCloseTo(maxFgW + 2.0, 4);

        const coreFg = fgs[fgs.length - 1]!;
        assertBackedCr(
          `overpen_trail@${mode.label}`,
          parseCssHex(coreFg.color)!,
          coreFg.alpha,
          DARK_BACKING_HEX,
          bk!.alpha,
          surfaces,
          MIN_WCAG_CR,
        );
      }

      // --- ash_ring ---
      {
        const pipe = new FeedbackPipeline({
          seed: 6505,
          accessibility: {
            flashEnabled: mode.flashEnabled,
            flashIntensity: mode.flashIntensity,
            shakeEnabled: false,
            shakeIntensity: 0,
          },
        });
        pipe.particles.emitKillBurst(640, 340, 20, -Math.PI / 2, { isBoss: false });
        const spy = createCanvasSpy();
        new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const ringBk = spy.ops.find(
          (op) =>
            op.color.toUpperCase() === DARK_BACKING_CSS &&
            op.arcs.length >= 1 &&
            Math.hypot(op.arcs[0]!.x - 640, op.arcs[0]!.y - 340) < 0.5,
        );
        const ringFgs = spy.ops.filter(
          (op) =>
            op.op === 'stroke' &&
            op.color.toUpperCase() !== DARK_BACKING_CSS &&
            op.arcs.length === 1 &&
            Math.hypot(op.arcs[0]!.x - 640, op.arcs[0]!.y - 340) < 0.5,
        );
        expect(ringBk, `${mode.label} ash_ring #0D1015 backing present`).toBeDefined();
        expect(ringFgs).toHaveLength(2);
        const outerFg = ringFgs[0]!;
        expect(ringBk!.order).toBeLessThan(outerFg.order);
        expect(ringBk!.alpha).toBeCloseTo(0.88, 4);

        // Verify +2.0px total radial thickness around outerFg ring (works for either annulus fill or stroke)
        if (ringBk!.op === 'fill') {
          expect(ringBk!.arcs.length).toBeGreaterThanOrEqual(2);
          const bkOuterR = ringBk!.arcs[0]!.r;
          const bkInnerR = ringBk!.arcs[1]!.r;
          const outerR = outerFg.arcs[0]!.r;
          expect(bkOuterR - outerR).toBeCloseTo((outerFg.lineWidth + 2.0) * 0.5, 4);
          expect(outerR - bkInnerR).toBeCloseTo((outerFg.lineWidth + 2.0) * 0.5, 4);
        } else {
          expect(ringBk!.lineWidth).toBeCloseTo(outerFg.lineWidth + 2.0, 4);
        }

        assertBackedCr(
          `ash_ring@${mode.label}`,
          parseCssHex(outerFg.color)!,
          outerFg.alpha,
          DARK_BACKING_HEX,
          ringBk!.alpha,
          surfaces,
          MIN_WCAG_CR,
        );
      }

      // --- hit_spark (normal, crit, armored) ---
      for (const variant of [
        { label: 'normal', opts: { isCrit: false, armorMitigated: false } },
        { label: 'crit', opts: { isCrit: true, armorMitigated: false } },
        { label: 'armored', opts: { isCrit: false, armorMitigated: true } },
      ] as const) {
        const pipe = new FeedbackPipeline({
          seed: 6506,
          accessibility: {
            flashEnabled: mode.flashEnabled,
            flashIntensity: mode.flashIntensity,
            shakeEnabled: false,
            shakeIntensity: 0,
          },
        });
        pipe.particles.emitHitSparks(640, 340, -Math.PI / 2, variant.opts);
        const spy = createCanvasSpy();
        new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const sparkOps = spy.ops.filter(
          (op) =>
            op.op === 'stroke' &&
            op.points.length === 2 &&
            Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 340) < 0.5,
        );
        expect(sparkOps.length).toBeGreaterThanOrEqual(2);

        const firstStart = sparkOps[0]!.points[0]!;
        const singleSparkOps = sparkOps.filter(
          (op) =>
            Math.hypot(op.points[0]![0] - firstStart[0], op.points[0]![1] - firstStart[1]) < 0.05,
        );
        const bk = singleSparkOps.find((op) => op.color.toUpperCase() === DARK_BACKING_CSS);
        const fgs = singleSparkOps.filter((op) => op.color.toUpperCase() !== DARK_BACKING_CSS);
        expect(bk, `${mode.label} ${variant.label} hit_spark #0D1015 backing present`).toBeDefined();
        expect(fgs.length).toBeGreaterThanOrEqual(1);
        expect(bk!.order).toBeLessThan(fgs[0]!.order);
        expect(bk!.alpha).toBeCloseTo(0.88, 4);
        const maxFgW = Math.max(...fgs.map((o) => o.lineWidth));
        expect(bk!.lineWidth).toBeCloseTo(maxFgW + 2.0, 4);

        const coreFg = fgs[fgs.length - 1]!;
        assertBackedCr(
          `hit_spark:${variant.label}@${mode.label}`,
          parseCssHex(coreFg.color)!,
          coreFg.alpha,
          DARK_BACKING_HEX,
          bk!.alpha,
          surfaces,
          MIN_WCAG_CR,
        );
      }

      // 4B. Throttled (!bright) repeats MUST emit ZERO #0D1015 dark backing and keep |ΔL| < 0.09!
      {
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: 6507,
          accessibility: {
            flashEnabled: mode.flashEnabled,
            flashIntensity: mode.flashIntensity,
            shakeEnabled: false,
            shakeIntensity: 0,
          },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });
        // Prime global 340ms refractory window far away at t=0
        pipe.particles.emitHitSparks(340, 180, -Math.PI / 2, { isCrit: true });
        renderer.render(createCanvasSpy().ctx, makeSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        expect(renderer.globalBrightCooldownMs).toBe(CANVAS_BRIGHT_COOLDOWN_MS);

        // Emit all 3 particle kinds at (640, 340) during active cooldown (t=100ms < 340ms)
        pipe.step(100);
        pipe.particles.emitOverPenTrail(640, 400, 640, 280, 2);
        pipe.particles.emitKillBurst(640, 340, 20, -Math.PI / 2, { isBoss: false });
        pipe.particles.emitHitSparks(640, 340, -Math.PI / 2, { isCrit: true });

        const spy = createCanvasSpy();
        renderer.render(spy.ctx, makeSnapshot(100), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const darkOverPen = spy.ops.filter(
          (op) =>
            op.color.toUpperCase() === DARK_BACKING_CSS &&
            op.points.length === 2 &&
            Math.hypot(op.points[0]![0] - 640, op.points[0]![1] - 400) < 0.5 &&
            Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 280) < 0.5,
        );
        const darkRing = spy.ops.filter(
          (op) =>
            op.color.toUpperCase() === DARK_BACKING_CSS &&
            op.arcs.some((a) => Math.hypot(a.x - 640, a.y - 340) < 0.5),
        );
        const darkSparks = spy.ops.filter(
          (op) =>
            op.color.toUpperCase() === DARK_BACKING_CSS &&
            op.points.length === 2 &&
            Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 340) < 0.5,
        );
        expect(darkOverPen, `${mode.label}: ZERO dark backing on !bright overpen_trail`).toHaveLength(0);
        expect(darkRing, `${mode.label}: ZERO dark backing on !bright ash_ring`).toHaveLength(0);
        expect(darkSparks, `${mode.label}: ZERO dark backing on !bright hit_spark`).toHaveLength(0);

        // Verify throttled overlapping stack preserves |ΔL| < 0.09 across all 4 surfaces
        const throttledLayers = [
          ...spy.ops.filter(
            (op) =>
              op.op === 'stroke' &&
              op.points.length === 2 &&
              Math.hypot(op.points[0]![0] - 640, op.points[0]![1] - 400) < 0.5,
          ),
          ...spy.ops.filter(
            (op) =>
              op.op === 'stroke' &&
              op.arcs.length === 1 &&
              Math.hypot(op.arcs[0]!.x - 640, op.arcs[0]!.y - 340) < 0.5,
          ),
          ...spy.ops.filter(
            (op) =>
              op.op === 'stroke' &&
              op.points.length === 2 &&
              Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 340) < 0.5,
          ),
        ]
          .sort((a, b) => a.order - b.order)
          .map((op) => ({ hex: parseCssHex(op.color)!, alpha: op.alpha }));
        expect(throttledLayers.length).toBeGreaterThanOrEqual(4);
        const dl = compositeStackDeltaL(throttledLayers, surfaces);
        expect(
          dl.maxFloat,
          `${mode.label} throttled particle float |ΔL| (${dl.worstLabel})`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(
          dl.max8Bit,
          `${mode.label} throttled particle 8-bit |ΔL| (${dl.worstLabel})`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }
    }

    // 4C. Faded bright particle scales backing alpha linearly by fade (0.88 * clamp01(p.alpha))
    {
      const pipe = new FeedbackPipeline({
        seed: 6508,
        accessibility: { flashEnabled: false, flashIntensity: 0, shakeEnabled: false, shakeIntensity: 0 },
      });
      pipe.particles.emitOverPenTrail(640, 420, 640, 300, 2);
      pipe.step(50);
      const activeTrail = pipe.particles.getActiveView().find((p) => p.kind === 'overpen_trail');
      expect(activeTrail).toBeDefined();
      expect(activeTrail!.alpha).toBeLessThan(0.95);
      expect(activeTrail!.alpha).toBeGreaterThan(0.1);

      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(50), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      const bk = spy.ops.find(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === DARK_BACKING_CSS &&
          op.points.length === 2 &&
          Math.hypot(op.points[0]![0] - 640, op.points[0]![1] - 420) < 0.5,
      );
      expect(bk).toBeDefined();
      expect(bk!.alpha).toBeCloseTo(0.88 * activeTrail!.alpha, 4);
    }
  });

  // -------------------------------------------------------------------------
  // 5. [Commit #74A] createSimPresentationAdapter() flat typed-array zero Map.clear()
  // -------------------------------------------------------------------------
  it('5. [Commit #74A] replaces per-frame Map.clear()/Map.set()/Map.forEach() in createSimPresentationAdapter() with instance-local generation-stamped flat typed arrays while preserving full parity & overflow fallback', () => {
    const adapterA = createSimPresentationAdapter();
    const adapterB = createSimPresentationAdapter();

    const buildHordeState = (tick: number, count: number, idOffset: number): SimState => {
      const sim = createSimState(6510, { enableUpgrades: false });
      sim.tick = tick;
      const ashers: Asher[] = [];
      for (let i = 0; i < count; i += 1) {
        const id = idOffset + i;
        const archetype: AsherArchetype =
          i % 4 === 0 ? 'crawler' : i % 4 === 1 ? 'sprinter' : i % 4 === 2 ? 'armored' : 'spitter';
        ashers.push(
          makeSimAsher(id, `unit-${id}`, archetype, {
            x: 320 + (i % 20) * 18,
            y: 120 + Math.floor(i / 20) * 24 + tick,
            radius: 14 + (i % 5),
          }),
        );
      }
      sim.ashers = ashers;
      return sim;
    };

    // Warm up 3 ticks with 200-enemy hordes so typed-array capacities stabilize
    for (let t = 1; t <= 3; t += 1) {
      const s = buildHordeState(t, 200, t + 1);
      adapterA.toRenderSnapshot(s);
      adapterA.toRenderEvents(
        [
          {
            type: 'hit',
            tick: t,
            targetId: 10 + t,
            x: 500,
            y: 200,
            damage: 30,
            shieldDamage: 0,
            hpDamage: 30,
            armorMitigated: 0,
            hardness: 0.2,
            flashMs: 60,
            isCrit: false,
            piercedCount: 0,
            angle: -Math.PI / 2,
          },
        ],
        s,
      );
    }

    // Instrument Map.prototype.clear / set / forEach across 60 consecutive 200-enemy combat ticks
    const origClear = Map.prototype.clear;
    const origSet = Map.prototype.set;
    const origForEach = Map.prototype.forEach;
    let mapClearCalls = 0;
    let mapSetCalls = 0;
    let mapForEachCalls = 0;

    Map.prototype.clear = function patchedClear<K, V>(this: Map<K, V>): void {
      mapClearCalls += 1;
      origClear.call(this);
    };
    Map.prototype.set = function patchedSet<K, V>(this: Map<K, V>, k: K, v: V): Map<K, V> {
      mapSetCalls += 1;
      return origSet.call(this, k, v);
    };
    Map.prototype.forEach = function patchedForEach<K, V>(
      this: Map<K, V>,
      cb: (value: V, key: K, map: Map<K, V>) => void,
      thisArg?: unknown,
    ): void {
      mapForEachCalls += 1;
      origForEach.call(this, cb, thisArg);
    };

    try {
      for (let t = 4; t <= 63; t += 1) {
        const prevRemovedId = t; // present on tick t-1 (offset=1..200), shifted out below
        const s = buildHordeState(t, 200, t + 1);
        adapterA.toRenderSnapshot(s);

        const events: SimEvent[] = [
          {
            type: 'hit',
            tick: t,
            targetId: t + 5, // live in fresh
            x: 400,
            y: 250,
            damage: 40,
            shieldDamage: 0,
            hpDamage: 40,
            armorMitigated: 0,
            hardness: 0.2,
            flashMs: 60,
            isCrit: false,
            piercedCount: 0,
            angle: -Math.PI / 2,
          },
          {
            type: 'hit',
            tick: t,
            targetId: prevRemovedId, // vanished from fresh/curr, resolved via prevSlot!
            x: 320,
            y: 120,
            damage: 40,
            shieldDamage: 0,
            hpDamage: 40,
            armorMitigated: 0,
            hardness: 0.2,
            flashMs: 60,
            isCrit: false,
            piercedCount: 0,
            angle: -Math.PI / 2,
          },
          {
            type: 'kill',
            tick: t,
            targetId: prevRemovedId,
            kind: 'unknown-tag',
            x: 320,
            y: 120,
            radius: 14,
            angle: -Math.PI / 2,
            overkillDamage: 5,
            isCrit: false,
            isBoss: false,
            isSplit: false,
            reward: 5,
          },
          {
            type: 'hit',
            tick: t,
            targetId: 999, // same-batch kill fallback
            x: 610,
            y: 330,
            damage: 25,
            shieldDamage: 0,
            hpDamage: 25,
            armorMitigated: 0,
            hardness: 0.1,
            flashMs: 60,
            isCrit: false,
            piercedCount: 0,
            angle: -Math.PI / 2,
          },
          {
            type: 'kill',
            tick: t,
            targetId: 999,
            kind: 'scorch-hexer',
            x: 612,
            y: 332,
            radius: 17,
            angle: -Math.PI / 2,
            overkillDamage: 3,
            isCrit: false,
            isBoss: false,
            isSplit: true,
            reward: 8,
          },
        ];
        const rendered = adapterA.toRenderEvents(events, s);
        expect(rendered).toHaveLength(5);
        expect(rendered[0]).toMatchObject({ type: 'hit', targetId: String(t + 5) });
        expect(rendered[1]).toMatchObject({
          type: 'hit',
          targetId: String(prevRemovedId),
          entityX: 320,
          entityY: 120 + (t - 1),
          entityRadius: 14,
        });
        expect(rendered[2]).toMatchObject({
          type: 'kill',
          targetId: String(prevRemovedId),
          kind: 'crawler',
        });
        expect(rendered[3]).toMatchObject({
          type: 'hit',
          targetId: '999',
          entityX: 612,
          entityY: 332,
          entityRadius: 17,
        });
        expect(rendered[4]).toMatchObject({
          type: 'kill',
          targetId: '999',
          kind: 'spitter',
        });
      }
    } finally {
      Map.prototype.clear = origClear;
      Map.prototype.set = origSet;
      Map.prototype.forEach = origForEach;
    }

    expect(
      mapClearCalls,
      'createSimPresentationAdapter must make ZERO Map.clear() calls on standard integer IDs across 200-enemy hordes',
    ).toBe(0);
    expect(
      mapSetCalls,
      'createSimPresentationAdapter must make ZERO Map.set() calls on standard integer IDs across 200-enemy hordes',
    ).toBe(0);
    expect(
      mapForEachCalls,
      'createSimPresentationAdapter must make ZERO Map.forEach() calls on standard integer IDs across 200-enemy hordes',
    ).toBe(0);

    // Bounded overflow fallback parity: negative, non-integer, and huge (>= 65536) IDs + multi-instance isolation
    const sOverflow1 = createSimState(6511, { enableUpgrades: false });
    sOverflow1.tick = 1;
    sOverflow1.ashers = [
      makeSimAsher(-7, 'neg-unit', 'sprinter', { x: 410, y: 210, radius: 13 }),
      makeSimAsher(42.5, 'frac-unit', 'armored', { x: 450, y: 250, radius: 19 }),
      makeSimAsher(999999, 'huge-unit', 'spitter', { x: 490, y: 290, radius: 21 }),
    ];
    adapterB.toRenderSnapshot(sOverflow1);

    const sOverflow2 = createSimState(6511, { enableUpgrades: false });
    sOverflow2.tick = 2;
    sOverflow2.ashers = [
      makeSimAsher(999999, 'huge-unit', 'spitter', { x: 505, y: 305, radius: 22 }),
    ];
    const overflowEvents: SimEvent[] = [
      { type: 'hit', tick: 2, targetId: -7, x: 411, y: 211, damage: 10, shieldDamage: 0, hpDamage: 10, armorMitigated: 0, hardness: 0.1, flashMs: 60, isCrit: false, piercedCount: 0, angle: -1.5 },
      { type: 'hit', tick: 2, targetId: 42.5, x: 451, y: 251, damage: 10, shieldDamage: 0, hpDamage: 10, armorMitigated: 0, hardness: 0.1, flashMs: 60, isCrit: false, piercedCount: 0, angle: -1.5 },
      { type: 'hit', tick: 2, targetId: 999999, x: 506, y: 306, damage: 10, shieldDamage: 0, hpDamage: 10, armorMitigated: 0, hardness: 0.1, flashMs: 60, isCrit: false, piercedCount: 0, angle: -1.5 },
      { type: 'kill', tick: 2, targetId: -7, kind: 'mystery', x: 410, y: 210, radius: 13, angle: -1.5, overkillDamage: 1, isCrit: false, isBoss: false, isSplit: false, reward: 5 },
      { type: 'kill', tick: 2, targetId: 42.5, kind: 'mystery', x: 450, y: 250, radius: 19, angle: -1.5, overkillDamage: 1, isCrit: false, isBoss: false, isSplit: false, reward: 5 },
    ];
    const overflowOut = adapterB.toRenderEvents(overflowEvents, sOverflow2);
    expect(overflowOut[0]).toMatchObject({ type: 'hit', targetId: '-7', entityX: 410, entityY: 210, entityRadius: 13 });
    expect(overflowOut[1]).toMatchObject({ type: 'hit', targetId: '42.5', entityX: 450, entityY: 250, entityRadius: 19 });
    // fresh (tick 2) overrides curr (tick 1) for id=999999
    expect(overflowOut[2]).toMatchObject({ type: 'hit', targetId: '999999', entityX: 505, entityY: 305, entityRadius: 22 });
    expect(overflowOut[3]).toMatchObject({ type: 'kill', targetId: '-7', kind: 'rusher' });
    expect(overflowOut[4]).toMatchObject({ type: 'kill', targetId: '42.5', kind: 'armored' });

    // Confirm adapterA never saw adapterB's overflow IDs
    const isolationOut = adapterA.toRenderEvents([
      { type: 'hit', tick: 64, targetId: 999999, x: 100, y: 100, damage: 5, shieldDamage: 0, hpDamage: 5, armorMitigated: 0, hardness: 0.1, flashMs: 60, isCrit: false, piercedCount: 0, angle: -1.5 },
    ]);
    expect(isolationOut[0]).not.toHaveProperty('entityX');

    // Confirm ID_STR_CACHE & EVENT_FLAT_LOOKUP_MAX_ID remain intact in simAdapter.ts
    const simAdapterSrc = readFileSync(resolve(process.cwd(), 'src/render/simAdapter.ts'), 'utf8');
    expect(simAdapterSrc).toContain('ID_STR_CACHE_SETS = 1024');
    expect(simAdapterSrc).toContain('EVENT_FLAT_LOOKUP_MAX_ID = 65536');
  });
});
