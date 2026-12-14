import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { MAX_VOICES, ProceduralSoundEngine } from '../src/audio/soundEngine';
import { DEFAULT_FEEL_CONFIG, MAX_SAFE_VISUAL_TIME_MS, normalizeFeelConfig } from '../src/render/config';
import type { DamageNumberItem } from '../src/render/damageNumbers';
import { PALETTE } from '../src/render/palette';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers';
import { ScreenShakeController } from '../src/render/screenShake';
import {
  drawBurnZone,
  drawDeliveryProjectile,
  resolveBurnZoneVisualTone,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/turretVisuals';

// ============================================================================
// WCAG 2.1 sRGB Contrast Helpers
// ============================================================================

type RgbTuple = readonly [number, number, number];

function hexToRgb(hex: string): RgbTuple {
  const n = Number.parseInt(hex.startsWith('#') ? hex.slice(1) : hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function blendOver(bg: RgbTuple, fg: RgbTuple, alpha: number): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    bg[0] * (1 - a) + fg[0] * a,
    bg[1] * (1 - a) + fg[1] * a,
    bg[2] * (1 - a) + fg[2] * a,
  ];
}

function channelLin(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relLuminance(rgb: RgbTuple): number {
  return 0.2126 * channelLin(rgb[0]) + 0.7152 * channelLin(rgb[1]) + 0.0722 * channelLin(rgb[2]);
}

function contrastRatio(a: RgbTuple, b: RgbTuple): number {
  const l1 = relLuminance(a);
  const l2 = relLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ============================================================================
// Shared Mock Helpers
// ============================================================================

interface RecordedTri {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

function createRecordingGraphics(): {
  readonly gfx: GraphicsLike;
  readonly tris: RecordedTri[];
  getStrokePathCalls: () => number;
  getNonFiniteCount: () => number;
} {
  const tris: RecordedTri[] = [];
  let curColor = 0;
  let curAlpha = 1;
  let strokePathCalls = 0;
  let nonFiniteCount = 0;

  const checkFinite = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        nonFiniteCount += 1;
      }
    }
  };

  const gfx: GraphicsLike = {
    fillStyle(color: number, alpha = 1) {
      checkFinite(color, alpha);
      curColor = color;
      curAlpha = alpha;
      return gfx;
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      checkFinite(lineWidth, color, alpha);
      return gfx;
    },
    fillRect(x: number, y: number, width: number, height: number) {
      checkFinite(x, y, width, height);
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      checkFinite(x0, y0, x1, y1, x2, y2);
      tris.push({ color: curColor, alpha: curAlpha, x0, y0, x1, y1, x2, y2 });
      return gfx;
    },
    beginPath() {
      return gfx;
    },
    moveTo(x: number, y: number) {
      checkFinite(x, y);
      return gfx;
    },
    lineTo(x: number, y: number) {
      checkFinite(x, y);
      return gfx;
    },
    strokePath() {
      strokePathCalls += 1;
      return gfx;
    },
  };

  return {
    gfx,
    tris,
    getStrokePathCalls: () => strokePathCalls,
    getNonFiniteCount: () => nonFiniteCount,
  };
}

function makeCritItem(overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id: 1,
    targetId: 'target-1',
    comboIndex: 0,
    boxWidth: 78,
    boxHeight: 36,
    text: '320',
    damage: 320,
    tier: 'crit',
    x: 270,
    y: 360,
    originX: 250,
    originY: 380,
    alpha: 1,
    scale: 1,
    tiltRad: 0,
    slashAlpha: 0,
    fontSizePx: 28,
    ageMs: 16,
    lifetimeMs: 720,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.critStroke,
    ...overrides,
  };
}

interface BakedTextDrawOp {
  readonly kind: 'strokeText' | 'fillText';
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly font: string;
  readonly fillStyle: string;
  readonly strokeStyle: string;
  readonly lineWidth: number;
  readonly lineCap: string;
  readonly lineJoin: string;
  readonly miterLimit: number;
  readonly textAlign: string;
  readonly textBaseline: string;
}

