import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyEliteAffixToSpec } from '../src/sim/ashlings.ts';
import { createSimState } from '../src/sim/engine.ts';
import { makeDataAsherSpec } from '../src/sim/tide.ts';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
  SURGE_ELITE_RUSH_FLASH_HEX,
  SURGE_ELITE_RUSH_MIN_Y,
  SURGE_ELITE_RUSH_PULSE_HZ,
  SURGE_ELITE_RUSH_STEADY_HEX,
  isSurgeEliteRedZoneRushing,
} from '../src/render/ashlingVisuals.ts';
import {
  CanvasRenderer,
  getFlashPaletteCacheRecomputeCount,
} from '../src/render/canvasRenderer.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type {
  EnemyArchetype,
  RenderEnemySnapshot,
  RenderProjectileSnapshot,
  RenderRoadBounds,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import type { ShakeSample } from '../src/render/screenShake.ts';
import { adaptSimStateToRenderSnapshot } from '../src/render/simAdapter.ts';
import type { Asher } from '../src/sim/types.ts';

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface SpyArc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly startAngle: number;
  readonly endAngle: number;
}

interface SpyTransform {
  readonly depth: number;
  readonly kind: 'translate' | 'rotate';
  readonly x: number;
  readonly y: number;
  readonly rad: number;
}

interface SpyDrawOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly lineCap: string;
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
  readonly inRotatedFrame: boolean;
  readonly points: readonly Point2D[];
  readonly arcs: readonly SpyArc[];
  readonly rect?: readonly [number, number, number, number];
}

interface AuditSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
  readonly pureBacking?: boolean;
}

const AFFIX_BACKING_CSS = '#0D1015';
const AFFIX_BACKING_HEX = 0x0d1015;
const AFFIX_BACKING_ALPHA = 0.84;
const SURGE_STEADY_CSS = hexToCss(SURGE_ELITE_RUSH_STEADY_HEX); // #FD8A9C
const SURGE_FLASH_CSS = hexToCss(SURGE_ELITE_RUSH_FLASH_HEX); // #FECDD3
const MIN_WCAG_CR = 3.05;
// Unified #0D1015 @ 0.84 backing worst-case CR over #FFFDF7 hit-flash at Flash-OFF (#FD8A9C @ 0.94):
// float 4.931:1 / 8-bit 4.926:1 (> 4.5:1 WCAG AA and >> 3.05:1 WCAG 1.4.11; >= 6.31:1 on hazard/road/Warder)
const TARGET_35BO_WCAG_CR = 4.92;

const PERIOD_MS = 1000 / SURGE_ELITE_RUSH_PULSE_HZ; // 500ms
const PEAK_MS = PERIOD_MS * 0.25; // 125ms (sin = +1)
const MID_MS = 0; // 0ms (sin = 0)
const TROUGH_MS = PERIOD_MS * 0.75; // 375ms (sin = -1)

const DEFAULT_ROAD: RenderRoadBounds = {
  left: 60,
  right: 480,
  top: 0,
  bottom: 840,
  orientation: 'vertical',
};

function hexToCss(hex: number): string {
  return `#${(hex & 0xffffff).toString(16).padStart(6, '0').toUpperCase()}`;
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

function contrastRatio(lumA: number, lumB: number): number {
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

function buildAuditSurfaces(): readonly AuditSurface[] {
  const bk = unpackHex(AFFIX_BACKING_HEX);
  const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
  const slate4e = unpackHex(0x4e5460);
  let wf = slate4e;
  let w8 = slate4e;
  for (let i = 0; i < 2; i += 1) {
    wf = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, wf);
    w8 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, w8);
  }
  return [
    { label: '#0D1015', f: bk, b8: bk, pureBacking: true },
    { label: '#25282f(asphalt)', f: unpackHex(0x25282f), b8: unpackHex(0x25282f) },
    { label: '#333845(road-mid)', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#464b56(road-edge)', f: unpackHex(0x464b56), b8: unpackHex(0x464b56) },
    { label: '#4e5460+2xWarderON', f: wf, b8: w8 },
    { label: '#bc8025(hazard)', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
    { label: '#67e8f9(shield-rim)', f: unpackHex(0x67e8f9), b8: unpackHex(0x67e8f9) },
    { label: '#fffdf7(hit-flash)', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
  ];
}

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
  inRotatedFrame: boolean;
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyDrawOp[];
  readonly transforms: SpyTransform[];
  readonly getSaveCount: () => number;
  readonly getLineCapSetCount: () => number;
  readonly getNanCount: () => number;
  readonly getSaveDepth: () => number;
  readonly clear: () => void;
} {
  const ops: SpyDrawOp[] = [];
  const transforms: SpyTransform[] = [];
  let seq = 0;
  let nanCount = 0;
  let saveCount = 0;
  let lineCapSetCount = 0;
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
    inRotatedFrame: false,
  };
  const stack: CtxState[] = [];
  let curPts: Point2D[] = [];
  let curArcs: SpyArc[] = [];

  const checkFinite = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        nanCount += 1;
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
      lineCapSetCount += 1;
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
      saveCount += 1;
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
      transforms.push({ depth: stack.length, kind: 'translate', x, y, rad: 0 });
      const c = Math.cos(st.rot);
      const s = Math.sin(st.rot);
      st.tx += x * c - y * s;
      st.ty += x * s + y * c;
    },
    rotate(rad: number): void {
      checkFinite(rad);
      transforms.push({ depth: stack.length, kind: 'rotate', x: 0, y: 0, rad });
      st.rot += rad;
      st.inRotatedFrame = true;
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
      start: number,
      end: number,
    ): void {
      checkFinite(x, y, rx, ry, rot, start, end);
    },
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    roundRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    clip(): void {},
    fill(): void {
      ops.push({
        order: seq++,
        op: 'fill',
        color: st.fillStyle.toUpperCase(),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        lineCap: st.lineCap,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        inRotatedFrame: st.inRotatedFrame,
        points: curPts.slice(),
        arcs: curArcs.slice(),
      });
    },
    stroke(): void {
      ops.push({
        order: seq++,
        op: 'stroke',
        color: st.strokeStyle.toUpperCase(),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        lineCap: st.lineCap,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        inRotatedFrame: st.inRotatedFrame,
        points: curPts.slice(),
        arcs: curArcs.slice(),
      });
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      ops.push({
        order: seq++,
        op: 'fillRect',
        color: st.fillStyle.toUpperCase(),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        lineCap: st.lineCap,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        inRotatedFrame: st.inRotatedFrame,
        points: [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ],
        arcs: [],
        rect: [x, y, w, h],
      });
    },
    strokeRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    clearRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    fillText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
    strokeText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
    measureText(text: string): { width: number } {
      return { width: text.length * 7 };
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    transforms,
    getSaveCount: () => saveCount,
    getLineCapSetCount: () => lineCapSetCount,
    getNanCount: () => nanCount,
    getSaveDepth: () => stack.length,
    clear: () => {
      ops.length = 0;
      transforms.length = 0;
      seq = 0;
      nanCount = 0;
      saveCount = 0;
      lineCapSetCount = 0;
    },
  };
}

function makeA11y(
  flashIntensity = 1,
  shakeEnabled = false,
  shakeIntensity = 0,
  reducedMotion = false,
  flashEnabled = flashIntensity > 0,
): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled,
    flashIntensity,
    shakeEnabled,
    shakeIntensity,
    reducedMotion,
  };
}

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'e-r108',
    kind: 'armored',
    species: 'slag-carapace',
    x: 270,
    y: 520,
    vx: 0,
    vy: 56,
    radius: 16,
    hp: 95,
    maxHp: 120,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    hardness: 0.35,
    ...overrides,
  };
}

function makeProjectile(overrides: Partial<RenderProjectileSnapshot> = {}): RenderProjectileSnapshot {
  return {
    id: 'p-r108',
    weaponId: 'autocannon',
    x: 270,
    y: 580,
    prevX: 270,
    prevY: 612,
    radius: 4,
    isCrit: false,
    piercedCount: 0,
    ...overrides,
  };
}

