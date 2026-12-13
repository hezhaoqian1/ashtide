import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  drawTurretShowcaseModal,
  type ShowcaseModalRenderOptions,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_LANE_RECT,
  SHOWCASE_TURRET_X,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseDummyView,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import { DEFAULT_FEEL_CONFIG } from '../src/render/config.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  PhaserDamageNumberRenderer,
  resolveCrispDamageNumberAlpha,
} from '../src/render/phaserDamageNumbers.ts';
import {
  drawBurnZone,
  drawDeliveryProjectile,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Luminance, Geometry & Recording Spy Helpers
// ---------------------------------------------------------------------------

const DARK_BACKING_HEXES = new Set<number>([0x0d1015, 0x141316, 0x221714]);
const BURN_COLOR_HEX = 0xf97316;
const WHITE_FLASH_HEX = 0xfffbeb;
const COLOR_STROKE = Number.parseInt(PALETTE.damageNumber.stroke.slice(1), 16);
const COLOR_CRIT_PLATE_BG = Number.parseInt(PALETTE.damageNumber.critPlateBg.slice(1), 16);
const HIGHWAY_CLIP: TurretClipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 814 };
const GUARDRAIL_INNER_CLIP: TurretClipBounds = { minX: 54, maxX: 486, minY: 74, maxY: 814 };

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function rgbLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function hexRelativeLuminance(hex: number): number {
  return rgbLuminance((hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff);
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

class StrictRenderSpy implements GraphicsLike {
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

  findConsecutiveDuplicateFillStyles(): RecordedStyle[] {
    const dups: RecordedStyle[] = [];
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

function triMaxRadiusFrom(t: RecordedTri, cx: number, cy: number): number {
  return Math.max(
    Math.hypot(t.x0 - cx, t.y0 - cy),
    Math.hypot(t.x1 - cx, t.y1 - cy),
    Math.hypot(t.x2 - cx, t.y2 - cy),
  );
}

function assertTrisInsideClipBounds(
  tris: readonly RecordedTri[],
  clip: TurretClipBounds,
  label: string,
): void {
  for (const t of tris) {
    for (const vx of [t.x0, t.x1, t.x2]) {
      expect(vx, `${label}: vertex x=${vx} < clip.minX=${clip.minX}`).toBeGreaterThanOrEqual(clip.minX - 1e-6);
      expect(vx, `${label}: vertex x=${vx} > clip.maxX=${clip.maxX}`).toBeLessThanOrEqual(clip.maxX + 1e-6);
    }
    for (const vy of [t.y0, t.y1, t.y2]) {
      expect(vy, `${label}: vertex y=${vy} < clip.minY=${clip.minY}`).toBeGreaterThanOrEqual(clip.minY - 1e-6);
      expect(vy, `${label}: vertex y=${vy} > clip.maxY=${clip.maxY}`).toBeLessThanOrEqual(clip.maxY + 1e-6);
    }
  }
}

function countDarkAfterBright(tris: readonly RecordedTri[]): {
  readonly darkCount: number;
  readonly brightCount: number;
  readonly darkAfterBright: number;
} {
  let darkCount = 0;
  let brightCount = 0;
  let firstBrightOrder = Number.POSITIVE_INFINITY;
  for (let i = 0; i < tris.length; i += 1) {
    const t = tris[i]!;
    const isDark = DARK_BACKING_HEXES.has(t.color) || hexRelativeLuminance(t.color) < 0.02;
    if (isDark) darkCount += 1;
    else {
      brightCount += 1;
      if (t.order < firstBrightOrder) firstBrightOrder = t.order;
    }
  }
  let darkAfterBright = 0;
  if (Number.isFinite(firstBrightOrder)) {
    for (let i = 0; i < tris.length; i += 1) {
      const t = tris[i]!;
      const isDark = DARK_BACKING_HEXES.has(t.color) || hexRelativeLuminance(t.color) < 0.02;
      if (isDark && t.order > firstBrightOrder) darkAfterBright += 1;
    }
  }
  return { darkCount, brightCount, darkAfterBright };
}

interface RecordedDamagePrim {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
}

class RecordingDamageGfx {
  readonly prims: RecordedDamagePrim[] = [];
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  fillTriangle?: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => this;
  fillRect?: (x: number, y: number, w: number, h: number) => this;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private strokeColor = 0xffffff;
  private strokeAlpha = 1;
  private seq = 0;

  constructor(webglFast: boolean) {
    if (webglFast) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.check(x0, y0, x1, y1, x2, y2, this.fillColor, this.fillAlpha);
        this.prims.push({ order: this.seq++, color: this.fillColor, alpha: this.fillAlpha });
        return this;
      };
    }
    this.fillRect = (x, y, w, h) => {
      this.check(x, y, w, h, this.fillColor, this.fillAlpha);
      this.prims.push({ order: this.seq++, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    };
  }

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  clear(): this {
    this.prims.length = 0;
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
    this.prims.push({ order: this.seq++, color: this.fillColor, alpha: this.fillAlpha });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.check(this.strokeColor, this.strokeAlpha);
    this.prims.push({ order: this.seq++, color: this.strokeColor, alpha: this.strokeAlpha });
    return this;
  }

  destroy(): void {}
}

interface MockTextRec {
  text: string;
  alpha: number;
  visible: boolean;
  depth: number;
}

function createMockDamageScene(webglFast = true): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingDamageGfx;
  readonly critGfx: RecordingDamageGfx;
  readonly texts: MockTextRec[];
  readonly getNonFiniteTextArgs: () => number;
} {
  const baseGfx = new RecordingDamageGfx(webglFast);
  const critGfx = new RecordingDamageGfx(webglFast);
  const texts: MockTextRec[] = [];
  let gfxIdx = 0;
  let nonFiniteText = 0;
  const check = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) nonFiniteText += 1;
    }
  };
  const scene = {
    time: { now: 0 },
    add: {
      graphics: () => (gfxIdx++ === 0 ? baseGfx : critGfx),
      text: (_x: number, _y: number, initText: string) => {
        const metrics = { ascent: 20, descent: 6, fontSize: 26 };
        const rec: MockTextRec = { text: initText, alpha: 1, visible: true, depth: 0 };
        texts.push(rec);
        return {
          style: {
            resolution: 2,
            metrics,
            setStyle() {},
            getTextMetrics: () => metrics,
          },
          setOrigin(x: number, y = x) {
            check(x, y);
            return this;
          },
          setDepth(d: number) {
            check(d);
            rec.depth = d;
            return this;
          },
          setVisible(v: boolean) {
            rec.visible = v;
            return this;
          },
          setPosition(x: number, y: number) {
            check(x, y);
            return this;
          },
          setRotation(r: number) {
            check(r);
            return this;
          },
          setScale(s: number) {
            check(s);
            return this;
          },
          setAlpha(a: number) {
            check(a);
            rec.alpha = a;
            return this;
          },
          setResolution(res: number) {
            check(res);
            return this;
          },
          setStyle() {
            return this;
          },
          setText(t: string) {
            rec.text = t;
            return this;
          },
          destroy() {},
        };
      },
    },
  } as unknown as Phaser.Scene;
  return { scene, baseGfx, critGfx, texts, getNonFiniteTextArgs: () => nonFiniteText };
}

