import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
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
import { adaptSimStateToRenderSnapshot } from '../src/render/simAdapter.ts';
import {
  FLARE_SKITTER_POUNCE_MIN_Y,
  TOP_ENGAGE_Y,
  isFlareSkitterPounceActive,
} from '../src/sim/constants.ts';
import { createSimState } from '../src/sim/engine.ts';
import type { Asher, AsherArchetype } from '../src/sim/types.ts';

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy (Camera Transforms + Draw Ops + Finite Guard)
// ---------------------------------------------------------------------------

type Point2D = readonly [number, number];

interface ArcCall {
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
  readonly arcs: readonly ArcCall[];
  readonly rect?: readonly [number, number, number, number];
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

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly transforms: TransformCall[];
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
  readonly getClipCount: () => number;
  readonly clear: () => void;
} {
  const ops: SpyOp[] = [];
  const transforms: TransformCall[] = [];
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
  let curArcs: ArcCall[] = [];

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
    clip(): void {
      clipCount += 1;
    },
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
    transforms,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
    getClipCount: () => clipCount,
    clear: () => {
      ops.length = 0;
      transforms.length = 0;
      seq = 0;
      clipCount = 0;
    },
  };
}

// ---------------------------------------------------------------------------
// Fixture & Color Classification Helpers
// ---------------------------------------------------------------------------

const SPECIES_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const CALM_HULL_CSS = '#261D1B';
const ENRAGED_HULL_CSS = '#381C18';
const CALM_RIM_OFF_CSS = '#D99226';
const CALM_RIM_ON_CSS = '#FBA83C';
const CALM_PROW_OFF_CSS = '#94A3B8';
const CALM_PROW_ON_CSS = '#CBD5E1';
const ENRAGED_ACCENT_OFF_CSS = '#E5A432';
const ENRAGED_ACCENT_ON_CSS = '#FDE68A';

function makeA11y(
  flashIntensity: number,
  shakeEnabled = false,
  shakeIntensity = 0,
): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled,
    shakeIntensity,
    flashEnabled: flashIntensity > 0,
    flashIntensity,
  };
}

