import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BOSS_WARNING_LEAD_TICKS,
  getTidebringerWarningLeadTicks,
} from '../src/data/tidebringers.ts';
import {
  BOSS_FIXED_DT_MS,
  BossPresentationController,
} from '../src/render/bossPresentation.ts';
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
import { createSimState, stepSim } from '../src/sim/engine.ts';
import {
  beginTide,
  getDefaultTideConfig,
  makeWardenSpec,
} from '../src/sim/tide.ts';
import type { PendingSpawn } from '../src/sim/types.ts';

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];
type ArcRecord = readonly [number, number, number, number, number];

const SPECIES_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const SPECIES_INTERIOR_DARK_CSS = '#161A22';
const SPECIES_INTERIOR_FURNACE_CSS = '#181312';
const AEGIS_CYAN_FLASH_CSS = '#67E8F9';
const AEGIS_CYAN_STEADY_CSS = '#5EA3CC';
const AMBER_ACCENT_FLASH_CSS = '#FBA83C';
const AMBER_ACCENT_STEADY_CSS = '#D99226';
const AMBER_CORE_FLASH_CSS = '#FEF08A';
const AMBER_CORE_STEADY_CSS = '#EAB34C';

const DEFAULT_ROAD: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 0,
  bottom: 960,
  orientation: 'vertical',
};

const BACKED_SURFACES: readonly { readonly label: string; readonly rgb: RgbTuple }[] = [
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

function cssLum(css: string): number {
  const hex = parseCssHex(css);
  if (hex === null) {
    return -1;
  }
  return rgbLum(unpackHex(hex));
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
  readonly subpaths: readonly (readonly Point2D[])[];
  readonly points: readonly Point2D[];
  readonly arcs: readonly ArcRecord[];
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
  };
  const stack: CtxState[] = [];
  let curPts: Point2D[] = [];
  let curSubpathsList: Point2D[][] = [];
  let curArcs: ArcRecord[] = [];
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
      curSubpathsList = [];
      curArcs = [];
      curSubpaths = 0;
    },
    moveTo(x: number, y: number): void {
      checkFinite(x, y);
      curSubpaths += 1;
      const pt: Point2D = [x, y];
      curSubpathsList.push([pt]);
      curPts.push(pt);
    },
    lineTo(x: number, y: number): void {
      checkFinite(x, y);
      const pt: Point2D = [x, y];
      if (curSubpathsList.length === 0) {
        curSubpathsList.push([pt]);
      } else {
        curSubpathsList[curSubpathsList.length - 1]!.push(pt);
      }
      curPts.push(pt);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      checkFinite(cpx, cpy, x, y);
      const pt: Point2D = [x, y];
      if (curSubpathsList.length === 0) {
        curSubpathsList.push([pt]);
      } else {
        curSubpathsList[curSubpathsList.length - 1]!.push(pt);
      }
      curPts.push(pt);
    },
    closePath(): void {},
    arc(x: number, y: number, r: number, sAngle: number, eAngle: number): void {
      checkFinite(x, y, r, sAngle, eAngle);
      curArcs.push([x, y, r, sAngle, eAngle]);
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
        subpaths: curSubpathsList.map((sp) => sp.slice()),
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
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        subpathCount: curSubpaths,
        subpaths: curSubpathsList.map((sp) => sp.slice()),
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
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        subpathCount: 0,
        subpaths: [],
        points: [],
        arcs: [],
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
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    getNanCount: () => nanCount,
    getSaveDepth: () => stack.length,
    clear: () => {
      ops.length = 0;
      seq = 0;
    },
  };
}

function makeAegisEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'aegis-102',
    kind: 'armored',
    species: 'slag-aegis',
    x: 270,
    y: 420,
    vx: 0,
    vy: 24,
    radius: 18,
    hp: 42,
    maxHp: 42,
    shield: 0,
    maxShield: 155,
    shieldBlocksPierce: true,
    ...overrides,
  };
}

function makeWorld(
  enemies: readonly RenderEnemySnapshot[],
  elapsedMs = 1000,
): RenderWorldSnapshot {
  return {
    tick: 60,
    elapsedMs,
    width: 540,
    height: 960,
    road: DEFAULT_ROAD,
    phase: 'combat',
    tide: 6,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 10,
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
    readonly elapsedMs?: number;
  } = {},
): {
  readonly bodyOps: readonly SpyDrawOp[];
  readonly detailOps: readonly SpyDrawOp[];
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
    reducedMotion: false,
  };
  const pipeline = new FeedbackPipeline({ seed: 10201, accessibility: a11y });
  const renderer = new CanvasRenderer();
  renderer.render(spy.ctx, makeWorld([enemy], opts.elapsedMs ?? 1000), pipeline, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
  });

  const bodyOps = spy.ops.filter(
    (o) => Math.abs(o.tx - enemy.x) < 1e-3 && Math.abs(o.ty - enemy.y) < 1e-3,
  );
  const recessOp = bodyOps.find((o) => o.op === 'fill' && o.color === SPECIES_INTERIOR_DARK_CSS);
  expect(recessOp, 'slag-aegis dark recess anchor (#161A22) must exist').toBeDefined();
  const detailOps = bodyOps.filter((o) => o.order > recessOp!.order);
  return {
    bodyOps,
    detailOps,
    nanCount: spy.getNanCount(),
    saveDepth: spy.getSaveDepth(),
  };
}

function countDarkAfterBright(ops: readonly SpyDrawOp[]): number {
  let seenBright = false;
  let violations = 0;
  for (let i = 0; i < ops.length; i += 1) {
    const lum = cssLum(ops[i]!.color);
    if (lum >= 0.2) {
      seenBright = true;
    } else if (lum >= 0 && lum < 0.05 && seenBright) {
      violations += 1;
    }
  }
  return violations;
}

