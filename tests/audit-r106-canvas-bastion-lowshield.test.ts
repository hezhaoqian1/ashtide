import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyEliteAffixToSpec } from '../src/sim/ashlings.ts';
import { createSimState } from '../src/sim/engine.ts';
import { makeDataAsherSpec } from '../src/sim/tide.ts';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
  BASTION_ELITE_SHIELD_CRACK_FLASH_HEX,
  BASTION_ELITE_SHIELD_CRACK_PULSE_HZ,
  BASTION_ELITE_SHIELD_CRACK_RATIO,
  BASTION_ELITE_SHIELD_CRACK_STEADY_HEX,
  isBastionEliteShieldCracking,
} from '../src/render/ashlingVisuals.ts';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type {
  AshlingEliteAffixId,
  EnemyArchetype,
  RenderEnemySnapshot,
  RenderRoadBounds,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';
import { adaptSimStateToRenderSnapshot } from '../src/render/simAdapter.ts';
import type { Asher } from '../src/sim/types.ts';

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

interface SpyArc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly startAngle: number;
  readonly endAngle: number;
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
  readonly subpathCount: number;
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

const BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const BACKING_HEX = 0x0e1116;
const STEADY_CRACK_CSS = hexToCss(BASTION_ELITE_SHIELD_CRACK_STEADY_HEX); // #D99226
const FLASH_CRACK_CSS = hexToCss(BASTION_ELITE_SHIELD_CRACK_FLASH_HEX); // #FDE68A
const MIN_WCAG_CR = 3.05;
const TARGET_35BL_WCAG_CR = 6.0;

const PERIOD_MS = 1000 / BASTION_ELITE_SHIELD_CRACK_PULSE_HZ;
const PEAK_MS = PERIOD_MS * 0.25;
const TROUGH_MS = PERIOD_MS * 0.75;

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
  const bk = unpackHex(BACKING_HEX);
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
  readonly getNanCount: () => number;
  readonly getSaveDepth: () => number;
  readonly clear: () => void;
} {
  const ops: SpyDrawOp[] = [];
  let seq = 0;
  let nanCount = 0;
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
  let curSubpaths = 0;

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
      const c = Math.cos(st.rot);
      const s = Math.sin(st.rot);
      st.tx += x * c - y * s;
      st.ty += x * s + y * c;
    },
    rotate(rad: number): void {
      checkFinite(rad);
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
      curSubpaths = 0;
    },
    closePath(): void {},
    moveTo(x: number, y: number): void {
      checkFinite(x, y);
      curSubpaths += 1;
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
        subpathCount: curSubpaths,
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
        subpathCount: curSubpaths,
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
        subpathCount: 0,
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
    measureText(text: string): { readonly width: number } {
      return { width: text.length * 8 };
    },
    createLinearGradient(): { addColorStop: () => void } {
      return { addColorStop: () => {} };
    },
    createRadialGradient(): { addColorStop: () => void } {
      return { addColorStop: () => {} };
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    getNanCount: () => nanCount,
    getSaveDepth: () => stack.length,
    clear: () => {
      ops.length = 0;
      seq = 0;
      nanCount = 0;
    },
  };
}

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'r106-bastion',
    kind: 'spitter',
    species: 'scorch-hexer',
    x: 270,
    y: 360,
    vx: 0,
    vy: 36,
    radius: 14,
    hp: 42,
    maxHp: 42,
    shield: 18,
    maxShield: 60,
    isBoss: false,
    hardness: 0.4,
    eliteAffix: 'bastion',
    ...overrides,
  };
}

function makeWorld(
  enemies: readonly RenderEnemySnapshot[],
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  const elapsedMs = overrides.elapsedMs ?? PEAK_MS;
  return {
    tick: Math.max(1, Math.round((Number.isFinite(elapsedMs) ? elapsedMs : 0) / 16.67)),
    width: 540,
    height: 960,
    elapsedMs,
    road: DEFAULT_ROAD,
    phase: 'combat',
    tide: 14,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 20,
    defenseLineY: 840,
    turret: {
      x: 270,
      y: 880,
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
    ...overrides,
  };
}

function renderEnemyCapture(
  enemy: RenderEnemySnapshot,
  opts: {
    readonly flashEnabled?: boolean;
    readonly flashIntensity?: number;
    readonly reducedMotion?: boolean;
    readonly optionsReducedMotion?: boolean;
    readonly elapsedMs?: number;
    readonly showEnemyBars?: boolean;
    readonly road?: RenderRoadBounds;
    readonly defenseLineY?: number;
    readonly renderer?: CanvasRenderer;
  } = {},
): {
  readonly allOps: readonly SpyDrawOp[];
  readonly enemyOps: readonly SpyDrawOp[];
  readonly rotatedOps: readonly SpyDrawOp[];
  readonly detailOps: readonly SpyDrawOp[];
  readonly unrotatedOps: readonly SpyDrawOp[];
  readonly nanCount: number;
  readonly saveDepth: number;
} {
  const spy = createCanvasSpy();
  const a11y: AccessibilitySettings = {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: opts.flashEnabled ?? true,
    flashIntensity: opts.flashIntensity ?? 1,
    ...(opts.reducedMotion !== undefined ? { reducedMotion: opts.reducedMotion } : {}),
  };
  const pipe = new FeedbackPipeline({ seed: 10601, accessibility: a11y });
  // Bypass constructor clamping when testing raw non-finite/negative flashIntensity
  if (opts.flashIntensity !== undefined && (!Number.isFinite(opts.flashIntensity) || opts.flashIntensity < 0)) {
    Object.defineProperty(pipe, 'accessibility', {
      value: a11y,
      configurable: true,
    });
  }

  const renderer = opts.renderer ?? new CanvasRenderer();
  const world = makeWorld([enemy], {
    elapsedMs: opts.elapsedMs ?? PEAK_MS,
    road: opts.road ?? DEFAULT_ROAD,
    defenseLineY: opts.defenseLineY ?? 840,
  });
  renderer.render(spy.ctx, world, pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: opts.showEnemyBars ?? false,
    ...(opts.optionsReducedMotion !== undefined
      ? { reducedMotion: opts.optionsReducedMotion }
      : {}),
  });

  const ex = Number.isFinite(enemy.x) ? enemy.x : 0;
  const ey = Number.isFinite(enemy.y) ? enemy.y : 0;
  const enemyOps = spy.ops.filter(
    (o) => Math.abs(o.tx - ex) < 1e-3 && Math.abs(o.ty - ey) < 1e-3,
  );
  const evx = Number.isFinite(enemy.vx) ? enemy.vx : 0;
  const evy = Number.isFinite(enemy.vy) ? enemy.vy : 0;
  const heading =
    evx * evx + evy * evy > 1e-3
      ? Math.atan2(evy, evx)
      : Math.atan2(world.turret.y - ey, world.turret.x - ex);

  const rotatedOps = enemyOps.filter(
    (o) => o.inRotatedFrame && Math.abs(o.rot - heading) < 1e-4,
  );
  const unrotatedOps = enemyOps.filter((o) => !o.inRotatedFrame && Math.abs(o.rot) < 1e-4);
  // First 3 rotated ops are hull fill, hull dark backing stroke, hull bright rim stroke
  // (plus optional rusher speed cut-line 2 strokes before hull for non-expansion rushers).
  const isBaseRusherWithCutLine =
    enemy.kind === 'rusher' &&
    enemy.species !== 'slag-aegis' &&
    enemy.species !== 'scorch-hexer' &&
    enemy.species !== 'ash-warder' &&
    enemy.species !== 'flare-skitter' &&
    enemy.species !== 'cinder-brood' &&
    enemy.species !== 'kiln-ram' &&
    evx * evx + evy * evy > 100;
  const hullHeaderCount = isBaseRusherWithCutLine ? 5 : 3;
  // Also skip the initial interior dark plate(s) drawn right before Pass 1 in drawEnemyDetails
  const postHull = rotatedOps.slice(hullHeaderCount);
  let detailStart = 0;
  while (
    detailStart < postHull.length &&
    postHull[detailStart]!.op !== 'stroke' &&
    postHull[detailStart]!.color !== BACKING_CSS &&
    postHull[detailStart]!.color !== '#0D1015'
  ) {
    const hex = parseCssHex(postHull[detailStart]!.color);
    if (hex !== null && rgbLum(unpackHex(hex)) < 0.05) {
      detailStart += 1;
    } else {
      break;
    }
  }
  const detailOps = postHull.slice(detailStart);

  return {
    allOps: spy.ops,
    enemyOps,
    rotatedOps,
    detailOps,
    unrotatedOps,
    nanCount: spy.getNanCount(),
    saveDepth: spy.getSaveDepth(),
  };
}

