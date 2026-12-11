import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
  SCORCH_HEXER_APPROACH_MIN_RATIO,
  SCORCH_HEXER_APPROACH_PULSE_HZ,
  SCORCH_HEXER_APPROACH_WINDOW_PX,
  computeScorchHexerApproachRatio,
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

// ---------------------------------------------------------------------------
// Exact Float & 8-Bit sRGB Luminance / WCAG 1.4.11 Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const SPECIES_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const SPECIES_BACKING_HEX = 0x0e1116;
const SHIELD_BACKING_CSS = '#0D1015';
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
        rect: [x, y, w, h],
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    fillText(): void {},
    strokeText(): void {},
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
    clearOps: () => {
      ops.length = 0;
      seq = 0;
    },
  };
}

// ---------------------------------------------------------------------------
// Fixture Helpers
// ---------------------------------------------------------------------------

function makeA11y(intensity: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: intensity > 0,
    flashIntensity: intensity,
  };
}

function makeHexer(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'hex-r95',
    kind: 'spitter',
    species: 'scorch-hexer',
    x: 640,
    y: 317.5,
    vx: 0,
    vy: 68,
    radius: 16,
    hp: 42,
    maxHp: 42,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    hardness: 0.2,
    chargeRatio: 0,
    stopRange: 405,
    ...overrides,
  };
}