function subpathEquals(actual: readonly Point2D[], expected: readonly Point2D[]): boolean {
  if (actual.length !== expected.length) {
    return false;
  }
  for (let i = 0; i < actual.length; i += 1) {
    if (
      Math.abs(actual[i]![0] - expected[i]![0]) >= 1e-3 ||
      Math.abs(actual[i]![1] - expected[i]![1]) >= 1e-3
    ) {
      return false;
    }
  }
  return true;
}

function hasTwinBastionStripeSubpaths(op: SpyDrawOp, r: number): boolean {
  if (op.op !== 'stroke') {
    return false;
  }
  const topStripe: readonly Point2D[] = [
    [-r * 0.66, -r * 0.52],
    [r * 0.44, -r * 0.52],
  ];
  const botStripe: readonly Point2D[] = [
    [-r * 0.66, r * 0.52],
    [r * 0.44, r * 0.52],
  ];
  return (
    op.subpaths.some((sp) => subpathEquals(sp, topStripe)) &&
    op.subpaths.some((sp) => subpathEquals(sp, botStripe))
  );
}

function hasShatterFlankCrackSubpaths(op: SpyDrawOp, r: number): boolean {
  if (op.op !== 'stroke') {
    return false;
  }
  const topCrack: readonly Point2D[] = [
    [r * 0.2, -r * 0.62],
    [0, -r * 0.34],
    [-r * 0.24, -r * 0.56],
  ];
  const botCrack: readonly Point2D[] = [
    [r * 0.2, r * 0.62],
    [0, r * 0.34],
    [-r * 0.24, r * 0.56],
  ];
  return (
    op.subpaths.some((sp) => subpathEquals(sp, topCrack)) &&
    op.subpaths.some((sp) => subpathEquals(sp, botCrack))
  );
}

function isCenteredCircleOp(op: SpyDrawOp, expectedRadius: number): boolean {
  if (op.op !== 'fill' || op.arcs.length !== 1) {
    return false;
  }
  const [cx, cy, rad] = op.arcs[0]!;
  return Math.abs(cx) < 1e-3 && Math.abs(cy) < 1e-3 && Math.abs(rad - expectedRadius) < 1e-3;
}

