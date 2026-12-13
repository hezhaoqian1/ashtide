import { describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import type { TidebringerId } from '../src/data/types.ts';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
import { adaptSimStateToRenderSnapshot } from '../src/render/simAdapter.ts';
import { getTidebringerFormProfile, getTidebringerVisualBundle } from '../src/render/tidebringerRegistry.ts';
import type { BossFormIndex } from '../src/render/bossPresentation.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';
import { createSimState } from '../src/sim/engine.ts';

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    Input: { Keyboard: { KeyCodes: {} } },
    Math: { Clamp: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)) },
  },
}));

const { AshtideScene } = await import('../src/game/AshtideScene.ts');

const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16);

function srgbToLin(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function hexLum(hex: number): number {
  return (
    0.2126 * srgbToLin((hex >>> 16) & 0xff) +
    0.7152 * srgbToLin((hex >>> 8) & 0xff) +
    0.0722 * srgbToLin(hex & 0xff)
  );
}

function contrastRatio(fgHex: number, bgHex: number): number {
  const l1 = hexLum(fgHex);
  const l2 = hexLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendHexOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const r = Math.round(((fgHex >>> 16) & 0xff) * alpha + ((bgHex >>> 16) & 0xff) * (1 - alpha));
  const g = Math.round(((fgHex >>> 8) & 0xff) * alpha + ((bgHex >>> 8) & 0xff) * (1 - alpha));
  const b = Math.round((fgHex & 0xff) * alpha + (bgHex & 0xff) * (1 - alpha));
  return ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
}

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

function sampleTopmostRectAt(rects: readonly RecordedRect[], px: number, py: number): RecordedRect | undefined {
  for (let i = rects.length - 1; i >= 0; i -= 1) {
    const r = rects[i]!;
    if (px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h) {
      return r;
    }
  }
  return undefined;
}

function rectOverlapArea(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): number {
  const ox = Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx));
  const oy = Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by));
  return ox * oy;
}

function createCanvas2DSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly fills: Array<{ color: string; alpha: number; pts: Array<[number, number]> }>;
  readonly fillTexts: Array<{ text: string; x: number; y: number; font: string; fillStyle: string; textAlign: string; textBaseline: string }>;
} {
  const fills: Array<{ color: string; alpha: number; pts: Array<[number, number]> }> = [];
  const fillTexts: Array<{ text: string; x: number; y: number; font: string; fillStyle: string; textAlign: string; textBaseline: string }> = [];
  interface St {
    fillStyle: string;
    strokeStyle: string;
    globalAlpha: number;
    lineWidth: number;
    lineCap: string;
    lineJoin: string;
    font: string;
    textAlign: string;
    textBaseline: string;
  }
  let st: St = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  };
  const stack: St[] = [];
  let curPts: Array<[number, number]> = [];
  const stub = {
    get fillStyle() {
      return st.fillStyle;
    },
    set fillStyle(v: string) {
      st.fillStyle = v;
    },
    get strokeStyle() {
      return st.strokeStyle;
    },
    set strokeStyle(v: string) {
      st.strokeStyle = v;
    },
    get globalAlpha() {
      return st.globalAlpha;
    },
    set globalAlpha(v: number) {
      st.globalAlpha = v;
    },
    get lineWidth() {
      return st.lineWidth;
    },
    set lineWidth(v: number) {
      st.lineWidth = v;
    },
    get lineCap() {
      return st.lineCap;
    },
    set lineCap(v: string) {
      st.lineCap = v;
    },
    get lineJoin() {
      return st.lineJoin;
    },
    set lineJoin(v: string) {
      st.lineJoin = v;
    },
    get font() {
      return st.font;
    },
    set font(v: string) {
      st.font = v;
    },
    get textAlign() {
      return st.textAlign;
    },
    set textAlign(v: string) {
      st.textAlign = v;
    },
    get textBaseline() {
      return st.textBaseline;
    },
    set textBaseline(v: string) {
      st.textBaseline = v;
    },
    save() {
      stack.push({ ...st });
    },
    restore() {
      const prev = stack.pop();
      if (prev !== undefined) st = prev;
    },
    translate() {},
    rotate() {},
    scale() {},
    setLineDash() {},
    beginPath() {
      curPts = [];
    },
    closePath() {},
    moveTo(x: number, y: number) {
      curPts.push([x, y]);
    },
    lineTo(x: number, y: number) {
      curPts.push([x, y]);
    },
    quadraticCurveTo(_cpx: number, _cpy: number, x: number, y: number) {
      curPts.push([x, y]);
    },
    arc() {},
    ellipse() {},
    rect() {},
    clip() {},
    fill() {
      fills.push({ color: st.fillStyle, alpha: st.globalAlpha, pts: curPts.slice() });
    },
    stroke() {},
    fillRect() {},
    fillText(text: string, x: number, y: number) {
      fillTexts.push({
        text,
        x,
        y,
        font: st.font,
        fillStyle: st.fillStyle,
        textAlign: st.textAlign,
        textBaseline: st.textBaseline,
      });
    },
    strokeText() {},
    measureText(text: string) {
      return { width: text.length * 8 };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
  };
  return { ctx: stub as unknown as CanvasRenderingContext2D, fills, fillTexts };
}

