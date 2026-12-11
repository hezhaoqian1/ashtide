import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
  EnemyArchetype,
  RenderEnemySnapshot,
  RenderRoadBounds,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';

// ---------------------------------------------------------------------------
// Exact Float & 8-Bit sRGB WCAG 1.4.11 Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const SPECIES_BACKING_CSS = PALETTE.damageNumber.stroke.toUpperCase(); // #0E1116
const BASE_RIM_BACKING_CSS = '#0D1015';
const BASE_RIM_BACKING_HEX = 0x0d1015;
const SPECIES_BACKING_ALPHA = 0.88;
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

function buildAllGroundSurfaces(): readonly AuditSurface[] {
  const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
  const slate4e = unpackHex(0x4e5460);
  let wf = slate4e;
  let w8 = slate4e;
  for (let i = 0; i < 2; i += 1) {
    wf = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, wf);
    w8 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, w8);
  }
  return [
    { label: '#25282d (asphalt)', f: unpackHex(0x25282d), b8: unpackHex(0x25282d) },
    { label: '#3d424a (curb)', f: unpackHex(0x3d424a), b8: unpackHex(0x3d424a) },
    { label: '#6c6658 (marking)', f: unpackHex(0x6c6658), b8: unpackHex(0x6c6658) },
    { label: '#4e5460+2xWarderON', f: wf, b8: w8 },
    { label: '#bc8025 (scorch)', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
    { label: '#fffdf7 (white)', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
  ];
}

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy (Shapes + Text + maxWidth + Font + Transform + Order)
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
  readonly textX?: number;
  readonly textY?: number;
  readonly maxWidth?: number;
  readonly font: string;
  readonly textAlign: string;
  readonly textBaseline: string;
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
} {
  const ops: SpyOp[] = [];
  const transforms: TransformCall[] = [];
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
      curPts.push([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
    },
    clip(): void {},
    setLineDash(): void {},
    fill(): void {
      ops.push({
        order: seq++,
        op: 'fill',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: curPts.slice(),
        arcs: curArcs.slice(),
        font: st.font,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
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
        font: st.font,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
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
        font: st.font,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    fillText(text: string, x: number, y: number, maxWidth?: number): void {
      checkFinite(x, y);
      if (maxWidth !== undefined) {
        checkFinite(maxWidth);
      }
      ops.push({
        order: seq++,
        op: 'fillText',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [[x, y]],
        arcs: [],
        text,
        textX: x,
        textY: y,
        maxWidth,
        font: st.font,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    strokeText(text: string, x: number, y: number, maxWidth?: number): void {
      checkFinite(x, y);
      if (maxWidth !== undefined) {
        checkFinite(maxWidth);
      }
      ops.push({
        order: seq++,
        op: 'strokeText',
        color: st.strokeStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [[x, y]],
        arcs: [],
        text,
        textX: x,
        textY: y,
        maxWidth,
        font: st.font,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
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
    transforms,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
  };
}

// ---------------------------------------------------------------------------
// Text & Bounding Box Geometry Helpers for HUD Layout Verification
// ---------------------------------------------------------------------------

interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function parseFontPx(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m ? Number(m[1]) : 12;
}

function estimateNaturalTextWidth(text: string, px: number): number {
  let w = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 32) {
      w += px * 0.32;
    } else if (code > 0x2e80) {
      w += px * 1.0;
    } else {
      w += px * 0.62;
    }
  }
  return w;
}

function computeTextBox(op: SpyOp, useMaxWidthCeiling = false): RectBox {
  const px = parseFontPx(op.font);
  const text = op.text ?? '';
  const x = op.textX ?? 0;
  const y = op.textY ?? 0;
  const naturalW = estimateNaturalTextWidth(text, px);
  const w = useMaxWidthCeiling
    ? op.maxWidth !== undefined
      ? op.maxWidth
      : naturalW
    : op.maxWidth !== undefined
      ? Math.min(naturalW, op.maxWidth)
      : naturalW;
  const left = op.textAlign === 'right' ? x - w : op.textAlign === 'center' ? x - w * 0.5 : x;
  const right = left + w;
  const top = op.textBaseline === 'top' ? y : y - px;
  const bottom = top + px;
  return { left, top, right, bottom };
}

function boxesOverlap(a: RectBox, b: RectBox, eps = 1e-4): boolean {
  return (
    a.left < b.right - eps &&
    a.right > b.left + eps &&
    a.top < b.bottom - eps &&
    a.bottom > b.top + eps
  );
}

function pathBounds(pts: readonly Point2D[]): RectBox {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < pts.length; i += 1) {
    const [x, y] = pts[i]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { left: minX, top: minY, right: maxX, bottom: maxY };
}

// ---------------------------------------------------------------------------
// Snapshot & Accessibility Builders
// ---------------------------------------------------------------------------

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

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'r90-e1',
    kind: 'crawler',
    x: 640,
    y: 340,
    vx: 0,
    vy: 60,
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

function makeSnapshot(overrides: Partial<RenderWorldSnapshot> = {}): RenderWorldSnapshot {
  return {
    tick: 12,
    elapsedMs: 200,
    width: 1280,
    height: 720,
    road: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    phase: 'combat',
    tide: 12,
    totalTides: 20,
    tideProgress: 0.6,
    kills: 1250,
    turret: {
      x: 640,
      y: 650,
      aimAngle: -Math.PI / 2,
      hp: 80,
      maxHp: 100,
      heat: 55,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// R90 CanvasRenderer Audit Suite (R90-F1, R90-F7, R90-F11)
// ---------------------------------------------------------------------------

describe('R90 CanvasRenderer P1 Fixes (R90-F1, R90-F7, R90-F11)', () => {
  // =========================================================================
  // 1. R90-F1 [P1] — reducedMotion: true must suppress ALL screen shake
  // =========================================================================
  it('1. [R90-F1 · P1] suppresses ALL camera screen shake (both pipeline.screenShake impulses and options.shakeOverride) when reducedMotion === true, while preserving normal shake when reducedMotion is false/omitted', () => {
    const enemy = makeEnemy({ id: 'shake-target', kind: 'crawler', x: 640, y: 340, radius: 18 });

    // 1A. Active pipeline.screenShake trauma with shakeEnabled=true, shakeIntensity=1.0
    for (const phase of ['combat', 'boss_intro'] as const) {
      const pipe = new FeedbackPipeline({
        seed: 9001,
        accessibility: makeA11y(1.0, true, 1.0),
      });
      pipe.screenShake.addTrauma(0.95, 1, -0.5, true);
      const sampleCheck = pipe.screenShake.sample(pipe.accessibility);
      expect(
        Math.abs(sampleCheck.offsetX) + Math.abs(sampleCheck.offsetY) + Math.abs(sampleCheck.rotationRad),
        'precondition: active trauma must produce non-zero shake sample',
      ).toBeGreaterThan(0.5);

      const snapshot = makeSnapshot({ phase, enemies: [enemy] });

      // reducedMotion: true -> ZERO camera-level shake translate/rotate at camera stack depth 2
      const spyReduced = createCanvasSpy();
      new CanvasRenderer().render(spyReduced.ctx, snapshot, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        reducedMotion: true,
      });
      expect(spyReduced.getSaveDepth()).toBe(0);
      expect(spyReduced.getNanCalls()).toBe(0);

      // Baseline with explicit zero shakeOverride and reducedMotion: true must match identically
      const spyZero = createCanvasSpy();
      new CanvasRenderer().render(spyZero.ctx, snapshot, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        reducedMotion: true,
        shakeOverride: { offsetX: 0, offsetY: 0, rotationRad: 0 },
      });
      expect(spyReduced.ops).toEqual(spyZero.ops);

      // Enemy shell fill must stay at exact unshifted world coordinates (640, 340)
      const reducedEnemyFills = spyReduced.ops.filter(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === PALETTE.enemies.crawler.shell.toUpperCase(),
      );
      expect(reducedEnemyFills.length).toBeGreaterThanOrEqual(1);
      expect(reducedEnemyFills[0]!.tx).toBeCloseTo(enemy.x, 5);
      expect(reducedEnemyFills[0]!.ty).toBeCloseTo(enemy.y, 5);

      // Control: reducedMotion: false MUST apply non-zero camera shake
      const spyNormal = createCanvasSpy();
      new CanvasRenderer().render(spyNormal.ctx, snapshot, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        reducedMotion: false,
      });
      const normalEnemyFill = spyNormal.ops.find(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === PALETTE.enemies.crawler.shell.toUpperCase(),
      );
      expect(normalEnemyFill).toBeDefined();
      expect(
        Math.hypot(normalEnemyFill!.tx - enemy.x, normalEnemyFill!.ty - enemy.y),
        `${phase} with reducedMotion=false must preserve active screenShake`,
      ).toBeGreaterThan(0.25);
    }

    // 1B. Explicit non-zero options.shakeOverride MUST ALSO be suppressed when reducedMotion === true
    {
      const pipe = new FeedbackPipeline({
        seed: 9002,
        accessibility: makeA11y(1.0, false, 0),
      });
      const snapshot = makeSnapshot({ enemies: [enemy] });
      const override = { offsetX: 14.5, offsetY: -9.25, rotationRad: 0.04 };

      const spyRmOverride = createCanvasSpy();
      new CanvasRenderer().render(spyRmOverride.ctx, snapshot, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        reducedMotion: true,
        shakeOverride: override,
      });
      expect(spyRmOverride.getSaveDepth()).toBe(0);
      expect(spyRmOverride.getNanCalls()).toBe(0);

      // Zero camera-level transforms at depth 2
      const cameraTransforms = spyRmOverride.transforms.filter((t) => t.depth === 2);
      expect(cameraTransforms).toHaveLength(0);

      const rmEnemyFill = spyRmOverride.ops.find(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === PALETTE.enemies.crawler.shell.toUpperCase(),
      );
      expect(rmEnemyFill!.tx).toBeCloseTo(enemy.x, 5);
      expect(rmEnemyFill!.ty).toBeCloseTo(enemy.y, 5);

      // Control: omitted reducedMotion applies options.shakeOverride normally
      const spyDefaultOverride = createCanvasSpy();
      new CanvasRenderer().render(spyDefaultOverride.ctx, snapshot, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        shakeOverride: override,
      });
      const camRot = spyDefaultOverride.transforms.find(
        (t) => t.depth === 2 && t.kind === 'rotate',
      );
      expect(camRot, 'default reducedMotion=false must apply shakeOverride rotation').toBeDefined();
      expect(camRot!.rad).toBeCloseTo(override.rotationRad, 6);
    }
  });

  // =========================================================================
  // 2. R90-F7 [P1] — drawMinimalHud narrow shoulder layout & horizontal hitstop
  // =========================================================================
  it('2A. [R90-F7 · P1] prevents right-panel narrow-shoulder overflow and kills-text / progress-bar collision across all widths [96..232] while keeping 3 stroked bar troughs', () => {
    const pad = 16;
    const rightWidths = [96, 108, 124, 148, 163, 164, 180, 184, 200, 232] as const;

    for (const targetW of rightWidths) {
      for (const kills of [12, 1250] as const) {
        const width = 1280;
        const roadRight = width - pad - 8 - targetW;
        const road: RenderRoadBounds = {
          left: pad + 8 + targetW,
          right: roadRight,
          top: 0,
          bottom: 720,
          orientation: 'vertical',
        };
        const pipe = new FeedbackPipeline({ seed: 9010, accessibility: makeA11y(1.0) });
        const spy = createCanvasSpy();
        new CanvasRenderer().render(
          spy.ctx,
          makeSnapshot({ width, height: 720, road, tide: 12, totalTides: 20, kills, tideProgress: 0.65 }),
          pipe,
          { showAimReticle: false, showMinimalHud: true },
        );
        expect(spy.getSaveDepth()).toBe(0);
        expect(spy.getNanCalls()).toBe(0);

        const rx = width - pad - targetW;
        const panelBox: RectBox = { left: rx, top: pad, right: rx + targetW, bottom: pad + 68 };

        // 3 bar trough strokes (HP, Heat, Tide progress) with panelBorder lineWidth=1
        const troughStrokes = spy.ops.filter(
          (op) =>
            op.op === 'stroke' &&
            op.color === PALETTE.hud.panelBorder &&
            Math.abs(op.lineWidth - 1) < 1e-5,
        );
        expect(troughStrokes, `rightW=${targetW} kills=${kills}: 3 bar trough strokes`).toHaveLength(3);

        // Locate right-panel tide text, kills text, and tide progress bar trough
        const tideOp = spy.ops.find(
          (op) => op.op === 'fillText' && op.text !== undefined && op.text.includes('潮'),
        );
        const killsOp = spy.ops.find(
          (op) => op.op === 'fillText' && op.text !== undefined && op.text.includes('击破'),
        );
        const progTroughOp = troughStrokes.find((op) => {
          const b = pathBounds(op.points);
          return b.left >= rx - 1;
        });

        expect(tideOp, `rightW=${targetW}: tide text`).toBeDefined();
        expect(killsOp, `rightW=${targetW}: kills text`).toBeDefined();
        expect(progTroughOp, `rightW=${targetW}: tide progress trough`).toBeDefined();

        // Both texts MUST specify finite positive maxWidth
        expect(tideOp!.maxWidth, `rightW=${targetW}: tide maxWidth`).toBeDefined();
        expect(tideOp!.maxWidth!).toBeGreaterThan(0);
        expect(killsOp!.maxWidth, `rightW=${targetW}: kills maxWidth`).toBeDefined();
        expect(killsOp!.maxWidth!).toBeGreaterThan(0);

        const tideBox = computeTextBox(tideOp!, true);
        const killsBox = computeTextBox(killsOp!, true);
        const progBox = pathBounds(progTroughOp!.points);

        // Strictly contained inside right panel [rx, rx + targetW] x [pad, pad + 68]
        for (const [label, box] of [
          ['tide', tideBox],
          ['kills', killsBox],
          ['progBar', progBox],
        ] as const) {
          expect(box.left, `rightW=${targetW} ${label}.left >= panel.left`).toBeGreaterThanOrEqual(panelBox.left);
          expect(box.right, `rightW=${targetW} ${label}.right <= panel.right`).toBeLessThanOrEqual(panelBox.right);
          expect(box.top, `rightW=${targetW} ${label}.top >= panel.top`).toBeGreaterThanOrEqual(panelBox.top);
          expect(box.bottom, `rightW=${targetW} ${label}.bottom <= panel.bottom`).toBeLessThanOrEqual(panelBox.bottom);
        }

        // Pairwise non-overlapping (even at worst-case maxWidth ceiling!)
        expect(boxesOverlap(tideBox, killsBox), `rightW=${targetW}: tide vs kills overlap`).toBe(false);
        expect(boxesOverlap(tideBox, progBox), `rightW=${targetW}: tide vs progBar overlap`).toBe(false);
        expect(boxesOverlap(killsBox, progBox), `rightW=${targetW}: kills vs progBar overlap`).toBe(false);

        if (targetW >= 164) {
          // Wide 2-row mode: kills sits to the left of progBar with >= 6px horizontal gap
          expect(progBox.left - killsBox.right, `rightW=${targetW}: >= 6px gap between kills and progBar`).toBeGreaterThanOrEqual(6 - 1e-4);
        } else {
          // Compact 3-row mode: strict vertical stacking tide -> kills -> progBar
          expect(killsBox.top, `rightW=${targetW}: kills below tide`).toBeGreaterThan(tideBox.bottom);
          expect(progBox.top, `rightW=${targetW}: progBar below kills`).toBeGreaterThan(killsBox.bottom);
        }
      }
    }
  });

  it('2B. [R90-F7 · P1] keeps left-panel labels, bars, and overheated badge strictly inside narrow panels [96..232] with zero overlap', () => {
    const pad = 16;
    const leftWidths = [96, 104, 112, 119, 120, 160, 232] as const;

    for (const leftW of leftWidths) {
      const road: RenderRoadBounds = {
        left: pad + 8 + leftW,
        right: 1000,
        top: 0,
        bottom: 720,
        orientation: 'vertical',
      };
      const pipe = new FeedbackPipeline({ seed: 9011, accessibility: makeA11y(1.0) });
      const spy = createCanvasSpy();
      new CanvasRenderer().render(
        spy.ctx,
        makeSnapshot({
          road,
          turret: {
            x: 640,
            y: 650,
            aimAngle: -Math.PI / 2,
            hp: 25,
            maxHp: 100,
            heat: 100,
            maxHeat: 100,
            overheated: true,
            weaponId: 'autocannon',
          },
        }),
        pipe,
        { showAimReticle: false, showMinimalHud: true },
      );
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);

      const panelBox: RectBox = { left: pad, top: pad, right: pad + leftW, bottom: pad + 68 };
      const hpLabel = spy.ops.find((op) => op.op === 'fillText' && op.text === '耐久');
      const heatLabel = spy.ops.find((op) => op.op === 'fillText' && op.text === '热量');
      const overheatLabel = spy.ops.find((op) => op.op === 'fillText' && op.text === '过热锁定');
      const overheatBadgeFill = spy.ops.find(
        (op) => op.op === 'fill' && op.color === PALETTE.damageNumber.critPlateBg,
      );
      const leftBarTroughs = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color === PALETTE.hud.panelBorder &&
          Math.abs(op.lineWidth - 1) < 1e-5 &&
          pathBounds(op.points).right <= pad + leftW + 1,
      );

      expect(hpLabel).toBeDefined();
      expect(heatLabel).toBeDefined();
      expect(overheatLabel).toBeDefined();
      expect(overheatBadgeFill).toBeDefined();
      expect(leftBarTroughs).toHaveLength(2);

      // All left-panel texts carry explicit positive maxWidth
      expect(hpLabel!.maxWidth).toBeDefined();
      expect(hpLabel!.maxWidth!).toBeGreaterThan(0);
      expect(heatLabel!.maxWidth).toBeDefined();
      expect(heatLabel!.maxWidth!).toBeGreaterThan(0);
      expect(overheatLabel!.maxWidth).toBeDefined();
      expect(overheatLabel!.maxWidth!).toBeGreaterThan(0);

      const hpLblBox = computeTextBox(hpLabel!, true);
      const heatLblBox = computeTextBox(heatLabel!, true);
      const overheatLblBox = computeTextBox(overheatLabel!, true);
      const overheatBadgeBox = pathBounds(overheatBadgeFill!.points);
      const hpBarBox = pathBounds(leftBarTroughs[0]!.points);
      const heatBarBox = pathBounds(leftBarTroughs[1]!.points);

      // Labels never overlap barX = pad + 40
      expect(hpLblBox.right, `leftW=${leftW}: 耐久 clears HP bar`).toBeLessThan(hpBarBox.left);
      expect(heatLblBox.right, `leftW=${leftW}: 热量 clears Heat bar`).toBeLessThan(heatBarBox.left);

      // Bars strictly inside [pad, pad + leftW - 10]
      expect(hpBarBox.right).toBeLessThanOrEqual(pad + leftW - 10 + 1e-4);
      expect(heatBarBox.right).toBeLessThanOrEqual(pad + leftW - 10 + 1e-4);

      // Overheat badge & text strictly inside left panel
      expect(overheatBadgeBox.left).toBeGreaterThanOrEqual(panelBox.left);
      expect(overheatBadgeBox.right).toBeLessThanOrEqual(panelBox.right);
      expect(overheatBadgeBox.bottom).toBeLessThanOrEqual(panelBox.bottom);
      expect(overheatLblBox.left).toBeGreaterThanOrEqual(overheatBadgeBox.left);
      expect(overheatLblBox.right).toBeLessThanOrEqual(overheatBadgeBox.right);
    }
  });

  it('2C. [R90-F7 · P1] keeps horizontal 顿帧 XXms strictly above road.top (inside right panel with zero overlap when road.top < pad + 92; below panel when road.top >= pad + 92)', () => {
    const pad = 16;

    // Cases across tight top margin (92..107 -> inline inside right panel) and generous margin (108..140 -> below panel),
    // and across wide (rightW >= 184), medium (164 <= rightW < 184), and compact (96 <= rightW < 164) widths.
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly width: number;
      readonly roadTop: number;
      readonly expectInline: boolean;
    }> = [
      { label: 'horizontal wide tight roadTop=92', width: 1280, roadTop: 92, expectInline: true },
      { label: 'horizontal wide tight roadTop=96', width: 1280, roadTop: 96, expectInline: true },
      { label: 'horizontal wide tight roadTop=107', width: 1280, roadTop: 107, expectInline: true },
      { label: 'horizontal medium tight roadTop=96', width: 396, roadTop: 96, expectInline: true },
      { label: 'horizontal compact tight roadTop=92', width: 280, roadTop: 92, expectInline: true },
      { label: 'horizontal compact tight roadTop=104', width: 280, roadTop: 104, expectInline: true },
      { label: 'horizontal wide generous roadTop=108', width: 1280, roadTop: 108, expectInline: false },
      { label: 'horizontal wide generous roadTop=140', width: 1280, roadTop: 140, expectInline: false },
      { label: 'horizontal compact generous roadTop=112', width: 280, roadTop: 112, expectInline: false },
    ];

    for (const tc of cases) {
      const pipe = new FeedbackPipeline({ seed: 9012, accessibility: makeA11y(1.0) });
      expect(pipe.hitstop.trigger('boss_kill', 65)).toBe(true);
      expect(pipe.hitstop.isFrozen).toBe(true);

      const road: RenderRoadBounds = {
        left: 0,
        right: tc.width,
        top: tc.roadTop,
        bottom: 580,
        orientation: 'horizontal',
      };
      const spy = createCanvasSpy();
      new CanvasRenderer().render(
        spy.ctx,
        makeSnapshot({ width: tc.width, height: 720, road, tide: 14, totalTides: 20, kills: 999 }),
        pipe,
        { showAimReticle: false, showMinimalHud: true },
      );
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);

      const rightW = Math.min(228, Math.floor((tc.width - pad * 2 - 16) / 2));
      const rx = tc.width - pad - rightW;
      const panelBox: RectBox = { left: rx, top: pad, right: rx + rightW, bottom: pad + 68 };

      const hitstopOp = spy.ops.find(
        (op) => op.op === 'fillText' && op.text !== undefined && op.text.includes('顿帧'),
      );
      const tideOp = spy.ops.find(
        (op) => op.op === 'fillText' && op.text !== undefined && op.text.includes('潮'),
      );
      const killsOp = spy.ops.find(
        (op) => op.op === 'fillText' && op.text !== undefined && op.text.includes('击破'),
      );
      const progTroughOp = spy.ops.find(
        (op) =>
          op.op === 'stroke' &&
          op.color === PALETTE.hud.panelBorder &&
          Math.abs(op.lineWidth - 1) < 1e-5 &&
          pathBounds(op.points).left >= rx - 1,
      );

      expect(hitstopOp, `${tc.label}: 顿帧 readout must render`).toBeDefined();
      expect(hitstopOp!.maxWidth, `${tc.label}: 顿帧 maxWidth`).toBeDefined();
      expect(tideOp).toBeDefined();
      expect(killsOp).toBeDefined();
      expect(progTroughOp).toBeDefined();

      const hitstopBox = computeTextBox(hitstopOp!, true);
      const tideBox = computeTextBox(tideOp!, true);
      const killsBox = computeTextBox(killsOp!, true);
      const progBox = pathBounds(progTroughOp!.points);

      // CRITICAL: 顿帧 NEVER bleeds into horizontal highway [road.top, road.bottom]
      expect(
        hitstopBox.bottom,
        `${tc.label}: hitstop bottom (${hitstopBox.bottom}) must stay strictly above road.top (${tc.roadTop})`,
      ).toBeLessThanOrEqual(tc.roadTop - 4 + 1e-4);

      if (tc.expectInline) {
        // Strictly inside right panel [rx, rx + rightW] x [pad, pad + 68]
        expect(hitstopBox.left, `${tc.label}: inline left >= rx`).toBeGreaterThanOrEqual(panelBox.left);
        expect(hitstopBox.right, `${tc.label}: inline right <= rx+rightW`).toBeLessThanOrEqual(panelBox.right);
        expect(hitstopBox.top, `${tc.label}: inline top >= pad`).toBeGreaterThanOrEqual(panelBox.top);
        expect(hitstopBox.bottom, `${tc.label}: inline bottom <= pad+68`).toBeLessThanOrEqual(panelBox.bottom);

        // Zero overlap with tide, kills, or progress bar (even at worst-case maxWidth!)
        expect(boxesOverlap(hitstopBox, tideBox), `${tc.label}: hitstop vs tide`).toBe(false);
        expect(boxesOverlap(hitstopBox, killsBox), `${tc.label}: hitstop vs kills`).toBe(false);
        expect(boxesOverlap(hitstopBox, progBox), `${tc.label}: hitstop vs progBar`).toBe(false);
        expect(boxesOverlap(tideBox, killsBox), `${tc.label}: tide vs kills`).toBe(false);
        expect(boxesOverlap(killsBox, progBox), `${tc.label}: kills vs progBar`).toBe(false);
      } else {
        // Below panel at y = pad + 74
        expect(hitstopOp!.textY).toBeCloseTo(pad + 74, 4);
      }
    }
  });

  // =========================================================================
  // 3. R90-F11 [P1] — Base 6 outer rim dark backing & nonFlashCue 2-Pass order
  // =========================================================================
  it('3A. [R90-F11 Part A · P1] backs ALL 6 base enemy outer rims (crawler/rusher/armored/splitter/spitter/boss) with #0D1015 @ 0.88 Pass-1 stroke achieving float & 8-bit WCAG CR >= 3.05:1 over all surfaces', () => {
    const surfaces = buildAllGroundSurfaces();
    const archetypes: readonly EnemyArchetype[] = [
      'crawler',
      'rusher',
      'armored',
      'splitter',
      'spitter',
      'boss',
    ];
    const bkRgb = unpackHex(BASE_RIM_BACKING_HEX);

    for (const flashIntensity of [0, 1.0] as const) {
      for (const kind of archetypes) {
        const isBoss = kind === 'boss';
        const r = isBoss ? 36 : 18;
        const enemy = makeEnemy({
          id: `base-${kind}-${flashIntensity}`,
          kind,
          radius: r,
          isBoss,
          vx: 0,
          vy: 0,
        });
        const pipe = new FeedbackPipeline({
          seed: 9020,
          accessibility: makeA11y(flashIntensity),
        });
        const spy = createCanvasSpy();
        new CanvasRenderer().render(spy.ctx, makeSnapshot({ enemies: [enemy] }), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
          showEnemyBars: false,
        });
        expect(spy.getSaveDepth()).toBe(0);
        expect(spy.getNanCalls()).toBe(0);

        const pal = PALETTE.enemies[kind];
        const enemyOps = spy.ops.filter(
          (op) => Math.abs(op.tx - enemy.x) < 1e-3 && Math.abs(op.ty - enemy.y) < 1e-3,
        );

        const shellFill = enemyOps.find(
          (op) => op.op === 'fill' && op.color.toUpperCase() === pal.shell.toUpperCase(),
        );
        expect(shellFill, `${kind}@${flashIntensity}: shell fill`).toBeDefined();

        const expectedRimLw = isBoss ? 2.6 : 1.9;
        const expectedBkLw = isBoss ? 4.6 : 3.8;

        const rimStroke = enemyOps.find(
          (op) =>
            op.op === 'stroke' &&
            op.order > shellFill!.order &&
            op.color.toUpperCase() === pal.rim.toUpperCase() &&
            Math.abs(op.lineWidth - expectedRimLw) < 1e-4 &&
            op.points.length === shellFill!.points.length,
        );
        expect(rimStroke, `${kind}@${flashIntensity}: outer palette.rim stroke`).toBeDefined();

        const rimBacking = enemyOps.find(
          (op) =>
            op.op === 'stroke' &&
            op.order > shellFill!.order &&
            op.order < rimStroke!.order &&
            op.color.toUpperCase() === BASE_RIM_BACKING_CSS &&
            Math.abs(op.alpha - SPECIES_BACKING_ALPHA) < 1e-4 &&
            Math.abs(op.lineWidth - expectedBkLw) < 1e-4 &&
            op.points.length === shellFill!.points.length,
        );
        expect(
          rimBacking,
          `${kind}@${flashIntensity}: Pass-1 #0D1015 @ ${SPECIES_BACKING_ALPHA} (lw=${expectedBkLw}) dark backing strictly before palette.rim`,
        ).toBeDefined();

        // Float & 8-bit WCAG CR >= 3.05:1 over all road, scorch, warder & white surfaces
        const rimRgb = unpackHex(parseCssHex(pal.rim)!);
        for (const surf of surfaces) {
          const effBgF = blendFloat(bkRgb, rimBacking!.alpha, surf.f);
          const effBg8 = blend8Bit(bkRgb, rimBacking!.alpha, surf.b8);
          const outF = blendFloat(rimRgb, rimStroke!.alpha, effBgF);
          const out8 = blend8Bit(rimRgb, rimStroke!.alpha, effBg8);
          const crF = contrastRatio(rgbLum(outF), rgbLum(effBgF));
          const cr8 = contrastRatio(rgbLum(out8), rgbLum(effBg8));
          expect(crF, `${kind} rim float CR on ${surf.label}`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          expect(cr8, `${kind} rim 8-bit CR on ${surf.label}`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        }
      }
    }
  });

  it('3B. [R90-F11 Part B · P1] enforces strict 2-Pass ordering on nonFlashCue (ALL #0E1116 backings precede ALL cueColor foregrounds so shrinkR never slices perimeter ring on small enemies r < 11.5) while preserving suppressedStrobe single-stroke behavior', () => {
    // Unthrottled Flash-OFF hits on small enemies (r = 8, 9.5, 11 -> r + 2.5 < shrinkR = 14) & standard enemy (r = 18)
    for (const r of [8, 9.5, 11, 18] as const) {
      for (const hitCase of [
        { label: 'soft', hardness: 0.2, armorMitigated: false, cueCss: PALETTE.feedback.nonFlashSoftCue.toUpperCase() },
        { label: 'hard', hardness: 0.85, armorMitigated: true, cueCss: PALETTE.feedback.nonFlashHardCue.toUpperCase() },
      ] as const) {
        const enemy = makeEnemy({
          id: `small-cue-${r}-${hitCase.label}`,
          kind: 'rusher',
          x: 640,
          y: 340,
          vx: 0,
          vy: 60,
          radius: r,
        });
        const pipe = new FeedbackPipeline({
          seed: 9030,
          accessibility: makeA11y(0),
        });
        pipe.hitFlash.trigger(enemy.id, hitCase.hardness, hitCase.armorMitigated);

        const spy = createCanvasSpy();
        new CanvasRenderer().render(spy.ctx, makeSnapshot({ enemies: [enemy] }), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
          showEnemyBars: false,
        });
        expect(spy.getSaveDepth()).toBe(0);
        expect(spy.getNanCalls()).toBe(0);

        const enemyOps = spy.ops.filter(
          (op) => Math.abs(op.tx - enemy.x) < 1e-3 && Math.abs(op.ty - enemy.y) < 1e-3,
        );

        // Identify the 4 nonFlashCue strokes:
        // 1) Rotated perimeter silhouette dark backing (#0E1116, lw=3.4, points > 2)
        // 2) Unrotated shrinkR circle dark backing (#0E1116, lw=3.4, arc r≈14)
        // 3) Rotated perimeter silhouette foreground (cueCss, lw=2, points > 2)
        // 4) Unrotated shrinkR circle foreground (cueCss, lw=1.8, arc r≈14)
        const perimBack = enemyOps.find(
          (op) =>
            op.op === 'stroke' &&
            op.color.toUpperCase() === SPECIES_BACKING_CSS &&
            Math.abs(op.lineWidth - 3.4) < 1e-4 &&
            op.points.length >= 3 &&
            op.arcs.length === 0,
        );
        const shrinkBack = enemyOps.find(
          (op) =>
            op.op === 'stroke' &&
            op.color.toUpperCase() === SPECIES_BACKING_CSS &&
            Math.abs(op.lineWidth - 3.4) < 1e-4 &&
            op.arcs.length === 1 &&
            Math.abs(op.arcs[0]!.r - 14) < 0.5,
        );
        const perimFg = enemyOps.find(
          (op) =>
            op.op === 'stroke' &&
            op.color.toUpperCase() === hitCase.cueCss &&
            Math.abs(op.lineWidth - 2) < 1e-4 &&
            op.points.length >= 3 &&
            op.arcs.length === 0,
        );
        const shrinkFg = enemyOps.find(
          (op) =>
            op.op === 'stroke' &&
            op.color.toUpperCase() === hitCase.cueCss &&
            Math.abs(op.lineWidth - 1.8) < 1e-4 &&
            op.arcs.length === 1 &&
            Math.abs(op.arcs[0]!.r - 14) < 0.5,
        );

        expect(perimBack, `r=${r} ${hitCase.label}: perimeter dark backing`).toBeDefined();
        expect(shrinkBack, `r=${r} ${hitCase.label}: shrinkR dark backing`).toBeDefined();
        expect(perimFg, `r=${r} ${hitCase.label}: perimeter cue foreground`).toBeDefined();
        expect(shrinkFg, `r=${r} ${hitCase.label}: shrinkR cue foreground`).toBeDefined();

        // STRICT 2-PASS: ALL dark backings strictly precede ALL bright cueColor foregrounds!
        const lastBackOrder = Math.max(perimBack!.order, shrinkBack!.order);
        const firstFgOrder = Math.min(perimFg!.order, shrinkFg!.order);
        expect(
          lastBackOrder,
          `r=${r} ${hitCase.label}: shrinkBack(${shrinkBack!.order}) & perimBack(${perimBack!.order}) must BOTH precede perimFg(${perimFg!.order}) & shrinkFg(${shrinkFg!.order})`,
        ).toBeLessThan(firstFgOrder);
      }
    }

    // Suppressed strobe regression guard: suppressed === true emits ONLY 1 unbacked perimeter cue stroke (no shrinkR, no cue dark backing)
    {
      const enemy = makeEnemy({ id: 'sup-guard', kind: 'crawler', x: 640, y: 340, radius: 10 });
      const pipe = new FeedbackPipeline({ seed: 9031, accessibility: makeA11y(1.0) });
      // First hit opens bright burst; second hit 100ms later (< 340ms) is strobe-suppressed
      pipe.hitFlash.trigger(enemy.id, 0.2, false);
      pipe.hitFlash.update(100);
      pipe.hitFlash.trigger(enemy.id, 0.2, false);
      const state = pipe.hitFlash.getFlashState(enemy.id, pipe.accessibility);
      expect(state.suppressedStrobe).toBe(true);
      expect(state.nonFlashCueAlpha).toBeGreaterThan(0);

      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot({ enemies: [enemy] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);

      const enemyOps = spy.ops.filter(
        (op) => Math.abs(op.tx - enemy.x) < 1e-3 && Math.abs(op.ty - enemy.y) < 1e-3,
      );
      const cueColor = PALETTE.feedback.nonFlashSoftCue.toUpperCase();
      const cueStrokes = enemyOps.filter(
        (op) => op.op === 'stroke' && op.color.toUpperCase() === cueColor,
      );
      const shrinkCueBackings = enemyOps.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === SPECIES_BACKING_CSS &&
          Math.abs(op.lineWidth - 3.4) < 1e-4,
      );
      expect(cueStrokes, 'suppressedStrobe emits exactly 1 perimeter cue stroke').toHaveLength(1);
      expect(cueStrokes[0]!.arcs, 'suppressedStrobe must NOT emit shrinkR ring').toHaveLength(0);
      expect(shrinkCueBackings, 'suppressedStrobe must NOT emit 3.4px nonFlashCue dark backings').toHaveLength(0);
    }
  });

  // =========================================================================
  // 4. Source Hygiene Verification on src/render/canvasRenderer.ts
  // =========================================================================
  it('4. preserves strict source hygiene on src/render/canvasRenderer.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(src).not.toMatch(/@ts-/);
    expect(src).not.toMatch(/eslint-disable/);
    expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src).not.toMatch(/\bconsole\s*\.\s*log\b/);
    expect(src).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });
});