function makeSnapshot(
  elapsedMs: number,
  enemies: readonly RenderEnemySnapshot[],
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  const road: RenderRoadBounds = {
    left: 280,
    right: 1000,
    top: 0,
    bottom: 960,
    orientation: 'vertical',
  };
  return {
    tick: Math.max(1, Math.round((Number.isFinite(elapsedMs) ? elapsedMs : 0) / 16.67)),
    elapsedMs,
    width: 1280,
    height: 960,
    road,
    phase: 'combat',
    tide: 13,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 14,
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
    y: 317.5,
    vx: 0,
    vy: 68,
    radius: 16,
    hp: 42,
    maxHp: 42,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 68,
    contactDamage: 10,
    reward: 12,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function renderHexerDetailOps(
  enemy: RenderEnemySnapshot,
  flashIntensity: number,
  opts: {
    readonly elapsedMs?: number;
    readonly reducedMotion?: boolean;
    readonly defenseLineY?: number;
    readonly road?: RenderRoadBounds;
    readonly turret?: RenderWorldSnapshot['turret'];
    readonly renderer?: CanvasRenderer;
  } = {},
): readonly SpyOp[] {
  const spy = createCanvasSpy();
  const pipe = new FeedbackPipeline({
    seed: 9501,
    accessibility: makeA11y(flashIntensity),
  });
  const renderer = opts.renderer ?? new CanvasRenderer();
  const snapshotOverrides: Partial<RenderWorldSnapshot> = {
    ...(opts.defenseLineY !== undefined ? { defenseLineY: opts.defenseLineY } : {}),
    ...(opts.road !== undefined ? { road: opts.road } : {}),
    ...(opts.turret !== undefined ? { turret: opts.turret } : {}),
  };
  renderer.render(spy.ctx, makeSnapshot(opts.elapsedMs ?? 0, [enemy], snapshotOverrides), pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
    reducedMotion: opts.reducedMotion ?? false,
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
  expect(rotatedOps.length).toBeGreaterThanOrEqual(10);
  return rotatedOps.slice(3);
}

function isDarkBackingOp(op: SpyOp): boolean {
  const c = op.color.toUpperCase();
  return c === SPECIES_BACKING_CSS || c === SHIELD_BACKING_CSS;
}

function isBrightForegroundOp(op: SpyOp): boolean {
  const hex = parseCssHex(op.color);
  if (hex === null) {
    return false;
  }
  return rgbLum(unpackHex(hex)) >= 0.2 && op.alpha >= 0.5;
}

interface DiamondBounds {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

function parseForwardDiamondOp(op: SpyOp, r: number): DiamondBounds | null {
  if (op.op !== 'fill' || op.points.length !== 4) {
    return null;
  }
  const xs = op.points.map((p) => p[0]);
  const ys = op.points.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const rx = (maxX - minX) * 0.5;
  const ry = (maxY - minY) * 0.5;
  if (cx <= r * 1.15 || Math.abs(cy) > 1e-4 || rx <= 0 || ry <= 0) {
    return null;
  }
  return { cx, cy, rx, ry, minX, maxX, minY, maxY };
}

function stripOrders(ops: readonly SpyOp[]): readonly Omit<SpyOp, 'order'>[] {
  return ops.map(({ order: _order, ...rest }) => rest);
}

// ===========================================================================
// 1. SimAdapter Propagation & Zero-GC Slot Reset for stopRange / stunTicksLeft / defenseLineY
// ===========================================================================

describe('#63D Canvas2D #8 Scorch-Hexer Approach Pre-Heat', () => {
  it('1. propagates stopRange, stunTicksLeft & defenseLineY via adaptSimStateToRenderSnapshot and clears optional enemy fields on zero-GC slot reuse', () => {
    const sim = createSimState(20261210, { enableUpgrades: false });
    sim.ashers = [
      makeSimAsher(801, 'scorch-hexer', 'spitter', {
        y: 317.5,
        vy: 68,
        stopRange: 405,
        stunTicksLeft: 0,
      }),
      makeSimAsher(802, 'scorch-hexer', 'spitter', {
        y: 317.5,
        vy: 68,
        stopRange: 405,
        stunTicksLeft: 18,
      }),
    ];

    const snap1 = adaptSimStateToRenderSnapshot(sim);
    expect(snap1.defenseLineY).toBe(sim.world.defenseLineY);
    expect(snap1.enemies).toHaveLength(2);
    expect(snap1.enemies[0]?.stopRange).toBe(405);
    expect(snap1.enemies[0]?.stunTicksLeft).toBeUndefined();
    expect(snap1.enemies[1]?.stopRange).toBe(405);
    expect(snap1.enemies[1]?.stunTicksLeft).toBe(18);

    // End-to-end render of adapted approaching hexer emits sight-pip; stunned hexer does not
    const approachingOps = renderHexerDetailOps(snap1.enemies[0]!, 1, {
      defenseLineY: snap1.defenseLineY,
    });
    const stunnedOps = renderHexerDetailOps(snap1.enemies[1]!, 1, {
      defenseLineY: snap1.defenseLineY,
    });
    expect(
      approachingOps.filter((op) => parseForwardDiamondOp(op, 16) !== null).length,
    ).toBeGreaterThanOrEqual(2);
    expect(stunnedOps.filter((op) => parseForwardDiamondOp(op, 16) !== null)).toHaveLength(0);

    // Zero-GC slot reuse: subsequent base ashers receive the exact same slot objects with cleared fields
    const pooledRefs = snap1.enemies.slice();
    sim.ashers = [
      makeSimAsher(803, 'ash-dragger', 'crawler'),
      makeSimAsher(804, 'cinder-dart', 'sprinter', {
        stopRange: Number.NaN,
        stunTicksLeft: -3,
      }),
    ];
    const snap2 = adaptSimStateToRenderSnapshot(sim);
    expect(snap2.enemies[0]).toBe(pooledRefs[0]);
    expect(snap2.enemies[1]).toBe(pooledRefs[1]);
    expect(snap2.enemies[0]?.stopRange).toBeUndefined();
    expect(snap2.enemies[0]?.stunTicksLeft).toBeUndefined();
    expect(snap2.enemies[1]?.stopRange).toBeUndefined();
    expect(snap2.enemies[1]?.stunTicksLeft).toBeUndefined();
  });

  // =========================================================================
  // 2. Approach Pre-Heat: Vent Lift, Dorsal Sac 1.0x->1.16x Swell & 2-Pass Forward Sight-Pip
  // =========================================================================

  it('2. drives monotonic smokestack vent pre-heat, dorsal sac swell (1.0x->1.16x), and converging 2-Pass forward sight-pip across approach > 0.05', () => {
    expect(SCORCH_HEXER_APPROACH_WINDOW_PX).toBe(195);
    expect(SCORCH_HEXER_APPROACH_MIN_RATIO).toBe(0.05);

    const r = 16;
    const baseSacR = Math.max(3.8, r * 0.32);
    const idleOps = renderHexerDetailOps(makeHexer({ radius: r, stopRange: undefined }), 1);
    const idleVentRects = idleOps.filter((op) => op.op === 'fillRect' && isBrightForegroundOp(op));
    const idleOuterSac = idleOps.find(
      (op) =>
        op.op === 'fill' &&
        !isDarkBackingOp(op) &&
        op.arcs.length === 1 &&
        Math.abs(op.arcs[0]!.x - -r * 0.18) < 1e-3 &&
        Math.abs(op.arcs[0]!.r - baseSacR) < 1e-3,
    );
    expect(idleVentRects).toHaveLength(2);
    expect(idleOuterSac).toBeDefined();

    // Default defenseLineY = 820, stopRange = 405 => stopY = 415, startY = 220
    // Sample at troughMs = 468.75ms (sin = -1 => approachPulse01 = 0 => exact 1.00x baseline geometry)
    const troughMs = (3 * 1000) / (4 * SCORCH_HEXER_APPROACH_PULSE_HZ);
    const approachYs = [259, 317.5, 413] as const; // approach = 0.2, 0.5, 193/195 (~0.9897)
    const ventXs: number[] = [];
    const ventWs: number[] = [];
    const sacRs: number[] = [];
    const pipCxs: number[] = [];
    const pipRxs: number[] = [];
    const pipRys: number[] = [];

    for (const y of approachYs) {
      const expectedApproach = computeScorchHexerApproachRatio(
        { kind: 'scorch-hexer', shield: 0, maxShield: 0, hp: 42, y, vy: 68, stopRange: 405 },
        0,
        820,
      );
      expect(expectedApproach).toBeGreaterThan(SCORCH_HEXER_APPROACH_MIN_RATIO);

      const ops = renderHexerDetailOps(makeHexer({ radius: r, y }), 1, { elapsedMs: troughMs });

      // Smokestack vent lips (Pass 2) & their Pass-1 dark backings
      const fgVents = ops.filter(
        (op) => op.op === 'fillRect' && isBrightForegroundOp(op) && op.rect !== undefined,
      );
      const bkVents = ops.filter(
        (op) => op.op === 'fillRect' && isDarkBackingOp(op) && op.rect !== undefined,
      );
      expect(fgVents).toHaveLength(2);
      expect(bkVents).toHaveLength(2);
      const expectedVentX = -r * 0.96 - 1.1 * expectedApproach;
      const expectedVentW = 2.6 + 0.9 * expectedApproach;
      expect(fgVents[0]!.rect![0]).toBeCloseTo(expectedVentX, 5);
      expect(fgVents[0]!.rect![2]).toBeCloseTo(expectedVentW, 5);
      expect(bkVents[0]!.rect![0]).toBeCloseTo(expectedVentX - 1.2, 5);
      expect(bkVents[0]!.rect![2]).toBeCloseTo(expectedVentW + 2.4, 5);
      ventXs.push(fgVents[0]!.rect![0]);
      ventWs.push(fgVents[0]!.rect![2]);

      // Dorsal sac outer swell (1.0x -> 1.16x) + Pass-1 backing (+1.8px)
      const expectedSacR = baseSacR * (1 + 0.16 * expectedApproach);
      const sacArcs = ops.filter(
        (op) =>
          op.op === 'fill' &&
          op.arcs.length === 1 &&
          Math.abs(op.arcs[0]!.x - -r * 0.18) < 1e-3 &&
          Math.abs(op.arcs[0]!.y) < 1e-3,
      );
      const bkSac = sacArcs.find(isDarkBackingOp);
      const fgSacOuter = sacArcs.find(
        (op) => !isDarkBackingOp(op) && Math.abs(op.arcs[0]!.r - expectedSacR) < 1e-3,
      );
      expect(bkSac, `y=${y}: dorsal sac Pass-1 backing`).toBeDefined();
      expect(fgSacOuter, `y=${y}: dorsal sac outer swell`).toBeDefined();
      expect(bkSac!.arcs[0]!.r).toBeCloseTo(expectedSacR + 1.8, 5);
      sacRs.push(fgSacOuter!.arcs[0]!.r);

      // 2-Pass forward calibration sight-pip diamonds (Pass-1 backing + Pass-2 outer + inner core)
      const diamondOps = ops
        .map((op) => ({ op, box: parseForwardDiamondOp(op, r) }))
        .filter((entry): entry is { readonly op: SpyOp; readonly box: DiamondBounds } => entry.box !== null);
      const bkDiamonds = diamondOps.filter((e) => isDarkBackingOp(e.op));
      const fgDiamonds = diamondOps.filter((e) => isBrightForegroundOp(e.op));
      expect(bkDiamonds, `y=${y}: Pass-1 sight-pip dark backing`).toHaveLength(1);
      expect(
        fgDiamonds,
        `y=${y}: Pass-2 sight-pip foreground (outer amberAccent + 0.52x inner amberCore)`,
      ).toHaveLength(2);

      const bkBox = bkDiamonds[0]!.box;
      const sortedFg = fgDiamonds.slice().sort((a, b) => b.box.rx - a.box.rx);
      const outerFg = sortedFg[0]!;
      const innerFg = sortedFg[1]!;
      const expectedPipX = r * (1.28 + 0.12 * (1 - expectedApproach));
      const expectedPipRx = Math.max(2.6, r * (0.19 + 0.09 * expectedApproach));
      const expectedPipRy = Math.max(2.0, r * (0.14 + 0.08 * expectedApproach));

      expect(outerFg.box.cx).toBeCloseTo(expectedPipX, 5);
      expect(outerFg.box.rx).toBeCloseTo(expectedPipRx, 5);
      expect(outerFg.box.ry).toBeCloseTo(expectedPipRy, 5);
      expect(innerFg.box.cx).toBeCloseTo(expectedPipX, 5);
      expect(innerFg.box.rx).toBeCloseTo(expectedPipRx * 0.52, 5);
      expect(innerFg.box.ry).toBeCloseTo(expectedPipRy * 0.52, 5);
      expect(bkBox.cx).toBeCloseTo(expectedPipX, 5);
      // Exact +1.6px dark backing expansion on all 4 cardinal tips
      expect(outerFg.box.minX - bkBox.minX).toBeCloseTo(1.6, 5);
      expect(bkBox.maxX - outerFg.box.maxX).toBeCloseTo(1.6, 5);
      expect(outerFg.box.minY - bkBox.minY).toBeCloseTo(1.6, 5);
      expect(bkBox.maxY - outerFg.box.maxY).toBeCloseTo(1.6, 5);

      pipCxs.push(outerFg.box.cx);
      pipRxs.push(outerFg.box.rx);
      pipRys.push(outerFg.box.ry);
    }

    // Vent retracts further along -X & widens; sac swells toward 1.16x; pip converges inward & grows
    expect(ventXs[0]!).toBeLessThan(idleVentRects[0]!.rect![0]);
    expect(ventXs[1]!).toBeLessThan(ventXs[0]!);
    expect(ventXs[2]!).toBeLessThan(ventXs[1]!);

    expect(ventWs[0]!).toBeGreaterThan(idleVentRects[0]!.rect![2]);
    expect(ventWs[1]!).toBeGreaterThan(ventWs[0]!);
    expect(ventWs[2]!).toBeGreaterThan(ventWs[1]!);

    expect(sacRs[0]!).toBeGreaterThan(baseSacR);
    expect(sacRs[1]!).toBeGreaterThan(sacRs[0]!);
    expect(sacRs[2]!).toBeGreaterThan(sacRs[1]!);
    expect(sacRs[2]! / baseSacR).toBeCloseTo(1 + 0.16 * (193 / 195), 5);

    expect(pipCxs[0]!).toBeGreaterThan(pipCxs[1]!);
    expect(pipCxs[1]!).toBeGreaterThan(pipCxs[2]!);
    expect(pipRxs[2]!).toBeGreaterThan(pipRxs[1]!);
    expect(pipRxs[1]!).toBeGreaterThan(pipRxs[0]!);
    expect(pipRys[2]!).toBeGreaterThan(pipRys[1]!);
    expect(pipRys[1]!).toBeGreaterThan(pipRys[0]!);

    // Custom defenseLineY = 900, stopRange = 400, y = 402.5 => approach = 0.5 (trough = 1.00x baseline)
    const customOps = renderHexerDetailOps(
      makeHexer({ radius: r, stopRange: 400, y: 402.5 }),
      1,
      { elapsedMs: troughMs, defenseLineY: 900 },
    );
    const customOuterFg = customOps
      .map((op) => ({ op, box: parseForwardDiamondOp(op, r) }))
      .filter((e): e is { readonly op: SpyOp; readonly box: DiamondBounds } => e.box !== null && isBrightForegroundOp(e.op))
      .reduce((best, cur) => (cur.box.rx > best.box.rx ? cur : best));
    expect(customOuterFg.box.cx).toBeCloseTo(r * 1.34, 5);
    expect(customOuterFg.box.rx).toBeCloseTo(Math.max(2.6, r * 0.235), 5);
  });

  // =========================================================================
  // 3. Strict 2-Pass Contract (ALL Pass-1 Dark Backings < ALL Pass-2 Bright Foregrounds)
  // =========================================================================

  it('3. enforces strict 2-Pass order (all Pass-1 dark backings strictly before all Pass-2 bright foregrounds) on both standard & Bastion-shielded approaching hexers', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly patch: Partial<RenderEnemySnapshot>;
      readonly expectedBackings: number;
    }> = [
      { label: 'standard approaching', patch: { shield: 0, maxShield: 0 }, expectedBackings: 5 },
      {
        label: 'bastion approaching',
        patch: { shield: 60, maxShield: 60, eliteAffix: 'bastion' },
        expectedBackings: 6,
      },
    ];

    for (const tc of cases) {
      for (const y of [259, 317.5, 413] as const) {
        for (const flash of [0, 0.5, 1] as const) {
          const ops = renderHexerDetailOps(makeHexer({ y, ...tc.patch }), flash, {
            elapsedMs: 156.25,
          });
          const backingOps = ops.filter(isDarkBackingOp);
          const brightFgOps = ops.filter(isBrightForegroundOp);

          expect(
            backingOps,
            `${tc.label} y=${y}@${flash}: Pass-1 backing count`,
          ).toHaveLength(tc.expectedBackings);
          expect(brightFgOps.length).toBeGreaterThanOrEqual(7);

          const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
          const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));
          expect(
            maxBackingOrder,
            `${tc.label} y=${y}@${flash}: Pass-1 max (${maxBackingOrder}) must precede Pass-2 min (${minBrightOrder})`,
          ).toBeLessThan(minBrightOrder);

          // Specifically verify the sight-pip dark backing sits in Pass 1 before ALL bright ops
          const pipBacking = backingOps.find((op) => parseForwardDiamondOp(op, 16) !== null);
          expect(pipBacking, `${tc.label} y=${y}@${flash}: sight-pip Pass-1 backing`).toBeDefined();
          expect(pipBacking!.color.toUpperCase()).toBe(SPECIES_BACKING_CSS);
          expect(pipBacking!.alpha).toBeCloseTo(0.88, 6);
          expect(pipBacking!.order).toBeLessThan(minBrightOrder);
        }
      }
    }
  });

  // =========================================================================
  // 4. 101-Step Float & 8-Bit Monotonicity + WCAG >= 3.05:1 Across All Surfaces
  // =========================================================================

  it('4. maintains 101-step (0%..100%) float & 8-bit luminance + geometry monotonicity at both peak (156.25ms) & trough (468.75ms), small-radius floor (>=2.6px/2.0px), flash-invariant backing, zero 0%->1% cliff, and WCAG >= 3.05:1 over all surfaces incl. #25282f, #bc8025 & #fffdf7', () => {
    const surfaces = buildAuditSurfaces();
    const bkRgb = unpackHex(SPECIES_BACKING_HEX);
    const hexer = makeHexer({ radius: 16, y: 360 });
    const renderer = new CanvasRenderer();
    const peakMs = 1000 / (4 * SCORCH_HEXER_APPROACH_PULSE_HZ); // 156.25ms (sin = +1)
    const troughMs = (3 * 1000) / (4 * SCORCH_HEXER_APPROACH_PULSE_HZ); // 468.75ms (sin = -1)
    const phases = [
      { label: 'peak(156.25ms)', elapsedMs: peakMs },
      { label: 'trough(468.75ms)', elapsedMs: troughMs },
    ] as const;

    for (const phase of phases) {
      // Track both outer pip layer (idx 0, amberAccent) and 0.52x inner core layer (idx 1, amberCore)
      let layerCount = -1;
      let prevRgbs: RgbTuple[] = [];
      let prevLumF: number[][] = [];
      let prevLum8: number[][] = [];
      let pureLum0: number[] = [];
      let pureLum1: number[] = [];
      let prevOuterRx = -1;
      let prevOuterRy = -1;
      let prevInnerRx = -1;
      let prevInnerRy = -1;
      let prevBkRx = -1;
      let prevBkRy = -1;

      for (let step = 0; step <= 100; step += 1) {
        const intensity = step / 100;
        const ops = renderHexerDetailOps(hexer, intensity, {
          elapsedMs: phase.elapsedMs,
          renderer,
        });
        const diamondEntries = ops
          .map((op) => ({ op, box: parseForwardDiamondOp(op, 16) }))
          .filter((e): e is { readonly op: SpyOp; readonly box: DiamondBounds } => e.box !== null);

        const bkEntries = diamondEntries.filter((e) => isDarkBackingOp(e.op));
        const fgEntries = diamondEntries
          .filter((e) => !isDarkBackingOp(e.op))
          .sort((a, b) => b.box.rx - a.box.rx);

        expect(bkEntries, `${phase.label} step ${step}%: single Pass-1 backing`).toHaveLength(1);
        expect(bkEntries[0]!.op.color.toUpperCase()).toBe(SPECIES_BACKING_CSS);
        expect(bkEntries[0]!.op.alpha).toBeCloseTo(0.88, 9);
        expect(
          fgEntries,
          `${phase.label} step ${step}%: Pass-2 sight-pip foreground (outer amberAccent + 0.52x inner amberCore)`,
        ).toHaveLength(2);

        const bkBox = bkEntries[0]!.box;
        const outerBox = fgEntries[0]!.box;
        const innerBox = fgEntries[1]!.box;
        expect(innerBox.rx).toBeCloseTo(outerBox.rx * 0.52, 5);
        expect(innerBox.ry).toBeCloseTo(outerBox.ry * 0.52, 5);
        expect(bkBox.rx - outerBox.rx).toBeCloseTo(1.6, 5);
        expect(bkBox.ry - outerBox.ry).toBeCloseTo(1.6, 5);
        expect(outerBox.rx, `${phase.label} step ${step}% outerFg.rx >= 2.6px`).toBeGreaterThanOrEqual(2.6);
        expect(outerBox.ry, `${phase.label} step ${step}% outerFg.ry >= 2.0px`).toBeGreaterThanOrEqual(2.0);

        if (step > 0) {
          expect(
            outerBox.rx,
            `${phase.label} step ${step - 1}%->${step}% outerFg.rx monotonic non-decreasing`,
          ).toBeGreaterThanOrEqual(prevOuterRx - 1e-12);
          expect(
            outerBox.ry,
            `${phase.label} step ${step - 1}%->${step}% outerFg.ry monotonic non-decreasing`,
          ).toBeGreaterThanOrEqual(prevOuterRy - 1e-12);
          expect(
            innerBox.rx,
            `${phase.label} step ${step - 1}%->${step}% innerFg.rx monotonic non-decreasing`,
          ).toBeGreaterThanOrEqual(prevInnerRx - 1e-12);
          expect(
            innerBox.ry,
            `${phase.label} step ${step - 1}%->${step}% innerFg.ry monotonic non-decreasing`,
          ).toBeGreaterThanOrEqual(prevInnerRy - 1e-12);
          expect(
            bkBox.rx,
            `${phase.label} step ${step - 1}%->${step}% bk.rx monotonic non-decreasing`,
          ).toBeGreaterThanOrEqual(prevBkRx - 1e-12);
          expect(
            bkBox.ry,
            `${phase.label} step ${step - 1}%->${step}% bk.ry monotonic non-decreasing`,
          ).toBeGreaterThanOrEqual(prevBkRy - 1e-12);
        }
        prevOuterRx = outerBox.rx;
        prevOuterRy = outerBox.ry;
        prevInnerRx = innerBox.rx;
        prevInnerRy = innerBox.ry;
        prevBkRx = bkBox.rx;
        prevBkRy = bkBox.ry;

        if (step === 0) {
          layerCount = fgEntries.length;
          prevRgbs = fgEntries.map(() => [-1, -1, -1] as RgbTuple);
          prevLumF = fgEntries.map(() => new Array<number>(surfaces.length).fill(-1));
          prevLum8 = fgEntries.map(() => new Array<number>(surfaces.length).fill(-1));
          pureLum0 = new Array<number>(layerCount).fill(-1);
          pureLum1 = new Array<number>(layerCount).fill(-1);
        } else {
          expect(fgEntries).toHaveLength(layerCount);
        }

        for (let li = 0; li < layerCount; li += 1) {
          const fgOp = fgEntries[li]!.op;
          const hex = parseCssHex(fgOp.color);
          expect(
            hex,
            `${phase.label} step ${step}% layer ${li}: valid 6-digit hex (${fgOp.color})`,
          ).not.toBeNull();
          const rgb = unpackHex(hex!);

          if (step === 0) {
            expect(
              rgbLum(rgb),
              `${phase.label} layer ${li} Flash-OFF luminance <= 0.55`,
            ).toBeLessThanOrEqual(0.55);
          }

          expect(
            rgb[0],
            `${phase.label} layer ${li} step ${step}% R monotonic`,
          ).toBeGreaterThanOrEqual(prevRgbs[li]![0]);
          expect(
            rgb[1],
            `${phase.label} layer ${li} step ${step}% G monotonic`,
          ).toBeGreaterThanOrEqual(prevRgbs[li]![1]);
          expect(
            rgb[2],
            `${phase.label} layer ${li} step ${step}% B monotonic`,
          ).toBeGreaterThanOrEqual(prevRgbs[li]![2]);
          prevRgbs[li] = rgb;

          for (let s = 0; s < surfaces.length; s += 1) {
            const surf = surfaces[s]!;
            const effBgF = surf.pureBacking ? bkRgb : blendFloat(bkRgb, 0.88, surf.f);
            const effBg8 = surf.pureBacking ? bkRgb : blend8Bit(bkRgb, 0.88, surf.b8);
            const outF = blendFloat(rgb, fgOp.alpha, effBgF);
            const out8 = blend8Bit(rgb, fgOp.alpha, effBg8);
            const lF = rgbLum(outF);
            const l8 = rgbLum(out8);
            const crF = contrastRatio(lF, rgbLum(effBgF));
            const cr8 = contrastRatio(l8, rgbLum(effBg8));

            expect(
              crF,
              `${phase.label} layer ${li} step ${step}% ${surf.label} float CR (${crF.toFixed(3)})`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
            expect(
              cr8,
              `${phase.label} layer ${li} step ${step}% ${surf.label} 8-bit CR (${cr8.toFixed(3)})`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

            if (surf.pureBacking) {
              if (step === 0) pureLum0[li] = lF;
              if (step === 1) pureLum1[li] = lF;
            }

            if (step > 0) {
              expect(
                lF,
                `${phase.label} layer ${li} step ${step - 1}%->${step}% ${surf.label} float lum inversion`,
              ).toBeGreaterThanOrEqual(prevLumF[li]![s]! - 1e-12);
              expect(
                l8,
                `${phase.label} layer ${li} step ${step - 1}%->${step}% ${surf.label} 8-bit lum inversion`,
              ).toBeGreaterThanOrEqual(prevLum8[li]![s]! - 1e-12);
            }
            prevLumF[li]![s] = lF;
            prevLum8[li]![s] = l8;
          }
        }
      }

      // Zero 0% -> 1% luminance cliff
      for (let li = 0; li < layerCount; li += 1) {
        expect(pureLum1[li]! - pureLum0[li]!).toBeGreaterThanOrEqual(0);
        expect(pureLum1[li]! - pureLum0[li]!).toBeLessThan(0.01);
      }
    }

    // Small-radius (r = 12, early approach y = 259 => approach = 0.2) 101-step geometry monotonicity & floor guard:
    // raw r*(0.19+0.09*0.2)=2.496 < 2.6 and r*(0.14+0.08*0.2)=1.872 < 2.0 => clamped baseline must never shrink below 2.6px / 2.0px
    const smallR = 12;
    const smallHexer = makeHexer({ radius: smallR, y: 259 });
    for (const phase of phases) {
      let prevOuterRx = -1;
      let prevOuterRy = -1;
      let prevInnerRx = -1;
      let prevInnerRy = -1;
      let prevBkRx = -1;
      let prevBkRy = -1;

      for (let step = 0; step <= 100; step += 1) {
        const ops = renderHexerDetailOps(smallHexer, step / 100, {
          elapsedMs: phase.elapsedMs,
          renderer,
        });
        const diamondEntries = ops
          .map((op) => ({ op, box: parseForwardDiamondOp(op, smallR) }))
          .filter((e): e is { readonly op: SpyOp; readonly box: DiamondBounds } => e.box !== null);
        const bkEntries = diamondEntries.filter((e) => isDarkBackingOp(e.op));
        const fgEntries = diamondEntries
          .filter((e) => !isDarkBackingOp(e.op))
          .sort((a, b) => b.box.rx - a.box.rx);
        expect(bkEntries, `r=12 ${phase.label} step ${step}%: single Pass-1 backing`).toHaveLength(1);
        expect(fgEntries, `r=12 ${phase.label} step ${step}%: 2 Pass-2 foregrounds`).toHaveLength(2);

        const bkBox = bkEntries[0]!.box;
        const outerBox = fgEntries[0]!.box;
        const innerBox = fgEntries[1]!.box;

        expect(
          outerBox.rx,
          `r=12 ${phase.label} step ${step}% outerFg.rx must never drop below 2.6px`,
        ).toBeGreaterThanOrEqual(2.6);
        expect(
          outerBox.ry,
          `r=12 ${phase.label} step ${step}% outerFg.ry must never drop below 2.0px`,
        ).toBeGreaterThanOrEqual(2.0);
        expect(innerBox.rx).toBeCloseTo(outerBox.rx * 0.52, 5);
        expect(innerBox.ry).toBeCloseTo(outerBox.ry * 0.52, 5);
        expect(bkBox.rx - outerBox.rx).toBeCloseTo(1.6, 5);
        expect(bkBox.ry - outerBox.ry).toBeCloseTo(1.6, 5);

        if (step === 0) {
          // Confirm the 2.6px / 2.0px clamp floor is actively engaged at r=12, y=259
          expect(outerBox.rx).toBeCloseTo(2.6, 5);
          expect(outerBox.ry).toBeCloseTo(2.0, 5);
        }
        if (step === 100) {
          const expectedEndScale = phase.elapsedMs === peakMs ? 1.06 : 1.0;
          expect(outerBox.rx).toBeCloseTo(2.6 * expectedEndScale, 5);
          expect(outerBox.ry).toBeCloseTo(2.0 * expectedEndScale, 5);
        }

        if (step > 0) {
          expect(
            outerBox.rx,
            `r=12 ${phase.label} step ${step - 1}%->${step}% outerFg.rx monotonic`,
          ).toBeGreaterThanOrEqual(prevOuterRx - 1e-12);
          expect(
            outerBox.ry,
            `r=12 ${phase.label} step ${step - 1}%->${step}% outerFg.ry monotonic`,
          ).toBeGreaterThanOrEqual(prevOuterRy - 1e-12);
          expect(
            innerBox.rx,
            `r=12 ${phase.label} step ${step - 1}%->${step}% innerFg.rx monotonic`,
          ).toBeGreaterThanOrEqual(prevInnerRx - 1e-12);
          expect(
            innerBox.ry,
            `r=12 ${phase.label} step ${step - 1}%->${step}% innerFg.ry monotonic`,
          ).toBeGreaterThanOrEqual(prevInnerRy - 1e-12);
          expect(
            bkBox.rx,
            `r=12 ${phase.label} step ${step - 1}%->${step}% bk.rx monotonic`,
          ).toBeGreaterThanOrEqual(prevBkRx - 1e-12);
          expect(
            bkBox.ry,
            `r=12 ${phase.label} step ${step - 1}%->${step}% bk.ry monotonic`,
          ).toBeGreaterThanOrEqual(prevBkRy - 1e-12);
        }
        prevOuterRx = outerBox.rx;
        prevOuterRy = outerBox.ry;
        prevInnerRx = innerBox.rx;
        prevInnerRy = innerBox.ry;
        prevBkRx = bkBox.rx;
        prevBkRy = bkBox.ry;
      }
    }
  });

  // =========================================================================
  // 5. reducedMotion=true & Flash=0% Strict 0Hz Freeze + reducedMotion=false Negative Control
  // =========================================================================

  it('5. freezes sight-pip strictly at 0 Hz when reducedMotion=true or Flash=0%, and breathes monotonically non-negatively (+0%..+6%) at 1.6 Hz (< 2.0 Hz) when reducedMotion=false & Flash>0%', () => {
    expect(SCORCH_HEXER_APPROACH_PULSE_HZ).toBe(1.6);
    expect(SCORCH_HEXER_APPROACH_PULSE_HZ).toBeLessThan(2.0);

    const r = 16;
    const hexer = makeHexer({ radius: r, y: 317.5 });
    const peakMs = 1000 / (4 * SCORCH_HEXER_APPROACH_PULSE_HZ); // 156.25ms (sin = +1)
    const troughMs = (3 * 1000) / (4 * SCORCH_HEXER_APPROACH_PULSE_HZ); // 468.75ms (sin = -1)

    // 5A. reducedMotion=true @ Flash=100%: strictly 0 Hz bit-identical across all timestamps
    const rmRef = stripOrders(
      renderHexerDetailOps(hexer, 1, { elapsedMs: 0, reducedMotion: true }),
    );
    for (const tMs of [peakMs, 312.5, troughMs, 987, 5432] as const) {
      const sample = stripOrders(
        renderHexerDetailOps(hexer, 1, { elapsedMs: tMs, reducedMotion: true }),
      );
      expect(sample, `reducedMotion=true bit-identical @ t=${tMs}`).toEqual(rmRef);
    }

    // 5B. Flash=0% @ reducedMotion=false: strictly 0 Hz bit-identical across all timestamps
    const offRef = stripOrders(
      renderHexerDetailOps(hexer, 0, { elapsedMs: 0, reducedMotion: false }),
    );
    for (const tMs of [peakMs, 312.5, troughMs, 987, 5432] as const) {
      const sample = stripOrders(
        renderHexerDetailOps(hexer, 0, { elapsedMs: tMs, reducedMotion: false }),
      );
      expect(sample, `Flash=0% bit-identical @ t=${tMs}`).toEqual(offRef);
    }

    // 5C. Negative control: reducedMotion=false @ Flash=100% & 50% breathes non-negatively [1.00, 1 + 0.06*effFlash] at 1.6 Hz
    const extractOuterPipBox = (
      flash: number,
      tMs: number,
      reducedMotion = false,
    ): { fg: DiamondBounds; inner: DiamondBounds; bk: DiamondBounds } => {
      const ops = renderHexerDetailOps(hexer, flash, { elapsedMs: tMs, reducedMotion });
      const diamonds = ops
        .map((op) => ({ op, box: parseForwardDiamondOp(op, r) }))
        .filter((e): e is { readonly op: SpyOp; readonly box: DiamondBounds } => e.box !== null);
      const bk = diamonds.find((e) => isDarkBackingOp(e.op))!.box;
      const sortedFg = diamonds
        .filter((e) => !isDarkBackingOp(e.op))
        .sort((a, b) => b.box.rx - a.box.rx);
      const fg = sortedFg[0]!.box;
      const inner = sortedFg[1]!.box;
      return { fg, inner, bk };
    };

    const offBase = extractOuterPipBox(0, troughMs, false);
    const rmBase = extractOuterPipBox(1, troughMs, true);
    const peak100 = extractOuterPipBox(1, peakMs);
    const trough100 = extractOuterPipBox(1, troughMs);

    // Trough at Flash=100% equals exact 1.00x baseline (Flash=0% & reducedMotion=true) — never shrinks < 1.00x
    expect(trough100.fg.rx).toBeCloseTo(offBase.fg.rx, 6);
    expect(trough100.fg.ry).toBeCloseTo(offBase.fg.ry, 6);
    expect(trough100.fg.rx).toBeCloseTo(rmBase.fg.rx, 6);
    expect(trough100.fg.ry).toBeCloseTo(rmBase.fg.ry, 6);
    expect(trough100.fg.rx).toBeGreaterThanOrEqual(offBase.fg.rx);
    expect(trough100.fg.ry).toBeGreaterThanOrEqual(offBase.fg.ry);
    expect(trough100.inner.rx).toBeCloseTo(offBase.inner.rx, 6);
    expect(trough100.inner.ry).toBeCloseTo(offBase.inner.ry, 6);
    expect(trough100.inner.rx).toBeGreaterThanOrEqual(offBase.inner.rx);
    expect(trough100.inner.ry).toBeGreaterThanOrEqual(offBase.inner.ry);
    expect(trough100.bk.rx).toBeCloseTo(offBase.bk.rx, 6);
    expect(trough100.bk.ry).toBeCloseTo(offBase.bk.ry, 6);

    expect(peak100.fg.rx).toBeGreaterThan(trough100.fg.rx);
    expect(peak100.fg.ry).toBeGreaterThan(trough100.fg.ry);
    expect(peak100.fg.rx / trough100.fg.rx).toBeCloseTo(1.06, 5);
    expect(peak100.fg.ry / trough100.fg.ry).toBeCloseTo(1.06, 5);
    expect(peak100.inner.rx / trough100.inner.rx).toBeCloseTo(1.06, 5);
    expect(peak100.inner.ry / trough100.inner.ry).toBeCloseTo(1.06, 5);
    // Backing tracks breathing diamond with exact +1.6px padding at both extrema
    expect(peak100.bk.rx - peak100.fg.rx).toBeCloseTo(1.6, 5);
    expect(peak100.bk.ry - peak100.fg.ry).toBeCloseTo(1.6, 5);
    expect(trough100.bk.rx - trough100.fg.rx).toBeCloseTo(1.6, 5);
    expect(trough100.bk.ry - trough100.fg.ry).toBeCloseTo(1.6, 5);

    const peak50 = extractOuterPipBox(0.5, peakMs);
    const trough50 = extractOuterPipBox(0.5, troughMs);
    expect(trough50.fg.rx).toBeCloseTo(offBase.fg.rx, 6);
    expect(trough50.fg.ry).toBeCloseTo(offBase.fg.ry, 6);
    expect(trough50.fg.rx).toBeGreaterThanOrEqual(offBase.fg.rx);
    expect(trough50.fg.ry).toBeGreaterThanOrEqual(offBase.fg.ry);
    expect(peak50.fg.rx / trough50.fg.rx).toBeCloseTo(1.03, 5);
    expect(peak50.fg.ry / trough50.fg.ry).toBeCloseTo(1.03, 5);

    // Full-cycle + negative + multi-hour sweep at Flash=100%:
    // verifies exact smooth 0.5 + 0.5*sin(2*pi*1.6*t) waveform (ruling out half-wave clipping or 3.2 Hz |sin|)
    // and guarantees scale stays strictly within [1.00x, 1.06x] baseline
    const sweepTimestamps = [
      -troughMs, // -468.75ms => sin = +1 => 1.06x peak
      -312.5, // sin = 0 => 1.03x midpoint
      -peakMs, // -156.25ms => sin = -1 => 1.00x trough
      0, // sin = 0 => 1.03x midpoint
      78.125,
      peakMs,
      234.375,
      312.5, // sin = 0 => 1.03x midpoint
      390.625,
      troughMs,
      546.875,
      625, // sin = 0 => 1.03x midpoint
      3_600_000, // 1h session => exact multiple of 625ms => 1.03x midpoint
      3_600_000 + peakMs, // 1h + peak => 1.06x
      3_600_000 + troughMs, // 1h + trough => 1.00x
    ] as const;
    for (const tMs of sweepTimestamps) {
      const sample = extractOuterPipBox(1, tMs);
      const expectedPulse01 =
        0.5 + 0.5 * Math.sin(tMs * 0.001 * Math.PI * 2 * SCORCH_HEXER_APPROACH_PULSE_HZ);
      const expectedScale = 1 + 0.06 * expectedPulse01;
      expect(sample.fg.rx, `t=${tMs}ms fg.rx >= 1.00x baseline`).toBeGreaterThanOrEqual(offBase.fg.rx);
      expect(sample.fg.ry, `t=${tMs}ms fg.ry >= 1.00x baseline`).toBeGreaterThanOrEqual(offBase.fg.ry);
      expect(sample.fg.rx, `t=${tMs}ms fg.rx <= 1.06x baseline`).toBeLessThanOrEqual(offBase.fg.rx * 1.06 + 1e-9);
      expect(sample.fg.ry, `t=${tMs}ms fg.ry <= 1.06x baseline`).toBeLessThanOrEqual(offBase.fg.ry * 1.06 + 1e-9);
      expect(sample.fg.rx / offBase.fg.rx, `t=${tMs}ms fg.rx smooth sine scale`).toBeCloseTo(expectedScale, 5);
      expect(sample.fg.ry / offBase.fg.ry, `t=${tMs}ms fg.ry smooth sine scale`).toBeCloseTo(expectedScale, 5);
      expect(sample.inner.rx / offBase.inner.rx, `t=${tMs}ms inner.rx smooth sine scale`).toBeCloseTo(expectedScale, 5);
      expect(sample.inner.ry / offBase.inner.ry, `t=${tMs}ms inner.ry smooth sine scale`).toBeCloseTo(expectedScale, 5);
    }

    // Non-finite elapsedMs falls back cleanly to t=0 with zero NaN calls
    const t0Ref = stripOrders(
      renderHexerDetailOps(hexer, 1, { elapsedMs: 0, reducedMotion: false }),
    );
    for (const badMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      const sample = stripOrders(
        renderHexerDetailOps(hexer, 1, { elapsedMs: badMs, reducedMotion: false }),
      );
      expect(sample, `non-finite elapsedMs=${String(badMs)} matches t=0`).toEqual(t0Ref);
    }
  });

  // =========================================================================
  // 6. 100% Bit-Identical Backward Compatibility (Idle Guards & Charging States)
  // =========================================================================

  it('6. preserves 100% bit-identical rendering when charge > 0.01, stopRange missing, dead, stunned, stationary, out-of-window, or at exact 0.05 threshold', () => {
    const r = 16;

    // 6A. Idle baseline (bare snapshot without stopRange) vs all inert/guarded poses
    for (const flash of [0, 0.5, 1] as const) {
      const bareIdle = stripOrders(
        renderHexerDetailOps(makeHexer({ radius: r, stopRange: undefined, chargeRatio: 0 }), flash, {
          elapsedMs: 156.25,
        }),
      );
      expect(
        bareIdle.filter((op) => op.color.toUpperCase() === SPECIES_BACKING_CSS),
        `bare idle@${flash}: exact 4 Pass-1 backings`,
      ).toHaveLength(4);

      const inertCases: ReadonlyArray<{
        readonly label: string;
        readonly patch: Partial<RenderEnemySnapshot>;
        readonly defenseLineY?: number;
      }> = [
        { label: 'above window (y=120)', patch: { y: 120 } },
        { label: 'window start (y=220)', patch: { y: 220 } },
        { label: 'exact 0.05 threshold (y=229.75)', patch: { y: 229.75 } },
        { label: 'at brace tolerance (y=414)', patch: { y: 414 } },
        { label: 'at stopY (y=415)', patch: { y: 415 } },
        { label: 'past stopY (y=500)', patch: { y: 500 } },
        { label: 'dead hp=0', patch: { y: 317.5, hp: 0 } },
        { label: 'dead hp=-5', patch: { y: 317.5, hp: -5 } },
        { label: 'dead hp=NaN', patch: { y: 317.5, hp: Number.NaN } },
        { label: 'stunned 1 tick', patch: { y: 317.5, stunTicksLeft: 1 } },
        { label: 'stunned 30 ticks', patch: { y: 317.5, stunTicksLeft: 30 } },
        { label: 'stationary vy=0', patch: { y: 317.5, vy: 0 } },
        { label: 'knocked back vy=-12', patch: { y: 317.5, vy: -12 } },
        { label: 'vy=NaN', patch: { y: 317.5, vy: Number.NaN } },
        { label: 'stopRange=0', patch: { y: 317.5, stopRange: 0 } },
        { label: 'stopRange=-40', patch: { y: 317.5, stopRange: -40 } },
        { label: 'stopRange=NaN', patch: { y: 317.5, stopRange: Number.NaN } },
        { label: 'defenseLineY=NaN', patch: { y: 317.5 }, defenseLineY: Number.NaN },
      ];

      for (const tc of inertCases) {
        const enemy = makeHexer({ radius: r, chargeRatio: 0, ...tc.patch });
        // Note: vy <= 0 changes heading from atan2(68, 0)=pi/2 to atan2(ty-ey, tx-ex)=pi/2 because turret is directly below (x=640, y=860 > y)!
        const ops = stripOrders(
          renderHexerDetailOps(enemy, flash, {
            elapsedMs: 156.25,
            defenseLineY: tc.defenseLineY,
          }),
        );
        // Ignore world tx/ty/rot since y & vy vary across cases; compare local rotated detail draw commands bit-identically
        const stripPose = (list: readonly Omit<SpyOp, 'order'>[]) =>
          list.map(({ tx: _tx, ty: _ty, rot: _rot, ...rest }) => rest);
        expect(
          stripPose(ops),
          `${tc.label}@${flash} must be 100% bit-identical to bare idle hexer`,
        ).toEqual(stripPose(bareIdle));
      }
    }

    // 6B. Charging state (chargeRatio > 0.01) bit-identical with or without approaching stopRange
    for (const chargeRatio of [0.011, 0.5, 1.0] as const) {
      for (const flash of [0, 1] as const) {
        const bareCharging = stripOrders(
          renderHexerDetailOps(
            makeHexer({ radius: r, y: 317.5, stopRange: undefined, chargeRatio }),
            flash,
            { elapsedMs: 156.25 },
          ),
        );
        const approachingCharging = stripOrders(
          renderHexerDetailOps(
            makeHexer({ radius: r, y: 317.5, stopRange: 405, chargeRatio }),
            flash,
            { elapsedMs: 156.25 },
          ),
        );
        expect(
          approachingCharging,
          `chargeRatio=${chargeRatio}@${flash}: charging must suppress approach cue bit-identically`,
        ).toEqual(bareCharging);
      }
    }

    // 6C. chargeRatio = 0.01 boundary still permits approach pre-heat (matching computeScorchHexerApproachRatio)
    const boundaryOps = renderHexerDetailOps(
      makeHexer({ radius: r, y: 317.5, stopRange: 405, chargeRatio: 0.01 }),
      1,
      { elapsedMs: 0 },
    );
    expect(
      boundaryOps.filter((op) => parseForwardDiamondOp(op, r) !== null).length,
    ).toBeGreaterThanOrEqual(2);
  });

  // =========================================================================
  // 7. Horizontal Road Orientation Guard (No Y-Axis Default 820 Fallback)
  // =========================================================================

  it('7. suppresses vertical-axis approach pre-heat with zero NaN in horizontal road mode (pure horizontal & distant oblique drift)', () => {
    const r = 16;
    const baseSacR = Math.max(3.8, r * 0.32);
    const horizontalRoad: RenderRoadBounds = {
      left: 0,
      right: 1280,
      top: 110,
      bottom: 610,
      orientation: 'horizontal',
    };
    const horizontalTurret: RenderWorldSnapshot['turret'] = {
      x: 120,
      y: 360,
      aimAngle: 0,
      hp: 100,
      maxHp: 100,
      heat: 20,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    };
    const stripPose = (list: readonly Omit<SpyOp, 'order'>[]) =>
      list.map(({ tx: _tx, ty: _ty, rot: _rot, ...rest }) => rest);

    const horizontalCases: ReadonlyArray<{
      readonly label: string;
      readonly enemy: RenderEnemySnapshot;
      readonly defenseLineY?: number;
    }> = [
      {
        label: 'pure horizontal march (vx=-68, vy=0, defenseLineY=undefined)',
        enemy: makeHexer({
          radius: r,
          x: 1100,
          y: 317.5,
          vx: -68,
          vy: 0,
          stopRange: 405,
          chargeRatio: 0,
        }),
      },
      {
        label: 'distant oblique drift (x=1100, y=317.5, vx=-68, vy=8, stopRange=405, defenseLineY=undefined)',
        enemy: makeHexer({
          radius: r,
          x: 1100,
          y: 317.5,
          vx: -68,
          vy: 8,
          stopRange: 405,
          chargeRatio: 0,
        }),
      },
      {
        label: 'distant oblique drift with explicit defenseLineY=820',
        enemy: makeHexer({
          radius: r,
          x: 1100,
          y: 317.5,
          vx: -68,
          vy: 8,
          stopRange: 405,
          chargeRatio: 0,
        }),
        defenseLineY: 820,
      },
    ];

    for (const flash of [0, 1] as const) {
      const bareHorizontalIdle = stripOrders(
        renderHexerDetailOps(
          makeHexer({
            radius: r,
            x: 1100,
            y: 317.5,
            vx: -68,
            vy: 0,
            stopRange: undefined,
            chargeRatio: 0,
          }),
          flash,
          {
            elapsedMs: 156.25,
            road: horizontalRoad,
            turret: horizontalTurret,
          },
        ),
      );

      for (const tc of horizontalCases) {
        const ops = renderHexerDetailOps(tc.enemy, flash, {
          elapsedMs: 156.25,
          defenseLineY: tc.defenseLineY,
          road: horizontalRoad,
          turret: horizontalTurret,
        });

        // 1. Never emits forward calibration sight-pip diamond (0 backing + 0 foreground)
        expect(
          ops.filter((op) => parseForwardDiamondOp(op, r) !== null),
          `${tc.label}@${flash}: must not emit approach sight-pip diamond`,
        ).toHaveLength(0);
        expect(
          ops.filter(isDarkBackingOp),
          `${tc.label}@${flash}: exact 4 idle Pass-1 backings`,
        ).toHaveLength(4);

        // 2. Never swells dorsal sac beyond idle baseSacR
        const sacArcs = ops.filter(
          (op) =>
            op.op === 'fill' &&
            op.arcs.length === 1 &&
            Math.abs(op.arcs[0]!.x - -r * 0.18) < 1e-3 &&
            Math.abs(op.arcs[0]!.y) < 1e-3,
        );
        const bkSac = sacArcs.find(isDarkBackingOp);
        const fgSacOuter = sacArcs
          .filter((op) => !isDarkBackingOp(op))
          .reduce((best, cur) => (cur.arcs[0]!.r > best.arcs[0]!.r ? cur : best));
        expect(bkSac, `${tc.label}@${flash}: dorsal sac backing present`).toBeDefined();
        expect(bkSac!.arcs[0]!.r).toBeCloseTo(baseSacR + 1.8, 5);
        expect(fgSacOuter.arcs[0]!.r).toBeCloseTo(baseSacR, 5);

        // 3. Never retracts/widens rear smokestack vent lips beyond idle geometry
        const fgVents = ops.filter(
          (op) => op.op === 'fillRect' && isBrightForegroundOp(op) && op.rect !== undefined,
        );
        const bkVents = ops.filter(
          (op) => op.op === 'fillRect' && isDarkBackingOp(op) && op.rect !== undefined,
        );
        expect(fgVents).toHaveLength(2);
        expect(bkVents).toHaveLength(2);
        for (const vent of fgVents) {
          expect(vent.rect![0]).toBeCloseTo(-r * 0.96, 5);
          expect(vent.rect![2]).toBeCloseTo(2.6, 5);
        }
        for (const bkVent of bkVents) {
          expect(bkVent.rect![0]).toBeCloseTo(-r * 0.96 - 1.2, 5);
          expect(bkVent.rect![2]).toBeCloseTo(2.6 + 2.4, 5);
        }

        // 4. Local detail draw commands are 100% bit-identical to bare horizontal idle baseline
        expect(
          stripPose(stripOrders(ops)),
          `${tc.label}@${flash}: must be 100% bit-identical to idle baseline`,
        ).toEqual(stripPose(bareHorizontalIdle));
      }
    }
  });
});
