import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES } from '../src/data/types.ts';
import {
  ARMORY_LOCKED_PREVIEW_BADGE_SIZE,
  ARMORY_OWNED_BONUS_BADGE_H,
  ARMORY_OWNED_BONUS_BADGE_W,
  ARMORY_PREVIEW_BTN,
  ARMORY_SHOWCASE_COLORS,
  ARMORY_UNLOCK_PULSE_DURATION_MS,
  SETTLEMENT_BREAKDOWN_Y,
  SETTLEMENT_MILESTONE_BAR,
  SETTLEMENT_NEW_BEST_BADGE,
  SETTLEMENT_RECAP_PANEL,
  SHOWCASE_NEXT_BTN,
  SHOWCASE_PREV_BTN,
  SHOWCASE_ROSTER_STRIP_RECT,
  SHOWCASE_STAT_BAR_AREA,
  SHOWCASE_SWITCH_PULSE_DURATION_MS,
  SHOWCASE_VEIL_RECT,
  drawArmoryLockedTurretPreviewBadge,
  drawArmoryOwnedBonusBadge,
  drawArmoryPreviewButton,
  drawArmoryUnlockPulse,
  drawRectBorderFast,
  drawSettlementMilestoneExtras,
  drawSettlementRecapPanel,
  drawTurretShowcaseModal,
  getShowcaseStatBarRect,
  type Rect,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS,
  SHOWCASE_CLOSE_BTN,
  SHOWCASE_LANE_RECT,
  SHOWCASE_LAUNCH_BTN,
  SHOWCASE_MODAL_RECT,
  SHOWCASE_TURRET_X,
  SHOWCASE_TURRET_Y,
  TurretShowcaseController,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import {
  TURRET_VISUALS_ASPHALT_HEX,
  drawBurnZone,
  drawDeliveryProjectile,
  fillClippedTriangle,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 / 1.4.3 Relative Luminance & Contrast Helpers
// ---------------------------------------------------------------------------

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  return (
    0.2126 * srgbToLinear((hex >>> 16) & 0xff) +
    0.7152 * srgbToLinear((hex >>> 8) & 0xff) +
    0.0722 * srgbToLinear(hex & 0xff)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrast(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendedLuminance(fgHex: number, alpha: number, bgHex: number): number {
  return relativeLuminance(blendOverBg(fgHex, alpha, bgHex));
}

function blendedContrast(fgHex: number, alpha: number, bgHex: number): number {
  return wcagContrast(blendOverBg(fgHex, alpha, bgHex), bgHex);
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

// ---------------------------------------------------------------------------
// Strict Zero-Earcut / Zero-strokePath Recording Graphics Surface
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface StrictRecorderGraphics extends GraphicsLike {
  strokeRect(): unknown;
  fillCircle(): unknown;
  strokeCircle(): unknown;
  arc(): unknown;
  fillRoundedRect(): unknown;
  strokeRoundedRect(): unknown;
  fillPath(): unknown;
}

function createStrictRecorder(): {
  readonly g: StrictRecorderGraphics;
  readonly rects: RecordedRect[];
  readonly tris: RecordedTri[];
  readonly forbiddenCalls: Record<string, number>;
  readonly getNonFiniteArgs: () => number;
  readonly getInvalidStyleArgs: () => number;
  readonly getTotalCalls: () => number;
  readonly getForbiddenTotal: () => number;
} {
  let currentColor = 0;
  let currentAlpha = 1;
  let order = 0;
  let nonFiniteArgs = 0;
  let invalidStyleArgs = 0;
  let totalCalls = 0;

  const rects: RecordedRect[] = [];
  const tris: RecordedTri[] = [];
  const forbiddenCalls: Record<string, number> = {
    strokePath: 0,
    strokeRect: 0,
    fillCircle: 0,
    strokeCircle: 0,
    arc: 0,
    fillRoundedRect: 0,
    strokeRoundedRect: 0,
    fillPath: 0,
    lineStyle: 0,
    beginPath: 0,
    moveTo: 0,
    lineTo: 0,
  };

  const checkFinite = (...vals: number[]): void => {
    for (const v of vals) {
      if (!Number.isFinite(v)) nonFiniteArgs += 1;
    }
  };
  const recordForbidden = (name: string): void => {
    totalCalls += 1;
    forbiddenCalls[name] = (forbiddenCalls[name] ?? 0) + 1;
  };

  const g: StrictRecorderGraphics = {
    fillStyle(color: number, alpha = 1) {
      totalCalls += 1;
      checkFinite(color, alpha);
      if (!Number.isInteger(color) || color < 0 || color > 0xffffff || alpha < 0 || alpha > 1) {
        invalidStyleArgs += 1;
      }
      currentColor = color;
      currentAlpha = alpha;
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      checkFinite(lineWidth, color, alpha);
      recordForbidden('lineStyle');
    },
    fillRect(x: number, y: number, w: number, h: number) {
      totalCalls += 1;
      checkFinite(x, y, w, h);
      rects.push({ order: order++, x, y, w, h, color: currentColor, alpha: currentAlpha });
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      totalCalls += 1;
      checkFinite(x0, y0, x1, y1, x2, y2);
      tris.push({ order: order++, x0, y0, x1, y1, x2, y2, color: currentColor, alpha: currentAlpha });
    },
    beginPath() { recordForbidden('beginPath'); },
    moveTo(x: number, y: number) { checkFinite(x, y); recordForbidden('moveTo'); },
    lineTo(x: number, y: number) { checkFinite(x, y); recordForbidden('lineTo'); },
    strokePath() { recordForbidden('strokePath'); },
    strokeRect() { recordForbidden('strokeRect'); },
    fillCircle() { recordForbidden('fillCircle'); },
    strokeCircle() { recordForbidden('strokeCircle'); },
    arc() { recordForbidden('arc'); },
    fillRoundedRect() { recordForbidden('fillRoundedRect'); },
    strokeRoundedRect() { recordForbidden('strokeRoundedRect'); },
    fillPath() { recordForbidden('fillPath'); },
  };

  return {
    g,
    rects,
    tris,
    forbiddenCalls,
    getNonFiniteArgs: () => nonFiniteArgs,
    getInvalidStyleArgs: () => invalidStyleArgs,
    getTotalCalls: () => totalCalls,
    getForbiddenTotal: () => Object.values(forbiddenCalls).reduce((acc, n) => acc + n, 0),
  };
}

function maxTriLuminanceInRegion(
  tris: readonly RecordedTri[],
  cx: number,
  cy: number,
  radius: number,
  bgHex: number,
): number {
  let best = 0;
  for (const t of tris) {
    const mx = (t.x0 + t.x1 + t.x2) / 3;
    const my = (t.y0 + t.y1 + t.y2) / 3;
    if (Math.hypot(mx - cx, my - cy) <= radius) {
      const lum = blendedLuminance(t.color, t.alpha, bgHex);
      if (lum > best) best = lum;
    }
  }
  return best;
}

function maxRectLuminance(rects: readonly RecordedRect[], bgHex: number): number {
  let best = 0;
  for (const r of rects) {
    const lum = blendedLuminance(r.color, r.alpha, bgHex);
    if (lum > best) best = lum;
  }
  return best;
}

// ---------------------------------------------------------------------------
// 1. All 6 Canonical Turrets: Zero-Earcut, Zero-strokePath, Finite Geometry
// ---------------------------------------------------------------------------

describe('drawTurretShowcaseModal across all 6 canonical turrets', () => {
  it.each(TURRETS.map((t) => [t.id, t.delivery] as const))(
    'renders %s (%s) through TurretShowcaseController with 0 earcut/strokePath calls and 0 non-finite coords',
    (turretId) => {
      for (const mode of ['unlock', 'preview'] as const) {
        const ctrl = new TurretShowcaseController();
        ctrl.open(turretId, mode);
        const rec = createStrictRecorder();

        let sawBurnZones = false;
        let sawProjectiles = false;
        let sawRings = false;
        let sawSparks = false;

        // Step 2.6 seconds at 60fps and render EVERY tick across both flash modes so no transient FX is skipped
        const dt = 1000 / 60;
        for (let tick = 0; tick < 156; tick += 1) {
          ctrl.step(dt);
          const state = ctrl.getRenderState();
          if (state.burnZones.length > 0) sawBurnZones = true;
          if (state.projectiles.length > 0) sawProjectiles = true;
          if (state.rings.length > 0) sawRings = true;
          if (state.sparks.length > 0) sawSparks = true;

          drawTurretShowcaseModal(rec.g, state, {
            flashEnabled: tick % 2 === 0,
            flashIntensity: tick % 2 === 0 ? 1 : 0,
            visualTimeMs: tick * dt,
          });
        }

        expect(rec.getForbiddenTotal()).toBe(0);
        expect(rec.forbiddenCalls.strokePath).toBe(0);
        expect(rec.forbiddenCalls.fillRoundedRect).toBe(0);
        expect(rec.forbiddenCalls.strokeRoundedRect).toBe(0);
        expect(rec.forbiddenCalls.fillCircle).toBe(0);
        expect(rec.forbiddenCalls.arc).toBe(0);
        expect(rec.forbiddenCalls.fillPath).toBe(0);
        expect(rec.getNonFiniteArgs()).toBe(0);
        expect(rec.getInvalidStyleArgs()).toBe(0);
        expect(rec.rects.length).toBeGreaterThan(0);
        expect(rec.tris.length).toBeGreaterThan(0);
        expect(sawProjectiles).toBe(true);
        expect(sawSparks).toBe(true);
        for (const r of rec.rects) {
          expect(rectContains(SHOWCASE_VEIL_RECT, r)).toBe(true);
        }
        const mLeft = SHOWCASE_MODAL_RECT.x;
        const mRight = mLeft + SHOWCASE_MODAL_RECT.w;
        const mTop = SHOWCASE_MODAL_RECT.y;
        const mBottom = mTop + SHOWCASE_MODAL_RECT.h;
        for (const tri of rec.tris) {
          expect(Math.min(tri.x0, tri.x1, tri.x2)).toBeGreaterThanOrEqual(mLeft);
          expect(Math.max(tri.x0, tri.x1, tri.x2)).toBeLessThanOrEqual(mRight);
          expect(Math.min(tri.y0, tri.y1, tri.y2)).toBeGreaterThanOrEqual(mTop);
          expect(Math.max(tri.y0, tri.y1, tri.y2)).toBeLessThanOrEqual(mBottom);
        }
        if (turretId === 'cinderlob') {
          expect(sawBurnZones).toBe(true);
          expect(sawRings).toBe(true);
        }
      }
    },
  );

  it('emits 0 draw calls when TurretShowcaseRenderState is closed or turretDef is null', () => {
    const ctrl = new TurretShowcaseController();
    const recClosed = createStrictRecorder();
    drawTurretShowcaseModal(recClosed.g, ctrl.getRenderState(), {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 500,
    });
    expect(recClosed.getTotalCalls()).toBe(0);

    ctrl.open('ashrain', 'unlock');
    const openState = ctrl.getRenderState();
    const recNullDef = createStrictRecorder();
    drawTurretShowcaseModal(
      recNullDef.g,
      { ...openState, turretDef: null },
      { flashEnabled: true, flashIntensity: 1, visualTimeMs: 500 },
    );
    expect(recNullDef.getTotalCalls()).toBe(0);
  });

  it('respects strict Painters order: veil -> chassis -> lane -> dummies/turret -> stat bars -> CTA buttons', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ridgebreaker', 'unlock');
    for (let i = 0; i < 30; i += 1) ctrl.step(1000 / 60);

    const rec = createStrictRecorder();
    drawTurretShowcaseModal(rec.g, ctrl.getRenderState(), {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 500,
    });

    const veilRect = rec.rects.find(
      (r) => r.x === SHOWCASE_VEIL_RECT.x && r.y === SHOWCASE_VEIL_RECT.y && r.w === SHOWCASE_VEIL_RECT.w,
    );
    const chassisRect = rec.rects.find(
      (r) => r.x === SHOWCASE_MODAL_RECT.x && r.y === SHOWCASE_MODAL_RECT.y && r.w === SHOWCASE_MODAL_RECT.w && r.h === SHOWCASE_MODAL_RECT.h,
    );
    const laneRect = rec.rects.find(
      (r) => r.x === SHOWCASE_LANE_RECT.x && r.y === SHOWCASE_LANE_RECT.y && r.w === SHOWCASE_LANE_RECT.w && r.h === SHOWCASE_LANE_RECT.h,
    );
    const stat0 = getShowcaseStatBarRect(0);
    const stat0Rect = rec.rects.find(
      (r) => r.x === stat0.x && r.y === stat0.y && r.w === stat0.w && r.h === stat0.h,
    );
    const launchRect = rec.rects.find(
      (r) => r.x === SHOWCASE_LAUNCH_BTN.x && r.y === SHOWCASE_LAUNCH_BTN.y && r.w === SHOWCASE_LAUNCH_BTN.w && r.h === SHOWCASE_LAUNCH_BTN.h,
    );
    const closeRect = rec.rects.find(
      (r) => r.x === SHOWCASE_CLOSE_BTN.x && r.y === SHOWCASE_CLOSE_BTN.y && r.w === SHOWCASE_CLOSE_BTN.w && r.h === SHOWCASE_CLOSE_BTN.h,
    );
    const firstTri = rec.tris[0];

    expect(veilRect).toBeDefined();
    expect(chassisRect).toBeDefined();
    expect(laneRect).toBeDefined();
    expect(stat0Rect).toBeDefined();
    expect(launchRect).toBeDefined();
    expect(closeRect).toBeDefined();
    expect(firstTri).toBeDefined();

    expect(veilRect!.order).toBeLessThan(chassisRect!.order);
    expect(chassisRect!.order).toBeLessThan(laneRect!.order);
    expect(laneRect!.order).toBeLessThan(firstTri!.order);
    expect(firstTri!.order).toBeLessThan(stat0Rect!.order);
    expect(stat0Rect!.order).toBeLessThan(launchRect!.order);
    expect(launchRect!.order).toBeLessThan(closeRect!.order);
  });

  it('aligns muzzle flash cleanly to each canonical turret barrel tip and tracks full recoil offset', () => {
    const expectedTipDist: Record<string, number> = {
      ashrain: 37.5,
      ridgebreaker: 48.5,
      mawbore: 33,
      ashlance: 52,
      cinderlob: 31.5,
      tidereel: 36,
    };

    for (const def of TURRETS) {
      for (const recoilPx of [0, 6]) {
        const baseState: TurretShowcaseRenderState = {
          open: true,
          mode: 'preview',
          turretDef: def,
          aimAngle: -Math.PI * 0.5,
          recoilPx,
          heatRatio: 0.3,
          muzzleFlashAlpha: 0,
          elapsedMs: 100,
          dummies: [],
          projectiles: [],
          burnZones: [],
          rings: [],
          sparks: [],
          hitPopups: [],
          statBars: [],
          deliveryBadgeText: '',
        };
        const noFlash = createStrictRecorder();
        const withFlash = createStrictRecorder();
        drawTurretShowcaseModal(noFlash.g, baseState, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 });
        drawTurretShowcaseModal(
          withFlash.g,
          { ...baseState, muzzleFlashAlpha: 0.9 },
          { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
        );

        const muzzleTris = withFlash.tris.slice(noFlash.tris.length);
        expect(muzzleTris.length).toBe(1);
        const tri = muzzleTris[0]!;
        const baseY = Math.max(tri.y0, tri.y1, tri.y2);
        const tipY = Math.min(tri.y0, tri.y1, tri.y2);
        const expectedBaseY = SHOWCASE_TURRET_Y - (expectedTipDist[def.id]! - recoilPx);
        expect(baseY).toBeCloseTo(expectedBaseY, 4);
        expect(tipY).toBeLessThan(baseY);
        expect(tipY).toBeGreaterThanOrEqual(SHOWCASE_LANE_RECT.y);
      }
    }
  });

  it('clears armored dummy cyan shield arc and hit-flash rim below HP/shield bars and clears turret pedestal below hazard strip', () => {
    const dummyY = 344;
    const dummyR = 17;
    const state: TurretShowcaseRenderState = {
      open: true,
      mode: 'unlock',
      turretDef: TURRET_BY_ID.ridgebreaker,
      aimAngle: -Math.PI * 0.5,
      recoilPx: 0,
      heatRatio: 0.2,
      muzzleFlashAlpha: 0,
      elapsedMs: 100,
      dummies: [
        {
          id: 1,
          x: SHOWCASE_TURRET_X,
          y: dummyY,
          radius: dummyR,
          hpRatio: 0.75,
          shieldRatio: 0.6,
          flashAlpha: 0.8,
          alive: true,
          armored: true,
        },
      ],
      projectiles: [],
      burnZones: [],
      rings: [],
      sparks: [],
      hitPopups: [],
      statBars: [],
      deliveryBadgeText: '重穿击退',
    };

    const rec = createStrictRecorder();
    drawTurretShowcaseModal(rec.g, state, { flashEnabled: true, flashIntensity: 1, visualTimeMs: 0 });

    const shieldArcTris = rec.tris.filter((t) => t.color === 0x7dd3fc);
    expect(shieldArcTris.length).toBeGreaterThan(0);
    const shieldArcTopY = Math.min(...shieldArcTris.map((t) => Math.min(t.y0, t.y1, t.y2)));

    const hpFill = rec.rects.find((r) => r.color === 0xe2e8f0)!;
    const shieldFill = rec.rects.find((r) => r.color === 0x7dd3fc)!;
    const barBgs = rec.rects.filter((r) => r.color === 0x0f131a);
    const hpBg = barBgs.find((r) => r.h === 6)!;
    const shieldBg = barBgs.find((r) => r.h === 4)!;

    expect(hpFill).toBeDefined();
    expect(shieldFill).toBeDefined();
    expect(hpBg).toBeDefined();
    expect(shieldBg).toBeDefined();
    // HP bar bg clears upper cyan shield arc and hit-flash rim completely
    expect(hpBg.y + hpBg.h).toBeLessThan(shieldArcTopY);
    expect(hpBg.y + hpBg.h).toBeLessThan(dummyY - dummyR - 2.6);
    // Shield bar bg clears HP bar bg with symmetric 1px vertical framing around 2px fill
    expect(shieldBg.y + shieldBg.h).toBeLessThanOrEqual(hpBg.y);
    expect(shieldFill.y - shieldBg.y).toBeCloseTo(1, 5);
    expect((shieldBg.y + shieldBg.h) - (shieldFill.y + shieldFill.h)).toBeCloseTo(1, 5);

    // Hazard defense strip sits tangent/above turret pedestal top (SHOWCASE_TURRET_Y - 21)
    const hazardStrip = rec.rects.find((r) => r.color === 0x181c24 && r.h === 6)!;
    expect(hazardStrip).toBeDefined();
    expect(hazardStrip.y + hazardStrip.h).toBeLessThanOrEqual(SHOWCASE_TURRET_Y - 21);

    // Unlock-mode corner brackets & turret thermal ring follow strict 0% <= 50% <= 100% monotonicity
    const r0 = createStrictRecorder();
    const r50 = createStrictRecorder();
    const r100 = createStrictRecorder();
    drawTurretShowcaseModal(r0.g, state, { flashEnabled: false, flashIntensity: 1, visualTimeMs: 185 });
    drawTurretShowcaseModal(r50.g, state, { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 185 });
    drawTurretShowcaseModal(r100.g, state, { flashEnabled: true, flashIntensity: 1, visualTimeMs: 185 });
    const cornerAt = (rects: readonly RecordedRect[]) =>
      rects.find((r) => r.x === SHOWCASE_MODAL_RECT.x && r.y === SHOWCASE_MODAL_RECT.y && r.w === 16 && r.h === 3)!;
    const c0 = blendedLuminance(cornerAt(r0.rects).color, cornerAt(r0.rects).alpha, ARMORY_SHOWCASE_COLORS.modalChassis);
    const c50 = blendedLuminance(cornerAt(r50.rects).color, cornerAt(r50.rects).alpha, ARMORY_SHOWCASE_COLORS.modalChassis);
    const c100 = blendedLuminance(cornerAt(r100.rects).color, cornerAt(r100.rects).alpha, ARMORY_SHOWCASE_COLORS.modalChassis);
    expect(c0).toBeLessThan(c50);
    expect(c50).toBeLessThan(c100);
    // Steady turret cool ring over its dark recessed groove (0x11151d) meets WCAG >= 3.0:1
    const coolRingTri = r0.tris.find((t) => t.color === 0x67b8e8)!;
    expect(coolRingTri).toBeDefined();
    expect(blendedContrast(coolRingTri.color, coolRingTri.alpha, 0x11151d)).toBeGreaterThanOrEqual(3.0);
  });
});

// ---------------------------------------------------------------------------
// 2. WCAG 1.4.11 (>= 3.0:1) & 1.4.3 (>= 4.5:1) Contrast Verification
// ---------------------------------------------------------------------------

describe('WCAG 1.4.11 non-text (>= 3.0:1) and 1.4.3 text (>= 4.5:1) contrast', () => {
  it('meets WCAG >= 3.0:1 on Settlement new-best stamp and milestone progress bar across all states', () => {
    const cardBg = ARMORY_SHOWCASE_COLORS.settlementCardBg;
    const troughBg = ARMORY_SHOWCASE_COLORS.milestoneTrough;

    // Inspect actual drawn primitives for affordable + newBest at 0%, 50%, 100%
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      const rec = createStrictRecorder();
      drawSettlementMilestoneExtras(rec.g, {
        hasNewBest: true,
        hasAffordableUnlock: true,
        unlockProgressRatio: 1,
        showMilestoneBar: true,
        flashEnabled,
        flashIntensity,
        visualTimeMs: 180,
      });

      const newBestBorder = rec.rects.find(
        (r) => r.x === SETTLEMENT_NEW_BEST_BADGE.x && r.y === SETTLEMENT_NEW_BEST_BADGE.y && r.h < 4,
      );
      const milestoneBorder = rec.rects.find(
        (r) => r.x === SETTLEMENT_MILESTONE_BAR.x && r.y === SETTLEMENT_MILESTONE_BAR.y && r.h < 4,
      );
      const milestoneFill = rec.rects.find(
        (r) => r.x === SETTLEMENT_MILESTONE_BAR.x + 2 && r.y === SETTLEMENT_MILESTONE_BAR.y + 2,
      );

      expect(newBestBorder).toBeDefined();
      expect(milestoneBorder).toBeDefined();
      expect(milestoneFill).toBeDefined();

      expect(blendedContrast(newBestBorder!.color, newBestBorder!.alpha, cardBg)).toBeGreaterThanOrEqual(3.0);
      expect(
        blendedContrast(newBestBorder!.color, newBestBorder!.alpha, ARMORY_SHOWCASE_COLORS.newBestFill),
      ).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(milestoneBorder!.color, milestoneBorder!.alpha, cardBg)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(milestoneBorder!.color, milestoneBorder!.alpha, troughBg)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(milestoneFill!.color, milestoneFill!.alpha, troughBg)).toBeGreaterThanOrEqual(3.0);
      // Light centered teaser text (#f8fafc) over filled bar also satisfies WCAG AA >= 4.5:1
      const blendedBarHex = blendOverBg(milestoneFill!.color, milestoneFill!.alpha, troughBg);
      expect(wcagContrast(0xf8fafc, blendedBarHex)).toBeGreaterThanOrEqual(4.5);
    }

    // Building-progress milestone bar
    const recBuild = createStrictRecorder();
    drawSettlementMilestoneExtras(recBuild.g, {
      hasNewBest: false,
      hasAffordableUnlock: false,
      unlockProgressRatio: 0.65,
      showMilestoneBar: true,
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
    });
    const buildBorder = recBuild.rects.find(
      (r) => r.x === SETTLEMENT_MILESTONE_BAR.x && r.y === SETTLEMENT_MILESTONE_BAR.y && r.h < 4,
    );
    const buildFill = recBuild.rects.find(
      (r) => r.x === SETTLEMENT_MILESTONE_BAR.x + 2 && r.y === SETTLEMENT_MILESTONE_BAR.y + 2,
    );
    expect(blendedContrast(buildBorder!.color, buildBorder!.alpha, cardBg)).toBeGreaterThanOrEqual(3.0);
    expect(blendedContrast(buildFill!.color, buildFill!.alpha, troughBg)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(0xf8fafc, blendOverBg(buildFill!.color, buildFill!.alpha, troughBg))).toBeGreaterThanOrEqual(4.5);
  });

  it('meets WCAG >= 3.0:1 on Armory preview button border and Showcase modal/lane/stat/CTA elements', () => {
    const panelBg = ARMORY_SHOWCASE_COLORS.armoryPanelBg;
    for (const flashEnabled of [false, true]) {
      const rec = createStrictRecorder();
      drawArmoryPreviewButton(rec.g, flashEnabled);
      expect(rec.getForbiddenTotal()).toBe(0);
      const borderRect = rec.rects.find(
        (r) => r.x === ARMORY_PREVIEW_BTN.x && r.y === ARMORY_PREVIEW_BTN.y && r.h < 4,
      );
      expect(borderRect).toBeDefined();
      expect(blendedContrast(borderRect!.color, borderRect!.alpha, panelBg)).toBeGreaterThanOrEqual(3.0);
      expect(
        blendedContrast(borderRect!.color, borderRect!.alpha, ARMORY_SHOWCASE_COLORS.armoryPreviewFill),
      ).toBeGreaterThanOrEqual(3.0);
    }

    // Verify actual rendered Showcase modal primitives meet WCAG >= 3.0:1 / >= 4.5:1
    const c = ARMORY_SHOWCASE_COLORS;
    for (const mode of ['unlock', 'preview'] as const) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', mode);
      const recModal = createStrictRecorder();
      drawTurretShowcaseModal(recModal.g, ctrl.getRenderState(), {
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
      });

      const modalBorder = recModal.rects.find(
        (r) => r.x === SHOWCASE_MODAL_RECT.x && r.y === SHOWCASE_MODAL_RECT.y && r.w === SHOWCASE_MODAL_RECT.w && r.h === 2,
      );
      const laneBorder = recModal.rects.find(
        (r) => r.x === SHOWCASE_LANE_RECT.x && r.y === SHOWCASE_LANE_RECT.y && r.w === SHOWCASE_LANE_RECT.w && r.h < 3,
      );
      const stat0 = getShowcaseStatBarRect(0);
      const statBarBorder = recModal.rects.find(
        (r) => r.x === stat0.barX && r.y === stat0.barY && r.w === stat0.barW && r.h === 1,
      );
      const launchBg = recModal.rects.find(
        (r) => r.x === SHOWCASE_LAUNCH_BTN.x && r.y === SHOWCASE_LAUNCH_BTN.y && r.w === SHOWCASE_LAUNCH_BTN.w && r.h === SHOWCASE_LAUNCH_BTN.h,
      );
      const launchTrim = recModal.rects.find(
        (r) => r.x === SHOWCASE_LAUNCH_BTN.x && r.y === SHOWCASE_LAUNCH_BTN.y && r.w === SHOWCASE_LAUNCH_BTN.w && r.h === 2,
      );
      const closeBg = recModal.rects.find(
        (r) => r.x === SHOWCASE_CLOSE_BTN.x && r.y === SHOWCASE_CLOSE_BTN.y && r.w === SHOWCASE_CLOSE_BTN.w && r.h === SHOWCASE_CLOSE_BTN.h,
      );
      const closeTrim = recModal.rects.find(
        (r) => r.x === SHOWCASE_CLOSE_BTN.x && r.y === SHOWCASE_CLOSE_BTN.y && r.w === SHOWCASE_CLOSE_BTN.w && r.h < 3,
      );

      expect(modalBorder).toBeDefined();
      expect(laneBorder).toBeDefined();
      expect(statBarBorder).toBeDefined();
      expect(launchBg).toBeDefined();
      expect(launchTrim).toBeDefined();
      expect(closeBg).toBeDefined();
      expect(closeTrim).toBeDefined();

      expect(modalBorder!.color).toBe(mode === 'unlock' ? c.modalBorderUnlock : c.modalBorderPreview);
      expect(blendedContrast(modalBorder!.color, modalBorder!.alpha, c.modalVeil)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(modalBorder!.color, modalBorder!.alpha, c.modalChassis)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(laneBorder!.color, laneBorder!.alpha, c.modalChassis)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(laneBorder!.color, laneBorder!.alpha, TURRET_VISUALS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(statBarBorder!.color, statBarBorder!.alpha, c.statTrough)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(launchTrim!.color, launchTrim!.alpha, c.modalChassis)).toBeGreaterThanOrEqual(3.0);
      expect(wcagContrast(blendOverBg(launchBg!.color, launchBg!.alpha, c.modalChassis), c.launchText)).toBeGreaterThanOrEqual(4.5);
      expect(blendedContrast(closeTrim!.color, closeTrim!.alpha, c.modalChassis)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(closeTrim!.color, closeTrim!.alpha, c.closeFill)).toBeGreaterThanOrEqual(3.0);
      expect(wcagContrast(blendOverBg(closeBg!.color, closeBg!.alpha, c.modalChassis), c.closeText)).toBeGreaterThanOrEqual(4.5);
    }

    expect(wcagContrast(c.statFillAmber, c.statTrough)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(c.statFillCyan, c.statTrough)).toBeGreaterThanOrEqual(3.0);
  });
});

// ---------------------------------------------------------------------------
// 3. Accessibility Flash Monotonicity (0% <= 50% <= 100%)
// ---------------------------------------------------------------------------

describe('Accessibility flash monotonicity (0% <= 50% <= 100%)', () => {
  it('keeps drawSettlementMilestoneExtras strictly monotonic across timestamps and steady when flashEnabled=false', () => {
    const bg = ARMORY_SHOWCASE_COLORS.settlementCardBg;
    const timestamps = [0, 125, 250, 357, 500, 714, 900];
    let baselineSteadyLum: number | null = null;

    for (const visualTimeMs of timestamps) {
      const r0 = createStrictRecorder();
      const r0Off = createStrictRecorder();
      const r50 = createStrictRecorder();
      const r100 = createStrictRecorder();

      const base = {
        hasNewBest: false,
        hasAffordableUnlock: true,
        unlockProgressRatio: 1,
        showMilestoneBar: true,
        visualTimeMs,
      };
      drawSettlementMilestoneExtras(r0.g, { ...base, flashEnabled: true, flashIntensity: 0 });
      drawSettlementMilestoneExtras(r0Off.g, { ...base, flashEnabled: false, flashIntensity: 1 });
      drawSettlementMilestoneExtras(r50.g, { ...base, flashEnabled: true, flashIntensity: 0.5 });
      drawSettlementMilestoneExtras(r100.g, { ...base, flashEnabled: true, flashIntensity: 1.0 });

      const lum0 = maxRectLuminance(r0.rects, bg);
      const lum0Off = maxRectLuminance(r0Off.rects, bg);
      const lum50 = maxRectLuminance(r50.rects, bg);
      const lum100 = maxRectLuminance(r100.rects, bg);

      // flashEnabled=false matches flashIntensity=0 and stays completely steady across time
      expect(lum0Off).toBeCloseTo(lum0, 6);
      if (baselineSteadyLum === null) baselineSteadyLum = lum0Off;
      expect(lum0Off).toBeCloseTo(baselineSteadyLum, 6);

      expect(lum0).toBeLessThanOrEqual(lum50 + 1e-6);
      expect(lum50).toBeLessThanOrEqual(lum100 + 1e-6);
      expect(lum100).toBeGreaterThan(lum0);
    }
  });

  it('keeps drawArmoryUnlockPulse strictly monotonic (0% <= 50% <= 100%) and steady without halo at 0%', () => {
    const slot: Rect = { x: 30, y: 174, w: 234, h: 68 };
    const bg = ARMORY_SHOWCASE_COLORS.armoryPanelBg;

    for (const progress01 of [0, 0.2, 0.5, 0.8]) {
      const r0 = createStrictRecorder();
      const r0Off = createStrictRecorder();
      const r50 = createStrictRecorder();
      const r100 = createStrictRecorder();

      drawArmoryUnlockPulse(r0.g, slot, progress01, true, 0);
      drawArmoryUnlockPulse(r0Off.g, slot, progress01, false, 1);
      drawArmoryUnlockPulse(r50.g, slot, progress01, true, 0.5);
      drawArmoryUnlockPulse(r100.g, slot, progress01, true, 1.0);

      expect(r0.getForbiddenTotal() + r50.getForbiddenTotal() + r100.getForbiddenTotal()).toBe(0);
      // Steady 0% emits only the 4-rect primary rim (no outer halo); >0% emits halo too
      expect(r0.rects.length).toBe(4);
      expect(r0Off.rects.length).toBe(4);
      expect(r100.rects.length).toBe(8);

      const lum0 = maxRectLuminance(r0.rects, bg);
      const lum0Off = maxRectLuminance(r0Off.rects, bg);
      const lum50 = maxRectLuminance(r50.rects, bg);
      const lum100 = maxRectLuminance(r100.rects, bg);

      expect(lum0Off).toBeCloseTo(lum0, 6);
      expect(lum0).toBeLessThanOrEqual(lum50 + 1e-6);
      expect(lum50).toBeLessThanOrEqual(lum100 + 1e-6);
      expect(lum100).toBeGreaterThan(lum0);
    }

    // Out-of-range progress or invalid rect produces 0 draw calls
    for (const badProgress of [-0.1, 1, 1.5, NaN, Infinity]) {
      const r = createStrictRecorder();
      drawArmoryUnlockPulse(r.g, slot, badProgress, true, 1);
      expect(r.getTotalCalls()).toBe(0);
    }
    const rZeroRect = createStrictRecorder();
    drawArmoryUnlockPulse(rZeroRect.g, { x: 0, y: 0, w: 0, h: 40 }, 0.3, true, 1);
    expect(rZeroRect.getTotalCalls()).toBe(0);
  });

  it('[Wave-29B R81-D6] drawArmoryUnlockPulse keeps sRGB |ΔL| < 0.10 across all Armory backgrounds & borders at Flash-OFF (effFlash=0) while preserving 4-rect steady rim & 0% < 50% < 100% monotonicity', () => {
    const slot: Rect = { x: 30, y: 174, w: 234, h: 68 };
    const armoryBgsAndBorders = [
      0x07090d,
      0x11151d,
      0x12161f,
      0x131720,
      0x141922,
      0x14222b,
      0x171c26,
      0x17212a,
      0x18241d,
      0x1d293a,
      0x221b11,
      0x64748b,
      0x8194ad,
      0x38bdf8,
      0xf59e0b,
      0xfbbf24,
      0x4ade80,
    ] as const;

    const exactBlendedDeltaL = (fgHex: number, alpha: number, bgHex: number): number => {
      const a = Math.max(0, Math.min(1, alpha));
      const r = ((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a);
      const g = ((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a);
      const b = (fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a);
      const blendLum =
        0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
      return Math.abs(blendLum - relativeLuminance(bgHex));
    };

    for (const progress01 of [0, 0.25, 0.5, 0.75]) {
      const fade = 1 - progress01;
      const rOff = createStrictRecorder();
      const rZero = createStrictRecorder();
      const rHalf = createStrictRecorder();
      const rFull = createStrictRecorder();

      drawArmoryUnlockPulse(rOff.g, slot, progress01, false, 1);
      drawArmoryUnlockPulse(rZero.g, slot, progress01, true, 0);
      drawArmoryUnlockPulse(rHalf.g, slot, progress01, true, 0.5);
      drawArmoryUnlockPulse(rFull.g, slot, progress01, true, 1);

      expect(rOff.getForbiddenTotal() + rZero.getForbiddenTotal() + rHalf.getForbiddenTotal() + rFull.getForbiddenTotal()).toBe(0);
      expect(rOff.getNonFiniteArgs() + rZero.getNonFiniteArgs() + rHalf.getNonFiniteArgs() + rFull.getNonFiniteArgs()).toBe(0);

      // Flash-OFF / 0% emits exactly 4 steady primary rim rects (no outer halo) and matches identically
      expect(rOff.rects).toHaveLength(4);
      expect(rZero.rects).toHaveLength(4);
      expect(rOff.rects).toEqual(rZero.rects);
      expect(rHalf.rects).toHaveLength(8);
      expect(rFull.rects).toHaveLength(8);

      const alpha0 = rOff.rects[0]!.alpha;
      const alpha50 = rHalf.rects[0]!.alpha;
      const alpha100 = rFull.rects[0]!.alpha;
      expect(alpha0).toBeCloseTo(0.22 * fade, 6);
      expect(alpha50).toBeCloseTo(0.61 * fade, 6);
      expect(alpha100).toBeCloseTo(1.0 * fade, 6);
      expect(alpha0).toBeLessThan(alpha50);
      expect(alpha50).toBeLessThan(alpha100);

      for (const rect of rOff.rects) {
        for (const bg of armoryBgsAndBorders) {
          expect(
            exactBlendedDeltaL(rect.color, rect.alpha, bg),
            `progress=${progress01} bg=0x${bg.toString(16)}`,
          ).toBeLessThan(0.1);
        }
      }

      const bg = ARMORY_SHOWCASE_COLORS.armoryPanelBg;
      const lum0 = maxRectLuminance(rOff.rects, bg);
      const lum50 = maxRectLuminance(rHalf.rects, bg);
      const lum100 = maxRectLuminance(rFull.rects, bg);
      expect(lum0).toBeLessThan(lum50);
      expect(lum50).toBeLessThan(lum100);
    }
  });

  it('R26-6(3): drawArmoryPreviewButton honors flashIntensity=0 identically to flashEnabled=false and preserves 0% <= 50% <= 100% WCAG monotonicity', () => {
    const panelBg = ARMORY_SHOWCASE_COLORS.armoryPanelBg;
    const fillBg = ARMORY_SHOWCASE_COLORS.armoryPreviewFill;

    const render = (flashEnabled: boolean, flashIntensity?: number) => {
      const rec = createStrictRecorder();
      if (flashIntensity === undefined) {
        drawArmoryPreviewButton(rec.g, flashEnabled);
      } else {
        drawArmoryPreviewButton(rec.g, flashEnabled, flashIntensity);
      }
      expect(rec.getForbiddenTotal()).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);
      return rec;
    };

    const rOff2Arg = render(false);
    const rOff3Arg = render(false, 1);
    const rOn0 = render(true, 0);
    const rOn50 = render(true, 0.5);
    const rOn100 = render(true, 1);
    const rOn2Arg = render(true);

    // flashEnabled: true, flashIntensity: 0 matches flashEnabled: false identically (and 2-arg calls remain backward-compatible)
    expect(rOn0.rects).toEqual(rOff3Arg.rects);
    expect(rOn0.rects).toEqual(rOff2Arg.rects);
    expect(rOn2Arg.rects).toEqual(rOn100.rects);

    // Steady 0% omits top sheen strip; 50% and 100% draw sheen monotonically
    const findSheen = (rects: readonly RecordedRect[]) =>
      rects.find((r) => r.x === ARMORY_PREVIEW_BTN.x + 2 && r.y === ARMORY_PREVIEW_BTN.y + 2 && r.h === 3);
    const findAccent = (rects: readonly RecordedRect[]) =>
      rects.find((r) => r.x === ARMORY_PREVIEW_BTN.x + 3 && r.y === ARMORY_PREVIEW_BTN.y + 5);
    const findTopBorder = (rects: readonly RecordedRect[]) =>
      rects.find((r) => r.x === ARMORY_PREVIEW_BTN.x && r.y === ARMORY_PREVIEW_BTN.y && r.h < 4);

    expect(findSheen(rOn0.rects)).toBeUndefined();
    expect(findSheen(rOn50.rects)).toBeDefined();
    expect(findSheen(rOn100.rects)).toBeDefined();
    expect(findSheen(rOn50.rects)!.alpha).toBeGreaterThan(0);
    expect(findSheen(rOn50.rects)!.alpha).toBeLessThan(findSheen(rOn100.rects)!.alpha);

    const accent0 = findAccent(rOn0.rects)!;
    const accent50 = findAccent(rOn50.rects)!;
    const accent100 = findAccent(rOn100.rects)!;
    expect(accent0).toBeDefined();
    expect(accent50).toBeDefined();
    expect(accent100).toBeDefined();

    const border0 = findTopBorder(rOn0.rects)!;
    const border50 = findTopBorder(rOn50.rects)!;
    const border100 = findTopBorder(rOn100.rects)!;
    expect(border0).toBeDefined();
    expect(border50).toBeDefined();
    expect(border100).toBeDefined();

    // WCAG >= 3.0:1 border contrast at 0%, 50%, 100% against both Armory panel bg and button fill
    for (const border of [border0, border50, border100]) {
      expect(blendedContrast(border.color, border.alpha, panelBg)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(border.color, border.alpha, fillBg)).toBeGreaterThanOrEqual(3.0);
    }

    // Strict 0% < 50% < 100% luminance monotonicity across accent, border, and overall max luminance
    const accentLum0 = blendedLuminance(accent0.color, accent0.alpha, fillBg);
    const accentLum50 = blendedLuminance(accent50.color, accent50.alpha, fillBg);
    const accentLum100 = blendedLuminance(accent100.color, accent100.alpha, fillBg);
    expect(accentLum0).toBeLessThan(accentLum50);
    expect(accentLum50).toBeLessThan(accentLum100);

    const borderLum0 = blendedLuminance(border0.color, border0.alpha, panelBg);
    const borderLum50 = blendedLuminance(border50.color, border50.alpha, panelBg);
    const borderLum100 = blendedLuminance(border100.color, border100.alpha, panelBg);
    expect(borderLum0).toBeLessThan(borderLum50);
    expect(borderLum50).toBeLessThan(borderLum100);

    const maxLum0 = maxRectLuminance(rOn0.rects, panelBg);
    const maxLum50 = maxRectLuminance(rOn50.rects, panelBg);
    const maxLum100 = maxRectLuminance(rOn100.rects, panelBg);
    expect(maxLum0).toBeLessThanOrEqual(maxLum50);
    expect(maxLum50).toBeLessThanOrEqual(maxLum100);
    expect(maxLum100).toBeGreaterThan(maxLum0);

    // Clamping & non-finite resilience (-Infinity -> 0%, NaN/+Infinity -> 100%)
    expect(render(true, Number.NEGATIVE_INFINITY).rects).toEqual(rOn0.rects);
    expect(render(true, -0.5).rects).toEqual(rOn0.rects);
    expect(render(true, Number.NaN).rects).toEqual(rOn100.rects);
    expect(render(true, Number.POSITIVE_INFINITY).rects).toEqual(rOn100.rects);
    expect(render(true, 2).rects).toEqual(rOn100.rects);
  });

  it('keeps drawTurretShowcaseModal hit flash and muzzle flash strictly monotonic (0% <= 50% <= 100%)', () => {
    const dummyX = SHOWCASE_TURRET_X;
    const dummyY = 320;
    const syntheticState: TurretShowcaseRenderState = {
      open: true,
      mode: 'unlock',
      turretDef: TURRET_BY_ID.ridgebreaker,
      aimAngle: -Math.PI * 0.5,
      recoilPx: 4,
      heatRatio: 0.78,
      muzzleFlashAlpha: 0.9,
      elapsedMs: 400,
      dummies: [
        {
          id: 1,
          x: dummyX,
          y: dummyY,
          radius: 17,
          hpRatio: 0.65,
          shieldRatio: 0.5,
          flashAlpha: 0.9,
          alive: true,
          armored: true,
        },
      ],
      projectiles: [],
      burnZones: [],
      rings: [
        { x: dummyX + 70, y: 340, radius: 24, maxRadius: 40, alpha: 0.85, color: 0xfde047, lineWidth: 2.5 },
      ],
      sparks: [
        { x: dummyX - 70, y: 340, vx: -20, vy: -30, size: 4, alpha: 0.9, color: 0xfccf4d },
      ],
      hitPopups: [],
      statBars: [
        { label: '单发威力', ratio: 0.9, valueText: '60' },
        { label: '倾泻射速', ratio: 0.4, valueText: '2/s' },
        { label: '贯穿 / 范围', ratio: 0.7, valueText: '4穿' },
        { label: '散热控温', ratio: 0.5, valueText: '18/s' },
      ],
      deliveryBadgeText: '重穿击退',
    };

    const r0 = createStrictRecorder();
    const r0IntZero = createStrictRecorder();
    const r50 = createStrictRecorder();
    const r100 = createStrictRecorder();

    drawTurretShowcaseModal(r0.g, syntheticState, { flashEnabled: false, flashIntensity: 1, visualTimeMs: 200 });
    drawTurretShowcaseModal(r0IntZero.g, syntheticState, { flashEnabled: true, flashIntensity: 0, visualTimeMs: 200 });
    drawTurretShowcaseModal(r50.g, syntheticState, { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 200 });
    drawTurretShowcaseModal(r100.g, syntheticState, { flashEnabled: true, flashIntensity: 1.0, visualTimeMs: 200 });

    // flashEnabled: false matches flashIntensity: 0 identically
    expect(r0.tris.length).toBe(r0IntZero.tris.length);
    expect(r0.rects.length).toBe(r0IntZero.rects.length);

    // Isolate EXACT dummy hit-flash triangles by diffing against flashAlpha=0 baseline
    const noHitState: TurretShowcaseRenderState = {
      ...syntheticState,
      dummies: [{ ...syntheticState.dummies[0]!, flashAlpha: 0 }],
    };
    const maxDeltaTriLum = (
      flashEnabled: boolean,
      flashIntensity: number,
      baseState: TurretShowcaseRenderState,
      fullState: TurretShowcaseRenderState,
    ): number => {
      const a = createStrictRecorder();
      const b = createStrictRecorder();
      drawTurretShowcaseModal(a.g, baseState, { flashEnabled, flashIntensity, visualTimeMs: 200 });
      drawTurretShowcaseModal(b.g, fullState, { flashEnabled, flashIntensity, visualTimeMs: 200 });
      const baseKeys = new Set(a.tris.map((t) => `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.color},${t.alpha.toFixed(3)}`));
      let best = 0;
      for (const t of b.tris) {
        const key = `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.color},${t.alpha.toFixed(3)}`;
        if (!baseKeys.has(key)) {
          best = Math.max(best, blendedLuminance(t.color, t.alpha, TURRET_VISUALS_ASPHALT_HEX));
        }
      }
      return best;
    };

    const hit0 = maxDeltaTriLum(false, 1, noHitState, syntheticState);
    const hit50 = maxDeltaTriLum(true, 0.5, noHitState, syntheticState);
    const hit100 = maxDeltaTriLum(true, 1.0, noHitState, syntheticState);
    expect(hit0).toBeGreaterThan(0);
    expect(hit0).toBeLessThan(hit50);
    expect(hit50).toBeLessThan(hit100);

    // Isolate EXACT muzzle flash triangles by diffing against muzzleFlashAlpha=0 baseline
    const noMuzzleState: TurretShowcaseRenderState = { ...syntheticState, muzzleFlashAlpha: 0 };
    const muzzle0 = maxDeltaTriLum(false, 1, noMuzzleState, syntheticState);
    const muzzle50 = maxDeltaTriLum(true, 0.5, noMuzzleState, syntheticState);
    const muzzle100 = maxDeltaTriLum(true, 1.0, noMuzzleState, syntheticState);
    expect(muzzle0).toBeGreaterThan(0);
    expect(muzzle0).toBeLessThan(muzzle50);
    expect(muzzle50).toBeLessThan(muzzle100);

    // Blast ring & spark luminance monotonicity
    const ring0 = maxTriLuminanceInRegion(r0.tris, dummyX + 70, 340, 30, TURRET_VISUALS_ASPHALT_HEX);
    const ring50 = maxTriLuminanceInRegion(r50.tris, dummyX + 70, 340, 30, TURRET_VISUALS_ASPHALT_HEX);
    const ring100 = maxTriLuminanceInRegion(r100.tris, dummyX + 70, 340, 30, TURRET_VISUALS_ASPHALT_HEX);
    expect(ring0).toBeLessThan(ring50);
    expect(ring50).toBeLessThan(ring100);

    const sparkAt = (rects: readonly RecordedRect[]) =>
      rects.find((r) => Math.abs(r.x + r.w * 0.5 - (dummyX - 70)) < 1 && Math.abs(r.y + r.h * 0.5 - 340) < 1)!;
    const spark0 = blendedLuminance(sparkAt(r0.rects).color, sparkAt(r0.rects).alpha, TURRET_VISUALS_ASPHALT_HEX);
    const spark50 = blendedLuminance(sparkAt(r50.rects).color, sparkAt(r50.rects).alpha, TURRET_VISUALS_ASPHALT_HEX);
    const spark100 = blendedLuminance(sparkAt(r100.rects).color, sparkAt(r100.rects).alpha, TURRET_VISUALS_ASPHALT_HEX);
    expect(spark0).toBeLessThan(spark50);
    expect(spark50).toBeLessThan(spark100);
  });

  it('R25-3 regression: cooldown-capped muzzle flash (<= 0.25) and dummy hit flash (<= 0.22) keep ΔL < 0.10 (WCAG SC 2.3.1), 0% <= 50% <= 100% monotonic, and 0 earcut', () => {
    const asphalt = TURRET_VISUALS_ASPHALT_HEX;
    const asphaltLum = relativeLuminance(asphalt);
    const dummyX = SHOWCASE_TURRET_X;
    const dummyY = 320;

    const baseState: TurretShowcaseRenderState = {
      open: true,
      mode: 'preview',
      turretDef: TURRET_BY_ID.ashrain,
      aimAngle: -Math.PI * 0.5,
      recoilPx: 2.5,
      heatRatio: 0.55,
      muzzleFlashAlpha: 0,
      elapsedMs: 400,
      dummies: [
        {
          id: 1,
          x: dummyX,
          y: dummyY,
          radius: 15,
          hpRatio: 0.7,
          shieldRatio: 0,
          flashAlpha: 0,
          alive: true,
          armored: false,
        },
        {
          id: 2,
          x: dummyX + 80,
          y: dummyY,
          radius: 17,
          hpRatio: 0.7,
          shieldRatio: 0.6,
          flashAlpha: 0,
          alive: true,
          armored: true,
        },
      ],
      projectiles: [],
      burnZones: [],
      rings: [],
      sparks: [],
      hitPopups: [],
      statBars: [],
      deliveryBadgeText: '高速弹幕',
    };

    const collectDeltaTris = (
      flashEnabled: boolean,
      flashIntensity: number,
      baseline: TurretShowcaseRenderState,
      target: TurretShowcaseRenderState,
    ): { readonly tris: RecordedTri[]; readonly forbidden: number; readonly nonFinite: number } => {
      const a = createStrictRecorder();
      const b = createStrictRecorder();
      drawTurretShowcaseModal(a.g, baseline, { flashEnabled, flashIntensity, visualTimeMs: 200 });
      drawTurretShowcaseModal(b.g, target, { flashEnabled, flashIntensity, visualTimeMs: 200 });
      const baseKeys = new Set(
        a.tris.map(
          (t) => `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.color},${t.alpha.toFixed(4)}`,
        ),
      );
      const delta: RecordedTri[] = [];
      for (const t of b.tris) {
        const key = `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.color},${t.alpha.toFixed(4)}`;
        if (!baseKeys.has(key)) delta.push(t);
      }
      return { tris: delta, forbidden: b.getForbiddenTotal(), nonFinite: b.getNonFiniteArgs() };
    };

    // 1. Cooldown-capped muzzle flash (muzzleFlashAlpha <= 0.25): composited ΔL strictly < 0.10, no #fffbeb core, monotonic 0% < 50% < 100%
    for (const muzzleAlpha of [0.15, 0.22, 0.25]) {
      const muzzleState: TurretShowcaseRenderState = { ...baseState, muzzleFlashAlpha: muzzleAlpha };
      const compositedLums: number[] = [];
      for (const [flashEnabled, flashIntensity] of [
        [false, 1],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        const res = collectDeltaTris(flashEnabled, flashIntensity, baseState, muzzleState);
        expect(res.forbidden).toBe(0);
        expect(res.nonFinite).toBe(0);
        expect(res.tris.length).toBeGreaterThan(0);

        // Composite all drawn muzzle triangles sequentially over asphalt (worst-case overlap at core)
        let compositedHex = asphalt;
        for (const tri of res.tris) {
          expect(tri.color).not.toBe(0xfffbeb);
          expect(blendedLuminance(tri.color, tri.alpha, asphalt) - asphaltLum).toBeLessThan(0.08);
          compositedHex = blendOverBg(tri.color, tri.alpha, compositedHex);
        }
        const compLum = relativeLuminance(compositedHex);
        expect(compLum - asphaltLum).toBeGreaterThan(0);
        expect(compLum - asphaltLum).toBeLessThan(0.1);
        compositedLums.push(compLum);
      }
      expect(compositedLums[0]!).toBeLessThan(compositedLums[1]!);
      expect(compositedLums[1]!).toBeLessThan(compositedLums[2]!);
    }

    // 2. Cooldown-capped dummy hit flash (flashAlpha <= 0.22, and up to 0.25): ΔL strictly < 0.10 over asphalt & dummy bodies, no #fffbeb disk, monotonic 0% < 50% < 100%
    for (const hitAlpha of [0.15, 0.22, 0.25]) {
      const hitState: TurretShowcaseRenderState = {
        ...baseState,
        dummies: baseState.dummies.map((d) => ({ ...d, flashAlpha: hitAlpha })),
      };
      const peakLums: number[] = [];
      for (const [flashEnabled, flashIntensity] of [
        [false, 1],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        const res = collectDeltaTris(flashEnabled, flashIntensity, baseState, hitState);
        expect(res.forbidden).toBe(0);
        expect(res.nonFinite).toBe(0);
        expect(res.tris.length).toBeGreaterThan(0);

        let maxLumAsphalt = 0;
        for (const tri of res.tris) {
          expect(tri.color).not.toBe(0xfffbeb);
          for (const bgHex of [asphalt, 0x3b4252, 0x475569, 0x525b6e, 0x64748b]) {
            const dL = Math.abs(blendedLuminance(tri.color, tri.alpha, bgHex) - relativeLuminance(bgHex));
            expect(dL).toBeLessThan(0.1);
          }
          maxLumAsphalt = Math.max(maxLumAsphalt, blendedLuminance(tri.color, tri.alpha, asphalt));
        }
        expect(maxLumAsphalt - asphaltLum).toBeGreaterThan(0);
        expect(maxLumAsphalt - asphaltLum).toBeLessThan(0.1);
        peakLums.push(maxLumAsphalt);
      }
      expect(peakLums[0]!).toBeLessThan(peakLums[1]!);
      expect(peakLums[1]!).toBeLessThan(peakLums[2]!);
    }

    // 3. End-to-end 6s controller -> renderer audit under manual-locked ashrain: #fffbeb bright draws occur < 3.0 Hz
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashrain', 'preview');
    const targetDummy = ctrl.getRenderState().dummies[1]!;
    let prevBrightMuzzleDrawn = false;
    let prevBrightDummyDrawn = false;
    const brightMuzzleDrawTs: number[] = [];
    const brightDummyDrawTs: number[] = [];

    for (let tick = 0; tick < 375; tick += 1) {
      ctrl.setManualAim(targetDummy.x, targetDummy.y);
      ctrl.step(16);
      const state = ctrl.getRenderState();
      const recFull = createStrictRecorder();
      drawTurretShowcaseModal(recFull.g, state, { flashEnabled: true, flashIntensity: 1, visualTimeMs: state.elapsedMs });
      expect(recFull.getForbiddenTotal()).toBe(0);
      expect(recFull.getNonFiniteArgs()).toBe(0);

      // Render without flying projectile cores to isolate exact #fffbeb muzzle-core & dummy-hit-disk draws
      const recIsolated = createStrictRecorder();
      drawTurretShowcaseModal(
        recIsolated.g,
        { ...state, projectiles: [] },
        { flashEnabled: true, flashIntensity: 1, visualTimeMs: state.elapsedMs },
      );

      let sawBrightMuzzle = false;
      let sawBrightDummy = false;
      for (const tri of recIsolated.tris) {
        if (tri.color === 0xfffbeb && tri.alpha > 0.25) {
          const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
          if (cy > SHOWCASE_TURRET_Y - 70) {
            sawBrightMuzzle = true;
          } else {
            sawBrightDummy = true;
          }
        }
      }
      if (sawBrightMuzzle && !prevBrightMuzzleDrawn) brightMuzzleDrawTs.push(state.elapsedMs);
      if (sawBrightDummy && !prevBrightDummyDrawn) brightDummyDrawTs.push(state.elapsedMs);
      prevBrightMuzzleDrawn = sawBrightMuzzle;
      prevBrightDummyDrawn = sawBrightDummy;
    }

    const assertUnder3Hz = (ts: readonly number[]): void => {
      expect(ts.length).toBeGreaterThanOrEqual(4);
      expect(ts.length / 6).toBeLessThan(3.0);
      let maxIn1s = 0;
      for (let i = 0; i < ts.length; i += 1) {
        if (i > 0) expect(ts[i]! - ts[i - 1]!).toBeGreaterThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
        let c = 0;
        for (let j = i; j < ts.length && ts[j]! - ts[i]! <= 1000; j += 1) c += 1;
        maxIn1s = Math.max(maxIn1s, c);
      }
      expect(maxIn1s).toBeLessThanOrEqual(3);
    };
    assertUnder3Hz(brightMuzzleDrawTs);
    assertUnder3Hz(brightDummyDrawTs);
  });

  it('scales Settlement milestone progress bar width proportionally to clamp01(unlockProgressRatio)', () => {
    const fillWidthFor = (ratio: number): number => {
      const rec = createStrictRecorder();
      drawSettlementMilestoneExtras(rec.g, {
        hasNewBest: false,
        hasAffordableUnlock: false,
        unlockProgressRatio: ratio,
        showMilestoneBar: true,
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
      });
      const fill = rec.rects.find(
        (r) => r.x === SETTLEMENT_MILESTONE_BAR.x + 2 && r.y === SETTLEMENT_MILESTONE_BAR.y + 2,
      );
      return fill ? fill.w : 0;
    };

    const maxInnerW = SETTLEMENT_MILESTONE_BAR.w - 4;
    expect(fillWidthFor(0)).toBe(0);
    expect(fillWidthFor(-0.5)).toBe(0);
    expect(fillWidthFor(NaN)).toBe(0);
    expect(fillWidthFor(0.25)).toBeCloseTo(maxInnerW * 0.25, 4);
    expect(fillWidthFor(0.5)).toBeCloseTo(maxInnerW * 0.5, 4);
    expect(fillWidthFor(1.0)).toBeCloseTo(maxInnerW, 4);
    expect(fillWidthFor(2.5)).toBeCloseTo(maxInnerW, 4);
  });
});

// ---------------------------------------------------------------------------
// 4. Geometry Non-Overlap & Containment Invariants
// ---------------------------------------------------------------------------

describe('Layout geometry non-overlap and containment', () => {
  it('keeps Settlement extra rects cleanly inside SETTLEMENT_CARD and strictly clearing title, stats, and CTA', () => {
    const settlementCard: Rect = { x: 46, y: 288, w: 448, h: 384 };
    const overlayTitleBottom = 358;
    const overlayStatsTop = 390;
    const overlayStatsBottom = 522;
    const settlementCtaTop = 556;

    expect(SETTLEMENT_BREAKDOWN_Y).toBeGreaterThan(overlayTitleBottom);
    expect(SETTLEMENT_BREAKDOWN_Y).toBeLessThan(overlayStatsTop);

    expect(rectContains(settlementCard, SETTLEMENT_NEW_BEST_BADGE)).toBe(true);
    // Clears centered title (x=270, half-width <= 85 => right edge <= 355)
    expect(SETTLEMENT_NEW_BEST_BADGE.x).toBeGreaterThan(355);

    expect(rectContains(settlementCard, SETTLEMENT_MILESTONE_BAR)).toBe(true);
    expect(SETTLEMENT_MILESTONE_BAR.h).toBeGreaterThanOrEqual(22);
    expect(SETTLEMENT_MILESTONE_BAR.y - overlayStatsBottom).toBeGreaterThanOrEqual(7);
    expect(settlementCtaTop - (SETTLEMENT_MILESTONE_BAR.y + SETTLEMENT_MILESTONE_BAR.h)).toBeGreaterThanOrEqual(5);
    // Inner fill bar (h - 4) provides crisp vertical padding around 11px bold text + 2px stroke
    expect(SETTLEMENT_MILESTONE_BAR.h - 4).toBeGreaterThanOrEqual(18);
    expect(rectsOverlap(SETTLEMENT_NEW_BEST_BADGE, SETTLEMENT_MILESTONE_BAR)).toBe(false);
  });

  it('keeps SHOWCASE_STAT_BAR_AREA and all 4 stat cells inside modal, clearing lane above and CTAs below', () => {
    expect(rectContains(SHOWCASE_MODAL_RECT, SHOWCASE_STAT_BAR_AREA)).toBe(true);
    expect(SHOWCASE_STAT_BAR_AREA.y).toBeGreaterThan(SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h);
    expect(SHOWCASE_STAT_BAR_AREA.y + SHOWCASE_STAT_BAR_AREA.h).toBeLessThan(SHOWCASE_LAUNCH_BTN.y);
    expect(SHOWCASE_STAT_BAR_AREA.y + SHOWCASE_STAT_BAR_AREA.h).toBeLessThan(SHOWCASE_CLOSE_BTN.y);

    // Touch-safe >= 16px horizontal gap between Showcase CTA buttons with symmetric modal framing
    const ctaGap = SHOWCASE_CLOSE_BTN.x - (SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w);
    expect(ctaGap).toBeGreaterThanOrEqual(16);
    expect(SHOWCASE_LAUNCH_BTN.w).toBe(SHOWCASE_CLOSE_BTN.w);
    expect(SHOWCASE_LAUNCH_BTN.h).toBeGreaterThanOrEqual(44);
    expect(SHOWCASE_CLOSE_BTN.h).toBeGreaterThanOrEqual(44);
    expect(rectContains(SHOWCASE_MODAL_RECT, SHOWCASE_LAUNCH_BTN)).toBe(true);
    expect(rectContains(SHOWCASE_MODAL_RECT, SHOWCASE_CLOSE_BTN)).toBe(true);

    const cells = [0, 1, 2, 3].map((i) => getShowcaseStatBarRect(i));
    for (let i = 0; i < cells.length; i += 1) {
      const c = cells[i]!;
      expect(rectContains(SHOWCASE_STAT_BAR_AREA, c)).toBe(true);
      expect(
        rectContains(c, { x: c.barX, y: c.barY, w: c.barW, h: c.barH }),
      ).toBe(true);
      for (let j = i + 1; j < cells.length; j += 1) {
        expect(rectsOverlap(c, cells[j]!)).toBe(false);
      }
    }

    // Zero-GC identity & safe clamping on out-of-range / NaN indices
    expect(getShowcaseStatBarRect(0)).toBe(cells[0]);
    expect(getShowcaseStatBarRect(-5)).toBe(cells[0]);
    expect(getShowcaseStatBarRect(99)).toBe(cells[3]);
    expect(getShowcaseStatBarRect(NaN)).toBe(cells[0]);
    expect(ARMORY_UNLOCK_PULSE_DURATION_MS).toBe(420);
  });

  it('keeps ARMORY_PREVIEW_BTN inside ARMORY_PANEL, touch-sized, right of section title, and clearing divider & turret grid', () => {
    const armoryPanel: Rect = { x: 18, y: 78, w: 504, h: 816 };
    const armoryHeaderDividerY = 138;
    const armorySectionTitleRight = 280;
    const armoryTurretGridTop = 190;

    expect(rectContains(armoryPanel, ARMORY_PREVIEW_BTN)).toBe(true);
    expect(ARMORY_PREVIEW_BTN.w).toBeGreaterThanOrEqual(112);
    expect(ARMORY_PREVIEW_BTN.h).toBeGreaterThanOrEqual(34);
    expect(ARMORY_PREVIEW_BTN.x).toBeGreaterThan(armorySectionTitleRight);
    expect(ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w).toBeLessThanOrEqual(armoryPanel.x + armoryPanel.w);
    expect(ARMORY_PREVIEW_BTN.y - armoryHeaderDividerY).toBeGreaterThanOrEqual(4);
    expect(armoryTurretGridTop - (ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h)).toBeGreaterThanOrEqual(14);
  });

  it('Wave-16: keeps SHOWCASE_PREV_BTN / SHOWCASE_NEXT_BTN touch-sized inside modal, clearing lane/hint/header text for all 6 turrets, with 0 earcut & WCAG contrast across all 4 launch tones', () => {
    expect(SHOWCASE_PREV_BTN).toEqual({ x: 44, y: 142, w: 44, h: 44 });
    expect(SHOWCASE_NEXT_BTN).toEqual({ x: 452, y: 142, w: 44, h: 44 });
    expect(rectContains(SHOWCASE_MODAL_RECT, SHOWCASE_PREV_BTN)).toBe(true);
    expect(rectContains(SHOWCASE_MODAL_RECT, SHOWCASE_NEXT_BTN)).toBe(true);
    expect(rectsOverlap(SHOWCASE_PREV_BTN, SHOWCASE_NEXT_BTN)).toBe(false);
    expect(SHOWCASE_PREV_BTN.w).toBeGreaterThanOrEqual(44);
    expect(SHOWCASE_PREV_BTN.h).toBeGreaterThanOrEqual(44);
    expect(SHOWCASE_NEXT_BTN.w).toBeGreaterThanOrEqual(44);
    expect(SHOWCASE_NEXT_BTN.h).toBeGreaterThanOrEqual(44);

    // Clearance to lane (y=214) >= 16px (exact 28px) and centered hint text (y=196) >= 10px
    expect(SHOWCASE_LANE_RECT.y - (SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h)).toBeGreaterThanOrEqual(16);
    expect(SHOWCASE_LANE_RECT.y - (SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h)).toBeGreaterThanOrEqual(16);
    expect(196 - (SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h)).toBeGreaterThanOrEqual(10);
    expect(196 - (SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h)).toBeGreaterThanOrEqual(10);

    // Header text band x=100..440 (340px wide) clears PREV (right=88) and NEXT (left=452) by >= 12px
    const headerBandLeft = 100;
    const headerBandRight = 440;
    expect(headerBandLeft - (SHOWCASE_PREV_BTN.x + SHOWCASE_PREV_BTN.w)).toBeGreaterThanOrEqual(12);
    expect(SHOWCASE_NEXT_BTN.x - headerBandRight).toBeGreaterThanOrEqual(12);
    const estimatePx = (text: string, cjkPx: number, asciiPx: number): number => {
      let w = 0;
      for (let i = 0; i < text.length; i += 1) {
        w += text.charCodeAt(i) > 0xff ? cjkPx : asciiPx;
      }
      return w;
    };
    const ctrlAll = new TurretShowcaseController();
    for (const def of TURRETS) {
      ctrlAll.open(def.id, 'preview');
      const st = ctrlAll.getRenderState();
      const titleW = estimatePx(`${def.name} · ${def.subtitle}`, 20, 11);
      const deliveryW = estimatePx(st.deliveryBadgeText, 12, 6.8);
      expect(
        titleW + deliveryW + 16,
        `${def.id} header title+delivery fits inside 340px header band`,
      ).toBeLessThanOrEqual(headerBandRight - headerBandLeft);
    }

    // Default showTurretSwitchers=true renders both switcher boxes + left/right fillTriangle chevrons (0 earcut, WCAG >= 3.0:1 / >= 4.5:1)
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashrain', 'preview');
    const state = ctrl.getRenderState();
    const recDefault = createStrictRecorder();
    drawTurretShowcaseModal(recDefault.g, state, {
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
    });
    expect(recDefault.getForbiddenTotal()).toBe(0);
    expect(recDefault.getNonFiniteArgs()).toBe(0);
    expect(recDefault.getInvalidStyleArgs()).toBe(0);

    const prevBg = recDefault.rects.find(
      (r) =>
        r.x === SHOWCASE_PREV_BTN.x &&
        r.y === SHOWCASE_PREV_BTN.y &&
        r.w === SHOWCASE_PREV_BTN.w &&
        r.h === SHOWCASE_PREV_BTN.h,
    );
    const prevBorder = recDefault.rects.find(
      (r) =>
        r.x === SHOWCASE_PREV_BTN.x &&
        r.y === SHOWCASE_PREV_BTN.y &&
        r.w === SHOWCASE_PREV_BTN.w &&
        r.h < 3,
    );
    const nextBg = recDefault.rects.find(
      (r) =>
        r.x === SHOWCASE_NEXT_BTN.x &&
        r.y === SHOWCASE_NEXT_BTN.y &&
        r.w === SHOWCASE_NEXT_BTN.w &&
        r.h === SHOWCASE_NEXT_BTN.h,
    );
    const nextBorder = recDefault.rects.find(
      (r) =>
        r.x === SHOWCASE_NEXT_BTN.x &&
        r.y === SHOWCASE_NEXT_BTN.y &&
        r.w === SHOWCASE_NEXT_BTN.w &&
        r.h < 3,
    );
    expect(prevBg).toBeDefined();
    expect(prevBorder).toBeDefined();
    expect(nextBg).toBeDefined();
    expect(nextBorder).toBeDefined();
    expect(prevBg!.color).toBe(0x1a2230);
    expect(nextBg!.color).toBe(0x1a2230);
    expect(prevBorder!.color).toBe(0x7cc7e8);
    expect(nextBorder!.color).toBe(0x7cc7e8);
    expect(blendedContrast(prevBorder!.color, prevBorder!.alpha, ARMORY_SHOWCASE_COLORS.modalHeaderBg)).toBeGreaterThanOrEqual(3.0);
    expect(blendedContrast(prevBorder!.color, prevBorder!.alpha, prevBg!.color)).toBeGreaterThanOrEqual(3.0);

    const triInRect = (t: RecordedTri, r: Rect): boolean =>
      Math.min(t.x0, t.x1, t.x2) >= r.x &&
      Math.max(t.x0, t.x1, t.x2) <= r.x + r.w &&
      Math.min(t.y0, t.y1, t.y2) >= r.y &&
      Math.max(t.y0, t.y1, t.y2) <= r.y + r.h;
    const prevChevrons = recDefault.tris.filter((t) => triInRect(t, SHOWCASE_PREV_BTN));
    const nextChevrons = recDefault.tris.filter((t) => triInRect(t, SHOWCASE_NEXT_BTN));
    expect(prevChevrons).toHaveLength(1);
    expect(nextChevrons).toHaveLength(1);
    expect(prevChevrons[0]!.color).toBe(0xf1f5f9);
    expect(nextChevrons[0]!.color).toBe(0xf1f5f9);
    expect(blendedContrast(prevChevrons[0]!.color, prevChevrons[0]!.alpha, prevBg!.color)).toBeGreaterThanOrEqual(4.5);
    expect(blendedContrast(nextChevrons[0]!.color, nextChevrons[0]!.alpha, nextBg!.color)).toBeGreaterThanOrEqual(4.5);

    // showTurretSwitchers=false omits both switcher boxes and chevrons cleanly
    const recNoSwitchers = createStrictRecorder();
    drawTurretShowcaseModal(recNoSwitchers.g, state, {
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
      showTurretSwitchers: false,
    });
    expect(recNoSwitchers.getForbiddenTotal()).toBe(0);
    expect(
      recNoSwitchers.rects.some(
        (r) => r.x === SHOWCASE_PREV_BTN.x && r.y === SHOWCASE_PREV_BTN.y && r.w === SHOWCASE_PREV_BTN.w,
      ),
    ).toBe(false);
    expect(recNoSwitchers.tris.filter((t) => triInRect(t, SHOWCASE_PREV_BTN))).toHaveLength(0);
    expect(recNoSwitchers.tris.filter((t) => triInRect(t, SHOWCASE_NEXT_BTN))).toHaveLength(0);

    // All 4 launchButtonTone variants render exact colors with WCAG contrast & 0 earcut
    const toneExpectations = [
      { tone: undefined, fill: ARMORY_SHOWCASE_COLORS.launchFill, trim: ARMORY_SHOWCASE_COLORS.launchTrim, text: 0x0b0e14, minTextContrast: 4.5 },
      { tone: 'amber' as const, fill: ARMORY_SHOWCASE_COLORS.launchFill, trim: ARMORY_SHOWCASE_COLORS.launchTrim, text: 0x0b0e14, minTextContrast: 4.5 },
      { tone: 'emerald' as const, fill: 0x10b981, trim: 0xa7f3d0, text: 0x052e16, minTextContrast: 5.5 },
      { tone: 'muted' as const, fill: 0x1e293b, trim: 0x64748b, text: 0xcbd5e1, minTextContrast: 9.0 },
      { tone: 'danger' as const, fill: 0xf87171, trim: 0xfecaca, text: 0x0b0e14, minTextContrast: 4.5 },
    ];
    for (const tc of toneExpectations) {
      const recTone = createStrictRecorder();
      drawTurretShowcaseModal(recTone.g, state, {
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
        launchButtonTone: tc.tone,
      });
      expect(recTone.getForbiddenTotal()).toBe(0);
      expect(recTone.getNonFiniteArgs()).toBe(0);
      expect(recTone.getInvalidStyleArgs()).toBe(0);
      const launchBg = recTone.rects.find(
        (r) =>
          r.x === SHOWCASE_LAUNCH_BTN.x &&
          r.y === SHOWCASE_LAUNCH_BTN.y &&
          r.w === SHOWCASE_LAUNCH_BTN.w &&
          r.h === SHOWCASE_LAUNCH_BTN.h,
      );
      const launchTrim = recTone.rects.find(
        (r) =>
          r.x === SHOWCASE_LAUNCH_BTN.x &&
          r.y === SHOWCASE_LAUNCH_BTN.y &&
          r.w === SHOWCASE_LAUNCH_BTN.w &&
          r.h === 2,
      );
      expect(launchBg?.color).toBe(tc.fill);
      expect(launchTrim?.color).toBe(tc.trim);
      expect(
        blendedContrast(launchTrim!.color, launchTrim!.alpha, ARMORY_SHOWCASE_COLORS.modalChassis),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        wcagContrast(tc.text, blendOverBg(launchBg!.color, launchBg!.alpha, ARMORY_SHOWCASE_COLORS.modalChassis)),
      ).toBeGreaterThanOrEqual(tc.minTextContrast);
    }
  });

  it('Wave-22A: renders 6-turret Showcase roster progress strip inside SHOWCASE_ROSTER_STRIP_RECT with exact WCAG colors, 0 earcut, 0 strobe, and safe sanitization', () => {
    // 1. Frozen geometry, centering at x=270, and strict clearances above & below
    expect(Object.isFrozen(SHOWCASE_ROSTER_STRIP_RECT)).toBe(true);
    expect(SHOWCASE_ROSTER_STRIP_RECT).toEqual({ x: 166, y: 749, w: 208, h: 6 });
    expect(SHOWCASE_ROSTER_STRIP_RECT.x + SHOWCASE_ROSTER_STRIP_RECT.w * 0.5).toBe(270);
    expect(rectContains(SHOWCASE_MODAL_RECT, SHOWCASE_ROSTER_STRIP_RECT)).toBe(true);
    expect(rectsOverlap(SHOWCASE_ROSTER_STRIP_RECT, SHOWCASE_STAT_BAR_AREA)).toBe(false);
    expect(rectsOverlap(SHOWCASE_ROSTER_STRIP_RECT, SHOWCASE_LAUNCH_BTN)).toBe(false);
    expect(rectsOverlap(SHOWCASE_ROSTER_STRIP_RECT, SHOWCASE_CLOSE_BTN)).toBe(false);
    expect(SHOWCASE_ROSTER_STRIP_RECT.y - (SHOWCASE_STAT_BAR_AREA.y + SHOWCASE_STAT_BAR_AREA.h)).toBe(5);
    expect(759 - (SHOWCASE_ROSTER_STRIP_RECT.y + SHOWCASE_ROSTER_STRIP_RECT.h)).toBe(4);
    expect(SHOWCASE_LAUNCH_BTN.y - (SHOWCASE_ROSTER_STRIP_RECT.y + SHOWCASE_ROSTER_STRIP_RECT.h)).toBe(11);

    const ctrl = new TurretShowcaseController();
    ctrl.open('ridgebreaker', 'preview');
    const previewState = ctrl.getRenderState();
    const unlockState: TurretShowcaseRenderState = { ...previewState, mode: 'unlock' };

    const getStripPips = (rects: readonly RecordedRect[]): RecordedRect[] =>
      rects.filter(
        (r) =>
          r.y >= SHOWCASE_ROSTER_STRIP_RECT.y &&
          r.y + r.h <= SHOWCASE_ROSTER_STRIP_RECT.y + SHOWCASE_ROSTER_STRIP_RECT.h &&
          r.x >= SHOWCASE_ROSTER_STRIP_RECT.x &&
          r.x + r.w <= SHOWCASE_ROSTER_STRIP_RECT.x + SHOWCASE_ROSTER_STRIP_RECT.w,
      );

    // 2. Backwards compatibility: omitted activeTurretIndex emits 0 strip pips
    const recOmitted = createStrictRecorder();
    drawTurretShowcaseModal(recOmitted.g, previewState, {
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
    });
    expect(getStripPips(recOmitted.rects)).toHaveLength(0);

    // 3. All 6 pips: active unlocked preview (idx=1, cyan), inactive equipped (idx=0, emerald),
    //    inactive other unlocked (idx=2, sky), inactive affordable locked (idx=3, amber),
    //    inactive unaffordable locked (idx=4,5, slate)
    const recFull = createStrictRecorder();
    drawTurretShowcaseModal(recFull.g, previewState, {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 320,
      activeTurretIndex: 1,
      turretCount: 6,
      equippedTurretIndex: 0,
      unlockedTurretMask: (1 << 0) | (1 << 1) | (1 << 2),
      affordableTurretMask: 1 << 3,
    });
    expect(recFull.getForbiddenTotal()).toBe(0);
    expect(recFull.getNonFiniteArgs()).toBe(0);
    expect(recFull.getInvalidStyleArgs()).toBe(0);
    // Pure fillRect only: exact same triangle count as omitted baseline
    expect(recFull.tris.length).toBe(recOmitted.tris.length);

    const pips = getStripPips(recFull.rects);
    expect(pips).toHaveLength(6);
    const expectedFullColors = [0x4ade80, 0x7dd3fc, 0x38bdf8, 0xf59e0b, 0x64748b, 0x64748b];
    const chassis = ARMORY_SHOWCASE_COLORS.modalChassis;
    for (let i = 0; i < 6; i += 1) {
      const p = pips[i]!;
      expect(p.x).toBe(166 + i * 36);
      expect(p.w).toBe(28);
      expect(p.y).toBe(i === 1 ? 749 : 750);
      expect(p.h).toBe(i === 1 ? 6 : 4);
      expect(p.alpha).toBe(1);
      expect(p.color).toBe(expectedFullColors[i]);
      expect(rectContains(SHOWCASE_ROSTER_STRIP_RECT, p)).toBe(true);
    }

    // Strict Painters order: after stat bars and before LAUNCH / CLOSE buttons
    const lastStatCell = getShowcaseStatBarRect(3);
    const lastStatRect = recFull.rects.find(
      (r) => r.x === lastStatCell.x && r.y === lastStatCell.y && r.w === lastStatCell.w && r.h === lastStatCell.h,
    )!;
    const launchRect = recFull.rects.find(
      (r) => r.x === SHOWCASE_LAUNCH_BTN.x && r.y === SHOWCASE_LAUNCH_BTN.y && r.w === SHOWCASE_LAUNCH_BTN.w && r.h === SHOWCASE_LAUNCH_BTN.h,
    )!;
    expect(pips[0]!.order).toBeGreaterThan(lastStatRect.order);
    expect(pips[5]!.order).toBeLessThan(launchRect.order);

    // 4. All active pip color variants + WCAG contrast checks vs #11151d modal chassis
    const activeCases = [
      {
        label: 'active equipped',
        state: previewState,
        opts: { activeTurretIndex: 0, turretCount: 6, equippedTurretIndex: 0, unlockedTurretMask: 1 << 0, affordableTurretMask: 0 },
        expectedColor: 0xfbbf24,
        minContrast: 8.0,
      },
      {
        label: 'active unlock mode',
        state: unlockState,
        opts: { activeTurretIndex: 2, turretCount: 6, equippedTurretIndex: 0, unlockedTurretMask: (1 << 0) | (1 << 2), affordableTurretMask: 0 },
        expectedColor: 0xfbbf24,
        minContrast: 8.0,
      },
      {
        label: 'active affordable locked preview',
        state: previewState,
        opts: { activeTurretIndex: 3, turretCount: 6, equippedTurretIndex: 0, unlockedTurretMask: 1 << 0, affordableTurretMask: 1 << 3 },
        expectedColor: 0xfbbf24,
        minContrast: 8.0,
      },
      {
        label: 'active unlocked preview (not equipped)',
        state: previewState,
        opts: { activeTurretIndex: 1, turretCount: 6, equippedTurretIndex: 0, unlockedTurretMask: (1 << 0) | (1 << 1), affordableTurretMask: 0 },
        expectedColor: 0x7dd3fc,
        minContrast: 8.0,
      },
      {
        label: 'active locked unaffordable preview',
        state: previewState,
        opts: { activeTurretIndex: 4, turretCount: 6, equippedTurretIndex: 0, unlockedTurretMask: 1 << 0, affordableTurretMask: 0 },
        expectedColor: 0xe2e8f0,
        minContrast: 8.0,
      },
    ];
    for (const tc of activeCases) {
      const rec = createStrictRecorder();
      drawTurretShowcaseModal(rec.g, tc.state, {
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
        ...tc.opts,
      });
      const ps = getStripPips(rec.rects);
      expect(ps, tc.label).toHaveLength(6);
      const activePip = ps[tc.opts.activeTurretIndex]!;
      expect(activePip.h, tc.label).toBe(6);
      expect(activePip.y, tc.label).toBe(749);
      expect(activePip.color, tc.label).toBe(tc.expectedColor);
      expect(blendedContrast(activePip.color, activePip.alpha, chassis), tc.label).toBeGreaterThanOrEqual(tc.minContrast);
    }

    // Inactive pip WCAG contrast thresholds vs #11151d modal chassis
    expect(wcagContrast(0x4ade80, chassis)).toBeGreaterThanOrEqual(9.0);
    expect(wcagContrast(0x38bdf8, chassis)).toBeGreaterThanOrEqual(7.5);
    expect(wcagContrast(0xf59e0b, chassis)).toBeGreaterThanOrEqual(8.0);
    expect(wcagContrast(0x64748b, chassis)).toBeGreaterThanOrEqual(3.7);

    // 5. Zero-strobe steadiness across flash modes and timestamps
    const recFlashOff = createStrictRecorder();
    const recFlash50 = createStrictRecorder();
    const recFlash100Later = createStrictRecorder();
    const commonRoster = {
      activeTurretIndex: 1,
      turretCount: 6,
      equippedTurretIndex: 0,
      unlockedTurretMask: (1 << 0) | (1 << 1),
      affordableTurretMask: 1 << 2,
    };
    drawTurretShowcaseModal(recFlashOff.g, previewState, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0, ...commonRoster });
    drawTurretShowcaseModal(recFlash50.g, previewState, { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 250, ...commonRoster });
    drawTurretShowcaseModal(recFlash100Later.g, previewState, { flashEnabled: true, flashIntensity: 1, visualTimeMs: 777, ...commonRoster });
    const stripWithoutOrder = (rs: readonly RecordedRect[]) =>
      getStripPips(rs).map(({ x, y, w, h, color, alpha }) => ({ x, y, w, h, color, alpha }));
    expect(stripWithoutOrder(recFlash50.rects)).toEqual(stripWithoutOrder(recFlashOff.rects));
    expect(stripWithoutOrder(recFlash100Later.rects)).toEqual(stripWithoutOrder(recFlashOff.rects));

    // 6. Sanitization of non-finite / negative / out-of-range indices & turretCount clamping to [1, 6]
    for (const badActive of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 6, 99]) {
      const recBad = createStrictRecorder();
      drawTurretShowcaseModal(recBad.g, previewState, {
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
        activeTurretIndex: badActive,
        turretCount: 6,
        equippedTurretIndex: Number.NaN,
        unlockedTurretMask: -1,
        affordableTurretMask: Number.POSITIVE_INFINITY,
      });
      expect(recBad.getNonFiniteArgs()).toBe(0);
      expect(recBad.getInvalidStyleArgs()).toBe(0);
      expect(getStripPips(recBad.rects), `badActive=${badActive}`).toHaveLength(0);
    }

    // turretCount clamps cleanly to [1, 6] and remains centered inside SHOWCASE_ROSTER_STRIP_RECT
    for (const [rawCount, expectedCount] of [
      [0, 1],
      [-4, 1],
      [1, 1],
      [3, 3],
      [6, 6],
      [99, 6],
    ] as const) {
      const recCount = createStrictRecorder();
      drawTurretShowcaseModal(recCount.g, previewState, {
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
        activeTurretIndex: 0,
        turretCount: rawCount,
        equippedTurretIndex: -5,
        unlockedTurretMask: Number.NaN,
        affordableTurretMask: -99,
      });
      expect(recCount.getNonFiniteArgs()).toBe(0);
      expect(recCount.getInvalidStyleArgs()).toBe(0);
      const countPips = getStripPips(recCount.rects);
      expect(countPips, `rawCount=${rawCount}`).toHaveLength(expectedCount);
      for (const p of countPips) {
        expect(rectContains(SHOWCASE_ROSTER_STRIP_RECT, p)).toBe(true);
      }
      const leftEdge = countPips[0]!.x;
      const rightEdge = countPips[countPips.length - 1]!.x + countPips[countPips.length - 1]!.w;
      expect((leftEdge + rightEdge) * 0.5).toBe(270);
    }
  });

  it('Wave-26A: renders 2 flanking zero-earcut carousel chevrons around SHOWCASE_ROSTER_STRIP_RECT strictly in touch mode (count > 1) with exact y=749..755 bounds, WCAG >= 5.6:1, zero strobe, and 0 chevrons on desktop', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ridgebreaker', 'preview');
    const previewState = ctrl.getRenderState();
    const unlockState: TurretShowcaseRenderState = { ...previewState, mode: 'unlock' };

    const getStripBandTris = (tris: readonly RecordedTri[]): RecordedTri[] =>
      tris
        .filter((t) => {
          const minY = Math.min(t.y0, t.y1, t.y2);
          const maxY = Math.max(t.y0, t.y1, t.y2);
          return minY >= 740 && maxY <= 765;
        })
        .sort((a, b) => Math.min(a.x0, a.x1, a.x2) - Math.min(b.x0, b.x1, b.x2));

    const triVerticesSorted = (t: RecordedTri): Array<[number, number]> =>
      (
        [
          [t.x0, t.y0],
          [t.x1, t.y1],
          [t.x2, t.y2],
        ] as Array<[number, number]>
      ).sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));

    const baseOpts = {
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
      activeTurretIndex: 1,
      turretCount: 6,
      equippedTurretIndex: 0,
      unlockedTurretMask: (1 << 0) | (1 << 1),
      affordableTurretMask: 1 << 2,
    };

    // 1. Desktop (omitted & explicit isTouchMode: false) draws 0 chevrons around strip
    const recOmitted = createStrictRecorder();
    drawTurretShowcaseModal(recOmitted.g, previewState, baseOpts);
    expect(recOmitted.getForbiddenTotal()).toBe(0);
    expect(getStripBandTris(recOmitted.tris)).toHaveLength(0);

    const recDesktop = createStrictRecorder();
    drawTurretShowcaseModal(recDesktop.g, previewState, { ...baseOpts, isTouchMode: false });
    expect(recDesktop.getForbiddenTotal()).toBe(0);
    expect(getStripBandTris(recDesktop.tris)).toHaveLength(0);
    expect(recDesktop.tris.length).toBe(recOmitted.tris.length);

    // 2. Touch mode (isTouchMode: true, count=6) draws exact 2 fillTriangle chevrons (preview & unlock modes)
    for (const st of [previewState, unlockState]) {
      const recTouch = createStrictRecorder();
      drawTurretShowcaseModal(recTouch.g, st, { ...baseOpts, isTouchMode: true });
      expect(recTouch.getForbiddenTotal()).toBe(0);
      expect(recTouch.getNonFiniteArgs()).toBe(0);
      expect(recTouch.getInvalidStyleArgs()).toBe(0);
      expect(recTouch.tris.length).toBe(recDesktop.tris.length + 2);

      const chevrons = getStripBandTris(recTouch.tris);
      expect(chevrons).toHaveLength(2);

      const [left, right] = chevrons;
      // startX = 166, totalW = 208, endX = 374, cy = 752, y = 749..755
      expect(triVerticesSorted(left!)).toEqual([
        [152, 752],
        [157, 749],
        [157, 755],
      ]);
      expect(triVerticesSorted(right!)).toEqual([
        [383, 749],
        [383, 755],
        [388, 752],
      ]);

      for (const ch of chevrons) {
        const minX = Math.min(ch.x0, ch.x1, ch.x2);
        const maxX = Math.max(ch.x0, ch.x1, ch.x2);
        const minY = Math.min(ch.y0, ch.y1, ch.y2);
        const maxY = Math.max(ch.y0, ch.y1, ch.y2);
        expect(minY).toBe(SHOWCASE_ROSTER_STRIP_RECT.y);
        expect(maxY).toBe(SHOWCASE_ROSTER_STRIP_RECT.y + SHOWCASE_ROSTER_STRIP_RECT.h);
        expect(minY - (SHOWCASE_STAT_BAR_AREA.y + SHOWCASE_STAT_BAR_AREA.h)).toBe(5);
        expect(759 - maxY).toBe(4);
        expect(minX).toBeGreaterThan(SHOWCASE_MODAL_RECT.x);
        expect(maxX).toBeLessThan(SHOWCASE_MODAL_RECT.x + SHOWCASE_MODAL_RECT.w);
        expect(ch.color).toBe(0x94a3b8);
        expect(ch.alpha).toBeCloseTo(0.9, 6);
        expect(blendedContrast(ch.color, ch.alpha, ARMORY_SHOWCASE_COLORS.modalChassis)).toBeGreaterThanOrEqual(5.6);
        expect(blendedContrast(ch.color, ch.alpha, 0x101722)).toBeGreaterThanOrEqual(5.6);
      }
      // Clear outer pip edges by 9px on both sides
      expect(Math.max(left!.x0, left!.x1, left!.x2)).toBe(SHOWCASE_ROSTER_STRIP_RECT.x - 9);
      expect(Math.min(right!.x0, right!.x1, right!.x2)).toBe(
        SHOWCASE_ROSTER_STRIP_RECT.x + SHOWCASE_ROSTER_STRIP_RECT.w + 9,
      );
    }

    // 3. Smaller count > 1 (count=3) tracks centered startX=220..320 cleanly
    const rec3 = createStrictRecorder();
    drawTurretShowcaseModal(rec3.g, previewState, {
      ...baseOpts,
      activeTurretIndex: 0,
      turretCount: 3,
      isTouchMode: true,
    });
    const chev3 = getStripBandTris(rec3.tris);
    expect(chev3).toHaveLength(2);
    expect(triVerticesSorted(chev3[0]!)).toEqual([
      [206, 752],
      [211, 749],
      [211, 755],
    ]);
    expect(triVerticesSorted(chev3[1]!)).toEqual([
      [329, 749],
      [329, 755],
      [334, 752],
    ]);

    // 4. Single-turret / clamped count === 1 emits 0 chevrons even in touch mode
    for (const singleCount of [1, 0, -3, Number.NaN]) {
      const recSingle = createStrictRecorder();
      drawTurretShowcaseModal(recSingle.g, previewState, {
        ...baseOpts,
        activeTurretIndex: 0,
        turretCount: singleCount,
        isTouchMode: true,
      });
      expect(recSingle.getNonFiniteArgs()).toBe(0);
      expect(getStripBandTris(recSingle.tris), `turretCount=${singleCount}`).toHaveLength(0);
    }

    // 5. Missing/out-of-range activeTurretIndex emits 0 chevrons even in touch mode
    for (const badActive of [undefined, -1, 6, Number.NaN]) {
      const recNoActive = createStrictRecorder();
      drawTurretShowcaseModal(recNoActive.g, previewState, {
        ...baseOpts,
        activeTurretIndex: badActive,
        isTouchMode: true,
      });
      expect(getStripBandTris(recNoActive.tris), `activeTurretIndex=${badActive}`).toHaveLength(0);
    }

    // 6. Zero-strobe steadiness across flash intensities and timestamps
    const recF0 = createStrictRecorder();
    const recF50 = createStrictRecorder();
    const recF100 = createStrictRecorder();
    drawTurretShowcaseModal(recF0.g, previewState, { ...baseOpts, isTouchMode: true, flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 });
    drawTurretShowcaseModal(recF50.g, previewState, { ...baseOpts, isTouchMode: true, flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 310 });
    drawTurretShowcaseModal(recF100.g, previewState, { ...baseOpts, isTouchMode: true, flashEnabled: true, flashIntensity: 1, visualTimeMs: 912 });
    const stripTriSignature = (tris: readonly RecordedTri[]) =>
      getStripBandTris(tris).map(({ x0, y0, x1, y1, x2, y2, color, alpha }) => ({ x0, y0, x1, y1, x2, y2, color, alpha }));
    expect(stripTriSignature(recF50.tris)).toEqual(stripTriSignature(recF0.tris));
    expect(stripTriSignature(recF100.tris)).toEqual(stripTriSignature(recF0.tris));
  });

  it('Wave-26B: renders monotonic zero-earcut cyan switchPulseDir/switchPulseRatio highlights on touch chevrons (>= 8:1 WCAG) and top switcher buttons across touch & desktop', () => {
    expect(SHOWCASE_SWITCH_PULSE_DURATION_MS).toBe(220);
    expect(ARMORY_SHOWCASE_COLORS.switchPulseCyan).toBe(0x38bdf8);
    expect(wcagContrast(0x38bdf8, ARMORY_SHOWCASE_COLORS.modalChassis)).toBeGreaterThanOrEqual(8.0);

    const ctrl = new TurretShowcaseController();
    ctrl.open('ridgebreaker', 'preview');
    const state = ctrl.getRenderState();

    const baseOpts = {
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
      activeTurretIndex: 1,
      turretCount: 6,
      equippedTurretIndex: 0,
      unlockedTurretMask: (1 << 0) | (1 << 1),
      affordableTurretMask: 1 << 2,
    };

    const getCyanChevronTris = (tris: readonly RecordedTri[]): RecordedTri[] =>
      tris.filter((t) => {
        const minY = Math.min(t.y0, t.y1, t.y2);
        const maxY = Math.max(t.y0, t.y1, t.y2);
        return minY >= 740 && maxY <= 765 && t.color === 0x38bdf8;
      });

    const getCyanSwitcherTopEdge = (rects: readonly RecordedRect[], btn: Rect): RecordedRect[] =>
      rects.filter(
        (r) => r.x === btn.x && r.y === btn.y && r.w === btn.w && r.h === 2 && r.color === 0x38bdf8,
      );

    const getCyanSwitcherBorderRects = (rects: readonly RecordedRect[], btn: Rect): RecordedRect[] =>
      rects.filter(
        (r) =>
          r.color === 0x38bdf8 &&
          r.x >= btn.x &&
          r.y >= btn.y &&
          r.x + r.w <= btn.x + btn.w &&
          r.y + r.h <= btn.y + btn.h &&
          (r.h === 2 || r.w === 2),
      );

    // 1. Backwards-compatible inactive & degenerate inputs produce byte-for-byte baseline output
    const recBaseTouch = createStrictRecorder();
    drawTurretShowcaseModal(recBaseTouch.g, state, { ...baseOpts, isTouchMode: true });
    for (const bad of [
      { switchPulseDir: 0 as const, switchPulseRatio: 1 },
      { switchPulseDir: 1 as const, switchPulseRatio: 0 },
      { switchPulseDir: -1 as const, switchPulseRatio: -0.5 },
      { switchPulseDir: 1 as const, switchPulseRatio: Number.NaN },
      { switchPulseDir: -1 as const, switchPulseRatio: Number.POSITIVE_INFINITY },
      { switchPulseDir: 1 as const, switchPulseRatio: undefined },
      { switchPulseDir: 2 as unknown as -1 | 0 | 1, switchPulseRatio: 1 },
    ]) {
      const rec = createStrictRecorder();
      drawTurretShowcaseModal(rec.g, state, { ...baseOpts, isTouchMode: true, ...bad });
      expect(rec.getForbiddenTotal()).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);
      expect(rec.rects).toEqual(recBaseTouch.rects);
      expect(rec.tris).toEqual(recBaseTouch.tris);
    }

    // 2. Touch mode direction -1 highlights ONLY left chevron & SHOWCASE_PREV_BTN; +1 highlights ONLY right chevron & SHOWCASE_NEXT_BTN
    for (const dir of [-1, 1] as const) {
      const rec = createStrictRecorder();
      drawTurretShowcaseModal(rec.g, state, {
        ...baseOpts,
        isTouchMode: true,
        switchPulseDir: dir,
        switchPulseRatio: 1,
      });
      expect(rec.getForbiddenTotal()).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);

      const activeBtn = dir === -1 ? SHOWCASE_PREV_BTN : SHOWCASE_NEXT_BTN;
      const idleBtn = dir === -1 ? SHOWCASE_NEXT_BTN : SHOWCASE_PREV_BTN;
      expect(getCyanSwitcherBorderRects(rec.rects, activeBtn)).toHaveLength(4);
      expect(getCyanSwitcherBorderRects(rec.rects, idleBtn)).toHaveLength(0);
      const topEdge = getCyanSwitcherTopEdge(rec.rects, activeBtn)[0]!;
      expect(topEdge.alpha).toBeCloseTo(0.9, 6);

      const cyanTris = getCyanChevronTris(rec.tris);
      expect(cyanTris).toHaveLength(1);
      expect(cyanTris[0]!.alpha).toBeCloseTo(1, 6);
      expect(blendedContrast(cyanTris[0]!.color, cyanTris[0]!.alpha, ARMORY_SHOWCASE_COLORS.modalChassis)).toBeGreaterThanOrEqual(8.0);
      if (dir === -1) {
        expect(Math.min(cyanTris[0]!.x0, cyanTris[0]!.x1, cyanTris[0]!.x2)).toBe(152);
        expect(Math.max(cyanTris[0]!.x0, cyanTris[0]!.x1, cyanTris[0]!.x2)).toBe(157);
      } else {
        expect(Math.min(cyanTris[0]!.x0, cyanTris[0]!.x1, cyanTris[0]!.x2)).toBe(383);
        expect(Math.max(cyanTris[0]!.x0, cyanTris[0]!.x1, cyanTris[0]!.x2)).toBe(388);
      }
      expect(rec.tris.length).toBe(recBaseTouch.tris.length + 1);
      expect(rec.rects.length).toBe(recBaseTouch.rects.length + 4);
    }

    // 3. Desktop mode draws 0 roster chevrons, but STILL highlights the matching top switcher button
    const recDesktopNext = createStrictRecorder();
    drawTurretShowcaseModal(recDesktopNext.g, state, {
      ...baseOpts,
      isTouchMode: false,
      switchPulseDir: 1,
      switchPulseRatio: 0.75,
    });
    expect(getCyanChevronTris(recDesktopNext.tris)).toHaveLength(0);
    expect(getCyanSwitcherBorderRects(recDesktopNext.rects, SHOWCASE_NEXT_BTN)).toHaveLength(4);
    expect(getCyanSwitcherTopEdge(recDesktopNext.rects, SHOWCASE_NEXT_BTN)[0]!.alpha).toBeCloseTo(0.9 * 0.75, 6);
    expect(getCyanSwitcherBorderRects(recDesktopNext.rects, SHOWCASE_PREV_BTN)).toHaveLength(0);

    // 4. showTurretSwitchers=false suppresses switcher rim; turretCount=1 suppresses chevron overlay
    const recNoSwitchers = createStrictRecorder();
    drawTurretShowcaseModal(recNoSwitchers.g, state, {
      ...baseOpts,
      isTouchMode: true,
      showTurretSwitchers: false,
      switchPulseDir: -1,
      switchPulseRatio: 1,
    });
    expect(getCyanSwitcherBorderRects(recNoSwitchers.rects, SHOWCASE_PREV_BTN)).toHaveLength(0);
    expect(getCyanChevronTris(recNoSwitchers.tris)).toHaveLength(1);

    const recSingle = createStrictRecorder();
    drawTurretShowcaseModal(recSingle.g, state, {
      ...baseOpts,
      activeTurretIndex: 0,
      turretCount: 1,
      isTouchMode: true,
      switchPulseDir: 1,
      switchPulseRatio: 1,
    });
    expect(getCyanChevronTris(recSingle.tris)).toHaveLength(0);

    // 5. Monotonic clamping (0.25 < 0.5 < 1.0, > 1 clamps to 1.0) & zero time oscillation
    const recQ = createStrictRecorder();
    const recH = createStrictRecorder();
    const recF = createStrictRecorder();
    const recOver = createStrictRecorder();
    const recLater = createStrictRecorder();
    drawTurretShowcaseModal(recQ.g, state, { ...baseOpts, isTouchMode: true, switchPulseDir: 1, switchPulseRatio: 0.25 });
    drawTurretShowcaseModal(recH.g, state, { ...baseOpts, isTouchMode: true, switchPulseDir: 1, switchPulseRatio: 0.5 });
    drawTurretShowcaseModal(recF.g, state, { ...baseOpts, isTouchMode: true, switchPulseDir: 1, switchPulseRatio: 1 });
    drawTurretShowcaseModal(recOver.g, state, { ...baseOpts, isTouchMode: true, switchPulseDir: 1, switchPulseRatio: 2.5 });
    drawTurretShowcaseModal(recLater.g, state, { ...baseOpts, isTouchMode: true, switchPulseDir: 1, switchPulseRatio: 0.5, visualTimeMs: 917 });
    expect(getCyanChevronTris(recQ.tris)[0]!.alpha).toBeLessThan(getCyanChevronTris(recH.tris)[0]!.alpha);
    expect(getCyanChevronTris(recH.tris)[0]!.alpha).toBeLessThan(getCyanChevronTris(recF.tris)[0]!.alpha);
    expect(getCyanSwitcherTopEdge(recQ.rects, SHOWCASE_NEXT_BTN)[0]!.alpha).toBeLessThan(
      getCyanSwitcherTopEdge(recH.rects, SHOWCASE_NEXT_BTN)[0]!.alpha,
    );
    expect(getCyanSwitcherTopEdge(recH.rects, SHOWCASE_NEXT_BTN)[0]!.alpha).toBeLessThan(
      getCyanSwitcherTopEdge(recF.rects, SHOWCASE_NEXT_BTN)[0]!.alpha,
    );
    expect(recOver.rects).toEqual(recF.rects);
    expect(recOver.tris).toEqual(recF.tris);
    expect(getCyanChevronTris(recLater.tris)).toEqual(getCyanChevronTris(recH.tris));
    expect(getCyanSwitcherBorderRects(recLater.rects, SHOWCASE_NEXT_BTN)).toEqual(
      getCyanSwitcherBorderRects(recH.rects, SHOWCASE_NEXT_BTN),
    );
  });
});

