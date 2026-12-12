import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  drawTurretShowcaseModal,
  type ShowcaseModalRenderOptions,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_LANE_RECT,
  SHOWCASE_MAX_HIT_POPUPS,
  SHOWCASE_TURRET_X,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
  type ShowcaseDummyView,
  type ShowcaseHitPopupView,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import {
  drawBurnZone,
  type BurnZoneSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';
import {
  CLIMAX_OUTRO_BANNER_PLATE_HEX,
  CLIMAX_OUTRO_DAWN_FLASH_HEX,
  CLIMAX_OUTRO_DAWN_PEAK_HEX,
  CLIMAX_OUTRO_DAWN_STEADY_HEX,
  CLIMAX_OUTRO_MAX_WASH_ALPHA,
  CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y,
  CLIMAX_OUTRO_PLAYFIELD_TOP_Y,
  CLIMAX_OUTRO_VEIL_BG_HEX,
  CLIMAX_OUTRO_WORLD_WIDTH,
  ClimaxVictoryOutroController,
  drawClimaxTideRecede,
  type ClimaxVictoryOutroSnapshot,
  type VictoryOutroGraphicsLike,
} from '../src/render/victoryOutro.ts';

// ---------------------------------------------------------------------------
// Shared Constants, Luminance, Geometry & Recording Spy Helpers
// ---------------------------------------------------------------------------

const LANE_LEFT = SHOWCASE_LANE_RECT.x;
const LANE_RIGHT = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w;
const LANE_TOP = SHOWCASE_LANE_RECT.y;
const LANE_BOTTOM = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h;

const SHOWCASE_LANE_CLIP: TurretClipBounds = {
  minX: LANE_LEFT,
  maxX: LANE_RIGHT,
  minY: LANE_TOP,
  maxY: LANE_BOTTOM,
};

const BURN_CHAR_OUTER_HEX = 0x141316;
const BURN_CHAR_INNER_HEX = 0x221714;
const GROUND_CUE_BACKING_HEX = 0x0d1015;
const DARK_BURN_HEXES = new Set<number>([
  BURN_CHAR_OUTER_HEX,
  BURN_CHAR_INNER_HEX,
  GROUND_CUE_BACKING_HEX,
]);

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function hexRelativeLuminance(hex: number): number {
  return rgbLuminance((hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff);
}

function blendFloatLum(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  return rgbLuminance(fr * a + br * (1 - a), fg * a + bg * (1 - a), fb * a + bb * (1 - a));
}

function blend8BitLum(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  return rgbLuminance(
    Math.round(fr * a + br * (1 - a)),
    Math.round(fg * a + bg * (1 - a)),
    Math.round(fb * a + bb * (1 - a)),
  );
}

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface RecordedStyle {
  readonly drawOrder: number;
  readonly color: number;
  readonly alpha: number;
}

class ShowcaseSpy implements GraphicsLike {
  readonly tris: RecordedTri[] = [];
  readonly rects: RecordedRect[] = [];
  readonly styles: RecordedStyle[] = [];
  readonly forbidden: string[] = [];
  nonFiniteArgs = 0;
  private color = 0xffffff;
  private alpha = 1;
  private seq = 0;

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.color = color >>> 0;
    this.alpha = alpha;
    this.styles.push({ drawOrder: this.seq, color: this.color, alpha });
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.check(lineWidth, color, alpha);
    this.forbidden.push('lineStyle');
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.check(x, y, w, h);
    this.rects.push({ order: this.seq++, color: this.color, alpha: this.alpha, x, y, w, h });
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.check(x0, y0, x1, y1, x2, y2);
    this.tris.push({
      order: this.seq++,
      color: this.color,
      alpha: this.alpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    this.forbidden.push('beginPath');
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.forbidden.push('moveTo');
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.forbidden.push('lineTo');
    return this;
  }

  strokePath(): this {
    this.forbidden.push('strokePath');
    return this;
  }

  assertClean(label: string): void {
    expect(this.forbidden, `${label}: zero WebGL strokePath/earcut calls`).toEqual([]);
    expect(this.nonFiniteArgs, `${label}: zero non-finite args`).toBe(0);
  }

  findOrphanFillStyles(): RecordedStyle[] {
    const orphans: RecordedStyle[] = [];
    const totalDraws = this.seq;
    for (let i = 0; i < this.styles.length; i += 1) {
      const curr = this.styles[i]!;
      const nextDrawOrder = i + 1 < this.styles.length ? this.styles[i + 1]!.drawOrder : totalDraws;
      if (nextDrawOrder <= curr.drawOrder) orphans.push(curr);
    }
    return orphans;
  }
}

function triKey(t: RecordedTri): string {
  return [
    t.color.toString(16),
    t.alpha.toFixed(8),
    t.x0.toFixed(6),
    t.y0.toFixed(6),
    t.x1.toFixed(6),
    t.y1.toFixed(6),
    t.x2.toFixed(6),
    t.y2.toFixed(6),
  ].join('|');
}

function makeBaseShowcaseState(
  overrides: Partial<TurretShowcaseRenderState> = {},
): TurretShowcaseRenderState {
  return {
    open: true,
    mode: 'preview',
    turretDef: TURRET_BY_ID.cinderlob,
    aimAngle: -Math.PI * 0.5,
    recoilPx: 0,
    heatRatio: 0.2,
    muzzleFlashAlpha: 0,
    elapsedMs: 420,
    dummies: [],
    projectiles: [],
    burnZones: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    statBars: [
      { label: '单发威力', ratio: 0.8, valueText: '89+灼' },
      { label: '倾泻射速', ratio: 0.3, valueText: '1.1/s' },
      { label: '贯穿 / 范围', ratio: 1.0, valueText: 'R60爆' },
      { label: '散热控温', ratio: 0.6, valueText: '18.0/s' },
    ],
    deliveryBadgeText: '延时焦区',
    ...overrides,
  };
}

function isolateBurnZoneTris(
  state: TurretShowcaseRenderState,
  opts: ShowcaseModalRenderOptions,
): { readonly spy: ShowcaseSpy; readonly burnTris: readonly RecordedTri[] } {
  const cleanState: TurretShowcaseRenderState = {
    ...state,
    dummies: [],
    projectiles: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    muzzleFlashAlpha: 0,
  };
  const baseSpy = new ShowcaseSpy();
  drawTurretShowcaseModal(baseSpy, { ...cleanState, burnZones: [] }, opts);
  baseSpy.assertClean('showcase baseline without burnZones');

  const fullSpy = new ShowcaseSpy();
  drawTurretShowcaseModal(fullSpy, cleanState, opts);
  fullSpy.assertClean('showcase with burnZones');

  const baseTriCounts = new Map<string, number>();
  for (const t of baseSpy.tris) {
    const k = triKey(t);
    baseTriCounts.set(k, (baseTriCounts.get(k) ?? 0) + 1);
  }
  const burnTris: RecordedTri[] = [];
  for (const t of fullSpy.tris) {
    const k = triKey(t);
    const rem = baseTriCounts.get(k) ?? 0;
    if (rem > 0) baseTriCounts.set(k, rem - 1);
    else burnTris.push(t);
  }
  return { spy: fullSpy, burnTris };
}

function analyzeBurnZoneOrder(tris: readonly RecordedTri[]): {
  readonly darkCount: number;
  readonly brightCount: number;
  readonly darkAfterBright: number;
  readonly lastDarkOrder: number;
  readonly firstBrightOrder: number;
} {
  let darkCount = 0;
  let brightCount = 0;
  let lastDarkOrder = -1;
  let firstBrightOrder = Number.POSITIVE_INFINITY;

  for (let i = 0; i < tris.length; i += 1) {
    const t = tris[i]!;
    const isDark = DARK_BURN_HEXES.has(t.color) || hexRelativeLuminance(t.color) < 0.02;
    if (isDark) {
      darkCount += 1;
      if (t.order > lastDarkOrder) lastDarkOrder = t.order;
    } else {
      brightCount += 1;
      if (t.order < firstBrightOrder) firstBrightOrder = t.order;
    }
  }

  let darkAfterBright = 0;
  if (Number.isFinite(firstBrightOrder)) {
    for (let i = 0; i < tris.length; i += 1) {
      const t = tris[i]!;
      const isDark = DARK_BURN_HEXES.has(t.color) || hexRelativeLuminance(t.color) < 0.02;
      if (isDark && t.order > firstBrightOrder) darkAfterBright += 1;
    }
  }
  return { darkCount, brightCount, darkAfterBright, lastDarkOrder, firstBrightOrder };
}

interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function rectsOverlap(a: RectBox, b: RectBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function computeDummyHpBarBackingBox(d: ShowcaseDummyView): RectBox {
  const r = Math.max(4, Math.min(36, d.radius));
  const margin = r + 6;
  const dx = Math.max(LANE_LEFT + margin, Math.min(LANE_RIGHT - margin, d.x));
  const dy = Math.max(LANE_TOP + margin, Math.min(LANE_BOTTOM - margin, d.y));
  const barW = Math.max(24, Math.min(SHOWCASE_LANE_RECT.w - 10, r * 2.1));
  const barX = Math.max(LANE_LEFT + 5, Math.min(LANE_RIGHT - 5 - barW, dx - barW * 0.5));
  const hpBarY = Math.max(
    LANE_TOP + (d.shieldRatio > 0 ? 8 : 3),
    Math.min(LANE_BOTTOM - 7, dy - r - (d.shieldRatio > 0 ? 11 : 9)),
  );
  return {
    left: barX - 1,
    top: hpBarY - 1,
    right: barX - 1 + (barW + 2),
    bottom: hpBarY - 1 + 6,
  };
}

function computeDummyShieldBarBackingBox(d: ShowcaseDummyView): RectBox | null {
  if (!(d.shieldRatio > 0)) return null;
  const r = Math.max(4, Math.min(36, d.radius));
  const margin = r + 6;
  const dx = Math.max(LANE_LEFT + margin, Math.min(LANE_RIGHT - margin, d.x));
  const dy = Math.max(LANE_TOP + margin, Math.min(LANE_BOTTOM - margin, d.y));
  const barW = Math.max(24, Math.min(SHOWCASE_LANE_RECT.w - 10, r * 2.1));
  const barX = Math.max(LANE_LEFT + 5, Math.min(LANE_RIGHT - 5 - barW, dx - barW * 0.5));
  const hpBarY = Math.max(LANE_TOP + 8, Math.min(LANE_BOTTOM - 7, dy - r - 11));
  const shieldY = Math.max(LANE_TOP + 3, hpBarY - 5);
  return {
    left: barX - 1,
    top: shieldY - 1,
    right: barX - 1 + (barW + 2),
    bottom: shieldY - 1 + 4,
  };
}

function computeHitPopupBox(p: ShowcaseHitPopupView): RectBox {
  const scale = p.isCrit ? 1.15 : 1;
  const halfW = (p.text.length * 4.2 + 3.5) * scale;
  const halfH = 9.5 * scale;
  return {
    left: p.x - halfW,
    top: p.y - halfH,
    right: p.x + halfW,
    bottom: p.y + halfH,
  };
}

interface OutroOp {
  readonly kind: 'rect' | 'tri';
  readonly color: number;
  readonly alpha: number;
  readonly coords: readonly number[];
}

class RecordingOutroGfx implements VictoryOutroGraphicsLike {
  readonly ops: OutroOp[] = [];
  nonFiniteArgs = 0;
  private color = 0;
  private alpha = 1;

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.color = color >>> 0;
    this.alpha = alpha;
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.check(x, y, w, h, this.color, this.alpha);
    this.ops.push({ kind: 'rect', color: this.color, alpha: this.alpha, coords: [x, y, w, h] });
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.check(x0, y0, x1, y1, x2, y2, this.color, this.alpha);
    this.ops.push({
      kind: 'tri',
      color: this.color,
      alpha: this.alpha,
      coords: [x0, y0, x1, y1, x2, y2],
    });
    return this;
  }
}

function pointInTriangleInclusive(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): boolean {
  const c0 = (x1 - x0) * (py - y0) - (y1 - y0) * (px - x0);
  const c1 = (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1);
  const c2 = (x0 - x2) * (py - y2) - (y0 - y2) * (px - x2);
  const hasNeg = c0 < -1e-9 || c1 < -1e-9 || c2 < -1e-9;
  const hasPos = c0 > 1e-9 || c1 > 1e-9 || c2 > 1e-9;
  return !(hasNeg && hasPos);
}

function pointInOp(px: number, py: number, op: OutroOp): boolean {
  if (op.kind === 'rect') {
    const x = op.coords[0]!;
    const y = op.coords[1]!;
    const w = op.coords[2]!;
    const h = op.coords[3]!;
    return px >= x && px < x + w && py >= y && py < y + h;
  }
  return pointInTriangleInclusive(
    px,
    py,
    op.coords[0]!,
    op.coords[1]!,
    op.coords[2]!,
    op.coords[3]!,
    op.coords[4]!,
    op.coords[5]!,
  );
}

function computePorterDuffCompositeAlpha(ops: readonly OutroOp[], px: number, py: number): number {
  let trans = 1;
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (pointInOp(px, py, op)) {
      trans *= 1 - Math.max(0, Math.min(1, op.alpha));
    }
  }
  return 1 - trans;
}

function extractMethodBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `method signature "${signature}" must exist`).toBeGreaterThan(-1);
  const openBrace = source.indexOf('{', start);
  expect(openBrace, `opening brace for "${signature}"`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed method body for ${signature}`);
}

// ---------------------------------------------------------------------------
// 1. R106-P1-1 [P1] — armoryShowcaseRenderer.ts Multi-BurnZone Strict 2-Pass
// ---------------------------------------------------------------------------

describe('R106-P1-1 [P1]: armoryShowcaseRenderer multi-BurnZone strict 2-Pass', () => {
  const OVERLAPPING_ZONES: readonly BurnZoneSnapshot[] = [
    { x: SHOWCASE_TURRET_X - 24, y: 336, radius: 52, remainingTicks: 145, maxTicks: 156 },
    { x: SHOWCASE_TURRET_X + 20, y: 348, radius: 54, remainingTicks: 118, maxTicks: 156 },
    { x: SHOWCASE_TURRET_X - 4, y: 306, radius: 48, remainingTicks: 88, maxTicks: 156 },
    // Oversized radius near lane left edge exercises clampedBurnZoneScratch + SHOWCASE_LANE_CLIP_BOUNDS
    { x: LANE_LEFT + 34, y: 356, radius: 75, remainingTicks: 102, maxTicks: 156 },
  ];

  const FLASH_MODES = [
    { label: '0%', flashEnabled: false, flashIntensity: 0 },
    { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
    { label: '100%', flashEnabled: true, flashIntensity: 1 },
  ] as const;

  it('draws ALL Pass-1 burnZone dark backings strictly BEFORE ALL Pass-2 bright foregrounds (darkAfterBright === 0, 0 orphan fillStyle) for 2, 3, and 4 overlapping zones across 0%/50%/100% flash & reducedMotion', () => {
    for (const count of [2, 3, 4] as const) {
      const zones = OVERLAPPING_ZONES.slice(0, count);
      for (const reducedMotion of [false, true] as const) {
        for (const mode of FLASH_MODES) {
          const tag = `N=${count} rm=${reducedMotion} flash=${mode.label}`;
          const opts: ShowcaseModalRenderOptions = {
            flashEnabled: mode.flashEnabled,
            flashIntensity: mode.flashIntensity,
            visualTimeMs: 420,
            showTurretSwitchers: false,
            reducedMotion,
          };
          const { spy, burnTris } = isolateBurnZoneTris(
            makeBaseShowcaseState({ burnZones: zones }),
            opts,
          );
          expect(spy.findOrphanFillStyles(), `${tag}: 0 orphan fillStyle`).toEqual([]);

          const orderStats = analyzeBurnZoneOrder(burnTris);
          expect(orderStats.darkCount, `${tag}: non-vacuous dark tris`).toBeGreaterThan(0);
          expect(orderStats.brightCount, `${tag}: non-vacuous bright tris`).toBeGreaterThan(0);
          expect(
            orderStats.darkAfterBright,
            `${tag}: multi-burnZone darkAfterBright=${orderStats.darkAfterBright} (lastDark=${orderStats.lastDarkOrder}, firstBright=${orderStats.firstBrightOrder})`,
          ).toBe(0);
          expect(orderStats.lastDarkOrder, `${tag}: strict Pass-1 < Pass-2 separation`).toBeLessThan(
            orderStats.firstBrightOrder,
          );

          // All burnZone triangle vertices stay inside SHOWCASE_LANE_RECT
          for (const t of burnTris) {
            for (const x of [t.x0, t.x1, t.x2]) {
              expect(x).toBeGreaterThanOrEqual(LANE_LEFT - 1e-6);
              expect(x).toBeLessThanOrEqual(LANE_RIGHT + 1e-6);
            }
            for (const y of [t.y0, t.y1, t.y2]) {
              expect(y).toBeGreaterThanOrEqual(LANE_TOP - 1e-6);
              expect(y).toBeLessThanOrEqual(LANE_BOTTOM + 1e-6);
            }
          }

          // Exact multiset parity vs standalone drawBurnZone with identical lane-radius clamping
          const expectedKeys: string[] = [];
          const flashVisible = mode.flashEnabled && mode.flashIntensity > 0;
          const effFlash = flashVisible ? mode.flashIntensity : 0;
          for (const z of zones) {
            const maxR =
              Math.min(z.x - LANE_LEFT, LANE_RIGHT - z.x, z.y - LANE_TOP, LANE_BOTTOM - z.y) - 2;
            const clamped: BurnZoneSnapshot =
              z.radius > maxR ? { ...z, radius: maxR } : z;
            const refSpy = new ShowcaseSpy();
            drawBurnZone(refSpy, clamped, flashVisible, effFlash, 420, SHOWCASE_LANE_CLIP, reducedMotion, 'both');
            for (const t of refSpy.tris) expectedKeys.push(triKey(t));
          }
          expectedKeys.sort();
          const actualKeys = burnTris.map(triKey).sort();
          expect(actualKeys, `${tag}: exact triangle multiset parity`).toEqual(expectedKeys);
        }
      }
    }
  });

  it('preserves single-zone both path, skips degenerate zones safely without orphan fillStyle, and keeps live multi-zone cinderlob showcase darkAfterBright === 0', () => {
    const opts: ShowcaseModalRenderOptions = {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 420,
      showTurretSwitchers: false,
    };

    // 1. Single burnZone (N = 1) keeps exact single-pass parity (including oversized clamp)
    const singleOversized = OVERLAPPING_ZONES[3]!;
    const singleRes = isolateBurnZoneTris(
      makeBaseShowcaseState({ burnZones: [singleOversized] }),
      opts,
    );
    expect(singleRes.spy.findOrphanFillStyles()).toEqual([]);
    const singleStats = analyzeBurnZoneOrder(singleRes.burnTris);
    expect(singleStats.darkAfterBright).toBe(0);
    expect(singleStats.darkCount).toBeGreaterThan(0);
    expect(singleStats.brightCount).toBeGreaterThan(0);

    // 2. Degenerate zones mixed with 2 valid overlapping zones still execute strict 2-Pass with 0 orphans
    const mixedZones: readonly BurnZoneSnapshot[] = [
      { x: Number.NaN, y: 340, radius: 50, remainingTicks: 100, maxTicks: 156 },
      OVERLAPPING_ZONES[0]!,
      { x: LANE_LEFT - 10, y: 340, radius: 50, remainingTicks: 100, maxTicks: 156 },
      OVERLAPPING_ZONES[1]!,
      { x: 270, y: 340, radius: 0, remainingTicks: 100, maxTicks: 156 },
    ];
    const mixedRes = isolateBurnZoneTris(makeBaseShowcaseState({ burnZones: mixedZones }), opts);
    expect(mixedRes.spy.findOrphanFillStyles()).toEqual([]);
    const mixedStats = analyzeBurnZoneOrder(mixedRes.burnTris);
    expect(mixedStats.darkAfterBright).toBe(0);
    expect(mixedStats.darkCount).toBeGreaterThan(0);
    expect(mixedStats.brightCount).toBeGreaterThan(0);

    // 3. Live TurretShowcaseController ('cinderlob') reaches >= 2 concurrent overlapping burnZones
    const ctrl = new TurretShowcaseController();
    ctrl.open('cinderlob', 'preview');
    let multiZoneFramesVerified = 0;
    for (let tick = 0; tick < 240; tick += 1) {
      ctrl.setManualAim(SHOWCASE_TURRET_X + (tick % 2 === 0 ? -16 : 16), 336);
      ctrl.step(16);
      const st = ctrl.getRenderState();
      if (st.burnZones.length >= 2) {
        const res = isolateBurnZoneTris(st, opts);
        expect(res.spy.findOrphanFillStyles(), `live cinderlob tick=${tick}: 0 orphan fillStyle`).toEqual([]);
        const stats = analyzeBurnZoneOrder(res.burnTris);
        expect(stats.darkAfterBright, `live cinderlob tick=${tick}: darkAfterBright === 0`).toBe(0);
        multiZoneFramesVerified += 1;
        if (multiZoneFramesVerified >= 5) break;
      }
    }
    expect(multiZoneFramesVerified, 'non-vacuous live cinderlob multi-burnZone frames').toBeGreaterThanOrEqual(5);
  });
});

// ---------------------------------------------------------------------------
// 2. R106-P1-3 [P1] — turretShowcase.ts Cross-Frame Knockback HitPopup Reconcile
// ---------------------------------------------------------------------------

describe('R106-P1-3 [P1]: turretShowcase cross-frame combo knockback reconciles ALL active hitPopups', () => {
  function assertAllActivePopupsClearOfBars(
    state: TurretShowcaseRenderState,
    label: string,
  ): void {
    const popups = state.hitPopups;
    const liveDummies = state.dummies.filter((d) => d.alive);

    expect(popups.length, `${label}: popup cap`).toBeLessThanOrEqual(SHOWCASE_MAX_HIT_POPUPS);

    for (let i = 0; i < popups.length; i += 1) {
      const a = popups[i]!;
      const boxA = computeHitPopupBox(a);

      expect(boxA.left, `${label} popup#${i} "${a.text}" left >= LANE_LEFT`).toBeGreaterThanOrEqual(LANE_LEFT);
      expect(boxA.right, `${label} popup#${i} "${a.text}" right <= LANE_RIGHT`).toBeLessThanOrEqual(LANE_RIGHT);
      expect(boxA.top, `${label} popup#${i} "${a.text}" top >= LANE_TOP`).toBeGreaterThanOrEqual(LANE_TOP);
      expect(boxA.bottom, `${label} popup#${i} "${a.text}" bottom <= LANE_BOTTOM`).toBeLessThanOrEqual(LANE_BOTTOM);

      // Pairwise non-overlap among ALL active popups
      for (let j = i + 1; j < popups.length; j += 1) {
        const b = popups[j]!;
        const boxB = computeHitPopupBox(b);
        expect(
          rectsOverlap(boxA, boxB),
          `${label}: popup "${a.text}"(${a.x.toFixed(1)},${a.y.toFixed(1)}) overlaps popup "${b.text}"(${b.x.toFixed(1)},${b.y.toFixed(1)})`,
        ).toBe(false);
      }

      // EVERY active popup (both fresh ageMs === 0 AND aged ageMs > 0!) must clear EVERY live dummy HP & shield bar
      for (const d of liveDummies) {
        const hpBox = computeDummyHpBarBackingBox(d);
        expect(
          rectsOverlap(boxA, hpBox),
          `${label}: active popup "${a.text}" alpha=${a.alpha.toFixed(2)} [${boxA.left.toFixed(1)}..${boxA.right.toFixed(1)}, ${boxA.top.toFixed(1)}..${boxA.bottom.toFixed(1)}] overlaps live dummy#${d.id} HP bar [${hpBox.left.toFixed(1)}..${hpBox.right.toFixed(1)}, ${hpBox.top.toFixed(1)}..${hpBox.bottom.toFixed(1)}]`,
        ).toBe(false);

        const shieldBox = computeDummyShieldBarBackingBox(d);
        if (shieldBox !== null) {
          expect(
            rectsOverlap(boxA, shieldBox),
            `${label}: active popup "${a.text}" overlaps live dummy#${d.id} shield bar`,
          ).toBe(false);
        }
      }
    }
  }

  it('prevents cross-frame combo knockback from shoving live dummy HP/shield bars into ANY active (including aged) hitPopup across breach_scatter, delayed_mortar, pierce_slug, and rapid_stream', () => {
    const scratch = createTurretShowcaseRenderScratch();
    const hitPopupsRef = scratch.hitPopups;
    const cues: ShowcaseAudioCue[] = [];

    const cases: ReadonlyArray<{
      readonly turretId: 'mawbore' | 'cinderlob' | 'ridgebreaker' | 'ashrain' | 'ashlance' | 'tidereel';
      readonly modes: ReadonlyArray<'auto' | 'locked'>;
      readonly manualX: number;
      readonly manualY: number;
    }> = [
      { turretId: 'mawbore', modes: ['auto', 'locked'], manualX: SHOWCASE_TURRET_X, manualY: 345 },
      { turretId: 'cinderlob', modes: ['auto', 'locked'], manualX: SHOWCASE_TURRET_X, manualY: 340 },
      { turretId: 'ridgebreaker', modes: ['auto', 'locked'], manualX: SHOWCASE_TURRET_X, manualY: 320 },
      { turretId: 'ashrain', modes: ['auto', 'locked'], manualX: SHOWCASE_TURRET_X, manualY: 330 },
      { turretId: 'ashlance', modes: ['auto', 'locked'], manualX: SHOWCASE_TURRET_X, manualY: 310 },
      { turretId: 'tidereel', modes: ['auto', 'locked'], manualX: SHOWCASE_TURRET_X, manualY: 320 },
    ];

    let totalPopupChecks = 0;
    let totalCrossFrameKnockbackTicks = 0;

    for (const tc of cases) {
      for (const mode of tc.modes) {
        for (const damageBonusRatio of [0, 0.35] as const) {
          const ctrl = new TurretShowcaseController();
          ctrl.open(tc.turretId, 'preview', { damageBonusRatio });
          let prevDummyPos = new Map(ctrl.getRenderState().dummies.map((d) => [d.id, { x: d.x, y: d.y }]));

          for (let tick = 1; tick <= 260; tick += 1) {
            if (mode === 'locked') {
              ctrl.setManualAim(tc.manualX, tc.manualY);
            }
            ctrl.stepInto(16, cues);
            const st = ctrl.fillRenderState(scratch);
            expect(scratch.hitPopups).toBe(hitPopupsRef);

            const label = `${tc.turretId}-${mode}+${damageBonusRatio} tick=${tick} t=${st.elapsedMs}ms`;
            assertAllActivePopupsClearOfBars(st, label);
            totalPopupChecks += st.hitPopups.length;

            // Track frames where a dummy suffered knockback displacement while aged popups (alpha < 1) were active
            const hasAgedPopup = st.hitPopups.some((p) => p.alpha < 0.99);
            let knocked = false;
            for (const d of st.dummies) {
              const prev = prevDummyPos.get(d.id);
              if (prev !== undefined && d.alive && Math.hypot(d.x - prev.x, d.y - prev.y) > 3.5) {
                knocked = true;
              }
            }
            if (hasAgedPopup && knocked) {
              totalCrossFrameKnockbackTicks += 1;
            }
            prevDummyPos = new Map(st.dummies.map((d) => [d.id, { x: d.x, y: d.y }]));
          }
        }
      }
    }

    expect(totalPopupChecks, 'non-vacuous active popup checks across 4 turrets').toBeGreaterThanOrEqual(500);
    expect(
      totalCrossFrameKnockbackTicks,
      'non-vacuous cross-frame knockback frames with aged active popups',
    ).toBeGreaterThanOrEqual(15);
  });

  it('keeps reconcileFreshHitPopups zero-GC and removes the ageMs !== 0 skip in src/game/turretShowcase.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/game/turretShowcase.ts'), 'utf8');
    const body = extractMethodBody(src, 'private reconcileFreshHitPopups(');

    expect(body).not.toMatch(/h\.ageMs\s*!==\s*0/);
    expect(body).not.toMatch(/\bnew\s+[A-Za-z_$]/);
    expect(body).not.toContain('=>');
    expect(body).not.toMatch(/\bfunction\b/);
    expect(body).not.toContain('`');
    expect(body).not.toMatch(/\.(map|filter|reduce|slice|splice|concat|flatMap|push|unshift)\s*\(/);
    expect(body).not.toMatch(/\b(Object|Array)\./);
  });
});