function makeWorldSnapshot(
  enemies: readonly RenderEnemySnapshot[],
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  const road = overrides.road ?? DEFAULT_ROAD;
  const isHorizontal = road.orientation === 'horizontal';
  return {
    tick: 120,
    elapsedMs: PEAK_MS,
    width: isHorizontal ? 960 : 540,
    height: isHorizontal ? 540 : 960,
    road,
    phase: 'combat',
    tide: 14,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 42,
    defenseLineY: isHorizontal ? 540 : 840,
    turret: {
      x: isHorizontal ? 880 : 270,
      y: isHorizontal ? 270 : 880,
      aimAngle: isHorizontal ? Math.PI : -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 20,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies,
    projectiles: [],
    ...overrides,
  };
}

function opsBounds(ops: readonly SpyDrawOp[]): RectBox {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const op of ops) {
    for (const [px, py] of op.points) {
      if (px < left) left = px;
      if (px > right) right = px;
      if (py < top) top = py;
      if (py > bottom) bottom = py;
    }
  }
  return { left, top, right, bottom };
}

function boxesOverlap(a: RectBox, b: RectBox, eps = 1e-6): boolean {
  return (
    a.left < b.right - eps &&
    a.right > b.left + eps &&
    a.top < b.bottom - eps &&
    a.bottom > b.top + eps
  );
}

function toWorldPoint(op: SpyDrawOp, pt: Point2D): Point2D {
  const c = Math.cos(op.rot);
  const s = Math.sin(op.rot);
  return [op.tx + pt[0] * c - pt[1] * s, op.ty + pt[0] * s + pt[1] * c];
}

function pointToSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const wx = p[0] - a[0];
  const wy = p[1] - a[1];
  const lenSq = vx * vx + vy * vy;
  const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq)) : 0;
  return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
}

function renderEnemyWithOptions(
  enemy: RenderEnemySnapshot,
  opts: {
    readonly flashEnabled?: boolean;
    readonly flashIntensity?: number;
    readonly elapsedMs?: number;
    readonly reducedMotion?: boolean;
    readonly optionsReducedMotion?: boolean;
    readonly showEnemyBars?: boolean;
    readonly road?: RenderRoadBounds;
  } = {},
): {
  readonly enemyOps: readonly SpyDrawOp[];
  readonly saveDepth: number;
  readonly nanCount: number;
} {
  const flashIntensity = opts.flashIntensity ?? 1;
  const flashEnabled = opts.flashEnabled ?? flashIntensity > 0;
  const pipe = new FeedbackPipeline({
    seed: 10801,
    accessibility: makeA11y(
      flashIntensity,
      false,
      0,
      opts.reducedMotion ?? false,
      flashEnabled,
    ),
  });
  const spy = createCanvasSpy();
  new CanvasRenderer().render(
    spy.ctx,
    makeWorldSnapshot([enemy], {
      elapsedMs: opts.elapsedMs ?? PEAK_MS,
      ...(opts.road !== undefined ? { road: opts.road } : {}),
    }),
    pipe,
    {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: opts.showEnemyBars ?? false,
      ...(opts.optionsReducedMotion !== undefined
        ? { reducedMotion: opts.optionsReducedMotion }
        : {}),
    },
  );
  const enemyOps = spy.ops.filter(
    (op) =>
      Math.abs(op.tx - (Number.isFinite(enemy.x) ? enemy.x : 0)) < 1e-3 &&
      Math.abs(op.ty - (Number.isFinite(enemy.y) ? enemy.y : 0)) < 1e-3,
  );
  return {
    enemyOps,
    saveDepth: spy.getSaveDepth(),
    nanCount: spy.getNanCount(),
  };
}

function extractSurgeAffixDeltaOps(
  enemy: RenderEnemySnapshot,
  opts: {
    readonly flashEnabled?: boolean;
    readonly flashIntensity?: number;
    readonly elapsedMs?: number;
    readonly reducedMotion?: boolean;
    readonly optionsReducedMotion?: boolean;
    readonly showEnemyBars?: boolean;
    readonly road?: RenderRoadBounds;
  } = {},
): {
  readonly affixOps: readonly SpyDrawOp[];
  readonly enemyOps: readonly SpyDrawOp[];
  readonly baseOps: readonly SpyDrawOp[];
  readonly saveDepth: number;
  readonly nanCount: number;
} {
  const baseRes = renderEnemyWithOptions({ ...enemy, eliteAffix: undefined }, opts);
  const fullRes = renderEnemyWithOptions(enemy, opts);
  expect(baseRes.saveDepth).toBe(0);
  expect(fullRes.saveDepth).toBe(0);
  if (
    Number.isFinite(enemy.x) &&
    Number.isFinite(enemy.y) &&
    Number.isFinite(enemy.radius)
  ) {
    expect(baseRes.nanCount).toBe(0);
    expect(fullRes.nanCount).toBe(0);
  }
  const affixOps = fullRes.enemyOps.slice(baseRes.enemyOps.length);
  return {
    affixOps,
    enemyOps: fullRes.enemyOps,
    baseOps: baseRes.enemyOps,
    saveDepth: fullRes.saveDepth,
    nanCount: fullRes.nanCount,
  };
}

function isSurgeRushFgColor(css: string): boolean {
  const hex = parseCssHex(css);
  if (hex === null) {
    return false;
  }
  const [r, g, b] = unpackHex(hex);
  const [r0, g0, b0] = unpackHex(SURGE_ELITE_RUSH_STEADY_HEX);
  const [r1, g1, b1] = unpackHex(SURGE_ELITE_RUSH_FLASH_HEX);
  return (
    r >= Math.min(r0, r1) &&
    r <= Math.max(r0, r1) &&
    g >= Math.min(g0, g1) &&
    g <= Math.max(g0, g1) &&
    b >= Math.min(b0, b1) &&
    b <= Math.max(b0, b1)
  );
}

function splitSurgeAffixOps(
  affixOps: readonly SpyDrawOp[],
  radius: number,
): {
  readonly calmBackings: readonly SpyDrawOp[];
  readonly calmFgs: readonly SpyDrawOp[];
  readonly rushBackings: readonly SpyDrawOp[];
  readonly rushFgs: readonly SpyDrawOp[];
} {
  const r = Math.max(6, Number.isFinite(radius) ? radius : 18);
  const outboardThreshold = r * 1.68 + 8;
  const unrotatedFills = affixOps.filter((o) => o.op === 'fill' && !o.inRotatedFrame);
  const calmBackings = unrotatedFills.filter(
    (o) =>
      o.points.length === 4 &&
      o.color === AFFIX_BACKING_CSS &&
      o.points.every((p) => Math.abs(p[0]) < outboardThreshold),
  );
  const calmFgs = unrotatedFills.filter(
    (o) =>
      o.points.length === 4 &&
      o.color !== AFFIX_BACKING_CSS &&
      o.points.every((p) => Math.abs(p[0]) < outboardThreshold),
  );
  const rushBackings = unrotatedFills.filter(
    (o) =>
      o.points.length === 4 &&
      o.color === AFFIX_BACKING_CSS &&
      o.points.every((p) => Math.abs(p[0]) > outboardThreshold),
  );
  const rushFgs = unrotatedFills.filter(
    (o) =>
      o.points.length === 4 &&
      isSurgeRushFgColor(o.color) &&
      o.points.every((p) => Math.abs(p[0]) > outboardThreshold),
  );
  return { calmBackings, calmFgs, rushBackings, rushFgs };
}

function countDarkAfterBright(ops: readonly SpyDrawOp[]): number {
  let seenBright = false;
  let violations = 0;
  for (const op of ops) {
    const isDark = op.color === AFFIX_BACKING_CSS;
    if (isDark) {
      if (seenBright) {
        violations += 1;
      }
    } else {
      seenBright = true;
    }
  }
  return violations;
}

