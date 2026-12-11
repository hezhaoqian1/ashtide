import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_CRIT_FLASH_HEX,
  ASH_WARDER_CRIT_HP_RATIO,
  ASH_WARDER_CRIT_PULSE_HZ,
  ASH_WARDER_CRIT_STEADY_HEX,
  ASH_WARDER_CRIT_VOID_HEX,
  isAshWarderCriticalAuraUnstable,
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
const WARDER_CRIT_STEADY_CSS = hexNumToCss(ASH_WARDER_CRIT_STEADY_HEX); // #38C9BC
const WARDER_CRIT_FLASH_CSS = hexNumToCss(ASH_WARDER_CRIT_FLASH_HEX); // #99F6E4
const WARDER_CRIT_VOID_CSS = hexNumToCss(ASH_WARDER_CRIT_VOID_HEX); // #0D151D
const WARDER_CREST_STEADY_CSS = '#74CFC4';
const WARDER_CREST_FLASH_CSS = '#CCFBF1';
const WARDER_TEAL_STEADY_CSS = '#2DA89D';
const WARDER_TEAL_FLASH_CSS = '#2DD4BF';

const DARK_SURFACES: readonly { readonly label: string; readonly rgb: RgbTuple }[] = [
  { label: '#0e1116', rgb: [0x0e, 0x11, 0x16] },
  { label: '#16222d', rgb: [0x16, 0x22, 0x2d] },
  { label: '#1e323d', rgb: [0x1e, 0x32, 0x3d] },
  { label: '#25282f', rgb: [0x25, 0x28, 0x2f] },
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
  readonly points: readonly Point2D[];
  readonly rect?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

interface CanvasSpy {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyDrawOp[];
  readonly getNanCount: () => number;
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
  };
}

const DEFAULT_ROAD: RenderRoadBounds = {
  left: 60,
  right: 480,
  top: 0,
  bottom: 840,
  orientation: 'vertical',
};

