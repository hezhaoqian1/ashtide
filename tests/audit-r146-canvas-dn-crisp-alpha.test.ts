import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { RenderWorldSnapshot } from '../src/render/contracts.ts';
import type { DamageNumberItem, DamageNumberTier } from '../src/render/damageNumbers.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  resolveCrispDamageNumberAlpha,
  resolveCritPlateInteriorFillScale,
  resolveCritTabBackingAlpha,
} from '../src/render/phaserDamageNumbers.ts';

type Point2D = readonly [number, number];

const CRIT_PLATE_BG_CSS = PALETTE.damageNumber.critPlateBg.toUpperCase();
const CRIT_GOLD_CSS = PALETTE.damageNumber.critGold.toUpperCase();
const CRIT_ACCENT_CSS = PALETTE.damageNumber.critAccent.toUpperCase();
const STROKE_CSS = PALETTE.damageNumber.stroke.toUpperCase();
const ARMORED_TICK_CSS = PALETTE.damageNumber.armoredTick.toUpperCase();

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect' | 'fillText' | 'strokeText';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly points: readonly Point2D[];
  readonly rect?: readonly [number, number, number, number];
  readonly text?: string;
  readonly tx: number;
  readonly ty: number;
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
  readonly getFontWrites: () => number;
} {
  const ops: SpyOp[] = [];
  let seq = 0;
  let nanCalls = 0;
  let fontWrites = 0;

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
    sx: number;
    sy: number;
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
    sx: 1,
    sy: 1,
  };
  const stack: CtxState[] = [];
  let curPts: Point2D[] = [];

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
      fontWrites += 1;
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
    },
    scale(x: number, y: number): void {
      checkFinite(x, y);
      st.sx *= x;
      st.sy *= y;
    },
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
    arc(x: number, y: number, r: number, a0: number, a1: number): void {
      checkFinite(x, y, r, a0, a1);
    },
    ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number): void {
      checkFinite(x, y, rx, ry, rot, a0, a1);
    },
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    roundRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    setLineDash(): void {},
    fill(): void {
      ops.push({
        order: seq++,
        op: 'fill',
        color: String(st.fillStyle),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: curPts.slice(),
        tx: st.tx,
        ty: st.ty,
      });
    },
    stroke(): void {
      ops.push({
        order: seq++,
        op: 'stroke',
        color: String(st.strokeStyle),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: curPts.slice(),
        tx: st.tx,
        ty: st.ty,
      });
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      ops.push({
        order: seq++,
        op: 'fillRect',
        color: String(st.fillStyle),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [],
        rect: [x, y, w, h],
        tx: st.tx,
        ty: st.ty,
      });
    },
    clearRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    strokeRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    fillText(text: string, x: number, y: number): void {
      checkFinite(x, y);
      ops.push({
        order: seq++,
        op: 'fillText',
        color: String(st.fillStyle),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [],
        text,
        tx: st.tx,
        ty: st.ty,
      });
    },
    strokeText(text: string, x: number, y: number): void {
      checkFinite(x, y);
      ops.push({
        order: seq++,
        op: 'strokeText',
        color: String(st.strokeStyle),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        points: [],
        text,
        tx: st.tx,
        ty: st.ty,
      });
    },
    createLinearGradient(): { addColorStop(): void } {
      return { addColorStop(): void {} };
    },
    createRadialGradient(): { addColorStop(): void } {
      return { addColorStop(): void {} };
    },
    measureText(text: string): { readonly width: number } {
      return { width: text.length * 8 };
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
    getFontWrites: () => fontWrites,
  };
}

function makeA11y(flashIntensity = 1): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: flashIntensity > 0,
    flashIntensity,
    shakeEnabled: false,
    shakeIntensity: 0,
  };
}