// ---------------------------------------------------------------------------
// 5. Edge Cases & Pure Module Isolation
// ---------------------------------------------------------------------------

describe('Robustness edge cases and pure module isolation', () => {
  it('handles degenerate inputs cleanly with 0 non-finite coordinates and no throws', () => {
    const rec = createStrictRecorder();

    // Degenerate drawRectBorderFast calls (including invalid out-of-range colors)
    drawRectBorderFast(rec.g, NaN, 0, 50, 20, 2, 0xffffff, 1);
    drawRectBorderFast(rec.g, 0, 0, 0, 20, 2, 0xffffff, 1);
    drawRectBorderFast(rec.g, 0, 0, 10, -5, 2, 0xffffff, 1);
    drawRectBorderFast(rec.g, 0, 0, 10, 10, 0, 0xffffff, 1);
    drawRectBorderFast(rec.g, 0, 0, 10, 10, 2, 0xffffff, 0);
    drawRectBorderFast(rec.g, 0, 0, 10, 10, 2, -1, 1);
    drawRectBorderFast(rec.g, 0, 0, 10, 10, 2, 0x1000000, 1);
    expect(rec.getTotalCalls()).toBe(0);

    // Oversized border thickness clamps safely without inverting inner rect; float and -0 colors normalize cleanly
    drawRectBorderFast(rec.g, 10, 20, 6, 4, 10, 0xf59e0b + 0.7, 2);
    drawRectBorderFast(rec.g, 10, 20, 12, 12, 2, -0, 1);
    expect(rec.getNonFiniteArgs()).toBe(0);
    expect(rec.getInvalidStyleArgs()).toBe(0);
    for (const r of rec.rects) {
      expect(r.w).toBeGreaterThan(0);
      expect(r.h).toBeGreaterThan(0);
      expect(r.alpha).toBeLessThanOrEqual(1);
      expect(Object.is(r.color, -0)).toBe(false);
    }

    // Settlement no-op when both flags false
    const recEmpty = createStrictRecorder();
    drawSettlementMilestoneExtras(recEmpty.g, {
      hasNewBest: false,
      hasAffordableUnlock: false,
      unlockProgressRatio: NaN,
      showMilestoneBar: false,
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: NaN,
    });
    expect(recEmpty.getTotalCalls()).toBe(0);
  });

  it('[R33-D3 / BUG-2] scales all drawSettlementMilestoneExtras fills and borders by fadeAlpha and draws 0 rects when fadeAlpha <= 0.001', () => {
    const baseAffordable = {
      hasNewBest: true,
      hasAffordableUnlock: true,
      unlockProgressRatio: 1,
      showMilestoneBar: true,
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 180,
    };
    const baseBuilding = {
      hasNewBest: true,
      hasAffordableUnlock: false,
      unlockProgressRatio: 0.65,
      showMilestoneBar: true,
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
    };

    // Omitted fadeAlpha and fadeAlpha=1 produce identical rects
    const recDefault = createStrictRecorder();
    drawSettlementMilestoneExtras(recDefault.g, baseAffordable);
    const recOne = createStrictRecorder();
    drawSettlementMilestoneExtras(recOne.g, { ...baseAffordable, fadeAlpha: 1 });
    expect(recOne.rects).toEqual(recDefault.rects);

    // fadeAlpha <= 0.001 or negative draws 0 rects cleanly
    for (const silentAlpha of [0, -0, -0.5, 0.0005, 0.001]) {
      const recSilent = createStrictRecorder();
      drawSettlementMilestoneExtras(recSilent.g, { ...baseAffordable, fadeAlpha: silentAlpha });
      expect(recSilent.getTotalCalls(), `fadeAlpha=${silentAlpha}`).toBe(0);
    }

    // Non-finite fadeAlpha falls back to 1; oversized > 1 clamps cleanly to 1
    for (const fallbackAlpha of [Number.NaN, Number.POSITIVE_INFINITY, 2.5]) {
      const recFallback = createStrictRecorder();
      drawSettlementMilestoneExtras(recFallback.g, { ...baseAffordable, fadeAlpha: fallbackAlpha });
      expect(recFallback.rects).toEqual(recDefault.rects);
      expect(recFallback.getNonFiniteArgs()).toBe(0);
      expect(recFallback.getInvalidStyleArgs()).toBe(0);
    }

    // Partial fadeAlpha (0.20 and 0.35) multiplies EVERY emitted rect alpha proportionally (both affordable & building)
    for (const [label, base] of [
      ['affordable', baseAffordable],
      ['building', baseBuilding],
    ] as const) {
      const recFull = createStrictRecorder();
      drawSettlementMilestoneExtras(recFull.g, { ...base, fadeAlpha: 1 });
      expect(recFull.rects.length).toBeGreaterThanOrEqual(8);

      for (const fadeAlpha of [0.2, 0.35]) {
        const recFade = createStrictRecorder();
        drawSettlementMilestoneExtras(recFade.g, { ...base, fadeAlpha });
        expect(recFade.getForbiddenTotal()).toBe(0);
        expect(recFade.getNonFiniteArgs()).toBe(0);
        expect(recFade.getInvalidStyleArgs()).toBe(0);
        expect(recFade.rects.length, `${label} @ fadeAlpha=${fadeAlpha}: same rect count`).toBe(
          recFull.rects.length,
        );
        for (let i = 0; i < recFull.rects.length; i += 1) {
          expect(recFade.rects[i]!.color).toBe(recFull.rects[i]!.color);
          expect(
            recFade.rects[i]!.alpha,
            `${label} rect[${i}] @ fadeAlpha=${fadeAlpha}`,
          ).toBeCloseTo(recFull.rects[i]!.alpha * fadeAlpha, 6);
        }
      }
    }
  });

  it('handles malformed showcase geometry safely without NaN or out-of-lane bleed', () => {
    // Malformed showcase render state: NaN alive dummy, oversized dummy (r=250), edge-hugging dummy,
    // NaN burnZone/projectile, active-alpha NaN ring & negative-size spark, oversized ring, out-of-lane spark, bad colors
    const recMalformed = createStrictRecorder();
    const malformedState: TurretShowcaseRenderState = {
      open: true,
      mode: 'preview',
      turretDef: TURRET_BY_ID.ashrain,
      aimAngle: NaN,
      recoilPx: Infinity,
      heatRatio: -3,
      muzzleFlashAlpha: NaN,
      elapsedMs: NaN,
      dummies: [
        { id: 1, x: SHOWCASE_LANE_RECT.x + 2, y: SHOWCASE_LANE_RECT.y + 4, radius: 14, hpRatio: 1.5, shieldRatio: 0.8, flashAlpha: 0.5, alive: true, armored: true },
        { id: 2, x: NaN, y: NaN, radius: -5, hpRatio: 1, shieldRatio: 0.5, flashAlpha: 0.8, alive: true, armored: true },
        { id: 3, x: 270, y: 340, radius: 250, hpRatio: 1, shieldRatio: 0.5, flashAlpha: 0.5, alive: true, armored: true },
      ],
      projectiles: [
        { x: NaN, y: 300, vx: 0, vy: -400, radius: 5, delivery: 'rapid_stream' },
        { x: SHOWCASE_TURRET_X, y: 340, vx: NaN, vy: -400, radius: 5, delivery: 'rapid_stream' },
        { x: SHOWCASE_TURRET_X, y: 340, vx: 0, vy: -400, radius: NaN, delivery: 'pierce_slug' },
        { x: SHOWCASE_TURRET_X, y: 340, vx: 0, vy: -400, radius: 1e308, delivery: 'pierce_slug' },
        { x: 10, y: 10, vx: 0, vy: -400, radius: 6, delivery: 'pierce_slug' },
        {
          x: SHOWCASE_TURRET_X,
          y: 340,
          vx: 0,
          vy: -200,
          radius: 8,
          delivery: 'delayed_mortar',
          targetX: 10,
          targetY: 10,
          blastRadius: 500,
        },
        {
          x: SHOWCASE_TURRET_X,
          y: 340,
          vx: 0,
          vy: -200,
          radius: 8,
          weaponId: 'cinderlob',
          targetX: 1e308,
          targetY: 1e308,
          blastRadius: 1e308,
        },
        {
          x: SHOWCASE_TURRET_X,
          y: 340,
          vx: 0,
          vy: -200,
          radius: 8,
          delivery: 'delayed_mortar',
          targetX: SHOWCASE_LANE_RECT.x + 2,
          targetY: SHOWCASE_LANE_RECT.y + 2,
          blastRadius: 150,
        },
        {
          x: SHOWCASE_LANE_RECT.x + 2,
          y: SHOWCASE_LANE_RECT.y + 2,
          vx: 0,
          vy: -200,
          radius: 64,
          delivery: 'delayed_mortar',
        },
      ],
      burnZones: [
        { x: NaN, y: 300, radius: 50, remainingTicks: 60, maxTicks: 120 },
        { x: SHOWCASE_TURRET_X, y: 340, radius: 50, remainingTicks: NaN, maxTicks: 120 },
        { x: SHOWCASE_TURRET_X, y: 340, radius: 50, remainingTicks: 60, maxTicks: NaN },
        { x: 10, y: 10, radius: 50, remainingTicks: 60, maxTicks: 120 },
        { x: SHOWCASE_TURRET_X, y: 340, radius: 250, remainingTicks: 60, maxTicks: 120 },
      ],
      rings: [
        { x: NaN, y: 300, radius: 20, maxRadius: 40, alpha: 0.9, color: -1, lineWidth: 2 },
        { x: SHOWCASE_LANE_RECT.x + 8, y: SHOWCASE_LANE_RECT.y + 10, radius: 80, maxRadius: 80, alpha: 0.9, color: 0x12345678, lineWidth: 4 },
        { x: SHOWCASE_TURRET_X, y: 350, radius: 16, maxRadius: 20, alpha: 0.9, color: -0, lineWidth: 2 },
      ],
      sparks: [
        { x: NaN, y: 300, vx: 0, vy: 0, size: -5, alpha: 0.9, color: -5 },
        { x: 10, y: 10, vx: 0, vy: 0, size: 6, alpha: 0.9, color: 0xfccf4d },
        { x: SHOWCASE_TURRET_X, y: 320, vx: 0, vy: 0, size: -2, alpha: 0.9, color: 0xfccf4d },
        { x: SHOWCASE_TURRET_X + 20, y: 320, vx: 0, vy: 0, size: 4, alpha: 0.9, color: 123.7 },
      ],
      hitPopups: [],
      statBars: [
        { label: 'A', ratio: NaN, valueText: '0' },
        { label: 'B', ratio: 2, valueText: '1' },
      ],
      deliveryBadgeText: '高速弹幕',
    };
    drawTurretShowcaseModal(recMalformed.g, malformedState, {
      flashEnabled: true,
      flashIntensity: NaN,
      visualTimeMs: Infinity,
    });
    expect(recMalformed.getNonFiniteArgs()).toBe(0);
    expect(recMalformed.getInvalidStyleArgs()).toBe(0);
    expect(recMalformed.getForbiddenTotal()).toBe(0);

    // Verify ALL dummy HP & shield bars AND dark bar frames stayed strictly inside SHOWCASE_LANE_RECT
    const dummyBars = recMalformed.rects.filter(
      (r) => r.color === 0xe2e8f0 || r.color === 0x7dd3fc || r.color === 0x0f131a,
    );
    expect(dummyBars.length).toBeGreaterThanOrEqual(6);
    for (const bar of dummyBars) {
      expect(rectContains(SHOWCASE_LANE_RECT, bar)).toBe(true);
    }
    // Verify EVERY lane triangle (dummies, shield arcs, oversized ring, barrel) stayed strictly inside SHOWCASE_LANE_RECT
    // while header turret switcher chevrons stayed strictly inside SHOWCASE_PREV_BTN / SHOWCASE_NEXT_BTN
    // and ZERO phantom sparks/rings leaked outside SHOWCASE_LANE_RECT or to (0, 300)
    const lLeft = SHOWCASE_LANE_RECT.x;
    const lRight = lLeft + SHOWCASE_LANE_RECT.w;
    const lTop = SHOWCASE_LANE_RECT.y;
    const lBottom = lTop + SHOWCASE_LANE_RECT.h;
    const isTriInBox = (t: RecordedTri, r: Rect): boolean =>
      Math.min(t.x0, t.x1, t.x2) >= r.x - 1e-6 &&
      Math.max(t.x0, t.x1, t.x2) <= r.x + r.w + 1e-6 &&
      Math.min(t.y0, t.y1, t.y2) >= r.y - 1e-6 &&
      Math.max(t.y0, t.y1, t.y2) <= r.y + r.h + 1e-6;
    let switcherChevronCount = 0;
    for (const tri of recMalformed.tris) {
      if (isTriInBox(tri, SHOWCASE_PREV_BTN) || isTriInBox(tri, SHOWCASE_NEXT_BTN)) {
        switcherChevronCount += 1;
        continue;
      }
      expect(Math.min(tri.x0, tri.x1, tri.x2)).toBeGreaterThanOrEqual(lLeft - 1e-6);
      expect(Math.max(tri.x0, tri.x1, tri.x2)).toBeLessThanOrEqual(lRight + 1e-6);
      expect(Math.min(tri.y0, tri.y1, tri.y2)).toBeGreaterThanOrEqual(lTop - 1e-6);
      expect(Math.max(tri.y0, tri.y1, tri.y2)).toBeLessThanOrEqual(lBottom + 1e-6);
    }
    expect(switcherChevronCount).toBe(2);
    const outOfLaneSpark = recMalformed.rects.find((r) => r.x < SHOWCASE_MODAL_RECT.x && r.w < 20);
    expect(outOfLaneSpark).toBeUndefined();
    const negSizeSpark = recMalformed.rects.find(
      (r) => Math.abs(r.x + r.w * 0.5 - SHOWCASE_TURRET_X) < 1 && Math.abs(r.y + r.h * 0.5 - 320) < 1 && r.color === 0xfccf4d,
    );
    expect(negSizeSpark).toBeUndefined();
    for (const tri of recMalformed.tris) {
      expect(Object.is(tri.color, -0)).toBe(false);
    }

    // Prototype-chain delivery key ('toString') with active muzzle flash must not emit NaN triangles
    const recProto = createStrictRecorder();
    const protoDef = {
      ...TURRET_BY_ID.ashrain,
      delivery: 'toString' as unknown as typeof TURRET_BY_ID.ashrain.delivery,
    };
    drawTurretShowcaseModal(
      recProto.g,
      {
        ...malformedState,
        turretDef: protoDef,
        aimAngle: -Math.PI * 0.5,
        recoilPx: 2,
        muzzleFlashAlpha: 0.9,
        dummies: [],
        projectiles: [],
        burnZones: [],
        rings: [],
        sparks: [],
      },
      { flashEnabled: true, flashIntensity: 1, visualTimeMs: 100 },
    );
    expect(recProto.getNonFiniteArgs()).toBe(0);
    expect(recProto.getInvalidStyleArgs()).toBe(0);
    expect(recProto.getForbiddenTotal()).toBe(0);
    expect(recProto.tris.length).toBeGreaterThan(0);
  });

  it('Wave-32B: draws SETTLEMENT_RECAP_PANEL cleanly beneath Settlement card (8px gap, 118px above bottom bar) with 0 earcut, WCAG >= 3.0:1 / >= 4.5:1, and proportional fadeAlpha', () => {
    // 1. Exact panel geometry and vertical clearances against locked Settlement card (y=288..718) and BOTTOM_BAR_TOP_Y (910)
    const SETTLEMENT_CARD_RECT: Rect = { x: 46, y: 288, w: 448, h: 430 };
    const BOTTOM_BAR_TOP_Y = 910;
    expect(SETTLEMENT_RECAP_PANEL).toEqual({ x: 46, y: 726, w: 448, h: 66 });
    expect(Object.isFrozen(SETTLEMENT_RECAP_PANEL)).toBe(true);
    expect(SETTLEMENT_RECAP_PANEL.x).toBe(SETTLEMENT_CARD_RECT.x);
    expect(SETTLEMENT_RECAP_PANEL.w).toBe(SETTLEMENT_CARD_RECT.w);
    expect(SETTLEMENT_RECAP_PANEL.y - (SETTLEMENT_CARD_RECT.y + SETTLEMENT_CARD_RECT.h)).toBe(8);
    expect(BOTTOM_BAR_TOP_Y - (SETTLEMENT_RECAP_PANEL.y + SETTLEMENT_RECAP_PANEL.h)).toBe(118);
    expect(rectsOverlap(SETTLEMENT_CARD_RECT, SETTLEMENT_RECAP_PANEL)).toBe(false);
    // Recap text centers (y=748, y=772) sit comfortably inside y=726..792
    expect(748 - SETTLEMENT_RECAP_PANEL.y).toBeGreaterThanOrEqual(16);
    expect(SETTLEMENT_RECAP_PANEL.y + SETTLEMENT_RECAP_PANEL.h - 772).toBeGreaterThanOrEqual(16);

    const VEIL_BG = 0x07090d;
    const PANEL_BG = 0x141822;
    const toneCases = [
      { tone: 'boss_close' as const, accent: 0xf59e0b, headlineHex: 0xfde68a },
      { tone: 'defeat_cause' as const, accent: 0xf87171, headlineHex: 0xfecaca },
      { tone: 'loadout' as const, accent: 0x64748b, headlineHex: 0xe2e8f0 },
    ];

    for (const tc of toneCases) {
      const recDefault = createStrictRecorder();
      drawSettlementRecapPanel(recDefault.g, tc.tone);

      // 0 earcut, 0 strokePath, 0 triangles, 0 non-finite/invalid style args
      expect(recDefault.getForbiddenTotal(), tc.tone).toBe(0);
      expect(recDefault.forbiddenCalls.strokePath, tc.tone).toBe(0);
      expect(recDefault.forbiddenCalls.fillRoundedRect, tc.tone).toBe(0);
      expect(recDefault.forbiddenCalls.strokeRoundedRect, tc.tone).toBe(0);
      expect(recDefault.forbiddenCalls.fillCircle, tc.tone).toBe(0);
      expect(recDefault.forbiddenCalls.arc, tc.tone).toBe(0);
      expect(recDefault.tris.length, tc.tone).toBe(0);
      expect(recDefault.getNonFiniteArgs(), tc.tone).toBe(0);
      expect(recDefault.getInvalidStyleArgs(), tc.tone).toBe(0);

      // Exact primitives: bg fill + 4-rect border + 3px left accent rail = 6 fillRects, all strictly inside panel
      expect(recDefault.rects.length, tc.tone).toBe(6);
      for (const r of recDefault.rects) {
        expect(rectContains(SETTLEMENT_RECAP_PANEL, r), tc.tone).toBe(true);
      }

      const bgRect = recDefault.rects.find(
        (r) =>
          r.x === SETTLEMENT_RECAP_PANEL.x &&
          r.y === SETTLEMENT_RECAP_PANEL.y &&
          r.w === SETTLEMENT_RECAP_PANEL.w &&
          r.h === SETTLEMENT_RECAP_PANEL.h,
      );
      const topBorder = recDefault.rects.find(
        (r) =>
          r.x === SETTLEMENT_RECAP_PANEL.x &&
          r.y === SETTLEMENT_RECAP_PANEL.y &&
          r.w === SETTLEMENT_RECAP_PANEL.w &&
          r.h < 4,
      );
      const leftRail = recDefault.rects.find(
        (r) =>
          r.x === SETTLEMENT_RECAP_PANEL.x &&
          r.y === SETTLEMENT_RECAP_PANEL.y &&
          r.w === 3 &&
          r.h === SETTLEMENT_RECAP_PANEL.h,
      );

      expect(bgRect, `${tc.tone} bg`).toBeDefined();
      expect(topBorder, `${tc.tone} border`).toBeDefined();
      expect(leftRail, `${tc.tone} left rail`).toBeDefined();
      expect(bgRect!.color).toBe(PANEL_BG);
      expect(bgRect!.alpha).toBeCloseTo(0.95, 6);
      expect(topBorder!.color).toBe(tc.accent);
      expect(leftRail!.color).toBe(tc.accent);
      // Painter's order: bg first, accent rail after bg
      expect(bgRect!.order).toBeLessThan(topBorder!.order);
      expect(bgRect!.order).toBeLessThan(leftRail!.order);

      // WCAG 1.4.11 (>= 3.0:1) for border & left accent rail against panel fill and veil
      const blendedPanelBg = blendOverBg(bgRect!.color, bgRect!.alpha, VEIL_BG);
      expect(
        blendedContrast(topBorder!.color, topBorder!.alpha, blendedPanelBg),
        `${tc.tone} border vs panel bg`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        blendedContrast(topBorder!.color, topBorder!.alpha, VEIL_BG),
        `${tc.tone} border vs veil`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        blendedContrast(leftRail!.color, leftRail!.alpha, blendedPanelBg),
        `${tc.tone} rail vs panel bg`,
      ).toBeGreaterThanOrEqual(3.0);

      // WCAG 1.4.3 (>= 4.5:1) for headline and build line (#cbd5e1) over blended panel bg
      expect(
        wcagContrast(tc.headlineHex, blendedPanelBg),
        `${tc.tone} headline text contrast`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        wcagContrast(0xcbd5e1, blendedPanelBg),
        `${tc.tone} build line text contrast`,
      ).toBeGreaterThanOrEqual(4.5);

      // fadeAlpha=1 matches omitted default
      const recOne = createStrictRecorder();
      drawSettlementRecapPanel(recOne.g, tc.tone, 1);
      expect(recOne.rects).toEqual(recDefault.rects);

      // fadeAlpha <= 0.001 or negative emits 0 draw calls
      for (const silentAlpha of [0, -0, -0.5, 0.0005, 0.001]) {
        const recSilent = createStrictRecorder();
        drawSettlementRecapPanel(recSilent.g, tc.tone, silentAlpha);
        expect(recSilent.getTotalCalls(), `${tc.tone} fadeAlpha=${silentAlpha}`).toBe(0);
      }

      // Non-finite or > 1 fadeAlpha clamps safely to 1
      for (const clampAlpha of [Number.NaN, Number.POSITIVE_INFINITY, 2.5]) {
        const recClamp = createStrictRecorder();
        drawSettlementRecapPanel(recClamp.g, tc.tone, clampAlpha);
        expect(recClamp.rects).toEqual(recDefault.rects);
        expect(recClamp.getNonFiniteArgs()).toBe(0);
        expect(recClamp.getInvalidStyleArgs()).toBe(0);
      }

      // Partial fadeAlpha scales EVERY rect alpha proportionally
      for (const fadeAlpha of [0.2, 0.35]) {
        const recFade = createStrictRecorder();
        drawSettlementRecapPanel(recFade.g, tc.tone, fadeAlpha);
        expect(recFade.getForbiddenTotal()).toBe(0);
        expect(recFade.rects.length).toBe(recDefault.rects.length);
        for (let i = 0; i < recDefault.rects.length; i += 1) {
          expect(recFade.rects[i]!.color).toBe(recDefault.rects[i]!.color);
          expect(recFade.rects[i]!.alpha).toBeCloseTo(recDefault.rects[i]!.alpha * fadeAlpha, 6);
        }
      }
    }
  });

  it('Wave-32E: draws locked-turret live-preview ▶ badge with exact 24x24 geometry, WCAG 1.4.11 >= 3.0:1 contrast, 0 earcut/strokePath, and safe degenerate rect guards', () => {
    expect(ARMORY_LOCKED_PREVIEW_BADGE_SIZE).toBe(24);

    const sampleSlots: readonly Rect[] = [
      { x: 30, y: 190, w: 234, h: 68 },
      { x: 276, y: 266, w: 234, h: 68 },
      { x: 276, y: 342, w: 234, h: 68 },
    ];

    for (const slot of sampleSlots) {
      const rec = createStrictRecorder();
      drawArmoryLockedTurretPreviewBadge(rec.g, slot);

      // 1. Strict zero-earcut / zero-strokePath / finite / valid-style invariant
      expect(rec.getForbiddenTotal()).toBe(0);
      expect(rec.forbiddenCalls.strokePath).toBe(0);
      expect(rec.forbiddenCalls.fillRoundedRect).toBe(0);
      expect(rec.forbiddenCalls.strokeRoundedRect).toBe(0);
      expect(rec.forbiddenCalls.fillCircle).toBe(0);
      expect(rec.forbiddenCalls.arc).toBe(0);
      expect(rec.forbiddenCalls.fillPath).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);

      // 2. Exact primitives: 1 fill box + 4 1px border rects = 5 fillRects, 1 play triangle
      expect(rec.rects).toHaveLength(5);
      expect(rec.tris).toHaveLength(1);

      const expectedX = slot.x + slot.w - 32;
      const expectedY = slot.y + 20;
      const expectedBadge: Rect = {
        x: expectedX,
        y: expectedY,
        w: ARMORY_LOCKED_PREVIEW_BADGE_SIZE,
        h: ARMORY_LOCKED_PREVIEW_BADGE_SIZE,
      };
      expect(rectContains(slot, expectedBadge)).toBe(true);
      // Right edge clearance = 8px, top #bae6fd beacon (y+1.5..3.5) clearance = 16.5px, bottom progress bar (y+61..64) clearance = 17px
      expect((slot.x + slot.w) - (expectedBadge.x + expectedBadge.w)).toBe(8);
      expect(expectedBadge.y - (slot.y + 3.5)).toBeCloseTo(16.5, 6);
      expect((slot.y + slot.h - 7) - (expectedBadge.y + expectedBadge.h)).toBe(17);

      for (const r of rec.rects) {
        expect(rectContains(expectedBadge, r)).toBe(true);
      }

      const bgBox = rec.rects[0]!;
      expect(bgBox.x).toBe(expectedX);
      expect(bgBox.y).toBe(expectedY);
      expect(bgBox.w).toBe(24);
      expect(bgBox.h).toBe(24);
      expect(bgBox.color).toBe(ARMORY_SHOWCASE_COLORS.armoryPreviewFill);
      expect(bgBox.color).toBe(0x1a2230);
      expect(bgBox.alpha).toBeCloseTo(0.96, 6);

      const borderRects = rec.rects.slice(1);
      expect(borderRects).toHaveLength(4);
      for (const br of borderRects) {
        expect(br.color).toBe(ARMORY_SHOWCASE_COLORS.armoryPreviewBorder);
        expect(br.color).toBe(0x7cc7e8);
        expect(br.alpha).toBeCloseTo(0.92, 6);
      }
      // Exact 1px trim segments (top, bottom, left, right)
      expect(borderRects[0]).toMatchObject({ x: expectedX, y: expectedY, w: 24, h: 1 });
      expect(borderRects[1]).toMatchObject({ x: expectedX, y: expectedY + 23, w: 24, h: 1 });
      expect(borderRects[2]).toMatchObject({ x: expectedX, y: expectedY + 1, w: 1, h: 22 });
      expect(borderRects[3]).toMatchObject({ x: expectedX + 23, y: expectedY + 1, w: 1, h: 22 });

      const tri = rec.tris[0]!;
      const cx = expectedX + 12;
      const cy = expectedY + 12;
      expect(tri.color).toBe(0x7dd3fc);
      expect(tri.alpha).toBe(1);
      expect(tri.x0).toBeCloseTo(cx - 4, 6);
      expect(tri.y0).toBeCloseTo(cy - 5.5, 6);
      expect(tri.x1).toBeCloseTo(cx + 5.5, 6);
      expect(tri.y1).toBeCloseTo(cy, 6);
      expect(tri.x2).toBeCloseTo(cx - 4, 6);
      expect(tri.y2).toBeCloseTo(cy + 5.5, 6);
      // Triangle stays strictly inside the 1px border interior
      expect(Math.min(tri.x0, tri.x1, tri.x2)).toBeGreaterThan(expectedX + 1);
      expect(Math.max(tri.x0, tri.x1, tri.x2)).toBeLessThan(expectedX + 23);
      expect(Math.min(tri.y0, tri.y1, tri.y2)).toBeGreaterThan(expectedY + 1);
      expect(Math.max(tri.y0, tri.y1, tri.y2)).toBeLessThan(expectedY + 23);
      // Strict Painter's order: bg box -> 4 border rects -> play triangle
      expect(bgBox.order).toBeLessThan(borderRects[0]!.order);
      expect(borderRects[3]!.order).toBeLessThan(tri.order);

      // 3. WCAG 1.4.11 non-text contrast (>= 3.0:1) against both normal locked (0x12161f) & isNextTarget locked (0x13202b) slots
      for (const lockedSlotBg of [0x12161f, 0x13202b] as const) {
        expect(
          blendedContrast(borderRects[0]!.color, borderRects[0]!.alpha, lockedSlotBg),
          `border vs locked slot 0x${lockedSlotBg.toString(16)}`,
        ).toBeGreaterThanOrEqual(3.0);
        const blendedBadgeFill = blendOverBg(bgBox.color, bgBox.alpha, lockedSlotBg);
        expect(
          wcagContrast(tri.color, blendedBadgeFill),
          `triangle vs blended badge fill over 0x${lockedSlotBg.toString(16)}`,
        ).toBeGreaterThanOrEqual(3.0);
      }
      expect(
        blendedContrast(borderRects[0]!.color, borderRects[0]!.alpha, bgBox.color),
        'border vs badge fill 0x1a2230',
      ).toBeGreaterThanOrEqual(3.0);
      expect(wcagContrast(tri.color, bgBox.color), 'triangle vs 0x1a2230').toBeGreaterThanOrEqual(9.0);
    }

    // 4. Non-finite, non-positive, and too-small degenerate rects emit 0 draw calls without throwing
    const degenerateRects: readonly Rect[] = [
      { x: Number.NaN, y: 190, w: 234, h: 68 },
      { x: 30, y: Number.POSITIVE_INFINITY, w: 234, h: 68 },
      { x: 30, y: 190, w: Number.NEGATIVE_INFINITY, h: 68 },
      { x: 30, y: 190, w: 234, h: Number.NaN },
      { x: 30, y: 190, w: 0, h: 68 },
      { x: 30, y: 190, w: -20, h: 68 },
      { x: 30, y: 190, w: 234, h: 0 },
      { x: 30, y: 190, w: 234, h: -68 },
      { x: 30, y: 190, w: 24, h: 68 },
      { x: 30, y: 190, w: 234, h: 40 },
    ];
    for (const bad of degenerateRects) {
      const recBad = createStrictRecorder();
      drawArmoryLockedTurretPreviewBadge(recBad.g, bad);
      expect(recBad.getTotalCalls(), `degenerate rect ${JSON.stringify(bad)}`).toBe(0);
    }
  });

  it('Wave-32H: draws owned-bonus emerald ✓ badge and Showcase muted-CTA geometric padlock with WCAG contrast, 0 earcut/strokePath, and safe degenerate guards', () => {
    // --- Part 1: drawArmoryOwnedBonusBadge ---
    expect(ARMORY_OWNED_BONUS_BADGE_W).toBe(20);
    expect(ARMORY_OWNED_BONUS_BADGE_H).toBe(16);

    const bonusSlots: readonly Rect[] = [
      { x: 30, y: 600, w: 234, h: 68 },
      { x: 276, y: 600, w: 234, h: 68 },
      { x: 30, y: 676, w: 234, h: 68 },
      { x: 276, y: 676, w: 234, h: 68 },
    ];

    for (const slot of bonusSlots) {
      const rec = createStrictRecorder();
      drawArmoryOwnedBonusBadge(rec.g, slot);

      // 1a. Strict zero-earcut / zero-strokePath / finite / valid-style invariant
      expect(rec.getForbiddenTotal()).toBe(0);
      expect(rec.forbiddenCalls.strokePath).toBe(0);
      expect(rec.forbiddenCalls.fillRoundedRect).toBe(0);
      expect(rec.forbiddenCalls.strokeRoundedRect).toBe(0);
      expect(rec.forbiddenCalls.fillCircle).toBe(0);
      expect(rec.forbiddenCalls.arc).toBe(0);
      expect(rec.forbiddenCalls.fillPath).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);

      // 1b. Exact primitives: 1 fill box + 4 1px border rects = 5 fillRects, 2 thick-segment quads = 4 fillTriangles
      expect(rec.rects).toHaveLength(5);
      expect(rec.tris).toHaveLength(4);

      const expectedX = slot.x + slot.w - 28;
      const expectedY = slot.y + 8;
      const expectedBadge: Rect = {
        x: expectedX,
        y: expectedY,
        w: ARMORY_OWNED_BONUS_BADGE_W,
        h: ARMORY_OWNED_BONUS_BADGE_H,
      };
      expect(rectContains(slot, expectedBadge)).toBe(true);
      // Clearance: 8px right margin, strictly below 2px top beacon (y+1.5..3.5), >=10px above subText (y+42), >=30px above bottom pips (y+59)
      expect(slot.x + slot.w - (expectedBadge.x + expectedBadge.w)).toBe(8);
      expect(expectedBadge.y - (slot.y + 3.5)).toBeCloseTo(4.5, 6);
      expect(slot.y + 42 - (expectedBadge.y + expectedBadge.h)).toBeGreaterThanOrEqual(10);
      expect(slot.y + 59 - (expectedBadge.y + expectedBadge.h)).toBeGreaterThanOrEqual(30);

      for (const r of rec.rects) {
        expect(rectContains(expectedBadge, r)).toBe(true);
      }

      const bgBox = rec.rects[0]!;
      expect(bgBox).toMatchObject({ x: expectedX, y: expectedY, w: 20, h: 16, color: 0x14291f });
      expect(bgBox.alpha).toBeCloseTo(0.98, 6);

      const borderRects = rec.rects.slice(1);
      expect(borderRects).toHaveLength(4);
      for (const br of borderRects) {
        expect(br.color).toBe(0x4ade80);
        expect(br.alpha).toBeCloseTo(0.96, 6);
      }
      expect(borderRects[0]).toMatchObject({ x: expectedX, y: expectedY, w: 20, h: 1 });
      expect(borderRects[1]).toMatchObject({ x: expectedX, y: expectedY + 15, w: 20, h: 1 });
      expect(borderRects[2]).toMatchObject({ x: expectedX, y: expectedY + 1, w: 1, h: 14 });
      expect(borderRects[3]).toMatchObject({ x: expectedX + 19, y: expectedY + 1, w: 1, h: 14 });

      // Checkmark triangles stay strictly inside [badgeX + 4, badgeX + 16] x [badgeY + 3, badgeY + 13]
      for (const t of rec.tris) {
        expect(t.color).toBe(0x86efac);
        expect(t.alpha).toBe(1);
        const xs = [t.x0, t.x1, t.x2];
        const ys = [t.y0, t.y1, t.y2];
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(expectedX + 4);
        expect(Math.max(...xs)).toBeLessThanOrEqual(expectedX + 16);
        expect(Math.min(...ys)).toBeGreaterThanOrEqual(expectedY + 3);
        expect(Math.max(...ys)).toBeLessThanOrEqual(expectedY + 13);
      }

      // Strict Painter's order: bg box -> 4 border rects -> checkmark triangles
      expect(bgBox.order).toBeLessThan(borderRects[0]!.order);
      expect(borderRects[3]!.order).toBeLessThan(rec.tris[0]!.order);

      // WCAG contrast: emerald trim >= 3.0:1 vs both owned card fills (0x14222b & 0x221b11), checkmark >= 10:1 (>= 4.5:1) vs 0x14291f
      for (const cardFill of [0x14222b, 0x221b11] as const) {
        expect(
          blendedContrast(borderRects[0]!.color, borderRects[0]!.alpha, cardFill),
          `trim vs card fill 0x${cardFill.toString(16)}`,
        ).toBeGreaterThanOrEqual(3.0);
        const blendedBadgeBg = blendOverBg(bgBox.color, bgBox.alpha, cardFill);
        expect(
          wcagContrast(rec.tris[0]!.color, blendedBadgeBg),
          `checkmark vs blended badge over 0x${cardFill.toString(16)}`,
        ).toBeGreaterThanOrEqual(10.0);
      }
      expect(wcagContrast(rec.tris[0]!.color, bgBox.color)).toBeGreaterThanOrEqual(10.0);
      expect(wcagContrast(rec.tris[0]!.color, bgBox.color)).toBeGreaterThanOrEqual(4.5);
    }

    // 1c. Graceful no-op on non-finite, negative, zero, and too-small rects
    const degenerateRects: readonly Rect[] = [
      { x: Number.NaN, y: 600, w: 234, h: 68 },
      { x: 30, y: Number.POSITIVE_INFINITY, w: 234, h: 68 },
      { x: 30, y: 600, w: Number.NEGATIVE_INFINITY, h: 68 },
      { x: 30, y: 600, w: 234, h: Number.NaN },
      { x: 30, y: 600, w: 0, h: 68 },
      { x: 30, y: 600, w: -20, h: 68 },
      { x: 30, y: 600, w: 234, h: 0 },
      { x: 30, y: 600, w: 234, h: -68 },
      { x: 30, y: 600, w: 24, h: 68 },
      { x: 30, y: 600, w: 234, h: 20 },
    ];
    for (const bad of degenerateRects) {
      const recBad = createStrictRecorder();
      drawArmoryOwnedBonusBadge(recBad.g, bad);
      expect(recBad.getTotalCalls(), `degenerate bonus rect ${JSON.stringify(bad)}`).toBe(0);
    }

    // --- Part 2: Showcase muted-CTA pure-fillRect geometric padlock ---
    const ctrl = new TurretShowcaseController();
    ctrl.open('ridgebreaker', 'preview');
    const showcaseState = ctrl.getRenderState();

    const getLaunchPadlockRects = (rects: readonly RecordedRect[]): RecordedRect[] =>
      rects.filter(
        (r) =>
          rectContains(SHOWCASE_LAUNCH_BTN, r) &&
          r.x >= SHOWCASE_LAUNCH_BTN.x + 2 &&
          r.x + r.w < SHOWCASE_LAUNCH_BTN.x + 36 &&
          r.y >= SHOWCASE_LAUNCH_BTN.y + 2 &&
          r.y + r.h <= SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h - 2,
      );

    const recMuted = createStrictRecorder();
    drawTurretShowcaseModal(recMuted.g, showcaseState, {
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
      launchButtonTone: 'muted',
    });
    expect(recMuted.getForbiddenTotal()).toBe(0);
    expect(recMuted.getNonFiniteArgs()).toBe(0);
    expect(recMuted.getInvalidStyleArgs()).toBe(0);

    const iconCx = SHOWCASE_LAUNCH_BTN.x + 22;
    const iconCy = SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5;
    const lockRects = getLaunchPadlockRects(recMuted.rects);
    expect(lockRects).toHaveLength(5);

    const shackleRects = lockRects.filter((r) => r.color === 0x94a3b8 && Math.abs(r.alpha - 0.95) < 1e-4);
    const bodyRects = lockRects.filter((r) => r.color === 0xcbd5e1 && Math.abs(r.alpha - 0.92) < 1e-4);
    const keyholeRects = lockRects.filter((r) => r.color === 0x1e293b && r.alpha === 1);
    expect(shackleRects).toHaveLength(3);
    expect(bodyRects).toHaveLength(1);
    expect(keyholeRects).toHaveLength(1);

    expect(shackleRects[0]).toMatchObject({ x: iconCx - 3, y: iconCy - 7, w: 6, h: 2 });
    expect(shackleRects[1]).toMatchObject({ x: iconCx - 3, y: iconCy - 5, w: 2, h: 4 });
    expect(shackleRects[2]).toMatchObject({ x: iconCx + 1, y: iconCy - 5, w: 2, h: 4 });
    expect(bodyRects[0]).toMatchObject({ x: iconCx - 5, y: iconCy - 1, w: 10, h: 8 });
    expect(keyholeRects[0]).toMatchObject({ x: iconCx - 1, y: iconCy + 1.5, w: 2, h: 3 });

    // Strict Painter's order: launchBg + launchTrim -> shackle -> body -> keyhole
    const launchBg = recMuted.rects.find(
      (r) =>
        r.x === SHOWCASE_LAUNCH_BTN.x &&
        r.y === SHOWCASE_LAUNCH_BTN.y &&
        r.w === SHOWCASE_LAUNCH_BTN.w &&
        r.h === SHOWCASE_LAUNCH_BTN.h,
    )!;
    expect(launchBg.order).toBeLessThan(shackleRects[0]!.order);
    expect(shackleRects[2]!.order).toBeLessThan(bodyRects[0]!.order);
    expect(bodyRects[0]!.order).toBeLessThan(keyholeRects[0]!.order);

    // WCAG contrast of padlock components against 0x1e293b launchMutedFill
    expect(blendedContrast(shackleRects[0]!.color, shackleRects[0]!.alpha, 0x1e293b)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(bodyRects[0]!.color, 0x1e293b)).toBeGreaterThanOrEqual(9.0);
    expect(blendedContrast(bodyRects[0]!.color, bodyRects[0]!.alpha, 0x1e293b)).toBeGreaterThanOrEqual(8.0);
    const blendedBody = blendOverBg(bodyRects[0]!.color, bodyRects[0]!.alpha, 0x1e293b);
    expect(wcagContrast(keyholeRects[0]!.color, blendedBody)).toBeGreaterThanOrEqual(8.0);

    // Non-muted tones ('amber', 'emerald', 'danger', default) draw ZERO padlock rects & identical triangle count
    for (const nonMutedTone of [undefined, 'amber', 'emerald', 'danger'] as const) {
      const recOther = createStrictRecorder();
      drawTurretShowcaseModal(recOther.g, showcaseState, {
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
        launchButtonTone: nonMutedTone,
      });
      expect(recOther.getForbiddenTotal()).toBe(0);
      expect(getLaunchPadlockRects(recOther.rects), `tone=${String(nonMutedTone)} draws 0 padlock rects`).toHaveLength(0);
      expect(recMuted.tris.length).toBe(recOther.tris.length);
    }
  });

  it('Wave-32K: clips all 6 turret projectiles (including redline crit ridgebreaker nosecone), rings, and sparks strictly inside the 1.5px lane border (LANE_* ± 2) without premature disappearance or earcut', () => {
    const laneLeft = SHOWCASE_LANE_RECT.x;
    const laneRight = laneLeft + SHOWCASE_LANE_RECT.w;
    const laneTop = SHOWCASE_LANE_RECT.y;
    const laneBottom = laneTop + SHOWCASE_LANE_RECT.h;
    const innerLeft = laneLeft + 2;
    const innerRight = laneRight - 2;
    const innerTop = laneTop + 2;
    const innerBottom = laneBottom - 2;
    const eps = 1e-6;

    const makeBaseState = (turretId: (typeof TURRETS)[number]['id']): TurretShowcaseRenderState => ({
      open: true,
      mode: 'preview',
      turretDef: TURRET_BY_ID[turretId],
      aimAngle: -Math.PI * 0.5,
      recoilPx: 0,
      heatRatio: 0.85,
      muzzleFlashAlpha: 0,
      elapsedMs: 420,
      dummies: [],
      projectiles: [],
      burnZones: [],
      rings: [],
      sparks: [],
      hitPopups: [],
      statBars: [],
      deliveryBadgeText: '试射',
    });

    const triKey = (t: RecordedTri): string =>
      `${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)},${t.x2.toFixed(3)},${t.y2.toFixed(3)},${t.color},${t.alpha.toFixed(4)}`;
    const rectKey = (r: RecordedRect): string =>
      `${r.x.toFixed(3)},${r.y.toFixed(3)},${r.w.toFixed(3)},${r.h.toFixed(3)},${r.color},${r.alpha.toFixed(4)}`;

    const diffTris = (base: readonly RecordedTri[], full: readonly RecordedTri[]): RecordedTri[] => {
      const counts = new Map<string, number>();
      for (const t of base) {
        const k = triKey(t);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      const added: RecordedTri[] = [];
      for (const t of full) {
        const k = triKey(t);
        const rem = counts.get(k) ?? 0;
        if (rem > 0) {
          counts.set(k, rem - 1);
        } else {
          added.push(t);
        }
      }
      return added;
    };

    const diffRects = (base: readonly RecordedRect[], full: readonly RecordedRect[]): RecordedRect[] => {
      const counts = new Map<string, number>();
      for (const r of base) {
        const k = rectKey(r);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      const added: RecordedRect[] = [];
      for (const r of full) {
        const k = rectKey(r);
        const rem = counts.get(k) ?? 0;
        if (rem > 0) {
          counts.set(k, rem - 1);
        } else {
          added.push(r);
        }
      }
      return added;
    };

    const assertInsideInnerLane = (
      label: string,
      tris: readonly RecordedTri[],
      rects: readonly RecordedRect[],
    ): void => {
      for (const t of tris) {
        expect(Math.min(t.x0, t.x1, t.x2), `${label} tri minX`).toBeGreaterThanOrEqual(innerLeft - eps);
        expect(Math.max(t.x0, t.x1, t.x2), `${label} tri maxX`).toBeLessThanOrEqual(innerRight + eps);
        expect(Math.min(t.y0, t.y1, t.y2), `${label} tri minY`).toBeGreaterThanOrEqual(innerTop - eps);
        expect(Math.max(t.y0, t.y1, t.y2), `${label} tri maxY`).toBeLessThanOrEqual(innerBottom + eps);
      }
      for (const r of rects) {
        expect(r.x, `${label} rect x`).toBeGreaterThanOrEqual(innerLeft - eps);
        expect(r.x + r.w, `${label} rect right`).toBeLessThanOrEqual(innerRight + eps);
        expect(r.y, `${label} rect y`).toBeGreaterThanOrEqual(innerTop - eps);
        expect(r.y + r.h, `${label} rect bottom`).toBeLessThanOrEqual(innerBottom + eps);
      }
    };

    const turretCases: ReadonlyArray<{
      readonly id: (typeof TURRETS)[number]['id'];
      readonly delivery: (typeof TURRETS)[number]['delivery'];
      readonly radius: number;
      readonly projectiles: TurretShowcaseRenderState['projectiles'];
    }> = [
      {
        id: 'ashrain',
        delivery: 'rapid_stream',
        radius: 5,
        projectiles: [
          { x: SHOWCASE_TURRET_X, y: laneTop + 3, vx: 0, vy: -520, radius: 5, delivery: 'rapid_stream', weaponId: 'ashrain', inRedline: true, isCrit: true },
          { x: laneLeft + 3, y: laneTop + 60, vx: -420, vy: -240, radius: 5, delivery: 'rapid_stream', weaponId: 'ashrain', inRedline: true },
          { x: laneRight - 3, y: laneTop + 60, vx: 420, vy: -240, radius: 5, delivery: 'rapid_stream', weaponId: 'ashrain', inRedline: true },
        ],
      },
      {
        id: 'ridgebreaker',
        delivery: 'pierce_slug',
        radius: 8,
        projectiles: [
          // Redline + crit long heavy-rail nosecone hugging top border & exiting smoothly at laneTop + 1
          { x: SHOWCASE_TURRET_X, y: laneTop + 4, vx: 0, vy: -640, radius: 8, delivery: 'pierce_slug', weaponId: 'ridgebreaker', inRedline: true, isCrit: true, piercedCount: 2 },
          { x: SHOWCASE_TURRET_X + 36, y: laneTop + 1, vx: 0, vy: -640, radius: 8, delivery: 'pierce_slug', weaponId: 'ridgebreaker', inRedline: true, isCrit: true },
          { x: laneLeft + 3, y: laneTop + 80, vx: -500, vy: -300, radius: 8, delivery: 'pierce_slug', weaponId: 'ridgebreaker', inRedline: true, isCrit: true },
          { x: laneRight - 3, y: laneTop + 80, vx: 500, vy: -300, radius: 8, delivery: 'pierce_slug', weaponId: 'ridgebreaker', inRedline: true, isCrit: true },
        ],
      },
      {
        id: 'mawbore',
        delivery: 'breach_scatter',
        radius: 6,
        projectiles: [
          { x: SHOWCASE_TURRET_X, y: laneTop + 3, vx: 0, vy: -460, radius: 6, delivery: 'breach_scatter', weaponId: 'mawbore', inRedline: true, isCrit: true },
          { x: laneLeft + 3, y: laneTop + 70, vx: -360, vy: -260, radius: 6, delivery: 'breach_scatter', weaponId: 'mawbore', inRedline: true },
          { x: laneRight - 3, y: laneTop + 70, vx: 360, vy: -260, radius: 6, delivery: 'breach_scatter', weaponId: 'mawbore', inRedline: true },
        ],
      },
      {
        id: 'ashlance',
        delivery: 'escalating_lance',
        radius: 7,
        projectiles: [
          { x: SHOWCASE_TURRET_X, y: laneTop + 3, vx: 0, vy: -580, radius: 7, delivery: 'escalating_lance', weaponId: 'ashlance', inRedline: true, isCrit: true, piercedCount: 3 },
          { x: laneLeft + 3, y: laneTop + 75, vx: -420, vy: -320, radius: 7, delivery: 'escalating_lance', weaponId: 'ashlance', inRedline: true, piercedCount: 2 },
          { x: laneRight - 3, y: laneTop + 75, vx: 420, vy: -320, radius: 7, delivery: 'escalating_lance', weaponId: 'ashlance', inRedline: true, piercedCount: 2 },
        ],
      },
      {
        id: 'cinderlob',
        delivery: 'delayed_mortar',
        radius: 8,
        projectiles: [
          {
            x: SHOWCASE_TURRET_X,
            y: laneTop + 3,
            vx: 0,
            vy: -240,
            radius: 8,
            delivery: 'delayed_mortar',
            weaponId: 'cinderlob',
            inRedline: true,
            targetX: SHOWCASE_TURRET_X,
            targetY: laneTop + 52,
            blastRadius: 48,
            fuseProgress: 0.5,
          },
          {
            x: laneLeft + 3,
            y: laneTop + 90,
            vx: -180,
            vy: -140,
            radius: 8,
            delivery: 'delayed_mortar',
            weaponId: 'cinderlob',
            inRedline: true,
            targetX: laneLeft + 52,
            targetY: laneTop + 90,
            blastRadius: 48,
            fuseProgress: 0.45,
          },
          {
            x: laneRight - 3,
            y: laneTop + 90,
            vx: 180,
            vy: -140,
            radius: 8,
            delivery: 'delayed_mortar',
            weaponId: 'cinderlob',
            inRedline: true,
            targetX: laneRight - 52,
            targetY: laneTop + 90,
            blastRadius: 48,
            fuseProgress: 0.45,
          },
        ],
      },
      {
        id: 'tidereel',
        delivery: 'returning_blade',
        radius: 10,
        projectiles: [
          { x: SHOWCASE_TURRET_X, y: laneTop + 3, vx: 0, vy: -320, radius: 10, delivery: 'returning_blade', weaponId: 'tidereel', inRedline: true, bladePhase: 'hover' },
          { x: laneLeft + 3, y: laneTop + 80, vx: -280, vy: -120, radius: 10, delivery: 'returning_blade', weaponId: 'tidereel', inRedline: true, bladePhase: 'outbound' },
          { x: laneRight - 3, y: laneTop + 80, vx: 280, vy: -120, radius: 10, delivery: 'returning_blade', weaponId: 'tidereel', inRedline: true, bladePhase: 'return' },
          { x: SHOWCASE_TURRET_X + 48, y: laneBottom - 3, vx: 0, vy: 280, radius: 10, delivery: 'returning_blade', weaponId: 'tidereel', inRedline: true, bladePhase: 'return' },
        ],
      },
    ];

    // Confirm all 6 turrets from TURRETS catalog are covered
    expect(turretCases.map((tc) => tc.id).sort()).toEqual(TURRETS.map((t) => t.id).sort());

    const opts = { flashEnabled: true, flashIntensity: 1, visualTimeMs: 420 } as const;

    for (const tc of turretCases) {
      const baseState = makeBaseState(tc.id);
      const recBase = createStrictRecorder();
      drawTurretShowcaseModal(recBase.g, baseState, opts);

      // 1. Single-projectile path ('both') for each edge-hugging probe
      for (let idx = 0; idx < tc.projectiles.length; idx += 1) {
        const proj = tc.projectiles[idx]!;
        const recSingle = createStrictRecorder();
        drawTurretShowcaseModal(recSingle.g, { ...baseState, projectiles: [proj] }, opts);
        expect(recSingle.getForbiddenTotal(), `${tc.id}[${idx}] forbidden`).toBe(0);
        expect(recSingle.forbiddenCalls.strokePath, `${tc.id}[${idx}] strokePath`).toBe(0);
        expect(recSingle.getNonFiniteArgs(), `${tc.id}[${idx}] nonFinite`).toBe(0);
        expect(recSingle.getInvalidStyleArgs(), `${tc.id}[${idx}] invalidStyle`).toBe(0);

        const addedTris = diffTris(recBase.tris, recSingle.tris);
        const addedRects = diffRects(recBase.rects, recSingle.rects);
        expect(addedTris.length, `${tc.id}[${idx}] still renders clipped geometry without vanishing`).toBeGreaterThan(0);
        assertInsideInnerLane(`${tc.id}[${idx}]`, addedTris, addedRects);

        // Lane border (1.5px) is drawn before projectiles, so inner inset protects it from overdraw
        const topLaneBorder = recSingle.rects.find(
          (r) => r.x === laneLeft && r.y === laneTop && r.w === SHOWCASE_LANE_RECT.w && r.h === 1.5,
        );
        expect(topLaneBorder, `${tc.id}[${idx}] lane top border`).toBeDefined();
        expect(topLaneBorder!.order).toBeLessThan(addedTris[0]!.order);
      }

      // 2. Multi-projectile two-pass path ('backing' + 'foreground')
      const recMulti = createStrictRecorder();
      drawTurretShowcaseModal(recMulti.g, { ...baseState, projectiles: tc.projectiles }, opts);
      expect(recMulti.getForbiddenTotal(), `${tc.id} multi forbidden`).toBe(0);
      expect(recMulti.forbiddenCalls.strokePath, `${tc.id} multi strokePath`).toBe(0);
      expect(recMulti.getNonFiniteArgs(), `${tc.id} multi nonFinite`).toBe(0);
      expect(recMulti.getInvalidStyleArgs(), `${tc.id} multi invalidStyle`).toBe(0);

      const addedMultiTris = diffTris(recBase.tris, recMulti.tris);
      const addedMultiRects = diffRects(recBase.rects, recMulti.rects);
      expect(addedMultiTris.length, `${tc.id} multi renders clipped geometry`).toBeGreaterThan(0);
      assertInsideInnerLane(`${tc.id} multi`, addedMultiTris, addedMultiRects);
    }

    // 3. Impact rings & sparks also respect the 2px inner lane inset (never paint over the 1.5px border)
    const fxBase = makeBaseState('ridgebreaker');
    const recFxBase = createStrictRecorder();
    drawTurretShowcaseModal(recFxBase.g, fxBase, opts);
    const recFx = createStrictRecorder();
    drawTurretShowcaseModal(
      recFx.g,
      {
        ...fxBase,
        rings: [
          { x: laneLeft + 10, y: laneTop + 10, radius: 48, maxRadius: 48, alpha: 0.9, color: 0xfde047, lineWidth: 3 },
          { x: laneRight - 10, y: laneBottom - 10, radius: 48, maxRadius: 48, alpha: 0.9, color: 0xfde047, lineWidth: 3 },
        ],
        sparks: [
          // Border-overlapping spark (y - half = laneTop + 0.5 < laneTop + 2) must be culled
          { x: SHOWCASE_TURRET_X, y: laneTop + 2.5, vx: 0, vy: -30, size: 4, alpha: 0.95, color: 0xfccf4d },
          // Border-overlapping spark on left edge (x - half = laneLeft + 1 < laneLeft + 2) must be culled
          { x: laneLeft + 3, y: laneTop + 40, vx: -20, vy: 0, size: 4, alpha: 0.95, color: 0xfccf4d },
          // Clean interior spark (y - half = laneTop + 2.5 >= laneTop + 2) must still render
          { x: SHOWCASE_TURRET_X + 24, y: laneTop + 4.5, vx: 0, vy: -30, size: 4, alpha: 0.95, color: 0xfccf4d },
        ],
      },
      opts,
    );
    expect(recFx.getForbiddenTotal()).toBe(0);
    expect(recFx.getNonFiniteArgs()).toBe(0);
    expect(recFx.getInvalidStyleArgs()).toBe(0);

    const addedFxTris = diffTris(recFxBase.tris, recFx.tris);
    const addedFxRects = diffRects(recFxBase.rects, recFx.rects);
    expect(addedFxTris.length).toBeGreaterThan(0);
    expect(addedFxRects).toHaveLength(1);
    assertInsideInnerLane('Wave-32K rings & sparks', addedFxTris, addedFxRects);
  });

  it('keeps src/game/armoryShowcaseRenderer.ts 100% pure without Phaser, DOM, any, ts-ignore, forbidden terminology, or earcut calls', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/game/armoryShowcaseRenderer.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/\bphaser\b/i);
    expect(source).not.toMatch(/\bwindow\b/);
    expect(source).not.toMatch(/\bdocument\b/);
    expect(source).not.toMatch(/\b(?:HTML|Offscreen)?Canvas(?:RenderingContext2D|Element)?\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bperformance\s*\.\s*now\b/);
    expect(source).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(source).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable/);
    expect(source).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i);
    expect(source).not.toMatch(/\.\s*(strokePath|strokeRect|fillCircle|strokeCircle|arc|fillRoundedRect|strokeRoundedRect|fillPath)\s*\(/);
  });
});