// ---------------------------------------------------------------------------
// 3. R106-P2-1 [P2] — victoryOutro.ts Sub-item A (flashEnabled=false) & Sub-item B (<= 0.42 composite)
// ---------------------------------------------------------------------------

describe('R106-P2-1A [P2]: drawClimaxTideRecede respects snapshot.flashEnabled === false when no Flash override is passed', () => {
  it('fails closed to exact 0% steady (zero 0xfbbf24/0xfde047 and zero 2.1x washAlpha leak) when snapshot.flashEnabled === false with flashFactor: 1 or undefined (both 2-arg and { reducedMotion } override)', () => {
    for (const elapsedMs of [2200, 3800] as const) {
      const onCtrl = new ClimaxVictoryOutroController();
      onCtrl.start(true, { flashEnabled: true, flashIntensity: 1 });
      const refOn = onCtrl.update(elapsedMs, { flashEnabled: true, flashIntensity: 1 });

      const gSteady = new RecordingOutroGfx();
      drawClimaxTideRecede(gSteady, refOn, { flashEnabled: false, flashIntensity: 0 });
      const gSteadyRm = new RecordingOutroGfx();
      drawClimaxTideRecede(gSteadyRm, refOn, {
        flashEnabled: false,
        flashIntensity: 0,
        reducedMotion: true,
      });

      const gOn = new RecordingOutroGfx();
      drawClimaxTideRecede(gOn, refOn);
      // Non-vacuous: ON differs strongly from OFF (0.38..0.40 vs 0.18 in Act 2, 0.22..0.24 vs 0.10 in Act 3)
      expect(gOn.ops).not.toEqual(gSteady.ops);
      expect(gOn.ops[0]!.alpha).toBeGreaterThan(gSteady.ops[0]!.alpha * 1.8);

      const inconsistentSnapshots: ReadonlyArray<{
        readonly label: string;
        readonly snap: ClimaxVictoryOutroSnapshot;
      }> = [
        {
          label: 'flashEnabled=false & flashFactor=1',
          snap: { ...refOn, flashEnabled: false, flashFactor: 1 },
        },
        {
          label: 'flashEnabled=false & flashFactor=undefined',
          snap: {
            ...refOn,
            flashEnabled: false,
            flashFactor: undefined as unknown as number,
          },
        },
      ];

      for (const tc of inconsistentSnapshots) {
        // 1. 2-arg call (no accessibility override)
        const g2Arg = new RecordingOutroGfx();
        drawClimaxTideRecede(g2Arg, tc.snap);
        expect(g2Arg.nonFiniteArgs, `t=${elapsedMs}ms ${tc.label} 2-arg: 0 non-finite`).toBe(0);
        expect(g2Arg.ops, `t=${elapsedMs}ms ${tc.label} 2-arg: exact 0% steady parity`).toEqual(
          gSteady.ops,
        );
        for (const op of g2Arg.ops) {
          expect(op.color).not.toBe(CLIMAX_OUTRO_DAWN_FLASH_HEX);
          expect(op.color).not.toBe(CLIMAX_OUTRO_DAWN_PEAK_HEX);
        }

        // 2. 3-arg call with ONLY { reducedMotion: true } (!hasFlashOverride)
        const gRmOnly = new RecordingOutroGfx();
        drawClimaxTideRecede(gRmOnly, tc.snap, { reducedMotion: true });
        expect(gRmOnly.nonFiniteArgs, `t=${elapsedMs}ms ${tc.label} RM-only: 0 non-finite`).toBe(0);
        expect(
          gRmOnly.ops,
          `t=${elapsedMs}ms ${tc.label} RM-only: exact 0% steady + RM parity (no 2.1x washAlpha leak)`,
        ).toEqual(gSteadyRm.ops);
        for (const op of gRmOnly.ops) {
          expect(op.color).not.toBe(CLIMAX_OUTRO_DAWN_FLASH_HEX);
          expect(op.color).not.toBe(CLIMAX_OUTRO_DAWN_PEAK_HEX);
        }
      }
    }
  });
});