describe('Item 1 [R102-P1-3 P1]: Canvas2D #7 slag-aegis broken-shield 2-Pass order, dark circle non-occlusion & shatter flank crack backing', () => {
  it('1A. guarantees darkAfterBright === 0 across broken-shield, healthy-shield, and low-shield <=30% for r=6, 10, 14, 18, 24, 32 and Flash OFF/ON', () => {
    const radii = [6, 10, 14, 18, 24, 32] as const;
    const shieldCases = [
      { label: 'broken shield=0', shield: 0, maxShield: 155 },
      { label: 'low shield=30 (<=30% cracking)', shield: 30, maxShield: 155 },
      { label: 'healthy shield=155', shield: 155, maxShield: 155 },
    ] as const;
    const flashTiers = [
      { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 0 },
      { label: 'Flash-ON', flashEnabled: true, flashIntensity: 1 },
    ] as const;

    for (const r of radii) {
      for (const sc of shieldCases) {
        for (const shieldBlocksPierce of [true, false] as const) {
          for (const ft of flashTiers) {
            const { detailOps, nanCount, saveDepth } = renderAegis(
              makeAegisEnemy({
                radius: r,
                shield: sc.shield,
                maxShield: sc.maxShield,
                shieldBlocksPierce,
              }),
              {
                flashEnabled: ft.flashEnabled,
                flashIntensity: ft.flashIntensity,
                elapsedMs: 250,
              },
            );
            expect(nanCount).toBe(0);
            expect(saveDepth).toBe(0);
            expect(
              countDarkAfterBright(detailOps),
              `r=${r} ${sc.label} pierce=${shieldBlocksPierce} ${ft.label}: darkAfterBright must be 0`,
            ).toBe(0);
          }
        }
      }
    }
  });

  it('1B. draws broken-shield dark furnace circle (#181312, r*0.44) strictly BEFORE bright dorsal amber stripes so r=6..12 never bite through stripes', () => {
    for (const r of [6, 10, 18, 32] as const) {
      for (const flashOn of [false, true] as const) {
        const expectedAmber = flashOn ? AMBER_ACCENT_FLASH_CSS : AMBER_ACCENT_STEADY_CSS;
        const expectedCore = flashOn ? AMBER_CORE_FLASH_CSS : AMBER_CORE_STEADY_CSS;
        const { detailOps, nanCount, saveDepth } = renderAegis(
          makeAegisEnemy({ radius: r, shield: 0, maxShield: 155, shieldBlocksPierce: true }),
          { flashEnabled: flashOn, flashIntensity: flashOn ? 1 : 0 },
        );
        expect(nanCount).toBe(0);
        expect(saveDepth).toBe(0);

        // Zero cyan barrier when shield is broken
        expect(
          detailOps.filter(
            (o) => o.color === AEGIS_CYAN_FLASH_CSS || o.color === AEGIS_CYAN_STEADY_CSS,
          ),
        ).toHaveLength(0);

        const stripeBacking = detailOps.find(
          (o) => hasTwinBastionStripeSubpaths(o, r) && o.color === SPECIES_BACKING_CSS,
        );
        const furnaceDisc = detailOps.find(
          (o) => isCenteredCircleOp(o, r * 0.44) && o.color === SPECIES_INTERIOR_FURNACE_CSS,
        );
        const stripeBright = detailOps.find(
          (o) => hasTwinBastionStripeSubpaths(o, r) && o.color === expectedAmber,
        );
        const coreOuter = detailOps.find(
          (o) => isCenteredCircleOp(o, r * 0.3) && o.color === expectedAmber,
        );
        const coreInner = detailOps.find(
          (o) => isCenteredCircleOp(o, r * 0.16) && o.color === expectedCore,
        );

        expect(stripeBacking, `r=${r}: twin stripe dark backing`).toBeDefined();
        expect(furnaceDisc, `r=${r}: broken-shield dark furnace circle (#181312, 0.44r)`).toBeDefined();
        expect(stripeBright, `r=${r}: twin bright amber stripes`).toBeDefined();
        expect(coreOuter, `r=${r}: exposed amber core outer (0.30r)`).toBeDefined();
        expect(coreInner, `r=${r}: exposed amber core inner (0.16r)`).toBeDefined();

        expect(furnaceDisc!.alpha).toBeCloseTo(0.96, 6);
        expect(stripeBright!.lineWidth).toBeCloseTo(2.1, 5);

        // Confirm geometric bite-through risk exists for r < 13.125 (0.44r > 0.52r - 1.05)
        if (r < 13.125) {
          expect(r * 0.44).toBeGreaterThan(r * 0.52 - stripeBright!.lineWidth * 0.5);
        }

        // Furnace dark disc MUST be drawn strictly BEFORE both #0E1116 backing & bright dorsal stripes!
        expect(
          furnaceDisc!.order,
          `r=${r} flash=${flashOn}: furnace dark disc must precede #0E1116 backing`,
        ).toBeLessThan(stripeBacking!.order);
        expect(
          furnaceDisc!.order,
          `r=${r} flash=${flashOn}: furnace dark disc must precede bright amber dorsal stripes (zero bite-through)`,
        ).toBeLessThan(stripeBright!.order);
        expect(stripeBacking!.order).toBeLessThan(stripeBright!.order);
        expect(furnaceDisc!.order).toBeLessThan(coreOuter!.order);
        expect(coreOuter!.order).toBeLessThan(coreInner!.order);
      }
    }
  });

  it('1C. emits Pass-1 #0E1116 dark backing for broken-shield shatter flank cracks strictly before Pass-2 bright foregrounds with WCAG CR >= 3.05:1', () => {
    const backingRgb = unpackHex(0x0e1116);

    for (const r of [6, 10, 18, 32] as const) {
      for (const flashOn of [false, true] as const) {
        const expectedAmber = flashOn ? AMBER_ACCENT_FLASH_CSS : AMBER_ACCENT_STEADY_CSS;
        const { detailOps } = renderAegis(
          makeAegisEnemy({ radius: r, shield: 0, maxShield: 155 }),
          { flashEnabled: flashOn, flashIntensity: flashOn ? 1 : 0 },
        );

        const flankOps = detailOps.filter((o) => hasShatterFlankCrackSubpaths(o, r));
        expect(
          flankOps.length,
          `r=${r} flash=${flashOn}: shatter flank cracks must emit Pass-1 backing + Pass-2 foreground`,
        ).toBe(2);

        const [flankBacking, flankBright] = flankOps as [SpyDrawOp, SpyDrawOp];
        const stripeBright = detailOps.find(
          (o) => hasTwinBastionStripeSubpaths(o, r) && o.color === expectedAmber,
        )!;

        // Backing must be strictly in Pass-1 before ANY Pass-2 bright op
        expect(flankBacking.color).toBe(SPECIES_BACKING_CSS);
        expect(flankBacking.alpha).toBeCloseTo(0.88, 6);
        expect(flankBacking.lineWidth).toBeGreaterThanOrEqual(3.5);
        expect(flankBacking.lineWidth).toBeGreaterThanOrEqual(flankBright.lineWidth + 2.0);

        expect(flankBright.color).toBe(expectedAmber);
        expect(flankBright.lineWidth).toBeCloseTo(1.9, 5);
        expect(flankBright.subpathCount).toBe(2);

        expect(
          flankBacking.order,
          `r=${r}: flank crack Pass-1 backing must precede first Pass-2 bright op (dorsal stripes)`,
        ).toBeLessThan(stripeBright.order);
        expect(flankBacking.order).toBeLessThan(flankBright.order);

        // Exact detail op count in broken-shield: 2 Pass-1 dark ops (furnace disc + batched #0E1116 stroke) + 4 Pass-2 bright ops = 6
        expect(detailOps).toHaveLength(6);

        // WCAG 1.4.11 CR >= 3.05:1 (float & 8-bit) over hull, bright asphalt, and hazard stripe
        const fgRgb = unpackHex(parseCssHex(flankBright.color)!);
        for (const surf of BACKED_SURFACES) {
          const effBgF = blendFloat(backingRgb, flankBacking.alpha, surf.rgb);
          const effBg8 = blend8Bit(backingRgb, flankBacking.alpha, surf.rgb);
          const crF = contrastRatio(
            rgbLum(blendFloat(fgRgb, flankBright.alpha, effBgF)),
            rgbLum(effBgF),
          );
          const cr8 = contrastRatio(
            rgbLum(blend8Bit(fgRgb, flankBright.alpha, effBg8)),
            rgbLum(effBg8),
          );
          expect(crF, `r=${r} flash=${flashOn} float CR over ${surf.label}`).toBeGreaterThanOrEqual(
            3.05,
          );
          expect(cr8, `r=${r} flash=${flashOn} 8-bit CR over ${surf.label}`).toBeGreaterThanOrEqual(
            3.05,
          );
        }

        // Explicit isolation check: when hasShield === true (healthy & low-shield <=30%), Pass-1 MUST NOT emit shatter flank crack subpaths or furnace disc
        for (const shieldAmt of [155, 30] as const) {
          const shielded = renderAegis(
            makeAegisEnemy({ radius: r, shield: shieldAmt, maxShield: 155 }),
            { flashEnabled: flashOn, flashIntensity: flashOn ? 1 : 0 },
          );
          expect(
            shielded.detailOps.filter((o) => hasShatterFlankCrackSubpaths(o, r)),
            `r=${r} shield=${shieldAmt} flash=${flashOn}: shielded aegis must not emit shatter flank cracks`,
          ).toHaveLength(0);
          const shieldedStripeBacking = shielded.detailOps.find(
            (o) => hasTwinBastionStripeSubpaths(o, r) && o.color === SPECIES_BACKING_CSS,
          );
          expect(shieldedStripeBacking).toBeDefined();
          expect(
            shieldedStripeBacking!.subpathCount,
            `r=${r} shield=${shieldAmt}: Pass-1 stripe backing must contain only 2 dorsal stripe subpaths (no shatter flank cracks)`,
          ).toBe(2);
          expect(
            shielded.detailOps.filter(
              (o) => isCenteredCircleOp(o, r * 0.44) && o.color === SPECIES_INTERIOR_FURNACE_CSS,
            ),
            `r=${r} shield=${shieldAmt}: shielded aegis must not draw broken-shield furnace disc`,
          ).toHaveLength(0);
        }
      }
    }
  });
});

