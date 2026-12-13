import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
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
import { TURRET_VISUALS_ASPHALT_HEX, type GraphicsLike } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Constants, WCAG sRGB Luminance & Recording Spy Helpers
// ---------------------------------------------------------------------------

const LANE_LEFT = SHOWCASE_LANE_RECT.x;
const LANE_RIGHT = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w;
const LANE_TOP = SHOWCASE_LANE_RECT.y;
const LANE_BOTTOM = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h;

const TROUGH_DARK_HEX = 0x0f131a;
const HP_FILL_HEX = 0xe2e8f0;
const SHIELD_FILL_HEX = 0x7dd3fc;

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

function hexToRgb(hex: number): Rgb {
  return { r: (hex >>> 16) & 0xff, g: (hex >>> 8) & 0xff, b: hex & 0xff };
}

function rgbLuminance(c: Rgb): number {
  return 0.2126 * srgbToLinear(c.r) + 0.7152 * srgbToLinear(c.g) + 0.0722 * srgbToLinear(c.b);
}

function hexRelativeLuminance(hex: number): number {
  return rgbLuminance(hexToRgb(hex));
}

function blendRgbFloat(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  };
}

function blendRgb8(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const f = blendRgbFloat(fg, alpha, bg);
  return { r: Math.round(f.r), g: Math.round(f.g), b: Math.round(f.b) };
}

