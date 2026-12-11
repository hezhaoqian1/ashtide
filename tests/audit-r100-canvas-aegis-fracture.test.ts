import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX,
  SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ,
  SLAG_AEGIS_SHIELD_CRACK_RATIO,
  SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX,
  isSlagAegisShieldCracking,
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

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

function hexNumToCss(hex: number): string {
  return `#${(hex & 0xffffff).toString(16).padStart(6, '0').toUpperCase()}`;
}

const SPECIES_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const SPECIES_INTERIOR_CSS = '#161A22';
const AEGIS_CYAN_FLASH_CSS = '#67E8F9';
const AEGIS_AMBER_FLASH_CSS = '#FBA83C';
const AEGIS_CRACK_STEADY_CSS = hexNumToCss(SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX); // #D99226
const AEGIS_CRACK_FLASH_CSS = hexNumToCss(SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX); // #FDE68A

const DARK_SURFACES: readonly { readonly label: string; readonly rgb: RgbTuple }[] = [
  { label: '#0e1116', rgb: [0x0e, 0x11, 0x16] },
  { label: '#161a22', rgb: [0x16, 0x1a, 0x22] },
  { label: '#1e293b', rgb: [0x1e, 0x29, 0x3b] },
  { label: '#25282f', rgb: [0x25, 0x28, 0x2f] },
  { label: '#2b3544', rgb: [0x2b, 0x35, 0x44] },
];

const ROAD_BACKED_SURFACES: readonly { readonly label: string; readonly rgb: RgbTuple }[] = [
  { label: '#2b3544 (aegis hull)', rgb: [0x2b, 0x35, 0x44] },
  { label: '#4e5460 (bright asphalt)', rgb: [0x4e, 0x54, 0x60] },
  { label: '#bc8025 (hazard stripe)', rgb: [0xbc, 0x80, 0x25] },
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

function contrastRatio(lumA: number, lumB: number): number {
  const hi = Math.max(lumA, lumB);
  const lo = Math.min(lumA, lumB);
  return (hi + 0.05) / (lo + 0.05);
}

interface SpyDrawOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
  readonly subpathCount: number;
  readonly points: readonly Point2D[];
  readonly rect?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

interface CanvasSpy {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyDrawOp[];
  readonly getNanCount: () => number;
  readonly getSaveDepth: () => number;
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
}

function createCanvasSpy(): CanvasSpy {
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
  };
  const stack: CtxState[] = [];
  let curPts: Point2D[] = [];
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
        subpathCount: curSubpaths,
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
        subpathCount: curSubpaths,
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
        subpathCount: 0,
        points: [],
        rect: { x, y, w, h },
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
  };
}

const DEFAULT_ROAD: RenderRoadBounds = {
  left: 60,
  right: 480,
  top: 0,
  bottom: 840,
  orientation: 'vertical',
};

function makeAegisEnemy(
  overrides: Partial<RenderEnemySnapshot> = {},
): RenderEnemySnapshot {
  return {
    id: 'aegis-r100',
    kind: 'armored',
    species: 'slag-aegis',
    x: 270,
    y: 360,
    vx: 0,
    vy: 28,
    radius: 20,
    hp: 42,
    maxHp: 42,
    shield: 45,
    maxShield: 155,
    shieldBlocksPierce: true,
    isBoss: false,
    hardness: 0.95,
    ...overrides,
  };
}

function makeWorld(
  enemies: readonly RenderEnemySnapshot[],
  elapsedMs = 0,
): RenderWorldSnapshot {
  return {
    tick: Math.max(1, Math.round((Number.isFinite(elapsedMs) ? elapsedMs : 0) / 16.67)),
    width: 540,
    height: 960,
    elapsedMs,
    road: DEFAULT_ROAD,
    phase: 'combat',
    tide: 6,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 8,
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
  };
}

function renderAegis(
  enemy: RenderEnemySnapshot,
  opts: {
    readonly flashEnabled?: boolean;
    readonly flashIntensity?: number;
    readonly reducedMotion?: boolean;
    readonly optionsReducedMotion?: boolean;
    readonly elapsedMs?: number;
  } = {},
): {
  readonly ops: SpyDrawOp[];
  readonly bodyOps: SpyDrawOp[];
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
    reducedMotion: opts.reducedMotion ?? false,
  };
  const pipeline = new FeedbackPipeline({ seed: 10001, accessibility: a11y });
  const renderer = new CanvasRenderer();
  const world = makeWorld([enemy], opts.elapsedMs ?? 0);
  renderer.render(spy.ctx, world, pipeline, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
    reducedMotion: opts.optionsReducedMotion,
  });

  const bodyOps = spy.ops.filter(
    (o) => Math.abs(o.tx - enemy.x) < 1e-3 && Math.abs(o.ty - enemy.y) < 1e-3,
  );
  return {
    ops: spy.ops,
    bodyOps,
    nanCount: spy.getNanCount(),
    saveDepth: spy.getSaveDepth(),
  };
}

