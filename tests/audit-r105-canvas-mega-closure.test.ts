import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
  FISSION_IMMINENT_SPLIT_FLASH_HEX,
  FISSION_IMMINENT_SPLIT_HP_RATIO,
  FISSION_IMMINENT_SPLIT_PULSE_HZ,
  FISSION_IMMINENT_SPLIT_STEADY_HEX,
  isFissionEliteImminentSplit,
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
import type { MutableShakeSample, ShakeSample } from '../src/render/screenShake.ts';
import { TOP_ENGAGE_Y } from '../src/sim/constants.ts';

// ---------------------------------------------------------------------------
// Exact Float & 8-Bit sRGB Luminance / WCAG 1.4.11 Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const SPECIES_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const SPECIES_BACKING_HEX = 0x0e1116;
const AFFIX_BACKING_CSS = '#0D1015';
const HIT_FLASH_CSS = PALETTE.feedback.hitFlash.toUpperCase(); // #FFFDF7
const CRIT_INNER_FLASH_CSS = PALETTE.damageNumber.crit.toUpperCase(); // #FFF5C0
const MIN_WCAG_CR = 3.05;

interface AuditSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
  readonly pureBacking?: boolean;
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function hexToCss(hex: number): string {
  return `#${(hex & 0xffffff).toString(16).padStart(6, '0').toUpperCase()}`;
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

function buildAuditSurfaces(): readonly AuditSurface[] {
  const bk = unpackHex(SPECIES_BACKING_HEX);
  const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
  const slate4e = unpackHex(0x4e5460);
  let wf = slate4e;
  let w8 = slate4e;
  for (let i = 0; i < 2; i += 1) {
    wf = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, wf);
    w8 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, w8);
  }
  return [
    { label: '#0E1116', f: bk, b8: bk, pureBacking: true },
    { label: '#25282f', f: unpackHex(0x25282f), b8: unpackHex(0x25282f) },
    { label: '#333845', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#464b56', f: unpackHex(0x464b56), b8: unpackHex(0x464b56) },
    { label: '#4e5460+2xWarderON', f: wf, b8: w8 },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
    { label: '#fffdf7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
  ];
}

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy (Shapes + Clips + Transforms + Text + Finite Guard)
// ---------------------------------------------------------------------------

interface SpyArc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly startAngle: number;
  readonly endAngle: number;
}

interface SpyRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect' | 'fillText' | 'strokeText';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly points: readonly Point2D[];
  readonly arcs: readonly SpyArc[];
  readonly rect?: readonly [number, number, number, number];
  readonly text?: string;
  readonly textX?: number;
  readonly textY?: number;
  readonly maxWidth?: number;
  readonly font: string;
  readonly textAlign: string;
  readonly textBaseline: string;
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
}

interface TransformCall {
  readonly kind: 'translate' | 'rotate';
  readonly x: number;
  readonly y: number;
  readonly rad: number;
  readonly depth: number;
}

interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly transforms: TransformCall[];
  readonly clipRects: SpyRect[];
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
  readonly getClipCount: () => number;
  readonly clear: () => void;
} {
  const ops: SpyOp[] = [];
  const transforms: TransformCall[] = [];
  const clipRects: SpyRect[] = [];
  let seq = 0;
  let nanCalls = 0;
  let clipCount = 0;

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
  let pendingRect: SpyRect | null = null;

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
      if (prev !== undefined) {
        st = prev;
      }
    },
    translate(x: number, y: number): void {
      checkFinite(x, y);
      transforms.push({ kind: 'translate', x, y, rad: 0, depth: stack.length });
      const c = Math.cos(st.rot);
      const s = Math.sin(st.rot);
      st.tx += x * c - y * s;
      st.ty += x * s + y * c;
    },
    rotate(rad: number): void {
      checkFinite(rad);
      transforms.push({ kind: 'rotate', x: 0, y: 0, rad, depth: stack.length });
      st.rot += rad;
    },
    scale(x: number, y: number): void {
      checkFinite(x, y);
    },
    beginPath(): void {
      curPts = [];
      curArcs = [];
      pendingRect = null;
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
      sAngle: number,
      eAngle: number,
    ): void {
      checkFinite(x, y, rx, ry, rot, sAngle, eAngle);
    },
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      pendingRect = { x, y, w, h };
      curPts.push([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
    },
    clip(): void {
      clipCount += 1;
      if (pendingRect !== null) {
        clipRects.push(pendingRect);
      }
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
        font: st.font,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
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
        font: st.font,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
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
        font: st.font,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    fillText(text: string, x: number, y: number, maxWidth?: number): void {
      checkFinite(x, y);
      if (maxWidth !== undefined) {
        checkFinite(maxWidth);
      }
      ops.push({
        order: seq++,
        op: 'fillText',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [[x, y]],
        arcs: [],
        text,
        textX: x,
        textY: y,
        maxWidth,
        font: st.font,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    strokeText(text: string, x: number, y: number, maxWidth?: number): void {
      checkFinite(x, y);
      if (maxWidth !== undefined) {
        checkFinite(maxWidth);
      }
      ops.push({
        order: seq++,
        op: 'strokeText',
        color: st.strokeStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [[x, y]],
        arcs: [],
        text,
        textX: x,
        textY: y,
        maxWidth,
        font: st.font,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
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
    transforms,
    clipRects,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
    getClipCount: () => clipCount,
    clear: () => {
      ops.length = 0;
      transforms.length = 0;
      clipRects.length = 0;
      seq = 0;
      clipCount = 0;
    },
  };
}

// ---------------------------------------------------------------------------
// Geometry, Text-Box & Fixture Helpers
// ---------------------------------------------------------------------------

function parseFontPx(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m ? Number(m[1]) : 12;
}

function estimateNaturalTextWidth(text: string, px: number): number {
  let w = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 32) {
      w += px * 0.32;
    } else if (code > 0x2e80) {
      w += px * 1.0;
    } else {
      w += px * 0.62;
    }
  }
  return w;
}

function computeTextBox(op: SpyOp, useMaxWidthCeiling = false): RectBox {
  const px = parseFontPx(op.font);
  const text = op.text ?? '';
  const x = op.textX ?? 0;
  const y = op.textY ?? 0;
  const naturalW = estimateNaturalTextWidth(text, px);
  const w = useMaxWidthCeiling
    ? op.maxWidth !== undefined
      ? op.maxWidth
      : naturalW
    : op.maxWidth !== undefined
      ? Math.min(naturalW, op.maxWidth)
      : naturalW;
  const left = op.textAlign === 'right' ? x - w : op.textAlign === 'center' ? x - w * 0.5 : x;
  const right = left + w;
  const top = op.textBaseline === 'top' ? y : y - px;
  const bottom = top + px;
  return { left, top, right, bottom };
}

function pathBounds(pts: readonly Point2D[]): RectBox {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < pts.length; i += 1) {
    const [x, y] = pts[i]!;
    if (x < left) left = x;
    if (y < top) top = y;
    if (x > right) right = x;
    if (y > bottom) bottom = y;
  }
  return { left, top, right, bottom };
}

function opsBounds(ops: readonly SpyOp[]): RectBox {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const op of ops) {
    for (const [x, y] of op.points) {
      if (x < left) left = x;
      if (y < top) top = y;
      if (x > right) right = x;
      if (y > bottom) bottom = y;
    }
  }
  return { left, top, right, bottom };
}

function boxesOverlap(a: RectBox, b: RectBox, eps = 1e-4): boolean {
  return (
    a.left < b.right - eps &&
    a.right > b.left + eps &&
    a.top < b.bottom - eps &&
    a.bottom > b.top + eps
  );
}

function makeA11y(
  flashIntensity: number,
  shakeEnabled = false,
  shakeIntensity = 0,
  reducedMotion?: boolean,
): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled,
    shakeIntensity,
    flashEnabled: flashIntensity > 0,
    flashIntensity,
    ...(reducedMotion !== undefined ? { reducedMotion } : {}),
  };
}

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'r105-e1',
    kind: 'crawler',
    species: 'ash-dragger',
    x: 640,
    y: 360,
    vx: 0,
    vy: 48,
    radius: 16,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    hardness: 0.25,
    ...overrides,
  };
}

