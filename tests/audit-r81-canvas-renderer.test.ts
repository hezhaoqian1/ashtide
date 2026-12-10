import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type {
  RenderEnemySnapshot,
  RenderWorldSnapshot,
  WeaponKind,
} from '../src/render/contracts.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';

// ---------------------------------------------------------------------------
// Exact Float & 8-Bit sRGB WCAG 1.4.11 & 2.3.1 Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const DARK_BACKING_HEX = 0x0d1015;
const DARK_BACKING_CSS = '#0D1015';
const MIN_WCAG_CR = 3.05;
const MAX_SUPPRESSED_DELTA_L = 0.09;
const TWO_PI = Math.PI * 2;
const POUNCE_PULSE_HZ = 1.8;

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

function buildAuditSurfaces(): AuditSurface[] {
  const warderOnRgb = unpackHex(0x2dd4bf);
  const slate4e = unpackHex(0x4e5460);
  const w1f = blendFloat(warderOnRgb, 0.14, slate4e);
  const w2f = blendFloat(warderOnRgb, 0.14, w1f);
  const w18 = blend8Bit(warderOnRgb, 0.14, slate4e);
  const w28 = blend8Bit(warderOnRgb, 0.14, w18);

  return [
    { label: '#181c23', f: unpackHex(0x181c23), b8: unpackHex(0x181c23) },
    { label: '#25282d', f: unpackHex(0x25282d), b8: unpackHex(0x25282d) },
    { label: '#25282f', f: unpackHex(0x25282f), b8: unpackHex(0x25282f) },
    { label: '#333845', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#4e5460', f: unpackHex(0x4e5460), b8: unpackHex(0x4e5460) },
    { label: '#4e5460+2xWarderON', f: w2f, b8: w28 },
    { label: '#6c6658', f: unpackHex(0x6c6658), b8: unpackHex(0x6c6658) },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
    { label: '#fffdf7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
  ];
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
  readonly anticlockwise: boolean;
}

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly points: readonly Point2D[];
  readonly arcs: readonly SpyArc[];
  readonly rect?: readonly [number, number, number, number];
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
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

  interface CtxState {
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

  let st: CtxState = {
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
  const stack: CtxState[] = [];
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
      sAngle: number,
      eAngle: number,
    ): void {
      checkFinite(x, y, rx, ry, rot, sAngle, eAngle);
    },
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    clip(): void {},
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
        rect: [x, y, w, h],
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    fillText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
    strokeText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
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
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
  };
}

function makeA11y(intensity: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: intensity > 0,
    flashIntensity: intensity,
  };
}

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
    height: 960,
    road: { left: 280, right: 1000, top: 0, bottom: 960, orientation: 'vertical' },
    phase: 'combat',
    tide: 11,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 12,
    turret: {
      x: 640,
      y: 860,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 20,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
    ...overrides,
  };
}

function makeDamageItem(
  id: number,
  tier: DamageNumberItem['tier'],
  overrides: Partial<DamageNumberItem> = {},
): DamageNumberItem {
  return {
    id,
    text: tier === 'crit' ? '240!' : '48',
    damage: tier === 'crit' ? 240 : 48,
    targetId: null,
    tier,
    x: 640,
    y: 360,
    originX: 620,
    originY: 380,
    color:
      tier === 'crit'
        ? PALETTE.damageNumber.crit
        : tier === 'armored'
          ? PALETTE.damageNumber.armored
          : PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    scale: 1,
    alpha: 1,
    slashAlpha: tier === 'crit' ? 0.9 : 0,
    tiltRad: 0,
    fontSizePx: tier === 'crit' ? 30 : 22,
    boxWidth: 52,
    boxHeight: 28,
    ageMs: 20,
    lifetimeMs: 650,
    comboIndex: 0,
    ...overrides,
  };
}

interface RendererDecisionInternals {
  slashDecisionCount: number;
  baselineDecisionCount: number;
  particleDecisionCount: number;
  muzzleFlashDecisionCount: number;
}

// ---------------------------------------------------------------------------
// R81 CanvasRenderer Batch Fix Suite (All 6 Defects)
// ---------------------------------------------------------------------------