describe('[M5-7B] Boss Top-Bar Header Opaque Separation & Crit 暴击 Pill Vertical Padding', () => {
  it('1. Crit 暴击 tab pill provides 14.5px height (+2px vertical breathing room) with exact Phaser WebGL, Phaser Canvas2D & CanvasRenderer runtime parity and 16px baked badge texture', () => {
    const critTris: Array<{ color: number; x0: number; y0: number; x1: number; y1: number; x2: number; y2: number }> = [];
    let curColor = 0;
    const makeGfx = (collect: boolean) => {
      const g: Record<string, unknown> = {
        setDepth() {
          return g;
        },
        clear() {
          if (collect) critTris.length = 0;
          return g;
        },
        fillStyle(c: number) {
          curColor = c;
          return g;
        },
        lineStyle() {
          return g;
        },
        fillRect() {
          return g;
        },
        fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
          if (collect) critTris.push({ color: curColor, x0, y0, x1, y1, x2, y2 });
          return g;
        },
        beginPath() {
          return g;
        },
        moveTo() {
          return g;
        },
        lineTo() {
          return g;
        },
        closePath() {
          return g;
        },
        fillPath() {
          return g;
        },
        strokePath() {
          return g;
        },
        destroy() {},
      };
      return g;
    };

    const bakedCanvasSizes: Array<{ w: number; h: number }> = [];
    const bakedFillTexts: Array<{ text: string; x: number; y: number; fillStyle: string; textAlign: string; textBaseline: string }> = [];
    const badgePositions: Array<{ x: number; y: number }> = [];
    let gfxIdx = 0;
    const scene = {
      game: { renderer: { type: 2 } },
      textures: {
        exists: () => false,
        createCanvas: (_key: string, w: number, h: number) => {
          bakedCanvasSizes.push({ w, h });
          const bakeCtx = {
            font: '',
            fillStyle: '',
            textAlign: '',
            textBaseline: '',
            clearRect() {},
            fillText(text: string, x: number, y: number) {
              bakedFillTexts.push({
                text,
                x,
                y,
                fillStyle: bakeCtx.fillStyle,
                textAlign: bakeCtx.textAlign,
                textBaseline: bakeCtx.textBaseline,
              });
            },
          };
          return {
            getContext: () => bakeCtx,
            refresh() {},
          };
        },
        remove() {},
      },
      add: {
        graphics: () => makeGfx(gfxIdx++ === 1),
        image: () => {
          const obj: Record<string, unknown> = {
            setOrigin: () => obj,
            setDepth: () => obj,
            setVisible: () => obj,
            setPosition: (x: number, y: number) => {
              badgePositions.push({ x, y });
              return obj;
            },
            setRotation: () => obj,
            setScale: () => obj,
            setAlpha: () => obj,
            destroy: () => {},
          };
          return obj;
        },
        text: () => {
          const obj: Record<string, unknown> = {
            style: { resolution: 2, metrics: { ascent: 18, descent: 4, fontSize: 22 }, setStyle: () => obj },
            frame: { source: { resolution: 2 } },
            getTextMetrics: () => ({ ascent: 18, descent: 4, fontSize: 22 }),
            setOrigin: () => obj,
            setDepth: () => obj,
            setVisible: () => obj,
            setPosition: () => obj,
            setRotation: () => obj,
            setScale: () => obj,
            setAlpha: () => obj,
            setStyle: () => obj,
            setText: () => obj,
            setResolution: () => obj,
            destroy: () => {},
          };
          return obj;
        },
      },
    } as unknown as Phaser.Scene;

    const crit: DamageNumberItem = {
      id: 1,
      targetId: null,
      comboIndex: 0,
      boxWidth: 78,
      boxHeight: 36,
      text: '999',
      damage: 999,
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
    };

    const renderer = new PhaserDamageNumberRenderer(scene, 8, 2);
    try {
      renderer.render([crit], [], 1, 16);

      // 1A. Phaser WebGL crit orange-red tab height === 14.5px & baked 暴击 canvas optical center === 0.52 * 32
      const tabTris = critTris.filter(
        (t) => t.color === COLOR_CRIT_ACCENT && Math.min(t.y0, t.y1, t.y2) < 340,
      );
      expect(tabTris.length).toBe(2);
      const minY = Math.min(...tabTris.flatMap((t) => [t.y0, t.y1, t.y2]));
      const maxY = Math.max(...tabTris.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(maxY - minY, 'Phaser crit tab height must be 14.5px (+2px padding)').toBeCloseTo(14.5, 4);
      expect(badgePositions.length).toBe(1);
      expect(badgePositions[0]!.y).toBeCloseTo((minY + maxY) * 0.5, 4);
      expect(bakedCanvasSizes.length).toBe(1);
      expect(bakedCanvasSizes[0]!.w, 'baked 暴击 canvas width === 34 * res(2) = 68').toBe(68);
      expect(bakedCanvasSizes[0]!.h, 'baked 暴击 canvas height === 16 * res(2) = 32').toBe(32);
      expect(bakedFillTexts.length, 'baked 暴击 canvas emits exactly 1 fillText call').toBe(1);
      expect(bakedFillTexts[0]!.text).toBe('暴击');
      expect(bakedFillTexts[0]!.x).toBeCloseTo(34, 4);
      expect(bakedFillTexts[0]!.y, 'optical center === 32 * 0.52 = 16.64').toBeCloseTo(32 * 0.52, 4);
      expect(bakedFillTexts[0]!.textAlign).toBe('center');
      expect(bakedFillTexts[0]!.textBaseline).toBe('middle');
      expect(bakedFillTexts[0]!.fillStyle.toLowerCase()).toBe(PALETTE.damageNumber.critPlateBg.toLowerCase());
    } finally {
      renderer.destroy();
    }

    // 1B. Phaser Canvas2D path parity (no fillTriangle -> fillPath) emits exact same 14.5px tall 暴击 accent tab
    const c2dPolys: Array<{ color: number; pts: Array<[number, number]> }> = [];
    let c2dColor = 0;
    let c2dPts: Array<[number, number]> = [];
    const makeC2dGfx = (collect: boolean) => {
      const g: Record<string, unknown> = {
        setDepth: () => g,
        clear: () => {
          if (collect) c2dPolys.length = 0;
          return g;
        },
        fillStyle: (c: number) => {
          c2dColor = c;
          return g;
        },
        lineStyle: () => g,
        fillRect: () => g,
        beginPath: () => {
          c2dPts = [];
          return g;
        },
        moveTo: (x: number, y: number) => {
          c2dPts.push([x, y]);
          return g;
        },
        lineTo: (x: number, y: number) => {
          c2dPts.push([x, y]);
          return g;
        },
        closePath: () => g,
        fillPath: () => {
          if (collect) c2dPolys.push({ color: c2dColor, pts: c2dPts.slice() });
          return g;
        },
        strokePath: () => g,
        destroy: () => {},
      };
      return g;
    };
    let c2dIdx = 0;
    const c2dBadgePositions: Array<{ x: number; y: number }> = [];
    const c2dScene = {
      game: { renderer: { type: 1 } },
      add: {
        graphics: () => makeC2dGfx(c2dIdx++ === 1),
        text: (_x: number, _y: number, label: string) => {
          const isBadge = label === '暴击';
          const obj: Record<string, unknown> = {
            style: { resolution: 2, metrics: { ascent: 18, descent: 4, fontSize: 22 }, setStyle: () => obj },
            frame: { source: { resolution: 2 } },
            getTextMetrics: () => ({ ascent: 18, descent: 4, fontSize: 22 }),
            setOrigin: () => obj,
            setDepth: () => obj,
            setVisible: () => obj,
            setPosition: (x: number, y: number) => {
              if (isBadge) c2dBadgePositions.push({ x, y });
              return obj;
            },
            setRotation: () => obj,
            setScale: () => obj,
            setAlpha: () => obj,
            setStyle: () => obj,
            setText: () => obj,
            setResolution: () => obj,
            destroy: () => {},
          };
          return obj;
        },
      },
    } as unknown as Phaser.Scene;
    const c2dRenderer = new PhaserDamageNumberRenderer(c2dScene, 8, 2);
    try {
      c2dRenderer.render([crit], [], 1, 16);
      const c2dTabPoly = c2dPolys.find(
        (p) => p.color === COLOR_CRIT_ACCENT && p.pts.length === 4 && Math.min(...p.pts.map((pt) => pt[1])) < 340,
      );
      expect(c2dTabPoly, 'Phaser Canvas2D emits 4-vertex 暴击 accent tab').toBeDefined();
      const cMinY = Math.min(...c2dTabPoly!.pts.map((pt) => pt[1]));
      const cMaxY = Math.max(...c2dTabPoly!.pts.map((pt) => pt[1]));
      expect(cMaxY - cMinY, 'Phaser Canvas2D crit tab height matches WebGL 14.5px').toBeCloseTo(14.5, 4);
      expect(c2dBadgePositions.length, 'non-baked Phaser Text 暴击 badge positioned').toBe(1);
      expect(c2dBadgePositions[0]!.y, 'non-baked Phaser Text 暴击 badge applies +0.4 optical Y offset').toBeCloseTo(
        (cMinY + cMaxY) * 0.5 + 0.4,
        4,
      );
    } finally {
      c2dRenderer.destroy();
    }

    // 1C. Runtime CanvasRenderer parity: execute real CanvasRenderer.render() and assert emitted 14.5px 暴击 tab polygon & fillText coordinates
    const sim = createSimState(12345);
    const snapshot = adaptSimStateToRenderSnapshot(sim);
    const pipeline = new FeedbackPipeline();
    pipeline.damageNumbers.spawn({
      x: 270,
      y: 360,
      damage: 999,
      isCrit: true,
      armorMitigated: false,
    });
    const canvasSpy = createCanvas2DSpy();
    new CanvasRenderer().render(canvasSpy.ctx, snapshot, pipeline, { dtMs: 16 });

    const accentFill = canvasSpy.fills.find(
      (f) => f.color.toLowerCase() === PALETTE.damageNumber.critAccent.toLowerCase() && f.pts.length === 4,
    );
    expect(accentFill, 'CanvasRenderer.render() emits 4-vertex 暴击 accent tab polygon').toBeDefined();
    const crMinY = Math.min(...accentFill!.pts.map((pt) => pt[1]));
    const crMaxY = Math.max(...accentFill!.pts.map((pt) => pt[1]));
    const crMinX = Math.min(...accentFill!.pts.map((pt) => pt[0]));
    const crMaxX = Math.max(...accentFill!.pts.map((pt) => pt[0]));
    expect(crMaxY - crMinY, 'CanvasRenderer crit tab height === 14.5px').toBeCloseTo(14.5, 4);

    const badgeFillText = canvasSpy.fillTexts.find((ft) => ft.text === '暴击');
    expect(badgeFillText, 'CanvasRenderer.render() emits 暴击 fillText call').toBeDefined();
    expect(badgeFillText!.x, 'CanvasRenderer 暴击 badgeMidX centered on tab').toBeCloseTo((crMinX + crMaxX) * 0.5, 4);
    expect(badgeFillText!.y, 'CanvasRenderer 暴击 badgeMidY === (tabTop + tabBottom) * 0.5 + 0.4').toBeCloseTo(
      (crMinY + crMaxY) * 0.5 + 0.4,
      4,
    );
    expect(badgeFillText!.fillStyle.toLowerCase()).toBe(PALETTE.damageNumber.critPlateBg.toLowerCase());
  });

  it('2. AshtideScene.drawBossHudAndWarning emits unoccluded 0x06080c bottom separation rim (0% overpaint by drawRectTrimFast), recessed 0x151b26 header strip, reducedMotion phase-flash gating, and WCAG >= 5.14:1 across all Tidebringer barTrim profiles', () => {
    const drawBossHud = (
      AshtideScene.prototype as unknown as { drawBossHudAndWarning: (g: unknown) => void }
    ).drawBossHudAndWarning;

    const runBossHudCase = (opts: {
      readonly barAlpha: number;
      readonly reducedMotion: boolean;
      readonly phaseBarFlashT: number;
      readonly phaseFlashAlpha: number;
      readonly barTrim?: number;
    }): readonly RecordedRect[] => {
      let curColor = 0;
      let curAlpha = 1;
      let seq = 0;
      const rects: RecordedRect[] = [];
      const spyGfx = {
        fillStyle(c: number, a = 1) {
          curColor = c;
          curAlpha = a;
          return spyGfx;
        },
        lineStyle() {
          return spyGfx;
        },
        fillRect(x: number, y: number, w: number, h: number) {
          rects.push({ order: seq++, x, y, w, h, color: curColor, alpha: curAlpha });
          return spyGfx;
        },
        strokeRect() {
          return spyGfx;
        },
        fillTriangle() {
          return spyGfx;
        },
        beginPath() {
          return spyGfx;
        },
        moveTo() {
          return spyGfx;
        },
        lineTo() {
          return spyGfx;
        },
        closePath() {
          return spyGfx;
        },
        strokePath() {
          return spyGfx;
        },
        fillPath() {
          return spyGfx;
        },
      };

      const makeLabel = () => {
        const l: Record<string, unknown> = {
          visible: false,
          x: 0,
          y: 0,
          setVisible(v: boolean) {
            l.visible = v;
            return l;
          },
          setAlpha() {
            return l;
          },
          setPosition(x: number, y: number) {
            l.x = x;
            l.y = y;
            return l;
          },
          setScale() {
            return l;
          },
          setText() {
            return l;
          },
          setColor() {
            return l;
          },
        };
        return l;
      };

      const fakeScene = {
        sim: { phase: 'combat', turret: { heat: 0, overheated: false, spec: { maxHeat: 100 } } },
        climaxVictoryOutro: { isHoldingSettlement: () => false },
        armoryOpen: false,
        accessibility: {
          flashEnabled: true,
          flashIntensity: 1,
          reducedMotion: opts.reducedMotion,
        },
        isReducedMotionActive: () => opts.reducedMotion,
        isFlashVisible: () => true,
        resolveSafeFlashIntensity: () => 1,
        resolveSafeVisualTimeMs: () => 1000,
        renderWorldHasActiveBossScan: true,
        activeBossScratch: [],
        bossPresentation: {
          getState: () => ({
            warning: { warningActive: false, bannerAlpha: 0, bannerSlideOffsetY: 0, vignetteAlpha: 0, bannerTitle: '', bannerSubtitle: '' },
            bar: {
              visible: true,
              alpha: opts.barAlpha,
              panelY: 66,
              panelHeight: 42,
              x: 62,
              width: 416,
              hpRatio: 0.85,
              hpTrailRatio: 0.85,
              shieldRatio: 0.25,
              hpCurrent: 889,
              hpMax: 889,
              shieldCurrent: 142,
              shieldMax: 200,
              displayName: '执潮者 · 灰幕',
              formIndex: 1,
              formLabel: 'Ⅰ 灰幕织盾',
              justShiftedPhase: false,
              phaseBarFlashT: opts.phaseBarFlashT,
              phaseFlashAlpha: opts.phaseFlashAlpha,
              phaseFlashIsSteady: false,
              shatteredNotchAlpha: 0,
              shatteredNotchRatio: -1,
              notches: [0.66, 0.33],
              profile: { barTrim: opts.barTrim ?? 0x5ea3cc, barFill: 0xdc2626 },
            },
          }),
        },
        bossLawTelegraphScratch: { active: false, imminentLawKind: null, urgency01: 0 },
        bossLawTelegraphToneScratch: {},
        bossLawTelegraphToneOptsScratch: {},
        heatFlareHudTagHoldCode: 0,
        heatFlareHudTagHoldMs: 0,
        heatFlareHudTagBossId: -1,
        stressTargetCount: 0,
        lastBossBarTrimHex: -1,
        lastBossBarTrimCss: '',
        lastBossBarNameText: '',
        lastBossBarFormText: '',
        lastBossBarHpX: -1,
        lastBossBarAvailW: -1,
        lastBossBarHpCeil: -1,
        lastBossBarMaxHpCeil: -1,
        lastBossBarShieldCeil: -1,
        lastBossBarFormIndex: -1,
        lastBossBarTetherCount: -1,
        lastBossBarInterruptStagger: false,
        lastBossBarTelegraphTagCode: -1,
        lastBossBarHpTextUpdateMs: -1,
        lastBossBarHpScale: 1,
        lastBossBarHpColorKey: -1,
        bossBarNameLabel: makeLabel(),
        bossBarFormLabel: makeLabel(),
        bossBarHpLabel: makeLabel(),
        bossLawBadgeLabel: makeLabel(),
        bossWarningTitleLabel: makeLabel(),
        bossWarningSubLabel: makeLabel(),
        bossPhaseCalloutLabel: makeLabel(),
        bossPhaseSubLabel: makeLabel(),
        bossBarBoundsApplied: false,
        bossLawBadgeVisible: false,
        syncDamageNumberTopBound() {},
        setTextIfChanged() {},
        setTextAndColorIfChanged() {},
        setColorIfChanged() {},
        hideBossLawBadge() {},
        hideBossPhaseCallout() {},
        hideAshlingDebutLabels() {},
        drawAshlingDebutBanner() {},
        clearActiveBossLawSweep() {},
        clearHeatFlareHudTagHold() {},
      };

      drawBossHud.call(fakeScene, spyGfx);
      return rects;
    };

    // 2A-1. Steady state at barAlpha 1.0 & 0.5: 0% overpaint on bottom 0x06080c rim & trim frames y=66..106 (panelH - 2)
    for (const barAlpha of [1.0, 0.5] as const) {
      const rects = runBossHudCase({
        barAlpha,
        reducedMotion: false,
        phaseBarFlashT: 0,
        phaseFlashAlpha: 0,
        barTrim: 0x5ea3cc,
      });

      const backdrop = rects.find(
        (r) => r.x === 52 && r.y === 66 && r.w === 436 && r.h === 42 && r.color === 0x0b0e14,
      );
      const headerBand = rects.find(
        (r) => r.x === 56 && r.y === 68 && r.w === 428 && r.h === 19 && r.color === 0x151b26,
      );
      const trimLeft = rects.find(
        (r) => r.x === 52 && r.y === 66 && r.w === 4 && r.h === 40 && r.color === 0x5ea3cc,
      );
      const trimRight = rects.find(
        (r) => r.x === 484 && r.y === 66 && r.w === 4 && r.h === 40 && r.color === 0x5ea3cc,
      );
      const trimBottomEdge = rects.find(
        (r) => r.x === 52 && Math.abs(r.y - 104.5) < 1e-4 && r.w === 436 && Math.abs(r.h - 1.5) < 1e-4 && r.color === 0x5ea3cc,
      );
      const bottomRim = rects.find(
        (r) => r.x === 52 && r.y === 106 && r.w === 436 && r.h === 2 && r.color === 0x06080c,
      );
      const troughBorder = rects.find(
        (r) => r.color === 0x94a3b8 && Math.abs(r.y - 88.5) < 1e-4,
      );

      expect(backdrop, `barAlpha=${barAlpha}: opaque 0x0b0e14 backdrop emitted`).toBeDefined();
      expect(backdrop!.alpha, `barAlpha=${barAlpha}: backdrop alpha === 1.0 * a`).toBeCloseTo(barAlpha, 6);
      expect(headerBand, `barAlpha=${barAlpha}: recessed 0x151b26 header strip emitted`).toBeDefined();
      expect(headerBand!.alpha).toBeCloseTo(0.9 * barAlpha, 6);
      expect(headerBand!.y + headerBand!.h, 'header strip clears HP trough border (87 < 88.5)').toBeLessThan(88.5);
      expect(trimLeft, `barAlpha=${barAlpha}: left form trim frames panelH - 2 = 40px (y=66..106)`).toBeDefined();
      expect(trimRight, `barAlpha=${barAlpha}: right form trim frames panelH - 2 = 40px (y=66..106)`).toBeDefined();
      expect(trimBottomEdge, `barAlpha=${barAlpha}: drawRectTrimFast bottom edge sits at y=104.5..106`).toBeDefined();
      expect(trimBottomEdge!.y - (troughBorder!.y + troughBorder!.h), 'bottom trim edge clears HP trough outer border by 1.0px').toBeCloseTo(1.0, 4);
      expect(bottomRim, `barAlpha=${barAlpha}: 0x06080c bottom separation rim emitted`).toBeDefined();
      expect(bottomRim!.alpha).toBeCloseTo(barAlpha, 6);
      expect(bottomRim!.y + bottomRim!.h, 'bottom rim flush inside panel bottom y=108').toBe(108);

      // Strict draw order: backdrop < headerBand < form trim (side bars + drawRectTrimFast) < troughBorder < unoccluded bottomRim (0% overpaint)
      expect(backdrop!.order).toBeLessThan(headerBand!.order);
      expect(headerBand!.order).toBeLessThan(trimLeft!.order);
      expect(trimLeft!.order).toBeLessThan(trimBottomEdge!.order);
      expect(trimBottomEdge!.order).toBeLessThan(troughBorder!.order);
      expect(troughBorder!.order).toBeLessThan(bottomRim!.order);

      // Zero overpaint on the full [52, 488] x [106, 108] dark separation rim
      const laterOverpaintArea = rects
        .filter((r) => r.order > bottomRim!.order)
        .reduce((acc, r) => acc + rectOverlapArea(r.x, r.y, r.w, r.h, 52, 106, 436, 2), 0);
      expect(laterOverpaintArea, `barAlpha=${barAlpha}: 0% overpaint on [52,488]x[106,108] bottom rim`).toBe(0);

      // Topmost visible pixel across center and both corners of the bottom rim MUST be 0x06080c
      for (const sampleX of [54, 270, 486]) {
        const top = sampleTopmostRectAt(rects, sampleX, 107);
        expect(top?.color, `barAlpha=${barAlpha} topmost color at (${sampleX}, 107) === 0x06080c`).toBe(0x06080c);
        expect(top?.alpha).toBeCloseTo(barAlpha, 6);
      }
    }

    // 2A-2. Phase flash (phaseBarFlashT > 0, phaseFlashAlpha > 0) under reducedMotion=false vs reducedMotion=true
    const barFlashOnlyOn = runBossHudCase({
      barAlpha: 1,
      reducedMotion: false,
      phaseBarFlashT: 0.5,
      phaseFlashAlpha: 0,
      barTrim: 0x5ea3cc,
    });
    const flashTrimLeft = barFlashOnlyOn.find((r) => r.x === 52 && r.y === 66 && r.w === 4 && r.h === 40);
    expect(flashTrimLeft, 'phaseBarFlashT=0.5 (reducedMotion=false) emits 4x40 left trim').toBeDefined();
    expect(flashTrimLeft!.color, 'phaseBarFlashT=0.5 lerps trim brighter toward 0xfef08a').not.toBe(0x5ea3cc);
    expect(hexLum(flashTrimLeft!.color)).toBeGreaterThan(hexLum(0x5ea3cc));
    expect(sampleTopmostRectAt(barFlashOnlyOn, 270, 107)?.color, 'bottom rim stays 0x06080c during phaseBarFlashT').toBe(0x06080c);

    const phaseFlashOn = runBossHudCase({
      barAlpha: 1,
      reducedMotion: false,
      phaseBarFlashT: 0.5,
      phaseFlashAlpha: 0.5,
      barTrim: 0x5ea3cc,
    });
    const goldPanelWash = phaseFlashOn.find(
      (r) => r.x === 52 && r.y === 66 && r.w === 436 && r.h === 42 && r.color === 0xfbbf24,
    );
    expect(goldPanelWash, 'phaseFlashAlpha=0.5 (reducedMotion=false) emits transient gold panel wash').toBeDefined();
    expect(
      sampleTopmostRectAt(phaseFlashOn, 270, 107)?.color,
      'phaseFlashAlpha=0.5 (reducedMotion=false) preserves unoccluded 0x06080c rim at y=107',
    ).toBe(0x06080c);
    expect(
      sampleTopmostRectAt(phaseFlashOn, 270, 107.5)?.color,
      'phaseFlashAlpha=0.5 (reducedMotion=false) preserves unoccluded 0x06080c rim at y=107.5',
    ).toBe(0x06080c);

    const phaseFlashReducedMotion = runBossHudCase({
      barAlpha: 1,
      reducedMotion: true,
      phaseBarFlashT: 0.5,
      phaseFlashAlpha: 0.5,
      barTrim: 0x5ea3cc,
    });
    const rmTrimLeft = phaseFlashReducedMotion.find((r) => r.x === 52 && r.y === 66 && r.w === 4 && r.h === 40);
    expect(rmTrimLeft?.color, 'reducedMotion=true suppresses phaseBarFlashT trim lerp').toBe(0x5ea3cc);
    expect(
      phaseFlashReducedMotion.some((r) => r.color === 0xfbbf24),
      'reducedMotion=true suppresses 0xfbbf24 phase-flash wash & bright halo',
    ).toBe(false);
    expect(
      sampleTopmostRectAt(phaseFlashReducedMotion, 270, 107)?.color,
      'reducedMotion=true preserves unoccluded 0x06080c rim at (270, 107)',
    ).toBe(0x06080c);
    expect(
      sampleTopmostRectAt(phaseFlashReducedMotion, 270, 107.5)?.color,
      'reducedMotion=true preserves unoccluded 0x06080c rim at (270, 107.5)',
    ).toBe(0x06080c);

    // 2B. WCAG contrast across BOTH raw #151b26 AND alpha-blended (0x151b26 @ 0.9 over 0x0b0e14 = #141a24) for header text & EVERY Tidebringer barTrim
    const blendedHeaderBg = blendHexOverBg(0x151b26, 0.9, 0x0b0e14);
    expect(blendedHeaderBg).toBe(0x141a24);

    for (const bg of [0x151b26, blendedHeaderBg] as const) {
      expect(contrastRatio(0xf8fafc, bg), `Boss name #f8fafc vs #${bg.toString(16)} CR >= 15:1`).toBeGreaterThanOrEqual(15);
      expect(contrastRatio(0xf4efe6, bg), `Boss HP #f4efe6 vs #${bg.toString(16)} CR >= 14:1`).toBeGreaterThanOrEqual(14);
      // Explicitly verify the two darkest Tidebringer steady barTrim values (Veilcaster Form 1 ~6.14:1 & Form 3 ~5.15:1)
      expect(contrastRatio(0x5ea3cc, bg), `Veilcaster Form 1 steady #5ea3cc vs #${bg.toString(16)} CR >= 6.1:1`).toBeGreaterThanOrEqual(6.1);
      expect(contrastRatio(0xd96b6b, bg), `Veilcaster Form 3 steady #d96b6b vs #${bg.toString(16)} CR >= 5.14:1`).toBeGreaterThanOrEqual(5.14);

      for (const id of Object.keys(TIDEBRINGER_BY_ID) as TidebringerId[]) {
        const def = TIDEBRINGER_BY_ID[id];
        const bundle = getTidebringerVisualBundle(def.tideNumber, id);
        for (const formIndex of [1, 2, 3] as readonly BossFormIndex[]) {
          for (const flashVisible of [false, true] as const) {
            const prof = getTidebringerFormProfile(bundle, formIndex, flashVisible);
            const cr = contrastRatio(prof.barTrim, bg);
            expect(
              cr,
              `${id} F${formIndex} flash=${flashVisible} barTrim #${prof.barTrim.toString(16)} vs #${bg.toString(16)} CR >= 5.14:1`,
            ).toBeGreaterThanOrEqual(5.14);
          }
        }
      }
    }
  });

  it('3. [R137-3 P1] DamageNumberPool crit boxHeight encloses full 14.5px tab + Pass-1D dark backing at peak popScaleStart (1.28) with 0px Boss silhouette & flipped-bar intrusion', () => {
    const allTris: Array<{ y0: number; y1: number; y2: number }> = [];
    const makeGfx = (collect: boolean) => {
      const g: Record<string, unknown> = {
        setDepth: () => g,
        clear: () => {
          if (collect) allTris.length = 0;
          return g;
        },
        fillStyle: () => g,
        lineStyle: () => g,
        fillRect: () => g,
        fillTriangle: (_x0: number, y0: number, _x1: number, y1: number, _x2: number, y2: number) => {
          if (collect) allTris.push({ y0, y1, y2 });
          return g;
        },
        beginPath: () => g,
        moveTo: () => g,
        lineTo: () => g,
        closePath: () => g,
        fillPath: () => g,
        strokePath: () => g,
        destroy: () => {},
      };
      return g;
    };
    let gfxIdx = 0;
    const scene = {
      game: { renderer: { type: 2 } },
      add: {
        graphics: () => makeGfx(gfxIdx++ === 1),
        text: () => {
          const obj: Record<string, unknown> = {
            style: { resolution: 2, metrics: { ascent: 18, descent: 4, fontSize: 22 }, setStyle: () => obj },
            frame: { source: { resolution: 2 } },
            getTextMetrics: () => ({ ascent: 18, descent: 4, fontSize: 22 }),
            setOrigin: () => obj,
            setDepth: () => obj,
            setVisible: () => obj,
            setPosition: () => obj,
            setRotation: () => obj,
            setScale: () => obj,
            setAlpha: () => obj,
            setStyle: () => obj,
            setText: () => obj,
            setResolution: () => obj,
            destroy: () => {},
          };
          return obj;
        },
      },
    } as unknown as Phaser.Scene;

    const pipeline = new FeedbackPipeline();
    // Constrain road width around Boss (halfWidth=56) & top bound so the crit MUST flip strictly below Boss silhouette (no lateral shoulder escape)
    const bossBounds = { left: 195, right: 345, top: 132, bottom: 860, orientation: 'vertical' as const };
    const bossY = 200;
    const bossRadius = 46;
    pipeline.damageNumbers.setBossSilhouetteExclusion(270, bossY, bossRadius, {
      halfWidth: 56,
      topExtent: 52,
      bottomExtent: 46,
    });
    const spawned = pipeline.damageNumbers.spawn({
      x: 270,
      y: bossY,
      damage: 999,
      isCrit: true,
      armorMitigated: false,
      targetId: 'boss-1',
      entityX: 270,
      entityY: bossY,
      entityRadius: bossRadius,
      bounds: bossBounds,
    });
    expect(spawned).toBeDefined();
    const active = pipeline.damageNumbers.getActiveView();
    expect(active.length).toBe(1);
    const critItem = active[0]!;
    const bossBottom = bossY + bossRadius * 0.85;
    expect(
      critItem.y,
      `crit MUST flip strictly below Boss silhouette bottom (${bossBottom}) so intrusion check is non-vacuous`,
    ).toBeGreaterThan(bossBottom);

    const renderer = new PhaserDamageNumberRenderer(scene, 4, 2);
    try {
      // Measure actual rendered Pass-1D dark backing top extent at peak popScaleStart (1.28) across canonical crit tilts (-0.08, -0.019, 0) & widths ('9', '999', '1366×50')
      for (const sampleText of ['9', '999', '1366×50'] as const) {
        for (const tiltRad of [-0.08, -0.019, 0] as const) {
          const peakCrit: DamageNumberItem = {
            ...critItem,
            text: sampleText,
            scale: Math.max(critItem.scale, 1.28),
            tiltRad,
          };
          renderer.render([peakCrit], [], 1, 16);
          expect(allTris.length).toBeGreaterThan(0);
          const minTriY = Math.min(...allTris.flatMap((t) => [t.y0, t.y1, t.y2]));
          const renderedTopReach = peakCrit.y - minTriY;
          expect(
            critItem.boxHeight * 0.5,
            `text=${sampleText} tilt=${tiltRad} halfBoxH=${critItem.boxHeight * 0.5} encloses rendered Pass-1D top reach ${renderedTopReach.toFixed(2)}px`,
          ).toBeGreaterThanOrEqual(renderedTopReach);
          // Unconditional assertion: 0px intrusion into Boss silhouette bottom (bossY + 46 * 0.85 = 239.1)
          expect(
            minTriY,
            `text=${sampleText} tilt=${tiltRad} crit Pass-1D top (${minTriY.toFixed(2)}) clears Boss silhouette bottom (${bossBottom.toFixed(2)})`,
          ).toBeGreaterThanOrEqual(bossBottom);
        }
      }
      // Also verify flipped non-boss bar avoidance encloses full Pass-1D backing with UNCONDITIONAL 0px intrusion
      pipeline.damageNumbers.clear();
      pipeline.damageNumbers.clearBossSilhouetteExclusion();
      const flippedBarBottom = 180;
      const flippedBounds = { left: 200, right: 340, top: 158, bottom: 860, orientation: 'vertical' as const };
      pipeline.damageNumbers.setNonBossFlippedBarExclusions(
        [270 - 32, 270 + 32, 170, flippedBarBottom],
        1,
      );
      const flippedSpawn = pipeline.damageNumbers.spawn({
        x: 270,
        y: 172,
        damage: 1366,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×50',
        entityX: 270,
        entityY: 164,
        entityRadius: 16,
        bounds: flippedBounds,
      });
      expect(flippedSpawn).toBeDefined();
      const flippedItem = pipeline.damageNumbers.getActiveView()[0]!;
      expect(
        flippedItem.y,
        `flipped crit MUST sit strictly below flippedBarBottom (${flippedBarBottom}) so check is non-vacuous`,
      ).toBeGreaterThan(flippedBarBottom);
      for (const tiltRad of [-0.08, -0.019, 0] as const) {
        const peakFlipped: DamageNumberItem = { ...flippedItem, scale: Math.max(flippedItem.scale, 1.28), tiltRad };
        renderer.render([peakFlipped], [], 1, 16);
        const minTriY = Math.min(...allTris.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(flippedItem.boxHeight * 0.5).toBeGreaterThanOrEqual(peakFlipped.y - minTriY);
        expect(
          minTriY,
          `tilt=${tiltRad} flipped bar bottom (${flippedBarBottom}) cleared`,
        ).toBeGreaterThanOrEqual(flippedBarBottom);
      }
    } finally {
      renderer.destroy();
    }
  });
});
