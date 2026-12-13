import type Phaser from 'phaser';
import { describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import type { TidebringerId } from '../src/data/types.ts';
import type { BossFormIndex } from '../src/render/bossPresentation.ts';
import { getTidebringerFormProfile, getTidebringerVisualBundle } from '../src/render/tidebringerRegistry.ts';

interface DirectSceneFastTelemetry {
  quadHits: number;
  fanHits: number;
  forceReject: boolean;
}

const tel: DirectSceneFastTelemetry = {
  quadHits: 0,
  fanHits: 0,
  forceReject: false,
};

function resetTel(forceReject = false): void {
  tel.quadHits = 0;
  tel.fanHits = 0;
  tel.forceReject = forceReject;
}

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    Input: { Keyboard: { KeyCodes: {} } },
    Math: { Clamp: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)) },
  },
}));

vi.mock('../src/render/fastGraphicsBatch.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/render/fastGraphicsBatch.ts')>();
  return {
    ...actual,
    tryFillQuadFastBatch(
      gfx: unknown,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      x3: number,
      y3: number,
    ): boolean {
      if (tel.forceReject) return false;
      const ok = actual.tryFillQuadFastBatch(gfx, x0, y0, x1, y1, x2, y2, x3, y3);
      if (ok) tel.quadHits += 1;
      return ok;
    },
    tryFillConvexPolyFanFastBatch(gfx: unknown, verts: ArrayLike<number>, count: number): boolean {
      if (tel.forceReject) return false;
      const ok = actual.tryFillConvexPolyFanFastBatch(gfx, verts, count);
      if (ok) tel.fanHits += 1;
      return ok;
    },
  };
});

import { getFastWebGLGraphicsBatchStats, installFastWebGLGraphicsBatch } from '../src/render/fastGraphicsBatch.ts';

const {
  AshtideScene,
  drawPolyArcFast,
  fillPolyDisk,
  strokeClosedPolyFast,
} = await import('../src/game/AshtideScene.ts');