describe('R81 CanvasRenderer Unlock Batch Fixes (All 6 Defects)', () => {
  // -------------------------------------------------------------------------
  // 1. [db4083cb #2 · P1] #10 flare-skitter red-zone (y >= 600) pounce arc
  // -------------------------------------------------------------------------
  it('1. [db4083cb #2 · P1] renders screen-aligned lower-prow near-detonation warning arc for alive non-Boss #10 flare-skitter at y >= 600 with reducedMotion time-invariance, WCAG >= 3.05:1, and 101-step monotonicity', () => {
    const surfaces = buildAuditSurfaces();
    const peakMs = (1000 / POUNCE_PULSE_HZ) * 0.25; // sin = +1
    const troughMs = (1000 / POUNCE_PULSE_HZ) * 0.75; // sin = -1
    const backStartRad = (5 * Math.PI) / 180;
    const backEndRad = (175 * Math.PI) / 180;
    const fgStartRad = (8 * Math.PI) / 180;
    const fgEndRad = (172 * Math.PI) / 180;

    const findPounceArcs = (ops: readonly SpyOp[], enemy: RenderEnemySnapshot): readonly SpyOp[] => {
      const expectedX = Number.isFinite(enemy.x) ? enemy.x : 0;
      const expectedY = Number.isFinite(enemy.y) ? enemy.y : 0;
      return ops.filter(
        (op) =>
          op.op === 'stroke' &&
          Math.abs(op.tx - expectedX) < 1e-3 &&
          Math.abs(op.ty - expectedY) < 1e-3 &&
          Math.abs(op.rot) < 1e-4 &&
          op.arcs.length === 1 &&
          Math.abs(op.arcs[0]!.x) < 1e-3 &&
          Math.abs(op.arcs[0]!.y) < 1e-3 &&
          op.arcs[0]!.startAngle > 0 &&
          op.arcs[0]!.endAngle < Math.PI &&
          op.arcs[0]!.r >= enemy.radius * 1.4,
      );
    };

    const renderSkitter = (
      enemy: RenderEnemySnapshot,
      intensity: number,
      elapsedMs: number,
      reducedMotion = false,
    ) => {
      const pipe = new FeedbackPipeline({ seed: 8101, accessibility: makeA11y(intensity) });
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(elapsedMs, { enemies: [enemy] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: true,
        reducedMotion,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      return spy.ops;
    };

    // 1A. y=300 vs y=760 clearly differs; y<600 / NaN / dead / Boss / non-volatile emit 0 pounce arcs
    const r = 12;
    const skitter300 = makeEnemy({
      id: 'fs-300',
      kind: 'rusher',
      species: 'flare-skitter',
      y: 300,
      radius: r,
      selfDestructOnAttack: true,
      eliteAffix: 'surge',
    });
    const skitter760 = makeEnemy({
      id: 'fs-760',
      kind: 'rusher',
      species: 'flare-skitter',
      y: 760,
      radius: r,
      selfDestructOnAttack: true,
      eliteAffix: 'surge',
    });

    const ops300 = renderSkitter(skitter300, 1.0, peakMs);
    const ops760 = renderSkitter(skitter760, 1.0, peakMs);
    expect(findPounceArcs(ops300, skitter300)).toHaveLength(0);
    const arcs760 = findPounceArcs(ops760, skitter760);
    expect(arcs760, 'y=760 flare-skitter must emit Pass-1 backing + Pass-2 foreground pounce arcs').toHaveLength(2);
    expect(ops760.length).toBeGreaterThan(ops300.length);

    // Gating edge cases
    for (const gated of [
      makeEnemy({ id: 'fs-599', kind: 'rusher', species: 'flare-skitter', y: 599.9, radius: r, selfDestructOnAttack: true }),
      makeEnemy({ id: 'fs-nan', kind: 'rusher', species: 'flare-skitter', y: Number.NaN, radius: r, selfDestructOnAttack: true }),
      makeEnemy({ id: 'fs-dead', kind: 'rusher', species: 'flare-skitter', y: 700, hp: 0, radius: r, selfDestructOnAttack: true }),
      makeEnemy({ id: 'fs-boss', kind: 'boss', isBoss: true, species: 'flare-skitter', y: 700, radius: r, selfDestructOnAttack: true }),
      makeEnemy({ id: 'fs-calm', kind: 'rusher', species: 'flare-skitter', y: 700, radius: r, selfDestructOnAttack: false }),
      makeEnemy({ id: 'other-sp', kind: 'rusher', species: 'kiln-ram', y: 700, radius: r, selfDestructOnAttack: true }),
    ]) {
      expect(findPounceArcs(renderSkitter(gated, 1.0, peakMs), gated), gated.id).toHaveLength(0);
    }

    // 1B. Exact Pass-1 & Pass-2 geometry, draw order, 1.8Hz cadence, and clearance below upper affixes & HP bar
    const [bk760, fg760] = arcs760 as [SpyOp, SpyOp];
    const expectedPeakR = r * 1.46 + 4.0 + 0.45;
    expect(bk760.order).toBeLessThan(fg760.order);
    expect(bk760.color.toUpperCase()).toBe(DARK_BACKING_CSS);
    expect(bk760.alpha).toBeCloseTo(0.84, 5);
    expect(bk760.lineWidth).toBeCloseTo(3.4, 5);
    expect(bk760.arcs[0]!.r).toBeCloseTo(expectedPeakR, 5);
    expect(bk760.arcs[0]!.startAngle).toBeCloseTo(backStartRad, 5);
    expect(bk760.arcs[0]!.endAngle).toBeCloseTo(backEndRad, 5);

    expect(fg760.color.toUpperCase()).toBe('#FBA83C');
    expect(fg760.alpha).toBeCloseTo(0.97, 5);
    expect(fg760.lineWidth).toBeCloseTo(1.6, 5);
    expect(fg760.arcs[0]!.r).toBeCloseTo(expectedPeakR, 5);
    expect(fg760.arcs[0]!.startAngle).toBeCloseTo(fgStartRad, 5);
    expect(fg760.arcs[0]!.endAngle).toBeCloseTo(fgEndRad, 5);

    // Lower-prow y coordinates strictly positive (> 0), clearing upper-shoulder affixes (y < 0) & HP bar (y < 0)
    expect(expectedPeakR * Math.sin(backStartRad)).toBeGreaterThan(1.5);

    const troughArcs = findPounceArcs(renderSkitter(skitter760, 1.0, troughMs), skitter760);
    expect(troughArcs).toHaveLength(2);
    expect(troughArcs[1]!.arcs[0]!.r).toBeCloseTo(r * 1.46 + 4.0, 5);
    expect(troughArcs[1]!.alpha).toBeCloseTo(0.94, 5);

    // 1C. reducedMotion=true & Flash-OFF time-invariance (constant pounceArcR = r*1.46 + 4.0, pouncePulse01 = 0)
    const steadyTimestamps = [0, peakMs, 277.78, troughMs, 833.33] as const;
    const rmBaseline = renderSkitter(skitter760, 1.0, steadyTimestamps[0], true);
    const rmBaselineArcs = findPounceArcs(rmBaseline, skitter760);
    expect(rmBaselineArcs).toHaveLength(2);
    expect(rmBaselineArcs[1]!.arcs[0]!.r).toBeCloseTo(r * 1.46 + 4.0, 6);
    expect(rmBaselineArcs[1]!.alpha).toBeCloseTo(0.94, 6);
    for (const t of steadyTimestamps) {
      const rmOps = renderSkitter(skitter760, 1.0, t, true);
      expect(rmOps, `reducedMotion=true must be time-invariant at t=${t}`).toEqual(rmBaseline);

      const offOps = renderSkitter(skitter760, 0, t, false);
      const offArcs = findPounceArcs(offOps, skitter760);
      expect(offArcs).toHaveLength(2);
      expect(offArcs[1]!.arcs[0]!.r).toBeCloseTo(r * 1.46 + 4.0, 6);
      expect(offArcs[1]!.alpha).toBeCloseTo(0.9, 6);
      expect(offArcs[1]!.color.toUpperCase()).toBe('#D99226');
      expect(rgbLum(unpackHex(parseCssHex(offArcs[1]!.color)!))).toBeLessThanOrEqual(0.55);
    }

    // 1D. 101-step monotonicity (0%..100%) + WCAG >= 3.05:1 float & 8-bit over all surfaces
    const bkRgb = unpackHex(DARK_BACKING_HEX);
    const asphaltRgb = unpackHex(0x25282f);
    let prevR = -1;
    let prevG = -1;
    let prevB = -1;
    let prevAlpha = -1;
    let prevArcR = -1;
    let prevLumF = -1;
    let prevLum8 = -1;
    for (let step = 0; step <= 100; step += 1) {
      const intensity = step / 100;
      const arcs = findPounceArcs(renderSkitter(skitter760, intensity, peakMs, false), skitter760);
      expect(arcs).toHaveLength(2);
      const [bk, fg] = arcs as [SpyOp, SpyOp];
      const rgb = unpackHex(parseCssHex(fg.color)!);
      expect(rgb[0], `step ${step}% R monotonic`).toBeGreaterThanOrEqual(prevR);
      expect(rgb[1], `step ${step}% G monotonic`).toBeGreaterThanOrEqual(prevG);
      expect(rgb[2], `step ${step}% B monotonic`).toBeGreaterThanOrEqual(prevB);
      expect(fg.alpha, `step ${step}% alpha monotonic`).toBeGreaterThanOrEqual(prevAlpha - 1e-12);
      expect(fg.arcs[0]!.r, `step ${step}% arcR monotonic`).toBeGreaterThanOrEqual(prevArcR - 1e-12);

      const effBkAspF = blendFloat(bkRgb, bk.alpha, asphaltRgb);
      const effBkAsp8 = blend8Bit(bkRgb, bk.alpha, asphaltRgb);
      const lumF = rgbLum(blendFloat(rgb, fg.alpha, effBkAspF));
      const lum8 = rgbLum(blend8Bit(rgb, fg.alpha, effBkAsp8));
      expect(lumF, `step ${step}% float lum monotonic`).toBeGreaterThanOrEqual(prevLumF - 1e-12);
      expect(lum8, `step ${step}% 8-bit lum monotonic`).toBeGreaterThanOrEqual(prevLum8 - 1e-12);

      if (step === 0 || step === 1 || step === 50 || step === 100) {
        for (const surf of surfaces) {
          const effBgF = blendFloat(bkRgb, bk.alpha, surf.f);
          const effBg8 = blend8Bit(bkRgb, bk.alpha, surf.b8);
          const crF = contrastRatio(rgbLum(blendFloat(rgb, fg.alpha, effBgF)), rgbLum(effBgF));
          const cr8 = contrastRatio(rgbLum(blend8Bit(rgb, fg.alpha, effBg8)), rgbLum(effBg8));
          expect(crF, `pounce@${step}% float CR on ${surf.label}`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          expect(cr8, `pounce@${step}% 8-bit CR on ${surf.label}`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        }
      }

      prevR = rgb[0];
      prevG = rgb[1];
      prevB = rgb[2];
      prevAlpha = fg.alpha;
      prevArcR = fg.arcs[0]!.r;
      prevLumF = lumF;
      prevLum8 = lum8;
    }
  });

  // -------------------------------------------------------------------------
  // 2. [R79-F2 · P1] Suppressed strobe non-flash cue 0% -> 1%..100% monotonicity
  // -------------------------------------------------------------------------
  it('2. [R79-F2 · P1] eliminates 0% -> 1% binary alpha cliff & -26% luminance inversion on suppressed strobe r+2.5 perimeter cue while keeping combined |ΔL| < 0.09', () => {
    const surfaces = buildAuditSurfaces();
    const target = makeEnemy({
      id: 'sup-mono',
      kind: 'crawler',
      x: 640,
      y: 340,
      radius: 18,
    });
    const bg25 = unpackHex(0x25282f);

    for (const hitKind of [
      { label: 'soft', hardness: 0.2, armorMitigated: false, cueHex: PALETTE.feedback.nonFlashSoftCue.toUpperCase() },
      { label: 'hard', hardness: 0.8, armorMitigated: true, cueHex: PALETTE.feedback.nonFlashHardCue.toUpperCase() },
    ] as const) {
      let prevCueAlpha = -1;
      let prevPerimLumF = -1;
      let prevPerimLum8 = -1;
      let prevCombinedLumF = -1;
      let prevCombinedLum8 = -1;

      for (let step = 0; step <= 100; step += 1) {
        const intensity = step / 100;
        const pipe = new FeedbackPipeline({ seed: 8102, accessibility: makeA11y(intensity) });
        pipe.hitFlash.trigger(target.id, hitKind.hardness, hitKind.armorMitigated);
        pipe.hitFlash.update(100);
        pipe.hitFlash.trigger(target.id, hitKind.hardness, hitKind.armorMitigated);
        const flashState = pipe.hitFlash.getFlashState(target.id, pipe.accessibility);
        expect(flashState.suppressedStrobe).toBe(true);

        const spy = createCanvasSpy();
        new CanvasRenderer().render(spy.ctx, makeSnapshot(100, { enemies: [target] }), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
          showEnemyBars: false,
        });

        const cueStrokes = spy.ops.filter(
          (op) => op.op === 'stroke' && op.color.toUpperCase() === hitKind.cueHex,
        );
        expect(cueStrokes, `${hitKind.label}@${step}% must emit single perimeter cue stroke`).toHaveLength(1);
        const cueAlpha = cueStrokes[0]!.alpha;
        expect(cueAlpha, `${hitKind.label}@${step}% cueAlpha <= 0.055`).toBeLessThanOrEqual(0.055 + 1e-9);
        expect(cueAlpha, `${hitKind.label}@${step}% cueAlpha must NEVER drop vs prior step`).toBeGreaterThanOrEqual(
          prevCueAlpha - 1e-12,
        );

        const cueRgb = unpackHex(parseCssHex(cueStrokes[0]!.color)!);
        const perimLumF = rgbLum(blendFloat(cueRgb, cueAlpha, bg25));
        const perimLum8 = rgbLum(blend8Bit(cueRgb, cueAlpha, bg25));
        expect(perimLumF, `${hitKind.label}@${step}% perimeter float lum monotonic`).toBeGreaterThanOrEqual(
          prevPerimLumF - 1e-12,
        );
        expect(perimLum8, `${hitKind.label}@${step}% perimeter 8-bit lum monotonic`).toBeGreaterThanOrEqual(
          prevPerimLum8 - 1e-12,
        );

        const whiteFills = spy.ops.filter(
          (op) => op.op === 'fill' && op.color.toUpperCase() === PALETTE.feedback.hitFlash.toUpperCase(),
        );
        const whiteAlpha = whiteFills.length > 0 ? whiteFills[0]!.alpha : 0;
        const whiteRgb = unpackHex(0xfffdf7);
        const combF = blendFloat(cueRgb, cueAlpha, blendFloat(whiteRgb, whiteAlpha, bg25));
        const comb8 = blend8Bit(cueRgb, cueAlpha, blend8Bit(whiteRgb, whiteAlpha, bg25));
        expect(rgbLum(combF), `${hitKind.label}@${step}% combined float lum monotonic`).toBeGreaterThanOrEqual(
          prevCombinedLumF - 1e-12,
        );
        expect(rgbLum(comb8), `${hitKind.label}@${step}% combined 8-bit lum monotonic`).toBeGreaterThanOrEqual(
          prevCombinedLum8 - 1e-12,
        );

        if (step === 0 || step === 1 || step === 11 || step === 12 || step === 100) {
          for (const surf of surfaces) {
            const outF = blendFloat(cueRgb, cueAlpha, blendFloat(whiteRgb, whiteAlpha, surf.f));
            const out8 = blend8Bit(cueRgb, cueAlpha, blend8Bit(whiteRgb, whiteAlpha, surf.b8));
            expect(
              Math.abs(rgbLum(outF) - rgbLum(surf.f)),
              `${hitKind.label}@${step}% float |ΔL| on ${surf.label}`,
            ).toBeLessThan(MAX_SUPPRESSED_DELTA_L);
            expect(
              Math.abs(rgbLum(out8) - rgbLum(surf.b8)),
              `${hitKind.label}@${step}% 8-bit |ΔL| on ${surf.label}`,
            ).toBeLessThan(MAX_SUPPRESSED_DELTA_L);
          }
        }

        prevCueAlpha = cueAlpha;
        prevPerimLumF = perimLumF;
        prevPerimLum8 = perimLum8;
        prevCombinedLumF = rgbLum(combF);
        prevCombinedLum8 = rgbLum(comb8);
      }
    }
  });

  // -------------------------------------------------------------------------
  // 3. [R80-F7 · P1] Monotonic RGB ramps in FLASH_PALETTE_CACHE
  // -------------------------------------------------------------------------
  it('3. [R80-F7 · P1] makes warderTeal, warderAuraDisc, and sparkArmored strictly monotonic across R, G, and B (0%..100%) with WCAG >= 3.05:1 armored sparks', () => {
    const surfaces = buildAuditSurfaces();
    const warder = makeEnemy({
      id: 'w-mono',
      kind: 'armored',
      species: 'ash-warder',
      x: 640,
      y: 340,
      radius: 20,
      shield: 48,
      maxShield: 48,
      bulwarkAuraRadius: 101.25,
    });

    // 3A. #9 ash-warder warderAuraDisc (#2DA89A -> #2DD4BF) and warderTeal (#2DA89D -> #2DD4BF)
    let prevDiscRgb: RgbTuple = [-1, -1, -1];
    let prevTealRgb: RgbTuple = [-1, -1, -1];
    for (let step = 0; step <= 100; step += 1) {
      const intensity = step / 100;
      const pipe = new FeedbackPipeline({ seed: 8103, accessibility: makeA11y(intensity) });
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(1000, { enemies: [warder] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });

      const auraDisc = spy.ops.find(
        (op) =>
          op.op === 'fill' &&
          op.arcs.some(
            (a) =>
              Math.abs(a.x - warder.x) < 1e-3 &&
              Math.abs(a.y - warder.y) < 1e-3 &&
              Math.abs(a.r - 101.25) < 0.05,
          ),
      );
      expect(auraDisc, `warderAuraDisc present at ${step}%`).toBeDefined();
      const discRgb = unpackHex(parseCssHex(auraDisc!.color)!);
      expect(discRgb[0], `warderAuraDisc ${step}% R monotonic`).toBeGreaterThanOrEqual(prevDiscRgb[0]);
      expect(discRgb[1], `warderAuraDisc ${step}% G monotonic`).toBeGreaterThanOrEqual(prevDiscRgb[1]);
      expect(discRgb[2], `warderAuraDisc ${step}% B monotonic`).toBeGreaterThanOrEqual(prevDiscRgb[2]);

      const shieldArcs = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          Math.abs(op.tx - warder.x) < 1e-3 &&
          Math.abs(op.ty - warder.y) < 1e-3 &&
          op.arcs.length === 1 &&
          Math.abs(op.arcs[0]!.endAngle - Math.PI * 0.56) < 0.02 &&
          op.color.toUpperCase() !== PALETTE.damageNumber.stroke.toUpperCase(),
      );
      expect(shieldArcs, `warderTeal shield arc present at ${step}%`).toHaveLength(1);
      const tealRgb = unpackHex(parseCssHex(shieldArcs[0]!.color)!);
      expect(tealRgb[0], `warderTeal ${step}% R monotonic`).toBeGreaterThanOrEqual(prevTealRgb[0]);
      expect(tealRgb[1], `warderTeal ${step}% G monotonic`).toBeGreaterThanOrEqual(prevTealRgb[1]);
      expect(tealRgb[2], `warderTeal ${step}% B monotonic`).toBeGreaterThanOrEqual(prevTealRgb[2]);

      if (step === 0) {
        expect(auraDisc!.color.toUpperCase()).toBe('#2DA89A');
        expect(shieldArcs[0]!.color.toUpperCase()).toBe('#2DA89D');
      } else if (step === 100) {
        expect(auraDisc!.color.toUpperCase()).toBe('#2DD4BF');
        expect(shieldArcs[0]!.color.toUpperCase()).toBe('#2DD4BF');
      }
      prevDiscRgb = discRgb;
      prevTealRgb = tealRgb;
    }

    // 3B. Armored hit_spark (sparkArmored) 101-step RGB monotonicity + WCAG >= 3.05:1 over #0D1015@0.88
    let prevArmRgb: RgbTuple = [-1, -1, -1];
    let prevArmLumF = -1;
    let prevArmLum8 = -1;
    const bkRgb = unpackHex(DARK_BACKING_HEX);
    const aspRgb = unpackHex(0x25282d);
    for (let step = 0; step <= 100; step += 1) {
      const intensity = step / 100;
      const pipe = new FeedbackPipeline({ seed: 8104, accessibility: makeA11y(intensity) });
      pipe.particles.emitHitSparks(640, 340, -Math.PI / 2, { isCrit: false, armorMitigated: true });
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const sparkStrokes = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.points.length === 2 &&
          Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 340) < 0.5 &&
          op.color.toUpperCase() !== DARK_BACKING_CSS,
      );
      expect(sparkStrokes.length).toBeGreaterThanOrEqual(1);
      const coreStroke = sparkStrokes[sparkStrokes.length - 1]!;
      const armRgb = unpackHex(parseCssHex(coreStroke.color)!);
      expect(armRgb[0], `sparkArmored ${step}% R monotonic`).toBeGreaterThanOrEqual(prevArmRgb[0]);
      expect(armRgb[1], `sparkArmored ${step}% G monotonic`).toBeGreaterThanOrEqual(prevArmRgb[1]);
      expect(armRgb[2], `sparkArmored ${step}% B monotonic`).toBeGreaterThanOrEqual(prevArmRgb[2]);

      const ebF = blendFloat(bkRgb, 0.88, aspRgb);
      const eb8 = blend8Bit(bkRgb, 0.88, aspRgb);
      const lumF = rgbLum(blendFloat(armRgb, coreStroke.alpha, ebF));
      const lum8 = rgbLum(blend8Bit(armRgb, coreStroke.alpha, eb8));
      expect(lumF, `sparkArmored ${step}% float lum monotonic`).toBeGreaterThanOrEqual(prevArmLumF - 1e-12);
      expect(lum8, `sparkArmored ${step}% 8-bit lum monotonic`).toBeGreaterThanOrEqual(prevArmLum8 - 1e-12);

      if (step === 0) {
        // Must NOT fall back to amber #D99226; must be steel-blue muted ramp <= #9FB0C2 in all channels
        expect(coreStroke.color.toUpperCase()).not.toBe('#D99226');
        expect(armRgb[0]).toBeLessThanOrEqual(159);
        expect(armRgb[1]).toBeLessThanOrEqual(176);
        expect(armRgb[2]).toBeLessThanOrEqual(194);
        expect(rgbLum(armRgb)).toBeLessThanOrEqual(0.55);
        for (const surf of surfaces) {
          const effBgF = blendFloat(bkRgb, 0.88, surf.f);
          const effBg8 = blend8Bit(bkRgb, 0.88, surf.b8);
          expect(
            contrastRatio(rgbLum(blendFloat(armRgb, coreStroke.alpha, effBgF)), rgbLum(effBgF)),
            `sparkArmored@0% float CR on ${surf.label}`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          expect(
            contrastRatio(rgbLum(blend8Bit(armRgb, coreStroke.alpha, effBg8)), rgbLum(effBg8)),
            `sparkArmored@0% 8-bit CR on ${surf.label}`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        }
      } else if (step === 100) {
        expect(coreStroke.color.toUpperCase()).toBe(PALETTE.damageNumber.armored.toUpperCase());
      }

      prevArmRgb = armRgb;
      prevArmLumF = lumF;
      prevArmLum8 = lum8;
    }

    // Normal spark at 0% still resolves to MUTED_HIT_SPARK (#D99226)
    const normPipe = new FeedbackPipeline({ seed: 8105, accessibility: makeA11y(0) });
    normPipe.particles.emitHitSparks(640, 340, -Math.PI / 2, { isCrit: false, armorMitigated: false });
    const normSpy = createCanvasSpy();
    new CanvasRenderer().render(normSpy.ctx, makeSnapshot(0), normPipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    const normCore = normSpy.ops.filter(
      (op) =>
        op.op === 'stroke' &&
        op.points.length === 2 &&
        Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 340) < 0.5 &&
        op.color.toUpperCase() !== DARK_BACKING_CSS,
    );
    expect(normCore[normCore.length - 1]!.color.toUpperCase()).toBe('#D99226');
  });

  // -------------------------------------------------------------------------
  // 4. [R81-F1 · P1] ash_ring inner ring Pass-1 backing + bone-ash ramp
  // -------------------------------------------------------------------------
  it('4. [R81-F1 · P1] emits Pass-1 #0D1015 dark backing annulus for bright ash_ring inner ring with monotonic #A9A090->#C4B9A6 ramp (CR >= 3.5:1 on #25282D & #6C6658), keeping throttled !isBright unbacked', () => {
    const bkRgb = unpackHex(DARK_BACKING_HEX);
    const aspRgb = unpackHex(0x25282d);
    const markRgb = unpackHex(0x6c6658);
    const allSurfaces = buildAuditSurfaces();

    let prevRgb: RgbTuple = [-1, -1, -1];
    let prevAlpha = -1;
    let prevLumF = -1;
    let prevLum8 = -1;

    for (let step = 0; step <= 100; step += 1) {
      const intensity = step / 100;
      const pipe = new FeedbackPipeline({ seed: 8106, accessibility: makeA11y(intensity) });
      pipe.particles.emitKillBurst(640, 340, 24, -Math.PI / 2, { isBoss: false });
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);

      const ringBackings = spy.ops.filter(
        (op) =>
          op.op === 'fill' &&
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

      expect(ringBackings, `step ${step}%: bright ash_ring emits BOTH outer + inner backing annuli`).toHaveLength(2);
      expect(ringFgs).toHaveLength(2);

      const [outerBk, innerBk] = ringBackings as [SpyOp, SpyOp];
      const [outerFg, innerFg] = ringFgs as [SpyOp, SpyOp];

      // Strict Pass-1 before Pass-2 ordering
      expect(Math.max(outerBk.order, innerBk.order)).toBeLessThan(Math.min(outerFg.order, innerFg.order));

      // Inner backing geometry + WHATWG CCW inner arc
      const innerR = innerFg.arcs[0]!.r;
      const expectedInnerBkHalfW = (innerFg.lineWidth + 2.0) * 0.5;
      expect(innerBk.arcs).toHaveLength(2);
      expect(innerBk.arcs[0]!.r - innerR).toBeCloseTo(expectedInnerBkHalfW, 4);
      expect(innerR - innerBk.arcs[1]!.r).toBeCloseTo(expectedInnerBkHalfW, 4);
      expect(innerBk.arcs[0]!.anticlockwise).toBe(false);
      expect(innerBk.arcs[1]!.startAngle).toBeCloseTo(TWO_PI, 6);
      expect(innerBk.arcs[1]!.endAngle).toBeCloseTo(0, 6);
      expect(innerBk.arcs[1]!.anticlockwise).toBe(true);
      expect(innerBk.alpha).toBeCloseTo(0.88, 4);

      // Bone-ash ramp #A9A090 -> #C4B9A6 at 0.68 + 0.18 * safeFlashIntensity
      const rgb = unpackHex(parseCssHex(innerFg.color)!);
      expect(innerFg.alpha).toBeCloseTo(0.68 + 0.18 * intensity, 5);
      expect(rgb[0], `ashRingInner ${step}% R monotonic`).toBeGreaterThanOrEqual(prevRgb[0]);
      expect(rgb[1], `ashRingInner ${step}% G monotonic`).toBeGreaterThanOrEqual(prevRgb[1]);
      expect(rgb[2], `ashRingInner ${step}% B monotonic`).toBeGreaterThanOrEqual(prevRgb[2]);
      expect(innerFg.alpha).toBeGreaterThanOrEqual(prevAlpha - 1e-12);

      const ebAspF = blendFloat(bkRgb, innerBk.alpha, aspRgb);
      const ebAsp8 = blend8Bit(bkRgb, innerBk.alpha, aspRgb);
      const lumF = rgbLum(blendFloat(rgb, innerFg.alpha, ebAspF));
      const lum8 = rgbLum(blend8Bit(rgb, innerFg.alpha, ebAsp8));
      expect(lumF).toBeGreaterThanOrEqual(prevLumF - 1e-12);
      expect(lum8).toBeGreaterThanOrEqual(prevLum8 - 1e-12);

      if (step === 0 || step === 50 || step === 100) {
        if (step === 0) {
          expect(innerFg.color.toUpperCase()).toBe('#A9A090');
          expect(rgbLum(rgb)).toBeLessThanOrEqual(0.55);
        } else if (step === 100) {
          expect(innerFg.color.toUpperCase()).toBe('#C4B9A6');
        }
        // >= 3.5:1 over #25282D and #6C6658
        for (const [label, bg] of [
          ['#25282D', aspRgb],
          ['#6C6658', markRgb],
        ] as const) {
          const ebF = blendFloat(bkRgb, innerBk.alpha, bg);
          const eb8 = blend8Bit(bkRgb, innerBk.alpha, bg);
          expect(
            contrastRatio(rgbLum(blendFloat(rgb, innerFg.alpha, ebF)), rgbLum(ebF)),
            `ashRingInner@${step}% float CR on ${label}`,
          ).toBeGreaterThanOrEqual(3.5);
          expect(
            contrastRatio(rgbLum(blend8Bit(rgb, innerFg.alpha, eb8)), rgbLum(eb8)),
            `ashRingInner@${step}% 8-bit CR on ${label}`,
          ).toBeGreaterThanOrEqual(3.5);
        }
        // >= 3.05:1 across all surfaces including #BC8025 & #FFFDF7
        for (const surf of allSurfaces) {
          const ebF = blendFloat(bkRgb, innerBk.alpha, surf.f);
          const eb8 = blend8Bit(bkRgb, innerBk.alpha, surf.b8);
          expect(
            contrastRatio(rgbLum(blendFloat(rgb, innerFg.alpha, ebF)), rgbLum(ebF)),
            `ashRingInner@${step}% float CR on ${surf.label}`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          expect(
            contrastRatio(rgbLum(blend8Bit(rgb, innerFg.alpha, eb8)), rgbLum(eb8)),
            `ashRingInner@${step}% 8-bit CR on ${surf.label}`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        }
      }

      prevRgb = rgb;
      prevAlpha = innerFg.alpha;
      prevLumF = lumF;
      prevLum8 = lum8;
    }

    // Throttled (!isBright) ash_ring MUST emit ZERO #0D1015 dark backing and keep muted inner color & alpha
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({ seed: 8107, accessibility: makeA11y(1.0) });
    pipe.particles.emitKillBurst(400, 200, 20, -Math.PI / 2, { isBoss: false });
    renderer.render(createCanvasSpy().ctx, makeSnapshot(0), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    pipe.step(100);
    pipe.particles.emitKillBurst(640, 340, 24, -Math.PI / 2, { isBoss: false });
    const throttledSpy = createCanvasSpy();
    renderer.render(throttledSpy.ctx, makeSnapshot(100), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    const throttledBk = throttledSpy.ops.filter(
      (op) =>
        op.color.toUpperCase() === DARK_BACKING_CSS &&
        op.arcs.length >= 1 &&
        Math.hypot(op.arcs[0]!.x - 640, op.arcs[0]!.y - 340) < 0.5,
    );
    const throttledFgs = throttledSpy.ops.filter(
      (op) =>
        op.op === 'stroke' &&
        op.arcs.length === 1 &&
        Math.hypot(op.arcs[0]!.x - 640, op.arcs[0]!.y - 340) < 0.5,
    );
    expect(throttledBk, 'throttled !isBright ash_ring must emit ZERO dark backing').toHaveLength(0);
    expect(throttledFgs).toHaveLength(2);
    expect(throttledFgs[1]!.color.toUpperCase()).toBe(PALETTE.feedback.ashRingInner.toUpperCase());
    expect(throttledFgs[1]!.alpha).toBeLessThanOrEqual(0.05 + 1e-6);
  });

  // -------------------------------------------------------------------------
  // 5. [R81-F2 · P1] Canvas2D turret heat indicators +1.5px dark recessed bezel
  // -------------------------------------------------------------------------
  it('5. [R81-F2 · P1] paints +1.5px dark recessed bezel directly underneath sightline node, mortar thermal core, and universal breech heat strip for WCAG >= 3.7:1 across all heat tiers', () => {
    const weapons: readonly WeaponKind[] = [
      'autocannon',
      'scattergun',
      'pierce_lance',
      'boomerang_blade',
      'incendiary_mortar',
      'heavy_cannon',
    ];
    const heatStates = [
      { label: 'cool', heat: 20, overheated: false, expectedHex: PALETTE.heat.cool.toUpperCase() },
      { label: 'warm', heat: 60, overheated: false, expectedHex: PALETTE.heat.warm.toUpperCase() },
      { label: 'hot', heat: 85, overheated: false, expectedHex: PALETTE.heat.hot.toUpperCase() },
      { label: 'overheat', heat: 100, overheated: true, expectedHex: PALETTE.heat.overheat.toUpperCase() },
    ] as const;

    const bezelAuditBackdrops: readonly (readonly [string, RgbTuple])[] = [
      ['#4A525D', unpackHex(0x4a525d)],
      ['#D9CBB5', unpackHex(0xd9cbb5)],
    ];
    const assertCompositedBezelCr = (
      label: string,
      bezel: SpyOp,
      fg: SpyOp,
    ): void => {
      expect(bezel.alpha, `${label}: dark bezel must be opaque (alpha === 1)`).toBeCloseTo(1, 6);
      expect(fg.alpha, `${label}: indicator foreground must be opaque (alpha === 1)`).toBeCloseTo(1, 6);
      const bezelRgb = unpackHex(parseCssHex(bezel.color)!);
      const fgRgb = unpackHex(parseCssHex(fg.color)!);
      for (const [bgLabel, bgRgb] of bezelAuditBackdrops) {
        const effBezelF = blendFloat(bezelRgb, bezel.alpha, bgRgb);
        const effFgF = blendFloat(fgRgb, fg.alpha, effBezelF);
        const effBezel8 = blend8Bit(bezelRgb, bezel.alpha, bgRgb);
        const effFg8 = blend8Bit(fgRgb, fg.alpha, effBezel8);
        expect(
          contrastRatio(rgbLum(effFgF), rgbLum(effBezelF)),
          `${label}: float composited CR over ${bgLabel}`,
        ).toBeGreaterThanOrEqual(3.73);
        expect(
          contrastRatio(rgbLum(effFg8), rgbLum(effBezel8)),
          `${label}: 8-bit composited CR over ${bgLabel}`,
        ).toBeGreaterThanOrEqual(3.73);
      }
    };

    for (const weaponId of weapons) {
      for (const hs of heatStates) {
        const pipe = new FeedbackPipeline({ seed: 8108, accessibility: makeA11y(1.0) });
        const spy = createCanvasSpy();
        const snap = makeSnapshot(500, {
          turret: {
            x: 640,
            y: 860,
            aimAngle: -Math.PI / 2,
            hp: 100,
            maxHp: 100,
            heat: hs.heat,
            maxHeat: 100,
            overheated: hs.overheated,
            weaponId,
          },
        });
        new CanvasRenderer().render(spy.ctx, snap, pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        expect(spy.getSaveDepth()).toBe(0);
        expect(spy.getNanCalls()).toBe(0);

        const turretOps = spy.ops.filter(
          (op) => Math.hypot(op.tx - 640, op.ty - 860) < 20,
        );

        // 5A. Universal breech heat strip: bezel (6.5, -3, 17, 6) immediately before (8, -1.5, 14, 3)
        const stripFg = turretOps.find(
          (op) =>
            op.op === 'fillRect' &&
            op.rect !== undefined &&
            Math.abs(op.rect[0] - 8) < 1e-4 &&
            Math.abs(op.rect[1] - -1.5) < 1e-4 &&
            Math.abs(op.rect[2] - 14) < 1e-4 &&
            Math.abs(op.rect[3] - 3) < 1e-4 &&
            op.color.toUpperCase() === hs.expectedHex,
        );
        const stripBezel = turretOps.find(
          (op) =>
            op.op === 'fillRect' &&
            op.rect !== undefined &&
            Math.abs(op.rect[0] - 6.5) < 1e-4 &&
            Math.abs(op.rect[1] - -3) < 1e-4 &&
            Math.abs(op.rect[2] - 17) < 1e-4 &&
            Math.abs(op.rect[3] - 6) < 1e-4,
        );
        expect(stripFg, `${weaponId} ${hs.label}: breech strip fg`).toBeDefined();
        expect(stripBezel, `${weaponId} ${hs.label}: breech strip +1.5px dark bezel`).toBeDefined();
        expect(stripBezel!.order).toBeLessThan(stripFg!.order);
        assertCompositedBezelCr(`${weaponId} ${hs.label} breech strip`, stripBezel!, stripFg!);

        // 5B. Sightline core node: bezel disk arc(2, 0, 5.5) strictly before arc(2, 0, 4)
        const sightExpected = hs.overheated
          ? PALETTE.heat.overheat.toUpperCase()
          : PALETTE.turret.sight.toUpperCase();
        const sightFg = turretOps.find(
          (op) =>
            op.op === 'fill' &&
            op.arcs.length === 1 &&
            Math.abs(op.arcs[0]!.x - 2) < 1e-4 &&
            Math.abs(op.arcs[0]!.y) < 1e-4 &&
            Math.abs(op.arcs[0]!.r - 4) < 1e-4 &&
            op.color.toUpperCase() === sightExpected,
        );
        const sightBezel = turretOps.find(
          (op) =>
            op.op === 'fill' &&
            op.arcs.length === 1 &&
            Math.abs(op.arcs[0]!.x - 2) < 1e-4 &&
            Math.abs(op.arcs[0]!.y) < 1e-4 &&
            Math.abs(op.arcs[0]!.r - 5.5) < 1e-4,
        );
        expect(sightFg, `${weaponId} ${hs.label}: sightline node fg`).toBeDefined();
        expect(sightBezel, `${weaponId} ${hs.label}: sightline node +1.5px dark bezel`).toBeDefined();
        expect(sightBezel!.order).toBeLessThan(sightFg!.order);
        assertCompositedBezelCr(`${weaponId} ${hs.label} sightline node`, sightBezel!, sightFg!);

        // 5C. Mortar thermal core: bezel (8.5, -7.5, 13, 15) strictly before (10, -6, 10, 12)
        if (weaponId === 'incendiary_mortar') {
          const mortarFg = turretOps.find(
            (op) =>
              op.op === 'fillRect' &&
              op.rect !== undefined &&
              Math.abs(op.rect[0] - 10) < 1e-4 &&
              Math.abs(op.rect[1] - -6) < 1e-4 &&
              Math.abs(op.rect[2] - 10) < 1e-4 &&
              Math.abs(op.rect[3] - 12) < 1e-4 &&
              op.color.toUpperCase() === hs.expectedHex,
          );
          const mortarBezel = turretOps.find(
            (op) =>
              op.op === 'fillRect' &&
              op.rect !== undefined &&
              Math.abs(op.rect[0] - 8.5) < 1e-4 &&
              Math.abs(op.rect[1] - -7.5) < 1e-4 &&
              Math.abs(op.rect[2] - 13) < 1e-4 &&
              Math.abs(op.rect[3] - 15) < 1e-4,
          );
          expect(mortarFg, `mortar ${hs.label}: thermal core fg`).toBeDefined();
          expect(mortarBezel, `mortar ${hs.label}: thermal core +1.5px dark bezel`).toBeDefined();
          expect(mortarBezel!.order).toBeLessThan(mortarFg!.order);
          assertCompositedBezelCr(`mortar ${hs.label} thermal core`, mortarBezel!, mortarFg!);
        }
      }
    }
  });

  // -------------------------------------------------------------------------
  // 6. [R78-D4 · P2] Active damage numbers <= 0.01 / ageMs >= 100 markDecisionSeen + scratch zero
  // -------------------------------------------------------------------------
  it('6. [R78-D4 · P2] preserves decision seenGen for active normal/crit items dipping <= 0.01 or ageMs >= 100 and always zeroes ITEM_BRIGHT_SCRATCH on non-bright/culled/other-tier branches', () => {
    // 6A. seenGen preservation across alpha <= 0.01 & ageMs >= 100 dips for BOTH normal and crit items
    {
      const pipe = new FeedbackPipeline({ seed: 8109, accessibility: makeA11y(1.0) });
      const renderer = new CanvasRenderer();
      const internals = renderer as unknown as RendererDecisionInternals;
      let activeItems: DamageNumberItem[] = [
        makeDamageItem(501, 'normal', { ageMs: 10, alpha: 1.0 }),
        makeDamageItem(502, 'normal', { ageMs: 10, alpha: 1.0 }),
        makeDamageItem(601, 'crit', { slashAlpha: 0.9, alpha: 1.0 }),
        makeDamageItem(602, 'crit', { slashAlpha: 0.9, alpha: 1.0 }),
      ];
      vi.spyOn(pipe.damageNumbers, 'getActiveView').mockImplementation(() => activeItems);
      vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue([]);

      // Frame 1 (t=0): #501 bright normal, #502 throttled normal, #601 bright crit, #602 throttled crit
      renderer.render(createCanvasSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveNormalBaselineBright(501)).toBe(true);
      expect(renderer.resolveNormalBaselineBright(502)).toBe(false);
      expect(renderer.resolveCritSlashBright(601)).toBe(true);
      expect(renderer.resolveCritSlashBright(602)).toBe(false);
      expect(internals.baselineDecisionCount).toBe(2);
      expect(internals.slashDecisionCount).toBe(2);

      // Frame 2 (t=16): #501 dips to baseAlpha <= 0.01, #502 enters ageMs >= 100, #601 & #602 dip to slashAlpha <= 0.01
      activeItems = [
        makeDamageItem(501, 'normal', { ageMs: 10, alpha: 0.005 }),
        makeDamageItem(502, 'normal', { ageMs: 120, alpha: 1.0 }),
        makeDamageItem(601, 'crit', { slashAlpha: 0.005, alpha: 1.0 }),
        makeDamageItem(602, 'crit', { slashAlpha: 0.0, alpha: 1.0 }),
      ];
      renderer.render(createCanvasSpy().ctx, makeSnapshot(16), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });
      // None of these live active IDs may be prematurely evicted!
      expect(internals.baselineDecisionCount, 'normal decisions must NOT be evicted while item active').toBe(2);
      expect(internals.slashDecisionCount, 'crit decisions must NOT be evicted while item active').toBe(2);

      // Frame 3 (t=32, still in cooldown): #501 & #601 resurface > 0.01 -> MUST stay bright!
      activeItems = [
        makeDamageItem(501, 'normal', { ageMs: 20, alpha: 0.9 }),
        makeDamageItem(502, 'normal', { ageMs: 136, alpha: 0.9 }),
        makeDamageItem(601, 'crit', { slashAlpha: 0.8, alpha: 1.0 }),
        makeDamageItem(602, 'crit', { slashAlpha: 0.005, alpha: 1.0 }),
      ];
      renderer.render(createCanvasSpy().ctx, makeSnapshot(32), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveNormalBaselineBright(501), 'bright normal #501 retains bright after <=0.01 dip').toBe(true);
      expect(renderer.resolveCritSlashBright(601), 'bright crit #601 retains bright after <=0.01 dip').toBe(true);

      // Frame 4 (t=420, cooldown expired!): #502 & #602 resurface > 0.01 -> MUST stay throttled (no mid-life promotion)!
      activeItems = [
        makeDamageItem(502, 'normal', { ageMs: 20, alpha: 0.9 }),
        makeDamageItem(602, 'crit', { slashAlpha: 0.8, alpha: 1.0 }),
      ];
      const spyPromote = createCanvasSpy();
      renderer.render(spyPromote.ctx, makeSnapshot(420), pipe, {
        dtMs: 388,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveNormalBaselineBright(502), 'throttled normal #502 must NOT promote after cooldown').toBe(false);
      expect(renderer.resolveCritSlashBright(602), 'throttled crit #602 must NOT promote after cooldown').toBe(false);
      // Zero dark backing strokes emitted for throttled normal baseline (lw=3.4 at item translate) or crit X-slash (lw>=4.2 at world space)
      const promotedBaselineOrSlashBackings = spyPromote.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === PALETTE.damageNumber.stroke.toUpperCase() &&
          op.points.length === 2 &&
          ((Math.abs(op.lineWidth - 3.4) < 0.05 && Math.hypot(op.tx - 640, op.ty - 360) < 1) ||
            (op.lineWidth >= 4.1 && Math.abs(op.tx) < 1 && Math.abs(op.ty) < 1)),
      );
      expect(promotedBaselineOrSlashBackings).toHaveLength(0);

      // Frame 5 (t=436): items removed -> prune cleanly to 0!
      activeItems = [];
      renderer.render(createCanvasSpy().ctx, makeSnapshot(436), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(internals.baselineDecisionCount).toBe(0);
      expect(internals.slashDecisionCount).toBe(0);
    }

    // 6B. Invisible brand-new items (<= 0.01 or ageMs >= 100) do NOT consume cooldown or starve next visible item
    {
      const pipe = new FeedbackPipeline({ seed: 8110, accessibility: makeA11y(1.0) });
      const renderer = new CanvasRenderer();
      const internals = renderer as unknown as RendererDecisionInternals;
      vi.spyOn(pipe.damageNumbers, 'getActiveView').mockReturnValue([
        makeDamageItem(700, 'normal', { ageMs: 10, alpha: 0.005 }),
        makeDamageItem(701, 'normal', { ageMs: 120, alpha: 1.0 }),
        makeDamageItem(702, 'crit', { slashAlpha: 0.005, alpha: 1.0 }),
        makeDamageItem(703, 'armored', { ageMs: 10, alpha: 1.0 }),
      ]);
      vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue([]);
      renderer.render(createCanvasSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(0);
      expect(renderer.normalBaselineBrightCooldownMs).toBe(0);
      expect(renderer.critSlashBrightCooldownMs).toBe(0);
      expect(internals.baselineDecisionCount).toBe(0);
      expect(internals.slashDecisionCount).toBe(0);
    }

    // 6C. Source-level guarantee: every non-bright/culled/other-tier branch in prepareStrobeDecisionsAndBudgets zeroes ITEM_BRIGHT_SCRATCH[idx] = 0
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    const itemsLoopStart = src.indexOf('const itemScratchCap = ITEM_BRIGHT_SCRATCH.length;');
    const itemsLoopEnd = src.indexOf('const activeThrottledCategories =', itemsLoopStart);
    expect(itemsLoopStart).toBeGreaterThan(-1);
    expect(itemsLoopEnd).toBeGreaterThan(itemsLoopStart);
    const itemsLoopBody = src.slice(itemsLoopStart, itemsLoopEnd);
    const zeroWrites = itemsLoopBody.match(/ITEM_BRIGHT_SCRATCH\[idx\]\s*=\s*0;/g) ?? [];
    expect(zeroWrites.length, 'normal culled, crit culled, and other-tier branches must all zero ITEM_BRIGHT_SCRATCH[idx]').toBeGreaterThanOrEqual(3);
    expect(itemsLoopBody).toContain('this.baselineDecisionIds');
    expect(itemsLoopBody).toContain('this.slashDecisionIds');
  });

  // -------------------------------------------------------------------------
  // 7. Strict Source Hygiene Check on src/render/canvasRenderer.ts
  // -------------------------------------------------------------------------
  it('7. preserves strict source hygiene on src/render/canvasRenderer.ts (zero any, @ts-*, eslint-disable, Math.random, console.log, forbidden tokens)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(src).not.toMatch(/@ts-/);
    expect(src).not.toMatch(/eslint-disable/);
    expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src).not.toMatch(/\bconsole\s*\.\s*log\b/);
    expect(src).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });
});
