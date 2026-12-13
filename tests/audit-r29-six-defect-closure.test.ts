import type Phaser from 'phaser';
import { describe, expect, it, vi } from 'vitest';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';
import { createFillStyleBatchScratch, fillThickLineBatched } from '../src/render/graphicsBatch.ts';
import { PALETTE } from '../src/render/palette.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
import {
  drawTurretBarrelProfile,
  getTurretMuzzleTipAxial,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';
type TurretDelivery = Parameters<typeof getTurretMuzzleTipAxial>[0];
import { drawWeaponMuzzleFlash, type WeaponMuzzleGraphicsLike } from '../src/render/weaponMuzzleFx.ts';

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    Input: { Keyboard: { KeyCodes: {} } },
    Math: { Clamp: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)) },
  },
}));

const { AshtideScene } = await import('../src/game/AshtideScene.ts');

interface RectOp {
  readonly order: number;
  readonly op: 'fillRect' | 'strokeRect';
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
}

function makeFakeBossScene(opts: {
  readonly alpha: number;
  readonly panelY: number;
  readonly panelHeight: number;
  readonly reducedMotion: boolean;
  readonly phaseFlashAlpha: number;
  readonly phaseFlashIsSteady?: boolean;
}) {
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
  return {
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
        warning: {
          warningActive: false,
          bannerAlpha: 0,
          bannerSlideOffsetY: 0,
          vignetteAlpha: 0,
          bannerTitle: '',
          bannerSubtitle: '',
        },
        bar: {
          visible: true,
          alpha: opts.alpha,
          panelY: opts.panelY,
          panelHeight: opts.panelHeight,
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
          phaseFlashAlpha: opts.phaseFlashAlpha,
          phaseFlashIsSteady: opts.phaseFlashIsSteady ?? false,
          shatteredNotchAlpha: 0,
          shatteredNotchRatio: -1,
          notches: [0.66, 0.33],
          profile: { barTrim: 0x5ea3cc, barFill: 0xdc2626 },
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
}

function runBossHudWithMode(
  opts: Parameters<typeof makeFakeBossScene>[0],
  webglMode: boolean,
): readonly RectOp[] {
  let fillColor = 0;
  let fillAlpha = 1;
  let lineColor = 0;
  let lineAlpha = 1;
  let lineW = 1;
  let seq = 0;
  const ops: RectOp[] = [];
  const g: Record<string, unknown> = {
    fillStyle(c: number, a = 1) {
      fillColor = c;
      fillAlpha = a;
      return g;
    },
    lineStyle(w: number, c: number, a = 1) {
      lineW = w;
      lineColor = c;
      lineAlpha = a;
      return g;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      ops.push({ order: seq++, op: 'fillRect', x, y, w, h, color: fillColor, alpha: fillAlpha, lineWidth: 0 });
      return g;
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      ops.push({ order: seq++, op: 'strokeRect', x, y, w, h, color: lineColor, alpha: lineAlpha, lineWidth: lineW });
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
    strokePath() {
      return g;
    },
    fillPath() {
      return g;
    },
  };
  if (webglMode) {
    g.fillTriangle = () => g;
  }
  const drawBossHud = (
    AshtideScene.prototype as unknown as { drawBossHudAndWarning: (gfx: unknown) => void }
  ).drawBossHudAndWarning;
  drawBossHud.call(makeFakeBossScene(opts), g);
  return ops;
}

function sampleTopmostOpAt(ops: readonly RectOp[], px: number, py: number): RectOp | undefined {
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    const o = ops[i]!;
    if (o.op === 'fillRect') {
      if (px >= o.x && px < o.x + o.w && py >= o.y && py < o.y + o.h) {
        return o;
      }
    } else {
      const hw = o.lineWidth * 0.5;
      const inTop = px >= o.x - hw && px <= o.x + o.w + hw && py >= o.y - hw && py <= o.y + hw;
      const inBot = px >= o.x - hw && px <= o.x + o.w + hw && py >= o.y + o.h - hw && py <= o.y + o.h + hw;
      const inLeft = px >= o.x - hw && px <= o.x + hw && py >= o.y - hw && py <= o.y + o.h + hw;
      const inRight = px >= o.x + o.w - hw && px <= o.x + o.w + hw && py >= o.y - hw && py <= o.y + o.h + hw;
      if (inTop || inBot || inLeft || inRight) {
        return o;
      }
    }
  }
  return undefined;
}

describe('[Audit R29] 6 Verified Real Defects Closure (4 P1 + 2 P2)', () => {
  it('R29 #1 [P1]: Boss top bar 0x06080c bottom rim stays 100% unoccluded at y=107 and y=107.5 during phaseFlashAlpha > 0 across WebGL & Canvas2D and reducedMotion false/true', () => {
    for (const webglMode of [true, false] as const) {
      for (const reducedMotion of [false, true] as const) {
        const ops = runBossHudWithMode(
          { alpha: 1, panelY: 66, panelHeight: 42, reducedMotion, phaseFlashAlpha: 0.5 },
          webglMode,
        );
        for (const py of [106.5, 107.0, 107.5] as const) {
          for (const px of [54, 270, 486] as const) {
            const top = sampleTopmostOpAt(ops, px, py);
            expect(
              top?.color,
              `webgl=${webglMode} rm=${reducedMotion} topmost at (${px}, ${py}) must be 0x06080c`,
            ).toBe(0x06080c);
            expect(top?.op).toBe('fillRect');
          }
        }
        // Canvas2D flash-ON must match steady Canvas2D by honoring !hudFastPath (emitting strokeRect panel frame instead of unconditionally calling drawRectTrimFast)
        if (!webglMode && !reducedMotion) {
          const panelStroke = ops.find(
            (o) => o.op === 'strokeRect' && o.x === 50 && o.y === 64 && o.w === 440 && o.h === 46,
          );
          expect(panelStroke, 'Canvas2D Flash-ON phase frame honors !hudFastPath via strokeRect').toBeDefined();
        }
      }
    }
  });

  it('R29 #2 [P1]: Boss top bar guards degenerate/non-finite panelHeight (1, 2, 3, 10, 0, -5, NaN) and Infinity alpha with zero negative/out-of-panel rects', () => {
    for (const panelHeight of [1, 2, 3, 10] as const) {
      const ops = runBossHudWithMode(
        { alpha: 1, panelY: 66, panelHeight, reducedMotion: false, phaseFlashAlpha: 0 },
        true,
      );
      expect(ops.length, `panelHeight=${panelHeight} emits bounded panel rects`).toBeGreaterThan(0);
      for (const o of ops) {
        expect(Number.isFinite(o.alpha) && o.alpha >= 0 && o.alpha <= 1).toBe(true);
        expect(o.w, `panelHeight=${panelHeight} non-negative width`).toBeGreaterThan(0);
        expect(o.h, `panelHeight=${panelHeight} non-negative height`).toBeGreaterThan(0);
        expect(o.y, `panelHeight=${panelHeight} top >= panelY(66)`).toBeGreaterThanOrEqual(66 - 1e-6);
        expect(o.y + o.h, `panelHeight=${panelHeight} bottom <= panelY+panelH`).toBeLessThanOrEqual(
          66 + panelHeight + 1e-6,
        );
      }
    }
    for (const bad of [
      { alpha: Number.POSITIVE_INFINITY, panelY: 66, panelHeight: 42 },
      { alpha: Number.NaN, panelY: 66, panelHeight: 42 },
      { alpha: 1, panelY: Number.NaN, panelHeight: 42 },
      { alpha: 1, panelY: 66, panelHeight: Number.NaN },
      { alpha: 1, panelY: 66, panelHeight: 0 },
      { alpha: 1, panelY: 66, panelHeight: -5 },
    ]) {
      const ops = runBossHudWithMode({ ...bad, reducedMotion: false, phaseFlashAlpha: 0 }, true);
      expect(ops.length, `invalid bar ${JSON.stringify(bad)} emits 0 rects`).toBe(0);
    }
  });

  it('R29 #3 [P1]: getTurretMuzzleTipAxial & barrelHotAura match M5-5/M5-6 elongated barrels (breach_scatter >= 37.6, delayed_mortar >= 36.7, rapid_stream >= 38.8)', () => {
    const measureBarrelMaxAxial = (delivery: TurretDelivery): number => {
      let maxAx = -Infinity;
      const g: GraphicsLike = {
        fillStyle: () => g,
        lineStyle: () => g,
        fillRect: () => g,
        beginPath: () => g,
        moveTo: () => g,
        lineTo: () => g,
        strokePath: () => g,
        fillTriangle: (x0, y0, x1, y1, x2, y2) => {
          // Aim along +X (angle = 0) from (0, 0) so x IS axial distance
          maxAx = Math.max(maxAx, x0, x1, x2);
          void y0;
          void y1;
          void y2;
          return g;
        },
      };
      drawTurretBarrelProfile(g, 0, 0, 0, 0, delivery, 0.8, true, false, 0, false);
      return maxAx;
    };

    const mawboreMax = measureBarrelMaxAxial('breach_scatter');
    const cinderlobMax = measureBarrelMaxAxial('delayed_mortar');
    expect(getTurretMuzzleTipAxial('breach_scatter', 0)).toBeGreaterThanOrEqual(mawboreMax - 1e-3);
    expect(getTurretMuzzleTipAxial('delayed_mortar', 0)).toBeGreaterThanOrEqual(cinderlobMax - 1e-3);
    expect(getTurretMuzzleTipAxial('rapid_stream', 0)).toBeGreaterThanOrEqual(38.8 - 1e-3);

    // Also verify barrelHotAura in AshtideScene extends to M5-6 barrel tips for breach_scatter & delayed_mortar
    const measureAuraMaxAx = (delivery: TurretDelivery): number => {
      let curColor = 0;
      let maxAuraAx = -Infinity;
      const makeSpyGfx = (trackWorld: boolean) => {
        const gfx: Record<string, unknown> = {
          fillStyle: (c: number) => {
            curColor = c;
            return gfx;
          },
          lineStyle: () => gfx,
          fillRect: () => gfx,
          fillTriangle: (x0: number, _y0: number, x1: number, _y1: number, x2: number, _y2: number) => {
            if (trackWorld && (curColor === 0xd95326 || curColor === 0xff4d1f)) {
              // Aiming along +X (angle=0) from turret (270, 500) -> axial = x - 270
              maxAuraAx = Math.max(maxAuraAx, x0 - 270, x1 - 270, x2 - 270);
            }
            return gfx;
          },
          beginPath: () => gfx,
          moveTo: () => gfx,
          lineTo: () => gfx,
          closePath: () => gfx,
          fillPath: () => gfx,
          strokePath: () => gfx,
        };
        return gfx;
      };
      const worldGfx = makeSpyGfx(true);
      const fxGfx = makeSpyGfx(false);
      const redlineSample = {
        hasSimThrottle: true,
        tier: 2,
        tierLabel: '急射',
        heatRatio: 0.82,
        redlineMinRatio: 0.7,
        redlineMaxRatio: 0.9,
        redlineDamageBonus: 0.28,
        zone: 'redline',
        inRedlineZone: true,
        inCriticalZone: false,
        barFillColor: 0xf97316,
        redlineBracketColor: 0xfbbf24,
        redlineBracketAlpha: 0.9,
        redlineGlowAlpha: 0.4,
        redlineSteadyBorderAlpha: 0.7,
        redlineBadgeText: '',
        redlineBadgeColorCss: '#fbbf24',
        turretTierColor: 0xf97316,
        overdriveShimmerAlpha: 0,
        switchFlashAlpha: 0,
        switchSteadyRimAlpha: 0,
        redlineEnterFlashAlpha: 0,
        redlineEnterSteadyRingAlpha: 0,
        redlineEnterRingScale: 0,
        projectileRedlineBoost: true,
        barrelHotAuraAlpha: 0.35,
        barrelGlowColor: 0xf97316,
        barrelGlowAlpha: 0.5,
        inDangerZone: false,
        dangerUrgency: 0,
        dangerUrgentPulseAlpha: 0,
        turretJitterX: 0,
        turretJitterY: 0,
        overheatBarrelRetractPx: 0,
        dangerBorderColor: 0xf87171,
        dangerBorderAlpha: 0,
        heatTrend: 'steady',
        heatTrendSymbol: '',
        heatTrendColor: 0xf97316,
        heatTrendColorCss: '#f97316',
        turretLedColor: 0xf97316,
        turretTagText: '',
        turretTagColorCss: '#fbbf24',
      };
      const fakeScene = {
        sim: {
          phase: 'combat',
          projectiles: [],
          cardMods: { ventBarrierHp: 0, ventBarrierMaxHp: 0 },
          expansionMods: {},
          turret: {
            x: 270,
            y: 500,
            aimAngle: 0,
            heat: 82,
            overheated: false,
            throttleTier: 2,
            redlineMinRatio: 0.7,
            redlineMaxRatio: 0.9,
            spec: { maxHeat: 100, delivery, recoilTier: 'heavy' },
          },
        },
        hitstopController: { isFrozen: false },
        frameHitstopFrozen: false,
        visualTimeMs: 1000,
        overheatMisfireVisualMs: 0,
        overheatVentVisualMs: 0,
        overheatVentActive: false,
        armoryOpen: false,
        breachFlashMs: 0,
        aegisDischargeFlashMs: 0,
        aegisDischargeFlashBright: false,
        muzzleFlash: { x: 270, y: 500, angle: 0, remainingMs: 0, totalMs: 52, bright: false, inRedline: false },
        muzzleFlashShotSeq: 0,
        overheatRecoveryFx: { isActive: () => false, hasActiveVisuals: () => false, render() {} },
        isReducedMotionActive: () => false,
        isFlashVisible: () => true,
        resolveSafeFlashIntensity: () => 1,
        resolveSafeShakeIntensity: () => 0,
        resolveSafeVisualTimeMs: () => 1000,
        findActiveHeatFlareBoss: () => null,
        resolveBossHeatFlareAdd: () => 0,
        resolveDisplayedHeatFlareVentReady: () => false,
        clearHeatFlareHudTagHold() {},
        getSafeAccessibility: () => ({ flashEnabled: true, flashIntensity: 1, reducedMotion: false }),
        getEffectiveUiFlashIntensity: () => 1,
        sampleThrottleRedlineState: () => redlineSample,
        turretTagLabel: { setVisible() { return this; }, setPosition() { return this; }, setAlpha() { return this; }, setColor() { return this; }, setText() { return this; } },
        turretTagTextCache: { apply() {} },
        drawTurretRotatedRect() {},
        drawTurretArcTick() {},
        drawAegisShieldVisual() {},
        setTextAndColorIfChanged() {},
        setTextIfChanged() {},
        worldGfx,
        fxGfx,
      };
      const drawTurret = (
        AshtideScene.prototype as unknown as {
          drawTurret: (g: unknown, fx: unknown, renderAngle: number, renderRecoil: number) => boolean;
        }
      ).drawTurret;
      drawTurret.call(fakeScene, worldGfx, fxGfx, 0, 0);
      return maxAuraAx;
    };

    expect(measureAuraMaxAx('breach_scatter')).toBeGreaterThanOrEqual(37.5);
    expect(measureAuraMaxAx('delayed_mortar')).toBeGreaterThanOrEqual(36.6);
  });

  it('R29 #4 [P1]: weaponMuzzleFx clipPolyHalfPlane emits zero duplicate vertices / zero degenerate zero-area triangles when a polygon vertex lies exactly on clipBounds', () => {
    const tris: Array<readonly [number, number, number, number, number, number]> = [];
    const g: WeaponMuzzleGraphicsLike = {
      fillStyle: () => g,
      beginPath: () => g,
      moveTo: () => g,
      lineTo: () => g,
      closePath: () => g,
      fillPath: () => g,
      fillTriangle: (x0, y0, x1, y1, x2, y2) => {
        tris.push([x0, y0, x1, y1, x2, y2]);
        return g;
      },
    };
    // Exact grazing boundary: pierce_slug heavy baseTip = (18 * 1 + 8) * 1.24 = 32.24; spear P1/P3 at localX = 0.2 * tip
    const tip = (18 * 1 + 8) * 1.24;
    const exactVertexX = 100 + 0.2 * tip;
    drawWeaponMuzzleFlash(
      g,
      {
        x: 100,
        y: 200,
        angle: 0,
        t: 1,
        delivery: 'pierce_slug',
        recoilTier: 'heavy',
        inRedline: false,
        bright: true,
      },
      { minX: exactVertexX, maxX: 500, minY: 0, maxY: 960 },
      { flashEnabled: true, flashIntensity: 1 },
    );
    expect(tris.length).toBeGreaterThan(0);
    let zeroAreaCount = 0;
    for (const [x0, y0, x1, y1, x2, y2] of tris) {
      const area2 = Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0));
      if (!(area2 > 1e-6)) {
        zeroAreaCount += 1;
      }
    }
    expect(zeroAreaCount, 'weaponMuzzleFx must emit 0 zero-area degenerate triangles on boundary-incident vertex').toBe(0);
  });

  it('R29 #5 [P2]: graphicsBatch fillThickLineBatched rejects sub-epsilon & Float32-collapsed unclipped lines before mutating fillStyle (parity with clipped path)', () => {
    for (const testCase of [
      { label: 'tiny width 1e-9', x0: 100, y0: 100, x1: 101, y1: 100, width: 1e-9 },
      { label: 'Float32 ULP collapse at 10000', x0: 10000, y0: 10000, x1: 10001, y1: 10000, width: 1e-4 },
    ]) {
      let fillStyleCalls = 0;
      let triCalls = 0;
      const g = {
        fillStyle() {
          fillStyleCalls += 1;
          return g;
        },
        fillTriangle() {
          triCalls += 1;
          return g;
        },
      };
      const scratch = createFillStyleBatchScratch();
      const drew = fillThickLineBatched(
        g as unknown as Parameters<typeof fillThickLineBatched>[0],
        testCase.x0,
        testCase.y0,
        testCase.x1,
        testCase.y1,
        testCase.width,
        0xf59e0b,
        0.9,
        scratch,
      );
      expect(drew, `${testCase.label}: returns false`).toBe(false);
      expect(fillStyleCalls, `${testCase.label}: 0 orphan fillStyle`).toBe(0);
      expect(triCalls, `${testCase.label}: 0 collapsed triangles`).toBe(0);
    }
  });

  it('R29 #6 [P2]: phaserDamageNumbers hides orphan 暴击 badge when tab vertices exceed ±1_010_000 AND applies +0.4 optical Y offset on non-baked Text fallback', () => {
    const colorCritAccent = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16);
    const colorCritGold = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16);
    const tabTris: number[] = [];
    const leftEdgeGoldTris: number[] = [];
    let curTriColor = 0;
    let badgeVisible = false;
    let badgePosY = Number.NaN;
    const makeGfx = () => {
      const g: Record<string, unknown> = {
        setDepth: () => g,
        clear: () => {
          tabTris.length = 0;
          leftEdgeGoldTris.length = 0;
          return g;
        },
        fillStyle: (c: number) => {
          curTriColor = c;
          return g;
        },
        lineStyle: () => g,
        fillRect: () => g,
        fillTriangle: (x0: number) => {
          if (curTriColor === colorCritAccent) tabTris.push(1);
          if (curTriColor === colorCritGold && x0 < -1_005_000) leftEdgeGoldTris.push(1);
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
    const makeTextObj = (isBadge: boolean) => {
      const obj: Record<string, unknown> = {
        style: { resolution: 2, metrics: { ascent: 18, descent: 4, fontSize: 22 }, setStyle: () => obj },
        frame: { source: { resolution: 2 } },
        getTextMetrics: () => ({ ascent: 18, descent: 4, fontSize: 22 }),
        setOrigin: () => obj,
        setDepth: () => obj,
        setVisible: (v: boolean) => {
          if (isBadge) badgeVisible = v;
          return obj;
        },
        setPosition: (_x: number, y: number) => {
          if (isBadge) badgePosY = y;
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
    };
    // Scene without textures.createCanvas forces non-baked Phaser.Text badge fallback
    const scene = {
      game: { renderer: { type: 2 } },
      add: {
        graphics: () => makeGfx(),
        text: (_x: number, _y: number, label: string) => makeTextObj(label === '暴击'),
      },
    } as unknown as Phaser.Scene;

    const renderer = new PhaserDamageNumberRenderer(scene, 4, 2);
    try {
      // (a) Extreme-width crit at safe-edge x = -1_000_000 -> projected tab vertices exceed ±1_010_000 -> 0 tris & badge MUST be hidden!
      const extremeCrit: DamageNumberItem = {
        id: 1,
        targetId: null,
        comboIndex: 0,
        boxWidth: 10000,
        boxHeight: 52,
        text: '9'.repeat(300),
        damage: 999999,
        tier: 'crit',
        x: -1_000_000,
        y: 400,
        originX: -1_000_000,
        originY: 400,
        alpha: 1,
        scale: 2.5,
        tiltRad: 0,
        slashAlpha: 0,
        fontSizePx: 48,
        ageMs: 16,
        lifetimeMs: 720,
        color: PALETTE.damageNumber.crit,
        strokeColor: PALETTE.damageNumber.critStroke,
      };
      renderer.render([extremeCrit], [], 1, 16);
      expect(tabTris.length, 'extreme-width out-of-bounds crit tab emits 0 accent triangles').toBe(0);
      expect(badgeVisible, 'orphan 暴击 badge MUST stay hidden when tab was not drawn').toBe(false);

      // (a2) Sliver boundary where tabLeft < -1_010_000 (tabDrawn=false) while tabLeft+3 >= -1_010_000:
      // if(tabDrawn) MUST suppress the 1.4px top gold bevel (0 left-edge gold triangles!)
      const sliverCrit: DamageNumberItem = {
        ...extremeCrit,
        id: 11,
        text: '9'.repeat(612), // halfW = 9997.84 -> tabLeft = -9994.84 -> *1.0006 = -10000.84 (OUT), tabLeft+3 -> -9997.84 (IN)
        scale: 1.0006,
      };
      renderer.render([sliverCrit], [], 1, 16);
      expect(tabTris.length, 'sliver crit tab emits 0 accent triangles').toBe(0);
      expect(leftEdgeGoldTris.length, 'if(tabDrawn) suppresses orphan top gold bevel on sliver crit').toBe(0);
      expect(badgeVisible, 'sliver crit badge stays hidden').toBe(false);

      // (b) Normal crit on non-baked Text fallback applies +0.4 optical center Y offset (matching CanvasRenderer)
      const normalCrit: DamageNumberItem = {
        ...extremeCrit,
        id: 2,
        text: '999',
        x: 270,
        y: 360,
        originX: 250,
        originY: 380,
        scale: 1,
        fontSizePx: 28,
        boxWidth: 78,
        boxHeight: 36,
      };
      renderer.render([normalCrit], [], 1, 16);
      // plateH = max(30, 28 + 4) = 32 -> halfH = 16 -> tabTop = -27, tabBottom = -12.5 -> mid = -19.75 -> +0.4 optical => 360 - 19.75 + 0.4 = 340.65
      expect(badgeVisible).toBe(true);
      expect(badgePosY, 'non-baked Text 暴击 badge includes +0.4 optical Y offset').toBeCloseTo(360 - 19.75 + 0.4, 4);
    } finally {
      renderer.destroy();
    }
  });
});
