import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import type { RenderWorldSnapshot } from '../src/render/contracts.ts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  BULWARK_AURA_PULSE_HZ,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  type BulwarkAuraTone,
} from '../src/render/hordeSpecialFx.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';
import {
  TELEGRAPH_AREA_STANDARD_FLASH_HEX,
  TELEGRAPH_AREA_STANDARD_STEADY_HEX,
} from '../src/render/telegraphVisuals.ts';
import {
  TURRET_VISUALS_ASPHALT_HEX,
  drawBurnZone,
  drawDeliveryProjectile,
  resolveBurnZoneVisualTone,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Color, Luminance, Hue & Contrast Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const ASPHALT_HEX = TURRET_VISUALS_ASPHALT_HEX; // 0x25282f
const GREY_ARMOR_HEX = 0x4e5460;
const STROKE_HEX = Number.parseInt(PALETTE.damageNumber.stroke.slice(1), 16); // 0x0e1116
const BURN_DARK_HEXES = new Set<number>([0x0d1015, 0x141316, 0x221714]);

function parseCssHex(css: string): number {
  const clean = css.startsWith('#') ? css.slice(1) : css;
  return Number.parseInt(clean, 16) >>> 0;
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
}

function hexLum(hex: number): number {
  return rgbLum(unpackHex(hex));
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

function rgbHueDeg(hex: number): number {
  const [r8, g8, b8] = unpackHex(hex);
  const r = r8 / 255;
  const g = g8 / 255;
  const b = b8 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta <= 1e-9) return 0;
  let h = 0;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

function applyBulwarkLayers(
  baseHex: number,
  aura: BulwarkAuraTone,
  layers: 0 | 1 | 2,
): { readonly f: RgbTuple; readonly b8: RgbTuple } {
  const fillRgb = unpackHex(aura.fillColor);
  let f = unpackHex(baseHex);
  let b8 = unpackHex(baseHex);
  for (let i = 0; i < layers; i += 1) {
    f = blendFloat(fillRgb, aura.fillAlpha, f);
    b8 = blend8Bit(fillRgb, aura.fillAlpha, b8);
  }
  return { f, b8 };
}

function extractMethodBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `signature "${signature}" must exist`).toBeGreaterThan(-1);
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
  throw new Error(`Unclosed body for ${signature}`);
}

// ---------------------------------------------------------------------------
// Recording Spies for PhaserDamageNumberRenderer & drawBurnZone
// ---------------------------------------------------------------------------

interface RecordedDmgTri {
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

interface RecordedDmgStroke {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
}

class RecordingDmgGfx {
  readonly tris: RecordedDmgTri[] = [];
  readonly rects: Array<{ readonly order: number; readonly color: number; readonly alpha: number }> = [];
  readonly strokes: RecordedDmgStroke[] = [];
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  fillTriangle?: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => this;
  fillRect?: (x: number, y: number, w: number, h: number) => this;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private strokeWidth = 1;
  private strokeColor = 0xffffff;
  private strokeAlpha = 1;
  private seq = 0;

