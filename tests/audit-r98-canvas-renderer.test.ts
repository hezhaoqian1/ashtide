import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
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
  EnemyArchetype,
  RenderEnemySnapshot,
  RenderRoadBounds,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';

// ---------------------------------------------------------------------------
// Exact Float & 8-Bit sRGB WCAG 1.4.11 Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const SPECIES_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const SPECIES_BACKING_HEX = 0x0e1116;
const SHIELD_BACKING_CSS = '#0D1015';
const SHIELD_BACKING_HEX = 0x0d1015;
const CRIT_GOLD_CSS = PALETTE.damageNumber.critGold.toUpperCase(); // #FFE066
const CRIT_ACCENT_CSS = PALETTE.damageNumber.critAccent.toUpperCase(); // #FF6B2B
const CRIT_CORE_CSS = PALETTE.damageNumber.crit.toUpperCase(); // #FFF5C0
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

function buildGroundSurfaces(): readonly AuditSurface[] {
  const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
  const slate4e = unpackHex(0x4e5460);
  let wf = slate4e;
  let w8 = slate4e;
  for (let i = 0; i < 2; i += 1) {
    wf = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, wf);
    w8 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, w8);
  }
  return [
    { label: '#25282f', f: unpackHex(0x25282f), b8: unpackHex(0x25282f) },
    { label: '#333845', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#464b56', f: unpackHex(0x464b56), b8: unpackHex(0x464b56) },
    { label: '#2d5c5c', f: unpackHex(0x2d5c5c), b8: unpackHex(0x2d5c5c) },
    { label: '#4e5460+2xWarderON', f: wf, b8: w8 },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
    { label: '#fffdf7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
  ];
}

function assertBackedWcag(
  label: string,
  fgHex: number,
  fgAlpha: number,
  bkHex: number,
  bkAlpha: number,
  surfaces: readonly AuditSurface[],
  minCr = MIN_WCAG_CR,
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
    expect(crF, `${label} float CR over ${surf.label} (${crF.toFixed(3)})`).toBeGreaterThanOrEqual(
      minCr,
    );
    expect(cr8, `${label} 8-bit CR over ${surf.label} (${cr8.toFixed(3)})`).toBeGreaterThanOrEqual(
      minCr,
    );
  }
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
  readonly op: 'fill' | 'stroke' | 'fillRect' | 'fillText' | 'strokeText';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly points: readonly Point2D[];
  readonly arcs: readonly SpyArc[];
  readonly rect?: readonly [number, number, number, number];
  readonly text?: string;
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
    fillText(text: string, x: number, y: number): void {
      checkFinite(x, y);
      ops.push({
        order: seq++,
        op: 'fillText',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [[x, y]],
        arcs: [],
        text,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    strokeText(text: string, x: number, y: number): void {
      checkFinite(x, y);
      ops.push({
        order: seq++,
        op: 'strokeText',
        color: st.strokeStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [[x, y]],
        arcs: [],
        text,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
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

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'e-r98',
    kind: 'crawler',
    species: undefined,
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
  const road: RenderRoadBounds = overrides.road ?? {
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
    tide: 13,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 18,
    turret: overrides.turret ?? {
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

function makeCritItem(overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id: 9801,
    text: '320',
    damage: 320,
    tier: 'crit',
    x: 640,
    y: 330,
    originX: 640,
    originY: 360,
    ageMs: 20,
    lifetimeMs: 700,
    alpha: 1,
    scale: 1,
    tiltRad: 0,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.stroke,
    fontSizePx: 30,
    targetId: 't-crit',
    comboIndex: 0,
    boxWidth: 72,
    boxHeight: 36,
    slashAlpha: 0.9,
    ...overrides,
  };
}

function isDarkBackingOp(op: SpyOp): boolean {
  const c = op.color.toUpperCase();
  return c === SPECIES_BACKING_CSS || c === SHIELD_BACKING_CSS;
}

function isBrightDetailOp(op: SpyOp): boolean {
  const hex = parseCssHex(op.color);
  if (hex === null) {
    return false;
  }
  return rgbLum(unpackHex(hex)) >= 0.2 && op.alpha >= 0.5;
}

function extractPostCoreDetailOps(
  enemy: RenderEnemySnapshot,
  flashIntensity: number,
): readonly SpyOp[] {
  const spy = createCanvasSpy();
  const pipe = new FeedbackPipeline({
    seed: 9801,
    accessibility: makeA11y(flashIntensity),
  });
  new CanvasRenderer().render(spy.ctx, makeSnapshot(167, { enemies: [enemy] }), pipe, {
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
  const coreColor = PALETTE.enemies[enemy.kind].core.toUpperCase();
  const coreIdx = rotatedOps.findIndex(
    (op) =>
      op.op === 'fill' &&
      op.color.toUpperCase() === coreColor &&
      op.arcs.length === 1 &&
      Math.abs(op.arcs[0]!.r - enemy.radius * 0.48) < 0.05,
  );
  expect(coreIdx, `${enemy.kind}: inner charcoal core plate found`).toBeGreaterThanOrEqual(3);
  return rotatedOps.slice(coreIdx + 1);
}

// ===========================================================================
// 1. [R98-2 · P1] drawEnemyDetails Strict 2-Pass across Base Archetypes
// ===========================================================================

describe('[R98-2 · P1] drawEnemyDetails strict 2-Pass dark backings before base switch(enemy.kind) bright details', () => {
  it('1A. paints ALL Pass-1 #0E1116/#0D1015 overlay dark backings strictly BEFORE base switch(enemy.kind) bright details on spitter/rusher/armored/crawler/splitter/boss across individual & stacked overlays', () => {
    const archetypes: readonly EnemyArchetype[] = [
      'spitter',
      'rusher',
      'armored',
      'crawler',
      'splitter',
      'boss',
    ];
    const overlayModes: ReadonlyArray<{
      readonly label: string;
      readonly patch: Partial<RenderEnemySnapshot>;
      readonly expectedBackings: (isBoss: boolean) => number;
    }> = [
      {
        label: 'chargeRatio',
        patch: { chargeRatio: 0.72 },
        expectedBackings: () => 1,
      },
      {
        label: 'selfDestructOnAttack',
        patch: { selfDestructOnAttack: true },
        expectedBackings: (isBoss) => (isBoss ? 0 : 1),
      },
      {
        label: 'enraged',
        patch: { enraged: true },
        expectedBackings: (isBoss) => (isBoss ? 0 : 2),
      },
      {
        label: 'shield',
        patch: { shield: 55, maxShield: 100 },
        expectedBackings: () => 1,
      },
      {
        label: 'stacked-all',
        patch: {
          chargeRatio: 0.8,
          selfDestructOnAttack: true,
          enraged: true,
          shield: 65,
          maxShield: 100,
        },
        expectedBackings: (isBoss) => (isBoss ? 2 : 5),
      },
    ];

    for (const kind of archetypes) {
      const isBoss = kind === 'boss';
      const baseAccentCss = PALETTE.enemies[kind].accent.toUpperCase();
      const baseRimCss = PALETTE.enemies[kind].rim.toUpperCase();

      // Plain base archetype emits ZERO dark backings inside drawEnemyDetails
      const plainDetailOps = extractPostCoreDetailOps(
        makeEnemy({ id: `plain-${kind}`, kind, radius: isBoss ? 34 : 18, isBoss }),
        1.0,
      );
      expect(plainDetailOps.filter(isDarkBackingOp), `${kind} plain: 0 detail backings`).toHaveLength(
        0,
      );
      expect(plainDetailOps.filter(isBrightDetailOp).length).toBeGreaterThanOrEqual(1);

      for (const mode of overlayModes) {
        for (const flashIntensity of [0, 0.5, 1.0] as const) {
          const enemy = makeEnemy({
            id: `r98-2-${kind}-${mode.label}`,
            kind,
            radius: isBoss ? 34 : 18,
            isBoss,
            ...mode.patch,
          });
          const detailOps = extractPostCoreDetailOps(enemy, flashIntensity);
          const darkBackings = detailOps.filter(isDarkBackingOp);
          const brightDetails = detailOps.filter(isBrightDetailOp);
          const expectedBk = mode.expectedBackings(isBoss);

          expect(
            darkBackings,
            `${kind} ${mode.label}@${flashIntensity}: dark backing count`,
          ).toHaveLength(expectedBk);
          expect(brightDetails.length).toBeGreaterThanOrEqual(1);

          if (expectedBk > 0) {
            const maxDarkBackingOrder = Math.max(...darkBackings.map((o) => o.order));
            const minBrightDetailOrder = Math.min(...brightDetails.map((o) => o.order));
            expect(
              maxDarkBackingOrder,
              `${kind} ${mode.label}@${flashIntensity}: ALL Pass-1 dark backings (max=${maxDarkBackingOrder}) must execute strictly BEFORE first bright detail (min=${minBrightDetailOrder})`,
            ).toBeLessThan(minBrightDetailOrder);

            // Specifically assert base archetype signature detail executes strictly AFTER all Pass-1 dark backings
            const baseSignatureOps = brightDetails.filter(
              (o) =>
                o.color.toUpperCase() === baseAccentCss ||
                (kind === 'armored' && o.color.toUpperCase() === baseRimCss),
            );
            expect(
              baseSignatureOps.length,
              `${kind} ${mode.label}@${flashIntensity}: base signature detail present`,
            ).toBeGreaterThanOrEqual(kind === 'armored' ? 5 : kind === 'boss' ? 4 : 1);
            const firstBaseDetailOrder = Math.min(...baseSignatureOps.map((o) => o.order));
            expect(
              maxDarkBackingOrder,
              `${kind} ${mode.label}@${flashIntensity}: Pass-1 dark backings (${maxDarkBackingOrder}) must precede base ${kind} bright detail (${firstBaseDetailOrder})`,
            ).toBeLessThan(firstBaseDetailOrder);
          }
        }
      }
    }
  });

  it('1B. guards non-finite chargeRatio/shield cleanly and preserves WCAG >= 3.05:1 & Flash monotonicity on backed state overlays', () => {
    const surfaces = buildGroundSurfaces();

    // Non-finite state flags emit 0 overlay backings and 0 NaN canvas calls
    const badEnemy = makeEnemy({
      id: 'r98-2-nonfinite',
      kind: 'spitter',
      chargeRatio: Number.NaN,
      shield: Number.POSITIVE_INFINITY,
      maxShield: Number.NaN,
    });
    const badOps = extractPostCoreDetailOps(badEnemy, 1.0);
    expect(badOps.filter(isDarkBackingOp)).toHaveLength(0);

    // WCAG & Flash monotonicity across 0% -> 50% -> 100% on stacked spitter
    let prevEnergy = -1;
    for (const flashIntensity of [0, 0.5, 1.0] as const) {
      const spitter = makeEnemy({
        id: 'r98-2-spitter-wcag',
        kind: 'spitter',
        radius: 18,
        chargeRatio: 0.75,
        selfDestructOnAttack: true,
        enraged: true,
        shield: 60,
        maxShield: 100,
      });
      const detailOps = extractPostCoreDetailOps(spitter, flashIntensity);
      const brightDetails = detailOps.filter(isBrightDetailOp);
      let energy = 0;
      for (const fg of brightDetails) {
        const hex = parseCssHex(fg.color)!;
        energy += rgbLum(unpackHex(hex)) * fg.alpha;
        const isShieldStroke =
          fg.op === 'stroke' && fg.arcs.some((a) => Math.abs(a.r - (18 + 5)) < 0.1);
        assertBackedWcag(
          `spitter-stacked@${flashIntensity}`,
          hex,
          fg.alpha,
          isShieldStroke ? SHIELD_BACKING_HEX : SPECIES_BACKING_HEX,
          isShieldStroke ? 0.85 : 0.88,
          surfaces,
        );
      }
      if (prevEnergy >= 0) {
        expect(energy + 1e-6).toBeGreaterThanOrEqual(prevEnergy);
      }
      prevEnergy = energy;
    }
  });
});

// ===========================================================================
// 2. [R98-3 · P2] Pool-Wide 2-Pass Crit X-Slashes in drawDamageNumbers
// ===========================================================================

describe('[R98-3 · P2] drawDamageNumbers pool-wide strict 2-Pass crit impact X-slashes', () => {
  function isSlashBackingStroke(op: SpyOp): boolean {
    return (
      op.op === 'stroke' &&
      op.tx === 0 &&
      op.ty === 0 &&
      op.points.length >= 2 &&
      op.color.toUpperCase() === SPECIES_BACKING_CSS
    );
  }

  function isSlashForegroundStroke(op: SpyOp): boolean {
    const c = op.color.toUpperCase();
    return (
      op.op === 'stroke' &&
      op.tx === 0 &&
      op.ty === 0 &&
      op.points.length >= 2 &&
      (c === CRIT_GOLD_CSS || c === CRIT_ACCENT_CSS || c === CRIT_CORE_CSS)
    );
  }

  it('2A. paints ALL bright #0E1116 dark backings across concurrent pendingSlashes AND multiple active crit items strictly BEFORE ANY slash foreground AND BEFORE damage cards', () => {
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({
      seed: 9810,
      accessibility: makeA11y(1.0),
    });

    const pendingA: PendingImpactSlash = {
      id: 98101,
      originX: 640,
      originY: 360,
      targetX: 640,
      targetY: 332,
      alpha: 0.92,
    };
    const pendingB: PendingImpactSlash = {
      id: 98102,
      originX: 646,
      originY: 363,
      targetX: 648,
      targetY: 335,
      alpha: 0.88,
    };
    const critItemA = makeCritItem({
      id: 98103,
      text: '280',
      x: 616,
      y: 330,
      originX: 636,
      originY: 358,
      slashAlpha: 0.9,
    });
    const critItemB = makeCritItem({
      id: 98104,
      text: '540',
      x: 668,
      y: 336,
      originX: 643,
      originY: 364,
      slashAlpha: 0.86,
    });
    const normalItem = makeCritItem({
      id: 98105,
      text: '64',
      tier: 'normal',
      x: 540,
      y: 390,
      originX: 540,
      originY: 390,
      color: PALETTE.damageNumber.normal,
      fontSizePx: 24,
      slashAlpha: 0,
    });

    // Admit all 4 slashes as bright across refractory windows so all 4 overlap as bright simultaneously
    const warmupSpy = createCanvasSpy();
    const pendingSpy = vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView');
    const itemsSpy = vi.spyOn(pipe.damageNumbers, 'getActiveView');

    pendingSpy.mockReturnValue([pendingA]);
    itemsSpy.mockReturnValue([]);
    renderer.render(warmupSpy.ctx, makeSnapshot(100), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 16,
    });

    pendingSpy.mockReturnValue([pendingA, pendingB]);
    itemsSpy.mockReturnValue([]);
    renderer.render(warmupSpy.ctx, makeSnapshot(450), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 350,
    });

    pendingSpy.mockReturnValue([pendingA, pendingB]);
    itemsSpy.mockReturnValue([critItemA]);
    renderer.render(warmupSpy.ctx, makeSnapshot(800), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 350,
    });

    // Final measured frame: all 4 bright overlapping slashes + normal damage popup render together
    const spy = createCanvasSpy();
    pendingSpy.mockReturnValue([pendingA, pendingB]);
    itemsSpy.mockReturnValue([normalItem, critItemA, critItemB]);
    renderer.render(spy.ctx, makeSnapshot(1150), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 350,
    });
    expect(spy.getSaveDepth()).toBe(0);
    expect(spy.getNanCalls()).toBe(0);

    expect(renderer.resolveCritSlashBright(pendingA.id)).toBe(true);
    expect(renderer.resolveCritSlashBright(pendingB.id)).toBe(true);
    expect(renderer.resolveCritSlashBright(critItemA.id)).toBe(true);
    expect(renderer.resolveCritSlashBright(critItemB.id)).toBe(true);

    const slashBackings = spy.ops.filter(isSlashBackingStroke);
    const slashForegrounds = spy.ops.filter(isSlashForegroundStroke);
    const damageCardOps = spy.ops.filter(
      (op) =>
        (Math.abs(op.tx - normalItem.x) < 1e-3 && Math.abs(op.ty - normalItem.y) < 1e-3) ||
        (Math.abs(op.tx - critItemA.x) < 1e-3 && Math.abs(op.ty - critItemA.y) < 1e-3) ||
        (Math.abs(op.tx - critItemB.x) < 1e-3 && Math.abs(op.ty - critItemB.y) < 1e-3),
    );

    // Each of the 4 bright slashes with gDist > 6 emits 3 #0E1116 dark backings & 4 foreground strokes (incl. flash core)
    expect(slashBackings, '4 bright slashes x 3 dark backings').toHaveLength(12);
    expect(slashForegrounds, '4 bright slashes x 4 foreground strokes').toHaveLength(16);
    expect(damageCardOps.length).toBeGreaterThan(20);

    const maxSlashBackingOrder = Math.max(...slashBackings.map((o) => o.order));
    const minSlashForegroundOrder = Math.min(...slashForegrounds.map((o) => o.order));
    const maxSlashForegroundOrder = Math.max(...slashForegrounds.map((o) => o.order));
    const minDamageCardOrder = Math.min(...damageCardOps.map((o) => o.order));

    expect(
      maxSlashBackingOrder,
      `ALL 12 crit X-slash dark backings (max=${maxSlashBackingOrder}) must execute strictly BEFORE first slash foreground (min=${minSlashForegroundOrder})`,
    ).toBeLessThan(minSlashForegroundOrder);
    expect(
      maxSlashForegroundOrder,
      `ALL crit X-slash foregrounds (max=${maxSlashForegroundOrder}) must execute strictly BEFORE first damage card/text (min=${minDamageCardOrder})`,
    ).toBeLessThan(minDamageCardOrder);
  });

  it('2B. mixed throttled-first + bright-second concurrent slashes within 130ms emit ZERO dark backings on throttled slashes and paint bright backings strictly before ALL foregrounds', () => {
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({
      seed: 9811,
      accessibility: makeA11y(1.0),
    });
    const pendingSpy = vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView');
    const itemsSpy = vi.spyOn(pipe.damageNumbers, 'getActiveView');
    const warmupSpy = createCanvasSpy();

    // Frame 1 (t=0): initial bright slash triggers 340ms cooldown
    pendingSpy.mockReturnValue([
      { id: 98200, originX: 500, originY: 300, targetX: 500, targetY: 270, alpha: 0.9 },
    ]);
    itemsSpy.mockReturnValue([]);
    renderer.render(warmupSpy.ctx, makeSnapshot(0), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 16,
    });

    // Frame 2 (t=300ms, cooldown 40ms remaining): throttledPending & throttledCrit arrive -> BOTH throttled
    const throttledPending: PendingImpactSlash = {
      id: 98201,
      originX: 640,
      originY: 360,
      targetX: 640,
      targetY: 332,
      alpha: 0.85,
    };
    const throttledCrit = makeCritItem({
      id: 98202,
      text: '220',
      x: 610,
      y: 332,
      originX: 642,
      originY: 362,
      slashAlpha: 0.82,
    });
    pendingSpy.mockReturnValue([throttledPending]);
    itemsSpy.mockReturnValue([throttledCrit]);
    renderer.render(warmupSpy.ctx, makeSnapshot(300), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 300,
    });

    // Frame 3 (t=350ms, only 50ms later < 130ms, cooldown expired!): brightCrit arrives AFTER throttled slashes
    const brightCrit = makeCritItem({
      id: 98203,
      text: '480',
      x: 672,
      y: 334,
      originX: 646,
      originY: 364,
      slashAlpha: 0.92,
    });
    const spy = createCanvasSpy();
    pendingSpy.mockReturnValue([throttledPending]);
    itemsSpy.mockReturnValue([throttledCrit, brightCrit]);
    renderer.render(spy.ctx, makeSnapshot(350), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 50,
    });
    expect(spy.getSaveDepth()).toBe(0);
    expect(spy.getNanCalls()).toBe(0);

    expect(renderer.resolveCritSlashBright(throttledPending.id)).toBe(false);
    expect(renderer.resolveCritSlashBright(throttledCrit.id)).toBe(false);
    expect(renderer.resolveCritSlashBright(brightCrit.id)).toBe(true);

    const slashBackings = spy.ops.filter(isSlashBackingStroke);
    const slashForegrounds = spy.ops.filter(isSlashForegroundStroke);
    const damageCardOps = spy.ops.filter(
      (op) =>
        (Math.abs(op.tx - throttledCrit.x) < 1e-3 && Math.abs(op.ty - throttledCrit.y) < 1e-3) ||
        (Math.abs(op.tx - brightCrit.x) < 1e-3 && Math.abs(op.ty - brightCrit.y) < 1e-3),
    );

    // ZERO dark backings on the 2 throttled slashes; ONLY brightCrit emits 3 #0E1116 dark backings
    expect(slashBackings, 'only brightCrit emits 3 #0E1116 dark backings (0 on throttled)').toHaveLength(
      3,
    );
    // 2 throttled slashes (3 fg strokes each) + 1 bright slash (4 fg strokes) = 10 foreground strokes
    expect(slashForegrounds).toHaveLength(10);

    const maxSlashBackingOrder = Math.max(...slashBackings.map((o) => o.order));
    const minSlashForegroundOrder = Math.min(...slashForegrounds.map((o) => o.order));
    const maxSlashForegroundOrder = Math.max(...slashForegrounds.map((o) => o.order));
    const minDamageCardOrder = Math.min(...damageCardOps.map((o) => o.order));

    expect(
      maxSlashBackingOrder,
      `brightCrit dark backings (max=${maxSlashBackingOrder}) must execute strictly BEFORE throttledPending/throttledCrit foregrounds (min=${minSlashForegroundOrder})`,
    ).toBeLessThan(minSlashForegroundOrder);
    expect(maxSlashForegroundOrder).toBeLessThan(minDamageCardOrder);
  });

  it('2C. handles >128 concurrent slashes/items cleanly without double-resolving strobe decisions or emitting NaN', () => {
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({
      seed: 9812,
      accessibility: makeA11y(1.0),
    });

    const pendingMany: PendingImpactSlash[] = [];
    const itemsMany: DamageNumberItem[] = [];
    for (let i = 0; i < 136; i += 1) {
      pendingMany.push({
        id: 99000 + i,
        originX: 400 + (i % 20) * 18,
        originY: 260 + Math.floor(i / 20) * 18,
        targetX: 400 + (i % 20) * 18,
        targetY: 236 + Math.floor(i / 20) * 18,
        alpha: 0.85,
      });
      itemsMany.push(
        makeCritItem({
          id: 99500 + i,
          text: String(200 + i),
          x: 400 + (i % 20) * 18,
          y: 360 + Math.floor(i / 20) * 20,
          originX: 400 + (i % 20) * 18,
          originY: 386 + Math.floor(i / 20) * 20,
          slashAlpha: 0.8,
        }),
      );
    }

    vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue(pendingMany);
    vi.spyOn(pipe.damageNumbers, 'getActiveView').mockReturnValue(itemsMany);
    const resolveSpy = vi.spyOn(renderer, 'resolveCritSlashBright');

    const spy = createCanvasSpy();
    renderer.render(spy.ctx, makeSnapshot(100), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      dtMs: 16,
    });
    expect(spy.getSaveDepth()).toBe(0);
    expect(spy.getNanCalls()).toBe(0);

    // Exactly 1 resolveCritSlashBright call per slash/item (272 total, never double-called in Pass 1 & Pass 2!)
    expect(resolveSpy).toHaveBeenCalledTimes(pendingMany.length + itemsMany.length);

    const slashBackings = spy.ops.filter(isSlashBackingStroke);
    const slashForegrounds = spy.ops.filter(isSlashForegroundStroke);
    // Only the first admitted bright slash emits 3 dark backings; all 271 throttled slashes emit 0 dark backings
    expect(slashBackings).toHaveLength(3);
    expect(Math.max(...slashBackings.map((o) => o.order))).toBeLessThan(
      Math.min(...slashForegrounds.map((o) => o.order)),
    );
  });
});

// ===========================================================================
// 3. Source Hygiene Guard
// ===========================================================================

describe('R98 source hygiene guard on src/render/canvasRenderer.ts', () => {
  it('contains zero forbidden patterns or unsafe escapes', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(src).not.toMatch(/@ts-/);
    expect(src).not.toMatch(/eslint-disable/);
    expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src).not.toMatch(/\bconsole\s*\.\s*log\b/);
    expect(src).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });
});