function makeWorldSnapshot(
  enemies: readonly RenderEnemySnapshot[],
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  return {
    tick: 60,
    elapsedMs: 125,
    width: 1280,
    height: 960,
    road: { left: 280, right: 1000, top: 0, bottom: 960, orientation: 'vertical' },
    phase: 'combat',
    tide: 14,
    totalTides: 20,
    tideProgress: 0.55,
    kills: 42,
    defenseLineY: 820,
    turret: {
      x: 640,
      y: 860,
      aimAngle: -Math.PI / 2,
      hp: 80,
      maxHp: 100,
      heat: 45,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies,
    projectiles: [],
    ...overrides,
  };
}

function stripOrders(ops: readonly SpyOp[]): readonly Omit<SpyOp, 'order'>[] {
  return ops.map(({ order: _order, ...rest }) => rest);
}

function countDarkAfterBright(ops: readonly SpyOp[]): number {
  let seenBright = false;
  let violations = 0;
  for (let i = 0; i < ops.length; i += 1) {
    const hex = parseCssHex(ops[i]!.color);
    if (hex === null) {
      continue;
    }
    const lum = rgbLum(unpackHex(hex));
    if (lum >= 0.2) {
      seenBright = true;
    } else if (lum < 0.05 && seenBright) {
      violations += 1;
    }
  }
  return violations;
}

// ===========================================================================
// 1. Item 1 [@tide-ashlings 3f5680e2 #1 / #300 35BJ]:
//    E1/E10/E12 Fission Elite Imminent-Split Twin-Wing Fissures Canvas2D Parity
// ===========================================================================

describe('Item 1 [@tide-ashlings 3f5680e2 #1 / 35BJ]: Canvas2D Fission Elite Imminent-Split Twin-Wing Fissures', () => {
  const PEAK_MS = 1000 / (4 * FISSION_IMMINENT_SPLIT_PULSE_HZ); // 125ms (sin = +1)
  const TROUGH_MS = (3 * 1000) / (4 * FISSION_IMMINENT_SPLIT_PULSE_HZ); // 375ms (sin = -1)
  const STEADY_SPLIT_CSS = hexToCss(FISSION_IMMINENT_SPLIT_STEADY_HEX); // #DCC05C
  const FLASH_SPLIT_CSS = hexToCss(FISSION_IMMINENT_SPLIT_FLASH_HEX); // #FFF7D6

  function extractAffixOpsForEnemy(
    enemy: RenderEnemySnapshot,
    opts: {
      readonly flashEnabled?: boolean;
      readonly flashIntensity?: number;
      readonly elapsedMs?: number;
      readonly reducedMotion?: boolean;
      readonly optionsReducedMotion?: boolean;
      readonly showEnemyBars?: boolean;
    } = {},
  ): {
    readonly affixOps: readonly SpyOp[];
    readonly enemyOps: readonly SpyOp[];
    readonly nanCalls: number;
    readonly saveDepth: number;
  } {
    const flashEnabled = opts.flashEnabled ?? true;
    const flashIntensity = opts.flashIntensity ?? 1;
    const elapsedMs = opts.elapsedMs ?? PEAK_MS;
    const a11y: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      shakeEnabled: false,
      shakeIntensity: 0,
      flashEnabled,
      flashIntensity,
      ...(opts.reducedMotion !== undefined ? { reducedMotion: opts.reducedMotion } : {}),
    };

    const run = (target: RenderEnemySnapshot, showBars: boolean) => {
      const spy = createCanvasSpy();
      const pipe = new FeedbackPipeline({ seed: 10501, accessibility: a11y });
      new CanvasRenderer().render(spy.ctx, makeWorldSnapshot([target], { elapsedMs }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: showBars,
        ...(opts.optionsReducedMotion !== undefined
          ? { reducedMotion: opts.optionsReducedMotion }
          : {}),
      });
      const enemyOps = spy.ops.filter(
        (op) => Math.abs(op.tx - target.x) < 1e-3 && Math.abs(op.ty - target.y) < 1e-3,
      );
      return {
        enemyOps,
        nanCalls: spy.getNanCalls(),
        saveDepth: spy.getSaveDepth(),
      };
    };

    const baseRes = run({ ...enemy, eliteAffix: undefined }, false);
    const fullRes = run(enemy, opts.showEnemyBars ?? false);
    const fullNoBarRes = opts.showEnemyBars ? run(enemy, false) : fullRes;
    expect(baseRes.saveDepth).toBe(0);
    expect(baseRes.nanCalls).toBe(0);
    expect(fullRes.saveDepth).toBe(0);
    expect(fullRes.nanCalls).toBe(0);

    const affixOps = fullNoBarRes.enemyOps.slice(baseRes.enemyOps.length);
    return {
      affixOps,
      enemyOps: fullRes.enemyOps,
      nanCalls: fullRes.nanCalls,
      saveDepth: fullRes.saveDepth,
    };
  }

  function splitFissionAffixOps(affixOps: readonly SpyOp[]): {
    readonly calmBackings: readonly SpyOp[];
    readonly splitBackings: readonly SpyOp[];
    readonly calmFgs: readonly SpyOp[];
    readonly splitFgs: readonly SpyOp[];
  } {
    const calmBackings = affixOps.filter(
      (op) => op.op === 'fill' && op.color.toUpperCase() === AFFIX_BACKING_CSS && op.points.length === 4,
    );
    const splitBackings = affixOps.filter(
      (op) => op.op === 'fill' && op.color.toUpperCase() === SPECIES_BACKING_CSS && op.points.length === 3,
    );
    const calmFgs = affixOps.filter(
      (op) =>
        op.op === 'fill' &&
        op.color.toUpperCase() !== AFFIX_BACKING_CSS &&
        op.color.toUpperCase() !== SPECIES_BACKING_CSS &&
        op.points.length === 4,
    );
    const splitFgs = affixOps.filter(
      (op) =>
        op.op === 'fill' &&
        op.points.length === 3 &&
        op.color.toUpperCase() !== AFFIX_BACKING_CSS &&
        op.color.toUpperCase() !== SPECIES_BACKING_CSS &&
        op.color.toUpperCase() !== '#FF623E' &&
        op.color.toUpperCase() !== '#FF734E',
    );
    return { calmBackings, splitBackings, calmFgs, splitFgs };
  }

  it('1A. emits strict 2-Pass (#0E1116 backing before pale-gold #DCC05C->#FFF7D6 notched split-chevrons, darkAfterBright===0) on E1/E10/E12 unshielded <=40% HP fission elites and fails closed on calm/shielded/dead/boss/non-finite', () => {
    expect(FISSION_IMMINENT_SPLIT_HP_RATIO).toBe(0.4);
    expect(FISSION_IMMINENT_SPLIT_PULSE_HZ).toBe(2.0);

    const speciesCases: ReadonlyArray<{
      readonly label: string;
      readonly kind: RenderEnemySnapshot['kind'];
      readonly species: string;
      readonly radius: number;
    }> = [
      { label: 'E1 cinder-brood (r=16)', kind: 'splitter', species: 'cinder-brood', radius: 16 },
      { label: 'E10 ember-spitter (r=14)', kind: 'spitter', species: 'ember-spitter', radius: 14 },
      { label: 'E12 ash-mite (r=10)', kind: 'rusher', species: 'ash-mite', radius: 10 },
      { label: 'base fissure-husk (r=18)', kind: 'splitter', species: 'fissure-husk', radius: 18 },
    ];

    for (const sc of speciesCases) {
      for (const flashOn of [false, true] as const) {
        // Exact 40% HP & 20% HP unshielded -> imminent split active
        for (const hp of [40, 20, 1] as const) {
          const unit = makeEnemy({
            id: `fiss-${sc.species}-${hp}`,
            kind: sc.kind,
            species: sc.species,
            radius: sc.radius,
            hp,
            maxHp: 100,
            shield: 0,
            maxShield: 40,
            eliteAffix: 'fission',
          });
          expect(isFissionEliteImminentSplit(unit)).toBe(true);

          const { affixOps } = extractAffixOpsForEnemy(unit, {
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            elapsedMs: PEAK_MS,
          });
          // Note: cinder-brood fission adds a 3rd dorsal pod inside rotated drawExpansionSpeciesDetails,
          // so filter strictly unrotated screen-aligned affix ops (|rot| < 1e-6).
          const unrotatedAffix = affixOps.filter((op) => Math.abs(op.rot) < 1e-6);
          const { calmBackings, splitBackings, calmFgs, splitFgs } =
            splitFissionAffixOps(unrotatedAffix);

          expect(calmBackings, `${sc.label} hp=${hp}: 4 calm diamond backings`).toHaveLength(4);
          expect(splitBackings, `${sc.label} hp=${hp}: 4 Pass-1 #0E1116 split-chevron backing tris`).toHaveLength(4);
          expect(calmFgs, `${sc.label} hp=${hp}: 4 calm violet diamonds`).toHaveLength(4);
          expect(splitFgs, `${sc.label} hp=${hp}: 4 Pass-2 split-chevron fg tris`).toHaveLength(4);

          // Pure fill-only polygons, zero strokes
          expect(unrotatedAffix.every((op) => op.op === 'fill')).toBe(true);

          // Strict 2-Pass across entire affix op stream: darkAfterBright === 0
          expect(
            countDarkAfterBright(unrotatedAffix),
            `${sc.label} hp=${hp} flash=${flashOn}: darkAfterBright === 0`,
          ).toBe(0);

          const maxBackingOrder = Math.max(
            ...calmBackings.map((o) => o.order),
            ...splitBackings.map((o) => o.order),
          );
          const minFgOrder = Math.min(
            ...calmFgs.map((o) => o.order),
            ...splitFgs.map((o) => o.order),
          );
          expect(maxBackingOrder).toBeLessThan(minFgOrder);

          // Exact expected colors
          const expectedFgCss = flashOn ? FLASH_SPLIT_CSS : STEADY_SPLIT_CSS;
          for (const fg of splitFgs) {
            expect(fg.color.toUpperCase()).toBe(expectedFgCss);
          }
          for (const bk of splitBackings) {
            expect(bk.color.toUpperCase()).toBe(SPECIES_BACKING_CSS);
            expect(bk.alpha).toBeCloseTo(flashOn ? 0.96 : 0.9, 6);
          }

          // Bilateral left/right symmetry & zero overlap with calm violet diamonds
          const rightCalm = calmFgs.filter((o) => o.points.every((p) => p[0] > 0));
          const rightSplitFg = splitFgs.filter((o) => o.points.every((p) => p[0] > 0));
          const leftSplitFg = splitFgs.filter((o) => o.points.every((p) => p[0] < 0));
          const rightSplitBk = splitBackings.filter((o) => o.points.every((p) => p[0] > 0));
          expect(rightSplitFg).toHaveLength(2);
          expect(leftSplitFg).toHaveLength(2);
          expect(rightSplitBk).toHaveLength(2);

          const rCalmBox = opsBounds(rightCalm);
          const rSplitFgBox = opsBounds(rightSplitFg);
          const lSplitFgBox = opsBounds(leftSplitFg);
          const rSplitBkBox = opsBounds(rightSplitBk);

          // Mirror symmetry
          expect(lSplitFgBox.left).toBeCloseTo(-rSplitFgBox.right, 3);
          expect(lSplitFgBox.right).toBeCloseTo(-rSplitFgBox.left, 3);
          expect(lSplitFgBox.top).toBeCloseTo(rSplitFgBox.top, 3);
          expect(lSplitFgBox.bottom).toBeCloseTo(rSplitFgBox.bottom, 3);

          // Backing strictly encloses foreground
          expect(rSplitBkBox.left).toBeLessThan(rSplitFgBox.left);
          expect(rSplitBkBox.right).toBeGreaterThan(rSplitFgBox.right);
          expect(rSplitBkBox.top).toBeLessThan(rSplitFgBox.top);
          expect(rSplitBkBox.bottom).toBeGreaterThan(rSplitFgBox.bottom);

          // Zero overlap between split chevron backing and calm violet foreground diamonds
          expect(
            boxesOverlap(rSplitBkBox, rCalmBox),
            `${sc.label}: split backing must not overlap calm violet diamonds`,
          ).toBe(false);
        }
      }
    }

    // Negative / fail-closed guards -> ZERO split-chevron tris
    const guardCases: ReadonlyArray<{
      readonly label: string;
      readonly enemy: RenderEnemySnapshot;
    }> = [
      { label: 'calm 41% HP', enemy: makeEnemy({ hp: 41, maxHp: 100, shield: 0, eliteAffix: 'fission' }) },
      { label: 'calm 40.01% HP', enemy: makeEnemy({ hp: 40.01, maxHp: 100, shield: 0, eliteAffix: 'fission' }) },
      { label: 'shielded 20% HP', enemy: makeEnemy({ hp: 20, maxHp: 100, shield: 1, maxShield: 40, eliteAffix: 'fission' }) },
      { label: 'dead hp=0', enemy: makeEnemy({ hp: 0, maxHp: 100, shield: 0, eliteAffix: 'fission' }) },
      { label: 'dead hp=-5', enemy: makeEnemy({ hp: -5, maxHp: 100, shield: 0, eliteAffix: 'fission' }) },
      { label: 'hp=NaN', enemy: makeEnemy({ hp: Number.NaN, maxHp: 100, shield: 0, eliteAffix: 'fission' }) },
      { label: 'maxHp=NaN', enemy: makeEnemy({ hp: 20, maxHp: Number.NaN, shield: 0, eliteAffix: 'fission' }) },
      { label: 'maxHp=0', enemy: makeEnemy({ hp: 20, maxHp: 0, shield: 0, eliteAffix: 'fission' }) },
      { label: 'shield=NaN', enemy: makeEnemy({ hp: 20, maxHp: 100, shield: Number.NaN, eliteAffix: 'fission' }) },
      { label: 'hp=+Infinity', enemy: makeEnemy({ hp: Number.POSITIVE_INFINITY, maxHp: 100, shield: 0, eliteAffix: 'fission' }) },
      { label: 'boss with fission', enemy: makeEnemy({ kind: 'boss', isBoss: true, hp: 20, maxHp: 100, shield: 0, eliteAffix: 'fission' }) },
      { label: 'non-fission surge', enemy: makeEnemy({ hp: 20, maxHp: 100, shield: 0, eliteAffix: 'surge' }) },
      { label: 'non-fission bastion', enemy: makeEnemy({ hp: 20, maxHp: 100, shield: 0, eliteAffix: 'bastion' }) },
      { label: 'non-fission scorch-wake', enemy: makeEnemy({ hp: 20, maxHp: 100, shield: 0, eliteAffix: 'scorch-wake' }) },
    ];

    for (const gc of guardCases) {
      const { affixOps } = extractAffixOpsForEnemy(gc.enemy, {
        flashEnabled: true,
        flashIntensity: 1,
        elapsedMs: PEAK_MS,
      });
      const unrotated = affixOps.filter((op) => Math.abs(op.rot) < 1e-6);
      const { splitBackings, splitFgs } = splitFissionAffixOps(unrotated);
      expect(splitBackings, `${gc.label}: 0 split backing tris`).toHaveLength(0);
      expect(splitFgs, `${gc.label}: 0 split fg tris`).toHaveLength(0);
    }
  });

  it('1B. clears unshielded HP bar across r=8..24 with zero overlap, meets WCAG >= 3.05:1 & 101-step monotonicity, and freezes at 0Hz under reducedMotion / Flash-OFF', () => {
    const surfaces = buildAuditSurfaces();
    const bkRgb = unpackHex(SPECIES_BACKING_HEX);

    // Zero overlap vs unshielded HP bar across r = 8..24
    for (const r of [8, 10, 12, 14, 16, 18, 20, 24] as const) {
      const unit = makeEnemy({
        radius: r,
        hp: 30,
        maxHp: 100,
        shield: 0,
        maxShield: 0,
        eliteAffix: 'fission',
      });
      const resNoBar = extractAffixOpsForEnemy(unit, {
        flashEnabled: true,
        flashIntensity: 1,
        elapsedMs: PEAK_MS,
        showEnemyBars: false,
      });
      const resWithBar = extractAffixOpsForEnemy(unit, {
        flashEnabled: true,
        flashIntensity: 1,
        elapsedMs: PEAK_MS,
        showEnemyBars: true,
      });
      const barRects = resWithBar.enemyOps
        .slice(resNoBar.enemyOps.length)
        .filter((o) => o.op === 'fillRect' && o.rect !== undefined);
      expect(barRects.length).toBeGreaterThanOrEqual(2);

      const unrotated = resNoBar.affixOps.filter((o) => Math.abs(o.rot) < 1e-6);
      const { splitBackings, splitFgs } = splitFissionAffixOps(unrotated);
      expect(splitBackings).toHaveLength(4);
      expect(splitFgs).toHaveLength(4);

      const rightSplitBox = opsBounds([
        ...splitBackings.filter((o) => o.points.every((p) => p[0] > 0)),
        ...splitFgs.filter((o) => o.points.every((p) => p[0] > 0)),
      ]);
      const leftSplitBox = opsBounds([
        ...splitBackings.filter((o) => o.points.every((p) => p[0] < 0)),
        ...splitFgs.filter((o) => o.points.every((p) => p[0] < 0)),
      ]);
      for (const barOp of barRects) {
        const [bx, by, bw, bh] = barOp.rect!;
        const barBox: RectBox = { left: bx, top: by, right: bx + bw, bottom: by + bh };
        expect(boxesOverlap(rightSplitBox, barBox), `r=${r}: right split clears HP bar`).toBe(false);
        expect(boxesOverlap(leftSplitBox, barBox), `r=${r}: left split clears HP bar`).toBe(false);
      }
    }

    // 101-step (0%..100%) WCAG CR >= 3.05:1 & float/8-bit luminance + geometry monotonicity at peak & trough
    const target = makeEnemy({
      kind: 'spitter',
      species: 'ember-spitter',
      radius: 14,
      hp: 30,
      maxHp: 100,
      shield: 0,
      maxShield: 0,
      eliteAffix: 'fission',
    });

    for (const phase of [
      { label: 'peak(125ms)', elapsedMs: PEAK_MS },
      { label: 'trough(375ms)', elapsedMs: TROUGH_MS },
    ] as const) {
      let prevLumF = new Array<number>(surfaces.length).fill(-1);
      let prevLum8 = new Array<number>(surfaces.length).fill(-1);
      let prevTipReach = -1;
      let lum0 = 0;
      let lum1 = 0;

      for (let step = 0; step <= 100; step += 1) {
        const intensity = step / 100;
        const { affixOps } = extractAffixOpsForEnemy(target, {
          flashEnabled: step > 0,
          flashIntensity: intensity,
          elapsedMs: phase.elapsedMs,
        });
        const unrotated = affixOps.filter((o) => Math.abs(o.rot) < 1e-6);
        const { splitBackings, splitFgs } = splitFissionAffixOps(unrotated);
        expect(splitBackings).toHaveLength(4);
        expect(splitFgs).toHaveLength(4);

        const bkOp = splitBackings[0]!;
        const fgOp = splitFgs[0]!;
        const fgRgb = unpackHex(parseCssHex(fgOp.color)!);
        if (step === 0) {
          expect(rgbLum(fgRgb), 'Flash-OFF raw lum <= 0.55').toBeLessThanOrEqual(0.55);
        }

        const tipReach = opsBounds(splitFgs.filter((o) => o.points.every((p) => p[0] > 0))).right;
        if (step > 0) {
          expect(tipReach, `${phase.label} step ${step}% tipReach monotonic`).toBeGreaterThanOrEqual(
            prevTipReach - 1e-12,
          );
        }
        prevTipReach = tipReach;

        for (let s = 0; s < surfaces.length; s += 1) {
          const surf = surfaces[s]!;
          const effBgF = surf.pureBacking ? bkRgb : blendFloat(bkRgb, bkOp.alpha, surf.f);
          const effBg8 = surf.pureBacking ? bkRgb : blend8Bit(bkRgb, bkOp.alpha, surf.b8);
          const lF = rgbLum(blendFloat(fgRgb, fgOp.alpha, effBgF));
          const l8 = rgbLum(blend8Bit(fgRgb, fgOp.alpha, effBg8));
          expect(contrastRatio(lF, rgbLum(effBgF)), `${phase.label} step ${step}% ${surf.label} float CR`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          expect(contrastRatio(l8, rgbLum(effBg8)), `${phase.label} step ${step}% ${surf.label} 8-bit CR`).toBeGreaterThanOrEqual(MIN_WCAG_CR);

          if (surf.pureBacking) {
            if (step === 0) lum0 = lF;
            if (step === 1) lum1 = lF;
          }
          if (step > 0) {
            expect(lF, `${phase.label} step ${step}% ${surf.label} float monotonic`).toBeGreaterThanOrEqual(prevLumF[s]! - 1e-12);
            expect(l8, `${phase.label} step ${step}% ${surf.label} 8-bit monotonic`).toBeGreaterThanOrEqual(prevLum8[s]! - 1e-12);
          }
          prevLumF[s] = lF;
          prevLum8[s] = l8;
        }
      }
      expect(lum1 - lum0, `${phase.label} smooth 0%->1% ramp`).toBeGreaterThanOrEqual(0);
      expect(lum1 - lum0, `${phase.label} zero 0%->1% cliff`).toBeLessThan(0.01);
    }

    // 0Hz freeze under reducedMotion=true (both pipeline & options) and Flash-OFF; non-negative 2.0Hz pulse when active
    const rmPipeRef = stripOrders(
      extractAffixOpsForEnemy(target, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
        elapsedMs: 0,
      }).affixOps,
    );
    const offRef = stripOrders(
      extractAffixOpsForEnemy(target, {
        flashEnabled: false,
        flashIntensity: 0,
        reducedMotion: false,
        elapsedMs: 0,
      }).affixOps,
    );
    for (const tMs of [62.5, PEAK_MS, 250, TROUGH_MS, 1000] as const) {
      expect(
        stripOrders(
          extractAffixOpsForEnemy(target, {
            flashEnabled: true,
            flashIntensity: 1,
            reducedMotion: true,
            elapsedMs: tMs,
          }).affixOps,
        ),
        `pipeline RM=true 0Hz @t=${tMs}`,
      ).toEqual(rmPipeRef);
      expect(
        stripOrders(
          extractAffixOpsForEnemy(target, {
            flashEnabled: true,
            flashIntensity: 1,
            reducedMotion: false,
            optionsReducedMotion: true,
            elapsedMs: tMs,
          }).affixOps,
        ),
        `options RM=true 0Hz @t=${tMs}`,
      ).toEqual(rmPipeRef);
      expect(
        stripOrders(
          extractAffixOpsForEnemy(target, {
            flashEnabled: false,
            flashIntensity: 0,
            reducedMotion: false,
            elapsedMs: tMs,
          }).affixOps,
        ),
        `Flash-OFF 0Hz @t=${tMs}`,
      ).toEqual(offRef);
    }

    // Active 2.0Hz non-negative pulse: peak > trough === baseline (never shrinks)
    const measureTipReach = (flashOn: boolean, tMs: number): number => {
      const { affixOps } = extractAffixOpsForEnemy(target, {
        flashEnabled: flashOn,
        flashIntensity: flashOn ? 1 : 0,
        elapsedMs: tMs,
      });
      const { splitFgs } = splitFissionAffixOps(affixOps.filter((o) => Math.abs(o.rot) < 1e-6));
      return opsBounds(splitFgs.filter((o) => o.points.every((p) => p[0] > 0))).right;
    };
    const baseTip = measureTipReach(false, TROUGH_MS);
    const troughTip = measureTipReach(true, TROUGH_MS);
    const peakTip = measureTipReach(true, PEAK_MS);
    expect(troughTip).toBeCloseTo(baseTip, 5);
    expect(peakTip).toBeGreaterThan(troughTip + 1.0);

    // Non-finite elapsedMs falls back cleanly to t=0 with zero NaN args
    const t0Ref = stripOrders(
      extractAffixOpsForEnemy(target, { flashEnabled: true, flashIntensity: 1, elapsedMs: 0 }).affixOps,
    );
    for (const badMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      expect(
        stripOrders(
          extractAffixOpsForEnemy(target, { flashEnabled: true, flashIntensity: 1, elapsedMs: badMs })
            .affixOps,
        ),
        `non-finite elapsedMs=${String(badMs)} matches t=0`,
      ).toEqual(t0Ref);
    }
  });
});

