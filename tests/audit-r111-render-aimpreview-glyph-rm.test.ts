import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  drawTurretShowcaseModal,
  type ShowcaseModalRenderOptions,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_TURRET_X,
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
  drawTurretAimPreview,
  type TurretAimPreviewInput,
} from '../src/render/turretAimPreview.ts';
import {
  drawDeliveryProjectile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Recording Graphics Spy (Strict Zero-Earcut / Zero-strokePath)
// ---------------------------------------------------------------------------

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

class StrictSpyGraphics implements GraphicsLike {
  readonly tris: RecordedTri[] = [];
  readonly rects: RecordedRect[] = [];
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
}

// ---------------------------------------------------------------------------
// Mock WebGL Damage-Number Scene Supporting Null-Handle Wrappers
// ---------------------------------------------------------------------------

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
  alpha: number;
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
  setAlpha: (a: number) => FakeWebGLTextObj;
  setText: (t: string) => FakeWebGLTextObj;
  setResolution: (r: number) => FakeWebGLTextObj;
  destroy: () => void;
}

interface RecordedGfxPrim {
  readonly color: number;
  readonly alpha: number;
}

class RecordingDamageGfx {
  readonly prims: RecordedGfxPrim[] = [];
  private color = 0xffffff;
  private alpha = 1;

  clear(): this {
    this.prims.length = 0;
    return this;
  }

  setDepth(): this {
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.color = color >>> 0;
    this.alpha = alpha;
    return this;
  }

  fillRect(): this {
    this.prims.push({ color: this.color, alpha: this.alpha });
    return this;
  }

  fillTriangle(): this {
    this.prims.push({ color: this.color, alpha: this.alpha });
    return this;
  }

  destroy(): void {}
}