/**
 * Pure geometric matcher for `#7 slag-aegis` twin symmetric diagonal prow stress fractures:
 * 2 disconnected subpaths (4 vertices) strictly forward of the dorsal stripes (`x > 0.44r`),
 * mirrored across `y = 0`, and diagonally angled (`|y0| !== |y1|`).
 */
function isStressFractureStrokeOp(op: SpyDrawOp, r: number): boolean {
  if (op.op !== 'stroke' || op.subpathCount !== 2 || op.points.length !== 4) {
    return false;
  }
  const [p0, p1, p2, p3] = op.points as [Point2D, Point2D, Point2D, Point2D];
  const strictlyForwardOfStripes = p0[0] > r * 0.44 + 1e-4 && p1[0] > p0[0] + 1e-4;
  const symmetricX = Math.abs(p0[0] - p2[0]) < 1e-4 && Math.abs(p1[0] - p3[0]) < 1e-4;
  const mirroredY =
    p0[1] < 0 &&
    p1[1] < 0 &&
    p2[1] > 0 &&
    p3[1] > 0 &&
    Math.abs(p0[1] + p2[1]) < 1e-4 &&
    Math.abs(p1[1] + p3[1]) < 1e-4;
  const diagonalConverging = Math.abs(p0[1]) > Math.abs(p1[1]) + 1e-4;
  return strictlyForwardOfStripes && symmetricX && mirroredY && diagonalConverging;
}

function extractStressFracturePair(
  bodyOps: readonly SpyDrawOp[],
  r: number,
): readonly SpyDrawOp[] {
  return bodyOps.filter((o) => isStressFractureStrokeOp(o, r));
}

function serializeOps(ops: readonly SpyDrawOp[]): string {
  return JSON.stringify(
    ops.map((o) => ({
      op: o.op,
      c: o.color,
      a: Number(o.alpha.toFixed(6)),
      w: Number(o.lineWidth.toFixed(4)),
      sp: o.subpathCount,
      pts: o.points.map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))]),
      rect: o.rect
        ? [
            Number(o.rect.x.toFixed(4)),
            Number(o.rect.y.toFixed(4)),
            Number(o.rect.w.toFixed(4)),
            Number(o.rect.h.toFixed(4)),
          ]
        : undefined,
    })),
  );
}

function sampleStrokedSegmentBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  lineWidth: number,
): Point2D[] {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  const halfW = lineWidth * 0.5;
  const nx = (-dy / len) * halfW;
  const ny = (dx / len) * halfW;
  const pts: Point2D[] = [];
  for (let i = 0; i <= 16; i += 1) {
    const t = i / 16;
    for (const s of [-1, 0, 1]) {
      pts.push([ax + dx * t + nx * s, ay + dy * t + ny * s]);
    }
  }
  return pts;
}

function aegisHullHalfYAtX(x: number, r: number): number {
  if (x <= r * 0.76) {
    return r * (1.12 + ((x - r * 0.26) / (r * 0.5)) * (1.26 - 1.12));
  }
  return r * (1.26 - ((x - r * 0.76) / (r * 0.42)) * (1.26 - 0.82));
}