// ---------------------------------------------------------------------------
// 6. Wave-7 Finding 4: Strict SHOWCASE_LANE_RECT Clipping for Projectiles & BurnZones
// ---------------------------------------------------------------------------

describe('Wave-7 Finding 4: Showcase lane edge zero-bleed clipping', () => {
  const LANE_EPS = 1e-6;
  const lLeft = SHOWCASE_LANE_RECT.x;
  const lRight = lLeft + SHOWCASE_LANE_RECT.w;
  const lTop = SHOWCASE_LANE_RECT.y;
  const lBottom = lTop + SHOWCASE_LANE_RECT.h;

  function assertLaneLayerStrictlyContained(
    rec: ReturnType<typeof createStrictRecorder>,
    hasStatBars: boolean,
    label: string,
  ): void {
    expect(rec.getNonFiniteArgs(), `${label}: non-finite args`).toBe(0);
    expect(rec.getInvalidStyleArgs(), `${label}: invalid style args`).toBe(0);
    expect(rec.getForbiddenTotal(), `${label}: forbidden earcut/strokePath calls`).toBe(0);
    expect(rec.forbiddenCalls.strokePath, `${label}: strokePath`).toBe(0);

    for (const tri of rec.tris) {
      expect(Math.min(tri.x0, tri.x1, tri.x2), `${label}: tri minX`).toBeGreaterThanOrEqual(lLeft - LANE_EPS);
      expect(Math.max(tri.x0, tri.x1, tri.x2), `${label}: tri maxX`).toBeLessThanOrEqual(lRight + LANE_EPS);
      expect(Math.min(tri.y0, tri.y1, tri.y2), `${label}: tri minY`).toBeGreaterThanOrEqual(lTop - LANE_EPS);
      expect(Math.max(tri.y0, tri.y1, tri.y2), `${label}: tri maxY`).toBeLessThanOrEqual(lBottom + LANE_EPS);
    }

    const laneAsphaltRect = rec.rects.find(
      (r) =>
        r.x === lLeft &&
        r.y === lTop &&
        r.w === SHOWCASE_LANE_RECT.w &&
        r.h === SHOWCASE_LANE_RECT.h &&
        r.color === ARMORY_SHOWCASE_COLORS.laneAsphalt,
    );
    const stat0 = getShowcaseStatBarRect(0);
    const postLaneRect = hasStatBars
      ? rec.rects.find(
          (r) =>
            r.x === stat0.x &&
            r.y === stat0.y &&
            r.w === stat0.w &&
            r.h === stat0.h &&
            r.color === ARMORY_SHOWCASE_COLORS.statCellBg,
        )
      : rec.rects.find(
          (r) =>
            r.x === SHOWCASE_LAUNCH_BTN.x &&
            r.y === SHOWCASE_LAUNCH_BTN.y &&
            r.w === SHOWCASE_LAUNCH_BTN.w &&
            r.h === SHOWCASE_LAUNCH_BTN.h &&
            r.color === ARMORY_SHOWCASE_COLORS.launchFill,
        );

    expect(laneAsphaltRect, `${label}: lane asphalt rect`).toBeDefined();
    expect(postLaneRect, `${label}: post-lane boundary rect`).toBeDefined();

    const laneRects = rec.rects.filter(
      (r) => r.order >= laneAsphaltRect!.order && r.order < postLaneRect!.order,
    );
    expect(laneRects.length, `${label}: lane rect count`).toBeGreaterThan(0);
    for (const r of laneRects) {
      expect(r.x, `${label}: lane rect left`).toBeGreaterThanOrEqual(lLeft - LANE_EPS);
      expect(r.x + r.w, `${label}: lane rect right`).toBeLessThanOrEqual(lRight + LANE_EPS);
      expect(r.y, `${label}: lane rect top`).toBeGreaterThanOrEqual(lTop - LANE_EPS);
      expect(r.y + r.h, `${label}: lane rect bottom`).toBeLessThanOrEqual(lBottom + LANE_EPS);
    }
  }

  it('clips edge-hugging projectiles across all 6 deliveries and burnZones strictly within SHOWCASE_LANE_RECT without silently dropping them', () => {
    const emptyLaneState: TurretShowcaseRenderState = {
      open: true,
      mode: 'preview',
      turretDef: TURRET_BY_ID.ashrain,
      aimAngle: -Math.PI * 0.5,
      recoilPx: 0,
      heatRatio: 0.4,
      muzzleFlashAlpha: 0,
      elapsedMs: 420,
      dummies: [],
      projectiles: [],
      burnZones: [],
      rings: [],
      sparks: [],
      hitPopups: [],
      statBars: [],
      deliveryBadgeText: '',
    };

    const recBase = createStrictRecorder();
    drawTurretShowcaseModal(recBase.g, emptyLaneState, {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 420,
      showTurretSwitchers: false,
    });
    assertLaneLayerStrictlyContained(recBase, false, 'empty-lane-baseline');
    const baselineTriCount = recBase.tris.length;

    const edgeProjectiles: ReadonlyArray<readonly [string, DeliveryProjectileSnapshot]> = [
      [
        'pierce_slug bottom muzzle launch (redline crit wake)',
        {
          x: SHOWCASE_TURRET_X,
          y: SHOWCASE_TURRET_Y,
          vx: 0,
          vy: -900,
          radius: 6.5,
          delivery: 'pierce_slug',
          inRedline: true,
          isCrit: true,
        },
      ],
      [
        'pierce_slug bottom muzzle launch (standard wake)',
        {
          x: SHOWCASE_TURRET_X,
          y: SHOWCASE_TURRET_Y,
          vx: 0,
          vy: -900,
          radius: 6.5,
          delivery: 'pierce_slug',
        },
      ],
      [
        'pierce_slug top lane exit (nosecone)',
        {
          x: SHOWCASE_TURRET_X,
          y: lTop + 4,
          vx: 0,
          vy: -900,
          radius: 6.5,
          delivery: 'pierce_slug',
        },
      ],
      [
        'escalating_lance top lane exit (spearhead at y=220)',
        {
          x: SHOWCASE_TURRET_X,
          y: 220,
          vx: 0,
          vy: -900,
          radius: 5,
          delivery: 'escalating_lance',
          piercedCount: 3,
          inRedline: true,
        },
      ],
      [
        'escalating_lance bottom muzzle launch (long spear tail)',
        {
          x: SHOWCASE_TURRET_X,
          y: SHOWCASE_TURRET_Y,
          vx: 0,
          vy: -1100,
          radius: 5,
          delivery: 'escalating_lance',
          piercedCount: 5,
          inRedline: true,
        },
      ],
      [
        'rapid_stream bottom edge tail',
        {
          x: SHOWCASE_TURRET_X,
          y: lBottom - 8,
          vx: 0,
          vy: -680,
          radius: 4.5,
          delivery: 'rapid_stream',
          inRedline: true,
          isCrit: true,
        },
      ],
      [
        'rapid_stream top edge tip',
        {
          x: SHOWCASE_TURRET_X,
          y: lTop + 2,
          vx: 0,
          vy: -680,
          radius: 4.5,
          delivery: 'rapid_stream',
          inRedline: true,
        },
      ],
      [
        'delayed_mortar near bottom-left shell + top-left corner reticle',
        {
          x: lLeft + 4,
          y: lBottom - 4,
          vx: 120,
          vy: -300,
          radius: 7,
          delivery: 'delayed_mortar',
          fuseProgress: 0.5,
          targetX: lLeft + 64,
          targetY: lTop + 64,
          blastRadius: 60,
        },
      ],
      [
        'delayed_mortar near top-right shell + top-right corner reticle',
        {
          x: lRight - 4,
          y: lTop + 4,
          vx: -120,
          vy: -260,
          radius: 7,
          delivery: 'delayed_mortar',
          fuseProgress: 0.5,
          targetX: lRight - 64,
          targetY: lTop + 64,
          blastRadius: 60,
        },
      ],
      [
        'returning_blade left-wall hover outer teeth',
        {
          x: lLeft + 4,
          y: 340,
          vx: -180,
          vy: -120,
          radius: 14,
          delivery: 'returning_blade',
          bladePhase: 'hover',
        },
      ],
      [
        'returning_blade right-wall return outer teeth',
        {
          x: lRight - 4,
          y: 340,
          vx: 180,
          vy: 120,
          radius: 14,
          delivery: 'returning_blade',
          bladePhase: 'return',
        },
      ],
      [
        'breach_scatter top-left edge shards',
        {
          x: lLeft + 3,
          y: lTop + 3,
          vx: -420,
          vy: -480,
          radius: 5.5,
          delivery: 'breach_scatter',
        },
      ],
      [
        'breach_scatter bottom-right edge shards',
        {
          x: lRight - 3,
          y: lBottom - 3,
          vx: 420,
          vy: -480,
          radius: 5.5,
          delivery: 'breach_scatter',
        },
      ],
    ];

    for (const [label, proj] of edgeProjectiles) {
      const rec = createStrictRecorder();
      drawTurretShowcaseModal(
        rec.g,
        { ...emptyLaneState, projectiles: [proj] },
        { flashEnabled: true, flashIntensity: 1, visualTimeMs: 420, showTurretSwitchers: false },
      );
      expect(rec.tris.length, `${label}: must emit visible clipped triangles`).toBeGreaterThan(
        baselineTriCount,
      );
      assertLaneLayerStrictlyContained(rec, false, label);
    }

    const edgeBurnZones: ReadonlyArray<readonly [string, BurnZoneSnapshot]> = [
      [
        'burnZone top-left edge (clamped + clipped)',
        { x: lLeft + 14, y: lTop + 14, radius: 60, remainingTicks: 90, maxTicks: 144 },
      ],
      [
        'burnZone bottom-right edge (clamped + clipped)',
        { x: lRight - 16, y: lBottom - 16, radius: 60, remainingTicks: 90, maxTicks: 144 },
      ],
      [
        'burnZone top-left corner exact-fit (clipped)',
        { x: lLeft + 64, y: lTop + 64, radius: 60, remainingTicks: 144, maxTicks: 144 },
      ],
    ];

    for (const [label, zone] of edgeBurnZones) {
      const rec = createStrictRecorder();
      drawTurretShowcaseModal(
        rec.g,
        { ...emptyLaneState, burnZones: [zone] },
        { flashEnabled: true, flashIntensity: 1, visualTimeMs: 420, showTurretSwitchers: false },
      );
      expect(rec.tris.length, `${label}: must emit visible clipped triangles`).toBeGreaterThan(
        baselineTriCount,
      );
      assertLaneLayerStrictlyContained(rec, false, label);
    }

    // Combined stress frame with all edge projectiles & burnZones together across Flash-OFF and Flash-ON
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 1],
    ] as const) {
      const recAll = createStrictRecorder();
      drawTurretShowcaseModal(
        recAll.g,
        {
          ...emptyLaneState,
          projectiles: edgeProjectiles.map(([, p]) => p),
          burnZones: edgeBurnZones.map(([, z]) => z),
        },
        { flashEnabled, flashIntensity, visualTimeMs: 420, showTurretSwitchers: false },
      );
      expect(recAll.tris.length).toBeGreaterThan(baselineTriCount);
      assertLaneLayerStrictlyContained(recAll, false, `combined-edge-flash-${flashEnabled}`);
    }
  });

  function createStreamingLaneContainmentValidator(): {
    readonly g: StrictRecorderGraphics;
    readonly beginFrame: (
      frameHasStatBars: boolean,
      turretId: string,
      isCorner: boolean,
      tick: number,
      targetX?: number,
      targetY?: number,
    ) => void;
    readonly endFrame: () => void;
    readonly getFirstViolation: () => string | null;
    readonly getNonFiniteArgs: () => number;
    readonly getInvalidStyleArgs: () => number;
    readonly getForbiddenTotal: () => number;
    readonly getStrokePathCalls: () => number;
    readonly getTotalFrames: () => number;
    readonly getTotalLaneRects: () => number;
    readonly getTotalTris: () => number;
  } {
    const minAllowedX = lLeft - LANE_EPS;
    const maxAllowedX = lRight + LANE_EPS;
    const minAllowedY = lTop - LANE_EPS;
    const maxAllowedY = lBottom + LANE_EPS;
    const laneW = SHOWCASE_LANE_RECT.w;
    const laneH = SHOWCASE_LANE_RECT.h;
    const laneAsphaltColor = ARMORY_SHOWCASE_COLORS.laneAsphalt;
    const stat0 = getShowcaseStatBarRect(0);
    const statCellBgColor = ARMORY_SHOWCASE_COLORS.statCellBg;
    const launchX = SHOWCASE_LAUNCH_BTN.x;
    const launchY = SHOWCASE_LAUNCH_BTN.y;
    const launchW = SHOWCASE_LAUNCH_BTN.w;
    const launchH = SHOWCASE_LAUNCH_BTN.h;
    const launchFillColor = ARMORY_SHOWCASE_COLORS.launchFill;

    let currentColor = 0;
    let hasStatBars = false;
    let sawLaneAsphalt = false;
    let sawPostLane = false;
    let inLaneSection = false;
    let laneRectCount = 0;

    let frameTurretId = '';
    let frameIsCorner = false;
    let frameTick = 0;
    let frameTargetX = 0;
    let frameTargetY = 0;

    let nonFiniteArgs = 0;
    let invalidStyleArgs = 0;
    let forbiddenCallsTotal = 0;
    let strokePathCalls = 0;
    let totalFrames = 0;
    let totalLaneRects = 0;
    let totalTris = 0;
    let firstViolation: string | null = null;

    const recordViolation = (detail: string): void => {
      if (firstViolation === null) {
        const label = frameIsCorner
          ? `${frameTurretId} corner(${frameTargetX},${frameTargetY}) tick=${frameTick}`
          : `${frameTurretId} auto tick=${frameTick}`;
        firstViolation = `${label}: ${detail}`;
      }
    };

    const recordForbidden = (name: string): void => {
      forbiddenCallsTotal += 1;
      if (name === 'strokePath') strokePathCalls += 1;
      recordViolation(`forbidden earcut/strokePath call ${name}`);
    };

    const g: StrictRecorderGraphics = {
      fillStyle(color: number, alpha = 1) {
        if (
          alpha >= 0 &&
          alpha <= 1 &&
          color >= 0 &&
          color <= 0xffffff &&
          Number.isInteger(color)
        ) {
          currentColor = color;
          return;
        }
        if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
          nonFiniteArgs += 1;
          recordViolation(`non-finite fillStyle(${color}, ${alpha})`);
        }
        if (!Number.isInteger(color) || color < 0 || color > 0xffffff || alpha < 0 || alpha > 1) {
          invalidStyleArgs += 1;
          recordViolation(`invalid style args fillStyle(${color}, ${alpha})`);
        }
        currentColor = color;
      },
      lineStyle(lineWidth: number, color: number, alpha = 1) {
        if (!Number.isFinite(lineWidth) || !Number.isFinite(color) || !Number.isFinite(alpha)) {
          nonFiniteArgs += 1;
          recordViolation(`non-finite lineStyle(${lineWidth}, ${color}, ${alpha})`);
        }
        recordForbidden('lineStyle');
      },
      fillRect(x: number, y: number, w: number, h: number) {
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
          nonFiniteArgs += 1;
          recordViolation(`non-finite fillRect(${x}, ${y}, ${w}, ${h})`);
        }
        const isPostLane = hasStatBars
          ? x === stat0.x &&
            y === stat0.y &&
            w === stat0.w &&
            h === stat0.h &&
            currentColor === statCellBgColor
          : x === launchX &&
            y === launchY &&
            w === launchW &&
            h === launchH &&
            currentColor === launchFillColor;
        if (!sawPostLane && isPostLane) {
          sawPostLane = true;
          inLaneSection = false;
        } else if (
          !sawLaneAsphalt &&
          x === lLeft &&
          y === lTop &&
          w === laneW &&
          h === laneH &&
          currentColor === laneAsphaltColor
        ) {
          sawLaneAsphalt = true;
          if (!sawPostLane) {
            inLaneSection = true;
          }
        }
        if (inLaneSection) {
          laneRectCount += 1;
          totalLaneRects += 1;
          if (
            !(x >= minAllowedX) ||
            !(x + w <= maxAllowedX) ||
            !(y >= minAllowedY) ||
            !(y + h <= maxAllowedY)
          ) {
            if (!(x >= minAllowedX)) recordViolation(`lane rect left < ${lLeft} (got ${x})`);
            else if (!(x + w <= maxAllowedX)) recordViolation(`lane rect right > ${lRight} (got ${x + w})`);
            else if (!(y >= minAllowedY)) recordViolation(`lane rect top < ${lTop} (got ${y})`);
            else recordViolation(`lane rect bottom > ${lBottom} (got ${y + h})`);
          }
        }
      },
      fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
        totalTris += 1;
        if (
          x0 >= minAllowedX &&
          x1 >= minAllowedX &&
          x2 >= minAllowedX &&
          x0 <= maxAllowedX &&
          x1 <= maxAllowedX &&
          x2 <= maxAllowedX &&
          y0 >= minAllowedY &&
          y1 >= minAllowedY &&
          y2 >= minAllowedY &&
          y0 <= maxAllowedY &&
          y1 <= maxAllowedY &&
          y2 <= maxAllowedY
        ) {
          return;
        }
        if (
          !Number.isFinite(x0) ||
          !Number.isFinite(y0) ||
          !Number.isFinite(x1) ||
          !Number.isFinite(y1) ||
          !Number.isFinite(x2) ||
          !Number.isFinite(y2)
        ) {
          nonFiniteArgs += 1;
          recordViolation(`non-finite fillTriangle(${x0}, ${y0}, ${x1}, ${y1}, ${x2}, ${y2})`);
          return;
        }
        const minX = Math.min(x0, x1, x2);
        if (minX < minAllowedX) {
          recordViolation(`tri minX < ${lLeft} (got ${minX})`);
          return;
        }
        const maxX = Math.max(x0, x1, x2);
        if (maxX > maxAllowedX) {
          recordViolation(`tri maxX > ${lRight} (got ${maxX})`);
          return;
        }
        const minY = Math.min(y0, y1, y2);
        if (minY < minAllowedY) {
          recordViolation(`tri minY < ${lTop} (got ${minY})`);
          return;
        }
        const maxY = Math.max(y0, y1, y2);
        if (maxY > maxAllowedY) {
          recordViolation(`tri maxY > ${lBottom} (got ${maxY})`);
        }
      },
      beginPath() { recordForbidden('beginPath'); },
      moveTo(x: number, y: number) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          nonFiniteArgs += 1;
          recordViolation(`non-finite moveTo(${x}, ${y})`);
        }
        recordForbidden('moveTo');
      },
      lineTo(x: number, y: number) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          nonFiniteArgs += 1;
          recordViolation(`non-finite lineTo(${x}, ${y})`);
        }
        recordForbidden('lineTo');
      },
      strokePath() { recordForbidden('strokePath'); },
      strokeRect() { recordForbidden('strokeRect'); },
      fillCircle() { recordForbidden('fillCircle'); },
      strokeCircle() { recordForbidden('strokeCircle'); },
      arc() { recordForbidden('arc'); },
      fillRoundedRect() { recordForbidden('fillRoundedRect'); },
      strokeRoundedRect() { recordForbidden('strokeRoundedRect'); },
      fillPath() { recordForbidden('fillPath'); },
    };

    return {
      g,
      beginFrame(
        frameHasStatBars: boolean,
        turretId: string,
        isCorner: boolean,
        tick: number,
        targetX = 0,
        targetY = 0,
      ) {
        currentColor = 0;
        hasStatBars = frameHasStatBars;
        sawLaneAsphalt = false;
        sawPostLane = false;
        inLaneSection = false;
        laneRectCount = 0;
        frameTurretId = turretId;
        frameIsCorner = isCorner;
        frameTick = tick;
        frameTargetX = targetX;
        frameTargetY = targetY;
      },
      endFrame() {
        totalFrames += 1;
        if (!sawLaneAsphalt) {
          recordViolation('lane asphalt rect missing');
        }
        if (!sawPostLane) {
          recordViolation('post-lane boundary rect missing');
        }
        if (laneRectCount <= 0) {
          recordViolation(`lane rect count (${laneRectCount}) <= 0`);
        }
      },
      getFirstViolation: () => firstViolation,
      getNonFiniteArgs: () => nonFiniteArgs,
      getInvalidStyleArgs: () => invalidStyleArgs,
      getForbiddenTotal: () => forbiddenCallsTotal,
      getStrokePathCalls: () => strokePathCalls,
      getTotalFrames: () => totalFrames,
      getTotalLaneRects: () => totalLaneRects,
      getTotalTris: () => totalTris,
    };
  }

  it('keeps all projectile, burnZone, dummy, turret, ring, and spark geometry strictly inside SHOWCASE_LANE_RECT across multi-frame TurretShowcaseController playback for all 6 turrets', () => {
    const dt = 1000 / 60;
    const cornerTargets: ReadonlyArray<readonly [number, number]> = [
      [lLeft, lTop],
      [lRight, lTop],
      [lLeft, SHOWCASE_TURRET_Y - 40],
      [lRight, SHOWCASE_TURRET_Y - 40],
    ];
    const validator = createStreamingLaneContainmentValidator();

    for (const def of TURRETS) {
      // 1. Auto-aim multi-frame playback (2.6s @ 60Hz)
      const ctrlAuto = new TurretShowcaseController();
      ctrlAuto.open(def.id, 'preview');
      let sawProjectiles = false;
      let sawBurnZones = false;

      for (let tick = 0; tick < 156; tick += 1) {
        ctrlAuto.step(dt);
        const state = ctrlAuto.getRenderState();
        if (state.projectiles.length > 0) sawProjectiles = true;
        if (state.burnZones.length > 0) sawBurnZones = true;

        validator.beginFrame(state.statBars.length > 0, def.id, false, tick);
        drawTurretShowcaseModal(validator.g, state, {
          flashEnabled: tick % 2 === 0,
          flashIntensity: tick % 2 === 0 ? 1 : 0,
          visualTimeMs: state.elapsedMs,
          showTurretSwitchers: false,
        });
        validator.endFrame();
      }

      expect(sawProjectiles, `${def.id}: fired projectiles during auto playback`).toBe(true);
      if (def.id === 'cinderlob') {
        expect(sawBurnZones, 'cinderlob: spawned burnZones during auto playback').toBe(true);
      }

      // 2. Extreme corner manual-aim playback to stress oblique muzzle launches and side/top wall exits
      for (const [tx, ty] of cornerTargets) {
        const ctrlCorner = new TurretShowcaseController();
        ctrlCorner.open(def.id, 'unlock');
        let sawCornerProj = false;

        for (let tick = 0; tick < 40; tick += 1) {
          ctrlCorner.setManualAim(tx, ty);
          ctrlCorner.step(dt);
          const state = ctrlCorner.getRenderState();
          if (state.projectiles.length > 0) sawCornerProj = true;

          validator.beginFrame(state.statBars.length > 0, def.id, true, tick, tx, ty);
          drawTurretShowcaseModal(validator.g, state, {
            flashEnabled: true,
            flashIntensity: 1,
            visualTimeMs: state.elapsedMs,
            showTurretSwitchers: false,
          });
          validator.endFrame();
        }

        expect(sawCornerProj, `${def.id}: fired projectiles at corner (${tx},${ty})`).toBe(true);
      }
    }

    expect(validator.getFirstViolation()).toBeNull();
    expect(validator.getNonFiniteArgs()).toBe(0);
    expect(validator.getInvalidStyleArgs()).toBe(0);
    expect(validator.getForbiddenTotal()).toBe(0);
    expect(validator.getStrokePathCalls()).toBe(0);
    expect(validator.getTotalFrames()).toBe(TURRETS.length * (156 + cornerTargets.length * 40));
    expect(validator.getTotalLaneRects()).toBeGreaterThan(0);
    expect(validator.getTotalTris()).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 7. Retro Audit Regression Tests (P1-3, P2-4, P2-5)
// ---------------------------------------------------------------------------

describe('Retro audit regressions (P1-3, P2-4, P2-5)', () => {
  const LANE_EPS = 1e-6;
  const lLeft = SHOWCASE_LANE_RECT.x;
  const lRight = lLeft + SHOWCASE_LANE_RECT.w;
  const lTop = SHOWCASE_LANE_RECT.y;
  const lBottom = lTop + SHOWCASE_LANE_RECT.h;
  const laneClipBounds: TurretClipBounds = {
    minX: lLeft,
    maxX: lRight,
    minY: lTop,
    maxY: lBottom,
  };

  function makeEmptyShowcaseState(
    overrides: Partial<TurretShowcaseRenderState> = {},
  ): TurretShowcaseRenderState {
    return {
      open: true,
      mode: 'preview',
      turretDef: TURRET_BY_ID.ashrain,
      aimAngle: -Math.PI * 0.5,
      recoilPx: 0,
      heatRatio: 0.4,
      muzzleFlashAlpha: 0,
      elapsedMs: 420,
      dummies: [],
      projectiles: [],
      burnZones: [],
      rings: [],
      sparks: [],
      hitPopups: [],
      statBars: [],
      deliveryBadgeText: '',
      ...overrides,
    };
  }

  function assertAllTrisInsideClip(
    tris: readonly RecordedTri[],
    clip: TurretClipBounds,
    label: string,
  ): void {
    for (const tri of tris) {
      expect(Math.min(tri.x0, tri.x1, tri.x2), `${label}: tri minX`).toBeGreaterThanOrEqual(
        clip.minX - LANE_EPS,
      );
      expect(Math.max(tri.x0, tri.x1, tri.x2), `${label}: tri maxX`).toBeLessThanOrEqual(
        clip.maxX + LANE_EPS,
      );
      expect(Math.min(tri.y0, tri.y1, tri.y2), `${label}: tri minY`).toBeGreaterThanOrEqual(
        clip.minY - LANE_EPS,
      );
      expect(Math.max(tri.y0, tri.y1, tri.y2), `${label}: tri maxY`).toBeLessThanOrEqual(
        clip.maxY + LANE_EPS,
      );
    }
  }

  it('[Retro P1-3] keeps edge-hugging delayed_mortar projectiles visible and clipped inside SHOWCASE_LANE_RECT without silent drop', () => {
    const emptyState = makeEmptyShowcaseState();
    const recBase = createStrictRecorder();
    drawTurretShowcaseModal(recBase.g, emptyState, {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 420,
      showTurretSwitchers: false,
    });
    const baselineTriCount = recBase.tris.length;

    // Edge-hugging mortar whose blastRadius (60) overshoots left & top lane walls by 34px
    const edgeMortars: ReadonlyArray<readonly [string, DeliveryProjectileSnapshot]> = [
      [
        'explicit delayed_mortar near top-left edge',
        {
          x: SHOWCASE_TURRET_X,
          y: 360,
          vx: -140,
          vy: -260,
          radius: 7,
          delivery: 'delayed_mortar',
          fuseProgress: 0.45,
          targetX: lLeft + 30,
          targetY: lTop + 30,
          blastRadius: 60,
        },
      ],
      [
        'weaponId cinderlob near top-left edge',
        {
          x: SHOWCASE_TURRET_X,
          y: 360,
          vx: -140,
          vy: -260,
          radius: 7,
          weaponId: 'cinderlob',
          fuseProgress: 0.45,
          targetX: lLeft + 30,
          targetY: lTop + 30,
          blastRadius: 60,
        },
      ],
    ];

    for (const [label, mortarProj] of edgeMortars) {
      const rec = createStrictRecorder();
      drawTurretShowcaseModal(
        rec.g,
        makeEmptyShowcaseState({ projectiles: [mortarProj] }),
        { flashEnabled: true, flashIntensity: 1, visualTimeMs: 420, showTurretSwitchers: false },
      );
      expect(rec.getNonFiniteArgs(), `${label}: 0 non-finite args`).toBe(0);
      expect(rec.getInvalidStyleArgs(), `${label}: 0 invalid style args`).toBe(0);
      expect(rec.getForbiddenTotal(), `${label}: 0 forbidden calls`).toBe(0);
      expect(
        rec.tris.length,
        `${label}: edge mortar must not be silently dropped`,
      ).toBeGreaterThan(baselineTriCount);
      assertAllTrisInsideClip(rec.tris, laneClipBounds, label);
    }
  });

  it('[Retro P1-3] handles non-string weaponId (null, 123) in drawTurretShowcaseModal and drawDeliveryProjectile without throwing or emitting non-finite coords', () => {
    const recBase = createStrictRecorder();
    drawTurretShowcaseModal(recBase.g, makeEmptyShowcaseState(), {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 420,
      showTurretSwitchers: false,
    });
    const baselineTriCount = recBase.tris.length;

    const malformedWeaponIds: ReadonlyArray<readonly [string, unknown]> = [
      ['null weaponId', null],
      ['numeric weaponId (123)', 123],
    ];

    for (const [label, rawWeaponId] of malformedWeaponIds) {
      const proj: DeliveryProjectileSnapshot = {
        x: SHOWCASE_TURRET_X,
        y: 340,
        vx: 0,
        vy: -420,
        radius: 6,
        weaponId: rawWeaponId as unknown as string,
      };

      const recModal = createStrictRecorder();
      expect(() =>
        drawTurretShowcaseModal(
          recModal.g,
          makeEmptyShowcaseState({ projectiles: [proj] }),
          { flashEnabled: true, flashIntensity: 1, visualTimeMs: 420, showTurretSwitchers: false },
        ),
      ).not.toThrow();
      expect(recModal.getNonFiniteArgs(), `modal ${label}: 0 non-finite`).toBe(0);
      expect(recModal.getInvalidStyleArgs(), `modal ${label}: 0 invalid style`).toBe(0);
      expect(recModal.getForbiddenTotal(), `modal ${label}: 0 forbidden`).toBe(0);
      expect(recModal.tris.length, `modal ${label}: emits projectile tris`).toBeGreaterThan(
        baselineTriCount,
      );
      assertAllTrisInsideClip(recModal.tris, laneClipBounds, `modal ${label}`);

      const recDirect = createStrictRecorder();
      expect(() =>
        drawDeliveryProjectile(recDirect.g, proj, true, 1, 420, laneClipBounds, laneClipBounds),
      ).not.toThrow();
      expect(recDirect.getNonFiniteArgs(), `direct ${label}: 0 non-finite`).toBe(0);
      expect(recDirect.getInvalidStyleArgs(), `direct ${label}: 0 invalid style`).toBe(0);
      expect(recDirect.getForbiddenTotal(), `direct ${label}: 0 forbidden`).toBe(0);
      expect(recDirect.tris.length, `direct ${label}: emits tris`).toBeGreaterThan(0);
      assertAllTrisInsideClip(recDirect.tris, laneClipBounds, `direct ${label}`);
    }
  });

  it('[Retro P2-4] emits 0 draw calls from fillClippedTriangle on NaN/non-finite vertices or inverted/NaN/±Infinity clipBounds', () => {
    const badVertexCases: ReadonlyArray<readonly [string, number, number, number, number, number, number]> = [
      ['x0=NaN', Number.NaN, 300, 200, 320, 220, 280],
      ['y0=NaN', 180, Number.NaN, 200, 320, 220, 280],
      ['x1=NaN', 180, 300, Number.NaN, 320, 220, 280],
      ['y1=NaN', 180, 300, 200, Number.NaN, 220, 280],
      ['x2=NaN', 180, 300, 200, 320, Number.NaN, 280],
      ['y2=NaN', 180, 300, 200, 320, 220, Number.NaN],
      ['x0=+Infinity', Number.POSITIVE_INFINITY, 300, 200, 320, 220, 280],
      ['y1=-Infinity', 180, 300, 200, Number.NEGATIVE_INFINITY, 220, 280],
    ];
    for (const [label, x0, y0, x1, y1, x2, y2] of badVertexCases) {
      const rec = createStrictRecorder();
      fillClippedTriangle(rec.g, x0, y0, x1, y1, x2, y2, lLeft, lRight, lTop, lBottom);
      expect(rec.getTotalCalls(), `fillClippedTriangle(${label}): 0 calls`).toBe(0);
      expect(rec.tris.length, `fillClippedTriangle(${label}): 0 tris`).toBe(0);
    }

    const badClipBoxes: ReadonlyArray<readonly [string, TurretClipBounds]> = [
      ['inverted X (minX > maxX)', { minX: 400, maxX: 100, minY: 220, maxY: 500 }],
      ['collapsed X (minX === maxX)', { minX: 200, maxX: 200, minY: 220, maxY: 500 }],
      ['inverted Y (minY > maxY)', { minX: 100, maxX: 400, minY: 500, maxY: 220 }],
      ['collapsed Y (minY === maxY)', { minX: 100, maxX: 400, minY: 300, maxY: 300 }],
      ['minX=NaN', { minX: Number.NaN, maxX: 400, minY: 220, maxY: 500 }],
      ['maxX=NaN', { minX: 100, maxX: Number.NaN, minY: 220, maxY: 500 }],
      ['minY=NaN', { minX: 100, maxX: 400, minY: Number.NaN, maxY: 500 }],
      ['maxY=NaN', { minX: 100, maxX: 400, minY: 220, maxY: Number.NaN }],
      ['minX=-Infinity', { minX: Number.NEGATIVE_INFINITY, maxX: 400, minY: 220, maxY: 500 }],
      ['maxX=+Infinity', { minX: 100, maxX: Number.POSITIVE_INFINITY, minY: 220, maxY: 500 }],
      ['minY=-Infinity', { minX: 100, maxX: 400, minY: Number.NEGATIVE_INFINITY, maxY: 500 }],
      ['maxY=+Infinity', { minX: 100, maxX: 400, minY: 220, maxY: Number.POSITIVE_INFINITY }],
    ];
    for (const [label, clip] of badClipBoxes) {
      const rec = createStrictRecorder();
      fillClippedTriangle(
        rec.g,
        240,
        340,
        280,
        340,
        260,
        300,
        clip.minX,
        clip.maxX,
        clip.minY,
        clip.maxY,
      );
      expect(rec.getTotalCalls(), `fillClippedTriangle(${label}): 0 calls`).toBe(0);
      expect(rec.tris.length, `fillClippedTriangle(${label}): 0 tris`).toBe(0);
    }
  });

  it('[Retro P2-4] guards all 6 drawDeliveryProjectile deliveries against radius=1e308 and blastRadius=1e308 overflow with 0 non-finite coords and 0 clip bleed', () => {
    for (const delivery of TURRET_DELIVERIES) {
      const extremeProj: DeliveryProjectileSnapshot = {
        x: SHOWCASE_TURRET_X,
        y: 360,
        vx: 0,
        vy: -500,
        radius: 1e308,
        delivery,
        targetX: SHOWCASE_TURRET_X,
        targetY: 320,
        blastRadius: 1e308,
        fuseProgress: 0.5,
        piercedCount: 4,
        bladePhase: 'return',
        inRedline: true,
        isCrit: true,
      };

      const recUnclipped = createStrictRecorder();
      drawDeliveryProjectile(recUnclipped.g, extremeProj, true, 1, 420);
      expect(recUnclipped.getNonFiniteArgs(), `${delivery} unclipped 1e308: 0 non-finite`).toBe(0);
      expect(recUnclipped.getInvalidStyleArgs(), `${delivery} unclipped 1e308: 0 invalid style`).toBe(0);
      expect(recUnclipped.getForbiddenTotal(), `${delivery} unclipped 1e308: 0 forbidden`).toBe(0);
      expect(recUnclipped.tris.length, `${delivery} unclipped 1e308: emits tris`).toBeGreaterThan(0);

      const recClipped = createStrictRecorder();
      drawDeliveryProjectile(
        recClipped.g,
        extremeProj,
        true,
        1,
        420,
        laneClipBounds,
        laneClipBounds,
      );
      expect(recClipped.getNonFiniteArgs(), `${delivery} clipped 1e308: 0 non-finite`).toBe(0);
      expect(recClipped.getInvalidStyleArgs(), `${delivery} clipped 1e308: 0 invalid style`).toBe(0);
      expect(recClipped.getForbiddenTotal(), `${delivery} clipped 1e308: 0 forbidden`).toBe(0);
      expect(recClipped.tris.length, `${delivery} clipped 1e308: emits tris`).toBeGreaterThan(0);
      assertAllTrisInsideClip(recClipped.tris, laneClipBounds, `${delivery} clipped 1e308`);

      // Extreme velocity overflow (Math.hypot(1.5e308, 1.5e308) === +Infinity) must stay finite & clipped
      const extremeVelProj: DeliveryProjectileSnapshot = {
        ...extremeProj,
        vx: 1.5e308,
        vy: 1.5e308,
        radius: 7,
        blastRadius: 56,
      };
      const recVel = createStrictRecorder();
      drawDeliveryProjectile(recVel.g, extremeVelProj, true, 1, 420, laneClipBounds, laneClipBounds);
      expect(recVel.getNonFiniteArgs(), `${delivery} vx/vy=1.5e308: 0 non-finite`).toBe(0);
      expect(recVel.getInvalidStyleArgs(), `${delivery} vx/vy=1.5e308: 0 invalid style`).toBe(0);
      expect(recVel.tris.length, `${delivery} vx/vy=1.5e308: emits tris`).toBeGreaterThan(0);
      assertAllTrisInsideClip(recVel.tris, laneClipBounds, `${delivery} vx/vy=1.5e308`);
    }

    // Runtime delivery: null must fall back cleanly to weaponId rather than silently skipping draw
    const nullDeliveryProj = {
      x: SHOWCASE_TURRET_X,
      y: 360,
      vx: 0,
      vy: -500,
      radius: 7,
      delivery: null,
      weaponId: 'ridgebreaker',
    } as unknown as DeliveryProjectileSnapshot;
    const recNullDel = createStrictRecorder();
    drawDeliveryProjectile(recNullDel.g, nullDeliveryProj, true, 1, 420, laneClipBounds);
    expect(recNullDel.getNonFiniteArgs(), 'delivery=null fallback: 0 non-finite').toBe(0);
    expect(recNullDel.tris.length, 'delivery=null fallback: emits tris').toBeGreaterThan(0);
    assertAllTrisInsideClip(recNullDel.tris, laneClipBounds, 'delivery=null fallback');

    // drawBurnZone radius=1e308 must clamp before AABB/geometry (WebGL-safe finite vertices, non-degenerate clip)
    const extremeBurnZone = {
      x: SHOWCASE_TURRET_X,
      y: 360,
      radius: 1e308,
      remainingTicks: 100,
      maxTicks: 156,
    };
    const recBurnUnclipped = createStrictRecorder();
    drawBurnZone(recBurnUnclipped.g, extremeBurnZone, true, 1, 420);
    expect(recBurnUnclipped.getNonFiniteArgs(), 'burnZone 1e308 unclipped: 0 non-finite').toBe(0);
    expect(recBurnUnclipped.getInvalidStyleArgs(), 'burnZone 1e308 unclipped: 0 invalid style').toBe(0);
    expect(recBurnUnclipped.tris.length, 'burnZone 1e308 unclipped: emits tris').toBeGreaterThan(0);
    for (const tri of recBurnUnclipped.tris) {
      for (const coord of [tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2]) {
        expect(Math.abs(coord), 'burnZone 1e308 unclipped: WebGL-safe bounded vertex').toBeLessThanOrEqual(10_000);
      }
    }

    const recBurnClipped = createStrictRecorder();
    drawBurnZone(recBurnClipped.g, extremeBurnZone, true, 1, 420, laneClipBounds);
    expect(recBurnClipped.getNonFiniteArgs(), 'burnZone 1e308 clipped: 0 non-finite').toBe(0);
    expect(recBurnClipped.tris.length, 'burnZone 1e308 clipped: emits tris').toBeGreaterThan(0);
    assertAllTrisInsideClip(recBurnClipped.tris, laneClipBounds, 'burnZone 1e308 clipped');
    const clippedArea = recBurnClipped.tris.reduce(
      (sum, t) => sum + 0.5 * Math.abs((t.x1 - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (t.y1 - t.y0)),
      0,
    );
    expect(clippedArea, 'burnZone 1e308 clipped: non-degenerate area').toBeGreaterThan(1000);

    // Extreme off-lane x=1e308 + radius=1e308 must cull cleanly to 0 triangles under clipBounds
    const recBurnFar = createStrictRecorder();
    drawBurnZone(
      recBurnFar.g,
      { x: 1e308, y: 360, radius: 1e308, remainingTicks: 100, maxTicks: 156 },
      true,
      1,
      420,
      laneClipBounds,
    );
    expect(recBurnFar.getNonFiniteArgs(), 'burnZone x=1e308 r=1e308: 0 non-finite').toBe(0);
    expect(recBurnFar.tris.length, 'burnZone x=1e308 r=1e308: culled to 0 tris').toBe(0);
  });

  it('[Retro P2-4] rejects ±Infinity clipBounds in drawDeliveryProjectile and drawBurnZone cleanly with 0 non-finite coords and 0 out-of-bounds triangles', () => {
    const infiniteClips: ReadonlyArray<readonly [string, TurretClipBounds]> = [
      ['minX=-Infinity', { minX: Number.NEGATIVE_INFINITY, maxX: lRight, minY: lTop, maxY: lBottom }],
      ['maxX=+Infinity', { minX: lLeft, maxX: Number.POSITIVE_INFINITY, minY: lTop, maxY: lBottom }],
      ['minY=-Infinity', { minX: lLeft, maxX: lRight, minY: Number.NEGATIVE_INFINITY, maxY: lBottom }],
      ['maxY=+Infinity', { minX: lLeft, maxX: lRight, minY: lTop, maxY: Number.POSITIVE_INFINITY }],
    ];
    for (const [label, infClip] of infiniteClips) {
      for (const delivery of TURRET_DELIVERIES) {
        const recProj = createStrictRecorder();
        drawDeliveryProjectile(
          recProj.g,
          {
            x: SHOWCASE_TURRET_X,
            y: 360,
            vx: 0,
            vy: -400,
            radius: 7,
            delivery,
            targetX: SHOWCASE_TURRET_X,
            targetY: 320,
            blastRadius: 60,
            fuseProgress: 0.5,
          },
          true,
          1,
          420,
          infClip,
        );
        expect(recProj.getNonFiniteArgs(), `drawDeliveryProjectile(${delivery}, ${label}): 0 non-finite`).toBe(0);
        expect(recProj.tris.length, `drawDeliveryProjectile(${delivery}, ${label}): 0 tris`).toBe(0);
      }

      const recReticleInf = createStrictRecorder();
      drawDeliveryProjectile(
        recReticleInf.g,
        {
          x: SHOWCASE_TURRET_X,
          y: 360,
          vx: 0,
          vy: -400,
          radius: 7,
          delivery: 'delayed_mortar',
          targetX: SHOWCASE_TURRET_X,
          targetY: 320,
          blastRadius: 60,
          fuseProgress: 0.5,
        },
        true,
        1,
        420,
        laneClipBounds,
        infClip,
      );
      const recReticleValid = createStrictRecorder();
      drawDeliveryProjectile(
        recReticleValid.g,
        {
          x: SHOWCASE_TURRET_X,
          y: 360,
          vx: 0,
          vy: -400,
          radius: 7,
          delivery: 'delayed_mortar',
          targetX: SHOWCASE_TURRET_X,
          targetY: 320,
          blastRadius: 60,
          fuseProgress: 0.5,
        },
        true,
        1,
        420,
        laneClipBounds,
        laneClipBounds,
      );
      expect(recReticleInf.getNonFiniteArgs(), `mortar reticleClip(${label}): 0 non-finite`).toBe(0);
      expect(recReticleInf.tris.length, `mortar reticleClip(${label}): shell still renders`).toBeGreaterThan(0);
      expect(recReticleInf.tris.length, `mortar reticleClip(${label}): reticle suppressed`).toBeLessThan(
        recReticleValid.tris.length,
      );
      assertAllTrisInsideClip(recReticleInf.tris, laneClipBounds, `mortar reticleClip(${label})`);

      const recBurn = createStrictRecorder();
      drawBurnZone(
        recBurn.g,
        { x: SHOWCASE_TURRET_X, y: 340, radius: 60, remainingTicks: 90, maxTicks: 144 },
        true,
        1,
        420,
        infClip,
      );
      expect(recBurn.getNonFiniteArgs(), `drawBurnZone(${label}): 0 non-finite`).toBe(0);
      expect(recBurn.tris.length, `drawBurnZone(${label}): 0 tris`).toBe(0);
    }
  });

  it('[Retro P2-5] clamps out-of-range aimAngle (including Math.PI * 0.5 with ashlance muzzleFlashAlpha=1) strictly inside SHOWCASE_LANE_RECT', () => {
    const invalidAimAngles = [Math.PI * 0.5, 0, Math.PI, -Math.PI, 4.2, -5.5] as const;
    for (const def of TURRETS) {
      for (const aimAngle of invalidAimAngles) {
        for (const recoilPx of [0, 18] as const) {
          const rec = createStrictRecorder();
          drawTurretShowcaseModal(
            rec.g,
            makeEmptyShowcaseState({
              turretDef: def,
              aimAngle,
              recoilPx,
              heatRatio: 0.9,
              muzzleFlashAlpha: 1,
            }),
            { flashEnabled: true, flashIntensity: 1, visualTimeMs: 420, showTurretSwitchers: false },
          );
          const label = `${def.id} aimAngle=${aimAngle} recoil=${recoilPx}`;
          expect(rec.getNonFiniteArgs(), `${label}: 0 non-finite`).toBe(0);
          expect(rec.getInvalidStyleArgs(), `${label}: 0 invalid style`).toBe(0);
          expect(rec.getForbiddenTotal(), `${label}: 0 forbidden`).toBe(0);
          expect(rec.tris.length, `${label}: emits turret & muzzle tris`).toBeGreaterThan(0);
          assertAllTrisInsideClip(rec.tris, laneClipBounds, label);
        }
      }
    }
  });

  it('[Retro P2-5] survives null, undefined, and sparse holes in burnZones, projectiles, rings, sparks, statBars, and dummies with 0 non-finite coords', () => {
    const sparseBurnZones = new Array<BurnZoneSnapshot>(4);
    sparseBurnZones[1] = null as unknown as BurnZoneSnapshot;
    sparseBurnZones[2] = undefined as unknown as BurnZoneSnapshot;
    sparseBurnZones[3] = { x: SHOWCASE_TURRET_X, y: 340, radius: 42, remainingTicks: 60, maxTicks: 120 };

    const sparseProjectiles = new Array<DeliveryProjectileSnapshot>(4);
    sparseProjectiles[1] = null as unknown as DeliveryProjectileSnapshot;
    sparseProjectiles[2] = undefined as unknown as DeliveryProjectileSnapshot;
    sparseProjectiles[3] = { x: SHOWCASE_TURRET_X, y: 340, vx: 0, vy: -420, radius: 5, delivery: 'rapid_stream' };

    const sparseRings = new Array<TurretShowcaseRenderState['rings'][number]>(4);
    sparseRings[1] = null as unknown as TurretShowcaseRenderState['rings'][number];
    sparseRings[2] = undefined as unknown as TurretShowcaseRenderState['rings'][number];
    sparseRings[3] = { x: SHOWCASE_TURRET_X, y: 340, radius: 18, maxRadius: 40, alpha: 0.85, color: 0xf59e0b, lineWidth: 2 };

    const sparseSparks = new Array<TurretShowcaseRenderState['sparks'][number]>(4);
    sparseSparks[1] = null as unknown as TurretShowcaseRenderState['sparks'][number];
    sparseSparks[2] = undefined as unknown as TurretShowcaseRenderState['sparks'][number];
    sparseSparks[3] = { x: SHOWCASE_TURRET_X, y: 320, vx: 0, vy: 0, size: 4, alpha: 0.9, color: 0xfccf4d };

    const sparseStatBars = new Array<TurretShowcaseRenderState['statBars'][number]>(4);
    sparseStatBars[1] = null as unknown as TurretShowcaseRenderState['statBars'][number];
    sparseStatBars[2] = undefined as unknown as TurretShowcaseRenderState['statBars'][number];
    sparseStatBars[3] = { label: 'D', ratio: 0.75, valueText: '75%' };

    const sparseDummies = new Array<TurretShowcaseRenderState['dummies'][number]>(4);
    sparseDummies[1] = null as unknown as TurretShowcaseRenderState['dummies'][number];
    sparseDummies[2] = undefined as unknown as TurretShowcaseRenderState['dummies'][number];
    sparseDummies[3] = {
      id: 1,
      x: SHOWCASE_TURRET_X,
      y: 300,
      radius: 14,
      hpRatio: 0.8,
      shieldRatio: 0.5,
      flashAlpha: 0.4,
      alive: true,
      armored: true,
    };

    const recSparse = createStrictRecorder();
    expect(() =>
      drawTurretShowcaseModal(
        recSparse.g,
        makeEmptyShowcaseState({
          turretDef: TURRET_BY_ID.ashlance,
          aimAngle: -Math.PI * 0.5,
          muzzleFlashAlpha: 0.9,
          dummies: sparseDummies,
          burnZones: sparseBurnZones,
          projectiles: sparseProjectiles,
          rings: sparseRings,
          sparks: sparseSparks,
          statBars: sparseStatBars,
        }),
        { flashEnabled: true, flashIntensity: 1, visualTimeMs: 420, showTurretSwitchers: false },
      ),
    ).not.toThrow();

    expect(recSparse.getNonFiniteArgs()).toBe(0);
    expect(recSparse.getInvalidStyleArgs()).toBe(0);
    expect(recSparse.getForbiddenTotal()).toBe(0);
    expect(recSparse.tris.length).toBeGreaterThan(0);
    assertAllTrisInsideClip(recSparse.tris, laneClipBounds, 'sparse-lists');
  });

  it('[Wave-17 P1-2] guards drawRectBorderFast and drawArmoryUnlockPulse against x+w/y+h overflow, subnormal t===0, and -0 coordinates', () => {
    // 1. drawRectBorderFast: x + w or y + h overflow to Infinity must emit 0 draw calls
    for (const [label, x, y, w, h] of [
      ['x+w overflow', 1e308, 10, 1e308, 40],
      ['y+h overflow', 10, 1e308, 40, 1e308],
      ['both overflow', 1e308, 1e308, 1e308, 1e308],
    ] as const) {
      const rec = createStrictRecorder();
      drawRectBorderFast(rec.g, x, y, w, h, 2, 0xf59e0b, 1);
      expect(rec.getNonFiniteArgs(), `${label}: 0 non-finite`).toBe(0);
      expect(rec.getTotalCalls(), `${label}: 0 calls`).toBe(0);
    }

    // 2. drawRectBorderFast: subnormal w/h where w*0.5 === 0 -> t === 0 must emit 0 zero-thickness draw calls
    for (const [label, w, h] of [
      ['subnormal w', Number.MIN_VALUE, 40],
      ['subnormal h', 40, Number.MIN_VALUE],
      ['both subnormal', Number.MIN_VALUE, Number.MIN_VALUE],
    ] as const) {
      const rec = createStrictRecorder();
      drawRectBorderFast(rec.g, 10, 20, w, h, 2, 0xf59e0b, 1);
      expect(rec.getNonFiniteArgs(), `${label}: 0 non-finite`).toBe(0);
      expect(rec.getTotalCalls(), `${label}: 0 calls`).toBe(0);
    }

    // 3. drawRectBorderFast: -0 origin normalizes to +0 across every emitted fillRect argument
    const recNegZero = createStrictRecorder();
    drawRectBorderFast(recNegZero.g, -0, -0, 100, 40, 2, 0xf59e0b, 1);
    expect(recNegZero.getNonFiniteArgs()).toBe(0);
    expect(recNegZero.rects.length).toBe(4);
    for (const r of recNegZero.rects) {
      for (const coord of [r.x, r.y, r.w, r.h]) {
        expect(Object.is(coord, -0)).toBe(false);
        expect(Number.isFinite(coord)).toBe(true);
      }
      expect(r.w).toBeGreaterThan(0);
      expect(r.h).toBeGreaterThan(0);
    }

    // 4. drawArmoryUnlockPulse: extreme overflow rects emit 0 draw calls; near-MAX_VALUE, subnormal, and -0 rects emit 0 non-finite / 0-thick / -0 calls
    const overflowPulseRects: readonly Rect[] = [
      { x: 1e308, y: 10, w: 1e308, h: 40 },
      { x: 10, y: 1e308, w: 40, h: 1e308 },
      { x: 1e308, y: 1e308, w: 1e308, h: 1e308 },
    ];
    for (const badRect of overflowPulseRects) {
      const rec = createStrictRecorder();
      drawArmoryUnlockPulse(rec.g, badRect, 0.35, true, 1);
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getTotalCalls()).toBe(0);
    }

    const edgePulseRects: readonly Rect[] = [
      { x: 1e308, y: 10, w: 7.976931348623157e307, h: 40 },
      { x: 0, y: 0, w: Number.MAX_VALUE, h: 40 },
      { x: 0, y: 0, w: Number.MIN_VALUE, h: 40 },
      { x: -0, y: -0, w: 120, h: 48 },
    ];
    for (const edgeRect of edgePulseRects) {
      for (const flashEnabled of [false, true]) {
        const rec = createStrictRecorder();
        drawArmoryUnlockPulse(rec.g, edgeRect, 0.25, flashEnabled, 1);
        expect(rec.getNonFiniteArgs()).toBe(0);
        expect(rec.getInvalidStyleArgs()).toBe(0);
        expect(rec.getForbiddenTotal()).toBe(0);
        for (const r of rec.rects) {
          expect(r.w).toBeGreaterThan(0);
          expect(r.h).toBeGreaterThan(0);
          for (const coord of [r.x, r.y, r.w, r.h]) {
            expect(Object.is(coord, -0)).toBe(false);
          }
        }
      }
    }
  });

  it('[Wave-23 P2] drawArmoryUnlockPulse suppresses orphan outer halo when subnormal w/h yields zero primary border thickness', () => {
    const subnormalRects: readonly [string, Rect][] = [
      ['subnormal w', { x: 0, y: 0, w: Number.MIN_VALUE, h: 40 }],
      ['subnormal h', { x: 0, y: 0, w: 40, h: Number.MIN_VALUE }],
      ['both subnormal', { x: 0, y: 0, w: Number.MIN_VALUE, h: Number.MIN_VALUE }],
    ];
    for (const [label, rect] of subnormalRects) {
      const rec = createStrictRecorder();
      drawArmoryUnlockPulse(rec.g, rect, 0.25, true, 1);
      expect(rec.getNonFiniteArgs(), `${label}: 0 non-finite`).toBe(0);
      expect(rec.getTotalCalls(), `${label}: 0 draw calls (no orphan halo)`).toBe(0);
    }

    // Control: normal finite rect with flashEnabled=true, flashIntensity=1 still emits primary rim + outer halo
    const controlRec = createStrictRecorder();
    drawArmoryUnlockPulse(controlRec.g, { x: 0, y: 0, w: 40, h: 40 }, 0.25, true, 1);
    expect(controlRec.getNonFiniteArgs()).toBe(0);
    expect(controlRec.rects.length).toBe(8);
  });
});

describe('Wave-32V Armory preview button visual semantic convergence', () => {
  it('[Wave-32V] drawArmoryPreviewButton renders cyan left rail (0x38bdf8 -> 0x7dd3fc) with zero amber bleed, WCAG >= 4.5:1, strict 0% <= 50% <= 100% monotonicity, and zero earcut/strokePath/non-finite args', () => {
    const fillBg = ARMORY_SHOWCASE_COLORS.armoryPreviewFill;
    const cases = [
      { intensity: 0, expectedHex: 0x38bdf8 },
      { intensity: 0.5, expectedHex: 0x5bc8fa },
      { intensity: 1, expectedHex: 0x7dd3fc },
    ] as const;

    const sampledLuminances: number[] = [];

    for (const { intensity, expectedHex } of cases) {
      const rec = createStrictRecorder();
      drawArmoryPreviewButton(rec.g, true, intensity);

      expect(rec.getForbiddenTotal()).toBe(0);
      expect(rec.forbiddenCalls.strokePath).toBe(0);
      expect(rec.forbiddenCalls.fillRoundedRect).toBe(0);
      expect(rec.forbiddenCalls.strokeRoundedRect).toBe(0);
      expect(rec.forbiddenCalls.fillCircle).toBe(0);
      expect(rec.forbiddenCalls.arc).toBe(0);
      expect(rec.forbiddenCalls.fillPath).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);
      expect(rec.getInvalidStyleArgs()).toBe(0);
      expect(rec.tris.length).toBe(0);

      // Zero amber/gold semantic bleed (0xf59e0b / 0xfbbf24) anywhere inside the cyan preview button
      for (const rect of rec.rects) {
        expect(rect.color).not.toBe(0xf59e0b);
        expect(rect.color).not.toBe(0xfbbf24);
        const r = (rect.color >>> 16) & 0xff;
        const b = rect.color & 0xff;
        expect(b).toBeGreaterThanOrEqual(r);
      }

      const leftRail = rec.rects.find(
        (rect) =>
          rect.x === ARMORY_PREVIEW_BTN.x + 3 &&
          rect.y === ARMORY_PREVIEW_BTN.y + 5 &&
          rect.w === 2.5 &&
          rect.h === ARMORY_PREVIEW_BTN.h - 10,
      );
      expect(leftRail).toBeDefined();
      expect(leftRail!.color).toBe(expectedHex);

      // Strict cool-cyan channel ordering (B > G > R)
      const r = (leftRail!.color >>> 16) & 0xff;
      const g = (leftRail!.color >>> 8) & 0xff;
      const b = leftRail!.color & 0xff;
      expect(b).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(r);

      // WCAG >= 4.5:1 against button fill (0x1a2230) both alpha-blended and raw
      expect(blendedContrast(leftRail!.color, leftRail!.alpha, fillBg)).toBeGreaterThanOrEqual(4.5);
      expect(wcagContrast(leftRail!.color, fillBg)).toBeGreaterThanOrEqual(4.5);

      sampledLuminances.push(blendedLuminance(leftRail!.color, leftRail!.alpha, fillBg));
    }

    // R26-6(3) strict 0% <= 50% <= 100% monotonicity
    expect(sampledLuminances[0]!).toBeLessThan(sampledLuminances[1]!);
    expect(sampledLuminances[1]!).toBeLessThan(sampledLuminances[2]!);

    // flashEnabled=false matches flashIntensity=0 with steady 0x38bdf8 rail
    const recOff = createStrictRecorder();
    drawArmoryPreviewButton(recOff.g, false, 1);
    expect(recOff.getForbiddenTotal()).toBe(0);
    expect(recOff.getNonFiniteArgs()).toBe(0);
    const railOff = recOff.rects.find(
      (rect) =>
        rect.x === ARMORY_PREVIEW_BTN.x + 3 &&
        rect.y === ARMORY_PREVIEW_BTN.y + 5 &&
        rect.w === 2.5 &&
        rect.h === ARMORY_PREVIEW_BTN.h - 10,
    );
    expect(railOff?.color).toBe(0x38bdf8);
  });
});