describe('R106-P2-1B [P2]: drawClimaxTideRecede Porter-Duff composite dawn wash alpha strictly <= CLIMAX_OUTRO_MAX_WASH_ALPHA (0.42) at EVERY pixel', () => {
  it('keeps Porter-Duff composite alpha of dawn wash bands + sunrise rays + horizon ribbon strictly <= 0.42 across all pixels (including y=66..70 at x=270), preserves Band 0 calls[0].alpha === washAlpha * 0.88, and maintains strict 0%..100% monotonicity', () => {
    const extractDawnWashOps = (ops: readonly OutroOp[]): readonly OutroOp[] => {
      // Dawn wash block emits: 5 band rects + 3 sunrise ray triangles + 1 horizon ribbon rect = first 9 ops
      // Verify all 9 are strictly dawn wash primitives (rects/tris before ash curtain/motes/banner).
      const dawnOps = ops.slice(0, 9);
      expect(dawnOps.length).toBe(9);
      for (let i = 0; i < 5; i += 1) expect(dawnOps[i]!.kind).toBe('rect');
      for (let i = 5; i < 8; i += 1) expect(dawnOps[i]!.kind).toBe('tri');
      expect(dawnOps[8]!.kind).toBe('rect');
      return dawnOps;
    };

    const assertEveryPixelUnderCap = (dawnOps: readonly OutroOp[], label: string): number => {
      let maxComposite = 0;
      let worstX = 0;
      let worstY = 0;

      // Dense coverage of critical y=66..74 horizon break + Band 0/1/2/3/4 & all ray overlaps
      const sampleYs: number[] = [];
      for (let y = CLIMAX_OUTRO_PLAYFIELD_TOP_Y; y <= 76; y += 0.5) sampleYs.push(y);
      for (let y = 80; y < CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y; y += 10) sampleYs.push(y + 0.5);

      const sampleXs: number[] = [
        0.5, 48.5, 100.5, 146.5, 190.5, 230.5, 267.5, 268.0, 268.5, 269.5, 270.0, 270.5, 271.5,
        272.0, 272.5, 310.5, 350.5, 394.5, 440.5, 492.5, 539.5,
      ];

      for (const py of sampleYs) {
        for (const px of sampleXs) {
          const comp = computePorterDuffCompositeAlpha(dawnOps, px, py);
          if (comp > maxComposite) {
            maxComposite = comp;
            worstX = px;
            worstY = py;
          }
        }
      }

      expect(
        maxComposite,
        `${label}: worst-case Porter-Duff composite alpha=${maxComposite.toFixed(6)} at (${worstX}, ${worstY}) must be <= ${CLIMAX_OUTRO_MAX_WASH_ALPHA}`,
      ).toBeLessThanOrEqual(CLIMAX_OUTRO_MAX_WASH_ALPHA);
      return maxComposite;
    };

    // 1. Live controller Act 2 peak breath (washAlpha up to 0.40) & Act 3 settlement
    const peakCheckpoints = [1833, 2100, 2200, 2400, 2700, 3800] as const;
    for (const ms of peakCheckpoints) {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, DEFAULT_ACCESSIBILITY);
      const snap = ctrl.update(ms, DEFAULT_ACCESSIBILITY);
      const g = new RecordingOutroGfx();
      drawClimaxTideRecede(g, snap, DEFAULT_ACCESSIBILITY);
      const dawnOps = extractDawnWashOps(g.ops);

      // Explicit check at the exact R106 counterexample pixel (270, 68)
      const horizonCenterComp = computePorterDuffCompositeAlpha(dawnOps, 270, 68);
      expect(
        horizonCenterComp,
        `t=${ms}ms (270, 68) horizon composite alpha=${horizonCenterComp.toFixed(4)} <= 0.42`,
      ).toBeLessThanOrEqual(CLIMAX_OUTRO_MAX_WASH_ALPHA);

      assertEveryPixelUnderCap(dawnOps, `controller t=${ms}ms`);
    }

    // 2. Hard clamp ceiling snapshot: dawnWashAlpha = CLIMAX_OUTRO_MAX_WASH_ALPHA (0.42)
    const ceilingCtrl = new ClimaxVictoryOutroController();
    ceilingCtrl.start(true, DEFAULT_ACCESSIBILITY);
    const ceilingSnap: ClimaxVictoryOutroSnapshot = {
      ...ceilingCtrl.update(2200, DEFAULT_ACCESSIBILITY),
      dawnWashAlpha: CLIMAX_OUTRO_MAX_WASH_ALPHA,
    };
    const gCeiling = new RecordingOutroGfx();
    drawClimaxTideRecede(gCeiling, ceilingSnap);
    const ceilingDawnOps = extractDawnWashOps(gCeiling.ops);
    const ceilingWorst = assertEveryPixelUnderCap(ceilingDawnOps, 'ceiling dawnWashAlpha=0.42');
    expect(ceilingWorst, 'non-vacuous peak composite alpha > 0.35').toBeGreaterThan(0.35);

    // 3. Compatibility check: Band 0 remains calls[0] with alpha === washAlpha * 0.88 at Flash-OFF
    const offCtrl = new ClimaxVictoryOutroController();
    offCtrl.start(true, { flashEnabled: false, flashIntensity: 0 });
    const offSnap = offCtrl.update(2200, { reducedMotion: true });
    const gOff = new RecordingOutroGfx();
    drawClimaxTideRecede(gOff, offSnap, { reducedMotion: true });
    expect(gOff.ops[0]!.kind).toBe('rect');
    expect(gOff.ops[0]!.color).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);
    expect(gOff.ops[0]!.alpha).toBeCloseTo(0.18 * 0.88, 6);

    // 4. Full 101-step (0%..100%) raw, float, and 8-bit monotonicity across all 9 dawn ops
    const dawnByPct: (readonly OutroOp[])[] = [];
    for (let pct = 0; pct <= 100; pct += 1) {
      const a11y = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: pct > 0,
        flashIntensity: pct / 100,
      };
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, a11y);
      const snap = ctrl.update(2400, a11y);
      const g = new RecordingOutroGfx();
      drawClimaxTideRecede(g, snap, a11y);
      const dawnOps = extractDawnWashOps(g.ops);
      dawnByPct.push(dawnOps);
      expect(computePorterDuffCompositeAlpha(dawnOps, 270, 68)).toBeLessThanOrEqual(
        CLIMAX_OUTRO_MAX_WASH_ALPHA,
      );
      expect(computePorterDuffCompositeAlpha(dawnOps, 270, 100)).toBeLessThanOrEqual(
        CLIMAX_OUTRO_MAX_WASH_ALPHA,
      );
    }

    for (let pct = 1; pct <= 100; pct += 1) {
      const prev = dawnByPct[pct - 1]!;
      const curr = dawnByPct[pct]!;
      for (let i = 0; i < curr.length; i += 1) {
        const pc = prev[i]!;
        const cc = curr[i]!;
        expect(cc.alpha, `dawn op[${i}] alpha non-decreasing ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(
          pc.alpha - 1e-12,
        );
        expect(
          hexRelativeLuminance(cc.color),
          `dawn op[${i}] raw lum ${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(hexRelativeLuminance(pc.color) - 1e-12);
        for (const bg of [CLIMAX_OUTRO_VEIL_BG_HEX, CLIMAX_OUTRO_BANNER_PLATE_HEX] as const) {
          expect(
            blendFloatLum(cc.color, cc.alpha, bg),
            `dawn op[${i}] float lum ${pct - 1}%->${pct}% over 0x${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(blendFloatLum(pc.color, pc.alpha, bg) - 1e-12);
          expect(
            blend8BitLum(cc.color, cc.alpha, bg),
            `dawn op[${i}] 8-bit lum ${pct - 1}%->${pct}% over 0x${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(blend8BitLum(pc.color, pc.alpha, bg) - 1e-12);
        }
      }
    }
    // Strictly covers full horizontal span [0, 540] and vertical span [66, 820] without gaps
    expect(ceilingDawnOps[8]!.coords).toEqual([0, CLIMAX_OUTRO_PLAYFIELD_TOP_Y, CLIMAX_OUTRO_WORLD_WIDTH, 4]);
    expect(ceilingDawnOps[0]!.coords[1]).toBe(CLIMAX_OUTRO_PLAYFIELD_TOP_Y + 4);
  });
});