function createCritBadgeMockScene(opts: {
  readonly withBakedCanvas: boolean;
  readonly omitStrokeText?: boolean;
}): {
  readonly scene: Phaser.Scene;
  readonly bakedSizes: Array<{ w: number; h: number }>;
  readonly bakedOps: BakedTextDrawOp[];
  readonly fallbackBadgeStyles: Array<Phaser.Types.GameObjects.Text.TextStyle>;
  readonly badgeVisibleStates: Array<{ visible: boolean; alpha: number }>;
  readonly critTris: RecordedTri[];
  getStrokePathCalls: () => number;
} {
  const bakedSizes: Array<{ w: number; h: number }> = [];
  const bakedOps: BakedTextDrawOp[] = [];
  const fallbackBadgeStyles: Array<Phaser.Types.GameObjects.Text.TextStyle> = [];
  const badgeVisibleStates: Array<{ visible: boolean; alpha: number }> = [];
  const critRec = createRecordingGraphics();
  const baseRec = createRecordingGraphics();
  const textureKeys = new Set<string>();
  let gfxIdx = 0;

  const wrapGfx = (rec: ReturnType<typeof createRecordingGraphics>): Record<string, unknown> => {
    const g: Record<string, unknown> = {
      setDepth: () => g,
      clear: () => {
        rec.tris.length = 0;
        return g;
      },
      fillStyle: (c: number, a?: number) => {
        rec.gfx.fillStyle(c, a);
        return g;
      },
      lineStyle: (w: number, c: number, a?: number) => {
        rec.gfx.lineStyle(w, c, a);
        return g;
      },
      fillRect: (x: number, y: number, w: number, h: number) => {
        rec.gfx.fillRect(x, y, w, h);
        return g;
      },
      fillTriangle: (
        x0: number,
        y0: number,
        x1: number,
        y1: number,
        x2: number,
        y2: number,
      ) => {
        rec.gfx.fillTriangle(x0, y0, x1, y1, x2, y2);
        return g;
      },
      beginPath: () => g,
      moveTo: () => g,
      lineTo: () => g,
      closePath: () => g,
      fillPath: () => g,
      strokePath: () => {
        rec.gfx.strokePath();
        return g;
      },
      destroy: () => {},
    };
    return g;
  };

  const textures = opts.withBakedCanvas
    ? {
        exists: (key: string) => textureKeys.has(key),
        createCanvas: (key: string, w: number, h: number) => {
          textureKeys.add(key);
          bakedSizes.push({ w, h });
          const ctx: Record<string, unknown> = {
            font: '',
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            lineCap: 'butt',
            lineJoin: 'miter',
            miterLimit: 10,
            textAlign: '',
            textBaseline: '',
            clearRect() {},
            fillText(text: string, x: number, y: number) {
              bakedOps.push({
                kind: 'fillText',
                text,
                x,
                y,
                font: String(ctx.font),
                fillStyle: String(ctx.fillStyle),
                strokeStyle: String(ctx.strokeStyle),
                lineWidth: Number(ctx.lineWidth),
                lineCap: String(ctx.lineCap),
                lineJoin: String(ctx.lineJoin),
                miterLimit: Number(ctx.miterLimit),
                textAlign: String(ctx.textAlign),
                textBaseline: String(ctx.textBaseline),
              });
            },
          };
          if (!opts.omitStrokeText) {
            ctx.strokeText = (text: string, x: number, y: number) => {
              bakedOps.push({
                kind: 'strokeText',
                text,
                x,
                y,
                font: String(ctx.font),
                fillStyle: String(ctx.fillStyle),
                strokeStyle: String(ctx.strokeStyle),
                lineWidth: Number(ctx.lineWidth),
                lineCap: String(ctx.lineCap),
                lineJoin: String(ctx.lineJoin),
                miterLimit: Number(ctx.miterLimit),
                textAlign: String(ctx.textAlign),
                textBaseline: String(ctx.textBaseline),
              });
            };
          }
          return {
            getContext: () => ctx,
            refresh() {},
          };
        },
        remove: (key: string) => {
          textureKeys.delete(key);
        },
      }
    : undefined;

  const scene = {
    game: { renderer: { type: 2 } },
    textures,
    add: {
      graphics: () => wrapGfx(gfxIdx++ === 0 ? baseRec : critRec),
      image: () => {
        const state = { visible: false, alpha: 1 };
        badgeVisibleStates.push(state);
        const obj: Record<string, unknown> = {
          setOrigin: () => obj,
          setDepth: () => obj,
          setVisible: (v: boolean) => {
            state.visible = v;
            return obj;
          },
          setPosition: () => obj,
          setRotation: () => obj,
          setScale: () => obj,
          setAlpha: (a: number) => {
            state.alpha = a;
            return obj;
          },
          setTexture: () => obj,
          destroy: () => {},
        };
        return obj;
      },
      text: (_x: number, _y: number, label: string, style: Phaser.Types.GameObjects.Text.TextStyle) => {
        const isBadge = label === '暴击';
        if (isBadge) {
          fallbackBadgeStyles.push({ ...style });
        }
        const state = { visible: false, alpha: 1 };
        if (isBadge) {
          badgeVisibleStates.push(state);
        }
        const obj: Record<string, unknown> = {
          style: {
            resolution: style.resolution ?? 1,
            metrics: { ascent: 18, descent: 4, fontSize: 22 },
            setStyle: () => obj,
          },
          frame: { source: { resolution: style.resolution ?? 1 } },
          getTextMetrics: () => ({ ascent: 18, descent: 4, fontSize: 22 }),
          setOrigin: () => obj,
          setDepth: () => obj,
          setVisible: (v: boolean) => {
            state.visible = v;
            return obj;
          },
          setPosition: () => obj,
          setRotation: () => obj,
          setScale: () => obj,
          setAlpha: (a: number) => {
            state.alpha = a;
            return obj;
          },
          setStyle: () => obj,
          setText: () => obj,
          setResolution: () => obj,
          destroy: () => {},
        };
        return obj;
      },
    },
  } as unknown as Phaser.Scene;

  return {
    scene,
    bakedSizes,
    bakedOps,
    fallbackBadgeStyles,
    badgeVisibleStates,
    critTris: critRec.tris,
    getStrokePathCalls: () => critRec.getStrokePathCalls() + baseRec.getStrokePathCalls(),
  };
}