describe('Commit #64F — Canvas2D #7 slag-aegis <=30% low-shield barricade stress fractures parity (35BB-R2)', () => {
  it('1. Low-shield <=30% emits twin symmetric prow stress fractures with strict Pass-1 (#0E1116) < Pass-2 (bright) order & zero overlap across r=6..32 and blocksPierce=true|false', () => {
    const periodMs = 1000 / SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ;
    const tPeak = periodMs * 0.25;

    for (const r of [6, 10, 14, 18, 24, 32]) {
      for (const shieldBlocksPierce of [true, false] as const) {
        for (const shield of [46.5, 23.25, 1.55]) {
          const enemy = makeAegisEnemy({
            radius: r,
            hp: 42,
            maxHp: 42,
            shield,
            maxShield: 155,
            shieldBlocksPierce,
          });
          expect(
            isSlagAegisShieldCracking({
              kind: enemy.species,
              shield: enemy.shield,
              maxShield: enemy.maxShield,
            }),
          ).toBe(true);

          const { bodyOps, nanCount, saveDepth } = renderAegis(enemy, {
            flashEnabled: true,
            flashIntensity: 1,
            elapsedMs: tPeak,
          });
          expect(nanCount).toBe(0);
          expect(saveDepth).toBe(0);

          // Non-tautological Pass-1 / Pass-2 anchor: dark forged bastion recess circle (#161A22)
          const recessOp = bodyOps.find((o) => o.op === 'fill' && o.color === SPECIES_INTERIOR_CSS);
          expect(recessOp, `r=${r} pierce=${shieldBlocksPierce}: recess plate anchor`).toBeDefined();

          const detailOps = bodyOps.filter((o) => o.order > recessOp!.order);
          const expectedPass1 = shieldBlocksPierce ? 7 : 3;
          const expectedPass2 = shieldBlocksPierce ? 7 : 3;
          expect(
            detailOps.length,
            `r=${r} pierce=${shieldBlocksPierce} shield=${shield}: exact total detail ops`,
          ).toBe(expectedPass1 + expectedPass2);

          const pass1BackingOps = detailOps.filter((o) => o.color === SPECIES_BACKING_CSS);
          const pass2BrightOps = detailOps.filter(
            (o) =>
              o.color === AEGIS_AMBER_FLASH_CSS ||
              o.color === AEGIS_CYAN_FLASH_CSS ||
              o.color === AEGIS_CRACK_FLASH_CSS,
          );
          expect(pass1BackingOps.length, `r=${r} pierce=${shieldBlocksPierce}: Pass-1 count`).toBe(
            expectedPass1,
          );
          expect(pass2BrightOps.length, `r=${r} pierce=${shieldBlocksPierce}: Pass-2 count`).toBe(
            expectedPass2,
          );
          expect(
            Math.max(...pass1BackingOps.map((o) => o.order)),
            `r=${r} pierce=${shieldBlocksPierce}: ALL Pass-1 #0E1116 backings precede first Pass-2 bright op`,
          ).toBeLessThan(Math.min(...pass2BrightOps.map((o) => o.order)));

          // Extract the fracture pair (Pass-1 backing + Pass-2 foreground)
          const fractures = extractStressFracturePair(detailOps, r);
          expect(
            fractures.length,
            `r=${r} pierce=${shieldBlocksPierce} shield=${shield}: backing + foreground = 2 fracture strokes`,
          ).toBe(2);
          const [backing, fg] = fractures as [SpyDrawOp, SpyDrawOp];

          expect(backing.order).toBeLessThan(fg.order);
          expect(backing.color).toBe(SPECIES_BACKING_CSS);
          expect(backing.alpha).toBeCloseTo(0.88, 6);
          expect(backing.lineWidth).toBeCloseTo(fg.lineWidth + 2.0, 5);
          expect(backing.points).toEqual(fg.points);

          expect(fg.color).toBe(AEGIS_CRACK_FLASH_CSS);
          expect(fg.alpha).toBeCloseTo(0.99, 6);
          expect(fg.lineWidth).toBeCloseTo(2.0, 5);

          // Geometric containment & zero-overlap audit at peak stroke width
          const [u0, u1, l0, l1] = fg.points as [Point2D, Point2D, Point2D, Point2D];
          const upperLen = Math.hypot(u1[0] - u0[0], u1[1] - u0[1]);
          expect(upperLen, `r=${r}: visible non-degenerate fracture length`).toBeGreaterThanOrEqual(
            2.8,
          );

          const boltR = Math.max(2.4, r * 0.14);
          const prowCyanInnerX = r * 1.24 - (shieldBlocksPierce ? 1.7 : 1.2);
          for (const [ax, ay, bx, by] of [
            [u0[0], u0[1], u1[0], u1[1]],
            [l0[0], l0[1], l1[0], l1[1]],
          ] as const) {
            const samples = sampleStrokedSegmentBox(ax, ay, bx, by, fg.lineWidth);
            for (const [px, py] of samples) {
              const absY = Math.abs(py);
              // Strictly inside hull polygon
              expect(px, `r=${r}: inside hull front x`).toBeLessThan(r * 1.18);
              expect(absY, `r=${r}: inside hull wing y`).toBeLessThan(aegisHullHalfYAtX(px, r));
              // Strictly clear of cyan prow barricade inner face
              expect(px, `r=${r}: clears prow cyan wall`).toBeLessThan(prowCyanInnerX);
              // Strictly clear of central dark recess circle
              expect(Math.hypot(px + r * 0.08, py), `r=${r}: clears recess circle`).toBeGreaterThan(
                r * 0.52,
              );
              // Strictly clear of horizontal dorsal stripes [-0.66r, 0.44r] x [0.52r ± 1.05]
              const sdx = Math.max(0, px - r * 0.44, -r * 0.66 - px);
              const sdy = Math.max(0, Math.abs(absY - r * 0.52) - 1.05);
              expect(Math.hypot(sdx, sdy), `r=${r}: clears dorsal stripes`).toBeGreaterThan(0);
              // Strictly clear of all 3 barricade lock bolts when blocksPierce=true
              if (shieldBlocksPierce) {
                const ctrL1 = Math.abs(px - r * 1.2) + absY;
                expect(ctrL1, `r=${r}: clears center lock bolt`).toBeGreaterThan(boltR);
                const flkL1 = Math.abs(px - r * 1.2) + Math.abs(absY - r * 0.62);
                expect(flkL1, `r=${r}: clears flank lock bolt`).toBeGreaterThan(boltR * 0.85);
              }
            }
          }
        }
      }
    }
  });

  it('2. Fail-closed parity: healthy >30%, broken shield <=0, dead hp<=0, non-finite inputs, and other species are 100% bit-identical zero-regression', () => {
    const r = 20;
    const tPeak = (1000 / SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ) * 0.25;

    for (const shieldBlocksPierce of [true, false] as const) {
      const healthyBaseline = serializeOps(
        renderAegis(
          makeAegisEnemy({
            radius: r,
            hp: 42,
            maxHp: 42,
            shield: 155,
            maxShield: 155,
            shieldBlocksPierce,
          }),
          { flashEnabled: true, flashIntensity: 1, elapsedMs: tPeak },
        ).bodyOps,
      );

      const shieldedNonCrackingCases: readonly {
        readonly label: string;
        readonly enemy: RenderEnemySnapshot;
      }[] = [
        {
          label: '30.01% shield (> 0.30 boundary)',
          enemy: makeAegisEnemy({
            radius: r,
            shield: 30.01,
            maxShield: 100,
            shieldBlocksPierce,
          }),
        },
        {
          label: '47/155 shield (30.32%)',
          enemy: makeAegisEnemy({
            radius: r,
            shield: 47,
            maxShield: 155,
            shieldBlocksPierce,
          }),
        },
        {
          label: 'dead hp=0 with 20% shield',
          enemy: makeAegisEnemy({
            radius: r,
            hp: 0,
            maxHp: 42,
            shield: 31,
            maxShield: 155,
            shieldBlocksPierce,
          }),
        },
        {
          label: 'dead hp=-5 with 10% shield',
          enemy: makeAegisEnemy({
            radius: r,
            hp: -5,
            maxHp: 42,
            shield: 15.5,
            maxShield: 155,
            shieldBlocksPierce,
          }),
        },
        {
          label: 'NaN hp with 15% shield',
          enemy: makeAegisEnemy({
            radius: r,
            hp: Number.NaN,
            maxHp: 42,
            shield: 20,
            maxShield: 155,
            shieldBlocksPierce,
          }),
        },
        {
          label: '+Infinity hp with 15% shield',
          enemy: makeAegisEnemy({
            radius: r,
            hp: Number.POSITIVE_INFINITY,
            maxHp: 42,
            shield: 20,
            maxShield: 155,
            shieldBlocksPierce,
          }),
        },
        {
          label: 'zero maxShield',
          enemy: makeAegisEnemy({
            radius: r,
            shield: 10,
            maxShield: 0,
            shieldBlocksPierce,
          }),
        },
        {
          label: 'negative maxShield',
          enemy: makeAegisEnemy({
            radius: r,
            shield: 10,
            maxShield: -155,
            shieldBlocksPierce,
          }),
        },
        {
          label: 'NaN maxShield',
          enemy: makeAegisEnemy({
            radius: r,
            shield: 10,
            maxShield: Number.NaN,
            shieldBlocksPierce,
          }),
        },
        {
          label: '+Infinity maxShield',
          enemy: makeAegisEnemy({
            radius: r,
            shield: 10,
            maxShield: Number.POSITIVE_INFINITY,
            shieldBlocksPierce,
          }),
        },
      ];

      for (const tc of shieldedNonCrackingCases) {
        const res = renderAegis(tc.enemy, {
          flashEnabled: true,
          flashIntensity: 1,
          elapsedMs: tPeak,
        });
        expect(res.nanCount, `${tc.label} pierce=${shieldBlocksPierce}`).toBe(0);
        expect(
          extractStressFracturePair(res.bodyOps, r),
          `${tc.label} pierce=${shieldBlocksPierce}: zero fractures`,
        ).toHaveLength(0);
        expect(
          serializeOps(res.bodyOps),
          `${tc.label} pierce=${shieldBlocksPierce}: 100% bit-identical to healthy shield`,
        ).toBe(healthyBaseline);
      }

      // Broken shield / invalid shield cases (zero fractures & zero cyan barrier)
      const brokenCases: readonly {
        readonly label: string;
        readonly shield: number;
      }[] = [
        { label: 'shield=0', shield: 0 },
        { label: 'shield=-10', shield: -10 },
        { label: 'shield=NaN', shield: Number.NaN },
        { label: 'shield=+Infinity', shield: Number.POSITIVE_INFINITY },
        { label: 'shield=-Infinity', shield: Number.NEGATIVE_INFINITY },
      ];
      const brokenBaseline = serializeOps(
        renderAegis(
          makeAegisEnemy({ radius: r, shield: 0, maxShield: 155, shieldBlocksPierce }),
          { flashEnabled: true, flashIntensity: 1, elapsedMs: tPeak },
        ).bodyOps,
      );
      for (const bc of brokenCases) {
        const res = renderAegis(
          makeAegisEnemy({
            radius: r,
            shield: bc.shield,
            maxShield: 155,
            shieldBlocksPierce,
          }),
          { flashEnabled: true, flashIntensity: 1, elapsedMs: tPeak },
        );
        expect(res.nanCount, `${bc.label} pierce=${shieldBlocksPierce}`).toBe(0);
        expect(
          extractStressFracturePair(res.bodyOps, r),
          `${bc.label} pierce=${shieldBlocksPierce}: zero fractures`,
        ).toHaveLength(0);
        expect(
          res.bodyOps.filter((o) => o.color === AEGIS_CYAN_FLASH_CSS),
          `${bc.label} pierce=${shieldBlocksPierce}: zero cyan barrier`,
        ).toHaveLength(0);
        expect(
          serializeOps(res.bodyOps),
          `${bc.label} pierce=${shieldBlocksPierce}: bit-identical to broken baseline`,
        ).toBe(brokenBaseline);
      }
    }

    // Other species at 20% shield never emit slag-aegis stress fractures
    const otherSpecies = [
      { species: 'slag-carapace', kind: 'armored' as const },
      { species: 'scorch-hexer', kind: 'spitter' as const },
      { species: 'ash-warder', kind: 'armored' as const },
      { species: 'flare-skitter', kind: 'rusher' as const },
      { species: 'cinder-brood', kind: 'splitter' as const },
      { species: 'kiln-ram', kind: 'crawler' as const },
    ] as const;
    for (const s of otherSpecies) {
      expect(
        isSlagAegisShieldCracking({ kind: s.species, shield: 20, maxShield: 100 }),
        s.species,
      ).toBe(false);
      const resPeak = renderAegis(
        makeAegisEnemy({
          species: s.species,
          kind: s.kind,
          radius: 18,
          hp: 50,
          maxHp: 100,
          enraged: false,
          shield: 20,
          maxShield: 100,
        }),
        { flashEnabled: true, flashIntensity: 1, elapsedMs: tPeak },
      );
      const resTrough = renderAegis(
        makeAegisEnemy({
          species: s.species,
          kind: s.kind,
          radius: 18,
          hp: 50,
          maxHp: 100,
          enraged: false,
          shield: 20,
          maxShield: 100,
        }),
        {
          flashEnabled: true,
          flashIntensity: 1,
          elapsedMs: (1000 / SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ) * 0.75,
        },
      );
      expect(resPeak.nanCount, s.species).toBe(0);
      expect(
        resPeak.bodyOps.filter((o) => o.op === 'stroke' && o.color === AEGIS_CRACK_FLASH_CSS),
        `${s.species}: zero #FDE68A stress fracture strokes`,
      ).toHaveLength(0);
      expect(
        serializeOps(resPeak.bodyOps),
        `${s.species}: zero 1.8Hz slag-aegis fracture oscillation`,
      ).toBe(serializeOps(resTrough.bodyOps));
    }
  });

  it('3. Non-negative 1.8Hz (<2.0Hz) pulse never shrinks below baseline; dual-path reducedMotion, Flash-OFF & non-finite elapsedMs stay 0Hz/0-NaN', () => {
    expect(SLAG_AEGIS_SHIELD_CRACK_RATIO).toBe(0.3);
    expect(SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ).toBe(1.8);
    expect(SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ).toBeLessThan(2.0);
    expect(SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX).toBe(0xd99226);
    expect(SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX).toBe(0xfde68a);

    const r = 20;
    const periodMs = 1000 / SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ;
    const tTrough = periodMs * 0.75; // sin = -1 -> pulse01 = 0
    const tMid = 0; // sin = 0 -> pulse01 = 0.5
    const tPeak = periodMs * 0.25; // sin = +1 -> pulse01 = 1
    const enemy = makeAegisEnemy({ radius: r, hp: 42, maxHp: 42, shield: 30, maxShield: 155 });

    const offPair = extractStressFracturePair(
      renderAegis(enemy, { flashEnabled: false, flashIntensity: 0, elapsedMs: tPeak }).bodyOps,
      r,
    );
    const troughPair = extractStressFracturePair(
      renderAegis(enemy, { flashEnabled: true, flashIntensity: 1, elapsedMs: tTrough }).bodyOps,
      r,
    );
    const midPair = extractStressFracturePair(
      renderAegis(enemy, { flashEnabled: true, flashIntensity: 1, elapsedMs: tMid }).bodyOps,
      r,
    );
    const peakPair = extractStressFracturePair(
      renderAegis(enemy, { flashEnabled: true, flashIntensity: 1, elapsedMs: tPeak }).bodyOps,
      r,
    );

    expect(offPair).toHaveLength(2);
    expect(troughPair).toHaveLength(2);
    expect(midPair).toHaveLength(2);
    expect(peakPair).toHaveLength(2);

    // Non-negative width growth: baseline 1.7 <= trough 1.7 < mid 1.85 < peak 2.0
    expect(offPair[1]!.lineWidth).toBeCloseTo(1.7, 6);
    expect(troughPair[1]!.lineWidth).toBeCloseTo(1.7, 6);
    expect(midPair[1]!.lineWidth).toBeCloseTo(1.85, 6);
    expect(peakPair[1]!.lineWidth).toBeCloseTo(2.0, 6);
    expect(troughPair[0]!.lineWidth).toBeCloseTo(3.7, 6);
    expect(midPair[0]!.lineWidth).toBeCloseTo(3.85, 6);
    expect(peakPair[0]!.lineWidth).toBeCloseTo(4.0, 6);

    // Non-negative alpha growth: 0.90 (OFF) < 0.95 (trough) < 0.97 (mid) < 0.99 (peak)
    expect(offPair[1]!.alpha).toBeCloseTo(0.9, 6);
    expect(troughPair[1]!.alpha).toBeCloseTo(0.95, 6);
    expect(midPair[1]!.alpha).toBeCloseTo(0.97, 6);
    expect(peakPair[1]!.alpha).toBeCloseTo(0.99, 6);

    // reducedMotion=true via pipeline.accessibility.reducedMotion -> strictly 0Hz across full cycle
    const rmBaselineOps = renderAegis(enemy, {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: true,
      elapsedMs: tTrough,
    }).bodyOps;
    const rmBaseline = serializeOps(rmBaselineOps);
    const rmFracture = extractStressFracturePair(rmBaselineOps, r);
    expect(rmFracture[1]!.lineWidth).toBeCloseTo(1.7, 6);
    expect(rmFracture[1]!.alpha).toBeCloseTo(0.95, 6);
    expect(rmFracture[1]!.color).toBe(AEGIS_CRACK_FLASH_CSS);

    for (const frac of [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875]) {
      const sample = renderAegis(enemy, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
        elapsedMs: periodMs * frac,
      });
      expect(sample.nanCount).toBe(0);
      expect(serializeOps(sample.bodyOps), `pipeline RM=true frac=${frac}`).toBe(rmBaseline);
    }

    // reducedMotion=true via options.reducedMotion (when pipeline.accessibility.reducedMotion=false)
    for (const frac of [0, 0.25, 0.5, 0.75]) {
      const sample = renderAegis(enemy, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
        optionsReducedMotion: true,
        elapsedMs: periodMs * frac,
      });
      expect(sample.nanCount).toBe(0);
      expect(serializeOps(sample.bodyOps), `options RM=true frac=${frac}`).toBe(rmBaseline);
    }

    // Flash-OFF -> strictly 0Hz across full cycle
    const offBaseline = serializeOps(
      renderAegis(enemy, {
        flashEnabled: false,
        flashIntensity: 0,
        reducedMotion: false,
        elapsedMs: tTrough,
      }).bodyOps,
    );
    for (const frac of [0, 0.25, 0.5, 0.75]) {
      const sample = renderAegis(enemy, {
        flashEnabled: false,
        flashIntensity: 0,
        reducedMotion: false,
        elapsedMs: periodMs * frac,
      });
      expect(sample.nanCount).toBe(0);
      expect(serializeOps(sample.bodyOps), `Flash-OFF frac=${frac}`).toBe(offBaseline);
    }

    // Non-finite elapsedMs -> 0 NaN & falls back cleanly to t=0 (mid phase)
    for (const badMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = renderAegis(enemy, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
        elapsedMs: badMs,
      });
      expect(res.nanCount, `elapsedMs=${String(badMs)}`).toBe(0);
      const pair = extractStressFracturePair(res.bodyOps, r);
      expect(pair).toHaveLength(2);
      expect(pair[1]!.lineWidth).toBeCloseTo(midPair[1]!.lineWidth, 6);
      expect(pair[1]!.alpha).toBeCloseTo(midPair[1]!.alpha, 6);
    }
  });

  it('4. 101-step 0%..100% dual-phase monotonicity (0 float & 8-bit inversions, smooth 0%->1% ramp) & WCAG >= 5.0:1 vs backed surfaces', () => {
    const r = 20;
    const periodMs = 1000 / SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ;
    const enemy = makeAegisEnemy({ radius: r, hp: 42, maxHp: 42, shield: 30, maxShield: 155 });
    const backingRgb = unpackHex(0x0e1116);

    for (const phase of [
      { label: 'trough', elapsedMs: periodMs * 0.75 },
      { label: 'peak', elapsedMs: periodMs * 0.25 },
    ]) {
      let prevRawLum = -1;
      const prevFloatLum = DARK_SURFACES.map(() => -1);
      const prev8BitLum = DARK_SURFACES.map(() => -1);
      let lumAt0 = 0;
      let lumAt1 = 0;

      for (let step = 0; step <= 100; step += 1) {
        const fi = step / 100;
        const { bodyOps, nanCount } = renderAegis(enemy, {
          flashEnabled: step > 0,
          flashIntensity: fi,
          elapsedMs: phase.elapsedMs,
        });
        expect(nanCount).toBe(0);
        const pair = extractStressFracturePair(bodyOps, r);
        expect(pair).toHaveLength(2);
        const fg = pair[1]!;

        if (step === 0) {
          expect(fg.color).toBe(AEGIS_CRACK_STEADY_CSS);
          expect(rgbLum(unpackHex(SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX))).toBeLessThanOrEqual(0.55);
        } else if (step === 100) {
          expect(fg.color).toBe(AEGIS_CRACK_FLASH_CSS);
        }

        const hex = parseCssHex(fg.color);
        expect(hex, `valid hex at ${phase.label} step=${step}`).not.toBeNull();
        const rgb = unpackHex(hex!);
        const rawL = rgbLum(rgb);
        expect(rawL, `${phase.label} raw lum step=${step}`).toBeGreaterThanOrEqual(
          prevRawLum - 1e-12,
        );
        prevRawLum = rawL;

        for (let sIdx = 0; sIdx < DARK_SURFACES.length; sIdx += 1) {
          const surface = DARK_SURFACES[sIdx]!;
          const fl = rgbLum(blendFloat(rgb, fg.alpha, surface.rgb));
          const b8 = rgbLum(blend8Bit(rgb, fg.alpha, surface.rgb));
          expect(
            fl,
            `${phase.label} float lum on ${surface.label} step=${step}`,
          ).toBeGreaterThanOrEqual(prevFloatLum[sIdx]! - 1e-12);
          expect(
            b8,
            `${phase.label} 8-bit lum on ${surface.label} step=${step}`,
          ).toBeGreaterThanOrEqual(prev8BitLum[sIdx]! - 1e-12);
          prevFloatLum[sIdx] = fl;
          prev8BitLum[sIdx] = b8;
          if (sIdx === 0 && step === 0) {
            lumAt0 = fl;
          } else if (sIdx === 0 && step === 1) {
            lumAt1 = fl;
          }
        }

        // WCAG contrast vs direct #0E1116 backing (float & 8-bit)
        const crBackingF = contrastRatio(
          rgbLum(blendFloat(rgb, fg.alpha, backingRgb)),
          rgbLum(backingRgb),
        );
        const crBacking8 = contrastRatio(
          rgbLum(blend8Bit(rgb, fg.alpha, backingRgb)),
          rgbLum(backingRgb),
        );
        expect(crBackingF, `${phase.label} float CR vs backing step=${step}`).toBeGreaterThanOrEqual(
          6.0,
        );
        expect(crBacking8, `${phase.label} 8-bit CR vs backing step=${step}`).toBeGreaterThanOrEqual(
          6.0,
        );

        // WCAG contrast vs #0E1116@0.88 over hull / bright asphalt / hazard stripe
        for (const surf of ROAD_BACKED_SURFACES) {
          const effBgF = blendFloat(backingRgb, 0.88, surf.rgb);
          const effBg8 = blend8Bit(backingRgb, 0.88, surf.rgb);
          const crF = contrastRatio(rgbLum(blendFloat(rgb, fg.alpha, effBgF)), rgbLum(effBgF));
          const cr8 = contrastRatio(rgbLum(blend8Bit(rgb, fg.alpha, effBg8)), rgbLum(effBg8));
          expect(
            crF,
            `${phase.label} float CR over backed ${surf.label} step=${step}`,
          ).toBeGreaterThanOrEqual(5.0);
          expect(
            cr8,
            `${phase.label} 8-bit CR over backed ${surf.label} step=${step}`,
          ).toBeGreaterThanOrEqual(5.0);
        }
      }

      // Smooth 0% -> 1% ramp (zero visual cliff)
      expect(lumAt1 - lumAt0, `${phase.label} smooth 0%->1% ramp`).toBeLessThan(0.015);
    }
  });

  it('5. End-to-end adaptSimStateToRenderSnapshot -> CanvasRenderer renders stress fractures ONLY for alive <=30% slag-aegis', () => {
    const state = createSimState(10042);
    const makeSimAegis = (id: number, x: number, hp: number, shield: number): Asher => ({
      id,
      kind: 'slag-aegis',
      name: '炉盾前卫',
      archetype: 'armored' as AsherArchetype,
      x,
      y: 340,
      vx: 0,
      vy: 24,
      radius: 20,
      hp,
      maxHp: 42,
      shield,
      maxShield: 155,
      shieldBlocksPierce: true,
      armor: 0,
      hardness: 0.95,
      speed: 24,
      contactDamage: 12,
      reward: 18,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });

    state.ashers = [
      makeSimAegis(1, 130, 42, 45), // alive, 29.03% <= 30% -> MUST fracture
      makeSimAegis(2, 220, 42, 100), // alive, 64.52% > 30% -> healthy, NO fracture
      makeSimAegis(3, 310, 42, 0), // alive, broken shield -> NO fracture
      makeSimAegis(4, 400, 0, 30), // dead hp=0 with 19.35% shield -> NO fracture
    ];

    const snap = adaptSimStateToRenderSnapshot(state);
    const spy = createCanvasSpy();
    const a11y: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      shakeEnabled: false,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    const pipeline = new FeedbackPipeline({ seed: 10002, accessibility: a11y });
    const renderer = new CanvasRenderer();
    renderer.render(spy.ctx, snap, pipeline, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
    });
    expect(spy.getNanCount()).toBe(0);
    expect(spy.getSaveDepth()).toBe(0);

    for (const [x, expectedCount] of [
      [130, 2],
      [220, 0],
      [310, 0],
      [400, 0],
    ] as const) {
      const unitOps = spy.ops.filter(
        (o) => Math.abs(o.tx - x) < 1e-3 && Math.abs(o.ty - 340) < 1e-3,
      );
      const fractures = extractStressFracturePair(unitOps, 20);
      expect(fractures.length, `unit at x=${x}: expected ${expectedCount} fracture ops`).toBe(
        expectedCount,
      );
    }
  });

  it('6. Source-level SSOT, zero-GC & hygiene audit on src/render/canvasRenderer.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(src).toContain('isSlagAegisShieldCracking');
    expect(src).toContain('SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ');
    expect(src).toContain('SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX');
    expect(src).toContain('SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX');
    expect(src).toContain('SLAG_AEGIS_SHIELD_CRACK_SCRATCH');
    expect(src).toContain('aegisShieldCrack');

    // Code hygiene checks
    expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(src).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable/);
    expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src).not.toMatch(/\bconsole\s*\.\s*log\b/);
  });
});