interface FakeWebGLTex {
  id: number;
  webGLTexture: { readonly handle: number } | null;
  destroyed: boolean;
  pixels: { width: number; height: number; snapshot: string } | null;
}

interface FakeWebGLTextObj {
  _text: string;
  readonly text: string;
  scene: unknown;
  width: number;
  height: number;
  originX: number;
  originY: number;
  displayOriginX: number;
  displayOriginY: number;
  depth: number;
  visible: boolean;
  renderer: unknown;
  canvas: { width: number; height: number; snapshot: string };
  frame: {
    source: {
      width: number;
      height: number;
      resolution: number;
      glTexture: FakeWebGLTex | null;
    } | null;
    width: number;
    height: number;
    readonly glTexture: FakeWebGLTex | null;
    setSize: (w: number, h: number) => void;
  };
  style: {
    fontSize: string;
    fontStyle: string;
    color: string;
    stroke: string;
    strokeThickness: number;
    resolution: number;
    shadow: unknown;
    metrics: { ascent: number; descent: number; fontSize: number };
    getTextMetrics: () => { ascent: number; descent: number; fontSize: number };
    setStyle: (payload: Record<string, unknown>, shouldUpdate?: boolean) => void;
  };
  updateDisplayOrigin: () => void;
  updateText: () => void;
  setOrigin: (ox: number, oy?: number) => FakeWebGLTextObj;
  setDepth: (d: number) => FakeWebGLTextObj;
  setVisible: (v: boolean) => FakeWebGLTextObj;
  setPosition: () => FakeWebGLTextObj;
  setRotation: () => FakeWebGLTextObj;
  setScale: () => FakeWebGLTextObj;
  setAlpha: () => FakeWebGLTextObj;
  setText: (t: string) => FakeWebGLTextObj;
  setResolution: (r: number) => FakeWebGLTextObj;
  destroy: () => void;
}

function createSharedWebGLDamageScene(): {
  readonly scene: Phaser.Scene;
  readonly createdTexts: FakeWebGLTextObj[];
  readonly liveTextures: Set<FakeWebGLTex>;
  readonly getCanvasToTextureCalls: () => number;
  readonly getNullHandleDstWrites: () => number;
  readonly getDoubleDeletes: () => number;
  readonly makeDeadWrapper: () => FakeWebGLTex;
} {
  const liveTextures = new Set<FakeWebGLTex>();
  const createdTexts: FakeWebGLTextObj[] = [];
  let nextTexId = 1;
  let canvasToTextureCalls = 0;
  let nullHandleDstWrites = 0;
  let doubleDeletes = 0;

  const makeLiveTex = (canvas: { width: number; height: number; snapshot: string }): FakeWebGLTex => {
    const tex: FakeWebGLTex = {
      id: nextTexId++,
      webGLTexture: { handle: nextTexId },
      destroyed: false,
      pixels: canvas,
    };
    liveTextures.add(tex);
    return tex;
  };

  const makeDeadWrapper = (): FakeWebGLTex => {
    const tex: FakeWebGLTex = {
      id: nextTexId++,
      webGLTexture: null,
      destroyed: false,
      pixels: null,
    };
    liveTextures.add(tex);
    return tex;
  };

  const renderer = {
    type: 2, // Phaser.WEBGL
    gl: {
      isContextLost: () => false,
    },
    contextLost: false,
    on() {},
    off() {},
    canvasToTexture(
      canvas: { width: number; height: number; snapshot: string },
      dst: FakeWebGLTex | null,
    ): FakeWebGLTex {
      canvasToTextureCalls += 1;
      if (dst !== null) {
        if (dst.webGLTexture === null) {
          // Real Phaser 3.90 WebGLRenderer.canvasToTexture reuses dst wrapper without recreating null webGLTexture
          nullHandleDstWrites += 1;
        }
        dst.pixels = canvas;
        return dst;
      }
      return makeLiveTex(canvas);
    },
    deleteTexture(tex: FakeWebGLTex | null) {
      if (!tex) return;
      if (tex.destroyed) {
        doubleDeletes += 1;
        return;
      }
      tex.destroyed = true;
      tex.webGLTexture = null;
      liveTextures.delete(tex);
    },
  };

  const baseGfx = new RecordingDamageGfx(true);
  const critGfx = new RecordingDamageGfx(true);
  let gfxIdx = 0;

  const sceneObj = {
    time: { now: 0 },
    game: { renderer },
    sys: { game: { renderer } },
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
          shadow?: unknown;
          metrics?: { ascent: number; descent: number; fontSize: number };
        },
      ) {
        const res = initStyle.resolution ?? 2;
        const initFs = Number.parseFloat(initStyle.fontSize ?? '26') || 26;
        const canvas = { width: 1, height: 1, snapshot: '' };
        const frameSource: {
          width: number;
          height: number;
          resolution: number;
          glTexture: FakeWebGLTex | null;
        } = {
          width: 1,
          height: 1,
          resolution: res,
          glTexture: makeLiveTex(canvas),
        };
        const frame = {
          source: frameSource as typeof frameSource | null,
          width: 1,
          height: 1,
          get glTexture() {
            return frame.source?.glTexture ?? null;
          },
          setSize(w: number, h: number) {
            frame.width = w;
            frame.height = h;
          },
        };
        const textObj: FakeWebGLTextObj = {
          _text: initialText,
          get text() {
            return textObj._text;
          },
          scene: sceneObj,
          width: 1,
          height: 1,
          originX: 0,
          originY: 0,
          displayOriginX: 0,
          displayOriginY: 0,
          depth: 0,
          visible: true,
          renderer,
          canvas,
          frame,
          style: {
            fontSize: initStyle.fontSize ?? '26px',
            fontStyle: initStyle.fontStyle ?? '700',
            color: initStyle.color ?? '#f8fafc',
            stroke: initStyle.stroke ?? '#090b10',
            strokeThickness: initStyle.strokeThickness ?? 4,
            resolution: res,
            shadow: (initStyle.shadow ?? null) as unknown,
            metrics: initStyle.metrics
              ? { ...initStyle.metrics }
              : { ascent: initFs * 0.8, descent: initFs * 0.2, fontSize: initFs },
            getTextMetrics() {
              return textObj.style.metrics;
            },
            setStyle(payload: Record<string, unknown>, shouldUpdate = true) {
              if (typeof payload.fontSize === 'string') textObj.style.fontSize = payload.fontSize;
              if (typeof payload.fontStyle === 'string') textObj.style.fontStyle = payload.fontStyle;
              if (typeof payload.color === 'string') textObj.style.color = payload.color;
              if (typeof payload.stroke === 'string') textObj.style.stroke = payload.stroke;
              if (typeof payload.strokeThickness === 'number') {
                textObj.style.strokeThickness = payload.strokeThickness;
              }
              if (typeof payload.resolution === 'number') {
                textObj.style.resolution = payload.resolution;
              }
              if ('shadow' in payload) {
                textObj.style.shadow = payload.shadow;
              }
              if (payload.metrics && typeof payload.metrics === 'object') {
                textObj.style.metrics = {
                  ...(payload.metrics as { ascent: number; descent: number; fontSize: number }),
                };
              }
              if (shouldUpdate) {
                textObj.updateText();
              }
            },
          },
          updateDisplayOrigin() {
            textObj.displayOriginX = textObj.originX * textObj.width;
            textObj.displayOriginY = textObj.originY * textObj.height;
          },
          updateText() {
            const fs = Number.parseFloat(textObj.style.fontSize) || 26;
            const logicalW = Math.max(1, textObj._text.length * Math.round(fs * 0.6));
            const logicalH = Math.max(1, Math.round(fs * 1.2));
            const r = textObj.style.resolution;
            const pixelW = Math.max(1, Math.round(logicalW * r));
            const pixelH = Math.max(1, Math.round(logicalH * r));
            textObj.width = logicalW;
            textObj.height = logicalH;
            textObj.updateDisplayOrigin();
            textObj.canvas.snapshot = `${textObj._text}|${textObj.style.fontSize}|${textObj.style.color}|r${r}`;
            if (textObj.canvas.width !== pixelW || textObj.canvas.height !== pixelH) {
              textObj.canvas.width = pixelW;
              textObj.canvas.height = pixelH;
              frame.setSize(pixelW, pixelH);
            }
            if (frame.source) {
              frame.source.glTexture = renderer.canvasToTexture(
                textObj.canvas,
                frame.source.glTexture,
              );
            }
          },
          setOrigin(ox: number, oy = ox) {
            textObj.originX = ox;
            textObj.originY = oy;
            textObj.updateDisplayOrigin();
            return textObj;
          },
          setDepth(d: number) {
            textObj.depth = d;
            return textObj;
          },
          setVisible(v: boolean) {
            textObj.visible = v;
            return textObj;
          },
          setPosition() {
            return textObj;
          },
          setRotation() {
            return textObj;
          },
          setScale() {
            return textObj;
          },
          setAlpha() {
            return textObj;
          },
          setText(t: string) {
            if (t !== textObj._text) {
              textObj._text = t;
              textObj.updateText();
            }
            return textObj;
          },
          setResolution(r: number) {
            textObj.style.resolution = r;
            textObj.updateText();
            return textObj;
          },
          destroy() {
            textObj.scene = undefined;
            if (frame.source?.glTexture) {
              renderer.deleteTexture(frame.source.glTexture);
              frame.source.glTexture = null;
            }
            frame.source = null;
          },
        };
        if (initialText !== '暴击') {
          createdTexts.push(textObj);
        }
        return textObj;
      },
    },
  };

  return {
    scene: sceneObj as unknown as Phaser.Scene,
    createdTexts,
    liveTextures,
    getCanvasToTextureCalls: () => canvasToTextureCalls,
    getNullHandleDstWrites: () => nullHandleDstWrites,
    getDoubleDeletes: () => doubleDeletes,
    makeDeadWrapper,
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
    text: isCrit ? '240' : isArmored ? '36' : '72',
    damage: isCrit ? 240 : isArmored ? 36 : 72,
    x: 270,
    y: 340,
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
    ageMs: 20,
    lifetimeMs: isCrit ? 720 : isArmored ? 540 : 680,
    targetId: `e-${id}`,
    originX: 252,
    originY: 362,
    comboIndex: 0,
    boxWidth: 72,
    boxHeight: 36,
    tiltRad: isCrit ? -0.04 : 0,
    slashAlpha: isCrit ? 0.9 : 0,
    ...overrides,
  };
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