function stripOrders(ops: readonly SpyDrawOp[]): ReadonlyArray<{
  readonly op: string;
  readonly color: string;
  readonly alpha: number;
  readonly points: readonly Point2D[];
}> {
  return ops.map((o) => ({
    op: o.op,
    color: o.color,
    alpha: Number(o.alpha.toFixed(6)),
    points: o.points.map(([x, y]) => [Number(x.toFixed(5)), Number(y.toFixed(5))] as const),
  }));
}

function getRecomputeCounter(): number {
  return getFlashPaletteCacheRecomputeCount();
}

// ===========================================================================
// 1. R107-P1-2 [P1 · 60Hz GC]: Flash Palette Cache Thrashing & Empty-Pool Churn
// ===========================================================================

describe('R107-P1-2 [P1 · 60Hz GC]: Zero-Recompute Flash Palette Cache & Empty-Pool Early Return', () => {
  it('1A. incurs strictly 0 flash-palette recomputations after frame 1 across 60 consecutive 60Hz frames under reducedMotion=true & flashIntensity=0.5 (both active pools and empty pools)', () => {
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({
      seed: 10810,
      accessibility: makeA11y(0.5, false, 0, true, true),
    });
    // Populate real particles so back-particles & front-particles both execute on active-pool frames
    pipe.particles.emitHitSparks(270, 500, -Math.PI / 2);
    pipe.particles.emitKillBurst(270, 500, 18, -Math.PI / 2);
    pipe.particles.emitOverPenTrail(270, 620, 270, 480, 1);

    const warder = makeEnemy({
      id: 'w-gc',
      kind: 'armored',
      species: 'ash-warder',
      x: 240,
      y: 360,
      radius: 18,
      shield: 40,
      maxShield: 40,
      bulwarkAuraRadius: 96,
      eliteAffix: 'surge',
    });
    const skitter = makeEnemy({
      id: 's-gc',
      kind: 'rusher',
      species: 'flare-skitter',
      x: 300,
      y: 520,
      radius: 12,
      hp: 60,
      maxHp: 60,
      eliteAffix: 'surge',
    });
    const activeSnap = makeWorldSnapshot([warder, skitter], {
      projectiles: [
        makeProjectile({ id: 'p1', weaponId: 'autocannon' }),
        makeProjectile({ id: 'p2', weaponId: 'pierce_lance', piercedCount: 1 }),
      ],
    });
    const spy = createCanvasSpy();

    // Frame 1: warms intermediate 0.5 slot at most once (transient 0 hits frozen MUTED table)
    const beforeFrame1 = getRecomputeCounter();
    renderer.render(spy.ctx, activeSnap, pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 16.6667,
    });
    const afterFrame1 = getRecomputeCounter();
    expect(afterFrame1 - beforeFrame1).toBeLessThanOrEqual(1);

    // Frames 2..60 with enemies + active projectiles + active particles: strictly 0 recomputes
    for (let f = 2; f <= 60; f += 1) {
      spy.clear();
      renderer.render(
        spy.ctx,
        { ...activeSnap, tick: 120 + f, elapsedMs: f * 16.6667 },
        pipe,
        {
          showAimReticle: false,
          showMinimalHud: false,
          dtMs: 16.6667,
        },
      );
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCount()).toBe(0);
    }
    const afterActive60 = getRecomputeCounter();
    expect(
      afterActive60 - afterFrame1,
      'frames 2..60 (reducedMotion=true, flashIntensity=0.5, active pools) must incur 0 cache recomputes',
    ).toBe(0);

    // Frames 61..120 with enemies + empty projectiles + empty particles: still strictly 0 recomputes
    const emptyPipe = new FeedbackPipeline({
      seed: 10811,
      accessibility: makeA11y(0.5, false, 0, true, true),
    });
    const emptyPoolSnap = makeWorldSnapshot([warder, skitter], { projectiles: [] });
    for (let f = 1; f <= 60; f += 1) {
      spy.clear();
      renderer.render(
        spy.ctx,
        { ...emptyPoolSnap, tick: 200 + f, elapsedMs: (60 + f) * 16.6667 },
        emptyPipe,
        {
          showAimReticle: false,
          showMinimalHud: false,
          dtMs: 16.6667,
        },
      );
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCount()).toBe(0);
    }
    expect(
      getRecomputeCounter() - afterActive60,
      '60 empty-pool frames under reducedMotion=true & flashIntensity=0.5 must incur 0 cache recomputes',
    ).toBe(0);

    // Endpoint intensities 0 and 1 hit prebuilt frozen tables with 0 recomputes AND never evict cached 0.5
    const beforeEndpoints = getRecomputeCounter();
    for (const endpoint of [0, 1] as const) {
      const epPipe = new FeedbackPipeline({
        seed: 10812 + endpoint,
        accessibility: makeA11y(endpoint, false, 0, false, endpoint > 0),
      });
      spy.clear();
      renderer.render(spy.ctx, activeSnap, epPipe, {
        showAimReticle: false,
        showMinimalHud: false,
        dtMs: 16.6667,
      });
    }
    // Re-render 0.5 right after 0 & 1: still cached (0 recomputes!)
    spy.clear();
    renderer.render(spy.ctx, activeSnap, pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 16.6667,
    });
    expect(
      getRecomputeCounter() - beforeEndpoints,
      'endpoint 0 and 1 tables must incur 0 recomputes and must never evict cached 0.5',
    ).toBe(0);

    // Dual intermediate cache slots (FLASH_PALETTE_CACHE + ALT_FLASH_PALETTE_CACHE) with 2-way LRU:
    // alternating 0.25 and 0.75 across 20 frames incurs only the 2 initial fills (0 recomputes after warm-up),
    // and hitting hot 0.25 before a transient 0.6 evicts cold 0.75 while retaining hot 0.25.
    const pipe25 = new FeedbackPipeline({
      seed: 10813,
      accessibility: makeA11y(0.25, false, 0, false, true),
    });
    const pipe75 = new FeedbackPipeline({
      seed: 10814,
      accessibility: makeA11y(0.75, false, 0, false, true),
    });
    const pipe60 = new FeedbackPipeline({
      seed: 10816,
      accessibility: makeA11y(0.6, false, 0, false, true),
    });
    const beforeDualWarm = getRecomputeCounter();
    spy.clear();
    renderer.render(spy.ctx, activeSnap, pipe25, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 16.6667,
    });
    spy.clear();
    renderer.render(spy.ctx, activeSnap, pipe75, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 16.6667,
    });
    const afterDualWarm = getRecomputeCounter();
    expect(
      afterDualWarm - beforeDualWarm,
      'warming dual intermediate cache slots (0.25 & 0.75) incurs exactly 2 recomputes',
    ).toBe(2);
    for (let f = 1; f <= 20; f += 1) {
      spy.clear();
      renderer.render(
        spy.ctx,
        { ...activeSnap, tick: 300 + f, elapsedMs: (120 + f) * 16.6667 },
        f % 2 === 0 ? pipe25 : pipe75,
        {
          showAimReticle: false,
          showMinimalHud: false,
          dtMs: 16.6667,
        },
      );
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCount()).toBe(0);
    }
    expect(
      getRecomputeCounter() - afterDualWarm,
      'alternating 0.25 and 0.75 across 20 frames must hit both intermediate slots with 0 recomputes',
    ).toBe(0);

    // LRU hot-slot retention: re-hit 0.25 (marks 0.75 as LRU victim), insert transient 0.6, then return to 0.25 -> 0 extra recomputes
    const beforeLruCheck = getRecomputeCounter();
    spy.clear();
    renderer.render(spy.ctx, activeSnap, pipe25, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 16.6667,
    });
    spy.clear();
    renderer.render(spy.ctx, activeSnap, pipe60, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 16.6667,
    });
    const afterTransient = getRecomputeCounter();
    expect(afterTransient - beforeLruCheck, 'transient 0.6 incurs exactly 1 recompute').toBe(1);
    spy.clear();
    renderer.render(spy.ctx, activeSnap, pipe25, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 16.6667,
    });
    expect(
      getRecomputeCounter() - afterTransient,
      '2-way LRU must retain hot 0.25 across transient 0.6 (evicting cold 0.75 instead)',
    ).toBe(0);
  });

  it('1B. returns early on empty projectile/particle pools without redundant ctx.save()/lineCap churn while keeping persistent/transient colors exact', () => {
    const renderer = new CanvasRenderer();
    const pipeEmpty = new FeedbackPipeline({
      seed: 10815,
      accessibility: makeA11y(0.5, false, 0, true, true),
    });
    const snapEmpty = makeWorldSnapshot([], { projectiles: [] });
    const spyEmpty = createCanvasSpy();
    renderer.render(spyEmpty.ctx, snapEmpty, pipeEmpty, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
    });
    expect(spyEmpty.getSaveDepth()).toBe(0);
    expect(spyEmpty.getNanCount()).toBe(0);

    // Compare against a snapshot with 1 projectile + 1 back particle + 1 front particle
    const pipeFull = new FeedbackPipeline({
      seed: 10816,
      accessibility: makeA11y(0.5, false, 0, true, true),
    });
    pipeFull.particles.emitKillBurst(270, 420, 16, -Math.PI / 2);
    pipeFull.particles.emitHitSparks(270, 420, 0);
    const snapFull = makeWorldSnapshot([], {
      projectiles: [makeProjectile({ id: 'p-check', weaponId: 'autocannon' })],
    });
    const spyFull = createCanvasSpy();
    renderer.render(spyFull.ctx, snapFull, pipeFull, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
    });
    expect(spyFull.getSaveDepth()).toBe(0);
    expect(spyFull.getNanCount()).toBe(0);

    // Empty pools must skip all 3 ctx.save() / ctx.lineCap='round' setups (drawBackParticles, drawProjectiles, drawFrontParticles)
    expect(
      spyFull.getSaveCount() - spyEmpty.getSaveCount(),
      'empty projectile & particle pools must skip ctx.save() in drawProjectiles/drawBackParticles/drawFrontParticles',
    ).toBeGreaterThanOrEqual(3);
    expect(
      spyFull.getLineCapSetCount() - spyEmpty.getLineCapSetCount(),
      'empty projectile & particle pools must skip ctx.lineCap setup',
    ).toBeGreaterThanOrEqual(3);

    // Verify transient projectile stays muted (#D4A56A) under reducedMotion=true while persistent enemy uses 0.5 interpolation
    const projFill = spyFull.ops.find((o) => o.op === 'fill' && o.color === '#D4A56A');
    expect(projFill, 'transient autocannon projectile core must stay muted #D4A56A under reducedMotion=true').toBeDefined();

    // Static check: early `.length === 0` guard precedes syncFlashPaletteCache in all 3 transient pool drawers
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    const fnChecks: ReadonlyArray<readonly [string, string]> = [
      ['drawProjectiles', 'projectiles.length === 0'],
      ['drawBackParticles', 'particles.length === 0'],
      ['drawFrontParticles', 'particles.length === 0'],
    ];
    for (const [fnName, guard] of fnChecks) {
      const fnIdx = src.indexOf(`function ${fnName}(`);
      expect(fnIdx, `${fnName} must exist`).toBeGreaterThan(-1);
      const bodyHead = src.slice(fnIdx, fnIdx + 420);
      const guardIdx = bodyHead.indexOf(guard);
      const syncIdx = bodyHead.indexOf('syncFlashPaletteCache(');
      expect(guardIdx, `${fnName} must guard ${guard}`).toBeGreaterThan(-1);
      expect(syncIdx, `${fnName} must call syncFlashPaletteCache`).toBeGreaterThan(-1);
      expect(guardIdx, `${fnName} must return early BEFORE syncFlashPaletteCache`).toBeLessThan(
        syncIdx,
      );
    }
  });
});