function createFastGraphicsHarness() {
  let fillTriangleWrapperCalls = 0;
  const cmdBuf: Array<number | boolean> = [];
  const gfx: Record<string, unknown> = {
    commandBuffer: cmdBuf,
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    scrollFactorX: 1,
    scrollFactorY: 1,
    alpha: 1,
    pipeline: null,
    defaultFillColor: 0xffffff,
    defaultFillAlpha: 1,
    defaultStrokeWidth: 1,
    defaultStrokeColor: 0xffffff,
    defaultStrokeAlpha: 1,
    _lineWidth: 1,
    renderWebGL() {},
    renderCanvas() {},
    clear() {
      cmdBuf.length = 0;
      return gfx;
    },
    fillStyle(color: number, alpha = 1) {
      gfx.defaultFillColor = color;
      gfx.defaultFillAlpha = alpha;
      cmdBuf.push(7, color, alpha);
      return gfx;
    },
    lineStyle(w: number, color: number, alpha = 1) {
      gfx._lineWidth = w;
      gfx.defaultStrokeWidth = w;
      gfx.defaultStrokeColor = color;
      gfx.defaultStrokeAlpha = alpha;
      cmdBuf.push(6, w, color, alpha);
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      cmdBuf.push(3, x, y, w, h);
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      fillTriangleWrapperCalls += 1;
      cmdBuf.push(10, x0, y0, x1, y1, x2, y2);
      return gfx;
    },
    beginPath() {
      cmdBuf.push(1);
      return gfx;
    },
    closePath() {
      cmdBuf.push(2);
      return gfx;
    },
    moveTo(x: number, y: number) {
      cmdBuf.push(5, x, y);
      return gfx;
    },
    lineTo(x: number, y: number) {
      cmdBuf.push(4, x, y);
      return gfx;
    },
    fillPath() {
      cmdBuf.push(8);
      return gfx;
    },
    strokePath() {
      cmdBuf.push(9);
      return gfx;
    },
  };
  const installed = installFastWebGLGraphicsBatch(gfx);
  expect(installed).toBe(true);
  // Capture vertex floats emitted by renderWebGL into a mock pipeline
  const flushVertices = (): { f32: Float32Array; u32: Uint32Array; vertexCount: number } => {
    const capacity = 65_536;
    const f32 = new Float32Array(capacity * 3);
    const u32 = new Uint32Array(f32.buffer);
    const pipeline = {
      vertexViewF32: f32,
      vertexViewU32: u32,
      currentShader: {
        vertexComponentCount: 3,
        vertexSize: 12,
        attributes: [
          { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
          { name: 'inColor', size: 4, type: 5121, normalized: true, offset: 8 },
        ],
      },
      topology: 4,
      vertexCapacity: capacity,
      vertexCount: 0,
      currentBatch: null as { start: number; count: number } | null,
      currentUnit: 0,
      shouldFlush: () => false,
      flush: () => {},
      setTexture2D: () => 0,
    };
    gfx.pipeline = pipeline;
    const renderer = {
      pipelines: {
        set: () => pipeline,
        preBatch() {},
        postBatch() {},
      },
    };
    const camera = {
      alpha: 1,
      scrollX: 0,
      scrollY: 0,
      matrix: { matrix: [1, 0, 0, 1, 0, 0] },
      addToRenderList() {},
    };
    (gfx.renderWebGL as (r: unknown, s: unknown, c: unknown) => void)(renderer, gfx, camera);
    return {
      f32: f32.slice(0, pipeline.vertexCount * 3),
      u32: u32.slice(0, pipeline.vertexCount * 3),
      vertexCount: pipeline.vertexCount,
    };
  };
  return {
    gfx: gfx as unknown as Phaser.GameObjects.Graphics,
    getWrapperCalls: () => fillTriangleWrapperCalls,
    resetWrapperCalls: () => {
      fillTriangleWrapperCalls = 0;
    },
    flushVertices,
  };
}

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

describe('[#361 Part 5 + M5-8A Wiring + M5-8B] AshtideScene Hot Primitives Fast-Batch, Ashlance Muzzle Wiring & Boss Form AAA Luminance', () => {
  it('1. [#361 Part 5] fillPolyDisk, drawPolyArcFast & strokeClosedPolyFast route 100% via direct fastGraphicsBatch with bit-for-bit Float32/Uint32 parity & safe fallbacks', () => {
    const drawAll = (g: Phaser.GameObjects.Graphics): void => {
      g.fillStyle(0xf97316, 0.9);
      fillPolyDisk(g, 270, 420, 18, 3);
      fillPolyDisk(g, 270, 420, 24, 16);
      fillPolyDisk(g, 270, 420, 32, 32);
      drawPolyArcFast(g, 270, 760, 34, -Math.PI * 0.8, -Math.PI * 0.2, 12, 3.2, 0xfbbf24, 0.95);
      const poly = new Float64Array([200, 300, 260, 280, 310, 330, 270, 390, 210, 370]);
      strokeClosedPolyFast(g, poly, 5, 2.5, 0x38bdf8, 0.9);
    };

    resetTel(false);
    const fast = createFastGraphicsHarness();
    drawAll(fast.gfx);
    const fastStats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
    const fastVerts = fast.flushVertices();

    expect(fast.getWrapperCalls(), '0 fillTriangle wrapper calls on fast-batch path').toBe(0);
    expect(tel.fanHits, '3 fillPolyDisk calls routed via tryFillConvexPolyFanFastBatch').toBe(3);
    expect(tel.quadHits, '12 arc segs + 5 outline edges = 17 quad fast-batch hits').toBe(17);
    expect(fastStats.hasLegacySeg).toBe(false);
    expect(fastStats.triCount).toBe((3 - 2) + (16 - 2) + (32 - 2) + 12 * 2 + 5 * 2);

    // Bit-for-bit parity against legacy fillTriangle fallback (forceReject = true)
    resetTel(true);
    const legacy = createFastGraphicsHarness();
    drawAll(legacy.gfx);
    const legacyVerts = legacy.flushVertices();
    expect(fastVerts.vertexCount).toBe(legacyVerts.vertexCount);
    expect(Array.from(fastVerts.f32)).toEqual(Array.from(legacyVerts.f32));
    expect(Array.from(fastVerts.u32)).toEqual(Array.from(legacyVerts.u32));

    // Boundary fallbacks: segs=64 (> SCENE_DISK_SCRATCH cap 32) and >65_536 coords never drop triangles or throw
    resetTel(false);
    const fallback = createFastGraphicsHarness();
    fallback.gfx.fillStyle(0xfbbf24, 1);
    fillPolyDisk(fallback.gfx, 270, 420, 20, 64);
    expect(getFastWebGLGraphicsBatchStats(fallback.gfx)!.triCount).toBe(62);
    fallback.gfx.clear();
    fallback.gfx.fillStyle(0xfbbf24, 1);
    fillPolyDisk(fallback.gfx, 70_000, 420, 20, 12);
    expect(getFastWebGLGraphicsBatchStats(fallback.gfx)!.hasLegacySeg).toBe(true);
  });

  it('2. [M5-8A Scene Wiring] AshtideScene.fillDeliveryProjScratch clamps escalating_lance rear tail near muzzle ferrule (r=49) & leaves downrange/deployable/bounced shots unclamped', () => {
    const fillScratch = (
      AshtideScene.prototype as unknown as {
        fillDeliveryProjScratch: (
          p: Record<string, unknown>,
          px: number,
          py: number,
          isRedline: boolean,
        ) => { muzzleTailClampDist?: number };
      }
    ).fillDeliveryProjScratch;

    const fakeScene = {
      sim: { turret: { x: 270, y: 820 } },
      deliveryProjScratch: {
        x: 0,
        y: 0,
        vx: 0,
        vy: -1,
        radius: 5,
        delivery: undefined,
        weaponId: 'ashlance',
        isCrit: false,
        inRedline: false,
        piercedCount: 0,
        bouncedCount: 0,
        targetX: undefined,
        targetY: undefined,
        blastRadius: undefined,
        mortarProgress: undefined,
        fuseRemainingTicks: undefined,
        fuseTicks: undefined,
        bladePhase: undefined,
        muzzleTailClampDist: undefined,
      },
    };

    // (a) Emerging escalating_lance shot at r = 55px straight up -> clamps rear tail to 55 - 49 = 6px
    const nearShot = fillScratch.call(
      fakeScene,
      { vx: 0, vy: -20, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', isCrit: false, piercedCount: 0, bouncedCount: 0 },
      270,
      820 - 55,
      true,
    );
    expect(nearShot.muzzleTailClampDist).toBeCloseTo(6, 4);

    // (b) Trifurcate-prism side spear angled 12 deg at r = 34px -> clamps cleanly to floor 4px
    const sideAngle = -Math.PI * 0.5 + (12 * Math.PI) / 180;
    const sideShot = fillScratch.call(
      fakeScene,
      {
        vx: Math.cos(sideAngle) * 20,
        vy: Math.sin(sideAngle) * 20,
        radius: 5,
        delivery: 'escalating_lance',
        weaponId: 'ashlance',
        isCrit: false,
        piercedCount: 0,
        bouncedCount: 0,
      },
      270 + Math.cos(sideAngle) * 34,
      820 + Math.sin(sideAngle) * 34,
      false,
    );
    expect(sideShot.muzzleTailClampDist).toBe(4);

    // (c) Far downrange (r = 220px), deployable shot, bounced shot, and non-lance deliveries -> undefined
    expect(
      fillScratch.call(
        fakeScene,
        { vx: 0, vy: -20, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', isCrit: false, piercedCount: 0, bouncedCount: 0 },
        270,
        820 - 220,
        true,
      ).muzzleTailClampDist,
    ).toBeUndefined();
    expect(
      fillScratch.call(
        fakeScene,
        { vx: 0, vy: -20, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', isCrit: false, piercedCount: 0, bouncedCount: 0, isDeployableShot: true },
        270,
        820 - 55,
        false,
      ).muzzleTailClampDist,
    ).toBeUndefined();
    expect(
      fillScratch.call(
        fakeScene,
        { vx: 0, vy: -20, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', isCrit: false, piercedCount: 0, bouncedCount: 1 },
        270,
        820 - 55,
        false,
      ).muzzleTailClampDist,
    ).toBeUndefined();
    expect(
      fillScratch.call(
        fakeScene,
        { vx: 0, vy: -20, radius: 5, delivery: 'pierce_slug', weaponId: 'ridgebreaker', isCrit: false, piercedCount: 0, bouncedCount: 0 },
        270,
        820 - 55,
        false,
      ).muzzleTailClampDist,
    ).toBeUndefined();
  });

  it('3. [M5-8B + R29-R2 note] Boss top bar Form label achieves WCAG AAA >= 8.0:1 across all Tidebringer steady/flash profiles & suppresses HP trough/notches for panelHeight in [38..40]', () => {
    const drawBossHud = (
      AshtideScene.prototype as unknown as { drawBossHudAndWarning: (g: unknown) => void }
    ).drawBossHudAndWarning;

    const runWithTrim = (barTrim: number, panelHeight = 42) => {
      let appliedFormColor = '';
      const rects: Array<{ y: number; h: number; color: number }> = [];
      let curColor = 0;
      const g = {
        fillStyle(c: number) {
          curColor = c;
          return g;
        },
        lineStyle: () => g,
        fillRect(_x: number, y: number, _w: number, h: number) {
          rects.push({ y, h, color: curColor });
          return g;
        },
        strokeRect: () => g,
        fillTriangle: () => g,
        beginPath: () => g,
        moveTo: () => g,
        lineTo: () => g,
        closePath: () => g,
        strokePath: () => g,
        fillPath: () => g,
      };
      const makeLabel = () => {
        const l: Record<string, unknown> = {
          visible: false,
          setVisible: () => l,
          setAlpha: () => l,
          setPosition: () => l,
          setScale: () => l,
          setText: () => l,
          setColor: () => l,
        };
        return l;
      };
      const formLabel = makeLabel();
      const fakeScene = {
        sim: { phase: 'combat', turret: { heat: 0, overheated: false, spec: { maxHeat: 100 } } },
        climaxVictoryOutro: { isHoldingSettlement: () => false },
        armoryOpen: false,
        accessibility: { flashEnabled: true, flashIntensity: 1, reducedMotion: false },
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
              alpha: 1,
              panelY: 66,
              panelHeight,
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
              phaseFlashAlpha: 0,
              phaseFlashIsSteady: false,
              shatteredNotchAlpha: 0,
              shatteredNotchRatio: -1,
              notches: [0.66, 0.33],
              profile: { barTrim, barFill: 0xdc2626 },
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
        bossBarFormLabel: formLabel,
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
        setTextAndColorIfChanged(label: unknown, _text: string, color: string) {
          if (label === formLabel) appliedFormColor = color;
        },
        setColorIfChanged() {},
        hideBossLawBadge() {},
        hideBossPhaseCallout() {},
        hideAshlingDebutLabels() {},
        drawAshlingDebutBanner() {},
        clearActiveBossLawSweep() {},
        clearHeatFlareHudTagHold() {},
      };
      drawBossHud.call(fakeScene, g);
      return { appliedFormColor, rects };
    };

    for (const id of Object.keys(TIDEBRINGER_BY_ID) as TidebringerId[]) {
      const def = TIDEBRINGER_BY_ID[id];
      const bundle = getTidebringerVisualBundle(def.tideNumber, id);
      for (const formIndex of [1, 2, 3] as readonly BossFormIndex[]) {
        for (const flashVisible of [false, true] as const) {
          const prof = getTidebringerFormProfile(bundle, formIndex, flashVisible);
          const { appliedFormColor } = runWithTrim(prof.barTrim, 42);
          const hex = Number.parseInt(appliedFormColor.slice(1), 16);
          for (const bg of [0x151b26, 0x141a24] as const) {
            expect(
              contrastRatio(hex, bg),
              `${id} F${formIndex} flash=${flashVisible} lifted form label ${appliedFormColor} vs #${bg.toString(16)} CR >= 8.0:1 (AAA)`,
            ).toBeGreaterThanOrEqual(8.0);
          }
        }
      }
    }

    // R29-R2 minor note: panelHeight 38, 39, 40 suppresses carved notch caps (panelY + 39) so nothing clips into the 2px rim
    for (const panelH of [38, 39, 40] as const) {
      const { rects } = runWithTrim(0x5ea3cc, panelH);
      const rimTop = 66 + panelH - 2;
      for (const r of rects) {
        if (r.color !== 0x0b0e14 && r.color !== 0x06080c) {
          expect(r.y + r.h, `panelH=${panelH}: inner rect bottom <= rimTop(${rimTop})`).toBeLessThanOrEqual(
            rimTop + 1e-6,
          );
        }
      }
    }
  });
});