// ---------------------------------------------------------------------------
// 1. Polish #1: BurnZone & Cinderlob Mortar Perimeter Containment & ClipBounds
// ---------------------------------------------------------------------------

describe('R108 Polish #1: Cinderlob burnZone & mortar reticle eliminate perimeter T/⊥ overhangs & honor clipBounds', () => {
  it('1A. keeps every drawBurnZone triangle vertex (vein backings, vein cores/tips, orbiting sparks, rising flecks, rims) strictly inside circular crater radius across tiny/showcase/combat radii with strict 2-Pass, 0 orphan fillStyle, and reducedMotion invariance', () => {
    const radii = [0.25, 1.5, 3, 4, 6, 10, 20, 32, 60, 70, 90] as const;
    const coords: ReadonlyArray<readonly [number, number]> = [
      [270, 360],
      [182, 248],
      [344, 412],
    ];
    const times = [0, 180, 420, 950, 1680, 2340] as const;

    for (const radius of radii) {
      const outerRimW = Math.min(3.2, radius * 0.45);
      const outerBackW = Math.min(outerRimW + 2.0, radius * 0.72);
      const outerRimR = Math.max(outerBackW * 0.5, radius - outerBackW * 0.5);
      const innerBoundary = Math.min(outerRimR - outerRimW * 0.5, radius * 0.90);

      for (const [cx, cy] of coords) {
        const zone: BurnZoneSnapshot = {
          x: cx,
          y: cy,
          radius,
          remainingTicks: 108,
          maxTicks: 156,
        };

        for (const reducedMotion of [false, true] as const) {
          for (const timeMs of times) {
            const gBoth = new StrictRenderSpy();
            drawBurnZone(gBoth, zone, true, 1.0, timeMs, undefined, reducedMotion, 'both');
            gBoth.assertClean(`burnZone r=${radius} (${cx},${cy}) rm=${reducedMotion} t=${timeMs}`);
            expect(gBoth.findOrphanFillStyles()).toEqual([]);

            // Exact 200 triangles for all non-degenerate radii (>= 1.5)
            if (radius >= 1.5) {
              expect(gBoth.tris.length).toBe(200);
            }

            // Strict 2-Pass: darkAfterBright === 0
            const orderStats = countDarkAfterBright(gBoth.tris);
            expect(orderStats.darkAfterBright).toBe(0);

            // Split 'backing' + 'foreground' bit-identical to 'both'
            const gSplit = new StrictRenderSpy();
            drawBurnZone(gSplit, zone, true, 1.0, timeMs, undefined, reducedMotion, 'backing');
            drawBurnZone(gSplit, zone, true, 1.0, timeMs, undefined, reducedMotion, 'foreground');
            expect(gSplit.tris).toEqual(gBoth.tris);

            // 1. EVERY triangle vertex across ALL 6 layers stays strictly inside circular crater radius
            for (const tri of gBoth.tris) {
              const maxDist = triMaxRadiusFrom(tri, cx, cy);
              expect(
                maxDist,
                `burnZone r=${radius} t=${timeMs} color=0x${tri.color.toString(16)} vertex dist=${maxDist.toFixed(4)} > radius=${radius}`,
              ).toBeLessThanOrEqual(radius + 1e-5);
            }

            // 2. Slag vein recesses [56..71], vein cores/tips [120..135], orbiting sparks [184..193], and rising flecks [194..199]
            //    must ALL stay strictly inside innerBoundary = min(outerRimR - outerRimW/2, radius * 0.90)
            if (gBoth.tris.length === 200) {
              const innerSlices = [
                { label: 'vein-recess', tris: gBoth.tris.slice(56, 72) },
                { label: 'vein-fg', tris: gBoth.tris.slice(120, 136) },
                { label: 'orbit-sparks', tris: gBoth.tris.slice(184, 194) },
                { label: 'rising-flecks', tris: gBoth.tris.slice(194, 200) },
              ] as const;

              for (const slice of innerSlices) {
                for (const tri of slice.tris) {
                  const maxDist = triMaxRadiusFrom(tri, cx, cy);
                  expect(
                    maxDist,
                    `burnZone r=${radius} t=${timeMs} ${slice.label} dist=${maxDist.toFixed(4)} > innerBoundary=${innerBoundary.toFixed(4)}`,
                  ).toBeLessThanOrEqual(innerBoundary + 1e-5);
                }
              }
            }
          }
        }
      }
    }
  });

  it('1B. clamps delayed_mortar ground reticle cardinal ticks strictly inside blastR (zero +4px T/⊥/├/┤ outer stick overhangs) while preserving strict 2-Pass and outer blast ring radius', () => {
    for (const blastRadius of [42, 60, 70] as const) {
      const proj: DeliveryProjectileSnapshot = {
        x: 270,
        y: 480,
        vx: 0,
        vy: -320,
        radius: 7,
        delivery: 'delayed_mortar',
        targetX: 270,
        targetY: 310,
        blastRadius,
        fuseProgress: 0.45,
      };

      const gBoth = new StrictRenderSpy();
      drawDeliveryProjectile(gBoth, proj, true, 1.0, 240, undefined, undefined, false, 'both');
      gBoth.assertClean(`delayed_mortar blastR=${blastRadius}`);
      expect(gBoth.findOrphanFillStyles()).toEqual([]);

      // Reticle tris sit around (270, 310) (shell is far south at y=480)
      const reticleTris = gBoth.tris.filter(
        (t) => Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 270, (t.y0 + t.y1 + t.y2) / 3 - 310) < blastRadius + 20,
      );
      expect(reticleTris.length).toBeGreaterThanOrEqual(60);

      // Ring backing outer edge is blastR + 2.4; NO reticle vertex may jut out as a +4px cardinal overhang!
      const maxAllowedReticleR = blastRadius + 2.5;
      for (const tri of reticleTris) {
        const d = triMaxRadiusFrom(tri, 270, 310);
        expect(
          d,
          `delayed_mortar blastR=${blastRadius} reticle vertex dist=${d.toFixed(3)} exceeds outer ring (${maxAllowedReticleR})`,
        ).toBeLessThanOrEqual(maxAllowedReticleR);
      }

      // Outer ring still visually marks exact blastRadius in all 4 directions
      let maxR = 0;
      for (const tri of reticleTris) {
        const d = triMaxRadiusFrom(tri, 270, 310);
        if (d > maxR) maxR = d;
      }
      expect(maxR).toBeGreaterThanOrEqual(blastRadius);

      // Split 'backing' + 'foreground' exact parity and strict 2-Pass
      const gBk = new StrictRenderSpy();
      const gFg = new StrictRenderSpy();
      drawDeliveryProjectile(gBk, proj, true, 1.0, 240, undefined, undefined, false, 'backing');
      drawDeliveryProjectile(gFg, proj, true, 1.0, 240, undefined, undefined, false, 'foreground');
      expect(gBk.tris.length + gFg.tris.length).toBe(gBoth.tris.length);
      expect(gBk.findOrphanFillStyles()).toEqual([]);
      expect(gFg.findOrphanFillStyles()).toEqual([]);
    }
  });

  it('1C. enforces left/right clipBounds guardrail non-overflow for edge-hugging drawBurnZone & delayed_mortar reticles across backing, foreground, and both passes with 0 vertices outside clipBounds.minX..maxX and 0 orphan styles', () => {
    const edgeZones: ReadonlyArray<{ readonly label: string; readonly zone: BurnZoneSnapshot }> = [
      { label: 'left-edge-108', zone: { x: 108, y: 360, radius: 60, remainingTicks: 112, maxTicks: 156 } },
      { label: 'left-flush-80', zone: { x: 80, y: 310, radius: 60, remainingTicks: 96, maxTicks: 156 } },
      { label: 'left-curb-54', zone: { x: 54, y: 420, radius: 60, remainingTicks: 84, maxTicks: 156 } },
      { label: 'right-edge-432', zone: { x: 432, y: 360, radius: 60, remainingTicks: 112, maxTicks: 156 } },
      { label: 'right-flush-460', zone: { x: 460, y: 310, radius: 60, remainingTicks: 96, maxTicks: 156 } },
      { label: 'right-curb-486', zone: { x: 486, y: 420, radius: 60, remainingTicks: 84, maxTicks: 156 } },
    ];

    for (const clip of [HIGHWAY_CLIP, GUARDRAIL_INNER_CLIP] as const) {
      for (const { label, zone } of edgeZones) {
        for (const reducedMotion of [false, true] as const) {
          for (const timeMs of [0, 420, 1260] as const) {
            const tag = `${label} clip=[${clip.minX},${clip.maxX}] rm=${reducedMotion} t=${timeMs}`;
            const gBoth = new StrictRenderSpy();
            drawBurnZone(gBoth, zone, true, 1.0, timeMs, clip, reducedMotion, 'both');
            gBoth.assertClean(`${tag} both`);
            expect(gBoth.findOrphanFillStyles(), `${tag} both: 0 orphan fillStyle`).toEqual([]);
            expect(gBoth.tris.length, `${tag}: non-vacuous clipped burnZone`).toBeGreaterThan(20);
            expect(countDarkAfterBright(gBoth.tris).darkAfterBright, `${tag}: strict 2-Pass`).toBe(0);
            assertTrisInsideClipBounds(gBoth.tris, clip, `${tag} both`);

            // Every clipped vertex also respects circular crater perimeter (no square-clamped corner flecks)
            for (const tri of gBoth.tris) {
              expect(
                triMaxRadiusFrom(tri, zone.x, zone.y),
                `${tag}: clipped vertex stays within circular radius`,
              ).toBeLessThanOrEqual(zone.radius + 1e-5);
            }

            const gBk = new StrictRenderSpy();
            const gFg = new StrictRenderSpy();
            const gSplit = new StrictRenderSpy();
            drawBurnZone(gBk, zone, true, 1.0, timeMs, clip, reducedMotion, 'backing');
            drawBurnZone(gFg, zone, true, 1.0, timeMs, clip, reducedMotion, 'foreground');
            drawBurnZone(gSplit, zone, true, 1.0, timeMs, clip, reducedMotion, 'backing');
            drawBurnZone(gSplit, zone, true, 1.0, timeMs, clip, reducedMotion, 'foreground');

            gBk.assertClean(`${tag} backing`);
            gFg.assertClean(`${tag} foreground`);
            expect(gBk.findOrphanFillStyles(), `${tag} backing: 0 orphan fillStyle`).toEqual([]);
            expect(gFg.findOrphanFillStyles(), `${tag} foreground: 0 orphan fillStyle`).toEqual([]);
            expect(countDarkAfterBright(gBk.tris).brightCount, `${tag}: backing pure dark`).toBe(0);
            expect(countDarkAfterBright(gFg.tris).darkCount, `${tag}: fg pure bright`).toBe(0);
            assertTrisInsideClipBounds(gBk.tris, clip, `${tag} backing`);
            assertTrisInsideClipBounds(gFg.tris, clip, `${tag} foreground`);
            expect(gSplit.tris, `${tag}: split === both`).toEqual(gBoth.tris);
            expect(gSplit.styles, `${tag}: split styles === both`).toEqual(gBoth.styles);
          }
        }
      }
    }

    // Guardrail-adjacent delayed_mortar reticles (targetX=114 left / targetX=426 right, blastR=60):
    // inward ticks never punch +4px across the 4px guardrail into x=50..52 or x=488..490!
    for (const targetX of [108, 114, 426, 432] as const) {
      const mortar: DeliveryProjectileSnapshot = {
        x: targetX,
        y: 520,
        vx: 0,
        vy: -320,
        radius: 7,
        delivery: 'delayed_mortar',
        targetX,
        targetY: 320,
        blastRadius: 60,
        fuseProgress: 0.5,
      };
      const spy = new StrictRenderSpy();
      drawDeliveryProjectile(spy, mortar, true, 1.0, 240, HIGHWAY_CLIP, HIGHWAY_CLIP, false, 'both');
      spy.assertClean(`mortar edge targetX=${targetX}`);
      expect(spy.findOrphanFillStyles()).toEqual([]);
      assertTrisInsideClipBounds(spy.tris, HIGHWAY_CLIP, `mortar edge targetX=${targetX}`);

      if (targetX === 114) {
        // blastR=60 ring backing left edge = 114 - 62.4 = 51.6; old +4px tick punched to 50.0!
        const minX = Math.min(...spy.tris.flatMap((t) => [t.x0, t.x1, t.x2]));
        expect(minX, 'left guardrail-adjacent mortar has zero +4px tick overhang past ring backing').toBeGreaterThanOrEqual(51.5);
      } else if (targetX === 426) {
        // blastR=60 ring backing right edge = 426 + 62.4 = 488.4; old +4px tick punched to 490.0!
        const maxX = Math.max(...spy.tris.flatMap((t) => [t.x0, t.x1, t.x2]));
        expect(maxX, 'right guardrail-adjacent mortar has zero +4px tick overhang past ring backing').toBeLessThanOrEqual(488.5);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Polish #2: Crisp Damage-Number Tail Fade (Combat + Showcase) & R110-P1-3
// ---------------------------------------------------------------------------

describe('R108 Polish #2 & R110-P1-3: Crisp damage-number fade tail & WebGL null-handle pool hygiene', () => {
  it('2A. holds combat PhaserDamageNumberRenderer popups at full crisp opacity through the hold window, steepens tail fade monotonically, and cleanly hides popups once effective alpha < 0.16 (0 lingering ghost geometry)', () => {
    const normalFadeStart = DEFAULT_FEEL_CONFIG.damageNumbers.fadeOutStartRatio; // 0.71
    const critFadeStart = Math.min(1, normalFadeStart + 0.03); // 0.74

    // 1. Pure helper curve verification across all 3 tiers + non-finite inputs
    for (const tier of ['normal', 'armored', 'crit'] as const) {
      const fadeStart = tier === 'crit' ? critFadeStart : normalFadeStart;
      const lifetimeMs = tier === 'crit' ? 720 : tier === 'armored' ? 540 : 680;
      let prev = 1;
      let sawCrispMidTail = false;
      let sawCleanZeroTail = false;

      for (let pct = 0; pct <= 100; pct += 1) {
        const p = pct / 100;
        const rawAlpha = p <= fadeStart ? 1 : Math.max(0, 1 - (p - fadeStart) / (1 - fadeStart));
        const a = resolveCrispDamageNumberAlpha(rawAlpha, p * lifetimeMs, lifetimeMs, tier);

        expect(Number.isFinite(a)).toBe(true);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThanOrEqual(1);
        expect(a, `${tier} @ ${pct}% must be monotonically non-increasing`).toBeLessThanOrEqual(prev + 1e-12);

        if (p <= fadeStart) {
          expect(a, `${tier} @ ${pct}% hold plateau stays 1.0`).toBe(1);
        } else if (a > 0) {
          // Never lingers in muddy sub-0.16 alpha territory
          expect(a, `${tier} @ ${pct}% visible tail must stay >= 0.16`).toBeGreaterThanOrEqual(0.16);
          // Strictly steeper than raw linear fade
          expect(a, `${tier} @ ${pct}% steeper than linear rawAlpha=${rawAlpha.toFixed(3)}`).toBeLessThan(rawAlpha);
          sawCrispMidTail = true;
        } else {
          sawCleanZeroTail = true;
        }
        prev = a;
      }

      expect(sawCrispMidTail, `${tier}: non-vacuous crisp mid-tail`).toBe(true);
      expect(sawCleanZeroTail, `${tier}: snappy zero cutoff before lingering muddy tail`).toBe(true);
      // Tail vanishes cleanly by 92% progress (no final ~10%+ muddy smudge)
      const at92 = resolveCrispDamageNumberAlpha(
        1 - (0.92 - fadeStart) / (1 - fadeStart),
        0.92 * lifetimeMs,
        lifetimeMs,
        tier,
      );
      expect(at92, `${tier} @ 92% vanished cleanly to 0`).toBe(0);
    }

    // Synthetic hold-window linear scaling (ageMs=0, alpha=0.5) remains preserved
    expect(resolveCrispDamageNumberAlpha(0.5, 0, 720, 'crit')).toBeCloseTo(0.5, 6);
    // Non-finite inputs fail safe without NaN
    expect(Number.isFinite(resolveCrispDamageNumberAlpha(Number.NaN, Number.NaN, Number.NaN, 'crit'))).toBe(true);
    expect(resolveCrispDamageNumberAlpha(0, 100, 720, 'normal')).toBe(0);

    // 2. Real PhaserDamageNumberRenderer execution (WebGL + Canvas2D):
    //    crit + normal + armored visible at hold (65%), brisk at 82%, completely hidden (0 gfx prims, visible=false) at 93%
    for (const webglFast of [true, false] as const) {
      const mock = createMockDamageScene(webglFast);
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 8);

      // Hold plateau (65% lifetime): full opacity 1.0, visible, crit plate rendered
      const holdCrit = makeDamageItem(1, 'crit', { ageMs: 720 * 0.65, lifetimeMs: 720, alpha: 1, slashAlpha: 0 });
      const holdNorm = makeDamageItem(2, 'normal', { ageMs: 680 * 0.65, lifetimeMs: 680, alpha: 1 });
      const holdArm = makeDamageItem(3, 'armored', { ageMs: 540 * 0.65, lifetimeMs: 540, alpha: 1 });
      renderer.render([holdArm, holdNorm, holdCrit], [], 1, 16);

      expect(mock.getNonFiniteTextArgs()).toBe(0);
      expect(mock.baseGfx.nonFiniteArgs).toBe(0);
      expect(mock.critGfx.nonFiniteArgs).toBe(0);
      if (webglFast) {
        expect(mock.baseGfx.strokePathCalls).toBe(0);
        expect(mock.critGfx.strokePathCalls).toBe(0);
      }
      const visHold = mock.texts.filter((t) => t.visible);
      expect(visHold.length).toBe(4); // 3 mains + 1 crit badge
      for (const t of visHold) expect(t.alpha).toBe(1);
      expect(mock.critGfx.prims.length).toBeGreaterThan(0);

      // Late tail (93% lifetime): linear rawAlpha ~ 0.24..0.27 -> shaped < 0.16 -> snapped cleanly to 0 (hidden, 0 ghost prims!)
      const lateCrit = makeDamageItem(1, 'crit', {
        ageMs: 720 * 0.93,
        lifetimeMs: 720,
        alpha: (1 - 0.93) / (1 - critFadeStart),
        slashAlpha: 0,
      });
      const lateNorm = makeDamageItem(2, 'normal', {
        ageMs: 680 * 0.93,
        lifetimeMs: 680,
        alpha: (1 - 0.93) / (1 - normalFadeStart),
      });
      const lateArm = makeDamageItem(3, 'armored', {
        ageMs: 540 * 0.93,
        lifetimeMs: 540,
        alpha: (1 - 0.93) / (1 - normalFadeStart),
      });
      renderer.render([lateArm, lateNorm, lateCrit], [], 1, 16);

      expect(mock.texts.filter((t) => t.visible).length, `webgl=${webglFast}: 0 lingering muddy visible texts at 93%`).toBe(0);
      expect(mock.critGfx.prims.length, `webgl=${webglFast}: 0 lingering critGfx plate ghost prims at 93%`).toBe(0);
      expect(mock.baseGfx.prims.length, `webgl=${webglFast}: 0 lingering baseGfx tick ghost prims at 93%`).toBe(0);

      // Strict 2-Pass preserved at mid-tail (83% lifetime, visible with shaped alpha >= 0.16)
      const midCrit1 = makeDamageItem(11, 'crit', {
        ageMs: 720 * 0.83,
        lifetimeMs: 720,
        alpha: (1 - 0.83) / (1 - critFadeStart),
        slashAlpha: 0,
      });
      const midCrit2 = makeDamageItem(12, 'crit', {
        x: 310,
        ageMs: 720 * 0.83,
        lifetimeMs: 720,
        alpha: (1 - 0.83) / (1 - critFadeStart),
        slashAlpha: 0,
      });
      renderer.render([midCrit1, midCrit2], [], 1, 16);
      const darkCritOrders = mock.critGfx.prims
        .filter((p) => p.color === COLOR_STROKE || p.color === COLOR_CRIT_PLATE_BG)
        .map((p) => p.order);
      const brightCritOrders = mock.critGfx.prims
        .filter((p) => p.color !== COLOR_STROKE && p.color !== COLOR_CRIT_PLATE_BG)
        .map((p) => p.order);
      expect(darkCritOrders.length).toBeGreaterThan(0);
      expect(brightCritOrders.length).toBeGreaterThan(0);
      expect(Math.max(...darkCritOrders)).toBeLessThan(Math.min(...brightCritOrders));

      renderer.destroy();
    }

    // 3. Saturation pool handoff (P1 regression): when capacity=2 slots are held by fading-to-0 crits (93%),
    //    Pass 1 immediately releases both main slots and crit badges so 2 fresh full-opacity crits (and fresh armored
    //    popups behind fading crits) render cleanly with zero slot/badge starvation!
    {
      const mockSat = createMockDamageScene(true);
      const satRenderer = new PhaserDamageNumberRenderer(mockSat.scene, 2);

      const f1c1 = makeDamageItem(101, 'crit', { x: 220, ageMs: 720 * 0.65, lifetimeMs: 720, alpha: 1, slashAlpha: 0 });
      const f1c2 = makeDamageItem(102, 'crit', { x: 320, ageMs: 720 * 0.65, lifetimeMs: 720, alpha: 1, slashAlpha: 0 });
      satRenderer.render([f1c1, f1c2], [], 1, 16);
      expect(mockSat.texts.filter((t) => t.visible).length).toBe(4);

      const f2old1 = makeDamageItem(101, 'crit', {
        x: 220,
        ageMs: 720 * 0.93,
        lifetimeMs: 720,
        alpha: (1 - 0.93) / (1 - critFadeStart),
        slashAlpha: 0,
      });
      const f2old2 = makeDamageItem(102, 'crit', {
        x: 320,
        ageMs: 720 * 0.93,
        lifetimeMs: 720,
        alpha: (1 - 0.93) / (1 - critFadeStart),
        slashAlpha: 0,
      });
      const f2new1 = makeDamageItem(103, 'crit', { x: 240, text: '99', ageMs: 72, lifetimeMs: 720, alpha: 1, slashAlpha: 0 });
      const f2new2 = makeDamageItem(104, 'crit', { x: 300, text: '88', ageMs: 72, lifetimeMs: 720, alpha: 1, slashAlpha: 0 });
      satRenderer.render([f2old1, f2old2, f2new1, f2new2], [], 1, 16);
      const visFreshCrits = mockSat.texts.filter((t) => t.visible);
      expect(visFreshCrits.length, 'saturation handoff: both fresh crits claim released main + badge slots').toBe(4);
      expect(visFreshCrits.some((t) => t.text === '99')).toBe(true);
      expect(visFreshCrits.some((t) => t.text === '88')).toBe(true);
      expect(mockSat.critGfx.prims.length, 'saturation handoff: fresh crit plates rendered').toBeGreaterThan(0);

      const f3old1 = makeDamageItem(103, 'crit', {
        x: 240,
        text: '99',
        ageMs: 720 * 0.93,
        lifetimeMs: 720,
        alpha: (1 - 0.93) / (1 - critFadeStart),
        slashAlpha: 0,
      });
      const f3old2 = makeDamageItem(104, 'crit', {
        x: 300,
        text: '88',
        ageMs: 720 * 0.93,
        lifetimeMs: 720,
        alpha: (1 - 0.93) / (1 - critFadeStart),
        slashAlpha: 0,
      });
      const f3arm1 = makeDamageItem(105, 'armored', { x: 250, text: '14', ageMs: 60, lifetimeMs: 540, alpha: 1 });
      const f3arm2 = makeDamageItem(106, 'armored', { x: 290, text: '16', ageMs: 60, lifetimeMs: 540, alpha: 1 });
      satRenderer.render([f3old1, f3old2, f3arm1, f3arm2], [], 1, 16);
      const visFreshArm = mockSat.texts.filter((t) => t.visible);
      expect(visFreshArm.length, 'saturation handoff: both fresh armored popups claim released slots').toBe(2);
      expect(visFreshArm.some((t) => t.text === '14')).toBe(true);
      expect(visFreshArm.some((t) => t.text === '16')).toBe(true);
      expect(mockSat.critGfx.prims.length, 'saturation handoff: 0 lingering crit plates once crits vanish').toBe(0);

      satRenderer.destroy();
    }
  });

  it('2B. preserves constant canonical hex colors (0xf97316 burn) across showcase fade so AshtideScene never hits #f8fafc white fallback or mid-tail GPU re-uploads, with strictly monotonic luminance', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('cinderlob', 'preview');
    const scratch = createTurretShowcaseRenderScratch();
    const popupsRef = scratch.hitPopups;
    const canonicalCssHexes = new Set<number>([0xfde047, 0xf97316, 0x7dd3fc, 0xf8fafc]);

    let sawHoldBurn = false;
    let sawTailBurn = false;

    for (let tick = 0; tick < 360; tick += 1) {
      ctrl.step(10);
      const st = ctrl.fillRenderState(scratch);
      expect(scratch.hitPopups).toBe(popupsRef);

      for (const p of st.hitPopups) {
        expect(canonicalCssHexes.has(p.color), `popup color 0x${p.color.toString(16)} must stay canonical`).toBe(true);
        if (!p.isBurn) continue;
        expect(p.color, `burn popup @ alpha=${p.alpha.toFixed(3)} stays exact 0xf97316 (0 #f8fafc white fallback)`).toBe(
          BURN_COLOR_HEX,
        );
        if (p.alpha === 1) sawHoldBurn = true;
        else if (p.alpha > 0) sawTailBurn = true;
      }
    }

    expect(sawHoldBurn, 'non-vacuous full-opacity burn hold popup observed').toBe(true);
    expect(sawTailBurn, 'non-vacuous fading burn tail popup observed').toBe(true);
  });

  it('2C. [R110-P1-3] rejects webGLTexture:null wrappers in recycleOrDeleteUnsharedTexture and cache-miss destination selection (0 free-pool poisoning, 0 dead-handle canvasToTexture writes) and detaches shared WebGL glyph pins early on tail cutoff', () => {
    // Part 1: Cache-hit path calling recycleOrDeleteUnsharedTexture with a dead { webGLTexture: null } wrapper
    {
      const h = createSharedWebGLDamageScene();
      const renderer = new PhaserDamageNumberRenderer(h.scene, 4, 2, 2);
      const internals = renderer as unknown as {
        freeSharedGlyphTextures: Array<{ webGLTexture: unknown }>;
        sharedGlyphEntries: Map<string, { pinCount: number }>;
      };

      // Frame 1: Cache '24' on slot 0 (which populates sharedGlyphEntries)
      renderer.render([makeDamageItem(1, 'normal', { text: '24' })], [], 1, 16);
      // Frame 2: Render '24' on a second slot whose initial unowned glTexture has webGLTexture: null (dead wrapper)
      // Pre-allocate slot 1 by rendering '36', then unbind & plant an unowned dead wrapper before hitting '24'
      renderer.render(
        [
          makeDamageItem(1, 'normal', { text: '24' }),
          makeDamageItem(2, 'normal', { text: '36' }),
        ],
        [],
        1,
        16,
      );
      // Unbind slot 1 so it holds glTexture=null, then inject an unowned dead wrapper onto slot 1
      renderer.render([makeDamageItem(1, 'normal', { text: '24' })], [], 1, 16);
      const slot1 = h.createdTexts[1]!;
      const deadWrapper = h.makeDeadWrapper();
      slot1.frame.source!.glTexture = deadWrapper;

      // Slot 1 hits cached '24' -> recycleOrDeleteUnsharedTexture(renderer, deadWrapper) MUST NOT poison freeSharedGlyphTextures!
      renderer.render(
        [
          makeDamageItem(1, 'normal', { text: '24' }),
          makeDamageItem(3, 'normal', { text: '24' }),
        ],
        [],
        1,
        16,
      );

      expect(deadWrapper.destroyed, 'R110-P1-3: null-handle wrapper discarded/deleted instead of recycled').toBe(true);
      for (const pooled of internals.freeSharedGlyphTextures) {
        expect(pooled.webGLTexture, 'R110-P1-3: freeSharedGlyphTextures contains 0 null-handle wrappers').not.toBeNull();
      }

      // Subsequent cache-miss '77' on a detached slot MUST receive a live non-null webGLTexture handle (0 dead-handle writes!)
      renderer.render(
        [
          makeDamageItem(1, 'normal', { text: '24' }),
          makeDamageItem(4, 'normal', { text: '77' }),
        ],
        [],
        1,
        16,
      );
      const slot77 = h.createdTexts.find((t) => t.visible && t.text === '77')!;
      expect(slot77).toBeDefined();
      expect(slot77.frame.glTexture).not.toBeNull();
      expect(slot77.frame.glTexture!.webGLTexture, 'R110-P1-3: subsequent glyph gets live webGLTexture').not.toBeNull();
      expect(h.getNullHandleDstWrites(), 'R110-P1-3: zero canvasToTexture writes into dead null handle').toBe(0);

      renderer.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }

    // Part 2: Cache-miss path with unowned broken source.glTexture ({ webGLTexture: null })
    //         AND dead wrapper sitting in freeSharedGlyphTextures
    {
      const h = createSharedWebGLDamageScene();
      const renderer = new PhaserDamageNumberRenderer(h.scene, 4, 2, 1);
      const internals = renderer as unknown as {
        freeSharedGlyphTextures: Array<FakeWebGLTex>;
      };

      // Frame 1: Render '24' on slot 0 (sole prewarmed slot), then expire it (slot 0 detached, glTexture = null)
      renderer.render([makeDamageItem(1, 'normal', { text: '24' })], [], 1, 16);
      renderer.render([], [], 1, 16);
      expect(h.createdTexts.length).toBe(1);

      // Plant an unowned dead { webGLTexture: null } wrapper directly on slot 0 AND another in freeSharedGlyphTextures
      const slot0 = h.createdTexts[0]!;
      const deadMissWrapper = h.makeDeadWrapper();
      const deadPooledWrapper = h.makeDeadWrapper();
      slot0.frame.source!.glTexture = deadMissWrapper;
      internals.freeSharedGlyphTextures.push(deadPooledWrapper);

      renderer.render([makeDamageItem(2, 'normal', { text: '88' })], [], 1, 16);

      expect(deadMissWrapper.destroyed, 'R110-P1-3 miss: dead unowned source.glTexture discarded/deleted').toBe(true);
      expect(deadPooledWrapper.destroyed, 'R110-P1-3 miss: dead freeSharedGlyphTextures entry discarded/deleted').toBe(true);
      expect(internals.freeSharedGlyphTextures.length, 'R110-P1-3 miss: dead pooled wrappers drained cleanly').toBe(0);
      expect(h.getNullHandleDstWrites(), 'R110-P1-3 miss: canvasToTexture never receives dead null-handle dst').toBe(0);
      expect(slot0.visible).toBe(true);
      expect(slot0.frame.glTexture).not.toBeNull();
      expect(slot0.frame.glTexture!.webGLTexture, 'R110-P1-3 miss: slot receives valid live webGLTexture').not.toBeNull();

      // Verify '88' was cleanly cached (concurrent second '88' causes 0 extra canvasToTexture uploads)
      const uploadsAfter88 = h.getCanvasToTextureCalls();
      renderer.render(
        [
          makeDamageItem(2, 'normal', { text: '88' }),
          makeDamageItem(3, 'normal', { text: '88' }),
        ],
        [],
        1,
        16,
      );
      expect(h.getCanvasToTextureCalls(), 'R110-P1-3 miss: recovered glyph cleanly cached for sharing').toBe(uploadsAfter88);

      renderer.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }

    // Part 3: Pass-1 crisp fade cutoff immediately detaches shared WebGL glyph pin early (pinCount -> 0)
    {
      const h = createSharedWebGLDamageScene();
      const renderer = new PhaserDamageNumberRenderer(h.scene, 4, 2, 2);
      const internals = renderer as unknown as {
        sharedGlyphEntries: Map<string, { pinCount: number }>;
      };
      const critFadeStart = Math.min(1, DEFAULT_FEEL_CONFIG.damageNumbers.fadeOutStartRatio + 0.03);

      // Hold plateau: crit '240' pins its shared glyph entry (pinCount === 1)
      renderer.render(
        [makeDamageItem(10, 'crit', { text: '240', ageMs: 720 * 0.65, lifetimeMs: 720, alpha: 1, slashAlpha: 0 })],
        [],
        1,
        16,
      );
      expect(internals.sharedGlyphEntries.size).toBe(1);
      const entry = [...internals.sharedGlyphEntries.values()][0]!;
      expect(entry.pinCount).toBe(1);
      expect(h.createdTexts[0]!.frame.glTexture).not.toBeNull();

      // Late tail (93%): resolveCrispDamageNumberAlpha snaps to 0 -> Pass 1 releases slot & detaches pin immediately!
      renderer.render(
        [
          makeDamageItem(10, 'crit', {
            text: '240',
            ageMs: 720 * 0.93,
            lifetimeMs: 720,
            alpha: (1 - 0.93) / (1 - critFadeStart),
            slashAlpha: 0,
          }),
        ],
        [],
        1,
        16,
      );
      expect(entry.pinCount, 'Pass-1 fade cutoff immediately releases shared WebGL glyph pin').toBe(0);
      expect(h.createdTexts[0]!.visible).toBe(false);
      expect(h.createdTexts[0]!.frame.glTexture).toBeNull();

      renderer.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. R108-P2-1: drawTurretShowcaseModal suppresses 0xfffbeb white flash under reducedMotion
// ---------------------------------------------------------------------------

describe('R108-P2-1: drawTurretShowcaseModal suppresses pure-white 0xfffbeb dummy hit disk & muzzle core under reducedMotion', () => {
  it('emits 0 pure-white 0xfffbeb hit-flash disks and 0 muzzle white cores when reducedMotion=true even with flashEnabled=true, flashIntensity=1 (while reducedMotion=false emits both & switchPulse stays intact)', () => {
    const dummies: readonly ShowcaseDummyView[] = [
      { id: 1, x: SHOWCASE_TURRET_X - 40, y: 332, radius: 15, hpRatio: 0.75, shieldRatio: 0, flashAlpha: 0.9, alive: true, armored: false },
      { id: 2, x: SHOWCASE_TURRET_X + 40, y: 332, radius: 17, hpRatio: 0.8, shieldRatio: 0.6, flashAlpha: 0.85, alive: true, armored: true },
    ];
    const state = makeShowcaseState({
      dummies,
      muzzleFlashAlpha: 0.95,
    });

    // Non-vacuous positive control: reducedMotion=false + flashIntensity=1 emits 0xfffbeb hit disks & muzzle core
    const spyNormal = new StrictRenderSpy();
    const optsNormal: ShowcaseModalRenderOptions = {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 240,
      showTurretSwitchers: false,
      reducedMotion: false,
    };
    drawTurretShowcaseModal(spyNormal, state, optsNormal);
    spyNormal.assertClean('showcase reducedMotion=false');
    expect(spyNormal.findOrphanFillStyles()).toEqual([]);
    expect(spyNormal.findConsecutiveDuplicateFillStyles()).toEqual([]);
    const whiteNormalTris = spyNormal.tris.filter((t) => t.color === WHITE_FLASH_HEX);
    // 2 dummy hit-flash 8-gon disks (2 * 6 = 12 tris) + 1 muzzle core triangle = 13 tris
    expect(whiteNormalTris.length, 'reducedMotion=false emits both dummy disks & muzzle core in 0xfffbeb').toBe(13);

    // Target behavior: reducedMotion=true suppresses ALL 0xfffbeb pure-white flashes even when flashEnabled=true, flashIntensity=1
    const spyRm = new StrictRenderSpy();
    const optsRm: ShowcaseModalRenderOptions = {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 240,
      showTurretSwitchers: false,
      reducedMotion: true,
    };
    drawTurretShowcaseModal(spyRm, state, optsRm);
    spyRm.assertClean('showcase reducedMotion=true');
    expect(spyRm.findOrphanFillStyles()).toEqual([]);
    expect(spyRm.findConsecutiveDuplicateFillStyles()).toEqual([]);
    const whiteRmTris = spyRm.tris.filter((t) => t.color === WHITE_FLASH_HEX);
    expect(whiteRmTris.length, 'reducedMotion=true emits 0 pure-white 0xfffbeb flash tris').toBe(0);

    // Ensure steady lane containment & non-empty rendering intact
    expect(spyRm.tris.length).toBeGreaterThan(20);
    for (const tri of spyRm.tris) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        expect(x).toBeGreaterThanOrEqual(SHOWCASE_LANE_RECT.x - 1e-6);
        expect(x).toBeLessThanOrEqual(SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w + 1e-6);
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        expect(y).toBeGreaterThanOrEqual(SHOWCASE_LANE_RECT.y - 1e-6);
        expect(y).toBeLessThanOrEqual(SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h + 1e-6);
      }
    }

    // Verify #400 switchPulseDir/switchPulseRatio remains untouched under reducedMotion
    const spyPulse = new StrictRenderSpy();
    drawTurretShowcaseModal(spyPulse, state, {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 240,
      showTurretSwitchers: true,
      reducedMotion: true,
      switchPulseDir: 1,
      switchPulseRatio: 0.75,
    });
    spyPulse.assertClean('showcase reducedMotion=true with switchPulse');
    expect(spyPulse.tris.filter((t) => t.color === WHITE_FLASH_HEX).length).toBe(0);
    expect(spyPulse.rects.some((r) => r.color === 0x38bdf8)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4. Zero-GC & Code Hygiene Invariants on Modified Hot-Path Functions
// ---------------------------------------------------------------------------

describe('R108 Zero-GC & Hygiene Invariants', () => {
  it('keeps resolveCrispDamageNumberAlpha and writeHitPopupView strictly zero-allocation', () => {
    const pdnSrc = readFileSync(resolve(process.cwd(), 'src/render/phaserDamageNumbers.ts'), 'utf8');
    const fnStart = pdnSrc.indexOf('export function resolveCrispDamageNumberAlpha(');
    expect(fnStart).toBeGreaterThan(-1);
    const fnEnd = pdnSrc.indexOf('\n}', fnStart);
    expect(fnEnd).toBeGreaterThan(fnStart);
    const fnSlice = pdnSrc.slice(fnStart, fnEnd + 2);
    expect(fnSlice).not.toMatch(/\bnew\s+[A-Za-z_$]/);
    expect(fnSlice).not.toContain('=>');
    expect(fnSlice).not.toMatch(/[=:(,]\s*\[/);

    const tsSrc = readFileSync(resolve(process.cwd(), 'src/game/turretShowcase.ts'), 'utf8');
    const popStart = tsSrc.indexOf('function writeHitPopupView(');
    expect(popStart).toBeGreaterThan(-1);
    const popEnd = tsSrc.indexOf('\n}', popStart);
    expect(popEnd).toBeGreaterThan(popStart);
    const popSlice = tsSrc.slice(popStart, popEnd + 2);
    expect(popSlice).not.toMatch(/\bnew\s+[A-Za-z_$]/);
    expect(popSlice).not.toContain('=>');
  });
});