// ============================================================================
// R126-1 [P1]: Crit '暴击' Tab Readability Rescue
// ============================================================================

describe('R126-1 [P1]: Crit 暴击 Tab Contrast Rescue in PhaserDamageNumberRenderer', () => {
  it('1A. renders baked Canvas2D 暴击 glyph with round #FFF5C0 outer halo stroke strictly BEFORE #120D0A fill with zero edge clipping', () => {
    for (const res of [1, 2, 3] as const) {
      const mock = createCritBadgeMockScene({ withBakedCanvas: true });
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 4, res, 1);
      try {
        renderer.render([makeCritItem()], [], 1, 16);

        expect(mock.bakedSizes).toHaveLength(1);
        const { w, h } = mock.bakedSizes[0]!;
        expect(w).toBe(34 * res);
        expect(h).toBe(16 * res);

        expect(mock.bakedOps.length).toBe(2);
        const strokeOp = mock.bakedOps[0]!;
        const fillOp = mock.bakedOps[1]!;

        expect(strokeOp.kind, `res=${res}: strokeText must paint strictly before fillText`).toBe('strokeText');
        expect(strokeOp.text).toBe('暴击');
        expect(strokeOp.lineCap).toBe('round');
        expect(strokeOp.lineJoin).toBe('round');
        expect(strokeOp.miterLimit).toBe(2);
        expect(strokeOp.strokeStyle.toLowerCase()).toBe(PALETTE.damageNumber.crit.toLowerCase());
        expect(strokeOp.lineWidth).toBeCloseTo(Math.max(1.6, 1.6 * res), 4);
        expect(strokeOp.x).toBeCloseTo(17 * res, 4);
        expect(strokeOp.y).toBeCloseTo(16 * res * 0.52, 4);

        expect(fillOp.kind).toBe('fillText');
        expect(fillOp.text).toBe('暴击');
        expect(fillOp.fillStyle.toLowerCase()).toBe(PALETTE.damageNumber.critPlateBg.toLowerCase());
        expect(fillOp.x).toBeCloseTo(strokeOp.x, 4);
        expect(fillOp.y).toBeCloseTo(strokeOp.y, 4);
        expect(fillOp.textAlign).toBe('center');
        expect(fillOp.textBaseline).toBe('middle');

        // Verify stroke halo stays strictly inside baked texture bounds (11px CJK glyph + outer half-stroke)
        const halfGlyphW = 11 * res;
        const halfGlyphH = 5.5 * res;
        const outerHalfStroke = strokeOp.lineWidth * 0.5;
        expect(strokeOp.x - halfGlyphW - outerHalfStroke).toBeGreaterThan(0);
        expect(strokeOp.x + halfGlyphW + outerHalfStroke).toBeLessThan(w);
        expect(strokeOp.y - halfGlyphH - outerHalfStroke).toBeGreaterThan(0);
        expect(strokeOp.y + halfGlyphH + outerHalfStroke).toBeLessThan(h);
      } finally {
        renderer.destroy();
      }
    }

    // Minimal Canvas2D mock without strokeText (e.g., m5-7b / audit-r7 / lazy-damage-numbers-boot) succeeds without throwing
    const minimalMock = createCritBadgeMockScene({ withBakedCanvas: true, omitStrokeText: true });
    const minimalRenderer = new PhaserDamageNumberRenderer(minimalMock.scene, 2, 2, 1);
    try {
      minimalRenderer.render([makeCritItem()], [], 1, 16);
      expect(minimalMock.bakedOps).toHaveLength(1);
      expect(minimalMock.bakedOps[0]!.kind).toBe('fillText');
      expect(minimalMock.bakedOps[0]!.fillStyle.toLowerCase()).toBe(
        PALETTE.damageNumber.critPlateBg.toLowerCase(),
      );
    } finally {
      minimalRenderer.destroy();
    }
  });

  it('1B. configures fallback Phaser Text 暴击 badge with #120D0A fill, #FFF5C0 outer halo stroke, and integer strokeThickness 2', () => {
    const mock = createCritBadgeMockScene({ withBakedCanvas: false });
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 4, 2, 1);
    try {
      renderer.render([makeCritItem()], [], 1, 16);
      expect(mock.fallbackBadgeStyles).toHaveLength(1);
      const style = mock.fallbackBadgeStyles[0]!;
      expect(String(style.color).toLowerCase()).toBe(PALETTE.damageNumber.critPlateBg.toLowerCase());
      expect(String(style.stroke).toLowerCase()).toBe(PALETTE.damageNumber.crit.toLowerCase());
      expect(style.strokeThickness).toBe(2);
    } finally {
      renderer.destroy();
    }
  });

  it('1C. clears WCAG composited contrast >= 5.0:1 at alpha=0.564 and >= 3.0:1 at alpha=0.357..0.32 while preserving 20 gold / 4 accent hollow tris', () => {
    const asphalt = hexToRgb(PALETTE.road.asphalt); // #25282D
    const strokeRgb = hexToRgb(PALETTE.damageNumber.stroke); // #0E1116
    const tabRgb = hexToRgb(PALETTE.damageNumber.critAccent); // #FF6B2B
    const haloRgb = hexToRgb(PALETTE.damageNumber.crit); // #FFF5C0
    const inkRgb = hexToRgb(PALETTE.damageNumber.critPlateBg); // #120D0A

    const measureComposited = (alpha: number): { haloCr: number; unstrokedCr: number } => {
      const afterBacking = blendOver(asphalt, strokeRgb, 0.9 * alpha);
      const tabSurface = blendOver(afterBacking, tabRgb, 0.96 * alpha);
      const glyphHalo = blendOver(tabSurface, haloRgb, alpha);
      const glyphFill = blendOver(tabSurface, inkRgb, alpha);
      return {
        haloCr: contrastRatio(glyphFill, glyphHalo),
        unstrokedCr: contrastRatio(glyphFill, tabSurface),
      };
    };

    const at100 = measureComposited(1.0);
    const at564 = measureComposited(0.564);
    const at357 = measureComposited(0.357);
    const at320 = measureComposited(0.32);

    // Confirm unstroked baseline failure & rescued halo contrast gates
    expect(at564.unstrokedCr).toBeLessThan(2.1);
    expect(at357.unstrokedCr).toBeLessThan(1.5);
    expect(at100.haloCr).toBeGreaterThanOrEqual(15.0);
    expect(at564.haloCr).toBeGreaterThanOrEqual(5.0);
    expect(at357.haloCr).toBeGreaterThanOrEqual(3.0);
    expect(at320.haloCr).toBeGreaterThanOrEqual(3.0);

    // Live fade-tail render check (audit-r113 20 gold / 4 accent tris & 1 visible badge preserved)
    const mock = createCritBadgeMockScene({ withBakedCanvas: true });
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 4, 2, 1);
    try {
      const colorGold = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16);
      const colorAccent = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16);
      for (const alpha of [0.564, 0.357] as const) {
        renderer.render([makeCritItem({ alpha, ageMs: 0, lifetimeMs: 0 })], [], 1, 16);
        expect(mock.getStrokePathCalls()).toBe(0);
        expect(mock.critTris.filter((t) => t.color === colorGold).length).toBe(20);
        expect(mock.critTris.filter((t) => t.color === colorAccent).length).toBe(4);
        const visibleBadges = mock.badgeVisibleStates.filter((b) => b.visible);
        expect(visibleBadges).toHaveLength(1);
        expect(visibleBadges[0]!.alpha).toBeCloseTo(alpha, 6);
      }
    } finally {
      renderer.destroy();
    }
  });
});