  constructor(webglFast: boolean) {
    if (webglFast) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.check(x0, y0, x1, y1, x2, y2, this.fillColor, this.fillAlpha);
        this.tris.push({
          order: this.seq++,
          color: this.fillColor,
          alpha: this.fillAlpha,
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
        });
        return this;
      };
    }
    this.fillRect = (x, y, w, h) => {
      this.check(x, y, w, h, this.fillColor, this.fillAlpha);
      this.rects.push({ order: this.seq++, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    };
  }

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  clear(): this {
    this.tris.length = 0;
    this.rects.length = 0;
    this.strokes.length = 0;
    this.seq = 0;
    return this;
  }

  setDepth(d: number): this {
    this.check(d);
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(w: number, color: number, alpha = 1): this {
    this.check(w, color, alpha);
    this.strokeWidth = w;
    this.strokeColor = color >>> 0;
    this.strokeAlpha = alpha;
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.check(this.fillColor, this.fillAlpha);
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.check(this.strokeWidth, this.strokeColor, this.strokeAlpha);
    this.strokes.push({
      order: this.seq++,
      color: this.strokeColor,
      alpha: this.strokeAlpha,
      lineWidth: this.strokeWidth,
    });
    return this;
  }

  destroy(): void {}
}

interface CapturedTextStyle {
  text: string;
  fontSize: string;
  fontStyle: string;
  color: string;
  stroke: string;
  strokeThickness: number;
  shadow: {
    readonly offsetX?: number;
    readonly offsetY?: number;
    readonly color?: string;
    readonly blur?: number;
    readonly stroke?: boolean;
    readonly fill?: boolean;
  } | null;
  visible: boolean;
  depth: number;
}

function createDamageHarness(mode: 'webgl-shared' | 'canvas2d'): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingDmgGfx;
  readonly critGfx: RecordingDmgGfx;
  readonly texts: CapturedTextStyle[];
  readonly getNonFiniteTextArgs: () => number;
} {
  const isWebGL = mode === 'webgl-shared';
  const baseGfx = new RecordingDmgGfx(isWebGL);
  const critGfx = new RecordingDmgGfx(isWebGL);
  const texts: CapturedTextStyle[] = [];
  let gfxIdx = 0;
  let texSeq = 1;
  let nonFiniteText = 0;

  const check = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) nonFiniteText += 1;
    }
  };

  const renderer = {
    type: 2,
    gl: { isContextLost: () => false },
    contextLost: false,
    on() {},
    off() {},
    canvasToTexture(canvas: { width: number; height: number }, dst: { webGLTexture: { id: number } | null } | null) {
      if (dst !== null) return dst;
      return { id: texSeq, webGLTexture: { id: texSeq++ }, width: canvas.width, height: canvas.height };
    },
    deleteTexture(tex: { webGLTexture: { id: number } | null } | null) {
      if (tex) tex.webGLTexture = null;
    },
  };

  const sceneObj = {
    time: { now: 0 },
    game: isWebGL ? { renderer } : undefined,
    sys: isWebGL ? { game: { renderer } } : undefined,
    add: {
      graphics: () => (gfxIdx++ === 0 ? baseGfx : critGfx),
      text(
        _x: number,
        _y: number,
        initialText: string,
        initStyle: {
          fontSize?: string;
          fontStyle?: string;
          color?: string;
          stroke?: string;
          strokeThickness?: number;
          resolution?: number;
          shadow?: CapturedTextStyle['shadow'];
        },
      ) {
        const res = initStyle.resolution ?? 2;
        const metrics = { ascent: 20, descent: 6, fontSize: 26 };
        const captured: CapturedTextStyle = {
          text: initialText,
          fontSize: initStyle.fontSize ?? '26px',
          fontStyle: initStyle.fontStyle ?? '800',
          color: initStyle.color ?? '#F7F2E8',
          stroke: initStyle.stroke ?? '#0E1116',
          strokeThickness: initStyle.strokeThickness ?? 5,
          shadow: initStyle.shadow ?? null,
          visible: true,
          depth: 0,
        };
        if (initialText !== '暴击') {
          texts.push(captured);
        }
        const canvas = { width: 1, height: 1 };
        const frameSource = {
          width: 1,
          height: 1,
          resolution: res,
          glTexture: isWebGL ? renderer.canvasToTexture(canvas, null) : null,
        };
        const frame = {
          source: frameSource as typeof frameSource | null,
          width: 1,
          height: 1,
          setSize(w: number, h: number) {
            frame.width = w;
            frame.height = h;
          },
        };
        const textObj = {
          _text: initialText,
          scene: sceneObj as unknown,
          width: 1,
          height: 1,
          originX: 0.5,
          originY: 0.5,
          displayOriginX: 0.5,
          displayOriginY: 0.5,
          renderer: isWebGL ? renderer : null,
          canvas,
          frame,
          style: {
            resolution: res,
            color: captured.color,
            metrics,
            getTextMetrics: () => metrics,
            setStyle(payload: Record<string, unknown>, shouldUpdate = true) {
              if (typeof payload.fontSize === 'string') captured.fontSize = payload.fontSize;
              if (typeof payload.fontStyle === 'string') captured.fontStyle = payload.fontStyle;
              if (typeof payload.color === 'string') {
                captured.color = payload.color;
                textObj.style.color = payload.color;
              }
              if (typeof payload.stroke === 'string') captured.stroke = payload.stroke;
              if (typeof payload.strokeThickness === 'number') {
                captured.strokeThickness = payload.strokeThickness;
              }
              if (typeof payload.resolution === 'number') {
                textObj.style.resolution = payload.resolution;
              }
              if ('shadow' in payload) {
                captured.shadow = (payload.shadow as CapturedTextStyle['shadow']) ?? null;
              }
              if (shouldUpdate) textObj.updateText();
            },
          },
          updateDisplayOrigin() {
            textObj.displayOriginX = textObj.originX * textObj.width;
            textObj.displayOriginY = textObj.originY * textObj.height;
          },
          updateText() {
            const fs = Number.parseFloat(captured.fontSize) || 26;
            const lw = Math.max(1, textObj._text.length * Math.round(fs * 0.6));
            const lh = Math.max(1, Math.round(fs * 1.2));
            textObj.width = lw;
            textObj.height = lh;
            textObj.updateDisplayOrigin();
            canvas.width = Math.max(1, Math.round(lw * textObj.style.resolution));
            canvas.height = Math.max(1, Math.round(lh * textObj.style.resolution));
            frame.setSize(canvas.width, canvas.height);
            if (isWebGL && frame.source) {
              frame.source.glTexture = renderer.canvasToTexture(canvas, frame.source.glTexture);
            }
          },
          setOrigin(ox: number, oy = ox) {
            check(ox, oy);
            textObj.originX = ox;
            textObj.originY = oy;
            return textObj;
          },
          setDepth(d: number) {
            check(d);
            captured.depth = d;
            return textObj;
          },
          setVisible(v: boolean) {
            captured.visible = v;
            return textObj;
          },
          setPosition(x: number, y: number) {
            check(x, y);
            return textObj;
          },
          setRotation(r: number) {
            check(r);
            return textObj;
          },
          setScale(s: number) {
            check(s);
            return textObj;
          },
          setAlpha(a: number) {
            check(a);
            return textObj;
          },
          setResolution(r: number) {
            check(r);
            textObj.style.resolution = r;
            return textObj;
          },
          setStyle(payload: Record<string, unknown>) {
            textObj.style.setStyle(payload, true);
            return textObj;
          },
          setText(t: string) {
            textObj._text = t;
            captured.text = t;
            textObj.updateText();
            return textObj;
          },
          destroy() {
            textObj.scene = undefined;
            if (isWebGL && frame.source?.glTexture) {
              renderer.deleteTexture(frame.source.glTexture);
              frame.source.glTexture = null;
            }
          },
        };
        return textObj;
      },
    },
  };

  return {
    scene: sceneObj as unknown as Phaser.Scene,
    baseGfx,
    critGfx,
    texts,
    getNonFiniteTextArgs: () => nonFiniteText,
  };
}

