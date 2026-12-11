import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASHLING_ELITE_AFFIX_BY_ID,
  ASHLING_ELITE_AFFIX_IDS,
  type AshlingEliteAffixId,
} from '../src/data/ashlingsExpansion.ts';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
} from '../src/render/ashlingVisuals.ts';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import type {
  RenderEnemySnapshot,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { adaptSimStateToRenderSnapshot } from '../src/render/simAdapter.ts';
import { createSimState } from '../src/sim/engine.ts';
import type { Asher, AsherArchetype } from '../src/sim/types.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Exact Float & 8-Bit sRGB Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const DARK_BACKING_HEX = 0x0d1015;
const DARK_BACKING_CSS = '#0D1015';
const DARK_BACKING_ALPHA = 0.84;
const HAZARD_STRIPE_HEX = 0xbc8025;
const MIN_WCAG_CR = 3.05;
const MAX_FLASH_OFF_LUM = 0.55;
const MAX_PULSE_DELTA_L = 0.048;

const BASE_SURFACES = [
  { label: '#0b0e14', hex: 0x0b0e14 },
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
  { label: '#464b56', hex: 0x464b56 },
  { label: '#4e5460', hex: 0x4e5460 },
] as const;

const FLASH_TIERS = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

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

function buildAuditSurfaces(): AuditSurface[] {
  const out: AuditSurface[] = [];
  const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
  for (const base of BASE_SURFACES) {
    const baseRgb = unpackHex(base.hex);
    out.push({ label: base.label, f: baseRgb, b8: baseRgb });
    let cf = baseRgb;
    let c8 = baseRgb;
    for (let layers = 1; layers <= 2; layers += 1) {
      cf = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, cf);
      c8 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, c8);
      out.push({ label: `${base.label}+${layers}xWarderON`, f: cf, b8: c8 });
    }
  }
  const hazardRgb = unpackHex(HAZARD_STRIPE_HEX);
  out.push({ label: '#bc8025', f: hazardRgb, b8: hazardRgb });
  return out;
}

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy
// ---------------------------------------------------------------------------

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly pathPoints: readonly (readonly [number, number])[];
  readonly rect?: readonly [number, number, number, number];
  readonly translatedX: number;
  readonly translatedY: number;
  readonly rotatedRad: number;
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

  interface State {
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

  let st: State = {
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
  const stack: State[] = [];
  let curPts: Array<readonly [number, number]> = [];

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
    setLineDash(_segments: number[]): void {},
    beginPath(): void {
      curPts = [];
    },
    moveTo(x: number, y: number): void {
      checkFinite(x, y);
      curPts.push([Number(x.toFixed(4)), Number(y.toFixed(4))]);
    },
    lineTo(x: number, y: number): void {
      checkFinite(x, y);
      curPts.push([Number(x.toFixed(4)), Number(y.toFixed(4))]);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      checkFinite(cpx, cpy, x, y);
      curPts.push([Number(x.toFixed(4)), Number(y.toFixed(4))]);
    },
    closePath(): void {},
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    clip(): void {},
    arc(x: number, y: number, r: number, sAngle: number, eAngle: number): void {
      checkFinite(x, y, r, sAngle, eAngle);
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
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        pathPoints: curPts.slice(),
        translatedX: st.tx,
        translatedY: st.ty,
        rotatedRad: st.rot,
      });
    },
    stroke(): void {
      ops.push({
        order: seq++,
        op: 'stroke',
        color: st.strokeStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        pathPoints: curPts.slice(),
        translatedX: st.tx,
        translatedY: st.ty,
        rotatedRad: st.rot,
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
        pathPoints: [],
        rect: [Number(x.toFixed(4)), Number(y.toFixed(4)), Number(w.toFixed(4)), Number(h.toFixed(4))],
        translatedX: st.tx,
        translatedY: st.ty,
        rotatedRad: st.rot,
      });
    },
    fillText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
    strokeText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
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