// ===========================================================================
// 2. Item 3 [R103-P1-1]:
//    CanvasRenderer Shake [V] Gating & Non-Conflicting shakeOverride Hardening
// ===========================================================================

describe('Item 3 [R103-P1-1]: CanvasRenderer [V] Shake Accessibility Boundary & shakeOverride Gating', () => {
  const crawler = makeEnemy({ id: 'shake-c', kind: 'crawler', x: 640, y: 360, radius: 18 });

  it('2A. enforces [V] shake gate directly in CanvasRenderer on normal gameplay path even if screenShake.sample returns non-zero', () => {
    const snap = makeWorldSnapshot([crawler]);
    const blockedA11yCases: ReadonlyArray<{
      readonly label: string;
      readonly a11y: AccessibilitySettings;
    }> = [
      { label: 'shakeEnabled=false, intensity=1', a11y: makeA11y(1, false, 1) },
      { label: 'shakeEnabled=false, intensity=0', a11y: makeA11y(1, false, 0) },
      { label: 'shakeEnabled=true, intensity=0', a11y: makeA11y(1, true, 0) },
      { label: 'shakeEnabled=true, intensity=-0.5', a11y: makeA11y(1, true, -0.5) },
      { label: 'shakeEnabled=true, intensity=NaN', a11y: makeA11y(1, true, Number.NaN) },
      { label: 'shakeEnabled=true, intensity=+Infinity', a11y: makeA11y(1, true, Number.POSITIVE_INFINITY) },
      { label: 'shakeEnabled=true, intensity=-Infinity', a11y: makeA11y(1, true, Number.NEGATIVE_INFINITY) },
    ];

    for (const tc of blockedA11yCases) {
      const pipe = new FeedbackPipeline({ seed: 10510, accessibility: tc.a11y });
      // Stub sample() to try leaking non-zero shake even when accessibility forbids it
      pipe.screenShake.sample = (_a?: AccessibilitySettings, out?: MutableShakeSample): ShakeSample => {
        if (out !== undefined) {
          out.offsetX = 5.5;
          out.offsetY = -4.25;
          out.rotationRad = 0.002;
          return out;
        }
        return { offsetX: 5.5, offsetY: -4.25, rotationRad: 0.002 };
      };
      // Override accessibility getter directly so NaN/Inf/negative values reach render()
      Object.defineProperty(pipe, 'accessibility', {
        value: tc.a11y,
        configurable: true,
      });

      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth(), tc.label).toBe(0);
      expect(spy.getNanCalls(), tc.label).toBe(0);
      expect(
        spy.transforms.filter((t) => t.depth === 2),
        `${tc.label}: normal gameplay path must emit 0 camera shake transforms`,
      ).toHaveLength(0);
    }
  });

  it('2B. fails closed on non-finite/negative shakeIntensity, scales shakeOverride when shakeEnabled=true, enforces [V] under respectShakeAccessibility=true, and preserves audit-r90/r101 legacy contract', () => {
    const snap = makeWorldSnapshot([crawler]);
    const override: ShakeSample = { offsetX: 16, offsetY: -8, rotationRad: 0.08 };

    // 1. Non-finite or negative shakeIntensity MUST fail closed to 0 on shakeOverride regardless of shakeEnabled
    for (const shakeEnabled of [false, true] as const) {
      for (const badIntensity of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -0.5,
      ] as const) {
        const pipe = new FeedbackPipeline({ seed: 10511 });
        Object.defineProperty(pipe, 'accessibility', {
          value: makeA11y(1, shakeEnabled, badIntensity),
          configurable: true,
        });
        const spy = createCanvasSpy();
        new CanvasRenderer().render(spy.ctx, snap, pipe, {
          showAimReticle: false,
          showMinimalHud: false,
          showEnemyBars: false,
          shakeOverride: override,
        });
        expect(spy.getSaveDepth()).toBe(0);
        expect(spy.getNanCalls()).toBe(0);
        expect(
          spy.transforms.filter((t) => t.depth === 2),
          `shakeEnabled=${shakeEnabled} intensity=${String(badIntensity)}: fail-closed 0 camera transforms`,
        ).toHaveLength(0);
      }
    }

    // 2. When shakeEnabled=true: shakeIntensity=0 suppresses; 0.5 scales by 0.5; >1 clamps to 1.0x
    {
      const pipeZero = new FeedbackPipeline({ seed: 10512, accessibility: makeA11y(1, true, 0) });
      const spyZero = createCanvasSpy();
      new CanvasRenderer().render(spyZero.ctx, snap, pipeZero, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
      });
      expect(spyZero.transforms.filter((t) => t.depth === 2)).toHaveLength(0);

      const pipeHalf = new FeedbackPipeline({ seed: 10513, accessibility: makeA11y(1, true, 0.5) });
      const spyHalf = createCanvasSpy();
      new CanvasRenderer().render(spyHalf.ctx, snap, pipeHalf, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
      });
      const halfTx = spyHalf.transforms.filter((t) => t.depth === 2);
      const halfTranslate = halfTx.find((t) => t.kind === 'translate')!;
      const halfRot = halfTx.find((t) => t.kind === 'rotate')!;
      expect(halfTranslate.x).toBeCloseTo(snap.width * 0.5 + 8, 6);
      expect(halfTranslate.y).toBeCloseTo(snap.height * 0.5 - 4, 6);
      expect(halfRot.rad).toBeCloseTo(0.04, 6);

      // >1 finite shakeIntensity (bypassing normalizeAccessibility) clamps strictly to 1.0x
      const pipeOver = new FeedbackPipeline({ seed: 105131 });
      Object.defineProperty(pipeOver, 'accessibility', {
        value: makeA11y(1, true, 2.5),
        configurable: true,
      });
      const spyOver = createCanvasSpy();
      new CanvasRenderer().render(spyOver.ctx, snap, pipeOver, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
      });
      const overTx = spyOver.transforms.filter((t) => t.depth === 2);
      const overTranslate = overTx.find((t) => t.kind === 'translate')!;
      const overRot = overTx.find((t) => t.kind === 'rotate')!;
      expect(overTranslate.x).toBeCloseTo(snap.width * 0.5 + 16, 6);
      expect(overTranslate.y).toBeCloseTo(snap.height * 0.5 - 8, 6);
      expect(overRot.rad).toBeCloseTo(0.08, 6);
    }

    // 3. Opt-in respectShakeAccessibility=true enforces full [V] suppression when shakeEnabled=false
    {
      const pipeOff = new FeedbackPipeline({ seed: 10514, accessibility: makeA11y(1, false, 1) });
      const spyOff = createCanvasSpy();
      new CanvasRenderer().render(spyOff.ctx, snap, pipeOff, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
        respectShakeAccessibility: true,
      });
      expect(spyOff.transforms.filter((t) => t.depth === 2)).toHaveLength(0);

      const pipeOnHalf = new FeedbackPipeline({ seed: 10515, accessibility: makeA11y(1, true, 0.25) });
      const spyOnHalf = createCanvasSpy();
      new CanvasRenderer().render(spyOnHalf.ctx, snap, pipeOnHalf, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
        respectShakeAccessibility: true,
      });
      const tx = spyOnHalf.transforms.filter((t) => t.depth === 2);
      expect(tx.find((t) => t.kind === 'translate')!.x).toBeCloseTo(snap.width * 0.5 + 4, 6);
      expect(tx.find((t) => t.kind === 'rotate')!.rad).toBeCloseTo(0.02, 6);
    }

    // 4. Legacy contract check (audit-r90:665-706 & audit-r101:617-689): makeA11y(1, false, 0) without respectShakeAccessibility still passes through
    {
      const pipeLegacy = new FeedbackPipeline({ seed: 10516, accessibility: makeA11y(1, false, 0) });
      const spyLegacy = createCanvasSpy();
      new CanvasRenderer().render(spyLegacy.ctx, snap, pipeLegacy, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
      });
      const rot = spyLegacy.transforms.find((t) => t.depth === 2 && t.kind === 'rotate');
      expect(rot).toBeDefined();
      expect(rot!.rad).toBeCloseTo(override.rotationRad, 6);
    }
  });
});