function makeDamageItem(
  id: number,
  tier: DamageNumberItem['tier'],
  overrides: Partial<DamageNumberItem> = {},
): DamageNumberItem {
  const isCrit = tier === 'crit';
  const isArmored = tier === 'armored';
  return {
    id,
    text: isCrit ? '210' : isArmored ? '14' : '42',
    damage: isCrit ? 210 : isArmored ? 14 : 42,
    x: 270,
    y: 360,
    tier,
    fontSizePx: isCrit ? 28 : isArmored ? 20 : 26,
    color: isCrit
      ? PALETTE.damageNumber.crit
      : isArmored
        ? PALETTE.damageNumber.armored
        : PALETTE.damageNumber.normal,
    strokeColor: isCrit ? PALETTE.damageNumber.critStroke : PALETTE.damageNumber.stroke,
    scale: 1,
    alpha: 1,
    ageMs: 24,
    lifetimeMs: isCrit ? 720 : isArmored ? 540 : 680,
    targetId: `e-${id}`,
    originX: 254,
    originY: 382,
    comboIndex: 0,
    boxWidth: 64,
    boxHeight: 32,
    tiltRad: isCrit ? -0.04 : 0,
    slashAlpha: isCrit ? 0.9 : 0,
    ...overrides,
  };
}

function measureQuadShortSide(t0: RecordedDmgTri, t1: RecordedDmgTri): number {
  // fillThickSegment emits (p0+n, p1+n, p1-n) and (p0+n, p1-n, p0-n); distance between (p1+n) and (p1-n) = width
  return Math.hypot(t0.x1 - t0.x2, t0.y1 - t0.y2) + 0 * t1.x0;
}

class BurnZoneAuditSpy implements GraphicsLike {
  readonly tris: Array<{
    readonly order: number;
    readonly color: number;
    readonly alpha: number;
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  }> = [];
  readonly styles: Array<{ readonly drawOrder: number; readonly color: number; readonly alpha: number }> = [];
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

  lineStyle(w: number, color: number, alpha = 1): this {
    this.check(w, color, alpha);
    this.forbidden.push('lineStyle');
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.check(x, y, w, h);
    this.forbidden.push('fillRect');
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.check(x0, y0, x1, y1, x2, y2);
    this.tris.push({ order: this.seq++, color: this.color, alpha: this.alpha, x0, y0, x1, y1, x2, y2 });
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

  countOrphanStyles(): number {
    let count = 0;
    for (let i = 0; i < this.styles.length; i += 1) {
      const curr = this.styles[i]!;
      const nextDraw = i + 1 < this.styles.length ? this.styles[i + 1]!.drawOrder : this.seq;
      if (nextDraw <= curr.drawOrder) count += 1;
    }
    return count;
  }
}

// ---------------------------------------------------------------------------
// Target 1: Armored-Tier Damage Number High-Contrast Readability
// ---------------------------------------------------------------------------

describe('R114 Target 1: Armored-tier damage number readability over grey armor & 2x Bulwark rings', () => {
  it('1A. lifts PALETTE.damageNumber.armored & armoredTick to WCAG AAA (>= 7.0:1 backed & >= 10:1 over asphalt) while preserving cool frosted-steel separation from warm normal & gold crit', () => {
    const armoredHex = parseCssHex(PALETTE.damageNumber.armored);
    const tickHex = parseCssHex(PALETTE.damageNumber.armoredTick);
    const normalHex = parseCssHex(PALETTE.damageNumber.normal);

    const armoredRgb = unpackHex(armoredHex);
    const tickRgb = unpackHex(tickHex);
    const normalRgb = unpackHex(normalHex);
    const strokeRgb = unpackHex(STROKE_HEX);

    const periodMs = 1000 / BULWARK_AURA_PULSE_HZ;
    const auraPeak = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), true, 1, periodMs * 0.25);
    const bg2xAsph = applyBulwarkLayers(ASPHALT_HEX, auraPeak, 2);
    const bg2xArmor = applyBulwarkLayers(GREY_ARMOR_HEX, auraPeak, 2);

    // Armored numeral clears WCAG AAA >= 13.5:1 vs #0E1116 stroke, >= 10.5:1 over bare asphalt,
    // >= 5.5:1 even BARE over #4E5460 grey armor & 2x Bulwark asphalt, and >= 3.3:1 BARE over 2x Bulwark armor
    expect(contrastRatio(hexLum(armoredHex), hexLum(STROKE_HEX))).toBeGreaterThanOrEqual(13.5);
    expect(contrastRatio(hexLum(armoredHex), hexLum(ASPHALT_HEX))).toBeGreaterThanOrEqual(10.5);
    expect(contrastRatio(hexLum(armoredHex), hexLum(GREY_ARMOR_HEX))).toBeGreaterThanOrEqual(5.5);
    expect(contrastRatio(hexLum(armoredHex), rgbLum(bg2xAsph.f))).toBeGreaterThanOrEqual(5.4);
    expect(contrastRatio(hexLum(armoredHex), rgbLum(bg2xArmor.f))).toBeGreaterThanOrEqual(3.3);

    // Unmistakably cool frosted-steel (B > G > R, B - R >= 36) & clearly separated from warm normal #F7F2E8
    expect(armoredRgb[2] - armoredRgb[0]).toBeGreaterThanOrEqual(36);
    expect(armoredRgb[2]).toBeGreaterThan(armoredRgb[1]);
    expect(armoredRgb[1]).toBeGreaterThan(armoredRgb[0]);
    const distFromNormal = Math.hypot(
      armoredRgb[0] - normalRgb[0],
      armoredRgb[1] - normalRgb[1],
      armoredRgb[2] - normalRgb[2],
    );
    expect(distFromNormal).toBeGreaterThanOrEqual(40);

    // Armored '//' tick clears >= 9.0:1 over bare asphalt and >= 10.5:1 over its #0E1116@0.95 backing on 2x Bulwark + grey armor
    expect(contrastRatio(hexLum(tickHex), hexLum(ASPHALT_HEX))).toBeGreaterThanOrEqual(9.0);
    for (const [label, bg] of [
      ['2x-Bulwark-asphalt', bg2xAsph],
      ['2x-Bulwark-armor', bg2xArmor],
    ] as const) {
      const bkF = blendFloat(strokeRgb, 0.95, bg.f);
      const bk8 = blend8Bit(strokeRgb, 0.95, bg.b8);
      const fgF = blendFloat(tickRgb, 0.98, bkF);
      const fg8 = blend8Bit(tickRgb, 0.98, bk8);
      expect(contrastRatio(rgbLum(fgF), rgbLum(bkF)), `armoredTick float CR on ${label}`).toBeGreaterThanOrEqual(10.5);
      expect(contrastRatio(rgbLum(fg8), rgbLum(bk8)), `armoredTick 8-bit CR on ${label}`).toBeGreaterThanOrEqual(10.5);
    }
  });