function makeWorldSnapshot(
  enemies: readonly RenderEnemySnapshot[],
  elapsedMs = 1000,
): RenderWorldSnapshot {
  return {
    tick: 60,
    elapsedMs,
    width: 540,
    height: 960,
    road: {
      left: 50,
      right: 490,
      top: 0,
      bottom: 960,
      orientation: 'vertical',
    },
    phase: 'combat',
    tide: 13,
    totalTides: 20,
    tideProgress: 0.4,
    kills: 20,
    turret: {
      x: 270,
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

function makeEnemy(overrides: Partial<RenderEnemySnapshot>): RenderEnemySnapshot {
  return {
    id: 'e-r62',
    kind: 'crawler',
    species: 'ash-dragger',
    x: 270,
    y: 400,
    vx: 0,
    vy: 60,
    radius: 16,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    ...overrides,
  };
}

function makeSimAsher(
  id: number,
  kind: string,
  archetype: AsherArchetype,
  extra: Partial<Asher> = {},
): Asher {
  return {
    id,
    kind,
    name: kind,
    archetype,
    x: 270,
    y: 420,
    vx: 0,
    vy: 40,
    radius: 16,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.3,
    speed: 40,
    contactDamage: 8,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...extra,
  };
}

function renderEnemyOps(
  enemy: RenderEnemySnapshot,
  flashEnabled: boolean,
  flashIntensity: number,
  elapsedMs = 1000,
  showEnemyBars = false,
): {
  readonly enemyOps: readonly SpyOp[];
  readonly saveDepth: number;
  readonly nanCalls: number;
} {
  const spy = createCanvasSpy();
  const renderer = new CanvasRenderer();
  const pipeline = new FeedbackPipeline({
    accessibility: {
      flashEnabled,
      flashIntensity,
      shakeEnabled: false,
      shakeIntensity: 0,
    },
  });
  renderer.render(spy.ctx, makeWorldSnapshot([enemy], elapsedMs), pipeline, {
    showMinimalHud: false,
    showAimReticle: false,
    showEnemyBars,
    dtMs: 16,
  });
  const enemyOps = spy.ops.filter(
    (op) => Math.abs(op.translatedX - enemy.x) < 1e-3 && Math.abs(op.translatedY - enemy.y) < 1e-3,
  );
  return {
    enemyOps,
    saveDepth: spy.getSaveDepth(),
    nanCalls: spy.getNanCalls(),
  };
}

function extractAffixOps(
  baseEnemy: RenderEnemySnapshot,
  affixId: AshlingEliteAffixId,
  flashEnabled: boolean,
  flashIntensity: number,
  elapsedMs = 0,
): {
  readonly affixOps: readonly SpyOp[];
  readonly backingOps: readonly SpyOp[];
  readonly fgOps: readonly SpyOp[];
  readonly saveDepth: number;
  readonly nanCalls: number;
} {
  const baseRender = renderEnemyOps(
    { ...baseEnemy, eliteAffix: undefined },
    flashEnabled,
    flashIntensity,
    elapsedMs,
    false,
  );
  const affixRender = renderEnemyOps(
    { ...baseEnemy, eliteAffix: affixId },
    flashEnabled,
    flashIntensity,
    elapsedMs,
    false,
  );
  expect(baseRender.saveDepth).toBe(0);
  expect(baseRender.nanCalls).toBe(0);
  expect(affixRender.saveDepth).toBe(0);
  expect(affixRender.nanCalls).toBe(0);

  const affixOps = affixRender.enemyOps.slice(baseRender.enemyOps.length);
  const backingOps = affixOps.filter((op) => op.color.toUpperCase() === DARK_BACKING_CSS);
  const fgOps = affixOps.filter((op) => op.color.toUpperCase() !== DARK_BACKING_CSS);
  return {
    affixOps,
    backingOps,
    fgOps,
    saveDepth: affixRender.saveDepth,
    nanCalls: affixRender.nanCalls,
  };
}

function computePointsBBox(ops: readonly SpyOp[]): {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const op of ops) {
    for (const pt of op.pathPoints) {
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minY) minY = pt[1];
      if (pt[1] > maxY) maxY = pt[1];
    }
  }
  return { minX, maxX, minY, maxY };
}

function rectsOverlap(
  a: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number },
  b: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number },
): boolean {
  return a.minX < b.maxX - 1e-6 && a.maxX > b.minX + 1e-6 && a.minY < b.maxY - 1e-6 && a.maxY > b.minY + 1e-6;
}