function makeWarderEnemy(
  overrides: Partial<RenderEnemySnapshot> = {},
): RenderEnemySnapshot {
  return {
    id: 'warder-r99',
    kind: 'armored',
    species: 'ash-warder',
    x: 270,
    y: 360,
    vx: 0,
    vy: 28,
    radius: 18,
    hp: 30,
    maxHp: 100,
    shield: 0,
    maxShield: 60,
    isBoss: false,
    hardness: 0.25,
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
    tide: 12,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 15,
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

function renderWarder(
  enemy: RenderEnemySnapshot,
  opts: {
    readonly flashEnabled?: boolean;
    readonly flashIntensity?: number;
    readonly reducedMotion?: boolean;
    readonly elapsedMs?: number;
  } = {},
): { readonly ops: SpyDrawOp[]; readonly nanCount: number; readonly bodyOps: SpyDrawOp[] } {
  const spy = createCanvasSpy();
  const a11y: AccessibilitySettings = {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: opts.flashEnabled ?? true,
    flashIntensity: opts.flashIntensity ?? 1,
    reducedMotion: opts.reducedMotion ?? false,
  };
  const pipeline = new FeedbackPipeline({ seed: 9901, accessibility: a11y });
  const renderer = new CanvasRenderer();
  const world = makeWorld([enemy], opts.elapsedMs ?? 0);
  renderer.render(spy.ctx, world, pipeline, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
  });

  // Body draws occur inside ctx.translate(enemy.x, enemy.y) + ctx.rotate(...)
  const bodyOps = spy.ops.filter(
    (o) => Math.abs(o.tx - enemy.x) < 1e-3 && Math.abs(o.ty - enemy.y) < 1e-3,
  );
  return { ops: spy.ops, nanCount: spy.getNanCount(), bodyOps };
}

interface DiamondMetrics {
  readonly op: SpyDrawOp;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

function extractCenterDiamonds(bodyOps: readonly SpyDrawOp[], r: number): DiamondMetrics[] {
  const expectedCx = -r * 0.06;
  const out: DiamondMetrics[] = [];
  for (const op of bodyOps) {
    if (op.op !== 'fill' || op.points.length !== 4) {
      continue;
    }
    const [p0, p1, p2, p3] = op.points as [Point2D, Point2D, Point2D, Point2D];
    const cx = (p0[0] + p1[0] + p2[0] + p3[0]) * 0.25;
    const cy = (p0[1] + p1[1] + p2[1] + p3[1]) * 0.25;
    // Central crystal sits at (-r * 0.06, 0), whereas recess plate is at (-r * 0.04, 0) and wing tips at y = ±1.2r
    if (Math.abs(cx - expectedCx) < 1e-3 && Math.abs(cy) < 1e-3) {
      const rx = Math.max(Math.abs(p0[0] - cx), Math.abs(p1[0] - cx));
      const ry = Math.max(Math.abs(p0[1] - cy), Math.abs(p1[1] - cy));
      if (rx > 0 && Math.abs(rx - ry) < 1e-3) {
        out.push({ op, cx, cy, radius: rx });
      }
    }
  }
  return out;
}

function serializeOps(ops: readonly SpyDrawOp[]): string {
  return JSON.stringify(
    ops.map((o) => ({
      op: o.op,
      c: o.color,
      a: Number(o.alpha.toFixed(6)),
      w: Number(o.lineWidth.toFixed(4)),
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

describe('Commit #64E — Canvas2D #9 ash-warder broken-shield critical <=40% hollow fractured crystal parity (35BA)', () => {
  it('1. Broken-shield critical <=40% renders Pass-1 dark backing -> Pass-2 fractured cyan-teal outer crystal -> Pass-3 nested #0D151D void (◆ -> ◇) with >=1.4px rim across all radii', () => {
    for (const r of [6, 10, 14, 18, 24, 32]) {
      for (const hp of [40, 20, 1]) {
        const enemy = makeWarderEnemy({ radius: r, hp, maxHp: 100, shield: 0 });
        expect(isAshWarderCriticalAuraUnstable({ ...enemy, kind: enemy.species })).toBe(true);

        const { bodyOps, nanCount } = renderWarder(enemy, {
          flashEnabled: true,
          flashIntensity: 1,
          elapsedMs: 135, // ~peak of 1.85Hz
        });
        expect(nanCount).toBe(0);

        const diamonds = extractCenterDiamonds(bodyOps, r);
        expect(diamonds.length, `r=${r} hp=${hp}: backing + outer + void = 3 center diamonds`).toBe(3);

        const [backing, outer, voidDiamond] = diamonds as [
          DiamondMetrics,
          DiamondMetrics,
          DiamondMetrics,
        ];

        // Strict Pass-1 -> Pass-2 -> Pass-3 draw order
        expect(backing.op.order).toBeLessThan(outer.op.order);
        expect(outer.op.order).toBeLessThan(voidDiamond.op.order);

        // Colors & alphas
        expect(backing.op.color).toBe(SPECIES_BACKING_CSS);
        expect(outer.op.color).toBe(WARDER_CRIT_FLASH_CSS);
        expect(outer.op.alpha).toBeGreaterThanOrEqual(0.9);
        expect(outer.op.alpha).toBeLessThanOrEqual(0.99);
        expect(voidDiamond.op.color).toBe(WARDER_CRIT_VOID_CSS);
        expect(voidDiamond.op.alpha).toBeCloseTo(0.96, 6);

        // Strict concentric nesting & visible rim >= 1.4px even at r=6
        const baseCrystalR = Math.max(3.8, r * 0.28);
        expect(outer.radius).toBeGreaterThanOrEqual(baseCrystalR - 1e-6);
        expect(backing.radius).toBeCloseTo(outer.radius + 1.8, 5);
        expect(voidDiamond.radius).toBeGreaterThanOrEqual(1.8 - 1e-6);
        expect(outer.radius - voidDiamond.radius).toBeGreaterThanOrEqual(1.4 - 1e-6);

        // Pass-1/Pass-2 integrity: anchor on sanctum recess plate (#16222D) and assert exact
        // 4 Pass-1 dark backings < 4 Pass-2 bright foregrounds < Pass-3 fracture void, with 0 trailing draws
        const recessPlateOp = bodyOps.find((o) => o.color === '#16222D');
        expect(recessPlateOp, `r=${r} hp=${hp}: sanctum recess plate present`).toBeDefined();
        const detailOps = bodyOps.filter((o) => o.order > recessPlateOp!.order);
        const detailBackingOrders = detailOps
          .filter((o) => o.color === SPECIES_BACKING_CSS)
          .map((o) => o.order);
        const detailBrightOrders = detailOps
          .filter(
            (o) =>
              o.color === WARDER_TEAL_FLASH_CSS ||
              o.color === WARDER_CREST_FLASH_CSS ||
              o.color === WARDER_CRIT_FLASH_CSS,
          )
          .map((o) => o.order);
        expect(detailBackingOrders.length, `r=${r} hp=${hp}: 4 Pass-1 dark backings`).toBe(4);
        expect(detailBrightOrders.length, `r=${r} hp=${hp}: 4 Pass-2 bright foregrounds`).toBe(4);
        expect(Math.max(...detailBackingOrders)).toBeLessThan(Math.min(...detailBrightOrders));
        expect(Math.max(...detailBrightOrders)).toBeLessThan(voidDiamond.op.order);
        expect(
          detailOps.filter((o) => o.order > voidDiamond.op.order).length,
          `r=${r} hp=${hp}: zero draws after Pass-3 fracture void`,
        ).toBe(0);
      }
    }
  });

  it('2. Fail-closed parity: shielded, >40% HP, dead, missing/non-finite HP/shield, and non-warder species emit zero #0D151D void and preserve bit-identical solid crystal', () => {
    const r = 18;
    const baseCrystalR = Math.max(3.8, r * 0.28);

    // 2a. Healthy / shielded / >40% / dead / malformed ash-warder cases
    const nonCriticalCases: readonly { readonly label: string; readonly enemy: RenderEnemySnapshot }[] = [
      { label: 'shielded at 20% HP', enemy: makeWarderEnemy({ radius: r, hp: 20, maxHp: 100, shield: 10 }) },
      { label: 'broken shield at 41% HP (> 0.40)', enemy: makeWarderEnemy({ radius: r, hp: 41, maxHp: 100, shield: 0 }) },
      { label: 'broken shield at 100% HP', enemy: makeWarderEnemy({ radius: r, hp: 100, maxHp: 100, shield: 0 }) },
      { label: 'dead hp=0', enemy: makeWarderEnemy({ radius: r, hp: 0, maxHp: 100, shield: 0 }) },
      { label: 'NaN shield', enemy: makeWarderEnemy({ radius: r, hp: 20, maxHp: 100, shield: Number.NaN }) },
      { label: 'NaN hp', enemy: makeWarderEnemy({ radius: r, hp: Number.NaN, maxHp: 100, shield: 0 }) },
      { label: 'zero maxHp', enemy: makeWarderEnemy({ radius: r, hp: 20, maxHp: 0, shield: 0 }) },
    ];

    for (const c of nonCriticalCases) {
      expect(
        isAshWarderCriticalAuraUnstable({ ...c.enemy, kind: c.enemy.species }),
        c.label,
      ).toBe(false);
      const { bodyOps, nanCount } = renderWarder(c.enemy, {
        flashEnabled: true,
        flashIntensity: 1,
        elapsedMs: 135,
      });
      expect(nanCount, c.label).toBe(0);
      expect(
        bodyOps.filter((o) => o.color === WARDER_CRIT_VOID_CSS).length,
        `${c.label}: zero #0D151D fracture void`,
      ).toBe(0);
      const diamonds = extractCenterDiamonds(bodyOps, r);
      expect(diamonds.length, `${c.label}: solid crystal = backing + outer (2 diamonds)`).toBe(2);
      expect(diamonds[0]!.radius).toBeCloseTo(baseCrystalR + 1.8, 5);
      expect(diamonds[1]!.radius).toBeCloseTo(baseCrystalR, 5);
      expect(diamonds[1]!.op.color).toBe(WARDER_CREST_FLASH_CSS);
    }

    // 2b. Non-warder expansion species at shield=0, hp=20/100 emit zero #0D151D void
    const otherSpecies = [
      'slag-aegis',
      'scorch-hexer',
      'flare-skitter',
      'cinder-brood',
      'kiln-ram',
    ] as const;
    for (const species of otherSpecies) {
      const { bodyOps, nanCount } = renderWarder(
        makeWarderEnemy({ species, radius: 18, hp: 20, maxHp: 100, shield: 0 }),
        { flashEnabled: true, flashIntensity: 1, elapsedMs: 135 },
      );
      expect(nanCount, species).toBe(0);
      expect(
        bodyOps.filter((o) => o.color === WARDER_CRIT_VOID_CSS).length,
        `${species}: no warder fracture void`,
      ).toBe(0);
    }
  });

  it('3. Non-negative 1.85Hz (<2.0Hz) pulse never shrinks below baseline; reducedMotion=true, Flash-OFF, and non-finite elapsedMs hold 0Hz steady', () => {
    expect(ASH_WARDER_CRIT_PULSE_HZ).toBe(1.85);
    expect(ASH_WARDER_CRIT_PULSE_HZ).toBeLessThan(2.0);
    expect(ASH_WARDER_CRIT_HP_RATIO).toBe(0.4);

    const r = 18;
    const baseCrystalR = Math.max(3.8, r * 0.28);
    const periodMs = 1000 / ASH_WARDER_CRIT_PULSE_HZ;
    const tTrough = periodMs * 0.75; // sin = -1 -> pulse01 = 0
    const tMid = 0; // sin = 0 -> pulse01 = 0.5
    const tPeak = periodMs * 0.25; // sin = +1 -> pulse01 = 1
    const enemy = makeWarderEnemy({ radius: r, hp: 25, maxHp: 100, shield: 0 });

    const offSample = extractCenterDiamonds(
      renderWarder(enemy, { flashEnabled: false, flashIntensity: 0, elapsedMs: tPeak }).bodyOps,
      r,
    );
    const troughSample = extractCenterDiamonds(
      renderWarder(enemy, { flashEnabled: true, flashIntensity: 1, elapsedMs: tTrough }).bodyOps,
      r,
    );
    const midSample = extractCenterDiamonds(
      renderWarder(enemy, { flashEnabled: true, flashIntensity: 1, elapsedMs: tMid }).bodyOps,
      r,
    );
    const peakSample = extractCenterDiamonds(
      renderWarder(enemy, { flashEnabled: true, flashIntensity: 1, elapsedMs: tPeak }).bodyOps,
      r,
    );

    // Non-negative expansion: base (0%) < trough (100%, 1.04x) < mid (100%, 1.08x) < peak (100%, 1.12x)
    expect(offSample[1]!.radius).toBeCloseTo(baseCrystalR, 5);
    expect(troughSample[1]!.radius).toBeGreaterThan(offSample[1]!.radius);
    expect(midSample[1]!.radius).toBeGreaterThan(troughSample[1]!.radius);
    expect(peakSample[1]!.radius).toBeGreaterThan(midSample[1]!.radius);

    expect(offSample[1]!.op.alpha).toBeCloseTo(0.9, 6);
    expect(troughSample[1]!.op.alpha).toBeCloseTo(0.95, 6);
    expect(midSample[1]!.op.alpha).toBeCloseTo(0.97, 6);
    expect(peakSample[1]!.op.alpha).toBeCloseTo(0.99, 6);

    // reducedMotion=true (via pipeline.accessibility.reducedMotion AND via options.reducedMotion) -> 0Hz byte-identical across full cycle
    const rmBaseline = serializeOps(
      renderWarder(enemy, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
        elapsedMs: tTrough,
      }).bodyOps,
    );
    for (const frac of [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875]) {
      const sample = renderWarder(enemy, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
        elapsedMs: periodMs * frac,
      });
      expect(sample.nanCount).toBe(0);
      expect(serializeOps(sample.bodyOps), `RM=true frac=${frac}`).toBe(rmBaseline);
    }
    // Also verify options.reducedMotion=true directly (when pipeline.accessibility.reducedMotion=false)
    {
      const spyOpt = createCanvasSpy();
      const a11yOpt: AccessibilitySettings = {
        ...DEFAULT_ACCESSIBILITY,
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
      };
      const pipeOpt = new FeedbackPipeline({ seed: 9903, accessibility: a11yOpt });
      const rendOpt = new CanvasRenderer();
      rendOpt.render(spyOpt.ctx, makeWorld([enemy], tPeak), pipeOpt, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        reducedMotion: true,
      });
      const optBodyOps = spyOpt.ops.filter(
        (o) => Math.abs(o.tx - enemy.x) < 1e-3 && Math.abs(o.ty - enemy.y) < 1e-3,
      );
      expect(serializeOps(optBodyOps), 'options.reducedMotion=true matches RM baseline').toBe(
        rmBaseline,
      );
    }

    // Flash-OFF -> 0Hz byte-identical across full cycle
    const offBaseline = serializeOps(
      renderWarder(enemy, {
        flashEnabled: false,
        flashIntensity: 0,
        reducedMotion: false,
        elapsedMs: tTrough,
      }).bodyOps,
    );
    for (const frac of [0, 0.25, 0.5, 0.75]) {
      const sample = renderWarder(enemy, {
        flashEnabled: false,
        flashIntensity: 0,
        reducedMotion: false,
        elapsedMs: periodMs * frac,
      });
      expect(sample.nanCount).toBe(0);
      expect(serializeOps(sample.bodyOps), `Flash-OFF frac=${frac}`).toBe(offBaseline);
    }

    // Non-finite elapsedMs -> 0 NaN & falls back cleanly to t=0 (safeElapsedMs = finiteOr(elapsedMs, 0))
    for (const badMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = renderWarder(enemy, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
        elapsedMs: badMs,
      });
      expect(res.nanCount, `elapsedMs=${String(badMs)}`).toBe(0);
      const d = extractCenterDiamonds(res.bodyOps, r);
      expect(d[1]!.radius).toBeCloseTo(midSample[1]!.radius, 5);
      expect(d[1]!.op.alpha).toBeCloseTo(midSample[1]!.op.alpha, 6);
    }
  });

  it('4. 101-step 0%..100% monotonicity (0 float/8-bit inversions, smooth 0%->1% ramp) & WCAG >= 7.0:1 vs backing / >= 6.5:1 vs fracture void', () => {
    const r = 18;
    const periodMs = 1000 / ASH_WARDER_CRIT_PULSE_HZ;
    const enemy = makeWarderEnemy({ radius: r, hp: 20, maxHp: 100, shield: 0 });
    const voidRgb = unpackHex(ASH_WARDER_CRIT_VOID_HEX);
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
        const { bodyOps, nanCount } = renderWarder(enemy, {
          flashEnabled: step > 0,
          flashIntensity: fi,
          elapsedMs: phase.elapsedMs,
        });
        expect(nanCount).toBe(0);
        const diamonds = extractCenterDiamonds(bodyOps, r);
        expect(diamonds.length).toBe(3);
        const outer = diamonds[1]!;

        if (step === 0) {
          expect(outer.op.color).toBe(WARDER_CRIT_STEADY_CSS);
          expect(rgbLum(unpackHex(ASH_WARDER_CRIT_STEADY_HEX))).toBeLessThanOrEqual(0.55);
        } else if (step === 100) {
          expect(outer.op.color).toBe(WARDER_CRIT_FLASH_CSS);
        }

        const hex = parseCssHex(outer.op.color);
        expect(hex, `valid hex at ${phase.label} step=${step}`).not.toBeNull();
        const rgb = unpackHex(hex!);
        const rawL = rgbLum(rgb);
        expect(rawL, `${phase.label} raw lum step=${step}`).toBeGreaterThanOrEqual(
          prevRawLum - 1e-12,
        );
        prevRawLum = rawL;

        for (let sIdx = 0; sIdx < DARK_SURFACES.length; sIdx += 1) {
          const surface = DARK_SURFACES[sIdx]!;
          const fl = rgbLum(blendFloat(rgb, outer.op.alpha, surface.rgb));
          const b8 = rgbLum(blend8Bit(rgb, outer.op.alpha, surface.rgb));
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

        // WCAG contrast vs #0E1116 backing & vs nested #0D151D fracture void
        const outerOverBacking = blendFloat(rgb, outer.op.alpha, backingRgb);
        const outerLum = rgbLum(outerOverBacking);
        const crBacking = contrastRatio(outerLum, rgbLum(backingRgb));
        expect(crBacking, `${phase.label} CR vs backing step=${step}`).toBeGreaterThanOrEqual(7.0);

        const voidOverOuter = blendFloat(voidRgb, 0.96, outerOverBacking);
        const crVoid = contrastRatio(outerLum, rgbLum(voidOverOuter));
        expect(crVoid, `${phase.label} CR vs void step=${step}`).toBeGreaterThanOrEqual(6.5);
      }

      // No 0% -> 1% visual cliff
      expect(lumAt1 - lumAt0, `${phase.label} smooth 0%->1% ramp`).toBeLessThan(0.015);
    }
  });

  it('5. End-to-end adaptSimStateToRenderSnapshot -> CanvasRenderer renders fractured crystal ONLY for broken-shield <=40% ash-warder', () => {
    const state = createSimState(4242);
    const makeSimWarder = (id: number, x: number, hp: number, shield: number): Asher => ({
      id,
      kind: 'ash-warder',
      name: 'ash-warder',
      archetype: 'armored' as AsherArchetype,
      x,
      y: 340,
      vx: 0,
      vy: 24,
      radius: 18,
      hp,
      maxHp: 100,
      shield,
      maxShield: 60,
      armor: 0,
      hardness: 0.25,
      speed: 24,
      contactDamage: 8,
      reward: 10,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });

    state.ashers = [
      makeSimWarder(1, 160, 32, 0), // critical broken-shield <= 40%
      makeSimWarder(2, 270, 45, 0), // broken-shield > 40%
      makeSimWarder(3, 380, 20, 15), // shielded <= 40%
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
    const pipeline = new FeedbackPipeline({ seed: 9902, accessibility: a11y });
    const renderer = new CanvasRenderer();
    renderer.render(spy.ctx, snap, pipeline, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
    });
    expect(spy.getNanCount()).toBe(0);

    const voidOps = spy.ops.filter((o) => o.color === WARDER_CRIT_VOID_CSS);
    expect(voidOps.length, 'exactly 1 fractured void across 3 ash-warders').toBe(1);
    expect(Math.abs(voidOps[0]!.tx - 160)).toBeLessThan(1e-3);
  });

  it('6. Source-level SSOT & zero-GC audit on src/render/canvasRenderer.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(src).toContain('isAshWarderCriticalAuraUnstable');
    expect(src).toContain('ASH_WARDER_CRIT_PULSE_HZ');
    expect(src).toContain('ASH_WARDER_CRIT_SCRATCH');
    expect(src).toContain('warderCritOuter');
    // Confirm Flash-OFF teal/crest untouched
    expect(src).toContain(WARDER_TEAL_STEADY_CSS);
    expect(src).toContain(WARDER_CREST_STEADY_CSS);
  });
});