function createWebGLNullHandleHarness() {
  const liveTextures = new Set<FakeWebGLTex>();
  const createdTexts: FakeWebGLTextObj[] = [];
  const badgeTexts: FakeWebGLTextObj[] = [];
  const restoreListeners = new Set<() => void>();
  let nextTexId = 1;
  let updateTextCalls = 0;
  let doubleDeletes = 0;
  let contextLost = false;
  let produceNullHandle = false;
  let produceNullHandlePredicate: ((text: string) => boolean) | null = null;
  let throwAfterNullHandle = false;

  const makeTex = (
    canvas: { width: number; height: number; snapshot: string },
    nullHandle: boolean,
  ): FakeWebGLTex => {
    const tex: FakeWebGLTex = {
      id: nextTexId++,
      webGLTexture: nullHandle ? null : { handle: nextTexId },
      destroyed: false,
      pixels: canvas,
    };
    liveTextures.add(tex);
    return tex;
  };

  const makeRenderer = () => ({
    type: 2, // Phaser.WEBGL
    gl: {
      isContextLost: () => contextLost,
    },
    get contextLost() {
      return contextLost;
    },
    on(event: string, fn: () => void) {
      if (event === 'restorewebgl') restoreListeners.add(fn);
    },
    off(event: string, fn: () => void) {
      if (event === 'restorewebgl') restoreListeners.delete(fn);
    },
    canvasToTexture(
      canvas: { width: number; height: number; snapshot: string },
      dst: FakeWebGLTex | null,
      textHint?: string,
    ): FakeWebGLTex {
      const shouldNull =
        contextLost ||
        produceNullHandle ||
        (produceNullHandlePredicate !== null && textHint !== undefined && produceNullHandlePredicate(textHint));
      if (dst !== null) {
        dst.pixels = canvas;
        if (shouldNull) {
          dst.webGLTexture = null;
        }
        return dst;
      }
      return makeTex(canvas, shouldNull);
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
  });

  const renderer = makeRenderer();
  const baseGfx = new RecordingDamageGfx();
  const critGfx = new RecordingDamageGfx();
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
          glTexture: makeTex(canvas, false),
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
          alpha: 1,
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
              if ('shadow' in payload) textObj.style.shadow = payload.shadow;
              if (payload.metrics && typeof payload.metrics === 'object') {
                textObj.style.metrics = {
                  ...(payload.metrics as { ascent: number; descent: number; fontSize: number }),
                };
              }
              if (shouldUpdate) textObj.updateText();
            },
          },
          updateDisplayOrigin() {
            textObj.displayOriginX = textObj.originX * textObj.width;
            textObj.displayOriginY = textObj.originY * textObj.height;
          },
          updateText() {
            updateTextCalls += 1;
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
                textObj._text,
              );
            }
            if (throwAfterNullHandle) {
              throw new Error('simulated post-upload failure leaving null handle');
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
          setAlpha(a: number) {
            textObj.alpha = a;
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
        if (initialText === '暴击') {
          badgeTexts.push(textObj);
        } else {
          createdTexts.push(textObj);
        }
        return textObj;
      },
    },
  };

  return {
    scene: sceneObj as unknown as Phaser.Scene,
    renderer,
    makeAlternateRenderer: makeRenderer,
    baseGfx,
    critGfx,
    createdTexts,
    badgeTexts,
    liveTextures,
    makeDeadWrapper: () => makeTex({ width: 1, height: 1, snapshot: 'dead' }, true),
    getUpdateTextCalls: () => updateTextCalls,
    getDoubleDeletes: () => doubleDeletes,
    setContextLost: (v: boolean) => {
      contextLost = v;
    },
    setProduceNullHandle: (v: boolean) => {
      produceNullHandle = v;
    },
    setProduceNullHandlePredicate: (fn: ((text: string) => boolean) | null) => {
      produceNullHandlePredicate = fn;
    },
    setThrowAfterNullHandle: (v: boolean) => {
      throwAfterNullHandle = v;
    },
    emitRestoreWebGL: () => {
      contextLost = false;
      for (const fn of [...restoreListeners]) {
        fn();
      }
    },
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
    slashAlpha: 0,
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
// 1. Cinderlob Aim-Preview Dashed Ring 20-Segment Alignment with Mortar Reticle
// ---------------------------------------------------------------------------

describe('R111 Commit #64R — Aim-Preview 20-seg Alignment, R111-P1-1 Null-Handle Hygiene, Crit Tail & R111-P2-3 RM', () => {
  it('1. aligns Cinderlob delayed_mortar aim-preview dashed blast ring to 20 segments (10 dashes) matching turretVisuals in-flight mortar reticle with strict 2-Pass and 0 strokePath', () => {
    const cx = 260;
    const cy = 360;
    const blastRadius = 70;
    const def = TURRET_BY_ID.cinderlob;

    const gPreview = new StrictSpyGraphics();
    const previewInput: TurretAimPreviewInput = {
      delivery: 'delayed_mortar',
      turretX: 270,
      turretY: 820,
      aimX: cx,
      aimY: cy,
      aimAngle: Math.atan2(cy - 820, cx - 270),
      roadLeft: 50,
      roadRight: 490,
      topEngageY: 74,
      defenseLineY: 820,
      heatRatio: 0.25,
      heatSpreadRad: (def.stats.heatSpreadDeg * Math.PI) / 360,
      range: def.stats.range,
      optimalRangeMax: def.stats.optimalRangeMax,
      blastRadius,
      inRedline: false,
      overheated: false,
      flashVisible: false,
      flashIntensity: 0,
      timeMs: 0,
    };
    drawTurretAimPreview(gPreview, previewInput);
    gPreview.assertClean('cinderlob aim preview');

    // Strict 2-Pass: all dark 0x0d1015 backing tris emitted strictly before all foreground tris
    const darkOrders = gPreview.tris.filter((t) => t.color === 0x0d1015).map((t) => t.order);
    const fgOrders = gPreview.tris.filter((t) => t.color !== 0x0d1015).map((t) => t.order);
    expect(darkOrders.length).toBeGreaterThan(0);
    expect(fgOrders.length).toBeGreaterThan(0);
    expect(Math.max(...darkOrders)).toBeLessThan(Math.min(...fgOrders));

    // Isolate foreground dashed blast-ring triangles (alpha === 0.86 at Flash-OFF, radius ~blastRadius)
    const previewRingFgTris = gPreview.tris.filter((t) => {
      if (t.color === 0x0d1015) return false;
      const mx = (t.x0 + t.x1 + t.x2) / 3;
      const my = (t.y0 + t.y1 + t.y2) / 3;
      const r = Math.hypot(mx - cx, my - cy);
      return Math.abs(t.alpha - 0.86) < 1e-6 && Math.abs(r - blastRadius) <= 3.0;
    });
    // 20-segment dashed ring (stride 2) = 10 dashes * 2 triangles/dash = 20 foreground triangles
    // (old UNIT_CIRCLE_24 emitted 12 dashes = 24 triangles, clashing with turretVisuals's UNIT_CIRCLE_20!)
    expect(previewRingFgTris.length, 'aim-preview dashed blast ring uses 20 segments (10 dashes = 20 fg tris)').toBe(20);

    // Compare angular dash positions directly against turretVisuals drawDeliveryProjectile delayed_mortar outer ring
    const gMortar = new StrictSpyGraphics();
    const mortarProj: DeliveryProjectileSnapshot = {
      x: 270,
      y: 620,
      vx: 0,
      vy: -320,
      radius: 7,
      delivery: 'delayed_mortar',
      targetX: cx,
      targetY: cy,
      blastRadius,
      fuseProgress: 0.45,
    };
    drawDeliveryProjectile(gMortar, mortarProj, false, 0, 0, undefined, undefined, false, 'foreground');
    gMortar.assertClean('cinderlob in-flight mortar reticle');

    const mortarRingFgTris = gMortar.tris.filter((t) => {
      const mx = (t.x0 + t.x1 + t.x2) / 3;
      const my = (t.y0 + t.y1 + t.y2) / 3;
      const r = Math.hypot(mx - cx, my - cy);
      const nearCardinal = Math.abs(mx - cx) < 3 || Math.abs(my - cy) < 3;
      return !nearCardinal && Math.abs(r - blastRadius) <= 3.0;
    });
    expect(mortarRingFgTris.length).toBe(20);

    const extractSortedDashAngles = (tris: readonly RecordedTri[]): number[] => {
      const angles: number[] = [];
      for (let i = 0; i < tris.length; i += 2) {
        const a = tris[i]!;
        const b = tris[i + 1]!;
        const qx = (a.x0 + a.x1 + a.x2 + b.x0 + b.x1 + b.x2) / 6;
        const qy = (a.y0 + a.y1 + a.y2 + b.y0 + b.y1 + b.y2) / 6;
        let ang = Math.atan2(qy - cy, qx - cx);
        if (ang < 0) ang += Math.PI * 2;
        angles.push(ang);
      }
      return angles.sort((u, v) => u - v);
    };

    const previewAngles = extractSortedDashAngles(previewRingFgTris);
    const mortarAngles = extractSortedDashAngles(mortarRingFgTris);
    expect(previewAngles.length).toBe(10);
    expect(mortarAngles.length).toBe(10);
    for (let i = 0; i < 10; i += 1) {
      expect(previewAngles[i], `dash #${i} angular parity with in-flight mortar reticle`).toBeCloseTo(
        mortarAngles[i]!,
        2,
      );
    }
  });

  // -------------------------------------------------------------------------
  // 2. R111-P1-1: PhaserDamageNumberRenderer hasValidWebGLTexture Null-Handle Fix
  // -------------------------------------------------------------------------

  it('2. [R111-P1-1] hides & detaches WebGL slots when updateText produces { webGLTexture: null }, catches null-handle throws, and enforces null-handle hiding across mid-pass invalidation, restorewebgl, setTextResolution & fallback', () => {
    // 2A. Normal render() when updateText() produces a non-null wrapper with webGLTexture: null
    {
      const h = createWebGLNullHandleHarness();
      const dmgr = new PhaserDamageNumberRenderer(h.scene, 4, 2, 2);
      const internals = dmgr as unknown as {
        mainTexts: Array<{ detachedFromShared: boolean; visible: boolean }>;
        sharedGlyphEntries: Map<string, unknown>;
      };

      h.setProduceNullHandle(true);
      dmgr.render([makeDamageItem(1, 'normal', { text: '42' })], [], 1, 16);

      const slot0Obj = h.createdTexts[0]!;
      expect(slot0Obj.frame.glTexture, 'wrapper object is non-null').not.toBeNull();
      expect(slot0Obj.frame.glTexture!.webGLTexture, 'underlying GL handle is null').toBeNull();
      expect(slot0Obj.visible, 'R111-P1-1: slot with webGLTexture===null MUST be hidden (never submitted visible to WebGL)').toBe(false);
      expect(internals.mainTexts[0]!.visible).toBe(false);
      expect(internals.mainTexts[0]!.detachedFromShared, 'R111-P1-1: slot marked detachedFromShared=true').toBe(true);
      expect(internals.sharedGlyphEntries.size, 'broken null-handle wrapper is NOT cached').toBe(0);

      // Once GPU recovers (produces live webGLTexture), next render cleanly re-shows & caches the slot!
      h.setProduceNullHandle(false);
      dmgr.render([makeDamageItem(1, 'normal', { text: '42' })], [], 1, 16);
      expect(slot0Obj.visible, 'recovered live handle re-shows slot cleanly').toBe(true);
      expect(slot0Obj.frame.glTexture?.webGLTexture).not.toBeNull();
      expect(internals.mainTexts[0]!.detachedFromShared).toBe(false);
      expect(internals.sharedGlyphEntries.size).toBe(1);

      // Throw path (lines 2361-2362): visible slot whose updateText() leaves { webGLTexture: null } and throws MUST be hidden & detached
      h.setProduceNullHandle(true);
      h.setThrowAfterNullHandle(true);
      expect(() => dmgr.render([makeDamageItem(1, 'normal', { text: '99' })], [], 1, 16)).toThrow(
        'simulated post-upload failure',
      );
      h.setThrowAfterNullHandle(false);
      h.setProduceNullHandle(false);
      expect(slot0Obj.visible, 'R111-P1-1 catch: visible slot hidden when throw leaves webGLTexture===null').toBe(false);
      expect(internals.mainTexts[0]!.detachedFromShared, 'R111-P1-1 catch: detachedFromShared=true').toBe(true);

      dmgr.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }

    // 2B. handleSharedGlyphContextRestored (restorewebgl) & setTextResolution hide broken { webGLTexture: null } wrappers
    {
      const h = createWebGLNullHandleHarness();
      const dmgr = new PhaserDamageNumberRenderer(h.scene, 4, 2, 2);

      dmgr.render(
        [
          makeDamageItem(1, 'normal', { text: '55' }),
          makeDamageItem(2, 'normal', { text: '66' }),
        ],
        [],
        1,
        16,
      );
      expect(h.createdTexts.filter((t) => t.visible).length).toBe(2);

      // During restorewebgl, slot '55' produces a broken { webGLTexture: null } wrapper while '66' succeeds
      h.setProduceNullHandlePredicate((txt) => txt === '55');
      h.emitRestoreWebGL();
      h.setProduceNullHandlePredicate(null);

      const slot55 = h.createdTexts.find((t) => t.text === '55')!;
      const slot66 = h.createdTexts.find((t) => t.text === '66')!;
      expect(slot55.frame.glTexture).not.toBeNull();
      expect(slot55.frame.glTexture!.webGLTexture).toBeNull();
      expect(slot55.visible, 'R111-P1-1 restorewebgl: null-handle wrapper hidden').toBe(false);
      expect(slot66.visible, 'R111-P1-1 restorewebgl: healthy sibling stays visible').toBe(true);

      // Re-show both cleanly, then test setTextResolution(3) where '66' produces a broken { webGLTexture: null } wrapper
      dmgr.render(
        [
          makeDamageItem(1, 'normal', { text: '55' }),
          makeDamageItem(2, 'normal', { text: '66' }),
        ],
        [],
        1,
        16,
      );
      expect(slot55.visible).toBe(true);
      expect(slot66.visible).toBe(true);

      h.setProduceNullHandlePredicate((txt) => txt === '66');
      dmgr.setTextResolution(3);
      h.setProduceNullHandlePredicate(null);

      expect(slot66.frame.glTexture).not.toBeNull();
      expect(slot66.frame.glTexture!.webGLTexture).toBeNull();
      expect(slot66.visible, 'R111-P1-1 setTextResolution: null-handle wrapper hidden').toBe(false);
      expect(slot55.visible, 'R111-P1-1 setTextResolution: healthy sibling stays visible').toBe(true);

      dmgr.destroy();
      expect(h.liveTextures.size).toBe(0);
      expect(h.getDoubleDeletes()).toBe(0);
    }

    // 2C. invalidateSharedGlyphCacheMidPass hides already-rendered visible sibling with { webGLTexture: null }
    //     AND fallback path (contextLost=true) marks detached & re-draws when glTexture has null handle
    {
      const h = createWebGLNullHandleHarness();
      const dmgr = new PhaserDamageNumberRenderer(h.scene, 4, 2, 3);

      const itemA = makeDamageItem(1, 'normal', { text: '11' });
      const itemB = makeDamageItem(2, 'normal', { text: '22' });
      const itemC = makeDamageItem(3, 'normal', { text: '33' });
      dmgr.render([itemA, itemB, itemC], [], 1, 16);

      // Mutate slot 1 & slot 2 to a second renderer so invalidateSharedGlyphCacheMidPass triggers during Pass 2,
      // and force slot 0 ('11', already rendered in Pass 2) to get a { webGLTexture: null } wrapper on repair!
      const altRenderer = h.makeAlternateRenderer();
      h.createdTexts[1]!.renderer = altRenderer;
      h.createdTexts[2]!.renderer = altRenderer;
      h.setProduceNullHandlePredicate((txt) => txt === '11');

      dmgr.render([itemA, itemB, itemC], [], 1, 16);
      h.setProduceNullHandlePredicate(null);

      for (const t of h.createdTexts.filter((x) => x.visible)) {
        expect(t.frame.glTexture, 'R111-P1-1 mid-pass: visible slot has non-null wrapper').not.toBeNull();
        expect(t.frame.glTexture!.webGLTexture, 'R111-P1-1 mid-pass: visible slot has live webGLTexture').not.toBeNull();
      }
      const slot11 = h.createdTexts.find((t) => t.text === '11')!;
      expect(slot11.visible, 'R111-P1-1 mid-pass: null-handle slot 11 hidden').toBe(false);

      // Fallback path (contextLost = true): externally planted { webGLTexture: null } wrapper must trigger
      // needsRebindRedraw (line 2425) even if detachedFromShared was cleared, and hide slot cleanly!
      const internals = dmgr as unknown as {
        mainTexts: Array<{ detachedFromShared: boolean }>;
      };
      const slot22Idx = h.createdTexts.findIndex((t) => t.text === '22');
      const slot22 = h.createdTexts[slot22Idx]!;
      slot22.renderer = h.renderer;
      slot22.frame.source!.glTexture = h.makeDeadWrapper();
      internals.mainTexts[slot22Idx]!.detachedFromShared = false;
      h.setContextLost(true);

      const updatesBeforeFallback = h.getUpdateTextCalls();
      dmgr.render([itemB], [], 1, 16);
      expect(h.getUpdateTextCalls(), 'R111-P1-1 fallback: null-handle wrapper triggers needsRebindRedraw').toBeGreaterThan(
        updatesBeforeFallback,
      );
      expect(slot22.visible, 'R111-P1-1 fallback: null-handle wrapper stays hidden during contextLost').toBe(false);
      expect(internals.mainTexts[slot22Idx]!.detachedFromShared, 'R111-P1-1 fallback: detachedFromShared=true').toBe(true);

      dmgr.destroy();
      expect(h.getDoubleDeletes()).toBe(0);
    }
  });

  // -------------------------------------------------------------------------
  // 3. Live Visual #2: Crit Muddy-Brown Fade Tail Elimination (alpha 0.16..0.32)
  // -------------------------------------------------------------------------

  it('3. eliminates muddy-brown crit fade tail in alpha 0.16..0.32 by snapping crit cleanly to 0 below 0.32 while preserving monotonicity, normal/armored 0.16 cutoff, and early WebGL pin release', () => {
    const normalFadeStart = DEFAULT_FEEL_CONFIG.damageNumbers.fadeOutStartRatio; // 0.71
    const critFadeStart = Math.min(1, normalFadeStart + 0.03); // 0.74

    // 1. Curve monotonicity & cutoff verification
    let prevCrit = 1;
    let sawCritVisibleTail = false;
    let sawCritZeroBefore90 = false;
    for (let pct = 0; pct <= 100; pct += 1) {
      const p = pct / 100;
      const rawAlpha = p <= critFadeStart ? 1 : Math.max(0, 1 - (p - critFadeStart) / (1 - critFadeStart));
      const a = resolveCrispDamageNumberAlpha(rawAlpha, p * 720, 720, 'crit');
      expect(Number.isFinite(a)).toBe(true);
      expect(a).toBeLessThanOrEqual(prevCrit + 1e-12);
      if (p > critFadeStart && a > 0) {
        // Crit NEVER lingers in muddy sub-0.32 territory!
        expect(a, `crit @ ${pct}% must stay >= 0.32 when visible`).toBeGreaterThanOrEqual(0.32);
        sawCritVisibleTail = true;
      }
      if (p >= 0.86 && p <= 0.90 && a === 0) {
        sawCritZeroBefore90 = true;
      }
      prevCrit = a;
    }
    expect(sawCritVisibleTail).toBe(true);
    expect(sawCritZeroBefore90).toBe(true);

    // Non-crit tiers keep their 0.16 cutoff untouched (e.g. normal @ 87% -> shaped ~0.228 in [0.16, 0.32))
    const normAt87 = resolveCrispDamageNumberAlpha(
      (1 - 0.87) / (1 - normalFadeStart),
      680 * 0.87,
      680,
      'normal',
    );
    expect(normAt87).toBeGreaterThanOrEqual(0.16);
    expect(normAt87).toBeLessThan(0.32);

    // 2. Real PhaserDamageNumberRenderer at p=0.87 (shaped ~0.277 — old muddy brown #604831 crit ghost!):
    //    crit plate, crit text, and '暴击' badge vanish cleanly AND release shared WebGL glyph pin early!
    const h = createWebGLNullHandleHarness();
    const dmgr = new PhaserDamageNumberRenderer(h.scene, 4, 2, 2);
    const internals = dmgr as unknown as {
      sharedGlyphEntries: Map<string, { pinCount: number }>;
    };

    // Mid-tail p=0.83 (shaped ~0.456 >= 0.32): crisp crit visible + pinned
    dmgr.render(
      [
        makeDamageItem(10, 'crit', {
          text: '320',
          ageMs: 720 * 0.83,
          lifetimeMs: 720,
          alpha: (1 - 0.83) / (1 - critFadeStart),
        }),
      ],
      [],
      1,
      16,
    );
    expect(h.createdTexts.filter((t) => t.visible).length).toBe(1);
    expect(h.badgeTexts.filter((t) => t.visible).length).toBe(1);
    expect(h.critGfx.prims.length).toBeGreaterThan(0);
    const entry = [...internals.sharedGlyphEntries.values()][0]!;
    expect(entry.pinCount).toBe(1);

    // Muddy-zone p=0.87 (shaped ~0.277 < 0.32): completely hidden, 0 critGfx plate prims, pinCount === 0!
    dmgr.render(
      [
        makeDamageItem(10, 'crit', {
          text: '320',
          ageMs: 720 * 0.87,
          lifetimeMs: 720,
          alpha: (1 - 0.87) / (1 - critFadeStart),
        }),
      ],
      [],
      1,
      16,
    );
    expect(h.createdTexts.filter((t) => t.visible).length, '0 muddy crit digits at p=0.87').toBe(0);
    expect(h.badgeTexts.filter((t) => t.visible).length, '0 muddy crit badges at p=0.87').toBe(0);
    expect(h.critGfx.prims.length, '0 muddy #604831 crit plate prims at p=0.87').toBe(0);
    expect(entry.pinCount, 'shared WebGL glyph pin detached early at p=0.87').toBe(0);

    dmgr.destroy();
    expect(h.liveTextures.size).toBe(0);
    expect(h.getDoubleDeletes()).toBe(0);
  });

  // -------------------------------------------------------------------------
  // 4. R111-P2-3: Armory Showcase reducedMotion Ring (0.55) & Spark (0.45) Scaling
  // -------------------------------------------------------------------------

  it('4. [R111-P2-3] scales standalone drawTurretShowcaseModal impact rings (0.55) and sparks (0.45) identically to Flash-OFF when reducedMotion=true even with flashEnabled=true, flashIntensity=1', () => {
    const RING_MARKER_HEX = 0x12ab34;
    const SPARK_MARKER_HEX = 0x34cd56;
    const baseAlpha = 0.8;

    const state = makeShowcaseState({
      rings: [
        {
          x: SHOWCASE_TURRET_X,
          y: 340,
          radius: 26,
          maxRadius: 48,
          lineWidth: 2.5,
          color: RING_MARKER_HEX,
          alpha: baseAlpha,
        },
      ],
      sparks: [
        {
          x: SHOWCASE_TURRET_X + 18,
          y: 336,
          vx: 0,
          vy: 0,
          size: 4,
          color: SPARK_MARKER_HEX,
          alpha: baseAlpha,
        },
      ],
    });

    const renderWith = (opts: ShowcaseModalRenderOptions) => {
      const spy = new StrictSpyGraphics();
      drawTurretShowcaseModal(spy, state, opts);
      spy.assertClean(`showcase flash=${opts.flashEnabled} rm=${opts.reducedMotion}`);
      const ringTris = spy.tris.filter((t) => t.color === RING_MARKER_HEX);
      const sparkRects = spy.rects.filter((r) => r.color === SPARK_MARKER_HEX);
      expect(ringTris.length, 'impact ring emitted 12-gon (24 tris)').toBe(24);
      expect(sparkRects.length, 'impact spark emitted 1 rect').toBe(1);
      return {
        ringAlpha: ringTris[0]!.alpha,
        sparkAlpha: sparkRects[0]!.alpha,
      };
    };

    const flashOff = renderWith({
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 240,
      showTurretSwitchers: false,
      reducedMotion: false,
    });
    const flashOn = renderWith({
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 240,
      showTurretSwitchers: false,
      reducedMotion: false,
    });
    const flashOnReducedMotion = renderWith({
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 240,
      showTurretSwitchers: false,
      reducedMotion: true,
    });

    // Positive control: Flash-ON uses 1.0 scaling; Flash-OFF uses 0.55 ring & 0.45 spark scaling
    expect(flashOn.ringAlpha).toBeCloseTo(baseAlpha * 1.0, 6);
    expect(flashOn.sparkAlpha).toBeCloseTo(baseAlpha * 1.0, 6);
    expect(flashOff.ringAlpha).toBeCloseTo(baseAlpha * 0.55, 6);
    expect(flashOff.sparkAlpha).toBeCloseTo(baseAlpha * 0.45, 6);

    // Target fix [R111-P2-3]: reducedMotion=true scales rings (0.55) & sparks (0.45) identically to Flash-OFF!
    expect(flashOnReducedMotion.ringAlpha, 'R111-P2-3: reducedMotion ringScale === 0.55 (Flash-OFF parity)').toBeCloseTo(
      flashOff.ringAlpha,
      6,
    );
    expect(flashOnReducedMotion.sparkAlpha, 'R111-P2-3: reducedMotion sparkScale === 0.45 (Flash-OFF parity)').toBeCloseTo(
      flashOff.sparkAlpha,
      6,
    );
  });
});