// ============================================================================
// R126-2A [P1]: ScreenShake Config Caps
// ============================================================================

describe('R126-2A [P1]: ScreenShake Config Bounds in normalizeFeelConfig & ScreenShakeController', () => {
  it('2A. caps normalMaxOffsetPx <= 128, heavyMaxOffsetPx <= 128, maxRotationRad <= 1.0, decayPerSec <= 1000 while preserving normal <= heavy', () => {
    const extreme = normalizeFeelConfig({
      screenShake: {
        normalMaxOffsetPx: 1e308,
        heavyMaxOffsetPx: 1e308,
        maxRotationRad: 1e308,
        decayPerSec: 1e308,
      },
    });
    expect(extreme.screenShake.normalMaxOffsetPx).toBe(128);
    expect(extreme.screenShake.heavyMaxOffsetPx).toBe(128);
    expect(extreme.screenShake.maxRotationRad).toBe(1.0);
    expect(extreme.screenShake.decayPerSec).toBe(1000);

    // Inverted oversized normal > heavy still clamps both <= 128 and maintains normal <= heavy
    const inverted = normalizeFeelConfig({
      screenShake: {
        normalMaxOffsetPx: 250,
        heavyMaxOffsetPx: 40,
        maxRotationRad: 5.5,
        decayPerSec: 5000,
      },
    });
    expect(inverted.screenShake.normalMaxOffsetPx).toBe(128);
    expect(inverted.screenShake.heavyMaxOffsetPx).toBe(128);
    expect(inverted.screenShake.maxRotationRad).toBe(1.0);
    expect(inverted.screenShake.decayPerSec).toBe(1000);

    // Existing legitimate oversized test configs (audit-r101: 60 / 90 / 0.45) remain untouched
    const legit = normalizeFeelConfig({
      screenShake: {
        normalMaxOffsetPx: 60,
        heavyMaxOffsetPx: 90,
        maxRotationRad: 0.45,
        decayPerSec: 12,
      },
    });
    expect(legit.screenShake.normalMaxOffsetPx).toBe(60);
    expect(legit.screenShake.heavyMaxOffsetPx).toBe(90);
    expect(legit.screenShake.maxRotationRad).toBe(0.45);
    expect(legit.screenShake.decayPerSec).toBe(12);

    // Non-finite inputs fall back to defaults; negatives clamp to 0
    const bad = normalizeFeelConfig({
      screenShake: {
        normalMaxOffsetPx: Number.POSITIVE_INFINITY,
        heavyMaxOffsetPx: Number.NaN,
        maxRotationRad: -2,
        decayPerSec: -10,
      },
    });
    expect(bad.screenShake.normalMaxOffsetPx).toBe(DEFAULT_FEEL_CONFIG.screenShake.normalMaxOffsetPx);
    expect(bad.screenShake.heavyMaxOffsetPx).toBe(DEFAULT_FEEL_CONFIG.screenShake.heavyMaxOffsetPx);
    expect(bad.screenShake.maxRotationRad).toBe(0);
    expect(bad.screenShake.decayPerSec).toBe(0);
  });

  it('2B. ScreenShakeController with 1e308 constructor & setConfig bounds strictly caps sampled offsets <= 128px and |rotationRad| <= 1.0', () => {
    const ctrl = new ScreenShakeController({
      normalMaxOffsetPx: 1e308,
      heavyMaxOffsetPx: 1e308,
      maxRotationRad: 1e308,
      decayPerSec: 1e308,
    });
    ctrl.addTrauma(1, 1, 1, true);
    const s1 = ctrl.sample();
    expect(Number.isFinite(s1.offsetX)).toBe(true);
    expect(Number.isFinite(s1.offsetY)).toBe(true);
    expect(Number.isFinite(s1.rotationRad)).toBe(true);
    expect(Math.hypot(s1.offsetX, s1.offsetY)).toBeLessThanOrEqual(128 + 1e-9);
    expect(Math.abs(s1.offsetX)).toBeLessThanOrEqual(128 + 1e-9);
    expect(Math.abs(s1.offsetY)).toBeLessThanOrEqual(128 + 1e-9);
    expect(Math.abs(s1.rotationRad)).toBeLessThanOrEqual(1.0 + 1e-9);

    // setConfig after construction is equally capped
    ctrl.setConfig({
      normalMaxOffsetPx: 99999,
      heavyMaxOffsetPx: 1e308,
      maxRotationRad: 1e308,
      decayPerSec: 1e308,
    });
    ctrl.addTrauma(1, 0, -1, true);
    const s2 = ctrl.sample();
    expect(Math.hypot(s2.offsetX, s2.offsetY)).toBeLessThanOrEqual(128 + 1e-9);
    expect(Math.abs(s2.rotationRad)).toBeLessThanOrEqual(1.0 + 1e-9);
  });
});