// ===========================================================================
// 2. #334 Commit 35BO: Canvas2D Surge Elite Red-Zone (y >= 480) 2-Pass Wake
// ===========================================================================

describe('#334 Commit 35BO / #367 Commit 35BR: Canvas2D Surge Elite Active-Motion (y >= 74, vy > 0, unstunned) 2-Pass Slipstream Wake Parity', () => {
  it('2A. emits strict 2-Pass (unified #0D1015 @ 0.84 backing before #FD8A9C->#FECDD3 chevrons, darkAfterBright===0) across all 4 surge elites & simAdapter round-trip', () => {
    expect(SURGE_ELITE_RUSH_MIN_Y).toBe(74);
    expect(SURGE_ELITE_RUSH_PULSE_HZ).toBe(2.0);

    const surgeRoster: ReadonlyArray<{
      readonly label: string;
      readonly species: string;
      readonly kind: EnemyArchetype;
      readonly radius: number;
      readonly shield: number;
      readonly maxShield: number;
      readonly selfDestructOnAttack?: boolean;
    }> = [
      {
        label: 'E3 flare-skitter-surge',
        species: 'flare-skitter',
        kind: 'rusher',
        radius: 12,
        shield: 0,
        maxShield: 0,
        selfDestructOnAttack: true,
      },
      {
        label: 'E4 ash-warder-surge',
        species: 'ash-warder',
        kind: 'armored',
        radius: 18,
        shield: 50,
        maxShield: 50,
      },
      {
        label: 'E7 fissure-husk-surge',
        species: 'fissure-husk',
        kind: 'splitter',
        radius: 16,
        shield: 0,
        maxShield: 0,
      },
      {
        label: 'E8 slag-carapace-surge',
        species: 'slag-carapace',
        kind: 'armored',
        radius: 18,
        shield: 60,
        maxShield: 60,
      },
    ];

    for (const unit of surgeRoster) {
      for (const y of [SURGE_ELITE_RUSH_MIN_Y, 620] as const) {
        const enemy = makeEnemy({
          id: `surge-${unit.species}-${y}`,
          kind: unit.kind,
          species: unit.species,
          radius: unit.radius,
          y,
          hp: 80,
          maxHp: 100,
          shield: unit.shield,
          maxShield: unit.maxShield,
          eliteAffix: 'surge',
          ...(unit.selfDestructOnAttack !== undefined
            ? { selfDestructOnAttack: unit.selfDestructOnAttack }
            : {}),
        });
        expect(isSurgeEliteRedZoneRushing(enemy), `${unit.label} y=${y} SSOT true`).toBe(true);

        const { affixOps } = extractSurgeAffixDeltaOps(enemy, {
          flashEnabled: true,
          flashIntensity: 1,
          elapsedMs: PEAK_MS,
        });
        expect(
          countDarkAfterBright(affixOps),
          `${unit.label} y=${y}: strict 2-Pass darkAfterBright === 0 across entire surge affix + wake`,
        ).toBe(0);

        const { calmBackings, calmFgs, rushBackings, rushFgs } = splitSurgeAffixOps(
          affixOps,
          unit.radius,
        );
        expect(calmBackings, `${unit.label} y=${y}: 4 calm surge backing quads`).toHaveLength(4);
        expect(calmFgs, `${unit.label} y=${y}: 4 calm surge fg quads`).toHaveLength(4);
        expect(rushBackings, `${unit.label} y=${y}: 2 Pass-1 #0D1015 wake backing chevron quads`).toHaveLength(2);
        expect(rushFgs, `${unit.label} y=${y}: 2 Pass-2 wake fg chevron quads`).toHaveLength(2);

        const lastBkOrder = Math.max(...calmBackings.map((o) => o.order), ...rushBackings.map((o) => o.order));
        const firstFgOrder = Math.min(...calmFgs.map((o) => o.order), ...rushFgs.map((o) => o.order));
        expect(lastBkOrder, `${unit.label} y=${y}: ALL dark backings strictly before ALL fg`).toBeLessThan(
          firstFgOrder,
        );

        // Bilateral left/right symmetry (1 left chevron quad + 1 right chevron quad for both backing & foreground)
        expect(rushBackings.filter((o) => o.points.every((p) => p[0] < 0))).toHaveLength(1);
        expect(rushBackings.filter((o) => o.points.every((p) => p[0] > 0))).toHaveLength(1);
        expect(rushFgs.filter((o) => o.points.every((p) => p[0] < 0))).toHaveLength(1);
        expect(rushFgs.filter((o) => o.points.every((p) => p[0] > 0))).toHaveLength(1);

        for (const bk of rushBackings) {
          expect(bk.color).toBe(AFFIX_BACKING_CSS);
          expect(bk.alpha).toBeCloseTo(AFFIX_BACKING_ALPHA, 5);
        }
        for (const fg of rushFgs) {
          expect(fg.color).toBe(SURGE_FLASH_CSS);
          expect(fg.alpha).toBeCloseTo(1.0, 5);
        }

        // Zero strokes in affix/wake layer
        expect(affixOps.filter((o) => o.op === 'stroke')).toHaveLength(0);
      }
    }

    // End-to-end simAdapter round-trip with real applyEliteAffixToSpec('surge')
    const sim = createSimState(20261212, { totalTides: 20, enableUpgrades: false });
    const spec = applyEliteAffixToSpec(makeDataAsherSpec('flare-skitter', 1), 'surge', 14);
    const asher: Asher = {
      id: 8801,
      kind: 'flare-skitter',
      name: spec.name,
      archetype: spec.archetype,
      x: 270,
      y: 520,
      vx: 0,
      vy: spec.speed,
      radius: spec.radius,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      shield: spec.maxShield,
      maxShield: spec.maxShield,
      armor: spec.armor,
      hardness: spec.hardness ?? 0,
      speed: spec.speed,
      contactDamage: spec.contactDamage,
      reward: spec.reward,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      eliteAffix: spec.eliteAffix,
    };
    sim.ashers = [asher];
    const snap = adaptSimStateToRenderSnapshot(sim);
    expect(snap.enemies).toHaveLength(1);
    const adapted = snap.enemies[0]!;
    expect(adapted.eliteAffix).toBe('surge');
    expect(isSurgeEliteRedZoneRushing(adapted)).toBe(true);
    const { affixOps: adaptedOps } = extractSurgeAffixDeltaOps(adapted, {
      flashEnabled: true,
      flashIntensity: 1,
      elapsedMs: PEAK_MS,
    });
    const adaptedSplit = splitSurgeAffixOps(adaptedOps, adapted.radius);
    expect(adaptedSplit.rushBackings).toHaveLength(2);
    expect(adaptedSplit.rushFgs).toHaveLength(2);
    expect(countDarkAfterBright(adaptedOps)).toBe(0);
  });

  it('2B. fails closed with 0 wake tris on y < 74, stopped/knockback vy <= 0, stunned stunTicksLeft > 0, non-surge affixes, dead, Boss/Warden, and non-finite/non-positive inputs', () => {
    const gatedCases: ReadonlyArray<{ readonly label: string; readonly enemy: RenderEnemySnapshot }> = [
      { label: 'y=73.99 (above TOP_ENGAGE_Y=74)', enemy: makeEnemy({ y: 73.99, eliteAffix: 'surge' }) },
      { label: 'y=40 (off-road top entry)', enemy: makeEnemy({ y: 40, eliteAffix: 'surge' }) },
      { label: 'vy=0 (stopped)', enemy: makeEnemy({ y: 520, vy: 0, eliteAffix: 'surge' }) },
      { label: 'vy=-20 (knocked back)', enemy: makeEnemy({ y: 520, vy: -20, eliteAffix: 'surge' }) },
      { label: 'vy=NaN', enemy: makeEnemy({ y: 520, vy: Number.NaN, eliteAffix: 'surge' }) },
      { label: 'stunTicksLeft=10 (stunned)', enemy: makeEnemy({ y: 520, stunTicksLeft: 10, eliteAffix: 'surge' }) },
      { label: 'stunTicksLeft=NaN', enemy: makeEnemy({ y: 520, stunTicksLeft: Number.NaN, eliteAffix: 'surge' }) },
      { label: 'y=NaN', enemy: makeEnemy({ y: Number.NaN, eliteAffix: 'surge' }) },
      { label: 'y=+Infinity', enemy: makeEnemy({ y: Number.POSITIVE_INFINITY, eliteAffix: 'surge' }) },
      { label: 'y=-Infinity', enemy: makeEnemy({ y: Number.NEGATIVE_INFINITY, eliteAffix: 'surge' }) },
      { label: 'x=NaN', enemy: makeEnemy({ x: Number.NaN, y: 520, eliteAffix: 'surge' }) },
      { label: 'x=+Infinity', enemy: makeEnemy({ x: Number.POSITIVE_INFINITY, y: 520, eliteAffix: 'surge' }) },
      { label: 'dead hp=0', enemy: makeEnemy({ hp: 0, y: 520, eliteAffix: 'surge' }) },
      { label: 'dead hp=-10', enemy: makeEnemy({ hp: -10, y: 520, eliteAffix: 'surge' }) },
      { label: 'hp=NaN', enemy: makeEnemy({ hp: Number.NaN, y: 520, eliteAffix: 'surge' }) },
      { label: 'hp=+Infinity', enemy: makeEnemy({ hp: Number.POSITIVE_INFINITY, y: 520, eliteAffix: 'surge' }) },
      { label: 'radius=0', enemy: makeEnemy({ radius: 0, y: 520, eliteAffix: 'surge' }) },
      { label: 'radius=-5', enemy: makeEnemy({ radius: -5, y: 520, eliteAffix: 'surge' }) },
      { label: 'radius=NaN', enemy: makeEnemy({ radius: Number.NaN, y: 520, eliteAffix: 'surge' }) },
      { label: 'isBoss=true', enemy: makeEnemy({ isBoss: true, kind: 'boss', y: 520, eliteAffix: 'surge' }) },
      { label: 'kind=boss', enemy: makeEnemy({ isBoss: false, kind: 'boss', y: 520, eliteAffix: 'surge' }) },
      {
        label: 'archetype=warden',
        enemy: makeEnemy({
          kind: 'warden' as unknown as EnemyArchetype,
          y: 520,
          eliteAffix: 'surge',
        }),
      },
      { label: 'non-surge bastion', enemy: makeEnemy({ y: 520, eliteAffix: 'bastion' }) },
      { label: 'non-surge fission', enemy: makeEnemy({ y: 520, eliteAffix: 'fission' }) },
      { label: 'non-surge scorch-wake', enemy: makeEnemy({ y: 520, eliteAffix: 'scorch-wake' }) },
      { label: 'no affix', enemy: makeEnemy({ y: 520, eliteAffix: undefined }) },
    ];

    for (const tc of gatedCases) {
      const { affixOps } = extractSurgeAffixDeltaOps(tc.enemy, {
        flashEnabled: true,
        flashIntensity: 1,
        elapsedMs: PEAK_MS,
      });
      const { rushBackings, rushFgs } = splitSurgeAffixOps(affixOps, tc.enemy.radius);
      expect(rushBackings, `${tc.label}: 0 rush backing tris`).toHaveLength(0);
      expect(rushFgs, `${tc.label}: 0 rush fg tris`).toHaveLength(0);
    }
  });

  it('2C. clears HP/shield bars, calm surge sigil (>=1.0px), E3 pounce arc, and rotated hulls across r=6..24 in both vertical and horizontal orientations', () => {
    for (const r of [6, 8, 10, 12, 14, 16, 18, 20, 24] as const) {
      for (const shield of [0, 40] as const) {
        const unit = makeEnemy({
          kind: 'armored',
          species: 'slag-carapace',
          radius: r,
          y: 560,
          hp: 60,
          maxHp: 120,
          shield,
          maxShield: shield,
          eliteAffix: 'surge',
        });
        const noBar = extractSurgeAffixDeltaOps(unit, {
          flashEnabled: true,
          flashIntensity: 1,
          elapsedMs: PEAK_MS,
          showEnemyBars: false,
        });
        const withBar = renderEnemyWithOptions(unit, {
          flashEnabled: true,
          flashIntensity: 1,
          elapsedMs: PEAK_MS,
          showEnemyBars: true,
        });
        const barRects = withBar.enemyOps
          .slice(noBar.enemyOps.length)
          .filter((o) => o.op === 'fillRect' && o.rect !== undefined);
        expect(barRects.length, `r=${r} shield=${shield}: bar rects present`).toBeGreaterThanOrEqual(
          shield > 0 ? 4 : 2,
        );

        const { calmBackings, rushBackings, rushFgs } = splitSurgeAffixOps(noBar.affixOps, r);
        expect(rushBackings).toHaveLength(2);
        expect(rushFgs).toHaveLength(2);

        const rightRushBox = opsBounds([
          ...rushBackings.filter((o) => o.points.every((p) => p[0] > 0)),
          ...rushFgs.filter((o) => o.points.every((p) => p[0] > 0)),
        ]);
        const leftRushBox = opsBounds([
          ...rushBackings.filter((o) => o.points.every((p) => p[0] < 0)),
          ...rushFgs.filter((o) => o.points.every((p) => p[0] < 0)),
        ]);

        // 1. Clears ALL HP & Shield bar rects
        for (const barOp of barRects) {
          const [bx, by, bw, bh] = barOp.rect!;
          const barBox: RectBox = { left: bx, top: by, right: bx + bw, bottom: by + bh };
          expect(boxesOverlap(rightRushBox, barBox), `r=${r} shield=${shield}: right wake clears bar`).toBe(false);
          expect(boxesOverlap(leftRushBox, barBox), `r=${r} shield=${shield}: left wake clears bar`).toBe(false);
        }

        // 2. Clears calm surge sigil dark backing by >= 1.0px outboard
        const rightCalmBox = opsBounds(calmBackings.filter((o) => o.points.every((p) => p[0] > 0)));
        const leftCalmBox = opsBounds(calmBackings.filter((o) => o.points.every((p) => p[0] < 0)));
        expect(rightRushBox.left - rightCalmBox.right, `r=${r}: right wake clears calm surge sigil by >=1.0px`).toBeGreaterThanOrEqual(1.0);
        expect(leftCalmBox.left - leftRushBox.right, `r=${r}: left wake clears calm surge sigil by >=1.0px`).toBeGreaterThanOrEqual(1.0);

        // 3. Exact perpendicular backing contour margin >= 1.10px on right wake chevron
        const rightFgQuads = rushFgs.filter((o) => o.points.every((p) => p[0] > 0));
        const rightBkQuads = rushBackings.filter((o) => o.points.every((p) => p[0] > 0));
        const bkOuterApex = rightBkQuads[0]!.points[0]!;
        const bkInWing = rightBkQuads[0]!.points[1]!;
        const bkNotch = rightBkQuads[0]!.points[2]!;
        const bkOutWing = rightBkQuads[0]!.points[3]!;
        const bkBoundaryEdges: ReadonlyArray<readonly [Point2D, Point2D]> = [
          [bkOuterApex, bkInWing],
          [bkInWing, bkNotch],
          [bkNotch, bkOutWing],
          [bkOutWing, bkOuterApex],
        ];
        for (const fgQuad of rightFgQuads) {
          for (const pt of fgQuad.points) {
            let minDist = Number.POSITIVE_INFINITY;
            for (const [e0, e1] of bkBoundaryEdges) {
              const d = pointToSegmentDistance(pt, e0, e1);
              if (d < minDist) minDist = d;
            }
            expect(minDist, `r=${r}: fg chevron vertex maintains >=1.10px dark backing margin`).toBeGreaterThanOrEqual(1.1);
          }
        }
      }
    }

    // 4. Coexists cleanly with E3 flare-skitter near-detonation lower-prow pounce arc at y = 640
    {
      const skitter = makeEnemy({
        kind: 'rusher',
        species: 'flare-skitter',
        radius: 12,
        y: 640,
        hp: 50,
        maxHp: 50,
        selfDestructOnAttack: true,
        eliteAffix: 'surge',
      });
      const res = extractSurgeAffixDeltaOps(skitter, {
        flashEnabled: true,
        flashIntensity: 1,
        elapsedMs: PEAK_MS,
      });
      const { rushBackings, rushFgs } = splitSurgeAffixOps(res.affixOps, skitter.radius);
      expect(rushBackings).toHaveLength(2);
      expect(rushFgs).toHaveLength(2);
      const pounceArcs = res.baseOps.filter(
        (o) => o.op === 'stroke' && !o.inRotatedFrame && o.arcs.length === 1 && o.arcs[0]!.r > 18,
      );
      expect(pounceArcs.length).toBeGreaterThanOrEqual(2);
      const pounceR = pounceArcs[0]!.arcs[0]!.r + pounceArcs[0]!.lineWidth * 0.5;
      const rushBox = opsBounds([...rushBackings.filter((o) => o.points.every((p) => p[0] > 0))]);
      // Wake sits strictly outboard of the lower pounce arc outer radius AND in upper half (y < 0)
      expect(rushBox.left).toBeGreaterThan(pounceR + 1.0);
      expect(rushBox.bottom).toBeLessThan(0);
    }

    // 5. Horizontal orientation (vx > 0 heading=0 AND vx < 0 heading=pi): wake clears rotated hull & shield
    const hRoad: RenderRoadBounds = {
      left: 0,
      right: 960,
      top: 80,
      bottom: 540,
      orientation: 'horizontal',
    };
    for (const vx of [80, -80] as const) {
      const unit = makeEnemy({
        kind: 'armored',
        species: 'ash-warder',
        x: 420,
        y: 490,
        vx,
        vy: 0,
        radius: 18,
        hp: 100,
        maxHp: 140,
        shield: 40,
        maxShield: 40,
        eliteAffix: 'surge',
      });
      const res = extractSurgeAffixDeltaOps(unit, {
        flashEnabled: true,
        flashIntensity: 1,
        elapsedMs: PEAK_MS,
        road: hRoad,
      });
      const { rushBackings, rushFgs } = splitSurgeAffixOps(res.affixOps, unit.radius);
      expect(rushBackings, `horizontal vx=${vx}: 2 backing chevron quads`).toHaveLength(2);
      expect(rushFgs, `horizontal vx=${vx}: 2 fg chevron quads`).toHaveLength(2);
      expect(countDarkAfterBright(res.affixOps), `horizontal vx=${vx}: 0 darkAfterBright`).toBe(0);

      // Compare world-space rotated hull vertices against right/left wake bounds
      const rotatedPts: Point2D[] = [];
      for (const op of res.baseOps) {
        if (op.inRotatedFrame) {
          for (const pt of op.points) {
            rotatedPts.push(toWorldPoint(op, pt));
          }
        }
      }
      expect(rotatedPts.length).toBeGreaterThan(0);
      const hullMaxAbsDx = Math.max(...rotatedPts.map(([wx]) => Math.abs(wx - unit.x)));
      const wakeMinAbsDx = Math.min(
        ...rushBackings.flatMap((o) => o.points.map(([px]) => Math.abs(px))),
      );
      expect(wakeMinAbsDx, `horizontal vx=${vx}: wake clears rotated hull horizontally`).toBeGreaterThan(
        hullMaxAbsDx + 1.0,
      );
    }
  });

  it('2D. meets WCAG >= 3.05:1 (>= 4.92:1 AA over #FFFDF7, >= 6.31:1 over hazard/road), 101-step float/8-bit luminance & geometry monotonicity, calm 2.0Hz pulse (|ΔL| < 0.048), and 0Hz freeze under dual-path reducedMotion & Flash-OFF', () => {
    const surfaces = buildAuditSurfaces();
    const bkRgb = unpackHex(AFFIX_BACKING_HEX);
    const target = makeEnemy({
      kind: 'rusher',
      species: 'flare-skitter',
      radius: 14,
      y: 520,
      hp: 50,
      maxHp: 50,
      eliteAffix: 'surge',
    });

    for (const phase of [
      { label: 'peak(125ms)', elapsedMs: PEAK_MS },
      { label: 'trough(375ms)', elapsedMs: TROUGH_MS },
    ] as const) {
      const prevLumF = new Array<number>(surfaces.length).fill(-1);
      const prevLum8 = new Array<number>(surfaces.length).fill(-1);
      let prevOuterX = -1;
      let lum0 = 0;
      let lum1 = 0;

      for (let step = 0; step <= 100; step += 1) {
        const intensity = step / 100;
        const { affixOps } = extractSurgeAffixDeltaOps(target, {
          flashEnabled: step > 0,
          flashIntensity: intensity,
          elapsedMs: phase.elapsedMs,
        });
        const { rushBackings, rushFgs } = splitSurgeAffixOps(affixOps, target.radius);
        expect(rushBackings).toHaveLength(2);
        expect(rushFgs).toHaveLength(2);

        const bkOp = rushBackings[0]!;
        const fgOp = rushFgs[0]!;
        const fgRgb = unpackHex(parseCssHex(fgOp.color)!);
        if (step === 0) {
          expect(fgOp.color).toBe(SURGE_STEADY_CSS);
          expect(rgbLum(fgRgb), 'Flash-OFF raw lum <= 0.55').toBeLessThanOrEqual(0.55);
        }
        if (step === 100) {
          expect(fgOp.color).toBe(SURGE_FLASH_CSS);
        }

        const outerX = opsBounds(rushFgs.filter((o) => o.points.every((p) => p[0] > 0))).right;
        if (step > 0) {
          expect(outerX, `${phase.label} step ${step}% geometry monotonic`).toBeGreaterThanOrEqual(
            prevOuterX - 1e-12,
          );
        }
        prevOuterX = outerX;

        for (let s = 0; s < surfaces.length; s += 1) {
          const surf = surfaces[s]!;
          const effBgF = surf.pureBacking ? bkRgb : blendFloat(bkRgb, bkOp.alpha, surf.f);
          const effBg8 = surf.pureBacking ? bkRgb : blend8Bit(bkRgb, bkOp.alpha, surf.b8);
          const lF = rgbLum(blendFloat(fgRgb, fgOp.alpha, effBgF));
          const l8 = rgbLum(blend8Bit(fgRgb, fgOp.alpha, effBg8));
          expect(
            contrastRatio(lF, rgbLum(effBgF)),
            `${phase.label} step ${step}% ${surf.label} float CR >= ${TARGET_35BO_WCAG_CR}`,
          ).toBeGreaterThanOrEqual(TARGET_35BO_WCAG_CR);
          expect(
            contrastRatio(l8, rgbLum(effBg8)),
            `${phase.label} step ${step}% ${surf.label} 8-bit CR >= ${TARGET_35BO_WCAG_CR}`,
          ).toBeGreaterThanOrEqual(TARGET_35BO_WCAG_CR);
          expect(contrastRatio(lF, rgbLum(effBgF))).toBeGreaterThanOrEqual(MIN_WCAG_CR);

          if (surf.label === '#bc8025(hazard)' || surf.label === '#fffdf7(hit-flash)') {
            expect(
              contrastRatio(rgbLum(effBgF), rgbLum(surf.f)),
              `${phase.label} step ${step}% backing vs ${surf.label} float CR >= 3.05`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
            expect(
              contrastRatio(rgbLum(effBg8), rgbLum(surf.b8)),
              `${phase.label} step ${step}% backing vs ${surf.label} 8-bit CR >= 3.05`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          }

          if (surf.pureBacking) {
            if (step === 0) lum0 = lF;
            if (step === 1) lum1 = lF;
          }
          if (step > 0) {
            expect(lF, `${phase.label} step ${step}% ${surf.label} float monotonic`).toBeGreaterThanOrEqual(
              prevLumF[s]! - 1e-12,
            );
            expect(l8, `${phase.label} step ${step}% ${surf.label} 8-bit monotonic`).toBeGreaterThanOrEqual(
              prevLum8[s]! - 1e-12,
            );
          }
          prevLumF[s] = lF;
          prevLum8[s] = l8;
        }
      }

      expect(lum1 - lum0, `${phase.label} smooth 0%->1% ramp`).toBeGreaterThanOrEqual(0);
      expect(lum1 - lum0, `${phase.label} zero 0%->1% cliff`).toBeLessThan(0.01);
    }

    // Calm 2.0Hz pulse peak vs trough |ΔL| < 0.048 & non-negative expansion (peak > mid > trough === static)
    const peakRes = splitSurgeAffixOps(
      extractSurgeAffixDeltaOps(target, { flashEnabled: true, flashIntensity: 1, elapsedMs: PEAK_MS }).affixOps,
      target.radius,
    );
    const midRes = splitSurgeAffixOps(
      extractSurgeAffixDeltaOps(target, { flashEnabled: true, flashIntensity: 1, elapsedMs: MID_MS }).affixOps,
      target.radius,
    );
    const troughRes = splitSurgeAffixOps(
      extractSurgeAffixDeltaOps(target, { flashEnabled: true, flashIntensity: 1, elapsedMs: TROUGH_MS }).affixOps,
      target.radius,
    );
    const peakRight = opsBounds(peakRes.rushFgs.filter((o) => o.points.every((p) => p[0] > 0))).right;
    const midRight = opsBounds(midRes.rushFgs.filter((o) => o.points.every((p) => p[0] > 0))).right;
    const troughRight = opsBounds(troughRes.rushFgs.filter((o) => o.points.every((p) => p[0] > 0))).right;
    expect(peakRight).toBeGreaterThan(midRight);
    expect(midRight).toBeGreaterThan(troughRight);

    const fgFlashRgb = unpackHex(SURGE_ELITE_RUSH_FLASH_HEX);
    const peakLum = rgbLum(blendFloat(fgFlashRgb, peakRes.rushFgs[0]!.alpha, bkRgb));
    const troughLum = rgbLum(blendFloat(fgFlashRgb, troughRes.rushFgs[0]!.alpha, bkRgb));
    expect(Math.abs(peakLum - troughLum)).toBeLessThan(0.048);

    // 0Hz freeze under BOTH reducedMotion paths (pipeline.accessibility & options.reducedMotion) AND Flash-OFF
    const freezeCases: ReadonlyArray<{
      readonly label: string;
      readonly opts: {
        readonly flashEnabled: boolean;
        readonly flashIntensity: number;
        readonly reducedMotion: boolean;
        readonly optionsReducedMotion?: boolean;
      };
    }> = [
      {
        label: 'pipeline.accessibility.reducedMotion=true',
        opts: { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
      },
      {
        label: 'options.reducedMotion=true',
        opts: { flashEnabled: true, flashIntensity: 1, reducedMotion: false, optionsReducedMotion: true },
      },
      {
        label: 'Flash-OFF (flashEnabled=false)',
        opts: { flashEnabled: false, flashIntensity: 0, reducedMotion: false },
      },
    ];
    for (const fc of freezeCases) {
      const refOps = stripOrders(
        extractSurgeAffixDeltaOps(target, { ...fc.opts, elapsedMs: 0 }).affixOps,
      );
      for (const tMs of [PEAK_MS, 250, TROUGH_MS, 500] as const) {
        const curOps = stripOrders(
          extractSurgeAffixDeltaOps(target, { ...fc.opts, elapsedMs: tMs }).affixOps,
        );
        expect(curOps, `${fc.label} t=${tMs}ms must be byte-identical (0Hz static)`).toEqual(refOps);
      }
    }

    // ReducedMotion with Flash-ON must match active trough geometry (non-negative pulse baseline)
    const rmRight = opsBounds(
      splitSurgeAffixOps(
        extractSurgeAffixDeltaOps(target, {
          flashEnabled: true,
          flashIntensity: 1,
          reducedMotion: true,
          elapsedMs: PEAK_MS,
        }).affixOps,
        target.radius,
      ).rushFgs.filter((o) => o.points.every((p) => p[0] > 0)),
    ).right;
    expect(rmRight).toBeCloseTo(troughRight, 6);
  });

  it('2E. imports Commit 35BO SSOT symbols directly from ashlingVisuals.ts with zero hardcoded hex drift and non-negative 0.5 + 0.5 * Math.sin pulse', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(src).toContain('isSurgeEliteRedZoneRushing');
    expect(src).toContain('SURGE_ELITE_RUSH_PULSE_HZ');
    expect(src).toContain('SURGE_ELITE_RUSH_STEADY_HEX');
    expect(src).toContain('SURGE_ELITE_RUSH_FLASH_HEX');
    expect(src).toContain('SURGE_ELITE_RUSH_SCRATCH');
    expect(src).not.toMatch(/#fd8a9c/i);
    expect(src).not.toMatch(/#fecdd3/i);
    expect(src).toMatch(/0\.5\s*\+\s*0\.5\s*\*\s*Math\.sin\([^)]*SURGE_ELITE_RUSH_PULSE_HZ/);
  });
});

// ===========================================================================
// 3. R107-P1-1: Non-Conflicting shakeOverride Scaling Hardening When [V] Is Off
// ===========================================================================

describe('R107-P1-1: CanvasRenderer shakeOverride Non-Amplification When [V] Is Disabled With Positive shakeIntensity', () => {
  const crawler = makeEnemy({ id: 'shake-r108', kind: 'crawler', species: undefined, y: 360, radius: 18 });
  const override: ShakeSample = { offsetX: 16, offsetY: -8, rotationRad: 0.08 };

  it('3A. never amplifies shakeOverride from user slider (e.g. 0.25) up to 1.0x when toggling [V] (shakeEnabled=false) with positive shakeIntensity', () => {
    const snap = makeWorldSnapshot([crawler]);

    for (const intensity of [0.1, 0.25, 0.5, 0.75] as const) {
      const pipeOn = new FeedbackPipeline({
        seed: 10830,
        accessibility: makeA11y(1, true, intensity, false, true),
      });
      const spyOn = createCanvasSpy();
      new CanvasRenderer().render(spyOn.ctx, snap, pipeOn, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
      });

      const pipeOff = new FeedbackPipeline({
        seed: 10831,
        accessibility: makeA11y(1, false, intensity, false, true),
      });
      const spyOff = createCanvasSpy();
      new CanvasRenderer().render(spyOff.ctx, snap, pipeOff, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
      });

      expect(spyOff.getSaveDepth()).toBe(0);
      expect(spyOff.getNanCount()).toBe(0);

      const onTx = spyOn.transforms.filter((t) => t.depth === 2);
      const offTx = spyOff.transforms.filter((t) => t.depth === 2);
      const onTranslate = onTx.find((t) => t.kind === 'translate')!;
      const offTranslate = offTx.find((t) => t.kind === 'translate')!;
      const onRot = onTx.find((t) => t.kind === 'rotate')!;
      const offRot = offTx.find((t) => t.kind === 'rotate')!;

      expect(
        offTranslate.x,
        `intensity=${intensity}: shakeEnabled=false must NOT amplify X above ${intensity}x`,
      ).toBeCloseTo(snap.width * 0.5 + override.offsetX * intensity, 6);
      expect(
        offTranslate.y,
        `intensity=${intensity}: shakeEnabled=false must NOT amplify Y above ${intensity}x`,
      ).toBeCloseTo(snap.height * 0.5 + override.offsetY * intensity, 6);
      expect(
        offRot.rad,
        `intensity=${intensity}: shakeEnabled=false must NOT amplify rotation above ${intensity}x`,
      ).toBeCloseTo(override.rotationRad * intensity, 6);
      expect(Math.abs(offTranslate.x - snap.width * 0.5)).toBeLessThanOrEqual(
        Math.abs(onTranslate.x - snap.width * 0.5) + 1e-9,
      );
      expect(Math.abs(offRot.rad)).toBeLessThanOrEqual(Math.abs(onRot.rad) + 1e-9);
    }
  });

  it('3B. clamps >1 shakeIntensity to 1.0x, enforces full suppression under respectShakeAccessibility=true & invalid intensities, and preserves legacy makeA11y(1, false, 0) contract', () => {
    const snap = makeWorldSnapshot([crawler]);

    // 1. Finite >1 shakeIntensity with shakeEnabled=false clamps to 1.0x
    {
      const pipeOver = new FeedbackPipeline({ seed: 10840 });
      Object.defineProperty(pipeOver, 'accessibility', {
        value: makeA11y(1, false, 2.5, false, true),
        configurable: true,
      });
      const spyOver = createCanvasSpy();
      new CanvasRenderer().render(spyOver.ctx, snap, pipeOver, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
      });
      const tx = spyOver.transforms.filter((t) => t.depth === 2);
      expect(tx.find((t) => t.kind === 'translate')!.x).toBeCloseTo(
        snap.width * 0.5 + override.offsetX,
        6,
      );
      expect(tx.find((t) => t.kind === 'rotate')!.rad).toBeCloseTo(override.rotationRad, 6);
    }

    // 2. respectShakeAccessibility=true with shakeEnabled=false & intensity=0.25 suppresses strictly to 0
    {
      const pipeRespect = new FeedbackPipeline({
        seed: 10841,
        accessibility: makeA11y(1, false, 0.25, false, true),
      });
      const spyRespect = createCanvasSpy();
      new CanvasRenderer().render(spyRespect.ctx, snap, pipeRespect, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
        respectShakeAccessibility: true,
      });
      expect(spyRespect.transforms.filter((t) => t.depth === 2)).toHaveLength(0);
    }

    // 3. Legacy audit-r90 / audit-r101 / audit-r105 contract: makeA11y(1, false, 0) without respectShakeAccessibility passes 1.0x
    {
      const pipeLegacy = new FeedbackPipeline({
        seed: 10842,
        accessibility: makeA11y(1, false, 0, false, true),
      });
      const spyLegacy = createCanvasSpy();
      new CanvasRenderer().render(spyLegacy.ctx, snap, pipeLegacy, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: override,
      });
      const tx = spyLegacy.transforms.filter((t) => t.depth === 2);
      expect(tx.find((t) => t.kind === 'translate')!.x).toBeCloseTo(
        snap.width * 0.5 + override.offsetX,
        6,
      );
      expect(tx.find((t) => t.kind === 'rotate')!.rad).toBeCloseTo(override.rotationRad, 6);
    }

    // 4. Invalid shakeIntensity (NaN, -0.25, +Infinity, -Infinity) fails closed to full suppression
    //    for both shakeEnabled=false (the modified fallback branch) and shakeEnabled=true
    for (const badIntensity of [
      Number.NaN,
      -0.25,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      for (const shakeEnabled of [false, true]) {
        const pipeBad = new FeedbackPipeline({ seed: 10843 });
        Object.defineProperty(pipeBad, 'accessibility', {
          value: makeA11y(1, shakeEnabled, badIntensity, false, true),
          configurable: true,
        });
        const spyBad = createCanvasSpy();
        new CanvasRenderer().render(spyBad.ctx, snap, pipeBad, {
          showAimReticle: false,
          showMinimalHud: false,
          showEnemyBars: false,
          shakeOverride: override,
        });
        expect(
          spyBad.transforms.filter((t) => t.depth === 2),
          `shakeEnabled=${String(shakeEnabled)}, shakeIntensity=${String(badIntensity)} must fail closed to 0 shake transforms`,
        ).toHaveLength(0);
        expect(spyBad.getNanCount()).toBe(0);
        expect(spyBad.getSaveDepth()).toBe(0);
      }
    }
  });
});
