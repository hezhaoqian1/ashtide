import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
  SURGE_ELITE_RUSH_FLASH_HEX,
  SURGE_ELITE_RUSH_MIN_Y,
  SURGE_ELITE_RUSH_PULSE_HZ,
  SURGE_ELITE_RUSH_STEADY_HEX,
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

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect' | 'strokeText' | 'fillText';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
  readonly inRotatedFrame: boolean;
  readonly points: readonly Point2D[];
  readonly text?: string;
}

const AFFIX_BACKING_CSS = '#0D1015';
const AFFIX_BACKING_HEX = 0x0d1015;
const AFFIX_BACKING_ALPHA = 0.84;
const LEGACY_WAKE_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const RETICLE_SIGHT_CSS = PALETTE.turret.sight.toUpperCase();
const SURGE_FLASH_CSS = hexToCss(SURGE_ELITE_RUSH_FLASH_HEX);
const SURGE_STEADY_CSS = hexToCss(SURGE_ELITE_RUSH_STEADY_HEX);
const PEAK_MS = (1000 / SURGE_ELITE_RUSH_PULSE_HZ) * 0.25; // 125ms

const VERTICAL_ROAD: RenderRoadBounds = {
  left: 60,
  right: 480,
  top: 0,
  bottom: 840,
  orientation: 'vertical',
};

const HORIZONTAL_ROAD: RenderRoadBounds = {
  left: 100,
  right: 860,
  top: 20,
  bottom: 520,
  orientation: 'horizontal',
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
  readonly ops: SpyOp[];
  readonly getNanCount: () => number;
  readonly getSaveDepth: () => number;
} {
  const ops: SpyOp[] = [];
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
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        inRotatedFrame: st.inRotatedFrame,
        points: curPts.slice(),
      });
    },
    stroke(): void {
      ops.push({
        order: seq++,
        op: 'stroke',
        color: st.strokeStyle.toUpperCase(),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        inRotatedFrame: st.inRotatedFrame,
        points: curPts.slice(),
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
      });
    },
    strokeRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    clearRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    strokeText(text: string, x: number, y: number): void {
      checkFinite(x, y);
      ops.push({
        order: seq++,
        op: 'strokeText',
        color: st.strokeStyle.toUpperCase(),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        inRotatedFrame: st.inRotatedFrame,
        points: [[x, y]],
        text,
      });
    },
    fillText(text: string, x: number, y: number): void {
      checkFinite(x, y);
      ops.push({
        order: seq++,
        op: 'fillText',
        color: st.fillStyle.toUpperCase(),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        inRotatedFrame: st.inRotatedFrame,
        points: [[x, y]],
        text,
      });
    },
    measureText(text: string): { width: number } {
      return { width: text.length * 7 };
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    getNanCount: () => nanCount,
    getSaveDepth: () => stack.length,
  };
}

function makeA11y(flashIntensity = 1): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: flashIntensity > 0,
    flashIntensity,
    shakeEnabled: false,
    shakeIntensity: 0,
    reducedMotion: false,
  };
}

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'e-r109',
    kind: 'armored',
    species: 'ash-warder',
    x: 270,
    y: 400,
    vx: 0,
    vy: 60,
    radius: 16,
    hp: 90,
    maxHp: 120,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    hardness: 0.3,
    ...overrides,
  };
}