  it('1B. upgrades PhaserDamageNumberRenderer armored style (strokeW=5, bold 800, crisp #0E1116 shadow) and thickened 8-tri // ticks in strict pool-level 2-Pass across WebGL & Canvas2D', () => {
    const tickHex = parseCssHex(PALETTE.damageNumber.armoredTick);

    for (const mode of ['webgl-shared', 'canvas2d'] as const) {
      const h = createDamageHarness(mode);
      const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 2);

      const armored = makeDamageItem(1, 'armored', { text: '13', x: 240, y: 360, scale: 1.0, alpha: 0.96 });
      const normal = makeDamageItem(2, 'normal', { text: '42', x: 290, y: 360, ageMs: 12, alpha: 0.96 });
      const crit = makeDamageItem(3, 'crit', { text: '210', x: 340, y: 340, slashAlpha: 0.9, alpha: 0.96 });
      const pendingSlash: PendingImpactSlash = {
        id: 77,
        originX: 220,
        originY: 380,
        targetX: 250,
        targetY: 350,
        alpha: 0.9,
      };

      // Frame 1: Sole armored item checks exact 8-tri WebGL budget + thickened collar geometry + upgraded Text style
      renderer.render([armored], [], 1, 16);
      expect(h.getNonFiniteTextArgs(), `${mode}: 0 non-finite text args`).toBe(0);
      expect(h.baseGfx.nonFiniteArgs, `${mode}: 0 non-finite baseGfx args`).toBe(0);

      const armText = h.texts.find((t) => t.visible && t.text === '13')!;
      expect(armText, `${mode}: armored text rendered`).toBeDefined();
      expect(armText.fontStyle, `${mode}: armored bold 800 weight`).toBe('800');
      expect(armText.strokeThickness, `${mode}: armored strokeThickness === 5`).toBe(5);
      expect(armText.shadow, `${mode}: armored active dark shadow halo`).not.toBeNull();
      expect(armText.shadow!.stroke, `${mode}: armored shadow.stroke enabled`).toBe(true);
      expect(armText.shadow!.fill, `${mode}: armored shadow.fill enabled`).toBe(true);
      expect(armText.shadow!.offsetY, `${mode}: armored shadow offsetY >= 2`).toBeGreaterThanOrEqual(2);
      expect(armText.shadow!.color?.toUpperCase(), `${mode}: armored shadow uses #0E1116`).toBe(
        PALETTE.damageNumber.stroke.toUpperCase(),
      );

      if (mode === 'webgl-shared') {
        expect(h.baseGfx.strokePathCalls, 'WebGL armored: 0 strokePath').toBe(0);
        // Preserves exact 8-tri FastGraphicsBatch contract (4 dark backing + 4 bright tick)
        expect(h.baseGfx.tris.length, 'WebGL armored: exact 8 triangles').toBe(8);
        const darkTris = h.baseGfx.tris.filter((t) => t.color === STROKE_HEX);
        const tickTris = h.baseGfx.tris.filter((t) => t.color === tickHex);
        expect(darkTris.length).toBe(4);
        expect(tickTris.length).toBe(4);
        expect(Math.max(...darkTris.map((t) => t.order))).toBeLessThan(Math.min(...tickTris.map((t) => t.order)));

        // Thickened dark backing collar (>= 4.5px @ 0.95*alpha) & crisp tick (>= 2.2px @ 0.98*alpha)
        expect(measureQuadShortSide(darkTris[0]!, darkTris[1]!)).toBeGreaterThanOrEqual(4.5);
        expect(darkTris[0]!.alpha).toBeCloseTo(0.96 * 0.95, 5);
        expect(measureQuadShortSide(tickTris[0]!, tickTris[1]!)).toBeGreaterThanOrEqual(2.2);
        expect(tickTris[0]!.alpha).toBeCloseTo(0.96 * 0.98, 5);
      } else {
        const darkStrokes = h.baseGfx.strokes.filter((s) => s.color === STROKE_HEX);
        const tickStrokes = h.baseGfx.strokes.filter((s) => s.color === tickHex);
        expect(darkStrokes.length).toBe(2);
        expect(tickStrokes.length).toBe(2);
        expect(darkStrokes[0]!.lineWidth).toBeGreaterThanOrEqual(4.5);
        expect(tickStrokes[0]!.lineWidth).toBeGreaterThanOrEqual(2.2);
        expect(Math.max(...darkStrokes.map((s) => s.order))).toBeLessThan(
          Math.min(...tickStrokes.map((s) => s.order)),
        );
      }

      // Frame 2: Mixed armored + normal + crit + pendingSlash preserves strict pool-level 2-Pass and distinct tier styles
      renderer.render([armored, normal, crit], [pendingSlash], 1, DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS + 10);
      expect(h.baseGfx.nonFiniteArgs).toBe(0);
      expect(h.critGfx.nonFiniteArgs).toBe(0);
      expect(h.getNonFiniteTextArgs()).toBe(0);

      const normText = h.texts.find((t) => t.visible && t.text === '42')!;
      const critText = h.texts.find((t) => t.visible && t.text === '210')!;
      expect(normText.strokeThickness).toBe(5);
      expect(Boolean(normText.shadow?.stroke)).toBe(false);
      expect(critText.strokeThickness).toBe(6);
      expect(critText.fontStyle).toBe('900');

      // Slot reuse armored -> normal must cleanly reset shadow back to DEFAULT_TEXT_SHADOW (stroke: false)
      const hReuse = createDamageHarness(mode);
      const reuseRenderer = new PhaserDamageNumberRenderer(hReuse.scene, 1, 2);
      reuseRenderer.render([makeDamageItem(51, 'armored', { text: '14' })], [], 1, 16);
      expect(hReuse.texts[0]!.shadow?.stroke).toBe(true);
      reuseRenderer.render([makeDamageItem(52, 'normal', { text: '48' })], [], 1, 16);
      expect(hReuse.texts[0]!.shadow?.stroke).toBe(false);
      expect(hReuse.texts[0]!.shadow?.fill).toBe(false);
      reuseRenderer.destroy();

      const allBasePrims = [
        ...h.baseGfx.tris.map((t) => ({ order: t.order, color: t.color })),
        ...h.baseGfx.rects.map((r) => ({ order: r.order, color: r.color })),
        ...h.baseGfx.strokes.map((s) => ({ order: s.order, color: s.color })),
      ].sort((a, b) => a.order - b.order);
      const darkOrders = allBasePrims.filter((p) => p.color === STROKE_HEX).map((p) => p.order);
      const brightOrders = allBasePrims.filter((p) => p.color !== STROKE_HEX).map((p) => p.order);
      expect(darkOrders.length).toBeGreaterThan(0);
      expect(brightOrders.length).toBeGreaterThan(0);
      expect(Math.max(...darkOrders), `${mode}: strict pool-level 2-Pass (darkAfterBright === 0)`).toBeLessThan(
        Math.min(...brightOrders),
      );

      // Frame 3: Non-finite fail-closed safety on armored item
      renderer.render(
        [makeDamageItem(9, 'armored', { x: Number.NaN, y: Number.POSITIVE_INFINITY, scale: Number.NaN, alpha: 0.9 })],
        [],
        Number.NaN,
        16,
      );
      expect(h.baseGfx.nonFiniteArgs).toBe(0);
      expect(h.getNonFiniteTextArgs()).toBe(0);

      renderer.destroy();
    }
  });

  it('1C. keeps CanvasRenderer sparkArmored 101-step smooth ramp aligned with upgraded PALETTE.damageNumber.armored and matches Canvas2D armored // tick & digit stroke readability', () => {
    const targetRgb = unpackHex(parseCssHex(PALETTE.damageNumber.armored));
    let prevRgb: RgbTuple = [-1, -1, -1];
    let maxStepJump = 0;

    for (let step = 0; step <= 100; step += 1) {
      const intensity = step / 100;
      const a11y: AccessibilitySettings = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: intensity > 0,
        flashIntensity: intensity,
        reducedMotion: false,
      };
      const pipe = new FeedbackPipeline({ seed: 11401, accessibility: a11y });
      pipe.particles.emitHitSparks(640, 340, -Math.PI / 2, { isCrit: false, armorMitigated: true });

      const strokeColors: string[] = [];
      let curStroke = '';
      const ctx = {
        save() {},
        restore() {},
        clearRect() {},
        fillRect() {},
        strokeRect() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        arc() {},
        ellipse() {},
        fill() {},
        stroke() {
          strokeColors.push(curStroke);
        },
        setLineDash() {},
        translate() {},
        rotate() {},
        scale() {},
        fillText() {},
        strokeText() {},
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        get strokeStyle() {
          return curStroke;
        },
        set strokeStyle(v: string) {
          curStroke = v;
        },
        fillStyle: '',
        lineWidth: 1,
        lineCap: 'butt',
        lineJoin: 'miter',
        globalAlpha: 1,
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
      } as unknown as CanvasRenderingContext2D;

      const worldSnap: RenderWorldSnapshot = {
        tick: 60,
        elapsedMs: 1000,
        width: 1280,
        height: 720,
        defenseLineY: 610,
        road: { left: 320, right: 960, top: 0, bottom: 720, orientation: 'vertical' },
        phase: 'combat',
        tide: 1,
        totalTides: 12,
        tideProgress: 0.1,
        kills: 0,
        turret: {
          x: 640,
          y: 650,
          aimAngle: -Math.PI / 2,
          hp: 100,
          maxHp: 100,
          heat: 20,
          maxHeat: 100,
          overheated: false,
          weaponId: 'autocannon',
        },
        enemies: [],
        projectiles: [],
      };
      new CanvasRenderer().render(ctx, worldSnap, pipe, { showAimReticle: false, showMinimalHud: false });

      const nonBack = strokeColors.filter((c) => c.startsWith('#') && c.toUpperCase() !== '#0D1015');
      expect(nonBack.length).toBeGreaterThanOrEqual(1);
      const coreRgb = unpackHex(parseCssHex(nonBack[nonBack.length - 1]!));
      if (prevRgb[0] >= 0) {
        expect(coreRgb[0]).toBeGreaterThanOrEqual(prevRgb[0]);
        expect(coreRgb[1]).toBeGreaterThanOrEqual(prevRgb[1]);
        expect(coreRgb[2]).toBeGreaterThanOrEqual(prevRgb[2]);
        const jump = Math.max(coreRgb[0] - prevRgb[0], coreRgb[1] - prevRgb[1], coreRgb[2] - prevRgb[2]);
        if (jump > maxStepJump) maxStepJump = jump;
      }
      if (step === 100) {
        expect(coreRgb).toEqual(targetRgb);
      }
      prevRgb = coreRgb;
    }

    // Smooth linear 101-step ramp: max single-percent channel step <= 2 (no cliff jump at 99% -> 100%)
    expect(maxStepJump).toBeLessThanOrEqual(2);

    // Canvas2D armored damage-number parity: bold dark // backing (>= 4.5), bright tick (>= 2.2), and >= 5 digit stroke + shadow stroke
    const dmgPipe = new FeedbackPipeline({ seed: 11402 });
    dmgPipe.damageNumbers.spawn({
      x: 640,
      y: 340,
      damage: 14,
      isCrit: false,
      armorMitigated: true,
    });
    const strokeOps: Array<{ readonly color: string; readonly width: number }> = [];
    const textStrokeOps: Array<{ readonly text: string; readonly y: number; readonly width: number; readonly color: string }> = [];
    let curStroke = '';
    let curWidth = 1;
    const dmgCtx = {
      save() {},
      restore() {},
      clearRect() {},
      fillRect() {},
      strokeRect() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      arc() {},
      ellipse() {},
      fill() {},
      stroke() {
        strokeOps.push({ color: curStroke, width: curWidth });
      },
      setLineDash() {},
      translate() {},
      rotate() {},
      scale() {},
      fillText() {},
      strokeText(text: string, _x: number, y: number) {
        textStrokeOps.push({ text, y, width: curWidth, color: curStroke });
      },
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      get strokeStyle() {
        return curStroke;
      },
      set strokeStyle(v: string) {
        curStroke = v;
      },
      get lineWidth() {
        return curWidth;
      },
      set lineWidth(v: number) {
        curWidth = v;
      },
      fillStyle: '',
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
    } as unknown as CanvasRenderingContext2D;

    const dmgSnap: RenderWorldSnapshot = {
      tick: 60,
      elapsedMs: 1000,
      width: 1280,
      height: 720,
      defenseLineY: 610,
      road: { left: 320, right: 960, top: 0, bottom: 720, orientation: 'vertical' },
      phase: 'combat',
      tide: 1,
      totalTides: 12,
      tideProgress: 0.1,
      kills: 0,
      turret: {
        x: 640,
        y: 650,
        aimAngle: -Math.PI / 2,
        hp: 100,
        maxHp: 100,
        heat: 20,
        maxHeat: 100,
        overheated: false,
        weaponId: 'autocannon',
      },
      enemies: [],
      projectiles: [],
    };
    new CanvasRenderer().render(dmgCtx, dmgSnap, dmgPipe, { showAimReticle: false, showMinimalHud: false });

    const armoredDarkTick = strokeOps.find(
      (s) => s.color.toUpperCase() === PALETTE.damageNumber.stroke.toUpperCase() && s.width >= 4.5,
    );
    const armoredBrightTick = strokeOps.find(
      (s) => s.color.toUpperCase() === PALETTE.damageNumber.armoredTick.toUpperCase() && s.width >= 2.2,
    );
    expect(armoredDarkTick, 'Canvas2D armored // backing lineWidth >= 4.5').toBeDefined();
    expect(armoredBrightTick, 'Canvas2D armored // foreground lineWidth >= 2.2').toBeDefined();
    const digitStrokes = textStrokeOps.filter((op) => op.text === '14');
    expect(digitStrokes.some((op) => op.y >= 1.5 && op.width >= 5), 'Canvas2D armored shadow stroke').toBe(true);
    expect(digitStrokes.some((op) => op.y === 0 && op.width >= 5), 'Canvas2D armored main stroke >= 5').toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Target 2: Friendly burnZone Copper-Ember Distinction vs Enemy area_blast
// ---------------------------------------------------------------------------

describe('R114 Target 2: Friendly burnZone copper-vermilion/ember hue separation vs enemy area_blast', () => {
  it('2A. shifts burnZone outer rim & Flash-ON ember highlights >= 15 deg (steady) / >= 18 deg (Flash-ON) away from golden-yellow enemy area_blast while preserving locked 0xf4a644 steady fleck', () => {
    const enemySteadyHue = rgbHueDeg(TELEGRAPH_AREA_STANDARD_STEADY_HEX); // ~37.8 deg
    const enemyFlashHue = rgbHueDeg(TELEGRAPH_AREA_STANDARD_FLASH_HEX); // ~50.3 deg

    const toneOff = resolveBurnZoneVisualTone(100, 156, false, 0, 0);
    const toneOn = resolveBurnZoneVisualTone(100, 156, true, 1.0, 0);

    const rimSteadyHue = rgbHueDeg(toneOff.rimColor);
    const rimFlashHue = rgbHueDeg(toneOn.rimColor);
    const fleckFlashHue = rgbHueDeg(toneOn.fleckColor);

    // Friendly burnZone rim sits firmly in molten copper-vermilion/orange, unmistakably distinct from enemy golden-yellow area_blast
    expect(rimSteadyHue, `steady rim hue ${rimSteadyHue.toFixed(1)} <= 26 deg`).toBeLessThanOrEqual(26);
    expect(enemySteadyHue - rimSteadyHue, 'steady hue delta >= 15 deg').toBeGreaterThanOrEqual(15);
    expect(rimFlashHue, `flash rim hue ${rimFlashHue.toFixed(1)} <= 32 deg`).toBeLessThanOrEqual(32);
    expect(enemyFlashHue - rimFlashHue, 'Flash-ON rim hue delta >= 18 deg').toBeGreaterThanOrEqual(18);
    expect(fleckFlashHue, `flash fleck hue ${fleckFlashHue.toFixed(1)} <= 32 deg`).toBeLessThanOrEqual(32);
    expect(enemyFlashHue - fleckFlashHue, 'Flash-ON fleck hue delta >= 18 deg').toBeGreaterThanOrEqual(18);

    // Preserves pre-existing reduced-motion showcase lock on steady fleckColor (0xf4a644) & fleckAlpha (0.78)
    expect(toneOff.fleckColor).toBe(0xf4a644);
    expect(toneOff.fleckAlpha).toBeCloseTo(0.78, 9);

    // Reduced-motion time-invariance: resolveBurnZoneVisualTone freezes pulse01=0 across timeMs
    const toneRm0 = resolveBurnZoneVisualTone(100, 156, true, 1.0, 0, true);
    const toneRmMid = resolveBurnZoneVisualTone(100, 156, true, 1.0, 322, true);
    const toneRmLate = resolveBurnZoneVisualTone(100, 156, true, 1.0, 910, true);
    expect(toneRm0).toEqual(toneRmMid);
    expect(toneRm0).toEqual(toneRmLate);
    expect(toneRm0.rimAlpha).toBeCloseTo(0.92, 9);
    expect(toneRm0.rimColor).toBe(toneOn.rimColor);
    expect(toneRm0.fleckColor).toBe(toneOn.fleckColor);

    // Scatter isolation: breach_scatter keeps SCATTER_GLOW_STEADY (0xf2ab44) untouched by burnZone copper-vermilion shift
    const scatterSpy = new BurnZoneAuditSpy();
    const scatterProj: DeliveryProjectileSnapshot = {
      x: 270,
      y: 420,
      vx: 0,
      vy: -600,
      radius: 4,
      delivery: 'breach_scatter',
    };
    drawDeliveryProjectile(scatterSpy, scatterProj, false, 0, 0);
    const scatterColors = new Set(scatterSpy.tris.map((t) => t.color));
    expect(scatterColors.has(0xf2ab44), 'breach_scatter keeps SCATTER_GLOW_STEADY 0xf2ab44').toBe(true);
    expect(scatterColors.has(toneOff.rimColor), 'breach_scatter never inherits burnZone 0xff8e4a').toBe(false);
  });

  it('2B. preserves exact 200 triangles, strict 2-Pass, WCAG >= 3.05:1 over all 6 surfaces x 2x Bulwark aura, and 101-step flash monotonicity', () => {
    const zone: BurnZoneSnapshot = { x: 270, y: 360, radius: 70, remainingTicks: 100, maxTicks: 156 };
    const periodMs = 1000 / BULWARK_AURA_PULSE_HZ;
    const burnTroughMs = (0.75 / 1.55) * 1000;
    const surfaces = [0x181c23, 0x1e2027, 0x25282f, 0x2f343e, 0x333845, 0x464b56] as const;

    // 1. 101-step flash monotonicity & WCAG >= 3.05:1 on asphalt + 2x Bulwark aura
    let prevRimF = -1;
    let prevRim8 = -1;
    let prevFleckF = -1;
    let prevFleck8 = -1;
    const asphRgb = unpackHex(ASPHALT_HEX);

    for (let step = 0; step <= 100; step += 1) {
      const f = step / 100;
      const tone = resolveBurnZoneVisualTone(100, 156, f > 0, f, burnTroughMs);
      const rimF = rgbLum(blendFloat(unpackHex(tone.rimColor), tone.rimAlpha, asphRgb));
      const rim8 = rgbLum(blend8Bit(unpackHex(tone.rimColor), tone.rimAlpha, asphRgb));
      const flkF = rgbLum(blendFloat(unpackHex(tone.fleckColor), tone.fleckAlpha, asphRgb));
      const flk8 = rgbLum(blend8Bit(unpackHex(tone.fleckColor), tone.fleckAlpha, asphRgb));

      if (prevRimF >= 0) {
        expect(rimF, `rim float monotonic @ ${step}%`).toBeGreaterThanOrEqual(prevRimF - 1e-12);
        expect(rim8, `rim 8-bit monotonic @ ${step}%`).toBeGreaterThanOrEqual(prevRim8 - 1e-12);
        expect(flkF, `fleck float monotonic @ ${step}%`).toBeGreaterThanOrEqual(prevFleckF - 1e-12);
        expect(flk8, `fleck 8-bit monotonic @ ${step}%`).toBeGreaterThanOrEqual(prevFleck8 - 1e-12);
      }
      prevRimF = rimF;
      prevRim8 = rim8;
      prevFleckF = flkF;
      prevFleck8 = flk8;

      if (step === 0 || step === 50 || step === 100) {
        for (const auraPhaseMs of [periodMs * 0.75, periodMs * 0.25] as const) {
          const aura = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), f > 0, f, auraPhaseMs);
          for (const surf of surfaces) {
            for (const layers of [0, 1, 2] as const) {
              if (surf === 0x464b56 && layers > 0) continue;
              const bg = applyBulwarkLayers(surf, aura, layers);
              const crRimF = contrastRatio(rgbLum(blendFloat(unpackHex(tone.rimColor), tone.rimAlpha, bg.f)), rgbLum(bg.f));
              const crRim8 = contrastRatio(rgbLum(blend8Bit(unpackHex(tone.rimColor), tone.rimAlpha, bg.b8)), rgbLum(bg.b8));
              const crFlkF = contrastRatio(rgbLum(blendFloat(unpackHex(tone.fleckColor), tone.fleckAlpha, bg.f)), rgbLum(bg.f));
              const crFlk8 = contrastRatio(rgbLum(blend8Bit(unpackHex(tone.fleckColor), tone.fleckAlpha, bg.b8)), rgbLum(bg.b8));
              expect(crRimF, `rim float CR @ ${step}% surf=0x${surf.toString(16)} L=${layers}`).toBeGreaterThanOrEqual(3.05);
              expect(crRim8, `rim 8-bit CR @ ${step}% surf=0x${surf.toString(16)} L=${layers}`).toBeGreaterThanOrEqual(3.05);
              expect(crFlkF, `fleck float CR @ ${step}% surf=0x${surf.toString(16)} L=${layers}`).toBeGreaterThanOrEqual(3.05);
              expect(crFlk8, `fleck 8-bit CR @ ${step}% surf=0x${surf.toString(16)} L=${layers}`).toBeGreaterThanOrEqual(3.05);
            }
          }
        }
      }
    }

    // 2. Real drawBurnZone geometry: exact 200 triangles, 0 strokePath/earcut, 0 orphan fillStyles, strict 2-Pass
    for (const [flashVisible, flashIntensity] of [
      [false, 0],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      const spy = new BurnZoneAuditSpy();
      drawBurnZone(spy, zone, flashVisible, flashIntensity, 420);
      expect(spy.forbidden).toEqual([]);
      expect(spy.nonFiniteArgs).toBe(0);
      expect(spy.countOrphanStyles()).toBe(0);
      expect(spy.tris.length).toBe(200);

      const darkOrders = spy.tris.filter((t) => BURN_DARK_HEXES.has(t.color)).map((t) => t.order);
      const brightOrders = spy.tris.filter((t) => !BURN_DARK_HEXES.has(t.color)).map((t) => t.order);
      expect(darkOrders.length).toBe(88);
      expect(brightOrders.length).toBe(112);
      expect(Math.max(...darkOrders)).toBeLessThan(Math.min(...brightOrders));
    }
  });
});