// ===========================================================================
// 3. Item 4 [R103-P2-1 & @tide-core R116-2]:
//    #9 Ash-Warder & #8 Scorch-Hexer TOP_ENGAGE_Y (74) Clipping & Non-Finite Guard
// ===========================================================================

describe('Item 4 [R103-P2-1 & R116-2]: #9 / #8 Ground Aura & Sightline TOP_ENGAGE_Y (74) Clipping & Non-Finite Fail-Closed', () => {
  function makeHexer(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
    return makeEnemy({
      id: 'hex-r105',
      kind: 'spitter',
      species: 'scorch-hexer',
      x: 640,
      y: 300,
      radius: 20,
      hp: 42,
      maxHp: 42,
      chargeRatio: 0.85,
      ...overrides,
    });
  }

  function makeWarder(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
    return makeEnemy({
      id: 'ward-r105',
      kind: 'armored',
      species: 'ash-warder',
      x: 640,
      y: 80,
      radius: 20,
      hp: 160,
      maxHp: 160,
      shield: 48,
      maxShield: 48,
      bulwarkAuraRadius: 101.25,
      ...overrides,
    });
  }

  function extractSightlineStrokes(ops: readonly SpyOp[]): readonly SpyOp[] {
    return ops.filter(
      (o) =>
        o.op === 'stroke' &&
        o.tx === 0 &&
        o.ty === 0 &&
        (o.points.length === 2 || o.points.length === 3) &&
        (o.color.toUpperCase() === SPECIES_BACKING_CSS ||
          o.color.toUpperCase() === '#FF7A59' ||
          o.color.toUpperCase() === '#FFB4A2' ||
          o.color.toUpperCase() === '#E66E4C'),
    );
  }

  it('3A. clips drawEnemyGroundAuras strictly to y >= TOP_ENGAGE_Y (74) on vertical roads (preventing #9 aura & #8 sightline HUD bleed) while keeping horizontal roads exempt', () => {
    expect(TOP_ENGAGE_Y).toBe(74);

    // Engaged #9 warder at y=80, r=20, auraR=101.25 (top of aura would reach -21.25 without TOP_ENGAGE_Y clip!)
    {
      const spy = createCanvasSpy();
      const pipe = new FeedbackPipeline({ seed: 10520, accessibility: makeA11y(1) });
      new CanvasRenderer().render(spy.ctx, makeWorldSnapshot([makeWarder({ y: 80 })]), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      expect(spy.clipRects).toHaveLength(1);
      expect(spy.clipRects[0]!.y, 'vertical ground-aura clip top >= TOP_ENGAGE_Y (74)').toBe(
        TOP_ENGAGE_Y,
      );
      expect(spy.clipRects[0]!.y + spy.clipRects[0]!.h).toBeCloseTo(816, 4);
    }

    // Horizontal road remains exempt from vertical TOP_ENGAGE_Y clip
    {
      const horizRoad: RenderRoadBounds = {
        left: 0,
        right: 1280,
        top: 12,
        bottom: 500,
        orientation: 'horizontal',
      };
      const spy = createCanvasSpy();
      const pipe = new FeedbackPipeline({ seed: 10521, accessibility: makeA11y(1) });
      new CanvasRenderer().render(
        spy.ctx,
        makeWorldSnapshot([makeWarder({ x: 640, y: 40 })], {
          road: horizRoad,
          turret: {
            x: 120,
            y: 260,
            aimAngle: 0,
            hp: 100,
            maxHp: 100,
            heat: 0,
            maxHeat: 100,
            overheated: false,
            weaponId: 'autocannon',
          },
        }),
        pipe,
        { showAimReticle: false, showMinimalHud: false, showEnemyBars: false },
      );
      expect(spy.clipRects).toHaveLength(1);
      expect(spy.clipRects[0]!.y).toBe(12);
    }
  });

  it('3B. suppresses charging #8 scorch-hexer sightline at/above TOP_ENGAGE_Y (y+r <= 74), clamps just-engaged dash vertices >= 74, and fails closed on all non-finite inputs', () => {
    // 1. Standby #8 at or above TOP_ENGAGE_Y -> 0 sightline strokes & 0 clip calls
    for (const tc of [
      { label: 'exact boundary y=54 r=20', enemy: makeHexer({ y: 54, radius: 20 }) },
      { label: 'above TOP_ENGAGE_Y y=20 r=20', enemy: makeHexer({ y: 20, radius: 20 }) },
      { label: 'offscreen y=-18 r=20', enemy: makeHexer({ y: -18, radius: 20 }) },
    ] as const) {
      const spy = createCanvasSpy();
      const pipe = new FeedbackPipeline({ seed: 10522, accessibility: makeA11y(1) });
      new CanvasRenderer().render(spy.ctx, makeWorldSnapshot([tc.enemy]), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth(), tc.label).toBe(0);
      expect(spy.getNanCalls(), tc.label).toBe(0);
      expect(extractSightlineStrokes(spy.ops), `${tc.label}: 0 sightline strokes`).toHaveLength(0);
      expect(spy.getClipCount(), `${tc.label}: 0 clip() calls`).toBe(0);
    }

    // 2. Just-engaged #8 (y=54.5, r=20 => y+r=74.5 > 74, muzzle startY=73.5 < 74; and y=55 => startY=74 with bkEndPad=1 => raw 73 < 74)
    for (const y of [54.5, 55] as const) {
      const spy = createCanvasSpy();
      const pipe = new FeedbackPipeline({ seed: 10523, accessibility: makeA11y(1) });
      new CanvasRenderer().render(spy.ctx, makeWorldSnapshot([makeHexer({ y, radius: 20 })]), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      expect(spy.clipRects).toHaveLength(1);
      expect(spy.clipRects[0]!.y).toBe(TOP_ENGAGE_Y);

      const strokes = extractSightlineStrokes(spy.ops);
      expect(strokes.length, `y=${y}: emits sightline strokes`).toBeGreaterThanOrEqual(10);
      for (const op of strokes) {
        for (const [, py] of op.points) {
          expect(py, `y=${y}: every sightline vertex py=${py} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(
            TOP_ENGAGE_Y - 1e-6,
          );
        }
      }
      const bkOrders = strokes
        .filter((o) => o.color.toUpperCase() === SPECIES_BACKING_CSS)
        .map((o) => o.order);
      const fgOrders = strokes
        .filter((o) => o.color.toUpperCase() !== SPECIES_BACKING_CSS)
        .map((o) => o.order);
      expect(Math.max(...bkOrders)).toBeLessThan(Math.min(...fgOrders));
    }

    // 2b. [R2 P2] Angled #8 sightlines & critical V-chevron near TOP_ENGAGE_Y (uy < 1) MUST engage TOP_ENGAGE_Y clip
    //     so diagonal stroke half-width & round caps never leak into y < 74 HUD even when enemy.y + r * 0.95 - 4 >= 74
    const angledTopClipCases = [
      {
        label: '1280x720 angled #8 x=290 y=59.5 r=20',
        snap: makeWorldSnapshot([makeHexer({ x: 290, y: 59.5, radius: 20, chargeRatio: 1.0 })], {
          width: 1280,
          height: 720,
          road: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
          turret: {
            x: 640,
            y: 660,
            aimAngle: -Math.PI / 2,
            hp: 100,
            maxHp: 100,
            heat: 0,
            maxHeat: 100,
            overheated: false,
            weaponId: 'autocannon',
          },
        }),
      },
      {
        label: '640x240 narrow-tall angled #8 x=154 y=60 r=20',
        snap: makeWorldSnapshot([makeHexer({ x: 154, y: 60, radius: 20, chargeRatio: 1.0 })], {
          width: 640,
          height: 240,
          road: { left: 144, right: 500, top: 0, bottom: 240, orientation: 'vertical' },
          turret: {
            x: 320,
            y: 200,
            aimAngle: -Math.PI / 2,
            hp: 100,
            maxHp: 100,
            heat: 0,
            maxHeat: 100,
            overheated: false,
            weaponId: 'autocannon',
          },
        }),
      },
      {
        label: 'critical V-chevron target boundary enemy=(590,78) hexerTargetY=86',
        snap: makeWorldSnapshot([makeHexer({ x: 590, y: 78, radius: 20, chargeRatio: 0.65 })], {
          width: 1280,
          height: 720,
          road: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
          turret: {
            x: 640,
            y: 134,
            aimAngle: -Math.PI / 2,
            hp: 100,
            maxHp: 100,
            heat: 0,
            maxHeat: 100,
            overheated: false,
            weaponId: 'autocannon',
          },
        }),
      },
    ];
    for (const tc of angledTopClipCases) {
      const spy = createCanvasSpy();
      const pipe = new FeedbackPipeline({ seed: 105231, accessibility: makeA11y(1) });
      new CanvasRenderer().render(spy.ctx, tc.snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth(), tc.label).toBe(0);
      expect(spy.getNanCalls(), tc.label).toBe(0);
      expect(spy.clipRects, `${tc.label}: emits top clip rect`).toHaveLength(1);
      expect(
        spy.clipRects[0]!.y,
        `${tc.label}: angled #8 MUST engage TOP_ENGAGE_Y (74) clip (not road.top=0)`,
      ).toBe(TOP_ENGAGE_Y);
    }

    // 3. Non-finite / non-positive fields on #8 scorch-hexer MUST fail closed (0 strokes, 0 clips, 0 NaN)
    const malformedHexers: ReadonlyArray<{
      readonly label: string;
      readonly enemy: RenderEnemySnapshot;
    }> = [
      { label: 'hp=NaN', enemy: makeHexer({ hp: Number.NaN }) },
      { label: 'hp=+Infinity', enemy: makeHexer({ hp: Number.POSITIVE_INFINITY }) },
      { label: 'hp=-Infinity', enemy: makeHexer({ hp: Number.NEGATIVE_INFINITY }) },
      { label: 'hp=0', enemy: makeHexer({ hp: 0 }) },
      { label: 'x=NaN', enemy: makeHexer({ x: Number.NaN }) },
      { label: 'y=NaN', enemy: makeHexer({ y: Number.NaN }) },
      { label: 'y=+Infinity', enemy: makeHexer({ y: Number.POSITIVE_INFINITY }) },
      { label: 'y=-Infinity', enemy: makeHexer({ y: Number.NEGATIVE_INFINITY }) },
      { label: 'radius=NaN', enemy: makeHexer({ radius: Number.NaN }) },
      { label: 'radius=+Infinity', enemy: makeHexer({ radius: Number.POSITIVE_INFINITY }) },
      { label: 'radius=0', enemy: makeHexer({ radius: 0 }) },
      { label: 'radius=-8', enemy: makeHexer({ radius: -8 }) },
      { label: 'chargeRatio=NaN', enemy: makeHexer({ chargeRatio: Number.NaN }) },
      { label: 'chargeRatio=+Infinity', enemy: makeHexer({ chargeRatio: Number.POSITIVE_INFINITY }) },
      { label: 'chargeRatio=-Infinity', enemy: makeHexer({ chargeRatio: Number.NEGATIVE_INFINITY }) },
    ];

    for (const tc of malformedHexers) {
      const spy = createCanvasSpy();
      const pipe = new FeedbackPipeline({ seed: 10524, accessibility: makeA11y(1) });
      new CanvasRenderer().render(spy.ctx, makeWorldSnapshot([tc.enemy]), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth(), tc.label).toBe(0);
      expect(spy.getNanCalls(), `${tc.label}: 0 NaN Canvas2D args`).toBe(0);
      expect(extractSightlineStrokes(spy.ops), `${tc.label}: 0 sightline strokes`).toHaveLength(0);
      expect(spy.getClipCount(), `${tc.label}: 0 ground-aura clip calls`).toBe(0);
    }
  });
});

// ===========================================================================
// 4. Item 5 [@tide-core R116-4]:
//    effectiveFlashIntensity Non-Finite/Negative Fail-Closed & RM High-Frequency Flash Suppression
// ===========================================================================

describe('Item 5 [@tide-core R116-4]: effectiveFlashIntensity Non-Finite Fail-Closed & reducedMotion High-Frequency White-Flash Suppression', () => {
  function setupActiveCombatPipeline(a11y: AccessibilitySettings): {
    readonly pipe: FeedbackPipeline;
    readonly enemy: RenderEnemySnapshot;
  } {
    const pipe = new FeedbackPipeline({ seed: 10530, accessibility: DEFAULT_ACCESSIBILITY });
    const enemy = makeEnemy({
      id: 'flash-target',
      kind: 'spitter',
      species: 'scorch-hexer',
      x: 640,
      y: 360,
      radius: 18,
      hp: 40,
      maxHp: 100,
      chargeRatio: 0.9,
    });
    // Trigger active hitFlash, muzzle_flash particle, hit_spark particle, and crit damage number with X-slash
    pipe.hitFlash.trigger(enemy.id, 0.4, false);
    pipe.particles.emitMuzzleFlash(640, 840, -Math.PI / 2, false);
    pipe.particles.emitHitSparks(640, 360, -Math.PI / 2, { isCrit: true, armorMitigated: false });
    pipe.damageNumbers.spawn({
      x: 640,
      y: 360,
      damage: 145,
      isCrit: true,
      armorMitigated: false,
    });
    // Override accessibility getter directly so NaN/+Inf/-Inf/-0.5 reach render()
    Object.defineProperty(pipe, 'accessibility', {
      value: a11y,
      configurable: true,
    });
    return { pipe, enemy };
  }

  it('4A. fails closed to exact Flash-OFF (0) on NaN / +Infinity / -Infinity / negative flashIntensity with zero NaN calls and zero cache poisoning', () => {
    const offSetup = setupActiveCombatPipeline({
      ...DEFAULT_ACCESSIBILITY,
      shakeEnabled: false,
      shakeIntensity: 0,
      flashEnabled: false,
      flashIntensity: 0,
    });
    const spyOff = createCanvasSpy();
    new CanvasRenderer().render(spyOff.ctx, makeWorldSnapshot([offSetup.enemy]), offSetup.pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
      dtMs: 16,
    });
    expect(spyOff.getSaveDepth()).toBe(0);
    expect(spyOff.getNanCalls()).toBe(0);

    const renderer = new CanvasRenderer();
    for (const badFlash of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -0.5,
      -100,
    ] as const) {
      const setup = setupActiveCombatPipeline({
        ...DEFAULT_ACCESSIBILITY,
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: true,
        flashIntensity: badFlash,
      });
      const spy = createCanvasSpy();
      renderer.render(spy.ctx, makeWorldSnapshot([setup.enemy]), setup.pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 16,
      });
      expect(spy.getSaveDepth(), `flashIntensity=${String(badFlash)}`).toBe(0);
      expect(spy.getNanCalls(), `flashIntensity=${String(badFlash)}: 0 NaN args`).toBe(0);

      // Zero #FFFDF7 white hit-flash silhouette
      const whiteHitFlashes = spy.ops.filter(
        (o) =>
          Math.abs(o.tx - setup.enemy.x) < 1e-3 &&
          Math.abs(o.ty - setup.enemy.y) < 1e-3 &&
          o.color.toUpperCase() === HIT_FLASH_CSS,
      );
      expect(
        whiteHitFlashes,
        `flashIntensity=${String(badFlash)}: 0 #FFFDF7 white hit-flashes`,
      ).toHaveLength(0);

      // Zero white-hot crit X-slash inner flash core (#FFF5C0 with lw=1.3)
      const critFlashCores = spy.ops.filter(
        (o) =>
          o.op === 'stroke' &&
          o.color.toUpperCase() === CRIT_INNER_FLASH_CSS &&
          Math.abs(o.lineWidth - 1.3) < 1e-4,
      );
      expect(
        critFlashCores,
        `flashIntensity=${String(badFlash)}: 0 crit inner flash core strokes`,
      ).toHaveLength(0);

      // Sightline uses steady Flash-OFF #E66E4C (NOT Flash-ON #FF7A59 — catches clamp01(+Infinity) === 1 fail-open bug!)
      const flashOnSightlines = spy.ops.filter(
        (o) => o.op === 'stroke' && o.color.toUpperCase() === '#FF7A59',
      );
      const steadySightlines = spy.ops.filter(
        (o) => o.op === 'stroke' && o.color.toUpperCase() === '#E66E4C',
      );
      expect(flashOnSightlines, `flashIntensity=${String(badFlash)}: 0 Flash-ON sightlines`).toHaveLength(0);
      expect(steadySightlines.length, `flashIntensity=${String(badFlash)}: steady Flash-OFF sightlines`).toBeGreaterThanOrEqual(5);
    }

    // Subsequent valid Flash=100% frame on same renderer instance still works cleanly (no poisoned cache)
    const validSetup = setupActiveCombatPipeline({
      ...DEFAULT_ACCESSIBILITY,
      shakeEnabled: false,
      shakeIntensity: 0,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const spyValid = createCanvasSpy();
    renderer.render(spyValid.ctx, makeWorldSnapshot([validSetup.enemy]), validSetup.pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
      dtMs: 16,
    });
    expect(spyValid.getNanCalls()).toBe(0);
    expect(
      spyValid.ops.filter((o) => o.op === 'stroke' && o.color.toUpperCase() === '#FF7A59').length,
    ).toBeGreaterThanOrEqual(5);
  });

  it('4B. suppresses ALL high-frequency white flash channels (hitFlash #FFFDF7, muzzle_flash, crit X-slash #FFF5C0 inner flash) when reducedMotion === true via options OR pipeline.accessibility, while normal mode preserves them', () => {
    // Control: reducedMotion=false at Flash=100% emits #FFFDF7 hit-flash, muzzle_flash, and crit X-slash inner flash core
    {
      const ctrl = setupActiveCombatPipeline(makeA11y(1, false, 0, false));
      const spyCtrl = createCanvasSpy();
      new CanvasRenderer().render(spyCtrl.ctx, makeWorldSnapshot([ctrl.enemy]), ctrl.pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        reducedMotion: false,
        dtMs: 16,
      });
      const ctrlWhiteFlashes = spyCtrl.ops.filter(
        (o) =>
          Math.abs(o.tx - ctrl.enemy.x) < 1e-3 &&
          Math.abs(o.ty - ctrl.enemy.y) < 1e-3 &&
          o.color.toUpperCase() === HIT_FLASH_CSS,
      );
      const ctrlMuzzleCones = spyCtrl.ops.filter(
        (o) => Math.abs(o.tx - 640) < 1e-3 && Math.abs(o.ty - 840) < 1e-3 && o.op === 'fill',
      );
      const ctrlCritFlashCores = spyCtrl.ops.filter(
        (o) =>
          o.op === 'stroke' &&
          o.color.toUpperCase() === CRIT_INNER_FLASH_CSS &&
          Math.abs(o.lineWidth - 1.3) < 1e-4,
      );
      expect(ctrlWhiteFlashes.length, 'control: #FFFDF7 hit-flash present').toBeGreaterThanOrEqual(1);
      expect(ctrlMuzzleCones.length, 'control: muzzle_flash present').toBeGreaterThanOrEqual(2);
      expect(ctrlCritFlashCores.length, 'control: crit X-slash flash core present').toBeGreaterThanOrEqual(1);
    }

    // Dual-path reducedMotion=true -> ZERO high-frequency white flashes!
    for (const tc of [
      { label: 'options.reducedMotion=true', pipeRm: false, optRm: true },
      { label: 'pipeline.accessibility.reducedMotion=true', pipeRm: true, optRm: false },
    ] as const) {
      const setup = setupActiveCombatPipeline(makeA11y(1, false, 0, tc.pipeRm));
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeWorldSnapshot([setup.enemy]), setup.pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        reducedMotion: tc.optRm,
        dtMs: 16,
      });
      expect(spy.getSaveDepth(), tc.label).toBe(0);
      expect(spy.getNanCalls(), tc.label).toBe(0);

      // 1. ZERO #FFFDF7 white hit-flash silhouette
      const rmWhiteFlashes = spy.ops.filter(
        (o) =>
          Math.abs(o.tx - setup.enemy.x) < 1e-3 &&
          Math.abs(o.ty - setup.enemy.y) < 1e-3 &&
          o.color.toUpperCase() === HIT_FLASH_CSS,
      );
      expect(rmWhiteFlashes, `${tc.label}: 0 #FFFDF7 hit-flash ops`).toHaveLength(0);

      // Calm non-flash accessibility cue outline IS emitted as replacement
      const nonFlashCueOps = spy.ops.filter(
        (o) =>
          o.op === 'stroke' &&
          Math.abs(o.tx - setup.enemy.x) < 1e-3 &&
          Math.abs(o.ty - setup.enemy.y) < 1e-3 &&
          o.color.toUpperCase() === PALETTE.feedback.nonFlashSoftCue.toUpperCase(),
      );
      expect(nonFlashCueOps.length, `${tc.label}: calm nonFlashCue fallback rendered`).toBeGreaterThanOrEqual(1);

      // 2. ZERO muzzle_flash cones at turret muzzle (640, 840)
      const rmMuzzleCones = spy.ops.filter(
        (o) => Math.abs(o.tx - 640) < 1e-3 && Math.abs(o.ty - 840) < 1e-3 && o.op === 'fill',
      );
      expect(rmMuzzleCones, `${tc.label}: 0 muzzle_flash cones`).toHaveLength(0);

      // 3. ZERO crit X-slash white-hot inner flash core (#FFF5C0 @ lw=1.3)
      const rmCritFlashCores = spy.ops.filter(
        (o) =>
          o.op === 'stroke' &&
          o.color.toUpperCase() === CRIT_INNER_FLASH_CSS &&
          Math.abs(o.lineWidth - 1.3) < 1e-4,
      );
      expect(rmCritFlashCores, `${tc.label}: 0 crit X-slash inner flash cores`).toHaveLength(0);
    }
  });
});

