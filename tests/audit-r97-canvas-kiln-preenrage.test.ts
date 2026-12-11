import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  KILN_RAM_GRATE_ENRAGED_CORE_FLASH_HEX,
  KILN_RAM_GRATE_ENRAGED_CORE_STEADY_HEX,
  KILN_RAM_PRE_ENRAGE_LOWER_RATIO,
  KILN_RAM_PRE_ENRAGE_PULSE_HZ,
  KILN_RAM_PRE_ENRAGE_UPPER_RATIO,
  computeKilnRamPreEnrageRatio,
} from '../src/render/ashlingVisuals.ts';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type {
  RenderEnemySnapshot,
  RenderRoadBounds,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';
import { adaptSimStateToRenderSnapshot } from '../src/render/simAdapter.ts';
import { createSimState } from '../src/sim/engine.ts';
import type { Asher, AsherArchetype } from '../src/sim/types.ts';

// ---------------------------------------------------------------------------
// Exact Float & 8-Bit sRGB Luminance / WCAG 1.4.11 Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const SPECIES_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const SHIELD_BACKING_CSS = '#0D1015';
const FURNACE_RECESS_CSS = '#181312';
const CALM_HULL_CSS = '#261D1B';
const ENRAGED_HULL_CSS = '#381C18';
const CALM_PROW_OFF_CSS = '#94A3B8';
const CALM_PROW_ON_CSS = '#CBD5E1';
const ENRAGED_PROW_OFF_CSS = '#E5A432';
const ENRAGED_PROW_ON_CSS = '#FDE68A';
const CORE_OFF_CSS = '#EAD87A';
const CORE_ON_CSS = '#FDE68A';

const MIN_WCAG_CORE_VS_DARK = 9.0;
const MIN_WCAG_NON_TEXT = 3.05;

interface DarkSurface {
  readonly label: string;
  readonly rgb: RgbTuple;
}

const DARK_SURFACES: readonly DarkSurface[] = [
  { label: '#181312', rgb: [0x18, 0x13, 0x12] },
  { label: '#0e1116', rgb: [0x0e, 0x11, 0x16] },
  { label: '#261d1b', rgb: [0x26, 0x1d, 0x1b] },
  { label: '#25282f', rgb: [0x25, 0x28, 0x2f] },
  { label: '#333845', rgb: [0x33, 0x38, 0x45] },
  { label: '#464b56', rgb: [0x46, 0x4b, 0x56] },
  { label: '#4e5460', rgb: [0x4e, 0x54, 0x60] },
];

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
  readonly points: readonly Point2D[];
  readonly arcs: readonly SpyArc[];
  readonly rect?: readonly [number, number, number, number];
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
}

interface SpyAlphaEvent {
  readonly afterOrder: number;
  readonly alpha: number;
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly alphaEvents: SpyAlphaEvent[];
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
  readonly clearOps: () => void;
} {
  const ops: SpyOp[] = [];
  const alphaEvents: SpyAlphaEvent[] = [];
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
      alphaEvents.push({
        afterOrder: seq - 1,
        alpha: v,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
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
    arc(x: number, y: number, r: number, startAngle: number, endAngle: number): void {
      checkFinite(x, y, r, startAngle, endAngle);
      curArcs.push({ x, y, r, startAngle, endAngle });
    },
    ellipse(
      x: number,
      y: number,
      rx: number,
      ry: number,
      rot: number,
      s: number,
      e: number,
    ): void {
      checkFinite(x, y, rx, ry, rot, s, e);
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
        rect: [x, y, w, h],
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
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
    alphaEvents,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
    clearOps: () => {
      ops.length = 0;
      alphaEvents.length = 0;
      seq = 0;
    },
  };
}

// ---------------------------------------------------------------------------
// Fixture Helpers
// ---------------------------------------------------------------------------

function makeA11y(intensity: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: intensity > 0,
    flashIntensity: intensity,
  };
}

function makeKilnRam(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'ram-r97',
    kind: 'crawler',
    species: 'kiln-ram',
    x: 640,
    y: 420,
    vx: 0,
    vy: 56,
    radius: 20,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    hardness: 0.35,
    enraged: false,
    ...overrides,
  };
}