function contrastFromLum(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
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

interface StyleCall {
  readonly drawOrder: number;
  readonly color: number;
  readonly alpha: number;
}

class PolishAuditSpy implements GraphicsLike {
  readonly tris: RecordedTri[] = [];
  readonly rects: RecordedRect[] = [];
  readonly styles: StyleCall[] = [];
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

  findOrphanFillStyles(): StyleCall[] {
    const orphans: StyleCall[] = [];
    const totalDraws = this.seq;
    for (let i = 0; i < this.styles.length; i += 1) {
      const curr = this.styles[i]!;
      const nextDrawOrder = i + 1 < this.styles.length ? this.styles[i + 1]!.drawOrder : totalDraws;
      if (nextDrawOrder <= curr.drawOrder) orphans.push(curr);
    }
    return orphans;
  }

  findConsecutiveDuplicateFillStyles(): StyleCall[] {
    const dups: StyleCall[] = [];
    for (let i = 1; i < this.styles.length; i += 1) {
      const prev = this.styles[i - 1]!;
      const curr = this.styles[i]!;
      if (curr.color === prev.color && Math.abs(curr.alpha - prev.alpha) < 1e-12) {
        dups.push(curr);
      }
    }
    return dups;
  }
}

function makeShowcaseState(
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
    elapsedMs: 240,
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

function rectKey(r: RecordedRect): string {
  return [
    r.color.toString(16),
    r.alpha.toFixed(8),
    r.x.toFixed(6),
    r.y.toFixed(6),
    r.w.toFixed(6),
    r.h.toFixed(6),
  ].join('|');
}

function isolateDummyPrimitives(
  state: TurretShowcaseRenderState,
  opts: ShowcaseModalRenderOptions,
): {
  readonly spy: PolishAuditSpy;
  readonly dummyTris: readonly RecordedTri[];
  readonly dummyRects: readonly RecordedRect[];
} {
  const cleanState: TurretShowcaseRenderState = {
    ...state,
    burnZones: [],
    projectiles: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    muzzleFlashAlpha: 0,
  };
  const baseSpy = new PolishAuditSpy();
  drawTurretShowcaseModal(baseSpy, { ...cleanState, dummies: [] }, opts);
  baseSpy.assertClean('empty-dummies baseline');

  const fullSpy = new PolishAuditSpy();
  drawTurretShowcaseModal(fullSpy, cleanState, opts);
  fullSpy.assertClean('with-dummies');

  const baseTriCounts = new Map<string, number>();
  for (const t of baseSpy.tris) {
    const k = triKey(t);
    baseTriCounts.set(k, (baseTriCounts.get(k) ?? 0) + 1);
  }
  const dummyTris: RecordedTri[] = [];
  for (const t of fullSpy.tris) {
    const k = triKey(t);
    const rem = baseTriCounts.get(k) ?? 0;
    if (rem > 0) baseTriCounts.set(k, rem - 1);
    else dummyTris.push(t);
  }

  const baseRectCounts = new Map<string, number>();
  for (const r of baseSpy.rects) {
    const k = rectKey(r);
    baseRectCounts.set(k, (baseRectCounts.get(k) ?? 0) + 1);
  }
  const dummyRects: RecordedRect[] = [];
  for (const r of fullSpy.rects) {
    const k = rectKey(r);
    const rem = baseRectCounts.get(k) ?? 0;
    if (rem > 0) baseRectCounts.set(k, rem - 1);
    else dummyRects.push(r);
  }

  return { spy: fullSpy, dummyTris, dummyRects };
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

function computeDummyBodyBox(d: ShowcaseDummyView): RectBox {
  const r = Math.max(4, Math.min(36, d.radius));
  const margin = r + 6;
  const dx = Math.max(LANE_LEFT + margin, Math.min(LANE_RIGHT - margin, d.x));
  const dy = Math.max(LANE_TOP + margin, Math.min(LANE_BOTTOM - margin, d.y));
  const pad = r + 2;
  return {
    left: dx - pad,
    top: dy - pad,
    right: dx + pad,
    bottom: dy + pad,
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
// 1. Shortcoming A: High-Contrast Light Steel-Gray 1px HP/Shield Bar Trough Frame
// ---------------------------------------------------------------------------

describe('R107-A: drawShowcaseDummies 1px steel-gray HP/shield bar trough frame (strict 2-Pass, WCAG >= 3.05:1)', () => {
  it('draws a batched 1px steel-gray trough frame around every live dummy HP (and active shield) bar even at 5% and 0% HP, meeting >= 3.05:1 contrast over dark trough & asphalt while staying strictly 2-Pass with 0 orphan/duplicate fillStyle', () => {
    const dummies: readonly ShowcaseDummyView[] = [
      { id: 1, x: SHOWCASE_TURRET_X - 60, y: 304, radius: 15, hpRatio: 0.05, shieldRatio: 0, flashAlpha: 0, alive: true, armored: false },
      { id: 2, x: SHOWCASE_TURRET_X + 60, y: 300, radius: 15, hpRatio: 0, shieldRatio: 0, flashAlpha: 0.85, alive: true, armored: false },
      { id: 3, x: SHOWCASE_TURRET_X, y: 356, radius: 17, hpRatio: 0.05, shieldRatio: 0.05, flashAlpha: 0.5, alive: true, armored: true },
      // Edge-hugging dummy to verify zero lane bleed
      { id: 4, x: LANE_LEFT + 1, y: LANE_TOP + 1, radius: 15, hpRatio: 0.4, shieldRatio: 0.4, flashAlpha: 0, alive: true, armored: true },
    ];

    const flashTiers = [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1 },
    ] as const;

    let baselineFrameRects: readonly RecordedRect[] | null = null;

    for (const reducedMotion of [false, true] as const) {
      for (const tier of flashTiers) {
        const tag = `rm=${reducedMotion} flash=${tier.label}`;
        const opts: ShowcaseModalRenderOptions = {
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
          visualTimeMs: 320,
          showTurretSwitchers: false,
          reducedMotion,
        };
        const { spy, dummyTris, dummyRects } = isolateDummyPrimitives(
          makeShowcaseState({ dummies }),
          opts,
        );

        expect(spy.findOrphanFillStyles(), `${tag}: 0 orphan fillStyle`).toEqual([]);
        expect(
          spy.findConsecutiveDuplicateFillStyles(),
          `${tag}: 0 consecutive duplicate fillStyle`,
        ).toEqual([]);

        // Strict 2-Pass: all dark primitives (lum < 0.02) precede all bright primitives (lum >= 0.02)
        const allPrims = [
          ...dummyTris.map((t) => ({ order: t.order, color: t.color, alpha: t.alpha })),
          ...dummyRects.map((r) => ({ order: r.order, color: r.color, alpha: r.alpha })),
        ].sort((a, b) => a.order - b.order);
        const darkPrims = allPrims.filter((p) => hexRelativeLuminance(p.color) < 0.02);
        const brightPrims = allPrims.filter((p) => hexRelativeLuminance(p.color) >= 0.02);
        expect(darkPrims.length, `${tag}: non-vacuous Pass-1 dark prims`).toBeGreaterThan(0);
        expect(brightPrims.length, `${tag}: non-vacuous Pass-2 bright prims`).toBeGreaterThan(0);
        const firstBrightOrder = brightPrims[0]!.order;
        const darkAfterBright = darkPrims.filter((p) => p.order > firstBrightOrder).length;
        expect(darkAfterBright, `${tag}: darkAfterBright === 0`).toBe(0);

        // Identify Pass-2 trough frame rects (neither dark backing 0x0f131a nor bright fills 0xe2e8f0 / 0x7dd3fc)
        const frameRects = dummyRects.filter(
          (r) =>
            r.color !== TROUGH_DARK_HEX &&
            r.color !== HP_FILL_HEX &&
            r.color !== SHIELD_FILL_HEX,
        );
        // 4 live dummies HP bars (4*4 = 16 rects) + 2 active shield bars (2*4 = 8 rects) = 24 frame rects
        expect(frameRects.length, `${tag}: 4x4 HP frame + 2x4 shield frame rects`).toBe(24);

        // Single batched fillStyle color & alpha across ALL trough frame rects
        const frameColor = frameRects[0]!.color;
        const frameAlpha = frameRects[0]!.alpha;
        expect(hexRelativeLuminance(frameColor), `${tag}: Pass-2 bright luminance >= 0.02`).toBeGreaterThanOrEqual(0.02);
        for (const r of frameRects) {
          expect(r.color, `${tag}: uniform batched frame color`).toBe(frameColor);
          expect(r.alpha, `${tag}: uniform batched frame alpha`).toBe(frameAlpha);
          // Zero lane bleed
          expect(r.x, `${tag}: frame left >= LANE_LEFT`).toBeGreaterThanOrEqual(LANE_LEFT);
          expect(r.x + r.w, `${tag}: frame right <= LANE_RIGHT`).toBeLessThanOrEqual(LANE_RIGHT);
          expect(r.y, `${tag}: frame top >= LANE_TOP`).toBeGreaterThanOrEqual(LANE_TOP);
          expect(r.y + r.h, `${tag}: frame bottom <= LANE_BOTTOM`).toBeLessThanOrEqual(LANE_BOTTOM);
        }

        // Strict Painter's order: Pass-1 dark backings < Pass-2 trough frames < Pass-2 HP/shield bright fills
        const darkBarBgs = dummyRects.filter((r) => r.color === TROUGH_DARK_HEX);
        const brightFills = dummyRects.filter(
          (r) => r.color === HP_FILL_HEX || r.color === SHIELD_FILL_HEX,
        );
        expect(darkBarBgs.length).toBe(6); // 4 HP + 2 shield
        expect(brightFills.length).toBe(5); // 3 HP (hpRatio > 0) + 2 shield
        const maxDarkBgOrder = Math.max(...darkBarBgs.map((r) => r.order));
        const minFrameOrder = Math.min(...frameRects.map((r) => r.order));
        const maxFrameOrder = Math.max(...frameRects.map((r) => r.order));
        const minFillOrder = Math.min(...brightFills.map((r) => r.order));
        expect(maxDarkBgOrder, `${tag}: dark backings precede frames`).toBeLessThan(minFrameOrder);
        expect(maxFrameOrder, `${tag}: frames precede bright fills`).toBeLessThan(minFillOrder);

        // Every live dummy HP bar (even 5% & 0% HP!) has exact 4 non-overlapping 1px perimeter segments matching full trough width
        for (const d of dummies) {
          const hpBox = computeDummyHpBarBackingBox(d);
          const matching = frameRects.filter(
            (r) =>
              r.x >= hpBox.left - 1e-6 &&
              r.x + r.w <= hpBox.right + 1e-6 &&
              r.y >= hpBox.top - 1e-6 &&
              r.y + r.h <= hpBox.bottom + 1e-6,
          );
          expect(matching.length, `${tag}: dummy#${d.id} HP trough has 4 perimeter segments`).toBe(4);
          const fullW = hpBox.right - hpBox.left;
          const topSeg = matching.find((r) => Math.abs(r.y - hpBox.top) < 1e-6 && r.h === 1);
          const botSeg = matching.find((r) => Math.abs(r.y + r.h - hpBox.bottom) < 1e-6 && r.h === 1);
          const leftSeg = matching.find((r) => Math.abs(r.x - hpBox.left) < 1e-6 && r.w === 1);
          const rightSeg = matching.find((r) => Math.abs(r.x + r.w - hpBox.right) < 1e-6 && r.w === 1);
          expect(topSeg?.w, `${tag}: dummy#${d.id} top rail spans full trough width`).toBeCloseTo(fullW, 5);
          expect(botSeg?.w, `${tag}: dummy#${d.id} bottom rail spans full trough width`).toBeCloseTo(fullW, 5);
          expect(leftSeg?.h, `${tag}: dummy#${d.id} left cap spans inner 4px`).toBe(4);
          expect(rightSeg?.h, `${tag}: dummy#${d.id} right cap spans inner 4px`).toBe(4);

          // Interior HP fill zone (barX..barX+barW, hpBarY..hpBarY+4) has 0 overlap with frame segments
          const innerHpBox: RectBox = {
            left: hpBox.left + 1,
            top: hpBox.top + 1,
            right: hpBox.right - 1,
            bottom: hpBox.bottom - 1,
          };
          for (const seg of matching) {
            const segBox: RectBox = { left: seg.x, top: seg.y, right: seg.x + seg.w, bottom: seg.y + seg.h };
            expect(rectsOverlap(segBox, innerHpBox), `${tag}: dummy#${d.id} frame clears HP fill interior`).toBe(false);
          }

          // Active shield bar trough also gets 4 crisp 1px perimeter segments clearing inner 2px fill
          const shieldBox = computeDummyShieldBarBackingBox(d);
          if (shieldBox !== null) {
            const shMatching = frameRects.filter(
              (r) =>
                r.x >= shieldBox.left - 1e-6 &&
                r.x + r.w <= shieldBox.right + 1e-6 &&
                r.y >= shieldBox.top - 1e-6 &&
                r.y + r.h <= shieldBox.bottom + 1e-6,
            );
            expect(shMatching.length, `${tag}: dummy#${d.id} shield trough has 4 perimeter segments`).toBe(4);
          }
        }

        // WCAG >= 3.05:1 contrast (both exact float & 8-bit quantized) vs trough dark interior AND lane asphalt,
        // plus bright HP fill remains >= 3.05:1 distinct above the steel-gray frame
        const asphaltRgb = hexToRgb(TURRET_VISUALS_ASPHALT_HEX);
        const darkTroughRgb = hexToRgb(TROUGH_DARK_HEX);
        const troughCompF = blendRgbFloat(darkTroughRgb, 0.95, asphaltRgb);
        const troughComp8 = blendRgb8(darkTroughRgb, 0.95, asphaltRgb);
        const frameRgb = hexToRgb(frameColor);
        const frameOverTroughF = blendRgbFloat(frameRgb, frameAlpha, troughCompF);
        const frameOverTrough8 = blendRgb8(frameRgb, frameAlpha, troughComp8);
        const hpFillOverTroughF = blendRgbFloat(hexToRgb(HP_FILL_HEX), 0.96, troughCompF);
        const hpFillOverTrough8 = blendRgb8(hexToRgb(HP_FILL_HEX), 0.96, troughComp8);

        expect(
          contrastFromLum(rgbLuminance(frameOverTroughF), rgbLuminance(troughCompF)),
          `${tag}: frame vs composited trough >= 3.05:1 (float)`,
        ).toBeGreaterThanOrEqual(3.05);
        expect(
          contrastFromLum(rgbLuminance(frameOverTrough8), rgbLuminance(troughComp8)),
          `${tag}: frame vs composited trough >= 3.05:1 (8-bit)`,
        ).toBeGreaterThanOrEqual(3.05);
        expect(
          contrastFromLum(rgbLuminance(frameOverTroughF), rgbLuminance(darkTroughRgb)),
          `${tag}: frame vs raw 0x0f131a trough >= 3.05:1 (float)`,
        ).toBeGreaterThanOrEqual(3.05);
        expect(
          contrastFromLum(rgbLuminance(frameOverTroughF), rgbLuminance(asphaltRgb)),
          `${tag}: frame vs lane asphalt >= 3.05:1 (float)`,
        ).toBeGreaterThanOrEqual(3.05);
        expect(
          contrastFromLum(rgbLuminance(frameOverTrough8), rgbLuminance(asphaltRgb)),
          `${tag}: frame vs lane asphalt >= 3.05:1 (8-bit)`,
        ).toBeGreaterThanOrEqual(3.05);
        expect(
          contrastFromLum(rgbLuminance(hpFillOverTroughF), rgbLuminance(frameOverTroughF)),
          `${tag}: HP fill vs frame >= 3.05:1 (float)`,
        ).toBeGreaterThanOrEqual(3.05);
        expect(
          contrastFromLum(rgbLuminance(hpFillOverTrough8), rgbLuminance(frameOverTrough8)),
          `${tag}: HP fill vs frame >= 3.05:1 (8-bit)`,
        ).toBeGreaterThanOrEqual(3.05);

        // Flash- & reducedMotion-invariant steady frame geometry/color (0Hz)
        const normalized = frameRects.map(({ x, y, w, h, color, alpha }) => ({ x, y, w, h, color, alpha }));
        if (baselineFrameRects === null) {
          baselineFrameRects = frameRects;
        } else {
          const baseNorm = baselineFrameRects.map(({ x, y, w, h, color, alpha }) => ({ x, y, w, h, color, alpha }));
          expect(normalized, `${tag}: steady 0Hz frame`).toEqual(baseNorm);
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Shortcoming B1: Hit Popups Clear ALL Live Dummy Bodies + Bars (Zero GC)
// ---------------------------------------------------------------------------

describe('R107-B1: turretShowcase hitPopups avoid live dummy octagon bodies cx ± (r+2), cy ± (r+2) AND bars with zero GC', () => {
  function assertAllActivePopupsClearBodiesAndBars(
    state: TurretShowcaseRenderState,
    label: string,
  ): void {
    const popups = state.hitPopups;
    const liveDummies = state.dummies.filter((d) => d.alive);

    expect(popups.length, `${label}: popup cap`).toBeLessThanOrEqual(SHOWCASE_MAX_HIT_POPUPS);

    for (let i = 0; i < popups.length; i += 1) {
      const a = popups[i]!;
      const boxA = computeHitPopupBox(a);

      // Strictly inside SHOWCASE_LANE_RECT
      expect(boxA.left, `${label} popup#${i} "${a.text}" left >= LANE_LEFT`).toBeGreaterThanOrEqual(LANE_LEFT);
      expect(boxA.right, `${label} popup#${i} "${a.text}" right <= LANE_RIGHT`).toBeLessThanOrEqual(LANE_RIGHT);
      expect(boxA.top, `${label} popup#${i} "${a.text}" top >= LANE_TOP`).toBeGreaterThanOrEqual(LANE_TOP);
      expect(boxA.bottom, `${label} popup#${i} "${a.text}" bottom <= LANE_BOTTOM`).toBeLessThanOrEqual(LANE_BOTTOM);

      // Pairwise non-overlap among active popups
      for (let j = i + 1; j < popups.length; j += 1) {
        const b = popups[j]!;
        const boxB = computeHitPopupBox(b);
        expect(
          rectsOverlap(boxA, boxB),
          `${label}: popup "${a.text}"(${a.x.toFixed(1)},${a.y.toFixed(1)}) overlaps popup "${b.text}"(${b.x.toFixed(1)},${b.y.toFixed(1)})`,
        ).toBe(false);
      }

      // Zero overlap with EVERY live dummy's HP bar, shield bar, AND body envelope cx ± (r + 2), cy ± (r + 2)
      for (const d of liveDummies) {
        const hpBox = computeDummyHpBarBackingBox(d);
        expect(
          rectsOverlap(boxA, hpBox),
          `${label}: popup "${a.text}" (burn=${a.isBurn}) overlaps dummy#${d.id} HP bar`,
        ).toBe(false);

        const shieldBox = computeDummyShieldBarBackingBox(d);
        if (shieldBox !== null) {
          expect(
            rectsOverlap(boxA, shieldBox),
            `${label}: popup "${a.text}" overlaps dummy#${d.id} shield bar`,
          ).toBe(false);
        }

        const bodyBox = computeDummyBodyBox(d);
        expect(
          rectsOverlap(boxA, bodyBox),
          `${label}: popup "${a.text}" (burn=${a.isBurn}, alpha=${a.alpha.toFixed(2)}) [${boxA.left.toFixed(1)}..${boxA.right.toFixed(1)}, ${boxA.top.toFixed(1)}..${boxA.bottom.toFixed(1)}] overlaps live dummy#${d.id} body [${bodyBox.left.toFixed(1)}..${bodyBox.right.toFixed(1)}, ${bodyBox.top.toFixed(1)}..${bodyBox.bottom.toFixed(1)}]`,
        ).toBe(false);
      }
    }
  }

  it('keeps cinderlob burn DoT popups and ridgebreaker heavy-knockback popups (plus all 6 turrets auto/locked & 50ms dt) 100% clear of live dummy bodies and bars with zero-GC scratch reuse', () => {
    const scratch = createTurretShowcaseRenderScratch();
    const hitPopupsRef = scratch.hitPopups;
    const cues: ShowcaseAudioCue[] = [];

    let totalBurnPopupsChecked = 0;
    let totalRidgebreakerKnockbackPopupsChecked = 0;
    let totalAllPopupsChecked = 0;

    for (const def of TURRETS) {
      for (const mode of ['auto', 'locked'] as const) {
        for (const damageBonusRatio of [0, 0.35] as const) {
          const ctrl = new TurretShowcaseController();
          ctrl.open(def.id, 'preview', { damageBonusRatio });
          let prevDummyPos = new Map(ctrl.getRenderState().dummies.map((d) => [d.id, { x: d.x, y: d.y }]));

          for (let tick = 1; tick <= 260; tick += 1) {
            if (mode === 'locked') {
              ctrl.setManualAim(SHOWCASE_TURRET_X, def.id === 'cinderlob' ? 336 : 344);
            }
            ctrl.stepInto(16, cues);
            const st = ctrl.fillRenderState(scratch);
            expect(scratch.hitPopups).toBe(hitPopupsRef);

            const label = `${def.id}-${mode}+${damageBonusRatio} tick=${tick} t=${st.elapsedMs}ms`;
            assertAllActivePopupsClearBodiesAndBars(st, label);

            totalAllPopupsChecked += st.hitPopups.length;
            if (def.id === 'cinderlob') {
              totalBurnPopupsChecked += st.hitPopups.filter((p) => p.isBurn).length;
            }
            if (def.id === 'ridgebreaker' && st.hitPopups.length > 0) {
              const moved = st.dummies.some((d) => {
                const prev = prevDummyPos.get(d.id);
                return prev !== undefined && d.alive && Math.hypot(d.x - prev.x, d.y - prev.y) > 4;
              });
              if (moved) {
                totalRidgebreakerKnockbackPopupsChecked += st.hitPopups.length;
              }
            }
            prevDummyPos = new Map(st.dummies.map((d) => [d.id, { x: d.x, y: d.y }]));
          }
        }
      }
    }

    // Also stress 50ms max-dt steps on cinderlob & ridgebreaker (including respawn & burst knockback)
    for (const turretId of ['cinderlob', 'ridgebreaker'] as const) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(turretId, 'preview', { damageBonusRatio: 0.35 });
      for (let tick = 1; tick <= 120; tick += 1) {
        ctrl.stepInto(50, cues);
        const st = ctrl.fillRenderState(scratch);
        expect(scratch.hitPopups).toBe(hitPopupsRef);
        assertAllActivePopupsClearBodiesAndBars(st, `${turretId}-dt50 tick=${tick}`);
      }
    }

    expect(totalBurnPopupsChecked, 'non-vacuous cinderlob burn DoT popups verified').toBeGreaterThanOrEqual(80);
    expect(
      totalRidgebreakerKnockbackPopupsChecked,
      'non-vacuous ridgebreaker knockback popups verified',
    ).toBeGreaterThanOrEqual(20);
    expect(totalAllPopupsChecked, 'non-vacuous total active popups verified').toBeGreaterThanOrEqual(1000);
  });

  it('keeps unobstructed target popups closely anchored above their target bar rather than displaced far away', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashrain', 'preview');
    const target = ctrl.getRenderState().dummies[0]!;
    ctrl.setManualAim(target.x, target.y);

    let firstPopup: ShowcaseHitPopupView | null = null;
    let dummyAtHit: ShowcaseDummyView | null = null;
    for (let tick = 0; tick < 40; tick += 1) {
      ctrl.setManualAim(target.x, target.y);
      ctrl.step(16);
      const st = ctrl.getRenderState();
      if (st.hitPopups.length > 0) {
        firstPopup = st.hitPopups[0]!;
        dummyAtHit = st.dummies[0]!;
        break;
      }
    }

    expect(firstPopup).not.toBeNull();
    expect(dummyAtHit).not.toBeNull();
    // Popup stays tightly above target dummy's HP bar (within 24px horizontally and directly above bar top)
    expect(Math.abs(firstPopup!.x - dummyAtHit!.x)).toBeLessThanOrEqual(24);
    expect(firstPopup!.y).toBeLessThan(dummyAtHit!.y - dummyAtHit!.radius - 10);
    expect(dummyAtHit!.y - firstPopup!.y).toBeLessThanOrEqual(52);
  });

  it('keeps prepareLiveDummyBarBounds, hasLiveDummyBarOverlap, resolveHitPopupPosition, and reconcileFreshHitPopups strictly zero-GC', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/game/turretShowcase.ts'), 'utf8');
    const signatures = [
      'private prepareLiveDummyBarBounds(',
      'private hasLiveDummyBarOverlap(',
      'private resolveHitPopupPosition(',
      'private reconcileFreshHitPopups(',
    ] as const;

    for (const sig of signatures) {
      const body = extractMethodBody(src, sig);
      expect(body, `${sig}: zero constructor allocations`).not.toMatch(/\bnew\s+[A-Za-z_$]/);
      expect(body, `${sig}: zero arrow/closure allocations`).not.toContain('=>');
      expect(body, `${sig}: zero nested function allocations`).not.toMatch(/\bfunction\b/);
      expect(body, `${sig}: zero template literal allocations`).not.toContain('`');
      expect(body, `${sig}: zero allocating Array/Object helpers`).not.toMatch(
        /\.(map|filter|reduce|slice|splice|concat|flatMap|push|unshift)\s*\(/,
      );
      expect(body, `${sig}: zero Object.* / Array.* allocations`).not.toMatch(/\b(Object|Array)\./);
      expect(body, `${sig}: zero array literal allocations`).not.toMatch(/[=:(,]\s*\[/);
      expect(body, `${sig}: zero object literal allocations`).not.toMatch(/(?:return|=)\s*\{/);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Shortcoming B2: Crisp Hit Popup Tail Fade Curve (72% Hold + 28% Tail)
// ---------------------------------------------------------------------------

describe('R107-B2: hitPopup alpha holds full 1.0 through 72% lifetime then fades crisply across final 28%', () => {
  it('holds alpha === 1.0 through 72% of durationMs and fades monotonically over the final 28% for both normal (520ms) and burn (420ms) popups', () => {
    const verifyFadeCurve = (
      turretId: 'ashrain' | 'cinderlob',
      wantBurn: boolean,
      durationMs: number,
    ): void => {
      const ctrl = new TurretShowcaseController();
      ctrl.open(turretId, 'preview');

      // Step until a target popup spawns, then aim completely away so no second hit interferes while we trace its full fade
      let trackedText = '';
      let trackedSpawnX = 0;
      let trackedSpawnY = 0;
      let ageMs = 0;
      let found = false;

      for (let tick = 0; tick < 180; tick += 1) {
        const cues = ctrl.step(10);
        const st = ctrl.getRenderState();
        const hitMatch = cues.some((c) => c.kind === 'hit' && c.isBurn === wantBurn);
        if (hitMatch) {
          const cand = st.hitPopups.find((p) => p.isBurn === wantBurn && p.alpha === 1);
          if (cand) {
            trackedText = cand.text;
            trackedSpawnX = cand.x;
            trackedSpawnY = cand.y;
            found = true;
            break;
          }
        }
      }
      expect(found, `${turretId} (burn=${wantBurn}): must spawn target popup`).toBe(true);

      // Aim far top-left away from dummies while advancing 10ms per tick through full lifetime
      const samples: Array<{ readonly ageMs: number; readonly alpha: number }> = [
        { ageMs: 0, alpha: 1 },
      ];
      let prevAlpha = 1;
      let sawFullAt70Pct = false;
      let sawTailFade = false;
      let curX = trackedSpawnX;
      let curY = trackedSpawnY;

      for (let step = 1; step <= Math.ceil(durationMs / 10) + 2; step += 1) {
        ctrl.setManualAim(LANE_LEFT + 64, LANE_TOP + 64);
        ctrl.step(10);
        ageMs += 10;
        const expectedY = Math.max(LANE_TOP + 12, curY - 28 * 0.01);
        const st = ctrl.getRenderState();
        const match = st.hitPopups.find(
          (p) =>
            p.isBurn === wantBurn &&
            p.text === trackedText &&
            Math.abs(p.x - curX) < 1e-4 &&
            Math.abs(p.y - expectedY) < 1e-4,
        );
        curY = expectedY;
        if (!match) {
          expect(ageMs, `${turretId}: popup must not expire early`).toBeGreaterThanOrEqual(durationMs);
          break;
        }
        const t = ageMs / durationMs;
        const expectedAlpha = t <= 0.72 ? 1 : Math.max(0, Math.min(1, 1 - (t - 0.72) / 0.28));
        expect(
          match.alpha,
          `${turretId} (burn=${wantBurn}) @ age=${ageMs}ms (t=${t.toFixed(3)})`,
        ).toBeCloseTo(expectedAlpha, 5);
        expect(match.alpha, `${turretId}: monotonically non-increasing alpha`).toBeLessThanOrEqual(
          prevAlpha + 1e-9,
        );
        if (t >= 0.68 && t <= 0.72) {
          expect(match.alpha, `${turretId}: still full 1.0 opacity at 70% lifetime`).toBe(1);
          sawFullAt70Pct = true;
        }
        if (t > 0.74 && t < 0.98) {
          expect(match.alpha, `${turretId}: crisp tail fade in (0, 1)`).toBeGreaterThan(0);
          expect(match.alpha, `${turretId}: crisp tail fade < 1`).toBeLessThan(1);
          sawTailFade = true;
        }
        prevAlpha = match.alpha;
        samples.push({ ageMs, alpha: match.alpha });
      }

      expect(sawFullAt70Pct, `${turretId}: verified full opacity near 70%`).toBe(true);
      expect(sawTailFade, `${turretId}: verified monotonic tail fade after 72%`).toBe(true);
      expect(samples.length).toBeGreaterThanOrEqual(35);
    };

    verifyFadeCurve('ashrain', false, 520);
    verifyFadeCurve('cinderlob', true, 420);
  });
});
