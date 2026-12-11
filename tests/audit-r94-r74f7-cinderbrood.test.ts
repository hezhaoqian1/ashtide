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
  RenderBossAbilityEvent,
  RenderEnemySnapshot,
  RenderRoadBounds,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';

// ---------------------------------------------------------------------------
// Exact Float & 8-Bit sRGB Luminance / WCAG 1.4.11 Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const SPECIES_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const SPECIES_BACKING_HEX = 0x0e1116;

interface AuditSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
  readonly pureBacking?: boolean;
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
    { label: '#2d5c5c', f: unpackHex(0x2d5c5c), b8: unpackHex(0x2d5c5c) },
    { label: '#4e5460+2xWarderON', f: wf, b8: w8 },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
    { label: '#fffdf7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
  ];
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
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
  readonly clearOps: () => void;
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
      st.tx += x;
      st.ty += y;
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
    arc(x: number, y: number, r: number, s: number, e: number): void {
      checkFinite(x, y, r, s, e);
      curArcs.push({ x, y, r, startAngle: s, endAngle: e });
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
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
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
    clearOps: () => {
      ops.length = 0;
      seq = 0;
    },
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

function makeBrood(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'brood-r94',
    kind: 'splitter',
    species: 'cinder-brood',
    x: 640,
    y: 360,
    vx: 0,
    vy: 50,
    radius: 20,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 55,
    isBoss: false,
    hardness: 0.2,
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
    tick: Math.max(1, Math.round(elapsedMs / 16.67)),
    elapsedMs,
    width: 1280,
    height: 960,
    road,
    phase: 'combat',
    tide: 12,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 10,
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

function renderBroodDetailOps(
  enemy: RenderEnemySnapshot,
  flashIntensity: number,
  renderer = new CanvasRenderer(),
): readonly SpyOp[] {
  const spy = createCanvasSpy();
  const pipe = new FeedbackPipeline({
    seed: 9401,
    accessibility: makeA11y(flashIntensity),
  });
  renderer.render(spy.ctx, makeSnapshot(167, [enemy]), pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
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
  // First 3 rotated ops are hull fill + rim dark backing + rim stroke
  expect(rotatedOps.length).toBeGreaterThanOrEqual(8);
  return rotatedOps.slice(3);
}

function isDarkBackingOp(op: SpyOp): boolean {
  return op.color.toUpperCase() === SPECIES_BACKING_CSS;
}

function isBrightForegroundOp(op: SpyOp): boolean {
  const hex = parseCssHex(op.color);
  if (hex === null) {
    return false;
  }
  return rgbLum(unpackHex(hex)) >= 0.2 && op.alpha >= 0.5;
}

function isDorsalRuptureCrackPath(op: SpyOp, r: number): boolean {
  if (op.op !== 'stroke' || op.points.length !== 4) {
    return false;
  }
  const [p0, p1, p2, p3] = op.points as readonly [Point2D, Point2D, Point2D, Point2D];
  const eps = 1e-3;
  return (
    Math.abs(p0[0] - -r * 0.24) < eps &&
    Math.abs(p0[1] - -r * 0.4) < eps &&
    Math.abs(p1[0] - r * 0.22) < eps &&
    Math.abs(p1[1] - 0) < eps &&
    Math.abs(p2[0] - -r * 0.24) < eps &&
    Math.abs(p2[1] - r * 0.4) < eps &&
    Math.abs(p3[0] - r * 0.22) < eps &&
    Math.abs(p3[1] - 0) < eps
  );
}

// ===========================================================================
// 1. [R74-F7] FeedbackPipeline Counterplay heat_flare Vent Trauma Guard
// ===========================================================================

describe('[R74-F7] FeedbackPipeline counterplay heat_flare vent trauma guard', () => {
  const makeHeatFlare = (
    value: number | undefined,
    counterplayBreak?: boolean,
    phase: 'trigger' | 'telegraph' = 'trigger',
  ): RenderBossAbilityEvent =>
    ({
      type: 'boss_ability',
      targetId: 'boss-ironspine',
      kind: 'tidebringer-ironspine',
      abilityKind: 'heat_flare',
      phase,
      x: 270,
      y: 260,
      value,
      ...(counterplayBreak !== undefined ? { counterplayBreak } : {}),
    }) as RenderBossAbilityEvent;

  it('1A. skips 0.32 downward trauma on counterplay heat_flare vents for non-positive / undefined / NaN / -Infinity values', () => {
    for (const ventValue of [
      0,
      -0,
      undefined,
      -1,
      -12,
      -999,
      Number.NaN,
      Number.NEGATIVE_INFINITY,
    ] as const) {
      const pipe = new FeedbackPipeline({ seed: 9410 });
      pipe.ingest([makeHeatFlare(ventValue, true, 'trigger')]);
      expect(
        pipe.screenShake.trauma,
        `heat_flare counterplayBreak=true value=${String(ventValue)} must apply 0 trauma`,
      ).toBe(0);
      expect(pipe.hitFlash.ownBrightCooldownRemainingMs).toBe(0);
    }
  });

  it('1B. fails closed to 0.32 trauma on positive values (including +Infinity) and non-counterplay triggers, while keeping telegraph / shield_tether / summon unchanged', () => {
    for (const positivePenalty of [0.001, 1, 18, Number.POSITIVE_INFINITY] as const) {
      const pipe = new FeedbackPipeline({ seed: 9411 });
      pipe.ingest([makeHeatFlare(positivePenalty, true, 'trigger')]);
      expect(
        pipe.screenShake.trauma,
        `heat_flare counterplayBreak=true value=${String(positivePenalty)} must retain 0.32 trauma`,
      ).toBeCloseTo(0.32, 6);
    }

    for (const cb of [false, undefined] as const) {
      for (const val of [0, -12, 18, undefined] as const) {
        const pipe = new FeedbackPipeline({ seed: 9412 });
        pipe.ingest([makeHeatFlare(val, cb, 'trigger')]);
        expect(
          pipe.screenShake.trauma,
          `heat_flare counterplayBreak=${String(cb)} value=${String(val)} must retain 0.32 trauma`,
        ).toBeCloseTo(0.32, 6);
      }
    }

    // Telegraph phase stays 0 trauma
    const pipeTelegraph = new FeedbackPipeline({ seed: 9413 });
    pipeTelegraph.ingest([makeHeatFlare(18, false, 'telegraph')]);
    expect(pipeTelegraph.screenShake.trauma).toBe(0);

    // shield_tether semantics unchanged
    const pipeTetherBreak = new FeedbackPipeline({ seed: 9414 });
    pipeTetherBreak.ingest([
      {
        type: 'boss_ability',
        targetId: 'boss-veil',
        kind: 'tidebringer-veilcaster',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 270,
        y: 260,
        value: 0,
        counterplayBreak: true,
      },
    ]);
    expect(pipeTetherBreak.screenShake.trauma).toBeCloseTo(0.32, 6);

    const pipeTetherNonBreak = new FeedbackPipeline({ seed: 9415 });
    pipeTetherNonBreak.ingest([
      {
        type: 'boss_ability',
        targetId: 'boss-veil',
        kind: 'tidebringer-veilcaster',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 270,
        y: 260,
        value: 0,
        counterplayBreak: false,
      },
    ]);
    expect(pipeTetherNonBreak.screenShake.trauma).toBe(0);

    // summon stays 0 trauma
    const pipeSummon = new FeedbackPipeline({ seed: 9416 });
    pipeSummon.ingest([
      {
        type: 'boss_ability',
        targetId: 'boss-ashen',
        kind: 'tidebringer-ashencrown',
        abilityKind: 'summon',
        phase: 'trigger',
        x: 270,
        y: 260,
        value: 4,
      },
    ]);
    expect(pipeSummon.screenShake.trauma).toBe(0);
  });
});

// ===========================================================================
// 2. Canvas2D #11 cinder-brood Imminent-Rupture (<= 45% HP, Shield Broken)
// ===========================================================================

describe('Canvas2D #11 cinder-brood imminent-rupture 2-Pass dorsal fissures & core swell', () => {
  it('2A. draws 2-Pass dorsal rupture fissures strictly inside Pass-1 dark backings < Pass-2 bright foregrounds and bounded within [-0.58r, +0.46r] x [-0.56r, +0.56r]', () => {
    for (const eliteAffix of [undefined, 'fission' as const] as const) {
      for (const r of [12, 16, 20, 24] as const) {
        for (const hp of [1, 25, 45] as const) {
          for (const flash of [0, 0.5, 1] as const) {
            const brood = makeBrood({
              id: `brood-imp-${eliteAffix ?? 'std'}-${r}-${hp}`,
              radius: r,
              hp,
              maxHp: 100,
              shield: 0,
              maxShield: 55,
              eliteAffix,
            });
            const detailOps = renderBroodDetailOps(brood, flash);
            const backingOps = detailOps.filter(isDarkBackingOp);
            const brightFgOps = detailOps.filter(isBrightForegroundOp);

            const expectedBackings = eliteAffix === 'fission' ? 5 : 4;
            expect(
              backingOps,
              `imminent ${eliteAffix ?? 'std'} r=${r} hp=${hp}@${flash}: Pass-1 backing count`,
            ).toHaveLength(expectedBackings);

            const ruptureBack = backingOps.find((op) => isDorsalRuptureCrackPath(op, r));
            const ruptureFg = brightFgOps.find((op) => isDorsalRuptureCrackPath(op, r));
            expect(
              ruptureBack,
              `imminent ${eliteAffix ?? 'std'} r=${r} hp=${hp}@${flash}: Pass-1 dark dorsal rupture crack backing`,
            ).toBeDefined();
            expect(
              ruptureFg,
              `imminent ${eliteAffix ?? 'std'} r=${r} hp=${hp}@${flash}: Pass-2 molten-gold dorsal rupture crack foreground`,
            ).toBeDefined();

            expect(ruptureBack!.lineWidth).toBeCloseTo(Math.max(2.8, r * 0.255), 5);
            expect(ruptureFg!.lineWidth).toBeCloseTo(Math.max(1.4, r * 0.115), 5);
            expect(ruptureBack!.lineWidth).toBeGreaterThan(ruptureFg!.lineWidth + 1.0);

            // Strict 2-Pass order: ALL dark backings strictly before ALL bright foregrounds
            const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
            const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));
            expect(
              maxBackingOrder,
              `imminent ${eliteAffix ?? 'std'} r=${r} hp=${hp}@${flash}: Pass-1 max (${maxBackingOrder}) < Pass-2 min (${minBrightOrder})`,
            ).toBeLessThan(minBrightOrder);

            // Hull-interior bounding box check including full half-lineWidth margin
            const halfBackW = ruptureBack!.lineWidth * 0.5;
            const normX = 0.6561787266586369; // 0.40 / hypot(0.46, 0.40)
            const normY = 0.7546055356574325; // 0.46 / hypot(0.46, 0.40)
            for (const [px, py] of ruptureBack!.points) {
              expect(px - halfBackW * normX).toBeGreaterThanOrEqual(-0.58 * r);
              expect(px + halfBackW * normX).toBeLessThanOrEqual(0.46 * r);
              expect(Math.abs(py) + halfBackW * normY).toBeLessThanOrEqual(0.56 * r);
            }
          }
        }
      }
    }
  });

  it('2B. guarantees 101-step (0%..100%) RGB/float/8-bit luminance monotonicity, 0%->1% zero cliff, and WCAG CR >= 6.5:1 on #0E1116 (>= 6.0:1 over road surfaces, >= 3.05:1 over #fffdf7)', () => {
    const surfaces = buildAuditSurfaces();
    const bkRgb = unpackHex(SPECIES_BACKING_HEX);
    const brood = makeBrood({ radius: 20, hp: 30, maxHp: 100, shield: 0, maxShield: 55 });
    const renderer = new CanvasRenderer();

    let prevRgb: RgbTuple = [-1, -1, -1];
    const prevLumF = new Array<number>(surfaces.length).fill(-1);
    const prevLum8 = new Array<number>(surfaces.length).fill(-1);
    let pureLum0 = -1;
    let pureLum1 = -1;

    for (let step = 0; step <= 100; step += 1) {
      const intensity = step / 100;
      const detailOps = renderBroodDetailOps(brood, intensity, renderer);
      const ruptureFg = detailOps.find(
        (op) => !isDarkBackingOp(op) && isDorsalRuptureCrackPath(op, 20),
      );
      expect(ruptureFg, `rupture crack foreground at ${step}%`).toBeDefined();

      const cssUpper = ruptureFg!.color.toUpperCase();
      if (step === 0) {
        expect(cssUpper).toBe('#F59E0B');
      } else if (step === 100) {
        expect(cssUpper).toBe('#FEF08A');
      }

      const hex = parseCssHex(cssUpper)!;
      const rgb = unpackHex(hex);
      expect(rgb[0], `step ${step}% R monotonic`).toBeGreaterThanOrEqual(prevRgb[0]);
      expect(rgb[1], `step ${step}% G monotonic`).toBeGreaterThanOrEqual(prevRgb[1]);
      expect(rgb[2], `step ${step}% B monotonic`).toBeGreaterThanOrEqual(prevRgb[2]);
      prevRgb = rgb;

      for (let s = 0; s < surfaces.length; s += 1) {
        const surf = surfaces[s]!;
        const effBgF = surf.pureBacking ? bkRgb : blendFloat(bkRgb, 0.88, surf.f);
        const effBg8 = surf.pureBacking ? bkRgb : blend8Bit(bkRgb, 0.88, surf.b8);
        const outF = blendFloat(rgb, ruptureFg!.alpha, effBgF);
        const out8 = blend8Bit(rgb, ruptureFg!.alpha, effBg8);
        const lF = rgbLum(outF);
        const l8 = rgbLum(out8);
        const crF = contrastRatio(lF, rgbLum(effBgF));
        const cr8 = contrastRatio(l8, rgbLum(effBg8));

        if (surf.pureBacking) {
          expect(crF, `step ${step}% pure #0E1116 float CR`).toBeGreaterThanOrEqual(6.5);
          expect(cr8, `step ${step}% pure #0E1116 8-bit CR`).toBeGreaterThanOrEqual(6.5);
          if (step === 0) {
            pureLum0 = lF;
          } else if (step === 1) {
            pureLum1 = lF;
          }
        } else if (surf.label === '#fffdf7') {
          expect(crF, `step ${step}% #fffdf7 float CR`).toBeGreaterThanOrEqual(3.05);
          expect(cr8, `step ${step}% #fffdf7 8-bit CR`).toBeGreaterThanOrEqual(3.05);
        } else {
          expect(crF, `step ${step}% ${surf.label} float CR`).toBeGreaterThanOrEqual(6.0);
          expect(cr8, `step ${step}% ${surf.label} 8-bit CR`).toBeGreaterThanOrEqual(6.0);
        }

        if (step > 0) {
          expect(
            lF,
            `step ${step - 1}%->${step}% ${surf.label} float lum inversion`,
          ).toBeGreaterThanOrEqual(prevLumF[s]! - 1e-12);
          expect(
            l8,
            `step ${step - 1}%->${step}% ${surf.label} 8-bit lum inversion`,
          ).toBeGreaterThanOrEqual(prevLum8[s]! - 1e-12);
        }
        prevLumF[s] = lF;
        prevLum8[s] = l8;
      }
    }

    // 0% -> 1% zero cliff
    expect(pureLum1 - pureLum0).toBeGreaterThanOrEqual(0);
    expect(pureLum1 - pureLum0).toBeLessThan(0.01);
  });

  it('2C. swells pod bright diamond core radius from 0.56*podR to 0.70*podR under imminent-rupture (standard & fission)', () => {
    for (const eliteAffix of [undefined, 'fission' as const] as const) {
      const r = 20;
      const expectedPodR = eliteAffix === 'fission' ? Math.max(3.2, r * 0.25) : Math.max(3.8, r * 0.33);
      const expectedCount = eliteAffix === 'fission' ? 3 : 2;

      const calmOps = renderBroodDetailOps(
        makeBrood({ radius: r, hp: 46, maxHp: 100, shield: 0, eliteAffix }),
        1,
      );
      const imminentOps = renderBroodDetailOps(
        makeBrood({ radius: r, hp: 45, maxHp: 100, shield: 0, eliteAffix }),
        1,
      );

      const extractCoreHalfSpans = (ops: readonly SpyOp[]): number[] =>
        ops
          .filter(
            (op) =>
              op.op === 'fill' &&
              op.color.toUpperCase() === '#FEF08A' &&
              op.points.length === 4,
          )
          .map((op) => {
            const ys = op.points.map((p) => p[1]);
            return (Math.max(...ys) - Math.min(...ys)) * 0.5;
          });

      const calmSpans = extractCoreHalfSpans(calmOps);
      const imminentSpans = extractCoreHalfSpans(imminentOps);
      expect(calmSpans).toHaveLength(expectedCount);
      expect(imminentSpans).toHaveLength(expectedCount);

      for (let i = 0; i < expectedCount; i += 1) {
        expect(calmSpans[i]!).toBeCloseTo(expectedPodR * 0.56, 5);
        expect(imminentSpans[i]!).toBeCloseTo(expectedPodR * 0.7, 5);
        expect(imminentSpans[i]!).toBeGreaterThan(calmSpans[i]!);
        expect(imminentSpans[i]!).toBeLessThan(expectedPodR);
      }
    }
  });

  it('2D. preserves 100% bit-identical output for non-imminent states (shielded low-HP, unshielded >45% HP, dead hp<=0, NaN/invalid maxHp)', () => {
    const stripOrders = (ops: readonly SpyOp[]) =>
      ops.map(({ order: _order, ...rest }) => rest);

    // Unshielded >45% HP (hp=46) is 100% bit-identical to full HP (hp=100) for both standard & fission
    for (const eliteAffix of [undefined, 'fission' as const] as const) {
      for (const flash of [0, 0.5, 1] as const) {
        const fullHp = renderBroodDetailOps(
          makeBrood({ radius: 20, hp: 100, maxHp: 100, shield: 0, eliteAffix }),
          flash,
        );
        const aboveThreshold = renderBroodDetailOps(
          makeBrood({ radius: 20, hp: 46, maxHp: 100, shield: 0, eliteAffix }),
          flash,
        );
        expect(stripOrders(aboveThreshold)).toEqual(stripOrders(fullHp));
        expect(aboveThreshold.some((op) => isDorsalRuptureCrackPath(op, 20))).toBe(false);
        expect(aboveThreshold.filter(isDarkBackingOp)).toHaveLength(
          eliteAffix === 'fission' ? 4 : 3,
        );
      }
    }

    // Shielded low-HP (hp=10, shield=55) is 100% bit-identical to shielded full-HP (hp=100, shield=55)
    for (const flash of [0, 1] as const) {
      const shieldedFull = renderBroodDetailOps(
        makeBrood({ radius: 20, hp: 100, maxHp: 100, shield: 55, maxShield: 55 }),
        flash,
      );
      const shieldedLow = renderBroodDetailOps(
        makeBrood({ radius: 20, hp: 10, maxHp: 100, shield: 55, maxShield: 55 }),
        flash,
      );
      expect(stripOrders(shieldedLow)).toEqual(stripOrders(shieldedFull));
      expect(shieldedLow.some((op) => isDorsalRuptureCrackPath(op, 20))).toBe(false);
    }

    // Dead & malformed HP/maxHp edge cases must NOT draw dorsal rupture cracks and stay bit-identical to full-HP non-fission broken brood
    const baselineBroken = stripOrders(
      renderBroodDetailOps(makeBrood({ radius: 20, hp: 100, maxHp: 100, shield: 0 }), 1),
    );
    const guardCases: ReadonlyArray<Partial<RenderEnemySnapshot>> = [
      { hp: 0, maxHp: 100 },
      { hp: -10, maxHp: 100 },
      { hp: Number.NaN, maxHp: 100 },
      { hp: Number.POSITIVE_INFINITY, maxHp: 100 },
      { hp: 20, maxHp: 0 },
      { hp: 20, maxHp: -100 },
      { hp: 20, maxHp: Number.NaN },
      { hp: 20, maxHp: Number.POSITIVE_INFINITY },
    ];
    for (const patch of guardCases) {
      const ops = renderBroodDetailOps(makeBrood({ radius: 20, shield: 0, ...patch }), 1);
      expect(ops.some((op) => isDorsalRuptureCrackPath(op, 20))).toBe(false);
      expect(stripOrders(ops)).toEqual(baselineBroken);
    }
  });
});