function makeWorldSnapshot(
  enemies: readonly RenderEnemySnapshot[],
  elapsedMs = 250,
): RenderWorldSnapshot {
  const road: RenderRoadBounds = {
    left: 280,
    right: 1000,
    top: 0,
    bottom: 960,
    orientation: 'vertical',
  };
  return {
    tick: 60,
    elapsedMs,
    width: 1280,
    height: 960,
    road,
    phase: 'combat',
    tide: 14,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 24,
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

function makeKilnRam(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  const base: RenderEnemySnapshot = {
    id: 'ram-r101',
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
  };
  return {
    ...base,
    ...overrides,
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

function parseCssHex(css: string): number | null {
  const trimmed = css.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return null;
  }
  return Number.parseInt(trimmed.slice(1), 16) >>> 0;
}

function isMoltenCoreRect(op: SpyOp): boolean {
  if (op.op !== 'fillRect' || op.rect === undefined) {
    return false;
  }
  const [, y, , h] = op.rect;
  if (Math.abs(y + h * 0.5) > 1e-4) {
    return false;
  }
  const hex = parseCssHex(op.color);
  if (hex === null) {
    return false;
  }
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return r >= 234 && g >= 216 && b >= 122;
}

function isRearExhaustRect(op: SpyOp, r: number): boolean {
  if (op.op !== 'fillRect' || op.rect === undefined) {
    return false;
  }
  const [x, y, , h] = op.rect;
  return x <= -r * 0.8 && Math.abs(y + h * 0.5) > r * 0.2;
}

function stripOrders(ops: readonly SpyOp[]): readonly Omit<SpyOp, 'order'>[] {
  return ops.map(({ order: _order, ...rest }) => rest);
}

function captureKilnRamOps(
  enemy: RenderEnemySnapshot,
  flashIntensity: number,
  elapsedMs = 250,
): {
  readonly hullOps: readonly SpyOp[];
  readonly detailOps: readonly SpyOp[];
} {
  const spy = createCanvasSpy();
  const pipe = new FeedbackPipeline({
    seed: 10101,
    accessibility: makeA11y(flashIntensity),
  });
  new CanvasRenderer().render(spy.ctx, makeWorldSnapshot([enemy], elapsedMs), pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
    dtMs: 16,
  });
  expect(spy.getSaveDepth()).toBe(0);
  expect(spy.getNanCalls()).toBe(0);

  const rotatedOps = spy.ops.filter(
    (op) =>
      Math.abs(op.tx - enemy.x) < 1e-3 &&
      Math.abs(op.ty - enemy.y) < 1e-3 &&
      Math.abs(op.rot) > 1e-3,
  );
  expect(rotatedOps.length).toBeGreaterThanOrEqual(9);
  return {
    hullOps: rotatedOps.slice(0, 3),
    detailOps: rotatedOps.slice(3),
  };
}

// ===========================================================================
// 1. R101-P1-6 [P1] — CanvasRenderer.render() Camera Shake Sanitization & Caps
// ===========================================================================

describe('R101-P1-6 [P1] CanvasRenderer.render() Camera Shake Sanitization & Dual-Path Clamping', () => {
  const crawler: RenderEnemySnapshot = {
    id: 'crawler-shake',
    kind: 'crawler',
    species: 'ash-dragger',
    x: 640,
    y: 360,
    vx: 0,
    vy: 42,
    radius: 18,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
  };

  it('1A. fails closed (0) on NaN / +Infinity / -Infinity in options.shakeOverride without emitting invalid camera transforms or poisoning CTM', () => {
    const snap = makeWorldSnapshot([crawler]);
    const pipe = new FeedbackPipeline({ seed: 10110, accessibility: makeA11y(1, true, 1) });

    // Baseline: explicit zero shakeOverride produces zero depth-2 camera transforms
    const spyZero = createCanvasSpy();
    new CanvasRenderer().render(spyZero.ctx, snap, pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
      shakeOverride: { offsetX: 0, offsetY: 0, rotationRad: 0 },
    });
    expect(spyZero.getSaveDepth()).toBe(0);
    expect(spyZero.getNanCalls()).toBe(0);
    expect(spyZero.transforms.filter((t) => t.depth === 2)).toHaveLength(0);

    const allNonFiniteCases: readonly ShakeSample[] = [
      { offsetX: Number.NaN, offsetY: Number.NaN, rotationRad: Number.NaN },
      { offsetX: Number.POSITIVE_INFINITY, offsetY: Number.NEGATIVE_INFINITY, rotationRad: Number.NaN },
      { offsetX: Number.NEGATIVE_INFINITY, offsetY: Number.POSITIVE_INFINITY, rotationRad: Number.NEGATIVE_INFINITY },
      { offsetX: Number.NaN, offsetY: -0, rotationRad: Number.POSITIVE_INFINITY },
    ];

    for (const badShake of allNonFiniteCases) {
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: badShake,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls(), `zero NaN/Inf Canvas2D args for ${JSON.stringify(badShake)}`).toBe(0);
      expect(
        spy.transforms.filter((t) => t.depth === 2),
        'all-non-finite shakeOverride must emit zero camera transforms',
      ).toHaveLength(0);
      expect(spy.ops).toEqual(spyZero.ops);
    }

    // Partial non-finite: only valid finite components survive; zero srot skips ctx.rotate
    {
      const spyPartial = createCanvasSpy();
      new CanvasRenderer().render(spyPartial.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: { offsetX: Number.NaN, offsetY: 11.5, rotationRad: Number.POSITIVE_INFINITY },
      });
      expect(spyPartial.getSaveDepth()).toBe(0);
      expect(spyPartial.getNanCalls()).toBe(0);
      const camTx = spyPartial.transforms.filter((t) => t.depth === 2);
      expect(camTx.filter((t) => t.kind === 'rotate')).toHaveLength(0);
      const translates = camTx.filter((t) => t.kind === 'translate');
      expect(translates).toHaveLength(2);
      expect(translates[0]!.x).toBeCloseTo(snap.width * 0.5, 6);
      expect(translates[0]!.y).toBeCloseTo(snap.height * 0.5 + 11.5, 6);
      expect(translates[1]!.x).toBeCloseTo(-snap.width * 0.5, 6);
      expect(translates[1]!.y).toBeCloseTo(-snap.height * 0.5, 6);
    }

    // Rotation-only finite when offsets are non-finite: sx=0, sy=0, srot=0.05
    {
      const spyRotOnly = createCanvasSpy();
      new CanvasRenderer().render(spyRotOnly.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: { offsetX: Number.NEGATIVE_INFINITY, offsetY: Number.NaN, rotationRad: 0.05 },
      });
      expect(spyRotOnly.getSaveDepth()).toBe(0);
      expect(spyRotOnly.getNanCalls()).toBe(0);
      const camTx = spyRotOnly.transforms.filter((t) => t.depth === 2);
      const rotates = camTx.filter((t) => t.kind === 'rotate');
      const translates = camTx.filter((t) => t.kind === 'translate');
      expect(rotates).toHaveLength(1);
      expect(rotates[0]!.rad).toBeCloseTo(0.05, 6);
      expect(translates).toHaveLength(2);
      expect(translates[0]!.x).toBeCloseTo(snap.width * 0.5, 6);
      expect(translates[0]!.y).toBeCloseTo(snap.height * 0.5, 6);
    }
  });

  it('1B. caps extreme finite options.shakeOverride to ±24px / ±0.12 rad while passing audit-r90 normal values untouched', () => {
    const snap = makeWorldSnapshot([crawler]);
    const pipe = new FeedbackPipeline({ seed: 10111, accessibility: makeA11y(1, false, 0) });

    // Extreme finite positive/negative values clamped to ±24px / ±0.12 rad
    for (const tc of [
      {
        label: 'positive 1e9 extremes',
        input: { offsetX: 1e9, offsetY: 1e9, rotationRad: 1e9 },
        expX: 24,
        expY: 24,
        expRot: 0.12,
      },
      {
        label: 'negative 1e9 extremes',
        input: { offsetX: -1e9, offsetY: -1e9, rotationRad: -1e9 },
        expX: -24,
        expY: -24,
        expRot: -0.12,
      },
      {
        label: 'mixed extremes',
        input: { offsetX: 500, offsetY: -900, rotationRad: -0.8 },
        expX: 24,
        expY: -24,
        expRot: -0.12,
      },
      {
        label: 'audit-r90 normal override pass-through',
        input: { offsetX: 14.5, offsetY: -9.25, rotationRad: 0.04 },
        expX: 14.5,
        expY: -9.25,
        expRot: 0.04,
      },
      {
        label: 'exact override cap boundary',
        input: { offsetX: -24, offsetY: 24, rotationRad: -0.12 },
        expX: -24,
        expY: 24,
        expRot: -0.12,
      },
    ] as const) {
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        shakeOverride: tc.input,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      const camTx = spy.transforms.filter((t) => t.depth === 2);
      const translates = camTx.filter((t) => t.kind === 'translate');
      const rotates = camTx.filter((t) => t.kind === 'rotate');
      expect(translates, `${tc.label}: 2 camera translates`).toHaveLength(2);
      expect(translates[0]!.x, `${tc.label}: offsetX`).toBeCloseTo(snap.width * 0.5 + tc.expX, 6);
      expect(translates[0]!.y, `${tc.label}: offsetY`).toBeCloseTo(snap.height * 0.5 + tc.expY, 6);
      expect(rotates, `${tc.label}: 1 camera rotate`).toHaveLength(1);
      expect(rotates[0]!.rad, `${tc.label}: rotationRad`).toBeCloseTo(tc.expRot, 6);
    }

    // Offset-only finite override skips ctx.rotate
    const spyNoRot = createCanvasSpy();
    new CanvasRenderer().render(spyNoRot.ctx, snap, pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
      shakeOverride: { offsetX: 14.5, offsetY: -9.25, rotationRad: 0 },
    });
    const camTxNoRot = spyNoRot.transforms.filter((t) => t.depth === 2);
    expect(camTxNoRot.filter((t) => t.kind === 'translate')).toHaveLength(2);
    expect(camTxNoRot.filter((t) => t.kind === 'rotate')).toHaveLength(0);
  });

  it('1C. strictly clamps normal gameplay path (options.shakeOverride === undefined) to ±DEFAULT_FEEL_CONFIG.screenShake.heavyMaxOffsetPx (±6.5) / ±maxRotationRad (±0.003) and fails closed on non-finite sample()', () => {
    const snap = makeWorldSnapshot([crawler]);
    const maxOffset = DEFAULT_FEEL_CONFIG.screenShake.heavyMaxOffsetPx;
    const maxRot = DEFAULT_FEEL_CONFIG.screenShake.maxRotationRad;
    expect(maxOffset).toBe(6.5);
    expect(maxRot).toBe(0.003);

    // 1. Real ScreenShakeController configured with oversized limits still gets clamped in CanvasRenderer
    {
      const pipe = new FeedbackPipeline({
        seed: 10112,
        accessibility: makeA11y(1, true, 1),
        feelConfig: {
          screenShake: {
            normalMaxOffsetPx: 60,
            heavyMaxOffsetPx: 90,
            maxRotationRad: 0.45,
          },
        },
      });
      pipe.screenShake.addTrauma(1.0, 1, 1, true);
      const raw = pipe.screenShake.sample(pipe.accessibility);
      expect(Math.max(Math.abs(raw.offsetX), Math.abs(raw.offsetY))).toBeGreaterThan(maxOffset);
      expect(Math.abs(raw.rotationRad)).toBeGreaterThan(maxRot);

      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      const camTx = spy.transforms.filter((t) => t.depth === 2);
      const t0 = camTx.find((t) => t.kind === 'translate')!;
      const r0 = camTx.find((t) => t.kind === 'rotate')!;
      expect(Math.abs(t0.x - snap.width * 0.5)).toBeLessThanOrEqual(maxOffset + 1e-9);
      expect(Math.abs(t0.y - snap.height * 0.5)).toBeLessThanOrEqual(maxOffset + 1e-9);
      expect(Math.abs(r0.rad)).toBeLessThanOrEqual(maxRot + 1e-9);
    }

    // 2. Direct extreme finite sample() on normal gameplay path clamps exactly to ±6.5 / ±0.003
    {
      const pipe = new FeedbackPipeline({ seed: 10113, accessibility: makeA11y(1, true, 1) });
      pipe.screenShake.sample = (_a11y?: AccessibilitySettings, out?: MutableShakeSample): ShakeSample => {
        if (out !== undefined) {
          out.offsetX = 48;
          out.offsetY = -99;
          out.rotationRad = -0.25;
          return out;
        }
        return { offsetX: 48, offsetY: -99, rotationRad: -0.25 };
      };

      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      const camTx = spy.transforms.filter((t) => t.depth === 2);
      const translates = camTx.filter((t) => t.kind === 'translate');
      const rotates = camTx.filter((t) => t.kind === 'rotate');
      expect(translates).toHaveLength(2);
      expect(translates[0]!.x).toBeCloseTo(snap.width * 0.5 + maxOffset, 6);
      expect(translates[0]!.y).toBeCloseTo(snap.height * 0.5 - maxOffset, 6);
      expect(rotates).toHaveLength(1);
      expect(rotates[0]!.rad).toBeCloseTo(-maxRot, 6);
    }

    // 3. Non-finite sample() on normal gameplay path fails closed to 0 with zero camera transforms
    {
      const pipe = new FeedbackPipeline({ seed: 10114, accessibility: makeA11y(1, true, 1) });
      pipe.screenShake.sample = (_a11y?: AccessibilitySettings, out?: MutableShakeSample): ShakeSample => {
        if (out !== undefined) {
          out.offsetX = Number.NaN;
          out.offsetY = Number.POSITIVE_INFINITY;
          out.rotationRad = Number.NEGATIVE_INFINITY;
          return out;
        }
        return {
          offsetX: Number.NaN,
          offsetY: Number.POSITIVE_INFINITY,
          rotationRad: Number.NEGATIVE_INFINITY,
        };
      };

      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      expect(spy.transforms.filter((t) => t.depth === 2)).toHaveLength(0);
    }
  });
});