describe('Item 2 [R61-C1-1 P2]: simAdapter bossWarningProgress reuses SSOT getTidebringerWarningLeadTicks', () => {
  it('2A. computes T20 Ashencrown (90-tick lead) bossWarningProgress === 0 at 90, 0.5 at 45, 1 at 0 and stays 1:1 with BossPresentationController across live T20 ticks', () => {
    expect(getTidebringerWarningLeadTicks('tidebringer-ashencrown')).toBe(90);

    // Direct tick-boundary checks on T20 state with canonical pendingSpawns
    const state = createSimState(10220, { totalTides: 20, enableUpgrades: false, maxHp: 5000 });
    beginTide(state, 20, [], getDefaultTideConfig);

    state.tideState.bossWarningTicksLeft = 90;
    state.tideState.bossWarningName = '终烬执潮者';
    const snapAt90 = adaptSimStateToRenderSnapshot(state);
    expect(snapAt90.bossWarningActive).toBe(true);
    expect(
      snapAt90.bossWarningProgress,
      'T20 Ashencrown at bossWarningTicksLeft=90 must be 0 (not 0.25 from hardcoded 120)',
    ).toBeCloseTo(0, 6);

    state.tideState.bossWarningTicksLeft = 45;
    const snapAt45 = adaptSimStateToRenderSnapshot(state);
    expect(snapAt45.bossWarningProgress, 'T20 Ashencrown at 45 ticks must be 0.5').toBeCloseTo(
      0.5,
      6,
    );

    state.tideState.bossWarningTicksLeft = 0;
    const snapAt0 = adaptSimStateToRenderSnapshot(state);
    expect(snapAt0.bossWarningActive).toBe(true);
    expect(snapAt0.bossWarningProgress, 'T20 Ashencrown at 0 ticks must be 1').toBeCloseTo(1, 6);

    // Live simulation lockstep against BossPresentationController for all 90 warning ticks of T20
    const liveSim = createSimState(10221, { totalTides: 20, enableUpgrades: false, maxHp: 5000 });
    beginTide(liveSim, 20, [], getDefaultTideConfig);
    const presCtrl = new BossPresentationController();
    const idleInput = { aimX: 270, aimY: 200, holdFire: false };

    let prevProgress = -1;
    let matchedTicks = 0;
    for (let t = 1; t <= 90; t += 1) {
      stepSim(liveSim, idleInput);
      const snap = adaptSimStateToRenderSnapshot(liveSim);
      const activeBoss = liveSim.ashers.find((a) => a.isBoss) ?? null;
      const pres = presCtrl.update(
        {
          tide: liveSim.tide,
          tideTick: liveSim.tideState.tideTick,
          pendingSpawns: liveSim.tideState.pendingSpawns,
          activeBoss: activeBoss
            ? {
                id: activeBoss.id,
                name: activeBoss.name,
                tidebringerId: activeBoss.tidebringerId,
                x: activeBoss.x,
                y: activeBoss.y,
                radius: activeBoss.radius,
                hp: activeBoss.hp,
                maxHp: activeBoss.maxHp,
                shield: activeBoss.shield,
                maxShield: activeBoss.maxShield,
                formIndex: activeBoss.formIndex,
                entranceComplete: activeBoss.entranceComplete,
              }
            : null,
        },
        BOSS_FIXED_DT_MS,
      );

      if (t < 90) {
        expect(snap.bossWarningActive, `T20 tick=${t}`).toBe(true);
        expect(pres.warning.warningActive, `T20 pres tick=${t}`).toBe(true);
        expect(
          snap.bossWarningProgress,
          `T20 tick=${t}: simAdapter progress must match BossPresentationController 1:1`,
        ).toBeCloseTo(pres.warning.warningProgress, 6);
        expect(snap.bossWarningProgress).toBeGreaterThan(prevProgress);
        prevProgress = snap.bossWarningProgress ?? 0;
        matchedTicks += 1;
      } else {
        // Tick 90: bossWarningTicksLeft=0 -> progress === 1
        expect(snap.bossWarningActive).toBe(true);
        expect(snap.bossWarningProgress).toBeCloseTo(1, 6);
      }
    }
    expect(matchedTicks).toBe(89);
  });

  it('2B. preserves 120-tick progress for T5/T10/T15 standard Bosses (120->0, 60->0.5, 0->1), multi-Boss ordering & generic Bosses', () => {
    for (const tide of [5, 10, 15] as const) {
      const state = createSimState(10230 + tide, {
        totalTides: 20,
        enableUpgrades: false,
        maxHp: 5000,
      });
      beginTide(state, tide, [], getDefaultTideConfig);

      state.tideState.bossWarningName = '执潮者';
      state.tideState.bossWarningTicksLeft = 120;
      expect(adaptSimStateToRenderSnapshot(state).bossWarningProgress, `T${tide} @120`).toBeCloseTo(
        0,
        6,
      );

      state.tideState.bossWarningTicksLeft = 60;
      expect(adaptSimStateToRenderSnapshot(state).bossWarningProgress, `T${tide} @60`).toBeCloseTo(
        0.5,
        6,
      );

      state.tideState.bossWarningTicksLeft = 0;
      expect(adaptSimStateToRenderSnapshot(state).bossWarningProgress, `T${tide} @0`).toBeCloseTo(
        1,
        6,
      );
    }

    // Unsorted multi-Boss pendingSpawns: picks earliest upcoming boss (Ashencrown at tick 90 over Ironspine at tick 240)
    const multiState = createSimState(10240, { totalTides: 20, enableUpgrades: false });
    multiState.tide = 15;
    multiState.tideState.tideTick = 0;
    const ironSpec = makeWardenSpec(5);
    const ashenSpec = makeWardenSpec(20);
    const multiPending: PendingSpawn[] = [
      { spawnAtTick: 240, laneX: 270, spec: ironSpec },
      { spawnAtTick: 90, laneX: 270, spec: ashenSpec },
    ];
    multiState.tideState.pendingSpawns = multiPending;
    multiState.tideState.bossWarningName = ashenSpec.name;
    multiState.tideState.bossWarningTicksLeft = 90;
    expect(adaptSimStateToRenderSnapshot(multiState).bossWarningProgress).toBeCloseTo(0, 6);
    multiState.tideState.bossWarningTicksLeft = 45;
    expect(adaptSimStateToRenderSnapshot(multiState).bossWarningProgress).toBeCloseTo(0.5, 6);

    // Generic Boss (tidebringerId: undefined) on Tide 20 honors 120-tick SSOT fallback (parity with bossPresentation & sim/tide)
    const genericOnT20 = createSimState(10241, { totalTides: 20, enableUpgrades: false });
    genericOnT20.tide = 20;
    genericOnT20.tideState.tideTick = 80;
    genericOnT20.tideState.pendingSpawns = [
      {
        spawnAtTick: 200,
        laneX: 270,
        spec: { ...ironSpec, tidebringerId: undefined, name: '焦铁执潮者' },
      },
    ];
    genericOnT20.tideState.bossWarningName = '焦铁执潮者';
    genericOnT20.tideState.bossWarningTicksLeft = 120;
    expect(adaptSimStateToRenderSnapshot(genericOnT20).bossWarningProgress).toBeCloseTo(0, 6);
    genericOnT20.tideState.bossWarningTicksLeft = 60;
    expect(adaptSimStateToRenderSnapshot(genericOnT20).bossWarningProgress).toBeCloseTo(0.5, 6);
  });

  it('2C. falls back cleanly via TIDEBRINGER_BY_TIDE when pendingSpawns is empty and rejects hostile prototype IDs', () => {
    // Empty pendingSpawns on T20 -> resolves T20 Ashencrown 90-tick lead
    const t20Fallback = createSimState(10250, { totalTides: 20, enableUpgrades: false });
    t20Fallback.tide = 20;
    t20Fallback.tideState.pendingSpawns = [];
    t20Fallback.tideState.bossWarningName = '终烬执潮者';
    t20Fallback.tideState.bossWarningTicksLeft = 90;
    expect(adaptSimStateToRenderSnapshot(t20Fallback).bossWarningProgress).toBeCloseTo(0, 6);
    t20Fallback.tideState.bossWarningTicksLeft = 45;
    expect(adaptSimStateToRenderSnapshot(t20Fallback).bossWarningProgress).toBeCloseTo(0.5, 6);
    t20Fallback.tideState.bossWarningTicksLeft = 0;
    expect(adaptSimStateToRenderSnapshot(t20Fallback).bossWarningProgress).toBeCloseTo(1, 6);

    // Empty pendingSpawns on T5 -> 120-tick lead; on non-boss Tide 1 & NaN tide -> DEFAULT 120-tick lead
    for (const tide of [5, 1, Number.NaN] as const) {
      const fb = createSimState(10251, { totalTides: 20, enableUpgrades: false });
      fb.tide = tide;
      fb.tideState.pendingSpawns = [];
      fb.tideState.bossWarningName = '执潮者';
      fb.tideState.bossWarningTicksLeft = DEFAULT_BOSS_WARNING_LEAD_TICKS;
      expect(adaptSimStateToRenderSnapshot(fb).bossWarningProgress).toBeCloseTo(0, 6);
      fb.tideState.bossWarningTicksLeft = DEFAULT_BOSS_WARNING_LEAD_TICKS * 0.5;
      expect(adaptSimStateToRenderSnapshot(fb).bossWarningProgress).toBeCloseTo(0.5, 6);
    }

    // Hostile prototype-chain keys in pendingSpawns.spec.tidebringerId safely fall back to 120
    const baseSpec = makeWardenSpec(5);
    for (const badId of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__', '']) {
      const hostileState = createSimState(10252, { totalTides: 20, enableUpgrades: false });
      hostileState.tide = 20;
      hostileState.tideState.pendingSpawns = [
        {
          spawnAtTick: 200,
          laneX: 270,
          spec: { ...baseSpec, tidebringerId: badId as unknown as typeof baseSpec.tidebringerId },
        },
      ];
      hostileState.tideState.bossWarningName = '未知执潮者';
      hostileState.tideState.bossWarningTicksLeft = 60;
      const snap = adaptSimStateToRenderSnapshot(hostileState);
      expect(Number.isFinite(snap.bossWarningProgress)).toBe(true);
      expect(snap.bossWarningProgress).toBeCloseTo(0.5, 6);
    }
  });

  it('2D. fails closed on non-finite bossWarningTicksLeft, clamps extremes, reuses zero-GC snapshot, and enforces SSOT source hygiene', () => {
    const state = createSimState(10260, { totalTides: 20, enableUpgrades: false });
    beginTide(state, 20, [], getDefaultTideConfig);

    // Non-finite bossWarningTicksLeft with empty name -> inactive & progress 0
    for (const badTicks of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      state.tideState.bossWarningTicksLeft = badTicks;
      state.tideState.bossWarningName = '';
      const snapEmpty = adaptSimStateToRenderSnapshot(state);
      expect(snapEmpty.bossWarningActive, `empty name ticks=${String(badTicks)}`).toBe(false);
      expect(snapEmpty.bossWarningProgress, `empty name ticks=${String(badTicks)}`).toBe(0);

      // With active name -> progress MUST fail closed to 0 (never NaN, never 1 on -Infinity!)
      state.tideState.bossWarningName = '终烬执潮者';
      const snapNamed = adaptSimStateToRenderSnapshot(state);
      expect(snapNamed.bossWarningActive, `named ticks=${String(badTicks)}`).toBe(true);
      expect(Number.isFinite(snapNamed.bossWarningProgress)).toBe(true);
      expect(snapNamed.bossWarningProgress, `named ticks=${String(badTicks)}`).toBe(0);
    }

    // Extreme finite values clamp cleanly to [0, 1]
    state.tideState.bossWarningName = '终烬执潮者';
    state.tideState.bossWarningTicksLeft = 180;
    const snapRefA = adaptSimStateToRenderSnapshot(state);
    expect(snapRefA.bossWarningProgress).toBe(0);

    state.tideState.bossWarningTicksLeft = -25;
    const snapRefB = adaptSimStateToRenderSnapshot(state);
    expect(snapRefB.bossWarningProgress).toBe(1);
    // Zero-GC scratch snapshot reuse
    expect(snapRefB).toBe(snapRefA);

    // Non-combat phases suppress warning cleanly
    state.tideState.bossWarningTicksLeft = 45;
    for (const phase of ['intermission', 'defeat', 'victory'] as const) {
      state.phase = phase;
      const snapNonCombat = adaptSimStateToRenderSnapshot(state);
      expect(snapNonCombat.bossWarningActive).toBe(false);
      expect(snapNonCombat.bossWarningProgress).toBe(0);
    }

    // Static SSOT, zero-GC, and hygiene check on src/render/simAdapter.ts
    const adapterSrc = readFileSync(resolve(process.cwd(), 'src/render/simAdapter.ts'), 'utf8');
    expect(adapterSrc).toContain('getTidebringerWarningLeadTicks');
    expect(adapterSrc).toContain('resolveTidebringerForTide');
    expect(adapterSrc).not.toMatch(/\/\s*BOSS_WARNING_LEAD_TICKS\b/);
    expect(adapterSrc).not.toMatch(/pendingSpawns\.(?:find|filter|sort|map)\s*\(/);
    expect(adapterSrc).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(adapterSrc).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable/);
    expect(adapterSrc).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(adapterSrc).not.toMatch(/\bconsole\s*\.\s*log\b/);
  });

  it('2E. [R2 P1] locks live Endless Boss tides T25/T30/T35/T40 (90t wardenDelayTicks) 1:1 with BossPresentationController across all 90 ticks', () => {
    const idleInput = { aimX: 270, aimY: 200, holdFire: false };
    for (const tide of [25, 30, 35, 40] as const) {
      const liveSim = createSimState(10270 + tide, {
        totalTides: 60,
        enableUpgrades: false,
        maxHp: 10000,
      });
      beginTide(liveSim, tide, [], getDefaultTideConfig);
      const presCtrl = new BossPresentationController();

      let prevProgress = -1;
      let matchedTicks = 0;
      for (let t = 1; t <= 90; t += 1) {
        stepSim(liveSim, idleInput);
        const snap = adaptSimStateToRenderSnapshot(liveSim);
        const activeBoss = liveSim.ashers.find((a) => a.isBoss) ?? null;
        const pres = presCtrl.update(
          {
            tide: liveSim.tide,
            tideTick: liveSim.tideState.tideTick,
            pendingSpawns: liveSim.tideState.pendingSpawns,
            activeBoss: activeBoss
              ? {
                  id: activeBoss.id,
                  name: activeBoss.name,
                  tidebringerId: activeBoss.tidebringerId,
                  x: activeBoss.x,
                  y: activeBoss.y,
                  radius: activeBoss.radius,
                  hp: activeBoss.hp,
                  maxHp: activeBoss.maxHp,
                  shield: activeBoss.shield,
                  maxShield: activeBoss.maxShield,
                  formIndex: activeBoss.formIndex,
                  entranceComplete: activeBoss.entranceComplete,
                }
              : null,
          },
          BOSS_FIXED_DT_MS,
        );

        if (t < 90) {
          expect(snap.bossWarningActive, `T${tide} tick=${t}`).toBe(true);
          expect(pres.warning.warningActive, `T${tide} pres tick=${t}`).toBe(true);
          expect(
            snap.bossWarningProgress,
            `T${tide} tick=${t}: simAdapter progress must match BossPresentationController 1:1 (no +24.7pp 120t jump)`,
          ).toBeCloseTo(pres.warning.warningProgress, 6);
          expect(snap.bossWarningProgress, `T${tide} tick=${t}: exact 90t ramp`).toBeCloseTo(
            t / 90,
            6,
          );
          expect(snap.bossWarningProgress).toBeGreaterThan(prevProgress);
          prevProgress = snap.bossWarningProgress ?? 0;
          matchedTicks += 1;
        } else {
          // Tick 90: bossWarningTicksLeft === 0 -> progress === 1
          expect(snap.bossWarningActive, `T${tide} tick=90`).toBe(true);
          expect(snap.bossWarningProgress, `T${tide} tick=90`).toBeCloseTo(1, 6);
        }
      }
      expect(matchedTicks).toBe(89);
    }
  });

  it('2F. [R2 P2] supports Endless Boss tide fallback (T25/T30/T35/T40/T45 = 90t) on empty pendingSpawns while isolating NaN / 20.9 / 1 / non-Boss tides to 120t', () => {
    for (const tide of [25, 30, 35, 40, 45] as const) {
      const state = createSimState(10280 + tide, { totalTides: 60, enableUpgrades: false });
      state.tide = tide;
      state.tideState.pendingSpawns = [];
      state.tideState.bossWarningName = '无尽执潮者';

      state.tideState.bossWarningTicksLeft = 90;
      expect(
        adaptSimStateToRenderSnapshot(state).bossWarningProgress,
        `Endless T${tide} empty pendingSpawns @90t must be 0`,
      ).toBeCloseTo(0, 6);

      state.tideState.bossWarningTicksLeft = 45;
      expect(
        adaptSimStateToRenderSnapshot(state).bossWarningProgress,
        `Endless T${tide} empty pendingSpawns @45t must be 0.5`,
      ).toBeCloseTo(0.5, 6);

      state.tideState.bossWarningTicksLeft = 0;
      expect(
        adaptSimStateToRenderSnapshot(state).bossWarningProgress,
        `Endless T${tide} empty pendingSpawns @0t must be 1`,
      ).toBeCloseTo(1, 6);
    }

    // Invalid / fractional / non-Boss tides MUST isolate to DEFAULT_BOSS_WARNING_LEAD_TICKS (120t)
    const isolatedTides = [
      1,
      20.9,
      24,
      25.5,
      0,
      -5,
      1001,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ] as const;
    for (const tide of isolatedTides) {
      const state = createSimState(10290, { totalTides: 60, enableUpgrades: false });
      state.tide = tide;
      state.tideState.pendingSpawns = [];
      state.tideState.bossWarningName = '执潮者';

      state.tideState.bossWarningTicksLeft = 120;
      expect(
        adaptSimStateToRenderSnapshot(state).bossWarningProgress,
        `isolated tide=${String(tide)} @120t`,
      ).toBeCloseTo(0, 6);

      state.tideState.bossWarningTicksLeft = 90;
      expect(
        adaptSimStateToRenderSnapshot(state).bossWarningProgress,
        `isolated tide=${String(tide)} @90t must use 120t denominator (0.25), never 90t`,
      ).toBeCloseTo(0.25, 6);

      state.tideState.bossWarningTicksLeft = 60;
      expect(
        adaptSimStateToRenderSnapshot(state).bossWarningProgress,
        `isolated tide=${String(tide)} @60t`,
      ).toBeCloseTo(0.5, 6);
    }
  });

  it('2G. [R2 P1] clamps custom short-lead Boss (spawnAtTick=60) in 1:1 lockstep with BossPresentationController and guards spawnAtTick<=0/NaN', () => {
    const ironSpec = makeWardenSpec(5); // SSOT 120t
    const ashenSpec = makeWardenSpec(20); // SSOT 90t

    // 1. Custom short-lead Boss (spawnAtTick=60) truncates 120t denominator to 60t and matches BossPresentationController
    const shortLeadState = createSimState(10300, { totalTides: 20, enableUpgrades: false });
    shortLeadState.tide = 5;
    shortLeadState.tideState.tideTick = 10;
    shortLeadState.tideState.pendingSpawns = [{ spawnAtTick: 60, laneX: 270, spec: ironSpec }];
    shortLeadState.tideState.bossWarningName = ironSpec.name;
    shortLeadState.tideState.bossWarningTicksLeft = 50;

    const shortPresCtrl = new BossPresentationController();
    const shortPres = shortPresCtrl.update(
      {
        tide: shortLeadState.tide,
        tideTick: shortLeadState.tideState.tideTick,
        pendingSpawns: shortLeadState.tideState.pendingSpawns,
        activeBoss: null,
      },
      BOSS_FIXED_DT_MS,
    );
    const shortSnapAt50 = adaptSimStateToRenderSnapshot(shortLeadState);
    expect(shortSnapAt50.bossWarningProgress).toBeCloseTo(1 - 50 / 60, 6);
    expect(shortSnapAt50.bossWarningProgress).toBeCloseTo(shortPres.warning.warningProgress, 6);

    shortLeadState.tideState.bossWarningTicksLeft = 60;
    expect(adaptSimStateToRenderSnapshot(shortLeadState).bossWarningProgress).toBeCloseTo(0, 6);
    shortLeadState.tideState.bossWarningTicksLeft = 30;
    expect(adaptSimStateToRenderSnapshot(shortLeadState).bossWarningProgress).toBeCloseTo(0.5, 6);

    // 2. Edge guard: spawnAtTick <= 0 or NaN falls back cleanly to safeLeadTicks without divide-by-zero or 1-tick collapse
    const edgeState = createSimState(10305, { totalTides: 20, enableUpgrades: false });
    edgeState.tide = 5;
    edgeState.tideState.tideTick = 0;
    edgeState.tideState.pendingSpawns = [{ spawnAtTick: 0, laneX: 270, spec: ironSpec }];
    edgeState.tideState.bossWarningName = ironSpec.name;
    edgeState.tideState.bossWarningTicksLeft = 60;
    expect(adaptSimStateToRenderSnapshot(edgeState).bossWarningProgress).toBeCloseTo(0.5, 6);

    edgeState.tideState.pendingSpawns = [{ spawnAtTick: Number.NaN, laneX: 270, spec: ashenSpec }];
    edgeState.tideState.bossWarningTicksLeft = 45;
    const nanSpawnSnap = adaptSimStateToRenderSnapshot(edgeState);
    expect(Number.isFinite(nanSpawnSnap.bossWarningProgress)).toBe(true);
    expect(nanSpawnSnap.bossWarningProgress).toBeCloseTo(0.5, 6);
  });

  it('2H. [R2 P2] aligns multi-Boss queue priority strictly with findIncomingBossPendingSpawn (smallest delta>=0 > first delta<0)', () => {
    const ironSpec = makeWardenSpec(5); // SSOT 120t
    const ashenSpec = makeWardenSpec(20); // SSOT 90t

    // 1. Multi-Boss priority: due-now delta === 0 strictly beats later delta > 0 (aligns 1:1 with #359 R65-#3 findIncomingBossPendingSpawn)
    const priorityState = createSimState(10301, { totalTides: 20, enableUpgrades: false });
    priorityState.tide = 20;
    priorityState.tideState.tideTick = 90;
    priorityState.tideState.pendingSpawns = [
      { spawnAtTick: 90, laneX: 270, spec: ashenSpec }, // delta === 0 (90t)
      { spawnAtTick: 150, laneX: 270, spec: ironSpec }, // delta = 60 > 0 (120t)
    ];
    priorityState.tideState.bossWarningName = ashenSpec.name;
    priorityState.tideState.bossWarningTicksLeft = 0;

    const prioPresCtrl = new BossPresentationController();
    const prioPres = prioPresCtrl.update(
      {
        tide: priorityState.tide,
        tideTick: priorityState.tideState.tideTick,
        pendingSpawns: priorityState.tideState.pendingSpawns,
        activeBoss: null,
      },
      BOSS_FIXED_DT_MS,
    );
    const prioSnap = adaptSimStateToRenderSnapshot(priorityState);
    expect(
      prioSnap.bossWarningProgress,
      'delta===0 due-now Ashencrown (90t) must beat later delta=60 Ironspine (120t) and reach 1.0',
    ).toBeCloseTo(1, 6);
    expect(prioSnap.bossWarningProgress).toBeCloseTo(prioPres.warning.warningProgress, 6);

    // 1b. Non-zero delta === 0 denominator verification: picks 90t lead (45/90 = 0.5) over later 120t lead
    priorityState.tideState.bossWarningTicksLeft = 45;
    expect(adaptSimStateToRenderSnapshot(priorityState).bossWarningProgress).toBeCloseTo(0.5, 6);

    // 2. Secondary priority: when no delta > 0 exists, delta === 0 beats delta < 0
    const dueNowState = createSimState(10302, { totalTides: 20, enableUpgrades: false });
    dueNowState.tide = 5;
    dueNowState.tideState.tideTick = 90;
    dueNowState.tideState.pendingSpawns = [
      { spawnAtTick: 60, laneX: 270, spec: ironSpec }, // delta = -30 < 0 (clamped 60t)
      { spawnAtTick: 90, laneX: 270, spec: ashenSpec }, // delta === 0 (90t)
    ];
    dueNowState.tideState.bossWarningName = ashenSpec.name;
    dueNowState.tideState.bossWarningTicksLeft = 45;
    expect(
      adaptSimStateToRenderSnapshot(dueNowState).bossWarningProgress,
      'delta===0 Ashencrown (90t) must beat overdue delta=-30 entry (60t)',
    ).toBeCloseTo(0.5, 6);

    // 3. Tertiary fallback: when all pending Bosses have delta < 0, picks first overdue Boss in queue order (findNextPendingBoss)
    const overdueA = createSimState(10303, { totalTides: 20, enableUpgrades: false });
    overdueA.tide = 5;
    overdueA.tideState.tideTick = 200;
    overdueA.tideState.pendingSpawns = [
      { spawnAtTick: 90, laneX: 270, spec: ashenSpec }, // first overdue (delta = -110, 90t)
      { spawnAtTick: 180, laneX: 270, spec: ironSpec }, // second overdue (delta = -20, 120t)
    ];
    overdueA.tideState.bossWarningName = ashenSpec.name;
    overdueA.tideState.bossWarningTicksLeft = 45;
    expect(adaptSimStateToRenderSnapshot(overdueA).bossWarningProgress).toBeCloseTo(0.5, 6);

    const overdueB = createSimState(10304, { totalTides: 20, enableUpgrades: false });
    overdueB.tide = 20;
    overdueB.tideState.tideTick = 200;
    overdueB.tideState.pendingSpawns = [
      { spawnAtTick: 180, laneX: 270, spec: ironSpec }, // first overdue (delta = -20, 120t)
      { spawnAtTick: 90, laneX: 270, spec: ashenSpec }, // second overdue (delta = -110, 90t)
    ];
    overdueB.tideState.bossWarningName = ironSpec.name;
    overdueB.tideState.bossWarningTicksLeft = 60;
    expect(adaptSimStateToRenderSnapshot(overdueB).bossWarningProgress).toBeCloseTo(0.5, 6);
  });
});