// ===========================================================================
// 5. Item 6 [R105-P2-3]:
//    drawMinimalHud Left Overheat Badge Clearance (>= 4px) & Zero Overlap
// ===========================================================================

describe('Item 6 [R105-P2-3]: drawMinimalHud Left Overheat Badge Clearance & Zero Overlap', () => {
  it('5A. maintains >= 4px vertical clearance between left-panel overheat badge and heat bar / 75% tick / heat label across all vertical widths [96..232] & horizontal layouts while staying strictly inside panel [pad..pad+68]', () => {
    const pad = 16;

    const layoutCases: ReadonlyArray<{
      readonly label: string;
      readonly width: number;
      readonly height: number;
      readonly road: RenderRoadBounds;
      readonly expectedLeftW: number;
    }> = [
      ...[96, 104, 112, 120, 160, 200, 232].map((leftW) => ({
        label: `vertical leftW=${leftW}`,
        width: 1280,
        height: 720,
        road: {
          left: pad + 8 + leftW,
          right: 1000,
          top: 0,
          bottom: 720,
          orientation: 'vertical' as const,
        },
        expectedLeftW: leftW,
      })),
      {
        label: 'vertical minimal canvas height=240 leftW=120',
        width: 640,
        height: 240,
        road: { left: pad + 8 + 120, right: 500, top: 0, bottom: 240, orientation: 'vertical' },
        expectedLeftW: 120,
      },
      {
        label: 'horizontal tight roadTop=92 width=1280',
        width: 1280,
        height: 720,
        road: { left: 0, right: 1280, top: 92, bottom: 600, orientation: 'horizontal' },
        expectedLeftW: 228,
      },
      {
        label: 'horizontal narrow tight roadTop=92 width=280',
        width: 280,
        height: 360,
        road: { left: 0, right: 280, top: 92, bottom: 320, orientation: 'horizontal' },
        expectedLeftW: 116,
      },
    ];

    for (const tc of layoutCases) {
      const spy = createCanvasSpy();
      const pipe = new FeedbackPipeline({ seed: 10540, accessibility: makeA11y(1) });
      new CanvasRenderer().render(
        spy.ctx,
        makeWorldSnapshot([], {
          width: tc.width,
          height: tc.height,
          road: tc.road,
          turret: {
            x: tc.width * 0.5,
            y: tc.height - 40,
            aimAngle: -Math.PI / 2,
            hp: 30,
            maxHp: 100,
            heat: 100,
            maxHeat: 100,
            overheated: true,
            weaponId: 'autocannon',
          },
        }),
        pipe,
        { showAimReticle: false, showMinimalHud: true },
      );
      expect(spy.getSaveDepth(), tc.label).toBe(0);
      expect(spy.getNanCalls(), tc.label).toBe(0);

      const panelBox: RectBox = {
        left: pad,
        top: pad,
        right: pad + tc.expectedLeftW,
        bottom: pad + 68,
      };
      const hpLabel = spy.ops.find((o) => o.op === 'fillText' && o.text === '耐久');
      const heatLabel = spy.ops.find((o) => o.op === 'fillText' && o.text === '热量');
      const overheatLabel = spy.ops.find((o) => o.op === 'fillText' && o.text === '过热锁定');
      const overheatBadgeFill = spy.ops.find(
        (o) => o.op === 'fill' && o.color === PALETTE.damageNumber.critPlateBg,
      );
      const tickRectOp = spy.ops.find(
        (o) =>
          o.op === 'fillRect' &&
          o.color === PALETTE.turret.sight &&
          o.rect !== undefined &&
          Math.abs(o.rect[2] - 1.5) < 1e-4,
      );
      const leftBarTroughs = spy.ops.filter(
        (o) =>
          o.op === 'stroke' &&
          o.color === PALETTE.hud.panelBorder &&
          Math.abs(o.lineWidth - 1) < 1e-5 &&
          pathBounds(o.points).right <= pad + tc.expectedLeftW + 1,
      );

      expect(hpLabel, `${tc.label}: 耐久 label`).toBeDefined();
      expect(heatLabel, `${tc.label}: 热量 label`).toBeDefined();
      expect(overheatLabel, `${tc.label}: 过热锁定 label`).toBeDefined();
      expect(overheatBadgeFill, `${tc.label}: overheat badge fill`).toBeDefined();
      expect(tickRectOp, `${tc.label}: 75% overheat warning tick`).toBeDefined();
      expect(leftBarTroughs, `${tc.label}: 2 left-panel bar troughs`).toHaveLength(2);

      const hpLblBox = computeTextBox(hpLabel!, true);
      const heatLblBox = computeTextBox(heatLabel!, true);
      const overheatLblBox = computeTextBox(overheatLabel!, true);
      const badgeBox = pathBounds(overheatBadgeFill!.points);
      const hpBarBox = pathBounds(leftBarTroughs[0]!.points);
      const heatBarBox = pathBounds(leftBarTroughs[1]!.points);
      const [tx, ty, tw, th] = tickRectOp!.rect!;
      const tickBox: RectBox = { left: tx, top: ty, right: tx + tw, bottom: ty + th };

      // 1. All elements strictly contained inside left panel [pad, pad+leftW] x [pad, pad+68]
      for (const [name, box] of [
        ['hpLbl', hpLblBox],
        ['hpBar', hpBarBox],
        ['heatLbl', heatLblBox],
        ['heatBar', heatBarBox],
        ['tick75', tickBox],
        ['badge', badgeBox],
      ] as const) {
        expect(box.left, `${tc.label} ${name}.left >= panel.left`).toBeGreaterThanOrEqual(panelBox.left);
        expect(box.right, `${tc.label} ${name}.right <= panel.right`).toBeLessThanOrEqual(panelBox.right);
        expect(box.top, `${tc.label} ${name}.top >= panel.top`).toBeGreaterThanOrEqual(panelBox.top);
        expect(box.bottom, `${tc.label} ${name}.bottom <= panel.bottom`).toBeLessThanOrEqual(panelBox.bottom);
      }

      // 2. Overheat text strictly inside overheat badge
      expect(overheatLblBox.left).toBeGreaterThanOrEqual(badgeBox.left);
      expect(overheatLblBox.right).toBeLessThanOrEqual(badgeBox.right);
      expect(overheatLblBox.top).toBeGreaterThanOrEqual(badgeBox.top);
      expect(overheatLblBox.bottom).toBeLessThanOrEqual(badgeBox.bottom);

      // 3. CRITICAL [R105-P2-3]: Overheat badge clears heat bar, 75% warning tick, and heat label by >= 4px!
      expect(
        badgeBox.top - heatBarBox.bottom,
        `${tc.label}: badge top (${badgeBox.top}) - heatBar bottom (${heatBarBox.bottom}) >= 4px`,
      ).toBeGreaterThanOrEqual(4);
      expect(
        badgeBox.top - tickBox.bottom,
        `${tc.label}: badge top (${badgeBox.top}) - 75% tick bottom (${tickBox.bottom}) >= 4px`,
      ).toBeGreaterThanOrEqual(4);
      expect(
        badgeBox.top - heatLblBox.bottom,
        `${tc.label}: badge top (${badgeBox.top}) - heatLabel bottom (${heatLblBox.bottom}) >= 4px`,
      ).toBeGreaterThanOrEqual(4);

      // 4. HP row clears Heat row (including 75% tick) with zero overlap
      expect(boxesOverlap(hpLblBox, heatLblBox), `${tc.label}: hpLbl vs heatLbl`).toBe(false);
      expect(boxesOverlap(hpBarBox, tickBox), `${tc.label}: hpBar vs tick75`).toBe(false);
      expect(boxesOverlap(badgeBox, heatBarBox), `${tc.label}: badge vs heatBar`).toBe(false);
      expect(boxesOverlap(badgeBox, tickBox), `${tc.label}: badge vs tick75`).toBe(false);
      expect(boxesOverlap(badgeBox, heatLblBox), `${tc.label}: badge vs heatLbl`).toBe(false);

      // 5. Horizontal mode: panel & badge never bleed into road.top
      if (tc.road.orientation === 'horizontal') {
        expect(badgeBox.bottom).toBeLessThan(tc.road.top);
      }
    }
  });
});

// ===========================================================================
// 6. Source Hygiene & Zero-GC Static Guards on src/render/canvasRenderer.ts
// ===========================================================================

describe('R105 Source Hygiene & Zero-GC Static Guards on src/render/canvasRenderer.ts', () => {
  it('enforces zero forbidden tokens, zero hot-path inline object allocation for fission predicate, and SSOT imports', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(src).not.toMatch(/@ts-/);
    expect(src).not.toMatch(/eslint-disable/);
    expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src).not.toMatch(/\bconsole\s*\.\s*log\b/);
    expect(src).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
    const forbiddenStrokeToken = 'stroke' + 'Path';
    expect(src.includes(forbiddenStrokeToken)).toBe(false);

    // SSOT fission imminent-split predicate & zero-GC scratch reuse
    expect(src).toContain('isFissionEliteImminentSplit');
    expect(src).not.toMatch(/isFissionEliteImminentSplit\s*\(\s*\{/);
  });
});
