import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
} from '../src/render/ashlingVisuals.ts';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import type {
  EnemyArchetype,
  RenderEnemySnapshot,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  BULWARK_AURA_PULSE_HZ,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  adaptSimStateToRenderSnapshot,
  createSimPresentationAdapter,
  mapKillEnemyKind,
} from '../src/render/simAdapter.ts';
import { createSimState } from '../src/sim/engine.ts';
import type { Asher, AsherArchetype, SimEvent, SimState } from '../src/sim/types.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Exact Float & 8-Bit sRGB Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const BACKING_SPECIES_HEX = 0x0e1116;
const BACKING_DARK_HEX = 0x0d1015;
const HAZARD_STRIPE_HEX = 0xbc8025;
const FLASH_FLOOR_HEX = 0xfffdf7;
const WARDER_OFF_DISC_HEX = 0x2ea89a;
const WARDER_OFF_DISC_ALPHA = 0.06;
const MIN_WCAG_CR = 3.05;
const MAX_SUPPRESSED_CORE_DELTA_L = 0.06;
const MAX_SUPPRESSED_SURFACE_DELTA_L = 0.09;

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

// All bright cores & rims used across expansion Ashlings #7..#12 (Flash-OFF & Flash-ON endpoints)
const EXPANSION_BRIGHT_CORES_AND_RIMS = [
  { label: '#7 aegisCyan ON', hex: 0x67e8f9 },
  { label: '#7 aegisCyan OFF', hex: 0x5ea3cc },
  { label: 'amberAccent ON', hex: 0xfba83c },
  { label: 'amberAccent OFF', hex: 0xd99226 },
  { label: 'amberCore ON', hex: 0xfef08a },
  { label: 'amberCore OFF', hex: 0xeab34c },
  { label: '#9 warderTeal ON', hex: 0x2dd4bf },
  { label: '#9 warderTeal OFF', hex: 0x38a89d },
  { label: '#9 warderCrest ON', hex: 0xccfbf1 },
  { label: '#9 warderCrest OFF', hex: 0x74cfc4 },
  { label: '#11 broodViolet ON', hex: 0xf5c2ff },
  { label: '#11 broodViolet OFF', hex: 0xd482ec },
  { label: '#11 broodBroken ON', hex: 0xfde047 },
  { label: '#11 broodBroken OFF', hex: 0xe5a432 },
  { label: '#12 kilnSteel ON', hex: 0xcbd5e1 },
  { label: '#12 kilnSteel OFF', hex: 0x94a3b8 },
  { label: '#12 kilnEnraged ON', hex: 0xfde68a },
  { label: '#12 kilnEnragedCore OFF', hex: 0xead87a },
] as const;

const FLASH_TIERS = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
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
  const clean = css.trim();
  if (!clean.startsWith('#') || clean.length !== 7) {
    return null;
  }
  const parsed = Number.parseInt(clean.slice(1), 16);
  return Number.isFinite(parsed) ? parsed >>> 0 : null;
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

function buildAuditSurfaces(includeFlashFloor = false): AuditSurface[] {
  const out: AuditSurface[] = [];
  const bulwarkOff = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 0);
  const bulwarkOnPeak = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    true,
    1.0,
    (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
  );
  const auraSpecs = [
    { label: 'bulwark-OFF', hex: bulwarkOff.fillColor, alpha: bulwarkOff.fillAlpha },
    { label: 'bulwark-ON', hex: bulwarkOnPeak.fillColor, alpha: bulwarkOnPeak.fillAlpha },
    { label: 'warder-OFF', hex: WARDER_OFF_DISC_HEX, alpha: WARDER_OFF_DISC_ALPHA },
    { label: 'warder-ON', hex: ASH_WARDER_FLASH_TEAL_HEX, alpha: ASH_WARDER_AURA_MAX_FILL_ALPHA },
  ] as const;

  for (const base of BASE_SURFACES) {
    const baseRgb = unpackHex(base.hex);
    out.push({ label: base.label, f: baseRgb, b8: baseRgb });
    for (const aura of auraSpecs) {
      const auraRgb = unpackHex(aura.hex);
      let cf = baseRgb;
      let c8 = baseRgb;
      for (let layers = 1; layers <= 2; layers += 1) {
        cf = blendFloat(auraRgb, aura.alpha, cf);
        c8 = blend8Bit(auraRgb, aura.alpha, c8);
        out.push({ label: `${base.label}+${layers}x-${aura.label}`, f: cf, b8: c8 });
      }
    }
  }

  const hazardRgb = unpackHex(HAZARD_STRIPE_HEX);
  out.push({ label: '#bc8025', f: hazardRgb, b8: hazardRgb });
  if (includeFlashFloor) {
    const flashRgb = unpackHex(FLASH_FLOOR_HEX);
    out.push({ label: '#fffdf7', f: flashRgb, b8: flashRgb });
  }
  return out;
}

function buildCoreRimSurfaces(): AuditSurface[] {
  return EXPANSION_BRIGHT_CORES_AND_RIMS.map((entry) => {
    const rgb = unpackHex(entry.hex);
    return { label: entry.label, f: rgb, b8: rgb };
  });
}

function compositeStackDeltaL(
  layers: ReadonlyArray<{ readonly hex: number; readonly alpha: number }>,
  surfaces: readonly AuditSurface[],
): { readonly maxFloat: number; readonly max8Bit: number; readonly worstLabel: string } {
  let maxFloat = 0;
  let max8Bit = 0;
  let worstLabel = '';
  for (let s = 0; s < surfaces.length; s += 1) {
    const surf = surfaces[s]!;
    let cf = surf.f;
    let c8 = surf.b8;
    for (let i = 0; i < layers.length; i += 1) {
      const fg = unpackHex(layers[i]!.hex);
      cf = blendFloat(fg, layers[i]!.alpha, cf);
      c8 = blend8Bit(fg, layers[i]!.alpha, c8);
    }
    const dlF = Math.abs(rgbLum(cf) - rgbLum(surf.f));
    const dl8 = Math.abs(rgbLum(c8) - rgbLum(surf.b8));
    if (dlF > maxFloat) {
      maxFloat = dlF;
      worstLabel = surf.label;
    }
    if (dl8 > max8Bit) {
      max8Bit = dl8;
    }
  }
  return { maxFloat, max8Bit, worstLabel };
}