function makeWorldSnapshot(
  enemies: readonly RenderEnemySnapshot[],
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  const road = overrides.road ?? VERTICAL_ROAD;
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
    kills: 40,
    defenseLineY: isHorizontal ? 540 : 840,
    turret: {
      x: isHorizontal ? 880 : 270,
      y: isHorizontal ? 270 : 880,
      aimAngle: isHorizontal ? Math.PI : -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 15,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies,
    projectiles: [],
    ...overrides,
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

function extractAffixDelta(
  enemy: RenderEnemySnapshot,
  opts: { readonly road?: RenderRoadBounds; readonly flashIntensity?: number; readonly elapsedMs?: number } = {},
): {
  readonly affixOps: readonly SpyOp[];
  readonly baseOps: readonly SpyOp[];
  readonly saveDepth: number;
  readonly nanCount: number;
} {
  const flashIntensity = opts.flashIntensity ?? 1;
  const renderOne = (unit: RenderEnemySnapshot) => {
    const spy = createCanvasSpy();
    const pipe = new FeedbackPipeline({
      seed: 10901,
      accessibility: makeA11y(flashIntensity),
    });
    new CanvasRenderer().render(
      spy.ctx,
      makeWorldSnapshot([unit], {
        elapsedMs: opts.elapsedMs ?? PEAK_MS,
        ...(opts.road !== undefined ? { road: opts.road } : {}),
      }),
      pipe,
      { showAimReticle: false, showMinimalHud: false, showEnemyBars: false },
    );
    const ex = Number.isFinite(unit.x) ? unit.x : 0;
    const ey = Number.isFinite(unit.y) ? unit.y : 0;
    const enemyOps = spy.ops.filter(
      (op) => Math.abs(op.tx - ex) < 1e-3 && Math.abs(op.ty - ey) < 1e-3,
    );
    return { enemyOps, saveDepth: spy.getSaveDepth(), nanCount: spy.getNanCount() };
  };

  const base = renderOne({ ...enemy, eliteAffix: undefined });
  const full = renderOne(enemy);
  expect(base.saveDepth).toBe(0);
  expect(full.saveDepth).toBe(0);
  if (Number.isFinite(enemy.x) && Number.isFinite(enemy.y) && Number.isFinite(enemy.radius)) {
    expect(base.nanCount).toBe(0);
    expect(full.nanCount).toBe(0);
  }
  return {
    affixOps: full.enemyOps.slice(base.enemyOps.length),
    baseOps: base.enemyOps,
    saveDepth: full.saveDepth,
    nanCount: full.nanCount,
  };
}

function classifySurgeAffix(
  affixOps: readonly SpyOp[],
  radius: number,
): {
  readonly calmBackings: readonly SpyOp[];
  readonly calmFgs: readonly SpyOp[];
  readonly wakeBackings: readonly SpyOp[];
  readonly wakeFgs: readonly SpyOp[];
  readonly darkAfterBright: number;
} {
  const r = Math.max(6, Number.isFinite(radius) ? radius : 18);
  const outboardThreshold = r * 1.68 + 8;
  const fills = affixOps.filter((o) => o.op === 'fill' && !o.inRotatedFrame);

  const calmBackings = fills.filter(
    (o) =>
      o.points.length === 4 &&
      o.color === AFFIX_BACKING_CSS &&
      o.points.every((p) => Math.abs(p[0]) < outboardThreshold),
  );
  const calmFgs = fills.filter(
    (o) =>
      o.points.length === 4 &&
      o.color !== AFFIX_BACKING_CSS &&
      o.points.every((p) => Math.abs(p[0]) < outboardThreshold),
  );
  const wakeBackings = fills.filter(
    (o) =>
      o.points.length === 4 &&
      o.color === AFFIX_BACKING_CSS &&
      o.points.every((p) => Math.abs(p[0]) > outboardThreshold),
  );
  const wakeFgs = fills.filter(
    (o) =>
      o.points.length === 4 &&
      isSurgeRushFgColor(o.color) &&
      o.points.every((p) => Math.abs(p[0]) > outboardThreshold),
  );

  let seenBright = false;
  let darkAfterBright = 0;
  for (const op of fills) {
    const isDark = op.color === AFFIX_BACKING_CSS || op.color === LEGACY_WAKE_BACKING_CSS;
    if (isDark) {
      if (seenBright) {
        darkAfterBright += 1;
      }
    } else {
      seenBright = true;
    }
  }

  return { calmBackings, calmFgs, wakeBackings, wakeFgs, darkAfterBright };
}

function toWorldPoint(op: SpyOp, pt: Point2D): Point2D {
  const c = Math.cos(op.rot);
  const s = Math.sin(op.rot);
  return [op.tx + pt[0] * c - pt[1] * s, op.ty + pt[0] * s + pt[1] * c];
}

// ===========================================================================
// 1. Surge Wake Dark Backing Unification (#0D1015 @ 0.84 for audit-r62 parity)
// ===========================================================================

describe('R109-1: Surge wake Pass-1 dark backing shares CANVAS_DARK_BACKING_COLOR (#0D1015 @ 0.84)', () => {
  it('emits unified #0D1015 @ 0.84 for ALL Pass-1 surge backings (4 calm quads + 2 outboard wake chevron quads), 0 #0E1116 ops, 0 3-vertex tris (audit-r105 safe), darkAfterBright===0, and WCAG AA CR >= 4.92:1 over #FFFDF7', () => {
    const enemy = makeEnemy({ radius: 16, y: 400, vy: 60, eliteAffix: 'surge' });

    for (const flashIntensity of [0, 0.5, 1] as const) {
      const { affixOps } = extractAffixDelta(enemy, { flashIntensity, elapsedMs: PEAK_MS });
      const { calmBackings, calmFgs, wakeBackings, wakeFgs, darkAfterBright } = classifySurgeAffix(
        affixOps,
        enemy.radius,
      );

      expect(darkAfterBright, `flash=${flashIntensity}: strict 2-Pass ordering`).toBe(0);
      expect(calmBackings, `flash=${flashIntensity}: 4 calm backings`).toHaveLength(4);
      expect(calmFgs, `flash=${flashIntensity}: 4 calm fgs`).toHaveLength(4);
      expect(wakeBackings, `flash=${flashIntensity}: 2 unified #0D1015 wake backing chevron quads`).toHaveLength(2);
      expect(wakeFgs, `flash=${flashIntensity}: 2 wake fg chevron quads`).toHaveLength(2);
      expect(
        affixOps.filter((o) => o.points.length === 3),
        `flash=${flashIntensity}: 0 3-vertex tris in surge affix (preserves audit-r105 fission-split non-fission surge guard)`,
      ).toHaveLength(0);

      // Zero #0E1116 ops in surge affix layer (audit-r62 expects strictly #0D1015 @ 0.84 in Pass 1)
      expect(
        affixOps.filter((o) => o.color === LEGACY_WAKE_BACKING_CSS),
        `flash=${flashIntensity}: zero legacy #0E1116 wake backing ops`,
      ).toHaveLength(0);

      for (const bk of [...calmBackings, ...wakeBackings]) {
        expect(bk.color).toBe(AFFIX_BACKING_CSS);
        expect(bk.alpha).toBeCloseTo(AFFIX_BACKING_ALPHA, 5);
      }

      const lastBkOrder = Math.max(...calmBackings.map((o) => o.order), ...wakeBackings.map((o) => o.order));
      const firstFgOrder = Math.min(...calmFgs.map((o) => o.order), ...wakeFgs.map((o) => o.order));
      expect(lastBkOrder).toBeLessThan(firstFgOrder);

      // Exact WCAG CR check over worst-case #FFFDF7 hit-flash, #BC8025 hazard, and 2x WarderON
      const bkRgb = unpackHex(AFFIX_BACKING_HEX);
      const fgOp = wakeFgs[0]!;
      const fgRgb = unpackHex(parseCssHex(fgOp.color)!);
      if (flashIntensity === 0) {
        expect(fgOp.color).toBe(SURGE_STEADY_CSS);
      } else if (flashIntensity === 1) {
        expect(fgOp.color).toBe(SURGE_FLASH_CSS);
      }

      const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
      let warderBg = unpackHex(0x4e5460);
      for (let i = 0; i < 2; i += 1) {
        warderBg = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, warderBg);
      }

      for (const surf of [
        { label: '#FFFDF7(hit-flash)', rgb: unpackHex(0xfffdf7), minCr: 4.92 },
        { label: '#BC8025(hazard)', rgb: unpackHex(0xbc8025), minCr: 6.31 },
        { label: '#4E5460+2xWarderON', rgb: warderBg, minCr: 6.33 },
      ] as const) {
        const effBgF = blendFloat(bkRgb, AFFIX_BACKING_ALPHA, surf.rgb);
        const effBg8 = blend8Bit(bkRgb, AFFIX_BACKING_ALPHA, surf.rgb);
        const outF = blendFloat(fgRgb, fgOp.alpha, effBgF);
        const out8 = blend8Bit(fgRgb, fgOp.alpha, effBg8);
        const crF = contrastRatio(rgbLum(outF), rgbLum(effBgF));
        const cr8 = contrastRatio(rgbLum(out8), rgbLum(effBg8));
        expect(crF, `flash=${flashIntensity} ${surf.label} float CR`).toBeGreaterThanOrEqual(surf.minCr);
        expect(cr8, `flash=${flashIntensity} ${surf.label} 8-bit CR`).toBeGreaterThanOrEqual(surf.minCr);
        expect(crF).toBeGreaterThanOrEqual(3.05);
      }
    }
  });
});

// ===========================================================================
// 2. [R109-P1-3b] drawAimReticle Strictly Precedes drawDamageNumbers
// ===========================================================================

describe('R109-P1-3b: drawAimReticle renders strictly BEFORE drawDamageNumbers', () => {
  it('paints aim reticle crosshair strictly before crit impact X-slashes and all damage number text ops in both vertical and horizontal roads', () => {
    for (const road of [VERTICAL_ROAD, HORIZONTAL_ROAD] as const) {
      const snap = makeWorldSnapshot([], { road });
      const pipe = new FeedbackPipeline({
        seed: 10920,
        accessibility: makeA11y(1),
      });

      // Compute exact aim reticle world center so damage numbers overlap the crosshair directly
      const maxSightLength = Math.hypot(snap.width, snap.height);
      const dist = Math.min(280, maxSightLength * 0.42);
      const rx = snap.turret.x + Math.cos(snap.turret.aimAngle) * dist;
      const ry = snap.turret.y + Math.sin(snap.turret.aimAngle) * dist;

      pipe.damageNumbers.spawn({
        x: rx,
        y: ry,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
      });
      pipe.damageNumbers.spawn({
        x: rx + 18,
        y: ry + 4,
        damage: 19,
        isCrit: false,
        armorMitigated: true,
      });
      pipe.damageNumbers.spawn({
        x: rx - 14,
        y: ry - 6,
        damage: 185,
        isCrit: true,
        armorMitigated: false,
      });

      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, snap, pipe, {
        showAimReticle: true,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 16,
      });

      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCount()).toBe(0);

      // Reticle emits exactly 2 stroke passes (dark backing + sight highlight), each with 8 crosshair vertices around (rx, ry)
      const reticleOps = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.points.length === 8 &&
          (op.color === LEGACY_WAKE_BACKING_CSS || op.color === RETICLE_SIGHT_CSS) &&
          op.points.every((p) => Math.hypot(p[0] - rx, p[1] - ry) <= 12),
      );
      expect(reticleOps, `${road.orientation}: 2 aim reticle crosshair strokes`).toHaveLength(2);

      // Damage numbers emit strokeText + fillText pairs for all 3 active damage popups
      const damageTextOps = spy.ops.filter(
        (op) => op.op === 'strokeText' || op.op === 'fillText',
      );
      expect(
        damageTextOps.length,
        `${road.orientation}: >= 6 damage number text ops (strokeText + fillText for 3 popups)`,
      ).toBeGreaterThanOrEqual(6);

      // Crit impact X-slash strokes emitted inside drawDamageNumbers
      const critSlashOps = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.points.length === 4 &&
          (op.color === LEGACY_WAKE_BACKING_CSS ||
            op.color === PALETTE.damageNumber.crit.toUpperCase() ||
            op.color === PALETTE.damageNumber.critAccent.toUpperCase() ||
            op.color === PALETTE.feedback.hitFlash.toUpperCase()),
      );
      expect(
        critSlashOps.length,
        `${road.orientation}: crit impact X-slash strokes emitted`,
      ).toBeGreaterThanOrEqual(2);

      const maxReticleOrder = Math.max(...reticleOps.map((o) => o.order));
      const minDamageTextOrder = Math.min(...damageTextOps.map((o) => o.order));
      const minCritSlashOrder = Math.min(...critSlashOps.map((o) => o.order));

      expect(
        maxReticleOrder,
        `${road.orientation}: maxOrder(reticle) must be strictly < minOrder(damageNumbers text)`,
      ).toBeLessThan(minDamageTextOrder);
      expect(
        maxReticleOrder,
        `${road.orientation}: maxOrder(reticle) must be strictly < minOrder(crit impact slashes)`,
      ).toBeLessThan(minCritSlashOrder);
    }
  });
});

