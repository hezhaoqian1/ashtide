import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
} from '../src/render/ashlingVisuals.ts';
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
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';

// ---------------------------------------------------------------------------
// Exact Float & 8-Bit sRGB WCAG 1.4.11 Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const SPECIES_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase();
const SPECIES_BACKING_ALPHA = 0.88;
const AFFIX_BACKING_CSS = '#0D1015';
const AFFIX_BACKING_HEX = 0x0d1015;
const TURRET_BEZEL_CSS = '#11151D';
const MIN_WCAG_CR = 3.05;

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

function buildAuditSurfaces(): readonly AuditSurface[] {
  const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
  const slate4e = unpackHex(0x4e5460);
  let wf = slate4e;
  let w8 = slate4e;
  for (let i = 0; i < 2; i += 1) {
    wf = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, wf);
    w8 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, w8);
  }
  return [
    { label: '#181c23', f: unpackHex(0x181c23), b8: unpackHex(0x181c23) },
    { label: '#25282f', f: unpackHex(0x25282f), b8: unpackHex(0x25282f) },
    { label: '#333845', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#4e5460', f: slate4e, b8: slate4e },
    { label: '#4e5460+2xWarderON', f: wf, b8: w8 },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
    { label: '#fffdf7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
  ];
}

// ---------------------------------------------------------------------------
// Geometry Helpers
// ---------------------------------------------------------------------------

function signedArea2(poly: readonly Point2D[]): number {
  let acc = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    acc += a[0] * b[1] - b[0] * a[1];
  }
  return acc;
}

function convexPolyInwardMargin(p: Point2D, poly: readonly Point2D[]): number {
  const sign = signedArea2(poly) >= 0 ? 1 : -1;
  let minMargin = Number.POSITIVE_INFINITY;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len <= 1e-9) {
      continue;
    }
    const dist = (p[0] - a[0]) * ((-dy * sign) / len) + (p[1] - a[1]) * ((dx * sign) / len);
    if (dist < minMargin) {
      minMargin = dist;
    }
  }
  return minMargin;
}

function triMinAltitude(pts: readonly Point2D[]): number {
  const [a, b, c] = pts as [Point2D, Point2D, Point2D];
  const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const maxEdge = Math.max(
    Math.hypot(b[0] - a[0], b[1] - a[1]),
    Math.hypot(c[0] - b[0], c[1] - b[1]),
    Math.hypot(a[0] - c[0], a[1] - c[1]),
  );
  return maxEdge > 1e-9 ? area2 / maxEdge : 0;
}

interface BBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

function computePointsBBox(ops: readonly SpyOp[]): BBox {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const op of ops) {
    for (const pt of op.points) {
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minY) minY = pt[1];
      if (pt[1] > maxY) maxY = pt[1];
    }
  }
  return { minX, maxX, minY, maxY };
}