function makeSnapshot(
  elapsedMs: number,
  enemies: readonly RenderEnemySnapshot[],
): RenderWorldSnapshot {
  const road: RenderRoadBounds = {
    left: 280,
    right: 1000,
    top: 0,
    bottom: 960,
    orientation: 'vertical',
  };
  return {
    tick: Math.max(1, Math.round((Number.isFinite(elapsedMs) ? elapsedMs : 0) / 16.67)),
    elapsedMs,
    width: 1280,
    height: 960,
    road,
    phase: 'combat',
    tide: 14,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 18,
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
    enemies,
    projectiles: [],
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
    x: 270,
    y: 420,
    vx: 0,
    vy: 56,
    radius: 20,
    hp: 260,
    maxHp: 260,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.35,
    speed: 56,
    contactDamage: 18,
    reward: 24,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

interface KilnRamRenderCapture {
  readonly hullOps: readonly SpyOp[];
  readonly detailOps: readonly SpyOp[];
  readonly alphaEvents: readonly SpyAlphaEvent[];
}

function renderKilnRamCapture(
  enemy: RenderEnemySnapshot,
  flashIntensity: number,
  opts: {
    readonly elapsedMs?: number;
    readonly reducedMotion?: boolean;
    readonly renderer?: CanvasRenderer;
  } = {},
): KilnRamRenderCapture {
  const spy = createCanvasSpy();
  const pipe = new FeedbackPipeline({
    seed: 9701,
    accessibility: makeA11y(flashIntensity),
  });
  const renderer = opts.renderer ?? new CanvasRenderer();
  renderer.render(spy.ctx, makeSnapshot(opts.elapsedMs ?? 0, [enemy]), pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
    reducedMotion: opts.reducedMotion ?? false,
    dtMs: 16,
  });
  expect(spy.getSaveDepth(), 'ctx.save/restore balanced').toBe(0);
  expect(spy.getNanCalls(), 'zero NaN Canvas2D arguments').toBe(0);

  const rotatedOps = spy.ops.filter(
    (op) =>
      Math.abs(op.tx - enemy.x) < 1e-3 &&
      Math.abs(op.ty - enemy.y) < 1e-3 &&
      Math.abs(op.rot) > 1e-3,
  );
  // First 3 rotated ops are hull fill + rim dark backing + rim bright stroke
  expect(rotatedOps.length).toBeGreaterThanOrEqual(9);
  const rotatedAlphas = spy.alphaEvents.filter(
    (ev) =>
      Math.abs(ev.tx - enemy.x) < 1e-3 &&
      Math.abs(ev.ty - enemy.y) < 1e-3 &&
      Math.abs(ev.rot) > 1e-3,
  );
  return {
    hullOps: rotatedOps.slice(0, 3),
    detailOps: rotatedOps.slice(3),
    alphaEvents: rotatedAlphas,
  };
}

function isDarkBackingOp(op: SpyOp): boolean {
  const c = op.color.toUpperCase();
  return c === SPECIES_BACKING_CSS || c === SHIELD_BACKING_CSS;
}

function isBrightForegroundOp(op: SpyOp): boolean {
  const hex = parseCssHex(op.color);
  if (hex === null) {
    return false;
  }
  return rgbLum(unpackHex(hex)) >= 0.2 && op.alpha >= 0.5;
}

function isMoltenCoreRect(op: SpyOp): boolean {
  if (op.op !== 'fillRect' || op.rect === undefined) {
    return false;
  }
  const [, y, , h] = op.rect;
  // Furnace core bars are symmetric around y = 0; rear exhaust vents sit at y = -0.52r / +0.34r
  if (Math.abs(y + h * 0.5) > 1e-4) {
    return false;
  }
  const hex = parseCssHex(op.color);
  if (hex === null) {
    return false;
  }
  const [r, g, b] = unpackHex(hex);
  // kilnEnragedCore spans #EAD87A (234,216,122) .. #FDE68A (253,230,138)
  // whereas amberAccent / kilnEnragedOuter stay G <= 168, B <= 60
  return r >= 234 && g >= 216 && b >= 122;
}

function findGrateRects(detailOps: readonly SpyOp[], r: number): readonly SpyOp[] {
  const gXs = [-r * 0.4, -r * 0.1, r * 0.2];
  return detailOps.filter((op) => {
    if (op.op !== 'fillRect' || op.rect === undefined) {
      return false;
    }
    if (op.color.toUpperCase() === FURNACE_RECESS_CSS || isDarkBackingOp(op)) {
      return false;
    }
    if (isMoltenCoreRect(op)) {
      return false;
    }
    const [x, y, w, h] = op.rect;
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    return Math.abs(cy) < 1e-4 && gXs.some((gx) => Math.abs(cx - gx) < 1e-4);
  });
}

function findRearExhaustFillRects(detailOps: readonly SpyOp[], r: number): readonly SpyOp[] {
  return detailOps.filter((op) => {
    if (op.op !== 'fillRect' || op.rect === undefined) {
      return false;
    }
    const [x] = op.rect;
    return x <= -r * 0.8;
  });
}

function stripOrders(ops: readonly SpyOp[]): readonly Omit<SpyOp, 'order'>[] {
  return ops.map(({ order: _order, ...rest }) => rest);
}

// ===========================================================================
// #64D Canvas2D #12 Kiln-Ram Pre-Boil Anticipation (50% < hp/maxHp <= 65%)
// ===========================================================================

describe('#64D Canvas2D #12 Kiln-Ram Pre-Enrage Pre-Boil Anticipation', () => {
  const PEAK_MS = 1000 / (4 * KILN_RAM_PRE_ENRAGE_PULSE_HZ); // 166.6667ms (sin = +1, prePulse01 = 1)
  const TROUGH_MS = (3 * 1000) / (4 * KILN_RAM_PRE_ENRAGE_PULSE_HZ); // 500ms (sin = -1, prePulse01 = 0)

  // =========================================================================
  // 1. Calm State Bit-Equivalence & Boundary / Invalid-Snapshot Guards
  // =========================================================================

  it('1. preserves 100% bit-identical calm rendering outside (50%, 65%], at preEnrage <= 0.01, and when hp/maxHp are missing or non-finite', () => {
    expect(KILN_RAM_PRE_ENRAGE_UPPER_RATIO).toBe(0.65);
    expect(KILN_RAM_PRE_ENRAGE_LOWER_RATIO).toBe(0.5);

    for (const flash of [0, 0.5, 1] as const) {
      const calmRef = renderKilnRamCapture(makeKilnRam({ hp: 100, maxHp: 100 }), flash, {
        elapsedMs: PEAK_MS,
      });
      expect(calmRef.detailOps.filter(isMoltenCoreRect)).toHaveLength(0);
      expect(calmRef.detailOps.filter(isDarkBackingOp)).toHaveLength(1);
      expect(calmRef.detailOps.filter(isBrightForegroundOp)).toHaveLength(4); // prow + 3 grates

      const inertCases: ReadonlyArray<{
        readonly label: string;
        readonly enemy: RenderEnemySnapshot;
      }> = [
        { label: 'hp/maxHp=0.66', enemy: makeKilnRam({ hp: 66, maxHp: 100 }) },
        { label: 'exact 0.65 boundary', enemy: makeKilnRam({ hp: 65, maxHp: 100 }) },
        { label: 'preEnrage<=0.01 guard (hp=64.86)', enemy: makeKilnRam({ hp: 64.86, maxHp: 100 }) },
        { label: 'exact 0.50 lower boundary (!enraged)', enemy: makeKilnRam({ hp: 50, maxHp: 100, enraged: false }) },
        { label: 'below 0.50 (!enraged)', enemy: makeKilnRam({ hp: 42, maxHp: 100, enraged: false }) },
        { label: 'dead hp=0', enemy: makeKilnRam({ hp: 0, maxHp: 100 }) },
        { label: 'negative hp=-5', enemy: makeKilnRam({ hp: -5, maxHp: 100 }) },
        { label: 'zero maxHp=0', enemy: makeKilnRam({ hp: 57.5, maxHp: 0 }) },
        { label: 'negative maxHp=-100', enemy: makeKilnRam({ hp: 57.5, maxHp: -100 }) },
        { label: 'hp=NaN', enemy: makeKilnRam({ hp: Number.NaN, maxHp: 100 }) },
        { label: 'hp=Infinity', enemy: makeKilnRam({ hp: Number.POSITIVE_INFINITY, maxHp: 100 }) },
        { label: 'maxHp=NaN', enemy: makeKilnRam({ hp: 57.5, maxHp: Number.NaN }) },
        { label: 'maxHp=Infinity', enemy: makeKilnRam({ hp: 57.5, maxHp: Number.POSITIVE_INFINITY }) },
        {
          label: 'runtime missing hp/maxHp (bare snapshot)',
          enemy: {
            ...makeKilnRam(),
            hp: undefined as unknown as number,
            maxHp: undefined as unknown as number,
          },
        },
      ];

      for (const tc of inertCases) {
        const cap = renderKilnRamCapture(tc.enemy, flash, { elapsedMs: PEAK_MS });
        expect(
          stripOrders(cap.hullOps),
          `${tc.label}@${flash}: hull ops bit-identical to calm`,
        ).toEqual(stripOrders(calmRef.hullOps));
        expect(
          stripOrders(cap.detailOps),
          `${tc.label}@${flash}: detail ops bit-identical to calm`,
        ).toEqual(stripOrders(calmRef.detailOps));
      }
    }
  });

  // =========================================================================
  // 2. Pre-Boil (0.64 / 0.575 / 0.51) gX1 Molten Core, Strict Embed & 3-Tier Hierarchy
  // =========================================================================

  it('2. renders widening molten inner core strictly embedded inside middle gX1 grate across 0.64/0.575/0.51, preserves calm steel prow & zero twin vents, and works end-to-end via simAdapter', () => {
    const r = 20;
    const grateHalfY = r * 0.54;
    const grateW = Math.max(2.6, r * 0.14);
    const gX1 = -r * 0.1;

    const ratios = [0.64, 0.575, 0.51] as const;
    const troughHalfYs: number[] = [];
    const peakHalfYs: number[] = [];

    for (const hpRatio of ratios) {
      const hp = hpRatio * 100;
      const expectedPre = computeKilnRamPreEnrageRatio({
        kind: 'kiln-ram',
        shield: 0,
        maxShield: 0,
        hp,
        maxHp: 100,
        enraged: false,
      });
      expect(expectedPre).toBeGreaterThan(0.01);

      for (const [phaseLabel, tMs, pulse01] of [
        ['trough(500ms)', TROUGH_MS, 0],
        ['peak(166.67ms)', PEAK_MS, 1],
      ] as const) {
        for (const flash of [0, 1] as const) {
          const cap = renderKilnRamCapture(makeKilnRam({ radius: r, hp, maxHp: 100 }), flash, {
            elapsedMs: tMs,
          });

          // Hull remains calm dark cast-iron (#261D1B), prow remains calm forged steel
          expect(cap.hullOps[0]!.color.toUpperCase()).toBe(CALM_HULL_CSS);
          const prowFg = cap.detailOps.find((op) => op.op === 'stroke' && !isDarkBackingOp(op));
          expect(prowFg, `hpRatio=${hpRatio} ${phaseLabel}@${flash}: calm prow`).toBeDefined();
          expect(prowFg!.color.toUpperCase()).toBe(flash > 0 ? CALM_PROW_ON_CSS : CALM_PROW_OFF_CSS);

          // Zero rear exhaust vents (Pass-1 or Pass-2)
          expect(
            findRearExhaustFillRects(cap.detailOps, r),
            `hpRatio=${hpRatio} ${phaseLabel}@${flash}: zero rear exhausts in pre-boil`,
          ).toHaveLength(0);
          expect(cap.detailOps.filter(isDarkBackingOp)).toHaveLength(1);

          // Exactly 3 calm amber grates + 1 middle gX1 molten core
          const grates = findGrateRects(cap.detailOps, r);
          expect(grates).toHaveLength(3);
          const gX1Grate = grates.find(
            (g) => Math.abs(g.rect![0] + g.rect![2] * 0.5 - gX1) < 1e-4,
          );
          expect(gX1Grate).toBeDefined();

          const cores = cap.detailOps.filter(isMoltenCoreRect);
          expect(
            cores,
            `hpRatio=${hpRatio} ${phaseLabel}@${flash}: exact 1 molten core on gX1`,
          ).toHaveLength(1);
          const core = cores[0]!;
          expect(core.color.toUpperCase()).toBe(flash > 0 ? CORE_ON_CSS : CORE_OFF_CSS);
          expect(core.order, 'molten core strictly after gX1 grate').toBeGreaterThan(
            gX1Grate!.order,
          );

          const [cxLeft, cyTop, cw, ch] = core.rect!;
          const expectedHalfY =
            grateHalfY * (0.36 + 0.22 * expectedPre) * (1 + 0.04 * pulse01 * flash);
          const expectedW = Math.max(2.0, grateW * (0.38 + 0.08 * expectedPre));
          const expectedAlpha = Math.max(
            0.88,
            Math.min(0.98, 0.88 + (0.06 + 0.04 * pulse01) * flash),
          );

          expect(cxLeft + cw * 0.5).toBeCloseTo(gX1, 6);
          expect(cyTop + ch * 0.5).toBeCloseTo(0, 6);
          expect(cw).toBeCloseTo(expectedW, 6);
          expect(ch * 0.5).toBeCloseTo(expectedHalfY, 6);
          expect(core.alpha).toBeCloseTo(expectedAlpha, 6);

          // Strict embedding inside gX1 grate bar: preCoreW <= grateW & preCoreHalfY < grateHalfY
          const [gLeft, gTop, gW, gH] = gX1Grate!.rect!;
          expect(cw).toBeLessThanOrEqual(gW);
          expect(cxLeft).toBeGreaterThan(gLeft);
          expect(cxLeft + cw).toBeLessThan(gLeft + gW);
          expect(ch * 0.5).toBeLessThan(gH * 0.5);
          expect(cyTop).toBeGreaterThan(gTop);
          expect(cyTop + ch).toBeLessThan(gTop + gH);

          // ctx.globalAlpha restored to brightAlpha immediately after pre-boil core
          const brightAlpha = Math.min(1, 0.9 + 0.1 * flash);
          const postCoreAlphas = cap.alphaEvents.filter((ev) => ev.afterOrder === core.order);
          expect(
            postCoreAlphas.length,
            `hpRatio=${hpRatio} ${phaseLabel}@${flash}: globalAlpha restored after core`,
          ).toBeGreaterThanOrEqual(1);
          expect(postCoreAlphas[postCoreAlphas.length - 1]!.alpha).toBeCloseTo(brightAlpha, 6);

          if (flash === 1) {
            if (pulse01 === 0) {
              troughHalfYs.push(ch * 0.5);
            } else {
              peakHalfYs.push(ch * 0.5);
            }
          }
        }
      }
    }

    // Strict monotonic core elongation as HP approaches 50% enrage threshold
    expect(troughHalfYs[1]!).toBeGreaterThan(troughHalfYs[0]!);
    expect(troughHalfYs[2]!).toBeGreaterThan(troughHalfYs[1]!);
    expect(peakHalfYs[1]!).toBeGreaterThan(peakHalfYs[0]!);
    expect(peakHalfYs[2]!).toBeGreaterThan(peakHalfYs[1]!);

    // Strict embedding & width floor across small/standard/large radii (r = 12, 16, 20, 40)
    for (const rad of [12, 16, 20, 40] as const) {
      const cap = renderKilnRamCapture(makeKilnRam({ radius: rad, hp: 51, maxHp: 100 }), 1, {
        elapsedMs: PEAK_MS,
      });
      const grates = findGrateRects(cap.detailOps, rad);
      const gX1Grate = grates.find(
        (g) => Math.abs(g.rect![0] + g.rect![2] * 0.5 - -rad * 0.1) < 1e-4,
      )!;
      const core = cap.detailOps.filter(isMoltenCoreRect)[0]!;
      expect(core.rect![2], `r=${rad} preCoreW >= 2.0`).toBeGreaterThanOrEqual(2.0);
      expect(core.rect![2], `r=${rad} preCoreW < grateW`).toBeLessThan(gX1Grate.rect![2]);
      expect(core.rect![3], `r=${rad} preCoreH < grateH`).toBeLessThan(gX1Grate.rect![3]);
    }

    // End-to-end simAdapter propagation with real kiln-ram maxHp=260
    const sim = createSimState(20261211, { enableUpgrades: false });
    sim.ashers = [
      makeSimAsher(901, 'kiln-ram', 'crawler', {
        hp: 149.5, // exact 57.5% of 260 => preEnrage = 0.5
        maxHp: 260,
        enraged: false,
      }),
    ];
    const snap = adaptSimStateToRenderSnapshot(sim);
    const adaptedCap = renderKilnRamCapture(snap.enemies[0]!, 1, { elapsedMs: PEAK_MS });
    expect(adaptedCap.detailOps.filter(isMoltenCoreRect)).toHaveLength(1);
  });

  // =========================================================================
  // 3. Enraged State Zero Regression
  // =========================================================================

  it('3. preserves 100% bit-identical enraged rendering (3 molten cores + twin rear vents + incandescent prow) with zero pre-boil interference', () => {
    const r = 20;
    for (const flash of [0, 0.5, 1] as const) {
      const enragedRef = renderKilnRamCapture(
        makeKilnRam({ radius: r, hp: 40, maxHp: 100, enraged: true }),
        flash,
        { elapsedMs: 0 },
      );

      expect(enragedRef.hullOps[0]!.color.toUpperCase()).toBe(ENRAGED_HULL_CSS);
      expect(enragedRef.detailOps.filter(isDarkBackingOp)).toHaveLength(3); // prow + 2 rear vents
      expect(enragedRef.detailOps.filter(isMoltenCoreRect)).toHaveLength(3); // gX0, gX1, gX2
      expect(findRearExhaustFillRects(enragedRef.detailOps, r)).toHaveLength(4); // 2 Pass-1 + 2 Pass-2

      const enragedProw = enragedRef.detailOps.find(
        (op) => op.op === 'stroke' && !isDarkBackingOp(op),
      )!;
      if (flash === 0) {
        expect(enragedProw.color.toUpperCase()).toBe(ENRAGED_PROW_OFF_CSS);
      } else if (flash === 1) {
        expect(enragedProw.color.toUpperCase()).toBe(ENRAGED_PROW_ON_CSS);
      }

      // Enraged core strictly taller than maximum pre-boil core (clear 3-tier escalation)
      const enragedCoreHalfY = enragedRef.detailOps.filter(isMoltenCoreRect)[1]!.rect![3] * 0.5;
      const maxPreCoreCap = renderKilnRamCapture(
        makeKilnRam({ radius: r, hp: 51, maxHp: 100, enraged: false }),
        flash,
        { elapsedMs: PEAK_MS },
      );
      const maxPreCoreHalfY = maxPreCoreCap.detailOps.filter(isMoltenCoreRect)[0]!.rect![3] * 0.5;
      expect(enragedCoreHalfY).toBeGreaterThan(maxPreCoreHalfY);

      // Even if hp/maxHp falls inside (50%, 65%] while enraged === true, pre-boil stays 0 (bit-identical across timestamps)
      for (const hp of [64, 57.5, 51, 100] as const) {
        for (const tMs of [0, PEAK_MS, TROUGH_MS] as const) {
          const cap = renderKilnRamCapture(
            makeKilnRam({ radius: r, hp, maxHp: 100, enraged: true }),
            flash,
            { elapsedMs: tMs },
          );
          expect(
            stripOrders(cap.detailOps),
            `enraged=true hp=${hp} t=${tMs}@${flash}: bit-identical enraged ops`,
          ).toEqual(stripOrders(enragedRef.detailOps));
        }
      }
    }
  });

  // =========================================================================
  // 4. 101-Step (0%..100%) Peak & Trough Monotonicity, Zero 0%->1% Cliff & WCAG >= 9.0:1
  // =========================================================================

  it('4. guarantees 0 float & 0 8-bit inversions across 101 flash steps (0%..100%) at peak (166.67ms) & trough (500ms) over amberAccent & dark surfaces, zero 0%->1% cliff, and WCAG >= 9.0:1 vs #25282f & #181312', () => {
    const renderer = new CanvasRenderer();
    const ram = makeKilnRam({ radius: 20, hp: 57.5, maxHp: 100, enraged: false });
    const asphaltLum = rgbLum([0x25, 0x28, 0x2f]);
    const furnaceRgb: RgbTuple = [0x18, 0x13, 0x12];
    const furnaceLum = rgbLum(furnaceRgb);

    const phases = [
      { label: 'peak(166.67ms)', elapsedMs: PEAK_MS },
      { label: 'trough(500ms)', elapsedMs: TROUGH_MS },
    ] as const;

    for (const phase of phases) {
      let prevRgb: RgbTuple = [-1, -1, -1];
      let prevAlpha = -1;
      let prevHalfY = -1;
      let prevGrateCompF = -1;
      let prevGrateComp8 = -1;
      let prevBareAmberF = -1;
      let prevBareAmber8 = -1;
      const prevDarkF = DARK_SURFACES.map(() => -1);
      const prevDark8 = DARK_SURFACES.map(() => -1);
      let lum0 = -1;
      let lum1 = -1;
      let alpha0 = -1;
      let alpha1 = -1;
      let halfY0 = -1;
      let halfY1 = -1;

      for (let step = 0; step <= 100; step += 1) {
        const flash = step / 100;
        const cap = renderKilnRamCapture(ram, flash, {
          elapsedMs: phase.elapsedMs,
          renderer,
        });
        const grates = findGrateRects(cap.detailOps, 20);
        const gX1Grate = grates[1]!;
        const cores = cap.detailOps.filter(isMoltenCoreRect);
        expect(cores, `${phase.label} step ${step}%: exact 1 core`).toHaveLength(1);

        const core = cores[0]!;
        const coreHex = parseCssHex(core.color);
        const grateHex = parseCssHex(gX1Grate.color);
        expect(coreHex).not.toBeNull();
        expect(grateHex).not.toBeNull();

        if (step === 0) {
          expect(coreHex).toBe(KILN_RAM_GRATE_ENRAGED_CORE_STEADY_HEX);
          expect(core.alpha).toBeCloseTo(0.88, 9);
        } else if (step === 100) {
          expect(coreHex).toBe(KILN_RAM_GRATE_ENRAGED_CORE_FLASH_HEX);
        }

        const coreRgb = unpackHex(coreHex!);
        const amberRgb = unpackHex(grateHex!);
        const halfY = core.rect![3] * 0.5;

        // Channel, alpha, and geometry monotonicity
        expect(coreRgb[0], `${phase.label} step ${step}% R`).toBeGreaterThanOrEqual(prevRgb[0]);
        expect(coreRgb[1], `${phase.label} step ${step}% G`).toBeGreaterThanOrEqual(prevRgb[1]);
        expect(coreRgb[2], `${phase.label} step ${step}% B`).toBeGreaterThanOrEqual(prevRgb[2]);
        expect(core.alpha, `${phase.label} step ${step}% alpha`).toBeGreaterThanOrEqual(
          prevAlpha - 1e-12,
        );
        expect(halfY, `${phase.label} step ${step}% preCoreHalfY`).toBeGreaterThanOrEqual(
          prevHalfY - 1e-12,
        );
        prevRgb = coreRgb;
        prevAlpha = core.alpha;
        prevHalfY = halfY;

        // 1. Actual rendered stack: core over gX1 amberAccent grate over #181312 furnace recess
        const grateBgF = blendFloat(amberRgb, gX1Grate.alpha, furnaceRgb);
        const grateBg8 = blend8Bit(amberRgb, gX1Grate.alpha, furnaceRgb);
        const compGrateF = blendFloat(coreRgb, core.alpha, grateBgF);
        const compGrate8 = blend8Bit(coreRgb, core.alpha, grateBg8);
        const lumGrateF = rgbLum(compGrateF);
        const lumGrate8 = rgbLum(compGrate8);

        // 2. Direct over bare amberAccent
        const bareAmberF = blendFloat(coreRgb, core.alpha, amberRgb);
        const bareAmber8 = blend8Bit(coreRgb, core.alpha, amberRgb);
        const lumBareAmberF = rgbLum(bareAmberF);
        const lumBareAmber8 = rgbLum(bareAmber8);

        if (step === 0) {
          lum0 = lumGrateF;
          alpha0 = core.alpha;
          halfY0 = halfY;
        } else if (step === 1) {
          lum1 = lumGrateF;
          alpha1 = core.alpha;
          halfY1 = halfY;
        }

        if (step > 0) {
          expect(
            lumGrateF,
            `${phase.label} step ${step - 1}%->${step}% grate-stack float inversion`,
          ).toBeGreaterThanOrEqual(prevGrateCompF - 1e-12);
          expect(
            lumGrate8,
            `${phase.label} step ${step - 1}%->${step}% grate-stack 8-bit inversion`,
          ).toBeGreaterThanOrEqual(prevGrateComp8 - 1e-12);
          expect(
            lumBareAmberF,
            `${phase.label} step ${step - 1}%->${step}% bare-amberAccent float inversion`,
          ).toBeGreaterThanOrEqual(prevBareAmberF - 1e-12);
          expect(
            lumBareAmber8,
            `${phase.label} step ${step - 1}%->${step}% bare-amberAccent 8-bit inversion`,
          ).toBeGreaterThanOrEqual(prevBareAmber8 - 1e-12);
        }
        prevGrateCompF = lumGrateF;
        prevGrateComp8 = lumGrate8;
        prevBareAmberF = lumBareAmberF;
        prevBareAmber8 = lumBareAmber8;

        // WCAG >= 9.0:1 vs #25282f & #181312 (actual grate-composited pixel & pure kilnEnragedCore)
        const pureLum = rgbLum(coreRgb);
        expect(
          contrastRatio(lumGrateF, asphaltLum),
          `${phase.label} step ${step}% grate-composited float CR vs #25282f`,
        ).toBeGreaterThanOrEqual(MIN_WCAG_CORE_VS_DARK);
        expect(
          contrastRatio(lumGrate8, asphaltLum),
          `${phase.label} step ${step}% grate-composited 8-bit CR vs #25282f`,
        ).toBeGreaterThanOrEqual(MIN_WCAG_CORE_VS_DARK);
        expect(
          contrastRatio(lumGrateF, furnaceLum),
          `${phase.label} step ${step}% grate-composited float CR vs #181312`,
        ).toBeGreaterThanOrEqual(MIN_WCAG_CORE_VS_DARK);
        expect(
          contrastRatio(lumGrate8, furnaceLum),
          `${phase.label} step ${step}% grate-composited 8-bit CR vs #181312`,
        ).toBeGreaterThanOrEqual(MIN_WCAG_CORE_VS_DARK);
        expect(
          contrastRatio(pureLum, asphaltLum),
          `${phase.label} step ${step}% pure kilnEnragedCore CR vs #25282f`,
        ).toBeGreaterThanOrEqual(MIN_WCAG_CORE_VS_DARK);
        expect(
          contrastRatio(pureLum, furnaceLum),
          `${phase.label} step ${step}% pure kilnEnragedCore CR vs #181312`,
        ).toBeGreaterThanOrEqual(MIN_WCAG_CORE_VS_DARK);

        // 3. Direct over every dark road / furnace / hull / backing surface: 0 float & 0 8-bit inversions
        for (let si = 0; si < DARK_SURFACES.length; si += 1) {
          const surf = DARK_SURFACES[si]!;
          const outF = blendFloat(coreRgb, core.alpha, surf.rgb);
          const out8 = blend8Bit(coreRgb, core.alpha, surf.rgb);
          const lF = rgbLum(outF);
          const l8 = rgbLum(out8);

          if (step > 0) {
            expect(
              lF,
              `${phase.label} step ${step - 1}%->${step}% ${surf.label} float inversion`,
            ).toBeGreaterThanOrEqual(prevDarkF[si]! - 1e-12);
            expect(
              l8,
              `${phase.label} step ${step - 1}%->${step}% ${surf.label} 8-bit inversion`,
            ).toBeGreaterThanOrEqual(prevDark8[si]! - 1e-12);
          }
          prevDarkF[si] = lF;
          prevDark8[si] = l8;

          const surfLum = rgbLum(surf.rgb);
          const minCr = surf.label === '#181312' ? MIN_WCAG_CORE_VS_DARK : MIN_WCAG_NON_TEXT;
          expect(
            contrastRatio(lF, surfLum),
            `${phase.label} step ${step}% direct float CR over ${surf.label}`,
          ).toBeGreaterThanOrEqual(minCr);
          expect(
            contrastRatio(l8, surfLum),
            `${phase.label} step ${step}% direct 8-bit CR over ${surf.label}`,
          ).toBeGreaterThanOrEqual(minCr);
        }
      }

      // Zero 0% -> 1% cliff
      expect(lum1 - lum0).toBeGreaterThanOrEqual(0);
      expect(lum1 - lum0).toBeLessThan(0.01);
      expect(alpha1 - alpha0).toBeGreaterThanOrEqual(0);
      expect(alpha1 - alpha0).toBeLessThan(0.002);
      expect(halfY1 - halfY0).toBeGreaterThanOrEqual(0);
      expect(halfY1 - halfY0).toBeLessThan(0.01);
    }
  });

  // =========================================================================
  // 5. 1.5 Hz (< 2.0 Hz) Non-Negative Monotonic Pulse & reducedMotion / Flash-OFF 0 Hz Freeze
  // =========================================================================

  it('5. pulses non-negatively at 1.5 Hz (< 2.0 Hz) without shrinking below 1.00x baseline, and freezes strictly at 0 Hz under reducedMotion or Flash-OFF', () => {
    expect(KILN_RAM_PRE_ENRAGE_PULSE_HZ).toBe(1.5);
    expect(KILN_RAM_PRE_ENRAGE_PULSE_HZ).toBeLessThan(2.0);

    const ram = makeKilnRam({ radius: 20, hp: 57.5, maxHp: 100, enraged: false });

    // 5A. reducedMotion=true @ Flash=100%: strictly 0 Hz bit-identical across timestamps
    const rmRef = stripOrders(
      renderKilnRamCapture(ram, 1, { elapsedMs: 0, reducedMotion: true }).detailOps,
    );
    for (const tMs of [83.33, PEAK_MS, 333.33, TROUGH_MS, 987, 5432] as const) {
      const sample = stripOrders(
        renderKilnRamCapture(ram, 1, { elapsedMs: tMs, reducedMotion: true }).detailOps,
      );
      expect(sample, `reducedMotion=true bit-identical @ t=${tMs}`).toEqual(rmRef);
    }

    // 5B. Flash=0% @ reducedMotion=false: strictly 0 Hz bit-identical across timestamps
    const offRef = stripOrders(
      renderKilnRamCapture(ram, 0, { elapsedMs: 0, reducedMotion: false }).detailOps,
    );
    for (const tMs of [83.33, PEAK_MS, 333.33, TROUGH_MS, 987, 5432] as const) {
      const sample = stripOrders(
        renderKilnRamCapture(ram, 0, { elapsedMs: tMs, reducedMotion: false }).detailOps,
      );
      expect(sample, `Flash=0% bit-identical @ t=${tMs}`).toEqual(offRef);
    }

    // 5C. Non-negative monotonic 1.5 Hz sine pulse (reducedMotion=false, Flash > 0)
    const sampleCore = (flash: number, tMs: number, reducedMotion = false) => {
      const cap = renderKilnRamCapture(ram, flash, { elapsedMs: tMs, reducedMotion });
      const core = cap.detailOps.filter(isMoltenCoreRect)[0]!;
      return {
        halfY: core.rect![3] * 0.5,
        width: core.rect![2],
        alpha: core.alpha,
      };
    };

    const offBase = sampleCore(0, TROUGH_MS, false);
    const rmBase = sampleCore(1, TROUGH_MS, true);
    const trough100 = sampleCore(1, TROUGH_MS, false);
    const peak100 = sampleCore(1, PEAK_MS, false);
    const trough50 = sampleCore(0.5, TROUGH_MS, false);
    const peak50 = sampleCore(0.5, PEAK_MS, false);

    // Trough equals exact 1.00x baseline (Flash-OFF & reducedMotion=true) — never shrinks < 1.00x
    expect(trough100.halfY).toBeCloseTo(offBase.halfY, 6);
    expect(trough100.halfY).toBeCloseTo(rmBase.halfY, 6);
    expect(trough100.halfY).toBeGreaterThanOrEqual(offBase.halfY);
    expect(trough100.alpha).toBeCloseTo(0.94, 6);
    expect(rmBase.alpha).toBeCloseTo(0.94, 6);

    expect(peak100.halfY).toBeGreaterThan(trough100.halfY);
    expect(peak100.halfY / trough100.halfY).toBeCloseTo(1.04, 6);
    expect(peak100.alpha).toBeCloseTo(0.98, 6);
    expect(peak100.width).toBeCloseTo(offBase.width, 6);

    expect(trough50.halfY).toBeCloseTo(offBase.halfY, 6);
    expect(trough50.alpha).toBeCloseTo(0.91, 6);
    expect(peak50.halfY / trough50.halfY).toBeCloseTo(1.02, 6);
    expect(peak50.alpha).toBeCloseTo(0.93, 6);

    // Full-cycle + negative + multi-hour sweep verifying exact 0.5 + 0.5*sin(2*pi*1.5*t)
    const sweepMs = [
      -TROUGH_MS, // sin = +1 => peak
      -333.3333333, // sin = 0 => mid
      -PEAK_MS, // sin = -1 => trough
      0,
      83.3333333,
      PEAK_MS,
      250,
      333.3333333,
      416.6666667,
      TROUGH_MS,
      666.6666667,
      3_600_000,
      3_600_000 + PEAK_MS,
      3_600_000 + TROUGH_MS,
    ] as const;

    for (const tMs of sweepMs) {
      const s = sampleCore(1, tMs, false);
      const expectedPulse01 =
        0.5 + 0.5 * Math.sin(tMs * 0.001 * Math.PI * 2 * KILN_RAM_PRE_ENRAGE_PULSE_HZ);
      expect(s.halfY, `t=${tMs}ms >= 1.00x baseline`).toBeGreaterThanOrEqual(offBase.halfY - 1e-12);
      expect(s.halfY, `t=${tMs}ms <= 1.04x baseline`).toBeLessThanOrEqual(
        offBase.halfY * 1.04 + 1e-9,
      );
      expect(s.halfY / offBase.halfY, `t=${tMs}ms smooth 1.5Hz sine scale`).toBeCloseTo(
        1 + 0.04 * expectedPulse01,
        5,
      );
      expect(s.alpha, `t=${tMs}ms smooth 1.5Hz alpha`).toBeCloseTo(
        0.88 + 0.06 + 0.04 * expectedPulse01,
        5,
      );
    }

    // Non-finite elapsedMs falls back cleanly to t = 0 with zero NaN calls
    const t0Ref = stripOrders(
      renderKilnRamCapture(ram, 1, { elapsedMs: 0, reducedMotion: false }).detailOps,
    );
    for (const badMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      const sample = stripOrders(
        renderKilnRamCapture(ram, 1, { elapsedMs: badMs, reducedMotion: false }).detailOps,
      );
      expect(sample, `non-finite elapsedMs=${String(badMs)} matches t=0`).toEqual(t0Ref);
    }
  });

  // =========================================================================
  // 6. Bastion-Shielded Pre-Boil Strict 2-Pass Order & Alpha Isolation
  // =========================================================================

  it('6. enforces strict 2-Pass order on Bastion-shielded pre-boil #12 kiln-ram (Pass-1 prow & shield backings < Pass-2 prow/grates/gX1 core < Bastion foreground arc)', () => {
    const ram = makeKilnRam({
      radius: 20,
      hp: 57.5,
      maxHp: 100,
      enraged: false,
      shield: 80,
      maxShield: 80,
      eliteAffix: 'bastion',
    });

    for (const flash of [0, 0.5, 1] as const) {
      for (const tMs of [TROUGH_MS, PEAK_MS] as const) {
        const cap = renderKilnRamCapture(ram, flash, { elapsedMs: tMs });
        const backings = cap.detailOps.filter(isDarkBackingOp);
        const brightFgs = cap.detailOps.filter(isBrightForegroundOp);
        const grates = findGrateRects(cap.detailOps, 20);
        const cores = cap.detailOps.filter(isMoltenCoreRect);
        const shieldFg = cap.detailOps.find(
          (op) => op.op === 'stroke' && !isDarkBackingOp(op) && op.arcs.length === 1,
        );

        expect(backings, `Bastion pre-boil@${flash} t=${tMs}: exact 2 Pass-1 backings`).toHaveLength(
          2,
        );
        expect(grates).toHaveLength(3);
        expect(cores).toHaveLength(1);
        expect(shieldFg).toBeDefined();

        const maxBackingOrder = Math.max(...backings.map((o) => o.order));
        const minBrightOrder = Math.min(...brightFgs.map((o) => o.order));
        const maxGrateOrder = Math.max(...grates.map((o) => o.order));
        const coreOrder = cores[0]!.order;

        expect(
          maxBackingOrder,
          `Bastion pre-boil@${flash} t=${tMs}: Pass-1 max < Pass-2 min`,
        ).toBeLessThan(minBrightOrder);
        expect(coreOrder, 'gX1 molten core strictly after all 3 grates').toBeGreaterThan(
          maxGrateOrder,
        );
        expect(coreOrder, 'gX1 molten core strictly before Bastion foreground arc').toBeLessThan(
          shieldFg!.order,
        );
        expect(shieldFg!.alpha, 'Bastion foreground arc alpha unaffected by core').toBeCloseTo(
          Math.min(1, 0.88 + 0.12 * flash),
          6,
        );
      }
    }
  });

  // =========================================================================
  // 7. Zero-GC Singleton Scratch SSOT & Sustained 60Hz Frame Stability
  // =========================================================================

  it('7. imports SSOT computeKilnRamPreEnrageRatio / KILN_RAM_PRE_ENRAGE_PULSE_HZ, reuses zero-GC singleton scratch, and sustains 240-frame multi-ram render cleanly', () => {
    const rendererSrc = readFileSync(
      resolve(process.cwd(), 'src/render/canvasRenderer.ts'),
      'utf8',
    );
    expect(rendererSrc).toContain('computeKilnRamPreEnrageRatio');
    expect(rendererSrc).toContain('KILN_RAM_PRE_ENRAGE_PULSE_HZ');
    expect(rendererSrc).toContain('KILN_RAM_PRE_ENRAGE_SCRATCH');

    const detailsStart = rendererSrc.indexOf('function drawExpansionSpeciesDetails(');
    expect(detailsStart).toBeGreaterThan(-1);
    const kilnStart = rendererSrc.indexOf("if (species === 'kiln-ram')", detailsStart);
    expect(kilnStart).toBeGreaterThan(-1);
    const kilnBlock = rendererSrc.slice(kilnStart, kilnStart + 3600);
    // Must call computeKilnRamPreEnrageRatio with the module-level scratch (never an inline object literal)
    expect(kilnBlock).toContain('computeKilnRamPreEnrageRatio(KILN_RAM_PRE_ENRAGE_SCRATCH)');
    expect(kilnBlock).not.toMatch(/computeKilnRamPreEnrageRatio\s*\(\s*\{/);

    // 240-frame multi-state render loop (calm + pre-boil + enraged + Bastion pre-boil)
    const spy = createCanvasSpy();
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({ seed: 9707, accessibility: makeA11y(1) });
    const enemies: readonly RenderEnemySnapshot[] = [
      makeKilnRam({ id: 'ram-calm', x: 460, y: 260, hp: 90, maxHp: 100, enraged: false }),
      makeKilnRam({ id: 'ram-pre-1', x: 580, y: 360, hp: 64, maxHp: 100, enraged: false }),
      makeKilnRam({ id: 'ram-pre-2', x: 700, y: 460, hp: 51, maxHp: 100, enraged: false, shield: 60, maxShield: 60, eliteAffix: 'bastion' }),
      makeKilnRam({ id: 'ram-enr', x: 820, y: 560, hp: 38, maxHp: 100, enraged: true }),
    ];

    for (let frame = 0; frame < 240; frame += 1) {
      spy.clearOps();
      renderer.render(spy.ctx, makeSnapshot(frame * 16.6667, enemies), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 16.6667,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      // 1 (ram-pre-1) + 1 (ram-pre-2) + 3 (ram-enr) = 5 molten core fillRects per frame
      expect(spy.ops.filter(isMoltenCoreRect)).toHaveLength(5);
    }
  });
});