function makeSnapshot(elapsedMs = 100): RenderWorldSnapshot {
  return {
    tick: Math.round(elapsedMs / 16),
    width: 1280,
    height: 720,
    road: {
      left: 280,
      right: 1000,
      top: 0,
      bottom: 720,
      orientation: 'vertical',
    },
    elapsedMs,
    phase: 'combat',
    tide: 3,
    totalTides: 10,
    tideProgress: 0.4,
    kills: 24,
    turret: {
      x: 640,
      y: 650,
      aimAngle: -Math.PI / 2,
      hp: 90,
      maxHp: 100,
      heat: 15,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
  };
}

function makeDamageItem(
  id: number,
  tier: DamageNumberTier,
  overrides: Partial<DamageNumberItem> = {},
): DamageNumberItem {
  const defaultLife =
    tier === 'crit'
      ? DEFAULT_FEEL_CONFIG.damageNumbers.crit.lifetimeMs
      : tier === 'armored'
        ? DEFAULT_FEEL_CONFIG.damageNumbers.armored.lifetimeMs
        : DEFAULT_FEEL_CONFIG.damageNumbers.normal.lifetimeMs;
  return {
    id,
    text: tier === 'crit' ? '320' : tier === 'armored' ? '14' : '48',
    damage: tier === 'crit' ? 320 : tier === 'armored' ? 14 : 48,
    tier,
    x: 640,
    y: 340,
    originX: 640,
    originY: 365,
    targetId: null,
    scale: 1,
    alpha: 1,
    slashAlpha: 0,
    tiltRad: 0,
    fontSizePx: tier === 'crit' ? 28 : tier === 'armored' ? 20 : 26,
    color:
      tier === 'crit'
        ? PALETTE.damageNumber.critGold
        : tier === 'armored'
          ? PALETTE.damageNumber.armored
          : PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    boxWidth: tier === 'crit' ? 84 : 52,
    boxHeight: tier === 'crit' ? 34 : 28,
    ageMs: 20,
    lifetimeMs: defaultLife,
    comboIndex: 0,
    ...overrides,
  };
}

function renderWithItems(
  items: readonly DamageNumberItem[],
  renderer = new CanvasRenderer(),
  elapsedMs = 100,
): {
  readonly spy: ReturnType<typeof createCanvasSpy>;
  readonly renderer: CanvasRenderer;
  readonly pipe: FeedbackPipeline;
} {
  const pipe = new FeedbackPipeline({
    seed: 14601,
    accessibility: makeA11y(1),
  });
  vi.spyOn(pipe.damageNumbers, 'getActiveView').mockReturnValue(items);
  vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue([]);
  const spy = createCanvasSpy();
  renderer.render(spy.ctx, makeSnapshot(elapsedMs), pipe, {
    showAimReticle: false,
    showMinimalHud: false,
    showEnemyBars: false,
  });
  expect(spy.getSaveDepth()).toBe(0);
  expect(spy.getNanCalls()).toBe(0);
  return { spy, renderer, pipe };
}

describe('[R146-1 · P2] Canvas2D drawDamageNumbers crisp late-tail alpha cutoff & crit plate dissolve parity with WebGL', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. cuts off late-tail low-alpha normal, armored, and crit popups cleanly (0 Canvas2D draws) and shapes mid-tail alpha identically to resolveCrispDamageNumberAlpha', () => {
    const normalFadeStart = DEFAULT_FEEL_CONFIG.damageNumbers.fadeOutStartRatio; // 0.71
    const critFadeStart = normalFadeStart + 0.03; // 0.74

    // 1A. Late-tail items that snap to 0 under resolveCrispDamageNumberAlpha must emit ZERO draw ops
    const normalTailP = 0.9;
    const normalTailRaw = (1 - normalTailP) / (1 - normalFadeStart);
    expect(resolveCrispDamageNumberAlpha(normalTailRaw, 680 * normalTailP, 680, 'normal')).toBe(0);

    const armoredTailP = 0.9;
    const armoredTailRaw = (1 - armoredTailP) / (1 - normalFadeStart);
    expect(resolveCrispDamageNumberAlpha(armoredTailRaw, 540 * armoredTailP, 540, 'armored')).toBe(0);

    const critTailP = 0.87;
    const critTailRaw = (1 - critTailP) / (1 - critFadeStart);
    expect(resolveCrispDamageNumberAlpha(critTailRaw, 720 * critTailP, 720, 'crit')).toBe(0);

    const lateItems: DamageNumberItem[] = [
      makeDamageItem(14601, 'normal', {
        text: '48',
        x: 520,
        y: 320,
        ageMs: 680 * normalTailP,
        lifetimeMs: 680,
        alpha: normalTailRaw,
      }),
      makeDamageItem(14602, 'armored', {
        text: '14',
        x: 640,
        y: 340,
        ageMs: 540 * armoredTailP,
        lifetimeMs: 540,
        alpha: armoredTailRaw,
      }),
      makeDamageItem(14603, 'crit', {
        text: '320',
        x: 760,
        y: 360,
        originX: 760,
        originY: 388,
        ageMs: 720 * critTailP,
        lifetimeMs: 720,
        alpha: critTailRaw,
        slashAlpha: 0.75,
      }),
      makeDamageItem(14604, 'normal', {
        text: '99',
        x: 580,
        y: 380,
        ageMs: 20,
        lifetimeMs: 680,
        alpha: 0,
      }),
    ];

    const { spy: lateSpy, renderer: lateRenderer } = renderWithItems(lateItems);
    const lateTextOps = lateSpy.ops.filter((op) => op.op === 'fillText' || op.op === 'strokeText');
    expect(lateTextOps, 'late-tail snapped & alpha=0 items must emit zero text draws').toHaveLength(0);
    expect(lateSpy.getFontWrites(), 'skipped items must not even mutate ctx.font').toBe(0);

    // No orphan crit plate fills, armored ticks, or crit X-slash strokes emitted for snapped late-tail items
    const lateItemOps = lateSpy.ops.filter(
      (op) =>
        (Math.abs(op.tx - 520) < 1 && Math.abs(op.ty - 320) < 1) ||
        (Math.abs(op.tx - 640) < 1 && Math.abs(op.ty - 340) < 1) ||
        (Math.abs(op.tx - 760) < 1 && Math.abs(op.ty - 360) < 1) ||
        (Math.abs(op.tx - 580) < 1 && Math.abs(op.ty - 380) < 1),
    );
    expect(lateItemOps, 'snapped items must emit zero transformed Canvas2D draw ops').toHaveLength(0);
    const orphanSlashOps = lateSpy.ops.filter(
      (op) =>
        op.op === 'stroke' &&
        op.tx === 0 &&
        op.ty === 0 &&
        (op.color.toUpperCase() === CRIT_GOLD_CSS || op.color.toUpperCase() === CRIT_ACCENT_CSS),
    );
    expect(orphanSlashOps, 'snapped late-tail crit item must emit zero orphan X-slash strokes').toHaveLength(0);
    expect(lateRenderer.critSlashBrightCooldownMs, 'snapped late-tail crit item must not consume bright cooldown').toBe(0);

    // 1B. Mid-tail items above cutoff draw with exact shaped resolveCrispDamageNumberAlpha (steeper than linear rawAlpha)
    const normalMidAge = 580; // 580/680 ≈ 0.8529
    const normalMidRaw = (1 - normalMidAge / 680) / (1 - normalFadeStart);
    const expectedNormalMid = resolveCrispDamageNumberAlpha(normalMidRaw, normalMidAge, 680, 'normal');
    expect(expectedNormalMid).toBeGreaterThanOrEqual(0.312);
    expect(expectedNormalMid).toBeLessThan(normalMidRaw - 0.05);

    const armoredMidAge = 540 * 0.85;
    const armoredMidRaw = (1 - 0.85) / (1 - normalFadeStart);
    const expectedArmoredMid = resolveCrispDamageNumberAlpha(armoredMidRaw, armoredMidAge, 540, 'armored');
    expect(expectedArmoredMid).toBeGreaterThanOrEqual(0.312);
    expect(expectedArmoredMid).toBeLessThan(armoredMidRaw - 0.05);

    const { spy: midSpy } = renderWithItems([
      makeDamageItem(14611, 'normal', {
        text: '55',
        x: 520,
        y: 320,
        ageMs: normalMidAge,
        lifetimeMs: 680,
        alpha: normalMidRaw,
      }),
      makeDamageItem(14612, 'armored', {
        text: '16',
        x: 660,
        y: 320,
        ageMs: armoredMidAge,
        lifetimeMs: 540,
        alpha: armoredMidRaw,
      }),
    ]);

    const normalFillText = midSpy.ops.find((op) => op.op === 'fillText' && op.text === '55');
    const armoredFillText = midSpy.ops.find((op) => op.op === 'fillText' && op.text === '16');
    const armoredTickStroke = midSpy.ops.find(
      (op) =>
        op.op === 'stroke' &&
        op.color.toUpperCase() === ARMORED_TICK_CSS &&
        Math.abs(op.tx - 660) < 1 &&
        Math.abs(op.ty - 320) < 1,
    );
    expect(normalFillText).toBeDefined();
    expect(normalFillText!.alpha).toBeCloseTo(expectedNormalMid, 6);
    expect(armoredFillText).toBeDefined();
    expect(armoredFillText!.alpha).toBeCloseTo(expectedArmoredMid, 6);
    expect(armoredTickStroke).toBeDefined();
    expect(armoredTickStroke!.alpha).toBeCloseTo(expectedArmoredMid * 0.98, 6);
  });

  it('2. aligns Canvas2D crit plate interior dissolve (resolveCritPlateInteriorFillScale) and "暴击" tab backing (resolveCritTabBackingAlpha) across hold, dissolve (0.65..0.75), and hollow (0.32..0.65) windows with strict 2-Pass order', () => {
    const critFadeStart = DEFAULT_FEEL_CONFIG.damageNumbers.fadeOutStartRatio + 0.03; // 0.74
    const life = 720;

    // 2A. Hold plateau (alpha = 1.0): full obsidian fill (0.72), left bar (1.0), tab backing (0.90), 6 Pass-1 before 6 Pass-2
    {
      const { spy } = renderWithItems([
        makeDamageItem(14621, 'crit', { text: '320', ageMs: 200, lifetimeMs: life, alpha: 1 }),
      ]);
      const cardOps = spy.ops.filter((op) => Math.abs(op.tx - 640) < 1 && Math.abs(op.ty - 340) < 1);
      const obsidianFill = cardOps.find(
        (op) => op.op === 'fill' && op.color.toUpperCase() === CRIT_PLATE_BG_CSS && op.points.length === 8,
      );
      const leftBar = cardOps.find(
        (op) => op.op === 'fillRect' && op.color.toUpperCase() === CRIT_ACCENT_CSS,
      );
      const tabBkFill = cardOps.find(
        (op) => op.op === 'fill' && op.color.toUpperCase() === STROKE_CSS && op.points.length === 4,
      );
      const tabBkStroke = cardOps.find(
        (op) => op.op === 'stroke' && op.color.toUpperCase() === STROKE_CSS && op.points.length === 4,
      );
      expect(obsidianFill).toBeDefined();
      expect(obsidianFill!.alpha).toBeCloseTo(0.72, 6);
      expect(leftBar).toBeDefined();
      expect(leftBar!.alpha).toBeCloseTo(1, 6);
      expect(tabBkFill).toBeDefined();
      expect(tabBkFill!.alpha).toBeCloseTo(0.9, 6);
      expect(tabBkStroke).toBeDefined();
      expect(tabBkStroke!.alpha).toBeCloseTo(0.9, 6);
    }

    // 2B. Dissolve transition window (drawAlpha ≈ 0.70 ∈ (0.65, 0.75))
    {
      const targetProgress = 0.785;
      const rawAlpha = (1 - targetProgress) / (1 - critFadeStart);
      const drawAlpha = resolveCrispDamageNumberAlpha(rawAlpha, life * targetProgress, life, 'crit');
      const interiorScale = resolveCritPlateInteriorFillScale(drawAlpha);
      const expectedTabBacking = resolveCritTabBackingAlpha(drawAlpha);
      expect(drawAlpha).toBeGreaterThan(0.65);
      expect(drawAlpha).toBeLessThan(0.75);
      expect(interiorScale).toBeGreaterThan(0);
      expect(interiorScale).toBeLessThan(1);
      expect(expectedTabBacking).toBeGreaterThan(0.9 * drawAlpha + 0.05);

      const { spy } = renderWithItems([
        makeDamageItem(14622, 'crit', {
          text: '320',
          ageMs: life * targetProgress,
          lifetimeMs: life,
          alpha: rawAlpha,
        }),
      ]);
      const cardOps = spy.ops.filter((op) => Math.abs(op.tx - 640) < 1 && Math.abs(op.ty - 340) < 1);
      const obsidianFill = cardOps.find(
        (op) => op.op === 'fill' && op.color.toUpperCase() === CRIT_PLATE_BG_CSS && op.points.length === 8,
      );
      const leftBar = cardOps.find(
        (op) => op.op === 'fillRect' && op.color.toUpperCase() === CRIT_ACCENT_CSS,
      );
      const tabBkFill = cardOps.find(
        (op) => op.op === 'fill' && op.color.toUpperCase() === STROKE_CSS && op.points.length === 4,
      );
      const tabBkStroke = cardOps.find(
        (op) => op.op === 'stroke' && op.color.toUpperCase() === STROKE_CSS && op.points.length === 4,
      );
      const goldBorder = cardOps.find(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === CRIT_GOLD_CSS &&
          op.points.length === 8 &&
          Math.abs(op.lineWidth - 1.8) < 0.05,
      );

      expect(obsidianFill, 'dissolve window retains fading obsidian fill').toBeDefined();
      expect(obsidianFill!.alpha).toBeCloseTo(0.72 * drawAlpha * interiorScale, 6);
      expect(leftBar, 'dissolve window retains fading left energy bar').toBeDefined();
      expect(leftBar!.alpha).toBeCloseTo(drawAlpha * interiorScale, 6);
      expect(tabBkFill).toBeDefined();
      expect(tabBkFill!.alpha).toBeCloseTo(expectedTabBacking, 6);
      expect(tabBkStroke).toBeDefined();
      expect(tabBkStroke!.alpha).toBeCloseTo(expectedTabBacking, 6);
      expect(goldBorder).toBeDefined();
      expect(goldBorder!.alpha).toBeCloseTo(drawAlpha, 6);

      // Strict 2-Pass order preserved
      const pass1Dark = cardOps.filter(
        (op) =>
          (op.op === 'fill' || op.op === 'stroke') &&
          (op.color.toUpperCase() === CRIT_PLATE_BG_CSS || op.color.toUpperCase() === STROKE_CSS),
      );
      const pass2Bright = cardOps.filter(
        (op) =>
          (op.op === 'fill' || op.op === 'stroke' || op.op === 'fillRect') &&
          (op.color.toUpperCase() === CRIT_GOLD_CSS || op.color.toUpperCase() === CRIT_ACCENT_CSS),
      );
      expect(Math.max(...pass1Dark.map((o) => o.order))).toBeLessThan(
        Math.min(...pass2Bright.map((o) => o.order)),
      );
    }

    // 2C. Hollow tail window (drawAlpha ∈ [0.32, 0.65]): interior slab & left energy bar vanish completely (0 ops),
    //     while hollow perimeter backing + gold border + '暴击' tab with sqrt-firm backing & digits stay crisp
    {
      const targetProgress = 0.82;
      const rawAlpha = (1 - targetProgress) / (1 - critFadeStart);
      const drawAlpha = resolveCrispDamageNumberAlpha(rawAlpha, life * targetProgress, life, 'crit');
      const expectedTabBacking = resolveCritTabBackingAlpha(drawAlpha);
      expect(drawAlpha).toBeGreaterThanOrEqual(0.32);
      expect(drawAlpha).toBeLessThanOrEqual(0.65);
      expect(resolveCritPlateInteriorFillScale(drawAlpha)).toBe(0);

      const { spy } = renderWithItems([
        makeDamageItem(14623, 'crit', {
          text: '320',
          ageMs: life * targetProgress,
          lifetimeMs: life,
          alpha: rawAlpha,
        }),
      ]);
      const cardOps = spy.ops.filter((op) => Math.abs(op.tx - 640) < 1 && Math.abs(op.ty - 340) < 1);

      const obsidianFills = cardOps.filter(
        (op) => op.op === 'fill' && op.color.toUpperCase() === CRIT_PLATE_BG_CSS,
      );
      const leftBars = cardOps.filter(
        (op) => op.op === 'fillRect' && op.color.toUpperCase() === CRIT_ACCENT_CSS,
      );
      expect(obsidianFills, 'hollow tail must omit muddy obsidian plate slab').toHaveLength(0);
      expect(leftBars, 'hollow tail must omit interior left orange energy bar').toHaveLength(0);

      const perimeterBacking = cardOps.find(
        (op) => op.op === 'stroke' && op.color.toUpperCase() === STROKE_CSS && op.points.length === 8,
      );
      const goldBorder = cardOps.find(
        (op) =>
          op.op === 'stroke' &&
          op.color.toUpperCase() === CRIT_GOLD_CSS &&
          op.points.length === 8 &&
          Math.abs(op.lineWidth - 1.8) < 0.05,
      );
      const tabBkFill = cardOps.find(
        (op) => op.op === 'fill' && op.color.toUpperCase() === STROKE_CSS && op.points.length === 4,
      );
      const tabBkStroke = cardOps.find(
        (op) => op.op === 'stroke' && op.color.toUpperCase() === STROKE_CSS && op.points.length === 4,
      );
      const badgeText = cardOps.find((op) => op.op === 'fillText' && op.text === '暴击');
      const mainText = cardOps.find((op) => op.op === 'fillText' && op.text === '320');

      expect(perimeterBacking).toBeDefined();
      expect(perimeterBacking!.alpha).toBeCloseTo(0.9 * drawAlpha, 6);
      expect(goldBorder).toBeDefined();
      expect(goldBorder!.alpha).toBeCloseTo(drawAlpha, 6);
      expect(tabBkFill).toBeDefined();
      expect(tabBkFill!.alpha).toBeCloseTo(expectedTabBacking, 6);
      expect(tabBkStroke).toBeDefined();
      expect(tabBkStroke!.alpha).toBeCloseTo(expectedTabBacking, 6);
      expect(badgeText).toBeDefined();
      expect(badgeText!.alpha).toBeCloseTo(drawAlpha, 6);
      expect(mainText).toBeDefined();
      expect(mainText!.alpha).toBeCloseTo(drawAlpha, 6);

      // Strict 2-Pass order still holds (5 remaining Pass-1 dark ops < 5 remaining Pass-2 bright ops < 4 text ops)
      const pass1Dark = cardOps.filter(
        (op) =>
          (op.op === 'fill' || op.op === 'stroke') &&
          (op.color.toUpperCase() === CRIT_PLATE_BG_CSS || op.color.toUpperCase() === STROKE_CSS),
      );
      const pass2Bright = cardOps.filter(
        (op) =>
          (op.op === 'fill' || op.op === 'stroke' || op.op === 'fillRect') &&
          (op.color.toUpperCase() === CRIT_GOLD_CSS || op.color.toUpperCase() === CRIT_ACCENT_CSS),
      );
      const textOps = cardOps.filter((op) => op.op === 'fillText' || op.op === 'strokeText');
      expect(pass1Dark).toHaveLength(5);
      expect(pass2Bright).toHaveLength(5);
      expect(textOps).toHaveLength(4);
      expect(Math.max(...pass1Dark.map((o) => o.order))).toBeLessThan(
        Math.min(...pass2Bright.map((o) => o.order)),
      );
      expect(Math.max(...pass2Bright.map((o) => o.order))).toBeLessThan(
        Math.min(...textOps.map((o) => o.order)),
      );
    }
  });

  it('3. eliminates muddy late-tail alpha draws across real FeedbackPipeline.damageNumbers lifecycle steps for all 3 tiers', () => {
    const pipe = new FeedbackPipeline({
      seed: 14630,
      accessibility: makeA11y(1),
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });
    pipe.damageNumbers.spawn({
      x: 520,
      y: 360,
      damage: 45,
      isCrit: false,
      armorMitigated: false,
      revealDelayMs: 0,
    });
    pipe.damageNumbers.spawn({
      x: 640,
      y: 360,
      damage: 12,
      isCrit: false,
      armorMitigated: true,
      revealDelayMs: 0,
    });
    pipe.damageNumbers.spawn({
      x: 760,
      y: 360,
      damage: 290,
      isCrit: true,
      armorMitigated: false,
      revealDelayMs: 0,
    });

    const renderer = new CanvasRenderer();
    let sawCutoffBeforeRemoval = false;
    let elapsedMs = 0;
    for (let step = 0; step < 50; step += 1) {
      pipe.damageNumbers.update(16);
      elapsedMs += 16;
      const active = pipe.damageNumbers.getActiveView();
      const spy = createCanvasSpy();
      renderer.render(spy.ctx, makeSnapshot(elapsedMs), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);

      for (const item of active) {
        const expected = resolveCrispDamageNumberAlpha(
          item.alpha,
          item.ageMs,
          item.lifetimeMs,
          item.tier,
        );
        const textOp = spy.ops.find((op) => op.op === 'fillText' && op.text === item.text);
        if (expected === 0) {
          sawCutoffBeforeRemoval = true;
          expect(textOp, `tier=${item.tier} age=${item.ageMs}ms must be cleanly skipped at cutoff`).toBeUndefined();
        } else {
          const minCutoff = item.tier === 'crit' ? 0.32 : 0.312;
          expect(textOp, `tier=${item.tier} age=${item.ageMs}ms must draw above cutoff`).toBeDefined();
          expect(textOp!.alpha).toBeCloseTo(expected, 6);
          expect(textOp!.alpha).toBeGreaterThanOrEqual(minCutoff - 1e-6);
        }
      }
    }
    expect(sawCutoffBeforeRemoval, 'lifecycle must exercise late-tail crisp cutoff before pool expiry').toBe(true);
  });

  it('4. preserves hold-window low-alpha synthetic items (audit-r81 contract), fails safe on non-finite inputs, and keeps short-life tail baseline strobe decisions synchronized', () => {
    // 4A. Hold-window low-alpha (ageMs: 10, lifetimeMs: 650, alpha: 0.005) retains linear alpha & zero bright burn
    const renderer = new CanvasRenderer();
    const { spy } = renderWithItems(
      [
        makeDamageItem(14641, 'normal', { ageMs: 10, lifetimeMs: 650, alpha: 0.005, text: '17' }),
        // Non-finite inputs fail safe cleanly
        makeDamageItem(14642, 'normal', {
          ageMs: Number.NaN,
          lifetimeMs: Number.NaN,
          alpha: Number.NaN,
          text: '77',
          x: 560,
        }),
        // Short-life normal item in late tail (ageMs=90, life=100, progress=0.90 -> snapped to 0) must not burn baseline cooldown
        makeDamageItem(14643, 'normal', {
          ageMs: 90,
          lifetimeMs: 100,
          alpha: 0.34,
          text: '33',
          x: 720,
        }),
      ],
      renderer,
    );

    const holdLowOp = spy.ops.find((op) => op.op === 'fillText' && op.text === '17');
    expect(holdLowOp, 'hold-window synthetic low-alpha normal item preserves linear rawAlpha').toBeDefined();
    expect(holdLowOp!.alpha).toBeCloseTo(0.005, 6);

    const nanFallbackOp = spy.ops.find((op) => op.op === 'fillText' && op.text === '77');
    expect(nanFallbackOp, 'NaN alpha/age/life falls back cleanly to 1.0').toBeDefined();
    expect(nanFallbackOp!.alpha).toBeCloseTo(1, 6);

    const shortTailOp = spy.ops.find((op) => op.op === 'fillText' && op.text === '33');
    expect(shortTailOp, 'short-life normal item in late tail is cleanly cut off').toBeUndefined();
    expect(renderer.normalBaselineBrightCooldownMs, 'snapped late-tail normal item must not burn baseline bright cooldown').toBe(0);
  });

  it('5. enforces SSOT reuse from phaserDamageNumbers.ts, zero 60Hz GC in drawDamageNumbers, and strict source hygiene', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');

    // Direct SSOT import from ./phaserDamageNumbers (no duplicated cutoff/dissolve formulas)
    expect(src).toMatch(
      /import\s*\{[\s\S]*resolveCrispDamageNumberAlpha[\s\S]*resolveCritPlateInteriorFillScale[\s\S]*resolveCritTabBackingAlpha[\s\S]*\}\s*from\s*'\.\/phaserDamageNumbers'/,
    );
    expect(src).not.toMatch(/function\s+resolveCrispDamageNumberAlpha\b/);
    expect(src).not.toMatch(/function\s+resolveCritPlateInteriorFillScale\b/);
    expect(src).not.toMatch(/function\s+resolveCritTabBackingAlpha\b/);

    // Zero-GC invariant in drawDamageNumbers
    const dmgStart = src.indexOf('function drawDamageNumbers(');
    const dmgEnd = src.indexOf('function createMinimalHudTextCache(');
    expect(dmgStart).toBeGreaterThan(-1);
    expect(dmgEnd).toBeGreaterThan(dmgStart);
    const dmgBody = src.slice(dmgStart, dmgEnd);
    expect(dmgBody).toContain('resolveCrispDamageNumberAlpha(');
    expect(dmgBody).toContain('resolveCritPlateInteriorFillScale(');
    expect(dmgBody).toContain('resolveCritTabBackingAlpha(');
    expect(dmgBody).not.toMatch(/\bnew\s+[A-Za-z_$]/);
    expect(dmgBody).not.toContain('=>');

    // Strict source hygiene on canvasRenderer.ts
    expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(src).not.toMatch(/@ts-/);
    expect(src).not.toMatch(/eslint-disable/);
    expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src).not.toMatch(/\bconsole\s*\.\s*log\b/);
    expect(src).not.toMatch(/\bwave\b|\bWave\b|\bzombie\b|僵尸|丧尸/);
  });
});