// ============================================================================
// R126-4 [P1]: SoundEngine maxVoices OOM Guard
// ============================================================================

describe('R126-4 [P1]: ProceduralSoundEngine maxVoices OOM Guard', () => {
  it('3A. clamps extreme maxVoices (1e308, 1e6, 65) cleanly to 64 without RangeError/OOM and preserves <= 64 and fallback=16', () => {
    for (const raw of [1e308, 1e6, 1000, 65, 64] as const) {
      const t0 = performance.now();
      const engine = new ProceduralSoundEngine({ maxVoices: raw, contextFactory: () => null });
      const elapsedMs = performance.now() - t0;
      expect(engine.getTelemetry().maxVoices, `raw=${raw} clamps to 64`).toBe(64);
      expect(elapsedMs, `raw=${raw} constructs cleanly without OOM stall`).toBeLessThan(100);
      engine.dispose();
    }

    // Valid pool sizes in [1, 64] remain exact
    for (const valid of [1, 16, 32, 64] as const) {
      const engine = new ProceduralSoundEngine({ maxVoices: valid, contextFactory: () => null });
      expect(engine.getTelemetry().maxVoices).toBe(valid);
      engine.dispose();
    }

    // Non-positive / non-finite / undefined still fall back to MAX_VOICES (16)
    for (const bad of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, undefined] as const) {
      const engine = new ProceduralSoundEngine({ maxVoices: bad, contextFactory: () => null });
      expect(engine.getTelemetry().maxVoices, `bad=${String(bad)} falls back to ${MAX_VOICES}`).toBe(MAX_VOICES);
      engine.dispose();
    }
  });
});