function countDarkAfterBright(ops: readonly SpyDrawOp[]): number {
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

/**
 * Pure geometric matcher for 35BL Bastion low-shield V-notch triangles in rotated enemy space:
 * fill-only 3-vertex polygons strictly on the forward prow (+X) side of the enemy.
 */
function isBastionCrackTri(op: SpyDrawOp): boolean {
  if (op.op !== 'fill' || op.points.length !== 3 || op.arcs.length !== 0) {
    return false;
  }
  return op.points.every(([x]) => x > 0);
}

function extractBastionCrackTris(detailOps: readonly SpyDrawOp[]): {
  readonly backings: readonly SpyDrawOp[];
  readonly foregrounds: readonly SpyDrawOp[];
} {
  const tris = detailOps.filter(isBastionCrackTri);
  const backings = tris.filter((o) => o.color === BACKING_CSS);
  const foregrounds = tris.filter((o) => o.color !== BACKING_CSS);
  return { backings, foregrounds };
}

function triArea(pts: readonly Point2D[]): number {
  const [a, b, c] = pts as [Point2D, Point2D, Point2D];
  return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) * 0.5;
}

function toWorldPoly(op: SpyDrawOp): Point2D[] {
  const c = Math.cos(op.rot);
  const s = Math.sin(op.rot);
  return op.points.map(([x, y]) => [op.tx + x * c - y * s, op.ty + x * s + y * c]);
}

function satOverlap(polyA: readonly Point2D[], polyB: readonly Point2D[]): boolean {
  for (const poly of [polyA, polyB]) {
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const nx = -(b[1] - a[1]);
      const ny = b[0] - a[0];
      if (nx * nx + ny * ny < 1e-12) {
        continue;
      }
      let minA = Number.POSITIVE_INFINITY;
      let maxA = Number.NEGATIVE_INFINITY;
      for (const v of polyA) {
        const d = v[0] * nx + v[1] * ny;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      let minB = Number.POSITIVE_INFINITY;
      let maxB = Number.NEGATIVE_INFINITY;
      for (const v of polyB) {
        const d = v[0] * nx + v[1] * ny;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      if (maxA <= minB + 1e-5 || maxB <= minA + 1e-5) {
        return false;
      }
    }
  }
  return true;
}

function rectToPoly(x: number, y: number, w: number, h: number): Point2D[] {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}

function stripOrders(ops: readonly SpyDrawOp[]): string {
  return JSON.stringify(
    ops.map((o) => ({
      op: o.op,
      c: o.color,
      a: Number(o.alpha.toFixed(6)),
      w: Number(o.lineWidth.toFixed(4)),
      cap: o.lineCap,
      rot: Number(o.rot.toFixed(5)),
      pts: o.points.map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))]),
      arcs: o.arcs.map((a) => [
        Number(a.x.toFixed(4)),
        Number(a.y.toFixed(4)),
        Number(a.r.toFixed(4)),
        Number(a.startAngle.toFixed(4)),
        Number(a.endAngle.toFixed(4)),
      ]),
    })),
  );
}

function expectedShieldRadiusForSpecies(species: string | undefined, r: number): number {
  if (species === 'scorch-hexer') {
    return Math.max(r + 12, r * 1.85);
  }
  if (species === 'kiln-ram') {
    return Math.max(r + 12, r * 1.62);
  }
  if (species === 'flare-skitter') {
    return r + 6;
  }
  if (species === 'cinder-brood') {
    return Math.max(r + 7, r * 1.44);
  }
  return r + 5;
}