// ===========================================================================
// 3. [R109-P2-1b] Horizontal Road Surge Wake Longitudinal Entry Axis Mapping
// ===========================================================================

describe('R109-P2-1b: Horizontal road surge wake maps entry axis to [road.left, road.right] instead of y >= 74', () => {
  it('emits 2+2 wake chevron quads (darkAfterBright===0) on horizontal top-lane (y=50 < 74) inside [road.left, road.right] for vx=±80 and clears rotated hull', () => {
    expect(50).toBeLessThan(SURGE_ELITE_RUSH_MIN_Y);

    for (const vx of [80, -80] as const) {
      for (const x of [HORIZONTAL_ROAD.left, 420, HORIZONTAL_ROAD.right] as const) {
        const unit = makeEnemy({
          id: `h-top-${vx}-${x}`,
          kind: 'armored',
          species: 'ash-warder',
          x,
          y: 50,
          vx,
          vy: 0,
          radius: 18,
          hp: 100,
          maxHp: 140,
          shield: 40,
          maxShield: 40,
          eliteAffix: 'surge',
        });

        const { affixOps, baseOps } = extractAffixDelta(unit, {
          road: HORIZONTAL_ROAD,
          flashIntensity: 1,
          elapsedMs: PEAK_MS,
        });
        const { calmBackings, calmFgs, wakeBackings, wakeFgs, darkAfterBright } = classifySurgeAffix(
          affixOps,
          unit.radius,
        );

        expect(darkAfterBright, `h-top vx=${vx} x=${x}: darkAfterBright===0`).toBe(0);
        expect(calmBackings, `h-top vx=${vx} x=${x}: 4 calm backings`).toHaveLength(4);
        expect(calmFgs, `h-top vx=${vx} x=${x}: 4 calm fgs`).toHaveLength(4);
        expect(wakeBackings, `h-top vx=${vx} x=${x}: 2 wake backing chevron quads`).toHaveLength(2);
        expect(wakeFgs, `h-top vx=${vx} x=${x}: 2 wake fg chevron quads`).toHaveLength(2);

        // Bilateral symmetry: 1 left + 1 right chevron quad for both backing & fg
        expect(wakeBackings.filter((o) => o.points.every((p) => p[0] < 0))).toHaveLength(1);
        expect(wakeBackings.filter((o) => o.points.every((p) => p[0] > 0))).toHaveLength(1);
        expect(wakeFgs.filter((o) => o.points.every((p) => p[0] < 0))).toHaveLength(1);
        expect(wakeFgs.filter((o) => o.points.every((p) => p[0] > 0))).toHaveLength(1);

        // Wake clears rotated hull horizontally by >= 1.0px
        const rotatedPts: Point2D[] = [];
        for (const op of baseOps) {
          if (op.inRotatedFrame) {
            for (const pt of op.points) {
              rotatedPts.push(toWorldPoint(op, pt));
            }
          }
        }
        const hullMaxAbsDx = Math.max(...rotatedPts.map(([wx]) => Math.abs(wx - unit.x)));
        const wakeMinAbsDx = Math.min(
          ...wakeBackings.flatMap((o) => o.points.map(([px]) => Math.abs(px))),
        );
        expect(wakeMinAbsDx).toBeGreaterThan(hullMaxAbsDx + 1.0);
      }
    }
  });

  it('emits 0 wake tris for off-road horizontal units (x > road.right or x < road.left even when y=300 >= 74) and fails closed on stopped/stunned/non-finite inputs while keeping vertical road y >= 74 unchanged', () => {
    const horizontalGatedCases: ReadonlyArray<{
      readonly label: string;
      readonly enemy: RenderEnemySnapshot;
    }> = [
      {
        label: 'off-road right x=road.right+40, y=300, vx=+80',
        enemy: makeEnemy({ x: HORIZONTAL_ROAD.right + 40, y: 300, vx: 80, vy: 0, eliteAffix: 'surge' }),
      },
      {
        label: 'off-road right x=road.right+40, y=300, vx=-80',
        enemy: makeEnemy({ x: HORIZONTAL_ROAD.right + 40, y: 300, vx: -80, vy: 0, eliteAffix: 'surge' }),
      },
      {
        label: 'off-road right boundary x=road.right+0.01, y=300',
        enemy: makeEnemy({ x: HORIZONTAL_ROAD.right + 0.01, y: 300, vx: 80, vy: 0, eliteAffix: 'surge' }),
      },
      {
        label: 'off-road left x=road.left-40, y=300, vx=+80',
        enemy: makeEnemy({ x: HORIZONTAL_ROAD.left - 40, y: 300, vx: 80, vy: 0, eliteAffix: 'surge' }),
      },
      {
        label: 'off-road left boundary x=road.left-0.01, y=300',
        enemy: makeEnemy({ x: HORIZONTAL_ROAD.left - 0.01, y: 300, vx: -80, vy: 0, eliteAffix: 'surge' }),
      },
      {
        label: 'on-road horizontal stopped vx=0, y=50',
        enemy: makeEnemy({ x: 420, y: 50, vx: 0, vy: 80, eliteAffix: 'surge' }),
      },
      {
        label: 'on-road horizontal vx=NaN, y=50',
        enemy: makeEnemy({ x: 420, y: 50, vx: Number.NaN, vy: 0, eliteAffix: 'surge' }),
      },
      {
        label: 'on-road horizontal y=NaN, vx=80',
        enemy: makeEnemy({ x: 420, y: Number.NaN, vx: 80, vy: 0, eliteAffix: 'surge' }),
      },
      {
        label: 'on-road horizontal y=+Infinity, vx=80',
        enemy: makeEnemy({ x: 420, y: Number.POSITIVE_INFINITY, vx: 80, vy: 0, eliteAffix: 'surge' }),
      },
      {
        label: 'on-road horizontal stunned stunTicksLeft=6, y=50',
        enemy: makeEnemy({ x: 420, y: 50, vx: 80, vy: 0, stunTicksLeft: 6, eliteAffix: 'surge' }),
      },
      {
        label: 'on-road horizontal dead hp=0, y=50',
        enemy: makeEnemy({ x: 420, y: 50, vx: 80, vy: 0, hp: 0, eliteAffix: 'surge' }),
      },
      {
        label: 'on-road horizontal boss isBoss=true, y=50',
        enemy: makeEnemy({ x: 420, y: 50, vx: 80, vy: 0, isBoss: true, kind: 'boss', eliteAffix: 'surge' }),
      },
    ];

    for (const tc of horizontalGatedCases) {
      const { affixOps } = extractAffixDelta(tc.enemy, {
        road: HORIZONTAL_ROAD,
        flashIntensity: 1,
        elapsedMs: PEAK_MS,
      });
      const { wakeBackings, wakeFgs, darkAfterBright } = classifySurgeAffix(affixOps, tc.enemy.radius);
      expect(darkAfterBright, `${tc.label}: darkAfterBright===0`).toBe(0);
      expect(wakeBackings, `${tc.label}: 0 wake backing tris`).toHaveLength(0);
      expect(wakeFgs, `${tc.label}: 0 wake fg tris`).toHaveLength(0);
    }

    // Vertical road preserves exact y >= SURGE_ELITE_RUSH_MIN_Y (74) gating unchanged
    const vAbove = makeEnemy({ x: 270, y: 50, vx: 0, vy: 80, eliteAffix: 'surge' });
    const vAboveSplit = classifySurgeAffix(
      extractAffixDelta(vAbove, { road: VERTICAL_ROAD }).affixOps,
      vAbove.radius,
    );
    expect(vAboveSplit.wakeBackings).toHaveLength(0);
    expect(vAboveSplit.wakeFgs).toHaveLength(0);

    const vAtThreshold = makeEnemy({ x: 270, y: SURGE_ELITE_RUSH_MIN_Y, vx: 0, vy: 80, eliteAffix: 'surge' });
    const vAtThresholdSplit = classifySurgeAffix(
      extractAffixDelta(vAtThreshold, { road: VERTICAL_ROAD }).affixOps,
      vAtThreshold.radius,
    );
    expect(vAtThresholdSplit.wakeBackings).toHaveLength(2);
    expect(vAtThresholdSplit.wakeFgs).toHaveLength(2);
    expect(vAtThresholdSplit.darkAfterBright).toBe(0);
  });
});