// ============================================================================
// R126-8 [P2]: TurretVisuals 1e12 Time Guard (Anti-Float64 ULP Freeze)
// ============================================================================

describe('R126-8 [P2]: TurretVisuals 1e12 Time Guard against 1e308 Float64 ULP Freeze', () => {
  const EXTREME_TIMES = [
    1e308,
    -1e308,
    1e20,
    -1e20,
    MAX_SAFE_VISUAL_TIME_MS + 1,
    -(MAX_SAFE_VISUAL_TIME_MS + 1),
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ] as const;

  it('4A. resolveBurnZoneVisualTone & drawBurnZone normalize out-of-range timeMs to 0 so ember pulse and rising flecks never ULP-freeze', () => {
    const baseTone = resolveBurnZoneVisualTone(60, 120, true, 1, 0, false);
    const activeTone = resolveBurnZoneVisualTone(60, 120, true, 1, 161, false);
    expect(activeTone.rimAlpha).not.toBeCloseTo(baseTone.rimAlpha, 4);

    for (const badTime of EXTREME_TIMES) {
      const tone = resolveBurnZoneVisualTone(60, 120, true, 1, badTime, false);
      expect(tone, `resolveBurnZoneVisualTone(${String(badTime)}) === t=0`).toEqual(baseTone);
    }

    const zone: BurnZoneSnapshot = {
      x: 270,
      y: 420,
      radius: 48,
      remainingTicks: 60,
      maxTicks: 120,
    };

    const refRec = createRecordingGraphics();
    drawBurnZone(refRec.gfx, zone, true, 1, 0, undefined, false);
    expect(refRec.tris.length).toBeGreaterThan(20);
    expect(refRec.getNonFiniteCount()).toBe(0);
    expect(refRec.getStrokePathCalls()).toBe(0);

    for (const badTime of EXTREME_TIMES) {
      const rec = createRecordingGraphics();
      drawBurnZone(rec.gfx, zone, true, 1, badTime, undefined, false);
      expect(rec.getNonFiniteCount(), `drawBurnZone(${String(badTime)}): 0 non-finite`).toBe(0);
      expect(rec.getStrokePathCalls(), `drawBurnZone(${String(badTime)}): 0 strokePath`).toBe(0);
      expect(rec.tris, `drawBurnZone(${String(badTime)}) matches t=0 parity`).toEqual(refRec.tris);
    }
  });

  it('4B. drawDeliveryProjectile normalizes out-of-range timeMs to 0 for delayed_mortar reticle pulse and returning_blade spin', () => {
    const mortar: DeliveryProjectileSnapshot = {
      x: 270,
      y: 500,
      vx: 0,
      vy: -240,
      radius: 8,
      delivery: 'delayed_mortar',
      targetX: 270,
      targetY: 320,
      blastRadius: 54,
      fuseProgress: 0.45,
    };

    const mortarRef = createRecordingGraphics();
    drawDeliveryProjectile(mortarRef.gfx, mortar, true, 1, 0, undefined, undefined, false);
    const mortarActive = createRecordingGraphics();
    drawDeliveryProjectile(mortarActive.gfx, mortar, true, 1, 172, undefined, undefined, false);
    expect(mortarRef.tris.length).toBeGreaterThan(10);
    expect(mortarActive.tris).not.toEqual(mortarRef.tris);

    for (const badTime of EXTREME_TIMES) {
      const rec = createRecordingGraphics();
      drawDeliveryProjectile(rec.gfx, mortar, true, 1, badTime, undefined, undefined, false);
      expect(rec.getNonFiniteCount(), `mortar(${String(badTime)}): 0 non-finite`).toBe(0);
      expect(rec.getStrokePathCalls(), `mortar(${String(badTime)}): 0 strokePath`).toBe(0);
      expect(rec.tris, `mortar(${String(badTime)}) matches t=0 parity`).toEqual(mortarRef.tris);
    }

    const blade: DeliveryProjectileSnapshot = {
      x: 270,
      y: 440,
      vx: 0,
      vy: -180,
      radius: 12,
      delivery: 'returning_blade',
      bladePhase: 'hover',
    };

    const bladeRef = createRecordingGraphics();
    drawDeliveryProjectile(bladeRef.gfx, blade, true, 1, 0, undefined, undefined, false);
    const bladeSpun = createRecordingGraphics();
    drawDeliveryProjectile(bladeSpun.gfx, blade, true, 1, 500, undefined, undefined, false);
    expect(bladeRef.tris.length).toBeGreaterThan(10);
    expect(bladeSpun.tris).not.toEqual(bladeRef.tris);

    for (const badTime of EXTREME_TIMES) {
      const rec = createRecordingGraphics();
      drawDeliveryProjectile(rec.gfx, blade, true, 1, badTime, undefined, undefined, false);
      expect(rec.getNonFiniteCount(), `blade(${String(badTime)}): 0 non-finite`).toBe(0);
      expect(rec.getStrokePathCalls(), `blade(${String(badTime)}): 0 strokePath`).toBe(0);
      expect(rec.tris, `blade(${String(badTime)}) matches t=0 parity`).toEqual(bladeRef.tris);
    }
  });
});