function rectsOverlap(a: BBox, b: BBox): boolean {
  return (
    a.minX < b.maxX - 1e-6 &&
    a.maxX > b.minX + 1e-6 &&
    a.minY < b.maxY - 1e-6 &&
    a.maxY > b.minY + 1e-6
  );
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
      sAngle: number,
      eAngle: number,
    ): void {
      checkFinite(x, y, rx, ry, rot, sAngle, eAngle);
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
    id: 'e-r86',
    kind: 'crawler',
    species: 'ash-dragger',
    x: 640,
    y: 360,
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

function makeSnapshot(
  elapsedMs: number,
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  return {
    tick: Math.max(1, Math.round(elapsedMs / 16.67)),
    elapsedMs,
    width: 1280,
    height: 960,
    road: { left: 280, right: 1000, top: 0, bottom: 960, orientation: 'vertical' },
    phase: 'combat',
    tide: 13,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 18,
    turret: {
      x: 640,
      y: 860,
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

function renderWorld(
  snapshot: RenderWorldSnapshot,
  flashIntensity: number,
  showEnemyBars = false,
): {
  readonly ops: readonly SpyOp[];
  readonly saveDepth: number;
  readonly nanCalls: number;
} {
  const spy = createCanvasSpy();
  const pipe = new FeedbackPipeline({
    seed: 8601,
    accessibility: makeA11y(flashIntensity),
  });
  new CanvasRenderer().render(spy.ctx, snapshot, pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars,
    dtMs: 16,
  });
  return {
    ops: spy.ops,
    saveDepth: spy.getSaveDepth(),
    nanCalls: spy.getNanCalls(),
  };
}

function extractSpeciesDetailOps(
  enemy: RenderEnemySnapshot,
  flashIntensity: number,
): readonly SpyOp[] {
  const res = renderWorld(makeSnapshot(167, { enemies: [enemy] }), flashIntensity, false);
  expect(res.saveDepth).toBe(0);
  expect(res.nanCalls).toBe(0);

  // Ops in rotated enemy-local space after the expansion silhouette hull fill, rim backing & rim stroke
  const rotatedEnemyOps = res.ops.filter(
    (op) =>
      Math.abs(op.tx - enemy.x) < 1e-3 &&
      Math.abs(op.ty - enemy.y) < 1e-3 &&
      Math.abs(op.rot) > 1e-3,
  );
  // First 3 rotated ops for expansion species #7..#12 are hull fill + rim dark backing + rim stroke
  expect(rotatedEnemyOps.length).toBeGreaterThan(3);
  return rotatedEnemyOps.slice(3);
}

function isBrightForegroundOp(op: SpyOp): boolean {
  const hex = parseCssHex(op.color);
  if (hex === null) {
    return false;
  }
  return rgbLum(unpackHex(hex)) >= 0.2 && op.alpha >= 0.5;
}

function isSpeciesBackingOp(op: SpyOp): boolean {
  return (
    op.color.toUpperCase() === SPECIES_BACKING_CSS &&
    Math.abs(op.alpha - SPECIES_BACKING_ALPHA) < 1e-4
  );
}

// ===========================================================================
// 1. [R86-F5 · P1] Strict 2-Pass Backing->Foreground Ordering & pierce_lance Rail Bezel
// ===========================================================================

describe('[R86-F5 · P1] CanvasRenderer strict 2-Pass backing order & pierce_lance rail bezel', () => {
  it('1A. drawEnemyGroundAuras emits all #0E1116 @ 0.88 dark backings (outer ring, hex lattice & 6 vertex diamonds) strictly BEFORE all bright teal/crest foregrounds (single & overlapping multi-warder)', () => {
    for (const flashIntensity of [0, 0.5, 1.0] as const) {
      const singleWarder = makeEnemy({
        id: 'w-single',
        kind: 'armored',
        species: 'ash-warder',
        x: 640,
        y: 380,
        radius: 20,
        shield: 48,
        maxShield: 48,
        bulwarkAuraRadius: 101.25,
      });
      const pairWarders: readonly RenderEnemySnapshot[] = [
        singleWarder,
        makeEnemy({
          id: 'w-second',
          kind: 'armored',
          species: 'ash-warder',
          x: 700,
          y: 410,
          radius: 20,
          shield: 48,
          maxShield: 48,
          bulwarkAuraRadius: 101.25,
        }),
      ];

      for (const [label, enemies] of [
        ['single warder', [singleWarder]],
        ['overlapping pair', pairWarders],
      ] as const) {
        const res = renderWorld(makeSnapshot(167, { enemies }), flashIntensity, false);
        expect(res.saveDepth).toBe(0);
        expect(res.nanCalls).toBe(0);

        const firstEnemyTranslateIdx = res.ops.findIndex((op) =>
          enemies.some((e) => Math.abs(op.tx - e.x) < 1e-3 && Math.abs(op.ty - e.y) < 1e-3),
        );
        expect(firstEnemyTranslateIdx).toBeGreaterThan(0);

        // Aura ops occur in world space (tx=0, ty=0) after road draws and strictly before first enemy translate
        const firstAuraDiscIdx = res.ops.findIndex(
          (op) =>
            op.op === 'fill' &&
            op.arcs.some((a) => Math.abs(a.r - 101.25) < 0.05) &&
            op.alpha <= ASH_WARDER_AURA_MAX_FILL_ALPHA + 1e-6,
        );
        expect(firstAuraDiscIdx, `${label}@${flashIntensity}: aura disc found`).toBeGreaterThan(-1);
        expect(firstAuraDiscIdx).toBeLessThan(firstEnemyTranslateIdx);

        const auraOps = res.ops.slice(firstAuraDiscIdx, firstEnemyTranslateIdx);
        const discOps = auraOps.filter(
          (op) => op.op === 'fill' && op.arcs.length === 1 && op.alpha <= 0.15,
        );
        const backingOps = auraOps.filter(isSpeciesBackingOp);
        const brightFgOps = auraOps.filter(isBrightForegroundOp);

        expect(discOps, `${label}@${flashIntensity}: ground disc count`).toHaveLength(enemies.length);
        // Per warder: 1 outer ring + 1 hex lattice + 6 vertex diamonds = 8 dark backings & 8 bright foregrounds
        expect(backingOps, `${label}@${flashIntensity}: Pass-1 dark backings`).toHaveLength(
          enemies.length * 8,
        );
        expect(brightFgOps, `${label}@${flashIntensity}: Pass-2 bright foregrounds`).toHaveLength(
          enemies.length * 8,
        );

        const maxDiscOrder = Math.max(...discOps.map((o) => o.order));
        const minBackingOrder = Math.min(...backingOps.map((o) => o.order));
        const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
        const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));

        expect(
          maxDiscOrder,
          `${label}@${flashIntensity}: ground discs precede Pass-1 dark backings`,
        ).toBeLessThan(minBackingOrder);
        expect(
          maxBackingOrder,
          `${label}@${flashIntensity}: ALL Pass-1 #0E1116 dark backings (${maxBackingOrder}) must execute strictly BEFORE first Pass-2 bright foreground (${minBrightOrder})`,
        ).toBeLessThan(minBrightOrder);
      }
    }
  });

  it('1B. #7 slag-aegis emits all #0E1116 @ 0.88 dark backings (bastion stripes, prow wall, outer bar & 3 lock bolts) strictly BEFORE all bright cyan/amber foregrounds', () => {
    for (const flashIntensity of [0, 1.0] as const) {
      const cases = [
        {
          label: 'shielded blocksPierce=true',
          enemy: makeEnemy({
            id: 'aegis-pierce',
            kind: 'armored',
            species: 'slag-aegis',
            shield: 155,
            maxShield: 155,
            shieldBlocksPierce: true,
          }),
          expectedBackings: 6, // twin stripes + prow wall + outer bar + 3 lock bolts
        },
        {
          label: 'shielded blocksPierce=false',
          enemy: makeEnemy({
            id: 'aegis-std',
            kind: 'armored',
            species: 'slag-aegis',
            shield: 155,
            maxShield: 155,
            shieldBlocksPierce: false,
          }),
          expectedBackings: 2, // twin stripes + prow wall
        },
        {
          label: 'broken shield=0',
          enemy: makeEnemy({
            id: 'aegis-broken',
            kind: 'armored',
            species: 'slag-aegis',
            shield: 0,
            maxShield: 155,
            shieldBlocksPierce: true,
          }),
          expectedBackings: 1, // twin stripes
        },
      ] as const;

      for (const tc of cases) {
        const detailOps = extractSpeciesDetailOps(tc.enemy, flashIntensity);
        const backingOps = detailOps.filter(isSpeciesBackingOp);
        const brightFgOps = detailOps.filter(isBrightForegroundOp);

        expect(backingOps, `slag-aegis ${tc.label}@${flashIntensity}: backing count`).toHaveLength(
          tc.expectedBackings,
        );
        expect(brightFgOps.length, `slag-aegis ${tc.label}@${flashIntensity}: bright fg count`).toBeGreaterThan(0);

        const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
        const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));
        expect(
          maxBackingOrder,
          `slag-aegis ${tc.label}@${flashIntensity}: ALL #0E1116 backings (${maxBackingOrder}) must precede first bright foreground (${minBrightOrder})`,
        ).toBeLessThan(minBrightOrder);
      }
    }
  });

  it('1C. #8 scorch-hexer emits all #0E1116 @ 0.88 dark backings (vent lips, triple conduits, dorsal sac, charge ring & muzzle orb) strictly BEFORE all bright amber/core foregrounds', () => {
    for (const flashIntensity of [0, 1.0] as const) {
      for (const chargeRatio of [0, 0.35, 0.85, 1.0] as const) {
        const hexer = makeEnemy({
          id: `hex-${chargeRatio}`,
          kind: 'spitter',
          species: 'scorch-hexer',
          chargeRatio,
        });
        const detailOps = extractSpeciesDetailOps(hexer, flashIntensity);
        const backingOps = detailOps.filter(isSpeciesBackingOp);
        const brightFgOps = detailOps.filter(isBrightForegroundOp);

        const expectedBackings = chargeRatio > 0.01 ? 6 : 4;
        expect(
          backingOps,
          `scorch-hexer charge=${chargeRatio}@${flashIntensity}: backing count`,
        ).toHaveLength(expectedBackings);
        expect(brightFgOps.length).toBeGreaterThanOrEqual(chargeRatio > 0.01 ? 8 : 6);

        const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
        const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));
        expect(
          maxBackingOrder,
          `scorch-hexer charge=${chargeRatio}@${flashIntensity}: ALL #0E1116 backings (${maxBackingOrder}) must precede first bright foreground (${minBrightOrder})`,
        ).toBeLessThan(minBrightOrder);
      }
    }
  });

  it('1D. #9 ash-warder emits all #0E1116 @ 0.88 dark backings (wing antennas, wing tips, central crystal & front shield arc) strictly BEFORE all bright teal/crest foregrounds', () => {
    for (const flashIntensity of [0, 1.0] as const) {
      for (const [label, shield, maxShield, expectedBackings] of [
        ['unshielded', 0, 48, 4],
        ['shielded', 48, 48, 5],
      ] as const) {
        const warder = makeEnemy({
          id: `warder-${label}`,
          kind: 'armored',
          species: 'ash-warder',
          radius: 20,
          shield,
          maxShield,
          bulwarkAuraRadius: 101.25,
        });
        const detailOps = extractSpeciesDetailOps(warder, flashIntensity);
        const backingOps = detailOps.filter(isSpeciesBackingOp);
        const brightFgOps = detailOps.filter(isBrightForegroundOp);

        expect(
          backingOps,
          `ash-warder ${label}@${flashIntensity}: backing count`,
        ).toHaveLength(expectedBackings);
        expect(brightFgOps.length).toBe(expectedBackings);

        const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
        const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));
        expect(
          maxBackingOrder,
          `ash-warder ${label}@${flashIntensity}: ALL #0E1116 backings (${maxBackingOrder}) must precede first bright foreground (${minBrightOrder})`,
        ).toBeLessThan(minBrightOrder);
      }
    }
  });

  it('1E. drawTurretBarrel emits Pass-1 pierce_lance rail dark bezel (22.5, -3, 23, 6) strictly before Pass-2 overPen rail (24, -1.5, 20, 3) with +1.5px enclosure and WCAG >= 15:1 over all surfaces (including #bc8025 & #FFFDF7)', () => {
    const surfaces = buildAuditSurfaces();
    const heatStates = [
      { label: 'cool', heat: 20, overheated: false },
      { label: 'warm', heat: 60, overheated: false },
      { label: 'hot', heat: 85, overheated: false },
      { label: 'overheat', heat: 100, overheated: true },
    ] as const;

    const renderTurretOps = (weaponId: WeaponKind, heat: number, overheated: boolean): SpyOp[] => {
      const res = renderWorld(
        makeSnapshot(500, {
          turret: {
            x: 640,
            y: 860,
            aimAngle: -Math.PI / 2,
            hp: 100,
            maxHp: 100,
            heat,
            maxHeat: 100,
            overheated,
            weaponId,
          },
        }),
        1.0,
        false,
      );
      expect(res.saveDepth).toBe(0);
      expect(res.nanCalls).toBe(0);
      return res.ops.filter((op) => Math.hypot(op.tx - 640, op.ty - 860) < 20);
    };

    for (const hs of heatStates) {
      const lanceOps = renderTurretOps('pierce_lance', hs.heat, hs.overheated);
      const breechBezel = lanceOps.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          op.color.toUpperCase() === TURRET_BEZEL_CSS &&
          Math.abs(op.rect[0] - 6.5) < 1e-4 &&
          Math.abs(op.rect[1] - -3) < 1e-4 &&
          Math.abs(op.rect[2] - 17) < 1e-4 &&
          Math.abs(op.rect[3] - 6) < 1e-4,
      );
      const railBezel = lanceOps.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          op.color.toUpperCase() === TURRET_BEZEL_CSS &&
          Math.abs(op.rect[0] - 22.5) < 1e-4 &&
          Math.abs(op.rect[1] - -3) < 1e-4 &&
          Math.abs(op.rect[2] - 23) < 1e-4 &&
          Math.abs(op.rect[3] - 6) < 1e-4,
      );
      const overPenRail = lanceOps.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          op.color.toUpperCase() === PALETTE.projectile.overPen.toUpperCase() &&
          Math.abs(op.rect[0] - 24) < 1e-4 &&
          Math.abs(op.rect[1] - -1.5) < 1e-4 &&
          Math.abs(op.rect[2] - 20) < 1e-4 &&
          Math.abs(op.rect[3] - 3) < 1e-4,
      );
      const heatStrip = lanceOps.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          Math.abs(op.rect[0] - 8) < 1e-4 &&
          Math.abs(op.rect[1] - -1.5) < 1e-4 &&
          Math.abs(op.rect[2] - 14) < 1e-4 &&
          Math.abs(op.rect[3] - 3) < 1e-4,
      );

      expect(breechBezel, `pierce_lance ${hs.label}: breech bezel`).toBeDefined();
      expect(railBezel, `pierce_lance ${hs.label}: rail dark bezel (22.5,-3,23,6)`).toBeDefined();
      expect(overPenRail, `pierce_lance ${hs.label}: overPen rail (24,-1.5,20,3)`).toBeDefined();
      expect(heatStrip, `pierce_lance ${hs.label}: heat strip (8,-1.5,14,3)`).toBeDefined();

      // Strict Pass-1 -> Pass-2 ordering (BOTH bezels strictly before BOTH foregrounds)
      const maxBezelOrder = Math.max(breechBezel!.order, railBezel!.order);
      const minFgOrder = Math.min(overPenRail!.order, heatStrip!.order);
      expect(maxBezelOrder).toBeLessThan(minFgOrder);

      // Exact +1.5px four-sided dark bezel enclosure around (24, -1.5, 20, 3)
      const [bx, by, bw, bh] = railBezel!.rect!;
      const [rx, ry, rw, rh] = overPenRail!.rect!;
      expect(rx - bx).toBeCloseTo(1.5, 4);
      expect(bx + bw - (rx + rw)).toBeCloseTo(1.5, 4);
      expect(ry - by).toBeCloseTo(1.5, 4);
      expect(by + bh - (ry + rh)).toBeCloseTo(1.5, 4);
      expect(railBezel!.alpha).toBeCloseTo(1, 6);
      expect(overPenRail!.alpha).toBeCloseTo(1, 6);

      // Exact float & 8-bit sRGB WCAG contrast across all road/hazard/flash-white surfaces
      const bezelRgb = unpackHex(parseCssHex(railBezel!.color)!);
      const railRgb = unpackHex(parseCssHex(overPenRail!.color)!);
      for (const surf of surfaces) {
        const effBezelF = blendFloat(bezelRgb, railBezel!.alpha, surf.f);
        const effBezel8 = blend8Bit(bezelRgb, railBezel!.alpha, surf.b8);
        const effRailF = blendFloat(railRgb, overPenRail!.alpha, effBezelF);
        const effRail8 = blend8Bit(railRgb, overPenRail!.alpha, effBezel8);
        const crF = contrastRatio(rgbLum(effRailF), rgbLum(effBezelF));
        const cr8 = contrastRatio(rgbLum(effRail8), rgbLum(effBezel8));
        expect(
          crF,
          `pierce_lance ${hs.label} rail float CR over ${surf.label} (${crF.toFixed(2)}) >= 15:1`,
        ).toBeGreaterThanOrEqual(15.0);
        expect(
          cr8,
          `pierce_lance ${hs.label} rail 8-bit CR over ${surf.label} (${cr8.toFixed(2)}) >= 15:1`,
        ).toBeGreaterThanOrEqual(15.0);

        if (surf.label === '#bc8025' || surf.label === '#fffdf7') {
          expect(
            contrastRatio(rgbLum(effBezelF), rgbLum(surf.f)),
            `pierce_lance ${hs.label} rail bezel float CR vs ${surf.label}`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          expect(
            contrastRatio(rgbLum(effBezel8), rgbLum(surf.b8)),
            `pierce_lance ${hs.label} rail bezel 8-bit CR vs ${surf.label}`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        }
      }
    }

    // Non-pierce_lance weapons do NOT emit the (22.5, -3, 23, 6) rail bezel
    for (const weaponId of [
      'autocannon',
      'scattergun',
      'boomerang_blade',
      'incendiary_mortar',
      'heavy_cannon',
    ] as const) {
      const ops = renderTurretOps(weaponId, 40, false);
      const unexpectedRailBezel = ops.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          Math.abs(op.rect[0] - 22.5) < 1e-4 &&
          Math.abs(op.rect[2] - 23) < 1e-4,
      );
      expect(unexpectedRailBezel, `${weaponId} must not emit pierce_lance rail bezel`).toBeUndefined();
    }
  });
});

