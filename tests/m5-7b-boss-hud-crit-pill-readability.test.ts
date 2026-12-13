import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PALETTE } from '../src/render/palette.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';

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

describe('[M5-7B] Boss Top-Bar Header Opaque Separation & Crit 暴击 Pill Vertical Padding', () => {
  it('1. Crit 暴击 tab pill provides 14.5px height (+2px vertical breathing room) with exact Phaser WebGL & CanvasRenderer parity and 16px baked badge texture', () => {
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
    const badgePositions: Array<{ x: number; y: number }> = [];
    let gfxIdx = 0;
    const scene = {
      game: { renderer: { type: 2 } },
      textures: {
        exists: () => false,
        createCanvas: (_key: string, w: number, h: number) => {
          bakedCanvasSizes.push({ w, h });
          return {
            getContext: () => ({
              clearRect() {},
              fillText() {},
              font: '',
              fillStyle: '',
              textAlign: '',
              textBaseline: '',
            }),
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

      // 1A. Phaser crit orange-red tab height === 14.5px (tabTop = -halfH - 13, tabBottom = -halfH + 1.5)
      const tabTris = critTris.filter(
        (t) => t.color === COLOR_CRIT_ACCENT && Math.min(t.y0, t.y1, t.y2) < 340,
      );
      expect(tabTris.length).toBe(2);
      const minY = Math.min(...tabTris.flatMap((t) => [t.y0, t.y1, t.y2]));
      const maxY = Math.max(...tabTris.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(maxY - minY, 'Phaser crit tab height must be 14.5px (+2px padding)').toBeCloseTo(14.5, 4);
      expect(badgePositions.length).toBe(1);
      expect(badgePositions[0]!.y).toBeCloseTo((minY + maxY) * 0.5, 4);
      expect(bakedCanvasSizes.length).toBeGreaterThanOrEqual(1);
      expect(bakedCanvasSizes[0]!.h, 'baked 暴击 canvas height === 16 * res(2) = 32').toBe(32);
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
    const c2dScene = {
      game: { renderer: { type: 1 } },
      add: {
        graphics: () => makeC2dGfx(c2dIdx++ === 1),
        text: scene.add.text,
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
    } finally {
      c2dRenderer.destroy();
    }

    // 1C. CanvasRenderer source parity matches tabTop = -halfH - 13 & optical centering
    const canvasSrc = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(canvasSrc).toContain('const tabTop = -halfH - 13;');
    expect(canvasSrc).toContain('const tabBottom = -halfH + 1.5;');
    expect(canvasSrc).toContain('const badgeMidY = (tabTop + tabBottom) * 0.5 + 0.4;');
  });

  it('2. AshtideScene.drawBossHudAndWarning emits 100% opaque 0x0b0e14 backdrop, recessed 0x151b26 header strip (y=68..87), and 0x06080c bottom separation rim (y=106..108) with WCAG >= 7.5:1', () => {
    // 2A. Runtime verification of AshtideScene.drawBossHudAndWarning
    for (const barAlpha of [1.0, 0.5] as const) {
      let curColor = 0;
      let curAlpha = 1;
      let seq = 0;
      const rects: Array<{ order: number; x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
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
        isReducedMotionActive: () => false,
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
              alpha: barAlpha,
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
              phaseBarFlashT: 0,
              shatteredNotchAlpha: 0,
              shatteredNotchRatio: -1,
              notches: [0.66, 0.33],
              profile: { barTrim: 0x6bbcd8, barFill: 0xdc2626 },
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

      const drawBossHud = (
        AshtideScene.prototype as unknown as { drawBossHudAndWarning: (g: unknown) => void }
      ).drawBossHudAndWarning;
      drawBossHud.call(fakeScene, spyGfx);

      const backdrop = rects.find(
        (r) => r.x === 52 && r.y === 66 && r.w === 436 && r.h === 42 && r.color === 0x0b0e14,
      );
      const headerBand = rects.find(
        (r) => r.x === 56 && r.y === 68 && r.w === 428 && r.h === 19 && r.color === 0x151b26,
      );
      const bottomRim = rects.find(
        (r) => r.x === 52 && r.y === 106 && r.w === 436 && r.h === 2 && r.color === 0x06080c,
      );
      const trimLeft = rects.find(
        (r) => r.x === 52 && r.y === 66 && r.w === 4 && r.h === 42 && r.color === 0x6bbcd8,
      );
      const troughBorder = rects.find(
        (r) => r.color === 0x94a3b8 && Math.abs(r.y - 88.5) < 1e-4,
      );

      expect(backdrop, `barAlpha=${barAlpha}: opaque 0x0b0e14 backdrop emitted`).toBeDefined();
      expect(backdrop!.alpha, `barAlpha=${barAlpha}: backdrop alpha === 1.0 * a`).toBeCloseTo(barAlpha, 6);
      expect(headerBand, `barAlpha=${barAlpha}: recessed 0x151b26 header strip emitted`).toBeDefined();
      expect(headerBand!.alpha).toBeCloseTo(0.9 * barAlpha, 6);
      expect(headerBand!.y + headerBand!.h, 'header strip clears HP trough border (87 < 88.5)').toBeLessThan(88.5);
      expect(bottomRim, `barAlpha=${barAlpha}: 0x06080c bottom separation rim emitted`).toBeDefined();
      expect(bottomRim!.alpha).toBeCloseTo(barAlpha, 6);
      expect(bottomRim!.y + bottomRim!.h, 'bottom rim flush inside panel bottom y=108').toBe(108);

      // Strict draw order: backdrop < headerBand < bottomRim < form trim < HP trough
      expect(backdrop!.order).toBeLessThan(headerBand!.order);
      expect(headerBand!.order).toBeLessThan(bottomRim!.order);
      expect(bottomRim!.order).toBeLessThan(trimLeft!.order);
      expect(trimLeft!.order).toBeLessThan(troughBorder!.order);
    }

    // 2B. WCAG 1.4.11 & AAA header text contrast over #151b26 recessed header strip
    expect(contrastRatio(0xf8fafc, 0x151b26), 'Boss name #f8fafc vs #151b26 CR >= 15:1').toBeGreaterThanOrEqual(15);
    expect(contrastRatio(0xf4efe6, 0x151b26), 'Boss HP #f4efe6 vs #151b26 CR >= 14:1').toBeGreaterThanOrEqual(14);
    expect(contrastRatio(0x6bbcd8, 0x151b26), 'Veilcaster steady #6bbcd8 vs #151b26 CR >= 7.5:1').toBeGreaterThanOrEqual(7.5);
    expect(contrastRatio(0x7dd3fc, 0x151b26), 'Veilcaster flash #7dd3fc vs #151b26 CR >= 10:1').toBeGreaterThanOrEqual(10);
  });
});
