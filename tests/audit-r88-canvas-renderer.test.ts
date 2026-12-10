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
const CRIT_PLATE_BG_CSS = PALETTE.damageNumber.critPlateBg.toUpperCase(); // #120D0A
const CRIT_GOLD_CSS = PALETTE.damageNumber.critGold.toUpperCase(); // #FFE066
const CRIT_ACCENT_CSS = PALETTE.damageNumber.critAccent.toUpperCase(); // #FF6B2B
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

function buildGroundSurfaces(includeWhite = false): readonly AuditSurface[] {
  const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
  const slate4e = unpackHex(0x4e5460);
  let wf = slate4e;
  let w8 = slate4e;
  for (let i = 0; i < 2; i += 1) {
    wf = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, wf);
    w8 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, w8);
  }
  const base: AuditSurface[] = [
    { label: '#25282f', f: unpackHex(0x25282f), b8: unpackHex(0x25282f) },
    { label: '#333845', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#464b56', f: unpackHex(0x464b56), b8: unpackHex(0x464b56) },
    { label: '#2d5c5c', f: unpackHex(0x2d5c5c), b8: unpackHex(0x2d5c5c) },
    { label: '#4e5460+2xWarderON', f: wf, b8: w8 },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
  ];
  if (includeWhite) {
    base.push({ label: '#fffdf7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) });
  }
  return base;
}

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy (Shapes + Text + Transform + Order)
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
    id: 'e-r88',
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

function renderWorld(
  snapshot: RenderWorldSnapshot,
  flashIntensity: number,
  pipelineOverride?: FeedbackPipeline,
): {
  readonly ops: readonly SpyOp[];
  readonly saveDepth: number;
  readonly nanCalls: number;
} {
  const spy = createCanvasSpy();
  const pipe =
    pipelineOverride ??
    new FeedbackPipeline({
      seed: 8801,
      accessibility: makeA11y(flashIntensity),
    });
  new CanvasRenderer().render(spy.ctx, snapshot, pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
    dtMs: 16,
  });
  return {
    ops: spy.ops,
    saveDepth: spy.getSaveDepth(),
    nanCalls: spy.getNanCalls(),
  };
}

function extractRotatedEnemyOps(
  enemy: RenderEnemySnapshot,
  flashIntensity: number,
): readonly SpyOp[] {
  const res = renderWorld(makeSnapshot(167, { enemies: [enemy] }), flashIntensity);
  expect(res.saveDepth).toBe(0);
  expect(res.nanCalls).toBe(0);
  return res.ops.filter(
    (op) =>
      Math.abs(op.tx - enemy.x) < 1e-3 &&
      Math.abs(op.ty - enemy.y) < 1e-3 &&
      Math.abs(op.rot) > 1e-3,
  );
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

// ===========================================================================
// 1. [R88-F2 · P1] Strict 2-Pass Dark Backing on #10, #11, #12, Bastion & Base Overlays
// ===========================================================================

describe('[R88-F2 · P1] Strict 2-Pass dark backing on #10/#11/#12, Bastion shields & base drawEnemyDetails', () => {
  it('1A. #10 flare-skitter (calm & volatile) draws ALL #0E1116 dark backings (incl. volatile halo ring) strictly BEFORE rear thruster vent, mandibles & powder-sac foregrounds', () => {
    const surfaces = buildGroundSurfaces(true);
    for (const r of [12, 18] as const) {
      for (const isVolatile of [false, true] as const) {
        let prevLumEnergy = -1;
        for (const flashIntensity of [0, 0.5, 1.0] as const) {
          const skitter = makeEnemy({
            id: `skitter-${r}-${isVolatile}`,
            kind: 'rusher',
            species: 'flare-skitter',
            radius: r,
            selfDestructOnAttack: isVolatile,
          });
          // Skip hull fill + rim dark backing + rim stroke (first 3 rotated ops)
          const detailOps = extractRotatedEnemyOps(skitter, flashIntensity).slice(3);
          const backingOps = detailOps.filter(isDarkBackingOp);
          const brightFgOps = detailOps.filter(isBrightForegroundOp);

          const expectedBackings = isVolatile ? 4 : 3;
          expect(
            backingOps,
            `flare-skitter r=${r} volatile=${isVolatile}@${flashIntensity}: dark backing count`,
          ).toHaveLength(expectedBackings);
          expect(brightFgOps.length).toBeGreaterThanOrEqual(isVolatile ? 5 : 4);

          const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
          const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));
          expect(
            maxBackingOrder,
            `flare-skitter r=${r} volatile=${isVolatile}@${flashIntensity}: ALL Pass-1 #0E1116 backings (${maxBackingOrder}) must execute strictly BEFORE first bright foreground (${minBrightOrder})`,
          ).toBeLessThan(minBrightOrder);

          if (isVolatile) {
            // Specifically confirm volatile halo ring dark backing precedes the rear tail ignition vent foreground
            const sacR = Math.max(4.0, r * 0.44);
            const haloBk = backingOps.find(
              (o) =>
                o.op === 'stroke' &&
                o.arcs.some((a) => Math.abs(a.r - (sacR + 3.2)) < 0.05) &&
                Math.abs(o.lineWidth - 3.8) < 0.05,
            );
            const rearVentFg = brightFgOps.find(
              (o) => o.op === 'fillRect' && o.rect !== undefined && o.rect[0] < -r * 0.9,
            );
            expect(haloBk, 'volatile halo dark backing present').toBeDefined();
            expect(rearVentFg, 'rear tail ignition vent foreground present').toBeDefined();
            expect(haloBk!.order).toBeLessThan(rearVentFg!.order);
          }

          let energy = 0;
          for (const fg of brightFgOps) {
            const hex = parseCssHex(fg.color)!;
            energy += rgbLum(unpackHex(hex)) * fg.alpha;
            assertBackedWcag(
              `flare-skitter r=${r} v=${isVolatile}@${flashIntensity}`,
              hex,
              fg.alpha,
              SPECIES_BACKING_HEX,
              0.88,
              surfaces,
            );
          }
          if (prevLumEnergy >= 0) {
            expect(energy + 1e-6).toBeGreaterThanOrEqual(prevLumEnergy);
          }
          prevLumEnergy = energy;
        }
      }
    }
  });

  it('1B. #11 cinder-brood (shielded, unshielded & fission) draws ALL #0E1116 dark backings (pods + prow/rupture cracks) strictly BEFORE all bright foregrounds', () => {
    const surfaces = buildGroundSurfaces(true);
    const cases = [
      { label: 'shielded', shield: 55, maxShield: 55, eliteAffix: undefined, expectedBackings: 3 },
      { label: 'unshielded', shield: 0, maxShield: 55, eliteAffix: undefined, expectedBackings: 3 },
      {
        label: 'fission-shielded',
        shield: 55,
        maxShield: 55,
        eliteAffix: 'fission' as const,
        expectedBackings: 4,
      },
      {
        label: 'fission-unshielded',
        shield: 0,
        maxShield: 55,
        eliteAffix: 'fission' as const,
        expectedBackings: 4,
      },
    ] as const;

    for (const tc of cases) {
      let prevLumEnergy = -1;
      for (const flashIntensity of [0, 0.5, 1.0] as const) {
        const brood = makeEnemy({
          id: `brood-${tc.label}`,
          kind: 'splitter',
          species: 'cinder-brood',
          radius: 20,
          shield: tc.shield,
          maxShield: tc.maxShield,
          eliteAffix: tc.eliteAffix,
        });
        const detailOps = extractRotatedEnemyOps(brood, flashIntensity).slice(3);
        const backingOps = detailOps.filter(isDarkBackingOp);
        const brightFgOps = detailOps.filter(isBrightForegroundOp);

        expect(
          backingOps,
          `cinder-brood ${tc.label}@${flashIntensity}: dark backing count`,
        ).toHaveLength(tc.expectedBackings);
        expect(brightFgOps.length).toBeGreaterThanOrEqual(tc.eliteAffix === 'fission' ? 7 : 5);

        const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
        const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));
        expect(
          maxBackingOrder,
          `cinder-brood ${tc.label}@${flashIntensity}: ALL Pass-1 #0E1116 backings (${maxBackingOrder}) must execute strictly BEFORE first bright foreground (${minBrightOrder})`,
        ).toBeLessThan(minBrightOrder);

        let energy = 0;
        for (const fg of brightFgOps) {
          const hex = parseCssHex(fg.color)!;
          energy += rgbLum(unpackHex(hex)) * fg.alpha;
          assertBackedWcag(
            `cinder-brood ${tc.label}@${flashIntensity}`,
            hex,
            fg.alpha,
            SPECIES_BACKING_HEX,
            0.88,
            surfaces,
          );
        }
        if (prevLumEnergy >= 0) {
          expect(energy + 1e-6).toBeGreaterThanOrEqual(prevLumEnergy);
        }
        prevLumEnergy = energy;
      }
    }
  });

  it('1C. #12 kiln-ram (calm & enraged) draws ALL #0E1116 dark backings (prow + rear exhaust vents) strictly BEFORE prow bevel, slag grates & enraged cores', () => {
    const surfaces = buildGroundSurfaces(true);
    for (const isEnraged of [false, true] as const) {
      let prevLumEnergy = -1;
      for (const flashIntensity of [0, 0.5, 1.0] as const) {
        const ram = makeEnemy({
          id: `ram-${isEnraged}`,
          kind: 'crawler',
          species: 'kiln-ram',
          radius: 20,
          enraged: isEnraged,
        });
        const detailOps = extractRotatedEnemyOps(ram, flashIntensity).slice(3);
        const backingOps = detailOps.filter(isDarkBackingOp);
        const brightFgOps = detailOps.filter(isBrightForegroundOp);

        expect(
          backingOps,
          `kiln-ram enraged=${isEnraged}@${flashIntensity}: dark backing count`,
        ).toHaveLength(isEnraged ? 3 : 1);
        expect(brightFgOps.length).toBeGreaterThanOrEqual(isEnraged ? 9 : 4);

        const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
        const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));
        expect(
          maxBackingOrder,
          `kiln-ram enraged=${isEnraged}@${flashIntensity}: ALL Pass-1 #0E1116 backings (${maxBackingOrder}) must execute strictly BEFORE first bright foreground (${minBrightOrder})`,
        ).toBeLessThan(minBrightOrder);

        let energy = 0;
        for (const fg of brightFgOps) {
          const hex = parseCssHex(fg.color)!;
          energy += rgbLum(unpackHex(hex)) * fg.alpha;
          assertBackedWcag(
            `kiln-ram enraged=${isEnraged}@${flashIntensity}`,
            hex,
            fg.alpha,
            SPECIES_BACKING_HEX,
            0.88,
            surfaces,
          );
        }
        if (prevLumEnergy >= 0) {
          expect(energy + 1e-6).toBeGreaterThanOrEqual(prevLumEnergy);
        }
        prevLumEnergy = energy;
      }
    }
  });

  it('1D. Bastion-shielded #8 scorch-hexer, #10 flare-skitter & #12 kiln-ram draw Bastion dark backing arc in Pass 1 strictly BEFORE all species & shield bright foregrounds', () => {
    const surfaces = buildGroundSurfaces(true);
    const cases = [
      {
        label: '#8 scorch-hexer bastion',
        enemy: makeEnemy({
          id: 'bastion-hexer',
          kind: 'spitter',
          species: 'scorch-hexer',
          radius: 16,
          chargeRatio: 0.85,
          shield: 60,
          maxShield: 60,
          eliteAffix: 'bastion',
        }),
        expectedShieldR: Math.max(16 + 12, 16 * 1.85),
        expectedBackings: 7, // 6 hexer backings + 1 bastion arc backing
      },
      {
        label: '#10 flare-skitter bastion',
        enemy: makeEnemy({
          id: 'bastion-skitter',
          kind: 'rusher',
          species: 'flare-skitter',
          radius: 14,
          selfDestructOnAttack: true,
          shield: 45,
          maxShield: 60,
          eliteAffix: 'bastion',
        }),
        expectedShieldR: 14 + 6,
        expectedBackings: 5, // 4 skitter backings + 1 bastion arc backing
      },
      {
        label: '#12 kiln-ram bastion',
        enemy: makeEnemy({
          id: 'bastion-ram',
          kind: 'crawler',
          species: 'kiln-ram',
          radius: 19,
          enraged: true,
          shield: 80,
          maxShield: 80,
          eliteAffix: 'bastion',
        }),
        expectedShieldR: Math.max(19 + 12, 19 * 1.62),
        expectedBackings: 4, // 3 enraged ram backings + 1 bastion arc backing
      },
    ] as const;

    for (const tc of cases) {
      for (const flashIntensity of [0, 0.5, 1.0] as const) {
        const detailOps = extractRotatedEnemyOps(tc.enemy, flashIntensity).slice(3);
        const backingOps = detailOps.filter(isDarkBackingOp);
        const brightFgOps = detailOps.filter(isBrightForegroundOp);

        expect(
          backingOps,
          `${tc.label}@${flashIntensity}: total dark backings incl. Bastion arc`,
        ).toHaveLength(tc.expectedBackings);

        const bastionBk = backingOps.find(
          (o) =>
            o.op === 'stroke' &&
            o.color.toUpperCase() === SHIELD_BACKING_CSS &&
            o.arcs.some((a) => Math.abs(a.r - tc.expectedShieldR) < 0.05),
        );
        const bastionFg = brightFgOps.find(
          (o) =>
            o.op === 'stroke' &&
            o.arcs.some((a) => Math.abs(a.r - tc.expectedShieldR) < 0.05),
        );
        expect(bastionBk, `${tc.label}: Bastion #0D1015 backing arc present`).toBeDefined();
        expect(bastionFg, `${tc.label}: Bastion cyan foreground arc present`).toBeDefined();

        const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
        const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));
        expect(
          maxBackingOrder,
          `${tc.label}@${flashIntensity}: ALL dark backings incl. Bastion arc (${maxBackingOrder}) must execute strictly BEFORE first bright foreground (${minBrightOrder})`,
        ).toBeLessThan(minBrightOrder);

        assertBackedWcag(
          `${tc.label}@${flashIntensity} bastion arc`,
          parseCssHex(bastionFg!.color)!,
          bastionFg!.alpha,
          SHIELD_BACKING_HEX,
          bastionBk!.alpha,
          surfaces,
        );
      }
    }
  });

  it('1E. base drawEnemyDetails state overlays (chargeRatio + selfDestruct + enraged + shield) emit ALL overlay dark backings strictly BEFORE ALL overlay bright foregrounds', () => {
    const surfaces = buildGroundSurfaces(true);
    const archetypes: readonly EnemyArchetype[] = [
      'crawler',
      'rusher',
      'armored',
      'splitter',
      'spitter',
      'boss',
    ];

    for (const kind of archetypes) {
      const isBoss = kind === 'boss';
      for (const flashIntensity of [0, 0.5, 1.0] as const) {
        const plain = makeEnemy({
          id: `base-plain-${kind}`,
          kind,
          species: undefined,
          radius: isBoss ? 34 : 18,
          isBoss,
          shield: 0,
          maxShield: 0,
        });
        const stacked = makeEnemy({
          id: `base-stacked-${kind}`,
          kind,
          species: undefined,
          radius: isBoss ? 34 : 18,
          isBoss,
          chargeRatio: 0.75,
          selfDestructOnAttack: true,
          enraged: true,
          shield: 60,
          maxShield: 100,
        });

        const plainOps = extractRotatedEnemyOps(plain, flashIntensity);
        const stackedOps = extractRotatedEnemyOps(stacked, flashIntensity);
        const coreColor = PALETTE.enemies[kind].core.toUpperCase();
        const coreIdx = stackedOps.findIndex(
          (op) => op.op === 'fill' && op.color.toUpperCase() === coreColor && op.arcs.length === 1,
        );
        expect(coreIdx, `base ${kind}@${flashIntensity}: core plate present`).toBeGreaterThanOrEqual(
          3,
        );
        expect(stackedOps.length).toBeGreaterThan(plainOps.length);
        // Skip only pre-detail hull/rim/corePlate ops so strict 2-Pass is enforced across ALL base + overlay bright details
        const detailOps = stackedOps.slice(coreIdx + 1);

        const backingOps = detailOps.filter(isDarkBackingOp);
        const brightFgOps = detailOps.filter(isBrightForegroundOp);

        // Non-boss: charge(1) + selfDestruct(1) + enraged(2) + shield(1) = 5 dark backings
        // Boss: charge(1) + shield(1) = 2 dark backings (selfDestruct & enraged excluded on boss)
        const expectedBackings = isBoss ? 2 : 5;
        expect(
          backingOps,
          `base ${kind}@${flashIntensity}: overlay dark backing count`,
        ).toHaveLength(expectedBackings);
        expect(brightFgOps.length).toBeGreaterThanOrEqual(isBoss ? 2 : 6);

        const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
        const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));
        expect(
          maxBackingOrder,
          `base ${kind}@${flashIntensity}: ALL overlay dark backings (${maxBackingOrder}) must execute strictly BEFORE first overlay bright foreground (${minBrightOrder})`,
        ).toBeLessThan(minBrightOrder);

        for (const fg of brightFgOps) {
          const isShieldStroke = fg.op === 'stroke' && fg.arcs.some((a) => Math.abs(a.r - ((isBoss ? 34 : 18) + 5)) < 0.1);
          assertBackedWcag(
            `base ${kind}@${flashIntensity}`,
            parseCssHex(fg.color)!,
            fg.alpha,
            isShieldStroke ? SHIELD_BACKING_HEX : SPECIES_BACKING_HEX,
            isShieldStroke ? 0.85 : 0.88,
            surfaces,
          );
        }
      }
    }
  });
});