describe('Commit #64K — Canvas2D #315 35BL Non-#7 Bastion Elite <=30% Low-Shield 2-Pass Fracture Telegraph Parity', () => {
  it('1. emits strict 2-Pass (#0E1116 backing before #D99226->#FDE68A V-notches, darkAfterBright===0) across all non-#7 bastion elites, radii r=6..24, low-shield <=30%, and vertical/horizontal orientations with gapped shield arc', () => {
    expect(BASTION_ELITE_SHIELD_CRACK_RATIO).toBe(0.3);
    expect(BASTION_ELITE_SHIELD_CRACK_PULSE_HZ).toBe(1.8);

    const targets: ReadonlyArray<{
      readonly label: string;
      readonly kind: EnemyArchetype;
      readonly species?: string;
      readonly extra?: Partial<RenderEnemySnapshot>;
      readonly hasArcShield: boolean;
    }> = [
      { label: 'E6 scorch-hexer-bastion (idle)', kind: 'spitter', species: 'scorch-hexer', hasArcShield: true },
      {
        label: 'E6 scorch-hexer-bastion (approaching)',
        kind: 'spitter',
        species: 'scorch-hexer',
        extra: { y: 317.5, stopRange: 405, chargeRatio: 0 },
        hasArcShield: true,
      },
      {
        label: 'E6 scorch-hexer-bastion (charging)',
        kind: 'spitter',
        species: 'scorch-hexer',
        extra: { chargeRatio: 0.85 },
        hasArcShield: true,
      },
      { label: 'E11/E8 ash-dragger-bastion', kind: 'crawler', species: 'ash-dragger', hasArcShield: true },
      { label: '#9 ash-warder bastion', kind: 'armored', species: 'ash-warder', hasArcShield: true },
      {
        label: '#10 flare-skitter bastion (volatile red-zone)',
        kind: 'rusher',
        species: 'flare-skitter',
        extra: { y: 660, selfDestructOnAttack: true },
        hasArcShield: true,
      },
      { label: '#11 cinder-brood bastion', kind: 'splitter', species: 'cinder-brood', hasArcShield: false },
      {
        label: '#12 kiln-ram bastion (pre-boil)',
        kind: 'crawler',
        species: 'kiln-ram',
        extra: { hp: 57.5, maxHp: 100, enraged: false },
        hasArcShield: true,
      },
      {
        label: '#12 kiln-ram bastion (enraged)',
        kind: 'crawler',
        species: 'kiln-ram',
        extra: { enraged: true },
        hasArcShield: true,
      },
      { label: 'base armored bastion', kind: 'armored', species: undefined, hasArcShield: true },
      { label: 'base rusher bastion', kind: 'rusher', species: undefined, hasArcShield: true },
    ];

    for (const tc of targets) {
      for (const r of [6, 10, 14, 20, 24] as const) {
        for (const shield of [18, 9, 0.6] as const) {
          for (const flashOn of [false, true] as const) {
            const unit = makeEnemy({
              id: `r106-${tc.label}-${r}-${shield}`,
              kind: tc.kind,
              species: tc.species,
              radius: r,
              hp: 42,
              maxHp: 42,
              shield,
              maxShield: 60,
              eliteAffix: 'bastion',
              ...tc.extra,
            });
            expect(
              isBastionEliteShieldCracking({
                kind: unit.species,
                eliteAffix: unit.eliteAffix,
                shield: unit.shield,
                maxShield: unit.maxShield,
                hp: unit.hp,
                isBoss: unit.isBoss,
                archetype: unit.kind,
              }),
              `${tc.label} r=${r} sh=${shield}: SSOT predicate true`,
            ).toBe(true);

            const cap = renderEnemyCapture(unit, {
              flashEnabled: flashOn,
              flashIntensity: flashOn ? 1 : 0,
              elapsedMs: PEAK_MS,
            });
            expect(cap.nanCount, `${tc.label} r=${r}: 0 NaN calls`).toBe(0);
            expect(cap.saveDepth, `${tc.label} r=${r}: balanced save/restore`).toBe(0);

            // Full detail stream strict 2-Pass: darkAfterBright === 0
            expect(
              countDarkAfterBright(cap.detailOps),
              `${tc.label} r=${r} sh=${shield} flash=${flashOn}: full detailOps darkAfterBright === 0`,
            ).toBe(0);

            const { backings, foregrounds } = extractBastionCrackTris(cap.detailOps);
            expect(backings, `${tc.label} r=${r}: 4 Pass-1 #0E1116 backing tris`).toHaveLength(4);
            expect(foregrounds, `${tc.label} r=${r}: 4 Pass-2 crack fg tris`).toHaveLength(4);

            // Strict Pass-1 < Pass-2 ordering relative to ALL bright ops in detailOps
            const firstBrightOrder = Math.min(
              ...cap.detailOps
                .filter((o) => {
                  const hex = parseCssHex(o.color);
                  return hex !== null && rgbLum(unpackHex(hex)) >= 0.2;
                })
                .map((o) => o.order),
            );
            const maxCrackBkOrder = Math.max(...backings.map((o) => o.order));
            const minCrackFgOrder = Math.min(...foregrounds.map((o) => o.order));
            expect(maxCrackBkOrder).toBeLessThan(firstBrightOrder);
            expect(maxCrackBkOrder).toBeLessThan(minCrackFgOrder);

            // Exact colors & alpha
            const expectedFgCss = flashOn ? FLASH_CRACK_CSS : STEADY_CRACK_CSS;
            for (const bk of backings) {
              expect(bk.color).toBe(BACKING_CSS);
              expect(bk.alpha).toBeCloseTo(0.96, 6);
            }
            for (const fg of foregrounds) {
              expect(fg.color).toBe(expectedFgCss);
              expect(fg.alpha).toBeCloseTo(flashOn ? 1 : 0.96, 6);
            }

            // Mirror symmetry across y = 0 & radial containment [shieldR - 1.30, shieldR + 2.25]
            const shieldR = expectedShieldRadiusForSpecies(tc.species, r);
            const upperFg = foregrounds.filter((o) => o.points.every(([, y]) => y < 0));
            const lowerFg = foregrounds.filter((o) => o.points.every(([, y]) => y > 0));
            const upperBk = backings.filter((o) => o.points.every(([, y]) => y < 0));
            const lowerBk = backings.filter((o) => o.points.every(([, y]) => y > 0));
            expect(upperFg).toHaveLength(2);
            expect(lowerFg).toHaveLength(2);
            expect(upperBk).toHaveLength(2);
            expect(lowerBk).toHaveLength(2);

            for (const tri of [...backings, ...foregrounds]) {
              expect(triArea(tri.points), `${tc.label} r=${r}: non-degenerate tri`).toBeGreaterThan(0.2);
              for (const [vx, vy] of tri.points) {
                const dist = Math.hypot(vx, vy);
                expect(dist, `${tc.label} r=${r}: inside outer crack envelope`).toBeLessThanOrEqual(
                  shieldR + 2.25 + 1e-4,
                );
                expect(dist, `${tc.label} r=${r}: outside inner crack envelope`).toBeGreaterThanOrEqual(
                  shieldR - 1.35 - 1e-4,
                );
              }
            }

            // Backing strictly encloses foreground radially & angularly
            const bkRads = backings.flatMap((t) => t.points.map(([x, y]) => Math.hypot(x, y)));
            const fgRads = foregrounds.flatMap((t) => t.points.map(([x, y]) => Math.hypot(x, y)));
            expect(Math.min(...bkRads)).toBeLessThan(Math.min(...fgRads) - 0.5);
            expect(Math.max(...bkRads)).toBeGreaterThan(Math.max(...fgRads) + 0.5);

            // Mirror check: negating y of upperFg equals lowerFg
            const mirroredUpper = upperFg.map((o) =>
              o.points.map(([x, y]) => [Number(x.toFixed(4)), Number((-y).toFixed(4))]),
            );
            const actualLower = lowerFg.map((o) =>
              o.points.map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))]),
            );
            expect(actualLower).toEqual(mirroredUpper);

            // Bright shield arc breaks cleanly into 3 butt-capped segments around ±28° when arc-shielded
            if (tc.hasArcShield) {
              const brightShieldStroke = cap.detailOps.find(
                (o) =>
                  o.op === 'stroke' &&
                  o.arcs.length >= 1 &&
                  o.arcs.every((a) => Math.abs(a.r - shieldR) < 1e-3) &&
                  o.color !== BACKING_CSS &&
                  o.color !== '#0D1015',
              );
              expect(brightShieldStroke, `${tc.label} r=${r}: gapped bright shield arc`).toBeDefined();
              expect(brightShieldStroke!.arcs).toHaveLength(3);
              expect(brightShieldStroke!.lineCap).toBe('butt');
              // Middle segment sits strictly inside (-bkInnerAng, +bkInnerAng), never painting over ±28° crack backing
              const midArc = brightShieldStroke!.arcs[1]!;
              const crackAngMin = Math.min(
                ...lowerBk.flatMap((t) => t.points.map(([x, y]) => Math.atan2(y, x))),
              );
              const crackAngMax = Math.max(
                ...lowerBk.flatMap((t) => t.points.map(([x, y]) => Math.atan2(y, x))),
              );
              expect(midArc.endAngle).toBeLessThanOrEqual(crackAngMin + 1e-4);
              expect(brightShieldStroke!.arcs[2]!.startAngle).toBeGreaterThanOrEqual(
                crackAngMax - 1e-4,
              );
            }
          }
        }
      }
    }

    // Horizontal road orientation (vx > 0, vy = 0 -> heading = 0): cracks rotate cleanly onto +X prow
    const horizUnit = makeEnemy({
      kind: 'spitter',
      species: 'scorch-hexer',
      x: 320,
      y: 270,
      vx: 40,
      vy: 0,
      radius: 14,
      shield: 15,
      maxShield: 60,
      eliteAffix: 'bastion',
    });
    const horizCap = renderEnemyCapture(horizUnit, {
      road: { left: 0, right: 960, top: 80, bottom: 460, orientation: 'horizontal' },
      elapsedMs: PEAK_MS,
    });
    expect(horizCap.nanCount).toBe(0);
    expect(horizCap.saveDepth).toBe(0);
    expect(countDarkAfterBright(horizCap.detailOps)).toBe(0);
    const horizCracks = extractBastionCrackTris(horizCap.detailOps);
    expect(horizCracks.backings).toHaveLength(4);
    expect(horizCracks.foregrounds).toHaveLength(4);
    for (const tri of horizCracks.foregrounds) {
      expect(Math.abs(tri.rot)).toBeLessThan(1e-6);
      const worldPts = toWorldPoly(tri);
      expect(worldPts.every(([wx]) => wx > horizUnit.x + 15)).toBe(true);
    }
  });

  it('2. excludes #7 slag-aegis (zero double-draw), preserves E6 calm 60/60 shield (audit-r95 zero-regression), and fails closed on every invalid/non-finite boundary', () => {
    // A. #7 slag-aegis with bastion affix & <=30% shield MUST NOT emit 35BL Bastion V-notch tris
    for (const flashOn of [false, true] as const) {
      const aegisNoAffix = makeEnemy({
        id: 'aegis-plain',
        kind: 'armored',
        species: 'slag-aegis',
        radius: 20,
        hp: 42,
        maxHp: 42,
        shield: 30,
        maxShield: 155,
        shieldBlocksPierce: true,
        eliteAffix: undefined,
      });
      const aegisBastion = makeEnemy({
        ...aegisNoAffix,
        id: 'aegis-bastion',
        eliteAffix: 'bastion',
      });
      expect(
        isBastionEliteShieldCracking({
          kind: 'slag-aegis',
          eliteAffix: 'bastion',
          shield: 30,
          maxShield: 155,
          hp: 42,
        }),
      ).toBe(false);

      const plainCap = renderEnemyCapture(aegisNoAffix, {
        flashEnabled: flashOn,
        flashIntensity: flashOn ? 1 : 0,
        elapsedMs: PEAK_MS,
      });
      const bastionCap = renderEnemyCapture(aegisBastion, {
        flashEnabled: flashOn,
        flashIntensity: flashOn ? 1 : 0,
        elapsedMs: PEAK_MS,
      });

      expect(countDarkAfterBright(bastionCap.detailOps)).toBe(0);
      const { backings, foregrounds } = extractBastionCrackTris(bastionCap.detailOps);
      expect(backings, '#7 slag-aegis-bastion emits 0 35BL backing tris').toHaveLength(0);
      expect(foregrounds, '#7 slag-aegis-bastion emits 0 35BL fg tris').toHaveLength(0);
      // Rotated detailOps of #7 slag-aegis-bastion are 100% bit-identical to plain #7 slag-aegis!
      expect(stripOrders(bastionCap.detailOps)).toBe(stripOrders(plainCap.detailOps));
    }

    // B. E6 scorch-hexer-bastion at 60/60 (100% > 30%, matching audit-r95:806-839) & 30.01% -> 0 crack tris
    const calm60 = renderEnemyCapture(
      makeEnemy({
        kind: 'spitter',
        species: 'scorch-hexer',
        y: 317.5,
        stopRange: 405,
        chargeRatio: 0,
        shield: 60,
        maxShield: 60,
        eliteAffix: 'bastion',
      }),
      { elapsedMs: 156.25 },
    );
    expect(extractBastionCrackTris(calm60.detailOps).backings).toHaveLength(0);
    expect(extractBastionCrackTris(calm60.detailOps).foregrounds).toHaveLength(0);
    // Exact 6 Pass-1 dark backings matching audit-r95:808 (5 hexer + 1 continuous bastion arc)
    const calm60Backings = calm60.detailOps.filter(
      (o) => o.color === BACKING_CSS || o.color === '#0D1015',
    );
    expect(calm60Backings).toHaveLength(6);

    const calm3001 = renderEnemyCapture(
      makeEnemy({ shield: 18.01, maxShield: 60, eliteAffix: 'bastion' }),
      { elapsedMs: PEAK_MS },
    );
    expect(extractBastionCrackTris(calm3001.detailOps).backings).toHaveLength(0);
    expect(extractBastionCrackTris(calm3001.detailOps).foregrounds).toHaveLength(0);

    // C. Comprehensive fail-closed matrix (shield/maxShield/hp/radius/boss/affix)
    const failClosedCases: ReadonlyArray<{
      readonly label: string;
      readonly enemy: RenderEnemySnapshot;
    }> = [
      { label: 'shield=0', enemy: makeEnemy({ shield: 0, maxShield: 60 }) },
      { label: 'shield=-5', enemy: makeEnemy({ shield: -5, maxShield: 60 }) },
      { label: 'shield=NaN', enemy: makeEnemy({ shield: Number.NaN, maxShield: 60 }) },
      { label: 'shield=+Infinity', enemy: makeEnemy({ shield: Number.POSITIVE_INFINITY, maxShield: 60 }) },
      { label: 'shield=-Infinity', enemy: makeEnemy({ shield: Number.NEGATIVE_INFINITY, maxShield: 60 }) },
      { label: 'maxShield=0', enemy: makeEnemy({ shield: 10, maxShield: 0 }) },
      { label: 'maxShield=-60', enemy: makeEnemy({ shield: 10, maxShield: -60 }) },
      { label: 'maxShield=NaN', enemy: makeEnemy({ shield: 10, maxShield: Number.NaN }) },
      { label: 'maxShield=+Infinity', enemy: makeEnemy({ shield: 10, maxShield: Number.POSITIVE_INFINITY }) },
      { label: 'hp=0 (dead)', enemy: makeEnemy({ hp: 0, maxHp: 42 }) },
      { label: 'hp=-10 (dead)', enemy: makeEnemy({ hp: -10, maxHp: 42 }) },
      { label: 'hp=NaN', enemy: makeEnemy({ hp: Number.NaN, maxHp: 42 }) },
      { label: 'hp=+Infinity', enemy: makeEnemy({ hp: Number.POSITIVE_INFINITY, maxHp: 42 }) },
      { label: 'hp=-Infinity', enemy: makeEnemy({ hp: Number.NEGATIVE_INFINITY, maxHp: 42 }) },
      { label: 'radius=0', enemy: makeEnemy({ radius: 0 }) },
      { label: 'radius=-12', enemy: makeEnemy({ radius: -12 }) },
      { label: 'radius=NaN', enemy: makeEnemy({ radius: Number.NaN }) },
      { label: 'radius=+Infinity', enemy: makeEnemy({ radius: Number.POSITIVE_INFINITY }) },
      { label: 'radius=-Infinity', enemy: makeEnemy({ radius: Number.NEGATIVE_INFINITY }) },
      { label: 'isBoss=true', enemy: makeEnemy({ isBoss: true }) },
      { label: 'kind=boss', enemy: makeEnemy({ kind: 'boss', species: undefined }) },
      { label: 'affix=undefined', enemy: makeEnemy({ eliteAffix: undefined }) },
      { label: 'affix=surge', enemy: makeEnemy({ eliteAffix: 'surge' }) },
      { label: 'affix=fission', enemy: makeEnemy({ eliteAffix: 'fission' }) },
      { label: 'affix=scorch-wake', enemy: makeEnemy({ eliteAffix: 'scorch-wake' }) },
    ];

    for (const tc of failClosedCases) {
      const cap = renderEnemyCapture(tc.enemy, { elapsedMs: PEAK_MS });
      expect(cap.nanCount, `${tc.label}: 0 NaN canvas args`).toBe(0);
      expect(cap.saveDepth, `${tc.label}: balanced save/restore`).toBe(0);
      const { backings, foregrounds } = extractBastionCrackTris(cap.detailOps);
      expect(backings, `${tc.label}: 0 backing tris`).toHaveLength(0);
      expect(foregrounds, `${tc.label}: 0 fg tris`).toHaveLength(0);
    }

    // D. Non-finite / negative flashIntensity fails closed to exact Flash-OFF steady #D99226 (no cache poisoning)
    const crackingUnit = makeEnemy({ shield: 15, maxShield: 60 });
    const offBaseline = renderEnemyCapture(crackingUnit, {
      flashEnabled: false,
      flashIntensity: 0,
      elapsedMs: PEAK_MS,
    });
    const sharedRenderer = new CanvasRenderer();
    for (const badFlash of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -0.5,
    ] as const) {
      const cap = renderEnemyCapture(crackingUnit, {
        flashEnabled: true,
        flashIntensity: badFlash,
        elapsedMs: PEAK_MS,
        renderer: sharedRenderer,
      });
      expect(cap.nanCount, `flashIntensity=${String(badFlash)}: 0 NaN calls`).toBe(0);
      expect(cap.saveDepth, `flashIntensity=${String(badFlash)}: balanced save/restore`).toBe(0);
      const { foregrounds } = extractBastionCrackTris(cap.detailOps);
      expect(foregrounds).toHaveLength(4);
      expect(foregrounds[0]!.color).toBe(STEADY_CRACK_CSS);
      expect(stripOrders(cap.detailOps)).toBe(stripOrders(offBaseline.detailOps));
    }
    // Subsequent valid Flash=100% frame on same renderer recovers cleanly to #FDE68A
    const recovered = renderEnemyCapture(crackingUnit, {
      flashEnabled: true,
      flashIntensity: 1,
      elapsedMs: PEAK_MS,
      renderer: sharedRenderer,
    });
    expect(extractBastionCrackTris(recovered.detailOps).foregrounds[0]!.color).toBe(
      FLASH_CRACK_CSS,
    );

    // E. Non-finite elapsedMs falls back cleanly to t=0 with 0 NaN calls
    const t0Cap = renderEnemyCapture(crackingUnit, { elapsedMs: 0 });
    for (const badTime of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ] as const) {
      const cap = renderEnemyCapture(crackingUnit, { elapsedMs: badTime });
      expect(cap.nanCount, `elapsedMs=${String(badTime)}: 0 NaN calls`).toBe(0);
      expect(stripOrders(cap.detailOps)).toBe(stripOrders(t0Cap.detailOps));
    }
  });

  it('3. achieves 0.00px 2D SAT overlap against HP/Shield micro-bars, bilateral bastion affix pauldrons, hulls, hexer prongs/charge/sight-pip, flare-skitter red-zone arc, kiln-ram plow, and cinder-brood prow across r=10..20', () => {
    const speciesCases: ReadonlyArray<{
      readonly label: string;
      readonly kind: EnemyArchetype;
      readonly species: string;
      readonly extra?: Partial<RenderEnemySnapshot>;
    }> = [
      {
        label: 'E6 scorch-hexer-bastion (approaching)',
        kind: 'spitter',
        species: 'scorch-hexer',
        extra: { y: 317.5, stopRange: 405, chargeRatio: 0 },
      },
      {
        label: 'E6 scorch-hexer-bastion (charging)',
        kind: 'spitter',
        species: 'scorch-hexer',
        extra: { chargeRatio: 0.85 },
      },
      { label: 'E11/E8 ash-dragger-bastion', kind: 'crawler', species: 'ash-dragger' },
      { label: '#9 ash-warder bastion', kind: 'armored', species: 'ash-warder' },
      {
        label: '#10 flare-skitter bastion (volatile y=660)',
        kind: 'rusher',
        species: 'flare-skitter',
        extra: { y: 660, selfDestructOnAttack: true },
      },
      { label: '#11 cinder-brood bastion', kind: 'splitter', species: 'cinder-brood' },
      {
        label: '#12 kiln-ram bastion (enraged)',
        kind: 'crawler',
        species: 'kiln-ram',
        extra: { enraged: true },
      },
    ];

    for (const sc of speciesCases) {
      for (const r of [10, 12, 14, 16, 18, 20] as const) {
        const unit = makeEnemy({
          id: `sat-${sc.species}-${r}`,
          kind: sc.kind,
          species: sc.species,
          radius: r,
          hp: 28,
          maxHp: 42,
          shield: 15,
          maxShield: 60,
          eliteAffix: 'bastion',
          ...sc.extra,
        });

        const noBar = renderEnemyCapture(unit, { showEnemyBars: false, elapsedMs: PEAK_MS });
        const withBar = renderEnemyCapture(unit, { showEnemyBars: true, elapsedMs: PEAK_MS });

        const { backings, foregrounds } = extractBastionCrackTris(noBar.detailOps);
        expect(backings).toHaveLength(4);
        expect(foregrounds).toHaveLength(4);
        const crackPolys = [...backings, ...foregrounds].map(toWorldPoly);

        // 1. Zero overlap against HP & Shield micro-bars
        const barOps = withBar.enemyOps
          .slice(noBar.enemyOps.length)
          .filter((o) => o.op === 'fillRect' && o.rect !== undefined);
        expect(barOps.length, `${sc.label} r=${r}: HP+Shield micro-bar rects`).toBeGreaterThanOrEqual(4);
        for (const barOp of barOps) {
          const [bx, by, bw, bh] = barOp.rect!;
          const barPoly = rectToPoly(barOp.tx + bx, barOp.ty + by, bw, bh);
          for (const cp of crackPolys) {
            expect(satOverlap(cp, barPoly), `${sc.label} r=${r}: crack clears HP/shield bar`).toBe(false);
          }
        }

        // 2. Zero overlap against bilateral bastion affix pauldrons (unrotated fill quads)
        const affixPolys = noBar.unrotatedOps
          .filter((o) => o.op === 'fill' && o.points.length >= 3)
          .map(toWorldPoly);
        expect(affixPolys.length, `${sc.label} r=${r}: bilateral bastion pauldron quads`).toBeGreaterThanOrEqual(6);
        for (const ap of affixPolys) {
          for (const cp of crackPolys) {
            expect(
              satOverlap(cp, ap),
              `${sc.label} r=${r}: crack clears bilateral bastion affix pauldrons`,
            ).toBe(false);
          }
        }

        // 3. Zero overlap against own hull polygon (decomposed as fan triangles from center)
        const hullOp = noBar.rotatedOps[0]!;
        expect(hullOp.points.length).toBeGreaterThanOrEqual(6);
        const hullWorld = toWorldPoly(hullOp);
        const centerPt: Point2D = [unit.x, unit.y];
        for (let i = 0; i < hullWorld.length; i += 1) {
          const hullTri: Point2D[] = [
            centerPt,
            hullWorld[i]!,
            hullWorld[(i + 1) % hullWorld.length]!,
          ];
          for (const cp of crackPolys) {
            expect(
              satOverlap(cp, hullTri),
              `${sc.label} r=${r}: crack clears hull edge ${i}`,
            ).toBe(false);
          }
        }

        // 4. Zero overlap against #8 scorch-hexer approach sight-pip diamond or pre-fire charge ring
        if (sc.species === 'scorch-hexer') {
          for (const op of noBar.detailOps) {
            if (op.op === 'fill' && op.points.length === 4) {
              const pipPoly = toWorldPoly(op);
              for (const cp of crackPolys) {
                expect(satOverlap(cp, pipPoly), `${sc.label} r=${r}: crack clears sight-pip`).toBe(
                  false,
                );
              }
            }
          }
        }

        // 5. Zero overlap against #10 flare-skitter red-zone near-detonation lower-prow arc
        if (sc.species === 'flare-skitter') {
          const pounceArc = noBar.unrotatedOps.find(
            (o) => o.op === 'stroke' && o.arcs.length === 1 && o.color === '#0D1015',
          );
          expect(pounceArc, `${sc.label} r=${r}: flare-skitter red-zone pounce arc`).toBeDefined();
          const pounceInnerR = pounceArc!.arcs[0]!.r - pounceArc!.lineWidth * 0.5;
          for (const cp of crackPolys) {
            for (const [wx, wy] of cp) {
              expect(
                Math.hypot(wx - unit.x, wy - unit.y),
                `${sc.label} r=${r}: crack strictly inside flare-skitter pounce arc`,
              ).toBeLessThan(pounceInnerR - 0.2);
            }
          }
        }

        // 6. Zero overlap against #11 cinder-brood violet carapace prow polyline
        if (sc.species === 'cinder-brood') {
          const prowOuterR = Math.hypot(r * 1.06, r * 0.62) + 1.3;
          for (const cp of crackPolys) {
            for (const [wx, wy] of cp) {
              expect(
                Math.hypot(wx - unit.x, wy - unit.y),
                `${sc.label} r=${r}: crack clears cinder-brood violet carapace prow`,
              ).toBeGreaterThan(prowOuterR);
            }
          }
        }
      }
    }
  });

  it('4. satisfies 101-step (0%..100%) float & 8-bit monotonicity, WCAG >= 6.0:1 (>= 3.05:1) across 8 surfaces, zero 0%->1% cliff, anti-strobe |ΔL| < 0.08, 8-phase 1.8Hz non-shrinking pulse, and 0Hz freeze under reducedMotion (dual path) & Flash-OFF', () => {
    const surfaces = buildAuditSurfaces();
    const bkRgb = unpackHex(BACKING_HEX);
    const target = makeEnemy({
      kind: 'spitter',
      species: 'scorch-hexer',
      radius: 14,
      hp: 42,
      maxHp: 42,
      shield: 15,
      maxShield: 60,
      eliteAffix: 'bastion',
    });

    // A. 101-step (0%..100%) monotonicity + WCAG >= 6.0:1 (float & 8-bit) at peak & trough
    for (const phase of [
      { label: 'peak', elapsedMs: PEAK_MS },
      { label: 'trough', elapsedMs: TROUGH_MS },
    ] as const) {
      const prevLumF = new Array<number>(surfaces.length).fill(-1);
      const prevLum8 = new Array<number>(surfaces.length).fill(-1);
      let prevFgArea = -1;
      let lum0 = 0;
      let lum1 = 0;
      let fgAlpha0 = 0;
      let fgAlpha1 = 0;
      let bkAlpha0 = 0;
      let bkAlpha1 = 0;

      for (let step = 0; step <= 100; step += 1) {
        const intensity = step / 100;
        const cap = renderEnemyCapture(target, {
          flashEnabled: step > 0,
          flashIntensity: intensity,
          elapsedMs: phase.elapsedMs,
        });
        const { backings, foregrounds } = extractBastionCrackTris(cap.detailOps);
        expect(backings).toHaveLength(4);
        expect(foregrounds).toHaveLength(4);

        const bkOp = backings[0]!;
        const fgOp = foregrounds[0]!;
        const fgHex = parseCssHex(fgOp.color);
        expect(fgHex).not.toBeNull();
        const fgRgb = unpackHex(fgHex!);

        if (step === 0) {
          expect(rgbLum(fgRgb), 'Flash-OFF raw lum <= 0.55').toBeLessThanOrEqual(0.55);
          bkAlpha0 = bkOp.alpha;
          fgAlpha0 = fgOp.alpha;
        } else if (step === 1) {
          bkAlpha1 = bkOp.alpha;
          fgAlpha1 = fgOp.alpha;
        }

        const fgArea = foregrounds.reduce((sum, t) => sum + triArea(t.points), 0);
        if (step > 0) {
          expect(fgArea, `${phase.label} step ${step}% fgArea monotonic`).toBeGreaterThanOrEqual(
            prevFgArea - 1e-12,
          );
        }
        prevFgArea = fgArea;

        for (let s = 0; s < surfaces.length; s += 1) {
          const surf = surfaces[s]!;
          const effBgF = surf.pureBacking ? bkRgb : blendFloat(bkRgb, bkOp.alpha, surf.f);
          const effBg8 = surf.pureBacking ? bkRgb : blend8Bit(bkRgb, bkOp.alpha, surf.b8);
          const lF = rgbLum(blendFloat(fgRgb, fgOp.alpha, effBgF));
          const l8 = rgbLum(blend8Bit(fgRgb, fgOp.alpha, effBg8));
          const crF = contrastRatio(lF, rgbLum(effBgF));
          const cr8 = contrastRatio(l8, rgbLum(effBg8));

          expect(crF, `${phase.label} step ${step}% ${surf.label} float CR`).toBeGreaterThanOrEqual(
            MIN_WCAG_CR,
          );
          expect(cr8, `${phase.label} step ${step}% ${surf.label} 8-bit CR`).toBeGreaterThanOrEqual(
            MIN_WCAG_CR,
          );
          expect(
            crF,
            `${phase.label} step ${step}% ${surf.label} 35BL target float CR >= 6.0`,
          ).toBeGreaterThanOrEqual(TARGET_35BL_WCAG_CR);
          expect(
            cr8,
            `${phase.label} step ${step}% ${surf.label} 35BL target 8-bit CR >= 6.0`,
          ).toBeGreaterThanOrEqual(TARGET_35BL_WCAG_CR);

          if (surf.pureBacking) {
            if (step === 0) lum0 = lF;
            if (step === 1) lum1 = lF;
          }
          if (step > 0) {
            expect(
              lF,
              `${phase.label} step ${step}% ${surf.label} float lum monotonic`,
            ).toBeGreaterThanOrEqual(prevLumF[s]! - 1e-12);
            expect(
              l8,
              `${phase.label} step ${step}% ${surf.label} 8-bit lum monotonic`,
            ).toBeGreaterThanOrEqual(prevLum8[s]! - 1e-12);
          }
          prevLumF[s] = lF;
          prevLum8[s] = l8;
        }
      }

      expect(lum1 - lum0, `${phase.label} smooth 0%->1% lum ramp`).toBeGreaterThanOrEqual(0);
      expect(lum1 - lum0, `${phase.label} zero 0%->1% lum cliff`).toBeLessThan(0.01);
      expect(Math.abs(bkAlpha1 - bkAlpha0), `${phase.label} smooth 0%->1% backAlpha`).toBeLessThan(0.005);
      expect(Math.abs(fgAlpha1 - fgAlpha0), `${phase.label} smooth 0%->1% fgAlpha`).toBeLessThan(0.005);
    }

    // B. Anti-strobe |ΔL(peak) - L(trough)| < 0.08 at Flash=100% across all 8 surfaces
    const peak100 = extractBastionCrackTris(
      renderEnemyCapture(target, { flashEnabled: true, flashIntensity: 1, elapsedMs: PEAK_MS })
        .detailOps,
    );
    const trough100 = extractBastionCrackTris(
      renderEnemyCapture(target, { flashEnabled: true, flashIntensity: 1, elapsedMs: TROUGH_MS })
        .detailOps,
    );
    const fgRgb100 = unpackHex(parseCssHex(peak100.foregrounds[0]!.color)!);
    for (const surf of surfaces) {
      const effBg = surf.pureBacking
        ? bkRgb
        : blendFloat(bkRgb, peak100.backings[0]!.alpha, surf.f);
      const lPeak = rgbLum(blendFloat(fgRgb100, peak100.foregrounds[0]!.alpha, effBg));
      const lTrough = rgbLum(blendFloat(fgRgb100, trough100.foregrounds[0]!.alpha, effBg));
      expect(Math.abs(lPeak - lTrough), `anti-strobe |ΔL| over ${surf.label}`).toBeLessThan(0.08);
    }

    // C. 8-phase monotonic non-shrinking 1.8Hz pulse + 0Hz freeze under RM (dual path) & Flash-OFF
    const eightPhases = Array.from({ length: 8 }, (_, k) => (k * PERIOD_MS) / 8);
    const offRefCap = renderEnemyCapture(target, {
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
      elapsedMs: 0,
    });
    const offRefStr = stripOrders(offRefCap.detailOps);
    const baselineFgArea = extractBastionCrackTris(offRefCap.detailOps).foregrounds.reduce(
      (sum, t) => sum + triArea(t.points),
      0,
    );

    const rmPipeRefStr = stripOrders(
      renderEnemyCapture(target, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
        elapsedMs: 0,
      }).detailOps,
    );

    const pulseSamples: Array<{ readonly pulse01: number; readonly fgArea: number; readonly alpha: number }> = [];
    for (const tMs of eightPhases) {
      expect(
        stripOrders(
          renderEnemyCapture(target, {
            flashEnabled: false,
            flashIntensity: 0,
            reducedMotion: false,
            elapsedMs: tMs,
          }).detailOps,
        ),
        `Flash-OFF 0Hz static @t=${tMs}`,
      ).toBe(offRefStr);

      expect(
        stripOrders(
          renderEnemyCapture(target, {
            flashEnabled: true,
            flashIntensity: 1,
            reducedMotion: true,
            elapsedMs: tMs,
          }).detailOps,
        ),
        `pipeline.accessibility.reducedMotion 0Hz static @t=${tMs}`,
      ).toBe(rmPipeRefStr);

      expect(
        stripOrders(
          renderEnemyCapture(target, {
            flashEnabled: true,
            flashIntensity: 1,
            reducedMotion: false,
            optionsReducedMotion: true,
            elapsedMs: tMs,
          }).detailOps,
        ),
        `options.reducedMotion 0Hz static @t=${tMs}`,
      ).toBe(rmPipeRefStr);

      const activeCap = renderEnemyCapture(target, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
        elapsedMs: tMs,
      });
      const { foregrounds } = extractBastionCrackTris(activeCap.detailOps);
      const fgArea = foregrounds.reduce((sum, t) => sum + triArea(t.points), 0);
      expect(fgArea, `non-shrinking fgArea @t=${tMs}`).toBeGreaterThanOrEqual(baselineFgArea - 1e-9);
      const pulse01 =
        0.5 + 0.5 * Math.sin(tMs * 0.001 * Math.PI * 2 * BASTION_ELITE_SHIELD_CRACK_PULSE_HZ);
      pulseSamples.push({ pulse01, fgArea, alpha: foregrounds[0]!.alpha });
    }

    const sorted = [...pulseSamples].sort((a, b) => a.pulse01 - b.pulse01);
    for (let i = 1; i < sorted.length; i += 1) {
      expect(sorted[i]!.fgArea).toBeGreaterThanOrEqual(sorted[i - 1]!.fgArea - 1e-9);
      expect(sorted[i]!.alpha).toBeGreaterThanOrEqual(sorted[i - 1]!.alpha - 1e-9);
    }
    expect(sorted[sorted.length - 1]!.fgArea).toBeGreaterThan(sorted[0]!.fgArea * 1.15);
  });

  it('5. reuses SSOT ashlingVisuals exports with zero-GC module scratches and passes end-to-end simAdapter -> CanvasRenderer flow', () => {
    const rendererSrc = readFileSync(
      resolve(process.cwd(), 'src/render/canvasRenderer.ts'),
      'utf8',
    );
    expect(rendererSrc).toContain('isBastionEliteShieldCracking');
    expect(rendererSrc).toContain('BASTION_ELITE_SHIELD_CRACK_PULSE_HZ');
    expect(rendererSrc).toContain('BASTION_ELITE_SHIELD_CRACK_STEADY_HEX');
    expect(rendererSrc).toContain('BASTION_ELITE_SHIELD_CRACK_FLASH_HEX');
    expect(rendererSrc).toContain('BASTION_ELITE_SHIELD_CRACK_SCRATCH');
    expect(rendererSrc).toContain('BASTION_CRACK_GEOM_SCRATCH');

    // End-to-end sim -> adaptSimStateToRenderSnapshot -> CanvasRenderer.render
    const sim = createSimState(10650, { totalTides: 20, enableUpgrades: false });
    const makeLiveBastion = (
      id: number,
      species: 'scorch-hexer' | 'ash-dragger' | 'slag-aegis',
      x: number,
      shieldFrac: number,
    ): Asher => {
      const spec = applyEliteAffixToSpec(makeDataAsherSpec(species, 1), 'bastion', 14);
      return {
        id,
        kind: species,
        archetype: spec.archetype,
        name: spec.name,
        x,
        y: 360,
        vx: 0,
        vy: spec.speed,
        speed: spec.speed,
        radius: spec.radius,
        hp: spec.maxHp,
        maxHp: spec.maxHp,
        armor: spec.armor,
        shield: spec.maxShield * shieldFrac,
        maxShield: spec.maxShield,
        hardness: spec.hardness ?? 0.3,
        kbResist: spec.kbResist ?? 0.1,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        formIndex: 0,
        hitFlashMs: 0,
        isBoss: false,
        eliteAffix: 'bastion' as AshlingEliteAffixId,
      };
    };

    sim.ashers = [
      makeLiveBastion(1, 'scorch-hexer', 180, 0.25), // cracking E6
      makeLiveBastion(2, 'ash-dragger', 270, 0.2), // cracking E11/E8
      makeLiveBastion(3, 'scorch-hexer', 360, 0.8), // calm E6 (>30%)
      makeLiveBastion(4, 'slag-aegis', 450, 0.2), // #7 E2 (excluded from 35BL)
    ];

    const snap = adaptSimStateToRenderSnapshot(sim);
    const spy = createCanvasSpy();
    const pipe = new FeedbackPipeline({
      seed: 10651,
      accessibility: {
        ...DEFAULT_ACCESSIBILITY,
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
      },
    });
    const renderer = new CanvasRenderer();
    renderer.render(spy.ctx, { ...snap, elapsedMs: PEAK_MS }, pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: true,
    });
    expect(spy.getNanCount()).toBe(0);
    expect(spy.getSaveDepth()).toBe(0);

    const crackTrisForX = (cx: number) =>
      spy.ops.filter(
        (o) =>
          Math.abs(o.tx - cx) < 1e-3 &&
          Math.abs(o.ty - 360) < 1e-3 &&
          Math.abs(o.rot - Math.PI / 2) < 1e-3 &&
          isBastionCrackTri(o),
      );
    expect(crackTrisForX(180), 'live E6 cracking -> 8 tris (4 bk + 4 fg)').toHaveLength(8);
    expect(crackTrisForX(270), 'live E11/E8 cracking -> 8 tris (4 bk + 4 fg)').toHaveLength(8);
    expect(crackTrisForX(360), 'live E6 calm 80% -> 0 tris').toHaveLength(0);
    expect(crackTrisForX(450), 'live #7 E2 excluded -> 0 35BL tris').toHaveLength(0);

    // Sustained 120-frame (60Hz) multi-bastion loop stability check
    for (let frame = 0; frame < 120; frame += 1) {
      spy.clear();
      renderer.render(spy.ctx, { ...snap, tick: frame + 1, elapsedMs: frame * 16.6667 }, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: true,
        dtMs: 16.6667,
      });
      expect(spy.getNanCount()).toBe(0);
      expect(spy.getSaveDepth()).toBe(0);
      expect(crackTrisForX(180)).toHaveLength(8);
      expect(crackTrisForX(270)).toHaveLength(8);
      expect(crackTrisForX(360)).toHaveLength(0);
      expect(crackTrisForX(450)).toHaveLength(0);
    }
  });
});