// ===========================================================================
// 2. [R86-F8] scorch-wake Zero Overlap with HP/Shield Bars Across r = 10..24
// ===========================================================================

describe('[R86-F8] scorch-wake elite sigil HP-bar clearance across full r = 10..24', () => {
  it('2A. clears unshielded HP bar bottom (-r - 6) by >= 0.5px with zero overlap across every r in [10..24] while preserving AUD6-05 geometry & WCAG >= 3.05:1', () => {
    const surfaces = buildAuditSurfaces();
    const bkRgb = unpackHex(AFFIX_BACKING_HEX);

    for (let r = 10; r <= 24; r += 1) {
      const plain = makeEnemy({
        id: `sw-plain-${r}`,
        kind: r <= 12 ? 'rusher' : 'crawler',
        species: r <= 12 ? 'flare-skitter' : 'kiln-ram',
        radius: r,
        hp: 40,
        maxHp: 100,
        shield: 0,
        maxShield: 0,
        eliteAffix: undefined,
      });
      const scorchUnshielded: RenderEnemySnapshot = { ...plain, eliteAffix: 'scorch-wake' };
      const scorchShielded: RenderEnemySnapshot = {
        ...scorchUnshielded,
        shield: 30,
        maxShield: 60,
      };

      const baseRes = renderWorld(makeSnapshot(167, { enemies: [plain] }), 1.0, false);
      const scorchNoBar = renderWorld(
        makeSnapshot(167, { enemies: [scorchUnshielded] }),
        1.0,
        false,
      );
      const scorchWithBar = renderWorld(
        makeSnapshot(167, { enemies: [scorchUnshielded] }),
        1.0,
        true,
      );
      const shieldedNoBar = renderWorld(
        makeSnapshot(167, { enemies: [scorchShielded] }),
        1.0,
        false,
      );
      const shieldedWithBar = renderWorld(
        makeSnapshot(167, { enemies: [scorchShielded] }),
        1.0,
        true,
      );

      expect(scorchWithBar.saveDepth).toBe(0);
      expect(scorchWithBar.nanCalls).toBe(0);
      expect(shieldedWithBar.saveDepth).toBe(0);
      expect(shieldedWithBar.nanCalls).toBe(0);

      const filterAtEnemy = (ops: readonly SpyOp[]): SpyOp[] =>
        ops.filter((op) => Math.abs(op.tx - plain.x) < 1e-3 && Math.abs(op.ty - plain.y) < 1e-3);

      const baseEnemyOps = filterAtEnemy(baseRes.ops);
      const scorchNoBarOps = filterAtEnemy(scorchNoBar.ops);
      const scorchWithBarOps = filterAtEnemy(scorchWithBar.ops);
      const shieldedNoBarOps = filterAtEnemy(shieldedNoBar.ops);
      const shieldedWithBarOps = filterAtEnemy(shieldedWithBar.ops);

      const affixOps = scorchNoBarOps.slice(baseEnemyOps.length);
      const backingOps = affixOps.filter((op) => op.color.toUpperCase() === AFFIX_BACKING_CSS);
      const fgOps = affixOps.filter((op) => op.color.toUpperCase() !== AFFIX_BACKING_CSS);

      expect(backingOps, `r=${r}: 4 scorch-wake backing polygons`).toHaveLength(4);
      expect(fgOps, `r=${r}: 4 scorch-wake foreground triangles`).toHaveLength(4);
      expect(Math.max(...backingOps.map((o) => o.order))).toBeLessThan(
        Math.min(...fgOps.map((o) => o.order)),
      );

      const affixBox = computePointsBBox(affixOps);

      // Unshielded HP bar bottom sits at by + barH + 1 = (-r - 11) + 4 + 1 = -r - 6
      const unshieldedHpBottom = -r - 6;
      const verticalGap = affixBox.minY - unshieldedHpBottom;
      expect(
        verticalGap,
        `scorch-wake r=${r}: dark backing minY (${affixBox.minY.toFixed(4)}) must clear unshielded HP bar bottom (${unshieldedHpBottom}) by >= 0.5px (got ${verticalGap.toFixed(4)}px)`,
      ).toBeGreaterThanOrEqual(0.5);

      const unshieldedBarRects = scorchWithBarOps
        .slice(scorchNoBarOps.length)
        .filter((op) => op.op === 'fillRect' && op.rect !== undefined);
      expect(unshieldedBarRects.length).toBeGreaterThanOrEqual(2);
      for (const barOp of unshieldedBarRects) {
        const [bx, by, bw, bh] = barOp.rect!;
        expect(
          rectsOverlap(affixBox, { minX: bx, maxX: bx + bw, minY: by, maxY: by + bh }),
          `scorch-wake r=${r}: zero overlap with unshielded HP bar`,
        ).toBe(false);
      }

      const shieldedBarRects = shieldedWithBarOps
        .slice(shieldedNoBarOps.length)
        .filter((op) => op.op === 'fillRect' && op.rect !== undefined);
      expect(shieldedBarRects.length).toBeGreaterThanOrEqual(4);
      for (const barOp of shieldedBarRects) {
        const [bx, by, bw, bh] = barOp.rect!;
        expect(
          rectsOverlap(affixBox, { minX: bx, maxX: bx + bw, minY: by, maxY: by + bh }),
          `scorch-wake r=${r}: zero overlap with shielded HP/shield bars`,
        ).toBe(false);
      }

      // Preserve all AUD6-05 geometric & dark-backing invariants
      const rightBk = backingOps.filter((o) => o.points.every((p) => p[0] > 0));
      const rightBkBox = computePointsBBox(rightBk);
      expect(
        rightBkBox.minX,
        `scorch-wake r=${r}: clears ELITE_BRACKET (1.1328r + 1.9)`,
      ).toBeGreaterThan(r * 1.1328 + 1.9);
      expect(
        rightBkBox.maxY,
        `scorch-wake r=${r}: clears AEGIS_CLAMP (-0.44r - 1.73)`,
      ).toBeLessThan(-r * 0.44 - 1.73);
      if (r >= 18) {
        expect(rightBkBox.maxX, `scorch-wake r=${r}: outer |dx| <= 1.56r`).toBeLessThanOrEqual(
          r * 1.56 + 1e-6,
        );
      }
      if (r === 11) {
        expect(rightBkBox.maxX / r, 'scorch-wake r=11: tucked < 1.9r').toBeLessThan(1.9);
      }

      for (let i = 0; i < 4; i += 1) {
        const bk = backingOps[i]!;
        const fg = fgOps[i]!;
        expect(bk.points.length).toBeGreaterThanOrEqual(3);
        expect(bk.points.length).toBeLessThanOrEqual(6);
        expect(triMinAltitude(fg.points), `r=${r} tri #${i}: altitude >= 2.4px`).toBeGreaterThanOrEqual(
          2.4,
        );
        const [a, b, c] = fg.points as [Point2D, Point2D, Point2D];
        for (const pt of [
          a,
          b,
          c,
          [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5] as Point2D,
          [(b[0] + c[0]) * 0.5, (b[1] + c[1]) * 0.5] as Point2D,
          [(c[0] + a[0]) * 0.5, (c[1] + a[1]) * 0.5] as Point2D,
        ]) {
          expect(
            convexPolyInwardMargin(pt, bk.points),
            `r=${r} tri #${i}: beveled dark backing >= 1.05px`,
          ).toBeGreaterThanOrEqual(1.05);
        }
      }

      // WCAG CR check on r=14 (the previously failing radius)
      if (r === 14) {
        const fgRgb = unpackHex(parseCssHex(fgOps[0]!.color)!);
        for (const surf of surfaces) {
          if (surf.label === '#fffdf7') continue;
          const effBgF = blendFloat(bkRgb, backingOps[0]!.alpha, surf.f);
          const effBg8 = blend8Bit(bkRgb, backingOps[0]!.alpha, surf.b8);
          const crF = contrastRatio(
            rgbLum(blendFloat(fgRgb, fgOps[0]!.alpha, effBgF)),
            rgbLum(effBgF),
          );
          const cr8 = contrastRatio(
            rgbLum(blend8Bit(fgRgb, fgOps[0]!.alpha, effBg8)),
            rgbLum(effBg8),
          );
          expect(crF, `scorch-wake r=14 float CR over ${surf.label}`).toBeGreaterThanOrEqual(
            MIN_WCAG_CR,
          );
          expect(cr8, `scorch-wake r=14 8-bit CR over ${surf.label}`).toBeGreaterThanOrEqual(
            MIN_WCAG_CR,
          );
        }
      }
    }
  });

  it('2B. maintains strict source hygiene on src/render/canvasRenderer.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(src).not.toMatch(/@ts-/);
    expect(src).not.toMatch(/eslint-disable/);
    expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src).not.toMatch(/\bconsole\s*\.\s*log\b/);
    expect(src).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });
});