// ---------------------------------------------------------------------------
// R62 Regression Suite
// ---------------------------------------------------------------------------

describe('R62 Canvas2D Elite Affix Propagation & Bilateral Shoulder-Wing Rendering', () => {
  it('1. adaptSimStateToRenderSnapshot() forwards all 4 eliteAffix values, strips Boss affix, and resets slot.eliteAffix to undefined on zero-GC pool reuse', () => {
    const sim = createSimState(20261205, { enableUpgrades: false });
    sim.ashers = [
      makeSimAsher(901, 'ash-dragger', 'crawler', { eliteAffix: 'surge' }),
      makeSimAsher(902, 'slag-aegis', 'armored', { eliteAffix: 'bastion', shield: 155, maxShield: 155 }),
      makeSimAsher(903, 'cinder-brood', 'splitter', { eliteAffix: 'fission' }),
      makeSimAsher(904, 'kiln-ram', 'crawler', { eliteAffix: 'scorch-wake' }),
      makeSimAsher(905, 'tidebringer-cindermaw', 'warden', {
        isBoss: true,
        formIndex: 1,
        eliteAffix: 'surge',
      }),
    ];

    const snap1 = adaptSimStateToRenderSnapshot(sim);
    expect(snap1.enemies).toHaveLength(5);
    expect(snap1.enemies[0]?.eliteAffix).toBe('surge');
    expect(snap1.enemies[1]?.eliteAffix).toBe('bastion');
    expect(snap1.enemies[2]?.eliteAffix).toBe('fission');
    expect(snap1.enemies[3]?.eliteAffix).toBe('scorch-wake');
    expect(snap1.enemies[4]?.eliteAffix).toBeUndefined();

    // Capture pooled references and overwrite with un-affixed ashers
    const pooledRefs = snap1.enemies.slice();
    sim.ashers = [
      makeSimAsher(911, 'ash-dragger', 'crawler'),
      makeSimAsher(912, 'cinder-dart', 'sprinter'),
      makeSimAsher(913, 'slag-carapace', 'armored'),
      makeSimAsher(914, 'fissure-husk', 'splitter'),
    ];

    const snap2 = adaptSimStateToRenderSnapshot(sim);
    expect(snap2.enemies).toHaveLength(4);
    for (let i = 0; i < 4; i += 1) {
      const slot = snap2.enemies[i]!;
      expect(slot).toBe(pooledRefs[i]);
      expect(slot.eliteAffix).toBeUndefined();
    }

    // Re-populate with reversed affix order to confirm in-place update without stale values
    const reversedAffixes: readonly AshlingEliteAffixId[] = [
      'scorch-wake',
      'fission',
      'bastion',
      'surge',
    ];
    sim.ashers = reversedAffixes.map((affix, idx) =>
      makeSimAsher(921 + idx, 'scorch-hexer', 'spitter', { eliteAffix: affix }),
    );
    const snap3 = adaptSimStateToRenderSnapshot(sim);
    for (let i = 0; i < 4; i += 1) {
      expect(snap3.enemies[i]).toBe(pooledRefs[i]);
      expect(snap3.enemies[i]?.eliteAffix).toBe(reversedAffixes[i]);
    }

    // Dead (hp <= 0 / NaN), non-boss warden, and invalid runtime affix strings all adapt to undefined
    sim.ashers = [
      makeSimAsher(931, 'cinder-brood', 'splitter', { hp: 0, eliteAffix: 'fission' }),
      makeSimAsher(932, 'ash-dragger', 'crawler', { hp: Number.NaN, eliteAffix: 'surge' }),
      makeSimAsher(933, 'tidebringer-warden', 'warden', {
        isBoss: false,
        eliteAffix: 'bastion',
      }),
      makeSimAsher(934, 'kiln-ram', 'crawler', {
        eliteAffix: 'bogus' as unknown as AshlingEliteAffixId,
      }),
    ];
    const snap4 = adaptSimStateToRenderSnapshot(sim);
    expect(snap4.enemies).toHaveLength(4);
    for (let i = 0; i < 4; i += 1) {
      expect(snap4.enemies[i]).toBe(pooledRefs[i]);
      expect(snap4.enemies[i]?.eliteAffix).toBeUndefined();
    }
  });

  it('2. CanvasRenderer renders distinct dark-backed (#0D1015 @ 0.84) bilateral shoulder-wing polygons for all 4 affixes, 0 ops when undefined or Boss, 0 stroke ops, balanced saveDepth', () => {
    const baseEnemy = makeEnemy({ radius: 16 });
    const fingerprints = new Set<string>();
    const fgColorSet = new Set<string>();

    // Baseline enemy without eliteAffix emits ZERO #0D1015 @ 0.84 affix ops
    const baseline = renderEnemyOps(baseEnemy, true, 1, 167, false);
    expect(baseline.saveDepth).toBe(0);
    expect(baseline.nanCalls).toBe(0);
    expect(
      baseline.enemyOps.filter(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === DARK_BACKING_CSS &&
          Math.abs(op.alpha - DARK_BACKING_ALPHA) < 1e-4,
      ),
    ).toHaveLength(0);

    for (const affixId of ASHLING_ELITE_AFFIX_IDS) {
      const { affixOps, backingOps, fgOps } = extractAffixOps(baseEnemy, affixId, true, 1, 167);
      expect(affixOps.length, `${affixId} emits backing + fg ops`).toBeGreaterThanOrEqual(6);
      expect(backingOps.length, `${affixId} emits Pass-1 dark backing`).toBeGreaterThanOrEqual(2);
      expect(fgOps.length, `${affixId} emits Pass-2 foreground`).toBeGreaterThanOrEqual(4);

      // Pure filled polygons only (0 strokes) in unrotated bilateral shoulder space
      for (const op of affixOps) {
        expect(op.op, `${affixId} uses fill-only geometry`).toBe('fill');
        expect(Math.abs(op.rotatedRad), `${affixId} unrotated screen-aligned shoulders`).toBeLessThan(1e-6);
        expect(op.pathPoints.length, `${affixId} closed tri/quad polygon`).toBeGreaterThanOrEqual(3);
      }

      // Pass-1 dark backing (#0D1015 @ 0.84) emitted STRICTLY before Pass-2 foreground
      const firstFgIdx = affixOps.findIndex((op) => op.color.toUpperCase() !== DARK_BACKING_CSS);
      expect(firstFgIdx).toBe(backingOps.length);
      for (let i = 0; i < firstFgIdx; i += 1) {
        expect(affixOps[i]!.color.toUpperCase()).toBe(DARK_BACKING_CSS);
        expect(affixOps[i]!.alpha).toBeCloseTo(DARK_BACKING_ALPHA, 4);
      }
      for (let i = firstFgIdx; i < affixOps.length; i += 1) {
        expect(affixOps[i]!.color.toUpperCase()).not.toBe(DARK_BACKING_CSS);
      }

      // Bilateral symmetry: left flank (all x < 0) and right flank (all x > 0) both populated & mirrored
      const leftFg = fgOps.filter((op) => op.pathPoints.every((p) => p[0] < 0));
      const rightFg = fgOps.filter((op) => op.pathPoints.every((p) => p[0] > 0));
      const leftBk = backingOps.filter((op) => op.pathPoints.every((p) => p[0] < 0));
      const rightBk = backingOps.filter((op) => op.pathPoints.every((p) => p[0] > 0));
      expect(leftFg.length, `${affixId} left fg ops`).toBeGreaterThanOrEqual(2);
      expect(rightFg.length, `${affixId} right fg ops`).toBe(leftFg.length);
      expect(leftBk.length, `${affixId} left backing ops`).toBeGreaterThanOrEqual(1);
      expect(rightBk.length, `${affixId} right backing ops`).toBe(leftBk.length);

      // Backing strictly encloses foreground on right flank with >= 2.0px total span pad
      const rBkBox = computePointsBBox(rightBk);
      const rFgBox = computePointsBBox(rightFg);
      expect(rBkBox.minX).toBeLessThan(rFgBox.minX);
      expect(rBkBox.maxX).toBeGreaterThan(rFgBox.maxX);
      expect(rBkBox.minY).toBeLessThan(rFgBox.minY);
      expect(rBkBox.maxY).toBeGreaterThan(rFgBox.maxY);
      expect((rBkBox.maxX - rBkBox.minX) - (rFgBox.maxX - rFgBox.minX)).toBeGreaterThanOrEqual(2.0 - 1e-3);
      expect((rBkBox.maxY - rBkBox.minY) - (rFgBox.maxY - rFgBox.minY)).toBeGreaterThanOrEqual(2.0 - 1e-3);

      // Mirror check: left bbox matches negated right bbox
      const lFgBox = computePointsBBox(leftFg);
      expect(lFgBox.minX).toBeCloseTo(-rFgBox.maxX, 2);
      expect(lFgBox.maxX).toBeCloseTo(-rFgBox.minX, 2);
      expect(lFgBox.minY).toBeCloseTo(rFgBox.minY, 2);
      expect(lFgBox.maxY).toBeCloseTo(rFgBox.maxY, 2);

      const affixDef = ASHLING_ELITE_AFFIX_BY_ID[affixId];
      const expectedHex = affixDef.sigilAccentHex ?? affixDef.accentHex;
      const actualHex = parseCssHex(fgOps[0]!.color);
      expect(actualHex).toBe(expectedHex);
      fgColorSet.add(fgOps[0]!.color.toUpperCase());

      const sig = fgOps
        .map((op) => op.pathPoints.map((p) => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`).join(';'))
        .join('|');
      fingerprints.add(`${fgOps.length}:${sig}`);
    }

    expect(fingerprints.size).toBe(4);
    expect(fgColorSet.size).toBe(4);

    // Boss guard: Boss with eliteAffix emits ZERO affix ops
    const bossPlain = makeEnemy({ id: 'b-1', kind: 'boss', isBoss: true, radius: 44, species: 'tidebringer-cindermaw' });
    const bossWithAffix = { ...bossPlain, eliteAffix: 'surge' as const };
    expect(renderEnemyOps(bossWithAffix, true, 1, 167, false).enemyOps).toEqual(
      renderEnemyOps(bossPlain, true, 1, 167, false).enemyOps,
    );

    // Dead enemy guard: hp <= 0 or NaN with eliteAffix emits ZERO affix ops vs eliteAffix: undefined
    const deadCases: readonly RenderEnemySnapshot[] = [
      makeEnemy({ hp: 0, eliteAffix: 'surge' }),
      makeEnemy({ hp: -5, eliteAffix: 'bastion' }),
      makeEnemy({ hp: Number.NaN, eliteAffix: 'fission' }),
    ];
    for (const deadEnemy of deadCases) {
      const deadPlain = { ...deadEnemy, eliteAffix: undefined };
      const deadWithAffixRes = renderEnemyOps(deadEnemy, true, 1, 167, false);
      const deadPlainRes = renderEnemyOps(deadPlain, true, 1, 167, false);
      expect(deadWithAffixRes.saveDepth).toBe(0);
      expect(deadWithAffixRes.nanCalls).toBe(0);
      expect(deadWithAffixRes.enemyOps).toEqual(deadPlainRes.enemyOps);
    }

    // Non-finite elapsedMs & invalid runtime affix safety
    const nanElapsed = renderEnemyOps(makeEnemy({ eliteAffix: 'bastion' }), true, 1, Number.NaN, false);
    expect(nanElapsed.saveDepth).toBe(0);
    expect(nanElapsed.nanCalls).toBe(0);
    const invalidAffixEnemy = {
      ...baseEnemy,
      eliteAffix: 'not-a-valid-affix' as unknown as AshlingEliteAffixId,
    };
    const invalidRender = renderEnemyOps(invalidAffixEnemy, true, 1, 167, false);
    expect(invalidRender.saveDepth).toBe(0);
    expect(invalidRender.nanCalls).toBe(0);
    expect(invalidRender.enemyOps).toEqual(baseline.enemyOps);
  });

  it('3. Zero overlap between bilateral affix sigils and own HP/Shield micro-bars across all radii r in {10..20} and expansion species #7..#12', () => {
    const radii = [10, 12, 14, 16, 18, 20] as const;
    const speciesList = [
      { kind: 'crawler' as const, species: 'ash-dragger' },
      { kind: 'armored' as const, species: 'slag-aegis' },
      { kind: 'spitter' as const, species: 'scorch-hexer' },
      { kind: 'armored' as const, species: 'ash-warder' },
      { kind: 'rusher' as const, species: 'flare-skitter' },
      { kind: 'splitter' as const, species: 'cinder-brood' },
      { kind: 'crawler' as const, species: 'kiln-ram' },
    ];

    for (const r of radii) {
      for (const affixId of ASHLING_ELITE_AFFIX_IDS) {
        const damaged = makeEnemy({
          radius: r,
          hp: 40,
          maxHp: 100,
          shield: 30,
          maxShield: 60,
          eliteAffix: affixId,
        });
        const noBarRes = renderEnemyOps(damaged, true, 1, 167, false);
        const withBarRes = renderEnemyOps(damaged, true, 1, 167, true);
        expect(withBarRes.saveDepth).toBe(0);
        expect(withBarRes.nanCalls).toBe(0);

        const barRectOps = withBarRes.enemyOps
          .slice(noBarRes.enemyOps.length)
          .filter((op) => op.op === 'fillRect' && op.rect !== undefined);
        expect(barRectOps.length).toBeGreaterThanOrEqual(4); // HP bg+fill + Shield bg+fill

        const { affixOps } = extractAffixOps(damaged, affixId, true, 1, 167);
        expect(affixOps.length, `${affixId} r=${r} emits affix ops`).toBeGreaterThanOrEqual(6);
        const affixBox = computePointsBBox(affixOps);

        for (const barOp of barRectOps) {
          const [bx, by, bw, bh] = barOp.rect!;
          const barBox = { minX: bx, maxX: bx + bw, minY: by, maxY: by + bh };
          expect(
            rectsOverlap(affixBox, barBox),
            `${affixId} r=${r} must not overlap HP/shield bar`,
          ).toBe(false);
        }

        // Also check damaged HP without shield (bar sits lower: by = -r - 11, bottom = -r - 6)
        const noShieldDamaged = makeEnemy({
          radius: r,
          hp: 40,
          maxHp: 100,
          shield: 0,
          maxShield: 0,
          eliteAffix: affixId,
        });
        const nsNoBar = renderEnemyOps(noShieldDamaged, true, 1, 167, false);
        const nsWithBar = renderEnemyOps(noShieldDamaged, true, 1, 167, true);
        const nsBarRects = nsWithBar.enemyOps
          .slice(nsNoBar.enemyOps.length)
          .filter((op) => op.op === 'fillRect' && op.rect !== undefined);
        expect(nsBarRects.length).toBeGreaterThanOrEqual(2);
        for (const barOp of nsBarRects) {
          const [bx, by, bw, bh] = barOp.rect!;
          const barBox = { minX: bx, maxX: bx + bw, minY: by, maxY: by + bh };
          expect(
            rectsOverlap(affixBox, barBox),
            `${affixId} r=${r} must not overlap unshielded HP bar`,
          ).toBe(false);
        }
      }
    }

    // Smoke-verify affix renders cleanly on all 7 species (base + #7..#12)
    for (const sp of speciesList) {
      const { affixOps } = extractAffixOps(
        makeEnemy({ kind: sp.kind, species: sp.species, radius: 18 }),
        'bastion',
        true,
        1,
        167,
      );
      expect(affixOps.length, `${sp.species} bastion affix ops`).toBeGreaterThanOrEqual(6);
    }
  });

  it('4. Exact float & 8-bit sRGB WCAG CR >= 3.05:1 over #0b0e14..#4e5460, 2x WarderON & #bc8025, Flash-OFF L <= 0.55, Flash 0%..100% monotonic, and calm <= 1.5Hz pulse |ΔL| <= 0.048', () => {
    const surfaces = buildAuditSurfaces();
    const baseEnemy = makeEnemy({ radius: 16 });
    const bkRgb = unpackHex(DARK_BACKING_HEX);
    const hazardRgb = unpackHex(HAZARD_STRIPE_HEX);

    // Backing #0D1015 @ 0.84 vs #bc8025 hazard floor clears WCAG >= 3.05:1 (float & 8-bit)
    const bkHazardF = blendFloat(bkRgb, DARK_BACKING_ALPHA, hazardRgb);
    const bkHazard8 = blend8Bit(bkRgb, DARK_BACKING_ALPHA, hazardRgb);
    expect(contrastRatio(rgbLum(bkHazardF), rgbLum(hazardRgb))).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    expect(contrastRatio(rgbLum(bkHazard8), rgbLum(hazardRgb))).toBeGreaterThanOrEqual(MIN_WCAG_CR);

    // Pulse phases for 1.5 Hz (period = 666.67ms): 0ms (sin=0), 167ms (sin≈+1), 500ms (sin≈-1)
    const pulseSampleMs = [0, 167, 500] as const;

    for (const affixId of ASHLING_ELITE_AFFIX_IDS) {
      // Flash-OFF must be completely steady (zero pulse drift across t=0, 167, 500ms)
      const offT0 = extractAffixOps(baseEnemy, affixId, false, 0, 0).fgOps;
      const offT167 = extractAffixOps(baseEnemy, affixId, false, 0, 167).fgOps;
      const offT500 = extractAffixOps(baseEnemy, affixId, false, 0, 500).fgOps;
      expect(offT0[0]!.color).toBe(offT167[0]!.color);
      expect(offT0[0]!.alpha).toBeCloseTo(offT167[0]!.alpha, 6);
      expect(offT0[0]!.alpha).toBeCloseTo(offT500[0]!.alpha, 6);

      // Flash-OFF raw luminance <= 0.55
      const offHex = parseCssHex(offT0[0]!.color);
      expect(offHex).not.toBeNull();
      expect(rgbLum(unpackHex(offHex!)), `${affixId} Flash-OFF raw L <= 0.55`).toBeLessThanOrEqual(
        MAX_FLASH_OFF_LUM,
      );

      // Calm pulse |ΔL| <= 0.048 between trough (500ms) and peak (167ms) at Flash 100%
      const troughFg = extractAffixOps(baseEnemy, affixId, true, 1, 500).fgOps[0]!;
      const peakFg = extractAffixOps(baseEnemy, affixId, true, 1, 167).fgOps[0]!;
      const troughRgb = unpackHex(parseCssHex(troughFg.color)!);
      const peakRgb = unpackHex(parseCssHex(peakFg.color)!);
      expect(peakFg.alpha).toBeGreaterThanOrEqual(troughFg.alpha);

      for (const surf of surfaces) {
        const effBgF = blendFloat(bkRgb, DARK_BACKING_ALPHA, surf.f);
        const effBg8 = blend8Bit(bkRgb, DARK_BACKING_ALPHA, surf.b8);
        const dLF = Math.abs(
          rgbLum(blendFloat(peakRgb, peakFg.alpha, effBgF)) -
            rgbLum(blendFloat(troughRgb, troughFg.alpha, effBgF)),
        );
        const dL8 = Math.abs(
          rgbLum(blend8Bit(peakRgb, peakFg.alpha, effBg8)) -
            rgbLum(blend8Bit(troughRgb, troughFg.alpha, effBg8)),
        );
        expect(dLF, `${affixId} float pulse |ΔL| over ${surf.label}`).toBeLessThanOrEqual(
          MAX_PULSE_DELTA_L,
        );
        expect(dL8, `${affixId} 8-bit pulse |ΔL| over ${surf.label}`).toBeLessThanOrEqual(
          MAX_PULSE_DELTA_L,
        );
      }

      // Full WCAG CR >= 3.05:1 & strict Flash 0%..100% monotonicity across all surfaces & pulse phases
      for (const tMs of pulseSampleMs) {
        const floatLumsBySurf = new Map<string, number[]>();
        const bit8LumsBySurf = new Map<string, number[]>();

        for (const tier of FLASH_TIERS) {
          const { backingOps, fgOps } = extractAffixOps(
            baseEnemy,
            affixId,
            tier.flashEnabled,
            tier.flashIntensity,
            tMs,
          );
          const bkAlpha = backingOps[0]!.alpha;
          const fgHex = parseCssHex(fgOps[0]!.color);
          expect(fgHex).not.toBeNull();
          const fgRgb = unpackHex(fgHex!);
          const fgAlpha = fgOps[0]!.alpha;

          for (const surf of surfaces) {
            const effBgF = blendFloat(bkRgb, bkAlpha, surf.f);
            const effBg8 = blend8Bit(bkRgb, bkAlpha, surf.b8);
            const outF = blendFloat(fgRgb, fgAlpha, effBgF);
            const out8 = blend8Bit(fgRgb, fgAlpha, effBg8);
            const lOutF = rgbLum(outF);
            const lOut8 = rgbLum(out8);

            const crF = contrastRatio(lOutF, rgbLum(effBgF));
            const cr8 = contrastRatio(lOut8, rgbLum(effBg8));
            expect(
              crF,
              `${affixId} float CR over ${surf.label} @${tier.label} t=${tMs}ms`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
            expect(
              cr8,
              `${affixId} 8-bit CR over ${surf.label} @${tier.label} t=${tMs}ms`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

            if (!tier.flashEnabled) {
              expect(lOutF, `${affixId} Flash-OFF composited float L over ${surf.label}`).toBeLessThanOrEqual(
                MAX_FLASH_OFF_LUM,
              );
              expect(lOut8, `${affixId} Flash-OFF composited 8-bit L over ${surf.label}`).toBeLessThanOrEqual(
                MAX_FLASH_OFF_LUM,
              );
            }

            let arrF = floatLumsBySurf.get(surf.label);
            if (!arrF) {
              arrF = [];
              floatLumsBySurf.set(surf.label, arrF);
            }
            arrF.push(lOutF);

            let arr8 = bit8LumsBySurf.get(surf.label);
            if (!arr8) {
              arr8 = [];
              bit8LumsBySurf.set(surf.label, arr8);
            }
            arr8.push(lOut8);
          }
        }

        for (const surf of surfaces) {
          const arrF = floatLumsBySurf.get(surf.label)!;
          const arr8 = bit8LumsBySurf.get(surf.label)!;
          for (let i = 1; i < arrF.length; i += 1) {
            expect(
              arrF[i]!,
              `${affixId} float monotonic @t=${tMs}ms ${surf.label} step ${i}`,
            ).toBeGreaterThanOrEqual(arrF[i - 1]! - 1e-9);
            expect(
              arr8[i]!,
              `${affixId} 8-bit monotonic @t=${tMs}ms ${surf.label} step ${i}`,
            ).toBeGreaterThanOrEqual(arr8[i - 1]! - 1e-9);
          }
          expect(
            arrF[arrF.length - 1]!,
            `${affixId} Flash 100% strictly brighter than 0% (float) on ${surf.label}`,
          ).toBeGreaterThan(arrF[0]!);
          expect(
            arr8[arr8.length - 1]!,
            `${affixId} Flash 100% strictly brighter than 0% (8-bit) on ${surf.label}`,
          ).toBeGreaterThan(arr8[0]!);
        }
      }
    }
  });

  it('5. EnrageIgnitionPulse dark-backing filter (L1028-1029) excludes 0x0d1015 without weakening highlight checks, and modified render files satisfy strict hygiene', () => {
    const hordeTestSrc = readFileSync(
      resolve(process.cwd(), 'tests/horde-6to12-presentation.test.ts'),
      'utf8',
    );
    const enrageStart = hordeTestSrc.indexOf('s.hordeSpecialFx.triggerEnrageIgnition(');
    expect(enrageStart).toBeGreaterThan(-1);
    const enrageSlice = hordeTestSrc.slice(enrageStart, enrageStart + 1200);
    expect(enrageSlice).toContain(
      'const primaryTris = s.fxGfx.triangles.filter((t) => t.alpha >= 0.55 && t.color !== 0x0d1015);',
    );
    expect(enrageSlice).toContain(
      'const coreGlowTris = s.fxGfx.triangles.filter((t) => t.alpha < 0.55 && t.color !== 0x0d1015);',
    );

    const forbiddenStrokeToken = 'stroke' + 'Path';
    const ownedRenderFiles = [
      'src/render/contracts.ts',
      'src/render/simAdapter.ts',
      'src/render/canvasRenderer.ts',
    ];
    for (const rel of ownedRenderFiles) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(src.includes(forbiddenStrokeToken), `${rel} has zero forbidden stroke token`).toBe(false);
    }
  });
});