function assertBackedContrast(
  label: string,
  fgHex: number,
  fgAlpha: number,
  bkHex: number,
  bkAlpha: number,
  surfaces: readonly AuditSurface[],
): void {
  const fgRgb = unpackHex(fgHex);
  const bkRgb = unpackHex(bkHex);
  for (const surf of surfaces) {
    const effBgF = blendFloat(bkRgb, bkAlpha, surf.f);
    const effBg8 = blend8Bit(bkRgb, bkAlpha, surf.b8);
    const outF = blendFloat(fgRgb, fgAlpha, effBgF);
    const out8 = blend8Bit(fgRgb, fgAlpha, effBg8);
    const crF = contrastRatio(rgbLum(outF), rgbLum(effBgF));
    const cr8 = contrastRatio(rgbLum(out8), rgbLum(effBg8));
    expect(crF, `${label} float CR over ${surf.label}`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    expect(cr8, `${label} 8-bit CR over ${surf.label}`).toBeGreaterThanOrEqual(MIN_WCAG_CR);

    if (surf.label === '#bc8025' || surf.label === '#fffdf7') {
      const bkCrF = contrastRatio(rgbLum(effBgF), rgbLum(surf.f));
      const bkCr8 = contrastRatio(rgbLum(effBg8), rgbLum(surf.b8));
      expect(bkCrF, `${label} backing vs ${surf.label} float CR`).toBeGreaterThanOrEqual(
        MIN_WCAG_CR,
      );
      expect(bkCr8, `${label} backing vs ${surf.label} 8-bit CR`).toBeGreaterThanOrEqual(
        MIN_WCAG_CR,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy with Clip-Rect & Path Tracking
// ---------------------------------------------------------------------------

interface ClipBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly pathPoints: readonly (readonly [number, number])[];
  readonly arcs: readonly (readonly [number, number, number, number, number])[];
  readonly translatedX: number;
  readonly translatedY: number;
  readonly rotatedRad: number;
  readonly activeClip: ClipBox | null;
}

function createClipAwareCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly clipHistory: ClipBox[];
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
  readonly clearOps: () => void;
} {
  const ops: SpyOp[] = [];
  const clipHistory: ClipBox[] = [];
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
    clip: ClipBox | null;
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
    clip: null,
  };
  const stack: State[] = [];
  let curPts: Array<readonly [number, number]> = [];
  let curArcs: Array<readonly [number, number, number, number, number]> = [];
  let pendingRect: ClipBox | null = null;

  const checkFinite = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        nanCalls += 1;
      }
    }
  };

  const stub = {
    get fillStyle() {
      return st.fillStyle;
    },
    set fillStyle(v: string) {
      st.fillStyle = v;
    },
    get strokeStyle() {
      return st.strokeStyle;
    },
    set strokeStyle(v: string) {
      st.strokeStyle = v;
    },
    get globalAlpha() {
      return st.globalAlpha;
    },
    set globalAlpha(v: number) {
      checkFinite(v);
      st.globalAlpha = v;
    },
    get lineWidth() {
      return st.lineWidth;
    },
    set lineWidth(v: number) {
      checkFinite(v);
      st.lineWidth = v;
    },
    get lineCap() {
      return st.lineCap;
    },
    set lineCap(v: string) {
      st.lineCap = v;
    },
    get lineJoin() {
      return st.lineJoin;
    },
    set lineJoin(v: string) {
      st.lineJoin = v;
    },
    get font() {
      return st.font;
    },
    set font(v: string) {
      st.font = v;
    },
    get textAlign() {
      return st.textAlign;
    },
    set textAlign(v: string) {
      st.textAlign = v;
    },
    get textBaseline() {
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
      curArcs = [];
      pendingRect = null;
    },
    moveTo(x: number, y: number): void {
      checkFinite(x, y);
      curPts.push([Number(x.toFixed(3)), Number(y.toFixed(3))]);
    },
    lineTo(x: number, y: number): void {
      checkFinite(x, y);
      curPts.push([Number(x.toFixed(3)), Number(y.toFixed(3))]);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      checkFinite(cpx, cpy, x, y);
      curPts.push([Number(x.toFixed(3)), Number(y.toFixed(3))]);
    },
    closePath(): void {},
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      pendingRect = { x, y, w, h };
    },
    clip(): void {
      if (pendingRect !== null) {
        st.clip = pendingRect;
        clipHistory.push(pendingRect);
      }
    },
    arc(x: number, y: number, r: number, sAngle: number, eAngle: number): void {
      checkFinite(x, y, r, sAngle, eAngle);
      curArcs.push([
        Number(x.toFixed(3)),
        Number(y.toFixed(3)),
        Number(r.toFixed(3)),
        Number(sAngle.toFixed(3)),
        Number(eAngle.toFixed(3)),
      ]);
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
        arcs: curArcs.slice(),
        translatedX: st.tx,
        translatedY: st.ty,
        rotatedRad: st.rot,
        activeClip: st.clip,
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
        arcs: curArcs.slice(),
        translatedX: st.tx,
        translatedY: st.ty,
        rotatedRad: st.rot,
        activeClip: st.clip,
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
        arcs: [],
        translatedX: st.tx,
        translatedY: st.ty,
        rotatedRad: st.rot,
        activeClip: st.clip,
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
    clipHistory,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
    clearOps: () => {
      ops.length = 0;
      clipHistory.length = 0;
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
    id: 'e-1',
    kind: 'crawler',
    x: 270,
    y: 400,
    vx: 0,
    vy: 120,
    radius: 20,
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
    radius: 18,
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
  pipeline: FeedbackPipeline,
  elapsedMs = 1000,
): {
  readonly enemyOps: readonly SpyOp[];
  readonly spy: ReturnType<typeof createClipAwareCanvasSpy>;
} {
  const spy = createClipAwareCanvasSpy();
  const renderer = new CanvasRenderer();
  renderer.render(spy.ctx, makeWorldSnapshot([enemy], elapsedMs), pipeline, {
    showMinimalHud: false,
    showAimReticle: false,
    showEnemyBars: false,
    dtMs: 16,
  });
  const enemyOps = spy.ops.filter(
    (op) => Math.abs(op.translatedX - enemy.x) < 1e-3 && Math.abs(op.translatedY - enemy.y) < 1e-3,
  );
  expect(spy.getSaveDepth()).toBe(0);
  expect(spy.getNanCalls()).toBe(0);
  return { enemyOps, spy };
}

// ---------------------------------------------------------------------------
// R61 Regression Suite (All 6 Findings)
// ---------------------------------------------------------------------------

describe('R61 Canvas2D & SimAdapter Fixes', () => {
  it('[R59-F1 · P0] honors flash.suppressedStrobe in drawEnemy: omits white stroke, dark cue backing, & shrinkR ring; caps Flash-ON cueAlpha <= 0.055; keeps |ΔL| <= 0.06 on #7..#12 cores/rims and < 0.09 overall', () => {
    const coreRimSurfaces = buildCoreRimSurfaces();
    const roadSurfaces = buildAuditSurfaces(false);

    const targets: readonly RenderEnemySnapshot[] = [
      makeEnemy({ id: 'sup-7', kind: 'armored', species: 'slag-aegis', shield: 155, maxShield: 155, shieldBlocksPierce: true }),
      makeEnemy({ id: 'sup-8', kind: 'spitter', species: 'scorch-hexer', chargeRatio: 0.75 }),
      makeEnemy({ id: 'sup-9', kind: 'armored', species: 'ash-warder', shield: 48, maxShield: 48, bulwarkAuraRadius: 101.25 }),
      makeEnemy({ id: 'sup-10', kind: 'rusher', species: 'flare-skitter', selfDestructOnAttack: true }),
      makeEnemy({ id: 'sup-11', kind: 'splitter', species: 'cinder-brood', shield: 55, maxShield: 55 }),
      makeEnemy({ id: 'sup-12', kind: 'crawler', species: 'kiln-ram', enraged: true }),
    ];

    for (const mode of [
      { label: 'Flash-ON', flashEnabled: true, flashIntensity: 1 },
      { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 0 },
    ] as const) {
      for (const hitKind of [
        { label: 'hard', hardness: 0.7, armorMitigated: true },
        { label: 'soft', hardness: 0.2, armorMitigated: false },
      ] as const) {
        for (const enemy of targets) {
          // Baseline (no hit flash)
          const basePipe = new FeedbackPipeline({
            accessibility: {
              flashEnabled: mode.flashEnabled,
              flashIntensity: mode.flashIntensity,
              shakeEnabled: false,
              shakeIntensity: 0,
            },
          });
          const baseCount = renderEnemyOps(enemy, basePipe, 1000).enemyOps.length;

          // Trigger initial unsuppressed hit at t=0, advance 100ms (< 340ms refractory), trigger suppressed repeat hit
          const supPipe = new FeedbackPipeline({
            accessibility: {
              flashEnabled: mode.flashEnabled,
              flashIntensity: mode.flashIntensity,
              shakeEnabled: false,
              shakeIntensity: 0,
            },
          });
          supPipe.hitFlash.trigger(enemy.id, hitKind.hardness, hitKind.armorMitigated);
          supPipe.hitFlash.update(100);
          supPipe.hitFlash.trigger(enemy.id, hitKind.hardness, hitKind.armorMitigated);

          const state = supPipe.hitFlash.getFlashState(enemy.id, supPipe.accessibility);
          expect(state.active).toBe(true);
          expect(state.suppressedStrobe).toBe(true);

          const { enemyOps } = renderEnemyOps(enemy, supPipe, 1100);
          const flashOverlayOps = enemyOps.slice(baseCount);

          // 1. Redundant white hit-flash stroke MUST be omitted when suppressedStrobe === true
          const whiteStrokes = flashOverlayOps.filter(
            (op) =>
              op.op === 'stroke' &&
              op.color.toUpperCase() === PALETTE.feedback.hitFlash.toUpperCase(),
          );
          expect(
            whiteStrokes,
            `${enemy.species} ${mode.label} ${hitKind.label} white stroke omitted`,
          ).toHaveLength(0);

          // 2. Dark 3.4px #0E1116 backing strokes MUST be omitted when suppressedStrobe === true
          const darkBackingStrokes = flashOverlayOps.filter(
            (op) =>
              op.op === 'stroke' &&
              op.color.toUpperCase() === PALETTE.damageNumber.stroke.toUpperCase(),
          );
          expect(
            darkBackingStrokes,
            `${enemy.species} ${mode.label} ${hitKind.label} dark cue backing omitted`,
          ).toHaveLength(0);

          // 3. Interior shrinkR confirmation ring (circle arc at (0,0) with r <= 14) MUST be omitted
          const shrinkRings = flashOverlayOps.filter(
            (op) =>
              op.op === 'stroke' &&
              op.arcs.some((a) => Math.abs(a[0]) < 1e-3 && Math.abs(a[1]) < 1e-3 && a[2] <= 14.5),
          );
          expect(
            shrinkRings,
            `${enemy.species} ${mode.label} ${hitKind.label} shrinkR ring omitted`,
          ).toHaveLength(0);

          // 4. Perimeter cue ring stroke IS still present, with alpha <= 0.055 in Flash-ON suppressed
          const cueStrokes = flashOverlayOps.filter(
            (op) =>
              op.op === 'stroke' &&
              (op.color.toUpperCase() === PALETTE.feedback.nonFlashHardCue.toUpperCase() ||
                op.color.toUpperCase() === PALETTE.feedback.nonFlashSoftCue.toUpperCase()),
          );
          expect(
            cueStrokes,
            `${enemy.species} ${mode.label} ${hitKind.label} single perimeter cue stroke`,
          ).toHaveLength(1);
          if (mode.flashEnabled) {
            expect(cueStrokes[0]!.alpha).toBeLessThanOrEqual(0.055 + 1e-9);
          }

          // 5. Exact worst-case |ΔL| across ALL emitted suppressed overlay layers over #7..#12 cores/rims & road surfaces
          const overlayLayers = flashOverlayOps
            .map((op) => ({ hex: parseCssHex(op.color), alpha: op.alpha }))
            .filter((l): l is { hex: number; alpha: number } => l.hex !== null);
          expect(overlayLayers.length).toBeGreaterThan(0);

          const coreDelta = compositeStackDeltaL(overlayLayers, coreRimSurfaces);
          expect(
            coreDelta.maxFloat,
            `${enemy.species} ${mode.label} ${hitKind.label} worst core/rim float |ΔL| (${coreDelta.worstLabel})`,
          ).toBeLessThanOrEqual(MAX_SUPPRESSED_CORE_DELTA_L);
          expect(
            coreDelta.max8Bit,
            `${enemy.species} ${mode.label} ${hitKind.label} worst core/rim 8-bit |ΔL| (${coreDelta.worstLabel})`,
          ).toBeLessThanOrEqual(MAX_SUPPRESSED_CORE_DELTA_L);

          const surfaceDelta = compositeStackDeltaL(overlayLayers, roadSurfaces);
          expect(
            surfaceDelta.maxFloat,
            `${enemy.species} ${mode.label} ${hitKind.label} worst surface float |ΔL| (${surfaceDelta.worstLabel})`,
          ).toBeLessThan(MAX_SUPPRESSED_SURFACE_DELTA_L);
          expect(
            surfaceDelta.max8Bit,
            `${enemy.species} ${mode.label} ${hitKind.label} worst surface 8-bit |ΔL| (${surfaceDelta.worstLabel})`,
          ).toBeLessThan(MAX_SUPPRESSED_SURFACE_DELTA_L);
        }
      }
    }

    // Unsuppressed first hit in Flash-OFF MUST still render dark-backed r+2.5 + shrinkR rings
    const firstOffPipe = new FeedbackPipeline({
      accessibility: {
        flashEnabled: false,
        flashIntensity: 0,
        shakeEnabled: false,
        shakeIntensity: 0,
      },
    });
    const aegis = targets[0]!;
    const baseline = renderEnemyOps(
      aegis,
      new FeedbackPipeline({
        accessibility: { flashEnabled: false, flashIntensity: 0, shakeEnabled: false, shakeIntensity: 0 },
      }),
    ).enemyOps.length;
    firstOffPipe.hitFlash.trigger(aegis.id, 0.7, true);
    const unsupOps = renderEnemyOps(aegis, firstOffPipe).enemyOps.slice(baseline);
    expect(
      unsupOps.some(
        (op) =>
          op.op === 'stroke' &&
          op.arcs.some((a) => Math.abs(a[0]) < 1e-3 && Math.abs(a[1]) < 1e-3 && a[2] <= 14.5),
      ),
    ).toBe(true);
  });

  it('[R59-F4 · P1] gates rusher rear cut line off #10 flare-skitter and gives base rusher #0E1116@0.88 +2px backing + Flash-monotonic WCAG >= 3.05:1 foreground', () => {
    const surfaces = buildAuditSurfaces(false);

    const isRusherCutLine = (op: SpyOp, r: number): boolean =>
      op.op === 'stroke' &&
      op.pathPoints.length === 2 &&
      Math.abs(op.pathPoints[0]![0] - -r * 0.8) < 1e-2 &&
      Math.abs(op.pathPoints[0]![1]) < 1e-2 &&
      Math.abs(op.pathPoints[1]![0] - (-r * 0.8 - 12)) < 1e-2 &&
      Math.abs(op.pathPoints[1]![1]) < 1e-2;

    // 1. #10 flare-skitter moving fast (vy=120 -> speedSq=14400 > 100) MUST NOT emit the rusher tail line
    const skitter = makeEnemy({
      id: 'skitter-10',
      kind: 'rusher',
      species: 'flare-skitter',
      radius: 18,
      vy: 120,
      selfDestructOnAttack: true,
    });
    const pipeOn = new FeedbackPipeline({
      accessibility: { flashEnabled: true, flashIntensity: 1, shakeEnabled: false, shakeIntensity: 0 },
    });
    const skitterOps = renderEnemyOps(skitter, pipeOn).enemyOps;
    const skitterTailOps = skitterOps.filter((op) => isRusherCutLine(op, skitter.radius));
    expect(skitterTailOps, '#10 flare-skitter must not draw unbacked rusher tail').toHaveLength(0);

    // 2. Base rusher moving fast MUST draw dark-backed (#0E1116 @ 0.88, +2.0px) + Flash-monotonic WCAG >= 3.05:1 cut line
    const baseRusher = makeEnemy({
      id: 'dart-2',
      kind: 'rusher',
      species: 'cinder-dart',
      radius: 16,
      vy: 120,
    });

    let prevEnergy = -1;
    let offEnergy = 0;
    let onEnergy = 0;
    for (const tier of FLASH_TIERS) {
      const pipe = new FeedbackPipeline({
        accessibility: {
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
          shakeEnabled: false,
          shakeIntensity: 0,
        },
      });
      const ops = renderEnemyOps(baseRusher, pipe).enemyOps;
      const tailOps = ops.filter((op) => isRusherCutLine(op, baseRusher.radius));
      expect(tailOps, `base rusher @ ${tier.label} emits backing + foreground cut line`).toHaveLength(
        2,
      );

      const backing = tailOps[0]!;
      const fg = tailOps[1]!;
      expect(backing.color.toUpperCase()).toBe(PALETTE.damageNumber.stroke.toUpperCase());
      expect(backing.alpha).toBeCloseTo(0.88, 3);
      expect(backing.lineWidth).toBeGreaterThanOrEqual(fg.lineWidth + 2.0 - 1e-6);

      const fgHex = parseCssHex(fg.color);
      expect(fgHex).not.toBeNull();
      assertBackedContrast(
        `base rusher cut line @ ${tier.label}`,
        fgHex!,
        fg.alpha,
        BACKING_SPECIES_HEX,
        backing.alpha,
        surfaces,
      );

      const energy = rgbLum(unpackHex(fgHex!)) * fg.alpha;
      if (tier.label === '0%') offEnergy = energy;
      if (tier.label === '100%') onEnergy = energy;
      if (prevEnergy >= 0) {
        expect(energy + 1e-6, `base rusher cut line monotonic at ${tier.label}`).toBeGreaterThanOrEqual(
          prevEnergy,
        );
      }
      prevEnergy = energy;
    }
    expect(onEnergy).toBeGreaterThan(offEnergy);
  });

  it('[R61-D1 · P1] renders dark-backed (#0D1015@0.85), Flash-monotonic, WCAG >= 3.05:1 bastion shield arc for #8/#10/#12 when shield > 0 without touching #7/#9/#11', () => {
    const surfaces = buildAuditSurfaces(true);

    const expectedBastionShieldR = (r: number, species?: string): number =>
      species === 'kiln-ram'
        ? Math.max(r + 12, r * 1.62)
        : species === 'scorch-hexer'
          ? Math.max(r + 12, r * 1.85)
          : r + 6;

    const isFrontShieldArc = (op: SpyOp, r: number, species?: string): boolean => {
      const targetR = species !== undefined ? expectedBastionShieldR(r, species) : undefined;
      return (
        op.op === 'stroke' &&
        op.arcs.some(
          (a) =>
            Math.abs(a[0]) < 1e-3 &&
            Math.abs(a[1]) < 1e-3 &&
            (targetR !== undefined ? Math.abs(a[2] - targetR) < 0.25 : a[2] >= r + 4.5) &&
            a[3] < -1.0 &&
            a[4] > 1.0,
        )
      );
    };

    const bastionTargets: ReadonlyArray<{
      readonly species: 'scorch-hexer' | 'flare-skitter' | 'kiln-ram';
      readonly kind: EnemyArchetype;
    }> = [
      { species: 'scorch-hexer', kind: 'spitter' },
      { species: 'flare-skitter', kind: 'rusher' },
      { species: 'kiln-ram', kind: 'crawler' },
    ];

    for (const target of bastionTargets) {
      const unshielded = makeEnemy({
        id: `unsh-${target.species}`,
        kind: target.kind,
        species: target.species,
        radius: 20,
        shield: 0,
        maxShield: 0,
      });
      const shielded = makeEnemy({
        id: `sh-${target.species}`,
        kind: target.kind,
        species: target.species,
        radius: 20,
        shield: 42,
        maxShield: 120,
      });

      const pipeOn = new FeedbackPipeline({
        accessibility: { flashEnabled: true, flashIntensity: 1, shakeEnabled: false, shakeIntensity: 0 },
      });
      const unshieldedArcs = renderEnemyOps(unshielded, pipeOn).enemyOps.filter((op) =>
        isFrontShieldArc(op, unshielded.radius, target.species),
      );
      expect(unshieldedArcs, `${target.species} shield=0 has no shield arc`).toHaveLength(0);

      let prevEnergy = -1;
      let offEnergy = 0;
      let onEnergy = 0;
      for (const tier of FLASH_TIERS) {
        const pipe = new FeedbackPipeline({
          accessibility: {
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
            shakeEnabled: false,
            shakeIntensity: 0,
          },
        });
        const shieldArcs = renderEnemyOps(shielded, pipe).enemyOps.filter((op) =>
          isFrontShieldArc(op, shielded.radius, target.species),
        );
        expect(
          shieldArcs,
          `${target.species} bastion shield @ ${tier.label} emits backing + fg arc`,
        ).toHaveLength(2);

        const bk = shieldArcs[0]!;
        const fg = shieldArcs[1]!;
        expect(bk.color.toUpperCase()).toBe('#0D1015');
        expect(bk.alpha).toBeCloseTo(0.85, 3);
        expect(bk.lineWidth).toBeGreaterThanOrEqual(fg.lineWidth + 2.0 - 1e-6);

        const fgHex = parseCssHex(fg.color);
        expect(fgHex).not.toBeNull();
        assertBackedContrast(
          `${target.species} bastion shield arc @ ${tier.label}`,
          fgHex!,
          fg.alpha,
          BACKING_DARK_HEX,
          bk.alpha,
          surfaces,
        );

        const energy = rgbLum(unpackHex(fgHex!)) * fg.alpha;
        if (tier.label === '0%') offEnergy = energy;
        if (tier.label === '100%') onEnergy = energy;
        if (prevEnergy >= 0) {
          expect(
            energy + 1e-6,
            `${target.species} bastion shield arc monotonic @ ${tier.label}`,
          ).toBeGreaterThanOrEqual(prevEnergy);
        }
        prevEnergy = energy;
      }
      expect(onEnergy).toBeGreaterThan(offEnergy);
    }

    // Verify #7 slag-aegis, #9 ash-warder, #11 cinder-brood do NOT receive the extra #0D1015 bastion arc
    const pipeCheck = new FeedbackPipeline({
      accessibility: { flashEnabled: true, flashIntensity: 1, shakeEnabled: false, shakeIntensity: 0 },
    });
    for (const bespoke of [
      makeEnemy({ id: 'b7', kind: 'armored', species: 'slag-aegis', radius: 20, shield: 155, maxShield: 155, shieldBlocksPierce: true }),
      makeEnemy({ id: 'b9', kind: 'armored', species: 'ash-warder', radius: 20, shield: 48, maxShield: 48, bulwarkAuraRadius: 101.25 }),
      makeEnemy({ id: 'b11', kind: 'splitter', species: 'cinder-brood', radius: 20, shield: 55, maxShield: 55 }),
    ]) {
      const ops = renderEnemyOps(bespoke, pipeCheck).enemyOps;
      const bastionArcs = ops.filter(
        (op) => isFrontShieldArc(op, bespoke.radius) && op.color.toUpperCase() === '#0D1015',
      );
      expect(bastionArcs, `${bespoke.species} keeps bespoke shield untouched`).toHaveLength(0);
    }
  });

  it('[R61-D2 · P1] clips #9 ash-warder ground aura strictly inside [road.left, road.right] x [0, defenseLineY] with balanced save/restore and skips clip when no aura is active', () => {
    const renderer = new CanvasRenderer();
    const pipeline = new FeedbackPipeline({
      accessibility: { flashEnabled: true, flashIntensity: 1, shakeEnabled: false, shakeIntensity: 0 },
    });

    // 1. Warders straddling left curb, right curb, and defense line
    const warderLeft = makeEnemy({
      id: 'w-left',
      kind: 'armored',
      species: 'ash-warder',
      x: 62,
      y: 340,
      radius: 20,
      bulwarkAuraRadius: 101.25,
    });
    const warderRight = makeEnemy({
      id: 'w-right',
      kind: 'armored',
      species: 'ash-warder',
      x: 478,
      y: 480,
      radius: 20,
      bulwarkAuraRadius: 101.25,
    });
    const warderDefense = makeEnemy({
      id: 'w-def',
      kind: 'armored',
      species: 'ash-warder',
      x: 270,
      y: 808,
      radius: 20,
      bulwarkAuraRadius: 101.25,
    });

    const spy = createClipAwareCanvasSpy();
    const snap = makeWorldSnapshot([warderLeft, warderRight, warderDefense]);
    renderer.render(spy.ctx, snap, pipeline, {
      showMinimalHud: false,
      showAimReticle: false,
      showEnemyBars: false,
      dtMs: 16,
    });

    expect(spy.getSaveDepth()).toBe(0);
    expect(spy.getNanCalls()).toBe(0);

    // Expected visual defenseLineY computed from road + turret (860 - 44 = 816)
    const expectedDefenseLineY = Math.max(
      snap.road.top + 24,
      Math.min(snap.road.bottom - 24, snap.turret.y - 44),
    );
    expect(spy.clipHistory).toHaveLength(1);
    expect(spy.clipHistory[0]).toEqual({
      x: snap.road.left,
      y: snap.road.top,
      w: snap.road.right - snap.road.left,
      h: expectedDefenseLineY - snap.road.top,
    });

    // Every aura op (disc/ring arcs of radius 101.25) MUST have activeClip matching the road box
    const auraArcOps = spy.ops.filter((op) =>
      op.arcs.some((a) => Math.abs(a[2] - 101.25) < 1e-2),
    );
    // 3 warders * (1 disc fill + 2 outer ring strokes) = 9 arc ops
    expect(auraArcOps).toHaveLength(9);
    for (const op of auraArcOps) {
      expect(op.activeClip).toEqual(spy.clipHistory[0]);
    }

    // Enemy hull fills drawn AFTER auras MUST NOT remain clipped by the aura clip rect
    const hullOps = spy.ops.filter(
      (op) =>
        op.op === 'fill' &&
        op.pathPoints.length >= 5 &&
        Math.abs(op.translatedX - warderLeft.x) < 1e-3,
    );
    expect(hullOps.length).toBeGreaterThan(0);
    for (const op of hullOps) {
      expect(op.activeClip).toBeNull();
    }

    // 2. When NO enemy has an active aura, zero clip() calls occur
    spy.clearOps();
    const nonAuraSnap = makeWorldSnapshot([
      makeEnemy({ id: 'c-1', kind: 'crawler', species: 'ash-dragger', x: 270, y: 400 }),
      makeEnemy({
        id: 'w-dead',
        kind: 'armored',
        species: 'ash-warder',
        x: 270,
        y: 420,
        hp: 0,
        bulwarkAuraRadius: 101.25,
      }),
    ]);
    renderer.render(spy.ctx, nonAuraSnap, pipeline, {
      showMinimalHud: false,
      showAimReticle: false,
      showEnemyBars: false,
      dtMs: 16,
    });
    expect(spy.clipHistory).toHaveLength(0);
    expect(spy.getSaveDepth()).toBe(0);
    expect(spy.getNanCalls()).toBe(0);
  });

  it('[R61-D4 · P2] preserves true species archetype in mapKillEnemyKind for fission elites (isSplit=true) while keeping isBoss authoritative and unknown isSplit fallback to splitter', () => {
    const canonicalSpecies: ReadonlyArray<readonly [string, EnemyArchetype]> = [
      ['ash-dragger', 'crawler'],
      ['cinder-dart', 'rusher'],
      ['slag-carapace', 'armored'],
      ['fissure-husk', 'splitter'],
      ['ember-spitter', 'spitter'],
      ['ash-mite', 'rusher'],
      ['slag-aegis', 'armored'],
      ['scorch-hexer', 'spitter'],
      ['ash-warder', 'armored'],
      ['flare-skitter', 'rusher'],
      ['cinder-brood', 'splitter'],
      ['kiln-ram', 'crawler'],
    ];

    for (const [species, expected] of canonicalSpecies) {
      expect(
        mapKillEnemyKind(species, false, true),
        `fission elite ${species} (isSplit=true) keeps true archetype`,
      ).toBe(expected);
      expect(
        mapKillEnemyKind(species, true, true),
        `boss ${species} stays authoritative boss`,
      ).toBe('boss');
    }

    // Unknown/synthetic species still fall back to 'splitter' when isSplit=true, else 'crawler'
    expect(mapKillEnemyKind('unknown_fission_unit', false, true)).toBe('splitter');
    expect(mapKillEnemyKind('unknown_fission_unit', false, false)).toBe('crawler');
  });

  it('[R59-F5 · P2] eliminates per-frame Map/Set/anchor/spread allocations in createSimPresentationAdapter while preserving fresh>curr>prev>kill parity, multi-instance isolation, and Boss #69A LAW_TELEGRAPH_POOL', () => {
    // 1. Static zero-GC verification on simAdapter.ts
    const adapterSrc = readFileSync(resolve(process.cwd(), 'src/render/simAdapter.ts'), 'utf8');
    // Boss #69A pools MUST remain intact
    expect(adapterSrc).toContain('LAW_TELEGRAPH_POOL');
    expect(adapterSrc).toContain('fillAshencrownLawTelegraph');
    expect(adapterSrc).toContain('EVENT_ENEMY_KINDS_SCRATCH');
    expect(adapterSrc).toContain('ENEMY_SLOT_LAST_NUMERIC_IDS');

    // Inside createSimPresentationAdapter, returned methods MUST NOT allocate new Map / new Set / spread baseCtx
    const factoryIdx = adapterSrc.indexOf('export function createSimPresentationAdapter');
    expect(factoryIdx).toBeGreaterThan(-1);
    const factorySrc = adapterSrc.slice(factoryIdx);
    const returnObjIdx = factorySrc.indexOf('return {');
    expect(returnObjIdx).toBeGreaterThan(-1);
    const hotAdapterMethodsSrc = factorySrc.slice(returnObjIdx);
    expect(hotAdapterMethodsSrc).not.toMatch(/\bnew\s+Map\b/);
    expect(hotAdapterMethodsSrc).not.toMatch(/\bnew\s+Set\b/);
    expect(hotAdapterMethodsSrc).not.toMatch(/\{\s*\.\.\.\s*baseCtx/);
    // Legacy allocating extractContext helper must be gone
    expect(adapterSrc).not.toContain('function extractContext(');

    // 2. Functional parity: fresh > curr > prev > kill anchor & kind priority without clobbering prev anchors!
    const adapterA = createSimPresentationAdapter();
    const adapterB = createSimPresentationAdapter();

    const makeState = (tick: number, ashers: Asher[]): SimState => {
      const sim = createSimState(20261205, { enableUpgrades: false });
      sim.tick = tick;
      sim.ashers = ashers;
      return sim;
    };

    // Tick 1 (will become prev): enemy 10, 20, 30
    const s1 = makeState(1, [
      makeSimAsher(10, 'ash-dragger', 'crawler', { x: 100, y: 200, radius: 14 }),
      makeSimAsher(20, 'ember-spitter', 'spitter', { x: 110, y: 210, radius: 15 }),
      makeSimAsher(30, 'slag-aegis', 'armored', { x: 120, y: 220, radius: 16 }),
    ]);
    adapterA.toRenderSnapshot(s1);

    // Interleave adapterB with completely different IDs/positions to verify multi-instance isolation
    const sB1 = makeState(1, [
      makeSimAsher(10, 'cinder-dart', 'sprinter', { x: 400, y: 700, radius: 28 }),
    ]);
    adapterB.toRenderSnapshot(sB1);

    // Tick 2 (will become curr): enemy 10 gone, enemy 20 & 30 moved
    const s2 = makeState(2, [
      makeSimAsher(20, 'ember-spitter', 'spitter', { x: 210, y: 310, radius: 15 }),
      makeSimAsher(30, 'slag-aegis', 'armored', { x: 220, y: 320, radius: 16 }),
    ]);
    adapterA.toRenderSnapshot(s2);

    // Tick 3 (fresh): enemy 20 gone, enemy 30 moved again, enemy 99 added (would overwrite prev slot[0] if buggy!)
    const s3 = makeState(3, [
      makeSimAsher(99, 'kiln-ram', 'crawler', { x: 450, y: 650, radius: 24 }),
      makeSimAsher(30, 'slag-aegis', 'armored', { x: 320, y: 420, radius: 16 }),
    ]);

    const eventsA: SimEvent[] = [
      { type: 'hit', tick: 3, targetId: 30, x: 321, y: 421, damage: 10, shieldDamage: 0, hpDamage: 10, armorMitigated: 0, hardness: 0.4, flashMs: 80, isCrit: false, piercedCount: 0, angle: -1.5 },
      { type: 'hit', tick: 3, targetId: 20, x: 211, y: 311, damage: 10, shieldDamage: 0, hpDamage: 10, armorMitigated: 0, hardness: 0.2, flashMs: 80, isCrit: false, piercedCount: 0, angle: -1.5 },
      { type: 'hit', tick: 3, targetId: 10, x: 101, y: 201, damage: 10, shieldDamage: 0, hpDamage: 10, armorMitigated: 0, hardness: 0.1, flashMs: 80, isCrit: false, piercedCount: 0, angle: -1.5 },
      { type: 'hit', tick: 3, targetId: 40, x: 441, y: 541, damage: 10, shieldDamage: 0, hpDamage: 10, armorMitigated: 0, hardness: 0.1, flashMs: 80, isCrit: false, piercedCount: 0, angle: -1.5 },
      { type: 'kill', tick: 3, targetId: 40, kind: 'scorch-hexer', x: 440, y: 540, radius: 19, angle: -1.5, overkillDamage: 5, isCrit: false, isBoss: false, isSplit: true, reward: 10 },
      { type: 'kill', tick: 3, targetId: 10, kind: 'unknown_name', x: 102, y: 202, radius: 14, angle: -1.5, overkillDamage: 2, isCrit: false, isBoss: false, isSplit: false, reward: 10 },
    ];

    const outA = adapterA.toRenderEvents(eventsA, s3);
    expect(outA).toHaveLength(6);
    // 30 -> fresh (320, 420, 16)
    expect(outA[0]).toMatchObject({ type: 'hit', targetId: '30', entityX: 320, entityY: 420, entityRadius: 16 });
    // 20 -> curr (210, 310, 15)
    expect(outA[1]).toMatchObject({ type: 'hit', targetId: '20', entityX: 210, entityY: 310, entityRadius: 15 });
    // 10 -> prev (100, 200, 14) — MUST NOT be clobbered by enemy 99 (450, 650, 24)!
    expect(outA[2]).toMatchObject({ type: 'hit', targetId: '10', entityX: 100, entityY: 200, entityRadius: 14 });
    // 40 -> same-batch kill fallback anchor (440, 540, 19)
    expect(outA[3]).toMatchObject({ type: 'hit', targetId: '40', entityX: 440, entityY: 540, entityRadius: 19 });
    // 40 kill -> fission scorch-hexer keeps 'spitter'
    expect(outA[4]).toMatchObject({ type: 'kill', targetId: '40', kind: 'spitter', isSplit: true });
    // 10 kill -> resolved from prev kind map ('crawler')
    expect(outA[5]).toMatchObject({ type: 'kill', targetId: '10', kind: 'crawler' });

    // Verify adapterB remained completely isolated from adapterA
    const outB = adapterB.toRenderEvents([
      { type: 'hit', tick: 1, targetId: 10, x: 400, y: 700, damage: 10, shieldDamage: 0, hpDamage: 10, armorMitigated: 0, hardness: 0.1, flashMs: 80, isCrit: false, piercedCount: 0, angle: -1.5 },
      { type: 'kill', tick: 1, targetId: 10, kind: 'unknown_name', x: 400, y: 700, radius: 28, angle: -1.5, overkillDamage: 0, isCrit: false, isBoss: false, isSplit: false, reward: 10 },
    ]);
    expect(outB[0]).toMatchObject({ type: 'hit', targetId: '10', entityX: 400, entityY: 700, entityRadius: 28 });
    expect(outB[1]).toMatchObject({ type: 'kill', targetId: '10', kind: 'rusher' });

    // Stress 60 consecutive ticks on adapterA without errors or state leaks
    for (let t = 4; t <= 63; t += 1) {
      const st = makeState(t, [
        makeSimAsher(100 + t, 'slag-aegis', 'armored', { x: 200, y: 200 + t, radius: 20 }),
      ]);
      const snap = adaptSimStateToRenderSnapshot(st);
      expect(snap.enemies).toHaveLength(1);
      adapterA.toRenderSnapshot(st);
      const res = adapterA.toRenderEvents(
        t % 2 === 0
          ? []
          : [
              {
                type: 'hit',
                tick: t,
                targetId: 100 + t,
                x: 200,
                y: 200 + t,
                damage: 8,
                shieldDamage: 0,
                hpDamage: 8,
                armorMitigated: 0,
                hardness: 0.5,
                flashMs: 80,
                isCrit: false,
                piercedCount: 0,
                angle: -1.5,
              },
            ],
        st,
      );
      if (t % 2 === 1) {
        expect(res[0]).toMatchObject({ type: 'hit', entityX: 200, entityY: 200 + t, entityRadius: 20 });
      } else {
        expect(res).toHaveLength(0);
      }
    }
  });

  it('[R21-AUD-1/2] clears overflowAnchors between ticks in populateAdapterKillFallback and guards prototype tidebringerId in toRenderSnapshot', () => {
    const adapter = createSimPresentationAdapter();
    // Tick 1: kill targetId 70000 (>= 65536 flat table cap -> overflowAnchors) WITH a same-tick hit
    // so needsAnchors=true and populateAdapterKillFallback actively populates overflowAnchors.
    const tick1Out = adapter.toRenderEvents([
      {
        type: 'kill',
        tick: 1,
        targetId: 70000,
        kind: 'ash-dragger',
        x: 111,
        y: 222,
        radius: 19,
        angle: -1.5,
        overkillDamage: 0,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
      {
        type: 'hit',
        tick: 1,
        targetId: 70000,
        x: 112,
        y: 223,
        damage: 10,
        shieldDamage: 0,
        hpDamage: 10,
        armorMitigated: 0,
        hardness: 0.1,
        flashMs: 80,
        isCrit: false,
        piercedCount: 0,
        angle: -1.5,
      },
    ]);
    expect(tick1Out[1]).toMatchObject({ type: 'hit', targetId: '70000', entityX: 111, entityY: 222, entityRadius: 19 });
    // Tick 2: kill targetId 70001 at (333, 444, r=25) + stray hit for stale 70000
    const tick2Out = adapter.toRenderEvents([
      {
        type: 'kill',
        tick: 2,
        targetId: 70001,
        kind: 'ash-dragger',
        x: 333,
        y: 444,
        radius: 25,
        angle: -1.5,
        overkillDamage: 0,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
      {
        type: 'hit',
        tick: 2,
        targetId: 70000,
        x: 12,
        y: 34,
        damage: 10,
        shieldDamage: 0,
        hpDamage: 10,
        armorMitigated: 0,
        hardness: 0.1,
        flashMs: 80,
        isCrit: false,
        piercedCount: 0,
        angle: -1.5,
      },
      {
        type: 'hit',
        tick: 2,
        targetId: 70001,
        x: 334,
        y: 445,
        damage: 10,
        shieldDamage: 0,
        hpDamage: 10,
        armorMitigated: 0,
        hardness: 0.1,
        flashMs: 80,
        isCrit: false,
        piercedCount: 0,
        angle: -1.5,
      },
    ]);
    // Stale 70000 must neither alias 70001's (333, 444, 25) nor leak Tick-1's (111, 222, 19)
    const staleHit = tick2Out[1]!;
    expect(staleHit.type).toBe('hit');
    if (staleHit.type === 'hit') {
      expect(staleHit.entityX).toBeUndefined();
      expect(staleHit.entityY).toBeUndefined();
      expect(staleHit.entityRadius).toBeUndefined();
    }
    // Current-tick 70001 still resolves cleanly
    expect(tick2Out[2]).toMatchObject({ type: 'hit', targetId: '70001', entityX: 333, entityY: 444, entityRadius: 25 });

    // [R21-AUD-2] Prototype tidebringerId ('toString') must NOT throw in toRenderSnapshot
    const protoState = createSimState(2102);
    protoState.ashers = [
      makeSimAsher(9001, 'tidebringer-ashencrown', 'warden', {
        isBoss: true,
        formIndex: 1,
        entranceComplete: true,
        tidebringerId: 'toString' as unknown as Asher['tidebringerId'],
      }),
    ];
    expect(() => adapter.toRenderSnapshot(protoState)).not.toThrow();
    const snap = adaptSimStateToRenderSnapshot(protoState);
    expect(snap.enemies[0]?.activeRuleOverride).toBeNull();
    expect(snap.enemies[0]?.deathTier).toBeUndefined();
  });

  it('[R23-AUD-1] CanvasRenderer guards unknown/prototype enemy.kind, non-finite slag-aegis shield, and huge road midpoint overflow', () => {
    const pipe = new FeedbackPipeline({
      accessibility: { flashEnabled: false, flashIntensity: 0, shakeEnabled: false, shakeIntensity: 0 },
    });
    const renderer = new CanvasRenderer();

    // 1. Unknown and Object.prototype enemy.kind must NOT throw TypeError or pass undefined fillStyle
    for (const badKind of ['unknown-kind', 'toString', 'constructor'] as const) {
      const spy = createClipAwareCanvasSpy();
      const badEnemy = makeEnemy({ id: `bad-${badKind}`, kind: badKind as unknown as EnemyArchetype });
      expect(() =>
        renderer.render(spy.ctx, makeWorldSnapshot([badEnemy]), pipe, {
          showMinimalHud: false,
          showAimReticle: false,
          showEnemyBars: false,
          dtMs: 16,
        }),
      ).not.toThrow();
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      expect(spy.ops.every((op) => typeof op.color === 'string' && op.color.length > 0)).toBe(true);
    }

    // 2. slag-aegis with shield = +Infinity must match shattered amber rim (NOT cyan aegis rim)
    const infAegis = makeEnemy({
      id: 'inf-aegis',
      kind: 'armored',
      species: 'slag-aegis',
      shield: Number.POSITIVE_INFINITY,
      maxShield: 155,
    });
    const zeroAegis = makeEnemy({
      id: 'zero-aegis',
      kind: 'armored',
      species: 'slag-aegis',
      shield: 0,
      maxShield: 155,
    });
    const infOps = renderEnemyOps(infAegis, pipe).enemyOps.map((o) => ({ op: o.op, color: o.color }));
    const zeroOps = renderEnemyOps(zeroAegis, pipe).enemyOps.map((o) => ({ op: o.op, color: o.color }));
    expect(infOps).toEqual(zeroOps);

    // 3. Huge finite road coordinates (1e308..1.5e308) must NOT produce non-finite midpoint calls
    for (const orientation of ['vertical', 'horizontal'] as const) {
      const spy = createClipAwareCanvasSpy();
      const hugeSnap: RenderWorldSnapshot = {
        ...makeWorldSnapshot([]),
        road: { left: 1e308, right: 1.5e308, top: 1e308, bottom: 1.5e308, orientation },
      };
      renderer.render(spy.ctx, hugeSnap, pipe, {
        showMinimalHud: false,
        showAimReticle: false,
        showEnemyBars: false,
        dtMs: 16,
      });
      expect(spy.getNanCalls(), `[R23-AUD-1] ${orientation} huge road midpoint must stay finite`).toBe(0);
    }
  });
});