// ===========================================================================
// 2. @tide-ashlings #5 & R101-P2-1 [P2] — #12 Kiln-Ram Visual Enraged Parity
// ===========================================================================

describe('@tide-ashlings #5 & R101-P2-1 [P2] #12 Kiln-Ram Visual Enraged Parity', () => {
  it('2A. renders full enraged hull, rim, prow, 3 molten cores, and twin rear vents when #12 kiln-ram omits enraged and hp <= 50% (bit-identical to enraged: true across Flash 0/50/100%)', () => {
    const r = 20;
    for (const flash of [0, 0.5, 1] as const) {
      const explicitEnraged = captureKilnRamOps(
        makeKilnRam({ radius: r, hp: 50, maxHp: 100, enraged: true }),
        flash,
      );

      for (const hp of [50, 35, 1] as const) {
        const omitted = captureKilnRamOps(
          makeKilnRam({ radius: r, hp, maxHp: 100, enraged: undefined }),
          flash,
        );

        expect(
          stripOrders(omitted.hullOps),
          `omitted enraged hp=${hp}/100 @ flash=${flash}: hull & rim bit-identical to enraged: true`,
        ).toEqual(stripOrders(explicitEnraged.hullOps));
        expect(
          stripOrders(omitted.detailOps),
          `omitted enraged hp=${hp}/100 @ flash=${flash}: detail ops bit-identical to enraged: true`,
        ).toEqual(stripOrders(explicitEnraged.detailOps));

        // Explicit verification of enraged hull/rim/prow/cores/exhausts
        expect(omitted.hullOps[0]!.color.toUpperCase()).toBe(ENRAGED_HULL_CSS);
        if (flash === 0) {
          expect(omitted.hullOps[2]!.color.toUpperCase()).toBe(ENRAGED_ACCENT_OFF_CSS);
        } else if (flash === 1) {
          expect(omitted.hullOps[2]!.color.toUpperCase()).toBe(ENRAGED_ACCENT_ON_CSS);
        }
        expect(omitted.detailOps.filter(isMoltenCoreRect)).toHaveLength(3);
        expect(omitted.detailOps.filter((op) => isRearExhaustRect(op, r))).toHaveLength(4);
        const backingOps = omitted.detailOps.filter(
          (op) => op.color.toUpperCase() === SPECIES_BACKING_CSS,
        );
        expect(backingOps).toHaveLength(3);
      }
    }
  });

  it('2B. keeps explicit enraged: false calm even at hp <= 50%, keeps hp > 50% non-enraged, and never triggers enraged on dead hp <= 0 or invalid hp/maxHp', () => {
    const r = 20;
    for (const flash of [0, 1] as const) {
      const calmRef = captureKilnRamOps(
        makeKilnRam({ radius: r, hp: 100, maxHp: 100, enraged: false }),
        flash,
      );

      const calmCases: ReadonlyArray<{
        readonly label: string;
        readonly enemy: RenderEnemySnapshot;
      }> = [
        { label: 'explicit enraged=false at exact 50% HP', enemy: makeKilnRam({ radius: r, hp: 50, maxHp: 100, enraged: false }) },
        { label: 'explicit enraged=false at 20% HP', enemy: makeKilnRam({ radius: r, hp: 20, maxHp: 100, enraged: false }) },
        { label: 'omitted enraged at 80% HP (>65%)', enemy: makeKilnRam({ radius: r, hp: 80, maxHp: 100, enraged: undefined }) },
        { label: 'dead hp=0 with omitted enraged', enemy: makeKilnRam({ radius: r, hp: 0, maxHp: 100, enraged: undefined }) },
        { label: 'dead hp=-5 with omitted enraged', enemy: makeKilnRam({ radius: r, hp: -5, maxHp: 100, enraged: undefined }) },
        { label: 'dead hp=0 with explicit enraged=true', enemy: makeKilnRam({ radius: r, hp: 0, maxHp: 100, enraged: true }) },
        { label: 'maxHp=0 with omitted enraged', enemy: makeKilnRam({ radius: r, hp: 20, maxHp: 0, enraged: undefined }) },
        { label: 'maxHp=-100 with omitted enraged', enemy: makeKilnRam({ radius: r, hp: 20, maxHp: -100, enraged: undefined }) },
        { label: 'hp=NaN with omitted enraged', enemy: makeKilnRam({ radius: r, hp: Number.NaN, maxHp: 100, enraged: undefined }) },
        { label: 'maxHp=NaN with omitted enraged', enemy: makeKilnRam({ radius: r, hp: 20, maxHp: Number.NaN, enraged: undefined }) },
      ];

      for (const tc of calmCases) {
        const cap = captureKilnRamOps(tc.enemy, flash);
        expect(cap.hullOps[0]!.color.toUpperCase(), `${tc.label}@${flash}: calm hull`).toBe(
          CALM_HULL_CSS,
        );
        expect(cap.hullOps[2]!.color.toUpperCase(), `${tc.label}@${flash}: calm rim`).toBe(
          flash === 0 ? CALM_RIM_OFF_CSS : CALM_RIM_ON_CSS,
        );
        expect(
          cap.detailOps.filter(isMoltenCoreRect),
          `${tc.label}@${flash}: zero molten cores`,
        ).toHaveLength(0);
        expect(
          cap.detailOps.filter((op) => isRearExhaustRect(op, r)),
          `${tc.label}@${flash}: zero rear exhausts`,
        ).toHaveLength(0);
        expect(
          stripOrders(cap.hullOps),
          `${tc.label}@${flash}: hull ops bit-identical to calm`,
        ).toEqual(stripOrders(calmRef.hullOps));
        expect(
          stripOrders(cap.detailOps),
          `${tc.label}@${flash}: detail ops bit-identical to calm`,
        ).toEqual(stripOrders(calmRef.detailOps));
      }

      // Alive hp in (50%, 65%] with omitted enraged stays calm hull/prow + enters pre-boil (1 core, 0 rear vents)
      for (const preHp of [50.01, 57.5] as const) {
        const preCap = captureKilnRamOps(
          makeKilnRam({ radius: r, hp: preHp, maxHp: 100, enraged: undefined }),
          flash,
        );
        expect(preCap.hullOps[0]!.color.toUpperCase()).toBe(CALM_HULL_CSS);
        const prowFg = preCap.detailOps.find(
          (op) => op.op === 'stroke' && op.color.toUpperCase() !== SPECIES_BACKING_CSS,
        );
        expect(prowFg?.color.toUpperCase()).toBe(
          flash === 0 ? CALM_PROW_OFF_CSS : CALM_PROW_ON_CSS,
        );
        expect(preCap.detailOps.filter(isMoltenCoreRect)).toHaveLength(1);
        expect(preCap.detailOps.filter((op) => isRearExhaustRect(op, r))).toHaveLength(0);
      }
    }
  });

  it('2C. end-to-end adaptSimStateToRenderSnapshot -> CanvasRenderer preserves explicit enraged: false, infers true only for alive <=50% kiln-ram with undefined enraged, blocks dead/non-kiln-ram, and clears cleanly on zero-GC pool reuse', () => {
    const sim = createSimState(20261211, { enableUpgrades: false });
    sim.ashers = [
      makeSimAsher(1001, 'kiln-ram', 'crawler', { hp: 130, maxHp: 260 }), // omitted enraged, exact 50% -> true
      makeSimAsher(1002, 'kiln-ram', 'crawler', { hp: 80, maxHp: 260 }), // omitted enraged, <50% -> true
      makeSimAsher(1003, 'kiln-ram', 'crawler', { hp: 100, maxHp: 260, enraged: false }), // explicit calm <=50% -> false
      makeSimAsher(1004, 'kiln-ram', 'crawler', { hp: 150, maxHp: 260 }), // omitted enraged, 57.7% -> undefined (pre-boil)
      makeSimAsher(1005, 'kiln-ram', 'crawler', { hp: 200, maxHp: 260 }), // omitted enraged, >65% -> undefined (calm)
      makeSimAsher(1006, 'kiln-ram', 'crawler', { hp: 0, maxHp: 260 }), // dead hp=0 -> undefined (calm)
      makeSimAsher(1007, 'kiln-ram', 'crawler', { hp: -12, maxHp: 260 }), // dead hp<0 -> undefined (calm)
      makeSimAsher(1008, 'ash-dragger', 'crawler', { hp: 10, maxHp: 100 }), // non-kiln-ram <=50% -> undefined
    ];

    const snap1 = adaptSimStateToRenderSnapshot(sim);
    expect(snap1.enemies).toHaveLength(8);
    expect(snap1.enemies[0]?.enraged).toBe(true);
    expect(snap1.enemies[1]?.enraged).toBe(true);
    expect(snap1.enemies[2]?.enraged).toBe(false);
    expect(snap1.enemies[3]?.enraged).toBeUndefined();
    expect(snap1.enemies[4]?.enraged).toBeUndefined();
    expect(snap1.enemies[5]?.enraged).toBeUndefined();
    expect(snap1.enemies[6]?.enraged).toBeUndefined();
    expect(snap1.enemies[7]?.enraged).toBeUndefined();

    // Render adapted snapshots end-to-end through CanvasRenderer
    const cap50 = captureKilnRamOps(snap1.enemies[0]!, 1);
    expect(cap50.hullOps[0]!.color.toUpperCase()).toBe(ENRAGED_HULL_CSS);
    expect(cap50.detailOps.filter(isMoltenCoreRect)).toHaveLength(3);
    expect(cap50.detailOps.filter((op) => isRearExhaustRect(op, 20))).toHaveLength(4);

    const capExplicitCalm = captureKilnRamOps(snap1.enemies[2]!, 1);
    expect(capExplicitCalm.hullOps[0]!.color.toUpperCase()).toBe(CALM_HULL_CSS);
    expect(capExplicitCalm.detailOps.filter(isMoltenCoreRect)).toHaveLength(0);
    expect(capExplicitCalm.detailOps.filter((op) => isRearExhaustRect(op, 20))).toHaveLength(0);

    const capPreBoil = captureKilnRamOps(snap1.enemies[3]!, 1);
    expect(capPreBoil.hullOps[0]!.color.toUpperCase()).toBe(CALM_HULL_CSS);
    expect(capPreBoil.detailOps.filter(isMoltenCoreRect)).toHaveLength(1);
    expect(capPreBoil.detailOps.filter((op) => isRearExhaustRect(op, 20))).toHaveLength(0);

    const capDead = captureKilnRamOps(snap1.enemies[5]!, 1);
    expect(capDead.hullOps[0]!.color.toUpperCase()).toBe(CALM_HULL_CSS);
    expect(capDead.detailOps.filter(isMoltenCoreRect)).toHaveLength(0);
    expect(capDead.detailOps.filter((op) => isRearExhaustRect(op, 20))).toHaveLength(0);

    // Zero-GC pool reuse: slot[0] transitions true -> false -> undefined without stale leakage
    const pooledSlot0 = snap1.enemies[0];
    sim.ashers = [makeSimAsher(2001, 'kiln-ram', 'crawler', { hp: 90, maxHp: 260, enraged: false })];
    const snap2 = adaptSimStateToRenderSnapshot(sim);
    expect(snap2.enemies[0]).toBe(pooledSlot0);
    expect(snap2.enemies[0]?.enraged).toBe(false);

    sim.ashers = [makeSimAsher(2002, 'ash-dragger', 'crawler', { hp: 20, maxHp: 100 })];
    const snap3 = adaptSimStateToRenderSnapshot(sim);
    expect(snap3.enemies[0]).toBe(pooledSlot0);
    expect(snap3.enemies[0]?.enraged).toBeUndefined();

    sim.ashers = [makeSimAsher(2003, 'kiln-ram', 'crawler', { hp: 130, maxHp: 260 })];
    const snap4 = adaptSimStateToRenderSnapshot(sim);
    expect(snap4.enemies[0]).toBe(pooledSlot0);
    expect(snap4.enemies[0]?.enraged).toBe(true);
  });

  it('2D. enforces SSOT imports, zero-GC scratch reuse in canvasRenderer.ts & simAdapter.ts, and 120-frame stability', () => {
    const rendererSrc = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    const adapterSrc = readFileSync(resolve(process.cwd(), 'src/render/simAdapter.ts'), 'utf8');

    expect(rendererSrc).toContain('isKilnRamVisualEnraged');
    expect(rendererSrc).toContain('DEFAULT_FEEL_CONFIG');
    expect(rendererSrc).toContain('isKilnRamVisualEnraged(KILN_RAM_PRE_ENRAGE_SCRATCH)');
    expect(rendererSrc).not.toMatch(/isKilnRamVisualEnraged\s*\(\s*\{/);

    expect(adapterSrc).toContain('isKilnRamVisualEnraged');
    expect(adapterSrc).toContain('isKilnRamVisualEnraged(asher)');
    expect(adapterSrc).not.toMatch(/isKilnRamVisualEnraged\s*\(\s*\{/);

    const spy = createCanvasSpy();
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({ seed: 10120, accessibility: makeA11y(1, true, 1) });
    const enemies: readonly RenderEnemySnapshot[] = [
      makeKilnRam({ id: 'loop-1', x: 480, y: 300, hp: 50, maxHp: 100, enraged: undefined }),
      makeKilnRam({ id: 'loop-2', x: 600, y: 400, hp: 40, maxHp: 100, enraged: false }),
      makeKilnRam({ id: 'loop-3', x: 720, y: 500, hp: 57.5, maxHp: 100, enraged: undefined }),
      makeKilnRam({ id: 'loop-4', x: 840, y: 600, hp: 0, maxHp: 100, enraged: undefined }),
    ];

    for (let frame = 0; frame < 120; frame += 1) {
      spy.clear();
      const shakeOverride: ShakeSample | undefined =
        frame % 3 === 0
          ? { offsetX: Number.NaN, offsetY: Number.POSITIVE_INFINITY, rotationRad: Number.NEGATIVE_INFINITY }
          : frame % 3 === 1
            ? { offsetX: 1e6, offsetY: -1e6, rotationRad: 5 }
            : undefined;
      renderer.render(spy.ctx, makeWorldSnapshot(enemies, frame * 16.6667), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 16.6667,
        shakeOverride,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      // loop-1 (enraged: 3 cores) + loop-2 (explicit calm: 0) + loop-3 (pre-boil: 1 core) + loop-4 (dead: 0) = 4 cores
      expect(spy.ops.filter(isMoltenCoreRect)).toHaveLength(4);
    }
  });
});

// ===========================================================================
// 3. [5b6ab3f5 #3 · P2] — #10 Flare-Skitter Volatile Halo & Pounce Arc Parity
// ===========================================================================

describe('[5b6ab3f5 #3 · P2] #10 Flare-Skitter Volatile Halo & Red-Zone Pounce Arc Unified === true Predicate', () => {
  function makeFlareSkitter(
    overrides: Partial<RenderEnemySnapshot> = {},
  ): RenderEnemySnapshot {
    return {
      id: 'skitter-r101',
      kind: 'rusher',
      species: 'flare-skitter',
      x: 640,
      y: 720,
      vx: 0,
      vy: 120,
      radius: 12,
      hp: 40,
      maxHp: 40,
      shield: 0,
      maxShield: 0,
      isBoss: false,
      hardness: 0.1,
      ...overrides,
    };
  }

  function findVolatileHaloOps(ops: readonly SpyOp[], enemy: RenderEnemySnapshot): readonly SpyOp[] {
    const r = Math.max(6, Number.isFinite(enemy.radius) ? enemy.radius : 18);
    const sacR = Math.max(4.0, r * 0.44);
    const haloR = sacR + 3.2;
    return ops.filter(
      (op) =>
        op.op === 'stroke' &&
        Math.abs(op.tx - enemy.x) < 1e-3 &&
        Math.abs(op.ty - enemy.y) < 1e-3 &&
        Math.abs(op.rot) > 1e-3 &&
        op.arcs.length === 1 &&
        Math.abs(op.arcs[0]!.x - -r * 0.08) < 1e-3 &&
        Math.abs(op.arcs[0]!.y) < 1e-3 &&
        Math.abs(op.arcs[0]!.r - haloR) < 1e-3 &&
        Math.abs(op.arcs[0]!.endAngle - Math.PI * 2) < 1e-3,
    );
  }

  function findPounceArcOps(ops: readonly SpyOp[], enemy: RenderEnemySnapshot): readonly SpyOp[] {
    const expectedX = Number.isFinite(enemy.x) ? enemy.x : 0;
    const expectedY = Number.isFinite(enemy.y) ? enemy.y : 0;
    const r = Math.max(6, Number.isFinite(enemy.radius) ? enemy.radius : 18);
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
        op.arcs[0]!.r >= r * 1.4,
    );
  }

  function renderSkitterSnap(
    enemies: readonly RenderEnemySnapshot[],
    flashIntensity = 1,
    elapsedMs = 138.89,
  ): { readonly ops: readonly SpyOp[]; readonly saveDepth: number; readonly nanCalls: number } {
    const spy = createCanvasSpy();
    const pipe = new FeedbackPipeline({ seed: 10130, accessibility: makeA11y(flashIntensity) });
    new CanvasRenderer().render(spy.ctx, makeWorldSnapshot(enemies, elapsedMs), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
      dtMs: 16,
    });
    return { ops: spy.ops, saveDepth: spy.getSaveDepth(), nanCalls: spy.getNanCalls() };
  }

  it('3A. requires selfDestructOnAttack === true for BOTH volatile halo AND red-zone pounce arc (omitted undefined matches false bit-identically)', () => {
    expect(FLARE_SKITTER_POUNCE_MIN_Y).toBe(600);

    for (const flash of [0, 1] as const) {
      for (const y of [FLARE_SKITTER_POUNCE_MIN_Y, 740] as const) {
        const volatileEnemy = makeFlareSkitter({ y, selfDestructOnAttack: true });
        const explicitFalse = makeFlareSkitter({ y, selfDestructOnAttack: false });
        const omittedFlag = makeFlareSkitter({ y, selfDestructOnAttack: undefined });

        const capTrue = renderSkitterSnap([volatileEnemy], flash);
        const capFalse = renderSkitterSnap([explicitFalse], flash);
        const capOmitted = renderSkitterSnap([omittedFlag], flash);

        expect(capTrue.saveDepth).toBe(0);
        expect(capTrue.nanCalls).toBe(0);
        expect(capFalse.saveDepth).toBe(0);
        expect(capFalse.nanCalls).toBe(0);
        expect(capOmitted.saveDepth).toBe(0);
        expect(capOmitted.nanCalls).toBe(0);

        // selfDestructOnAttack === true emits BOTH volatile halo (2) AND pounce arc (2)
        expect(
          findVolatileHaloOps(capTrue.ops, volatileEnemy),
          `y=${y} flash=${flash} true: 2 volatile halo strokes`,
        ).toHaveLength(2);
        expect(
          findPounceArcOps(capTrue.ops, volatileEnemy),
          `y=${y} flash=${flash} true: 2 pounce arc strokes`,
        ).toHaveLength(2);

        // selfDestructOnAttack === false emits NEITHER volatile halo NOR pounce arc
        expect(
          findVolatileHaloOps(capFalse.ops, explicitFalse),
          `y=${y} flash=${flash} false: 0 volatile halo strokes`,
        ).toHaveLength(0);
        expect(
          findPounceArcOps(capFalse.ops, explicitFalse),
          `y=${y} flash=${flash} false: 0 pounce arc strokes`,
        ).toHaveLength(0);

        // selfDestructOnAttack === undefined (omitted) MUST match false: 0 halo, 0 pounce arc, bit-identical ops
        expect(
          findVolatileHaloOps(capOmitted.ops, omittedFlag),
          `y=${y} flash=${flash} omitted: 0 volatile halo strokes`,
        ).toHaveLength(0);
        expect(
          findPounceArcOps(capOmitted.ops, omittedFlag),
          `y=${y} flash=${flash} omitted: 0 pounce arc strokes`,
        ).toHaveLength(0);
        expect(
          stripOrders(capOmitted.ops),
          `y=${y} flash=${flash}: omitted selfDestructOnAttack must be bit-identical to false`,
        ).toEqual(stripOrders(capFalse.ops));
      }
    }

    // Above red-zone (y = 599.9): true emits volatile halo only (0 pounce arc); omitted emits neither
    const preZoneTrue = makeFlareSkitter({ y: FLARE_SKITTER_POUNCE_MIN_Y - 0.1, selfDestructOnAttack: true });
    const preZoneOmitted = makeFlareSkitter({ y: FLARE_SKITTER_POUNCE_MIN_Y - 0.1, selfDestructOnAttack: undefined });
    const capPreTrue = renderSkitterSnap([preZoneTrue], 1);
    const capPreOmitted = renderSkitterSnap([preZoneOmitted], 1);
    expect(findVolatileHaloOps(capPreTrue.ops, preZoneTrue)).toHaveLength(2);
    expect(findPounceArcOps(capPreTrue.ops, preZoneTrue)).toHaveLength(0);
    expect(findVolatileHaloOps(capPreOmitted.ops, preZoneOmitted)).toHaveLength(0);
    expect(findPounceArcOps(capPreOmitted.ops, preZoneOmitted)).toHaveLength(0);

    // Dead / Boss / NaN y still emit 0 pounce arcs even when selfDestructOnAttack === true
    for (const gated of [
      makeFlareSkitter({ id: 'dead', hp: 0, y: 740, selfDestructOnAttack: true }),
      makeFlareSkitter({ id: 'boss', kind: 'boss', isBoss: true, y: 740, selfDestructOnAttack: true }),
      makeFlareSkitter({ id: 'nan-y', y: Number.NaN, selfDestructOnAttack: true }),
    ]) {
      const cap = renderSkitterSnap([gated], 1);
      expect(cap.saveDepth).toBe(0);
      expect(cap.nanCalls).toBe(0);
      expect(findPounceArcOps(cap.ops, gated), gated.id).toHaveLength(0);
    }
  });

  it('3B. end-to-end adaptSimStateToRenderSnapshot -> CanvasRenderer matches sim isFlareSkitterPounceActive and clears cleanly on zero-GC pool reuse', () => {
    const sim = createSimState(20261212, { enableUpgrades: false });
    const skitterTrue = makeSimAsher(3001, 'flare-skitter', 'sprinter', {
      x: 180,
      y: 720,
      radius: 12,
      hp: 40,
      maxHp: 40,
      selfDestructOnAttack: true,
    });
    const skitterFalse = makeSimAsher(3002, 'flare-skitter', 'sprinter', {
      x: 270,
      y: 720,
      radius: 12,
      hp: 40,
      maxHp: 40,
      selfDestructOnAttack: false,
    });
    const skitterOmitted = makeSimAsher(3003, 'flare-skitter', 'sprinter', {
      x: 360,
      y: 720,
      radius: 12,
      hp: 40,
      maxHp: 40,
    });
    sim.ashers = [skitterTrue, skitterFalse, skitterOmitted];

    // Confirm sim SSOT predicate
    expect(isFlareSkitterPounceActive(skitterTrue)).toBe(true);
    expect(isFlareSkitterPounceActive(skitterFalse)).toBe(false);
    expect(isFlareSkitterPounceActive(skitterOmitted)).toBe(false);

    const snap1 = adaptSimStateToRenderSnapshot(sim);
    expect(snap1.enemies).toHaveLength(3);
    expect(snap1.enemies[0]?.selfDestructOnAttack).toBe(true);
    expect(snap1.enemies[1]?.selfDestructOnAttack).toBeUndefined();
    expect(snap1.enemies[2]?.selfDestructOnAttack).toBeUndefined();

    const spy = createCanvasSpy();
    const pipe = new FeedbackPipeline({ seed: 10131, accessibility: makeA11y(1) });
    new CanvasRenderer().render(spy.ctx, snap1, pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
      dtMs: 16,
    });
    expect(spy.getSaveDepth()).toBe(0);
    expect(spy.getNanCalls()).toBe(0);

    // Only skitterTrue gets volatile halo + pounce arc; skitterFalse & skitterOmitted get ZERO of both
    expect(findVolatileHaloOps(spy.ops, snap1.enemies[0]!)).toHaveLength(2);
    expect(findPounceArcOps(spy.ops, snap1.enemies[0]!)).toHaveLength(2);
    expect(findVolatileHaloOps(spy.ops, snap1.enemies[1]!)).toHaveLength(0);
    expect(findPounceArcOps(spy.ops, snap1.enemies[1]!)).toHaveLength(0);
    expect(findVolatileHaloOps(spy.ops, snap1.enemies[2]!)).toHaveLength(0);
    expect(findPounceArcOps(spy.ops, snap1.enemies[2]!)).toHaveLength(0);

    // Zero-GC pool reuse: slot[0] flips true -> false -> true without stale leakage
    const slot0 = snap1.enemies[0];
    sim.ashers = [
      makeSimAsher(3004, 'flare-skitter', 'sprinter', {
        x: 270,
        y: 720,
        radius: 12,
        hp: 40,
        maxHp: 40,
        selfDestructOnAttack: false,
      }),
    ];
    const snap2 = adaptSimStateToRenderSnapshot(sim);
    expect(snap2.enemies[0]).toBe(slot0);
    expect(snap2.enemies[0]?.selfDestructOnAttack).toBeUndefined();
    spy.clear();
    new CanvasRenderer().render(spy.ctx, snap2, pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
      dtMs: 16,
    });
    expect(findVolatileHaloOps(spy.ops, snap2.enemies[0]!)).toHaveLength(0);
    expect(findPounceArcOps(spy.ops, snap2.enemies[0]!)).toHaveLength(0);
  });
});

// ===========================================================================
// 4. [5b6ab3f5 #4 · P2] — #9 Ash-Warder Ground Aura TOP_ENGAGE_Y (74) Guard
// ===========================================================================

describe('[5b6ab3f5 #4 · P2] #9 Ash-Warder Ground Aura TOP_ENGAGE_Y (74) Guard & Non-Finite Fail-Closed', () => {
  const WARDER_AURA_R = 101.25;

  function makeAshWarder(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
    return {
      id: 'warder-r101',
      kind: 'armored',
      species: 'ash-warder',
      x: 640,
      y: 320,
      vx: 0,
      vy: 36,
      radius: 20,
      hp: 160,
      maxHp: 160,
      shield: 48,
      maxShield: 48,
      isBoss: false,
      hardness: 0.4,
      bulwarkAuraRadius: WARDER_AURA_R,
      ...overrides,
    };
  }

  function findWarderAuraArcOps(
    ops: readonly SpyOp[],
    auraR = WARDER_AURA_R,
    centerY?: number,
  ): readonly SpyOp[] {
    return ops.filter(
      (op) =>
        op.arcs.length === 1 &&
        Math.abs(op.arcs[0]!.r - auraR) < 1e-2 &&
        (centerY === undefined || Math.abs(op.arcs[0]!.y - centerY) < 1e-2),
    );
  }

  function renderWarderWorld(
    enemies: readonly RenderEnemySnapshot[],
    roadOverride?: RenderRoadBounds,
    flashIntensity = 1,
  ): {
    readonly ops: readonly SpyOp[];
    readonly saveDepth: number;
    readonly nanCalls: number;
    readonly clipCount: number;
  } {
    const spy = createCanvasSpy();
    const pipe = new FeedbackPipeline({ seed: 10140, accessibility: makeA11y(flashIntensity) });
    const baseSnap = makeWorldSnapshot(enemies, 250);
    const snap: RenderWorldSnapshot =
      roadOverride !== undefined ? { ...baseSnap, road: roadOverride } : baseSnap;
    new CanvasRenderer().render(spy.ctx, snap, pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
      dtMs: 16,
    });
    return {
      ops: spy.ops,
      saveDepth: spy.getSaveDepth(),
      nanCalls: spy.getNanCalls(),
      clipCount: spy.getClipCount(),
    };
  }

  it('4A. suppresses #9 ash-warder ground aura strictly at/above TOP_ENGAGE_Y (y + radius <= 74) on vertical road and draws full aura once engaged (y + radius > 74)', () => {
    expect(TOP_ENGAGE_Y).toBe(74);

    // Standby cases at or above TOP_ENGAGE_Y: ZERO aura arcs and ZERO ground-aura clip() calls
    const standbyCases: ReadonlyArray<{ readonly label: string; readonly enemy: RenderEnemySnapshot }> = [
      { label: 'exact boundary y=54 r=20 (74 === 74)', enemy: makeAshWarder({ id: 'w-eq', y: 54, radius: 20 }) },
      { label: 'above boundary y=20 r=20 (40 < 74)', enemy: makeAshWarder({ id: 'w-top', y: 20, radius: 20 }) },
      { label: 'offscreen negative y=-24 r=20 (-4 < 74)', enemy: makeAshWarder({ id: 'w-neg', y: -24, radius: 20 }) },
      { label: 'smaller radius exact boundary y=60 r=14 (74 === 74)', enemy: makeAshWarder({ id: 'w-r14', y: 60, radius: 14 }) },
    ];

    for (const tc of standbyCases) {
      for (const flash of [0, 1] as const) {
        const res = renderWarderWorld([tc.enemy], undefined, flash);
        expect(res.saveDepth, tc.label).toBe(0);
        expect(res.nanCalls, tc.label).toBe(0);
        expect(findWarderAuraArcOps(res.ops), `${tc.label}@${flash}: zero aura arcs`).toHaveLength(0);
        expect(res.clipCount, `${tc.label}@${flash}: early-exit skips clip()`).toBe(0);
      }
    }

    // Engaged cases strictly past TOP_ENGAGE_Y: full 3 arc ops (1 disc fill + 2 ring strokes) + 1 clip()
    const engagedCases: ReadonlyArray<{ readonly label: string; readonly enemy: RenderEnemySnapshot }> = [
      { label: 'just engaged y=54.01 r=20 (74.01 > 74)', enemy: makeAshWarder({ id: 'w-just', y: 54.01, radius: 20 }) },
      { label: 'engaged y=55 r=20 (75 > 74)', enemy: makeAshWarder({ id: 'w-55', y: 55, radius: 20 }) },
      { label: 'mid-highway y=320 r=20 (340 > 74)', enemy: makeAshWarder({ id: 'w-320', y: 320, radius: 20 }) },
    ];

    for (const tc of engagedCases) {
      for (const flash of [0, 1] as const) {
        const res = renderWarderWorld([tc.enemy], undefined, flash);
        expect(res.saveDepth, tc.label).toBe(0);
        expect(res.nanCalls, tc.label).toBe(0);
        expect(findWarderAuraArcOps(res.ops, WARDER_AURA_R, tc.enemy.y), `${tc.label}@${flash}: 3 aura arcs (disc + backing + fg)`).toHaveLength(3);
        expect(res.clipCount, `${tc.label}@${flash}: 1 ground-aura clip()`).toBe(1);
      }
    }

    // Mixed batch: standby (y=54) + engaged (y=320) draws ONLY the engaged warder's aura
    const mixed = renderWarderWorld([
      makeAshWarder({ id: 'w-standby', x: 520, y: 54, radius: 20 }),
      makeAshWarder({ id: 'w-engaged', x: 740, y: 320, radius: 20 }),
    ]);
    expect(mixed.saveDepth).toBe(0);
    expect(mixed.nanCalls).toBe(0);
    expect(mixed.clipCount).toBe(1);
    expect(findWarderAuraArcOps(mixed.ops, WARDER_AURA_R, 54)).toHaveLength(0);
    expect(findWarderAuraArcOps(mixed.ops, WARDER_AURA_R, 320)).toHaveLength(3);
  });

  it('4B. fails closed on non-finite y / radius / x / hp or non-positive radius while keeping horizontal roads exempt from vertical TOP_ENGAGE_Y', () => {
    const malformedCases: ReadonlyArray<{ readonly label: string; readonly enemy: RenderEnemySnapshot }> = [
      { label: 'y=NaN', enemy: makeAshWarder({ y: Number.NaN, radius: 20 }) },
      { label: 'y=+Infinity', enemy: makeAshWarder({ y: Number.POSITIVE_INFINITY, radius: 20 }) },
      { label: 'y=-Infinity', enemy: makeAshWarder({ y: Number.NEGATIVE_INFINITY, radius: 20 }) },
      { label: 'radius=NaN', enemy: makeAshWarder({ y: 320, radius: Number.NaN }) },
      { label: 'radius=+Infinity', enemy: makeAshWarder({ y: 320, radius: Number.POSITIVE_INFINITY }) },
      { label: 'radius=-Infinity', enemy: makeAshWarder({ y: 320, radius: Number.NEGATIVE_INFINITY }) },
      { label: 'radius=0', enemy: makeAshWarder({ y: 320, radius: 0 }) },
      { label: 'radius=-10', enemy: makeAshWarder({ y: 320, radius: -10 }) },
      { label: 'x=NaN', enemy: makeAshWarder({ x: Number.NaN, y: 320, radius: 20 }) },
      { label: 'hp=NaN', enemy: makeAshWarder({ y: 320, radius: 20, hp: Number.NaN }) },
      { label: 'hp=0', enemy: makeAshWarder({ y: 320, radius: 20, hp: 0 }) },
    ];

    for (const tc of malformedCases) {
      const res = renderWarderWorld([tc.enemy]);
      expect(res.saveDepth, tc.label).toBe(0);
      expect(res.nanCalls, `${tc.label}: zero NaN Canvas2D args`).toBe(0);
      expect(findWarderAuraArcOps(res.ops), `${tc.label}: zero aura arcs`).toHaveLength(0);
      expect(res.clipCount, `${tc.label}: zero clip calls`).toBe(0);
    }

    // Horizontal road: vertical TOP_ENGAGE_Y does NOT suppress valid y + r <= 74 warder
    const horizRoad: RenderRoadBounds = {
      left: 0,
      right: 1280,
      top: 0,
      bottom: 500,
      orientation: 'horizontal',
    };
    const horizValid = renderWarderWorld(
      [makeAshWarder({ x: 640, y: 40, radius: 20 })],
      horizRoad,
    );
    expect(horizValid.saveDepth).toBe(0);
    expect(horizValid.nanCalls).toBe(0);
    expect(horizValid.clipCount).toBe(1);
    expect(findWarderAuraArcOps(horizValid.ops, WARDER_AURA_R, 40)).toHaveLength(3);

    // Horizontal road STILL fails closed on non-finite y / radius
    for (const badHoriz of [
      makeAshWarder({ id: 'h-nan-y', x: 640, y: Number.NaN, radius: 20 }),
      makeAshWarder({ id: 'h-nan-r', x: 640, y: 200, radius: Number.NaN }),
    ]) {
      const res = renderWarderWorld([badHoriz], horizRoad);
      expect(res.saveDepth, badHoriz.id).toBe(0);
      expect(res.nanCalls, badHoriz.id).toBe(0);
      expect(findWarderAuraArcOps(res.ops), badHoriz.id).toHaveLength(0);
      expect(res.clipCount, badHoriz.id).toBe(0);
    }
  });

  it('4C. end-to-end adaptSimStateToRenderSnapshot -> CanvasRenderer gates standby #9 ash-warder and enforces SSOT source invariants', () => {
    const sim = createSimState(20261213, { enableUpgrades: false });
    sim.ashers = [
      makeSimAsher(4001, 'ash-warder', 'armored', {
        x: 200,
        y: TOP_ENGAGE_Y - 20, // 54 + 20 = 74 <= TOP_ENGAGE_Y -> standby
        radius: 20,
        hp: 160,
        maxHp: 160,
        shield: 48,
        maxShield: 48,
        bulwarkAura: { radius: WARDER_AURA_R, damageReduction: 0.32 },
      }),
      makeSimAsher(4002, 'ash-warder', 'armored', {
        x: 340,
        y: TOP_ENGAGE_Y - 19, // 55 + 20 = 75 > TOP_ENGAGE_Y -> engaged
        radius: 20,
        hp: 160,
        maxHp: 160,
        shield: 48,
        maxShield: 48,
        bulwarkAura: { radius: WARDER_AURA_R, damageReduction: 0.32 },
      }),
    ];

    const snap = adaptSimStateToRenderSnapshot(sim);
    expect(snap.enemies).toHaveLength(2);
    expect(snap.enemies[0]?.bulwarkAuraRadius).toBeCloseTo(WARDER_AURA_R, 6);
    expect(snap.enemies[1]?.bulwarkAuraRadius).toBeCloseTo(WARDER_AURA_R, 6);

    const spy = createCanvasSpy();
    const pipe = new FeedbackPipeline({ seed: 10141, accessibility: makeA11y(1) });
    new CanvasRenderer().render(spy.ctx, snap, pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
      dtMs: 16,
    });
    expect(spy.getSaveDepth()).toBe(0);
    expect(spy.getNanCalls()).toBe(0);
    expect(findWarderAuraArcOps(spy.ops, WARDER_AURA_R, TOP_ENGAGE_Y - 20)).toHaveLength(0);
    expect(findWarderAuraArcOps(spy.ops, WARDER_AURA_R, TOP_ENGAGE_Y - 19)).toHaveLength(3);

    // SSOT & predicate source-level invariants on src/render/canvasRenderer.ts
    const rendererSrc = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(rendererSrc).toContain('TOP_ENGAGE_Y');
    expect(rendererSrc).toContain('FLARE_SKITTER_POUNCE_MIN_Y');
    expect(rendererSrc).not.toContain('selfDestructOnAttack !== false');
  });
});