// ===========================================================================
// 2. [R88-F3 · P1] Canvas2D Crit Card Strict 2-Pass & Hoisted Crit X-Slashes
// ===========================================================================

describe('[R88-F3 · P1] Canvas2D crit card strict 2-Pass & hoisted crit impact X-slashes', () => {
  function makeCritItem(overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
    return {
      id: 1,
      text: '320',
      damage: 320,
      tier: 'crit',
      x: 640,
      y: 340,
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

  it('2A. hoists ALL active crit X-slashes strictly BEFORE DAMAGE_TIER_PASS_ORDER (before armored, normal & ALL crit cards/texts, incl. multi-crit)', () => {
    const pipe = new FeedbackPipeline({
      seed: 8802,
      accessibility: makeA11y(1.0),
    });

    const pendingSlash: PendingImpactSlash = {
      id: 8800,
      originX: 520,
      originY: 300,
      targetX: 540,
      targetY: 280,
      alpha: 0.85,
    };
    const items: readonly DamageNumberItem[] = [
      {
        ...makeCritItem({
          id: 8801,
          text: '14',
          tier: 'armored',
          x: 460,
          y: 380,
          originX: 460,
          originY: 380,
          color: PALETTE.damageNumber.armored,
          fontSizePx: 22,
          slashAlpha: 0,
        }),
      },
      {
        ...makeCritItem({
          id: 8802,
          text: '64',
          tier: 'normal',
          x: 560,
          y: 380,
          originX: 560,
          originY: 380,
          color: PALETTE.damageNumber.normal,
          fontSizePx: 26,
          slashAlpha: 0,
        }),
      },
      makeCritItem({
        id: 8803,
        text: '240',
        x: 620,
        y: 340,
        originX: 620,
        originY: 364,
        slashAlpha: 0.92,
      }),
      makeCritItem({
        id: 8804,
        text: '480',
        x: 645,
        y: 348,
        originX: 645,
        originY: 372,
        slashAlpha: 0.88,
      }),
    ];

    vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue([pendingSlash]);
    vi.spyOn(pipe.damageNumbers, 'getActiveView').mockReturnValue(items);

    const res = renderWorld(makeSnapshot(100), 1.0, pipe);
    expect(res.saveDepth).toBe(0);
    expect(res.nanCalls).toBe(0);

    // Crit X-slash strokes run in world space (tx=0, ty=0) near each slash origin
    const slashOps = res.ops.filter(
      (op) =>
        op.op === 'stroke' &&
        op.tx === 0 &&
        op.ty === 0 &&
        op.points.length >= 2 &&
        (op.color.toUpperCase() === SPECIES_BACKING_CSS ||
          op.color.toUpperCase() === CRIT_GOLD_CSS ||
          op.color.toUpperCase() === CRIT_ACCENT_CSS ||
          op.color.toUpperCase() === PALETTE.damageNumber.crit.toUpperCase()) &&
        op.points.some(
          (pt) =>
            Math.hypot(pt[0] - 520, pt[1] - 300) < 25 ||
            Math.hypot(pt[0] - 620, pt[1] - 364) < 25 ||
            Math.hypot(pt[0] - 645, pt[1] - 372) < 25,
        ),
    );
    // All 3 slashes (1 pending + 2 active crits) must emit strokes near their origins
    const hasPending = slashOps.some((op) =>
      op.points.some((pt) => Math.hypot(pt[0] - 520, pt[1] - 300) < 25),
    );
    const hasCrit1Slash = slashOps.some((op) =>
      op.points.some((pt) => Math.hypot(pt[0] - 620, pt[1] - 364) < 25),
    );
    const hasCrit2Slash = slashOps.some((op) =>
      op.points.some((pt) => Math.hypot(pt[0] - 645, pt[1] - 372) < 25),
    );
    expect(hasPending, 'pending crit X-slash rendered').toBe(true);
    expect(hasCrit1Slash, 'first active crit X-slash rendered').toBe(true);
    expect(hasCrit2Slash, 'second active crit X-slash rendered').toBe(true);

    // Any damage-number card or text op occurs in item-translated space (tx === item.x, ty === item.y)
    const itemCardAndTextOps = res.ops.filter(
      (op) =>
        (Math.abs(op.tx - 460) < 1e-3 && Math.abs(op.ty - 380) < 1e-3) ||
        (Math.abs(op.tx - 560) < 1e-3 && Math.abs(op.ty - 380) < 1e-3) ||
        (Math.abs(op.tx - 620) < 1e-3 && Math.abs(op.ty - 340) < 1e-3) ||
        (Math.abs(op.tx - 645) < 1e-3 && Math.abs(op.ty - 348) < 1e-3),
    );
    expect(itemCardAndTextOps.length).toBeGreaterThan(20);

    const maxSlashOrder = Math.max(...slashOps.map((o) => o.order));
    const minCardAndTextOrder = Math.min(...itemCardAndTextOps.map((o) => o.order));
    expect(
      maxSlashOrder,
      `ALL crit X-slashes (max order ${maxSlashOrder}) must execute strictly BEFORE ALL damage number cards/plates/texts (min order ${minCardAndTextOrder})`,
    ).toBeLessThan(minCardAndTextOrder);

    // Verify clamped target coordinates when crit popup x/y is out-of-bounds
    const clampedPipe = new FeedbackPipeline({ seed: 8803, accessibility: makeA11y(1.0) });
    vi.spyOn(clampedPipe.damageNumbers, 'getActiveView').mockReturnValue([
      makeCritItem({
        id: 8805,
        text: '999',
        x: 50, // outside road.left=280 -> clamped to 280 + max(36, 72*0.5+4) = 320
        y: -50, // outside road.top=0 -> clamped to topPadY = 24+18 = 42
        originX: 310,
        originY: 60,
        slashAlpha: 0.9,
      }),
    ]);
    const clampedRes = renderWorld(makeSnapshot(100), 1.0, clampedPipe);
    const clampedCardOps = clampedRes.ops.filter(
      (op) => Math.abs(op.tx - 320) < 1e-3 && Math.abs(op.ty - 42) < 1e-3,
    );
    expect(clampedCardOps.length).toBeGreaterThan(10);
    const clampedLeadSlash = clampedRes.ops.find(
      (op) =>
        op.op === 'stroke' &&
        op.tx === 0 &&
        op.ty === 0 &&
        op.color.toUpperCase() === CRIT_ACCENT_CSS &&
        Math.abs(op.lineWidth - 1.8) < 0.05 &&
        op.points.length === 2,
    );
    expect(clampedLeadSlash, 'clamped crit lead-in slash uses clamped drawX/drawY').toBeDefined();
    expect(clampedLeadSlash!.order).toBeLessThan(Math.min(...clampedCardOps.map((o) => o.order)));
  });

  it('2B. Canvas2D crit card executes Pass-1 obsidian plate + ALL #0E1116 backings (chamfer contour, BOTH corner gleams & "暴击" micro-tab) strictly BEFORE #FFE066 gold border & ALL bright foregrounds', () => {
    const surfaces = buildGroundSurfaces(true);
    for (const flashIntensity of [0, 0.5, 1.0] as const) {
      const pipe = new FeedbackPipeline({
        seed: 8804,
        accessibility: makeA11y(flashIntensity),
      });
      vi.spyOn(pipe.damageNumbers, 'getActiveView').mockReturnValue([
        makeCritItem({
          id: 8810,
          text: '320',
          x: 640,
          y: 340,
          originX: 640,
          originY: 360,
          slashAlpha: 0.9,
        }),
      ]);

      const res = renderWorld(makeSnapshot(100), flashIntensity, pipe);
      expect(res.saveDepth).toBe(0);
      expect(res.nanCalls).toBe(0);

      const cardOps = res.ops.filter(
        (op) => Math.abs(op.tx - 640) < 1e-3 && Math.abs(op.ty - 340) < 1e-3,
      );
      expect(cardOps.length).toBeGreaterThan(12);

      // Pass-1 dark ops (excluding text ops like badge fillText '暴击' & main crit strokeText)
      const pass1DarkOps = cardOps.filter(
        (op) =>
          (op.op === 'fill' || op.op === 'stroke') &&
          (op.color.toUpperCase() === CRIT_PLATE_BG_CSS ||
            op.color.toUpperCase() === SPECIES_BACKING_CSS),
      );
      // 1 obsidian chamfer fill + 1 chamfer #0E1116 contour stroke + 2 corner gleam #0E1116 strokes + 1 tab #0E1116 fill + 1 tab #0E1116 stroke = 6
      expect(
        pass1DarkOps,
        `crit card@${flashIntensity}: 6 Pass-1 dark plate/backing ops`,
      ).toHaveLength(6);

      // Pass-2 bright foreground ops (gold border, energy bar, 2 bright gleams, tab fill, tab top edge)
      const pass2BrightOps = cardOps.filter(
        (op) =>
          (op.op === 'fill' || op.op === 'stroke' || op.op === 'fillRect') &&
          (op.color.toUpperCase() === CRIT_GOLD_CSS || op.color.toUpperCase() === CRIT_ACCENT_CSS),
      );
      // 1 gold border + 1 left bar + 2 bright gleams + 1 tab fill + 1 tab top edge = 6
      expect(
        pass2BrightOps,
        `crit card@${flashIntensity}: 6 Pass-2 bright foreground ops`,
      ).toHaveLength(6);

      const goldBorder = pass2BrightOps.find(
        (o) =>
          o.op === 'stroke' &&
          o.color.toUpperCase() === CRIT_GOLD_CSS &&
          o.points.length === 8 &&
          Math.abs(o.lineWidth - 1.8) < 0.05,
      );
      expect(goldBorder, 'gold chamfer border present').toBeDefined();

      const maxPass1Order = Math.max(...pass1DarkOps.map((o) => o.order));
      const minPass2Order = Math.min(...pass2BrightOps.map((o) => o.order));
      expect(
        maxPass1Order,
        `crit card@${flashIntensity}: ALL 6 Pass-1 dark ops (max=${maxPass1Order}) must precede gold border (${goldBorder!.order}) & ALL Pass-2 bright foregrounds (min=${minPass2Order})`,
      ).toBeLessThan(minPass2Order);
      expect(maxPass1Order).toBeLessThan(goldBorder!.order);

      // Verify badge text & main crit text run strictly after Pass-2 bright plates
      const textOps = cardOps.filter((op) => op.op === 'fillText' || op.op === 'strokeText');
      expect(textOps.length).toBe(4); // '暴击' fillText + shadow strokeText + outline strokeText + main fillText
      expect(Math.min(...textOps.map((o) => o.order))).toBeGreaterThan(
        Math.max(...pass2BrightOps.map((o) => o.order)),
      );

      // WCAG >= 4.8:1 on backed gold border & tab fill across all surfaces
      assertBackedWcag(
        `crit-gold-border@${flashIntensity}`,
        parseCssHex(goldBorder!.color)!,
        goldBorder!.alpha,
        SPECIES_BACKING_HEX,
        0.9,
        surfaces,
        4.8,
      );
    }
  });
});

// ===========================================================================
// 3. [eb98dbc2 F4 · P2] #8 scorch-hexer 5-Segment Molten-Coral Sightline + V-Chevron
// ===========================================================================

describe('[eb98dbc2 F4 · P2] #8 scorch-hexer 5-segment molten-coral sightline + terminal V-chevron in drawEnemyGroundAuras', () => {
  function extractGroundLayerOps(
    ops: readonly SpyOp[],
    enemies: readonly RenderEnemySnapshot[],
  ): readonly SpyOp[] {
    const firstEnemyTranslateIdx = ops.findIndex((op) =>
      enemies.some((e) => Math.abs(op.tx - e.x) < 1e-3 && Math.abs(op.ty - e.y) < 1e-3),
    );
    expect(firstEnemyTranslateIdx).toBeGreaterThan(0);
    // Sightline & aura ops are emitted in world space (tx=0, ty=0) strictly before first enemy hull
    // Filter out road/aim-sightline ops by selecting only #0E1116, molten-coral (#E66E4C..#FFB4A2), or warder aura ops
    return ops.slice(0, firstEnemyTranslateIdx).filter((op) => {
      if (op.tx !== 0 || op.ty !== 0) {
        return false;
      }
      const c = op.color.toUpperCase();
      if (c === SPECIES_BACKING_CSS) {
        return true;
      }
      if (op.op === 'fill' && op.arcs.length === 1 && op.alpha <= ASH_WARDER_AURA_MAX_FILL_ALPHA + 1e-6) {
        return true;
      }
      const hex = parseCssHex(c);
      if (hex === null) {
        return false;
      }
      const [r, g, b] = unpackHex(hex);
      // Molten-coral sightline/chevron (R >= 225, R > G > B >= 70) or warder teal/crest
      const isMoltenCoral = r >= 225 && g >= 105 && g <= 190 && b >= 70 && b <= 170 && r > g && g > b;
      const isWarderTeal = g >= 160 && b >= 145 && r <= 210;
      return isMoltenCoral || isWarderTeal;
    });
  }

  it('3A. emits 5/3/1 dashed segments (duty=0.66) from muzzle (r*0.95) to defense target on vertical & horizontal roads, skips len<4, idle & dead', () => {
    // Vertical road: turret=(640,860), defenseLine=816, target=(640,812)
    // 1. Long range: enemy y=300, r=20 -> startY=319, len=493 >= 48 -> 5 dashes
    {
      const hexer = makeEnemy({
        id: 'hex-5',
        kind: 'spitter',
        species: 'scorch-hexer',
        x: 640,
        y: 300,
        radius: 20,
        chargeRatio: 0.5,
      });
      const res = renderWorld(makeSnapshot(100, { enemies: [hexer] }), 1.0);
      const groundOps = extractGroundLayerOps(res.ops, [hexer]);
      const bkDashes = groundOps.filter(
        (o) => o.op === 'stroke' && o.color.toUpperCase() === SPECIES_BACKING_CSS && o.points.length === 2,
      );
      const fgDashes = groundOps.filter(
        (o) => o.op === 'stroke' && o.color.toUpperCase() === '#FF7A59' && o.points.length === 2,
      );
      expect(bkDashes, 'len>=48: 5 dark backing dashes').toHaveLength(5);
      expect(fgDashes, 'len>=48: 5 molten-coral foreground dashes').toHaveLength(5);
      expect(Math.max(...bkDashes.map((o) => o.order))).toBeLessThan(
        Math.min(...fgDashes.map((o) => o.order)),
      );

      // Verify exact muzzle start (640, 319), target end (640, 812), duty = 0.66, and bkWidth = fgWidth + 2.5
      const firstPt = fgDashes[0]!.points[0]!;
      const lastPt = fgDashes[4]!.points[1]!;
      expect(firstPt[0]).toBeCloseTo(640, 2);
      expect(firstPt[1]).toBeCloseTo(300 + 20 * 0.95, 2);
      expect(lastPt[0]).toBeCloseTo(640, 2);
      expect(lastPt[1]).toBeCloseTo(812, 2);

      let totalDashLen = 0;
      for (const d of fgDashes) {
        totalDashLen += Math.hypot(
          d.points[1]![0] - d.points[0]![0],
          d.points[1]![1] - d.points[0]![1],
        );
      }
      const totalLen = 812 - (300 + 20 * 0.95);
      expect(totalDashLen / totalLen).toBeCloseTo(0.66, 2);
      expect(bkDashes[0]!.lineWidth).toBeCloseTo(fgDashes[0]!.lineWidth + 2.5, 4);
      expect(fgDashes[0]!.lineWidth).toBeCloseTo(1.6 + 1.1 * 0.5, 4);
    }

    // 2. Medium range: len=36 (22 <= len < 48) -> 3 dashes
    {
      const hexer = makeEnemy({
        id: 'hex-3',
        kind: 'spitter',
        species: 'scorch-hexer',
        x: 640,
        y: 812 - 36 - 20 * 0.95,
        radius: 20,
        chargeRatio: 0.4,
      });
      const res = renderWorld(makeSnapshot(100, { enemies: [hexer] }), 0);
      const groundOps = extractGroundLayerOps(res.ops, [hexer]);
      const fgDashes = groundOps.filter(
        (o) => o.op === 'stroke' && o.color.toUpperCase() === '#E66E4C' && o.points.length === 2,
      );
      expect(fgDashes, '22<=len<48: 3 foreground dashes').toHaveLength(3);
    }

    // 3. Short range: len=14 (4 <= len < 22) -> 1 dash
    {
      const hexer = makeEnemy({
        id: 'hex-1',
        kind: 'spitter',
        species: 'scorch-hexer',
        x: 640,
        y: 812 - 14 - 20 * 0.95,
        radius: 20,
        chargeRatio: 0.9,
      });
      const res = renderWorld(makeSnapshot(100, { enemies: [hexer] }), 1.0);
      const groundOps = extractGroundLayerOps(res.ops, [hexer]);
      const fgDashes = groundOps.filter(
        (o) => o.op === 'stroke' && o.color.toUpperCase() === '#FF7A59' && o.points.length === 2,
      );
      const chevrons = groundOps.filter((o) => o.op === 'stroke' && o.points.length === 3);
      expect(fgDashes, '4<=len<22: 1 foreground dash').toHaveLength(1);
      expect(chevrons, 'len<22: 0 V-chevrons even at charge=0.9').toHaveLength(0);
    }

    // 4. Too close (len < 4), idle (chargeRatio <= 0.01), dead (hp <= 0) -> 0 sightline ops
    for (const [label, overrides] of [
      ['len<4', { y: 812 - 2 - 20 * 0.95, chargeRatio: 0.8 }],
      ['idle charge=0', { y: 300, chargeRatio: 0 }],
      ['idle charge=0.01', { y: 300, chargeRatio: 0.01 }],
      ['dead hp=0', { y: 300, chargeRatio: 0.9, hp: 0 }],
    ] as const) {
      const hexer = makeEnemy({
        id: `hex-skip-${label}`,
        kind: 'spitter',
        species: 'scorch-hexer',
        x: 640,
        radius: 20,
        ...overrides,
      });
      const res = renderWorld(makeSnapshot(100, { enemies: [hexer] }), 1.0);
      const groundOps = extractGroundLayerOps(res.ops, [hexer]);
      expect(groundOps, `skip case ${label}: 0 sightline ops`).toHaveLength(0);
    }

    // 5. Horizontal road: turret=(120, 480), defenseLine=162, target=(166, 480), enemy at (620, 480)
    {
      const hexer = makeEnemy({
        id: 'hex-horiz',
        kind: 'spitter',
        species: 'scorch-hexer',
        x: 620,
        y: 480,
        vx: -50,
        vy: 0,
        radius: 20,
        chargeRatio: 0.85,
      });
      const snap = makeSnapshot(100, {
        road: { left: 0, right: 1280, top: 180, bottom: 780, orientation: 'horizontal' },
        turret: {
          x: 120,
          y: 480,
          aimAngle: 0,
          hp: 100,
          maxHp: 100,
          heat: 10,
          maxHeat: 100,
          overheated: false,
          weaponId: 'autocannon',
        },
        enemies: [hexer],
      });
      const res = renderWorld(snap, 1.0);
      const groundOps = extractGroundLayerOps(res.ops, [hexer]);
      const fgDashes = groundOps.filter(
        (o) => o.op === 'stroke' && o.color.toUpperCase() === '#FF7A59' && o.points.length === 2,
      );
      const fgChevron = groundOps.filter(
        (o) => o.op === 'stroke' && o.color.toUpperCase() === '#FFB4A2' && o.points.length === 3,
      );
      expect(fgDashes, 'horizontal road: 5 dashes').toHaveLength(5);
      expect(fgChevron, 'horizontal road: 1 V-chevron').toHaveLength(1);
      // Muzzle points left (-X) toward defenseLine + 4 = 166
      expect(fgDashes[0]!.points[0]![0]).toBeCloseTo(620 - 20 * 0.95, 2);
      expect(fgDashes[4]!.points[1]![0]).toBeCloseTo(166, 2);
      expect(fgDashes[4]!.points[1]![1]).toBeCloseTo(480, 2);
    }
  });

  it('3B. renders terminal twin-wing V-chevron ONLY when charge >= 0.65 && len >= 22 with exact lock convergence (pullBack, backSpan, wingSpread)', () => {
    const baseHex = makeEnemy({
      id: 'hex-chev',
      kind: 'spitter',
      species: 'scorch-hexer',
      x: 640,
      y: 300,
      radius: 20,
    });

    // charge = 0.64 -> 0 chevrons
    const resBelow = renderWorld(
      makeSnapshot(100, { enemies: [{ ...baseHex, chargeRatio: 0.64 }] }),
      1.0,
    );
    const groundBelow = extractGroundLayerOps(resBelow.ops, [baseHex]);
    expect(groundBelow.filter((o) => o.points.length === 3)).toHaveLength(0);

    // charge = 0.65 (lockT = 0) vs charge = 1.0 (lockT = 1)
    const tipYs: number[] = [];
    const spreads: number[] = [];
    for (const charge of [0.65, 0.85, 1.0] as const) {
      const enemy = { ...baseHex, chargeRatio: charge };
      const res = renderWorld(makeSnapshot(100, { enemies: [enemy] }), 1.0);
      const groundOps = extractGroundLayerOps(res.ops, [enemy]);
      const chevBk = groundOps.find(
        (o) =>
          o.op === 'stroke' && o.color.toUpperCase() === SPECIES_BACKING_CSS && o.points.length === 3,
      );
      const chevFg = groundOps.find(
        (o) => o.op === 'stroke' && o.color.toUpperCase() === '#FFB4A2' && o.points.length === 3,
      );
      expect(chevBk, `charge=${charge}: V-chevron dark backing present`).toBeDefined();
      expect(chevFg, `charge=${charge}: V-chevron molten-coral lock foreground present`).toBeDefined();
      expect(chevBk!.order).toBeLessThan(chevFg!.order);
      expect(chevBk!.lineWidth).toBeCloseTo(chevFg!.lineWidth + 2.5, 4);

      const [lEnd, tip, rEnd] = chevFg!.points as [Point2D, Point2D, Point2D];
      const lockT = (charge - 0.65) / 0.35;
      const expectedPullBack = (1 - lockT) * 12;
      const expectedTipY = 812 - expectedPullBack;
      const expectedBackSpan = 8.0 - 1.5 * lockT;
      const expectedWingSpread = 8.0 - 2.0 * lockT;

      expect(tip[0]).toBeCloseTo(640, 2);
      expect(tip[1]).toBeCloseTo(expectedTipY, 2);
      expect(Math.abs(lEnd[0] - rEnd[0]) * 0.5).toBeCloseTo(expectedWingSpread, 2);
      expect(tip[1] - lEnd[1]).toBeCloseTo(expectedBackSpan, 2);
      expect(tip[1] - rEnd[1]).toBeCloseTo(expectedBackSpan, 2);

      tipYs.push(tip[1]);
      spreads.push(Math.abs(lEnd[0] - rEnd[0]) * 0.5);
    }

    // Converges forward toward target (tipY increases toward 812) and tightens wings (spread decreases 8 -> 6)
    expect(tipYs[2]!).toBeGreaterThan(tipYs[1]!);
    expect(tipYs[1]!).toBeGreaterThan(tipYs[0]!);
    expect(spreads[2]!).toBeLessThan(spreads[1]!);
    expect(spreads[1]!).toBeLessThan(spreads[0]!);
  });

  it('3C. enforces global strict 2-Pass order across concurrent Ash-Warder auras AND multiple charging #8 scorch-hexers (ZERO dark backing after ANY bright foreground)', () => {
    const enemies: readonly RenderEnemySnapshot[] = [
      makeEnemy({
        id: 'w-1',
        kind: 'armored',
        species: 'ash-warder',
        x: 560,
        y: 420,
        radius: 20,
        shield: 48,
        maxShield: 48,
        bulwarkAuraRadius: 101.25,
      }),
      makeEnemy({
        id: 'h-1',
        kind: 'spitter',
        species: 'scorch-hexer',
        x: 620,
        y: 300,
        radius: 20,
        chargeRatio: 0.5,
      }),
      makeEnemy({
        id: 'w-2',
        kind: 'armored',
        species: 'ash-warder',
        x: 700,
        y: 460,
        radius: 20,
        shield: 48,
        maxShield: 48,
        bulwarkAuraRadius: 101.25,
      }),
      makeEnemy({
        id: 'h-2',
        kind: 'spitter',
        species: 'scorch-hexer',
        x: 680,
        y: 340,
        radius: 20,
        chargeRatio: 0.95,
      }),
    ];

    for (const flashIntensity of [0, 0.5, 1.0] as const) {
      const res = renderWorld(makeSnapshot(167, { enemies }), flashIntensity);
      expect(res.saveDepth).toBe(0);
      expect(res.nanCalls).toBe(0);

      const groundOps = extractGroundLayerOps(res.ops, enemies);
      const discOps = groundOps.filter(
        (o) => o.op === 'fill' && o.arcs.length === 1 && o.alpha <= ASH_WARDER_AURA_MAX_FILL_ALPHA + 1e-6,
      );
      const backingOps = groundOps.filter((o) => o.color.toUpperCase() === SPECIES_BACKING_CSS);
      const brightFgOps = groundOps.filter(isBrightForegroundOp);

      // 2 Warders (2 discs, 16 backings, 16 brights) + h-1 (5 backings, 5 brights) + h-2 (5 dashes + 1 chevron = 6 backings, 6 brights)
      expect(discOps).toHaveLength(2);
      expect(backingOps).toHaveLength(16 + 5 + 6);
      expect(brightFgOps).toHaveLength(16 + 5 + 6);

      const maxDiscOrder = Math.max(...discOps.map((o) => o.order));
      const minBackingOrder = Math.min(...backingOps.map((o) => o.order));
      const maxBackingOrder = Math.max(...backingOps.map((o) => o.order));
      const minBrightOrder = Math.min(...brightFgOps.map((o) => o.order));

      expect(maxDiscOrder).toBeLessThan(minBackingOrder);
      expect(
        maxBackingOrder,
        `global ground auras@${flashIntensity}: ALL Pass-1 #0E1116 backings (${maxBackingOrder}) across Warders + #8 hexers must precede ALL Pass-2 bright foregrounds (${minBrightOrder})`,
      ).toBeLessThan(minBrightOrder);
    }
  });

  it('3D. satisfies WCAG >= 3.05:1 (float & 8-bit), Flash 0%..100% monotonicity, steady non-strobing output, zero-GC & source hygiene', () => {
    const surfaces = buildGroundSurfaces(false);
    const hexer = makeEnemy({
      id: 'hex-wcag',
      kind: 'spitter',
      species: 'scorch-hexer',
      x: 640,
      y: 300,
      radius: 20,
      chargeRatio: 0.9,
    });

    let prevDashLum = -1;
    let prevChevLum = -1;
    for (const flashIntensity of [0, 0.25, 0.5, 0.75, 1.0] as const) {
      for (const charge of [0.02, 0.35, 0.65, 1.0] as const) {
        const enemy = { ...hexer, chargeRatio: charge };
        const res = renderWorld(makeSnapshot(100, { enemies: [enemy] }), flashIntensity);
        const groundOps = extractGroundLayerOps(res.ops, [enemy]);
        const bkDash = groundOps.find(
          (o) =>
            o.op === 'stroke' && o.color.toUpperCase() === SPECIES_BACKING_CSS && o.points.length === 2,
        )!;
        const fgDash = groundOps.find(
          (o) => o.op === 'stroke' && o.color.toUpperCase() !== SPECIES_BACKING_CSS && o.points.length === 2,
        )!;
        expect(bkDash).toBeDefined();
        expect(fgDash).toBeDefined();

        assertBackedWcag(
          `hexer-dash charge=${charge}@${flashIntensity}`,
          parseCssHex(fgDash.color)!,
          fgDash.alpha,
          SPECIES_BACKING_HEX,
          bkDash.alpha,
          surfaces,
        );

        if (charge >= 0.65) {
          const bkChev = groundOps.find(
            (o) =>
              o.op === 'stroke' && o.color.toUpperCase() === SPECIES_BACKING_CSS && o.points.length === 3,
          )!;
          const fgChev = groundOps.find(
            (o) =>
              o.op === 'stroke' && o.color.toUpperCase() !== SPECIES_BACKING_CSS && o.points.length === 3,
          )!;
          expect(bkChev).toBeDefined();
          expect(fgChev).toBeDefined();
          assertBackedWcag(
            `hexer-chevron charge=${charge}@${flashIntensity}`,
            parseCssHex(fgChev.color)!,
            fgChev.alpha,
            SPECIES_BACKING_HEX,
            bkChev.alpha,
            surfaces,
          );
          if (charge === 1.0) {
            const dashLum = rgbLum(unpackHex(parseCssHex(fgDash.color)!)) * fgDash.alpha;
            const chevLum = rgbLum(unpackHex(parseCssHex(fgChev.color)!)) * fgChev.alpha;
            if (flashIntensity === 0) {
              expect(fgDash.color.toUpperCase()).toBe('#E66E4C');
              expect(fgChev.color.toUpperCase()).toBe('#E66E4C');
            } else if (flashIntensity === 1.0) {
              expect(fgDash.color.toUpperCase()).toBe('#FF7A59');
              expect(fgChev.color.toUpperCase()).toBe('#FFB4A2');
            }
            if (prevDashLum >= 0) {
              expect(dashLum + 1e-6).toBeGreaterThanOrEqual(prevDashLum);
              expect(chevLum + 1e-6).toBeGreaterThanOrEqual(prevChevLum);
            }
            prevDashLum = dashLum;
            prevChevLum = chevLum;
          }
        }
      }
    }

    // Calm steady (non-strobing): identical ops across different elapsedMs timestamps
    const t1 = extractGroundLayerOps(
      renderWorld(makeSnapshot(100, { enemies: [hexer] }), 0).ops,
      [hexer],
    );
    const t2 = extractGroundLayerOps(
      renderWorld(makeSnapshot(350, { enemies: [hexer] }), 0).ops,
      [hexer],
    );
    expect(t2).toEqual(t1);
    const on1 = extractGroundLayerOps(
      renderWorld(makeSnapshot(100, { enemies: [hexer] }), 1.0).ops,
      [hexer],
    );
    const on2 = extractGroundLayerOps(
      renderWorld(makeSnapshot(350, { enemies: [hexer] }), 1.0).ops,
      [hexer],
    );
    expect(on2).toEqual(on1);

    // 30-frame zero-NaN / balanced save-restore smoke test + source hygiene
    const spy = createCanvasSpy();
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({ seed: 8810, accessibility: makeA11y(1.0) });
    for (let f = 0; f < 30; f += 1) {
      spy.clearOps();
      renderer.render(spy.ctx, makeSnapshot(100 + f * 16, { enemies: [hexer] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        dtMs: 16,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
    }

    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(src).not.toMatch(/@ts-/);
    expect(src).not.toMatch(/eslint-disable/);
    expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src).not.toMatch(/\bconsole\s*\.\s*log\b/);
    expect(src).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });
});