// ---------------------------------------------------------------------------
// Zero-GC & Source Hygiene Guards on Touched Hot Paths
// ---------------------------------------------------------------------------

describe('R114 Zero-GC & Hot-Path Hygiene', () => {
  it('keeps drawArmoredAccent and fillBurnZoneVisualTone strictly zero-allocation and clean', () => {
    const pdnSrc = readFileSync(resolve(process.cwd(), 'src/render/phaserDamageNumbers.ts'), 'utf8');
    const tvSrc = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');

    const armoredBody = extractMethodBody(pdnSrc, 'private drawArmoredAccent(');
    const toneBody = extractMethodBody(tvSrc, 'function fillBurnZoneVisualTone(');

    for (const [name, body] of [
      ['drawArmoredAccent', armoredBody],
      ['fillBurnZoneVisualTone', toneBody],
    ] as const) {
      expect(body, `${name}: zero constructor allocations`).not.toMatch(/\bnew\s+[A-Za-z_$]/);
      expect(body, `${name}: zero closure allocations`).not.toContain('=>');
      expect(body, `${name}: zero array literals`).not.toMatch(/[=:(,]\s*\[/);
      expect(body, `${name}: zero non-deterministic RNG`).not.toContain('Math' + '.random');
      expect(body, `${name}: zero debug logging`).not.toContain('console' + '.log');
    }
  });
});
