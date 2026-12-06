import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { ASHLING_ELITE_AFFIX_BY_ID } from '../src/data/ashlingsExpansion.ts';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
} from '../src/render/ashlingVisuals.ts';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import type {
  RenderEnemySnapshot,
  RenderProjectileSnapshot,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';

// ---------------------------------------------------------------------------
// Exact Float & 8-Bit sRGB WCAG 1.4.11 & 2.3.1 Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const DARK_BACKING_HEX = 0x0d1015;
const DARK_BACKING_CSS = '#0D1015';
const PARTICLE_BACKING_ALPHA = 0.88;
const PROJ_BACKING_ALPHA = 0.85;
const AFFIX_BACKING_ALPHA = 0.84;
const MIN_WCAG_CR = 3.05;
const MAX_FLASH_OFF_LUM = 0.55;
const MAX_THROTTLED_DELTA_L = 0.09;
const TWO_PI = Math.PI * 2;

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

function buildFiveAuditSurfaces(includeWhiteFlash = false): AuditSurface[] {
  const warderRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
  const slate4e = unpackHex(0x4e5460);
  const w1f = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, slate4e);
  const w2f = blendFloat(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, w1f);
  const w18 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, slate4e);
  const w28 = blend8Bit(warderRgb, ASH_WARDER_AURA_MAX_FILL_ALPHA, w18);

  const out: AuditSurface[] = [
    { label: '#0b0e14', f: unpackHex(0x0b0e14), b8: unpackHex(0x0b0e14) },
    { label: '#181c23', f: unpackHex(0x181c23), b8: unpackHex(0x181c23) },
    { label: '#333845', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#4e5460+2xWarderON', f: w2f, b8: w28 },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
  ];
  if (includeWhiteFlash) {
    out.push({ label: '#fffdf7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) });
  }
  return out;
}

function assertBackedContrast(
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
    expect(crF, `${label} float CR=${crF.toFixed(3)} on ${surf.label}`).toBeGreaterThanOrEqual(
      minCr,
    );
    expect(cr8, `${label} 8-bit CR=${cr8.toFixed(3)} on ${surf.label}`).toBeGreaterThanOrEqual(
      minCr,
    );
  }
}

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy (captures lineJoin, arc anticlockwise/angles, transforms)
// ---------------------------------------------------------------------------

interface SpyArc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly startAngle: number;
  readonly endAngle: number;
  readonly anticlockwise: boolean;
}

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly lineJoin: string;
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
  let curPoints: Point2D[] = [];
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
      const cos = Math.cos(st.rot);
      const sin = Math.sin(st.rot);
      st.tx += x * cos - y * sin;
      st.ty += x * sin + y * cos;
    },
    rotate(rad: number): void {
      checkFinite(rad);
      st.rot += rad;
    },
    scale(x: number, y: number): void {
      checkFinite(x, y);
    },
    setTransform(): void {
      st.tx = 0;
      st.ty = 0;
      st.rot = 0;
    },
    setLineDash(): void {
      // no-op
    },
    clip(): void {
      // no-op
    },
    beginPath(): void {
      curPoints = [];
      curArcs = [];
    },
    closePath(): void {
      // no-op
    },
    moveTo(x: number, y: number): void {
      checkFinite(x, y);
      curPoints.push([x, y]);
    },
    lineTo(x: number, y: number): void {
      checkFinite(x, y);
      curPoints.push([x, y]);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      checkFinite(cpx, cpy, x, y);
      curPoints.push([x, y]);
    },
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      curPoints.push([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
    },
    arc(
      x: number,
      y: number,
      r: number,
      startAngle: number,
      endAngle: number,
      anticlockwise = false,
    ): void {
      checkFinite(x, y, r, startAngle, endAngle);
      curArcs.push({
        x,
        y,
        r,
        startAngle,
        endAngle,
        anticlockwise: Boolean(anticlockwise),
      });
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
      curArcs.push({
        x,
        y,
        r: Math.max(rx, ry),
        startAngle: start,
        endAngle: end,
        anticlockwise: false,
      });
    },
    fill(): void {
      ops.push({
        order: seq,
        op: 'fill',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        lineJoin: st.lineJoin,
        points: curPoints.slice(),
        arcs: curArcs.slice(),
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
      seq += 1;
    },
    stroke(): void {
      ops.push({
        order: seq,
        op: 'stroke',
        color: st.strokeStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        lineJoin: st.lineJoin,
        points: curPoints.slice(),
        arcs: curArcs.slice(),
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
      seq += 1;
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      ops.push({
        order: seq,
        op: 'fillRect',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        lineJoin: st.lineJoin,
        points: [],
        arcs: [],
        rect: [x, y, w, h],
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
      seq += 1;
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
    measureText(text: string): TextMetrics {
      return { width: text.length * 10 } as TextMetrics;
    },
    createLinearGradient(): CanvasGradient {
      return { addColorStop(): void {} } as unknown as CanvasGradient;
    },
    createRadialGradient(): CanvasGradient {
      return { addColorStop(): void {} } as unknown as CanvasGradient;
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
  };
}

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'e-68',
    kind: 'crawler',
    x: 640,
    y: 340,
    vx: 0,
    vy: 60,
    radius: 16,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    ...overrides,
  };
}

function makeSnapshot(
  elapsedMs: number,
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  return {
    tick: Math.round(elapsedMs / 16.67),
    width: 1280,
    height: 720,
    elapsedMs,
    road: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    phase: 'combat',
    tide: 1,
    totalTides: 10,
    tideProgress: 0.25,
    kills: 0,
    turret: {
      x: 640,
      y: 650,
      aimAngle: -Math.PI / 2,
      weaponId: 'autocannon',
      hp: 100,
      maxHp: 100,
      heat: 0,
      maxHeat: 100,
      overheated: false,
    },
    enemies: [],
    projectiles: [],
    ...overrides,
  };
}

function renderEnemyIsolated(
  enemy: RenderEnemySnapshot,
  flashEnabled: boolean,
  flashIntensity: number,
  elapsedMs = 167,
  showEnemyBars = false,
): {
  readonly enemyOps: readonly SpyOp[];
  readonly saveDepth: number;
  readonly nanCalls: number;
} {
  const pipe = new FeedbackPipeline({
    seed: 6801,
    accessibility: {
      flashEnabled,
      flashIntensity,
      shakeEnabled: false,
      shakeIntensity: 0,
    },
  });
  const spy = createCanvasSpy();
  new CanvasRenderer().render(spy.ctx, makeSnapshot(elapsedMs, { enemies: [enemy] }), pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars,
  });
  const enemyOps = spy.ops.filter(
    (op) => Math.abs(op.tx - enemy.x) < 1e-3 && Math.abs(op.ty - enemy.y) < 1e-3,
  );
  return {
    enemyOps,
    saveDepth: spy.getSaveDepth(),
    nanCalls: spy.getNanCalls(),
  };
}

// ---------------------------------------------------------------------------
// Recording Phaser Graphics Mock (zero stroke-path token, zero any)
// ---------------------------------------------------------------------------

interface RecordedTriangle {
  readonly color: number;
  readonly alpha: number;
}

interface RecordedRect {
  readonly color: number;
  readonly alpha: number;
}

class RecordingPhaserGraphics {
  public readonly triangles: RecordedTriangle[] = [];
  public readonly rects: RecordedRect[] = [];
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  public clear(): this {
    this.triangles.length = 0;
    this.rects.length = 0;
    return this;
  }

  public setDepth(): this {
    return this;
  }

  public destroy(): void {
    // no-op
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public fillRect(): this {
    this.rects.push({ color: this.fillColor, alpha: this.fillAlpha });
    return this;
  }

  public fillTriangle(): this {
    this.triangles.push({ color: this.fillColor, alpha: this.fillAlpha });
    return this;
  }
}

function createMockPhaserScene(clock?: { now: number }): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingPhaserGraphics;
  readonly critGfx: RecordingPhaserGraphics;
} {
  const baseGfx = new RecordingPhaserGraphics();
  const critGfx = new RecordingPhaserGraphics();
  let gfxIdx = 0;

  const scene = {
    ...(clock ? { time: clock } : {}),
    add: {
      graphics: () => {
        const g = gfxIdx === 0 ? baseGfx : critGfx;
        gfxIdx += 1;
        return g;
      },
      text: () => ({
        style: {
          resolution: 2,
          setStyle: () => {},
          getTextMetrics: () => ({ ascent: 18, descent: 6, fontSize: 24 }),
        },
        setOrigin() {
          return this;
        },
        setDepth() {
          return this;
        },
        setVisible() {
          return this;
        },
        setPosition() {
          return this;
        },
        setRotation() {
          return this;
        },
        setScale() {
          return this;
        },
        setAlpha() {
          return this;
        },
        setResolution() {
          return this;
        },
        setStyle() {
          return this;
        },
        setText() {
          return this;
        },
        destroy() {},
      }),
    },
  } as unknown as Phaser.Scene;

  return { scene, baseGfx, critGfx };
}

function makeNormalDmgItem(id: number, ageMs = 0): DamageNumberItem {
  return {
    id,
    x: 420,
    y: 300,
    originX: 420,
    originY: 315,
    damage: 42,
    text: '42',
    tier: 'normal',
    targetId: `t-${id}`,
    comboIndex: 0,
    ageMs,
    lifetimeMs: 650,
    alpha: 1,
    scale: 1,
    fontSizePx: 26,
    boxWidth: 36,
    boxHeight: 28,
    tiltRad: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    slashAlpha: 0,
  };
}

function makeCritDmgItem(id: number, ageMs = 0): DamageNumberItem {
  return {
    id,
    x: 480,
    y: 280,
    originX: 480,
    originY: 310,
    damage: 168,
    text: '168',
    tier: 'crit',
    targetId: `t-${id}`,
    comboIndex: 1,
    ageMs,
    lifetimeMs: 780,
    alpha: 1,
    scale: 1.12,
    fontSizePx: 30,
    boxWidth: 72,
    boxHeight: 34,
    tiltRad: -0.05,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.critStroke,
    slashAlpha: 1,
  };
}

function makePendingSlash(id: number): PendingImpactSlash {
  return {
    id,
    originX: 480,
    originY: 310,
    targetX: 480,
    targetY: 280,
    alpha: 1,
  };
}

// ---------------------------------------------------------------------------
// R68 Audit Suite (Items 1-4)
// ---------------------------------------------------------------------------

describe('R68 Canvas2D Contrast/Geometry & PhaserDamageNumberRenderer Cross-Channel Strobe API', () => {
  // -------------------------------------------------------------------------
  // 1A. [R68-NEW-F5 · P1] shell_shard bright contour backing + Flash-OFF rim L <= 0.55 + throttled unbacked
  // -------------------------------------------------------------------------
  it('1A. [R68-NEW-F5 · P1] backs bright shell_shard with #0D1015 contour (lineWidth=3.2, lineJoin=round), scales bright rim via resolveAshRingOuterColor (Flash-OFF #B5A692 L<=0.55), and keeps throttled !isBright unbacked with |ΔL|<0.09', () => {
    const surfaces = buildFiveAuditSurfaces(true);
    const rimLums: number[] = [];

    for (const tier of [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
    ] as const) {
      const pipe = new FeedbackPipeline({
        seed: 6810,
        accessibility: {
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
          shakeEnabled: false,
          shakeIntensity: 0,
        },
      });
      pipe.particles.emitKillBurst(640, 340, 18, -Math.PI / 2, { isBoss: false });
      const activeShards = pipe.particles.getActiveView().filter((p) => p.kind === 'shell_shard');
      expect(activeShards.length).toBeGreaterThanOrEqual(4);

      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);

      // Identify 4-vertex shell_shard ops
      const shardFills = spy.ops.filter(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === PALETTE.feedback.shellShardFill.toUpperCase() &&
          op.points.length === 4,
      );
      const shardBackStrokes = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === DARK_BACKING_CSS &&
          op.points.length === 4 &&
          Math.abs(op.lineWidth - 3.2) < 1e-4,
      );
      const shardRimStrokes = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() !== DARK_BACKING_CSS &&
          op.points.length === 4 &&
          Math.abs(op.lineWidth - 1.2) < 1e-4,
      );

      expect(
        shardBackStrokes.length,
        `bright shell_shard @${tier.label} emits #0D1015 contour backing per shard`,
      ).toBe(activeShards.length);
      expect(shardFills.length).toBe(activeShards.length);
      expect(shardRimStrokes.length).toBe(activeShards.length);

      for (let i = 0; i < activeShards.length; i += 1) {
        const bk = shardBackStrokes[i]!;
        const fl = shardFills[i]!;
        const rm = shardRimStrokes[i]!;
        expect(bk.order, `shard #${i} @${tier.label}: backing precedes fill`).toBeLessThan(
          fl.order,
        );
        expect(fl.order, `shard #${i} @${tier.label}: fill precedes rim stroke`).toBeLessThan(
          rm.order,
        );
        expect(bk.alpha).toBeCloseTo(PARTICLE_BACKING_ALPHA, 4);
        expect(bk.lineWidth).toBeCloseTo(3.2, 4);
        expect(bk.lineJoin).toBe('round');
      }

      const rimHex = parseCssHex(shardRimStrokes[0]!.color);
      expect(rimHex).not.toBeNull();
      const rimLum = rgbLum(unpackHex(rimHex!));
      rimLums.push(rimLum);

      if (tier.flashIntensity === 0) {
        expect(shardRimStrokes[0]!.color.toUpperCase()).toBe('#B5A692');
        expect(rimLum, 'Flash-OFF bright shell_shard rim L <= 0.55').toBeLessThanOrEqual(
          MAX_FLASH_OFF_LUM,
        );
      } else if (tier.flashIntensity === 1.0) {
        expect(shardRimStrokes[0]!.color.toUpperCase()).toBe('#D9CBB5');
      }

      assertBackedContrast(
        `shell_shard_rim@${tier.label}`,
        rimHex!,
        shardRimStrokes[0]!.alpha,
        DARK_BACKING_HEX,
        shardBackStrokes[0]!.alpha,
        surfaces,
      );
    }

    for (let i = 1; i < rimLums.length; i += 1) {
      expect(rimLums[i]!).toBeGreaterThan(rimLums[i - 1]!);
    }

    // Throttled (!isBright) shell_shard inside 340ms refractory window stays strictly unbacked & |ΔL| < 0.09
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 6811,
        accessibility: { flashEnabled: true, flashIntensity: 1.0, shakeEnabled: false, shakeIntensity: 0 },
      });
      pipe.hitFlash.trigger('primer-shard', 0.4, false);
      renderer.render(createCanvasSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      pipe.step(120);
      pipe.particles.emitKillBurst(640, 340, 18, -Math.PI / 2, { isBoss: false });
      const spy = createCanvasSpy();
      renderer.render(spy.ctx, makeSnapshot(120), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      const throttledBk = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === DARK_BACKING_CSS &&
          op.points.length === 4,
      );
      expect(throttledBk, 'throttled !isBright shell_shard emits ZERO #0D1015 backing').toHaveLength(
        0,
      );

      const throttledShardOps = spy.ops.filter((op) => op.points.length === 4 && op.alpha < 0.2);
      expect(throttledShardOps.length).toBeGreaterThanOrEqual(8);
      for (const surf of surfaces) {
        let cf = surf.f;
        let c8 = surf.b8;
        for (const op of throttledShardOps) {
          const hex = parseCssHex(op.color)!;
          cf = blendFloat(unpackHex(hex), op.alpha, cf);
          c8 = blend8Bit(unpackHex(hex), op.alpha, c8);
        }
        expect(Math.abs(rgbLum(cf) - rgbLum(surf.f))).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(Math.abs(rgbLum(c8) - rgbLum(surf.b8))).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }
    }
  });

  // -------------------------------------------------------------------------
  // 1B. [R68-NEW-F5 · P1] muzzle_flash bright contour backing + ash_ring WHATWG CCW inner arc
  // -------------------------------------------------------------------------
  it('1B. [R68-NEW-F5 · P1] backs bright muzzle_flash ember cone with #0D1015 contour (lineWidth=2.0, lineJoin=round) strictly before cone/core fills, and emits WHATWG-compliant CCW inner arc (TWO_PI -> 0, true) on ash_ring backing', () => {
    const surfaces = buildFiveAuditSurfaces(true);

    for (const flashIntensity of [0.5, 1.0] as const) {
      const pipe = new FeedbackPipeline({
        seed: 6812,
        accessibility: { flashEnabled: true, flashIntensity, shakeEnabled: false, shakeIntensity: 0 },
      });
      pipe.particles.emitMuzzleFlash(640, 610, -Math.PI / 2, true);
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);

      const muzzleBk = spy.ops.find(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === DARK_BACKING_CSS &&
          op.points.length === 3 &&
          Math.abs(op.lineWidth - 2.0) < 1e-4,
      );
      const emberCone = spy.ops.find(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === PALETTE.projectile.ember.toUpperCase() &&
          op.points.length === 3,
      );
      const hotCore = spy.ops.find(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === PALETTE.projectile.core.toUpperCase() &&
          op.points.length === 3,
      );

      expect(muzzleBk, `muzzle_flash @${flashIntensity} dark contour backing present`).toBeDefined();
      expect(emberCone, `muzzle_flash @${flashIntensity} ember cone present`).toBeDefined();
      expect(hotCore, `muzzle_flash @${flashIntensity} white-hot core present`).toBeDefined();
      expect(muzzleBk!.order).toBeLessThan(emberCone!.order);
      expect(emberCone!.order).toBeLessThan(hotCore!.order);
      expect(muzzleBk!.lineWidth).toBeCloseTo(2.0, 4);
      expect(muzzleBk!.lineJoin).toBe('round');
      expect(muzzleBk!.alpha).toBeCloseTo(flashIntensity * PARTICLE_BACKING_ALPHA, 4);

      if (flashIntensity === 1.0) {
        assertBackedContrast(
          'muzzle_flash_ember@100%',
          parseCssHex(emberCone!.color)!,
          emberCone!.alpha,
          DARK_BACKING_HEX,
          muzzleBk!.alpha,
          surfaces,
        );
      }
    }

    // Flash-OFF emits zero muzzle_flash ops (including zero dark contour backing)
    {
      const pipeOff = new FeedbackPipeline({
        seed: 6813,
        accessibility: { flashEnabled: false, flashIntensity: 0, shakeEnabled: false, shakeIntensity: 0 },
      });
      pipeOff.particles.emitMuzzleFlash(640, 610, -Math.PI / 2, true);
      const spyOff = createCanvasSpy();
      new CanvasRenderer().render(spyOff.ctx, makeSnapshot(0), pipeOff, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        spyOff.ops.filter(
          (op) =>
            op.op === 'stroke' &&
            op.color.toUpperCase() === DARK_BACKING_CSS &&
            op.points.length === 3,
        ),
      ).toHaveLength(0);
    }

    // ash_ring backing inner CCW arc strictly uses (TWO_PI, 0, true) for WHATWG Canvas2D compliance
    {
      const pipe = new FeedbackPipeline({
        seed: 6814,
        accessibility: { flashEnabled: true, flashIntensity: 1.0, shakeEnabled: false, shakeIntensity: 0 },
      });
      pipe.particles.emitKillBurst(640, 340, 20, -Math.PI / 2, { isBoss: false });
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      const ringBk = spy.ops.find(
        (op) =>
          op.op === 'fill' &&
          op.color.toUpperCase() === DARK_BACKING_CSS &&
          op.arcs.length === 2 &&
          Math.hypot(op.arcs[0]!.x - 640, op.arcs[0]!.y - 340) < 0.5,
      );
      expect(ringBk, 'ash_ring annulus dark backing fill present').toBeDefined();
      const outerArc = ringBk!.arcs[0]!;
      const innerArc = ringBk!.arcs[1]!;
      expect(outerArc.startAngle).toBeCloseTo(0, 6);
      expect(outerArc.endAngle).toBeCloseTo(TWO_PI, 6);
      expect(outerArc.anticlockwise).toBe(false);
      expect(innerArc.startAngle).toBeCloseTo(TWO_PI, 6);
      expect(innerArc.endAngle).toBeCloseTo(0, 6);
      expect(innerArc.anticlockwise).toBe(true);
    }
  });

  // -------------------------------------------------------------------------
  // 2. [R66-F6 · P2] #9 ash-warder maxShield<=0 fallback + micro HP/shield bar + mortar Pass-1 nose-dot backing
  // -------------------------------------------------------------------------
  it('2. [R66-F6 · P2] renders #9 ash-warder front shield arc & micro shield bar cleanly when shield>0 & maxShield<=0/NaN, and moves incendiary_mortar nose-dot dark backing into Pass 1', () => {
    // 2A. #9 ash-warder front shield arc with maxShield <= 0 or NaN falls back to shieldRatio = 1
    for (const badMaxShield of [0, -10, Number.NaN] as const) {
      const warder = makeEnemy({
        id: `w-${String(badMaxShield)}`,
        kind: 'armored',
        species: 'ash-warder',
        radius: 18,
        shield: 36,
        maxShield: badMaxShield,
      });
      const res = renderEnemyIsolated(warder, true, 1.0, 0, false);
      expect(res.saveDepth).toBe(0);
      expect(res.nanCalls).toBe(0);

      const frontShieldArcs = res.enemyOps.filter(
        (op) =>
          op.op === 'stroke' &&
          op.arcs.some(
            (a) =>
              Math.abs(a.x) < 1e-3 &&
              Math.abs(a.y) < 1e-3 &&
              Math.abs(a.r - (18 + 5)) < 0.05 &&
              Math.abs(a.startAngle + Math.PI * 0.56) < 0.05 &&
              Math.abs(a.endAngle - Math.PI * 0.56) < 0.05,
          ),
      );
      expect(
        frontShieldArcs,
        `ash-warder maxShield=${String(badMaxShield)} emits dark backing + teal shield arc`,
      ).toHaveLength(2);
      expect(frontShieldArcs[0]!.lineWidth).toBeCloseTo(4.6 + 1.2, 4);
      expect(frontShieldArcs[1]!.lineWidth).toBeCloseTo(2.4 + 1.1, 4);
    }

    // 2B. Micro HP/shield bar alignment when shield > 0 and maxShield <= 0 / NaN (zero orphaned 4px gap)
    for (const badMaxShield of [0, Number.NaN] as const) {
      const r = 16;
      const barW = Math.max(28, r * 1.9);
      const enemy = makeEnemy({
        id: `bar-${String(badMaxShield)}`,
        radius: r,
        hp: 60,
        maxHp: 100,
        shield: 25,
        maxShield: badMaxShield,
      });
      const withoutBars = renderEnemyIsolated(enemy, true, 1.0, 0, false);
      const withBars = renderEnemyIsolated(enemy, true, 1.0, 0, true);
      expect(withBars.saveDepth).toBe(0);
      expect(withBars.nanCalls).toBe(0);

      const barOps = withBars.enemyOps
        .slice(withoutBars.enemyOps.length)
        .filter((op) => op.op === 'fillRect' && op.rect !== undefined);
      const hpFill = barOps.find(
        (op) => op.color.toUpperCase() === PALETTE.hud.hpFill.toUpperCase(),
      );
      const shieldFill = barOps.find(
        (op) => op.color.toUpperCase() === PALETTE.hud.shieldFill.toUpperCase(),
      );

      expect(hpFill, `maxShield=${String(badMaxShield)}: HP fill rect present`).toBeDefined();
      expect(
        shieldFill,
        `maxShield=${String(badMaxShield)}: fallback full-width shield bar renders (no orphaned gap)`,
      ).toBeDefined();
      expect(hpFill!.rect![1]).toBeCloseTo(-r - 15, 4);
      expect(shieldFill!.rect![1]).toBeCloseTo(-r - 20, 4);
      expect(shieldFill!.rect![2]).toBeCloseTo(barW, 4);
    }

    // Unshielded damaged enemy keeps HP bar at -r - 11 with zero shield bar
    {
      const r = 16;
      const unshielded = makeEnemy({ radius: r, hp: 50, maxHp: 100, shield: 0, maxShield: 0 });
      const withoutBars = renderEnemyIsolated(unshielded, true, 1.0, 0, false);
      const withBars = renderEnemyIsolated(unshielded, true, 1.0, 0, true);
      const barOps = withBars.enemyOps
        .slice(withoutBars.enemyOps.length)
        .filter((op) => op.op === 'fillRect' && op.rect !== undefined);
      const hpFill = barOps.find(
        (op) => op.color.toUpperCase() === PALETTE.hud.hpFill.toUpperCase(),
      );
      const shieldFill = barOps.find(
        (op) => op.color.toUpperCase() === PALETTE.hud.shieldFill.toUpperCase(),
      );
      expect(hpFill).toBeDefined();
      expect(hpFill!.rect![1]).toBeCloseTo(-r - 11, 4);
      expect(shieldFill).toBeUndefined();
    }

    // 2C. drawProjectiles incendiary_mortar nose-dot backing executes strictly in Pass 1 (ZERO dark backing in Pass 2)
    {
      const projectiles: readonly RenderProjectileSnapshot[] = [
        {
          id: 'p-auto',
          weaponId: 'autocannon',
          x: 640,
          y: 340,
          prevX: 640,
          prevY: 380,
          radius: 4,
          piercedCount: 0,
          isCrit: false,
        },
        {
          id: 'p-mortar',
          weaponId: 'incendiary_mortar',
          x: 642,
          y: 342,
          prevX: 642,
          prevY: 382,
          radius: 6,
          piercedCount: 0,
          isCrit: false,
        },
      ];
      const pipe = new FeedbackPipeline({
        seed: 6820,
        accessibility: { flashEnabled: true, flashIntensity: 1.0, shakeEnabled: false, shakeIntensity: 0 },
      });
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(0, { projectiles }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      const projOps = spy.ops.filter((op) => {
        const isHead =
          (Math.abs(op.tx - 640) < 1e-3 && Math.abs(op.ty - 340) < 1e-3) ||
          (Math.abs(op.tx - 642) < 1e-3 && Math.abs(op.ty - 342) < 1e-3);
        const isStreak =
          op.op === 'stroke' &&
          op.points.length === 2 &&
          ((Math.hypot(op.points[0]![0] - 640, op.points[0]![1] - 380) < 0.5 &&
            Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 340) < 0.5) ||
            (Math.hypot(op.points[0]![0] - 642, op.points[0]![1] - 382) < 0.5 &&
              Math.hypot(op.points[1]![0] - 642, op.points[1]![1] - 342) < 0.5));
        return isHead || isStreak;
      });
      expect(projOps.length).toBeGreaterThanOrEqual(10);
      const darkBackings = projOps.filter((op) => op.color.toUpperCase() === DARK_BACKING_CSS);
      const fgOps = projOps.filter((op) => op.color.toUpperCase() !== DARK_BACKING_CSS);

      const mortarNoseBk = darkBackings.find(
        (op) =>
          op.op === 'fill' &&
          op.arcs.length === 1 &&
          Math.abs(op.arcs[0]!.x - 6 * 0.95) < 0.05 &&
          Math.abs(op.arcs[0]!.r - (Math.max(2, 6 * 0.45) + 1.0)) < 0.05,
      );
      expect(mortarNoseBk, 'mortar nose-dot #0D1015 backing disk present').toBeDefined();
      expect(mortarNoseBk!.alpha).toBeCloseTo(PROJ_BACKING_ALPHA, 4);

      const lastBackingOrder = Math.max(...darkBackings.map((op) => op.order));
      const firstFgOrder = Math.min(...fgOps.map((op) => op.order));
      expect(
        lastBackingOrder,
        'ALL projectile dark backings (including mortar nose-dot) execute strictly BEFORE first Pass-2 foreground draw',
      ).toBeLessThan(firstFgOrder);
      expect(
        projOps.filter(
          (op) => op.order > firstFgOrder && op.color.toUpperCase() === DARK_BACKING_CSS,
        ),
        'Pass 2 emits ZERO #0D1015 dark backing ops',
      ).toHaveLength(0);
    }
  });

  // -------------------------------------------------------------------------
  // 3. [AUDIT-C2-03 · P1] Widened bastion shieldR for #8 & #12 + Commit 35E fiery coral scorch-wake palette
  // -------------------------------------------------------------------------
  it('3. [AUDIT-C2-03 · P1] widens bastion shieldR for #8 scorch-hexer (max(r+12, 1.85r)) & #12 kiln-ram (max(r+12, 1.62r)) to clear all outer strokes across r=14..20, and syncs Commit 35E fiery coral scorch-wake palette (#FF623E -> #FF734E)', () => {
    const radii = [14, 16, 18, 20] as const;
    const shieldBkHalfMax = (2.4 + 1.1 + 2.0) * 0.5; // 2.75px at shieldRatio = 1

    for (const r of radii) {
      // #8 scorch-hexer
      for (const charge of [0.02, 0.5, 1.0] as const) {
        const hexer = makeEnemy({
          id: `hex-${r}-${charge}`,
          kind: 'spitter',
          species: 'scorch-hexer',
          radius: r,
          shield: 60,
          maxShield: 60,
          chargeRatio: charge,
          eliteAffix: 'bastion',
        });
        const res = renderEnemyIsolated(hexer, true, 1.0, 0, false);
        const bastionFg = res.enemyOps.find(
          (op) =>
            op.op === 'stroke' &&
            op.color.toUpperCase() === '#67E8F9' &&
            op.arcs.some(
              (a) =>
                Math.abs(a.x) < 1e-3 &&
                Math.abs(a.y) < 1e-3 &&
                Math.abs(a.endAngle - Math.PI * 0.58) < 0.05,
            ),
        );
        expect(bastionFg, `scorch-hexer r=${r} charge=${charge} bastion arc rendered`).toBeDefined();
        const actualR = bastionFg!.arcs[0]!.r;
        const expectedR = Math.max(r + 12, r * 1.85);
        expect(actualR).toBeCloseTo(expectedR, 4);

        const chargeRingR = Math.max(3.5, r * (0.58 - 0.24 * charge));
        const chargeLineW = 1.8 + 1.4 * charge;
        const chargeOuterEdge = r * 0.92 + chargeRingR + (chargeLineW + 2.2) * 0.5;
        const muzzleOuterEdge = r * 1.16 + (3.4 + 2.2 * charge);
        const maxFgReach = Math.max(chargeOuterEdge, muzzleOuterEdge);
        expect(
          actualR - shieldBkHalfMax,
          `scorch-hexer r=${r} charge=${charge}: shield inner edge ${(actualR - shieldBkHalfMax).toFixed(2)} > outer reach ${maxFgReach.toFixed(2)}`,
        ).toBeGreaterThan(maxFgReach);
      }

      // #12 kiln-ram
      const kiln = makeEnemy({
        id: `kiln-${r}`,
        kind: 'crawler',
        species: 'kiln-ram',
        radius: r,
        shield: 60,
        maxShield: 60,
        enraged: true,
        eliteAffix: 'bastion',
      });
      const resKiln = renderEnemyIsolated(kiln, true, 1.0, 0, false);
      const kilnBastionFg = resKiln.enemyOps.find(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === '#67E8F9' &&
          op.arcs.some(
            (a) =>
              Math.abs(a.x) < 1e-3 &&
              Math.abs(a.y) < 1e-3 &&
              Math.abs(a.endAngle - Math.PI * 0.58) < 0.05,
          ),
      );
      expect(kilnBastionFg, `kiln-ram r=${r} bastion arc rendered`).toBeDefined();
      const actualKilnR = kilnBastionFg!.arcs[0]!.r;
      const expectedKilnR = Math.max(r + 12, r * 1.62);
      expect(actualKilnR).toBeCloseTo(expectedKilnR, 4);

      const plowOuterFgEdge = r * Math.hypot(1.16, 0.76) + 1.3;
      expect(
        actualKilnR - shieldBkHalfMax,
        `kiln-ram r=${r}: shield inner edge ${(actualKilnR - shieldBkHalfMax).toFixed(2)} > plow outer fg edge ${plowOuterFgEdge.toFixed(2)}`,
      ).toBeGreaterThan(plowOuterFgEdge);
    }

    // Commit 35E fiery coral scorch-wake palette sync (#FF623E -> #FF734E)
    const surfaces = buildFiveAuditSurfaces(false);
    const plainKiln = makeEnemy({ kind: 'crawler', species: 'kiln-ram', radius: 18 });
    const scorchKiln = { ...plainKiln, eliteAffix: 'scorch-wake' as const };
    const affixDef = ASHLING_ELITE_AFFIX_BY_ID['scorch-wake'];
    expect(affixDef.sigilSteadyAccentHex).toBe(0xff623e);
    expect(affixDef.sigilAccentHex).toBe(0xff734e);

    const tierLums: number[] = [];
    for (const tier of [
      { label: '0%', flashEnabled: false, flashIntensity: 0, expectedHex: '#FF623E' },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5, expectedHex: '#FF6B46' },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0, expectedHex: '#FF734E' },
    ] as const) {
      const baseRes = renderEnemyIsolated(plainKiln, tier.flashEnabled, tier.flashIntensity, 167);
      const affixRes = renderEnemyIsolated(scorchKiln, tier.flashEnabled, tier.flashIntensity, 167);
      const affixOps = affixRes.enemyOps.slice(baseRes.enemyOps.length);
      const bkOp = affixOps.find((op) => op.color.toUpperCase() === DARK_BACKING_CSS);
      const fgOp = affixOps.find((op) => op.color.toUpperCase() !== DARK_BACKING_CSS);
      expect(bkOp).toBeDefined();
      expect(fgOp).toBeDefined();
      expect(fgOp!.color.toUpperCase()).toBe(tier.expectedHex);
      expect(bkOp!.alpha).toBeCloseTo(AFFIX_BACKING_ALPHA, 4);

      const fgHex = parseCssHex(fgOp!.color)!;
      const lum = rgbLum(unpackHex(fgHex));
      tierLums.push(lum);
      if (tier.flashIntensity === 0) {
        expect(lum).toBeCloseTo(0.3034, 3);
        expect(lum).toBeLessThanOrEqual(MAX_FLASH_OFF_LUM);
      }
      assertBackedContrast(
        `scorch-wake@${tier.label}`,
        fgHex,
        fgOp!.alpha,
        DARK_BACKING_HEX,
        bkOp!.alpha,
        surfaces,
        4.68,
      );
    }
    expect(tierLums[1]!).toBeGreaterThan(tierLums[0]!);
    expect(tierLums[2]!).toBeGreaterThan(tierLums[1]!);
  });

  // -------------------------------------------------------------------------
  // 4. [R66-F2 · P1] PhaserDamageNumberRenderer Cross-Channel Strobe Sync API
  // -------------------------------------------------------------------------
  it('4. [R66-F2 · P1] exposes notifyExternalBrightBurst, globalBrightCooldownRemainingMs, and openedBrightBurstThisFrame with >= 340ms cross-channel lock and same-frame co-burst preservation', () => {
    const { scene, baseGfx } = createMockPhaserScene();
    const renderer = new PhaserDamageNumberRenderer(scene, 16, 2);

    // 4A. Fresh state
    expect(renderer.globalBrightCooldownRemainingMs).toBe(0);
    expect(renderer.openedBrightBurstThisFrame).toBe(false);

    // 4B. External bright burst locks staggered crit slashes & normal baselines for >= 340ms
    renderer.notifyExternalBrightBurst();
    expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(renderer.openedBrightBurstThisFrame).toBe(false);

    // Monotonic Math.max & invalid input sanitization
    renderer.notifyExternalBrightBurst(120);
    expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    renderer.notifyExternalBrightBurst(Number.NaN);
    renderer.notifyExternalBrightBurst(-40);
    renderer.notifyExternalBrightBurst(Number.POSITIVE_INFINITY);
    renderer.notifyExternalBrightBurst(Number.NEGATIVE_INFINITY);
    renderer.notifyExternalBrightBurst(0);
    expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    // Same-frame render (dt=16.67ms): pending external burst merges AFTER dt decay, suppressing same-frame accents and retaining full 340ms
    renderer.render(
      [makeCritDmgItem(100), makeNormalDmgItem(1001)],
      [makePendingSlash(1002)],
      1,
      16.67,
    );
    expect(renderer.openedBrightBurstThisFrame).toBe(false);
    expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(baseGfx.triangles.length, 'same-frame crit slash suppressed during external lock').toBe(
      0,
    );
    expect(baseGfx.rects.length, 'same-frame normal baseline suppressed during external lock').toBe(
      0,
    );

    // At t = +100ms (< 340ms): pending crit slash, crit item, and normal baseline are ALL suppressed
    renderer.render([makeCritDmgItem(101), makeNormalDmgItem(102)], [makePendingSlash(103)], 1, 100);
    expect(renderer.openedBrightBurstThisFrame).toBe(false);
    expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(240, 4);
    expect(baseGfx.triangles.length, 'staggered crit slash suppressed during external lock').toBe(0);
    expect(baseGfx.rects.length, 'staggered normal baseline suppressed during external lock').toBe(0);

    // Raising cooldown mid-window works monotonically (merged post-decay on that frame, then decays on subsequent frames)
    renderer.notifyExternalBrightBurst(300);
    expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(300, 4);
    renderer.render([makeCritDmgItem(1030), makeNormalDmgItem(1031)], [], 1, 16.67);
    expect(renderer.openedBrightBurstThisFrame).toBe(false);
    expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(300, 4);
    expect(baseGfx.triangles.length).toBe(0);
    expect(baseGfx.rects.length).toBe(0);

    // At +299ms (1ms remaining): still locked
    renderer.render([makeCritDmgItem(104), makeNormalDmgItem(105)], [], 1, 299);
    expect(renderer.openedBrightBurstThisFrame).toBe(false);
    expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(1, 4);
    expect(baseGfx.triangles.length).toBe(0);
    expect(baseGfx.rects.length).toBe(0);

    // At +1ms (cooldown reaches 0): BOTH crit slash and normal baseline co-burst bright in the SAME frame!
    renderer.render([makeCritDmgItem(106), makeNormalDmgItem(107)], [], 1, 1);
    expect(renderer.openedBrightBurstThisFrame).toBe(true);
    expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(baseGfx.triangles.length, 'same-frame crit slash renders bright').toBeGreaterThan(0);
    expect(baseGfx.rects.length, 'same-frame normal baseline co-bursts bright').toBeGreaterThan(0);

    // Calling notifyExternalBrightBurst(340) right after a co-burst preserves openedBrightBurstThisFrame
    renderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(renderer.openedBrightBurstThisFrame).toBe(true);
    expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    // Next frame (dt=16.67ms): continuing active crit #106 does NOT re-open a fresh burst, new crit #108 suppressed,
    // and queued external burst merges AFTER dt decay (retaining full 340ms)
    renderer.render([makeCritDmgItem(106, 16.67), makeCritDmgItem(108, 0)], [], 1, 16.67);
    expect(renderer.openedBrightBurstThisFrame).toBe(false);
    expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    // Following frame (dt=16.67ms) with no new external burst decays normally to 340 - 16.67
    renderer.render([makeCritDmgItem(106, 33.34), makeCritDmgItem(109, 0)], [], 1, 16.67);
    expect(renderer.openedBrightBurstThisFrame).toBe(false);
    expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(
      DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 16.67,
      4,
    );

    // clear() resets cooldown and openedBrightBurstThisFrame
    renderer.clear();
    expect(renderer.globalBrightCooldownRemainingMs).toBe(0);
    expect(renderer.openedBrightBurstThisFrame).toBe(false);

    // Fresh burst after clear() opens immediately, then destroy() clears & makes notifyExternalBrightBurst a no-op
    renderer.render([makeNormalDmgItem(201, 0)], [], 1, 16.67);
    expect(renderer.openedBrightBurstThisFrame).toBe(true);
    expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    renderer.destroy();
    expect(renderer.globalBrightCooldownRemainingMs).toBe(0);
    expect(renderer.openedBrightBurstThisFrame).toBe(false);
    renderer.notifyExternalBrightBurst(340);
    expect(renderer.globalBrightCooldownRemainingMs).toBe(0);
    expect(renderer.openedBrightBurstThisFrame).toBe(false);
  });

  // -------------------------------------------------------------------------
  // 5. [R70-F1 · P1] Deferred Same-Frame External Gate Merge & Upper Clamp
  // -------------------------------------------------------------------------
  it('5. [R70-F1 · P1] defers external bright burst merge until AFTER same-frame frameDt decay (16.67ms / 50ms hitch / 400ms resume), clamps huge finite cooldownMs to 340ms, handles clear/destroy between notify & render, and supports 1-arg render without allocation', () => {
    // 5A. Same-frame notifyExternalBrightBurst(340) BEFORE render(..., dt) across 16.67ms, 50ms hitch, and 400ms resume
    for (const sameFrameDt of [16.67, 50, 400] as const) {
      const { scene, baseGfx } = createMockPhaserScene();
      const renderer = new PhaserDamageNumberRenderer(scene, 16, 2);

      renderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Same-frame render MUST suppress all bright accents AND retain full 340ms after that frame
      renderer.render(
        [makeCritDmgItem(501), makeNormalDmgItem(502)],
        [makePendingSlash(503)],
        1,
        sameFrameDt,
      );
      expect(
        renderer.openedBrightBurstThisFrame,
        `dt=${sameFrameDt}ms same-frame bright burst suppressed`,
      ).toBe(false);
      expect(
        renderer.globalBrightCooldownRemainingMs,
        `dt=${sameFrameDt}ms retains full 340ms post-frame`,
      ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(baseGfx.triangles.length, `dt=${sameFrameDt}ms crit slashes suppressed`).toBe(0);
      expect(baseGfx.rects.length, `dt=${sameFrameDt}ms normal baselines suppressed`).toBe(0);

      // Next +339ms still locked (<= 2.94 Hz refractory window intact)
      renderer.render([makeCritDmgItem(504), makeNormalDmgItem(505)], [makePendingSlash(506)], 1, 339);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);
      expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(1, 4);
      expect(baseGfx.triangles.length).toBe(0);
      expect(baseGfx.rects.length).toBe(0);

      // Next +1ms reaches exactly 340ms elapsed after Frame N -> bright accents unlock cleanly
      renderer.render([makeCritDmgItem(507), makeNormalDmgItem(508)], [], 1, 1);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(baseGfx.triangles.length).toBeGreaterThan(0);
      expect(baseGfx.rects.length).toBeGreaterThan(0);

      renderer.destroy();
    }

    // 5A-ii. 60 FPS stepping after a 50ms hitch verifies actual bright cadence stays strictly <= 2.94 Hz (< 3 Hz)
    {
      const { scene, baseGfx } = createMockPhaserScene();
      const renderer = new PhaserDamageNumberRenderer(scene, 16, 2);

      renderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      renderer.render([makeCritDmgItem(600)], [], 1, 50);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      let elapsedAfterBurstMs = 0;
      let reopenedAtMs = -1;
      for (let f = 1; f <= 25; f += 1) {
        elapsedAfterBurstMs += 16.67;
        renderer.render([makeNormalDmgItem(600 + f)], [], 1, 16.67);
        if (renderer.openedBrightBurstThisFrame) {
          reopenedAtMs = elapsedAfterBurstMs;
          break;
        }
      }
      expect(reopenedAtMs).toBeGreaterThanOrEqual(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(1000 / reopenedAtMs).toBeLessThanOrEqual(1000 / DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(baseGfx.rects.length).toBeGreaterThan(0);
      renderer.destroy();
    }

    // 5B. scene.time.now 400ms jump + 1-arg render([items]) default EMPTY_SLASHES path
    {
      const clock = { now: 1000 };
      const { scene, baseGfx } = createMockPhaserScene(clock);
      const renderer = new PhaserDamageNumberRenderer(scene, 16, 2);

      renderer.render([]);
      clock.now = 1400; // 400ms frame jump via scene.time.now
      renderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      renderer.render([makeCritDmgItem(701), makeNormalDmgItem(702)]);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(baseGfx.triangles.length).toBe(0);
      expect(baseGfx.rects.length).toBe(0);

      clock.now = 1739; // +339ms
      renderer.render([makeCritDmgItem(703), makeNormalDmgItem(704)]);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);
      expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(1, 4);

      clock.now = 1740; // +1ms => 340ms total
      renderer.render([makeCritDmgItem(705), makeNormalDmgItem(706)]);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);
      expect(baseGfx.triangles.length).toBeGreaterThan(0);
      expect(baseGfx.rects.length).toBeGreaterThan(0);
      renderer.destroy();
    }

    // 5C. Multiple calls before render(): max wins in both orders; larger active decayed cooldown preserved
    {
      const { scene } = createMockPhaserScene();
      const renderer = new PhaserDamageNumberRenderer(scene, 16, 2);

      // (340) then (100) => 340
      renderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      renderer.notifyExternalBrightBurst(100);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      renderer.render([], [], 1, 50);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Decay to 240ms, then notify smaller (100) before a 50ms frame => active decayed 190ms wins over pending 100ms
      renderer.render([], [], 1, 100);
      expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(240, 4);
      renderer.notifyExternalBrightBurst(100);
      expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(240, 4);
      renderer.render([], [], 1, 50);
      expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(190, 4);

      // Reset & test reverse order: (100) then (340) => 340
      renderer.clear();
      renderer.notifyExternalBrightBurst(100);
      renderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      renderer.render([], [], 1, 50);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      renderer.destroy();
    }

    // 5D. Upper clamp (1e9 -> 340ms, no permanent lockout) & invalid input sanitization (Infinity/NaN/-50/0 -> 0)
    {
      const { scene, baseGfx } = createMockPhaserScene();
      const renderer = new PhaserDamageNumberRenderer(scene, 16, 2);

      // Invalid values on fresh state yield 0
      renderer.notifyExternalBrightBurst(Number.POSITIVE_INFINITY);
      renderer.notifyExternalBrightBurst(Number.NEGATIVE_INFINITY);
      renderer.notifyExternalBrightBurst(Number.NaN);
      renderer.notifyExternalBrightBurst(-50);
      renderer.notifyExternalBrightBurst(0);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(0);

      // Huge finite cooldownMs (1e9) clamps strictly to DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS (340ms)
      renderer.notifyExternalBrightBurst(1e9);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Subsequent invalid values preserve existing 340ms pending cooldown
      renderer.notifyExternalBrightBurst(Number.POSITIVE_INFINITY);
      renderer.notifyExternalBrightBurst(Number.NaN);
      renderer.notifyExternalBrightBurst(-50);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Same-frame render suppresses and retains exactly 340ms (NOT 1e9)
      renderer.render([makeNormalDmgItem(801)], [], 1, 16.67);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // After 340ms of subsequent frames, bright accents resume normally (no permanent lockout!)
      renderer.render([makeNormalDmgItem(802)], [], 1, DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);
      expect(baseGfx.rects.length).toBeGreaterThan(0);
      renderer.destroy();
    }

    // 5E. clear() and destroy() between notifyExternalBrightBurst(340) and render() reset pendingExternalBrightCdMs
    {
      const { scene, baseGfx } = createMockPhaserScene();
      const renderer = new PhaserDamageNumberRenderer(scene, 16, 2);

      renderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      renderer.clear();
      expect(renderer.globalBrightCooldownRemainingMs).toBe(0);

      // Next render immediately opens a bright burst (pending external gate was cleared)
      renderer.render([makeNormalDmgItem(901)], [], 1, 16.67);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);
      expect(baseGfx.rects.length).toBeGreaterThan(0);

      // destroy() with queued pending cooldown resets getter to 0 and makes subsequent notify a no-op
      renderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      renderer.destroy();
      expect(renderer.globalBrightCooldownRemainingMs).toBe(0);
      renderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(0);
    }
  });
});
